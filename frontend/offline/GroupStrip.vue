<script setup lang="ts">
import { onBeforeUnmount } from 'vue'
import { groupLimit } from './model'
const props = defineProps<{ names: string[]; picked: string[]; editable: boolean }>()
const emit = defineEmits<{ toggle: [name: string]; manage: [name: string] }>()
let timer: number | undefined,
  pressed = '',
  x = 0,
  y = 0
function clear() {
  window.clearTimeout(timer)
  timer = undefined
}
function hold(e: PointerEvent, name: string) {
  clear()
  pressed = ''
  if (!props.editable || e.button !== 0) return
  x = e.clientX
  y = e.clientY
  timer = window.setTimeout(() => manage(name), 520)
}
function move(e: PointerEvent) {
  if (Math.hypot(e.clientX - x, e.clientY - y) > 9) clear()
}
function manage(name: string) {
  clear()
  if (!props.editable || pressed === name) return
  pressed = name
  emit('manage', name)
}
function tap(name: string) {
  if (pressed !== name) emit('toggle', name)
  pressed = ''
}
onBeforeUnmount(clear)
</script>
<template>
  <div
    v-if="names.length"
    class="group-strip"
    :class="{ legacy: names.length > groupLimit }"
    aria-label="分组筛选"
  >
    <button
      v-for="name in names"
      :key="name"
      type="button"
      :title="name"
      :aria-pressed="picked.includes(name)"
      @pointerdown="hold($event, name)"
      @pointermove="move"
      @pointerup="clear"
      @pointercancel="clear"
      @pointerleave="clear"
      @contextmenu.prevent="manage(name)"
      @keydown.enter.shift.prevent="manage(name)"
      @click="tap(name)"
    >
      {{ name }}
    </button>
  </div>
</template>
