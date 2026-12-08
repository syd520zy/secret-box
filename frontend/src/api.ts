import { API_BASE, type Category } from "./config";
import {passwordError} from './utils/password-policy';

export interface User { id: number; username: string; display_name: string }
export interface ImageInfo { id: number; file_name: string; url: string; content_type?: string; size?: number }
export interface Folder { id: number; name: string }
export interface BatchResult { succeeded: number[]; failed: Array<{ id: number; message: string }> }
export interface CustomField { id: string; label: string; kind: "text" | "hidden" | "date"; value: string }
export interface Item {
  id: number; owner_id: number; owner_name: string; category: Category; title: string;
  data: Record<string, string>; images: ImageInfo[]; security_level: number;
  archived_at?: string; deleted_at?: string; created_at: string; updated_at: string;
  is_owner: boolean; shared_with: Array<{ target_id: number; display_name: string; permission: string }>;
  can_edit: boolean; can_archive: boolean; can_delete: boolean;
  custom_fields: CustomField[];
  replayed?: boolean;
  favorite: boolean; folder_id: number | null; can_restore: boolean;
  pending_shares?:Array<{target_id:number;display_name:string;permission:string}>;
  backup_complete?:boolean;
  backup_key?:string;
}
export interface Reminder { id: number; item_id?: number; title: string; event_date: string; advance_days: number; repeat_rule: string; enabled: number; completed_at?: string; days_left: number; due: boolean; item_title?: string; paused: boolean; item_state: "active" | "archived" | "trash" }
export interface FamilyMember { id: number; member_id: number; username: string; display_name: string; relationship: string }
export interface OcrResult { texts: string[]; fields: Record<string, string>; confidence: number }
export interface AuthResult { user?:User; csrf_token?:string; mfa_required?:boolean; challenge?:string; recovery_key?:string }
let csrfToken='';
let vaultState:'legacy'|'active'|'migrating'='legacy';
let initialized:Promise<void>|undefined;
let pendingMaterial:Awaited<ReturnType<typeof import('./utils/vault-crypto')['passwordMaterial']>>|undefined;
let encryptedService:ReturnType<typeof import('./utils/encrypted-api')['encryptedAPI']>|undefined;
export async function initializeVault(){
  if(!getUser())return;
  if(!initialized)initialized=request<{state:typeof vaultState;profile:import('./utils/vault-crypto').VaultProfile|null}>({url:'/api/v2/vault/profile',method:'GET'}).then(async result=>{vaultState=result.state;const crypto=await import('./utils/vault-crypto');crypto.configureProfile(result.profile||undefined);}).catch(error=>{initialized=undefined;throw error;});
  return initialized;
}
export async function encrypted(){if(!encryptedService)encryptedService=(await import('./utils/encrypted-api')).encryptedAPI(request);return encryptedService;}
export async function vaultMode(){await initializeVault();return vaultState;}
export async function refreshVault(){initialized=undefined;await initializeVault();return vaultState;}
export async function forgetVault(){initialized=undefined;vaultState='legacy';pendingMaterial=undefined;csrfToken='';encryptedService=undefined;(await import('./utils/vault-crypto')).forget();(await import('./utils/encrypted-api')).resetEncryptedState();signedOut();}
function signedOut(){pendingMaterial=undefined;if(typeof document!=='undefined')document.dispatchEvent(new Event('vault-signed-out'));}
async function withVault<T>(legacy:()=>Promise<T>,secure:()=>Promise<T>):Promise<T>{
  await initializeVault();
  if(vaultState==='active'){
    if(!(await import('./utils/vault-crypto')).isUnlocked()){lockRequired();throw new Error('资料库已锁定，请解锁');}
    return secure();
  }
  return legacy();
}
async function credentialFor(password:string){await initializeVault();if(vaultState!=='active')return password;const crypto=await import('./utils/vault-crypto');await crypto.unlock(password);return crypto.authCredential();}
async function finishAuthentication(result:AuthResult){
  if(!result.user)return result;
  uni.setStorageSync('user',result.user);initialized=undefined;await initializeVault();
  if(pendingMaterial){await (await import('./utils/vault-crypto')).unlockMaterial(pendingMaterial);pendingMaterial=undefined;}
  if(typeof document!=='undefined')document.dispatchEvent(new Event('vault-authenticated'));return result;
}
async function enroll(data:{username:string;display_name:string;password:string;code?:string}):Promise<AuthResult>{
  const invalid=passwordError(data.password);if(invalid)throw new Error(invalid);
  const crypto=await import('./utils/vault-crypto'),generated=await crypto.createProfile(data.password);
  const sealedRecovery=await crypto.encryptAccount(generated.recovery_key,'pending-recovery');
  pendingMaterial=await crypto.passwordMaterial(data.password,generated.profile.salt);
  try{const result=await request<AuthResult>({url:'/api/v2/auth/register',method:'POST',data:{username:data.username,display_name:data.display_name,code:data.code||'',profile:generated.profile,credential:generated.credential,recovery_credential:generated.recovery_credential}});if(result.user)uni.setStorageSync('pending-recovery:'+result.user.username,sealedRecovery);
    return {...await finishAuthentication(result),recovery_key:generated.recovery_key};}catch(error){crypto.forget();pendingMaterial=undefined;throw error;}
}
function sessionHeaders(){return {'X-AXB-Client':'h5',...(csrfToken?{'X-CSRF-Token':csrfToken}:{})};}
function lockRequired(){if(typeof document!=='undefined')document.dispatchEvent(new Event('vault-locked'));}
async function ensureCsrf(url:string,method='GET'){
  if(method==='GET'||csrfToken||url.startsWith('/api/auth/')||url.endsWith('/mfa/login')||!getUser())return;
  await request({url:'/api/v2/security/status',method:'GET'});
}
export interface DraftAttachment { name: string; content_type: string; base64: string }
export interface IntakeDraft { category: Category; title: string; data: Record<string,string>; source: string; warnings: string[]; attachments: DraftAttachment[] }
export interface IntakeResult { records: IntakeDraft[]; warnings: string[] }

