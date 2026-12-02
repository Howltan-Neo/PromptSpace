import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { checkCaptureScope, extractDocumentBlocks, extractPublicLinks, readCaptureMetadata, readLinkEvidence, validateSelector } from './capture-document.mjs';
import { websiteIconLimit, websiteIconTypes } from './website-icon.mjs';
import { checkProfileDestination, profilePreviewBytes, supportedProfile } from './profile-metadata.mjs';
import { decodeOriginalImage } from './source-media.mjs';

const forbidden = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) forbidden.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['2001:db8::', 32], ['2001::', 23], ['2002::', 16], ['3fff::', 20]]) {
  forbidden.addSubnet(address, prefix, 'ipv6');
}
const globalIPv6 = new net.BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !forbidden.check(address, 'ipv4');
  if (family === 6) return globalIPv6.check(address, 'ipv6') && !forbidden.check(address, 'ipv6');
  return false;
}

function parseURL(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('链接格式无效'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('仅支持不包含凭据的 HTTP(S) 链接');
  if (!url.hostname || url.hostname === 'localhost' || url.hostname.endsWith('.localhost')) throw new Error('不允许访问本地地址');
  return url;
}

export async function addresses(url) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const literalFamily = net.isIP(hostname);
  const results = literalFamily ? [{ address: hostname, family: literalFamily }] : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!results.length || results.some(result => !isPublicAddress(result.address))) throw new Error('链接解析到非公网地址，已拒绝访问');
  return results;
}

