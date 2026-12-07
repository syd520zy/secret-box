const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),{webcrypto}=require('node:crypto');
function load(hash='#/pages/edit/edit?category=note'){const crypto={},session={},calls=[];const compile=path=>ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(compile('src/utils/vault-crypto.ts'),{exports:crypto,crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,btoa,atob});
 const api={lock:async()=>calls.push('server-lock'),unlock:async password=>crypto.unlock(password)};
 vm.runInNewContext(compile('src/utils/session.ts'),{exports:session,require:name=>name.endsWith('/api')?{api,getUser:()=>({id:1})}:name.endsWith('vault-crypto')?crypto:name.endsWith('encrypted-api')?{clearDecryptedFiles:()=>calls.push('clear-blobs')}:name.endsWith('local-intake')?{cancelAnalysis:()=>calls.push('cancel-ocr')}:name.endsWith('client-backups')?{clearBackup:()=>calls.push('clear-backups')}:{clearShareDraft:()=>calls.push('clear-shares')},location:{hash},uni:{reLaunch:({url})=>calls.push(url)}});return {crypto,session,api,calls};}
test('a failed draft callback cannot prevent key disposal, navigation or server locking',async()=>{
 const {crypto,session,calls}=load();await crypto.createProfile('fixture-long-password');session.onVaultLock(()=>{throw Error('draft failed');});await session.lockVault();assert.equal(crypto.isUnlocked(),false);assert.ok(calls.includes('server-lock'));assert.ok(calls.includes('clear-blobs'));assert.ok(calls.includes('/pages/unlock/unlock'));
});
test('a server unlock rejection disposes the locally unwrapped master key',async()=>{
 const {crypto,session,api,calls}=load();await crypto.createProfile('fixture-long-password');await session.lockVault();api.unlock=async password=>{await crypto.unlock(password);throw Error('session revoked');};await assert.rejects(()=>session.unlockVault('fixture-long-password'),/revoked/);assert.equal(crypto.isUnlocked(),false);assert.ok(!calls.includes('/pages/home/home'));
});
test('encrypted memory drafts survive a premature read while locked, then are consumed once',async()=>{
 const {crypto,session}=load();await crypto.createProfile('fixture-long-password');await session.saveLockedDraft({title:'synthetic-private-draft'});await session.lockVault();await assert.rejects(()=>session.takeLockedDraft(),/锁定/);await crypto.unlock('fixture-long-password');assert.equal((await session.takeLockedDraft()).title,'synthetic-private-draft');assert.equal(await session.takeLockedDraft(),undefined);
});
test('locking private keys does not replace a public receive page with account unlock',async()=>{
 const {crypto,session,calls}=load('#/pages/receive/receive?id=fixture');await crypto.createProfile('fixture-long-password');await session.lockVault();assert.equal(crypto.isUnlocked(),false);assert.ok(calls.includes('server-lock'));assert.ok(!calls.includes('/pages/unlock/unlock'));
});
