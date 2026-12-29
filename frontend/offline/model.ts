import { parseLunar, nextLunar, lunarCalendar, type LunarDay } from './lunar'
import { fields, categories, type Category } from '../src/config'
import { isSensitive } from '../src/utils/credentials'
import type { BackupManifest } from '../src/utils/backup-format'

export const labels = {
  card: '银行卡',
  account: '账号密码',
  phone: '手机号',
  exchange: '交易所',
  vps: 'VPS 服务器',
  wallet: '钱包',
  address: '地址簿',
  insurance: '保险信息',
  document: '个人证件',
  contract: '合同',
  anniversary: '纪念日',
  matter: '关键事项',
  note: '私密笔记',
}
export type Kind = keyof typeof labels
export type Field = { key: string; label: string; type?: string; options?: string[]; placeholder?: string }
const text = (key: string, label: string, type = 'text', placeholder = ''): Field => ({
  key,
  label,
  type,
  placeholder,
})
const pick = (key: string, label: string, ...options: string[]): Field => ({ key, label, options })
const region = text('region', '国家或地区'),
  status = pick('status', '状态', '正常', '待验证', '受限', '冻结', '封禁', '暂停', '注销', '已过期')
const contact = text('contact', '联系邮箱或电话')
const account = [
  pick('channel', '使用方式', 'APP', '网站', 'APP 和网站'),
  status,
  region,
  text('registered', '注册日期', 'date'),
]
const reminderFields = [
  text('advance', '提前天数', 'number', '留空按 7 天计算'),
  text('time', '提醒时间', 'time'),
]
const currency = text('currency', '币种', 'text', '可选，如 CNY、USD 或 HKD')
const more: Partial<Record<Kind, Field[]>> = {
  card: [
    region,
    pick('product', '产品类型', '借记卡', '信用卡', '预付卡', 'U卡', '综合账户', '多币种账户', '其他'),
    pick('form', '卡片形态', '实体卡', '虚拟卡'),
    text('network', '卡组织'),
    text('accountNo', '主账户号码', 'password'),
    text('debitNo', '附属卡号', 'password'),
    text('serial', '卡序号'),
    text('funding', '充值方式 / 网络'),
    text('asset', '扣款资产'),
    text('challenge', '密保问题及答案', 'password'),
    text('login', '网银账号', 'password'),
    text('loginPassword', '网银密码', 'password'),
    text('paymentPin', '支付密码', 'password'),
    text('securityCode', '流动保安编号', 'password'),
    status,
    text('billing', '账单地址快照', 'textarea'),
    contact,
    currency,
    text('fees', '年费及消费要求'),
  ],
  account: [
    pick('usage', '账号类型', '通用', '证券', '设备 / 门锁', '银行支付密码'),
    ...account,
    text('securityId', '证券号', 'password'),
    text('fundId', '资金账号', 'password'),
    text('marketId', '股东号 / 一码通', 'password'),
    text('device', '设备 / 位置'),
    text('adminCode', '管理员口令', 'password'),
    text('challenge', '密保问题及答案', 'password'),
  ],
  address: [
    text('holder', '收件人'),
    region,
    text('state', '州 / 省'),
    text('stateCode', '州 / 省代码'),
    text('city', '城市'),
    text('district', '区 / 县'),
    text('street', '街道门牌'),
    text('line2', '楼栋 / 公寓 / 房号'),
    text('localStreet', '中文街道'),
    text('full', '完整地址', 'textarea'),
    text('zip', '邮编'),
    contact,
  ],
  insurance: [
    text('productName', '产品名称'),
    text('cycle', '缴费周期'),
    text('billingDay', '缴费月日', 'text', '如 05-01'),
  ],
  document: [text('mobile', '联系手机'), text('workplace', '工作单位 / 位置')],
  phone: [
    text('phone', '号码（含区号）'),
    region,
    text('carrier', '运营商'),
    pick('sim', '卡片形态', '实体 SIM', 'eSIM', '虚拟号码'),
    text('iccid', 'ICCID', 'password'),
    text('eid', '设备 EID', 'password'),
    text('activationCode', '激活码', 'password'),
    text('puk', 'PUK', 'password'),
    text('purchased', '购买日期', 'date'),
    text('app', '关联 APP / 网站'),
    text('appLogin', 'APP 登录信息', 'password'),
    text('appPassword', 'APP 登录密码', 'password'),
    status,
    text('activated', '激活日期', 'date'),
    text('plan', '套餐、费用及充值方式'),
    text('steps', '保号要求和操作步骤', 'textarea'),
    text('last', '上次有效操作', 'date'),
    text('days', '每隔多少天保号', 'number'),
    text('due', '下次充值 / 保号截止日', 'date'),
    pick('renewal', '充值重复', '单次', '每年'),
    ...reminderFields,
  ],
  exchange: [
    ...fields.account,
    ...account,
    text('uid', 'UID'),
    text('kyc', '实名状态及认证地区'),
    text('residence', '登记地址'),
    text('fund', '资金密码', 'password'),
    text('chains', '链上地址（每行填写币种、网络、地址、Memo 和用途）', 'textarea'),
  ],
  vps: [
    text('provider', '服务商'),
    region,
    status,
    text('publicIP', '公网 IP / IPv6'),
    text('privateIP', '内网 IP'),
    text('spec', 'CPU、内存、磁盘及流量'),
    text('os', '操作系统'),
    text('user', '登录用户名'),
    text('port', 'SSH 端口'),
    text('password', '登录密码', 'password'),
    text('phrase', '密钥口令', 'password'),
    text('fingerprint', 'SSH 指纹'),
    text('panel', '控制台与面板地址'),
    text('panelPort', '面板端口'),
    text('panelPath', '面板路径', 'password'),
    text('panelUser', '面板用户名'),
    text('panelPassword', '面板密码', 'password'),
    text('keyRef', 'SSH 密钥文件名或位置', 'password'),
    text('backup', '备份位置及方法', 'textarea'),
    text('rules', '安全组、防火墙和开放端口', 'textarea'),
    text('services', '部署服务、域名、目录与管理方式', 'textarea'),
    text('maintenance', '用途、保活及备份记录', 'textarea'),
    currency,
    text('price', '购买日期及费用'),
    text('renew', '续费日期', 'date'),
    ...reminderFields,
  ],
  wallet: [
    text('network', '网络名称'),
    text('loginInfo', '钱包登录信息', 'password'),
    text('publicAddress', '公开地址'),
    text('walletApp', '钱包应用'),
    text('path', '派生路径'),
    text('seed', '助记词（按原顺序输入）', 'password'),
    text('phrase', '可选附加口令', 'password'),
  ],
}
export function schema(kind: Kind): Field[] {
  const base = Object.prototype.hasOwnProperty.call(categories, kind) ? fields[kind as Category] : []
  if (kind === 'card') return [...(more.card || []).slice(0, 3), ...base, ...(more.card || []).slice(3)]
  if (kind === 'document')
    return [
      ...base.flatMap((f) =>
        f.key === 'expiry_date' ? [text('valid_from', '有效期起', 'date'), f, ...reminderFields] : [f],
      ),
      ...more.document!,
    ]
  if (kind === 'insurance') return [currency, ...base, ...more.insurance!]
  if (kind === 'account') return [more.account![0], ...base, ...more.account!.slice(1)]
  return [...base, ...(more[kind] || [])]
}
export function displayField(kind: Kind, field: Field, data: Record<string, string>) {
  if (kind === 'account' && data.usage === '银行支付密码' && field.key === 'password') return '支付密码'
  if (kind === 'account' && data.usage === '设备 / 门锁' && field.key === 'password') return '日常口令'
  if (kind === 'card' && data.product === 'U卡' && field.key === 'currency') return '结算币种'
  if (kind === 'card' && field.key === 'bank') return '银行 / 发卡平台'
  if (kind === 'document' && field.key === 'expiry_date') return '有效期至（长期留空）'
  if (kind === 'insurance' && ['premium', 'coverage'].includes(field.key)) {
    const amount = field.key === 'premium' ? '保费' : '保额'
    const code = data.currency?.trim()
    return code ? amount + '（' + code + '）' : amount + '（原单位）'
  }
  return field.label
}
export function secret(kind: Kind, key: string) {
  return (
    (kind === 'vps' && ['backup', 'maintenance', 'rules', 'services', 'panel'].includes(key)) ||
    (kind === 'note' && (key === 'content' || key === 'notes')) ||
    (kind === 'account' && key === 'notes') ||
    isSensitive(kind, key) ||
    isSensitive(kind === 'exchange' ? 'account' : kind, key) ||
    schema(kind).some((f) => f.key === key && f.type === 'password')
  )
}
export type CurrencyAccount = { currency: string; number: string; routing: string; name: string }
export type RecordItem = Omit<BackupManifest['items'][number], 'category'> & {
  category: Kind
  group?: string
  quickFill?: ('username' | 'password')[]
  pendingPassword?: string
  billingAddress?: string
  accounts?: CurrencyAccount[]
  completedExpiry?: string
  dateRules?: DateRule[]
  templateId?: string
  links: string[]
  history: string[]
}
export type DateRule = { field: string; annual: boolean; advance: number; time: string; done?: string }
export type DateOption = {
  field: string
  label: string
  date: string
  lunar?: LunarDay
  annual: boolean
  auto: boolean
}
export type Reminder = {
  dateField?: string
  lunar?: LunarDay
  annualDay?: string
  key: string
  title: string
  item?: string
  event_date: string
  advance_days: number
  enabled?: boolean | number
  repeat_rule: string
  completed_at?: string | null
  time?: string
}
export type Store = {
  preferences?: import('./preferences').Preferences
  items: RecordItem[]
  files: Record<string, string>
  tabs: string[]
  groups?: Record<string, string[]>
  reminders: Reminder[]
  folders: BackupManifest['folders']
  // Preserve legacy metadata only inside old encrypted personal archives.
  contacts?: unknown[]
}
export type Selection = { grants: Record<string, string[]> }
export function empty(): Store {
  return { items: [], files: {}, tabs: [], reminders: [], folders: [] }
}
export function item(category: Kind): RecordItem {
  const now = new Date().toISOString()
  return {
    key: crypto.randomUUID(),
    title: '',
    category,
    data: {},
    custom_fields: [],
    files: [],
    links: [],
    history: [],
    favorite: false,
    created_at: now,
    updated_at: now,
    security_level: 2,
  }
}
export function verifySeed(value: string | undefined, repeat: string, previous?: string) {
  if (!value?.trim()) throw Error('请填写助记词')
  if (value !== previous && value !== repeat) throw Error('两次输入的助记词不一致，请核对词序与空格')
}
export function strings(data: Record<string, string | number>) {
  return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]))
}
export function search(row: RecordItem, q: string) {
  const safe = [
    'platform',
    'username',
    'bank',
    'holder_name',
    'phone',
    'carrier',
    'region',
    'provider',
    'publicIP',
    'network',
    'status',
    'city',
    'uid',
    'usage',
    'productName',
    'device',
    'app',
    'walletApp',
    'product',
    'form',
    'channel',
    'website',
  ]
  return [row.title, labels[row.category], ...safe.map((k) => row.data[k])].join(' ').toLowerCase().includes(q.trim().toLowerCase())
}
export function links(rows: RecordItem[], row: RecordItem) {
  return rows.filter(
    (x) =>
      x.key !== row.key &&
      !x.deleted_at &&
      (x.links.includes(row.key) ||
        row.links.includes(x.key) ||
        x.billingAddress === row.key ||
        row.billingAddress === x.key ||
        phoneMatch(row, x)),
  )
}
function phoneKey(s = '') {
  const v = s
    .trim()
    .replace(/[()\s.-]/g, '')
    .replace(/^00/, '+')
  if (!/^\+?\d{7,15}$/.test(v)) return ''
  return v.replace(/^\+/, '')
}
export function phoneMatch(a: RecordItem, b: RecordItem) {
  const [phone, account] = a.category === 'phone' ? [a, b] : [b, a]
  if (
    phone.category !== 'phone' ||
    account.category !== 'account' ||
    a.deleted_at ||
    b.deleted_at ||
    a.archived_at ||
    b.archived_at
  )
    return false
  const key = phoneKey(phone.data.phone)
  return !!key && [account.data.username, account.data.bound_contact].some((v) => phoneKey(v) === key)
}
export function categoryScope(id: string) {
  return id === 'wallet' ? 'exchange' : id
}
export function groupScope(row: RecordItem) {
  return row.category === 'note' && row.templateId ? row.templateId : categoryScope(row.category)
}
export function groupsFor(db: Store, id: string) {
  return id === 'account' ? db.tabs : (db.groups?.['group:' + categoryScope(id)] ?? [])
}
export function setGroups(db: Store, id: string, names: string[]) {
  if (id === 'account') db.tabs = names
  else db.groups = { ...db.groups, ['group:' + categoryScope(id)]: names }
}
export function groupOf(row: RecordItem, tabs: string[]) {
  return (
    row.group ??
    ((row.category === 'account' && tabs.find((t) => t.toLowerCase() === row.data.platform?.toLowerCase())) ||
      '')
  )
}
export const groupLimit = 8
export function matchesGroups(r: RecordItem, tabs: string[], picked: string[]) {
  return !picked.length || picked.includes(groupOf(r, tabs))
}
export type GroupRemoval = { action: 'trash' | 'move' | 'split'; target: string; selected: string[] }
export function removeGroup(db: Store, id: string, name: string, plan: GroupRemoval) {
  const groups = groupsFor(db, id)
  if (!name || !groups.includes(name)) throw Error('分组已变更')
  if (plan.action !== 'trash' && (plan.target === name || (plan.target && !groups.includes(plan.target))))
    throw Error('请选择其他分组')
  const items = db.items.filter((r) => groupScope(r) === categoryScope(id) && groupOf(r, db.tabs) === name)
  const picked = new Set(plan.selected)
  if (
    plan.action === 'split' &&
    (!picked.size || items.filter((r) => !r.deleted_at && picked.has(r.key)).length !== picked.size)
  )
    throw Error('请选择要移动的资料')
  const now = new Date().toISOString()
  for (const row of items) {
    row.group = ''
    if (row.deleted_at) continue
    if (plan.action === 'trash') row.deleted_at = now
    else if (plan.action === 'move' || picked.has(row.key)) row.group = plan.target
    row.updated_at = now
  }
  setGroups(
    db,
    id,
    groups.filter((g) => g !== name),
  )
}
export function renameGroup(db: Store, from: string, to: string, id = 'account') {
  const name = to.trim()
  const groups = groupsFor(db, id)
  if (!from && !name) throw Error('请输入分组名')
  if (name === '默认分组' || name === '未分组') throw Error('请选择默认分组或换一个名称')
  if (!from && groups.length >= groupLimit) throw Error('每个分类最多 8 个分组，请先删除一个分组')
  if (name.length > 40 || (name && groups.some((t) => t !== from && t.toLowerCase() === name.toLowerCase())))
    throw Error('分组名重复或过长')
  if (from) {
    if (!groups.includes(from)) throw Error('分组已变更')
    for (const row of db.items) if (groupScope(row) === categoryScope(id) && groupOf(row, db.tabs) === from) row.group = name
    setGroups(db, id, groups.map((t) => (t === from ? name : t)).filter(Boolean))
  } else if (name) setGroups(db, id, [...groups, name])
  else throw Error('请输入分组名')
}
export function ensureGroup(db: Store, id: string, to: string) {
  const name = to.trim()
  if (!name) return ''
  const known = groupsFor(db, id).find((t) => t.toLowerCase() === name.toLowerCase())
  if (known) return known
  renameGroup(db, '', name, id)
  return name
}
export function moveGroup(db: Store, id: string, keys: string[], to: string) {
  const chosen = new Set(keys)
  const rows = db.items.filter((r) => chosen.has(r.key))
  if (!rows.length || rows.length !== chosen.size || rows.some((r) => groupScope(r) !== categoryScope(id)))
    throw Error('请选择同一分类中的资料')
  const name = ensureGroup(db, id, to)
  for (const r of rows) {
    r.group = name
    r.updated_at = new Date().toISOString()
  }
  return name
}
export function validateGroups(db: Store) {
  const valid = (list: unknown) =>
    Array.isArray(list) && list.every((s) => typeof s === 'string' && s.length <= 40)
  if (
    !valid(db.tabs) ||
    (db.groups !== undefined &&
      (!db.groups ||
        typeof db.groups !== 'object' ||
        Array.isArray(db.groups) ||
        Object.entries(db.groups).some(([id, v]) => !id.startsWith('group:') || !valid(v)))) ||
    db.items.some((r) => r.group !== undefined && typeof r.group !== 'string')
  )
    throw Error('分组格式不正确')
}
// Merge legacy folders at load time, without changing record types or throwing away overflow groups.
export function mergeWalletGroups(db: Store) {
  if (!db.groups?.['group:wallet']) return
  const names = new Map<string, string>()
  for (const name of [...groupsFor(db, 'exchange'), ...db.groups['group:wallet']]) {
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name)
  }
  for (const row of db.items) {
    if (groupScope(row) === 'exchange' && row.group)
      row.group = names.get(row.group.toLowerCase()) ?? row.group
  }
  setGroups(db, 'exchange', [...names.values()])
  delete db.groups['group:wallet']
}
export function today(d = new Date()) {
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
export function calendarFile(start: number, due: string, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw Error('请检查截止日期')
  const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, '')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Anxin//CN',
    'BEGIN:VEVENT',
    'UID:' + crypto.randomUUID(),
    'DTSTAMP:' + stamp(now),
    'DTSTART:' + stamp(start),
    'DTEND:' + stamp(start + 900000),
    'SUMMARY:安心匣待办',
    'DESCRIPTION:请解锁查看事项，截止 ' + due,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
  return new TextEncoder().encode(lines.join('\r\n'))
}
export function plus(date: string, n: number) {
  const t = new Date(date + 'T00:00Z')
  if (!Number.isInteger(n) || !Number.isFinite(+t) || Math.abs(n) > 36500) throw Error('请检查日期与天数')
  return new Date(+t + n * 86400000).toISOString().slice(0, 10)
}
export function nextAnnual(monthDay: string, from = today()) {
  for (let year = Number(from.slice(0, 4)); year <= Number(from.slice(0, 4)) + 8; year++) {
    const date = year + '-' + monthDay
    if (date >= from && plus(date, 0) === date) return date
  }
  throw Error('无效的月日')
}
export function deadline(row: RecordItem) {
  const d = row.data
  if (
    (row.category === 'phone' || row.category === 'vps' || row.category === 'document') &&
    d.advance &&
    (!Number.isInteger(+d.advance) || +d.advance < 0 || +d.advance > 365)
  )
    throw Error('提前天数应为 0～365')
  if (row.category === 'document') {
    if (d.valid_from && d.expiry_date && d.valid_from > d.expiry_date) throw Error('有效期起不能晚于截止日')
    return d.expiry_date
  }
  if (row.category === 'phone') {
    if (d.days && d.renewal === '每年') throw Error('每年充值与按天保号只能选一种')
    if (d.days) {
      if (!Number.isInteger(+d.days) || +d.days < 1 || +d.days > 36500 || !(d.last || d.activated))
        throw Error('保号周期需为 1～36500 天，并填写激活或上次操作日期')
      return d.due || plus(d.last || d.activated, +d.days)
    }
    return d.due
  }
  if (row.category === 'vps') return d.renew
}
export function notificationTime(r: Reminder, now = Date.now()) {
  const at = (day: string) => +new Date(day + 'T' + (r.time || '09:00'))
  const lead = at(plus(r.event_date, -r.advance_days))
  // When a reminder is created inside the advance window, keep a chance to notify on the due date.
  return lead > now ? lead : at(r.event_date)
}
export function schedules(db: Store, from = today()) {
  const dates: Reminder[] = []
  for (const row of db.items) {
    if (row.archived_at || row.deleted_at) continue
    const due = deadline(row)
    if (row.dateRules?.length) {
      for (const option of dateOptions(row, from)) {
        if (option.auto) continue
        const rule = row.dateRules.find((r) => r.field === option.field)
        if (!rule) continue
        const annual = !!option.lunar || rule.annual
        const start = rule.done && rule.done >= from ? plus(rule.done, 1) : from
        const event = annual ? occurrence(option, start) : option.date
        if (!event || (!annual && rule.done === event)) continue
        dates.push({
          key: 'date:' + row.key + ':' + rule.field,
          item: row.key,
          dateField: rule.field,
          title: row.title + ' · ' + option.label,
          event_date: event,
          time: rule.time,
          advance_days: rule.advance,
          repeat_rule: annual ? 'yearly' : 'none',
          lunar: option.lunar,
          annualDay: annual ? option.date.slice(5) : undefined,
        })
      }
    }
    if (row.dateRules && !row.dateRules.some((r) => r.field === deadlineKey(row))) continue
    if (due && !(row.category === 'document' && row.completedExpiry === due))
      dates.push({
        key: 'auto:' + row.key,
        dateField: deadlineKey(row),
        item: row.key,
        title:
          row.title +
          (row.category === 'phone' ? ' · 保号' : row.category === 'document' ? ' · 证件到期' : ' · 续费'),
        event_date: due,
        advance_days: Number(row.data.advance === '' ? 7 : (row.data.advance ?? 7)),
        time: row.data.time,
        repeat_rule: 'none',
      })
  }
  return dates
    .concat(
      db.reminders.filter(
        (r) =>
          r.enabled !== false &&
          r.enabled !== 0 &&
          !r.completed_at &&
          (!r.item || db.items.some((x) => x.key === r.item && !x.archived_at && !x.deleted_at)),
      ),
    )
    .sort((a, b) => plus(a.event_date, -a.advance_days).localeCompare(plus(b.event_date, -b.advance_days)))
}
export function complete(db: Store, r: Reminder, when: string) {
  if (when > today()) throw Error('完成日期不能在未来')
  if (r.dateField && r.key.startsWith('date:')) {
    const row = db.items.find((x) => x.key === r.item)
    const rule = row?.dateRules?.find((d) => d.field === r.dateField)
    if (!row || !rule) throw Error('日期提醒已变更')
    rule.done = r.event_date
    row.updated_at = new Date().toISOString()
  } else if (r.key.startsWith('auto:')) {
    const row = db.items.find((x) => x.key === r.item)!
    if (row.history.some((x) => x > when) || when < (row.data.last || row.data.activated || ''))
      throw Error('请核对完成日期')
    row.history.push(when)
    if (row.category === 'phone') {
      row.data.last = when
      row.data.due =
        row.data.renewal === '每年' && row.data.due
          ? nextAnnual(row.data.due.slice(5), plus([when, row.data.due].sort()[1], 1))
          : ''
    } else if (row.category === 'document') row.completedExpiry = r.event_date
    else row.data.renew = ''
    row.updated_at = new Date().toISOString()
  } else {
    const target = db.reminders.find((x) => x.key === r.key)!
    if (r.repeat_rule === 'none') {
      target.completed_at = new Date().toISOString()
      return
    }
    const base = new Date(r.event_date + 'T00:00Z'),
      day = base.getUTCDate()
    let step = 0
    do {
      ++step
      if (['daily', 'weekly'].includes(r.repeat_rule))
        target.event_date = plus(r.event_date, step * (r.repeat_rule === 'daily' ? 1 : 7))
      else {
        const d = new Date(+base)
        d.setUTCMonth(d.getUTCMonth() + step * (r.repeat_rule === 'monthly' ? 1 : 12) + 1, 0)
        d.setUTCDate(Math.min(day, d.getUTCDate()))
        target.event_date = d.toISOString().slice(0, 10)
      }
    } while (target.event_date <= when)
  }
}
// Only explicitly consented, low-risk fields survive. Never follow links or include free-form attachments.
const grantable = new Set(
  'bank holder_name expiry product form network region provider company policy_holder insured_person insurance_type renewal_date expiry_date document_type subject party_a party_b end_date matter_type deadline carrier website'.split(
    ' ',
  ),
)
export function allowed(row: RecordItem) {
  if (row.deleted_at || row.archived_at || ['wallet', 'account', 'exchange', 'note'].includes(row.category))
    return []
  return schema(row.category).filter(
    (f) => grantable.has(f.key) && row.data[f.key] && !secret(row.category, f.key),
  )
}
export function subset(db: Store, selection: Selection) {
  const out = empty()
  out.tabs = []
  for (const row of db.items) {
    const selected = allowed(row).filter((f) => selection.grants[row.key]?.includes(f.key))
    if (!selected.length) continue
    const copy = item(row.category)
    copy.title = row.title
    for (const f of selected) copy.data[f.key] = row.data[f.key]
    out.items.push(copy)
  }
  if (!out.items.length) throw Error('请勾选至少一个可导出字段')
  return out
}

