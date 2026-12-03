<script setup lang="ts">
withDefaults(defineProps<{ loading?: boolean; error?: string; empty?: boolean; emptyText?: string }>(), { emptyText: "暂无内容" });
defineEmits<{ retry: [] }>();
</script>
<template>
  <view v-if="loading" class="page-state" role="status">正在读取，请稍候…</view>
  <view v-else-if="error" class="page-state state-error" role="alert"><text>{{error}}</text><button @click="$emit('retry')">重新加载</button></view>
  <view v-else-if="empty" class="page-state">{{emptyText}}</view>
</template>
<style scoped>
.page-state { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 42px 18px; color: var(--muted); background: var(--surface); border: 1px solid #e3e9f2; border-radius: 14px; font-size: 14px; text-align: center; line-height: 1.7; margin: 18px 0; }.state-error { color: #92400e; }.page-state button { margin: 0; padding: 0 18px; color: var(--accent); background: var(--accent-soft); border-radius: 14px; font-size: 14px; }
</style>
