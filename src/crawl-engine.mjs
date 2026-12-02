import { parseHTML } from 'linkedom/worker';
import { Readability } from '@mozilla/readability';
import { capturePlatform } from './platform-capture.mjs';
import { extractDocumentBlocks, readCaptureMetadata, readLinkEvidence, validateSelector } from './capture-document.mjs';
import { hash, Problem } from './store.mjs';

function endpoint(env,hosted) {
  try {
    const url = new URL(env.PROMPTSPACE_CRAWL_URL);
    const loopback = !hosted && url.protocol==='http:' && url.hostname==='127.0.0.1';
    const tls = url.protocol==='https:' && !url.port;
    if ((!loopback && !tls) || url.username || url.password || url.pathname!=='/' || url.search || url.hash ||
        typeof env.PROMPTSPACE_CRAWL_TOKEN!=='string' || env.PROMPTSPACE_CRAWL_TOKEN.length<32) return null;
    return url.origin;
  } catch { return null; }
}

export function isRestricted(error) {
  return /登录|验证码|验证后|需要.*验证|访问限制|付费|授权|robots|\b(?:401|403|429)\b/i.test(String(error?.message || ''));
}

export async function boundedJson(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('通用采集服务未返回内容');
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) return JSON.parse(body+decoder.decode());
    size += value.byteLength;
    if (size>limit) {
      await reader.cancel();
      throw new Error('通用采集响应超出大小限制');
    }
    body += decoder.decode(value,{stream:true});
  }
}

function renderedDocument(data,url) {
  if (data.url!==url.href || typeof data.html!=='string' || data.html.length>2*1024*1024) throw new Error('通用采集结果来源无效');
  return parseHTML(data.html).document;
}

export function inspectRenderedLink(data,url) {
  return readLinkEvidence(renderedDocument(data,url),url);
}

