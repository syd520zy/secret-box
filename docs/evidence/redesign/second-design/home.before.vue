<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { api, getToken, getUser, type Item } from "../../api";
import { categories, type Category } from "../../config";
import BrandMark from "../../components/BrandMark.vue";
import ItemDetail from "../../components/ItemDetail.vue";
import { matchesSearch } from '../../utils/search';

const items = ref<Item[]>([]);
const organization = ref("all");
const bulk = ref(false);
const selectedIds = ref<number[]>([]);
const batchBusy = ref(false);
const batchMessage = ref("");
const category = ref<Category | "">("");
const query = ref("");
const source = ref("mine");
const sort = ref(0);
const selectedId = ref(0);
const loading = ref(true);
const error = ref("");
const choosingType = ref(false);
const revision = ref(0);
const scrollTop = ref(0);
const user = getUser();
const sortNames = ["最近更新", "最近创建", "名称 A–Z"];
const heading = computed(() => organization.value === 'favorites' ? '我的收藏' : source.value === 'shared' ? '共享给我的资料' : category.value ? categories[category.value].name : '我的资料匣');
const visibleItems = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return items.value.filter(item => (!category.value || item.category === category.value)
    && (source.value !== "mine" || item.is_owner) && (source.value !== "shared" || !item.is_owner)
    && (organization.value !== "favorites" || item.favorite)
    && (!keyword || matchesSearch(item,keyword)))
    .sort((a, b) => sort.value === 2 ? a.title.localeCompare(b.title, "zh-CN")
      : (sort.value === 1 ? b.created_at.localeCompare(a.created_at) : b.updated_at.localeCompare(a.updated_at)) || b.id - a.id);
});
const filtered = computed(() => Boolean(category.value || query.value || source.value !== "mine" || organization.value !== "all"));
onShow(() => { if (!getToken()) return uni.reLaunch({ url: "/pages/login/login" }); loadItems(); });
watch(visibleItems, list => { selectedIds.value=selectedIds.value.filter(id=>list.some(item=>item.id===id)); if (!list.some(item => item.id === selectedId.value)) selectedId.value = list[0]?.id || 0; });
async function loadItems() {
  const previousScrollTop = scrollTop.value;
  loading.value = true; error.value = "";
  try {
    items.value = await api.list();
    revision.value++;
  }
  catch (cause) { error.value = (cause as Error).message; }
  finally {
    loading.value = false;
    await nextTick();
    scrollTop.value = 0;
    await nextTick();
    scrollTop.value = previousScrollTop;
  }
}
function clearFilters() { category.value = ""; query.value = ""; source.value = "mine"; organization.value="all"; }
function openItem(item: Item) {
  if (bulk.value) { toggleSelection(item.id); return; }
  if (uni.getSystemInfoSync().windowWidth >= 1100) selectedId.value = item.id;
  else uni.navigateTo({ url: `/pages/detail/detail?id=${item.id}` });
}
function addItem(type?: Category) {
  if (!type && !category.value) { choosingType.value = true; return; }
  choosingType.value = false;
  uni.navigateTo({ url: `/pages/edit/edit?category=${type || category.value}` });
}
function toggleSelection(id: number) {
  if (batchBusy.value) return;
  if (selectedIds.value.includes(id)) selectedIds.value=selectedIds.value.filter(value=>value!==id);
  else if (selectedIds.value.length<200) selectedIds.value.push(id);
  else uni.showToast({title:"每次最多整理 200 条资料",icon:"none"});
}
function selectAll() {
  if (visibleItems.value.length>200) return uni.showToast({title:"结果超过 200 条，请先筛选或逐条选择",icon:"none"});
  selectedIds.value=selectedIds.value.length===visibleItems.value.length?[]:visibleItems.value.map(item=>item.id);
}
async function runBatch(action: "archive"|"trash") {
  if (batchBusy.value||!selectedIds.value.length) return;
  batchBusy.value=true;batchMessage.value="";
  try {
    const result=await api.batch([...selectedIds.value],action);
    selectedIds.value=result.failed.map(entry=>entry.id);
    batchMessage.value=`已完成 ${result.succeeded.length} 条${result.failed.length?`；失败 ${result.failed.length} 条：${result.failed.map(entry=>`${entry.id} · ${entry.message}`).join('；')}`:""}`;
    await loadItems();
  } catch(cause) {batchMessage.value=(cause as Error).message;await loadItems();}
  finally {batchBusy.value=false;}
}
function batchTrash() {uni.showModal({title:"移入回收站",content:`将选中的 ${selectedIds.value.length} 条资料移入回收站，可稍后恢复。`,success:result=>{if(result.confirm)runBatch("trash");}});}
function browse(type: Category | '' = '', shared = false) {
  category.value = type; source.value = shared ? 'shared' : 'mine';
  organization.value = 'all'; query.value = ''; bulk.value = false; selectedIds.value = [];
}
function favorites() { category.value = ''; source.value = 'all'; organization.value = 'favorites'; }
function storage(state:string){uni.navigateTo({url:`/pages/storage/storage?state=${state}`});}
function go(page: string) { uni.navigateTo({ url: `/pages/${page}/${page}` }); }
function dateLabel(value: string) { return value.slice(0, 16).replace("T", " "); }
</script>

