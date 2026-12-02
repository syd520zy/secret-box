<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";
import { onBackPress, onLoad } from "@dcloudio/uni-app";
import { api, fullImageUrl, type CustomField, type ImageInfo } from "../../api";
import { categories, fields, type Category } from "../../config";
import { fieldId, generatePassword, isSensitive, passwordGroups, safeWebsite } from "../../utils/credentials";
import PasswordPrompt from "../../components/PasswordPrompt.vue";

const itemId = ref<number>();
const editingExisting = ref(false);
const copySourceId = ref<number>();
const category = ref<Category>("insurance");
const title = ref("");
const data = reactive<Record<string, string>>({});
const savedImages = ref<ImageInfo[]>([]);
const pendingImages = ref<string[]>([]);
const removedImages = ref<ImageInfo[]>([]);
const saveError = ref("");
const saving = ref(false);
const recognizing = ref(false);
const addReminder = ref(false);
const reminderDate = ref("");
const reminderDays = ref(7);
const reminderRepeat = ref("none");
const reminderId = ref<number>();
const formReady = ref(false);
const dirty = ref(false);
const loadError = ref("");
const fieldErrors = ref<Record<string, string>>({});
const customFields = ref<CustomField[]>([]);
const revealPasswords = ref(false);
const verifying = ref(false);
const verificationError = ref("");
const showVerification = ref(false);
const expanded = ref(false);
const showGenerator = ref(false);
const passwordLength = ref(20);
const enabledGroups = ref(["upper", "lower", "digits", "symbols"]);
let routeQuery: Record<string, any> = {};
let creationPayload: Parameters<typeof api.create>[0] | undefined;
const uploadRequestIds = new Map<string, string>();
let allowBack = false;
const currentFields = computed(() => fields[category.value]);
const displayedFields = computed(() => expanded.value ? currentFields.value : currentFields.value.filter((field, index) => index < 5 || field.type === "password" || data[field.key]));

onLoad((query) => { routeQuery = query || {}; return loadForm(); });
async function loadForm() {
  const query = routeQuery;
  formReady.value = false;
  loadError.value = "";
  try {
  if (query?.category && query.category in categories) category.value = query.category as Category;
  if (category.value === "anniversary") {
    addReminder.value = true;
    reminderDays.value = 7;
    reminderRepeat.value = "yearly";
  }
  if (query?.id || query?.copy) {
    editingExisting.value = Boolean(query.id);
    const sourceId = Number(query.id || query.copy);
    itemId.value = query.id ? sourceId : undefined;
    copySourceId.value = query.copy ? sourceId : undefined;
    const item = await api.get(sourceId);
    if (!query.copy && item.can_edit === false) throw new Error("这份资料仅允许查看，不能编辑");
    category.value = item.category;
    title.value = query.copy ? `${item.title.slice(0, 96)} 副本` : item.title;
    Object.assign(data, item.data);
    savedImages.value = query.copy ? [] : item.images;
    customFields.value = item.custom_fields || [];
    const linkedReminder = query.copy ? undefined : (await api.reminders()).find((entry) => entry.item_id === item.id && !entry.completed_at);
    if (linkedReminder) {
      reminderId.value = linkedReminder.id;
      addReminder.value = true;
      reminderDate.value = linkedReminder.event_date;
      reminderDays.value = linkedReminder.advance_days;
      reminderRepeat.value = linkedReminder.repeat_rule;
    } else if (category.value === "anniversary") {
      reminderDate.value = data.date || "";
    }
  }
  uni.setNavigationBarTitle({ title: itemId.value ? "编辑资料" : `新增${categories[category.value].name}` });
  await nextTick();
  formReady.value = true;
  } catch (error) { loadError.value = (error as Error).message; }
}

watch(() => data.date, (value) => {
  if (category.value === "anniversary") reminderDate.value = value || "";
});

watch([title, data, customFields, pendingImages, removedImages, addReminder, reminderDate, reminderDays, reminderRepeat], () => {
  if (formReady.value) dirty.value = true;
}, { deep: true });

onBackPress(() => {
  if (allowBack || !dirty.value) return false;
  uni.showModal({ title: "内容尚未保存", content: "当前修改还没有保存，确定放弃修改并返回吗？", confirmText: "放弃修改", confirmColor: "#dc2626", success: (result) => {
    if (result.confirm) { allowBack = true; uni.navigateBack(); }
  }});
  return true;
});

