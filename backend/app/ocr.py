import re
import io
import os
from threading import Lock
from functools import lru_cache

from rapidocr import RapidOCR

OCR_LOCK = Lock()


class OCRBusy(Exception):
    pass


LABELS = {
    "姓名": "holder_name",
    "持有人": "holder_name",
    "签发机关": "issue_authority",
    "证件号码": "document_number",
    "身份证号码": "document_number",
    "公民身份号码": "document_number",
}


@lru_cache(maxsize=1)
def get_ocr_engine() -> RapidOCR:
    threads = max(1, int(os.getenv("SECRET_APP_OCR_THREADS", "1")))
    return RapidOCR(params={"EngineConfig.onnxruntime.intra_op_num_threads": threads, "EngineConfig.onnxruntime.inter_op_num_threads": 1})


def _clean(text: str) -> str:
    return re.sub(r"\s+", "", text).replace("：", ":")


def _value_after_label(lines: list[str], labels: tuple[str, ...]) -> str:
    for index, line in enumerate(lines):
        for label in labels:
            if label not in line:
                continue
            value = line.split(label, 1)[1].lstrip(":")
            if value:
                return value
            if index + 1 < len(lines):
                return lines[index + 1].lstrip(":")
    return ""


def parse_document_text(texts: list[str]) -> dict[str, str]:
    lines = [_clean(text) for text in texts if text and _clean(text)]
    joined = "\n".join(lines)
    fields: dict[str, str] = {}

    if "居民身份证" in joined or "公民身份号码" in joined:
        fields["document_type"] = "居民身份证"
    elif "护照" in joined or "PASSPORT" in joined.upper():
        fields["document_type"] = "护照"

    for label, field in LABELS.items():
        value = _value_after_label(lines, (label,))
        if value and field not in fields:
            fields[field] = value

    id_match = re.search(r"(?<!\d)([1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[0-9Xx])(?!\d)", joined)
    if id_match:
        fields["document_number"] = id_match.group(1).upper()
        fields.setdefault("document_type", "居民身份证")

    name = _value_after_label(lines, ("姓名", "持有人"))
    name = re.split(r"性别|民族|出生|住址|公民身份号码", name, maxsplit=1)[0]
    name_match = re.match(r"[\u4e00-\u9fff·]{2,20}", name)
    if name_match:
        fields["holder_name"] = name_match.group(0)

    authority = _value_after_label(lines, ("签发机关",))
    if authority:
        fields["issue_authority"] = authority

    validity = _value_after_label(lines, ("有效期限", "有效期至", "有效期"))
    dates = re.findall(r"(?:19|20)\d{2}[.年/-]\d{1,2}[.月/-]\d{1,2}日?", validity)
    normalize_date = lambda value: re.sub(r"[年./]", "-", value).replace("月", "-").replace("日", "")
    if dates:
        fields["issue_date"] = normalize_date(dates[0])
        if len(dates) > 1:
            fields["expiry_date"] = normalize_date(dates[1])
    if "长期" in validity:
        fields["expiry_date"] = "长期"

    return {key: value for key, value in fields.items() if value}


def recognize_document(content: bytes) -> dict:
    from PIL import Image
    with Image.open(io.BytesIO(content)) as image:
        if image.width * image.height > 12_000_000:
            raise ValueError("图片尺寸超过 1200 万像素，请先缩小")
    if not OCR_LOCK.acquire(blocking=False):
        raise OCRBusy("正在识别另一张证件，请稍后重试")
    try:
        result = get_ocr_engine()(content)
    finally:
        OCR_LOCK.release()
    texts = list(result.txts or ())
    scores = [float(score) for score in (result.scores or ())]
    confidence = round(sum(scores) / len(scores), 4) if scores else 0.0
    return {
        "texts": texts,
        "fields": parse_document_text(texts),
        "confidence": confidence,
    }
