<script setup lang="ts">
import { computed } from 'vue'
import type { Store } from './model'
import { securityReport } from './logins'
const props = defineProps<{ db: Store }>()
const emit = defineEmits<{ open: [id: string]; back: [] }>()
const report = computed(() => securityReport(props.db))
const sections = {
  pending: '待确认改密',
  duplicate: '重复密码',
  weak: '可能偏弱',
  old: '至少 365 天未改',
  unknown: '暂无改密记录',
}
</script>
<template>
  <section class="health">
    <button class="link" @click="emit('back')">‹ 返回我的</button>
    <h1>密码安全检查</h1>
    <div class="login-card">
      <strong>不重复密码 {{ report.independent }} / {{ report.total }}</strong>
      <progress :value="report.independent" :max="report.total || 1"></progress>
      <small
        >仅在本机检查账号、交易所和 VPS
        的登录密码。统计已填写的密码，不含设备口令、归档和回收站。相同密码按涉及的资料条数统计。</small
      >
    </div>
    <details
      class="panel"
      v-for="(label, id) in sections"
      :open="id === 'pending' && !!report.pending.length"
    >
      <summary>{{ label }} · {{ report[id].length }}</summary>
      <small v-if="id === 'weak'">按长度不足 12 位、字符过少、重复或常见模式估计。</small>
      <small v-if="!report[id].length">没有符合条件的资料</small>
      <button v-for="entry in report[id]" :key="entry.key" class="entry" @click="emit('open', entry.key)">
        <span>{{ entry.title }}</span
        ><span class="link">查看</span>
      </button>
    </details>
  </section>
</template>
