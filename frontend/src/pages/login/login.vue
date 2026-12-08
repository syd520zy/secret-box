<script setup lang="ts">
import { ref,onUnmounted } from "vue";
import { onLoad, onHide } from "@dcloudio/uni-app";
import { api, getUser, type AuthResult } from "../../api";
import AppIcon from "../../components/AppIcon.vue";
const passwordVisible=ref(false);
import PageState from "../../components/PageState.vue";
import {passwordError,PASSWORD_HINT} from '../../utils/password-policy';
const username = ref(""), password = ref(""), confirmation = ref(""), displayName = ref("");
const checking = ref(true), loading = ref(false), needsSetup = ref(false), statusError = ref(""), error = ref(""), notice = ref("");
const joining = ref(false), inviteCode = ref("");
const challenge=ref(''),factor=ref('');
const recoveryKey=ref(''),recoverySaved=ref(false);
function pendingRecovery(user:string){return uni.getStorageSync?.('pending-recovery:'+user);}
function confirmRecovery(){
  if(!recoverySaved.value)return;
  uni.removeStorageSync('pending-recovery:'+getUser()?.username);
  enterHome();
}
function enterHome(){recoveryKey.value='';uni.reLaunch({url:'/pages/home/home'});}
function downloadRecovery(){const url=URL.createObjectURL(new Blob([`安心匣资料恢复密钥\n账号：${username.value.trim()}\n\n${recoveryKey.value}\n\n请离线保管，不要上传到安心匣或发送给他人。这不是 MFA 恢复码。`],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='anxinxia-vault-recovery.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
onLoad(query => { if (query?.changed) notice.value = "密码已修改，请使用新密码登录。"; return loadStatus(); });
onHide(() => { password.value = ""; confirmation.value = ""; passwordVisible.value=false; });
const hideSecrets=()=>{if(document.hidden){passwordVisible.value=false;password.value='';confirmation.value='';factor.value='';if(recoveryKey.value){recoveryKey.value='';recoverySaved.value=false;needsSetup.value=false;joining.value=false;notice.value='请重新登录，继续保存恢复密钥。';}}};
if(typeof document!=='undefined'){document.addEventListener('visibilitychange',hideSecrets);onUnmounted(()=>document.removeEventListener('visibilitychange',hideSecrets));}
function switchMode() {
  api.cancelLogin();challenge.value='';factor.value='';
  joining.value = !joining.value;
  passwordVisible.value=false;
  password.value = "";
  confirmation.value = "";
  inviteCode.value = "";
  error.value = "";
}
async function loadStatus() {
  if (getUser() && !pendingRecovery(getUser()!.username)) {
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
    if(result.mfa_required){passwordVisible.value=false;challenge.value=result.challenge||'';password.value='';return;}
    if(!result.user)throw new Error('登录结果无效，请重试');
    uni.removeStorageSync('token');uni.setStorageSync("user", result.user);
    challenge.value='';factor.value='';
    password.value = ""; confirmation.value = "";
    const pending=pendingRecovery(result.user.username);
    if(result.recovery_key||pending){
      recoveryKey.value=result.recovery_key||await (await import('../../utils/vault-crypto')).decryptAccount<string>(pending,'pending-recovery');
      recoverySaved.value=false;
      if(typeof document!=='undefined'&&document.hidden)hideSecrets();
      return;
    }
    enterHome();
  } catch (cause) { error.value = (cause as Error).message;if(challenge.value&&error.value.includes('过期')){challenge.value='';factor.value='';api.cancelLogin();} await loadStatus(); }
  finally { loading.value = false; }
}
</script>
<template>
  <view class="login-page app-login">
    <view class="login-brand"><view class="login-brand-icon"><AppIcon name="home" :size="27"/></view><text>安心匣</text><text>把生活收好</text></view>
    <view class="login-welcome-art"><text>每一份重要，</text><text>都有安心的归处。</text><text>为自己，也为在乎的人。</text></view>
    <view class="login-form">
      <PageState :loading="checking" :error="statusError" @retry="loadStatus"/>
      <view v-if="recoveryKey" class="recovery-panel"><view class="login-card-heading"><text>离线保存恢复密钥</text><text>忘记密码时，用它在你的设备上恢复资料。请不要把密钥保存在安心匣内。</text></view><text class="recovery-key">{{recoveryKey}}</text><button class="login-join" @click="downloadRecovery">下载恢复密钥</button><button class="login-join" :aria-pressed="recoverySaved" @click="recoverySaved=!recoverySaved">{{recoverySaved?'✓ 已离线保存':'确认已离线保存'}}</button><button class="login-submit" :disabled="!recoverySaved" @click="confirmRecovery">进入资料库</button></view>
      <template v-else-if="!checking&&!statusError">
        <view class="login-card-heading"><text>{{challenge?'双因素验证':joining?'和家人，一起安心':needsSetup?'开启你的安心匣':'欢迎回来'}}</text><text>{{joining?'使用一次性邀请码，创建自己的私密空间。':needsSetup?'设置账户，开始妥善保管你的重要资料。':'登录后，继续收纳生活里的重要。'}}</text></view>
        <text v-if="notice" role="status" class="notice">{{notice}}</text>
        <view v-if="challenge" class="login-field"><text class="login-label">验证码或恢复码</text><view class="login-input-wrap"><AppIcon name="lock" :size="20"/><input v-model="factor" maxlength="80" aria-label="验证码或恢复码" placeholder="验证器中的六位数字，或一次性恢复码" @confirm="login"/></view><button class="login-join" @click="challenge='';factor='';api.cancelLogin()">返回账号密码登录</button></view>
        <view v-if="!challenge" class="login-field"><text class="login-label">账号</text><view class="login-input-wrap"><AppIcon name="mine" :size="20"/><input v-model="username" maxlength="64" aria-label="账号" :disabled="loading" placeholder="输入你的账号"/></view></view>
        <view v-if="needsSetup||joining" class="login-field"><text class="login-label">你的称呼</text><view class="login-input-wrap"><AppIcon name="family" :size="20"/><input v-model="displayName" maxlength="80" aria-label="你的称呼" :disabled="loading" placeholder="家人熟悉的称呼"/></view></view>
        <view v-if="!challenge" class="login-field"><text class="login-label">{{(needsSetup||joining)?'设置密码':'密码'}}</text><view class="login-input-wrap"><AppIcon name="lock" :size="20"/><input v-model="password" :password="!passwordVisible" maxlength="128" aria-label="账户密码" :disabled="loading" :placeholder="(needsSetup||joining)?PASSWORD_HINT:'输入账户密码'" @confirm="!needsSetup&&!joining&&login()"/><button :aria-label="passwordVisible?'隐藏密码':'显示密码'" @click="passwordVisible=!passwordVisible"><AppIcon :name="passwordVisible?'eye-slash':'eye'" :size="19"/></button></view></view>
        <view v-if="needsSetup||joining" class="login-field"><text class="login-label">确认密码</text><view class="login-input-wrap"><AppIcon name="lock" :size="20"/><input v-model="confirmation" password maxlength="128" aria-label="确认密码" :disabled="loading" placeholder="再次输入密码" @confirm="!joining&&login()"/></view></view>
        <view v-if="joining" class="login-field"><text class="login-label">家庭邀请码</text><view class="login-input-wrap"><AppIcon name="family" :size="20"/><input v-model="inviteCode" maxlength="128" aria-label="家庭邀请码" :disabled="loading" placeholder="输入家人提供的一次性邀请码" @confirm="login"/></view></view>
        <text v-if="error" role="alert" class="form-error">{{error}}</text>
        <button class="login-submit" :disabled="loading" :loading="loading" @click="login">{{joining?'创建账户并加入':needsSetup?'创建我的安心匣':'进入安心匣'}}<AppIcon name="arrow-right" :size="18"/></button>
        <button v-if="!needsSetup&&!challenge" class="login-join" :disabled="loading" @click="switchMode"><AppIcon :name="joining?'back':'family'" :size="17"/>{{joining?'已有账户，返回登录':'使用邀请码加入家庭'}}</button>
        <button v-if="!needsSetup&&!joining&&!challenge" class="login-join" @click="uni.navigateTo({url:'/pages/recover/recover'})">忘记密码？使用离线恢复密钥</button>
      </template>
    </view>
    <view class="login-safety"><AppIcon name="lock" :size="14"/><text>资料加密保存 · 共享由你掌控</text></view>
  </view>
</template>
<style scoped>
.app-login{max-width:480px;margin:0 auto;min-height:100dvh;padding:27px 22px 26px;background:var(--background)}
.login-brand{display:flex;align-items:center;gap:9px;margin-bottom:24px}
.login-brand-icon{display:flex;align-items:center;justify-content:center;width:39px;height:39px;background:var(--accent);color:#fff8df;border-radius:12px}
.login-brand>text:nth-child(2){font-size:22px;letter-spacing:.05em;font-weight:700}
.login-brand>text:last-child{margin-left:auto;color:var(--muted);font-size:11px;letter-spacing:.07em}
.login-welcome-art{height:165px;border-radius:20px;background:#204e43 url("../../static/design/vault-hero.png") center/cover no-repeat;display:flex;flex-direction:column;justify-content:center;padding:22px;color:#fbf7e6;margin-bottom:29px}
.login-welcome-art>text{font-size:23px;line-height:1.55;letter-spacing:.025em;font-weight:650}
.login-welcome-art>text:last-child{font-size:11px;letter-spacing:.04em;color:#e3ead3;font-weight:400;margin-top:11px}
.login-form{border:1px solid var(--border);background:#fffdf8b0;border-radius:20px;padding:24px 20px 18px;box-shadow:0 9px 30px #36573b05}
.login-card-heading{display:flex;flex-direction:column;gap:8px;margin-bottom:25px}
.login-card-heading>text:first-child{font-size:23px;font-weight:700;color:var(--text)}
.login-card-heading>text:last-child{font-size:11px;line-height:1.8;color:var(--muted)}
.login-field{margin-bottom:18px}
.login-label{display:block;font-size:12px;font-weight:550;margin-bottom:8px}
.login-input-wrap{display:flex;align-items:center;gap:10px;border:1px solid #dedfd4;background:#f7f6ef;border-radius:11px;height:48px;padding:0 12px;color:#6e7b66}
.login-input-wrap:focus-within{border-color:#738e70;box-shadow:0 0 0 3px #e5ebda}
.login-input-wrap input{flex:1;min-width:0;font-size:14px;color:var(--text)}
.login-input-wrap button{margin:0;padding:5px;background:none;display:flex;color:#7c8975}
.login-submit{display:flex;align-items:center;justify-content:center;gap:13px;min-height:48px;margin:25px 0 0;background:var(--accent);color:#fffbee;border-radius:12px;font-size:14px;font-weight:600;box-shadow:0 5px 12px #204e4314}
.login-join{display:flex;align-items:center;justify-content:center;gap:7px;min-height:42px;margin:12px 0 0;padding:4px;background:none;color:#61735c;font-size:11px}
.login-safety{display:flex;align-items:center;justify-content:center;gap:6px;font-size:10px;color:#8c8e7e;margin-top:24px}
.form-error{display:block;color:#af5540;font-size:12px;line-height:1.7;margin:12px 0}
.notice{display:block;background:var(--accent-soft);border-radius:8px;padding:10px;color:var(--accent);font-size:12px;line-height:1.7;margin-bottom:15px}
.recovery-key{display:block;padding:14px;background:var(--accent-soft);overflow-wrap:anywhere;font-family:monospace;line-height:1.8;border-radius:12px;user-select:text}
</style>
