"""Opaque client-encrypted vault storage. This module never decrypts v2 contents."""
import hashlib
import json
import secrets
import time
import uuid
from threading import BoundedSemaphore
from contextlib import contextmanager
from datetime import date, datetime, timezone
from pathlib import Path

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import security

router=APIRouter(prefix='/api/v2')
hasher=PasswordHasher(time_cost=2,memory_cost=19456,parallelism=1)
dummy_hash=hasher.hash(secrets.token_urlsafe(32))
password_slots=BoundedSemaphore(2)


@contextmanager
def password_slot():
    if not password_slots.acquire(blocking=False): raise HTTPException(429,'正在验证其他登录，请稍后重试',headers={'Retry-After':'2'})
    try: yield
    finally: password_slots.release()


def hash_credential(value):
    with password_slot(): return hasher.hash(value)


def v(): return security.vault()
def packed(value): return json.dumps(value,ensure_ascii=False,separators=(',',':'),sort_keys=True)
def record_action(connection,account,action,object_type,object_id):
    connection.execute('INSERT INTO audit_logs(user_id,action,object_type,object_id) VALUES(?,?,?,?)',(account['id'],action,object_type,object_id))
def metadata_quota(connection,user_id,delta):
    if delta<=0:return
    usage=connection.execute("SELECT coalesce((SELECT sum(length(crypto_json)) FROM vault_items WHERE owner_id=?),0)+coalesce((SELECT sum(length(f.crypto_meta)) FROM vault_images f JOIN vault_items i ON i.id=f.item_id WHERE i.owner_id=?),0)+coalesce((SELECT sum(length(crypto_json)) FROM app_reminders WHERE owner_id=?),0)",(user_id,user_id,user_id)).fetchone()[0]
    if usage+delta>64*1024*1024:raise HTTPException(413,'账户资料密文配额为 64MB，请先整理资料或回收站')


def initialize(connection):
    for table,columns in {'vault_items':{'crypto_json':"TEXT NOT NULL DEFAULT ''",'rotation_due':'INTEGER NOT NULL DEFAULT 0'},'vault_images':{'crypto_meta':"TEXT NOT NULL DEFAULT ''",'crypto_file_id':"TEXT NOT NULL DEFAULT ''"},'app_reminders':{'crypto_json':"TEXT NOT NULL DEFAULT ''"},'item_shares':{'active':"INTEGER NOT NULL DEFAULT 1"}}.items():
        existing={row[1] for row in connection.execute(f'PRAGMA table_info({table})')}
        for name,declaration in columns.items():
            if name not in existing: connection.execute(f'ALTER TABLE {table} ADD COLUMN {name} {declaration}')
    connection.executescript('''
CREATE TABLE IF NOT EXISTS vault_profiles (user_id INTEGER PRIMARY KEY REFERENCES app_users(id), crypto_id TEXT UNIQUE NOT NULL, profile_json TEXT NOT NULL, state TEXT NOT NULL, auth_hash TEXT NOT NULL, recovery_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS e2ee_grants (item_id INTEGER NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE,target_id INTEGER NOT NULL REFERENCES app_users(id),wrapped_key TEXT NOT NULL,epoch INTEGER NOT NULL,permission TEXT NOT NULL,PRIMARY KEY(item_id,target_id));
CREATE TABLE IF NOT EXISTS migration_items (user_id INTEGER NOT NULL REFERENCES app_users(id),item_id INTEGER NOT NULL,cipher_json TEXT NOT NULL,source_stamp TEXT NOT NULL,PRIMARY KEY(user_id,item_id));
CREATE TABLE IF NOT EXISTS migration_files (user_id INTEGER NOT NULL REFERENCES app_users(id),image_id INTEGER NOT NULL,item_id INTEGER NOT NULL,file_id TEXT NOT NULL,stored_name TEXT NOT NULL,meta_json TEXT NOT NULL,content_hash TEXT NOT NULL,PRIMARY KEY(user_id,image_id));
CREATE TABLE IF NOT EXISTS migration_reminders (user_id INTEGER NOT NULL REFERENCES app_users(id),reminder_id INTEGER NOT NULL,envelope_json TEXT NOT NULL,PRIMARY KEY(user_id,reminder_id));
''')


def profile_row(connection,user_id): return connection.execute('SELECT * FROM vault_profiles WHERE user_id=?',(user_id,)).fetchone()
def require_encrypted(account=Depends(security.user)):
    with v().db() as connection: row=profile_row(connection,account['id'])
    if not row or row['state']!='active': raise HTTPException(409,'请先完成资料加密迁移')
    return account


