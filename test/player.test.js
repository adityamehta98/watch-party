'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '../public/js', name), 'utf8');
const moduleOf = name => import(`data:text/javascript;base64,${Buffer.from(read(name)).toString('base64')}`);

class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
  }
  removeEventListener(event, fn) { this.listeners.get(event)?.delete(fn); }
  emit(event, data = {}) { for (const fn of this.listeners.get(event) || []) fn(data); }
}

async function playerFixture() {
  const { syncTuning, APPLE_PROFILE } = await moduleOf('sync.js');
  let now = 10000;
  const timers = new Map();
  let timerId = 0;
  const context = vm.createContext({
    PLATFORM: { appleMobile: true, device: 'iPad' }, syncTuning, APPLE_PROFILE,
    document: new Events(), performance: { now: () => now },
    setInterval() {}, setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(read('player.js').replace(/^import .*;$/gm, '').replace(/export /g, '') + '\nglobalThis.Player = SyncPlayer;', context);
  const video = new Events();
  let time = 0;
  Object.assign(video, {
    currentSrc: '/episode.m3u8', readyState: 4, paused: true, seeking: false,
    playbackRate: 1, muted: false, seeks: [], pauses: 0, plays: 0,
    buffered: { length: 1, start: () => 0, end: () => 1000 },
    querySelectorAll: () => [], load() {}, removeAttribute() {},
    pause() { this.pauses++; this.paused = true; },
    play() { this.plays++; this.paused = false; return Promise.resolve(); },
  });
  Object.defineProperty(video, 'currentTime', {
    get: () => time,
    set(value) { time = value; this.seeks.push(value); this.seeking = true; this.emit('seeking'); },
  });
  let rate = 1;
  video.rateWrites = [];
  Object.defineProperty(video, 'playbackRate', {
    get: () => rate,
    set(value) { rate = value; this.rateWrites.push(value); },
  });
  const clock = { synced: true, now: () => now, rtt: 100 };
  const player = new context.Player({ video, clock, onStatus() {}, onChange() {} });
  player.setMovie({ id: 'ep1', hls: '/episode.m3u8' });
  return {
    video, player, timers,
    advance(ms, playing = true) { now += ms; if (playing && !video.paused && !video.seeking) time += ms / 1000 * video.playbackRate; },
    finishSeek() { video.seeking = false; video.emit('seeked'); },
    time(value) { time = value; },
    state(patch = {}) { player.setState({ movieId: 'ep1', playing: true, position: 100, anchor: now, seq: 1, ...patch }); },
  };
}

test('progress reports carry the actual media position and episode identity across resume seeks', async () => {
  const f = await playerFixture();
  f.video.duration = 1440;
  f.state({ playing: false, position: 360 });
  let status = f.player.status();
  assert.equal(status.movieId, 'ep1');
  assert.equal(status.seeking, true, 'initial metadata is not a settled playback report');
  f.finishSeek();
  f.time(360);
  status = f.player.status();
  assert.equal(status.position, 360);
  assert.equal(status.duration, 1440);
  assert.equal(status.ready, true);
  f.advance(8 * 3600 * 1000, false);
  assert.equal(f.player.status().position, 360, 'the saved timestamp comes from media, not the advancing room clock');
  f.video.ended = true;
  f.time(1440);
  assert.equal(f.player.status().ended, true);
});

test('iPad HLS seeks resume without repeated pause/seek cycles', async () => {
  const f = await playerFixture();
  f.state();
  assert.equal(f.video.seeks.length, 1);
  assert.equal(f.video.plays, 1, 'play must run even when the initial correction seeks');
  assert.equal(f.video.pauses, 0);
  assert.ok(f.video.seeks[0] < 100.9, 'latency compensation must fit inside the Apple threshold');
  f.advance(1200, false);
  f.finishSeek();
  for (let i = 0; i < 4; i++) { f.advance(200); f.player.correct(); }
  assert.equal(f.video.seeks.length, 1, 'decoder gets time to settle');
  f.advance(400); f.player.correct();
  assert.equal(f.video.seeks.length, 1, 'seek latency inside the tolerance must not restart playback');
  for (let i = 0; i < 15; i++) { f.advance(200); f.player.correct(); }
  assert.equal(f.video.seeks.length, 1, 'playback continues after the correction');
  assert.equal(f.video.pauses, 0);
});

test('buffering after a seek is not restarted every sync tick', async () => {
  const f = await playerFixture();
  f.state(); f.finishSeek(); f.video.readyState = 2;
  for (let i = 0; i < 30; i++) { f.advance(200, false); f.player.correct(); }
  assert.equal(f.video.seeks.length, 1);
  f.state({ position: 300, seq: 2 });
  assert.equal(f.video.seeks.length, 2, 'a new user seek takes effect during recovery');
  assert.ok(f.video.seeks[1] >= 300);
});

test('native buffering never chases the advancing room clock with repeated seeks', async () => {
  const f = await playerFixture();
  f.time(100); f.state();
  f.video.readyState = 2;
  for (let i = 0; i < 200; i++) { f.advance(200, false); f.player.correct(); }
  assert.equal(f.video.seeks.length, 0, 'slow incoming data must be allowed to reach the decoder');
  f.state({ position: 200, seq: 2 });
  assert.equal(f.video.seeks.length, 1, 'a user seek still applies immediately while buffering');
});

test('YouTube skips bypass drift timers and replace an in-flight seek immediately', async () => {
  const f = await playerFixture();
  f.video.isAdapter = true;
  f.video.syncProfile = { hardSeek: .75, pausedEps: .3, rate: false, settle: true, driftHold: 1000, seekCooldown: 4000 };
  f.time(100); f.video.paused = false; f.player.aligned = true;
  f.state(); f.video.holdUntil = 999999; f.video.externalChangeAt = 10000;
  f.state({ position: 110, seq: 2 });
  assert.equal(f.video.seeks.length, 1, 'the key press must issue seekTo in the same turn');
  f.video.seekingTarget = f.video.seeks[0]; f.time(100);
  f.state({ position: 120, seq: 3 });
  assert.equal(f.video.seeks.length, 2, 'the next key press must not wait for the previous seek');
  assert.ok(f.video.seeks[1] >= 120);
  f.video.seekingTarget = f.video.seeks[1];
  f.state({ position: 120, anchor: 10001, seq: 4 });
  assert.equal(f.video.seeks.length, 2, 'the server echo must not repeat an already pending seek');
});

test('pause then play cancels an obsolete pending play attempt without waiting for its timeout', async () => {
  const f = await playerFixture();
  f.video.isAdapter = true; f.video.syncProfile = { hardSeek: .75, rate: false };
  f.time(100);
  let calls = 0;
  f.video.play = () => { calls++; return new Promise(() => {}); };
  f.state(); assert.equal(calls, 1); assert.equal(f.player.playPending, true);
  f.state({ playing: false, seq: 2 }); assert.equal(f.player.playPending, false);
  f.video.seeking = true; f.video.seekingTarget = 100;
  f.state({ playing: true, seq: 3 }); assert.equal(calls, 2);
});

test('recreating the YouTube frame for quality settings clears an obsolete play attempt', async () => {
  const f = await playerFixture();
  f.video.isAdapter = true; f.video.syncProfile = { hardSeek: .75, settle: true, rate: false };
  f.time(100); let calls = 0;
  f.video.play = () => { calls++; return new Promise(() => {}); };
  f.state(); f.finishSeek(); assert.equal(calls, 1);
  f.video.emit('loadedmetadata'); assert.equal(calls, 2);
});

test('continuous iPad playback never adjusts speed or seeks for small timestamp jitter', async () => {
  const f = await playerFixture();
  f.time(100); f.video.paused = false; f.state();
  for (let i = 0; i < 300; i++) {
    f.advance(200);
    f.time(f.player.expected() + (i % 2 ? 0.4 : -0.6));
    f.player.correct();
  }
  assert.equal(f.video.seeks.length, 0);
  assert.equal(f.video.pauses, 0);
  assert.equal(f.video.rateWrites.length, 0, 'normal viewing must not touch the Apple playback rate');
});

test('iPad drift must persist before a correction and cannot trigger another seek every second', async () => {
  const f = await playerFixture();
  f.time(100); f.video.paused = false; f.state();
  f.time(97); f.player.correct();
  for (let i = 0; i < 9; i++) { f.advance(200); f.player.correct(); }
  assert.equal(f.video.seeks.length, 0, 'transient drift is allowed to recover');
  f.advance(200); f.player.correct();
  assert.equal(f.video.seeks.length, 1);
  f.finishSeek(); f.time(f.player.expected() - 3);
  for (let i = 0; i < 45; i++) { f.advance(200); f.player.correct(); }
  assert.equal(f.video.seeks.length, 1, 'a decoder lag must not cause a seek loop');
  f.state({ position: 200, seq: 2 });
  assert.equal(f.video.seeks.length, 2, 'an explicit user seek bypasses the drift cooldown');
});

test('iPad anime and catalog streams use native HLS before ManagedMediaSource', async () => {
  const { deliverySources } = await moduleOf('capabilities.js');
  for (const kind of ['anime', 'catalog', 'file']) {
    const sources = deliverySources({ kind, hls: '/stream.m3u8' }, { hls: true, mse: true, nativeHlsPreferred: true }, 'key');
    assert.equal(sources[0].type, 'native-hls');
    assert.equal(sources[1].type, 'hls-js');
  }
});

test('play starts while a seek recovers and duplicate state echoes keep recovery intact', async () => {
  const f = await playerFixture();
  f.state(); f.finishSeek();
  await new Promise(resolve => setImmediate(resolve));
  f.video.paused = true;
  f.advance(200, false);
  f.player.setState({ ...f.player.state, seq: 2 });
  assert.equal(f.video.plays, 2);
  assert.equal(f.video.seeks.length, 1);
});

test('an hour-long pause and blocked resume preserve sound instead of silently muting', async () => {
  const f = await playerFixture();
  f.video.volume = .65;
  f.state({ playing: false }); f.finishSeek();
  f.advance(3600e3, false);
  f.video.play = () => Promise.reject({ name: 'NotAllowedError' });
  f.state({ playing: true, seq: 2 }); f.finishSeek();
  f.player.tryPlay();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.video.muted, false);
  assert.equal(f.video.volume, .65);
  assert.equal(f.player.autoMuted, false);
  assert.equal(f.player.blocked, true);
  f.video.play = () => { f.video.paused = false; return Promise.resolve(); };
  f.player.unblock();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.video.muted, false);
  assert.equal(f.player.blocked, false);
});