async function requestOnce(url, { signal, maxBytes, metadataOnly, profilePrefix, binary, icon }) {
  const resolved = await Promise.race([
    addresses(url),
    new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  ]);
  if (signal.aborted) throw signal.reason;
  const selected = resolved[0];
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, {
      method: 'GET', signal, autoSelectFamily: false,
      headers: { 'User-Agent': 'PromptSpace/1.0 (+local personal knowledge capture)', Accept: icon ? 'image/*' : binary ? 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9' : 'text/html,text/plain,text/markdown,application/json;q=0.8', 'Accept-Encoding': 'identity' },
      lookup(_hostname, _options, callback) { callback(null, selected.address, selected.family); },
    }, response => {
      const status = response.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        response.resume();
        if (!response.headers.location) reject(new Error('网页重定向缺少目标地址'));
        else resolve({ redirect: response.headers.location, status });
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        reject(new Error(`网页获取失败（HTTP ${status}）`));
        return;
      }
      const type = (response.headers['content-type'] || '').toLowerCase();
      const encoding = (response.headers['content-encoding'] || 'identity').toLowerCase();
      if ((icon ? !websiteIconTypes.has(type.split(';')[0].trim()) : binary ? !/^image\/(?:png|jpeg|webp|gif)(?:;|$)/.test(type) : (!type.startsWith('text/') && !type.includes('application/json') && !type.includes('application/xhtml+xml'))) || encoding !== 'identity') {
        response.resume();
        reject(new Error('网页内容格式无法读取，请手动粘贴正文'));
        return;
      }
      const chunks = [];
      let size = 0;
      const decoder = new TextDecoder();
      let head = '';
      response.on('data', chunk => {
        if (metadataOnly) {
          head += decoder.decode(chunk.subarray(0,maxBytes-size),{stream:true});
          size += chunk.length;
          const boundary = profilePrefix ? null : /<\/head\s*>|<body(?:\s|>)/i.exec(head);
          if (boundary || size >= maxBytes || !type.includes('html')) {
            resolve({text:boundary ? head.slice(0,boundary.index) : head,type});
            response.destroy();
          }
          return;
        }
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy(new Error('网页内容超出大小限制'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(binary ? {bytes:Buffer.concat(chunks),type:type.split(';')[0]} : { text: metadataOnly ? head+decoder.decode() : Buffer.concat(chunks).toString('utf8'), type }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end();
  });
}

async function fetchLocal(input, { signal, timeoutMs, maxBytes, metadataOnly, profilePrefix, binary, icon, scope, profile }) {
  let url = parseURL(input);
  const original = url.href;
  const timeout = AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, 60000)));
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let result;
  for (let redirects = 0; redirects <= 4; redirects++) {
    checkProfileDestination(profile,url);
    result = await requestOnce(url, { signal: requestSignal, maxBytes, metadataOnly, profilePrefix, binary, icon });
    if (!result.redirect) break;
    if (redirects === 4) throw new Error('网页重定向次数过多');
    url = parseURL(new URL(result.redirect, url).href);
    checkCaptureScope(url,scope);
  }
  return {url,original,result};
}

export async function inspectLocal(input, {signal,evidence=false} = {}) {
  const profile=supportedProfile(input);
  const profilePrefix=profile?.platform==='YouTube';
  const {url,result} = await fetchLocal(input,{signal,timeoutMs:6500,maxBytes:profilePrefix?profilePreviewBytes:(evidence?1024:128)*1024,
    metadataOnly:!evidence||profilePrefix,profilePrefix,profile});
  if (!result.type.includes('html')) return {};
  const {parseHTML} = await import('linkedom');
  return evidence ? readLinkEvidence(parseHTML(result.text).document,url) :
    readCaptureMetadata(parseHTML(profilePrefix?result.text:'<html><head>'+result.text+'</head></html>').document,url);
}

export async function fetchImage(url,signal,maxBytes=5*1024*1024) {
  if (!url) throw new Error('原文未提供可读取的图片地址');
  const {result} = await fetchLocal(url,{signal,timeoutMs:8000,maxBytes,binary:true});
  const data = result.bytes.toString('base64');
  decodeOriginalImage(data,result.type);
  return {type:result.type,data,size:result.bytes.length};
}

export async function fetchLocalIcon(url,signal) {
  const {result} = await fetchLocal(url,{signal,timeoutMs:2500,maxBytes:websiteIconLimit,binary:true,icon:true});
  return {type:result.type.trim(),data:result.bytes};
}

export async function captureLocal(input, { signal, timeoutMs = 15000, maxBytes = 2 * 1024 * 1024, rule, scope } = {}) {
  const { capturePlatform, platformDocument } = await import('./platform-capture.mjs');
  const target = new URL(input);
  checkCaptureScope(target,scope);
  if (!scope && !rule && (capturePlatform(target)==='x' || (target.hostname==='github.com' && /\/SKILL\.md$/i.test(target.pathname)))) {
    const { captureHosted, githubSkillFile } = await import('./hosted-capture.mjs');
    if (capturePlatform(target)==='x' || githubSkillFile(target)) return captureHosted(input,{signal});
  }
  const {url,original,result} = await fetchLocal(input,{signal,timeoutMs,maxBytes,scope});
  const originalUrl = new URL(original);
  const expectedPlatform = capturePlatform(originalUrl);
  if ((expectedPlatform && capturePlatform(url)!==expectedPlatform) ||
      (originalUrl.hostname==='xhslink.com' && capturePlatform(url)!=='xiaohongshu')) {
    throw new Error('链接未跳转到目标正文，可能需要登录或验证，请补充原文');
  }
  let title = url.hostname;
  let author = null;
  let authorUrl = '';
  let publishedAt = null;
  let text = result.text;
  let completeness = '已获取响应正文';
  let contentBlocks;
  let media;
  if (result.type.includes('html')) {
    const [{ parseHTML }, { Readability }] = await Promise.all([import('linkedom'), import('@mozilla/readability')]);
    const { document } = parseHTML(result.text);
    const metadata = readCaptureMetadata(document,url);
    let root;
    if (rule) {
      const selector = validateSelector(rule.contentSelector,true);
      root = document.querySelector(selector);
      if (!root) throw new Error('规则正文选择器未匹配，请测试并修复规则');
      for (const key of ['titleSelector','authorSelector','dateSelector']) validateSelector(rule[key]);
      title = (rule.titleSelector && document.querySelector(rule.titleSelector)?.textContent?.trim()) || metadata.title || title;
      author = (rule.authorSelector && document.querySelector(rule.authorSelector)?.textContent?.trim()) || metadata.author || null;
      publishedAt = (rule.dateSelector && document.querySelector(rule.dateSelector)?.textContent?.trim()) || metadata.publishedAt || null;
    } else {
      const specific = platformDocument(document,url);
      if (specific) {
        root = specific.root;
        title = specific.title || metadata.title || title;
        author = specific.author || metadata.author || null;
        if (!root) throw new Error('该公开页面未返回目标正文，可能需要登录或浏览器加载，请补充原文');
      } else {
        const article = new Readability(document,{maxElemsToParse:20000}).parse();
        if (!article?.textContent?.trim()) throw new Error('无法提取可读正文，请手动粘贴内容');
        root = parseHTML('<html><body>'+String(article.content ?? '')+'</body></html>').document.body;
        title = article.title?.trim() || metadata.title || title;
        author = metadata.author || article.byline?.trim() || null;
      }
      publishedAt = metadata.publishedAt || null;
    }
    authorUrl = metadata.authorUrl;
    const blocks = extractDocumentBlocks(root,url);
    if (!blocks.some(block=>block.kind==='text' && block.text.trim())) throw new Error('未提取到可读正文，请补充原文');
    if (scope) return {title,canonicalUrl:url.href,relatedLinks:extractPublicLinks(root,url)};
    media = [];
    const mediaSignal = signal ? AbortSignal.any([signal,AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
    const pending = blocks.filter(block=>block.kind==='image');
    let next = 0;
    let total = 0;
    const workers = Array.from({length:Math.min(4,pending.length)},async()=>{
      while (next < pending.length) {
        const block = pending[next++];
        try {
          mediaSignal.throwIfAborted();
          const value = await fetchImage(block.url,mediaSignal);
          if (total+value.size > 20*1024*1024) throw new Error('图片总量超过本次采集上限');
          total += value.size;
          media.push({order:block.order,caption:block.caption,...value});
        } catch (error) {
          if (signal?.aborted) throw error;
          media.push({order:block.order,caption:block.caption,missing:true,
            reason:mediaSignal.aborted ? '图片读取超时' : '图片无法获取或校验'});
        }
      }
    });
    await Promise.all(workers);
    media.sort((a,b)=>a.order-b.order);
    const byOrder = new Map(media.map(item=>[item.order,item]));
    const parts = [];
    const placements = [];
    contentBlocks = [];
    for (const block of blocks) {
      if (block.kind==='text') {
        if (parts.length && !parts.at(-1).endsWith('\n\n')) parts.push('\n\n');
        const start = parts.join('').length;
        parts.push(block.text);
        contentBlocks.push({kind:block.tag,start,end:start+block.text.length});
      } else {
        const result = byOrder.get(block.order);
        if (parts.length && !parts.at(-1).endsWith('\n\n')) parts.push('\n\n');
        const offset = parts.join('').length;
        if (result?.missing) {
          const marker = '[图片缺失'+(block.caption ? '：'+block.caption : '')+'，请查看原文]';
          parts.push(marker);
          contentBlocks.push({kind:'image-missing',start:offset,end:offset+marker.length,order:block.order});
        } else {
          placements.push({order:block.order,offset});
          contentBlocks.push({kind:'image',start:offset,end:offset,order:block.order});
        }
      }
    }
    text = parts.join('').trim();
    for (const placement of placements) placement.offset = Math.min(placement.offset,text.length);
    for (const block of contentBlocks) {
      block.start = Math.min(block.start,text.length);
      block.end = Math.min(block.end,text.length);
    }
    if (text.length > 160000) throw new Error('文章过长，未完整采集，请手动分段收录');
    completeness = media.some(item=>item.missing) ? '正文已提取，部分图片缺失，图文待逐项核对' : '正文与图片已提取，图文待逐项核对';
    return {url:original,canonicalUrl:url.href,title:title.slice(0,180),author:author?.slice(0,160),authorUrl,
      publishedAt:publishedAt?.slice(0,100),platform:url.hostname,text,completeness,capturedAt:new Date().toISOString(),
      contentHash:createHash('sha256').update(text).digest('hex'),contentBlocks,media,relatedLinks:extractPublicLinks(root,url),
      articleLayout:{version:1,baseText:text,placements}};
  }
  if (!text.trim()) throw new Error('网页正文为空，请手动粘贴内容');
  return {url:original,canonicalUrl:url.href,title,author,authorUrl,publishedAt,platform:url.hostname,text,completeness,
    capturedAt:new Date().toISOString(),contentHash:createHash('sha256').update(text).digest('hex')};
}

export async function inspectCaptureStructure(input, {signal} = {}) {
  const {result} = await fetchLocal(input,{signal,timeoutMs:8000,maxBytes:2*1024*1024});
  if (!result.type.includes('html')) throw new Error('该地址没有可检查的 HTML 结构');
  const {parseHTML} = await import('linkedom');
  const document = parseHTML(result.text).document;
  const nodes = [...document.querySelectorAll('body,main,article,section,div,h1,h2,p,pre,blockquote,img')].slice(0,400);
  const safeIdentifier = value=>/^[a-zA-Z_][\w-]{0,59}$/.test(value) && !/(?:token|secret|password|credential|api[-_]?key)/i.test(value) ? value : '';
  return nodes.map(node=>({
    tag:node.tagName.toLowerCase(),id:safeIdentifier(node.getAttribute('id') || ''),
    classes:(node.getAttribute('class') || '').split(/\s+/).map(safeIdentifier).filter(Boolean).slice(0,8),
    parent:node.parentElement?.tagName?.toLowerCase() || '',
    children:Math.min(node.children.length,100),textLength:Math.min(node.textContent?.length || 0,100000),
  }));
}
