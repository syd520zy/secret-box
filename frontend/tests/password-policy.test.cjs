const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const exported={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/password-policy.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exported});
test('account passwords require eight characters and all three groups, without restricting punctuation',()=>{
 for(const value of ['Admin#2026','Abcdefg!','Aa!12345','Aa!中😀123',...Array.from('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~',symbol=>'Abcdefg'+symbol)])assert.equal(exported.passwordError(value),'',JSON.stringify(value));
 for(const value of ['Aa!1234','abcdefg!','ABCDEFG!','Abcdefgh','Abcdefg1','Ab中中文123','Aa!1234 ','Aa!1234\n','Aa!1234\u200b','Aa!1234\u0000','Aa!1234\u00a0','Aa!'+ 'a'.repeat(126)])assert.ok(exported.passwordError(value),JSON.stringify(value));
});
