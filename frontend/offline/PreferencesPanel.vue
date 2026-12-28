<script setup lang="ts">
import { ref } from 'vue'
import { labels, schema, type Kind } from './model'
import { idleOptions, revealOptions, defaults, tileName, type Preferences } from './preferences'
import { isBuiltinLabel } from './intake'
import VaultIcon from './VaultIcon.vue'
const props = defineProps<{ initial: Preferences; section: string; busy: boolean; used: string[] }>()
const emit = defineEmits<{ cancel: []; save: [value: Preferences] }>()
const form = ref<Preferences>(JSON.parse(JSON.stringify(props.initial)))
const kinds = (Object.keys(labels) as Kind[]).filter((k) => k !== 'wallet')
function move(i: number, offset: number) {
  const order = form.value.order
  order.splice(i + offset, 0, ...order.splice(i, 1))
}
function restoreOrder() {
  form.value.hidden = []
  form.value.order = [...defaults().order, ...form.value.templates.map((t) => t.id)]
}
function addTemplate() {
  const id = 'tpl-' + crypto.randomUUID()
  form.value.templates.push({ id, name: '', fields: [{ label: '', kind: 'text' }] })
  form.value.order.push(id)
}
function removeTemplate(i: number) {
  const id = form.value.templates[i].id
  if (props.used.includes(id)) return
  form.value.templates.splice(i, 1)
  form.value.order = form.value.order.filter((k) => k !== id)
  form.value.hidden = form.value.hidden.filter((k) => k !== id)
}
</script>
<template>
  <form class="preferences" @submit.prevent="emit('save', form)">
    <h1>{{ section }}<button type="button" :disabled="busy" @click="emit('cancel')">取消</button></h1>
    <template v-if="section === '首页分类'">
      <p>勾选要显示的分类，使用箭头调整顺序。隐藏后仍可搜索资料，提醒照常生效。</p>
      <div v-for="(id, i) in form.order" :key="id" class="order">
        <label class="check"
          ><input
            type="checkbox"
            :checked="!form.hidden.includes(id)"
            @change="
              form.hidden = form.hidden.includes(id)
                ? form.hidden.filter((k) => k !== id)
                : [...form.hidden, id]
            "
          />{{ tileName(id, form) }}</label
        >
        <button type="button" :aria-label="'上移' + tileName(id, form)" :disabled="!i" @click="move(i, -1)">
          <VaultIcon name="arr" />
        </button>
        <button
          type="button"
          :aria-label="'下移' + tileName(id, form)"
          :disabled="i === form.order.length - 1"
          @click="move(i, 1)"
        >
          <VaultIcon name="arr" />
        </button>
      </div>
      <button type="button" @click="restoreOrder">恢复默认顺序并显示全部</button>
    </template>
    <template v-else-if="section === '资料模板'">
      <p>保存后，首页会增加对应分类。模板字段仅用于新资料，不会改写已保存的内容。</p>
      <div v-for="(t, i) in form.templates" :key="t.id" class="panel">
        <label>模板名称<input v-model="t.name" placeholder="例如，会员卡" required maxlength="32" /></label>
        <div v-for="(f, j) in t.fields" :key="j" class="template-field">
          <input
            v-model="f.label"
            required
            maxlength="80"
            placeholder="字段名称"
            :aria-label="'字段名称 ' + (j + 1)"
          />
          <select v-model="f.kind" :aria-label="'字段类型 ' + (j + 1)">
            <option value="text">文本</option>
            <option value="hidden">敏感</option>
            <option value="date">日期</option>
          </select>
          <button
            type="button"
            :disabled="t.fields.length === 1"
            :aria-label="'移除字段 ' + (j + 1)"
            @click="t.fields.splice(j, 1)"
          >
            <VaultIcon name="close" />
          </button>
        </div>
        <button
          type="button"
          :disabled="t.fields.length >= 50"
          @click="t.fields.push({ label: '', kind: 'text' })"
        >
          添加字段
        </button>
        <button v-if="!used.includes(t.id)" type="button" @click="removeTemplate(i)">移除模板</button>
        <p v-else>已有资料使用此模板，如需隐藏，请前往首页分类。</p>
      </div>
      <button type="button" :disabled="form.templates.length >= 30" @click="addTemplate">新建模板</button>
    </template>
    <template v-else-if="section === '识别别名'">
      <p>
        把笔记中的字段名对应到内置分类，例如把「Login
        ID」对应到账号密码的「账号」。只填字段名，请勿填写真实账号或密码。
      </p>
      <div v-for="(alias, i) in form.aliases" :key="i" class="panel">
        <p v-if="isBuiltinLabel(alias.label)" class="warn">
          此名称已由内置识别使用，这条别名已停用。请更名或移除。
        </p>
        <label
          >笔记中的字段名<input v-model="alias.label" maxlength="36" required placeholder="例如，Login ID"
        /></label>
        <label
          >资料分类<select v-model="alias.kind" @change="alias.key = ''">
            <option v-for="k in kinds" :value="k">{{ labels[k] }}</option>
          </select></label
        >
        <label
          >对应字段<select v-model="alias.key" required>
            <option value="" disabled>请选择</option>
            <option v-for="f in schema(alias.kind)" :value="f.key">{{ f.label }}</option>
          </select></label
        >
        <button type="button" @click="form.aliases.splice(i, 1)">移除别名</button>
      </div>
      <button
        type="button"
        :disabled="form.aliases.length >= 100"
        @click="form.aliases.push({ label: '', kind: 'account', key: 'username' })"
      >
        添加别名
      </button>
    </template>
    <template v-else>
      <div class="panel">
        <strong>保护资料</strong>
        <label
          >闲置后锁定<select v-model="form.idleMinutes">
            <option v-for="n in idleOptions" :value="n">{{ n }} 分钟</option>
          </select></label
        >
        <label
          >验证后显示敏感信息<select v-model="form.revealSeconds">
            <option v-for="n in revealOptions" :value="n">{{ n }} 秒</option>
          </select></label
        >
        <small>切换到其他应用仍会自动锁定。</small>
      </div>
      <div class="panel">
        <strong>新建提醒的默认值</strong>
        <label
          >提前天数<input type="number" required min="0" max="365" v-model.number="form.advance"
        /></label>
        <label>本地时间<input type="time" required v-model="form.time" /></label>
        <small>适用于新建待办、证件到期、手机号保号和服务器续费，可逐条修改。</small>
      </div>
    </template>
    <div class="save-bar"><button class="primary" :disabled="busy">保存设置</button></div>
  </form>
</template>
<style scoped>
.preferences .save-bar {
  position: sticky;
  bottom: 0;
  background: white;
  padding-bottom: env(safe-area-inset-bottom);
}
.order,
.template-field {
  display: grid;
  align-items: center;
  gap: 6px;
  grid-template-columns: 1fr 44px 44px;
}
.order {
  border-bottom: 1px solid var(--line);
  padding: 3px 0;
}
.order label {
  margin: 0;
  min-height: 44px;
}
.order button,
.template-field button {
  padding: 0;
  display: grid;
  place-items: center;
}
.order button:first-of-type svg {
  transform: rotate(-90deg);
}
.order button:last-of-type svg {
  transform: rotate(90deg);
}
.template-field {
  grid-template-columns: minmax(0, 1fr) 85px 44px;
}
.template-field input,
.template-field select {
  padding-inline: 7px;
}
</style>