export async function convertRenderedCapture(data,url,rule,{downloadImage,signal}={}) {
  const document = renderedDocument(data,url);
  if (document.querySelector('input[type="password"],iframe[src*="captcha"],[data-sitekey],.g-recaptcha') ||
      [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,12).some(node=>
        /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(node.textContent))) {
    throw new Error('页面要求登录、验证或付费，请补充有权访问的原文');
  }
  const metadata = readCaptureMetadata(document,url);
  if (/^(?:(?:access denied|just a moment|forbidden|page not found)\b|安全验证|环境异常|请登录)/i.test(metadata.title)) {
    throw new Error('页面返回访问限制提示，请核对原文');
  }
  const selected = key=>rule?.[key] ? document.querySelector(validateSelector(rule[key])) : null;
  const title = selected('titleSelector')?.textContent?.trim() || metadata.title;
  const author = selected('authorSelector')?.textContent?.trim() || metadata.author;
  const publishedAt = selected('dateSelector')?.textContent?.trim() || metadata.publishedAt;
  const article = rule ? null : new Readability(document.cloneNode(true),{maxElemsToParse:20000}).parse();
  const root = rule ? selected('contentSelector') :
    document.querySelector('main article,article,main') ??
    (article?.content ? parseHTML('<html><body>'+article.content+'</body></html>').document.body : null);
  if (!root) throw new Error('通用采集未能定位有效正文，请补充原文或配置正文规则');
  const blocks = extractDocumentBlocks(root,url);
  const publicLinks = selector=>[...new Set([...root.querySelectorAll(selector)].flatMap(node=>{
    const value = node.getAttribute('href') ?? node.getAttribute('src');
    if (!value) return [];
    try {
      const link = new URL(value,url);
      return link.protocol==='https:' && !link.username && !link.password && !link.port ? [link.href] : [];
    } catch { return []; }
  }))].slice(0,40);
  const chars = blocks.reduce((total,item)=>total+(item.kind==='text'?item.text.replace(/\s/g,'').length:0),0);
  if (chars<30 || chars>155000) throw new Error('通用采集正文过短或过长，请人工核对');
  const media = [];
  const contentBlocks = [];
  const placements = [];
  const downloaded = new Map();
  let remaining = 8*1024*1024;
  const downloadDeadline = downloadImage ? AbortSignal.timeout(4800) : null;
  const mediaSignal = downloadDeadline && signal ? AbortSignal.any([downloadDeadline,signal]) : downloadDeadline;
  let text = '';
  for (const item of blocks) {
    if (text) text += '\n\n';
    const start = text.length;
    if (item.kind==='text') {
      text += item.text;
      contentBlocks.push({kind:item.tag,start,end:text.length});
    } else {
      let image = downloaded.get(item.url);
      if (downloadImage && !image && item.url?.startsWith('https:') && remaining>0 && !mediaSignal.aborted) {
        try {
          image = await downloadImage(item.url,mediaSignal,Math.min(remaining,4*1024*1024));
          if (!Number.isFinite(image.size) || image.size>remaining) image = null;
          if (image) downloaded.set(item.url,image);
        } catch { signal?.throwIfAborted(); }
      }
      if (image && image.size<=remaining) {
        remaining -= image.size;
        media.push({order:item.order,caption:item.caption,...image});
        placements.push({order:item.order,offset:start});
        contentBlocks.push({kind:'image',order:item.order,start,end:start});
      } else {
        text += '[图片缺失，查看原文]';
        media.push({order:item.order,caption:item.caption,missing:true,reason:'图片未公开、超过限制，或来源尚未开放'});
        contentBlocks.push({kind:'image-missing',order:item.order,start,end:text.length});
      }
    }
  }
  if (text.length>160000) throw new Error('通用采集结果超出归档大小限制');
  return {url:url.href,canonicalUrl:url.href,title:(title || article?.title || url.hostname).slice(0,180),
    author:author?.slice(0,160),authorUrl:metadata.authorUrl,publishedAt:publishedAt?.slice(0,100),
    platform:url.hostname,captureEngine:'Crawl4AI',text,contentHash:await hash(text),capturedAt:new Date().toISOString(),
    contentBlocks,media,relatedLinks:publicLinks('a[href]'),videoLinks:publicLinks('video[src],video source[src]'),
    articleLayout:{version:1,baseText:text,placements},
    completeness:media.some(image=>image.missing)?'动态正文已提取，图片待补充，图文待逐项核对':'动态正文已提取，待逐项核对'};
}

export function renderedStructure(html) {
  const {document} = parseHTML(html);
  const safe = value=>/^[a-zA-Z_][\w-]{0,59}$/.test(value) && !/(?:token|secret|password|credential|api[-_]?key)/i.test(value) ? value : '';
  return [...document.querySelectorAll('main,article,section,div,h1,h2,p,pre,table')].slice(0,300).map(node=>({
    tag:node.tagName.toLowerCase(),id:safe(node.id),classes:String(node.className || '').split(/\s+/).map(safe).filter(Boolean).slice(0,8),
    parent:node.parentElement?.tagName.toLowerCase(),textLength:Math.min(node.textContent.length,160000),
  }));
}

export function suggestNativeSelector(html) {
  const {document} = parseHTML(html);
  for (const selector of ['#js_content','main article','article','.Post-RichText','main']) {
    if (document.querySelectorAll(selector).length===1 && document.querySelector(selector).textContent.trim().length>=180) return selector;
  }
  return '';
}

