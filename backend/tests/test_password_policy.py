import string
import anyio
from httpx import ASGITransport, AsyncClient

import pytest
from pydantic import ValidationError

from app.password_policy import validate_new_password


def test_password_policy_allows_every_punctuation_and_requires_all_groups():
    for value in ['Admin#2026', 'Abcdefg!', 'Aa!中😀123', *('Abcdefg' + c for c in string.punctuation)]:
        assert validate_new_password(value) == value
    for value in ['Aa!1234', 'abcdefg!', 'ABCDEFG!', 'Abcdefgh', 'Abcdefg1', 'Ab中中文123', 'Aa!1234 ', 'Aa!1234\n', 'Aa!1234\u200b', 'Aa!1234\x00', 'Aa!1234\u00a0', 'Aa!' + 'a' * 126]:
        with pytest.raises(ValueError):
            validate_new_password(value)


def test_legacy_account_creation_and_password_change_enforce_policy():
    from app.full_app import SetupPayload, JoinPayload, ChangePasswordPayload
    for model in (SetupPayload, JoinPayload):
        for password in ('weak-long-password', 'WEAK-LONG-PASSWORD', 'Abcdefgh1234', 'Aa!1234'):
            with pytest.raises(ValidationError):
                model(username='test-user', display_name='测试', password=password, code='test-invite')
        assert model(username='test-user', display_name='测试', password='Admin#2026', code='test-invite').password == 'Admin#2026'
    with pytest.raises(ValidationError):
        ChangePasswordPayload(current_password='old', new_password='weak-long-password')
    assert ChangePasswordPayload(current_password='old', new_password='Abcdefg!').new_password == 'Abcdefg!'


def test_quotes_backslashes_and_unicode_survive_json_storage_and_login(tmp_path,monkeypatch):
    import importlib,app.database,app.full_app
    monkeypatch.setenv('SECRET_APP_DATA_DIR',str(tmp_path))
    importlib.reload(app.database);importlib.reload(app.full_app)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app.full_app.app),base_url='https://test') as client:
            password='Ab中😀'+string.punctuation
            result=await client.post('/api/auth/setup',json={'username':'quote-test','display_name':'测试','password':password})
            assert result.status_code==201,result.text
            assert (await client.post('/api/auth/login',json={'username':'quote-test','password':password})).status_code==200
            assert (await client.post('/api/auth/login',json={'username':'quote-test','password':password+'wrong'})).status_code==401
    anyio.run(scenario)
