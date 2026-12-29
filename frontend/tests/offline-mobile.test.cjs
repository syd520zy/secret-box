const test = require('node:test')
const assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const m = load('offline/model')
const { packView, unpackView } = load('offline/resume')
const { scanFields, fillScan } = load('offline/scan-fields')
const { prepareBatch, reviewText, included } = load('offline/review')
const { defaults } = load('offline/preferences')
test('suspended editor state is encrypted and bound to the authenticated snapshot', async () => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const state = {
    page: '编辑',
    draft: { title: 'example-only', data: { password: 'sensitive-fixture' } },
    pending: [['x', 'bytes']],
    scroll: 120,
  }
  const sealed = await packView(key, 'version', state)
  assert(!JSON.stringify(sealed).includes('sensitive-fixture'))
  assert.deepEqual(await unpackView(key, 'version', sealed), state)
  assert.equal(await unpackView(key, 'other', sealed), undefined)
  const other = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  await assert.rejects(unpackView(other, 'version', sealed))
})
function grouped() {
  const db = m.empty()
  for (const name of ['甲', '乙', '丙']) m.renameGroup(db, '', name)
  for (const group of ['甲', '甲', '乙', '', '丙']) db.items.push({ ...m.item('account'), group })
  db.items.push({ ...m.item('phone'), group: '甲' })
  return db
}
test('multi-select uses union, empty shows default, renaming and capacity are category scoped', () => {
  const db = grouped()
  const count = (chosen) => db.items.slice(0, 5).filter((r) => m.matchesGroups(r, db.tabs, chosen)).length
  assert.equal(count([]), 5)
  assert.equal(count(['甲', '乙']), 3)
  assert.equal(count(['乙']), 1)
  m.renameGroup(db, '甲', '新组')
  assert.equal(count(['新组']), 2)
  assert.equal(db.items.at(-1).group, '甲')
  while (db.tabs.length < 8) m.ensureGroup(db, 'account', '新增' + db.tabs.length)
  assert.throws(() => m.moveGroup(db, 'account', [db.items[0].key], '超出'), /8 个/)
  assert.throws(() => m.renameGroup(db, '', '默认分组'))
  m.moveGroup(db, 'account', [db.items[1].key], '')
  assert.equal(db.items[1].group, '')
  m.removeGroup(db, 'account', '乙', { action: 'move', target: '', selected: [] })
  assert.equal(m.ensureGroup(db, 'account', '可用'), '可用')
})
test('all group removal plans preserve other categories and never purge records', () => {
  for (const action of ['move', 'split', 'trash']) {
    const db = grouped()
    db.items[1].archived_at = '2026-01-01'
    const plan = { action, target: '乙', selected: [db.items[0].key] }
    m.removeGroup(db, 'account', '甲', plan)
    assert.equal(db.items.length, 6)
    assert.deepEqual(db.tabs, ['乙', '丙'])
    assert.equal(db.items.at(-1).group, '甲')
    assert.equal(db.items[0].group, action === 'trash' ? '' : '乙')
    assert.equal(db.items[1].group, action === 'move' ? '乙' : '')
    assert.equal(db.items.filter((r) => r.deleted_at).length, action === 'trash' ? 2 : 0)
  }
  const db = grouped()
  const before = structuredClone(db)
  assert.throws(() =>
    m.removeGroup(db, 'account', '甲', { action: 'split', target: '乙', selected: [db.items[4].key] }),
  )
  assert.deepEqual(db, before)
})
test('structured import cannot bypass the group limit', async () => {
  const items = Array.from({ length: 9 }, (_, i) => ({
    分类: '银行卡',
    名称: '虚构',
    字段: {},
    分组: String(i),
  }))
  const db = m.empty(),
    rows = reviewText('安心匣资料 v1\n' + JSON.stringify(items), 'auto', defaults(), 0)
  await assert.rejects(
    prepareBatch(db, rows, included(rows), [], () => {}),
    /8 个/,
  )
  assert.equal(db.items.length, 0)
  assert.deepEqual(m.groupsFor(db, 'card'), [])
})
test('printed documents tolerate OCR spaces, date ranges and conflicts', () => {
  const text =
    '居民 身份 证\n姓名 : 李 明\n性 别 : 男 民族 : 汉\n出 生日 期 : 1990 年 01 月 01 日\n有 效 期 限 : 2020.01.01-2030.01.01'
  const result = scanFields(text, 'auto')
  assert.equal(result.kind, 'document')
  assert.equal(result.values.birth_date, '1990-01-01')
  assert.equal(result.values.valid_from, '2020-01-01')
  assert.equal(result.values.expiry_date, '2030-01-01')
  const target = m.item('document')
  target.data.holder_name = '原值'
  target.title = '旧名称'
  const { conflicts } = fillScan(target, result)
  assert.equal(target.data.holder_name, '原值')
  assert.equal(target.title, '旧名称')
  assert.equal(conflicts[0].value, '李明')
  assert.equal(target.data.sex, '男')
  assert.equal(scanFields('居民身份证\n有效期限：2016.05.03-长期', 'auto').values.expiry_date, undefined)
  assert.throws(() => scanFields('助记词：example', 'auto'), /手动/)
})
test('passport, permits, licenses, cards, policies and contract scans use local schemas', () => {
  const cases = [
    ['护照\n护照号码:E00000000', 'document', 'document_number', 'E00000000'],
    ['往来港澳通行证\n姓名张三\n证件号码 C12345678', 'document', 'document_number', 'C12345678'],
    ['中华人民共和国机动车行驶证\n号牌号码 测A12345', 'document', 'vehicle_plate', '测A12345'],
    ['驾驶证\n准驾车型 C1', 'document', 'vehicle_type', 'C1'],
    ['营业执照\n统一社会信用代码：TEST000000000001', 'document', 'document_number', 'TEST000000000001'],
    ['中国建设银行\n4111 1111 1111 1111\nVALID THRU 08/30', 'card', 'number', '4111111111111111'],
    ['保险单\n保单号：AX007\n被保险人：王五\n保费：1,200元', 'insurance', 'premium', '1200'],
    ['租赁合同\n甲方：测试公司\n合同期限：2025-10-01至2026-09-30', 'contract', 'end_date', '2026-09-30'],
  ]
  for (const [input, kind, key, value] of cases) {
    const r = scanFields(input, 'auto')
    assert.equal(r.kind, kind)
    assert.equal(r.values[key], value)
  }
})

