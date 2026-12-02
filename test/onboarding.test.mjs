import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createApplication } from '../src/app.mjs';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { defaultSettings } from '../src/seed.mjs';
import { makeBackup, restoreBackup } from '../src/backup.mjs';
import { onboardingSteps } from '../src/onboarding.mjs';
import { categories, lessons, onboarding, goals } from '../web/teaching-content.js';
import { searchLessons } from '../web/teaching-search.js';

function service(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const name of ['0000_workspace','0002_saved_links','0003_studio']) {
    db.exec(readFileSync(new URL(`../drizzle/${name}.sql`,import.meta.url),'utf8'));
  }
  const database = sqliteAdapter(db);
  const apply = createApplication({db:database,identify:request=>request.headers.get('test-account'),hosted:true,publicDemo:true});
  async function request(account, payload, agent) {
    const headers = new Headers({'Content-Type':'application/json'});
    if (account) headers.set('test-account',account);
    if (agent) headers.set('user-agent',agent);
    const response = await apply(new Request('https://site.example/api/onboarding',{
      method:payload?'PATCH':'GET',headers,body:payload?JSON.stringify(payload):undefined,
    }));
    return {status:response.status,data:await response.json()};
  }
  return {request,store:owner=>createStore(database,owner)};
}

test('onboarding is initialized by workspace identity, preserves history, and protects existing workspaces', async t => {
  const {request,store} = service(t);
  const old = store('old');
  await old.mutate(async()=>({ops:[old.put('settings',defaultSettings)]}));
  assert.equal((await request('old')).data.status,'legacy');
  assert.equal((await request(null)).status,401);
  assert.equal((await request(null,{action:'view',tutorial:'overview'})).status,401);
  assert.equal((await request('new')).data.status,'new');
  const started = await request('new',{action:'start',goal:'research',revision:0,owner:'other'});
  assert.equal(started.data.status,'in_progress');
  const revision = started.data.revision;
  const moves = await Promise.all(['library','capture'].map(step=>request('new',{action:'move',step,revision})));
  assert.deepEqual(moves.map(result=>result.status).sort(),[200,409]);
  const moved = moves.find(result=>result.status===200).data;
  assert.equal((await request('new',null,'another-device')).data.step,moved.step);
  const paused = await request('new',{action:'pause',revision:moved.revision});
  assert.equal(paused.data.status,'paused');
  assert.equal(paused.data.goal,'research');
  assert.equal((await request('other',null,'another-device')).data.status,'new');

  const viewed = await request('new',{action:'view',tutorial:'capture-link'});
  assert.deepEqual(viewed.data.recent,['capture-link']);
  assert.equal(viewed.data.revision,paused.data.revision);
  assert.equal((await request('new',{action:'learn',tutorial:'../wrong'})).status,400);
  await request('new',{action:'learn',tutorial:'capture-link'});
  const finalStep = await request('new',{action:'move',step:'finish',revision:paused.data.revision});
  const finished = await request('new',{action:'complete',revision:finalStep.data.revision});
  assert.equal(finished.data.status,'completed');
  assert.deepEqual(finished.data.completed,['capture-link']);
  const skipped = await request('other',{action:'skip',revision:0});
  assert.equal(skipped.data.status,'skipped');
  assert.equal((await request('other',null,'another-device')).data.status,'skipped');
});

test('workspace backup keeps teaching progress scoped to its original account', async t => {
  const {request,store} = service(t);
  await request('one',{action:'skip',revision:0});
  await request('two',{action:'start',revision:0});
  const backup = await makeBackup(store('one'));
  assert.equal(backup.tables.settings.some(row=>row.id==='onboarding'),false);
  await restoreBackup(store('two'),backup);
  await restoreBackup(store('two'),backup,{replace:true});
  assert.equal((await request('one')).data.status,'skipped');
  assert.equal((await request('two')).data.status,'in_progress');
});

test('teaching content uses stable references and search finds common questions without a model', () => {
  const ids = new Set(lessons.map(item=>item.id));
  const categoryName = id => categories.find(([key])=>key===id)[1];
  assert.equal(ids.size,lessons.length);
  assert.deepEqual(onboarding.map(step=>step.id),onboardingSteps);
  for (const item of lessons) {
    assert.ok(categoryName(item.category));
    assert.ok(item.related.every(id=>ids.has(id)),item.id);
    assert.ok(item.route.startsWith('#'),item.id);
  }
  for (const step of [...onboarding,...goals]) {
    assert.ok(!step.lesson || ids.has(step.lesson));
  }
  for (const [query,expected] of [
    ['怎么收藏文章','articles'], ['怎么使用 API Key','model-setup'], ['AI 怎么找资料','recommendations'],
    ['Codex 怎么连接','mcp'], ['为什么爬取失败','capture-errors'], ['MCP 是什么','mcp'],
    ['embeding','semantic'],
  ]) {
    const found = searchLessons(lessons,query,categoryName);
    assert.ok(found.slice(0,3).some(item=>item.id===expected),`${query}: ${found.map(item=>item.id)}`);
  }
  assert.deepEqual(searchLessons(lessons,'火星飞行器整备',categoryName),[]);
});
