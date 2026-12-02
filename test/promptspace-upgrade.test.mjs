import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '../src/app.mjs';
import { createHostedCapture } from '../src/hosted-capture.mjs';
import { createStore, sqliteAdapter } from '../src/store.mjs';
import { identifyMcpClient } from '../src/mcp.mjs';
import { meterModel } from '../src/model-budget.mjs';
import { promptContent, promptOptionAsset, sourcePromptOptions } from '../web/prompt-content.js';

function setup(t,options={}) {
  const sql=new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const migration of ['0000_workspace','0001_model_connections','0002_saved_links','0003_studio']) {
    sql.exec(readFileSync(new URL('../drizzle/'+migration+'.sql',import.meta.url),'utf8'));
  }
  t.after(()=>sql.close());
  const db=sqliteAdapter(sql);
  const running=[];
  const app=createApplication({db,hosted:true,publicDemo:true,identify:request=>request.headers.get('x-test-user'),
    schedule:work=>running.push(work),...options});
  async function call(path,method='GET',value,as='Alice',channel) {
    const response = await app(new Request('https://example.test'+path,{
      method,headers:{...(as ? {'x-test-user':as}:{}),...(value===undefined?{}:{'content-type':'application/json'})},
      ...(value===undefined?{}:{body:JSON.stringify(value)}),
    }),channel);
    return {status:response.status,data:response.status===202 && !response.headers.get('content-type') ? null : await response.json()};
  }
  return {call,db,store:createStore(db,'Alice'),settle:async()=>{while(running.length)await Promise.all(running.splice(0))}};
}

test('article drafts are reviewed, then attach two sources to one reusable prompt card',async t=>{
  const {call,settle}=setup(t);
  const createdSources=[];
  for (const [origin,title,command] of [
    ['https://mp.weixin.qq.com/s/example','鼠标悬停','让卡片在鼠标悬停时轻微抬升。'],
    ['https://www.xiaohongshu.com/explore/example','Hover Effect','让悬停状态显示描边。'],
  ]) {
    const capture=await call('/api/capture','POST',{urls:[origin],title:'文章来源 '+title,articleOnly:true,
      text:`01 ${title}\n\n效果介绍。\n\nPROMPT示例\n\n${command}\n\n使用说明：适合卡片。`});
    const sourceId=capture.data.jobs[0].sourceId;
    await settle();
    const proposals = await call('/api/sources/'+sourceId+'/prompt-drafts','POST',{});
    assert.equal(proposals.status,200,JSON.stringify(proposals.data));
    const section=proposals.data.drafts[0];
    assert.equal(section.prompt,command);
    assert.match(section.details,/使用说明/);
    const body={sections:[section],sourceHash:proposals.data.sourceHash};
    const request = ()=>call('/api/sources/'+sourceId+'/prompt-proposals','POST',body);
    const sent = await Promise.all([request(),request()]);
    assert.equal(sent.reduce((sum,reply)=>sum+reply.data.created,0),1);
    const id=sent[0].data.ids[0];
    assert.equal((await call('/api/proposals/'+id,'GET',undefined,'Bob')).status,404);
    assert.equal((await call('/api/proposals/'+id+'/approve','POST',{})).status,200);
    createdSources.push({sourceId,command});
  }
  const {data}=await call('/api/state');
  const assets=data.assets.filter(asset=>asset.type==='prompt');
  assert.equal(assets.length,1);
  const options=sourcePromptOptions(assets[0]);
  assert.equal(options.length,2);
  for (const {sourceId,command} of createdSources) {
    const choice=options.find(item=>item.sourceId===sourceId);
    assert.equal(promptContent(promptOptionAsset(assets[0],choice)).prompt,command);
  }
});

test('smart capture separates website, author and article without importing another workspace', async t=>{
  const {call,settle}=setup(t);
  const capture=await call('/api/capture','POST',{mode:'auto',urls:[
    'https://unsplash.com/?utm_source=test','https://github.com/example-user','https://mp.weixin.qq.com/s/example',
  ]});
  await settle();
  assert.equal(capture.status,202);
  assert.equal(capture.data.jobs.length,1);
  assert.equal(capture.data.jobs[0].captureMode,'smart');
  assert.equal(capture.data.savedLinks[0].category,'免费资源');
  assert.equal(capture.data.savedLinks[1].kind,'author');
  await call('/api/websites','POST',{url:'https://unsplash.com/'});
  assert.equal((await call('/api/state')).data.savedLinks.length,2);
  assert.equal((await call('/api/state','GET',undefined,'Bob')).data.savedLinks.length,0);
});

