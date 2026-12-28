const test = require('node:test')
const assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const m = load('offline/model'),
  l = load('offline/lunar'),
  p = load('offline/preferences')
const { choicesFor, chosenDate, applyDates, syncDates, settingsFor } = load('offline/date-settings')
const { reviewText, prepareRecord, prepareBatch, included } = load('offline/review')
const { restore, exportPackage } = load('offline/storage')
const parse = (text) => reviewText(text, 'auto', p.defaults(), 0)
const row = (category, data) => ({ ...m.item(category), data, title: 'Fixture' })
const timing = { advance: 3, time: '08:20' }
const store = (...items) => ({ ...m.empty(), items })
const setup = (items, start = '2026-01-01') =>
  applyDates(
    items,
    items.flatMap((r) => choicesFor(r, false, start)),
    timing,
  )

test('Chinese calendar dates round-trip, including the leap sixth month and cross-year Lunar New Year', () => {
  // Hong Kong Observatory Gregorian-Lunar conversion tables, years 2025–2027.
  for (const [date, label] of [
    ['2025-01-29', '正月初一'],
    ['2025-07-25', '闰六月初一'],
    ['2026-02-17', '正月初一'],
    ['2026-09-25', '八月十五'],
    ['2027-02-06', '正月初一'],
  ]) {
    const lunar = l.fromSolar(date)
    assert.ok(lunar.label.endsWith(label))
    assert.equal(l.originalSolar(lunar), date)
    assert.equal(l.nextLunar(l.parseLunar(label), date), date)
  }
  assert.equal(l.nextLunar(l.parseLunar('农历正月初一'), '2026-02-18'), '2027-02-06')
  assert.equal(l.parseLunar('正月三十一'), undefined)
  assert.equal(l.parseLunar('8月15日'), undefined)
  assert.equal(l.nextLunar(l.parseLunar('农历2026年闰六月初一'), '2026-01-01'), undefined)
})
test('Lunar notes, headings, numeric dates, dates with remarks, and structured pairs remain editable', () => {
  const entries = parse('生日（农历）：\n小甲：正月初八（家里）\n小乙：8/15\n小丙：阴历 12月25日')
  assert.deepEqual(
    entries.map((x) => x.row.data.calendar),
    ['农历 正月初八', '农历 八月十五', '农历 腊月廿五'],
  )
  assert.match(entries[0].row.data.notes, /家里/)
  for (const value of [
    '农历：八月十五',
    '农历 八月十五',
    '甲 8月15日（农历）',
    '甲生日：农历八月十五',
    '关联人物：甲\n日期：8月15日\n历法：农历',
  ]) {
    const [c] = parse(value)
    assert.equal(c.row.category, 'anniversary', value)
    assert.equal(c.row.data.calendar, '农历 八月十五', value)
    assert.equal(c.row.data.date, undefined)
  }
  assert.equal(parse('农历生日：二〇〇一年正月初三')[0].row.data.calendar, '农历 2001年正月初三')
  assert.throws(() => prepareRecord(row('anniversary', { calendar: '农历二月三十一' })), /农历/)
  assert.equal(parse('平台：示例\n账号：demo\n密码：正月初一')[0].row.category, 'account')
})
test('Batch confirmation produces a single saved rule per selected date and future lunar notification timestamps', async () => {
  const list = parse('生日（农历）：\n小甲：正月初一\n小乙：八月十五')
  const db = await prepareBatch(m.empty(), list, included(list), [], () => {})
  setup(db.items)
  const entries = m.schedules(db, '2026-01-01')
  assert.deepEqual(
    entries.map((x) => x.event_date),
    ['2026-02-17', '2026-09-25'],
  )
  assert.ok(entries.every((x) => x.advance_days === 3 && x.time === '08:20'))
  const times = m.reminderTimes(entries, +new Date('2026-01-01T10:00'))
  assert.ok(times.includes(+new Date('2026-02-14T08:20')))
  assert.ok(times.includes(+new Date('2027-02-03T08:20')))
  m.complete(db, entries[0], m.today())
  assert.equal(m.schedules(db, '2026-01-01').find((x) => x.item === entries[0].item).event_date, '2027-02-06')
  const c = choicesFor(db.items[0], true, '2026-01-01')
  assert.equal(chosenDate(c[0], '2026-01-01'), '2027-02-06')
  applyDates([db.items[0]], c, timing)
  assert.equal(m.schedules(db, '2026-01-01').find((x) => x.item === entries[0].item).event_date, '2027-02-06')
})
test('Skipping overrides automatic legacy deadlines without changing old stores, selective bulk setup is idempotent', () => {
  const phone = row('phone', { activated: '2026-01-01', days: '30' }),
    doc = row('document', { expiry_date: '2026-02-01' }),
    vps = row('vps', { renew: '2026-02-02' })
  const db = store(phone, doc, vps)
  assert.equal(m.schedules(db).length, 3)
  const choices = db.items.flatMap((r) => choicesFor(r, false, '2026-01-15'))
  applyDates(db.items, choices, null)
  assert.equal(m.schedules(db).length, 0)
  assert.equal(phone.data.days, '30')
  for (const c of choices) c.checked = c.item !== doc.key && c.option.auto
  for (let i = 0; i < 2; i++) applyDates(db.items, choices, timing)
  assert.deepEqual(
    m.schedules(db).map((x) => x.event_date),
    ['2026-01-31', '2026-02-02'],
  )
  assert.equal(settingsFor(phone, p.defaults()).advance, 3)
  assert.equal(m.schedules(db)[0].time, '08:20')
  assert.throws(() => applyDates(db.items, choices, { time: '24:00', advance: -1 }))
})
test('Every date field, custom template date, billing day and bank card month-end can be configured', () => {
  for (const kind of Object.keys(m.labels)) {
    const r = row(kind, {})
    for (const f of m.schema(kind).filter((f) => f.type === 'date')) r.data[f.key] = '2028-01-01'
    r.custom_fields.push({ id: 'custom', kind: 'date', label: '自定义', value: '2029-01-01' })
    const options = m.dateOptions(r)
    assert.equal(options.length, Object.keys(r.data).length + 1, kind)
    setup([r])
    assert.equal(m.schedules(store(r), '2026-01-01').length, options.length)
  }
  assert.equal(m.dateOptions(row('card', { expiry: '02/28' }))[0].date, '2028-02-29')
  const insurance = row('insurance', { billingDay: '05-08' })
  setup([insurance])
  assert.equal(m.schedules(store(insurance), '2026-05-09')[0].event_date, '2027-05-08')
})
test('Past historical dates stay unselected, annual dates stay valid, completed dates rearm only on change', () => {
  const contract = row('contract', { signed_date: '2020-01-01', end_date: '2029-01-01' })
  setup([contract])
  const db = store(contract)
  const [entry] = m.schedules(db)
  assert.equal(entry.event_date, '2029-01-01')
  m.complete(db, entry, m.today())
  assert.equal(m.schedules(db).length, 0)
  const revised = structuredClone(contract)
  revised.data.end_date = '2030-03-04'
  syncDates(contract, revised)
  assert.equal(m.schedules(store(revised))[0].event_date, '2030-03-04')
  revised.archived_at = m.today()
  assert.deepEqual(m.schedules(store(revised)), [])
  const leap = row('anniversary', { date: '2000-02-29' })
  setup([leap])
  assert.equal(m.schedules(store(leap), '2026-01-01')[0].event_date, '2028-02-29')
})
test('Encrypted backup retains date links and partial export excludes reminder configuration', async () => {
  const card = row('card', { bank: 'Example', expiry: '12/30' }),
    birthday = row('anniversary', { calendar: '农历 八月十五' })
  const db = store(card, birthday)
  setup(db.items)
  const pass = 'offline-example-test'
  const full = await restore(await exportPackage(db, pass), pass)
  assert.deepEqual(m.schedules(full.db, '2026-01-01'), m.schedules(db, '2026-01-01'))
  const partial = await restore(await exportPackage(db, pass, { grants: { [card.key]: ['bank'] } }), pass)
  assert.ok(!JSON.stringify(partial.db).includes('dateRules'))
  assert.deepEqual(m.schedules(partial.db), [])
  card.dateRules[0].advance = -1
  assert.throws(() => m.validateDateRules(db))
})

