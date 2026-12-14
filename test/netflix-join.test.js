'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Room } = require('../server/room');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').replace(/\r\n/g, '\n');

// Two independent service documents execute the production content script and MAIN bridge.
// The fixture models Netflix's SPA/profile lifecycle; it does not claim to exercise Netflix DRM.
function screen({ gate = false, pathname = '/watch/12345', nativeLink = false, spinner = false, paused = false, epoch = 1000, embedded = false, cachedGates = [] } = {}) {
  let now = epoch, pin = gate, hardLoads = 0, navigationCount = 0, routerWorks = true, observer = () => {};
  let timerId = 0;
  const timeouts = new Map();
  const intervals = [], messages = [], commands = [], incoming = [], events = new Map(), videoEvents = new Map(), documentEvents = new Map();
  const location = new URL('https://www.netflix.com' + pathname);
  location.assign = () => { hardLoads++; pin = true; };
  const video = { readyState: 4, duration: 7200, currentTime: 480, paused, playbackRate: 1, volume: 1, muted: false,
    getBoundingClientRect: () => ({ width: 1200, height: 700 }),
    addEventListener(name, fn) { if (!videoEvents.has(name)) videoEvents.set(name, new Set()); videoEvents.get(name).add(fn); },
    removeEventListener(name, fn) { videoEvents.get(name)?.delete(fn); },
    play: async () => { if (video.paused) { video.paused = false; emitVideo('play'); } },
    pause: () => { if (!video.paused) { video.paused = true; emitVideo('pause'); } } };
  function emitVideo(type) { for (const fn of videoEvents.get(type) || []) fn({ type, target: video }); }
  const route = () => {
    navigationCount++;
    if (!routerWorks) location.pathname = '/browse';
    else if (location.pathname.startsWith('/watch/')) emitVideo('loadedmetadata');
  };
  const window = {
    addEventListener(name, fn) { if (!events.has(name)) events.set(name, []); events.get(name).push(fn); },
    dispatchEvent(event) { for (const fn of events.get(event.type) || []) fn(event); },
    postMessage(data) { window.dispatchEvent({ type: 'message', source: window, origin: location.origin, data }); },
    netflix: { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer: {
      getAllPlayerSessionIds: () => ['session'], getVideoPlayerBySessionId: () => ({
        seek: milliseconds => { video.currentTime = milliseconds / 1000; }, play: video.play, pause: video.pause,
      }),
    } }) } } } },
  };
  window.top = window;
  if (embedded) { window.top = {}; location.ancestorOrigins = ['chrome-extension://test-extension']; }
  window.addEventListener('popstate', route);
  const context = vm.createContext({ window, location, URL, console, Map, Set,
    Date: { now: () => now }, performance: { now: () => now },
    EventTarget, Event,
    setInterval: (fn, ms) => { intervals.push({ fn, ms, last: now }); }, clearInterval() {},
    setTimeout: (fn, ms = 0) => { timeouts.set(++timerId, { fn, at: now + ms }); return timerId; }, clearTimeout: id => timeouts.delete(id),
    getComputedStyle: node => node.css || { visibility: 'visible' },
    PopStateEvent: class { constructor(type, value) { this.type = type; Object.assign(this, value); } },
    history: { state: {}, pushState(state, _, url) { this.state = state; location.pathname = url; } },
    document: {
      title: 'Test movie - Netflix', addEventListener(type, listener) { documentEvents.set(type, listener); },
      querySelector(selector) {
        if (selector === 'video') return pin ? null : video;
        if (selector === '[data-uia="video-title"]') return { textContent: 'Akka · E1 The Sisterhood' };
        return null;
      },
      querySelectorAll(selector) {
        if (selector === 'video') return pin ? [] : [video];
        if (selector.startsWith('input[')) {
          const nodes = pin ? [{ getClientRects: () => [1] }] : [];
          // Substring matching "pin" also matches the data-uia value "loading-spinner".
          if (spinner && selector.includes('[data-uia*="pin" i]')) nodes.push({ getClientRects: () => [1] });
          return nodes.concat(cachedGates);
        }
        if (selector === 'a[href]' && nativeLink) return [{ href: 'https://www.netflix.com/watch/12345', click() { location.pathname = '/watch/12345'; route(); } }];
        return [];
      },
    },
    chrome: { runtime: { id: 'test-extension', onMessage: { addListener: fn => incoming.push(fn) }, sendMessage: async message => { messages.push(message); observer(message); } } },
  });
  for (const name of ['services', 'service-navigation', 'netflix-main']) vm.runInContext(read(`extension/${name}.js`), context);
  vm.runInContext(read('extension/service.js').split('// ------------------------------------------------ the party\'s buttons')[0], context);
  return { context, location, messages, commands, video,
    get now() { return now; },
    onSend(fn) { observer = fn; },
    fromExtension(message) { window.postMessage({ source: 'wp-ext', ...message }); },
    get hardLoads() { return hardLoads; }, get navigations() { return navigationCount; },
    set routerWorks(value) { routerWorks = value; },
    tick(ms = 1000, step = 250) {
      for (let elapsed = 0; elapsed < ms; elapsed += step) {
        const delta = Math.min(step, ms - elapsed);
        now += delta;
        if (!pin && !video.paused && video.readyState >= 3) video.currentTime += delta / 1000 * video.playbackRate;
        for (const timer of intervals) if (now - timer.last >= timer.ms) { timer.last = now; timer.fn(); }
        for (const [id, timer] of timeouts) if (now >= timer.at) { timeouts.delete(id); timer.fn(); }
      }
    },
    emitVideo,
    autoSkip() { window.dispatchEvent(new Event('wp-auto-skip')); },
    nativeSkip() { window.dispatchEvent({ type: 'click', isTrusted: true, target: {
      closest: () => ({ getAttribute: name => name === 'data-uia' ? 'player-skip-intro' : 'Skip Intro' }),
    } }); },
    nativeEpisode(pathname, duration, { startsPaused = false, deferMedia = false } = {}) {
      const row = { matches: () => false, getAttribute: () => '' };
      documentEvents.get('click')({ isTrusted: true, target: { closest: () => row } });
      location.pathname = pathname;
      if (!deferMedia) this.loadEpisode(duration, startsPaused);
    },
    loadEpisode(duration, startsPaused = false) {
      video.duration = duration;
      video.currentTime = 3;
      video.paused = startsPaused;
      emitVideo('loadedmetadata');
    },
    nativePauseButton() {
      const button = { matches: selector => selector === '[data-uia="control-pause"]', getAttribute: name => name === 'aria-label' ? 'Pause' : '' };
      documentEvents.get('click')({ isTrusted: true, target: { closest: selector => selector.includes('a[href') ? null : button } });
      video.pause();
    },
    command(cmd) { commands.push(cmd); for (const listener of incoming) listener({ wp: 'cmd', cmd }, { id: 'test-extension' }, () => {}); },
    navigate(url, sender = 'test-extension') { for (const listener of incoming) listener({ wp: 'navigate', url }, { id: sender }, () => {}); },
    unlock(destination = '/browse') { pin = false; location.pathname = destination; },
    lock(destination = '/profiles') { pin = true; location.pathname = destination; },
  };
}

