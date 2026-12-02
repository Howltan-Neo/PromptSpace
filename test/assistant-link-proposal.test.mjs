import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createStore,sqliteAdapter} from '../src/store.mjs';
import {seed} from '../src/seed.mjs';
import {invokeTool} from '../src/tool-registry.mjs';
import {proposalDetail} from '../src/domain.mjs';

async function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const file of ['0000_workspace','0002_saved_links','0003_studio']) {
    sql.exec(readFileSync(new URL('../drizzle/'+file+'.sql',import.meta.url),'utf8'));
  }
  t.after(()=>sql.close());
  const db=sqliteAdapter(sql);
  const alice=createStore(db,'alice');
  const bob=createStore(db,'bob');
  await seed(alice);
  await seed(bob);
  return {alice,bob};
}

const url='https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md';
const captured={title:'Frontend Design',text:'Design distinctive interfaces with careful typography.',completeness:'完整'};
const draft={url,title:'前端设计 Skill',summary:'设计界面',details:'建立清晰的视觉层级。',body:'设计独特、可用的界面。',
  type:'skill',quote:'Design distinctive interfaces',tags:['前端']};
const invoke=(store, args, options={})=>invokeTool({store,name:'stage_link_asset',args,
  userText:'收藏到我的资产仓库并写标题简介详情',referenceUrls:[url],capture:async()=>captured,...options});

test('a user-provided prior link creates one reviewable proposal tied to a real source snapshot',async t=>{
  const {alice,bob}=await fixture(t);
  const first=await invoke(alice,draft);
  const second=await invoke(alice,draft);
  assert.equal(first.data.proposalId,second.data.proposalId);
  assert.equal(second.data.existing,true);
  const record=await proposalDetail(alice,first.data.proposalId);
  assert.equal(record.proposal.status,'pending');
  assert.equal(record.proposal.draft.type,'skill');
  assert.equal(record.source.text,captured.text);
  assert.equal((await alice.all('assets')).length,0);
  assert.equal((await alice.all('proposals')).length,1);
  assert.equal((await bob.all('proposals')).length,0);
  await assert.rejects(()=>proposalDetail(bob,first.data.proposalId),{status:404});
});

test('inherited links require explicit save intent, clear selection and original evidence',async t=>{
  const {alice}=await fixture(t);
  await assert.rejects(()=>invoke(alice,draft,{referenceUrls:[]}),{status:403});
  await assert.rejects(()=>invoke(alice,draft,{userText:'不要收藏这个资产'}),{status:403});
  await assert.rejects(()=>invoke(alice,draft,{userText:'介绍一下这个资产'}),{status:403});
  await assert.rejects(()=>invoke(alice,draft,{referenceUrls:[url,'https://github.com/other/repository']}),{status:409});
  await assert.rejects(()=>invoke(alice,{...draft,quote:'invented quote'}),{status:400});
  await assert.rejects(()=>invoke(alice,draft,{client:true,userText:''}),{status:403});
  assert.equal((await alice.all('proposals')).length,0);
});

test('capture failure preserves a link for manual continuation without inventing a proposal',async t=>{
  const {alice}=await fixture(t);
  const response=await invoke(alice,draft,{capture:async()=>{throw new Error('无法读取');}});
  assert.equal(response.links[0].href,'#capture');
  assert.equal((await alice.all('proposals')).length,0);
  assert.equal((await alice.all('jobs')).length,1);
  assert.equal((await alice.all('sources'))[0].url,url);
});

test('read and classify reject links from outside the current or server-validated conversation',async t=>{
  const {alice}=await fixture(t);
  const base={store:alice,userText:'请读取刚才的链接',referenceUrls:[url],capture:async()=>captured};
  const result=await invokeTool({...base,name:'read_web_pages',args:{urls:[url]}});
  assert.equal(result.data.pages[0].text,captured.text);
  await assert.rejects(()=>invokeTool({...base,name:'read_web_pages',args:{urls:['https://github.com/other/repo']}}),{status:403});
});
