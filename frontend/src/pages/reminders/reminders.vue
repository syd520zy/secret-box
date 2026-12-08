<script setup lang="ts">
import { computed, ref } from "vue";
import { onBackPress, onLoad, onShow } from "@dcloudio/uni-app";
import { api, type Item, type Reminder } from "../../api";
import { fieldId } from "../../utils/credentials";
import PageState from "../../components/PageState.vue";
import AppNav from "../../components/AppNav.vue";
import AppIcon from "../../components/AppIcon.vue";
const weekOffset=ref(0), selectedDay=ref(''), reminderView=ref('pending');
const calendarDays=computed(()=>{const now=new Date();now.setDate(now.getDate()-((now.getDay()+6)%7)+weekOffset.value*7);return Array.from({length:7},(_,i)=>{const day=new Date(now);day.setDate(now.getDate()+i);return{date:`${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`,day:day.getDate(),week:['一','二','三','四','五','六','日'][i]};});});
const calendarTitle=computed(()=>calendarDays.value[3].date.slice(0,7).replace('-','年')+'月');
const loading = ref(false), loadError = ref(""), busy = ref(false), error = ref("");
const reminders = ref<Reminder[]>([]), items = ref<Item[]>([]), itemFilter = ref(0);
const showForm = ref(false), editing = ref<number>(), title = ref(""), eventDate = ref(""), advanceDays = ref(7), repeatRule = ref("none"), enabled = ref(true), linkedItem = ref(0);
const ruleNames: Record<string,string> = { none:"不重复", daily:"每日", weekly:"每周", monthly:"每月", yearly:"每年" };
let formSnapshot = "", allowBack = false, initialEditing = 0;
let creationPayload: Record<string,any> | undefined;
const currentForm = () => JSON.stringify([title.value,eventDate.value,advanceDays.value,repeatRule.value,enabled.value,linkedItem.value]);
const itemOptions = computed(() => {
  const options = [{ id:0,title:"不关联资料" }, ...items.value.filter(item=>item.can_edit).map(item=>({ id:item.id,title:item.title }))];
  if (linkedItem.value && !options.some(item=>item.id===linkedItem.value)) options.push({ id:linkedItem.value,title:reminders.value.find(item=>item.item_id===linkedItem.value)?.item_title || "当前关联资料" });
  return options;
});
const groups = computed(() => {
  const filtered = reminders.value.filter(item=>(!itemFilter.value || item.item_id===itemFilter.value)&&(!selectedDay.value||item.event_date===selectedDay.value)&&(reminderView.value==='all'||(reminderView.value==='done'?!!item.completed_at:!item.completed_at)));
  return [
    {name:"逾期",rows:filtered.filter(item=>!item.completed_at&&!item.paused&&item.days_left<0)},
    {name:"近期",rows:filtered.filter(item=>!item.completed_at&&!item.paused&&item.days_left>=0&&(item.days_left<=30||item.due))},
    {name:"以后",rows:filtered.filter(item=>!item.completed_at&&!item.paused&&item.days_left>30&&!item.due)},
    {name:"已暂停",rows:filtered.filter(item=>!item.completed_at&&item.paused)},
    {name:"已完成",rows:filtered.filter(item=>!!item.completed_at)},
  ].filter(group=>group.rows.length);
});
onLoad(query=>{ itemFilter.value=Number(query?.item_id||0); initialEditing=Number(query?.edit||0); });
onShow(load);
async function load() {
  loading.value=true; loadError.value="";
  try {
    [reminders.value,items.value]=await Promise.all([api.reminders(),api.list()]);
    if (initialEditing) { const item=reminders.value.find(value=>value.id===initialEditing); initialEditing=0; if(item)openForm(item); }
  } catch(cause) { loadError.value=(cause as Error).message; }
  finally { loading.value=false; }
}
function openForm(item?:Reminder) {
  if(busy.value)return;
  editing.value=item?.id; title.value=item?.title||""; eventDate.value=item?.event_date||""; advanceDays.value=item?.advance_days??7;
  repeatRule.value=item?.repeat_rule||"none"; enabled.value=item ? !!item.enabled : true; linkedItem.value=item?.item_id||itemFilter.value;
  creationPayload=undefined; error.value=""; formSnapshot=currentForm(); showForm.value=true;
}
function closeForm() {
  if(busy.value)return;
  if(currentForm()===formSnapshot) { showForm.value=false; return; }
  uni.showModal({title:"放弃本次修改？",content:"当前提醒的修改还没有保存。",success:result=>{if(result.confirm)showForm.value=false;}});
}
onBackPress(()=>{
  if(allowBack||!showForm.value)return false;
  if(busy.value)return true;
  if(currentForm()===formSnapshot)return false;
  uni.showModal({title:"提醒尚未保存",content:"放弃修改并返回？",success:result=>{if(result.confirm){allowBack=true;uni.navigateBack();}}});return true;
});
async function save() {
  if(busy.value)return;
  error.value="";
  if(!title.value.trim()||!eventDate.value){error.value="请填写提醒名称和日期";return;}
  if(!Number.isInteger(Number(advanceDays.value))||Number(advanceDays.value)<0||Number(advanceDays.value)>365){error.value="提前天数需为 0～365 的整数";return;}
  const payload={item_id:linkedItem.value||null,title:title.value.trim(),event_date:eventDate.value,advance_days:Number(advanceDays.value),repeat_rule:repeatRule.value,enabled:enabled.value};
  busy.value=true;
  try {
    if(editing.value)await api.saveReminder(payload,editing.value);
    else {
      creationPayload ||= {...payload,request_id:fieldId()};
      const result=await api.saveReminder(creationPayload);
      if(!result.id)throw new Error("未收到保存结果，请重试");
      editing.value=result.id;
      const {request_id,...original}=creationPayload;
      if(result.replayed||JSON.stringify(original)!==JSON.stringify(payload))await api.saveReminder(payload,result.id);
    }
    showForm.value=false;await load();uni.showToast({title:"提醒已保存",icon:"success"});
  } catch(cause) {error.value=(cause as Error).message;}
  finally {busy.value=false;}
}
async function complete(item:Reminder) {
  if(busy.value)return;busy.value=true;
  try{await api.completeReminder(item.id);await load();}catch(cause){uni.showToast({title:(cause as Error).message,icon:"none"});}finally{busy.value=false;}
}
function remove(item:Reminder) {
  uni.showModal({title:"删除提醒",content:`删除“${item.title}”？关联资料将保留。`,success:async result=>{
    if(!result.confirm||busy.value)return;busy.value=true;
    try{await api.deleteReminder(item.id);await load();}catch(cause){uni.showToast({title:(cause as Error).message,icon:"none"});}finally{busy.value=false;}
  }});
}
function openItem(item:Reminder){if(item.item_id)uni.navigateTo({url:`/pages/detail/detail?id=${item.item_id}${item.item_state==='trash'?'&deleted=1&returnState=trash':''}`});}
function reminderActions(item:Reminder){uni.showActionSheet({itemList:['编辑提醒','删除提醒'],success:result=>{if(result.tapIndex===0)openForm(item);else if(result.tapIndex===1)remove(item);}});}
function pausedReason(item:Reminder){return item.item_state==='trash'?'关联资料在回收站，恢复资料后继续':item.item_state==='archived'?'关联资料已归档，恢复资料后继续':'此提醒已停用';}
</script>

