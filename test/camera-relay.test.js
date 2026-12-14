'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { Room } = require('../server/room');
const relay = require('../server/camera-relay');
const protocol = require('../public/js/camera-protocol');
const session = 'abcdefghijklmnop';

function fixture(t) {
  const room = new Room({ config: { adminKey: 'host', roomKey: 'guestsecretkey1234', room: { requireApproval: false } }, library: { list: () => ({ items: [] }) } });
  t.after(() => room.shutdown());
  function client(id, extra = {}) {
    const messages = [], binary = [];
    const person = { id, name: id, role: 'guest', admitted: true, perms: { camera: true }, media: { cam: true, mic: false },
      ws: { readyState: 1, bufferedAmount: 0, send(raw, options) { options?.binary ? binary.push(raw) : messages.push(JSON.parse(raw)); }, close(code) { this.closeCode = code; } }, ...extra };
    room.clients.set(id, person); return Object.assign(person, { messages, binary });
  }
  const a = client('alpha001'), b = client('bravo001'), waiting = client('waiting1', { admitted: false });
  const start = (person = a) => room.onMessage(person, { type: 'camera-start', session, mime: 'video/webm;codecs=vp8', video: true, audio: false });
  const packet = (seq = 0, header = {}) => protocol.pack({ session, seq, ...header }, new Uint8Array([1,2,3]));
  return { room, a, b, waiting, client, start, packet };
}

test('camera packets go only to admitted peers and use the authenticated sender identity', t => {
  const f = fixture(t); f.start(); relay.packet(f.room, f.a, f.packet(0, { id: f.b.id }));
  assert.equal(f.a.binary.length, 0); assert.equal(f.b.binary.length, 1); assert.equal(f.waiting.binary.length, 0);
  const result = protocol.unpack(f.b.binary[0]); assert.equal(result.header.id, f.a.id); assert.deepEqual([...result.bytes], [1,2,3]);
  assert.equal(f.b.messages[0].type, 'camera-start');
});

test('muting and restarting audio leave the running camera sequence intact', t => {
  const f = fixture(t); f.start();
  const mic = session => f.room.onMessage(f.a, { type: 'camera-start', audio: true, video: false, session, mime: 'audio/webm;codecs=opus' });
  const first = 'microphone000001', second = 'microphone000002';
  relay.packet(f.room, f.a, f.packet(0));
  mic(first);
  relay.packet(f.room, f.a, f.packet(0, { session: first }));
  f.room.onMessage(f.a, { type: 'camera-stop', session: first });
  relay.packet(f.room, f.a, f.packet(1, { session: first }));
  mic(second);
  f.room.onMessage(f.a, { type: 'camera-stop', session: first });
  relay.packet(f.room, f.a, f.packet(0, { session: second }));
  relay.packet(f.room, f.a, f.packet(1));
  assert.deepEqual(f.b.binary.map(raw => protocol.unpack(raw).header.session), [session, first, second, session]);
  assert.equal(f.a.cameraRelay.seq, 2);
  assert.equal(f.a.micRelay.seq, 1);
  relay.stop(f.room, f.a);
  assert.equal(f.a.cameraRelay, null); assert.equal(f.a.micRelay, null);
});

test('receiver recovery requests target current permitted streams and are rate limited per channel', t => {
  const f = fixture(t); f.start();
  const mic = 'microphone000001';
  f.room.onMessage(f.a, { type: 'camera-start', audio: true, session: mic, mime: 'audio/webm;codecs=opus' });
  const request = { type: 'camera-resync', id: f.a.id, session: mic };
  f.room.onMessage(f.waiting, request);
  f.room.onMessage(f.b, { ...request, session: 'stalesession0001' });
  assert.equal(f.a.messages.length, 0);
  f.room.onMessage(f.b, request); f.room.onMessage(f.b, request);
  f.room.onMessage(f.b, { ...request, session }); f.room.onMessage(f.b, { ...request, session });
  assert.deepEqual(f.a.messages, [{ type: 'camera-restart', session: mic }, { type: 'camera-restart', session }]);
  relay.packet(f.room, f.a, f.packet(2, {session: mic}));
  assert.equal(f.a.micRelay, null);
  assert.equal(f.a.cameraRelay.session, session);
  assert.equal(f.a.messages.at(-1).session, mic);
});

