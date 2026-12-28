"""Exercise the shipped renderer's encrypted formats and ASGI delivery. No network."""

import base64
import json
import re
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4

from fastapi.testclient import TestClient
from service import application, Relay, sha, DAY


def client(action, data):
    proc = subprocess.run(
        ["node", "offline/drill.cjs", action],
        cwd=Path(__file__).resolve().parents[2] / "frontend",
        input=data,
        capture_output=True,
        check=True,
        timeout=45,
    )
    return proc.stdout


def drill():
    contact = str(uuid4())
    packs = json.loads(client("export", contact.encode()))
    now = [1]
    outbox = []

    def mail(to, subject, text):
        outbox.append((to, text))

    cfg = dict(
        owner="owner@example.invalid",
        contacts={contact: "heir@example.invalid"},
        base="https://local.invalid",
        days=30,
        grace=14,
        upload="u" * 40,
        manage="m" * 40,
        checkin="c" * 40,
    )
    with TemporaryDirectory() as root:
        relay = Relay(Path(root) / "test.sqlite", cfg, lambda: now[0])
        with TestClient(application(relay)) as app:
            for target in ["owner", contact]:
                relay.challenge(target, mail)
                relay.verify(target, outbox.pop()[1].splitlines()[-1])
            for index, data in enumerate(packs):
                body = base64.b64decode(data)
                response = app.put(
                    "/package" if index == 0 else "/family/package/" + contact,
                    headers={
                        "Authorization": "Bearer "
                        + cfg["upload" if index == 0 else "manage"],
                        "X-SHA256": sha(body),
                    },
                    content=body,
                )
                assert response.status_code == 200 and response.text == sha(body)
            codes = Path(root) / "trial-codes"
            relay.rotate_recovery(codes)
            code = codes.read_text().splitlines()[0]
            page = app.post("/restore", data={"code": code})
            assert page.status_code == 200
            assert app.post("/restore", data={"code": code}).status_code == 403
            ticket = re.search(r'name="ticket" value="([^"]+)"', page.text)[1]
            selection = {"ticket": ticket, "version": 1}
            package = app.post("/restore/file", data=selection)
            assert package.content == base64.b64decode(packs[0])
            assert client("new-phone", package.content) == b"reopened"
            assert app.post("/restore/file", data=selection).status_code == 403
            print("PASS: one-time recovery and new offline vault unlock")
            now[0] += 30 * DAY
            relay.tick(mail)
            assert len(outbox) == 1 and outbox[0][0] == cfg["owner"]
            now[0] += 14 * DAY
            relay.tick(mail)
            assert len(outbox) == 2 and outbox[1][0] == cfg["contacts"][contact]
            url = outbox[1][1].splitlines()[1]
            package = app.get(url)
            assert package.status_code == 200
            assert client("read", package.content) == b"approved-only"
            relay.checkin()
            assert app.get(url).status_code == 404
    print(
        "PASS: personal + delivery upload, owner warning, grace, simulated mail, offline read, wallet excluded, link revoked"
    )


if __name__ == "__main__":
    drill()
