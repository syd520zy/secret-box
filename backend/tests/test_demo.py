import base64
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import sys

import anyio
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from httpx import ASGITransport, AsyncClient


def test_demo_is_encrypted_and_never_resets_an_existing_directory(tmp_path,monkeypatch):
    root=Path(__file__).resolve().parents[2];data=tmp_path/'demo';recovery=tmp_path/'recovery.txt'
    command=[sys.executable,str(root/'scripts/create_demo.py'),'--data',str(data),'--recovery-output',str(recovery)]
    result=subprocess.run(command,capture_output=True,text=True,encoding='utf-8')
    assert result.returncode==0,result.stderr
    assert json.loads(result.stdout)['username']=='owner' and recovery.is_file()
    assert not (data/'secret.key').exists()
    with sqlite3.connect(data/'secret_app.db') as connection:
        profile=json.loads(connection.execute('SELECT profile_json FROM vault_profiles').fetchone()[0])
        before=connection.execute('SELECT password_hash FROM app_users').fetchone()[0]
        assert before.startswith('$argon2id$')
    refused=subprocess.run(command,capture_output=True,text=True,encoding='utf-8')
    assert refused.returncode!=0
    with sqlite3.connect(data/'secret_app.db') as connection:
        assert connection.execute('SELECT password_hash FROM app_users').fetchone()[0]==before
    monkeypatch.setenv('SECRET_APP_DATA_DIR',str(data))
    import importlib,app.database,app.full_app
    importlib.reload(app.database);importlib.reload(app.full_app)
    salt=base64.urlsafe_b64decode(profile['salt']+'==')
    bits=hashlib.pbkdf2_hmac('sha256',b'Admin#2026',salt,600000)
    credential=HKDF(algorithm=hashes.SHA256(),length=32,salt=salt,info=b'anxinxia:v1:login-auth').derive(bits)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app.full_app.app),base_url='https://test') as client:
            response=await client.post('/api/v2/auth/login',json={'username':'owner','credential':base64.urlsafe_b64encode(credential).decode().rstrip('=')})
            assert response.status_code==200 and response.json()['user']['username']=='owner'
            assert (await client.get('/api/v2/vault/profile')).json()['state']=='active'
    anyio.run(scenario)
