'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('Netflix launches in Watch Party once and the separate tab needs a failed launch', () => {
  const app = require('./app-source');
  const requests = [], timers = new Map();
  let external = 0;
  const context = vm.createContext({ S: { movie: { service: 'netflix' }, name: 'Host' }, isTheater: false, clientId: 'hostid',
    remote: { present: true, version: '1.17.13', post: msg => requests.push(msg), openTab() { external++; } }, extOutdated: () => false,
    location: { origin: 'http://127.0.0.1:8765', pathname: '/host/test' }, theaterReportSoon() {}, renderServicePanel() {},
    setTimeout(fn) { timers.set(1, fn); return 1; }, clearTimeout: id => timers.delete(id) });
  vm.runInContext(app.slice(app.indexOf('function openNetflixInParty('), app.indexOf('function extensionBrowser(')) +
    app.slice(app.indexOf('function enterTheater('), app.indexOf("try { if (sessionStorage.getItem('wp.staleReload')")), context);
  context.openNetflixInParty(); context.openNetflixInParty(); context.openNetflixSeparate();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].type, 'theater');
  assert.equal(external, 0);
  timers.get(1)();
  assert.equal(context.S.netflixTheaterFailed, true);
  context.openNetflixSeparate(); context.openNetflixInParty();
  assert.equal(external, 1);
  assert.equal(requests.length, 1);
});

function theater(partyUrl = 'http://127.0.0.1:8765/host/test') {
  const elements = new Map(), messages = [], partyMessages = [], playerMessages = [], listeners = {}, runtime = [], focusQueue = [], browserTabs = [];
  const fromParty = data => listeners.message({ origin: new URL(partyUrl).origin, source: element('party').contentWindow, data });
  const element = id => {
    if (!elements.has(id)) elements.set(id, { hidden: true, style: {}, src: '', textContent: '', contentWindow: { postMessage(...args) { (id === 'svc' ? playerMessages : partyMessages).push(args); } },
      addEventListener(type, fn) { this[type] = fn; }, removeAttribute() {} });
    return elements.get(id);
  };
  const context = vm.createContext({ URL, URLSearchParams, Map, Date, console, setInterval() {}, clearTimeout() {},
    setTimeout(fn) { focusQueue.push(fn); },
    location: { hash: '#p=' + encodeURIComponent(partyUrl) },
    document: { getElementById: element, hasFocus: () => true },
    window: { addEventListener(type, fn) { listeners[type] = fn; } },
    chrome: { tabs: { getCurrent: async () => ({ id: 7, windowId: 3 }), create: async options => browserTabs.push(options) }, runtime: { id: 'extension',
      onMessage: { addListener(fn) { runtime.push(fn); } },
      sendMessage(message) { messages.push(message); return context.setup(message); } } },
    setup: async () => ({ ok: true }),
  });
  vm.runInContext(read('extension/services.js'), context);
  vm.runInContext(read('extension/theater.js'), context);
  return { context, element, messages, partyMessages, playerMessages, browserTabs,
    stage(url = 'https://www.netflix.com/search?q=Mashle', extra = {}) {
      fromParty({
        wpTheater: 'stage', show: true, url, browsing: true, rect: { x: 0, y: 0, w: 1000, h: 700 }, ...extra,
      });
    },
    goto(url) { fromParty({ wpTheater: 'goto', url }); },
    chatFocus(active) { fromParty({ wpTheater: 'chat-focus', active }); },
    chatBlur() { fromParty({ wpTheater: 'chat-blur' }); },
    playerFocus(action) { listeners.message({ origin: 'https://www.netflix.com', source: element('svc').contentWindow, data: { wpTheater: action } }); },
    settleFocus() { for (const fn of focusQueue.splice(0)) fn(); },
    failure(message, sender = { id: 'extension' }) { runtime[0]({ wp: 'theater-frame-error', tabId: 7, url: 'https://www.netflix.com/login', error: 'net::ERR_BLOCKED_BY_RESPONSE', ...message }, sender); },
  };
}

test('YouTube watch pages load in the existing Watch Party service frame', async () => {
  const f = theater(), url = 'https://www.youtube.com/watch?v=abcdefghijk';
  f.stage(url, { browsing: false }); await tick();
  assert.equal(f.element('svc').src, url);
  assert.equal(f.element('help').hidden, true);
  assert.ok(f.context.WP_SERVICE_DOMAINS.includes('youtube.com'), 'the extension must allow YouTube frame responses before navigation');
  assert.equal(f.context.allowedServiceUrl('https://untrusted.example/watch', false), false);
  assert.equal(f.context.allowedServiceUrl('http://www.youtube.com/watch?v=abcdefghijk', false), false);
});

