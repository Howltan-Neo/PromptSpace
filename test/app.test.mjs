import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '../src/app.mjs';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { seed } from '../src/seed.mjs';

const schema=readFileSync(new URL('../drizzle/0000_workspace.sql',import.meta.url),'utf8');

function start(context,env={},publicDemo=false) {
  const sql=new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON;');
  sql.exec(schema);
  sql.exec(readFileSync(new URL('../drizzle/0002_saved_links.sql',import.meta.url),'utf8'));
  sql.exec(readFileSync(new URL('../drizzle/0003_studio.sql',import.meta.url),'utf8'));
  context.after(()=>sql.close());
  const tasks=[];
  const db=sqliteAdapter(sql);
  const initialized=new Set();
  const server=createApplication({
    db, identify:request=>request.headers.get('user'),
    env, hosted:true, publicDemo, schedule:task=>tasks.push(task),
  });
  async function request(path,method='GET',body,owner='Alice',headers={}) {
    if (owner && !initialized.has(owner)) {
      initialized.add(owner);
      await seed(createStore(db,owner),{fixtures:true});
    }
    const response=await server(new Request('https://promptspace.test/api'+path, {
      method,headers:{ ...(owner?{user:owner}:{}), ...(body===undefined?{}:{'Content-Type':'application/json'}), ...headers },
      body:body===undefined?undefined:JSON.stringify(body),
    }));
    return {status:response.status, data:await response.json()};
  }
  async function settle() {
    while(tasks.length) await Promise.all(tasks.splice(0));
  }
  return {request,settle,db};
}

test('recent call cleanup preserves monthly totals and other workspaces',async t=>{
  const {request,db}=start(t);
  const month=new Date().toISOString().slice(0,7);
  for (const owner of ['Alice','Bob']) {
    await request('/state','GET',undefined,owner);
    const store=createStore(db,owner);
    await store.mutate(async()=>({ops:[store.put('usage',{id:'fixture',kind:'assistant',createdAt:`${month}-01T00:00:00.000Z`,usage:{total_tokens:13}})]}));
  }
  assert.equal((await request('/usage?month='+month)).data.entries.length,1);
  assert.equal((await request('/settings','PATCH',{clearRecentUsage:true})).status,200);
  const {data}=await request('/usage?month='+month);
  assert.deepEqual([data.entries.length,data.tokens,data.requests],[0,13,1]);
  assert.equal((await request('/usage?month='+month,'GET',undefined,'Bob')).data.entries.length,1);
});

test('profile activity cleanup preserves audit records and saves the cutoff per workspace',async t=>{
  const {request}=start(t,{},true);
  await request('/assets','POST',{title:'审计记录保留'});
  const before=(await request('/state')).data.audit;
  assert.ok(before.length);
  const result=await request('/settings','PATCH',{clearProfileActivity:true});
  assert.equal(result.status,200);
  const after=(await request('/state')).data;
  const cutoff=after.settings.profileActivityClearedAt;
  assert.equal(cutoff,result.data.profileActivityClearedAt);
  assert.ok(Number.isFinite(Date.parse(cutoff)));
  assert.ok(before.every(item=>after.audit.some(record=>record.id===item.id && record.createdAt<=cutoff)));
  assert.ok(after.audit.some(item=>item.action==='profile.activity.clear'));
  assert.equal((await request('/state','GET',undefined,'Bob')).data.settings.profileActivityClearedAt,undefined);
  assert.equal((await request('/settings','PATCH',{clearProfileActivity:true},null)).status,401);
});

test('workspace revision reflects edits with unchanged asset counts and is owner scoped',async t=>{
  const {request}=start(t,{},true);
  const {data:asset}=await request('/assets','POST',{title:'封面原名',body:'正文',cover:'/media/canyon.webp'});
  const before=(await request('/state')).data;
  const otherBefore=(await request('/workspace-revision','GET',undefined,'Bob')).data.revision;
  const saved=await request('/assets/'+asset.id,'PATCH',{title:'封面新名',baseVersionId:asset.versionId});
  assert.equal(saved.status,200);
  const {data:{revision}}=await request('/workspace-revision');
  const after=(await request('/state')).data;
  assert.ok(revision>before.revision);
  assert.equal(after.revision,revision);
  assert.equal(after.stats.assetCount,before.stats.assetCount);
  assert.equal((await request('/workspace-revision','GET',undefined,'Bob')).data.revision,otherBefore);
  assert.equal((await request('/workspace-revision','GET',undefined,null)).status,401);
});

