import { assetCoverSource, isAnimatedCover } from './cover-media.js';
import { assetDisplayTitle } from './asset-detail.js';

const mounts = new WeakMap();
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function galleryItems(assets, coverFiles) {
  return (assets ?? []).filter(asset => asset?.status === 'active' && assetCoverSource(asset.cover))
    .sort((a,b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.id.localeCompare(b.id))
    .map(asset => ({
      id: asset.id, title: assetDisplayTitle(asset), summary: asset.summary || '',
      cover: assetCoverSource(asset.cover), animated: isAnimatedCover(asset.cover, coverFiles), demo: Boolean(asset.demo),
    }));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function control(label, symbol) {
  const button = element('button', 'gallery-control', symbol);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  return button;
}

export function mountGallery(host, assets, coverFiles) {
  if (!(host instanceof Element)) return;
  const items = galleryItems(assets, coverFiles);
  const previousMount = mounts.get(host);
  const signature = JSON.stringify(items);
  if (previousMount?.signature === signature) return;
  const focused = host.contains(document.activeElement);
  const selection = previousMount?.selection();
  previousMount?.cleanup();
  host.replaceChildren();
  host.hidden = items.length === 0;
  if (!items.length) {
    mounts.delete(host);
    return;
  }

  const controller = new AbortController();
  const signal = controller.signal;
  const heading = element('div', 'visual-gallery-heading');
  const title = element('h2', 'visual-gallery-title', '视觉灵感');
  const navigation = element('div', 'visual-gallery-controls');
  const previous = control('上一张图片', '‹');
  const next = control('下一张图片', '›');
  const counter = element('span', 'visual-gallery-counter');
  counter.setAttribute('aria-live', 'polite');
  navigation.append(previous, counter, next);
  navigation.hidden = items.length < 2;
  heading.append(title, navigation);

  const track = element('div', 'visual-gallery-track');
  track.setAttribute('role', 'region');
  track.setAttribute('aria-label', '视觉资产，左右方向键切换');
  track.tabIndex = 0;
  const cards = items.map((asset, index) => {
    const card = element('article', 'visual-gallery-slide');
    const button = element('button', 'visual-gallery-open');
    button.type = 'button';
    button.dataset.action = 'open-asset';
    button.dataset.id = asset.id;
    button.setAttribute('aria-label', `查看详情 ${asset.title || '视觉资产'}`);
    const frame = element('div', 'visual-gallery-image');
    const img = element('img', 'visual-gallery-img');
    img.alt = '';
    img.loading = 'lazy';
    if (index > 0) img.fetchPriority = 'low';
    img.decoding = 'async';
    img.src = asset.cover;
    frame.append(img);
    if (asset.animated) frame.append(element('span', 'animated-cover-badge', '动图'));
    const information = element('div', 'visual-gallery-information');
    const assetTitle = element('h3', 'visual-gallery-asset-title', asset.title || '未命名资产');
    const summary = element('p', 'visual-gallery-summary', asset.summary || '');
    information.append(assetTitle);
    if (asset.summary) information.append(summary);
    if (asset.demo) information.append(element('span', 'visual-gallery-demo', '示例'));
    card.append(frame, information, button);
    return card;
  });
  track.append(...cards);
  host.append(heading, track);

  let current = 0;
  let frame = 0;
  const cardPosition = card => card.getBoundingClientRect().left - track.getBoundingClientRect().left + track.scrollLeft;
  const showPosition = index => {
    if ((index === 0 && document.activeElement === previous) ||
        (index === cards.length - 1 && document.activeElement === next)) track.focus({ preventScroll: true });
    previous.disabled = index === 0;
    next.disabled = index === cards.length - 1;
    counter.textContent = `${index + 1} / ${cards.length}`;
  };
  const update = () => {
    const position = track.scrollLeft;
    current = cards.reduce((closest, card, index) =>
      Math.abs(cardPosition(card) - position) < Math.abs(cardPosition(cards[closest]) - position) ? index : closest, 0);
    showPosition(current);
  };
  const move = index => {
    const target = Math.max(0, Math.min(cards.length - 1, index));
    track.scrollTo({ left: cardPosition(cards[target]), behavior: reducedMotion() ? 'auto' : 'smooth' });
    current = target;
    showPosition(target);
  };
  previous.addEventListener('click', () => move(current - 1), { signal });
  next.addEventListener('click', () => move(current + 1), { signal });
  track.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(current + (event.key === 'ArrowRight' ? 1 : -1));
  }, { signal });
  track.addEventListener('scroll', () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(update);
  }, { passive: true, signal });
  const observer = new ResizeObserver(() => {
    if (!host.isConnected) {
      controller.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      return;
    }
    update();
  });
  observer.observe(track);
  const selected = items.findIndex(item => item.id === selection?.id);
  current = selected < 0 ? Math.min(selection?.index ?? 0, items.length - 1) : selected;
  track.scrollLeft = cardPosition(cards[current]);
  showPosition(current);
  if (focused) track.focus({ preventScroll: true });
  mounts.set(host, {
    signature,
    selection: () => ({id: items[current].id, index: current}),
    cleanup: () => { controller.abort(); observer.disconnect(); cancelAnimationFrame(frame); },
  });
}

