'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture(service = 'netflix') {
  const listeners = {}, intervals = [], messages = [], elements = [];
  let now = 0, receive;
  class Element {
    constructor() {
      this.children = []; this.nodes = new Map(); this.style = {}; this.dataset = {}; this.listeners = {};
      this.classes = new Set(); this.classList = { add: x => this.classes.add(x), remove: x => this.classes.delete(x),
        toggle: (x, on) => on ? this.classes.add(x) : this.classes.delete(x), contains: x => this.classes.has(x) };
      elements.push(this);
    }
    setAttribute() {}
    removeAttribute() {}
    addEventListener(name, fn) { this.listeners[name] = fn; }
    appendChild(child) { child.parentNode = this; child.isConnected = true; this.children.push(child); }
    remove() { this.parentNode = null; this.isConnected = false; }
    attachShadow() { return this.shadowRoot = new Element(); }
    querySelector(selector) { if (!this.nodes.has(selector)) this.nodes.set(selector, new Element()); return this.nodes.get(selector); }
    getElementById(id) { return this.querySelector('#' + id); }
    querySelectorAll() { return []; }
    matches() { return !!this.open; }
    showPopover() { this.open = true; }
    hidePopover() { this.open = false; }
    focus() {}
  }
  const page = new Element(), fullscreen = new Element(), native = new Element();
  native.getBoundingClientRect = () => ({ width: 100, height: 40 });
  native.checkVisibility = () => false;
  const document = { documentElement: page, head: page, fullscreenElement: null,
    createElement: () => new Element(), addEventListener: (type, fn) => { listeners[type] = fn; },
    querySelectorAll: selector => selector.includes('controls-standard') ? [native] : [] };
  const window = { addEventListener() {} }; window.top = window;
  const context = vm.createContext({ window, document, location: { hostname: service + '.com', pathname: '/watch/123' },
    chrome: { runtime: { getURL: () => 'chrome-extension://test/', connect() {
      return { onMessage: { addListener: fn => { receive = fn; } }, onDisconnect: { addListener() {} }, postMessage: m => messages.push(m) };
    } } }, wpServiceOf: () => service, innerWidth: 1200, innerHeight: 800,
    performance: { now: () => now }, localStorage: { getItem: () => null },
    setInterval: (fn, ms) => intervals.push({ fn, ms }), setTimeout() {}, clearTimeout() {}, addEventListener() {},
    WpEmoji: { createDraft: () => ({}), create: () => ({}), chatHtml: () => '' },
    WpOverlayFocus: { create: () => ({ restore() {}, claim() {}, release() {} }) } });
  const source = fs.readFileSync(path.join(__dirname, '../extension/service.js'), 'utf8');
  // Run the whole overlay closure with no globals borrowed from the separate sync closure.
  vm.runInContext(source.slice(source.indexOf('(() => {', source.indexOf('// faces.'))), context);
  assert.ok(receive, 'overlay reaches its extension connection without a startup error');
  receive({ type: 'bound', theater: true });
  receive({ type: 'ui', ui: { chat: [], people: [], cams: [], reactions: [], canChat: true } });
  const enter = () => { document.fullscreenElement = fullscreen; listeners.fullscreenchange(); };
  const overlay = () => elements.find(el => el.shadowRoot);
  return { document, listeners, intervals, messages, page, fullscreen, receive, enter, overlay,
    advance: ms => { now += ms; }, poll: () => intervals.find(timer => timer.ms === 160).fn() };
}

for (const service of ['netflix', 'prime']) test(`${service} overlay starts and reappears across fullscreen transitions`, () => {
  const f = fixture(service);
  assert.equal(f.overlay(), undefined, 'theater window uses its existing controls outside fullscreen');
  f.enter();
  const host = f.overlay();
  assert.equal(host.parentNode, f.fullscreen);
  assert.equal(host.open, true);
  host.shadowRoot.listeners.click({ target: { closest: selector => selector === 'button[data-a]' ? { dataset: { a: 'faces' } } : null } });
  assert.ok(f.messages.some(message => message.type === 'want-cams'));
  f.document.fullscreenElement = null; f.listeners.fullscreenchange();
  assert.equal(host.isConnected, false);
  f.enter();
  assert.equal(f.overlay(), host);
  assert.equal(host.open, true);
});

test('mouse movement wakes Netflix overlay even if native control detection says hidden', () => {
  const f = fixture(); f.enter();
  const wrap = f.overlay().shadowRoot.querySelector('.wrap');
  f.advance(3100); f.poll();
  assert.equal(wrap.classList.contains('native-controls-hidden'), true);
  f.listeners.pointermove(); f.poll();
  assert.equal(wrap.classList.contains('native-controls-hidden'), false);
  f.advance(1000); f.poll();
  assert.equal(wrap.classList.contains('native-controls-hidden'), false);
});

test('open chat stays above Netflix and preserves its draft across fullscreen changes', () => {
  const f = fixture(); f.enter();
  const host = f.overlay(), root = host.shadowRoot, input = root.getElementById('input');
  root.listeners.click({ target: { closest: selector => selector === 'button[data-a]' ? { dataset: { a: 'chat' } } : null } });
  input.value = 'still typing my message';
  f.advance(10000); f.poll();
  assert.equal(root.getElementById('chat').hidden, false);
  assert.equal(root.querySelector('.wrap').classList.contains('native-controls-hidden'), false);
  assert.equal(host.open, true);
  f.document.fullscreenElement = null; f.listeners.fullscreenchange(); f.enter(); f.poll();
  assert.equal(host.open, true);
  assert.equal(root.getElementById('chat').hidden, false);
  assert.equal(root.getElementById('input'), input);
  assert.equal(input.value, 'still typing my message');
});
