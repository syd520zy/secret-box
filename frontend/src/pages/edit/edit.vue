<script setup lang="ts">
import AppHeader from "../../components/AppHeader.vue";
import AppIcon from "../../components/AppIcon.vue";
import AppNav from "../../components/AppNav.vue";
import { computed, nextTick, reactive, ref, watch, onUnmounted } from "vue";
import { onBackPress, onLoad, onHide } from "@dcloudio/uni-app";
import { api, fullImageUrl, type CustomField, type ImageInfo } from "../../api";
import { categories, fields, documentTypes, type Category } from "../../config";
import { fieldId, generatePassword, isSensitive, passwordGroups, safeWebsite } from "../../utils/credentials";
import { fileSize, isImage } from "../../utils/attachments";
import PasswordPrompt from "../../components/PasswordPrompt.vue";
import {onVaultLock,saveLockedDraft,takeLockedDraft} from '../../utils/session';

const itemId = ref<number>();
const editingExisting = ref(false);
const copySourceId = ref<number>();
const category = ref<Category>("insurance");
const title = ref("");
const data = reactive<Record<string, string>>({});
const savedImages = ref<ImageInfo[]>([]);
const pendingImages = ref<string[]>([]);
const fileStates = reactive<Record<string, { name: string; size: number; image: boolean; progress: number; error: string; uploading: boolean }>>({});
const removedImages = ref<ImageInfo[]>([]);
const saveError = ref("");
const saving = ref(false);
const recognizing = ref(false);
const ocrNotice = ref("");
const ocrConflicts = ref<Array<{key:string;value:string}>>([]);
let recognitionVersion = 0;
const addReminder = ref(false);
const reminderDate = ref("");
const reminderDays = ref(7);
const reminderRepeat = ref("none");
const reminderId = ref<number>();
const linkedReminderCount = ref(0);
let reminderCreationPayload: Record<string, any> | undefined;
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
const showCustomFields = ref(false);
const showGenerator = ref(false);
const passwordLength = ref(20);
const enabledGroups = ref(["upper", "lower", "digits", "symbols"]);
let routeQuery: Record<string, any> = {};
let creationPayload: Parameters<typeof api.create>[0] | undefined;
const uploadRequestIds = new Map<string, string>();
let allowBack = false;
let verificationVersion = 0;
let revealedData: Record<string, string> = {};
let revealedCustom: Record<string, string> = {};
const unregisterLock=onVaultLock(async()=>{
  try{if(dirty.value){const files=[];for(const path of pendingImages.value){const blob=await (await fetch(path)).blob(),bytes=new Uint8Array(await blob.arrayBuffer());let base64='';for(let i=0;i<bytes.length;i+=8192)base64+=String.fromCharCode(...bytes.subarray(i,i+8192));files.push({state:fileStates[path],type:blob.type,base64:btoa(base64),requestId:uploadRequestIds.get(path)});bytes.fill(0);}
    await saveLockedDraft({category:category.value,title:title.value,data:{...data},custom_fields:customFields.value,itemId:itemId.value,copySourceId:copySourceId.value,editingExisting:editingExisting.value,savedIds:savedImages.value.map(i=>i.id),removedIds:removedImages.value.map(i=>i.id),files,addReminder:addReminder.value,reminderDate:reminderDate.value,reminderDays:reminderDays.value,reminderRepeat:reminderRepeat.value,reminderId:reminderId.value,creationPayload,reminderCreationPayload});}}
  finally{title.value='';for(const key of Object.keys(data))delete data[key];customFields.value=[];for(const path of pendingImages.value)if(path.startsWith('blob:'))URL.revokeObjectURL(path);pendingImages.value=[];savedImages.value=[];removedImages.value=[];for(const key of Object.keys(fileStates))delete fileStates[key];creationPayload=undefined;reminderCreationPayload=undefined;revealedData={};revealedCustom={};ocrConflicts.value=[];dirty.value=false;}
});
onUnmounted(unregisterLock);
onHide(hideSensitive);
function hideSensitive() {
  recognitionVersion++;
  verificationVersion++;
  for (const [key, value] of Object.entries(revealedData)) if (data[key] === value) data[key] = "••••••••";
  for (const field of customFields.value) if (field.kind === "hidden" && revealedCustom[field.id] === field.value) field.value = "••••••••";
  revealedData = {}; revealedCustom = {};
  revealPasswords.value = false; showVerification.value = false; verifying.value = false; showGenerator.value = false;
}
const currentFields = computed(() => fields[category.value]);
const displayedFields = computed(() => expanded.value ? currentFields.value : currentFields.value.filter((field, index) => index < (category.value==='account'?4:5) || field.type === "password" || data[field.key]));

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
    linkedReminderCount.value = query.copy ? 0 : (await api.reminders()).filter(entry => entry.item_id === item.id).length;
    addReminder.value = false;
  }
  uni.setNavigationBarTitle({ title: itemId.value ? "编辑资料" : `新增${categories[category.value].name}` });
  const draft=await takeLockedDraft();
  if(draft){category.value=draft.category;title.value=draft.title;for(const key of Object.keys(data))delete data[key];Object.assign(data,draft.data);customFields.value=draft.custom_fields;itemId.value=draft.itemId;copySourceId.value=draft.copySourceId;editingExisting.value=draft.editingExisting;creationPayload=draft.creationPayload;reminderCreationPayload=draft.reminderCreationPayload;removedImages.value=savedImages.value.filter(i=>draft.removedIds.includes(i.id));savedImages.value=savedImages.value.filter(i=>draft.savedIds.includes(i.id));addReminder.value=draft.addReminder;reminderDate.value=draft.reminderDate;reminderDays.value=draft.reminderDays;reminderRepeat.value=draft.reminderRepeat;reminderId.value=draft.reminderId;
   for(const file of draft.files){const bytes=Uint8Array.from(atob(file.base64),(c:string)=>c.charCodeAt(0)),path=URL.createObjectURL(new Blob([bytes],{type:file.type}));pendingImages.value.push(path);fileStates[path]={...file.state,uploading:false};if(file.requestId)uploadRequestIds.set(path,file.requestId);}dirty.value=true;}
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

