const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const vue=require('vue');const ts=require('typescript');const {parse,compileScript}=require('@vue/compiler-sfc');
function backupPage(api){
  const {descriptor}=parse(fs.readFileSync('src/pages/backup/backup.vue','utf8'));const code=ts.transpileModule(compileScript(descriptor,{id:'backup-test'}).content,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const dialogs=[],hooks={};const context={exports:{},uni:{showModal:value=>dialogs.push(value)},require(name){if(name==='vue')return vue;if(name.endsWith('/api'))return {api};if(name.endsWith('/config'))return {categories:{}};if(name.endsWith('/utils/attachments'))return {fileSize:()=>''};if(name==='@dcloudio/uni-app')return {onHide:fn=>hooks.hide=fn,onBackPress(){}};throw new Error(name);}};
  vm.runInNewContext(code,context);return {page:context.exports.default.setup({},{expose(){}}),dialogs,hooks};
}
test('backup preview failure keeps the selected file and succeeds on retry without importing',async()=>{
  let failed=true,calls=0;const p=backupPage({previewBackup:async()=>{calls++;if(failed)throw new Error('口令错误');return {token:'preview',counts:{items:2}};}}).page;
  p.file.value={path:'file',name:'demo.axb',size:20};await p.inspect();assert.equal(p.preview.value,undefined);assert.equal(p.file.value.path,'file');
  failed=false;await p.inspect();assert.equal(calls,2);assert.equal(p.preview.value.token,'preview');
});
test('backup import requires confirmation and retries the same preview token after response loss',async()=>{
  let failed=true;const calls=[];const i=backupPage({importBackup:async(token,mode)=>{calls.push({token,mode});if(failed)throw new Error('响应丢失');return {imported:2,skipped:0,reminders:1};}});const p=i.page;
  p.preview.value={token:'same-preview',counts:{items:2},duplicates:0};p.mode.value='copy';p.confirmImport();assert.equal(calls.length,0);assert.equal(i.dialogs.length,1);
  await p.executeImport();assert.equal(p.preview.value.token,'same-preview');failed=false;await p.executeImport();assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(p.result.value.imported,2);assert.equal(p.preview.value,undefined);
});
test('invalid backup passphrases do not generate a download and leaving clears all passwords',async()=>{
  let calls=0;const i=backupPage({exportBackup:async()=>calls++});const p=i.page;p.password.value='account';p.passphrase.value='short';await p.exportFile();assert.equal(calls,0);assert.ok(p.error.value.includes('12'));
  p.passphrase.value='valid-backup-password';p.confirmation.value='wrong';await p.exportFile();assert.equal(calls,0);
  i.hooks.hide();assert.equal(p.password.value,'');assert.equal(p.passphrase.value,'');
});
test('search matches only explicit nonsensitive identifiers',()=>{
  const context={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/search.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,context);
  const item={title:'邮箱',category:'account',data:{username:'Demo-User',password:'do-not-find',two_factor:'recovery-secret'}};
  assert.ok(context.exports.matchesSearch(item,'demo-user'));assert.equal(context.exports.matchesSearch(item,'do-not-find'),false);assert.equal(context.exports.matchesSearch(item,'recovery-secret'),false);
});
