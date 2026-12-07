const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
test('a gateway outage on public sharing gives a readable retry error without account cookies',async()=>{
 const source=ts.transpileModule(fs.readFileSync('src/utils/temporary-share.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exported={},requests=[];vm.runInNewContext(source,{exports:exported,require:name=>name.endsWith('vault-crypto')?{importKey:async()=>({})}:{},fetch:async(url,options)=>{requests.push(options);return {ok:false,status:502,json:async()=>{throw new SyntaxError('Unexpected token <');}};}});
 await assert.rejects(()=>exported.receiveTemporaryShare('fixture','synthetic-key'),error=>error.message==='分享服务暂时不可用，请稍后重试');assert.equal(requests[0].credentials,'omit');assert.equal(requests[0].cache,'no-store');assert.equal(requests[0].referrerPolicy,'no-referrer');
});