function chooseAttachments() {
  const count = 9 - savedImages.value.length - pendingImages.value.length;
  if (count <= 0) return;
  // #ifdef H5
  uni.chooseFile({ count, type: "all", extension: ["jpg", "jpeg", "png", "webp", "pdf", "txt"], success: result => acceptFiles(result as any, false) });
  return;
  // #endif
  // #ifndef H5
  uni.chooseImage({ count, success: result => acceptFiles(result as any, true) });
  // #endif
}

async function acceptFiles(result: { tempFilePaths: string[]; tempFiles: any[] }, imagesOnly: boolean) {
  const accepted: string[] = [];
  for (let index = 0; index < result.tempFilePaths.length; index++) {
    if (savedImages.value.length + pendingImages.value.length >= 9) break;
    const path = result.tempFilePaths[index];
    const file = result.tempFiles?.[index] || {};
    const name = file.name || `图片 ${savedImages.value.length + pendingImages.value.length + 1}`;
    if (file.size > 10 * 1024 * 1024) { uni.showToast({ title: `${name} 超过 10MB`, icon: "none" }); continue; }
    if (!imagesOnly && !/\.(png|jpe?g|webp|pdf|txt)$/i.test(name)) { uni.showToast({ title: "仅支持图片、PDF 和 TXT", icon: "none" }); continue; }
    fileStates[path] = { name, size: file.size || 0, image: imagesOnly || /\.(png|jpe?g|webp)$/i.test(name), progress: 0, error: "", uploading: false };
    pendingImages.value.push(path); accepted.push(path);
  }
  if (['document','card','insurance','contract'].includes(category.value)) {
    const version=recognitionVersion;
    for (const path of accepted) {
      if(version!==recognitionVersion)break;
      if(fileStates[path].image || /\.pdf$/i.test(fileStates[path].name))await recognizeImage(path);
    }
  }
}

