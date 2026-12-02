"""Versioned password-encrypted portable backups; plaintext never staged on disk."""
import base64
import hashlib
import json
import secrets
import shutil
import sqlite3
import tempfile
import uuid
import zipfile
from contextlib import contextmanager
from threading import Lock
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from . import full_app as vault

router = APIRouter(prefix='/api/backups')
MAX_PACKAGE = 512 * 1024 * 1024
MAX_MANIFEST = 8 * 1024 * 1024
MAX_ATTACHMENTS = 3000
ITERATIONS = 1_200_000
BACKUP_LOCK = Lock()


@contextmanager
def backup_operation():
    if not BACKUP_LOCK.acquire(blocking=False): raise HTTPException(429,'正在处理另一个备份，请稍后重试')
    try: yield
    finally: BACKUP_LOCK.release()


class ExportPayload(BaseModel):
    password: str
    passphrase: str = Field(min_length=12, max_length=128)


class ImportPayload(BaseModel):
    token: str = Field(min_length=1, max_length=128)
    mode: Literal['skip', 'copy'] = 'skip'


class StoredFile(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    entry: str = Field(pattern=r'^files/[a-f0-9]{32}\.fernet$')
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str
    size: int = Field(gt=0, le=10 * 1024 * 1024)
    sha256: str = Field(pattern=r'^[a-f0-9]{64}$')


class StoredItem(BaseModel):
    model_config = ConfigDict(extra='forbid')
    key: str = Field(min_length=1, max_length=128)
    category: str
    title: str = Field(min_length=1, max_length=100)
    data: dict[str, str]
    custom_fields: list[vault.CustomField] = Field(default_factory=list, max_length=50)
    security_level: int = Field(ge=1, le=3)
    created_at: str
    updated_at: str
    archived_at: str | None = None
    deleted_at: str | None = None
    folder: str | None = None
    favorite: bool = False
    files: list[StoredFile] = Field(default_factory=list, max_length=9)


class StoredReminder(BaseModel):
    model_config = ConfigDict(extra='forbid')
    key: str = Field(min_length=1, max_length=128)
    item: str | None = None
    title: str = Field(min_length=1, max_length=100)
    event_date: date
    advance_days: int = Field(ge=0, le=365)
    repeat_rule: Literal['none', 'daily', 'weekly', 'monthly', 'yearly']
    enabled: bool
    completed_at: str | None = None


class StoredFolder(BaseModel):
    key: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=80)


class Manifest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    format: Literal['anxinxia']
    version: Literal[1]
    exported_at: str
    items: list[StoredItem] = Field(max_length=10000)
    folders: list[StoredFolder] = Field(max_length=1000)
    reminders: list[StoredReminder] = Field(max_length=20000)


def backup_cipher(passphrase: str, salt: bytes) -> Fernet:
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERATIONS)
    return Fernet(base64.urlsafe_b64encode(kdf.derive(passphrase.encode('utf-8'))))


def staging_root() -> Path:
    root = vault.DATA_DIR / 'backup-staging'
    root.mkdir(exist_ok=True)
    return root


def delete_stage(name: str):
    root = staging_root().resolve()
    path = (root / name).resolve()
    if path.parent != root or len(name) != 32 or any(c not in '0123456789abcdef' for c in name):
        raise ValueError('Invalid staging path')
    shutil.rmtree(path, ignore_errors=True)


def cleanup():
    now = datetime.now(timezone.utc).isoformat()
    with vault.db() as connection:
        expired = connection.execute('SELECT token_hash,stage_name FROM backup_jobs WHERE expires_at<?', (now,)).fetchall()
        for job in expired:
            if job['stage_name']: delete_stage(job['stage_name'])
            connection.execute('DELETE FROM backup_jobs WHERE token_hash=?', (job['token_hash'],))
    # Recover encrypted staging directories left by an interrupted request.
    for directory in staging_root().iterdir():
        if directory.is_file() and directory.suffix in {'.axb','.upload'} and datetime.now(timezone.utc).timestamp()-directory.stat().st_mtime>86400:
            directory.unlink(missing_ok=True)
        if directory.is_dir() and datetime.now(timezone.utc).timestamp()-directory.stat().st_mtime>86400:
            with vault.db() as connection:
                active=connection.execute('SELECT 1 FROM backup_jobs WHERE stage_name=? AND expires_at>?',(directory.name,now)).fetchone()
            if not active: delete_stage(directory.name)


