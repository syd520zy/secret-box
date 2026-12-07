import {api,wireRequest,forgetVault,refreshVault,type Item} from '../api';
import * as crypto from './vault-crypto';
import {digest} from './backup-format';

interface Inventory {items:number[];reminders:any[];folders:any[];staged_items:number;staged_files:number;staged_reminders:number}
export async function prepareMigration(password:string){
 await api.reauth(password);const current=await wireRequest<{state:string;profile:crypto.VaultProfile|null}>({url:'/api/v2/vault/profile',method:'GET'});
 if(current.state==='active')throw new Error('此账户已经使用客户端加密');
 if(current.state==='migrating'){
  crypto.configureProfile(current.profile!);await crypto.unlock(password);const next=await crypto.rotateRecovery();
  await wireRequest({url:'/api/v2/migration/recovery',method:'PUT',data:{profile:next.profile,recovery_credential:next.recovery_credential}});crypto.getProfile()!.recovery_key=next.profile.recovery_key;return next.recovery_key;
 }
 const next=await crypto.createProfile(password),folders=await api.folders();
 if(folders.length)next.profile.organization=await crypto.encryptAccount({folders:folders.map(f=>({key:String(f.id),name:f.name}))},'organization');
 await wireRequest({url:'/api/v2/migration/begin',method:'POST',data:{profile:next.profile,credential:next.credential,recovery_credential:next.recovery_credential}});
 await refreshVault();
 return next.recovery_key;
}
export async function stageMigration(password:string,progress:(value:string)=>void,cancelled:()=>boolean){
 await api.reauth(password);const current=await wireRequest<{profile:crypto.VaultProfile}>({url:'/api/v2/vault/profile',method:'GET'});crypto.configureProfile(current.profile);await crypto.unlock(password);
 const inventory=await wireRequest<Inventory>({url:'/api/v2/migration',method:'GET'});
 const check=()=>{if(cancelled())throw new Error('迁移已暂停；下次可验证密码后继续');};
 for(let index=0;index<inventory.items.length;index++){
  check();const id=inventory.items[index];progress(`正在设备上加密并核对资料 ${index+1}/${inventory.items.length}`);
  const source=await wireRequest<{item:Item;stamp:string;staged:crypto.ItemCipher|null}>({url:`/api/v2/migration/items/${id}`,method:'GET'}),value={title:source.item.title,data:source.item.data,custom_fields:source.item.custom_fields||[],backup_key:source.item.backup_key,backup_complete:true};
  const cipher=source.staged||await crypto.sealItem(value),opened=await crypto.openItem<typeof value>(cipher);
  if(JSON.stringify(opened)!==JSON.stringify(value))throw new Error('资料加密回读校验失败');
  if(!source.staged)await wireRequest({url:`/api/v2/migration/items/${id}`,method:'PUT',data:{category:source.item.category,cipher,source_stamp:source.stamp}});
  for(const image of source.item.images){
   check();const response=await fetch('/api/v2/migration/files/'+image.id,{credentials:'include'});if(!response.ok)throw new Error('原附件读取失败');const bytes=new Uint8Array(await response.arrayBuffer());
   const old=await wireRequest<{file_id:string;metadata:crypto.Envelope;content:crypto.Envelope}|null>({url:`/api/v2/migration/files/${image.id}/staged`,method:'GET'}),file_id=old?.file_id||globalThis.crypto.randomUUID(),sealed=old||await crypto.sealAttachment(cipher,file_id,bytes,{file_name:image.file_name,content_type:image.content_type,size:bytes.length});
   try{
    const read=await crypto.openAttachment(cipher,file_id,sealed.content),meta=await crypto.openAttachmentMeta<any>(cipher,file_id,sealed.metadata);
    if(read.length!==bytes.length||await digest(read)!==await digest(bytes)||meta.file_name!==image.file_name||meta.size!==bytes.length)throw new Error('附件加密回读校验失败');read.fill(0);check();
    if(!old)await wireRequest({url:`/api/v2/migration/files/${image.id}`,method:'PUT',data:{file_id,content:sealed.content,metadata:sealed.metadata},timeout:120000});
   }finally{bytes.fill(0);}
  }
 }
 for(const reminder of inventory.reminders){check();progress('正在设备上加密并核对提醒');const id=globalThis.crypto.randomUUID(),value={title:reminder.title},envelope=await crypto.encryptAccount(value,'reminder/'+id);if(JSON.stringify(await crypto.decryptAccount(envelope,'reminder/'+id))!==JSON.stringify(value))throw new Error('提醒回读校验失败');await wireRequest({url:'/api/v2/migration/reminders/'+reminder.id,method:'PUT',data:envelope});}
 return wireRequest<Inventory>({url:'/api/v2/migration',method:'GET'});
}
export async function commitMigration(password:string){await api.reauth(password);await wireRequest({url:'/api/v2/migration/commit',method:'POST',data:{recovery_saved:true,backup_verified:true}});await forgetVault();uni.removeStorageSync('user');uni.reLaunch({url:'/pages/login/login'});}
