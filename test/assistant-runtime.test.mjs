import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { seed } from '../src/seed.mjs';
import { createAsset } from '../src/domain.mjs';
import { assistantRoute } from '../src/assistant-runtime.mjs';
import { invokeTool, toolDefinitions } from '../src/tool-registry.mjs';
import { intake } from '../src/ingestion.mjs';
import { saveSourceArticle } from '../src/source-library.mjs';

async function setup(t) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const name of ['0000_workspace','0002_saved_links','0003_studio']) {
    sql.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
  }
  t.after(()=>sql.close());
  const adapter = sqliteAdapter(sql);
  const alice = createStore(adapter,'alice');
  const bob = createStore(adapter,'bob');
  await seed(alice);
  await seed(bob);
  return {alice,bob};
}

async function enable(store) {
  await store.mutate(async()=>{
    const settings = await store.get('settings','workspace');
    return {ops:[store.put('settings',{...settings,allowAI:true})]};
  });
}

function providerFor(decision,requests=[]) {
  return {AI_API_KEY:'unit-test-key',AI_MODEL:'model',modelFetch:async (_url,options)=>{
    requests.push(JSON.parse(options.body));
    return Response.json({model:'model',choices:[{message:{content:JSON.stringify(decision)}}],
      usage:{prompt_tokens:12,completion_tokens:7,total_tokens:19}});
  }};
}

test('pasting only a tool URL in the assistant files it without a model request',async t=>{
  const {alice}=await setup(t);
  const jobs=[];
  const conversation=await assistantRoute({store:alice,method:'POST',input:{}});
  await assistantRoute({store:alice,key:conversation.id,action:'message',method:'POST',
    input:{text:'https://example.com/tools'},schedule:job=>jobs.push(job),inspect:async()=>({title:'在线工具'})});
  await Promise.all(jobs);
  const result=(await assistantRoute({store:alice,key:conversation.id,method:'GET'})).tasks[0];
  assert.equal(result.state,'done');
  assert.equal(result.result.links[0].href,'#websites');
  assert.equal((await alice.all('jobs')).length,0);
});

test('regenerating an ordinary reply keeps the original messages and disables tool calls',async t=>{
  const {alice}=await setup(t);
  await enable(alice);
  const jobs=[];
  const requests=[];
  const request=options=>assistantRoute({store:alice,env:providerFor({reply:'收到'},requests),
    schedule:job=>jobs.push(job),...options});
  const {id:key}=await request({method:'POST'});
  await request({key,method:'POST',action:'message',input:{text:'你好'}});
  await Promise.all(jobs.splice(0));
  const original=await request({key,method:'GET'});
  await request({key,method:'POST',action:'regenerate',input:{taskId:original.tasks[0].id}});
  await Promise.all(jobs.splice(0));
  const updated=await request({key,method:'GET'});
  assert.deepEqual(updated.messages.slice(0,2).map(message=>message.id),original.messages.map(message=>message.id));
  assert.deepEqual(updated.messages.map(message=>message.role),['user','assistant','assistant']);
  const modelInput=JSON.parse(requests.at(-1).messages.at(-1).content);
  assert.deepEqual(modelInput.tools,[]);
  await assert.rejects(request({key,method:'POST',action:'regenerate',input:{taskId:original.tasks[0].id}}),error=>error.status===409);
});