async function uploadPendingFile(path: string) {
  const state = fileStates[path] ||= { name: path, size: 0, image: false, progress: 0, error: "", uploading: false };
  state.uploading = true; state.error = ""; state.progress = 0;
  try {
    if (!uploadRequestIds.has(path)) uploadRequestIds.set(path, fieldId());
    const image = await api.uploadImage(itemId.value!, path, uploadRequestIds.get(path), progress => state.progress = progress,state.name);
    savedImages.value.push(image);
    pendingImages.value = pendingImages.value.filter(value => value !== path);
    delete fileStates[path];
  } catch (error) { state.error = (error as Error).message; throw error; }
  finally { state.uploading = false; }
}

async function retryFile(path: string) {
  if (!itemId.value || saving.value) return;
  saving.value = true;
  try { await uploadPendingFile(path); uni.showToast({ title: "附件已上传，请保存完成其他修改", icon: "none" }); }
  catch (error) { uni.showToast({ title: (error as Error).message, icon: "none" }); }
  finally { saving.value = false; }
}

async function recognizeImage(filePath: string) {
  const version = recognitionVersion;
  const kind = category.value;
  recognizing.value = true;
  uni.showLoading({ title: "正在识别证件" });
  try {
    const pdf = fileStates[filePath] && !fileStates[filePath].image;
    const result = pdf ? await api.analyzePath(filePath,kind).then(value => {
      if(value.records.length!==1) throw new Error('文件中包含多条资料，请使用“粘贴与文件录入”逐条确认');
      return {fields:value.records[0].data,warnings:value.warnings};
    }) : await api.recognizeDocument(filePath,kind);
    if(version!==recognitionVersion || kind!==category.value)return;
    ocrNotice.value = '已提取空白字段，请保存前核对。'+((result as any).warnings||[]).join('；');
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
      } else if(data[key]!==value && !ocrConflicts.value.some(entry=>entry.key===key&&entry.value===value)) {
        ocrConflicts.value.push({key,value});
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
  if (saving.value || recognizing.value) return;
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
      const { request_id, ...original } = creationPayload;
      if (item.replayed || JSON.stringify(original) !== JSON.stringify(payload)) item = await api.update(item.id, payload);
    }
    itemId.value = item.id;
    itemSaved = true;

    while (removedImages.value.length) {
      await api.removeImage(item.id, removedImages.value[0].id);
      removedImages.value.shift();
    }
    while (pendingImages.value.length) await uploadPendingFile(pendingImages.value[0]);

    const eventDate = category.value === "anniversary" ? data.date : reminderDate.value;
    if (addReminder.value && eventDate) {
      const reminderPayload = { item_id: item.id, title: `${title.value.trim().slice(0,98)}提醒`, event_date: eventDate, advance_days: Number(reminderDays.value), repeat_rule: reminderRepeat.value, enabled: true };
      if (reminderId.value) await api.saveReminder(reminderPayload, reminderId.value);
      else {
        reminderCreationPayload ||= { ...reminderPayload, request_id: fieldId() };
        const reminder = await api.saveReminder(reminderCreationPayload);
        if (!reminder.id) throw new Error("未收到提醒保存结果，请重试");
        reminderId.value = reminder.id;
        const { request_id, ...original } = reminderCreationPayload;
        if (reminder.replayed || JSON.stringify(original) !== JSON.stringify(reminderPayload)) await api.saveReminder(reminderPayload, reminder.id);
      }
    } else if (reminderId.value) {
      await api.deleteReminder(reminderId.value);
      reminderId.value = undefined;
    }
    dirty.value = false;
    allowBack = true;
    uni.showToast({ title: "保存成功", icon: "success" });
    setTimeout(() => {
      if (editingExisting.value && getCurrentPages().length > 1) uni.navigateBack({ fail: () => uni.redirectTo({ url: `/pages/detail/detail?id=${item.id}` }) });
      else uni.redirectTo({ url: `/pages/detail/detail?id=${item.id}` });
    }, 500);
  } catch (error) {
    saveError.value = itemSaved ? `资料已保存，部分操作未完成：${(error as Error).message}。请重试保存，已成功上传的附件会保留。` : (error as Error).message;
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
  if (revealPasswords.value) { hideSensitive(); return; }
  if (Object.values(data).includes("••••••••") || customFields.value.some(field => field.value === "••••••••")) {
    verificationError.value = ""; showVerification.value = true;
  } else revealPasswords.value = true;
}
async function verify(password: string) {
  const id = copySourceId.value || itemId.value;
  if (!id || verifying.value) return;
  verifying.value = true;
  const version = verificationVersion;
  try {
    const item = await api.reveal(id, password);
    if (version !== verificationVersion) return;
    for (const [key, value] of Object.entries(data)) if (value === "••••••••") { data[key] = item.data[key] || ""; revealedData[key] = data[key]; }
    for (const field of customFields.value) if (field.value === "••••••••") { field.value = item.custom_fields.find(value => value.id === field.id)?.value || ""; revealedCustom[field.id] = field.value; }
    revealPasswords.value = true; showVerification.value = false;
  } catch (error) { if (version === verificationVersion) verificationError.value = (error as Error).message; }
  finally { if (version === verificationVersion) verifying.value = false; }
}