test('anonymous gallery opens without login and cannot read a private asset or mutate data',async t=>{
  const {request}=start(t,{},true);
  const {data:asset}=await request('/assets','POST',{title:'个人私有资产',body:'访客看不到'});
  const gallery=await request('/state','GET',undefined,null);
  assert.equal(gallery.status,200);
  assert.equal(gallery.data.capabilities.guest,true);
  assert.deepEqual(gallery.data.assets,[]);
  assert.equal(gallery.data.stats.promptCount,0);
  assert.equal((await request('/assets/'+asset.id,'GET',undefined,null)).status,404);
  assert.equal((await request('/assets','POST',{title:'匿名写入'},null)).status,401);
  assert.equal((await request('/backup','GET',undefined,null)).status,401);
  assert.equal((await request('/session','GET',undefined,null)).status,401);
});

test('workspace access, scoped assets, shared transactions, and permanent deletion retain exportable state',async t=>{
  const {request}=start(t);
  assert.equal((await request('/state','GET',undefined,null)).status,401);
  assert.equal((await request('/assets','POST',{title:'foreign'},'Alice',{origin:'https://other.test'})).status,403);
  const asset=(await request('/assets','POST',{title:'正文字段',body:'证据优先',category:'测试',tags:['严谨']})).data;
  assert.ok(asset.id);
  assert.equal((await request('/assets/'+asset.id,'GET',undefined,'Bob')).status,404);
  const changes=await Promise.all(['版本甲','版本乙'].map(body=>request('/assets/'+asset.id,'PATCH',{baseVersionId:asset.versionId,body})));
  assert.deepEqual(changes.map(item=>item.status).sort(),[200,409]);
  const versions=(await request('/assets/'+asset.id+'/versions')).data;
  assert.equal(versions.length,2);
  const comparison=(await request('/assets/'+asset.id+'/compare?from='+versions[1].id+'&to='+versions[0].id)).data;
  assert.deepEqual(comparison.diff[0].removed,['证据优先']);
  assert.equal(comparison.diff[0].added[0],versions[0].snapshot.body);
  const restored=(await request('/assets/'+asset.id+'/restore','POST',{versionId:asset.versionId,baseVersionId:versions[0].id})).data;
  assert.equal(restored.version,3);
  assert.equal(restored.body,'证据优先');
  assert.equal((await request('/assets/batch','POST',{ids:[asset.id],favorite:true,status:'trash'})).data.updated,1);
  assert.equal((await request('/assets/'+asset.id,'DELETE')).status,200);
  await request('/assets/modules','PATCH',{status:'trash'});
  assert.equal((await request('/assets/modules','DELETE')).status,200);
  const archive=(await request('/backup')).data;
  assert.equal(archive.tables.proposals[0].targetDeleted,true);
  assert.equal((await request('/import','POST',{format:'json',data:archive,replace:true})).status,200);
});

test('standalone favorite edits remain scoped, preserve the content version, and record both changes',async t=>{
  const {request}=start(t);
  const {data:asset}=await request('/assets','POST',{title:'收藏测试',body:'原始正文'});
  const path='/assets/'+asset.id;
  assert.equal((await request(path,'PATCH',{favorite:true},'Bob')).status,404);
  assert.equal((await request(path,'PATCH',{favorite:'true'})).status,400);
  for (const favorite of [true,false]) {
    const {status,data}=await request(path,'PATCH',{favorite});
    assert.equal(status,200);
    assert.deepEqual(data,{...asset,favorite});
    assert.equal((await request(path)).data.favorite,favorite);
  }
  assert.equal((await request(path+'/versions')).data.length,1);
  const {data:workspace}=await request('/state');
  assert.equal(workspace.audit.filter(event=>event.subject===asset.id && event.action==='asset.organize').length,2);
});

test('evidence, real diffs and partial approval produce immutable version, with old proposals blocked',async t=>{
  const {request}=start(t);
  const old=(await request('/proposals/demo-proposal')).data;
  assert.ok(old.diff.length);
  const decisions=Object.fromEntries(old.diff.map(chunk=>[chunk.id,false]));
  const preview=(await request('/proposals/demo-proposal/preview','POST',{decisions})).data;
  assert.equal(preview.draft.body,old.base.body);
  const result=(await request('/proposals/demo-proposal/approve','POST',{decisions})).data;
  assert.equal(result.asset.body,old.base.body);
  assert.equal(result.asset.version,2);
  assert.equal((await request('/proposals/demo-proposal/approve','POST',{})).status,409);
  const bobDraft=(await request('/proposals/demo-proposal','GET',undefined,'Bob')).data;
  await request('/assets/modules','PATCH',{baseVersionId:bobDraft.base.versionId,body:'新的正式版本'},'Bob');
  assert.equal((await request('/proposals/demo-proposal/approve','POST',{},'Bob')).status,409);
  assert.equal((await request('/assets/modules','GET',undefined,'Bob')).data.body,'新的正式版本');
});

