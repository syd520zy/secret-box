/** Versioned envelopes built from Web Crypto primitives. No plaintext keys are persisted. */
export interface Envelope {v:1;alg:'A256GCM';id:string;kid:string;iv:string;ciphertext:string}
export interface VaultProfile {v:1;crypto_id:string;salt:string;iterations:600000;master_key:Envelope;recovery_key:Envelope;private_key:Envelope;public_key:JsonWebKey;organization?:Envelope}
export interface ItemCipher {crypto_id:string;revision:number;epoch:number;payload:Envelope;owner_key:Envelope;shared_key?:string}
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
let profile:VaultProfile|undefined,master:CryptoKey|undefined,privateKey:CryptoKey|undefined,credential='';
const itemKeys=new Map<string,CryptoKey>();

export function encode64(bytes:Uint8Array){let text='';for(let offset=0;offset<bytes.length;offset+=8192)text+=String.fromCharCode(...bytes.subarray(offset,offset+8192));return btoa(text).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
export function decode64(value:string){if(!/^[A-Za-z0-9_-]*$/.test(value))throw new Error('密文编码无效');return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)),c=>c.charCodeAt(0));}
function random(size:number){return crypto.getRandomValues(new Uint8Array(size));}
function rawKey(bytes:Uint8Array,extractable=false){return crypto.subtle.importKey('raw',new Uint8Array(bytes),{name:'AES-GCM'},extractable,['encrypt','decrypt']);}
function aad(envelope:Pick<Envelope,'v'|'alg'|'id'|'kid'>){return encoder.encode(JSON.stringify([envelope.v,envelope.alg,envelope.id,envelope.kid]));}
export async function encryptBytes(key:CryptoKey,bytes:Uint8Array,id:string,kid:string):Promise<Envelope>{
 const result:Envelope={v:1,alg:'A256GCM',id,kid,iv:encode64(random(12)),ciphertext:''};
 result.ciphertext=encode64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:decode64(result.iv),additionalData:aad(result),tagLength:128},key,new Uint8Array(bytes))));return result;
}
export async function decryptBytes(key:CryptoKey,value:Envelope,id:string,kid:string){
 if(value.v!==1||value.alg!=='A256GCM'||value.id!==id||value.kid!==kid||decode64(value.iv).length!==12)throw new Error('密文对象或版本不匹配');
 try{return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode64(value.iv),additionalData:aad(value),tagLength:128},key,decode64(value.ciphertext)));}catch{throw new Error('密钥不正确或密文已被修改');}
}
async function derive(bytes:Uint8Array,salt:Uint8Array,purpose:string){const key=await crypto.subtle.importKey('raw',new Uint8Array(bytes),'HKDF',false,['deriveBits']);return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(salt),info:encoder.encode('anxinxia:v1:'+purpose)},key,256));}
export async function passwordMaterial(password:string,salt:string,iterations=600000){
 if(!globalThis.crypto?.subtle)throw new Error('此浏览器需要 HTTPS 或本机 localhost 地址才能使用客户端加密');
 if(iterations!==600000||decode64(salt).length!==16)throw new Error('不支持的密钥派生参数');
 const passwordKey=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:decode64(salt),iterations},passwordKey,256));
 try{const wrap=await derive(bits,decode64(salt),'master-wrap'),auth=await derive(bits,decode64(salt),'login-auth');try{return {key:await rawKey(wrap),credential:encode64(auth)};}finally{wrap.fill(0);auth.fill(0);}}finally{bits.fill(0);}
}
export function configureProfile(value:VaultProfile|undefined){lock();profile=value;}
export function getProfile(){return profile;}
export function isEncrypted(){return Boolean(profile);}
export function isUnlocked(){return Boolean(master);}
export function lock(){master=undefined;privateKey=undefined;credential='';itemKeys.clear();}
export function forget(){lock();profile=undefined;}
function unlocked(){if(!master||!profile)throw new Error('资料库已锁定，请解锁');return {master,profile};}
export function authCredential(){if(!credential)throw new Error('资料库已锁定，请解锁');return credential;}