test('website icons are resolved from HTML and delivered only to the bookmark owner', async t=>{
  const fetched=[];
  const {inspectHosted,fetchHostedIcon}=createHostedCapture({fetchImpl:async url=>{
    fetched.push(url);
    return url.endsWith('/brand.svg') ? new Response('<svg xmlns="http://www.w3.org/2000/svg"/>',{headers:{'content-type':'image/svg+xml'}}) :
      new Response('<head><link rel="shortcut icon" href="/brand.svg"></head><body></body>',{headers:{'content-type':'text/html'}});
  }});
  const {call,db}=setup(t);
  const bookmark=await call('/api/websites','POST',{url:'https://aihot.news/daily?private=not-forwarded'});
  const app=createApplication({db,identify:request=>request.headers.get('x-test-user'),inspect:inspectHosted,downloadIcon:fetchHostedIcon});
  const request=user=>app(new Request('https://example.test/api/websites/'+bookmark.data.id+'/icon',{headers:{'x-test-user':user}}));
  assert.equal((await request('Bob')).status,404);
  assert.deepEqual(fetched,[]);
  const icon=await request('Alice');
  assert.equal(icon.status,200);
  assert.equal(icon.headers.get('content-type'),'image/svg+xml');
  assert.match(icon.headers.get('content-security-policy'),/sandbox/);
  assert.deepEqual(fetched,['https://aihot.news/daily','https://aihot.news/brand.svg']);
});

test('large public pages can supply a name and category from the HTML head without Cloud or AI',async t=>{
  const seen=[];
  let available=false;
  const html='<head><title>中国科学技术大学测速网站</title></head><body><h1>测速</h1></body>';
  const url='http://test.ustc.edu.cn/';
  const {inspectHosted}=createHostedCapture({fetchImpl:async target=>{
    seen.push(target);
    if(!available) return new Response(null,{status:503});
    return new Response(html,{headers:{'content-type':'text/html','content-length':String(2*1024*1024)}});
  }});
  const {call}=setup(t,{inspect:inspectHosted});
  const initial=(await call('/api/capture','POST',{mode:'auto',urls:[url]})).data;
  assert.equal(initial.savedLinks[0].needsName,true);
  available=true;
  seen.length=0;
  const route='/api/websites/'+initial.savedLinks[0].id+'/identify';
  assert.equal((await call(route,'POST',{},'Bob')).status,404);
  const {status,data}=await call(route,'POST',{});
  assert.equal(status,200);
  assert.equal(data.id,initial.savedLinks[0].id);
  assert.equal(data.title,'中国科学技术大学测速网站');
  assert.equal(data.category,'常用工具');
  assert.equal(data.needsName,undefined);
  assert.equal(initial.jobs.length,0);
  assert.deepEqual(seen,['https://test.ustc.edu.cn/','https://test.ustc.edu.cn/']);
});

test('a public diagramming site is identified by its supported HTML and brand without paying for AI',async t=>{
  const url='https://www.processon.com/';
  let visits=0;
  const {inspectHosted}=createHostedCapture({fetchImpl:async target=>{
    visits++;
    assert.equal(target,url);
    return new Response('<html><head><title>ProcessOn思维导图流程图-在线绘图</title><meta name="description" content="在线绘制流程图、思维导图并协作。"></head><body><h1>在线绘图</h1></body></html>',{headers:{'content-type':'text/html'}});
  }});
  const {call}=setup(t,{inspect:inspectHosted});
  const collected=await call('/api/capture','POST',{mode:'auto',urls:[url]});
  assert.deepEqual(collected.data.jobs,[]);
  assert.equal(collected.data.savedLinks[0].title,'ProcessOn');
  assert.equal(collected.data.savedLinks[0].category,'常用工具');
  assert.ok(collected.data.savedLinks[0].tags.includes('在线绘图'));
  const repeated=await call('/api/capture','POST',{mode:'auto',urls:[url+'?utm_source=repeat']});
  assert.equal(repeated.data.savedLinks[0].id,collected.data.savedLinks[0].id);
  assert.equal(visits,1);
});

test('public metadata access does not widen full-page capture, and notices skip a cookie paragraph',async t=>{
  const seen=[];
  const {inspectHosted,captureHosted}=createHostedCapture({fetchImpl:async target=>{
    seen.push(target);
    return new Response('<html><head><title>TinyPNG: Image Compressor</title></head><body><main><p>This site uses cookies to improve your experience.</p><p>Compress images and convert PNG files for use on the web.</p></main></body></html>',{headers:{'content-type':'text/html'}});
  }});
  const url='https://tinypng.com/';
  const result=await inspectHosted(url,{evidence:true});
  assert.match(result.description,/Compress images/);
  await assert.rejects(()=>inspectHosted(url+'login',{evidence:true}),/暂不支持/);
  await assert.rejects(()=>captureHosted(url),/暂不支持/);
  assert.deepEqual(seen,[url]);
});

