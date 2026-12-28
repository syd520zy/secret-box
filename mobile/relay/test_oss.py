"""Use real SDK request objects and an isolated memory adapter."""

import io
import unittest
import uuid
from types import SimpleNamespace
from oss_storage import DeliveryReplica


class StorageTests(unittest.TestCase):
    def test_replica(self):
        class Memory:
            data = {}

            def put_object(self, req):
                self.data[req.key] = req.body

            def get_object(self, req):
                return SimpleNamespace(body=io.BytesIO(self.data[req.key]))

            def delete_object(self, req):
                del self.data[req.key]

        client = Memory()
        storage = DeliveryReplica("cn-hangzhou", "fixture", client)
        key = str(uuid.uuid4())
        storage.put(key, b"fixture")
        self.assertEqual(storage.read(key, 7), b"fixture")
        with self.assertRaises(ValueError):
            storage.put("personal", b"forbidden")
        storage.remove(key)
        self.assertFalse(client.data)
