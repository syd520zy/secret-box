<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { onBackPress, onLoad } from "@dcloudio/uni-app";
import { api, fullImageUrl, type ImageInfo } from "../../api";
import { categories, fields, type Category } from "../../config";

const itemId = ref<number>();
const category = ref<Category>("insurance");
const title = ref("");
const data = reactive<Record<string, string>>({});
const savedImages = ref<ImageInfo[]>([]);
const pendingImages = ref<string[]>([]);
const saving = ref(false);
const recognizing = ref(false);
const addReminder = ref(false);
const reminderDate = ref("");
const reminderDays = ref(7);
const reminderRepeat = ref("none");
const reminderId = ref<number>();
const formReady = ref(false);
const dirty = ref(false);
let allowBack = false;
const currentFields = computed(() => fields[category.value]);

onLoad(async (query) => {
  if (query?.category && query.category in categories) category.value = query.category as Category;
  if (category.value === "anniversary") {
    addReminder.value = true;
    reminderDays.value = 7;
    reminderRepeat.value = "yearly";
  }
  if (query?.id) {
    itemId.value = Number(query.id);
    const item = await api.get(itemId.value);
    category.value = item.category;
    title.value = item.title;
    Object.assign(data, item.data);
    savedImages.value = item.images;
    const linkedReminder = (await api.reminders()).find((entry) => entry.item_id === item.id && !entry.completed_at);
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
  formReady.value = true;
});

watch(() => data.date, (value) => {
  if (category.value === "anniversary") reminderDate.value = value || "";
});

watch([title, data, pendingImages, addReminder, reminderDate, reminderDays, reminderRepeat], () => {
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
  await api.removeImage(itemId.value, image.id);
  savedImages.value = savedImages.value.filter((entry) => entry.id !== image.id);
}

async function save() {
  if (!title.value.trim()) {
    uni.showToast({ title: "请填写资料名称", icon: "none" });
    return;
  }
  if (addReminder.value && !(category.value === "anniversary" ? data.date : reminderDate.value)) {
    uni.showToast({ title: "请先选择提醒事项日期", icon: "none" });
    return;
  }
  saving.value = true;
  try {
    const payload = { category: category.value, title: title.value.trim(), data: { ...data }, security_level: ["account", "document"].includes(category.value) ? 3 : 2 };
    const item = itemId.value ? await api.update(itemId.value, payload) : await api.create(payload);
    for (const filePath of pendingImages.value) await api.uploadImage(item.id, filePath);
    const eventDate = category.value === "anniversary" ? data.date : reminderDate.value;
    if (addReminder.value && eventDate) {
      await api.saveReminder({ item_id: item.id, title: `${title.value.trim()}提醒`, event_date: eventDate, advance_days: Number(reminderDays.value), repeat_rule: reminderRepeat.value, enabled: true }, reminderId.value);
    } else if (reminderId.value) {
      await api.deleteReminder(reminderId.value);
    }
    dirty.value = false;
    uni.showToast({ title: "保存成功", icon: "success" });
    setTimeout(() => uni.navigateBack(), 500);
  } catch (error) {
    uni.showToast({ title: (error as Error).message, icon: "none" });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <view class="page form-page">
    <view class="card form-card">
      <view class="field">
        <text class="label">资料名称 <text class="required">*</text></text>
        <input v-model="title" class="input" placeholder="请输入便于识别的名称" />
      </view>
      <view v-for="field in currentFields" :key="field.key" class="field">
        <text class="label">{{ field.label }}</text>
        <textarea v-if="field.type === 'textarea'" v-model="data[field.key]" class="textarea" :placeholder="field.placeholder" />
        <picker v-else-if="field.type === 'date'" mode="date" :value="data[field.key]" @change="data[field.key] = String($event.detail.value)"><view class="input date-input">{{ data[field.key] || field.placeholder }}</view></picker>
        <input v-else v-model="data[field.key]" class="input" :password="field.type === 'password'" :type="field.type === 'number' ? 'number' : 'text'" :placeholder="field.placeholder" />
      </view>
    </view>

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
  </view>
</template>

<style scoped>
.form-page { padding-bottom: 60rpx; }
.form-card, .image-card, .reminder-card { margin-bottom: 24rpx; }
.field { margin-bottom: 30rpx; }
.field:last-child { margin-bottom: 0; }
.label { display: block; font-size: 26rpx; font-weight: 600; margin-bottom: 14rpx; }
.required { color: #dc2626; }
.input { height: 84rpx; padding: 0 24rpx; border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 14rpx; font-size: 28rpx; }
.date-input { line-height: 84rpx; color: #475569; }
.textarea { width: 100%; min-height: 180rpx; padding: 20rpx 24rpx; border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 14rpx; font-size: 28rpx; }
.section-head { display: flex; flex-direction: column; margin-bottom: 22rpx; }
.section-title { font-size: 29rpx; font-weight: 650; }
.image-hint { color: #94a3b8; font-size: 22rpx; margin-top: 6rpx; }
.image-grid { display: flex; flex-wrap: wrap; gap: 18rpx; }
.image-wrap, .upload { width: 190rpx; height: 190rpx; border-radius: 16rpx; position: relative; }
.image { width: 100%; height: 100%; border-radius: 16rpx; }
.remove { position: absolute; right: -10rpx; top: -10rpx; width: 42rpx; height: 42rpx; line-height: 38rpx; border-radius: 50%; text-align: center; color: #fff; background: #dc2626; font-size: 34rpx; }
.upload { border: 1px dashed #94a3b8; color: #64748b; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 23rpx; }
.plus { font-size: 48rpx; line-height: 1; margin-bottom: 10rpx; }
.save-button { margin-top: 34rpx; }
.ocr-tip { margin-top: 22rpx; padding: 18rpx 20rpx; color: #1e40af; background: #eff6ff; border-radius: 12rpx; font-size: 23rpx; line-height: 1.6; }
.reminder-switch { display: flex; justify-content: space-between; align-items: center; }
.reminder-switch > view { display: flex; flex-direction: column; }
.reminder-fields { display: flex; flex-direction: column; gap: 16rpx; margin-top: 24rpx; }
.anniversary-reminder-tip { padding: 18rpx 20rpx; border-radius: 12rpx; background: #fdf2f8; color: #9d174d; font-size: 24rpx; line-height: 1.5; }
.advance-field { display: flex; align-items: center; gap: 14rpx; color: #475569; font-size: 25rpx; }
.advance-field .input { width: 150rpx; text-align: center; }
</style>
