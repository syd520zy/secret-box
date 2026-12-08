const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const vue = require('vue');
const { parse, compileScript } = require('@vue/compiler-sfc');
const ts = require('typescript');

function homePage(width) {
  const { descriptor } = parse(fs.readFileSync('src/pages/home/home.vue', 'utf8'));
  const code = ts.transpileModule(compileScript(descriptor, { id: 'home-test' }).content, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const navigation = [];
  const context = { exports: {}, uni: { getSystemInfoSync: () => ({ windowWidth: width }), navigateTo: value => navigation.push(value.url) }, require(name) {
    if (name === 'vue') return vue;
    if (name.endsWith('.vue')) return {};
    if (name.endsWith('/api')) return { api: {}, getUser: () => ({ username: 'test' }) };
    if (name.endsWith('/config')) return { categories: {} };
    if (name.endsWith('/utils/search')) return { matchesSearch: () => true };
    if (name === '@dcloudio/uni-app') return { onShow() {} };
    throw new Error(name);
  }};
  vm.runInNewContext(code, context);
  return { page: context.exports.default.setup({}, { expose() {} }), navigation };
}

test('mobile and desktop item rows open the detail page, while bulk selection stays in the list', () => {
  for (const width of [390, 1440]) {
    const { page, navigation } = homePage(width);
    page.openItem({ id: 7 });
    assert.deepEqual(navigation, ['/pages/detail/detail?id=7']);
    page.bulk.value = true;
    page.openItem({ id: 8 });
    assert.deepEqual(navigation, ['/pages/detail/detail?id=7']);
    assert.deepEqual(Array.from(page.selectedIds.value), [8]);
  }
});

test('favorites preserve the selected category and keyword', () => {
  const { page } = homePage(390);
  page.category.value = 'card';
  page.query.value = 'bank';
  page.favorites();
  assert.equal(page.category.value, 'card');
  assert.equal(page.organization.value, 'favorites');
  assert.equal(page.query.value, 'bank');
});
