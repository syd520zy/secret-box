<script setup lang="ts">
import AppIcon from './AppIcon.vue';
defineProps<{title:string}>();
function back(){uni.navigateBack({fail:()=>uni.redirectTo({url:'/pages/home/home'})});}
</script>
<template><view class="app-header"><button aria-label="返回" @click="back"><AppIcon name="back"/></button><text>{{title}}</text><view class="header-end"><slot/></view></view></template>