test('data lock spans records and short background trips, independent of the app lock', () => {
  const { authorization } = load('offline/authorization')
  let time = 0
  const data = authorization(() => time, () => time)
  assert.equal(data.remaining(), 0)
  data.verified()
  time = 100000
  data.cancel()
  assert.equal(data.remaining(), 200000)
  time = 299999
  assert.equal(data.remaining(), 1)
  time = 300000
  assert.equal(data.recent(), false)
  time = 299999
  assert.equal(data.recent(), false)
  data.verified()
  data.reset()
  assert.equal(data.remaining(), 0)
})

test('wallet and exchange share a tile and groups without changing either record schema', async () => {
  const p = load('offline/preferences')
  const storage = load('offline/storage')
  const old = m.empty()
  old.preferences = { ...p.defaults(), order: ['wallet', ...p.defaults().order], hidden: ['exchange'] }
  old.groups = { 'group:wallet': ['cold', 'Family'], 'group:exchange': ['family', 'active'] }
  const wallet = { ...m.item('wallet'), title: 'Vault', group: 'Family', data: { seed: 'sample-only' } }
  const account = { ...m.item('exchange'), title: 'Market', group: 'active', data: { uid: 'DEMO' } }
  old.items.push(wallet, account)
  const pass = 'only-synthetic-fixture'
  const db = (await storage.restore(await storage.exportPackage(old, pass), pass)).db
  assert.equal(db.preferences.order.filter((k) => k === 'exchange').length, 1)
  assert.ok(!db.preferences.order.includes('wallet') && !db.preferences.hidden.includes('exchange'))
  assert.deepEqual(db.items.map((r) => p.tileFor(r, db.preferences)), ['exchange', 'exchange'])
  assert.deepEqual(m.groupsFor(db, 'wallet'), ['family', 'active', 'cold'])
  assert.equal(db.items[0].group, 'family')
  assert.equal(db.items[0].category, 'wallet')
  assert.equal(db.items[0].data.seed, wallet.data.seed)
  assert(m.secret('wallet', 'seed'))
  assert(m.search(db.items[0], '钱包'))
  assert(!m.search(db.items[0], wallet.data.seed))
  assert(m.search(db.items[1], '交易所'))
  m.moveGroup(db, 'exchange', [wallet.key, account.key], '组合')
  m.renameGroup(db, '组合', '共用', 'exchange')
  assert.deepEqual(db.items.map((r) => r.group), ['共用', '共用'])
  m.removeGroup(db, 'exchange', '共用', {action:'move',target:'',selected:[]})
  assert.deepEqual(db.items.map((r) => r.group), ['', ''])
  assert.deepEqual(db.items.map((r) => r.category), ['wallet', 'exchange'])
})
test('card search includes product, form, region and status without exposing CVV', () => {
  const card = m.item('card')
  card.data = { product: '借记卡', form: '实体卡', region: '中国香港', status: '已停用', cvv: '837' }
  for (const term of ['借记卡', '实体卡', '香港', '已停用']) assert(m.search(card, term))
  assert(!m.search(card, '837'))
})

test('payment codes cannot be used as app logins and account notes stay protected', () => {
  const login = load('offline/logins')
  const { primaryFields } = load('offline/form')
  const db = m.empty()
  const pin = m.item('account')
  pin.data = { usage: '银行支付密码', platform: '示例', password: 'demo-pin' }
  db.items.push(pin)
  assert.equal(m.displayField('account', { key: 'password' }, pin.data), '支付密码')
  assert.equal(m.secret('account', 'password'), true)
  assert.equal(m.secret('account', 'notes'), true)
  assert.equal(primaryFields(pin).has('username'), false)
  assert.equal(login.securityReport(db).total, 0)
  login.setPermission(pin, 'password', true)
  assert.deepEqual(login.availableFields(pin), [])
  const target = m.item('account')
  assert.throws(() => login.copyLogin(target, pin, ['password']))
  pin.quickFill = ['password']
  assert.throws(() => login.validateCredentials(db))
  login.commitLogin(undefined, pin)
  assert.equal(pin.quickFill, undefined)
  login.validateCredentials(db)
})
