import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { seed, removeSeedExamples } from '../src/seed.mjs';

test('empty workspaces and legacy seeded workspaces remove only untouched system cards',async t=>{
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec('PRAGMA foreign_keys=ON;');
  for (const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
  }
  const db=sqliteAdapter(sql);
  const fresh=createStore(db,'fresh');
  await seed(fresh);
  await removeSeedExamples(fresh);
  assert.deepEqual(await fresh.all('assets'),[]);
  assert.ok(await fresh.get('settings','workspace'));

  const legacy=createStore(db,'legacy');
  await seed(legacy,{fixtures:true});
  const removed=await legacy.get('assets','architecture');
  const modified=await legacy.get('assets','agents');
  const personal={...removed,id:'personal',versionId:'personal-version',title:'个人资料',demo:true};
  await legacy.mutate(async()=>({ops:[
    legacy.put('assets',{...removed,demo:true}),
    legacy.put('assets',{...modified,demo:false,title:'已编辑的资料'}),
    legacy.put('assets',personal,true),
    legacy.put('versions',{id:personal.versionId,assetId:personal.id,n:1,snapshot:personal,
      note:'个人',actor:'用户',createdAt:personal.createdAt,proposalId:null},true),
    legacy.put('compositions',{id:'composition',title:'组合',assetIds:['architecture','agents'],values:{},createdAt:new Date().toISOString()},true),
  ]}));
  await removeSeedExamples(legacy);
  assert.equal(await legacy.get('assets','architecture'),null);
  assert.equal((await legacy.get('assets','agents')).title,'已编辑的资料');
  assert.equal((await legacy.get('assets','personal')).title,'个人资料');
  assert.deepEqual((await legacy.get('compositions','composition')).assetIds,['agents']);
  assert.equal((await legacy.all('versions',{asset_id:'architecture'})).length,0);
  await removeSeedExamples(legacy,{force:true});
  assert.equal((await legacy.get('assets','personal')).title,'个人资料');
});