test('the theater exposes catalog progress and clears it when playback is selected', async () => {
  const f = theater();
  f.stage(undefined, { catalog: 'Finding the title…' }); await tick();
  assert.equal(f.element('catalogStatus').hidden, false);
  assert.equal(f.element('catalogStatus').textContent, 'Finding the title…');
  f.stage('https://www.netflix.com/watch/12345', { browsing: false }); await tick();
  assert.equal(f.element('catalogStatus').hidden, true);
});

test('restricted YouTube uses the in-app window only after the extension supports it', () => {
  const app = require('./app-source');
  let opened = 0;
  const context = vm.createContext({ S: { movie: { kind: 'service', service: 'youtube' } },
    isTheater: false, remote: { present: true, version: '1.17.22' }, LATEST_EXT_VERSION: '1.17.22',
    extOutdated: (version, required) => version !== required, enterTheater() { opened++; } });
  vm.runInContext(app.slice(app.indexOf('function openNetflixInParty('), app.indexOf('function openNetflixSeparate(')), context);
  context.openNetflixInParty();
  assert.equal(opened, 1);
  context.remote.version = '1.17.21';
  context.openNetflixInParty();
  assert.equal(opened, 1, 'old extensions must update rather than silently rejecting YouTube');
  context.remote.version = '1.17.22';
  context.S.movie.kind = 'youtube';
  context.openNetflixInParty();
  assert.equal(opened, 1, 'ordinary embedded YouTube playback stays in its working player');
});

test('embedded service waits for successful setup and reports setup failures without navigating', async () => {
  const f = theater();
  let finish;
  f.context.setup = () => new Promise(resolve => { finish = resolve; });
  f.stage();
  assert.equal(f.element('svc').src, '');
  finish({ ok: false, error: 'Frame setup failed' });
  await tick();
  assert.equal(f.element('svc').src, '');
  assert.equal(f.element('help').hidden, false);
  assert.match(f.element('helpText').textContent, /Frame setup failed/);
  f.context.setup = async () => ({ ok: true });
  f.element('helpRetry').click();
  await tick();
  assert.equal(f.element('svc').src, 'https://www.netflix.com/search?q=Mashle');
  assert.equal(f.element('help').hidden, true);
});

test('Netflix theater checks the selected origin and recovers after the user grants access', async () => {
  const source = read('extension/background.js');
  let allowed = false;
  const checked = [], registered = [];
  const setup = vm.createContext({ URL, chrome: { permissions: { contains: async ({ origins }) => { checked.push(...origins); return allowed; } } },
    allowedUrl: url => url.startsWith('https://www.netflix.com/'), registerTheater: async (_sender, message) => registered.push(message.serviceUrl) });
  vm.runInContext(source.slice(source.indexOf('async function serviceAccess('), source.indexOf('async function reportServiceAccess(')) +
    source.match(/async function prepareTheater\([^]*?\n\}/)[0], setup);
  const f = theater();
  f.context.setup = message => setup.prepareTheater({}, message);
  f.stage('https://www.netflix.com/watch/12345', { browsing: false });
  await tick();
  assert.equal(checked[0], 'https://www.netflix.com/*');
  assert.deepEqual(registered, []);
  assert.equal(f.element('svc').src, '');
  assert.match(f.element('helpText').textContent, /Site access, allow https:\/\/www\.netflix\.com/);
  f.element('helpSettings').click();
  await tick();
  assert.equal(f.browserTabs[0].url, 'chrome://extensions/?id=extension');
  assert.equal(f.browserTabs[0].windowId, 3);
  allowed = true;
  f.element('helpRetry').click();
  await tick();
  assert.deepEqual(registered, ['https://www.netflix.com/watch/12345']);
  assert.equal(f.element('svc').src, registered[0]);
  assert.equal(f.element('help').hidden, true);
});

test('post-PIN recovery and same-service title switches preserve the existing Netflix frame', async () => {
  const f = theater(), first = 'https://www.netflix.com/watch/12345';
  f.stage(first, { browsing: false }); await tick();
  assert.equal(f.element('svc').src, first);
  f.stage(first, { current: first, signin: true, browsing: false });
  f.stage(first, { current: 'https://www.netflix.com/browse', signin: false, browsing: false });
  f.goto(first); await tick();
  assert.equal(f.element('svc').src, first);
  assert.equal(f.messages.at(-1).wp, 'service-navigate');
  f.stage('https://www.netflix.com/watch/98765', { current: first, browsing: false }); await tick();
  assert.equal(f.element('svc').src, first, 'title change never reassigns the iframe source');
  assert.equal(f.messages.at(-1).url, 'https://www.netflix.com/watch/98765');
});

