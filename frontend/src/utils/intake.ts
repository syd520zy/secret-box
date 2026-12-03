import { api, uploadDraftFile, type IntakeDraft } from '../api';
import { fieldId } from './credentials';

export interface ReviewDraft extends IntakeDraft {
  key:string; checked:boolean; confirmed:boolean; saved:boolean; error:string;
  itemId?:number; uploaded:number; requestId:string;
  conflicts:Array<{key:string;value:string}>;
  creationPayload?:Parameters<typeof api.create>[0];
}

export function reviewDraft(value:IntakeDraft):ReviewDraft {
  return {...value,key:fieldId(),checked:true,confirmed:false,saved:false,error:'',uploaded:0,requestId:fieldId(),conflicts:[]};
}

export async function saveDraft(draft:ReviewDraft) {
  if(!draft.confirmed)throw new Error('请先确认已核对这条资料');
  if(draft.conflicts.length)throw new Error('请先处理合并时的字段冲突');
  if(!draft.title.trim())throw new Error('请填写资料名称');
  if(draft.attachments.length>9)throw new Error('每份资料最多保存 9 个附件，请先调整附件归属');
  const payload={title:draft.title.trim(),category:draft.category,data:{...draft.data},security_level:['account','document','card'].includes(draft.category)?3:2};
  if(!draft.itemId){
    if(!draft.creationPayload)draft.creationPayload=JSON.parse(JSON.stringify({...payload,request_id:draft.requestId}));
    const {request_id,...original}=draft.creationPayload!;
    const item=await api.create(draft.creationPayload!);
    draft.itemId=item.id;
    if(item.replayed || JSON.stringify(original)!==JSON.stringify(payload))await api.update(item.id,payload);
  } else await api.update(draft.itemId,payload);
  while(draft.uploaded<draft.attachments.length){
    await uploadDraftFile(draft.itemId,draft.attachments[draft.uploaded],`${draft.requestId}:file:${draft.uploaded}`);
    draft.uploaded++;
  }
  draft.saved=true;
}
