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
  const scope = vue.effectScope();
  const context = {
    exports: {},
    require(name) {
      if (name === 'vue') return vue;
      if (name.endsWith('.vue')) return {};
      if (name.endsWith('/utils/credentials')) {
        const exports = {};
        const code = ts.transpileModule(fs.readFileSync('src/utils/credentials.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
        vm.runInNewContext(code, { exports, crypto: require('node:crypto').webcrypto, URL });
        return exports;
      }
      if (name === '@dcloudio/uni-app') return {
        onLoad: fn => hooks.load = fn, onBackPress: fn => hooks.back = fn,
      };
      if (name.endsWith('/api')) return { api, fullImageUrl: url => url };
      if (name.endsWith('/config')) return { categories: { insurance: { name: '保险' } }, fields: { insurance: [] } };
      throw new Error(name);
    },
    uni: {
      setNavigationBarTitle() {}, showToast: value => messages.push(value.title),
      showModal: value => messages.push(value.title), navigateBack() {}, redirectTo() {},
    },
    setTimeout: fn => fn(),
  };
  vm.runInNewContext(compiled, context);
  const page = scope.run(() => context.exports.default.setup({}, { expose() {} }));
  return { page, hooks, messages, stop: () => scope.stop() };
}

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

test('updating a linked reminder keeps its id when the API returns only ok', async () => {
  const ids = [];
  const instance = editor({
    get: async () => ({ id: 9, category: 'insurance', title: '保单', data: {}, images: [] }),
    reminders: async () => [{ id: 7, item_id: 9, event_date: '2030-01-01', advance_days: 7, repeat_rule: 'yearly' }],
    update: async id => ({ id }), saveReminder: async (_, id) => { ids.push(id); return { ok: true }; },
  });
  try {
    await instance.hooks.load({ id: '9' });
    await instance.page.save();
    await instance.page.save();
    assert.deepEqual(ids, [7, 7]);
  } finally { instance.stop(); }
});
