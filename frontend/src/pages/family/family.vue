<script setup lang="ts">
import AppNav from "../../components/AppNav.vue";
import AppIcon from "../../components/AppIcon.vue";
const showInvite=ref(false),showMemberForm=ref(false);
import PasswordPrompt from "../../components/PasswordPrompt.vue";
import PageState from "../../components/PageState.vue";
const loading=ref(false),loadError=ref("");
import{ref,computed}from"vue";import{onBackPress,onShow,onHide}from"@dcloudio/uni-app";import{api,getUser,type FamilyMember,type Item}from"../../api";
const members=ref<FamilyMember[]>([]),items=ref<Item[]>([]),username=ref(""),relationship=ref("家人"),user=getUser();
const shareTab=ref('received'),busy=ref(false),showVerification=ref(false),verificationError=ref(''),invitation=ref<{code:string;expires_at:string}>();
const sharedItems=computed(()=>items.value.filter(item=>shareTab.value==='received'?!item.is_owner:item.is_owner&&item.shared_with.length));
onHide(()=>{showVerification.value=false;invitation.value=undefined;});
async function invite(password:string){if(busy.value)return;busy.value=true;verificationError.value='';try{invitation.value=await api.inviteFamily(password);showVerification.value=false;}catch(cause){verificationError.value=(cause as Error).message;}finally{busy.value=false;}}
function copyInvite(){if(invitation.value)uni.setClipboardData({data:invitation.value.code,fail:()=>uni.showToast({title:'复制失败，请手动复制邀请码',icon:'none'})});}
function removeMember(member:FamilyMember){uni.showModal({title:'移除家庭成员',content:`移除 ${member.display_name} 并撤销彼此的日常共享？资料仍归原所有者。`,success:async result=>{if(!result.confirm||busy.value)return;busy.value=true;try{await api.removeFamily(member.member_id);await load();}catch(cause){uni.showToast({title:(cause as Error).message,icon:'none'});}finally{busy.value=false;}}});}
function openItem(item:Item){uni.navigateTo({url:`/pages/detail/detail?id=${item.id}`});}
function receivedPermission(item:Item){return item.can_edit?'可编辑':'仅查看';}

let formSnapshot="",allowBack=false;
const currentForm=()=>JSON.stringify([username.value,relationship.value]);
async function load(){loading.value=true;loadError.value="";try{[members.value,items.value]=await Promise.all([api.family(),api.list()]);formSnapshot=currentForm();}catch(error){loadError.value=(error as Error).message;}finally{loading.value=false;}}onShow(load);
onBackPress(()=>{if(allowBack||currentForm()===formSnapshot)return false;uni.showModal({title:"配置尚未保存",content:"家庭配置已变更，确定放弃修改并返回吗？",confirmText:"放弃修改",confirmColor:"#dc2626",success:(result)=>{if(result.confirm){allowBack=true;uni.navigateBack();}}});return true;});
async function add(){try{await api.addFamily(username.value.trim(),relationship.value);await load();uni.showToast({title:"家庭成员已添加",icon:"success"});}catch(error){uni.showToast({title:(error as Error).message,icon:"none"});}}
</script>
<template><view class="page family-page">
  <view class="screen-heading"><text>我的家人</text><AppIcon name="family" :size="30"/></view>
  <PageState :loading="loading" :error="loadError" @retry="load"/>
  <view class="family-hero"><text>重要的事，和家人有交代</text><text>加入家庭后，由你决定每份资料的授权。</text><button @click="showInvite=!showInvite"><AppIcon name="family" :size="15"/> 邀请家人</button></view>
  <view v-if="showInvite" class="section card"><text class="section-title">邀请家人</text><text class="help">家人在登录页使用邀请码创建自己的账户。加入家庭不会自动共享资料。</text><button :disabled="busy" class="primary-button" @click="showVerification=true;verificationError=''">生成一次性邀请码</button><view v-if="invitation" class="invitation"><input :value="invitation.code" readonly aria-label="一次性邀请码"/><text class="help">有效期 24 小时，仅可使用一次。</text><button @click="copyInvite">复制邀请码</button></view></view>
  <view class="section"><view class="section-heading"><text class="section-title">家庭成员</text><button @click="showMemberForm=!showMemberForm">添加已有账户</button></view>
    <view v-if="showMemberForm" class="add-row"><input v-model="username" class="input" aria-label="家人账号" placeholder="家人的本地账号"/><input v-model="relationship" class="input relation" aria-label="关系"/><button @click="add">添加</button></view>
    <view class="member-list"><view class="member self-member"><AppIcon name="mine" :size="28"/><view class="grow"><text>{{user?.display_name}} · 我</text></view></view><view v-for="m in members" :key="m.member_id" class="member"><AppIcon name="mine" :size="28"/><view class="grow"><text>{{m.display_name}}</text><text class="muted">{{m.relationship}}</text></view><button class="danger" :disabled="busy" @click="removeMember(m)">移除</button></view></view>
  </view>
  <view class="section"><view class="sharing-tabs app-segments"><button :class="{chosen:shareTab==='received'}" @click="shareTab='received'">共享给我</button><button :class="{chosen:shareTab==='sent'}" @click="shareTab='sent'">我共享的</button></view><view v-if="!loading&&!loadError&&!sharedItems.length" class="shared-empty"><AppIcon name="home"/><text>{{shareTab==='received'?'还没有收到共享资料':'还没有共享给家人的资料'}}</text></view><button v-for="item in sharedItems" :key="item.id" class="card shared-item" @click="openItem(item)"><AppIcon :name="item.category"/><view><text>{{item.title}}</text><text class="help">{{item.is_owner?'已共享给 '+item.shared_with.map(m=>m.display_name).join('、'):'来自 '+item.owner_name+' · '+receivedPermission(item)}}</text></view><AppIcon name="next" :size="16"/></button></view>
  <PasswordPrompt v-if="showVerification" title="验证后生成邀请码" description="请输入当前账户密码，生成供一位家人使用的邀请码。" :error="verificationError" :busy="busy" @confirm="invite" @cancel="showVerification=false"/>
  <text class="help">旧传承入口已暂停，历史数据保留。日常共享在资料详情中单独授权。</text>
  <AppNav active="family" :confirm-leave="currentForm()!==formSnapshot"/>