test('queued content produces reviewed proposals through a test provider and powers semantic search',async t=>{
  const model=createServer(async (req,res)=>{
    const chunks=[];
    for await (const chunk of req) chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    const response=payload=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(payload));};
    if (req.url.endsWith('/embeddings')) return response({
      data:body.input.map((text,index)=>({index,embedding:/多代理|拆任务|并行|分工/.test(text)?[1,0,0]:[0,1,0]})),
      model:'embedding-test',usage:{total_tokens:8},
    });
    const prompt=body.messages[1].content.split('输入数据：')[0];
    const evidence='每个代理配置独立验收标准。';
    let content;
    if (prompt.includes('分析原始资料') || prompt.includes('searchQueries')) content=JSON.stringify({
      summary:'拆解多代理并行任务',searchQueries:['多代理任务拆解'],findings:[{point:'分工',evidence,classification:'原文'}],
    });
    else if (prompt.includes('基于分析')) content=JSON.stringify({proposals:[{
      kind:'update',targetId:'agents',reason:'补充验收记录',evidence:[{quote:evidence,kind:'原文'}],
      draft:{title:'多代理任务拆解与协作',type:'agent',category:'开发',summary:'给每个代理独立验收标准',body:'列出任务及验收标准。',tags:['任务规划']},
    }]});
    else content=JSON.stringify({decisions:[{index:0,approved:true,reason:'可核对'}]});
    response({choices:[{message:{content}}],model:'chat-test',usage:{total_tokens:13}});
  });
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  t.after(()=>model.close());
  const {request,settle}=start(t,{
    AI_BASE_URL:'http://127.0.0.1:'+model.address().port+'/v1',AI_API_KEY:'test-only',
    AI_MODEL:'chat-test',EMBEDDING_MODEL:'embedding-test',PROMPTSPACE_DEBUG:'1',
  });
  assert.equal((await request('/settings','PATCH',{allowAI:true})).status,200);
  const indexed = await request('/index','POST',{});
  assert.equal(indexed.status,200,JSON.stringify(indexed.data));
  assert.equal(indexed.data.updated,10);
  const semantic=(await request('/search?q='+encodeURIComponent('让 AI 自己拆任务')+'&mode=semantic')).data;
  assert.equal(semantic.semanticAvailable,true);
  assert.equal(semantic.results[0].asset.id,'agents');
  const {data:{jobs}}=await request('/capture','POST',{title:'多代理研究文章',text:'先拆题。每个代理配置独立验收标准。'});
  await request('/jobs/process','POST',{});
  const state=(await request('/state')).data;
  assert.equal(state.jobs.find(job=>job.id===jobs[0].id).state,'done',JSON.stringify(state.jobs[0]));
  const proposal=state.proposals.find(item=>!item.demo);
  assert.equal(proposal.targetId,'agents');
  assert.equal(proposal.status,'pending');
  const old=state.assets.find(item=>item.id==='agents');
  assert.equal(old.version,1);
  const approved=(await request('/proposals/'+proposal.id+'/approve','POST',{})).data;
  assert.equal(approved.asset.version,2);
  assert.equal((await request('/lab','POST',{})).status,404);
  await settle();
  const archive=(await request('/backup')).data;
  assert.equal(archive.tables.usage.filter(item=>item.kind==='ingestion').length,3);
  assert.equal(archive.tables.source_snapshots.length,1);
  assert.ok(!JSON.stringify(archive).includes('test-only'));
});

