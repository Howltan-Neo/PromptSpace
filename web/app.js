import './tooltip.js';
import { beginControlAction, attachFileDrop, showToast as toast, toastFor, rememberToastOrigin, transitionPage, updateReadingProgress } from './workspace-effects.js';
import { mountPromptCount, promptCountMarkup } from './prompt-count.js';
import { mountGallery, openLightbox } from './gallery.js';
import { animatedCoverBadge, assetCoverSource, indexCoverFiles, isAnimatedCover } from './cover-media.js';
import { modelConnectionForm, modelConnectionHistory, updateModelForm } from './model-connection.js';
import { articleResults, articleSourceLabel, renderArticles, renderArticleReading } from './articles.js';
import { nonemptyLines, parseTitleBlocks } from './bulk-content.js';
import { renderDraftBox } from './draft-box.js';
import { cloudConnectionFields } from './capture-cloud-ui.js';
import { assetDisplayTitle, assetDetailSections, assetPrompt } from './asset-detail.js';
import { promptContent, promptOptionAsset, promptTypes, sourcePromptOptions } from './prompt-content.js';
import { authorForm, renderDirectory, renderDirectoryResults, websiteForm } from './saved-links.js';
import { sourceCollections, sourceFolderCategory } from './source-collections.js';
import { articlePromptDraftForm, selectedArticleDrafts } from './article-prompts.js';
import { renderArticleReview, focusArticleEvidence } from './article-review.js';
import { mountAssistantPanel } from './assistant-panel.js';
import { mountAgentLauncher } from './agent-launcher.js';
import { mountSidebarOrder } from './sidebar-order.js';
import { mountStudio, profileIdentity, profilePage, studioPage } from './studio.js';
import { getComposerPreview, renderComposerAssets, renderComposerOrder, renderComposerPage, renderComposerVariables } from './composer.js';
import { readProfileInBrowser } from './profile-browser.js';
import { mountTeaching } from './teaching.js';

const $ = (selector, root = document) => root.querySelector(selector);
const main = $('#main');
const dialog = $('#dialog');
const drawer = $('#drawer');
const drawerContent = $('#drawer-content');
const drawerScroll = $('#drawer-scroll');
const articleBack = $('#article-back');
const pageBack = $('#page-back');
const searchDialog = $('#search-dialog');
const sidebar = $('#sidebar');
const mobileMenuButton = $('.mobile-menu');
const sidebarClose = $('.sidebar-close');
const mobileNavigation = matchMedia('(max-width: 760px)');
const mobileNavBackdrop = $('#mobile-nav-backdrop');
const mainShell = $('.main-shell');

function browserHelperDialog() {
  showDialog(`${dialogHead('需要安装浏览器扩展')}<div class="dialog-body">
    <p>请在电脑上的 Edge 或 Chrome 安装或更新 PromptSpace 浏览器助手。它可读取指定的作者主页，或在你授权后读取网站的名称和简介。</p>
    <ol><li>下载并解压浏览器助手。</li><li>在地址栏打开 <code>edge://extensions</code> 或 <code>chrome://extensions</code>，开启开发者模式。</li><li>点击「加载解压缩的扩展」，选中解压后的文件夹。刷新这里，再点「AI 一键识别」。</li></ol>
    <div class="form-actions"><button class="button button-secondary" type="button" data-action="close-dialog">关闭</button><a class="button button-primary" href="/browser-helper.zip" download="promptspace-browser-helper.zip">下载浏览器助手</a></div></div>`);
}

function localCrawlDialog() {
  showDialog(`${dialogHead('在电脑上配置 Crawl4AI')}<div class="dialog-body">
    <p>下载并解压后，双击 <code>Start-PromptSpace.cmd</code>。确认授权后，程序会在这台 Windows 电脑上准备 Python、Chromium 和 Crawl4AI，并启动本地采集服务。</p>
    <p>本地 PromptSpace 启动时会自动接入此服务。线上工作区使用独立配置。</p>
    <div class="form-actions"><button class="button button-secondary" type="button" data-action="close-dialog">关闭</button><a class="button button-primary" href="/local-crawl4ai.zip" download="promptspace-local-crawl4ai.zip">下载 Windows 配置包</a></div></div>`);
}

function setMobileMenu(open) {
  const wasOpen = mobileMenuButton.getAttribute('aria-expanded') === 'true';
  const expanded = mobileNavigation.matches && open;
  document.body.classList.toggle('menu-open', expanded);
  mobileMenuButton.setAttribute('aria-expanded', String(expanded));
  sidebar.inert = mobileNavigation.matches && !expanded;
  mainShell.inert = expanded;
  mobileNavBackdrop.hidden = !expanded;
  if (expanded && !wasOpen) sidebarClose.focus({preventScroll:true});
  if (!expanded && wasOpen && mobileNavigation.matches) mobileMenuButton.focus({preventScroll:true});
}

mobileNavigation.addEventListener('change', () => setMobileMenu(false));
setMobileMenu(false);
sidebar.addEventListener('click', event => {
  if (event.target.closest('a[href^="#"]') && !event.defaultPrevented &&
      !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setMobileMenu(false);
});
const state = { data: null, page: 'explore', view: 'cards', query: '', type: '', category: '', tag: '', imageOnly: false, sort: 'updated', status: 'active', searchMode: 'hybrid', currentAsset: null, currentProposal: null, searchItems: [], searchIndex: 0, busy: false, selected: new Set(), batchSelecting: false };
const sidebarOrder = mountSidebarOrder({
  list: $('.nav-list',sidebar),
  scrollArea: $('.sidebar-route-scroll',sidebar),
  toggle: $('.sidebar-sort',sidebar),
  async save(order) {
    if (state.data.capabilities?.guest) {
      localStorage.setItem('promptspace-guest-nav-order',JSON.stringify(order));
      return;
    }
    const settings = await api('/api/settings',{method:'PATCH',body:{navigationOrder:order}});
    state.data.settings.navigationOrder = settings.navigationOrder;
  },
  report: toast,
});
const names = { explore: '首页', library: '资产仓库', articles: '文章库', authors:'关注的作者', websites:'收藏站点', capture: '草稿箱', review: '审查中心', composer: '组合工作台', collections: '合集', studio:'AI Studio', profile:'个人中心', models: 'API 连接', settings: '设置' };
const directoryFilters = {authors:{query:''},websites:{query:'',category:'',tag:''}};
for (const [page,filters] of Object.entries(directoryFilters)) {
  try { if (localStorage.getItem(`promptspace-${page}-view`)==='grid') filters.view='grid'; } catch {}
}
let articleDrafts;
document.body.classList.add('assistant-disabled');
const assistant = mountAssistantPanel({root:$('#assistant-panel'),api,getState:()=>state.data,navigate:href=>{
  if(location.hash===href)openRouteTarget();
  else location.hash=href;
},
  onChange:snapshot=>document.dispatchEvent(new CustomEvent('promptspace:assistant-state',{detail:snapshot}))});
const agentLauncher = mountAgentLauncher({
  panelElement: $('#assistant-panel'),
  actions: { openPanel: assistant.open, closePanel: assistant.close, openNotification: assistant.openNotification },
});
function updateAgentLauncher(detail) {
  const enabled=(state.data?.capabilities?.releaseStage ?? 3)>=2;
  document.body.classList.toggle('assistant-disabled',!enabled);
  if(!enabled)return;
  agentLauncher.update({
  panelOpen: detail.open,
  runningTaskCount: detail.running,
  unreadMessageCount: detail.unread,
  pendingApprovalCount: state.data?.proposals.filter(item=>item.status==='pending').length ?? 0,
  failedTaskCount: detail.failed,
  completedTaskCount: detail.completed,
  notifications: detail.notifications,
  });
}
document.addEventListener('promptspace:assistant-state', ({detail})=>updateAgentLauncher(detail));
const studio = mountStudio({root:main,api,getState:()=>state.data,notify:toast,notifyFor:toastFor});
document.addEventListener('promptspace:assistant-open',()=>assistant.open());
let articleQuery = '';
let articleView = 'cards';
let libraryColumns = 3;
try {
  if (localStorage.getItem('promptspace-article-view')==='list') articleView='list';
  const saved=Number(localStorage.getItem('promptspace-library-columns'));
  if ([3,4,5,6].includes(saved)) libraryColumns=saved;
} catch {}
let articlePlatform = '';
let articleListStatus = 'active';
let showRemovedJobs = false;
const collectionViewKey = 'promptspace-collections-view';
let collectionView = 'list';
try {
  if (localStorage.getItem(collectionViewKey) === 'grid') collectionView = 'grid';
} catch {}
const management = Object.fromEntries(['articles','collections','capture'].map(page=>[page,{selecting:false,selected:new Set()}]));
let articleRoute;
let modelEditorId;
const testingConnections = new Set();
const types = { prompt: '文本 Prompt', image: '生图 Prompt', system: 'System Prompt', agent: 'Agent 指令', skill: 'Skill', workflow: '工作流', module: '指令模块', article: '文章' };
const statuses = { queued: '排队中', running: '处理中', waiting: '等待补充', failed: '处理失败', done: '已完成', cancelled: '已取消', pending: '待审查', approved: '已批准', rejected: '已拒绝', active: '使用中', archived: '已归档', trash: '回收站' };
const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"></use></svg>`;
const esc = (value = '') => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const teaching = mountTeaching({api,getWorkspace:()=>state.data,icon,escape:esc,signInLink,
  openAssistant:assistant.open,previewAssistant:assistant.previewForTeaching,report:toast});
function highlight(value, terms = []) {
  const input=String(value||'');const needles=terms.filter(term=>typeof term==='string'&&term.length>0).sort((a,b)=>b.length-a.length);
  let output='',cursor=0;
  while(cursor<input.length){const match=needles.find(term=>input.slice(cursor,cursor+term.length).toLocaleLowerCase()===term.toLocaleLowerCase());if(match){output+=`<mark>${esc(input.slice(cursor,cursor+match.length))}</mark>`;cursor+=match.length;}else{output+=esc(input[cursor]);cursor++;}}
  return output;
}
const date = (value) => value ? new Date(value).toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
const typeIcon = (type) => ({ image: 'spark', article: 'link', agent: 'compose', skill: 'compose', workflow: 'compose' }[type] || 'library');
const option = (value, label, selected) => `<option value="${esc(value)}"${selected === value ? ' selected' : ''}>${esc(label)}</option>`;
const typeOptions = (selected) => Object.entries(types).map(([v, label]) => option(v, label, selected)).join('');
const coverUrl = url => esc(assetCoverSource(url));
const singleColumn = matchMedia('(max-width: 440px)');
const twoColumns = matchMedia('(max-width: 1100px)');
const masonryColumnCount = () => singleColumn.matches ? 1 : twoColumns.matches ? 2 : 3;
function libraryColumnCount() {
  const style=getComputedStyle(main);
  const available=main.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
  return Math.max(1,Math.min(libraryColumns,Math.floor((available+15)/205)));
}
const newestFirst = (a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.id.localeCompare(b.id);

function resizeMasonry() {
  for (const grid of main.querySelectorAll('.asset-grid.masonry, .library-card-layout')) {
    const count=grid.classList.contains('library-card-layout') ? libraryColumnCount() : masonryColumnCount();
    if (Number(grid.dataset.columns) === count) continue;
    if (grid.classList.contains('library-card-layout')) grid.style.setProperty('--library-card-columns',count);
    if (!grid.classList.contains('masonry')) { grid.dataset.columns=count; continue; }
    const cards = [...grid.querySelectorAll('[data-masonry-rank]')].sort((a,b)=>a.dataset.masonryRank-b.dataset.masonryRank);
    const columns = Array.from({length:count}, () => {
      const column = document.createElement('div');
      column.className = 'masonry-column';
      return column;
    });
    const focused = document.activeElement;
    const restoreFocus = grid.contains(focused);
    cards.forEach((card,index)=>columns[index % count].append(card));
    grid.dataset.columns = count;
    grid.replaceChildren(...columns);
    if (restoreFocus) focused.focus({preventScroll:true});
  }
}
singleColumn.addEventListener('change', resizeMasonry);
twoColumns.addEventListener('change', resizeMasonry);
new ResizeObserver(resizeMasonry).observe(main);

const coverObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const image = entry.target;
    coverObserver.unobserve(image);
    if (!image.isConnected || !image.dataset.src) continue;
    image.src = image.dataset.src;
    delete image.dataset.src;
  }
}, {rootMargin:'320px 0px'});

function mountCardCovers(root) {
  for (const image of root.querySelectorAll('.asset-card img[data-src]')) coverObserver.observe(image);
  for (const image of root.querySelectorAll('.cover-pending img')) {
    const card = image.closest('.asset-card');
    const reveal = () => {
      card.classList.remove('cover-pending');
      card.removeAttribute('aria-busy');
    };
    // Keep the first cards together on a quick fetch. Slow or broken images leave a reserved cover.
    const deadline = setTimeout(reveal, 220);
    image.decode().catch(()=>{}).finally(()=>{
      clearTimeout(deadline);
      reveal();
    });
  }
}

function signInLink() {
  const target=new URL('/signin-with-chatgpt',location.origin);
  target.searchParams.set('return_to',location.pathname+location.search+location.hash);
  return target.pathname+target.search;
}

