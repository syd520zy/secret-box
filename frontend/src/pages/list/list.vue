<script setup lang="ts">
import { computed, ref } from "vue";
import { onLoad, onShow } from "@dcloudio/uni-app";
import { api, fullImageUrl, type Item } from "../../api";
import { categories, type Category } from "../../config";

const category = ref<Category>("insurance");
const items = ref<Item[]>([]);
const loading = ref(false);
const categoryInfo = computed(() => categories[category.value]);

onLoad((query) => {
  if (query?.category && query.category in categories) category.value = query.category as Category;
  uni.setNavigationBarTitle({ title: categoryInfo.value.name });
});

onShow(loadItems);

async function loadItems() {
  loading.value = true;
  try {
    items.value = await api.list(category.value);
  } catch (error) {
    uni.showToast({ title: (error as Error).message, icon: "none" });
  } finally {
    loading.value = false;
  }
}

function addItem() {
  uni.navigateTo({ url: `/pages/edit/edit?category=${category.value}` });
}

function openItem(id: number) {
  uni.navigateTo({ url: `/pages/detail/detail?id=${id}` });
}
</script>

<template>
  <view class="page list-page">
    <view class="toolbar">
      <view>
        <text class="heading">{{ categoryInfo.name }}</text>
        <text class="count">共 {{ items.length }} 条</text>
      </view>
      <button class="add-button" @click="addItem">＋ 新增</button>
    </view>
    <view v-if="loading" class="empty">正在加载…</view>
    <view v-else-if="!items.length" class="empty card">
      <text>还没有资料</text>
      <text class="empty-tip">点击右上角“新增”开始记录</text>
    </view>
    <view v-else class="items">
      <view v-for="item in items" :key="item.id" class="item card" @click="openItem(item.id)">
        <image v-if="item.images.length" class="thumbnail" :src="fullImageUrl(item.images[0].url)" mode="aspectFill" />
        <view v-else class="placeholder" :style="{ backgroundColor: categoryInfo.color }">{{ categoryInfo.icon }}</view>
        <view class="item-content">
          <text class="item-title">{{ item.title }}</text>
          <text class="item-time">更新于 {{ item.updated_at }}</text>
        </view>
        <text class="arrow">›</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 30rpx; }
.toolbar > view { display: flex; flex-direction: column; }
.heading { font-size: 40rpx; font-weight: 700; }
.count { color: #94a3b8; font-size: 24rpx; margin-top: 8rpx; }
.add-button { margin: 0; background: #1d4ed8; color: #fff; border-radius: 16rpx; font-size: 26rpx; line-height: 72rpx; padding: 0 28rpx; }
.items { display: flex; flex-direction: column; gap: 20rpx; }
.item { display: flex; align-items: center; }
.thumbnail, .placeholder { width: 100rpx; height: 100rpx; border-radius: 18rpx; flex-shrink: 0; }
.placeholder { display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; }
.item-content { flex: 1; display: flex; flex-direction: column; margin-left: 24rpx; min-width: 0; }
.item-title { font-size: 31rpx; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item-time { color: #94a3b8; font-size: 22rpx; margin-top: 12rpx; }
.arrow { color: #cbd5e1; font-size: 42rpx; }
.empty { display: flex; flex-direction: column; }
.empty-tip { font-size: 24rpx; margin-top: 12rpx; }
</style>

