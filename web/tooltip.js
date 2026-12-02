const tooltip = document.querySelector('#control-tooltip');
const targetSelector = '[data-tooltip], .icon-button[aria-label], .gallery-control[aria-label], .segmented button[aria-label], .sidebar-bottom button[aria-label]';

let current;
let openAfter;
let closeAfter;
let priorDescription;

function anchorOf(target) {
  return target instanceof Element ? target.closest(targetSelector) : null;
}

function hide() {
  clearTimeout(openAfter);
  clearTimeout(closeAfter);
  if (!current) return;
  if (priorDescription === undefined) current.removeAttribute('aria-describedby');
  else if (priorDescription !== null) current.setAttribute('aria-describedby', priorDescription);
  if (tooltip.hidePopover && tooltip.matches(':popover-open')) tooltip.hidePopover();
  tooltip.hidden = true;
  current = null;
}

function show(anchor) {
  if (!anchor?.isConnected || anchor.hidden || anchor.disabled) return;
  if (anchor === current) return;
  hide();
  const name = anchor.getAttribute('data-tooltip') || anchor.getAttribute('aria-label');
  if (!name) return;
  current = anchor;
  tooltip.textContent = name;
  priorDescription = null;
  if (anchor.hasAttribute('data-tooltip') && name !== anchor.getAttribute('aria-label')) {
    priorDescription = anchor.getAttribute('aria-describedby') ?? undefined;
    anchor.setAttribute('aria-describedby', [priorDescription, tooltip.id].filter(Boolean).join(' '));
  }
  tooltip.hidden = false;
  if (tooltip.showPopover) tooltip.showPopover();
  else (anchor.closest('dialog[open]') || document.body).append(tooltip);
  const target = anchor.getBoundingClientRect();
  const box = tooltip.getBoundingClientRect();
  const top = target.top - box.height - 8 < 5 ? target.bottom + 8 : target.top - box.height - 8;
  const centered = target.left + (target.width - box.width) / 2;
  const left = Math.min(innerWidth - box.width - 8, Math.max(8, centered));
  tooltip.style.top = top + 'px';
  tooltip.style.left = left + 'px';
}

function dismissSoon() {
  clearTimeout(openAfter);
  clearTimeout(closeAfter);
  closeAfter = setTimeout(hide, 165);
}

document.addEventListener('pointerover', event => {
  if (event.pointerType === 'touch') return;
  const anchor = anchorOf(event.target);
  if (!anchor || anchor.contains(event.relatedTarget)) return;
  clearTimeout(openAfter);
  clearTimeout(closeAfter);
  openAfter = setTimeout(() => show(anchor), 350);
});

document.addEventListener('pointerout', event => {
  const anchor = anchorOf(event.target);
  if (anchor && !anchor.contains(event.relatedTarget) && !tooltip.contains(event.relatedTarget)) dismissSoon();
});

tooltip.addEventListener('pointerenter', () => clearTimeout(closeAfter));
tooltip.addEventListener('pointerleave', dismissSoon);
document.addEventListener('focusin', event => {
  const anchor = anchorOf(event.target);
  if (anchor?.matches(':focus-visible')) show(anchor);
});
document.addEventListener('focusout', event => {
  if (anchorOf(event.target) === current) hide();
});
document.addEventListener('pointerdown', event => {
  if (!tooltip.contains(event.target)) hide();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && current) {
    hide();
    event.preventDefault();
    event.stopPropagation();
  }
}, true);
window.addEventListener('resize', hide);
window.addEventListener('scroll', hide, { capture: true, passive: true });
