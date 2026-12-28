const test = require('node:test'),
  assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const m = load('offline/model'),
  s = load('offline/storage'),
  backup = load('src/utils/backup-format')
const fake = 'fixture-sensitive-marker',
  pass = 'sample-backup-88'
test('Private notes mask the body and additional notes and exclude them from search and selection', () => {
  const row = m.item('note')
  row.data = { content: fake, notes: fake, tags: 'label' }
  for (const key of ['content', 'notes']) assert.equal(m.secret('note', key), true)
  assert.equal(m.search(row, fake), false)
  assert.deepEqual(m.allowed(row), [])
})
test('offline calendar export uses UTC seconds and permits only a date in the description', () => {
  const start = Date.parse('2026-12-28T07:54:00Z')
  const text = new TextDecoder().decode(m.calendarFile(start, '2026-12-28', start + 807))
  assert.ok(
    text.includes('DTSTAMP:20261228T075400Z\r\nDTSTART:20261228T075400Z\r\nDTEND:20261228T080900Z\r\n'),
  )
  assert.ok(text.includes('SUMMARY:安心匣待办\r\nDESCRIPTION:请解锁查看事项，截止 2026-12-28\r\n'))
  assert.throws(() => m.calendarFile(start, '2026-12-28\r\nSUMMARY:private'))
})
test('Legacy contact metadata stays in the personal archive, never in a new selection', async () => {
  const db = m.empty(),
    row = m.item('card')
  row.title = 'Old account'
  row.data.bank = 'Bank'
  db.items.push(row)
  db.contacts = [
    { name: 'Legacy', email: 'test@example.invalid', id: 'legacy-contact', grants: { [row.key]: ['bank'] } },
  ]
  const personal = await s.exportPackage(db, pass)
  const restored = await s.restore(personal, pass)
  assert.deepEqual(restored.db.contacts, db.contacts)
  const chosen = await s.exportPackage(restored.db, pass, { grants: { [row.key]: ['bank'] } })
  assert.equal((await s.restore(chosen, pass)).db.contacts, undefined)
  const swapped = Buffer.concat([
    Buffer.from('ANX-LOCAL-1\nselection\n'),
    personal.slice('ANX-LOCAL-1\npersonal\n'.length),
  ])
  await assert.rejects(() => s.restore(swapped, pass), /标记/)
})
test('Earlier encrypted delivery archives still open read-only', async () => {
  const recipient = crypto.randomUUID()
  const payload = await backup.packBackup(
    {
      format: 'anxinxia',
      version: 2,
      offline: 1,
      scope: 'delivery',
      recipient,
      items: [],
      reminders: [],
      folders: [],
      exported_at: new Date().toISOString(),
    },
    () => {},
    pass,
    true,
  )
  const bytes = Buffer.concat([Buffer.from('ANX-LOCAL-1\ndelivery/' + recipient + '\n'), payload])
  assert.equal((await s.restore(bytes, pass)).scope, 'delivery')
})
test('Wallet re-entry is exact and never includes the marker in an error', () => {
  assert.throws(
    () => m.verifySeed(fake, fake + ' '),
    (e) => !e.message.includes(fake),
  )
  assert.throws(() => m.verifySeed('  ', '  '))
  m.verifySeed(fake, fake)
  m.verifySeed(fake, '', fake)
})
test('Local wallet: display policy, no secret search, reauthentication and locked snapshot', async () => {
  const row = m.item('wallet'),
    db = m.empty()
  row.title = 'fixture'
  row.data.seed = fake
  db.items.push(row)
  assert.equal(m.secret('wallet', 'seed'), true)
  assert.equal(m.search(row, fake), false)
  const created = await s.create(pass),
    snap = await s.seal(created, db)
  assert.equal(JSON.stringify(snap).includes(fake), false)
  await assert.rejects(() => s.authenticate(snap, 'different'))
  const raw = await s.authenticate(snap, pass)
  assert.equal((await s.unlock(snap, raw)).db.items[0].data.seed, fake)
  snap.body.iv = snap.body.iv.slice(1)
  await assert.rejects(() => s.unlock(snap, raw))
})
test('Local backup preserves private key bytes and wallet, rejects damaged, online and wrong password', async () => {
  const db = m.empty(),
    r = m.item('wallet'),
    host = m.item('vps'),
    bytes = Uint8Array.of(0, 1, 50, 255)
  r.title = 'wallet'
  r.data.seed = fake
  host.title = 'host'
  const entry = 'files/fixture.gcm'
  db.files[entry] = load('src/utils/vault-crypto').encode64(bytes)
  host.files = [
    {
      entry,
      file_name: 'test.key',
      size: 4,
      sha256: await backup.digest(bytes),
      content_type: 'application/octet-stream',
    },
  ]
  db.items = [r, host]
  const packed = await s.exportPackage(db, pass)
  assert.ok(!new TextDecoder().decode(packed).includes(fake))
  const result = await s.restore(packed, pass)
  assert.equal(result.db.items[0].data.seed, fake)
  assert.equal(result.db.files[entry], db.files[entry])
  await assert.rejects(() => backup.unpackBackup(packed, pass))
  await assert.rejects(() => backup.unpackBackup(packed.slice(packed.indexOf(80)), pass))
  await assert.rejects(() => s.restore(packed, 'wrong-password'))
  await assert.rejects(() => s.restore(packed.slice(0, -20), pass))
})
test('Legacy H5 encrypted backup can be opened locally', async () => {
  const db = m.empty(),
    r = m.item('note')
  r.title = 'Web'
  db.items = [r]
  const packed = await backup.packBackup(
    { ...db, version: 2, format: 'anxinxia', exported_at: new Date().toISOString() },
    () => {},
    pass,
  )
  assert.equal((await s.restore(packed, pass)).db.items[0].title, 'Web')
})
test('Delivery is an allowlist, no credentials or transitively linked data even with forged grants', async () => {
  const db = m.empty(),
    c = { id: crypto.randomUUID(), name: 'fixture', email: 'name@example.invalid', grants: {} }
  for (const kind of Object.keys(m.labels)) {
    const r = m.item(kind)
    r.title = kind
    r.data = { bank: 'safe', seed: fake, cvv: fake, password: fake, notes: fake }
    r.custom_fields = [{ kind: 'hidden', value: fake }]
    r.files = [{ file_name: fake }]
    r.links = [fake]
    c.grants[r.key] = Object.keys(r.data)
    if (kind === 'contract') r.deleted_at = new Date().toISOString()
    db.items.push(r)
  }
  const out = m.subset(db, c)
  assert.equal(out.items.length, 1)
  assert.equal(JSON.stringify(out).includes(fake), false)
  const bytes = await s.exportPackage(db, pass, c)
  const opened = await s.restore(bytes, pass)
  assert.equal(opened.recipient, undefined)
  assert.equal(opened.scope, 'selection')
  assert.deepEqual(opened.db.items[0].data, { bank: 'safe' })
  assert.equal(opened.db.contacts, undefined)
  assert.equal(JSON.stringify(opened).includes(c.email), false)
  bytes[13] ^= 1
  await assert.rejects(() => s.restore(bytes, pass))
})
test('Reverse links, real completion date, advance window and fixed monthly clamping', () => {
  const db = m.empty(),
    r = m.item('phone'),
    other = m.item('vps')
  r.data = { activated: '2025-01-01', days: '90', advance: '7' }
  other.links.push(r.key)
  db.items = [r, other]
  assert.deepEqual(m.links(db.items, r), [other])
  const [first] = m.schedules(db)
  assert.equal(first.event_date, '2025-04-01')
  assert.equal(m.plus(first.event_date, -first.advance_days), '2025-03-25')
  m.complete(db, first, '2025-03-25')
  assert.equal(m.deadline(r), '2025-06-23')
  assert.deepEqual(r.history, ['2025-03-25'])
  r.archived_at = '2025-03-25'
  assert.equal(m.schedules(db).length, 0)
  db.reminders = [{ key: 'a', event_date: '2025-01-31', repeat_rule: 'monthly' }]
  m.complete(db, db.reminders[0], '2025-01-31')
  assert.equal(db.reminders[0].event_date, '2025-02-28')
})
test('Numeric phone fields from mobile controls round-trip through AXB as text', async () => {
  const db = m.empty(),
    r = m.item('phone')
  r.title = 'SIM'
  r.data = { activated: '2025-01-01', days: 90, advance: 0 }
  db.items.push(r)
  const result = await s.restore(await s.exportPackage(db, pass), pass)
  assert.equal(result.db.items[0].data.days, '90')
  assert.equal(m.schedules(result.db)[0].advance_days, 0)
})

