import { Unzip,UnzipInflate } from 'fflate';
import type { IntakeDraft,IntakeResult,DraftAttachment } from '../api';
import {extractRecords,parseFields} from './extraction';
import type {Category} from '../config';

let generation=0;
let engine:Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>|undefined;
let creating:Promise<typeof engine>|undefined;
let running=false;
export function cancelAnalysis(){generation++;const active=engine;engine=undefined;creating=undefined;if(active)void active.terminate();}
function aborted(version:number){if(version!==generation)throw new Error('识别已取消');}
async function worker(progress?:(value:string)=>void){
 if(!engine&&!creating){const version=generation;creating=import('tesseract.js').then(async({createWorker})=>{
  const value=await createWorker('chi_sim+eng',1,{workerPath:'/static/ocr/worker.min.js',corePath:'/static/ocr/core',langPath:'/static/ocr/lang',workerBlobURL:false,cacheMethod:'none',logger:m=>{if(m.status==='recognizing text')progress?.(`设备识别 ${Math.round(m.progress*100)}%`);}});
  if(version!==generation){await value.terminate();throw new Error('识别已取消');}engine=value;return value;
 }).finally(()=>{creating=undefined;});}
 return engine||await creating;
}
export async function recognizeImage(file:Blob,category:Category='document',progress?:(value:string)=>void){
 const version=generation;
 if(file.size>10*1024*1024)throw new Error('单份文件最多 10MB');
 if(typeof Worker==='undefined'||!globalThis.WebAssembly)throw new Error('此设备不支持本地识别，请手动录入');
 const bitmap=await createImageBitmap(file);try{if(bitmap.width*bitmap.height>12000000)throw new Error('图片超过 1200 万像素，请先缩小');}finally{bitmap.close();}
 const active=await worker(progress);aborted(version);if(!active)throw new Error('识别引擎未就绪');
 const result=await active.recognize(file);aborted(version);
 const text=result.data.text,{data,warnings}=parseFields(text,category);
 return {texts:text.split('\n').filter(Boolean),fields:data,confidence:result.data.confidence/100,warnings};
}
function base64(bytes:Uint8Array){let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(text);}
function mime(bytes:Uint8Array){if(bytes[0]===0xff&&bytes[1]===0xd8)return 'image/jpeg';if(bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71)return 'image/png';if(new TextDecoder().decode(bytes.subarray(0,4))==='RIFF'&&new TextDecoder().decode(bytes.subarray(8,12))==='WEBP')return 'image/webp';return '';}
function attached(name:string,bytes:Uint8Array,content_type:string):DraftAttachment{return {name:name.split(/[\\/]/).pop()||'附件',content_type,base64:base64(bytes)};}

function unzipWord(bytes:Uint8Array){
 const entries=new Map<string,Uint8Array>();let count=0,total=0,declared=0;
 const unzip=new Unzip(file=>{
  if(++count>300)throw new Error('Word 内文件条目超过 300 个');
  declared+=file.originalSize||0;
  if(declared>24*1024*1024)throw new Error('Word 解压内容过大');
  const chunks:Uint8Array[]=[];let size=0;
  file.ondata=(error,data,final)=>{if(error)throw error;size+=data.length;total+=data.length;if(total>24*1024*1024){file.terminate();throw new Error('Word 解压内容超过 24MB');}chunks.push(data);if(final){if(file.originalSize!==undefined&&file.originalSize!==size)throw new Error('Word 内容大小校验失败');const value=new Uint8Array(size);let offset=0;for(const chunk of chunks){value.set(chunk,offset);offset+=chunk.length;}entries.set(file.name,value);}};
  if(file.name==='word/document.xml'||file.name==='word/_rels/document.xml.rels'||/^word\/media\/[^/]+$/.test(file.name))file.start();
 });unzip.register(UnzipInflate);
 for(let index=0;index<bytes.length;index+=65536)unzip.push(bytes.subarray(index,index+65536),index+65536>=bytes.length);
 return entries;
}
function xml(bytes?:Uint8Array){if(!bytes)throw new Error('Word 结构不完整');const text=new TextDecoder().decode(bytes);if(/<!DOCTYPE|<!ENTITY/i.test(text))throw new Error('不支持含外部实体的 Word');const doc=new DOMParser().parseFromString(text,'application/xml');if(doc.querySelector('parsererror'))throw new Error('Word XML 无效');return doc;}

