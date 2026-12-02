import importlib
import sqlite3

import anyio
from httpx import ASGITransport, AsyncClient

from test_full_api import create_app, login


def test_first_account_setup_and_validation(tmp_path, monkeypatch):
    monkeypatch.setenv("SECRET_APP_DATA_DIR", str(tmp_path))
    import app.database
    import app.full_app
    importlib.reload(app.database)
    importlib.reload(app.full_app)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app.full_app.app), base_url="http://test") as client:
            assert (await client.get("/api/auth/status")).json() == {"needs_setup": True}
            assert (await client.post("/api/auth/login", json={"username": "owner", "password": "owner123"})).status_code == 401
            payload = {"username": "my-vault", "display_name": "我的资料", "password": "demo-new-password"}
            for invalid in ({"password": "short"}, {"display_name": " "}, {"username": "bad name"}):
                assert (await client.post("/api/auth/setup", json=payload | invalid)).status_code == 422
            result = await client.post("/api/auth/setup", json=payload)
            assert result.status_code == 201, result.text
            headers = {"Authorization": "Bearer " + result.json()["token"]}
            assert (await client.get("/api/auth/me", headers=headers)).json()["username"] == "my-vault"
            assert (await client.get("/api/items", headers=headers)).json() == []
            assert (await client.get("/api/auth/status")).json() == {"needs_setup": False}
            assert (await client.post("/api/auth/setup", json=payload)).status_code == 409
    anyio.run(scenario)


def test_password_change_revokes_all_own_sessions_and_preserves_data(tmp_path, monkeypatch):
    app, db_path = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner = await login(client)
            other_owner_session = await login(client)
            family = await login(client, "family", "family123")
            item = (await client.post("/api/items", headers=owner, json={"category": "account", "title": "账号", "data": {"password": "preserve-secret"}})).json()
            payload = {"current_password": "owner123", "new_password": "demo-new-password"}
            assert (await client.post("/api/auth/password", headers=owner, json=payload | {"current_password": "wrong"})).status_code == 400
            assert (await client.post("/api/auth/password", headers=owner, json=payload | {"new_password": "short"})).status_code == 422
            assert (await client.get("/api/auth/me", headers=owner)).status_code == 200
            assert (await client.post("/api/auth/password", headers=owner, json=payload)).status_code == 200
            for session in (owner, other_owner_session):
                assert (await client.get("/api/auth/me", headers=session)).status_code == 401
            assert (await client.get("/api/auth/me", headers=family)).status_code == 200
            assert (await client.post("/api/auth/login", json={"username": "owner", "password": "owner123"})).status_code == 401
            new_session = await login(client, "owner", "demo-new-password")
            result = await client.post(f"/api/items/{item['id']}/reveal", headers=new_session, json={"password": "demo-new-password"})
            assert result.json()["data"]["password"] == "preserve-secret"
            await client.post("/api/auth/logout", headers=new_session)
            assert (await client.get("/api/auth/me", headers=new_session)).status_code == 401
            with sqlite3.connect(db_path) as connection:
                assert "demo-new-password" not in connection.execute("SELECT password_hash FROM app_users WHERE id=1").fetchone()[0]
    anyio.run(scenario)


def test_existing_accounts_are_not_reset_on_restart(tmp_path, monkeypatch):
    _, db_path = create_app(tmp_path, monkeypatch)
    from app.full_app import initialize
    with sqlite3.connect(db_path) as connection:
        before = connection.execute("SELECT id,username,password_hash FROM app_users ORDER BY id").fetchall()
    initialize()
    with sqlite3.connect(db_path) as connection:
        assert connection.execute("SELECT id,username,password_hash FROM app_users ORDER BY id").fetchall() == before


def test_setup_imports_legacy_items_for_the_first_real_account(tmp_path, monkeypatch):
    monkeypatch.setenv("SECRET_APP_DATA_DIR", str(tmp_path))
    with sqlite3.connect(tmp_path / 'secret_app.db') as connection:
        connection.execute("CREATE TABLE items(id INTEGER PRIMARY KEY,category TEXT,title TEXT,data_json TEXT,created_at TEXT,updated_at TEXT)")
        connection.execute("INSERT INTO items VALUES(17,'insurance','旧保单','{}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
    import app.database
    import app.full_app
    importlib.reload(app.database); importlib.reload(app.full_app)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app.full_app.app), base_url='http://test') as client:
            assert (await client.get('/api/auth/status')).json()['needs_setup']
            response=await client.post('/api/auth/setup',json={'username':'first-user','display_name':'本人','password':'demo-new-password'})
            assert response.status_code==201
            headers={'Authorization':'Bearer '+response.json()['token']}
            items=(await client.get('/api/items',headers=headers)).json()
            assert len(items)==1 and items[0]['id']==17 and items[0]['is_owner']
    anyio.run(scenario)