for (const pinPath of ['/watch/12345', '/profiles', '/browse']) {
  for (const loginDelay of [2000, 10000, 60000]) {
    for (const nativeLink of [false, true]) test(`host playing; guest PIN at ${pinPath}, ${loginDelay}ms delay, native link ${nativeLink}`, () => {
      const host = screen(), guest = screen({ gate: true, pathname: pinPath, nativeLink });
      host.tick();
      const hostStatus = host.messages.filter(message => message.wp === 'status').at(-1).st;
      guest.navigate(hostStatus.url);
      guest.tick(loginDelay);
      assert.equal(guest.navigations, 0, 'never navigate while a password/PIN gate is visible');
      assert.equal(guest.messages.some(message => message.wp === 'status'), false, 'PIN URLs do not count as loaded playback');
      guest.unlock(); // Netflix lands on Home after profile unlock.
      guest.tick(3000);
      assert.equal(guest.location.pathname, '/watch/12345');
      assert.equal(guest.navigations, 1);
      assert.equal(guest.hardLoads, 0, 'the unlocked profile document stays alive');
      guest.command({ op: 'seek', t: hostStatus.t });
      guest.command({ op: 'play' });
      assert.equal(guest.video.currentTime, host.video.currentTime);
      assert.equal(guest.video.paused, false);
      guest.tick(60000);
      assert.equal(guest.navigations, 1, 'no delayed recovery loop sends the guest back to PIN');
      assert.equal(guest.location.pathname, '/watch/12345');
    });
  }
}

