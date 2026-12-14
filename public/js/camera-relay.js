import './camera-protocol.js';

// Independent WebM streams on the same room socket. Changing the microphone
// never restarts the camera, and a slow video encoder cannot hold up Opus.
const kinds = ['video', 'audio'];
const MEDIA_SILENCE_MS = 10000;
const MEDIA_RETRY_MS = 5500;
const CAMERA_BITRATES = [360000, 220000, 130000, 75000, 45000];
export class CameraRelay {
  constructor({ send, sendBinary, onRemoteStream, onPeerGone, onVideoState, onError, onLocalFailure, onLocalRetry, getPeerAudio, renderPeerAudio }) {
    Object.assign(this, { send, sendBinary, onRemoteStream, onPeerGone, onVideoState, onError, onLocalFailure, onLocalRetry, getPeerAudio, renderPeerAudio });
    this.local = { audio: null, video: null };
    this.peers = new Map();
    this.audioPeers = new Map();
    this.repairs = new Map();
    this.connected = false;
    this.publishers = {};
    this.retry = {};
    this.attempts = {};
    this.retrying = new Set();
    this.cameraLevel = 0;
  }

  connect() {
    this.connected = true;
    for (const kind of kinds) this.restart(kind);
  }

  async setLocalTrack(kind, track) {
    const old = this.local[kind];
    this.local[kind] = track;
    this.attempts[kind] = 0;
    this.setRetrying(kind, false);
    try { this.publish(kind); }
    catch (error) {
      this.stopPublisher(kind);
      this.local[kind] = old; track?.stop();
      if (old) this.restart(kind);
      throw error;
    }
    if (old && old !== track) old.stop();
  }

  stopPublisher(kind, announce = true) {
    clearTimeout(this.retry[kind]);
    const publisher = this.publishers[kind];
    delete this.publishers[kind];
    if (!publisher) return;
    clearTimeout(publisher.watchdog);
    if (publisher.recorder.state !== 'inactive') publisher.recorder.stop();
    if (announce) this.send({ type: 'camera-stop', session: publisher.session });
  }

  restart(kind, seamless = false) {
    try { this.publish(kind, seamless); }
    catch (error) { this.recover(kind, error); }
  }

  setRetrying(kind, active) {
    if (this.retrying.has(kind) === active) return;
    if (active) this.retrying.add(kind);
    else this.retrying.delete(kind);
    this.onLocalRetry?.();
  }

  reduceCameraQuality() {
    if (this.cameraLevel < CAMERA_BITRATES.length - 1) {
      this.cameraLevel++;
      this.onLocalRetry?.();
    }
  }

  recover(kind, error, congested = false) {
    this.stopPublisher(kind);
    const track = this.local[kind];
    if (!this.connected || !track) return;
    if (kind === 'video' && congested) this.reduceCameraQuality();
    const attempt = this.attempts[kind] = (this.attempts[kind] || 0) + 1;
    if (attempt > 4 || track.readyState !== 'live') {
      this.setRetrying(kind, false);
      this.onLocalFailure?.(kind);
      this.onError?.(Error((kind === 'audio' ? 'Microphone' : 'Camera') + ' stopped. ' + error.message));
      return;
    }
    this.setRetrying(kind, true);
    // A partial WebM session cannot resume midstream. Start a fresh header
    // after the socket drains, unless the user muted or left in the meantime.
    this.retry[kind] = setTimeout(() => {
      if (this.connected && this.local[kind] === track) this.restart(kind);
    }, 300 * 2 ** (attempt - 1));
  }

