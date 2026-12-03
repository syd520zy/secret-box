import anyio
from httpx import ASGITransport, AsyncClient
from test_full_api import create_app, login


def test_invitation_is_single_use_and_sharing_removal_revokes_files(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            owner=await login(client)
            assert (await client.post('/api/family/invitations',headers=owner,json={'password':'wrong'})).status_code==400
            invite=await client.post('/api/family/invitations',headers=owner,json={'password':'owner123'})
            assert invite.status_code==201
            payload={'code':invite.json()['code'],'username':'new-family','display_name':'家人','password':'family-long-password'}
            joined=await client.post('/api/auth/join',json=payload)
            assert joined.status_code==201
            family={'Authorization':'Bearer '+joined.json()['token']}; target=joined.json()['user']['id']
            assert (await client.post('/api/auth/join',json=payload|{'username':'another'})).status_code==409
            assert (await client.get('/api/family',headers=family)).json()[0]['member_id']==1
            item=(await client.post('/api/items',headers=owner,json={'category':'note','title':'共享资料','data':{}})).json()['id']
            upload=(await client.post(f'/api/items/{item}/images',headers=owner,files={'file':('demo.txt',b'demo','text/plain')})).json()
            assert (await client.get(upload['url'],headers=family)).status_code==403
            await client.post(f'/api/items/{item}/shares',headers=owner,json={'target_id':target,'permission':'view'})
            shared=(await client.get(f'/api/items/{item}',headers=family)).json()
            assert not shared['can_edit'] and shared['owner_name']=='测试本人'
            assert shared['shared_with'] == []
            assert (await client.get('/api/items',headers=family)).json()[0]['shared_with'] == []
            assert (await client.get(f'/api/items/{item}',headers=owner)).json()['shared_with'][0]['target_id'] == target
            assert (await client.get(upload['url'],headers=family)).status_code==200
            conversion = {'category':'account','title':'邮箱','data':{}}
            assert (await client.put(f'/api/items/{item}',headers=owner,json=conversion)).status_code == 409
            await client.delete(f'/api/family/{target}',headers=owner)
            assert (await client.put(f'/api/items/{item}',headers=owner,json=conversion)).status_code == 200
            assert (await client.get(upload['url'],headers=family)).status_code==403
            assert (await client.get('/api/items',headers=family)).json()==[]
            assert (await client.get('/api/family',headers=family)).json()==[]
            account=(await client.post('/api/items',headers=owner,json={'category':'account','title':'邮箱','data':{'username':'identifiable-user','password':'must-not-search','two_factor':'hidden-recovery'}})).json()
            assert len((await client.get('/api/items?q=identifiable-user',headers=owner)).json())==1
            assert (await client.get('/api/items?q=must-not-search',headers=owner)).json()==[]
            assert (await client.get('/api/items?q=hidden-recovery',headers=owner)).json()==[]
    anyio.run(scenario)
