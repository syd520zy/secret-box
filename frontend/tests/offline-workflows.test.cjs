const test = require('node:test')
const assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const { reviewText, prepareBatch, included, prepareRecord } = load('offline/review')
const { defaults } = load('offline/preferences')
const m = load('offline/model')
const { authorization } = load('offline/authorization')
const { primaryFields, hasDeadline } = load('offline/form')
const { exportPackage, restore } = load('offline/storage')
const parse = (s) => reviewText(s, 'auto', defaults(), 0)
const first = (s) => parse(s)[0].row
const batch = (rows) => prepareBatch(m.empty(), rows, included(rows), [], () => {})
test('Absolute five-minute verification window expires, rejects clock rollback and invalidates stale callbacks', () => {
  let clock = 0,
    wall = 100
  const a = authorization(
    () => clock,
    () => wall,
  )
  assert.equal(a.recent(), false)
  a.verified()
  clock = 299999
  assert.ok(a.recent())
  clock = 300000
  assert.ok(!a.recent())
  a.verified()
  wall = 99
  assert.ok(!a.recent())
  const stale = a.begin()
  a.cancel()
  assert.ok(!a.consume(stale))
  const n = a.begin()
  assert.ok(a.consume(n))
  assert.ok(!a.consume(n))
  a.verified()
  const n2 = a.begin()
  a.reset()
  assert.ok(!a.recent() && !a.consume(n2))
})
test('Headings ignore bullets and numbering without touching password punctuation', () => {
  for (const title of [
    '1. Fiction Paper Plus',
    '2、Fiction First Bank App',
    '【Fiction Apple ID（美国）】',
  ]) {
    const r = first(title + '\n• 账号：tester\n• 密码：#-1. •@!/_')
    assert.equal(r.title, title.replace(/^[12][.、]\s*|【|】/g, ''))
    assert.equal(r.data.password, '#-1. •@!/_')
  }
  const r = first(
    '• 名称：海外测试 eSIM\n• 手机号：+1 202 555 0123\n• 运营商：Example Wireless\n• 激活时间：2026-12-01\n• 下次充值时间：2027-02-15\n• ICCID：000000000000000001',
  )
  assert.equal(r.title, '海外测试 eSIM')
  assert.equal(r.data.sim, 'eSIM')
  assert.equal(r.data.iccid, '000000000000000001')
  assert.equal(r.data.due, '2027-02-15')
  assert.ok(m.secret('phone', 'iccid'))
})
test('Documents keep their validity after reminder completion and reschedule on replacement', () => {
  const r = first('居民身份证\n姓名：示例\n身份证号：000000\n有效期限：2020.01.01-2030.01.01')
  assert.equal(r.data.valid_from, '2020-01-01')
  assert.equal(r.data.expiry_date, '2030-01-01')
  const db = m.empty()
  db.items.push(r)
  const [a] = m.schedules(db)
  assert.equal(a.event_date, '2030-01-01')
  assert.equal(a.advance_days, 7)
  m.complete(db, a, m.today())
  assert.equal(m.schedules(db).length, 0)
  assert.equal(r.data.expiry_date, '2030-01-01')
  r.data.expiry_date = '2040-02-03'
  prepareRecord(r)
  assert.equal(m.schedules(db).length, 1)
  r.data.valid_from = '2041-01-01'
  assert.throws(() => prepareRecord(r), /有效期/)
  const permanent = first('身份证号：0000\n有效期限：2020-01-01至长期')
  assert.ok(!m.deadline(permanent))
  assert.equal(permanent.data.valid_from, '2020-01-01')
})
test('Annual recharge and inferred month-day, explicit phone matches are bidirectional and reversible', () => {
  const phone = first('测试号码：\n号码：+1 202 555 0123\n续费时间：每年12-29')
  const db = m.empty()
  db.items.push(phone)
  assert.equal(phone.data.renewal, '每年')
  const [date] = m.schedules(db)
  assert.equal(date.event_date.slice(5), '12-29')
  m.complete(db, date, m.today())
  assert.ok(phone.data.due > date.event_date)
  assert.equal(m.nextAnnual('02-29', '2025-03-01'), '2028-02-29')
  assert.equal(first('手机号：123\n下次充值：02-30').data.due, undefined)
  const a = first('平台：Fixture\n账号：tester\n绑定手机：001-202-555-0123')
  db.items.push(a)
  assert.deepEqual(m.links(db.items, a), [phone])
  assert.deepEqual(m.links(db.items, phone), [a])
  a.data.bound_contact = '5550123'
  assert.equal(m.links(db.items, phone).length, 0)
  assert.ok(!hasDeadline(m.item('phone')))
})
test('Product fields are conditional and currency accounts never enter the partial archive', async () => {
  const r = first(
    '银行：示例银行\n银行卡：00001\n借记卡：11122\n港币账户：00001234\n人民币账户：00001122\n有效期：09/34 序号：07',
  )
  assert.equal(r.data.accountNo, '00001')
  assert.equal(r.data.number, '11122')
  assert.equal(r.data.serial, '07')
  assert.deepEqual(
    r.accounts.map((x) => x.currency),
    ['HKD', 'CNY'],
  )
  const db = m.empty()
  db.items.push(r)
  const subset = m.subset(db, { grants: { [r.key]: ['bank', 'number', 'accountNo', 'accounts'] } })
  assert.ok(!JSON.stringify(subset).includes('00001'))
  const pack = await exportPackage(db, 'Sample-Only-Test')
  assert.deepEqual((await restore(pack, 'Sample-Only-Test')).db.items[0].accounts, r.accounts)
  r.data.product = '借记卡'
  assert.ok(!primaryFields(r).has('funding'))
  r.data.product = 'U卡'
  assert.ok(primaryFields(r).has('funding'))
})
test('Add groups on import, keep hidden original on request, rename and remove without changing platform', async () => {
  const rows = parse('平台：示例\n账号：sample\n密码：fixture')
  rows[0].row.group = 'Test'
  rows[0].preserve = true
  const db = await batch(rows)
  const [r] = db.items
  assert.equal(r.custom_fields.at(-1).kind, 'hidden')
  assert.deepEqual(db.tabs, ['Test'])
  m.renameGroup(db, 'Test', 'New')
  assert.equal(m.groupOf(r, db.tabs), 'New')
  m.renameGroup(db, 'New', '')
  assert.equal(r.group, '')
  assert.equal(r.data.platform, '示例')
})
test('VPS operations text stays together and device credentials are not ordinary text', () => {
  const rows = parse('VPS 服务器\n日期：2026-12-22\n\n主机防火墙：已配置\n端口：2222\nSSH 登录')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].row.category, 'vps')
  assert.equal(rows[0].row.data.port, '2222')
  assert.ok(m.secret('vps', 'panelPath'))
  const device = first('门锁：测试门\n管理员密码：fake\n密码：sample')
  assert.equal(device.data.usage, '设备 / 门锁')
  assert.ok(m.secret('account', 'adminCode'))
})
test('All primary fields exist in their respective forms', () => {
  for (const kind of Object.keys(m.labels)) {
    const keys = m.schema(kind).map((x) => x.key)
    assert.equal(keys.length, new Set(keys).size)
    for (const k of primaryFields(m.item(kind))) assert.ok(keys.includes(k), kind + ' ' + k)
  }
})

