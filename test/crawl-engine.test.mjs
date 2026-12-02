import test from 'node:test';
import assert from 'node:assert/strict';
import { createCrawlEngine, withCrawlEngine } from '../src/crawl-engine.mjs';

const env = {PROMPTSPACE_CRAWL_URL:'http://127.0.0.1:4195',PROMPTSPACE_CRAWL_TOKEN:'fixture-credential'.repeat(2)};
const url = 'https://example.com/page';
const markup = '<html><head><title>Example</title></head><body><main><article id="story"><p>Rendered content with a clear and useful example paragraph.</p><img src="/figure.gif"><pre>pnpm test</pre><table><tr><td>Example table</td></tr></table><a href="/next">Next</a></article></main></body></html>';

test('the engine uses a fixed service endpoint and returns ordered blocks and missing media',async()=>{
  const calls = [];
  const engine = createCrawlEngine(env,{fetchImpl:async (target,options)=>{
    calls.push({target,options});
    return target.endsWith('/health') ? Response.json({engine:'Crawl4AI',version:'0.9.6',ready:true,allowedHosts:1}) :
      Response.json({url,html:markup});
  }});
  assert.equal(createCrawlEngine(env,{hosted:true}),null);
  assert.equal((await engine.status()).connected,true);
  const result = await engine.capture(url,{rule:{contentSelector:'#story'}});
  assert.equal(result.captureEngine,'Crawl4AI');
  assert.deepEqual(result.contentBlocks.slice(0,4).map(block=>block.kind),['p','image-missing','pre','table']);
  assert.deepEqual(result.relatedLinks,['https://example.com/next']);
  assert.equal(result.media[0].missing,true);
  assert.ok(result.text.indexOf('[图片缺失') < result.text.indexOf('pnpm test'));
  assert.ok(calls.every(call=>call.options.redirect==='manual'));
  assert.equal(calls.at(-1).options.headers.Authorization,'Bearer '+env.PROMPTSPACE_CRAWL_TOKEN);
});

test('blocked pages and invalid service results cannot be saved as rendered articles',async()=>{
  for (const data of [
    {url,html:'<html><head><title>环境异常</title></head><body><main>'+markup+'</main></body></html>'},
    {url,html:'<html><body><main><input type="password"><p>Access notice</p></main></body></html>'},
    {url:'https://example.com/different',html:markup},
  ]) {
    const engine = createCrawlEngine(env,{fetchImpl:async()=>Response.json(data)});
    await assert.rejects(()=>engine.capture(url),/访问限制|要求登录|来源无效/);
  }
});

test('routing preserves dedicated adapters and isolates failures without retrying access restrictions',async()=>{
  const calls = [];
  const original = async input=>{
    calls.push('original');
    if (input.includes('blocked')) throw new Error('网页获取失败（HTTP 403）');
    if (input.includes('recover')) throw new Error('页面未找到正文');
    return {text:'专用采集结果'};
  };
  const engine = {fallback:true,capture:async input=>{
    calls.push('engine');
    if (input.includes('offline')) throw new Error('通用采集服务不可用');
    return {text:'通用采集结果'};
  }};
  const capture = withCrawlEngine(original,engine);
  assert.equal((await capture('https://mp.weixin.qq.com/s/article')).text,'专用采集结果');
  assert.equal((await capture(url)).text,'通用采集结果');
  assert.equal((await capture('https://mp.weixin.qq.com/s/recover')).text,'通用采集结果');
  await assert.rejects(()=>capture('https://mp.weixin.qq.com/s/blocked'),/403/);
  await assert.rejects(()=>capture('https://mp.weixin.qq.com/s/recover',{fallback:false}),/未找到正文/);
  assert.equal((await capture('https://example.com/offline')).text,'专用采集结果');
  assert.deepEqual(calls,['original','engine','original','engine','original','original','engine','original']);
});

test('rendered pages keep original animated bytes at their source positions',async()=>{
  const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const html = '<html><body><article><p>Start of a sufficiently complete article.</p><img src="/thumbnail.gif" srcset="/small.gif 100w, /original.gif 800w"><p>End of the same article.</p></article></body></html>';
  const requests = [];
  const engine = createCrawlEngine(env,{fetchImpl:async()=>Response.json({url,html}),
    downloadImage:async input=>{requests.push(input);return {type:'image/gif',size:atob(gif).length,data:gif};}});
  const result = await engine.capture(url);
  assert.deepEqual(requests,['https://example.com/original.gif']);
  assert.equal(result.media[0].data,gif);
  assert.ok(!result.text.includes('图片缺失'));
  const position = result.articleLayout.placements[0].offset;
  assert.ok(position>result.text.indexOf('Start') && position<result.text.indexOf('End'));
});
