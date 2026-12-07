import base64
import json
import secrets
import sqlite3
import uuid

import anyio
from httpx import ASGITransport, AsyncClient
from test_full_api import create_app,login


def b64(value): return base64.urlsafe_b64encode(value).decode().rstrip('=')
def envelope(identity,kid): return {'v':1,'alg':'A256GCM','id':identity,'kid':str(kid),'iv':b64(secrets.token_bytes(12)),'ciphertext':b64(secrets.token_bytes(48))}
def enrollment():
    identity=str(uuid.uuid4())
    profile={'v':1,'crypto_id':identity,'salt':b64(secrets.token_bytes(16)),'iterations':600000,'public_key':{'kty':'RSA','n':b64(secrets.token_bytes(384)),'e':'AQAB'}}
    for key,purpose in [('master_key','master'),('recovery_key','recovery'),('private_key','private')]: profile[key]=envelope(identity+'/'+purpose,identity)
    return {'profile':profile,'credential':b64(secrets.token_bytes(32)),'recovery_credential':b64(secrets.token_bytes(32))}
def item_payload(profile,request_id='create-1'):
    identity=profile['crypto_id']+'/'+str(uuid.uuid4())
    return {'category':'contract','request_id':request_id,'cipher':{'crypto_id':identity,'revision':0,'epoch':1,'payload':envelope(identity,1),'owner_key':envelope(identity+'/key',profile['crypto_id'])}}


async def register(client,username='encrypted-user',code=''):
    data=enrollment()
    result=await client.post('/api/v2/auth/register',json={**data,'username':username,'display_name':'模拟账户','code':code})
    assert result.status_code==201,result.text
    assert 'token' not in result.json()
    return data,{'X-CSRF-Token':result.json()['csrf_token']}


def test_encrypted_items_files_sessions_and_legacy_routes(tmp_path,monkeypatch):
    monkeypatch.setenv('SECRET_APP_DATA_DIR',str(tmp_path))
    import importlib,app.database,app.full_app
    importlib.reload(app.database);importlib.reload(app.full_app)
    app=app.full_app.app
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as client:
            data,headers=await register(client)
            assert not (tmp_path/'secret.key').exists()
            assert (await client.get('/api/items')).status_code==426
            assert (await client.get('/api/v2/vault/profile')).json()['state']=='active'
            payload=item_payload(data['profile'])
            created=await client.post('/api/v2/items',headers=headers,json=payload)
            assert created.status_code==201,created.text
            item=created.json();identity=item['cipher']['crypto_id'];item_id=item['id']
            assert item['cipher']['revision']==1 and 'title' not in item
            assert item['can_restore'] is False
            replay=(await client.post('/api/v2/items',headers=headers,json=payload)).json()
            assert replay['id']==item_id and replay['replayed']
            file_id=str(uuid.uuid4());file={'file_id':file_id,'content':envelope(identity+'/file/'+file_id,1),'metadata':envelope(identity+'/meta/'+file_id,1),'request_id':'upload-1'}
            uploaded=await client.post(f'/api/v2/items/{item_id}/files',headers=headers,json=file)
            assert uploaded.status_code==201,uploaded.text
            assert (await client.post(f'/api/v2/items/{item_id}/files',headers=headers,json=file)).json()['id']==uploaded.json()['id']
            assert (await client.get('/api/v2/files/'+str(uploaded.json()['id']))).json()==file['content']
            updated={**payload,'cipher':item['cipher']}
            assert (await client.put(f'/api/v2/items/{item_id}',headers=headers,json=updated)).status_code==200
            assert (await client.put(f'/api/v2/items/{item_id}',headers=headers,json=updated)).status_code==409
            assert (await client.put(f'/api/v2/items/{item_id}/preferences',headers=headers,json={'favorite':True})).json()['favorite']
            assert (await client.post(f'/api/v2/items/{item_id}/state',headers=headers,json={'state':'trash'})).status_code==200
            trashed=(await client.get('/api/v2/items?state=trash')).json()['rows']
            assert len(trashed)==1 and trashed[0]['can_restore'] is True
            assert (await client.delete(f'/api/v2/items/{item_id}',headers=headers)).status_code==204
            assert (await client.post('/api/v2/items',headers=headers,json=payload)).status_code==409
            await client.post('/api/auth/logout',headers=headers)
            invalid=await client.post('/api/v2/auth/login',json={'username':'encrypted-user','credential':'wrong'})
            assert invalid.status_code==401
            logged=await client.post('/api/v2/auth/login',json={'username':'encrypted-user','credential':data['credential']})
            assert logged.status_code==200 and 'token' not in logged.json()
        with sqlite3.connect(tmp_path/'secret_app.db') as db:
            assert db.execute('SELECT password_hash FROM app_users').fetchone()[0].startswith('$argon2id$')
    anyio.run(scenario)


def test_cipher_pages_bound_response_bytes_and_resume_without_missing_items(tmp_path,monkeypatch):
    monkeypatch.setenv('SECRET_APP_DATA_DIR',str(tmp_path))
    import importlib,app.database,app.full_app
    importlib.reload(app.database);importlib.reload(app.full_app)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app.full_app.app),base_url='https://test') as client:
            data,headers=await register(client)
            for index in range(3):
                payload=item_payload(data['profile'],'large-'+str(index));payload['cipher']['payload']['ciphertext']='A'*(3*1024*1024)
                response=await client.post('/api/v2/items',headers=headers,json=payload);assert response.status_code==201,response.text[:300]
            first=(await client.get('/api/v2/items')).json();assert len(first['rows'])==2 and first['next']
            second=(await client.get('/api/v2/items',params={'before':first['next']})).json();assert len(second['rows'])==1 and second['next']==0
            assert len({row['id'] for page in (first,second) for row in page['rows']})==3
    anyio.run(scenario)


