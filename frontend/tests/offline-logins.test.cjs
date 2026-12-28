const test = require('node:test')
const assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const m = load('offline/model')
const l = load('offline/logins')
const storage = load('offline/storage')
const { prepareBatch } = load('offline/review')
const row = (title, category = 'account', data = {}) => ({ ...m.item(category), title, data })
function setup() {
  const source = row('Source', 'account', { username: 'synthetic-user', password: 'old-fiction-Secret!02' })
  const target = row('Target')
  for (const k of l.fields) l.setPermission(source, k, true)
  l.copyLogin(target, source, l.fields)
  const db = { ...m.empty(), items: [source, target] }
  return { db, source, target }
}
test('Groups are independent for all built-ins and templates, including implicit legacy platforms', () => {
  const db = m.empty()
  db.tabs = ['Example']
  const implicit = row('implicit', 'account', { platform: 'example' })
  const ungrouped = { ...implicit, key: crypto.randomUUID(), group: '' }
  db.items.push(implicit, ungrouped)
  for (const id of [...Object.keys(m.labels), 'tpl-one', 'tpl-two']) {
    const a = row('a', id.startsWith('tpl-') ? 'note' : id)
    if (id.startsWith('tpl-')) a.templateId = id
    const b = { ...a, key: crypto.randomUUID() }
    db.items.push(a, b)
    m.moveGroup(db, id, [a.key, b.key], ' Work ')
    assert.equal(a.group, 'Work')
    assert.throws(() => m.renameGroup(db, '', 'work', id))
    assert.ok(m.groupsFor(db, id).includes('Work'))
    assert.equal(m.moveGroup(db, id, [b.key], 'WORK'), 'Work')
  }
  m.renameGroup(db, 'Example', 'Home')
  assert.equal(implicit.group, 'Home')
  assert.equal(ungrouped.group, '')
  m.renameGroup(db, 'Work', '', 'card')
  assert.deepEqual(m.groupsFor(db, 'card'), [])
  assert.deepEqual(m.groupsFor(db, 'tpl-one'), ['Work'])
  assert.equal(db.items.find((x) => x.category === 'card').group, '')
  assert.throws(() => m.moveGroup(db, 'phone', [implicit.key], 'bad'))
  assert.deepEqual(m.groupsFor(db, 'phone'), ['Work'])
  m.validateGroups(db)
  assert.throws(() => m.validateGroups({ ...db, groups: { 'group:card': [3] } }))
})
test('Import group assignment preserves old store on failed batch and normalizes names within each category', async () => {
  const db = m.empty()
  const inputs = ['phone', 'phone', 'card'].map((kind, i) => ({
    row: { ...row('Entry', kind), group: i ? 'work' : 'Work' },
    photos: [],
  }))
  const add = () => prepareBatch(db, inputs, [0, 1, 2], [], () => {})
  const result = await add()
  assert.deepEqual(m.groupsFor(result, 'card'), ['work'])
  assert.deepEqual(m.groupsFor(result, 'phone'), ['Work'])
  inputs[2].row.group = 'x'.repeat(41)
  await assert.rejects(add)
  assert.equal(db.groups, undefined)
})
test('Generator handles valid boundaries and selected pools, excludes confusables, rejects invalid settings', () => {
  for (const n of [8, 20, 128]) {
    const p = l.randomPassword(n, ['digits', 'upper', 'lower', 'symbols'], true)
    assert.equal(p.length, n)
    for (const re of [/\d/, /[A-Z]/, /[a-z]/, /[^a-z0-9]/i]) assert.match(p, re)
    assert.doesNotMatch(p, /[0OoIl1]/)
  }
  assert.match(l.randomPassword(20, ['digits'], false), /^\d{20}$/)
  for (const n of [7, 129, 12.1]) assert.throws(() => l.randomPassword(n, ['digits'], false))
  assert.throws(() => l.randomPassword(20, [], false))
})

