import anyio
import time
from httpx import ASGITransport, AsyncClient
from test_full_api import create_app


def test_cookie_csrf_origin_and_query_credentials(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url='https://test') as client:
            rejected = await client.post('/api/auth/login', headers={'Origin':'https://evil.invalid'}, json={'username':'owner','password':'owner123'})
            assert rejected.status_code == 403
            response = await client.post('/api/auth/login', json={'username':'owner','password':'owner123'})
            assert response.status_code == 200
            assert 'HttpOnly' in response.headers['set-cookie'] and 'Secure' in response.headers['set-cookie']
            csrf = response.json()['csrf_token']
            assert (await client.get('/api/items')).status_code == 200
            data = {'category':'note','title':'private','data':{}}
            assert (await client.post('/api/items', json=data)).status_code == 403
            assert (await client.post('/api/items', headers={'X-CSRF-Token':csrf}, json=data)).status_code == 201
            token = response.json()['token']
            async with AsyncClient(transport=ASGITransport(app=app), base_url='https://test') as anonymous:
                assert (await anonymous.get('/api/items', params={'token':token})).status_code == 401
            assert (await client.get('/api/export')).status_code == 410
            assert (await client.post('/api/auth/logout', headers={'X-CSRF-Token':csrf})).status_code == 204
            assert (await client.get('/api/items')).status_code == 401
    anyio.run(scenario)


def test_device_revoke_lock_and_idle_timeout(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)
    from app import full_app
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url='https://test') as first, AsyncClient(transport=ASGITransport(app=app), base_url='https://test') as second:
            one=(await first.post('/api/auth/login',json={'username':'owner','password':'owner123'})).json()
            await second.post('/api/auth/login',json={'username':'owner','password':'owner123'})
            headers={'X-CSRF-Token':one['csrf_token']}
            sessions=(await first.get('/api/v2/security/sessions')).json()
            assert len(sessions)==2 and sum(row['current'] for row in sessions)==1
            other=next(row for row in sessions if not row['current'])
            assert (await first.delete('/api/v2/security/sessions/'+other['id'],headers=headers)).status_code==200
            assert (await second.get('/api/items')).status_code==401
            assert (await first.post('/api/v2/security/lock',headers=headers)).status_code==200
            assert (await first.get('/api/items')).status_code==423
            assert (await first.post('/api/v2/security/unlock',headers=headers,json={'password':'wrong'})).status_code==403
            assert (await first.post('/api/v2/security/unlock',headers=headers,json={'password':'owner123'})).status_code==200
            with full_app.db() as connection: connection.execute('UPDATE app_sessions SET last_seen=?',(time.time()-301,))
            assert (await first.get('/api/items')).status_code==423
            assert (await first.get('/api/v2/security/status')).json()['locked']
    anyio.run(scenario)


def test_totp_enable_challenge_replay_and_recovery(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)
    from app import security
    assert security.totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',1)=='287082'
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url='https://test') as client:
            login=(await client.post('/api/auth/login',json={'username':'owner','password':'owner123'})).json()
            headers={'X-CSRF-Token':login['csrf_token']}
            setup=(await client.post('/api/v2/security/mfa/setup',headers=headers)).json()
            step=int(time.time()//30)
            enabled=await client.post('/api/v2/security/mfa/enable',headers=headers,json={'code':security.totp(setup['secret'],step)})
            assert enabled.status_code==200,enabled.text
            codes=enabled.json()['recovery_codes'];assert len(codes)==10
            client.cookies.clear()
            challenge=(await client.post('/api/auth/login',json={'username':'owner','password':'owner123'})).json()
            assert challenge['mfa_required'] and 'token' not in challenge
            assert (await client.get('/api/items')).status_code==401
            replay=await client.post('/api/v2/security/mfa/login',json={'challenge':challenge['challenge'],'code':security.totp(setup['secret'],step)})
            assert replay.status_code==403
            response=await client.post('/api/v2/security/mfa/login',json={'challenge':challenge['challenge'],'code':codes[0]})
            assert response.status_code==200 and 'csrf_token' in response.json()
            client.cookies.clear()
            challenge=(await client.post('/api/auth/login',json={'username':'owner','password':'owner123'})).json()
            reused=await client.post('/api/v2/security/mfa/login',json={'challenge':challenge['challenge'],'code':codes[0]})
            assert reused.status_code==403
    anyio.run(scenario)


def test_login_attempts_are_limited_and_do_not_reveal_account_existence(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url='https://test') as client:
            for _ in range(10):
                response = await client.post('/api/auth/login', json={'username':'missing','password':'wrong'})
                assert response.status_code == 401
            response = await client.post('/api/auth/login', json={'username':'missing','password':'wrong'})
            assert response.status_code == 429
            assert 'Retry-After' in response.headers
    anyio.run(scenario)


def test_mfa_recovery_code_is_consumed_once_under_concurrency(tmp_path,monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from fastapi.testclient import TestClient
    app,_=create_app(tmp_path,monkeypatch)
    from app import security
    with TestClient(app,base_url='https://test') as client:
        logged=client.post('/api/auth/login',json={'username':'owner','password':'owner123'}).json();headers={'X-CSRF-Token':logged['csrf_token']}
        secret=client.post('/api/v2/security/mfa/setup',headers=headers).json()['secret']
        codes=client.post('/api/v2/security/mfa/enable',headers=headers,json={'code':security.totp(secret,int(time.time()//30))}).json()['recovery_codes']
        challenges=[client.post('/api/auth/login',json={'username':'owner','password':'owner123'}).json()['challenge'] for _ in range(2)]
    def consume(challenge):
        with TestClient(app,base_url='https://test') as client:return client.post('/api/v2/security/mfa/login',json={'challenge':challenge,'code':codes[0]}).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:statuses=list(pool.map(consume,challenges))
    assert sorted(statuses)==[200,403]
