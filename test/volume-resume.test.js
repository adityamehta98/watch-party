'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const path = require('node:path');

function serviceVolume() {
  const src = fs.readFileSync(path.join(__dirname, '../extension/service.js'), 'utf8');
  let now = 10000, ad = false;
  const sent = [], listeners = {}, video = { volume: .65, muted: false, readyState: 4 };
  const context = vm.createContext({ video, NETFLIX: true, SERVICE: 'netflix', TOP: true, location: { pathname: '/watch/12345' },
    sharedPageUrl: () => 'https://www.netflix.com/watch/12345', performance: { now: () => now }, isAd: () => ad,
    window: { addEventListener: (type, fn) => { listeners[type] = fn; } }, setInterval() {}, send: m => sent.push(m),
    netflix(op, value) { if (op === 'volume') video.volume = value; if (op === 'mute') video.muted = value; } });
  vm.runInContext(src.slice(src.indexOf('  let wantVol ='), src.indexOf('  // ------------------------------------------------ follow commands')) +
    '\nfunction setup() { wantVol = .65; wantMuted = false; volFor = video; volForAt = 0; } setup();', context);
  return { context, video, sent, listeners, advance: ms => { now += ms; }, ad: value => { ad = value; },
    change: () => context.onVolumeChange({ target: video }),
    intent: () => listeners.pointerdown({ isTrusted: true, target: { closest: selector => selector.startsWith('input:not') ? null : {} } }) };
}

test('Netflix suspension mute is not saved as user preference and resume restores sound after an hour', () => {
  const f = serviceVolume(); f.advance(3600e3);
  f.video.muted = true; f.video.volume = 0; f.change();
  assert.equal(f.sent.length, 0);
  f.context.restorePlaybackVolume();
  assert.equal(f.video.volume, .65); assert.equal(f.video.muted, false);
});

test('Netflix mute chosen by the viewer survives pause and resume', () => {
  const f = serviceVolume(); f.intent(); f.video.muted = true; f.change();
  assert.equal(f.sent.length, 1); assert.equal(f.sent[0].muted, true);
  f.advance(3600e3); f.context.restorePlaybackVolume();
  assert.equal(f.video.muted, true); assert.equal(f.video.volume, .65);
});

test('resume volume recovery leaves Netflix previews and ads alone', () => {
  const f = serviceVolume(); f.video.muted = true; f.video.volume = .1;
  f.context.location.pathname = '/browse'; f.context.restorePlaybackVolume();
  assert.equal(f.video.muted, true); assert.equal(f.video.volume, .1);
  f.context.location.pathname = '/watch/12345'; f.ad(true); f.context.restorePlaybackVolume();
  assert.equal(f.video.muted, true); assert.equal(f.video.volume, .1);
});

test('a long native volume-slider drag continues updating the chosen level', () => {
  const f = serviceVolume(); f.intent(); f.advance(5000);
  f.listeners.pointermove({ isTrusted: true, buttons: 1, target: { closest: selector => selector.startsWith('input:not') ? null : {} } });
  f.video.volume = .3; f.change();
  assert.equal(f.sent.length, 1); assert.equal(f.sent[0].vol, .3);
  f.advance(3600e3); f.video.volume = 0; f.context.restorePlaybackVolume();
  assert.equal(f.video.volume, .3);
});

test('reconnected Netflix receives both muted and unmuted preferences explicitly', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/js/media.js'), 'utf8');
  const branch = src.slice(src.indexOf("    else if (m.type === 'linked')"), src.indexOf("    else if (m.type === 'unlinked')"));
  const commands = [], context = vm.createContext({ commands });
  vm.runInContext('function linked(m) { if (false) {} ' + branch + '\n}', context);
  for (const muted of [false, true]) {
    commands.length = 0;
    context.linked.call({ _volume: .65, _muted: muted, onInfo() {}, cmd: c => commands.push(c) }, { type: 'linked' });
    assert.deepEqual(commands.map(c => [c.op, c.v ?? c.m]), [['volume', .65], ['mute', muted]]);
  }
});

test('anime resume uses the click for local playback before waiting for the room response', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/js/ui/controls.js'), 'utf8');
  const calls = [];
  const context = vm.createContext({ player: { tryPlay() { calls.push('local play'); } }, M: { isAdapter: false },
    S: { state: { playing: false } }, canControl: () => true, localPos: () => 123, osd() {}, sendCmd: () => calls.push('room command') });
  vm.runInContext(src.slice(src.indexOf('function togglePlay()'), src.indexOf('// Pressing skip several')), context);
  context.togglePlay();
  assert.deepEqual(calls, ['local play', 'room command']);
  calls.length = 0; context.S.state.playing = true; context.togglePlay();
  assert.deepEqual(calls, ['room command'], 'pausing must not start local playback');
});
