import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseHTML } from 'linkedom';
import { createStore, hash, sqliteAdapter } from '../src/store.mjs';
import { captureRuleRoute, captureWithRules, retainNativeCaptureCandidate } from '../src/capture-rules.mjs';
import { extractDocumentBlocks, readCaptureMetadata, validateSelector } from '../src/capture-document.mjs';
import { prepareCapturedArchive } from '../src/capture-archive.mjs';
import { readFileBytes } from '../src/source-media.mjs';
import { renderArticleReading } from '../web/articles.js';
import http from 'node:http';
import dns from 'node:dns/promises';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { captureLocal } from '../src/local-capture.mjs';
import { createApplication } from '../src/app.mjs';

function workspace(t) {
  const database = new DatabaseSync(':memory:');
  database.exec('PRAGMA foreign_keys=ON');
  for (const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort()) {
    database.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
  }
  t.after(()=>database.close());
  const db = sqliteAdapter(database);
  return [createStore(db,'owner-a'),createStore(db,'owner-b')];
}

test('a reusable Cloud suggestion stays disabled and requires two distinct native tests',async t=>{
  const [store]=workspace(t);
  const first=await retainNativeCaptureCandidate(store,'https://example.com/docs/first','main article');
  await retainNativeCaptureCandidate(store,'https://example.com/docs/another','article');
  const rules=(await captureRuleRoute({store,method:'GET'})).rules;
  assert.equal(rules.length,1);
  assert.equal(rules[0].id,first);
  assert.equal(rules[0].enabled,false);
  assert.equal(rules[0].versions[0].rule.engine,undefined);
  await assert.rejects(()=>captureRuleRoute({store,key:first,action:'activate',method:'POST',
    input:{versionId:rules[0].versions[0].id}}),/两个不同页面/);
  for (const slug of ['first','another']) {
    const tested=await captureRuleRoute({store,key:first,action:'test',method:'POST',
      input:{url:'https://example.com/docs/'+slug},capture:async (_url,options)=>{
        assert.equal(options.noCloud,true);
        assert.equal(options.nativeOnly,true);
        return {title:'可读原文',text:'文章正文。'.repeat(24)};
      }});
    assert.equal(tested.record.ok,true);
  }
  const active=await captureRuleRoute({store,key:first,action:'activate',method:'POST',
    input:{versionId:rules[0].versions[0].id}});
  assert.equal(active.enabled,true);
});

test('declarative rules are owner-scoped, tested before activation, match paths and fall back on failure',async t=>{
  const [a,b] = workspace(t);
  const invoke = (store,options)=>captureRuleRoute({store,...options});
  const created = await invoke(a,{method:'POST',input:{name:'博客',domain:'example.com',pathPrefix:'/blog',
    category:'文章博客',rule:{contentSelector:'article .content'}}});
  assert.deepEqual((await invoke(b,{method:'GET'})).rules,[]);
  await assert.rejects(()=>invoke(b,{method:'GET',key:created.id}),/找不到/);
  await assert.rejects(()=>invoke(a,{method:'POST',key:created.id,action:'activate',
    input:{versionId:created.versions[0].id}}),/请先/);
  const captures = [];
  const capture = async (url,options)=>{
    captures.push({url,rule:options.rule});
    if (url.includes('failed') && options.rule) throw new Error('选择器失效');
    return {title:'测试文章',text:'文章正文。'.repeat(30),media:[]};
  };
  const tested = await invoke(a,{method:'POST',key:created.id,action:'test',input:{url:'https://example.com/blog/one'},capture});
  assert.equal(tested.record.ok,true);
  await invoke(a,{method:'POST',key:created.id,action:'activate',input:{versionId:created.versions[0].id}});
  const used = await captureWithRules(a,capture,'https://example.com/blog/two');
  assert.equal(used.captureRule.id,created.id);
  await captureWithRules(a,capture,'https://example.com/blogged');
  assert.equal(captures.at(-1).rule,undefined);
  const failed = await captureWithRules(a,capture,'https://example.com/blog/failed');
  assert.equal(failed.failedRuleId,created.id);
  assert.equal(captures.at(-1).rule,undefined);
  const refreshed = await invoke(a,{method:'GET',key:created.id});
  assert.equal(refreshed.stats.tests,3);
  assert.equal(refreshed.stats.success,2);
});

