import {api,encrypted,vaultMode,wireRequest,getUser,type Item,type BackupPreview,type BackupResult} from '../api';
import * as crypto from './vault-crypto';
import {packBackup,unpackBackup,digest,type BackupManifest,type BackupItem} from './backup-format';

let preview: {token:string;expires:number;data:Awaited<ReturnType<typeof unpackBackup>>;mode?:string;result?:BackupResult}|undefined;
export function clearBackup(){preview?.data.dispose?.();preview=undefined;}
async function records(){return (await Promise.all(['active','archived','trash'].map(state=>api.list(undefined,state)))).flat().filter(item=>item.is_owner);}
export async function exportBackup(password:string,passphrase:string){
 await api.reauth(password);const mode=await vaultMode(),files=new Map<string,string>(),source:Item[]=[],manifest:BackupManifest={format:'anxinxia',version:2,exported_at:new Date().toISOString(),items:[],folders:[],reminders:[]};
 let reminders:any[]=[];
 if(mode==='migrating'){
  const status=await wireRequest<any>({url:'/api/v2/migration',method:'GET'});reminders=status.reminders;manifest.folders=status.folders.map((f:any)=>({key:String(f.id),name:f.name}));
  for(const id of status.items){const row=await wireRequest<{item:Item}>({url:'/api/v2/migration/items/'+id,method:'GET'});source.push(row.item);}
 }else{for(const item of await records())source.push(await (mode==='active'?(await encrypted()).get(item.id,true):api.reveal(item.id,password,true)));reminders=await api.reminders();if(mode==='legacy')manifest.folders=(await api.folders()).map(f=>({key:String(f.id),name:f.name}));else if(crypto.getProfile()?.organization){const organization=await crypto.decryptAccount<{folders:any[]}>(crypto.getProfile()!.organization!,'organization');manifest.folders=organization.folders||[];}}
 const mapping=new Map<number,string>();
 for(const item of source){
  const key=(item as any).backup_key||(item as any).cipher?.crypto_id||`legacy:${getUser()!.id}:${item.id}:${item.created_at}`;mapping.set(item.id,key);
  const stored:BackupItem={key,category:item.category,title:item.title,data:item.data,custom_fields:item.custom_fields||[],security_level:item.security_level,created_at:item.created_at,updated_at:item.updated_at,archived_at:item.archived_at,deleted_at:item.deleted_at,favorite:item.favorite,folder:(item as any).folder_key||(item.folder_id?String(item.folder_id):null),files:[]};
  for(const image of item.images){
   const entry='files/'+globalThis.crypto.randomUUID()+'.gcm',url=mode==='migrating'?'/api/v2/migration/files/'+image.id:image.url;
   const bytes=new Uint8Array(await (await fetch(url,{credentials:'include'})).arrayBuffer());files.set(entry,url);stored.files.push({entry,file_name:image.file_name,content_type:image.content_type||'application/octet-stream',size:bytes.length,sha256:await digest(bytes)});bytes.fill(0);
  }manifest.items.push(stored);
 }
 manifest.reminders=reminders.map(r=>({key:r.backup_key||`reminder:${crypto.getProfile()?.crypto_id||getUser()!.id}:${r.id}`,item:mapping.get(r.item_id)||null,title:r.title,event_date:r.event_date,advance_days:r.advance_days,repeat_rule:r.repeat_rule,enabled:Boolean(r.enabled),completed_at:r.completed_at||null}));
 const bytes=await packBackup(manifest,async entry=>new Uint8Array(await (await fetch(files.get(entry)!,{credentials:'include'})).arrayBuffer()),passphrase);
 // A second independent read verifies the downloaded format before returning bytes.
 const verified=await unpackBackup(bytes.slice(),passphrase);verified.dispose?.();return new Uint8Array(bytes).buffer;
}
export async function previewBackup(path:string,passphrase:string,progress?:(value:number)=>void):Promise<BackupPreview>{
 clearBackup();progress?.(0);const bytes=new Uint8Array(await (await fetch(path)).arrayBuffer()),data=await unpackBackup(bytes,passphrase),existing=new Set((await records()).filter(i=>(i as any).backup_complete!==false).map(i=>(i as any).backup_key||(i as any).cipher?.crypto_id));
 preview={token:globalThis.crypto.randomUUID(),expires:Date.now()+1800000,data};progress?.(100);
 return {token:preview.token,expires_at:new Date(preview.expires).toISOString(),counts:{items:data.manifest.items.length,attachments:data.manifest.items.reduce((n,i)=>n+i.files.length,0),folders:data.manifest.folders.length,reminders:data.manifest.reminders.length},duplicates:data.manifest.items.filter(i=>existing.has(i.key)).length,items:data.manifest.items.slice(0,50).map(i=>({title:i.title,category:i.category,duplicate:existing.has(i.key),attachments:i.files.length,state:i.deleted_at?'trash':i.archived_at?'archived':'active'})),warnings:[...(data.legacy?['旧 JSON 不含附件；无法恢复缺失原件。']:[]),'备份与口令只在当前设备处理。账户、会话及共享授权不会导入。','校验结果只在当前页面保留 30 分钟；锁定后需要重新选择备份。']};
}
export async function importBackup(token:string,mode:'skip'|'copy'):Promise<BackupResult>{
 if(!preview||preview.token!==token||preview.expires<Date.now())throw new Error('预览已过期，请重新选择备份');
 if(await vaultMode()!=='active')throw new Error('请先完成客户端加密迁移，再导入备份');
 if(preview.mode&&preview.mode!==mode)throw new Error('已开始导入，请保持原有重复处理方式重试');
 if(preview.result)return {...preview.result,replayed:true};preview.mode=mode;
 const {manifest,file}=preview.data,service=await encrypted(),existing=await records(),mapping=new Map<string,number>();let imported=0,skipped=0,reminders=0;
 const folderKeys=new Map<string,string>();
 if(manifest.folders.length){
  const old=crypto.getProfile()?.organization?await crypto.decryptAccount<{folders:Array<{key:string;name:string}>}>(crypto.getProfile()!.organization!,'organization'):{folders:[]},folders=[...old.folders];
  for(const source of manifest.folders){let folder=folders.find(f=>f.name.trim().toLocaleLowerCase()===source.name.trim().toLocaleLowerCase());if(!folder){folder={key:'folder:'+await digest(new TextEncoder().encode(source.name.trim().toLocaleLowerCase())),name:source.name};folders.push(folder);}folderKeys.set(source.key,folder.key);}
  const organization=await crypto.encryptAccount({folders},'organization');await wireRequest({url:'/api/v2/vault/organization',method:'PUT',data:organization});crypto.getProfile()!.organization=organization;
 }
 for(const source of manifest.items){
  const backup_key=mode==='copy'?`${token}:${source.key}`:source.key;
  let item=existing.find(i=>(i as any).backup_key===backup_key||(i as any).cipher?.crypto_id===backup_key);
  if(item&&(item as any).backup_complete!==false){mapping.set(source.key,item.id);skipped++;continue;}
  if(!item)item=await service.create({...source,folder:source.folder?folderKeys.get(source.folder):null,backup_key,backup_complete:false,request_id:'restore:'+await digest(new TextEncoder().encode(backup_key))});
  item=await service.get(item.id,true);mapping.set(source.key,item.id);
  for(const f of source.files){
   if(item.images.some(i=>(i as any).backup_entry===f.entry))continue;
   const bytes=await file(f.entry);try{await service.uploadBlob(item.id,new Blob([new Uint8Array(bytes)],{type:f.content_type}),f.file_name,`restore:${item.id}:${f.entry}`,{backup_entry:f.entry});}finally{bytes.fill(0);}
  }
  await service.finishRestore(item.id,{created_at:source.created_at,updated_at:source.updated_at,archived_at:source.archived_at||null,deleted_at:source.deleted_at||null,favorite:Boolean(source.favorite)},source.folder?folderKeys.get(source.folder)||null:null);imported++;
 }
 const existingReminders=await service.reminders();
 for(const source of manifest.reminders){
  // The server receipt binds a stable encrypted request, including retry after a lost response.
  const idempotence='restore-reminder:'+await digest(new TextEncoder().encode((mode==='copy'?token:'')+source.key));
  const backup_key=(mode==='copy'?token+':':'')+source.key;
  if(existingReminders.some(r=>((r as any).backup_key||`reminder:${crypto.getProfile()!.crypto_id}:${r.id}`)===backup_key))continue;
  await service.saveReminder({...source,backup_key,item_id:mapping.get(source.item)||null,request_id:idempotence});
  reminders++;
 }
 return preview.result={imported,skipped,reminders};
}
