const notificationTypes = {
  approval: { label: '等待授权', priority: 4, icon: '!' },
  failure: { label: '任务异常', priority: 3, icon: '×' },
  reply: { label: '新回复', priority: 2, icon: '↗' },
  completion: { label: '任务完成', priority: 1, icon: '✓' },
};

function highestNotification(notifications) {
  return notifications.reduce((best, item) => {
    if (!item?.id || !Object.hasOwn(notificationTypes, item.type) || !item.title) return best;
    return !best || notificationTypes[item.type].priority > notificationTypes[best.type].priority ? item : best;
  }, null);
}

const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
const icon = '<img src="/brand/agent.svg" alt="" width="28" height="28" draggable="false">';
const closeIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><use href="#i-close"/></svg>';
const positionKey = 'promptspace-agent-position';
const edge = 16;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * The host owns the panel content, snapshot, notification reads and all routing.
 * Supply a new snapshot through update() whenever those states change.
 */
export function mountAgentLauncher({ panelContent, panelElement, actions, initialState = {}, host = document.body }) {
  const externalPanel = panelElement instanceof HTMLElement;
  if ((!externalPanel && (!(panelContent instanceof HTMLElement) || panelContent.isConnected)) ||
      (externalPanel && !panelElement.id) ||
      typeof actions?.openPanel !== 'function' || typeof actions?.closePanel !== 'function' ||
      typeof actions?.openNotification !== 'function') {
    throw new TypeError('Agent requires a host panel and actions.');
  }
  if (document.querySelector('.ps-agent')) throw new Error('Agent launcher is already mounted.');
  const root = document.createElement('div');
  root.className = 'ps-agent';
  root.innerHTML = `
    <div class="ps-agent-dock">
      <button type="button" class="ps-agent-trigger" aria-controls="ps-agent-panel" aria-expanded="false" data-teach-target="assistant-launcher"
        aria-description="可拖动。使用方向键移动，Home 恢复默认位置。" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home">
        ${icon}<span class="ps-agent-progress" aria-hidden="true"></span>
        <span class="ps-agent-unread" aria-hidden="true" hidden></span>
        <span class="ps-agent-flags" aria-hidden="true">
          <span class="ps-agent-approval" hidden>!</span>
          <span class="ps-agent-failure" hidden>×</span>
          <span class="ps-agent-completion" hidden>✓</span>
        </span>
      </button>
      <span class="ps-agent-tooltip" aria-hidden="true">AI 助手 · 可拖动</span>
      <section class="ps-agent-bubble" aria-labelledby="ps-agent-notice-title" hidden inert>
        <span class="ps-agent-notice-icon" aria-hidden="true"></span>
        <div class="ps-agent-notice-copy">
          <span class="ps-agent-notice-type"></span>
          <h3 id="ps-agent-notice-title"></h3>
          <p class="ps-agent-notice-body"></p>
          <div class="ps-agent-notice-actions"></div>
        </div>
        <button type="button" class="ps-agent-close ps-agent-notice-close" aria-label="关闭提示">${closeIcon}</button>
      </section>
    </div>
    <aside id="ps-agent-panel" class="ps-agent-panel" aria-labelledby="ps-agent-panel-title" inert>
      <header class="ps-agent-panel-head">
        <span class="ps-agent-panel-icon">${icon}</span>
        <h2 id="ps-agent-panel-title" tabindex="-1">AI 助手</h2>
        <button type="button" class="ps-agent-close ps-agent-panel-close" aria-label="关闭 AI 助手">${closeIcon}</button>
      </header>
      <div class="ps-agent-panel-body"></div>
    </aside>
    <span class="ps-agent-live" role="status"></span>`;
  const find = selector => root.querySelector(selector);
  const dock = find('.ps-agent-dock');
  const trigger = find('.ps-agent-trigger');
  const unreadBadge = find('.ps-agent-unread');
  const approvalBadge = find('.ps-agent-approval');
  const failureBadge = find('.ps-agent-failure');
  const completionBadge = find('.ps-agent-completion');
  const ownPanel = find('.ps-agent-panel');
  const panel = externalPanel ? panelElement : ownPanel;
  const heading = find('#ps-agent-panel-title');
  const bubble = find('.ps-agent-bubble');
  const bubbleActions = find('.ps-agent-notice-actions');
  const bubbleText = find('.ps-agent-notice-body');
  const bubbleTitle = find('#ps-agent-notice-title');
  const bubbleType = find('.ps-agent-notice-type');
  const bubbleIcon = find('.ps-agent-notice-icon');
  const live = find('.ps-agent-live');
  if (externalPanel) {
    ownPanel.remove();
    root.dataset.externalPanel = '';
    trigger.setAttribute('aria-controls', panel.id);
    panel.classList.add('ps-agent-linked-panel');
  } else {
    find('.ps-agent-panel-body').append(panelContent);
  }

  const events = new AbortController();
  const on = (node, type, listener) => node.addEventListener(type, listener, { signal: events.signal });

  let panelOpen = false;
  let openRequestedFromTrigger = false;
  let activeNotice;
  const dismissedIds = new Set();
  let noticeSignature;
  let bubbleTimer;
  let completionTimer;
  let completed = 0;
  let initialized = false;
  let position;
  let gesture;
  let ignoreClick = false;
  try {
    const saved = JSON.parse(localStorage.getItem(positionKey));
    if (Array.isArray(saved) && saved.length === 2 && saved.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) position = saved;
  } catch {}

  function measureDock() {
    const {clientWidth, clientHeight} = document.documentElement;
    return {
      width: clientWidth, height: clientHeight, size: dock.offsetWidth,
      maxLeft: Math.max(edge, clientWidth - dock.offsetWidth - edge),
      maxTop: Math.max(edge, clientHeight - dock.offsetHeight - edge),
    };
  }

  function placeDock(bounds = measureDock()) {
    if (!position || !bounds.size) return;
    const [x, y] = position;
    const left = Math.round(edge + x * (bounds.maxLeft - edge));
    const top = Math.round(edge + y * (bounds.maxTop - edge));
    const noticeWidth = Math.min(326, bounds.width - edge * 2);
    const below = top < (bounds.height - bounds.size) / 2;
    const noticeLeft = clamp(left + bounds.size - noticeWidth, edge, bounds.width - edge - noticeWidth) - left;
    const noticeSpace = below ? bounds.height - top - bounds.size : top;
    dock.dataset.positioned = '';
    dock.toggleAttribute('data-notice-below', below);
    dock.toggleAttribute('data-tooltip-right', left < (bounds.width - bounds.size) / 2);
    dock.style.setProperty('--ps-agent-float-left', `${left}px`);
    dock.style.setProperty('--ps-agent-float-top', `${top}px`);
    dock.style.setProperty('--ps-agent-notice-left', `${noticeLeft}px`);
    dock.style.setProperty('--ps-agent-notice-width', `${noticeWidth}px`);
    dock.style.setProperty('--ps-agent-notice-space', `${Math.max(0, noticeSpace - edge - 12)}px`);
  }

  function moveDock(left, top) {
    const bounds = measureDock();
    position = [clamp((left - edge) / Math.max(1, bounds.maxLeft - edge), 0, 1),
      clamp((top - edge) / Math.max(1, bounds.maxTop - edge), 0, 1)];
    placeDock(bounds);
  }

  function savePosition() {
    try {
      if (position) localStorage.setItem(positionKey, JSON.stringify(position));
      else localStorage.removeItem(positionKey);
    } catch {}
  }

  function dismissNotice(reason) {
    if (bubble.hidden) return;
    const focusWasInside = bubble.contains(document.activeElement);
    const { id } = activeNotice;
    dismissedIds.add(id);
    bubble.inert = true;
    bubble.hidden = true;
    clearTimeout(bubbleTimer);
    if (focusWasInside) trigger.focus({ preventScroll: true });
    if (reason === 'user') actions.dismissNotification?.(id);
  }

  function scheduleNotice() {
    clearTimeout(bubbleTimer);
    if (bubble.hidden || bubble.matches(':hover, :focus-within')) return;
    if (activeNotice.type === 'reply' || activeNotice.type === 'completion') {
      bubbleTimer = setTimeout(() => dismissNotice('timeout'), 5000);
    }
  }

  function updateNotice(notice) {
    const show = !!notice && !panelOpen && !dismissedIds.has(notice.id);
    const signature = show ? JSON.stringify([notice.id, notice.type, notice.title, notice.body, notice.actions]) : '';
    const changed = noticeSignature !== signature;
    const becameVisible = show && bubble.hidden;
    const focused = document.activeElement;
    const hadFocus = bubble.contains(focused);
    const focusedAction = hadFocus ? focused.dataset.noticeAction : undefined;
    activeNotice = notice;
    bubble.inert = !show;
    if (!show) {
      bubble.hidden = true;
      clearTimeout(bubbleTimer);
      if (hadFocus && !panelOpen) trigger.focus({ preventScroll: true });
      return;
    }
    if (changed) {
      noticeSignature = signature;
      bubble.dataset.kind = notice.type;
      const style = notificationTypes[notice.type];
      bubbleTitle.textContent = notice.title;
      bubbleText.textContent = notice.body || '';
      bubbleText.hidden = !notice.body;
      bubbleType.textContent = style.label;
      bubbleIcon.textContent = style.icon;
      const buttons = (notice.actions || []).filter(action => typeof action.id === 'string' && action.label).map(action => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.noticeAction = action.id;
        button.textContent = action.label;
        return button;
      });
      bubbleActions.replaceChildren(...buttons);
      bubbleActions.hidden = buttons.length === 0;
      if (focusedAction !== undefined) {
        (buttons.find(button => button.dataset.noticeAction === focusedAction) ||
          find('.ps-agent-notice-close')).focus({ preventScroll: true });
      }
    }
    bubble.hidden = false;
    if (changed || becameVisible) scheduleNotice();
  }

  function update(state) {
    const running = count(state.runningTaskCount);
    const unread = count(state.unreadMessageCount);
    const approvals = count(state.pendingApprovalCount);
    const failures = count(state.failedTaskCount);
    const nextCompleted = count(state.completedTaskCount);
    const nextOpen = state.panelOpen === true;
    const closingWithFocus = panelOpen && !nextOpen && panel.contains(document.activeElement);
    const openingWithFocus = !panelOpen && nextOpen &&
      (openRequestedFromTrigger || dock.contains(document.activeElement));
    panelOpen = nextOpen;
    openRequestedFromTrigger = false;
    root.dataset.open = String(panelOpen);
    root.dataset.working = String(state.isGenerating === true || running > 0);
    root.dataset.attention = approvals ? 'approval' : failures ? 'failure' : '';
    trigger.setAttribute('aria-expanded', String(panelOpen));
    if (!externalPanel) panel.inert = !panelOpen;
    dock.inert = panelOpen;
    if (!panelOpen) placeDock();
    unreadBadge.hidden = unread === 0;
    unreadBadge.textContent = unread > 99 ? '99+' : String(unread);
    approvalBadge.hidden = approvals === 0;
    failureBadge.hidden = failures === 0;
    const notifications = state.notifications ?? [];
    for (const id of dismissedIds) {
      if (!notifications.some(item => item?.id === id)) dismissedIds.delete(id);
    }
    const notice = highestNotification(notifications.filter(item => !dismissedIds.has(item?.id)));
    const summary = [
      state.isGenerating === true && '正在回复',
      running > 0 && `${running} 个任务正在处理`,
      unread > 0 && `${unread} 条未读通知`,
      approvals > 0 && `${approvals} 项等待授权`,
      failures > 0 && `${failures} 个任务异常`,
    ].filter(Boolean);
    if (initialized && nextCompleted > completed) {
      summary.push('任务已完成');
      completionBadge.hidden = false;
      clearTimeout(completionTimer);
      completionTimer = setTimeout(() => { completionBadge.hidden = true; }, 1800);
    }
    completed = nextCompleted;
    initialized = true;
    trigger.setAttribute('aria-label', [panelOpen ? 'AI 助手' : '打开 AI 助手', ...summary].join('，'));
    const announcement = [summary.join('，'), !panelOpen && notice && !dismissedIds.has(notice.id) && notice.title].filter(Boolean).join('。');
    if (live.textContent !== announcement) live.textContent = announcement;
    updateNotice(notice);
    if (!externalPanel && openingWithFocus) {
      heading.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (root.isConnected && panelOpen && (focused === document.body || dock.contains(focused))) {
          heading.focus({ preventScroll: true });
        }
      });
    }
    if (closingWithFocus) trigger.focus({ preventScroll: true });
  }

  on(trigger, 'pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    const {left, top} = dock.getBoundingClientRect();
    gesture = {id: event.pointerId, x: event.clientX, y: event.clientY, left, top, moved: false};
    ignoreClick = false;
    trigger.setPointerCapture(event.pointerId);
  });
  on(trigger, 'pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 6) return;
    gesture.moved = true;
    dock.dataset.dragging = '';
    moveDock(gesture.left + dx, gesture.top + dy);
  });
  function finishDrag(event) {
    if (gesture?.id !== event.pointerId) return;
    ignoreClick = gesture.moved;
    if (gesture.moved) savePosition();
    delete dock.dataset.dragging;
    gesture = undefined;
  }
  on(trigger, 'pointerup', finishDrag);
  on(trigger, 'pointercancel', finishDrag);
  on(trigger, 'lostpointercapture', finishDrag);
  const directions = {ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1]};
  on(trigger, 'keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = directions[event.key];
    if (event.key === 'Home') {
      position = undefined;
      delete dock.dataset.positioned;
      delete dock.dataset.noticeBelow;
      delete dock.dataset.tooltipRight;
    } else if (direction) {
      const {left, top} = dock.getBoundingClientRect();
      const distance = event.shiftKey ? 60 : 18;
      moveDock(left + direction[0] * distance, top + direction[1] * distance);
    } else return;
    event.preventDefault();
    savePosition();
  });
  on(window, 'resize', () => placeDock());
  on(trigger, 'click', event => {
    if (event.detail && ignoreClick) { ignoreClick = false; return; }
    openRequestedFromTrigger = true;
    actions.openPanel();
  });
  if (!externalPanel) on(find('.ps-agent-panel-close'), 'click', () => actions.closePanel());
  on(find('.ps-agent-notice-close'), 'click', () => dismissNotice('user'));
  on(bubbleActions, 'click', event => {
    const button = event.target.closest('button[data-notice-action]');
    if (!button || !activeNotice) return;
    openRequestedFromTrigger = true;
    actions.openNotification(activeNotice.id, button.dataset.noticeAction);
  });
  on(bubble, 'focusin', () => clearTimeout(bubbleTimer));
  on(bubble, 'pointerenter', () => clearTimeout(bubbleTimer));
  on(bubble, 'focusout', () => queueMicrotask(scheduleNotice));
  on(bubble, 'pointerleave', scheduleNotice);
  function handleEscape(event) {
    if (event.defaultPrevented || event.key !== 'Escape') return;
    if (panelOpen) {
      actions.closePanel();
      if (externalPanel && !panelOpen) trigger.focus({ preventScroll: true });
    }
    else if (!bubble.hidden) dismissNotice('user');
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  on(root, 'keydown', handleEscape);
  if (externalPanel) on(panel, 'keydown', handleEscape);
  host.append(root);
  update(initialState);
  return {
    update,
    destroy() {
      clearTimeout(bubbleTimer);
      clearTimeout(completionTimer);
      events.abort();
      bubble.hidden = true;
      if (externalPanel) panel.classList.remove('ps-agent-linked-panel');
      else panelContent.remove();
      root.remove();
    },
  };
}
