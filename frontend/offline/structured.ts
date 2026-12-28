import { item, labels, schema, type Kind } from './model'
import { maxText } from './intake'

const marker = /^\uFEFF?安心匣资料 v1[ \t]*(?:\r?\n|$)/
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('请检查分类、名称、分组及字段格式')
}
function object(value: unknown, keys?: string[]): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value))
  if (keys) check(Object.keys(value).every((k) => keys.includes(k)))
}
function str(value: unknown, limit = 10000) {
  check(typeof value === 'string' && value.length <= limit && !value.includes('\0'))
  return value
}

// Only accept editable fields. Keys, sharing permissions, files and confirmation state are local.
function entry(input: unknown) {
  object(input, ['分类', '名称', '分组', '字段', '补充', '币种账户', '待核对'])
  const kind = (Object.keys(labels) as Kind[]).find((k) => labels[k] === input.分类)
  check(kind)
  const row = item(kind)
  row.title = str(input.名称, 100).trim()
  check(row.title)
  if (input.分组 !== undefined) row.group = str(input.分组, 40).trim()
  object(input.字段)
  const fields = schema(kind)
  const lines = ['名称：' + row.title]
  for (const [name, value] of Object.entries(input.字段)) {
    const field = fields.find((f) => f.label === name)
    const v = str(value)
    check(field && (!field.options || !v || field.options.includes(v)))
    row.data[field.key] = v
    lines.push(name + '：' + v)
  }
  if (input.补充 !== undefined) {
    check(Array.isArray(input.补充) && input.补充.length <= 50)
    for (const c of input.补充) {
      object(c, ['名称', '内容'])
      const label = str(c.名称, 80).trim(),
        value = str(c.内容)
      check(label)
      row.custom_fields.push({ id: crypto.randomUUID(), label, value, kind: 'hidden' })
      lines.push(label + '：' + value)
    }
  }
  if (input.币种账户 !== undefined) {
    check(kind === 'card' && Array.isArray(input.币种账户) && input.币种账户.length <= 50)
    row.accounts = input.币种账户.map((a: unknown) => {
      object(a, ['币种', '号码', '名称', '清算代码'])
      const currency = str(a.币种, 12).trim(),
        number = str(a.号码, 128),
        name = str(a.名称, 80),
        routing = str(a.清算代码, 128)
      check(currency)
      lines.push(currency + '账户：' + [name, number, routing].filter(Boolean).join(' '))
      return { currency, number, name, routing }
    })
  }
  check(input.待核对 === undefined || typeof input.待核对 === 'boolean')
  const warnings = input.待核对 ? ['原笔记有未明确标注的内容，请核对后保存。'] : []
  return { source: { raw: lines.join('\n') }, row, warnings }
}

export function structured(text: string) {
  if (!marker.test(text)) return
  if (text.length > maxText) throw Error('文字超过 10 万字，请分批处理')
  let data: unknown
  try {
    data = JSON.parse(text.replace(marker, ''))
  } catch {
    throw Error('安心匣资料格式有误，请检查文件是否完整')
  }
  if (!Array.isArray(data) || !data.length || data.length > 200)
    throw Error('结构化文件每次可导入 1～200 条资料')
  return data.map((v: unknown, i: number) => {
    try {
      return entry(v)
    } catch {
      throw Error('第 ' + (i + 1) + ' 条资料格式有误，请核对分类、名称、分组及字段')
    }
  })
}