def stable_key(connection, table: str, column: str, object_id: int) -> str:
    row = connection.execute(f'SELECT source_key FROM {table} WHERE {column}=?', (object_id,)).fetchone()
    if row: return row['source_key']
    key = uuid.uuid4().hex
    connection.execute(f'INSERT INTO {table} VALUES(?,?)', (object_id, key))
    return key


def check_manifest(raw: dict) -> Manifest:
    manifest = Manifest.model_validate(raw)
    keys = [item.key for item in manifest.items]
    folders = {folder.key for folder in manifest.folders}
    reminder_keys = [item.key for item in manifest.reminders]
    if len(keys) != len(set(keys)) or len(folders) != len(manifest.folders) or len(reminder_keys) != len(set(reminder_keys)):
        raise ValueError('Duplicate source identifiers')
    if len({folder.name.casefold().strip() for folder in manifest.folders}) != len(folders): raise ValueError('Duplicate folder names')
    for folder in manifest.folders:
        if not folder.name.strip(): raise ValueError('Empty folder name')
    entries = []
    for item in manifest.items:
        if item.category not in vault.CATEGORIES or not item.title.strip() or item.folder is not None and item.folder not in folders: raise ValueError('Invalid item')
        vault.payload_data(vault.ItemPayload(category=item.category,title=item.title,data=item.data,custom_fields=[field.model_dump() for field in item.custom_fields]))
        for value in (item.created_at,item.updated_at): datetime.fromisoformat(value)
        for value in (item.archived_at,item.deleted_at):
            if value is not None: datetime.fromisoformat(value)
        for file in item.files:
            if file.content_type not in vault.ATTACHMENT_TYPES or Path(file.file_name).name != file.file_name or '\\' in file.file_name: raise ValueError('Invalid attachment')
            entries.append(file.entry)
    if len(entries)>MAX_ATTACHMENTS or len(entries)!=len(set(entries)): raise ValueError('Invalid attachment count')
    for reminder in manifest.reminders:
        if reminder.item is not None and reminder.item not in set(keys) or not reminder.title.strip(): raise ValueError('Invalid reminder reference')
        if reminder.completed_at: datetime.fromisoformat(reminder.completed_at)
    return manifest


