import { Unzip, UnzipInflate } from 'fflate'
export function unzipWord(bytes: Uint8Array, textOnly = false) {
  const entries = new Map<string, Uint8Array>()
  let count = 0,
    total = 0,
    declared = 0
  const unzip = new Unzip((file) => {
    if (++count > 300) throw new Error('Word 内文件条目超过 300 个')
    declared += file.originalSize || 0
    if (declared > 24 * 1024 * 1024) throw new Error('Word 解压内容过大')
    const chunks: Uint8Array[] = []
    let size = 0
    file.ondata = (error, data, final) => {
      if (error) throw error
      size += data.length
      total += data.length
      if (total > 24 * 1024 * 1024) {
        file.terminate()
        throw new Error('Word 解压内容超过 24MB')
      }
      chunks.push(data)
      if (final) {
        if (file.originalSize !== undefined && file.originalSize !== size)
          throw new Error('Word 内容大小校验失败')
        const value = new Uint8Array(size)
        let offset = 0
        for (const chunk of chunks) {
          value.set(chunk, offset)
          offset += chunk.length
        }
        entries.set(file.name, value)
      }
    }
    if (
      file.name === 'word/document.xml' ||
      (!textOnly && (file.name === 'word/_rels/document.xml.rels' || /^word\/media\/[^/]+$/.test(file.name)))
    )
      file.start()
  })
  unzip.register(UnzipInflate)
  for (let index = 0; index < bytes.length; index += 65536)
    unzip.push(bytes.subarray(index, index + 65536), index + 65536 >= bytes.length)
  return entries
}
export function xml(bytes?: Uint8Array) {
  if (!bytes) throw new Error('Word 结构不完整')
  const text = new TextDecoder().decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('不支持含外部实体的 Word')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('Word XML 无效')
  return doc
}
