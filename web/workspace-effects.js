const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pageProgress = document.querySelector('#reading-progress');
const drawer = document.querySelector('#drawer');
const drawerContent = document.querySelector('#drawer-content');
const drawerScroll = document.querySelector('#drawer-scroll');
const detailProgress = document.querySelector('#detail-reading-progress');
const toastElement = document.querySelector('#toast');
const toastText = document.querySelector('#toast-text');
const toastAction = document.querySelector('#toast-action');
let scrollFrame = 0;
let toastTimer;
let toastExit;
let toastActionHandler;
let toastDeadline;
let toastRemaining;
let previousPage;
let pageAnimation;
let lastInteraction = 'pointer';
const toastLayers = new WeakMap();
let recentToastAnchor;
let visibleToastAnchor;
let toastFrame;
let toastScrollIntent = 0;

addEventListener('pointerdown', () => { lastInteraction = 'pointer'; }, { passive: true });
addEventListener('keydown', () => { lastInteraction = 'keyboard'; });
for (const eventName of ['wheel','touchmove']) {
  addEventListener(eventName,()=>{ toastScrollIntent++; },{passive:true});
}
addEventListener('keydown',event=>{
  if (['PageUp','PageDown','Home','End','ArrowUp','ArrowDown'].includes(event.key)) toastScrollIntent++;
});

function captureToastAnchor(control) {
  if (!(control instanceof Element) || control===document.body || toastElement.contains(control)) return null;
  const layer = control.closest('dialog');
  return {control, rect:control.getBoundingClientRect(), layer, opener:layer && toastLayers.get(layer),
    route:location.hash, scrollIntent:toastScrollIntent, width:innerWidth, height:innerHeight, at:performance.now()};
}

export function rememberToastOrigin(layer) {
  toastLayers.set(layer,recentToastAnchor?.route===location.hash && performance.now()-recentToastAnchor.at<1500
    ? recentToastAnchor : captureToastAnchor(document.activeElement));
}

export function toastFor(control) {
  const anchor = captureToastAnchor(control);
  return (message, options) => showToast(message,{...options,anchor});
}

for (const eventName of ['click','submit','change','drop']) {
  document.addEventListener(eventName,event=>{
    if (!(event.target instanceof Element) || toastElement.contains(event.target)) return;
    const target=event.submitter || event.target.closest('button, a, input, select, textarea, summary, [data-action], [data-studio-action]');
    if (target) recentToastAnchor=captureToastAnchor(target);
  },true);
}

function toastAnchorRect(anchor) {
  if (!anchor || anchor.route!==location.hash) return null;
  if (anchor.layer && !anchor.layer.open) return toastAnchorRect(anchor.opener);
  if (anchor.control.isConnected) return anchor.control.getBoundingClientRect();
  if (anchor.scrollIntent===toastScrollIntent && anchor.width===innerWidth && anchor.height===innerHeight) return anchor.rect;
  return null;
}

function positionToast() {
  if (toastElement.hidden) return;
  const viewport=window.visualViewport;
  const left=viewport?.offsetLeft ?? 0, top=viewport?.offsetTop ?? 0;
  const width=Math.min(viewport?.width ?? innerWidth,document.documentElement.clientWidth);
  const height=viewport?.height ?? innerHeight;
  const margin=12, gap=10, right=left+width, bottom=top+height;
  toastElement.style.setProperty('--toast-view-width',`${width}px`);
  toastElement.style.setProperty('--toast-view-height',`${height}px`);
  const box=toastElement.getBoundingClientRect();
  const rect=toastAnchorRect(visibleToastAnchor);
  const visible=rect && rect.width && rect.height && rect.bottom>top && rect.top<bottom && rect.right>left && rect.left<right;
  let x=left+width/2, y=top+height*.28-box.height/2;
  if (visible) {
    x=rect.left+rect.width/2;
    const below=bottom-margin-rect.bottom-gap, above=rect.top-gap-top-margin;
    y=below>=box.height || below>=above ? rect.bottom+gap : rect.top-gap-box.height;
  }
  toastElement.style.setProperty('--toast-left',`${Math.max(left+margin,Math.min(right-margin-box.width,x-box.width/2))}px`);
  toastElement.style.setProperty('--toast-top',`${Math.max(top+margin,Math.min(bottom-margin-box.height,y))}px`);
}

