import { API_BASE, type Category } from "./config";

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
}
export interface Reminder { id: number; item_id?: number; title: string; event_date: string; advance_days: number; repeat_rule: string; enabled: number; completed_at?: string; days_left: number; due: boolean; item_title?: string; paused: boolean; item_state: "active" | "archived" | "trash" }
export interface FamilyMember { id: number; member_id: number; username: string; display_name: string; relationship: string }
export interface OcrResult { texts: string[]; fields: Record<string, string>; confidence: number }
export interface DraftAttachment { name: string; content_type: string; base64: string }
export interface IntakeDraft { category: Category; title: string; data: Record<string,string>; source: string; warnings: string[]; attachments: DraftAttachment[] }
export interface IntakeResult { records: IntakeDraft[]; warnings: string[] }

async function sendForm<T>(url:string,form:FormData):Promise<T> {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),240000);
  try {
    const response=await fetch(`${API_BASE}${url}`,{method:'POST',headers:{Authorization:`Bearer ${getToken()}`},body:form,signal:controller.signal});
    const body=await response.json();
    if(response.status===401){uni.removeStorageSync('token');uni.removeStorageSync('user');uni.reLaunch({url:'/pages/login/login'});}
    if(!response.ok)throw new Error(errorMessage(body));
    return body as T;
  } finally {clearTimeout(timer);}
}

export function analyzeFile(file:File,text:string,category:string):Promise<IntakeResult> {
  const form=new FormData();form.append('file',file,file.name);form.append('text',text);form.append('category',category);
  return sendForm('/api/intake/analyze',form);
}

export function uploadDraftFile(id:number,file:DraftAttachment,requestId:string):Promise<ImageInfo> {
  const bytes=Uint8Array.from(atob(file.base64),character=>character.charCodeAt(0));
  const form=new FormData();form.append('file',new Blob([bytes],{type:file.content_type}),file.name);form.append('request_id',requestId);
  return sendForm(`/api/items/${id}/images`,form);
}
export interface BackupPreview { token:string;expires_at:string;counts:{items:number;attachments:number;folders:number;reminders:number};duplicates:number;items:Array<{title:string;category:Category;duplicate:boolean;attachments:number;state:string}>;warnings:string[] }
export interface BackupResult { imported:number;skipped:number;reminders:number;replayed?:boolean }

export const getToken = () => String(uni.getStorageSync("token") || "");
export const getUser = (): User | undefined => uni.getStorageSync("user") || undefined;
export const fullImageUrl = (url: string) => `${API_BASE}${url}?token=${encodeURIComponent(getToken())}`;

function request<T>(options: UniApp.RequestOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    const token = getToken();
    uni.request({
      timeout: 15000,
      ...options,
      url: `${API_BASE}${options.url}`,
      header: { ...(options.header || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      success: (response) => {
        if (response.statusCode >= 200 && response.statusCode < 300) return resolve(response.data as T);
        if (response.statusCode === 401 && !options.url.startsWith("/api/auth/login")) {
          uni.removeStorageSync("token"); uni.removeStorageSync("user");
          uni.reLaunch({ url: "/pages/login/login" });
        }
        reject(new Error(errorMessage(response.data)));
      }, fail: () => reject(new Error("无法连接服务，请检查网络连接后重试")),
    });
  });
}

function errorMessage(data: unknown): string {
  if (data instanceof ArrayBuffer) { try { data=JSON.parse(new TextDecoder().decode(data)); } catch { return '请求失败，请稍后重试'; } }
  const detail=(data as {detail?:unknown})?.detail;
  return typeof detail==='string'?detail:Array.isArray(detail)?'填写内容无效，请检查名称、日期、长度和数值范围':'请求失败，请稍后重试';
}

function upload<T>(url: string, filePath: string, timeout = 15000, requestId?: string, onProgress?: (progress: number) => void, extraForm?:Record<string,string>): Promise<T> {
  return new Promise((resolve, reject) => {
    const task = uni.uploadFile({
    url: `${API_BASE}${url}`, filePath, name: "file", header: { Authorization: `Bearer ${getToken()}` },
    timeout,
    formData: {...extraForm,...(requestId ? { request_id: requestId } : {})},
    success: (response) => {
      let body: any = {}; try { body = JSON.parse(response.data); } catch { /* empty */ }
      if (response.statusCode >= 200 && response.statusCode < 300) resolve(body as T);
      else {
        if(response.statusCode===401){uni.removeStorageSync('token');uni.removeStorageSync('user');uni.reLaunch({url:'/pages/login/login'});}
        reject(new Error(errorMessage(body)));
      }
    }, fail: () => reject(new Error("上传未完成，请检查网络连接后重试")),
    });
    if (onProgress) task?.onProgressUpdate?.(result => onProgress(result.progress));
  });
}

