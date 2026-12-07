<script setup lang="ts">
import { ref,onUnmounted } from 'vue';
import { onLoad, onBackPress, onHide } from '@dcloudio/uni-app';
import { api, analyzeFile, type IntakeDraft } from '../../api';
import { categories, fields, type Category } from '../../config';
import { isSensitive } from '../../utils/credentials';
import { reviewDraft, saveDraft, type ReviewDraft } from '../../utils/intake';
import {cancelAnalysis} from '../../utils/local-intake';
import {onVaultLock,saveLockedDraft,takeLockedDraft} from '../../utils/session';

const openDraft=ref('');
const text=ref(''), kind=ref('auto'), busy=ref(false), saving=ref(false), status=ref(''), error=ref('');
const files=ref<File[]>([]), drafts=ref<ReviewDraft[]>([]), reveal=ref(false), showSource=ref('');
const categoryKeys=['auto',...Object.keys(categories)];
const categoryNames=['自动判断',...Object.values(categories).map(value=>value.name)];
let allowBack=false;
const unregisterLock=onVaultLock(async()=>{cancelAnalysis();try{const selected=[];for(const file of files.value){const bytes=new Uint8Array(await file.arrayBuffer());let base64='';for(let i=0;i<bytes.length;i+=8192)base64+=String.fromCharCode(...bytes.subarray(i,i+8192));selected.push({name:file.name,type:file.type,base64:btoa(base64)});bytes.fill(0);}await saveLockedDraft({text:text.value,kind:kind.value,drafts:drafts.value,files:selected});}finally{text.value='';drafts.value=[];files.value=[];showSource.value='';}});
onUnmounted(unregisterLock);
onLoad(async query=>{if(query?.category&&query.category in categories)kind.value=query.category;const draft=await takeLockedDraft();if(draft){text.value=draft.text;kind.value=draft.kind;drafts.value=draft.drafts;files.value=draft.files.map((f:any)=>new File([Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0))],f.name,{type:f.type}));}});
onHide(()=>{reveal.value=false;showSource.value='';cancelAnalysis();});
onBackPress(()=>{
  if(allowBack||(!busy.value&&!saving.value&&!text.value&&!files.value.length&&!drafts.value.some(d=>!d.saved)))return false;
  if(busy.value||saving.value){uni.showToast({title:'正在处理，请稍后返回',icon:'none'});return true;}
  uni.showModal({title:'离开录入',content:'未保存的候选资料和录入内容将被丢弃。',success:result=>{if(result.confirm){allowBack=true;uni.navigateBack();}}});return true;
});
function addFiles(values:File[]){
  for(const file of values){
    if(files.value.length>=15){error.value='每批最多选择 15 个文件';break;}
    if(file.size>10*1024*1024){error.value=`${file.name} 超过 10MB`;continue;}
    if(!/\.(png|jpe?g|webp|pdf|docx|txt|csv|tsv)$/i.test(file.name)&&!file.type.startsWith('image/')){error.value='请选择图片、PDF、DOCX 或文本文件';continue;}
    files.value.push(file);
  }
}
function pickFiles(){
  const input=document.createElement('input');input.type='file';input.multiple=true;input.accept='.jpg,.jpeg,.png,.webp,.pdf,.docx,.txt,.csv,.tsv';
  input.onchange=()=>addFiles(Array.from(input.files||[]));input.click();
}
function pasted(event:ClipboardEvent){
  if(busy.value||saving.value)return;
  const clipboard=event.clipboardData;if(!clipboard)return;
  event.preventDefault();
  text.value+=(text.value?'\n':'')+clipboard.getData('text/plain');
  addFiles(Array.from(clipboard.files));
  const html=clipboard.getData('text/html');
  if(html&&/<img\b/i.test(html)&&!clipboard.files.length)error.value='已粘贴文字，部分备忘录图片未能读取，请使用“选择文件”补充原图。';
}
async function paste(){
  error.value='';
  try{
    if(navigator.clipboard.read){
      const entries=await navigator.clipboard.read();
      for(const entry of entries){
        if(entry.types.includes('text/plain'))text.value+=(text.value?'\n':'')+await (await entry.getType('text/plain')).text();
        const image=entry.types.find(value=>value.startsWith('image/'));
        if(image)addFiles([new File([await entry.getType(image)],`粘贴图片-${files.value.length+1}.${image.split('/')[1]}`,{type:image})]);
        else if(entry.types.includes('text/html')&&/<img\b/i.test(await (await entry.getType('text/html')).text()))error.value='图片未能随文字读取，请补充原图。';
      }
    } else text.value+=(text.value?'\n':'')+await navigator.clipboard.readText();
  }catch{error.value='剪贴板读取未获允许，请在下方录入区直接粘贴文字和图片，或选择文件。';}
}
function addDrafts(records:IntakeDraft[]){
  if(drafts.value.length+records.length>100)throw new Error('候选资料超过 100 条，请先保存当前批次');
  const added=records.map(reviewDraft); drafts.value.push(...added);
  if(!openDraft.value&&added.length)openDraft.value=added[0].key;
}
async function analyze(){
  if(busy.value||saving.value)return;
  if(!text.value.trim()&&!files.value.length){error.value='请先粘贴内容或选择文件';return;}
  busy.value=true;error.value='';
  try{
    if(!files.value.length){const result=await api.analyzeText(text.value,kind.value);addDrafts(result.records);text.value='';status.value=result.warnings.join('；');}
    else {
      // Keep a failed file and its accompanying text available for retry.
      while(files.value.length){
        status.value=`正在识别 ${files.value[0].name}，扫描件可能需要较长时间`;
        const result=await analyzeFile(files.value[0],text.value,kind.value,value=>status.value=value);addDrafts(result.records);
        files.value.shift();text.value='';status.value=result.warnings.join('；');
      }
    }
    status.value+=' 请核对每条资料的字段和附件归属。';
  }catch(cause){error.value=(cause as Error).message||'识别失败，请检查文件后重试';}
  finally{busy.value=false;}
}
function merge(index:number){
  const current=drafts.value[index], previous=drafts.value[index-1];
  if(!previous||current.itemId||previous.itemId)return;
  if(current.category!==previous.category){error.value='请先将两条资料调整为同一种类型，再合并';return;}
  for(const [key,value] of Object.entries(current.data)){
    if(!previous.data[key])previous.data[key]=value;
    else if(previous.data[key]!==value){
      if(['notes','terms','payment_history','content'].includes(key))previous.data[key]+='\n'+value;
      else {previous.conflicts.push({key,value});previous.warnings.push(`${fields[current.category].find(field=>field.key===key)?.label||key} 有不同结果，请对照原文核对`);}
    }
  }
  openDraft.value=previous.key;
  previous.source+='\n\n'+current.source;previous.attachments.push(...current.attachments);previous.confirmed=false;
  drafts.value.splice(index,1);
}
function changeType(draft:ReviewDraft,index:number) {
  const category=Object.keys(categories)[index] as Category;
  if(category===draft.category)return;
  uni.showModal({title:'更换资料类型',content:'现有字段将清空，请从保留的原文重新填写。附件会保留。',success:result=>{
    if(result.confirm){draft.category=category;draft.data={};draft.conflicts=[];draft.confirmed=false;}
  }});
}
function split(index:number){
  const current=drafts.value[index];if(current.itemId)return;
  if(drafts.value.length>=100){error.value='候选资料最多 100 条，请先保存当前批次';return;}
  drafts.value.splice(index+1,0,reviewDraft({category:current.category,title:current.title+'（拆分）',data:{},source:current.source,warnings:['请从原文填写拆分后的字段，并移动对应附件'],attachments:[]}));
}
function moveAttachment(draftIndex:number,fileIndex:number,event:any){
  const destination=Number(event.detail.value);const source=drafts.value[draftIndex],target=drafts.value[destination];
  if(source===target||source.itemId||target.itemId)return;
  if(target.attachments.length>=9){error.value='目标资料已有 9 个附件';return;}
  target.attachments.push(source.attachments.splice(fileIndex,1)[0]);source.confirmed=false;target.confirmed=false;
}
function previewAttachment(file:ReviewDraft['attachments'][number]){
  const url=`data:${file.content_type};base64,${file.base64}`;
  if(file.content_type.startsWith('image/')){uni.previewImage({urls:[url]});return;}
  const bytes=Uint8Array.from(atob(file.base64),character=>character.charCodeAt(0));
  const object=URL.createObjectURL(new Blob([bytes],{type:file.content_type}));
  window.open(object,'_blank','noopener,noreferrer');
  setTimeout(()=>URL.revokeObjectURL(object),60000);
}
async function save(one?:ReviewDraft){
  if(busy.value||saving.value)return;
  const selected=one?[one]:drafts.value.filter(d=>d.checked&&!d.saved);
  if(!selected.length){error.value='请勾选需要保存的资料';return;}
  if(selected.some(d=>!d.confirmed)){error.value='请逐条勾选“已核对字段和附件”，再保存';return;}
  saving.value=true;error.value='';
  try{
    for(const draft of selected){draft.error='';try{await saveDraft(draft);}catch(cause){draft.error=(cause as Error).message||'保存失败，可重试';}}
    const succeeded=selected.filter(d=>d.saved).length;status.value=`本次已保存 ${succeeded} 条，失败 ${selected.length-succeeded} 条。失败项保留，可逐条重试。`;
  }finally{saving.value=false;}
}
</script>

