const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('network failures become readable Error objects for list and upload', async () => {
  const source = fs.readFileSync('src/api.ts', 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const context = {
    exports: {}, require: () => ({ API_BASE: 'http://test' }),
    uni: {
      getStorageSync: () => '',
      request: options => options.fail({ errMsg: 'request:fail net::ERR_CONNECTION_REFUSED' }),
      uploadFile: options => options.fail({ errMsg: 'uploadFile:fail net::ERR_CONNECTION_REFUSED' }),
    },
  };
  vm.runInNewContext(compiled, context);
  for (const request of [() => context.exports.api.list(), () => context.exports.api.uploadImage(1, 'test.png')]) {
    await assert.rejects(request, error => typeof error.message === 'string' && error.message.length > 0);
  }
});
