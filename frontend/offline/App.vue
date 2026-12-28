<script setup lang="ts">
import { ref, computed, shallowRef, onMounted, watch } from 'vue'
import {
  empty,
  labels,
  strings,
  verifySeed,
  schema,
  secret,
  search,
  links,
  item,
  allowed,
  delivery,
  deadline,
  plus,
  today,
  schedules,
  complete,
  type Store,
  type Kind,
  type RecordItem,
  type Contact,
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

declare const __ICONS__: Record<string, string>
const icons = __ICONS__
const bridge = (window as any).Offline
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
  contact = ref<Contact>(),
  rem = ref<Reminder>(),
  done = ref<Reminder>(),
  when = ref('')
const selected = computed(() => db.value?.items.find((r) => r.key === current.value))
const schedule = computed(() => (db.value ? schedules(db.value) : []))
const seedRepeat = ref('')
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
const preview = computed(() => (contact.value ? db.value!.items.filter((x) => allowed(x).length) : []))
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
watch(page, () => window.scrollTo(0, 0))
function switchMode() {
  reset()
  error.value = notice.value = ''
  mode.value = mode.value === '登录' ? '打开资料包' : '登录'
}
function confirmTask(r: Reminder) {
  done.value = r
  when.value = today()
}
function review(c: Contact) {
  go('导出')
  contact.value = c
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
  file.value = undefined
  authAction = undefined
  revealed.value = false
  window.clearTimeout(relock)
}
function go(p = '资料') {
  customName.value = ''
  pending.clear()
  reset()
  error.value = notice.value = ''
  page.value = p
  draft.value = undefined
  contact.value = undefined
  rem.value = done.value = undefined
  current.value = ''
  tab.value = ''
  query.value = filter.value = sub.value = ''
  kind.value = undefined
  scope.value = '正常'
}
function lock() {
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
  if (!bridge || !db.value || readOnly.value) return
  const dates = schedule.value
    .map((r) => +new Date(plus(r.event_date, -r.advance_days) + 'T' + (r.time || '09:00')))
    .filter((t) => t > Date.now())
  bridge.schedule(JSON.stringify(dates))
  nativeStatus.value = bridge.notifications() ? '已允许本地通知' : '尚未允许通知'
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
  ask(enable ? '授权同签名助手每周读取个人加密快照' : '停止生成快照并移除本机待上传副本', async () => {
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
    notice.value = enable ? '已生成快照，请到助手启用每周上传' : '已关闭，远端副本不受影响'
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
    if (result.scope === 'delivery' || snap.value) {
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
  if (row.title && protectedRow(row)) ask('编辑敏感资料', begin)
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
  if (
    r.category === 'phone' &&
    (!Number.isInteger(+r.data.advance || 0) || +(r.data.advance || 0) < 0 || +(r.data.advance || 0) > 365)
  )
    throw Error('提前天数应为 0～365')
  deadline(r)
  if (r.category === 'wallet' && page.value === '编辑')
    verifySeed(r.data.seed, seedRepeat.value, selected.value?.data.seed)
  r.updated_at = new Date().toISOString()
  const index = next.items.findIndex((x) => x.key === r.key)
  if (remove) {
    next.items.splice(index, 1)
    next.reminders = next.reminders.filter((x) => x.item !== r.key)
    for (const x of next.items) x.links = x.links.filter((k) => k !== r.key)
  } else {
    for (const f of r.files) if (pending.has(f.entry)) next.files[f.entry] = pending.get(f.entry)!
    if (index < 0) next.items.unshift(r)
    else next.items[index] = r
  }
  if (remove || r.archived_at || r.deleted_at) for (const c of next.contacts) delete c.grants[r.key]
  const used = new Set(next.items.flatMap((x) => x.files.map((f) => f.entry)))
  for (const k in next.files) if (!used.has(k)) delete next.files[k]
  await save(next)
  pending.clear()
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
function exportFile(c?: Contact) {
  ask(c ? '生成独立传承包' : '导出个人完整备份', async () => {
    if (check.value !== backupPass.value || backupPass.value.length < 12)
      throw Error('请两次输入相同的独立口令，至少 12 位')
    const id = epoch
    let same = false
    try {
      ;(await authenticate(snap.value!, backupPass.value)).fill(0)
      same = true
    } catch {}
    if (same) throw Error('请使用不同于主密码的口令')
    const bytes = await exportPackage(c ? delivery(db.value!, c) : db.value!, backupPass.value, c?.id)
    ensure(id)
    writeFile((c ? 'delivery-' + c.id : 'personal') + '-' + Date.now() + '.axb', bytes)
    reset()
    notice.value = '文件已生成并通过解密校验，请确认保存位置'
  })
}
function openContact(c?: Contact) {
  go('传承')
  contact.value = c ? clone(c) : { name: '', email: '', id: crypto.randomUUID(), grants: {} }
}
async function saveContact(c: Contact, remove = false) {
  const next = clone(db.value!)
  if (!remove) {
    if (!c.name.trim() || !/^\S+@[^@\s]+\.[^@\s]+$/.test(c.email)) throw Error('请填写姓名和有效邮箱')
    delivery(next, c)
  }
  next.contacts = next.contacts.filter((x) => x.id !== c.id)
  if (!remove) next.contacts.push(clone(c))
  await save(next)
  go('传承')
}
function grant(c: Contact, key: string, field: string, on: boolean) {
  const set = new Set(c.grants[key] || [])
  if (on) set.add(field)
  else set.delete(field)
  c.grants[key] = Array.from(set)
}
function calendar(r: Reminder) {
  const start = +new Date(plus(r.event_date, -r.advance_days) + 'T' + (r.time || '09:00'))
  if (bridge) {
    bridge.calendar(start, r.event_date)
    return
  }
  const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace('.000', '')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Anxin//CN',
    'BEGIN:VEVENT',
    'UID:' + crypto.randomUUID(),
    'DTSTAMP:' + stamp(Date.now()),
    'DTSTART:' + stamp(start),
    'DTEND:' + stamp(start + 900000),
    'SUMMARY:安心匣待办',
    'DESCRIPTION:请解锁查看事项，截止 ' + r.event_date,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
  writeFile('reminder.ics', new TextEncoder().encode(lines.join('\r\n')))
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
  ;(window as any).refreshPermission = updateNotifications
  ;(window as any).lockVault = lock
  ;(window as any).bioOpen = (value: string) => run(() => enter(decode64(value)))
  run(async () => {
    snap.value = await snapshot()
    ready.value = true
  })
})
</script>
<template>
  <main>
    <header>
      <b class="logo">匣</b><strong>安心匣</strong><small>{{ readOnly ? '只读' : '离线版' }}</small
      ><button v-if="db" @click="lock">锁定</button>
    </header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>
    <section v-if="!db && ready" class="welcome">
      <h1>{{ mode === '打开资料包' ? mode : snap ? '解锁资料库' : '创建本地资料库' }}</h1>
      <p>资料库保存在本机。忘记主密码无法重置，请另存备份口令。卸载或清除数据前请先导出并验证备份。</p>
      <form @submit.prevent="run(start)" autocomplete="off">
        <template v-if="mode === '打开资料包'">
          <label
            >选择个人备份或传承包<input
              type="file"
              @change="file = ($event.target as HTMLInputElement).files?.[0]"
          /></label>
          <label>资料包独立口令<input type="password" v-model="backupPass" /></label>
          <p>{{ snap ? '只读打开，不覆盖现有资料。' : '个人备份将导入新资料库，传承包可直接只读打开。' }}</p>
        </template>
        <label v-if="mode === '登录' || !snap"
          >{{ snap ? '主密码' : mode === '登录' ? '新主密码' : '新主密码（传承包留空）'
          }}<input type="password" v-model="pass" autocomplete="off"
        /></label>
        <template v-if="!snap"
          ><small>至少八位，含英文大小写和特殊字符</small
          ><label>确认主密码<input type="password" v-model="again" /></label
        ></template>
        <button class="primary" :disabled="busy">
          {{
            busy
              ? '请稍候…'
              : mode !== '登录'
                ? reviewed && reviewed === file
                  ? '确认恢复到本机'
                  : '打开'
                : snap
                  ? '解锁'
                  : '创建资料库'
          }}
        </button>
      </form>
      <button v-if="bridge && snap && mode === '登录'" @click="bridge.biometric('')">生物识别解锁</button>
      <button @click="switchMode">
        {{ mode === '登录' ? '从备份恢复或打开传承包' : '返回' }}
      </button>
    </section>
    <template v-if="db">
      <section v-if="page === '资料'">
        <h1>我的资料</h1>
        <input type="search" placeholder="搜索名称、账号、银行或手机号" v-model="query" />
        <div v-if="!query">
          <div class="strip">
            <button v-for="s in ['收藏', '归档', '回收站']" @click="list(undefined, s)">{{ s }}</button>
          </div>
          <div class="grid">
            <button class="tile" v-for="(name, k) in labels" @click="list(k)">
              <b
                ><svg width="22" height="22" viewBox="0 0 1024 1024" aria-hidden="true">
                  <path :d="icons[k]" fill="currentColor" /></svg></b
              >{{ name }}<small>{{ count(k) }}</small>
            </button>
          </div>
        </div>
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
          <option value="">不限状态和渠道</option>
          <option
            v-for="s in ['APP', '网站', '正常', '待验证', '受限', '冻结', '封禁', '暂停', '注销', '已过期']"
          >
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
      <section v-if="page === '编辑' && draft">
        <button @click="selected ? show(selected) : list(draft.category)">取消</button>
        <h1>{{ labels[draft.category] }}</h1>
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
            <textarea v-else-if="f.type === 'textarea'" v-model="draft.data[f.key]" rows="3"></textarea>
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
            <input v-else :type="f.type || 'text'" v-model="draft.data[f.key]" :placeholder="f.placeholder" />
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
          <button class="primary" :disabled="busy">加密保存</button>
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
            截止 {{ r.event_date }} · 提前 {{ r.advance_days }} 天
          </p>
          <p v-if="r.item">{{ db.items.find((x) => x.key === r.item)?.data.steps }}</p>
          <button @click="calendar(r)">脱敏日历</button>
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
      <section v-if="page === '传承' && !readOnly">
        <h1>传承管理<button v-if="!contact" @click="openContact()">＋ 联系人</button></h1>
        <p>
          按人选择字段，名称随资料交付。钱包、密码、附件和关联资料不会自动加入。更改授权后需更新已上传包，移除联系人前先在服务端撤销。
        </p>
        <template v-if="contact">
          <label>联系人<input v-model="contact.name" maxlength="80" /></label
          ><label
            >接收邮箱<input
              type="email"
              maxlength="240"
              v-model="contact.email"
              :readonly="db.contacts.some((x) => x.id === contact!.id)"
          /></label>
          <div class="panel" v-for="r in preview">
            <strong>{{ r.title }}</strong>
            <label class="check" v-for="f in allowed(r)"
              ><input
                type="checkbox"
                :checked="contact.grants[r.key]?.includes(f.key)"
                @change="grant(contact!, r.key, f.key, ($event.target as HTMLInputElement).checked)"
              />{{ f.label }} · {{ r.data[f.key] }}</label
            >
          </div>
          <p v-if="!preview.length">请先录入有可交付字段的资料，如保单、银行卡或合同。</p>
          <button @click="run(() => saveContact(contact!))">保存授权</button
          ><button @click="go('传承')">取消</button>
        </template>
        <template v-else>
          <div v-for="c in db.contacts" class="panel">
            <strong>{{ c.name }}</strong>
            <p>{{ c.email }}</p>
            <small>交付编号 {{ c.id }}</small> <button @click="openContact(c)">编辑</button
            ><button @click="ask('移除本机联系人', () => saveContact(c, true))">移除</button>
            <button @click="review(c)">预览并导出</button>
          </div>
        </template>
      </section>
      <section v-if="page === '我的'">
        <h1>设备与备份</h1>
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
          <strong>每周备份</strong>
          <p>请定期导出最新快照。可保存到本地或网盘，再由独立助手上传。锁定后可打开资料包校验。</p>
          <button @click="go('导出')">导出个人完整备份</button>
          <template v-if="bridge">
            <p>
              可选自动备份会把专用备份口令加密保存在本机，每次保存时生成快照。仅同签名助手能读取此密文包，包含钱包。请另存独立口令。
            </p>
            <template v-if="!snap?.automation"
              ><label>专用备份口令<input type="password" v-model="backupPass" /></label>
              <label>确认备份口令<input type="password" v-model="check" /></label
            ></template>
            <button :disabled="busy" @click="weekly(!snap?.automation)">
              {{ snap?.automation ? '停用自动快照' : '启用每周备份快照' }}
            </button>
          </template>
        </div>
      </section>
      <section v-if="page === '导出'">
        <h1>{{ contact ? '交付给 ' + contact.name : '个人完整备份' }}</h1>
        <template v-if="contact"
          ><div
            class="panel"
            v-for="r in preview.filter((x) =>
              allowed(x).some((f) => contact!.grants[x.key]?.includes(f.key)),
            )"
          >
            <strong>{{ r.title }}</strong>
            <p v-for="f in allowed(r).filter((f) => contact!.grants[r.key]?.includes(f.key))">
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
        <button class="primary" :disabled="busy" @click="exportFile(contact)">生成并校验加密包</button>
      </section>
      <nav v-if="page !== '编辑'">
        <button
          v-for="p in readOnly ? ['资料', '提醒'] : ['资料', '提醒', '传承', '我的']"
          @click="go(p)"
          :class="{ sel: page === p }"
        >
          {{ p }}
        </button>
      </nav>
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
