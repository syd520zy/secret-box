<script setup lang="ts">
import { ref } from "vue";
import { onLoad, onHide } from "@dcloudio/uni-app";
import { api, getToken } from "../../api";
import PageState from "../../components/PageState.vue";
const username = ref(""), password = ref(""), confirmation = ref(""), displayName = ref("");
const checking = ref(true), loading = ref(false), needsSetup = ref(false), statusError = ref(""), error = ref(""), notice = ref("");
const joining = ref(false), inviteCode = ref("");
onLoad(query => { if (query?.changed) notice.value = "密码已修改，请使用新密码登录。"; return loadStatus(); });
onHide(() => { password.value = ""; confirmation.value = ""; });
function switchMode() {
  joining.value = !joining.value;
  password.value = "";
  confirmation.value = "";
  inviteCode.value = "";
  error.value = "";
}
async function loadStatus() {
  if (getToken()) return uni.reLaunch({ url: "/pages/home/home" });
  checking.value = true; statusError.value = "";
  try { needsSetup.value = (await api.accountStatus()).needs_setup; }
  catch (cause) { statusError.value = (cause as Error).message; }
  finally { checking.value = false; }
}
async function login() {
  if (loading.value || checking.value || statusError.value) return;
  error.value = "";
  const name = username.value.trim();
  if (!name || !password.value) { error.value = "请填写账号和密码"; return; }
  if (needsSetup.value || joining.value) {
    if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(name)) { error.value = "账号需为 3～64 位字母、数字、下划线、点或短横线"; return; }
    if (!displayName.value.trim()) { error.value = "请填写你的称呼"; return; }
    if (password.value.length < 12 || password.value.length > 128) { error.value = "密码长度需为 12～128 位"; return; }
    if (password.value !== confirmation.value) { error.value = "两次输入的密码不一致"; return; }
    if (joining.value && !inviteCode.value.trim()) { error.value = "请填写家庭邀请码"; return; }
  }
  loading.value = true;
  try {
    const account = { username: name, display_name: displayName.value.trim(), password: password.value };
    const result = joining.value ? await api.joinFamily({...account,code:inviteCode.value.trim()}) : needsSetup.value ? await api.setup(account) : await api.login(name, password.value);
    uni.setStorageSync("token", result.token); uni.setStorageSync("user", result.user);
    password.value = ""; confirmation.value = "";
    uni.reLaunch({ url: "/pages/home/home" });
  } catch (cause) { error.value = (cause as Error).message; await loadStatus(); }
  finally { loading.value = false; }
}
</script>

<template>
  <view class="login-page"><view class="brand"><view class="logo">匣</view><text class="brand-title">安心匣</text><text class="brand-subtitle">把重要的信息，安心留在身边</text></view>
    <view class="login-card"><PageState :loading="checking" :error="statusError" @retry="loadStatus" />
      <template v-if="!checking&&!statusError"><text class="welcome">{{joining?'加入家庭':needsSetup?'创建你的安心匣':'欢迎回来'}}</text><text class="description">{{joining?'使用家人发来的一次性邀请码，创建自己的账户。':needsSetup?'设置首个账户，开始管理你的重要资料。':'使用已有账户继续。'}}</text>
        <text v-if="notice" role="status" class="notice">{{notice}}</text>
        <view class="field"><text class="label">账号</text><input v-model="username" maxlength="64" class="input" aria-label="账号" :disabled="loading" placeholder="输入账号" /></view>
        <view v-if="needsSetup||joining" class="field"><text class="label">你的称呼</text><input v-model="displayName" maxlength="80" class="input" aria-label="你的称呼" :disabled="loading" placeholder="例如：我的安心匣" /></view>
        <view class="field"><text class="label">{{(needsSetup||joining)?'设置密码':'密码'}}</text><input v-model="password" password maxlength="128" class="input" aria-label="账户密码" :disabled="loading" :placeholder="(needsSetup||joining)?'12～128 位，建议使用较长的口令':'输入账户密码'" @confirm="!needsSetup&&!joining&&login()" /></view>
        <view v-if="needsSetup||joining" class="field"><text class="label">确认密码</text><input v-model="confirmation" password maxlength="128" class="input" aria-label="确认密码" :disabled="loading" placeholder="再次输入密码" @confirm="!joining && login()" /></view>
        <view v-if="joining" class="field"><text class="label">家庭邀请码</text><input v-model="inviteCode" maxlength="128" class="input" aria-label="家庭邀请码" :disabled="loading" @confirm="login" placeholder="输入家人提供的一次性邀请码" /></view><text v-if="error" role="alert" class="form-error">{{error}}</text><button class="primary-button" :disabled="loading" :loading="loading" @click="login">{{joining?'创建账户并加入':needsSetup?'创建并进入':'进入安心匣'}}</button><button v-if="!needsSetup" class="join-link" :disabled="loading" @click="switchMode">{{joining?'已有账户，返回登录':'使用邀请码加入家庭'}}</button>
      </template>
    </view>
  </view>
</template>

<style scoped>
.join-link{margin-top:16px;font-size:13px;background:none;color:#3155b5}.login-page{min-height:100vh;padding:55px 22px 30px;background:linear-gradient(150deg,#eff6ff,#f8fafc 46%,#f0fdf4)}.brand{display:flex;flex-direction:column;align-items:center;margin-bottom:28px}.logo{width:54px;height:54px;border-radius:16px;background:#1d4ed8;color:#fff;display:flex;align-items:center;justify-content:center;font-size:25px;box-shadow:0 9px 20px #2563eb30}.brand-title{font-size:24px;font-weight:750;margin-top:13px}.brand-subtitle{font-size:12.5px;color:#64748b;margin-top:6px}.login-card{max-width:440px;margin:auto;background:#fff;padding:24px;border-radius:15px;box-shadow:0 10px 30px #0f172a14}.welcome{display:block;font-size:22px;font-weight:700}.description{display:block;font-size:13px;line-height:1.7;color:#64748b;margin:10px 0 24px}.field{margin-bottom:18px}.label{display:block;font-size:13px;margin-bottom:7px}.input{height:46px;background:#f8fafc;border:1px solid #d8e0ee;border-radius:8px;padding:0 12px;font-size:16px}.input:focus-within{border-color:#3155b5}.primary-button{margin-top:20px}.form-error,.notice{display:block;font-size:13px;line-height:1.7;margin:12px 0}.form-error{color:#b91c1c}.notice{color:#3155b5;background:#eff4ff;padding:12px;border-radius:8px}
</style>
