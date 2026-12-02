<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { api, getToken, getUser, type Folder, type Item } from "../../api";
import { categories, type Category } from "../../config";
import ItemDetail from "../../components/ItemDetail.vue";
import { matchesSearch } from '../../utils/search';

const items = ref<Item[]>([]);
const folders = ref<Folder[]>([]);
const organization = ref("all");
const bulk = ref(false);
const selectedIds = ref<number[]>([]);
const batchBusy = ref(false);
const batchMessage = ref("");
const organizationOptions = computed(() => [{name:"全部文件夹",value:"all"},{name:"我的收藏",value:"favorites"},{name:"未分类",value:"unfiled"},...folders.value.map(folder=>({name:folder.name,value:`folder:${folder.id}`}))]);
const category = ref<Category | "">("");
const query = ref("");
const source = ref("all");
const sort = ref(0);
const selectedId = ref(0);
const loading = ref(true);
const error = ref("");
const choosingType = ref(false);
const revision = ref(0);
const scrollTop = ref(0);
const user = getUser();
const sortNames = ["最近更新", "最近创建", "名称 A–Z"];
const heading = computed(() => category.value ? categories[category.value].name : organization.value === "all" ? "全部资料" : organizationOptions.value.find(option=>option.value===organization.value)?.name || "全部资料");
const visibleItems = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return items.value.filter(item => (!category.value || item.category === category.value)
    && (source.value !== "mine" || item.is_owner) && (source.value !== "shared" || !item.is_owner)
    && (organization.value !== "favorites" || item.favorite)
    && (organization.value !== "unfiled" || item.folder_id === null)
    && (!organization.value.startsWith("folder:") || item.folder_id === Number(organization.value.slice(7)))
    && (!keyword || matchesSearch(item,keyword)))
    .sort((a, b) => sort.value === 2 ? a.title.localeCompare(b.title, "zh-CN")
      : (sort.value === 1 ? b.created_at.localeCompare(a.created_at) : b.updated_at.localeCompare(a.updated_at)) || b.id - a.id);
});
const filtered = computed(() => Boolean(category.value || query.value || source.value !== "all" || organization.value !== "all"));
onShow(() => { if (!getToken()) return uni.reLaunch({ url: "/pages/login/login" }); loadItems(); });
watch(visibleItems, list => { selectedIds.value=selectedIds.value.filter(id=>list.some(item=>item.id===id)); if (!list.some(item => item.id === selectedId.value)) selectedId.value = list[0]?.id || 0; });
async function loadItems() {
  const previousScrollTop = scrollTop.value;
  loading.value = true; error.value = "";
  try {
    [items.value,folders.value] = await Promise.all([api.list(),api.folders()]);
    if (organization.value.startsWith("folder:") && !folders.value.some(folder=>`folder:${folder.id}`===organization.value)) organization.value="all";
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
function clearFilters() { category.value = ""; query.value = ""; source.value = "all"; organization.value="all"; }
function openItem(item: Item) {
  if (bulk.value) { toggleSelection(item.id); return; }
  if (uni.getSystemInfoSync().windowWidth >= 1100) selectedId.value = item.id;
  else uni.navigateTo({ url: `/pages/detail/detail?id=${item.id}` });
}
function addItem(type?: Category) {
  if (!type && !category.value) { choosingType.value = true; return; }
  choosingType.value = false;
  uni.navigateTo({ url: `/pages/edit/edit?category=${type || category.value}${organization.value.startsWith("folder:")?`&folder=${organization.value.slice(7)}`:""}` });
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
async function runBatch(action: "move"|"archive"|"trash", folder_id?: number|null) {
  if (batchBusy.value||!selectedIds.value.length) return;
  batchBusy.value=true;batchMessage.value="";
  try {
    const result=await api.batch([...selectedIds.value],action,folder_id);
    selectedIds.value=result.failed.map(entry=>entry.id);
    batchMessage.value=`已完成 ${result.succeeded.length} 条${result.failed.length?`；失败 ${result.failed.length} 条：${result.failed.map(entry=>`${entry.id} · ${entry.message}`).join('；')}`:""}`;
    await loadItems();
  } catch(cause) {batchMessage.value=(cause as Error).message;await loadItems();}
  finally {batchBusy.value=false;}
}
function batchTrash() {uni.showModal({title:"移入回收站",content:`将选中的 ${selectedIds.value.length} 条资料移入回收站，可稍后恢复。`,success:result=>{if(result.confirm)runBatch("trash");}});}
function folderName(folder?:Folder) {
  uni.showModal({title:folder?"重命名文件夹":"新建文件夹",editable:true,content:folder?.name||"",placeholderText:"文件夹名称",success:async result=>{
    if(!result.confirm)return;
    const name=(result.content||"").trim();
    if(!name)return uni.showToast({title:"文件夹名称不能为空",icon:"none"});
    try {const saved=await api.saveFolder(name,folder?.id);organization.value=`folder:${saved.id}`;await loadItems();}
    catch(cause){uni.showToast({title:(cause as Error).message,icon:"none"});}
  }});
}
function manageFolder() {
  const folder=folders.value.find(value=>`folder:${value.id}`===organization.value);
  uni.showActionSheet({itemList:folder?["新建文件夹","重命名当前文件夹","删除当前文件夹"]:["新建文件夹"],success:result=>{
    if(result.tapIndex===0)return folderName();
    if(result.tapIndex===1)return folderName(folder);
    if(!folder)return;
    uni.showModal({title:"删除文件夹",content:"资料不会删除，将移回未分类。是否继续？",success:async confirmation=>{
      if(!confirmation.confirm)return;
      try {await api.deleteFolder(folder.id);organization.value="all";await loadItems();}
      catch(cause){uni.showToast({title:(cause as Error).message,icon:"none"});}
    }});
  }});
}
function storage(state:string){uni.navigateTo({url:`/pages/storage/storage?state=${state}`});}
function go(page: string) { uni.navigateTo({ url: `/pages/${page}/${page}` }); }
function dateLabel(value: string) { return value.slice(0, 16).replace("T", " "); }
</script>

<template>
  <view class="vault">
    <view class="sidebar">
      <view class="brand"><text class="brand-mark">匣</text><view><text class="brand-name">安心匣</text><text class="brand-caption">重要信息，有序安放</text></view></view>
      <text class="nav-caption">我的资料库</text>
      <button class="nav-button" :class="{ active: !category && organization==='all' }" @click="category = '';organization='all'"><text>全部资料</text><text class="nav-count">{{ items.length }}</text></button>
      <button class="nav-button" :class="{active:organization==='favorites'}" @click="organization='favorites'">★ 我的收藏</button>
      <text class="nav-caption">资料类型</text>
      <button v-for="(info, key) in categories" :key="key" class="nav-button" :class="{ active: category === key }" @click="category = key as Category"><text class="type-dot" :style="{ background: info.color }"></text><text class="nav-name">{{ info.name }}</text><text class="nav-count">{{ items.filter(item => item.category === key).length }}</text></button>
      <text class="nav-caption">文件夹</text><button class="nav-button" :class="{active:organization==='unfiled'}" @click="organization='unfiled'">未分类</button><button v-for="folder in folders" :key="folder.id" class="nav-button" :class="{active:organization===`folder:${folder.id}`}" @click="organization=`folder:${folder.id}`">▤ {{folder.name}}</button><button class="nav-button" @click="manageFolder">＋ 管理文件夹</button>
      <view class="nav-divider"></view><button class="nav-button" @click="storage('archived')">归档资料 ↗</button><button class="nav-button" @click="storage('trash')">回收站 ↗</button>
      <button class="nav-button" @click="go('reminders')">提醒日程 <text class="nav-arrow">↗</text></button>
      <button class="nav-button" @click="go('family')">家庭共享 <text class="nav-arrow">↗</text></button>
      <button class="nav-button" @click="go('mine')">账户与设置 <text class="nav-arrow">↗</text></button>
      <view class="sidebar-account"><text class="avatar">{{ user?.display_name?.slice(0, 1) || '我' }}</text><view><text>{{ user?.display_name || '我的账户' }}</text><text class="account-caption">个人资料空间</text></view></view>
    </view>
    <view class="workspace">
      <view class="workspace-header"><view><text class="eyebrow">我的安心匣</text><text class="heading">{{ heading }}</text><text class="subtitle">让每一份重要信息，都容易找到。</text></view><button class="create-button" @click="addItem()">＋ 新建资料</button></view>
      <view class="filters"><view class="search-box"><text class="search-icon">⌕</text><input v-model="query" class="search-input" aria-label="搜索名称、账号或持有人" placeholder="搜索名称、账号或持有人…" /><button v-if="query" class="clear-query" aria-label="清空搜索" @click="query = ''">×</button></view><picker aria-label="排序" :range="sortNames" :value="sort" @change="sort = Number($event.detail.value)"><view class="filter-select">{{ sortNames[sort] }} ▾</view></picker></view>
      <scroll-view scroll-x class="mobile-types"><view class="type-chips"><button :class="{ chosen: !category }" @click="category = ''">全部</button><button v-for="(info, key) in categories" :key="key" :class="{ chosen: category === key }" @click="category = key as Category">{{ info.name }}</button></view></scroll-view>
      <view class="organization-bar"><picker :range="organizationOptions.map(option=>option.name)" :value="organizationOptions.findIndex(option=>option.value===organization)" @change="organization=organizationOptions[Number($event.detail.value)].value"><view class="filter-select">{{organizationOptions.find(option=>option.value===organization)?.name}} ▾</view></picker><button class="small-link" @click="manageFolder">管理文件夹</button><button class="small-link" @click="bulk=!bulk;selectedIds=[];batchMessage=''">{{bulk?'退出选择':'批量整理'}}</button></view>
      <view v-if="bulk" class="bulk-toolbar"><button class="small-link" :disabled="batchBusy" @click="selectAll">{{selectedIds.length===visibleItems.length?'取消全选':'选择全部结果'}}</button><text>已选 {{selectedIds.length}} 条</text><picker :disabled="!selectedIds.length||batchBusy" :range="['未分类',...folders.map(folder=>folder.name)]" @change="runBatch('move',Number($event.detail.value)?folders[Number($event.detail.value)-1].id:null)"><view class="small-link">移动文件夹 ▾</view></picker><button class="small-link" :disabled="!selectedIds.length||batchBusy" @click="runBatch('archive')">归档</button><button class="small-link danger" :disabled="!selectedIds.length||batchBusy" @click="batchTrash">移入回收站</button></view><view v-if="batchMessage" role="status" class="batch-message">{{batchMessage}}</view>
      <view class="list-controls"><view class="source-tabs"><button :class="{ chosen: source === 'all' }" @click="source = 'all'">全部</button><button :class="{ chosen: source === 'mine' }" @click="source = 'mine'">我的</button><button :class="{ chosen: source === 'shared' }" @click="source = 'shared'">共享给我</button></view><text class="result-count">{{ loading ? '读取中' : `${visibleItems.length} 条资料` }}</text></view>
      <view v-if="loading" class="state-panel"><text class="state-symbol">…</text><text class="state-title">正在读取资料</text><text class="state-copy">稍等一下，你的资料即将呈现。</text></view>
      <view v-else-if="error" class="state-panel" role="alert"><text class="state-symbol">!</text><text class="state-title">暂时无法读取资料</text><text class="state-copy">{{ error }}</text><button class="secondary-button" @click="loadItems">重新加载</button></view>
      <view v-else-if="!visibleItems.length" class="state-panel"><text class="state-symbol">匣</text><text class="state-title">{{ filtered ? '没有找到符合条件的资料' : '从第一份重要资料开始' }}</text><text class="state-copy">{{ filtered ? '换一个关键词，或清除筛选再看看。' : '账号、证件或保单，都可以在这里有序保管。' }}</text><button v-if="filtered" class="secondary-button" @click="clearFilters">清除筛选</button><button v-else class="create-button" @click="addItem()">＋ 新建资料</button></view>
      <view v-show="!loading && !error && visibleItems.length" class="content-grid">
        <scroll-view scroll-y class="item-list" :scroll-top="scrollTop" @scroll="scrollTop = $event.detail.scrollTop"><button v-for="item in visibleItems" :key="item.id" class="item-row" :class="{ selected: selectedId === item.id }" @click="openItem(item)"><checkbox v-if="bulk" :checked="selectedIds.includes(item.id)" @click.stop="toggleSelection(item.id)" /><text class="item-icon" :style="{ color: categories[item.category].color, background: `${categories[item.category].color}12` }">{{ categories[item.category].icon }}</text><view class="item-summary"><text class="item-title">{{item.favorite?'★ ':''}}{{ item.title }}</text><view class="item-meta"><text>{{ categories[item.category].name }}</text><text v-if="!item.is_owner" class="shared-badge">{{ item.can_edit ? '可编辑共享' : '只读共享' }}</text><text v-if="item.images.length">{{ item.images.length }} 个附件</text></view><text class="item-date">更新于 {{ dateLabel(item.updated_at) }}</text></view><text class="item-chevron">›</text></button></scroll-view>
        <scroll-view v-show="selectedId" scroll-y class="detail-pane"><view class="detail-heading"><text>资料详情</text><text class="detail-caption">仅向有权限的账户展示</text></view><ItemDetail :key="`${selectedId}-${revision}`" :item-id="selectedId" @changed="loadItems" @organized="loadItems" /></scroll-view>
      </view>
    </view>
    <view class="mobile-nav"><button class="current">资料</button><button @click="go('reminders')">提醒</button><button @click="go('mine')">我的</button></view>
    <view v-if="choosingType" class="modal-backdrop" @click.self="choosingType = false"><view class="type-dialog" role="dialog" aria-modal="true" aria-label="选择资料类型"><view class="dialog-heading"><view><text class="dialog-title">想保存什么？</text><text class="dialog-copy">选择类型，使用适合的资料模板。</text></view><button class="dialog-close" aria-label="关闭" @click="choosingType = false">×</button></view><view class="type-options"><button v-for="(info, key) in categories" :key="key" @click="addItem(key as Category)"><text class="item-icon" :style="{ color: info.color, background: `${info.color}12` }">{{ info.icon }}</text><view><text>{{ info.name }}</text><text class="option-description">{{ info.description }}</text></view><text>›</text></button></view></view></view>
  </view>
</template>

<style scoped>
.vault { display: flex; min-height: 100vh; color: #25324a; font-size: 14px; }
button { margin: 0; padding: 0; font-size: inherit; line-height: 1.5; color: inherit; border-radius: 8px; background: transparent; text-align: left; } button::after { border: 0; } button:focus-visible { outline: 2px solid #315dd7; outline-offset: 3px; }
.sidebar { max-height: 100vh; position: sticky; top: 0; overflow-y: auto; width: 236px; flex-shrink: 0; padding: 28px 18px 20px; background: #f8faff; border-right: 1px solid #e2e8f0; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 12px; margin: 0 10px 34px; }.brand>view { display: flex; flex-direction: column; gap: 3px; }.brand-mark { width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 12px; background: #2d52bf; color: white; font-size: 22px; }.brand-name { font-size: 20px; font-weight: 700; }.brand-caption { color: #64748b; font-size: 11px; }
.nav-caption { color: #64748b; font-size: 11px; letter-spacing: 1px; margin: 14px 12px 10px; }.nav-button { min-height: 43px; display: flex; align-items: center; gap: 10px; padding: 10px 12px; margin-bottom: 4px; }.nav-button:hover { background: #eef2fa; }.nav-button.active { color: #254eb8; background: #e8eefd; font-weight: 650; }.nav-name { flex: 1; }.nav-count { margin-left: auto; font-size: 12px; color: #64748b; }.type-dot { width: 7px; height: 7px; border-radius: 50%; }.nav-divider { height: 1px; background: #e2e8f0; margin: 24px 10px 15px; }.nav-arrow { margin-left: auto; color: #64748b; }
.sidebar-account { display: flex; gap: 10px; align-items: center; margin: auto 10px 0; padding-top: 40px; }.avatar { width: 34px; height: 34px; border-radius: 50%; background: #e3eafa; color: #3556a8; text-align: center; line-height: 34px; }.sidebar-account>view { display: flex; flex-direction: column; gap: 4px; }.account-caption { font-size: 11px; color: #64748b; }
.workspace { flex: 1; min-width: 0; padding: 32px 36px; background: #fff; }.workspace-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 28px; }.workspace-header>view { display: flex; flex-direction: column; }.eyebrow { font-size: 11px; color: #64748b; letter-spacing: 1px; }.heading { font-size: 28px; font-weight: 700; margin-top: 6px; letter-spacing: -.5px; }.subtitle { color: #64748b; font-size: 13px; margin-top: 8px; }.create-button { background: #2d52bf; color: #fff; padding: 11px 18px; font-weight: 600; white-space: nowrap; }.create-button:hover { background: #2145ab; }
.filters { display: flex; align-items: center; gap: 12px; }.search-box { flex: 1; display: flex; align-items: center; gap: 10px; min-width: 0; height: 46px; padding: 0 14px; border: 1px solid #dfe5ef; border-radius: 9px; background: #f8fafd; }.search-box:focus-within { border-color: #7590db; box-shadow: 0 0 0 3px #eaf0ff; }.search-icon { color: #64748b; font-size: 24px; }.search-input { flex: 1; min-width: 0; font-size: 14px; }.clear-query { padding: 6px; color: #64748b; }.filter-select { border: 1px solid #dfe5ef; border-radius: 9px; padding: 13px 14px; font-size: 13px; white-space: nowrap; }
.list-controls { display: flex; align-items: center; justify-content: space-between; margin: 22px 0 14px; }.source-tabs { display: flex; gap: 6px; }.source-tabs button { padding: 7px 12px; color: #64748b; font-size: 13px; }.source-tabs .chosen { background: #eef2fb; color: #2d52bf; font-weight: 600; }.result-count { color: #64748b; font-size: 12px; }
.content-grid { display: grid; grid-template-columns: minmax(280px, .9fr) minmax(320px, 1.1fr); border: 1px solid #e5eaf2; border-radius: 12px; overflow: hidden; }.item-list,.detail-pane { height: calc(100vh - 390px); min-height: 350px; }.item-row { width: 100%; display: flex; gap: 13px; align-items: center; padding: 20px 18px; border-bottom: 1px solid #edf0f5; border-radius: 0; }.item-row:hover { background: #f8faff; }.item-row.selected { background: #eff4ff; box-shadow: inset 3px 0 #315dd7; }.item-icon { display: flex; align-items: center; justify-content: center; width: 40px; height: 44px; border-radius: 9px; flex-shrink: 0; font-size: 17px; font-weight: 650; }.item-summary { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }.item-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; }.item-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; color: #64748b; font-size: 11px; }.shared-badge { color: #4864a2; }.item-date { font-size: 10px; color: #64748b; }.item-chevron { color: #9ca9bd; font-size: 22px; }
.detail-pane { padding: 20px; background: #fafbfd; border-left: 1px solid #e5eaf2; }.detail-heading { display: flex; justify-content: space-between; gap: 10px; margin: 0 0 20px; font-size: 12px; font-weight: 600; }.detail-caption { color: #64748b; font-size: 10px; font-weight: 400; }.detail-pane :deep(.card) { box-shadow: none; border: 1px solid #e7ecf4; padding: 18px; border-radius: 10px; }.detail-pane :deep(.detail-page) { padding-bottom: 0; }
.state-panel { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 380px; border: 1px dashed #dfe5ef; border-radius: 12px; gap: 16px; padding: 32px; text-align: center; }.state-symbol { display: flex; align-items: center; justify-content: center; width: 64px; height: 64px; border-radius: 18px; color: #7890c5; background: #f0f4fc; font-size: 28px; }.state-title { font-size: 19px; font-weight: 650; }.state-copy { color: #64748b; font-size: 13px; line-height: 1.7; }.secondary-button { color: #3155b5; background: #edf2ff; padding: 10px 20px; }
.mobile-nav,.mobile-types { display: none; }.modal-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; background: #15233a65; padding: 20px; }.type-dialog { width: 480px; max-width: 100%; max-height: 85vh; overflow: auto; background: #fff; padding: 26px; border-radius: 18px; box-shadow: 0 24px 80px #10203a30; }.dialog-heading { display: flex; justify-content: space-between; margin-bottom: 22px; }.dialog-heading>view { display: flex; flex-direction: column; gap: 7px; }.dialog-title { font-size: 21px; font-weight: 700; }.dialog-copy { color: #64748b; font-size: 12px; }.dialog-close { font-size: 24px; padding: 0 8px; align-self: flex-start; }.type-options { display: flex; flex-direction: column; gap: 8px; }.type-options button { display: flex; align-items: center; gap: 14px; padding: 12px; border: 1px solid #e5eaf2; }.type-options button:hover { background: #f5f8ff; }.type-options button>view { flex: 1; display: flex; flex-direction: column; gap: 5px; }.option-description { font-size: 11px; color: #64748b; }
@media (max-width: 1099px) { .sidebar { width: 205px; padding: 24px 12px; }.workspace { padding: 26px 24px; }.content-grid { display: block; }.detail-pane { display: none; }.item-list { height: calc(100vh - 380px); }.item-row.selected { background: #fff; box-shadow: none; } }
@media (max-width: 699px) { .vault { display: block; padding-bottom: 76px; }.sidebar { display: none; }.workspace { padding: 24px 18px; min-height: calc(100vh - 100px); }.workspace-header { margin-bottom: 24px; gap: 10px; }.heading { font-size: 25px; }.eyebrow { font-size: 10px; }.subtitle { font-size: 11px; }.create-button { font-size: 12px; padding: 10px 12px; }.filters { gap: 8px; }.filter-select { font-size: 11px; padding: 13px 9px; }.search-input { font-size: 13px; }.mobile-types { display: block; margin-top: 16px; white-space: nowrap; }.type-chips { display: inline-flex; gap: 8px; padding: 2px; }.type-chips button { font-size: 12px; padding: 7px 12px; background: #f4f6fa; color: #64748b; flex-shrink: 0; }.type-chips .chosen { color: #2d52bf; background: #eaf0fd; }.list-controls { margin-top: 16px; }.source-tabs button { font-size: 12px; padding: 7px 9px; }.content-grid { border-radius: 10px; }.item-list { height: calc(100vh - 430px); min-height: 270px; }.item-row { padding: 17px 13px; }.item-title { font-size: 14px; }.item-icon { width: 35px; height: 40px; }.state-panel { min-height: 320px; padding: 24px 16px; }.state-title { font-size: 17px; }.mobile-nav { display: flex; position: fixed; bottom: 0; left: 0; right: 0; z-index: 20; background: #ffffffed; border-top: 1px solid #e5eaf2; padding: 10px 0 calc(10px + env(safe-area-inset-bottom)); }.mobile-nav button { flex: 1; text-align: center; color: #64748b; padding: 8px; font-size: 13px; }.mobile-nav .current { color: #2d52bf; font-weight: 650; }.type-dialog { padding: 22px; } }
.organization-bar,.bulk-toolbar { display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px; }.organization-bar .filter-select { padding:8px 12px; }.small-link { font-size:12px;color:#3155b5;padding:7px 9px; }.bulk-toolbar { background:#eef3ff;padding:10px;border-radius:8px;font-size:12px; }.danger {color:#b91c1c;}.batch-message { margin-top:12px;padding:12px;background:#f5f7fc;color:#53647c;font-size:12px;line-height:1.7;overflow-wrap:anywhere; }
.workspace-header>view{min-width:0;flex:1}.heading{overflow-wrap:anywhere}.organization-bar>uni-picker{min-width:0;max-width:100%}.organization-bar .filter-select{overflow:hidden;text-overflow:ellipsis}.sidebar .nav-button{overflow-wrap:anywhere}
</style>
