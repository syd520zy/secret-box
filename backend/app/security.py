"""Cookie sessions, CSRF, device revocation and optional RFC 6238 authentication."""
import base64
import hashlib
import hmac
import os
import secrets
import struct
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

from cryptography.fernet import Fernet
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

COOKIE = 'axb_session'
router = APIRouter(prefix='/api/v2/security')


def vault():
    from . import full_app
    return full_app


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def initialize(connection):
    additions={'csrf_hash':"TEXT NOT NULL DEFAULT ''",'created_at':"TEXT NOT NULL DEFAULT ''",'last_seen':"REAL NOT NULL DEFAULT 0",'verified_at':"REAL NOT NULL DEFAULT 0",'locked':"INTEGER NOT NULL DEFAULT 0",'device':"TEXT NOT NULL DEFAULT ''"}
    columns={row[1] for row in connection.execute('PRAGMA table_info(app_sessions)')}
    for name, declaration in additions.items():
        if name not in columns: connection.execute(f'ALTER TABLE app_sessions ADD COLUMN {name} {declaration}')
    connection.executescript('''
CREATE TABLE IF NOT EXISTS security_attempts (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS account_mfa (user_id INTEGER PRIMARY KEY REFERENCES app_users(id), secret TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, last_step INTEGER NOT NULL DEFAULT -1);
CREATE TABLE IF NOT EXISTS mfa_recovery (user_id INTEGER NOT NULL REFERENCES app_users(id), code_hash TEXT NOT NULL, PRIMARY KEY(user_id,code_hash));
CREATE TABLE IF NOT EXISTS mfa_challenges (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES app_users(id), expires REAL NOT NULL);
''')
    if not connection.execute("SELECT 1 FROM app_meta WHERE key='secure_sessions_v1'").fetchone():
        connection.execute('DELETE FROM app_sessions')
        connection.execute("INSERT INTO app_meta VALUES('secure_sessions_v1','1')")


def throttle(bucket, limit, seconds):
    now=time.time()
    rejected=False
    with vault().db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        connection.execute('DELETE FROM security_attempts WHERE expires<=?',(now,))
        row=connection.execute('SELECT count,expires FROM security_attempts WHERE bucket=?',(bucket,)).fetchone()
        if row and row['count']>=limit:
            rejected=True
            retry=max(1,int(row['expires']-now))
        else:
            connection.execute('INSERT INTO security_attempts VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1',(bucket,now+seconds))
    if rejected: raise HTTPException(429,'尝试过于频繁，请稍后重试',headers={'Retry-After':str(retry)})


async def protect(request: Request, call_next):
    if request.url.path.startswith('/api/'):
        if request.url.path.startswith('/api/emergency'):
            return JSONResponse({'detail':'旧传承功能已暂停，历史记录保留'},status_code=410)
        if 'token' in request.query_params:
            return JSONResponse({'detail':'不再接受链接中的登录凭据，请重新登录'},status_code=401)
        if request.method not in {'GET','HEAD','OPTIONS'}:
            origin=request.headers.get('origin')
            own=f'{request.url.scheme}://{request.headers.get("host", "")}'
            allowed={own,*filter(None,os.getenv('SECRET_APP_ORIGINS','').split(','))}
            if origin and origin not in allowed:
                return JSONResponse({'detail':'请求来源不被允许'},status_code=403)
            # Explicit Authorization is retained for existing non-browser API clients.
            if request.cookies.get(COOKIE) and not request.headers.get('authorization') and not request.url.path.startswith('/api/v2/public/') and request.url.path not in {'/api/auth/login','/api/auth/setup','/api/auth/join','/api/v2/auth/register','/api/v2/auth/login','/api/v2/auth/mfa','/api/v2/security/mfa/login','/api/v2/auth/recover','/api/v2/auth/recovery-profile'}:
                with vault().db() as connection:
                    row=connection.execute('SELECT csrf_hash FROM app_sessions WHERE token_hash=?',(digest(request.cookies[COOKIE]),)).fetchone()
                if not row or not hmac.compare_digest(row['csrf_hash'],digest(request.headers.get('x-csrf-token',''))):
                    return JSONResponse({'detail':'页面验证已失效，请刷新后重试'},status_code=403)
        if request.url.path in {'/api/auth/login','/api/v2/auth/login','/api/v2/auth/mfa','/api/v2/security/mfa/login'} and request.method=='POST':
            try:
                body=await request.json()
                identity=str(body.get('username',body.get('challenge',''))).strip().casefold()
                address=request.client.host if request.client else 'unknown'
                throttle('ip:'+digest(address),30,60)
                throttle('login:'+digest(identity),10,900)
            except HTTPException as error:
                return JSONResponse({'detail':error.detail},status_code=error.status_code,headers=error.headers)
            except (ValueError,AttributeError): pass
    response=await call_next(request)
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control']='no-store'
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['Referrer-Policy']='no-referrer'
    return response


