import importlib

import anyio
import pytest
from httpx import ASGITransport, AsyncClient

from app.ocr import parse_document_text

# 这些用例覆盖旧的无登录 MVP 接口，保留作迁移参考；完整本地版由 test_full_api.py 覆盖。
pytestmark = pytest.mark.skip(reason="旧 MVP 接口已由带本地登录的完整接口替代")


def create_app(tmp_path, monkeypatch):
    monkeypatch.setenv("SECRET_APP_DATA_DIR", str(tmp_path))
    import app.database
    import app.main

    importlib.reload(app.database)
    importlib.reload(app.main)
    return app.main.app


def test_crud_and_image(tmp_path, monkeypatch):
    app = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            created = await client.post(
            "/api/items",
            json={"category": "insurance", "title": "医疗险", "data": {"company": "示例保险"}},
        )
            assert created.status_code == 201
            item_id = created.json()["id"]

            uploaded = await client.post(
                f"/api/items/{item_id}/images",
                files={"file": ("policy.png", b"not-a-real-png", "image/png")},
            )
            assert uploaded.status_code == 201
            image_url = uploaded.json()["url"]
            assert (tmp_path / "uploads" / image_url.rsplit("/", 1)[-1]).exists()

            listed = await client.get("/api/items", params={"category": "insurance"})
            assert listed.status_code == 200
            assert listed.json()[0]["images"][0]["url"] == image_url

            updated = await client.put(
                f"/api/items/{item_id}",
                json={"category": "insurance", "title": "医疗险（已更新）", "data": {"company": "示例保险"}},
            )
            assert updated.status_code == 200
            assert updated.json()["title"] == "医疗险（已更新）"

            assert (await client.delete(f"/api/items/{item_id}")).status_code == 204
            assert (await client.get(f"/api/items/{item_id}")).status_code == 404

    anyio.run(scenario)


def test_rejects_unknown_category(tmp_path, monkeypatch):
    app = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post(
                "/api/items", json={"category": "other", "title": "x", "data": {}}
            )
            assert response.status_code == 400

    anyio.run(scenario)


def test_parse_mainland_id_card_fields():
    fields = parse_document_text(
        [
            "居民身份证",
            "姓名 张三",
            "公民身份号码 11010519491231002X",
            "签发机关 北京市公安局东城分局",
            "有效期限 2020.01.01-2040.01.01",
        ]
    )

    assert fields == {
        "document_type": "居民身份证",
        "document_number": "11010519491231002X",
        "holder_name": "张三",
        "issue_authority": "北京市公安局东城分局",
        "issue_date": "2020-01-01",
        "expiry_date": "2040-01-01",
    }


def test_ocr_rejects_non_image(tmp_path, monkeypatch):
    app = create_app(tmp_path, monkeypatch)

    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post(
                "/api/ocr/document", files={"file": ("document.txt", b"text", "text/plain")}
            )
            assert response.status_code == 400

    anyio.run(scenario)
