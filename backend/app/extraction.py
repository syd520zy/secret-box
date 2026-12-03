"""Local, conservative field extraction. The caller always confirms drafts."""
import re
from datetime import date

ALIASES = {
    'insurance': {'company':['保险公司','承保公司'], 'policy_number':['保单号码','保单号'], 'policy_holder':['投保人'], 'insured_person':['被保险人'], 'beneficiary':['受益人'], 'premium':['年保费','保险费','保费'], 'coverage':['保险金额','保额'], 'insurance_type':['保险名称','产品名称','险种'], 'start_date':['生效日期','保险起期'], 'end_date':['保险止期','保障到期日'], 'renewal_date':['下次缴费日期','续费日期']},
    'card': {'bank':['开户银行','发卡银行','银行名称'], 'holder_name':['持卡人','姓名'], 'number':['银行卡号','卡号'], 'expiry':['有效期','VALID THRU']},
    'document': {'document_type':['证件类型'], 'document_number':['证件号码','公民身份号码','身份证号码','证号','护照号码','护照号','社会保障号码','驾驶证号'], 'holder_name':['持有人','姓名','所有人','Name'], 'issue_authority':['签发机关','签发地','发证机关'], 'issue_date':['签发日期','初次领证日期'], 'expiry_date':['检验有效期至','有效期至','有效期限','失效日期','Date of expiry'], 'birth_date':['出生日期','出生','Date of birth'],'sex':['性别','Sex'],'ethnicity':['民族'],'nationality':['国籍','Nationality'], 'address':['住址','住所','地址'], 'vehicle_plate':['号牌号码'], 'vehicle_type':['车辆类型','准驾车型'], 'vin':['车辆识别代号','VIN']},
    'contract': {'contract_type':['合同类型'], 'number':['合同编号'], 'party_a':['甲方','出租人','出租方'], 'party_b':['乙方','承租人','承租方'], 'subject':['标的','房屋地址','租赁地址','房屋坐落'], 'amount':['合同金额','租金','总价款','总金额'], 'deposit':['押金','保证金'], 'payment_cycle':['付款方式','付款周期','支付方式'], 'signed_date':['签订日期','签署日期'], 'start_date':['开始日期','起始日期'], 'end_date':['结束日期','终止日期','到期日期']},
    'account': {'platform':['平台','网站','软件','名称'], 'username':['账号','帐号','用户名','邮箱'], 'password':['密码','口令'], 'website':['网址','URL'], 'two_factor':['恢复码','二次验证'], 'bound_contact':['绑定手机','绑定邮箱']},
    'anniversary': {'person':['人物','姓名','关联人物'], 'date':['日期','生日','纪念日']},
    'matter': {'matter_type':['事项类型'], 'owner':['负责人'], 'deadline':['截止日期','截止时间'], 'contact':['联系人'], 'steps':['办理步骤']},
    'note': {},
}
DATE = r'(?:19|20)\d{2}[年./-]\d{1,2}[月./-]\d{1,2}日?'


def normalize_date(value):
    match = re.search(DATE, value)
    if not match: return ''
    numbers = re.findall(r'\d+', match.group())
    try: return date(*map(int, numbers)).isoformat()
    except ValueError: return ''


def check_digit(text):
    values = [int(c) if c.isdigit() else ord(c)-55 if 'A' <= c <= 'Z' else 0 for c in text]
    return str(sum(value * (7,3,1)[i % 3] for i,value in enumerate(values)) % 10)


