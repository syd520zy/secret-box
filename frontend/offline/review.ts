import { parseLunar, nextLunar, lunarCalendar } from './lunar'
import { structured } from './structured'
import { recognize, splitText, type Source } from './intake'
import {
  groupScope,
  ensureGroup,
  today,
  deadline,
  strings,
  verifySeed,
  type Kind,
  type RecordItem,
  type Store,
} from './model'
import { applyReminderDefaults, type Preferences } from './preferences'
import { photoBytes } from './html-note'
import { digest } from '../src/utils/backup-format'
import { encode64 } from '../src/utils/vault-crypto'

export class ReviewFailure extends Error {
  constructor(
    readonly index: number,
    reason: string,
  ) {
    super('第 ' + (index + 1) + ' 条 · ' + reason)
  }
}
export function prepareRecord(r: RecordItem) {
  r.data = strings(r.data)
  r.title = r.title.trim()
  if (r.category === 'wallet' && r.data.seed?.trim() && r.title.includes(r.data.seed.trim()))
    throw Error('请勿把助记词放入资料名称')
  if (
    Object.values(r.data).some((v) => v.length > 10000) ||
    r.custom_fields.some((f) => f.value.length > 10000)
  )
    throw Error('字段太长，请改用附件')
  if (!r.title || r.title.length > 100) throw Error('名称需为 1～100 字')
  if (r.accounts) {
    if (r.category !== 'card' || r.accounts.length > 50) throw Error('每条银行卡资料最多保存 50 个币种账户')
    for (const a of r.accounts) {
      a.currency = a.currency.trim().toUpperCase()
      if (
        !a.currency ||
        a.currency.length > 12 ||
        a.name.length > 80 ||
        a.number.length > 128 ||
        a.routing.length > 128
      )
        throw Error('请填写币种并检查账户字段长度')
    }
  }
  if (r.category === 'document' && r.completedExpiry !== r.data.expiry_date) delete r.completedExpiry
  if (r.category === 'anniversary' && lunarCalendar(r.data.calendar)) {
    const lunar = parseLunar(r.data.calendar)
    if (!lunar || !nextLunar(lunar, today())) throw Error('请核对农历月日和闰月，或改用公历日期')
    r.data.calendar = lunar.label
  }
  deadline(r)
  r.updated_at = new Date().toISOString()
}

export function candidate(source: Source, hint: Kind | 'auto', prefs: Preferences, photoCount: number) {
  const { row, warnings } = recognize(source, hint, prefs.aliases)
  return draft(source, row, warnings, prefs, photoCount)
}
function draft(source: Source, row: RecordItem, warnings: string[], prefs: Preferences, photoCount: number) {
  const keys = Object.keys(row.data)
  applyReminderDefaults(row, prefs)
  if (row.category === 'wallet' && !keys.includes('seed')) keys.push('seed')
  const photos: number[] = []
  if (row.category !== 'wallet') {
    for (let i = 0; i < photoCount; i++) if (source.raw.includes('[附图 ' + (i + 1) + ']')) photos.push(i)
  }
  return { source, row, warnings, keys, photos, repeat: '', preserve: false, skipped: false, dirty: false }
}
export type Candidate = ReturnType<typeof candidate>
export function reviewText(text: string, hint: Kind | 'auto', prefs: Preferences, photoCount: number) {
  const entries = structured(text)
  if (entries) return entries.map(({ source, row, warnings }) => draft(source, row, warnings, prefs, 0))
  return splitText(text, prefs.aliases).map((s) => candidate(s, hint, prefs, photoCount))
}
export function included(rows: (Candidate | null)[], index?: number) {
  return rows.flatMap((c, i) => (c && !c.skipped && (index === undefined || i === index) ? [i] : []))
}

// Prepare one transaction for the whole selection. Nothing is written if any record fails.
export async function prepareBatch(
  db: Store,
  rows: (Candidate | null)[],
  indexes: number[],
  images: string[],
  ensure: () => void,
) {
  const files = { ...db.files }
  const additions: RecordItem[] = []
  const grouping = { ...db, items: [] }
  const keys = new Set(db.items.map((r) => r.key))
  let bytesUsed = 0
  for (const i of indexes) {
    const c = rows[i]
    if (!c || c.skipped) continue
    try {
      const r: RecordItem = JSON.parse(JSON.stringify(c.row))
      if (keys.has(r.key)) throw Error('这条资料已保存')
      keys.add(r.key)
      delete r.quickFill
      prepareRecord(r)
      if (r.group) r.group = ensureGroup(grouping, groupScope(r), r.group)
      if (c.preserve && r.category !== 'wallet' && r.category !== 'note') {
        if (c.source.raw.length > 10000 || r.custom_fields.length >= 50)
          throw Error('原文过长或自定义字段已满')
        r.custom_fields.push({
          id: crypto.randomUUID(),
          label: '导入原文',
          value: c.source.raw,
          kind: 'hidden',
        })
      }
      if (r.category === 'wallet') verifySeed(r.data.seed, c.repeat, undefined)
      else {
        if (r.files.length + c.photos.length > 9) throw Error('每条资料最多 9 个附件，请调整选择')
        for (const n of c.photos) {
          const src = images[n]
          if (!src) throw Error('找不到附图，请重新选择')
          const bytes = photoBytes(src),
            entry = 'files/' + crypto.randomUUID() + '.gcm'
          try {
            bytesUsed += bytes.length
            if (bytesUsed > 32 * 1024 * 1024) throw Error('附图过多，请分批导入')
            const sha256 = await digest(bytes)
            ensure()
            files[entry] = encode64(bytes)
            r.files.push({
              entry,
              file_name: '附图-' + (n + 1) + (src.startsWith('data:image/png') ? '.png' : '.jpg'),
              content_type: 'application/octet-stream',
              size: bytes.length,
              sha256,
            })
          } finally {
            bytes.fill(0)
          }
        }
      }
      additions.push(r)
    } catch (e) {
      throw new ReviewFailure(i, e instanceof Error ? e.message : '请检查内容')
    }
  }
  if (!additions.length) throw Error('没有待确认的资料')
  return { ...grouping, files, items: [...additions, ...db.items] }
}