<template>
  <view class="vault">
    <view class="sidebar">
      <view class="brand"><BrandMark /><view><text class="brand-name">安心匣</text><text class="brand-caption">重要信息，有序安放</text></view></view>
      <button class="nav-button" :class="{active:organization==='favorites'}" @click="favorites">我的收藏</button>
      <button class="nav-button account-root" :class="{active:!category&&source==='mine'&&organization==='all'}" @click="browse()">{{user?.username || '我的账号'}}</button>
      <button v-for="(info,key) in categories" :key="key" class="nav-button directory-child" :class="{active:category===key&&source==='mine'&&organization==='all'}" @click="browse(key as Category)"><text class="nav-name">{{info.name}}</text><text class="nav-count">{{items.filter(item=>item.is_owner&&item.category===key).length}}</text></button>
      <button class="nav-button directory-child" :class="{active:source==='shared'}" @click="browse('',true)">共享给我的资料</button>
      <button class="nav-button directory-child" @click="storage('archived')">归档</button>
      <button class="nav-button directory-child" @click="storage('trash')">回收站</button>
      <view class="nav-divider"></view>
      <button class="nav-button" @click="go('reminders')">提醒日程</button>
      <button class="nav-button" @click="go('family')">家庭共享</button>
      <button class="nav-button" @click="go('mine')">账户与设置</button>

    </view>
    <view class="workspace">
      <view class="workspace-header"><view><text class="workspace-eyebrow">安心匣 / 个人资料库</text><text class="heading">{{ heading }}</text><text class="workspace-description">把生活中重要的事，一份份妥善安放。</text></view><button class="create-button" @click="addItem()">＋ 新建资料</button></view>
      <view class="vault-overview">
        <view class="overview-story"><view><text class="overview-label">生活有序，心里有底</text><text class="overview-title">重要的，都在这一匣。</text><text class="overview-copy">为今天收好资料，为未来留一份安心。</text><button class="overview-action" @click="go('intake')">收纳一份新资料 <text>↗</text></button></view><view class="folder-art" aria-hidden="true"><view class="paper paper-back"></view><view class="paper paper-front"><view></view><view></view><view></view></view><view class="folder-cover"><text>安心匣</text><text class="folder-seal">安</text></view></view></view>
        <view class="overview-counts"><button @click="browse()"><text class="stat-caption">我的资料</text><text class="stat-number">{{loading?'—':items.filter(item=>item.is_owner).length}}<text>份</text></text><text class="stat-foot">妥善保管的生活记录 ↗</text></button><button @click="favorites"><text class="stat-caption">特别关注</text><text class="stat-number">{{loading?'—':items.filter(item=>item.favorite).length}}<text>份</text></text><text class="stat-foot">收藏的重要资料 ↗</text></button></view>
      </view>
      <view class="filters"><view class="search-box"><text class="search-icon">⌕</text><input v-model="query" class="search-input" aria-label="搜索名称、账号或持有人" placeholder="搜索名称、账号或持有人…" /><button v-if="query" class="clear-query" aria-label="清空搜索" @click="query = ''">×</button></view><picker aria-label="排序" :range="sortNames" :value="sort" @change="sort = Number($event.detail.value)"><view class="filter-select">{{ sortNames[sort] }} ▾</view></picker></view>
      <scroll-view scroll-x class="mobile-types"><view class="type-chips"><button :class="{ chosen: !category&&source==='mine'&&organization==='all' }" @click="browse()">{{user?.username||'我的资料'}}</button><button v-for="(info, key) in categories" :key="key" :class="{ chosen: category === key&&source==='mine'&&organization==='all' }" @click="browse(key as Category)">{{ info.name }}</button></view></scroll-view>
      <view class="organization-bar"><button class="small-link" @click="uni.navigateTo({url:'/pages/intake/intake'+(category?'?category='+category:'')})">粘贴与文件录入</button><button class="small-link" @click="bulk=!bulk;selectedIds=[];batchMessage=''">{{bulk?'退出选择':'批量整理'}}</button></view>
      <scroll-view scroll-x class="mobile-shortcuts"><view class="type-chips"><button :class="{chosen:organization==='favorites'}" @click="favorites">我的收藏</button><button :class="{chosen:source==='shared'}" @click="browse('',true)">共享给我的资料</button><button @click="storage('archived')">归档</button><button @click="storage('trash')">回收站</button></view></scroll-view>
      <view v-if="bulk" class="bulk-toolbar"><button class="small-link" :disabled="batchBusy || !visibleItems.length" @click="selectAll">{{selectedIds.length && selectedIds.length===visibleItems.length?'取消全选':'选择全部结果'}}</button><text>已选 {{selectedIds.length}} 条</text><button class="small-link" :disabled="!selectedIds.length||batchBusy" @click="runBatch('archive')">归档</button><button class="small-link danger" :disabled="!selectedIds.length||batchBusy" @click="batchTrash">移入回收站</button></view><view v-if="batchMessage" role="status" class="batch-message">{{batchMessage}}</view>
      <view class="list-controls"><text class="result-count">{{ loading ? '读取中' : `${visibleItems.length} 份妥善收纳的资料` }}</text><text class="library-note">只与你授权的人分享</text></view>
      <view v-if="loading" class="state-panel"><text class="state-symbol">…</text><text class="state-title">正在读取资料</text><text class="state-copy">稍等一下，你的资料即将呈现。</text></view>
      <view v-else-if="error" class="state-panel" role="alert"><text class="state-symbol">!</text><text class="state-title">暂时无法读取资料</text><text class="state-copy">{{ error }}</text><button class="secondary-button" @click="loadItems">重新加载</button></view>
      <view v-else-if="!visibleItems.length" class="state-panel"><text class="state-symbol">匣</text><text class="state-title">{{ filtered ? '没有找到符合条件的资料' : '从第一份重要资料开始' }}</text><text class="state-copy">{{ filtered ? '换一个关键词，或清除筛选再看看。' : '账号、证件或保单，都可以在这里有序保管。' }}</text><button v-if="filtered" class="secondary-button" @click="clearFilters">清除筛选</button><button v-else class="create-button" @click="addItem()">＋ 新建资料</button></view>
      <view v-show="!loading && !error && visibleItems.length" class="content-grid">
        <scroll-view scroll-y class="item-list" :scroll-top="scrollTop" @scroll="scrollTop = $event.detail.scrollTop"><button v-for="item in visibleItems" :key="item.id" class="item-row" :class="{ selected: selectedId === item.id }" @click="openItem(item)"><checkbox v-if="bulk" :checked="selectedIds.includes(item.id)" @click.stop="toggleSelection(item.id)" /><text class="item-icon" :style="{ color: categories[item.category].color, background: `${categories[item.category].color}12` }">{{ categories[item.category].icon }}</text><view class="item-summary"><text class="item-title">{{item.favorite?'★ ':''}}{{ item.title }}</text><view class="item-meta"><text>{{ categories[item.category].name }}</text><text v-if="!item.is_owner" class="shared-badge">{{ item.can_edit ? '可编辑共享' : '只读共享' }}</text><text v-if="item.images.length">{{ item.images.length }} 个附件</text></view><text class="item-date">更新于 {{ dateLabel(item.updated_at) }}</text></view></button></scroll-view>
        <scroll-view v-show="selectedId" scroll-y class="detail-pane"><view class="detail-heading"><text>资料详情</text><text class="detail-caption">仅向有权限的账户展示</text></view><ItemDetail :key="`${selectedId}-${revision}`" :item-id="selectedId" @changed="loadItems" @organized="loadItems" /></scroll-view>
      </view>
    </view>
    <view class="mobile-nav"><button class="current">资料</button><button @click="go('reminders')">提醒</button><button @click="go('mine')">我的</button></view>
    <view v-if="choosingType" class="modal-backdrop" @click.self="choosingType = false"><view class="type-dialog" role="dialog" aria-modal="true" aria-label="选择资料类型"><view class="dialog-heading"><view><text class="dialog-title">想保存什么？</text><text class="dialog-copy">选择类型，使用适合的资料模板。</text></view><button class="dialog-close" aria-label="关闭" @click="choosingType = false">×</button></view><view class="type-options"><button v-for="(info, key) in categories" :key="key" @click="addItem(key as Category)"><text class="item-icon" :style="{ color: info.color, background: `${info.color}12` }">{{ info.icon }}</text><view><text>{{ info.name }}</text><text class="option-description">{{ info.description }}</text></view></button></view></view></view>
  </view>
