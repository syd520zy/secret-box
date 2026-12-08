const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const vue = require('vue');
const { parse, compileScript } = require('@vue/compiler-sfc');
const ts = require('typescript');
function reminderPage(api) {
  const { descriptor } = parse(fs.readFileSync('src/pages/reminders/reminders.vue', 'utf8'));
  const code = ts.transpileModule(compileScript(descriptor, { id: 'reminder-test' }).content, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const hooks = {}; let next = 0;
  const context = { exports: {}, uni: { showToast() {}, showModal() {} }, require(name) {
    if (name === 'vue') return vue;
    if (name.endsWith('.vue')) return {};
    if (name.endsWith('/api')) return { api: { list: async () => [], reminders: async () => [], ...api } };
    if (name.endsWith('/utils/credentials')) return { fieldId: () => `test-${++next}` };
    if (name === '@dcloudio/uni-app') return { onLoad: fn => hooks.load=fn, onShow: fn => hooks.show=fn, onBackPress() {} };
    throw new Error(name);
  }};
  vm.runInNewContext(code, context);
  return { page: context.exports.default.setup({}, { expose() {} }), hooks };
}

test('groups overdue, soon, later, paused and completed reminders and filters by linked item', async () => {
  const rows = [{ id:1,item_id:7,days_left:-1 },{ id:2,item_id:7,days_left:10 },{ id:3,item_id:7,days_left:70 },{ id:4,item_id:7,days_left:-2,paused:true },{ id:5,item_id:7,days_left:0,completed_at:'done' },{ id:6,item_id:9,days_left:0 }];
  const instance = reminderPage({ reminders: async () => rows });
  instance.hooks.load({ item_id:'7' }); await instance.hooks.show();
  instance.page.reminderView.value='all';
  assert.deepEqual(Array.from(instance.page.groups.value, group=>group.name), ['逾期','近期','以后','已暂停','已完成']);
  assert.equal(instance.page.groups.value.flatMap(group=>group.rows).length, 5);
});

test('mobile reminder tabs and date selection combine without showing completed tasks as pending',async()=>{
  const instance=reminderPage({reminders:async()=>[{id:1,event_date:'2030-01-02',days_left:2},{id:2,event_date:'2030-01-03',days_left:3},{id:3,event_date:'2030-01-02',days_left:2,completed_at:'done'}]});
  instance.hooks.load({});await instance.hooks.show();const p=instance.page;
  const ids=()=>Array.from(p.groups.value.flatMap(group=>group.rows),row=>row.id);
  assert.deepEqual(ids(),[1,2]);p.selectedDay.value='2030-01-02';assert.deepEqual(ids(),[1]);
  p.reminderView.value='done';assert.deepEqual(ids(),[3]);p.selectedDay.value='2030-01-03';assert.deepEqual(ids(),[]);
});

test('retrying a lost create response reuses the original request then applies changed form data', async () => {
  const creates=[], updates=[]; let failed=true;
  const instance = reminderPage({ saveReminder: async (payload,id) => {
    if(id){updates.push({payload,id});return {ok:true};}
    creates.push(payload);if(failed){failed=false;throw new Error('响应丢失');}return {id:8,replayed:true};
  }});
  instance.hooks.load({ item_id:'7' });
  const p=instance.page;p.openForm();p.title.value='原提醒';p.eventDate.value='2030-01-01';
  await p.save();assert.equal(p.showForm.value,true);p.title.value='修改后的提醒';await p.save();
  assert.equal(creates[0].request_id,creates[1].request_id);assert.equal(creates[1].title,'原提醒');
  assert.equal(updates[0].id,8);assert.equal(updates[0].payload.title,'修改后的提醒');assert.equal(updates[0].payload.item_id,7);
});

test('editing the second reminder targets its own id and validates days before sending', async () => {
  const updates=[];
  const instance=reminderPage({saveReminder:async(payload,id)=>{updates.push({payload,id});return {ok:true};}});
  const p=instance.page;p.openForm({id:8,item_id:7,title:'第二条',event_date:'2030-01-01',advance_days:7,repeat_rule:'yearly',enabled:1});
  p.advanceDays.value=-1;await p.save();assert.equal(updates.length,0);
  p.advanceDays.value=3;await p.save();assert.equal(updates[0].id,8);assert.equal(updates[0].payload.item_id,7);
});
