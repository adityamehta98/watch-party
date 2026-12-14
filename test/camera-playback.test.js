'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function audioFixture() {
  const source = read('public/js/ui/social.js'), listeners = {}, notices = [], elements = [];
  const person = { media: { cam: false, mic: true } };
  const button = { hidden: true, addEventListener(type, fn) { this[type] = fn; } };
  let allowed = false;
  const document = { addEventListener: (type, fn) => { listeners[type] = fn; }, body: { appendChild: el => { el.isConnected = true; } },
    createElement: tag => { const element = { tag, src: '', isConnected: false, plays: 0, paused: true,
      addEventListener(type, fn) { this[type + 'Handler'] = fn; },
      play() { this.plays++; this.paused = !allowed; return allowed ? Promise.resolve() : Promise.reject({ name: 'NotAllowedError' }); },
      pause() { this.paused = true; }, remove() { this.isConnected = false; } }; elements.push(element); return element; } };
  const context = vm.createContext({ document, S: { peers: new Map([['partner', person]]) },
    $: () => button,
    toast: (...args) => notices.push(args) });
  vm.runInContext(source.slice(source.indexOf('// Video tiles are always silent.'), source.indexOf('function placeTiles()')), context);
  return { context, person, button, elements, notices, listeners, allow: () => { allowed = true; } };
}

test('mic-only participants get one audio output, with explicit user activation if needed', async () => {
  const f = audioFixture(); f.context.getPeerAudio('partner').src = 'blob:one'; f.context.renderPeerAudio(); await tick();
  assert.equal(f.elements.length, 1); assert.equal(f.elements[0].tag, 'audio');
  assert.equal(f.notices.length, 1); assert.equal(f.notices[0][1].actions[0].label, 'Enable audio');
  f.context.renderPeerAudio(); assert.equal(f.elements.length, 1, 'rerenders do not duplicate microphone audio');
  assert.equal(f.button.hidden, false, 'audio remains discoverable after a toast goes away');
  f.allow(); f.button.click(); await tick();
  assert.equal(f.button.hidden, true);
  const plays = f.elements[0].plays; f.listeners.pointerdown(); await tick();
  assert.equal(f.elements[0].plays, plays, 'unlocked audio is not restarted on every click');
  f.person.media.mic = false; f.context.renderPeerAudio();
  const output = f.elements[0];
  assert.equal(output.paused, true);
  output.src = '';
  f.context.renderPeerAudio();
  assert.equal(f.context.getPeerAudio('partner'), output, 'mute retains the activated output');
  output.src = 'blob:two';
  f.context.renderPeerAudio(); assert.equal(output.paused, true, 'the new session waits until unmuted');
  f.person.media.mic = true; f.context.renderPeerAudio(); await tick();
  assert.equal(output.paused, false);
  output.pause(); output.pauseHandler(); await tick();
  assert.equal(output.paused, false, 'unexpected playback pause recovers');
  f.context.S.peers.clear(); f.context.renderPeerAudio();
  assert.equal(output.isConnected, false);
});

test('camera playback never switches to an autoplay fallback', async () => {
  const f = audioFixture(), video = { muted: true, play: () => Promise.resolve() };
  f.context.playCameraVideo(video); await tick(); assert.equal(f.notices.length, 0);
  video.play = () => Promise.reject({ name: 'NotAllowedError', message: 'Camera playback denied' });
  f.context.playCameraVideo(video); await tick();
  assert.equal(f.notices[0][0], 'Camera playback denied'); assert.equal(video.muted, true);
});

test('camera silence clears the old decoder without a packet, with bounded independent repairs', () => {
  let now = 0, next = 0;
  const timers = new Map();
  const time = (ms) => {
    now += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.callback();
  };
  const context = vm.createContext({
    URL: { revokeObjectURL() {} }, performance: { now: () => now },
    setTimeout(callback, delay) { timers.set(++next, { callback, at: now + delay }); return next; },
    clearTimeout: id => timers.delete(id),
  });
  const src = read('public/js/camera-relay.js').replace(/^import .*$/m, '').replace('export class', 'class');
  const CameraRelay = vm.runInContext(src + '\nCameraRelay', context);
  const sent = [], gone = [], errors = [], finished = [];
  const relay = new CameraRelay({ send: message => sent.push(message), onPeerGone: id => gone.push(id),
    onVideoState: id => finished.push(id),
    onError: error => errors.push(error.message), renderPeerAudio() {} });
  const element = { pause() {}, removeAttribute() {}, load() {}, remove() {} };
  const video = { id: 'guest001', session: 'last-camera-session', peers: relay.peers, element, audio: false,
    stream: { getTracks: () => [] }, lastPacketAt: now };
  relay.peers.set(video.id, video);
  relay.audioPeers.set(video.id, { ...video, audio: true, peers: relay.audioPeers });
  relay.watchPeer(video);
  time(9999);
  assert.equal(sent.length, 0);
  time(1);
  assert.deepEqual(gone, [video.id]);
  assert.equal(relay.peers.has(video.id), false);
  assert.equal(relay.audioPeers.has(video.id), true);
  assert.equal(sent[0].session, video.session);
  time(5500); time(5500); time(5500);
  assert.equal(sent.length, 3);
  assert.equal(errors.length, 1);
  assert.deepEqual(finished, [video.id], 'the gallery is updated after terminal recovery');
  assert.equal(relay.repairs.has('video:' + video.id), false, 'a missing feed is no longer displayed as reconnecting');
  assert.equal(timers.size, 0);
  relay.closePeer(video.id);
});

