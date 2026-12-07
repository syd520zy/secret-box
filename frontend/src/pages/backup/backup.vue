<script setup lang="ts">
import { ref } from 'vue';
import { onHide, onBackPress } from '@dcloudio/uni-app';
import { api, type BackupPreview, type BackupResult } from '../../api';
import { categories } from '../../config';
import { fileSize } from '../../utils/attachments';
const password=ref(''),passphrase=ref(''),confirmation=ref(''),importPassphrase=ref('');
const busy=ref(false),action=ref(''),error=ref(''),message=ref(''),progress=ref(0),mode=ref<'skip'|'copy'>('skip');
const file=ref<{path:string;name:string;size:number}>(),preview=ref<BackupPreview>(),result=ref<BackupResult>();
onHide(()=>{password.value='';passphrase.value='';confirmation.value='';importPassphrase.value='';});
onBackPress(()=>busy.value);
async function exportFile(){
  if(busy.value)return;error.value='';message.value='';
  if(!password.value){error.value='请输入当前账户密码';return;}
  if(passphrase.value.length<12||passphrase.value.length>128){error.value='备份口令需为 12～128 位';return;}
  if(passphrase.value!==confirmation.value){error.value='两次输入的备份口令不一致';return;}
  busy.value=true;action.value='正在生成加密备份…';
  try{
    const bytes=await api.exportBackup(password.value,passphrase.value);
    // #ifdef H5
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    const link=document.createElement('a');link.href=url;link.download=`anxinxia-${new Date().toISOString().slice(0,10)}.axb`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    // #endif
    password.value='';passphrase.value='';confirmation.value='';message.value='已发起备份下载，请确认浏览器已保存文件，并单独保管备份口令。';
  }catch(cause){error.value=(cause as Error).message;}finally{busy.value=false;action.value='';}
}
function chooseFile(){
  if(busy.value)return;
  uni.chooseFile({count:1,type:'all',extension:['axb','json'],success:selected=>{
    const entry=(selected.tempFiles as any[])[0];
    if(!entry||!selected.tempFilePaths[0])return;
    if(entry.size>512*1024*1024||entry.size===0){error.value='请选择非空、最多 512MB 的备份文件';return;}
    file.value={path:selected.tempFilePaths[0],name:entry.name||'备份文件',size:entry.size};preview.value=undefined;result.value=undefined;error.value='';message.value='';mode.value='skip';
  }});
}
async function inspect(){
  if(busy.value||!file.value)return;busy.value=true;action.value='正在校验备份和附件…';error.value='';progress.value=0;preview.value=undefined;
  try{preview.value=await api.previewBackup(file.value.path,importPassphrase.value,value=>progress.value=value);importPassphrase.value='';}
  catch(cause){error.value=(cause as Error).message;}finally{busy.value=false;action.value='';}
}
function confirmImport(){
  if(!preview.value||busy.value)return;
  uni.showModal({title:'确认导入备份',content:mode.value==='copy'?`将把 ${preview.value.counts.items} 条资料全部作为新资料导入，可能产生副本。`:`导入新资料，跳过已存在的 ${preview.value.duplicates} 条来源相同的资料；现有资料不会被覆盖。`,confirmText:'开始导入',success:response=>{if(response.confirm)executeImport();}});
}
async function executeImport(){
  if(!preview.value||busy.value)return;busy.value=true;action.value='正在恢复资料与附件…';error.value='';
  try{result.value=await api.importBackup(preview.value.token,mode.value);preview.value=undefined;file.value=undefined;}
  catch(cause){error.value=(cause as Error).message;}finally{busy.value=false;action.value='';}
}
</script>

