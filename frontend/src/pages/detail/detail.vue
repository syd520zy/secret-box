<script setup lang="ts">
import { computed, ref } from "vue";
import { onLoad, onShow } from "@dcloudio/uni-app";
import { api, fullImageUrl, type FamilyMember, type Item } from "../../api";
import { categories, fields } from "../../config";

const itemId = ref(0);
const item = ref<Item>();
const revealPassword = ref(false);
const family = ref<FamilyMember[]>([]);
const selectedMember = ref(0);
const permission = ref("view");
const categoryInfo = computed(() => item.value ? categories[item.value.category] : null);
const itemFields = computed(() => item.value ? fields[item.value.category] : []);

onLoad((query) => { itemId.value = Number(query?.id || 0); });
onShow(loadItem);

async function loadItem() {
  if (!itemId.value) return;
  try { item.value = await api.get(itemId.value); family.value = await api.family(); if (family.value.length && !selectedMember.value) selectedMember.value = family.value[0].member_id; }
  catch (error) { uni.showToast({ title: (error as Error).message, icon: "none" }); }
}

function displayValue(key: string, value: string) {
  if (key === "password" && !revealPassword.value) return "••••••••";
  return value || "未填写";
}

function reveal() {
  if (revealPassword.value) { revealPassword.value = false; return; }
  uni.showModal({ title: "二次验证", content: "请输入当前临时账号密码", editable: true, placeholderText: "账号密码", success: async (result) => {
    if (!result.confirm) return;
    try { item.value = await api.reveal(itemId.value, result.content || ""); revealPassword.value = true; }
    catch (error) { uni.showToast({ title: (error as Error).message, icon: "none" }); }
  }});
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
      await api.remove(itemId.value);
      uni.navigateBack();
    },
  });
}

async function archiveItem() { await api.archive(itemId.value); uni.navigateBack(); }
</script>

<template>
  <view v-if="item && categoryInfo" class="page detail-page">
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

    <view class="card information">
      <view v-for="field in itemFields" :key="field.key" class="info-row">
        <text class="info-label">{{ field.label }}</text>
        <view class="value-wrap">
          <text class="info-value">{{ displayValue(field.key, item.data[field.key]) }}</text>
          <text v-if="field.key === 'password'" class="reveal" @click="reveal">{{ revealPassword ? "隐藏" : "验证并显示" }}</text>
        </view>
      </view>
    </view>
    <view v-if="item.is_owner && family.length" class="card share-card">
      <text class="section-title">家庭共享</text>
      <text v-if="item.category === 'account'" class="share-tip">账号密码禁止日常共享，可加入紧急传承规则。</text>
      <template v-else>
        <view class="share-controls"><picker :range="family" range-key="display_name" @change="selectedMember=family[Number($event.detail.value)].member_id"><view class="select">{{family.find(v=>v.member_id===selectedMember)?.display_name}}</view></picker><picker :range="['仅查看','可编辑']" @change="permission=Number($event.detail.value)===0?'view':'edit'"><view class="select">{{permission==='view'?'仅查看':'可编辑'}}</view></picker><button @click="share">授权</button></view>
        <view v-for="shared in item.shared_with" :key="shared.target_id" class="shared-row"><text>{{shared.display_name}} · {{shared.permission==='view'?'仅查看':'可编辑'}}</text><text class="reveal" @click="api.unshare(itemId,shared.target_id).then(loadItem)">撤销</text></view>
      </template>
    </view>
    <view class="actions">
      <button class="primary-button" @click="editItem">编辑资料</button>
      <button class="archive-button" @click="archiveItem">{{ item.archived_at ? "取消归档" : "归档资料" }}</button>
      <button class="delete-button" @click="deleteItem">删除</button>
    </view>
  </view>
</template>

<style scoped>
.detail-page { padding-bottom: 60rpx; }
.title-card { display: flex; align-items: center; margin-bottom: 24rpx; }
.category-icon { width: 86rpx; height: 86rpx; border-radius: 22rpx; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; }
.title-content { display: flex; flex-direction: column; margin-left: 24rpx; }
.title { font-size: 36rpx; font-weight: 700; }
.category-name { color: #64748b; font-size: 24rpx; margin-top: 8rpx; }
.photos, .information { margin-bottom: 24rpx; }
.section-title { display: block; font-size: 29rpx; font-weight: 650; }
.photo-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16rpx; }
.photo-hint { color: #94a3b8; font-size: 21rpx; }
.photo-scroll { width: 100%; height: 190rpx; white-space: nowrap; }
.photo-row { display: inline-flex; height: 190rpx; gap: 16rpx; }
.photo-item { width: 190rpx; height: 190rpx; flex-shrink: 0; }
.photo { display: block; width: 190rpx; height: 140rpx; border-radius: 14rpx; background: #f1f5f9; }
.photo-footer { height: 50rpx; display: flex; align-items: center; justify-content: space-between; gap: 8rpx; }
.photo-name { max-width: 125rpx; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #64748b; font-size: 20rpx; }
.download { color: #2563eb; font-size: 22rpx; }
.info-row { padding: 23rpx 0; border-bottom: 1px solid #f1f5f9; }
.info-row:last-child { border-bottom: 0; }
.info-label { display: block; color: #64748b; font-size: 24rpx; margin-bottom: 10rpx; }
.value-wrap { display: flex; align-items: center; justify-content: space-between; gap: 18rpx; }
.info-value { font-size: 29rpx; overflow-wrap: anywhere; }
.reveal { color: #2563eb; flex-shrink: 0; font-size: 25rpx; }
.actions { display: flex; flex-direction: column; gap: 20rpx; margin-top: 34rpx; }
.actions button { width: 100%; }
.share-card { margin-bottom: 24rpx; }
.share-tip { display: block; color: #92400e; font-size: 23rpx; margin-top: 16rpx; }
.share-controls { display: flex; gap: 10rpx; margin-top: 20rpx; }
.select { height: 64rpx; line-height: 64rpx; border: 1px solid #e2e8f0; border-radius: 12rpx; padding: 0 14rpx; font-size: 22rpx; }
.share-controls button { margin: 0; line-height: 64rpx; font-size: 22rpx; }
.shared-row { display: flex; justify-content: space-between; font-size: 23rpx; margin-top: 18rpx; }
.archive-button { color: #475569; background: #fff; border-radius: 18rpx; font-size: 30rpx; }
.delete-button { color: #dc2626; background: #fff; border-radius: 18rpx; font-size: 30rpx; }
</style>
