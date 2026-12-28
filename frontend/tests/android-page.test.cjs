const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const page = require('../offline/android-page.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'android-offline-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'assets'))
  const entry = path.join(root, 'assets/index-C_toenOc.js')
  const source = "document.body.dataset.ready = '$&';\n"
  fs.writeFileSync(entry, source.replace('\n', '\r\n'))
  fs.writeFileSync(path.join(root, 'assets/index-1.css'), 'body{margin:0}')
  fs.writeFileSync(path.join(root, 'index.html'), [
    '<html><head><meta http-equiv="Content-Security-Policy" content="script-src \'self\'; connect-src \'none\'">',
    '<script type="module" crossorigin src="./assets/index-C_toenOc.js"></script>',
    '<link rel="stylesheet" crossorigin href="./assets/index-1.css"></head>',
    '<body><div id="app"></div></body></html>',
  ].join('\n'))
  return { root, entry, source }
}

test('Android document starts without requesting a separate module or stylesheet', (t) => {
  const { root, source } = fixture(t)
  const html = page(root)
  assert.doesNotMatch(html, /\b(?:href|src)="/)
  assert.ok(html.includes('<style>body{margin:0}</style>'))
  assert.ok(html.includes('<script type="module">' + source + '</script>'))
  const hash = createHash('sha256').update(source).digest('base64')
  assert.ok(html.includes("script-src 'sha256-" + hash + "'; connect-src 'none'"))
})

test('Android build fails closed on empty, unsafe or missing startup scripts', (t) => {
  const { root, entry } = fixture(t)
  for (const invalid of ['', '</script><script>']) {
    fs.writeFileSync(entry, invalid)
    assert.throws(() => page(root), /Unsafe or empty/)
  }
  fs.unlinkSync(entry)
  assert.throws(() => page(root), /ENOENT/)
})