test('Mixed lunar and solar birthdays stay together with individual notes', () => {
  const entries = parse('生日清单\n小甲生日：农历八月十五\n备注：蛋糕\n小乙：公历1985-08-06')
  assert.equal(entries.length, 2)
  assert.equal(entries[0].row.data.notes, '蛋糕')
  assert.equal(entries[1].row.category, 'anniversary')
  assert.equal(entries[1].row.data.date, '1985-08-06')
  assert.equal(entries[1].row.data.calendar, '公历')
})

test('0.3.8 annotated lunar birthdays can be scheduled after unlock or restore without enabling anything by default', async () => {
  const old = row('anniversary', { calendar: '农历 正月初八（小名）', notes: '其他备注' })
  const db = store(old)
  const pass = 'synthetic-dates-backup-39'
  const storage = load('offline/storage')
  const session = await storage.create(pass)
  const snap = await storage.seal(session, db)
  const backup = await exportPackage(db, pass)
  for (const restored of [(await storage.unlock(snap, session.raw)).db, (await restore(backup, pass)).db]) {
    const item = restored.items[0]
    assert.equal(item.data.calendar, '农历 正月初八')
    assert.equal(item.data.notes, '其他备注\n（小名）')
    assert.equal(m.schedules(restored).length, 0)
    setup([item])
    assert.equal(m.schedules(restored, '2026-01-01')[0].event_date, '2026-02-24')
  }
})
