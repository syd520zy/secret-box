<script setup lang="ts">
withDefaults(defineProps<{name:string;size?:number}>(),{size:22});
const names:Record<string,string>={insurance:'shield-plus',account:'key',document:'identification-card',card:'credit-card',anniversary:'calendar-heart',contract:'file-text',note:'note-pencil',matter:'squares-four',home:'folder-simple',reminders:'bell',family:'users',mine:'user-circle',search:'magnifying-glass',plus:'plus',back:'caret-left',next:'caret-right',lock:'lock-key',backup:'cloud-arrow-up',archive:'archive',trash:'trash',audit:'clock-counter-clockwise',settings:'gear',edit:'pencil-simple',share:'share-network',file:'file-pdf',check:'check-circle'};
</script>
<template><text aria-hidden="true" :class="['app-icon','ph','ph-'+(names[name]||name)]" :style="{fontSize:size+'px'}"></text></template>
<style scoped>.app-icon{display:inline-flex;align-items:center;justify-content:center;line-height:1;flex-shrink:0}</style>
