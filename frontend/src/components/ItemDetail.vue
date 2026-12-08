<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { onHide } from "@dcloudio/uni-app";
import { api, fullImageUrl, type FamilyMember, type Item, type Reminder } from "../api";
import { fileSize, isImage } from "../utils/attachments";
import { categories, fields } from "../config";
import { isSensitive, safeWebsite } from "../utils/credentials";
import PasswordPrompt from "./PasswordPrompt.vue";
import AppIcon from "./AppIcon.vue";

const props = defineProps<{ itemId: number; deleted?: boolean }>();
const emit = defineEmits<{ changed: []; organized: [] }>();
const itemId = computed(() => props.itemId);
const loading = ref(false);
const showSharing=ref(false),showMoreActions=ref(false);
const error = ref("");
const item = ref<Item>();
const revealPassword = ref(false);
const showVerification = ref(false);
const verificationError = ref("");
const verifying = ref(false);
const pendingCopy = ref<string>();
const family = ref<FamilyMember[]>([]);
const selectedMember = ref(0);
const permission = ref("view");
const organizing = ref(false);
const relatedReminders = ref<Reminder[]>([]);
const remindersError = ref("");
const categoryInfo = computed(() => item.value ? categories[item.value.category] : null);
const itemFields = computed(() => item.value ? fields[item.value.category] : []);
let verificationVersion = 0;
onHide(hideSensitive);
function hideSensitive() {
  verificationVersion++;
  if (item.value) {
    for (const key of Object.keys(item.value.data)) if (isSensitive(item.value.category, key) && item.value.data[key]) item.value.data[key] = "••••••••";
    for (const field of item.value.custom_fields) if (field.kind === "hidden" && field.value) field.value = "••••••••";
  }
  revealPassword.value = false; showVerification.value = false; pendingCopy.value = undefined; verifying.value = false;
}

watch(itemId, loadItem, { immediate: true });

async function loadItem() {
  const id = itemId.value;
  if (!id) return;
  hideSensitive();
  loading.value = true;
  error.value = "";
  item.value = undefined;
  revealPassword.value = false;
  try {
    const loaded = await api.get(id, props.deleted);
    if (id !== itemId.value) return;
    item.value = loaded;
    if (loaded.is_owner) {
      family.value = await api.family().catch(() => []);
      if (id !== itemId.value) return;
      selectedMember.value = family.value[0]?.member_id || 0;
    }
    relatedReminders.value = []; remindersError.value = "";
    if (loaded.is_owner && !loaded.deleted_at) {
      try { const result = await api.reminders(); if (id === itemId.value) relatedReminders.value = result.filter(entry => entry.item_id === id); }
      catch (cause) { if (id === itemId.value) remindersError.value = (cause as Error).message; }
    }
  } catch (cause) {
    if (id === itemId.value) error.value = (cause as Error).message;
  } finally {
    if (id === itemId.value) loading.value = false;
  }
}

function displayValue(key: string, value: string) {
  if (key === "password" && !revealPassword.value) return "••••••••";
  return value || "未填写";
}

function reveal() {
  if (revealPassword.value && item.value) {
    hideSensitive();
    return;
  }
  verificationError.value = ""; pendingCopy.value = undefined; showVerification.value = true;
}

async function verify(password: string) {
  if (verifying.value) return;
  verifying.value = true;
  const version = verificationVersion;
  try {
    const id = itemId.value;
    const result = await api.reveal(id, password, props.deleted);
    if (id !== itemId.value || version !== verificationVersion) return;
    item.value = result; revealPassword.value = true; showVerification.value = false;
    if (pendingCopy.value) {
      const value = pendingCopy.value.startsWith("custom:") ? result.custom_fields.find(field => field.id === pendingCopy.value?.slice(7))?.value : result.data[pendingCopy.value];
      if (value) copyValue(value);
      pendingCopy.value = undefined;
    }
  } catch (error) { if (version === verificationVersion) verificationError.value = (error as Error).message; }
  finally { if (version === verificationVersion) verifying.value = false; }
}

function copyField(key: string, value: string, hidden = false) {
  if (!value) return;
  if (hidden && !revealPassword.value) {
    pendingCopy.value = key; verificationError.value = ""; showVerification.value = true; return;
  }
  copyValue(value);
}

function copyValue(value: string) {
  uni.setClipboardData({ data: value, fail: () => uni.showToast({ title: "复制失败，请手动选择内容复制", icon: "none" }) });
}

function openWebsite(value: string) {
  const url = safeWebsite(value);
  if (!url) return uni.showToast({ title: "网址无效，仅支持 http 和 https", icon: "none" });
  // #ifdef H5
  window.open(url, "_blank", "noopener,noreferrer");
  // #endif
}

