import io
import base64
import json
import sqlite3
import zipfile
import anyio
from httpx import ASGITransport, AsyncClient
from test_full_api import create_app as create_fixture_app, login


def create_app(tmp_path,monkeypatch):
    # Legacy v1 format/rollback regression harness only. Production routes are closed.
    # Keep these compatibility fixtures while browsers still import v1 archives.
    from fastapi import FastAPI
    production,path=create_fixture_app(tmp_path,monkeypatch)
    compatibility=FastAPI();compatibility.include_router(production.router)
    return compatibility,path


def test_production_never_accepts_backup_password_or_plaintext_import(tmp_path,monkeypatch):
    app,_=create_fixture_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as client:
            headers=await login(client)
            for operation in ('export','preview','import'):
                assert (await client.post('/api/backups/'+operation,headers=headers,json={})).status_code==410
    anyio.run(scenario)

PASSPHRASE='backup-test-password'


def test_contract_and_insurance_history_round_trip_with_files(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client)
            for category,data in [('contract',{'party_a':'测试甲方','end_date':'2030-01-01','terms':'提前30日书面通知'}),('insurance',{'payment_history':'2024年保费：100元\n2025年保费：120元'})]:
                item=(await client.post('/api/items',headers=owner,json={'category':category,'title':'新增类型验收','data':data})).json()
                assert item['data'] == data
                content=b'%PDF-1.4\nSYNTHETIC CONTRACT'
                assert (await client.post(f"/api/items/{item['id']}/images",headers=owner,files={'file':('sample.pdf',content,'application/pdf')})).status_code==201
            package=await client.post('/api/backups/export',headers=owner,json={'password':'owner123','passphrase':PASSPHRASE})
            preview=await client.post('/api/backups/preview',headers=owner,data={'passphrase':PASSPHRASE},files={'file':('roundtrip.axb',package.content)})
            response=await client.post('/api/backups/import',headers=owner,json={'token':preview.json()['token'],'mode':'copy'})
            assert response.status_code==200,response.text
            rows=(await client.get('/api/items',headers=owner)).json()
            assert len(rows)==4
            contract=next(row for row in rows if row['category']=='contract')
            assert contract['data']['party_a']=='测试甲方'
            assert (await client.get(contract['images'][0]['url'],headers=owner)).content==content
            assert any('2025' in row['data'].get('payment_history','') for row in rows)
    anyio.run(scenario)


async def export_fixture(client, owner):
    folder=(await client.post('/api/folders',headers=owner,json={'name':'家庭合同'})).json()['id']
    item=(await client.post('/api/items',headers=owner,json={'category':'account','title':'备份账号','data':{'password':'real-fixture-secret','username':'demo'},'custom_fields':[{'id':'hidden','label':'恢复码','kind':'hidden','value':'custom-secret'}]})).json()['id']
    await client.put(f'/api/items/{item}/preferences',headers=owner,json={'favorite':True,'folder_id':folder})
    attachment=b'%PDF-1.4\nDEMO-CONTENT'
    await client.post(f'/api/items/{item}/images',headers=owner,files={'file':('contract.pdf',attachment,'application/pdf')})
    await client.post('/api/reminders',headers=owner,json={'item_id':item,'title':'账号核对','event_date':'2030-01-02','repeat_rule':'yearly','advance_days':9})
    await client.post('/api/reminders',headers=owner,json={'title':'独立提醒','event_date':'2031-01-01'})
    await client.post(f'/api/items/{item}/archive',headers=owner)
    trash=(await client.post('/api/items',headers=owner,json={'category':'note','title':'回收站样本','data':{'content':'preserve-trash'}})).json()['id']
    await client.delete(f'/api/items/{trash}',headers=owner)
    response=await client.post('/api/backups/export',headers=owner,json={'password':'owner123','passphrase':PASSPHRASE})
    assert response.status_code==200,response.text
    assert b'real-fixture-secret' not in response.content and b'custom-secret' not in response.content
    return response.content,attachment


