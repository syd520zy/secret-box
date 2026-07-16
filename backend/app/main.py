import json
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .database import UPLOAD_DIR, connect, init_database, row_to_item
from .ocr import recognize_document


ALLOWED_CATEGORIES = {"insurance", "account", "document"}
ALLOWED_IMAGE_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
MAX_IMAGE_SIZE = 10 * 1024 * 1024


class ItemPayload(BaseModel):
    category: str
    title: str = Field(min_length=1, max_length=100)
    data: dict[str, str] = Field(default_factory=dict)


def image_dict(row) -> dict:
    return {
        "id": row["id"],
        "file_name": row["file_name"],
        "url": f"/uploads/{row['stored_name']}",
    }


def load_item(item_id: int) -> dict:
    with connect() as connection:
        row = connection.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="资料不存在")
        image_rows = connection.execute(
            "SELECT * FROM images WHERE item_id = ? ORDER BY id", (item_id,)
        ).fetchall()
    return row_to_item(row, [image_dict(image) for image in image_rows])


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_database()
    yield


app = FastAPI(title="安心匣 MVP API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
init_database()
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.post("/api/ocr/document")
async def ocr_document(file: UploadFile = File(...)):
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=400, detail="仅支持 JPG、PNG、WebP 图片")
    content = await file.read(MAX_IMAGE_SIZE + 1)
    if len(content) > MAX_IMAGE_SIZE:
        raise HTTPException(status_code=400, detail="单张图片不能超过 10MB")
    if not content:
        raise HTTPException(status_code=400, detail="图片内容为空")
    try:
        return await run_in_threadpool(recognize_document, content)
    except Exception as error:
        raise HTTPException(status_code=422, detail="图片识别失败，请换一张更清晰的图片") from error


@app.get("/api/items")
async def list_items(category: str | None = Query(default=None)):
    if category and category not in ALLOWED_CATEGORIES:
        raise HTTPException(status_code=400, detail="不支持的资料类型")
    sql = "SELECT * FROM items"
    params: tuple = ()
    if category:
        sql += " WHERE category = ?"
        params = (category,)
    sql += " ORDER BY updated_at DESC, id DESC"
    with connect() as connection:
        rows = connection.execute(sql, params).fetchall()
        result = []
        for row in rows:
            image_rows = connection.execute(
                "SELECT * FROM images WHERE item_id = ? ORDER BY id", (row["id"],)
            ).fetchall()
            result.append(row_to_item(row, [image_dict(image) for image in image_rows]))
    return result


@app.get("/api/items/{item_id}")
async def get_item(item_id: int):
    return load_item(item_id)


@app.post("/api/items", status_code=201)
async def create_item(payload: ItemPayload):
    if payload.category not in ALLOWED_CATEGORIES:
        raise HTTPException(status_code=400, detail="不支持的资料类型")
    with connect() as connection:
        cursor = connection.execute(
            "INSERT INTO items (category, title, data_json) VALUES (?, ?, ?)",
            (payload.category, payload.title.strip(), json.dumps(payload.data, ensure_ascii=False)),
        )
        item_id = cursor.lastrowid
    return load_item(item_id)


@app.put("/api/items/{item_id}")
async def update_item(item_id: int, payload: ItemPayload):
    if payload.category not in ALLOWED_CATEGORIES:
        raise HTTPException(status_code=400, detail="不支持的资料类型")
    with connect() as connection:
        cursor = connection.execute(
            """
            UPDATE items
            SET category = ?, title = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (payload.category, payload.title.strip(), json.dumps(payload.data, ensure_ascii=False), item_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="资料不存在")
    return load_item(item_id)


@app.delete("/api/items/{item_id}", status_code=204)
async def delete_item(item_id: int):
    with connect() as connection:
        image_rows = connection.execute(
            "SELECT stored_name FROM images WHERE item_id = ?", (item_id,)
        ).fetchall()
        cursor = connection.execute("DELETE FROM items WHERE id = ?", (item_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="资料不存在")
    for image in image_rows:
        (UPLOAD_DIR / image["stored_name"]).unlink(missing_ok=True)


@app.post("/api/items/{item_id}/images", status_code=201)
async def upload_image(item_id: int, file: UploadFile = File(...)):
    load_item(item_id)
    extension = ALLOWED_IMAGE_TYPES.get(file.content_type or "")
    if not extension:
        raise HTTPException(status_code=400, detail="仅支持 JPG、PNG、WebP 图片")

    stored_name = f"{uuid.uuid4().hex}{extension}"
    target = UPLOAD_DIR / stored_name
    size = 0
    try:
        with target.open("wb") as output:
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_IMAGE_SIZE:
                    raise HTTPException(status_code=400, detail="单张图片不能超过 10MB")
                output.write(chunk)
        with connect() as connection:
            cursor = connection.execute(
                "INSERT INTO images (item_id, file_name, stored_name, content_type) VALUES (?, ?, ?, ?)",
                (item_id, Path(file.filename or "image").name, stored_name, file.content_type),
            )
            image_id = cursor.lastrowid
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return {"id": image_id, "file_name": file.filename, "url": f"/uploads/{stored_name}"}


@app.delete("/api/items/{item_id}/images/{image_id}", status_code=204)
async def delete_image(item_id: int, image_id: int):
    with connect() as connection:
        row = connection.execute(
            "SELECT stored_name FROM images WHERE id = ? AND item_id = ?", (image_id, item_id)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="图片不存在")
        connection.execute("DELETE FROM images WHERE id = ?", (image_id,))
    (UPLOAD_DIR / row["stored_name"]).unlink(missing_ok=True)

# 完整本地版应用。保留上方旧 MVP 定义是为了兼容已有数据导入；对外导出此应用实例。
from .full_app import app as app
