const test = require('node:test')
const assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const { reviewText, prepareBatch, included } = load('offline/review')
const { empty } = load('offline/model')
const { defaults } = load('offline/preferences')
const parse = (raw) => reviewText(raw, 'auto', defaults(), 1)
const read = (rows) => parse('\uFEFF安心匣资料 v1\r\n' + JSON.stringify(rows))
const save = (rows) => prepareBatch(empty(), rows, included(rows), [], () => {})
const account = {
  分类: '账号密码',
  名称: '示例',
  分组: '常用',
  字段: { 账号: '001', 密码: '  /$a\\!：「#」[附图 1] ' },
}
test('structured TXT preserves literal credentials, scoped groups, hidden details and currency accounts', async () => {
  const rows = read([
    account,
    { ...account, 分组: '常用' },
    {
      分类: '银行卡',
      名称: '样例',
      分组: '常用',
      字段: { 卡号: '003' },
      补充: [{ 名称: '注', 内容: 'a\nb' }],
      币种账户: [{ 币种: 'USD', 号码: '001', 名称: '示例', 清算代码: '002' }],
      待核对: true,
    },
  ])
  assert.equal(rows[2].warnings.length, 1)
  const db = await save(rows)
  assert.deepEqual(db.tabs, ['常用'])
  assert.deepEqual(db.groups, { 'group:card': ['常用'] })
  assert.notEqual(db.items[0].key, db.items[1].key)
  assert.equal(db.items[0].data.password, account.字段.密码)
  assert.equal(db.items[0].data.username, '001')
  assert.equal(db.items[0].files.length, 0)
  assert.equal(db.items[2].custom_fields[0].kind, 'hidden')
  assert.equal(db.items[2].custom_fields[0].value, 'a\nb')
  assert.equal(db.items[2].accounts[0].routing, '002')
})
test('structured TXT rejects malformed or unsafe input without echoing contents', () => {
  for (const invalid of [
    { quickFill: ['password'] },
    { key: 'bad' },
    { 字段: { 未知: 'sensitive' } },
    { 字段: { 账号: 1 } },
    { 字段: { 状态: 'bad' } },
    { 币种账户: [] },
    { 分类: '__proto__' },
    { 分组: 'a'.repeat(41) },
    { 补充: [null] },
  ])
    assert.throws(
      () => read([account, { ...account, ...invalid }]),
      /^Error: 第 2 条资料格式有误，请核对分类、名称、分组及字段$/,
    )
  assert.throws(() => parse('安心匣资料 v1\nsensitive'), /格式有误/)
  assert.throws(() => read(Array(201).fill(account)), /200/)
  assert.equal(read(Array(200).fill(account)).length, 200)
  assert.throws(() => read([{ ...account, 名称: 's'.repeat(100000) }]), /10 万字/)
})
test('wallet verification cannot be supplied by a file', async () => {
  const rows = read([{ 分类: '钱包', 名称: '示例', 字段: { '助记词（按原顺序输入）': 'fake phrase' } }])
  await assert.rejects(save(rows), /两次输入/)
  rows[0].repeat = 'fake phrase'
  assert.equal((await save(rows)).items.length, 1)
})
