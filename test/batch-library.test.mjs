import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createApplication} from '../src/app.mjs';
import {sqliteAdapter} from '../src/store.mjs';

function start(context) {
  const sql=new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON;');
  sql.exec(readFileSync(new URL('../drizzle/0000_workspace.sql',import.meta.url),'utf8'));
  sql.exec(readFileSync(new URL('../drizzle/0002_saved_links.sql',import.meta.url),'utf8'));
  sql.exec(readFileSync(new URL('../drizzle/0003_studio.sql',import.meta.url),'utf8'));
  context.after(()=>sql.close());
  const tasks=[];
  const app=createApplication({db:sqliteAdapter(sql),identify:req=>req.headers.get('user'),publicDemo:true,
    schedule:promise=>tasks.push(promise)});
  async function call(path,method='GET',body,owner='alice') {
    const response=await app(new Request('https://promptspace.test/api/'+path,{method,
      headers:{...(owner?{user:owner}:{}),...(body===undefined?{}:{'content-type':'application/json'})},
      body:body===undefined?undefined:JSON.stringify(body)}));
    return {status:response.status,data:await response.json()};
  }
  async function settle() {while(tasks.length)await Promise.all(tasks.splice(0));}
  return {call,settle};
}

test('batch creation, status guards and exact undo preserve owners and atomicity',async t=>{
  const {call}=start(t);
  const invalid=await call('assets/batch-create','POST',{items:[{title:'valid'},{title:''}]});
  assert.equal(invalid.status,400);
  const stateBefore=(await call('state')).data;
  assert.ok(!stateBefore.assets.some(asset=>asset.title==='valid'));
  const added=await call('assets/batch-create','POST',{articleLibrary:true,items:[
    {title:'one',body:'first',type:'prompt'},{title:'two',body:'second'},
  ]});
  assert.equal(added.status,201);
  assert.equal(added.data.created,2);
  const [first,second]=added.data.assets;
  assert.ok(added.data.assets.every(asset=>asset.type==='article'));
  const state=(await call('state')).data;
  const folder=state.collections.find(item=>item.name==='文章库');
  assert.ok(added.data.assets.every(asset=>asset.collectionIds.includes(folder.id)));
  assert.equal((await call('assets/'+first.id+'/versions')).data.length,1);
  assert.equal((await call('assets/batch','POST',{ids:[first.id,second.id],status:'trash'},'bob')).status,404);
  await call('assets/'+second.id,'PATCH',{status:'archived'});
  const stale=await call('assets/batch','POST',{ids:[first.id,second.id],status:'trash',expectedStatus:'active'});
  assert.equal(stale.status,409);
  assert.equal((await call('assets/'+first.id)).data.status,'active');
  const trashed=await call('assets/batch','POST',{ids:[first.id,second.id],status:'trash',type:'article'});
  assert.equal(trashed.data.updated,2);
  const restore=await call('assets/batch','POST',{restore:trashed.data.previous,expectedStatus:'trash',type:'article'});
  assert.equal(restore.status,200);
  assert.equal((await call('assets/'+first.id)).data.status,'active');
  assert.equal((await call('assets/'+second.id)).data.status,'archived');
  assert.equal((await call('assets/batch','POST',{restore:trashed.data.previous,expectedStatus:'trash'})).status,409);
});

