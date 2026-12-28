import { aliases, csvRows, normalizeDate, detectCategory } from '../src/utils/extraction'
import { labels, schema, item, type Kind } from './model'
import { unzipWord, xml } from '../src/utils/word-document'

export function readWordText(bytes: Uint8Array) {
  const doc = xml(unzipWord(bytes, true).get('word/document.xml'))
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const paragraphs = Array.from(doc.getElementsByTagNameNS(ns, 'p'), (p) =>
    Array.from(p.getElementsByTagNameNS(ns, 't'), (t) => t.textContent).join(''),
  )
  const text = paragraphs.join('\n')
  if (!text.trim()) throw Error('文档中未找到可读取的文字')
  return text
}

export const maxText = 100000
export type Source = { raw: string; pairs?: [string, string][] }
const kinds = Object.keys(labels) as Kind[]
const extra: Partial<Record<Kind, Record<string, string[]>>> = {
  card: {
    bank: ['银行', '发卡行', '开户行'],
    number: ['卡片号码', '虚拟卡号', '银行卡'],
    cvv: ['CVV', 'CVC', 'CVV2'],
    pin: ['PIN', '卡PIN', '实体卡PIN'],
    product: ['卡类型'],
    form: ['形态'],
    billing: ['账单地址', '卡账单地址'],
    holder_name: ['卡主', '持有人'],
  },
  account: {
    platform: ['APP', '平台名称', '应用'],
    username: ['登录名', '登录账号'],
    channel: ['渠道'],
    bound_contact: ['手机号', '手机号码', '绑定手机号'],
  },
  exchange: {
    platform: ['交易所'],
    uid: ['用户ID'],
    region: ['地区'],
    residence: ['注册地址'],
    chains: ['链上地址', '关联地址', '钱包地址'],
  },
  vps: {
    provider: ['厂商', '云厂商'],
    publicIP: ['公网IP', 'IP', '主机地址', '公共IP'],
    privateIP: ['私网IP', '专用IP'],
    user: ['用户名', '账号', 'SSH用户名', '用户'],
    port: ['端口'],
    password: ['密码', 'SSH密码'],
    renew: ['到期日', '到期时间'],
    advance: ['提前提醒天数'],
    time: ['提醒时间', '通知时间'],
    region: ['区域'],
    os: ['系统'],
    spec: ['配置'],
    panel: ['面板地址'],
  },
  phone: {
    phone: ['号码', '手机号', '手机号码'],
    activated: ['激活时间'],
    steps: ['保号要求'],
    days: ['保号周期', '保号天数'],
    last: ['上次保号时间'],
    due: ['保号时间', '保号日期', '到期时间', '续费时间', '续费日期'],
    advance: ['提前提醒天数'],
    time: ['提醒时间', '通知时间'],
  },
  address: {
    street: ['详细地址', '街道地址', '街道'],
    state: ['州', '省', '州/省'],
    holder: ['收货人'],
    zip: ['邮政编码'],
  },
  document: { document_number: ['身份证号', '身份证'], holder_name: ['姓名'] },
  insurance: { notes: ['备注'] },
  wallet: { seed: ['助记词'], phrase: ['附加口令'] },
  note: { content: ['笔记内容', '内容'] },
}
const norm = (s: string) => s.trim().replace(/\s+/g, '').toLowerCase()
const maps = new Map<Kind, Map<string, string>>()
for (const kind of kinds) {
  const map = new Map<string, string>()
  const original = kind === 'exchange' ? 'account' : kind
  const common: Record<string, string[]> = Object.hasOwn(aliases, original)
    ? aliases[original as keyof typeof aliases]
    : {}
  for (const f of schema(kind)) {
    for (const label of [f.label, ...(common[f.key] || []), ...(extra[kind]?.[f.key] || [])])
      map.set(norm(label), f.key)
  }
  maps.set(kind, map)
}
const keyNames = new Set([...maps.values()].flatMap((m) => [...m.keys()]))
const titleKeys = ['标题', '资料名称']
function splitLine(line: string): [string, string] {
  const m = line.match(/^\s*(?:[-*]\s+)?([^:：=\n]{1,36}?)\s*[:：=][ \t]?(.*)$/)
  return m ? [m[1].trim(), m[2]] : ['', line]
}
const lunar =
  /^(?:农历|阴历)?闰?(?:正|冬|腊|十[一二]?|[一二三四五六七八九])月(?:初[一二三四五六七八九十]|[十廿][一二三四五六七八九]?|二十[一二三四五六七八九]?|三十)$/
