import anyio
from httpx import ASGITransport, AsyncClient
from test_full_api import create_app, login
from test_vault_v2 import enrollment, item_payload,envelope
import uuid


def test_migration_freezes_writes_and_commits_only_complete_verified_inventory(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url='https://test') as client:
            headers = await login(client)
            item = (await client.post('/api/items', headers=headers, json={'category':'contract','title':'legacy-secret-title','data':{'number':'legacy-secret-number'}})).json()
            image=(await client.post(f"/api/items/{item['id']}/images",headers=headers,files={'file':('legacy-private.txt',b'private-file-bytes','text/plain')})).json()
            data = enrollment()
            begin = await client.post('/api/v2/migration/begin', headers=headers, json=data)
            assert begin.status_code == 200, begin.text
            assert (await client.put('/api/items/'+str(item['id']), headers=headers, json={'category':'contract','title':'changed','data':{}})).status_code == 409
            assert (await client.post('/api/v2/migration/commit', headers=headers, json={'recovery_saved':True,'backup_verified':True})).status_code == 409
            source = (await client.get('/api/v2/migration/items/'+str(item['id']), headers=headers)).json()
            assert source['item']['data']['number'] == 'legacy-secret-number'
            assert source['item']['backup_key'].startswith('legacy:')
            cipher = item_payload(data['profile'])['cipher']
            stage = {'category':'contract','cipher':cipher,'source_stamp':source['stamp']}
            path = '/api/v2/migration/items/'+str(item['id'])
            assert (await client.put(path, headers=headers, json=stage)).status_code == 200
            assert (await client.put(path, headers=headers, json=stage)).status_code == 200
            assert (await client.get('/api/v2/migration', headers=headers)).json()['staged_items'] == 1
            assert (await client.post('/api/v2/migration/commit',headers=headers,json={'recovery_saved':True,'backup_verified':True})).status_code==409
            file_id=str(uuid.uuid4());sealed={'file_id':file_id,'content':envelope(cipher['crypto_id']+'/file/'+file_id,1),'metadata':envelope(cipher['crypto_id']+'/meta/'+file_id,1)}
            assert (await client.get('/api/v2/migration/files/'+str(image['id']),headers=headers)).content==b'private-file-bytes'
            assert (await client.put('/api/v2/migration/files/'+str(image['id']),headers=headers,json=sealed)).status_code==200
            assert (await client.put('/api/v2/migration/files/'+str(image['id']),headers=headers,json=sealed)).status_code==200
            from app.full_app import db,UPLOAD_DIR
            with db() as connection:stored=connection.execute('SELECT stored_name FROM vault_images WHERE id=?',(image['id'],)).fetchone()[0]
            original=(UPLOAD_DIR/stored).read_bytes();(UPLOAD_DIR/stored).write_bytes(b'corrupted-old-file')
            assert (await client.post('/api/v2/migration/commit',headers=headers,json={'recovery_saved':True,'backup_verified':True})).status_code==409
            (UPLOAD_DIR/stored).write_bytes(original)
            assert (await client.post('/api/v2/migration/commit', headers=headers, json={'recovery_saved':False,'backup_verified':True})).status_code == 422
            assert (await client.post('/api/v2/migration/commit', headers=headers, json={'recovery_saved':True,'backup_verified':True})).status_code == 200
            assert (await client.get('/api/items', headers=headers)).status_code == 401
            logged = await client.post('/api/v2/auth/login', json={'username':'owner','credential':data['credential']})
            assert logged.status_code == 200
            assert (await client.get('/api/items')).status_code == 426
            result = (await client.get('/api/v2/items')).json()['rows']
            assert result[0]['id'] == item['id'] and result[0]['cipher']['crypto_id'] == cipher['crypto_id']
        from app.full_app import db
        with db() as connection:
            row = connection.execute('SELECT * FROM vault_items WHERE id=?',(item['id'],)).fetchone()
            assert row['title'] == row['encrypted_data'] == ''
    anyio.run(scenario)
