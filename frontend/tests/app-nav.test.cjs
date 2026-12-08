const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const vue = require('vue');
const { parse, compileScript } = require('@vue/compiler-sfc');
const ts = require('typescript');

function navigation(route, dirty = false, previous) {
  const { descriptor } = parse(fs.readFileSync('src/components/AppNav.vue', 'utf8'));
  const code = ts.transpileModule(compileScript(descriptor, { id: 'nav-test', inlineTemplate: true }).content, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const visits = [], prompts = [];
  const context = { exports: {}, getCurrentPages: () => [...(previous ? [{ route: previous }] : []), { route }], uni: { navigateBack: () => visits.push('back'), redirectTo: value => visits.push(value.url), showModal: value => prompts.push(value) }, require(name) {
    if (name === 'vue') return vue;
    if (name.endsWith('.vue')) return { __esModule: true, default: {} };
    throw new Error(name);
  }};
  vm.runInNewContext(code, context);
  const render = context.exports.default.setup({ active: 'home', confirmLeave: dirty }, { expose() {} });
  const buttons = render({}, []).children[0].children;
  return { visits, prompts, home: () => buttons[0].props.onClick() };
}

test('the highlighted library tab returns from details and confirms unsaved edits', () => {
  const detail = navigation('pages/detail/detail');
  detail.home();
  assert.deepEqual(detail.visits, ['/pages/home/home']);
  const editor = navigation('pages/edit/edit', true);
  editor.home();
  assert.equal(editor.prompts.length, 1);
  assert.equal(editor.visits.length, 0);
  editor.prompts[0].success({ confirm: false });
  assert.equal(editor.visits.length, 0);
  editor.prompts[0].success({ confirm: true });
  assert.deepEqual(editor.visits, ['/pages/home/home']);
  const home = navigation('pages/home/home');
  home.home();
  assert.equal(home.visits.length, 0);
});

test('returns to the existing filtered library instance', () => {
  const detail = navigation('pages/detail/detail', false, 'pages/home/home');
  detail.home();
  assert.deepEqual(detail.visits, ['back']);
});
