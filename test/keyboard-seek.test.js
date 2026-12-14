'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('player arrow seeks preserve idle controls and playback; other shortcuts still wake controls', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/ui/controls.js'), 'utf8');
  let handler, wakes = 0, toggles = 0, now = 1000;
  const seeks = [], stage = { dataset: { idle: 'true' } }, S = { state: { playing: true } };
  vm.runInNewContext(source.slice(source.indexOf("document.addEventListener('keydown', e => {"), source.indexOf('// A phone that dims')), {
    document: { addEventListener: (_, fn) => { handler = fn; } }, app: { dataset: { screen: 'room' } }, stage, S,
    performance: { now: () => now }, seekBy: by => seeks.push(by), poke: () => { wakes++; stage.dataset.idle = 'false'; },
    togglePlay: () => { toggles++; },
  });
  const press = (key, extra = {}) => handler({ key, target: { closest: () => null }, preventDefault() {}, ...extra });
  press('ArrowRight');
  now += 50; press('ArrowRight', { repeat: true });
  now += 200; press('ArrowLeft', { repeat: true });
  assert.deepEqual(seeks, [10, -10]);
  assert.equal(stage.dataset.idle, 'true');
  assert.equal(S.state.playing, true);
  assert.equal(wakes, 0);
  press('ArrowRight', { target: { closest: () => ({ tagName: 'TEXTAREA' }) } });
  press('ArrowRight', { ctrlKey: true });
  assert.equal(seeks.length, 2);
  press('k');
  assert.equal(toggles, 1);
  assert.equal(wakes, 1);
});

test('seek bursts are bounded, reflect the clamped distance and start fresh with a new title', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/ui/controls.js'), 'utf8');
  const targets = [], notices = [];
  const S = { movie: { id: 'first', duration: 4000 } };
  let position = 1000, now = 1500;
  const context = vm.createContext({ S, M: {}, canControl: () => true, localPos: () => position,
    performance: { now: () => now }, sendCmd: (_, target) => targets.push(target), osd: message => notices.push(message) });
  vm.runInContext(source.slice(source.indexOf('let seekChain ='), source.indexOf('// small on-screen confirmation')), context);
  for (let press = 0; press < 20; press++) { context.seekBy(10); now += 20; }
  assert.equal(targets.length, 12);
  assert.equal(targets.at(-1), 1120);
  assert.equal(notices.at(-1), '+120 s');
  S.movie = { id: 'second', duration: 60 };
  position = 12;
  context.seekBy(10);
  assert.equal(targets.at(-1), 22);
});

function serviceFixture(netflix = false, pathname = '/watch/123') {
  const source = fs.readFileSync(path.join(__dirname, '../extension/service.js'), 'utf8');
  const handlers = {}, seeks = [], indicators = [];
  let now = 1000;
  const root = { appendChild: el => { el.parentNode = root; indicators.push(el); } };
  const context = vm.createContext({ NETFLIX: netflix, location: { pathname }, bound: true, ui: {}, innerWidth: 1200, innerHeight: 800,
    window: { addEventListener: (type, handler, options) => { assert.equal(options === true || options.capture, true); handlers[type] = handler; } },
    document: { querySelectorAll: () => [{ getBoundingClientRect: () => ({ width: 1200, height: 800 }) }],
      createElement: () => ({ style: {}, setAttribute() {} }), documentElement: root },
    performance: { now: () => now }, act: action => seeks.push(action.by), setTimeout() {}, clearTimeout() {},
  });
  vm.runInContext(source.slice(source.indexOf('    let sum = 0, lastWheel'), source.indexOf('    // Finger swipes')), context);
  const press = (key, extra = {}) => {
    const event = { key, type: 'keydown', target: { matches: () => false }, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...extra };
    handlers[event.type](event);
    return event;
  };
  return { context, seeks, indicators, press, advance: ms => { now += ms; } };
}

test('linked streaming arrow keys seek through the room without reaching native or overlay wake handlers', () => {
  const f = serviceFixture();
  const down = f.press('ArrowRight');
  assert.equal(down.prevented && down.stopped, true);
  assert.equal(f.indicators[0].textContent, '+10 s');
  assert.equal(f.press('ArrowRight', { type: 'keyup' }).stopped, true);
  f.advance(50); f.press('ArrowRight', { repeat: true });
  f.advance(200); f.press('ArrowLeft', { repeat: true });
  assert.deepEqual(f.seeks, [10, -10]);
  f.advance(1600); f.press('ArrowLeft');
  assert.equal(f.indicators[0].textContent, '\u221210 s');
});

test('streaming arrows leave editing, modifier shortcuts and unlinked pages alone', () => {
  const f = serviceFixture();
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { altKey: true },
    { composedPath: () => [{ matches: () => true }] },
    { composedPath: () => [{}, { isContentEditable: true }] }]) {
    assert.equal(f.press('ArrowRight', extra).stopped, false);
  }
  assert.equal(f.press('ArrowUp').stopped, false);
  f.context.bound = false;
  assert.equal(f.press('ArrowRight').stopped, false);
  f.context.bound = true; f.context.ui = null;
  assert.equal(f.press('ArrowRight').stopped, false);
  f.context.ui = {}; f.context.innerWidth = 10000;
  assert.equal(f.press('ArrowRight').stopped, false);
  assert.deepEqual(f.seeks, []);
});

test('Netflix catalog previews leave arrow keys for browsing; watch pages still seek', () => {
  const f = serviceFixture(true, '/browse');
  assert.equal(f.press('ArrowRight').stopped, false);
  assert.deepEqual(f.seeks, []);
  f.context.location.pathname = '/search';
  assert.equal(f.press('ArrowLeft').stopped, false);
  f.context.location.pathname = '/watch/123';
  assert.equal(f.press('ArrowRight').stopped, true);
  assert.deepEqual(f.seeks, [10]);
});

test('Screen Wake Lock coalesces pending requests and releases on lost playback eligibility', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/ui/controls.js'), 'utf8');
  const requests = [], locks = [];
  const context = vm.createContext({ navigator: { wakeLock: { request() {
    return new Promise(resolve => requests.push(() => {
      const lock = { released: false, release() { this.released = true; this.onRelease?.(); },
        addEventListener(_, handler) { this.onRelease = handler; } };
      locks.push(lock); resolve(lock);
    }));
  } } }, conn: { ws: { readyState: 1 } }, app: { dataset: { screen: 'room' } },
  S: { movie: {}, state: { playing: true } }, document: { visibilityState: 'visible', addEventListener() {} }, setInterval() {} });
  vm.runInContext(source.slice(source.indexOf('let wakeLock ='), source.indexOf('export { applyPerms')), context);
  context.updateWakeLock(); context.updateWakeLock();
  assert.equal(requests.length, 1);
  context.conn.ws.readyState = 3;
  context.updateWakeLock(); requests[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(locks[0].released, true);
  context.conn.ws.readyState = 1;
  context.updateWakeLock(); requests[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(locks[1].released, false);
  context.document.visibilityState = 'hidden';
  context.updateWakeLock();
  assert.equal(locks[1].released, true);
});