@backup_operation()
def create_package(user, passphrase: str) -> Path:
    cleanup()
    salt = secrets.token_bytes(16)
    encryption = backup_cipher(passphrase,salt)
    descriptor,path = tempfile.mkstemp(suffix='.axb',dir=staging_root())
    import os
    os.close(descriptor)
    path=Path(path)
    try:
        with vault.db() as connection, zipfile.ZipFile(path,'w',compression=zipfile.ZIP_STORED) as archive:
            rows=connection.execute('SELECT * FROM vault_items WHERE owner_id=? ORDER BY id',(user['id'],)).fetchall()
            folder_rows=connection.execute('SELECT * FROM folders WHERE owner_id=?',(user['id'],)).fetchall()
            manifest={'format':'anxinxia','version':1,'exported_at':datetime.now(timezone.utc).isoformat(),'folders':[{'key':str(row['id']),'name':row['name']} for row in folder_rows],'items':[],'reminders':[]}
            item_keys={}
            for row in rows:
                key=stable_key(connection,'backup_item_keys','item_id',row['id']);item_keys[row['id']]=key
                data=vault.decrypt_json(row['encrypted_data']);custom=json.loads(data.pop('__custom_fields','[]'))
                pref=connection.execute('SELECT * FROM item_preferences WHERE user_id=? AND item_id=?',(user['id'],row['id'])).fetchone()
                item={name:row[name] for name in ('category','title','security_level','created_at','updated_at','archived_at','deleted_at')}
                item.update(key=key,data=data,custom_fields=custom,favorite=bool(pref and pref['favorite']),folder=str(pref['folder_id']) if pref and pref['folder_id'] else None,files=[])
                for file in connection.execute('SELECT * FROM vault_images WHERE item_id=?',(row['id'],)).fetchall():
                    content=vault.cipher().decrypt((vault.UPLOAD_DIR/file['stored_name']).read_bytes())
                    if len(content)>vault.MAX_IMAGE_SIZE: raise HTTPException(413,'附件超过单文件 10MB 备份限制')
                    entry=f'files/{uuid.uuid4().hex}.fernet'
                    item['files'].append({'entry':entry,'file_name':file['file_name'],'content_type':file['content_type'],'size':len(content),'sha256':hashlib.sha256(content).hexdigest()})
                    archive.writestr(entry,encryption.encrypt(content))
                    if path.stat().st_size>MAX_PACKAGE-2*MAX_MANIFEST: raise HTTPException(413,'备份超过 512MB，请先减少附件或使用数据目录备份')
                manifest['items'].append(item)
            for row in connection.execute('SELECT * FROM app_reminders WHERE owner_id=?',(user['id'],)).fetchall():
                reminder={name:row[name] for name in ('title','event_date','advance_days','repeat_rule','completed_at')}
                reminder.update(key=stable_key(connection,'backup_reminder_keys','reminder_id',row['id']),item=item_keys.get(row['item_id']),enabled=bool(row['enabled']))
                manifest['reminders'].append(reminder)
            checked=check_manifest(manifest)
            body=checked.model_dump_json().encode()
            if len(body)>MAX_MANIFEST//2: raise HTTPException(413,'备份清单过大，请先减少资料数量或使用数据目录备份')
            envelope={'format':'anxinxia','version':1,'kdf':'pbkdf2-sha256','iterations':ITERATIONS,'salt':base64.b64encode(salt).decode(),'manifest':encryption.encrypt(body).decode()}
            archive.writestr('envelope.json',json.dumps(envelope).encode())
        return path
    except Exception:
        path.unlink(missing_ok=True)
        raise


@router.post('/export')
def export_backup(payload: ExportPayload,user=Depends(vault.current_user)):
    if not vault.check_password(payload.password,user['password_hash']): raise HTTPException(400,'账户密码不正确')
    try: path=create_package(user,payload.passphrase)
    except (OSError,InvalidToken,ValidationError,ValueError) as error: raise HTTPException(422,'备份未生成：资料或附件不可读取，请检查数据完整性') from error
    vault.audit(user['id'],'backup_export','account')
    return FileResponse(path,media_type='application/octet-stream',filename=f'anxinxia-{date.today()}.axb',headers={'Cache-Control':'no-store'},background=BackgroundTask(path.unlink,missing_ok=True))