test('article-only capture archives cached text and deduplicates private illustrations without a model',async t=>{
  const {request,settle}=start(t);
  const url='https://mp.weixin.qq.com/s?__biz=demo&mid=1&idx=1&sn=demo';
  const submitted=await request('/capture','POST',{urls:[url],articleOnly:true});
  assert.equal(submitted.status,202);
  await settle();
  const job=submitted.data.jobs[0];
  const body='## 4. 交互示例\n\n需要保存的文章正文。';
  const input={urls:[url],title:'交互读物',text:body,articleOnly:true};
  const supplement=await request('/capture','POST',input);
  assert.equal(supplement.data.jobs[0].id,job.id);
  await settle();
  assert.equal((await request('/capture','POST',input)).data.jobs[0].id,job.id);
  const {data:state}=await request('/state');
  assert.equal(state.jobs.find(item=>item.id===job.id).state,'done');
  const saved=state.assets.filter(asset=>asset.sourceIds.includes(job.sourceId));
  assert.equal(saved.length,1);
  assert.equal(saved[0].type,'article');
  assert.equal(saved[0].body,body);
  assert.ok(saved[0].collectionIds.includes(state.collections.find(folder=>folder.name==='文章库').id));
  assert.equal((await request('/backup')).data.tables.usage.length,0);
  const correctedUrl=url+'&scene=24#rd';
  const sourceRoute='/sources/'+job.sourceId;
  assert.equal((await request(sourceRoute+'/save','POST',{library:true,originalUrl:correctedUrl})).status,200);
  assert.equal((await request(sourceRoute)).data.url,correctedUrl);
  assert.equal((await request(sourceRoute+'/save','POST',{library:true,originalUrl:url.replace('mid=1','mid=2')})).status,400);

  const {id,versionId}=saved[0];
  const file={name:'test.png',type:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6n0AAAAASUVORK5CYII='};
  const illustration={sourceId:job.sourceId,baseVersionId:versionId,entry:4,caption:'交互演示',file};
  const route='/assets/'+id+'/illustration';
  assert.equal((await request(route,'POST',illustration,'Bob')).status,404);
  const attached=await request(route,'POST',illustration);
  assert.equal(attached.status,200);
  assert.match(attached.data.cover,/^\/api\/files\//);
  assert.equal((await request(route,'POST',illustration)).data.versionId,attached.data.versionId);
  const {data:source}=await request('/sources/'+job.sourceId);
  assert.equal(source.files.length,1);
  assert.equal(source.files[0].entry,4);
  assert.equal((await request('/files/'+source.files[0].id,'GET',undefined,'Bob')).status,404);
});

test('article archive links an original image and exactly one reusable card per source entry',async t=>{
  const {request,settle}=start(t);
  const body='词条说明。\n\nPROMPT示例\n按规则编排卡片。';
  const submission=await request('/capture','POST',{title:'资料词典',text:body,articleOnly:true});
  await settle();
  const sourceId=submission.data.jobs[0].sourceId;
  const source='/sources/'+sourceId;
  const image={order:1,entry:1,caption:'编排示例',file:{name:'test.png',type:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6n0AAAAASUVORK5CYII='}};
  assert.equal((await request(source+'/figures','POST',image,'Bob')).status,404);
  const figure=await request(source+'/figures','POST',image);
  assert.equal(figure.status,200);
  assert.equal(figure.data.kind,'original');
  const payload={collectionName:'词典条目',sections:[{number:1,title:'布局',body,category:'结构',tags:['卡片']}]};
  assert.deepEqual((await request(source+'/sections','POST',payload)).data,{created:1,existing:0});
  assert.deepEqual((await request(source+'/sections','POST',payload)).data,{created:0,existing:1});
  assert.equal((await request(source+'/sections','POST',{...payload,sections:[{...payload.sections[0],number:2,body:'未出现在文章中的正文'}]})).status,400);
  const {data:state}=await request('/state');
  const cards=state.assets.filter(asset=>asset.sourceIds.includes(sourceId)&&asset.sourceEntry);
  assert.equal(cards.length,1);
  assert.equal(cards[0].cover,'/api/files/'+figure.data.id);
  assert.equal(cards[0].body,'按规则编排卡片。');
  assert.equal(cards[0].details,'词条说明。');
  assert.equal((await request(source)).data.text,body);
  assert.ok(cards[0].collectionIds.includes(state.collections.find(folder=>folder.name==='词典条目').id));
});

test('capture stores real media references and reports unconfigured analysis, with safe cancellation and retry',async t=>{
  const {request,settle}=start(t);
  const submitted=(await request('/capture','POST',{title:'个人短文',text:'个人内容',urls:['https://example.org/read?utm_source=test']})).data;
  await settle();
  const state=(await request('/state')).data;
  const job=state.jobs.find(item=>item.id===submitted.jobs[0].id);
  assert.equal(job.state,'waiting');
  const source=(await request('/sources/'+job.sourceId)).data;
  assert.equal(source.canonicalUrl,'https://example.org/read');
  assert.equal(source.text,'个人内容');
  const createArticle = await request('/sources/'+source.id+'/save','POST',{});
  assert.equal(createArticle.status,201);
  assert.equal(createArticle.data.asset.body,'个人内容');
  assert.deepEqual(createArticle.data.asset.sourceIds,[source.id]);
  assert.equal((await request('/sources/'+source.id+'/save','POST',{})).status,200);
  const afterArchive=(await request('/state')).data.stats;
  assert.equal(afterArchive.promptCount,state.stats.promptCount);
  assert.equal(afterArchive.assetCount,state.stats.assetCount+1);
  const articlePath='/assets/'+createArticle.data.asset.id;
  assert.equal((await request(articlePath,'PATCH',{status:'trash'})).status,200);
  assert.equal((await request('/state')).data.stats.assetCount,state.stats.assetCount);
  assert.equal((await request(articlePath,'PATCH',{status:'active'})).status,200);
  assert.equal((await request('/state')).data.stats.assetCount,afterArchive.assetCount);
  await request('/jobs/'+job.id+'/cancel','POST',{});
  assert.equal((await request('/jobs/'+job.id+'/retry','POST',{text:'补充正文'})).status,200);
  await settle();
  const archive=(await request('/backup')).data;
  assert.equal(archive.tables.source_snapshots.filter(item=>item.sourceId===source.id).length,2);
});
