<script setup lang="ts">
import type { RecordItem } from './model'
const props = defineProps<{ row: RecordItem; review?: boolean }>()
function add() {
  ;(props.row.accounts ??= []).push({ currency: '', name: '', number: '', routing: '' })
}
</script>
<template>
  <div class="balances">
    <h3>币种账户</h3>
    <small>每个币种可单独记录收款信息，同币种也可添加多组。</small>
    <div v-for="(a, i) in row.accounts" class="panel">
      <div class="row">
        <strong>账户 {{ i + 1 }}</strong>
        <button type="button" class="link danger" @click="row.accounts!.splice(i, 1)">移除</button>
      </div>
      <label
        >币种<input
          v-model="a.currency"
          maxlength="12"
          placeholder="如 HKD、USD"
          list="currency-list"
          required
      /></label>
      <label>账户名称<input v-model="a.name" maxlength="80" placeholder="如 港币储蓄、英镑往来" /></label>
      <label
        >账号 / IBAN<input
          :type="review ? 'text' : 'password'"
          v-model="a.number"
          maxlength="128"
          autocomplete="off"
      /></label>
      <label
        >银行代码 / Routing / SWIFT<input
          v-model="a.routing"
          maxlength="128"
          autocomplete="off"
          :type="review ? 'text' : 'password'"
      /></label>
    </div>
    <button type="button" class="more-fields" v-if="(row.accounts?.length || 0) < 50" @click="add">
      ＋ 添加币种账户
    </button>
  </div>
</template>