def read_package(path: Path, passphrase: str, directory: Path) -> Manifest:
    with zipfile.ZipFile(path) as archive:
        info=archive.infolist()
        if len(info)>MAX_ATTACHMENTS+1 or len({file.filename for file in info})!=len(info): raise ValueError('Invalid container')
        if any(file.compress_type!=zipfile.ZIP_STORED or file.file_size>15*1024*1024 or file.flag_bits&1 for file in info): raise ValueError('Invalid container entry')
        envelope_info=archive.getinfo('envelope.json')
        if envelope_info.file_size>MAX_MANIFEST: raise ValueError('Manifest too large')
        envelope=json.loads(archive.read(envelope_info))
        if not isinstance(envelope,dict): raise ValueError('Invalid envelope')
        if envelope.get('format')!='anxinxia' or envelope.get('version')!=1 or envelope.get('kdf')!='pbkdf2-sha256' or envelope.get('iterations')!=ITERATIONS: raise ValueError('Unsupported backup version')
        salt=base64.b64decode(envelope['salt'],validate=True)
        if len(salt)!=16: raise ValueError('Invalid salt')
        encryption=backup_cipher(passphrase,salt)
        plaintext=encryption.decrypt(envelope['manifest'].encode())
        if len(plaintext)>MAX_MANIFEST//2: raise ValueError('Manifest too large')
        manifest=check_manifest(json.loads(plaintext))
        expected={'envelope.json'}|{file.entry for item in manifest.items for file in item.files}
        if set(archive.namelist())!=expected: raise ValueError('Unexpected container entries')
        for item in manifest.items:
            for file in item.files:
                content=encryption.decrypt(archive.read(file.entry))
                if len(content)!=file.size or hashlib.sha256(content).hexdigest()!=file.sha256: raise ValueError('Attachment checksum mismatch')
                if file.content_type=='application/pdf' and not content.startswith(b'%PDF-'): raise ValueError('Invalid PDF')
                if file.content_type=='text/plain': content.decode('utf-8-sig')
                (directory/Path(file.entry).name).write_bytes(vault.cipher().encrypt(content))
        return manifest


