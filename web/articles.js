import { assetDisplayTitle } from './asset-detail.js';
import { animatedCoverBadge, indexCoverFiles, isAnimatedCover } from './cover-media.js';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

const stateLabels = {
  queued: '等待处理', running: '正在处理', waiting: '需要补充',
  done: '已完成', failed: '处理失败', cancelled: '已取消',
};

const articlePlatforms = [
  {id:'wechat', label:'微信', domains:['weixin.qq.com','wechat.com']},
  {id:'xiaohongshu', label:'小红书', domains:['xiaohongshu.com','xhslink.com']},
  {id:'douyin', label:'抖音', domains:['douyin.com','iesdouyin.com']},
  {id:'x', label:'X', domains:['x.com','twitter.com']},
];
const platformFilters = [{id:'',label:'全部来源'}, ...articlePlatforms, {id:'other',label:'其他'}];

function sourceFor(asset, sources) {
  return sources.find(source=>source.id===asset.sourceArticleId) ??
    sources.find(source=>(asset.sourceIds || []).includes(source.id));
}

function coverFor(asset, source) {
  if (/^\/(?:media\/[a-z0-9_.-]+|api\/files\/[a-z0-9-]+)$/i.test(asset.cover || '')) return asset.cover;
  const file = source?.files?.find(item => /^image\/(png|jpeg|webp|gif)$/.test(item.type || '') && /^[a-z0-9-]+$/i.test(item.id || ''));
  return file ? `/api/files/${file.id}` : '';
}

function platformFor(source) {
  const link = externalURL(source?.url || source?.canonicalUrl || '');
  if (!link) return undefined;
  const host = new URL(link).hostname;
  return articlePlatforms.find(platform=>platform.domains.some(domain=>host===domain || host.endsWith('.'+domain)));
}

export function articleSourceLabel(source) {
  return platformFor(source)?.label || source?.platform || source?.author || '手动资料';
}

function dateLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

function articleCard(asset, source, {guest, selecting, selected, status, coverFiles, view}) {
  const cover = view==='list' ? '' : coverFor(asset, source);
  const animated = isAnimatedCover(cover, coverFiles);
  const link = externalURL(source?.url || source?.canonicalUrl || '');
  const excerpt = (asset.summary || asset.body || '').replace(/\s+/g, ' ').trim();
  const date = dateLabel(asset.updatedAt || asset.createdAt);
  const selection = !guest && selecting ? `<label class="article-select-control"><input class="article-select" type="checkbox" value="${escapeHTML(asset.id)}" aria-label="选择 ${escapeHTML(assetDisplayTitle(asset))}" ${selected.has(asset.id)?'checked':''}></label>` : '';
  const action = status === 'trash' ? 'article-restore' : 'article-trash';
  const actionLabel = status === 'trash' ? '恢复' : '移入回收站';
  return `<article class="article-entry${selection?' article-entry-selecting':''}">
    ${selection}
    ${cover ? `<button type="button" class="article-cover" data-action="read-article" data-id="${escapeHTML(asset.id)}" aria-label="阅读 ${escapeHTML(assetDisplayTitle(asset))}${animated ? '（动图封面）' : ''}"><img src="${escapeHTML(cover)}" alt="" loading="lazy">${animated ? animatedCoverBadge : ''}</button>` : ''}
    <div class="article-entry-content">
      <div class="article-entry-meta"><span>${escapeHTML(asset.category || '文章')}</span><span>${escapeHTML(articleSourceLabel(source))}</span>${asset.demo ? '<span>示例</span>' : ''}</div>
      <div class="article-heading-row"><h3><button class="article-title-button" type="button" data-action="read-article" data-id="${escapeHTML(asset.id)}">${escapeHTML(assetDisplayTitle(asset))}</button></h3>${link ? `<a class="article-original-link" href="${escapeHTML(link)}" target="_blank" rel="noopener noreferrer">阅读原文 <span aria-hidden="true">↗</span></a>` : ''}</div>
      ${source?.author ? `<p class="article-author">${escapeHTML(source.author)}</p>` : ''}
      ${excerpt ? `<p class="article-excerpt">${escapeHTML(excerpt)}</p>` : ''}
      <div class="article-entry-footer"><span>${escapeHTML(date)}</span><button type="button" class="article-read-link" data-action="read-article" data-id="${escapeHTML(asset.id)}">阅读文章 <span aria-hidden="true">→</span></button>${!guest && !selecting ? `<button type="button" class="article-item-action" data-action="${action}" data-id="${escapeHTML(asset.id)}" aria-label="${actionLabel} ${escapeHTML(assetDisplayTitle(asset))}">${actionLabel}</button>` : ''}</div>
    </div>
  </article>`;
}

