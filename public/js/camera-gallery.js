import { cameraLayout, cameraPage } from './camera-layout.js';

const pinIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 4 4v2H6v-2l4-4zM12 15v6"/></svg>';
const arrow = direction => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (direction < 0 ? 'm14 6-6 6 6 6' : 'm10 6 6 6-6 6') + '"/></svg>';
const resizeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11v8h8m-8 0L19 5"/></svg>';

export function createCameraGallery(box) {
  const doc = box.ownerDocument;
  let tiles = new Map(), pins = [], page = 0, view = cameraPage([]);
  let width = 0, height = 0, toolbar = null;
  const sizes = new Map(), sideSizes = new Map();
  const inline = () => box.parentElement?.matches('.side-cams, .pip-body');
  const nav = doc.createElement('div');
  nav.className = 'camera-pages';
  nav.setAttribute('role', 'group');
  nav.setAttribute('aria-label', 'Camera pages');
  const previous = doc.createElement('button'), next = doc.createElement('button');
  const status = doc.createElement('span');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const sizeStatus = doc.createElement('span');
  sizeStatus.className = 'camera-size-status';
  sizeStatus.setAttribute('role', 'status');
  sizeStatus.setAttribute('aria-live', 'polite');
  for (const [button, direction, label] of [[previous, -1, 'Previous cameras'], [next, 1, 'Next cameras']]) {
    button.type = 'button'; button.className = 'camera-page';
    button.setAttribute('aria-label', label); button.title = label;
    button.innerHTML = arrow(direction);
    button.addEventListener('click', () => { page += direction; render(); });
  }
  nav.append(previous, status, next); box.append(nav, sizeStatus);
  box.addEventListener('click', event => event.stopPropagation());
  box.addEventListener('dblclick', event => event.stopPropagation());
  box.addEventListener('pointerdown', event => event.stopPropagation());

  function render() {
    view = cameraPage([...tiles.keys()], pins, page);
    pins = view.pins; page = view.page;
    box.classList.toggle('has-cameras', view.total > 0);
    box.style.setProperty('--camera-slots', view.slots || 1);
    const visible = new Map(view.entries.map(entry => [entry.id, entry]));
    for (const [id, tile] of tiles) {
      const entry = visible.get(id), button = tile.el.querySelector('.camera-pin');
      tile.el.hidden = !entry;
      if (!entry) continue;
      tile.el.style.order = view.slots - entry.slot;
      tile.el.classList.toggle('pinned', entry.pinned);
      const label = (entry.pinned ? 'Unpin ' : 'Pin ') + (tile.name || 'participant') + ' camera';
      button.setAttribute('aria-label', label); button.title = label;
      button.setAttribute('aria-pressed', String(entry.pinned));
      const resize = tile.el.querySelector('.camera-resize');
      resize.setAttribute('aria-label', 'Resize ' + (tile.name || 'participant') + ' camera');
      resize.title = 'Drag or use arrow keys to resize. Home and End set the limits. Press Enter to reset.';
      const sideWidth = sideSizes.get(id);
      if (sideWidth == null) tile.el.style.removeProperty?.('--camera-side-width');
      else tile.el.style.setProperty('--camera-side-width', sideWidth + 'px');
    }
    const layout = cameraLayout(width, height, view.entries, view.slots, sizes, toolbar);
    for (const tile of layout) Object.assign(tiles.get(tile.id).el.style, {
      width: tile.width + 'px', height: tile.height + 'px', left: tile.x + 'px', top: tile.y + 'px',
    });
    for (const [id, tile] of tiles) {
      if (!visible.has(id)) continue;
      const resize = tile.el.querySelector('.camera-resize');
      const max = limit();
      const actual = Math.round(tile.el.getBoundingClientRect().width);
      const preferred = (inline() ? sideSizes : sizes).get(id) ?? actual;
      resize.setAttribute('aria-valuemin', String(Math.min(max, 60)));
      resize.setAttribute('aria-valuemax', String(max));
      resize.setAttribute('aria-valuenow', String(Math.min(max, Math.max(60, Math.round(preferred)))));
      resize.setAttribute('aria-valuetext', `${actual} pixels wide`);
    }
    nav.hidden = view.total <= 4;
    previous.disabled = page === 0;
    next.disabled = page >= view.pages - 1;
    status.textContent = view.locked ? 'Unpin to browse' : (page + 1) + ' / ' + view.pages;
    if (layout.length) {
      nav.style.top = (layout[0].y + layout[0].height + 8) + 'px';
      nav.style.right = Math.min(12, width / 12) + 'px';
    }
  }

  function limit() { return Math.max(1, Math.round(inline() ? box.clientWidth - 16 : width)); }

  return {
    sync(nextTiles) {
      tiles = nextTiles;
      for (const id of sizes.keys()) if (!tiles.has(id)) sizes.delete(id);
      for (const id of sideSizes.keys()) if (!tiles.has(id)) sideSizes.delete(id);
      for (const [id, tile] of tiles) {
        if (tile.el.querySelector('.camera-pin')) continue;
        const button = doc.createElement('button');
        button.type = 'button'; button.className = 'camera-pin'; button.innerHTML = pinIcon;
        button.addEventListener('click', () => {
          const entry = view.entries.find(item => item.id === id);
          if (!entry) return;
          pins[entry.slot] = entry.pinned ? null : id;
          render();
        });
        const resize = doc.createElement('button');
        resize.type = 'button'; resize.className = 'camera-resize'; resize.innerHTML = resizeIcon;
        resize.setAttribute('role', 'slider');
        const currentSizes = () => inline() ? sideSizes : sizes;
        const change = value => {
          currentSizes().set(id, Math.min(limit(), Math.max(60, value)));
          render();
        };
        let drag;
        resize.addEventListener('pointerdown', e => {
          if (e.button !== 0) return;
          const w = tile.el.getBoundingClientRect().width;
          drag = { id: e.pointerId, x: e.clientX, width: currentSizes().get(id) ?? w, direction: inline() ? 1 : -1 };
          resize.setPointerCapture(e.pointerId);
          tile.el.classList.toggle('resizing', true);
          box.classList.toggle('resizing', true);
        });
        resize.addEventListener('pointermove', e => {
          if (drag?.id === e.pointerId) change(drag.width + (e.clientX - drag.x) * drag.direction);
        });
        resize.addEventListener('lostpointercapture', () => {
          drag = null;
          tile.el.classList.toggle('resizing', false);
          box.classList.toggle('resizing', false);
        });
        const reset = () => { currentSizes().delete(id); render(); };
        resize.addEventListener('dblclick', reset);
        resize.addEventListener('keydown', e => {
          const delta = { ArrowLeft: -16, ArrowDown: -16, ArrowRight: 16, ArrowUp: 16 }[e.key];
          if (!delta && !['Enter', ' ', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault(); e.stopPropagation();
          if (delta) change((currentSizes().get(id) ?? tile.el.getBoundingClientRect().width) + delta);
          else if (e.key === 'Home' || e.key === 'End') change(e.key === 'Home' ? 60 : limit());
          else reset();
          const actual = Math.round(tile.el.getBoundingClientRect().width);
          sizeStatus.textContent = `${tile.name || 'Participant'} camera, ${actual} pixels wide`;
        });
        tile.el.append(button, resize);
      }
      render();
    },
    layout(w, h, obstacle = null) { width = w; height = h; toolbar = obstacle; render(); },
  };
}
