"""Atomic key rotation, with independently staged encrypted attachments."""
import json
import time
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import vault_v2 as e

router=APIRouter(prefix='/api/v2')


def initialize(connection):
    connection.executescript('''
CREATE TABLE IF NOT EXISTS rotation_jobs (id TEXT PRIMARY KEY,owner_id INTEGER NOT NULL,item_id INTEGER UNIQUE NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE,source_stamp TEXT NOT NULL,cipher_json TEXT NOT NULL,grants_json TEXT NOT NULL,expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS rotation_files (job_id TEXT NOT NULL REFERENCES rotation_jobs(id) ON DELETE CASCADE,image_id INTEGER NOT NULL,stored_name TEXT NOT NULL,meta_json TEXT NOT NULL,PRIMARY KEY(job_id,image_id));
''')


def stamp(connection,row):
    files=[dict(r) for r in connection.execute('SELECT id,stored_name,crypto_file_id,crypto_meta FROM vault_images WHERE item_id=? ORDER BY id',(row['id'],))]
    return e.security.digest(e.packed({'cipher':row['crypto_json'],'files':files}))


@router.delete('/items/{item_id}/grants/{target_id}',status_code=204)
def revoke(item_id:int,target_id:int,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');e.access(connection,item_id,account,owner=True)
        changed=connection.execute('DELETE FROM e2ee_grants WHERE item_id=? AND target_id=?',(item_id,target_id)).rowcount
        connection.execute('DELETE FROM item_shares WHERE item_id=? AND target_id=?',(item_id,target_id))
        if changed: connection.execute('UPDATE vault_items SET rotation_due=1 WHERE id=?',(item_id,))
    return None


class Rotation(e.ItemWrite):
    grants:list[e.Grant]=Field(max_length=100)


def job(connection,job_id,account):
    row=connection.execute('SELECT * FROM rotation_jobs WHERE id=? AND owner_id=?',(job_id,account['id'])).fetchone()
    if not row or row['expires']<=time.time(): raise HTTPException(410,'轮换暂存已过期，请重新开始')
    return row


@router.get('/items/{item_id}/rotation')
def current(item_id:int,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        e.access(connection,item_id,account,owner=True)
        row=connection.execute('SELECT * FROM rotation_jobs WHERE item_id=? AND owner_id=? AND expires>?',(item_id,account['id'],time.time())).fetchone()
        if not row:return None
        return {'id':row['id'],'cipher':json.loads(row['cipher_json']),'grants':json.loads(row['grants_json']),'files':[r[0] for r in connection.execute('SELECT image_id FROM rotation_files WHERE job_id=?',(row['id'],))]}


@router.post('/items/{item_id}/rotation')
def begin(item_id:int,payload:Rotation,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row,_=e.access(connection,item_id,account,owner=True);previous=json.loads(row['crypto_json'])
        cipher=e.validate_cipher(payload,e.profile_row(connection,account['id'])['crypto_id'])
        if payload.category!=row['category'] or cipher['crypto_id']!=previous['crypto_id'] or cipher['revision']!=previous['revision'] or cipher['epoch']!=previous['epoch']+1 or cipher['owner_key']==previous['owner_key']: raise HTTPException(409,'轮换基准或密钥版本不匹配')
        expected={r['target_id']:r['permission'] for r in connection.execute('SELECT * FROM e2ee_grants WHERE item_id=?',(item_id,))}
        if len(payload.grants)!=len(expected) or {g.target_id:g.permission for g in payload.grants}!=expected or any(g.epoch!=cipher['epoch'] for g in payload.grants): raise HTTPException(409,'共享成员已改变，请重新读取')
        old=connection.execute('SELECT * FROM rotation_jobs WHERE item_id=?',(item_id,)).fetchone()
        if old:
            if old['expires']>time.time(): raise HTTPException(409,'已有轮换暂存，请继续原版本')
            for file in connection.execute('SELECT stored_name FROM rotation_files WHERE job_id=?',(old['id'],)):(e.v().UPLOAD_DIR/file['stored_name']).unlink(missing_ok=True)
            connection.execute('DELETE FROM rotation_jobs WHERE id=?',(old['id'],))
        identity=uuid.uuid4().hex
        connection.execute('INSERT INTO rotation_jobs VALUES(?,?,?,?,?,?,?)',(identity,account['id'],item_id,stamp(connection,row),e.packed(cipher),e.packed([g.model_dump() for g in payload.grants]),time.time()+86400))
        connection.execute('UPDATE vault_items SET rotation_due=1 WHERE id=?',(item_id,))
    return {'id':identity}


@router.delete('/rotations/{job_id}',status_code=204)
def cancel(job_id:str,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        row=job(connection,job_id,account)
        files=[r[0] for r in connection.execute('SELECT stored_name FROM rotation_files WHERE job_id=?',(row['id'],))]
        connection.execute('DELETE FROM rotation_jobs WHERE id=?',(job_id,))
    for stored in files:(e.v().UPLOAD_DIR/stored).unlink(missing_ok=True)


@router.get('/rotations/{job_id}/files/{image_id}')
def staged_file(job_id:str,image_id:int,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        job(connection,job_id,account);row=connection.execute('SELECT * FROM rotation_files WHERE job_id=? AND image_id=?',(job_id,image_id)).fetchone()
    if not row: raise HTTPException(404,'附件尚未暂存')
    return {'metadata':json.loads(row['meta_json']),'content':json.loads((e.v().UPLOAD_DIR/row['stored_name']).read_bytes())}


@router.put('/rotations/{job_id}/files/{image_id}')
def stage(job_id:str,image_id:int,payload:e.Attachment,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');rotation=job(connection,job_id,account)
        image=connection.execute('SELECT * FROM vault_images WHERE id=? AND item_id=?',(image_id,rotation['item_id'])).fetchone()
        if not image or image['crypto_file_id']!=payload.file_id: raise HTTPException(404,'附件不属于此轮换')
        e.validate_file(payload,json.loads(rotation['cipher_json']));meta=e.packed(payload.metadata.model_dump());content=e.packed(payload.content.model_dump()).encode()
        old=connection.execute('SELECT * FROM rotation_files WHERE job_id=? AND image_id=?',(job_id,image_id)).fetchone()
        if old:
            if old['meta_json']!=meta or (e.v().UPLOAD_DIR/old['stored_name']).read_bytes()!=content: raise HTTPException(409,'暂存内容不一致')
            return {'ok':True}
        stored=uuid.uuid4().hex+'.e2ee';path=e.v().UPLOAD_DIR/stored
        try:path.write_bytes(content);connection.execute('INSERT INTO rotation_files VALUES(?,?,?,?)',(job_id,image_id,stored,meta))
        except Exception:path.unlink(missing_ok=True);raise
    return {'ok':True}


@router.post('/rotations/{job_id}/commit')
def commit(job_id:str,account=Depends(e.require_encrypted)):
    retired=[]
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');rotation=job(connection,job_id,account);row,_=e.access(connection,rotation['item_id'],account,owner=True)
        if stamp(connection,row)!=rotation['source_stamp']: raise HTTPException(409,'资料或附件已改变')
        grants=json.loads(rotation['grants_json']);expected={g['target_id']:g['permission'] for g in grants}
        actual={g['target_id']:g['permission'] for g in connection.execute('SELECT * FROM e2ee_grants WHERE item_id=?',(row['id'],))}
        if expected!=actual: raise HTTPException(409,'成员权限已改变，请重新开始轮换')
        files=connection.execute('SELECT * FROM rotation_files WHERE job_id=?',(job_id,)).fetchall()
        if len(files)!=connection.execute('SELECT count(*) FROM vault_images WHERE item_id=?',(row['id'],)).fetchone()[0]: raise HTTPException(409,'附件尚未全部轮换')
        cipher=json.loads(rotation['cipher_json']);cipher['revision']+=1
        connection.execute('UPDATE vault_items SET crypto_json=?,rotation_due=0,updated_at=CURRENT_TIMESTAMP WHERE id=?',(e.packed(cipher),row['id']))
        for image in files:
            if not (e.v().UPLOAD_DIR/image['stored_name']).is_file(): raise HTTPException(409,'暂存附件缺失')
            retired.append(connection.execute('SELECT stored_name FROM vault_images WHERE id=?',(image['image_id'],)).fetchone()[0])
            connection.execute('UPDATE vault_images SET stored_name=?,crypto_meta=?,size=? WHERE id=?',(image['stored_name'],image['meta_json'],(e.v().UPLOAD_DIR/image['stored_name']).stat().st_size,image['image_id']))
        for grant in grants:connection.execute('UPDATE e2ee_grants SET wrapped_key=?,epoch=? WHERE item_id=? AND target_id=?',(grant['wrapped_key'],grant['epoch'],row['id'],grant['target_id']))
        connection.execute('DELETE FROM rotation_jobs WHERE id=?',(job_id,))
    for stored in retired:(e.v().UPLOAD_DIR/stored).unlink(missing_ok=True)
    return {'ok':True}


@router.delete('/family/{member_id}',status_code=204)
def remove_family(member_id:int,account=Depends(e.require_encrypted)):
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        for owner,target in ((account['id'],member_id),(member_id,account['id'])):
            connection.execute('UPDATE vault_items SET rotation_due=1 WHERE owner_id=? AND id IN (SELECT item_id FROM e2ee_grants WHERE target_id=?)',(owner,target))
            connection.execute('DELETE FROM e2ee_grants WHERE target_id=? AND item_id IN (SELECT id FROM vault_items WHERE owner_id=?)',(target,owner))
            connection.execute('DELETE FROM item_shares WHERE owner_id=? AND target_id=?',(owner,target))
            connection.execute('DELETE FROM family_members WHERE owner_id=? AND member_id=?',(owner,target))
    return None