test('an intentional mute remains muted when autoplay is blocked', async () => {
  const f = await playerFixture();
  f.video.muted = true;
  f.video.play = () => Promise.reject({ name: 'NotAllowedError' });
  f.player.tryPlay();
  await new Promise(resolve => setImmediate(resolve));
  f.player.unblock();
  assert.equal(f.video.muted, true);
});

test('episode changes ignore the previous timeline and clear stale play promises', async () => {
  const f = await playerFixture();
  let rejectOld;
  f.video.play = () => new Promise((_resolve, reject) => { rejectOld = reject; });
  f.state();
  f.player.setMovie({ id: 'ep2', hls: '/episode2.m3u8' });
  f.time(0); f.video.seeking = false;
  f.player.correct();
  assert.equal(f.video.seeks.length, 1, 'old episode state must not seek the new episode');
  f.video.play = () => Promise.resolve();
  f.state({ movieId: 'ep2', position: 0, seq: 2 });
  rejectOld({ name: 'NotAllowedError' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.video.muted, false);
  assert.equal(f.player.playPending, false);
});

test('new state cancels a scheduled play before its timer can restart paused video', async () => {
  const f = await playerFixture();
  f.time(100);
  f.state({ anchor: 11000 });
  assert.equal(f.timers.size, 1);
  f.state({ playing: false, seq: 2 });
  assert.equal(f.timers.size, 0);
  assert.equal(f.video.plays, 0);
});

test('an ended player never retries playback against a lagging room clock, but explicit replay works', async () => {
  const f = await playerFixture();
  f.video.duration = 1000; f.time(100); f.state(); f.finishSeek();
  f.video.ended = true; f.video.paused = true; f.time(1000); f.video.emit('ended');
  const plays = f.video.plays, seeks = f.video.seeks.length;
  for (let i = 0; i < 50; i++) { f.advance(200, false); f.player.correct(); }
  f.player.tryPlay();
  assert.equal(f.video.plays, plays); assert.equal(f.video.seeks.length, seeks);
  f.state({ position: 0, seq: 2 });
  assert.ok(f.video.seeks.at(-1) <= .3, 'explicit replay seeks to the start with bounded latency compensation');
});

function subtitleVideo() {
  const video = new Events();
  video.children = [];
  video.ownerDocument = {
    createElement() {
      const track = new Events();
      track.track = { mode: 'disabled' };
      track.remove = () => { video.children = video.children.filter(t => t !== track); };
      return track;
    },
  };
  video.appendChild = track => video.children.push(track);
  return video;
}

test('alternative captions take over failed tracks without restarting video and respect Off', async () => {
  const { SubtitleTracks } = await moduleOf('subtitles.js');
  const video = subtitleVideo();
  video.load = () => assert.fail('caption fallback must not restart playback');
  const captions = new SubtitleTracks(video, { preference: () => ({ lang: 'en' }) });
  const original = { id: 'ep1', subs: [{ key: 's0', lang: 'en', label: 'English', url: '/broken.vtt' }] };
  captions.add(original, 'key');
  captions.tracks.get('s0').emit('error');
  const alternative = { key: 'auto-en', lang: 'en', label: 'English', url: '/alternative.vtt', local: true };
  captions.add({ ...original, subs: [alternative, ...original.subs] }, 'key');
  assert.equal(captions.selected, 'auto-en');
  assert.equal(captions.tracks.get('auto-en').track.mode, 'showing');
  captions.reset('ep2');
  captions.add({ ...original, id: 'ep2' }, 'key');
  captions.tracks.get('s0').emit('error');
  captions.select(null);
  captions.add({ id: 'ep2', subs: [alternative, ...original.subs] }, 'key');
  assert.equal(captions.selected, null);
  assert.equal(captions.tracks.get('auto-en').track.mode, 'disabled');
});

test('captions survive multiple episode changes, asynchronous source loads and reused track keys', async () => {
  const { SubtitleTracks } = await moduleOf('subtitles.js');
  const video = subtitleVideo();
  const captions = new SubtitleTracks(video, { preference: () => ({ lang: 'en' }) });
  let old;
  for (let episode = 1; episode <= 4; episode++) {
    captions.add({ id: `ep${episode}`, subs: [
      { key: 's0', lang: 'en', label: 'English', url: `/ep${episode}.vtt?version=1` },
      { key: 's1', lang: 'es', label: 'Spanish', url: `/ep${episode}-es.vtt` },
    ] }, 'room key');
    const track = captions.tracks.get('s0');
    assert.equal(video.children.length, 2);
    assert.ok(track.src.includes(`/ep${episode}.vtt?version=1&k=room%20key`));
    assert.equal(track.default, true, 'Safari custom captions need the selected track to be default');
    track.track.mode = 'disabled';
    video.emit('loadedmetadata');
    assert.equal(track.track.mode, 'showing');
    track.track.mode = 'disabled'; track.emit('load');
    assert.equal(track.track.mode, 'showing');
    if (old) {
      assert.equal(old.track.mode, 'disabled');
      old.emit('load');
      assert.equal(track.track.mode, 'showing', 'late old track loads cannot replace the new selection');
    }
    old = track;
  }
});

test('caption labels restore providers without language codes and Off survives metadata updates', async () => {
  const { SubtitleTracks } = await moduleOf('subtitles.js');
  const video = subtitleVideo();
  let pref = { lang: '', label: 'English' };
  const captions = new SubtitleTracks(video, { preference: () => pref });
  const movie = { id: 'ep1', subs: [{ key: 's0', lang: '', label: 'English', url: '/ep1.vtt' }] };
  captions.add(movie, 'key');
  assert.equal(captions.selected, 's0');
  captions.select(null); pref = null;
  video.emit('loadeddata'); captions.add(movie, 'key');
  assert.equal(captions.tracks.get('s0').track.mode, 'disabled');
  assert.equal(captions.tracks.get('s0').default, false);
  captions.add({ ...movie, id: 'ep2' }, 'key');
  assert.equal(captions.selected, null);
});

test('English preferences survive providers omitting or changing language identifiers', async () => {
  const { SubtitleTracks } = await moduleOf('subtitles.js');
  const video = subtitleVideo();
  const captions = new SubtitleTracks(video, { preference: () => ({ lang: 'eng', label: 'English' }) });
  for (const [episode, lang] of ['', 'en', 'eng', 'english'].entries()) {
    captions.add({ id: `ep${episode}`, subs: [{ key: 's0', lang, label: 'English', url: `/ep${episode}.vtt` }] }, 'key');
    assert.equal(captions.selected, 's0');
    assert.equal(captions.tracks.get('s0').srclang, 'en');
  }
});

test('failed caption downloads are visible and retry replaces only the subtitle track', async () => {
  const { SubtitleTracks } = await moduleOf('subtitles.js');
  const video = subtitleVideo();
  video.load = () => assert.fail('retrying subtitles must not reload the video');
  let errors = 0;
  const captions = new SubtitleTracks(video, { preference: () => ({ lang: 'en' }), onError: () => errors++ });
  captions.add({ id: 'ep1', subs: [{ key: 's0', lang: '', label: 'English', url: '/ep1.vtt' }] }, 'key');
  const first = captions.tracks.get('s0');
  assert.equal(captions.status('s0'), 'loading');
  first.emit('error');
  assert.equal(errors, 1);
  assert.equal(captions.selected, 's0');
  assert.equal(captions.status('s0'), 'error');
  assert.equal(first.track.mode, 'disabled');
  video.emit('loadedmetadata');
  assert.equal(captions.status('s0'), 'error', 'metadata must not pretend a failed download succeeded');
  captions.select('s0');
  const retry = captions.tracks.get('s0');
  assert.notEqual(retry, first);
  assert.equal(video.children.length, 1);
  assert.match(retry.src, /_captionRetry=/);
  assert.equal(retry.default, true);
  assert.equal(captions.status('s0'), 'loading');
  first.emit('load'); first.emit('error');
  assert.equal(errors, 1, 'stale events cannot affect the retry');
  assert.equal(captions.status('s0'), 'loading');
  retry.emit('load');
  assert.equal(captions.status('s0'), 'ready');
  assert.equal(retry.track.mode, 'showing');
});

test('subtitle timing changes cue times without accumulating shifts or restarting the video', async () => {
  const { SubtitleTracks } = await moduleOf('subtitles.js');
  const video = subtitleVideo();
  video.load = () => assert.fail('caption timing must not reload video');
  const captions = new SubtitleTracks(video, { preference: () => ({ lang: 'en' }) });
  captions.add({ id: 'ep1', subs: [{ key: 'saved-en', label: 'English', lang: 'en', url: '/captions/1.vtt' }] }, 'key');
  const track = captions.tracks.get('saved-en');
  const cue = { startTime: 5, endTime: 8 };
  track.track.cues = [cue];
  captions.setOffset(1.5);
  track.emit('load');
  assert.deepEqual(cue, { startTime: 6.5, endTime: 9.5 });
  video.emit('loadedmetadata'); captions.setOffset(1.5);
  assert.deepEqual(cue, { startTime: 6.5, endTime: 9.5 });
  captions.setOffset(-2);
  assert.deepEqual(cue, { startTime: 3, endTime: 6 });
  captions.setOffset(0);
  assert.deepEqual(cue, { startTime: 5, endTime: 8 });
});

function stageFixture() {
  const doc = new Events(), classes = new Set();
  const stage = { ownerDocument: doc, classList: {
    contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c),
    toggle(c, on) { if (on) classes.add(c); else classes.delete(c); },
  } };
  return { doc, stage };
}