test('a title changed during PIN entry replaces the queued destination', () => {
  const guest = screen({ gate: true });
  guest.navigate('https://www.netflix.com/watch/12345'); guest.tick(5000);
  guest.navigate('https://www.netflix.com/watch/98765'); guest.tick(5000);
  guest.unlock(); guest.tick(3000);
  assert.equal(guest.location.pathname, '/watch/98765');
  assert.equal(guest.hardLoads, 0);
});

test('a loading spinner cannot suppress the host title and status as a false PIN gate', () => {
  const host = screen({ spinner: true, paused: true, embedded: true }); host.tick(2000);
  assert.ok(host.messages.some(message => message.wp === 'status'), 'loaded playback must still be reported');
  assert.equal(host.messages.find(message => message.wp === 'page').signin, false);
});

for (const css of [{ opacity: '0' }, { visibility: 'hidden' }, { display: 'none' }]) {
  test(`an invisible cached PIN form does not suppress loaded playback: ${JSON.stringify(css)}`, () => {
    const host = screen({ paused: true, cachedGates: [{ getClientRects: () => [1], css }] }); host.tick(2000);
    assert.ok(host.messages.some(message => message.wp === 'status'));
    assert.equal(host.messages.find(message => message.wp === 'page').signin, false);
  });
}