async function share() {
  if (!selectedMember.value) return uni.showToast({ title: "请先在家庭页添加成员", icon: "none" });
  try { await api.share(itemId.value, selectedMember.value, permission.value); await loadItem(); uni.showToast({ title: "共享成功", icon: "success" }); }
  catch (error) { uni.showToast({ title: (error as Error).message, icon: "none" }); }
}

async function unshare(targetId:number){
  try{await api.unshare(itemId.value,targetId);await loadItem();uni.showToast({title:'共享已撤销',icon:'success'});}
  catch(cause){uni.showToast({title:(cause as Error).message,icon:'none'});}
}

function preview(index: number) {
  if (!item.value) return;
  const file = item.value.images[index];
  if (isImage(file)) {
    const images = item.value.images.filter(isImage);
    uni.previewImage({ current: images.findIndex(image => image.id === file.id), urls: images.map(image => fullImageUrl(image.url)) });
  } else {
    // #ifdef H5
    window.open(fullImageUrl(file.url), "_blank", "noopener,noreferrer");
    // #endif
  }
}

function downloadImage(image: Item["images"][number]) {
  const url = image.url.startsWith('blob:')?image.url:`${fullImageUrl(image.url)}?download=true`;
  // #ifdef H5
  const link=document.createElement('a');link.href=url;link.download=image.file_name;link.rel='noreferrer';link.click();
  return;
  // #endif
  // #ifndef H5
  uni.showLoading({ title: "正在保存" });
  uni.downloadFile({ url, success: (result) => {
    if (result.statusCode !== 200) { uni.hideLoading(); return uni.showToast({ title: "下载失败", icon: "none" }); }
    uni.saveImageToPhotosAlbum({ filePath: result.tempFilePath, success: () => { uni.hideLoading(); uni.showToast({ title: "已保存到相册", icon: "success" }); }, fail: () => { uni.hideLoading(); uni.showToast({ title: "保存失败，请检查相册权限", icon: "none" }); } });
  }, fail: () => { uni.hideLoading(); uni.showToast({ title: "下载失败", icon: "none" }); } });
  // #endif
}

function editItem() {
  uni.navigateTo({ url: `/pages/edit/edit?id=${itemId.value}` });
}

function deleteItem() {
  uni.showModal({
    title: "删除资料",
    content: "资料将进入回收站，可在“我的”页面恢复。是否继续？",
    success: async (result) => {
      if (!result.confirm) return;
      try { await api.remove(itemId.value); emit("changed"); }
      catch (cause) { uni.showToast({ title: (cause as Error).message, icon: "none" }); }
    },
  });
}

async function archiveItem() {
  try { await api.archive(itemId.value); emit("changed"); }
  catch (cause) { uni.showToast({ title: (cause as Error).message, icon: "none" }); }
}

async function organize(data: { favorite?: boolean }) {
  if (organizing.value) return;
  organizing.value = true;
  try { item.value = await api.preferences(itemId.value, data); revealPassword.value = false; emit("organized"); }
  catch (cause) { uni.showToast({ title: (cause as Error).message, icon: "none" }); }
  finally { organizing.value = false; }
}

async function restoreItem() {
  try { await api.restore(itemId.value); emit("changed"); }
  catch (cause) { uni.showToast({ title: (cause as Error).message, icon: "none" }); }
}

function purgeItem() {
  uni.showModal({ title: "永久删除资料", content: "资料及全部附件将被永久删除，无法恢复。是否继续？", confirmText: "永久删除", confirmColor: "#b91c1c", success: async result => {
    if (!result.confirm) return;
    try { await api.purge(itemId.value); emit("changed"); }
    catch (cause) { uni.showToast({ title: (cause as Error).message, icon: "none" }); }
  }});
}
</script>