<template>
  <view class="page backup-page"><text class="heading">备份与恢复</text><text class="description">将你拥有的资料和真实附件保存为加密文件，在新的安心匣中恢复。</text>
    <view v-if="error" role="alert" class="notice error">{{error}}</view><view v-if="message" role="status" class="notice">{{message}}</view><view v-if="busy" role="status" aria-live="polite" class="notice">{{action}}<text v-if="action.includes('校验')"> · 设备校验 {{progress}}%</text></view>
    <view class="card"><text class="section-title">导出加密备份</text><text class="help">包含资料、隐藏字段、文件夹、收藏、提醒、图片/PDF/TXT 和归档/回收站状态。共享给你的资料、账户登录信息和共享授权不包含在内。</text>
      <view class="field"><text>当前账户密码</text><input v-model="password" password maxlength="128" :disabled="busy" aria-label="导出时验证账户密码" /></view>
      <view class="field"><text>设置备份口令</text><input v-model="passphrase" password maxlength="128" :disabled="busy" placeholder="12～128 位，请单独保管" aria-label="设置备份口令" /></view>
      <view class="field"><text>确认备份口令</text><input v-model="confirmation" password maxlength="128" :disabled="busy" aria-label="确认备份口令" @confirm="exportFile" /></view>
      <button class="primary-button" :loading="busy&&action.includes('生成')" :disabled="busy" @click="exportFile">生成并下载加密备份</button>
    </view>
    <view class="card"><text class="section-title">从文件恢复</text><text class="help">选择 .axb 备份后输入备份口令。旧版 .json 可作为资料迁移源，不需要口令，也无法恢复缺失的附件。</text><button class="choose-file" :disabled="busy" @click="chooseFile">选择备份文件</button><text v-if="file" class="file-name">{{file.name}} · {{fileSize(file.size)}}</text>
      <view class="field"><text>备份口令</text><input v-model="importPassphrase" password maxlength="128" :disabled="busy" aria-label="导入备份口令" placeholder="旧版 JSON 可留空" @confirm="inspect" /></view><button :disabled="busy||!file" class="secondary-button" @click="inspect">校验并预览，不立即导入</button>
      <view v-if="preview" class="preview"><text class="section-title">导入预览</text><view class="counts"><text>资料 {{preview.counts.items}}</text><text>附件 {{preview.counts.attachments}}</text><text>文件夹 {{preview.counts.folders}}</text><text>提醒 {{preview.counts.reminders}}</text></view><text v-for="warning in preview.warnings" :key="warning" class="help">{{warning}}</text><text class="help">预览仅保留在当前设备 30 分钟，锁定后需重新选择文件，最多显示前 50 条资料。</text>
        <view class="modes"><button :class="{selected:mode==='skip'}" :disabled="busy" @click="mode='skip'">跳过重复 {{preview.duplicates}} 条</button><button :class="{selected:mode==='copy'}" :disabled="busy" @click="mode='copy'">全部作为新资料</button></view>
        <view v-for="(item,index) in preview.items" :key="index" class="preview-row"><text>{{item.title}}</text><text class="help">{{categories[item.category].name}} · {{item.attachments}} 个附件 · {{item.duplicate?'来源已存在':item.state==='trash'?'回收站':item.state==='archived'?'已归档':'新资料'}}</text></view>
        <button class="primary-button" :disabled="busy" @click="confirmImport">确认导入</button>
      </view>
      <view v-if="result" role="status" class="notice">已导入 {{result.imported}} 条资料，跳过 {{result.skipped}} 条重复资料，恢复 {{result.reminders}} 条提醒。<button @click="uni.reLaunch({url:'/pages/home/home'})">查看资料库</button></view>
    </view><text class="help footnote">备份口令无法找回。单个备份最多 512MB、10,000 条资料和 3,000 个附件；每个附件最多 10MB。较大的数据集请使用数据目录备份。导入不按名称覆盖现有资料。</text>
  </view>
</template>

<style scoped>
.backup-page{max-width:760px;margin:auto}.heading{display:block;font-size:25px;font-weight:700}.description{display:block;margin:12px 0 24px;color:var(--muted);font-size:13px;line-height:1.8}.section-title{display:block;font-size:18px;font-weight:650;margin-bottom:12px}.help{display:block;font-size:12px;color:var(--muted);line-height:1.8;overflow-wrap:anywhere}.field{font-size:13px;margin:18px 0}.field input{margin-top:8px;border:1px solid var(--border);border-radius: 14px;height:44px;padding:0 12px;font-size:14px}.notice{background:var(--accent-soft);border-radius: 14px;padding:14px;font-size:13px;color:var(--accent);line-height:1.8;margin:16px 0;overflow-wrap:anywhere}.notice.error{color:#b91c1c;background:#fef2f2}.choose-file{margin:18px 0 12px;font-size:13px;color:var(--accent);background:var(--accent-soft)}.file-name{font-size:13px;overflow-wrap:anywhere}.preview{margin-top:28px;border-top:1px solid var(--border);padding-top:24px}.counts{display:flex;flex-wrap:wrap;gap:14px;background:var(--background);border-radius: 14px;padding:14px;font-size:13px;margin:16px 0}.modes{display:flex;gap:10px;margin:20px 0}.modes button{flex:1;font-size:12px;margin:0;color:var(--muted)}.modes .selected{color:white;background:var(--accent)}.preview-row{padding:14px 0;border-bottom:1px solid var(--border);font-size:14px;overflow-wrap:anywhere}.preview-row .help{margin-top:6px}.preview>.primary-button{margin-top:24px}.secondary-button{font-size:14px;background:var(--accent-soft);color:var(--accent)}.footnote{padding-bottom:20px}
</style>