test('Title without colon and blank line stays with the following card, due-day fallback survives a missed lead time', () => {
  const rows = parse('• Fiction A\n\n卡号：000001\n持卡人：Test\n• Fiction B\n\n卡号：000002')
  assert.deepEqual(
    rows.map((c) => c.row.title),
    ['Fiction A', 'Fiction B'],
  )
  const r = { event_date: '2030-01-31', advance_days: 7, time: '09:30' }
  assert.equal(m.notificationTime(r, +new Date('2030-01-10')), +new Date('2030-01-24T09:30'))
  assert.equal(m.notificationTime(r, +new Date('2030-01-30')), +new Date('2030-01-31T09:30'))
})

test('An older vault alias newly claimed by the built-in parser never blocks opening the vault or overrides ICCID', async () => {
  const db = m.empty()
  db.preferences = defaults()
  db.preferences.aliases = [{ kind: 'account', key: 'username', label: 'ICCID' }]
  const s = load('offline/storage')
  const session = await s.create('Fixture-only!9')
  const next = (await s.unlock(await s.seal(session, db), session.raw)).db
  const row = reviewText('ICCID：00001234', 'auto', next.preferences, 0)[0].row
  assert.equal(row.category, 'phone')
  assert.equal(row.data.iccid, '00001234')
})