function roomFlow(t, { paused, spinner, embedded, transportMs = 0 }) {
  const epoch = Date.now();
  // The real room and both service clocks advance together; only transport and
  // Netflix decoding are instantaneous in this deterministic latency fixture.
  t.mock.timers.enable({ apis: ['Date'], now: epoch });
  const host = screen({ paused, spinner, embedded, epoch }), guest = screen({ gate: true, embedded, epoch });
  const room = new Room({ config: { roomKey: 'testroomsecret1234', room: { autoWait: false } }, library: {} });
  t.after(() => room.shutdown());
  const participants = [], selections = [], navigationRequests = [], held = new Set(), wire = [];
  let hostSendMode = '';
  const deliver = fn => transportMs ? wire.push({ at: Date.now() + transportMs, fn }) : fn();
  const background = vm.createContext({ URL, Date, console, parties: participants, rebindDocks() {},
    post: (port, message) => port.postMessage(message) });
  vm.runInContext(read('extension/services.js'), background);
  const bg = read('extension/background.js');
  vm.runInContext(bg.slice(bg.indexOf('function link('), bg.indexOf('function unlink(')), background);
  const routeStart = bg.indexOf('  for (const party of parties) {', bg.indexOf('const tabId = sender.tab.id, frameId'));
  const routeEnd = bg.indexOf('\n});\n\nchrome.tabs.onRemoved', routeStart);
  vm.runInContext(`function report(m, sender) { const tabId = sender.tab.id, frameId = sender.frameId || 0; ${bg.slice(routeStart, routeEnd)} }`, background);
  const app = require('./app-source');
  const follow = app.slice(app.indexOf('let followTimer ='), app.indexOf("window.addEventListener('message', e => {", app.indexOf('let followTimer =')));
  const keep = app.slice(app.indexOf('let keepOffSince ='), app.indexOf('// top bar camera', app.indexOf('let keepOffSince =')));
  for (const [index, page] of [host, guest].entries()) {
    const context = page.context;
    const party = { watch: { service: 'netflix' }, pendingTab: index + 1, link: null, port: { postMessage: message => page.fromExtension(message) } };
    participants.push(party);
    const client = { id: index ? 'guestclient' : 'hostclient', name: index ? 'Guest' : 'Host', role: index ? 'guest' : 'host', admitted: true,
      perms: { playback: true }, ws: { readyState: 1, send(raw) {
        const message = JSON.parse(raw);
        deliver(() => {
          if (message.type === 'movie') {
            const previous = context.S.movie;
            context.S.movie = message.movie;
            context.bringAlong(message.movie);
            context.player.setMovie(message.movie);
            if (embedded && previous && !previous.browsing && previous.url !== message.movie.url) {
              // The theater's stage report navigates changed titles in the existing service frame.
              context.setTimeout(() => {
                const remote = context.remote;
                if (context.S.movie.url === message.movie.url && !remote.signingIn && remote.pageUrl !== message.movie.url) {
                  page.navigate(message.movie.url);
                }
              }, 30);
            }
          }
          if (message.type === 'state') { context.S.state = message.state; context.player.setState(message.state); }
        });
      } } };
    room.clients.set(client.id, client);
    Object.assign(context, { isHost: !index, isTheater: embedded, isCustom: () => false, kindOf: movie => movie?.kind, serviceName: () => 'Netflix',
      canControl: () => true, noPerm() {}, renderNotice() {}, scheduleUi() {},
      S: { movie: null, state: null, netflixExternal: !embedded }, reachedTitle: false, PLATFORM: { device: 'desktop' }, toast() {}, roomNow: () => Date.now(),
      theaterPost: message => { if (message.wpTheater === 'goto') { navigationRequests.push(message.url); page.navigate(message.url); } },
      conn: { clock: { now: () => Date.now() }, send(message) {
        if (!index && hostSendMode) return hostSendMode === 'unacknowledged';
        if (message.type === 'select-url') selections.push({ index, message });
        deliver(() => room.onMessage(client, message));
        return true;
      } },
    });
    vm.runInContext(read('public/js/media.js').replace(/^export /gm, '') + '\nglobalThis.remote = new RemoteMedia({ onInfo() {} });', context);
    vm.runInContext(read('public/js/sync.js').replace(/^export /gm, ''), context);
    vm.runInContext(read('public/js/player.js').replace(/^import .*;$/gm, '').replace(/^export /gm, '') +
      '\nglobalThis.player = new SyncPlayer({ video: remote, clock: { synced: true, now: roomNow, rtt: 0 }, onStatus() {} });', context);
    vm.runInContext(app.slice(app.indexOf('function predict('), app.indexOf('const staleOwnEcho =')) +
      app.slice(app.indexOf('function onRemoteUserAction('), app.indexOf('// The host tells the room the real title')) +
      '\nremote.onUser = onRemoteUserAction;', context);
    const bringAlong = app.slice(app.indexOf('let lastMovieUrl ='), app.indexOf('// Phones following a streaming service'));
    vm.runInContext(follow + '\n' + bringAlong + '\n' + keep, context);
    context.window.addEventListener('message', event => {
      const message = event.data;
      if (message?.source === 'wp-ext' && message.type === 'status') context.maybeFollowTab();
      if (message?.source !== 'wp-page') return;
      if (message.type === 'watch') party.watch = message;
      if (message.type === 'cmd') page.command(message.cmd);
      if (message.type === 'navigate') { navigationRequests.push(message.url); page.navigate(message.url); }
    });
    page.onSend(message => { if (!held.has(index)) background.report(message, { tab: { id: index + 1, windowId: index + 1 }, frameId: embedded ? 2 : 0 }); });
    context.remote.present = true;
  }
  room.selectUrl(room.clients.get('hostclient'), 'https://www.netflix.com/browse', true, { browsing: true });
  return { room, host, guest, selections, navigationRequests,
    holdHostSends(mode) { hostSendMode = mode; },
    holdHostReports(value) { if (value) held.add(0); else held.delete(0); },
    tick(ms, step = 250) {
      for (let at = 0; at < ms; at += step) {
        const delta = Math.min(step, ms - at); t.mock.timers.tick(delta);
        host.tick(delta, step); guest.tick(delta, step);
        for (const item of wire.filter(item => item.at <= Date.now())) { wire.splice(wire.indexOf(item), 1); item.fn(); }
      }
    } };
}

for (const mode of ['disconnected', 'unacknowledged']) {
  test(`a Netflix episode selected while the socket is ${mode} is shared after reconnecting`, t => {
    const flow = roomFlow(t, { paused: true, spinner: false, embedded: true });
    flow.tick(4000); flow.guest.unlock(); flow.tick(20000);
    flow.holdHostSends(mode);
    flow.host.nativeEpisode('/watch/45678', 1450);
    flow.tick(2000);
    assert.match(flow.room.movie.url, /\/12345$/);
    if (mode === 'unacknowledged') flow.host.context.resetServiceSync();
    flow.holdHostSends('');
    flow.tick(2000);
    assert.match(flow.room.movie.url, /\/45678$/);
    assert.equal(flow.guest.location.pathname, '/watch/45678');
  });
}

