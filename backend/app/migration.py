"""Resumable legacy conversion: stage ciphertext, then atomically switch one account."""
import hashlib
import json
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import security
from . import vault_v2 as e

router=APIRouter(prefix='/api/v2/migration')


def initialize(connection):
    connection.executescript('''
CREATE TABLE IF NOT EXISTS migration_inventory (user_id INTEGER PRIMARY KEY, inventory_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS retired_files (stored_name TEXT PRIMARY KEY);
''')


def pending(account=Depends(security.user)):
    with e.v().db() as connection: row=e.profile_row(connection,account['id'])
    if not row or row['state']!='migrating': raise HTTPException(409,'尚未开始迁移')
    return account


def inventory(connection,user_id,file_digests=False):
    source={name:[dict(row) for row in connection.execute(query,(user_id,))] for name,query in {
        'items':'SELECT id,category,title,encrypted_data,updated_at,archived_at,deleted_at FROM vault_items WHERE owner_id=? ORDER BY id',
        'files':'SELECT f.* FROM vault_images f JOIN vault_items i ON i.id=f.item_id WHERE i.owner_id=? ORDER BY f.id',
        'reminders':'SELECT * FROM app_reminders WHERE owner_id=? ORDER BY id',
        'folders':'SELECT * FROM folders WHERE owner_id=? ORDER BY id',
    }.items()}
    if file_digests:
        for row in source['files']:
            try:
                with (e.v().UPLOAD_DIR/row['stored_name']).open('rb') as stream:row['source_sha256']=hashlib.file_digest(stream,'sha256').hexdigest()
            except OSError:raise HTTPException(409,'原附件缺失或不可读取，请先检查离线备份')
    return source


@router.post('/begin')
def begin(payload:e.Enrollment,account=Depends(security.user)):
    security.recent(account);profile=e.check_profile(payload.profile)
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');old=e.profile_row(connection,account['id'])
        if old:
            if old['state']=='migrating' and json.loads(old['profile_json'])==profile: return {'ok':True,'resumed':True}
            raise HTTPException(409,'已有加密身份，请恢复现有迁移')
        source=inventory(connection,account['id'],True)
        connection.execute('INSERT INTO migration_inventory VALUES(?,?)',(account['id'],e.packed(source)))
        connection.execute('INSERT INTO vault_profiles VALUES(?,?,?,?,?,?)',(account['id'],profile['crypto_id'],e.packed(profile),'migrating',e.hash_credential(payload.credential),e.hash_credential(payload.recovery_credential)))
    return {'ok':True}


@router.get('')
def status(account=Depends(pending)):
    with e.v().db() as connection:
        source=inventory(connection,account['id'])
        counts={f'staged_{key}':connection.execute(f'SELECT count(*) FROM migration_{key} WHERE user_id=?',(account['id'],)).fetchone()[0] for key in ('items','files','reminders')}
    return {**counts,'items':[row['id'] for row in source['items']],'reminders':source['reminders'],'folders':source['folders']}


@router.put('/recovery')
def rotate_recovery(payload:e.ProfileChange,account=Depends(pending)):
    security.recent(account);data=e.check_profile(payload.profile)
    if len(payload.recovery_credential)!=43 or payload.credential: raise HTTPException(422,'恢复验证值无效')
    with e.v().db() as connection:
        old=e.profile_row(connection,account['id']);previous=json.loads(old['profile_json'])
        if any(previous[key]!=data[key] for key in ('crypto_id','salt','master_key','private_key','public_key')): raise HTTPException(409,'不能替换迁移身份')
        connection.execute('UPDATE vault_profiles SET profile_json=?,recovery_hash=? WHERE user_id=?',(e.packed(data),e.hash_credential(payload.recovery_credential),account['id']))
    return {'ok':True}


def owned(connection,item_id,user_id):
    row=connection.execute("SELECT * FROM vault_items WHERE id=? AND owner_id=? AND crypto_json=''",(item_id,user_id)).fetchone()
    if not row: raise HTTPException(404,'旧资料不存在')
    return row


def stamp(connection,row):
    files=[dict(f) for f in connection.execute('SELECT * FROM vault_images WHERE item_id=? ORDER BY id',(row['id'],))]
    return security.digest(e.packed(dict(row)|{'files':files}))