async function sendForm<T>(url:string,form:FormData):Promise<T> {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),240000);
  try {
    await ensureCsrf(url,'POST');
    const response=await fetch(`${API_BASE}${url}`,{method:'POST',headers:sessionHeaders(),credentials:'include',body:form,signal:controller.signal});
    const body=await response.json();
    if(response.status===401){uni.removeStorageSync('token');uni.removeStorageSync('user');uni.reLaunch({url:'/pages/login/login'});}
    if(response.status===401)signedOut();
    if(!response.ok)throw new Error(errorMessage(body));
    return body as T;
  } finally {clearTimeout(timer);}
}

export async function analyzeFile(file:File,text:string,category:string,progress?:(value:string)=>void):Promise<IntakeResult> {
  return (await import('./utils/local-intake')).analyzeFile(file,text,category,progress);
}

export function uploadDraftFile(id:number,file:DraftAttachment,requestId:string):Promise<ImageInfo> {
  const bytes=Uint8Array.from(atob(file.base64),character=>character.charCodeAt(0));
  const form=new FormData();form.append('file',new Blob([bytes],{type:file.content_type}),file.name);form.append('request_id',requestId);
  return withVault(()=>sendForm(`/api/items/${id}/images`,form),async()=>(await encrypted()).uploadBlob(id,new Blob([bytes],{type:file.content_type}),file.name,requestId));
}
export interface BackupPreview { token:string;expires_at:string;counts:{items:number;attachments:number;folders:number;reminders:number};duplicates:number;items:Array<{title:string;category:Category;duplicate:boolean;attachments:number;state:string}>;warnings:string[] }
export interface BackupResult { imported:number;skipped:number;reminders:number;replayed?:boolean }

export const getUser = (): User | undefined => uni.getStorageSync("user") || undefined;
export const fullImageUrl = (url: string) => url.startsWith('blob:')?url:`${API_BASE}${url}`;