def authorize(request, credentials=None):
    raw=credentials.credentials if credentials else request.cookies.get(COOKIE)
    if not raw: raise HTTPException(401,'请先登录')
    token_hash=digest(raw)
    now=time.time()
    with vault().db() as connection:
        row=connection.execute('SELECT u.*,s.locked,s.last_seen,s.verified_at FROM app_sessions s JOIN app_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',(token_hash,datetime.now(timezone.utc).isoformat())).fetchone()
        if not row: raise HTTPException(401,'登录已过期，请重新登录')
        profile=connection.execute('SELECT state FROM vault_profiles WHERE user_id=?',(row['id'],)).fetchone()
        if profile and profile['state']=='active' and not request.url.path.startswith('/api/v2/') and request.url.path not in {'/api/auth/me','/api/auth/logout','/api/family','/api/family/invitations','/api/notifications','/api/notifications/read','/api/audit'}:
            raise HTTPException(426,'此账户已使用客户端加密，请更新客户端')
        if profile and profile['state']=='migrating' and request.method not in {'GET','HEAD','OPTIONS'} and request.url.path.startswith(('/api/items','/api/trash','/api/reminders','/api/backups','/api/folders','/api/auth/password')):
            raise HTTPException(409,'资料正在迁移，暂时不能修改')
        locked=bool(row['locked'] or now-row['last_seen']>=300)
        if locked: connection.execute('UPDATE app_sessions SET locked=1 WHERE token_hash=?',(token_hash,))
        else: connection.execute('UPDATE app_sessions SET last_seen=? WHERE token_hash=?',(now,token_hash))
    if locked and request.url.path not in {'/api/auth/me','/api/auth/logout','/api/v2/vault/profile','/api/v2/security/status','/api/v2/security/unlock','/api/v2/security/lock','/api/v2/security/reauth','/api/v2/security/sessions','/api/v2/security/sessions/others'} and not request.url.path.startswith('/api/v2/security/sessions/'):
        raise HTTPException(423,'资料库已锁定，请解锁')
    if request.method not in {'GET','HEAD','OPTIONS'}:throttle('writes:'+str(row['id']),300,60)
    return dict(row)|{'session_hash':token_hash,'locked':locked}


def user(request: Request):
    from fastapi.security import HTTPAuthorizationCredentials
    authorization=request.headers.get('authorization','')
    credentials=HTTPAuthorizationCredentials(scheme='Bearer',credentials=authorization[7:]) if authorization.startswith('Bearer ') else None
    return authorize(request,credentials)


def public_user(account):
    return {key:account[key] for key in ('id','username','display_name')}


def issue(account, request, response):
    token=secrets.token_urlsafe(32)
    csrf=csrf_for(digest(token))
    now=time.time()
    with vault().db() as connection:
        connection.execute('DELETE FROM app_sessions WHERE expires_at<=?',(datetime.now(timezone.utc).isoformat(),))
        connection.execute('INSERT INTO app_sessions(token_hash,user_id,expires_at,csrf_hash,created_at,last_seen,verified_at,device) VALUES(?,?,?,?,?,?,?,?)',(digest(token),account['id'],(datetime.now(timezone.utc)+timedelta(days=7)).isoformat(),digest(csrf),datetime.now(timezone.utc).isoformat(),now,now,request.headers.get('user-agent','未知设备')[:160]))
    response.set_cookie(COOKIE,token,max_age=7*86400,httponly=True,secure=os.getenv('SECRET_APP_COOKIE_SECURE','1')!='0',samesite='strict',path='/')
    vault().audit(account['id'],'login','session')
    # Only the legacy API returns a bearer value for non-browser compatibility.
    return {'token':token,'csrf_token':csrf,'user':public_user(account)}