def mrz_fields(lines):
    rows = [re.sub(r'\s','',s.upper()) for s in lines if re.fullmatch(r'[A-Za-z0-9<\s]{30,50}', s)]
    for index, row in enumerate(rows):
        if row.startswith('P<') and len(row) == 44 and index+1 < len(rows) and len(rows[index+1]) == 44:
            other = rows[index+1]
            valid = check_digit(other[:9]) == other[9] and check_digit(other[13:19]) == other[19] and check_digit(other[21:27]) == other[27]
            if not valid: return {}, ['机读区校验未通过，请对照原图填写证件号码和日期']
            expiry = '20'+other[21:23]+'-'+other[23:25]+'-'+other[25:27]
            try: date.fromisoformat(expiry)
            except ValueError: return {}, ['机读区日期无效']
            return {'document_type':'护照','document_number':other[:9].replace('<',''),'holder_name':' '.join(row[5:].replace('<',' ').split()),'nationality':other[10:13],'expiry_date':expiry}, []
        if len(row) == 30 and row[0] in 'IAC' and index+2 < len(rows) and len(rows[index+1]) == len(rows[index+2]) == 30:
            other = rows[index+1]
            if check_digit(row[5:14]) != row[14] or check_digit(other[8:14]) != other[14]:
                return {}, ['机读区校验未通过，请对照原图填写']
            expiry = '20'+other[8:10]+'-'+other[10:12]+'-'+other[12:14]
            try: date.fromisoformat(expiry)
            except ValueError: return {}, ['机读区日期无效']
            return {'document_number':row[5:14].replace('<',''),'holder_name':' '.join(rows[index+2].replace('<',' ').split()),'expiry_date':expiry}, []
    return {}, []


def detect_category(text):
    if re.search(r'保险|保单|保费',text): return 'insurance'
    if re.search(r'合同|甲方|乙方|出租人|承租人',text): return 'contract'
    if re.search(r'银行卡|开户银行|卡号|VALID THRU',text,re.I): return 'card'
    if re.search(r'身份证|证件号码|护照|通行证|驾驶证|行驶证|社会保障|P<',text): return 'document'
    if re.search(r'密码|账号|帐号',text): return 'account'
    if re.search(r'生日|纪念日',text): return 'anniversary'
    return 'note'


def parse_fields(text, category):
    lines = [s.strip() for s in text.splitlines() if s.strip()]
    data, warnings = {}, []
    for key, aliases in ALIASES.get(category,{}).items():
        for line in lines:
            pattern = r'^(?:'+ '|'.join(map(re.escape, sorted(aliases,key=len,reverse=True))) +r')\s*[：:]?\s+(.+)$'
            # A colon is a reliable boundary, including when there is no space.
            pattern_colon = r'^(?:'+ '|'.join(map(re.escape, sorted(aliases,key=len,reverse=True))) +r')\s*[：:]\s*(.+)$'
            match = re.match(pattern_colon,line,re.I) or re.match(pattern,line,re.I)
            if match:
                data[key] = match[1].strip(); break
        if key not in data:
            for index,line in enumerate(lines):
                if line.rstrip('：:') in aliases and index+1<len(lines):
                    following = lines[index+1]
                    if not any(following.startswith(label) for group in ALIASES.get(category,{}).values() for label in group):
                        data[key]=following;break
    for key in list(data):
        if key.endswith('_date') or key in {'date','deadline'}:
            value = normalize_date(data[key])
            if value: data[key] = value
            elif '长期' in data[key] and category == 'document': data[key] = '长期'
            else: del data[key]; warnings.append('有日期无法标准化，已保留在原文中')
    if category == 'card':
        number = re.sub(r'[ -]','',data.get('number',''))
        if not number:
            found = re.findall(r'(?<!\d)(?:\d[ -]?){15,19}(?!\d)',text)
            if len(found) == 1: number = re.sub(r'\D','',found[0])
        if number:
            data['number'] = number
            digits = [int(c) for c in number] if number.isdigit() else []
            total = sum((d*2-9 if d*2>9 else d*2) if i%2 else d for i,d in enumerate(reversed(digits)))
            if not 12 <= len(digits) <= 19 or total % 10: warnings.append('银行卡号校验未通过，请核对原图')
    if category == 'document':
        for name in ['居民身份证','往来港澳通行证','往来台湾通行证','护照','驾驶证','行驶证','社会保障卡']:
            if name in text: data.setdefault('document_type', name); break
        national_id = re.search(r'(?<!\d)[1-9]\d{16}[\dXx](?!\d)', text)
        if national_id:
            number = national_id[0].upper(); data.setdefault('document_number',number)
            if 'document_type' not in data: data['document_type'] = '居民身份证'
            weights = [7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2]
            if '10X98765432'[sum(int(n)*w for n,w in zip(number[:17],weights))%11] != number[-1]: warnings.append('身份证校验位不符，请核对')
        mrz, problems = mrz_fields(lines); warnings.extend(problems)
        for key,value in mrz.items(): data.setdefault(key,value)
        validity = next((s for s in lines if re.search(r'有效期限|有效期',s)), '')
        dates = re.findall(DATE,validity)
        if len(dates) >= 2: data.update(issue_date=normalize_date(dates[0]), expiry_date=normalize_date(dates[1]))
        if '长期' in validity: data['expiry_date'] = '长期'
    if category == 'insurance':
        history = [s for s in lines if re.search(r'20\d{2}',s) and re.search(r'保费|缴费',s)]
        if history: data['payment_history'] = '\n'.join(history)
    if category == 'contract':
        if '租赁' in text: data.setdefault('contract_type','租赁合同')
        duration = next((s for s in lines if re.search(r'租赁期限|合同期限|租期',s)), '')
        dates = re.findall(DATE,duration)
        if len(dates) >= 2: data.setdefault('start_date',normalize_date(dates[0])); data.setdefault('end_date',normalize_date(dates[1]))
        clauses = [s for s in lines if re.search(r'续约|续租|解约|解除|违约|提前通知|退还|付款',s)]
        if clauses: data['terms'] = '\n'.join(clauses)
    if category == 'note': data['content'] = text
    # Keep unparsed content so nothing is silently lost.
    elif text and category not in {'account','document','card'}: data['notes'] = text
    return data, warnings