class Envelope(BaseModel):
    model_config=ConfigDict(extra='forbid')
    v:int=Field(ge=1,le=1)
    alg:str=Field(pattern='^A256GCM$')
    id:str=Field(min_length=1,max_length=180)
    kid:str=Field(min_length=1,max_length=100)
    iv:str=Field(pattern='^[A-Za-z0-9_-]{16}$')
    ciphertext:str=Field(min_length=22,max_length=14*1024*1024,pattern='^[A-Za-z0-9_-]+$')


class Profile(BaseModel):
    model_config=ConfigDict(extra='forbid')
    v:int=Field(ge=1,le=1)
    crypto_id:str=Field(pattern='^[0-9a-f-]{36}$')
    salt:str=Field(pattern='^[A-Za-z0-9_-]{22}$')
    iterations:int=Field(ge=600000,le=600000)
    master_key:Envelope
    recovery_key:Envelope
    private_key:Envelope
    public_key:dict
    organization:Envelope|None=None

    @field_validator('public_key')
    @classmethod
    def public_only(cls,value):
        if set(value)-{'kty','n','e','alg','ext','key_ops'} or value.get('kty')!='RSA' or len(value.get('n',''))!=512 or value.get('e')!='AQAB': raise ValueError('共享公钥无效')
        return value


def envelope_matches(value,identity,kid):
    if value['id']!=identity or value['kid']!=str(kid): raise HTTPException(422,'密文对象标识不匹配')


def check_profile(value):
    data=value.model_dump(exclude_none=True);identity=data['crypto_id']
    for name,purpose in [('master_key','master'),('recovery_key','recovery'),('private_key','private')]: envelope_matches(data[name],identity+'/'+purpose,identity)
    if data.get('organization'): envelope_matches(data['organization'],identity+'/organization',identity)
    return data


class Enrollment(BaseModel):
    model_config=ConfigDict(extra='forbid')
    profile:Profile
    credential:str=Field(pattern='^[A-Za-z0-9_-]{43}$')
    recovery_credential:str=Field(pattern='^[A-Za-z0-9_-]{43}$')


class Register(Enrollment):
    username:str=Field(pattern='^[a-zA-Z0-9_.-]{3,64}$')
    display_name:str=Field(min_length=1,max_length=80)
    code:str=Field(default='',max_length=128)


class Login(BaseModel):
    username:str=Field(max_length=64)
    credential:str=Field(max_length=512)


def verify(stored,credential):
    with password_slot():
        try: return hasher.verify(stored,credential)
        except VerificationError: return False


@router.get('/auth/prelogin')
def prelogin(username:str=''):
    if len(username)>64: raise HTTPException(422,'账号过长')
    with v().db() as connection:
        row=connection.execute('SELECT p.state,p.profile_json FROM vault_profiles p JOIN app_users u ON u.id=p.user_id WHERE u.username=?',(username.strip(),)).fetchone()
    if row and row['state']=='active':
        data=json.loads(row['profile_json']);return {'encrypted':True,'salt':data['salt'],'iterations':600000}
    return {'encrypted':False}


@router.post('/auth/register',status_code=201)
def register(payload:Register,request:Request,response:Response):
    security.throttle('register:'+(request.client.host if request.client else ''),5,3600)
    profile=check_profile(payload.profile)
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        existing=connection.execute('SELECT 1 FROM app_users LIMIT 1').fetchone()
        invitation=None
        if existing:
            invitation=connection.execute('SELECT * FROM family_invitations WHERE token_hash=? AND used_at IS NULL AND expires_at>?',(security.digest(payload.code.strip()),datetime.now(timezone.utc).isoformat())).fetchone()
            if not invitation: raise HTTPException(403,'请使用有效的家庭邀请码')
        if connection.execute('SELECT 1 FROM app_users WHERE username=?',(payload.username,)).fetchone(): raise HTTPException(409,'账号不可用')
        name=payload.display_name.strip()
        if not name: raise HTTPException(422,'称呼不能为空')
        auth_hash=hash_credential(payload.credential)
        cursor=connection.execute('INSERT INTO app_users(username,display_name,password_hash) VALUES(?,?,?)',(payload.username,name,auth_hash));user_id=cursor.lastrowid
        connection.execute('INSERT INTO vault_profiles VALUES(?,?,?,?,?,?)',(user_id,profile['crypto_id'],packed(profile),'active',auth_hash,hash_credential(payload.recovery_credential)))
        if invitation:
            connection.execute('UPDATE family_invitations SET used_at=CURRENT_TIMESTAMP WHERE token_hash=?',(invitation['token_hash'],))
            connection.executemany('INSERT INTO family_members(owner_id,member_id,relationship) VALUES(?,?,?)',[(invitation['owner_id'],user_id,'家人'),(user_id,invitation['owner_id'],'家人')])
        account=connection.execute('SELECT * FROM app_users WHERE id=?',(user_id,)).fetchone()
    result=security.issue(account,request,response);result.pop('token',None);return result


