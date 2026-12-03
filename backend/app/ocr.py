import io
import os
from threading import Lock
from functools import lru_cache

from rapidocr import RapidOCR

OCR_LOCK = Lock()


class OCRBusy(Exception):
    pass


@lru_cache(maxsize=1)
def get_ocr_engine() -> RapidOCR:
    threads = max(1, int(os.getenv("SECRET_APP_OCR_THREADS", "1")))
    return RapidOCR(params={"EngineConfig.onnxruntime.intra_op_num_threads": threads, "EngineConfig.onnxruntime.inter_op_num_threads": 1})


def parse_document_text(texts: list[str]) -> dict[str, str]:
    from .extraction import parse_fields
    return parse_fields("\n".join(texts), "document")[0]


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