def test_encrypted_sharing_and_cross_account_isolation(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as owner, AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as family:
            legacy=await login(owner)
            invite=(await owner.post('/api/family/invitations',headers=legacy,json={'password':'owner123'})).json()['code']
            owner.cookies.clear()
            one,h1=await register(owner,'enc-owner',invite)
            # Invite creation uses the authentication credential for migrated users.
            from app.full_app import db
            from datetime import datetime,timedelta,timezone
            code='family-test-invite'
            from app.security import digest
            with db() as connection: connection.execute('INSERT INTO family_invitations VALUES(?,?,?,NULL)',(digest(code),3,(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat()))
            two,h2=await register(family,'enc-family',code)
            payload=item_payload(one['profile']);item=(await owner.post('/api/v2/items',headers=h1,json=payload)).json()
            assert (await family.get(f"/api/v2/items/{item['id']}")).status_code==403
            grant={'target_id':4,'permission':'view','wrapped_key':b64(secrets.token_bytes(384)),'epoch':1}
            assert (await owner.post(f"/api/v2/items/{item['id']}/grants",headers=h1,json=grant)).status_code==201
            received=(await family.get(f"/api/v2/items/{item['id']}")).json();assert received['cipher']['shared_key']==grant['wrapped_key'] and not received['can_edit']
            file_id=str(uuid.uuid4());file={'file_id':file_id,'content':envelope(item['cipher']['crypto_id']+'/file/'+file_id,1),'metadata':envelope(item['cipher']['crypto_id']+'/meta/'+file_id,1)}
            assert (await family.post(f"/api/v2/items/{item['id']}/files",headers=h2,json=file)).status_code==403
            assert (await family.post(f"/api/v2/items/{item['id']}/state",headers=h2,json={'state':'trash'})).status_code==403
            assert (await owner.delete(f"/api/v2/items/{item['id']}/grants/4",headers=h1)).status_code==204
            assert (await family.get(f"/api/v2/items/{item['id']}")).status_code==403
            assert (await owner.post(f"/api/v2/items/{item['id']}/grants",headers=h1,json=grant)).status_code==409
    anyio.run(scenario)


def test_offline_recovery_changes_only_password_wrap_and_revokes_old_sessions(tmp_path,monkeypatch):
    monkeypatch.setenv('SECRET_APP_DATA_DIR',str(tmp_path))
    import importlib,app.database,app.full_app
    importlib.reload(app.database);importlib.reload(app.full_app)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app.full_app.app),base_url='https://test') as client:
            data,headers=await register(client)
            changed={**data['profile'],'master_key':envelope(data['profile']['crypto_id']+'/master',data['profile']['crypto_id'])}
            credential=b64(secrets.token_bytes(32));payload={'username':'encrypted-user','profile':changed,'credential':credential,'recovery_credential':data['recovery_credential']}
            invalid={**payload,'recovery_credential':b64(secrets.token_bytes(32))}
            assert (await client.post('/api/v2/auth/recover',json=invalid)).status_code==403
            altered={**changed,'salt':b64(secrets.token_bytes(16))}
            assert (await client.post('/api/v2/auth/recover',json={**payload,'profile':altered})).status_code==422
            assert (await client.post('/api/v2/auth/recover',json=payload)).status_code==200
            assert (await client.get('/api/v2/vault/profile')).status_code==401
            assert (await client.post('/api/v2/auth/login',json={'username':'encrypted-user','credential':data['credential']})).status_code==401
            assert (await client.post('/api/v2/auth/login',json={'username':'encrypted-user','credential':credential})).status_code==200
            assert (await client.get('/api/v2/vault/profile')).json()['profile']['private_key']==data['profile']['private_key']
    anyio.run(scenario)


def test_backup_completion_and_reminder_state_are_atomic(tmp_path,monkeypatch):
    monkeypatch.setenv('SECRET_APP_DATA_DIR',str(tmp_path))
    import importlib,app.database,app.full_app
    importlib.reload(app.database);importlib.reload(app.full_app)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app.full_app.app),base_url='https://test') as client:
            data,headers=await register(client);payload=item_payload(data['profile']);item=(await client.post('/api/v2/items',headers=headers,json=payload)).json()
            metadata={'created_at':'2020-01-01T00:00:00Z','updated_at':'2021-01-01T00:00:00Z','favorite':True,'completion_cipher':payload['cipher']}
            path=f"/api/v2/items/{item['id']}/restore-metadata"
            assert (await client.put(path,headers=headers,json=metadata)).status_code==409
            assert (await client.get(f"/api/v2/items/{item['id']}")).json()['created_at']==item['created_at']
            metadata['completion_cipher']=item['cipher'];assert (await client.put(path,headers=headers,json=metadata)).status_code==200
            restored=(await client.get(f"/api/v2/items/{item['id']}")).json();assert restored['cipher']['revision']==2 and restored['updated_at'].startswith('2021-01-01') and restored['favorite']
            rid=str(uuid.uuid4());reminder={'crypto_id':rid,'envelope':envelope(data['profile']['crypto_id']+'/reminder/'+rid,data['profile']['crypto_id']),'item_id':item['id'],'event_date':'2030-01-01','advance_days':0,'repeat_rule':'none','enabled':True,'completed_at':'2020-01-01T00:00:00Z'}
            assert (await client.post('/api/v2/reminders',headers=headers,json=reminder)).status_code==201
            assert (await client.get('/api/v2/reminders')).json()['rows'][0]['completed_at'].startswith('2020-01-01')
    anyio.run(scenario)