function queueToastPosition() {
  if (toastElement.hidden || toastFrame) return;
  toastFrame=requestAnimationFrame(()=>{ toastFrame=0; positionToast(); });
}

addEventListener('resize',queueToastPosition);
addEventListener('scroll',queueToastPosition,true);
addEventListener('hashchange',queueToastPosition);
window.visualViewport?.addEventListener('resize',queueToastPosition);
window.visualViewport?.addEventListener('scroll',queueToastPosition);

function scrollRange(scroller) {
  return Math.max(0, scroller.scrollHeight - scroller.clientHeight);
}

function setProgress(indicator, scroller) {
  const range = scrollRange(scroller);
  const fraction = range > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / range)) : 0;
  indicator.parentElement.hidden = range <= 0;
  indicator.style.setProperty('--reading-progress', String(fraction));
  indicator.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
}

function bindReadingControl(indicator, scroller) {
  function scrollTo(top) {
    scroller.scrollTo({top, behavior:'instant'});
  }

  function scrollFromPointer(event) {
    const {top, height} = indicator.getBoundingClientRect();
    const thumbHeight = indicator.firstElementChild.offsetHeight;
    const offset = event.clientY - top - thumbHeight / 2;
    const fraction = Math.min(1, Math.max(0, offset / Math.max(1, height - thumbHeight)));
    scrollTo(fraction * scrollRange(scroller));
  }

  indicator.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    indicator.setPointerCapture(event.pointerId);
    indicator.focus({preventScroll:true});
    scrollFromPointer(event);
  });
  function drag(event) {
    if (event.isPrimary && indicator.hasPointerCapture(event.pointerId)) scrollFromPointer(event);
  }
  indicator.addEventListener('pointermove', drag);
  indicator.addEventListener('pointerup', drag);
  indicator.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const pageStep = scroller.clientHeight * .9;
    const top = scroller.scrollTop;
    const positions = {
      ArrowUp: top - 48, ArrowDown: top + 48,
      PageUp: top - pageStep, PageDown: top + pageStep,
      Home: 0, End: scrollRange(scroller),
    };
    if (!Object.hasOwn(positions,event.key)) return;
    event.preventDefault();
    scrollTo(positions[event.key]);
  });
  indicator.parentElement.querySelector('.reading-to-top').addEventListener('click', () => scrollTo(0));
}

export function updateReadingProgress() {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    setProgress(pageProgress, document.scrollingElement);
    scrollFrame = 0;
  });
}

function updateDetailProgress() {
  setProgress(detailProgress, drawerScroll);
}

bindReadingControl(pageProgress, document.scrollingElement);
bindReadingControl(detailProgress, drawerScroll);
drawerScroll.addEventListener('scroll', updateDetailProgress, {passive:true});

addEventListener('scroll', updateReadingProgress, {passive:true});
addEventListener('resize', updateReadingProgress, {passive:true});
if (globalThis.ResizeObserver) {
  new ResizeObserver(updateReadingProgress).observe(document.body);
  const detailObserver = new ResizeObserver(updateDetailProgress);
  detailObserver.observe(drawer);
  detailObserver.observe(drawerContent);
}

