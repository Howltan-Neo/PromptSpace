import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostedCapture } from '../src/hosted-capture.mjs';
import { classifyLink } from '../src/saved-links.mjs';

const gif = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),char=>char.charCodeAt(0));
const longText = '这是用于检验正文结构和图片顺序的文章内容。'.repeat(35);
const html = `<html><head><title>示例文章</title><meta name="author" content="作者"></head><body><article><h1>示例文章</h1>
  <p>${longText}</p><p>图片前<img src="https://mmbiz.qpic.cn/one.gif" alt="动图">图片后</p>
  <p><img src="https://evil.example/missing.png" alt="缺图">最后一段。</p><pre>const value = 1;</pre></article></body></html>`;

test('hosted capture retains original images and marks blocked media in place',async()=>{
  const calls = [];
  const {captureHosted,inspectHosted,inspectHostedStructure} = createHostedCapture({fetchImpl:async(url,options)=>{
    calls.push({url,options});
    return url.includes('one.gif') ? new Response(gif,{headers:{'content-type':'image/gif'}}) :
      new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}});
  }});
  const captured = await captureHosted('https://mp.weixin.qq.com/s/example',{rule:{contentSelector:'article'}});
  assert.equal(captured.author,'作者');
  assert.equal(captured.media.length,2);
  assert.equal(captured.media[0].data,btoa(String.fromCharCode(...gif)));
  assert.equal(captured.media[1].missing,true);
  assert.ok(captured.articleLayout.placements[0].offset>captured.text.indexOf('图片前'));
  assert.ok(captured.articleLayout.placements[0].offset<=captured.text.indexOf('图片后'));
  assert.ok(captured.text.indexOf('图片后')<captured.text.indexOf('[图片缺失：缺图'));
  assert.ok(captured.text.indexOf('[图片缺失：缺图')<captured.text.indexOf('最后一段'));
  assert.ok(!calls.some(call=>call.url.includes('evil.example')));
  assert.ok(calls.every(call=>call.options.redirect==='manual' && !Object.hasOwn(call.options.headers,'Cookie')));
  assert.equal((await inspectHosted('https://mp.weixin.qq.com/s/example')).author,'作者');
  assert.ok((await inspectHostedStructure('https://mp.weixin.qq.com/s/example')).some(node=>node.tag==='article'));
});

test('hosted capture blocks untrusted origins and validates redirect targets before requesting them',async()=>{
  const requests = [];
  const {captureHosted} = createHostedCapture({fetchImpl:async url=>{
    requests.push(url);
    return new Response(null,{status:302,headers:{location:'https://127.0.0.1/private'}});
  }});
  await assert.rejects(()=>captureHosted('https://mp.weixin.qq.com/s/example'),/安全范围|暂不支持/);
  assert.equal(requests.length,1);
  for (const url of ['http://mp.weixin.qq.com/s/example','https://evil.example/',
    'https://user:pass@mp.weixin.qq.com/s/example','https://mp.weixin.qq.com:444/s/example']) {
    await assert.rejects(()=>captureHosted(url),/暂不支持/);
  }
  assert.equal(requests.length,1);
});

test('hosted capture rejects oversized responses and accepts article extraction without custom rule',async()=>{
  const {captureHosted} = createHostedCapture({fetchImpl:async()=>new Response(html,{headers:{'content-type':'text/html'}})});
  const article = await captureHosted('https://www.w3.org/articles/one');
  assert.match(article.text,/图片前/);
  const oversized = createHostedCapture({fetchImpl:async()=>new Response('a',{headers:{'content-type':'text/html','content-length':String(3*1024*1024)}})});
  await assert.rejects(()=>oversized.captureHosted('https://www.w3.org/articles/one'),/超过大小限制/);
});

test('hosted capture asks for manual input when the page requests authentication or marks content as paid',async()=>{
  for (const body of [
    '<html><body><form><input type="password"></form></body></html>',
    '<html><head><script type="application/ld+json">{"@type":"Article","isAccessibleForFree":false}</script></head><body>付费文章</body></html>',
  ]) {
    const {captureHosted} = createHostedCapture({fetchImpl:async()=>new Response(body,{headers:{'content-type':'text/html'}})});
    await assert.rejects(()=>captureHosted('https://www.w3.org/story'),/登录或验证|付费内容/);
  }
});

