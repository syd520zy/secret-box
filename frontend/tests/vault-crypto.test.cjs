const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),{webcrypto}=require('node:crypto');
function cryptoModule(){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/vault-crypto.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,btoa,atob});return exports;}
test('client envelopes bind identity, randomize encryption, lock and recover without plaintext server keys',async()=>{
 const c=cryptoModule(),password='fixture-long-password';const created=await c.createProfile(password),value={title:'秘密合同',data:{number:'private-123'},custom_fields:[]};
 const first=await c.sealItem(value),second=await c.sealItem(value,first);assert.notEqual(first.payload.iv,second.payload.iv);assert.ok(!JSON.stringify(first).includes('秘密合同'));
 assert.equal((await c.openItem(first)).title,value.title);
 await assert.rejects(()=>c.openItem({...first,payload:{...first.payload,id:'wrong'}}),/对象/);
 const bad={...first,payload:{...first.payload,ciphertext:(first.payload.ciphertext[0]==='A'?'B':'A')+first.payload.ciphertext.slice(1)}};await assert.rejects(()=>c.openItem(bad),/密文/);
 const file=await c.sealAttachment(first,'file-1',new Uint8Array([1,2,3]),{name:'秘密.pdf',size:3});assert.deepEqual([...await c.openAttachment(first,'file-1',file.content)],[1,2,3]);assert.equal((await c.openAttachmentMeta(first,'file-1',file.metadata)).name,'秘密.pdf');await assert.rejects(()=>c.openAttachment(first,'file-2',file.content));
 c.lock();await assert.rejects(()=>c.openItem(first),/锁定/);await assert.rejects(()=>c.unlock('wrong-password'));
 await c.unlock(password);assert.equal((await c.openItem(first)).data.number,'private-123');
 const recovered=await c.recover(created.profile,created.recovery_key,'new-fixture-password');c.configureProfile(recovered.profile);await c.unlock('new-fixture-password');assert.equal((await c.openItem(first)).title,value.title);await assert.rejects(()=>c.unlock(password));
 assert.equal(created.recovery_credential,recovered.recovery_credential);assert.notEqual(created.recovery_key,created.recovery_credential);assert.notEqual(created.credential,created.recovery_credential);
 const changed=await c.changePassword('third-fixture-password');c.configureProfile(changed.profile);await c.unlock('third-fixture-password');assert.equal((await c.openItem(first)).title,value.title);
});
test('sharing wraps only the individual item key for the selected recipient',async()=>{
 const owner=cryptoModule(),recipient=cryptoModule(),stranger=cryptoModule();await owner.createProfile('owner-fixture-password');const theirs=await recipient.createProfile('family-fixture-password');await stranger.createProfile('stranger-fixture-password');
 const cipher=await owner.sealItem({title:'家庭资料'}),shared_key=await owner.wrapShare(cipher,theirs.profile.public_key),shared={...cipher,shared_key};
 assert.equal((await recipient.openItem(shared)).title,'家庭资料');await assert.rejects(()=>stranger.openItem(shared));await assert.rejects(()=>recipient.openItem({...shared,epoch:2}));
 const rotated=await owner.rotateItem(cipher);await assert.rejects(()=>recipient.openItem({...rotated,shared_key}));assert.equal((await recipient.openItem({...rotated,shared_key:await owner.wrapShare(rotated,theirs.profile.public_key)})).title,'家庭资料');
});
test('AES-GCM envelope decrypts a fixed Python cryptography vector and authenticates its AAD',async()=>{
 const c=cryptoModule(),key=await c.importKey(c.encode64(new Uint8Array(32))),envelope={v:1,alg:'A256GCM',id:'vector',kid:'test',iv:c.encode64(new Uint8Array(12)),ciphertext:'rdUvTj5NBw9pKbCy3ZawbhcDd6VFhVdSuTqpbYQgwJzsIxo3mg'};
 assert.equal(new TextDecoder().decode(await c.decryptBytes(key,envelope,'vector','test')),'cross-language-vector');await assert.rejects(()=>c.decryptBytes(key,{...envelope,kid:'other'},'vector','other'));
});