function captureForm(guest, arbitraryCapture) {
  if (guest) return `<section class="article-capture panel"><h2>收集文章</h2><p>登录个人空间后可以保存链接和原文。</p></section>`;
  return `<section class="article-capture panel" aria-labelledby="article-capture-title">
    <div class="panel-head"><div><h2 id="article-capture-title">收集文章</h2><p>保存链接与原始正文，方便日后阅读。</p></div></div>
    <form id="article-capture-form" class="form-grid">
      <div class="field"><label for="article-capture-title-input">标题（可选）</label><input id="article-capture-title-input" name="title" maxlength="180" placeholder="输入文章标题"></div>
      <div class="field"><label for="article-capture-author">作者（可选）</label><input id="article-capture-author" name="author" maxlength="160" placeholder="输入原作者"></div>
      <div class="field"><label for="article-capture-urls">文章链接</label><textarea id="article-capture-urls" name="urls" rows="2" placeholder="每行一个链接"></textarea></div>
      <div class="field"><label for="article-capture-text">原文（可选）</label><textarea id="article-capture-text" name="text" rows="5" placeholder="粘贴文章正文"></textarea><small>${arbitraryCapture?'本地版可尝试读取公开网页。':'站点版可自动读取公开 GitHub 仓库的 README。'}如果链接要求登录或验证，可以补充正文。</small></div>
      <div><button class="button button-primary" type="submit">收集文章</button></div><div class="form-error" role="alert"></div>
    </form>
  </section>`;
}

function taskRows(jobs, sources, guest) {
  const items = jobs.filter(job => job.articleOnly === true && !job.removed).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!items.length) return '';
  return `<section class="article-tasks panel" aria-labelledby="article-tasks-title"><div class="panel-head"><h2 id="article-tasks-title">收集进度</h2></div>
    ${items.map(job => {
      const source = sources.find(item => item.id === job.sourceId);
      const state = stateLabels[job.state] || '状态未知';
      return `<div class="article-task"><div class="article-task-content"><h3>${escapeHTML(source?.title || source?.url || '未命名资料')}</h3><p>${escapeHTML(state)}${job.error ? ` · ${escapeHTML(job.error)}` : ''}</p></div>
        <div class="article-task-actions"><button class="button button-secondary" type="button" data-action="source" data-id="${escapeHTML(job.sourceId)}">查看原文</button>
        ${!guest && ['failed', 'waiting', 'cancelled'].includes(job.state) ? `<button class="button button-secondary" type="button" data-action="retry" data-id="${escapeHTML(job.id)}">重试</button>` : ''}
        ${!guest && ['queued', 'running'].includes(job.state) ? `<button class="button button-subtle" type="button" data-action="cancel-job" data-id="${escapeHTML(job.id)}">取消</button>` : ''}</div></div>`;
    }).join('')}</section>`;
}

export function articleResults({assets = [], sources = [], guest = false, query = '', platform = '', status = 'active', selecting = false, selected = new Set(), view = 'cards'} = {}) {
  const term = String(query).trim().toLocaleLowerCase();
  const currentStatus = !guest && status === 'trash' ? 'trash' : 'active';
  const articles = assets.filter(asset=>asset.type==='article' && asset.status===currentStatus)
    .map(asset=>({asset,source:sourceFor(asset,sources)}))
    .filter(({asset,source})=>{
      if (platform && (platformFor(source)?.id || 'other') !== platform) return false;
      return !term || [asset.title, asset.summary, asset.body, asset.category, ...(asset.tags || []), source?.title, articleSourceLabel(source), source?.platform, source?.author]
        .some(value=>String(value || '').toLocaleLowerCase().includes(term));
    }).sort((a,b)=>String(b.asset.updatedAt || b.asset.createdAt || '').localeCompare(String(a.asset.updatedAt || a.asset.createdAt || '')));
  const filtered = Boolean(term || platform);
  const coverFiles = indexCoverFiles(sources);
  const markup = articles.length ? `<div class="article-list${view==='list'?' is-row-view':''}">${articles.map(({asset,source})=>articleCard(asset,source,{guest,selecting,selected,status:currentStatus,coverFiles,view})).join('')}</div>` :
    `<div class="article-empty"><h2>${filtered ? '没有找到相关文章' : currentStatus==='trash' ? '回收站为空' : '文章库还是空的'}</h2><p>${filtered ? '可以切换来源或更换关键词。' : currentStatus==='trash' ? '移入回收站的文章会显示在这里。' : guest ? '登录后收集文章，建立自己的阅读空间。' : '粘贴链接或原文，开始收藏第一篇文章。'}</p></div>`;
  return {count:articles.length,markup,ids:articles.map(({asset})=>asset.id)};
}

