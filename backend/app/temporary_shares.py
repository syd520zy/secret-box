"""Opaque encrypted snapshots with expiring, atomic download leases."""
import json
import secrets
import time
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Header
from pydantic import BaseModel, Field

from . import vault_v2 as e

router=APIRouter(prefix='/api/v2')


def initialize(connection):
    connection.executescript('''
CREATE TABLE IF NOT EXISTS temporary_shares (id TEXT PRIMARY KEY,owner_id INTEGER NOT NULL REFERENCES app_users(id),envelope_json TEXT NOT NULL,descriptor_json TEXT NOT NULL,files_json TEXT NOT NULL,created REAL NOT NULL,expires REAL NOT NULL,max_views INTEGER NOT NULL,views INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT 'draft');
CREATE TABLE IF NOT EXISTS temporary_files (share_id TEXT NOT NULL REFERENCES temporary_shares(id) ON DELETE CASCADE,file_id TEXT NOT NULL,stored_name TEXT NOT NULL,size INTEGER NOT NULL,PRIMARY KEY(share_id,file_id));
CREATE TABLE IF NOT EXISTS temporary_leases (token_hash TEXT PRIMARY KEY,share_id TEXT NOT NULL REFERENCES temporary_shares(id) ON DELETE CASCADE,expires REAL NOT NULL);
''')


def cleanup():
    retired=[]
    with e.v().db() as connection:
        connection.execute('DELETE FROM temporary_leases WHERE expires<=?',(time.time(),))
        stale=connection.execute("SELECT id FROM temporary_shares WHERE expires<=? OR state='revoked' LIMIT 100",(time.time(),)).fetchall()
        for row in stale:
            retired.extend(r[0] for r in connection.execute('SELECT stored_name FROM temporary_files WHERE share_id=?',(row['id'],)))
            connection.execute('DELETE FROM temporary_shares WHERE id=?',(row['id'],))
    for stored in retired:(e.v().UPLOAD_DIR/stored).unlink(missing_ok=True)


class NewShare(BaseModel):
    id:str=Field(pattern='^[A-Za-z0-9_-]{43}$')
    envelope:e.Envelope
    descriptor:e.Envelope
    files:list[str]=Field(max_length=9)
    hours:int=Field(ge=1,le=168,default=24)
    max_views:int=Field(ge=1,le=100,default=1)


@router.post('/sends',status_code=201)
def create(payload:NewShare,account=Depends(e.require_encrypted)):
    e.security.recent(account);cleanup();e.security.throttle('send-create:'+str(account['id']),20,3600)
    e.envelope_matches(payload.envelope.model_dump(),'send/'+payload.id,'share')
    if len(payload.envelope.ciphertext)>256000 or len(payload.descriptor.ciphertext)>16000: raise HTTPException(413,'分享内容过大')
    try:valid=len(set(payload.files))==len(payload.files) and all(str(uuid.UUID(value))==value for value in payload.files)
    except ValueError:valid=False
    if not valid: raise HTTPException(422,'附件标识无效')
    with e.v().db() as connection:
        e.envelope_matches(payload.descriptor.model_dump(),e.profile_row(connection,account['id'])['crypto_id']+'/send/'+payload.id,e.profile_row(connection,account['id'])['crypto_id'])
        previous=connection.execute('SELECT * FROM temporary_shares WHERE id=?',(payload.id,)).fetchone()
        if previous:
            if previous['owner_id']!=account['id'] or previous['envelope_json']!=e.packed(payload.envelope.model_dump()) or previous['files_json']!=e.packed(payload.files): raise HTTPException(409,'分享标识已使用')
            return {'id':previous['id'],'expires':previous['expires']}
        if connection.execute("SELECT count(*) FROM temporary_shares WHERE owner_id=?",(account['id'],)).fetchone()[0]>=100: raise HTTPException(429,'最多保留 100 份临时分享')
        expires=time.time()+payload.hours*3600
        connection.execute('INSERT INTO temporary_shares(id,owner_id,envelope_json,descriptor_json,files_json,created,expires,max_views) VALUES(?,?,?,?,?,?,?,?)',(payload.id,account['id'],e.packed(payload.envelope.model_dump()),e.packed(payload.descriptor.model_dump()),e.packed(payload.files),time.time(),expires,payload.max_views))
    return {'id':payload.id,'expires':expires}


def own(connection,identity,account):
    row=connection.execute('SELECT * FROM temporary_shares WHERE id=? AND owner_id=?',(identity,account['id'])).fetchone()
    if not row or row['expires']<=time.time() or row['state']=='revoked': raise HTTPException(410,'分享已失效')
    return row