export async function analyzeFile(file:File,text='',category='auto',progress?:(value:string)=>void):Promise<IntakeResult>{
 if(running)throw new Error('正在分析其他内容，请稍后重试');
 if(file.size>10*1024*1024)throw new Error('单份文件最多 10MB');
 running=true;const version=generation;const warnings:string[]=[],records:IntakeDraft[]=[];
 try{
  const bytes=new Uint8Array(await file.arrayBuffer());aborted(version);
  let original:DraftAttachment|undefined;
  if(/\.docx$/i.test(file.name)){
   const entries=unzipWord(bytes),document=xml(entries.get('word/document.xml'));
   const relationBytes=entries.get('word/_rels/document.xml.rels'),relations=new Map<string,string>();
   if(relationBytes)for(const r of Array.from(xml(relationBytes).getElementsByTagName('Relationship'))){if(r.getAttribute('TargetMode')==='External')continue;const url=new URL(r.getAttribute('Target')||'','https://local.invalid/word/');if(url.origin==='https://local.invalid'&&/^\/word\/media\/[^/]+$/.test(url.pathname))relations.set(r.getAttribute('Id')||'',url.pathname.slice(1));}
   const buffer:string[]=[],seen=new Set<string>();
   for(const paragraph of Array.from(document.getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main','p'))){
    aborted(version);const value=Array.from(paragraph.getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main','t')).map(t=>t.textContent||'').join('').trim();if(value)buffer.push(value);
    for(const image of Array.from(paragraph.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main','blip'))){
     const target=relations.get(image.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','embed')||'');if(!target||seen.has(target))continue;seen.add(target);if(seen.size>30)throw new Error('Word 原图超过 30 张');
     const content=entries.get(target);if(!content)throw new Error('Word 缺少内嵌图片');const type=mime(content);if(!type)throw new Error('Word 图片仅支持 JPG、PNG、WebP');
     progress?.(`正在设备上识别 Word 原图 ${seen.size}`);const result=await recognizeImage(new Blob([new Uint8Array(content)],{type}),'document',progress);aborted(version);
     const group=extractRecords([...buffer,...result.texts].join('\n'),category);buffer.length=0;
     if(!group.length)group.push(...extractRecords('图片资料，请补充字段',category==='auto'?'note':category));
     group[group.length-1].attachments.push(attached(target,content,type));records.push(...group);
    }
   }
   if(buffer.length)records.push(...extractRecords(buffer.join('\n'),category));warnings.push('Word 按图文顺序建议分组，请核对附件归属；原 Word 不作为附件保存');
  }else if(/\.pdf$/i.test(file.name)||file.type==='application/pdf'){
   const pdf=await import('pdfjs-dist');pdf.GlobalWorkerOptions.workerSrc='/static/ocr/pdf.worker.min.mjs';
   const loading=pdf.getDocument({data:bytes.slice(),disableFontFace:true,useSystemFonts:true,cMapUrl:'/static/ocr/cmaps/',cMapPacked:true,standardFontDataUrl:'/static/ocr/standard_fonts/',wasmUrl:'/static/ocr/wasm/',stopAtErrors:true});
   try{
    const document=await loading.promise;if(document.numPages<1||document.numPages>25)throw new Error('单份 PDF 支持 1～25 页，请先拆分');
    const pages:string[]=[];
    for(let index=1;index<=document.numPages;index++){
     aborted(version);progress?.(`正在设备上处理 PDF ${index}/${document.numPages} 页`);const page=await document.getPage(index),content=await page.getTextContent();
     let value=content.items.map(item=>'str' in item?item.str+('hasEOL' in item&&item.hasEOL?'\n':' '):'').join('').trim();
     if(value.length<30){const initial=page.getViewport({scale:1});if(Math.max(initial.width,initial.height)>5000)throw new Error('PDF 页面尺寸过大');const viewport=page.getViewport({scale:Math.min(1.7,2200/Math.max(initial.width,initial.height))});
      const surface=globalThis.document.createElement('canvas');surface.width=Math.ceil(viewport.width);surface.height=Math.ceil(viewport.height);
      try{await page.render({canvas:surface,canvasContext:surface.getContext('2d')!,viewport}).promise;const image=await new Promise<Blob>((resolve,reject)=>surface.toBlob(value=>value?resolve(value):reject(new Error('PDF 转图片失败')),'image/png'));value=(await recognizeImage(image,'document',progress)).texts.join('\n');}finally{surface.width=0;surface.height=0;}
     }
     pages.push(`【第 ${index} 页】\n${value}`);page.cleanup();
    }
    text=[text,...pages].join('\n');original=attached(file.name,bytes,'application/pdf');
   }finally{await loading.destroy();}
  }else if(mime(bytes)){
   const type=mime(bytes),result=await recognizeImage(new Blob([bytes],{type}),'document',progress);text=[text,...result.texts].join('\n');original=attached(file.name,bytes,type);
  }else if(/\.(txt|csv|tsv)$/i.test(file.name))text=[text,new TextDecoder('utf-8',{fatal:true}).decode(bytes)].join('\n');
  else throw new Error('请选择图片、PDF、DOCX 或 UTF-8 文本文件');
  aborted(version);if(text.trim())records.push(...extractRecords(text,category));if(original&&records.length){records[records.length-1].attachments.push(original);if(records.length>1)warnings.push('原件暂放在最后一条，请核对附件归属');}
  if(!records.length)throw new Error('未识别到可用文字，请使用更清晰原件或手动输入');
  if(records.length>100||records.reduce((sum,r)=>sum+r.source.length,0)>100000)throw new Error('候选资料过多，请分批处理');
  return {records,warnings};
 }catch(cause){aborted(version);throw new Error((cause as Error).message||'此设备识别失败，请手动录入');}finally{running=false;}
}
