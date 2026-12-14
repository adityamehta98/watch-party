'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

test('automatic service intro skipping runs once per episode even when the button is recreated', () => {
  const src = fs.readFileSync(path.join(__dirname, '../extension/service.js'), 'utf8');
  let poll, now = 4000, clicks = 0, intent = 0;
  const button = () => ({ isConnected: true, getBoundingClientRect: () => ({ width: 100, height: 40 }),
    getAttribute: () => 'Skip Intro', textContent: 'Skip Intro', click() { clicks++; }, closest: () => null });
  let current = button();
  const context = vm.createContext({ bound: true, ui: { autoSkip: true }, bigVideo: () => true, SERVICE: 'netflix',
    location: { pathname: '/watch/123' }, performance: { now: () => now }, Event,
    window: { dispatchEvent() { intent++; } },
    document: { querySelectorAll: selector => selector === '[data-uia="player-skip-intro"]' ? [current] : [] },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }), show() {}, act() {}, setInterval: fn => { poll = fn; } });
  vm.runInContext(src.slice(src.indexOf('    const SKIP_SELECTORS'), src.indexOf("    window.addEventListener('wheel'", src.indexOf('    const SKIP_SELECTORS'))), context);
  poll(); assert.equal(clicks, 1); assert.equal(intent, 1);
  for (let i = 0; i < 10; i++) { current.isConnected = false; current = button(); now += 3000; poll(); }
  assert.equal(clicks, 1, 'rewind/loading must not retrigger the same automatic skip');
  context.location.pathname = '/watch/456'; now += 3000; poll();
  assert.equal(clicks, 2, 'the next episode still gets its intro skipped');
});

test('Netflix stale credits controls cannot advance the next episode while the last one is still ending', () => {
  const src = fs.readFileSync(path.join(__dirname, '../extension/service.js'), 'utf8');
  let poll, now = 4000, credits = 0, next = 0;
  const button = (text, click) => ({ isConnected: true, getBoundingClientRect: () => ({ width: 100, height: 40 }),
    getAttribute: name => name === 'aria-label' ? text : null, click, closest: () => null });
  const skip = button('Skip Credits', () => { credits++; context.location.pathname = '/watch/2'; });
  const nextButton = button('Next Episode', () => { next++; });
  const video = { duration: 1500, currentTime: 1410, readyState: 4 };
  let buttons = [skip, nextButton];
  const context = vm.createContext({ bound: true, ui: { autoSkip: true }, bigVideo: () => true, SERVICE: 'netflix',
    location: { pathname: '/watch/1' }, performance: { now: () => now }, Event,
    window: { dispatchEvent() {} },
    document: { querySelectorAll: selector => selector === 'video' ? [video] : selector === 'button, [role="button"]' ? buttons : [] },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }), show() {}, act() {}, setInterval: fn => { poll = fn; } });
  vm.runInContext(src.slice(src.indexOf('    const SKIP_SELECTORS'), src.indexOf("    window.addEventListener('wheel'", src.indexOf('    const SKIP_SELECTORS'))), context);
  poll(); assert.equal(credits, 1);
  for (let i = 0; i < 6; i++) { now += 3000; poll(); }
  assert.equal(credits, 1);
  assert.equal(next, 0);
  video.currentTime = 0; now += 600; poll();
  buttons = [nextButton]; video.currentTime = 1450; now += 3000; poll();
  assert.equal(next, 1, 'the next episode can advance when it actually reaches its end');
});