let lightbox;
let lightboxImage;
let lightboxTitle;
let lightboxSummary;
let lightboxPosition;
let lightboxPrevious;
let lightboxNext;
let lightboxClose;
let lightboxItems = [];
let lightboxIndex = 0;
let lightboxTrigger = null;

function createLightbox() {
  if (lightbox) return;
  lightbox = element('dialog', 'image-lightbox');
  lightbox.setAttribute('aria-label', '图片预览');
  const panel = element('div', 'image-lightbox-panel');
  const top = element('div', 'image-lightbox-top');
  lightboxPosition = element('span', 'image-lightbox-position');
  lightboxPosition.setAttribute('aria-live', 'polite');
  lightboxClose = control('关闭图片预览', '×');
  top.append(lightboxPosition, lightboxClose);
  const stage = element('div', 'image-lightbox-stage');
  lightboxPrevious = control('上一张图片', '‹');
  lightboxPrevious.classList.add('image-lightbox-previous');
  lightboxImage = element('img', 'image-lightbox-img');
  lightboxNext = control('下一张图片', '›');
  lightboxNext.classList.add('image-lightbox-next');
  stage.append(lightboxPrevious, lightboxImage, lightboxNext);
  const caption = element('div', 'image-lightbox-caption');
  lightboxTitle = element('h2', 'image-lightbox-title');
  lightboxSummary = element('p', 'image-lightbox-summary');
  caption.append(lightboxTitle, lightboxSummary);
  panel.append(top, stage, caption);
  lightbox.append(panel);
  document.body.append(lightbox);

  lightboxClose.addEventListener('click', () => lightbox.close());
  lightboxPrevious.addEventListener('click', () => showLightboxImage(lightboxIndex - 1));
  lightboxNext.addEventListener('click', () => showLightboxImage(lightboxIndex + 1));
  lightbox.addEventListener('click', event => { if (event.target === lightbox) lightbox.close(); });
  lightbox.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    showLightboxImage(lightboxIndex + (event.key === 'ArrowRight' ? 1 : -1));
  });
  lightbox.addEventListener('close', () => {
    if (lightboxTrigger instanceof HTMLElement && lightboxTrigger.isConnected) lightboxTrigger.focus();
    lightboxTrigger = null;
  });
}

function showLightboxImage(index) {
  lightboxIndex = Math.max(0, Math.min(lightboxItems.length - 1, index));
  const asset = lightboxItems[lightboxIndex];
  lightboxImage.src = assetCoverSource(asset.cover);
  const title = assetDisplayTitle(asset);
  lightboxImage.alt = title || '视觉资产';
  lightboxTitle.textContent = title || '未命名资产';
  lightboxSummary.textContent = asset.summary || '';
  lightboxSummary.hidden = !asset.summary;
  lightboxPosition.textContent = `${lightboxIndex + 1} / ${lightboxItems.length}`;
  const multiple = lightboxItems.length > 1;
  lightboxPrevious.hidden = !multiple;
  lightboxNext.hidden = !multiple;
  if ((lightboxIndex === 0 && document.activeElement === lightboxPrevious) ||
      (lightboxIndex === lightboxItems.length - 1 && document.activeElement === lightboxNext)) {
    (lightboxIndex === 0 && multiple ? lightboxNext : multiple ? lightboxPrevious : lightboxClose).focus();
  }
  lightboxPrevious.disabled = lightboxIndex === 0;
  lightboxNext.disabled = lightboxIndex === lightboxItems.length - 1;
}

export function openLightbox(assets, index = 0, trigger = document.activeElement) {
  const source = Array.isArray(assets) ? assets : [];
  const selected = source[Math.max(0, Math.min(source.length - 1, Number(index) || 0))];
  const items = source.filter(asset => assetCoverSource(asset?.cover));
  if (!items.length) return;
  createLightbox();
  lightboxItems = items;
  lightboxTrigger = trigger;
  showLightboxImage(Math.max(0, items.indexOf(selected)));
  if (!lightbox.open) lightbox.showModal();
  lightboxClose.focus();
}
