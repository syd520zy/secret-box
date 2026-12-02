import anyio
from datetime import date, timedelta
from httpx import ASGITransport, AsyncClient
from test_full_api import create_app, login


def test_reminder_retry_access_and_paused_item_lifecycle(tmp_path, monkeypatch):
    app, _ = create_app(tmp_path, monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            owner = await login(client); family = await login(client, "family", "family123")
            item = (await client.post('/api/items', headers=owner, json={'category':'insurance','title':'保单','data':{}})).json()['id']
            payload = {'item_id':item,'title':'续费','event_date':'2030-01-01','request_id':'retry-reminder'}
            for invalid, status in (({'title':' '},422),({'item_id':0},422),({'advance_days':366},422),({'event_date':'invalid'},422),({'repeat_rule':'unsupported'},400)):
                assert (await client.post('/api/reminders', headers=owner, json=payload | invalid)).status_code == status
            first = await client.post('/api/reminders', headers=owner, json=payload)
            assert first.status_code == 201
            reminder_id = first.json()['id']
            assert (await client.post('/api/reminders', headers=owner, json=payload)).json()['id'] == reminder_id
            assert (await client.post('/api/reminders', headers=owner, json=payload | {'title':'内容变更'})).status_code == 409
            assert len((await client.get('/api/reminders', headers=owner)).json()) == 1
            own_family = (await client.post('/api/reminders', headers=family, json={'title':'个人提醒','event_date':'2030-01-01'})).json()['id']
            assert (await client.put(f'/api/reminders/{own_family}', headers=family, json=payload)).status_code == 403
            second = (await client.post('/api/reminders', headers=owner, json=payload | {'request_id':'second-reminder','title':'核对条款'})).json()['id']
            await client.put(f'/api/reminders/{second}', headers=owner, json=payload | {'title':'修改第二条','request_id':None})
            current = (await client.get('/api/reminders', headers=owner)).json()
            assert next(row for row in current if row['id']==reminder_id)['title'] == '续费'
            await client.post(f'/api/items/{item}/archive', headers=owner)
            paused = (await client.get('/api/reminders', headers=owner)).json()
            assert all(row['item_state']=='archived' and row['paused'] and not row['due'] for row in paused)
            assert (await client.post(f'/api/reminders/{reminder_id}/complete', headers=owner)).status_code == 409
            await client.post(f'/api/items/{item}/restore', headers=owner)
            assert all(not row['paused'] for row in (await client.get('/api/reminders', headers=owner)).json())
            await client.delete(f'/api/items/{item}', headers=owner)
            assert all(row['item_state']=='trash' and row['paused'] for row in (await client.get('/api/reminders', headers=owner)).json())
            assert (await client.get('/api/dashboard', headers=owner)).json()['reminders'] == []
            await client.delete(f'/api/items/{item}/permanent', headers=owner)
            assert (await client.get('/api/reminders', headers=owner)).json() == []
    anyio.run(scenario)


def test_completing_overdue_recurring_reminders_advances_to_first_future_date(tmp_path,monkeypatch):
    app,_=create_app(tmp_path,monkeypatch)
    async def scenario():
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://test') as client:
            owner=await login(client);today=date.today()
            for rule,event in [('daily',today-timedelta(days=20)),('weekly',today-timedelta(days=30)),('monthly',today.replace(year=today.year-2,day=min(today.day,28))),('yearly',date(today.year-2,12,31))]:
                reminder=(await client.post('/api/reminders',headers=owner,json={'title':rule,'event_date':event.isoformat(),'repeat_rule':rule})).json()['id']
                await client.post(f'/api/reminders/{reminder}/complete',headers=owner)
                updated=next(row for row in (await client.get('/api/reminders',headers=owner)).json() if row['id']==reminder)
                next_date=date.fromisoformat(updated['event_date']);assert next_date>today
                if rule=='yearly' and today<date(today.year,12,31):assert next_date.year==today.year
                if rule=='daily':assert next_date==today+timedelta(days=1)
    anyio.run(scenario)
