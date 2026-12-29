<script setup lang="ts">
import { ref } from 'vue'
import VaultIcon from './VaultIcon.vue'
defineProps<{ busy: boolean; progress: string; quick?: boolean }>()
const emit = defineEmits<{ scan: [file: File, keep: boolean]; stop: [] }>()
const photo = ref<HTMLInputElement>(),
  camera = ref<HTMLInputElement>(),
  source = ref<HTMLInputElement>(),
  keep = ref(true)
function choose(e: Event) {
  const el = e.target as HTMLInputElement
  const file = el.files?.[0]
  el.value = ''
  if (file) emit('scan', file, keep.value)
}
</script>
<template>
  <div class="scan-controls">
    <strong>本机识别</strong
    ><small>{{ quick ? '提取文字和字段，不保存原件' : '只填空白项，不同结果由你选择' }}</small>
    <div class="list-tools">
      <button type="button" :disabled="busy" @click="photo?.click()"><VaultIcon name="photo" />选图片</button>
      <button type="button" :disabled="busy" @click="source?.click()"><VaultIcon name="file" />选文件</button>
      <button type="button" :disabled="busy" @click="camera?.click()"><VaultIcon name="camera" />拍照</button>
    </div>
    <input hidden type="file" ref="photo" accept="image/*" @change="choose" />
    <input
      hidden
      type="file"
      ref="source"
      accept=".pdf,.docx,.txt,.html,.htm,.md,.tsv,.csv,.jpg,.png,.webp,.jpeg"
      @change="choose"
    />
    <input hidden type="file" ref="camera" accept="image/*" capture="environment" @change="choose" />
    <small>图片、PDF、Word 或文本，单份最多 10 MiB</small>
    <label v-if="!quick" class="check"><input type="checkbox" v-model="keep" />同时保存原件为加密附件</label>
    <p role="status" v-if="progress">
      {{ progress }} <button class="link" type="button" @click="emit('stop')">停止</button>
    </p>
  </div>
</template>