async function api(path, { method = 'GET', body, signal, stream = false } = {}) {
  const response = await fetch(path, { method, signal, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if(stream && response.ok && /^application\/x-ndjson\b/i.test(response.headers.get('content-type') || '')) return response;
  const data = await response.json().catch(() => ({}));
  signal?.throwIfAborted();
  if (!response.ok) throw Object.assign(new Error(typeof data.error === 'string' ? data.error : data.error?.message || `请求失败（${response.status}）`),{data,status:response.status});
  return data;
}
let refreshRequest = 0;
async function saveBrowserProfile(endpoint,profile,updatedAt,{avatarOnly=false,detailsOnly=false}={}) {
  let captured;
  try { captured=await readProfileInBrowser(profile.url); }
  catch (error) {
    if (error.code==='EXTENSION_REQUIRED') { browserHelperDialog(); return; }
    throw error;
  }
  if (!captured.pageUrl && (profile.platform!=='小红书' || captured.profileId!==new URL(profile.canonical).pathname.split('/').at(-1).toLowerCase())) {
    throw new Error('浏览器返回的不是这张卡的作者主页。');
  }
  return api(endpoint+'-browser',{method:'POST',body:{profile:profile.canonical,updatedAt,avatarOnly,detailsOnly,
    name:captured.name,description:captured.description,avatarUrl:captured.avatarUrl,pageUrl:captured.pageUrl}});
}
let appliedRefresh = 0;
let navigationSequence = 0;
let renderedWorkspaceRevision;
let pendingNavigationRefresh;
let assetMutationEpoch = 0;
let viewSave = Promise.resolve();
const pendingAssetIds = new Set();
const favoriteWrites = new Map();
const promptCountChannel = globalThis.BroadcastChannel ? new BroadcastChannel('promptspace-count') : null;
const assetCountTypeLabels = {...types, prompt:'prompt', image:'生图提示词', system:'系统提示词', other:'其他资产'};
function overviewCounts({assets,savedLinks}) {
  const counts = new Map();
  for (const asset of assets ?? []) {
    if (asset.status === 'trash' || asset.type === 'module') continue;
    const type = Object.hasOwn(assetCountTypeLabels, asset.type) ? asset.type : 'other';
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const rows = Object.entries(assetCountTypeLabels)
    .filter(([type]) => counts.has(type))
    .map(([type, label]) => [label, counts.get(type)]);
  const links = savedLinks ?? [];
  rows.push(['关注的作者',links.filter(item => item.kind === 'author').length],
    ['收藏站点',links.filter(item => item.kind === 'website').length]);
  return rows;
}

function syncExplorePromptCount(replay = false) {
  const panel = $('.hero-prompt-count', main);
  const {stats, capabilities} = state.data;
  mountPromptCount(panel, stats?.assetCount, capabilities?.guest ? 'guest' : 'member', panel ? overviewCounts(state.data) : [], {replay});
}

function syncExploreGallery() {
  const host = $('#visual-gallery',main);
  if (host) mountGallery(host,state.data.assets,state.coverFiles);
}

async function refresh({broadcast = true,replayCount = false} = {}) {
  const request = ++refreshRequest;
  const epoch = assetMutationEpoch;
  const data = await api('/api/state');
  if (request < appliedRefresh || epoch !== assetMutationEpoch || pendingAssetIds.size) return;
  appliedRefresh = request;
  const previousRevision = state.data?.revision;
  const initialWorkspace = !state.data;
  state.data = data;
  if (initialWorkspace && (data.capabilities?.releaseStage ?? 3)>=2) assistant.sync();
  $('[data-page="studio"]',sidebar).hidden=(data.capabilities?.releaseStage ?? 3)<2;
  updateAgentLauncher(assistant.snapshot());
  state.coverFiles = indexCoverFiles(data.sources);
  const settings = state.data.settings || {};
  $('.search-trigger kbd').hidden=settings.shortcuts===false;
  const guest = Boolean(state.data.capabilities?.guest);
  if (initialWorkspace) {
    let order = settings.navigationOrder;
    if (guest) {
      try { order = JSON.parse(localStorage.getItem('promptspace-guest-nav-order')); } catch {}
    }
    sidebarOrder.showOrder(order);
  }
  document.body.classList.toggle('dark', settings.theme === 'dark');
  document.body.classList.toggle('compact', settings.density === 'compact');
  document.body.classList.toggle('guest', guest);
  document.querySelectorAll('.guest-label,.guest-signin').forEach(el=>{el.hidden=!guest;});
  const {displayName,name,kind,initial:character,avatarIcon}=profileIdentity(data);
  const workspaceName=$('#workspace-name');
  workspaceName.textContent=name;
  if(displayName)workspaceName.title=displayName;
  else workspaceName.removeAttribute('title');
  $('#workspace-kind').textContent=kind;
  const initial=$('#workspace-initial');
  initial.textContent=character;
  initial.hidden=!initial.textContent;
  const workspaceIcon=$('.workspace-icon svg');
  workspaceIcon.toggleAttribute('hidden',!initial.hidden);
  $('use',workspaceIcon).setAttribute('href','#i-'+avatarIcon);
  if (settings.view && !state.viewTouched) state.view = settings.view;
  $('#capture-count').textContent = (state.data.jobs || []).filter(x => !x.removed && ['failed', 'waiting'].includes(x.state)).length || '';
  $('#review-count').textContent = (state.data.proposals || []).filter(x => x.status === 'pending').length || '';
  syncExplorePromptCount(replayCount);
  syncExploreGallery();
  if (broadcast && previousRevision !== undefined && previousRevision !== data.revision) {
    promptCountChannel?.postMessage('changed');
  }
  return true;
}
promptCountChannel?.addEventListener('message', event => {
  if (event.data === 'changed') refresh({broadcast: false}).catch(() => {});
});
const guestBlockedActions=['new','edit','favorite','duplicate','status','delete','confirm-delete','restore','new-collection','edit-collection','delete-collection','confirm-delete-collection','retry','cancel-job','approve','reject','update-proposal','preview-proposal','save-source','save-composition','reindex','import','confirm-restore','batch-toggle','batch-select-all','batch-favorite','batch-archive','batch-restore','batch-trash','asset-new-batch','article-new','article-new-batch','article-status','article-select-toggle','article-select-all','article-trash','article-restore','article-batch-trash','article-batch-restore','collection-new-batch','capture-new-batch','manage-toggle','manage-select-all','collection-batch-delete','confirm-collection-batch-delete','job-list','job-remove','job-unremove','job-batch-remove','job-batch-unremove'];
function applyGuest(root=document) {
  if(!state.data?.capabilities?.guest)return;
  root.querySelectorAll(guestBlockedActions.map(action=>`[data-action="${action}"]`).join(',')).forEach(el=>{el.hidden=true;});
  root.querySelectorAll('#quick-capture,#capture-form,#settings-form,a[href="/api/backup"],a[href^="/api/export"]').forEach(el=>{el.hidden=true;});
}

guestBlockedActions.push('new-author','edit-author','follow-source-author','discover-author','remove-author',
  'new-website','edit-website','remove-website','confirm-remove-directory','prepare-article-prompts','generate-article-prompts','edit-source-prompt','verify-article');
function showDialog(content) {
  if (!dialog.open) rememberToastOrigin(dialog);
  $('#dialog-content').innerHTML = content;
  applyGuest(dialog);
  const focus = $('input:not([type=hidden]), textarea, select', dialog) ||
    $('[data-action="close-dialog"].button',dialog);
  if (!dialog.open) dialog.showModal();
  if(focus?.isConnected && dialog.open)focus.focus({preventScroll:true});
}
function showDrawer(content) {
  if (!drawer.open) rememberToastOrigin(drawer);
  drawerContent.innerHTML = content;
  applyGuest(drawer);
  if (!drawer.open) {
    drawer.showModal();
    drawerScroll.scrollTop = 0;
  }
}
let drawerLoad = 0;
async function loadDrawer(key, title, path) {
  const ticket = ++drawerLoad;
  if (!drawer.open || drawer.dataset.key !== key) {
    drawer.dataset.key = key;
    showDrawer(`${dialogHead(title,'drawer')}<div class="loading initial-loading" role="status"><span class="loading-indicator" aria-hidden="true"></span>正在加载…</div>`);
    drawerScroll.scrollTop = 0;
  }
  try {
    const data = await api(path);
    return ticket === drawerLoad && drawer.open ? data : null;
  } catch (error) {
    if (ticket === drawerLoad && drawer.open) {
      showDrawer(`${dialogHead(title,'drawer')}<div class="dialog-body"><p class="alert error" role="alert">${esc(error.message)}</p></div>`);
    }
    return null;
  }
}
function dialogHead(title, target = 'dialog') { return `<div class="dialog-head"><h2 id="${target === 'drawer' ? 'drawer-title' : 'dialog-title'}">${esc(title)}</h2><button class="icon-button" type="button" data-action="close-${target}" aria-label="关闭">${icon('close')}</button></div>`; }
function empty(title, detail, action = '', label = '') { return `<div class="empty"><span class="empty-icon">${icon('spark')}</span><h3>${esc(title)}</h3><p>${esc(detail)}</p>${action ? `<button class="button button-secondary" data-action="${esc(action)}">${esc(label)}</button>` : ''}</div>`; }
function heading(title, detail, actions = '') { return `<div class="page-heading"><div><h1>${esc(title)}</h1>${detail ? `<p>${esc(detail)}</p>` : ''}</div>${actions}</div>`; }
function tags(items = []) { return `<div class="pill-row">${items.map(tag => `<span class="tag">${esc(tag)}</span>`).join('')}</div>`; }
function cardAttribution(asset) {
  if (asset.type==='article' || !asset.sourceIds?.length) return '';
  const article=state.data.assets.find(item=>item.type==='article' && item.status==='active' &&
    item.sourceIds?.some(sourceId=>asset.sourceIds.includes(sourceId)));
  if (!article) return '';
  const source=state.data.sources.find(item=>asset.sourceIds.includes(item.id) && article.sourceIds.includes(item.id));
  return `<button class="card-attribution" type="button" data-action="read-article" data-id="${esc(article.id)}" title="${esc(assetDisplayTitle(article))}" aria-label="阅读出处 ${esc(assetDisplayTitle(article))}">出处 · ${esc(articleSourceLabel(source))}</button>`;
}
function assetStatusButton(asset, className='button button-subtle') {
  const restoring=asset.status==='trash';
  const title=restoring?'恢复':'移入回收站';
  return `<button class="${className}" type="button" data-action="status" data-id="${esc(asset.id)}" data-value="${restoring?'active':'trash'}" data-expected-status="${esc(asset.status)}" aria-label="${title} ${esc(assetDisplayTitle(asset))}">${title}</button>`;
}
const favoriteLabel = favorite => favorite ? '取消收藏' : '收藏';
function favoriteButton(asset, detail = false) {
  const label = favoriteLabel(asset.favorite);
  const pending = pendingAssetIds.has(asset.id) && !favoriteWrites.has(asset.id);
  return `<button class="${detail ? 'button button-secondary' : 'icon-button'}${asset.favorite ? ' favorite' : ''}" type="button" data-action="favorite" data-id="${esc(asset.id)}" aria-label="${label} ${esc(assetDisplayTitle(asset))}"${pending ? ' aria-disabled="true"' : ''}>${icon('star')}${detail ? `<span>${label}</span>` : ''}</button>`;
}
const promptPosterStyles = ['receipt', 'notebook', 'tape', 'grid-paper', 'color-block', 'editorial'];

function renderPromptPoster(asset) {
  const summary = String(asset.summary ?? '').trim();
  if (!summary || !['prompt', 'image', 'system'].includes(asset.type)) return '';
  let hash = 0;
  for (const character of asset.id) hash = (Math.imul(hash, 31) + character.codePointAt(0)) >>> 0;
  const style = promptPosterStyles[hash % promptPosterStyles.length];
  return `<div class="prompt-poster" data-design="${style}"><div class="prompt-poster-paper"><p>${esc(summary)}</p></div></div>`;
}

function card(asset, view, rank, {priority, deferCovers, pairCovers}) {
  const cover = coverUrl(asset.cover);
  const poster = !cover && !asset.illustration && view !== 'list' ? renderPromptPoster(asset) : '';
  const eager = rank < priority;
  const pendingCover = Boolean(cover && pairCovers && eager);
  const preview = cover && view !== 'list'
    ? `<span class="asset-cover-frame"><img class="asset-cover" alt="${esc(assetDisplayTitle(asset))}" decoding="async" ${eager ? 'fetchpriority="high"' : deferCovers ? '' : 'loading="lazy"'} ${deferCovers && !eager ? 'data-src' : 'src'}="${cover}">${isAnimatedCover(asset.cover, state.coverFiles) ? animatedCoverBadge : ''}</span>`
    : poster;
  const description = poster ? '' : `<p class="summary">${esc(asset.summary || (asset.body || '').slice(0,320) || '暂无内容')}</p>`;
  const selecting=state.page==='library'&&state.batchSelecting;
  const trashAction = !state.data.capabilities?.guest && !selecting && asset.status !== 'trash'
    ? `<button class="asset-trash" type="button" data-action="status" data-id="${esc(asset.id)}" data-value="trash" data-expected-status="${esc(asset.status)}" aria-label="将 ${esc(assetDisplayTitle(asset))} 移入回收站" title="移入回收站">${icon('close')}</button>` : '';
  return `<article class="asset-card ${esc(asset.type)} ${preview ? 'visual' : 'textual'}${pendingCover ? ' cover-pending' : ''}"${pendingCover ? ' aria-busy="true"' : ''}${view === 'masonry' ? ` data-masonry-rank="${rank}"` : ''}>
    ${selecting?`<input class="asset-select" type="checkbox" value="${esc(asset.id)}" aria-label="选择 ${esc(assetDisplayTitle(asset))}" ${state.selected.has(asset.id)?'checked':''}>`:''}
    <button class="card-open" data-action="open-asset" data-id="${esc(asset.id)}" aria-label="查看 ${esc(assetDisplayTitle(asset))}"></button>
    ${trashAction}${preview}
    <div class="card-inner">
      <div class="asset-top"><span class="asset-type"><span class="type-icon">${icon(typeIcon(asset.type))}</span>${esc(types[asset.type] || asset.type)}</span><div class="asset-actions">${favoriteButton(asset)}<button class="icon-button" data-action="copy" data-id="${esc(asset.id)}" aria-label="复制 ${esc(assetDisplayTitle(asset))}">${icon('copy')}</button></div></div>
      <h3>${esc(assetDisplayTitle(asset))}</h3>${description}
      <div class="asset-meta">${(asset.tags || []).slice(0, 2).map(t => `<span class="tag">${esc(t)}</span>`).join('')}${asset.demo ? '<span class="demo">示例</span>' : ''}${cardAttribution(asset)}${asset.status==='trash'&&!state.data.capabilities?.guest&&!state.batchSelecting?assetStatusButton(asset,'button button-subtle asset-restore'):''}</div>
    </div>
  </article>`;
}
function listView(assets, view = state.view, {pairCovers = false} = {}) {
  if (!assets.length) return empty('这里还没有资产', '新建一条 Prompt，或从草稿箱保存灵感。', 'new', '新建资产');
  const showActions=state.page==='library' && !state.data.capabilities?.guest && !state.batchSelecting;
  if (view === 'table') return `<div class="table-wrap"><table class="data-table"><thead><tr>${state.batchSelecting?'<th>选择</th>':''}<th>名称</th><th>类型</th><th>标签</th><th>版本</th><th>更新日期</th>${showActions?'<th>操作</th>':''}</tr></thead><tbody>${assets.map(a => `<tr>${state.batchSelecting?`<td><input class="asset-select-table" type="checkbox" value="${esc(a.id)}" aria-label="选择 ${esc(assetDisplayTitle(a))}" ${state.selected.has(a.id)?'checked':''}></td>`:''}<td><button data-action="open-asset" data-id="${esc(a.id)}">${esc(assetDisplayTitle(a))} ${a.demo ? '<span class="demo">示例</span>' : ''}</button></td><td>${esc(types[a.type] || a.type)}</td><td>${esc((a.tags || []).join('、') || '—')}</td><td>v${esc(a.version || 1)}</td><td>${date(a.updatedAt)}</td>${showActions?`<td>${assetStatusButton(a)}</td>`:''}</tr>`).join('')}</tbody></table></div>`;
  const libraryLayout=state.page==='library' && ['cards','masonry'].includes(view);
  const columns = libraryLayout ? libraryColumnCount() : masonryColumnCount();
  const layout=libraryLayout ? ` data-columns="${columns}" style="--library-card-columns:${columns}"` : '';
  const deferCovers = state.page === 'library';
  const options = {deferCovers, pairCovers, priority:deferCovers || pairCovers ? columns : 0};
  const cards = assets.map((asset,index)=>card(asset,view,index,options));
  if (view !== 'masonry') return `<div class="asset-grid${view === 'list' ? ' list' : ''}${libraryLayout ? ' library-card-layout' : ''}"${layout}>${cards.join('')}</div>`;
  const groups = Array.from({length:columns},()=>[]);
  cards.forEach((markup,index)=>groups[index % columns].push(markup));
  return `<div class="asset-grid masonry${libraryLayout?' library-card-layout':''}"${layout || ` data-columns="${columns}"`}>${groups.map(group=>`<div class="masonry-column">${group.join('')}</div>`).join('')}</div>`;
}
function explore() {
  const assets = (state.data.assets || []).filter(asset => asset.status === 'active');
  const recent = assets.sort(newestFirst).slice(0,6);
  const pending = (state.data.proposals || []).filter(proposal => proposal.status === 'pending');
  const collections = (state.data.collections || []).slice(0,3);
  const guest = state.data.capabilities?.guest;
  const assetCount = state.data.stats?.assetCount;
  const capture = guest
    ? `<a class="button button-secondary hero-browse" href="#library">浏览资产仓库 ${icon('arrow')}</a>`
    : `<form id="quick-capture" class="capture-inline" data-teach-target="link-intake">${icon('link')}
        <input name="url" type="url" aria-label="输入要收集的链接" placeholder="粘贴网页或 GitHub 链接" required>
        <button class="button button-primary" type="submit">收集链接</button>
      </form>`;
  return `<section class="hero">
    <div class="hero-copy">
      <h1>收集灵感。<br><em>编排你的 <span class="hero-ai">AI</span>。</em></h1>
      <p>保存、查找和组合 Prompt、工作流与创作资料。</p>
      ${capture}
    </div>
    ${promptCountMarkup(assetCount, refreshingAssetCount)}
  </section>
  <div class="explore-layout">
    <div>
      <section class="section">
        <div class="section-head"><h2>最近收录</h2><a href="#library" class="text-link">浏览仓库 ${icon('arrow')}</a></div>
        ${listView(recent, 'masonry', {pairCovers:true})}
      </section>
      <section id="visual-gallery" class="section" aria-label="视觉灵感" hidden></section>
      <section class="section">
        <div class="section-head"><h2>精选收藏</h2><a href="#library?favorite=1" class="text-link">浏览收藏 ${icon('arrow')}</a></div>
        <div id="explore-favorites">${exploreFavorites()}</div>
      </section>
    </div>
    <aside class="feature-side">
      <div class="side-block">
        <h3>工作台</h3>
        <a class="side-link" href="#capture"><span class="side-icon">${icon('inbox')}</span><span><strong>草稿箱</strong><small>查看链接和原始资料</small></span>${icon('chevron')}</a>
        <a class="side-link" href="#review"><span class="side-icon">${icon('review')}</span><span><strong>审查中心</strong><small>${pending.length ? `${pending.length} 条提案待处理` : '暂无待审查提案'}</small></span>${icon('chevron')}</a>
      </div>
      <div class="side-block">
        <h3>合集</h3>
        ${collections.length ? collections.map(collection => `<a class="side-link" href="#collections"><span class="side-icon">${icon('folder')}</span><span><strong>${esc(collection.name)}</strong><small>${esc(collection.description || '专题合集')}</small></span>${icon('chevron')}</a>`).join('') : '<a class="text-link" href="#collections">管理合集</a>'}
      </div>
    </aside>
  </div>`;
}
function featuredFavorites() {
  return state.data.assets.filter(asset => asset.status === 'active' && asset.favorite).slice(0,3);
}
function exploreFavorites(favorites = featuredFavorites()) {
  return favorites.length ? listView(favorites, 'cards') : empty('还没有收藏', '点按资产上的星标，常用内容会出现在这里。');
}
function favoritesOnly() {
  return new URLSearchParams(location.hash.split('?')[1] || '').has('favorite');
}
function visibleLibraryAssets() {
  const currentAssets = state.data.assets || [];
  const byId = state.libraryResults && new Map(currentAssets.map(asset => [asset.id, asset]));
  let assets = byId ? state.libraryResults.map(hit => byId.get(hit.id)).filter(Boolean) : currentAssets;
  assets = assets.filter(a => a.status === state.status);
  if (favoritesOnly()) assets = assets.filter(a => a.favorite);
  if (state.type) assets = assets.filter(a => a.type === state.type);
  assets=assets.filter(a=>(!state.category||a.category===state.category)&&(!state.tag||(a.tags||[]).includes(state.tag))&&(!state.imageOnly||Boolean(coverUrl(a.cover))));
  const compare = {
    name:(a,b)=>assetDisplayTitle(a).localeCompare(assetDisplayTitle(b),'zh-CN'),
    favorite:(a,b)=>Number(Boolean(b.favorite))-Number(Boolean(a.favorite)),
    used:(a,b)=>String(b.usedAt||'').localeCompare(String(a.usedAt||'')),
  }[state.sort];
  assets.sort(compare ? (a,b)=>compare(a,b)||newestFirst(a,b) : newestFirst);
  const visibleIds=new Set(assets.map(asset=>asset.id));
  for (const id of state.selected) if(!visibleIds.has(id))state.selected.delete(id);
  return assets;
}
function libraryResults(assets) {
  return `<p class="results-note">${assets.length} 项资产${state.query ? ` · 搜索“${esc(state.query)}”` : ''}</p>${assets.length||!(state.query||state.type||state.category||state.tag||state.imageOnly)?listView(assets):empty('没有符合条件的资产','调整关键词、分类、标签或封面筛选后再试。')}`;
}
function library() {
  const assets = visibleLibraryAssets();
  const categories=[...new Set(state.data.assets.map(a=>a.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  const allTags=state.data.tags||[];
  const libraryActions=state.data.capabilities?.guest?'':`<div class="toolbar-right"><button class="button button-secondary" data-action="asset-new-batch">批量添加</button><button class="button button-primary" data-action="new" data-teach-target="new-asset">${icon('plus')}新增资产</button></div>`;
  const actions=state.status==='trash' ? '<button class="button button-primary" data-batch-command data-action="batch-restore">恢复到仓库</button>' :
    `<button class="button button-secondary" data-batch-command data-action="batch-favorite">收藏</button>${state.status==='archived'?'<button class="button button-secondary" data-batch-command data-action="batch-restore">恢复到仓库</button>':'<button class="button button-secondary" data-batch-command data-action="batch-archive">归档</button>'}<button class="button button-subtle" data-batch-command data-action="batch-trash">移入回收站</button>`;
  return `${heading('资产仓库', '按类型、分类和标签浏览你的资产。',libraryActions)}<div class="library-tools"><div class="toolbar library-toolbar" role="group" aria-label="资产搜索与筛选"><label class="search-box">${icon('search')}<input id="library-search" type="search" placeholder="搜索标题、内容或标签" value="${esc(state.query)}" aria-label="搜索资产"></label><div class="library-toolbar-scroll" role="group" aria-label="筛选、排序与布局，可横向滚动"><div class="toolbar-left"><select id="type-filter" aria-label="筛选类型">${option('', '全部类型', state.type)}${typeOptions(state.type)}</select><select id="category-filter" aria-label="筛选分类">${option('','全部分类',state.category)}${categories.map(c=>option(c,c,state.category)).join('')}</select><select id="tag-filter" aria-label="筛选标签" data-teach-target="asset-filters">${option('','全部标签',state.tag)}${allTags.map(t=>option(t,t,state.tag)).join('')}</select><select id="image-filter" aria-label="筛选有封面的资产"><option value="all"${state.imageOnly?'':' selected'}>全部封面</option><option value="image"${state.imageOnly?' selected':''}>有封面</option></select><select id="status-filter" aria-label="筛选状态">${option('active','使用中',state.status)}${option('archived','已归档',state.status)}${option('trash','回收站',state.status)}</select><select id="sort-filter" aria-label="排序方式">${option('updated','最近更新',state.sort)}${option('favorite','收藏优先',state.sort)}${option('used','最近使用',state.sort)}${option('name','名称',state.sort)}</select><select id="density-filter" aria-label="显示密度">${option('comfortable','舒适密度',state.data.settings?.density||'comfortable')}${option('compact','紧凑密度',state.data.settings?.density||'comfortable')}</select></div><div class="toolbar-right"><select id="library-columns" aria-label="每行卡片数量"${['cards','masonry'].includes(state.view)?'':' hidden'}>${[3,4,5,6].map(count=>option(String(count),'每行 '+count+' 张',String(libraryColumns))).join('')}</select><button class="button button-secondary" data-action="batch-toggle">${state.batchSelecting?'完成选择':'批量选择'}</button><div class="segmented" aria-label="资产视图">${[['masonry','columns','瀑布流'],['cards','grid','卡片'],['list','list','列表'],['table','table','表格']].map(([v,i,l])=>`<button class="${state.view===v?'active':''}" data-action="view" data-value="${v}" aria-label="${l}" aria-pressed="${state.view===v}">${icon(i)}</button>`).join('')}</div></div></div></div>${state.batchSelecting?`<div class="batch-bar"><span role="status">已选择 <strong id="selected-count">${state.selected.size}</strong> 项</span><button class="button button-secondary" data-action="batch-select-all">全选当前结果</button>${actions}</div>`:''}</div><div id="library-results">${libraryResults(assets)}</div>`;
}
function managedCheckbox(page,id,title) {
  const selection=management[page];
  return selection.selecting
    ? `<input class="managed-checkbox" data-selection="${page}" type="checkbox" value="${esc(id)}" aria-label="选择 ${esc(title)}"${selection.selected.has(id)?' checked':''}>` : '';
}

function manageList(page, count, action, label) {
  const {selecting,selected}=management[page];
  return `<button type="button" class="button button-secondary" data-action="manage-toggle" data-value="${page}" aria-pressed="${selecting}"${selecting||count?'':' disabled'}>${selecting?'完成选择':'批量选择'}</button>
    ${selecting?`<div class="batch-bar" data-batch-scope="${page}"><span role="status">已选 <strong data-selection-count>${selected.size}</strong> 项</span><button type="button" class="button button-secondary" data-action="manage-select-all" data-value="${page}">全选当前列表</button><button type="button" class="button button-subtle" data-action="${action}" data-batch-command${selected.size?'':' disabled'}>${label}</button></div>`:''}`;
}

function capture() {
  return renderDraftBox({...state.data,guest:state.data.capabilities?.guest,chat:state.data.capabilities?.chat,
    showRemovedJobs,...management.capture});
}
function review() {
  const items = state.data.proposals || [];
  const sources = [...new Set(items.map(item=>item.sourceId).filter(Boolean))];
  const params=new URLSearchParams(location.hash.split('?')[1]);
  const source=params.get('source') || '';
  const matches=items.filter(item=>!source || item.sourceId===source);
  const pending=matches.filter(item=>item.status==='pending');
  const history=matches.filter(item=>item.status!=='pending');
  const guest=state.data.capabilities?.guest;
  const rows=(arr,selecting)=>arr.map(p=>{
    const sourceName=state.data.sources.find(item=>item.id===p.sourceId)?.title;
    const job=state.data.jobs.find(item=>item.id===p.jobId);
    const notes=[sourceName,job ? '来自处理任务' : '',p.section?.origin,p.reason,date(p.createdAt)].filter(Boolean);
    return `<div class="item-row review-row">${selecting?`<label class="review-select"><input class="review-checkbox" form="review-batch-form" name="id" type="checkbox" value="${esc(p.id)}" aria-label="选择 ${esc(p.draft?.title||'提案')}"></label>`:''}<div><h3>${esc(p.draft?.title || '未命名提案')}</h3><p>${esc(notes.join(' · '))}</p></div>
      <span class="status ${esc(p.status)}">${esc(statuses[p.status] || p.status)}</span><button class="button button-secondary" data-action="proposal" data-id="${esc(p.id)}">查看提案</button></div>`;
  }).join('');
  const filters=sources.length>1 ? `<label class="review-source-filter">文章来源 <select id="review-source-filter">${option('','全部来源',source)}${sources.map(id=>option(id,state.data.sources.find(item=>item.id===id)?.title||'原始资料',source)).join('')}</select></label>` : '';
  const batch=pending.length&&!guest ? `<form id="review-batch-form" class="toolbar-left review-batch">
    <button class="button button-secondary" data-action="select-all-review" type="button">全选当前结果</button>
    <button class="button button-primary" type="submit" name="action" value="approve" disabled hidden>批准所选</button>
    <button class="button button-secondary" type="submit" name="action" value="reject" disabled hidden>拒绝所选</button><span class="muted small" role="status" id="review-selection-count"></span><div class="form-error" role="alert"></div></form>` : '';
  return `${heading('审查中心','核对来源和改动，再批准入库。')}${filters}<section class="panel"><div class="panel-head" data-teach-target="review-queue"><div><h2>待审查</h2></div><span class="status">${pending.length} 条</span></div>${batch}${pending.length ? rows(pending,!guest) : empty('没有待审查的提案','整理文章或提交修改后，提案会出现在这里。')}</section>
    ${history.length ? `<section class="panel"><div class="panel-head"><h2>审查记录</h2></div>${rows(history,false)}</section>` : ''}`;
}
function updateReviewSelection() {
  const count=main.querySelectorAll('.review-checkbox:checked').length;
  const status=$('#review-selection-count',main);
  if(status)status.textContent=count ? '已选 '+count+' 条' : '';
  for (const button of main.querySelectorAll('#review-batch-form button[type=submit]')) {
    button.disabled=!count;
    button.hidden=!count;
  }
}
function collections() {
  const all = state.data.collections || [];
  const ids = new Set(all.map(item=>item.id));
  const items = all.filter(item=>!ids.has(item.parentId));
  const guest = state.data.capabilities?.guest;
  const canEdit = !guest && !management.collections.selecting;
  const childCounts = new Map();
  for (const item of all) if (item.parentId) childCounts.set(item.parentId,(childCounts.get(item.parentId) || 0)+1);
  const counts = new Map();
  for (const asset of state.data.assets || []) {
    if (asset.status === 'trash') continue;
    for (const id of asset.collectionIds || []) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const actions = guest ? '' : `<div class="toolbar-right"><button class="button button-secondary" data-action="collection-new-batch">批量添加</button><button class="button button-primary" data-action="new-collection">${icon('plus')}新建合集</button></div>`;
  const viewSwitch = [['list', '列表'], ['grid', '宫格']].map(([view, label]) => `
    <button type="button" class="${collectionView === view ? 'active' : ''}" data-action="collection-view" data-value="${view}" aria-pressed="${collectionView === view}">${icon(view)}${label}</button>`).join('');
  const entries = items.map(item => {
    const id = esc(item.id);
    const title = esc(item.name);
    const children = childCounts.get(item.id);
    return `<article class="collection-entry">
      <button class="collection-open" type="button" data-action="collection" data-id="${id}" aria-label="查看合集 ${title}"></button>
      ${guest ? '' : managedCheckbox('collections', item.id, item.name)}
      <div class="collection-entry-main">
        <span class="collection-entry-icon" aria-hidden="true">${icon('folder')}</span>
        <div class="collection-entry-copy">
          <h2>${title}</h2>
          ${item.description ? `<p class="collection-description">${esc(item.description)}</p>` : ''}
          <p class="collection-meta"><span>${counts.get(item.id) ?? 0} 项资产</span>${children ? `<span>${children} 个子合集</span>` : ''}</p>
        </div>
      </div>
      <div class="collection-entry-actions">
        ${canEdit ? `<button class="button button-secondary" type="button" data-action="edit-collection" data-id="${id}" aria-label="编辑 ${title}">编辑</button><button class="button button-subtle" type="button" data-action="delete-collection" data-id="${id}" aria-label="删除 ${title}">删除</button>` : ''}
        ${icon('chevron')}
      </div>
    </article>`;
  }).join('');
  const {roots} = sourceCollections(state.data);
  return `${heading('合集', '按主题或文章来源查找资产。', actions)}
    ${roots.size ? `<section class="source-folders" aria-label="按出处"><h2>按出处</h2>
      <div class="collection-entries ${collectionView==='grid'?'is-grid':''}">${[...roots].map(([name,items])=>
        folderRow('source-folder-root',name,name,items.length+' 篇文章')).join('')}</div></section>` : ''}
    <section class="collection-directory" aria-label="全部合集">
      <div class="collection-toolbar">
        <div class="segmented collection-view-switch" role="group" aria-label="合集视图">${viewSwitch}</div>
        ${guest || !items.length ? '' : manageList('collections', items.length, 'collection-batch-delete', '删除所选')}
      </div>
      ${items.length ? `<div class="collection-entries ${collectionView === 'grid' ? 'is-grid' : ''}">${entries}</div>` : empty('创建第一个合集', '为一个项目、主题或长期关注的问题建立空间。', 'new-collection', '新建合集')}
    </section>`;
}

function openCollection(id) {
  const collection=state.data.collections.find(item=>item.id===id);
  if(!collection){toast('没有找到该合集。');return;}
  const assets=state.data.assets.filter(asset=>asset.status!=='trash'&&asset.collectionIds?.includes(id));
  const children=state.data.collections.filter(item=>item.parentId===id);
  const parent=state.data.collections.find(item=>item.id===collection.parentId);
  ++drawerLoad;
  drawer.dataset.key='collection:'+id;
  assistant.setContext({type:'collection',id,label:collection.name});
  showDrawer(`${dialogHead('合集','drawer')}<div class="dialog-body">
    ${parent?`<button class="text-link source-folder-back" type="button" data-action="collection" data-id="${esc(parent.id)}">← ${esc(parent.name)}</button>`:''}
    <h2 class="drawer-title">${esc(collection.name)}</h2>${collection.description?`<p class="muted small">${esc(collection.description)}</p>`:''}
    ${children.length?`<div class="collection-entries mt-16">${children.map(item=>folderRow('collection',item.id,item.name,'子合集')).join('')}</div>`:''}
    ${assets.length || !children.length ? '<div class="divider"></div>'+listView(assets,'cards') : ''}</div>`);
  drawerScroll.scrollTop=0;
}

function folderRow(action,id,name,detail) {
  return `<article class="collection-entry"><button type="button" class="collection-open" data-action="${action}" data-id="${esc(id)}" aria-label="打开 ${esc(name)}"></button>
    <div class="collection-entry-main"><span class="collection-entry-icon">${icon('folder')}</span>
    <div class="collection-entry-copy"><h2>${esc(name)}</h2><p class="collection-meta">${esc(detail)}</p></div></div>
    <div class="collection-entry-actions">${action==='collection'&&!state.data.capabilities?.guest ? `<button class="button button-secondary" type="button" data-action="edit-collection" data-id="${esc(id)}" aria-label="编辑 ${esc(name)}">编辑</button><button class="button button-subtle" type="button" data-action="delete-collection" data-id="${esc(id)}" aria-label="删除 ${esc(name)}">删除</button>` : ''}${icon('chevron')}</div></article>`;
}

function openSourceFolder(action,id) {
  const {roots,folders} = sourceCollections(state.data);
  const root = roots.get(id);
  const folder = folders.get(id);
  if (!root && !folder) return;
  ++drawerLoad;
  drawer.dataset.key = 'source-folder:'+id;
  const back = folder && [...roots].find(([,items])=>items.includes(folder))?.[0];
  const grouped = Map.groupBy(folder?.assets ?? [],item=>sourceFolderCategory(item.asset));
  const body = root ? root.map(item=>folderRow('source-folder-article',item.source.id,item.name,item.assets.length+' 张资料卡')).join('') :
    [...grouped].map(([name,items])=>`<section class="source-folder-group"><h3>${esc(name)}</h3><div class="collection-entries">${items.map(({asset,option})=>
      `<article class="collection-entry"><button class="collection-open" type="button" data-action="open-asset" data-id="${esc(asset.id)}" data-variant="${esc(option.key)}" data-folder="${esc(id)}" aria-label="查看 ${esc(assetDisplayTitle(asset))}"></button>
      <div class="collection-entry-main"><span class="collection-entry-icon">${icon('library')}</span><div class="collection-entry-copy"><h2>${esc(assetDisplayTitle(asset))}</h2>${asset.summary?`<p class="collection-description">${esc(asset.summary)}</p>`:''}</div></div><div class="collection-entry-actions">${icon('chevron')}</div></article>`).join('')}</div></section>`).join('');
  const source = folder && state.data.assets.find(asset=>asset.type==='article' && asset.status==='active' && asset.sourceIds?.includes(id));
  showDrawer(`${dialogHead('出处合集','drawer')}<div class="dialog-body source-folders">
    ${back ? `<button type="button" class="text-link source-folder-back" data-action="source-folder-root" data-id="${esc(back)}">← ${esc(back)}</button>`:''}
    <h2 class="drawer-title">${esc(folder?.name ?? id)}</h2>
    ${folder ? `<div class="toolbar-left">${source?`<button type="button" class="button button-secondary" data-action="read-article" data-id="${esc(source.id)}">阅读文章</button>`:''}
    <button type="button" class="button button-secondary" data-action="prepare-article-prompts" data-id="${esc(id)}">整理 Prompt</button></div>`:''}
    <div class="collection-entries">${body || '<p class="muted">这篇文章还没有收录 Prompt。</p>'}</div></div>`);
  drawerScroll.scrollTop=0;
  drawer.querySelector('.source-folder-back, [data-action="source-folder-article"]')?.focus({preventScroll:true});
}
function collectionForm(collection={}) {
  const parents=(state.data.collections||[]).filter(item=>item.id!==collection.id);
  showDialog(`${dialogHead(collection.id?'编辑合集':'新建合集')}<div class="dialog-body"><form id="collection-form" class="form-grid"><input type="hidden" name="collectionId" value="${esc(collection.id||'')}"><div class="field"><label for="collection-name">名称</label><input id="collection-name" name="name" required maxlength="100" value="${esc(collection.name||'')}"></div><div class="field"><label for="collection-desc">描述</label><input id="collection-desc" name="description" maxlength="400" value="${esc(collection.description||'')}"></div><div class="field"><label for="collection-parent">上级合集</label><select id="collection-parent" name="parentId">${option('','无上级',collection.parentId||'')}${parents.map(item=>option(item.id,item.name,collection.parentId||'')).join('')}</select></div><div class="form-error" role="alert"></div><div class="form-actions">${collection.id?`<button class="button button-subtle" data-action="delete-collection" data-id="${esc(collection.id)}" type="button">删除合集</button>`:''}<button class="button button-secondary" type="button" data-action="close-dialog">取消</button><button class="button button-primary" type="submit">${collection.id?'保存':'创建合集'}</button></div></form></div>`);
}
function composerContext() {
  return {assets:state.data.assets,compositions:state.data.compositions,guest:state.data.capabilities?.guest,
    selected:composed,values:composeValues,query:composeQuery};
}

function composer() {
  return renderComposerPage(composerContext());
}
function syncConnectionTests() {
  for (const button of main.querySelectorAll('[data-action="test-model-connection"]')) {
    const pending = testingConnections.has(button.dataset.id);
    button.disabled = pending;
    button.textContent = pending ? '测试中…' : '测试';
  }
}

async function discoverConnectionModels(form, useSaved=false) {
  const {type,baseUrl,apiKey,model,embeddingModel}=form.elements;
  if ((!apiKey.value.trim() && !(useSaved && form.elements.profileId.value && !apiKey.required)) || (type.value==='relay' && !baseUrl.value.trim())) return;
  const body={type:type.value,baseUrl:baseUrl.value.trim(),apiKey:apiKey.value.trim(),profileId:form.elements.profileId.value};
  const button=$('[data-action="discover-models"]',form);
  const status=$('[data-model-discovery]',form);
  if (button.disabled) return;
  const unchanged=()=>form.isConnected && type.value===body.type && baseUrl.value.trim()===body.baseUrl && apiKey.value.trim()===body.apiKey;
  button.disabled=true;
  status.textContent='正在读取供应商的模型列表…';
  try {
    const {models}=await api('/api/model-connection/discover',{method:'POST',body});
    if (!unchanged()) return;
    const embeddings=models.filter(name=>/embed|(?:^|[/.-])bge(?:[-./]|$)/i.test(name));
    const textModels=models.filter(name=>!embeddings.includes(name) && !/whisper|transcri|tts|image|dall-e|moderation|realtime|sora|rerank/i.test(name));
    const preferred=['deepseek-flash','deepseek-chat','gpt-6.2-sol','gpt-5-mini','gpt-4.1-mini'];
    const fill=(input,names,choice)=>{
      $('#'+input.getAttribute('list'),form).replaceChildren(...names.map(name=>new Option(name,name)));
      if (!input.value && choice) input.value=choice;
    };
    fill(model,textModels,preferred.find(name=>textModels.includes(name)) || textModels[0]);
    if (body.type!=='deepseek') fill(embeddingModel,embeddings,embeddings.find(name=>name==='text-embedding-3-small') || embeddings[0]);
    status.textContent=textModels.length ? '已获取模型，可手动修改。' : '请填写供应商提供的文本模型。';
  } catch (error) {
    if (unchanged()) status.textContent=`${error.message}。可手动填写。`;
  } finally {
    button.disabled=false;
    if (!unchanged()) status.textContent='';
  }
}

function settings() {
  const prefs=state.data.settings || {};
  const capabilities=state.data.capabilities || {};
  const guest=capabilities.guest;
  const tabs={appearance:'外观',general:'通用',help:'功能教学',assistant:'AI 助手',search:'搜索与推荐',models:'模型与 API',
    security:'安全与权限',data:'数据管理'};
  if((capabilities.releaseStage ?? 3)<2)tabs.assistant='资料处理';
  if((capabilities.releaseStage ?? 3)<3)delete tabs.security;
  const requested=new URLSearchParams(location.hash.split('?')[1]).get('view');
  const shown=Object.hasOwn(tabs,requested)?requested:'appearance';
  const links=Object.entries(tabs).map(([key,label])=>`<a href="#settings?view=${key}"${key===shown?' aria-current="page"':''}>${label}</a>`).join('');
  const save='<div class="form-error" role="alert"></div><div><button class="button button-primary" type="submit">保存设置</button></div>';
  const mark=(key)=>prefs[key]?' checked':'';
  const visit=(href,text)=>`<a class="button button-secondary" href="${href}">${text}</a>`;
  const index=state.data.index || {};
  const pieces={
    appearance:`<div class="item-row"><div><h3>深浅主题</h3><p>在所有页面应用当前主题。</p></div><button class="button button-secondary" data-action="theme">${prefs.theme==='dark'?'切换浅色':'切换深色'}</button></div>
      <form id="settings-form" class="form-grid"><div class="field"><label for="pref-density">卡片密度</label><select name="density" id="pref-density">${option('comfortable','舒适',prefs.density)}${option('compact','紧凑',prefs.density)}</select></div>${save}</form>`,
    general:`<form id="settings-form" class="form-grid"><label><input type="checkbox" name="shortcuts"${mark('shortcuts')}> 启用全局搜索快捷键</label>
      <div class="field"><label for="pref-concurrency">并发任务上限</label><select name="concurrency" id="pref-concurrency">${[1,2,3].map(n=>option(String(n),n+' 个',String(prefs.concurrency ?? 1))).join('')}</select></div>${save}</form>`,
    assistant:`<form id="settings-form" class="form-grid"><label data-teach-target="model-permission"><input type="checkbox" name="allowAI"${mark('allowAI')}> 允许使用我的模型处理资料</label>
      <details><summary>预算与回复长度</summary><div class="form-grid mt-12">
      <div class="field"><label for="pref-monthly-tokens">每月 Token 预算</label><input type="number" name="monthlyTokens" id="pref-monthly-tokens" min="0" max="100000000" value="${prefs.monthlyTokens ?? 0}"><small>填 0 表示不限。请求进行中先预留估算用量，供应商返回用量后结算。</small></div>
      <div class="field"><label for="pref-reply-tokens">每次模型回复上限</label><input type="number" name="replyTokens" id="pref-reply-tokens" min="256" max="16000" value="${prefs.replyTokens ?? 4096}"></div></div></details>${save}</form>`,
    search:`<p>${index.indexed ?? 0} / ${index.total ?? 0} 条使用语义索引。搜索可以同时使用关键词和索引。</p>
       ${capabilities.embedding?'<button class="button button-secondary" type="button" data-action="reindex">更新语义索引</button>':visit('#models','配置语义索引模型')}`,
    models:`<p>${state.data.modelConnection?'当前模型 · '+esc(state.data.modelConnection.model):'尚未选择模型连接。'}</p>${visit('#models','管理 API 连接')}`,
    security:`<p>管理可访问本工作区的外部 AI 工具及权限。</p>${visit('#studio?view=mcp','管理外部 AI 连接')}`,
    data:`<p>${capabilities.hosted?'使用同一个 ChatGPT 账号可在不同设备访问资料。':'当前使用本地数据库。备份可用于迁移到另一工作区。'}</p>
      <div class="toolbar-left"><a class="button button-secondary" href="/api/backup" download>导出 JSON 备份</a><a class="button button-secondary" href="/api/export?format=markdown" download>导出 Markdown</a><button class="button button-secondary" data-action="import">导入文件</button></div>`,
  };
  return `${heading('设置',shown==='help'?'':'管理个人工作区的偏好和数据。')}<div class="settings-layout">
    <nav class="settings-tabs" aria-label="设置分类">${links}</nav><section class="panel settings-pane${shown==='help'?' settings-teaching':''}">
    ${shown==='help' ? teaching.renderCenter() : `<div class="panel-head"><h2>${tabs[shown]}</h2></div>
      ${guest && shown!=='appearance' ? '<p>登录后配置个人工作区。</p>' : pieces[shown]}`}</section></div>`;
}

function models() {
  const prefs = state.data.settings || {};
  const capabilities = state.data.capabilities || {};
  const guest = capabilities.guest;
  const connection = state.data.modelConnection;
  return `${heading('API 连接','配置模型供应商、测试连通性和管理处理权限。')}<div class="api-settings-layout"><section class="panel">
        ${modelConnectionForm(state.data,modelEditorId)}
        ${modelConnectionHistory(state.data)}
        ${guest?'':`<div class="divider"></div>
          <form id="settings-form" class="form-grid">
            ${!connection&&(capabilities.chat||capabilities.embedding)?`<details>
              <summary>服务器预设模型</summary>
              <div class="field"><label for="chat-model">文本模型</label><input id="chat-model" name="chatModel" value="${esc(prefs.chatModel)}"></div>
              <div class="field"><label for="embedding-model">Embedding 模型</label><input id="embedding-model" name="embeddingModel" value="${esc(prefs.embeddingModel)}"></div>
            </details>`:''}
            <label class="small"><input type="checkbox" name="allowAI" ${prefs.allowAI?'checked':''}> 允许模型处理选定资料和搜索请求</label>
            <div><button class="button button-secondary" type="submit">保存处理权限</button></div>
            <div class="form-error" role="alert"></div>
          </form>`}
        <div class="divider"></div>
        <p>文本模型 ${capabilities.chat?'已配置':'尚未配置'} · 语义检索 ${capabilities.embedding?'已配置':'使用关键词检索'}</p>
        ${!guest&&capabilities.embedding?`<p>当前索引 ${state.data.index?.indexed??0} / ${state.data.index?.total??0} 项</p>
          <button class="button button-secondary" data-action="reindex">建立或更新语义索引</button>`:''}
      </section>${guest?'':'<section class="panel" id="capture-cloud-connection-panel" aria-label="Crawl4AI Cloud">正在读取采集连接…</section>'}</div>`;
}

function articleOptions() {
  return {...state.data,guest:state.data.capabilities?.guest,
    arbitraryCapture:state.data.capabilities?.arbitraryCapture,query:articleQuery,platform:articlePlatform,
    status:articleListStatus,view:articleView,...management.articles};
}

function articles() {
  return renderArticles(articleOptions());
}

function updateArticleResults() {
  const {count,markup,ids}=articleResults(articleOptions());
  const visible=new Set(ids);
  for(const id of management.articles.selected)if(!visible.has(id))management.articles.selected.delete(id);
  $('.articles-results',main).innerHTML=markup;
  $('.articles-count',main).textContent=`${count} 篇文章`;
  syncManagedSelection('articles');
}

function findArticle(id) {
  return state.data.assets.find(item=>item.id===id && item.type==='article' && (item.status==='active' || (item.status==='trash' && !state.data.capabilities?.guest)));
}

function readArticle(id, trigger) {
  if (!findArticle(id)) return;
  if (drawer.open) drawer.close();
  const articleOrigin = { hash: location.hash || '#explore', scroll: scrollY, control: trigger.classList[0] };
  const at=trigger.dataset.at;
  history.pushState({ articleOrigin }, '', '#articles?read=' + encodeURIComponent(id)+(at?'&at='+encodeURIComponent(at):''));
  routeChanged();
}

function routeChanged() {
  const sequence = ++navigationSequence;
  pendingNavigationRefresh = undefined;
  cancelSearch('library');
  setMobileMenu(false);
  const fromPageBack = document.activeElement === pageBack;
  const previous = articleRoute;
  const returning = previous?.origin?.hash === (location.hash || '#explore');
  if (!state.transferQuery && !returning && !history.state?.articleOrigin) {
    state.query = '';
    state.libraryResults = null;
  }
  state.transferQuery = false;
  render();
  window.scrollTo(0, returning ? previous.origin.scroll : 0);
  if (articleRoute) {
    (main.querySelector('h1[tabindex]') ?? main).focus({ preventScroll: true });
  } else if (previous) {
    const original = returning && Array.from(main.querySelectorAll('[data-action="read-article"]'))
      .find(control => control.dataset.id === previous.id && control.classList.contains(previous.origin.control));
    (original || main).focus({ preventScroll: true });
  } else if (fromPageBack) {
    main.focus({preventScroll:true});
  }
  openRouteTarget();
  if (state.data && !state.data.capabilities?.guest && !location.hash.includes('?') && !teaching.active) {
    void checkNavigationWorkspace(location.hash, sequence);
  }
}

function openRouteTarget() {
  const params=new URLSearchParams(location.hash.split('?')[1]);
  let action;
  if(state.page==='library' && params.has('asset')){
    const id=params.get('asset');
    const asset=state.data.assets.find(item=>item.id===id);
    if(asset){
      const source=params.get('source');
      const entry=params.has('entry')?Number(params.get('entry')):null;
      const variant=source && sourcePromptOptions(asset).find(item=>item.sourceId===source && (entry===null || item.entry===entry));
      action=assetDetail(id,variant?.key);
    }else toast('没有找到该资料卡。');
  }else if(state.page==='review' && params.has('proposal')){
    action=proposalDetail(params.get('proposal'));
  }else if(state.page==='collections' && params.has('collection')){
    openCollection(params.get('collection'));
  }else if(articleRoute && params.has('at')){
    const at=Number(params.get('at'));
    const selected=findArticle(articleRoute.id);
    if(!selected||!Number.isSafeInteger(at)||at<0||at>=selected.body.length)return;
    const blocks=[...main.querySelectorAll('[data-block-start]')];
    const quote=selected.body.slice(at,at+24).trim();
    const target=blocks.find(item=>Number(item.dataset.blockStart)<=at && Number(item.dataset.blockEnd)>at) ||
      [...main.querySelectorAll('.article-reading-body p')].find(item=>quote && item.textContent.includes(quote));
    if(target){target.classList.add('is-evidence');target.scrollIntoView({block:'center'});}
  }
  action?.catch(error=>toast(error.message));
}

function render() {
  if (!state.data) return;
  const libraryToolbarScroll = $('.library-toolbar-scroll', main)?.scrollLeft;
  coverObserver.disconnect();
  const [page = 'explore', query] = location.hash.slice(1).split('?');
  state.page = names[page] ? page : 'explore';
  const articleId = state.page === 'articles' ? new URLSearchParams(query).get('read') : null;
  const studioView = state.page==='studio' ? new URLSearchParams(query).get('view') || '' : null;
  articleRoute = articleId === null ? null : { id: articleId, origin: history.state?.articleOrigin };
  const article = articleRoute && findArticle(articleId);
  document.body.classList.toggle('article-reader-open', Boolean(articleRoute));
  articleBack.hidden = !articleRoute;
  if (articleRoute) {
    const backHash = articleRoute.origin?.hash ?? '#articles';
    const backPage = backHash.slice(1).split('?')[0];
    articleBack.href = backHash;
    articleBack.querySelector('span').textContent = '返回' + (names[backPage] ?? '文章库');
    main.innerHTML = article
      ? renderArticleReading(article, state.data.sources, {guest:state.data.capabilities?.guest,savedLinks:state.data.savedLinks})
      : state.data.capabilities?.guest
        ? heading('登录后查看文章','使用收录这篇文章时的 ChatGPT 账号登录。',`<a class="button button-primary guest-signin" href="${esc(signInLink())}" target="_top">登录后继续阅读</a>`)
        : heading('文章不可用', '这篇文章可能已移出文章库，或不在当前工作区。');
  } else {
    if (directoryFilters[state.page]) main.innerHTML=renderDirectory(state.data,state.page,directoryFilters[state.page]);
    else if (state.page==='studio') {
      if((state.data.capabilities?.releaseStage ?? 3)<2)main.innerHTML=heading('首页','可以从文章库、资产仓库和合集继续整理资料。');
      else if (state.data.capabilities?.guest) main.innerHTML=heading('AI Studio','登录后管理个人助手、任务和外部连接。');
      else {
        main.innerHTML=studioPage(studioView);
        studio.load(studioView).catch(error=>toast(error.message));
      }
    } else if (state.page==='profile') main.innerHTML=profilePage(state.data);
    else main.innerHTML=({explore,library,articles,capture,review,composer,collections,models,settings}[state.page])();
  }
  if (libraryToolbarScroll && state.page==='library') $('.library-toolbar-scroll', main).scrollLeft=libraryToolbarScroll;
  const showParent=state.page!=='explore';
  if (showParent) {
    pageBack.setAttribute('href',studioView ? '#studio' : '#explore');
    pageBack.title = studioView ? '返回 AI Studio' : '返回首页';
  } else {
    pageBack.removeAttribute('href');
    pageBack.removeAttribute('title');
  }
  $('#workspace-home').hidden=!showParent;
  $('#breadcrumb-separator').toggleAttribute('hidden',!showParent);
  $('#breadcrumb').textContent = names[state.page];
  document.title = `${(article && assetDisplayTitle(article)) || names[state.page]} — PromptSpace`;
  document.querySelectorAll('[data-page]').forEach(a => a.classList.toggle('active', a.dataset.page === state.page));
  if (state.page==='models') {
    syncConnectionTests();
    loadCloudConnectionPanel();
  }
  document.querySelectorAll('.guest-signin').forEach(link=>{link.href=signInLink();});
  if (!articleRoute && (state.page==='library' || management[state.page])) syncManagedSelection(state.page);
  applyGuest(document);
  mountCardCovers(main);
  transitionPage(main,articleRoute ? 'article-reader' : state.page);
  updateReadingProgress();
  syncExplorePromptCount();
  if (state.page === 'explore') syncExploreGallery();
  if (state.page === 'capture') attachFileDrop($('.drop-zone'),$('#capture-files'));
  if (state.page === 'composer') renderComposer();
  if (article) assistant.setContext({type:'article',id:article.id,label:assetDisplayTitle(article)});
  else if (!drawer.open) assistant.setContext(null);
  renderedWorkspaceRevision = state.data.revision;
  teaching.afterRender();
}

function directoryDialog(kind,item,source) {
  const authors=kind==='authors';
  showDialog(`${dialogHead(authors ? (item?'管理作者主页':'关注作者') : (item?'编辑网站':'收藏网站'))}
    <div class="dialog-body">${authors?authorForm(item,source):websiteForm(item)}</div>`);
}

function updateDirectoryResults() {
  const results=$('#directory-results',main);
  if(results) results.innerHTML=renderDirectoryResults(state.data,state.page,directoryFilters[state.page]);
}

function captureMessage(result) {
  const websites = result.savedLinks?.filter(item=>item.kind==='website') ?? [];
  const outcomes = [
    result.jobs?.length ? result.jobs.length+' 篇文章加入收集' : '',
    result.savedLinks?.filter(item=>item.kind==='author').length ? '已关注作者' : '',
    websites.some(item=>!item.needsName) ? '已收藏网站' : '',
    websites.some(item=>item.needsName) ? '已保留链接，暂未读取到网站名称' : '',
  ].filter(Boolean);
  return outcomes.join(' · ') || '资料已保存';
}

function showRedoDrafts(result) {
  const source=state.data.sources.find(item=>item.id===result.sourceId);
  if(!source)throw new Error('当前工作区没有这篇文章。');
  const targets=state.data.assets.filter(asset=>asset.type==='prompt'&&asset.status==='active'&&!asset.demo);
  articleDrafts={...result,id:source.id};
  showDialog(`${dialogHead('重做结果预览')}<div class="dialog-body">${articlePromptDraftForm(source,result,targets,false)}</div>`);
}
async function showArticleDrafts(id,{ai=false,images=true}={}) {
  const source=state.data.sources.find(item=>item.id===id);
  if(!source)return;
  const path='/api/sources/'+encodeURIComponent(id)+'/prompt-drafts';
  const result=await api(path,{method:'POST',body:{ai,images}});
  const old=articleDrafts?.id===id && ai ? $('#article-prompt-form',dialog) : null;
  if (old) {
    const edits=new FormData(old);
    const previous=articleDrafts.drafts;
    const byNumber=new Map(previous.map((item,index)=>[item.number,index]));
    result.drafts=result.drafts.map(item=>{
      const index=byNumber.get(item.number);
      if(index===undefined)return item;
      return {...item,...Object.fromEntries(['title','category','prompt','details','target'].map(field=>[field,edits.get(field+'-'+index)])),
        include:edits.getAll('include').includes(String(index))};
    });
  }
  articleDrafts={...result,id};
  const targets=state.data.assets.filter(asset=>asset.type==='prompt'&&asset.status==='active'&&!asset.demo);
  showDialog(`${dialogHead('整理文章 Prompt')}<div class="dialog-body">${articlePromptDraftForm(source,result,targets,images)}</div>`);
}

function editSourcePrompt() {
  const asset=state.currentAsset;
  const view=state.currentPrompt;
  const fields=[['summary','简介',1400,2],['details','详情',18000,4],['body','Prompt',12000,7]];
  showDialog(`${dialogHead('编辑此来源')}<div class="dialog-body"><form id="source-prompt-form" class="form-grid">
    ${fields.map(([id,label,max,rows])=>`<div class="field"><label for="source-prompt-${id}">${label}</label>
    <textarea id="source-prompt-${id}" name="${id}" rows="${rows}" maxlength="${max}" ${id==='body'?'required':''}>${esc(view[id])}</textarea></div>`).join('')}
    <div class="form-error" role="alert"></div><div class="form-actions"><button type="button" class="button button-secondary" data-action="close-dialog">取消</button>
    <button type="submit" class="button button-primary">保存</button></div><input type="hidden" name="id" value="${esc(asset.id)}"></form></div>`);
}

function assetForm(asset = {}) {
  const isPrompt=promptTypes.includes(asset.type || 'prompt');
  const current=promptContent(asset);
  const selected = asset.collectionIds || [];
  const collectionOptions = (state.data.collections || []).map(collection => `
    <label class="asset-collection-option">
      <input name="collectionIds" type="checkbox" value="${esc(collection.id)}"${selected.includes(collection.id) ? ' checked' : ''}>
      <span>${esc(collection.name)}</span>
    </label>`).join('');
  showDialog(`${dialogHead(asset.id ? '编辑资产' : '新建资产')}
    <form id="asset-form">
      <input type="hidden" name="id" value="${esc(asset.id || '')}">
      <div class="dialog-body form-grid asset-form-fields">
        <div class="field"><label for="asset-title">标题</label><input id="asset-title" name="title" value="${esc(assetDisplayTitle(asset))}" required maxlength="180" autofocus placeholder="给这条资产命名"></div>
        <div class="field"><label for="asset-type">类型</label><select id="asset-type" name="type">${typeOptions(asset.type || 'prompt')}</select></div>
        <div class="field"><label for="asset-category">分类</label><input id="asset-category" name="category" value="${esc(asset.category || '')}" placeholder="例如：写作、设计、研究"></div>
        <div class="field"><label for="asset-summary">摘要</label><input id="asset-summary" name="summary" value="${esc(asset.summary || '')}" placeholder="简要描述用途"></div>
        <div class="field" id="asset-details-field"${isPrompt?'':' hidden'}><label for="asset-details">详情</label><textarea id="asset-details" name="details" rows="4" maxlength="80000" placeholder="用途、背景、说明和参考资料">${isPrompt?esc(current.details):''}</textarea></div>
        <div class="field"><label id="asset-body-label" for="asset-body">${isPrompt?'Prompt':'正文'}</label><textarea id="asset-body" name="body" rows="10" required maxlength="80000" placeholder="${isPrompt?'输入可直接复制使用的提示词':'输入正文'}">${esc(isPrompt?current.prompt:asset.body)}</textarea><small>支持 Markdown 文本和 {{变量名}}。</small></div>
        <div class="field"><label for="asset-tags">标签</label><input id="asset-tags" name="tags" value="${esc((asset.tags || []).join(', '))}" placeholder="用逗号分隔"></div>
        <div class="field"><label for="asset-cover">封面图片路径（可选）</label><input id="asset-cover" name="cover" value="${esc(asset.cover || '')}" placeholder="已上传的图片路径"><small>支持本地媒体或已上传的图片附件。</small></div>
        ${collectionOptions ? `<fieldset class="asset-collections"><legend>加入合集</legend><div class="asset-collection-options">${collectionOptions}</div></fieldset>` : ''}
      </div>
      <div class="asset-form-footer">
        <div class="form-error" role="alert"></div>
        <div class="form-actions">
          <button class="button button-secondary" type="button" data-action="close-dialog">取消</button>
          <button class="button button-primary" type="submit">${asset.id ? '保存更改' : '创建资产'}</button>
        </div>
      </div>
    </form>`);
}
function drawAssetPrompt(asset, key) {
  const options = sourcePromptOptions(asset);
  const selected = options.find(option=>option.key===key) ?? options[0];
  const view = promptOptionAsset(asset,selected);
  state.currentPrompt = view;
  state.currentPromptKey = selected?.key;
  const source = state.data.sources.find(source=>source.id===selected?.sourceId);
  const cover = coverUrl(view.cover);
  const animated = isAnimatedCover(view.cover,state.coverFiles);
  const picture = cover ? `<button class="detail-lightbox" type="button" data-action="asset-lightbox" data-id="${esc(asset.id)}" aria-label="放大查看 ${esc(assetDisplayTitle(asset))}${animated?'（动图）':''}">
    <img class="asset-cover detail-cover" src="${cover}" alt="${esc(assetDisplayTitle(asset))}">${animated ? animatedCoverBadge : ''}</button>
    ${view.illustration?.caption ? `<p class="small muted mt-8">${esc(view.illustration.caption)}</p>` : ''}` : '';
  return `${source ? `<div class="asset-source-meta"><button type="button" class="text-link" data-action="source" data-id="${esc(source.id)}">查看来源</button>
    ${selected.origin ? `<span class="status">${esc(selected.origin)}</span>`:''}</div>` : ''}
    ${selected && selected.key!=='primary' && asset.status!=='trash' && !state.data.capabilities?.guest ? '<button class="button button-secondary mt-8" type="button" data-action="edit-source-prompt">编辑此来源</button>' : ''}
    ${picture}${assetDetailSections(view)}`;
}

async function assetDetail(id, preferredKey, sourceFolder) {
  const asset=(state.data.assets||[]).find(a=>a.id===id);
  if(!asset) throw new Error('资产不存在');
  state.currentAsset=asset;
  assistant.setContext({type:asset.type==='article'?'article':'asset',id,label:assetDisplayTitle(asset)});
  state.currentSourceFolder=sourceFolder;
  const key='asset:'+id;
  if (!drawer.open || drawer.dataset.key!==key) {
    const collectionId=drawer.open && drawer.dataset.key?.startsWith('collection:') ? drawer.dataset.key.slice(11) : '';
    state.assetReturn=sourceFolder ? {id:sourceFolder,action:'source-folder-article',scroll:drawerScroll.scrollTop} :
      collectionId ? {id:collectionId,action:'collection',scroll:drawerScroll.scrollTop} : null;
  }
  const ticket=++drawerLoad;
  drawer.dataset.key=key;
  state.currentVersions=[];
  const options=sourcePromptOptions(asset);
  const content=drawAssetPrompt(asset,preferredKey);
  const showSourceSelect=options.length>1;
  const descriptions=options.map(item=>{
    const source=state.data.sources.find(source=>source.id===item.sourceId);
    const label=source?.title || '原有版本';
    const hasSameSource=options.filter(option=>option.sourceId===item.sourceId).length>1;
    return option(item.key,label+(hasSameSource && item.entry ? ' · 条目 '+item.entry : ''),state.currentPromptKey);
  }).join('');
  showDrawer(`${dialogHead('资产详情','drawer')}<div class="dialog-body">
    <button class="text-link source-folder-back" type="button" data-action="back-from-asset">← 返回上一级</button>
    <div class="drawer-meta"><span class="status">${esc(types[asset.type]||asset.type)}</span><span class="muted small">v${esc(asset.version||1)} · 更新于 ${date(asset.updatedAt)}</span>${asset.demo?'<span class="demo">示例数据</span>':''}</div>
    <h2 class="drawer-title">${esc(assetDisplayTitle(asset))}</h2>
    ${tags(asset.tags)}
    <div class="toolbar-left mt-20"><button class="button button-secondary" data-action="edit" data-id="${esc(id)}">${icon('edit')}编辑资料卡</button>
    ${favoriteButton(asset,true)}<button class="button button-secondary" data-action="duplicate" data-id="${esc(id)}">复制资产</button></div>
    ${showSourceSelect ? `<label class="asset-source-select">Prompt 来源<select id="asset-prompt-source">${descriptions}</select></label>` : ''}
    <div id="asset-prompt-content">${content}</div>
    <div class="divider"></div><h3>版本历史</h3>
    <div id="asset-versions" class="stack" aria-live="polite"><p class="muted small">正在加载版本…</p></div>
    <div class="divider"></div><div class="toolbar-left">
    <button class="button button-secondary" data-action="status" data-id="${esc(id)}" data-value="${asset.status==='active'?'archived':'active'}">${asset.status==='active'?'归档':'恢复到仓库'}</button>
    ${asset.status==='trash'? `<button class="button button-danger" data-action="delete" data-id="${esc(id)}">永久删除</button>` :
      `<button class="button button-subtle" data-action="status" data-id="${esc(id)}" data-value="trash">移入回收站</button>`}</div></div>`);
  drawerScroll.scrollTop=0;
  try {
    const versions=await api(`/api/assets/${encodeURIComponent(id)}/versions`);
    if(ticket!==drawerLoad||!drawer.open)return;
    state.currentVersions=versions;
    $('#asset-versions',drawer).innerHTML=`${versions.length ? versions.map(v=>`<div class="item-row"><div><strong class="small">版本 ${esc(v.n)}</strong><p>${date(v.createdAt)} · ${esc(v.note||'保存版本')}</p></div><button class="button button-secondary" data-action="view-version" data-version="${esc(v.id)}">查看</button>${v.id!==asset.versionId?`<button class="button button-secondary" data-action="restore" data-id="${esc(asset.id)}" data-version="${esc(v.id)}">恢复</button>`:'<span class="status">当前</span>'}</div>`).join(''):'<p class="muted small">暂无版本记录</p>'}${versions.length>1?`<div class="toolbar-left mt-12"><label class="small">原版本 <select id="compare-from">${versions.map((v,i)=>option(v.id,'版本 '+v.n,versions[1]?.id)).join('')}</select></label><label class="small">新版本 <select id="compare-to">${versions.map(v=>option(v.id,'版本 '+v.n,versions[0]?.id)).join('')}</select></label><button class="button button-secondary" data-action="compare-versions" data-id="${esc(asset.id)}">对比版本</button></div>`:''}`;
  } catch(error) {
    if(ticket===drawerLoad&&drawer.open)$('#asset-versions',drawer).textContent=error.message;
  }
}
async function sourceDetail(id) {
  const source=await loadDrawer('source:'+id,'原始资料','/api/sources/'+encodeURIComponent(id));
  if(!source)return;
  const link=/^https?:\/\//i.test(source.url||'') ? esc(source.url) : '';
  const details=[source.platform,source.author,source.publishedAt,source.completeness].filter(Boolean);
  const article=(state.data.assets||[]).find(asset=>asset.type==='article'&&asset.sourceIds?.includes(id) && asset.status !== 'trash');
  const archive=article ? `<button class="button button-secondary" data-action="open-asset" data-id="${esc(article.id)}">查看已收录文章</button>` :
    source.text ? `<button class="button button-primary" data-action="save-source" data-id="${esc(id)}">收录原文</button>` : '';
  const attachments=(source.files||[]).map(file=>`<p><a class="text-link" href="/api/files/${encodeURIComponent(file.id)}" target="_blank" rel="noopener">${esc(file.name)}</a></p>`).join('');
  showDrawer(`${dialogHead('原始资料','drawer')}<div class="dialog-body">
    <h2 class="drawer-title">${esc(source.title||'未命名资料')}</h2>
    <p class="muted small">${esc(details.join(' · '))}</p>
    <div class="toolbar-left mt-16">
      ${link?`<a class="button button-secondary" href="${link}" target="_blank" rel="noopener noreferrer">查看原始链接 ${icon('arrow')}</a>`:''}
      ${archive}
    </div>
    <div class="divider"></div>
    <div class="prose">${esc(source.text||'暂无可用正文，可在重试时补充。')}</div>
    ${attachments?`<div class="divider"></div><h3>附件</h3>${attachments}`:''}
  </div>`);
}
async function proposalDetail(id) {
  const result=await loadDrawer('proposal:'+id,'审查提案',`/api/proposals/${encodeURIComponent(id)}`);
  if(result){state.currentProposal=result;drawProposal(result);}
}
function drawProposal(result) {
  const p=result.proposal;
  assistant.setContext({type:'proposal',id:p.id,label:p.draft?.title||'审查提案'});
  const draft=p.draft||{};
  const diffs=result.diff||[];
  const pending=p.status==='pending';
  const metaFields=[['title','标题'],['type','类型'],['category','分类'],['summary','摘要'],['tags','标签']];
  const choices=result.base && !p.section ? `<div class="metadata-choices">${metaFields.map(([key,label])=>
    `<label class="diff-choice"><input type="checkbox" class="field-check" data-field="${key}" checked> 接受${label} · ${esc(Array.isArray(draft[key])?draft[key].join('、'):draft[key]||'无')}</label>`).join('')}</div>` : '';
  const diffRows=(rows,selecting,labels)=>rows.length ? rows.map(d=>`
    ${selecting?`<label class="diff-choice"><input type="checkbox" class="diff-check" data-id="${esc(d.id)}" checked> 接受此处改动</label>`:''}
    <div class="diff ${state.diffView==='single'?'single':''}"><div class="removed"><strong class="small">− ${labels[0]}</strong><pre>${esc(d.removed.join('\n'))}</pre></div>
    <div class="added"><strong class="small">+ ${labels[1]}</strong><pre>${esc(d.added.join('\n'))}</pre></div></div>`).join('') :
    '<p class="small muted">正文一致。</p>';
  const sourceArticle=result.source && state.data.assets.find(asset=>asset.type==='article' && asset.status==='active' && asset.sourceIds?.includes(result.source.id));
  const sourceButton=sourceArticle && p.section? `<button class="button button-secondary" type="button" data-action="read-article" data-id="${esc(sourceArticle.id)}" data-at="${esc(p.section.offset)}">在文章中定位</button>` :
    result.source?`<button class="button button-secondary" type="button" data-action="source" data-id="${esc(result.source.id)}">查看原始资料</button>`:'';
  const evidence=p.section ? renderArticleReview(result) : '<h3>来源证据</h3>'+((p.evidence||[]).map(item=>'<p class="source-quote mt-10">'+esc(item.quote)+'</p>').join('')||'<p class="muted small">没有附带来源片段。</p>');
  const editor=pending ? `<details class="edit-proposal"><summary>编辑建议内容</summary><div class="form-grid mt-12">
    <div class="field"><label>标题<input class="proposal-input" name="title" value="${esc(draft.title)}"></label></div>
    ${p.section?'':`<div class="field"><label>类型<select class="proposal-input" name="type">${typeOptions(draft.type||'prompt')}</select></label></div>`}
    <div class="field"><label>分类<input class="proposal-input" name="category" value="${esc(draft.category)}"></label></div>
    <div class="field"><label>简介<textarea class="proposal-input short-text" name="summary">${esc(draft.summary)}</textarea></label></div>
    <div class="field"><label>${p.section?'Prompt':'正文'}<textarea class="proposal-input" name="body" rows="8">${esc(draft.body)}</textarea></label></div>
    ${p.section?`<div class="field"><label>详情<textarea class="proposal-input" name="details" rows="4">${esc(draft.details)}</textarea></label></div>`:''}
    <div class="field"><label>标签<input class="proposal-input" name="tags" value="${esc((draft.tags||[]).join('、'))}"></label></div>
    <button class="button button-secondary" data-action="update-proposal">更新预览</button></div></details>` : '';
  const actions=pending?`<div class="toolbar-left mt-12">
    <button class="button button-primary" data-action="approve" ${result.conflict?'disabled':''}>批准并入库</button>
    <button class="button button-secondary" data-action="reject">拒绝提案</button>
    <button class="button button-secondary" data-action="preview-proposal">预览选择结果</button>
    ${sourceButton}</div><div id="proposal-preview" aria-live="polite"></div>` : '';
  showDrawer(`${dialogHead('审查提案','drawer')}<div class="dialog-body">
    <div class="drawer-meta"><span class="status ${esc(p.status)}">${esc(statuses[p.status]||p.status)}</span><span class="muted small">${date(p.createdAt)}</span></div>
    <h2 class="drawer-title">${esc(draft.title||'未命名提案')}</h2><p class="muted small">${esc(p.reason)}</p>
    ${result.conflict?'<div class="alert error mt-16">原文或目标资产已变化。请重新整理后再入库。</div>':''}${actions}
    <div class="divider"></div>${evidence}<div class="divider"></div>
    ${p.section?`<details class="edit-proposal"><summary>原文与 Prompt 的改动对比</summary>${diffRows(result.sourceDiff||[],false,['原文','整理结果'])}</details>`:
      `<div class="toolbar"><h3>建议内容</h3><div class="segmented">
      <button data-action="diff-view" data-value="side" class="${state.diffView!=='single'?'active':''}" aria-label="并排对比">${icon('columns')}</button>
      <button data-action="diff-view" data-value="single" class="${state.diffView==='single'?'active':''}" aria-label="单列对比">${icon('list')}</button></div></div>
      ${diffRows(diffs,pending,['原内容','建议内容'])}${choices}`}
    ${editor}</div>`);
  if(p.section)focusArticleEvidence(drawer,result);
}
function proposalDecisions() { return Object.fromEntries([...document.querySelectorAll('.diff-check')].map(el=>[el.dataset.id,el.checked])); }
function proposalFields() { return Object.fromEntries([...document.querySelectorAll('.field-check')].map(el=>[el.dataset.field,el.checked])); }
function proposedDraft() {
  const inputs=[...document.querySelectorAll('.proposal-input')];
  if(!inputs.length)return state.currentProposal.proposal.draft;
  const value=Object.fromEntries(inputs.map(el=>[el.name,el.value]));
  return {...state.currentProposal.proposal.draft,...value,tags:value.tags.split(/[,，、]/).map(tag=>tag.trim()).filter(Boolean)};
}
let composed = [];
let composeValues = Object.create(null);
let composeQuery = '';

function updateComposerPreview() {
  const preview=$('#compose-preview');
  if(!preview)return;
  const result=getComposerPreview(composerContext());
  const {output,missing,unavailable}=result;
  preview.textContent=output||'添加资产后在这里查看结果。';
  preview.classList.toggle('muted',!output);
  $('#compose-status').textContent=unavailable.length?'组合中有不可用的资产':missing.length?`请填写必填变量：${missing.join('、')}`:output?'组合已就绪':'从上方添加资产';
  $('[data-action="copy-composition"]',main).disabled=!output||unavailable.length>0||missing.length>0;
  $('[data-action="save-composition"]',main).disabled=!composed.length||unavailable.length>0||state.data.capabilities?.guest;
}

function renderComposer() {
  const list=$('#compose-list');
  if(!list)return;
  const context=composerContext();
  $('#compose-assets').innerHTML=renderComposerAssets(context);
  list.innerHTML=renderComposerOrder(context);
  $('#compose-vars').innerHTML=renderComposerVariables(context);
  const count=$('.composer-section-count');
  if(count)count.textContent=`${composed.length} 项`;
  updateComposerPreview();
}
const searches = {global:null, library:null};
function cancelSearch(scope) {
  searches[scope]?.abort();
  searches[scope] = null;
}

function updateLibrarySearchResults() {
  const region=$('#library-results',main);
  if(!region)return;
  const focused=document.activeElement;
  const focusedAsset=region.contains(focused) ? focused.dataset.id : null;
  coverObserver.disconnect();
  region.innerHTML=libraryResults(visibleLibraryAssets());
  applyGuest(region);
  mountCardCovers(region);
  syncManagedSelection('library');
  if(focusedAsset) {
    const replacement=[...region.querySelectorAll('[data-id]')].find(node=>
      node.dataset.id===focusedAsset && node.dataset.action===focused.dataset.action);
    (replacement || $('#library-search',main))?.focus({preventScroll:true});
  }
  updateReadingProgress();
}

function scheduleSearch(input, scope) {
  cancelSearch(scope);
  const report=toastFor(input);
  const isGlobal = scope==='global';
  const query=input.value.trim();
  const results=isGlobal ? $('#global-search-results') : $('#library-results',main);
  if(isGlobal) {
    state.searchItems=[];
    results.innerHTML=query ? '' : '<p class="muted small search-hint">输入标题、关键词或你记得的用途。</p>';
  } else {
    state.query=input.value;
    state.selected.clear();
    syncManagedSelection('library');
    if(!query) {
      state.libraryResults=null;
      updateLibrarySearchResults();
    }
  }
  if(!query)return;

  const controller=new AbortController();
  const {signal}=controller;
  searches[scope]=controller;
  const params=new URLSearchParams({q:query, mode:isGlobal ? state.searchMode : 'hybrid',
    status:isGlobal ? 'active' : state.status});
  const status=document.createElement('p');
  status.className=isGlobal ? 'muted small search-hint search-in-flight' : 'control-action-status';
  status.setAttribute('role','status');
  const box=isGlobal ? null : input.closest('.search-box');
  if(isGlobal)results.append(status);
  else results.before(status);
  const wait=setTimeout(()=>{
    status.textContent='正在搜索…';
    box?.classList.add('search-box-waiting');
  }, 380);
  const clearWait=()=>{
    clearTimeout(wait);
    box?.classList.remove('search-box-waiting');
    status.remove();
  };
  const run=setTimeout(async()=>{
    try {
      const response=await api('/api/search?'+params,{signal});
      if(signal.aborted || (isGlobal ? !searchDialog.open : state.page!=='library'))return;
      if(isGlobal) displaySearchResults(response.results || []);
      else {
        state.libraryResults=response.results || [];
        updateLibrarySearchResults();
      }
    } catch(error) {
      if(signal.aborted)return;
      if(isGlobal && searchDialog.open) results.innerHTML=`<p class="form-error search-hint" role="alert">${esc(error.message)}</p>`;
      if(!isGlobal && state.page==='library') report(error.message);
    } finally {
      clearWait();
      if(searches[scope]===controller)searches[scope]=null;
    }
  },160);
  signal.addEventListener('abort',()=>{
    clearTimeout(run);
    clearWait();
  },{once:true});
}
function openSearch() {
  if (!state.data) return;
  if(searchDialog.open){$('#global-search').focus();return;}
  setMobileMenu(false);
  const recent=(state.recentSearches||[]).map(q=>`<button class="search-result" data-action="recent-search" data-value="${esc(q)}">${icon('search')}<span>${esc(q)}</span></button>`).join('');
  $('#search-content').innerHTML=`<div class="search-input-wrap">${icon('search')}<input id="global-search" type="search" placeholder="搜索你的资产、用途或想法" aria-label="搜索你的资产"><select id="search-mode" aria-label="检索模式">${option('hybrid','自动',state.searchMode)}${option('exact','精确',state.searchMode)}${option('fuzzy','模糊',state.searchMode)}${state.data.capabilities?.embedding&&state.data.index?.indexed?option('semantic','语义',state.searchMode):''}</select><button class="icon-button" data-action="close-search" aria-label="关闭搜索">${icon('close')}</button></div><div id="global-search-results" class="search-results"><p class="muted small search-hint">${recent?'最近搜索':'输入标题、关键词或你记得的用途。'}</p>${recent}</div>`;
  if(!searchDialog.open)searchDialog.showModal();
  $('#global-search').focus();
}
function displaySearchResults(results) {
  state.searchItems=results;state.searchIndex=0;
  const rows=results.slice(0,8).map((result,index)=>{
    const asset=result.asset||{};
    const cover=coverUrl(asset.cover);
    const thumbnail=cover?`<img class="search-thumbnail" src="${cover}" alt="" width="48" height="48" loading="lazy">`:`<span class="type-icon">${icon(typeIcon(asset.type))}</span>`;
    const description=String(asset.illustration?.caption||asset.summary||result.excerpt||'').slice(0,140);
    return `<button class="search-result" data-action="search-result" data-id="${esc(result.id)}" data-index="${index}">${thumbnail}<span class="search-result-copy"><strong>${highlight(assetDisplayTitle(asset)||'未命名资产',result.terms)}</strong><small>${esc(result.reason||types[asset.type]||'资产')}</small>${description?`<small class="search-result-description">${highlight(description,result.terms)}</small>`:''}</span></button>`;
  }).join('');
  $('#global-search-results').innerHTML=results.length?rows+`<button class="search-result search-all" data-action="search-all">在资产仓库查看全部 ${results.length} 条结果 ${icon('arrow')}</button>`:'<p class="muted small search-hint">没有找到匹配内容，换个说法试试。</p>';
}
function readFiles(files) {
  return Promise.all([...files].map(file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error(`无法读取文件 ${file.name}`));reader.onload=()=>resolve({name:file.name,type:file.type||'',data:String(reader.result).split(',')[1]});reader.readAsDataURL(file);})));
}
function formError(form, message) {
  const owner=form?.closest('dialog');
  const target=form?.isConnected && (!owner || owner.open) && $('.form-error',form);
  if(target)target.textContent=message;
  else toast(message);
}
function applyAssets(updates, deleted) {
  assetMutationEpoch++;
  const byId=new Map(state.data.assets.map(asset=>[asset.id,asset]));
  for(const asset of updates)byId.set(asset.id,asset);
  if(deleted)byId.delete(deleted);
  state.data.assets=[...byId.values()];
  state.data.tags=[...new Set(state.data.assets.flatMap(asset=>asset.tags||[]))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  const count=state.data.assets.filter(asset=>asset.status!=='trash').length;
  if((updates.length||deleted)&&!pendingAssetIds.size)promptCountChannel?.postMessage('changed');
  state.data.stats={...state.data.stats,assetCount:count};
}

async function saveAndRender(path, method, body, message, report = toast) {
  const route=location.hash;
  const result=await api(path,{method,body});
  if(path.startsWith('/api/assets')&&result?.versionId)applyAssets([result]);
  else if(path.startsWith('/api/assets')&&result?.deleted)applyAssets([],result.deleted);
  else if(path.startsWith('/api/collections')&&result?.id){
    state.data.collections=[...state.data.collections.filter(item=>item.id!==result.id),result];
  }
  else if(path==='/api/compositions'&&result?.assetIds){
    state.data.compositions=[result,...state.data.compositions];
    if(result.asset)applyAssets([result.asset]);
  }else if(path==='/api/capture'&&Array.isArray(result?.jobs)){
    const byId=new Map(state.data.jobs.map(job=>[job.id,job]));
    for(const job of result.jobs)byId.set(job.id,job);
    state.data.jobs=[...byId.values()];
    const revision=state.data.revision;
    refresh().then(applied=>{
      if(applied&&['capture','articles'].includes(state.page)&&!articleRoute&&canRefreshPage(route,revision))render();
    }).catch(()=>{});
  }else await refresh();
  if(location.hash===route)render();
  if(message)report(message);
  return result;
}

async function optimisticAssets(ids, changes, send) {
  if(ids.some(id=>pendingAssetIds.has(id)))throw new Error('该资产正在保存，请稍后再试。');
  const before=state.data.assets.filter(asset=>ids.includes(asset.id));
  for(const id of ids)pendingAssetIds.add(id);
  applyAssets(before.map(asset=>({...asset,...changes})));
  render();
  try{
    const result=await send();
    applyAssets(result.assets||[result]);
    promptCountChannel?.postMessage('changed');
    return result;
  }catch(error){
    applyAssets(before);
    throw error;
  }finally{
    for(const id of ids)pendingAssetIds.delete(id);
    render();
  }
}

function syncFavoriteButtons(asset) {
  const label = favoriteLabel(asset.favorite);
  const pending = pendingAssetIds.has(asset.id) && !favoriteWrites.has(asset.id);
  const buttons = document.querySelectorAll(`[data-action="favorite"][data-id="${CSS.escape(asset.id)}"]`);
  for (const button of buttons) {
    button.classList.toggle('favorite', Boolean(asset.favorite));
    button.setAttribute('aria-label', `${label} ${assetDisplayTitle(asset)}`);
    if (pending) button.setAttribute('aria-disabled','true');
    else button.removeAttribute('aria-disabled');
    const text = $('span',button);
    if (text) text.textContent = label;
  }
}

function updateFavoriteView(asset) {
  let region;
  let markup;
  if (state.page === 'library' && (favoritesOnly() || state.sort === 'favorite')) {
    region = $('#library-results',main);
    markup = libraryResults(visibleLibraryAssets());
    coverObserver.disconnect();
  } else if (state.page === 'explore') {
    const favorites = featuredFavorites();
    const current = $('#explore-favorites',main);
    const displayed = [...current.querySelectorAll('.card-open')];
    if (displayed.length !== favorites.length || displayed.some((button,index)=>button.dataset.id !== favorites[index].id)) {
      region = current;
      markup = exploreFavorites(favorites);
    }
  }
  if (region) {
    const focused = document.activeElement;
    const restoreFocus = region.contains(focused);
    region.innerHTML = markup;
    applyGuest(region);
    mountCardCovers(region);
    if (state.page === 'library') syncManagedSelection('library');
    if (restoreFocus) {
      const replacement = $(`[data-action="favorite"][data-id="${CSS.escape(asset.id)}"]`,region);
      (replacement || $('.card-open',region) || $('#library-search',main) || main).focus({preventScroll:true});
    }
    updateReadingProgress();
  }
  syncFavoriteButtons(asset);
}

async function changeFavorite(id, toast) {
  const asset = state.data.assets.find(item=>item.id===id);
  const ongoing=favoriteWrites.get(id);
  if (!asset || (pendingAssetIds.has(id) && !ongoing)) return;
  const before = Boolean(asset.favorite);
  const favorite = !before;
  const hash = location.hash;
  const wasSelected = state.selected.has(id);
  const setFavorite = value => {
    const current = state.data.assets.find(item=>item.id===id);
    if (!current) return;
    current.favorite = value;
    if (state.currentAsset?.id === id) state.currentAsset.favorite = value;
    updateFavoriteView(current);
  };

  if(ongoing) {
    ongoing.wanted=favorite;
    setFavorite(favorite);
    return;
  }
  const change={saved:before,wanted:favorite};
  favoriteWrites.set(id,change);
  pendingAssetIds.add(id);
  assetMutationEpoch++;
  try {
    setFavorite(favorite);
    while(change.wanted!==change.saved) {
      const next=change.wanted;
      await api(`/api/assets/${encodeURIComponent(id)}`, {method:'PATCH',body:{favorite:next}});
      change.saved=next;
    }
    const undo=!change.saved && hash.includes('favorite=1') ? {
      actionLabel:'撤销',onAction:()=>state.data.assets.find(item=>item.id===id)?.favorite===false && changeFavorite(id,toast),
    } : undefined;
    toast(change.saved ? '已收藏' : '已取消收藏',undo);
  } catch (error) {
    if (wasSelected && change.saved && hash === location.hash && state.batchSelecting) state.selected.add(id);
    setFavorite(change.saved);
    throw error;
  } finally {
    favoriteWrites.delete(id);
    pendingAssetIds.delete(id);
    assetMutationEpoch++;
    syncFavoriteButtons(state.data.assets.find(item=>item.id===id) || asset);
  }
}
async function copyText(text, toast) { await navigator.clipboard.writeText(text);toast('已复制'); }
let pendingImport = null;
let pendingCollectionDelete = [];

function syncManagedSelection(page) {
  const selected=page==='library'?state.selected:management[page].selected;
  const selectors={
    articles:['#article-selected-count','.article-selection button[data-action^="article-batch-"]'],
    library:['#selected-count','.batch-bar [data-batch-command]'],
  }[page] ?? ['[data-selection-count]','.batch-bar [data-batch-command]'];
  const count=$(selectors[0],main);
  if(count)count.textContent=selected.size;
  for(const button of main.querySelectorAll(selectors[1]))button.disabled=!selected.size;
}

function focusManagedAction(action) {
  render();
  main.querySelector(`[data-action="${action}"]:not(:disabled)`)?.focus({preventScroll:true});
}

function bulkAddDialog(page) {
  const labels={articles:'批量添加文章',library:'批量添加资产',collections:'批量添加合集',capture:'批量收集链接'};
  const isNames=page==='collections';
  const isLinks=page==='capture';
  const format=page==='articles'?'<div class="field"><label for="bulk-format">添加方式</label><select id="bulk-format" name="format"><option value="text">文章正文</option><option value="links">文章链接</option></select></div>':'';
  const options=page==='library'? `<div class="field"><label for="bulk-type">共同类型</label><select name="type" id="bulk-type">${typeOptions(state.type||'prompt')}</select></div><div class="field"><label for="bulk-category">共同分类（可选）</label><input name="category" id="bulk-category" maxlength="60" value="${esc(state.category)}"></div>` :
    isNames?`<div class="field"><label for="bulk-parent">共同上级</label><select id="bulk-parent" name="parentId">${option('','无上级','')}${state.data.collections.map(item=>option(item.id,item.name,'')).join('')}</select></div>`:'';
  const example=isNames?'项目资料\n阅读笔记':isLinks?'https://example.com/article':'# 第一条标题\n第一条正文\n\n# 第二条标题\n第二条正文';
  const help=isNames?'每行一个合集名称，每次最多 50 个。':isLinks?'每行一个链接，每次最多 12 条。':'每条以「# 标题」开始，正文写在下一行。每次最多 40 条。';
  showDialog(`${dialogHead(labels[page])}<div class="dialog-body"><form id="bulk-add-form" class="form-grid" data-page-kind="${page}">
    ${format}${options}<div class="field"><label id="bulk-content-label" for="bulk-content">${isNames?'合集名称':isLinks?'链接列表':'标题与正文'}</label>
    <textarea name="content" id="bulk-content" rows="9" required placeholder="${esc(example)}" aria-describedby="bulk-help"></textarea><small id="bulk-help">${help}</small></div>
    <div class="form-error" role="alert"></div><div class="form-actions"><button type="button" class="button button-secondary" data-action="close-dialog">取消</button><button type="submit" class="button button-primary">批量添加</button></div>
  </form></div>`);
}

async function submitBulkAdd(page, values) {
  const input=String(values.get('content')||'');
  if(page==='capture'||values.get('format')==='links'){
    const urls=nonemptyLines(input);
    if(!urls.length||urls.length>12)throw new Error('每次请输入 1 到 12 条链接。');
    const result=await api('/api/capture',{method:'POST',body:{urls,articleOnly:page==='articles',mode:page==='capture'?'auto':undefined}});
    return {message:captureMessage(result),refreshAfter:true};
  }
  if(page==='collections'){
    const names=[...new Set(nonemptyLines(input))];
    if(!names.length||names.length>50)throw new Error('每次请输入 1 到 50 个合集名称。');
    const items=names.map(name=>({name,parentId:String(values.get('parentId')||'')}));
    const result=await api('/api/collections/batch',{method:'POST',body:{items}});
    state.data.collections=[...state.data.collections,...result.collections];
    return {message:`已添加 ${result.created} 个合集`};
  }
  const items=parseTitleBlocks(input);
  if(!items.length||items.length>40)throw new Error('每次请输入 1 到 40 条内容。');
  const articleLibrary=page==='articles';
  if(articleLibrary&&items.some(item=>!item.body))throw new Error('请为每篇文章填写正文。');
  const prepared=articleLibrary?items:items.map(item=>({...item,type:values.get('type'),category:String(values.get('category')||'')}));
  const result=await api('/api/assets/batch-create',{method:'POST',body:{items:prepared,articleLibrary}});
  applyAssets(result.assets);
  return {message:`已添加 ${result.created} ${articleLibrary?'篇文章':'项资产'}`,refreshAfter:articleLibrary};
}

async function runSelected(ids, selection, send, {refreshAfter=true}={}) {
  const results=[];
  let failure;
  for(let index=0;index<ids.length;index+=50){
    const batch=ids.slice(index,index+50);
    try{
      results.push(await send(batch));
      for(const id of batch)selection.delete(id);
    }catch(error){failure=error;break;}
  }
  if(!results.length&&failure)throw failure;
  if(refreshAfter)await refresh();
  render();
  return {results,failure};
}

async function changeAssetSelection(ids, next, article, toast) {
  const expectedStatus=article?articleListStatus:state.status;
  const selection=article?management.articles.selected:state.selected;
  const type=article?'article':undefined;
  const changes=next==='favorite'?{favorite:true}:{status:next};
  const send=body=>api('/api/assets/batch',{method:'POST',body:{...body,type}});
  const {results,failure}=await runSelected(ids,selection,batch=>
    optimisticAssets(batch,changes,()=>send({ids:batch,...changes,expectedStatus})),{refreshAfter:false});
  const previous=results.flatMap(result=>result.previous);
  const count=results.reduce((sum,result)=>sum+result.updated,0);
  const label=next==='trash'?'移入回收站':next==='active'?'恢复':next==='archived'?'归档':'收藏';
  const message=`已${label} ${count} ${article?'篇文章':'项资产'}${failure?'，其余未完成：'+failure.message:''}`;
  const undo=next==='trash'&&previous.length?{actionLabel:'撤销',onAction:async()=>{
    const {failure}=await runSelected(previous.map(record=>record.id),selection,batch=>
      send({restore:previous.filter(record=>batch.includes(record.id)),expectedStatus:'trash'}).then(result=>{
        applyAssets(result.assets);return result;
      }),{refreshAfter:false});
    toast(failure?'部分已撤销：'+failure.message:'已撤销');
  }}:{};
  toast(message,undo);
}

async function changeJobSelection(ids, removed, toast) {
  const selection=management.capture.selected;
  const send=async(batch,value)=>{
    const result=await api('/api/jobs/batch',{method:'POST',body:{ids:batch,removed:value}});
    const updated=new Map(result.jobs.map(job=>[job.id,job]));
    state.data.jobs=state.data.jobs.map(job=>updated.get(job.id)||job);
    return result;
  };
  const {results,failure}=await runSelected(ids,selection,batch=>send(batch,removed),{refreshAfter:false});
  const jobs=results.flatMap(result=>result.jobs);
  const count=jobs.length;
  const undo=removed&&count?{actionLabel:'撤销',onAction:async()=>{
    const result=await runSelected(jobs.map(job=>job.id),selection,batch=>send(batch,false),{refreshAfter:false});
    toast(result.failure?'部分已撤销：'+result.failure.message:'已撤销移除');
  }}:{};
  toast(`已${removed?'移除':'恢复'} ${count} 条记录${failure?'，其余未完成：'+failure.message:''}`,undo);
}

async function loadCloudConnectionPanel() {
  const holder=$('#capture-cloud-connection-panel');
  if (!holder) return;
  try {
    const status=await api('/api/capture-cloud');
    if(holder.isConnected) holder.innerHTML=cloudConnectionFields(status);
  } catch(error) {if(holder.isConnected) holder.textContent=error.message;}
}

document.addEventListener('submit',async event=>{
  const form=event.target; if(!(form instanceof HTMLFormElement))return;
  const submit=event.submitter || $('[type=submit]',form);
  const toast=toastFor(submit || form);
  const save=(path,method,body,message)=>saveAndRender(path,method,body,message,toast);
  event.preventDefault();if(state.data?.capabilities?.guest){toast('登录后可以保存和修改个人资产');return;}if(form.dataset.busy)return;
  const formId=form.getAttribute('id');
  form.dataset.busy='1';
  const finish=beginControlAction(submit);
  const values=new FormData(form);
  const closeForm=()=>{
    if(!dialog.open || !dialog.contains(form))return false;
    dialog.close();
    return true;
  };
  try {
    if(formId==='retry-form'){
      await save(`/api/jobs/${encodeURIComponent(values.get('id'))}/retry`,'POST',{text:String(values.get('text')).trim()},'已重新提交');
      closeForm();
    } else if(formId==='composition-form'){
      await save('/api/compositions','POST',{title:String(values.get('title')).trim(),assetIds:composed,values:composeValues,saveAsTemplate:values.has('saveAsTemplate')},'组合已保存');
      closeForm();
    } else if(formId==='capture-cloud-connection'){
      const action=submit?.value;
      if (action==='delete') {
        if (!window.confirm('删除此工作区保存的 Crawl4AI Cloud 密钥？')) return;
        await api('/api/capture-cloud',{method:'DELETE'});
      } else if(action==='test') {
        await api('/api/capture-cloud/test',{method:'POST',body:{}});
      } else {
        await api('/api/capture-cloud',{method:'PATCH',body:{apiKey:values.get('apiKey'),enabled:values.has('enabled')}});
        form.elements.apiKey.value='';
      }
      await loadCloudConnectionPanel();
    } else if(formId==='quick-capture'){
      const result=await api('/api/capture',{method:'POST',body:{urls:[values.get('url')],mode:'auto'}});
      if(form.elements.url.value===values.get('url'))form.reset();
      toast(captureMessage(result));
      refresh().catch(()=>{});
    } else if(formId==='website-form' || formId==='author-form') {
      const id=String(values.get('id')||'');
      const kind=formId==='website-form'?'websites':'authors';
      const body=Object.fromEntries(values);
      delete body.id;
      if(kind==='authors'){
        body.urls=nonemptyLines(String(body.urls));
        if(id)body.replaceProfiles=true;
      }else{
        body.tags=String(body.tags).split(/[,，、]/).map(item=>item.trim()).filter(Boolean);
        if(!id&&!body.tags.length)delete body.tags;
      }
      await api('/api/'+kind+(id?'/'+encodeURIComponent(id):''),{method:id?'PATCH':'POST',body});
      await refresh();if(closeForm())render();
      toast(id?'更改已保存':kind==='authors'?'已关注作者':'已收藏网站');
    } else if(formId==='article-redo-form'){
      const textarea=$('#review-source-text',drawer);
      const body={scope:values.get('scope'),instructions:values.get('instructions'),images:values.has('images')};
      if(textarea && textarea.selectionStart!==textarea.selectionEnd){
        body.start=textarea.selectionStart;body.end=textarea.selectionEnd;
      }
      const result=await api('/api/proposals/'+encodeURIComponent(values.get('id'))+'/redo',{method:'POST',body});
      if(form.isConnected && drawer.open)showRedoDrafts(result);
      else toast('重做结果已生成',{actionLabel:'查看结果',onAction:()=>showRedoDrafts(result)});
    } else if(formId==='review-batch-form'){
      const ids=values.getAll('id');
      if(!ids.length)throw new Error('请至少选择一条提案。');
      const action=event.submitter?.value;
      if(!['approve','reject'].includes(action))return;
      const failures=[];
      let done=0;
      for(let offset=0;offset<ids.length;offset+=24){
        const batch=await api('/api/proposals/batch',{method:'POST',body:{action,ids:ids.slice(offset,offset+24)}});
        for(const result of batch.results){
          if(result.ok)done++;
          else failures.push(result.message);
        }
      }
      await refresh();render();
      toast((action==='approve'?'已批准 ':'已拒绝 ')+done+' 条'+(failures.length?'。'+failures.length+' 条待处理：'+failures[0]:''));
    } else if(formId==='article-prompt-form') {
      const draftSet=articleDrafts;
      const origin=location.hash;
      const sections=selectedArticleDrafts(draftSet.drafts,values);
      if(!sections.length)throw new Error('请至少选择一条 Prompt。');
      const path='/api/sources/'+encodeURIComponent(draftSet.id)+'/prompt-proposals';
      let created=0;
      for(let offset=0;offset<sections.length;offset+=24){
        const result=await api(path,{method:'POST',body:{sections:sections.slice(offset,offset+24),sourceHash:draftSet.sourceHash,replaceId:draftSet.replaceId,requestId:draftSet.requestId}});
        created+=result.created;
      }
      await refresh();
      const review='#review?source='+encodeURIComponent(draftSet.id);
      const message=created?'已送审 '+created+' 条 Prompt':'所选 Prompt 已送审';
      if(form.isConnected && dialog.open && location.hash===origin) {
        dialog.close();
        if(drawer.open)drawer.close();
        location.hash=review;
        toast(message);
      }else toast(message,{actionLabel:'查看提案',onAction:()=>{location.hash=review;}});
    } else if(formId==='source-prompt-form'){
      const asset=state.currentAsset;
      const variant=state.currentPromptKey;
      const folder=state.currentSourceFolder;
      const body={index:Number(variant),baseVersionId:asset.versionId,body:values.get('body'),details:values.get('details'),summary:values.get('summary')};
      await save('/api/assets/'+encodeURIComponent(asset.id)+'/prompt-variant','PATCH',body,'已保存来源 Prompt');
      if(closeForm()&&drawer.open&&drawer.dataset.key==='asset:'+asset.id)await assetDetail(asset.id,variant,folder);
    } else if(formId==='asset-form'){
      const id=values.get('id');const old=(state.data.assets||[]).find(a=>a.id===id);
      const body={title:String(values.get('title')).trim(),type:values.get('type'),category:String(values.get('category')).trim(),summary:String(values.get('summary')).trim(),body:String(values.get('body')),tags:String(values.get('tags')).split(/[,，]/).map(x=>x.trim()).filter(Boolean),collectionIds:values.getAll('collectionIds'),cover:String(values.get('cover')).trim()};
      if(promptTypes.includes(body.type))body.details=String(values.get('details')||'');
      if(id)body.baseVersionId=old?.versionId;
      const folder=state.currentSourceFolder;
      await save(id?`/api/assets/${encodeURIComponent(id)}`:'/api/assets',id?'PATCH':'POST',body,id?'已保存更改':'资产已创建');
      if(closeForm()&&id&&drawer.open&&drawer.dataset.key==='asset:'+id)await assetDetail(id,state.currentPromptKey,folder);
    } else if(formId==='bulk-add-form'){
      const page=form.dataset.pageKind;
      const {message,refreshAfter}=await submitBulkAdd(page,values);
      if(page==='articles')articleListStatus='active';
      if(page==='library')state.status='active';
      if(page==='capture')showRemovedJobs=false;
      if(closeForm())render();
      toast(message);
      if(refreshAfter)refresh().then(()=>{
        if(!articleRoute&&!dialog.open&&!drawer.open&&!document.activeElement?.closest('input,textarea,select'))render();
      }).catch(()=>{});
    } else if(formId==='article-capture-form'){
      const urls=String(values.get('urls')||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
      const text=String(values.get('text')||'').trim();
      if(urls.length>1&&text)throw new Error('粘贴正文时，请一次提交一篇文章。');
      await save('/api/capture','POST',{urls,text,title:String(values.get('title')||''),author:String(values.get('author')||''),articleOnly:true},'已加入文章采集');
    } else if(formId==='capture-discover-form'){
      const found=await api('/api/crawl-engine/discover',{method:'POST',body:{url:values.get('url'),keyword:values.get('keyword'),depth:Number(values.get('depth')||1)}});
      const output=$('#capture-discover-status');
      if(!form.isConnected || !output)return;
      const message=found.links.length ? `找到 ${found.links.length} 条同目录链接。点击所需链接加入草稿表单。` : '当前页面未发现符合范围的链接。';
      output.replaceChildren(document.createTextNode(message+(found.partial?' 部分页面未能读取。':'')));
      found.links.forEach(url=>{
        const button=document.createElement('button');
        button.type='button';
        button.className='button button-subtle';
        button.textContent=new URL(url).pathname;
        button.title=url;
        button.addEventListener('click',()=>{
          const field=$('#capture-urls');
          if (!field.value.split(/\r?\n/).includes(url)) field.value=[field.value.trim(),url].filter(Boolean).join('\n');
          $('#capture-mode').value='archive';
          button.disabled=true;
        });
        output.append(document.createElement('br'),button);
      });
    } else if(formId==='capture-form'){
      const urls=String(values.get('urls')).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);const text=String(values.get('text')).trim();const files=await readFiles($('#capture-files').files);
      if(!urls.length&&!text&&!files.length)throw new Error('请至少填写一条链接、文字或选择一个附件。');
      const result=await save('/api/capture','POST',{urls,text,title:String(values.get('title')).trim(),files,mode:values.get('mode'),
        articleOnly:values.get('mode')==='archive',captureMode:values.get('captureMode')});
      toast(captureMessage(result));
    } else if(formId==='model-connection-form'){
      const saved=await api('/api/model-connection',{method:'PATCH',body:Object.fromEntries(values)});
      form.elements.apiKey.value='';
      modelEditorId=undefined;
      await refresh();
      render();
      $(`[data-connection-id="${CSS.escape(saved.id)}"]`,main)?.focus();
      toast('连接已保存');
    } else if(formId==='settings-form'){
      const changes={};
      for(const field of ['allowAI','shortcuts'])if(form.elements[field])changes[field]=values.has(field);
      for(const field of ['concurrency','monthlyTokens','replyTokens'])if(values.has(field))changes[field]=Number(values.get(field));
      if(values.has('density'))changes.density=values.get('density');
      for (const field of ['chatModel','embeddingModel']) if (values.has(field)) changes[field]=String(values.get(field)).trim();
      await save('/api/settings','PATCH',changes,'处理权限已保存');
    } else if(formId==='collection-form'){
      const id=String(values.get('collectionId')||'');
      await save(id?`/api/collections/${encodeURIComponent(id)}`:'/api/collections',id?'PATCH':'POST',{name:String(values.get('name')).trim(),description:String(values.get('description')).trim(),parentId:String(values.get('parentId')||'')},id?'合集已更新':'合集已创建');
      closeForm();
    } else if(formId==='import-form'){
      const file=$('#import-file').files[0]; if(!file)throw new Error('请选择要导入的文件。');
      const format=file.name.toLowerCase().endsWith('.json')?'json':'markdown';
      const raw=await file.text();
      let data=raw;
      if(format==='json'){try{data=JSON.parse(raw);}catch{throw new Error('JSON 文件无法解析。');}}
      if(values.has('replace')){
        if(format!=='json')throw new Error('覆盖恢复需要 PromptSpace JSON 备份。');
        pendingImport={format,data,replace:true};
        showDialog(`${dialogHead('确认覆盖恢复')}<div class="dialog-body"><p>恢复将覆盖当前空间中的资产、版本与资料。请先导出当前备份。此操作无法撤销。</p><div class="form-actions"><button class="button button-secondary" data-action="close-dialog">取消</button><button class="button button-danger" data-action="confirm-restore">覆盖并恢复</button></div><div class="form-error" role="alert"></div></div>`);
      }else{await save('/api/import','POST',{format,data,replace:false},'导入完成');closeForm();}
    }
  } catch(error){formError(form,error.message);} finally {delete form.dataset.busy;finish();}
});

let refreshingAssetCount = false;
function setAssetCountRefreshing(refreshing) {
  refreshingAssetCount = refreshing;
  const panel = $('.hero-prompt-count', main);
  if (!panel) return;
  panel.toggleAttribute('data-refreshing', refreshing);
  const button = $('.prompt-count-refresh', panel);
  if (refreshing) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
  $('.prompt-count-status', panel).textContent = refreshing ? '正在刷新资产统计' : '';
}
const actionsWithLocalWait = new Set([
  'confirm-remove-directory','confirm-delete','confirm-restore','confirm-delete-collection','confirm-collection-batch-delete',
  'prepare-article-prompts','generate-article-prompts','verify-article','discover-author','identify-website','identify-author','identify-author-avatar','identify-author-details',
  'save-source','update-proposal','preview-proposal','approve','reject','compare-versions','restore','reindex','retry-workspace',
]);
document.addEventListener('click',async event=>{
  const target=event.target.closest('[data-action]');if(!target)return;
  const toast=toastFor(target);
  const save=(path,method,body,message)=>saveAndRender(path,method,body,message,toast);
  const action=target.dataset.action;const id=target.dataset.id;
  if(target.hasAttribute('data-pending'))return;
  if(!state.data && !['menu','menu-close','retry-workspace'].includes(action))return;
  if(state.data?.capabilities?.guest&&guestBlockedActions.includes(action)){toast('登录后可以保存和修改个人资产');return;}
  const finish=actionsWithLocalWait.has(action) ? beginControlAction(target) : null;
  try {
    if(action==='setup-local-crawl')localCrawlDialog();
    else if(action==='retry-workspace')await openWorkspace();
    else if(action==='menu')setMobileMenu(true);
    else if(action==='clear-profile-activity'){
      if (target.disabled || state.data.capabilities?.guest) return;
      target.disabled=true;
      try {
        const settings=await api('/api/settings',{method:'PATCH',body:{clearProfileActivity:true}});
        state.data.settings.profileActivityClearedAt=settings.profileActivityClearedAt;
        if (state.page==='profile') {
          const wasOpen=$('.profile-activity details',main)?.open;
          render();
          $('.profile-activity details',main).open=Boolean(wasOpen);
          $('.profile-activity summary',main).focus({preventScroll:true});
        }
        toast('已清理最近活动');
      } finally {
        if (target.isConnected) target.disabled=false;
      }
    }
    else if(action==='refresh-asset-count'){
      if(refreshingAssetCount)return;
      setAssetCountRefreshing(true);
      try{
        if(!await refresh({replayCount:true}))toast('仓库正在更新，请稍后再刷新');
      }finally{
        setAssetCountRefreshing(false);
      }
    }
    else if(action==='menu-close')setMobileMenu(false);
    else if(action==='search')openSearch();
    else if(action==='select-all-review'){
      const boxes=[...main.querySelectorAll('.review-checkbox')];
      const all=boxes.every(box=>box.checked);
      for(const box of boxes)box.checked=!all;
      target.textContent=all?'全选当前结果':'取消全选';
      updateReviewSelection();
    } else if(action==='verify-article'){
      target.disabled=true;
      try{
        const result=await api('/api/sources/'+encodeURIComponent(id)+'/verify',{method:'POST',body:{confirmed:true}});
        await refresh();render();
        toast(result.missing?'图文已核对，保留 '+result.missing+' 处缺图标记':'图文已核对');
      }finally{target.disabled=false;}
    }
    else if(action==='new-author' || action==='new-website')directoryDialog(action==='new-author'?'authors':'websites');
    else if(action==='edit-author' || action==='edit-website'){
      directoryDialog(action==='edit-author'?'authors':'websites',state.data.savedLinks.find(item=>item.id===id));
    } else if(['identify-website','identify-author','identify-author-avatar','identify-author-details'].includes(action)){
      const kind=action==='identify-website'?'website':'author';
      const avatarOnly=action==='identify-author-avatar';
      const detailsOnly=action==='identify-author-details';
      const endpoint='/api/'+kind+'s/'+encodeURIComponent(id)+'/identify';
      const current=state.data.savedLinks.find(row=>row.id===id);
      let item;
      try {
        item=avatarOnly ? await saveBrowserProfile(endpoint,current.profiles.find(row=>row.platform==='小红书'),current.updatedAt,{avatarOnly}) :
          await api(endpoint,{method:'POST',body:{detailsOnly}});
      }
      catch(error) {
        const profile=kind==='author' && current?.profiles.find(row=>row.canonical===error.data?.browserProfile);
        if (profile) item=await saveBrowserProfile(endpoint,profile,error.data.updatedAt,{detailsOnly});
        else if (kind==='website' && current?.url && error.data?.browserWebsite) {
          let captured;
          try { captured=await readProfileInBrowser(current.url,'website'); }
          catch(reason) {
            if (reason.code==='EXTENSION_REQUIRED') { browserHelperDialog(); return; }
            throw reason;
          }
          const {title,siteName,description,pageUrl}=captured;
          item=await api(endpoint+'-browser',{method:'POST',body:{updatedAt:error.data.updatedAt,title,siteName,description,pageUrl}});
        } else throw error;
      }
      if (!item) return;
      await refresh();
      if(state.page===kind+'s') {
        render();
        if(document.activeElement===document.body) main.querySelector(`[data-action="edit-${kind}"][data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
      }
      toast(avatarOnly?'头像已保存':detailsOnly?'简介已补全':'已识别「'+(item.title || item.name)+'」');
    } else if(action==='follow-source-author'){
      directoryDialog('authors',undefined,state.data.sources.find(source=>source.id===id));
    } else if(action==='discover-author'){
      const author=state.data.savedLinks.find(item=>item.id===id);
      target.disabled=true;
      try{
        const result=await api('/api/authors/'+encodeURIComponent(id),{method:'PATCH',body:{name:author.name,urls:author.profiles.map(profile=>profile.url).slice(0,12),discover:true}});
        await refresh();render();
        toast(result.profiles.length>author.profiles.length?'已添加核实的主页':'暂未找到可核实的新主页');
      }finally{target.disabled=false;}
    } else if(action==='remove-website' || action==='remove-author'){
      const item=state.data.savedLinks.find(item=>item.id===id);
      const author=item.kind==='author';
      const message=author?'取消关注':'移除收藏';
      showDialog(`${dialogHead(message)}<div class="dialog-body"><p>${esc(item.name || item.title)}</p><div class="form-actions">
      <button type="button" class="button button-secondary" data-action="close-dialog">取消</button>
      <button type="button" class="button button-danger" data-action="confirm-remove-directory" data-id="${esc(id)}" data-value="${author?'authors':'websites'}">${message}</button></div></div>`);
    } else if(action==='confirm-remove-directory'){
      await api('/api/'+target.dataset.value+'/'+encodeURIComponent(id),{method:'DELETE'});
      await refresh();dialog.close();render();toast('已移除');
    } else if(action==='directory-view'){
      const filters=directoryFilters[state.page], view=target.dataset.value;
      if (!filters || !['list','grid'].includes(view) || view===(filters.view || 'list')) return;
      filters.view=view;
      try { localStorage.setItem(`promptspace-${state.page}-view`,view); } catch {}
      for (const button of main.querySelectorAll('.directory-view-switch button')) {
        const active=button.dataset.value===view;
        button.classList.toggle('active',active);
        button.setAttribute('aria-pressed',String(active));
      }
      updateDirectoryResults();
    } else if(action==='directory-category' || action==='directory-tag'){
      const filters=directoryFilters.websites;
      if(action==='directory-category')filters.category=target.dataset.value;
      else filters.tag=filters.tag===target.dataset.value?'':target.dataset.value;
      const value=target.dataset.value;
      render();
      (main.querySelector(`[data-action="${action}"][data-value="${CSS.escape(value)}"]`) || $('#directory-tags',main))?.focus({preventScroll:true});
    } else if(action==='prepare-article-prompts' || action==='generate-article-prompts'){
      const generated=action==='generate-article-prompts';
      const form=target.closest('form');
      target.disabled=true;
      try{await showArticleDrafts(id,{ai:generated,images:form?.elements.images?.checked ?? true});}
      catch(error){formError(form,error.message);}
      finally{target.disabled=false;}
    } else if(action==='source-folder-root' || action==='source-folder-article')openSourceFolder(action,id);
    else if(action==='edit-source-prompt')editSourcePrompt();
    else if(['article-new-batch','asset-new-batch','collection-new-batch','capture-new-batch'].includes(action)){
      bulkAddDialog(({'article-new-batch':'articles','asset-new-batch':'library','collection-new-batch':'collections','capture-new-batch':'capture'})[action]);
    }
    else if(action==='article-new'){
      if(articleListStatus!=='active'){
        articleListStatus='active';management.articles.selected.clear();management.articles.selecting=false;render();
      }
      $('#article-capture-title-input')?.focus();
    }
    else if(action==='article-status'){
      articleListStatus=target.dataset.value;
      management.articles.selected.clear();management.articles.selecting=false;
      const value=target.dataset.value;
      render();
      main.querySelector(`[data-action="article-status"][data-value="${value}"]`)?.focus({preventScroll:true});
    }
    else if(action==='article-select-toggle'){
      management.articles.selecting=!management.articles.selecting;
      management.articles.selected.clear();
      focusManagedAction(action);
    }
    else if(action==='article-select-all'){
      const {ids}=articleResults(articleOptions());
      for(const id of ids)management.articles.selected.add(id);
      focusManagedAction(action);
    }
    else if(['article-trash','article-restore','article-batch-trash','article-batch-restore'].includes(action)){
      const ids=id?[id]:[...management.articles.selected];
      if(!ids.length)return;
      target.disabled=true;
      await changeAssetSelection(ids,action.endsWith('trash')?'trash':'active',true,toast);
    }
    else if(action==='job-list'){
      showRemovedJobs=target.dataset.value==='removed';
      management.capture.selected.clear();management.capture.selecting=false;
      const value=target.dataset.value;
      render();
      main.querySelector(`[data-action="job-list"][data-value="${value}"]`)?.focus({preventScroll:true});
    }
    else if(action==='manage-toggle'||action==='manage-select-all'){
      const page=target.dataset.value;
      const selection=management[page];
      if(!selection)return;
      selection.selected.clear();
      if(action==='manage-toggle')selection.selecting=!selection.selecting;
      else main.querySelectorAll(`.managed-checkbox[data-selection="${page}"]`).forEach(input=>selection.selected.add(input.value));
      focusManagedAction(action);
    }
    else if(['job-remove','job-unremove','job-batch-remove','job-batch-unremove'].includes(action)){
      const ids=id?[id]:[...management.capture.selected];
      if(!ids.length)return;
      target.disabled=true;
      await changeJobSelection(ids,!action.endsWith('unremove'),toast);
    }
    else if(action==='collection-batch-delete'){
      pendingCollectionDelete=[...management.collections.selected];
      if(!pendingCollectionDelete.length)return;
      if(pendingCollectionDelete.length>50)throw new Error('一次最多删除 50 个合集，请减少选择。');
      showDialog(`${dialogHead('批量删除合集')}<div class="dialog-body"><p>即将删除 ${pendingCollectionDelete.length} 个合集。合集中的资产仍可在仓库查看，未选中的子合集会移到最近的保留上级。</p><div class="form-actions"><button class="button button-secondary" data-action="close-dialog">取消</button><button class="button button-danger" data-action="confirm-collection-batch-delete">删除所选合集</button></div></div>`);
    }
    else if(action==='confirm-collection-batch-delete'){
      target.disabled=true;
      const result=await api('/api/collections/batch',{method:'POST',body:{ids:pendingCollectionDelete}});
      management.collections.selected.clear();pendingCollectionDelete=[];
      await refresh();render();dialog.close();toast(`已删除 ${result.deleted} 个合集`);
    }
    else if(action==='collection-view'){
      const view = target.dataset.value;
      if (view === collectionView || !['list', 'grid'].includes(view)) return;
      collectionView = view;
      try { localStorage.setItem(collectionViewKey, view); } catch {}
      render();
      $('.collection-view-switch [aria-pressed="true"]', main)?.focus({ preventScroll: true });
    }
    else if(action==='article-view'){
      const view=target.dataset.value;
      if (!['cards','list'].includes(view) || view===articleView) return;
      articleView=view;
      try { localStorage.setItem('promptspace-article-view',view); } catch {}
      for (const button of main.querySelectorAll('[data-action="article-view"]')) {
        const current=button.dataset.value===view;
        button.classList.toggle('active',current);
        button.setAttribute('aria-pressed',String(current));
      }
      updateArticleResults();
    }
    else if(action==='article-platform'){
      articlePlatform=target.dataset.value;
      management.articles.selected.clear();
      for(const button of main.querySelectorAll('.article-source-filter')) button.setAttribute('aria-pressed',String(button===target));
      updateArticleResults();
    }
    else if(action==='toggle-model-key'){
      const key=$('#connection-key');
      const visible=key.type==='text';
      key.type=visible?'password':'text';
      target.textContent=visible?'显示':'隐藏';
    }
    else if(action==='edit-model-connection'){
      modelEditorId=id;
      $('.connection-editor',main).outerHTML=modelConnectionForm(state.data,modelEditorId);
      updateModelForm($('#model-connection-form',main));
      $('#connection-key').focus();
    }
    else if(action==='cancel-model-edit'){
      modelEditorId=undefined;
      $('.connection-editor',main).outerHTML=modelConnectionForm(state.data,modelEditorId);
      $('.connection-editor summary',main).focus();
    }
    else if(action==='use-relay-shortcut'){
      const form=target.form;
      form.elements.type.value='relay';
      form.elements.baseUrl.value=state.data.relayShortcut;
      updateModelForm(form,true,true);
      form.elements.apiKey.focus();
    }
    else if(action==='discover-models'){
      const form=target.form;
      if (form.elements.apiKey.required && !form.elements.apiKey.value.trim()) form.elements.apiKey.focus();
      else await discoverConnectionModels(form,true);
    }
    else if(action==='activate-model-connection'){
      target.disabled=true;
      const selected=await api('/api/model-connection/activate',{method:'POST',body:{id}});
      await refresh();
      const editor=$('.connection-editor',main);
      render();
      if(editor) $('.connection-editor',main)?.replaceWith(editor);
      $(`[data-connection-id="${CSS.escape(selected.id)}"]`,main)?.focus();
      toast('已切换当前连接');
    }
    else if(action==='test-model-connection'){
      if(testingConnections.has(id))return;
      testingConnections.add(id);
      syncConnectionTests();
      let message;
      try {
        await api('/api/model-connection/test',{method:'POST',body:{id}});
        message='文本模型连接正常';
      } catch(error) {
        message=error.message;
      } finally {
        testingConnections.delete(id);
        syncConnectionTests();
      }
      toast(message);
      await refresh();
      const history=$('.model-connections-history',main);
      if(history){
        const focused=history.contains(document.activeElement);
        history.outerHTML=modelConnectionHistory(state.data);
        syncConnectionTests();
        if(focused) $(`[data-action="test-model-connection"][data-id="${CSS.escape(id)}"]`,main)?.focus({preventScroll:true});
      }
    }
    else if(action==='clear-model-connection'){
      const record=state.data.modelConnections?.find(connection=>connection.id===id);
      const detail=record ? `将删除 ${esc(record.model)} 的这条连接和对应 API Key。${record.active?'当前模型处理也会暂停。':''}` : '将清除无法读取的连接记录和密钥，并暂停模型处理。';
      showDialog(`${dialogHead('删除模型连接')}<div class="dialog-body"><p>${detail}</p>
        <div class="form-actions"><button class="button button-secondary" data-action="close-dialog">取消</button><button class="button button-danger" data-action="confirm-clear-model" data-id="${esc(id)}">删除连接</button></div></div>`);
    }
    else if(action==='confirm-clear-model'){
      target.disabled=true;
      const path=id ? '/api/model-connection/'+encodeURIComponent(id) : '/api/model-connection';
      await api(path,{method:'DELETE'});
      if(!id || modelEditorId===id)modelEditorId=undefined;
      await refresh();
      render();
      dialog.close();
      toast('连接记录已删除');
    }
    else if(action==='close-search')searchDialog.close();
    else if(action==='close-dialog')dialog.close();
    else if(action==='close-drawer')drawer.close();
    else if(action==='new')assetForm();
    else if(action==='edit'){const asset=(state.data.assets||[]).find(a=>a.id===id);assetForm(asset);}
    else if(action==='open-asset')await assetDetail(id,target.dataset.variant,target.dataset.folder);
    else if(action==='back-from-asset'){
      const origin=state.assetReturn;
      if (!origin) drawer.close();
      else {
        if(origin.action==='collection')openCollection(origin.id);
        else openSourceFolder(origin.action,origin.id);
        if(drawer.dataset.key.startsWith('asset:')){drawer.close();return;}
        drawerScroll.scrollTop=origin.scroll;
        drawer.querySelector(`[data-action="open-asset"][data-id="${CSS.escape(state.currentAsset.id)}"]`)?.focus({preventScroll:true});
      }
    }
    else if(action==='copy-asset-prompt'){const prompt=assetPrompt(state.currentPrompt);if(prompt)await copyText(prompt,toast);}
    else if(action==='read-article')readArticle(id,target);
    else if(action==='back-from-article' && articleRoute?.origin && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey){
      event.preventDefault();
      history.back();
    }
    else if(action==='asset-lightbox') {
      if(state.currentPromptKey && state.currentPromptKey!=='primary'){
        openLightbox([state.currentPrompt],0,target);
        return;
      }
      const visual=(state.data.assets||[]).filter(asset=>asset.status === 'active' && asset.cover);
      const selected=visual.findIndex(asset=>asset.id === id);
      openLightbox(selected<0 ? [state.currentAsset] : visual,Math.max(0,selected),target);
    }
    else if(action==='search-result'||action==='search-all'){
      const query=$('#global-search')?.value.trim();if(query)state.recentSearches=[query,...(state.recentSearches||[]).filter(x=>x!==query)].slice(0,5);
      searchDialog.close();
      if(action==='search-result')await assetDetail(id);
      else{state.query=query;state.libraryResults=state.searchItems;state.transferQuery=true;if(location.hash==='#library')render();else location.hash='#library';}
    }
    else if(action==='recent-search'){$('#global-search').value=target.dataset.value;$('#global-search').dispatchEvent(new Event('input',{bubbles:true}));$('#global-search').focus();}
    else if(action==='source')await sourceDetail(id);
    else if(action==='save-source'){
      target.disabled=true;
      const result=await api('/api/sources/'+encodeURIComponent(id)+'/save',{method:'POST',body:{}});
      await refresh();
      render();
      await assetDetail(result.asset.id);
      toast(result.created ? '原文已收录到资产仓库' : '原文已收录');
    }
    else if(action==='proposal')await proposalDetail(id);
    else if(action==='copy'){
      const asset=(state.data.assets||[]).find(a=>a.id===id);
      const text=promptTypes.includes(asset.type) ? assetPrompt(asset) : asset.body;
      if(!text){toast('此资料卡暂无可复制的 Prompt');return;}
      await copyText(text,toast);
      if(!state.data.capabilities?.guest){await api(`/api/assets/${encodeURIComponent(id)}/use`,{method:'POST',body:{}});await refresh();}
    } else if(action==='favorite'){
      await changeFavorite(id,toast);
    } else if(action==='duplicate'){
      await save(`/api/assets/${encodeURIComponent(id)}/duplicate`,'POST',{},'已复制资产');
    } else if(action==='status'){
      if(target.classList.contains('asset-trash'))event.stopPropagation();
      target.disabled=true;
      const path='/api/assets/'+encodeURIComponent(id);
      const next=target.dataset.value;
      const previous=target.dataset.expectedStatus||(state.data.assets||[]).find(asset=>asset.id===id)?.status;
      const pending=optimisticAssets([id],{status:next},()=>api(path,{method:'PATCH',body:{status:next,expectedStatus:previous}}));
      if(drawer.open)drawer.close();
      await pending;
      const message=next==='trash'?'已移入回收站':next==='archived'?'已归档':'已恢复';
      toast(message,previous && previous!==next ? {actionLabel:'撤销',onAction:()=>save(path,'PATCH',{status:previous,expectedStatus:next},'已撤销')} : {});
    } else if(action==='delete'){
      const asset=state.data.assets.find(item=>item.id===id);
      if(!asset)return;
      showDialog(`${dialogHead('永久删除资产')}<div class="dialog-body"><p>「${esc(assetDisplayTitle(asset))}」及其历史版本将永久删除，无法恢复。</p><div class="form-actions"><button class="button button-secondary" data-action="close-dialog">取消</button><button class="button button-danger" data-action="confirm-delete" data-id="${esc(id)}">永久删除</button></div></div>`);
    } else if(action==='confirm-delete'){
      await save(`/api/assets/${encodeURIComponent(id)}`,'DELETE',undefined,'已永久删除');
      if(dialog.open&&dialog.contains(target))dialog.close();
      if(drawer.open&&drawer.dataset.key==='asset:'+id)drawer.close();
    } else if(action==='restore'){
      const a=(state.data.assets||[]).find(x=>x.id===id);await save(`/api/assets/${encodeURIComponent(id)}/restore`,'POST',{versionId:target.dataset.version,baseVersionId:a.versionId},'已创建恢复版本');await assetDetail(id);
    } else if(action==='view-version'){
      const version=(state.currentVersions||[]).find(v=>v.id===target.dataset.version);if(!version)throw new Error('版本不存在。');
      const snapshot=version.snapshot||{};
      showDialog(`${dialogHead(`版本 ${version.n}`)}<div class="dialog-body"><p class="muted small">${date(version.createdAt)} · ${esc(version.note||'保存版本')} · ${esc(version.actor||'用户')}</p><h3 class="mt-16">${esc(assetDisplayTitle(snapshot))}</h3><p class="muted small">${esc(snapshot.summary||'')}</p>${tags(snapshot.tags)}<div class="divider"></div><div class="prose">${esc(snapshot.body||'')}</div></div>`);
    } else if(action==='compare-versions'){
      const from=$('#compare-from').value,to=$('#compare-to').value;
      const result=await api(`/api/assets/${encodeURIComponent(id)}/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const changes=result.diff||[];
      showDialog(`${dialogHead(`版本 ${result.from.n} 与版本 ${result.to.n}`)}<div class="dialog-body"><p class="muted small">增加 ${changes.reduce((n,d)=>n+d.added.length,0)} 行，删除 ${changes.reduce((n,d)=>n+d.removed.length,0)} 行</p>${changes.length?changes.map(d=>`<div class="diff mt-12"><div class="removed"><strong class="small">− 原内容</strong><pre>${esc(d.removed.join('\n'))}</pre></div><div class="added"><strong class="small">+ 新内容</strong><pre>${esc(d.added.join('\n'))}</pre></div></div>`).join(''):'<p class="muted small mt-12">正文没有差异。</p>'}</div>`);
    } else if(action==='view'){
      const view=target.dataset.value;
      if(state.view===view)return;
      state.view=view;
      state.viewTouched=true;
      $('#library-columns',main).hidden=!['cards','masonry'].includes(view);
      for(const button of main.querySelectorAll('[data-action="view"]')) {
        const selected=button.dataset.value===view;
        button.classList.toggle('active',selected);
        button.setAttribute('aria-pressed',String(selected));
      }
      updateLibrarySearchResults();
      if(!state.data.capabilities?.guest) {
        viewSave=viewSave.then(()=>{
          if(state.view===view)return api('/api/settings',{method:'PATCH',body:{view}});
        }).catch(error=>toast(error.message));
      }
    } else if(action==='batch-toggle'){
      state.batchSelecting=!state.batchSelecting;state.selected.clear();focusManagedAction(action);
    } else if(action==='batch-select-all'){
      main.querySelectorAll('.asset-select,.asset-select-table').forEach(input=>state.selected.add(input.value));focusManagedAction(action);
    } else if(['batch-favorite','batch-archive','batch-restore','batch-trash'].includes(action)){
      if(!state.selected.size)throw new Error('请先选择资产。');
      target.disabled=true;
      await changeAssetSelection([...state.selected],({'batch-favorite':'favorite','batch-archive':'archived','batch-restore':'active','batch-trash':'trash'})[action],false,toast);
    } else if(action==='theme'){
      const previous=state.data.settings?.theme==='dark'?'dark':'light';
      const applyTheme=theme=>{
        state.data.settings.theme=theme;
        document.body.classList.toggle('dark',theme==='dark');
        if(main.contains(target))target.textContent=theme==='dark'?'切换浅色':'切换深色';
      };
      const next=previous==='dark'?'light':'dark';
      applyTheme(next);
      if(!state.data.capabilities?.guest){
        target.disabled=true;
        try{await api('/api/settings',{method:'PATCH',body:{theme:next}});}
        catch(error){applyTheme(previous);throw error;}
      }
    } else if(action==='retry'){
      showDialog(`${dialogHead('重试处理')}<div class="dialog-body"><p class="small muted">如果网页无法读取，可以补充正文后重试。</p><form id="retry-form" class="form-grid"><input type="hidden" name="id" value="${esc(id)}"><div class="field"><label for="retry-text">补充正文（可选）</label><textarea id="retry-text" name="text"></textarea></div><div class="form-error" role="alert"></div><div class="form-actions"><button class="button button-secondary" data-action="close-dialog" type="button">取消</button><button class="button button-primary" type="submit">重试</button></div></form></div>`);
    } else if(action==='pause-job' || action==='resume-job'){
      if(state.data.capabilities?.guest)return;
      const pause=action==='pause-job';
      await save(`/api/jobs/${encodeURIComponent(id)}/${pause?'pause':'retry'}`,'POST',{},pause?'任务已暂停':'任务已继续');
    } else if(action==='cancel-job'){
      await save(`/api/jobs/${encodeURIComponent(id)}/cancel`,'POST',{},'任务已取消');
    } else if(action==='diff-view'){
      state.diffView=target.dataset.value;document.querySelectorAll('.diff').forEach(el=>el.classList.toggle('single',state.diffView==='single'));document.querySelectorAll('[data-action="diff-view"]').forEach(el=>el.classList.toggle('active',el.dataset.value===state.diffView));
    } else if(action==='update-proposal'){
      const draft=proposedDraft();const result=await api(`/api/proposals/${encodeURIComponent(state.currentProposal.proposal.id)}/preview`,{method:'POST',body:{draft,decisions:{},fields:{}}});
      state.currentProposal.proposal.draft=draft;state.currentProposal.diff=result.diff;state.currentProposal.sourceDiff=result.sourceDiff;drawProposal(state.currentProposal);toast('差异已更新，请确认改动选择');
    } else if(action==='approve'||action==='reject'||action==='preview-proposal'){
      const p=state.currentProposal?.proposal;const body={draft:p.draft,decisions:proposalDecisions(),fields:proposalFields()};
      if(action==='preview-proposal'){const result=await api(`/api/proposals/${encodeURIComponent(p.id)}/preview`,{method:'POST',body});$('#proposal-preview').innerHTML=`<h3>最终内容预览</h3><div class="prose">${esc(result.draft?.body||'')}</div>`;}
      else {await save(`/api/proposals/${encodeURIComponent(p.id)}/${action}`,'POST',body,action==='approve'?'提案已批准':'提案已拒绝');drawer.close();}
    } else if(action==='new-collection'){
      collectionForm();
    } else if(action==='edit-collection'){
      collectionForm((state.data.collections||[]).find(c=>c.id===id));
    } else if(action==='delete-collection'){
      const collection=(state.data.collections||[]).find(c=>c.id===id);
      showDialog(`${dialogHead('删除合集')}<div class="dialog-body"><p>删除“${esc(collection?.name)}”后，资产仍保留在仓库。子合集将移到当前合集的上级。</p><div class="form-actions"><button class="button button-secondary" data-action="close-dialog">取消</button><button class="button button-danger" data-action="confirm-delete-collection" data-id="${esc(id)}">删除合集</button></div></div>`);
    } else if(action==='confirm-delete-collection'){
      await save(`/api/collections/${encodeURIComponent(id)}`,'DELETE',undefined,'合集已删除');dialog.close();
    } else if(action==='collection'){
      openCollection(id);
    } else if(action==='import'){
      showDialog(`${dialogHead('导入资产')}<div class="dialog-body"><form id="import-form" class="form-grid"><div class="field"><label for="import-file">选择 JSON 或 Markdown 文件</label><input id="import-file" type="file" accept=".json,.md,.markdown,text/markdown,application/json" required></div><label class="small"><input type="checkbox" name="replace"> 使用 JSON 备份覆盖恢复整个空间</label><p class="muted small">不勾选时将添加文件中的内容。覆盖恢复会替换当前数据。</p><div class="form-error" role="alert"></div><div class="form-actions"><button class="button button-secondary" type="button" data-action="close-dialog">取消</button><button class="button button-primary" type="submit">继续</button></div></form></div>`);
    } else if(action==='confirm-restore'){
      if(!pendingImport)throw new Error('请重新选择备份文件。');await save('/api/import','POST',pendingImport,'备份已恢复');pendingImport=null;dialog.close();
    } else if(action==='reindex'){
      let indexed=0;let result;
      do {result=await api('/api/index',{method:'POST',body:{}});indexed+=result.updated||0;} while(result.remaining>0&&result.updated>0);
      await refresh();render();toast(`已更新 ${indexed} 项索引${result.remaining?`，剩余 ${result.remaining} 项`:''}`);
    } else if(action==='compose-add'){
      if(composed.length>=32)throw new Error('一个组合最多 32 项资产。');
      if(!composed.includes(id))composed.push(id);
      renderComposer();
      $('#compose-search')?.focus({preventScroll:true});
    } else if(action==='compose-new'){
      if(composed.length){
        const summary='清空当前编排，从空白组合开始。已保存的组合仍可打开。';
        showDialog(`${dialogHead('新建组合')}<div class="dialog-body"><p>${summary}</p><div class="form-actions"><button type="button" class="button button-secondary" data-action="close-dialog">取消</button><button type="button" class="button button-primary" data-action="compose-reset">开始新组合</button></div></div>`);
      }else $('#compose-search')?.focus();
    } else if(action==='compose-reset'){
      composed=[];composeValues=Object.create(null);composeQuery='';dialog.close();render();$('#compose-search')?.focus();
    } else if(action==='compose-up'||action==='compose-down'||action==='compose-remove'){
      const i=Number(target.dataset.index);
      let destination=i;
      if(action==='compose-remove')composed.splice(i,1);
      else {
        const j=i+(action==='compose-up'?-1:1);
        if(j>=0&&j<composed.length){[composed[i],composed[j]]=[composed[j],composed[i]];destination=j;}
      }
      renderComposer();
      ($(`.compose-item[data-index="${destination}"] button:not(:disabled)`)||$('#compose-search'))?.focus({preventScroll:true});
    } else if(action==='load-composition'){
      const composition=(state.data.compositions||[]).find(x=>x.id===id);composed=[...(composition.assetIds||[])];composeValues=Object.assign(Object.create(null),composition.values);renderComposer();toast('已打开组合');
    } else if(action==='copy-composition'){
      const result=getComposerPreview(composerContext());if(!result.output||result.missing.length||result.unavailable.length)return;await copyText(result.output,toast);
    } else if(action==='save-composition'){
      if(!composed.length)throw new Error('请先添加资产。');showDialog(`${dialogHead('保存组合')}<div class="dialog-body"><form id="composition-form" class="form-grid"><div class="field"><label for="composition-title">组合名称</label><input id="composition-title" name="title" required></div><label class="small"><input type="checkbox" name="saveAsTemplate"> 同时保存为新模板</label><div class="form-error" role="alert"></div><div class="form-actions"><button class="button button-secondary" data-action="close-dialog" type="button">取消</button><button class="button button-primary" type="submit">保存</button></div></form></div>`);
    }
  }catch(error){toast(error.message);}finally{finish?.();if(target.isConnected)target.disabled=false;}
});
document.addEventListener('input',event=>{
  if(event.target.id==='connection-url')updateModelForm(event.target.form);
  if(event.target.id==='directory-search'){
    directoryFilters[state.page].query=event.target.value;
    updateDirectoryResults();
  }
  if(event.target.id==='article-search'){
    articleQuery=event.target.value;
    management.articles.selected.clear();
    updateArticleResults();
  }
  if(event.target.classList.contains('proposal-input')){
    const approve=$('[data-action="approve"]',drawer);if(approve)approve.disabled=true;
    const preview=$('[data-action="preview-proposal"]',drawer);if(preview)preview.disabled=true;
  } else if(event.target.id==='global-search'){
    if(!event.isComposing)scheduleSearch(event.target,'global');
  } else if(event.target.id==='library-search'){
    if(!event.isComposing)scheduleSearch(event.target,'library');
  } else if(event.target.id==='compose-search'){
    composeQuery=event.target.value;
    $('#compose-assets').innerHTML=renderComposerAssets(composerContext());
  } else if(event.target.classList.contains('compose-variable')){
    composeValues[event.target.dataset.name]=event.target.value;
    updateComposerPreview();
  }
});

const editedForms = new WeakSet();
for(const eventType of ['input','change']) {
  main.addEventListener(eventType,event=>{
    const form=event.target.closest('form');
    if(form)editedForms.add(form);
  });
}
main.addEventListener('reset',event=>editedForms.delete(event.target));

document.addEventListener('change',event=>{
  if(event.target.id==='connection-provider')updateModelForm(event.target.form,true);
  if(event.target.id==='connection-url')updateModelForm(event.target.form,false,true);
  if(event.target.id==='connection-key')void discoverConnectionModels(event.target.form);
  if(event.target.matches('.review-checkbox'))updateReviewSelection();
  if(event.target.id==='review-source-filter')location.hash='#review'+(event.target.value?'?source='+encodeURIComponent(event.target.value):'');
  if(event.target.id==='directory-tags'){
    directoryFilters.websites.tag=event.target.value;
    updateDirectoryResults();
  }
  if(event.target.id==='asset-prompt-source'){
    $('#asset-prompt-content',drawer).innerHTML=drawAssetPrompt(state.currentAsset,event.target.value);
    updateReadingProgress();
  }
  if(event.target.id==='asset-type'){
    const prompt=promptTypes.includes(event.target.value);
    $('#asset-details-field',dialog).hidden=!prompt;
    $('#asset-body-label',dialog).textContent=prompt?'Prompt':'正文';
  }
  if(event.target.id==='bulk-format'){
    const links=event.target.value==='links';
    $('#bulk-content-label').textContent=links?'链接列表':'标题与正文';
    $('#bulk-help').textContent=links?'每行一个链接，每次最多 12 条。':'每条以「# 标题」开始，正文写在下一行。每次最多 40 条。';
    $('#bulk-content').placeholder=links?'https://example.com/article':'# 第一篇标题\n第一篇正文\n\n# 第二篇标题\n第二篇正文';
  }
  if(event.target.matches('.asset-select,.asset-select-table,.article-select,.managed-checkbox')){
    const page=event.target.dataset.selection || (event.target.matches('.article-select')?'articles':'library');
    const selected=page==='library'?state.selected:management[page].selected;
    if(event.target.checked)selected.add(event.target.value);else selected.delete(event.target.value);
    syncManagedSelection(page);
  }
  else if(event.target.id==='image-filter'){state.imageOnly=event.target.value==='image';state.selected.clear();render();}
  else if(['type-filter','status-filter','category-filter','tag-filter','sort-filter'].includes(event.target.id)){
    const key=({'type-filter':'type','status-filter':'status','category-filter':'category','tag-filter':'tag','sort-filter':'sort'})[event.target.id];
    state[key]=event.target.value;
    state.selected.clear();
    if(key==='status'&&state.query.trim()){
      state.libraryResults=null;
      updateLibrarySearchResults();
      scheduleSearch($('#library-search',main),'library');
    }else updateLibrarySearchResults();
  }
  else if(event.target.id==='library-columns'){
    const count=Number(event.target.value);
    if (![3,4,5,6].includes(count)) return;
    libraryColumns=count;
    try { localStorage.setItem('promptspace-library-columns',String(count)); } catch {}
    resizeMasonry();
  }
  else if(event.target.id==='density-filter'){
    const toast=toastFor(event.target);
    const density=event.target.value;event.target.disabled=true;
    if(state.data.capabilities?.guest){state.data.settings.density=density;document.body.classList.toggle('compact',density==='compact');render();}
    else saveAndRender('/api/settings','PATCH',{density},density==='compact'?'已切换紧凑密度':'已切换舒适密度',toast).catch(error=>{toast(error.message);render();});
  }
  else if(event.target.id==='search-mode'){state.searchMode=event.target.value;$('#global-search').dispatchEvent(new Event('input',{bubbles:true}));}
});
let draggedIndex=null;
document.addEventListener('dragstart',event=>{const item=event.target.closest('.compose-item');if(item){draggedIndex=Number(item.dataset.index);event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',String(draggedIndex));}});
document.addEventListener('dragover',event=>{if(draggedIndex!==null&&event.target.closest('.compose-item'))event.preventDefault();});
document.addEventListener('drop',event=>{const item=event.target.closest('.compose-item');if(!item||draggedIndex===null)return;event.preventDefault();const destination=Number(item.dataset.index);const [moved]=composed.splice(draggedIndex,1);composed.splice(destination,0,moved);draggedIndex=null;renderComposer();});
document.addEventListener('dragend',()=>{draggedIndex=null;});
document.addEventListener('keydown',event=>{
  if(event.isComposing)return;
  if(event.key==='Escape' && searchDialog.open && searchDialog.contains(event.target)){
    event.preventDefault();
    searchDialog.close();
    return;
  }
  if(state.data?.settings?.shortcuts!==false&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openSearch();}
  if(searchDialog.open&&event.target.id==='global-search'&&event.key==='ArrowDown') {event.preventDefault();$('.search-result')?.focus();}
  else if(searchDialog.open&&event.target.matches('.search-result')&&['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();const items=[...document.querySelectorAll('.search-result')];const next=items.indexOf(event.target)+(event.key==='ArrowDown'?1:-1);(items[next]||$('#global-search')).focus();}
  if(event.key==='Escape')setMobileMenu(false);
});
window.addEventListener('hashchange',routeChanged);
searchDialog.addEventListener('close',()=>{if(!searchDialog.open)cancelSearch('global');});
drawer.addEventListener('close',()=>{
  const article=articleRoute&&findArticle(articleRoute.id);
  assistant.setContext(article?{type:'article',id:article.id,label:assetDisplayTitle(article)}:null);
});
$('.search-trigger kbd').textContent=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘ K':'Ctrl K';
document.addEventListener('click',event=>{
  if(!event.target.closest('.guest-signin')||!location.hash)return;
  try{sessionStorage.setItem('promptspace-return-route',location.hash);}catch{}
});
async function openWorkspace() {
  try {
    if(!await refresh())return;
    if(!state.data.capabilities?.guest){
      try{
        const route=sessionStorage.getItem('promptspace-return-route');
        sessionStorage.removeItem('promptspace-return-route');
        if(!location.hash&&route?.startsWith('#'))history.replaceState(null,'',route);
      }catch{}
    }
    render();
    document.body.dataset.workspaceReady='';
    openRouteTarget();
    void teaching.initialize({autoStart:true});
  } catch(error) {
    main.innerHTML=`<div class="stack"><p class="alert error" role="alert">暂时无法打开空间。 ${esc(error.message)}</p>
      <div><button class="button button-secondary" type="button" data-action="retry-workspace">重试</button></div></div>`;
  }
}
void openWorkspace();
let lastWorkspaceCheck=0;
function canRefreshPage(route, revision) {
  return route===location.hash && revision!==state.data.revision &&
    !document.querySelector('dialog[open]') && !teaching.active &&
    !document.activeElement?.closest('#main :is(input,textarea,select,button,a,summary,[contenteditable]),#visual-gallery') &&
    !management[state.page]?.selecting && !state.batchSelecting &&
    ![...main.querySelectorAll('form')].some(form=>editedForms.has(form)||form.dataset.busy);
}

async function checkNavigationWorkspace(route, sequence) {
  try {
    const {revision} = await api('/api/workspace-revision');
    if (sequence !== navigationSequence || route !== location.hash) return;
    if (revision !== state.data.revision) await refresh({broadcast:false});
    if (sequence !== navigationSequence || route !== location.hash || renderedWorkspaceRevision === state.data.revision) return;
    pendingNavigationRefresh = {route};
    applyNavigationRefresh();
  } catch {} // Keep the last available view when the network is unavailable.
}

function applyNavigationRefresh() {
  if (!pendingNavigationRefresh) return;
  const {route} = pendingNavigationRefresh;
  if (route !== location.hash || renderedWorkspaceRevision === state.data.revision) {
    pendingNavigationRefresh = undefined;
  } else if (!$('.image-lightbox[open]') && canRefreshPage(route, renderedWorkspaceRevision)) {
    pendingNavigationRefresh = undefined;
    render();
  }
}

for (const surface of [dialog,drawer,searchDialog]) surface.addEventListener('close',applyNavigationRefresh);
main.addEventListener('focusout',()=>{ if (pendingNavigationRefresh) requestAnimationFrame(applyNavigationRefresh); });

function syncWorkspaceOnReturn(){
  if(!state.data?.capabilities?.hosted||document.hidden||Date.now()-lastWorkspaceCheck<2500)return;
  lastWorkspaceCheck=Date.now();
  const route=location.hash;
  const revision=state.data.revision;
  refresh().then(applied=>{
    if(applied && !$('.image-lightbox[open]') && canRefreshPage(route,revision))render();
  }).catch(()=>{});
}
window.addEventListener('focus',syncWorkspaceOnReturn);
document.addEventListener('visibilitychange',syncWorkspaceOnReturn);
let checkingVisualLibrary = false;
setInterval(async () => {
  if (!state.data || state.data.capabilities?.guest || state.page !== 'explore' || document.hidden ||
      checkingVisualLibrary || pendingAssetIds.size) return;
  checkingVisualLibrary = true;
  try {
    const {revision} = await api('/api/workspace-revision');
    if (revision !== state.data.revision) await refresh({broadcast:false});
  } catch {} finally {
    checkingVisualLibrary = false;
  }
}, 15000);
let processingJob=false;
setInterval(async()=>{
  if(!state.data||(state.data.jobs||[]).every(j=>!['queued','running'].includes(j.state)))return;
  if(state.data.capabilities?.chat&&state.data.settings?.allowAI&&!processingJob&&(state.data.jobs||[]).some(j=>j.state==='queued')){
    processingJob=true;api('/api/jobs/process',{method:'POST',body:{}}).catch(()=>{}).finally(()=>{processingJob=false;});
  }
  try {
    const route=location.hash;
    const revision=state.data.revision;
    const applied=await refresh();
    if(applied&&!articleRoute&&['capture','review','articles'].includes(state.page)&&canRefreshPage(route,revision))render();
  }catch{}
},5000);