</template>

<style scoped>
.vault { display: flex; min-height: 100vh; color: var(--text); font-size: 14px; }
button { margin: 0; padding: 0; font-size: inherit; line-height: 1.5; color: inherit; border-radius: 14px; background: transparent; text-align: left; } button::after { border: 0; } button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.sidebar { max-height: 100vh; position: sticky; top: 0; overflow-y: auto; width: 236px; flex-shrink: 0; padding: 28px 18px 20px; background: var(--surface); border-right: 1px solid var(--border); display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 12px; margin: 0 10px 20px; }.brand>view { display: flex; flex-direction: column; gap: 3px; }.brand-name { font-size: 20px; font-weight: 700; }.brand-caption { color: var(--muted); font-size: 11px; }
.nav-caption { color: var(--muted); font-size: 11px; letter-spacing: 1px; margin: 14px 12px 10px; }.nav-button { min-height: 38px; display: flex; align-items: center; gap: 10px; padding: 8px 12px; margin-bottom: 2px; }.nav-button:hover { background: var(--accent-soft); }.nav-button.active { color: var(--accent); background: var(--accent-soft); font-weight: 650; }.nav-name { flex: 1; }.nav-count { margin-left: auto; font-size: 12px; color: var(--muted); }.type-dot { width: 7px; height: 7px; border-radius: 50%; }.nav-divider { height: 1px; background: var(--border); margin: 16px 10px 12px; }

