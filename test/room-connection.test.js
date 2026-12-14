'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const { WebSocket, WebSocketServer } = require('ws');

function fixture() {
  const sockets = [], intervals = new Map(), timeouts = new Map();
  let timer = 0;
  class WebSocket {
    constructor() { this.readyState = 0; this.sent = []; sockets.push(this); }
    open() { this.readyState = 1; this.onopen(); }
    message(message) { this.onmessage({ data: JSON.stringify(message) }); }
    close(code = 1006) { this.readyState = 3; this.onclose({ code }); }
    send(value) { this.sent.push(JSON.parse(value)); }
  }
  const source = fs.readFileSync(path.join(__dirname, '../public/js/net.js'), 'utf8');
  const context = { WebSocket, location: { protocol: 'https:', host: 'room.test' },
    performance: { timeOrigin: 1000, now: () => 50 },
    setInterval: (fn, delay) => { intervals.set(++timer, { fn, delay }); return timer; },
    setTimeout: (fn, delay) => { timeouts.set(++timer, { fn, delay }); return timer; },
    clearInterval: id => intervals.delete(id), clearTimeout: id => timeouts.delete(id),
  };
  const Connection = vm.runInNewContext(source.replace('export class', 'class') + '\nConnection', context);
  return { sockets, intervals, timeouts, connection: new Connection('test-key', () => ({ type: 'hello' })) };
}

test('clock uses the best recent round trips and rejects malformed timestamps', () => {
  const { connection: { clock } } = fixture();
  const sample = (offset, rtt) => clock.sample(1000, 1000 + rtt / 2 + offset, 1000 + rtt);
  sample(6000, 150);
  sample(12, 40);
  assert.equal(clock.synced, false);
  sample(8, 20); sample(10, 10); sample(14, 30);
  assert.equal(clock.synced, true);
  assert.equal(clock.offset, 11);
  assert.equal(clock.now(), 1061);
  clock.sample('1000', 40, 1050);
  clock.sample(1001, undefined, 1002);
  sample(40000, 20000);
  assert.equal(clock.offset, 11);
  for (let i = 0; i < 12; i++) sample(21, 50);
  assert.equal(clock.samples.length, 12);
  assert.equal(clock.offset, 21, 'old best samples age out');
});

test('reconnect caps backoff, scopes pings to the live socket and stops after a terminal close', () => {
  const { connection, sockets, intervals, timeouts } = fixture();
  const fatal = [];
  connection.on('fatal', code => fatal.push(code));
  connection.connect();
  connection.connect();
  assert.equal(sockets.length, 1);
  for (const delay of [1000, 2000, 4000, 8000, 10000, 10000]) {
    sockets.at(-1).close();
    const [[id, retry]] = timeouts;
    assert.equal(retry.delay, delay);
    timeouts.delete(id);
    retry.fn();
  }
  const open = sockets.at(-1);
  open.open();
  open.message({ type: 'welcome' });
  const originalPing = [...intervals.values()].find(task => task.delay === 150);
  for (let count = 0; count < 6; count++) originalPing.fn();
  assert.equal(open.sent.filter(message => message.type === 'ping').length, 6);
  assert.deepEqual([...intervals.values()].map(task => task.delay), [3000]);
  open.close(4005);
  assert.equal(intervals.size, 0);
  assert.equal([...timeouts.values()][0].delay, 1000);
  connection.connect();
  const replacement = sockets.at(-1);
  replacement.open();
  replacement.message({ type: 'pending' });
  originalPing.fn();
  assert.deepEqual(replacement.sent, [{ type: 'hello' }]);
  replacement.close(4010);
  connection.connect();
  assert.equal(sockets.at(-1), replacement);
  assert.equal(intervals.size, 0);
  assert.equal(timeouts.size, 0);
  assert.deepEqual(fatal, [4010]);
});

test('socket upgrades without a room acknowledgement stay in backoff until the room actually joins', () => {
  const { connection, sockets, timeouts } = fixture();
  const statuses = [];
  connection.on('status', status => statuses.push(status));
  connection.connect();
  for (const delay of [1000, 2000, 4000]) {
    const ws = sockets.at(-1);
    ws.open();
    ws.close(4005);
    const [[id, retry]] = timeouts;
    assert.equal(retry.delay, delay);
    timeouts.delete(id);
    retry.fn();
  }
  assert.equal(statuses.includes('open'), false);
  const ws = sockets.at(-1);
  ws.open();
  ws.message({ type: 'welcome' });
  assert.equal(statuses.at(-1), 'open');
  ws.close();
  assert.equal([...timeouts.values()][0].delay, 1000);
});

test('a stalled websocket reconnects when the room stops answering pings', () => {
  const { connection, sockets, timeouts } = fixture();
  connection.connect();
  const socket = sockets[0];
  socket.open();
  socket.message({ type: 'welcome' });
  const [[oldId]] = timeouts;
  socket.message({ type: 'pong', t0: 1050, ts: 1050 });
  assert.equal(timeouts.has(oldId), false, 'a room pong extends the watchdog');
  const [[id, watchdog]] = timeouts;
  assert.equal(watchdog.delay, 30000);
  timeouts.delete(id);
  watchdog.fn();
  assert.equal(socket.readyState, 3);
  assert.equal([...timeouts.values()][0].delay, 1000);
});

test('the actual socket recovers after repeated successful upgrades with no room welcome', { timeout: 5000 }, async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  let attempts = 0;
  server.on('connection', ws => {
    const attempt = ++attempts;
    ws.once('message', () => {
      if (attempt <= 3) ws.close(4005, 'no-hello');
      else ws.send(JSON.stringify({ type: 'welcome' }));
    });
  });
  const retries = [], statuses = [];
  const context = { WebSocket, location: { protocol: 'http:', host: `127.0.0.1:${server.address().port}` }, performance,
    setInterval, clearInterval, clearTimeout,
    setTimeout(fn, ms) {
      if ([1000, 2000, 4000].includes(ms)) { retries.push(ms); return setTimeout(fn, 10); }
      return setTimeout(fn, ms);
    },
  };
  const source = fs.readFileSync(path.join(__dirname, '../public/js/net.js'), 'utf8');
  const Connection = vm.runInNewContext(source.replace('export class', 'class') + '\nConnection', context);
  const connection = new Connection('test-key', () => ({ type: 'hello' }));
  t.after(() => {
    connection.closedForGood = true;
    for (const socket of server.clients) socket.terminate();
    return new Promise(resolve => server.close(resolve));
  });
  const admitted = new Promise(resolve => connection.on('welcome', resolve));
  connection.on('status', status => statuses.push(status));
  connection.connect();
  await admitted;
  assert.equal(attempts, 4);
  assert.deepEqual(retries, [1000, 2000, 4000]);
  assert.deepEqual(statuses.filter(value => value === 'open'), ['open']);
});
