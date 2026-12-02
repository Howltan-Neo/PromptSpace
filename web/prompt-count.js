const formatter = new Intl.NumberFormat('zh-CN');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const workspaces = new Map();
const rebound = .22;
const reboundDuration = 240;
const smootherstep = t => t ** 3 * (t * (t * 6 - 15) + 10);

let view;
let frame = 0;

export function promptCountMarkup(count, refreshing = false) {
  if (!Number.isSafeInteger(count) || count < 0) return '';
  const total = formatter.format(count);
  return `<section class="hero-prompt-count" aria-labelledby="prompt-count-title"${refreshing ? ' data-refreshing' : ''}>
    <div class="prompt-count-heading">
      <h2 id="prompt-count-title">已收录资产</h2>
      <button type="button" class="prompt-count-refresh" data-action="refresh-asset-count" aria-label="刷新资产统计" title="刷新资产统计"${refreshing ? ' aria-disabled="true"' : ''}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M20 4v5h-5M20 9a8 8 0 1 0 .1 5"/>
        </svg>
      </button>
    </div>
    <span id="prompt-count" class="prompt-count-digits" style="--count-length:${total.length}" aria-hidden="true">${total}</span>
    <output class="prompt-count-total" aria-live="polite" aria-atomic="true">已收录 ${total} 项资产</output>
    <span class="prompt-count-status" role="status">${refreshing ? '正在刷新资产统计' : ''}</span>
    <dl class="prompt-count-breakdown" aria-label="工作区统计" hidden></dl>
  </section>`;
}

function positionAt(motion, now) {
  const elapsed = Math.max(0, now - motion.start);
  if (elapsed >= motion.duration + motion.returnTime) return motion.to;
  if (elapsed >= motion.duration) {
    return motion.to + rebound * (1 - smootherstep((elapsed - motion.duration) / motion.returnTime));
  }
  const progress = smootherstep(elapsed / motion.duration);
  return motion.from + (motion.to + (motion.returnTime ? rebound : 0) - motion.from) * progress;
}

function makeColumns(digits, width) {
  const columns = [];
  const fragment = document.createDocumentFragment();
  for (let index = width - 1; index >= 0; index--) {
    const window = document.createElement('span');
    window.className = 'prompt-count-window';
    const reel = document.createElement('span');
    reel.className = 'prompt-count-reel';
    const current = document.createElement('span');
    const next = document.createElement('span');
    reel.append(current, next);
    window.append(reel);
    fragment.append(window);
    columns.push({place: 10 ** index, reel, current, next});
    if (index > 0 && index % 3 === 0) {
      const separator = document.createElement('span');
      separator.className = 'prompt-count-separator';
      separator.textContent = ',';
      fragment.append(separator);
      columns.at(-1).separator = separator;
    }
  }

  digits.style.setProperty('--count-length', formatter.format(10 ** (width - 1)).length);
  digits.replaceChildren(fragment);
  return columns;
}

function renderPosition(position, peeking) {
  const whole = Math.floor(position);
  const fraction = position - whole;
  for (const {place, reel, current, next, separator} of view.columns) {
    const quotient = Math.floor(whole / place);
    const rolling = fraction > 0 && (place === 1 || (!peeking && whole % place === place - 1));
    const digit = quotient || place === 1 ? String(quotient % 10) : '';
    const following = rolling ? String((quotient + 1) % 10) : '';
    if (current.textContent !== digit) current.textContent = digit;
    if (next.textContent !== following) next.textContent = following;
    const offset = rolling ? `translateY(${-50 * fraction}%)` : '';
    if (reel.style.transform !== offset) reel.style.transform = offset;
    if (separator) separator.style.visibility = digit ? 'visible' : 'hidden';
  }
}

function showBreakdown(moving) {
  const {breakdown, desiredTypes, state} = view;
  const previous = state.shownTypes;
  if (!moving) state.shownTypes = desiredTypes;
  const visible = state.shownTypes?.items.length > 0;
  const contents = visible ? state.shownTypes : desiredTypes;
  if (view.renderedTypes !== contents.key) {
    const fragment = document.createDocumentFragment();
    for (const [label, number] of contents.items) {
      const item = document.createElement('div');
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      term.textContent = label;
      value.textContent = formatter.format(number);
      item.append(term, value);
      fragment.append(item);
    }
    breakdown.replaceChildren(fragment);
    breakdown.hidden = contents.items.length === 0;
    view.renderedTypes = contents.key;
  }
  breakdown.toggleAttribute('data-visible', visible);
  if (!visible) breakdown.removeAttribute('data-enter');
  else if (!moving && !previous?.items.length && !reducedMotion.matches) breakdown.setAttribute('data-enter', '');
}

function draw(now) {
  frame = 0;
  if (!view?.panel.isConnected) return;
  const {state, digits} = view;
  const motion = state.motion;
  const moving = motion && !reducedMotion.matches && now - motion.start < motion.duration + motion.returnTime;
  const position = moving ? positionAt(motion, now) : state.target;
  const width = String(moving ? Math.max(Math.floor(motion.from), motion.to) : state.target).length;
  if (view.columns.length !== width) view.columns = makeColumns(digits, width);
  const peeking = moving && motion.returnTime && position >= motion.to;
  renderPosition(position, peeking);

  if (moving) {
    showBreakdown(true);
    frame = requestAnimationFrame(draw);
  } else {
    state.motion = null;
    digits.dataset.value = String(state.target);
    showBreakdown(false);
  }
}

export function mountPromptCount(panel, count, workspace, breakdown = [], {replay = false} = {}) {
  if (!panel || !Number.isSafeInteger(count) || count < 0) {
    cancelAnimationFrame(frame);
    if (view) view.state.motion = null;
    view = undefined;
    return;
  }

  const now = performance.now();
  const existing = workspaces.get(workspace);
  const state = existing ?? {target: Math.max(0, count - 20), motion: null, shownTypes: null};
  if (!existing) workspaces.set(workspace, state);

  const changed = state.target !== count;
  const newPanel = view?.panel !== panel;
  const typeKey = JSON.stringify(breakdown);
  if (!changed && !replay && !newPanel && view.state === state && view.desiredTypes.key === typeKey) return;

  if (view?.state !== state) {
    if (view) view.state.motion = null;
  }
  if (newPanel || view.state !== state) {
    view = {
      panel,
      digits: panel.querySelector('#prompt-count'),
      total: panel.querySelector('.prompt-count-total'),
      breakdown: panel.querySelector('.prompt-count-breakdown'),
      state,
      columns: [],
    };
  }
  view.desiredTypes = {key: typeKey, items: breakdown};
  if (changed || replay) {
    const from = replay ? Math.max(0, count - 20) : state.motion ? positionAt(state.motion, now) : state.target;
    const distance = Math.abs(count - from);
    state.target = count;
    state.motion = null;
    // Very large integers can lack enough fractional precision for the reel offsets.
    if (distance && !reducedMotion.matches && Math.max(from, count) < 2 ** 42) {
      const duration = existing && !replay
        ? Math.min(1300, 290 + 110 * Math.sqrt(distance))
        : Math.min(1050, 360 + 155 * Math.sqrt(distance));
      state.motion = {from, to: count, start: now, duration, returnTime: count > from ? reboundDuration : 0};
    }
  }

  const total = `已收录 ${formatter.format(count)} 项资产`;
  if (view.total.textContent !== total) view.total.textContent = total;
  view.digits.dataset.target = String(count);
  delete view.digits.dataset.value;
  cancelAnimationFrame(frame);
  draw(now);
}
