"""Owner recovery. Browser forms carry only one-use credentials, never a vault password."""

import hashlib
import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from html import escape
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

from fastapi import HTTPException, Request
from fastapi.responses import HTMLResponse, Response
from starlette.concurrency import run_in_threadpool

HEADERS = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
}
CHINA = timezone(timedelta(hours=8))


def digest(text):
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def rotate_codes(relay, path):
    """Admin-only CLI. Create the output exclusively before replacing any active codes."""
    codes = [secrets.token_hex(16).upper() for _ in range(5)]
    with os.fdopen(
        os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w"
    ) as f:
        for code in codes:
            f.write("-".join(code[i : i + 4] for i in range(0, 32, 4)) + "\n")
        f.flush()
        os.fsync(f.fileno())
    with relay.transaction() as db:
        db.execute("DELETE FROM recovery_sessions")
        db.execute("DELETE FROM recovery_codes")
        db.executemany(
            "INSERT INTO recovery_codes VALUES(?)", [(digest(code),) for code in codes]
        )


def redeem(relay, code):
    code = code.strip().replace("-", "").replace(" ", "").upper()
    if not re.fullmatch("[A-F0-9]{32}", code):
        raise HTTPException(403)
    with relay.transaction() as db:
        # BEGIN IMMEDIATE serializes claims. A missing backup rolls back the deletion.
        if not db.execute(
            "DELETE FROM recovery_codes WHERE digest=?", (digest(code),)
        ).rowcount:
            raise HTTPException(403)
        rows = db.execute(
            "SELECT id,created,length(body) FROM copies WHERE target='personal' ORDER BY id DESC LIMIT 8"
        ).fetchall()
        if not rows:
            raise HTTPException(404)
        ticket = secrets.token_urlsafe(32)
        now = relay.now()
        db.execute("DELETE FROM recovery_sessions WHERE expires<=?", (now,))
        db.execute(
            "INSERT INTO recovery_sessions VALUES(?,?,?)",
            (digest(ticket), now + 300, json.dumps([r[0] for r in rows])),
        )
    return ticket, rows


def fetch(relay, ticket, version):
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", ticket):
        raise HTTPException(403)
    with relay.transaction() as db:
        row = db.execute(
            "SELECT versions FROM recovery_sessions WHERE digest=? AND expires>?",
            (digest(ticket), relay.now()),
        ).fetchone()
        if not row:
            raise HTTPException(403)
        if version not in json.loads(row[0]):
            raise HTTPException(404)
        copy = db.execute(
            "SELECT body,hash FROM copies WHERE target='personal' AND id=?", (version,)
        ).fetchone()
        if not copy:
            raise HTTPException(404)
        body, expected = copy
        if (
            not body.startswith(b"ANX-LOCAL-1\npersonal\nPK\x03\x04")
            or hashlib.sha256(body).hexdigest() != expected
        ):
            raise HTTPException(409)
        db.execute("DELETE FROM recovery_sessions WHERE digest=?", (digest(ticket),))
    return body


def page(title, content, status=200):
    return HTMLResponse(
        f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="referrer" content="same-origin">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · 安心匣</title><link rel="stylesheet" href="restore.css"></head>
<body><main><header><b>匣</b>安心匣<span>换机恢复</span></header>
<section><h1>{title}</h1>{content}</section>
<footer>只在安心匣离线版中输入备份口令。<br>本页不会要求主密码、助记词或服务令牌。</footer>
</main></body></html>""",
        status_code=status,
        headers=HEADERS,
    )


def form(message="", status=200):
    warning = f'<p role="alert">{escape(message)}</p>' if message else ""
    return page(
        "取回加密备份",
        f"""
<p>输入单独保管的一次性恢复码，选择要带到新手机上的备份。</p>{warning}
<form method="post" action="restore" autocomplete="off">
<label for="code">一次性恢复码</label>
<input id="code" type="password" name="code" maxlength="64" required
 placeholder="粘贴一枚恢复码（共 8 组字符）" autocomplete="off" spellcheck="false">
<button>查看备份版本</button></form>
<small>显示列表后，此码即失效。请在 5 分钟内下载一个版本。没有备份时不会消耗恢复码。</small>""",
        status,
    )


def choices(ticket, rows):
    buttons = []
    for version, created, size in rows:
        stamp = datetime.fromtimestamp(created, CHINA).strftime("%Y-%m-%d %H:%M")
        buttons.append(f"""<button name="version" value="{version}">
<strong>{stamp}</strong><small>版本 {version} · {max(1, (size + 1023) // 1024):,} KB</small>
<span>下载</span></button>""")
    return page(
        "选择一个版本",
        f"""
<p>按上传时间排列（北京时间）。恢复码已使用，请在 5 分钟内下载一次。</p>
<form class="list" action="restore/file" method="post" autocomplete="off">
<input type="hidden" name="ticket" value="{ticket}">{''.join(buttons)}</form>
<small>打开新手机上的安心匣，在创建资料库前选择「从备份恢复或打开只读资料包」，再选择下载的 .axb 文件。已有资料库时仅可只读打开。</small>""",
    )


async def fields(request, origin):
    if request.url.query or "authorization" in request.headers:
        raise HTTPException(403)
    if (
        request.headers.get("origin", origin) != origin
        or request.headers.get("sec-fetch-site", "same-origin") != "same-origin"
    ):
        raise HTTPException(403)
    if (
        request.headers.get("content-type", "").split(";")[0].lower()
        != "application/x-www-form-urlencoded"
    ):
        raise HTTPException(415)
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 512:
            raise HTTPException(413)
        body.extend(chunk)
    try:
        pairs = parse_qsl(body.decode("ascii"), strict_parsing=True, max_num_fields=2)
        if len(pairs) != len(dict(pairs)):
            raise ValueError()
        return dict(pairs)
    except ValueError:
        raise HTTPException(400)


def install_recovery(app, relay):
    origin = "https://" + urlsplit(relay.cfg["base"]).netloc

    @app.get("/restore.css")
    def css():
        return Response(
            Path(__file__).with_name("restore.css").read_bytes(),
            media_type="text/css",
            headers=HEADERS,
        )

    @app.get("/restore")
    def start(request: Request):
        if request.url.query:
            raise HTTPException(400)
        return form()

    @app.post("/restore")
    async def select_version(request: Request):
        values = await fields(request, origin)
        if set(values) != {"code"}:
            raise HTTPException(400)
        try:
            return choices(*await run_in_threadpool(redeem, relay, values["code"]))
        except HTTPException as exc:
            if exc.status_code == 404:
                return form("还没有个人备份。请先在旧手机完成上传，此码仍可使用。", 404)
            return form("恢复码无效或已使用，请检查后重试。", exc.status_code)

    @app.post("/restore/file")
    async def restore_file(request: Request):
        values = await fields(request, origin)
        if set(values) != {"ticket", "version"} or not re.fullmatch(
            "[1-9][0-9]{0,18}", values["version"]
        ):
            raise HTTPException(400)
        version = int(values["version"])
        try:
            body = await run_in_threadpool(fetch, relay, values["ticket"], version)
        except HTTPException as exc:
            message = (
                "本次下载已失效，请使用另一枚恢复码。"
                if exc.status_code == 403
                else "此版本已移除或校验失败。请返回并选择其他版本。"
            )
            return page(
                "无法下载",
                f'<p>{message}</p><a href="../restore">重新开始</a>',
                exc.status_code,
            )
        return Response(
            body,
            media_type="application/octet-stream",
            headers={
                **HEADERS,
                "Content-Disposition": f'attachment; filename="anxin-personal-{version}.axb"',
            },
        )
