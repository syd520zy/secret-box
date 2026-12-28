<script setup lang="ts">
import { nextTick, ref, computed, shallowRef, onMounted, watch } from 'vue'
import {
  empty,
  labels,
  verifySeed,
  schema,
  displayField,
  filterOptions,
  secret,
  search,
  links,
  groupScope,
  groupsFor,
  setGroups,
  moveGroup,
  groupOf,
  renameGroup,
  phoneMatch,
  item,
  allowed,
  deadline,
  plus,
  today,
  schedules,
  notificationTime,
  reminderTimes,
  dateOptions,
  validateDateRules,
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
import AnniversaryDate from './AnniversaryDate.vue'
import DatePrompt from './DatePrompt.vue'
import { applyDates, choicesFor, settingsFor, syncDates, type Choice, type Timing } from './date-settings'
import PasswordMaker from './PasswordMaker.vue'
import PasswordHealth from './PasswordHealth.vue'
import LoginSource from './LoginSource.vue'
import {
  fields as loginFields,
  names,
  availableFields,
  setPermission,
  copyLogin,
  fillAccount,
  loginType,
  activeLogin,
  commitLogin,
  finishPassword,
  validateCredentials,
  type LoginField,
} from './logins'
import { readWordText, maxText } from './intake'
import {
  ReviewFailure,
  candidate,
  reviewText,
  prepareBatch,
  prepareRecord,
  included,
  type Candidate,
} from './review'
import { authorization } from './authorization'
import CopyButton from './CopyButton.vue'
import CurrencyAccounts from './CurrencyAccounts.vue'
import { primaryFields, hasDeadline, reminderDetail } from './form'
import ImportRow from './ImportRow.vue'
import { htmlNote } from './html-note'

import PreferencesPanel from './PreferencesPanel.vue'
import {
  defaults,
  preferences,
  tileFor,
  tileName,
  applyReminderDefaults,
  newFromTemplate,
  type Preferences,
} from './preferences'
import Mascot from './Mascot.vue'
import VaultIcon from './VaultIcon.vue'
const bridge = (window as any).Offline
const prefs = computed(() => db.value?.preferences ?? defaults())
const settings = ['首页分类', '资料模板', '识别别名', '安全与提醒']
const configuring = computed(() => settings.includes(page.value))
const tiles = computed(() => prefs.value.order.filter((id) => !prefs.value.hidden.includes(id)))
const usedTemplates = computed(
  () => db.value?.items.flatMap((r) => (r.templateId ? [r.templateId] : [])) ?? [],
)
const templateId = ref('')
const template = computed(() => prefs.value.templates.find((t) => t.id === templateId.value))
async function savePreferences(value: Preferences) {
  const next = clone(db.value!)
  next.preferences = preferences(value, page.value !== '识别别名')
  await save(next)
  active()
  if (!error.value) {
    go('我的')
    notice.value = '设置已保存'
  }
}
function openTile(id: string) {
  if (Object.hasOwn(labels, id)) list(id as Kind)
  else {
    list('note')
    templateId.value = id
  }
}
const rowLabel = (r: RecordItem) => tileName(tileFor(r, prefs.value), prefs.value)
const fieldsFor = (r: RecordItem) =>
  r.category === 'note' && r.templateId ? schema('note').filter((f) => r.data[f.key]) : schema(r.category)

const units: Partial<Record<string, string>> = {
  card: '张',
  phone: '个',
  wallet: '个',
  vps: '台',
  insurance: '份',
  document: '份',
  contract: '份',
}
const access = authorization()
const bioEnabled = ref(Boolean(bridge?.bioEnabled?.()))
const canBio = computed(() => bioEnabled.value && !readOnly.value && auth.value !== '启用生物识别')
function refreshBio() {
  bioEnabled.value = Boolean(bridge?.bioEnabled?.())
}
function requestBio() {
  if (busy.value || !bioEnabled.value || readOnly.value || (db.value && !auth.value)) return
  bridge.biometric('', access.begin())
}
function toggleBio() {
  if (bioEnabled.value) ask('关闭生物识别', () => bridge.disableBio(), true)
  else ask('启用生物识别', () => bridge.biometric(encode64(session!.raw), access.begin()), true)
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
const lookup = computed(() => new Map(db.value?.items.map((r) => [r.key, r])))
const records = computed(() => db.value?.items ?? [])
const selected = computed(() => records.value.find((r) => r.key === current.value))
const pendingChanges = computed(
  () => db.value?.items.filter((r) => activeLogin(r) && r.pendingPassword).length || 0,
)
const maker = ref(false)
const sourceRevision = ref(0)
const fromHealth = ref(false)
const staging = computed(() => !!selected.value && (page.value === '详情' || !!selected.value.data.password))
const editedPassword = computed(
  () => staging.value && draft.value?.data.password !== selected.value?.data.password,
)
function importLogin(id: string, keys: LoginField[]) {
  const original = draft.value
  const source = lookup.value.get(id)
  if (!original || !source) return
  const overwrite = keys.filter((k) => original.data[k])
  if (
    overwrite.length &&
    !confirm('将替换当前表单中的' + overwrite.map((k) => names[k]).join('、') + '，继续填入？')
  )
    return
  ask('填入所选凭据', () => {
    const currentSource = lookup.value.get(id)
    if (!currentSource || draft.value !== original) return
    copyLogin(original, currentSource, keys)
    sourceRevision.value++
    notice.value = '已填入' + keys.map((k) => names[k]).join('、') + '，请核对后保存'
  })
}
function startMaker() {
  ask('生成随机密码', () => {
    copied.value = ''
    maker.value = true
  })
}
function applyPassword(password: string) {
  if (!maker.value || !password) return
  if (draft.value) {
    if (staging.value) draft.value.pendingPassword = password
    else {
      draft.value.data.password = password
      draft.value.data.changed_at = today()
    }
    maker.value = false
  } else if (selected.value) {
    const row = clone(selected.value)
    row.pendingPassword = password
    ask('暂存新密码', () => change(row))
  }
}
function resolvePending(accept: boolean) {
  if (
    !selected.value ||
    !confirm(
      accept
        ? '确认已在对应网站或 APP 改密成功？保存后将替换本条原密码。'
        : '放弃暂存的新密码？原密码将保留。',
    )
  )
    return
  const row = clone(selected.value)
  finishPassword(row, accept)
  ask(accept ? '确认替换密码' : '放弃暂存密码', () => change(row))
}
function openById(id: string) {
  const row = lookup.value.get(id)
  if (row) show(row)
}
function inspectPasswords() {
  ask('查看密码安全检查', () => go('密码安全检查'))
}
const shownFields = computed(() =>
  selected.value
    ? schema(selected.value.category).filter(
        (f) =>
          String(selected.value!.data[f.key] ?? '').trim() &&
          (!reminderDetail(f.key) ||
            (hasDeadline(selected.value!) && dateEntries.value.some((r) => r.key.startsWith('auto:')))),
      )
    : [],
)
const shownCustom = computed(
  () => selected.value?.custom_fields.filter((c) => String(c.value ?? '').trim()) ?? [],
)
const linked = computed(() => (selected.value && db.value ? links(records.value, selected.value) : []))
const showOptional = ref(false)
const initialFields = ref<string[]>([])
const fieldsInEditor = computed(() => {
  if (!draft.value) return []
  const core = primaryFields(draft.value)
  const r = draft.value
  const changedType =
    selected.value &&
    ['product', 'sim', 'form', 'usage', 'document_type'].some((k) => selected.value!.data[k] !== r.data[k])
  return fieldsFor(r)
    .filter((f) => r.category !== 'anniversary' || !['calendar', 'date'].includes(f.key))
    .filter(
      (f) =>
        showOptional.value ||
        (core.has(f.key) &&
          (!selected.value ||
            changedType ||
            f.key === 'seed' ||
            (reminderDetail(f.key) && hasDeadline(r)))) ||
        initialFields.value.includes(f.key) ||
        (!reminderDetail(f.key) && !!String(draft.value!.data[f.key] ?? '').trim()),
    )
})
const draftAuto = computed(() =>
  draft.value ? records.value.filter((x) => phoneMatch(draft.value!, x)) : [],
)
const editGroup = ref(false)
const newGroup = ref('')
const groupPanel = ref(false)
const renaming = ref('')
const groupTarget = ref<RecordItem>()
const groupFilter = ref<string | null>(null)
const batch = ref(false)
const checked = ref<string[]>([])
const moving = computed(() => !!groupTarget.value || batch.value)
const groupId = computed(() =>
  groupTarget.value ? groupScope(groupTarget.value) : templateId.value || kind.value || '',
)
const groupNames = computed(() => (db.value ? groupsFor(db.value, groupId.value) : []))
watch([query, filter, sub, groupFilter], () => (checked.value = []))
function openGroups(row?: RecordItem) {
  groupTarget.value = row
  groupPanel.value = true
  tab.value = renaming.value = error.value = ''
}
function cancelBatch() {
  batch.value = false
  checked.value = []
}
function toggleRow(r: RecordItem) {
  if (!batch.value) return show(r)
  checked.value = checked.value.includes(r.key)
    ? checked.value.filter((k) => k !== r.key)
    : [...checked.value, r.key]
}
function updateGroup(to: string, from = '') {
  return run(async () => {
    const next = clone(db.value!)
    const move = moving.value
    const target = groupTarget.value
    const id = groupId.value
    const name = to.trim()
    if (to && !name) throw Error('请输入分组名')
    if (move) to = moveGroup(next, id, target ? [target.key] : checked.value, name)
    else renameGroup(next, from, name, id)
    await save(next)
    if (!move && from && groupFilter.value === from) groupFilter.value = name || null
    if (move && !target && groupFilter.value !== null) groupFilter.value = to
    groupPanel.value = batch.value = false
    checked.value = []
    notice.value = move
      ? '已移动到' + (to || '未分组')
      : from
        ? name
          ? '已修改分组'
          : '已移除分组，资料仍保留'
        : '已新建分组'
  })
}
const schedule = computed(() => (db.value ? schedules(db.value) : []))
const dueCount = computed(
  () => schedule.value.filter((r) => plus(r.event_date, -r.advance_days) <= today()).length,
)
const selectedDates = computed(() => (selected.value ? dateOptions(selected.value) : []))
const dateDialog = shallowRef<{
  choices: Choice[]
  defaults: Timing
  batch: boolean
  configure: boolean
  commit: (timing: Timing | null) => Promise<void>
}>()
const dateEntries = computed(() => schedule.value.filter((r) => r.item === current.value && r.dateField))
const fromAgenda = ref(false)
function offerDates(rows: RecordItem[], batch: boolean, configure: boolean, commit: () => Promise<void>) {
  const choices = ref(rows.flatMap((row) => choicesFor(row, configure))).value
  if (!choices.length) return commit()
  const defaults = { time: prefs.value.time, advance: prefs.value.advance }
  const owner = rows.find((r) => r.key === choices[0].item)!
  dateDialog.value = {
    choices,
    defaults: batch ? defaults : settingsFor(owner, defaults),
    batch,
    configure,
    commit: async (timing) => {
      applyDates(rows, choices, timing)
      await commit()
      dateDialog.value = undefined
    },
  }
}
function configureDates(id: string) {
  if (!db.value || readOnly.value || busy.value) return
  const next = clone(db.value)
  const row = next.items.find((r) => r.key === id)
  if (!row) return
  error.value = ''
  return offerDates([row], false, true, async () => {
    row.updated_at = new Date().toISOString()
    await save(next)
    notice.value = '日期提醒已更新'
  })
}
function cancelDates() {
  dateDialog.value = undefined
  error.value = ''
}
function confirmDates(timing: Timing | null) {
  const dialog = dateDialog.value
  if (dialog) return run(() => dialog.commit(timing))
}
const seedRepeat = ref('')
const inputText = ref('')
const photos = shallowRef<string[]>([])

const sourceStep = ref<'choose' | 'text' | 'notes'>('choose')
const filePicker = ref<HTMLInputElement>()
const candidates = ref<(Candidate | null)[]>([])
const savedCount = computed(() => candidates.value.filter((c) => !c).length)
const invalidRow = ref(-1)
const pendingIndexes = computed(() => included(candidates.value))
async function focusPending(after: number) {
  const i = pendingIndexes.value.find((i) => i > after) ?? pendingIndexes.value[0]
  await nextTick()
  if (i === undefined) {
    window.scrollTo(0, 0)
    return
  }
  document.getElementById('import-' + i)?.scrollIntoView({ block: 'start' })
}
function skipCandidate(i: number) {
  const entry = candidates.value[i]
  if (!entry) return
  entry.skipped = !entry.skipped
  if (i === invalidRow.value) {
    invalidRow.value = -1
    error.value = ''
  }
  focusPending(entry.skipped ? i : i - 1)
}
function reviseKind(i: number, k: Kind) {
  const c = candidates.value[i]
  if (!c) return
  candidates.value[i] = candidate(c.source, k, prefs.value, photos.value.length)
}
function chooseNotes() {
  sourceStep.value = 'notes'
  bridge?.openLocalNotes?.()
}
function returnToSource() {
  error.value = notice.value = ''
  if (candidates.value.length && !savedCount.value) {
    if (candidates.value.some((c) => c?.dirty) && !confirm('返回原文将放弃核对时的修改，继续吗？')) return
    candidates.value = []
  } else clearImport()
  window.scrollTo(0, 0)
}

const hint = ref<Kind | 'auto'>('auto')
const shared = ref(false)
function clearImport() {
  sourceStep.value = 'choose'
  photos.value = []
  inputText.value = ''
  invalidRow.value = -1
  candidates.value = []
  hint.value = 'auto'
}
function receiveText() {
  if (readOnly.value || !bridge?.hasText?.()) return
  shared.value = true
  if (
    db.value &&
    (page.value === '资料' || (page.value === '识别' && sourceStep.value === 'notes')) &&
    !auth.value
  ) {
    go('识别')
    sourceStep.value = 'text'
    inputText.value = bridge.takeText()
    shared.value = false
    try {
      parseInput()
    } catch (e) {
      error.value = e instanceof Error ? e.message : '请检查分享的文字'
    }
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
  parseInput()
}
function parseInput() {
  invalidRow.value = -1
  candidates.value = reviewText(inputText.value, hint.value, prefs.value, photos.value.length)
  window.scrollTo(0, 0)
}
function recognizeInput() {
  return run(async () => parseInput())
}
function saveCandidates(index?: number) {
  return run(async () => {
    const id = epoch,
      rows = candidates.value
    const indexes = included(rows, index)
    invalidRow.value = -1
    let next: Store
    try {
      next = await prepareBatch(db.value!, rows, indexes, photos.value, () => ensure(id))
    } catch (e) {
      ensure(id)
      if (e instanceof ReviewFailure) {
        invalidRow.value = e.index
        error.value = e.message
        await nextTick()
        document.getElementById('import-' + e.index)?.scrollIntoView({ block: 'start' })
        return
      }
      throw e
    }
    ensure(id)
    await offerDates(next.items.slice(0, indexes.length), index === undefined, false, async () => {
      await save(next)
      ensure(id)
      if (rows !== candidates.value) return
      for (const i of indexes) rows[i] = null
      inputText.value = ''
      if (rows.every((c) => c === null)) {
        photos.value = []
        window.scrollTo(0, 0)
      } else await focusPending(index ?? -1)
    })
  })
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
    records.value.filter((r) => {
      if (
        scope.value === '归档'
          ? !r.archived_at || r.deleted_at
          : scope.value === '回收站'
            ? !r.deleted_at
            : r.archived_at || r.deleted_at
      )
        return false
      if (scope.value === '收藏' && !r.favorite) return false
      if (kind.value && tileFor(r, prefs.value) !== (templateId.value || kind.value)) return false
      if (groupFilter.value !== null && groupOf(r, db.value!.tabs) !== groupFilter.value) return false
      if (filter.value && ![r.data.product, r.data.form, r.data.region].includes(filter.value)) return false
      return (
        (!sub.value || r.data.channel?.includes(sub.value) || r.data.status === sub.value) &&
        search(r, query.value)
      )
    }) || [],
)
const filters = computed(() =>
  kind.value === 'card'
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
  !!r.accounts?.length ||
  r.category === 'wallet' ||
  r.category === 'vps' ||
  r.custom_fields.some((x) => x.kind === 'hidden' && x.value?.trim()) ||
  Object.keys(r.data).some((k) => secret(r.category, k) && !!r.data[k])
const count = (k: string) =>
  db.value!.items.filter((x) => tileFor(x, prefs.value) === k && !x.deleted_at && !x.archived_at).length
const nativeStatus = ref('')
const state = (r: RecordItem) =>
  [
    r.data.status,
    r.data.platform,
    r.data.carrier,
    r.data.provider,
    r.data.region,
    r.data.channel,
    rowLabel(r),
  ].find((s) => s && s !== r.title)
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
  access.cancel()
  auth.value = verifyPass.value = error.value = ''
  authAction = undefined
}
const copied = ref('')
let copyFeedback = 0
function copyField(id: string, value: string, sensitive = false) {
  if (busy.value || auth.value) return
  copied.value = ''
  clearTimeout(copyFeedback)
  const owner = current.value
  const write = async () => {
    if (
      !value ||
      owner !== current.value ||
      (id === 'generated' ? !maker.value : !owner || page.value !== '详情')
    )
      return
    const before = epoch
    try {
      if (bridge) {
        if (!bridge.copyField(value)) throw Error()
      } else {
        await navigator.clipboard.writeText(value)
      }
    } catch {
      throw Error('无法确认复制，请检查系统剪贴板权限')
    }
    if (before !== epoch || owner !== current.value) return
    copied.value = id
    clearTimeout(copyFeedback)
    copyFeedback = window.setTimeout(() => (copied.value = ''), 1800)
  }
  if (sensitive)
    ask(id === 'seed' ? '复制助记词到系统剪贴板，粘贴前请确认目标可信' : '复制敏感信息', write, id === 'seed')
  else run(write)
}
function reset() {
  dateDialog.value = undefined
  maker.value = false
  copied.value = ''
  clearTimeout(copyFeedback)
  access.cancel()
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
  fromHealth.value = false
  fromAgenda.value = false
  page.value = p
  draft.value = undefined
  selection.value = undefined
  rem.value = done.value = undefined
  current.value = ''
  groupPanel.value = editGroup.value = false
  groupTarget.value = undefined
  groupFilter.value = null
  batch.value = false
  checked.value = []
  newGroup.value = renaming.value = tab.value = ''
  query.value = filter.value = sub.value = ''
  templateId.value = ''
  kind.value = undefined
  scope.value = '正常'
}
function lock(keepEncryptedDownload = false) {
  shared.value = false
  bridge?.discardText?.()
  const pendingDownload = keepEncryptedDownload && !db.value && fromCloud.value ? file.value : undefined
  access.reset()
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
  if (db.value) timer = window.setTimeout(lock, prefs.value.idleMinutes * 60000)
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
  const dates = reminderTimes(schedule.value)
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
  ask(
    enable ? '授权同签名助手读取加密快照' : '停止生成快照并移除本机待上传副本',
    async () => {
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
    },
    true,
  )
}
async function save(next: Store) {
  const id = epoch
  if (!session || readOnly.value) throw Error('当前为只读模式')
  const s = session
  validateCredentials(next)
  validateDateRules(next)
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
  access.verified()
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
  access.verified()
  go()
  active()
  receiveText()
}
function ask(label: string, action: () => void | Promise<void>, fresh = false) {
  if (busy.value || auth.value) return
  if (!fresh && !readOnly.value && session && access.recent()) {
    return run(async () => {
      await action()
    })
  }
  access.cancel()
  authAction = action
  auth.value = label
  error.value = verifyPass.value = ''
}
let readerProof: Session['header'] | undefined
async function verify() {
  const id = epoch,
    action = authAction
  const raw = await authenticate(readOnly.value ? readerProof! : snap.value!, verifyPass.value)
  raw.fill(0)
  ensure(id)
  if (!auth.value || authAction !== action) return
  await authorized(action)
}
async function authorized(action: typeof authAction) {
  if (!readOnly.value) access.verified()
  auth.value = verifyPass.value = ''
  authAction = undefined
  await action?.()
}
async function acceptBio(value: string, request: number) {
  if (!access.consume(request) || readOnly.value || !bioEnabled.value) return
  const raw = decode64(value)
  try {
    if (!db.value && mode.value === '登录' && snap.value) {
      await enter(raw.slice())
    } else if (session && auth.value && canBio.value && authAction) {
      if (session.raw.length !== raw.length || !session.raw.every((v, i) => v === raw[i]))
        throw Error('资料库已变更，请使用主密码')
      await authorized(authAction)
    }
  } finally {
    raw.fill(0)
  }
}
function show(r: RecordItem) {
  if (page.value === '提醒') fromAgenda.value = true
  if (page.value === '密码安全检查') fromHealth.value = true
  notice.value = ''
  pending.clear()
  reset()
  current.value = r.key
  draft.value = undefined
  page.value = '详情'
  window.scrollTo(0, 0)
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
    draft.value = selected.value ? clone(row) : applyReminderDefaults(clone(row), prefs.value)
    showOptional.value = false
    newGroup.value = ''
    editGroup.value = false
    draft.value.group = selected.value ? groupOf(row, db.value!.tabs) : groupFilter.value || ''
    initialFields.value = shownFields.value.map((f) => f.key)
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
  ask('显示 ' + prefs.value.revealSeconds + ' 秒', () => {
    window.clearTimeout(relock)
    revealed.value = true
    relock = window.setTimeout(() => (revealed.value = false), prefs.value.revealSeconds * 1000)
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
  if (page.value === '编辑' && editGroup.value) {
    renameGroup(next, '', newGroup.value, groupScope(r))
    r.group = newGroup.value.trim()
  }
  prepareRecord(r)
  if (r.category === 'wallet' && page.value === '编辑')
    verifySeed(r.data.seed, seedRepeat.value, selected.value?.data.seed)
  const index = next.items.findIndex((x) => x.key === r.key)
  if (!remove) commitLogin(next.items[index], r)
  const firstDates = index >= 0 && page.value === '编辑' && !dateOptions(next.items[index]).length
  if (index >= 0 && !remove && page.value === '编辑') syncDates(next.items[index], r)
  if (remove) {
    next.items.splice(index, 1)
    next.reminders = next.reminders.filter((x) => x.item !== r.key)
    for (const x of next.items) {
      x.links = x.links.filter((k) => k !== r.key)
      if (x.billingAddress === r.key) delete x.billingAddress
    }
  } else {
    for (const f of r.files) if (pending.has(f.entry)) next.files[f.entry] = pending.get(f.entry)!
    if (index < 0) next.items.unshift(r)
    else next.items[index] = r
  }
  const used = new Set(next.items.flatMap((x) => x.files.map((f) => f.entry)))
  for (const k in next.files) if (!used.has(k)) delete next.files[k]
  const commit = async () => {
    await save(next)
    pending.clear()
    if (remove || r.archived_at || r.deleted_at) go()
    else show(r)
  }
  if (!remove && (index < 0 || firstDates)) await offerDates([r], false, false, commit)
  else await commit()
}
function modify(r: RecordItem, op: string) {
  const copy = clone(r)
  if (op === '删除' && !confirm('将这条资料移到回收站？')) return
  if (op === '彻底删除') {
    ask('永久删除此资料及其附件', () => change(copy, true), true)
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
  setGroups(next, groupId.value, values)
  await save(next)
  renaming.value = tab.value = ''
}
function editReminder(r: Reminder) {
  rem.value = clone(r)
  window.scrollTo(0, 0)
}
function reminder() {
  rem.value = {
    key: crypto.randomUUID(),
    title: '',
    event_date: today(),
    time: prefs.value.time,
    advance_days: prefs.value.advance,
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
  ask(
    c ? '导出选定字段' : '导出个人完整备份',
    async () => {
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
      if (!bridge) notice.value = '文件已生成并通过解密校验，请确认保存位置'
    },
    true,
  )
}
function grant(c: Selection, key: string, field: string, on: boolean) {
  const set = new Set(c.grants[key] || [])
  if (on) set.add(field)
  else set.delete(field)
  c.grants[key] = Array.from(set)
}
function calendar(r: Reminder, asFile = false) {
  const start = notificationTime(r)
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
  watch(
    () => prefs.value.idleMinutes,
    (n) => bridge?.pickerTimeout?.(n),
    { immediate: true },
  )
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
  ;(window as any).bioOpen = (value: string, request: number) => run(() => acceptBio(value, request))
  ;(window as any).bioChanged = refreshBio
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
  <main
    :class="{
      home: db && page === '资料' && !query,
      standalone: !db || page === '识别' || page === '编辑' || configuring,
    }"
  >
    <header v-if="db && page === '资料'" class="home-head">
      <h1>我的资料</h1>
      <small>{{ readOnly ? '只读' : '本机离线' }}</small
      ><Mascot pose="home" />
      <button class="icon-button" @click="lock()" aria-label="锁定"><VaultIcon name="lock" /></button>
    </header>
    <header v-else-if="db && page === '识别'" class="step-head">
      <button
        v-if="sourceStep === 'choose' || savedCount"
        :disabled="busy"
        class="icon-button"
        @click="go()"
        aria-label="关闭"
      >
        <VaultIcon name="close" />
      </button>
      <button v-else :disabled="busy" class="icon-button" @click="returnToSource" aria-label="返回">
        <VaultIcon name="back" />
      </button>
      <h1>{{ candidates.length ? '核对信息' : '一键信息新增' }}</h1>
      <button class="icon-button" @click="lock()" aria-label="锁定"><VaultIcon name="lock" /></button>
    </header>
    <header v-else>
      <b class="logo"><VaultIcon name="lock" /></b><strong>安心匣</strong
      ><small>{{ readOnly ? '只读' : '本机离线' }}</small>
      <button v-if="db" class="icon-button" aria-label="锁定" @click="lock()">
        <VaultIcon name="lock" />
      </button>
    </header>
    <p
      v-if="error && !auth && !groupPanel && !(page === '识别' && candidates.length && invalidRow >= 0)"
      class="error"
      role="alert"
    >
      {{ error }}
    </p>
    <p v-if="notice && !reviewed" class="notice">{{ notice }}</p>
    <section v-if="!db && ready" class="welcome">
      <p v-if="shared" class="notice">已收到文字，解锁后直接核对。未保存的内容将明文显示。</p>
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
      <button v-if="bioEnabled && snap && mode === '登录'" @click="requestBio">生物识别解锁</button>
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
          <button v-if="!readOnly && pendingChanges" class="entry login-card" @click="inspectPasswords">
            <VaultIcon name="lock" /><span>{{ pendingChanges }} 条改密待确认</span><VaultIcon name="arr" />
          </button>
          <h2>
            资料分类<small>共 {{ tiles.length }} 类</small>
          </h2>
          <div class="grid">
            <button class="tile" v-for="k in tiles" :key="k" @click="openTile(k)">
              <VaultIcon :name="k.startsWith('tpl-') ? 'file' : k" /><span
                >{{ tileName(k, prefs) }}<small>{{ count(k) }} {{ units[k] || '条' }}</small></span
              >
            </button>
          </div>
        </template>
      </section>
      <section v-if="page === '列表'">
        <h1 class="section-title">
          <button aria-label="返回资料库" class="icon-button" @click="go()"><VaultIcon name="back" /></button>
          <span>{{ template?.name || (kind ? labels[kind] : scope) }}</span>
          <button
            class="primary add"
            v-if="kind && !readOnly && !batch"
            @click="edit(template ? newFromTemplate(template) : item(kind))"
          >
            <VaultIcon name="plus" />新增
          </button>
        </h1>
        <div class="search">
          <VaultIcon name="find" /><input type="search" v-model="query" placeholder="搜索本分类" />
        </div>
        <div v-if="kind && !readOnly" class="strip chips">
          <button :class="{ sel: groupFilter === null }" @click="groupFilter = null">全部</button>
          <button v-if="!batch" class="group-tool" @click="openGroups()">
            <VaultIcon name="plus" />分组
          </button>
          <button v-if="!batch && rows.length" class="group-tool" @click="batch = true">批量移动</button>
          <button
            v-for="g in [...groupNames, '']"
            :class="{ sel: groupFilter === g }"
            @click="groupFilter = g"
          >
            {{ g || '未分组' }}
          </button>
        </div>
        <div v-if="filters.length" class="strip chips">
          <button :class="{ sel: !filter }" @click="filter = ''">全部卡片</button>
          <button v-for="f in filters" :class="{ sel: f === filter }" @click="filter = f">{{ f }}</button>
        </div>
        <select v-if="kind === 'account' || kind === 'card'" v-model="sub" aria-label="使用方式或状态">
          <option value="">{{ kind === 'card' ? '不限状态' : '不限状态和渠道' }}</option>
          <option v-for="s in filterOptions(kind)" :key="s">
            {{ s }}
          </option>
        </select>
      </section>
      <section v-if="page === '列表' || (page === '资料' && query)">
        <div v-if="batch" class="batch-bar">
          <button class="link" @click="cancelBatch">取消</button>
          <button
            class="link"
            @click="checked = checked.length === rows.length ? [] : rows.map((r) => r.key)"
          >
            {{ checked.length && checked.length === rows.length ? '清空' : '全选' }}
          </button>
          <button class="primary" :disabled="!checked.length" @click="openGroups()">
            移动 ({{ checked.length }})
          </button>
        </div>
        <button
          class="entry record"
          v-for="r in rows"
          :key="r.key"
          :aria-pressed="batch ? checked.includes(r.key) : undefined"
          @click="toggleRow(r)"
        >
          <VaultIcon :name="r.category" />
          <span
            ><strong>{{ r.favorite ? '★ ' : '' }}{{ r.title }}</strong
            ><small>{{ [groupOf(r, db.tabs), state(r)].filter(Boolean).join(' · ') }}</small></span
          >
          <strong v-if="batch">{{ checked.includes(r.key) ? '☑' : '☐' }}</strong
          ><VaultIcon v-else name="arr" />
        </button>
        <div v-if="!rows.length" class="empty">
          <Mascot pose="check" /><strong>{{
            query || filter || sub || groupFilter !== null ? '暂无匹配资料' : '这里还没有资料'
          }}</strong>
          <small v-if="kind && !readOnly">{{
            query || sub ? '试试更换关键词或筛选条件' : '点击右上角「新增」保存第一条'
          }}</small>
        </div>
      </section>
      <section v-if="page === '识别' && !readOnly" :class="{ reviewing: pendingIndexes.length }">
        <template v-if="!candidates.length && sourceStep === 'choose'">
          <div class="greeting"><strong>选个来源，我帮你整理！</strong><Mascot pose="jump" /></div>
          <h2>从哪里新增？</h2>
          <div class="sources">
            <button @click="chooseNotes">
              <VaultIcon name="note" /><span>本机笔记分享<small>解锁笔记，选中文字或分享给安心匣</small></span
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
            在笔记应用中打开笔记，有锁时先解锁。长按文字，选择「全选 → 安心匣」。找不到入口时，选择「分享 →
            文本 → 安心匣」。回到安心匣解锁后即可核对。
          </p>
          <button v-if="bridge?.openLocalNotes" class="primary" @click="chooseNotes">选择笔记应用</button>
          <p>
            找不到应用时，可自行打开笔记分享或复制文字。要保留图片，请导出含内嵌图片的 HTML
            文件，在上一步选择本地文件。
          </p>
          <button @click="sourceStep = 'text'">粘贴多行文字</button>
        </div>
        <template v-else-if="!candidates.length">
          <p>账号可以每行一条，其他资料用空行或 --- 分开。核对时显示原文，请注意周围环境。</p>
          <label
            >笔记或多行文字<textarea
              rows="7"
              v-model="inputText"
              :maxlength="maxText"
              placeholder="APP 账号：&#10;示例邮箱：账号/密码&#10;示例应用：账号/密码"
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
          <div v-if="savedCount === candidates.length" class="panel">
            <h2>已加密保存 {{ savedCount }} 条资料</h2>
            <button class="primary" @click="go()">完成</button>
            <button @click="go('识别')">继续新增</button>
          </div>
          <template v-else>
            <div class="bulk-bar">
              <div>
                共 {{ candidates.length }} 条<small
                  >已保存 {{ savedCount }} · 已跳过
                  {{ candidates.length - savedCount - pendingIndexes.length }}</small
                >
              </div>
              <button v-if="pendingIndexes.length" class="primary" :disabled="busy" @click="saveCandidates()">
                {{ busy ? '保存中…' : '一键确认（' + pendingIndexes.length + '）' }}
              </button>
              <button v-else class="primary" :disabled="busy" @click="go()">完成</button>
            </div>
            <small class="review-hint">可直接修改。确认即加密保存，跳过的资料不会写入。</small>

            <template v-for="i in pendingIndexes" :key="candidates[i]!.row.key">
              <ImportRow
                :entry="candidates[i]!"
                :groups="groupsFor(db, groupScope(candidates[i]!.row))"
                @skip="skipCandidate(i)"
                :problem="invalidRow === i ? error : ''"
                @input="invalidRow === i && (error = '')"
                :index="i"
                :images="photos"
                :busy="busy"
                @reclassify="(k) => reviseKind(i, k)"
                @save="saveCandidates(i)"
              />
            </template>
            <div v-if="candidates.some((c) => c?.skipped)" class="panel">
              <strong>已跳过 · 不会保存</strong>
              <template v-for="(c, i) in candidates" :key="i">
                <div class="row" v-if="c?.skipped">
                  第 {{ i + 1 }} 条 · {{ c.row.title
                  }}<button @click="skipCandidate(i)" :disabled="busy">恢复</button>
                </div>
              </template>
            </div>
            <button v-if="!savedCount" :disabled="busy" @click="returnToSource">修改原文</button>
            <button v-else-if="pendingIndexes.length" :disabled="busy" @click="go()">
              结束并放弃未保存的内容
            </button>
          </template>
        </template>
      </section>
      <section class="editor" v-if="page === '编辑' && draft">
        <button
          class="link cancel"
          :disabled="busy"
          @click="selected ? show(selected) : openTile(tileFor(draft, prefs))"
        >
          取消
        </button>
        <h1><VaultIcon :name="draft.category" />{{ selected ? '编辑' : '新增' }}{{ rowLabel(draft) }}</h1>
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
          <div class="group-line">
            <label v-if="!editGroup"
              >所属分组<select v-model="draft.group">
                <option value="">未分组</option>
                <option v-for="g in groupsFor(db, groupScope(draft))">{{ g }}</option>
              </select></label
            >
            <label v-else
              >新分组名称<input required v-model="newGroup" maxlength="40" placeholder="例如 工作"
            /></label>
            <button type="button" class="link" @click="editGroup = !editGroup">
              {{ editGroup ? '取消' : '＋ 新建分组' }}
            </button>
          </div>
          <LoginSource
            v-if="fillAccount(draft)"
            :key="sourceRevision"
            :row="draft"
            :items="db.items"
            @apply="importLogin"
          />
          <details v-if="fillAccount(draft)" class="login-card">
            <summary>
              允许其他资料填入{{
                availableFields(draft).length
                  ? ' · ' +
                    availableFields(draft)
                      .map((k) => names[k])
                      .join('、')
                  : ''
              }}
            </summary>
            <small>仅限本机资料库内使用。先填写下方账号或密码，再勾选需要开放的字段并保存。</small>
            <label class="check" v-for="k in loginFields" :key="k">
              <input
                type="checkbox"
                :disabled="!String(draft.data[k] ?? '').trim()"
                :checked="availableFields(draft).includes(k)"
                @change="setPermission(draft, k, ($event.target as HTMLInputElement).checked)"
              />允许填入{{ names[k] }}
            </label>
          </details>
          <AnniversaryDate v-if="draft.category === 'anniversary'" :row="draft" />
          <label v-for="f in fieldsInEditor" :key="f.key"
            >{{ displayField(draft.category, f, draft.data) }}
            <select v-if="f.options" v-model="draft.data[f.key]">
              <option value="">未指定</option>
              <option v-for="o in f.options">{{ o }}</option>
            </select>
            <input
              v-else-if="f.key === 'currency'"
              v-model="draft.data.currency"
              list="currency-list"
              maxlength="8"
              autocapitalize="characters"
              :placeholder="f.placeholder"
            />
            <textarea
              v-else-if="f.type === 'textarea'"
              v-model="draft.data[f.key]"
              rows="3"
              autocomplete="off"
              :spellcheck="false"
              autocapitalize="off"
            ></textarea>
            <input
              v-else-if="secret(draft.category, f.key)"
              :readonly="f.key === 'password' && !!draft.pendingPassword"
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

            <template v-if="f.key === 'password' && draft.data.usage !== '设备 / 门锁'">
              <small v-if="draft.pendingPassword">{{
                selected?.pendingPassword
                  ? '请在资料详情处理待确认的新密码'
                  : '加密保存后到详情复制新密码，原密码暂时保留'
              }}</small>
              <small v-else-if="editedPassword">密码已编辑。保存或撤销本次编辑后可分步改密。</small>
              <button type="button" v-else @click="startMaker">随机生成强密码</button>
              <button
                type="button"
                v-if="draft.pendingPassword && !selected?.pendingPassword"
                @click="finishPassword(draft, false)"
              >
                撤销暂存
              </button>
            </template>
          </label>
          <label
            v-if="
              draft.category === 'card' &&
              db.items.some((x) => x.category === 'address' && !x.archived_at && !x.deleted_at)
            "
          >
            关联账单地址
            <select v-model="draft.billingAddress">
              <option value="">未关联</option>
              <option
                v-for="a in db.items.filter(
                  (x) =>
                    x.category === 'address' &&
                    !x.deleted_at &&
                    (!x.archived_at || x.key === draft!.billingAddress),
                )"
                :value="a.key"
              >
                {{ a.title }}
              </option>
            </select>
          </label>
          <CurrencyAccounts
            v-if="
              draft.category === 'card' &&
              (showOptional ||
                draft.accounts?.length ||
                ['综合账户', '多币种账户'].includes(draft.data.product) ||
                /香港|Hong Kong|HK/i.test(draft.data.region || '') ||
                /wise/i.test(draft.data.bank || ''))
            "
            :row="draft"
          />
          <button
            v-if="showOptional || fieldsInEditor.length < fieldsFor(draft).length"
            type="button"
            class="more-fields"
            @click="showOptional = !showOptional"
          >
            {{ showOptional ? '收起选填项' : '＋ 补充详细配置' }}
          </button>
          <datalist id="currency-list">
            <option
              v-for="code in ['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'GBP', 'CAD', 'AUD', 'SGD', 'TWD']"
              :value="code"
            />
          </datalist>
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
            <summary>关联资料 · {{ new Set([...draft.links, ...draftAuto.map((x) => x.key)]).size }}</summary>
            <small v-if="draftAuto.length">完整号码匹配，更新号码后自动调整。</small>
            <label v-for="x in draftAuto" class="check"
              ><input type="checkbox" checked disabled />{{ x.title }} · 自动关联</label
            >
            <label
              v-for="x in db.items.filter(
                (x) => x.key !== draft!.key && !x.deleted_at && !draftAuto.includes(x),
              )"
              class="check"
              ><input type="checkbox" :value="x.key" v-model="draft.links" />{{ rowLabel(x) }} ·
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
            加密保存
          </button>
        </form>
      </section>
      <section class="detail" v-if="page === '详情' && selected">
        <button v-if="fromAgenda" class="link" @click="go('提醒')">‹ 返回提醒日程</button>
        <button v-else-if="fromHealth" class="link" @click="inspectPasswords">‹ 返回密码安全检查</button>
        <button v-else class="link" @click="openTile(tileFor(selected, prefs))">
          ‹ {{ rowLabel(selected) }}
        </button>
        <h1 class="section-title">
          <VaultIcon :name="selected.category" /><span>{{ selected.title }}</span
          ><CopyButton
            label="资料名称"
            :copied="copied === 'title'"
            @click="copyField('title', selected.title)"
          />
          <button class="primary" v-if="!readOnly" @click="edit(selected)">编辑</button>
        </h1>
        <button class="entry" v-if="!readOnly" @click="openGroups(selected)">
          <span>分组 · {{ groupOf(selected, db.tabs) || '未分组' }}</span
          ><span class="link">移动分组</span>
        </button>
        <div class="login-card" v-if="!readOnly && loginType(selected) && activeLogin(selected)">
          <small v-if="availableFields(selected).length"
            >允许其他资料填入 ·
            {{
              availableFields(selected)
                .map((k) => names[k])
                .join('、')
            }}</small
          >
          <template v-if="selected.pendingPassword">
            <strong>新密码待确认</strong>
            <small>复制到对应网站或 APP 完成改密后再确认。下方仍为原密码。</small>
            <button class="primary" @click="copyField('pending', selected.pendingPassword, true)">
              {{ copied === 'pending' ? '已复制' : '复制新密码' }}
            </button>
            <div class="login-actions">
              <button class="link" @click="resolvePending(false)">放弃新密码</button
              ><button @click="resolvePending(true)">已改密，替换原密码</button>
            </div>
          </template>
          <button v-else class="link" @click="startMaker">随机生成强密码</button>
        </div>
        <button
          v-if="!readOnly && !selected.archived_at && !selected.deleted_at && selectedDates.length"
          class="entry"
          @click="configureDates(selected.key)"
        >
          <VaultIcon name="提醒" /><span v-if="dateEntries.length"
            >已设 {{ dateEntries.length }} 项提醒<small>最近日期 {{ dateEntries[0].event_date }}</small></span
          >
          <span v-else
            >日期提醒<small v-if="selectedDates[0]?.lunar">下次公历 {{ selectedDates[0].date }}</small></span
          ><span class="link">{{ dateEntries.length ? '调整提醒' : '设置提醒' }}</span>
        </button>
        <button class="more-fields" v-if="protectedRow(selected)" @click="reveal">
          <VaultIcon name="eye" />
          {{ revealed ? '立即隐藏' : '验证后显示敏感信息' }}
        </button>
        <small class="clipboard-hint">{{
          bridge
            ? '复制后 30 秒尝试清除，切到后台时可能延至返回应用。'
            : '复制会写入系统剪贴板，请在使用后手动清除。'
        }}</small>
        <span class="copy-state" role="status" v-if="copied">已复制</span>
        <div class="panel" v-if="shownFields.length || shownCustom.length || selected.files.length">
          <template v-for="f in shownFields" :key="f.key"
            ><div class="field">
              <small>{{
                f.key === 'expiry_date' ? f.label : displayField(selected.category, f, selected.data)
              }}</small>
              <span :class="{ sensitive: secret(selected.category, f.key) }" @copy.prevent>{{
                !revealed && secret(selected.category, f.key) ? '••••••••' : selected.data[f.key]
              }}</span>
              <CopyButton
                :label="f.label"
                :copied="copied === f.key"
                @click="copyField(f.key, selected.data[f.key], secret(selected.category, f.key))"
              /></div
          ></template>
          <div class="field" v-for="c in shownCustom">
            <small>{{ c.label }}</small
            ><span class="sensitive">{{ c.kind === 'hidden' && !revealed ? '••••••••' : c.value }}</span>
            <CopyButton
              :label="c.label"
              :copied="copied === 'custom-' + c.id"
              @click="copyField('custom-' + c.id, c.value, c.kind === 'hidden')"
            />
          </div>
          <div class="field attachment" v-for="f in selected.files">
            {{ f.file_name }} · {{ f.size }} B
            <button
              @click="
                ask(
                  '导出原始文件，保存后不再受资料库保护',
                  () => writeFile(f.file_name, decode64(db!.files[f.entry])),
                  true,
                )
              "
            >
              导出
            </button>
          </div>
        </div>
        <div class="panel" v-for="(a, i) in selected.accounts">
          <div class="field">
            <small>币种</small><strong>{{ a.currency }}</strong>
            <CopyButton
              label="币种"
              :copied="copied === 'currency-' + i"
              @click="copyField('currency-' + i, a.currency)"
            />
          </div>
          <div class="field" v-if="a.name">
            <small>账户名称</small><span>{{ a.name }}</span>
            <CopyButton
              label="账户名称"
              :copied="copied === 'name-' + i"
              @click="copyField('name-' + i, a.name)"
            />
          </div>
          <div class="field" v-if="a.number">
            <small>账号 / IBAN</small><span class="sensitive">{{ revealed ? a.number : '••••••••' }}</span>
            <CopyButton
              :label="a.currency + '账号 / IBAN'"
              :copied="copied === 'number-' + i"
              @click="copyField('number-' + i, a.number, true)"
            />
          </div>
          <div class="field" v-if="a.routing">
            <small>银行代码 / Routing / SWIFT</small
            ><span class="sensitive">{{ revealed ? a.routing : '••••••••' }}</span>
            <CopyButton
              :label="a.currency + '银行代码'"
              :copied="copied === 'routing-' + i"
              @click="copyField('routing-' + i, a.routing, true)"
            />
          </div>
        </div>
        <p
          v-if="
            selected.category === 'phone' && selected.data.days && !selected.data.due && deadline(selected)
          "
        >
          下次截止 {{ deadline(selected) }}
        </p>
        <p v-if="selected.history.length">完成记录 {{ selected.history.join('、') }}</p>
        <h3 v-if="linked.length">关联资料</h3>
        <button class="entry" v-for="x in linked" @click="show(x)">
          {{ x.title
          }}<small
            >{{ selected.billingAddress === x.key ? '账单地址' : rowLabel(x)
            }}{{ phoneMatch(selected, x) ? ' · 自动关联' : '' }}</small
          >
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
      <section class="agenda" v-if="page === '提醒'">
        <h1>
          提醒日程<button class="primary add" v-if="!readOnly && !rem" @click="reminder">
            <VaultIcon name="plus" />新增
          </button>
        </h1>
        <form class="panel" v-if="rem" @submit.prevent="run(() => setReminder(rem!))">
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
        <div v-if="!schedule.length && !rem" class="empty">
          <Mascot pose="jump" /><strong>暂无待办</strong
          ><small>保存带日期的资料时可以设置提醒，也可以从资料详情随时补设。</small>
        </div>
        <p v-if="bridge && schedule.length && nativeStatus === '尚未允许通知' && !readOnly" class="warn">
          尚未允许本地通知<button class="link" @click="bridge.permission()">去开启</button>
        </p>
        <div class="panel" v-for="r in schedule" :key="r.key">
          <div class="date-title">
            <span :class="{ soon: plus(r.event_date, -r.advance_days) <= today() }"
              >{{ r.event_date.slice(5, 7) }}月<b>{{ r.event_date.slice(8) }}</b></span
            ><strong>{{ r.title }}</strong>
          </div>
          <p :class="{ warn: plus(r.event_date, -r.advance_days) <= today() }">
            {{ r.dateField ? '事项日期' : '截止' }} {{ r.event_date }} ·
            {{ r.advance_days ? '提前 ' + r.advance_days + ' 天' : '当天' }} {{ r.time || '09:00' }} 提醒
          </p>
          <small v-if="r.lunar">{{ r.lunar.label }} · 按农历重复</small
          ><small v-else-if="r.annualDay">每年提醒</small>
          <button class="link" v-if="r.item && lookup.has(r.item)" @click="openById(r.item)">查看资料</button>
          <button class="link" v-if="!readOnly && r.item && r.dateField" @click="configureDates(r.item)">
            调整提醒
          </button>
          <p v-if="r.item">{{ db.items.find((x) => x.key === r.item)?.data.steps }}</p>
          <button v-if="!readOnly" class="complete" @click="confirmTask(r)">已完成</button>
          <button @click="calendar(r)">脱敏日历</button>
          <button v-if="bridge" @click="calendar(r, true)">导出脱敏日历文件</button>
          <template v-if="!readOnly">
            <template v-if="!r.dateField"
              ><button @click="editReminder(r)">编辑</button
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
      <PreferencesPanel
        v-if="configuring && !readOnly"
        :key="page"
        :initial="prefs"
        :section="page"
        :busy="busy"
        :used="usedTemplates"
        @save="(value) => run(() => savePreferences(value))"
        @cancel="go('我的')"
      />
      <PasswordHealth
        v-if="page === '密码安全检查' && !readOnly"
        :db="db"
        @open="openById"
        @back="go('我的')"
      />
      <section class="profile" v-if="page === '我的'">
        <div class="profile-head">
          <Mascot pose="check" /><span
            ><strong>本地资料库</strong
            ><small>{{ db.items.length }} 条资料 · 闲置 {{ prefs.idleMinutes }} 分钟锁定</small></span
          >
        </div>
        <h2>个性设置</h2>
        <div class="menu-list">
          <button @click="inspectPasswords">
            <VaultIcon name="lock" /><span>密码安全检查<small>查看重复密码、弱密码和待确认改密</small></span
            ><VaultIcon name="arr" />
          </button>
          <button v-for="(setting, i) in settings" :key="setting" @click="go(setting)">
            <VaultIcon :name="['资料', 'document', 'note', '提醒'][i]" /><span>{{ setting }}</span
            ><VaultIcon name="arr" />
          </button>
        </div>
        <template v-if="bridge">
          <h2>设备权限</h2>
          <div class="menu-list">
            <button
              type="button"
              role="switch"
              :aria-checked="bioEnabled"
              aria-label="生物识别"
              @click="toggleBio"
            >
              <VaultIcon name="lock" /><span
                >生物识别<small>{{
                  bioEnabled ? '已开启 · 解锁与敏感操作' : '用指纹或面容验证身份'
                }}</small></span
              >
              <i class="toggle"></i>
            </button>
            <button @click="bridge.permission()">
              <VaultIcon name="提醒" /><span
                >本地通知<small>{{ nativeStatus }}</small></span
              ><VaultIcon name="arr" />
            </button>
          </div>
        </template>
        <h2>备份与导出</h2>
        <div class="menu-list">
          <button @click="go('导出')">
            <VaultIcon name="资料" /><span>导出个人完整备份<small>换机恢复，包含全部资料与附件</small></span
            ><VaultIcon name="arr" />
          </button>
          <button @click="selectFields">
            <VaultIcon name="eye" /><span>导出部分资料<small>选择字段，生成只读加密包</small></span
            ><VaultIcon name="arr" />
          </button>
        </div>
        <template v-if="bridge">
          <h2>
            备份助手<small>{{ pluginReady ? '已安装' : '可选插件' }}</small>
          </h2>
          <div class="menu-list">
            <button v-if="!pluginReady" @click="bridge.plugin('install')">
              <VaultIcon name="助手" /><span>安装内置插件<small>仅助手联网，离线功能可独立使用</small></span
              ><VaultIcon name="arr" />
            </button>
            <template v-else>
              <button @click="bridge.plugin('backup')">
                <VaultIcon name="助手" /><span>同步与备份<small>打开助手后会锁定资料库</small></span
                ><VaultIcon name="arr" />
              </button>
              <button @click="bridge.plugin('family')">
                <VaultIcon name="我的" /><span>家庭传承</span><VaultIcon name="arr" />
              </button>
            </template>
          </div>
        </template>
        <details v-if="snap?.automation || pluginReady">
          <summary>自动快照 · {{ snap?.automation ? '已授权' : '未授权' }}</summary>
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
        </details>
      </section>
      <section class="backup" v-if="page === '导出'">
        <button class="link" @click="go('我的')">‹ 返回我的</button>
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
        <p v-if="bridge">校验完成后，在系统文件选择器中指定保存位置。看到“已写入所选位置”才表示保存成功。</p>
        <p>请为每份用途设置不同的独立口令，与文件分开保管。遗失后无法找回。</p>
        <label
          >独立口令（至少 12 位）<input type="password" autocomplete="new-password" v-model="backupPass"
        /></label>
        <label>再次输入<input type="password" autocomplete="new-password" v-model="check" /></label>
        <button class="primary" :disabled="busy" @click="exportFile(selection)">生成并校验加密包</button>
      </section>
      <footer v-if="page !== '编辑' && page !== '识别' && !configuring">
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
            <VaultIcon :name="p" />{{ p
            }}<span v-if="p === '提醒' && dueCount" class="due-count" aria-hidden="true">{{
              dueCount > 99 ? '99+' : dueCount
            }}</span>
          </button>
        </nav>
      </footer>
      <div class="mask" v-if="groupPanel" @click.self="groupPanel = false">
        <form class="panel sheet" @submit.prevent="updateGroup(tab, renaming)">
          <h2>
            {{ batch ? '移动 ' + checked.length + ' 条资料' : groupTarget ? '移动分组' : '管理分组'
            }}<button type="button" class="icon-button" aria-label="关闭" @click="groupPanel = false">
              <VaultIcon name="close" />
            </button>
          </h2>
          <div v-if="moving" class="choices">
            <button
              type="button"
              v-for="g in ['', ...groupNames]"
              :class="{ sel: groupTarget && g === groupOf(groupTarget, db.tabs) }"
              @click="updateGroup(g)"
            >
              {{ g || '未分组' }}
            </button>
          </div>
          <div class="group-line">
            <label
              >{{ renaming ? '修改名称' : '新建分组'
              }}<input v-model="tab" placeholder="分组名称" required maxlength="40"
            /></label>
            <button class="link" :disabled="busy || !tab.trim()">
              {{ moving ? '新建并移动' : renaming ? '保存' : '新建' }}
            </button>
          </div>
          <p v-if="error" class="error">{{ error }}</p>
          <template v-if="!moving">
            <small v-if="groupNames.length">移除分组会保留资料。</small>
            <div v-for="(t, i) in groupNames" class="row">
              <strong>{{ t }}</strong>
              <button
                v-if="i"
                type="button"
                class="link"
                @click="run(() => tabs([t, ...groupNames.filter((x) => x !== t)]))"
              >
                置顶
              </button>
              <button type="button" class="link" @click="renaming = tab = t">改名</button>
              <button type="button" class="link danger" @click="updateGroup('', t)">移除</button>
            </div>
          </template>
        </form>
      </div>
      <DatePrompt
        v-if="dateDialog"
        :options="dateDialog.choices"
        :defaults="dateDialog.defaults"
        :configure="dateDialog.configure"
        :batch="dateDialog.batch"
        :busy="busy"
        :error="error"
        :notify="!bridge || nativeStatus !== '尚未允许通知'"
        @cancel="cancelDates"
        @submit="confirmDates"
      />
      <PasswordMaker
        v-if="maker"
        :stage="staging"
        :busy="busy"
        :error="error"
        :copied="copied === 'generated'"
        @cancel="maker = false"
        @apply="applyPassword"
        @copy="copyField('generated', $event, true)"
      />
      <div v-if="auth" class="mask">
        <form class="panel" @submit.prevent="run(verify)">
          <h2>{{ auth }}</h2>
          <button v-if="canBio" class="primary" type="button" :disabled="busy" @click="requestBio">
            生物识别验证
          </button>
          <label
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
