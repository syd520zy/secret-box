<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { availableFields, fillLabel, names, type LoginField } from './logins'
import type { RecordItem } from './model'
const props = defineProps<{ items: RecordItem[]; row: RecordItem }>()
const emit = defineEmits<{ apply: [id: string, keys: LoginField[]] }>()
const id = ref('')
const search = ref('')
const checked = ref<LoginField[]>([])
const available = computed(() =>
  props.items.filter((x) => x.key !== props.row.key && availableFields(x).length),
)
const choices = computed(() =>
  available.value.filter((x) => x.title.toLowerCase().includes(search.value.trim().toLowerCase())),
)
const source = computed(() => choices.value.find((x) => x.key === id.value))
const allowed = computed(() =>
  source.value
    ? availableFields(source.value).filter((k) => k !== 'password' || !props.row.pendingPassword)
    : [],
)
watch(search, () => (id.value = ''))
watch(allowed, (keys) => (checked.value = [...keys]))
</script>
<template>
  <details class="login-card">
    <summary>从其他资料填入</summary>
    <small v-if="!available.length"
      >请先编辑另一条账号资料，在「允许其他资料填入」中勾选可用字段并保存。</small
    >
    <template v-else>
      <input v-if="available.length > 5" type="search" v-model="search" placeholder="搜索来源名称" />
      <label
        >来源资料<select v-model="id">
          <option value="">请选择账号资料</option>
          <option v-for="r in choices" :key="r.key" :value="r.key">
            {{ fillLabel(r) }}
          </option>
        </select></label
      >
      <template v-if="source">
        <div class="pool-grid">
          <label v-for="k in allowed" :key="k" class="check">
            <input type="checkbox" :value="k" v-model="checked" />填入{{ names[k] }}
          </label>
        </div>
        <small v-if="row.pendingPassword">请先处理待确认的新密码，才能填入密码。</small>
        <small>只复制本次勾选的内容，后续修改互不影响。</small>
        <button type="button" :disabled="!checked.length" @click="emit('apply', id, [...checked])">
          填入所选内容
        </button>
      </template>
    </template>
  </details>
</template>
