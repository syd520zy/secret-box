import unicodedata


def validate_new_password(value: str) -> str:
    if not 8 <= len(value) <= 128:
        raise ValueError('密码长度需为 8～128 位')
    if any(unicodedata.category(character)[0] in {'C', 'Z'} for character in value):
        raise ValueError('密码不能包含空白或不可见控制字符')
    if not (any('A' <= c <= 'Z' for c in value) and any('a' <= c <= 'z' for c in value) and any(unicodedata.category(c)[0] in {'P', 'S'} for c in value)):
        raise ValueError('密码需包含大写字母、小写字母和特殊字符')
    return value
