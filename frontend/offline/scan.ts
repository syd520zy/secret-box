import { gunzipSync } from 'fflate'
import { encode64, decode64 } from '../src/utils/vault-crypto'
import { unzipWord } from '../src/utils/word-document'
import { readWordText, maxText } from './intake'
import { htmlNote } from './html-note'

interface ScanBridge {
  ocrAsset: (key: string) => string
  openPdf: (data: string) => number
  pdfPage: (index: number) => string
  finishScan: () => void
}
// Only signed, packaged assets become worker code. Document bytes go through postMessage.
const workerMain = String.raw`
let api,core
self.onmessage=async({data})=>{
 try{
  if(data.chi){
    core=await TesseractCore({print:()=>{},printErr:()=>{}})
    core.FS.writeFile('chi_sim.traineddata',data.chi)
    core.FS.writeFile('eng.traineddata',data.eng)
    api=new core.TessBaseAPI()
    if(api.Init(null,'chi_sim+eng',1,undefined)!==0)throw Error()
    api.SetVariable('tessedit_pageseg_mode','6')
    postMessage({text:''})
    return
  }
  core.FS.writeFile('/input',data)
  if(api.SetImageFile(1,0)===1)throw Error()
  api.Recognize(null)
  let text=api.GetUTF8Text()
  if(!text.trim()){
   api.SetVariable('tessedit_pageseg_mode','11')
   api.Recognize(null);text=api.GetUTF8Text()
   api.SetVariable('tessedit_pageseg_mode','6')
  }
  api.Clear()
  core.FS.unlink('/input')
  postMessage({text})
 }catch{postMessage({failed:true})}
}
`
export class ScanJob {
  private engine?: Worker
  private aborted = false
  private reject?: () => void
  constructor(
    private bridge: ScanBridge,
    private progress: (message: string) => void,
  ) {}
  private check() {
    if (this.aborted) throw Error('已停止识别')
  }
  stop() {
    this.aborted = true
    this.engine?.terminate()
    this.engine = undefined
    this.reject?.()
    this.bridge?.finishScan?.()
  }
  private send(data: unknown, transfer: Transferable[]) {
    this.check()
    const w = this.engine!
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => fail('识别耗时过长，请裁剪图片后重试'), 90000)
      const end = () => {
        clearTimeout(timer)
        this.reject = undefined
      }
      function fail(msg: string) {
        end()
        reject(Error(msg))
      }
      this.reject = () => fail('已停止识别')
      w.onerror = () => fail('本机识别引擎启动失败，请检查系统 WebView')
      w.onmessage = (e) => {
        end()
        if (e.data.failed) return fail('未能读取图片，请换用清晰的图片重试')
        resolve(e.data.text)
      }
      w.postMessage(data, transfer)
    })
  }
  private async image(bytes: Uint8Array) {
    this.check()
    if (!this.engine) {
      if (!this.bridge?.ocrAsset) throw Error('请使用支持本机识别的安卓安装包')
      this.progress('正在加载本机中英文识别引擎…')
      await new Promise((resolve) => setTimeout(resolve, 30))
      this.check()
      const url = URL.createObjectURL(
        new Blob([this.bridge.ocrAsset('ocr.js'), '\n', workerMain], { type: 'text/javascript' }),
      )
      try {
        this.engine = new Worker(url)
      } finally {
        URL.revokeObjectURL(url)
      }
      const chi = gunzipSync(decode64(this.bridge.ocrAsset('chi_sim.gz')))
      const eng = gunzipSync(decode64(this.bridge.ocrAsset('eng.gz')))
      await this.send({ chi, eng }, [chi.buffer, eng.buffer])
      this.progress('正在本机识别…')
    }
    return this.send(bytes, [bytes.buffer])
  }
  async read(file: File) {
    const data: string[] = []
    const add = (s: string) => {
      data.push(s.trim())
      if (data.join('\n').length > maxText) throw Error('文字超过 10 万字，请拆分后识别')
    }
    if (!file.size || file.size > 10 * 1024 * 1024) throw Error('请选择 10 MiB 以内的非空文件')
    this.progress('正在读取文件…')
    const bytes = new Uint8Array(await file.arrayBuffer())
    this.check()
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const count = this.bridge?.openPdf?.(encode64(bytes))
      if (!count || count > 25) throw Error('请选择未加密、可读取且不超过 25 页的 PDF')
      for (let i = 0; i < count; i++) {
        this.check()
        this.progress('识别 PDF · ' + (i + 1) + ' / ' + count)
        const page = this.bridge.pdfPage(i)
        if (!page) throw Error('PDF 第 ' + (i + 1) + ' 页读取失败')
        add(await this.image(decode64(page)))
      }
    } else if (/\.docx$/i.test(file.name)) {
      const files = unzipWord(bytes)
      const images = [...files].filter(([k]) => /^word\/media\/.+\.(png|jpe?g|webp)$/i.test(k))
      if (images.length > 25) throw Error('Word 图片超过 25 张，请拆分后识别')
      try {
        add(readWordText(bytes))
      } catch (e) {
        if (!images.length) throw e
      }
      for (const [, b] of images) add(await this.image(b.slice()))
    } else if (/\.(txt|csv|tsv|md|html?)$/i.test(file.name)) {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (/\.html?$/i.test(file.name)) {
        const note = htmlNote(text)
        add(note.text)
        for (const src of note.images)
          add(await this.image(Uint8Array.from(atob(src.split(',')[1]), (c) => c.charCodeAt(0))))
      } else add(text)
    } else if (file.type.startsWith('image/') || /\.(png|jpe?g|bmp|webp|heic)$/i.test(file.name)) {
      const bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      try {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((v) => (v ? resolve(v) : reject(Error('图片解码失败'))), 'image/jpeg', 0.96),
        )
        add(await this.image(new Uint8Array(await blob.arrayBuffer())))
      } finally {
        bitmap.close()
        canvas.width = canvas.height = 0
      }
    } else throw Error('支持图片、PDF、DOCX、HTML 和纯文本')
    this.check()
    const text = data.filter(Boolean).join('\n')
    if (!text) throw Error('没有识别出文字，请将原件放平、避开反光并重新拍照')
    return text
  }
}
