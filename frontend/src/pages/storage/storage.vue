<script setup lang="ts">
import { ref } from "vue";
import { onLoad, onShow } from "@dcloudio/uni-app";
import { api, type Item } from "../../api";
import { categories } from "../../config";
import PageState from "../../components/PageState.vue";

const state = ref("archived");
const items = ref<Item[]>([]);
const loading = ref(true);
const error = ref("");
const busy = ref(false);
const selectedIds = ref<number[]>([]);
const message = ref("");
onLoad(query => { state.value = query?.state === "trash" ? "trash" : "archived"; });
onShow(load);
async function load() {
  const requestedState = state.value;
  loading.value = true; error.value = "";
  try { const result = await api.list(undefined, requestedState); if (state.value !== requestedState) return; items.value = result; selectedIds.value = selectedIds.value.filter(id => items.value.some(item => item.id === id)); }
  catch (cause) { if (state.value === requestedState) error.value = (cause as Error).message; }
  finally { if (state.value === requestedState) loading.value = false; }
}
function switchState(value: string) { if (busy.value || loading.value) return; state.value = value; selectedIds.value = []; message.value = ""; load(); }
function openItem(item: Item) { uni.navigateTo({ url: `/pages/detail/detail?id=${item.id}&deleted=${state.value === 'trash' ? '1' : '0'}&returnState=${state.value}` }); }
function toggle(id: number) {
  if (selectedIds.value.includes(id)) selectedIds.value = selectedIds.value.filter(value => value !== id);
  else if (selectedIds.value.length < 200) selectedIds.value.push(id);
  else uni.showToast({ title: "每次最多整理 200 条资料", icon: "none" });
}
async function restore(ids: number[]) {
  if (busy.value) return;
  busy.value = true;
  try {
    const result = await api.batch(ids, "restore");
    message.value = `已恢复 ${result.succeeded.length} 条${result.failed.length ? `，失败 ${result.failed.length} 条：${result.failed.map(item => item.message).join('；')}` : ''}`;
    selectedIds.value = result.failed.map(item => item.id); await load();
  } catch (cause) { message.value = (cause as Error).message; await load(); }
  finally { busy.value = false; }
}
function purge(item?: Item) {
  uni.showModal({ title: item ? "永久删除资料" : "清空回收站", content: item ? `“${item.title}”及其全部附件会被永久删除，无法恢复。` : `回收站的 ${items.value.length} 条资料及其附件会被永久删除，无法恢复。`, confirmText: "永久删除", confirmColor: "#b91c1c", success: async result => {
    if (!result.confirm || busy.value) return;
    busy.value = true;
    try {
      if (item) { await api.purge(item.id); message.value = "资料及附件已永久删除"; }
      else { const response = await api.clearTrash(); message.value = `已删除 ${response.succeeded.length} 条${response.failed.length ? `，失败 ${response.failed.length} 条，请重试` : ''}`; }
    } catch (cause) { message.value = (cause as Error).message; }
    finally { await load(); busy.value = false; }
  }});
}
</script>

<template>
  <view class="page storage-page">
    <view class="storage-heading"><view><text class="heading">资料整理</text><text class="muted">归档留存，删除后仍有机会恢复</text></view><button @click="uni.redirectTo({url:'/pages/home/home'})">返回资料库</button></view>
    <view class="storage-tabs"><button :class="{active:state==='archived'}" @click="switchState('archived')">已归档</button><button :class="{active:state==='trash'}" @click="switchState('trash')">回收站</button></view>
    <text class="storage-hint">{{state==='trash'?'回收站资料不会出现在日常列表。永久删除会一并移除附件，无法恢复。':'归档资料仍然保留，可随时恢复到日常列表。'}}</text>
    <view class="storage-toolbar"><text>{{items.length}} 条资料 · 已选 {{selectedIds.length}} 条</text><button :disabled="busy||!selectedIds.length" @click="restore([...selectedIds])">恢复所选</button><button v-if="state==='trash'" :disabled="busy||!items.length" class="danger" @click="purge()">清空回收站</button></view>
    <view v-if="message" role="status" class="result-message">{{message}}</view>
    <PageState :loading="loading" :error="error" :empty="!items.length" :empty-text="state==='trash'?'回收站为空':'还没有归档资料'" @retry="load" />
    <view v-show="!loading&&!error" class="storage-list"><view v-for="item in items" :key="item.id" class="storage-row"><checkbox :checked="selectedIds.includes(item.id)" :disabled="busy" @click="toggle(item.id)" /><button class="record" @click="openItem(item)"><text class="record-title">{{item.title}}</text><text class="muted">{{categories[item.category].name}} · {{item.images.length}} 个附件</text></button><view class="record-actions"><button :disabled="busy" @click="restore([item.id])">恢复</button><button v-if="state==='trash'" :disabled="busy" class="danger" @click="purge(item)">永久删除</button></view></view></view>
  </view>
</template>

<style scoped>
button { margin: 0; font-size: 13px; color: var(--accent); border-radius: 14px; }.storage-heading { display: flex; justify-content: space-between; gap: 16px; align-items: center; margin-bottom: 28px; }.storage-heading>view { display: flex; flex-direction: column; gap: 8px; }.heading { font-size: 25px; font-weight: 700; }.storage-heading .muted { font-size: 12px; }.storage-tabs { display: flex; gap: 10px; margin-bottom: 16px; }.storage-tabs button { padding: 0 22px; }.storage-tabs .active { color: #fff; background: var(--accent); }.storage-hint { font-size: 13px; line-height: 1.8; color: var(--muted); }.storage-toolbar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 20px 0; font-size: 12px; }.danger { color: #b91c1c; }.storage-list { border-radius: 14px; overflow: hidden; }.storage-row { display: flex; gap: 12px; align-items: center; padding: 18px; background: var(--surface); border-bottom: 1px solid var(--border); }.record { display: flex; flex: 1; min-width: 0; flex-direction: column; text-align: left; background: none; padding: 0; gap: 8px; }.record::after { border: 0; }.record-title { color: var(--text); font-weight: 600; overflow-wrap: anywhere; }.record .muted { font-size: 11px; }.record-actions { display: flex; gap: 8px; }.result-message { padding: 14px; font-size: 13px; background: var(--accent-soft); border-radius: 14px; margin-bottom: 16px; color: var(--accent); line-height: 1.7; }
@media(max-width:600px) { .storage-row { padding: 14px 10px; gap: 8px; }.record-actions { flex-direction: column; }.record-actions button { font-size: 11px; }.storage-heading { gap: 8px; }.storage-heading button { font-size: 11px; }.heading { font-size: 23px; } }
</style>