const standalone = new Set([
  '实例名称',
  '公网ip',
  '私网ip',
  '内网ip',
  '区域',
  '系统',
  '配置',
  '端口',
  '用户',
  '用户名',
  '密码',
  '面板地址',
  'ssh',
])
// Group policies by the person heading and annual payment lines when present.
function policyGroups(block: string): Source[] {
  const rows: Source[] = []
  let person = '',
    policy = '',
    billing = '',
    history: string[] = [],
    raw: string[] = []
  function flush() {
    if (!policy) return
    const pairs: [string, string][] = [
      ['资料名称', [person, policy].filter(Boolean).join(' · ')],
      ['保险类型', policy],
      ['被保险人', person],
      ['备注', billing],
      ['历年缴费记录', history.join('\n')],
    ]
    const latest = history.at(-1)?.match(/保费\s*[：:]?\s*([0-9]+(?:\.[0-9]+)?)/)?.[1]
    if (latest) pairs.push(['保费', latest])
    rows.push({ raw: raw.join('\n'), pairs })
    raw = []
    policy = ''
    history = []
  }
  for (const l of block.split('\n')) {
    const line = l.trim()
    if (!line) continue
    const m = line.match(/^([^：:]{1,48})[：:]\s*((?:缴费日|交费日|续保日).*)$/)
    if (m) {
      flush()
      policy = m[1]
      billing = m[2]
    } else if (/^[^：:]{1,24}[：:]$/.test(line)) {
      flush()
      person = line.slice(0, -1)
    } else if (policy && /^(?:19|20)\d{2}年/.test(line)) {
      history.push(...line.split(/\s*(?=(?:19|20)\d{2}年[：:])/).filter(Boolean))
    }
    raw.push(line)
  }
  flush()
  return rows
}
function groups(block: string): Source[] {
  if (/保费/.test(block) && /[：:]\s*(?:缴费日|交费日|续保日)/.test(block)) {
    const policies = policyGroups(block)
    if (policies.length) return policies
  }
  const lines = block.split('\n')
  // Server inventories often put a label and its value on separate lines.
  if (/^(?:实例名称|公网\s*IP|SSH\s*登录)\s*$/im.test(block)) return [{ raw: block }]
  const result: Source[] = []
  let current: string[] = [],
    seen = new Set<string>(),
    pendingBlank = false
  function flush() {
    if (current.length) result.push({ raw: current.join('\n') })
    current = []
    seen.clear()
  }
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      pendingBlank = true
      continue
    }
    const [label, val] = splitLine(line),
      key = norm(label)
    const lunarWithNote = /生日|农历|阴历/.test(lines[0]) && lunar.test(val.trim().split(/[\s，,、（(]/)[0])
    if (label && (lunar.test(val.trim()) || lunarWithNote)) {
      if (current.length === 1 && /生日|农历|阴历/.test(current[0])) current = []
      flush()
      result.push({
        raw: line,
        pairs: [
          ['关联人物', label],
          ['历法', '农历 ' + val.trim()],
        ],
      })
      continue
    }
    const heading =
      label && !val.trim() && (!keyNames.has(key) || /^(?:手机号码|银行卡|交易所信息|地址信息)$/.test(label))
    const next = norm(splitLine(lines[index + 1] || '')[0])
    const plainHeading =
      !label &&
      line.trim().length < 36 &&
      ['卡号', '账号', '姓名', '登录信息', '手机号', '街道地址'].includes(next)
    const repeated =
      seen.has(key) &&
      ['卡号', '银行卡', '虚拟卡号', '平台', '软件', '姓名', '街道地址', '登录信息'].includes(key)
    if (
      seen.size &&
      (heading || plainHeading || repeated || (pendingBlank && keyNames.has(key) && val.trim()))
    )
      flush()
    if (pendingBlank && current.length) current.push('')
    pendingBlank = false
    current.push(line)
    if (label && val.trim()) seen.add(key)
  }
  flush()
  return result
}
export function splitText(input: string): Source[] {
  if (input.length > maxText) throw Error('文字超过 10 万字，请分批处理')
  const text = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+|\n+$/g, '')
  if (!text.trim()) throw Error('请先输入文字或选择文本文件')
  if (text.includes('\0')) throw Error('请使用 UTF-8 格式的文本文件')
  const first = text.split('\n', 1)[0],
    delimiter = first.includes('\t') ? '\t' : ','
  let blocks: Source[]
  if (first.split(delimiter).filter((s) => keyNames.has(norm(s.replace(/^"|"$/g, '')))).length >= 2) {
    const [header, ...rows] = csvRows(text, delimiter, true)
    blocks = rows
      .filter((row) => row.some((x) => x.trim()))
      .map((row) => {
        if (row.length !== header.length) throw Error('表格列数不一致，请检查逗号和引号')
        return {
          raw: header.map((k, i) => k + '：' + row[i]).join('\n'),
          pairs: header.map((k, i) => [k, row[i]]),
        }
      })
  } else {
    blocks = text.split(/\n[ \t]*(?:-{3,}|={3,})[ \t]*\n/).flatMap(groups)
  }
  if (!blocks.length) throw Error('没有找到数据行')
  if (blocks.length > 100) throw Error('每次最多识别 100 条资料')
  return blocks
}
function guess(pairs: [string, string][], raw: string): Kind {
  const keys = pairs.map(([k]) => norm(k)).filter(Boolean)
  if (keys.includes('助记词')) return 'wallet'
  if (keys.some((k) => ['交易所', '资金密码', '链上地址', '交易所信息'].includes(k))) return 'exchange'
  if (keys.some((k) => ['虚拟卡号', '卡号', '银行卡', '卡账单地址'].includes(k))) return 'card'
  if (keys.some((k) => ['身份证', '身份证号', '证件号码'].includes(k))) return 'document'
  if (keys.some((k) => ['公网ip', 'ssh端口', 'ssh用户名', 'ssh密码'].includes(k))) return 'vps'
  const has = (...names: string[]) => names.some((k) => keys.includes(norm(k)))
  if (has('保号周期', '保号日期', '保号要求', '上次保号时间', '激活时间', '激活日期', '保号天数', '保号时间'))
    return 'phone'
  // A phone number may be a login contact. A generic login label alone cannot identify an exchange.
  if (
    has('平台', '平台名称', 'APP', '应用', '软件', '网站', '网址', '软件/网站') &&
    has('登录信息', '账号', '帐号', '用户名', '邮箱', '登录名', '登录账号', '密码', '手机号', '手机号码')
  )
    return 'account'
  if (has('手机号', '手机号码')) return 'phone'
  const base = detectCategory(raw)
  const scores = kinds.map((kind) => ({ kind, n: keys.filter((k) => maps.get(kind)!.has(k)).length }))
  const best = Math.max(...scores.map((s) => s.n))
  const winners = scores.filter((s) => s.n === best)
  if (!best) return 'note'
  if (winners.some((s) => s.kind === base)) return base
  if (winners.length === 1) return winners[0].kind
  return 'note'
}
export function recognize(source: Source, hint: Kind | 'auto' = 'auto') {
  const lines = source.raw.split('\n').filter((x) => x.trim())
  const pairs: [string, string][] = []
  if (source.pairs) pairs.push(...source.pairs)
  else
    for (let i = 0; i < lines.length; i++) {
      const k = norm(lines[i])
      if (standalone.has(k) && lines[i + 1] && !standalone.has(norm(lines[i + 1]))) {
        const value = lines[++i]
        const ssh = k === 'ssh' && value.trim().match(/^([^:\s]+):(\d+)$/)
        if (ssh) {
          pairs.push(['公网IP', ssh[1]], ['端口', ssh[2]])
        } else pairs.push([lines[i - 1], value])
      } else pairs.push(splitLine(lines[i]))
    }
  const kind = hint === 'auto' ? guess(pairs, source.raw) : hint
  const row = item(kind),
    map = maps.get(kind)!,
    fields = schema(kind)
  const warnings: string[] = []
  let skipped = 0
  if (kind === 'note' && !pairs.some(([k]) => map.get(norm(k)) === 'content')) {
    row.data.content = source.raw
    if (hint === 'auto') warnings.push('没有明确分类，暂作私密笔记。可切换分类后再核对。')
  } else
    for (const [label, value] of pairs) {
      if (!value.trim()) continue
      if (
        (titleKeys.includes(label.trim()) || (kind === 'vps' && label.trim() === '实例名称')) &&
        !row.title
      ) {
        row.title = value.trim()
        continue
      }
      if (kind === 'anniversary' && label === '历法' && value.startsWith('农历 '))
        warnings.push('保留农历原文，不自动换算公历或创建提醒。')
      if (
        kind === 'wallet' &&
        !['助记词', '附加口令', '网络名称', '公开地址', '可选附加口令'].includes(label)
      ) {
        skipped++
        continue
      }
      if (
        kind !== 'wallet' &&
        /^(账号|登录信息|登录密码|支付密码|密保问题|卡PIN|激活码|手机号|绑定手机号|完整地址|街道中文|区|用户名密码|生日|密码|登录|续费时间|州\/省代码)$/.test(
          label,
        ) &&
        !map.has(norm(label)) &&
        row.custom_fields.length < 50
      ) {
        row.custom_fields.push({ id: crypto.randomUUID(), label, kind: 'hidden', value })
        continue
      }
      const key = map.get(norm(label)),
        field = fields.find((f) => f.key === key)
      if (!key || !field || Object.hasOwn(row.data, key)) {
        skipped++
        continue
      }
      let s = value
      if (field.type === 'date') s = normalizeDate(value)
      if (field.type === 'number') s = value.trim().replace(/\s*天$/, '')
      if (field.options) s = value.trim()
      if (
        !s ||
        (field.options && !field.options.includes(s)) ||
        (field.type === 'number' && !(kind === 'insurance' ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(s)) ||
        (field.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) ||
        (field.type !== 'textarea' && /[\r\n]/.test(s))
      ) {
        warnings.push(field.label + '格式需核对')
        continue
      }
      row.data[key] = s
    }
  if (skipped) warnings.push(skipped + ' 行或列未匹配或重复，未自动写入，请对照原文补充。')
  const heading = pairs.filter(([k, v]) => k && !v.trim() && !map.has(norm(k))).at(-1)?.[0]
  const alias = heading && /^[\p{L} ._-]{2,32}$/u.test(heading) ? heading : ''
  row.title ||= (
    row.data.platform ||
    row.data.bank ||
    row.data.provider ||
    row.data.company ||
    row.data.carrier ||
    row.data.document_type ||
    row.data.contract_type ||
    (kind === 'anniversary' && row.data.person ? row.data.person + '生日' : '') ||
    alias ||
    labels[kind]
  ).slice(0, 100)
  return { row, warnings }
}
