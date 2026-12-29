<script setup lang="ts">
import { ref, watch } from 'vue'
import { randomPassword, strength, type Pool } from './logins'
defineProps<{ stage: boolean; busy: boolean; copied: boolean; error: string }>()
const emit = defineEmits<{ apply: [value: string]; copy: [value: string]; cancel: [] }>()
const pools: Record<Pool, string> = {
  upper: '大写 A–Z',
  lower: '小写 a–z',
  digits: '数字 0–9',
  symbols: '特殊字符',
}
const size = ref(20)
const enabled = ref(Object.keys(pools) as Pool[])
const exclude = ref(true)
const visible = ref(false)
const password = ref('')
const warning = ref('')
const generation = ref(0)
const lastCopy = ref(-1)
function copy() {
  lastCopy.value = generation.value
  emit('copy', password.value)
}
function refresh() {
  generation.value++
  password.value = warning.value = ''
  try {
    password.value = randomPassword(size.value, enabled.value, exclude.value)
  } catch (e) {
    warning.value = e instanceof Error ? e.message : '生成失败，请重试'
  }
}
watch([size, enabled, exclude], refresh, { immediate: true })
</script>
<template>
  <div class="mask" @click.self="!busy && emit('cancel')">
    <form
      class="panel sheet"
      role="dialog"
      aria-label="随机生成强密码"
      autocomplete="off"
      @submit.prevent="password && emit('apply', password)"
    >
      <h2>随机生成强密码</h2>
      <label
        >密码长度（8～128 位）<input
          type="number"
          inputmode="numeric"
          v-model.number="size"
          min="8"
          max="128"
          required
      /></label>
      <div class="pool-grid">
        <label v-for="(label, key) in pools" class="check"
          ><input type="checkbox" v-model="enabled" :value="key" />{{ label }}</label
        >
      </div>
      <label class="check"><input type="checkbox" v-model="exclude" />排除易混淆字符 0 O o 1 I l</label>
      <div v-if="password" class="generated" @copy.prevent>
        <code>{{ visible ? password : '••••••••••••' }}</code
        ><small>强度估计 · {{ strength(password) }}</small>
      </div>
      <p class="error" v-if="warning || error">{{ warning || error }}</p>
      <div class="login-actions">
        <button type="button" @click="visible = !visible">{{ visible ? '隐藏' : '显示' }}</button>
        <button type="button" @click="refresh">重新生成</button>
        <button v-if="!stage" type="button" :disabled="!password || busy" @click="copy">
          {{ copied && generation === lastCopy ? '已复制' : '复制' }}
        </button>
      </div>
      <small v-if="stage">先加密暂存，再从详情复制。原密码保留到你确认改密成功。</small>
      <div class="split-actions">
        <button type="button" @click="emit('cancel')" :disabled="busy">取消</button>
        <button class="primary confirm" :disabled="!password || busy">
          {{ stage ? '暂存新密码' : '填入密码' }}
        </button>
      </div>
    </form>
  </div>
</template>
