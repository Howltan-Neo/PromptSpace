const escape = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const icon = name => '<svg aria-hidden="true"><use href="#i-'+name+'"></use></svg>';
const categories = ['免费资源','常用工具','组件与模板','开发文档','参考网站'];
globalThis.document?.addEventListener('load',event=>{
  const image=event.target;
  if (image instanceof HTMLImageElement && image.classList.contains('directory-favicon')) image.parentElement.dataset.iconReady='true';
},true);
const action = (name,label,id='',type='secondary') => `<button class="button button-${type}" type="button" data-action="${name}" data-id="${escape(id)}">${label}</button>`;
const identify = (kind,id,label='AI 一键识别') => `<div class="directory-identify"><button type="button" class="button button-secondary" data-action="identify-${kind}" data-id="${escape(id)}" aria-describedby="identify-${escape(id)}">${label}</button><small id="identify-${escape(id)}">可能产生模型费用。启用 Cloud 时也可能消耗积分。</small></div>`;

function external(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function openLink(url,label,className='directory-link') {
  const href = external(url);
  return href ? `<a class="${className}" href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(label)}<span aria-hidden="true">↗</span></a>` : '';
}

function matches(query, values) {
  return !query || values.some(value=>String(value ?? '').toLowerCase().includes(query));
}

function websiteIcon(item) {
  return `<span class="directory-icon" aria-hidden="true">${icon('link')}<img class="directory-favicon" src="/api/websites/${encodeURIComponent(item.id)}/icon" width="24" height="24" loading="lazy" decoding="async" alt=""></span>`;
}

function authorIcon(item) {
  return `<span class="directory-icon directory-author-icon" aria-hidden="true">${icon('user')}<img class="directory-favicon directory-avatar" src="/api/authors/${encodeURIComponent(item.id)}/avatar?v=${encodeURIComponent(item.updatedAt || '')}" width="40" height="40" loading="lazy" decoding="async" alt=""></span>`;
}

function compactCard(name, mark, controls, detail='') {
  return `<article class="directory-card directory-compact-card"><header class="directory-card-head">${mark}<h2>${escape(name)}</h2></header>${detail}<footer class="directory-actions">${controls}</footer></article>`;
}

function authorHomepages(profiles) {
  const links = profiles.filter(profile=>external(profile.url));
  if (links.length===0) return '<button class="button button-secondary" type="button" disabled title="尚未保存主页">打开主页</button>';
  if (links.length===1) return openLink(links[0].url,'打开主页','button button-secondary directory-link');
  return `<details class="directory-homepages"><summary class="button button-secondary">打开主页${icon('chevron')}</summary><div class="directory-platforms">${links.map(profile=>openLink(profile.url,profile.platform)).join('')}</div></details>`;
}

const compactGrid = cards => `<div class="directory-grid directory-grid-compact">${cards.join('')}</div>`;

function librarySources(data) {
  const bySource = new Map(data.assets.filter(asset=>asset.type==='article' && asset.status==='active')
    .map(asset=>[asset.sourceArticleId ?? asset.sourceIds?.[0],asset]));
  return data.sources.filter(source=>source.author && bySource.has(source.id))
    .map(source=>({...source,asset:bySource.get(source.id)}));
}

function authorResults(data, query, grid) {
  const authors = (data.savedLinks ?? []).filter(item=>item.kind==='author');
  const sources = librarySources(data);
  const followedSources = new Set();
  const cards = authors.map(author=>{
    const profiles = author.profiles.map(profile=>profile.canonical);
    const [primary] = author.profiles;
    const url = primary && external(primary.canonical);
    const handle = url && (new URL(url).pathname.split('/').filter(Boolean).at(-1) || primary.platform);
    const needsName = url && !author.nameVerified && !author.nameEdited && (author.needsName ||
      /的个人空间\s*[-–—|_]|\s[-–—|]\s(?:小红书|YouTube|知乎)$/i.test(author.name) ||
      (!author.description && author.name.toLowerCase()===handle?.toLowerCase()));
    const missingBio = !needsName && !author.description && author.profiles.some(profile=>['小红书','GitHub','X','YouTube','哔哩哔哩','知乎'].includes(profile.platform));
    const recognition = needsName ? identify('author',author.id) : missingBio ? identify('author-details',author.id,'补充简介') : '';
    const browserAvatar = data.capabilities?.hosted && !needsName && author.profiles.some(profile=>profile.platform==='小红书');
    const avatarAction = browserAvatar ? `<span class="directory-avatar-retry">${action('identify-author-avatar','读取头像',author.id,'subtle')}</span>` : '';
    const articles = sources.filter(source=>author.sourceIds.includes(source.id) || profiles.includes(source.authorProfile?.canonical));
    for (const source of articles) followedSources.add(source.id);
    if (!matches(query,[author.name,author.description,...profiles,...author.profiles.map(profile=>profile.platform),...articles.map(source=>source.title)])) return '';
    if (grid) return compactCard(author.name,authorIcon(author),
      authorHomepages(author.profiles)+avatarAction+action('edit-author','编辑',author.id,'subtle')+action('remove-author','取消关注',author.id,'subtle'),recognition);
    return `<article class="directory-card">
      <header class="directory-card-head">${authorIcon(author)}<div><h2>${escape(author.name)}</h2><p>${author.profiles.length} 个主页 · ${articles.length} 篇文章</p></div></header>
      ${author.description ? `<p class="directory-description">${escape(author.description)}</p>` : ''}
      ${author.profiles.length ? `<div class="directory-platforms">${author.profiles.map(item=>openLink(item.url,item.platform)).join('')}</div>` : ''}
      ${articles.length ? `<details class="directory-articles"><summary>已收录文章</summary><ul>${articles.map(source=>`<li><button type="button" class="text-link" data-action="read-article" data-id="${escape(source.asset.id)}">${escape(source.asset.title)}</button></li>`).join('')}</ul></details>` : ''}
      ${recognition}
      <footer class="directory-actions">${avatarAction}${action('edit-author','管理主页',author.id)}${author.profiles.length ? action('discover-author','发现主页',author.id) : ''}${action('remove-author','取消关注',author.id,'subtle')}</footer>
    </article>`;
  }).filter(Boolean);
  const followed = cards.length ? (grid ? compactGrid(cards) : `<div class="directory-grid">${cards.join('')}</div>`) :
    `<div class="directory-empty"><h2>${query ? '没有匹配的关注作者' : '还没有关注的作者'}</h2><p>${query ? '可以搜索作者、平台或文章名。' : grid ? '添加作者主页即可关注。' : '添加作者主页，或从已收录文章关注作者。'}</p></div>`;
  if (grid) return followed;
  const suggestions = new Map();
  for (const source of sources) {
    if (followedSources.has(source.id) || !matches(query,[source.author,source.title,source.authorProfile?.platform])) continue;
    const key = source.authorProfile?.canonical ?? source.id;
    const group = suggestions.get(key) ?? [];
    group.push(source);
    suggestions.set(key,group);
  }
  return `${followed}
    ${suggestions.size ? `<section class="directory-suggestions" aria-label="从文章关注"><h2>从已收录文章关注</h2><div class="directory-grid">${[...suggestions.values()].map(items=>{
      const [source] = items;
      return `<article class="directory-card directory-suggestion"><div><h3>${escape(source.author)}</h3>
        <p>${escape(source.title)}${items.length>1 ? ` 等 ${items.length} 篇` : ''}</p></div>
        <div class="directory-actions">${source.authorProfile ? openLink(source.authorProfile.url,source.authorProfile.platform) : ''}
        ${action('follow-source-author','关注',source.id)}</div></article>`;
    }).join('')}</div></section>` : ''}`;
}

function websiteResults(data, query, category, tag, grid) {
  const items = (data.savedLinks ?? []).filter(item=>item.kind==='website' &&
    (!category || item.category===category) && (!tag || item.tags.includes(tag)) &&
    matches(query,[item.title,item.url,item.description,item.category,...item.tags]));
  const controls = item => openLink(item.url,'打开网站','button button-secondary directory-link')+action('edit-website','编辑',item.id,'subtle')+action('remove-website','移除',item.id,'subtle');
  const incomplete = item => {
    const url=external(item.url);
    return item.needsName || item.needsDetails || (!item.description && url && new URL(url).hostname.replace(/^www\./,'')===item.title.toLowerCase().replace(/^www\./,''));
  };
  if (grid && items.length) return compactGrid(items.map(item=>compactCard(item.title,websiteIcon(item),controls(item),incomplete(item)?identify('website',item.id):'')));
  return items.length ? categories.filter(name=>items.some(item=>item.category===name)).map(name=>
    `<section class="directory-group"><h2>${name}</h2><div class="directory-grid">${items.filter(item=>item.category===name).map(item=>{
      const host = external(item.url) ? new URL(item.url).hostname : '';
      const needsInfo = incomplete(item);
      return `<article class="directory-card">
        <header class="directory-card-head">${websiteIcon(item)}<div><h3>${openLink(item.url,item.title,'directory-title-link')}</h3>${host && host.toLowerCase()!==item.title.toLowerCase() ? `<p>${escape(host)}</p>` : ''}</div></header>
        ${item.description ? `<p class="directory-description">${escape(item.description)}</p>` : needsInfo ? `<p class="directory-description">${item.needsDetails ? '已读取名称，待补充用途。' : '暂未读取到网页内容。'}</p>` : ''}
        ${item.tags.length ? `<div class="directory-tags">${item.tags.map(itemTag=>`<button type="button" class="tag" data-action="directory-tag" data-value="${escape(itemTag)}" aria-pressed="${itemTag===tag}">${escape(itemTag)}</button>`).join('')}</div>` : ''}
        ${needsInfo ? identify('website',item.id) : ''}
        <footer class="directory-actions">${controls(item)}</footer>
      </article>`;
    }).join('')}</div></section>`).join('') :
    `<div class="directory-empty"><h2>${query || category || tag ? '没有匹配的网站' : '还没有收藏的站点'}</h2><p>${query || category || tag ? '可以切换用途、标签或关键词。' : '收藏常用工具、免费资源或开发文档，随时打开。'}</p></div>`;
}

export function renderDirectoryResults(data, kind, filters) {
  const query = filters.query.trim().toLowerCase();
  const grid = filters.view==='grid';
  return kind==='authors' ? authorResults(data,query,grid) : websiteResults(data,query,filters.category,filters.tag,grid);
}

export function renderDirectory(data, kind, filters) {
  const authors = kind==='authors';
  const title = authors ? '关注的作者' : '收藏站点';
  const tags = [...new Set((data.savedLinks ?? []).filter(item=>item.kind==='website').flatMap(item=>item.tags))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  if (data.capabilities?.guest) return `<div class="page-heading"><h1>${title}</h1></div><div class="directory-empty"><h2>登录后使用个人收藏</h2><a class="button button-primary guest-signin" href="/signin-with-chatgpt" target="_top">登录个人空间</a></div>`;
  return `<div class="directory-page"><div class="page-heading"><div><h1>${title}</h1><p>${authors ? '浏览作者在各平台的主页和已收录文章。' : '按用途整理资源库、工具和常用网址。'}</p></div>
    ${action(authors?'new-author':'new-website',icon('plus')+(authors?'关注作者':'收藏网站'),'','primary')}</div>
    <div class="directory-toolbar"><label class="search-box">${icon('search')}<input type="search" id="directory-search" aria-label="${authors?'搜索作者':'搜索网站'}" placeholder="${authors?'搜索作者、平台或文章':'搜索网站、网址或标签'}" value="${escape(filters.query)}"></label>
      ${!authors && tags.length ? `<label class="directory-tag-filter">标签 <select id="directory-tags"><option value="">全部标签</option>${tags.map(tag=>`<option value="${escape(tag)}"${tag===filters.tag?' selected':''}>${escape(tag)}</option>`).join('')}</select></label>` : ''}
      <div class="segmented directory-view-switch" role="group" aria-label="${title}视图">${[['list','详细'],['grid','宫格']].map(([view,label])=>{
        const active=(filters.view || 'list')===view;
        return `<button type="button" data-action="directory-view" data-value="${view}" aria-pressed="${active}" class="${active?'active':''}">${icon(view)}${label}</button>`;
      }).join('')}</div></div>
    ${authors ? '' : `<div class="article-sources directory-filters" role="group" aria-label="网站用途">${['',...categories].map(category=>`<button class="article-source-filter" type="button" data-action="directory-category" data-value="${category}" aria-pressed="${filters.category===category}">${category || '全部网站'}</button>`).join('')}</div>`}
    <div id="directory-results">${renderDirectoryResults(data,kind,filters)}</div></div>`;
}

export function websiteForm(item={}) {
  return `<form id="website-form" class="form-grid"><input type="hidden" name="id" value="${escape(item.id)}">
    <div class="field"><label for="site-url">网址</label><input id="site-url" name="url" type="url" required maxlength="2048" value="${escape(item.url)}"${item.id?' readonly':''} placeholder="https://example.com"></div>
    <div class="field"><label for="site-title">网站名称</label><input id="site-title" name="title" maxlength="180" value="${escape(item.title)}" placeholder="留空自动填写"></div>
    <div class="field"><label for="site-category">用途</label><select id="site-category" name="category"><option value="">自动归类</option>${categories.map(category=>`<option${category===item.category?' selected':''}>${category}</option>`).join('')}</select></div>
    <div class="field"><label for="site-tags">标签</label><input id="site-tags" name="tags" value="${escape(item.tags?.join('、'))}" placeholder="用逗号或顿号分隔"></div>
    <div class="field"><label for="site-description">简介</label><textarea id="site-description" name="description" rows="3" maxlength="400">${escape(item.description)}</textarea></div>
    ${formFooter(item.id?'保存更改':'收藏网站')}</form>`;
}

function formFooter(label) {
  return `<div class="form-error" role="alert"></div><div class="form-actions">${action('close-dialog','取消')}<button class="button button-primary" type="submit">${label}</button></div>`;
}

export function authorForm(item={},source) {
  return `<form id="author-form" class="form-grid"><input type="hidden" name="id" value="${escape(item.id)}"><input type="hidden" name="sourceId" value="${escape(source?.id)}">
    <div class="field"><label for="author-name">作者名称</label><input id="author-name" name="name" maxlength="160" value="${escape(item.name ?? source?.author)}"${source || item.id?' required':''} placeholder="可从主页获取"></div>
    <div class="field"><label for="author-urls">作者主页</label><textarea id="author-urls" name="urls" rows="4" placeholder="每行一个主页链接"${source || item.id?'':' required'}>${escape(item.profiles?.map(profile=>profile.url).join('\n') ?? source?.authorProfile?.url)}</textarea></div>
    ${formFooter(item.id?'保存更改':'关注作者')}</form>`;
}
