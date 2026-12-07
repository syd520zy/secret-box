<script setup lang="ts">
import {ref,onUnmounted} from 'vue';
import {onHide} from '@dcloudio/uni-app';
import {api} from '../../api';
import {passwordError,PASSWORD_HINT} from '../../utils/password-policy';
const username=ref(''),key=ref(''),password=ref(''),confirmation=ref(''),code=ref(''),busy=ref(false),error=ref(''),done=ref(false);
onHide(()=>{key.value='';password.value='';confirmation.value='';code.value='';});
const hidden=()=>{if(document.hidden){key.value='';password.value='';confirmation.value='';code.value='';}};document.addEventListener('visibilitychange',hidden);onUnmounted(()=>document.removeEventListener('visibilitychange',hidden));
async function recover(){
 if(busy.value)return;error.value='';
 if(!username.value.trim()||!key.value.trim()){error.value='请填写账号和离线资料恢复密钥';return;}
 const invalid=passwordError(password.value);if(invalid){error.value=invalid;return;}
 if(password.value!==confirmation.value){error.value='两次输入的新密码不一致';return;}
 busy.value=true;try{await api.recoverVault(username.value.trim(),key.value.trim(),password.value,code.value.trim());key.value='';password.value='';confirmation.value='';code.value='';done.value=true;}catch(cause){error.value=(cause as Error).message;}finally{busy.value=false;}
}
</script>
<template><view class="page recover-page"><view class="card"><text class="heading">使用离线恢复密钥</text><text class="help">仅适用于已完成客户端加密的账户。密钥在当前设备用于解密，不会发送给服务器。若启用了双因素登录，还需要验证码或 MFA 恢复码。</text><template v-if="!done"><input v-model="username" class="input" aria-label="恢复账号" maxlength="64" placeholder="账号"/><input v-model="key" password class="input" aria-label="离线资料恢复密钥" maxlength="100" placeholder="资料恢复密钥（不是 MFA 恢复码）"/><input v-model="password" password class="input" aria-label="恢复后新密码" maxlength="128" :placeholder="PASSWORD_HINT"/><input v-model="confirmation" password class="input" aria-label="确认恢复后密码" maxlength="128" placeholder="再次输入新密码"/><input v-model="code" class="input" aria-label="恢复时双因素验证码" maxlength="80" placeholder="若启用了 MFA，填写验证码或恢复码"/><text v-if="error" class="error" role="alert">{{error}}</text><button class="primary-button" :disabled="busy" :loading="busy" @click="recover">恢复资料库并设置新密码</button><text class="help">成功后所有旧会话失效。密码和资料恢复密钥都丢失时，无法恢复原资料库。</text></template><template v-else><text role="status">恢复完成，请使用新密码重新登录。</text><button class="primary-button" @click="uni.reLaunch({url:'/pages/login/login'})">重新登录</button></template></view></view></template>
<style scoped>.recover-page{max-width:550px}.card{display:flex;flex-direction:column;gap:18px}.heading{font-size:23px;font-weight:700}.help{font-size:13px;color:var(--muted);line-height:1.8}.input{height:48px;padding:0 12px;border:1px solid var(--border);border-radius:12px;font-size:16px}.error{color:#b91c1c;line-height:1.8}.primary-button{margin:0}</style>