<template>
  <view class="page reminders-page"><view class="toolbar"><view><text class="heading">{{itemFilter?'资料关联提醒':'提醒日程'}}</text><text class="muted">到期时间、重复周期和关联资料独立维护</text></view><button class="small-primary" :disabled="busy||loading" @click="openForm()">＋ 新增</button></view>
    <view class="calendar-card"><view class="calendar-month"><button aria-label="上一周" @click="weekOffset--"><AppIcon name="back" :size="16"/></button><text>{{calendarTitle}}</text><button aria-label="下一周" @click="weekOffset++"><AppIcon name="next" :size="16"/></button></view><view class="calendar-days"><button v-for="day in calendarDays" :key="day.date" :class="{chosen:selectedDay===day.date}" @click="selectedDay=selectedDay===day.date?'':day.date"><text>{{day.week}}</text><text>{{day.day}}</text></button></view><button v-if="selectedDay" class="calendar-reset" @click="selectedDay=''">查看全部日期</button></view>
    <view class="app-segments"><button :class="{chosen:reminderView!=='done'}" @click="reminderView='pending'">待处理 {{reminders.filter(item=>!item.completed_at).length}}</button><button :class="{chosen:reminderView==='done'}" @click="reminderView='done'">已完成</button></view>
    <view v-if="itemFilter" class="filter-note"><text>仅显示这份资料的提醒</text><button @click="itemFilter=0">查看全部提醒</button></view>
    <view v-if="showForm" class="card form"><text class="form-title">{{editing?'编辑提醒':'新增提醒'}}</text>
      <view class="field"><text>提醒名称</text><input v-model="title" maxlength="100" :disabled="busy" class="input" aria-label="提醒名称" placeholder="例如：续交医疗险" /></view>
      <view class="field"><text>关联资料</text><picker aria-label="关联资料" :disabled="busy" :range="itemOptions" range-key="title" :value="itemOptions.findIndex(item=>item.id===linkedItem)" @change="linkedItem=itemOptions[Number($event.detail.value)].id"><view class="input">{{itemOptions.find(item=>item.id===linkedItem)?.title}} ▾</view></picker></view>
      <view class="field"><text>事项日期</text><picker aria-label="事项日期" :disabled="busy" mode="date" fields="day" :value="eventDate" @change="eventDate=String($event.detail.value)"><view class="input">{{eventDate||'选择日期'}}</view></picker></view>
      <view class="field"><text>提前天数</text><input v-model="advanceDays" type="number" :disabled="busy" class="input" aria-label="提前天数" /></view>
      <view class="field"><text>重复周期</text><picker aria-label="重复周期" :disabled="busy" :range="Object.values(ruleNames)" :value="Object.keys(ruleNames).indexOf(repeatRule)" @change="repeatRule=Object.keys(ruleNames)[Number($event.detail.value)]"><view class="input">{{ruleNames[repeatRule]}} ▾</view></picker></view>
      <view class="enable-row"><text>启用提醒</text><switch :checked="enabled" :disabled="busy" @change="enabled=$event.detail.value" /></view>
      <text v-if="error" role="alert" class="error">{{error}}</text><view class="form-actions"><button :disabled="busy" @click="closeForm">取消</button><button class="primary-button" :disabled="busy" :loading="busy" @click="save">保存提醒</button></view>
    </view>
    <PageState :loading="loading" :error="loadError" :empty="!groups.length&&!showForm" :empty-text="reminders.length?'当前筛选下没有提醒':'还没有提醒，可点击新增'" @retry="load" />
    <view v-show="!loading&&!loadError"><view v-for="group in groups" :key="group.name" class="group"><text class="group-title">{{group.name}} · {{group.rows.length}}</text>
      <view v-for="item in group.rows" :key="item.id" class="card reminder" :class="{done:item.completed_at}"><view class="date-box"><text class="day">{{item.event_date.slice(8)}}</text><text>{{item.event_date.slice(0,7)}}</text></view><view class="reminder-main"><text class="reminder-title">{{item.title}}</text><text class="meta">提前 {{item.advance_days}} 天 · {{ruleNames[item.repeat_rule]}}</text><button v-if="item.item_id" class="item-link" @click="openItem(item)">{{item.item_title||'关联资料'}}</button><text v-if="item.paused" class="paused">{{pausedReason(item)}}</text><text v-else-if="!item.completed_at" :class="item.days_left<0?'danger':'status'">{{item.days_left<0?`已逾期 ${-item.days_left} 天`:item.days_left===0?'今天到期':`还有 ${item.days_left} 天`}}</text></view><view class="more"><button v-if="!item.completed_at&&!item.paused" aria-label="完成本次提醒" :disabled="busy" @click="complete(item)"><AppIcon name="circle" :size="23"/></button><button aria-label="更多提醒操作" :disabled="busy" @click="reminderActions(item)"><AppIcon name="dots-three" :size="21"/></button></view></view>
    </view></view><text class="footnote">提醒展示于应用内；归档或删除关联资料会暂停提醒，永久删除资料会同时删除关联提醒。</text>
    <AppNav active="reminders" :confirm-leave="showForm&&currentForm()!==formSnapshot"/>
  </view>
