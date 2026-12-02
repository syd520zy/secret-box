const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const vue = require('vue');
const { parse, compileScript } = require('@vue/compiler-sfc');
const ts = require('typescript');

function detail(clipboard, overrides = {}) {
  const { descriptor } = parse(fs.readFileSync('src/components/ItemDetail.vue', 'utf8'));
  const code = ts.transpileModule(compileScript(descriptor, { id: 'detail-test' }).content, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const messages = [];
  const hooks = {};
  const scope = vue.effectScope();
  const context = { exports: {}, window: { open() {} }, uni: { setClipboardData: clipboard, showToast: value => messages.push(value.title) }, require(name) {
    if (name === 'vue') return vue;
    if (name === '@dcloudio/uni-app') return { onHide: fn => hooks.hide = fn };
    if (name.endsWith('.vue')) return {};
    if (name.endsWith('/api')) return { api: {
      get: async () => ({ id: 9, category: 'account', data: { password: '••••••••' }, custom_fields: [], images: [], is_owner: true }),
      family: async () => [], folders: async () => [], reminders: async () => [],
      reveal: async () => ({ id: 9, category: 'account', data: { password: 'verified-secret' }, custom_fields: [] }),
      ...overrides,
    }, fullImageUrl: value => value };
    if (name.endsWith('/config')) return { categories: { account: { name: '账号' } }, fields: { account: [] } };
    if (name.endsWith('/utils/credentials')) return { isSensitive: (_, key) => key === 'password', safeWebsite: () => undefined };
    if (name.endsWith('/utils/attachments')) return { isImage: () => false, fileSize: () => '' };
    throw new Error(name);
  }};
  vm.runInNewContext(code, context);
  const page = scope.run(() => context.exports.default.setup({ itemId: 9 }, { expose() {}, emit() {} }));
  return { page, messages, hooks, stop: () => scope.stop() };
}

test('sensitive copy waits for verification and never copies the mask', async () => {
  const copied = [];
  const instance = detail(options => copied.push(options.data));
  try {
    await instance.page.loadItem();
    instance.page.copyField('password', '••••••••', true);
    assert.equal(copied.length, 0);
    await instance.page.verify('test');
    assert.deepEqual(copied, ['verified-secret']);
    instance.page.reveal();
    assert.equal(instance.page.item.value.data.password, '••••••••');
  } finally { instance.stop(); }
});

test('clipboard denial gives an actionable failure message', async () => {
  const instance = detail(options => options.fail?.());
  try {
    instance.page.copyField('name', '模拟资料');
    assert.ok(instance.messages.some(message => message.includes('复制失败')));
  } finally { instance.stop(); }
});

test('leaving details remasks secrets and ignores a late verification response', async () => {
  let complete;
  const instance = detail(() => {}, { reveal: () => new Promise(resolve => complete = resolve) });
  try {
    await instance.page.loadItem();
    const verification = instance.page.verify('test');
    instance.hooks.hide();
    complete({ id: 9, category: 'account', data: { password: 'late-secret' }, custom_fields: [] });
    await verification;
    assert.equal(instance.page.item.value.data.password, '••••••••');
    assert.equal(instance.page.revealPassword.value, false);
    instance.page.item.value.data.password = 'visible-secret';
    instance.page.revealPassword.value = true; instance.hooks.hide();
    assert.equal(instance.page.item.value.data.password, '••••••••');
  } finally { instance.stop(); }
});

test('restoring from a direct trash detail link returns to the trash page', () => {
  const { descriptor } = parse(fs.readFileSync('src/pages/detail/detail.vue', 'utf8'));
  const code = ts.transpileModule(compileScript(descriptor, { id: 'detail-route-test' }).content, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const navigation = [];
  let onLoad;
  const context = { exports: {}, getCurrentPages: () => [{}], uni: {
    navigateBack: () => navigation.push('back'), redirectTo: value => navigation.push(value.url),
  }, require(name) {
    if (name === 'vue') return vue;
    if (name.endsWith('.vue')) return {};
    if (name === '@dcloudio/uni-app') return { onLoad: fn => { onLoad = fn; }, onShow() {} };
    throw new Error(name);
  }};
  vm.runInNewContext(code, context);
  const page = context.exports.default.setup({}, { expose() {} });
  onLoad({ id: '9', deleted: '1', returnState: 'trash' });
  page.changed();
  assert.deepEqual(navigation, ['/pages/storage/storage?state=trash']);
});