test('socket send failures reduce camera bitrate without restarting the microphone', async () => {
  let next = 0, rejectVideo = true;
  const timers = new Map();
  class Recorder {
    static isTypeSupported() { return true; }
    constructor(_stream, opts) { this.videoBitsPerSecond = opts.videoBitsPerSecond; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  }
  const context = vm.createContext({ MediaRecorder: Recorder, MediaSource: Recorder, MediaStream: class {},
    HTMLVideoElement: class { captureStream() {} }, crypto: { randomUUID: () => 'camera-session00' + ++next },
    WpCameraProtocol: require('../public/js/camera-protocol'),
    setTimeout(fn, delay) { timers.set(++next, { fn, delay }); return next; }, clearTimeout: id => timers.delete(id) });
  const src = read('public/js/camera-relay.js').replace(/^import .*$/m, '').replace('export class', 'class');
  const CameraRelay = vm.runInContext(src + '\nCameraRelay', context);
  const relay = new CameraRelay({ send() {}, sendBinary: (_packet, kind) => kind !== 'video' || !rejectVideo });
  await relay.setLocalTrack('video', { readyState: 'live' });
  await relay.setLocalTrack('audio', { readyState: 'live' });
  relay.connect();
  const original = relay.publishers.video, mic = relay.publishers.audio;
  assert.equal(original.recorder.videoBitsPerSecond, 360000);
  original.recorder.ondataavailable({ data: { size: 3, arrayBuffer: async () => Uint8Array.of(1, 2, 3).buffer } });
  await original.pending;
  assert.equal(original.recorder.state, 'inactive');
  rejectVideo = false;
  const [id, restart] = [...timers].find(([, task]) => task.delay === 300);
  timers.delete(id); restart.fn();
  assert.equal(relay.publishers.video.recorder.videoBitsPerSecond, 220000);
  assert.equal(relay.publishers.audio, mic);
  relay.closeAll();
});

test('publisher queue overflow enters visible recovery and the audio watchdog catches missing chunks', async () => {
  let next = 0;
  const timers = new Map(), sent = [], retry = [], recorders = [];
  class Recorder {
    static isTypeSupported() { return true; }
    constructor() { recorders.push(this); }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
  }
  const context = vm.createContext({ MediaRecorder: Recorder, MediaSource: Recorder,
    MediaStream: class {}, crypto: { randomUUID: () => 'testsession' + ++next },
    WpCameraProtocol: require('../public/js/camera-protocol'),
    setTimeout(callback, delay) { timers.set(++next, { callback, delay }); return next; },
    clearTimeout: id => timers.delete(id),
  });
  const src = read('public/js/camera-relay.js').replace(/^import .*$/m, '').replace('export class', 'class');
  const CameraRelay = vm.runInContext(src + '\nCameraRelay', context);
  const relay = new CameraRelay({ send: message => sent.push(message), sendBinary: () => true,
    onLocalRetry: () => retry.push(relay.retrying.has('audio')) });
  await relay.setLocalTrack('audio', { readyState: 'live' });
  relay.connect();
  recorders[0].ondataavailable({ data: { size: 1024 * 1024 + 1 } });
  assert.equal(recorders[0].state, 'inactive');
  assert.equal(sent.at(-1).type, 'camera-stop');
  assert.deepEqual(retry, [true]);
  const runTimer = delay => {
    const [id, task] = [...timers].find(([, value]) => value.delay === delay);
    timers.delete(id); task.callback();
  };
  runTimer(300);
  assert.equal(recorders.length, 2);
  recorders[1].ondataavailable({ data: { size: 1, arrayBuffer: async () => new ArrayBuffer(1) } });
  await relay.publishers.audio.pending;
  assert.deepEqual(retry, [true, false]);
  runTimer(6000);
  assert.equal(recorders[1].state, 'inactive');
  assert.deepEqual(retry, [true, false, true]);
  relay.closeAll();
  assert.equal(timers.size, 0);
});

for (const file of ['extension/service.js', 'extension/sidebar.js']) test(`${file} retains ICE received before its local presentation offer`, async () => {
  const sent = [], pcs = [];
  class PC {
    constructor() { this.candidates = []; pcs.push(this); }
    async setRemoteDescription(sdp) { this.remoteDescription = sdp; }
    async setLocalDescription(sdp) { this.localDescription = sdp; }
    async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
    async addIceCandidate(ice) { this.candidates.push(ice); }
    close() {}
  }
  const context = vm.createContext({ RTCPeerConnection: PC, send: m => sent.push(m), renderCams() {}, renderFaces() {},
    host: null, ui: null, pc: null, pendingIce: [], streams: new Map(), console });
  const source = read(file);
  vm.runInContext(source.slice(source.indexOf('function closeRtc()'), source.indexOf(file.endsWith('sidebar.js') ? '// ------------------------------------------------ your clicks' : '  // hide the buttons')), context);
  const candidate = { candidate: 'early' }; await context.onRtc({ ice: candidate }); await context.onRtc({ sdp: { type: 'offer' } });
  assert.deepEqual(pcs[0].candidates, [candidate]);
  pcs[0].connectionState = 'failed'; pcs[0].onconnectionstatechange();
  assert.ok(sent.some(message => message.data.restart));
});