test('rapid stream starts are bounded independently for camera and mic', t => {
  const f = fixture(t);
  for (let i = 100; i < 114; i++) {
    f.room.onMessage(f.a, { type: 'camera-start', video: true, session: 'camera-session-' + i, mime: 'video/webm;codecs=vp8' });
  }
  const mic = 'microphone000001';
  f.room.onMessage(f.a, { type: 'camera-start', audio: true, session: mic, mime: 'audio/webm;codecs=opus' });
  assert.equal(f.b.messages.filter(msg => msg.type === 'camera-start' && msg.video).length, 8);
  assert.equal(f.a.micRelay.session, mic);
  assert.ok(f.a.messages.some(msg => msg.type === 'camera-error'));
});

test('admissions close together trigger one round of publisher restarts', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  f.start();
  f.room.refreshMediaForNewViewer(f.b);
  f.room.refreshMediaForNewViewer(f.client('latejoiner'));
  t.mock.timers.tick(350);
  assert.deepEqual(f.a.messages, [{ type: 'camera-restart' }]);
});

test('camera fan-out skips closed sockets and isolates a failed send', t => {
  const f = fixture(t);
  const fast = f.client('fast0001');
  f.start();
  let calls = 0;
  f.b.ws.send = () => { calls++; throw Error('closed'); };
  f.b.ws.readyState = 2;
  relay.packet(f.room, f.a, f.packet());
  assert.equal(calls, 0);
  f.b.ws.readyState = 1;
  relay.packet(f.room, f.a, f.packet(1));
  assert.equal(calls, 1);
  assert.equal(fast.binary.length, 2);
});

test('unadmitted, replaced, and camera-denied clients cannot inject media', t => {
  const f = fixture(t); f.start();
  relay.packet(f.room, null, f.packet()); relay.packet(f.room, f.waiting, f.packet());
  relay.packet(f.room, { ...f.a }, f.packet()); f.a.perms.camera = false; relay.packet(f.room, f.a, f.packet());
  assert.equal(f.b.binary.length, 0);
});

test('camera revocation stops an active stream immediately, even before media flags arrive', t => {
  const f = fixture(t); f.start(); f.a.media.cam = false;
  const host = f.client('host0001', { role: 'host' }); f.room.memory.set(f.a.id, { perms: f.a.perms });
  f.room.onMessage(host, { type: 'set-perm', clientId: f.a.id, perm: 'camera', value: false });
  relay.packet(f.room, f.a, f.packet());
  assert.equal(f.b.binary.length, 0); assert.equal(f.a.cameraRelay, null);
  assert.ok(f.b.messages.some(message => message.type === 'camera-stop'));
});

test('unsupported formats, mismatched track flags, and stale sessions cannot be relayed', t => {
  const f = fixture(t);
  f.room.onMessage(f.a, { type: 'camera-start', session, mime: 'video/mp4', video: true });
  f.room.onMessage(f.a, { type: 'camera-start', session, mime: 'video/webm;codecs=vp8', audio: true });
  assert.equal(f.a.cameraRelay, undefined); f.start();
  relay.packet(f.room, f.a, f.packet(0, { session: 'otherSession12345' }));
  assert.equal(f.b.binary.length, 0);
});

test('sequence gaps stop the stream explicitly rather than dropping bytes into a broken decoder', t => {
  const f = fixture(t); f.start(); relay.packet(f.room, f.a, f.packet(1));
  assert.equal(f.a.cameraRelay, null); assert.equal(f.b.binary.length, 0);
  assert.ok(f.a.messages.some(message => message.type === 'camera-error'));
});

test('a congested viewer cannot accumulate unbounded media or interrupt another viewer', t => {
  const f = fixture(t), fast = f.client('fast0001'); f.start(); f.b.ws.bufferedAmount = 300000;
  relay.packet(f.room, f.a, f.packet());
  assert.equal(f.b.ws.closeCode, undefined);
  assert.equal(f.b.binary.length, 0);
  assert.equal(fast.binary.length, 1);
  assert.deepEqual(f.b.messages.at(-1), { type: 'camera-stop', id: f.a.id, session });
  const mic = 'microphone000001';
  f.room.onMessage(f.a, { type: 'camera-start', audio: true, session: mic, mime: 'audio/webm;codecs=opus' });
  relay.packet(f.room, f.a, f.packet(0, { session: mic }));
  assert.equal(protocol.unpack(f.b.binary[0]).header.session, mic, 'mic still uses the reserved capacity');
  f.b.ws.bufferedAmount = 0;
  relay.packet(f.room, f.a, f.packet(1));
  relay.packet(f.room, f.a, f.packet(2));
  assert.deepEqual(f.a.messages, [{ type: 'camera-restart', session }]);
  assert.equal(f.b.binary.length, 1, 'suspended viewer waits for the next header');
  const fresh = 'freshcamera00001';
  f.room.onMessage(f.a, { type: 'camera-start', session: fresh, mime: 'video/webm;codecs=vp8', video: true });
  relay.packet(f.room, f.a, f.packet(0, { session: fresh }));
  assert.equal(protocol.unpack(f.b.binary[1]).header.session, fresh);
});