@router.get('/items/{item_id}')
def source_item(item_id:int,account=Depends(pending)):
    with e.v().db() as connection:
        row=owned(connection,item_id,account['id']);value=stamp(connection,row)
        staged=connection.execute('SELECT cipher_json FROM migration_items WHERE user_id=? AND item_id=?',(account['id'],item_id)).fetchone()
    return {'item':e.v().serialize_item(row,account['id'],reveal=True),'stamp':value,'staged':json.loads(staged['cipher_json']) if staged else None}


class Stage(e.ItemWrite):
    source_stamp:str=Field(pattern='^[a-f0-9]{64}$')


@router.put('/items/{item_id}')
def stage_item(item_id:int,payload:Stage,account=Depends(pending)):
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');row=owned(connection,item_id,account['id'])
        if stamp(connection,row)!=payload.source_stamp or row['category']!=payload.category: raise HTTPException(409,'旧资料已改变')
        data=e.validate_cipher(payload,e.profile_row(connection,account['id'])['crypto_id']);data['revision']=1
        old=connection.execute('SELECT cipher_json FROM migration_items WHERE user_id=? AND item_id=?',(account['id'],item_id)).fetchone()
        if old and json.loads(old['cipher_json'])!=data: raise HTTPException(409,'已有暂存资料，请继续原有加密版本')
        connection.execute('INSERT OR IGNORE INTO migration_items VALUES(?,?,?,?)',(account['id'],item_id,e.packed(data),payload.source_stamp))
    return {'ok':True}


@router.get('/files/{image_id}')
def source_file(image_id:int,account=Depends(pending)):
    from fastapi.responses import Response
    with e.v().db() as connection:
        row=connection.execute('SELECT * FROM vault_images WHERE id=?',(image_id,)).fetchone()
        if not row: raise HTTPException(404,'附件不存在')
        owned(connection,row['item_id'],account['id'])
    return Response(e.v().cipher().decrypt((e.v().UPLOAD_DIR/row['stored_name']).read_bytes()),media_type='application/octet-stream',headers={'Cache-Control':'no-store'})


@router.put('/files/{image_id}')
def stage_file(image_id:int,payload:e.Attachment,account=Depends(pending)):
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        image=connection.execute('SELECT * FROM vault_images WHERE id=?',(image_id,)).fetchone()
        if not image: raise HTTPException(404,'附件不存在')
        owned(connection,image['item_id'],account['id'])
        item=connection.execute('SELECT cipher_json FROM migration_items WHERE user_id=? AND item_id=?',(account['id'],image['item_id'])).fetchone()
        if not item: raise HTTPException(409,'请先暂存所属资料')
        e.validate_file(payload,json.loads(item['cipher_json']));content=e.packed(payload.content.model_dump()).encode();digest=hashlib.sha256(content).hexdigest()
        old=connection.execute('SELECT * FROM migration_files WHERE user_id=? AND image_id=?',(account['id'],image_id)).fetchone()
        if old:
            if old['content_hash']!=digest or old['meta_json']!=e.packed(payload.metadata.model_dump()): raise HTTPException(409,'已有暂存附件，请继续原版本')
            return {'ok':True}
        stored=uuid.uuid4().hex+'.e2ee';path=e.v().UPLOAD_DIR/stored
        try:
            path.write_bytes(content)
            connection.execute('INSERT INTO migration_files VALUES(?,?,?,?,?,?,?)',(account['id'],image_id,image['item_id'],payload.file_id,stored,e.packed(payload.metadata.model_dump()),digest))
        except Exception:
            path.unlink(missing_ok=True);raise
    return {'ok':True}


@router.get('/files/{image_id}/staged')
def staged_file(image_id:int,account=Depends(pending)):
    with e.v().db() as connection: row=connection.execute('SELECT * FROM migration_files WHERE user_id=? AND image_id=?',(account['id'],image_id)).fetchone()
    if not row: return None
    return {'file_id':row['file_id'],'metadata':json.loads(row['meta_json']),'content':json.loads((e.v().UPLOAD_DIR/row['stored_name']).read_bytes())}