@router.post('/auth/login')
def login(payload:Login,request:Request,response:Response):
    with v().db() as connection:
        account=connection.execute("SELECT u.* FROM app_users u JOIN vault_profiles p ON p.user_id=u.id WHERE u.username=? AND p.state='active'",(payload.username.strip(),)).fetchone()
    if not verify(account['password_hash'] if account else dummy_hash,payload.credential) or not account: raise HTTPException(401,'账号或密码错误')
    result=security.login(account,request,response);result.pop('token',None);return result


@router.get('/vault/profile')
def own_profile(account=Depends(security.user)):
    with v().db() as connection: row=profile_row(connection,account['id'])
    return {'state':row['state'],'profile':json.loads(row['profile_json'])} if row else {'state':'legacy','profile':None}


class ProfileChange(BaseModel):
    profile:Profile
    credential:str=Field(default='',pattern='^([A-Za-z0-9_-]{43})?$')
    recovery_credential:str=Field(default='',pattern='^([A-Za-z0-9_-]{43})?$')


@router.put('/vault/profile')
def change_profile(payload:ProfileChange,account=Depends(require_encrypted)):
    security.recent(account);data=check_profile(payload.profile)
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');old=profile_row(connection,account['id']);previous=json.loads(old['profile_json'])
        if any(data[key]!=previous[key] for key in ('crypto_id','salt','public_key','private_key')): raise HTTPException(409,'不能在修改密码时替换账户身份密钥')
        auth_hash=hash_credential(payload.credential) if payload.credential else old['auth_hash'];recovery_hash=hash_credential(payload.recovery_credential) if payload.recovery_credential else old['recovery_hash']
        connection.execute('UPDATE vault_profiles SET profile_json=?,auth_hash=?,recovery_hash=? WHERE user_id=?',(packed(data),auth_hash,recovery_hash,account['id']))
        connection.execute('UPDATE app_users SET password_hash=? WHERE id=?',(auth_hash,account['id']))
        connection.execute('DELETE FROM app_sessions WHERE user_id=?',(account['id'],))
        connection.execute('DELETE FROM mfa_challenges WHERE user_id=?',(account['id'],))
    return {'ok':True}


@router.post('/auth/recovery-profile')
def recovery_profile(payload:Login,request:Request):
    security.throttle('recovery-ip:'+(request.client.host if request.client else ''),10,900)
    with v().db() as connection:
        row=connection.execute("SELECT p.profile_json FROM vault_profiles p JOIN app_users u ON p.user_id=u.id WHERE u.username=? AND p.state='active'",(payload.username.strip(),)).fetchone()
    if not row: raise HTTPException(400,'无法恢复此账户')
    return json.loads(row['profile_json'])


class Recover(ProfileChange):
    username:str=Field(max_length=64)
    code:str=Field(default='',max_length=80)


@router.post('/auth/recover')
def recover(payload:Recover,request:Request):
    security.throttle('recover-ip:'+(request.client.host if request.client else ''),10,900)
    security.throttle('recover-account:'+security.digest(payload.username.casefold()),5,900)
    data=check_profile(payload.profile)
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        row=connection.execute("SELECT p.* FROM vault_profiles p JOIN app_users u ON p.user_id=u.id WHERE u.username=? AND p.state='active'",(payload.username.strip(),)).fetchone()
        if not row or not verify(row['recovery_hash'],payload.recovery_credential): raise HTTPException(403,'恢复验证失败')
        previous=json.loads(row['profile_json'])
        if any(previous[key]!=data[key] for key in ('crypto_id','salt','public_key','private_key','recovery_key')) or not payload.credential: raise HTTPException(422,'恢复数据不匹配')
        mfa=connection.execute('SELECT enabled FROM account_mfa WHERE user_id=?',(row['user_id'],)).fetchone()
        if mfa and mfa['enabled']: security.consume_factor(connection,row['user_id'],payload.code)
        auth_hash=hash_credential(payload.credential)
        connection.execute('UPDATE app_users SET password_hash=? WHERE id=?',(auth_hash,row['user_id']))
        connection.execute('UPDATE vault_profiles SET profile_json=?,auth_hash=? WHERE user_id=?',(packed(data),auth_hash,row['user_id']))
        connection.execute('DELETE FROM app_sessions WHERE user_id=?',(row['user_id'],))
        connection.execute('DELETE FROM mfa_challenges WHERE user_id=?',(row['user_id'],))
    return {'ok':True}


class Cipher(BaseModel):
    model_config=ConfigDict(extra='forbid')
    crypto_id:str=Field(min_length=73,max_length=100,pattern='^[0-9a-f-]{36}/[0-9a-f-]{36}$')
    revision:int=Field(ge=0)
    epoch:int=Field(ge=1)
    payload:Envelope
    owner_key:Envelope


