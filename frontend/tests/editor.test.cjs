const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parse, compileScript } = require('@vue/compiler-sfc');
const ts = require('typescript');
const vue = require('vue');

// Run the actual page script with API/navigation fakes; no DOM or real user data.
function editor(api) {
  const source = fs.readFileSync('src/pages/edit/edit.vue', 'utf8');
  const { descriptor } = parse(source);
  const script = compileScript(descriptor, { id: 'editor-test' });
  const compiled = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const hooks = {};
  const messages = [];
  const navigation = [];
  const dialogs = [];
  const scope = vue.effectScope();
  const context = {
    exports: {},
    require(name) {
      if (name === 'vue') return {...vue,onUnmounted:vue.onScopeDispose};
      if (name.endsWith('.vue')) return {};
      if (name.endsWith('/utils/session')) return {onVaultLock:()=>()=>{},saveLockedDraft:async()=>{},takeLockedDraft:async()=>undefined};
      if (name.endsWith('/utils/credentials')) {
        const exports = {};
        const code = ts.transpileModule(fs.readFileSync('src/utils/credentials.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
        vm.runInNewContext(code, { exports, crypto: require('node:crypto').webcrypto, URL });
        return exports;
      }
      if (name === '@dcloudio/uni-app') return {
        onLoad: fn => hooks.load = fn, onBackPress: fn => hooks.back = fn, onHide: fn => hooks.hide = fn,
      };
      if (name.endsWith('/api')) return { api: { folders: async () => [], ...api }, fullImageUrl: url => url };
      if (name.endsWith('/utils/attachments')) return { isImage: () => false, fileSize: () => '' };
      if (name.endsWith('/config')) {
        const exports={};const source=fs.readFileSync('src/config.ts','utf8');
        vm.runInNewContext(ts.transpileModule(source.slice(source.indexOf('export const categories')), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports});return exports;
      }
      throw new Error(name);
    },
    uni: {
      setNavigationBarTitle() {}, showToast: value => messages.push(value.title),
      showModal: value => { messages.push(value.title); dialogs.push(value); }, showLoading() {}, hideLoading() {}, navigateBack() { navigation.push('back'); }, redirectTo(value) { navigation.push(value.url); },
    },
    getCurrentPages: () => [{}],
    setTimeout: fn => fn(),
  };
  vm.runInNewContext(compiled, context);
  const page = scope.run(() => context.exports.default.setup({}, { expose() {} }));
  return { page, hooks, messages, navigation, dialogs, stop: () => scope.stop() };
}

test('saving a directly opened editor redirects to the saved detail', async () => {
  const instance = editor({ get: async () => ({ id: 9, category: 'insurance', title: '保单', data: {}, images: [] }), reminders: async () => [], update: async id => ({ id }) });
  try {
    await instance.hooks.load({ id: '9' });
    await instance.page.save();
    assert.equal(instance.navigation[0], '/pages/detail/detail?id=9');
  } finally { instance.stop(); }
});

test('leaving the editor hides revealed values and ignores pending verification', async () => {
  let complete;
  const instance = editor({
    get: async () => ({ id: 9, category: 'account', title: '账号', data: { password: '••••••••' }, images: [], custom_fields: [] }),
    reminders: async () => [], reveal: () => new Promise(resolve => complete = resolve),
  });
  try {
    await instance.hooks.load({ id: '9' });
    const verification = instance.page.verify('test'); instance.hooks.hide();
    complete({ data: { password: 'late-secret' }, custom_fields: [] }); await verification;
    assert.equal(instance.page.data.password, '••••••••');
    assert.equal(instance.page.revealPasswords.value, false);
  } finally { instance.stop(); }
});

test('hiding a verified editor does not erase a newly entered replacement password', async () => {
  const instance = editor({ get: async () => ({ id: 9, category: 'account', title: '账号', data: { password: '••••••••' }, images: [], custom_fields: [] }), reminders: async () => [], reveal: async () => ({ data: { password: 'old-secret' }, custom_fields: [] }) });
  try {
    await instance.hooks.load({ id: '9' }); await instance.page.verify('test');
    instance.page.data.password = 'replacement-secret'; instance.page.toggleReveal();
    assert.equal(instance.page.data.password, 'replacement-secret');
    assert.equal(instance.page.revealPasswords.value, false);
  } finally { instance.stop(); }
});

test('attachment selection rejects unsupported and oversized files and keeps the nine-file limit', async () => {
  const instance = editor({});
  try {
    await instance.hooks.load({});
    await instance.page.acceptFiles({ tempFilePaths: ['html', 'large', ...Array.from({ length: 10 }, (_, i) => `file-${i}`)], tempFiles: [{ name: 'bad.html', size: 1 }, { name: 'large.pdf', size: 10 * 1024 * 1024 + 1 }, ...Array.from({ length: 10 }, () => ({ name: 'demo.txt', size: 4 }))] }, false);
    assert.equal(instance.page.pendingImages.value.length, 9);
    assert.ok(instance.messages.some(value => value.includes('10MB')));
    assert.ok(instance.messages.some(value => value.includes('仅支持')));
    assert.ok(!instance.page.pendingImages.value.includes('html'));
  } finally { instance.stop(); }
});

test('individual attachment retry preserves its request id and leaves other pending files alone', async () => {
  const ids = [];
  let failed = true;
  const instance = editor({
    create: async () => ({ id: 9 }),
    uploadImage: async (id, path, requestId, progress) => {
      ids.push(requestId); progress(40);
      if (failed) { failed = false; throw new Error('上传中断'); }
      return { id: 7, file_name: path, url: path };
    },
  });
  try {
    await instance.hooks.load({});
    instance.page.title.value = '附件资料';
    instance.page.pendingImages.value = ['first', 'second'];
    await instance.page.save();
    assert.equal(instance.page.fileStates.first.progress, 40);
    assert.equal(instance.page.fileStates.first.error, '上传中断');
    await instance.page.retryFile('first');
    assert.equal(ids[0], ids[1]);
    assert.deepEqual(Array.from(instance.page.pendingImages.value), ['second']);
    assert.equal(instance.page.savedImages.value.length, 1);
  } finally { instance.stop(); }
});

test('retry after second upload fails keeps item and successful first upload', async () => {
  let created = 0;
  const uploads = [];
  let fail = true;
  const instance = editor({
    create: async () => ({ id: ++created }), update: async id => ({ id }),
    uploadImage: async (id, path) => {
      uploads.push(path);
      if (path === 'second' && fail) { fail = false; throw new Error('断网'); }
      return { id: uploads.length, file_name: path, url: path };
    },
  });
  try {
    await instance.hooks.load({});
    instance.page.title.value = '保单';
    instance.page.pendingImages.value = ['first', 'second'];
    await instance.page.save();
    await instance.page.save();
    assert.equal(created, 1);
    assert.deepEqual(uploads, ['first', 'second', 'second']);
    assert.equal(instance.page.pendingImages.value.length, 0);
  } finally { instance.stop(); }
});

test('removing an existing image then leaving does not call delete API', async () => {
  let removed = 0;
  const instance = editor({
    get: async () => ({ id: 9, category: 'insurance', title: '保单', data: {}, images: [{ id: 4 }] }),
    reminders: async () => [], removeImage: async () => removed++,
  });
  try {
    await instance.hooks.load({ id: '9' });
    await instance.page.removeSavedImage(instance.page.savedImages.value[0]);
    await vue.nextTick();
    assert.equal(removed, 0);
    assert.equal(instance.hooks.back(), true);
    assert.ok(instance.messages.includes('内容尚未保存'));
  } finally { instance.stop(); }
});

test('repeated save while a request is pending creates only one item', async () => {
  let created = 0;
  const completions = [];
  const instance = editor({ create: () => { created++; return new Promise(resolve => completions.push(resolve)); } });
  try {
    await instance.hooks.load({});
    instance.page.title.value = '保单';
    const saving = instance.page.save();
    const repeated = instance.page.save();
    completions.forEach(resolve => resolve({ id: 9 }));
    await Promise.all([saving, repeated]);
    assert.equal(created, 1);
  } finally { instance.stop(); }
});

test('image deletion is committed on save and is not repeated after reminder failure', async () => {
  let removed = 0;
  let attempts = 0;
  const instance = editor({
    get: async () => ({ id: 9, category: 'insurance', title: '保单', data: {}, images: [{ id: 4 }] }),
    reminders: async () => [], update: async id => ({ id }), removeImage: async () => removed++,
    saveReminder: async () => { if (++attempts === 1) throw new Error('提醒失败'); return { id: 7 }; },
  });
  try {
    await instance.hooks.load({ id: '9' });
    await instance.page.removeSavedImage(instance.page.savedImages.value[0]);
    instance.page.addReminder.value = true;
    instance.page.reminderDate.value = '2030-01-01';
    await instance.page.save();
    assert.equal(removed, 1);
    assert.ok(instance.page.saveError.value.includes('部分操作未完成'));
    await instance.page.save();
    assert.equal(removed, 1);
    assert.equal(instance.page.reminderId.value, 7);
    assert.equal(instance.page.saveError.value, '');
  } finally { instance.stop(); }
});

test('lost create response reuses original request then applies edited form to replayed item', async () => {
  const creates = [];
  const updates = [];
  const instance = editor({
    create: async payload => {
      creates.push(JSON.parse(JSON.stringify(payload)));
      if (creates.length === 1) throw new Error('response lost after creation');
      return { id: 9, replayed: true };
    },
    update: async (id, payload) => { updates.push({ id, payload }); return { id }; },
  });
  try {
    await instance.hooks.load({});
    instance.page.title.value = '首次提交';
    await instance.page.save();
    instance.page.title.value = '重试前修改';
    await instance.page.save();
    assert.ok(creates[0].request_id);
    assert.equal(creates[0].request_id, creates[1].request_id);
    assert.equal(creates[1].title, '首次提交');
    assert.equal(updates.length, 1);
    assert.equal(updates[0].id, 9);
    assert.equal(updates[0].payload.title, '重试前修改');
  } finally { instance.stop(); }
});

test('editing and reordering custom fields keeps masked values until verification', async () => {
  const updates = [];
  const instance = editor({
    get: async () => ({ id: 9, category: 'insurance', title: '保单', data: {}, images: [], custom_fields: [
      { id: 'secret', label: '口令', kind: 'hidden', value: '••••••••' }, { id: 'text', label: '说明', kind: 'text', value: '内容' },
    ] }), reminders: async () => [],
    update: async (id, payload) => { updates.push(payload); return { id }; },
  });
  try {
    await instance.hooks.load({ id: '9' });
    instance.page.moveField(0, 1);
    instance.page.title.value = '更新名称';
    instance.page.changeKind(instance.page.customFields.value[1], 0);
    assert.equal(instance.page.customFields.value[1].kind, 'hidden');
    await instance.page.save();
    assert.equal(updates[0].custom_fields[1].id, 'secret');
    assert.equal(updates[0].custom_fields[1].value, '••••••••');
  } finally { instance.stop(); }
});

test('copy requires verification of hidden values and excludes attachments and reminders', async () => {
  const creates = [];
  const instance = editor({
    get: async () => ({ id: 9, category: 'insurance', title: '保单', data: {}, images: [{ id: 4 }], custom_fields: [{ id: 's', label: '口令', kind: 'hidden', value: '••••••••' }] }),
    reveal: async () => ({ data: {}, custom_fields: [{ id: 's', label: '口令', kind: 'hidden', value: 'verified-secret' }] }),
    create: async payload => { creates.push(payload); return { id: 10 }; },
  });
  try {
    await instance.hooks.load({ copy: '9' });
    assert.equal(instance.page.savedImages.value.length, 0);
    assert.equal(instance.page.addReminder.value, false);
    await instance.page.save();
    assert.equal(creates.length, 0);
    assert.equal(instance.page.showVerification.value, true);
    await instance.page.verify('fixture');
    await instance.page.save();
    assert.equal(creates.length, 1);
    assert.equal(creates[0].custom_fields[0].value, 'verified-secret');
  } finally { instance.stop(); }
});

test('editing a record leaves all its existing reminders unchanged', async () => {
  const ids = [];
  const instance = editor({
    get: async () => ({ id: 9, category: 'insurance', title: '保单', data: {}, images: [] }),
    reminders: async () => [{ id: 7, item_id: 9 }, { id: 8, item_id: 9 }],
    update: async id => ({ id }), saveReminder: async (_, id) => { ids.push(id); return { ok: true }; },
  });
  try {
    await instance.hooks.load({ id: '9' });
    await instance.page.save();
    await instance.page.save();
    assert.deepEqual(ids, []);
    assert.equal(instance.page.linkedReminderCount.value, 2);
  } finally { instance.stop(); }
});

test('retry before create reaches the server still applies the edited form', async () => {
  let failed=true;const updates=[];
  const instance=editor({create:async()=>{if(failed){failed=false;throw new Error('断网');}return {id:9};},update:async(id,payload)=>{updates.push(payload);return {id};}});
  try {
    await instance.hooks.load({});instance.page.title.value='初稿';await instance.page.save();
    instance.page.title.value='重试前修改';await instance.page.save();
    assert.equal(updates[0]?.title,'重试前修改');
  }finally{instance.stop();}
});

test('retry of a new linked reminder reuses its request and applies later changes', async () => {
  let failed=true;const creates=[],updates=[];
  const instance=editor({create:async()=>({id:9}),update:async id=>({id}),saveReminder:async(payload,id)=>{
    if(id){updates.push(payload);return {ok:true};}creates.push(payload);if(failed){failed=false;throw new Error('断网');}return {id:7};
  }});
  try{
    await instance.hooks.load({});const p=instance.page;p.title.value='初稿';p.addReminder.value=true;p.reminderDate.value='2030-01-01';await p.save();
    p.reminderDate.value='2030-02-01';await p.save();
    assert.equal(creates[0].request_id,creates[1].request_id);assert.equal(updates[0]?.event_date,'2030-02-01');
  }finally{instance.stop();}
});

test('all eight real templates preserve every filled field through save',async()=>{
  for(const category of ['insurance','account','document','anniversary','matter','note','contract','card']){
    let payload;const i=editor({create:async value=>{payload=value;return {id:9};}});
    try{await i.hooks.load({category});const p=i.page;p.title.value='模板验收';p.addReminder.value=false;p.expanded.value=true;
      for(const field of p.currentFields.value)p.data[field.key]=field.type==='date'?'2030-01-01':field.type==='number'?'123':field.key==='website'?'https://example.test':'模拟字段值';
      await p.save();assert.equal(payload.category,category);assert.equal(Object.keys(payload.data).length,p.currentFields.value.length);
    }finally{i.stop();}
  }
});

test('type switching asks before discarding template fields and preserves custom fields and files',async()=>{
  const i=editor({});try{await i.hooks.load({});const p=i.page;p.data.company='原公司';p.customFields.value=[{id:'x',label:'保留',kind:'text',value:'保留内容'}];p.pendingImages.value=['keep-file'];
    p.changeCategory(1);assert.equal(p.category.value,'insurance');i.dialogs.at(-1).success({confirm:false});assert.equal(p.data.company,'原公司');
    p.changeCategory(1);i.dialogs.at(-1).success({confirm:true});assert.equal(p.category.value,'account');assert.equal(p.data.company,undefined);assert.equal(p.customFields.value[0].value,'保留内容');assert.equal(p.pendingImages.value[0],'keep-file');
  }finally{i.stop();}
});

test('invalid amount stays in the form and OCR failure still permits manual document save',async()=>{
  let calls=0;const i=editor({create:async()=>({id:++calls}),recognizeDocument:async()=>{throw new Error('无法识别');}});
  try{await i.hooks.load({});const p=i.page;p.title.value='测试';p.data.premium='-1';await p.save();assert.equal(calls,0);assert.equal(p.data.premium,'-1');assert.ok(p.fieldErrors.value.premium);
    delete p.data.premium;p.category.value='document';p.data.holder_name='手填姓名';await p.recognizeImage('fake-image');await p.save();assert.equal(calls,1);assert.equal(p.data.holder_name,'手填姓名');
  }finally{i.stop();}
});
