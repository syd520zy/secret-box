"""Single-owner encrypted drop box. Run behind TLS, without access logging."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import re
import smtplib
import sqlite3
import ssl
import time
import uuid
from contextlib import contextmanager
from email.message import EmailMessage
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response

if __package__:
    from .recovery import install_recovery, rotate_codes
else:
    from recovery import install_recovery, rotate_codes

DAY = 86400
MAX = 64 * 1024 * 1024
MAGIC = b"ANX-LOCAL-1\n"


def sha(data: bytes):
    return hashlib.sha256(data).hexdigest()


class Relay:
    def __init__(self, path, config, clock=time.time):
        self.path, self.cfg, self.now = path, config, clock
        self.replica = None
        if config.get("oss"):
            from oss_storage import DeliveryReplica

            self.replica = DeliveryReplica(**config["oss"])
        self.configured = config.get("contacts", {})
        if "manage" in config and (
            len(config["manage"]) < 32
            or config["manage"] in (config["checkin"], config["upload"])
        ):
            raise ValueError("Use a dedicated family management credential")
        if not config.get("owner") or not all(self.configured.values()):
            raise ValueError("Missing owner or contact")
        for key in self.configured:
            if str(uuid.UUID(key)) != key:
                raise ValueError("Invalid contact identifier")
        if (
            not config["base"].startswith("https://")
            or min(config["days"], config["grace"]) < 1
        ):
            raise ValueError("Require HTTPS and a positive timeout and grace")
        if (
            len({config["upload"], config["checkin"]}) != 2
            or min(len(config[k]) for k in ("upload", "checkin")) < 32
        ):
            raise ValueError("Use separate random credentials")
        with self.transaction() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS device(id INTEGER PRIMARY KEY,synced REAL);
                CREATE TABLE IF NOT EXISTS recovery_codes(digest TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS recovery_sessions(digest TEXT PRIMARY KEY,expires REAL,versions TEXT);
                CREATE TABLE IF NOT EXISTS family(target TEXT PRIMARY KEY,name TEXT NOT NULL,address TEXT);
                CREATE TABLE IF NOT EXISTS rules(id INTEGER PRIMARY KEY,days INTEGER,grace INTEGER);
                CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,last REAL,warned REAL);
                CREATE TABLE IF NOT EXISTS copies(
                    id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT, hash TEXT, created REAL, body BLOB,
                    UNIQUE(target,hash));
                CREATE TABLE IF NOT EXISTS tickets(
                    token TEXT PRIMARY KEY, copy INTEGER, target TEXT, expires REAL, address TEXT);
                CREATE TABLE IF NOT EXISTS sent(target TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS ping(day INTEGER PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS verified(target TEXT PRIMARY KEY, address TEXT);
                CREATE TABLE IF NOT EXISTS challenges(target TEXT PRIMARY KEY,address TEXT, code TEXT, expires REAL);
            """)
            db.execute("INSERT OR IGNORE INTO state VALUES(1,?,NULL)", (self.now(),))

    @contextmanager
    def transaction(self):
        db = sqlite3.connect(self.path, timeout=15)
        try:
            with db:
                db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    def recipients(self, db):
        entries = {k: ("", addr) for k, addr in self.configured.items()}
        for key, name, email in db.execute("SELECT target,name,address FROM family"):
            if email:
                entries[key] = (name, email)
            else:
                entries.pop(key, None)
        return entries

    def limits(self, db):
        return db.execute("SELECT days,grace FROM rules WHERE id=1").fetchone() or (
            self.cfg["days"],
            self.cfg["grace"],
        )

    def summary(self):
        with self.transaction() as db:
            last, warned = db.execute("SELECT last,warned FROM state").fetchone()
            verified = dict(db.execute("SELECT target,address FROM verified"))
            uploaded = dict(
                db.execute(
                    "SELECT target,MAX(created) FROM copies WHERE target!='personal' GROUP BY target"
                )
            )
            sent = {row[0] for row in db.execute("SELECT target FROM sent")}
            days, grace = self.limits(db)
            sync = db.execute("SELECT synced FROM device WHERE id=1").fetchone()
            return {
                "device": sync[0] if sync else None,
                "last": last,
                "warned": warned,
                "days": days,
                "grace": grace,
                "owner": self.cfg["owner"],
                "ownerVerified": verified.get("owner") == self.cfg["owner"],
                "contacts": [
                    {
                        "id": k,
                        "name": name,
                        "email": addr,
                        "verified": verified.get(k) == addr,
                        "uploaded": uploaded.get(k),
                        "sent": k in sent,
                    }
                    for k, (name, addr) in self.recipients(db).items()
                ],
            }

    def manage(self, data, send):
        action = data.get("action")
        key = data.get("id", "")
        if not isinstance(key, str):
            raise HTTPException(422)
        if action == "add":
            name, email = data.get("name", ""), data.get("email", "")
            if (
                not isinstance(name, str)
                or not 1 <= len(name.strip()) <= 80
                or not isinstance(email, str)
                or len(email) > 240
                or not re.fullmatch(
                    r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+[.][A-Za-z]{2,}", email
                )
            ):
                raise HTTPException(422)
            with self.transaction() as db:
                entries = self.recipients(db)
                if len(entries) >= 50 or email.lower() in {
                    v[1].lower() for v in entries.values()
                }:
                    raise HTTPException(409)
                db.execute(
                    "INSERT INTO family VALUES(?,?,?)",
                    (str(uuid.uuid4()), name.strip(), email),
                )
        elif action == "rules":
            days, grace = data.get("days"), data.get("grace")
            if any(type(n) is not int or not 1 <= n <= 365 for n in (days, grace)):
                raise HTTPException(422)
            with self.transaction() as db:
                if db.execute("SELECT warned FROM state").fetchone()[0] is not None:
                    raise HTTPException(
                        409, "Check in before changing a pending delivery"
                    )
                db.execute("INSERT OR REPLACE INTO rules VALUES(1,?,?)", (days, grace))
        elif action == "challenge":
            self.challenge(key, send)
        elif action == "verify" and isinstance(data.get("code"), str):
            self.verify(key, data["code"], reset=False)
        elif action == "remove":
            self.revoke(key, remove=True)
        else:
            raise HTTPException(422)
        return self.summary()

    def authorize(self, action, token):
        if action not in self.cfg:
            raise HTTPException(403)
        if not secrets.compare_digest(
            token.encode(), ("Bearer " + self.cfg[action]).encode()
        ):
            raise HTTPException(401)

    def address(self, key, db):
        return (
            self.cfg["owner"]
            if key == "owner"
            else self.recipients(db).get(key, ("", None))[1]
        )

    def challenge(self, key, send):
        code = secrets.token_urlsafe(20)
        with self.transaction() as db:
            address = self.address(key, db)
            if not address:
                raise ValueError("Unknown recipient")
            previous = db.execute(
                "SELECT expires FROM challenges WHERE target=?", (key,)
            ).fetchone()
            if previous and previous[0] > self.now() + 1740:
                raise HTTPException(429)
            db.execute(
                "INSERT OR REPLACE INTO challenges VALUES(?,?,?,?)",
                (key, address, sha(code.encode()), self.now() + 1800),
            )
            send(
                address,
                "安心匣邮箱验证",
                "请线下向资料持有人核对验证码。有效期 30 分钟。\n" + code,
            )

    def verify(self, key, code, reset=True):
        with self.transaction() as db:
            addr = self.address(key, db)
            row = db.execute(
                "SELECT code FROM challenges WHERE target=? AND address=? AND expires>?",
                (key, addr, self.now()),
            ).fetchone()
            if not row or not secrets.compare_digest(row[0], sha(code.encode())):
                raise ValueError("Invalid or expired code")
            db.execute("DELETE FROM challenges WHERE target=?", (key,))
            db.execute("INSERT OR REPLACE INTO verified VALUES(?,?)", (key, addr))
            if not reset:
                return
            db.execute("UPDATE state SET last=?, warned=NULL", (self.now(),))
            db.execute("DELETE FROM tickets")
            db.execute("DELETE FROM sent")
            db.execute("DELETE FROM ping")

    def upload(self, body, expected, selected=None):
        if len(body) > MAX or sha(body) != expected or not body.startswith(MAGIC):
            raise HTTPException(400, "Invalid encrypted package")
        route, _, data = body[len(MAGIC) :].partition(b"\n")
        if not data.startswith(b"PK\x03\x04"):
            raise HTTPException(400)
        with self.transaction() as db:
            if selected is not None:
                if route != b"selection" or selected not in self.recipients(db):
                    raise HTTPException(403)
                target = selected
                if not db.execute(
                    "SELECT 1 FROM verified WHERE target='owner' AND address=?",
                    (self.cfg["owner"],),
                ).fetchone():
                    raise HTTPException(409)
            elif route == b"personal":
                target = "personal"
            elif "manage" not in self.cfg:
                target = next(
                    (
                        key
                        for key in self.recipients(db)
                        if route == ("delivery/" + key).encode()
                    ),
                    None,
                )
                if not target:
                    raise HTTPException(403)
            else:
                raise HTTPException(403)
            if (
                target != "personal"
                and db.execute("SELECT warned FROM state").fetchone()[0] is not None
            ):
                raise HTTPException(409, "Check in before replacing a pending delivery")
            if (
                target != "personal"
                and not db.execute(
                    "SELECT 1 FROM verified WHERE target=? AND address=?",
                    (target, self.address(target, db)),
                ).fetchone()
            ):
                raise HTTPException(403)
            now = self.now()
            old = db.execute(
                "SELECT id FROM copies WHERE target=? AND hash=?", (target, expected)
            ).fetchone()
            if not old:
                latest = db.execute(
                    "SELECT MAX(created) FROM copies WHERE target=?", (target,)
                ).fetchone()[0]
                if latest is not None and latest + 60 > now:
                    raise HTTPException(429)
                db.execute(
                    "INSERT INTO copies(target,hash,created,body) VALUES(?,?,?,?)",
                    (target, expected, now, body),
                )
            check = db.execute(
                "SELECT body FROM copies WHERE target=? AND hash=?", (target, expected)
            ).fetchone()[0]
            if sha(check) != expected:
                raise HTTPException(500)
            if target == "personal":
                db.execute("INSERT OR REPLACE INTO device VALUES(1,?)", (now,))
                db.execute(
                    """DELETE FROM copies WHERE target='personal' AND id NOT IN
                            (SELECT id FROM copies WHERE target='personal' ORDER BY id DESC LIMIT 8)"""
                )
            else:
                if self.replica:
                    self.replica.put(target, body)
                db.execute(
                    "DELETE FROM copies WHERE target=? AND hash<>?", (target, expected)
                )
        return expected

    def checkin(self):
        with self.transaction() as db:
            db.execute("UPDATE state SET last=?,warned=NULL", (self.now(),))
            db.execute("DELETE FROM tickets")
            db.execute("DELETE FROM sent")
            db.execute("DELETE FROM ping")

    def revoke(self, target, remove=False):
        with self.transaction() as db:
            if target not in self.recipients(db):
                raise ValueError("Not a delivery")
            if remove:
                db.execute(
                    "INSERT OR REPLACE INTO family VALUES(?, '', NULL)", (target,)
                )
            for table in ("tickets", "sent", "verified", "challenges", "copies"):
                db.execute("DELETE FROM " + table + " WHERE target=?", (target,))

        if self.replica:
            self.replica.remove(target)

    def tick(self, send):
        now = self.now()
        with self.transaction() as db:
            days, grace = self.limits(db)
            contacts = self.recipients(db)
            last, warned = db.execute("SELECT last,warned FROM state").fetchone()
            verified = dict(db.execute("SELECT target,address FROM verified"))
            if verified.get("owner") != self.cfg["owner"]:
                return
            if now - last < days * DAY:
                elapsed = int((now - last) // DAY)
                milestones = [
                    n for n in self.cfg.get("remind_days", []) if 0 < n <= elapsed
                ]
                if milestones:
                    day = max(milestones)
                    if not db.execute(
                        "SELECT 1 FROM ping WHERE day=?", (day,)
                    ).fetchone():
                        send(
                            self.cfg["owner"],
                            "安心匣签到提醒",
                            "请在备份助手进行本人签到，并检查最新备份。",
                        )
                        db.execute("INSERT INTO ping VALUES(?)", (day,))
                return
            if warned is None:
                send(
                    self.cfg["owner"],
                    "安心匣待本人确认",
                    "已进入等待期。请在备份助手完成本人签到，取消交付。",
                )
                db.execute("UPDATE state SET warned=?", (now,))
                return
            if now - warned < grace * DAY:
                return
        for target, (_, address) in contacts.items():
            with self.transaction() as db:
                current = db.execute("SELECT warned FROM state").fetchone()[0]
                if (
                    current != warned
                    or self.address(target, db) != address
                    or verified.get(target) != address
                ):
                    continue
                if db.execute(
                    "SELECT 1 FROM sent WHERE target=?", (target,)
                ).fetchone():
                    continue
                row = db.execute(
                    "SELECT id,hash,body FROM copies WHERE target=? ORDER BY id DESC LIMIT 1",
                    (target,),
                ).fetchone()
                if not row or sha(row[2]) != row[1]:
                    continue
                token = secrets.token_urlsafe(32)
                db.execute(
                    "INSERT INTO tickets VALUES(?,?,?,?,?)",
                    (sha(token.encode()), row[0], target, now + 7 * DAY, address),
                )
                url = self.cfg["base"].rstrip("/") + "/download/" + token
                send(
                    address,
                    "安心匣资料领取",
                    "请在 7 天内下载加密包。\n"
                    + url
                    + "\n使用预先核验的安心匣离线版，选择「从备份恢复或打开只读资料包」，"
                    "输入线下保管的独立口令。请勿向任何网页提交口令。\n"
                    + self.cfg.get("reader", ""),
                )
                db.execute("INSERT INTO sent VALUES(?)", (target,))

    def rotate_recovery(self, path):
        rotate_codes(self, path)

    def download(self, token):
        with self.transaction() as db:
            row = db.execute(
                """SELECT t.target,t.address,c.body,c.hash FROM tickets t JOIN copies c
                                ON c.id=t.copy AND c.target=t.target WHERE t.token=? AND t.expires>?""",
                (sha(token.encode()), self.now()),
            ).fetchone()
            if not row or self.address(row[0], db) != row[1] or sha(row[2]) != row[3]:
                raise HTTPException(404)
            if self.replica:
                try:
                    remote = self.replica.read(row[0], len(row[2]))
                    if sha(remote) == row[3]:
                        return remote
                except Exception:
                    # The independently verified local copy remains available during an OSS outage.
                    pass
            return row[2]


def application(relay, send=None):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    install_recovery(app, relay)

    @app.get("/family")
    def family(request: Request):
        relay.authorize("manage", request.headers.get("Authorization", ""))
        return Response(
            json.dumps(relay.summary()),
            media_type="application/json",
            headers={"Cache-Control": "no-store"},
        )

    @app.post("/family")
    def manage(request: Request, data: dict):
        relay.authorize("manage", request.headers.get("Authorization", ""))
        try:
            state = relay.manage(data, send or mail)
        except ValueError:
            raise HTTPException(422, "Invalid recipient or verification code")
        except (OSError, KeyError, smtplib.SMTPException):
            raise HTTPException(503, "Delivery service unavailable")
        return Response(
            json.dumps(state),
            media_type="application/json",
            headers={"Cache-Control": "no-store"},
        )

    @app.put("/package")
    @app.put("/family/package/{target}")
    async def package(request: Request):
        target = request.path_params.get("target")
        relay.authorize(
            "manage" if target else "upload", request.headers.get("Authorization", "")
        )
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > MAX:
                raise HTTPException(413)
            data.extend(chunk)
        from starlette.concurrency import run_in_threadpool

        result = await run_in_threadpool(
            relay.upload, bytes(data), request.headers.get("X-SHA256", ""), target
        )
        return Response(content=result, media_type="text/plain")

    @app.post("/checkin")
    def checkin(request: Request):
        relay.authorize("checkin", request.headers.get("Authorization", ""))
        relay.checkin()
        return Response(content="confirmed")

    @app.get("/download/{token}")
    def download(token: str):
        return Response(
            content=relay.download(token),
            media_type="application/octet-stream",
            headers={
                "Cache-Control": "no-store",
                "Content-Disposition": "attachment; filename=delivery.axb",
            },
        )

    return app


def mail(to, subject, body):
    msg = EmailMessage()
    msg["From"] = os.environ["AX_FROM"]
    msg["To"], msg["Subject"] = to, subject
    msg.set_content(body)
    with smtplib.SMTP_SSL(
        os.environ["AX_SMTP"], 465, timeout=15, context=ssl.create_default_context()
    ) as smtp:
        smtp.login(os.environ["AX_USER"], os.environ["AX_PASSWORD"])
        smtp.send_message(msg)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("config", type=Path)
    parser.add_argument(
        "action",
        choices=[
            "serve",
            "tick",
            "challenge",
            "verify",
            "revoke",
            "export",
            "checkin",
            "rotate-recovery",
        ],
    )
    parser.add_argument("target", nargs="?")
    args = parser.parse_args()
    service = Relay(
        args.config.with_suffix(".sqlite"),
        json.loads(args.config.read_text(encoding="utf-8")),
    )
    if args.action == "serve":
        import uvicorn

        uvicorn.run(
            application(service), host="127.0.0.1", port=18941, access_log=False
        )
    elif args.action == "rotate-recovery":
        if not args.target:
            parser.error("Specify a new private output file for the recovery codes")
        service.rotate_recovery(Path(args.target))
    elif args.action == "export":
        with service.transaction() as db:
            for i, body, h in db.execute(
                "SELECT id,body,hash FROM copies WHERE target='personal'"
            ):
                if sha(body) != h:
                    raise ValueError("Damaged copy")
                with (Path(args.target) / f"personal-{i}.axb").open("xb") as out:
                    out.write(body)
    elif args.action == "tick":
        service.tick(mail)
    elif args.action == "challenge":
        service.challenge(args.target, mail)
    elif args.action == "verify":
        from getpass import getpass

        service.verify(args.target, getpass("Verification code: "))
    elif args.action == "checkin":
        service.checkin()
    else:
        service.revoke(args.target)
