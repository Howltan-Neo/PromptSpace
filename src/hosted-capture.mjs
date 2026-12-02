import { parseHTML } from 'linkedom/worker';
import { Readability } from '@mozilla/readability';
import { checkCaptureScope, extractDocumentBlocks, extractPublicLinks, readCaptureMetadata, readLinkEvidence, validateSelector } from './capture-document.mjs';
import { decodeOriginalImage } from './source-media.mjs';
import { hash } from './store.mjs';
import { capturePlatform, platformDocument } from './platform-capture.mjs';
import { websiteIconLimit, websiteIconTypes } from './website-icon.mjs';
import { checkProfileDestination, profilePreviewBytes, supportedProfile } from './profile-metadata.mjs';
import { browserWebsiteUrl } from './source-url.mjs';

// Workers cannot resolve and pin arbitrary public IPs. Every redirect is restricted
// to these fixed hosts, including media requests, so user input cannot select a host.
const pageHosts = new Set([
  'mp.weixin.qq.com', 'www.xiaohongshu.com', 'xhslink.com', 'www.zhihu.com', 'zhuanlan.zhihu.com',
  'developer.mozilla.org', 'www.w3.org', 'docs.crawl4ai.com', 'medium.com', 'github.com', 'www.youtube.com',
  'x.com', 'www.x.com', 'twitter.com', 'mobile.twitter.com', 'www.twitter.com',
  'xiaohongshu.com', 'zhihu.com', 'www.douyin.com', 'v.douyin.com', 'space.bilibili.com',
  'aihot.news', 'www.aihot.news', 'test.ustc.edu.cn', 'processon.com', 'www.processon.com',
]);
// Metadata-only sources. Full article and media capture retain their own scope.
const websiteMetadataHosts = new Set([
  'squoosh.app','regex101.com','excalidraw.com','tinypng.com','docs.python.org',
  'pytorch.org','docs.pytorch.org','getbootstrap.com','ui.shadcn.com','html5up.net',
  'unsplash.com','fonts.google.com','openverse.org','archive.org','en.wikipedia.org',
  'www.nasa.gov','www.reuters.com','www.weather.gov','weather.gov',
]);
const mediaHosts = new Set([
  ...pageHosts, 'mmbiz.qpic.cn', 'mmbiz.qlogo.cn', 'res.wx.qq.com',
  'pic1.zhimg.com', 'pic2.zhimg.com', 'pic3.zhimg.com', 'pic4.zhimg.com',
  'raw.githubusercontent.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com',
  'github.com', 'camo.githubusercontent.com', 'images.unsplash.com', 'pbs.twimg.com',
  'sns-img-qc.xhscdn.com', 'sns-webpic-qc.xhscdn.com', 'sns-webpic-hw.xhscdn.com', 'sns-avatar-qc.xhscdn.com',
  'sns-webpic-bd.xhscdn.com', 'picx.zhimg.com', 'upload.wikimedia.org',
  'avatars.githubusercontent.com','opengraph.githubassets.com','docs.crawl4ai.com','www.w3.org',
  'yt3.googleusercontent.com','yt3.ggpht.com','i0.hdslb.com','i1.hdslb.com','i2.hdslb.com',
]);
const redirects = new Set([301,302,303,307,308]);
const imageTypes = new Set(['image/png','image/jpeg','image/webp','image/gif']);