test('approved site previews follow public HTML redirects and distinguish homepage schema from an article',async t=>{
  const source='https://pytorch.org/docs/stable/';
  const docs='https://docs.pytorch.org/docs/stable/index.html';
  const calls=[];
  const {inspectHosted}=createHostedCapture({fetchImpl:async target=>{
    calls.push(target);
    const html=target===source ? '<meta http-equiv="refresh" content="0;url='+docs+'"><title>Redirecting...</title>' :
      target===docs ? '<title>PyTorch documentation</title><meta name="description" content="Developer documentation"><main><input type="password"></main>' :
        '<title>Templates</title><meta property="og:type" content="article"><meta name="description" content="Free responsive website templates">';
    return new Response('<html><head>'+html+'</head></html>',{headers:{'content-type':'text/html'}});
  }});
  const {call}=setup(t,{inspect:inspectHosted});
  const results=(await call('/api/capture','POST',{mode:'auto',urls:[source,'https://html5up.net/']})).data;
  assert.deepEqual(results.jobs,[]);
  assert.equal(results.savedLinks[0].title,'PyTorch documentation');
  assert.equal(results.savedLinks[1].category,'组件与模板');
  assert.deepEqual(calls,[source,docs,'https://html5up.net/']);
});

test('a bookmark with a title and no purpose can be completed in place from the browser',async t=>{
  const url='https://example.com/';
  const {call}=setup(t,{inspect:async()=>({title:'Example Notes'})});
  const first=(await call('/api/websites','POST',{url})).data;
  assert.equal(first.needsDetails,true);
  const endpoint='/api/websites/'+first.id+'/identify';
  const pending=await call(endpoint,'POST',{});
  assert.equal(pending.data.browserWebsite,true);
  const finished=await call(endpoint+'-browser','POST',{pageUrl:url,updatedAt:pending.data.updatedAt,title:'Notes Dashboard',description:'用于查阅 Web 标准和技术文档。'});
  assert.equal(finished.status,200);
  assert.equal(finished.data.id,first.id);
  assert.equal(finished.data.title,'Example Notes');
  assert.equal(finished.data.needsDetails,undefined);
  assert.equal(finished.data.category,'开发文档');
});

test('browser evidence only updates the same unfinished public bookmark and never uses remote fetch',async t=>{
  const url='https://example.com/';
  let reads=0;
  const {call}=setup(t,{inspect:async()=>{reads++;return {};}});
  const original=(await call('/api/websites','POST',{url})).data;
  const endpoint='/api/websites/'+original.id+'/identify';
  const fallback=await call(endpoint,'POST',{});
  assert.equal(fallback.status,422);
  assert.equal(fallback.data.browserWebsite,true);
  const before=reads;
  const request={pageUrl:url,updatedAt:fallback.data.updatedAt,title:'Example Drawing',description:'绘制流程图和思维导图。'};
  const submit=(values,owner)=>call(endpoint+'-browser','POST',values,owner);
  assert.equal((await submit(request,'Bob')).status,404);
  assert.equal((await submit({...request,pageUrl:'https://evil.example.org/'})).status,422);
  assert.equal((await submit({...request,pageUrl:'https://example.com/account'})).status,422);
  const result=await submit(request);
  assert.equal(result.status,200);
  assert.equal(result.data.id,original.id);
  assert.equal(result.data.category,'常用工具');
  assert.equal((await submit(request)).status,409);
  assert.equal(reads,before);
  const internal=(await call('/api/websites','POST',{url:'https://127.0.0.1/'})).data;
  assert.equal((await call('/api/websites/'+internal.id+'/identify','POST',{})).data.browserWebsite,undefined);
});

test('author identification updates the name in place and preserves existing profile links',async t=>{
  let available=false;
  const urls=['https://github.com/example-user','https://x.com/example_user'];
  const {call}=setup(t,{inspect:async()=>available?{author:'示例作者',title:'示例作者主页',description:'分享设计示例。',pageType:'profile'}:{}});
  const original=(await call('/api/authors','POST',{urls})).data;
  assert.equal(original.needsName,true);
  available=true;
  const uri='/api/authors/'+original.id+'/identify';
  assert.equal((await call(uri,'POST',{},'Bob')).status,404);
  const {status,data}=await call(uri,'POST',{});
  assert.equal(status,200);
  assert.equal(data.id,original.id);
  assert.equal(data.name,'示例作者');
  assert.equal(data.description,'分享设计示例。');
  assert.equal(data.needsName,undefined);
  assert.deepEqual(data.profiles.map(item=>item.url),urls);
});

