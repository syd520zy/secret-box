import anyio
from httpx import ASGITransport,AsyncClient
from test_full_api import create_app
from test_vault_v2 import register,item_payload,envelope,b64
import secrets
import uuid


def test_rotation_freezes_mutations_and_switches_revision_atomically(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    from app.full_app import db
    with db() as connection:connection.execute('DELETE FROM app_users')
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as client:
            data,headers=await register(client);payload=item_payload(data['profile']);item=(await client.post('/api/v2/items',headers=headers,json=payload)).json();identity=item['cipher']['crypto_id']
            cipher={**item['cipher'],'epoch':2,'payload':envelope(identity,2),'owner_key':envelope(identity+'/key',data['profile']['crypto_id'])}
            file_id=str(uuid.uuid4());file={'file_id':file_id,'content':envelope(identity+'/file/'+file_id,1),'metadata':envelope(identity+'/meta/'+file_id,1)}
            image=(await client.post(f"/api/v2/items/{item['id']}/files",headers=headers,json=file)).json()
            job=await client.post(f"/api/v2/items/{item['id']}/rotation",headers=headers,json={'category':'contract','cipher':cipher,'grants':[]});assert job.status_code==200,job.text
            assert (await client.put(f"/api/v2/items/{item['id']}",headers=headers,json={**payload,'cipher':item['cipher']})).status_code==409
            assert (await client.post('/api/v2/rotations/'+job.json()['id']+'/commit',headers=headers)).status_code==409
            rotated_file={**file,'content':envelope(identity+'/file/'+file_id,2),'metadata':envelope(identity+'/meta/'+file_id,2)}
            assert (await client.put(f"/api/v2/rotations/{job.json()['id']}/files/{image['id']}",headers=headers,json=rotated_file)).status_code==200
            assert (await client.post('/api/v2/rotations/'+job.json()['id']+'/commit',headers=headers)).status_code==200
            result=(await client.get(f"/api/v2/items/{item['id']}")).json();assert result['cipher']['epoch']==2 and result['cipher']['revision']==2 and not result['rotation_due']
            assert (await client.get('/api/v2/files/'+str(image['id']))).json()==rotated_file['content']
            assert (await client.put(f"/api/v2/items/{item['id']}",headers=headers,json={**payload,'cipher':item['cipher']})).status_code==409
    anyio.run(scenario)
