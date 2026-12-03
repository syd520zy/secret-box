from app.extraction import extract_records, parse_fields


def test_bank_number_and_history_do_not_invent_values():
    fields, warnings = parse_fields('开户银行：测试银行\n卡号：4111 1111 1111 1111\n持卡人：测试用户', 'card')
    assert fields['number'] == '4111111111111111'
    assert 'pin' not in fields and 'cvv' not in fields
    fields, _ = parse_fields('保险名称：测试医疗险\n2024年保费：100元\n2025年保费：120元', 'insurance')
    assert '2024' in fields['payment_history'] and '2025' in fields['payment_history']


def test_accounts_are_split_without_splitting_password_punctuation():
    records = extract_records('平台：邮箱\n账号：test@example.invalid\n密码：abc:def!\n\n平台：论坛\n账号：test2\n密码：second:pass', 'account')
    assert len(records) == 2
    assert records[0]['data']['password'] == 'abc:def!'
    assert records[1]['data']['platform'] == '论坛'


def test_contract_dates_and_mrz_checks():
    fields, _ = parse_fields('房屋租赁合同\n甲方：测试甲方\n乙方：测试乙方\n租金：每月1000元\n押金：2000元\n租赁期限：2026年1月1日至2027年1月1日', 'contract')
    assert fields['party_a'] == '测试甲方'
    assert fields['start_date'] == '2026-01-01' and fields['end_date'] == '2027-01-01'
    fields, warnings = parse_fields('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10', 'document')
    assert fields['document_number'] == 'L898902C3'
    assert fields['holder_name'] == 'ERIKSSON ANNA MARIA'
    assert fields['expiry_date'] == '2012-04-15'
    assert not warnings


def test_sensitive_original_is_not_copied_to_unmasked_notes_and_csv_is_supported():
    fields,_=parse_fields('卡号：4111111111111111','card')
    assert 'notes' not in fields
    records=extract_records('平台,账号,密码\n测试邮箱,user,"pass:word,with-comma"','auto')
    assert len(records)==1 and records[0]['data']['password']=='pass:word,with-comma'
    assert records[0]['category']=='account'
    assert extract_records('保险合同\n保险公司：测试公司','auto')[0]['category']=='insurance'


def test_document_labels_on_separate_lines_and_long_term_validity():
    data,_=parse_fields('往来港澳通行证\n姓名\n测试用户\n证件号码：H00000000\n有效期至：2030年1月1日','document')
    assert data['holder_name']=='测试用户' and data['document_type']=='往来港澳通行证'
    assert data['expiry_date']=='2030-01-01'
    assert 'issue_date' not in data
    data,_=parse_fields('居民身份证\n有效期限：长期','document')
    assert data['expiry_date']=='长期'


def test_auto_detects_each_block_and_respects_explicit_note_type():
    text='平台：测试邮箱\n账号：sample\n密码：keep:punctuation\n---\n房屋租赁合同\n甲方：测试甲方'
    records=extract_records(text,'auto')
    assert [record['category'] for record in records]==['account','contract']
    assert records[0]['data']['password']=='keep:punctuation'
    assert records[1]['data']['party_a']=='测试甲方'
    note=extract_records('密码管理经验记录','note')[0]
    assert note['category']=='note' and note['data']['content']=='密码管理经验记录'
