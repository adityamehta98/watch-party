const RATIO = 9.5 / 16;
const CAMERA_LIMIT = 4;

// Pins own slots, rather than positions in the paged list.
export function cameraPage(ids, savedPins = [], requestedPage = 0) {
  ids = [...new Set(ids)];
  const slots = Math.min(CAMERA_LIMIT, ids.length);
  const pins = Array(CAMERA_LIMIT).fill(null), deferred = [];
  const seen = new Set();
  savedPins.slice(0, CAMERA_LIMIT).forEach((id, slot) => {
    if (!ids.includes(id) || seen.has(id)) return;
    seen.add(id);
    if (slot < slots) pins[slot] = id;
    else deferred.push(id);
  });
  for (const id of deferred) pins[pins.indexOf(null)] = id;
  const remaining = ids.filter(id => !seen.has(id));
  const open = Array.from({ length: slots }, (_, slot) => slot).filter(slot => !pins[slot]);
  const pages = open.length ? Math.max(1, Math.ceil(remaining.length / open.length)) : 1;
  const page = Math.max(0, Math.min(pages - 1, Math.floor(requestedPage) || 0));
  const entries = pins.flatMap((id, slot) => id ? [{ id, slot, pinned: true }] : []);
  remaining.slice(page * open.length, (page + 1) * open.length).forEach((id, index) => {
    entries.push({ id, slot: open[index], pinned: false });
  });
  return { entries: entries.sort((a, b) => a.slot - b.slot), pins, page, pages, slots,
    total: ids.length, locked: !open.length && remaining.length > 0 };
}

export function cameraLayout(width, height, entries, slots = entries.length, sizes = new Map(), toolbar = null) {
  if (!(width > 0 && height > 0) || !slots) return [];
  const margin = Math.min(12, width / 12, height / 12);
  const gap = Math.min(8, width / (slots * 4));
  // Measure the stage toolbar only when it is visible. If it uses most of
  // the row, place the cameras underneath instead of squeezing the tiles.
  const usable = width - margin * 2;
  const reserve = toolbar ? Math.max(0, toolbar.right + gap - margin) : 0;
  const below = toolbar && usable - reserve - gap * (slots - 1) < slots * 80 && toolbar.bottom + gap < height - margin * 2;
  const top = below ? Math.max(margin, toolbar.bottom + gap) : margin;
  const availableW = below ? usable : usable - Math.min(reserve, usable / 2);
  const available = Math.max(1, availableW - gap * (slots - 1));
  const heightLimit = (height - top - margin) / RATIO;
  const standard = Math.max(1, Math.min(width < 700 ? 116 : 184, available / slots, heightLimit));
  const widths = Array(slots).fill(standard);
  for (const entry of entries) {
    const size = sizes.get(entry.id);
    if (size != null) widths[entry.slot] = Math.min(heightLimit, Math.max(Math.min(80, standard), size));
  }
  const total = widths.reduce((sum, size) => sum + size, 0);
  const scale = Math.min(1, available / total);
  const positions = [];
  let right = width - margin;
  for (const size of widths) {
    const w = size * scale;
    positions.push({ width: w, height: w * RATIO, x: right - w, y: top });
    right -= w + gap;
  }
  return entries.map(entry => ({ ...entry, ...positions[entry.slot] }));
}
