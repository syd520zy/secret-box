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

test('expired upload sessions clear login and validation errors stay readable',async()=>{
  const source=fs.readFileSync('src/api.ts','utf8');const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const cleared=[],routes=[];const context={exports:{},require:()=>({API_BASE:'http://test'}),uni:{getStorageSync:()=>'',removeStorageSync:key=>cleared.push(key),reLaunch:options=>routes.push(options.url),uploadFile:options=>options.success({statusCode:401,data:JSON.stringify({detail:'登录已过期'})}),request:options=>options.success({statusCode:422,data:{detail:[{msg:'invalid'}]}})}};
  vm.runInNewContext(compiled,context);await assert.rejects(()=>context.exports.api.uploadImage(1,'demo'),error=>error.message==='登录已过期');assert.deepEqual(cleared,['token','user']);assert.deepEqual(routes,['/pages/login/login']);await assert.rejects(()=>context.exports.api.create({}),error=>error.message.includes('填写内容无效'));
});
