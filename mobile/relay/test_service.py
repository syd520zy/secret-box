"""Offline timeline and ASGI tests. No SMTP or external service."""

import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient
from service import DAY, MAGIC, Relay, application, sha


class TestRelay(unittest.TestCase):
    def setUp(self):
        self.clock = 1.0
        self.root = TemporaryDirectory()
        self.addCleanup(self.root.cleanup)
        self.key = str(uuid4())
        self.mail = []
        self.cfg = {
            "days": 30,
            "grace": 14,
            "owner": "owner@example.invalid",
            "base": "https://example.invalid",
            "contacts": {self.key: "test@example.invalid"},
            "upload": "u" * 40,
            "checkin": "c" * 40,
        }
        self.r = Relay(Path(self.root.name) / "store.db", self.cfg, lambda: self.clock)
        self.client = TestClient(application(self.r))
        self.body = MAGIC + b"delivery/" + self.key.encode() + b"\nPK\x03\x04mock"
        for key in ["owner", self.key]:
            self.r.challenge(key, self.send)
            code = self.mail.pop()[2].splitlines()[-1]
            self.r.verify(key, code)
            with self.assertRaises(ValueError):
                self.r.verify(key, code)

    def send(self, *args):
        self.mail.append(args)

    def put(self, b):
        return self.client.put(
            "/package",
            headers={
                "Authorization": "Bearer " + self.cfg["upload"],
                "X-SHA256": sha(b),
            },
            content=b,
        )

    def advance(self, n):
        self.clock += n * DAY
        self.r.tick(self.send)

    def test_full_timeline_and_cancel(self):
        self.advance(29)
        self.assertEqual(self.put(self.body).text, sha(self.body))
        self.assertEqual(len(self.mail), 0)
        self.assertEqual(
            self.client.post(
                "/checkin", headers={"Authorization": "Bearer " + self.cfg["upload"]}
            ).status_code,
            401,
        )
        self.advance(1)
        self.assertEqual(self.mail[0][0], self.cfg["owner"])
        self.assertEqual(self.put(self.body).status_code, 409)
        self.advance(13)
        self.assertEqual(len(self.mail), 1)
        self.advance(1)
        self.advance(1)
        self.assertEqual(len(self.mail), 2)
        to, _, body = self.mail[-1]
        self.assertEqual(to, self.cfg["contacts"][self.key])
        url = body.splitlines()[1]
        self.assertEqual(self.client.get(url).content, self.body)
        self.assertEqual(
            self.client.post(
                "/checkin", headers={"Authorization": "Bearer " + self.cfg["checkin"]}
            ).status_code,
            200,
        )
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_personal_versions_never_delivered(self):
        for i in range(10):
            b = MAGIC + b"personal\nPK\x03\x04" + bytes([i])
            self.assertEqual(self.put(b).text, sha(b))
            self.assertEqual(self.put(b).text, sha(b))
            self.clock += 65
        with self.r.transaction() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM copies").fetchone()[0], 8)
        self.advance(31)
        self.advance(15)
        self.assertEqual(len(self.mail), 1)

    def test_spoof_failure_expiry_and_revoke(self):
        self.assertEqual(self.put(b"plain").status_code, 400)
        self.assertEqual(
            self.put(
                self.body.replace(self.key.encode(), str(uuid4()).encode())
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.put("/package", content=self.body).status_code, 401
        )
        self.assertEqual(self.put(self.body).status_code, 200)
        self.clock += DAY * 60
        with self.assertRaises(OSError):
            self.r.tick(lambda *_: (_ for _ in ()).throw(OSError()))
        self.advance(1)
        self.assertEqual(self.mail[-1][0], self.cfg["owner"])
        self.advance(14)
        url = self.mail[-1][2].splitlines()[1]
        self.advance(8)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.r.revoke(self.key)
        self.r.checkin()
        self.assertEqual(self.put(self.body).status_code, 403)

    def test_owner_stops_during_grace(self):
        self.put(self.body)
        self.advance(30)
        self.r.checkin()
        self.advance(15)
        self.assertEqual(len(self.mail), 1)
        with self.assertRaises(HTTPException):
            self.r.upload(self.body, "not-a-hash")

    def test_optional_prealerts_once_each_cycle(self):
        self.cfg["remind_days"] = [7, 14, 21]
        self.advance(7)
        self.advance(1)
        self.assertEqual(len(self.mail), 1)
        self.advance(6)
        self.assertEqual(len(self.mail), 2)
        self.r.checkin()
        self.advance(7)
        self.assertEqual(len(self.mail), 3)
        self.assertTrue(all(x[0] == self.cfg["owner"] for x in self.mail))