def login(account, request, response):
    with vault().db() as connection:
        enabled=connection.execute('SELECT enabled FROM account_mfa WHERE user_id=?',(account['id'],)).fetchone()
        if enabled and enabled['enabled']:
            challenge=secrets.token_urlsafe(32)
            connection.execute('DELETE FROM mfa_challenges WHERE expires<=?',(time.time(),))
            connection.execute('INSERT INTO mfa_challenges VALUES(?,?,?)',(digest(challenge),account['id'],time.time()+300))
            return {'mfa_required':True,'challenge':challenge}
    return issue(account,request,response)


def server_cipher():
    path=Path(vault().DATA_DIR)/'security.key'
    if not path.exists():
        try:
            fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            with os.fdopen(fd,'wb') as target: target.write(Fernet.generate_key())
        except FileExistsError: pass
    return Fernet(path.read_bytes())


def totp(secret, step):
    key=base64.b32decode(secret+'='*((8-len(secret)%8)%8))
    value=hmac.new(key,struct.pack('>Q',step),hashlib.sha1).digest()
    offset=value[-1]&15
    return str((int.from_bytes(value[offset:offset+4],'big')&0x7fffffff)%1000000).zfill(6)


def csrf_for(token_hash):
    server_cipher()
    key=(Path(vault().DATA_DIR)/'security.key').read_bytes()
    return hmac.new(key,('csrf:'+token_hash).encode(),hashlib.sha256).hexdigest()