@router.put('/reminders/{reminder_id}')
def stage_reminder(reminder_id:int,payload:e.Envelope,account=Depends(pending)):
    with e.v().db() as connection:
        row=connection.execute('SELECT id FROM app_reminders WHERE id=? AND owner_id=?',(reminder_id,account['id'])).fetchone()
        if not row: raise HTTPException(404,'提醒不存在')
        identity=e.profile_row(connection,account['id'])['crypto_id']
        try:reminder_identity=str(uuid.UUID(payload.id.split('/')[-1]))
        except ValueError:raise HTTPException(422,'提醒标识无效')
        e.envelope_matches(payload.model_dump(),identity+'/reminder/'+reminder_identity,identity)
        connection.execute('INSERT INTO migration_reminders VALUES(?,?,?) ON CONFLICT(user_id,reminder_id) DO UPDATE SET envelope_json=excluded.envelope_json',(account['id'],reminder_id,e.packed(payload.model_dump())))
    return {'ok':True}


class Commit(BaseModel):
    recovery_saved:bool
    backup_verified:bool


@router.post('/commit')
def commit(payload:Commit,account=Depends(pending)):
    security.recent(account)
    if not payload.recovery_saved or not payload.backup_verified: raise HTTPException(422,'请先保存恢复密钥并验证离线备份')
    with e.v().db() as connection:
        connection.execute('BEGIN IMMEDIATE');source=inventory(connection,account['id'],True)
        previous=connection.execute('SELECT inventory_json FROM migration_inventory WHERE user_id=?',(account['id'],)).fetchone()
        if not previous or previous['inventory_json']!=e.packed(source): raise HTTPException(409,'迁移期间旧资料发生变化，不能切换')
        staged={name:connection.execute(f'SELECT * FROM migration_{name} WHERE user_id=?',(account['id'],)).fetchall() for name in ('items','files','reminders')}
        if any(len(staged[name])!=len(source[name]) for name in staged): raise HTTPException(409,'还有资料、附件或提醒未验证暂存')
        for row in staged['items']:
            original=owned(connection,row['item_id'],account['id'])
            if row['source_stamp']!=stamp(connection,original): raise HTTPException(409,'源资料校验失败')
        for row in staged['files']:
            if hashlib.sha256((e.v().UPLOAD_DIR/row['stored_name']).read_bytes()).hexdigest()!=row['content_hash']: raise HTTPException(409,'暂存附件校验失败')
        for row in staged['items']: connection.execute("UPDATE vault_items SET title='',encrypted_data='',crypto_json=? WHERE id=?",(row['cipher_json'],row['item_id']))
        for row in staged['files']:
            original=connection.execute('SELECT stored_name FROM vault_images WHERE id=?',(row['image_id'],)).fetchone()
            connection.execute('INSERT OR IGNORE INTO retired_files VALUES(?)',(original['stored_name'],))
            connection.execute("UPDATE vault_images SET file_name='',content_type='application/octet-stream',stored_name=?,crypto_meta=?,crypto_file_id=?,size=? WHERE id=?",(row['stored_name'],row['meta_json'],row['file_id'],(e.v().UPLOAD_DIR/row['stored_name']).stat().st_size,row['image_id']))
        for row in staged['reminders']: connection.execute("UPDATE app_reminders SET title='',crypto_json=? WHERE id=?",(row['envelope_json'],row['reminder_id']))
        for row in source['folders']: connection.execute('UPDATE folders SET name=? WHERE id=?',('encrypted-'+str(row['id']),row['id']))
        connection.execute('UPDATE item_shares SET active=0 WHERE owner_id=? OR target_id=?',(account['id'],account['id']))
        connection.execute("UPDATE app_notifications SET title='历史通知',content='' WHERE user_id=?",(account['id'],))
        connection.execute("UPDATE audit_logs SET detail='' WHERE user_id=?",(account['id'],))
        profile=e.profile_row(connection,account['id'])
        connection.execute('UPDATE app_users SET password_hash=? WHERE id=?',(profile['auth_hash'],account['id']))
        connection.execute("UPDATE vault_profiles SET state='active' WHERE user_id=?",(account['id'],))
        connection.execute('DELETE FROM app_sessions WHERE user_id=?',(account['id'],))
        connection.execute('DELETE FROM mfa_challenges WHERE user_id=?',(account['id'],))
        for name in ('items','files','reminders','inventory'): connection.execute(f'DELETE FROM migration_{name} WHERE user_id=?',(account['id'],))
    return {'ok':True,'cleanup_pending':True}