<template>
  <view v-if="loading" class="empty">正在读取资料…</view>
  <view v-else-if="error" class="empty"><text>{{ error }}</text><button @click="loadItem">重新加载</button></view>
  <view v-else-if="item && categoryInfo" class="detail-page">
    <view class="card title-card">
      <view :class="['category-icon','symbol-'+item.category]"><AppIcon :name="item.category" :size="26"/></view>
      <view class="title-content">
        <text class="title">{{ item.title }}</text>
        <text class="category-name">{{ categoryInfo.name }}</text>
        <text v-if="!item.is_owner" class="share-tip">来自 {{item.owner_name}} · {{item.can_edit?'可编辑':'仅查看'}}；仅所有者可归档、删除或授权。</text>
      </view>
      <text v-if="item.backup_complete===false" class="share-tip">这份资料的备份恢复尚未完成，请选择原备份文件继续导入。</text>
      <button v-if="item.can_edit" class="field-action" @click="editItem">编辑</button>
      <button v-if="item.is_owner" class="field-action" @click="uni.navigateTo({url:'/pages/send/send?id='+item.id})">临时分享</button>
    </view>

    <view v-if="!item.deleted_at" class="card organization"><button class="field-action" :disabled="organizing" @click="organize({favorite:!item.favorite})">{{item.favorite?'★ 已收藏':'☆ 收藏'}}</button></view>
    <view v-else class="trash-note">这份资料位于回收站。恢复后可继续编辑，永久删除会同时移除附件。</view>
    <view v-if="item.images.length" class="card photos"><text class="section-title">附件 · {{item.images.length}}</text><view v-for="(image,index) in item.images" :key="image.id" class="attachment-row"><image v-if="isImage(image)" class="attachment-thumb" :src="fullImageUrl(image.url)" mode="aspectFill" @click="preview(index)" /><text v-else class="file-icon">{{image.content_type==='application/pdf'?'PDF':'TXT'}}</text><view class="attachment-info"><text>{{image.file_name}}</text><text class="photo-hint">{{fileSize(image.size)}}</text></view><button class="field-action" @click="preview(index)">预览</button><button class="field-action" @click="downloadImage(image)">下载</button></view></view>

    <view v-if="itemFields.some(field => item?.data[field.key])" class="card information">
      <text class="section-title">{{item.category==='insurance'?'保单信息':'资料信息'}}</text>
      <view v-for="field in itemFields" :key="field.key" v-show="item.data[field.key]" class="info-row">
        <text class="info-label">{{ field.label }}</text>
        <view class="value-wrap">
          <text class="info-value">{{ displayValue(field.key, item.data[field.key]) }}</text>
          <view class="field-actions"><button v-if="isSensitive(item.category,field.key)" class="field-action" @click="reveal">{{ revealPassword ? "隐藏" : "显示" }}</button><button class="field-action" @click="copyField(field.key,item.data[field.key],isSensitive(item.category,field.key))">复制</button><button v-if="field.key==='website' && safeWebsite(item.data[field.key])" class="field-action" @click="openWebsite(item.data[field.key])">打开</button></view>
        </view>
      </view>
    </view>
    <view v-if="item.custom_fields?.length" class="card information"><view v-for="field in item.custom_fields" :key="field.id" class="info-row"><text class="info-label">{{field.label}} <text v-if="field.kind==='hidden'">· 隐藏字段</text></text><view class="value-wrap"><text class="info-value">{{field.value||'未填写'}}</text><view class="field-actions"><button v-if="field.kind==='hidden'" class="field-action" @click="reveal">{{revealPassword?'隐藏':'显示'}}</button><button v-if="field.value" class="field-action" @click="copyField(`custom:${field.id}`,field.value,field.kind==='hidden')">复制</button></view></view></view></view>
    <view v-if="item.is_owner&&!item.deleted_at" class="card"><text class="section-title">关联提醒 · {{relatedReminders.length}}</text><text v-if="remindersError" class="folder-error">{{remindersError}}</text><view v-for="reminder in relatedReminders" :key="reminder.id" class="info-row"><text class="info-label">{{reminder.event_date}} · {{reminder.completed_at?'已完成':reminder.paused?'已暂停':'待办'}}</text><button class="field-action" @click="uni.navigateTo({url:`/pages/reminders/reminders?item_id=${item.id}&edit=${reminder.id}`})">{{reminder.title}}</button></view><button class="archive-button" @click="uni.navigateTo({url:`/pages/reminders/reminders?item_id=${item.id}`})">管理与新增提醒</button></view>
    <view v-if="showSharing && item.is_owner && family.length" class="card share-card">
      <text class="section-title">家庭共享</text>
      <text v-if="item.category === 'account'" class="share-tip">账号密码禁止日常共享，可加入紧急传承规则。</text>
      <template v-else>
        <view class="share-controls"><picker aria-label="共享给谁" :range="family" range-key="display_name" @change="selectedMember=family[Number($event.detail.value)].member_id"><view class="select">{{family.find(v=>v.member_id===selectedMember)?.display_name}}</view></picker><picker aria-label="共享权限" :range="['仅查看','可编辑']" @change="permission=Number($event.detail.value)===0?'view':'edit'"><view class="select">{{permission==='view'?'仅查看':'可编辑'}}</view></picker><button @click="share">授权</button></view>
        <view v-for="shared in item.shared_with" :key="shared.target_id" class="shared-row"><text>{{shared.display_name}} · {{shared.permission==='view'?'仅查看':'可编辑'}}</text><button class="field-action" @click="unshare(shared.target_id)">撤销</button></view>
        <text v-for="pending in item.pending_shares" :key="pending.target_id" class="share-tip">{{pending.display_name}} · 旧授权已暂停，请在成员完成迁移后，核对指纹并重新授权。</text>
        <text class="share-tip">撤销会阻止继续访问并轮换后续密钥，无法收回对方已下载的副本。</text>
      </template>
    </view>
    <view class="actions">
      <button v-if="item.can_restore" class="primary-button" @click="restoreItem">恢复资料</button>
      <button v-if="item.can_restore" class="delete-button" @click="purgeItem">永久删除</button>
      <button v-if="item.can_edit" class="primary-button" @click="editItem"><AppIcon name="edit" :size="16"/> 编辑资料</button>
      <button v-if="item.is_owner && family.length && !item.deleted_at && item.category!=='account'" class="archive-button" @click="showSharing=!showSharing"><AppIcon name="share" :size="16"/> {{showSharing?'收起共享':'分享'}}</button>
      <button v-if="item.is_owner&&!item.deleted_at" class="archive-button" @click="showMoreActions=!showMoreActions">{{showMoreActions?'收起操作':'更多操作'}}</button>
      <template v-if="showMoreActions"><button v-if="item.is_owner && !item.deleted_at" class="archive-button" @click="uni.navigateTo({url:`/pages/edit/edit?copy=${item.id}`})">复制为新资料</button><button v-if="item.can_archive" class="archive-button" @click="archiveItem">{{item.archived_at?'取消归档':'归档资料'}}</button><button v-if="item.can_delete" class="delete-button" @click="deleteItem">删除</button></template>
    </view>
  </view>
  <PasswordPrompt v-if="showVerification" :error="verificationError" :busy="verifying" @confirm="verify" @cancel="showVerification=false;pendingCopy=undefined" />
