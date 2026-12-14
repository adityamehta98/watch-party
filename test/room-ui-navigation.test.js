'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/js/ui/social.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

function node(dataset = {}) {
  const classes = new Set(), attributes = new Map(), listeners = {};
  return {
    dataset, attributes, listeners,
    setAttribute(name, value) { attributes.set(name, value); },
    addEventListener(type, fn) { listeners[type] = fn; },
    focus() { this.focused = true; },
    closest() { return this; },
    classList: {
      toggle(name, on = !classes.has(name)) { if (on) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
    },
  };
}

test('sidebar keyboard navigation selects each guest-visible tab without triggering playback keys', () => {
  const tabs = ['chat', 'people', 'observatory', 'library', 'settings'].map(tab => node({ tab }));
  tabs.at(-1).classList.add('host-only');
  const panels = tabs.map(tab => node({ panel: tab.dataset.tab }));
  const open = node({ openTab: 'library' }), nav = node(), button = node(), room = node();
  const store = new Map([['wp.sidebar', false]]);
  let loaded = 0;
  const context = vm.createContext({
    $: selector => ({ '.tabs': nav, '#sidebarBtn': button, '#tab-library': tabs[3] }[selector] || {}),
    $$: selector => ({ '.tab': tabs, '.panel': panels, '[data-open-tab]': [open] }[selector]),
    S: {}, room, store, isHost: false, document: {}, renderBadges() {}, loadLibrary() { loaded++; },
  });
  vm.runInContext(section('let tabRevision', 'const localPreview'), context);
  assert.deepEqual(tabs.map(tab => tab.tabIndex), [0, -1, -1, -1, -1]);
  for (const [from, key, to] of [[0, 'ArrowLeft', 3], [3, 'ArrowRight', 0], [0, 'End', 3], [3, 'Home', 0], [0, 'ArrowRight', 1]]) {
    let blocked = false, prevented = false;
    nav.listeners.keydown({
      key, target: tabs[from], stopPropagation() { blocked = true; }, preventDefault() { prevented = true; },
    });
    assert.equal(context.S.tab, tabs[to].dataset.tab);
    assert.equal(panels.filter(panel => panel.classList.contains('active'))[0], panels[to]);
    assert.equal(tabs[to].attributes.get('aria-selected'), 'true');
    assert.equal(tabs[to].tabIndex, 0);
    assert.equal(tabs[to].focused && blocked && prevented, true);
  }
  context.isHost = true;
  nav.listeners.keydown({ key: 'End', target: tabs[1], stopPropagation() {}, preventDefault() {} });
  assert.equal(context.S.tab, 'settings');
  open.listeners.click();
  assert.equal(context.S.tab, 'library');
  assert.equal(room.classList.contains('no-sidebar'), false);
  assert.equal(store.get('wp.sidebar'), true);
  assert.equal(loaded, 3);
});

test('a delayed pointer transition cannot overwrite a newer keyboard tab selection', () => {
  const tabs = ['chat', 'people', 'library'].map(tab => node({ tab }));
  const panels = tabs.map(tab => node({ panel: tab.dataset.tab }));
  const transitions = [], nav = node(), button = node();
  const context = vm.createContext({
    $: selector => ({ '.tabs': nav, '#sidebarBtn': button }[selector] || {}),
    $$: selector => ({ '.tab': tabs, '.panel': panels }[selector] || []),
    S: {}, room: node(), isHost: true, store: { get: () => true },
    document: { startViewTransition: fn => transitions.push(fn) }, visuals: { motion: true },
    renderBadges() {}, loadLibrary() {},
  });
  vm.runInContext(section('let tabRevision', 'const localPreview'), context);
  tabs[2].listeners.click();
  nav.listeners.keydown({ key: 'ArrowRight', target: tabs[0], stopPropagation() {}, preventDefault() {} });
  transitions[0]();
  assert.equal(context.S.tab, 'people');
  assert.equal(tabs[1].focused, true);
  assert.equal(tabs[1].tabIndex, 0);
});

function captureFixture() {
  const requests = [], sent = [], errors = [], buttons = new Map();
  const prefs = new Map();
  const input = { kind: 'audio', stopped: false, stop() { this.stopped = true; }, addEventListener() {} };
  const mesh = {
    local: { audio: null, video: null },
    async setLocalTrack(kind, track) { this.local[kind]?.stop(); this.local[kind] = track; },
  };
  const S = { cam: false, mic: false, perms: { camera: true }, _headphoneTip: true };
  const context = vm.createContext({
    $: id => { if (!buttons.has(id)) buttons.set(id, node()); return buttons.get(id); },
    S, mesh, isHost: false, MediaStream: class {}, window: { isSecureContext: true },
    navigator: { mediaDevices: { getUserMedia: constraints => new Promise((resolve, reject) => requests.push(Object.assign(resolve, { reject, constraints }))) } },
    store: { get: (key, fallback) => prefs.get(key) ?? fallback, set: (key, value) => prefs.set(key, value) },
    icon: name => name, renderMoreControls() {}, renderCams() {}, theaterReportSoon() {}, noPerm() {},
    conn: { send(message) { sent.push(message); } }, toast(message) { errors.push(message); },
  });
  vm.runInContext(section('const localPreview', 'const tiles'), context);
  return { context, requests, sent, errors, buttons, input, mesh, S, prefs };
}

test('camera input changes only after successful capture and never replaces the microphone', async () => {
  const f = captureFixture();
  const old = { ...f.input, kind: 'video' }, replacement = { ...old };
  f.S.cam = true;
  f.mesh.local.video = old;
  f.mesh.local.audio = f.input;
  let switchCamera = f.context.startLocal('video', 'camera-two');
  assert.equal(f.requests[0].constraints.video.deviceId.exact, 'camera-two');
  f.requests[0].reject(Object.assign(Error('Device removed'), { name: 'NotFoundError' }));
  await switchCamera;
  assert.equal(f.mesh.local.video, old);
  assert.equal(f.prefs.has('wp.cameraDevice'), false);
  switchCamera = f.context.startLocal('video', 'camera-two');
  f.requests[1]({ getTracks: () => [replacement] });
  await switchCamera;
  assert.equal(f.mesh.local.audio, f.input);
  assert.equal(f.mesh.local.video, replacement);
  assert.equal(old.stopped, true);
  assert.equal(f.prefs.get('wp.cameraDevice'), 'camera-two');
});

test('a mic request completing after a mute or teardown cannot restart capture', async () => {
  for (const cancel of ['stopLocal', 'cancelLocalMediaRequests']) {
    const f = captureFixture();
    const started = f.context.startLocal('audio');
    assert.equal(f.buttons.get('#tbMic').attributes.get('aria-busy'), 'true');
    await f.context[cancel]('audio');
    f.requests[0]({ getTracks: () => [f.input] });
    await started;
    assert.equal(f.input.stopped, true);
    assert.equal(f.S.mic, false);
    assert.equal(f.mesh.local.audio, null);
    assert.ok(f.sent.every(message => !message.mic));
  }
});

test('permission revocation refuses a late capture and a valid retry shows the mic state', async () => {
  const f = captureFixture();
  let started = f.context.startLocal('audio');
  await f.context.startLocal('audio');
  assert.equal(f.requests.length, 1);
  f.S.perms.camera = false;
  f.requests[0]({ getTracks: () => [f.input] });
  await started;
  assert.equal(f.input.stopped, true);
  assert.equal(f.S.mic, false);
  f.S.perms.camera = true;
  const track = { ...f.input, stopped: false };
  const popout = node();
  f.S.pipWin = { document: { querySelector: selector => selector.includes('mic') ? popout : null } };
  started = f.context.startLocal('audio');
  f.requests[1]({ getTracks: () => [track] });
  await started;
  assert.equal(f.S.mic, true);
  assert.equal(f.mesh.local.audio, track);
  for (const button of [popout, f.buttons.get('#micBtn'), f.buttons.get('#tbMic')]) {
    assert.equal(button.attributes.get('aria-pressed'), 'true');
    assert.equal(button.attributes.get('aria-busy'), 'false');
    assert.equal(button.title, 'Turn microphone off');
  }
  await f.context.stopLocal('audio');
  assert.equal(track.stopped, true);
  assert.equal(popout.attributes.get('aria-pressed'), 'false');
  assert.equal(f.errors.length, 0);
});

test('the camera gallery remains in the pop-out across theater changes and returns to the current layout', () => {
  const moves = [];
  let played = 0, laidOut = 0;
  const cameraBox = { querySelectorAll: () => [{ play() { played++; return Promise.resolve(); } }] };
  const chatFloat = {};
  const stage = {
    insertBefore(el, before) { assert.equal(before, chatFloat); moves.push('stage'); el.parentNode = this; },
  };
  const sidebar = { appendChild(el) { moves.push('sidebar'); el.parentNode = this; } };
  const popup = {};
  cameraBox.parentNode = popup;
  const S = { pipWin: popup };
  let theater = false;
  const context = vm.createContext({
    S, cameraBox, stage, $: selector => ({ '#sideCams': sidebar, '#chatFloat': chatFloat })[selector],
    theaterSvc: () => theater, placeTiles() { laidOut++; },
  });
  vm.runInContext(section('function placeCameraGallery()', 'function renderCams()'), context);
  context.placeCameraGallery();
  theater = true;
  context.placeCameraGallery();
  assert.deepEqual(moves, []);
  S.pipWin = null;
  context.placeCameraGallery();
  context.placeCameraGallery();
  assert.equal(cameraBox.parentNode, sidebar);
  theater = false;
  context.placeCameraGallery();
  assert.equal(cameraBox.parentNode, stage);
  assert.deepEqual(moves, ['sidebar', 'stage']);
  assert.equal(played, 2);
  assert.equal(laidOut, 2);
});

test('a camera started while the gallery is in PiP renders in the PiP document', () => {
  const video = { style: {} }, image = {}, label = {};
  const tile = node();
  tile.querySelector = selector => ({ video, '.avatar': image, '.label': label }[selector]);
  const popup = { cameras: [] };
  const cameraBox = { parentNode: popup, appendChild(el) { this.parentNode.cameras.push(el); } };
  const localTrack = { kind: 'video' }, localPreview = {
    tracks: [],
    getVideoTracks() { return this.tracks; },
    addTrack(track) { this.tracks.push(track); },
    removeTrack(track) { this.tracks = this.tracks.filter(current => current !== track); },
  };
  let videoPlayCalls = 0;
  const context = vm.createContext({
    S: { cam: true, mic: false, peers: new Map(), remoteStreams: new Map(), name: 'Self' },
    mesh: { local: { video: localTrack } }, document: { createElement: () => tile },
    $: () => null, cameraBox, tiles: new Map(), localPreview, clientId: 'self',
    renderPeerAudio() {}, placeTiles() {}, avatar() {}, esc: String, icon: String,
    playCameraVideo() { videoPlayCalls++; },
  });
  vm.runInContext(section('function renderCams()', 'if (window.ResizeObserver)'), context);
  context.renderCams();
  context.renderCams();
  assert.deepEqual(popup.cameras, [tile]);
  assert.deepEqual(localPreview.tracks, [localTrack]);
  assert.equal(video.srcObject, localPreview);
  assert.equal(videoPlayCalls, 1);
});