test('service metadata ignores the previous route and retries after a dropped send', () => {
  const app = require('./app-source');
  const start = app.indexOf('function maybeSendMeta()');
  const st = { title: 'Previous title', url: 'https://www.netflix.com/watch/1' };
  const remote = { st, isAdapter: true, duration: 1200 };
  const context = vm.createContext({ isHost: true, M: remote, remote,
    S: { movie: { id: 'new', kind: 'service', url: 'https://www.netflix.com/watch/2' } },
    canonicalUrl: url => url, kindOf: movie => movie.kind,
    conn: { send: () => assert.fail('Unexpected stale metadata') } });
  vm.runInContext(app.slice(start, app.indexOf('setInterval(maybeSendMeta', start)), context);
  context.maybeSendMeta();
  st.url = context.S.movie.url; st.title = 'Current title';
  context.conn.send = () => false;
  context.maybeSendMeta();
  assert.equal(context.S.metaSent, undefined);
  let sends = 0;
  context.conn.send = message => { sends++; assert.equal(message.title, 'Current title'); return true; };
  context.maybeSendMeta(); context.maybeSendMeta();
  assert.equal(sends, 1);
});

for (const embedded of [false, true]) {
  test(`an explicitly picked Netflix episode starts playing through Netflix's initially paused frame (embedded ${embedded})`, t => {
    const flow = roomFlow(t, { paused: true, spinner: false, embedded });
    flow.tick(4000); flow.guest.unlock(); flow.tick(12000);
    assert.equal(flow.room.state.playing, false, 'an unselected paused player stays paused');
    flow.host.nativeEpisode('/watch/45678', 1450, { startsPaused: true });
    flow.tick(2400, 20);
    assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/45678');
    assert.equal(flow.room.state.playing, true);
    assert.equal(flow.host.video.paused, false);
    assert.equal(flow.guest.video.paused, false, 'the guest starts the new episode');
    assert.equal(flow.host.navigations, 0);
    assert.equal(flow.guest.hardLoads, 0);
  });

  test(`PIN recovery reaches the host title within one second (embedded ${embedded})`, t => {
    const flow = roomFlow(t, { paused: true, spinner: false, embedded });
    flow.tick(4000);
    flow.guest.unlock(); flow.tick(1000, 10);
    assert.equal(flow.guest.location.pathname, '/watch/12345');
    assert.equal(flow.guest.navigations, 1);
    flow.tick(60000);
    assert.equal(flow.guest.navigations, 1, 'the shorter wait must not reintroduce a PIN redirect loop');
  });

  test(`native pause reaches the other player within 100ms (embedded ${embedded})`, t => {
    const flow = roomFlow(t, { paused: false, spinner: false, embedded });
    flow.tick(4000); flow.guest.unlock(); flow.tick(10000);
    assert.equal(flow.guest.video.paused, false);
    flow.host.video.pause(); flow.tick(100, 5);
    assert.equal(flow.room.state.playing, false, 'the content script and party page must not stack debounce waits');
    assert.equal(flow.guest.video.paused, true);
  });

  test(`native play reaches the other player within 100ms (embedded ${embedded})`, t => {
    const flow = roomFlow(t, { paused: true, spinner: false, embedded });
    flow.tick(4000); flow.guest.unlock(); flow.tick(10000);
    assert.equal(flow.guest.video.paused, true);
    flow.host.video.play(); flow.tick(100, 5);
    assert.equal(flow.room.state.playing, true);
    assert.equal(flow.guest.video.paused, false);
  });
}

test('native play is published within 100ms and remote commands do not echo as user actions', () => {
  const host = screen({ paused: true }); host.tick(3000);
  host.video.play(); host.tick(100, 5);
  assert.equal(host.messages.filter(m => m.wp === 'user' && m.action === 'play').length, 1);
  host.command({ op: 'pause' }); host.tick(200);
  assert.equal(host.messages.filter(m => m.wp === 'user' && m.action === 'pause').length, 0);
});

