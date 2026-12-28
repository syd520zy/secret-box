import type { Source } from './intake'
import type { RecordItem } from './model'

// Only strip decoration from headings/labels, never from password values or note bodies.
export const clean = (s: string) =>
  s
    .trim()
    .replace(
      /^(?:[•·●○▪▫◆◇◉▶►※*#‣—–-]|\d{1,3}[、.)）．]|[（(]\d{1,3}[）)]|[①-⑳]|[\p{Extended_Pictographic}\uFE0F])+\s*/u,
      '',
    )
    .replace(/^【(.+)】$/, '$1')
    .trim()
const mail = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/
const group = /app|应用|软件|网站|账密|(?:账|帐)号密码|登录凭据/i
const reserved =
  /^(?:账号|帐号|邮箱|用户名|口令|账号密码|注册邮箱|手机号|登录名|登录密码|密码|登录|登录信息|网址|网站|平台|应用|软件|app|备注|名称|标题|用户|地址|时间|支付密码|卡号|银行卡|ssh|https?)$/i
function compact(line: string, heading: string, names: Set<string>, inList: boolean): Source | undefined {
  const text = clean(line)
  const pair = text.match(/^([^:：=]{1,36})[:：]\s*(.+)$/)
  const platform = (pair?.[1] || heading).trim()
  const value = (pair?.[2] || text).trim()
  if (
    !platform ||
    !value ||
    (pair && (names.has(platform.replace(/\s/g, '').toLowerCase()) || reserved.test(platform)))
  )
    return
  if (/:\/\/|^\[附图 |^\/\//.test(value) || /[@/\\]|^\d{7,}$/.test(platform)) return
  const parts = value.match(/^([^\s/]{1,128})\s*\/\s*(.+)$/)
  const explicit = group.test(heading)
  const labelled = value.match(
    /^(?:账号|帐号|用户名|邮箱)\s*[:：]\s*([^\s]+)\s+(?:密码|口令)\s*[:：]\s*(.+)$/,
  )
  const nested = value.match(/^[^:：]{1,14}[:：]\s*(\S+)\s+\S+\/\S+$/)
  const credentials = labelled || (nested ? null : parts)
  if (!pair && !(parts && (mail.test(parts[1]) || explicit))) return
  const pairs: [string, string][] = [['平台', platform]]
  let caution = ''
  if (
    credentials &&
    (inList ||
      explicit ||
      labelled ||
      mail.test(credentials[1]) ||
      /平台|网站|应用|邮箱|app/i.test(platform) ||
      (!heading &&
        !!pair &&
        /^[a-z0-9_.-]+$/i.test(credentials[1]) &&
        /[a-z@!#_]/i.test(credentials[2]) &&
        !/\s/.test(credentials[2])))
  ) {
    pairs.push(['账号', credentials[1]], ['密码', credentials[2]])
  } else if (pair && (explicit || inList)) {
    if (mail.test(value)) pairs.push(['账号', value])
    else if (/^[^\s，,：:]+$/.test(value)) {
      pairs.push(['密码', value])
      caution = '只有一个值，暂填为密码，请核对。'
    } else {
      pairs.push(['登录信息', value])
      caution = '登录信息格式不明确，已保留原文。'
    }
  } else return
  if (/网站|网页/.test(platform + heading)) pairs.push(['渠道', '网站'])
  else if (/app|应用|软件/i.test(platform + heading)) pairs.push(['渠道', 'APP'])
  if (heading === '证券') pairs.push(['账号类型', '证券'])
  return { raw: line, pairs, caution }
}
// Keep ordinary multi-field forms intact. Only split shorthand records within their section.
export function noteSections(block: string, names: Set<string>, standard: (s: string) => Source[]): Source[] {
  const lines = block.split('\n')
  const out: Source[] = []
  let ordinary: string[] = []
  function flush() {
    if (ordinary.some((l) => l.trim())) out.push(...standard(ordinary.join('\n')))
    ordinary = []
  }
  const header = (l: string) =>
    clean(l)
      .match(/^([^:：]{1,48})[:：]\s*$/)?.[1]
      ?.trim()
  let index = 0
  while (index < lines.length) {
    const heading = header(lines[index]) || ''
    const start = index
    index++
    while (index < lines.length && !header(lines[index])) index++
    const chunk = lines.slice(start, index)
    const content = chunk.slice(heading ? 1 : 0)
    const hasFields =
      /生日|农历|阴历|纪念日/.test(heading) ||
      content.some((l) => {
        const key = clean(l)
          .match(/^([^:：=]{1,36})[:：=]/)?.[1]
          ?.replace(/\s/g, '')
          .toLowerCase()
        return key && (names.has(key) || reserved.test(key))
      })
    const slashCount = content.filter((l) =>
      /^[^:：]{1,36}[:：]\s*[^/\s]+\s*\/(?!\/).+/.test(clean(l)),
    ).length
    const list =
      !hasFields &&
      (slashCount >= 2 ||
        (!!heading &&
          (/^(证券|银行|保险|游戏|社交|常用账号|个人账户)$/.test(heading) ||
            (slashCount > 0 && /信息|账户|账号/.test(heading)) ||
            content.some((l) => /^[^:：]{1,30}密码[:：]/.test(l.trim())))))
    const parsed = content.map((l) => (hasFields ? undefined : compact(l, heading, names, list)))
    if (!parsed.some(Boolean)) {
      ordinary.push(...chunk)
      continue
    }
    if (ordinary.length && ordinary.every((l) => !l.trim() || header(l))) ordinary = []
    flush()
    let previous: Source | undefined
    for (const [i, line] of content.entries()) {
      const entry = parsed[i]
      if (entry) {
        flush()
        out.push(entry)
        previous = entry
      } else if (line.trim()) {
        if (previous && /^[（(].+[）)]$/.test(line.trim())) {
          previous.raw += '\n' + line
          previous.pairs!.push(['备注', line.trim()])
        } else {
          ordinary.push(line)
          previous = undefined
        }
      }
    }
  }
  flush()
  return out
}
const regions: [RegExp, string][] = [
  [/奥地利|奧地利|\bAustria\b/i, '奥地利'],
  [/美国|美区|\b(?:US|USA|United States(?: of America)?)\b/i, '美国'],
  [/菲律宾|\bPhilippines\b/i, '菲律宾'],
  [/台湾|臺灣|\bTaiwan\b/i, '中国台湾'],
  [/香港|\bHong Kong\b/i, '中国香港'],
  [/澳门|澳門|\bMacau\b/i, '中国澳门'],
  [/日本|\bJapan\b/i, '日本'],
  [/土耳其|\bTurkey\b|Türkiye/i, '土耳其'],
  [/新加坡|\bSingapore\b/i, '新加坡'],
  [/加拿大|\bCanada\b/i, '加拿大'],
  [/英国|\b(?:UK|United Kingdom)\b/i, '英国'],
  [/德国|\bGermany\b/i, '德国'],
  [/澳大利亚|澳洲|\bAustralia\b/i, '澳大利亚'],
  [/中国大陆|中国|\bChina\b/i, '中国大陆'],
  [/韩国|\bSouth Korea\b/i, '韩国'],
  [/法国|\bFrance\b/i, '法国'],
  [/马来西亚|\bMalaysia\b/i, '马来西亚'],
]
function country(value: string) {
  return regions.find(([re]) => re.test(value))?.[1]
}
const states =
  /^(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])$/i
export function supplement(row: RecordItem, heading: string | undefined, warnings: string[]) {
  const d = row.data
  if (row.category === 'account') {
    if (!d.channel && d.website) d.channel = '网站'
    if (!d.platform && d.website) {
      try {
        const u = new URL(d.website)
        if (/^https?:$/.test(u.protocol)) d.platform = u.hostname
      } catch {}
    }
    if (!d.platform && heading && !group.test(heading) && !/[@/]|[0-9]{7,}/.test(heading))
      d.platform = clean(heading)
    return
  }
  if (row.category !== 'address') return
  const full = (d.full || '').trim()
  const parts = full
    .split(/[,，]/)
    .map((x) => x.trim())
    .filter(Boolean)
  const last = parts.at(-1) || ''
  const tail = country(last) ? parts.at(-2) : last
  const us = tail?.match(/^([a-z]{2})\s+(\d{5}(?:-\d{4})?)$/i)
  if (us && states.test(us[1])) {
    d.state ||= us[1].toUpperCase()
    d.zip ||= us[2]
    if (parts.length >= 4 && !d.line2 && /^(?:apt\.?|unit|suite|ste\.?|#)\s*/i.test(parts[1]))
      d.line2 = parts[1]
    const offset = country(last) ? 3 : 2
    if (parts.length > offset) d.city ||= parts[parts.length - offset]
  }
  const region =
    country(heading || '') ||
    country(last) ||
    (states.test(d.state || '') && /^\d{5}(?:-\d{4})?$/.test(d.zip || '') ? '美国' : undefined)
  if (!d.region && region) d.region = region
  else if (d.region && region && country(d.region) && country(d.region) !== region)
    warnings.push('国家或地区与地址线索不一致，请核对。')
  if (!d.street && parts.length >= 2) d.street = parts[0]
  if (!d.street && full && !parts.slice(1).length) d.street = full
  if (!row.title) row.title = clean(heading || '') || [d.region, d.city, '地址'].filter(Boolean).join(' · ')
}
