<script setup lang="ts">
import { computed } from 'vue'
import { lunarCalendar, parseLunar, nextLunar, fromSolar, originalSolar } from './lunar'
import { today, type RecordItem } from './model'
const props = defineProps<{ row: RecordItem }>()
const lunar = computed(() => lunarCalendar(props.row.data.calendar))
const value = computed({
  get: () => String(props.row.data.calendar || '').replace(/^(农历|阴历)\s*/, ''),
  set: (v) => (props.row.data.calendar = '农历 ' + v),
})
const equivalent = computed(() => fromSolar(props.row.data.date || ''))
const info = computed(() => parseLunar(value.value, true))
const next = computed(() => (info.value ? nextLunar(info.value, today()) : undefined))
function switchCalendar(isLunar: boolean) {
  if (lunar.value === isLunar) return
  const d = props.row.data
  if (isLunar) {
    d.calendar = equivalent.value?.label || '农历 '
    delete d.date
  } else {
    d.date = (info.value && originalSolar(info.value)) || next.value || ''
    d.calendar = '公历'
  }
}
</script>
<template>
  <div class="anniversary-date">
    <div class="pool-grid">
      <button type="button" :class="{ sel: !lunar }" @click="switchCalendar(false)">公历</button>
      <button type="button" :class="{ sel: lunar }" @click="switchCalendar(true)">农历</button>
    </div>
    <template v-if="lunar">
      <label
        >农历日期<input v-model="value" placeholder="如 正月初八、闰六月初一、8月15日" maxlength="48"
      /></label>
      <small v-if="next">{{ info?.label }} · 下次公历 {{ next }}</small>
      <small v-else>请核对农历月日。年份可不填，闰月请写明“闰”。</small>
    </template>
    <template v-else
      ><label>公历日期<input type="date" v-model="row.data.date" /></label>
      <small v-if="equivalent">对应{{ equivalent.label }}，切换为农历可按农历过纪念日。</small></template
    >
  </div>
</template>