class ItemWrite(BaseModel):
    model_config=ConfigDict(extra='forbid')
    category:str=Field(max_length=20)
    cipher:Cipher
    request_id:str=Field(default='',max_length=128)


def validate_cipher(payload,owner_crypto_id):
    data=payload.cipher.model_dump()
    if payload.category not in v().CATEGORIES or not data['crypto_id'].startswith(owner_crypto_id+'/'): raise HTTPException(422,'资料类型或所有者不匹配')
    envelope_matches(data['payload'],data['crypto_id'],data['epoch']);envelope_matches(data['owner_key'],data['crypto_id']+'/key',owner_crypto_id)
    if len(data['payload']['ciphertext'])>4*1024*1024: raise HTTPException(413,'单条资料密文超过 4MB，请将长文保存为附件')
    return data


def access(connection,item_id,account,edit=False,owner=False):
    row=connection.execute('SELECT * FROM vault_items WHERE id=?',(item_id,)).fetchone()
    if not row or not row['crypto_json']: raise HTTPException(404,'加密资料不存在')
    if edit and row['rotation_due']: raise HTTPException(409,'撤销共享后需要所有者完成密钥轮换才能修改')
    if row['owner_id']==account['id']: return row,None
    grant=connection.execute('SELECT * FROM e2ee_grants WHERE item_id=? AND target_id=?',(item_id,account['id'])).fetchone()
    if owner or row['deleted_at'] or row['archived_at'] or not grant or (edit and grant['permission']!='edit'): raise HTTPException(403,'没有访问权限')
    if grant['epoch']!=json.loads(row['crypto_json'])['epoch']: raise HTTPException(403,'共享密钥已失效')
    return row,grant


def item_result(connection,row,account,grant=None):
    cipher=json.loads(row['crypto_json'])
    if grant: cipher['shared_key']=grant['wrapped_key']
    images=[{'id':image['id'],'file_id':image['crypto_file_id'],'metadata':json.loads(image['crypto_meta'])} for image in connection.execute("SELECT * FROM vault_images WHERE item_id=? AND crypto_meta<>'' ORDER BY id",(row['id'],))]
    preference=connection.execute('SELECT favorite,folder_id FROM item_preferences WHERE user_id=? AND item_id=?',(account['id'],row['id'])).fetchone()
    own=row['owner_id']==account['id'];editable=own or bool(grant and grant['permission']=='edit')
    owner_name=connection.execute('SELECT display_name FROM app_users WHERE id=?',(row['owner_id'],)).fetchone()[0]
    shares=[dict(r) for r in connection.execute('SELECT g.target_id,g.permission,u.display_name FROM e2ee_grants g JOIN app_users u ON u.id=g.target_id WHERE g.item_id=?',(row['id'],))] if own else []
    pending=[dict(r) for r in connection.execute('SELECT s.target_id,s.permission,u.display_name FROM item_shares s JOIN app_users u ON u.id=s.target_id WHERE s.item_id=? AND s.active=0 AND s.target_id NOT IN (SELECT target_id FROM e2ee_grants WHERE item_id=?)',(row['id'],row['id']))] if own else []
    return {**{key:row[key] for key in ('id','owner_id','category','security_level','created_at','updated_at','archived_at','deleted_at','rotation_due')},'owner_name':owner_name,'cipher':cipher,'images':images,'is_owner':own,'can_edit':editable,'can_delete':own,'can_archive':own,'can_restore':own and bool(row['deleted_at']),'shared_with':shares,'pending_shares':pending,'favorite':bool(preference and preference['favorite']),'folder_id':preference['folder_id'] if preference else None}


@router.get('/items')
def items(state:str='active',before:int=0,account=Depends(require_encrypted)):
    if state not in {'active','archived','trash'}: raise HTTPException(422,'资料状态无效')
    result=[];response_size=0;has_more=False
    with v().db() as connection:
        state_sql={'active':'i.deleted_at IS NULL AND i.archived_at IS NULL','archived':'i.deleted_at IS NULL AND i.archived_at IS NOT NULL','trash':'i.deleted_at IS NOT NULL'}[state]
        rows=connection.execute(f"SELECT i.* FROM vault_items i LEFT JOIN e2ee_grants g ON g.item_id=i.id AND g.target_id=? WHERE i.crypto_json<>'' AND (i.owner_id=? OR (g.target_id=? AND g.epoch=json_extract(CASE WHEN i.crypto_json='' THEN '{{}}' ELSE i.crypto_json END,'$.epoch'))) AND ({state_sql}) AND (?=0 OR i.owner_id=?) AND (?=0 OR i.id<?) ORDER BY i.id DESC LIMIT 21",(account['id'],account['id'],account['id'],int(state!='active'),account['id'],before,before))
        for row in rows:
            actual='trash' if row['deleted_at'] else 'archived' if row['archived_at'] else 'active'
            if actual!=state: continue
            if row['owner_id']!=account['id'] and actual!='active': continue
            _,grant=access(connection,row['id'],account);value=item_result(connection,row,account,grant);size=len(packed(value).encode())
            if len(result)>=20 or (result and response_size+size>8*1024*1024):has_more=True;break
            result.append(value);response_size+=size
    return {'rows':result,'next':result[-1]['id'] if result and has_more else 0}