export const api = {
  analyzeText(text:string,category='auto') { return request<IntakeResult>({url:'/api/intake/analyze',method:'POST',data:{text,category},header:{'Content-Type':'application/x-www-form-urlencoded'},timeout:240000}); },
  analyzePath(path:string,category='auto') { return upload<IntakeResult>('/api/intake/analyze',path,240000,undefined,undefined,{category}); },
  exportBackup(password:string,passphrase:string){return request<ArrayBuffer>({url:'/api/backups/export',method:'POST',data:{password,passphrase},responseType:'arraybuffer',timeout:120000});},
  previewBackup(path:string,passphrase:string,onProgress?:(progress:number)=>void){return upload<BackupPreview>('/api/backups/preview',path,120000,undefined,onProgress,{passphrase});},
  importBackup(token:string,mode:'skip'|'copy'){return request<BackupResult>({url:'/api/backups/import',method:'POST',data:{token,mode},timeout:120000});},
  inviteFamily(password: string) { return request<{code:string;expires_at:string}>({url:'/api/family/invitations',method:'POST',data:{password}}); },
  joinFamily(data: {username:string;display_name:string;password:string;code:string}) { return request<{token:string;user:User}>({url:'/api/auth/join',method:'POST',data}); },
  accountStatus() { return request<{ needs_setup: boolean }>({ url: "/api/auth/status", method: "GET" }); },
  setup(data: { username: string; display_name: string; password: string }) { return request<{ token: string; user: User }>({ url: "/api/auth/setup", method: "POST", data }); },
  changePassword(current_password: string, new_password: string) { return request<{ ok: boolean }>({ url: "/api/auth/password", method: "POST", data: { current_password, new_password } }); },
  login(username: string, password: string) { return request<{ token: string; user: User }>({ url: "/api/auth/login", method: "POST", data: { username, password } }); },
  me() { return request<User>({ url: "/api/auth/me", method: "GET" }); },
  logout() { return request<void>({ url: "/api/auth/logout", method: "POST" }); },
  dashboard() { return request<{ counts: Record<string, number>; reminders: Reminder[]; unread_notifications: number }>({ url: "/api/dashboard", method: "GET" }); },
  list(category?: Category, state = "active", q = "") { const params = [`state=${state}`, `q=${encodeURIComponent(q)}`]; if (category) params.push(`category=${category}`); return request<Item[]>({ url: `/api/items?${params.join("&")}`, method: "GET" }); },
  get(id: number, includeDeleted = false) { return request<Item>({ url: `/api/items/${id}${includeDeleted ? '?include_deleted=true' : ''}`, method: "GET" }); },
  create(payload: Pick<Item, "category" | "title" | "data" | "security_level"> & { custom_fields?: CustomField[]; request_id?: string }) { return request<Item>({ url: "/api/items", method: "POST", data: payload }); },
  update(id: number, payload: Pick<Item, "category" | "title" | "data" | "security_level"> & { custom_fields?: CustomField[] }) { return request<Item>({ url: `/api/items/${id}`, method: "PUT", data: payload }); },
  remove(id: number) { return request<void>({ url: `/api/items/${id}`, method: "DELETE" }); },
  restore(id: number) { return request({ url: `/api/items/${id}/restore`, method: "POST" }); },
  archive(id: number) { return request({ url: `/api/items/${id}/archive`, method: "POST" }); },
  reveal(id: number, password: string, includeDeleted = false) { return request<Item>({ url: `/api/items/${id}/reveal${includeDeleted ? '?include_deleted=true' : ''}`, method: "POST", data: { password } }); },
  uploadImage(id: number, path: string, requestId?: string, onProgress?: (progress: number) => void) { return upload<ImageInfo>(`/api/items/${id}/images`, path, 15000, requestId, onProgress); },
  folders() { return request<Folder[]>({ url: "/api/folders", method: "GET" }); },
  saveFolder(name: string, id?: number) { return request<Folder>({ url: id ? `/api/folders/${id}` : "/api/folders", method: id ? "PUT" : "POST", data: { name } }); },
  deleteFolder(id: number) { return request<void>({ url: `/api/folders/${id}`, method: "DELETE" }); },
  preferences(id: number, data: { favorite?: boolean; folder_id?: number | null }) { return request<Item>({ url: `/api/items/${id}/preferences`, method: "PUT", data }); },
  batch(ids: number[], action: "move" | "archive" | "trash" | "restore", folder_id?: number | null) { return request<BatchResult>({ url: "/api/items/batch", method: "POST", data: { ids, action, folder_id } }); },
  purge(id: number) { return request<{ ok: boolean }>({ url: `/api/items/${id}/permanent`, method: "DELETE" }); },
  clearTrash() { return request<BatchResult>({ url: "/api/trash/clear", method: "POST" }); },
  removeImage(itemId: number, imageId: number) { return request<void>({ url: `/api/items/${itemId}/images/${imageId}`, method: "DELETE" }); },
  recognizeDocument(path: string, category='document') { return upload<OcrResult>("/api/ocr/document", path, 120000,undefined,undefined,{category}); },
  reminders() { return request<Reminder[]>({ url: "/api/reminders", method: "GET" }); },
  saveReminder(data: any, id?: number) { return request<{ id?: number; ok?: boolean; replayed?: boolean }>({ url: id ? `/api/reminders/${id}` : "/api/reminders", method: id ? "PUT" : "POST", data }); },
  completeReminder(id: number) { return request({ url: `/api/reminders/${id}/complete`, method: "POST" }); },
  deleteReminder(id: number) { return request<void>({ url: `/api/reminders/${id}`, method: "DELETE" }); },
  family() { return request<FamilyMember[]>({ url: "/api/family", method: "GET" }); },
  addFamily(username: string, relationship: string) { return request({ url: "/api/family", method: "POST", data: { username, relationship } }); },
  removeFamily(id: number) { return request<void>({ url: `/api/family/${id}`, method: "DELETE" }); },
  share(itemId: number, targetId: number, permission: string) { return request({ url: `/api/items/${itemId}/shares`, method: "POST", data: { target_id: targetId, permission } }); },
  unshare(itemId: number, targetId: number) { return request<void>({ url: `/api/items/${itemId}/shares/${targetId}`, method: "DELETE" }); },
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
