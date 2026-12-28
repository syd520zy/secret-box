import { LunarYear, Solar } from 'lunar-typescript'

const months = ['', '正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
const digits = '〇一二三四五六七八九'
function numeral(n: number) {
  if (n <= 9) return digits[n]
  return (n < 20 ? '十' : n < 30 ? '二十' : '三十') + (n % 10 ? digits[n % 10] : '')
}
function dayName(n: number) {
  return n < 10 ? '初' + digits[n] : n === 10 ? '初十' : n > 20 && n < 30 ? '廿' + digits[n - 20] : numeral(n)
}
const dayIndex = new Map<string, number>()
for (let n = 1; n <= 30; n++) {
  for (const label of [String(n), numeral(n), dayName(n)]) dayIndex.set(label, n)
}
dayIndex.set('廿', 20)
dayIndex.set('卅', 30)

export type LunarDay = { month: number; day: number; year?: number; label: string }
export function parseLunar(input: string, explicit = false): LunarDay | undefined {
  const s = input.trim().replace(/\s+/g, '').replace(/閏/g, '闰').replace(/臘/g, '腊')
  if (!explicit && !/农历|阴历|闰|正月|冬月|腊月|初|廿|卅|[一二三四五六七八九十]月/.test(s)) return
  const value = s
    .replace(/[〇零一二三四五六七八九]{4}(?=年)/g, (year) =>
      Array.from(year, (c) => String(digits.indexOf(c === '零' ? '〇' : c))).join(''),
    )
    .replace(/(?:农历|阴历|[（(](?:农历|阴历)[）)])/g, '')
  const m = value.match(
    /^(?:(\d{4})[年./-])?(闰)?(正|冬|腊|十[一二]?|[一二三四五六七八九]|\d{1,2})[月./-](初?[一二三四五六七八九十廿卅]{1,3}|初?\d{1,2})[日号]?$/,
  )
  if (!m) return
  const month =
    Number(m[3]) || ({ 冬: 11, 腊: 12, 一: 1 } as Record<string, number>)[m[3]] || months.indexOf(m[3])
  const day = dayIndex.get(m[4].replace(/^初(?=\d)/, '').replace(/^0/, ''))
  const year = m[1] ? Number(m[1]) : undefined
  if (month < 1 || month > 12 || !day || (year !== undefined && (year < 1000 || year > 2999))) return
  return {
    month: m[2] ? -month : month,
    day,
    year,
    label:
      '农历 ' +
      (year ? year + '年' : '') +
      (m[2] ? '闰' : '') +
      (month === 12 ? '腊' : months[month]) +
      '月' +
      dayName(day),
  }
}
const calendar = new Map<number, Map<number, { start: number; days: number }>>()
function solar(year: number, date: LunarDay) {
  let lookup = calendar.get(year)
  if (!lookup) {
    lookup = new Map()
    for (const m of LunarYear.fromYear(year).getMonths()) {
      if (m.getYear() === year)
        lookup.set(m.getMonth(), { start: m.getFirstJulianDay(), days: m.getDayCount() })
    }
    if (calendar.size >= 160) calendar.clear()
    calendar.set(year, lookup)
  }
  const month = lookup.get(date.month)
  if (month && month.days >= date.day) return Solar.fromJulianDay(month.start + date.day - 1).toYmd()
}
// 闰月只匹配闰月，缺少三十的月份也不提前一天通知。
export function nextLunar(date: LunarDay, from: string) {
  const year = Number(from.slice(0, 4))
  if (date.year && !solar(date.year, date)) return
  for (let y = Math.max(year - 1, date.year ?? 0); y <= year + 100; y++) {
    const value = solar(y, date)
    if (value && value >= from) return value
  }
}
export function lunarCalendar(value?: string) {
  return !!value && /农历|阴历|初|廿|腊月|正月|闰/.test(value)
}
export function fromSolar(iso: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number(iso.slice(0, 4)) < 1000 || Number(iso.slice(0, 4)) > 2999)
    return
  const [y, m, d] = iso.split('-').map(Number)
  const lunar = Solar.fromYmd(y, m, d).getLunar()
  return parseLunar(
    lunar.getYear() +
      '年' +
      (lunar.getMonth() < 0 ? '闰' : '') +
      Math.abs(lunar.getMonth()) +
      '月' +
      lunar.getDay() +
      '日',
    true,
  )
}
export function originalSolar(day: LunarDay) {
  return day.year ? solar(day.year, day) : undefined
}
