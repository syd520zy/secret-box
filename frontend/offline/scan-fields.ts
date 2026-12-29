import { parseFields } from '../src/utils/extraction'
import { recognize } from './intake'
import { labels, schema, validDate, type Kind, type RecordItem } from './model'
import type { FieldAlias } from './intake'

const documents = [
  '往来港澳通行证',
  '港澳居民来往内地通行证',
  '往来台湾通行证',
  '台湾居民来往大陆通行证',
  '港澳通行证',
  '居民身份证',
  '居住证',
  '社会保障卡',
  '驾驶证',
  '行驶证',
  '护照',
  '出生医学证明',
  '结婚证',
  '营业执照',
  '不动产权证',
  '学生证',
  '户口簿',
]
const date = /(?:19|20)\d{2}[.年\/-]\d{1,2}[.月\/-]\d{1,2}日?/g
function iso(value: string) {
  const s = value
    .replace(/日$/, '')
    .split(/[.年月\/-]/)
    .map((t) => t.padStart(2, '0'))
    .join('-')
  return validDate(s) ? s : ''
}
function cleanText(text: string) {
  return text
    .replace(/[\r]/g, '')
    .replace(/([\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '$1')
    .replace(/[ \t]*([：:])[ \t]*/g, '$1')
    .trim()
}
export function scanFields(input: string, hint: Kind | 'auto', aliases: FieldAlias[] = []) {
  let raw = cleanText(input)
  if (hint === 'document' || hint === 'auto' || hint === 'contract' || hint === 'insurance') {
    raw = raw.replace(/(\d)\s*([年月])\s*(?=\d)/g, '$1$2').replace(/(\d)\s+日/g, '$1日')
  }
  const compact = raw.replace(/[ \t]/g, '')
  const doc = documents.find((name) => compact.includes(name))
  const inferred = recognize({ raw }, hint, aliases).row.category
  const kind =
    hint !== 'auto'
      ? hint
      : /保险单|保险合同|保单号|被保险人/.test(raw)
        ? 'insurance'
        : /甲方|合同编号|租赁合同/.test(raw)
          ? 'contract'
          : doc || /身份证号|公民身份号码|^\s*P<\w{3}|有效期限|签发机关/m.test(compact)
            ? 'document'
            : /银行卡号|持卡人|VALID THRU|^\d{15,16}$/im.test(compact)
              ? 'card'
              : inferred
  if (kind === 'wallet' || inferred === 'wallet' || /(?:助记词|mnemonic|seed phrase)\s*[：:]/i.test(raw))
    throw Error('钱包助记词请手动填写并复核')
  const text =
    kind === 'document'
      ? raw
          .replace(
            /(姓名|性别|民族|出生日期|住址|签发机关|有效期限|公民身份号码|身份证号码|证件号码|护照号码|证号|准驾车型|国籍|号牌号码|车辆识别代号|所有人|签发日期|初次领证日期|有效期至|社会保障号码|统一社会信用代码|结婚证字号|不动产权证号)[ \t]*[：:]?[ \t]*/g,
            '\n$1：',
          )
          .replace(/出生(?!日期|医学)(?=\s*\d{4})/g, '出生日期：')
          .replace(/[ \t]+$/gm, '')
          .replace(/\n+/g, '\n')
      : raw
  const result = recognize({ raw: text }, kind, aliases),
    data = { ...result.row.data }
  const warnings: string[] = []
  if (kind === 'document' || kind === 'insurance' || kind === 'card' || kind === 'contract') {
    const fields = parseFields(text, kind)
    warnings.push(...fields.warnings)
    delete fields.data.notes
    Object.assign(data, fields.data)
  }
  if (kind === 'document') {
    if (doc) data.document_type = doc
    const number = compact.match(
      /(?:统一社会信用代码|结婚证字号|不动产权证号|护照号码|通行证号码|证件号码|证号|学号)[：:]?([^\n]{4,50})/,
    )?.[1]
    if (number) data.document_number = number
    const id = compact.match(/(?:公民身份号码|身份证号[码]?)[：:]?(\d{17}[\dxX])/)?.[1]
    if (id) {
      data.document_number = id.toUpperCase()
      data.document_type ||= '居民身份证'
      data.birth_date ||= iso(id.slice(6, 14).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'))
    }
    const validity = compact.match(/有效期(?:限)?[：:]?[^\n]*/)?.[0] || ''
    const dates = validity.match(date) || []
    if (dates.length >= 2 || validity.includes('长期')) {
      if (dates[0]) data.valid_from = iso(dates[0])
      if (!/签发日期|初次领证日期/.test(text)) delete data.issue_date
      if (dates[1]) data.expiry_date = iso(dates[1])
      if (validity.includes('长期')) {
        delete data.expiry_date
        data.notes = '有效期长期'
      }
    }
  }
  if (kind === 'card') {
    const expiry = raw.match(/\b(0[1-9]|1[0-2])\s*\/\s*(\d{2}|\d{4})\b/)
    if (expiry) data.expiry = expiry[1] + '/' + expiry[2]
    const bank = compact.match(
      /(?:中国工商|中国建设|中国农业|中国邮政储蓄|中国|招商|交通|中信|兴业|平安|浦发|汇丰|民生|光大)银行/,
    )?.[0]
    if (bank) data.bank = bank
  }
  if (kind === 'note') data.content = input.trim()
  if (kind === 'document' && data.birth_date && data.valid_from && data.expiry_date) {
    const i = warnings.indexOf('有日期无法标准化，已保留在原文中')
    if (i >= 0 && /有效期限/.test(text)) warnings.splice(i, 1)
  }
  const values: Record<string, string> = {}
  for (const f of schema(kind)) {
    let value = data[f.key]?.trim()
    if (value && f.type === 'number' && kind === 'insurance')
      value = value
        .replace(/^[¥￥]\s*/, '')
        .replace(/\s*元$/, '')
        .replace(/(?<=\d)[,，](?=\d{3}(?:[,，.]|$))/g, '')
    if (
      !value ||
      value.length > 10000 ||
      (f.options && !f.options.includes(value)) ||
      (f.type === 'date' && !validDate(value)) ||
      (f.type === 'number' && !/^\d+(?:\.\d+)?$/.test(value))
    )
      continue
    values[f.key] = value
  }
  const title = (
    values.document_type ||
    values.bank ||
    values.company ||
    values.contract_type ||
    values.platform ||
    values.provider ||
    values.carrier ||
    labels[kind]
  ).slice(0, 100)
  return { kind, values, title, warnings, raw }
}
export type ScanResult = ReturnType<typeof scanFields>
export type Conflict = { key: string; label: string; value: string }
export function fillScan(row: RecordItem, result: ScanResult) {
  if (result.kind !== row.category) throw Error('请检查资料分类')
  const conflicts: Conflict[] = []
  let filled = 0
  for (const field of schema(row.category)) {
    const key = field.key,
      value = result.values[key]
    if (!value) continue
    if (!row.data[key]?.trim()) {
      row.data[key] = value
      filled++
    } else if (row.data[key] !== value) conflicts.push({ key, label: field.label, value })
  }
  if (!row.title.trim()) row.title = result.title
  return { filled, conflicts }
}
