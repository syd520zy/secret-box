import hashlib
import hmac
import json
import secrets
import sqlite3
import uuid
import calendar
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote
from typing import Literal

from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .database import DATA_DIR, DB_PATH, UPLOAD_DIR
from .ocr import OCRBusy, recognize_document


CATEGORIES = {"insurance", "account", "document", "anniversary", "matter", "note", "card", "contract"}
SENSITIVE_FIELDS = {"account": {"password", "two_factor"}, "document": {"document_number"}, "card": {"number", "cvv", "pin"}}
SEARCH_FIELDS = {'insurance':('company','policy_holder','insured_person','policy_number'),'account':('platform','username'),'document':('document_type','holder_name'),'anniversary':('person',),'matter':('matter_type','owner'),'note':(),'card':('bank','holder_name'),'contract':('contract_type','number','party_a','party_b','subject')}
IMAGE_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
ATTACHMENT_TYPES = IMAGE_TYPES | {"application/pdf": ".pdf", "text/plain": ".txt"}
MAX_IMAGE_SIZE = 10 * 1024 * 1024
MASK = "••••••••"
KEY_PATH = DATA_DIR / "secret.key"
bearer = HTTPBearer(auto_error=False)


@contextmanager
def db():
    connection = sqlite3.connect(DB_PATH, timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA busy_timeout=5000")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 260_000).hex()
    return f"{salt}${digest}"


def check_password(password: str, stored: str) -> bool:
    try:
        salt, _ = stored.split("$", 1)
        return secrets.compare_digest(hash_password(password, salt), stored)
    except ValueError:
        return False


def cipher() -> Fernet:
    if not KEY_PATH.exists():
        KEY_PATH.write_bytes(Fernet.generate_key())
    return Fernet(KEY_PATH.read_bytes())


def encrypt_json(value: dict) -> str:
    return cipher().encrypt(json.dumps(value, ensure_ascii=False).encode()).decode()


def decrypt_json(value: str) -> dict:
    try:
        return json.loads(cipher().decrypt(value.encode()))
    except (InvalidToken, ValueError, json.JSONDecodeError) as error:
        raise HTTPException(500, "资料解密失败，请确认数据目录中的 secret.key 未丢失") from error


SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS request_receipts (owner_id INTEGER NOT NULL, operation TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, object_id INTEGER NOT NULL, PRIMARY KEY(owner_id,operation,request_id));
CREATE TABLE IF NOT EXISTS app_users (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS app_sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vault_items (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, category TEXT NOT NULL, title TEXT NOT NULL, encrypted_data TEXT NOT NULL, security_level INTEGER NOT NULL DEFAULT 2, archived_at TEXT, deleted_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS vault_images (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE, file_name TEXT NOT NULL, stored_name TEXT UNIQUE NOT NULL, content_type TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS app_reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, item_id INTEGER REFERENCES vault_items(id) ON DELETE CASCADE, title TEXT NOT NULL, event_date TEXT NOT NULL, advance_days INTEGER NOT NULL DEFAULT 0, repeat_rule TEXT NOT NULL DEFAULT 'none', enabled INTEGER NOT NULL DEFAULT 1, completed_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS family_members (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, member_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, relationship TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(owner_id,member_id));
CREATE TABLE IF NOT EXISTS item_shares (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE, owner_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, target_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, permission TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(item_id,target_id));
CREATE TABLE IF NOT EXISTS emergency_rules (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, contact_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, item_ids TEXT NOT NULL, wait_days INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(owner_id,contact_id));
CREATE TABLE IF NOT EXISTS emergency_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER NOT NULL REFERENCES emergency_rules(id) ON DELETE CASCADE, requester_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, status TEXT NOT NULL, release_at TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, resolved_at TEXT);
CREATE TABLE IF NOT EXISTS app_notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, kind TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, read_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES app_users(id), action TEXT NOT NULL, object_type TEXT NOT NULL, object_id INTEGER, detail TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_vault_owner ON vault_items(owner_id,category,deleted_at);
CREATE INDEX IF NOT EXISTS idx_reminder_owner ON app_reminders(owner_id,event_date);
CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES app_users(id), name TEXT COLLATE NOCASE NOT NULL, UNIQUE(owner_id,name));
CREATE TABLE IF NOT EXISTS item_preferences (user_id INTEGER NOT NULL REFERENCES app_users(id), item_id INTEGER NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE, favorite INTEGER NOT NULL DEFAULT 0, folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL, PRIMARY KEY(user_id,item_id));
CREATE TABLE IF NOT EXISTS family_invitations (token_hash TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES app_users(id), expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE IF NOT EXISTS backup_item_keys (item_id INTEGER PRIMARY KEY REFERENCES vault_items(id) ON DELETE CASCADE, source_key TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS backup_reminder_keys (reminder_id INTEGER PRIMARY KEY REFERENCES app_reminders(id) ON DELETE CASCADE, source_key TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS backup_jobs (token_hash TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES app_users(id), stage_name TEXT NOT NULL, manifest TEXT NOT NULL, expires_at TEXT NOT NULL, result TEXT);
"""


def initialize() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    cipher()
    with db() as connection:
        connection.executescript(SCHEMA)
        # Older versions allowed a shared item to be changed into a login.
        connection.execute("DELETE FROM item_shares WHERE item_id IN (SELECT id FROM vault_items WHERE category='account')")
        if "size" not in {column["name"] for column in connection.execute("PRAGMA table_info(vault_images)")}:
            connection.execute("ALTER TABLE vault_images ADD COLUMN size INTEGER NOT NULL DEFAULT 0")
        if connection.execute("SELECT 1 FROM app_users LIMIT 1").fetchone() is None:
            return
        old_exists = connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='items'").fetchone()
        empty = connection.execute("SELECT 1 FROM vault_items LIMIT 1").fetchone() is None
        migrated = connection.execute("SELECT 1 FROM app_meta WHERE key='legacy_imported'").fetchone()
        if old_exists and empty and not migrated:
            for row in connection.execute("SELECT * FROM items").fetchall():
                connection.execute("INSERT INTO vault_items(id,owner_id,category,title,encrypted_data,created_at,updated_at) VALUES(?,1,?,?,?,?,?)", (row["id"], row["category"], row["title"], encrypt_json(json.loads(row["data_json"])), row["created_at"], row["updated_at"]))
            old_images = connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='images'").fetchone()
            if old_images:
                for image in connection.execute("SELECT * FROM images").fetchall():
                    source = UPLOAD_DIR / image["stored_name"]
                    if not source.exists():
                        continue
                    stored = f"{uuid.uuid4().hex}.bin"
                    (UPLOAD_DIR / stored).write_bytes(cipher().encrypt(source.read_bytes()))
                    connection.execute("INSERT INTO vault_images(item_id,file_name,stored_name,content_type,created_at) VALUES(?,?,?,?,?)", (image["item_id"], image["file_name"], stored, image["content_type"], image["created_at"]))
        connection.execute("INSERT OR IGNORE INTO app_meta(key,value) VALUES('legacy_imported','1')")


def audit(user_id: int, action: str, object_type: str, object_id: int | None = None, detail: str = "") -> None:
    with db() as connection:
        connection.execute("INSERT INTO audit_logs(user_id,action,object_type,object_id,detail) VALUES(?,?,?,?,?)", (user_id, action, object_type, object_id, detail))


def notify(user_id: int, kind: str, title: str, content: str) -> None:
    with db() as connection:
        connection.execute("INSERT INTO app_notifications(user_id,kind,title,content) VALUES(?,?,?,?)", (user_id, kind, title, content))


def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), token: str | None = Query(default=None)):
    raw_token = credentials.credentials if credentials else token
    if not raw_token:
        raise HTTPException(401, "请先登录")
    digest = hashlib.sha256(raw_token.encode()).hexdigest()
    with db() as connection:
        row = connection.execute("SELECT u.* FROM app_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?", (digest, datetime.now(timezone.utc).isoformat())).fetchone()
    if not row:
        raise HTTPException(401, "登录已过期，请重新登录")
    return row


def access_row(item_id: int, user_id: int, edit: bool = False, include_deleted: bool = False):
    with db() as connection:
        row = connection.execute("SELECT * FROM vault_items WHERE id=?" + ("" if include_deleted else " AND deleted_at IS NULL"), (item_id,)).fetchone()
        if not row:
            raise HTTPException(404, "资料不存在")
        if row["owner_id"] == user_id:
            return row
        if row["deleted_at"]: raise HTTPException(403, "没有访问权限")
        share = connection.execute("SELECT permission FROM item_shares WHERE item_id=? AND target_id=?", (item_id, user_id)).fetchone()
        if share and (not edit or share["permission"] == "edit"):
            return row
        released_rules = connection.execute("SELECT r.item_ids FROM emergency_requests q JOIN emergency_rules r ON r.id=q.rule_id WHERE q.requester_id=? AND q.status='released'", (user_id,)).fetchall()
        if not edit and any(item_id in json.loads(rule["item_ids"]) for rule in released_rules):
            return row
    raise HTTPException(403, "没有访问权限")


def serialize_item(row, user_id: int, reveal: bool = False, related: dict | None = None) -> dict:
    data = decrypt_json(row["encrypted_data"])
    custom_fields = json.loads(data.pop("__custom_fields", "[]"))
    if not reveal:
        for key in SENSITIVE_FIELDS.get(row["category"], set()):
            if data.get(key): data[key] = MASK
        for field in custom_fields:
            if field["kind"] == "hidden" and field["value"]: field["value"] = MASK
    if related is None:
        with db() as connection:
            images = [dict(image) for image in connection.execute("SELECT id,file_name,content_type,size FROM vault_images WHERE item_id=? ORDER BY id", (row["id"],))]
            shares = [dict(item) for item in connection.execute("SELECT s.target_id,u.display_name,s.permission FROM item_shares s JOIN app_users u ON u.id=s.target_id WHERE s.item_id=?", (row["id"],))]
            preference = connection.execute("SELECT favorite,folder_id FROM item_preferences WHERE user_id=? AND item_id=?", (user_id,row["id"])).fetchone()
    else:
        images = related["images"].get(row["id"], [])
        shares = related["shares"].get(row["id"], [])
        preference = related["preferences"].get(row["id"])
    images = [image | {"url": f"/api/images/{image['id']}"} for image in images]
    result = dict(row)
    result.pop("encrypted_data")
    result["data"] = data
    result["custom_fields"] = custom_fields
    result["images"] = images
    result["is_owner"] = row["owner_id"] == user_id
    result["shared_with"] = shares if result["is_owner"] else []
    if 'owner_name' not in result:
        with db() as connection:
            owner = connection.execute('SELECT display_name FROM app_users WHERE id=?',(row['owner_id'],)).fetchone()
        result['owner_name'] = owner['display_name']
    result["favorite"] = bool(preference and preference["favorite"])
    result["folder_id"] = preference["folder_id"] if preference else None
    share = next((entry for entry in shares if entry["target_id"] == user_id), None)
    result["can_edit"] = not row["deleted_at"] and (result["is_owner"] or bool(share and share["permission"] == "edit"))
    result["can_archive"] = result["is_owner"] and not row["deleted_at"]
    result["can_delete"] = result["is_owner"] and not row["deleted_at"]
    result["can_restore"] = result["is_owner"] and bool(row["deleted_at"])
    return result


class LoginPayload(BaseModel):
    username: str
    password: str


class SetupPayload(BaseModel):
    username: str = Field(pattern=r"^[a-zA-Z0-9_.-]{3,64}$")
    display_name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=12, max_length=128)


class ChangePasswordPayload(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=12, max_length=128)


class JoinPayload(SetupPayload):
    code: str = Field(min_length=1, max_length=128)


class CustomField(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=80)
    kind: Literal["text", "hidden", "date"] = "text"
    value: str = Field(default="", max_length=10000)


class ItemPayload(BaseModel):
    category: str
    title: str = Field(min_length=1, max_length=100)
    data: dict[str, str] = Field(default_factory=dict)
    security_level: int = Field(default=2, ge=1, le=3)
    custom_fields: list[CustomField] | None = Field(default=None, max_length=50)
    request_id: str | None = Field(default=None, min_length=1, max_length=128)


def request_fingerprint(content: bytes) -> str:
    cipher()
    return hmac.new(KEY_PATH.read_bytes(), content, hashlib.sha256).hexdigest()


def payload_data(payload: ItemPayload, previous: dict | None = None) -> dict:
    if "__custom_fields" in payload.data:
        raise HTTPException(422, "资料包含保留字段")
    data = dict(payload.data)
    previous = previous or {}
    for key in SENSITIVE_FIELDS.get(payload.category, set()):
        if data.get(key) == MASK:
            data[key] = previous.get(key, "")
    previous_fields = json.loads(previous.get("__custom_fields", "[]"))
    if payload.custom_fields is None:
        custom_fields = previous_fields
    else:
        custom_fields = [field.model_dump() for field in payload.custom_fields]
        ids = [field["id"] for field in custom_fields]
        if len(ids) != len(set(ids)) or any(not field["label"].strip() for field in custom_fields):
            raise HTTPException(422, "自定义字段名称不能为空，标识不能重复")
        old = {field["id"]: field for field in previous_fields}
        for field in custom_fields:
            if field["value"] == MASK and field["id"] in old:
                if field["kind"] != old[field["id"]]["kind"]:
                    raise HTTPException(422, "请先验证并显示内容，再修改隐藏字段类型")
                field["value"] = old[field["id"]]["value"]
            if field["kind"] == "date" and field["value"]:
                try: date.fromisoformat(field["value"])
                except ValueError as error: raise HTTPException(422, "自定义日期格式无效") from error
    data["__custom_fields"] = json.dumps(custom_fields, ensure_ascii=False)
    return data


class ReminderPayload(BaseModel):
    item_id: int | None = Field(default=None, gt=0)
    title: str = Field(min_length=1, max_length=100)
    event_date: date
    advance_days: int = Field(default=0, ge=0, le=365)
    repeat_rule: str = "none"
    enabled: bool = True
    request_id: str | None = Field(default=None, min_length=1, max_length=128)


class FamilyPayload(BaseModel):
    username: str
    relationship: str = "家人"


class SharePayload(BaseModel):
    target_id: int
    permission: str = "view"


class EmergencyPayload(BaseModel):
    contact_id: int
    item_ids: list[int]
    wait_days: int = Field(default=7, ge=1, le=30)


class PasswordPayload(BaseModel):
    password: str


class FolderPayload(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class PreferencePayload(BaseModel):
    favorite: bool | None = None
    folder_id: int | None = None


class BatchPayload(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)
    action: Literal["move", "archive", "trash", "restore"]
    folder_id: int | None = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize()
    yield


app = FastAPI(title="安心匣 API", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False, allow_methods=["*"], allow_headers=["*"])
initialize()


@app.get("/api/health")
def health(): return {"status": "ok"}


@app.post("/api/auth/login")
def login(payload: LoginPayload):
    with db() as connection:
        user = connection.execute("SELECT * FROM app_users WHERE username=?", (payload.username,)).fetchone()
        if not user or not check_password(payload.password, user["password_hash"]):
            raise HTTPException(401, "账号或密码错误")
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
        connection.execute("INSERT INTO app_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)", (hashlib.sha256(token.encode()).hexdigest(), user["id"], expires))
    audit(user["id"], "login", "session")
    return {"token": token, "user": {"id": user["id"], "username": user["username"], "display_name": user["display_name"]}}


@app.get("/api/auth/status")
def account_status():
    with db() as connection:
        return {"needs_setup": connection.execute("SELECT 1 FROM app_users LIMIT 1").fetchone() is None}


@app.post("/api/auth/setup", status_code=201)
def setup_account(payload: SetupPayload):
    name = payload.display_name.strip()
    if not name: raise HTTPException(422, "称呼不能为空")
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if connection.execute("SELECT 1 FROM app_users LIMIT 1").fetchone():
            raise HTTPException(409, "账户已经初始化，请使用现有账号登录")
        connection.execute("INSERT INTO app_users(id,username,display_name,password_hash) VALUES(1,?,?,?)", (payload.username,name,hash_password(payload.password)))
    initialize()
    return login(LoginPayload(username=payload.username, password=payload.password))


@app.post("/api/auth/password")
def change_password(payload: ChangePasswordPayload, user=Depends(current_user)):
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        latest = connection.execute("SELECT password_hash FROM app_users WHERE id=?", (user["id"],)).fetchone()
        if not check_password(payload.current_password, latest["password_hash"]):
            raise HTTPException(400, "原密码不正确")
        if payload.current_password == payload.new_password:
            raise HTTPException(400, "新密码不能与原密码相同")
        connection.execute("UPDATE app_users SET password_hash=? WHERE id=?", (hash_password(payload.new_password),user["id"]))
        connection.execute("DELETE FROM app_sessions WHERE user_id=?", (user["id"],))
    audit(user["id"], "password_change", "user", user["id"])
    return {"ok": True}


@app.get("/api/auth/me")
def me(user=Depends(current_user)): return {"id": user["id"], "username": user["username"], "display_name": user["display_name"]}


@app.post("/api/auth/logout", status_code=204)
def logout(credentials: HTTPAuthorizationCredentials = Depends(bearer), user=Depends(current_user)):
    with db() as connection: connection.execute("DELETE FROM app_sessions WHERE token_hash=?", (hashlib.sha256(credentials.credentials.encode()).hexdigest(),))
    audit(user["id"], "logout", "session")


@app.post("/api/auth/wechat")
def wechat_placeholder(): raise HTTPException(501, "微信登录将在配置 AppID 和密钥后启用")


@app.get("/api/dashboard")
def dashboard(user=Depends(current_user)):
    today = date.today()
    with db() as connection:
        counts = {row["category"]: row["count"] for row in connection.execute("SELECT category,COUNT(*) count FROM vault_items WHERE owner_id=? AND deleted_at IS NULL AND archived_at IS NULL GROUP BY category", (user["id"],))}
        reminders = [dict(row) for row in connection.execute("SELECT r.* FROM app_reminders r LEFT JOIN vault_items v ON v.id=r.item_id WHERE r.owner_id=? AND r.enabled=1 AND r.completed_at IS NULL AND (r.item_id IS NULL OR (v.id IS NOT NULL AND v.archived_at IS NULL AND v.deleted_at IS NULL)) ORDER BY r.event_date LIMIT 8", (user["id"],))]
        unread = connection.execute("SELECT COUNT(*) count FROM app_notifications WHERE user_id=? AND read_at IS NULL", (user["id"],)).fetchone()["count"]
    for reminder in reminders:
        event = date.fromisoformat(reminder["event_date"])
        reminder["due"] = today >= event - timedelta(days=reminder["advance_days"])
        reminder["days_left"] = (event - today).days
    return {"counts": counts, "reminders": reminders, "unread_notifications": unread}


@app.get("/api/items")
def list_items(category: str | None = None, q: str = "", state: str = "active", user=Depends(current_user)):
    if state in {"trash", "archived"}:
        clauses, params = ["v.owner_id=?"], [user["id"]]
    else:
        clauses, params = ["(v.owner_id=? OR s.target_id=?)"], [user["id"], user["id"]]
    if category:
        if category not in CATEGORIES: raise HTTPException(400, "不支持的资料类型")
        clauses.append("v.category=?"); params.append(category)
    if state == "trash": clauses.append("v.deleted_at IS NOT NULL")
    elif state == "archived": clauses.extend(["v.deleted_at IS NULL", "v.archived_at IS NOT NULL"])
    else: clauses.extend(["v.deleted_at IS NULL", "v.archived_at IS NULL"])
    with db() as connection:
        rows = connection.execute(f"SELECT DISTINCT v.*,u.display_name owner_name FROM vault_items v JOIN app_users u ON u.id=v.owner_id LEFT JOIN item_shares s ON s.item_id=v.id WHERE {' AND '.join(clauses)} ORDER BY v.updated_at DESC,v.id DESC", tuple(params)).fetchall()
        related = {"images": {}, "shares": {}, "preferences": {}}
        # Fetch metadata in bounded batches instead of opening two connections per item.
        for offset in range(0, len(rows), 400):
            ids = [row["id"] for row in rows[offset:offset + 400]]
            placeholders = ",".join("?" for _ in ids)
            for image in connection.execute(f"SELECT item_id,id,file_name,content_type,size FROM vault_images WHERE item_id IN ({placeholders}) ORDER BY id", ids):
                related["images"].setdefault(image["item_id"], []).append({key: image[key] for key in ("id", "file_name", "content_type", "size")})
            for share in connection.execute(f"SELECT s.item_id,s.target_id,u.display_name,s.permission FROM item_shares s JOIN app_users u ON u.id=s.target_id WHERE s.item_id IN ({placeholders})", ids):
                related["shares"].setdefault(share["item_id"], []).append({key: share[key] for key in ("target_id", "display_name", "permission")})
            for preference in connection.execute(f"SELECT * FROM item_preferences WHERE user_id=? AND item_id IN ({placeholders})", [user["id"], *ids]):
                related["preferences"][preference["item_id"]] = dict(preference)
    result=[serialize_item(row, user["id"], related=related) for row in rows]
    if q:
        keyword=q.strip().casefold()
        result=[item for item in result if keyword in ' '.join([item['title'],*(item['data'].get(field,'') for field in SEARCH_FIELDS[item['category']])]).casefold()]
    return result


@app.get("/api/items/{item_id}")
def get_item(item_id: int, include_deleted: bool = False, user=Depends(current_user)):
    return serialize_item(access_row(item_id, user["id"], include_deleted=include_deleted), user["id"])


@app.post("/api/items", status_code=201)
def create_item(payload: ItemPayload, user=Depends(current_user)):
    if payload.category not in CATEGORIES: raise HTTPException(400, "不支持的资料类型")
    title = payload.title.strip()
    if not title: raise HTTPException(422, "资料名称不能为空")
    level = 3 if payload.category in {"account", "document", "card"} else payload.security_level
    data = payload_data(payload)
    fingerprint = request_fingerprint(json.dumps(payload.model_dump(exclude={"request_id"}), sort_keys=True, ensure_ascii=False).encode()) if payload.request_id else ""
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if payload.request_id:
            previous = connection.execute("SELECT * FROM request_receipts WHERE owner_id=? AND operation='create' AND request_id=?", (user["id"], payload.request_id)).fetchone()
            if previous:
                if previous["fingerprint"] != fingerprint: raise HTTPException(409, "重复请求内容不一致，请刷新资料库后确认")
                if not connection.execute('SELECT 1 FROM vault_items WHERE id=?',(previous['object_id'],)).fetchone(): raise HTTPException(409,'之前创建的资料已永久删除，请重新新建')
                return serialize_item(access_row(previous["object_id"], user["id"]), user["id"]) | {"replayed": True}
        cursor = connection.execute("INSERT INTO vault_items(owner_id,category,title,encrypted_data,security_level) VALUES(?,?,?,?,?)", (user["id"], payload.category, title, encrypt_json(data), level))
        item_id = cursor.lastrowid
        if payload.request_id:
            connection.execute("INSERT INTO request_receipts VALUES(?,?,?,?,?)", (user["id"], "create", payload.request_id, fingerprint, item_id))
    audit(user["id"], "create", "item", item_id)
    return serialize_item(access_row(item_id, user["id"]), user["id"])


@app.put("/api/items/{item_id}")
def update_item(item_id: int, payload: ItemPayload, user=Depends(current_user)):
    row = access_row(item_id, user["id"], edit=True)
    if payload.category not in CATEGORIES: raise HTTPException(400, "不支持的资料类型")
    if not payload.title.strip(): raise HTTPException(422, "资料名称不能为空")
    data = payload_data(payload, decrypt_json(row["encrypted_data"]))
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if payload.category == "account" and connection.execute("SELECT 1 FROM item_shares WHERE item_id=?", (item_id,)).fetchone():
            raise HTTPException(409, "请先撤销这份资料的全部日常共享，再改为账号密码")
        connection.execute("UPDATE vault_items SET category=?,title=?,encrypted_data=?,security_level=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (payload.category, payload.title.strip(), encrypt_json(data), max(payload.security_level, 3 if payload.category in {"account","document","card"} else 1), item_id))
    audit(user["id"], "update", "item", item_id)
    return serialize_item(access_row(item_id, user["id"]), user["id"])


@app.post("/api/items/{item_id}/reveal")
def reveal_item(item_id: int, payload: PasswordPayload, include_deleted: bool = False, user=Depends(current_user)):
    if not check_password(payload.password, user["password_hash"]): raise HTTPException(403, "验证密码错误")
    audit(user["id"], "reveal", "item", item_id)
    return serialize_item(access_row(item_id, user["id"], include_deleted=include_deleted), user["id"], reveal=True)


@app.delete("/api/items/{item_id}", status_code=204)
def trash_item(item_id: int, user=Depends(current_user)):
    row = access_row(item_id, user["id"], edit=True)
    if row["owner_id"] != user["id"]: raise HTTPException(403, "仅所有者可删除")
    with db() as connection: connection.execute("UPDATE vault_items SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", (item_id,))
    audit(user["id"], "trash", "item", item_id)


@app.post("/api/items/{item_id}/restore")
def restore_item(item_id: int, user=Depends(current_user)):
    with db() as connection:
        row = connection.execute("SELECT * FROM vault_items WHERE id=? AND owner_id=?", (item_id,user["id"])).fetchone()
        if not row: raise HTTPException(404, "资料不存在")
        connection.execute("UPDATE vault_items SET deleted_at=NULL,archived_at=NULL WHERE id=?", (item_id,))
    return {"ok": True}


@app.post("/api/items/{item_id}/archive")
def archive_item(item_id: int, user=Depends(current_user)):
    row = access_row(item_id,user["id"],edit=True)
    if row["owner_id"] != user["id"]: raise HTTPException(403,"仅所有者可归档")
    with db() as connection: connection.execute("UPDATE vault_items SET archived_at=CASE WHEN archived_at IS NULL THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?", (item_id,))
    return {"ok": True}


@app.get("/api/folders")
def list_folders(user=Depends(current_user)):
    with db() as connection:
        return [dict(row) for row in connection.execute("SELECT id,name FROM folders WHERE owner_id=? ORDER BY name", (user["id"],))]


@app.post("/api/folders", status_code=201)
def create_folder(payload: FolderPayload, user=Depends(current_user)):
    name = payload.name.strip()
    if not name: raise HTTPException(422, "文件夹名称不能为空")
    try:
        with db() as connection:
            cursor = connection.execute("INSERT INTO folders(owner_id,name) VALUES(?,?)", (user["id"], name))
        return {"id": cursor.lastrowid, "name": name}
    except sqlite3.IntegrityError as error: raise HTTPException(409, "已有同名文件夹") from error


@app.put("/api/folders/{folder_id}")
def rename_folder(folder_id: int, payload: FolderPayload, user=Depends(current_user)):
    name = payload.name.strip()
    if not name: raise HTTPException(422, "文件夹名称不能为空")
    try:
        with db() as connection:
            if not connection.execute("UPDATE folders SET name=? WHERE id=? AND owner_id=?", (name,folder_id,user["id"])).rowcount:
                raise HTTPException(404, "文件夹不存在")
        return {"id": folder_id, "name": name}
    except sqlite3.IntegrityError as error: raise HTTPException(409, "已有同名文件夹") from error


@app.delete("/api/folders/{folder_id}", status_code=204)
def delete_folder(folder_id: int, user=Depends(current_user)):
    with db() as connection:
        if not connection.execute("DELETE FROM folders WHERE id=? AND owner_id=?", (folder_id,user["id"])).rowcount:
            raise HTTPException(404, "文件夹不存在")


def apply_preference(item_id: int, payload: PreferencePayload, user_id: int) -> None:
    access_row(item_id, user_id)
    with db() as connection:
        if payload.folder_id is not None and not connection.execute("SELECT 1 FROM folders WHERE id=? AND owner_id=?", (payload.folder_id,user_id)).fetchone():
            raise HTTPException(404, "文件夹不存在")
        existing = connection.execute("SELECT * FROM item_preferences WHERE user_id=? AND item_id=?", (user_id,item_id)).fetchone()
        favorite = payload.favorite if payload.favorite is not None else bool(existing and existing["favorite"])
        folder_id = payload.folder_id if "folder_id" in payload.model_fields_set else (existing["folder_id"] if existing else None)
        connection.execute("INSERT INTO item_preferences(user_id,item_id,favorite,folder_id) VALUES(?,?,?,?) ON CONFLICT(user_id,item_id) DO UPDATE SET favorite=excluded.favorite,folder_id=excluded.folder_id", (user_id,item_id,int(favorite),folder_id))


@app.put("/api/items/{item_id}/preferences")
def update_preference(item_id: int, payload: PreferencePayload, user=Depends(current_user)):
    apply_preference(item_id, payload, user["id"])
    return serialize_item(access_row(item_id,user["id"]),user["id"])


@app.post("/api/items/batch")
def batch_items(payload: BatchPayload, user=Depends(current_user)):
    result = {"succeeded": [], "failed": []}
    for item_id in dict.fromkeys(payload.ids):
        try:
            if payload.action == "move":
                apply_preference(item_id, PreferencePayload(folder_id=payload.folder_id), user["id"])
            else:
                row = access_row(item_id, user["id"], include_deleted=True)
                if row["owner_id"] != user["id"]: raise HTTPException(403, "仅所有者可操作")
                if payload.action == "archive" and row["deleted_at"]: raise HTTPException(409, "请先恢复回收站资料")
                sql = {"archive": "archived_at=COALESCE(archived_at,CURRENT_TIMESTAMP)", "trash": "deleted_at=COALESCE(deleted_at,CURRENT_TIMESTAMP)", "restore": "deleted_at=NULL,archived_at=NULL"}[payload.action]
                with db() as connection: connection.execute(f"UPDATE vault_items SET {sql} WHERE id=?", (item_id,))
                audit(user["id"], payload.action, "item", item_id)
            result["succeeded"].append(item_id)
        except HTTPException as error: result["failed"].append({"id": item_id, "message": error.detail})
    return result


def purge_item(item_id: int, user_id: int) -> None:
    with db() as connection:
        row = connection.execute("SELECT * FROM vault_items WHERE id=? AND owner_id=?", (item_id,user_id)).fetchone()
        if not row: raise HTTPException(404, "资料不存在")
        if not row["deleted_at"]: raise HTTPException(409, "请先将资料移入回收站")
        for image in connection.execute("SELECT stored_name FROM vault_images WHERE item_id=?", (item_id,)).fetchall():
            try: (UPLOAD_DIR / image["stored_name"]).unlink(missing_ok=True)
            except OSError as error: raise HTTPException(500, "附件文件清理失败，请重试永久删除") from error
        for rule in connection.execute("SELECT id,item_ids FROM emergency_rules WHERE owner_id=?", (user_id,)).fetchall():
            ids = json.loads(rule["item_ids"])
            if item_id in ids:
                ids.remove(item_id)
                connection.execute("UPDATE emergency_rules SET item_ids=?,enabled=CASE WHEN ?=0 THEN 0 ELSE enabled END WHERE id=?", (json.dumps(ids),len(ids),rule["id"]))
        connection.execute("DELETE FROM request_receipts WHERE operation=?", (f"image:{item_id}",))
        connection.execute("DELETE FROM vault_items WHERE id=?", (item_id,))
    audit(user_id, "permanent_delete", "item", item_id)


@app.delete("/api/items/{item_id}/permanent")
def permanent_delete(item_id: int, user=Depends(current_user)):
    purge_item(item_id, user["id"])
    return {"ok": True}


@app.post("/api/trash/clear")
def clear_trash(user=Depends(current_user)):
    with db() as connection:
        ids = [row["id"] for row in connection.execute("SELECT id FROM vault_items WHERE owner_id=? AND deleted_at IS NOT NULL", (user["id"],))]
    result = {"succeeded": [], "failed": []}
    for item_id in ids:
        try:
            purge_item(item_id, user["id"])
            result["succeeded"].append(item_id)
        except HTTPException as error: result["failed"].append({"id": item_id, "message": error.detail})
    return result


@app.post("/api/items/{item_id}/images", status_code=201)
async def upload_image(item_id: int, file: UploadFile = File(...), request_id: str | None = Form(default=None, max_length=128), user=Depends(current_user)):
    access_row(item_id,user["id"],edit=True)
    extension = ATTACHMENT_TYPES.get(file.content_type or "")
    if not extension: raise HTTPException(400, "仅支持 JPG、PNG、WebP、PDF 和 UTF-8 TXT")
    content = await file.read(MAX_IMAGE_SIZE + 1)
    if not content or len(content) > MAX_IMAGE_SIZE: raise HTTPException(400, "附件为空或超过 10MB")
    if extension == ".pdf" and not content.startswith(b"%PDF-"): raise HTTPException(400, "PDF 文件格式无效")
    if extension == ".txt":
        try: content.decode("utf-8-sig")
        except UnicodeDecodeError as error: raise HTTPException(400, "TXT 文件必须使用 UTF-8 编码") from error
    fingerprint = request_fingerprint(content + (file.filename or "").encode() + (file.content_type or "").encode()) if request_id else ""
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if request_id:
            previous = connection.execute("SELECT * FROM request_receipts WHERE owner_id=? AND operation=? AND request_id=?", (user["id"], f"image:{item_id}", request_id)).fetchone()
            if previous:
                if previous["fingerprint"] != fingerprint: raise HTTPException(409, "重复上传内容不一致，请重新选择文件")
                image = connection.execute("SELECT id,file_name,content_type,size FROM vault_images WHERE id=? AND item_id=?", (previous["object_id"], item_id)).fetchone()
                if not image: raise HTTPException(409, "之前上传的图片已删除，请重新选择")
                return dict(image) | {"url": f"/api/images/{image['id']}"}
        if connection.execute("SELECT COUNT(*) FROM vault_images WHERE item_id=?", (item_id,)).fetchone()[0] >= 9:
            raise HTTPException(400, "每份资料最多保存 9 个附件")
        stored = f"{uuid.uuid4().hex}.bin"
        (UPLOAD_DIR / stored).write_bytes(cipher().encrypt(content))
        cursor = connection.execute("INSERT INTO vault_images(item_id,file_name,stored_name,content_type,size) VALUES(?,?,?,?,?)", (item_id,Path(file.filename or "attachment").name,stored,file.content_type,len(content)))
        if request_id:
            connection.execute("INSERT INTO request_receipts VALUES(?,?,?,?,?)", (user["id"], f"image:{item_id}", request_id, fingerprint, cursor.lastrowid))
    audit(user["id"], "upload", "image", cursor.lastrowid)
    return {"id":cursor.lastrowid,"file_name":file.filename,"content_type":file.content_type,"size":len(content),"url":f"/api/images/{cursor.lastrowid}"}


@app.get("/api/images/{image_id}")
def get_image(image_id: int, download: bool = False, user=Depends(current_user)):
    with db() as connection: row=connection.execute("SELECT * FROM vault_images WHERE id=?",(image_id,)).fetchone()
    if not row: raise HTTPException(404,"图片不存在")
    access_row(row["item_id"],user["id"],include_deleted=True)
    headers={"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff"}
    if download:
        headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(row['file_name'])}"
    return Response(cipher().decrypt((UPLOAD_DIR/row["stored_name"]).read_bytes()),media_type=row["content_type"],headers=headers)


@app.delete("/api/items/{item_id}/images/{image_id}",status_code=204)
def delete_image(item_id:int,image_id:int,user=Depends(current_user)):
    access_row(item_id,user["id"],edit=True)
    with db() as connection:
        row=connection.execute("SELECT * FROM vault_images WHERE id=? AND item_id=?",(image_id,item_id)).fetchone()
        if not row: return
        connection.execute("DELETE FROM vault_images WHERE id=?",(image_id,))
    (UPLOAD_DIR/row["stored_name"]).unlink(missing_ok=True)


@app.post("/api/ocr/document")
async def ocr_document(file:UploadFile=File(...),category:str=Form(default='document'),user=Depends(current_user)):
    if category not in CATEGORIES: raise HTTPException(422,'资料类型无效')
    if file.content_type not in IMAGE_TYPES: raise HTTPException(400,"仅支持图片")
    content=await file.read(MAX_IMAGE_SIZE+1)
    if len(content)>MAX_IMAGE_SIZE: raise HTTPException(400,"图片超过 10MB")
    try:
        result = await run_in_threadpool(recognize_document,content)
        from .extraction import parse_fields
        fields, warnings = parse_fields('\n'.join(result['texts']), category)
        result['fields'] = (result['fields'] if category == 'document' else {}) | fields
        result['warnings'] = warnings
        return result
    except OCRBusy as error:
        raise HTTPException(429, str(error)) from error
    except Exception as error:
        raise HTTPException(422, "图片识别失败，请使用不超过 1200 万像素的清晰图片或手动填写") from error


@app.get("/api/reminders")
def reminders(user=Depends(current_user)):
    today=date.today()
    with db() as connection: rows=connection.execute("SELECT r.*,v.title item_title,v.archived_at,v.deleted_at FROM app_reminders r LEFT JOIN vault_items v ON v.id=r.item_id WHERE r.owner_id=? ORDER BY r.event_date",(user["id"],)).fetchall()
    result=[]
    for row in rows:
        item=dict(row); event=date.fromisoformat(item["event_date"]); item["days_left"]=(event-today).days
        item["item_state"] = "trash" if item["deleted_at"] else "archived" if item["archived_at"] else "active"
        item["paused"] = not bool(item["enabled"]) or item["item_state"] != "active"
        item["due"] = not item["paused"] and not item["completed_at"] and today>=event-timedelta(days=item["advance_days"])
        result.append(item)
    return result


@app.post("/api/reminders",status_code=201)
def create_reminder(payload:ReminderPayload,user=Depends(current_user)):
    if payload.repeat_rule not in {"none","daily","weekly","monthly","yearly"}: raise HTTPException(400,"不支持的重复规则")
    if not payload.title.strip(): raise HTTPException(422,"提醒名称不能为空")
    if payload.item_id: access_row(payload.item_id,user["id"],edit=True)
    fingerprint = request_fingerprint(json.dumps(payload.model_dump(mode="json",exclude={"request_id"}),sort_keys=True,ensure_ascii=False).encode())
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if payload.request_id:
            previous = connection.execute("SELECT * FROM request_receipts WHERE owner_id=? AND operation='reminder' AND request_id=?", (user["id"],payload.request_id)).fetchone()
            if previous:
                if previous["fingerprint"] != fingerprint: raise HTTPException(409,"重复请求内容不一致，请重新打开提醒表单")
                if not connection.execute("SELECT 1 FROM app_reminders WHERE id=? AND owner_id=?", (previous["object_id"],user["id"])).fetchone(): raise HTTPException(409,"之前创建的提醒已删除，请重新打开提醒表单")
                return {"id":previous["object_id"],"replayed":True}
        cursor=connection.execute("INSERT INTO app_reminders(owner_id,item_id,title,event_date,advance_days,repeat_rule,enabled) VALUES(?,?,?,?,?,?,?)",(user["id"],payload.item_id,payload.title,payload.event_date.isoformat(),payload.advance_days,payload.repeat_rule,int(payload.enabled)))
        if payload.request_id: connection.execute("INSERT INTO request_receipts VALUES(?,?,?,?,?)", (user["id"],"reminder",payload.request_id,fingerprint,cursor.lastrowid))
    return {"id":cursor.lastrowid}


@app.put("/api/reminders/{reminder_id}")
def update_reminder(reminder_id:int,payload:ReminderPayload,user=Depends(current_user)):
    if payload.repeat_rule not in {"none","daily","weekly","monthly","yearly"}: raise HTTPException(400,"不支持的重复规则")
    if not payload.title.strip(): raise HTTPException(422,"提醒名称不能为空")
    if payload.item_id: access_row(payload.item_id,user["id"],edit=True)
    with db() as connection:
        cursor=connection.execute("UPDATE app_reminders SET item_id=?,title=?,event_date=?,advance_days=?,repeat_rule=?,enabled=? WHERE id=? AND owner_id=?",(payload.item_id,payload.title,payload.event_date.isoformat(),payload.advance_days,payload.repeat_rule,int(payload.enabled),reminder_id,user["id"]))
        if not cursor.rowcount: raise HTTPException(404,"提醒不存在")
    return {"ok":True}


@app.post("/api/reminders/{reminder_id}/complete")
def complete_reminder(reminder_id:int,user=Depends(current_user)):
    with db() as connection:
        row=connection.execute("SELECT * FROM app_reminders WHERE id=? AND owner_id=?",(reminder_id,user["id"])).fetchone()
        if not row: raise HTTPException(404,"提醒不存在")
        if not row["enabled"]: raise HTTPException(409,"请先启用提醒")
        if row["item_id"]:
            linked=connection.execute("SELECT archived_at,deleted_at FROM vault_items WHERE id=?", (row["item_id"],)).fetchone()
            if not linked or linked["archived_at"] or linked["deleted_at"]: raise HTTPException(409,"关联资料已归档或删除，请先恢复资料")
        event=date.fromisoformat(row["event_date"])
        today=date.today()
        if row["repeat_rule"] in {"daily","weekly"}:
            period=1 if row['repeat_rule']=='daily' else 7
            event+=timedelta(days=period*max(1,(today-event).days//period+1))
        elif row["repeat_rule"]=="yearly":
            target_year=max(event.year+1,today.year)
            candidate=event.replace(year=target_year,day=min(event.day,calendar.monthrange(target_year,event.month)[1]))
            if candidate<=today:
                target_year+=1;candidate=event.replace(year=target_year,day=min(event.day,calendar.monthrange(target_year,event.month)[1]))
            event=candidate
        elif row["repeat_rule"]=="monthly":
            target=max(event.year*12+event.month,today.year*12+today.month-1)
            year,zero_month=divmod(target,12);month=zero_month+1
            candidate=event.replace(year=year,month=month,day=min(event.day,calendar.monthrange(year,month)[1]))
            if candidate<=today:
                year,zero_month=divmod(target+1,12);month=zero_month+1
                candidate=event.replace(year=year,month=month,day=min(event.day,calendar.monthrange(year,month)[1]))
            event=candidate
        if row["repeat_rule"]=="none": connection.execute("UPDATE app_reminders SET completed_at=CURRENT_TIMESTAMP WHERE id=?",(reminder_id,))
        else: connection.execute("UPDATE app_reminders SET event_date=?,completed_at=NULL WHERE id=?",(event.isoformat(),reminder_id))
    return {"ok":True}


@app.delete("/api/reminders/{reminder_id}",status_code=204)
def delete_reminder(reminder_id:int,user=Depends(current_user)):
    with db() as connection: connection.execute("DELETE FROM app_reminders WHERE id=? AND owner_id=?",(reminder_id,user["id"]))


@app.get("/api/family")
def family(user=Depends(current_user)):
    with db() as connection: return [dict(row) for row in connection.execute("SELECT f.id,f.member_id,u.username,u.display_name,f.relationship FROM family_members f JOIN app_users u ON u.id=f.member_id WHERE f.owner_id=?",(user["id"],))]


@app.post("/api/family",status_code=201)
def add_family(payload:FamilyPayload,user=Depends(current_user)):
    with db() as connection:
        target=connection.execute("SELECT * FROM app_users WHERE username=? AND id<>?",(payload.username,user["id"])).fetchone()
        if not target: raise HTTPException(404,"未找到该本地账号")
        connection.execute("INSERT OR REPLACE INTO family_members(owner_id,member_id,relationship) VALUES(?,?,?)",(user["id"],target["id"],payload.relationship))
    notify(target["id"],"family","已加入家庭",f"{user['display_name']} 将你添加为{payload.relationship}")
    return {"member_id":target["id"]}


@app.delete("/api/family/{member_id}",status_code=204)
def remove_family(member_id:int,user=Depends(current_user)):
    with db() as connection:
        connection.execute("DELETE FROM family_members WHERE owner_id=? AND member_id=?", (member_id,user["id"]))
        connection.execute("DELETE FROM item_shares WHERE owner_id=? AND target_id=?", (member_id,user["id"]))
        connection.execute("DELETE FROM family_members WHERE owner_id=? AND member_id=?",(user["id"],member_id)); connection.execute("DELETE FROM item_shares WHERE owner_id=? AND target_id=?",(user["id"],member_id)); connection.execute("DELETE FROM emergency_rules WHERE owner_id=? AND contact_id=?",(user["id"],member_id))


@app.post('/api/family/invitations', status_code=201)
def invite_family(payload: PasswordPayload, user=Depends(current_user)):
    if not check_password(payload.password,user['password_hash']): raise HTTPException(400,'账户密码不正确')
    code=secrets.token_urlsafe(24)
    expires=(datetime.now(timezone.utc)+timedelta(hours=24)).isoformat()
    with db() as connection:
        connection.execute('INSERT INTO family_invitations VALUES(?,?,?,NULL)',(hashlib.sha256(code.encode()).hexdigest(),user['id'],expires))
    return {'code':code,'expires_at':expires}


@app.post('/api/auth/join', status_code=201)
def join_family(payload: JoinPayload):
    name=payload.display_name.strip()
    if not name: raise HTTPException(422,'称呼不能为空')
    with db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        invite=connection.execute('SELECT * FROM family_invitations WHERE token_hash=?',(hashlib.sha256(payload.code.strip().encode()).hexdigest(),)).fetchone()
        if not invite or invite['expires_at']<=datetime.now(timezone.utc).isoformat(): raise HTTPException(400,'邀请码无效或已过期')
        if invite['used_at']: raise HTTPException(409,'邀请码已使用；如果已创建账户，请直接登录')
        if connection.execute('SELECT 1 FROM app_users WHERE username=?',(payload.username,)).fetchone(): raise HTTPException(409,'账号已存在，请更换账号或直接登录')
        cursor=connection.execute('INSERT INTO app_users(username,display_name,password_hash) VALUES(?,?,?)',(payload.username,name,hash_password(payload.password)))
        target=cursor.lastrowid
        connection.execute('INSERT INTO family_members(owner_id,member_id,relationship) VALUES(?,?,?)',(invite['owner_id'],target,'家人'))
        connection.execute('INSERT INTO family_members(owner_id,member_id,relationship) VALUES(?,?,?)',(target,invite['owner_id'],'家人'))
        connection.execute('UPDATE family_invitations SET used_at=CURRENT_TIMESTAMP WHERE token_hash=?',(invite['token_hash'],))
    return login(LoginPayload(username=payload.username,password=payload.password))


@app.post("/api/items/{item_id}/shares",status_code=201)
def share_item(item_id:int,payload:SharePayload,user=Depends(current_user)):
    row=access_row(item_id,user["id"],edit=True)
    if row["owner_id"]!=user["id"]: raise HTTPException(403,"仅所有者可分享")
    if payload.permission not in {"view","edit"}: raise HTTPException(400,"权限无效")
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if connection.execute("SELECT 1 FROM vault_items WHERE id=? AND category='account'", (item_id,)).fetchone():
            raise HTTPException(400,"账号密码默认禁止日常共享，请使用紧急传承")
        member=connection.execute("SELECT 1 FROM family_members WHERE owner_id=? AND member_id=?",(user["id"],payload.target_id)).fetchone()
        if not member: raise HTTPException(400,"请先添加为家庭成员")
        connection.execute("INSERT OR REPLACE INTO item_shares(item_id,owner_id,target_id,permission) VALUES(?,?,?,?)",(item_id,user["id"],payload.target_id,payload.permission))
    notify(payload.target_id,"share","收到共享资料",f"{user['display_name']} 向你共享了“{row['title']}”")
    return {"ok":True}


@app.delete("/api/items/{item_id}/shares/{target_id}",status_code=204)
def unshare_item(item_id:int,target_id:int,user=Depends(current_user)):
    with db() as connection: connection.execute("DELETE FROM item_shares WHERE item_id=? AND owner_id=? AND target_id=?",(item_id,user["id"],target_id))


@app.get("/api/emergency")
def emergency(user=Depends(current_user)):
    with db() as connection:
        rules=[dict(row) for row in connection.execute("SELECT r.*,c.display_name contact_name,c.username contact_username,o.display_name owner_name FROM emergency_rules r JOIN app_users c ON c.id=r.contact_id JOIN app_users o ON o.id=r.owner_id WHERE r.owner_id=? OR r.contact_id=?",(user["id"],user["id"]))]
        requests=[dict(row) for row in connection.execute("SELECT q.*,r.owner_id,r.contact_id,u.display_name owner_name FROM emergency_requests q JOIN emergency_rules r ON r.id=q.rule_id JOIN app_users u ON u.id=r.owner_id WHERE r.owner_id=? OR r.contact_id=? ORDER BY q.id DESC",(user["id"],user["id"]))]
    now=datetime.now(timezone.utc)
    for request in requests:
        if request["status"]=="waiting" and datetime.fromisoformat(request["release_at"])<=now:
            with db() as connection: connection.execute("UPDATE emergency_requests SET status='released',resolved_at=CURRENT_TIMESTAMP WHERE id=?",(request["id"],))
            request["status"]="released"
    return {"rules":rules,"requests":requests}


@app.post("/api/emergency/rules",status_code=201)
def save_emergency_rule(payload:EmergencyPayload,user=Depends(current_user)):
    for item_id in payload.item_ids:
        row=access_row(item_id,user["id"])
        if row["owner_id"]!=user["id"]: raise HTTPException(400,"只能传承自己的资料")
    with db() as connection:
        member=connection.execute("SELECT 1 FROM family_members WHERE owner_id=? AND member_id=?",(user["id"],payload.contact_id)).fetchone()
        if not member: raise HTTPException(400,"紧急分享人必须先加入家庭")
        connection.execute("INSERT INTO emergency_rules(owner_id,contact_id,item_ids,wait_days) VALUES(?,?,?,?) ON CONFLICT(owner_id,contact_id) DO UPDATE SET item_ids=excluded.item_ids,wait_days=excluded.wait_days,enabled=1",(user["id"],payload.contact_id,json.dumps(payload.item_ids),payload.wait_days))
    return {"ok":True}


@app.post("/api/emergency/rules/{rule_id}/request",status_code=201)
def request_emergency(rule_id:int,user=Depends(current_user)):
    with db() as connection:
        rule=connection.execute("SELECT * FROM emergency_rules WHERE id=? AND contact_id=? AND enabled=1",(rule_id,user["id"])).fetchone()
        if not rule: raise HTTPException(404,"紧急规则不存在")
        active=connection.execute("SELECT 1 FROM emergency_requests WHERE rule_id=? AND status='waiting'",(rule_id,)).fetchone()
        if active: raise HTTPException(409,"已有等待中的申请")
        release_at=(datetime.now(timezone.utc)+timedelta(days=rule["wait_days"])).isoformat()
        cursor=connection.execute("INSERT INTO emergency_requests(rule_id,requester_id,status,release_at) VALUES(?,?,'waiting',?)",(rule_id,user["id"],release_at))
    notify(rule["owner_id"],"emergency","紧急访问申请","紧急分享人发起了访问申请，请及时确认安全或拒绝")
    return {"id":cursor.lastrowid,"release_at":release_at}


@app.post("/api/emergency/requests/{request_id}/reject")
def reject_emergency(request_id:int,user=Depends(current_user)):
    with db() as connection:
        cursor=connection.execute("UPDATE emergency_requests SET status='rejected',resolved_at=CURRENT_TIMESTAMP WHERE id=? AND rule_id IN (SELECT id FROM emergency_rules WHERE owner_id=?) AND status='waiting'",(request_id,user["id"]))
        if not cursor.rowcount: raise HTTPException(404,"申请不存在")
    return {"ok":True}


@app.post("/api/emergency/safe")
def confirm_safe(user=Depends(current_user)):
    with db() as connection: connection.execute("UPDATE emergency_requests SET status='rejected',resolved_at=CURRENT_TIMESTAMP WHERE status='waiting' AND rule_id IN (SELECT id FROM emergency_rules WHERE owner_id=?)",(user["id"],))
    return {"ok":True}


@app.get("/api/notifications")
def notifications(user=Depends(current_user)):
    with db() as connection: return [dict(row) for row in connection.execute("SELECT * FROM app_notifications WHERE user_id=? ORDER BY id DESC LIMIT 100",(user["id"],))]


@app.post("/api/notifications/read")
def read_notifications(user=Depends(current_user)):
    with db() as connection: connection.execute("UPDATE app_notifications SET read_at=CURRENT_TIMESTAMP WHERE user_id=? AND read_at IS NULL",(user["id"],))
    return {"ok":True}


@app.get("/api/audit")
def audits(user=Depends(current_user)):
    with db() as connection: return [dict(row) for row in connection.execute("SELECT * FROM audit_logs WHERE user_id=? ORDER BY id DESC LIMIT 100",(user["id"],))]


@app.get("/api/export")
def export_data(user=Depends(current_user)):
    with db() as connection:
        rows=connection.execute("SELECT * FROM vault_items WHERE owner_id=? AND deleted_at IS NULL ORDER BY id",(user["id"],)).fetchall()
        reminders_data=[dict(row) for row in connection.execute("SELECT * FROM app_reminders WHERE owner_id=?",(user["id"],))]
    audit(user["id"],"export","account")
    return {"exported_at":datetime.now(timezone.utc).isoformat(),"user":{"username":user["username"],"display_name":user["display_name"]},"items":[serialize_item(row,user["id"],True) for row in rows],"reminders":reminders_data}


from .backups import router as backup_router
app.include_router(backup_router)
from .intake import router as intake_router
app.include_router(intake_router)