@router.put('/sends/{identity}/files/{file_id}')
def put_file(identity:str,file_id:str,payload:e.Envelope,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row=own(connection,identity,account)
        if file_id not in json.loads(row['files_json']): raise HTTPException(404,'附件不属于此分享')
        e.envelope_matches(payload.model_dump(),'send/'+identity+'/file/'+file_id,'share')
        content=e.packed(payload.model_dump()).encode();old=connection.execute('SELECT * FROM temporary_files WHERE share_id=? AND file_id=?',(identity,file_id)).fetchone()
        if old:
            if (e.v().UPLOAD_DIR/old['stored_name']).read_bytes()!=content: raise HTTPException(409,'不能替换已暂存的分享附件')
            return {'ok':True}
        if row['state']!='draft': raise HTTPException(409,'已发布的分享不能修改')
        usage=connection.execute('SELECT coalesce(sum(f.size),0) FROM temporary_files f JOIN temporary_shares s ON s.id=f.share_id WHERE s.owner_id=?',(account['id'],)).fetchone()[0]
        if usage+len(content)>512*1024*1024: raise HTTPException(413,'临时分享附件配额为 512MB')
        stored=uuid.uuid4().hex+'.e2ee';path=e.v().UPLOAD_DIR/stored
        try:path.write_bytes(content);connection.execute('INSERT INTO temporary_files VALUES(?,?,?,?)',(identity,file_id,stored,len(content)))
        except Exception:path.unlink(missing_ok=True);raise
    return {'ok':True}


@router.post('/sends/{identity}/publish')
def publish(identity:str,account=Depends(e.require_encrypted)):
    e.security.recent(account)
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row=own(connection,identity,account)
        if connection.execute('SELECT count(*) FROM temporary_files WHERE share_id=?',(identity,)).fetchone()[0]!=len(json.loads(row['files_json'])): raise HTTPException(409,'附件尚未全部上传')
        connection.execute("UPDATE temporary_shares SET state='active' WHERE id=?",(identity,))
    return {'ok':True}


@router.get('/sends')
def list_shares(account=Depends(e.require_encrypted)):
    with e.v().db() as connection: rows=connection.execute('SELECT id,descriptor_json,created,expires,max_views,views,state FROM temporary_shares WHERE owner_id=? ORDER BY created DESC',(account['id'],)).fetchall()
    return [{k:row[k] for k in ('id','created','expires','max_views','views','state')}|{'descriptor':json.loads(row['descriptor_json'])} for row in rows]


@router.delete('/sends/{identity}',status_code=204)
def revoke(identity:str,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:connection.execute("UPDATE temporary_shares SET state='revoked' WHERE id=? AND owner_id=?",(identity,account['id']))


class Claim(BaseModel):
    lease:str=Field(default='',max_length=43)


def available(connection,identity):
    row=connection.execute("SELECT * FROM temporary_shares WHERE id=? AND state='active' AND expires>?",(identity,time.time())).fetchone()
    if not row: raise HTTPException(410,'分享不存在、已过期或已撤销')
    return row


@router.post('/public/sends/{identity}/claim')
def claim(identity:str,payload:Claim,request:Request):
    e.security.throttle('send-claim:'+e.security.digest(request.client.host if request.client else ''),30,60)
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row=available(connection,identity)
        previous=connection.execute('SELECT expires FROM temporary_leases WHERE token_hash=? AND share_id=? AND expires>?',(e.security.digest(payload.lease),identity,time.time())).fetchone() if payload.lease else None
        if previous:lease=payload.lease;expires=previous['expires']
        else:
            if row['views']>=row['max_views']:raise HTTPException(410,'分享领取次数已用完')
            lease=secrets.token_urlsafe(32);expires=min(time.time()+300,row['expires'])
            connection.execute('UPDATE temporary_shares SET views=views+1 WHERE id=?',(identity,))
            connection.execute('INSERT INTO temporary_leases VALUES(?,?,?)',(e.security.digest(lease),identity,expires))
    return {'lease':lease,'expires':expires,'envelope':json.loads(row['envelope_json'])}


@router.get('/public/sends/{identity}/files/{file_id}')
def file(identity:str,file_id:str,x_share_lease:str=Header(default='',max_length=43)):
    with e.v().db() as connection:
        available(connection,identity)
        if not connection.execute('SELECT 1 FROM temporary_leases WHERE token_hash=? AND share_id=? AND expires>?',(e.security.digest(x_share_lease),identity,time.time())).fetchone():raise HTTPException(403,'请重新领取分享')
        row=connection.execute('SELECT stored_name FROM temporary_files WHERE share_id=? AND file_id=?',(identity,file_id)).fetchone()
        if not row:raise HTTPException(404,'附件不存在')
    return json.loads((e.v().UPLOAD_DIR/row['stored_name']).read_bytes())
