<script setup lang="ts">
import { ref, computed, shallowRef, onMounted, watch } from 'vue'
import {
  empty,
  labels,
  strings,
  verifySeed,
  schema,
  filterOptions,
  secret,
  search,
  links,
  item,
  allowed,
  deadline,
  plus,
  today,
  schedules,
  complete,
  calendarFile,
  type Store,
  type Kind,
  type RecordItem,
  type Selection,
  type Reminder,
} from './model'
import {
  authenticate,
  create,
  unlock,
  seal,
  snapshot,
  exportPackage,
  restore,
  type Session,
  type Snapshot,
  MAX,
} from './storage'
import { passwordError } from '../src/utils/password-policy'
import { encode64, decode64, encryptBytes, decryptBytes } from '../src/utils/vault-crypto'
import { digest } from '../src/utils/backup-format'
import { generatePassword, passwordGroups } from '../src/utils/credentials'
import { splitText, recognize, readWordText, maxText, type Source } from './intake'
import { htmlNote, photoBytes } from './html-note'

import Mascot from './Mascot.vue'
import VaultIcon from './VaultIcon.vue'
const bridge = (window as any).Offline
const ordered: Kind[] = ['card', 'account', 'phone', 'insurance', 'document', 'note', 'wallet', 'vps']
const tiles = [...new Set([...ordered, ...(Object.keys(labels) as Kind[])])]
const units: Partial<Record<Kind, string>> = {
  card: '张',
  phone: '个',
  wallet: '个',
  vps: '台',
  insurance: '份',
  document: '份',
  contract: '份',
}
const pluginReady = ref(Boolean(bridge?.hasHelper?.()))
function navigate(p: string) {
  if (p === '助手') bridge?.plugin('backup')
  else go(p)
}
const db = shallowRef<Store>(),
  snap = shallowRef<Snapshot>(),
  page = ref('资料'),
  mode = ref('登录')
const error = ref(''),
  notice = ref(''),
  busy = ref(false),
  ready = ref(false),
  readOnly = ref(false)
const reviewed = shallowRef<File>()
const fromCloud = ref(false)
const pass = ref(''),
  again = ref(''),
  backupPass = ref(''),
  check = ref(''),
  file = shallowRef<File>()
const kind = ref<Kind>(),
  filter = ref(''),
  query = ref(''),
  sub = ref(''),
  scope = ref('正常'),
  tab = ref('')
const current = ref(''),
  draft = ref<RecordItem>(),
  selection = ref<Selection>(),
  rem = ref<Reminder>(),
  done = ref<Reminder>(),
  when = ref('')
const selected = computed(() => db.value?.items.find((r) => r.key === current.value))
const schedule = computed(() => (db.value ? schedules(db.value) : []))
const seedRepeat = ref('')
const inputText = ref('')
const photos = shallowRef<string[]>([])
const chosenPhotos = ref<number[]>([])
const sourceStep = ref<'choose' | 'text' | 'notes'>('choose')
const filePicker = ref<HTMLInputElement>()
const candidates = ref<{ source: Source; kind: Kind; summary: string; saved: boolean; skipped: boolean }[]>(
  [],
)
const savedCount = computed(() => candidates.value.filter((c) => c.saved).length)
function summarize(row: RecordItem) {
  const digits =
    row.category === 'card'
      ? row.data.number?.replace(/[ -]/g, '')
      : row.category === 'phone'
        ? row.data.phone?.replace(/[+ -]/g, '')
        : ''
  if (digits && /^\d{8,19}$/.test(digits)) return '尾号 ···· ' + digits.slice(-4)
  return '已识别 ' + (Object.values(row.data).filter(Boolean).length + row.custom_fields.length) + ' 个字段'
}
function reviseKind(i: number) {
  const c = candidates.value[i]
  c.summary = summarize(recognize(c.source, c.kind).row)
}
function chooseNotes() {
  sourceStep.value = 'notes'
  bridge?.openLocalNotes?.()
}
function returnToSource() {
  error.value = notice.value = ''
  if (candidates.value.length && !savedCount.value) candidates.value = []
  else clearImport()
  window.scrollTo(0, 0)
}
const reviewing = ref<number>()
const reviewWarnings = ref<string[]>([])
const hint = ref<Kind | 'auto'>('auto')
const shared = ref(false)
function clearImport() {
  sourceStep.value = 'choose'
  photos.value = []
  chosenPhotos.value = []
  inputText.value = ''
  candidates.value = []
  reviewing.value = undefined
  reviewWarnings.value = []
  hint.value = 'auto'
}
function receiveText() {
  if (readOnly.value || !bridge?.hasText?.()) return
  shared.value = true
  if (db.value && page.value === '资料' && !auth.value) {
    go('识别')
    sourceStep.value = 'text'
    inputText.value = bridge.takeText()
    shared.value = false
  }
}
async function importText(e: Event) {
  const input = e.target as HTMLInputElement
  const source = input.files?.[0]
  input.value = ''
  if (!source) return
  const id = epoch
  const word = /\.docx$/i.test(source.name)
  const html = /\.html?$/i.test(source.name)
  if (
    word || html
      ? source.size > 10 * 1024 * 1024
      : !/\.(?:txt|md|csv|tsv)$/i.test(source.name) || source.size > 400000
  )
    throw Error('请选择 400 KB 以内的文本文件或 10 MiB 以内的 DOCX、HTML 文件')
  let text: string
  try {
    const bytes = new Uint8Array(await source.arrayBuffer())
    ensure(id)
    text = word ? readWordText(bytes) : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Error(word ? '无法读取 Word 正文，请检查文档或另存为文本' : '文件无法读取，请另存为 UTF-8 文本')
  }
  ensure(id)
  if (page.value !== '识别') return
  const note = html ? htmlNote(text) : undefined
  if (note) text = note.text
  if (text.length > maxText || text.includes('\0')) throw Error('请使用 10 万字以内的纯文本')
  photos.value = note?.images ?? []
  if (note)
    notice.value =
      '已读取 ' +
      note.images.length +
      ' 张内嵌图片。' +
      (note.ignored ? '跳过 ' + note.ignored + ' 张外链或不支持的图片。' : '')
  sourceStep.value = 'text'
  inputText.value = text
  window.scrollTo(0, 0)
}
function recognizeInput() {
  return run(async () => {
    candidates.value = splitText(inputText.value).map((source) => {
      const { row } = recognize(source, hint.value)
      return { source, kind: row.category, summary: summarize(row), saved: false, skipped: false }
    })
    window.scrollTo(0, 0)
  })
}
function checkCandidate(i: number) {
  const c = candidates.value[i]
  if (!c || c.saved) return
  const { row, warnings } = recognize(c.source, c.kind)
  if (c.kind === 'note') warnings.push('请核对笔记正文，若分类不符可取消并重新选择。')
  chosenPhotos.value =
    c.kind === 'wallet'
      ? []
      : photos.value.flatMap((_, index) =>
          c.source.raw.includes('[附图 ' + (index + 1) + ']') ? [index] : [],
        )
  reviewWarnings.value = warnings
  reviewing.value = i
  error.value = notice.value = ''
  edit(row)
}
function backToCandidates() {
  page.value = '识别'
  draft.value = undefined
  reviewing.value = undefined
  reviewWarnings.value = []
  error.value = seedRepeat.value = customName.value = ''
  pending.clear()
}
const customName = ref(''),
  customKind = ref('text')