def consume_factor(connection, user_id, code, enabling=False):
    row=connection.execute('SELECT * FROM account_mfa WHERE user_id=?',(user_id,)).fetchone()
    if not row or (not enabling and not row['enabled']): raise HTTPException(403,'验证码或恢复码无效')
    secret=server_cipher().decrypt(row['secret'].encode()).decode()
    step=int(time.time()//30)
    valid=next((current for current in (step-1,step,step+1) if current>row['last_step'] and hmac.compare_digest(totp(secret,current),code)),None)
    if valid is not None:
        connection.execute('UPDATE account_mfa SET last_step=? WHERE user_id=?',(valid,user_id));return
    if not enabling:
        removed=connection.execute('DELETE FROM mfa_recovery WHERE user_id=? AND code_hash=?',(user_id,digest(code.replace('-','').upper())))
        if removed.rowcount: return
    raise HTTPException(403,'验证码或恢复码无效')


def recent(account):
    if time.time()-account['verified_at']>300: raise HTTPException(428,'请先重新验证账户')


class Credential(BaseModel):
    password: str = Field(max_length=512)
    code: str = Field(default='',max_length=80)


class Factor(BaseModel):
    code: str = Field(max_length=80)


class Challenge(Factor):
    challenge: str = Field(max_length=128)


@router.get('/status')
def status(account=Depends(user)):
    csrf=csrf_for(account['session_hash'])
    with vault().db() as connection:
        row=connection.execute('SELECT enabled FROM account_mfa WHERE user_id=?',(account['id'],)).fetchone()
        connection.execute('UPDATE app_sessions SET csrf_hash=? WHERE token_hash=?',(digest(csrf),account['session_hash']))
    return {'user':public_user(account),'locked':account['locked'],'csrf_token':csrf,'mfa_enabled':bool(row and row['enabled']),'idle_seconds':300}


@router.post('/lock')
def lock(account=Depends(user)):
    with vault().db() as connection: connection.execute('UPDATE app_sessions SET locked=1,verified_at=0 WHERE token_hash=?',(account['session_hash'],))
    return {'locked':True}


def verify_credential(account,password):
    stored=account['password_hash']
    if stored.startswith('$argon2'):
        from .vault_v2 import verify
        return verify(stored,password)
    return vault().check_password(password,stored)


@router.post('/unlock')
@router.post('/reauth')
def unlock(payload:Credential,account=Depends(user)):
    throttle('verify:'+str(account['id']),10,900)
    if not verify_credential(account,payload.password): raise HTTPException(403,'验证失败')
    with vault().db() as connection:
        connection.execute('UPDATE app_sessions SET locked=0,verified_at=?,last_seen=? WHERE token_hash=?',(time.time(),time.time(),account['session_hash']))
    return {'locked':False}


@router.get('/sessions')
def sessions(account=Depends(user)):
    with vault().db() as connection:
        rows=connection.execute('SELECT token_hash,device,created_at,last_seen,expires_at,locked FROM app_sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC',(account['id'],datetime.now(timezone.utc).isoformat())).fetchall()
    return [{**{key:row[key] for key in ('device','created_at','last_seen','expires_at','locked')},'id':row['token_hash'],'current':row['token_hash']==account['session_hash']} for row in rows]


@router.delete('/sessions/{session_id}')
def revoke(session_id:str,account=Depends(user)):
    with vault().db() as connection: connection.execute('DELETE FROM app_sessions WHERE user_id=? AND token_hash=?',(account['id'],session_id))
    return {'ok':True}


@router.post('/sessions/others')
def revoke_others(account=Depends(user)):
    recent(account)
    with vault().db() as connection: connection.execute('DELETE FROM app_sessions WHERE user_id=? AND token_hash<>?',(account['id'],account['session_hash']))
    return {'ok':True}


@router.post('/mfa/setup')
def setup_factor(account=Depends(user)):
    recent(account)
    secret=base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')
    with vault().db() as connection:
        old=connection.execute('SELECT enabled,secret FROM account_mfa WHERE user_id=?',(account['id'],)).fetchone()
        if old and old['enabled']: raise HTTPException(409,'请先关闭现有双因素登录')
        if old: secret=server_cipher().decrypt(old['secret'].encode()).decode()
        connection.execute('INSERT INTO account_mfa(user_id,secret) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret,last_step=-1',(account['id'],server_cipher().encrypt(secret.encode()).decode()))
    return {'secret':secret,'uri':f'otpauth://totp/{quote("安心匣:"+account["username"])}?secret={secret}&issuer={quote("安心匣")}&digits=6&period=30'}


@router.post('/mfa/enable')
def enable_factor(payload:Factor,account=Depends(user)):
    recent(account)
    throttle('mfa:'+str(account['id']),10,900)
    codes=[secrets.token_hex(16).upper() for _ in range(10)]
    with vault().db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        current=connection.execute('SELECT enabled FROM account_mfa WHERE user_id=?',(account['id'],)).fetchone()
        if current and current['enabled']: raise HTTPException(409,'双因素登录已启用')
        consume_factor(connection,account['id'],payload.code,True)
        connection.execute('UPDATE account_mfa SET enabled=1 WHERE user_id=?',(account['id'],))
        connection.execute('DELETE FROM mfa_recovery WHERE user_id=?',(account['id'],))
        connection.executemany('INSERT INTO mfa_recovery VALUES(?,?)',[(account['id'],digest(code)) for code in codes])
        connection.execute('DELETE FROM app_sessions WHERE user_id=? AND token_hash<>?',(account['id'],account['session_hash']))
    return {'recovery_codes':codes}


@router.post('/mfa/disable')
def disable_factor(payload:Factor,account=Depends(user)):
    recent(account)
    throttle('mfa:'+str(account['id']),10,900)
    with vault().db() as connection:
        connection.execute('BEGIN IMMEDIATE');consume_factor(connection,account['id'],payload.code)
        connection.execute('DELETE FROM account_mfa WHERE user_id=?',(account['id'],))
        connection.execute('DELETE FROM mfa_recovery WHERE user_id=?',(account['id'],))
        connection.execute('DELETE FROM app_sessions WHERE user_id=? AND token_hash<>?',(account['id'],account['session_hash']))
    return {'ok':True}


@router.post('/mfa/login')
def finish_factor(payload:Challenge,request:Request,response:Response):
    throttle('challenge:'+digest(payload.challenge),5,300)
    with vault().db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        challenge=connection.execute('SELECT * FROM mfa_challenges WHERE token_hash=? AND expires>?',(digest(payload.challenge),time.time())).fetchone()
        if not challenge: raise HTTPException(401,'登录验证已过期，请重新登录')
        consume_factor(connection,challenge['user_id'],payload.code)
        connection.execute('DELETE FROM mfa_challenges WHERE token_hash=?',(digest(payload.challenge),))
        account=connection.execute('SELECT * FROM app_users WHERE id=?',(challenge['user_id'],)).fetchone()
    result=issue(account,request,response)
    if request.headers.get('x-axb-client')=='h5': result.pop('token',None)
    return result