def extract_records(text, category='auto'):
    text = text.strip()
    if not text: return []
    automatic = category == 'auto'
    category = detect_category(text) if automatic else category
    import csv
    import io
    header = text.splitlines()[0]
    delimiter = '\t' if '\t' in header else ','
    aliases = {label:key for key,labels in ALIASES.get(category,{}).items() for label in labels}
    columns = next(csv.reader([header],delimiter=delimiter))
    if sum(column.strip() in aliases for column in columns)>=2:
        records=[]
        for row in csv.reader(io.StringIO(text),delimiter=delimiter):
            if row == columns: continue
            if not any(row): continue
            labeled='\n'.join(f'{column.strip()}：{value}' for column,value in zip(columns,row))
            data,warnings=parse_fields(labeled,category)
            if len(row)!=len(columns): warnings.append('本行列数与表头不一致，请核对原文')
            title=data.get('platform') or data.get('bank') or data.get('holder_name') or f'导入资料 {len(records)+1}'
            records.append({'category':category,'title':title[:100],'data':data,'source':labeled,'warnings':warnings,'attachments':[]})
        return records
    boundary = r'\n\s*(?:---+|===+)\s*\n'
    blocks = re.split(boundary,text)
    if category == 'account': blocks = re.split(r'\n\s*\n|\n(?=(?:平台|网站|软件)\s*[：:])',text)
    if category == 'insurance': blocks = re.split(r'\n(?=(?:保险名称|产品名称|保单号(?:码)?)\s*[：:])',text) if len(re.findall(r'^(?:保险名称|产品名称)\s*[：:]',text,re.M))>1 else blocks
    results = []
    for block in blocks:
        if not block.strip(): continue
        actual = detect_category(block) if automatic else category
        data, warnings = parse_fields(block,actual)
        title = data.get('platform') or data.get('insurance_type') or data.get('contract_type') or data.get('document_type') or data.get('bank') or block.splitlines()[0]
        results.append({'category':actual,'title':title[:100],'data':data,'source':block,'warnings':warnings,'attachments':[]})
    return results