test('a brief pause/play blip and pauses caused by seeking are still filtered', () => {
  const host = screen(); host.tick(3000);
  host.video.pause(); host.tick(30, 5); host.video.play(); host.tick(150, 5);
  assert.equal(host.messages.filter(m => m.wp === 'user').length, 0);
  host.emitVideo('seeking'); host.video.pause(); host.tick(1000);
  assert.equal(host.messages.filter(m => m.wp === 'user' && m.action === 'pause').length, 0);
  host.video.play(); host.emitVideo('seeked'); host.tick(4000);
  assert.equal(host.messages.filter(m => m.wp === 'user' && m.action === 'pause').length, 0);
});

test('Netflix intro skips publish the settled destination, never the temporary zero', () => {
  const host = screen(); host.tick(3000); host.messages.length = 0;
  host.autoSkip();
  host.video.currentTime = 0; host.video.readyState = 2; host.video.seeking = true;
  host.emitVideo('seeking'); host.tick(500);
  assert.equal(host.messages.filter(m => m.wp === 'user' && m.action === 'seek').length, 0);
  assert.ok(host.messages.some(m => m.wp === 'status' && m.st.hold), 'room correction waits for the native skip');
  host.video.currentTime = 95; host.video.seeking = false; host.video.readyState = 4; host.emitVideo('seeked');
  const seek = host.messages.filter(m => m.wp === 'user' && m.action === 'seek').at(-1);
  assert.equal(seek.t, 95);
});

test('an intro skip immediately after a room seek is not mistaken for that old command', () => {
  const host = screen(); host.tick(3000);
  host.command({ op: 'seek', t: 0 });
  host.messages.length = 0; host.autoSkip();
  host.video.currentTime = 0; host.emitVideo('seeking');
  host.video.currentTime = 95; host.emitVideo('seeked');
  assert.equal(host.messages.filter(m => m.wp === 'user' && m.action === 'seek').at(-1).t, 95);
});

test('a manually clicked intro skip also supersedes an earlier room seek', () => {
  const host = screen(); host.tick(3000); host.command({ op: 'seek', t: 0 }); host.messages.length = 0;
  host.nativeSkip(); host.video.currentTime = 0; host.emitVideo('seeking');
  host.video.currentTime = 95; host.emitVideo('seeked');
  assert.equal(host.messages.filter(m => m.wp === 'user' && m.action === 'seek').at(-1).t, 95);
});

test('a player pause during buffering is not published before it recovers', () => {
  const host = screen(); host.tick(3000);
  host.video.readyState = 2; host.video.pause(); host.tick(600, 10);
  assert.equal(host.messages.filter(m => m.wp === 'user').length, 0);
  host.video.readyState = 4; host.video.play(); host.tick(200, 10);
  assert.equal(host.messages.filter(m => m.wp === 'user').length, 0);
});

test('the host publishes a newly loaded title within 750ms', t => {
  const flow = roomFlow(t, { paused: true, spinner: false, embedded: true });
  flow.tick(750, 10);
  assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/12345');
  assert.equal(flow.room.movie.browsing, false);
});

for (const embedded of [false, true]) {
  test(`a Netflix episode picked in native controls reaches the guest (embedded ${embedded})`, t => {
    const flow = roomFlow(t, { paused: true, spinner: false, embedded });
    flow.tick(4000); flow.guest.unlock(); flow.tick(20000);
    assert.equal(flow.guest.location.pathname, '/watch/12345');
    flow.host.nativeEpisode('/watch/45678', 1450);
    flow.tick(2000);
    assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/45678', 'a shorter episode is not classified as an ad from the previous episode');
    assert.equal(flow.guest.location.pathname, '/watch/45678');
    assert.equal(flow.guest.navigations, 2);
    assert.equal(flow.guest.hardLoads, 0);
  });

  test(`Netflix keeps the old episode's position and sync commands out of the new episode (embedded ${embedded})`, t => {
    const flow = roomFlow(t, { paused: false, spinner: false, embedded, transportMs: 60 });
    flow.tick(4000); flow.guest.unlock(); flow.tick(12000);
    const previous = flow.room.movie.url;
    flow.host.commands.length = 0;
    flow.host.nativeEpisode('/watch/45678', 7200, { deferMedia: true });
    flow.host.command({ op: 'pause', url: previous });
    flow.host.command({ op: 'seek', t: 900, url: previous });
    flow.tick(700, 20);
    assert.equal(flow.room.movie.url, previous, 'the previous episode is still supplying the video');
    assert.equal(flow.host.video.paused, false);
    assert.ok(flow.host.video.currentTime < 600);

    flow.host.commands.length = 0;
    flow.host.loadEpisode(7200);
    flow.tick(1500, 20);
    const pick = flow.selections.at(-1).message;
    assert.equal(pick.url, 'https://www.netflix.com/watch/45678');
    assert.ok(pick.position < 6);
    assert.equal(flow.room.state.playing, true);
    assert.equal(flow.host.video.paused, false);
    assert.equal(flow.host.commands.some(cmd => cmd.op === 'pause' || cmd.op === 'seek' && cmd.t > 15), false);
    assert.equal(flow.host.navigations, 0);
    assert.equal(flow.guest.hardLoads, 0);
  });
}

