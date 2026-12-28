"""One code selects a snapshot, then one short-lived ticket downloads it."""

from concurrent.futures import ThreadPoolExecutor
import re
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from service import MAGIC, Relay, application, sha


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        self.now = 1900000000
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.cfg = dict(
            owner="owner@example.invalid",
            base="https://local.invalid/backup",
            upload="u" * 43,
            checkin="c" * 43,
            manage="m" * 43,
            days=30,
            grace=14,
        )
        self.r = Relay(self.root / "store.sqlite", self.cfg, lambda: self.now)
        self.client = TestClient(application(self.r))
        self.addCleanup(self.client.close)
        self.codes = self.issue("codes")
        self.body = MAGIC + b"personal\nPK\x03\x04fixture"

    def issue(self, filename):
        path = self.root / filename
        self.r.rotate_recovery(path)
        codes = path.read_text().splitlines()
        self.assertEqual(len(set(codes)), 5)
        return codes

    def upload(self, suffix=b""):
        self.now += 61
        data = self.body + suffix
        self.r.upload(data, sha(data))
        return data

    def redeem(self, code):
        return self.client.post("/restore", data={"code": code})

    def ticket(self, code):
        page = self.redeem(code)
        self.assertEqual(page.status_code, 200)
        self.assertNotIn(code, page.text)
        self.assertIn("no-store", page.headers["cache-control"])
        return re.search(r'name="ticket" value="([^"]+)"', page.text)[1]

    def download(self, ticket, version=1):
        return self.client.post(
            "/restore/file", data={"ticket": ticket, "version": version}
        )

    def test_no_backup_then_choose_older_only_once(self):
        code = self.codes[0]
        self.assertEqual(self.redeem(code).status_code, 404)
        self.upload()
        self.upload(b"newer")
        before = self.r.summary()
        ticket = self.ticket(code.lower().replace("-", " "))
        self.assertEqual(self.redeem(code).status_code, 403)
        response = self.download(ticket)
        self.assertEqual(response.content, self.body)
        self.assertIn(".axb", response.headers["content-disposition"])
        self.assertIn("no-store", response.headers["cache-control"])
        self.assertEqual(self.download(ticket, 2).status_code, 403)
        self.assertEqual(before, self.r.summary())
        on_disk = self.r.path.read_bytes()
        self.assertNotIn(code.replace("-", "").encode(), on_disk)
        self.assertNotIn(ticket.encode(), on_disk)

    def test_browser_form_preserves_origin_behind_no_referrer_proxy(self):
        self.upload()
        home = self.client.get("/restore")
        self.assertIn('<meta name="referrer" content="same-origin">', home.text)
        self.assertEqual(self.client.get("/restore.css").status_code, 200)
        headers = {"Origin": "https://local.invalid", "Sec-Fetch-Site": "same-origin"}
        page = self.client.post(
            "/restore", data={"code": self.codes[0]}, headers=headers
        )
        self.assertEqual(page.status_code, 200)
        self.assertIn('<meta name="referrer" content="same-origin">', page.text)
        ticket = re.search(r'name="ticket" value="([^"]+)"', page.text)[1]
        response = self.client.post(
            "/restore/file", data={"ticket": ticket, "version": 1}, headers=headers
        )
        self.assertEqual(response.content, self.body)

    def test_reject_service_roles_and_leaky_channels(self):
        self.upload()
        for role in ["upload", "manage", "checkin"]:
            token = self.cfg[role]
            self.assertEqual(self.redeem(token).status_code, 403)
            self.assertEqual(self.download(token).status_code, 403)
            for url in ["/restore", "/restore/file"]:
                response = self.client.post(
                    url,
                    data={"code": self.codes[0]},
                    headers={"Authorization": "Bearer " + token},
                )
                self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.get("/restore/file").status_code, 405)
        self.assertEqual(self.client.get("/restore?code=unused").status_code, 400)
        self.assertEqual(
            self.client.post(
                "/restore",
                data={"code": self.codes[0]},
                headers={"Origin": "https://other.invalid"},
            ).status_code,
            403,
        )
        self.assertEqual(self.redeem("x" * 1024).status_code, 413)
        self.assertEqual(self.download(self.ticket(self.codes[0])).content, self.body)

    def test_expiry_rotation_corruption_and_scope(self):
        self.upload()
        ticket = self.ticket(self.codes[0])
        self.upload(b"later")
        self.assertEqual(self.download(ticket, 2).status_code, 404)
        self.now += 300
        self.assertEqual(self.download(ticket).status_code, 403)
        ticket = self.ticket(self.codes[1])
        with self.assertRaises(FileExistsError):
            self.issue("codes")
        fresh = self.issue("new")
        self.assertEqual(self.download(ticket).status_code, 403)
        self.assertEqual(self.redeem(self.codes[2]).status_code, 403)
        ticket = self.ticket(fresh[0])
        with self.r.transaction() as db:
            db.execute("UPDATE copies SET target='other' WHERE id=1")
            db.execute("UPDATE copies SET body=? WHERE id=2", (b"damaged",))
        self.assertEqual(self.download(ticket).status_code, 404)
        self.assertEqual(self.download(ticket, 2).status_code, 409)

    def test_only_one_concurrent_request_wins(self):
        self.upload()
        with ThreadPoolExecutor(2) as pool:
            pages = list(pool.map(self.redeem, [self.codes[0]] * 2))
            self.assertEqual(sorted(p.status_code for p in pages), [200, 403])
            page = next(p for p in pages if p.status_code == 200)
            ticket = re.search(r'name="ticket" value="([^"]+)"', page.text)[1]
            files = list(pool.map(self.download, [ticket] * 2))
            self.assertEqual(sorted(p.status_code for p in files), [200, 403])
