'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Room } = require('../server/room');

test('auto-wait excludes repeat stalls when starting and resuming a group wait', t => {
  const room = new Room({ config: { adminKey: 'test-host', roomKey: 'guestKey123456789' }, library: {} });
  t.after(() => room.shutdown());
  const now = Date.now();
  const client = (name, extra = {}) => ({
    name, admitted: true, role: 'guest', ws: { readyState: 1, send() {} }, bufferingSince: now - 5000,
    lastWaitCause: now - 30000, status: { at: now, seq: 1, buffering: true, loaded: true, ready: false },
    ...extra,
  });
  const repeat = client('Repeat', { waits: [now - 90000, now - 60000] });
  const other = client('Other');
  room.clients.set('repeat', repeat);
  room.movie = { kind: 'file', id: 'test' };
  room.state = { movieId: 'test', playing: true, position: 10, anchor: now - 6000, seq: 1 };
  room.checkWait();
  assert.ok(repeat.noWaitUntil > now);
  assert.equal(room.state.playing, true, 'the third stall starts the exemption immediately');

  room.clients.set('other', other);
  room.checkWait();
  assert.equal(room.state.waiting, true);
  assert.deepEqual(room.state.waitingFor, ['Other']);
  room.waitStart = now - 2000;
  other.status = { ...other.status, seq: room.state.seq, ready: true, buffering: false };
  room.checkWait();
  assert.equal(room.state.playing, true, 'the excluded viewer cannot keep the room waiting');
  assert.equal(room.state.waiting, false);
});
