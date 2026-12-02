import { categories, goals, helpRoute, lessonRoute, lessons, onboarding } from './teaching-content.js';
import { searchLessons } from './teaching-search.js';

export function mountTeaching({ api, getWorkspace, icon, escape, signInLink, openAssistant, previewAssistant, report }) {
  const detail = document.createElement('dialog');
  const welcome = document.createElement('dialog');
  const guide = document.createElement('section');
  detail.className = 'teach-detail';
  detail.setAttribute('aria-labelledby','teach-detail-title');
  welcome.className = 'teach-modal';
  welcome.setAttribute('aria-labelledby','teach-step-title');
  guide.className = 'teach-guide';
  guide.setAttribute('aria-labelledby','teach-step-title');
  guide.hidden = true;
  document.body.append(detail,welcome,guide);

  let progress, load, run, detailId, currentCategory = 'start', query = '', origin, target, observer, viewportFrame;
  let locateTimer, revealTarget, mountSequence = 0, busy = false;
  let sizes;
  let restorePreview;
  const visible = item => (item.minStage ?? 1) <= (getWorkspace()?.capabilities?.releaseStage ?? 3);
  const guest = () => getWorkspace()?.capabilities?.guest;
  const catalog = () => lessons.filter(visible);
  const byId = id => catalog().find(item => item.id === id);
  const categoryName = id => categories.find(([key]) => key === id)?.[1] ?? '';
  const button = (action, label, variant='secondary', attrs='') =>
    `<button class="button button-${variant}" type="button" data-teach="${action}" ${attrs}>${label}</button>`;
  const closeButton = action => `<button class="icon-button teach-close" type="button" data-teach="${action}" aria-label="关闭">${icon('close')}</button>`;
  const link = (href,label,variant='secondary') => `<a class="button button-${variant}" href="${escape(href)}">${label}</a>`;
  const stageSteps = () => onboarding.filter(visible);

  async function getProgress() {
    if (guest()) return;
    if (!load) {
      load = api('/api/onboarding',{signal:AbortSignal.timeout(6000)}).then(value => {
        progress = value;
        updateStart();
        return value;
      }).finally(() => { load = null; });
    }
    return load;
  }

  async function write(action, extra) {
    const value = await api('/api/onboarding',{method:'PATCH',body:{action,...extra},signal:AbortSignal.timeout(6000)});
    if (!progress || value.revision >= progress.revision) progress = value;
    updateStart();
    return value;
  }

  function track(action, tutorial) {
    if (!guest()) void write(action,{tutorial}).catch(() => {});
  }

  function startActions() {
    if (guest()) return `<a class="button button-secondary" href="${escape(signInLink())}" target="_top">登录后开始新手引导</a>`;
    if (!progress) return button('restart','查看新手引导');
    const waiting = ['paused','in_progress'].includes(progress.status);
    return `${waiting ? button('resume','继续新手引导','primary') : ''}
      ${button('restart',['new','legacy'].includes(progress.status) ? '开始新手引导' : '重新开始新手引导')}`;
  }

  function updateStart() {
    const host = document.querySelector('[data-teach-start]');
    if (!host) return;
    const focus = host.contains(document.activeElement) && document.activeElement.dataset.teach;
    if (host.dataset.status === progress?.status) return;
    host.dataset.status = progress?.status ?? '';
    host.innerHTML = startActions();
    if (focus) (host.querySelector(`[data-teach="${focus}"]`) ?? host.querySelector('button'))?.focus({preventScroll:true});
  }

  function categoryLinks() {
    return categories.filter(([, , , minStage]) => visible({minStage})).map(([id,label,symbol]) =>
      `<button type="button" data-teach="category" data-category="${id}" aria-pressed="${currentCategory===id && !query}">${icon(symbol)}<span>${label}</span></button>`).join('');
  }

  function rows(items, searching = false) {
    return `<ul class="teach-list">${items.map(item =>
      `<li><a href="${lessonRoute(item.id)}"><span><strong>${escape(item.title)}</strong><small>${escape(item.summary)}</small>
        ${searching ? `<small class="teach-category-name">${escape(categoryName(item.category))}</small>` : ''}</span>${icon('chevron')}</a></li>`).join('')}</ul>`;
  }

  function results() {
    const items = query ? searchLessons(catalog(),query,categoryName) : catalog().filter(item => item.category===currentCategory);
    const label = query ? `搜索结果（${items.length}）` : categoryName(currentCategory);
    return `<h3>${escape(label)}</h3>
      ${items.length ? rows(items,Boolean(query)) : '<p class="teach-empty">没有找到匹配的教程。试试更短的关键词，例如「收藏」「API Key」或「搜索」。</p>'}`;
  }

  function renderCenter() {
    return `<div class="teach-center">
      <header class="teach-header">
        <h2>充分使用 PromptSpace</h2>
        <p>从第一次收藏，到建立自己的 AI 知识工作流。</p>
        <label class="search-box teach-search">${icon('search')}<input id="teach-search" type="search"
          placeholder="搜索功能、操作方法或常见问题…" aria-label="搜索功能教学" maxlength="100" value="${escape(query)}"></label>
        <div class="teach-start">
          <span class="teach-start-icon">${icon('spark')}</span>
          <div><h3>从这里开始</h3><p>用几分钟了解收藏、搜索与整理资料的基本方法。</p></div>
          <div class="teach-start-actions" data-teach-start data-status="${progress?.status ?? ''}">${startActions()}</div>
        </div>
      </header>
      <div class="teach-directory">
        <nav class="teach-categories" aria-label="教学分类">${categoryLinks()}</nav>
        <section class="teach-results" aria-label="教程列表" aria-live="polite">${results()}</section>
      </div>
    </div>`;
  }

  function renderDetail(item) {
    const related = item.related.map(byId).filter(Boolean);
    const learned = progress?.completed.includes(item.id);
    const canVisit = !guest() || ['overview','find','tour'].includes(item.id);
    return `<header class="teach-detail-header">
      <span class="teach-path">功能教学 / ${escape(categoryName(item.category))}</span>${closeButton('detail-close')}
      <h2 id="teach-detail-title" tabindex="-1">${escape(item.title)}</h2>
      <p>${escape(item.summary)}</p></header>
      <div class="teach-detail-body">
        <dl class="teach-facts"><div><dt>在哪里找</dt><dd>${escape(item.place)}</dd></div>
          ${item.requires ? `<div><dt>开始前</dt><dd>${escape(item.requires)}</dd></div>` : ''}</dl>
        <div class="teach-detail-actions">
          ${item.practice && !guest() ? button('practice',learned ? '再次跟着页面练习' : '跟着页面练习','primary') : ''}
          ${item.id==='tour' ? startActions() : (canVisit ? link(item.route,'打开功能') : '')}
        </div>
        ${item.image ? `<figure class="teach-example"><img src="${escape(item.image.src)}" alt="${escape(item.image.alt)}" width="${item.image.width}" height="${item.image.height}"></figure>` : ''}
        <section><h3>操作步骤</h3><ol class="teach-instructions">${item.steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol></section>
        <section><h3>完成后</h3><p>${escape(item.result)}</p></section>
        ${item.trouble ? `<section><h3>遇到问题</h3><p>${escape(item.trouble)}</p></section>` : ''}
        ${related.length ? `<section><h3>相关教程</h3>${rows(related)}</section>` : ''}
      </div>`;
  }

  function syncDetail() {
    const id = location.hash.startsWith(helpRoute) ? new URLSearchParams(location.hash.split('?')[1]).get('lesson') : null;
    const item = byId(id);
    if (!item) {
      detailId = null;
      if (detail.open) detail.close();
      return;
    }
    if (detail.open && detailId===id) return;
    detailId = id;
    detail.innerHTML = renderDetail(item);
    detail.scrollTop = 0;
    if (!detail.open) detail.showModal();
    detail.querySelector('h2').focus({preventScroll:true});
    track('view',id);
  }

  function closeDetail(restoreFocus = true) {
    const previous = detailId;
    history.replaceState(history.state,'',helpRoute);
    syncDetail();
    if (restoreFocus) queueMicrotask(() => (document.querySelector(`.teach-list a[href="${lessonRoute(previous)}"]`) ??
      document.querySelector('#teach-search'))?.focus({preventScroll:true}));
  }

  function showOnboarding(step = 'welcome') {
    const steps = stageSteps();
    origin = document.activeElement;
    run = {kind:'onboarding',steps,index:Math.max(0,steps.findIndex(item=>item.id===step)),goal:progress?.goal};
    showStep();
  }

  function showPractice(item) {
    closeDetail(false);
    origin = document.querySelector('#main');
    run = {kind:'practice',item,steps:item.practice.map(([route,target,title,text, panel])=>({route,target,title,text,panel})),index:0};
    showStep();
  }

  function clearTarget() {
    if (target) {
      sizes?.unobserve(target);
      target.classList.remove('teach-target');
    }
    target = null;
  }

  function stopPositioning() {
    observer?.disconnect();
    observer = null;
    sizes?.disconnect();
    sizes = null;
    restorePreview?.();
    restorePreview = null;
    clearTimeout(locateTimer);
    cancelAnimationFrame(viewportFrame);
    viewportFrame = 0;
    clearTarget();
  }

  function waitForTarget() {
    clearTimeout(locateTimer);
    locateTimer = setTimeout(() => {
      if (!target && !guide.hidden) guide.querySelector('.teach-missing').hidden = false;
    },1200);
  }

  function stop({returnToCenter = false} = {}) {
    const previous = run;
    run = null;
    stopPositioning();
    if (welcome.open) welcome.close();
    guide.hidden = true;
    if (returnToCenter && previous?.kind==='practice') location.hash = lessonRoute(previous.item.id);
    else if (origin?.getClientRects().length) origin.focus({preventScroll:true});
    else if (document.activeElement===document.body || guide.contains(document.activeElement)) {
      document.querySelector('#main')?.focus({preventScroll:true});
    }
    origin = null;
  }

  function showStep() {
    const step = run.steps[run.index];
    const first = step.id==='welcome';
    const last = step.id==='finish';
    const total = run.steps.length;
    const modal = first || last;
    const panel = modal ? welcome : guide;
    const choices = goals.filter(visible);
    const goal = choices.find(item=>item.id===run.goal);
    stopPositioning();
    if (!modal && welcome.open) welcome.close();
    guide.hidden = modal;
    if (detail.open) closeDetail(false);
    panel.innerHTML = `<div class="teach-step-top">
      <span>${run.kind==='practice' ? '操作教学' : '新手引导'} · ${run.index+1} / ${total}</span>${closeButton('pause')}
    </div><progress max="${total}" value="${run.index+1}" aria-label="教学进度"></progress>
    <div class="teach-step-content">
      ${modal ? `<span class="teach-start-icon">${icon(last?'review':'spark')}</span>` : ''}
      <h2 id="teach-step-title" tabindex="-1">${escape(step.title)}</h2><p>${escape(step.text)}</p>
      ${first ? `<a class="teach-help-link" data-teach="visit-help" href="${helpRoute}">${icon('library')}设置 → 功能教学 ${icon('arrow')}</a>
        <p>以后遇到不会用的功能，可以到这里查操作指南，或重新开始引导。</p>
        <div class="teach-goals" role="group" aria-label="你想先做什么">
          <span>你想先做什么？<small> 可选</small></span>
          ${choices.map(item=>button('goal',item.title,'secondary',`data-goal="${item.id}" aria-pressed="${item.id===run.goal}"`)).join('')}
        </div>` : ''}
      ${step.id==='assistant' && !getWorkspace()?.capabilities?.chat ?
        '<p class="teach-note">发送消息前需要连接自己的模型。手动收藏和关键词搜索可以直接使用。</p>' : ''}
      ${step.flow ? `<ol class="teach-flow">${step.flow.map(label=>`<li>${label}</li>`).join('')}</ol>` : ''}
      ${last && goal ? `<p class="teach-note">想先「${goal.title}」？<a href="${lessonRoute(goal.lesson)}" data-teach="finish-link">查看对应教程</a></p>` : ''}
      ${last ? `<div class="teach-finish-links">
        <a href="#library" data-teach="finish-link">收藏第一条资源</a>
        ${visible({minStage:2}) ? '<button type="button" data-teach="finish-assistant">打开 AI 助手</button>' : ''}
        </div>` : ''}
      ${!modal && step.lesson ? `<a class="teach-help-link" href="${lessonRoute(step.lesson)}" data-teach="visit-lesson">查看详细教程 ${icon('arrow')}</a>` : ''}
      ${!modal ? '<p class="teach-missing" hidden>当前页面暂时找不到这个控件。你可以继续下一步，或打开教程查看步骤。</p>' : ''}
    </div>
    <div class="teach-step-actions">
      ${run.kind==='onboarding' ? button('skip','跳过','subtle') : ''}
      ${run.index>0 ? button('back','上一步','subtle') : ''}
      ${!first && !last && run.kind==='onboarding' ? button('pause','稍后继续','subtle') : ''}
      ${first ? button('pause','稍后继续','subtle') : ''}
      ${last ? button('finish-explore','开始探索','primary') :
        button('next',first?'开始引导':run.index===total-1?'完成练习':'下一步','primary')}
      ${last ? button('finish-help','功能教学','secondary') : ''}
    </div>
    <div class="teach-feedback" role="status"></div>`;
    const hiddenPanel = modal ? guide : welcome;
    hiddenPanel.replaceChildren();
    if (modal) {
      if (!welcome.open) welcome.showModal();
    } else {
      revealTarget = true;
      if (step.route!==location.hash) location.hash = step.route;
      if (step.panel==='assistant') restorePreview = previewAssistant();
      observer = new MutationObserver(records => {
        if (records.some(record => !guide.contains(record.target))) schedulePosition();
      });
      observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','inert','class','data-teach-target']});
      sizes = new ResizeObserver(schedulePosition);
      sizes.observe(guide);
      sizes.observe(document.querySelector('#main'));
      sizes.observe(document.querySelector('#assistant-panel'));
      waitForTarget();
      schedulePosition();
    }
    panel.querySelector('h2').focus({preventScroll:true});
  }

  function schedulePosition() {
    if (!guide.hidden && !viewportFrame) viewportFrame = requestAnimationFrame(placeGuide);
  }

  function placeGuide() {
    viewportFrame = 0;
    if (!run || guide.hidden) return;
    const step = run.steps[run.index];
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? document.documentElement.clientWidth;
    const height = viewport?.height ?? window.innerHeight;
    const inset = 14;
    const found = (location.hash===step.route && [...document.querySelectorAll(`[data-teach-target="${step.target}"]`)]
      .find(el => el.getClientRects().length && !el.closest('[inert],[hidden]') && getComputedStyle(el).visibility!=='hidden')) || null;
    if (found !== target) {
      clearTarget();
      if (found) {
        target = found;
        target.classList.add('teach-target');
        sizes?.observe(target);
        guide.querySelector('.teach-missing').hidden = true;
      } else waitForTarget();
    }
    let rect = target?.getBoundingClientRect();
    const barBottom = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    if (revealTarget && rect && (rect.top < Math.max(top,barBottom) || rect.bottom > top+height-inset ||
        rect.left < left || rect.right > left+width) &&
        !target.closest('.topbar,#assistant-panel,.ps-agent')) {
      target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      rect = target.getBoundingClientRect();
    }
    if (rect) revealTarget = false;
    const clamp = (value, min, max) => Math.max(min,Math.min(value,max));
    guide.style.width = Math.max(0,Math.min(364,width-inset*2))+'px';
    const w = guide.offsetWidth;
    const h = guide.scrollHeight;
    const right = left+width-inset;
    const bottom = top+height-inset;
    let x = right-w, y = bottom-h, maxHeight = height-inset*2;
    if (rect && rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right) {
      const gap = 12, centerX = clamp((rect.left+rect.right-w)/2,left+inset,right-w);
      const centerY = clamp((rect.top+rect.bottom-h)/2,top+inset,bottom-h);
      const candidates = [
        [centerX,rect.bottom+gap,bottom-rect.bottom-gap],
        [centerX,Math.max(top+inset,rect.top-gap-h),rect.top-gap-top-inset],
        [rect.left-gap-w,centerY,rect.left-gap>=left+inset+w ? maxHeight : 0],
        [rect.right+gap,centerY,rect.right+gap+w<=right ? maxHeight : 0],
      ];
      const fit = candidates.find(([, , space])=>space>=h) ??
        candidates.reduce((best,next)=>next[2]>best[2]?next:best);
      if (fit[2] >= 104) [x,y,maxHeight] = fit;
      else if (rect.top > top+height/2) y = top+inset;
    }
    guide.style.maxHeight = Math.max(0,maxHeight)+'px';
    guide.style.left = clamp(x,left+inset,right-w)+'px';
    guide.style.top = clamp(y,top+inset,bottom-guide.offsetHeight)+'px';
  }

  async function progressAction(action, extra = {}) {
    if (!progress) await getProgress();
    return write(action,{revision:progress.revision,...extra});
  }

  async function rememberExit(session, action) {
    if (session.kind==='practice' || !['new','in_progress','paused'].includes(progress?.status)) return;
    if (action==='skip') await progressAction('skip');
    else if (progress.status!=='paused') await progressAction('pause');
  }

  async function handleStep(action, control) {
    if (!run) return;
    const closing = ['pause','skip','visit-help','visit-lesson'].includes(action);
    const session = run;
    if (busy) {
      if (closing) {
        session.exit = action;
        stop();
        if (control?.hash) location.hash = control.hash;
      }
      return;
    }
    if (action==='goal') {
      run.goal = control.dataset.goal===run.goal ? null : control.dataset.goal;
      welcome.querySelectorAll('[data-goal]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.goal===run.goal)));
      return;
    }
    const practice = run.kind==='practice';
    const step = run.steps[run.index];
    busy = true;
    try {
      if (closing) {
        stop();
        if (action==='visit-help' || action==='visit-lesson') location.hash = control.hash;
        await rememberExit(session,action);
        return;
      }
      if (practice && action==='next' && run.index===run.steps.length-1) {
        await write('learn',{tutorial:run.item.id});
        if (run!==session) return;
        stop({returnToCenter:true});
        report('操作教学已完成');
        return;
      }
      if (action.startsWith('finish-')) {
        await progressAction('complete');
        if (run!==session) return;
        stop();
        location.hash = action==='finish-help' ? helpRoute : action==='finish-link' ? control.hash : '#explore';
        if (action==='finish-assistant') openAssistant();
        report('已完成新手引导');
        return;
      }
      const nextIndex = run.index + (action==='back' ? -1 : 1);
      const next = run.steps[nextIndex];
      if (!next) return;
      if (!practice) {
        if (step.id==='welcome' && action==='next') await progressAction('start',{goal:run.goal});
        if (run!==session) return;
        await progressAction('move',{step:next.id});
      }
      if (run!==session) return;
      run.index = nextIndex;
      showStep();
    } catch(error) {
      if (error.status===409) await getProgress().catch(()=>{});
      const feedback = (welcome.open ? welcome : guide).querySelector('.teach-feedback');
      if (run && feedback) feedback.textContent = `${error.message} 可以重试，或关闭后从设置继续。`;
      else report(error.message);
    } finally {
      if (session.exit) await rememberExit(session,session.exit).catch(error=>report(error.message));
      busy = false;
    }
  }

  async function start(mode) {
    if (guest() || busy || run) return;
    busy = true;
    try {
      await getProgress();
      showOnboarding(mode==='resume' ? progress.step : 'welcome');
    } catch (error) { report(error.message); }
    finally { busy = false; }
  }

  document.addEventListener('click',event => {
    const control = event.target.closest('[data-teach]');
    if (!control) return;
    const action = control.dataset.teach;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (action==='category') {
      currentCategory = control.dataset.category;
      query = '';
      document.querySelector('#teach-search').value = '';
      refreshResults();
    } else if (action==='detail-close') closeDetail();
    else if (action==='resume' || action==='restart') void start(action);
    else if (action==='practice' && byId(detailId)?.practice) showPractice(byId(detailId));
    else void handleStep(action,control);
  });

  function refreshResults() {
    document.querySelector('.teach-results').innerHTML = results();
    document.querySelectorAll('.teach-categories button').forEach(control =>
      control.setAttribute('aria-pressed',String(control.dataset.category===currentCategory && !query)));
  }

  document.addEventListener('input',event => {
    if (event.target.id!=='teach-search') return;
    query = event.target.value.trim();
    refreshResults();
  });
  detail.addEventListener('cancel',event=>{event.preventDefault();closeDetail();});
  welcome.addEventListener('cancel',event=>{event.preventDefault();void handleStep('pause');});
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && run && !guide.hidden && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      void handleStep('pause');
    }
  });
  document.addEventListener('scroll',schedulePosition,true);
  window.addEventListener('resize',schedulePosition);
  window.visualViewport?.addEventListener('resize',schedulePosition);
  window.visualViewport?.addEventListener('scroll',schedulePosition);
  document.addEventListener('promptspace:assistant-state',schedulePosition);

  return {
    renderCenter,
    afterRender() {
      const step = run?.steps[run.index];
      if (step?.route && location.hash!==step.route) void handleStep('pause');
      if (run) schedulePosition();
      syncDetail();
    },
    async initialize({autoStart = false} = {}) {
      const sequence = ++mountSequence;
      const value = await getProgress().catch(()=>null);
      if (!autoStart || sequence!==mountSequence || run || document.querySelector('dialog[open]')) return;
      if (['new','in_progress'].includes(value?.status)) showOnboarding(value.step);
    },
    get active() { return Boolean(run); },
  };
}