test('New vaults start neutral, existing user tabs survive backup and card filters only show their own options', async () => {
  const db = m.empty()
  assert.deepEqual(db.tabs, [])
  db.tabs = ['Personal', 'Work']
  assert.deepEqual((await s.restore(await s.exportPackage(db, pass), pass)).db.tabs, db.tabs)
  assert.deepEqual(m.filterOptions('card'), m.schema('card').find((f) => f.key === 'status').options)
  assert.ok(m.filterOptions('account').includes('网站'))
})
test('Phone and VPS reminders accept configurable lead days and local time, including same-day', () => {
  for (const kind of ['phone', 'vps']) {
    const row = m.item(kind),
      db = m.empty()
    db.items.push(row)
    row.data[kind === 'phone' ? 'due' : 'renew'] = '2030-01-01'
    assert.equal(m.schedules(db)[0].advance_days, 7)
    for (const key of ['advance', 'time']) assert.ok(m.schema(kind).find((f) => f.key === key))
    row.data.advance = '0'
    row.data.time = '18:30'
    assert.equal(m.schedules(db)[0].advance_days, 0)
    assert.equal(m.schedules(db)[0].time, '18:30')
    for (const day of ['-1', 'bad', '1.5', '366']) {
      row.data.advance = day
      assert.throws(() => m.deadline(row), /提前天数/)
    }
  }
})
