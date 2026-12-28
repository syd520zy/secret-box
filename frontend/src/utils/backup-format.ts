/** Portable backups are parsed and authenticated exclusively on the user's device. */
import {zipSync,unzipSync} from 'fflate';
import {encode64,decode64,encryptBytes,decryptBytes,type Envelope} from './vault-crypto';
import {categories} from '../config';
import {isSensitive} from './credentials';

const utf8=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true}),LIMIT=512*1024*1024;
export interface BackupFile {entry:string;file_name:string;content_type:string;size:number;sha256:string}
export interface BackupItem {key:string;category:keyof typeof categories;title:string;data:Record<string,string>;custom_fields:any[];security_level:number;created_at:string;updated_at:string;archived_at?:string|null;deleted_at?:string|null;favorite:boolean;folder?:string|null;files:BackupFile[]}
export interface BackupManifest {format:'anxinxia';version:1|2;exported_at:string;items:BackupItem[];reminders:any[];folders:Array<{key:string;name:string}>}
export async function digest(bytes:Uint8Array){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes)))].map(b=>b.toString(16).padStart(2,'0')).join('');}
async function derive(passphrase:string,salt:Uint8Array,iterations:number){
 if(passphrase.length<12||passphrase.length>128)throw new Error('备份口令需为 12～128 位');
 const input=await crypto.subtle.importKey('raw',utf8.encode(passphrase),'PBKDF2',false,['deriveBits']);
 return new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new Uint8Array(salt),iterations},input,256));
}
async function aes(bytes:Uint8Array){return crypto.subtle.importKey('raw',new Uint8Array(bytes),'AES-GCM',false,['encrypt','decrypt']);}
function base64(value:string){return decode64(value.replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''));}
export async function decryptFernet(value:Uint8Array,key:Uint8Array){
 const bytes=base64(decode.decode(value)),signing=await crypto.subtle.importKey('raw',new Uint8Array(key.slice(0,16)),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 if(bytes.length<73||bytes[0]!==128||!await crypto.subtle.verify('HMAC',signing,bytes.slice(-32),bytes.slice(0,-32)))throw new Error('备份口令错误或文件损坏');
 const encryption=await crypto.subtle.importKey('raw',new Uint8Array(key.slice(16)),{name:'AES-CBC'},false,['decrypt']);
 try{return new Uint8Array(await crypto.subtle.decrypt({name:'AES-CBC',iv:bytes.slice(9,25)},encryption,bytes.slice(25,-32)));}catch{throw new Error('备份口令错误或文件损坏');}
}
function checkedZip(bytes:Uint8Array){
 // Inspect every central-directory entry before any decompression. AXB uses STORED only.
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(view.getUint32(i,true)===0x06054b50){end=i;break;}
 if(end<0||view.getUint16(end+4,true)||view.getUint16(end+6,true)||view.getUint16(end+8,true)!==view.getUint16(end+10,true))throw new Error('备份容器无效');
 const count=view.getUint16(end+10,true),directory=view.getUint32(end+16,true),size=view.getUint32(end+12,true);
 if(count>3001||directory+size!==end)throw new Error('备份条目过多或目录损坏');
 const names=new Set<string>();let offset=directory,total=0;
 for(let i=0;i<count;i++){
  if(offset+46>end||view.getUint32(offset,true)!==0x02014b50)throw new Error('备份目录损坏');
  const length=view.getUint16(offset+28,true),name=decode.decode(bytes.subarray(offset+46,offset+46+length)),stored=view.getUint32(offset+20,true),expanded=view.getUint32(offset+24,true);
  if(names.has(name)||!/^(envelope\.json|files\/[a-zA-Z0-9_-]+\.(gcm|fernet))$/.test(name)||view.getUint16(offset+10,true)!==0||(view.getUint16(offset+8,true)&1)||stored!==expanded||expanded>16*1024*1024)throw new Error('备份包含无效条目');
  names.add(name);total+=expanded;if(total>LIMIT)throw new Error('备份超过 512MB');
  const local=view.getUint32(offset+42,true);
  if(local+30>directory||view.getUint32(local,true)!==0x04034b50||view.getUint16(local+8,true)!==0)throw new Error('备份本地条目损坏');
  const start=local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true);
  if(start+expanded>directory||decode.decode(bytes.subarray(local+30,local+30+view.getUint16(local+26,true)))!==name)throw new Error('备份条目不一致');
  offset+=46+length+view.getUint16(offset+30,true)+view.getUint16(offset+32,true);
 }
 if(offset!==end||!names.has('envelope.json'))throw new Error('备份目录不完整');
 return unzipSync(bytes);
}
function validDay(value:unknown){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number(value.slice(0,4))<1)return false;const date=new Date(value+'T00:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;}
function validTimestamp(value:unknown){return typeof value==='string'&&validDay(value.slice(0,10))&&Number.isFinite(Date.parse(value));}
export function validateManifest(value:any,offline=false):asserts value is BackupManifest{
 if(value?.offline!==undefined&&(!offline||value.offline!==1))throw new Error('本地资料包只能在离线版打开');
 if(value?.format!=='anxinxia'||![1,2].includes(value.version)||!Array.isArray(value.items)||value.items.length>10000||!Array.isArray(value.reminders)||value.reminders.length>20000||!Array.isArray(value.folders)||value.folders.length>1000)throw new Error('备份清单无效');
 const keys=new Set<string>(),files=new Set<string>(),reminders=new Set<string>();
 const folders=new Set<string>();for(const folder of value.folders){if(!folder||typeof folder.key!=='string'||!folder.key||folder.key.length>128||folders.has(folder.key)||typeof folder.name!=='string'||!folder.name.trim()||folder.name.length>80)throw new Error('备份文件夹无效');folders.add(folder.key);}
 for(const item of value.items){
  if(typeof item.key!=='string'||item.key.length>128||keys.has(item.key)||!Object.prototype.hasOwnProperty.call(categories,item.category)||typeof item.title!=='string'||!item.title.trim()||item.title.length>100||!item.data||Array.isArray(item.data)||typeof item.data!=='object'||Object.values(item.data).some(x=>typeof x!=='string')||!Array.isArray(item.custom_fields)||item.custom_fields.length>50||!Array.isArray(item.files)||item.files.length>9)throw new Error('资料格式或来源标识无效');
  if(item.custom_fields.some((f:any)=>!f||typeof f.id!=='string'||!f.id||f.id.length>64||typeof f.label!=='string'||!f.label.trim()||f.label.length>80||!['text','hidden','date'].includes(f.kind)||typeof f.value!=='string'||f.value.length>10000||(f.kind==='date'&&f.value&&!validDay(f.value)))||new Set(item.custom_fields.map((f:any)=>f.id)).size!==item.custom_fields.length)throw new Error('自定义字段无效');
  if(utf8.encode(JSON.stringify({title:item.title,data:item.data,custom_fields:item.custom_fields})).length>3*1024*1024-4096)throw new Error('备份中有资料内容过大，请先拆分或改为附件');
  if(Object.keys(item.data).some(key=>isSensitive(item.category,key)&&item.data[key]==='••••••••')||item.custom_fields.some((f:any)=>f.kind==='hidden'&&f.value==='••••••••'))throw new Error('备份含掩码，无法恢复缺失的敏感值');
  if(!validTimestamp(item.created_at)||!validTimestamp(item.updated_at)||(item.archived_at&&!validTimestamp(item.archived_at))||(item.deleted_at&&!validTimestamp(item.deleted_at)))throw new Error('备份资料日期无效');
  if(item.folder&&!folders.has(item.folder))throw new Error('备份资料引用了缺失的文件夹');
  keys.add(item.key);
  for(const f of item.files){if(!f||typeof f.entry!=='string'||files.has(f.entry)||!/^files\/[a-zA-Z0-9_-]+\.(gcm|fernet)$/.test(f.entry)||!Number.isInteger(f.size)||f.size<=0||f.size>10*1024*1024||typeof f.file_name!=='string'||f.file_name.length>255||typeof f.content_type!=='string'||!/^[a-f0-9]{64}$/.test(f.sha256))throw new Error('备份附件信息无效');files.add(f.entry);}
 }
 if(files.size>3000)throw new Error('备份附件过多');
 for(const row of value.reminders){if(!row||typeof row.key!=='string'||row.key.length>128||reminders.has(row.key)||(row.item&&!keys.has(row.item))||typeof row.title!=='string'||!row.title.trim()||row.title.length>100||!validDay(row.event_date)||!Number.isInteger(row.advance_days)||row.advance_days<0||row.advance_days>3650||!['none','daily','weekly','monthly','yearly'].includes(row.repeat_rule)||(row.completed_at&&!validTimestamp(row.completed_at)))throw new Error('备份提醒无效');reminders.add(row.key);}
}

export async function packBackup(manifest:BackupManifest,file:(entry:string)=>Promise<Uint8Array>,passphrase:string,offline=false){
 validateManifest(manifest,offline);const salt=crypto.getRandomValues(new Uint8Array(16)),material=await derive(passphrase,salt,600000),id=crypto.randomUUID(),key=await aes(material),entries:Record<string,Uint8Array>={};material.fill(0);let total=0;
 for(const item of manifest.items)for(const f of item.files){const bytes=await file(f.entry);if(bytes.length!==f.size||await digest(bytes)!==f.sha256)throw new Error('导出附件校验失败');entries[f.entry]=utf8.encode(JSON.stringify(await encryptBytes(key,bytes,id+'/'+f.entry,'backup')));total+=entries[f.entry].length;if(total>LIMIT-16*1024*1024)throw new Error('备份超过 512MB');}
 const value={format:'anxinxia',version:2,kdf:'pbkdf2-sha256',iterations:600000,salt:encode64(salt),id,manifest:await encryptBytes(key,utf8.encode(JSON.stringify({...manifest,version:2})),id+'/manifest','backup')};
 entries['envelope.json']=utf8.encode(JSON.stringify(value));if(entries['envelope.json'].length>8*1024*1024)throw new Error('备份清单过大');return zipSync(entries,{level:0});
}
export async function unpackBackup(bytes:Uint8Array,passphrase:string,offline=false){
 if(!bytes.length||bytes.length>LIMIT)throw new Error('请选择非空、最多 512MB 的备份');
 if(bytes[0]!==80||bytes[1]!==75){
  if(bytes.length>8*1024*1024)throw new Error('旧 JSON 清单过大');const raw=JSON.parse(decode.decode(bytes).replace(/^\uFEFF/,''));if(!Array.isArray(raw?.items))throw new Error('旧 JSON 格式无效');
  const source=await digest(utf8.encode(JSON.stringify(raw.items))),mapping=new Map(raw.items.map((item:any)=>[item.id,`legacy:${source.slice(0,24)}:${item.id}`]));
  const exported=raw.exported_at||new Date().toISOString();
  const manifest:BackupManifest={format:'anxinxia',version:1,exported_at:exported,folders:[],items:raw.items.map((i:any)=>({...i,key:mapping.get(i.id),files:[],custom_fields:i.custom_fields||[],created_at:i.created_at||exported,updated_at:i.updated_at||exported,favorite:false})),reminders:(raw.reminders||[]).map((r:any)=>({...r,key:`legacy-reminder:${source.slice(0,24)}:${r.id}`,item:mapping.get(r.item_id),advance_days:r.advance_days||0,repeat_rule:r.repeat_rule||'none'}))};validateManifest(manifest);return {manifest,file:async()=>{throw new Error('旧 JSON 不包含附件');},legacy:true};
 }
 const entries=checkedZip(bytes),envelope=JSON.parse(decode.decode(entries['envelope.json']));
 if(entries['envelope.json'].length>8*1024*1024||envelope.format!=='anxinxia'||envelope.kdf!=='pbkdf2-sha256'||![1,2].includes(envelope.version)||envelope.iterations!==(envelope.version===1?1200000:600000))throw new Error('不支持的备份版本');
 const salt=envelope.version===1?base64(envelope.salt):decode64(envelope.salt);if(salt.length!==16)throw new Error('备份盐无效');
 const material=await derive(passphrase,salt,envelope.iterations),key=await aes(material);
 let manifest:BackupManifest;
 try{manifest=JSON.parse(decode.decode(envelope.version===1?await decryptFernet(utf8.encode(envelope.manifest),material):await decryptBytes(key,envelope.manifest,envelope.id+'/manifest','backup')));}catch{material.fill(0);throw new Error('备份口令错误、文件损坏或格式无效');}
 validateManifest(manifest,offline);
 const expected=new Set(['envelope.json',...manifest.items.flatMap(item=>item.files.map(f=>f.entry))]);if(Object.keys(entries).some(name=>!expected.has(name))||expected.size!==Object.keys(entries).length){material.fill(0);throw new Error('备份清单与附件不一致');}
 async function file(entry:string){const f=manifest.items.flatMap(i=>i.files).find(f=>f.entry===entry);if(!f||!entries[entry])throw new Error('备份附件缺失');const bytes=envelope.version===1?await decryptFernet(entries[entry],material):await decryptBytes(key,JSON.parse(decode.decode(entries[entry])) as Envelope,envelope.id+'/'+entry,'backup');if(bytes.length!==f.size||await digest(bytes)!==f.sha256)throw new Error('备份附件校验失败');return bytes;}
 // Verify every attachment before showing the confirmation UI. Plaintext is released per file.
 for(const item of manifest.items)for(const f of item.files)(await file(f.entry)).fill(0);
 return {manifest,file,legacy:false,dispose(){material.fill(0);for(const bytes of Object.values(entries))bytes.fill(0);}};
}
