// WebSocket connection with auto-reconnect, plus a clock synced to the server's clock.
const JOIN_TIMEOUT_MS = 12000;
const HEARTBEAT_TIMEOUT_MS = 30000;

class Clock {
  constructor() { this.offset = 0; this.samples = []; this.synced = false; }
  static local() { return performance.timeOrigin + performance.now(); }
  sample(t0, ts, t1) {
    if (!Number.isFinite(t0) || !Number.isFinite(ts) || !Number.isFinite(t1)) return;
    const rtt = t1 - t0;
    if (rtt < 0 || rtt > 10000) return;
    this.samples.push({ rtt, off: ts - (t0 + t1) / 2 });
    if (this.samples.length > 12) this.samples.shift();
    // trust the lowest-latency samples most
    const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 4);
    this.offset = best.reduce((s, x) => s + x.off, 0) / best.length;
    this.rtt = best[0].rtt;
    this.synced = this.samples.length >= 3;
  }
  now() { return Clock.local() + this.offset; }
}

export class Connection {
  constructor(key, helloFn) {
    this.key = key;
    this.helloFn = helloFn;
    this.handlers = new Map();
    this.clock = new Clock();
    this.ws = null;
    this.retry = 0;
    this.closedForGood = false;
    this.pingTimer = null;
    this.burstTimer = null;
    this.retryTimer = null;
    this.deadline = null;
    this.joined = false;
  }
  on(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, []); this.handlers.get(type).push(fn); return this; }
  emit(type, data) { for (const fn of this.handlers.get(type) || []) { try { fn(data); } catch (e) { console.error(e); } } }

  connect() {
    if (this.closedForGood || this.ws?.readyState === 0 || this.ws?.readyState === 1) return;
    clearTimeout(this.retryTimer);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws?k=${encodeURIComponent(this.key)}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.joined = false;
    this.emit('status', this.retry ? 'reconnecting' : 'connecting');
    this.watch(ws, JOIN_TIMEOUT_MS);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.send(this.helloFn());
      this.startPings(ws);
    };
    ws.onmessage = ev => {
      if (this.ws !== ws) return;
      if (ev.data instanceof ArrayBuffer) { this.emit('camera-packet', ev.data); return; }
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg?.type === 'welcome' || msg?.type === 'pending') {
        if (!this.joined) {
          this.joined = true;
          this.retry = 0;
          this.watch(ws, HEARTBEAT_TIMEOUT_MS);
          this.emit('status', 'open');
        }
      }
      if (msg?.type === 'pong') {
        if (this.joined) this.watch(ws, HEARTBEAT_TIMEOUT_MS);
        this.clock.sample(msg.t0, msg.ts, Clock.local()); this.emit('clock', this.clock); return;
      }
      if (typeof msg?.type !== 'string') return;
      this.emit(msg.type, msg);
      this.emit('*', msg);
    };
    ws.onclose = ev => {
      if (this.ws !== ws) return;
      clearInterval(this.pingTimer);
      clearInterval(this.burstTimer);
      clearTimeout(this.deadline);
      clearTimeout(this.importTimer);
      const joined = this.joined;
      this.joined = false;
      if (ev.code >= 4000 && ev.code <= 4010 && ev.code !== 4005) {
        this.closedForGood = true; this.emit('fatal', ev.code); return;
      }
      if (this.closedForGood) return;
      if (joined || !this.retry) this.emit('status', 'reconnecting');
      const delay = Math.min(1000 * 2 ** this.retry, 10000);
      this.retry++;
      this.retryTimer = setTimeout(() => { if (this.ws === ws) this.connect(); }, delay);
    };
    ws.onerror = () => {};
  }

  watch(ws, timeout) {
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => {
      if (this.ws === ws && ws.readyState < 2) ws.close(4005, 'room-timeout');
    }, timeout);
  }

  startPings(ws) {
    clearInterval(this.pingTimer);
    clearInterval(this.burstTimer);
    let n = 0;
    const ping = () => { if (this.ws === ws) this.send({ type: 'ping', t0: Clock.local() }); };
    // burst at start for a quick, accurate estimate, then every few seconds
    const burst = setInterval(() => { ping(); if (++n >= 6) clearInterval(burst); }, 150);
    this.burstTimer = burst;
    this.pingTimer = setInterval(ping, 3000);
  }

  send(obj) {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  importPlayback(entries) {
    // A welcome requests the extension history again, so resending a single
    // oversized message would close every new socket with code 1009.
    clearTimeout(this.importTimer);
    const ws = this.ws;
    const encoder = new TextEncoder();
    const pending = entries.slice(0, 500);
    const next = () => {
      if (ws !== this.ws || ws?.readyState !== 1) return;
      const batch = [];
      let bytes = 0;
      while (pending.length) {
        const size = encoder.encode(JSON.stringify(pending[0])).length + 1;
        if (size > 48 * 1024) { pending.shift(); continue; }
        if (bytes + size > 48 * 1024) break;
        batch.push(pending.shift());
        bytes += size;
      }
      if (batch.length) this.send({ type: 'playback-import', entries: batch });
      // Leave capacity for playback and cameras under the room's 1 MiB/s cap.
      if (pending.length) this.importTimer = setTimeout(next, 150);
    };
    next();
  }

  sendBinary(packet, kind) {
    const limit = (kind === 'video' ? 128 : 512) * 1024;
    if (!this.ws || this.ws.readyState !== 1 || this.ws.bufferedAmount + packet.byteLength > limit) return false;
    this.ws.send(packet); return true;
  }
}
