export function photoBytes(src: string) {
  try {
    return Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) => c.charCodeAt(0))
  } catch {
    throw Error('图片数据损坏，请重新导出笔记或取消勾选此图')
  }
}
// Never insert foreign elements into the live document. Only copy plain text and checked raster data.
export function htmlNote(input: string) {
  const template = document.createElement('template')
  template.innerHTML = input
  const images: string[] = []
  const parts: string[] = []
  let ignored = 0
  const divider = new Set(['DIV', 'P', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'BR'])
  const skip = new Set([
    'STYLE',
    'SCRIPT',
    'NOSCRIPT',
    'SVG',
    'IFRAME',
    'OBJECT',
    'TEMPLATE',
    'HEAD',
    'TITLE',
  ])
  function read(n: Node) {
    if (n.nodeType === Node.TEXT_NODE) {
      parts.push((n.textContent || '').replace(/\u00a0/g, ' '))
      return
    }
    if (!(n instanceof Element) || skip.has(n.tagName.toUpperCase())) return
    if (n.tagName === 'IMG') {
      const src = (n.getAttribute('src') || '').replace(/\s/g, '')
      if (!/^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)[A-Za-z0-9+/]*={0,2}$/i.test(src)) {
        ignored++
        return
      }
      if (images.length >= 30) throw Error('图片超过 30 张，请分批导出')
      images.push(src)
      parts.push('\n[附图 ' + images.length + ']\n')
      return
    }
    if (divider.has(n.tagName)) parts.push('\n')
    for (const child of Array.from(n.childNodes)) read(child)
    if (divider.has(n.tagName)) parts.push('\n')
  }
  for (const n of Array.from(template.content.childNodes)) read(n)
  const text = parts
    .join('')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
  if (!text) throw Error('没有可读取的文字或内嵌图片')
  return { text, images, ignored }
}