for (const [role, url] of [['host', 'http://127.0.0.1:8765/host/test'], ['guest', 'https://watch.example/join/test']]) {
  test(`Netflix side-chat focus is protected and released on deliberate input for the ${role}`, async () => {
    const f = theater(url);
    f.stage('https://www.netflix.com/watch/12345'); await tick();
    f.chatFocus(true);
    f.playerFocus('player-focus-ready');
    assert.equal(f.playerMessages.at(-1)[0].active, true, 'the guard gets the current state even if it loaded late');
    f.context.document.activeElement = f.element('svc');
    f.chatBlur(); f.settleFocus();
    assert.equal(f.partyMessages.at(-1)[0].wpTheater, 'restore-chat-focus');
    assert.equal(f.partyMessages.at(-1)[1], new URL(url).origin);
    f.playerFocus('player-focus'); f.playerFocus('player-interaction'); f.settleFocus();
    assert.equal(f.playerMessages.at(-1)[0].active, false);
    assert.equal(f.partyMessages.at(-1)[0].wpTheater, 'release-chat-focus');
    assert.equal(f.partyMessages.filter(([message]) => message.wpTheater === 'restore-chat-focus').length, 1);
  });
}

test('late setup responses cannot replace a newly selected embedded service', async () => {
  const f = theater(), pending = [];
  f.context.setup = () => new Promise(resolve => pending.push(resolve));
  f.stage();
  f.stage('https://www.primevideo.com/search?phrase=Movie');
  pending[1]({ ok: true });
  await tick();
  pending[0]({ ok: true });
  await tick();
  assert.equal(f.element('svc').src, 'https://www.primevideo.com/search?phrase=Movie');
});

test('frame errors appear during browsing and retry stays in the same Watch Party frame', async () => {
  const f = theater();
  f.stage();
  await tick();
  f.failure({ tabId: 8 });
  f.failure({}, { id: 'other-extension' });
  assert.equal(f.element('help').hidden, true);
  assert.equal(f.element('helpSeparate').hidden, true);
  f.element('helpSeparate').click();
  assert.equal(f.partyMessages.length, 0);
  f.failure({});
  assert.equal(f.element('help').hidden, false);
  assert.match(f.element('helpText').textContent, /ERR_BLOCKED_BY_RESPONSE/);
  assert.match(f.element('helpText').textContent, /https:\/\/www\.netflix\.com/);
  assert.equal(f.element('helpSettings').hidden, false);
  assert.equal(f.element('helpSeparate').hidden, false);
  f.element('helpSeparate').click();
  assert.equal(f.partyMessages[0][0].wpTheater, 'open-netflix-separate');
  assert.equal(f.partyMessages[0][1], 'http://127.0.0.1:8765');
  f.element('helpRetry').click();
  await tick();
  assert.equal(f.element('svc').src, 'https://www.netflix.com/search?q=Mashle');
  assert.equal(f.messages.at(-1).wp, 'theater-hello');
  assert.equal(f.element('helpSeparate').hidden, true);
});

test('service helpers can be injected repeatedly after background reconnection', () => {
  const context = vm.createContext({ self: {} });
  vm.runInContext(read('extension/services.js'), context);
  vm.runInContext(read('extension/services.js'), context);
  assert.equal(context.wpServiceOf('www.netflix.com'), 'netflix');
  assert.ok(context.self.WP_SERVICE_DOMAINS.includes('netflix.com'));
});

test('frame-rule updates serialize, propagate failure and allow a later retry', async () => {
  const source = read('extension/background.js');
  const start = source.indexOf('const FRAME_RULE_ID =');
  const end = source.indexOf('// This background part is put to sleep', start);
  const pending = [];
  const context = vm.createContext({ theaterTabs: new Set([7]), customHosts: new Map(),
    WP_SERVICE_DOMAINS: ['netflix.com'], chrome: { declarativeNetRequest: {
      updateSessionRules: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    } } });
  vm.runInContext(source.slice(start, end), context);
  const first = context.updateFrameRules(), second = context.updateFrameRules();
  const rejected = assert.rejects(first, /setup failed/);
  await tick();
  assert.equal(pending.length, 1);
  pending[0].reject(new Error('setup failed'));
  await rejected;
  await tick();
  assert.equal(pending.length, 2);
  pending[1].resolve();
  await second;
});
