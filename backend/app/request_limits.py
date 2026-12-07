"""Bound request memory before JSON parsing, including chunked bodies."""
from threading import BoundedSemaphore
from starlette.responses import JSONResponse


class RequestLimits:
    def __init__(self,app):
        self.app=app;self.requests=BoundedSemaphore(4);self.writes=BoundedSemaphore(2)

    async def __call__(self,scope,receive,send):
        original_send=send
        async def send(message):
            if message['type']=='http.response.start':
                fixed=[(b'cache-control',b'no-store'),(b'x-content-type-options',b'nosniff'),(b'referrer-policy',b'no-referrer')]
                names={name for name,_ in fixed};message={**message,'headers':[(name,value) for name,value in message.get('headers',[]) if name.lower() not in names]+fixed}
            await original_send(message)
        if scope['type']=='http' and scope['path'].startswith(('/api/ocr/','/api/intake/','/api/backups/')):
            return await JSONResponse({'detail':'此服务只接收加密资料；请更新客户端，在设备上识别或处理备份'},status_code=410)(scope,receive,send)
        if scope['type']!='http':return await self.app(scope,receive,send)
        if not self.requests.acquire(blocking=False):return await JSONResponse({'detail':'正在处理其他请求，请稍后重试'},status_code=429,headers={'Retry-After':'2'})(scope,receive,send)
        writing=scope['method'] not in {'GET','HEAD','OPTIONS'}
        acquired=False
        try:
            if not writing:return await self.app(scope,receive,send)
            acquired=self.writes.acquire(blocking=False)
            if not acquired:return await JSONResponse({'detail':'正在处理其他写入，请稍后重试'},status_code=429,headers={'Retry-After':'2'})(scope,receive,send)
            path=scope['path'];limit=16*1024*1024
            if '/auth/' in path or '/security/' in path:limit=256*1024
            headers=dict(scope['headers'])
            try:length=int(headers.get(b'content-length',b'0'))
            except ValueError:length=limit+1
            if length>limit:return await JSONResponse({'detail':'请求内容过大'},status_code=413)(scope,receive,send)
            chunks=[];size=0
            while True:
                message=await receive()
                if message['type']=='http.disconnect':return
                chunk=message.get('body',b'');size+=len(chunk)
                if size>limit:return await JSONResponse({'detail':'请求内容过大'},status_code=413)(scope,receive,send)
                chunks.append(chunk)
                if not message.get('more_body'):break
            body=b''.join(chunks);del chunks
            consumed=False
            async def replay():
                nonlocal consumed
                if not consumed:consumed=True;return {'type':'http.request','body':body,'more_body':False}
                return await receive()
            await self.app(scope,replay,send)
        finally:
            if acquired:self.writes.release()
            self.requests.release()
