import io
from contextlib import closing
import zipfile
import anyio
from httpx import ASGITransport, AsyncClient
from test_full_api import create_app, login


def test_server_intake_is_closed_and_does_not_invoke_analysis(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    from app import intake
    monkeypatch.setattr(intake,'analyze',lambda *args: (_ for _ in ()).throw(AssertionError('server analysis invoked')))
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='https://test') as client:
            headers=await login(client)
            for auth in ({},headers):
                assert (await client.post('/api/intake/analyze',headers=auth,data={'text':'synthetic-private-text'})).status_code==410
                assert (await client.post('/api/ocr/document',headers=auth,files={'file':('synthetic.png',b'image','image/png')})).status_code==410
    anyio.run(scenario)


def test_docx_groups_inline_picture_and_retains_original_bytes(monkeypatch):
    from app import intake
    from PIL import Image
    output=io.BytesIO();Image.new('RGB',(64,64),'white').save(output,format='PNG');picture=output.getvalue()
    document=b'''<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Test note</w:t></w:r></w:p><w:p><w:r><a:blip r:embed="r1"/></w:r></w:p></w:body></w:document>'''
    container=io.BytesIO()
    with zipfile.ZipFile(container,'w') as archive:
        archive.writestr('word/document.xml',document)
        archive.writestr('word/_rels/document.xml.rels','<Relationships><Relationship Id="r1" Target="media/photo.png"/></Relationships>')
        archive.writestr('word/media/photo.png',picture)
    monkeypatch.setattr(intake,'image_text',lambda raw:'Synthetic text')
    result=intake.analyze(container.getvalue(),'notes.docx','','note','')
    assert len(result['records'])==1
    draft=result['records'][0]
    assert 'Test note' in draft['source'] and 'Synthetic text' in draft['source']
    import base64
    assert base64.b64decode(draft['attachments'][0]['base64'])==picture


def test_pdf_text_and_page_limit():
    from app import intake
    import pypdfium2 as pdfium
    stream=b'BT /F1 12 Tf 40 60 Td (CONTRACT: Synthetic service contract for testing only.) Tj ET'
    objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
             b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
             b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
             b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream']
    content=b'%PDF-1.4\n';offsets=[0]
    for index,obj in enumerate(objects,1):
        offsets.append(len(content));content+=str(index).encode()+b' 0 obj\n'+obj+b'\nendobj\n'
    xref=len(content)
    content+=b'xref\n0 6\n0000000000 65535 f \n'
    content+=b''.join(f'{offset:010} 00000 n \n'.encode() for offset in offsets[1:])
    content+=f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF'.encode()
    result=intake.analyze(content,'contract.pdf','application/pdf','contract','')
    assert len(result['records'])==1 and len(result['records'][0]['attachments'])==1
    with pdfium.PdfDocument.new() as pdf:
        for _ in range(26):
            with closing(pdf.new_page(100,100)): pass
        output=io.BytesIO();pdf.save(output);content=output.getvalue()
    import pytest
    with pytest.raises(ValueError,match='25'):intake.analyze(content,'too-many.pdf','application/pdf','contract','')
