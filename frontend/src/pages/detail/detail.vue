<script setup lang="ts">
import { ref } from "vue";
import { onLoad, onShow } from "@dcloudio/uni-app";
import ItemDetail from "../../components/ItemDetail.vue";
const itemId = ref(0);
const revision = ref(0);
onLoad(query => { itemId.value = Number(query?.id || 0); });
onShow(() => revision.value++);
function changed() { uni.redirectTo({ url: "/pages/home/home" }); }
</script>

<template>
  <view class="page detail-container"><ItemDetail v-if="itemId" :key="revision" :item-id="itemId" @changed="changed" /></view>
</template>

<style scoped>
.detail-container { max-width: 780px; margin: 0 auto; }
</style>