test('three platform profiles use public display names without a model',async t=>{
  const pages = new Map([
    ['https://www.xiaohongshu.com/user/profile/abcdef0123456789abcdef01',['小红书样例','<title>小红书样例 - 小红书</title>','<div class="user-name">小红书样例</div><div class="user-desc">分享创作教程</div>']],
    ['https://x.com/example',['X example','<meta property="og:title" content="X example (@example) on X">','<div data-testid="UserDescription">Public creator profile</div>']],
    ['https://github.com/example',['GitHub Example','<meta property="og:title" content="example - Overview"><title>example (GitHub Example) · GitHub</title>','']],
  ]);
  let available=false;
  let modelCalls=0;
  const {inspectHosted}=createHostedCapture({fetchImpl:async url=>{
    if (!available) return new Response(null,{status:503});
    const [,head,body]=pages.get(url);
    return new Response('<html><head>'+head+'</head><body>'+body+'</body></html>',{headers:{'content-type':'text/html'}});
  }});
  const {call}=setup(t,{inspect:inspectHosted,env:{AI_API_KEY:'fixture',AI_MODEL:'fixture',modelFetch:async()=>{modelCalls++;throw Error('Unexpected model call');}}});
  await call('/api/settings','PATCH',{allowAI:true});
  for (const [url,[name]] of pages) {
    available=false;
    const original=(await call('/api/authors','POST',{urls:[url]})).data;
    assert.equal(original.needsName,true);
    available=true;
    const result=await call('/api/authors/'+original.id+'/identify','POST',{});
    assert.equal(result.status,200);
    assert.equal(result.data.name,name);
    assert.equal(result.data.profiles[0].url,url);
    assert.equal(result.data.nameVerified,true);
  }
  assert.equal(modelCalls,0);
});

test('a platform login redirect is not fetched and only an exact archived author match can repair the card',async t=>{
  const url='https://www.xiaohongshu.com/user/profile/abcdef0123456789abcdef01';
  const requested=[];
  const {inspectHosted}=createHostedCapture({fetchImpl:async link=>{
    requested.push(link);
    return new Response(null,{status:302,headers:{Location:'/login'}});
  }});
  const {call,store}=setup(t,{inspect:inspectHosted});
  const author=(await call('/api/authors','POST',{urls:[url]})).data;
  const retry=()=>call('/api/authors/'+author.id+'/identify','POST',{});
  const denied=await retry();
  assert.equal(denied.status,422);
  assert.match(denied.data.error,/登录或验证/);
  assert.ok(requested.every(link=>link===url));
  const source={id:'verified-profile-snapshot',url:'https://www.xiaohongshu.com/explore/012345',author:'归档中已核实的作者',authorUrl:url,text:'公开原文'};
  await store.mutate(async()=>({ops:[store.put('sources',source)]}));
  assert.equal((await retry()).data.name,source.author);
});

test('a browser result fills the matching saved author without replacing another or a manual edit',async t=>{
  const profile='https://xiaohongshu.com/user/profile/abcdef0123456789abcdef01';
  const avatar='https://sns-avatar-qc.xhscdn.com/avatar-test';
  const downloads=[];
  const {call}=setup(t,{inspect:async()=>{throw Error('平台要求登录');},downloadImage:async url=>{
    downloads.push(url);
    return {type:'image/png',data:'iVBORw0KGgo='};
  }});
  const author=(await call('/api/authors','POST',{urls:[profile]})).data;
  const endpoint='/api/authors/'+author.id;
  const fallback=await call(endpoint+'/identify','POST',{});
  assert.equal(fallback.data.browserProfile,profile);
  const result={profile,updatedAt:fallback.data.updatedAt,name:'浏览器核实的昵称',description:'公开简介',avatarUrl:avatar};
  const save=(value,owner)=>call(endpoint+'/identify-browser','POST',value,owner);
  assert.equal((await save(result,'Bob')).status,404);
  assert.equal((await save({...result,profile:'https://xiaohongshu.com/user/profile/abcdef0123456789abcdef02'})).status,422);
  const saved=await save(result);
  assert.equal(saved.status,200);
  assert.equal(saved.data.name,'浏览器核实的昵称');
  assert.equal(saved.data.nameVerified,true);
  assert.equal(saved.data.profiles[0].url,profile);
  assert.equal(saved.data.avatarUrl,avatar);
  assert.equal((await save({...result,name:'过期结果'})).status,409);
  const avatarOnly={...result,avatarOnly:true,updatedAt:saved.data.updatedAt,name:'无关名字'};
  assert.equal((await save({...avatarOnly,avatarUrl:'https://127.0.0.1/avatar.png'})).status,422);
  assert.equal((await save(avatarOnly)).data.name,result.name);
  assert.deepEqual(downloads,[]);
});

