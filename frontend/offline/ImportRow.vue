<script setup lang="ts">
import { computed, ref } from 'vue'
import { labels, schema, displayField, type Kind } from './model'
import type { Candidate } from './review'
import CurrencyAccounts from './CurrencyAccounts.vue'
import AnniversaryDate from './AnniversaryDate.vue'
import VaultIcon from './VaultIcon.vue'

const props = defineProps<{
  entry: Candidate
  problem: string
  index: number
  images: string[]
  groups: string[]
  busy: boolean
}>()
const emit = defineEmits<{ save: []; skip: []; reclassify: [kind: Kind] }>()
const row = computed(() => props.entry.row)
const more = ref(false)
const samePlatform =
  props.entry.row.category === 'account' && props.entry.row.title === props.entry.row.data.platform
const name = computed({
  get: () => row.value.title,
  set: (v: string) => {
    if (samePlatform && !more.value && row.value.title === row.value.data.platform)
      row.value.data.platform = v
    row.value.title = v
  },
})
const allFields = computed(() =>
  schema(row.value.category).filter(
    (f) => row.value.category !== 'anniversary' || !['date', 'calendar'].includes(f.key),
  ),
)
const fields = computed(() =>
  allFields.value.filter(
    (f) =>
      more.value ||
      (props.entry.keys.includes(f.key) &&
        !(samePlatform && f.key === 'platform' && row.value.title === row.value.data.platform)),
  ),
)
function choose(event: Event) {
  const el = event.target as HTMLSelectElement
  if (props.entry.dirty && !window.confirm('切换分类会按原文重新识别本条，放弃本条手动修改。继续吗？')) {
    el.value = row.value.category
    return
  }
  emit('reclassify', el.value as Kind)
}
</script>
<template>
  <fieldset
    class="panel import-row"
    :id="'import-' + index"
    :disabled="busy"
    :aria-label="'第 ' + (index + 1) + ' 条'"
  >
    <div class="row-head">
      <span>{{ index + 1 }}</span>
      <VaultIcon :name="row.category" />
      <select :value="row.category" :disabled="entry.skipped" aria-label="调整分类" @change="choose">
        <option v-for="(label, k) in labels" :key="k" :value="k">{{ label }}</option>
      </select>
      <button v-if="entry.skipped" type="button" class="plain" @click="emit('skip')">恢复</button>
    </div>
    <template v-if="!entry.skipped">
      <p v-if="problem" class="warn" role="alert">{{ problem }}</p>
      <div @input="entry.dirty = true" @change="entry.dirty = true">
        <p v-for="warning in entry.warnings" class="warn">{{ warning }}</p>
        <label
          >{{ samePlatform && !more ? '名称 / 平台' : '名称'
          }}<input v-model="name" required maxlength="100" autocomplete="off"
        /></label>
        <datalist :id="'import-groups-' + index"><option v-for="t in groups" :value="t" /></datalist>
        <label
          >分组<input
            v-model="row.group"
            maxlength="40"
            :list="'import-groups-' + index"
            placeholder="选择或新建"
        /></label>
        <AnniversaryDate v-if="row.category === 'anniversary'" :row="row" />
        <label v-for="f in fields" :key="f.key">
          {{ displayField(row.category, f, row.data) }}
          <select v-if="f.options" v-model="row.data[f.key]">
            <option value="">未指定</option>
            <option v-for="o in f.options">{{ o }}</option>
          </select>
          <textarea
            v-else-if="f.type === 'textarea' || f.type === 'password' || f.key === 'username'"
            v-model="row.data[f.key]"
            :rows="
              Math.min(
                8,
                Math.max(f.type === 'textarea' ? 3 : 1, Math.ceil((row.data[f.key]?.length || 1) / 22)),
              )
            "
            autocomplete="off"
            autocapitalize="off"
            :spellcheck="false"
            maxlength="10000"
          ></textarea>
          <input
            v-else
            :type="f.type || 'text'"
            :step="row.category === 'insurance' && f.type === 'number' ? 'any' : undefined"
            v-model="row.data[f.key]"
            autocomplete="off"
            autocapitalize="off"
            :spellcheck="false"
            maxlength="10000"
          />
        </label>
        <CurrencyAccounts
          v-if="
            row.category === 'card' &&
            (more || row.accounts?.length || ['综合账户', '多币种账户'].includes(row.data.product))
          "
          :row="row"
          review
        />
        <label v-for="c in row.custom_fields" :key="c.id"
          >{{ c.label
          }}<textarea
            v-model="c.value"
            rows="2"
            maxlength="10000"
            autocomplete="off"
            autocapitalize="off"
            :spellcheck="false"
          ></textarea>
        </label>
        <label v-if="row.category === 'wallet'"
          >再次输入助记词<textarea
            v-model="entry.repeat"
            rows="3"
            :spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            required
          ></textarea>
        </label>
        <details v-if="images.length && row.category !== 'wallet'">
          <summary>附图 · 已选 {{ entry.photos.length }} 张</summary>
          <label v-for="(src, n) in images" :key="n" class="check"
            ><input type="checkbox" v-model="entry.photos" :value="n" />附图 {{ n + 1
            }}<img :src="src" loading="lazy" width="94" alt="附图预览"
          /></label>
        </details>
      </div>
      <details class="original">
        <summary>对照原文</summary>
        <p>{{ entry.source.raw }}</p>
        <label v-if="row.category !== 'wallet' && row.category !== 'note'" class="check"
          ><input type="checkbox" v-model="entry.preserve" />将原文保留为隐藏字段</label
        >
      </details>
      <div class="row-actions">
        <button
          v-if="samePlatform || allFields.length > entry.keys.length"
          type="button"
          class="plain"
          @click="more = !more"
        >
          {{ more ? '收起选填' : '补充字段' }}
        </button>
        <button type="button" class="skip" @click="emit('skip')">跳过</button>
        <button type="button" class="one" @click="emit('save')">确认此条</button>
      </div>
    </template>
  </fieldset>