export function renderArticles({assets = [], sources = [], jobs = [], guest = false, query = '', platform = '', status = 'active', selecting = false, selected = new Set(), arbitraryCapture = false, view = 'cards'} = {}) {
  const currentStatus = !guest && status === 'trash' ? 'trash' : 'active';
  const results = articleResults({assets,sources,guest,query,platform,status:currentStatus,selecting,selected,view});
  const controls = [['cards','grid','卡片'],['list','list','列表']].map(([value,icon,label])=>`<button type="button" data-action="article-view" data-value="${value}" aria-pressed="${view===value}" class="${view===value?'active':''}"><svg aria-hidden="true"><use href="#i-${icon}"/></svg>${label}</button>`).join('');
  return `<div class="articles-page">
    <div class="page-heading article-page-heading"><div><h1>文章库</h1><p>收藏值得反复阅读的文章与原始资料。</p></div>${guest ? '' : '<div class="article-add-actions"><button class="button button-primary" type="button" data-action="article-new" data-teach-target="new-article">新增文章</button><button class="button button-secondary" type="button" data-action="article-new-batch">批量添加</button></div>'}</div>
    <div class="articles-layout"><div class="articles-main">
      <div class="articles-toolbar"><label class="search-box"><svg aria-hidden="true"><use href="#i-search"></use></svg><input id="article-search" type="search" value="${escapeHTML(query)}" placeholder="搜索文章、来源或正文" aria-label="搜索文章"></label><div class="segmented article-view-switch" role="group" aria-label="文章视图">${controls}</div><span class="articles-count" aria-live="polite">${results.count} 篇文章</span></div>
      <div class="article-sources" role="group" aria-label="按来源筛选文章">${platformFilters.map(({id,label})=>`<button type="button" class="article-source-filter" data-action="article-platform" data-value="${id}" aria-pressed="${platform===id}">${label}</button>`).join('')}</div>
      ${guest ? '' : `<div class="article-management"><div class="article-management-bar"><div class="article-status-filter" role="group" aria-label="按文章状态筛选"><button type="button" data-action="article-status" data-value="active" aria-pressed="${currentStatus==='active'}">文章库</button><button type="button" data-action="article-status" data-value="trash" aria-pressed="${currentStatus==='trash'}">回收站</button></div><button type="button" class="button button-secondary" data-action="article-select-toggle" aria-pressed="${selecting}">${selecting?'完成选择':'批量选择'}</button></div>${selecting ? `<div class="article-selection batch-bar"><span>已选择 <strong id="article-selected-count">${selected.size}</strong> 篇</span><button type="button" class="button button-secondary" data-action="article-select-all">全选当前结果</button><button type="button" class="button button-secondary" data-action="${currentStatus==='trash'?'article-batch-restore':'article-batch-trash'}">${currentStatus==='trash'?'恢复选中':'移入回收站'}</button></div>` : ''}</div>`}
      <div class="articles-results">${results.markup}</div>
    </div><aside class="articles-aside">${captureForm(guest,arbitraryCapture)}${taskRows(jobs, sources, guest)}</aside></div>
  </div>`;
}