def test_encrypted_backup_restores_to_empty_environment_and_deduplicates(tmp_path,monkeypatch):
    source=tmp_path/'source';source.mkdir()
    app,_=create_app(source,monkeypatch)
    async def export():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:return await export_fixture(client,await login(client))
    package,attachment=anyio.run(export)
    target=tmp_path/'target';target.mkdir();app,db_path=create_app(target,monkeypatch)
    async def restore():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client)
            preview=await client.post('/api/backups/preview',headers=owner,data={'passphrase':PASSPHRASE},files={'file':('backup.axb',package,'application/octet-stream')})
            assert preview.status_code==200,preview.text
            assert preview.json()['counts']=={'items':2,'attachments':1,'folders':1,'reminders':2}
            assert (await client.get('/api/items?state=archived',headers=owner)).json()==[]
            token=preview.json()['token']
            result=await client.post('/api/backups/import',headers=owner,json={'token':token,'mode':'skip'})
            assert result.status_code==200,result.text
            assert result.json()['imported']==2
            assert (await client.post('/api/backups/import',headers=owner,json={'token':token,'mode':'skip'})).json()['imported']==2
            rows=(await client.get('/api/items?state=archived',headers=owner)).json();assert len(rows)==1
            item=rows[0];assert item['favorite'] and item['folder_id']
            reveal=(await client.post(f"/api/items/{item['id']}/reveal",headers=owner,json={'password':'owner123'})).json()
            assert reveal['data']['password']=='real-fixture-secret' and reveal['custom_fields'][0]['value']=='custom-secret'
            assert (await client.get(item['images'][0]['url'],headers=owner)).content==attachment
            reminders=(await client.get('/api/reminders',headers=owner)).json();assert len(reminders)==2
            linked=next(row for row in reminders if row['item_id']);assert linked['item_id']==item['id'] and linked['advance_days']==9 and linked['paused']
            assert len((await client.get('/api/items?state=trash',headers=owner)).json())==1
            for mode,expected in [('skip',0),('copy',2)]:
                p=(await client.post('/api/backups/preview',headers=owner,data={'passphrase':PASSPHRASE},files={'file':('backup.axb',package)})).json()
                assert p['duplicates']==2
                imported=(await client.post('/api/backups/import',headers=owner,json={'token':p['token'],'mode':mode})).json()
                assert imported['imported']==expected
            with sqlite3.connect(db_path) as connection:
                assert connection.execute('SELECT COUNT(*) FROM app_users').fetchone()[0]==2
                assert connection.execute('SELECT COUNT(*) FROM item_shares').fetchone()[0]==0
                assert connection.execute('SELECT COUNT(*) FROM vault_items').fetchone()[0]==4
    anyio.run(restore)


def test_backup_rejects_wrong_password_tampering_and_invalid_files_before_import(tmp_path,monkeypatch):
    app,db_path=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client);package,_=await export_fixture(client,owner)
            family=await login(client,'family','family123')
            assert (await client.post('/api/backups/export',headers=owner,json={'password':'wrong','passphrase':PASSPHRASE})).status_code==400
            assert (await client.post('/api/backups/preview',headers=family,data={'passphrase':'wrong-password'},files={'file':('bad.axb',package)})).status_code==422
            assert (await client.post('/api/backups/preview',headers=family,data={'passphrase':PASSPHRASE},files={'file':('bad.axb',b'not-a-backup')})).status_code==422
            invalid=io.BytesIO()
            with zipfile.ZipFile(invalid,'w') as archive:archive.writestr('envelope.json',b'[]')
            assert (await client.post('/api/backups/preview',headers=family,data={'passphrase':PASSPHRASE},files={'file':('bad.axb',invalid.getvalue())})).status_code==422
            source=zipfile.ZipFile(io.BytesIO(package));out=io.BytesIO()
            with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_STORED) as damaged:
                for name in source.namelist():
                    content=source.read(name)
                    if name.startswith('files/'):content=content[:-10]+b'corrupted!'
                    damaged.writestr(name,content)
            assert (await client.post('/api/backups/preview',headers=family,data={'passphrase':PASSPHRASE},files={'file':('bad.axb',out.getvalue())})).status_code==422
            assert (await client.get('/api/items',headers=family)).json()==[]
            assert (await client.get('/api/folders',headers=family)).json()==[]
    anyio.run(scenario)


