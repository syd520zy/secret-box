"""Create a disposable encrypted owner demo in a new directory only."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import sys
import uuid

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


def encode(value):
    return base64.urlsafe_b64encode(value).decode().rstrip('=')


def create_demo(directory, recovery_file):
    directory=directory.resolve();recovery_file=recovery_file.resolve()
    if directory.exists() and any(directory.iterdir()):
        raise ValueError('demo 只能创建在全新或空目录，不会重置现有账户')
    if directory==recovery_file or directory in recovery_file.parents or recovery_file.exists():
        raise ValueError('恢复密钥必须保存到数据目录之外的新文件')
    directory.mkdir(parents=True,exist_ok=True,mode=0o700)
    os.environ['SECRET_APP_DATA_DIR']=str(directory)
    sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
    from app import full_app as app, vault_v2
    from app.password_policy import validate_new_password
    password=validate_new_password('Admin#2026')
    identity=str(uuid.uuid4());salt=secrets.token_bytes(16);master=secrets.token_bytes(32);recovery=secrets.token_bytes(32)
    def derive(value,purpose):
        return HKDF(algorithm=hashes.SHA256(),length=32,salt=salt,info=('anxinxia:v1:'+purpose).encode()).derive(value)
    def seal(key,value,purpose):
        envelope={'v':1,'alg':'A256GCM','id':identity+'/'+purpose,'kid':identity,'iv':encode(secrets.token_bytes(12))}
        nonce=base64.urlsafe_b64decode(envelope['iv'])
        aad=json.dumps([envelope[k] for k in ('v','alg','id','kid')],separators=(',',':')).encode()
        envelope['ciphertext']=encode(AESGCM(key).encrypt(nonce,value,aad));return envelope
    def integer(value):
        return encode(value.to_bytes((value.bit_length()+7)//8,'big'))
    key=rsa.generate_private_key(public_exponent=65537,key_size=3072).private_numbers()
    public={'kty':'RSA','n':integer(key.public_numbers.n),'e':integer(key.public_numbers.e),'alg':'RSA-OAEP-256','ext':True,'key_ops':['encrypt']}
    private=public|{'key_ops':['decrypt'],**{name:integer(value) for name,value in {'d':key.d,'p':key.p,'q':key.q,'dp':key.dmp1,'dq':key.dmq1,'qi':key.iqmp}.items()}}
    bits=hashlib.pbkdf2_hmac('sha256',password.encode(),salt,600000)
    profile={'v':1,'crypto_id':identity,'salt':encode(salt),'iterations':600000,'master_key':seal(derive(bits,'master-wrap'),master,'master'),'recovery_key':seal(derive(recovery,'recovery-wrap'),master,'recovery'),'private_key':seal(master,json.dumps(private,separators=(',',':')).encode(),'private'),'public_key':public}
    auth_hash=vault_v2.hash_credential(encode(derive(bits,'login-auth')))
    recovery_file.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    with os.fdopen(os.open(recovery_file,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600),'w',encoding='utf-8') as output:
        output.write('安心匣 demo 资料恢复密钥\n'+encode(recovery)+'\n仅供独立演示环境使用，请离线保管。\n')
    with app.db() as connection:
        connection.execute('BEGIN IMMEDIATE')
        if connection.execute('SELECT 1 FROM app_users LIMIT 1').fetchone():
            raise ValueError('数据目录已有账户，拒绝修改')
        connection.execute('INSERT INTO app_users(id,username,display_name,password_hash) VALUES(1,?,?,?)',('owner','Demo',auth_hash))
        connection.execute('INSERT INTO vault_profiles VALUES(?,?,?,?,?,?)',(1,identity,vault_v2.packed(profile),'active',auth_hash,vault_v2.hash_credential(encode(derive(recovery,'recovery-auth')))))
    print(json.dumps({'ok':True,'username':'owner','password':'Admin#2026','data':str(directory),'recovery_file':str(recovery_file)},ensure_ascii=False))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data',type=Path,required=True)
    parser.add_argument('--recovery-output',type=Path,required=True)
    args=parser.parse_args();create_demo(args.data,args.recovery_output)
