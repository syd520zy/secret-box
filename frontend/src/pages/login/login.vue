<script setup lang="ts">
import { ref,onUnmounted } from "vue";
import { onLoad, onHide } from "@dcloudio/uni-app";
import { api, getUser, type AuthResult } from "../../api";
import BrandMark from "../../components/BrandMark.vue";
import PageState from "../../components/PageState.vue";
import {passwordError,PASSWORD_HINT} from '../../utils/password-policy';
const username = ref(""), password = ref(""), confirmation = ref(""), displayName = ref("");
const checking = ref(true), loading = ref(false), needsSetup = ref(false), statusError = ref(""), error = ref(""), notice = ref("");
const joining = ref(false), inviteCode = ref("");
const challenge=ref(''),factor=ref('');
const recoveryKey=ref(''),recoverySaved=ref(false);
function enterHome(){recoveryKey.value='';uni.reLaunch({url:'/pages/home/home'});}
function downloadRecovery(){const url=URL.createObjectURL(new Blob([`安心匣资料恢复密钥\n账号：${username.value.trim()}\n\n${recoveryKey.value}\n\n请离线保管，不要上传到安心匣或发送给他人。这不是 MFA 恢复码。`],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='anxinxia-vault-recovery.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
onLoad(query => { if (query?.changed) notice.value = "密码已修改，请使用新密码登录。"; return loadStatus(); });
onHide(() => { password.value = ""; confirmation.value = ""; });
const hideSecrets=()=>{if(document.hidden){password.value='';confirmation.value='';factor.value='';recoveryKey.value='';}};
if(typeof document!=='undefined'){document.addEventListener('visibilitychange',hideSecrets);onUnmounted(()=>document.removeEventListener('visibilitychange',hideSecrets));}
function switchMode() {
  api.cancelLogin();challenge.value='';factor.value='';
  joining.value = !joining.value;
  password.value = "";
  confirmation.value = "";
  inviteCode.value = "";
  error.value = "";
}
async function loadStatus() {
  if (getUser()) {
    try{await api.me();return uni.reLaunch({url:'/pages/home/home'});}catch{uni.removeStorageSync('user');}
  }
  checking.value = true; statusError.value = "";
  try { needsSetup.value = (await api.accountStatus()).needs_setup; }
  catch (cause) { statusError.value = (cause as Error).message; }
  finally { checking.value = false; }
}
async function login() {
  if (loading.value || checking.value || statusError.value) return;
  error.value = "";
  const name = username.value.trim();
  if (!challenge.value&&(!name || !password.value)) { error.value = "请填写账号和密码"; return; }
  if(challenge.value&&!factor.value.trim()){error.value='请输入验证码或恢复码';return;}
  if (needsSetup.value || joining.value) {
    if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(name)) { error.value = "账号需为 3～64 位字母、数字、下划线、点或短横线"; return; }
    if (!displayName.value.trim()) { error.value = "请填写你的称呼"; return; }
    const invalid=passwordError(password.value);if(invalid){error.value=invalid;return;}
    if (password.value !== confirmation.value) { error.value = "两次输入的密码不一致"; return; }
    if (joining.value && !inviteCode.value.trim()) { error.value = "请填写家庭邀请码"; return; }
  }
  loading.value = true;
  try {
    const account = { username: name, display_name: displayName.value.trim(), password: password.value };
    const result:AuthResult = challenge.value?await api.finishMfa(challenge.value,factor.value.trim()):joining.value ? await api.joinFamily({...account,code:inviteCode.value.trim()}) : needsSetup.value ? await api.setup(account) : await api.login(name, password.value);
    if(result.mfa_required){challenge.value=result.challenge||'';password.value='';return;}
    if(!result.user)throw new Error('登录结果无效，请重试');
    uni.removeStorageSync('token');uni.setStorageSync("user", result.user);
    challenge.value='';factor.value='';
    password.value = ""; confirmation.value = "";
    if(result.recovery_key){recoveryKey.value=result.recovery_key;recoverySaved.value=false;return;}
    enterHome();
  } catch (cause) { error.value = (cause as Error).message;if(challenge.value&&error.value.includes('过期')){challenge.value='';factor.value='';api.cancelLogin();} await loadStatus(); }
  finally { loading.value = false; }
}
</script>

<template>
  <view class="login-page"><view class="brand"><BrandMark /><text class="brand-title">安心匣</text><text class="brand-subtitle">把重要的信息，安心留在身边</text></view>
    <view class="login-card"><PageState :loading="checking" :error="statusError" @retry="loadStatus" />
      <view v-if="recoveryKey"><text class="welcome">离线保存恢复密钥</text><text class="description">忘记密码时，用它在你的设备上恢复资料。密码和此密钥都丢失后，无法找回资料。请不要把它保存在安心匣内。</text><text class="recovery-key">{{recoveryKey}}</text><button @click="downloadRecovery">下载恢复密钥</button><button :aria-pressed="recoverySaved" @click="recoverySaved=!recoverySaved">{{recoverySaved?'✓ 已离线保存':'确认已离线保存'}}</button><button class="primary-button" :disabled="!recoverySaved" @click="enterHome">进入资料库</button></view>
      <template v-else-if="!checking&&!statusError"><text class="welcome">{{joining?'加入家庭':needsSetup?'创建你的安心匣':'欢迎回来'}}</text><text class="description">{{joining?'使用家人发来的一次性邀请码，创建自己的账户。':needsSetup?'设置首个账户，开始管理你的重要资料。':'使用已有账户继续。'}}</text>
        <text v-if="notice" role="status" class="notice">{{notice}}</text>
        <view v-if="challenge" class="field"><text class="label">双因素验证</text><input v-model="factor" maxlength="80" class="input" aria-label="验证码或恢复码" placeholder="验证器中的六位数字，或一次性恢复码" @confirm="login" /><button class="join-link" @click="challenge='';factor='';api.cancelLogin()">返回账号密码登录</button></view>
        <view v-if="!challenge" class="field"><text class="label">账号</text><input v-model="username" maxlength="64" class="input" aria-label="账号" :disabled="loading" placeholder="输入账号" /></view>
        <view v-if="needsSetup||joining" class="field"><text class="label">你的称呼</text><input v-model="displayName" maxlength="80" class="input" aria-label="你的称呼" :disabled="loading" placeholder="例如：我的安心匣" /></view>
        <view v-if="!challenge" class="field"><text class="label">{{(needsSetup||joining)?'设置密码':'密码'}}</text><input v-model="password" password maxlength="128" class="input" aria-label="账户密码" :disabled="loading" :placeholder="(needsSetup||joining)?PASSWORD_HINT:'输入账户密码'" @confirm="!needsSetup&&!joining&&login()" /></view>
        <view v-if="needsSetup||joining" class="field"><text class="label">确认密码</text><input v-model="confirmation" password maxlength="128" class="input" aria-label="确认密码" :disabled="loading" placeholder="再次输入密码" @confirm="!joining && login()" /></view>
        <view v-if="joining" class="field"><text class="label">家庭邀请码</text><input v-model="inviteCode" maxlength="128" class="input" aria-label="家庭邀请码" :disabled="loading" @confirm="login" placeholder="输入家人提供的一次性邀请码" /></view><text v-if="error" role="alert" class="form-error">{{error}}</text><button class="primary-button" :disabled="loading" :loading="loading" @click="login">{{joining?'创建账户并加入':needsSetup?'创建并进入':'进入安心匣'}}</button><button v-if="!needsSetup" class="join-link" :disabled="loading" @click="switchMode">{{joining?'已有账户，返回登录':'使用邀请码加入家庭'}}</button>
        <button v-if="!needsSetup&&!joining&&!challenge" class="join-link" @click="uni.navigateTo({url:'/pages/recover/recover'})">忘记密码？使用离线恢复密钥</button>
      </template>
    </view>
  </view>
</template>

<style scoped>
.recovery-key{display:block;padding:14px;background:var(--accent-soft);overflow-wrap:anywhere;font-family:monospace;line-height:1.8;border-radius:12px}
.join-link{margin-top:16px;font-size:13px;background:none;color:var(--accent)}.login-page{min-height:100vh;padding:55px 22px 30px;background:var(--background)}.brand{display:flex;flex-direction:column;align-items:center;margin-bottom:28px}.brand-title{font-size:24px;font-weight:750;margin-top:13px}.brand-subtitle{font-size:12.5px;color:var(--muted);margin-top:6px}.login-card{max-width:440px;margin:auto;background:var(--surface);padding:24px;border-radius:15px;box-shadow:0 10px 30px rgba(52, 62, 53, .08)}.welcome{display:block;font-size:22px;font-weight:700}.description{display:block;font-size:13px;line-height:1.7;color:var(--muted);margin:10px 0 24px}.field{margin-bottom:18px}.label{display:block;font-size:13px;margin-bottom:7px}.input{height:46px;background:var(--background);border:1px solid var(--border);border-radius: 14px;padding:0 12px;font-size:16px}.input:focus-within{border-color:var(--accent)}.primary-button{margin-top:20px}.form-error,.notice{display:block;font-size:13px;line-height:1.7;margin:12px 0}.form-error{color:#b91c1c}.notice{color:var(--accent);background:var(--accent-soft);padding:12px;border-radius: 14px}
</style>