function changeCategory(index: number) {
  if(recognizing.value)return uni.showToast({title:'识别中，请稍后切换类型',icon:'none'});
  recognitionVersion++; ocrConflicts.value=[]; ocrNotice.value='';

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
    <AppHeader :title="editingExisting?'编辑资料':'新增资料'"><button :disabled="saving||recognizing||!formReady" @click="save">保存</button></AppHeader>
    <view v-if="loadError" class="empty card" role="alert"><text>{{ loadError }}</text><button @click="loadForm">重新加载</button></view>
    <view v-else-if="!formReady" class="empty">正在读取资料…</view>
    <template v-else>
    <view v-if="!editingExisting" class="app-segments intake-segments"><button class="chosen"><AppIcon name="edit" :size="16"/> 手动填写</button><button @click="uni.navigateTo({url:'/pages/intake/intake?category='+category})"><AppIcon name="scan" :size="16"/> 从文件识别</button></view>
    <view v-if="copySourceId" class="save-error">正在复制新资料。附件、提醒和共享授权不会复制，隐藏内容需要验证后才能保存。</view>
    <picker aria-label="资料类型" :range="Object.values(categories).map(value=>value.name)" :value="Object.keys(categories).indexOf(category)" @change="changeCategory(Number($event.detail.value))"><view class="type-selector">资料类型：{{categories[category].name}} ▾</view></picker>
    <view v-if="saveError" class="save-error" role="alert">{{ saveError }}</view>
    <view class="card form-card">
      <view class="field">
        <text class="label">资料名称 <text class="required">*</text></text>
        <input v-model="title" maxlength="100" class="input" aria-label="资料名称" placeholder="请输入便于识别的名称" />
        <text v-if="fieldErrors.title" class="field-error">{{ fieldErrors.title }}</text>
      </view>
      <view v-for="field in displayedFields" :key="field.key" class="field">
        <text class="label">{{ field.label }}</text>
        <picker aria-label="证件类型" v-if="category==='document'&&field.key==='document_type'" :range="documentTypes" @change="data.document_type=documentTypes[Number($event.detail.value)]"><view class="input">{{data.document_type||'选择证件类型'}}</view></picker>
        <textarea v-else-if="field.type === 'textarea'" v-model="data[field.key]" :aria-label="field.label" class="textarea" :maxlength="50000" :placeholder="field.placeholder" />
        <picker v-else-if="field.type === 'date'" mode="date" fields="day" :aria-label="field.label" :value="data[field.key]" @change="data[field.key] = String($event.detail.value)"><view class="input date-input">{{ data[field.key] || field.placeholder }}</view></picker>
        <input v-else v-model="data[field.key]" class="input" :aria-label="field.label" :password="(field.type === 'password' || isSensitive(category, field.key)) && !revealPasswords" :type="field.type === 'number' ? 'number' : 'text'" :placeholder="field.placeholder" />
        <text v-if="fieldErrors[field.key]" class="field-error">{{ fieldErrors[field.key] }}</text>
        <text v-if="isSensitive(category, field.key) && data[field.key] === '••••••••'" class="image-hint">保持不变即可保留原内容，输入新值以替换。</text>
      </view>
      <button v-if="currentFields.length > 5" class="text-button" @click="expanded=!expanded">{{ expanded ? '收起补充信息' : '展开更多字段' }}</button>
      <button v-if="currentFields.some(field => isSensitive(category, field.key)) || customFields.some(field => field.kind === 'hidden')" class="text-button" @click="toggleReveal">{{ revealPasswords ? '隐藏敏感内容' : '显示敏感内容' }}</button>
      <button v-if="category === 'account'" class="text-button" @click="showGenerator=!showGenerator">生成新密码</button>
      <view v-if="showGenerator" class="generator"><text>长度（8～128）</text><input v-model="passwordLength" type="number" class="input" /><view class="generator-groups"><button v-for="(chars,key) in passwordGroups" :key="key" :class="{chosen:enabledGroups.includes(key)}" @click="toggleGroup(key)">{{ {upper:'大写',lower:'小写',digits:'数字',symbols:'符号'}[key] }}</button></view><button @click="fillPassword">重新生成并填入</button></view>
    </view>

    <button v-if="!customFields.length&&!showCustomFields" class="text-button custom-toggle" @click="showCustomFields=true">添加自定义字段</button>
    <view v-if="showCustomFields||customFields.length" class="card custom-card"><view class="section-head"><text class="section-title">自定义字段</text><text class="image-hint">补充模板之外的信息，隐藏内容仅在验证后显示。</text></view><view v-for="(field,index) in customFields" :key="field.id" class="custom-field"><input v-model="field.label" class="input" maxlength="80" aria-label="字段名称" placeholder="字段名称" /><picker aria-label="自定义字段类型" :range="['文本','隐藏文本','日期']" :value="['text','hidden','date'].indexOf(field.kind)" @change="changeKind(field, Number($event.detail.value))"><view class="custom-type">{{ {text:'文本',hidden:'隐藏文本',date:'日期'}[field.kind] }} ▾</view></picker><picker v-if="field.kind==='date'" mode="date" fields="day" :value="field.value" @change="field.value=String($event.detail.value)"><view class="input date-input">{{field.value||'选择日期'}}</view></picker><input v-else v-model="field.value" maxlength="10000" class="input" aria-label="字段内容" :password="field.kind==='hidden'&&!revealPasswords" placeholder="字段内容" /><view class="custom-actions"><button :disabled="index===0" @click="moveField(index,-1)">上移</button><button :disabled="index===customFields.length-1" @click="moveField(index,1)">下移</button><button class="danger" @click="customFields.splice(index,1)">移除</button></view></view><text v-if="fieldErrors.custom" class="field-error">{{fieldErrors.custom}}</text><button class="text-button" :disabled="customFields.length>=50" @click="addField">＋ 添加字段</button></view>

    <view class="card image-card">
      <view class="section-head"><text class="section-title">附件</text><text class="image-hint">图片、PDF、UTF-8 TXT，最多 9 个，每个不超过 10MB</text></view>
      <view v-for="image in savedImages" :key="image.id" class="attachment-row"><image v-if="isImage(image)" class="attachment-thumb" :src="fullImageUrl(image.url)" mode="aspectFill" /><text v-else class="file-icon">{{image.content_type==='application/pdf'?'PDF':'TXT'}}</text><view class="attachment-info"><text>{{image.file_name}}</text><text class="image-hint">{{fileSize(image.size)}} · 已保存</text></view><button :disabled="saving" class="file-action danger" @click="removeSavedImage(image)">移除</button></view>
      <view v-for="path in pendingImages" :key="path" class="attachment-row"><image v-if="fileStates[path]?.image" class="attachment-thumb" :src="path" mode="aspectFill" /><text v-else class="file-icon">文件</text><view class="attachment-info"><text>{{fileStates[path]?.name||path}}</text><text class="image-hint">{{fileSize(fileStates[path]?.size)}} · {{fileStates[path]?.uploading?`上传中 ${fileStates[path].progress}%`:fileStates[path]?.error?'上传失败':'待上传'}}</text><text v-if="fileStates[path]?.error" class="field-error">{{fileStates[path].error}}</text></view><button v-if="fileStates[path]?.error" :disabled="saving" class="file-action" @click="retryFile(path)">重试</button><button :disabled="saving" class="file-action danger" @click="pendingImages=pendingImages.filter(value=>value!==path);delete fileStates[path]">移除</button></view>
      <button v-if="savedImages.length+pendingImages.length<9" :disabled="saving||recognizing" class="text-button" @click="chooseAttachments">＋ 添加附件</button>
      <view v-if="['document','card','insurance','contract'].includes(category)" class="ocr-tip">{{recognizing?'正在识别附件中的信息…':'图片和 PDF 会尝试识别，只回填空白字段。多张图片依次处理，冲突内容可在下方选择。'}}</view>
    </view>

    <view v-if="ocrNotice||ocrConflicts.length" class="card"><text role="status">{{ocrNotice}}</text><view v-for="(entry,index) in ocrConflicts" :key="entry.key+index" class="field"><text class="label">{{currentFields.find(field=>field.key===entry.key)?.label||entry.key}} 存在不同结果</text><text>{{isSensitive(category,entry.key)?'敏感内容已隐藏':entry.value}}</text><button class="text-button" @click="data[entry.key]=entry.value;ocrConflicts.splice(index,1)">采用此次结果</button><button class="text-button" @click="ocrConflicts.splice(index,1)">保留已有内容</button></view></view>
    <view v-if="editingExisting" class="card"><text class="section-title">关联提醒 · {{linkedReminderCount}}</text><text class="image-hint">每条提醒独立维护，修改资料不会改动已有提醒。</text><button class="text-button" @click="uni.navigateTo({url:`/pages/reminders/reminders?item_id=${itemId}`})">管理这份资料的提醒</button></view>
    <view v-else class="card reminder-card">
      <view class="reminder-switch"><view><text class="section-title">同时设置提醒</text><text class="image-hint">续费、到期或纪念日前通知</text></view><switch :checked="addReminder" color="#426b50" @change="addReminder = $event.detail.value" /></view>
      <view v-if="addReminder" class="reminder-fields">
        <view v-if="category === 'anniversary'" class="anniversary-reminder-tip">以纪念日日期 {{ data.date || "（请先选择日期）" }} 为首次提醒日期，默认每年重复</view>
        <picker v-else mode="date" fields="day" :value="reminderDate" @change="reminderDate = String($event.detail.value)"><view class="input date-input">{{ reminderDate || "选择提醒事项日期" }}</view></picker>
        <view class="advance-field"><text>提前</text><input v-model="reminderDays" type="number" class="input" /><text>天提醒</text></view>
        <picker :range="['不重复','每日','每周','每月','每年']" @change="reminderRepeat = ['none','daily','weekly','monthly','yearly'][Number($event.detail.value)]"><view class="input date-input">提醒周期：{{ {none:'不重复',daily:'每日',weekly:'每周',monthly:'每月',yearly:'每年'}[reminderRepeat] }}</view></picker>
      </view>
    </view>
    <view class="privacy-note"><AppIcon name="lock" :size="17"/><text>{{category==='account'?'私密 · 账号密码不支持日常共享':'私密 · 仅自己可见，保存后可单独授权'}}</text></view>
    <button class="primary-button save-button" :loading="saving" :disabled="saving||recognizing" @click="save">保存到安心匣</button>
    </template>
    <PasswordPrompt v-if="showVerification" :error="verificationError" :busy="verifying" @confirm="verify" @cancel="showVerification=false" />
    <AppNav active="home" :confirm-leave="dirty"/>
  </view>
</template>

<style scoped>
.form-page { padding-bottom: 30px; }
.type-selector { margin-bottom: 18px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); font-size: 14px; color: var(--accent); overflow-wrap: anywhere; }
.field-error { display: block; color: #b91c1c; font-size: 13px; margin-top: 8px; }.text-button { color: var(--accent); background: var(--accent-soft); margin: 12px 0 0; font-size: 14px; }
.custom-card { margin-bottom: 20px; }.custom-field { padding: 16px 0; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; }.custom-type { color: var(--muted); font-size: 13px; }.custom-actions,.generator-groups { display: flex; gap: 8px; }.custom-actions button,.generator-groups button { margin: 0; font-size: 12px; padding: 0 12px; }.danger { color: #b91c1c; }.generator { margin-top: 16px; display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: 14px; background: var(--background); font-size: 13px; }.generator-groups .chosen { background: var(--accent-soft); color: var(--accent); }
.save-error { margin-bottom: 12px; padding: 12px; color: #92400e; background: #fffbeb; border-radius: 7px; }
.form-card, .image-card, .reminder-card { margin-bottom: 12px; }
.field { margin-bottom: 15px; }
.field:last-child { margin-bottom: 0; }
.label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 7px; }
.required { color: #dc2626; }
.input { height: 42px; padding: 0 12px; border: 1px solid var(--border); background: var(--background); border-radius: 7px; font-size: 14px; }
.date-input { line-height: 42px; color: var(--muted); }
.textarea { width: 100%; min-height: 90px; padding: 10px 12px; border: 1px solid var(--border); background: var(--background); border-radius: 7px; font-size: 14px; }
.section-head { display: flex; flex-direction: column; margin-bottom: 11px; }
.section-title { font-size: 14.5px; font-weight: 650; }
.image-hint { color: var(--muted); font-size: 11px; margin-top: 3px; }
.attachment-row { display: flex; align-items: center; gap: 12px; padding: 14px 0; border-bottom: 1px solid var(--border); }.attachment-thumb,.file-icon { width: 44px; height: 48px; border-radius: 7px; flex-shrink: 0; }.file-icon { background: var(--accent-soft); color: var(--accent); font-size: 12px; display: flex; justify-content: center; align-items: center; }.attachment-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; font-size: 13px; overflow-wrap: anywhere; }.file-action { margin: 0; padding: 0 7px; font-size: 12px; line-height: 32px; color: var(--accent); }.file-action.danger { color: #b91c1c; }
.save-button { margin-top: 17px; }
.ocr-tip { margin-top: 11px; padding: 9px 10px; color: #1e40af; background: var(--accent-soft); border-radius: 6px; font-size: 11.5px; line-height: 1.6; }
.reminder-switch { display: flex; justify-content: space-between; align-items: center; }
.reminder-switch > view { display: flex; flex-direction: column; }
.reminder-fields { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.anniversary-reminder-tip { padding: 9px 10px; border-radius: 6px; background: #fdf2f8; color: #9d174d; font-size: 12px; line-height: 1.5; }
.advance-field { display: flex; align-items: center; gap: 7px; color: var(--muted); font-size: 12.5px; }
.advance-field .input { width: 75px; text-align: center; }
</style>
