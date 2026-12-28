import { parseLunar } from './lunar'
import { clean, noteSections, supplement } from './note-patterns'
import { aliases, csvRows, normalizeDate, detectCategory } from '../src/utils/extraction'
import { labels, schema, item, nextAnnual, type Kind } from './model'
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
export type Source = { raw: string; caution?: string; pairs?: [string, string][] }
const kinds = Object.keys(labels) as Kind[]
const extra: Partial<Record<Kind, Record<string, string[]>>> = {
  card: {
    bank: ['银行', '发卡行', '开户行'],
    number: ['卡片号码', '虚拟卡号', '银行卡', '实体卡号', '借记卡', '借记卡号'],
    accountNo: ['主账号', '主账户', '账户号码', '综合账户号'],
    login: ['网银用户名', '账号'],
    loginPassword: ['网银登录密码', '密码', '登录密码'],
    securityCode: ['流动保安编码'],
    challenge: ['密保问题'],
    serial: ['序号'],
    region: ['国家', '地区'],
    contact: ['预留手机号'],
    cvv: ['CVV', 'CVC', 'CVV2'],
    pin: ['PIN', '卡PIN', '实体卡PIN', '借记卡PIN'],
    product: ['卡类型'],
    form: ['形态'],
    billing: ['账单地址', '卡账单地址'],
    holder_name: ['卡主', '持有人'],
  },
  account: {
    platform: ['APP', '平台名称', '应用', '应用名称', 'app名称', '软件名称', 'platform'],
    username: ['登录名', '登录账号', '账户', '用户名', 'username', 'email', 'account'],
    password: ['登录密码', 'password', 'pwd'],
    website: ['website'],
    channel: ['渠道'],
    securityId: ['证券账号', '证券号'],
    fundId: ['资金帐号'],
    marketId: ['股东号', '一码通账号'],
    device: ['设备', '门锁', '设备名称'],
    adminCode: ['管理员密码', '管理密码'],
    challenge: ['密保问题'],
    bound_contact: ['手机号', '手机号码', '绑定手机号'],
  },
  exchange: {
    platform: ['交易所', '交易所名称'],
    uid: ['用户ID'],
    region: ['地区'],
    residence: ['注册地址'],
    chains: ['链上地址', '关联地址', '钱包地址'],
  },
  vps: {
    provider: ['厂商', '云厂商'],
    rules: ['防火墙', '安全组', '主机防火墙'],
    services: ['服务', '部署服务'],
    maintenance: ['实例保活', '账号保活', '保活'],
    backup: ['备份', '本地备份'],
    keyRef: ['SSH私钥', '私钥', '密钥文件'],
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
    spec: ['配置', 'CPU/内存', 'CPU和内存'],
    panel: ['面板地址', '访问地址', '控制台地址'],
  },
  phone: {
    phone: ['号码', '手机号', '手机号码'],
    plan: ['套餐', '套餐名称', '手机套餐'],
    purchased: ['购买时间', '购卡时间'],
    app: ['关联APP', '关联网站'],
    appLogin: ['APP登录', 'App登陆'],
    appPassword: ['App登录密码', 'App登陆密码'],
    activated: ['激活时间', '开通时间', '开卡时间', '启用时间'],
    iccid: ['eSIM ICCID', 'SIM卡号', 'ICCID号码'],
    sim: ['SIM类型'],
    carrier: ['服务商'],
    steps: ['保号要求'],
    days: ['保号周期', '保号天数'],
    last: ['上次保号时间'],
    due: [
      '下次充值时间',
      '下一次充值时间',
      '下次充值日期',
      '下次充值日',
      '下次充值',
      '充值时间',
      '充值日期',
      '下次续费时间',
      '下次续费日期',
      '下次保号时间',
      '下次保号日期',
      '固定截止日（未填周期时）',
      '保号时间',
      '保号日期',
      '到期时间',
      '续费时间',
      '续费日期',
    ],
    advance: ['提前提醒天数'],
    time: ['提醒时间', '通知时间'],
  },
  address: {
    line2: ['地址2', '地址第二行', '房号', '公寓号', 'address line 2', 'address2'],
    street: [
      '地址1',
      'address1',
      '详细地址',
      '街道地址',
      '街道',
      'street',
      'street address',
      'address line 1',
    ],
    full: ['完整地址', '地址', 'Full Address'],
    region: ['国家', '地区', '国家/地区', '国家地区', 'country', 'country/region'],
    city: ['市', 'city', '城市名'],
    district: ['区', '区县', '县', 'district'],
    stateCode: ['州/省代码', '州代码', '省代码'],
    contact: ['电话', '手机', '联系电话', 'phone'],
    localStreet: ['街道中文', '中文街道'],
    state: ['州', '省', '州/省', '省份', '州省', '省/州', 'state', 'province'],
    holder: ['收货人', '姓名', '收件人姓名', 'recipient'],
    zip: ['邮政编码', '邮递区号', 'zip', 'zip code', 'postal code'],
  },
  document: {
    mobile: ['手机号', '联系电话'],
    workplace: ['公司位置'],
    document_number: ['身份证号', '身份证', '身份证号码', '公民身份号码'],
    holder_name: ['姓名'],
    valid_from: ['有效期自', '有效期开始', '起始日期', '有效期开始日期'],
    expiry_date: ['有效期止', '到期日期', '到期时间', '有效期结束日期'],
  },
  insurance: { notes: ['备注'] },
  wallet: { loginInfo: ['登录信息'], seed: ['助记词'], phrase: ['附加口令'] },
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
export type FieldAlias = { label: string; kind: Kind; key: string }
export const isBuiltinLabel = (label: string) => keyNames.has(norm(label)) || standalone.has(norm(label))
export function validateAliases(rules: FieldAlias[], stored = false): FieldAlias[] {
  if (!Array.isArray(rules) || rules.length > 100) throw Error('最多设置 100 个字段别名')
  const used = new Set([
    ...titleKeys,
    '登录信息',
    '交易所信息',
    '地址信息',
    '密保问题',
    '支付密码',
    '用户名密码',
    '绑定手机号',
    '激活码',
    '登录',
    '生日',
  ])
  return rules.map((rule) => {
    if (
      !rule ||
      typeof rule.label !== 'string' ||
      !maps.has(rule.kind) ||
      rule.kind === 'wallet' ||
      !schema(rule.kind).some((f) => f.key === rule.key)
    )
      throw Error('请选择别名对应的资料分类和字段')
    const label = rule.label.trim(),
      key = norm(label)
    if (!key || label.length > 36 || /[:：=,\t\r\n]/.test(label))
      throw Error('别名请填写 1～36 个字，不能含分隔符')
    if (used.has(key) || (!stored && isBuiltinLabel(label)))
      throw Error('「' + label + '」已被使用，请换一个别名')
    used.add(key)
    return { label, kind: rule.kind, key: rule.key }
  })
}
function splitLine(line: string): [string, string] {
  const m = line.match(/^\s*(?:[-*]\s+)?([^:：=\n]{1,80}?)\s*[:：=][ \t]?(.*)$/)
  return m ? [clean(m[1]), m[2]] : ['', line]
}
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
  '面板路径',
  '面板端口',
  '面板用户名',
  '面板密码',
  'cpu/内存',
  'ssh私钥',
  '私钥',
  '安全组',
  '防火墙',
  '实例保活',
  '账号保活',
  '本地备份',
  '备份',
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
function groups(block: string, names: Set<string>): Source[] {
  if (/保费/.test(block) && /[：:]\s*(?:缴费日|交费日|续保日)/.test(block)) {
    const policies = policyGroups(block)
    if (policies.length) return policies
  }
  const lines = block.split('\n')
  // Server inventories often put a label and its value on separate lines.
  if (
    /^(?:实例名称|公网\s*IP|SSH\s*登录)\s*$/im.test(block) ||
    (/VPS|云服务器/i.test(block) &&
      /主机防火墙|SSH\s*登录|实例保活/i.test(block) &&
      !/^(?:卡号|身份证号|手机号|登录信息)[:：]/m.test(block))
  )
    return [{ raw: block }]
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
    const previous = result.at(-1)
    if (
      !current.length &&
      !pendingBlank &&
      previous?.pairs?.some(([k]) => k === '历法') &&
      ['备注', '礼物想法'].includes(label)
    ) {
      const extra = previous.pairs.find(([k]) => k === label)
      if (extra) extra[1] += '\n' + val
      else previous.pairs.push([label, val])
      previous.raw += '\n' + line
      continue
    }
    const marked =
      (/农历|阴历/.test(lines[0]) && !splitLine(lines[0])[1].trim()) ||
      (/^(?:生日|农历|阴历|家人|家庭|清单|[（()）\s])+$/.test(lines[0]) && /农历|阴历/.test(lines[0]))
    const free =
      label || parseLunar(line, marked) ? null : line.trim().match(/^(.{1,30}?)(?:\s+|的?生日)(.+)$/)
    const who = label || free?.[1]?.trim() || ''
    const rawDate = (free?.[2] || val).trim()
    const dateOnly = rawDate.split(/[，,、（(]/)[0].trim()
    const explicit = marked || /农历|阴历/.test(who)
    const solar =
      /^(公历|阳历)/.test(rawDate) || (/生日/.test(who + lines[0]) && !explicit && !/农历|阴历/.test(rawDate))
        ? normalizeDate(dateOnly)
        : ''
    const parsed = solar
      ? undefined
      : parseLunar(rawDate, explicit) ||
        parseLunar(dateOnly, explicit) ||
        parseLunar(dateOnly.split(/\s/)[0], explicit)
    const person = who.replace(/(?:的?生日|农历|阴历|[（(](?:农历|阴历)[)）])+$/, '').trim()
    if (
      person &&
      !names.has(norm(who)) &&
      !/^(日期|历法|出生日期|生日|农历日期|纪念日)$/.test(who) &&
      (parsed || solar)
    ) {
      if (current.length === 1 && /生日|农历|阴历/.test(current[0])) current = []
      flush()
      const pairs: [string, string][] = [
        ['关联人物', person],
        ['历法', parsed?.label || '公历'],
      ]
      if (solar) pairs.push(['日期', solar])
      if ((parsed && !parseLunar(rawDate, explicit)) || (solar && rawDate !== dateOnly))
        pairs.push(['备注', rawDate])
      result.push({ raw: line, pairs })
      pendingBlank = false
      continue
    }
    if (!label && !free && parsed && !current.length) {
      result.push({ raw: line, pairs: [['历法', parsed.label]] })
      pendingBlank = false
      continue
    }
    const heading =
      label && !val.trim() && (!names.has(key) || /^(?:手机号码|银行卡|交易所信息|地址信息)$/.test(label))
    let nextLine = index + 1
    while (nextLine < lines.length && !lines[nextLine].trim()) nextLine++
    const next = norm(splitLine(lines[nextLine] || '')[0])
    const decoratedTitle = /^[\p{Extended_Pictographic}①-⑳●•▪【]/u.test(line.trim())
    const plainHeading =
      !label &&
      line.trim().length <= 80 &&
      !/^\[附图 /.test(line.trim()) &&
      (decoratedTitle ||
        [
          '卡号',
          '账号',
          '用户名',
          '平台',
          '应用',
          '软件',
          '虚拟卡号',
          '运营商',
          '证件号码',
          '身份证号',
          '证件类型',
          '姓名',
          '登录信息',
          '手机号',
          '街道地址',
        ].includes(next)) &&
      !!next &&
      !!clean(line)
    const repeated =
      seen.has(key) &&
      ['卡号', '银行卡', '虚拟卡号', '平台', '软件', '姓名', '街道地址', '登录信息'].includes(key)
    if (seen.size && (heading || plainHeading || repeated || (pendingBlank && names.has(key) && val.trim())))
      flush()
    if (pendingBlank && current.length) current.push('')
    pendingBlank = false
    current.push(line)
    if (label && val.trim()) seen.add(key)
  }
  flush()
  return result
}
export function splitText(input: string, rules: FieldAlias[] = []): Source[] {
  const names = new Set([...keyNames, ...rules.map((r) => norm(r.label))])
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
  if (first.split(delimiter).filter((s) => names.has(norm(s.replace(/^"|"$/g, '')))).length >= 2) {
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
    blocks = text
      .split(/\n[ \t]*(?:-{3,}|={3,})[ \t]*\n/)
      .flatMap((block) => noteSections(block, names, (part) => groups(part, names)))
  }
  if (!blocks.length) throw Error('没有找到数据行')
  if (blocks.length > 100) throw Error('每次最多识别 100 条资料')
  return blocks
}
function guess(pairs: [string, string][], raw: string): Kind {
  const keys = pairs.map(([k]) => norm(k)).filter(Boolean)
  if (keys.includes('助记词')) return 'wallet'
  if (keys.some((k) => ['资金账号', '证券号', '证券账号', '管理员口令', '管理员密码', '门锁'].includes(k)))
    return 'account'
  if (keys.some((k) => ['交易所', '资金密码', '链上地址', '交易所信息'].includes(k))) return 'exchange'
  if (
    keys.some((k) =>
      [
        '虚拟卡号',
        '卡号',
        '银行卡',
        '卡账单地址',
        '实体卡号',
        '借记卡',
        '借记卡号',
        '综合账户号',
        '港币账户',
        '美元账户',
        '主账户号码',
      ].includes(k),
    )
  )
    return 'card'
  if (
    keys.some((k) => ['身份证', '身份证号', '证件号码', '公民身份号码', '身份证号码', '证件类型'].includes(k))
  )
    return 'document'
  if (/\bVPS\b|vps管理|云服务器/i.test(raw) && /SSH|端口|防火墙|密钥|公网/i.test(raw)) return 'vps'
  if (keys.some((k) => ['公网ip', 'ssh端口', 'ssh用户名', 'ssh密码'].includes(k))) return 'vps'
  const has = (...names: string[]) => names.some((k) => keys.includes(norm(k)))
  if (
    has(
      '完整地址',
      '街道地址',
      '街道',
      '街道门牌',
      '详细地址',
      'street',
      'street address',
      'full address',
      'address line 1',
    ) ||
    (has('邮编', '邮政编码', 'zip', 'zip code', 'postal code') &&
      has('城市', 'city', '州', '州/省', '国家', 'country'))
  )
    return 'address'
  if (
    keys.some((k) => /^(?:下(?:一)?次)?(?:充值|保号)(?:时间|日期|日)?$/.test(k)) ||
    has(
      'ICCID',
      'esim iccid',
      'APP登录',
      'APP登陆',
      'APP登录密码',
      'App登陆密码',
      '关联APP',
      '关联网站',
      '保号周期',
      '保号日期',
      '保号要求',
      '上次保号时间',
      '激活时间',
      '激活日期',
      '保号天数',
      '保号时间',
    )
  )
    return 'phone'
  // A phone number may be a login contact. A generic login label alone cannot identify an exchange.
  if (
    has('平台', '平台名称', 'APP', '应用', '软件', '网站', '网址', '软件/网站') &&
    has('登录信息', '账号', '帐号', '用户名', '邮箱', '登录名', '登录账号', '密码', '手机号', '手机号码')
  )
    return 'account'
  if (
    has('username', 'account', 'email', '用户名', '登录名', '账号', '帐号', '账户', '邮箱') &&
    has('密码', 'password', 'pwd', '登录密码', '口令')
  )
    return 'account'
  if (has('手机号', '手机号码')) return 'phone'
  if (has('登录信息') && has('绑定手机', '绑定邮箱') && /交易所|交易平台/i.test(raw)) return 'exchange'
  if (
    has('登录信息', '用户名密码', '账号密码') &&
    pairs.some(([k, v]) => /^(登录信息|用户名密码|账号密码)$/.test(k) && v.trim())
  )
    return 'account'
  if (has('关联人物', '历法', '农历', '阴历', '农历日期', '阴历日期', '农历生日', '纪念日', '生日'))
    return 'anniversary'
  const base = detectCategory(raw)
  const scores = kinds.map((kind) => ({ kind, n: keys.filter((k) => maps.get(kind)!.has(k)).length }))
  const best = Math.max(...scores.map((s) => s.n))
  const winners = scores.filter((s) => s.n === best)
  if (!best) return 'note'
  if (winners.some((s) => s.kind === base)) return base
  if (winners.length === 1) return winners[0].kind
  return 'note'
}
export function recognize(source: Source, hint: Kind | 'auto' = 'auto', rules: FieldAlias[] = []) {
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
  const keys = new Set(pairs.map(([label]) => norm(label)))
  const matches = rules.filter((r) => !isBuiltinLabel(r.label) && keys.has(norm(r.label)))
  const kindsMatched = new Set(matches.map((r) => r.kind))
  const inferred = guess(pairs, source.raw)
  const kind =
    hint !== 'auto' ? hint : inferred === 'wallet' || kindsMatched.size !== 1 ? inferred : matches[0].kind
  const map = new Map(maps.get(kind)!)
  for (const rule of matches) if (rule.kind === kind) map.set(norm(rule.label), rule.key)
  const row = item(kind),
    fields = schema(kind)
  const warnings: string[] = []
  if (kindsMatched.size > 1) warnings.push('别名对应多个分类，请对照原文核对。')
  if (source.caution) warnings.push(source.caution)
  const heading = pairs
    .filter(
      ([k, v]) =>
        k &&
        !v.trim() &&
        !map.has(norm(k)) &&
        !keyNames.has(norm(k)) &&
        !/^(账号密码|登录信息|绑定手机|手机号码|用户名密码)$/.test(k),
    )
    .at(-1)?.[0]
  const plain =
    !source.pairs && pairs.length > 1 && !pairs[0][0] && pairs[1][0] && !standalone.has(norm(pairs[0][1]))
      ? clean(pairs[0][1])
      : ''
  const title = clean(
    pairs.find(([k, v]) => ['名称', '标题', '资料名称'].includes(k) && v.trim())?.[1] ||
      heading ||
      plain ||
      '',
  )
  const safeHeading =
    ['card', 'phone', 'account', 'address', 'document', 'exchange'].includes(kind) &&
    /^[\p{L}\p{N} ._·+&（）()【】\-—/]{1,100}$/u.test(title) &&
    !/\d{7}|密码|口令|助记词|私钥|\/|^https?:/i.test(title) &&
    !/^(?:手机号码|手机号|银行卡|交易所信息|地址信息|账号信息|附图 \d+)$/.test(title)
      ? title
      : ''
  if (kind === 'account' && !keys.has('账号类型')) {
    if (keys.has('证券号') || keys.has('资金账号') || keys.has('证券账号')) row.data.usage = '证券'
    else if (keys.has('管理员口令') || keys.has('管理员密码') || keys.has('门锁'))
      row.data.usage = '设备 / 门锁'
  }
  if (kind === 'card') {
    const type = keys.has('借记卡') || keys.has('借记卡号')
    if (type && keys.has('银行卡')) map.set('银行卡', 'accountNo')
    if (
      keys.has('银行卡') &&
      pairs.some(([key]) =>
        /^(港币|港元|人民币|美元|美金|欧元|英镑|日元|[a-z]{3})(储蓄|往来)?(账户|帐户|账号|帐号)$/i.test(key),
      )
    )
      row.data.product = '综合账户'
    if (keys.has('虚拟卡号')) row.data.form = '虚拟卡'
    if (keys.has('实体卡号')) row.data.form = '实体卡'
    if (!pairs.some(([k, v]) => map.get(norm(k)) === 'product' && v.trim())) {
      if (/U\s*卡/i.test(title)) row.data.product = 'U卡'
      else if (/wise|多币种/i.test(title)) row.data.product = '多币种账户'
      else if (type) row.data.product = '借记卡'
    }
  }
  if (kind === 'phone' && /esim/i.test(title) && !keys.has('sim类型') && !keys.has('卡片形态'))
    row.data.sim = 'eSIM'
  if (kind === 'document' && /身份证|公民身份/.test([...keys, title].join(' ')) && !keys.has('证件类型'))
    row.data.document_type = '居民身份证'
  let skipped = 0
  if (kind === 'note' && !pairs.some(([k]) => map.get(norm(k)) === 'content')) {
    row.data.content = source.raw
    if (hint === 'auto') warnings.push('没有明确分类，暂作私密笔记。可切换分类后再核对。')
  } else
    for (const [label, value] of pairs) {
      if (!value.trim() || (!label && safeHeading && clean(value) === safeHeading)) continue
      if (label === '名称' && !map.has('名称') && safeHeading === clean(value)) {
        row.title = safeHeading
        continue
      }
      if (kind === 'document' && /^(?:证件)?有效(?:期|期限|日期)$/.test(label)) {
        const dates = value.match(/(?:19|20)\d{2}[年./-]\d{1,2}[月./-]\d{1,2}日?/g) || []
        if (dates.length === 2 || (dates.length === 1 && value.includes('长期'))) {
          const start = normalizeDate(dates[0]),
            end = dates[1] && normalizeDate(dates[1])
          if (start && (end || value.includes('长期'))) {
            row.data.valid_from ||= start
            if (end) row.data.expiry_date ||= end
            else warnings.push('长期有效，不创建到期提醒。')
            continue
          }
        }
      }
      if (kind === 'card') {
        const account = label.match(
          /^(港币|港元|人民币|美元|美金|欧元|英镑|日元|[a-z]{3})(?:储蓄|往来)?(?:账户|帐户|账号|帐号)$/i,
        )
        if (account) {
          const code: Record<string, string> = {
            港币: 'HKD',
            港元: 'HKD',
            人民币: 'CNY',
            美元: 'USD',
            美金: 'USD',
            欧元: 'EUR',
            英镑: 'GBP',
            日元: 'JPY',
          }
          ;(row.accounts ??= []).push({
            currency: code[account[1]] || account[1].toUpperCase(),
            number: value.trim(),
            name: label,
            routing: '',
          })
          row.data.product ||= '综合账户'
          continue
        }
      }
      if (
        (titleKeys.includes(label.trim()) || (kind === 'vps' && label.trim() === '实例名称')) &&
        !row.title
      ) {
        row.title = value.trim()
        continue
      }
      if (kind === 'anniversary') {
        const explicit =
          /农历|阴历/.test(label) || pairs.some(([k, v]) => k === '历法' && /农历|阴历/.test(v))
        if (
          ['历法', '日期', '生日', '农历日期', '阴历日期', '农历生日', '纪念日', '农历', '阴历'].includes(
            label,
          )
        ) {
          const parsed = parseLunar(value, explicit)
          if (parsed) {
            row.data.calendar = parsed.label
            continue
          }
          if (explicit && label !== '历法') {
            row.data.calendar = '农历 ' + value
            warnings.push('请核对农历月日后再保存。')
            continue
          }
          if (label === '历法' && row.data.calendar) continue
          if (['生日', '纪念日'].includes(label)) map.set(norm(label), 'date')
        }
        if (label === '姓名') map.set(norm(label), 'person')
      }
      if (kind === 'wallet' && !map.has(norm(label))) {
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
      if (field.type === 'date') s = normalizeDate(value.trim())
      if (kind === 'vps' && key === 'keyRef' && /PRIVATE KEY|^.{256,}$/i.test(value)) {
        warnings.push('请单独添加 SSH 私钥附件，勿直接粘贴密钥正文。')
        continue
      }
      if (kind === 'phone' && key === 'due') {
        const md = value.trim().match(/^(每年)?\s*(\d{1,2})[月.\/-](\d{1,2})日?$/)
        if (md) {
          try {
            s = nextAnnual(md[2].padStart(2, '0') + '-' + md[3].padStart(2, '0'))
            if (md[1]) row.data.renewal = '每年'
            warnings.push('按下一次月日推算为 ' + s + '，请核对年份。')
          } catch {
            s = ''
          }
        }
      }
      if (kind === 'card' && key === 'expiry') {
        const serial = value.trim().match(/^(\d{1,2}\/\d{2,4})\s+序号[:：]\s*(\d+)$/)
        if (serial) {
          s = serial[1]
          row.data.serial = serial[2]
        }
      }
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
  if (kind === 'document' && !safeHeading && row.data.holder_name && row.data.document_type)
    row.title ||= row.data.holder_name + ' · ' + row.data.document_type
  if (safeHeading) row.title ||= safeHeading
  supplement(row, safeHeading, warnings)
  const alias = safeHeading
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
