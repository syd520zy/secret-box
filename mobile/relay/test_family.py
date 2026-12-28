import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from fastapi.testclient import TestClient
from service import Relay, DAY, application, sha, MAGIC


class FamilyTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.cfg = dict(
            owner="owner@example.invalid",
            base="https://test.invalid",
            days=30,
            grace=14,
            checkin="c" * 40,
            manage="m" * 40,
            upload="u" * 40,
        )
        self.clock = 100
        self.r = Relay(Path(folder.name) / "test.sqlite", self.cfg, lambda: self.clock)
        self.sent = []
        self.sender = lambda addr, subject, body: self.sent.append((addr, body))
        self.client = TestClient(application(self.r, self.sender))
        self.auth = {"Authorization": "Bearer " + self.cfg["manage"]}
        self.personal = MAGIC + b"personal\nPK\x03\x04fake"
        self.selected = MAGIC + b"selection\nPK\x03\x04fake"

    def post(self, action, **kw):
        result = self.client.post(
            "/family", headers=self.auth, json=dict(action=action, **kw)
        )
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def put(self, body, target=None, auth=None):
        return self.client.put(
            "/package" if target is None else "/family/package/" + target,
            headers={**(auth or self.auth), "X-SHA256": sha(body)},
            content=body,
        ).status_code

    def verify(self, key):
        self.post("challenge", id=key)
        self.post("verify", id=key, code=self.sent.pop()[1].splitlines()[-1])

    def test_no_permission_crossover(self):
        for credential in ("upload", "checkin"):
            auth = {"Authorization": "Bearer " + self.cfg[credential]}
            self.assertEqual(self.client.get("/family", headers=auth).status_code, 401)
            self.assertEqual(self.put(self.selected, "personal", auth), 401)
        self.assertEqual(
            self.put(
                self.selected, auth={"Authorization": "Bearer " + self.cfg["upload"]}
            ),
            403,
        )
        self.assertEqual(self.put(self.personal, "personal"), 403)
        self.assertEqual(self.put(self.personal), 401)

    def test_contact_rules_upload_and_revocation(self):
        key = self.post("add", email="family@example.invalid", name="Family")[
            "contacts"
        ][0]["id"]
        self.assertNotEqual(self.put(self.selected, key), 200)
        self.verify("owner")
        self.assertEqual(self.put(self.selected, key), 403)
        self.verify(key)
        self.post("rules", days=9, grace=3)
        self.assertEqual(self.put(self.personal, key), 403)
        self.assertEqual(self.put(self.selected, key), 200)
        self.clock += 8 * DAY
        reloaded = Relay(self.r.path, self.cfg, lambda: self.clock)
        self.assertTrue(reloaded.summary()["contacts"][0]["verified"])
        self.assertEqual(
            self.put(
                self.personal, auth={"Authorization": "Bearer " + self.cfg["upload"]}
            ),
            200,
        )
        self.assertEqual(reloaded.summary()["device"], self.clock)
        self.assertEqual(reloaded.summary()["last"], 100)
        self.clock += DAY
        reloaded.tick(self.sender)
        self.assertEqual(self.sent[-1][0], self.cfg["owner"])
        self.assertEqual(self.put(self.selected, key), 409)
        self.assertEqual(
            self.client.post(
                "/family", headers=self.auth, json=dict(action="rules", days=5, grace=2)
            ).status_code,
            409,
        )
        self.clock += 3 * DAY
        reloaded.tick(self.sender)
        link = self.sent[-1][1].splitlines()[1]
        self.assertEqual(self.client.get(link).content, self.selected)
        self.assertEqual(self.post("remove", id=key)["contacts"], [])
        self.assertEqual(self.client.get(link).status_code, 404)
        self.assertEqual(self.put(self.selected, key), 403)

    def test_invalid_rules_and_address(self):
        for action in [
            dict(action="rules", days=0, grace=5),
            dict(action="rules", days=3, grace=False),
            dict(action="add", email="bad", name="x"),
            dict(action="remove", id="owner"),
        ]:
            self.assertEqual(
                self.client.post("/family", headers=self.auth, json=action).status_code,
                422,
            )

    def test_optional_management(self):
        del self.cfg["manage"]
        self.assertEqual(self.client.get("/family", headers=self.auth).status_code, 403)
