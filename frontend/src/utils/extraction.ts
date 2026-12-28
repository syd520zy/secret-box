import { type Category } from '../config';
export interface DraftAttachment { name: string; content_type: string; base64: string }
export interface IntakeDraft { category: Category; title: string; data: Record<string,string>; source: string; warnings: string[]; attachments: DraftAttachment[] }

// Labels and conservative parsing match the existing local backend extractor.
export const aliases:Record<Category,Record<string,string[]>>={
insurance:{company:['保险公司','承保公司'],policy_number:['保单号码','保单号'],policy_holder:['投保人'],insured_person:['被保险人'],beneficiary:['受益人'],premium:['年保费','保险费','保费'],coverage:['保险金额','保额'],insurance_type:['保险名称','产品名称','险种'],start_date:['生效日期','保险起期'],end_date:['保险止期','保障到期日'],renewal_date:['下次缴费日期','续费日期']},
card:{bank:['开户银行','发卡银行','银行名称'],holder_name:['持卡人','姓名'],number:['银行卡号','卡号'],expiry:['有效期','VALID THRU']},
document:{document_type:['证件类型'],document_number:['证件号码','公民身份号码','身份证号码','证号','护照号码','护照号','社会保障号码','驾驶证号'],holder_name:['持有人','姓名','所有人','Name'],issue_authority:['签发机关','签发地','发证机关'],issue_date:['签发日期','初次领证日期'],expiry_date:['检验有效期至','有效期至','有效期限','失效日期','Date of expiry'],birth_date:['出生日期','出生','Date of birth'],sex:['性别','Sex'],ethnicity:['民族'],nationality:['国籍','Nationality'],address:['住址','住所','地址'],vehicle_plate:['号牌号码'],vehicle_type:['车辆类型','准驾车型'],vin:['车辆识别代号','VIN']},
contract:{contract_type:['合同类型'],number:['合同编号'],party_a:['甲方','出租人','出租方'],party_b:['乙方','承租人','承租方'],subject:['标的','房屋地址','租赁地址','房屋坐落'],amount:['合同金额','租金','总价款','总金额'],deposit:['押金','保证金'],payment_cycle:['付款方式','付款周期','支付方式'],signed_date:['签订日期','签署日期'],start_date:['开始日期','起始日期'],end_date:['结束日期','终止日期','到期日期']},
account:{platform:['平台','网站','软件','名称'],username:['账号','帐号','用户名','邮箱'],password:['密码','口令'],website:['网址','URL'],two_factor:['恢复码','二次验证'],bound_contact:['绑定手机','绑定邮箱']},
anniversary:{person:['人物','姓名','关联人物'],date:['日期','生日','纪念日']},matter:{matter_type:['事项类型'],owner:['负责人'],deadline:['截止日期','截止时间'],contact:['联系人'],steps:['办理步骤']},note:{}};
const datePattern='(?:19|20)\\d{2}[年./-]\\d{1,2}[月./-]\\d{1,2}日?';
export function normalizeDate(value:string){
 const match=value.match(new RegExp(datePattern));if(!match)return '';
 const [y,m,d]=match[0].match(/\d+/g)!.map(Number),date=new Date(Date.UTC(y,m-1,d));
 return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d?`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`:'';
}
export function detectCategory(text:string):Category{
 text=text.replace(/([\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])/g,'$1');
 if(/保险|保单|保费/.test(text))return 'insurance';if(/合同|甲方|乙方|出租人|承租人/.test(text))return 'contract';
 if(/银行卡|开户银行|卡号|VALID THRU/i.test(text))return 'card';if(/身份证|证件号码|护照|通行证|驾驶证|行驶证|社会保障|P</.test(text))return 'document';
 if(/密码|账号|帐号/.test(text))return 'account';if(/生日|纪念日/.test(text))return 'anniversary';return 'note';
}
function checkDigit(value:string){return String([...value].reduce((sum,c,i)=>sum+((/[0-9]/.test(c)?Number(c):/[A-Z]/.test(c)?c.charCodeAt(0)-55:0)*[7,3,1][i%3]),0)%10);}
function mrz(lines:string[],data:Record<string,string>,warnings:string[]){
 const rows=lines.filter(s=>/^[A-Za-z0-9<\s]{30,50}$/.test(s)).map(s=>s.toUpperCase().replace(/\s/g,''));
 for(let i=0;i<rows.length-1;i++){
  const first=rows[i],second=rows[i+1];let number='',expiry='',holder='';
  if(first.startsWith('P<')&&first.length===44&&second.length===44){
   if(checkDigit(second.slice(0,9))!==second[9]||checkDigit(second.slice(13,19))!==second[19]||checkDigit(second.slice(21,27))!==second[27]){warnings.push('机读区校验未通过，请对照原图填写');return;}
   number=second.slice(0,9);expiry=second.slice(21,27);holder=first.slice(5);data.document_type||='护照';data.nationality||=second.slice(10,13);
  }else if(first.length===30&&/^[IAC]/.test(first)&&second.length===30&&rows[i+2]?.length===30){
   if(checkDigit(first.slice(5,14))!==first[14]||checkDigit(second.slice(8,14))!==second[14]){warnings.push('机读区校验未通过，请对照原图填写');return;}
   number=first.slice(5,14);expiry=second.slice(8,14);holder=rows[i+2];
  }
  if(number){data.document_number||=number.replace(/</g,'');data.holder_name||=holder.replace(/</g,' ').trim().replace(/\s+/g,' ');const date=normalizeDate(`20${expiry.slice(0,2)}-${expiry.slice(2,4)}-${expiry.slice(4)}`);if(date)data.expiry_date||=date;return;}
 }
}
export function parseFields(text:string,category:Category){
 text=text.replace(/([\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])/g,'$1');
 const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),data:Record<string,string>={},warnings:string[]=[];
 for(const [key,labels] of Object.entries(aliases[category])){
  const sorted=[...labels].sort((a,b)=>b.length-a.length);
  for(const line of lines){const label=sorted.find(label=>line.toLowerCase().startsWith(label.toLowerCase())&&/^(?:\s*[：:]\s*|\s+)/.test(line.slice(label.length)));if(label){const value=line.slice(label.length).replace(/^\s*[：:]?\s*/,'');if(value){data[key]=value;break;}}}
  if(!data[key])for(let i=0;i<lines.length-1;i++)if(labels.includes(lines[i].replace(/[：:]$/,''))&&!Object.values(aliases[category]).flat().some(label=>lines[i+1].startsWith(label))){data[key]=lines[i+1];break;}
 }
 for(const key of Object.keys(data))if(key.endsWith('_date')||['date','deadline'].includes(key)){const date=normalizeDate(data[key]);if(date)data[key]=date;else if(category==='document'&&data[key].includes('长期'))data[key]='长期';else{delete data[key];warnings.push('有日期无法标准化，已保留在原文中');}}
 if(category==='card'){
  const matches=text.match(/(?<!\d)(?:\d[ -]?){15,19}(?!\d)/g)||[];
  const number=(data.number||(matches.length===1?matches[0]:'' )).replace(/[ -]/g,'');
  if(number){data.number=number;const sum=[...number].reverse().reduce((s,c,i)=>{const d=Number(c)*(i%2?2:1);return s+(d>9?d-9:d);},0);if(!/^\d{12,19}$/.test(number)||sum%10)warnings.push('银行卡号校验未通过，请核对原图');}
 }
 if(category==='document'){
  for(const name of ['居民身份证','往来港澳通行证','往来台湾通行证','护照','驾驶证','行驶证','社会保障卡'])if(text.includes(name)){data.document_type||=name;break;}
  const id=text.match(/(?<!\d)[1-9]\d{16}[\dXx](?!\d)/)?.[0].toUpperCase();
  if(id){data.document_number||=id;data.document_type||='居民身份证';const sum=[...id.slice(0,17)].reduce((s,c,i)=>s+Number(c)*[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2][i],0);if('10X98765432'[sum%11]!==id[17])warnings.push('身份证校验位不符，请核对');}
  mrz(lines,data,warnings);
  const validity=lines.find(s=>/有效期限|有效期/.test(s))||'',dates=validity.match(new RegExp(datePattern,'g'))||[];
  if(dates.length>=2){data.issue_date=normalizeDate(dates[0]!);data.expiry_date=normalizeDate(dates[1]!);}if(validity.includes('长期'))data.expiry_date='长期';
 }
 if(category==='insurance'){const history=lines.filter(s=>/20\d{2}/.test(s)&&/保费|缴费/.test(s));if(history.length)data.payment_history=history.join('\n');}
 if(category==='contract'){
  if(text.includes('租赁'))data.contract_type||='租赁合同';
  const duration=lines.find(s=>/租赁期限|合同期限|租期/.test(s))||'',dates=duration.match(new RegExp(datePattern,'g'))||[];
  if(dates.length>=2){data.start_date||=normalizeDate(dates[0]!);data.end_date||=normalizeDate(dates[1]!);}
  const clauses=lines.filter(s=>/续约|续租|解约|解除|违约|提前通知|退还|付款/.test(s));if(clauses.length)data.terms=clauses.join('\n');
 }
 if(category==='note')data.content=text;else if(!['account','document','card'].includes(category))data.notes=text;
 return {data,warnings};
}
export function csvRows(text:string,delimiter:string,strict=false){
 const rows:string[][]=[],row:string[]=[];let value='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(!quoted&&(c===delimiter||c==='\n')){row.push(value.replace(/\r$/,''));value='';if(c==='\n'){rows.push(row.splice(0));}}else value+=c;}
 if(strict&&quoted)throw new Error('表格引号未闭合，请检查源文件');
 if(value||row.length){row.push(value.replace(/\r$/,''));rows.push(row);}return rows;
}
export function extractRecords(input:string,hint='auto'):IntakeDraft[]{
 const text=input.trim();if(!text)return [];if(text.length>100000)throw new Error('文字超过 10 万字，请分批处理');
 const category=(hint==='auto'?detectCategory(text):hint) as Category;if(!(category in aliases))throw new Error('资料类型无效');
 const header=text.split('\n')[0],delimiter=header.includes('\t')?'\t':',';
 const rows=csvRows(text,delimiter),columns=rows[0]||[],known=Object.values(aliases[category]).flat();
 let blocks:string[];
 if(columns.filter(c=>known.includes(c.trim())).length>=2)blocks=rows.slice(1).filter(row=>row.some(Boolean)).map(row=>columns.map((label,i)=>`${label.trim()}：${row[i]||''}`).join('\n'));
 else {blocks=text.split(/\n\s*(?:---+|===+)\s*\n/);if(category==='account')blocks=blocks.flatMap(block=>block.split(/\n\s*\n|\n(?=(?:平台|网站|软件)\s*[：:])/));if(category==='insurance'&&(text.match(/^(?:保险名称|产品名称)\s*[：:]/gm)||[]).length>1)blocks=blocks.flatMap(block=>block.split(/\n(?=(?:保险名称|产品名称|保单号(?:码)?)\s*[：:])/));}
 const records=blocks.filter(s=>s.trim()).map(source=>{
  const actual=hint==='auto'?detectCategory(source):category,{data,warnings}=parseFields(source,actual);
  const title=(data.platform||data.insurance_type||data.contract_type||data.document_type||data.bank||source.split('\n')[0]).slice(0,100);
  return {category:actual,title,data,source,warnings:[...warnings,'本地规则提取，请逐项核对后保存'],attachments:[]};
 });
 if(records.length>100)throw new Error('候选资料超过 100 条，请分批处理');return records;
}
