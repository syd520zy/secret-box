<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { api, getToken, getUser, type Item } from "../../api";
import { categories, type Category } from "../../config";
import BrandMark from "../../components/BrandMark.vue";
import AppIcon from "../../components/AppIcon.vue";
import AppNav from "../../components/AppNav.vue";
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
const showTools = ref(false);
const revision = ref(0);
const scrollTop = ref(0);
const user = getUser();
const homeCategories = {insurance:categories.insurance,account:categories.account,document:categories.document,card:categories.card,anniversary:categories.anniversary,contract:categories.contract,note:categories.note,matter:categories.matter};
const sortNames = ["最近更新", "最近创建", "名称 A–Z"];
const heading = computed(() => organization.value === 'favorites' ? '我的收藏' : source.value === 'shared' ? '共享给我的资料' : category.value ? categories[category.value].name : '我的安心匣');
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
  <view class="vault app-home">
    <view class="home-top"><view><text class="greeting">你好，{{user?.display_name||'欢迎回来'}}</text><text class="home-title">{{heading}}</text></view><button class="user-avatar" aria-label="账户与安全" @click="go('mine')"><AppIcon name="mine" :size="33"/></button></view>
    <view class="home-hero"><text>把重要的，都收好</text><text>{{loading?'读取中':items.filter(item=>item.is_owner).length+' 份资料'}} · 已加密保管</text></view>
    <view class="home-search"><AppIcon name="search" :size="18"/><input v-model="query" aria-label="搜索我的资料" placeholder="搜索我的资料"/><button v-if="query" aria-label="清空搜索" @click="query=''">清空</button></view>
    <view class="category-grid"><button v-for="(info,key) in homeCategories" :key="key" :class="{chosen:category===key}" @click="category===key?browse():browse(key as Category)"><AppIcon :name="key" :size="25"/><text>{{({insurance:'保险',account:'账号',document:'证件',card:'银行卡',anniversary:'纪念日',contract:'合同',note:'笔记',matter:'其他'} as Record<string,string>)[key]}}</text></button></view>
    <view class="home-section-heading"><text>{{filtered?heading:'最近更新'}}</text><button @click="showTools=!showTools">管理与筛选 <AppIcon name="next" :size="13"/></button></view>
    <view v-if="showTools" class="home-tools"><view class="tool-row"><button :class="{chosen:source==='mine'&&organization==='all'}" @click="browse()">全部资料</button><button :class="{chosen:organization==='favorites'}" @click="favorites">收藏</button><button :class="{chosen:source==='shared'}" @click="browse('',true)">共享给我</button></view><view class="tool-row"><picker :range="sortNames" :value="sort" @change="sort=Number($event.detail.value)"><view class="tool-picker">{{sortNames[sort]}}</view></picker><button @click="go('intake')">文件识别录入</button><button @click="bulk=!bulk;selectedIds=[];batchMessage=''">{{bulk?'退出选择':'批量整理'}}</button></view><view class="tool-row"><button @click="storage('archived')">归档</button><button @click="storage('trash')">回收站</button></view></view>
    <view v-if="bulk" class="bulk-toolbar"><button :disabled="batchBusy" @click="selectAll">全选 / 取消</button><text>已选 {{selectedIds.length}}</text><button :disabled="!selectedIds.length||batchBusy" @click="runBatch('archive')">归档</button><button :disabled="!selectedIds.length||batchBusy" @click="batchTrash">删除</button></view><text v-if="batchMessage" class="batch-message">{{batchMessage}}</text>
    <view v-if="loading" class="state-panel"><text class="state-title">正在打开你的资料匣</text><text class="state-copy">请稍等…</text></view>
    <view v-else-if="error" class="state-panel" role="alert"><text class="state-title">暂时无法读取资料</text><text class="state-copy">{{error}}</text><button class="primary-button" @click="loadItems">重新加载</button></view>
    <view v-else-if="!visibleItems.length" class="state-panel"><AppIcon name="home" :size="36"/><text class="state-title">{{filtered?'没有找到符合条件的资料':'收好第一份重要资料'}}</text><text class="state-copy">{{filtered?'试试其他关键词或清除筛选。':'保单、账号和纪念日，都可以安心收在这里。'}}</text><button class="primary-button" @click="filtered?clearFilters():addItem()">{{filtered?'清除筛选':'添加资料'}}</button></view>
    <view v-else class="home-items"><button v-for="item in visibleItems" :key="item.id" class="home-item" @click="openItem(item)"><checkbox v-if="bulk" :checked="selectedIds.includes(item.id)" @click.stop="toggleSelection(item.id)"/><view :class="['item-symbol','symbol-'+item.category]"><AppIcon :name="item.category" :size="23"/></view><view class="home-item-text"><text>{{item.title}}<text v-if="item.favorite" class="favorite-label"> · 收藏</text></text><text>{{categories[item.category].name}} · {{item.is_owner?'更新于 '+dateLabel(item.updated_at).slice(0,10):item.can_edit?'可编辑共享':'只读共享'}}</text></view><AppIcon name="next" :size="16"/></button></view>
    <button class="floating-add" aria-label="新建资料" @click="addItem()"><AppIcon name="plus" :size="27"/></button>
    <AppNav active="home"/>
    <view v-if="choosingType" class="modal-backdrop" @click.self="choosingType=false"><view class="type-dialog" role="dialog" aria-modal="true" aria-label="选择资料类型"><view class="dialog-heading"><view><text class="dialog-title">想保存什么？</text><text class="dialog-copy">选择资料类型，开始安心收纳。</text></view><button aria-label="关闭" @click="choosingType=false">关闭</button></view><view class="type-options"><button v-for="(info,key) in categories" :key="key" @click="addItem(key as Category)"><AppIcon :name="key"/><view><text>{{info.name}}</text><text class="option-description">{{info.description}}</text></view><AppIcon name="next" :size="16"/></button></view></view></view>
  </view>
</template>
