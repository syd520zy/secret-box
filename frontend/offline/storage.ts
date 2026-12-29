import { parseLunar } from './lunar'
import { preferences } from './preferences'
import { categories, type Category } from '../src/config'
import { packBackup, unpackBackup, type BackupManifest } from '../src/utils/backup-format'
import {
  decode64,
  encode64,
  decryptBytes,
  encryptBytes,
  passwordMaterial,
  type Envelope,
} from '../src/utils/vault-crypto'
import { validateCredentials } from './logins'
import {
  validateGroups,
  mergeWalletGroups,
  validateDateRules,
  labels,
  empty,
  schedules,
  strings,
  subset,
  type Selection,
  type Store,
  type Kind,
} from './model'

export const MAX = 32 * 1024 * 1024
const utf8 = new TextEncoder()
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size))
const aes = (raw: Uint8Array) =>
  crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])
export type Header = { salt: string; wrapped: Envelope }
export type Session = { header: Header; raw: Uint8Array; key: CryptoKey }
export type Snapshot = Header & { body: Envelope; automation?: Envelope }
export async function create(password: string) {
  const salt = encode64(random(16)),
    raw = random(32)
  const wrap = await passwordMaterial(password, salt)
  const wrapped = await encryptBytes(wrap.key, raw, salt, 'offline-key')
  return { header: { salt, wrapped }, raw, key: await aes(raw) }
}
export async function authenticate(h: Header, password: string) {
  const wrap = await passwordMaterial(password, h.salt)
  return decryptBytes(wrap.key, h.wrapped, h.salt, 'offline-key')
}
export async function seal(s: Session, db: Store): Promise<Snapshot> {
  const clear = utf8.encode(JSON.stringify(db))
  try {
    if (clear.length > MAX) throw Error('当前离线库上限 32 MiB，请减少附件')
    return { ...s.header, body: await encryptBytes(s.key, clear, s.header.salt, 'offline-store') }
  } finally {
    clear.fill(0)
  }
}
export async function unlock(snap: Snapshot, raw: Uint8Array) {
  const key = await aes(raw),
    clear = await decryptBytes(key, snap.body, snap.salt, 'offline-store')
  try {
    const db = JSON.parse(new TextDecoder().decode(clear)) as Store
    prepareLoadedStore(db)
    if (db.preferences) db.preferences = preferences(db.preferences, true)
    return { session: { header: { salt: snap.salt, wrapped: snap.wrapped }, raw, key }, db }
  } finally {
    clear.fill(0)
  }
}
// Compare versions and write within the same transaction to prevent two tabs losing edits.
export async function snapshot(next?: Snapshot, previous?: Snapshot): Promise<Snapshot | undefined> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('anxin.local', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('vault')
    req.onerror = () => reject(Error('无法打开本机存储'))
    req.onsuccess = () => {
      const db = req.result,
        tx = db.transaction('vault', next ? 'readwrite' : 'readonly'),
        store = tx.objectStore('vault')
      const get = store.get('snapshot')
      get.onsuccess = () => {
        if (!next) return
        if (get.result?.body.iv !== previous?.body.iv) {
          tx.abort()
          return
        }
        store.put(next, 'snapshot')
      }
      tx.oncomplete = () => {
        db.close()
        resolve(next || get.result)
      }
      tx.onabort = () => {
        db.close()
        reject(Error('保存失败，请检查空间或重新打开最新版本'))
      }
    }
  })
}
type Local = BackupManifest & {
  offline?: 1
  scope?: 'personal' | 'delivery' | 'selection'
  recipient?: string
  preferences?: Store['preferences']
  tabs?: string[]
  groups?: Store['groups']
  contacts?: Store['contacts']
}
// A prefix also prevents pre-offline H5 clients from treating these as ordinary AXB exports.
const magic = utf8.encode('ANX-LOCAL-1\n')
export async function exportPackage(db: Store, password: string, selection?: Selection) {
  if (selection) db = subset(db, selection)
  const manifest: Local = {
    format: 'anxinxia',
    version: 2,
    offline: 1,
    scope: selection ? 'selection' : 'personal',
    exported_at: new Date().toISOString(),
    preferences: selection ? undefined : db.preferences,
    tabs: db.tabs,
    groups: db.groups,
    contacts: db.contacts,
    reminders: db.reminders,
    folders: db.folders,
    items: db.items.map((row) => ({
      ...row,
      data: strings(row.data),
      localKind: row.category,
      category: (Object.prototype.hasOwnProperty.call(categories, row.category)
        ? row.category
        : 'note') as Category,
    })),
  }
  const packed = await packBackup(manifest, async (name) => decode64(db.files[name]), password, true)
  const head = utf8.encode('ANX-LOCAL-1\n' + (selection ? 'selection' : 'personal') + '\n')
  const result = new Uint8Array(head.length + packed.length)
  result.set(head)
  result.set(packed, head.length)
  await restore(result, password)
  return result
}
export async function restore(bytes: Uint8Array, password: string) {
  const local = magic.every((n, i) => bytes[i] === n)
  if (!local && bytes[0] !== 80) throw Error('仅支持加密 AXB 文件')
  const end = local ? bytes.indexOf(10, magic.length) + 1 : 0
  if (local && (!end || end > 80)) throw Error('包头损坏')
  const unpacked = await unpackBackup(bytes.slice(end), password, true)
  try {
    const m = unpacked.manifest as Local
    if (
      !!m.offline !== local ||
      (local &&
        new TextDecoder().decode(bytes.slice(magic.length, end - 1)) !==
          (m.scope === 'delivery'
            ? 'delivery/' + m.recipient
            : m.scope === 'selection'
              ? 'selection'
              : 'personal'))
    )
      throw Error('本地包标记不匹配')
    const db = empty()
    db.folders = m.folders
    db.reminders = m.reminders
    if (local) {
      if (m.contacts?.length) db.contacts = m.contacts
      db.tabs = m.tabs || []
      if (m.scope === 'personal' && m.groups !== undefined) db.groups = m.groups
      if (m.scope === 'personal' && m.preferences) db.preferences = preferences(m.preferences, true)
    }
    for (const r of m.items) {
      const ext = r as typeof r & { localKind?: Kind; links?: string[]; history?: string[] }
      const kind = local ? ext.localKind : r.category
      if (!kind || !Object.prototype.hasOwnProperty.call(labels, kind)) throw Error('未知资料类型')
      db.items.push({
        ...r,
        category: kind,
        links: local ? ext.links || [] : [],
        history: local ? ext.history || [] : [],
      })
      for (const f of r.files) db.files[f.entry] = encode64(await unpacked.file(f.entry))
    }
    prepareLoadedStore(db)
    schedules(db)
    return { db, scope: m.scope || 'personal', recipient: m.recipient }
  } finally {
    unpacked.dispose?.()
  }
}

function prepareLoadedStore(db: Store) {
  validateGroups(db)
  mergeWalletGroups(db)
  validateDateRules(db)
  validateCredentials(db)
  // 0.3.8 在历法字段保留了生日清单里的整段原文。仅拆分明确的月日与附注，不自动启用提醒。
  for (const row of db.items) {
    if (row.category !== 'anniversary' || row.dateRules !== undefined || row.data.date) continue
    const text = String(row.data.calendar ?? '')
    const parts = text.match(/^农历\s+([^\s，,、（(]+)([\s，,、（(].+)$/)
    if (!parts || parseLunar(text)) continue
    const date = parseLunar(parts[1], true)
    if (!date) continue
    const notes = [row.data.notes, parts[2].trim()].filter(Boolean).join('\n')
    if (notes.length > 10000) continue
    row.data.calendar = date.label
    row.data.notes = notes
  }
}
