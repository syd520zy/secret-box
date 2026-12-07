import secrets
from concurrent.futures import ThreadPoolExecutor

import anyio
from httpx import ASGITransport, AsyncClient
from fastapi.testclient import TestClient
from test_full_api import create_app
from test_vault_v2 import register,envelope,b64


def test_snapshot_claim_limit_is_atomic_and_lease_retries_do_not_consume_views(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    # Empty, isolated registration database.
    from app.full_app import db
    with db() as connection: connection.execute('DELETE FROM app_users')
    async def setup():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as client:
            data,headers=await register(client)
            identity=b64(secrets.token_bytes(32));value={'id':identity,'hours':24,'max_views':1,'files':[],'envelope':envelope('send/'+identity,'share'),'descriptor':envelope(data['profile']['crypto_id']+'/send/'+identity,data['profile']['crypto_id'])}
            result=await client.post('/api/v2/sends',json=value,headers=headers);assert result.status_code==201,result.text
            assert (await client.post('/api/v2/sends/'+identity+'/publish',headers=headers)).status_code==200
            return identity,headers,client.cookies
    identity,headers,cookies=anyio.run(setup)
    def claim(_):
        with TestClient(app,base_url='https://test') as recipient:return recipient.post('/api/v2/public/sends/'+identity+'/claim',json={})
    with ThreadPoolExecutor(max_workers=8) as pool:results=list(pool.map(claim,range(8)))
    assert sum(result.status_code==200 for result in results)==1
    lease=next(r.json()['lease'] for r in results if r.status_code==200)
    with TestClient(app,base_url='https://test') as client:
        assert client.post('/api/v2/public/sends/'+identity+'/claim',json={'lease':lease}).status_code==200
        client.cookies=cookies
        listing=client.get('/api/v2/sends').json();assert listing[0]['views']==1
        assert client.delete('/api/v2/sends/'+identity,headers=headers).status_code==204
        assert client.post('/api/v2/public/sends/'+identity+'/claim',json={'lease':lease}).status_code==410