function chooseImages() {
  uni.chooseImage({
    count: 9 - savedImages.value.length - pendingImages.value.length,
    success: async (result) => {
      pendingImages.value.push(...result.tempFilePaths);
      if (category.value === "document" && result.tempFilePaths.length) {
        await recognizeImage(result.tempFilePaths[0]);
      }
    },
  });
}

async function recognizeImage(filePath: string) {
  recognizing.value = true;
  uni.showLoading({ title: "正在识别证件" });
  try {
    const result = await api.recognizeDocument(filePath);
    uni.hideLoading();
    const entries = Object.entries(result.fields);
    if (!entries.length) {
      uni.showToast({ title: "识别到文字，但未匹配到证件字段", icon: "none" });
      return;
    }
    let filled = 0;
    for (const [key, value] of entries) {
      if (!data[key]) {
        data[key] = value;
        filled += 1;
      }
    }
    if (!title.value && result.fields.holder_name) {
      title.value = `${result.fields.holder_name}的${result.fields.document_type || "证件"}`;
    }
    uni.showToast({ title: filled ? `已自动填写 ${filled} 项` : "已有内容未被覆盖", icon: "none" });
  } catch (error) {
    uni.hideLoading();
    uni.showToast({ title: (error as Error).message, icon: "none" });
  } finally {
    recognizing.value = false;
  }
}

async function removeSavedImage(image: ImageInfo) {
  if (!itemId.value) return;
  removedImages.value.push(image);
  savedImages.value = savedImages.value.filter((entry) => entry.id !== image.id);
}

async function save() {
  if (saving.value) return;
  if (copySourceId.value && (Object.values(data).includes("••••••••") || customFields.value.some(field => field.value === "••••••••"))) {
    showVerification.value = true; verificationError.value = "请验证后复制隐藏内容"; return;
  }
  fieldErrors.value = {};
  if (!title.value.trim()) {
    fieldErrors.value.title = "请填写资料名称";
    uni.showToast({ title: "请填写资料名称", icon: "none" });
    return;
  }
  if (data.website && !safeWebsite(data.website)) fieldErrors.value.website = "请输入以 http:// 或 https:// 开头的网址";
  for (const field of currentFields.value) {
    if (field.type === "number" && data[field.key] && (!Number.isFinite(Number(data[field.key])) || Number(data[field.key]) < 0)) fieldErrors.value[field.key] = "请输入不小于 0 的数字";
  }
  if (customFields.value.some(field => !field.label.trim())) fieldErrors.value.custom = "请为每个自定义字段填写名称";
  if (Object.keys(fieldErrors.value).length) { expanded.value = true; return; }
  if (addReminder.value && !(category.value === "anniversary" ? data.date : reminderDate.value)) {
    uni.showToast({ title: "请先选择提醒事项日期", icon: "none" });
    return;
  }
  saving.value = true;
  saveError.value = "";
  let itemSaved = false;
  try {
    const payload = { category: category.value, title: title.value.trim(), data: { ...data }, custom_fields: customFields.value, security_level: ["account", "document", "card"].includes(category.value) ? 3 : 2 };
    let item;
    if (itemId.value) item = await api.update(itemId.value, payload);
    else {
      if (!creationPayload) creationPayload = { ...JSON.parse(JSON.stringify(payload)), request_id: fieldId() };
      item = await api.create(creationPayload);
      itemId.value = item.id;
      if (item.replayed) item = await api.update(item.id, payload);
    }
    itemId.value = item.id;
    itemSaved = true;
    while (removedImages.value.length) {
      await api.removeImage(item.id, removedImages.value[0].id);
      removedImages.value.shift();
    }
    while (pendingImages.value.length) {
      const path = pendingImages.value[0];
      if (!uploadRequestIds.has(path)) uploadRequestIds.set(path, fieldId());
      const image = await api.uploadImage(item.id, path, uploadRequestIds.get(path));
      savedImages.value.push(image);
      pendingImages.value.shift();
    }
    const eventDate = category.value === "anniversary" ? data.date : reminderDate.value;
    if (addReminder.value && eventDate) {
      const reminder = await api.saveReminder({ item_id: item.id, title: `${title.value.trim()}提醒`, event_date: eventDate, advance_days: Number(reminderDays.value), repeat_rule: reminderRepeat.value, enabled: true }, reminderId.value);
      reminderId.value = reminderId.value || reminder.id;
    } else if (reminderId.value) {
      await api.deleteReminder(reminderId.value);
      reminderId.value = undefined;
    }
    dirty.value = false;
    allowBack = true;
    uni.showToast({ title: "保存成功", icon: "success" });
    setTimeout(() => {
      if (editingExisting.value) uni.navigateBack({ fail: () => uni.redirectTo({ url: `/pages/detail/detail?id=${item.id}` }) });
      else uni.redirectTo({ url: `/pages/detail/detail?id=${item.id}` });
    }, 500);
  } catch (error) {
    saveError.value = itemSaved ? `资料已保存，部分操作未完成：${(error as Error).message}。请重试保存，已成功上传的图片会保留。` : (error as Error).message;
    dirty.value = true;
    uni.showToast({ title: (error as Error).message, icon: "none" });
  } finally {
    saving.value = false;
  }
}

