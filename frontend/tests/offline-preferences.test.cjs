const test = require('node:test')
const assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const p = load('offline/preferences')
const m = load('offline/model')
const s = load('offline/storage')
const intake = load('offline/intake')
const rules = [
  { kind: 'account', label: 'Login ID', key: 'username' },
  { kind: 'account', label: 'Passphrase', key: 'password' },
]
function fixture() {
  const prefs = p.defaults()
  prefs.templates.push({
    name: '测试会员',
    id: 'tpl-' + crypto.randomUUID(),
    fields: [
      { label: '优惠码', kind: 'hidden' },
      { label: '到期时间', kind: 'date' },
    ],
  })
  prefs.hidden = ['exchange']
  prefs.aliases = rules
  prefs.order.reverse()
  return p.preferences(prefs)
}
test('Defaults cover every built-in, hidden items remain searchable and invalid settings are rejected', () => {
  const pref = p.defaults()
  assert.deepEqual([...pref.order].sort(), Object.keys(m.labels).filter((k) => k !== 'wallet').sort())
  const row = m.item('wallet')
  row.title = 'Test wallet'
  const config = fixture()
  assert.ok(config.hidden.includes(p.tileFor(row, config)))
  assert.ok(m.search(row, 'wallet'))
  for (const patch of [
    { hidden: pref.order },
    { idleMinutes: 0 },
    { revealSeconds: 9999 },
    { time: '25:59' },
    { advance: -1 },
    { advance: 366 },
    { templates: [{ id: 'card' }] },
  ]) {
    assert.throws(() => p.preferences({ ...pref, ...patch }))
  }
  assert.deepEqual(p.preferences({ ...pref, order: ['phone', 'phone', 'invalid'] }).order.slice(0, 2), [
    'phone',
    'card',
  ])
})
test('Template field copies remain independent and private. Used records fall back to notes without a template', () => {
  const prefs = fixture(),
    t = prefs.templates[0]
  const a = p.newFromTemplate(t),
    b = p.newFromTemplate(t)
  a.custom_fields[0].value = 'private-test-code'
  t.fields[0].kind = 'text'
  assert.equal(a.custom_fields[0].kind, 'hidden')
  assert.equal(b.custom_fields[0].value, '')
  assert.notEqual(a.custom_fields[0].id, b.custom_fields[0].id)
  assert.equal(m.search(a, 'private-test-code'), false)
  assert.deepEqual(m.allowed(a), [])
  assert.equal(p.tileFor(a, prefs), t.id)
  assert.equal(p.tileFor(a, p.defaults()), 'note')
  t.fields.push(t.fields[0])
  assert.throws(() => p.preferences(prefs), /重复/)
})
test('Full backup restores preferences, template records and currency. Selection and old vaults remain independent', async () => {
  const db = m.empty(),
    pass = 'example-only-035'
  db.preferences = fixture()
  const row = p.newFromTemplate(db.preferences.templates[0])
  row.title = 'Test'
  row.custom_fields[0].value = 'private-test-code'
  row.custom_fields[1].value = '2028-01-01'
  const insurance = m.item('insurance')
  insurance.title = 'Plan'
  insurance.data = { currency: 'HKD', premium: '501.99', company: 'Example' }
  db.items.push(row, insurance)
  const restored = (await s.restore(await s.exportPackage(db, pass), pass)).db
  assert.deepEqual(restored.preferences, db.preferences)
  assert.equal(p.tileFor(restored.items[0], restored.preferences), row.templateId)
  assert.equal(restored.items[0].custom_fields[0].kind, 'hidden')
  assert.deepEqual(restored.items[1].data, insurance.data)
  const selection = (
    await s.restore(await s.exportPackage(db, pass, { grants: { [insurance.key]: ['company'] } }), pass)
  ).db
  assert.equal(selection.preferences, undefined)
  assert.equal(selection.items.length, 1)
  assert.deepEqual(selection.items[0].data, { company: 'Example' })
  const legacy = (await s.restore(await s.exportPackage(m.empty(), pass), pass)).db
  assert.deepEqual(p.preferences(legacy.preferences), p.defaults())
})
test('Aliases work in text, CSV and TSV without changing built-ins, leaking secrets into titles or other vaults', () => {
  const aliases = intake.validateAliases(rules)
  for (const raw of [
    'Login ID: user\nPassphrase: fixture-only',
    'Login ID,Passphrase\nuser,fixture-only',
    'Login ID\tPassphrase\nuser\tfixture-only',
  ]) {
    const [source] = intake.splitText(raw, aliases)
    const { row } = intake.recognize(source, 'auto', aliases)
    assert.equal(row.category, 'account')
    assert.equal(row.data.username, 'user')
    assert.equal(row.data.password, 'fixture-only')
    assert.ok(m.secret('account', 'password'))
    assert.equal(row.title.includes('fixture-only'), false)
    assert.equal(intake.recognize(source, 'account').row.data.password, undefined)
  }
  const [a, b] = intake.splitText('Login ID: a\n\nLogin ID: b', aliases)
  assert.ok(a && b)
  for (const patch of [
    { label: '密码' },
    { label: '助记词' },
    { label: '标题' },
    { label: ' loginID ' },
    { label: 'Z', key: '__proto__' },
    { label: 'Z', kind: 'wallet', key: 'seed' },
  ]) {
    assert.throws(() => intake.validateAliases([...rules, { ...rules[0], ...patch }]))
  }
})
test('Per-item times win and edited defaults do not reschedule existing rows', () => {
  const db = m.empty(),
    pref = { ...p.defaults(), advance: 0, time: '18:45' }
  for (const k of ['phone', 'vps']) {
    const row = m.item(k)
    row.data[k === 'phone' ? 'due' : 'renew'] = '2029-02-01'
    p.applyReminderDefaults(row, pref)
    db.items.push(row)
  }
  pref.advance = 14
  const row = m.item('vps')
  row.data = { advance: '2', time: '06:00', renew: '2030-01-01' }
  db.items.push(p.applyReminderDefaults(row, pref))
  assert.deepEqual(
    m.schedules(db).map((r) => [r.advance_days, r.time]),
    [
      [0, '18:45'],
      [0, '18:45'],
      [2, '06:00'],
    ],
  )
})

test('Currency labels track the entered code without assigning a currency to older amounts', () => {
  for (const kind of ['insurance', 'card', 'vps'])
    assert.equal(m.schema(kind).filter((f) => f.key === 'currency').length, 1)
  const premium = m.schema('insurance').find((f) => f.key === 'premium')
  assert.equal(m.displayField('insurance', premium, {}), '保费（原单位）')
  assert.equal(m.displayField('insurance', premium, { currency: 'USD' }), '保费（USD）')
})
