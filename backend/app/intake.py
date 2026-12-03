"""Authenticated local analysis of text, images, PDF and Word into review drafts."""
import base64
from contextlib import closing
import io
import posixpath
import zipfile
from pathlib import PurePosixPath
from threading import Lock
from xml.etree import ElementTree as ET

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from . import full_app as vault
from .extraction import extract_records

router = APIRouter(prefix='/api/intake')
ANALYSIS_LOCK = Lock()
MAX_TEXT = 100_000
MAX_PAGES = 25
MAX_EXPANDED = 24 * 1024 * 1024


def attachment(name, content, mime):
    return {'name':PurePosixPath(name).name, 'content_type':mime,'base64':base64.b64encode(content).decode()}


def image_text(content):
    return '\n'.join(vault.recognize_document(content)['texts'])


def analyze(content, name, mime, category, text):
    if not ANALYSIS_LOCK.acquire(blocking=False):
        raise HTTPException(429,'正在分析另一份资料，请稍后重试')
    try:
        drafts, warnings = [], []
        original = None
        if content:
            suffix = PurePosixPath(name).suffix.lower()
            if suffix == '.docx':
                with zipfile.ZipFile(io.BytesIO(content)) as archive:
                    infos = archive.infolist()
                    if len(infos)>300 or sum(f.file_size for f in infos)>MAX_EXPANDED or any(f.flag_bits&1 for f in infos):
                        raise ValueError('Word 文件内容过大或已加密')
                    document = archive.read('word/document.xml')
                    if b'<!DOCTYPE' in document or b'<!ENTITY' in document: raise ValueError('Word 文件包含不支持的 XML')
                    root = ET.fromstring(document)
                    ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main','a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
                    relationships = ET.fromstring(archive.read('word/_rels/document.xml.rels')) if 'word/_rels/document.xml.rels' in archive.namelist() else []
                    media = {r.get('Id'):posixpath.normpath('word/'+r.get('Target','')) for r in relationships if r.get('TargetMode')!='External'}
                    buffer = []
                    seen = set()
                    for paragraph in root.findall('.//w:p',ns):
                        value = ''.join(t.text or '' for t in paragraph.findall('.//w:t',ns)).strip()
                        if value: buffer.append(value)
                        for blip in paragraph.findall('.//a:blip',ns):
                            target = media.get(blip.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed'))
                            if not target or not target.startswith('word/media/') or target in seen: continue
                            seen.add(target)
                            raw = archive.read(target)
                            if len(raw)>vault.MAX_IMAGE_SIZE: raise ValueError('Word 中单张图片超过 10MB')
                            from PIL import Image
                            with Image.open(io.BytesIO(raw)) as im:
                                kind = Image.MIME.get(im.format)
                            if kind not in vault.IMAGE_TYPES: raise ValueError('Word 图片仅支持 JPG、PNG 和 WebP')
                            recognized = image_text(raw)
                            group = '\n'.join(buffer + [recognized]); buffer=[]
                            records = extract_records(group,category) or extract_records('图片资料，请补充字段',category if category!='auto' else 'note')
                            records[-1]['attachments'].append(attachment(target,raw,kind))
                            if len(records)>1: warnings.append('一个图文分组产生多条记录，请核对图片归属并合并相关资料')
                            drafts.extend(records)
                    if buffer: drafts.extend(extract_records('\n'.join(buffer),category))
                    if not drafts: raise ValueError('Word 中没有可提取的文字或图片')
                    warnings.append('Word 按图文顺序建议分组，请在保存前核对、合并或拆分。原 Word 文件未作为附件保存')
            elif suffix == '.pdf' or mime == 'application/pdf':
                import pypdfium2 as pdfium
                with pdfium.PdfDocument(content) as document:
                    if not 1 <= len(document) <= MAX_PAGES: raise ValueError('单份 PDF 支持 1～25 页，请先拆分')
                    pages=[]
                    for index in range(len(document)):
                        with closing(document[index]) as page:
                            width,height=page.get_size()
                            if max(width,height)>5000: raise ValueError('PDF 页面尺寸过大')
                            with closing(page.get_textpage()) as textpage:
                                value=textpage.get_text_bounded().strip()
                            if len(value)<30:
                                scale=min(1.7,2200/max(width,height))
                                with closing(page.render(scale=scale)) as bitmap:
                                    output=io.BytesIO()
                                    with bitmap.to_pil() as image:
                                        image.save(output,format='PNG')
                                    value=image_text(output.getvalue())
                            pages.append(f'【第 {index+1} 页】\n{value}')
                    text='\n'.join([text,*pages])
                original=attachment(name,content,'application/pdf')
            elif mime in vault.IMAGE_TYPES or suffix in {'.jpg','.jpeg','.png','.webp'}:
                from PIL import Image
                with Image.open(io.BytesIO(content)) as im: mime=Image.MIME.get(im.format,'')
                with Image.open(io.BytesIO(content)) as im:
                    if min(im.size)<600: warnings.append('图片分辨率较低，建议使用原始图片或清晰扫描件核对')
                if mime not in vault.IMAGE_TYPES: raise ValueError('不支持的图片格式')
                text='\n'.join([text,image_text(content)]).strip()
                original=attachment(name,content,mime)
            elif suffix in {'.txt','.csv','.tsv'}:
                text='\n'.join([text,content.decode('utf-8-sig')])
            else: raise ValueError('请选择图片、PDF、DOCX 或 UTF-8 文本文件')
        if len(text)>MAX_TEXT: raise ValueError('文字超过 10 万字，请分批处理')
        if text.strip(): drafts.extend(extract_records(text,category))
        if original:
            if len(drafts)!=1: warnings.append('原文件暂放在最后一条候选记录，请核对附件归属')
            if drafts: drafts[-1]['attachments'].append(original)
        if not drafts: raise ValueError('没有识别到可用文字，请更换清晰原件或手动输入')
        if len(drafts)>100 or sum(len(d['source']) for d in drafts)>MAX_TEXT: raise ValueError('候选资料过多，请分批处理')
        if sum(len(d['attachments']) for d in drafts)>30: raise ValueError('图片数量超过 30 张，请分批处理')
        for draft in drafts:
            draft['warnings'].append('本地规则提取，请逐项核对后保存')
        return {'records':drafts,'warnings':warnings}
    finally:
        ANALYSIS_LOCK.release()


@router.post('/analyze')
async def preview(file:UploadFile|None=File(default=None),text:str=Form(default='',max_length=MAX_TEXT),category:str=Form(default='auto'),user=Depends(vault.current_user)):
    if category!='auto' and category not in vault.CATEGORIES: raise HTTPException(422,'资料类型无效')
    content = await file.read(vault.MAX_IMAGE_SIZE+1) if file else b''
    if len(content)>vault.MAX_IMAGE_SIZE: raise HTTPException(413,'单份文件最多 10MB')
    try:
        return await run_in_threadpool(analyze,content,file.filename if file else '',file.content_type if file else '',category,text)
    except vault.OCRBusy as error: raise HTTPException(429,str(error)) from error
    except HTTPException: raise
    except (ValueError,KeyError,zipfile.BadZipFile,ET.ParseError,UnicodeError,OSError,RuntimeError) as error:
        raise HTTPException(422,str(error) or '无法读取文件，请检查文件内容') from error
