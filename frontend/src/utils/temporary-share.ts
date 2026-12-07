import {api,wireRequest,type Item} from '../api';
import * as crypto from './vault-crypto';

interface Snapshot {title:string;fields:Array<{label:string;value:string}>;files:Array<{id:string;name:string;type:string;size:number}>}
let draft:{id:string;request:any;files:Array<{id:string;content:crypto.Envelope}>;link:string}|undefined;
export function clearShareDraft(){draft=undefined;}
export async function createTemporaryShare(item:Item,fields:Array<{label:string;value:string}>,fileIds:number[],hours:number,maxViews:number,password:string){
 await api.reauth(password);
 if(!draft){
  const id=crypto.encode64(globalThis.crypto.getRandomValues(new Uint8Array(32))),key=await crypto.secretKey(),snapshot:Snapshot={title:item.title,fields,files:[]},files=[];
  for(const image of item.images.filter(file=>fileIds.includes(file.id))){const bytes=new Uint8Array(await (await fetch(image.url)).arrayBuffer()),fileId=globalThis.crypto.randomUUID();snapshot.files.push({id:fileId,name:image.file_name,type:image.content_type||'application/octet-stream',size:bytes.length});try{files.push({id:fileId,content:await crypto.encryptBytes(key,bytes,'send/'+id+'/file/'+fileId,'share')});}finally{bytes.fill(0);}}
  const secret=await crypto.exportKey(key),envelope=await crypto.encryptBytes(key,new TextEncoder().encode(JSON.stringify(snapshot)),'send/'+id,'share'),descriptor=await crypto.encryptAccount({title:item.title,key:secret},'send/'+id);
  draft={id,request:{id,hours,max_views:maxViews,files:snapshot.files.map(f=>f.id),envelope,descriptor},files,link:`${location.origin}${location.pathname}#/pages/receive/receive?id=${id}&key=${secret}`};
 }
 await wireRequest({url:'/api/v2/sends',method:'POST',data:draft.request});
 for(const file of draft.files)await wireRequest({url:`/api/v2/sends/${draft.id}/files/${file.id}`,method:'PUT',data:file.content,timeout:120000});
 await wireRequest({url:`/api/v2/sends/${draft.id}/publish`,method:'POST'});const link=draft.link;draft=undefined;return link;
}
export async function listTemporaryShares(){const rows=await wireRequest<any[]>({url:'/api/v2/sends',method:'GET'});return Promise.all(rows.map(async row=>{const descriptor=await crypto.decryptAccount<{title:string;key:string}>(row.descriptor,'send/'+row.id);return {...row,title:descriptor.title,link:`${location.origin}${location.pathname}#/pages/receive/receive?id=${row.id}&key=${descriptor.key}`};}));}
export async function receiveTemporaryShare(id:string,secret:string,lease=''){
 const key=await crypto.importKey(secret);
 const result=await publicRequest('/api/v2/public/sends/'+encodeURIComponent(id)+'/claim',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lease})});
 const snapshot=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await crypto.decryptBytes(key,result.envelope,'send/'+id,'share'))) as Snapshot;
 if(typeof snapshot.title!=='string'||!Array.isArray(snapshot.fields)||snapshot.fields.length>100||!Array.isArray(snapshot.files)||snapshot.files.length>9)throw new Error('分享内容格式无效');
 return {snapshot,lease:result.lease,expires:result.expires,async file(fileId:string){const envelope=await publicRequest(`/api/v2/public/sends/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`,{headers:{'X-Share-Lease':result.lease}});return crypto.decryptBytes(key,envelope,'send/'+id+'/file/'+fileId,'share');}};
}
async function publicRequest(url:string,options:RequestInit){let response:Response;try{response=await fetch(url,{...options,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});}catch{throw new Error('无法连接分享服务，请检查网络后重试');}let body:any;try{body=await response.json();}catch{throw new Error('分享服务暂时不可用，请稍后重试');}if(!response.ok)throw new Error(typeof body?.detail==='string'?body.detail:'分享无法访问');return body;}
