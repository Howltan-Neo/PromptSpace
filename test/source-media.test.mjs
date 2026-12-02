import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { seed } from '../src/seed.mjs';
import { archiveSourceFigure, readFileBytes } from '../src/source-media.mjs';
import { makeBackup, restoreBackup } from '../src/backup.mjs';

function workspace(owner='owner') {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  sql.exec(readFileSync(new URL('../drizzle/0000_workspace.sql',import.meta.url),'utf8'));
  sql.exec(readFileSync(new URL('../drizzle/0002_saved_links.sql',import.meta.url),'utf8'));
  sql.exec(readFileSync(new URL('../drizzle/0003_studio.sql',import.meta.url),'utf8'));
  return {sql,store:createStore(sqliteAdapter(sql),owner)};
}

test('original images retain every byte, retry safely and survive a backup round trip',async t=>{
  const first=workspace();
  const second=workspace('second');
  t.after(()=>{first.sql.close();second.sql.close();});
  await seed(first.store,{fixtures:true});
  const bytes=Buffer.alloc(2*1024*1024+21,0x56);
  Buffer.from('GIF89a').copy(bytes);
  const file={name:'动画.gif',type:'image/gif',data:bytes.toString('base64')};
  const input={order:7,entry:5,caption:'示例',file};
  const original=await archiveSourceFigure(first.store,'demo-source',input);
  const again=await archiveSourceFigure(first.store,'demo-source',input);
  assert.equal(again.id,original.id);
  const root=await first.store.get('files',original.id);
  assert.ok(root.partIds.length>=3);
  assert.deepEqual(Buffer.from(await readFileBytes(first.store,root)),bytes);
  const source=await first.store.get('sources','demo-source');
  assert.equal(source.files.filter(item=>item.kind==='original').length,1);
  const altered=Buffer.from(bytes);
  altered[100]=0x77;
  await assert.rejects(()=>archiveSourceFigure(first.store,'demo-source',
    {...input,file:{...file,data:altered.toString('base64')}}),error=>error.status===409);
  const backup=await makeBackup(first.store);
  await restoreBackup(second.store,backup);
  const restored=await second.store.get('files',original.id);
  assert.deepEqual(Buffer.from(await readFileBytes(second.store,restored)),bytes);
  const corrupted=structuredClone(backup);
  const part=corrupted.tables.files.find(item=>item.id===root.partIds[0]);
  part.data=(part.data[0]==='A'?'B':'A')+part.data.slice(1);
  await assert.rejects(()=>restoreBackup(second.store,corrupted,{replace:true}),/原图/);
  assert.deepEqual(Buffer.from(await readFileBytes(second.store,restored)),bytes);
  const foreign=createStore(sqliteAdapter(first.sql),'foreign');
  assert.equal(await foreign.get('files',original.id),null);
});

test('small originals validate image type and store inline',async t=>{
  const {sql,store}=workspace();
  t.after(()=>sql.close());
  await seed(store,{fixtures:true});
  const bytes=Buffer.from('47494638396101000100800000ffffff00000021f90401000000002c00000000010001000002024401003b','hex');
  const file={name:'small.gif',type:'image/gif',data:bytes.toString('base64')};
  const original=await archiveSourceFigure(store,'demo-source',{order:1,entry:null,file});
  const root=await store.get('files',original.id);
  assert.equal(root.partIds,undefined);
  assert.deepEqual(Buffer.from(await readFileBytes(store,root)),bytes);
  await assert.rejects(()=>archiveSourceFigure(store,'demo-source',{order:2,entry:null,file:{...file,type:'image/png'}}),/类型不符/);
});