const auth = ref(''),
  verifyPass = ref(''),
  revealed = ref(false)
let session: Session | undefined,
  epoch = 0,
  timer = 0,
  relock = 0,
  authAction: (() => void | Promise<void>) | undefined
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
const rows = computed(
  () =>
    db.value?.items.filter((r) => {
      if (
        scope.value === '归档'
          ? !r.archived_at || r.deleted_at
          : scope.value === '回收站'
            ? !r.deleted_at
            : r.archived_at || r.deleted_at
      )
        return false
      if (scope.value === '收藏' && !r.favorite) return false
      if (kind.value && r.category !== kind.value) return false
      if (
        filter.value &&
        !(r.category === 'account'
          ? r.data.platform?.toLowerCase() === filter.value.toLowerCase()
          : [r.data.product, r.data.form, r.data.region].includes(filter.value))
      )
        return false
      return (
        (!sub.value || r.data.channel?.includes(sub.value) || r.data.status === sub.value) &&
        search(r, query.value)
      )
    }) || [],
)
const filters = computed(() =>
  kind.value === 'account'
    ? db.value!.tabs
    : kind.value === 'card'
      ? [
          ...new Set(
            db
              .value!.items.filter((x) => x.category === 'card' && !x.deleted_at)
              .flatMap((x) => [x.data.product, x.data.form, x.data.region])
              .filter(Boolean),
          ),
        ]
      : [],
)
const preview = computed(() => (selection.value ? db.value!.items.filter((x) => allowed(x).length) : []))
const protectedRow = (r: RecordItem) =>
  r.category === 'wallet' ||
  r.category === 'vps' ||
  r.custom_fields.some((x) => x.kind === 'hidden') ||
  Object.keys(r.data).some((k) => secret(r.category, k) && !!r.data[k])
const count = (k: Kind) =>
  db.value!.items.filter((x) => x.category === k && !x.deleted_at && !x.archived_at).length
const nativeStatus = ref('')
const state = (r: RecordItem) =>
  r.data.status || r.data.platform || r.data.carrier || r.data.provider || r.data.region || labels[r.category]
