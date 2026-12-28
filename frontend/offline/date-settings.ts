import {
  dateOptions,
  deadline,
  occurrence,
  plus,
  today,
  validTiming,
  notificationTime,
  type RecordItem,
  type DateOption,
  type DateRule,
} from './model'

export type Choice = {
  item: string
  title: string
  option: DateOption
  checked: boolean
  annual: boolean
  done?: string
}
export type Timing = { advance: number; time: string }

export function deadlineTiming(row: RecordItem, defaults: Timing) {
  return {
    advance: row.data.advance ? Number(row.data.advance) : defaults.advance,
    time: row.data.time || defaults.time,
  }
}
export function choicesFor(row: RecordItem, configure = false, from = today()): Choice[] {
  return dateOptions(row, from).map((option) => {
    const rule = row.dateRules?.find((x) => x.field === option.field)
    const done = option.auto ? row.completedExpiry : rule?.done
    const annual = rule?.annual ?? option.annual
    const choice = { item: row.key, title: row.title, option, annual, done, checked: false }
    const date = chosenDate({ ...choice, done: undefined }, from)
    const active = !!rule || (row.dateRules === undefined && option.auto)
    choice.checked = configure
      ? active && (annual || !done || done !== date)
      : option.annual || option.date >= from
    return choice
  })
}
export function chosenDate(c: Choice, from = today()) {
  const start = c.done && c.done >= from ? plus(c.done, 1) : from
  return (c.annual ? occurrence(c.option, start) : c.option.date) || ''
}
export function settingsFor(row: RecordItem, defaults: Timing): Timing {
  const first = row.dateRules?.[0]
  if (deadline(row)) return deadlineTiming(row, defaults)
  return first ? { advance: first.advance, time: first.time } : defaults
}
export function applyDates(rows: RecordItem[], choices: Choice[], timing: Timing | null) {
  if (timing && !validTiming(timing.advance, timing.time)) throw Error('请检查提醒时间和提前天数')
  for (const row of rows) {
    const list = choices.filter((c) => c.item === row.key)
    if (!list.length) continue
    const rules: DateRule[] = []
    if (timing)
      for (const c of list) {
        if (!c.checked) continue
        rules.push({
          field: c.option.field,
          annual: c.annual,
          advance: timing.advance,
          time: timing.time,
          done: c.annual ? c.done : undefined,
        })
        if (c.option.auto) {
          delete row.completedExpiry
          row.data.advance = String(timing.advance)
          row.data.time = timing.time
        }
      }
    row.dateRules = rules
  }
}
export function syncDates(before: RecordItem, row: RecordItem) {
  if (!row.dateRules) return
  const old = dateOptions(before),
    options = dateOptions(row)
  row.dateRules = row.dateRules.filter((rule) => {
    const option = options.find((o) => o.field === rule.field)
    if (!option) return false
    const previous = old.find((o) => o.field === rule.field)
    if (previous?.date !== option.date || previous?.lunar?.label !== option.lunar?.label) delete rule.done
    if (option.lunar) rule.annual = true
    return true
  })
}
export function noticeFor(c: Choice, timing: Timing, now = Date.now()) {
  const date = chosenDate(c)
  if (!validTiming(timing.advance, timing.time) || !date) return ''
  const due = notificationTime(
    {
      key: '',
      title: '',
      event_date: date,
      advance_days: timing.advance,
      time: timing.time,
      repeat_rule: 'none',
    },
    now,
  )
  if (due <= now) return '提醒时间已过，仅在日程中显示'
  return '通知 ' + today(new Date(due)) + ' ' + timing.time
}
