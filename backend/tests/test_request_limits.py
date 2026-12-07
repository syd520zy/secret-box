import anyio
from httpx import ASGITransport,AsyncClient
from test_full_api import create_app


def test_oversize_headers_and_chunked_auth_bodies_are_rejected_before_parsing(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as client:
            response=await client.post('/api/v2/auth/login',content=b'{}',headers={'Content-Length':str(300000)})
            assert response.status_code==413
            assert response.headers['cache-control']=='no-store'
            async def chunks():
                for _ in range(5):yield b'x'*65536
            assert (await client.post('/api/v2/auth/login',content=chunks())).status_code==413
            assert (await client.post('/api/v2/auth/login',json={'username':'absent','credential':'wrong'})).status_code==401
    anyio.run(scenario)
