<script setup lang="ts">
import { computed, ref } from 'vue'
import { validTiming } from './model'
import { chosenDate, noticeFor, type Choice, type Timing } from './date-settings'
const props = defineProps<{
  options: Choice[]
  defaults: Timing
  batch: boolean
  configure: boolean
  busy: boolean
  error: string
  notify: boolean
}>()
const emit = defineEmits<{ cancel: []; submit: [timing: Timing | null] }>()
const timing = ref({ ...props.defaults })
defineExpose({timing})
const selected = computed(() => props.options.filter((c) => c.checked))
const all = computed(() => selected.value.length === props.options.length)
function toggle() {
  const on = !all.value
  for (const c of props.options) c.checked = on
}
const canSave = computed(
  () => selected.value.length > 0 && validTiming(timing.value.advance, timing.value.time),
)
</script>
<template>
  <div class="mask date-mask" role="dialog" aria-modal="true" aria-labelledby="date-title">
    <form class="panel sheet date-prompt" @submit.prevent="canSave && emit('submit', timing)">
      <h2 id="date-title">{{ configure ? '日期提醒' : '要为日期设置提醒吗？' }}</h2>
      <div class="date-scroll">
        <small v-if="batch">同一批资料共 {{ options.length }} 个日期，只为选中的日期统一设置。</small>
        <small v-else-if="!configure">暂不设置也会保存资料，以后可在详情中补设。</small>
        <div v-if="options.length > 1" class="row">
          <strong>已选 {{ selected.length }} / {{ options.length }}</strong
          ><button type="button" class="link" @click="toggle">{{ all ? '取消全选' : '全选' }}</button>
        </div>
        <div class="date-option" v-for="c in options" :key="c.item + ':' + c.option.field">
          <label class="check"
            ><input type="checkbox" v-model="c.checked" /><span
              >{{ batch ? c.title + ' · ' : '' }}{{ c.option.label }}</span
            ></label
          >
          <small v-if="c.option.lunar">{{ c.option.lunar.label }} · 按农历重复</small>
          <small v-if="c.option.lunar?.month && c.option.lunar.month < 0">仅在有对应闰月的年份提醒</small>
          <small v-if="c.option.lunar?.day === 30">农历小月没有三十，会跳到下一个有三十的年份。</small>
          <div class="row">
            <span>{{ c.annual ? '下次 ' : '' }}{{ chosenDate(c) }}</span>
            <label class="check" v-if="!c.option.lunar && !c.option.auto && c.option.field !== 'billingDay'"
              ><input type="checkbox" v-model="c.annual" @change="c.checked = true" />每年</label
            >
          </div>
          <small v-if="c.checked">{{ noticeFor(c, timing) }}</small>
        </div>
        <div class="pool-grid">
          <label
            >提前天数<input type="number" min="0" max="365" required v-model.number="timing.advance"
          /></label>
          <label>通知时间<input type="time" required v-model="timing.time" /></label>
        </div>
        <div class="login-actions">
          <button
            v-for="n in [0, 1, 3, 7]"
            :class="{ sel: timing.advance === n }"
            type="button"
            @click="timing.advance = n"
          >
            {{ n ? n + ' 天' : '当天' }}
          </button>
        </div>
        <small v-if="!notify">本地通知已关闭，仍可保存日程。可在「我的」中开启通知。</small>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
      </div>
      <div class="split-actions date-actions">
        <button type="button" :disabled="busy" @click="emit('cancel')">取消</button>
        <button type="button" :disabled="busy" @click="emit('submit', null)">
          {{ configure ? '关闭提醒' : '暂不设置' }}</button
        ><button :disabled="busy || !canSave" class="primary">
          {{ batch ? '统一设置' : configure ? '保存设置' : '设置提醒' }}
        </button>
      </div>
    </form>
  </div>
</template>
