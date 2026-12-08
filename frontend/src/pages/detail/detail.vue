<script setup lang="ts">
import { ref } from "vue";
import { onLoad, onShow } from "@dcloudio/uni-app";
import ItemDetail from "../../components/ItemDetail.vue";
import AppHeader from "../../components/AppHeader.vue";
import AppNav from "../../components/AppNav.vue";
const itemId = ref(0);
const revision = ref(0);
const deleted = ref(false);
const returnState = ref("");
onLoad(query => { itemId.value = Number(query?.id || 0); deleted.value = query?.deleted === "1"; returnState.value = String(query?.returnState || ""); });
onShow(() => revision.value++);
function changed() {
  if (returnState.value && getCurrentPages().length > 1) uni.navigateBack({ fail: () => uni.redirectTo({url:`/pages/storage/storage?state=${returnState.value}`}) });
  else if (returnState.value) uni.redirectTo({url:`/pages/storage/storage?state=${returnState.value}`});
  else uni.redirectTo({ url: "/pages/home/home" });
}
</script>

<template>
  <view class="page detail-container"><AppHeader title="资料详情"/><ItemDetail v-if="itemId" :key="revision" :item-id="itemId" :deleted="deleted" @changed="changed" /><AppNav active="home"/></view>
</template>

<style scoped>
.detail-container { max-width: 780px; margin: 0 auto; }
</style>
