const test = require('node:test')
const assert = require('node:assert/strict')
const { splitText, recognize } = require('../offline/drill.cjs')('offline/intake')
const parse = (text) => splitText(text).map((s) => recognize(s))
test('Standard padded HTML image bytes round-trip through the vault attachment codec', () => {
  const load = require('../offline/drill.cjs')
  const { photoBytes } = load('offline/html-note')
  const { encode64, decode64 } = load('src/utils/vault-crypto')
  const bytes = photoBytes('data:image/png;base64,iVBORw0KGgo+/w==')
  assert.deepEqual([...bytes], [137, 80, 78, 71, 13, 10, 26, 10, 62, 255])
  assert.deepEqual(decode64(encode64(bytes)), bytes)
  assert.throws(() => photoBytes('data:image/png;base64,INVALID!'))
})
test('Honor policy groups associate photos with the preceding policy and retain annual history', () => {
  const sources = splitText(
    '示例甲：\n医疗险：缴费日为5-1\n2024年：示例 保费101 2025年：示例 保费102\n[附图 1]\n重疾险：缴费日为8-1\n2025年：示例 保费99\n示例乙：\n医疗险：缴费日为1-1\n2025年：示例 保费42\n[附图 2]',
  )
  assert.equal(sources.length, 3)
  const rows = sources.map((s) => recognize(s).row)
  assert.deepEqual(
    rows.map((r) => r.data.insured_person),
    ['示例甲', '示例甲', '示例乙'],
  )
  assert.deepEqual(
    rows.map((r) => r.data.premium),
    ['102', '99', '42'],
  )
  assert.equal(rows[0].data.payment_history.split('\n').length, 2)
  assert.equal(rows[0].data.notes, '缴费日为5-1')
  assert.match(sources[0].raw, /附图 1/)
  assert.doesNotMatch(sources[1].raw, /附图/)
  assert.match(sources[2].raw, /附图 2/)
})
test('Heading changes, multi-line VPS and lunar dates match the offline schema', () => {
  const result = parse(
    '模拟卡：\n账号：A\n密码：a:b\n银行卡：0000\n支付密码：fake\n\n手机号码：\n测试号码：\n号码：0001\n激活日期：2026-01-02',
  )
  assert.equal(result[0].row.title, '模拟卡')
  const { secret } = require('../offline/drill.cjs')('offline/model')
  for (const [key, value] of Object.entries({ login: 'A', loginPassword: 'a:b', paymentPin: 'fake' })) {
    assert.equal(result[0].row.data[key], value)
    assert.ok(secret('card', key))
  }
  assert.equal(result[1].row.data.phone, '0001')
  const [vps] = parse('实例名称\nQA\n公网 IP\n192.0.2.1\n端口\n22\n用户\ndemo')
  assert.equal(vps.row.data.port, '22')
  assert.equal(vps.row.title, 'QA')
  const people = parse('生日（农历）：\n甲：正月初八\n乙：二月廿一')
  assert.equal(people.length, 2)
  assert.equal(people[0].row.data.calendar, '农历 正月初八')
  assert.equal(people[0].row.data.date, undefined)
})
test('Offline mixed notes use the actual vault fields and never copy secrets into titles', () => {
  const samples = [
    ['card', '银行：测试行\n卡号：000000\nCVV：123\n账单地址：例子', 'cvv', '123'],
    ['account', '平台: Mail\n账号: mailbox\n密码: Test!#=a:b!!', 'password', 'Test!#=a:b!!'],
    ['phone', '手机号：123\n保号周期：90天\n激活时间：2026年1月1日', 'activated', '2026-01-01'],
    ['exchange', '交易所：测试站\nUID：123\n资金密码：secret', 'fund', 'secret'],
    ['vps', '公网IP：192.0.2.4\nSSH端口：22\n登录密码：secret', 'publicIP', '192.0.2.4'],
    ['wallet', '助记词：not real seed\n网络名称：例子', 'seed', 'not real seed'],
    ['address', '收件人：甲\n邮编：100000', 'zip', '100000'],
    ['insurance', '保单号：demo\n保险公司：甲', 'policy_number', 'demo'],
    ['document', '证件类型：护照\n证件号码：A000000', 'document_number', 'A000000'],
    ['contract', '甲方：甲\n乙方：乙', 'party_a', '甲'],
    ['anniversary', '纪念日：2026-01-02\n人物：甲', 'date', '2026-01-02'],
    ['matter', '事项类型：续签\n办理步骤：demo', 'steps', 'demo'],
    ['note', 'unstructured private text', 'content', 'unstructured private text'],
  ]
  const results = parse(samples.map((s) => s[1]).join('\n---\n'))
  assert.equal(results.length, 13)
  samples.forEach(([kind, , key, value], i) => {
    assert.equal(results[i].row.category, kind)
    assert.equal(results[i].row.data[key], value)
    assert.doesNotMatch(results[i].row.title, /secret|Test!|not real|private/)
  })
})
test('Mixed separators, CSV quoting, invalid values and unknown labels need review', () => {
  assert.equal(parse('平台：mail\n账号：A\n\n银行：test\n卡号：123').length, 2)
  const [a, b] = parse('\ufeff平台,账号,密码\r\nMail,one,"a,""b"\r\nMail,two,z')
  assert.equal(a.row.data.password, 'a,"b')
  assert.equal(b.row.data.username, 'two')
  assert.throws(() => parse('平台,账号\nMail,"one'))
  assert.throws(() => parse('平台,账号\nMail,one,two'))
  assert.equal(parse('平台\t账号\nMail\tone')[0].row.data.username, 'one')
  const [conflict] = parse('手机号：123\n激活日期：2026-02-30\n手机号：456\n其他：未知')
  assert.equal(conflict.row.data.phone, '123')
  assert.equal(conflict.row.data.activated, undefined)
  assert.ok(conflict.warnings.length >= 2)
  assert.throws(() => splitText('x'.repeat(100001)))
  assert.throws(() => splitText(Array(101).fill('x').join('\n---\n')))
})

test('Login details and contact numbers are not exclusive to exchanges and SIMs', () => {
  const [mail, other, sim, exchange] = parse(
    '平台：示例邮箱\n登录信息：fixture\n---\n平台：示例站\n账号：test\n手机号：00000000\n---\n平台：运营商\n手机号：00000000\n保号周期：30天\n---\n交易所：示例站\n登录信息：fixture',
  )
  assert.equal(mail.row.category, 'account')
  assert.equal(mail.row.custom_fields[0].kind, 'hidden')
  assert.equal(other.row.category, 'account')
  assert.equal(other.row.data.bound_contact, '00000000')
  assert.equal(sim.row.category, 'phone')
  assert.equal(exchange.row.category, 'exchange')
})
test('Phone and server reminders import their local time and lead days', () => {
  for (const who of ['公网 IP：192.0.2.1', '手机号：00000000']) {
    const [result] = parse(who + '\n提醒时间：12:30\n提前提醒天数：3')
    assert.equal(result.row.data.time, '12:30')
    assert.equal(result.row.data.advance, '3')
  }
})
