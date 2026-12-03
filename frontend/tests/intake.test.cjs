const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');

function load(api,upload){
  const exports={};let id=0;
  const compiled=ts.transpileModule(fs.readFileSync('src/utils/intake.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  vm.runInNewContext(compiled,{exports,require:name=>name.endsWith('/api')?{api,uploadDraftFile:upload}:{fieldId:()=>`request-${++id}`}});
  return exports;
}
const sample=()=>({category:'contract',title:'测试合同',data:{party_a:'测试甲方'},source:'测试原文',warnings:[],attachments:[{name:'a.pdf',content_type:'application/pdf',base64:'x'},{name:'b.pdf',content_type:'application/pdf',base64:'y'}]});

test('intake requires confirmation and preserves progress when the second attachment fails',async()=>{
  let creates=0,failed=true;const uploaded=[];
  const module=load({create:async()=>{creates++;return{id:7};},update:async()=>{}},async(id,file,receipt)=>{uploaded.push([file.name,receipt]);if(file.name==='b.pdf'&&failed){failed=false;throw Error('interrupted');}});
  const draft=module.reviewDraft(sample());
  await assert.rejects(()=>module.saveDraft(draft),/核对/);assert.equal(creates,0);
  draft.confirmed=true;await assert.rejects(()=>module.saveDraft(draft),/interrupted/);
  assert.equal(draft.itemId,7);assert.equal(draft.uploaded,1);assert.equal(draft.saved,false);
  await module.saveDraft(draft);assert.equal(creates,1);assert.equal(draft.saved,true);
  assert.deepEqual(uploaded.map(r=>r[0]),['a.pdf','b.pdf','b.pdf']);assert.equal(uploaded[1][1],uploaded[2][1]);
});

test('lost create responses reuse a receipt and apply the latest reviewed fields',async()=>{
  let failed=true;const receipts=[],updates=[],created=[];
  const module=load({create:async value=>{receipts.push(value.request_id);created.push(JSON.stringify(value));if(failed){failed=false;throw Error('lost');}return{id:8,replayed:true};},update:async(id,payload)=>updates.push(payload)},async()=>{});
  const draft=module.reviewDraft({...sample(),attachments:[]});draft.confirmed=true;
  await assert.rejects(()=>module.saveDraft(draft),/lost/);draft.data.party_a='修正甲方';
  await module.saveDraft(draft);assert.equal(receipts[0],receipts[1]);assert.equal(updates[0].data.party_a,'修正甲方');
  assert.equal(created[0],created[1]);
});