</view></template>
<style scoped>.sharing-tabs{display:flex;gap:12px;margin-bottom:14px}.sharing-tabs button{margin:0;font-size:13px;color:var(--accent)}.sharing-tabs .active{background:var(--accent);color:white}.shared-item{width:100%;text-align:left;display:flex;flex-direction:column;font-size:14px;line-height:1.8}.invitation{margin-top:16px}.invitation input{font-size:13px;padding:12px;border:1px solid var(--border);border-radius: 14px}.member button{margin:0;font-size:12px}.add-row>.input:first-child{flex:1;min-width:0}.intro{background:var(--accent-soft);color:var(--accent);display:flex;flex-direction:column;line-height:1.6}.heading{font-size:17.5px;font-weight:700;margin-bottom:5px}.safe{margin:12px 0 0;background:var(--surface);color:#166534;font-size:12px}.section{margin-top:17px}.section-title{display:block;font-size:15.5px;font-weight:700;margin-bottom:10px}.add-row{display:flex;gap:5px;margin-bottom:9px}.input,.select{height:36px;line-height:36px;border:1px solid var(--border);border-radius:6px;padding:0 9px;background:var(--surface);font-size:12px}.relation{width:60px}.add-row button{margin:0;font-size:11.5px;line-height:36px}.member,.rule,.request{display:flex;align-items:center;margin-bottom:7.5px}.avatar{width:33px;height:33px;border-radius: 14px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center}.grow{flex:1;display:flex;flex-direction:column;margin-left:9px}.muted{font-size:10.5px;margin-top:3px}.danger{color:#dc2626;font-size:11.5px}.help{display:block;color:var(--muted);font-size:11.5px;line-height:1.5;margin-bottom:9px}.select{margin-bottom:7px}.select input{display:inline-block;width:50px;margin-left:9px}.subhead{display:block;font-weight:650;margin:10px 0 6px}.check{display:flex;align-items:center;padding:7px 0}.box{width:19px;height:19px;border:1px solid var(--muted);border-radius:4px;margin-right:8px;text-align:center;color:var(--accent)}.rule button,.request button{font-size:11px;line-height:30px;margin:0}.reject{color:#dc2626}</style>
