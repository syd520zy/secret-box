const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const moduleExports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/extraction.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:moduleExports});
const {extractRecords,parseFields,normalizeDate}=moduleExports;
test('device extraction splits mixed records and keeps explicit notes and password punctuation',()=>{
 const records=extractRecords('平台：测试邮箱\n账号：sample\n密码：keep:punctuation\n---\n房屋租赁合同\n甲方：测试甲方');
 assert.equal(records.length,2);assert.equal(records[0].category,'account');assert.equal(records[0].data.password,'keep:punctuation');assert.equal(records[1].data.party_a,'测试甲方');
 assert.equal(extractRecords('密码管理经验记录','note')[0].category,'note');
 assert.equal(extractRecords('平台,账号,密码\n邮箱,user,"pass:word,comma"')[0].data.password,'pass:word,comma');
});
test('device extraction preserves insurance history and validates contract and document dates',()=>{
 assert.equal(parseFields('保险名称：医疗险\n2024年保费：100元\n2025年保费：120元','insurance').data.payment_history.split('\n').length,2);
 const contract=parseFields('房屋租赁合同\n甲方：测试甲方\n租赁期限：2026年1月1日至2027年1月1日','contract').data;assert.equal(contract.start_date,'2026-01-01');assert.equal(contract.end_date,'2027-01-01');
 const doc=parseFields('往来港澳通行证\n姓名\n测试用户\n有效期至：2030年1月1日','document').data;assert.equal(doc.holder_name,'测试用户');assert.equal(doc.expiry_date,'2030-01-01');assert.equal(doc.issue_date,undefined);
 assert.equal(normalizeDate('2025-02-30'),'');assert.equal(parseFields('居民身份证\n有效期限：长期','document').data.expiry_date,'长期');
});
test('device extraction validates MRZ and does not invent PIN or expose raw card text in notes',()=>{
 const passport=parseFields('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10','document');assert.equal(passport.data.document_number,'L898902C3');assert.equal(passport.data.expiry_date,'2012-04-15');
 const bank=parseFields('开户银行：测试银行\n卡号：4111 1111 1111 1111','card');assert.equal(bank.data.number,'4111111111111111');assert.equal(bank.data.pin,undefined);assert.equal(bank.data.notes,undefined);assert.equal(bank.warnings.length,0);
});
test('OCR spacing between Chinese label characters does not discard recognized dates',()=>{
 const parsed=parseFields('居民 身份 证\n姓 名 : TEST\n有 效 期 至 : 2035-01-01','document');assert.equal(parsed.data.expiry_date,'2035-01-01');assert.equal(parsed.data.holder_name,'TEST');
});
