import { Problem } from './store.mjs';
import { readProfileMetadata, supportedProfile } from './profile-metadata.mjs';

const selectorPattern = /^(?:[A-Za-z][A-Za-z0-9_-]*|\*)?(?:(?:[.#][A-Za-z_][A-Za-z0-9_-]*)|\[(?:[A-Za-z_][A-Za-z0-9_-]*)(?:=(?:"[A-Za-z0-9_ .-]+"|'[A-Za-z0-9_ .-]+'|[A-Za-z0-9_.-]+))?\])*$/;
const contentElements = new Set(['P','H1','H2','H3','H4','H5','H6','LI','PRE','BLOCKQUOTE','TABLE','FIGCAPTION']);
const ignoredElements = new Set(['SCRIPT','STYLE','NOSCRIPT','IFRAME','FORM','BUTTON','NAV','ASIDE','FOOTER','SVG','VIDEO','AUDIO']);
const inlineElements = new Set(['A','ABBR','B','BR','CODE','EM','I','SMALL','SPAN','STRONG','SUB','SUP','U']);

export function validateSelector(value, required=false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Problem(400,'请填写正文选择器。');
    return '';
  }
  if (typeof value !== 'string' || value.length > 160) throw new Problem(400,'选择器无效。');
  const parts = value.trim().split(/\s*(>)\s*|\s+/).filter(Boolean);
  if (!parts.length || parts.length > 11 || parts[0] === '>' || parts.at(-1) === '>') throw new Problem(400,'选择器结构无效。');
  for (const [index,part] of parts.entries()) {
    if (part === '>') {
      if (parts[index-1] === '>' || parts[index+1] === '>') throw new Problem(400,'选择器结构无效。');
    } else if (!selectorPattern.test(part) || !part) throw new Problem(400,'选择器只支持标签、类名、ID、属性及层级关系。');
  }
  return value.trim();
}

function safeLink(value,base) {
  try {
    const url = new URL(value,base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function extractPublicLinks(root,base) {
  const values = [...root.querySelectorAll('a[href]')].slice(0,200).map(node=>safeLink(node.getAttribute('href'),base));
  return [...new Set(values.filter(value=>value.startsWith('https:')))].slice(0,40);
}

export function checkCaptureScope(url,scope) {
  if (scope && (url.origin!==scope.origin || !url.pathname.startsWith(scope.directory) ||
      url.search || /%(?:2f|5c)/i.test(url.pathname))) {
    throw new Problem(422,'页面跳转超出本次采集范围。');
  }
}

export function readCaptureMetadata(document, url) {
  const meta = key=>document.querySelector('meta[property="'+key+'"],meta[name="'+key+'"]')?.getAttribute('content')?.trim() || '';
  const schema = [];
  for (const node of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,12)) {
    if (node.textContent.length > 100000) continue;
    try {
      const parsed = JSON.parse(node.textContent);
      const values = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed];
      schema.push(...values.slice(0,50).filter(item=>item && typeof item==='object'));
    } catch {}
  }
  const types = item=>[item?.['@type']].flat().map(value=>String(value || '').toLowerCase().split('/').at(-1));
  const page = new URL(url);
  const website = schema.find(item=>types(item).includes('website') && typeof item.name==='string' &&
    typeof item.url==='string' && safeLink(item.url,page) && new URL(item.url,page).origin===page.origin);
  const siteName = meta('og:site_name') || meta('application-name') || website?.name.trim() || '';
  const article = schema.find(item=>types(item).some(type=>/^(?:article|newsarticle|blogposting|techarticle)$/.test(type)));
  const person = schema.find(item=>types(item).includes('profilepage'))?.mainEntity ?? schema.find(item=>types(item).includes('person'));
  const byline = [article?.author].flat().find(value=>value && typeof value==='object') ??
    (person && typeof person==='object' ? person : null);
  const authorUrl = byline?.url || document.querySelector('a[rel~="author"],link[rel~="author"]')?.getAttribute('href');
  const rawLinks = article ? [] : [...[person?.sameAs].flat(),
    ...[...document.querySelectorAll('a[rel~="me"],link[rel~="me"]')].map(link=>link.getAttribute('href'))];
  return readProfileMetadata(document,url,{
    title:(meta('og:title') || document.querySelector('title')?.textContent?.trim() || siteName).slice(0,180),
    description:(meta('og:description') || meta('description') || (page.pathname==='/' && typeof website?.description==='string' ? website.description.trim() : '')).slice(0,400),
    siteName:siteName.slice(0,160),
    pageType:(types(article)[0] || (person && types(person).includes('person') ? 'profile' : meta('og:type'))).toLowerCase().slice(0,80),
    author:(typeof byline?.name==='string' ? byline.name : meta('author')).trim().slice(0,160),
    authorUrl:typeof authorUrl==='string' ? safeLink(authorUrl,url) : '',
    publishedAt:(typeof article?.datePublished==='string' ? article.datePublished : meta('article:published_time')).slice(0,100),
    authorProfiles:[...new Set(rawLinks.filter(value=>typeof value==='string').map(value=>safeLink(value,url)).filter(Boolean))].slice(0,12),
    icons:[...document.querySelectorAll('link[rel~="icon" i],link[rel="apple-touch-icon" i]')].slice(0,12)
      .map(node=>safeLink(node.getAttribute('href') || '',url)).filter(href=>href && href!==url.href).slice(0,2),
  });
}

export function readLinkEvidence(document,url) {
  const metadata = readCaptureMetadata(document,url);
  if (metadata.authorVerified) return metadata;
  if (document.querySelector('iframe[src*="captcha"],[data-sitekey],.g-recaptcha') ||
      /^(?:access denied|just a moment|forbidden|page not found|sign in\b|log in\b|安全验证|环境异常|请登录)/i.test(metadata.title || document.title) ||
      [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,12).some(node=>
        /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(node.textContent))) {
    throw new Error('页面要求登录、验证或付费。');
  }
  if (supportedProfile(url)) return metadata;
  if (document.querySelector('input[type="password"]')) {
    if (metadata.title && metadata.description && !/\/(?:login|signin|account|auth)(?:\/|$)/i.test(new URL(url).pathname)) return metadata;
    throw new Error('页面要求登录、验证或付费。');
  }
  const root = document.querySelector('main,article,[role="main"]') || document.body;
  const parts = [...(root?.querySelectorAll('h1,h2,h3,p,li') ?? [])].slice(0,180)
    .filter(node=>!node.closest('nav,aside,footer,form,template,[hidden],[aria-hidden="true"]'))
    .map(node=>node.textContent.replace(/\s+/g,' ').trim().slice(0,380)).filter(Boolean);
  const heading = root?.querySelector('h1')?.textContent.trim().slice(0,180);
  const title = /^(?:home(?:page)?|首页)?$/i.test(metadata.title) ? (new URL(url).pathname==='/' && metadata.siteName) || heading || metadata.title : metadata.title;
  const firstParagraph = [...(root?.querySelectorAll('p') ?? [])].slice(0,8)
    .filter(node=>!node.closest('nav,footer,form,aside,[hidden],[aria-hidden="true"]'))
    .map(node=>node.textContent.replace(/\s+/g,' ').trim())
    .find(text=>text.length>=36 && text.length<=400 && !/cookies?|privacy policy|javascript|隐私政策|请登录|启用脚本/i.test(text));
  return {...metadata,title,description:metadata.description || firstParagraph || '',
    pageText:[...new Set(parts)].join('\n').slice(0,2800)};
}

function inlineText(node,base) {
  if (node.nodeType===3) return node.nodeValue ?? '';
  if (node.nodeType!==1 || ignoredElements.has(node.tagName) || node.tagName==='IMG') return '';
  if (node.tagName==='BR') return '\n';
  const text = [...node.childNodes].map(child=>inlineText(child,base)).join('');
  if (node.tagName==='A') {
    const href = safeLink(node.getAttribute('href'),base);
    return href && text.trim() && text.trim()!==href ? text+' ('+href+')' : text;
  }
  return text;
}

function imageSource(element,base) {
  for (const attr of ['data-original','data-src','data-lazy-src']) {
    const value = element.getAttribute(attr);
    if (!value) continue;
    const absolute = safeLink(value,base);
    if (absolute) return absolute;
  }
  const srcset = element.getAttribute('data-srcset') || element.getAttribute('srcset');
  const candidates = srcset?.split(',').map(item=>item.trim().split(/\s+/)) ?? [];
  const ranked = candidates.filter(([path])=>path && !path.startsWith('data:'))
    .sort((left,right)=>(Number.parseFloat(right[1]) || 0)-(Number.parseFloat(left[1]) || 0));
  for (const [value] of ranked) {
    const url = safeLink(value,base);
    if (url) return url;
  }
  return safeLink(element.getAttribute('src'),base);
}

function textValue(node,base) {
  if (node.tagName==='TABLE') {
    return [...node.querySelectorAll('tr')].map(row=>[...row.children].filter(cell=>/^(?:TD|TH)$/.test(cell.tagName))
      .map(cell=>inlineText(cell,base).trim().replace(/\s+/g,' ')).join(' | ')).filter(Boolean).join('\n');
  }
  const text = inlineText(node,base).replace(/\r\n?/g,'\n').trim();
  if (/^H[1-6]$/.test(node.tagName)) return '#'.repeat(Number(node.tagName[1]))+' '+text;
  if (node.tagName==='PRE') return '```\n'+text+'\n```';
  if (node.tagName==='BLOCKQUOTE') return text.split('\n').map(line=>'> '+line).join('\n');
  if (node.tagName==='LI') return '- '+text;
  return text;
}

export function extractDocumentBlocks(root,base) {
  const blocks = [];
  let images = 0;
  function emitText(node) {
    const text = textValue(node,base);
    if (text && !/^#{1,6} $/.test(text)) blocks.push({kind:'text',text,tag:node.tagName.toLowerCase()});
  }
  function image(node) {
    if (++images > 100) throw new Problem(413,'文章图片超过 100 张，无法完整自动收录。');
    const figure = node.closest('figure');
    const caption = (figure?.querySelector('figcaption')?.textContent ?? node.getAttribute('alt') ?? '').trim().slice(0,250);
    blocks.push({kind:'image',order:images,url:imageSource(node,base),caption});
  }
  function walk(node) {
    if (node.nodeType!==1 || ignoredElements.has(node.tagName)) return;
    if (node.tagName==='IMG') { image(node); return; }
    if (node.tagName==='FIGCAPTION') return;
    if (contentElements.has(node.tagName)) {
      const images = [...node.querySelectorAll('img')];
      if (!images.length) {
        emitText(node);
        for (const item of images) image(item);
        return;
      }
      // Split paragraphs at inline images so missing and stored media keep their position.
      let buffer = /^H[1-6]$/.test(node.tagName) ? '#'.repeat(Number(node.tagName[1]))+' ' :
        node.tagName==='LI' ? '- ' : node.tagName==='BLOCKQUOTE' ? '> ' : '';
      const flush = ()=>{
        const text = buffer.trim();
        if (text) blocks.push({kind:'text',text,tag:node.tagName.toLowerCase()});
        buffer = '';
      };
      function inline(child) {
        if (child.nodeType===3) { buffer += child.nodeValue; return; }
        if (child.nodeType!==1 || ignoredElements.has(child.tagName)) return;
        if (child.tagName==='IMG') { flush();image(child);return; }
        if (child.tagName==='BR') { buffer+='\n';return; }
        if (child.tagName==='TR' && buffer && !buffer.endsWith('\n')) buffer+='\n';
        if (/^(?:TD|TH)$/.test(child.tagName) && child.previousElementSibling) buffer+=' | ';
        const previous = buffer.length;
        for (const nested of child.childNodes) inline(nested);
        if (child.tagName==='A') {
          const href = safeLink(child.getAttribute('href'),base);
          if (href && buffer.length>previous && buffer.slice(previous).trim()!==href) buffer+=' ('+href+')';
        }
      }
      for (const child of node.childNodes) inline(child);
      flush();
      return;
    }
    let buffer = '';
    const flush = ()=>{
      if (buffer.trim()) blocks.push({kind:'text',text:buffer.trim(),tag:'p'});
      buffer = '';
    };
    for (const child of node.childNodes) {
      if ((child.nodeType===3 || inlineElements.has(child.tagName)) &&
          !child.querySelector?.('img,p,section,div,blockquote,pre,table')) {
        buffer += inlineText(child,base);
      } else {
        flush();
        walk(child);
      }
    }
    flush();
  }
  walk(root);
  return blocks;
}
