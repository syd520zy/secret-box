<script setup lang="ts">
import { ref } from "vue";
import { onHide } from "@dcloudio/uni-app";
import { api, getUser } from "../../api";
import {passwordError,PASSWORD_HINT} from '../../utils/password-policy';
const user = getUser();
const currentPassword = ref(""), newPassword = ref(""), confirmation = ref(""), error = ref(""), busy = ref(false);
onHide(clearPasswords);
function clearPasswords() { currentPassword.value = ""; newPassword.value = ""; confirmation.value = ""; }
async function save() {
  if (busy.value) return;
  error.value = "";
  if (!currentPassword.value) { error.value = "请输入原密码"; return; }
  const invalid=passwordError(newPassword.value);if(invalid){error.value=invalid;return;}
  if (newPassword.value !== confirmation.value) { error.value = "两次输入的新密码不一致"; return; }
  if (newPassword.value === currentPassword.value) { error.value = "新密码不能与原密码相同"; return; }
  busy.value = true;
  try {
    await api.changePassword(currentPassword.value, newPassword.value);
    clearPasswords(); uni.removeStorageSync("token"); uni.removeStorageSync("user");
    uni.reLaunch({ url: "/pages/login/login?changed=1" });
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}
</script>

<template>
  <view class="page account-page"><view class="card"><text class="heading">账户与密码</text><text class="account-name">{{user?.display_name}} · {{user?.username}}</text><text class="description">修改成功后，此账户在所有设备上的会话都会失效，需要使用新密码重新登录。资料和附件保持原样。</text>
    <view class="field"><text>原密码</text><input v-model="currentPassword" password maxlength="128" aria-label="原密码" :disabled="busy" /></view>
    <view class="field"><text>新密码</text><input v-model="newPassword" password maxlength="128" aria-label="新密码" :placeholder="PASSWORD_HINT" :disabled="busy" /></view>
    <view class="field"><text>确认新密码</text><input v-model="confirmation" password maxlength="128" aria-label="确认新密码" :disabled="busy" @confirm="save" /></view>
    <text v-if="error" role="alert" class="error">{{error}}</text><button class="primary-button" :disabled="busy" :loading="busy" @click="save">修改密码并重新登录</button>
  </view></view>
</template>

<style scoped>
.account-page{max-width:620px;margin:auto}.heading{display:block;font-size:23px;font-weight:700}.account-name{display:block;margin-top:10px;color:var(--muted);font-size:13px}.description{display:block;font-size:13px;line-height:1.8;color:var(--muted);margin:20px 0 24px}.field{font-size:13px;margin-bottom:20px}.field input{margin-top:8px;border:1px solid var(--border);border-radius: 14px;padding:0 12px;height:46px;font-size:15px}.error{display:block;color:#b91c1c;line-height:1.7;font-size:13px;margin-bottom:16px}
</style>
