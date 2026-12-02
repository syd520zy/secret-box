<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { api, fullImageUrl, type FamilyMember, type Item } from "../api";
import { categories, fields } from "../config";
import { isSensitive, safeWebsite } from "../utils/credentials";
import PasswordPrompt from "./PasswordPrompt.vue";

const props = defineProps<{ itemId: number }>();
const emit = defineEmits<{ changed: [] }>();
const itemId = computed(() => props.itemId);
const loading = ref(false);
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
const categoryInfo = computed(() => item.value ? categories[item.value.category] : null);
const itemFields = computed(() => item.value ? fields[item.value.category] : []);

watch(itemId, loadItem, { immediate: true });

async function loadItem() {
  const id = itemId.value;
  if (!id) return;
  loading.value = true;
  error.value = "";
  item.value = undefined;
  revealPassword.value = false;
  try {
    const loaded = await api.get(id);
    if (id !== itemId.value) return;
    item.value = loaded;
    if (loaded.is_owner) {
      family.value = await api.family().catch(() => []);
      if (id !== itemId.value) return;
      selectedMember.value = family.value[0]?.member_id || 0;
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
    for (const key of Object.keys(item.value.data)) if (isSensitive(item.value.category, key) && item.value.data[key]) item.value.data[key] = "••••••••";
    for (const field of item.value.custom_fields) if (field.kind === "hidden" && field.value) field.value = "••••••••";
    revealPassword.value = false;
    return;
  }
  verificationError.value = ""; pendingCopy.value = undefined; showVerification.value = true;
}

async function verify(password: string) {
  if (verifying.value) return;
  verifying.value = true;
  try {
    const id = itemId.value;
    const result = await api.reveal(id, password);
    if (id !== itemId.value) return;
    item.value = result; revealPassword.value = true; showVerification.value = false;
    if (pendingCopy.value) {
      const value = pendingCopy.value.startsWith("custom:") ? result.custom_fields.find(field => field.id === pendingCopy.value?.slice(7))?.value : result.data[pendingCopy.value];
      if (value) uni.setClipboardData({ data: value });
      pendingCopy.value = undefined;
    }
  } catch (error) { verificationError.value = (error as Error).message; }
  finally { verifying.value = false; }
}

function copyField(key: string, value: string, hidden = false) {
  if (!value) return;
  if (hidden && !revealPassword.value) {
    pendingCopy.value = key; verificationError.value = ""; showVerification.value = true; return;
  }
  uni.setClipboardData({ data: value });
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

function preview(index: number) {
  if (!item.value) return;
  uni.previewImage({ current: index, urls: item.value.images.map((image) => fullImageUrl(image.url)) });
}

function downloadImage(image: Item["images"][number]) {
  const url = `${fullImageUrl(image.url)}&download=true`;
  // #ifdef H5
  window.open(url, "_blank");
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
</script>

<template>
  <view v-if="loading" class="empty">正在读取资料…</view>
  <view v-else-if="error" class="empty"><text>{{ error }}</text><button @click="loadItem">重新加载</button></view>
  <view v-else-if="item && categoryInfo" class="detail-page">
    <view class="card title-card">
      <view class="category-icon" :style="{ backgroundColor: categoryInfo.color }">{{ categoryInfo.icon }}</view>
      <view class="title-content">
        <text class="title">{{ item.title }}</text>
        <text class="category-name">{{ categoryInfo.name }}</text>
      </view>
    </view>

    <view v-if="item.images.length" class="card photos">
      <view class="photo-head"><text class="section-title">相关图片</text><text class="photo-hint">点击缩略图查看大图</text></view>
      <scroll-view scroll-x class="photo-scroll">
        <view class="photo-row">
          <view v-for="(image, index) in item.images" :key="image.id" class="photo-item">
            <image class="photo" :src="fullImageUrl(image.url)" mode="aspectFill" @click="preview(index)" />
            <view class="photo-footer"><text class="photo-name">{{ image.file_name }}</text><text class="download" @click.stop="downloadImage(image)">保存</text></view>
          </view>
        </view>
      </scroll-view>
    </view>

    <view v-if="itemFields.some(field => item?.data[field.key])" class="card information">
      <view v-for="field in itemFields" :key="field.key" v-show="item.data[field.key]" class="info-row">
        <text class="info-label">{{ field.label }}</text>
        <view class="value-wrap">
          <text class="info-value">{{ displayValue(field.key, item.data[field.key]) }}</text>
          <view class="field-actions"><button v-if="isSensitive(item.category,field.key)" class="field-action" @click="reveal">{{ revealPassword ? "隐藏" : "显示" }}</button><button class="field-action" @click="copyField(field.key,item.data[field.key],isSensitive(item.category,field.key))">复制</button><button v-if="field.key==='website' && safeWebsite(item.data[field.key])" class="field-action" @click="openWebsite(item.data[field.key])">打开</button></view>
        </view>
      </view>
    </view>
    <view v-if="item.custom_fields?.length" class="card information"><view v-for="field in item.custom_fields" :key="field.id" class="info-row"><text class="info-label">{{field.label}} <text v-if="field.kind==='hidden'">· 隐藏字段</text></text><view class="value-wrap"><text class="info-value">{{field.value||'未填写'}}</text><view class="field-actions"><button v-if="field.kind==='hidden'" class="field-action" @click="reveal">{{revealPassword?'隐藏':'显示'}}</button><button v-if="field.value" class="field-action" @click="copyField(`custom:${field.id}`,field.value,field.kind==='hidden')">复制</button></view></view></view></view>
    <view v-if="item.is_owner && family.length" class="card share-card">
      <text class="section-title">家庭共享</text>
      <text v-if="item.category === 'account'" class="share-tip">账号密码禁止日常共享，可加入紧急传承规则。</text>
      <template v-else>
        <view class="share-controls"><picker :range="family" range-key="display_name" @change="selectedMember=family[Number($event.detail.value)].member_id"><view class="select">{{family.find(v=>v.member_id===selectedMember)?.display_name}}</view></picker><picker :range="['仅查看','可编辑']" @change="permission=Number($event.detail.value)===0?'view':'edit'"><view class="select">{{permission==='view'?'仅查看':'可编辑'}}</view></picker><button @click="share">授权</button></view>
        <view v-for="shared in item.shared_with" :key="shared.target_id" class="shared-row"><text>{{shared.display_name}} · {{shared.permission==='view'?'仅查看':'可编辑'}}</text><text class="reveal" @click="api.unshare(itemId,shared.target_id).then(loadItem)">撤销</text></view>
      </template>
    </view>
    <view class="actions">
      <button v-if="item.is_owner" class="archive-button" @click="uni.navigateTo({url:`/pages/edit/edit?copy=${item.id}`})">复制为新资料</button>
      <button v-if="item.can_edit" class="primary-button" @click="editItem">编辑资料</button>
      <button v-if="item.can_archive" class="archive-button" @click="archiveItem">{{ item.archived_at ? "取消归档" : "归档资料" }}</button>
      <button v-if="item.can_delete" class="delete-button" @click="deleteItem">删除</button>
    </view>
  </view>
  <PasswordPrompt v-if="showVerification" :error="verificationError" :busy="verifying" @confirm="verify" @cancel="showVerification=false;pendingCopy=undefined" />
</template>

<style scoped>
.detail-page { padding-bottom: 30px; }
.field-actions { display: flex; gap: 5px; flex-shrink: 0; }.field-action { font-size: 12px; color: #3155b5; background: #eef3ff; padding: 0 8px; margin: 0; line-height: 30px; border-radius: 6px; }.field-action::after { border: 0; }
.title-card { display: flex; align-items: center; margin-bottom: 12px; }
.category-icon { width: 43px; height: 43px; border-radius: 11px; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; }
.title-content { display: flex; flex-direction: column; margin-left: 12px; }
.title { font-size: 18px; font-weight: 700; }
.category-name { color: #64748b; font-size: 12px; margin-top: 4px; }
.photos, .information { margin-bottom: 12px; }
.section-title { display: block; font-size: 14.5px; font-weight: 650; }
.photo-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.photo-hint { color: #94a3b8; font-size: 10.5px; }
.photo-scroll { width: 100%; height: 95px; white-space: nowrap; }
.photo-row { display: inline-flex; height: 95px; gap: 8px; }
.photo-item { width: 95px; height: 95px; flex-shrink: 0; }
.photo { display: block; width: 95px; height: 70px; border-radius: 7px; background: #f1f5f9; }
.photo-footer { height: 25px; display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.photo-name { max-width: 62.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #64748b; font-size: 10px; }
.download { color: #2563eb; font-size: 11px; }
.info-row { padding: 11.5px 0; border-bottom: 1px solid #f1f5f9; }
.info-row:last-child { border-bottom: 0; }
.info-label { display: block; color: #64748b; font-size: 12px; margin-bottom: 5px; }
.value-wrap { display: flex; align-items: center; justify-content: space-between; gap: 9px; }
.info-value { font-size: 14.5px; overflow-wrap: anywhere; }
.reveal { color: #2563eb; flex-shrink: 0; font-size: 12.5px; }
.actions { display: flex; flex-direction: column; gap: 10px; margin-top: 17px; }
.actions button { width: 100%; }
.share-card { margin-bottom: 12px; }
.share-tip { display: block; color: #92400e; font-size: 11.5px; margin-top: 8px; }
.share-controls { display: flex; gap: 5px; margin-top: 10px; }
.select { height: 32px; line-height: 32px; border: 1px solid #e2e8f0; border-radius: 6px; padding: 0 7px; font-size: 11px; }
.share-controls button { margin: 0; line-height: 32px; font-size: 11px; }
.shared-row { display: flex; justify-content: space-between; font-size: 11.5px; margin-top: 9px; }
.archive-button { color: #475569; background: #fff; border-radius: 9px; font-size: 15px; }
.delete-button { color: #dc2626; background: #fff; border-radius: 9px; font-size: 15px; }
</style>
