import importlib
import sqlite3

import anyio
from httpx import ASGITransport, AsyncClient


def create_app(tmp_path, monkeypatch):
    monkeypatch.setenv("SECRET_APP_DATA_DIR", str(tmp_path))
    import app.database
    import app.full_app
    importlib.reload(app.database)
    importlib.reload(app.full_app)
    return app.full_app.app, app.database.DB_PATH


async def login(client, username="owner", password="owner123"):
    response = await client.post("/api/auth/login", json={"username": username, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def test_login_crud_encryption_reveal_and_image(tmp_path, monkeypatch):
    app, db_path = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get("/api/items")).status_code == 401
            headers = await login(client)
            created = await client.post("/api/items", headers=headers, json={
                "category": "account", "title": "邮箱", "data": {"username": "me", "password": "secret"}, "security_level": 1,
            })
            assert created.status_code == 201, created.text
            item_id = created.json()["id"]
            assert created.json()["security_level"] == 3
            assert created.json()["data"]["password"] == "••••••••"

            revealed = await client.post(f"/api/items/{item_id}/reveal", headers=headers, json={"password": "owner123"})
            assert revealed.status_code == 200
            assert revealed.json()["data"]["password"] == "secret"

            uploaded = await client.post(f"/api/items/{item_id}/images", headers=headers, files={"file": ("proof.png", b"image-bytes", "image/png")})
            assert uploaded.status_code == 201
            image = await client.get(uploaded.json()["url"], headers=headers)
            assert image.content == b"image-bytes"
            downloaded = await client.get(f"{uploaded.json()['url']}?download=true", headers=headers)
            assert downloaded.content == b"image-bytes"
            assert "attachment" in downloaded.headers["content-disposition"]
            assert "proof.png" in downloaded.headers["content-disposition"]

            assert (await client.delete(f"/api/items/{item_id}", headers=headers)).status_code == 204
            trash = await client.get("/api/items?state=trash", headers=headers)
            assert trash.json()[0]["id"] == item_id
            assert (await client.post(f"/api/items/{item_id}/restore", headers=headers)).status_code == 200

        with sqlite3.connect(db_path) as connection:
            raw = connection.execute("SELECT encrypted_data FROM vault_items WHERE id=?", (item_id,)).fetchone()[0]
            assert raw.startswith("gAAAA")
            assert '"password"' not in raw and '"username"' not in raw

    anyio.run(scenario)


def test_reminder_family_share_and_emergency(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner = await login(client)
            family = await login(client, "family", "family123")
            item = (await client.post("/api/items", headers=owner, json={"category":"insurance","title":"医疗险","data":{"company":"示例"},"security_level":2})).json()

            reminder = await client.post("/api/reminders", headers=owner, json={"item_id":item["id"],"title":"保险续费","event_date":"2030-07-01","advance_days":30,"repeat_rule":"yearly","enabled":True})
            assert reminder.status_code == 201
            assert len((await client.get("/api/reminders", headers=owner)).json()) == 1
            reminder_id = reminder.json()["id"]
            updated = await client.put(f"/api/reminders/{reminder_id}", headers=owner, json={"item_id":item["id"],"title":"结婚纪念日提醒","event_date":"2030-08-08","advance_days":7,"repeat_rule":"yearly","enabled":True})
            assert updated.status_code == 200
            saved_reminder = (await client.get("/api/reminders", headers=owner)).json()[0]
            assert saved_reminder["advance_days"] == 7
            assert saved_reminder["repeat_rule"] == "yearly"
            daily = await client.post("/api/reminders", headers=owner, json={"item_id":item["id"],"title":"每日提醒","event_date":"2030-08-08","advance_days":0,"repeat_rule":"daily","enabled":True})
            assert daily.status_code == 201
            assert (await client.post(f"/api/reminders/{daily.json()['id']}/complete", headers=owner)).status_code == 200
            daily_after = next(entry for entry in (await client.get("/api/reminders", headers=owner)).json() if entry["id"] == daily.json()["id"])
            assert daily_after["event_date"] == "2030-08-09"

            added = await client.post("/api/family", headers=owner, json={"username":"family","relationship":"配偶"})
            assert added.status_code == 201
            member_id = added.json()["member_id"]
            assert (await client.post(f"/api/items/{item['id']}/shares", headers=owner, json={"target_id":member_id,"permission":"view"})).status_code == 201
            shared = await client.get(f"/api/items/{item['id']}", headers=family)
            assert shared.status_code == 200 and not shared.json()["is_owner"]
            assert (await client.put(f"/api/items/{item['id']}", headers=family, json={"category":"insurance","title":"x","data":{},"security_level":2})).status_code == 403

            rule = await client.post("/api/emergency/rules", headers=owner, json={"contact_id":member_id,"item_ids":[item["id"]],"wait_days":7})
            assert rule.status_code == 201
            rules = (await client.get("/api/emergency", headers=family)).json()["rules"]
            request = await client.post(f"/api/emergency/rules/{rules[0]['id']}/request", headers=family)
            assert request.status_code == 201
            pending = (await client.get("/api/emergency", headers=owner)).json()["requests"][0]
            assert pending["status"] == "waiting"
            assert (await client.post(f"/api/emergency/requests/{pending['id']}/reject", headers=owner)).status_code == 200

    anyio.run(scenario)


def test_all_categories_and_export(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client)
            for category in ("insurance", "account", "document", "anniversary", "matter", "note"):
                response = await client.post("/api/items", headers=headers, json={"category":category,"title":category,"data":{},"security_level":2})
                assert response.status_code == 201, response.text
            dashboard = await client.get("/api/dashboard", headers=headers)
            assert set(dashboard.json()["counts"]) == {"insurance", "account", "document", "anniversary", "matter", "note"}
            exported = await client.get("/api/export", headers=headers)
            assert exported.status_code == 200 and len(exported.json()["items"]) == 6

    anyio.run(scenario)
