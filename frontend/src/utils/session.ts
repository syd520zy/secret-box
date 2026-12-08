import { api, getUser } from '../api';
import * as crypto from './vault-crypto';
import {clearDecryptedFiles,resetEncryptedState} from './encrypted-api';
import {cancelAnalysis} from './local-intake';
import {clearBackup} from './client-backups';
import {clearShareDraft} from './temporary-share';

let locked=false,lastActivity=Date.now(),locking=false;
const publicPage=()=>location.hash.includes('/pages/receive/');
const beforeLock=new Set<()=>Promise<void>|void>();
let draft:{route:string;envelope:crypto.Envelope}|undefined;
export async function saveLockedDraft(value:unknown){if(!crypto.isUnlocked())return;const route=location.hash.slice(1);if(!route.startsWith('/pages/edit/')&&!route.startsWith('/pages/intake/'))return;draft={route,envelope:await crypto.encryptAccount(value,'draft')};}
export async function takeLockedDraft(){if(!draft||!location.hash.slice(1).startsWith(draft.route.split('?')[0]))return;const saved=draft,value=await crypto.decryptAccount<any>(saved.envelope,'draft');if(draft===saved)draft=undefined;return value;}
export function onVaultLock(callback:()=>Promise<void>|void){beforeLock.add(callback);return ()=>beforeLock.delete(callback);}
export function isVaultLocked(){return locked;}

export async function lockVault(notify=true){
  if(locking||!getUser()||location.hash.includes('/pages/login/'))return;
  locking=true;locked=true;
  try{
    for(const callback of beforeLock){try{await callback();}catch{/* A failed draft capture must never prevent locking. */}}
    crypto.lock();clearDecryptedFiles();cancelAnalysis();clearBackup();clearShareDraft();
    // Leave the page immediately; networking must not keep private content visible.
    if(!publicPage())uni.reLaunch({url:'/pages/unlock/unlock'});
    if(notify)await api.lock();
  }catch{/* Local lock remains effective while offline. The server also enforces idle expiry. */}
  finally{locking=false;}
}

export async function unlockVault(password:string){
  try{await api.unlock(password);}catch(error){crypto.lock();throw error;}
  locked=false;lastActivity=Date.now();
  const pending=uni.getStorageSync?.('pending-recovery:'+getUser()?.username);
  uni.reLaunch({url:pending?'/pages/login/login':draft?.route||'/pages/home/home'});
}

export function installSession(){
  uni.removeStorageSync('token');
  const active=()=>{lastActivity=Date.now();};
  for(const event of ['pointerdown','keydown','input'])document.addEventListener(event,active,{capture:true,passive:true});
  document.addEventListener('vault-locked',()=>void lockVault(false));
  document.addEventListener('vault-authenticated',()=>{locked=false;lastActivity=Date.now();});
  document.addEventListener('vault-signed-out',()=>{crypto.forget();resetEncryptedState();cancelAnalysis();clearBackup();clearShareDraft();draft=undefined;locked=false;});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&getUser())void lockVault();});
  window.addEventListener('hashchange',()=>{if(locked&&getUser()&&!location.hash.includes('/pages/unlock/')&&!location.hash.includes('/pages/login/')&&!location.hash.includes('/pages/receive/'))uni.reLaunch({url:'/pages/unlock/unlock'});});
  setInterval(()=>{if(!locked&&getUser()&&Date.now()-lastActivity>=300000)void lockVault();},1000);
  setInterval(()=>{if(!publicPage()&&!locked&&getUser()&&!document.hidden&&Date.now()-lastActivity<300000)api.security().then(status=>{if(status.locked)void lockVault(false);}).catch(()=>{});},60000);
  if(getUser()&&!publicPage())api.security().then(status=>{if(status.locked)void lockVault(false);}).catch(()=>{});
}