test('unsupported fullscreen reports the limit and only expands the page when explicitly chosen', async () => {
  const { StageFullscreen } = await moduleOf('fullscreen.js');
  for (const rejected of [false, true]) {
    const { doc, stage } = stageFixture();
    if (rejected) stage.requestFullscreen = () => Promise.reject(new Error('denied'));
    let unavailable = 0;
    const fullscreen = new StageFullscreen(stage, () => {}, { onUnavailable: () => unavailable++ });
    await fullscreen.toggle();
    assert.equal(unavailable, 1);
    assert.equal(fullscreen.active, false, 'page expansion must not be passed off as fullscreen');
    fullscreen.expandPage();
    assert.equal(fullscreen.active, true);
    assert.equal(stage.classList.contains('page-fullscreen'), true);
    assert.equal(stage.classList.contains('is-fs'), true);
    await fullscreen.toggle(); assert.equal(fullscreen.active, false);
    fullscreen.expandPage(); doc.emit('keydown', { key: 'Escape' });
    assert.equal(fullscreen.active, false);
  }
  assert.doesNotMatch(require('./app-source'), /video\.webkitEnterFullscreen/);
});

test('Brave video-only fullscreen shim cannot hijack the Watch Party stage', async () => {
  const { StageFullscreen } = await moduleOf('fullscreen.js');
  const { doc, stage } = stageFixture();
  let nativePlayerCalls = 0, unavailable = 0;
  class BrowserDocument {}
  Object.defineProperty(BrowserDocument.prototype, 'fullscreenEnabled', { get: () => false });
  doc.defaultView = { Document: BrowserDocument };
  doc.fullscreenEnabled = true;
  stage.requestFullscreen = () => { nativePlayerCalls++; return true; };
  const fullscreen = new StageFullscreen(stage, () => {}, { onUnavailable: () => unavailable++ });
  await fullscreen.toggle();
  assert.equal(nativePlayerCalls, 0);
  assert.equal(fullscreen.active, false);
  assert.equal(unavailable, 1);
});

