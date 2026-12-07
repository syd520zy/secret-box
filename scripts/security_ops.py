"""Offline age backups, isolated restore checks and post-migration retirement.

Uses the standard age CLI; decryption identities belong only on the offline machine.
Never points this tool at production without an explicit operator instruction.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
from contextlib import contextmanager


@contextmanager
def database(path):
    connection=sqlite3.connect(path,timeout=30);connection.row_factory=sqlite3.Row
    try:
        with connection:yield connection
    finally:connection.close()


def snapshot(args):
    root=args.data.resolve();output=args.output.resolve()
    if output==root or root in output.parents:raise ValueError('备份输出必须位于数据目录之外')
    if output.exists():raise ValueError('拒绝覆盖已有备份')
    if not shutil.which(args.age):raise ValueError('请先安装并校验官方 age 工具')
    output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='axb-snapshot-') as temp, database(root/'secret_app.db') as lock:
        # Hold writes while copying both the SQLite snapshot and its referenced files.
        lock.execute('BEGIN IMMEDIATE')
        copy=Path(temp)/'secret_app.db'
        with database(root/'secret_app.db') as source, database(copy) as target:source.backup(target)
        files=[(copy,'secret_app.db')]
        for path in root.rglob('*'):
            if path.is_symlink() or getattr(path,'is_junction',lambda:False)():raise ValueError('数据目录不能包含符号链接或联接')
            if path.is_file() and path.name not in {'secret_app.db','secret_app.db-wal','secret_app.db-shm'}:files.append((path,path.relative_to(root).as_posix()))
        manifest={'format':'anxinxia-server-snapshot','version':1,'files':[]}
        process=subprocess.Popen([args.age,'-R',str(args.recipients),'-o',str(output)],stdin=subprocess.PIPE)
        try:
            with tarfile.open(fileobj=process.stdin,mode='w|') as archive:
                for path,name in files:
                    manifest['files'].append({'name':name,'size':path.stat().st_size,'sha256':sha256(path)})
                    archive.add(path,arcname=name,recursive=False)
                import io
                content=json.dumps(manifest).encode();info=tarfile.TarInfo('snapshot-manifest.json');info.size=len(content);info.mode=0o600;archive.addfile(info,io.BytesIO(content))
            process.stdin.close()
            if process.wait()!=0:raise ValueError('age 加密失败')
        except BaseException:
            if process.poll() is None:process.kill();process.wait()
            output.unlink(missing_ok=True);raise
    output.chmod(0o600)
    print(json.dumps({'ok':True,'encrypted_snapshot':str(output),'files':len(files),'bytes':output.stat().st_size}))


def sha256(path):
    value=hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):value.update(chunk)
    return value.hexdigest()


def restore(args):
    root=args.output.resolve()
    if root.exists():raise ValueError('只能恢复到全新的空目录，不覆盖现有资料')
    root.mkdir(parents=True,mode=0o700)
    process=subprocess.Popen([args.age,'-d','-i',str(args.identity),str(args.snapshot)],stdout=subprocess.PIPE)
    try:
        seen=set();total=0
        with tarfile.open(fileobj=process.stdout,mode='r|') as archive:
            for item in archive:
                target=(root/item.name).resolve()
                if not item.isfile() or item.name in seen or target==root or root not in target.parents or item.size>2*1024**3:raise ValueError('快照包含无效文件')
                if item.name=='snapshot-manifest.json' and item.size>8*1024*1024:raise ValueError('快照清单过大')
                total+=item.size
                if total>10*1024**3 or len(seen)>100000:raise ValueError('快照超过恢复限制')
                seen.add(item.name);target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
                with archive.extractfile(item) as source,target.open('xb') as destination:shutil.copyfileobj(source,destination,1024*1024)
                target.chmod(0o600)
        # tar stops at its end marker; drain padding so age can authenticate EOF.
        while process.stdout.read(1024*1024):pass
        process.stdout.close()
        if process.wait()!=0:raise ValueError('快照解密验证失败')
        manifest=json.loads((root/'snapshot-manifest.json').read_bytes())
        if manifest.get('format')!='anxinxia-server-snapshot' or manifest.get('version')!=1:raise ValueError('快照版本无效')
        if {row['name'] for row in manifest['files']}|{'snapshot-manifest.json'}!=seen:raise ValueError('快照清单不一致')
        for row in manifest['files']:
            path=(root/row['name']).resolve()
            if root not in path.parents or path.stat().st_size!=row['size'] or sha256(path)!=row['sha256']:raise ValueError('快照文件校验失败')
        with database(root/'secret_app.db') as connection:
            if connection.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('数据库完整性检查失败')
            connection.execute('DELETE FROM app_sessions');connection.execute('DELETE FROM mfa_challenges')
            users=connection.execute('SELECT count(*) FROM app_users').fetchone()[0];items=connection.execute('SELECT count(*) FROM vault_items').fetchone()[0]
        print(json.dumps({'ok':True,'restored_directory':str(root),'users':users,'items':items,'sessions_revoked':True}))
    except BaseException:
        if process.poll() is None:process.kill();process.wait()
        print(json.dumps({'ok':False,'unusable_partial_restore':str(root)}));raise


def retire(args):
    root=args.data.resolve()
    if not args.offline_backup_verified or not args.all_users_recovery_verified or not args.service_stopped:raise ValueError('必须确认独立离线备份、全用户恢复演练以及服务已停止')
    with database(root/'secret_app.db') as connection:
        connection.execute('BEGIN EXCLUSIVE')
        total=connection.execute('SELECT count(*) FROM app_users').fetchone()[0]
        active=connection.execute("SELECT count(*) FROM vault_profiles WHERE state='active'").fetchone()[0]
        if not total or total!=active or connection.execute("SELECT 1 FROM vault_items WHERE crypto_json='' LIMIT 1").fetchone() or connection.execute("SELECT 1 FROM app_reminders WHERE crypto_json='' LIMIT 1").fetchone():raise ValueError('还有未迁移用户或旧资料，拒绝清理')
        if connection.execute('SELECT 1 FROM app_sessions LIMIT 1').fetchone():raise ValueError('请先撤销所有会话并停止服务')
        if not args.apply:
            print(json.dumps({'ok':True,'dry_run':True,'users':total,'next':'备份旧密钥并确认恢复后，带 --apply 执行'}));return
        # Delete only files with no live or staged encrypted reference.
        keep={row[0] for table in ('vault_images','migration_files','rotation_files','temporary_files') for row in connection.execute(f'SELECT stored_name FROM {table}')}
        old_tables={row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for table in ('images','items'):
            if table in old_tables:connection.execute(f'DELETE FROM {table}')
        connection.execute('DELETE FROM backup_jobs');connection.execute('DELETE FROM migration_inventory');connection.execute('DELETE FROM retired_files')
        connection.execute("UPDATE app_notifications SET content='',title='历史通知'");connection.execute("UPDATE audit_logs SET detail=''")
        for file in (root/'uploads').iterdir():
            if file.is_symlink():raise ValueError('拒绝清理含符号链接的附件目录')
            if file.is_file() and file.name not in keep:file.unlink()
        connection.commit();connection.execute('PRAGMA wal_checkpoint(TRUNCATE)');connection.execute('VACUUM');connection.execute('PRAGMA wal_checkpoint(TRUNCATE)')
    stage=root/'backup-staging'
    if stage.is_dir():
        if stage.is_symlink() or stage.resolve().parent!=root:raise ValueError('备份暂存目录必须位于指定数据目录内')
        shutil.rmtree(stage)
    (root/'secret.key').unlink(missing_ok=True)
    print(json.dumps({'ok':True,'legacy_retired':True,'kept_security_key':True,'filesystem_secure_erasure_guaranteed':False}))


def main():
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest='action',required=True)
    one=sub.add_parser('snapshot');one.add_argument('--data',type=Path,required=True);one.add_argument('--output',type=Path,required=True);one.add_argument('--recipients',type=Path,required=True);one.add_argument('--age',default='age');one.set_defaults(run=snapshot)
    two=sub.add_parser('restore');two.add_argument('--snapshot',type=Path,required=True);two.add_argument('--output',type=Path,required=True);two.add_argument('--identity',type=Path,required=True);two.add_argument('--age',default='age');two.set_defaults(run=restore)
    three=sub.add_parser('retire-legacy');three.add_argument('--data',type=Path,required=True)
    for name in ('offline-backup-verified','all-users-recovery-verified','service-stopped','apply'):three.add_argument('--'+name,action='store_true')
    three.set_defaults(run=retire);args=parser.parse_args();args.run(args)


if __name__=='__main__':main()