export function createCrawlEngine(env={}, {hosted=false,fetchImpl=(...args)=>fetch(...args),downloadImage}={}) {
  const base = endpoint(env,hosted);
  if (!base) return null;
  async function request(path,{signal,body}={}) {
    const timeout = AbortSignal.timeout(body ? 18000 : 3500);
    const response = await fetchImpl(base+path,{method:body?'POST':'GET',redirect:'manual',
      signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
      headers:{Authorization:'Bearer '+env.PROMPTSPACE_CRAWL_TOKEN,'Content-Type':'application/json'},
      ...(body ? {body:JSON.stringify(body)} : {})});
    const data = await boundedJson(response,response.ok && body ? 6*1024*1024 : 4096);
    if (!response.ok) throw new Error(String(data.error || '通用采集服务不可用').slice(0,180));
    return data;
  }
  async function load(input,signal) {
    const url = new URL(input);
    if (url.protocol!=='https:' || url.username || url.password || url.port) throw new Problem(422,'通用采集只接受公开 HTTPS 链接。');
    url.hash = '';
    const data = await request('/capture',{signal,body:{url:url.href}});
    if (data.url!==url.href || typeof data.html!=='string' || data.html.length>2*1024*1024) throw new Error('通用采集结果来源无效');
    return {url,data};
  }
  return {
    fallback:env.PROMPTSPACE_CRAWL_FALLBACK!=='off',
    async status(signal) {
      try {
        const health = await request('/health',{signal});
        if (health.engine!=='Crawl4AI' || health.ready!==true || !/^\d+\.\d+\.\d+$/.test(health.version)) throw new Error();
        return {configured:true,connected:true,version:health.version,allowedHosts:health.allowedHosts};
      } catch { return {configured:true,connected:false}; }
    },
    async capture(input,{signal,rule}={}) {
      const {url,data} = await load(input,signal);
      return convertRenderedCapture(data,url,rule,{downloadImage,signal});
    },
    async inspectLink(input,{signal}={}) {
      const {url,data} = await load(input,signal);
      return inspectRenderedLink(data,url);
    },
    async inspect(input,{signal}={}) {
      const {data,url} = await load(input,signal);
      await convertRenderedCapture(data,url);
      return renderedStructure(data.html);
    },
    async trial(input,{signal}={}) {
      const {data,url} = await load(input,signal);
      await convertRenderedCapture(data,url);
      return {structure:renderedStructure(data.html),capture:rule=>convertRenderedCapture(data,url,rule,{downloadImage,signal})};
    },
    async discover(input,{signal,keyword=''}={}) {
      const {url,data} = await load(input,signal);
      const result = await convertRenderedCapture(data,url);
      const directory = url.pathname.endsWith('/') ? url.pathname : url.pathname.slice(0,url.pathname.lastIndexOf('/')+1);
      const terms = keyword.toLowerCase().split(/\s+/).filter(Boolean).slice(0,5);
      const links = [...new Set(result.relatedLinks.map(value=>{
        const link = new URL(value);
        link.hash = '';
        link.search = '';
        return link.href;
      }))].map(value=>new URL(value)).filter(link=>link.origin===url.origin && link.pathname.startsWith(directory) &&
        !/%(?:2f|5c)/i.test(link.pathname) && link.pathname!==url.pathname);
      return {source:url.href,directory,links:links.filter(link=>terms.every(term=>link.pathname.toLowerCase().includes(term)))
        .slice(0,6).map(link=>link.href)};
    },
  };
}

export function withCrawlEngine(legacy,engine) {
  if (!engine) return legacy && ((input,options={})=>{
    if (options.engine==='crawl4ai' || options.rule?.engine==='crawl4ai') throw new Problem(409,'通用采集服务尚未配置。');
    return legacy(input,options);
  });
  return async (input,options={})=>{
    if (options.nativeOnly && legacy) return legacy(input,options);
    if (options.scope && legacy) return legacy(input,options);
    const url = new URL(input);
    const platform = capturePlatform(url) || url.hostname==='xhslink.com';
    if (options.engine==='crawl4ai' || options.rule?.engine==='crawl4ai') return engine.capture(input,options);
    if (!platform && !options.rule && options.mode!=='smart') {
      try { return await engine.capture(input,options); }
      catch (error) {
        if (options.signal?.aborted || isRestricted(error) || !legacy) throw error;
        return legacy(input,options);
      }
    }
    try {
      const original = await legacy(input,options);
      if (platform || !options.rule || !engine.fallback || options.fallback===false || original.text.trim().length>=30) return original;
      try { return await engine.capture(input,options); }
      catch (error) {
        if (options.signal?.aborted) throw error;
        return original;
      }
    } catch (error) {
      if (!engine.fallback || options.fallback===false || options.signal?.aborted || isRestricted(error)) throw error;
      return engine.capture(input,options);
    }
  };
}
