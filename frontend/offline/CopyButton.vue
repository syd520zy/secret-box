<script setup lang="ts">
import VaultIcon from './VaultIcon.vue'
defineProps<{ label: string; copied: boolean }>()
</script>
<template>
  <button
    type="button"
    class="copy-button"
    :class="{ copied }"
    :aria-label="'复制' + label"
    :title="copied ? '已复制' : '复制' + label"
  >
    <VaultIcon :name="copied ? 'yes' : 'copy'" />
  </button>
</template>
<style scoped>
.copy-button {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  padding: 0;
  margin: 0;
  color: var(--link);
  background: var(--pale);
  border: none;
  box-shadow: none;
  border-radius: 13px;
}
.copy-button svg {
  width: 19px;
  height: 19px;
  stroke-linejoin: round;
}
.copy-button.copied {
  background: #e5f9ce;
  color: #337409;
}
</style>
