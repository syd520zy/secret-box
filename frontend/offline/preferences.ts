import { categoryScope, item, labels, type Kind, type RecordItem } from './model'
import { validateAliases, type FieldAlias } from './intake'

export type TemplateField = { label: string; kind: 'text' | 'hidden' | 'date' }
export type Template = { id: string; name: string; fields: TemplateField[] }
export type Preferences = {
  order: string[]
  hidden: string[]
  templates: Template[]
  aliases: FieldAlias[]
  idleMinutes: number
  revealSeconds: number
  advance: number
  time: string
}
export const idleOptions = [1, 2, 5, 10, 15]
export const revealOptions = [5, 10, 15, 30, 60]
const builtins = [
  ...new Set([
    'card',
    'account',
    'phone',
    'insurance',
    'document',
    'note',
    'exchange',
    'vps',
    ...Object.keys(labels).map(categoryScope),
  ]),
]
export function defaults(): Preferences {
  return {
    order: [...builtins],
    hidden: [],
    templates: [],
    aliases: [],
    idleMinutes: 5,
    revealSeconds: 30,
    advance: 7,
    time: '09:00',
  }
}
export function tileName(id: string, prefs: Preferences) {
  if (id === 'exchange') return '交易所与钱包'
  return Object.hasOwn(labels, id)
    ? labels[id as Kind]
    : prefs.templates.find((t) => t.id === id)?.name || '自定义资料'
}
export function tileFor(row: RecordItem, prefs: Preferences) {
  return row.category === 'note' && row.templateId && prefs.templates.some((t) => t.id === row.templateId)
    ? row.templateId
    : categoryScope(row.category)
}
export function newFromTemplate(template: Template) {
  const row = item('note')
  row.templateId = template.id
  row.custom_fields = template.fields.map((f) => ({
    id: crypto.randomUUID(),
    label: f.label,
    kind: f.kind,
    value: '',
  }))
  return row
}
// Defaults are copied at creation. Changing a preference never moves existing alerts.
export function applyReminderDefaults(row: RecordItem, prefs: Preferences) {
  if (row.category === 'phone' || row.category === 'vps' || row.category === 'document') {
    row.data.advance ||= String(prefs.advance)
    row.data.time ||= prefs.time
  }
  return row
}
function uniqueName(value: string, max: number, names: Set<string>) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw Error('请填写有效的模板和字段名称')
  const key = value.trim().toLowerCase()
  if (names.has(key)) throw Error('名称重复，请修改「' + value + '」')
  names.add(key)
  return value.trim()
}
// Rebuild from known fields so unrelated properties cannot enter newly created records.
export function preferences(input?: Preferences, stored = false): Preferences {
  if (!input) return defaults()
  const { idleMinutes, revealSeconds, time, advance } = input
  if (!idleOptions.includes(idleMinutes) || !revealOptions.includes(revealSeconds))
    throw Error('请选择有效的锁定和显示时长')
  if (
    !Number.isInteger(advance) ||
    advance < 0 ||
    advance > 365 ||
    typeof time !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    throw Error('请填写 0～365 天和有效的提醒时间')
  if (!Array.isArray(input.templates) || input.templates.length > 30) throw Error('最多创建 30 个模板')
  const names = new Set(Object.values(labels).map((s) => s.toLowerCase()))
  const ids = new Set(builtins)
  const templates = input.templates.map((t) => {
    if (!t || typeof t.id !== 'string' || !/^tpl-[a-f0-9-]{36}$/.test(t.id) || ids.has(t.id))
      throw Error('资料模板标识无效')
    ids.add(t.id)
    if (!Array.isArray(t.fields) || !t.fields.length || t.fields.length > 50)
      throw Error('每个模板需设置 1～50 个字段')
    const fields = new Set(['资料名称'])
    return {
      id: t.id,
      name: uniqueName(t.name, 32, names),
      fields: t.fields.map((f) => {
        if (!f || !['text', 'hidden', 'date'].includes(f.kind)) throw Error('模板字段类型无效')
        return { kind: f.kind, label: uniqueName(f.label, 80, fields) }
      }),
    }
  })
  if (!Array.isArray(input.order) || !Array.isArray(input.hidden)) throw Error('分类设置无效')
  const order = [...new Set([...input.order.map(categoryScope).filter((k) => ids.has(k)), ...ids])]
  const hidden = [...new Set(input.hidden.filter((k) => ids.has(k)))]
  // In old backups, either of the two visible entries keeps the shared entry on the home page.
  if (input.order.includes('wallet') && !input.hidden.includes('wallet') && hidden.includes('exchange'))
    hidden.splice(hidden.indexOf('exchange'), 1)
  if (hidden.length === order.length) throw Error('请至少保留一个首页分类')
  return {
    order,
    hidden,
    templates,
    aliases: validateAliases(input.aliases, stored),
    idleMinutes,
    revealSeconds,
    time,
    advance,
  }
}