<template>
  <view class="page intake-page">
    <div class="card input-card" @paste="pasted"><text class="heading">粘贴与文件录入</text><text class="help">本地识别文字、图片、扫描 PDF 和 Word。识别结果需逐条核对后保存。</text>
      <picker aria-label="识别资料类型" :disabled="busy||saving" :range="categoryNames" :value="categoryKeys.indexOf(kind)" @change="kind=categoryKeys[Number($event.detail.value)]"><view class="input">资料类型 · {{categoryNames[categoryKeys.indexOf(kind)]}}</view></picker>
      <textarea v-model="text" class="source-input" :disabled="busy||saving" :maxlength="100000" aria-label="待识别文字" placeholder="在这里粘贴备忘录内容，也可以粘贴图片。多条资料可用空行或 --- 分隔。" />
      <view class="actions"><button :disabled="busy||saving" @click="paste">一键粘贴</button><button :disabled="busy||saving" @click="pickFiles">选择文件</button><button class="primary-button" :loading="busy" :disabled="busy||saving" @click="analyze">开始识别</button><button v-if="busy" @click="cancelAnalysis">取消识别</button></view>
      <view v-for="(file,index) in files" :key="index" class="file-row"><text>{{file.name}} · {{Math.ceil(file.size/1024)}} KB</text><button :disabled="busy||saving" @click="files.splice(index,1)">移除</button></view>
      <text class="help">每份文件最多 10MB，每批 15 份。PDF 最多 25 页。多张图片可在下方合并到同一份资料。</text>
    </div>
    <text v-if="error" role="alert" class="error">{{error}}</text><text v-if="status" role="status" class="status">{{status}}</text>
    <view v-if="drafts.length" class="review-toolbar"><text>候选资料 · {{drafts.length}}</text><button @click="reveal=!reveal">{{reveal?'隐藏敏感内容':'显示敏感内容'}}</button><button :disabled="busy||saving" class="primary-button" :loading="saving" @click="save()">保存勾选资料</button></view>
    <view v-for="(draft,index) in drafts" :key="draft.key" class="card draft" :class="{saved:draft.saved}">
      <view class="draft-heading"><button :aria-pressed="draft.checked" :disabled="saving||draft.saved" @click="draft.checked=!draft.checked">{{draft.checked?"已勾选":"勾选"}}</button><text>{{index+1}} · {{draft.title||categories[draft.category].name}} {{draft.saved?'· 已保存':draft.itemId?'· 资料已创建，附件待完成':''}}</text><button :disabled="saving" @click="openDraft=openDraft===draft.key?'':draft.key">{{openDraft===draft.key?'收起':'展开核对'}}</button><button v-if="!draft.itemId" :disabled="saving||busy" @click="drafts.splice(index,1)">跳过</button></view>
      <view v-show="openDraft===draft.key" class="draft-content">
      <view class="draft-fields">
      <view class="field"><text>资料类型</text><picker aria-label="候选资料类型" :disabled="saving||draft.saved||!!draft.itemId" :range="Object.values(categories).map(c=>c.name)" :value="Object.keys(categories).indexOf(draft.category)" @change="changeType(draft,Number($event.detail.value))"><view class="input">{{categories[draft.category].name}}</view></picker></view>
      <view class="field"><text>资料名称</text><input v-model="draft.title" class="input" maxlength="100" aria-label="候选资料名称" :disabled="saving||draft.saved" @input="draft.confirmed=false" /></view>
      <view v-for="field in fields[draft.category]" :key="field.key" class="field" :class="{wide:field.type==='textarea'}"><text>{{field.label}}</text><textarea v-if="field.type==='textarea'" v-model="draft.data[field.key]" class="value-area" :aria-label="field.label" :maxlength="50000" :disabled="saving||draft.saved" @input="draft.confirmed=false" /><input v-else v-model="draft.data[field.key]" class="input" :aria-label="field.label" :password="isSensitive(draft.category,field.key)&&!reveal" :disabled="saving||draft.saved" @input="draft.confirmed=false" /></view>
      </view>
      <view v-for="(conflict,conflictIndex) in draft.conflicts" :key="conflictIndex" class="warning"><text>{{fields[draft.category].find(field=>field.key===conflict.key)?.label||conflict.key}} 存在不同结果 · {{isSensitive(draft.category,conflict.key)&&!reveal?'敏感内容已隐藏':conflict.value}}</text><view class="actions"><button :disabled="saving" @click="draft.data[conflict.key]=conflict.value;draft.conflicts.splice(conflictIndex,1);draft.confirmed=false">采用合并内容</button><button :disabled="saving" @click="draft.conflicts.splice(conflictIndex,1);draft.confirmed=false">保留当前内容</button></view></view>
      <text v-for="warning in draft.warnings" :key="warning" class="warning">{{warning}}</text>
      <view v-for="(file,fileIndex) in draft.attachments" :key="fileIndex" class="file-row"><image v-if="file.content_type.startsWith('image/')" class="attachment-preview" :src="'data:'+file.content_type+';base64,'+file.base64" mode="aspectFit" @click="previewAttachment(file)" /><text>{{file.name}}</text><button @click="previewAttachment(file)">查看原件</button><picker aria-label="移动附件到资料" :disabled="saving||!!draft.itemId" :range="drafts.map((d,i)=>(i+1)+' · '+d.title+(d.itemId?'（已创建）':''))" :value="index" @change="moveAttachment(index,fileIndex,$event)"><view class="link">移动附件</view></picker><button :disabled="saving||!!draft.itemId" @click="draft.attachments.splice(fileIndex,1);draft.confirmed=false">移除</button></view>
      <view class="actions"><button @click="showSource=showSource===draft.key?'':draft.key">{{showSource===draft.key?'收起原文':'核对原文'}}</button><button :disabled="saving||!!draft.itemId" @click="split(index)">拆分资料</button><button v-if="index" :disabled="saving||!!draft.itemId||!!drafts[index-1].itemId" @click="merge(index)">合并到上一条</button></view>
      <textarea v-if="showSource===draft.key" :value="draft.source" class="source-input" readonly aria-label="识别原文" :maxlength="100000" />
      <view class="confirm"><button :aria-pressed="draft.confirmed" :disabled="saving||draft.saved" @click="draft.confirmed=!draft.confirmed">{{draft.confirmed?"✓ 已核对字段和附件":"确认已核对字段和附件"}}</button></view>
      <text v-if="draft.error" role="alert" class="error">{{draft.error}}</text><button v-if="!draft.saved" :loading="saving" :disabled="saving||busy||!draft.confirmed" @click="save(draft)">{{draft.error?'重试保存这条':'保存这条资料'}}</button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.intake-page{max-width:1000px;padding-bottom:40px}.card{margin-bottom:18px}.input-card{display:flex;flex-direction:column;gap:16px}.heading{font-size:24px;font-weight:700}.help{font-size:13px;color:var(--muted);line-height:1.8}.input,.source-input,.value-area{width:100%;border:1px solid var(--border);border-radius:12px;background:var(--surface);padding:12px;color:var(--text);font-size:16px}.input{min-height:46px}.source-input{height:180px}.value-area{height:100px}.actions,.review-toolbar,.file-row,.draft-heading,.confirm{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.actions button,.file-row button,.draft-heading button{margin:0;font-size:13px;color:var(--accent);background:var(--accent-soft);padding:0 14px}.actions .primary-button,.review-toolbar .primary-button{background:var(--accent);color:white}.review-toolbar{margin:20px 0}.review-toolbar button{font-size:13px}.draft-heading>text{flex:1;min-width:120px;overflow-wrap:anywhere}.draft-heading{justify-content:space-between;margin-bottom:20px}.field{margin:16px 0}.field>text{display:block;font-size:13px;margin-bottom:8px}.error,.status,.warning{display:block;padding:12px;margin:10px 0;line-height:1.7;overflow-wrap:anywhere;font-size:13px}.error{color:#b91c1c;background:#fef2f2}.status{background:var(--accent-soft)}.warning{color:#92400e;background:#fffbeb}.file-row{padding:10px 0;border-bottom:1px solid var(--border);font-size:13px}.attachment-preview{width:64px;height:76px;flex-shrink:0}.file-row>text{flex:1;min-width:120px;overflow-wrap:anywhere}.link{color:var(--accent);padding:8px}.confirm{margin:18px 0}.confirm button{margin:0;min-height:44px;font-size:14px;background:var(--accent-soft);color:var(--accent)}.saved{border:1px solid var(--accent)}
.draft-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px}.draft-fields .wide{grid-column:1/-1}@media(max-width:699px){.draft-fields{display:block}.review-toolbar{align-items:stretch}.review-toolbar button{margin:0}.draft-heading{gap:8px}}
</style>