test('New, legacy and imported records do not grant fill permissions by default', async () => {
  const { source, target } = setup()
  assert.deepEqual(l.availableFields(target), [])
  assert.deepEqual(l.availableFields(row('Legacy', 'account', { password: 'fake' })), [])
  const result = await prepareBatch(m.empty(), [{ row: source, photos: [] }], [0], [], () => {})
  assert.deepEqual(l.availableFields(result.items[0]), [])
  assert.throws(() => l.copyLogin(source, target, ['password']))
  l.setPermission(target, 'password', true)
  l.setPermission(target, 'username', false)
  assert.deepEqual(l.availableFields(target), ['password'])
  l.setPermission(target, 'password', false)
  assert.equal(target.quickFill, undefined)
})
test('Only granted fields can be copied, failed requests never partially overwrite a draft', () => {
  const { source } = setup()
  const target = row('Target', 'account', { username: 'keep', password: 'local' })
  l.setPermission(source, 'password', false)
  assert.deepEqual(l.availableFields(source), ['username'])
  assert.throws(() => l.copyLogin(target, source, l.fields))
  assert.deepEqual(target.data, { username: 'keep', password: 'local' })
  l.copyLogin(target, source, ['username'])
  assert.deepEqual(target.data, { username: source.data.username, password: 'local' })
  l.setPermission(source, 'username', false)
  l.setPermission(source, 'password', true)
  assert.deepEqual(l.availableFields(source), ['password'])
  target.data.username = 'different'
  l.copyLogin(target, source, ['password'])
  assert.deepEqual(target.data, { username: 'different', password: source.data.password })
  assert.throws(() => l.copyLogin(target, source, []))
  assert.throws(() => l.copyLogin(source, source, ['password']))
  assert.throws(() => l.copyLogin(target, source, ['two_factor']))
  assert.equal(target.quickFill, undefined)
})
test('Both fields are independently editable and source changes, revocation and deletion leave copies untouched', () => {
  const { db, source, target } = setup()
  const initial = structuredClone(source.data)
  assert.deepEqual(target.data, initial)
  assert.ok(!JSON.stringify(target).includes(source.key))
  source.data.username = 'changed'
  source.pendingPassword = 'synthetic-next'
  const changed = structuredClone(source)
  l.finishPassword(changed, true)
  l.commitLogin(source, changed)
  assert.equal(changed.data.changed_at, m.today())
  l.setPermission(changed, 'username', false)
  db.items = [target]
  l.validateCredentials(db)
  assert.deepEqual(target.data, initial)
  target.data.username = 'independent'
  assert.equal(source.data.username, 'changed')
})
test('Only eligible non-empty fields are allowed, and removing credentials or archiving revokes permissions', () => {
  const { source, target } = setup()
  for (const patch of [
    { category: 'card' },
    { deleted_at: 'date' },
    { archived_at: 'date' },
    { data: { ...source.data, usage: '设备 / 门锁' } },
  ]) {
    const invalid = { ...source, ...patch }
    assert.deepEqual(l.availableFields(invalid), [])
    assert.throws(() => l.copyLogin(target, invalid, ['username']))
  }
  const edited = structuredClone(source)
  edited.data.password = ''
  l.commitLogin(source, edited)
  assert.deepEqual(edited.quickFill, ['username'])
  edited.archived_at = 'date'
  l.commitLogin(source, edited)
  assert.equal(edited.quickFill, undefined)
  for (const invalid of ['username', ['password', 'password'], ['two_factor']])
    assert.throws(() => l.validateCredentials({ items: [{ ...source, quickFill: invalid }] }))
})
test('Only the current saved password can be copied, a pending password cannot be overwritten', () => {
  const { source, target } = setup()
  source.pendingPassword = 'pending-secret'
  const next = row('Next')
  l.copyLogin(next, source, ['password'])
  assert.equal(next.data.password, source.data.password)
  target.pendingPassword = 'another'
  assert.throws(() => l.copyLogin(target, source, ['password']))
  l.copyLogin(target, source, ['username'])
  const edited = structuredClone(target)
  edited.data.password = 'changed'
  assert.throws(() => l.commitLogin(target, edited))
  assert.equal(target.pendingPassword, 'another')
})
test('Staged passwords, permissions and groups survive lock and full backup, partial export contains none of them', async () => {
  const { db, source, target } = setup()
  target.pendingPassword = 'synthetic-pending-2026'
  const card = row('Bank', 'card', { bank: 'Fixture' })
  db.items.push(card)
  m.moveGroup(db, 'card', [card.key], 'private-group')
  const pw = 'local-fixture-only-2026'
  const session = await storage.create(pw)
  const snap = await storage.seal(session, db)
  const local = (await storage.unlock(snap, session.raw)).db
  const complete = await storage.exportPackage(db, pw)
  const restored = (await storage.restore(complete, pw)).db
  for (const [i, data] of [local, restored].entries()) {
    const owner = data.items.find((r) => r.key === source.key)
    const active = data.items.find((r) => r.key === target.key)
    assert.deepEqual(l.availableFields(owner), l.fields)
    assert.deepEqual(l.availableFields(active), [])
    assert.equal(active.pendingPassword, target.pendingPassword)
    assert.equal(active.data.password, source.data.password)
    assert.deepEqual(m.groupsFor(data, 'card'), ['private-group'])
    assert.equal(l.securityReport(data).pending.length, 1)
    const before = structuredClone(active)
    l.finishPassword(active, !!i)
    l.commitLogin(before, active)
    assert.equal(active.pendingPassword, undefined)
    assert.equal(active.data.password, i ? target.pendingPassword : source.data.password)
    assert.equal(owner.data.password, source.data.password)
    assert.equal(l.securityReport(data).duplicate.length, i ? 0 : 2)
  }
  const part = await storage.exportPackage(db, pw, {
    grants: { [card.key]: ['bank'], [target.key]: ['password'] },
  })
  const partial = (await storage.restore(part, pw)).db
  assert.equal(partial.items.length, 1)
  assert.deepEqual(partial.items[0].data, { bank: 'Fixture' })
  for (const key of [
    'private-group',
    source.data.username,
    source.data.password,
    target.pendingPassword,
    'quickFill',
  ])
    assert.ok(!JSON.stringify(partial).includes(key))
})
test('Local report respects legacy change dates, pending changes and edits, exposing no password values', () => {
  const { db, source } = setup()
  source.data.changed_at = '2020-01-01'
  db.items.push(
    row('Legacy', 'exchange', { password: source.data.password }),
    row('Test', 'vps', { password: 'test' }),
  )
  const result = l.securityReport(db, Date.parse('2026-01-01'))
  assert.deepEqual(
    [
      result.total,
      result.independent,
      result.duplicate.length,
      result.unknown.length,
      result.old.length,
      result.weak.length,
    ],
    [4, 1, 3, 3, 1, 1],
  )
  assert.ok(!JSON.stringify(result).includes(source.data.password))
  const rename = structuredClone(source)
  rename.title = 'Renamed'
  rename.pendingPassword = 'fixture-next'
  l.commitLogin(source, rename)
  assert.equal(rename.data.changed_at, '2020-01-01')
  const changed = structuredClone(rename)
  l.finishPassword(changed, true)
  l.commitLogin(rename, changed)
  assert.equal(changed.data.changed_at, m.today())
})

test('Quick fill source labels omit redundant group names and keep distinct ones', () => {
  const source = row('Demo Portal')
  assert.equal(l.fillLabel({ ...source, group: 'Demo Portal' }), source.title)
  assert.equal(l.fillLabel({ ...source, group: 'demo portal' }), source.title)
  assert.equal(l.fillLabel({ ...source, group: 'Work' }), 'Demo Portal · Work')
})