test('public channels and creator pages use platform names, not their handles or title suffixes',async t=>{
  const pages=new Map([
    ['https://www.youtube.com/@ExampleChannel','<meta property="og:title" content="Example Channel"><meta property="og:description" content="Tutorials on web design"><meta property="og:image" content="https://yt3.googleusercontent.com/avatar">'],
    ['https://space.bilibili.com/12345','<title>设计实验室的个人空间-设计实验室个人主页-哔哩哔哩视频</title>'],
    ['https://www.zhihu.com/people/example','<title>示例作者 - 知乎</title>'],
  ]);
  const {inspectHosted}=createHostedCapture({fetchImpl:async url=>new Response('<html><head>'+pages.get(url)+'</head></html>',{headers:{'content-type':'text/html'}})});
  const {call}=setup(t,{inspect:inspectHosted});
  const saved=(await call('/api/capture','POST',{mode:'auto',urls:[...pages.keys()]})).data.savedLinks;
  assert.deepEqual(saved.map(item=>[item.name,item.nameVerified,item.profiles[0].platform]),[
    ['Example Channel',true,'YouTube'],['设计实验室',true,'哔哩哔哩'],['示例作者',true,'知乎'],
  ]);
  assert.equal(saved[0].avatarUrl,'https://yt3.googleusercontent.com/avatar');
});

test('a large YouTube channel can read public metadata after the head without downloading the entire page',async ()=>{
  let cancelled=false;
  const data = '<html><head><script>'+(' '.repeat(900000))+'</script></head><body><meta property="og:title" content="Verified Channel">';
  const chunks = [data,' '.repeat(900000),'not read'];
  const {inspectHosted}=createHostedCapture({fetchImpl:async()=>new Response(new ReadableStream({
    pull(controller){if(chunks.length)controller.enqueue(new TextEncoder().encode(chunks.shift()));},cancel(){cancelled=true;},
  }),{headers:{'content-type':'text/html','content-length':'3400000'}})});
  const metadata=await inspectHosted('https://www.youtube.com/@channel-example',{evidence:true});
  assert.equal(metadata.author,'Verified Channel');
  assert.equal(metadata.authorVerified,true);
  assert.equal(cancelled,true);
});

test('browser recovery for a protected profile verifies the returned identity and retains a previously confirmed name',async t=>{
  const url='https://www.zhihu.com/people/public-example';
  const {call}=setup(t,{inspect:async()=>{throw Error('HTTP 403');}});
  const incoming=()=>call('/api/capture','POST',{mode:'auto',urls:[url]});
  const [pending]=(await incoming()).data.savedLinks;
  const route='/api/authors/'+pending.id+'/identify';
  const retry=await call(route,'POST',{});
  assert.equal(retry.data.browserProfile,'https://zhihu.com/people/public-example');
  const evidence={profile:retry.data.browserProfile,updatedAt:retry.data.updatedAt,name:'公开作者',description:'分享查找资料的方法。'};
  assert.equal((await call(route+'-browser','POST',{...evidence,pageUrl:url+'-different'})).status,422);
  assert.equal((await call(route+'-browser','POST',{...evidence,pageUrl:'broken'})).status,422);
  const ok=await call(route+'-browser','POST',{...evidence,pageUrl:url});
  assert.equal(ok.status,200);
  assert.equal(ok.data.nameVerified,true);
  assert.equal((await incoming()).data.savedLinks[0].name,'公开作者');
});

test('an old HTTP bookmark may use the same HTTPS site and a structured website identity',async t=>{
  const {call}=setup(t,{inspect:async()=>({})});
  const item=(await call('/api/websites','POST',{url:'http://example.com/'})).data;
  const path='/api/websites/'+item.id+'/identify';
  const handoff=await call(path,'POST',{});
  assert.equal(handoff.data.browserWebsite,true);
  assert.equal((await call(path+'-browser','POST',{updatedAt:handoff.data.updatedAt,pageUrl:'https://example.com/',title:'Example Guides',description:'分享免费资源和教程。'})).data.title,'Example Guides');
  const {inspectHosted}=createHostedCapture({fetchImpl:async()=>new Response('<html><head><title>Home</title><script type="application/ld+json">'+
    JSON.stringify({'@type':'WebSite',name:'Process Library',url:'https://www.processon.com/',description:'在线绘图资料。'})+'</script></head></html>',{headers:{'content-type':'text/html'}})});
  const meta=await inspectHosted('https://www.processon.com/',{evidence:true});
  assert.equal(meta.title,'Process Library');
  assert.equal(meta.description,'在线绘图资料。');
});