def read_legacy(path: Path) -> Manifest:
    if path.stat().st_size>MAX_MANIFEST//2: raise ValueError('Legacy JSON too large')
    raw=json.loads(path.read_text(encoding='utf-8-sig'))
    if not isinstance(raw,dict) or not isinstance(raw.get('items'),list): raise ValueError('Invalid legacy export')
    manifest={'format':'anxinxia','version':1,'exported_at':raw.get('exported_at',datetime.now(timezone.utc).isoformat()),'items':[],'folders':[],'reminders':[]}
    if not isinstance(raw.get('user',{}),dict): raise ValueError('Invalid legacy user')
    source=hashlib.sha256(json.dumps({key:value for key,value in raw.items() if key!='exported_at'},sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    mapping={}
    for old in raw['items']:
        key=hashlib.sha256(f"legacy:{source}:{old['id']}:{old.get('created_at','')}".encode()).hexdigest();mapping[old['id']]=key
        data=dict(old['data']);custom=old.get('custom_fields',[])
        if any(data.get(field)==vault.MASK for field in vault.SENSITIVE_FIELDS.get(old['category'],set())) or any(field.get('kind')=='hidden' and field.get('value')==vault.MASK for field in custom):
            raise HTTPException(422,'旧 JSON 含掩码值，无法恢复缺失的密码；未导入资料')
        manifest['items'].append({'key':key,'category':old['category'],'title':old['title'],'data':data,'custom_fields':custom,'security_level':old.get('security_level',2),'created_at':old.get('created_at',manifest['exported_at']),'updated_at':old.get('updated_at',manifest['exported_at']),'archived_at':old.get('archived_at'),'deleted_at':old.get('deleted_at'),'files':[]})
    for old in raw.get('reminders',[]):
        manifest['reminders'].append({'key':hashlib.sha256(f"legacy-reminder:{source}:{old['id']}".encode()).hexdigest(),'item':mapping.get(old.get('item_id')),'title':old['title'],'event_date':old['event_date'],'advance_days':old.get('advance_days',0),'repeat_rule':old.get('repeat_rule','none'),'enabled':bool(old.get('enabled',True)),'completed_at':old.get('completed_at')})
    return check_manifest(manifest)


@backup_operation()
def save_preview(path: Path,passphrase: str,user_id: int):
    cleanup()
    name=uuid.uuid4().hex;directory=staging_root()/name;directory.mkdir()
    try:
        legacy=not zipfile.is_zipfile(path)
        manifest=read_legacy(path) if legacy else read_package(path,passphrase,directory)
        token=secrets.token_urlsafe(32)
        expires=(datetime.now(timezone.utc)+timedelta(minutes=30)).isoformat()
        with vault.db() as connection:
            existing={row['source_key'] for row in connection.execute('SELECT k.source_key FROM backup_item_keys k JOIN vault_items v ON v.id=k.item_id WHERE v.owner_id=?',(user_id,))}
            for old in connection.execute('SELECT stage_name FROM backup_jobs WHERE owner_id=? AND result IS NULL',(user_id,)).fetchall():
                if old['stage_name']:delete_stage(old['stage_name'])
            connection.execute('DELETE FROM backup_jobs WHERE owner_id=? AND result IS NULL',(user_id,))
            connection.execute('INSERT INTO backup_jobs VALUES(?,?,?,?,?,NULL)',(hashlib.sha256(token.encode()).hexdigest(),user_id,name,vault.cipher().encrypt(manifest.model_dump_json().encode()).decode(),expires))
        counts={'items':len(manifest.items),'attachments':sum(len(item.files) for item in manifest.items),'folders':len(manifest.folders),'reminders':len(manifest.reminders)}
        warnings=['只恢复当前用户拥有的资料，不导入账户、会话、共享授权和传承规则。','同名文件夹合并；重复资料按来源标识识别，不按名称覆盖。']
        if legacy:warnings.insert(0,'这是未加密的旧版 JSON，只迁移资料与提醒；附件引用无法还原，收藏和文件夹也不包含在旧格式中。')
        return {'token':token,'expires_at':expires,'counts':counts,'duplicates':sum(item.key in existing for item in manifest.items),'items':[{'title':item.title,'category':item.category,'duplicate':item.key in existing,'attachments':len(item.files),'state':'trash' if item.deleted_at else 'archived' if item.archived_at else 'active'} for item in manifest.items[:50]],'warnings':warnings}
    except Exception:
        delete_stage(name)
        raise


@router.post('/preview')
async def preview_backup(file:UploadFile=File(...),passphrase:str=Form(default='',max_length=128),user=Depends(vault.current_user)):
    descriptor,temp_name=tempfile.mkstemp(suffix='.upload',dir=staging_root())
    import os
    os.close(descriptor)
    path=Path(temp_name)
    try:
        size=0
        with path.open('wb') as destination:
            while chunk:=await file.read(1024*1024):
                size+=len(chunk)
                if size>MAX_PACKAGE: raise HTTPException(413,'备份文件不能超过 512MB')
                destination.write(chunk)
        return await run_in_threadpool(save_preview,path,passphrase,user['id'])
    except (InvalidToken,ValueError,KeyError,TypeError,ValidationError,zipfile.BadZipFile,UnicodeError,RecursionError) as error:
        raise HTTPException(422,'备份口令错误、文件损坏或格式不受支持；未导入任何资料') from error
    except OSError as error: raise HTTPException(500,'无法暂存备份，请检查剩余空间后重试') from error
    finally: path.unlink(missing_ok=True)


@router.post('/import')
@backup_operation()
def import_backup(payload:ImportPayload,user=Depends(vault.current_user)):
    copied=[]
    try:
        with vault.db() as connection:
            connection.execute('BEGIN IMMEDIATE')
            job=connection.execute('SELECT * FROM backup_jobs WHERE token_hash=? AND owner_id=?',(hashlib.sha256(payload.token.encode()).hexdigest(),user['id'])).fetchone()
            if not job or job['expires_at']<=datetime.now(timezone.utc).isoformat(): raise HTTPException(410,'预览已过期，请重新选择备份')
            if job['result']:
                result=json.loads(job['result'])
                if result['mode']!=payload.mode: raise HTTPException(409,'这次预览已经导入，请重新预览以改变重复处理方式')
                return result|{'replayed':True}
            manifest=check_manifest(json.loads(vault.cipher().decrypt(job['manifest'].encode())))
            existing={row['source_key'] for row in connection.execute('SELECT k.source_key FROM backup_item_keys k JOIN vault_items v ON v.id=k.item_id WHERE v.owner_id=?',(user['id'],))}
            folder_ids={}
            for folder in manifest.folders:
                connection.execute('INSERT OR IGNORE INTO folders(owner_id,name) VALUES(?,?)',(user['id'],folder.name.strip()))
                folder_ids[folder.key]=connection.execute('SELECT id FROM folders WHERE owner_id=? AND name=?',(user['id'],folder.name.strip())).fetchone()['id']
            item_ids={};skipped=0
            for item in manifest.items:
                if payload.mode=='skip' and item.key in existing: skipped+=1;continue
                data=vault.payload_data(vault.ItemPayload(category=item.category,title=item.title,data=item.data,custom_fields=[field.model_dump() for field in item.custom_fields]))
                level=3 if item.category in vault.SENSITIVE_FIELDS else item.security_level
                cursor=connection.execute('INSERT INTO vault_items(owner_id,category,title,encrypted_data,security_level,archived_at,deleted_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',(user['id'],item.category,item.title,vault.encrypt_json(data),level,item.archived_at,item.deleted_at,item.created_at,item.updated_at))
                item_id=cursor.lastrowid;item_ids[item.key]=item_id
                connection.execute('INSERT INTO backup_item_keys VALUES(?,?)',(item_id,uuid.uuid4().hex if payload.mode=='copy' else item.key))
                connection.execute('INSERT INTO item_preferences VALUES(?,?,?,?)',(user['id'],item_id,int(item.favorite),folder_ids.get(item.folder)))
                for file in item.files:
                    source=staging_root()/job['stage_name']/Path(file.entry).name
                    content=vault.cipher().decrypt(source.read_bytes())
                    if len(content)!=file.size or hashlib.sha256(content).hexdigest()!=file.sha256: raise ValueError('Staged attachment damaged')
                    stored=uuid.uuid4().hex+'.bin';destination=vault.UPLOAD_DIR/stored;copied.append(destination)
                    shutil.copyfile(source,destination)
                    connection.execute('INSERT INTO vault_images(item_id,file_name,stored_name,content_type,size) VALUES(?,?,?,?,?)',(item_id,file.file_name,stored,file.content_type,file.size))
            reminder_keys={row['source_key'] for row in connection.execute('SELECT k.source_key FROM backup_reminder_keys k JOIN app_reminders r ON r.id=k.reminder_id WHERE r.owner_id=?',(user['id'],))}
            reminder_count=0
            for reminder in manifest.reminders:
                if reminder.item and reminder.item not in item_ids or payload.mode=='skip' and reminder.key in reminder_keys: continue
                cursor=connection.execute('INSERT INTO app_reminders(owner_id,item_id,title,event_date,advance_days,repeat_rule,enabled,completed_at) VALUES(?,?,?,?,?,?,?,?)',(user['id'],item_ids.get(reminder.item),reminder.title,reminder.event_date.isoformat(),reminder.advance_days,reminder.repeat_rule,int(reminder.enabled),reminder.completed_at))
                connection.execute('INSERT INTO backup_reminder_keys VALUES(?,?)',(cursor.lastrowid,uuid.uuid4().hex if payload.mode=='copy' else reminder.key));reminder_count+=1
            result={'imported':len(item_ids),'skipped':skipped,'reminders':reminder_count,'mode':payload.mode}
            connection.execute('UPDATE backup_jobs SET result=?,manifest=?,stage_name=?,expires_at=? WHERE token_hash=?',(json.dumps(result),'','',(datetime.now(timezone.utc)+timedelta(days=1)).isoformat(),job['token_hash']))
        try: delete_stage(job['stage_name'])
        except OSError: pass  # Already committed; later cleanup can remove encrypted staging.
        return result
    except (OSError,InvalidToken,ValueError,ValidationError,sqlite3.Error) as error:
        for path in copied: path.unlink(missing_ok=True)
        raise HTTPException(422,'导入未完成，资料变更已回滚。请检查文件和剩余空间后重试') from error
