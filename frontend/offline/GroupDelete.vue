<script setup lang="ts">
import { reactive } from 'vue'
import type { GroupRemoval, RecordItem } from './model'
const props = defineProps<{
  name: string
  names: string[]
  items: RecordItem[]
  busy: boolean
  error: string
}>()
const emit = defineEmits<{ cancel: []; remove: [plan: GroupRemoval] }>()
const plan = reactive<GroupRemoval>({ action: 'move', target: '', selected: [] })
defineExpose({ plan })
function submit() {
  if (
    plan.action === 'trash' &&
    props.items.length &&
    !window.confirm('同时将 ' + props.items.length + ' 条资料移入回收站？')
  )
    return
  emit('remove', plan)
}
</script>
<template>
  <form class="panel sheet" @submit.prevent="submit">
    <h2>删除「{{ name }}」</h2>
    <p v-if="!items.length">此分组没有待处理的资料。</p>
    <template v-else>
      <small>共 {{ items.length }} 条资料，含已归档资料。删除分组不影响其他分类。</small>
      <label
        >分组内的资料<select v-model="plan.action">
          <option value="move">全部移到其他分组</option>
          <option value="split">选择部分资料移动</option>
          <option value="trash">全部移入回收站</option>
        </select></label
      >
      <label v-if="plan.action !== 'trash'"
        >移到<select v-model="plan.target">
          <option value="">默认分组</option>
          <option v-for="g in names.filter((t) => t !== name)" :key="g">{{ g }}</option>
        </select></label
      >
      <template v-if="plan.action === 'split'">
        <small>已选 {{ plan.selected.length }} 条。未选资料回到默认分组，不会删除。</small>
        <div class="group-pick">
          <label class="check" v-for="r in items" :key="r.key"
            ><input type="checkbox" v-model="plan.selected" :value="r.key" />{{ r.title
            }}{{ r.archived_at ? '（归档）' : '' }}</label
          >
        </div>
      </template>
    </template>
    <p class="error" v-if="error">{{ error }}</p>
    <div class="split-actions">
      <button type="button" @click="emit('cancel')" :disabled="busy">取消</button>
      <button class="primary" :disabled="busy || (plan.action === 'split' && !plan.selected.length)">
        确认删除分组
      </button>
    </div>
  </form>
</template>