test('supplementing a protected author biography never replaces its chosen name',async t=>{
  const url='https://space.bilibili.com/12345';
  const {call}=setup(t,{inspect:async()=>{throw Error('HTTP 403');}});
  const record=(await call('/api/authors','POST',{urls:[url],name:'我的备注昵称'})).data;
  const endpoint='/api/authors/'+record.id+'/identify';
  const pending=await call(endpoint,'POST',{detailsOnly:true});
  assert.equal(pending.status,422);
  const filled=await call(endpoint+'-browser','POST',{detailsOnly:true,profile:pending.data.browserProfile,pageUrl:url,
    updatedAt:pending.data.updatedAt,name:'显示昵称',description:'公开主页介绍'});
  assert.equal(filled.status,200);
  assert.equal(filled.data.name,'我的备注昵称');
  assert.equal(filled.data.description,'公开主页介绍');
});

test('concurrent recognition admits one request and preserves an edit made while it runs',async t=>{
  const started=Promise.withResolvers();
  const release=Promise.withResolvers();
  let reading=false;
  let attempts=0;
  const {call,store}=setup(t,{inspect:async()=>{
    if (!reading) throw Error('HTTP 403');
    attempts++;
    started.resolve();
    await release.promise;
    return {title:'正则工具',description:'用于测试正则表达式。'};
  }});
  const original=(await call('/api/websites','POST',{url:'https://example.com/tool'})).data;
  const uri='/api/websites/'+original.id;
  reading=true;
  const inProgress=call(uri+'/identify','POST',{});
  await started.promise;
  try {
    assert.equal((await call(uri+'/identify','POST',{})).status,409);
    const backup=await call('/api/backup');
    assert.equal(backup.status,200);
    assert.ok(backup.data.tables.settings.every(item=>!item.id.startsWith('link-recognition-')));
    assert.equal((await call('/api/import','POST',{format:'json',data:backup.data})).status,200);
    assert.equal((await call(uri,'PATCH',{title:'我收藏的工具',description:'自己的备注'})).status,200);
  } finally { release.resolve(); }
  assert.equal((await inProgress).status,409);
  assert.equal((await call(uri+'/identify','POST',{})).data.title,'我收藏的工具');
  assert.equal(attempts,1);
  assert.equal(await store.get('settings','link-recognition-'+original.id),null);
});

test('explicit recognition observes Cloud budget, stops at a protected page and reuses a completed card',async t=>{
  const calls=[];
  const {call}=setup(t,{vaultKey:'ab'.repeat(32),inspect:async url=>{
    if (url.endsWith('/protected')) throw Error('HTTP 403');
    return {};
  },cloudFetch:async(_endpoint,options)=>{
    const {url}=JSON.parse(options.body);
    calls.push(url);
    return Response.json({tool:'scrape',data:{ok:true,final_url:url,
      html:'<html><head><title>在线工具</title><meta name="description" content="转换器"></head><body><main><h1>在线工具</h1><p>转换器帮助处理文本。</p></main></body></html>'},usage:{credits:0.1}});
  }});
  const create=async path=>(await call('/api/websites','POST',{url:'https://example.com/'+path})).data;
  const tool=await create('tool');
  const protectedPage=await create('protected');
  const identify=key=>call('/api/websites/'+key+'/identify','POST',{});
  await call('/api/capture-cloud','PATCH',{apiKey:'test-only-'+'0'.repeat(32)});
  await call('/api/capture-cloud/options','PATCH',{mode:'local',cloudFallback:true,monthlyCredits:0,taskCredits:0});
  assert.equal((await identify(tool.id)).status,422);
  assert.deepEqual(calls,[]);
  await call('/api/capture-cloud/options','PATCH',{mode:'local',cloudFallback:true,monthlyCredits:6,taskCredits:2});
  assert.equal((await identify(protectedPage.id)).status,422);
  assert.deepEqual(calls,[]);
  const saved=await identify(tool.id);
  assert.equal(saved.status,200);
  assert.equal(saved.data.title,'在线工具');
  assert.equal(saved.data.category,'常用工具');
  assert.equal((await identify(tool.id)).status,200);
  assert.deepEqual(calls,['https://example.com/tool']);
  assert.equal((await call('/api/capture-cloud')).data.usage.credits,0.1);
});

