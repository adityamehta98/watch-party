'use strict';
const { pack, unpack, validSession } = require('../public/js/camera-protocol');
const channels = ['cameraRelay', 'micRelay'];
const CAMERA_QUEUE_LIMIT = 256 * 1024;
const MIC_QUEUE_LIMIT = 512 * 1024;
const MEDIA_RESUME_LIMIT = 128 * 1024;
const CAMERA_ADAPT_QUEUE = 48 * 1024;
const CAMERA_ADAPT_DELAY_MS = 1500;
const MIN_CAMERA_BITRATE = 45000;
const CONGESTION_RESTART_MS = 3000;
const RESTART_INTERVAL_MS = 5000;
const STARTS_PER_WINDOW = 8;

function stop(room, client, channel) {
  for (const key of channels) {
    if (channel && key !== channel) continue;
    const stream = client[key];
    client[key] = null;
    if (stream) room.broadcast({ type: 'camera-stop', id: client.id, session: stream.session }, client);
  }
}

function message(room, client, msg) {
  if (!client.admitted || room.clients.get(client.id) !== client) return;
  if (msg.type === 'camera-stop') {
    for (const key of channels) if (client[key] && client[key].session === msg.session) stop(room, client, key);
    return;
  }
  if (msg.type === 'camera-resync') {
    const target = room.clients.get(msg.id);
    if (!target?.admitted || target === client) return;
    const channel = channels.find(key => target[key]?.session === msg.session);
    if (!channel) return;
    const now = Date.now();
    const lastRestart = target.mediaResyncAt ||= {};
    if (now - (lastRestart[channel] ?? -Infinity) < RESTART_INTERVAL_MS) return;
    lastRestart[channel] = now;
    room.send(target.ws, { type: 'camera-restart', session: msg.session });
    return;
  }
  if (msg.type !== 'camera-start' || (client.role !== 'host' && !client.perms.camera)) return;
  if (!validSession(msg.session) || channels.some(key => client[key]?.session === msg.session)) return;
  const video = msg.video === true, audio = msg.audio === true;
  if (video === audio || msg.mime !== (video ? 'video/webm;codecs=vp8' : 'audio/webm;codecs=opus')) return;
  const channel = video ? 'cameraRelay' : 'micRelay';
  const now = Date.now();
  const starts = client.mediaStarts ||= {};
  const recent = starts[channel] = (starts[channel] || []).filter(at => now - at < RESTART_INTERVAL_MS);
  if (recent.length >= STARTS_PER_WINDOW) {
    room.send(client.ws, { type: 'camera-error', session: msg.session, error: 'Media restarted too often. Waiting to retry.' });
    return;
  }
  recent.push(now);
  const replaces = video && client[channel]?.session && msg.replaces === client[channel].session ? msg.replaces : '';
  if (!replaces) stop(room, client, channel);
  const bitrate = video && Number.isInteger(msg.bitrate) && msg.bitrate >= MIN_CAMERA_BITRATE && msg.bitrate <= 360000 ? msg.bitrate : 0;
  client[channel] = { session: msg.session, seq: 0, bitrate, suspendedViewers: new WeakSet(), queuedSince: new WeakMap() };
  room.broadcast({ type: 'camera-start', id: client.id, session: msg.session, mime: msg.mime, video, audio,
    ...(replaces ? { replaces } : {}), ...(bitrate ? { bitrate } : {}) }, client);
}

function restartForCongestion(room, client, channel, stream) {
  const nextRestart = client.congestionRestartAt ||= {};
  const now = Date.now();
  if (now < (nextRestart[channel] ?? -Infinity)) return;
  nextRestart[channel] = now + CONGESTION_RESTART_MS;
  const message = { type: 'camera-restart', session: stream.session };
  if (stream.bitrate > MIN_CAMERA_BITRATE) message.congested = true;
  room.send(client.ws, message);
}

function packet(room, client, raw) {
  if (!client?.admitted || room.clients.get(client.id) !== client || (client.role !== 'host' && !client.perms.camera)) return;
  const parsed = unpack(raw);
  if (!parsed) return;
  const channel = channels.find(key => client[key]?.session === parsed.header.session);
  if (!channel) return;
  const stream = client[channel];
  if (parsed.header.seq !== stream.seq++) {
    stop(room, client, channel);
    room.send(client.ws, { type: 'camera-error', session: stream.session, error: 'Media stream was interrupted.' }); return;
  }
  const outgoing = pack({ id: client.id, session: stream.session, seq: parsed.header.seq }, parsed.bytes);
  const limit = channel === 'cameraRelay' ? CAMERA_QUEUE_LIMIT : MIC_QUEUE_LIMIT;
  for (const target of room.admitted()) {
    if (target === client || target.ws.readyState !== 1) continue;
    const buffered = target.ws.bufferedAmount;
    if (stream.suspendedViewers.has(target)) {
      // The viewer needs a fresh WebM header after skipped bytes.
      if (buffered < MEDIA_RESUME_LIMIT) {
        // Preserve the cooldown across recorder sessions so viewers whose
        // queues clear at different times cannot immediately restart it again.
        restartForCongestion(room, client, channel, stream);
      }
      continue;
    }
    if (stream.bitrate > MIN_CAMERA_BITRATE && buffered >= CAMERA_ADAPT_QUEUE) {
      const now = Date.now();
      const since = stream.queuedSince.get(target) ?? now;
      stream.queuedSince.set(target, since);
      if (now - since >= CAMERA_ADAPT_DELAY_MS) restartForCongestion(room, client, channel, stream);
    } else stream.queuedSince.delete(target);
    if (buffered + outgoing.length > limit) {
      stream.suspendedViewers.add(target);
      room.send(target.ws, { type: 'camera-stop', id: client.id, session: stream.session });
      continue;
    }
    try { target.ws.send(outgoing, { binary: true }); } catch { /* socket is closing */ }
  }
}

module.exports = { message, packet, stop };
