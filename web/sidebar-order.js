export function mountSidebarOrder({list, scrollArea, toggle, save, report}) {
  const rows = new Map();
  for (const link of Array.from(list.children)) {
    const name = link.textContent.trim();
    const row = document.createElement('div');
    row.className = 'sidebar-nav-row';
    row.dataset.route = link.dataset.page;
    const handle = document.createElement('span');
    handle.className = 'nav-drag-handle';
    handle.innerHTML = '<svg aria-hidden="true"><use href="#i-nav-grip"/></svg>';
    handle.setAttribute('aria-hidden','true');
    const arrows = document.createElement('div');
    arrows.className = 'nav-move-buttons';
    for (const [direction, label] of [[-1,'上移'],[1,'下移']]) {
      const button = document.createElement('button');
      button.className = 'nav-move';
      button.type = 'button';
      button.dataset.direction = String(direction);
      button.setAttribute('aria-label',label + name);
      button.innerHTML = direction < 0
        ? '<svg aria-hidden="true"><use href="#i-nav-move-up"/></svg>'
        : '<svg aria-hidden="true"><use href="#i-nav-move-down"/></svg>';
      arrows.append(button);
    }
    link.replaceWith(row);
    row.append(handle,link,arrows);
    rows.set(row.dataset.route,row);
  }
  const visibleRows = () => Array.from(list.children).filter(row => !row.querySelector('a').hidden);
  const readOrder = () => Array.from(list.children,row => row.dataset.route);
  let original;
  let drag;

  function showOrder(order) {
    const preferred = Array.isArray(order) ? order : [];
    for (const route of new Set([...preferred,...rows.keys()])) {
      const row = rows.get(route);
      if (row) list.append(row);
    }
    toggle.disabled = false;
  }

  toggle.addEventListener('click', async () => {
    if (!list.hasAttribute('data-ordering')) {
      original = readOrder().join(',');
      list.setAttribute('data-ordering','');
      toggle.setAttribute('aria-pressed','true');
      toggle.textContent = '完成';
      return;
    }
    toggle.disabled = true;
    try {
      const order = readOrder();
      if (order.join(',') !== original) await save(order);
      list.removeAttribute('data-ordering');
      toggle.setAttribute('aria-pressed','false');
      toggle.textContent = '排序';
    } catch (error) {
      report(error.message);
    } finally {
      toggle.disabled = false;
      toggle.focus({preventScroll:true});
    }
  });

  list.addEventListener('click', event => {
    const button = event.target.closest('.nav-move');
    if (!button || toggle.disabled) return;
    const row = button.closest('.sidebar-nav-row');
    const siblings = visibleRows();
    const direction = Number(button.dataset.direction);
    const target = siblings[siblings.indexOf(row) + direction];
    if (!target) return;
    list.insertBefore(row,direction < 0 ? target : target.nextElementSibling);
    button.focus({preventScroll:true});
    row.scrollIntoView({block:'nearest',inline:'nearest'});
  });

  function moveDraggedRow() {
    const before = visibleRows().find(row => {
      if (row === drag.row) return false;
      const rect = row.getBoundingClientRect();
      return drag.y < rect.top + rect.height / 2;
    }) ?? null;
    if (drag.row.nextElementSibling !== before) list.insertBefore(drag.row,before);
  }

  function scrollWhileDragging() {
    const {top,bottom} = scrollArea.getBoundingClientRect();
    const speed = Math.max(0,28 - (bottom - drag.y)) - Math.max(0,28 - (drag.y - top));
    if (speed) {
      const previous = scrollArea.scrollTop;
      scrollArea.scrollTop += Math.max(-14,Math.min(14,speed));
      if (scrollArea.scrollTop !== previous) moveDraggedRow();
    }
    drag.frame = requestAnimationFrame(scrollWhileDragging);
  }

  list.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.nav-drag-handle');
    if (!handle || toggle.disabled || !event.isPrimary || event.button !== 0 || drag) return;
    event.preventDefault();
    list.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId,row:handle.closest('.sidebar-nav-row'),y:event.clientY};
    drag.row.classList.add('dragging');
    drag.frame = requestAnimationFrame(scrollWhileDragging);
  });
  list.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    drag.y = event.clientY;
    moveDraggedRow();
  });
  list.addEventListener('lostpointercapture', event => {
    if (event.pointerId !== drag?.id) return;
    cancelAnimationFrame(drag.frame);
    drag.row.classList.remove('dragging');
    drag = undefined;
  });
  return {showOrder};
}