  publish(kind, seamless = false) {
    const replaces = seamless ? this.publishers[kind]?.session : '';
    this.stopPublisher(kind, !replaces);
    const track = this.local[kind];
    if (!this.connected || !track) return;
    if (track.readyState !== 'live') throw Error('The device is no longer available.');
    const video = kind === 'video', mime = video ? 'video/webm;codecs=vp8' : 'audio/webm;codecs=opus';
    if (!globalThis.MediaRecorder?.isTypeSupported(mime) || !globalThis.MediaSource?.isTypeSupported(mime) ||
        (video && !HTMLVideoElement.prototype.captureStream)) {
      throw Error('Camera and microphone sharing require WebM recording and playback. Use Chrome or Edge.');
    }
    const recorder = new MediaRecorder(new MediaStream([track]), { mimeType: mime,
      ...(video ? { videoBitsPerSecond: CAMERA_BITRATES[this.cameraLevel], videoKeyFrameIntervalDuration: 1000 } : { audioBitsPerSecond: 32000 }) });
    const publisher = { recorder, session: crypto.randomUUID().replaceAll('-', ''), seq: 0, pending: Promise.resolve(), queuedBytes: 0, startedAt: Date.now() };
    this.publishers[kind] = publisher;
    const fail = error => { if (this.publishers[kind] === publisher) this.recover(kind, error); };
    const watch = () => {
      clearTimeout(publisher.watchdog);
      publisher.watchdog = setTimeout(() => fail(Error('The recorder stopped sending data.')), video ? MEDIA_SILENCE_MS : 6000);
    };
    recorder.ondataavailable = event => {
      if (!event.data.size || this.publishers[kind] !== publisher) return;
      publisher.queuedBytes += event.data.size;
      if (publisher.queuedBytes > 1024 * 1024) { fail(Error('Encoding could not keep up.')); return; }
      publisher.pending = publisher.pending.then(async () => {
        const bytes = new Uint8Array(await event.data.arrayBuffer());
        for (let offset = 0; offset < bytes.length; offset += WpCameraProtocol.MAX_CHUNK) {
          if (this.publishers[kind] !== publisher) return;
          const packet = WpCameraProtocol.pack({ session: publisher.session, seq: publisher.seq++ }, bytes.subarray(offset, offset + WpCameraProtocol.MAX_CHUNK));
          if (!this.sendBinary(packet, kind)) {
            this.recover(kind, Error('Upload could not keep up.'), true);
            return;
          }
          this.setRetrying(kind, false);
          if (Date.now() - publisher.startedAt >= (video ? 15000 : 6000)) this.attempts[kind] = 0;
          watch();
        }
      }).catch(fail).finally(() => { publisher.queuedBytes -= event.data.size; });
    };
    recorder.onerror = event => fail(event.error || Error('Recording stopped.'));
    recorder.onstop = () => fail(Error('Recording stopped.'));
    recorder.start(video ? 200 : 100);
    this.send({ type: 'camera-start', session: publisher.session, mime, video, audio: !video,
      ...(video ? { bitrate: CAMERA_BITRATES[this.cameraLevel], ...(replaces ? { replaces } : {}) } : {}) });
    watch();
  }