function request<T>(options: UniApp.RequestOptions): Promise<T> {
  return ensureCsrf(String(options.url),options.method).then(()=>new Promise((resolve, reject) => {
    uni.request({
      timeout: 15000,
      ...options,
      url: `${API_BASE}${options.url}`,
      withCredentials:true,
      header: { ...(options.header || {}), ...sessionHeaders() },
      success: (response) => {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          const body=response.data as any;if(body?.csrf_token)csrfToken=body.csrf_token;
          return resolve(response.data as T);
        }
        if(response.statusCode===423)lockRequired();
        if (response.statusCode === 401 && !['/api/auth/login','/api/v2/auth/login','/api/v2/security/mfa/login'].some(url=>options.url.startsWith(url))) {
          uni.removeStorageSync("token"); uni.removeStorageSync("user");
          signedOut();
          uni.reLaunch({ url: "/pages/login/login" });
        }
        reject(new Error(errorMessage(response.data)));
      }, fail: () => reject(new Error("无法连接服务，请检查网络连接后重试")),
    });
  }));
}

export const wireRequest=request;
function errorMessage(data: unknown): string {
  if (data instanceof ArrayBuffer) { try { data=JSON.parse(new TextDecoder().decode(data)); } catch { return '请求失败，请稍后重试'; } }
  const detail=(data as {detail?:unknown})?.detail;
  return typeof detail==='string'?detail:Array.isArray(detail)?'填写内容无效，请检查名称、日期、长度和数值范围':'请求失败，请稍后重试';
}

function upload<T>(url: string, filePath: string, timeout = 15000, requestId?: string, onProgress?: (progress: number) => void, extraForm?:Record<string,string>): Promise<T> {
  return ensureCsrf(url,'POST').then(()=>new Promise((resolve, reject) => {
    const task = uni.uploadFile({
    url: `${API_BASE}${url}`, filePath, name: "file", header: sessionHeaders(),
    timeout,
    formData: {...extraForm,...(requestId ? { request_id: requestId } : {})},
    success: (response) => {
      let body: any = {}; try { body = JSON.parse(response.data); } catch { /* empty */ }
      if (response.statusCode >= 200 && response.statusCode < 300) resolve(body as T);
      else {
        if(response.statusCode===401){uni.removeStorageSync('token');uni.removeStorageSync('user');uni.reLaunch({url:'/pages/login/login'});}
        if(response.statusCode===401)signedOut();
        reject(new Error(errorMessage(body)));
      }
    }, fail: () => reject(new Error("上传未完成，请检查网络连接后重试")),
    });
    if (onProgress) task?.onProgressUpdate?.(result => onProgress(result.progress));
  }));
}

