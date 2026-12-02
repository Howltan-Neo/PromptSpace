import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { seed } from '../src/seed.mjs';
import { intake } from '../src/ingestion.mjs';
import { stageArticlePromptProposals } from '../src/source-library.mjs';
import { redoArticlePromptDrafts } from '../src/article-prompts.mjs';
import { renderArticleReview } from '../web/article-review.js';

async function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const name of ['0000_workspace','0002_saved_links','0003_studio']) {
    db.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
  }
  t.after(()=>db.close());
  const adapter = sqliteAdapter(db);
  const alice = createStore(adapter,'alice');
  const bob = createStore(adapter,'bob');
  await seed(alice);
  await seed(bob);
  await alice.mutate(async()=>{
    const settings = await alice.get('settings','workspace');
    return {ops:[alice.put('settings',{...settings,allowAI:true})]};
  });
  const original = '前文说明。\n\n鼠标悬停时平滑放大卡片。\n\n后文补充。';
  const submitted = await intake(alice,{title:'交互文章',text:original});
  const source = await alice.get('sources',submitted.jobs[0].sourceId);
  const result = await stageArticlePromptProposals(alice,source.id,{sourceHash:source.contentHash,sections:[{
    number:1,title:'鼠标悬停',category:'鼠标交互效果',body:'鼠标悬停时平滑放大卡片。',
    prompt:'为卡片添加悬停放大效果。',details:'保持平滑。',tags:['交互'],
  }]});
  return {alice,bob,source,proposalId:result.ids[0],original};
}

function modelResponse(drafts,requests) {
  return {AI_API_KEY:'test-only',AI_MODEL:'test-model',modelFetch:async (_url,options)=>{
    requests.push(JSON.parse(options.body));
    return Response.json({model:'test-model',choices:[{message:{content:JSON.stringify({drafts})}}],
      usage:{prompt_tokens:30,completion_tokens:20,total_tokens:50}});
  }};
}

test('redo uses the selected snapshot and keeps the original proposal pending until the user stages a replacement',async t=>{
  const {alice,bob,source,proposalId,original} = await setup(t);
  const requests = [];
  const quote = '悬停时平滑放大卡片';
  const start = original.indexOf('鼠标悬停');
  const end = original.indexOf('。',start)+1;
  const env = modelResponse([{quote,title:'悬停缩放',category:'鼠标交互效果',prompt:'请为卡片添加平滑缩放效果。',details:'注意运动幅度。'}],requests);
  const before = await alice.get('proposals',proposalId);
  const preview = await redoArticlePromptDrafts(alice,proposalId,env,{start,end,scope:'nearby',instructions:'尊重减少动效'},undefined);
  assert.equal(preview.sourceId,source.id);
  assert.equal(preview.sourceHash,source.contentHash);
  assert.equal(preview.replaceId,proposalId);
  assert.equal(preview.drafts[0].body,quote);
  assert.equal(preview.drafts[0].number,1);
  assert.equal(preview.drafts[0].origin,'AI 整理');
  assert.deepEqual(await alice.get('proposals',proposalId),before);
  const usage = await alice.get('usage',preview.requestId);
  assert.equal(usage.kind,'article-redo');
  assert.equal(usage.sourceHash,source.contentHash);
  assert.equal(usage.proposalId,proposalId);
  assert.equal(usage.scope,'nearby');
  assert.deepEqual(usage.selection,{start,end});
  assert.equal(usage.instructions,'尊重减少动效');
  assert.equal(usage.imagesRequested,false);
  assert.equal(usage.imagesUsed,0);
  const input = requests[0].messages[1].content;
  assert.match(input,/前文说明/);
  assert.match(input,/后文补充/);
  assert.match(input,/尊重减少动效/);
  await assert.rejects(()=>redoArticlePromptDrafts(bob,proposalId,env,{start,end},undefined),{status:404});
  const staged = await stageArticlePromptProposals(alice,source.id,{sourceHash:preview.sourceHash,sections:preview.drafts,
    replaceId:proposalId,requestId:preview.requestId});
  assert.equal(staged.created,1);
  assert.equal((await alice.get('proposals',proposalId)).status,'rejected');
  assert.equal((await alice.get('proposals',staged.ids[0])).status,'pending');
  assert.equal((await alice.get('proposals',staged.ids[0])).section.redoRequestId,preview.requestId);
});

test('redo rejects invented evidence and invalid ranges without changing the original proposal',async t=>{
  const {alice,source,proposalId,original} = await setup(t);
  const requests = [];
  const env = modelResponse([{quote:'文章不存在的引文',title:'标题',prompt:'一条指令'}],requests);
  const originalProposal = await alice.get('proposals',proposalId);
  await assert.rejects(()=>redoArticlePromptDrafts(alice,proposalId,env,{scope:'selected'},undefined),{status:502});
  assert.deepEqual(await alice.get('proposals',proposalId),originalProposal);
  await assert.rejects(()=>redoArticlePromptDrafts(alice,proposalId,env,{start:0,end:original.length+1},undefined),{status:400});
  await alice.mutate(async()=>({ops:[alice.put('sources',{...source,contentHash:'changed'})]}));
  await assert.rejects(()=>redoArticlePromptDrafts(alice,proposalId,env,{scope:'selected'},undefined),{status:409});
});

test('review escapes article and proposal content while exposing labelled range and redo controls',()=>{
  const html = renderArticleReview({
    proposal:{id:'p1',status:'pending',section:{excerpt:'<script>x</script>',offset:0,origin:'原文'},
      draft:{title:'<危险标题>',body:'<执行内容>'}},
    source:{title:'文章',text:'<script>x</script>',url:'javascript:alert(1)',files:[]},
  });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('javascript:alert'));
  assert.match(html,/&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(html,/<label class="article-review-label" for="review-source-text">/);
  assert.match(html,/id="article-redo-form"/);
});