test('supported platforms archive the target content and classify it as an article',async()=>{
  const cases = [
    ['https://mp.weixin.qq.com/s/example','<div id="js_content"><section><span>微信正文</span></section></div>','微信正文'],
    ['https://www.xiaohongshu.com/explore/abcdef','<div id="detail-desc">小红书笔记</div><div class="media-container"><div class="swiper-slide"><img data-src="https://sns-webpic-qc.xhscdn.com/original.gif"></div></div>','小红书笔记'],
    ['https://x.com/example/status/123','<article data-testid="tweet"><a href="/example/status/123"><time></time></a><div data-testid="tweetText">X 帖子</div></article>','X 帖子'],
    ['https://github.com/example/project','<div id="readme"><article><p>GitHub README</p><pre>pnpm test</pre></article></div>','GitHub README'],
    ['https://zhuanlan.zhihu.com/p/123','<div class="Post-RichText"><p>知乎专栏正文</p></div>','知乎专栏正文'],
    ['https://www.zhihu.com/question/678/answer/123','<div class="AnswerItem" data-zop=\'{"itemId":456}\'><div class="RichContent-inner"><p>其它回答</p></div></div><div class="AnswerItem" data-zop=\'{"itemId":123}\'><div class="RichContent-inner"><p>知乎目标回答</p></div></div>','知乎目标回答'],
  ];
  for (const [url,body,expected] of cases) {
    const {captureHosted} = createHostedCapture({fetchImpl:async target=>target.endsWith('.gif')
      ? new Response(gif,{headers:{'content-type':'image/gif'}})
      : new Response('<html><body><nav>导航占位</nav>'+body+'</body></html>',{headers:{'content-type':'text/html'}})});
    assert.equal(classifyLink(url).kind,'article');
    const result = await captureHosted(url);
    assert.ok(result.text.includes(expected),url);
    assert.doesNotMatch(result.text,/导航占位|其它回答/);
    if (url.includes('xiaohongshu')) assert.equal(result.media[0]?.type,'image/gif');
    if (url.includes('github')) assert.match(result.text,/pnpm test/);
  }
});

test('X embeds only the requested public post and records partial capture',async()=>{
  const fetchImpl = async url=>url.startsWith('https://publish.x.com/oembed?')
    ? Response.json({author_name:'Example',html:'<blockquote class="twitter-tweet"><p>公开帖子</p><a href="https://twitter.com/example/status/123">原文</a></blockquote>'})
    : new Response('<html><body>加载页面</body></html>',{headers:{'content-type':'text/html'}});
  const {captureHosted} = createHostedCapture({fetchImpl});
  assert.equal((await captureHosted('https://x.com/example/status/123')).text,'公开帖子');
  assert.match((await captureHosted('https://x.com/example/status/123')).completeness,/仅获取/);
  await assert.rejects(()=>captureHosted('https://x.com/example/status/999'),/目标帖子/);
});

test('platform verification redirects do not become article archives',async()=>{
  const {captureHosted} = createHostedCapture({fetchImpl:async url=>url.includes('/s/')
    ? new Response(null,{status:302,headers:{location:'/mp/wappoc_appmsgcaptcha'}})
    : new Response('<html><body><p>完成验证后访问。</p></body></html>',{headers:{'content-type':'text/html'}})});
  await assert.rejects(()=>captureHosted('https://mp.weixin.qq.com/s/example'),/登录或验证/);
});

test('GitHub Skill capture reads only the exact public raw Markdown file',async()=>{
  const calls=[];
  const {captureHosted}=createHostedCapture({fetchImpl:async(url,options)=>{
    calls.push({url,options});
    return new Response('---\nname: frontend-design\n---\n\nDesign production interfaces.',{headers:{'content-type':'text/plain'}});
  }});
  const url='https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md';
  const saved=await captureHosted(url);
  assert.equal(saved.url,url);
  assert.equal(saved.title,'frontend-design');
  assert.match(saved.text,/Design production interfaces/);
  assert.deepEqual(calls.map(call=>[call.url,call.options.redirect]),[
    ['https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md','error'],
  ]);
});
