import sqlite3

import anyio
from httpx import ASGITransport, AsyncClient

from test_full_api import create_app, login


def test_deleted_legacy_items_are_not_imported_again(tmp_path, monkeypatch):
    db_path = tmp_path / "secret_app.db"
    with sqlite3.connect(db_path) as connection:
        connection.execute("CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, category TEXT, title TEXT, data_json TEXT, created_at TEXT, updated_at TEXT)")
        connection.execute("INSERT INTO items VALUES(901,'note','旧资料','{}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
    create_app(tmp_path, monkeypatch)
    from app.full_app import initialize
    with sqlite3.connect(db_path) as connection:
        assert connection.execute("SELECT COUNT(*) FROM vault_items").fetchone()[0] == 1
        connection.execute("DELETE FROM vault_items")
    initialize()
    with sqlite3.connect(db_path) as connection:
        assert connection.execute("SELECT COUNT(*) FROM vault_items").fetchone()[0] == 0


def test_replaying_an_old_create_cannot_resurrect_a_permanently_deleted_item(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client);payload={'category':'note','title':'已删除资料','data':{},'request_id':'old-create'}
            item=(await client.post('/api/items',headers=owner,json=payload)).json()['id']
            await client.delete(f'/api/items/{item}',headers=owner);await client.delete(f'/api/items/{item}/permanent',headers=owner)
            assert (await client.post('/api/items',headers=owner,json=payload)).status_code==409
            assert (await client.get('/api/items',headers=owner)).json()==[]
    anyio.run(scenario)


def test_personal_folders_favorites_and_batch_permissions(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner = await login(client)
            family = await login(client, "family", "family123")
            item = (await client.post("/api/items", headers=owner, json={"category": "note", "title": "家庭资料", "data": {}})).json()
            folder = await client.post("/api/folders", headers=owner, json={"name": "常用"})
            assert folder.status_code == 201
            folder_id = folder.json()["id"]
            assert (await client.post("/api/folders", headers=owner, json={"name": " 常用 "})).status_code == 409
            assert (await client.post("/api/folders", headers=owner, json={"name": " "})).status_code == 422
            assert (await client.get("/api/folders", headers=family)).json() == []
            assert (await client.delete(f"/api/folders/{folder_id}", headers=family)).status_code == 404
            assert (await client.put(f"/api/folders/{folder_id}", headers=owner, json={"name": "日常资料"})).json()["name"] == "日常资料"
            url = f"/api/items/{item['id']}"
            assert (await client.put(f"{url}/preferences", headers=owner, json={"favorite": True, "folder_id": folder_id})).status_code == 200
            await client.post("/api/family", headers=owner, json={"username": "family"})
            await client.post(f"{url}/shares", headers=owner, json={"target_id": 2, "permission": "view"})
            shared = (await client.get(url, headers=family)).json()
            assert not shared["favorite"] and shared["folder_id"] is None
            assert (await client.put(f"{url}/preferences", headers=family, json={"folder_id": folder_id})).status_code == 404
            assert (await client.put(f"{url}/preferences", headers=family, json={"favorite": True})).status_code == 200
            result = await client.post("/api/items/batch", headers=family, json={"ids": [item["id"], 9999], "action": "trash"})
            assert result.status_code == 200
            assert result.json()["succeeded"] == [] and len(result.json()["failed"]) == 2
            await client.delete(f"/api/folders/{folder_id}", headers=owner)
            current = (await client.get(url, headers=owner)).json()
            assert current["favorite"] and current["folder_id"] is None
            result = (await client.post("/api/items/batch", headers=owner, json={"ids": [item["id"], item["id"], 9999], "action": "archive"})).json()
            assert result["succeeded"] == [item["id"]] and len(result["failed"]) == 1
            assert len((await client.get("/api/items?state=archived", headers=owner)).json()) == 1
            assert (await client.post("/api/items/batch", headers=owner, json={"ids": [item["id"]], "action": "restore"})).status_code == 200
            assert len((await client.get("/api/items", headers=owner)).json()) == 1

    anyio.run(scenario)


def test_old_attachment_metadata_and_clear_trash_scope(tmp_path, monkeypatch):
    app, db_path = create_app(tmp_path, monkeypatch)
    from app.full_app import initialize

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner = await login(client)
            family = await login(client, "family", "family123")
            async def create(headers, title):
                return (await client.post("/api/items", headers=headers, json={"category": "note", "title": title, "data": {}})).json()["id"]
            deleted = await create(owner, "清理资料")
            active = await create(owner, "保留资料")
            other = await create(family, "他人回收站")
            entry = (await client.post(f"/api/items/{deleted}/images", headers=owner, files={"file": ("old.png", b"old-image", "image/png")})).json()
            with sqlite3.connect(db_path) as connection:
                connection.execute("ALTER TABLE vault_images DROP COLUMN size")
                connection.execute("INSERT INTO emergency_rules(owner_id,contact_id,item_ids,wait_days) VALUES(1,2,?,7)", (f"[{deleted}]",))
                connection.execute("INSERT INTO app_reminders(owner_id,item_id,title,event_date) VALUES(1,?,'提醒','2030-01-01')", (deleted,))
            initialize()
            old = (await client.get(f"/api/items/{deleted}", headers=owner)).json()
            assert old["images"][0]["size"] == 0
            assert (await client.get(entry["url"], headers=owner)).content == b"old-image"
            await client.delete(f"/api/items/{deleted}", headers=owner)
            await client.delete(f"/api/items/{other}", headers=family)
            cleared = (await client.post("/api/trash/clear", headers=owner)).json()
            assert cleared == {"succeeded": [deleted], "failed": []}
            assert (await client.get(f"/api/items/{active}", headers=owner)).status_code == 200
            assert len((await client.get("/api/items?state=trash", headers=family)).json()) == 1
            with sqlite3.connect(db_path) as connection:
                assert connection.execute("SELECT item_ids,enabled FROM emergency_rules").fetchone() == ("[]", 0)
                assert connection.execute("SELECT COUNT(*) FROM app_reminders").fetchone()[0] == 0
            assert (await client.get(entry["url"], headers=owner)).status_code == 404
    anyio.run(scenario)


def test_pdf_text_attachments_and_permanent_deletion(tmp_path, monkeypatch):
    app, db_path = create_app(tmp_path, monkeypatch)
    from app.database import UPLOAD_DIR

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner = await login(client)
            family = await login(client, "family", "family123")
            item = (await client.post("/api/items", headers=owner, json={"category": "note", "title": "附件资料", "data": {}})).json()
            url = f"/api/items/{item['id']}"
            assert (await client.delete(f"{url}/permanent", headers=owner)).status_code == 409
            for name, content, mime in (("合同.pdf", b"%PDF-1.4\nTEST", "application/pdf"), ("说明.txt", "模拟说明".encode(), "text/plain")):
                attachment = await client.post(f"{url}/images", headers=owner, files={"file": (name, content, mime)})
                assert attachment.status_code == 201
                entry = attachment.json()
                assert entry["size"] == len(content) and entry["content_type"] == mime
                response = await client.get(entry["url"], headers=owner)
                assert response.content == content
                assert response.headers["x-content-type-options"] == "nosniff"
                assert (await client.get(entry["url"], headers=family)).status_code == 403
            assert len(list(UPLOAD_DIR.glob("*.bin"))) == 2
            assert (await client.post(f"{url}/images", headers=owner, files={"file": ("bad.pdf", b"<html>", "application/pdf")})).status_code == 400
            assert (await client.post(f"{url}/images", headers=owner, files={"file": ("bad.html", b"<html>", "text/html")})).status_code == 400
            assert (await client.post(f"{url}/images", headers=owner, files={"file": ("bad.txt", b"\xff\xfe", "text/plain")})).status_code == 400
            assert (await client.post(f"{url}/images", headers=owner, files={"file": ("large.txt", b"a" * (10 * 1024 * 1024 + 1), "text/plain")})).status_code == 400
            for index in range(7):
                assert (await client.post(f"{url}/images", headers=owner, files={"file": (f"{index}.txt", b"demo", "text/plain")})).status_code == 201
            assert (await client.post(f"{url}/images", headers=owner, files={"file": ("tenth.txt", b"demo", "text/plain")})).status_code == 400
            await client.delete(url, headers=owner)
            assert (await client.get(f"{url}?include_deleted=true", headers=owner)).json()["can_restore"]
            assert (await client.get(f"{url}?include_deleted=true", headers=family)).status_code in (403, 404)
            assert (await client.delete(f"{url}/permanent", headers=family)).status_code in (403, 404)
            assert (await client.delete(f"{url}/permanent", headers=owner)).status_code == 200
            assert list(UPLOAD_DIR.glob("*.bin")) == []
            with sqlite3.connect(db_path) as connection:
                assert connection.execute("SELECT COUNT(*) FROM vault_images").fetchone()[0] == 0
            assert (await client.get("/api/items?state=trash", headers=owner)).json() == []

    anyio.run(scenario)