def test_import_rolls_back_database_and_files_and_enforces_preview_ownership(tmp_path,monkeypatch):
    app,db_path=create_app(tmp_path,monkeypatch)
    from app import backups
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client);package,_=await export_fixture(client,owner);family=await login(client,'family','family123')
            preview=(await client.post('/api/backups/preview',headers=family,data={'passphrase':PASSPHRASE},files={'file':('demo.axb',package)})).json()
            assert (await client.post('/api/backups/import',headers=owner,json={'token':preview['token']})).status_code==410
            original=backups.shutil.copyfile
            def fail(*args): raise OSError('simulated disk failure')
            monkeypatch.setattr(backups.shutil,'copyfile',fail)
            result=await client.post('/api/backups/import',headers=family,json={'token':preview['token']})
            assert result.status_code==422
            assert (await client.get('/api/folders',headers=family)).json()==[]
            with sqlite3.connect(db_path) as connection:assert connection.execute('SELECT COUNT(*) FROM vault_items WHERE owner_id=2').fetchone()[0]==0
            monkeypatch.setattr(backups.shutil,'copyfile',original)
            assert (await client.post('/api/backups/import',headers=family,json={'token':preview['token']})).json()['imported']==2
    anyio.run(scenario)


def test_legacy_json_preview_warns_about_missing_attachments(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client)
            body={'items':[{'id':42,'category':'note','title':'旧笔记','data':{'content':'旧内容'},'images':[{'url':'/unavailable'}]}]}
            preview=await client.post('/api/backups/preview',headers=owner,files={'file':('legacy.json',json.dumps(body).encode())})
            assert preview.status_code==200,preview.text
            assert '附件引用无法还原' in preview.json()['warnings'][0]
            assert preview.json()['counts']['attachments']==0
            assert (await client.post('/api/backups/import',headers=owner,json={'token':preview.json()['token']})).json()['imported']==1
    anyio.run(scenario)


def test_new_preview_replaces_old_pending_preview(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client);body=json.dumps({'items':[]}).encode()
            first=(await client.post('/api/backups/preview',headers=owner,files={'file':('demo.json',body)})).json()
            second=(await client.post('/api/backups/preview',headers=owner,files={'file':('demo.json',body)})).json()
            assert first['token']!=second['token']
            assert (await client.post('/api/backups/import',headers=owner,json={'token':first['token']})).status_code==410
    anyio.run(scenario)


def test_backup_busy_and_size_limits_are_readable(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    from app import backups
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client)
            with backups.BACKUP_LOCK:
                assert (await client.post('/api/backups/export',headers=owner,json={'password':'owner123','passphrase':PASSPHRASE})).status_code==429
            monkeypatch.setattr(backups,'MAX_PACKAGE',10)
            assert (await client.post('/api/backups/preview',headers=owner,files={'file':('large.axb',b'x'*11)})).status_code==413
    anyio.run(scenario)


def test_invalid_manifest_and_unexpected_entries_are_rejected_before_writing(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    from app import backups
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client);package,_=await export_fixture(client,owner);family=await login(client,'family','family123')
            with zipfile.ZipFile(io.BytesIO(package)) as source:
                entries={name:source.read(name) for name in source.namelist()}
            envelope=json.loads(entries['envelope.json']);encryption=backups.backup_cipher(PASSPHRASE,base64.b64decode(envelope['salt']))
            manifest=json.loads(encryption.decrypt(envelope['manifest'].encode()));manifest['items'][0]['created_at']=''
            envelope['manifest']=encryption.encrypt(json.dumps(manifest).encode()).decode()
            for altered in (entries|{'envelope.json':json.dumps(envelope).encode()},entries|{'../unexpected':b'demo'}):
                output=io.BytesIO()
                with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_STORED) as target:
                    for name,content in altered.items():target.writestr(name,content)
                response=await client.post('/api/backups/preview',headers=family,data={'passphrase':PASSPHRASE},files={'file':('invalid.axb',output.getvalue())})
                assert response.status_code==422,response.text
            assert (await client.get('/api/items',headers=family)).json()==[]
    anyio.run(scenario)