function externalURL(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function readingBlocks(text, figures) {
  const paragraphs = String(text || '').replace(/\r\n?/g, '\n').split(/\n[\t ]*\n|\n(?=\d{2}[\t ]+[^\n]*\/[^\n]+)/);
  return paragraphs.filter(part => part.trim()).map(part => {
    const heading = part.match(/^(#{1,3})[ \t]+([^\n]+)$/);
    if (heading) return `<h${heading[1].length + 1}>${escapeHTML(heading[2])}</h${heading[1].length + 1}>`;
    const numbered = part.match(/^(\d{2})[ \t]+([^\n]*\/[^\n]+)(?:\n|$)/);
    let title = '';
    if (numbered) {
      const number = Number(numbered[1]);
      const entryFigures = figures.get(number);
      title = `<h2>${escapeHTML(numbered[1]+' '+numbered[2])}</h2>`;
      if (entryFigures) {
        figures.delete(number);
        title += entryFigures.map(renderFigure).join('');
      }
      part = part.slice(numbered[0].length);
    }
    const blocks = [];
    while (part.length > 1200) {
      const window = part.slice(0, 1200);
      const boundary = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('。'), window.lastIndexOf('！'), window.lastIndexOf('？'), window.lastIndexOf('. '));
      const end = boundary >= 400 ? boundary + 1 : 1200;
      blocks.push(part.slice(0, end));
      part = part.slice(end);
    }
    if (part) blocks.push(part);
    return title + blocks.map(block => `<p>${escapeHTML(block)}</p>`).join('');
  }).join('');
}

function renderFigure(file) {
  return `<figure class="article-reading-illustration"><img src="/api/files/${encodeURIComponent(file.id)}" alt="" loading="lazy"><figcaption>${escapeHTML(file.caption||file.name||'文章配图')}</figcaption></figure>`;
}

function structuredArticleBody(body,source,figures) {
  const blocks = source?.contentBlocks;
  if (!blocks?.length || (source.articleLayout?.baseText !== undefined && source.articleLayout.baseText!==body)) return null;
  const images=new Map(figures.map(file=>[file.order,file]));
  let end=0;
  const sections=[];
  for(const block of blocks){
    if(block.start<end || block.end>body.length)return null;
    const gap=body.slice(end,block.start);
    if(gap.trim())sections.push(readingBlocks(gap,new Map()));
    const text=body.slice(block.start,block.end);
    let content;
    if(block.kind==='image')content=images.has(block.order)?renderFigure(images.get(block.order)):'<p class="muted">图片缺失，请查看原文。</p>';
    else if(block.kind==='image-missing')content=`<p class="article-missing">${escapeHTML(text)}</p>`;
    else if(/^h[1-6]$/.test(block.kind)){
      const tag='h'+Math.min(6,Number(block.kind[1])+1);
      content=`<${tag}>${escapeHTML(text.replace(/^#{1,6}\s/,''))}</${tag}>`;
    }else if(block.kind==='pre')content=`<pre><code>${escapeHTML(text.replace(/^```[^\n]*\n|\n```$/g,''))}</code></pre>`;
    else if(block.kind==='blockquote')content=`<blockquote>${escapeHTML(text.replace(/^> /gm,''))}</blockquote>`;
    else if(block.kind==='table')content=`<div class="table-wrap"><table class="data-table"><tbody>${text.split('\n').map(row=>`<tr>${row.split(' | ').map(cell=>`<td>${escapeHTML(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    else content=`<p>${escapeHTML(text)}</p>`;
    sections.push(`<div class="article-content-block" data-block-start="${Number(block.start)}" data-block-end="${Number(block.end)}">${content}</div>`);
    end=block.end;
  }
  if(body.slice(end).trim())sections.push(readingBlocks(body.slice(end),new Map()));
  return sections.join('');
}

function orderedArticleBody(body, layout, originals) {
  if (layout?.version !== 1 || layout.baseText !== body || !Array.isArray(layout.placements) ||
      layout.placements.length !== originals.length || !originals.length) return null;
  let offset = 0;
  const parts = [];
  for (const [index,placement] of layout.placements.entries()) {
    if (placement?.order !== originals[index].order || !Number.isSafeInteger(placement.offset) ||
        placement.offset < offset || placement.offset > body.length) return null;
    const content = body.slice(offset,placement.offset);
    if (content.trim()) parts.push(readingBlocks(content,new Map()));
    parts.push(renderFigure(originals[index]));
    offset = placement.offset;
  }
  const rest = body.slice(offset);
  if (rest.trim()) parts.push(readingBlocks(rest,new Map()));
  return parts.join('');
}

export function renderArticleReading(asset, sources = [], {guest=false,savedLinks=[]}={}) {
  const source = sourceFor(asset, sources);
  const link = externalURL(source?.url || source?.canonicalUrl || '');
  const cover = coverFor(asset, source);
  const date = dateLabel(source?.publishedAt || asset.createdAt);
  const images = (source?.files ?? []).filter(file=>/^[a-z0-9-]+$/i.test(file.id) &&
    /^image\/(png|jpeg|gif|webp)$/.test(file.type));
  const originals = images.filter(file=>file.kind==='original').sort((a,b)=>(a.order ?? 0)-(b.order ?? 0));
  const figures = new Map();
  if (originals.length) {
    for (const file of originals) {
      const entry = Number.isInteger(file.entry) ? file.entry : null;
      if (!figures.has(entry)) figures.set(entry,[]);
      figures.get(entry).push(file);
    }
  } else {
    for (const file of images) if (Number.isInteger(file.entry)) figures.set(file.entry,[file]);
  }
  const introFigures = figures.get(null) ?? [];
  figures.delete(null);
  const inlineCover = originals.length > 0 || [...figures.values()].flat().some(file=>cover==='/api/files/'+file.id);
  const ordered = structuredArticleBody(asset.body,source,originals) ?? orderedArticleBody(asset.body,source?.articleLayout,originals);
  const body = ordered ?? readingBlocks(asset.body,figures);
  const remainingFigures = [...figures.values()].flat().sort((a,b)=>(a.order ?? 0)-(b.order ?? 0));
  const followed = source && savedLinks.some(item=>item.kind==='author' && (
    item.sourceIds.includes(source.id) || item.profiles.some(profile=>profile.canonical===source.authorProfile?.canonical)));
  return `<article class="article-reading">
    <header class="article-reading-header"><div class="article-reading-kicker">${escapeHTML(asset.category || '文章')}<span> / </span>${escapeHTML(articleSourceLabel(source))}</div>
      <div class="article-reading-title-row"><h1 tabindex="-1">${escapeHTML(assetDisplayTitle(asset) || '未命名文章')}</h1>${link ? `<a class="article-original-link" href="${escapeHTML(link)}" target="_blank" rel="noopener noreferrer">阅读原文 <span aria-hidden="true">↗</span></a>` : ''}</div>
      ${source?.author ? `<div class="article-author-line"><p class="article-author">${escapeHTML(source.author)}</p>
        ${guest ? '' : followed ? '<a class="text-link" href="#authors">已关注</a>' : `<button type="button" class="text-link" data-action="follow-source-author" data-id="${escapeHTML(source.id)}">关注作者</button>`}</div>` : ''}
      ${asset.summary ? `<p class="article-reading-summary">${escapeHTML(asset.summary)}</p>` : ''}
      <div class="article-reading-meta">${date ? `<span>${escapeHTML(date)}</span>` : ''}
        ${source?.contentBlocks?.length ? `<span>${escapeHTML(source.completeness)}</span>` : ''}</div>
      ${source ? `<div class="toolbar-left mt-12"><button type="button" class="button button-secondary" data-action="source-folder-article" data-id="${escapeHTML(source.id)}">出处合集</button>
        ${guest || !source.hasText ? '' : `<button type="button" class="button button-secondary" data-action="prepare-article-prompts" data-id="${escapeHTML(source.id)}">整理 Prompt</button>`}
        ${!guest && source.contentBlocks?.length && !source.verifiedAt ? `<button type="button" class="button button-secondary" data-action="verify-article" data-id="${escapeHTML(source.id)}">确认图文已核对</button>` : ''}</div>` : ''}
    </header>
    ${cover && !inlineCover ? `<img class="article-reading-cover" src="${escapeHTML(cover)}" alt="" loading="lazy">` : ''}
    <div class="article-reading-body">${ordered===null ? introFigures.map(renderFigure).join('') : ''}${body || '<p>暂无正文。</p>'}${ordered===null && remainingFigures.length ? `<section><h2>文章配图</h2>${remainingFigures.map(renderFigure).join('')}</section>` : ''}</div>
  </article>`;
}
