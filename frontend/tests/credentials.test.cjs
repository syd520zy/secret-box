const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const exportsForTest = {};
const code = ts.transpileModule(fs.readFileSync('src/utils/credentials.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
vm.runInNewContext(code, { exports: exportsForTest, crypto: require('node:crypto').webcrypto, URL });
const { generatePassword, passwordGroups, safeWebsite } = exportsForTest;

test('generated passwords respect length, alphabet and selected groups', () => {
  for (let index = 0; index < 50; index++) {
    const password = generatePassword(20, Object.values(passwordGroups));
    assert.equal(password.length, 20);
    for (const group of Object.values(passwordGroups)) assert.ok([...password].some(char => group.includes(char)));
    assert.ok([...password].every(char => Object.values(passwordGroups).join('').includes(char)));
  }
  assert.match(generatePassword(8, [passwordGroups.digits]), /^\d{8}$/);
});

test('invalid generator choices and executable URLs are rejected', () => {
  for (const length of [0, 7, 129, 10.5, NaN]) assert.throws(() => generatePassword(length, ['abc']));
  assert.throws(() => generatePassword(20, []));
  assert.throws(() => generatePassword(20, ['']));
  assert.equal(safeWebsite('javascript:alert(1)'), undefined);
  assert.equal(safeWebsite('data:text/html,test'), undefined);
  assert.equal(safeWebsite('https://example.test'), 'https://example.test/');
});