test('only bounded static selectors are accepted and metadata links retain author attribution',()=>{
  for (const value of [':has(body)','div,script','img[src^="https"]','a[href*=x]','div > > p','div[style*=x]']) {
    assert.throws(()=>validateSelector(value,true));
  }
  assert.equal(validateSelector('main > article .body',true),'main > article .body');
  const {document} = parseHTML('<html><head><title>页面</title><script type="application/ld+json">'+
    JSON.stringify({'@type':'Article',author:{name:'作者',url:'/author'}})+'</script></head><body><article>'+
    '<h1>标题</h1><p>图前 <img src="/a.gif" alt="示意"> 图后</p><pre>const x = 1;</pre><blockquote>引用</blockquote>'+
    '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table></article></body></html>');
  const metadata = readCaptureMetadata(document,'https://example.com/story');
  assert.equal(metadata.author,'作者');
  assert.equal(metadata.authorUrl,'https://example.com/author');
  const blocks = extractDocumentBlocks(document.querySelector('article'),'https://example.com/story');
  assert.deepEqual(blocks.map(item=>item.kind),['text','text','image','text','text','text','text']);
  assert.equal(blocks[2].url,'https://example.com/a.gif');
  assert.equal(blocks[4].text,'```\nconst x = 1;\n```');
  assert.match(blocks[6].text,/A \| B\n1 \| 2/);
});

test('AI rule suggestions are inert until tested on two matching pages',async t=>{
  const [store] = workspace(t);
  await store.mutate(async()=>({ops:[store.put('settings',{id:'workspace',allowAI:true,chatModel:'fake-model'})]}));
  const call = options=>captureRuleRoute({store,...options});
  const created = await call({method:'POST',input:{name:'文章',domain:'example.com',pathPrefix:'/posts',
    rule:{contentSelector:'main'}}});
  const env = {AI_API_KEY:'fake-only-in-test',AI_MODEL:'fake-model',
    modelFetch:async()=>new Response(JSON.stringify({model:'fake-model',choices:[{message:{content:
      JSON.stringify({contentSelector:'article .text',titleSelector:'h1',authorSelector:'',dateSelector:''})}}],
      usage:{total_tokens:12}}),{headers:{'Content-Type':'application/json'}})};
  const suggestion = await call({method:'POST',key:created.id,action:'repair',
    input:{url:'https://example.com/posts/one',reason:'缺少正文'},env,
    inspectStructure:async()=>[{tag:'article',classes:['text'],textLength:200}]});
  assert.equal(suggestion.mode,'ai');
  const capture = async()=>({title:'文章',text:'正文'.repeat(70),media:[]});
  await call({method:'POST',key:created.id,action:'test',capture,
    input:{versionId:suggestion.id,url:'https://example.com/posts/one'}});
  await assert.rejects(()=>call({method:'POST',key:created.id,action:'activate',input:{versionId:suggestion.id}}),/两个不同页面/);
  await call({method:'POST',key:created.id,action:'test',capture,
    input:{versionId:suggestion.id,url:'https://example.com/posts/two'}});
  const active = await call({method:'POST',key:created.id,action:'activate',input:{versionId:suggestion.id}});
  assert.equal(active.activeVersion,suggestion.id);
  assert.equal((await store.all('usage'))[0].usage.total_tokens,12);
});

test('archive retains exact GIF, ordered placement and a missing image marker without a remote resource',async t=>{
  const [store] = workspace(t);
  const text='开头\n\n中间\n\n[图片缺失：另一张，请查看原文]\n\n结尾';
  const source={id:'source',title:'文章',url:'https://example.com/article',canonicalUrl:'https://example.com/article',text:'',files:[],createdAt:new Date().toISOString()};
  await store.mutate(async()=>({ops:[store.put('sources',source,true)]}));
  const data='R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const contentHash=await hash(text);
  const capture={...source,text,contentHash,completeness:'图文待核对',media:[
    {order:1,type:'image/gif',data,size:42,caption:'动图'},
    {order:2,missing:true,caption:'另一张',reason:'无法获取'},
  ],contentBlocks:[{kind:'p',start:0,end:2},{kind:'image',start:4,end:4,order:1},
    {kind:'image-missing',start:text.indexOf('[图片'),end:text.indexOf(']')+1,order:2}],
  articleLayout:{version:1,baseText:text,placements:[{order:1,offset:4}]}};
  await store.mutate(async()=>{
    const archived=await prepareCapturedArchive(store,source,capture);
    return {ops:archived.ops};
  });
  const stored = await store.get('sources','source');
  assert.equal(stored.media,undefined);
  assert.equal(stored.files.length,1);
  const bytes=await readFileBytes(store,await store.get('files',stored.files[0].id));
  assert.equal(Buffer.from(bytes).toString('base64'),data);
  const html=renderArticleReading({id:'asset',title:'文章',type:'article',sourceIds:['source'],body:text},[stored]);
  assert.ok(html.indexOf('开头')<html.indexOf('/api/files/'));
  assert.ok(html.indexOf('/api/files/')<html.indexOf('中间'));
  assert.match(html,/图片缺失：另一张/);
  assert.ok(!html.includes('src="https://example.com/'));
  assert.equal(stored.contentBlocks[1].order,1);
});