test('a deliberate pause while the selected Netflix episode is loading takes precedence', t => {
  const flow = roomFlow(t, { paused: false, spinner: false, embedded: true });
  flow.tick(4000); flow.guest.unlock(); flow.tick(12000);
  flow.host.nativeEpisode('/watch/45678', 1450, { deferMedia: true });
  flow.host.nativePauseButton();
  flow.host.loadEpisode(1450, true);
  flow.tick(2400, 20);
  assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/45678');
  assert.equal(flow.room.state.playing, false);
  assert.equal(flow.host.video.paused, true);
  assert.equal(flow.guest.video.paused, true, 'the guest follows the deliberate pause');
});

test('Netflix local guest autoplay cannot replace the room episode and a queued advance targets the exact episode', t => {
  const flow = roomFlow(t, { paused: true, spinner: false, embedded: false });
  flow.tick(4000); flow.guest.unlock(); flow.tick(20000);
  flow.guest.location.pathname = '/watch/23456'; // Netflix got there ahead of the host.
  flow.guest.video.currentTime = 3;
  flow.tick(1200);
  assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/12345');
  flow.guest.command({ op: 'next', url: 'https://www.netflix.com/watch/23456' });
  flow.tick(1200);
  assert.equal(flow.guest.navigations, 1, 'a late next command must leave the already-correct player alone');
  flow.host.location.pathname = '/watch/23456';
  flow.host.video.currentTime = 4;
  flow.tick(2000);
  assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/23456');
  assert.equal(flow.guest.location.pathname, '/watch/23456');
});

test('a guest can still deliberately select a Netflix episode after joining', t => {
  const flow = roomFlow(t, { paused: true, spinner: false, embedded: false });
  flow.tick(4000); flow.guest.unlock(); flow.tick(20000);
  flow.guest.nativeEpisode('/watch/34567', 1450);
  flow.tick(2000);
  assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/34567');
  assert.equal(flow.host.location.pathname, '/watch/34567');
});

test('pause reaches the guest within 200ms with 50ms latency on each network leg', t => {
  const flow = roomFlow(t, { paused: false, spinner: false, embedded: true, transportMs: 50 });
  flow.tick(4000, 10); flow.guest.unlock(); flow.tick(10000, 10);
  assert.equal(flow.guest.video.paused, false);
  flow.host.video.pause(); flow.tick(175, 5);
  assert.equal(flow.guest.video.paused, false, 'the fixture must include the network delivery delay');
  flow.tick(25, 5);
  assert.equal(flow.guest.video.paused, true);
});

test('a PIN gate that reappears during the shorter recovery wait still blocks navigation', t => {
  const flow = roomFlow(t, { paused: true, spinner: false, embedded: true });
  flow.tick(4000); flow.guest.unlock(); flow.tick(250);
  flow.guest.lock(); flow.tick(2000);
  assert.equal(flow.guest.navigations, 0);
  flow.guest.unlock(); flow.tick(1000, 10);
  assert.equal(flow.guest.navigations, 1);
  assert.equal(flow.guest.location.pathname, '/watch/12345');
});

test('a transient host status loss retries publication instead of remaining in browse mode forever', t => {
  const flow = roomFlow(t, { paused: true, spinner: false, embedded: true });
  flow.tick(250);
  flow.holdHostReports(true); flow.host.context.remote.st = null;
  flow.tick(2000);
  assert.equal(flow.room.movie.browsing, true);
  flow.holdHostReports(false); flow.tick(3000);
  assert.equal(flow.room.movie.browsing, false);
  assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/12345');
});