@router.post('/items',status_code=201)
def create_item(payload:ItemWrite,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');profile=profile_row(connection,account['id']);data=validate_cipher(payload,profile['crypto_id'])
        if payload.request_id:
            previous=connection.execute("SELECT * FROM request_receipts WHERE owner_id=? AND operation='e2ee:create' AND request_id=?",(account['id'],payload.request_id)).fetchone()
            if previous:
                if previous['fingerprint']!=security.digest(packed(payload.model_dump())): raise HTTPException(409,'重试内容不一致')
                row=connection.execute('SELECT * FROM vault_items WHERE id=? AND owner_id=?',(previous['object_id'],account['id'])).fetchone()
                if not row or row['deleted_at']: raise HTTPException(409,'资料已删除，不能重放创建')
                return item_result(connection,row,account)|{'replayed':True}
        if connection.execute("SELECT 1 FROM vault_items WHERE json_extract(CASE WHEN crypto_json='' THEN '{}' ELSE crypto_json END,'$.crypto_id')=?",(data['crypto_id'],)).fetchone(): raise HTTPException(409,'加密资料标识已存在')
        if connection.execute('SELECT count(*) FROM vault_items WHERE owner_id=?',(account['id'],)).fetchone()[0]>=10000: raise HTTPException(413,'每个账户最多保留 10000 条资料，请先整理回收站')
        data['revision']=1
        metadata_quota(connection,account['id'],len(packed(data)))
        cursor=connection.execute("INSERT INTO vault_items(owner_id,category,title,encrypted_data,security_level,crypto_json) VALUES(?,?,'','',?,?)",(account['id'],payload.category,3 if payload.category in {'account','document','card'} else 2,packed(data)))
        record_action(connection,account,'create','item',cursor.lastrowid)
        if payload.request_id: connection.execute('INSERT INTO request_receipts VALUES(?,?,?,?,?)',(account['id'],'e2ee:create',payload.request_id,security.digest(packed(payload.model_dump())),cursor.lastrowid))
        row=connection.execute('SELECT * FROM vault_items WHERE id=?',(cursor.lastrowid,)).fetchone();return item_result(connection,row,account)


@router.get('/items/{item_id}')
def get_item(item_id:int,account=Depends(require_encrypted)):
    with v().db() as connection:
        row,grant=access(connection,item_id,account);return item_result(connection,row,account,grant)


@router.put('/items/{item_id}')
def update_item(item_id:int,payload:ItemWrite,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row,grant=access(connection,item_id,account,edit=True);previous=json.loads(row['crypto_json']);owner=profile_row(connection,row['owner_id']);data=validate_cipher(payload,owner['crypto_id'])
        if any(data[key]!=previous[key] for key in ('crypto_id','epoch','owner_key')) or data['revision']!=previous['revision']: raise HTTPException(409,'资料已更新，请重新读取后保存')
        if grant and payload.category!=row['category']: raise HTTPException(403,'共享成员不能改变资料类型')
        data['revision']+=1
        metadata_quota(connection,row['owner_id'],len(packed(data))-len(row['crypto_json']))
        connection.execute('UPDATE vault_items SET category=?,crypto_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?',(payload.category,packed(data),item_id))
        record_action(connection,account,'update','item',item_id)
        row=connection.execute('SELECT * FROM vault_items WHERE id=?',(item_id,)).fetchone();return item_result(connection,row,account,grant)


class Attachment(BaseModel):
    model_config=ConfigDict(extra='forbid')
    file_id:str=Field(pattern='^[0-9a-f-]{36}$')
    content:Envelope
    metadata:Envelope
    request_id:str=Field(default='',max_length=128)


def validate_file(payload,cipher):
    envelope_matches(payload.content.model_dump(),cipher['crypto_id']+'/file/'+payload.file_id,cipher['epoch'])
    envelope_matches(payload.metadata.model_dump(),cipher['crypto_id']+'/meta/'+payload.file_id,cipher['epoch'])
    if len(payload.metadata.ciphertext)>16000: raise HTTPException(413,'附件元数据过大')


@router.post('/items/{item_id}/files',status_code=201)
def upload_file(item_id:int,payload:Attachment,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row,_=access(connection,item_id,account,edit=True);cipher=json.loads(row['crypto_json']);validate_file(payload,cipher)
        fingerprint=security.digest(packed(payload.model_dump()))
        if payload.request_id:
            previous=connection.execute('SELECT * FROM request_receipts WHERE owner_id=? AND operation=? AND request_id=?',(account['id'],f'e2ee:file:{item_id}',payload.request_id)).fetchone()
            if previous:
                if previous['fingerprint']!=fingerprint: raise HTTPException(409,'附件重试内容不一致')
                old=connection.execute('SELECT * FROM vault_images WHERE id=? AND item_id=?',(previous['object_id'],item_id)).fetchone()
                if not old: raise HTTPException(409,'此前附件已删除')
                return {'id':old['id'],'file_id':old['crypto_file_id'],'metadata':json.loads(old['crypto_meta'])}
        if connection.execute('SELECT count(*) FROM vault_images WHERE item_id=?',(item_id,)).fetchone()[0]>=9: raise HTTPException(409,'每份资料最多 9 个附件')
        if connection.execute('SELECT 1 FROM vault_images WHERE item_id=? AND crypto_file_id=?',(item_id,payload.file_id)).fetchone(): raise HTTPException(409,'附件标识重复')
        stored=uuid.uuid4().hex+'.e2ee';path=v().UPLOAD_DIR/stored;content=packed(payload.content.model_dump()).encode()
        usage=connection.execute('SELECT coalesce(sum(f.size),0) FROM vault_images f JOIN vault_items i ON i.id=f.item_id WHERE i.owner_id=?',(row['owner_id'],)).fetchone()[0]
        if usage+len(content)>1024**3: raise HTTPException(413,'账户附件密文配额为 1GB，请先整理附件或回收站')
        metadata_quota(connection,row['owner_id'],len(packed(payload.metadata.model_dump())))
        try:
            path.write_bytes(content)
            cursor=connection.execute("INSERT INTO vault_images(item_id,file_name,stored_name,content_type,size,crypto_meta,crypto_file_id) VALUES(?,'',?,'application/octet-stream',?,?,?)",(item_id,stored,len(content),packed(payload.metadata.model_dump()),payload.file_id))
            record_action(connection,account,'upload','image',cursor.lastrowid)
            if payload.request_id: connection.execute('INSERT INTO request_receipts VALUES(?,?,?,?,?)',(account['id'],f'e2ee:file:{item_id}',payload.request_id,fingerprint,cursor.lastrowid))
        except Exception:
            path.unlink(missing_ok=True);raise
        return {'id':cursor.lastrowid,'file_id':payload.file_id,'metadata':payload.metadata.model_dump()}


@router.get('/files/{image_id}')
def get_file(image_id:int,account=Depends(require_encrypted)):
    with v().db() as connection:
        image=connection.execute("SELECT * FROM vault_images WHERE id=? AND crypto_meta<>''",(image_id,)).fetchone()
        if not image: raise HTTPException(404,'附件不存在')
        access(connection,image['item_id'],account)
    return json.loads((v().UPLOAD_DIR/image['stored_name']).read_bytes())


@router.delete('/items/{item_id}/files/{image_id}',status_code=204)
def remove_file(item_id:int,image_id:int,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');access(connection,item_id,account,edit=True)
        row=connection.execute('SELECT stored_name FROM vault_images WHERE id=? AND item_id=?',(image_id,item_id)).fetchone()
        if row: connection.execute('DELETE FROM vault_images WHERE id=?',(image_id,))
    if row: (v().UPLOAD_DIR/row['stored_name']).unlink(missing_ok=True)


class State(BaseModel):
    state:str=Field(pattern='^(active|archived|trash)$')


@router.post('/items/{item_id}/state')
def set_state(item_id:int,payload:State,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row,_=access(connection,item_id,account,owner=True)
        if payload.state=='active': connection.execute('UPDATE vault_items SET archived_at=NULL,deleted_at=NULL WHERE id=?',(item_id,))
        elif payload.state=='archived':
            if row['deleted_at']: raise HTTPException(409,'请先恢复回收站资料')
            connection.execute('UPDATE vault_items SET archived_at=CURRENT_TIMESTAMP WHERE id=?',(item_id,))
        else: connection.execute('UPDATE vault_items SET deleted_at=CURRENT_TIMESTAMP WHERE id=?',(item_id,))
        record_action(connection,account,{'active':'restore','archived':'archive','trash':'trash'}[payload.state],'item',item_id)
    return {'ok':True}


@router.delete('/items/{item_id}',status_code=204)
def purge(item_id:int,account=Depends(require_encrypted)):
    with v().db() as connection:
        row,_=access(connection,item_id,account,owner=True)
        if not row['deleted_at']: raise HTTPException(409,'请先移入回收站')
    v().purge_item(item_id,account['id'])


class Preferences(BaseModel):
    favorite:bool


@router.put('/items/{item_id}/preferences')
def preferences(item_id:int,payload:Preferences,account=Depends(require_encrypted)):
    with v().db() as connection:
        row,grant=access(connection,item_id,account)
        connection.execute('INSERT INTO item_preferences(user_id,item_id,favorite) VALUES(?,?,?) ON CONFLICT(user_id,item_id) DO UPDATE SET favorite=excluded.favorite',(account['id'],item_id,int(payload.favorite)))
        return item_result(connection,row,account,grant)


class ReminderWrite(BaseModel):
    crypto_id:str=Field(pattern='^[0-9a-f-]{36}$')
    envelope:Envelope
    item_id:int|None=None
    event_date:date
    advance_days:int=Field(ge=0,le=3650)
    repeat_rule:str=Field(pattern='^(none|daily|weekly|monthly|yearly)$')
    enabled:bool=True
    request_id:str=Field(default='',max_length=128)
    completed_at:datetime|None=None


@router.get('/reminders')
def reminders(before:int=0,account=Depends(require_encrypted)):
    rows=v().reminders(account,before=before,limit=21)
    result=[{key:value for key,value in row.items() if key not in {'title','item_title'}}|{'envelope':json.loads(row['crypto_json']),'crypto_id':json.loads(row['crypto_json'])['id'].split('/reminder/')[-1]} for row in rows[:20] if row['crypto_json']]
    return {'rows':result,'next':rows[19]['id'] if len(rows)>20 else 0}


@router.post('/reminders',status_code=201)
@router.put('/reminders/{reminder_id}')
def save_reminder(payload:ReminderWrite,reminder_id:int|None=None,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');profile=profile_row(connection,account['id']);envelope=payload.envelope.model_dump()
        envelope_matches(envelope,profile['crypto_id']+'/reminder/'+payload.crypto_id,profile['crypto_id'])
        if len(envelope['ciphertext'])>50000: raise HTTPException(413,'提醒内容过大')
        if payload.item_id: access(connection,payload.item_id,account,edit=True)
        fields=(payload.item_id,payload.event_date.isoformat(),payload.advance_days,payload.repeat_rule,int(payload.enabled),packed(envelope))
        if reminder_id is not None:
            old=connection.execute('SELECT crypto_json FROM app_reminders WHERE id=? AND owner_id=?',(reminder_id,account['id'])).fetchone()
            if not old: raise HTTPException(404,'提醒不存在')
            if json.loads(old['crypto_json'])['id']!=envelope['id']: raise HTTPException(409,'提醒标识不匹配')
            metadata_quota(connection,account['id'],len(packed(envelope))-len(old['crypto_json']))
            connection.execute('UPDATE app_reminders SET item_id=?,event_date=?,advance_days=?,repeat_rule=?,enabled=?,crypto_json=? WHERE id=? AND owner_id=?',(*fields,reminder_id,account['id']));return {'id':reminder_id,'ok':True}
        fingerprint=security.digest(packed(payload.model_dump(mode='json')))
        if payload.request_id:
            previous=connection.execute("SELECT * FROM request_receipts WHERE owner_id=? AND operation='e2ee:reminder' AND request_id=?",(account['id'],payload.request_id)).fetchone()
            if previous:
                if previous['fingerprint']!=fingerprint: raise HTTPException(409,'提醒重试内容不一致')
                if not connection.execute('SELECT 1 FROM app_reminders WHERE id=? AND owner_id=?',(previous['object_id'],account['id'])).fetchone(): raise HTTPException(409,'提醒已删除')
                return {'id':previous['object_id'],'replayed':True}
        metadata_quota(connection,account['id'],len(packed(envelope)))
        cursor=connection.execute("INSERT INTO app_reminders(owner_id,item_id,event_date,advance_days,repeat_rule,enabled,crypto_json,title,completed_at) VALUES(?,?,?,?,?,?,?,'',?)",(account['id'],*fields,payload.completed_at.isoformat() if payload.completed_at else None))
        if payload.request_id: connection.execute('INSERT INTO request_receipts VALUES(?,?,?,?,?)',(account['id'],'e2ee:reminder',payload.request_id,fingerprint,cursor.lastrowid))
        return {'id':cursor.lastrowid}


@router.post('/reminders/{reminder_id}/complete')
def complete(reminder_id:int,account=Depends(require_encrypted)):
    return v().complete_reminder(reminder_id,account)


@router.delete('/reminders/{reminder_id}',status_code=204)
def delete_reminder(reminder_id:int,account=Depends(require_encrypted)):
    v().delete_reminder(reminder_id,account)


@router.get('/family/{target_id}/key')
def member_key(target_id:int,account=Depends(require_encrypted)):
    with v().db() as connection:
        if not connection.execute('SELECT 1 FROM family_members WHERE owner_id=? AND member_id=?',(account['id'],target_id)).fetchone(): raise HTTPException(403,'请先添加家庭成员')
        profile=profile_row(connection,target_id)
        if not profile or profile['state']!='active': raise HTTPException(409,'此成员尚未完成加密迁移')
        data=json.loads(profile['profile_json']);return {'public_key':data['public_key'],'crypto_id':data['crypto_id']}


class Grant(BaseModel):
    target_id:int
    permission:str=Field(pattern='^(view|edit)$')
    wrapped_key:str=Field(pattern='^[A-Za-z0-9_-]{512}$')
    epoch:int=Field(ge=1)


@router.put('/vault/organization')
def organization(payload:Envelope,account=Depends(security.user)):
    with v().db() as connection:
        row=profile_row(connection,account['id'])
        if not row: raise HTTPException(409,'尚未创建加密身份')
        envelope_matches(payload.model_dump(),row['crypto_id']+'/organization',row['crypto_id'])
        if len(payload.ciphertext)>256000: raise HTTPException(413,'组织信息过大')
        profile=json.loads(row['profile_json']);profile['organization']=payload.model_dump()
        connection.execute('UPDATE vault_profiles SET profile_json=? WHERE user_id=?',(packed(profile),account['id']))
    return {'ok':True}


class RestoredMetadata(BaseModel):
    created_at:datetime
    updated_at:datetime
    archived_at:datetime|None=None
    deleted_at:datetime|None=None
    favorite:bool=False
    completion_cipher:Cipher|None=None


@router.put('/items/{item_id}/restore-metadata')
def restored_metadata(item_id:int,payload:RestoredMetadata,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row,_=access(connection,item_id,account,owner=True)
        if payload.completion_cipher:
            previous=json.loads(row['crypto_json']);data=validate_cipher(ItemWrite(category=row['category'],cipher=payload.completion_cipher),profile_row(connection,account['id'])['crypto_id'])
            if any(data[key]!=previous[key] for key in ('crypto_id','epoch','owner_key','revision')):raise HTTPException(409,'恢复资料已改变，请重新读取')
            data['revision']+=1;metadata_quota(connection,account['id'],len(packed(data))-len(row['crypto_json']))
            connection.execute('UPDATE vault_items SET crypto_json=? WHERE id=?',(packed(data),item_id))
        values=[value.isoformat() if value else None for value in (payload.created_at,payload.updated_at,payload.archived_at,payload.deleted_at)]
        connection.execute('UPDATE vault_items SET created_at=?,updated_at=?,archived_at=?,deleted_at=? WHERE id=?',(*values,item_id))
        connection.execute('INSERT INTO item_preferences(user_id,item_id,favorite) VALUES(?,?,?) ON CONFLICT(user_id,item_id) DO UPDATE SET favorite=excluded.favorite',(account['id'],item_id,int(payload.favorite)))
    return {'ok':True}


class CompletedMetadata(BaseModel):
    completed_at:datetime


@router.put('/reminders/{reminder_id}/restore-metadata')
def restored_reminder(reminder_id:int,payload:CompletedMetadata,account=Depends(require_encrypted)):
    with v().db() as connection: connection.execute('UPDATE app_reminders SET completed_at=? WHERE id=? AND owner_id=?',(payload.completed_at.isoformat(),reminder_id,account['id']))
    return {'ok':True}


@router.post('/items/{item_id}/grants',status_code=201)
def grant(item_id:int,payload:Grant,account=Depends(require_encrypted)):
    with v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row,_=access(connection,item_id,account,owner=True)
        if row['rotation_due']: raise HTTPException(409,'请先完成密钥轮换')
        if row['category']=='account': raise HTTPException(403,'账号密码禁止日常共享')
        profile=profile_row(connection,payload.target_id)
        if not profile or profile['state']!='active': raise HTTPException(409,'此成员尚未完成加密迁移')
        if not connection.execute('SELECT 1 FROM family_members WHERE owner_id=? AND member_id=?',(account['id'],payload.target_id)).fetchone(): raise HTTPException(403,'请先添加家庭成员')
        if payload.epoch!=json.loads(row['crypto_json'])['epoch']: raise HTTPException(409,'共享密钥版本已更新')
        connection.execute('INSERT INTO e2ee_grants VALUES(?,?,?,?,?) ON CONFLICT(item_id,target_id) DO UPDATE SET wrapped_key=excluded.wrapped_key,epoch=excluded.epoch,permission=excluded.permission',(item_id,payload.target_id,payload.wrapped_key,payload.epoch,payload.permission))
    return {'ok':True}
