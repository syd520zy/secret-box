const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),{webcrypto}=require('node:crypto');
function load(name,cache={}){if(cache[name])return cache[name];const exports={};cache[name]=exports;vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/'+name+'.ts','utf8').replace('import.meta.env.VITE_API_BASE','""'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>n==='fflate'?require(n):load(n.startsWith('./')?'utils/'+n.slice(2):'config',cache),crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,DataView,btoa,atob});return exports;}
test('AXB v2 authenticates manifest and every file before preview, and restores independently',async()=>{
 const first=load('utils/backup-format'),second=load('utils/backup-format'),content=new TextEncoder().encode('synthetic-private-file');
 const manifest={format:'anxinxia',version:2,exported_at:'2026-12-07T00:00:00Z',folders:[],reminders:[],items:[{key:'source-1',category:'contract',title:'synthetic-secret-title',data:{number:'private-number'},custom_fields:[],security_level:2,created_at:'2026-12-07T00:00:00Z',updated_at:'2026-12-07T00:00:00Z',favorite:true,files:[{entry:'files/file-1.gcm',file_name:'private-name.txt',content_type:'text/plain',size:content.length,sha256:await first.digest(content)}]}]};
 const packed=await first.packBackup(manifest,async()=>content,'fixture-backup-password');assert.ok(!new TextDecoder().decode(packed).includes('synthetic-secret-title'));
 await assert.rejects(()=>second.unpackBackup(packed.slice(),'wrong-fixture-password'),/口令/);
 const restored=await second.unpackBackup(packed.slice(),'fixture-backup-password');assert.equal(restored.manifest.items[0].title,manifest.items[0].title);assert.equal(new TextDecoder().decode(await restored.file('files/file-1.gcm')),'synthetic-private-file');restored.dispose();
 const zip=require('fflate'),entries=zip.unzipSync(packed),file=JSON.parse(new TextDecoder().decode(entries['files/file-1.gcm']));file.ciphertext=(file.ciphertext[0]==='A'?'B':'A')+file.ciphertext.slice(1);entries['files/file-1.gcm']=new TextEncoder().encode(JSON.stringify(file));await assert.rejects(()=>second.unpackBackup(zip.zipSync(entries,{level:0}),'fixture-backup-password'),/密文/);
 entries['files/extra.gcm']=new Uint8Array([1]);await assert.rejects(()=>second.unpackBackup(zip.zipSync(entries,{level:0}),'fixture-backup-password'),/不一致/);
 await assert.rejects(()=>second.unpackBackup(zip.zipSync(entries,{level:9}),'fixture-backup-password'),/无效/);
});
test('masked legacy JSON and duplicate identities are rejected before importing',async()=>{
 const format=load('utils/backup-format'),item={id:1,category:'account',title:'legacy',data:{password:'••••••••'},custom_fields:[],images:[]};
 await assert.rejects(()=>format.unpackBackup(new TextEncoder().encode(JSON.stringify({items:[item]})),''),/掩码/);
 item.data.password='real-synthetic-password';const result=await format.unpackBackup(new TextEncoder().encode(JSON.stringify({items:[item]})),'');assert.equal(result.manifest.items[0].data.password,item.data.password);
 await assert.rejects(()=>format.unpackBackup(new TextEncoder().encode(JSON.stringify({items:[item,item]})),''),/来源/);
});
test('legacy Fernet decoder matches the official cross-language acceptance vector',async()=>{
 const format=load('utils/backup-format'),c=load('utils/vault-crypto');
 // https://github.com/fernet/spec/blob/master/generate.json
 const key=c.decode64('cw_0x689RpI-jtRR7oE8h_eQsKImvJapLeSbXpwF4e4');
 const token='gAAAAAAdwJ6wAAECAwQFBgcICQoLDA0ODy021cpGVWKZ_eEwCGM4BLLF_5CV9dOPmrhuVUPgJobwOz7JcbmrR64jVmpU4IwqDA==';
 assert.equal(new TextDecoder().decode(await format.decryptFernet(new TextEncoder().encode(token),key)),'hello');
 await assert.rejects(()=>format.decryptFernet(new TextEncoder().encode(token.replace('021','121')),key));
});
test('invalid reminder dates and folder references fail before import starts',()=>{
 const {validateManifest}=load('utils/backup-format'),manifest={format:'anxinxia',version:2,items:[{key:'one',category:'note',title:'fixture',data:{},custom_fields:[],files:[],created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'}],folders:[],reminders:[{key:'reminder',item:'one',title:'fixture',event_date:'2026-02-31',advance_days:0,repeat_rule:'none',enabled:true}]};assert.throws(()=>validateManifest(manifest),/提醒/);manifest.reminders=[];manifest.items[0].folder='missing';assert.throws(()=>validateManifest(manifest),/文件夹/);
});
