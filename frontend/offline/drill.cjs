// Shared fixture for the cross-language offline delivery drill.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const ts = require('typescript')
const path = require('node:path')
const cache = new Map()
function load(name) {
  if (name === 'fflate' || name === 'lunar-typescript') return require(name)
  name = path.resolve(name)
  if (cache.has(name)) return cache.get(name)
  const exports = {}
  cache.set(name, exports)
  const code = ts.transpileModule(
    fs.readFileSync(name + '.ts', 'utf8').replace('import.meta.env.VITE_API_BASE', '""'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText
  new Function('exports', 'require', code)(exports, (n) =>
    load(n.startsWith('.') ? path.join(path.dirname(name), n) : n),
  )
  return exports
}
module.exports = load
async function drill() {
  const s = load('offline/storage'),
    m = load('offline/model'),
    input = fs.readFileSync(0)
  const pass = 'fictional-delivery-fixture'
  if (process.argv[2] === 'export') {
    const c = { grants: {} }
    const db = m.empty(),
      r = m.item('card'),
      w = m.item('wallet')
    r.title = 'Test card'
    r.data = { bank: 'approved', number: 'private', cvv: 'private' }
    w.title = 'Sample'
    w.data = { seed: 'synthetic marker' }
    r.links = [w.key]
    db.items.push(r, w)
    c.grants[r.key] = ['bank']
    c.grants[w.key] = ['seed']
    const full = await s.exportPackage(db, 'different-private-fixture')
    const transfer = await s.exportPackage(db, pass, c)
    process.stdout.write(
      JSON.stringify([full, transfer].map((bytes) => Buffer.from(bytes).toString('base64'))),
    )
  } else if (process.argv[2] === 'new-phone') {
    const { scope, db } = await s.restore(input, 'different-private-fixture')
    assert.equal(scope, 'personal')
    const password = 'new-phone-test-fixture'
    const snap = await s.seal(await s.create(password), db)
    const reopened = await s.unlock(snap, await s.authenticate(snap, password))
    const [card, wallet] = reopened.db.items
    assert.equal(card.data.cvv, 'private')
    assert.equal(wallet.data.seed, 'synthetic marker')
    assert.deepEqual(card.links, [wallet.key])
    process.stdout.write('reopened')
  } else {
    const { scope, db } = await s.restore(input, pass)
    assert.equal(scope, 'selection')
    assert.equal(db.items.length, 1)
    assert.deepEqual(db.items[0].data, { bank: 'approved' })
    assert.deepEqual(db.items[0].links, [])
    process.stdout.write('approved-only')
  }
}
if (require.main === module)
  drill().catch(() => {
    process.exitCode = 1
  })