function deadlineKey(row: RecordItem) {
  return row.category === 'phone'
    ? 'due'
    : row.category === 'document'
      ? 'expiry_date'
      : row.category === 'vps'
        ? 'renew'
        : ''
}
export function validDate(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && plus(s, 0) === s
}
export function dateOptions(row: RecordItem, from = today()): DateOption[] {
  const result: DateOption[] = []
  const auto = deadlineKey(row)
  const add = (field: string, label: string, date: string, annual = false, lunar?: LunarDay) => {
    if (validDate(date)) result.push({ field, label, date, annual, auto: field === auto, lunar })
  }
  const d = row.data
  for (const f of schema(row.category)) {
    if (f.type !== 'date') continue
    if (row.category === 'anniversary' && f.key === 'date' && lunarCalendar(d.calendar)) {
      const lunar = parseLunar(d.calendar)
      if (lunar) add(f.key, '农历纪念日', nextLunar(lunar, from) || '', true, lunar)
      continue
    }
    const value = f.key === auto ? deadline(row) : d[f.key]
    if (value)
      add(
        f.key,
        row.category === 'anniversary' ? '纪念日' : f.label,
        value,
        f.key === 'birth_date' || row.category === 'anniversary',
      )
  }
  if (row.category === 'card') {
    const m = d.expiry?.trim().match(/^(0?[1-9]|1[0-2])[./-](\d{2}|\d{4})$/)
    if (m)
      add(
        'expiry',
        '卡片有效期末',
        new Date(Date.UTC(m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]), Number(m[1]), 0))
          .toISOString()
          .slice(0, 10),
      )
  }
  if (row.category === 'insurance' && d.billingDay && !d.renewal_date) {
    const m = d.billingDay.match(/^(\d{1,2})[月./-](\d{1,2})日?$/)
    if (m) add('billingDay', '缴费日', '2000-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0'), true)
  }
  for (const c of row.custom_fields) if (c.kind === 'date' && c.value) add('custom:' + c.id, c.label, c.value)
  return result
}
export function occurrence(option: DateOption, from = today()) {
  if (option.lunar) return nextLunar(option.lunar, from)
  return option.date >= from ? option.date : nextAnnual(option.date.slice(5), from)
}
export function reminderTimes(schedule: Reminder[], now = Date.now()) {
  const times = new Set<number>()
  for (const r of schedule) {
    let event = r.event_date
    for (let i = 0; i < (r.annualDay ? 3 : 1); i++) {
      const t = notificationTime({ ...r, event_date: event }, now)
      if (t > now) times.add(t)
      if (!r.annualDay || i === 2) break
      const from = plus(event, 1)
      const next = r.lunar ? nextLunar(r.lunar, from) : nextAnnual(r.annualDay, from)
      if (!next) break
      event = next
    }
  }
  return [...times].sort((a, b) => a - b)
}
export function validTiming(advance: number, time: string) {
  return Number.isInteger(advance) && advance >= 0 && advance <= 365 && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
}
export function validateDateRules(db: Store) {
  for (const row of db.items) {
    const rules = row.dateRules
    if (rules === undefined) continue
    if (
      !Array.isArray(rules) ||
      rules.length > 100 ||
      rules.some(
        (r) =>
          !r ||
          typeof r.field !== 'string' ||
          typeof r.annual !== 'boolean' ||
          !validTiming(r.advance, r.time) ||
          (r.done !== undefined && !validDate(r.done)),
      ) ||
      new Set(rules.map((r) => r.field)).size !== rules.length
    )
      throw Error('日期提醒配置无效')
  }
}
