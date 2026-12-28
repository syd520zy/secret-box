const test = require('node:test')
const assert = require('node:assert/strict')
const load = require('../offline/drill.cjs')
const { reviewText, included, prepareBatch, ReviewFailure } = load('offline/review')
const { defaults } = load('offline/preferences')
const { empty } = load('offline/model')
const review = (s, n = 0) => reviewText(s, 'auto', defaults(), n)
const batch = (db, rows, images = []) => prepareBatch(db, rows, included(rows), images, () => {})
const apps =
  ' 常用 APP 信息：\n工具甲：tester/pass#12/a=b\n工具乙: example@test.invalid / sample-02\n工具丙：single-v_03'
test('Multiple app entries use the section heading, first slash only and explicit single-value warning', () => {
  const rows = review(apps)
  assert.equal(rows.length, 3)
  const [a, b, c] = rows
  assert.deepEqual(
    rows.map((r) => r.row.category),
    ['account', 'account', 'account'],
  )
  assert.equal(a.row.data.platform, '工具甲')
  assert.equal(a.row.data.username, 'tester')
  assert.equal(a.row.data.password, 'pass#12/a=b')
  assert.equal(a.row.data.channel, 'APP')
  assert.equal(b.row.data.username, 'example@test.invalid')
  assert.equal(b.row.data.password, 'sample-02')
  assert.equal(c.row.data.password, 'single-v_03')
  assert.ok(c.warnings.length)
  assert.ok(!rows.some((c) => c.row.title.includes(c.row.data.password)))
})
test('Address headings, explicit values, subfields and full US lines are recognized separately', () => {
  const rows = review(
    '📍美国住址：\n街道地址：1 Fixture Ln\n城市：Example\n州：WA\n邮编：00123\n📍台湾地址：\n街道：示例路\n城市：示例市\n区：示例区\n州/省代码：ZZ\n📍奥地利（Austria）地址：\n完整地址：Test Road 3, 0000 Example, Austria\n---\n完整地址：123 Test St, Sample, CA 90210, USA\n---\n美国地址：\n国家：加拿大\n街道：示例街',
  )
  assert.equal(rows.length, 5)
  assert.deepEqual(
    rows.map((c) => c.row.data.region),
    ['美国', '中国台湾', '奥地利', '美国', '加拿大'],
  )
  assert.equal(rows[0].row.data.zip, '00123')
  assert.equal(rows[1].row.data.stateCode, 'ZZ')
  assert.equal(rows[1].row.data.district, '示例区')
  assert.equal(rows[3].row.data.street, '123 Test St')
  assert.equal(rows[3].row.data.state, 'CA')
  assert.equal(rows[3].row.data.city, 'Sample')
  assert.equal(rows[3].row.data.zip, '90210')
  assert.ok(rows[4].warnings.length)
  assert.equal(review('街道地址：Example\n邮编：12345')[0].row.data.region, undefined)
})
test('Structured accounts, URLs and other categories retain their own fields', () => {
  const rows = review(
    '平台：例子\n账号：sample\n密码：abc/def\n网址：https://example.invalid/a/b\n---\n手机号：00000000\n激活日期：2026-10-12\n---\n备注：普通文字',
  )
  assert.equal(rows[0].row.data.password, 'abc/def')
  assert.equal(rows[0].row.data.channel, '网站')
  assert.equal(rows[1].row.category, 'phone')
  assert.notEqual(rows[2].row.category, 'account')
})
test('Batch save accepts edits and skips, never writes partial drafts or repeats a confirmed row', async () => {
  const rows = review(apps)
  const db = empty()
  rows[1].row.title = ' '
  await assert.rejects(batch(db, rows), (e) => e instanceof ReviewFailure && e.index === 1)
  assert.equal(db.items.length, 0)
  rows[1].row.title = '修改后的名称'
  rows[1].row.data.username = 'edited'
  rows[2].skipped = true
  assert.deepEqual(included(rows), [0, 1])
  const first = await prepareBatch(db, rows, included(rows, 0), [], () => {})
  assert.equal(first.items.length, 1)
  await assert.rejects(batch(first, rows), /已保存/)
  rows[0] = null
  const next = await batch(first, rows)
  assert.equal(next.items.length, 2)
  assert.equal(next.items[0].title, '修改后的名称')
  assert.equal(next.items[0].data.username, 'edited')
  assert.equal(first.items.length, 1)
})
test('Batch enforces seed confirmation, attachment ownership and lock cancellation', async () => {
  const db = empty()
  const rows = review('助记词：synthetic fixture\n---\n正文：示例 [附图 1]', 1)
  const images = ['data:image/png;base64,iVBORw0KGgo=']
  await assert.rejects(batch(db, rows, images), /助记词/)
  rows[0].repeat = 'synthetic fixture'
  const next = await batch(db, rows, images)
  assert.equal(next.items[0].files.length, 0)
  assert.equal(next.items[1].files.length, 1)
  assert.equal(Object.keys(next.files).length, 1)
  await assert.rejects(
    prepareBatch(db, rows, included(rows), images, () => {
      throw Error('锁定')
    }),
    /锁定/,
  )
  assert.deepEqual(db.files, {})
})
test('One hundred rows can be reviewed together without mixing records', async () => {
  const rows = review(
    '常用APP：\n' + Array.from({ length: 100 }, (_, i) => '示例' + i + '：user' + i + '/fake' + i).join('\n'),
  )
  const next = await batch(empty(), rows)
  assert.equal(next.items.length, 100)
  assert.equal(next.items[99].data.username, 'user99')
  assert.equal(next.items[0].data.password, 'fake0')
})

test('Individual selected application lines work outside their original heading and do not consume dates', () => {
  const [one] = review('示例服务：user1/secret/other')
  assert.equal(one.row.category, 'account')
  assert.equal(one.row.data.username, 'user1')
  assert.equal(one.row.data.password, 'secret/other')
  assert.notEqual(review('时间：2026/01/02')[0].row.category, 'account')
})