test('local HTTP capture keeps downloaded image and missing image in article order',async t=>{
  const oldLookup = dns.lookup;
  const oldRequest = http.request;
  t.after(()=>{dns.lookup=oldLookup;http.request=oldRequest;});
  dns.lookup = async()=>[{address:'93.184.216.34',family:4}];
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  const html = '<html><head><title>图文文章</title><meta name="author" content="作者"></head><body><main><article><h1>图文文章</h1>'+
    '<p>开头'+('这是一段文章内容。'.repeat(90))+'</p><figure><img src="/first.gif" alt="动图"><figcaption>动图</figcaption></figure>'+
    '<p>图像之后的文字。</p><img src="/missing.gif" alt="缺失图"><p>最后一段。</p></article></main></body></html>';
  http.request = (url,options,callback)=>{
    const request = new EventEmitter();
    request.end = ()=>queueMicrotask(()=>{
      const status = url.pathname==='/missing.gif' ? 404 : 200;
      const image = url.pathname==='/first.gif';
      const response = Readable.from([image ? gif : Buffer.from(html)]);
      response.statusCode = status;
      response.headers = {'content-type':image ? 'image/gif' : 'text/html; charset=utf-8'};
      callback(response);
    });
    return request;
  };
  const captured=await captureLocal('http://example.com/story');
  assert.equal(captured.author,'作者');
  assert.equal(captured.media.length,2);
  assert.equal(captured.media[0].data,gif.toString('base64'));
  assert.equal(captured.media[1].missing,true);
  assert.match(captured.text,/\[图片缺失：缺失图/);
  assert.ok(captured.articleLayout.placements[0].offset <= captured.text.indexOf('图像之后'));
  assert.ok(captured.text.indexOf('图像之后') < captured.text.indexOf('[图片缺失'));
  assert.ok(captured.text.indexOf('[图片缺失') < captured.text.indexOf('最后一段'));
});

test('article collection commits image, layout and source snapshot for the correct workspace',async t=>{
  const database = new DatabaseSync(':memory:');
  database.exec('PRAGMA foreign_keys=ON');
  for (const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort()) {
    database.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
  }
  t.after(()=>database.close());
  const body = '开头\n\n结尾';
  const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const capture = async()=>({title:'测试文章',text:body,platform:'example.com',completeness:'图文待逐项核对',
    contentHash:await hash(body),media:[{order:1,type:'image/gif',data:gif,caption:'动画'}],
    articleLayout:{version:1,baseText:body,placements:[{order:1,offset:4}]},
    contentBlocks:[{kind:'p',start:0,end:2},{kind:'image',start:4,end:4,order:1},{kind:'p',start:4,end:6}]});
  const tasks=[];
  const app = createApplication({db:sqliteAdapter(database),identify:req=>req.headers.get('user'),capture,schedule:promise=>tasks.push(promise)});
  async function request(path,method='GET',value,owner='A') {
    return app(new Request('http://localhost/api/'+path,{method,headers:{user:owner,...(value?{'content-type':'application/json'}:{})},
      ...(value ? {body:JSON.stringify(value)} : {})}));
  }
  const submission=await (await request('capture','POST',{urls:['https://example.com/story'],articleOnly:true})).json();
  while (tasks.length) await Promise.all(tasks.splice(0));
  const sourceId=submission.jobs[0].sourceId;
  const source=await (await request('sources/'+sourceId)).json();
  assert.equal(source.files.length,1);
  assert.equal(source.articleLayout.baseText,body);
  assert.equal((await request('files/'+source.files[0].id)).status,200);
  assert.equal((await request('files/'+source.files[0].id,'GET',undefined,'B')).status,404);
  const snapshots=await (await request('sources/'+sourceId+'/snapshots')).json();
  assert.equal(snapshots[0].files[0].id,source.files[0].id);
  const state=await (await request('state')).json();
  assert.equal(state.jobs.find(job=>job.sourceId===sourceId).state,'waiting');
  assert.equal(state.assets.find(asset=>asset.sourceArticleId===sourceId).body,body);
});