</template>
<style scoped>
.import-row {
  min-width: 0;
  margin-inline: 0;
  padding: 12px;
  scroll-margin-top: 92px;
}
.row-head,
.row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.row-actions {
  align-items: stretch;
}
.row-actions button {
  min-width: 0;
  padding-inline: 6px;
  margin-block: 4px;
  font-size: clamp(13px, 4vw, 15px);
}
.row-head > span {
  font-weight: bold;
  color: var(--link);
}
.row-head select {
  font-size: 16px;
  flex: 1;
  border: 0;
  font-weight: 700;
  background: var(--pale);
  margin: 0;
  padding: 9px;
}
.row-head svg {
  color: var(--link);
  width: 28px;
  height: 28px;
}
.plain {
  box-shadow: none;
  border: none;
  color: var(--link);
  padding: 4px 6px;
  font-size: 14px;
}
.skip {
  margin-left: auto;
}
.one {
  background: var(--pale);
  color: var(--link);
  border-color: #b9e8ff;
  box-shadow: 0 2px #b9e8ff;
}
label:not(.check) {
  display: grid;
  grid-template-columns: minmax(70px, 28%) minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  font-weight: 500;
  font-size: 14px;
}
label input,
label textarea,
label select {
  margin: 0;
  padding: 9px 7px;
  border-width: 1px;
  border-radius: 10px;
  min-height: 44px;
}
textarea {
  resize: vertical;
  overflow-wrap: anywhere;
}
.original {
  padding: 0;
  border: none;
  box-shadow: none;
  margin: 7px 0;
  font-size: 14px;
  color: var(--sub);
}
.original p {
  white-space: pre-wrap;
}
.warn {
  margin: 6px 0;
  padding: 7px 10px;
  font-size: 13px;
}
</style>