export function beginControlAction(control) {
  if (!control) return () => {};
  const disabled = control.getAttribute('aria-disabled');
  control.dataset.pending = '';
  control.setAttribute('aria-disabled', 'true');
  const status = document.createElement('span');
  status.className = 'control-action-status';
  status.setAttribute('role', 'status');
  control.after(status);
  const label = control.getAttribute('aria-label') || control.textContent.trim();
  const timer = setTimeout(() => {
    control.dataset.pending = 'waiting';
    status.textContent = label ? label + '，正在处理' : '正在处理';
  }, 240);
  return () => {
    clearTimeout(timer);
    delete control.dataset.pending;
    if (disabled === null) control.removeAttribute('aria-disabled');
    else control.setAttribute('aria-disabled', disabled);
    status.remove();
  };
}

function hideToast() {
  clearTimeout(toastTimer);
  toastElement.classList.remove('show');
  toastExit = setTimeout(() => {
    if (toastElement.hidePopover && toastElement.matches(':popover-open')) toastElement.hidePopover();
    toastElement.hidden = true;
    toastAction.hidden = true;
  }, 155);
}

function resumeToast() {
  clearTimeout(toastTimer);
  toastDeadline = Date.now() + toastRemaining;
  toastTimer = setTimeout(hideToast, toastRemaining);
}

function pauseToast() {
  clearTimeout(toastTimer);
  toastRemaining = Math.max(400, toastDeadline - Date.now());
}

toastElement.addEventListener('pointerenter', pauseToast);
toastElement.addEventListener('pointerleave', () => { if (!toastElement.contains(document.activeElement)) resumeToast(); });
toastElement.addEventListener('focusin', pauseToast);
toastElement.addEventListener('focusout', () => { if (!toastElement.matches(':hover')) resumeToast(); });
toastAction.addEventListener('click', async () => {
  if (typeof toastActionHandler !== 'function' || toastAction.disabled) return;
  const handle = toastActionHandler;
  const anchor=visibleToastAnchor;
  toastAction.disabled = true;
  try { await handle(); } catch (error) { showToast(error.message,{anchor}); }
});

export function showToast(message, { actionLabel = '', onAction = null, duration, anchor } = {}) {
  clearTimeout(toastExit);
  visibleToastAnchor=anchor===undefined ? (recentToastAnchor?.route===location.hash && performance.now()-recentToastAnchor.at<4000
    ? recentToastAnchor : captureToastAnchor(document.activeElement)) : anchor;
  toastElement.hidden = false;
  if (toastElement.showPopover && !toastElement.matches(':popover-open')) toastElement.showPopover();
  toastText.textContent = message;
  toastAction.hidden = !actionLabel;
  toastAction.disabled = false;
  toastAction.textContent = actionLabel;
  toastActionHandler = onAction;
  toastRemaining = duration ?? (actionLabel ? 6500 : 3200);
  positionToast();
  toastElement.classList.add('show');
  resumeToast();
}

export function transitionPage(element, name) {
  if (previousPage === undefined) { previousPage = name; return; }
  if (name === previousPage) return;
  previousPage = name;
  pageAnimation?.cancel();
  if (reducedMotion.matches || lastInteraction === 'keyboard') return;
  pageAnimation = element.animate?.(
    [{opacity:.94},{opacity:1}],
    {duration:140,easing:'cubic-bezier(.2,.75,.27,1)'},
  );
}

export function attachFileDrop(zone, input) {
  if (!zone || !input) return;
  const hint = zone.querySelector('.drop-hint');
  function showFiles() {
    const files = [...input.files];
    hint.textContent = !files.length ? '可拖放图片、Markdown 或其他支持的附件' :
      files.length === 1 ? files[0].name : '已选择 ' + files.length + ' 个附件';
  }
  input.addEventListener('change', showFiles);
  zone.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    zone.classList.add('dragging');
  });
  zone.addEventListener('dragleave', event => {
    if (!zone.contains(event.relatedTarget)) zone.classList.remove('dragging');
  });
  zone.addEventListener('drop', event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    zone.classList.remove('dragging');
    input.files = event.dataTransfer.files;
    showFiles();
  });
}
