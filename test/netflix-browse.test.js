'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function gestures(pathname, storage = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../extension/service.js'), 'utf8');
  const listeners = {}, actions = [], styles = [];
  const video = { volume: .5, muted: false, style: { filter: 'contrast(1.1)' }, getBoundingClientRect: () => ({ width: 1200, height: 800 }) };
  const root = { appendChild: el => styles.push(el), classList: { toggle() {} } };
  const context = { NETFLIX: true, TOP: true, bound: true, ui: {}, host: null,
    chrome: { storage: { local: { async get() { return { ...storage }; }, async set(values) { Object.assign(storage, values); } } } },
    location: { pathname }, innerWidth: 1200, innerHeight: 800,
    performance: { now: () => 1000 }, act: action => actions.push(action),
    setTimeout() {}, clearTimeout() {}, setInterval() {},
    document: { head: root, documentElement: root, querySelectorAll: () => [video],
      createElement: () => ({ style: {}, setAttribute() {} }) },
    window: { addEventListener: (name, handler) => { listeners[name] = handler; } },
  };
  vm.runInNewContext(source.slice(source.indexOf('  (() => {', source.indexOf('// Two fingers sideways')), source.indexOf('  // In the Watch Party window')), context);
  const emit = (type, extra = {}) => {
    const event = { deltaX: 120, deltaY: 0, deltaMode: 0, cancelable: true,
      target: { closest: () => null }, composedPath: () => [],
      preventDefault() { this.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() { this.stopped = true; }, ...extra };
    listeners[type](event); return event;
  };
  return { actions, emit, video, styles, context };
}

test('Netflix restores local brightness on a replacement video and a fresh episode page', async () => {
  const storage = {};
  const f = gestures('/watch/12345', storage);
  f.emit('wheel', { deltaX: 0, deltaY: 50, clientX: 200 });
  const next = { ...f.video, style: { filter: 'sepia(0.1)' } };
  f.context.location.pathname = '/watch/67890';
  f.context.document.querySelectorAll = () => [next];
  f.emit('loadeddata');
  f.emit('playing');
  assert.equal(next.style.filter, 'sepia(0.1) brightness(0.9)');
  const reloaded = gestures('/watch/67890', storage);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reloaded.video.style.filter, 'contrast(1.1) brightness(0.9)');
  const browse = gestures('/browse', storage);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(browse.video.style.filter, 'contrast(1.1)');
});

test('Netflix browse-page previews cannot steal horizontal wheel or touch navigation', () => {
  for (const pathname of ['/browse', '/search', '/browse/genre/34399']) {
    const f = gestures(pathname);
    assert.equal(f.emit('wheel').prevented, undefined);
    f.emit('touchstart', { touches: [{ clientX: 600, clientY: 300 }] });
    assert.equal(f.emit('touchmove', { touches: [{ clientX: 400, clientY: 300 }] }).prevented, undefined);
    f.emit('touchend', { changedTouches: [{ clientX: 400, clientY: 300 }] });
    assert.deepEqual(f.actions, []);
  }
});

test('Netflix playback keeps horizontal wheel and touch seeking', () => {
  const f = gestures('/watch/12345');
  assert.equal(f.emit('wheel').prevented, true);
  f.emit('touchstart', { touches: [{ clientX: 600, clientY: 300 }] });
  assert.equal(f.emit('touchmove', { touches: [{ clientX: 400, clientY: 300 }] }).prevented, true);
  f.emit('touchend', { changedTouches: [{ clientX: 400, clientY: 300 }] });
  assert.deepEqual(f.actions.map(action => action.by), [20, -20]);
});

test('Netflix vertical touch swipes adjust brightness on the left and volume on the right', () => {
  const f = gestures('/watch/12345');
  f.emit('touchstart', { touches: [{ clientX: 200, clientY: 300 }] });
  assert.equal(f.emit('touchmove', { touches: [{ clientX: 202, clientY: 460 }] }).prevented, true);
  f.emit('touchend', { changedTouches: [{ clientX: 202, clientY: 460 }] });
  assert.equal(f.video.style.filter, 'contrast(1.1) brightness(0.8)');
  assert.equal(f.actions.length, 0, 'brightness stays local to the picture');
  f.emit('touchstart', { touches: [{ clientX: 1000, clientY: 400 }] });
  f.emit('touchmove', { touches: [{ clientX: 1000, clientY: 240 }] });
  f.emit('touchend', { changedTouches: [{ clientX: 1000, clientY: 240 }] });
  assert.ok(f.actions.every(a => a.op === 'volume-to' && Math.abs(a.value - .7) < .001));
  assert.equal(f.emit('click').stopped, true, 'ending a swipe must not toggle Netflix playback');
  assert.ok(f.styles[0].textContent.includes('touch-action: pinch-zoom'));
});

test('Netflix vertical trackpad gestures adjust sound and picture without seeking', () => {
  const f = gestures('/watch/12345');
  assert.equal(f.emit('wheel', { deltaX: 0, deltaY: -20, clientX: 1000 }).prevented, true);
  assert.equal(f.actions.at(-1).op, 'volume-to');
  assert.ok(Math.abs(f.actions.at(-1).value - .54) < .001);
  f.emit('wheel', { deltaX: 0, deltaY: 50, clientX: 200 });
  assert.equal(f.video.style.filter, 'contrast(1.1) brightness(0.9)');
  assert.equal(f.actions.length, 1);
});

test('Netflix touch controls, multiple fingers, and cancelled pen gestures keep their native behavior', () => {
  const f = gestures('/watch/12345');
  const point = { clientX: 1000, clientY: 300 };
  f.emit('touchstart', { touches: [point], target: { closest: () => ({}) } });
  assert.equal(f.emit('touchmove', { touches: [{ ...point, clientY: 100 }] }).prevented, undefined);
  f.emit('touchstart', { touches: [point, point] });
  f.emit('touchend', { changedTouches: [{ ...point, clientY: 100 }] });
  assert.equal(f.actions.length, 0);
  f.emit('pointerdown', { ...point, pointerId: 1, pointerType: 'pen', isPrimary: true });
  f.emit('pointermove', { ...point, clientY: 140, pointerId: 1 });
  assert.equal(f.actions.at(-1).op, 'volume-to');
  const before = f.actions.length;
  f.emit('pointercancel');
  f.emit('pointerup', { ...point, clientY: 100, pointerId: 1 });
  assert.equal(f.actions.length, before);
});

test('service volume gestures change only the local viewer level without playback permission', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/ui/services.js'), 'utf8');
  const changes = [];
  const context = vm.createContext({ M: { volume: .5, muted: false }, dockPushSoon() {}, changeVolume: delta => changes.push(delta) });
  vm.runInContext(source.slice(source.indexOf('function onDockMessage('), source.indexOf('function dockCamItems(')), context);
  context.onDockMessage({ type: 'ui-action', action: { op: 'volume-to', value: .7 } });
  assert.ok(Math.abs(changes[0] - .2) < .001);
  context.onDockMessage({ type: 'ui-action', action: { op: 'volume-to', value: 'bad' } });
  assert.equal(changes.length, 1);
});