  onMessage(message) {
    if (message.type === 'camera-restart' || message.type === 'camera-error') {
      for (const kind of kinds) {
        if (message.session && this.publishers[kind]?.session !== message.session) continue;
        if (message.type === 'camera-restart') {
          if (kind === 'video' && message.congested) this.reduceCameraQuality();
          this.restart(kind, kind === 'video');
        }
        else this.recover(kind, Error(message.error));
      }
      return;
    }
    if (message.type === 'camera-stop') {
      for (const [key, repair] of this.repairs) if (repair.id === message.id && repair.session === message.session) this.cancelRepair(key);
      for (const peers of [this.peers, this.audioPeers]) if (peers.get(message.id)?.session === message.session) this.closeStream(peers, message.id);
      return;
    }
    if (message.type !== 'camera-start' || !/^[a-zA-Z0-9_-]{6,40}$/.test(message.id || '') || !WpCameraProtocol.validSession(message.session)) return;
    const audio = message.audio, peers = audio ? this.audioPeers : this.peers;
    this.cancelRepair(this.repairKey(message.id, audio));
    const former = peers.get(message.id);
    let previous = null;
    if (!audio && former && message.replaces === former.session) {
      // Keep displaying the last decoded camera while the new encoder warms up.
      // A rapid second replacement can retain at most one old decoder.
      previous = former.previous || former;
      former.previous = null;
      clearTimeout(former.watchdog);
      if (former !== previous) this.releasePeer(former);
    } else this.closeStream(peers, message.id);
    if (!globalThis.MediaSource?.isTypeSupported(message.mime) || (!audio && !HTMLVideoElement.prototype.captureStream)) {
      if (previous) { this.releasePeer(previous); peers.delete(message.id); this.onPeerGone?.(message.id); }
      this.onError?.(Error('This browser cannot play the shared media format. Use Chrome or Edge.')); return;
    }
    const media = new MediaSource();
    const element = audio ? this.getPeerAudio(message.id) : document.createElement('video');
    if (!audio) {
      element.autoplay = true; element.playsInline = true; element.muted = true;
      element.setAttribute('aria-hidden', 'true');
      element.style.cssText = 'position:fixed;width:1px;height:1px;left:0;bottom:0;opacity:0;pointer-events:none';
      document.body.appendChild(element);
    }
    const url = URL.createObjectURL(media);
    element.src = url;
    const peer = { id: message.id, session: message.session, seq: 0, element, media, url, queue: [],
      queuedBytes: 0, buffer: null, peers, audio, previous, bitrate: message.bitrate, lastPacketAt: performance.now() };
    peers.set(peer.id, peer);
    this.watchPeer(peer);
    if (audio) {
      // Play Opus directly. No muted video, captureStream or second decoder.
      this.renderPeerAudio();
    } else {
      const stream = peer.stream = element.captureStream();
      this.onVideoState?.(peer.id);
      const refresh = () => {
        if (peers.get(peer.id) !== peer) return;
        if (peer.previous && !stream.getVideoTracks().some(track => track.readyState === 'live' && !track.muted)) return;
        this.onRemoteStream(peer.id, stream);
        if (peer.previous) { this.releasePeer(peer.previous); peer.previous = null; }
      };
      stream.addEventListener('addtrack', event => { event.track.addEventListener('unmute', refresh); refresh(); });
      element.addEventListener('loadedmetadata', () => { refresh(); element.play().catch(error => this.failPeer(peer, error)); });
    }
    element.onerror = () => this.failPeer(peer, Error('The shared media could not be decoded.'));
    media.addEventListener('sourceopen', () => {
      if (peers.get(peer.id) !== peer) return;
      try {
        peer.buffer = media.addSourceBuffer(message.mime);
        peer.buffer.addEventListener('updateend', () => this.append(peer));
        peer.buffer.addEventListener('error', () => this.failPeer(peer, Error('The shared media stream is invalid.')));
        this.append(peer);
      } catch (error) { this.failPeer(peer, error); }
    }, { once: true });
  }

  watchPeer(peer) {
    const check = () => {
      if (peer.peers.get(peer.id) !== peer) return;
      const elapsed = performance.now() - peer.lastPacketAt;
      if (elapsed >= MEDIA_SILENCE_MS) {
        this.failPeer(peer, Error('The media feed stopped sending data.'));
        return;
      }
      peer.watchdog = setTimeout(check, MEDIA_SILENCE_MS - elapsed);
    };
    peer.watchdog = setTimeout(check, MEDIA_SILENCE_MS);
  }

  onPacket(packet) {
    const parsed = WpCameraProtocol.unpack(packet);
    if (!parsed) return;
    const { header, bytes } = parsed;
    const mic = this.audioPeers.get(header.id);
    const peer = mic?.session === header.session ? mic : this.peers.get(header.id);
    if (!peer || peer.session !== header.session) return;
    if (header.seq !== peer.seq++) { this.failPeer(peer, Error('Media stream was interrupted.')); return; }
    const now = performance.now();
    peer.lastPacketAt = now;
    if (!peer.element.paused) {
      // Check the playback clock, never the signal level. A quiet microphone
      // still produces a continuous Opus timeline.
      if (peer.lastTime !== peer.element.currentTime) {
        peer.lastTime = peer.element.currentTime;
        peer.lastProgress = now;
      } else if (now - peer.lastProgress > 6000) {
        this.failPeer(peer, Error('Media playback stalled.')); return;
      }
    }
    peer.queuedBytes += bytes.length;
    if (peer.queuedBytes > 1024 * 1024) { this.failPeer(peer, Error('Media playback could not keep up.')); return; }
    peer.queue.push(bytes); this.append(peer);
  }