function addField() {
  if (customFields.value.length >= 50) return;
  customFields.value.push({ id: fieldId(), label: "", kind: "text", value: "" });
}
function moveField(index: number, offset: number) {
  const target = index + offset;
  if (target < 0 || target >= customFields.value.length) return;
  [customFields.value[index], customFields.value[target]] = [customFields.value[target], customFields.value[index]];
}
function changeKind(field: CustomField, value: number) {
  if (field.value === "••••••••") return uni.showToast({ title: "请先验证并显示内容，再修改类型", icon: "none" });
  field.kind = (["text", "hidden", "date"] as const)[value];
}
function toggleGroup(key: string) {
  enabledGroups.value = enabledGroups.value.includes(key) ? enabledGroups.value.filter(value => value !== key) : [...enabledGroups.value, key];
}
function fillPassword() {
  try {
    data.password = generatePassword(Number(passwordLength.value), enabledGroups.value.map(key => passwordGroups[key as keyof typeof passwordGroups]));
    dirty.value = true;
    uni.showToast({ title: "新密码已填入，保存后生效", icon: "none" });
  } catch (error) { uni.showToast({ title: (error as Error).message, icon: "none" }); }
}
function toggleReveal() {
  if (revealPasswords.value) { revealPasswords.value = false; return; }
  if (Object.values(data).includes("••••••••") || customFields.value.some(field => field.value === "••••••••")) {
    verificationError.value = ""; showVerification.value = true;
  } else revealPasswords.value = true;
}
async function verify(password: string) {
  const id = copySourceId.value || itemId.value;
  if (!id || verifying.value) return;
  verifying.value = true;
  try {
    const item = await api.reveal(id, password);
    for (const [key, value] of Object.entries(data)) if (value === "••••••••") data[key] = item.data[key] || "";
    for (const field of customFields.value) if (field.value === "••••••••") field.value = item.custom_fields.find(value => value.id === field.id)?.value || "";
    revealPasswords.value = true; showVerification.value = false;
  } catch (error) { verificationError.value = (error as Error).message; }
  finally { verifying.value = false; }
}

function changeCategory(index: number) {
  const next = Object.keys(categories)[index] as Category;
  if (next === category.value) return;
  const apply = () => {
    for (const key of Object.keys(data)) delete data[key];
    category.value = next; revealPasswords.value = false; dirty.value = true;
    expanded.value = false; showGenerator.value = false;
  };
  if (Object.values(data).some(Boolean)) uni.showModal({ title: "切换资料类型", content: "当前类型的已填字段将被清空，自定义字段和附件保留。是否继续？", success: result => { if (result.confirm) apply(); } });
  else apply();
}
</script>

