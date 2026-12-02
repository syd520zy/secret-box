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
    # Explicit demo identities for isolated tests; production startup creates none.
    with app.full_app.db() as connection:
        for user_id, username, name, password in ((1, "owner", "测试本人", "owner123"), (2, "family", "测试家人", "family123")):
            connection.execute("INSERT INTO app_users(id,username,display_name,password_hash) VALUES(?,?,?,?)", (user_id,username,name,app.full_app.hash_password(password)))
    app.full_app.initialize()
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
            for category in ("insurance", "account", "document", "anniversary", "matter", "note", "card"):
                response = await client.post("/api/items", headers=headers, json={"category":category,"title":category,"data":{},"security_level":2})
                assert response.status_code == 201, response.text
            dashboard = await client.get("/api/dashboard", headers=headers)
            assert set(dashboard.json()["counts"]) == {"insurance", "account", "document", "anniversary", "matter", "note", "card"}
            exported = await client.get("/api/export", headers=headers)
            assert exported.status_code == 200 and len(exported.json()["items"]) == 7

    anyio.run(scenario)


def test_item_capabilities_and_revoked_attachment_access(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner = await login(client)
            family = await login(client, "family", "family123")
            payload = {"category": "insurance", "title": "共享保单", "data": {}}
            item = (await client.post("/api/items", headers=owner, json=payload)).json()
            item_url = f"/api/items/{item['id']}"
            assert item["can_edit"] and item["can_delete"] and item["can_archive"]
            image = (await client.post(f"{item_url}/images", headers=owner, files={"file": ("proof.png", b"proof", "image/png")})).json()
            assert (await client.get(item_url, headers=family)).status_code == 403
            await client.post("/api/family", headers=owner, json={"username": "family"})
            member_id = (await client.get("/api/auth/me", headers=family)).json()["id"]
            for permission in ("view", "edit"):
                await client.post(f"{item_url}/shares", headers=owner, json={"target_id": member_id, "permission": permission})
                shared = (await client.get(item_url, headers=family)).json()
                listed = (await client.get("/api/items", headers=family)).json()[0]
                assert listed == shared
                assert shared["can_edit"] == (permission == "edit")
                assert not shared["can_delete"] and not shared["can_archive"]
                assert (await client.post(f"{item_url}/archive", headers=family)).status_code == 403
                assert (await client.delete(item_url, headers=family)).status_code == 403
                if permission == "view":
                    assert (await client.put(item_url, headers=family, json=payload)).status_code == 403
                    assert (await client.delete(f"{item_url}/images/{image['id']}", headers=family)).status_code == 403
            await client.delete(f"{item_url}/shares/{member_id}", headers=owner)
            assert (await client.get(image["url"], headers=family)).status_code == 403
            assert (await client.get(item_url, headers=family)).status_code == 403

    anyio.run(scenario)


def test_edit_mask_keeps_password_and_restore_keeps_attachment(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client)
            item = (await client.post("/api/items", headers=headers, json={"category": "account", "title": "邮箱", "data": {"password": "original"}})).json()
            url = f"/api/items/{item['id']}"
            await client.put(url, headers=headers, json={"category": "account", "title": "新名称", "data": item["data"]})
            assert (await client.post(f"{url}/reveal", headers=headers, json={"password": "owner123"})).json()["data"]["password"] == "original"
            image = (await client.post(f"{url}/images", headers=headers, files={"file": ("proof.png", b"proof", "image/png")})).json()
            await client.delete(url, headers=headers)
            assert (await client.get(image["url"], headers=headers)).status_code == 200
            await client.post(f"{url}/restore", headers=headers)
            assert (await client.get(image["url"], headers=headers)).content == b"proof"

    anyio.run(scenario)


def test_custom_fields_and_card_masking(tmp_path, monkeypatch):
    app, db_path = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client)
            payload = {"category": "card", "title": "模拟银行卡", "data": {"number": "6222000000000000", "cvv": "321"},
                       "custom_fields": [{"id": "a", "label": "恢复口令", "kind": "hidden", "value": "private-demo"}, {"id": "b", "label": "说明", "kind": "text", "value": "测试"}]}
            created = await client.post("/api/items", headers=headers, json=payload)
            assert created.status_code == 201
            item = created.json()
            assert item["security_level"] == 3
            assert item["data"]["number"] == "••••••••"
            assert item["custom_fields"][0]["value"] == "••••••••"
            assert "__custom_fields" not in item["data"]
            url = f"/api/items/{item['id']}"
            payload.update(title="新名称", data=item["data"], custom_fields=list(reversed(item["custom_fields"])))
            assert (await client.put(url, headers=headers, json=payload)).status_code == 200
            revealed = (await client.post(f"{url}/reveal", headers=headers, json={"password": "owner123"})).json()
            assert revealed["data"]["number"] == "6222000000000000"
            assert revealed["custom_fields"][1]["value"] == "private-demo"
            assert (await client.post(f"{url}/reveal", headers=headers, json={"password": "wrong"})).status_code == 403
            payload["custom_fields"][1]["kind"] = "text"
            assert (await client.put(url, headers=headers, json=payload)).status_code == 422
            payload.pop("custom_fields")
            assert (await client.put(url, headers=headers, json=payload)).status_code == 200
            assert len((await client.get(url, headers=headers)).json()["custom_fields"]) == 2
            payload["custom_fields"] = []
            await client.put(url, headers=headers, json=payload)
            assert (await client.get(url, headers=headers)).json()["custom_fields"] == []
        with sqlite3.connect(db_path) as connection:
            raw = connection.execute("SELECT encrypted_data FROM vault_items").fetchone()[0]
            assert "6222000000000000" not in raw and "private-demo" not in raw

    anyio.run(scenario)


