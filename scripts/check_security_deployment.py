"""Read-only deployment checks; emits bounded evidence without account secrets."""
import argparse
from datetime import datetime,timezone
import json
from pathlib import Path
import shutil
import ssl
import subprocess
import urllib.request


def run(command):
    try:return subprocess.run(command,capture_output=True,text=True,timeout=15).stdout.strip()
    except (OSError,subprocess.TimeoutExpired):return ''


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--url',required=True);parser.add_argument('--service',default='secret-box');parser.add_argument('--data',type=Path);parser.add_argument('--allow-loopback-http',action='store_true');args=parser.parse_args()
    from urllib.parse import urlparse
    parsed=urlparse(args.url);checks=[]
    def check(name,ok,evidence):checks.append({'check':name,'ok':bool(ok),'evidence':evidence})
    check('https',parsed.scheme=='https' or (args.allow_loopback_http and parsed.hostname in {'127.0.0.1','localhost'}),parsed.scheme)
    for path in ('/','/api/auth/status'):
        try:
            with urllib.request.urlopen(args.url.rstrip('/')+path,timeout=15,context=ssl.create_default_context()) as response:headers=dict(response.headers);status=response.status
            normalized={k.lower():v for k,v in headers.items()};check('http'+path,status==200,str(status))
            for header in ('x-content-type-options','referrer-policy'):check(header+path,normalized.get(header)==('nosniff' if header.startswith('x-') else 'no-referrer'),normalized.get(header,''))
            if path=='/':
                csp=normalized.get('content-security-policy','');check('csp',all(term in csp for term in ("default-src 'none'","frame-ancestors 'none'","connect-src 'self'")) and 'https:' not in csp,csp)
            else:check('api-no-store','no-store' in normalized.get('cache-control',''),normalized.get('cache-control',''))
        except Exception as error:check('http'+path,False,type(error).__name__)
    if shutil.which('systemctl'):
        check('service',run(['systemctl','is-active',args.service])=='active',args.service)
        properties=run(['systemctl','show',args.service,'-p','MemoryMax','-p','User','-p','NoNewPrivileges','-p','ProtectSystem','-p','ExecStart'])
        check('service-restrictions',all(term in properties for term in ('NoNewPrivileges=yes','ProtectSystem=strict','--host 127.0.0.1','--limit-concurrency')) and 'User=root' not in properties,properties)
        ports=run(['ss','-lntH']);check('loopback-api',not any(line.split()[3].endswith((':8000',':15173',':5173')) and not line.split()[3].startswith(('127.0.0.1:','[::1]:')) for line in ports.splitlines()),ports)
        check('keepalive',run(['systemctl','is-active','oracle-lowload'])=='active','oracle-lowload')
        check('certificate-timer',run(['systemctl','is-active','secret-box-certificate.timer'])=='active','secret-box-certificate.timer')
    if args.data:
        check('private-data-directory',args.data.exists() and args.data.stat().st_mode&0o077==0,str(args.data))
        for name in ('secret.key','security.key'):
            path=args.data/name
            if path.exists():check('private-'+name,path.stat().st_mode&0o077==0,str(path))
    print(json.dumps({'checked_at':datetime.now(timezone.utc).isoformat(),'ok':all(row['ok'] for row in checks),'checks':checks},ensure_ascii=False,indent=2))
    raise SystemExit(0 if all(row['ok'] for row in checks) else 1)


if __name__=='__main__':main()
