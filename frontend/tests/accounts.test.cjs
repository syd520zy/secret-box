const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const vue = require('vue');
const { parse, compileScript } = require('@vue/compiler-sfc');
const ts = require('typescript');

function accountPage(name, api) {
  const { descriptor } = parse(fs.readFileSync(`src/pages/${name}/${name}.vue`, 'utf8'));
  const code = ts.transpileModule(compileScript(descriptor, { id: 'account-test' }).content, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const hooks = {}, storage = new Map(), navigation = [];
  const context = { exports: {}, uni: { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value), removeStorageSync: key => storage.delete(key), reLaunch: value => navigation.push(value.url) }, require(module) {
    if (module === 'vue') return vue;
    if (module.endsWith('.vue')) return {};
    if (module.endsWith('vault-crypto')) return { decryptAccount: async envelope => envelope.mockSecret };
    if (module.endsWith('/api')) return { api, getUser: () => storage.get('user') };
    if (module.endsWith('password-policy')) {const output={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/password-policy.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:output});return output;}
    if (module === '@dcloudio/uni-app') return { onLoad: fn => hooks.load = fn, onHide: fn => hooks.hide = fn };
    throw new Error(module);
  }};
  vm.runInNewContext(code, context);
  const page = context.exports.default.setup({}, { expose() {} });
  return { page, hooks, storage, navigation };
}

test('setup starts empty, validates confirmation and prevents duplicate submissions', async () => {
  let calls = 0, complete;
  const instance = accountPage('login', { accountStatus: async () => ({ needs_setup: true }), setup: () => { calls++; return new Promise(resolve => complete = resolve); } });
  await instance.hooks.load({});
  const p = instance.page;
  assert.equal(p.username.value, ''); assert.equal(p.password.value, '');
  p.username.value = 'my-vault'; p.displayName.value = '测试用户'; p.password.value = 'Admin#2026'; p.confirmation.value = 'wrong';
  await p.login(); assert.equal(calls, 0); assert.ok(p.error.value.includes('不一致'));
  p.confirmation.value = p.password.value;
  const saving = p.login(); await p.login(); assert.equal(calls, 1);
  complete({ token: 'test-token', user: { username: 'my-vault' } }); await saving;
  assert.equal(instance.storage.has('token'), false); assert.equal(instance.storage.get('user').username,'my-vault'); assert.equal(p.password.value, '');
  assert.deepEqual(instance.navigation, ['/pages/home/home']);
});

test('account status failure is retryable and keeps login disabled', async () => {
  let failed = true, calls = 0;
  const instance = accountPage('login', { accountStatus: async () => { if (failed) throw new Error('连接失败'); return { needs_setup: false }; }, login: async () => calls++ });
  await instance.hooks.load({}); await instance.page.login();
  assert.equal(calls, 0); assert.equal(instance.page.statusError.value, '连接失败');
  failed = false; await instance.page.loadStatus(); assert.equal(instance.page.statusError.value, '');
});

test('joining an existing vault uses the one-time invitation flow without public setup',async()=>{
  const calls=[];const i=accountPage('login',{accountStatus:async()=>({needs_setup:false}),joinFamily:async data=>{calls.push(data);return {token:'joined',user:{username:'family-new'}};}});
  await i.hooks.load({});const p=i.page;p.joining.value=true;p.username.value='family-new';p.displayName.value='家人';p.password.value='Family#2026';p.confirmation.value=p.password.value;p.inviteCode.value='one-time-code';await p.login();
  assert.equal(calls[0].code,'one-time-code');assert.equal(i.storage.has('token'),false);assert.equal(i.storage.get('user').username,'family-new');
});

test('password change keeps session on failure and clears credentials and session on success', async () => {
  let failed = true;
  const instance = accountPage('account', { changePassword: async () => { if (failed) throw new Error('原密码不正确'); } });
  const p = instance.page;
  instance.storage.set('token', 'existing-token'); p.currentPassword.value = 'old'; p.newPassword.value = 'Changed#2026'; p.confirmation.value = p.newPassword.value;
  await p.save(); assert.equal(instance.storage.get('token'), 'existing-token'); assert.equal(p.error.value, '原密码不正确');
  failed = false; await p.save(); assert.equal(instance.storage.has('token'), false); assert.equal(p.currentPassword.value, '');
  assert.deepEqual(instance.navigation, ['/pages/login/login?changed=1']);
  p.newPassword.value = 'other-password'; instance.hooks.hide(); assert.equal(p.newPassword.value, '');
});
test('invalid new passwords never reach setup, join or password-change APIs, while legacy login still works',async()=>{
 let calls=0;const instance=accountPage('login',{accountStatus:async()=>({needs_setup:true}),setup:async()=>calls++});await instance.hooks.load({});const p=instance.page;p.username.value='my-vault';p.displayName.value='本人';
 for(const value of ['Aa!1234','abcdefgh!','ABCDEFGH!','Abcdefgh1']){p.password.value=value;p.confirmation.value=value;await p.login();assert.ok(p.error.value);assert.equal(calls,0);}
 p.needsSetup.value=false;p.joining.value=true;await p.login();assert.equal(calls,0);
 const account=accountPage('account',{changePassword:async()=>calls++});account.page.currentPassword.value='old';account.page.newPassword.value='abcdefgh!';account.page.confirmation.value='abcdefgh!';await account.page.save();assert.equal(calls,0);
 const old=accountPage('login',{accountStatus:async()=>({needs_setup:false}),login:async()=>{calls++;return {user:{username:'owner'}};}});await old.hooks.load({});old.page.username.value='owner';old.page.password.value='old';await old.page.login();assert.equal(calls,1);
});

test('a refreshed enrollment requires login and acknowledgement before clearing its pending key', async () => {
  const user = { username: 'family-new' };
  const key = 'pending-recovery:' + user.username;
  const instance = accountPage('login', {
    accountStatus: async () => ({ needs_setup: false }),
    login: async () => ({ user })
  });
  instance.storage.set('user', user);
  instance.storage.set(key, { mockSecret: 'fixture' });
  await instance.hooks.load({});
  assert.deepEqual(instance.navigation, []);
  const p = instance.page;
  p.username.value = user.username;
  p.password.value = 'Family#2026';
  await p.login();
  assert.equal(p.recoveryKey.value, 'fixture');
  p.confirmRecovery();
  assert.equal(instance.storage.has(key), true);
  p.recoverySaved.value = true;
  p.confirmRecovery();
  assert.equal(instance.storage.has(key), false);
  assert.deepEqual(instance.navigation, ['/pages/home/home']);
});
