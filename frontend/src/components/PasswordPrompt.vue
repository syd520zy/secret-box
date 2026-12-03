<script setup lang="ts">
import { ref, onBeforeUnmount } from "vue";
withDefaults(defineProps<{ error: string; busy: boolean; title?: string; description?: string }>(), {title:'验证后查看敏感内容',description:'请输入当前账户密码。验证仅用于本次查看。'});
const emit = defineEmits<{ confirm: [password: string]; cancel: [] }>();
const password = ref("");
const previousFocus=typeof document!=='undefined'?document.activeElement as HTMLElement:null;
onBeforeUnmount(()=>{password.value='';if(previousFocus?.isConnected)previousFocus.focus();});
function trapFocus(event:KeyboardEvent){
  if(event.key!=='Tab')return;
  const nodes=Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('input,uni-button:not([disabled])')).filter(element=>element.getClientRects().length);
  if(!nodes.length)return;
  const first=nodes[0],last=nodes[nodes.length-1];
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
}
</script>

<template>
  <view class="dialog-backdrop"><view class="password-dialog" role="dialog" aria-modal="true" aria-label="验证账户密码" @keydown="trapFocus" @keydown.esc="!busy&&emit('cancel')">
    <text class="dialog-title">{{title}}</text>
    <text class="dialog-description">{{description}}</text>
    <input v-model="password" password focus class="password-input" aria-label="账户密码" placeholder="账户密码" @confirm="password && !busy && emit('confirm', password)" />
    <text v-if="error" role="alert" class="dialog-error">{{ error }}</text>
    <view class="dialog-actions"><button :disabled="busy" @click="emit('cancel')">取消</button><button class="primary-button" :disabled="!password || busy" :loading="busy" @click="emit('confirm', password)">验证</button></view>
  </view></view>
</template>

<style scoped>
.dialog-backdrop { position: fixed; inset: 0; z-index: 1001; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(42, 53, 43, .4); }
.password-dialog { width: 400px; max-width: 100%; max-height: calc(100vh - 40px); overflow-y: auto; padding: 26px; background: var(--surface); border-radius: 16px; display: flex; flex-direction: column; gap: 18px; }
.dialog-title { font-size: 19px; font-weight: 650; }.dialog-description { font-size: 13px; line-height: 1.7; color: var(--muted); }
.password-input { border: 1px solid var(--border); border-radius: 14px; padding: 12px; height: 44px; font-size: 15px; }.dialog-error { color: #b91c1c; font-size: 13px; }
.dialog-actions { display: flex; gap: 12px; }.dialog-actions button { flex: 1; margin: 0; font-size: 14px; border-radius: 14px; }
</style>