test('a fullscreen shim returning success without fullscreen state is not accepted', async () => {
  const { StageFullscreen } = await moduleOf('fullscreen.js');
  const { stage } = stageFixture();
  let unavailable = 0;
  stage.requestFullscreen = () => true;
  const fullscreen = new StageFullscreen(stage, () => {}, { onUnavailable: () => unavailable++ });
  await fullscreen.toggle();
  assert.equal(fullscreen.active, false);
  assert.equal(unavailable, 1);
});

test('standard and WebKit fullscreen target the whole stage and track browser exits', async () => {
  const { StageFullscreen } = await moduleOf('fullscreen.js');
  for (const webkit of [false, true]) {
    const { doc, stage } = stageFixture();
    const prop = webkit ? 'webkitFullscreenElement' : 'fullscreenElement';
    const event = webkit ? 'webkitfullscreenchange' : 'fullscreenchange';
    stage[webkit ? 'webkitRequestFullscreen' : 'requestFullscreen'] = () => { doc[prop] = stage; doc.emit(event); };
    doc[webkit ? 'webkitExitFullscreen' : 'exitFullscreen'] = () => { doc[prop] = null; doc.emit(event); };
    const fullscreen = new StageFullscreen(stage);
    await fullscreen.toggle();
    assert.equal(fullscreen.active, true);
    assert.equal(fullscreen.pageMode, false);
    await fullscreen.toggle(); assert.equal(fullscreen.active, false);
    await fullscreen.toggle(); doc[prop] = null; doc.emit(event);
    assert.equal(stage.classList.contains('is-fs'), false);
  }
});

