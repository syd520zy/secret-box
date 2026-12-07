<script setup lang="ts">
import { ref } from 'vue';
import { onHide } from '@dcloudio/uni-app';
import BrandMark from '../../components/BrandMark.vue';
import { api,getUser } from '../../api';
import { unlockVault } from '../../utils/session';
const password=ref(''),busy=ref(false),error=ref('');
onHide(()=>{password.value='';});
async function unlock(){
  if(busy.value||!password.value)return;
  busy.value=true;error.value='';
  try{await unlockVault(password.value);password.value='';}catch(cause){error.value=(cause as Error).message;}finally{busy.value=false;}
}
async function logout(){try{await api.logout();}finally{password.value='';uni.removeStorageSync('user');uni.reLaunch({url:'/pages/login/login'});}}
</script>
<template><view class="page unlock-page"><view class="card unlock-card"><BrandMark/><text class="title">安心匣已锁定</text><text class="muted">{{getUser()?.display_name}} · 输入账户密码继续</text><input v-model="password" password class="input" maxlength="128" aria-label="解锁密码" placeholder="账户密码" :disabled="busy" @confirm="unlock"/><text v-if="error" role="alert" class="error">{{error}}</text><button class="primary-button" :loading="busy" :disabled="busy||!password" @click="unlock">解锁资料库</button><button class="secondary" :disabled="busy" @click="logout">退出账号</button></view></view></template>
<style scoped>.unlock-page{display:flex;align-items:center;justify-content:center;min-height:100vh}.unlock-card{width:100%;max-width:430px;display:flex;flex-direction:column;gap:20px;padding:28px}.title{font-size:24px;font-weight:700}.input{height:48px;padding:0 12px;border:1px solid var(--border);border-radius:12px;font-size:16px}.error{color:#b91c1c;font-size:14px}.secondary{background:var(--accent-soft);color:var(--accent);font-size:14px;margin:0}.primary-button{margin:0}</style>