.workspace { flex: 1; min-width: 0; padding: 32px 36px; background: var(--background); }.workspace-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 28px; }.workspace-header>view { display: flex; flex-direction: column; }.heading { font-size: 28px; font-weight: 700; margin-top: 6px; letter-spacing: -.5px; }.create-button { background: var(--accent); color: #fff; padding: 11px 18px; font-weight: 600; white-space: nowrap; }.create-button:hover { background: var(--accent-hover); }
.filters { display: flex; align-items: center; gap: 12px; }.search-box { flex: 1; display: flex; align-items: center; gap: 10px; min-width: 0; height: 46px; padding: 0 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); }.search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }.search-icon { color: var(--muted); font-size: 24px; }.search-input { flex: 1; min-width: 0; font-size: 14px; }.clear-query { padding: 6px; color: var(--muted); }.filter-select { border: 1px solid var(--border); border-radius: 14px; padding: 13px 14px; font-size: 13px; white-space: nowrap; }
.list-controls { display: flex; align-items: center; justify-content: space-between; margin: 22px 0 14px; }.result-count { color: var(--muted); font-size: 12px; }
.content-grid { display: grid; grid-template-columns: minmax(280px, .9fr) minmax(320px, 1.1fr); gap: 20px; }.item-list,.detail-pane { height: calc(100vh - 330px); min-height: 350px; }.item-row { width: 100%; display: flex; gap: 13px; align-items: center; padding: 20px 18px; margin-bottom: 12px; border: 1px solid var(--border); border-radius: 18px; background: var(--surface); }.item-row:hover { background: var(--background); }.item-row.selected { background: var(--accent-soft); border-color: var(--accent); box-shadow: none; }.item-icon { display: flex; align-items: center; justify-content: center; width: 40px; height: 44px; border-radius: 14px; flex-shrink: 0; font-size: 17px; font-weight: 650; }.item-summary { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }.item-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; }.item-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; color: var(--muted); font-size: 11px; }.shared-badge { color: var(--accent); }.item-date { font-size: 10px; color: var(--muted); }.item-chevron { color: var(--muted); font-size: 22px; }
.detail-pane { padding: 20px; background: var(--surface); border-radius: 20px; }.detail-heading { display: flex; justify-content: space-between; gap: 10px; margin: 0 0 20px; font-size: 12px; font-weight: 600; }.detail-caption { color: var(--muted); font-size: 10px; font-weight: 400; }.detail-pane :deep(.card) { box-shadow: none; border: 1px solid var(--border); padding: 18px; border-radius: 14px; }.detail-pane :deep(.detail-page) { padding-bottom: 0; }
.state-panel { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 380px; border: 1px dashed var(--border); border-radius: 14px; gap: 16px; padding: 32px; text-align: center; }.state-symbol { display: flex; align-items: center; justify-content: center; width: 64px; height: 64px; border-radius: 18px; color: var(--accent); background: var(--accent-soft); font-size: 28px; }.state-title { font-size: 19px; font-weight: 650; }.state-copy { color: var(--muted); font-size: 13px; line-height: 1.7; }.secondary-button { color: var(--accent); background: var(--accent-soft); padding: 10px 20px; }
.mobile-nav,.mobile-types { display: none; }.modal-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; background: rgba(42, 53, 43, .4); padding: 20px; }.type-dialog { width: 480px; max-width: 100%; max-height: 85vh; overflow: auto; background: var(--surface); padding: 26px; border-radius: 18px; box-shadow: 0 24px 80px rgba(52, 62, 53, .08); }.dialog-heading { display: flex; justify-content: space-between; margin-bottom: 22px; }.dialog-heading>view { display: flex; flex-direction: column; gap: 7px; }.dialog-title { font-size: 21px; font-weight: 700; }.dialog-copy { color: var(--muted); font-size: 12px; }.dialog-close { font-size: 24px; padding: 0 8px; align-self: flex-start; }.type-options { display: flex; flex-direction: column; gap: 8px; }.type-options button { display: flex; align-items: center; gap: 14px; padding: 12px; border: 1px solid var(--border); }.type-options button:hover { background: var(--background); }.type-options button>view { flex: 1; display: flex; flex-direction: column; gap: 5px; }.option-description { font-size: 11px; color: var(--muted); }
@media (max-width: 1099px) { .sidebar { width: 205px; padding: 24px 12px; }.workspace { padding: 26px 24px; }.content-grid { display: block; }.detail-pane { display: none; }.item-list { height: calc(100vh - 380px); }.item-row.selected { background: var(--surface); box-shadow: none; } }
@media (max-width: 699px) { .vault { display: block; padding-bottom: 76px; }.sidebar { display: none; }.workspace { padding: 24px 18px; min-height: calc(100vh - 100px); }.workspace-header { margin-bottom: 24px; gap: 10px; }.heading { font-size: 25px; }.create-button { font-size: 12px; padding: 10px 12px; }.filters { gap: 8px; }.filter-select { font-size: 11px; padding: 13px 9px; }.search-input { font-size: 13px; }.mobile-types { display: block; margin-top: 16px; white-space: nowrap; }.type-chips { display: inline-flex; gap: 8px; padding: 2px; }.type-chips button { font-size: 12px; padding: 7px 12px; background: var(--background); color: var(--muted); flex-shrink: 0; }.type-chips .chosen { color: var(--accent); background: var(--accent-soft); }.list-controls { margin-top: 16px; }.content-grid { border-radius: 14px; }.item-list { height: calc(100vh - 430px); min-height: 270px; }.item-row { padding: 17px 13px; }.item-title { font-size: 14px; }.item-icon { width: 35px; height: 40px; }.state-panel { min-height: 320px; padding: 24px 16px; }.state-title { font-size: 17px; }.mobile-nav { display: flex; position: fixed; bottom: 0; left: 0; right: 0; z-index: 20; background: var(--surface); border-top: 1px solid var(--border); padding: 10px 0 calc(10px + env(safe-area-inset-bottom)); }.mobile-nav button { flex: 1; text-align: center; color: var(--muted); padding: 8px; font-size: 13px; }.mobile-nav .current { color: var(--accent); font-weight: 650; }.type-dialog { padding: 22px; } }
.organization-bar,.bulk-toolbar { display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px; }.small-link { font-size:12px;color:var(--accent);padding:7px 9px; }.bulk-toolbar { background:var(--accent-soft);padding:10px;border-radius: 14px;font-size:12px; }.danger {color:#b91c1c;}.batch-message { margin-top:12px;padding:12px;background:var(--background);color:var(--muted);font-size:12px;line-height:1.7;overflow-wrap:anywhere; }
.workspace-header>view{min-width:0;flex:1}.heading{overflow-wrap:anywhere}.organization-bar>uni-picker{min-width:0;max-width:100%}.sidebar .nav-button{overflow-wrap:anywhere}
.account-root{margin-top:18px;font-weight:700}.directory-child{padding-left:28px}.mobile-shortcuts{display:none}@media(max-width:699px){.mobile-shortcuts{display:block;margin-top:12px}.mobile-shortcuts .type-chips{gap:6px}.mobile-shortcuts button{white-space:nowrap;padding:8px 10px;color:var(--accent);font-size:12px}}
</style>