test('packet parsing rejects oversized headers, payloads and truncated binary envelopes', () => {
  const good = protocol.pack({ session, seq: 0 }, new Uint8Array([1,2,3]));
  assert.equal(protocol.unpack(good.subarray(0, 3)), null);
  assert.equal(protocol.unpack(new Uint8Array(65536)), null);
  const oversized = new Uint8Array(protocol.MAX_CHUNK + good.length); oversized.set(good);
  assert.equal(protocol.unpack(oversized), null);
  assert.throws(() => protocol.pack({ session, seq: 0 }, new Uint8Array(protocol.MAX_CHUNK + 1)));
  assert.throws(() => protocol.pack({ session, seq: 0, text: 'x'.repeat(300) }, new Uint8Array([1])));
});

test('staggered recovery of multiple congested viewers cannot restart the camera twice in one cooldown', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10000 });
  const f = fixture(t), slow = f.client('slow0001'), healthy = f.client('healthy1');
  f.start();
  f.b.ws.bufferedAmount = slow.ws.bufferedAmount = 400000;
  relay.packet(f.room, f.a, f.packet());
  assert.equal(healthy.binary.length, 1);
  assert.equal(slow.binary.length + f.b.binary.length, 0);
  f.b.ws.bufferedAmount = 0;
  relay.packet(f.room, f.a, f.packet(1));
  assert.equal(f.a.messages.filter(message => message.type === 'camera-restart').length, 1);
  const fresh = 'freshcamera00001';
  f.room.onMessage(f.a, { type: 'camera-start', session: fresh, mime: 'video/webm;codecs=vp8', video: true });
  relay.packet(f.room, f.a, f.packet(0, { session: fresh }));
  slow.ws.bufferedAmount = 0;
  relay.packet(f.room, f.a, f.packet(1, { session: fresh }));
  assert.equal(f.a.messages.filter(message => message.type === 'camera-restart').length, 1);
  assert.equal(slow.binary.length, 0, 'requires a complete new WebM stream');
  assert.equal(f.b.binary.length, 2);
  t.mock.timers.tick(3000);
  relay.packet(f.room, f.a, f.packet(2, { session: fresh }));
  const freshAgain = 'freshcamera00002';
  f.room.onMessage(f.a, { type: 'camera-start', session: freshAgain, mime: 'video/webm;codecs=vp8', video: true });
  relay.packet(f.room, f.a, f.packet(0, { session: freshAgain }));
  assert.equal(f.a.messages.filter(message => message.type === 'camera-restart').length, 2);
  assert.equal(protocol.unpack(slow.binary.at(-1)).header.session, freshAgain);
  assert.equal(healthy.binary.length, 6);
});

test('sustained camera congestion requests a lower bitrate before dropping media, without lowering microphone quality', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10000 });
  const f = fixture(t);
  f.room.onMessage(f.a, { type: 'camera-start', session, video: true, mime: 'video/webm;codecs=vp8', bitrate: 360000 });
  const healthy = f.client('healthy1');
  f.b.ws.bufferedAmount = 60 * 1024;
  relay.packet(f.room, f.a, f.packet(0));
  t.mock.timers.tick(1499);
  relay.packet(f.room, f.a, f.packet(1));
  assert.equal(f.a.messages.some(message => message.type === 'camera-restart'), false);
  t.mock.timers.tick(1);
  relay.packet(f.room, f.a, f.packet(2));
  assert.deepEqual(f.a.messages.at(-1), { type: 'camera-restart', session, congested: true });
  relay.packet(f.room, f.a, f.packet(3));
  assert.equal(f.a.messages.filter(message => message.type === 'camera-restart').length, 1);
  assert.equal(f.b.binary.length, 4);
  assert.equal(healthy.binary.length, 4);
});

test('legacy direct RTC signaling is no longer routed', t => {
  const f = fixture(t); f.room.onMessage(f.a, { type: 'rtc', to: f.b.id, data: { sdp: 'offer' } });
  assert.equal(f.b.messages.length, 0);
});
