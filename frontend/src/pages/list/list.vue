<script setup lang="ts">
import { isImage } from "../../utils/attachments";
import PageState from "../../components/PageState.vue";
import { computed, ref } from "vue";
import { onLoad, onShow } from "@dcloudio/uni-app";
import { api, fullImageUrl, type Item } from "../../api";
import { categories, type Category } from "../../config";

const category = ref<Category>("insurance");
const items = ref<Item[]>([]);
const loading = ref(false);
const errorMessage = ref("");
const categoryInfo = computed(() => categories[category.value]);

onLoad((query) => {
  if (query?.category && query.category in categories) category.value = query.category as Category;
  uni.setNavigationBarTitle({ title: categoryInfo.value.name });
});

onShow(loadItems);

async function loadItems() {
  loading.value = true;
  errorMessage.value = "";
  try {
    items.value = await api.list(category.value);
  } catch (error) {
    errorMessage.value = (error as Error).message;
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
    <PageState :loading="loading" :error="errorMessage" @retry="loadItems" />
    <view v-if="!loading&&!errorMessage&&!items.length" class="empty card">
      <text>还没有资料</text>
      <text class="empty-tip">点击右上角“新增”开始记录</text>
    </view>
    <view v-if="!loading&&!errorMessage&&items.length" class="items">
      <button v-for="item in items" :key="item.id" class="item card" @click="openItem(item.id)">
        <image v-if="item.images.length && isImage(item.images[0])" class="thumbnail" :src="fullImageUrl(item.images[0].url)" mode="aspectFill" />
        <view v-else class="placeholder" :style="{ backgroundColor: categoryInfo.color }">{{ categoryInfo.icon }}</view>
        <view class="item-content">
          <text class="item-title">{{ item.title }}</text>
          <text class="item-time">更新于 {{ item.updated_at }}</text>
        </view>
        <text class="arrow">›</text>
      </button>
    </view>
  </view>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 15px; }
.toolbar > view { display: flex; flex-direction: column; }
.heading { font-size: 20px; font-weight: 700; }
.count { color: #64748b; font-size: 12px; margin-top: 4px; }
.add-button { margin: 0; background: #1d4ed8; color: #fff; border-radius: 8px; font-size: 13px; line-height: 36px; padding: 0 14px; }
.items { display: flex; flex-direction: column; gap: 10px; }
.item { width: 100%; text-align: left; line-height: 1.5; display: flex; align-items: center; }
.thumbnail, .placeholder { width: 50px; height: 50px; border-radius: 9px; flex-shrink: 0; }
.placeholder { display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; }
.item-content { flex: 1; display: flex; flex-direction: column; margin-left: 12px; min-width: 0; }
.item-title { font-size: 15.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item-time { color: #64748b; font-size: 11px; margin-top: 6px; }
.arrow { color: #cbd5e1; font-size: 21px; }
.empty { display: flex; flex-direction: column; }
.empty-tip { font-size: 12px; margin-top: 6px; }
</style>

