import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { createAsset, editAsset } from '../src/domain.mjs';
import { seed } from '../src/seed.mjs';
import { makeBackup, restoreBackup, exportMarkdown, importMarkdown } from '../src/backup.mjs';
import { intake } from '../src/ingestion.mjs';

function workspace() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(readFileSync(new URL('../drizzle/0000_workspace.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../drizzle/0002_saved_links.sql',import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../drizzle/0003_studio.sql',import.meta.url),'utf8'));
  return { db, store: createStore(sqliteAdapter(db), 'test-owner') };
}

test('JSON export restores every seeded row with complete immutable history', async () => {
  const first = workspace();
  await seed(first.store,{fixtures:true});
  const asset = await createAsset(first.store, { title: '测试', type: 'prompt', body: '正文', tags: ['标签'] });
  await editAsset(first.store, asset.id, { title: '已修改', baseVersionId: asset.versionId });
  const backup = await makeBackup(first.store);
  const second = workspace();
  const restored = await restoreBackup(second.store, backup);
  assert.equal(restored.imported.assets, 11);
  assert.equal((await second.store.get('assets', asset.id)).title, '已修改');
  assert.equal((await second.store.all('versions', { asset_id: asset.id })).length, 2);
  const repeated = await restoreBackup(second.store, backup);
  assert.equal(repeated.imported.assets, 0);
  assert.equal(repeated.skipped.assets, 11);
  first.db.close(); second.db.close();
});

test('replace is atomic, validates references and never restores runnable queued tasks', async () => {
  const first = workspace();
  await seed(first.store,{fixtures:true});
  const backup = await makeBackup(first.store);
  backup.tables.jobs.push({ id: 'queued-job', sourceId: 'demo-source', state: 'queued', url: 'http://127.0.0.1/', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), steps: [], attempts: 0 });
  const second = workspace();
  await seed(second.store,{fixtures:true});
  const restored = await restoreBackup(second.store, backup, { replace: true });
  assert.equal(restored.replaced, true);
  assert.equal((await second.store.get('jobs', 'queued-job')).state, 'cancelled');
  const corrupt = structuredClone(backup);
  corrupt.tables.assets[0].versionId = 'missing';
  await assert.rejects(() => restoreBackup(second.store, corrupt, { replace: true }), /版本/);
  assert.equal((await second.store.all('assets')).length, 10);
  first.db.close(); second.db.close();
});

test('backup removes credentials and rejects malformed attachment data', async () => {
  const first = workspace();
  await seed(first.store,{fixtures:true});
  await first.store.mutate(async () => ({ ops: [first.store.put('usage', { id: 'one', apiKey: 'secret', info: { authorization: 'secret', note: 'safe' } })] }));
  const backup = await makeBackup(first.store);
  assert.equal(JSON.stringify(backup).includes('secret'), false);
  backup.tables.files.push({ id: 'bad', sourceId: 'demo-source', type: 'image/svg+xml', data: 'PHN2Zz4=' });
  const second = workspace();
  await assert.rejects(() => restoreBackup(second.store, backup), /附件/);
  assert.equal((await second.store.all('assets')).length, 0);
  first.db.close(); second.db.close();
});

test('backup restores actual intake attachments, snapshots and paused queued work', async () => {
  const first = workspace();
  await seed(first.store,{fixtures:true});
  const data = btoa('{"message":"hello"}');
  const submitted = await intake(first.store, { text: '资料正文', files: [{ name: 'example.json', type: 'application/json', data }] });
  const backup = await makeBackup(first.store);
  const second = workspace();
  await restoreBackup(second.store, backup);
  assert.equal((await second.store.get('jobs', submitted.jobs[0].id)).state, 'cancelled');
  assert.equal((await second.store.all('files'))[0].data, data);
  assert.equal((await second.store.all('source_snapshots')).length, 1);
  first.db.close(); second.db.close();
});

test('Markdown export and import preserves Chinese and complete source text', async () => {
  const first = workspace();
  await createAsset(first.store, { title: '复杂案例', type: 'prompt', body: '第一行\n\n---\n\n第二行 {{输入}}', tags: ['中文'] });
  const markdown = await exportMarkdown(first.store);
  const second = workspace();
  const result = await importMarkdown(second.store, markdown);
  assert.equal(result.imported, 1);
  assert.equal(result.assets[0].body, '第一行\n\n---\n\n第二行 {{输入}}');
  assert.deepEqual(result.assets[0].tags, ['中文']);
  const edited = await importMarkdown(second.store, markdown.replace('第二行 {{输入}}', '编辑后的正文'));
  assert.equal(edited.assets[0].body, '第一行\n\n---\n\n编辑后的正文');
  const ordinary = await importMarkdown(second.store, '# 我的笔记\n\n完整正文');
  assert.equal(ordinary.assets[0].title, '我的笔记');
  assert.equal(ordinary.assets[0].body, '# 我的笔记\n\n完整正文');
  first.db.close(); second.db.close();
});