</template>

<style scoped>
.detail-page { padding-bottom: 30px; }
.field-actions { display: flex; gap: 5px; flex-shrink: 0; }.field-action { font-size: 12px; color: var(--accent); background: var(--accent-soft); padding: 0 8px; margin: 0; line-height: 30px; border-radius: 6px; }.field-action::after { border: 0; }
.title-card { display: flex; align-items: center; margin-bottom: 12px; }
.category-icon { width: 43px; height: 43px; border-radius: 11px; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; }
.title-content { display: flex; flex-direction: column; margin-left: 12px; }
.title { font-size: 18px; font-weight: 700; }
.category-name { color: var(--muted); font-size: 12px; margin-top: 4px; }
.photos, .information { margin-bottom: 12px; }
.section-title { display: block; font-size: 14.5px; font-weight: 650; }
.organization { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }.folder-error { font-size: 12px; color: #b91c1c; }.trash-note { color: #92400e; background: #fffbeb; border-radius: 14px; padding: 14px; margin-bottom: 16px; font-size: 13px; line-height: 1.7; }
.attachment-row { display: flex; align-items: center; gap: 9px; padding: 14px 0; border-bottom: 1px solid var(--border); }.attachment-thumb,.file-icon { width: 38px; height: 44px; border-radius: 6px; flex-shrink: 0; }.file-icon { background: var(--accent-soft); color: var(--accent); font-size: 11px; display: flex; align-items: center; justify-content: center; }.attachment-info { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 12px; overflow-wrap: anywhere; gap: 4px; }.photo-hint { font-size: 11px; color: var(--muted); }
.info-row { padding: 11.5px 0; border-bottom: 1px solid var(--background); }
.info-row:last-child { border-bottom: 0; }
.info-label { display: block; color: var(--muted); font-size: 12px; margin-bottom: 5px; }
.value-wrap { display: flex; align-items: center; justify-content: space-between; gap: 9px; }
.info-value { white-space: pre-wrap; font-size: 14.5px; overflow-wrap: anywhere; }
.reveal { color: var(--accent); flex-shrink: 0; font-size: 12.5px; }
.actions { display: flex; flex-direction: column; gap: 10px; margin-top: 17px; }
.actions button { width: 100%; }
.share-card { margin-bottom: 12px; }
.share-tip { display: block; color: #92400e; font-size: 11.5px; margin-top: 8px; }
.share-controls { display: flex; gap: 5px; margin-top: 10px; }
.select { height: 32px; line-height: 32px; border: 1px solid var(--border); border-radius: 6px; padding: 0 7px; font-size: 11px; }
.share-controls button { margin: 0; line-height: 32px; font-size: 11px; }
.shared-row { display: flex; justify-content: space-between; font-size: 11.5px; margin-top: 9px; }
.archive-button { color: var(--muted); background: var(--surface); border-radius: 14px; font-size: 15px; }
.delete-button { color: #dc2626; background: var(--surface); border-radius: 14px; font-size: 15px; }
</style>