def test_reject_invalid_custom_fields(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client)
            base = {"category": "note", "title": "测试", "data": {}}
            for fields in (
                [{"id": "a", "label": "   ", "value": "x"}],
                [{"id": "a", "label": "A"}, {"id": "a", "label": "B"}],
                [{"id": "a", "label": "A", "kind": "unsupported"}],
                [{"id": "a", "label": "日期", "kind": "date", "value": "2026-99-99"}],
            ):
                assert (await client.post("/api/items", headers=headers, json=base | {"custom_fields": fields})).status_code == 422

    anyio.run(scenario)


def test_lost_response_retries_do_not_duplicate_item_or_image(tmp_path, monkeypatch):
    app, db_path = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client)
            payload = {"category": "note", "title": "重复请求", "data": {}, "request_id": "create-demo"}
            first = await client.post("/api/items", headers=headers, json=payload)
            retried = await client.post("/api/items", headers=headers, json=payload)
            assert first.json()["id"] == retried.json()["id"]
            assert retried.json()["replayed"]
            assert (await client.post("/api/items", headers=headers, json=payload | {"title": "不同内容"})).status_code == 409
            url = f"/api/items/{first.json()['id']}/images"
            options = {"headers": headers, "files": {"file": ("demo.png", b"demo", "image/png")}, "data": {"request_id": "image-demo"}}
            image = await client.post(url, **options)
            second = await client.post(url, **options)
            assert image.json()["id"] == second.json()["id"]
        with sqlite3.connect(db_path) as connection:
            assert connection.execute("SELECT COUNT(*) FROM vault_items").fetchone()[0] == 1
            assert connection.execute("SELECT COUNT(*) FROM vault_images").fetchone()[0] == 1

    anyio.run(scenario)


def test_ocr_busy_and_invalid_image_are_actionable(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)
    from app import full_app

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client)
            for error, status in ((full_app.OCRBusy("稍后重试"), 429), (ValueError("invalid image"), 422)):
                def fail(_content):
                    raise error
                monkeypatch.setattr(full_app, "recognize_document", fail)
                result = await client.post("/api/ocr/document", headers=headers, files={"file": ("demo.png", b"test", "image/png")})
                assert result.status_code == status
                assert result.json()["detail"]

    anyio.run(scenario)