test('asynchronous WebKit fullscreen waits for the browser transition', async () => {
  const { StageFullscreen } = await moduleOf('fullscreen.js');
  const { doc, stage } = stageFixture();
  let unavailable = 0;
  stage.webkitRequestFullscreen = () => {
    setTimeout(() => { doc.webkitFullscreenElement = stage; doc.emit('webkitfullscreenchange'); }, 20);
  };
  const fullscreen = new StageFullscreen(stage, () => {}, { onUnavailable: () => unavailable++ });
  await fullscreen.toggle();
  assert.equal(fullscreen.active, true);
  assert.equal(unavailable, 0);
});

test('native fullscreen arriving after page expansion replaces it and exits in one action', async () => {
  const { StageFullscreen } = await moduleOf('fullscreen.js');
  const { doc, stage } = stageFixture();
  const fullscreen = new StageFullscreen(stage);
  fullscreen.expandPage();
  assert.equal(fullscreen.pageMode, true);
  doc.fullscreenElement = stage;
  doc.exitFullscreen = () => { doc.fullscreenElement = null; doc.emit('fullscreenchange'); };
  doc.emit('fullscreenchange');
  assert.equal(fullscreen.pageMode, false);
  assert.equal(fullscreen.nativeActive, true);
  await fullscreen.toggle();
  assert.equal(fullscreen.active, false);
});

test('a frozen frame after healthy playback is detected and clears on recovery', async () => {
  const f = await playerFixture();
  let frames = 0;
  f.player.v.videoWidth = 320;
  f.video.getVideoPlaybackQuality = () => ({ totalVideoFrames: frames });
  const source = read('player.js');
  const start = source.indexOf('  checkVideo() {');
  const body = source.slice(start, source.indexOf('\n  get syncing()', start));
  const check = vm.runInNewContext('({' + body + '}).checkVideo', { document: { visibilityState: 'visible' } });
  f.video.paused = false;
  check.call(f.player);
  f.time(3); frames = 90; check.call(f.player);
  f.time(6); check.call(f.player);
  assert.equal(f.player.videoFailed, false, 'one interval is insufficient');
  f.time(9); check.call(f.player);
  assert.equal(f.player.videoFailed, true);
  f.time(12); frames = 180; check.call(f.player);
  assert.equal(f.player.videoFailed, false);
});
