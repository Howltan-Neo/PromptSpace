import { str } from './domain.mjs';
import { Problem } from './store.mjs';

export function sourceUrl(value) {
  const original = str(value, 2048, '网址', { required: true });
  let url;
  try { url = new URL(original); } catch { throw new Problem(400, '请输入有效的 HTTP 或 HTTPS 链接。'); }
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) {
    throw new Problem(400, '仅支持无账户凭据的 HTTP 或 HTTPS 链接。');
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  const github = url.hostname === 'github.com' && /^\/[a-z0-9_.-]+\/[a-z0-9_.-]+\/?$/i.test(url.pathname);
  if (github) {
    url.protocol = 'https:';
    url.pathname = url.pathname.replace(/\/$/, '').replace(/\.git$/i,'').toLowerCase();
    url.search = '';
  }
  return { original, canonical: url.href, platform: github ? 'GitHub' : url.hostname };
}

export function sourceIdentity(value) {
  const url = new URL(value);
  const keys = ['__biz','mid','idx','sn'];
  if (url.origin === 'https://mp.weixin.qq.com' && url.pathname === '/s' && keys.every(key=>url.searchParams.getAll(key).length===1 && url.searchParams.get(key))) {
    const identifier = new URLSearchParams(keys.map(key=>[key,url.searchParams.get(key)]));
    return url.origin + url.pathname + '?' + identifier;
  }
  return url.href;
}

export function browserWebsiteUrl(value) {
  try {
    const url=new URL(value);
    if (url.protocol==='http:' && !url.port) url.protocol='https:';
    if (url.protocol==='https:' && !url.port && !url.username && !url.password &&
        /^(?:[a-z\d-]+\.)+[a-z][a-z\d-]+$/.test(url.hostname) && !/\.(?:local|localhost|lan|internal|test|invalid|example)$/.test(url.hostname) &&
        !/(?:^|\/)(?:login|signin|oauth|authorize|settings|account|admin|private|token|reset|invite)(?:[/._-]|$)/i.test(url.pathname)) return url;
  } catch {}
  return null;
}
