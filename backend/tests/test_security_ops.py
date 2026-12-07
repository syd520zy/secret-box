import importlib.util
import io
import json
import sqlite3
import tarfile
from pathlib import Path
from types import SimpleNamespace


def test_restore_drains_authenticated_stream_and_revokes_sessions(tmp_path, monkeypatch, capsys):
    path = Path(__file__).resolve().parents[2] / 'scripts' / 'security_ops.py'
    spec = importlib.util.spec_from_file_location('security_ops', path)
    ops = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ops)
    database = tmp_path / 'source.db'
    with sqlite3.connect(database) as connection:
        for table in ('app_sessions', 'mfa_challenges', 'app_users', 'vault_items'):
            connection.execute(f'CREATE TABLE {table}(id INTEGER)')
            connection.execute(f'INSERT INTO {table} VALUES(1)')
    data = database.read_bytes()
    manifest = json.dumps({'format': 'anxinxia-server-snapshot', 'version': 1, 'files': [
        {'name': 'secret_app.db', 'size': len(data), 'sha256': ops.sha256(database)}
    ]}).encode()
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode='w') as output:
        for name, content in [('secret_app.db', data), ('snapshot-manifest.json', manifest)]:
            item = tarfile.TarInfo(name)
            item.size = len(content)
            output.addfile(item, io.BytesIO(content))
    # age must finish writing and authenticate even beyond tar's end marker.
    content = archive.getvalue() + bytes(128 * 1024)

    class Stream(io.BytesIO):
        consumed = 0

        def close(self):
            self.consumed = self.tell()
            super().close()

    class Process:
        stdout = Stream(content)

        def wait(self):
            return 0 if self.stdout.consumed == len(content) else 1

        def poll(self):
            return self.wait()

    monkeypatch.setattr(ops.subprocess, 'Popen', lambda *args, **kwargs: Process())
    destination = tmp_path / 'restored'
    ops.restore(SimpleNamespace(output=destination, age='age', identity=tmp_path / 'key', snapshot=tmp_path / 'snapshot'))
    result = json.loads(capsys.readouterr().out)
    assert result['ok'] and result['users'] == result['items'] == 1
    with sqlite3.connect(destination / 'secret_app.db') as connection:
        assert connection.execute('SELECT count(*) FROM app_sessions').fetchone()[0] == 0
        assert connection.execute('SELECT count(*) FROM mfa_challenges').fetchone()[0] == 0