<template>
  <view class="page form-page">
    <view v-if="loadError" class="empty card" role="alert"><text>{{ loadError }}</text><button @click="loadForm">重新加载</button></view>
    <view v-else-if="!formReady" class="empty">正在读取资料…</view>
    <template v-else>
    <view v-if="copySourceId" class="save-error">正在复制新资料。附件、提醒和共享授权不会复制，隐藏内容需要验证后才能保存。</view>
    <picker :range="Object.values(categories).map(value=>value.name)" :value="Object.keys(categories).indexOf(category)" @change="changeCategory(Number($event.detail.value))"><view class="type-selector">资料类型：{{categories[category].name}} ▾</view></picker>
    <view v-if="saveError" class="save-error" role="alert">{{ saveError }}</view>
    <view class="card form-card">
      <view class="field">
        <text class="label">资料名称 <text class="required">*</text></text>
        <input v-model="title" maxlength="100" class="input" aria-label="资料名称" placeholder="请输入便于识别的名称" />
        <text v-if="fieldErrors.title" class="field-error">{{ fieldErrors.title }}</text>
      </view>
      <view v-for="field in displayedFields" :key="field.key" class="field">
        <text class="label">{{ field.label }}</text>
        <textarea v-if="field.type === 'textarea'" v-model="data[field.key]" class="textarea" :placeholder="field.placeholder" />
        <picker v-else-if="field.type === 'date'" mode="date" :value="data[field.key]" @change="data[field.key] = String($event.detail.value)"><view class="input date-input">{{ data[field.key] || field.placeholder }}</view></picker>
        <input v-else v-model="data[field.key]" class="input" :aria-label="field.label" :password="(field.type === 'password' || isSensitive(category, field.key)) && !revealPasswords" :type="field.type === 'number' ? 'number' : 'text'" :placeholder="field.placeholder" />
        <text v-if="fieldErrors[field.key]" class="field-error">{{ fieldErrors[field.key] }}</text>
        <text v-if="isSensitive(category, field.key) && data[field.key] === '••••••••'" class="image-hint">保持不变即可保留原内容，输入新值以替换。</text>
      </view>
      <button v-if="currentFields.length > 5" class="text-button" @click="expanded=!expanded">{{ expanded ? '收起补充信息' : '展开更多字段' }}</button>
      <button v-if="currentFields.some(field => isSensitive(category, field.key)) || customFields.some(field => field.kind === 'hidden')" class="text-button" @click="toggleReveal">{{ revealPasswords ? '隐藏敏感内容' : '显示敏感内容' }}</button>
      <button v-if="category === 'account'" class="text-button" @click="showGenerator=!showGenerator">生成新密码</button>
      <view v-if="showGenerator" class="generator"><text>长度（8～128）</text><input v-model="passwordLength" type="number" class="input" /><view class="generator-groups"><button v-for="(chars,key) in passwordGroups" :key="key" :class="{chosen:enabledGroups.includes(key)}" @click="toggleGroup(key)">{{ {upper:'大写',lower:'小写',digits:'数字',symbols:'符号'}[key] }}</button></view><button @click="fillPassword">重新生成并填入</button></view>
    </view>

    <view class="card custom-card"><view class="section-head"><text class="section-title">自定义字段</text><text class="image-hint">补充模板之外的信息，隐藏内容仅在验证后显示。</text></view><view v-for="(field,index) in customFields" :key="field.id" class="custom-field"><input v-model="field.label" class="input" maxlength="80" aria-label="字段名称" placeholder="字段名称" /><picker :range="['文本','隐藏文本','日期']" :value="['text','hidden','date'].indexOf(field.kind)" @change="changeKind(field, Number($event.detail.value))"><view class="custom-type">{{ {text:'文本',hidden:'隐藏文本',date:'日期'}[field.kind] }} ▾</view></picker><picker v-if="field.kind==='date'" mode="date" :value="field.value" @change="field.value=String($event.detail.value)"><view class="input date-input">{{field.value||'选择日期'}}</view></picker><input v-else v-model="field.value" class="input" aria-label="字段内容" :password="field.kind==='hidden'&&!revealPasswords" placeholder="字段内容" /><view class="custom-actions"><button :disabled="index===0" @click="moveField(index,-1)">上移</button><button :disabled="index===customFields.length-1" @click="moveField(index,1)">下移</button><button class="danger" @click="customFields.splice(index,1)">移除</button></view></view><text v-if="fieldErrors.custom" class="field-error">{{fieldErrors.custom}}</text><button class="text-button" :disabled="customFields.length>=50" @click="addField">＋ 添加字段</button></view>

    <view class="card image-card">
      <view class="section-head">
        <text class="section-title">相关图片</text>
        <text class="image-hint">最多 9 张，每张不超过 10MB</text>
      </view>
      <view class="image-grid">
        <view v-for="image in savedImages" :key="image.id" class="image-wrap">
          <image class="image" :src="fullImageUrl(image.url)" mode="aspectFill" />
          <text class="remove" @click="removeSavedImage(image)">×</text>
        </view>
        <view v-for="(path, index) in pendingImages" :key="path" class="image-wrap">
          <image class="image" :src="path" mode="aspectFill" />
          <text class="remove" @click="pendingImages.splice(index, 1)">×</text>
        </view>
        <view v-if="savedImages.length + pendingImages.length < 9" class="upload" @click="chooseImages">
          <text class="plus">＋</text><text>添加图片</text>
        </view>
      </view>
      <view v-if="category === 'document'" class="ocr-tip">
        <text>{{ recognizing ? "正在识别图片中的证件信息…" : "添加图片后会自动识别，并只填写当前为空的字段。请保存前核对识别结果。" }}</text>
      </view>
    </view>

    <view class="card reminder-card">
      <view class="reminder-switch"><view><text class="section-title">同时设置提醒</text><text class="image-hint">续费、到期或纪念日前通知</text></view><switch :checked="addReminder" color="#2563eb" @change="addReminder = $event.detail.value" /></view>
      <view v-if="addReminder" class="reminder-fields">
        <view v-if="category === 'anniversary'" class="anniversary-reminder-tip">以纪念日日期 {{ data.date || "（请先选择日期）" }} 为首次提醒日期，默认每年重复</view>
        <picker v-else mode="date" :value="reminderDate" @change="reminderDate = String($event.detail.value)"><view class="input date-input">{{ reminderDate || "选择提醒事项日期" }}</view></picker>
        <view class="advance-field"><text>提前</text><input v-model="reminderDays" type="number" class="input" /><text>天提醒</text></view>
        <picker :range="['不重复','每日','每周','每月','每年']" @change="reminderRepeat = ['none','daily','weekly','monthly','yearly'][Number($event.detail.value)]"><view class="input date-input">提醒周期：{{ {none:'不重复',daily:'每日',weekly:'每周',monthly:'每月',yearly:'每年'}[reminderRepeat] }}</view></picker>
      </view>
    </view>
    <button class="primary-button save-button" :loading="saving" :disabled="saving" @click="save">保存资料</button>
    </template>
    <PasswordPrompt v-if="showVerification" :error="verificationError" :busy="verifying" @confirm="verify" @cancel="showVerification=false" />
  </view>