test('assistant displays actual streamed reply fragments and records the final reply once',async t=>{
  const {alice}=await setup(t);
  await enable(alice);
  const jobs=[];
  let writer;
  const encoder=new TextEncoder();
  const frame=(token,finish,usage)=>encoder.encode('data: '+JSON.stringify({model:'fixture-model',
    choices:[{delta:{content:token},finish_reason:finish}],usage})+'\r\n\r\n');
  const env={...providerFor({}),modelFetch:async (_url,options)=>{
    assert.equal(JSON.parse(options.body).stream,true);
    return new Response(new ReadableStream({start(controller){
      writer=controller;
      controller.enqueue(frame('{"reply":"逐步显示',null));
    }}),{headers:{'content-type':'text/event-stream; charset=utf-8'}});
  }};
  const request=options=>assistantRoute({store:alice,env,schedule:work=>jobs.push(work),...options});
  const {id:key}=await request({method:'POST'});
  await request({key,method:'POST',action:'message',input:{text:'流式验收'}});
  let current;
  for(let attempt=0;attempt<50;attempt++){
    current=await request({key,method:'GET'});
    if(current.tasks[0]?.partialReply)break;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.equal(current.tasks[0].partialReply,'逐步显示');
  assert.equal(current.messages.length,1);
  writer.enqueue(frame('结束"}','stop'));
  writer.enqueue(encoder.encode('data: '+JSON.stringify({choices:[],usage:{total_tokens:12}})+'\n\ndata: [DONE]\n\n'));
  writer.close();
  await Promise.all(jobs);
  const completed=await request({key,method:'GET'});
  assert.equal(completed.tasks[0].partialReply,'');
  assert.equal(completed.tasks[0].usage.total_tokens,12);
  assert.equal(completed.messages[1].text,'逐步显示结束');
  assert.equal(completed.messages.length,2);
});

test('assistant continues length-limited replies in one message and records both calls',async t=>{
  const {alice}=await setup(t);
  await enable(alice);
  const jobs=[];
  const calls=[];
  const first='开始。'+'甲'.repeat(12500);
  const env={...providerFor({}),modelFetch:async (_url,options)=>{
    calls.push(JSON.parse(options.body));
    const initial=calls.length===1;
    const content=initial ? '{"reply":"'+first : JSON.stringify({reply:'后半段完成。'});
    const event={choices:[{delta:{content},finish_reason:initial?'length':'stop'}],usage:{total_tokens:12}};
    return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`,{headers:{'content-type':'text/event-stream'}});
  }};
  const request=options=>assistantRoute({store:alice,env,schedule:work=>jobs.push(work),...options});
  const {id:key}=await request({method:'POST'});
  await request({key,method:'POST',action:'message',input:{text:'写一篇长文'}});
  await Promise.all(jobs);
  const result=await request({key,method:'GET'});
  assert.equal(calls.length,2);
  assert.equal(JSON.parse(calls[1].messages.at(-2).content).reply,first);
  assert.equal(result.tasks[0].usage.total_tokens,24);
  assert.equal(result.tasks[0].state,'done');
  assert.equal(result.messages.length,2);
  assert.equal(result.messages[1].text,first+'后半段完成。');
  await request({key,method:'POST',action:'message',input:{text:'继续第二轮'}});
  await Promise.all(jobs);
  const history=JSON.parse(calls[2].messages.at(-1).content).history;
  assert.equal(history.find(item=>item.role==='assistant').text,first+'后半段完成。');
  assert.equal((await request({key,method:'GET'})).messages.length,4);
});

test('interactive replies can stay attached to a scoped foreground request',async t=>{
  const {alice,bob}=await setup(t);
  await enable(alice);
  let finish;
  const response=new Promise(resolve=>{finish=resolve;});
  const env={...providerFor({}),modelFetch:()=>response};
  const request=options=>assistantRoute({store:alice,env,...options});
  const {id:key}=await request({method:'POST'});
  const {task}=await request({key,method:'POST',action:'message',input:{text:'连接测试',foreground:true}});
  assert.equal((await request({key,method:'GET'})).tasks[0].state,'queued');
  await assert.rejects(assistantRoute({store:bob,key,method:'POST',action:'run',input:{taskId:task.id}}),/找不到|不存在/);
  const stream=await request({key,method:'POST',action:'run',input:{taskId:task.id}});
  const reader=stream.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value),'\n');
  finish(Response.json({choices:[{message:{content:'{"reply":"回复完成"}'}}]}));
  assert.deepEqual(JSON.parse(new TextDecoder().decode((await reader.read()).value)),{processed:true});
  assert.equal((await reader.read()).done,true);
  assert.equal((await request({key,method:'GET'})).messages[1].text,'回复完成');
});

test('negotiated foreground stream delivers genuine reply text before the task completes',async t=>{
  const {alice}=await setup(t);
  await enable(alice);
  let upstream;
  const encoder=new TextEncoder();
  const delta=content=>encoder.encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
  const env={...providerFor({}),modelFetch:async()=>new Response(new ReadableStream({start(ctrl){
    upstream=ctrl;ctrl.enqueue(delta('{"reply":"首段👩🏽‍💻'));
  }}),{headers:{'content-type':'text/event-stream'}})};
  const request=options=>assistantRoute({store:alice,env,...options});
  const {id:key}=await request({method:'POST'});
  const {task}=await request({key,method:'POST',action:'message',input:{text:'增量测试',foreground:true}});
  const stream=await request({key,method:'POST',action:'run',input:{taskId:task.id,live:true}});
  assert.match(stream.headers.get('content-type'),/ndjson/);
  const reader=stream.body.getReader();
  await reader.read();
  const first=JSON.parse(new TextDecoder().decode((await reader.read()).value));
  assert.deepEqual(first,{type:'text',offset:0,text:'首段👩🏽‍💻'});
  assert.equal((await request({key,method:'GET'})).messages.length,1);
  upstream.enqueue(delta('末尾"}'));
  upstream.enqueue(encoder.encode('data: [DONE]\n\n'));
  upstream.close();
  let terminal;
  for (;;) {
    const {value,done}=await reader.read();
    if(done)break;
    terminal=JSON.parse(new TextDecoder().decode(value));
  }
  assert.equal(terminal.type,'done');
  assert.equal((await request({key,method:'GET'})).messages[1].text,'首段👩🏽‍💻末尾');
});

test('assistant accepts an attachment-only message once and leaves manual conversation titles intact',async t=>{
  const {alice,bob}=await setup(t);
  await enable(alice);
  const jobs=[];
  const requests=[];
  const request=options=>assistantRoute({store:alice,env:providerFor({reply:'收到资料'},requests),
    schedule:job=>jobs.push(job),...options});
  const first=await request({method:'POST'});
  const second=await request({method:'POST',input:{title:'我的会话'}});
  const key=first.id;
  const clientMessageId=crypto.randomUUID();
  const input={text:'',clientMessageId,attachments:[{name:'会议记录.md',text:'原始记录'}]};
  const accepted=await request({key,action:'message',method:'POST',input});
  const replay=await request({key,action:'message',method:'POST',input});
  assert.equal(replay.message.id,accepted.message.id);
  assert.equal(jobs.length,1);
  await assert.rejects(request({key,action:'message',method:'POST',input:{...input,text:'另外的内容'}}),error=>error.status===409);
  await request({key,method:'PATCH',input:{title:'手动标题'}});
  await Promise.all(jobs.splice(0));
  const conversation=await request({key,method:'GET'});
  assert.equal(conversation.conversation.title,'手动标题');
  assert.deepEqual(conversation.messages[0].attachments,[{name:'会议记录.md',type:'text/markdown'}]);
  assert.deepEqual(conversation.messages.map(item=>item.role),['user','assistant']);
  assert.equal(requests.length,1);
  assert.equal((await request({key:second.id,method:'GET'})).messages.length,0);
  await assert.rejects(assistantRoute({store:bob,key,method:'GET'}),error=>error.status===404);
});

test('assistant calls a scoped search tool, persists task, usage and notification, and isolates owners',async t=>{
  const {alice,bob} = await setup(t);
  await enable(alice);
  const own = await createAsset(alice,{title:'论文润色',type:'prompt',body:'润色文章。',tags:['写作']});
  await createAsset(bob,{title:'论文润色 私人',type:'prompt',body:'私人内容',tags:['写作']});
  const requests = [];
  const env = providerFor({tool:'search_assets',args:{query:'论文润色'}},requests);
  const jobs = [];
  const call = (store,args)=>assistantRoute({store,env,schedule:promise=>jobs.push(promise),...args});
  const conversation = await call(alice,{method:'POST',input:{}});
  const submitted = await call(alice,{key:conversation.id,action:'message',method:'POST',input:{text:'找论文润色 Prompt'}});
  await Promise.all(jobs);
  const detail = await call(alice,{key:conversation.id,method:'GET'});
  assert.equal(detail.tasks[0].state,'done');
  assert.deepEqual(detail.tasks[0].result.links,[{label:'论文润色',href:'#library?asset='+own.id}]);
  assert.deepEqual(detail.messages.map(item=>item.role),['user','assistant']);
  assert.equal(detail.tasks[0].steps.length,3);
  assert.equal(detail.tasks[0].usage.total_tokens,38);
  assert.equal((await alice.all('usage'))[0].usage.total_tokens,19);
  assert.equal((await call(alice,{method:'GET'})).notifications.length,1);
  assert.equal((await call(bob,{method:'GET'})).conversations.length,0);
  await assert.rejects(()=>call(bob,{key:conversation.id,method:'GET'}),{status:404});
  assert.ok(!JSON.stringify(requests).includes('私人内容'));
  assert.equal(submitted.task.state,'queued');
});

test('a follow-up files the earlier GitHub Skill as a real review proposal',async t=>{
  const {alice,bob}=await setup(t);
  await enable(alice);
  const url='https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md';
  const quote='Create distinctive production-grade frontend interfaces.';
  const captureCalls=[];
  const jobs=[];
  const captured=async link=>{
    captureCalls.push(link);
    return {url:link,title:'frontend-design',text:quote,platform:'GitHub'};
  };
  const env={...providerFor({}),modelFetch:async (_endpoint, options)=>{
    const {messages}=JSON.parse(options.body);
    const entry=JSON.parse(messages.at(-1).content);
    const content=entry.message.includes('修改分类') ? {tool:'revise_review_draft',args:{category:'设计视觉',title:'前端界面设计'}} :
      entry.message.includes(url) ? {reply:'要收录这个 Skill 吗？'} :
      !entry.results.length ? {tool:'read_web_pages',args:{urls:entry.referenceUrls}} :
      {tool:'stage_link_asset',args:{url:entry.referenceUrls[0],type:'skill',title:'Frontend Design',
        summary:'用于设计高质量网页界面的 Skill。',details:'适用于需要明确风格与设计质量的前端任务。',
        body:quote,quote,tags:['前端','设计']}};
    return Response.json({model:'isolated-fixture',choices:[{message:{content:JSON.stringify(content)}}]});
  }};
  const request=options=>assistantRoute({store:alice,env,schedule:job=>jobs.push(job),capture:captured,...options});
  const {id:key}=await request({method:'POST'});
  await request({key,method:'POST',action:'message',input:{text:'我看到一个 Skill：'+url}});
  await Promise.all(jobs.splice(0));
  await request({key,method:'POST',action:'message',input:{text:'收藏到我的资产仓库里面，你负责写标题简介详情这些东西'}});
  await Promise.all(jobs.splice(0));
  const result=await request({key,method:'GET'});
  const [proposal]=await alice.all('proposals');
  assert.equal(proposal.status,'pending');
  assert.equal(proposal.draft.type,'skill');
  assert.equal(proposal.draft.title,'Frontend Design');
  assert.equal(result.tasks[1].result.links[0].href,'#review?proposal='+proposal.id);
  assert.equal((await alice.all('assets')).length,0);
  assert.equal((await bob.all('proposals')).length,0);
  assert.deepEqual(captureCalls,[url,url]);
  await request({key,method:'POST',action:'message',input:{text:'帮我修改分类为设计视觉，标题改成前端界面设计'}});
  await Promise.all(jobs.splice(0));
  const [revised]=await alice.all('proposals');
  assert.equal(revised.id,proposal.id);
  assert.equal(revised.status,'pending');
  assert.equal(revised.draft.title,'前端界面设计');
  assert.equal(revised.draft.category,'设计视觉');
  assert.deepEqual(revised.evidence,proposal.evidence);
  assert.equal((await alice.all('proposals')).length,1);
});

test('assistant can search then inspect an asset with bounded results and real links',async t=>{
  const {alice} = await setup(t);
  await enable(alice);
  const asset = await createAsset(alice,{title:'研究方法',type:'prompt',body:'阅读材料并列出证据。'});
  const calls = [];
  const responses = [{tool:'search_assets',args:{query:'研究方法'}},
    {tool:'get_asset',args:{id:asset.id}},{reply:'这条提示词适合梳理研究证据。'}];
  const env = {AI_API_KEY:'unit-test-key',AI_MODEL:'model',modelFetch:async (_url,options)=>{
    calls.push(JSON.parse(options.body));
    return Response.json({model:'model',choices:[{message:{content:JSON.stringify(responses.shift())}}],
      usage:{prompt_tokens:10,completion_tokens:3,total_tokens:13}});
  }};
  const jobs = [];
  const conversation = await assistantRoute({store:alice,method:'POST',input:{}});
  await assistantRoute({store:alice,key:conversation.id,action:'message',method:'POST',input:{text:'找研究方法并说明用途'},
    env,schedule:promise=>jobs.push(promise)});
  await Promise.all(jobs);
  const detail = await assistantRoute({store:alice,key:conversation.id,method:'GET'});
  assert.equal(detail.tasks[0].state,'done');
  assert.match(detail.messages.at(-1).text,/梳理研究证据/);
  assert.deepEqual(detail.messages.at(-1).links,[{label:'研究方法',href:'#library?asset='+asset.id}]);
  assert.equal(detail.tasks[0].usage.total_tokens,39);
  assert.equal(calls.length,3);
});

test('assistant receives explicit public-page results as untrusted evidence',async t=>{
  const {alice} = await setup(t);
  await enable(alice);
  const url = 'https://example.com/guide';
  const jobs = [];
  const calls = [];
  const decisions = [{tool:'read_web_pages',args:{urls:[url]}},{reply:'样例说明了如何配置服务。'}];
  const env = {...providerFor({reply:'完成'}),modelFetch:async (_target,options)=>{
    calls.push(JSON.parse(options.body));
    return Response.json({model:'model',choices:[{message:{content:JSON.stringify(decisions.shift())}}]});
  }};
  const capture = async input=>({url:input,title:'Guide',text:'网页配置说明',completeness:'待核对'});
  await assert.rejects(()=>invokeTool({store:alice,name:'read_web_pages',args:{urls:[url]},
    userText:'没有提供链接',capture}),{status:403});
  const conversation = await assistantRoute({store:alice,method:'POST',input:{}});
  await assistantRoute({store:alice,key:conversation.id,action:'message',method:'POST',
    input:{text:'请读 '+url},env,capture,schedule:job=>jobs.push(job)});
  await Promise.all(jobs);
  const evidence = JSON.parse(calls[1].messages[1].content).results[0];
  assert.equal(evidence.untrustedWebPages[0].url,url);
  assert.equal(evidence.untrustedWebPages[0].text,'网页配置说明');
});

test('a short public research task saves cited results without a second model call',async t=>{
  const {alice} = await setup(t);
  await enable(alice);
  t.mock.method(globalThis,'fetch',async url=>{
    if (url.startsWith('https://api.github.com/search/')) return Response.json({items:[
      {private:false,full_name:'project/example',description:'Public repository'},
    ]});
    if (url.startsWith('https://hn.algolia.com/')) return Response.json({hits:[{objectID:'123',title:'Public discussion'}]});
    return Response.json({encoding:'base64',content:btoa('Public README')});
  });
  const calls = [];
  const jobs = [];
  const env = providerFor({tool:'research_public_topics',args:{query:'Crawl4AI'}},calls);
  const conversation = await assistantRoute({store:alice,method:'POST',input:{}});
  await assistantRoute({store:alice,key:conversation.id,action:'message',method:'POST',
    input:{text:'研究 Crawl4AI，概要用一句话。'},env,schedule:job=>jobs.push(job)});
  await Promise.all(jobs);
  const result = (await assistantRoute({store:alice,key:conversation.id,method:'GET'})).tasks[0];
  assert.equal(result.state,'done');
  assert.equal(result.researchCheckpoint.outcome.data.sources.length,2);
  assert.equal(result.result.sources[0].excerpt,'Public README');
  assert.equal(calls.length,1);
});

test('a read-only summary of the current article uses one model request and a real source link',async t=>{
  const {alice}=await setup(t);
  await enable(alice);
  const article=await createAsset(alice,{title:'The archive',type:'article',body:'Provide a usable baseline before enhancements.'});
  const calls=[];
  const jobs=[];
  const env=providerFor({reply:'应在提供可用基础之后再增强。'},calls);
  const conversation=await assistantRoute({store:alice,method:'POST',input:{}});
  await assistantRoute({store:alice,key:conversation.id,action:'message',method:'POST',
    input:{text:'只总结当前文章，用一句中文。',context:{type:'article',id:article.id}},
    env,schedule:job=>jobs.push(job)});
  await Promise.all(jobs);
  const result=(await assistantRoute({store:alice,key:conversation.id,method:'GET'})).tasks[0];
  assert.equal(result.state,'done');
  assert.deepEqual(result.steps.map(step=>step.name),['阅读文章','总结文章']);
  assert.deepEqual(result.result.links,[{label:'The archive',href:'#articles?read='+article.id}]);
  assert.equal(calls.length,1);
  const input=JSON.parse(calls[0].messages[1].content);
  assert.notEqual(calls[0].stream,true);
  assert.match(input.results[0].article.excerpt,/usable baseline/);
  assert.equal(input.tools,undefined);
});

test('link classification saves a website and article extraction produces review proposals',async t=>{
  const {alice} = await setup(t);
  const website = await invokeTool({store:alice,name:'submit_url',args:{url:'https://example.com/tools'},
    userText:'收藏 https://example.com/tools',inspect:async()=>({title:'实用工具箱',description:'在线工具'})});
  assert.equal(website.data.kind,'website');
  assert.equal((await alice.all('saved_links'))[0].category,'常用工具');
  const intakeResult = await intake(alice,{title:'文章示例',text:'01 网格布局\n\n介绍布局。\n\nPROMPT示例\n请使用网格排列卡片。',articleOnly:true});
  const sourceId = intakeResult.jobs[0].sourceId;
  const article = await saveSourceArticle(alice,sourceId);
  const result = await invokeTool({store:alice,name:'analyze_article',args:{},context:{type:'article',id:article.asset.id},
    userText:'提取这篇文章的提示词'});
  assert.equal(result.data.proposalIds.length,1);
  const proposal = await alice.get('proposals',result.data.proposalIds[0]);
  assert.equal(proposal.status,'pending');
  assert.equal(proposal.draft.body,'请使用网格排列卡片。');
  assert.ok(result.links[0].href.startsWith('#review?proposal='));
});

test('assistant fails closed without a configured model, then retries with the same conversation',async t=>{
  const {alice} = await setup(t);
  await enable(alice);
  const jobs = [];
  const conversation = await assistantRoute({store:alice,method:'POST',input:{}});
  await assistantRoute({store:alice,key:conversation.id,action:'message',method:'POST',input:{text:'你好'},schedule:job=>jobs.push(job)});
  await Promise.all(jobs.splice(0));
  let detail = await assistantRoute({store:alice,key:conversation.id,method:'GET'});
  assert.equal(detail.tasks[0].state,'failed');
  assert.match(detail.tasks[0].error,/配置个人模型/);
  assert.equal(detail.messages.length,1);
  await assistantRoute({store:alice,key:conversation.id,action:'retry',method:'POST',
    env:providerFor({reply:'你好，有什么需要整理？'}),schedule:job=>jobs.push(job)});
  await Promise.all(jobs.splice(0));
  detail = await assistantRoute({store:alice,key:conversation.id,method:'GET'});
  assert.deepEqual(detail.tasks.map(task=>task.state),['failed','done']);
  assert.equal(detail.messages.at(-1).text,'你好，有什么需要整理？');
});

test('tool submission requires a user-provided URL and proposal approval preserves the base asset',async t=>{
  const {alice,bob} = await setup(t);
  const asset = await createAsset(alice,{title:'卡片',type:'prompt',body:'旧内容'});
  await alice.mutate(async()=>({ops:[alice.put('sources',{id:'source',title:'参考',url:'',canonicalUrl:null,
    text:'一段可以核查的原文。',contentHash:'hash',files:[],createdAt:new Date().toISOString()},true)]}));
  const tool = args=>invokeTool({store:alice,...args});
  await assert.rejects(()=>tool({name:'submit_url',args:{url:'https://example.com/'},userText:'请处理另一篇文章'}),{status:403});
  await assert.rejects(()=>tool({name:'submit_url',args:{url:'https://example.com/'},userText:'处理 https://example.com/other'}),{status:403});
  await assert.rejects(()=>tool({name:'submit_url',args:{url:'https://example.com/'},userText:'这个网站有什么功能 https://example.com/'}),{status:403});
  await assert.rejects(()=>tool({name:'submit_url',args:{url:'https://example.com/'},userText:'不要收藏 https://example.com/'}),{status:403});
  await assert.rejects(()=>invokeTool({store:bob,name:'get_asset',args:{id:asset.id}}),{status:404});
  await assert.rejects(()=>tool({name:'create_asset_proposal',args:{assetId:asset.id,sourceId:'source',quote:'伪造',reason:'修订',body:'新内容'}}),{status:400});
  const proposal = await tool({name:'create_asset_proposal',args:{assetId:asset.id,sourceId:'source',quote:'可以核查的原文',reason:'修订',body:'新内容'}});
  assert.equal((await alice.get('assets',asset.id)).body,'旧内容');
  assert.equal((await alice.get('proposals',proposal.data.proposalId)).baseVersionId,asset.versionId);
  assert.equal(toolDefinitions.find(item=>item.name==='create_asset_proposal').level,3);
  assert.equal(toolDefinitions.find(item=>item.name==='create_asset_proposal').risk,'approval');
});

test('asset tool exposes only executable prompt text and selects a requested source version',async t=>{
  const {alice} = await setup(t);
  const asset = await createAsset(alice,{title:'鼠标悬停',type:'prompt',body:'说明。\n\nPROMPT示例\n制作悬停效果。'});
  await alice.mutate(async()=>{
    const current = await alice.get('assets',asset.id);
    return {ops:[alice.put('assets',{...current,sourceIds:['one','two'],sourceEntry:1,
      promptVariants:[{sourceId:'two',entry:2,body:'制作另一种悬停效果。',details:'其他说明',summary:'',origin:'AI 整理'}]}),
      alice.put('sources',{id:'one',title:'第一篇',url:'',canonicalUrl:null,text:'来源一',files:[],createdAt:new Date().toISOString()},true),
      alice.put('sources',{id:'two',title:'第二篇',url:'',canonicalUrl:null,text:'来源二',files:[],createdAt:new Date().toISOString()},true)]};
  });
  const original = await invokeTool({store:alice,name:'get_asset',args:{id:asset.id}});
  assert.equal(original.data.body,'制作悬停效果。');
  assert.equal(original.data.details,'说明。');
  const selected = await invokeTool({store:alice,name:'get_asset',args:{id:asset.id,sourceId:'two',entry:2}});
  assert.equal(selected.data.body,'制作另一种悬停效果。');
  assert.equal(selected.data.details,'其他说明');
  await assert.rejects(()=>invokeTool({store:alice,name:'get_asset',args:{id:asset.id,sourceId:'two',entry:3}}),{status:404});
});

test('cancellation stops the current task and retains its conversation for retry',async t=>{
  const {alice} = await setup(t);
  await enable(alice);
  let pending;
  const started = new Promise(resolve=>{pending=resolve;});
  const env = {AI_API_KEY:'unit-test-key',AI_MODEL:'model',modelFetch:async (_url,{signal})=>{
    pending();
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}));
  }};
  const jobs = [];
  const conversation = await assistantRoute({store:alice,method:'POST',input:{}});
  await assistantRoute({store:alice,key:conversation.id,action:'message',method:'POST',input:{text:'正在执行'},
    env,schedule:job=>jobs.push(job)});
  await started;
  await assistantRoute({store:alice,key:conversation.id,action:'cancel',method:'POST'});
  await Promise.all(jobs);
  const detail = await assistantRoute({store:alice,key:conversation.id,method:'GET'});
  assert.equal(detail.tasks[0].state,'cancelled');
  assert.equal(detail.messages.length,1);
  assert.equal((await alice.all('usage')).length,0);
});
