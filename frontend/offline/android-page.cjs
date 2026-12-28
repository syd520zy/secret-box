// Produce one self-contained Android document. Its HTTPS base is only a storage origin.
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')

function page(root) {
  const read = (name) => readFileSync(path.join(root, name), 'utf8').replace(/\r\n?/g, '\n')
  let html = read('index.html')
  const entry = /<script\b[^>]*\bsrc="\.\/(assets\/[\w-]+\.js)"[^>]*><\/script>/
  const css = /<link\b[^>]*\bhref="\.\/(assets\/[\w-]+\.css)"[^>]*>/
  const jsPath = entry.exec(html)?.[1]
  const cssPath = css.exec(html)?.[1]
  if (!jsPath || !cssPath) throw Error('Missing offline entry or stylesheet')
  const script = read(jsPath)
  const style = read(cssPath)
  if (!script || !style || /<\/script/i.test(script) || /<\/style/i.test(style))
    throw Error('Unsafe or empty inline asset')
  const hash = createHash('sha256').update(script).digest('base64')
  html = html.replace(entry, '').replace(css, '').replace("script-src 'self'", "script-src 'sha256-" + hash + "'")
  if (!html.includes("script-src 'sha256-") || /<(script|link)\b/i.test(html) || !html.includes('</body>'))
    throw Error('Unexpected offline document format')
  return html
    .replace('</head>', () => '<style>' + style + '</style></head>')
    .replace('</body>', () => '<script type="module">' + script + '</script></body>')
}

if (require.main === module) {
  writeFileSync(process.argv[2], page(path.resolve(__dirname, '../dist/offline')))
}
module.exports = page