export const api = {
  async analyzeText(text:string,category='auto'):Promise<IntakeResult> {return {records:(await import('./utils/extraction')).extractRecords(text,category),warnings:[]};},
  async analyzePath(path:string,category='auto'):Promise<IntakeResult> {const blob=await (await fetch(path)).blob();return analyzeFile(new File([blob],'扫描件.pdf',{type:blob.type}), '',category);},
  async exportBackup(password:string,passphrase:string){return (await import('./utils/client-backups')).exportBackup(password,passphrase);},
  async previewBackup(path:string,passphrase:string,onProgress?:(progress:number)=>void){return (await import('./utils/client-backups')).previewBackup(path,passphrase,onProgress);},
  async importBackup(token:string,mode:'skip'|'copy'){return (await import('./utils/client-backups')).importBackup(token,mode);},
  async inviteFamily(password: string) { return request<{code:string;expires_at:string}>({url:'/api/family/invitations',method:'POST',data:{password:await credentialFor(password)}}); },
  joinFamily(data: {username:string;display_name:string;password:string;code:string}) { return enroll(data); },
  accountStatus() { return request<{ needs_setup: boolean }>({ url: "/api/auth/status", method: "GET" }); },
  setup(data: { username: string; display_name: string; password: string }) { return enroll(data); },
  async changePassword(current_password: string, new_password: string) {
    const invalid=passwordError(new_password);if(invalid)throw new Error(invalid);
    await initializeVault();if(vaultState!=='active')return request<{ok:boolean}>({url:'/api/auth/password',method:'POST',data:{current_password,new_password}});
    await api.reauth(current_password);const changed=await (await import('./utils/vault-crypto')).changePassword(new_password);const result=await request<{ok:boolean}>({url:'/api/v2/vault/profile',method:'PUT',data:changed});await forgetVault();return result;
  },
  async login(username: string, password: string) {
    try{
    const prelogin=await request<{encrypted:boolean;salt?:string;iterations?:number}>({url:'/api/v2/auth/prelogin?username='+encodeURIComponent(username),method:'GET'});
    if(prelogin.encrypted){pendingMaterial=await (await import('./utils/vault-crypto')).passwordMaterial(password,prelogin.salt!,prelogin.iterations);return finishAuthentication(await request<AuthResult>({url:'/api/v2/auth/login',method:'POST',data:{username,credential:pendingMaterial.credential}}));}
    pendingMaterial=undefined;return finishAuthentication(await request<AuthResult>({url:'/api/auth/login',method:'POST',data:{username,password}}));
    }catch(error){pendingMaterial=undefined;throw error;}
  },
  cancelLogin(){pendingMaterial=undefined;},
  async security(){await initializeVault();const status=await request<{user:User;locked:boolean;csrf_token:string;mfa_enabled:boolean}>({url:'/api/v2/security/status',method:'GET'});if(vaultState==='active'&&!(await import('./utils/vault-crypto')).isUnlocked())status.locked=true;return status;},
  lock(){return request({url:'/api/v2/security/lock',method:'POST'});},
  async unlock(password:string){return request({url:'/api/v2/security/unlock',method:'POST',data:{password:await credentialFor(password)}});},
  async reauth(password:string){return request({url:'/api/v2/security/reauth',method:'POST',data:{password:await credentialFor(password)}});},
  sessions(){return request<Array<{id:string;device:string;current:boolean;created_at:string;last_seen:number;expires_at:string}>>({url:'/api/v2/security/sessions',method:'GET'});},
  revokeSession(id:string){return request({url:`/api/v2/security/sessions/${id}`,method:'DELETE'});},
  revokeOtherSessions(){return request({url:'/api/v2/security/sessions/others',method:'POST'});},
  setupMfa(){return request<{secret:string;uri:string}>({url:'/api/v2/security/mfa/setup',method:'POST'});},
  enableMfa(code:string){return request<{recovery_codes:string[]}>({url:'/api/v2/security/mfa/enable',method:'POST',data:{code}});},
  disableMfa(code:string){return request({url:'/api/v2/security/mfa/disable',method:'POST',data:{code}});},
  async finishMfa(challenge:string,code:string){return finishAuthentication(await request<AuthResult>({url:'/api/v2/security/mfa/login',method:'POST',data:{challenge,code}}));},
  async recoverVault(username:string,recoveryKey:string,password:string,code=''){
    const invalid=passwordError(password);if(invalid)throw new Error(invalid);
    const profile=await request<import('./utils/vault-crypto').VaultProfile>({url:'/api/v2/auth/recovery-profile',method:'POST',data:{username,credential:''}});
    const restored=await (await import('./utils/vault-crypto')).recover(profile,recoveryKey,password);
    await request({url:'/api/v2/auth/recover',method:'POST',data:{username,code,...restored}});await forgetVault();uni.removeStorageSync('user');
  },
  async rotateRecovery(password:string){await api.reauth(password);const changed=await (await import('./utils/vault-crypto')).rotateRecovery();await request({url:'/api/v2/vault/profile',method:'PUT',data:{profile:changed.profile,recovery_credential:changed.recovery_credential}});await forgetVault();uni.removeStorageSync('user');return changed.recovery_key;},
  me() { return request<User>({ url: "/api/auth/me", method: "GET" }); },
  async logout() {try{return await request<void>({ url: "/api/auth/logout", method: "POST" });}finally{await forgetVault();}},
  dashboard() { return request<{ counts: Record<string, number>; reminders: Reminder[]; unread_notifications: number }>({ url: "/api/dashboard", method: "GET" }); },
  list(category?: Category, state = "active", q = "") { const params = [`state=${state}`, `q=${encodeURIComponent(q)}`]; if (category) params.push(`category=${category}`); return withVault(()=>request<Item[]>({ url: `/api/items?${params.join("&")}`, method: "GET" }),async()=>{const matches=(await import('./utils/search')).matchesSearch;return (await (await encrypted()).list(state)).filter(item=>(!category||item.category===category)&&(!q||matches(item,q)));}); },
  get(id: number, includeDeleted = false) { return withVault(()=>request<Item>({ url: `/api/items/${id}${includeDeleted ? '?include_deleted=true' : ''}`, method: "GET" }),async()=>(await encrypted()).get(id)); },
  create(payload: Pick<Item, "category" | "title" | "data" | "security_level"> & { custom_fields?: CustomField[]; request_id?: string }) { return withVault(()=>request<Item>({ url: "/api/items", method: "POST", data: payload }),async()=>(await encrypted()).create(payload)); },
  update(id: number, payload: Pick<Item, "category" | "title" | "data" | "security_level"> & { custom_fields?: CustomField[] }) { return withVault(()=>request<Item>({ url: `/api/items/${id}`, method: "PUT", data: payload }),async()=>(await encrypted()).update(id,payload)); },
  remove(id: number) { return withVault(()=>request<void>({ url: `/api/items/${id}`, method: "DELETE" }),async()=>{await (await encrypted()).state(id,'trash');}); },
  restore(id: number) { return withVault(()=>request({ url: `/api/items/${id}/restore`, method: "POST" }),async()=>(await encrypted()).state(id,'active')); },
  archive(id: number) { return withVault(()=>request({ url: `/api/items/${id}/archive`, method: "POST" }),async()=>(await encrypted()).state(id,'archived')); },
  reveal(id: number, password: string, includeDeleted = false) { return withVault(()=>request<Item>({ url: `/api/items/${id}/reveal${includeDeleted ? '?include_deleted=true' : ''}`, method: "POST", data: { password } }),async()=>{await api.reauth(password);return (await encrypted()).get(id,true);}); },
  uploadImage(id: number, path: string, requestId?: string, onProgress?: (progress: number) => void,filename?:string) { return withVault(()=>upload<ImageInfo>(`/api/items/${id}/images`, path, 15000, requestId, onProgress),async()=>{onProgress?.(0);const result=await (await encrypted()).uploadBlob(id,await (await fetch(path)).blob(),filename||'附件',requestId);onProgress?.(100);return result;}); },
  folders() { return withVault(()=>request<Folder[]>({ url: "/api/folders", method: "GET" }),async()=>[]); },
  saveFolder(name: string, id?: number) { return request<Folder>({ url: id ? `/api/folders/${id}` : "/api/folders", method: id ? "PUT" : "POST", data: { name } }); },
  deleteFolder(id: number) { return request<void>({ url: `/api/folders/${id}`, method: "DELETE" }); },
  preferences(id: number, data: { favorite?: boolean; folder_id?: number | null }) { return withVault(()=>request<Item>({ url: `/api/items/${id}/preferences`, method: "PUT", data }),async()=>(await encrypted()).preferences(id,data)); },
  batch(ids: number[], action: "move" | "archive" | "trash" | "restore", folder_id?: number | null) { return withVault(()=>request<BatchResult>({ url: "/api/items/batch", method: "POST", data: { ids, action, folder_id } }),async()=>{if(ids.length>200||action==='move')throw new Error('仅支持每批最多 200 条归档、删除或恢复');const result:BatchResult={succeeded:[],failed:[]};for(const id of ids){try{await (await encrypted()).state(id,{archive:'archived',trash:'trash',restore:'active'}[action]);result.succeeded.push(id);}catch(error){result.failed.push({id,message:(error as Error).message});}}return result;}); },
  purge(id: number) { return withVault(()=>request<{ok:boolean}>({ url: `/api/items/${id}/permanent`, method: "DELETE" }),async()=>{await (await encrypted()).purge(id);return {ok:true};}); },
  clearTrash() { return withVault(()=>request<BatchResult>({ url: "/api/trash/clear", method: "POST" }),async()=>{const rows=await (await encrypted()).list('trash'),result:BatchResult={succeeded:[],failed:[]};for(const row of rows.filter(row=>row.is_owner)){try{await (await encrypted()).purge(row.id);result.succeeded.push(row.id);}catch(error){result.failed.push({id:row.id,message:(error as Error).message});}}return result;}); },
  removeImage(itemId: number, imageId: number) { return withVault(()=>request<void>({ url: `/api/items/${itemId}/images/${imageId}`, method: "DELETE" }),async()=>(await encrypted()).removeImage(itemId,imageId)); },
  async recognizeDocument(path: string, category='document') {const blob=await (await fetch(path)).blob();return (await import('./utils/local-intake')).recognizeImage(blob,category as Category);},
  reminders() { return withVault(()=>request<Reminder[]>({ url: "/api/reminders", method: "GET" }),async()=>(await encrypted()).reminders()); },
  saveReminder(data: any, id?: number) { return withVault(()=>request<{ id?: number; ok?: boolean; replayed?: boolean }>({ url: id ? `/api/reminders/${id}` : "/api/reminders", method: id ? "PUT" : "POST", data }),async()=>(await encrypted()).saveReminder(data,id)); },
  completeReminder(id: number) { return withVault(()=>request({ url: `/api/reminders/${id}/complete`, method: "POST" }),async()=>(await encrypted()).completeReminder(id)); },
  deleteReminder(id: number) { return withVault(()=>request<void>({ url: `/api/reminders/${id}`, method: "DELETE" }),async()=>(await encrypted()).deleteReminder(id)); },
  family() { return request<FamilyMember[]>({ url: "/api/family", method: "GET" }); },
  addFamily(username: string, relationship: string) { return request({ url: "/api/family", method: "POST", data: { username, relationship } }); },
  removeFamily(id: number) { return withVault(()=>request<void>({ url: `/api/family/${id}`, method: "DELETE" }),async()=>{const service=await encrypted();await request<void>({url:`/api/v2/family/${id}`,method:'DELETE'});for(const item of (await Promise.all(['active','archived','trash'].map(state=>service.list(state)))).flat().filter(i=>i.is_owner&&(i as any).rotation_due))await service.rotate(item.id);}); },
  share(itemId: number, targetId: number, permission: string) { return withVault(()=>request({ url: `/api/items/${itemId}/shares`, method: "POST", data: { target_id: targetId, permission } }),async()=>(await encrypted()).share(itemId,targetId,permission)); },
  unshare(itemId: number, targetId: number) { return withVault(()=>request<void>({ url: `/api/items/${itemId}/shares/${targetId}`, method: "DELETE" }),async()=>(await encrypted()).unshare(itemId,targetId)); },
  emergency() { return request<any>({ url: "/api/emergency", method: "GET" }); },
  saveEmergency(data: any) { return request({ url: "/api/emergency/rules", method: "POST", data }); },
  requestEmergency(id: number) { return request({ url: `/api/emergency/rules/${id}/request`, method: "POST" }); },
  rejectEmergency(id: number) { return request({ url: `/api/emergency/requests/${id}/reject`, method: "POST" }); },
  confirmSafe() { return request({ url: "/api/emergency/safe", method: "POST" }); },
  notifications() { return request<any[]>({ url: "/api/notifications", method: "GET" }); },
  readNotifications() { return request({ url: "/api/notifications/read", method: "POST" }); },
  audit() { return request<any[]>({ url: "/api/audit", method: "GET" }); },
  exportData() { return request<any>({ url: "/api/export", method: "GET" }); },
};