function permitted(input, media = false, metadata = false) {
  let url;
  try { url = new URL(input); } catch { throw new Error('链接格式无效'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(media ? mediaHosts : pageHosts).has(url.hostname) && !(metadata && websiteMetadataHosts.has(url.hostname) && browserWebsiteUrl(url.href))) {
    throw new Error(media ? '图片来源不在支持的安全范围内' : '站点版暂不支持此网址，请补充原文');
  }
  url.hash = '';
  return url;
}

async function responseBytes(response, maxBytes, headOnly, profilePrefix) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('网页未返回内容');
  const chunks = [];
  let size = 0;
  let head = '';
  const decoder = headOnly ? new TextDecoder() : null;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    if (headOnly) {
      const limit = Math.max(0,maxBytes-size);
      const chunk = value.subarray(0,limit);
      size += chunk.byteLength;
      head += decoder.decode(chunk,{stream:true});
      const boundary = profilePrefix ? null : /<\/head\s*>|<body(?:\s|>)/i.exec(head);
      if (boundary || size >= maxBytes) {
        await reader.cancel();
        return boundary ? head.slice(0,boundary.index) : head;
      }
    } else {
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new Error('网页内容超过大小限制'); }
      chunks.push(value);
    }
  }
  if (headOnly) return head+decoder.decode();
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
  return bytes;
}

function asBase64(bytes) {
  const parts = [];
  for (let i=0;i<bytes.length;i+=8192) parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
  return btoa(parts.join(''));
}

function abortSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal,timeout]) : timeout;
}

export function githubSkillFile(url) {
  if (url.origin!=='https://github.com' || url.username || url.password) return null;
  const parts = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/blob\/([\w.-]+)\/((?:[\w.-]+\/)*SKILL\.md)$/i);
  if (!parts || parts.slice(1).flatMap(value=>value.split('/')).some(part=>part==='.' || part==='..')) return null;
  const [,owner,repository,revision,file] = parts;
  return {owner,repository,title:file.split('/').at(-2) || repository,
    endpoint:new URL([owner,repository,revision,...file.split('/')].map(encodeURIComponent).join('/'),
      'https://raw.githubusercontent.com/')};
}

