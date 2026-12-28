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
  text('advance', '提前天数', 'number', '默认提前 7 天'),
  text('time', '提醒时间（默认 09:00）', 'time'),
]
const more: Partial<Record<Kind, Field[]>> = {
  card: [
    region,
    pick('product', '产品类型', '借记卡', '信用卡', '预付卡', 'U卡', '其他'),
    pick('form', '卡片形态', '实体卡', '虚拟卡'),
    text('network', '卡组织'),
    status,
    text('billing', '账单地址快照', 'textarea'),
    contact,
    text('fees', '年费及消费要求'),
  ],
  account,
  address: [
    text('holder', '收件人'),
    region,
    text('state', '州 / 省'),
    text('city', '城市'),
    text('street', '街道门牌'),
    text('zip', '邮编'),
    contact,
  ],
  phone: [
    text('phone', '号码（含区号）'),
    region,
    text('carrier', '运营商'),
    pick('sim', '卡片形态', '实体 SIM', 'eSIM', '虚拟号码'),
    status,
    text('activated', '激活日期', 'date'),
    text('plan', '套餐、费用及充值方式'),
    text('steps', '保号要求和操作步骤', 'textarea'),
    text('last', '上次有效操作', 'date'),
    text('days', '每隔多少天保号', 'number'),
    text('due', '固定截止日（未填周期时）', 'date'),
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
    text('rules', '安全组、防火墙和开放端口', 'textarea'),
    text('services', '部署服务、域名、目录与管理方式', 'textarea'),
    text('maintenance', '用途、保活及备份记录', 'textarea'),
    text('price', '购买日期及费用'),
    text('renew', '续费日期', 'date'),
    ...reminderFields,
  ],
  wallet: [
    text('network', '网络名称'),
    text('publicAddress', '公开地址'),
    text('seed', '助记词（按原顺序输入）', 'password'),
    text('phrase', '可选附加口令', 'password'),
  ],
}
export function schema(kind: Kind): Field[] {
  const base = Object.prototype.hasOwnProperty.call(categories, kind) ? fields[kind as Category] : []
  return [...base, ...(more[kind] || [])]
}
export function filterOptions(kind: Kind) {
  return schema(kind)
    .filter((f) => f.key === 'status' || f.key === 'channel')
    .flatMap((f) => f.options || [])
}
export function secret(kind: Kind, key: string) {
  return (
    (kind === 'note' && (key === 'content' || key === 'notes')) ||
    isSensitive(kind, key) ||
    isSensitive(kind === 'exchange' ? 'account' : kind, key) ||
    schema(kind).some((f) => f.key === key && f.type === 'password')
  )
}
export type RecordItem = Omit<BackupManifest['items'][number], 'category'> & {
  category: Kind
  links: string[]
  history: string[]
}
export type Reminder = {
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
  items: RecordItem[]
  files: Record<string, string>
  tabs: string[]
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
    'product',
    'form',
    'channel',
    'website',
  ]
  return [row.title, ...safe.map((k) => row.data[k])].join(' ').toLowerCase().includes(q.trim().toLowerCase())
}
export function links(rows: RecordItem[], row: RecordItem) {
  return rows.filter((x) => x.key !== row.key && (x.links.includes(row.key) || row.links.includes(x.key)))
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
export function deadline(row: RecordItem) {
  const d = row.data
  if (
    (row.category === 'phone' || row.category === 'vps') &&
    d.advance &&
    (!Number.isInteger(+d.advance) || +d.advance < 0 || +d.advance > 365)
  )
    throw Error('提前天数应为 0～365')
  if (row.category === 'phone') {
    if (d.days) {
      if (!Number.isInteger(+d.days) || +d.days < 1 || +d.days > 36500 || !(d.last || d.activated))
        throw Error('保号周期需为 1～36500 天，并填写激活或上次操作日期')
      return plus(d.last || d.activated, +d.days)
    }
    return d.due
  }
  if (row.category === 'vps') return d.renew
}
export function schedules(db: Store) {
  const dates: Reminder[] = []
  for (const row of db.items) {
    if (row.archived_at || row.deleted_at) continue
    const due = deadline(row)
    if (due)
      dates.push({
        key: 'auto:' + row.key,
        item: row.key,
        title: row.title + (row.category === 'phone' ? ' · 保号' : ' · 续费'),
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
  if (r.key.startsWith('auto:')) {
    const row = db.items.find((x) => x.key === r.item)!
    if (row.history.some((x) => x > when) || when < (row.data.last || row.data.activated || ''))
      throw Error('请核对完成日期')
    row.history.push(when)
    if (row.category === 'phone') {
      row.data.last = when
      row.data.due = ''
    } else row.data.renew = ''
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
