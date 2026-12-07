import * as crypto from './vault-crypto';
import type {Item,ImageInfo,Reminder,CustomField} from '../api';
import {isSensitive} from './credentials';
import {safeAttachmentType} from './attachments';
type Wire=<T>(options:{url:string;method:'GET'|'POST'|'PUT'|'DELETE';data?:any;timeout?:number})=>Promise<T>;
interface FileWire {id:number;file_id:string;metadata:crypto.Envelope}
interface PlainItem {title:string;data:Record<string,string>;custom_fields:CustomField[];backup_key?:string;backup_complete?:boolean;folder_key?:string|null}
export interface ItemWire extends Omit<Item,'title'|'data'|'custom_fields'|'images'> {cipher:crypto.ItemCipher;images:FileWire[];pending_shares?:Array<{target_id:number;display_name:string;permission:string}>}
const MASK='••••••••';
const items=new Map<number,ItemWire>(),urls=new Map<string,string>(),receipts=new Map<string,unknown>(),reminderIds=new Map<number,string>();
export function clearDecryptedFiles(){for(const url of urls.values())URL.revokeObjectURL(url);urls.clear();items.clear();}
export function resetEncryptedState(){clearDecryptedFiles();receipts.clear();reminderIds.clear();}
function blobUrl(id:string,bytes:Uint8Array,type:string){const old=urls.get(id);if(old)URL.revokeObjectURL(old);const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:safeAttachmentType(type)}));urls.set(id,url);return url;}
function rememberReceipt<T>(id:string,build:()=>Promise<T>):Promise<T>{if(id&&receipts.has(id))return Promise.resolve(receipts.get(id) as T);return build().then(value=>{if(id){if(receipts.size>=200)receipts.delete(receipts.keys().next().value!);receipts.set(id,value);}return value;});}
export function encryptedAPI(wire:Wire){
 async function rawItem(id:number){const item=await wire<ItemWire>({url:`/api/v2/items/${id}`,method:'GET'});items.set(id,item);return item;}
 async function decodeItem(item:ItemWire,reveal=false,files=false):Promise<Item>{
  items.set(item.id,item);const value=await crypto.openItem<PlainItem>(item.cipher);
  const images:ImageInfo[]=[];
  for(const image of item.images){const meta=await crypto.openAttachmentMeta<Omit<ImageInfo,'id'|'url'>>(item.cipher,image.file_id,image.metadata);let url='';
   if(files){const key=`${image.id}:${item.cipher.epoch}`;url=urls.get(key)||'';if(!url){const content=await wire<crypto.Envelope>({url:`/api/v2/files/${image.id}`,method:'GET'});url=blobUrl(key,await crypto.openAttachment(item.cipher,image.file_id,content),meta.content_type||'application/octet-stream');}}
   images.push({...meta,content_type:safeAttachmentType(meta.content_type),id:image.id,url:url||urls.get(`${image.id}:${item.cipher.epoch}`)||''});
  }
  const data={...value.data},custom_fields=(value.custom_fields||[]).map(field=>({...field}));
  if(!reveal){for(const key of Object.keys(data))if(data[key]&&isSensitive(item.category,key))data[key]=MASK;for(const field of custom_fields)if(field.kind==='hidden'&&field.value)field.value=MASK;}
  return {...item,can_edit:item.can_edit&&(!('backup_complete' in value)||value.backup_complete!==false),...('backup_key' in value?{backup_key:value.backup_key}:{}),...('backup_complete' in value?{backup_complete:value.backup_complete}:{}),...('folder_key' in value?{folder_key:value.folder_key}:{}),title:value.title,data,custom_fields,images};
 }
 async function pages<T extends {id:number}>(url:string){const rows:T[]=[];let before=0;while(true){const page=await wire<{rows:T[];next:number}>({url:url+(url.includes('?')?'&':'?')+'before='+before,method:'GET'});rows.push(...page.rows);if(!page.next)break;if(page.next>=before&&before)throw new Error('服务返回了重复分页');before=page.next;}return rows;}
 async function list(state='active'){const rows=await pages<ItemWire>('/api/v2/items?state='+state);return Promise.all(rows.map(row=>decodeItem(row)));}
 async function get(id:number,reveal=false){return decodeItem(await rawItem(id),reveal,true);}
 async function create(payload:any){
  const outgoing=await rememberReceipt(payload.request_id?'item:'+payload.request_id:'',async()=>({category:payload.category,request_id:payload.request_id||'',cipher:await crypto.sealItem({title:payload.title,data:payload.data,custom_fields:payload.custom_fields||[],...(payload.folder?{folder_key:payload.folder}:{}),...(payload.backup_key?{backup_key:payload.backup_key,backup_complete:payload.backup_complete}: {})})}));
  return decodeItem(await wire<ItemWire>({url:'/api/v2/items',method:'POST',data:outgoing}));
 }
 async function update(id:number,payload:any){
  const cached=items.get(id);let old=await rawItem(id);if(cached&&cached.cipher.revision!==old.cipher.revision)throw new Error('资料已在其他设备更新，请重新读取后保存');if((old as any).rotation_due){await rotate(id);old=await rawItem(id);}const decoded=await crypto.openItem<{title:string;data:Record<string,string>;custom_fields:CustomField[]}>(old.cipher);
  const data={...payload.data};for(const key of Object.keys(data))if(data[key]===MASK)data[key]=decoded.data[key]||'';
  const custom_fields=(payload.custom_fields||[]).map((field:CustomField)=>({...field,value:field.value===MASK?decoded.custom_fields?.find(old=>old.id===field.id)?.value||'':field.value}));
  const cipher=await crypto.sealItem({...decoded,title:payload.title,data,custom_fields,...(payload.backup_complete!==undefined?{backup_complete:payload.backup_complete}:{})},old.cipher);
  const {shared_key,...outgoing}=cipher;
  return decodeItem(await wire<ItemWire>({url:`/api/v2/items/${id}`,method:'PUT',data:{category:payload.category,cipher:outgoing}}),false,true);
 }
 async function uploadBlob(id:number,file:Blob,name:string,requestId='',extra:Record<string,string>={}){
  let item=await rawItem(id);if((item as any).rotation_due){await rotate(id);item=await rawItem(id);}if(file.size>10*1024*1024)throw new Error('附件超过 10MB');
  const outgoing=await rememberReceipt(requestId?'file:'+requestId:'',async()=>{const file_id=globalThis.crypto.randomUUID(),sealed=await crypto.sealAttachment(item.cipher,file_id,new Uint8Array(await file.arrayBuffer()),{...extra,file_name:name,content_type:file.type||'application/octet-stream',size:file.size});return {file_id,content:sealed.content,metadata:sealed.metadata,request_id:requestId};});
  const result=await wire<FileWire>({url:`/api/v2/items/${id}/files`,method:'POST',data:outgoing,timeout:120000});
  const meta=await crypto.openAttachmentMeta<Omit<ImageInfo,'id'|'url'>>(item.cipher,result.file_id,result.metadata);
  const url=blobUrl(`${result.id}:${item.cipher.epoch}`,new Uint8Array(await file.arrayBuffer()),meta.content_type||'application/octet-stream');return {...meta,id:result.id,url};
 }
 async function reminders():Promise<Reminder[]>{
  const rows=await pages<any>('/api/v2/reminders'),records=await list();
  return Promise.all(rows.map(async row=>{reminderIds.set(row.id,row.crypto_id);const content=await crypto.decryptAccount<{title:string;backup_key?:string}>(row.envelope,'reminder/'+row.crypto_id);return {...row,...content,item_title:records.find(item=>item.id===row.item_id)?.title};}));
 }
 async function saveReminder(value:any,id?:number){
  if(id&&!reminderIds.has(id))await reminders();
  const outgoing=await rememberReceipt(id?'':value.request_id?'reminder:'+value.request_id:'',async()=>{const crypto_id=id?reminderIds.get(id)!:globalThis.crypto.randomUUID();return {crypto_id,envelope:await crypto.encryptAccount({title:value.title,...(value.backup_key?{backup_key:value.backup_key}:{})},'reminder/'+crypto_id),item_id:value.item_id||null,event_date:value.event_date,advance_days:value.advance_days,repeat_rule:value.repeat_rule,enabled:Boolean(value.enabled),...(value.completed_at?{completed_at:value.completed_at}:{}),request_id:value.request_id||''};});
  return wire<{id?:number;ok?:boolean;replayed?:boolean}>({url:id?`/api/v2/reminders/${id}`:'/api/v2/reminders',method:id?'PUT':'POST',data:outgoing});
 }
 async function share(itemId:number,targetId:number,permission:string){
  let item=await rawItem(itemId);if((item as any).rotation_due){await rotate(itemId);item=await rawItem(itemId);}const member=await confirmedKey(targetId);
  return wire({url:`/api/v2/items/${itemId}/grants`,method:'POST',data:{target_id:targetId,permission,epoch:item.cipher.epoch,wrapped_key:await crypto.wrapShare(item.cipher,member.public_key)}});
 }
 async function finishRestore(id:number,metadata:any,folderKey?:string|null){const item=await rawItem(id),value=await crypto.openItem<PlainItem>(item.cipher),completion_cipher=await crypto.sealItem({...value,backup_complete:true,...(folderKey!==undefined?{folder_key:folderKey}:{})},item.cipher);const result=await wire({url:`/api/v2/items/${id}/restore-metadata`,method:'PUT',data:{...metadata,completion_cipher}});items.delete(id);return result;}
 async function confirmedKey(targetId:number){
  const member=await wire<{public_key:JsonWebKey;crypto_id:string}>({url:`/api/v2/family/${targetId}/key`,method:'GET'}),fingerprint=await crypto.fingerprint(member.public_key);
  const storageKey=`public-key:${crypto.getProfile()!.crypto_id}:${targetId}`,old=uni.getStorageSync(storageKey);
  if(old!==fingerprint){const confirmed=await new Promise<boolean>(resolve=>uni.showModal({title:old?'成员密钥发生变化':'确认成员密钥',content:`请与对方核对指纹：${fingerprint}${old?'。只有确认对方更换了密钥后才能继续。':''}`,confirmText:'已核对',success:value=>resolve(value.confirm)}));if(!confirmed)throw new Error('未确认共享密钥');uni.setStorageSync(storageKey,fingerprint);}
  return member;
 }
 async function rotate(itemId:number){
  const item=await rawItem(itemId);if(!item.is_owner)throw new Error('请资料所有者先完成密钥轮换');
  let job=await wire<{id:string;cipher:crypto.ItemCipher;grants:any[];files:number[]}|null>({url:`/api/v2/items/${itemId}/rotation`,method:'GET'});
  if(job&&JSON.stringify(job.grants.map(g=>[g.target_id,g.permission]).sort())!==JSON.stringify(item.shared_with.map(g=>[g.target_id,g.permission]).sort())){await wire({url:`/api/v2/rotations/${job.id}`,method:'DELETE'});job=null;}
  if(!job){const cipher=await crypto.rotateItem(item.cipher),grants=[];for(const grant of item.shared_with){const member=await confirmedKey(grant.target_id);grants.push({target_id:grant.target_id,permission:grant.permission,epoch:cipher.epoch,wrapped_key:await crypto.wrapShare(cipher,member.public_key)});}
   const result=await wire<{id:string}>({url:`/api/v2/items/${itemId}/rotation`,method:'POST',data:{category:item.category,cipher,grants}});job={...result,cipher,grants,files:[]};
  }
  for(const image of item.images){
   const old=await wire<crypto.Envelope>({url:`/api/v2/files/${image.id}`,method:'GET'}),bytes=await crypto.openAttachment(item.cipher,image.file_id,old),meta=await crypto.openAttachmentMeta(item.cipher,image.file_id,image.metadata);
   try{if(!job.files.includes(image.id)){const sealed=await crypto.sealAttachment(job.cipher,image.file_id,bytes,meta);await wire({url:`/api/v2/rotations/${job.id}/files/${image.id}`,method:'PUT',data:{file_id:image.file_id,...sealed},timeout:120000});}
    const staged=await wire<{content:crypto.Envelope;metadata:crypto.Envelope}>({url:`/api/v2/rotations/${job.id}/files/${image.id}`,method:'GET'}),opened=await crypto.openAttachment(job.cipher,image.file_id,staged.content),{digest}=await import('./backup-format');
    if(await digest(bytes)!==await digest(opened)||JSON.stringify(meta)!==JSON.stringify(await crypto.openAttachmentMeta(job.cipher,image.file_id,staged.metadata)))throw new Error('轮换附件回读校验失败');opened.fill(0);
   }finally{bytes.fill(0);}
  }
  await wire({url:`/api/v2/rotations/${job.id}/commit`,method:'POST'});clearDecryptedFiles();await rawItem(itemId);
 }
 async function unshare(itemId:number,targetId:number){await wire({url:`/api/v2/items/${itemId}/grants/${targetId}`,method:'DELETE'});await rotate(itemId);}
 return {list,get,create,update,uploadBlob,reminders,saveReminder,share,unshare,rotate,rawItem,decodeItem,finishRestore,
  state:(id:number,state:string)=>wire({url:`/api/v2/items/${id}/state`,method:'POST',data:{state}}),
  preferences:async(id:number,data:{favorite?:boolean})=>decodeItem(await wire<ItemWire>({url:`/api/v2/items/${id}/preferences`,method:'PUT',data:{favorite:Boolean(data.favorite)}})),
  removeImage:async(itemId:number,imageId:number)=>{if((await rawItem(itemId) as any).rotation_due)await rotate(itemId);return wire<void>({url:`/api/v2/items/${itemId}/files/${imageId}`,method:'DELETE'});},
  purge:(id:number)=>wire<{ok:boolean}>({url:`/api/v2/items/${id}`,method:'DELETE'}),
  completeReminder:(id:number)=>wire({url:`/api/v2/reminders/${id}/complete`,method:'POST'}),
  deleteReminder:(id:number)=>wire<void>({url:`/api/v2/reminders/${id}`,method:'DELETE'})};
}
