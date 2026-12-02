import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { saveSourceArticle } from '../src/source-library.mjs';

async function workspace(text = '第一段\n\n第二段。') {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(readFileSync(new URL('../drizzle/0000_workspace.sql', import.meta.url), 'utf8'));
  const store = createStore(sqliteAdapter(db), 'owner');
  const source = { id: 'source', title: '示例来源', url: '', canonicalUrl: null, text, files: [], createdAt: new Date().toISOString() };
  await store.mutate(async () => ({ ops: [store.put('sources', source, true)] }));
  return { db, store, source };
}

test('saves exact source text and metadata with an immutable initial version and audit', async () => {
  const { db, store, source } = await workspace();
  const result = await saveSourceArticle(store, source.id, { title: '自定义标题', category: '学习', summary: '说明', tags: ['记录'], body: '无关内容' });
  assert.equal(result.created, true);
  assert.equal(result.asset.type, 'article');
  assert.equal(result.asset.body, source.text);
  assert.deepEqual(result.asset.sourceIds, [source.id]);
  assert.equal(result.asset.title, '自定义标题');
  assert.equal(result.asset.category, '学习');
  assert.deepEqual(result.asset.tags, ['记录']);
  const versions = await store.all('versions', { asset_id: result.asset.id });
  assert.equal(versions.length, 1);
  assert.equal(versions[0].snapshot.body, source.text);
  assert.equal((await store.all('audit')).at(-1).details.sourceId, source.id);
  db.close();
});

test('repeat and concurrent requests return one source article', async () => {
  const { db, store, source } = await workspace();
  const results = await Promise.all(Array.from({ length: 4 }, () => saveSourceArticle(store, source.id)));
  assert.equal(results.filter(result => result.created).length, 1);
  assert.equal(new Set(results.map(result => result.asset.id)).size, 1);
  assert.equal((await store.all('assets')).length, 1);
  assert.equal((await store.all('versions')).length, 1);
  assert.equal((await saveSourceArticle(store, source.id)).created, false);
  db.close();
});

test('empty, oversized and trashed source articles cannot create misleading copies', async () => {
  const empty = await workspace('   ');
  await assert.rejects(() => saveSourceArticle(empty.store, empty.source.id), /尚无正文/);
  empty.db.close();
  const long = await workspace('长'.repeat(80001));
  await assert.rejects(() => saveSourceArticle(long.store, long.source.id), /超过/);
  long.db.close();
  const { db, store, source } = await workspace();
  const saved = await saveSourceArticle(store, source.id);
  await store.mutate(async () => ({ ops: [store.put('assets', { ...saved.asset, status: 'trash' })] }));
  await assert.rejects(() => saveSourceArticle(store, source.id), /回收站/);
  assert.equal((await store.all('assets')).length, 1);
  db.close();
});