</template>

<style scoped>
.form-page { padding-bottom: 30px; }
.type-selector { margin-bottom: 18px; padding: 14px 16px; border: 1px solid #dfe5ef; border-radius: 10px; background: white; font-size: 14px; color: #3155b5; }
.field-error { display: block; color: #b91c1c; font-size: 13px; margin-top: 8px; }.text-button { color: #3155b5; background: #eef3ff; margin: 12px 0 0; font-size: 14px; }
.custom-card { margin-bottom: 20px; }.custom-field { padding: 16px 0; border-bottom: 1px solid #e2e8f0; display: flex; flex-direction: column; gap: 10px; }.custom-type { color: #53647c; font-size: 13px; }.custom-actions,.generator-groups { display: flex; gap: 8px; }.custom-actions button,.generator-groups button { margin: 0; font-size: 12px; padding: 0 12px; }.danger { color: #b91c1c; }.generator { margin-top: 16px; display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: 10px; background: #f5f7fc; font-size: 13px; }.generator-groups .chosen { background: #dbe7ff; color: #2449a7; }
.save-error { margin-bottom: 12px; padding: 12px; color: #92400e; background: #fffbeb; border-radius: 7px; }
.form-card, .image-card, .reminder-card { margin-bottom: 12px; }
.field { margin-bottom: 15px; }
.field:last-child { margin-bottom: 0; }
.label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 7px; }
.required { color: #dc2626; }
.input { height: 42px; padding: 0 12px; border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 7px; font-size: 14px; }
.date-input { line-height: 42px; color: #475569; }
.textarea { width: 100%; min-height: 90px; padding: 10px 12px; border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 7px; font-size: 14px; }
.section-head { display: flex; flex-direction: column; margin-bottom: 11px; }
.section-title { font-size: 14.5px; font-weight: 650; }
.image-hint { color: #94a3b8; font-size: 11px; margin-top: 3px; }
.image-grid { display: flex; flex-wrap: wrap; gap: 9px; }
.image-wrap, .upload { width: 95px; height: 95px; border-radius: 8px; position: relative; }
.image { width: 100%; height: 100%; border-radius: 8px; }
.remove { position: absolute; right: -5px; top: -5px; width: 21px; height: 21px; line-height: 19px; border-radius: 50%; text-align: center; color: #fff; background: #dc2626; font-size: 17px; }
.upload { border: 1px dashed #94a3b8; color: #64748b; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 11.5px; }
.plus { font-size: 24px; line-height: 1; margin-bottom: 5px; }
.save-button { margin-top: 17px; }
.ocr-tip { margin-top: 11px; padding: 9px 10px; color: #1e40af; background: #eff6ff; border-radius: 6px; font-size: 11.5px; line-height: 1.6; }
.reminder-switch { display: flex; justify-content: space-between; align-items: center; }
.reminder-switch > view { display: flex; flex-direction: column; }
.reminder-fields { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.anniversary-reminder-tip { padding: 9px 10px; border-radius: 6px; background: #fdf2f8; color: #9d174d; font-size: 12px; line-height: 1.5; }
.advance-field { display: flex; align-items: center; gap: 7px; color: #475569; font-size: 12.5px; }
.advance-field .input { width: 75px; text-align: center; }
</style>