export async function unlock(password:string){
 if(!profile)throw new Error('尚未初始化客户端加密');
 return unlockMaterial(await passwordMaterial(password,profile.salt,profile.iterations));
}
export async function unlockMaterial(material:{key:CryptoKey;credential:string}){
 if(!profile)throw new Error('尚未初始化客户端加密');
 const bytes=await decryptBytes(material.key,profile.master_key,profile.crypto_id+'/master',profile.crypto_id);
 try{
  if(bytes.length!==32)throw new Error('资料库主密钥无效');
  const key=await rawKey(bytes,true),privateJwk=JSON.parse(decoder.decode(await decryptBytes(key,profile.private_key,profile.crypto_id+'/private',profile.crypto_id)));
  privateKey=await crypto.subtle.importKey('jwk',privateJwk,{name:'RSA-OAEP',hash:'SHA-256'},false,['decrypt']);master=key;credential=material.credential;
 }finally{bytes.fill(0);}
}
export async function createProfile(password:string){
 const crypto_id=crypto.randomUUID(),salt=encode64(random(16)),material=await passwordMaterial(password,salt),bytes=random(32),recovery=random(32);
 const key=await rawKey(bytes,true),recoveryWrap=await derive(recovery,decode64(salt),'recovery-wrap'),recoveryAuth=await derive(recovery,decode64(salt),'recovery-auth');
 try{
  const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:3072,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt']);
  const next:VaultProfile={v:1,crypto_id,salt,iterations:600000,master_key:await encryptBytes(material.key,bytes,crypto_id+'/master',crypto_id),recovery_key:await encryptBytes(await rawKey(recoveryWrap),bytes,crypto_id+'/recovery',crypto_id),private_key:await encryptBytes(key,encoder.encode(JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey))),crypto_id+'/private',crypto_id),public_key:await crypto.subtle.exportKey('jwk',pair.publicKey)};
  configureProfile(next);await unlock(password);
  return {profile:next,credential:material.credential,recovery_credential:encode64(recoveryAuth),recovery_key:encode64(recovery)};
 }finally{bytes.fill(0);recovery.fill(0);recoveryWrap.fill(0);recoveryAuth.fill(0);}
}
export async function changePassword(password:string){
 const {master,profile}=unlocked(),material=await passwordMaterial(password,profile.salt),bytes=new Uint8Array(await crypto.subtle.exportKey('raw',master));
 try{return {profile:{...profile,master_key:await encryptBytes(material.key,bytes,profile.crypto_id+'/master',profile.crypto_id)},credential:material.credential};}finally{bytes.fill(0);}
}
export async function recover(value:VaultProfile,recoveryKey:string,password:string){
 const recovery=decode64(recoveryKey);if(recovery.length!==32)throw new Error('恢复密钥无效');
 const wrap=await derive(recovery,decode64(value.salt),'recovery-wrap'),auth=await derive(recovery,decode64(value.salt),'recovery-auth');let bytes:Uint8Array|undefined;
 try{bytes=await decryptBytes(await rawKey(wrap),value.recovery_key,value.crypto_id+'/recovery',value.crypto_id);const material=await passwordMaterial(password,value.salt);return {profile:{...value,master_key:await encryptBytes(material.key,bytes,value.crypto_id+'/master',value.crypto_id)},credential:material.credential,recovery_credential:encode64(auth)};}finally{recovery.fill(0);wrap.fill(0);auth.fill(0);bytes?.fill(0);}
}
export async function rotateRecovery(){
 const {master,profile}=unlocked(),bytes=new Uint8Array(await crypto.subtle.exportKey('raw',master)),recovery=random(32),wrap=await derive(recovery,decode64(profile.salt),'recovery-wrap'),auth=await derive(recovery,decode64(profile.salt),'recovery-auth');
 try{return {profile:{...profile,recovery_key:await encryptBytes(await rawKey(wrap),bytes,profile.crypto_id+'/recovery',profile.crypto_id)},recovery_key:encode64(recovery),recovery_credential:encode64(auth)};}finally{bytes.fill(0);recovery.fill(0);wrap.fill(0);auth.fill(0);}
}
async function itemKey(cipher:ItemCipher){
 const state=unlocked(),cached=itemKeys.get(cipher.crypto_id+':'+cipher.epoch);if(cached)return cached;
 let bytes:Uint8Array;
 if(cipher.shared_key){if(!privateKey)throw new Error('资料库已锁定');bytes=new Uint8Array(await crypto.subtle.decrypt({name:'RSA-OAEP',label:encoder.encode(cipher.crypto_id+':'+cipher.epoch)},privateKey,decode64(cipher.shared_key)));}
 else bytes=await decryptBytes(state.master,cipher.owner_key,cipher.crypto_id+'/key',state.profile.crypto_id);
 try{const key=await rawKey(bytes,true);itemKeys.set(cipher.crypto_id+':'+cipher.epoch,key);return key;}finally{bytes.fill(0);}
}
export async function sealItem(value:unknown,previous?:ItemCipher):Promise<ItemCipher>{
 const state=unlocked();let result:ItemCipher,key:CryptoKey;
 if(previous){result={...previous};key=await itemKey(previous);}else{
  const crypto_id=state.profile.crypto_id+'/'+crypto.randomUUID(),bytes=random(32);key=await rawKey(bytes,true);
  try{result={crypto_id,revision:0,epoch:1,owner_key:await encryptBytes(state.master,bytes,crypto_id+'/key',state.profile.crypto_id),payload:{} as Envelope};}finally{bytes.fill(0);}
  itemKeys.set(crypto_id+':1',key);
 }
 result.payload=await encryptBytes(key,encoder.encode(JSON.stringify(value)),result.crypto_id,String(result.epoch));return result;
}
export async function openItem<T>(cipher:ItemCipher):Promise<T>{return JSON.parse(decoder.decode(await decryptBytes(await itemKey(cipher),cipher.payload,cipher.crypto_id,String(cipher.epoch)))) as T;}
export async function rotateItem(previous:ItemCipher){
 const state=unlocked(),value=await openItem(previous),bytes=random(32),epoch=previous.epoch+1;
 try{const key=await rawKey(bytes,true);itemKeys.set(previous.crypto_id+':'+epoch,key);return {crypto_id:previous.crypto_id,revision:previous.revision,epoch,owner_key:await encryptBytes(state.master,bytes,previous.crypto_id+'/key',state.profile.crypto_id),payload:await encryptBytes(key,encoder.encode(JSON.stringify(value)),previous.crypto_id,String(epoch))} as ItemCipher;}finally{bytes.fill(0);}
}
export async function sealAttachment(cipher:ItemCipher,fileId:string,bytes:Uint8Array,metadata:unknown){
 const key=await itemKey(cipher);return {content:await encryptBytes(key,bytes,cipher.crypto_id+'/file/'+fileId,String(cipher.epoch)),metadata:await encryptBytes(key,encoder.encode(JSON.stringify(metadata)),cipher.crypto_id+'/meta/'+fileId,String(cipher.epoch))};
}
export async function openAttachment(cipher:ItemCipher,fileId:string,content:Envelope){return decryptBytes(await itemKey(cipher),content,cipher.crypto_id+'/file/'+fileId,String(cipher.epoch));}
export async function openAttachmentMeta<T>(cipher:ItemCipher,fileId:string,value:Envelope):Promise<T>{return JSON.parse(decoder.decode(await decryptBytes(await itemKey(cipher),value,cipher.crypto_id+'/meta/'+fileId,String(cipher.epoch))));}
export async function wrapShare(cipher:ItemCipher,publicJwk:JsonWebKey){
 const key=await crypto.subtle.importKey('jwk',publicJwk,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']),bytes=new Uint8Array(await crypto.subtle.exportKey('raw',await itemKey(cipher)));
 try{return encode64(new Uint8Array(await crypto.subtle.encrypt({name:'RSA-OAEP',label:encoder.encode(cipher.crypto_id+':'+cipher.epoch)},key,bytes)));}finally{bytes.fill(0);}
}
export async function fingerprint(publicJwk:JsonWebKey){const text=JSON.stringify({kty:publicJwk.kty,n:publicJwk.n,e:publicJwk.e});return encode64(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(text))));}
export async function encryptAccount(value:unknown,id:string){const state=unlocked();return encryptBytes(state.master,encoder.encode(JSON.stringify(value)),state.profile.crypto_id+'/'+id,state.profile.crypto_id);}
export async function decryptAccount<T>(value:Envelope,id:string):Promise<T>{const state=unlocked();return JSON.parse(decoder.decode(await decryptBytes(state.master,value,state.profile.crypto_id+'/'+id,state.profile.crypto_id)));}
export async function secretKey(){return rawKey(random(32),true);}
export async function exportKey(key:CryptoKey){return encode64(new Uint8Array(await crypto.subtle.exportKey('raw',key)));}
export async function importKey(value:string){const bytes=decode64(value);if(bytes.length!==32)throw new Error('密钥长度无效');try{return await rawKey(bytes,true);}finally{bytes.fill(0);}}