test('deleting nested collections reparents survivors and preserves asset memberships',async t=>{
  const {call}=start(t);
  const a=(await call('collections','POST',{name:'A'})).data;
  const b=(await call('collections','POST',{name:'B',parentId:a.id})).data;
  const c=(await call('collections','POST',{name:'C',parentId:b.id})).data;
  const d=(await call('collections','POST',{name:'D',parentId:c.id})).data;
  const asset=(await call('assets','POST',{title:'in collections',collectionIds:[a.id,b.id,c.id,d.id]})).data;
  const invalid=await call('collections/batch','POST',{ids:[b.id,'missing']});
  assert.equal(invalid.status,404);
  assert.equal((await call('state')).data.collections.find(row=>row.id===b.id).name,'B');
  assert.equal((await call('collections/batch','POST',{ids:[b.id,c.id]},'bob')).status,404);
  const result=await call('collections/batch','POST',{ids:[b.id,c.id]});
  assert.equal(result.data.deleted,2);
  const state=(await call('state')).data;
  assert.equal(state.collections.find(row=>row.id===d.id).parentId,a.id);
  assert.deepEqual(state.assets.find(row=>row.id===asset.id).collectionIds,[a.id,d.id]);
  assert.equal((await call('backup')).status,200);
  const bulk=await call('collections/batch','POST',{items:[{name:'X',parentId:a.id},{name:'Y'}]});
  assert.equal(bulk.data.created,2);
  const bad=await call('collections/batch','POST',{items:[{name:'Z'},{name:'oops',parentId:'missing'}]});
  assert.equal(bad.status,404);
  assert.ok(!(await call('state')).data.collections.some(row=>row.name==='Z'));
  assert.equal((await call('collections/'+a.id,'DELETE')).status,200);
  assert.equal((await call('state')).data.collections.find(row=>row.id===d.id).parentId,null);
});

test('empty collection cleanup preserves recycle-bin memberships and retained children',async t=>{
  const {call}=start(t);
  const parent=(await call('collections','POST',{name:'父合集'})).data;
  const child=(await call('collections','POST',{name:'子合集',parentId:parent.id})).data;
  const empty=(await call('collections','POST',{name:'空合集'})).data;
  const asset=(await call('assets','POST',{title:'仍可恢复',collectionIds:[child.id]})).data;
  await call('assets/batch','POST',{ids:[asset.id],status:'trash'});
  assert.equal((await call('collections/batch','POST',{ids:[parent.id,empty.id],emptyOnly:true})).status,409);
  assert.equal((await call('collections/batch','POST',{ids:[parent.id,child.id,empty.id],emptyOnly:true})).status,409);
  const cleanup=await call('collections/batch','POST',{ids:[empty.id],emptyOnly:true});
  assert.equal(cleanup.status,200);
  assert.equal(cleanup.data.deleted,1);
  const state=(await call('state')).data;
  assert.ok(state.collections.some(item=>item.id===child.id && item.parentId===parent.id));
  assert.ok(!state.collections.some(item=>item.id===empty.id));
  assert.deepEqual(state.assets.find(item=>item.id===asset.id).collectionIds,[child.id]);
});

test('sidebar navigation preferences are isolated per workspace and exclude settings',async t=>{
  const {call}=start(t);
  const saved=await call('settings','PATCH',{navigationOrder:['websites','explore','websites']});
  assert.equal(saved.status,200);
  assert.deepEqual(saved.data.navigationOrder,['websites','explore']);
  assert.equal((await call('settings','PATCH',{navigationOrder:['settings']})).status,400);
  assert.deepEqual((await call('state')).data.settings.navigationOrder,['websites','explore']);
  assert.equal((await call('state','GET',undefined,'bob')).data.settings.navigationOrder,undefined);
});

test('removed capture records can be restored without removing their source',async t=>{
  const {call,settle}=start(t);
  const captured=await call('capture','POST',{title:'Capture',text:'Stored article source'});
  await settle();
  const job=captured.data.jobs[0];
  assert.equal((await call('jobs/batch','POST',{ids:[job.id],removed:true},'bob')).status,404);
  const removed=await call('jobs/batch','POST',{ids:[job.id],removed:true});
  assert.equal(removed.data.updated,1);
  assert.equal((await call('state')).data.jobs.find(item=>item.id===job.id).removed,true);
  assert.equal((await call('sources/'+job.sourceId)).data.text,'Stored article source');
  assert.equal((await call('jobs/'+job.id+'/retry','POST',{})).status,409);
  assert.equal((await call('jobs/batch','POST',{ids:[job.id],removed:false})).status,200);
  assert.equal((await call('state')).data.jobs.find(item=>item.id===job.id).removed,false);
});