watch([page, mode, () => Boolean(db.value)], () => window.scrollTo(0, 0), { flush: 'post' })
function switchMode() {
  reset()
  error.value = notice.value = ''
  mode.value = mode.value === '登录' ? '打开资料包' : '登录'
}
function confirmTask(r: Reminder) {
  done.value = r
  when.value = today()
}
function selectFields() {
  go('选择字段')
  selection.value = { grants: {} }
}
function review() {
  if (
    !selection.value ||
    !preview.value.some((r) => allowed(r).some((f) => selection.value!.grants[r.key]?.includes(f.key)))
  ) {
    error.value = '请至少选择一个字段'
    return
  }
  error.value = ''
  page.value = '导出'
}
function cancelAuth() {
  auth.value = verifyPass.value = error.value = ''
  authAction = undefined
}
function reset() {
  seedRepeat.value =
    pass.value =
    again.value =
    check.value =
    backupPass.value =
    verifyPass.value =
    auth.value =
      ''
  reviewed.value = undefined
  fromCloud.value = false
  file.value = undefined
  authAction = undefined
  revealed.value = false
  window.clearTimeout(relock)
}
function go(p = '资料') {
  clearImport()
  customName.value = ''
  pending.clear()
  reset()
  error.value = notice.value = ''
  page.value = p
  draft.value = undefined
  selection.value = undefined
  rem.value = done.value = undefined
  current.value = ''
  tab.value = ''
  query.value = filter.value = sub.value = ''
  kind.value = undefined
  scope.value = '正常'
}
function lock(keepEncryptedDownload = false) {
  shared.value = false
  bridge?.discardText?.()
  const pendingDownload = keepEncryptedDownload && !db.value && fromCloud.value ? file.value : undefined
  epoch++
  readerProof = undefined
  pending.clear()
  go()
  session?.raw.fill(0)
  session = undefined
  db.value = undefined
  mode.value = '登录'
  readOnly.value = false
  busy.value = false
  if (pendingDownload) {
    file.value = pendingDownload
    fromCloud.value = true
    mode.value = '打开资料包'
  }
}
function active() {
  window.clearTimeout(timer)
  if (db.value) timer = window.setTimeout(lock, 300000)
}
function ensure(id: number) {
  if (id !== epoch) throw Error('资料库已锁定')
}
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  const id = epoch
  busy.value = true
  notice.value = error.value = ''
  try {
    await fn()
  } catch (e) {
    if (id === epoch) error.value = e instanceof Error ? e.message : '操作失败'
  } finally {
    if (id === epoch) busy.value = false
  }
}
function updateNotifications() {
  pluginReady.value = Boolean(bridge?.hasHelper?.())
  if (!bridge || !db.value || readOnly.value) return
  const dates = schedule.value
    .map((r) => +new Date(plus(r.event_date, -r.advance_days) + 'T' + (r.time || '09:00')))
    .filter((t) => t > Date.now())
  bridge.schedule(JSON.stringify(dates))
  nativeStatus.value = bridge.notifications() ? '已允许本地通知' : '尚未允许通知'
}
function receiveCloud() {
  if (!ready.value || busy.value || db.value) return
  const size = bridge?.recoverySize?.()
  if (!size) return
  run(async () => {
    const id = epoch
    try {
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX * 2) throw Error('备份大小无效')
      const data = new Uint8Array(size)
      for (let offset = 0, n = 0; offset < size; n++) {
        ensure(id)
        const chunk = decode64(bridge.recoveryChunk())
        if (!chunk.length || offset + chunk.length > size) throw Error('加密备份未接收完整')
        data.set(chunk, offset)
        offset += chunk.length
        if (n % 6 === 5) await new Promise((resolve) => setTimeout(resolve, 0))
      }
      ensure(id)
      const prefix = 'ANX-LOCAL-1\npersonal\n'
      if (new TextDecoder().decode(data.subarray(0, prefix.length)) !== prefix)
        throw Error('仅可恢复个人完整备份')
      reset()
      file.value = new File([data], 'personal.axb', { type: 'application/octet-stream' })
      fromCloud.value = true
      mode.value = '打开资料包'
      window.scrollTo(0, 0)
    } finally {
      bridge.endRecovery()
    }
  })
}
async function autoStage(db: Store, s: Session, automation: Snapshot['automation'], id: number) {
  if (!bridge || !automation) return
  const bytes = await decryptBytes(s.key, automation, s.header.salt, 'weekly-backup')
  try {
    const packed = await exportPackage(db, new TextDecoder().decode(bytes))
    ensure(id)
    if (!bridge.stage(encode64(packed))) throw Error('写入自动备份失败')
  } finally {
    bytes.fill(0)
  }
}
function weekly(enable: boolean) {
  ask(enable ? '授权同签名助手读取加密快照' : '停止生成快照并移除本机待上传副本', async () => {
    const s = session!,
      id = epoch
    let envelope
    if (enable) {
      if (check.value !== backupPass.value || backupPass.value.length < 12)
        throw Error('请两次输入同一独立备份口令，至少 12 位')
      let same = false
      try {
        ;(await authenticate(s.header, backupPass.value)).fill(0)
        same = true
      } catch {}
      if (same) throw Error('请使用与主密码不同的口令')
      envelope = await encryptBytes(
        s.key,
        new TextEncoder().encode(backupPass.value),
        s.header.salt,
        'weekly-backup',
      )
      ensure(id)
    }
    const next = await seal(s, db.value!)
    ensure(id)
    if (enable) {
      next.automation = envelope
      await autoStage(db.value!, s, envelope, id)
    } else if (!bridge.stage('')) throw Error('无法清除上次快照')
    ensure(id)
    await snapshot(next, snap.value)
    snap.value = next
    ensure(id)
    reset()
    notice.value = enable ? '已生成快照，请到助手设置定时同步' : '已关闭，远端副本不受影响'
  })
}
async function save(next: Store) {
  const id = epoch
  if (!session || readOnly.value) throw Error('当前为只读模式')
  const s = session
  const sealed = await seal(s, next)
  const auto = snap.value?.automation
  sealed.automation = auto
  ensure(id)
  await snapshot(sealed, snap.value)
  snap.value = sealed
  ensure(id)
  db.value = next
  updateNotifications()
  if (auto)
    try {
      await autoStage(next, s, auto, id)
    } catch {
      ensure(id)
      error.value = '本地已保存，自动快照更新失败，请手动导出'
    }
}
async function enter(raw: Uint8Array) {
  const id = epoch,
    opened = await unlock(snap.value!, raw)
  ensure(id)
  session = opened.session
  db.value = opened.db
  go()
  active()
  updateNotifications()
  receiveText()
}
async function start() {
  const id = epoch
  if (mode.value === '登录' && snap.value) {
    const raw = await authenticate(snap.value, pass.value)
    ensure(id)
    await enter(raw)
    return
  }
  let next = empty()
  if (mode.value === '打开资料包') {
    if (!file.value || file.value.size > MAX * 2) throw Error('请选择 64 MiB 以内的加密包')
    const result = await restore(new Uint8Array(await file.value.arrayBuffer()), backupPass.value)
    ensure(id)
    if (fromCloud.value && result.scope !== 'personal') throw Error('仅可恢复个人完整备份')
    if (result.scope !== 'personal' || snap.value) {
      const reader = await create(backupPass.value)
      ensure(id)
      readerProof = reader.header
      reader.raw.fill(0)
      readOnly.value = true
      db.value = result.db
      go()
      active()
      notice.value = '只读查看，锁定后退出'
      return
    }
    if (reviewed.value !== file.value) {
      reviewed.value = file.value
      notice.value =
        '解密验证成功，共 ' + result.db.items.length + ' 条资料。请设置新的本机主密码并确认恢复。'
      return
    }
    next = result.db
  }
  if (snap.value) throw Error('请先解锁')
  const msg = passwordError(pass.value)
  if (msg || pass.value !== again.value) throw Error(msg || '两次密码不一致')
  const newSession = await create(pass.value)
  ensure(id)
  session = newSession
  await save(next)
  go()
  active()
  receiveText()
}
function ask(label: string, action: () => void | Promise<void>) {
  if (busy.value) return
  if (readOnly.value) {
    auth.value = label
    authAction = action
    return
  }
  authAction = action
  auth.value = label
  verifyPass.value = ''
}
let readerProof: Session['header'] | undefined
async function verify() {
  const id = epoch,
    action = authAction
  const raw = await authenticate(readOnly.value ? readerProof! : snap.value!, verifyPass.value)
  raw.fill(0)
  ensure(id)
  if (!auth.value || authAction !== action) return
  auth.value = verifyPass.value = ''
  authAction = undefined
  await action?.()
}
function show(r: RecordItem) {
  pending.clear()
  reset()
  current.value = r.key
  draft.value = undefined
  page.value = '详情'
}
function list(k?: Kind, s = '正常') {
  go('列表')
  kind.value = k
  scope.value = s
}
function addField(row: RecordItem) {
  if (!customName.value.trim() || row.custom_fields.length >= 50) {
    error.value = '请输入字段名，每条最多 50 个'
    return
  }
  row.custom_fields.push({
    id: crypto.randomUUID(),
    label: customName.value.trim(),
    kind: customKind.value,
    value: '',
  })
  customName.value = ''
  customKind.value = 'text'
}
function edit(row: RecordItem) {
  pending.clear()
  const begin = () => {
    seedRepeat.value = customName.value = ''
    draft.value = clone(row)
    revealed.value = false
    page.value = '编辑'
  }
  if (selected.value && protectedRow(row)) ask('编辑敏感资料', begin)
  else begin()
}
function reveal() {
  if (revealed.value) {
    revealed.value = false
    return
  }
  ask('显示 30 秒', () => {
    revealed.value = true
    relock = window.setTimeout(() => (revealed.value = false), 30000)
  })
}
const pending = new Map<string, string>()
async function attach(e: Event) {
  const el = e.target as HTMLInputElement,
    f = el.files?.[0]
  el.value = ''
  if (!f) return
  const r = draft.value!,
    id = epoch
  if (!f.size || f.size > 10 * 1024 * 1024 || r.files.length >= 9)
    throw Error('最多 9 个非空附件，每个不超过 10 MiB')
  const bytes = new Uint8Array(await f.arrayBuffer()),
    entry = 'files/' + crypto.randomUUID() + '.gcm'
  const sha256 = await digest(bytes)
  ensure(id)
  pending.set(entry, encode64(bytes))
  bytes.fill(0)
  r.files.push({ entry, file_name: f.name, content_type: 'application/octet-stream', size: f.size, sha256 })
}
async function change(row: RecordItem, remove = false) {
  const next = clone(db.value!),
    r = clone(row)
  r.data = strings(r.data)
  r.title = r.title.trim()
  if (r.category === 'wallet' && r.data.seed?.trim() && r.title.includes(r.data.seed.trim()))
    throw Error('请勿把助记词放入资料名称')
  if (Object.values(r.data).some((v) => v.length > 10000)) throw Error('字段太长，请改用附件')
  if (!r.title || r.title.length > 100) throw Error('名称需为 1～100 字')
  deadline(r)
  if (r.category === 'wallet' && page.value === '编辑')
    verifySeed(r.data.seed, seedRepeat.value, selected.value?.data.seed)
  r.updated_at = new Date().toISOString()
  const index = next.items.findIndex((x) => x.key === r.key)
  if (reviewing.value !== undefined && row === draft.value && r.category !== 'wallet') {
    const id = epoch
    if (r.files.length + chosenPhotos.value.length > 9) throw Error('每条资料最多 9 个附件，请调整选择')
    for (const i of chosenPhotos.value) {
      const src = photos.value[i]
      const bytes = photoBytes(src),
        entry = 'files/' + crypto.randomUUID() + '.gcm'
      const sha256 = await digest(bytes)
      ensure(id)
      next.files[entry] = encode64(bytes)
      const png = src.slice(0, 16).toLowerCase().includes('png')
      r.files.push({
        entry,
        file_name: '附图-' + (i + 1) + (png ? '.png' : '.jpg'),
        content_type: png ? 'image/png' : 'image/jpeg',
        size: bytes.length,
        sha256,
      })
    }
  }
  if (remove) {
    next.items.splice(index, 1)
    next.reminders = next.reminders.filter((x) => x.item !== r.key)
    for (const x of next.items) x.links = x.links.filter((k) => k !== r.key)
  } else {
    for (const f of r.files) if (pending.has(f.entry)) next.files[f.entry] = pending.get(f.entry)!
    if (index < 0) next.items.unshift(r)
    else next.items[index] = r
  }
  const used = new Set(next.items.flatMap((x) => x.files.map((f) => f.entry)))
  for (const k in next.files) if (!used.has(k)) delete next.files[k]
  await save(next)
  pending.clear()
  if (reviewing.value !== undefined && row === draft.value) {
    const c = candidates.value[reviewing.value]
    c.saved = true
    c.summary = ''
    inputText.value = ''
    c.source = { raw: '' }
    notice.value = '已加密保存到' + labels[r.category]
    backToCandidates()
    return
  }
  if (remove || r.archived_at || r.deleted_at) go()
  else show(r)
}
function modify(r: RecordItem, op: string) {
  const copy = clone(r)
  if (op === '删除' && !confirm('将这条资料移到回收站？')) return
  if (op === '彻底删除') {
    ask('永久删除此资料及其附件', () => change(copy, true))
    return
  }
  if (op === '收藏') copy.favorite = !copy.favorite
  if (op === '归档') copy.archived_at = new Date().toISOString()
  if (op === '删除') copy.deleted_at = new Date().toISOString()
  if (op === '恢复') copy.deleted_at = copy.archived_at = null
  run(() => change(copy))
}
async function tabs(values: string[]) {
  const next = clone(db.value!)
  next.tabs = [...new Set(values.map((x) => x.trim()).filter(Boolean))]
  await save(next)
  filter.value = tab.value = ''
}
function reminder() {
  rem.value = {
    key: crypto.randomUUID(),
    title: '',
    event_date: today(),
    time: '09:00',
    advance_days: 7,
    repeat_rule: 'none',
  }
}
async function setReminder(r: Reminder, remove = false) {
  const next = clone(db.value!)
  if (
    !r.title.trim() ||
    !r.event_date ||
    !Number.isInteger(r.advance_days) ||
    r.advance_days < 0 ||
    r.advance_days > 365
  )
    throw Error('请检查提醒标题、日期和提前天数')
  next.reminders = next.reminders.filter((x) => x.key !== r.key)
  if (!remove) next.reminders.push(clone(r))
  await save(next)
  rem.value = undefined
}
function writeFile(name: string, bytes: Uint8Array) {
  if (bridge) {
    bridge.write(name, encode64(bytes))
    return
  }
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
function exportFile(c?: Selection) {
  ask(c ? '导出选定字段' : '导出个人完整备份', async () => {
    if (check.value !== backupPass.value || backupPass.value.length < 12)
      throw Error('请两次输入相同的独立口令，至少 12 位')
    const id = epoch
    let same = false
    try {
      ;(await authenticate(snap.value!, backupPass.value)).fill(0)
      same = true
    } catch {}
    if (same) throw Error('请使用不同于主密码的口令')
    const bytes = await exportPackage(db.value!, backupPass.value, c)
    ensure(id)
    writeFile((c ? 'selection' : 'personal') + '-' + Date.now() + '.axb', bytes)
    reset()
    notice.value = '文件已生成并通过解密校验，请确认保存位置'
  })
}
function grant(c: Selection, key: string, field: string, on: boolean) {
  const set = new Set(c.grants[key] || [])
  if (on) set.add(field)
  else set.delete(field)
  c.grants[key] = Array.from(set)
}
function calendar(r: Reminder, asFile = false) {
  const start = +new Date(plus(r.event_date, -r.advance_days) + 'T' + (r.time || '09:00'))
  if (bridge && !asFile) {
    bridge.calendar(start, r.event_date)
    return
  }
  writeFile('reminder-' + Date.now() + '.ics', calendarFile(start, r.event_date))
}
function finishTask() {
  run(async () => {
    const next = clone(db.value!)
    complete(next, done.value!, when.value)
    await save(next)
    done.value = undefined
  })
}
onMounted(() => {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !bridge) lock()
  })
  for (const name of ['pointerdown', 'keydown', 'input']) document.addEventListener(name, active)
  ;(window as any).refreshPermission = () => {
    updateNotifications()
    receiveCloud()
  }
  ;(window as any).lockVault = () => lock(true)
  ;(window as any).sharedTextReady = receiveText
  ;(window as any).bioOpen = (value: string) => run(() => enter(decode64(value)))
  run(async () => {
    snap.value = await snapshot()
    ready.value = true
  }).then(() => {
    bridge?.pageReady?.()
    receiveCloud()
    receiveText()
  })
})
</script>
<template>
  <main :class="{ home: db && page === '资料', standalone: !db || page === '识别' || page === '编辑' }">
    <header v-if="db && page === '资料'" class="home-head">
      <h1>我的资料</h1>
      <small>{{ readOnly ? '只读' : '本机离线' }}</small
      ><Mascot pose="home" />
      <button class="icon-button" @click="lock()" aria-label="锁定"><VaultIcon name="lock" /></button>
    </header>
    <header v-else-if="db && page === '识别'" class="step-head">
      <button
        v-if="sourceStep === 'choose' || savedCount"
        class="icon-button"
        @click="go()"
        aria-label="关闭"
      >
        <VaultIcon name="close" />
      </button>
      <button v-else class="icon-button" @click="returnToSource" aria-label="返回">
        <VaultIcon name="back" />
      </button>
      <h1>{{ candidates.length ? '核对信息' : '一键信息新增' }}</h1>
      <button class="icon-button" @click="lock()" aria-label="锁定"><VaultIcon name="lock" /></button>
    </header>
    <header v-else>
      <b class="logo"><VaultIcon name="lock" /></b><strong>安心匣</strong
      ><small>{{ readOnly ? '只读' : '本机离线' }}</small>
      <button v-if="db" @click="lock()">锁定</button>
    </header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice && !reviewed" class="notice">{{ notice }}</p>
    <section v-if="!db && ready" class="welcome">
      <p v-if="shared" class="notice">收到分享的文字。进入本地资料库后可核对导入。</p>
      <h1>
        {{
          fromCloud ? '解密云端备份' : mode === '打开资料包' ? mode : snap ? '解锁资料库' : '创建本地资料库'
        }}
      </h1>
      <p v-if="fromCloud">加密备份已取回。请在本机输入备份口令，口令不会发送给助手或服务器。</p>
      <p v-else>资料库保存在本机。忘记主密码无法重置，请另存备份口令。卸载或清除数据前请先导出并验证备份。</p>
      <form @submit.prevent="run(start)" autocomplete="off">
        <template v-if="mode === '打开资料包'">
          <label v-if="!fromCloud"
            >选择个人备份或只读资料包<input
              type="file"
              @change="file = ($event.target as HTMLInputElement).files?.[0]"
          /></label>
          <label
            >{{ fromCloud ? '备份口令' : '资料包独立口令' }}<input type="password" v-model="backupPass"
          /></label>
          <p>
            {{
              snap
                ? '只读打开，不覆盖现有资料。'
                : fromCloud
                  ? '验证通过后，为新手机设置主密码。'
                  : '个人备份将导入新资料库，只读资料包无需创建新库。'
            }}
          </p>
        </template>
        <label v-if="mode === '登录' || (!snap && (!fromCloud || reviewed))"
          >{{ snap ? '主密码' : mode === '登录' || fromCloud ? '新主密码' : '新主密码（只读资料包留空）'
          }}<input type="password" v-model="pass" autocomplete="off"
        /></label>
        <template v-if="!snap && (!fromCloud || reviewed)"
          ><small>至少八位，含英文大小写和特殊字符</small
          ><label>确认主密码<input type="password" v-model="again" /></label
        ></template>
        <p v-if="notice && reviewed" class="notice" role="status">{{ notice }}</p>
        <button class="primary" :disabled="busy">
          {{
            busy
              ? '请稍候…'
              : mode !== '登录'
                ? reviewed && reviewed === file
                  ? '确认恢复到本机'
                  : fromCloud
                    ? snap
                      ? '解密并只读查看'
                      : '验证备份口令'
                    : '打开'
                : snap
                  ? '解锁'
                  : '创建资料库'
          }}
        </button>
      </form>
      <button v-if="bridge && snap && mode === '登录'" @click="bridge.biometric('')">生物识别解锁</button>
      <button
        v-if="bridge && mode === '登录'"
        class="cloud"
        :disabled="busy"
        @click="bridge.plugin('restore')"
      >
        从云端恢复
      </button>
      <small v-if="bridge && mode === '登录' && !pluginReady" class="cloud-hint"
        >需要安装内置备份助手，仅助手可联网。</small
      >
      <button class="alternate" :disabled="busy" @click="switchMode">
        {{ mode === '登录' ? '从备份恢复或打开只读资料包' : '返回' }}
      </button>
    </section>
    <template v-if="db">
      <section v-if="page === '资料'">
        <div class="search">
          <VaultIcon name="find" /><input
            type="search"
            placeholder="搜索名称、账号、银行或手机号"
            v-model="query"
          />
        </div>
        <template v-if="!query">
          <div class="shortcuts">
            <button v-for="s in ['收藏', '归档', '回收站']" :key="s" @click="list(undefined, s)">
              <VaultIcon :name="s" />{{ s }}
            </button>
          </div>
          <h2>
            资料分类<small>共 {{ tiles.length }} 类</small>
          </h2>
          <div class="grid">
            <button class="tile" v-for="k in tiles" :key="k" @click="list(k)">
              <VaultIcon :name="k" /><span
                >{{ labels[k] }}<small>{{ count(k) }} {{ units[k] || '条' }}</small></span
              >
            </button>
          </div>
        </template>
      </section>
      <section v-if="page === '列表'">
        <button @click="go()">‹ 资料库</button>
        <h1>
          {{ kind ? labels[kind] : scope
          }}<button class="primary" v-if="kind && !readOnly" @click="edit(item(kind))">＋ 新增</button>
        </h1>
        <input type="search" v-model="query" placeholder="搜索本分类" />
        <div v-if="kind === 'account' || filters.length" class="strip">
          <button :class="{ sel: !filter }" @click="filter = ''">全部</button>
          <button v-for="f in filters" :class="{ sel: f === filter }" @click="filter = f">{{ f }}</button>
        </div>
        <details v-if="kind === 'account' && !readOnly">
          <summary>管理平台页签</summary>
          <small>按平台名称精确筛选，移除页签保留资料。</small>
          <label>平台名称<input v-model="tab" maxlength="40" /></label
          ><button @click="run(() => tabs([...db!.tabs, tab]))">添加</button>
          <div v-for="(t, i) in db.tabs" class="row">
            {{ t
            }}<button v-if="i" @click="run(() => tabs([t, ...db!.tabs.filter((x) => x !== t)]))">置顶</button>
            <button v-if="tab.trim()" @click="run(() => tabs(db!.tabs.map((x) => (x === t ? tab : x))))">
              改为 {{ tab }}
            </button>
            <button @click="run(() => tabs(db!.tabs.filter((x) => x !== t)))">移除</button>
          </div>
        </details>
        <select v-if="kind === 'account' || kind === 'card'" v-model="sub" aria-label="使用方式或状态">
          <option value="">{{ kind === 'card' ? '不限状态' : '不限状态和渠道' }}</option>
          <option v-for="s in filterOptions(kind)" :key="s">
            {{ s }}
          </option>
        </select>
      </section>
      <section v-if="page === '列表' || (page === '资料' && query)">
        <button class="entry" v-for="r in rows" :key="r.key" @click="show(r)">
          <strong>{{ r.favorite ? '★ ' : '' }}{{ r.title }}</strong
          ><small>{{ state(r) }}</small>
        </button>
        <p v-if="!rows.length">暂无匹配资料</p>
      </section>
      <section v-if="page === '识别' && !readOnly">
        <template v-if="!candidates.length && sourceStep === 'choose'">
          <div class="greeting"><strong>选个来源，我帮你整理！</strong><Mascot pose="jump" /></div>
          <h2>从哪里新增？</h2>
          <div class="sources">
            <button @click="chooseNotes">
              <VaultIcon name="note" /><span>本机笔记分享<small>打开笔记，分享为文本给安心匣</small></span
              ><VaultIcon name="arr" />
            </button>
            <button :disabled="busy" @click="filePicker?.click()">
              <VaultIcon name="file" /><span>选择本地文件<small>支持 TXT、HTML、DOCX 等</small></span
              ><VaultIcon name="arr" />
            </button>
            <input
              hidden
              ref="filePicker"
              type="file"
              accept=".txt,.md,.csv,.tsv,.docx,.html,.htm"
              @change="run(() => importText($event))"
            />
            <button @click="sourceStep = 'text'">
              <VaultIcon name="paste" /><span>粘贴多行文字<small>从短信、邮件或备忘录中复制</small></span
              ><VaultIcon name="arr" />
            </button>
          </div>
          <p class="privacy"><VaultIcon name="lock" />仅在本机识别，确认后才会保存</p>
        </template>
        <div v-else-if="sourceStep === 'notes'" class="panel">
          <h2>本机笔记分享</h2>
          <p>
            在笔记或备忘录中打开一条笔记，选择「分享」或「发送」，按文本分享给「安心匣」。返回后解锁即可核对。
          </p>
          <button v-if="bridge?.openLocalNotes" class="primary" @click="chooseNotes">选择笔记应用</button>
          <p>
            找不到应用时，可自行打开笔记分享或复制文字。要保留图片，请导出含内嵌图片的 HTML
            文件，在上一步选择本地文件。
          </p>
          <button @click="sourceStep = 'text'">粘贴多行文字</button>
        </div>
        <template v-else-if="!candidates.length">
          <p>多条资料用空行或单独一行 --- 分开。仅在本机识别，退出后清空未保存的内容。</p>
          <label
            >笔记或多行文字<textarea
              rows="7"
              v-model="inputText"
              :maxlength="maxText"
              placeholder="平台：邮箱&#10;账号：demo@example.com&#10;密码：示例密码"
              autocomplete="off"
              autocapitalize="off"
              :spellcheck="false"
            ></textarea>
          </label>
          <label
            >资料分类<select v-model="hint">
              <option value="auto">逐条自动识别</option>
              <option v-for="(name, k) in labels" :value="k">{{ name }}</option>
            </select></label
          >
          <button class="primary" :disabled="busy || !inputText.trim()" @click="recognizeInput">
            识别并核对
          </button>
        </template>
        <template v-else>
          <div class="progress">
            <strong>已保存 {{ savedCount }} / {{ candidates.length }} 条</strong><small>仅显示摘要</small>
          </div>
          <progress :max="candidates.length" :value="savedCount" />
          <div class="review">
            <Mascot pose="check" /><strong>{{
              savedCount === candidates.length ? '全部保存好了！' : '识别好了！请逐条核对后再保存。'
            }}</strong>
          </div>
          <div
            class="panel candidate"
            :class="{ active: !c.skipped && !c.saved }"
            v-for="(c, i) in candidates"
            :key="i"
          >
            <div class="row">
              <VaultIcon :name="c.kind" /><strong>{{ i + 1 }} · {{ labels[c.kind] }}</strong
              ><small>{{ c.saved ? '已保存' : c.skipped ? '已跳过' : c.summary }}</small>
            </div>
            <template v-if="!c.saved">
              <select v-if="!c.skipped" v-model="c.kind" @change="reviseKind(i)" aria-label="调整分类">
                <option v-for="(name, k) in labels" :value="k">{{ name }}</option>
              </select>
              <div class="row">
                <button v-if="!c.skipped" class="primary" @click="checkCandidate(i)">核对字段</button>
                <button @click="c.skipped = !c.skipped">{{ c.skipped ? '恢复核对' : '跳过' }}</button>
              </div>
            </template>
          </div>
          <button v-if="!savedCount" @click="returnToSource">修改原文</button>
          <button v-else class="primary" @click="go()">
            {{ savedCount === candidates.length ? '完成' : '结束并放弃未保存的内容' }}
          </button>
        </template>
      </section>
      <section v-if="page === '编辑' && draft">
        <button
          :disabled="busy"
          @click="
            reviewing !== undefined ? backToCandidates() : selected ? show(selected) : list(draft.category)
          "
        >
          取消
        </button>
        <h1>{{ labels[draft.category] }}</h1>
        <template v-if="reviewing !== undefined">
          <p v-for="w in reviewWarnings" class="warn">{{ w }}</p>
          <details v-if="photos.length && draft.category !== 'wallet'">
            <summary>核对附图 · 已选 {{ chosenPhotos.length }} / {{ photos.length }} 张</summary>
            <p>已按图文位置建议勾选。只有选中的图片会加密存入这条资料。</p>
            <label class="check" v-for="(src, i) in photos" :key="i">
              <input type="checkbox" v-model="chosenPhotos" :value="i" />
              附图 {{ i + 1 }}<img width="110" loading="lazy" :src="src" :alt="'附图 ' + (i + 1)" />
            </label>
          </details>
          <details>
            <summary>对照原文 · 可能含敏感信息</summary>
            <p class="field sensitive">{{ candidates[reviewing].source.raw }}</p>
          </details>
        </template>
        <p v-if="draft.category === 'wallet'" class="warn">
          助记词可以控制资产。请确保无人旁观，使用可信输入法，勿截图或复制。请另存离线副本，应用不会验证词序或联网查余额。
        </p>
        <form autocomplete="off" @submit.prevent="run(() => change(draft!))">
          <label
            >资料名称<input
              v-model="draft.title"
              required
              maxlength="100"
              placeholder="使用便于识别的别名，勿填秘密"
          /></label>
          <label v-for="f in schema(draft.category)" :key="f.key"
            >{{ f.label }}
            <select v-if="f.options" v-model="draft.data[f.key]">
              <option value="">未指定</option>
              <option v-for="o in f.options">{{ o }}</option>
            </select>
            <textarea
              v-else-if="f.type === 'textarea'"
              v-model="draft.data[f.key]"
              rows="3"
              :spellcheck="false"
              autocapitalize="off"
            ></textarea>
            <input
              v-else-if="secret(draft.category, f.key)"
              type="password"
              v-model="draft.data[f.key]"
              autocomplete="new-password"
              autocapitalize="off"
              :spellcheck="false"
              @copy.prevent
              @cut.prevent
            />
            <input
              v-else
              :type="f.type || 'text'"
              :step="draft.category === 'insurance' && f.type === 'number' ? 'any' : undefined"
              v-model="draft.data[f.key]"
              :placeholder="f.placeholder"
            />
            <button
              type="button"
              v-if="f.key === 'password'"
              @click="draft.data.password = generatePassword(20, Object.values(passwordGroups))"
            >
              生成随机密码
            </button>
          </label>
          <label v-if="draft.category === 'wallet' && (!selected || selected.data.seed !== draft.data.seed)"
            >再次输入助记词确认<input
              type="password"
              autocomplete="off"
              v-model="seedRepeat"
              autocapitalize="off"
              :spellcheck="false"
              @copy.prevent
              @cut.prevent
          /></label>
          <label v-for="(c, i) in draft.custom_fields"
            >{{ c.label
            }}<input
              v-model="c.value"
              maxlength="10000"
              :type="c.kind === 'hidden' ? 'password' : c.kind"
              @copy.prevent
            /><button type="button" @click="draft.custom_fields.splice(i, 1)">移除字段</button></label
          >
          <details v-if="draft.category !== 'wallet'">
            <summary>添加自定义字段</summary>
            <input v-model="customName" maxlength="80" placeholder="字段名" />
            <select v-model="customKind" aria-label="字段类型">
              <option value="text">文本</option>
              <option value="hidden">隐藏文本</option>
              <option value="date">日期</option>
            </select>
            <button type="button" @click="addField(draft)">添加字段</button>
          </details>
          <details v-if="draft.category !== 'wallet'">
            <summary>关联资料 · {{ draft.links.length }}</summary>
            <label v-for="x in db.items.filter((x) => x.key !== draft!.key && !x.deleted_at)" class="check"
              ><input type="checkbox" :value="x.key" v-model="draft.links" />{{ labels[x.category] }} ·
              {{ x.title }}</label
            >
          </details>
          <label v-if="draft.category !== 'wallet'"
            >{{ draft.category === 'vps' ? '添加 SSH 密钥或附件' : '添加附件'
            }}<input type="file" @change="run(() => attach($event))"
          /></label>
          <div v-for="(f, i) in draft.files" class="row">
            {{ f.file_name }}<button type="button" @click="draft.files.splice(i, 1)">移除</button>
          </div>
          <button class="primary confirm" :disabled="busy">
            <VaultIcon name="yes" />
            {{ reviewing !== undefined ? '确认并加密保存' : '加密保存' }}
          </button>
        </form>
      </section>
      <section v-if="page === '详情' && selected">
        <button @click="list(selected.category)">‹ {{ labels[selected.category] }}</button>
        <h1>{{ selected.title }}<button v-if="!readOnly" @click="edit(selected)">编辑</button></h1>
        <button v-if="protectedRow(selected)" @click="reveal">
          {{ revealed ? '立即隐藏' : '验证后显示敏感信息' }}
        </button>
        <div class="panel">
          <template v-for="f in schema(selected.category)" :key="f.key"
            ><div v-if="selected.data[f.key]" class="field">
              <small>{{ f.label }}</small>
              <span :class="{ sensitive: secret(selected.category, f.key) }" @copy.prevent>{{
                !revealed && secret(selected.category, f.key) ? '••••••••' : selected.data[f.key]
              }}</span>
            </div></template
          >
          <div class="field" v-for="c in selected.custom_fields">
            <small>{{ c.label }}</small
            ><span class="sensitive">{{ c.kind === 'hidden' && !revealed ? '••••••••' : c.value }}</span>
          </div>
          <div class="field" v-for="f in selected.files">
            {{ f.file_name }} · {{ f.size }} B
            <button
              @click="
                ask('导出原始文件，保存后不再受资料库保护', () =>
                  writeFile(f.file_name, decode64(db!.files[f.entry])),
                )
              "
            >
              导出
            </button>
          </div>
        </div>
        <p v-if="deadline(selected)">下次截止 {{ deadline(selected) }}</p>
        <p v-if="selected.history.length">完成记录 {{ selected.history.join('、') }}</p>
        <h3>关联资料</h3>
        <button class="entry" v-for="x in links(db.items, selected)" @click="show(x)">
          {{ x.title }}<small>{{ labels[x.category] }}</small>
        </button>
        <div v-if="!readOnly" class="strip">
          <button
            v-for="op in selected.deleted_at
              ? ['恢复', '彻底删除']
              : selected.archived_at
                ? ['恢复', '删除']
                : ['收藏', '归档', '删除']"
            @click="modify(selected, op)"
          >
            {{ op === '收藏' && selected.favorite ? '取消收藏' : op }}
          </button>
        </div>
      </section>
      <section v-if="page === '提醒'">
        <h1>提醒日程<button v-if="!readOnly" @click="reminder">＋ 新增</button></h1>
        <form v-if="rem" @submit.prevent="run(() => setReminder(rem!))">
          <label>事项明细<input required maxlength="100" v-model="rem.title" /></label>
          <label
            >关联资料<select v-model="rem.item">
              <option value="">无</option>
              <option v-for="r in db.items.filter((r) => !r.deleted_at && !r.archived_at)" :value="r.key">
                {{ r.title }}
              </option>
            </select></label
          >
          <label>日期<input type="date" required v-model="rem.event_date" /></label>
          <label
            >提前天数<input type="number" min="0" max="365" required v-model.number="rem.advance_days"
          /></label>
          <label>通知时间<input type="time" v-model="rem.time" /></label>
          <select v-model="rem.repeat_rule">
            <option
              v-for="(name, k) in {
                none: '不重复',
                daily: '每天',
                weekly: '每周',
                monthly: '每月',
                yearly: '每年',
              }"
              :value="k"
            >
              {{ name }}
            </option>
          </select>
          <button class="primary">保存提醒</button
          ><button type="button" @click="rem = undefined">取消</button>
        </form>
        <p v-if="!schedule.length">暂无待办。填写手机号保号周期或 VPS 续费日后自动生成。</p>
        <div class="panel" v-for="r in schedule" :key="r.key">
          <strong>{{ r.title }}</strong>
          <p :class="{ warn: plus(r.event_date, -r.advance_days) <= today() }">
            截止 {{ r.event_date }} · {{ r.advance_days ? '提前 ' + r.advance_days + ' 天' : '当天' }}
            {{ r.time || '09:00' }} 提醒
          </p>
          <p v-if="r.item">{{ db.items.find((x) => x.key === r.item)?.data.steps }}</p>
          <button @click="calendar(r)">脱敏日历</button>
          <button v-if="bridge" @click="calendar(r, true)">导出脱敏日历文件</button>
          <template v-if="!readOnly"
            ><button @click="confirmTask(r)">已完成</button>
            <template v-if="!r.key.startsWith('auto:')"
              ><button @click="rem = clone(r)">编辑</button
              ><button @click="run(() => setReminder(r, true))">删除</button></template
            >
            <div v-if="done?.key === r.key">
              <label>实际完成日期<input type="date" v-model="when" :max="today()" /></label
              ><button @click="finishTask">确认完成</button>
            </div></template
          >
        </div>
      </section>
      <section v-if="page === '选择字段' && selection && !readOnly">
        <button @click="go('我的')">‹ 返回</button>
        <h1>导出部分资料</h1>
        <p>
          勾选需要的字段，资料名称会随选中字段一起导出。钱包、账号密码、交易所、私密笔记、附件和关联资料均不包含在内。
        </p>
        <div class="panel" v-for="r in preview" :key="r.key">
          <strong>{{ r.title }}</strong>
          <label class="check" v-for="f in allowed(r)" :key="f.key">
            <input
              type="checkbox"
              :checked="selection.grants[r.key]?.includes(f.key)"
              @change="grant(selection!, r.key, f.key, ($event.target as HTMLInputElement).checked)"
            />{{ f.label }} · {{ r.data[f.key] }}
          </label>
        </div>
        <p v-if="!preview.length">暂时没有可导出字段，可先录入保单、银行卡或合同。</p>
        <button v-else class="primary" @click="review">预览选择</button>
      </section>
      <section v-if="page === '我的'">
        <h1>设备与备份</h1>
        <div v-if="bridge" class="panel">
          <strong>插件 · 备份助手</strong>
          <p v-if="!pluginReady">可选安装。只有助手可联网，未安装时所有本地功能照常使用。</p>
          <button v-if="!pluginReady" @click="bridge.plugin('install')">安装内置插件</button>
          <template v-else>
            <p>打开助手会锁定资料库。仅在授权后读取加密快照。</p>
            <button @click="bridge.plugin('backup')">同步与备份</button>
            <button @click="bridge.plugin('family')">家庭传承</button>
          </template>
        </div>
        <div class="panel">
          <strong>本地加密资料库</strong>
          <p>共 {{ db.items.length }} 条资料 · 闲置 5 分钟锁定</p>
          <template v-if="bridge"
            ><button @click="ask('启用生物识别', () => bridge.biometric(encode64(session!.raw)))">
              启用生物识别
            </button>
            <button @click="bridge.disableBio()">关闭生物识别</button>
            <button @click="bridge.permission()">{{ nativeStatus }}</button></template
          >
        </div>
        <div class="panel">
          <strong>备份与导出</strong>
          <p>完整备份用于换机恢复。部分资料可单独导出为只读加密包，打开时无需账号或网络。</p>
          <button @click="go('导出')">导出个人完整备份</button>
          <button @click="selectFields">导出部分资料</button>
          <template v-if="bridge && (snap?.automation || pluginReady)">
            <p>
              可选自动备份会把专用备份口令加密保存在本机，每次保存时生成快照。仅同签名助手能读取此密文包，包含钱包。请另存独立口令。
            </p>
            <template v-if="!snap?.automation"
              ><label>专用备份口令<input type="password" v-model="backupPass" /></label>
              <label>确认备份口令<input type="password" v-model="check" /></label
            ></template>
            <button :disabled="busy" @click="weekly(!snap?.automation)">
              {{ snap?.automation ? '停用自动快照' : '授权读取加密快照' }}
            </button>
          </template>
        </div>
      </section>
      <section v-if="page === '导出'">
        <h1>{{ selection ? '只读资料包' : '个人完整备份' }}</h1>
        <button v-if="selection" @click="page = '选择字段'">‹ 修改选择</button>
        <template v-if="selection"
          ><div
            class="panel"
            v-for="r in preview.filter((x) =>
              allowed(x).some((f) => selection!.grants[x.key]?.includes(f.key)),
            )"
          >
            <strong>{{ r.title }}</strong>
            <p v-for="f in allowed(r).filter((f) => selection!.grants[r.key]?.includes(f.key))">
              {{ f.label }} · {{ r.data[f.key] }}
            </p>
          </div></template
        >
        <p v-else class="warn">包含钱包助记词、所有附件、归档和回收站。请勿交给其他人。</p>
        <p>请为每份用途设置不同的独立口令，与文件分开保管。遗失后无法找回。</p>
        <label
          >独立口令（至少 12 位）<input type="password" autocomplete="new-password" v-model="backupPass"
        /></label>
        <label>再次输入<input type="password" autocomplete="new-password" v-model="check" /></label>
        <button class="primary" :disabled="busy" @click="exportFile(selection)">生成并校验加密包</button>
      </section>
      <footer v-if="page !== '编辑' && page !== '识别'">
        <button v-if="page === '资料' && !readOnly && !query" class="primary quick" @click="go('识别')">
          <VaultIcon name="plus" />一键信息新增
        </button>
        <nav>
          <button
            v-for="p in readOnly
              ? ['资料', '提醒']
              : pluginReady
                ? ['资料', '提醒', '助手', '我的']
                : ['资料', '提醒', '我的']"
            @click="navigate(p)"
            :class="{ sel: page === p || (p === '资料' && ['列表', '详情'].includes(page)) }"
          >
            <VaultIcon :name="p" />{{ p }}
          </button>
        </nav>
      </footer>
      <div v-if="auth" class="mask">
        <form class="panel" @submit.prevent="run(verify)">
          <strong>{{ auth }}</strong
          ><label
            >{{ readOnly ? '资料包口令' : '主密码'
            }}<input type="password" required v-model="verifyPass" autocomplete="off"
          /></label>
          <p v-if="error" class="error">{{ error }}</p>
          <button class="primary" :disabled="busy">验证并继续</button
          ><button type="button" @click="cancelAuth">取消</button>
        </form>
      </div>
    </template>
  </main>
</template>