test('new author follows use confirmed profile evidence and respect the model processing switch',async t=>{
  const requests=[];
  const {call}=setup(t,{inspect:async(link,options)=>options.evidence ? {author:'示例作者',description:'分享设计工具。',pageText:'示例作者的设计工具笔记。',pageType:'profile'} : {},
    env:{AI_API_KEY:'model-recognition-fixture-key',AI_MODEL:'fixture',modelFetch:async(_url,options)=>{
      const evidence=JSON.parse(JSON.parse(options.body).messages[1].content).evidence;
      requests.push(evidence);
      return Response.json({choices:[{message:{content:JSON.stringify({kind:'author',title:'示例作者',description:'记录并分享设计工具的使用方法。'})}}],
        model:'fixture',usage:{total_tokens:28}});
    }}});
  const add=url=>call('/api/authors','POST',{urls:[url]});
  const native=await add('https://github.com/example-one');
  assert.equal(native.data.name,'示例作者');
  assert.equal(native.data.description,'分享设计工具。');
  assert.equal(requests.length,0);
  await call('/api/settings','PATCH',{allowAI:true});
  const organized=await add('https://github.com/example-two');
  assert.equal(organized.data.description,'记录并分享设计工具的使用方法。');
  assert.equal(requests.length,1);
  assert.match(requests[0].pageText,/设计工具笔记/);
});

test('homepage collection reads page content, enriches an old website in place and preserves manual edits', async t=>{
  const url='https://aihot.news/';
  const requests=[];
  const {inspectHosted}=createHostedCapture({fetchImpl:async()=>new Response(
    '<html><head><title>首页</title></head><body><main><h1>AI Hot</h1><p>每日汇总人工智能新闻。</p></main><footer><p>不属于正文</p></footer></body></html>',
    {headers:{'content-type':'text/html'}})});
  const {call}=setup(t,{inspect:inspectHosted,env:{AI_API_KEY:'test-key',AI_MODEL:'test-model',modelFetch:async (_url,options)=>{
    const request=JSON.parse(options.body);
    requests.push(JSON.parse(request.messages[1].content));
    return Response.json({model:'test-model',usage:{total_tokens:180},choices:[{message:{content:JSON.stringify({kind:'website',
      title:'AI Hot',description:'汇总和浏览每日人工智能新闻。',category:'参考网站',tags:['AI 新闻','资讯聚合']})}}]});
  }}});
  const collect=()=>call('/api/capture','POST',{mode:'auto',urls:[url]});
  // First record is a historical host-only bookmark, created without page evidence.
  await call('/api/state');
  const original=await call('/api/websites','POST',{url,title:'aihot.news',description:''});
  const key=original.data.id;
  await call('/api/websites/'+key,'PATCH',{title:'aihot.news',description:''});
  assert.equal(requests.length,0);
  await call('/api/settings','PATCH',{allowAI:true});
  const captured=await collect();
  assert.equal(captured.status,202);
  assert.equal(captured.data.jobs.length,0);
  assert.equal(captured.data.savedLinks[0].id,key);
  assert.equal(captured.data.savedLinks[0].title,'AI Hot');
  assert.deepEqual(captured.data.savedLinks[0].tags,['AI 新闻','资讯聚合']);
  assert.match(requests[0].evidence.pageText,/每日汇总人工智能新闻/);
  assert.doesNotMatch(requests[0].evidence.pageText,/不属于正文/);
  await call('/api/websites/'+key,'PATCH',{title:'每日必看',description:'我的简介',category:'常用工具',tags:['常用']});
  const saved=await collect();
  assert.equal(saved.data.savedLinks[0].title,'每日必看');
  assert.equal(saved.data.savedLinks[0].category,'常用工具');
  assert.deepEqual(saved.data.savedLinks[0].tags,['常用']);
  assert.equal((await call('/api/state')).data.savedLinks.length,1);
});

test('text-only article intake archives the source and stages its actionable Prompt',async t=>{
  const url='https://docs.crawl4ai.com/core/quickstart/';
  const text='01 悬停效果\n\n说明。\n\nPROMPT 示例\n\n请在悬停时让卡片轻微抬升。';
  const calls=[];
  const {call,settle}=setup(t,{capture:async (input,options)=>{
    calls.push([input,options.mode]);
    return {text,title:'界面提示词',platform:'docs.crawl4ai.com',completeness:'待逐项核对',
      contentBlocks:[{kind:'p',start:0,end:text.length}],articleLayout:{version:1,baseText:text,placements:[]},media:[]};
  }});
  const submitted=await call('/api/capture','POST',{mode:'auto',urls:[url]});
  await settle();
  const queue=submitted.data.jobs[0];
  const {data}=await call('/api/state');
  assert.deepEqual(calls,[[url,'smart']]);
  assert.ok(data.assets.some(asset=>asset.type==='article'&&asset.sourceIds.includes(queue.sourceId)));
  assert.ok(data.proposals.some(item=>item.sourceId===queue.sourceId&&item.status==='pending'&&item.draft.type==='prompt'));
});