export function createHostedCapture({fetchImpl = (...args)=>fetch(...args)} = {}) {
  async function fetchAllowed(input,{signal,media=false,icon=false,headOnly=false,profilePrefix=false,maxBytes=2*1024*1024,scope,profile,metadata=false}={}) {
    let url = permitted(input,media,metadata);
    const original = url.href;
    for (let count=0;count<=4;count++) {
      signal?.throwIfAborted();
      checkCaptureScope(url,scope);
      const response = await fetchImpl(url.href,{method:'GET',redirect:'manual',signal,
        headers:{Accept:icon ? 'image/*' : media ? 'image/png,image/jpeg,image/webp,image/gif' : 'text/html,application/xhtml+xml,text/plain;q=0.8'}});
      if (redirects.has(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location || count===4) throw new Error('网页重定向过多或缺少目标');
        const next = new URL(location,url);
        checkProfileDestination(profile,next);
        url = permitted(next.href,media,metadata);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw Object.assign(new Error(`网页获取失败（HTTP ${response.status}），可能需要登录或授权`),{httpStatus:response.status});
      }
      const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (media ? !(icon ? websiteIconTypes : imageTypes).has(type) : !['text/html','application/xhtml+xml','text/plain'].includes(type)) {
        await response.body?.cancel();
        throw new Error('网页返回的内容类型不受支持');
      }
      const length = Number(response.headers.get('content-length'));
      if (!headOnly && length>maxBytes) { await response.body?.cancel(); throw new Error('网页内容超过大小限制'); }
      const data = await responseBytes(response,maxBytes,headOnly,profilePrefix);
      return {url,original,type,data};
    }
    throw new Error('网页重定向过多');
  }

  async function inspectHosted(input,{signal,evidence=false}={}) {
    let target = new URL(input);
    if (target.protocol==='http:' && !target.port && (pageHosts.has(target.hostname)||websiteMetadataHosts.has(target.hostname))) target.protocol='https:';
    const deadline=abortSignal(signal,6500);
    const profile=supportedProfile(target);
    const profilePrefix=profile?.platform==='YouTube';
    for (let attempt=0;attempt<3;attempt++) {
      const result = await fetchAllowed(target.href,{signal:deadline,headOnly:!evidence||profilePrefix,profilePrefix,
        maxBytes:profilePrefix?profilePreviewBytes:(evidence?1024:128)*1024,profile,metadata:true});
      if (!result.type.includes('html')) return {};
      const html=profilePrefix ? result.data : evidence ? new TextDecoder().decode(result.data) : '<html><head>'+result.data+'</head></html>';
      const document=parseHTML(html).document;
      const refresh=document.querySelector('meta[http-equiv="refresh" i]')?.getAttribute('content')?.match(/^\s*[01]\s*;\s*url\s*=\s*['"]?([^'"]+)['"]?\s*$/i);
      if (!refresh) return evidence ? readLinkEvidence(document,result.url) : readCaptureMetadata(document,result.url);
      target=new URL(refresh[1].trim(),result.url);
      checkProfileDestination(profile,target);
      if (!browserWebsiteUrl(target.href)) throw new Error('网页跳转到需要登录或授权的页面。');
    }
    throw new Error('网页重定向过多。');
  }

  async function inspectHostedStructure(input,{signal}={}) {
    const result = await fetchAllowed(input,{signal:abortSignal(signal,8000)});
    if (!result.type.includes('html')) throw new Error('该地址没有可检查的 HTML 结构');
    const document = parseHTML(new TextDecoder().decode(result.data)).document;
    const nodes = [...document.querySelectorAll('body,main,article,section,div,h1,h2,p,pre,blockquote,img')].slice(0,400);
    const safeIdentifier = value=>/^[a-zA-Z_][\w-]{0,59}$/.test(value) && !/(?:token|secret|password|credential|api[-_]?key)/i.test(value) ? value : '';
    return nodes.map(node=>({tag:node.tagName.toLowerCase(),id:safeIdentifier(node.getAttribute('id') || ''),
      classes:(node.getAttribute('class') || '').split(/\s+/).map(safeIdentifier).filter(Boolean).slice(0,8),
      parent:node.parentElement?.tagName?.toLowerCase() || '',children:Math.min(node.children.length,100),
      textLength:Math.min(node.textContent?.length || 0,100000)}));
  }

  async function publicPostEmbed(url,signal) {
    const endpoint = new URL('https://publish.x.com/oembed');
    endpoint.search = new URLSearchParams({url:'https://twitter.com'+url.pathname,omit_script:'true'});
    const response = await fetchImpl(endpoint.href,{method:'GET',redirect:'error',signal,headers:{Accept:'application/json'}});
    if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel();
      throw new Error('X 未返回可嵌入的公开帖子，请补充原文');
    }
    const data = JSON.parse(new TextDecoder().decode(await responseBytes(response,128*1024,false)));
    const {document} = parseHTML('<html><body>'+String(data.html || '')+'</body></html>');
    const quote = document.querySelector('blockquote.twitter-tweet');
    const postId = url.pathname.split('/').filter(Boolean).at(-1);
    const matches = [...(quote?.querySelectorAll('a[href]') || [])].some(link=>{
      try {
        const target = new URL(link.getAttribute('href'));
        return capturePlatform(target)==='x' && target.pathname.split('/').filter(Boolean).at(-1)===postId;
      } catch { return false; }
    });
    if (!matches || !quote.querySelector('p')?.textContent.trim()) throw new Error('X 公开摘要未返回目标帖子正文');
    const root = document.createElement('section');
    root.append(...quote.querySelectorAll('p'));
    return {root,author:typeof data.author_name==='string' ? data.author_name : ''};
  }

  async function captureHosted(input,{signal,rule,scope}={}) {
    const deadline = abortSignal(signal,15000);
    const url = permitted(input);
    const skill = !rule && githubSkillFile(url);
    if (skill) {
      const response = await fetchImpl(skill.endpoint.href,{method:'GET',redirect:'error',signal:deadline,
        headers:{Accept:'text/plain'}});
      if (!response.ok || !/^text\/plain\b/i.test(response.headers.get('content-type') || '')) {
        await response.body?.cancel();
        throw new Error('GitHub 未返回该 Skill 的公开 Markdown 正文。');
      }
      const text = new TextDecoder().decode(await responseBytes(response,480000,false));
      if (!text.trim() || text.length>160000) throw new Error('Skill 正文为空或超过归档长度。');
      return {url:url.href,canonicalUrl:url.href,title:skill.title,author:skill.owner,platform:'GitHub',
        text,completeness:'已读取原始 Markdown，待核对',capturedAt:new Date().toISOString(),contentHash:await hash(text)};
    }
    const result = await fetchAllowed(input,{signal:deadline,scope}).catch(error=>{
      if (!scope && !rule && !deadline.aborted && capturePlatform(url)==='x' &&
          (error.httpStatus===404 || error instanceof TypeError)) {
        return {url,original:url.href,type:'text/html',data:new Uint8Array()};
      }
      throw error;
    });
    const expectedPlatform = capturePlatform(url);
    if ((expectedPlatform && capturePlatform(result.url)!==expectedPlatform) ||
        (url.hostname==='xhslink.com' && capturePlatform(result.url)!=='xiaohongshu')) {
      throw new Error('链接未跳转到目标正文，可能需要登录或验证，请补充原文');
    }
    const html = new TextDecoder().decode(result.data);
    if (!result.type.includes('html')) {
      if (!html.trim() || html.length>160000) throw new Error('正文为空或超过自动收录长度，请手动补充');
      return {url:result.original,canonicalUrl:result.url.href,title:result.url.hostname,platform:result.url.hostname,
        text:html,completeness:'已获取响应正文，待核对',capturedAt:new Date().toISOString(),contentHash:await hash(html)};
    }
    const {document} = parseHTML(html);
    if (document.querySelector('input[type="password"],iframe[src*="captcha"],.g-recaptcha,[data-sitekey]')) {
      throw new Error('页面要求登录或验证，请手动补充正文');
    }
    for (const node of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,12)) {
      if (node.textContent.length>100000) continue;
      try {
        const data = JSON.parse(node.textContent);
        const entries = Array.isArray(data) ? data : Array.isArray(data?.['@graph']) ? data['@graph'] : [data];
        if (entries.some(entry=>entry?.isAccessibleForFree===false || entry?.isAccessibleForFree==='False')) {
          throw new Error('页面标记为付费内容，请手动补充有权访问的正文');
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    const metadata = readCaptureMetadata(document,result.url);
    let root;
    let title = metadata.title || result.url.hostname;
    let author = metadata.author || '';
    let publishedAt = metadata.publishedAt || '';
    let embed = false;
    if (rule) {
      root = document.querySelector(validateSelector(rule.contentSelector,true));
      if (!root) throw new Error('规则正文选择器未匹配，请测试并修复规则');
      for (const key of ['titleSelector','authorSelector','dateSelector']) validateSelector(rule[key]);
      title = (rule.titleSelector && document.querySelector(rule.titleSelector)?.textContent?.trim()) || title;
      author = (rule.authorSelector && document.querySelector(rule.authorSelector)?.textContent?.trim()) || author;
      publishedAt = (rule.dateSelector && document.querySelector(rule.dateSelector)?.textContent?.trim()) || publishedAt;
    } else {
      let specific = platformDocument(document,result.url);
      if (!scope && specific && !specific.root && capturePlatform(result.url)==='x') {
        specific = await publicPostEmbed(result.url,deadline);
        embed = true;
        title = 'X 公开帖子';
      }
      if (specific) {
        root = specific.root;
        title = specific.title || title;
        author = specific.author || author;
        if (!root) throw new Error('该公开页面未返回目标正文，可能需要登录或浏览器加载，请补充原文');
      } else {
        const article = new Readability(document,{maxElemsToParse:20000}).parse();
        if (!article?.textContent?.trim()) throw new Error('无法提取可读正文，请手动粘贴内容');
        root = parseHTML('<html><body>'+String(article.content ?? '')+'</body></html>').document.body;
        title = article.title?.trim() || title;
        author = metadata.author || article.byline?.trim() || '';
      }
    }
    const blocks = extractDocumentBlocks(root,result.url);
    if (!blocks.some(block=>block.kind==='text' && block.text.trim())) throw new Error('未提取到可读正文，请补充原文');
    if (scope) return {title,canonicalUrl:result.url.href,relatedLinks:extractPublicLinks(root,result.url)};
    const media = [];
    let total = 0;
    // Sequential downloads bound memory and ensure the total limit cannot race.
    for (const block of blocks.filter(block=>block.kind==='image')) {
      try {
        const image = await fetchAllowed(block.url,{signal:deadline,media:true,maxBytes:Math.min(5*1024*1024,8*1024*1024-total)});
        total += image.data.byteLength;
        const data = asBase64(image.data);
        decodeOriginalImage(data,image.type);
        media.push({order:block.order,caption:block.caption,type:image.type,data,size:image.data.byteLength});
      } catch (error) {
        signal?.throwIfAborted();
        media.push({order:block.order,caption:block.caption,missing:true,reason:'图片无法获取或校验'});
      }
    }
    const byOrder = new Map(media.map(item=>[item.order,item]));
    const parts = [];
    const placements = [];
    const contentBlocks = [];
    let length = 0;
    for (const block of blocks) {
      if (parts.length && !parts.at(-1).endsWith('\n\n')) { parts.push('\n\n'); length += 2; }
      const start = length;
      if (block.kind==='text') {
        parts.push(block.text); length += block.text.length;
        contentBlocks.push({kind:block.tag,start,end:length});
      } else if (byOrder.get(block.order)?.missing) {
        const marker = '[图片缺失'+(block.caption ? '：'+block.caption : '')+'，请查看原文]';
        parts.push(marker); length += marker.length;
        contentBlocks.push({kind:'image-missing',start,end:length,order:block.order});
      } else {
        placements.push({order:block.order,offset:start});
        contentBlocks.push({kind:'image',start,end:start,order:block.order});
      }
    }
    const text = parts.join('').trimEnd();
    if (text.length>160000) throw new Error('文章过长，未完整采集，请手动分段收录');
    for (const block of contentBlocks) { block.start=Math.min(block.start,text.length); block.end=Math.min(block.end,text.length); }
    for (const placement of placements) placement.offset=Math.min(placement.offset,text.length);
    return {url:result.original,canonicalUrl:result.url.href,title:title.slice(0,180),author:author.slice(0,160),
      authorUrl:metadata.authorUrl,publishedAt:publishedAt.slice(0,100),platform:result.url.hostname,text,
      completeness:embed ? '仅获取到 X 公开嵌入文字，附件及全文请对照原帖' :
        media.some(item=>item.missing)?'正文已提取，部分图片缺失，图文待逐项核对':'正文与图片已提取，图文待逐项核对',
      capturedAt:new Date().toISOString(),contentHash:await hash(text),contentBlocks,media,relatedLinks:extractPublicLinks(root,result.url),
      articleLayout:{version:1,baseText:text,placements}};
  }
  async function fetchHostedImage(url,signal,maxBytes=4*1024*1024) {
    const image = await fetchAllowed(url,{signal:abortSignal(signal,4200),media:true,maxBytes});
    const data = asBase64(image.data);
    decodeOriginalImage(data,image.type);
    return {size:image.data.byteLength,type:image.type,data};
  }
  async function fetchHostedIcon(url,signal) {
    return fetchAllowed(url,{signal:abortSignal(signal,2500),media:true,icon:true,maxBytes:websiteIconLimit,metadata:true});
  }
  return {captureHosted,inspectHosted,inspectHostedStructure,fetchHostedImage,fetchHostedIcon};
}

export const {captureHosted,inspectHosted,inspectHostedStructure,fetchHostedImage,fetchHostedIcon} = createHostedCapture();