  append(peer) {
    if (peer.peers.get(peer.id) !== peer || !peer.buffer || peer.buffer.updating) return;
    const { element, buffer } = peer;
    try {
      if (buffer.buffered.length) {
        const end = buffer.buffered.end(buffer.buffered.length - 1);
        if (end - element.currentTime > 0.9) element.currentTime = Math.max(buffer.buffered.start(0), end - 0.3);
        if (element.currentTime > 8 && buffer.buffered.start(0) < element.currentTime - 6) { buffer.remove(0, element.currentTime - 4); return; }
        if (!peer.audio && element.paused) element.play().catch(error => this.failPeer(peer, error));
      }
      const bytes = peer.queue.shift();
      if (bytes) { peer.queuedBytes -= bytes.length; buffer.appendBuffer(bytes); }
    } catch (error) { this.failPeer(peer, error); }
  }

  failPeer(peer, error) {
    if (peer.peers.get(peer.id) !== peer) return;
    const { id, session } = peer;
    const key = this.repairKey(id, peer.audio);
    const label = peer.audio ? 'Microphone audio' : 'Camera feed';
    const request = () => this.send({ type: 'camera-resync', id, session });
    const retry = attempt => {
      if (attempt === 3) {
        this.repairs.delete(key);
        if (!peer.audio) this.onVideoState?.(id);
        this.onError?.(Error(label + ' is unavailable. ' + error.message));
        return;
      }
      // A request for a new header may be inside the server's restart limit.
      // Cancel retries on a fresh session, mute, departure or disconnect.
      this.repairs.set(key, { id, session, timer: setTimeout(() => retry(attempt + 1), MEDIA_RETRY_MS) });
      if (attempt === 0) this.closeStream(peer.peers, peer.id);
      request();
    };
    retry(0);
  }

  repairKey(id, audio) { return (audio ? 'audio:' : 'video:') + id; }

  cameraState(id) {
    if (this.repairs.has(this.repairKey(id, false))) return 'recovering';
    const peer = this.peers.get(id);
    if (!peer) return '';
    return peer.bitrate > 0 && peer.bitrate < CAMERA_BITRATES[1] ? 'reduced' : 'connected';
  }

  cancelRepair(key) {
    clearTimeout(this.repairs.get(key)?.timer);
    this.repairs.delete(key);
  }

  closeStream(peers, id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    if (peer.previous) this.releasePeer(peer.previous);
    this.releasePeer(peer);
    if (peer.audio) this.renderPeerAudio();
    else this.onPeerGone?.(id);
  }

  releasePeer(peer) {
    clearTimeout(peer.watchdog);
    peer.element.onerror = null;
    peer.element.pause(); peer.element.removeAttribute('src'); peer.element.load();
    URL.revokeObjectURL(peer.url);
    if (peer.audio) return;
    peer.element.remove();
    peer.stream?.getTracks().forEach(track => track.stop());
  }

  closePeer(id) {
    this.cancelRepair(this.repairKey(id, false));
    this.cancelRepair(this.repairKey(id, true));
    this.closeStream(this.peers, id);
    this.closeStream(this.audioPeers, id);
  }
  closeAll() {
    this.connected = false;
    for (const id of this.repairs.keys()) this.cancelRepair(id);
    for (const kind of kinds) {
      this.stopPublisher(kind);
      this.setRetrying(kind, false);
    }
    for (const peers of [this.peers, this.audioPeers]) for (const id of peers.keys()) this.closeStream(peers, id);
  }
}