test('native MCP is read-only and authenticated client grants are scoped, rotated and revoked',async t=>{
  const {call,db}=setup(t);
  const request=(method,params)=>({jsonrpc:'2.0',id:1,method,params});
  const read=asset=>request('tools/call',{name:'get_asset',arguments:{id:asset}});
  const a=(await call('/api/assets','POST',{title:'A 私库',body:'A 私库 Prompt'})).data;
  const b=(await call('/api/assets','POST',{title:'B 私库',body:'B 私库 Prompt'},'Bob')).data;
  assert.equal((await call('/api/mcp-access','PATCH',{scopes:['submit_url']})).status,400);
  await call('/api/mcp-access','PATCH',{scopes:['get_asset']});
  const before = await call('/api/mcp-access');
  assert.equal(before.data.grant.status,'authorized');
  assert.equal((await call('/mcp','POST',request('initialize',{protocolVersion:'2025-11-25'}),'Alice','native-mcp')).status,200);
  assert.equal((await call('/api/mcp-access')).data.grant.status,'authorized');
  assert.equal((await call('/mcp','POST',read(a.id),'Alice','native-mcp')).data.result.structuredContent.data.body,'A 私库 Prompt');
  assert.equal((await call('/api/mcp-access')).data.grant.status,'verified');
  const created=await call('/api/mcp-access/clients','POST',{title:'我的工具',scopes:['get_asset','submit_url'],days:7});
  assert.equal(created.status,200);
  const token=created.data.token;
  const headers=secret=>new Headers({authorization:'Bearer '+secret});
  const identity=await identifyMcpClient(db,headers(token));
  assert.equal(identity.owner,'Alice');
  assert.equal((await call('/mcp/client','POST',read(b.id),identity.owner,identity)).data.result.isError,true);
  assert.equal((await call('/api/mcp-access/clients/'+identity.clientId,'DELETE',undefined,'Bob')).status,404);
  const rotated=await call('/api/mcp-access/clients/'+identity.clientId,'PATCH',{rotate:true});
  assert.equal(await identifyMcpClient(db,headers(token)),null);
  assert.ok(await identifyMcpClient(db,headers(rotated.data.token)));
  await call('/api/mcp-access/clients/'+identity.clientId,'DELETE');
  assert.equal(await identifyMcpClient(db,headers(rotated.data.token)),null);
  assert.equal(JSON.stringify((await call('/api/backup')).data).includes('psmcp.'),false);
});

test('concurrent budget reservations are isolated and settle against recorded usage',async t=>{
  const {store,db}=setup(t);
  const other=createStore(db,'Bob');
  const settings={monthlyTokens:800,replyTokens:256};
  let release;
  let started;
  const pending=new Promise(resolve=>{release=resolve;});
  const ready=new Promise(resolve=>{started=resolve;});
  const provider={chat:async()=>{started();await pending;return {usage:{total_tokens:275}}}};
  const args={messages:[{role:'user',content:'工作区预算'}]};
  const first=meterModel(store,settings,provider).chat(args);
  try {
    await ready;
    await assert.rejects(()=>meterModel(store,settings,provider).chat(args),{status:429});
    const second=meterModel(other,settings,provider).chat(args);
    release();
    await Promise.all([first,second]);
    for(const owner of [store,other])assert.equal((await owner.all('model_budget'))[0].used,275);
  }finally{release();}
});

test('the first two deployment batches gate unreleased routes',async t=>{
  const first=setup(t,{releaseStage:1});
  assert.equal((await first.call('/api/state')).data.capabilities.releaseStage,1);
  assert.equal((await first.call('/api/assistant')).status,404);
  assert.equal((await first.call('/api/mcp-access')).status,404);
  const second=setup(t,{releaseStage:2});
  assert.equal((await second.call('/api/assistant')).status,200);
  assert.equal((await second.call('/api/mcp-access')).status,404);
  assert.equal((await second.call('/mcp','POST',{jsonrpc:'2.0',id:1,method:'tools/list'},'Alice','native-mcp')).status,404);
});
