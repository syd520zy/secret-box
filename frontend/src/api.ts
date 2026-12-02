import { API_BASE, type Category } from "./config";

export interface User { id: number; username: string; display_name: string }
export interface ImageInfo { id: number; file_name: string; url: string }
export interface CustomField { id: string; label: string; kind: "text" | "hidden" | "date"; value: string }
export interface Item {
  id: number; owner_id: number; category: Category; title: string;
  data: Record<string, string>; images: ImageInfo[]; security_level: number;
  archived_at?: string; deleted_at?: string; created_at: string; updated_at: string;
  is_owner: boolean; shared_with: Array<{ target_id: number; display_name: string; permission: string }>;
  can_edit: boolean; can_archive: boolean; can_delete: boolean;
  custom_fields: CustomField[];
  replayed?: boolean;
}
export interface Reminder { id: number; item_id?: number; title: string; event_date: string; advance_days: number; repeat_rule: string; enabled: number; completed_at?: string; days_left: number; due: boolean; item_title?: string }
export interface FamilyMember { id: number; member_id: number; username: string; display_name: string; relationship: string }
export interface OcrResult { texts: string[]; fields: Record<string, string>; confidence: number }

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
        reject(new Error((response.data as { detail?: string })?.detail || "请求失败"));
      }, fail: () => reject(new Error("无法连接服务，请检查网络连接后重试")),
    });
  });
}

function upload<T>(url: string, filePath: string, timeout = 15000, requestId?: string): Promise<T> {
  return new Promise((resolve, reject) => uni.uploadFile({
    url: `${API_BASE}${url}`, filePath, name: "file", header: { Authorization: `Bearer ${getToken()}` },
    timeout,
    formData: requestId ? { request_id: requestId } : {},
    success: (response) => {
      let body: any = {}; try { body = JSON.parse(response.data); } catch { /* empty */ }
      if (response.statusCode >= 200 && response.statusCode < 300) resolve(body as T);
      else reject(new Error(body.detail || "文件处理失败"));
    }, fail: () => reject(new Error("上传未完成，请检查网络连接后重试")),
  }));
}

export const api = {
  login(username: string, password: string) { return request<{ token: string; user: User }>({ url: "/api/auth/login", method: "POST", data: { username, password } }); },
  me() { return request<User>({ url: "/api/auth/me", method: "GET" }); },
  logout() { return request<void>({ url: "/api/auth/logout", method: "POST" }); },
  dashboard() { return request<{ counts: Record<string, number>; reminders: Reminder[]; unread_notifications: number }>({ url: "/api/dashboard", method: "GET" }); },
  list(category?: Category, state = "active", q = "") { const params = [`state=${state}`, `q=${encodeURIComponent(q)}`]; if (category) params.push(`category=${category}`); return request<Item[]>({ url: `/api/items?${params.join("&")}`, method: "GET" }); },
  get(id: number) { return request<Item>({ url: `/api/items/${id}`, method: "GET" }); },
  create(payload: Pick<Item, "category" | "title" | "data" | "security_level"> & { custom_fields?: CustomField[]; request_id?: string }) { return request<Item>({ url: "/api/items", method: "POST", data: payload }); },
  update(id: number, payload: Pick<Item, "category" | "title" | "data" | "security_level"> & { custom_fields?: CustomField[] }) { return request<Item>({ url: `/api/items/${id}`, method: "PUT", data: payload }); },
  remove(id: number) { return request<void>({ url: `/api/items/${id}`, method: "DELETE" }); },
  restore(id: number) { return request({ url: `/api/items/${id}/restore`, method: "POST" }); },
  archive(id: number) { return request({ url: `/api/items/${id}/archive`, method: "POST" }); },
  reveal(id: number, password: string) { return request<Item>({ url: `/api/items/${id}/reveal`, method: "POST", data: { password } }); },
  uploadImage(id: number, path: string, requestId?: string) { return upload<ImageInfo>(`/api/items/${id}/images`, path, 15000, requestId); },
  removeImage(itemId: number, imageId: number) { return request<void>({ url: `/api/items/${itemId}/images/${imageId}`, method: "DELETE" }); },
  recognizeDocument(path: string) { return upload<OcrResult>("/api/ocr/document", path, 120000); },
  reminders() { return request<Reminder[]>({ url: "/api/reminders", method: "GET" }); },
  saveReminder(data: any, id?: number) { return request<{ id?: number; ok?: boolean }>({ url: id ? `/api/reminders/${id}` : "/api/reminders", method: id ? "PUT" : "POST", data }); },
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
