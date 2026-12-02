import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore,sqliteAdapter } from '../src/store.mjs';
import { saveArticleLayout } from '../src/article-layout.mjs';
import { renderArticleReading } from '../web/articles.js';

const articleBody = '开头😀\n\n段落一。\n\n段落二。';
const images = [
  {id:'image-one',kind:'original',order:1,type:'image/gif',name:'动图'},
  {id:'image-two',kind:'original',order:2,type:'image/png',name:'图片'},
  {id:'image-three',kind:'original',order:3,type:'image/jpeg',name:'图片二'},
];
function createFixture(t) {
  const database=new DatabaseSync(':memory:');
  for(const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort()) {
    database.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
  }
  t.after(()=>database.close());
  return createStore(sqliteAdapter(database),'owner-a');
}
function render(source,body=articleBody) {
  return renderArticleReading({id:'asset',title:'标题',body,type:'article',sourceIds:['source'],createdAt:'2026-01-01T00:00:00Z'},[source]);
}

test('article layout keeps originals at verified character positions, including images sharing one position',async t=>{
  const store=createFixture(t);
  const source={id:'source',text:articleBody,files:images};
  await store.mutate(async()=>({ops:[store.put('sources',source,true)]}));
  const pos=articleBody.indexOf('段落二');
  const placements=[{order:1,offset:0},{order:2,offset:pos},{order:3,offset:pos}];
  assert.deepEqual(await saveArticleLayout(store,'source',{placements}),{count:3,unchanged:false});
  assert.deepEqual(await saveArticleLayout(store,'source',{placements}),{count:3,unchanged:true});
  const saved=await store.get('sources','source');
  const html=render(saved);
  assert.ok(html.indexOf('image-one') < html.indexOf('段落一'));
  assert.ok(html.indexOf('段落一') < html.indexOf('image-two'));
  assert.ok(html.indexOf('image-two') < html.indexOf('image-three'));
  assert.ok(html.indexOf('image-three') < html.indexOf('段落二'));
  assert.equal((html.match(/<figure /g)||[]).length,3);
  const edited=render(saved,'编辑过的正文');
  assert.ok(edited.includes('编辑过的正文'));
  assert.equal((edited.match(/<figure /g)||[]).length,3);
});

test('article layout rejects missing, reordered, out-of-range and split-character positions',async t=>{
  const store=createFixture(t);
  await store.mutate(async()=>({ops:[store.put('sources',{id:'source',text:articleBody,files:images},true)]}));
  const invalid=[
    [{order:1,offset:0}],
    [{order:2,offset:0},{order:1,offset:1},{order:3,offset:2}],
    [{order:1,offset:3},{order:2,offset:1},{order:3,offset:2}],
    [{order:1,offset:3},{order:2,offset:5},{order:3,offset:articleBody.length+1}],
  ];
  for(const placements of invalid) await assert.rejects(()=>saveArticleLayout(store,'source',{placements}),error=>error.status===400);
  assert.equal((await store.get('sources','source')).articleLayout,undefined);
});