</template>

<style scoped>
.reminders-page{max-width:880px;margin:auto}.toolbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:22px;gap:12px}.toolbar>view{display:flex;flex-direction:column;gap:8px}.heading{font-size:24px;font-weight:700}.toolbar .muted{font-size:12px;line-height:1.7}.small-primary{margin:0;background:var(--accent);color:#fff;font-size:13px;white-space:nowrap}.filter-note{display:flex;align-items:center;justify-content:space-between;background:var(--accent-soft);padding:12px;font-size:12px;margin-bottom:20px;border-radius: 14px}.filter-note button{margin:0;font-size:12px;color:var(--accent);background:none}.form{margin-bottom:24px}.form-title{display:block;font-size:18px;font-weight:650;margin-bottom:22px}.field{margin-bottom:18px;font-size:13px}.input{height:44px;line-height:44px;padding:0 12px;border:1px solid var(--border);border-radius: 14px;margin-top:7px;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.form-actions{display:flex;gap:12px;margin-top:20px}.form-actions button{flex:1;font-size:14px}.enable-row{display:flex;align-items:center;justify-content:space-between;font-size:13px}.error{display:block;color:#b91c1c;line-height:1.7;margin-top:14px;font-size:13px}.group{margin:24px 0}.group-title{display:block;color:var(--muted);font-size:14px;font-weight:650;margin-bottom:12px}.reminder{display:flex;align-items:center;margin-bottom:10px;gap:16px}.date-box{width:54px;flex-shrink:0;display:flex;flex-direction:column;text-align:center;color:var(--muted);font-size:11px;gap:6px}.day{font-size:24px;font-weight:700;color:var(--accent)}.reminder-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:7px}.reminder-title{font-size:16px;font-weight:650;overflow-wrap:anywhere}.meta,.status,.paused{font-size:12px;color:var(--muted);line-height:1.6}.status{color:var(--accent)}.danger{color:#b91c1c!important}.more{display:flex;flex-direction:column;gap:8px}.more button{margin:0;font-size:12px;color:var(--accent);background:var(--background)}.done .reminder-title{color:var(--muted)}.item-link{margin:0;padding:0;color:var(--accent);font-size:12px;text-align:left;background:none;line-height:1.7}.item-link::after{border:0}.footnote{display:block;color:var(--muted);font-size:12px;line-height:1.8;margin-top:24px}
@media(max-width:600px){.reminder{padding:16px 12px;gap:10px}.more button{font-size:11px;padding:0 10px}.date-box{width:45px}.reminder-title{font-size:14px}}
</style>
