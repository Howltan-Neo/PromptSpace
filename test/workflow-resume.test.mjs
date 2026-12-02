import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { seed } from '../src/seed.mjs';
import { intake, jobAction, runNext } from '../src/ingestion.mjs';

test('retry resumes a captured article from its verified snapshot and does not duplicate pending proposals',async t=>{
  const sql = new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  for (const name of ['0000_workspace','0002_saved_links','0003_studio']) {
    sql.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
  }
  const store = createStore(sqliteAdapter(sql),'owner');
  await seed(store);
  const {jobs:[job]} = await intake(store,{urls:['https://example.org/article'],articleOnly:true});
  let captures=0;
  const capture=async()=>{captures++;return {
    title:'采集正文',text:'## 01 卡片布局\n\n说明。\n\nPROMPT示例\n将内容整理为卡片。',
    platform:'网页',completeness:'已获取正文',
  };};
  await runNext(store,{},capture);
  const first = await store.get('jobs',job.id);
  assert.equal(first.state,'done');
  assert.equal(captures,1);
  await store.mutate(async()=>({ops:[store.put('jobs',{...first,state:'failed',stage:'analysis',
    autoOrganize:true,error:'上次提炼失败'})]}));
  const retry = await jobAction(store,job.id,'retry',{});
  assert.equal(retry.stage,'archive');
  assert.equal(retry.steps[0].reused,true);
  await runNext(store,{},capture);
  const resumed = await store.get('jobs',job.id);
  assert.equal(resumed.state,'done');
  assert.equal(captures,1);
  const proposals = await store.all('proposals',{source_id:job.sourceId});
  assert.ok(proposals.length>0,'原文中的 Prompt 应产生待审卡片');
  await jobAction(store,job.id,'retry',{});
  await runNext(store,{},capture);
  assert.equal(captures,1);
  assert.equal((await store.all('proposals',{source_id:job.sourceId})).length,proposals.length);
  assert.equal((await store.all('assets')).filter(item=>item.sourceArticleId===job.sourceId).length,1);
});

test('new user-supplied source text resets the saved capture checkpoint',async t=>{
  const sql = new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  for (const name of ['0000_workspace','0002_saved_links','0003_studio']) {
    sql.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
  }
  const store = createStore(sqliteAdapter(sql),'owner');
  await seed(store);
  const {jobs:[job]} = await intake(store,{text:'原始正文',articleOnly:true});
  const paused=await jobAction(store,job.id,'pause',{});
  assert.equal(paused.state,'paused');
  await runNext(store,{});
  assert.equal((await store.get('jobs',job.id)).state,'paused');
  await jobAction(store,job.id,'retry',{});
  await runNext(store,{});
  const retried=await jobAction(store,job.id,'retry',{text:'补充后的正文'});
  assert.equal(retried.stage,'capture');
  assert.equal(retried.resumeSourceHash,'');
  assert.equal((await store.get('sources',job.sourceId)).text,'补充后的正文');
});

test('workflow retry reuses validated stages and calls only the unfinished model stage',async t=>{
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  for(const name of ['0000_workspace','0002_saved_links','0003_studio']){
    sql.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
  }
  const store=createStore(sqliteAdapter(sql),'owner');
  await seed(store);
  await store.mutate(async()=>({ops:[store.put('settings',{...await store.get('settings','workspace'),allowAI:true})]}));
  const quote='列出要点，再逐项核对。';
  const {jobs:[job]}=await intake(store,{title:'测试',text:quote});
  const calls=[];
  const env={AI_API_KEY:'unit-only',AI_MODEL:'unit-model',modelFetch:async(_,options)=>{
    const command=JSON.parse(options.body).messages[1].content;
    const phase=command.startsWith('分析资料')?'analysis':command.startsWith('基于分析')?'proposal':'review';
    calls.push(phase);
    if(phase==='review' && calls.filter(item=>item==='review').length===1)return Response.json({},{status:503});
    const responses={
      analysis:{summary:'核对要点',searchQueries:['核对'],findings:[{point:'列表核对',evidence:quote,classification:'原文'}]},
      proposal:{proposals:[{kind:'create',reason:'整理来源方法',evidence:[{quote,kind:'原文'}],
        draft:{title:'核对要点',type:'prompt',category:'工作',body:quote}}]},
      review:{decisions:[{index:0,approved:true,reason:'原文一致'}]},
    };
    return Response.json({choices:[{message:{content:JSON.stringify(responses[phase])}}]});
  }};
  await runNext(store,env);
  assert.equal((await store.get('jobs',job.id)).state,'failed');
  await jobAction(store,job.id,'retry',{});
  await runNext(store,env);
  const completed=await store.get('jobs',job.id);
  assert.equal(completed.state,'done');
  assert.deepEqual(calls,['analysis','proposal','review','review']);
  assert.ok(completed.steps.some(item=>item.reused&&item.step==='analysis'));
  assert.ok(completed.steps.some(item=>item.reused&&item.step==='proposal'));
  assert.equal(completed.checkpoints,null);
  assert.equal((await store.all('proposals')).length,1);
});
