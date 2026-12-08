<script setup lang="ts">
import AppIcon from './AppIcon.vue';
const props=defineProps<{active:string;confirmLeave?:boolean}>();
const tabs=[{key:'home',name:'资料'},{key:'reminders',name:'提醒'},{key:'family',name:'家庭'},{key:'mine',name:'我的'}];
function go(page:string){if(getCurrentPages().at(-1)?.route===`pages/${page}/${page}`)return;const leave=()=>{
  const stack=getCurrentPages();
  const previous=stack.at(-2);
  if(previous?.route===`pages/${page}/${page}`)uni.navigateBack();
  else uni.redirectTo({url:`/pages/${page}/${page}`});
};if(props.confirmLeave)uni.showModal({title:'内容尚未保存',content:'离开此页面会放弃未保存的修改，确定继续吗？',confirmText:'放弃修改',success:result=>{if(result.confirm)leave();}});else leave();}
</script>
<template><view class="app-bottom-nav" role="navigation" aria-label="主导航"><button v-for="tab in tabs" :key="tab.key" :class="{active:active===tab.key}" :aria-current="active===tab.key?'page':undefined" @click="go(tab.key)"><view><AppIcon :name="tab.key" :size="23"/><text>{{tab.name}}</text></view></button></view></template>