for (const embedded of [false, true]) {
  test(`a playing host publishes its title and the guest catches up after PIN unlock (embedded ${embedded})`, t => {
    const flow = roomFlow(t, { paused: false, spinner: true, embedded });
    flow.tick(4000);
    assert.equal(flow.room.movie.browsing, false);
    assert.equal(flow.room.state.playing, true);
    flow.guest.unlock(); flow.tick(20000);
    assert.equal(flow.guest.location.pathname, '/watch/12345');
    assert.equal(flow.guest.video.paused, false);
    assert.ok(Math.abs(flow.guest.video.currentTime - flow.host.video.currentTime) < 2, 'the sync engine aligns both players');
    assert.equal(flow.guest.hardLoads, 0);
  });
}

for (const embedded of [false, true]) for (const spinner of [false, true]) {
  test(`paused host publishes the title through the room before guest PIN recovery (embedded ${embedded}, spinner ${spinner})`, t => {
    const flow = roomFlow(t, { paused: true, spinner, embedded });
    flow.tick(4000);
    assert.equal(flow.room.movie.browsing, false, 'the room must leave browse mode even if the host pauses while waiting');
    assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/12345');
    assert.equal(flow.room.movie.title, 'Akka · E1 The Sisterhood');
    assert.equal(flow.room.state.playing, false);
    assert.equal(flow.room.state.position, 480);
    assert.equal(flow.selections[0].index, 0, 'the host supplies the destination through production status routing');
    assert.equal(flow.guest.navigations, 0, 'the guest stays on the PIN gate until it is unlocked');
    flow.guest.unlock(); flow.tick(20000);
    assert.equal(flow.guest.location.pathname, '/watch/12345');
    assert.equal(flow.guest.video.currentTime, 480, 'the production sync engine aligns to the paused host frame');
    assert.equal(flow.guest.video.paused, true);
    assert.equal(flow.guest.hardLoads, 0);
    flow.tick(60000);
    assert.equal(flow.guest.navigations, 1, 'the unlocked Netflix document remains stable');
    assert.equal(flow.room.movie.url, 'https://www.netflix.com/watch/12345');
  });
}
test('Netflix previews are never reported as room playback and foreign navigation is ignored', () => {
  const guest = screen({ pathname: '/browse' }); guest.tick(5000);
  assert.equal(guest.messages.some(message => message.wp === 'status'), false);
  guest.navigate('https://www.netflix.com/watch/12345', 'another-extension');
  guest.navigate('https://evil.example/watch/12345'); guest.tick(5000);
  assert.equal(guest.navigations, 0);
});
test('a failed native route does not repeatedly reload Netflix or reset its PIN session', () => {
  const guest = screen({ pathname: '/browse' }); guest.routerWorks = false;
  guest.navigate('https://www.netflix.com/watch/12345'); guest.tick(3000);
  for (let i = 0; i < 10; i++) { guest.navigate('https://www.netflix.com/watch/12345'); guest.tick(15000); }
  assert.equal(guest.navigations, 1);
  assert.equal(guest.hardLoads, 0);
});

test('guest arrival is confirmed by playable video, not a /watch URL carrying a PIN gate', () => {
  const app = require('./app-source'), start = app.indexOf('let keepOffSince =');
  let tick, now = 1000;
  const moves = [];
  const remote = { present: true, linked: false, pageUrl: 'https://www.netflix.com/watch/12345', signingIn: true, readyState: 0, page: { at: now } };
  const context = vm.createContext({ remote, isHost: false, isTheater: false, S: { movie: { kind: 'service', service: 'netflix', url: remote.pageUrl } },
    kindOf: m => m.kind, canonicalUrl: url => url || '', serviceOfUrl: () => 'netflix', serviceName: () => 'Netflix',
    Date: { now: () => now }, performance: { now: () => now }, setInterval: fn => { tick = fn; }, toast() {},
  });
  remote.navigate = url => moves.push(url);
  vm.runInContext(app.slice(start, app.indexOf('// top bar camera', start)), context);
  tick();
  remote.signingIn = false; remote.pageUrl = 'https://www.netflix.com/browse';
  now = 20000; remote.page.at = now; tick(); now += 3500; remote.page.at = now; tick();
  assert.deepEqual(moves, ['https://www.netflix.com/watch/12345']);
});
