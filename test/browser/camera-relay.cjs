'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { spawn } = require('node:child_process');
const { WebSocket, WebSocketServer } = require('ws');
const { Room } = require('../../server/room');
const micTest = process.argv.includes('--microphones');
const navigationTest = process.argv.includes('--navigation');
const appTest = micTest || navigationTest;
const root = path.resolve(__dirname, '../..'), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const room = new Room({ config: { adminKey: 'cameraTestHostKey01234', roomKey: 'cameraTestGuestKey1234', room: { requireApproval: false } }, library: { list: () => ({ items: [], folders: [] }) } });
const server = http.createServer((req, res) => {
  if (appTest) {
    const name = new URL(req.url, 'http://localhost').pathname;
    const asset = require('../../server/assets').get(/^\/(host|join)\//.test(name) ? 'index.html' : name);
    if (!asset) { res.writeHead(404); return res.end(); }
    res.setHeader('Content-Type', asset.type); return res.end(asset.body);
  }
  if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); if (!req.headers.cookie) res.setHeader('Set-Cookie', 'test_session=' + require('node:crypto').randomUUID()); res.end('<!doctype html><title>Isolated camera relay test</title><body>Camera relay test</body>'); return; }
  const file = { '/js/camera-relay.js': 'public/js/camera-relay.js', '/js/camera-protocol.js': 'public/js/camera-protocol.js', '/js/net.js': 'public/js/net.js', '/css/app.css': 'public/css/app.css', '/js/emoji-picker.js': 'public/js/emoji-picker.js' }[req.url];
  if (!file) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(fs.readFileSync(path.join(root, file)));
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, ws => {
  const key = appTest ? new URL(req.url, 'http://localhost').searchParams.get('k') : 'cameraTestGuestKey1234';
  room.onConnection(ws, key, { local: true, session: req.headers.cookie || 'test-session' });
}));
const browsers = [];
async function browser(label, port) {
  const profile = path.join(root, 'app/cache', 'relay-browser-' + label + '-' + process.pid);
  const proc = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--remote-debugging-port=0', '--autoplay-policy=user-gesture-required', '--mute-audio',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let output = '';
  proc.stderr.on('data', chunk => { output += chunk; });
  const end = Date.now() + 15000;
  while (!/DevTools listening on (ws:\/\/[^\s]+)/.test(output)) { if (Date.now() > end) throw Error('Chrome did not start'); await wait(100); }
  const endpoint = /DevTools listening on (ws:\/\/[^\s]+)/.exec(output)[1];
  const pages = await (await fetch(new URL('/json/list', endpoint.replace('ws:', 'http:')))).json();
  const socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let next = 0; const pending = new Map();
  socket.on('message', raw => { const message = JSON.parse(raw); if (message.id) {
    const result = pending.get(message.id); pending.delete(message.id);
    if (message.error) result.reject(message.error); else result.resolve(message.result);
  } });
  const call = (method, params) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const client = { proc, socket, call, evaluate, label }; browsers.push(client);
  if (appTest) {
    const host = label === 'host';
    const url = 'http://127.0.0.1:' + port + (host ? '/host/cameraTestHostKey01234' : '/join/cameraTestGuestKey1234');
    await call('Page.navigate', { url }); await call('Page.bringToFront', {});
    await wait(350);
    await until(client, '!!window.__wp', 'Room did not load');
    await evaluate(`(async () => {
      if (!${host}) { document.querySelector('#joinName').value = 'Guest'; document.querySelector('#joinForm').requestSubmit(); }
      const ac = new AudioContext(); await ac.resume();
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async opts => {
        if (!opts.audio) return capture(opts);
        const tone = ac.createOscillator(), destination = ac.createMediaStreamDestination();
        tone.frequency.value = ${host ? 440 : 880}; tone.connect(destination); tone.start();
        return destination.stream;
      };
      const meters = new WeakMap();
      window.micStatus = () => {
        const el = document.querySelector('audio[src]');
        const peer = [...__wp.mesh.audioPeers.values()][0];
        const state = { mic:__wp.S.mic, peerMic:[...__wp.S.peers.values()][0]?.media?.mic, output:!!el,
          paused:el?.paused, time:el?.currentTime, decoded:peer?.element.currentTime,
          session:peer?.session, packets:peer?.seq, error:document.querySelector('#toasts')?.textContent };
        if (!el || el.muted || el.paused || !el.volume) return state;
        if (!meters.has(el)) {
          const analyser = ac.createAnalyser();
          analyser.smoothingTimeConstant = 0;
          ac.createMediaElementSource(el).connect(analyser).connect(ac.destination);
          meters.set(el,analyser);
        }
        const analyser = meters.get(el), data = new Float32Array(analyser.frequencyBinCount);
        analyser.getFloatFrequencyData(data);
        state.freq = data.indexOf(Math.max(...data)) * ac.sampleRate / analyser.fftSize;
        state.context = ac.state;
        return state;
      };
    })()`);
    await until(client, '!!__wp.S.me', 'User did not join');
    return client;
  }
  await call('Page.navigate', { url: `http://127.0.0.1:${port}/` }); await call('Page.bringToFront', {}); await wait(200);
  await evaluate(`(async () => {
    globalThis.NativeLocalRTC = RTCPeerConnection;
    globalThis.RTCPeerConnection = class { constructor() { throw Error('Direct RTC is forbidden in this test'); } };
    const { CameraRelay } = await import('/js/camera-relay.js');
    const { Connection } = await import('/js/net.js');
    const errors = [], videos = new Map(), audio = new Map();
    const conn = new Connection('cameraTestGuestKey1234', () => ({ type: 'hello', clientId: '${label}000001', name: '${label}', capabilities: {} }));
    const relay = new CameraRelay({ send: m => conn.send(m), sendBinary: p => conn.sendBinary(p), onError: e => errors.push(e.message),
      getPeerAudio(id) {
        if (!audio.has(id)) {
          const element = document.createElement('audio'), context = new AudioContext(), analyser = context.createAnalyser();
          document.body.appendChild(element);
          context.createMediaElementSource(element).connect(analyser).connect(context.destination);
          context.resume(); audio.set(id, { context, analyser, element });
        }
        return audio.get(id).element;
      },
      renderPeerAudio() {
        for (const {element} of audio.values()) if (element.src && element.paused) element.play().catch(e => { if (e.name !== 'AbortError') errors.push(e.message); });
      },
      onRemoteStream: (id, stream) => {
        let video = videos.get(id);
        if (!video) { video = document.createElement('video'); video.autoplay = true; video.muted = true; video.playsInline = true; document.body.appendChild(video); videos.set(id, video); }
        if (video.srcObject !== stream) { video.srcObject = stream; video.play().catch(e => { if (e.name !== 'AbortError') errors.push(e.message); }); }
      }, onPeerGone: id => { videos.get(id)?.remove(); videos.delete(id); } });
    conn.on('welcome', () => { relay.closeAll(); relay.connect(); globalThis.welcomed = (globalThis.welcomed || 0) + 1; });
    conn.on('camera-packet', packet => relay.onPacket(packet));
    for (const type of ['camera-start', 'camera-stop', 'camera-restart', 'camera-error']) conn.on(type, m => relay.onMessage(m));
    conn.on('peer-leave', m => relay.closePeer(m.id));
    conn.on('status', status => { if (status !== 'open') relay.closeAll(); });
    const chat = [];conn.on('chat',message=>{if(!message.message.system)chat.push(message.message);});
    globalThis.fixture = { relay, conn, errors, videos, audio, chat }; conn.connect();
    return true;
  })()`);
  return client;
}
async function until(client, expression, message, timeout = 12000) {
  const end = Date.now() + timeout;
  while (!(await client.evaluate(expression))) {
    if (Date.now() > end) throw Error(message + ' ' + JSON.stringify(await client.evaluate(appTest ? '({ screen:document.querySelector("#app")?.dataset.screen, tab:window.__wp?.S.tab, audio:window.micStatus?.() })' : '({ errors: fixture.errors, peers: [...fixture.relay.peers.values()].map(p => ({id:p.id, q:p.queuedBytes, state:p.media.readyState, tracks:p.stream.getTracks().map(t=>({kind:t.kind, muted:t.muted})), time:p.element.currentTime, error:p.element.error?.message, ranges:p.buffer ? [...Array(p.buffer.buffered.length)].map((_,i)=>[p.buffer.buffered.start(i),p.buffer.buffered.end(i)]) : [] })) })')));
    await wait(100);
  }
}
async function publish(client, color, withAudio = true) {
  await client.evaluate(`(async () => {
    if (!fixture.track) {
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90; document.body.appendChild(canvas);
      let i = 0; const context = canvas.getContext('2d');
      fixture.paint = setInterval(() => { context.fillStyle = '${color}'; context.fillRect(0,0,160,90); context.fillStyle = 'white'; context.fillRect(i++ % 160,0,4,4); }, 50);
      fixture.track = canvas.captureStream(20).getVideoTracks()[0];
    }
    await fixture.relay.setLocalTrack('video', fixture.track);
    ${withAudio ? `fixture.ac = new AudioContext(); await fixture.ac.resume();
    const oscillator = fixture.ac.createOscillator(), destination = fixture.ac.createMediaStreamDestination(); oscillator.frequency.value = 440; oscillator.connect(destination); oscillator.start();
    await fixture.relay.setLocalTrack('audio', destination.stream.getAudioTracks()[0]);` : ''}
    fixture.conn.send({type:'media',cam:true,mic:${withAudio}}); return true;
  })()`);
}
async function frames(client, count = 1) {
  await until(client, `fixture.videos.size === ${count} && [...fixture.videos.values()].every(v => v.videoWidth === 160 && !v.paused && v.getVideoPlaybackQuality().totalVideoFrames > 4)`, 'No real decoded camera frames in ' + client.label);
}
async function colors(client) {
  const result = await client.evaluate(`(() => {
    const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;const context=canvas.getContext('2d');
    return [...fixture.videos].map(([id,video])=>{context.drawImage(video,80,45,1,1,0,0,1,1);const pixel=context.getImageData(0,0,1,1).data;return {id,red:pixel[0],blue:pixel[2]};});
  })()`);
  if (!result.every(pixel => pixel.id.startsWith('alpha') ? pixel.red > 150 && pixel.blue < 80 : pixel.blue > 150 && pixel.red < 80)) throw Error('Wrong partner pixels: '+JSON.stringify(result));
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  if (navigationTest) {
    const host = await browser('host', port), guest = await browser('guest', port);
    const select = (client, tab) => client.evaluate(`document.querySelector('[data-tab="${tab}"]').click(); true`);
    for (const client of [host, guest]) {
      for (const tab of ['chat', 'people', 'observatory', 'library', ...(client === host ? ['settings'] : [])]) {
        await select(client, tab);
        await until(client, `__wp.S.tab === "${tab}" && document.querySelector('[data-panel="${tab}"]').checkVisibility()`, tab + ' did not open');
      }
      await select(client, 'library');
      await client.evaluate(`(() => {
        const active = document.querySelector('[data-tab="library"]');
        active.focus();
        active.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft', bubbles:true, cancelable:true}));
      })()`);
      await until(client, '__wp.S.tab === "observatory" && document.activeElement.dataset.tab === "observatory"', 'Keyboard navigation did not move focus and selection');
      await client.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}))`);
      await until(client, `__wp.S.tab === "${client === host ? 'settings' : 'library'}"`, 'End key focused the wrong tab');
    }
    await guest.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 1, mobile: true });
    await select(guest, 'chat'); await select(host, 'chat');
    await guest.evaluate(`(() => {
      const text = document.querySelector('#chatInput');
      text.value = 'Navigation smoke test';
      document.querySelector('#chatForm').requestSubmit();
    })()`);
    await until(host, 'document.querySelector("#chatList").textContent.includes("Navigation smoke test")', 'Chat did not reach host after navigation');
    console.log('PASS: host and guest tabs, keyboard focus, guest settings visibility and narrow-layout chat');
    return;
  }
  if (micTest) {
    const host = await browser('host', port), guest = await browser('guest', port);
    const both = fn => Promise.all([host, guest].map(fn));
    const toggle = (client, kind) => client.evaluate("document.querySelector('#" + kind + "Btn').click(); true");
    const hear = client => until(client, 'Math.abs(micStatus().freq - ' + (client === host ? 880 : 440) + ') < 35 && micStatus().time > 0.3', client.label + ' cannot hear partner', 8000);
    const mute = async () => {
      await both(c => toggle(c,'mic'));
      await both(c => until(c, '!micStatus().mic && !micStatus().peerMic && !micStatus().output', 'Mute failed'));
    };
    const unmute = async () => {
      await both(c => toggle(c,'mic'));
      try { await both(hear); } catch (e) { console.log('Failure', await both(c=>c.evaluate('micStatus()'))); throw e; }
      console.log('PASS: partner tones in Hz (host, guest)', await both(c=>c.evaluate('micStatus().freq')));
    };
    await both(c=>toggle(c,'cam'));
    await both(c=>until(c, '__wp.S.cam', 'Camera did not open'));
    await unmute();
    const cameraSessions = await both(c => c.evaluate('__wp.mesh.publishers.video.session'));
    await mute();
    await wait(Number(process.env.MIC_PAUSE_MS) || 15000);
    // Simulate a transient upload queue overflow on just the guest's first
    // outgoing chunk after unmute. Neither peer should have to toggle again.
    await guest.evaluate(`(() => {
      const relay = __wp.mesh, send = relay.sendBinary;
      relay.sendBinary = packet => {
        if (WpCameraProtocol.unpack(packet).header.session !== relay.publishers.audio?.session) return send(packet);
        relay.sendBinary = send; window.uploadInterrupted = true; return false;
      };
    })()`);
    await unmute();
    await until(guest, '!!window.uploadInterrupted', 'Did not exercise upload recovery');
    const verifyCameras = async () => {
      const current = await both(c => c.evaluate('__wp.mesh.publishers.video.session'));
      if (current.some((value, i) => value !== cameraSessions[i])) throw Error('A microphone change restarted a camera');
    };
    await verifyCameras();
    await wait(16000); await both(hear);
    console.log('PASS: sustained audio after upload recovery with both cameras still on');
    await host.evaluate(`(() => {
      const relay = __wp.mesh, peer = [...relay.audioPeers.values()][0];
      window.failedSession = peer.session;
      relay.failPeer(peer, Error('simulated decoder failure'));
    })()`);
    await both(hear);
    await until(host, 'micStatus().session !== window.failedSession', 'Decoder was not restarted');
    await verifyCameras();
    console.log('PASS: receiver can recover only the interrupted microphone');
    await guest.evaluate(`(() => {
      const relay = __wp.mesh;
      relay.recover('audio', Error('simulated upload interruption'));
      document.querySelector('#micBtn').click();
    })()`);
    await wait(1200);
    if (!await guest.evaluate('!__wp.S.mic && !__wp.mesh.local.audio && !__wp.mesh.publishers.audio') ||
        !await host.evaluate('!micStatus().output && !micStatus().peerMic')) throw Error('Mute during recovery failed');
    await hear(guest);
    console.log('PASS: muting cancels mic retry and preserves incoming speech');
    await toggle(guest,'mic'); await both(hear);
    await host.evaluate(`(() => {
      const relay = __wp.mesh, peer = [...relay.peers.values()][0];
      window.silentSession = peer.session;
      const receive = relay.onPacket.bind(relay);
      relay.onPacket = packet => {
        if (WpCameraProtocol.unpack(packet)?.header.session !== window.silentSession) receive(packet);
      };
      const gone = relay.onPeerGone;
      relay.onPeerGone = id => {
        gone(id);
        if (id === peer.id) window.silentCameraCleared = document.querySelector('#cams .tile:not(.self) .camera-status')?.hidden === false;
      };
    })()`);
    await until(host, 'window.silentCameraCleared && [...__wp.mesh.peers.values()].some(peer => peer.session !== window.silentSession && peer.element.currentTime > 0.2)', 'Silent video did not clear and recover', 18000);
    await both(hear);
    console.log('PASS: silent video cleared and recovered without interrupting either microphone');
    await host.evaluate(`(() => {
      const relay = __wp.mesh;
      const peer = [...relay.peers.values()][0];
      const send = relay.send;
      window.restoreMediaSend = () => { relay.send = send; };
      relay.send = message => message.type === 'camera-resync' && message.session === peer.session ? false : send(message);
      relay.failPeer(peer, Error('camera stopped responding'));
    })()`);
    await until(host, `!document.querySelector('#cams .tile:not(.self)') && [...__wp.S.peers.values()].some(peer => peer.media.cam)`,
      'A camera whose recovery expired retained its waiting tile', 20000);
    await both(hear);
    await host.evaluate('restoreMediaSend(); true');
    await guest.evaluate("__wp.mesh.restart('video', true); true");
    await until(host, `document.querySelector('#cams .tile:not(.self) video')?.style.visibility === 'visible'`, 'New camera feed did not return after failed recovery');
    console.log('PASS: the gallery removes an exhausted camera tile and brings it back on a fresh stream');
    if (!process.env.SMOKE_PORT) {
      const guestId = await guest.evaluate('__wp.S.me.id');
      const slow = room.clients.get(guestId).ws;
      const hostBitrate = '__wp.mesh.publishers.video?.recorder.videoBitsPerSecond';
      const before = await host.evaluate(hostBitrate);
      const micBefore = await host.evaluate('__wp.mesh.publishers.audio.session');
      Object.defineProperty(slow, 'bufferedAmount', { configurable: true, get: () => 60 * 1024 });
      try {
        await until(host, `${hostBitrate} < ${before}`, 'Sustained receiver backlog did not lower camera bitrate');
      } finally { delete slow.bufferedAmount; }
      const adaptedSession = await host.evaluate('__wp.mesh.publishers.video.session');
      await until(guest, `document.querySelector('#cams .tile:not(.self) video')?.style.visibility === 'visible' &&
        [...__wp.mesh.peers.values()].some(peer => peer.session === ${JSON.stringify(adaptedSession)} && peer.element.currentTime > 0.5)`, 'Guest did not decode the lower-bitrate camera');
      if (await host.evaluate('__wp.mesh.publishers.audio.session') !== micBefore) throw Error('Camera adaptation restarted the microphone');
      await both(hear);
      console.log('PASS: receiver backlog lowered the real camera encoder bitrate and kept microphone audio working');
      room.settings.requireApproval = true;
      room.memory.delete(guestId);
      await guest.evaluate(`(() => {
        window.oldMic = __wp.mesh.local.audio;
        window.oldCamera = __wp.mesh.local.video;
        __wp.conn.ws.close(4005, 'test-reconnect');
      })()`);
      await until(guest, 'document.querySelector("#app").dataset.screen === "pending" && oldMic.readyState === "ended" && oldCamera.readyState === "ended"', 'Devices remained active while waiting for approval');
      await until(host, `!!document.querySelector('[data-admit="${guestId}"]')`, 'Host did not see reconnecting guest approval');
      await host.evaluate(`document.querySelector('[data-admit="${guestId}"]').click()`);
      await until(guest, 'document.querySelector("#app").dataset.screen === "room" && !__wp.S.mic && !__wp.S.cam', 'Approval unexpectedly restored device capture');
      await toggle(guest, 'cam');
      await until(guest, '__wp.S.cam', 'Camera did not start after approval');
      await toggle(guest, 'mic'); await both(hear);
      console.log('PASS: guest devices stop while waiting for approval and restart only on request');
    }
    for (const c of [host, guest]) { await mute(); await toggle(c,'cam'); await wait(700); await unmute(); }
    return;
  }
  let c;
  if (!process.argv.includes('--people-only')) {
  const a = await browser('alpha', port), b = await browser('bravo', port);
  await Promise.all([until(a, '!!globalThis.welcomed', 'Alpha not welcomed'), until(b, '!!globalThis.welcomed', 'Bravo not welcomed')]);
  await publish(a, 'red'); await publish(b, 'blue');
  await Promise.all([frames(a), frames(b)]);
  await colors(a); await colors(b);
  console.log('PASS: two independent Chrome processes receive both cameras over authenticated WebSockets, with RTCPeerConnection forbidden');
  for (const client of [a,b]) await until(client, `[...fixture.audio.values()].some(({analyser}) => { const samples = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(samples); return samples.some(x => Math.abs(x) > .01); })`, 'No decoded microphone signal in ' + client.label);
  console.log('PASS: both microphone signals survive the same transport and muted video decoding');
  c = await browser('charlie', port); await until(c, '!!globalThis.welcomed', 'Late joiner not welcomed');
  await frames(c, 2); await frames(a); await frames(b);
  console.log('PASS: late joiner decodes both live cameras from new initialization segments');
  await b.evaluate("fixture.relay.setLocalTrack('video', null)");
  await until(a, 'fixture.relay.peers.size === 0 && fixture.relay.audioPeers.size === 1 && [...fixture.audio.values()][0].element.currentTime > 0', 'Mic-only stream not received');
  await b.evaluate("fixture.track = null; true"); await publish(b, 'blue', false);
  await Promise.all([frames(a), frames(c,2)]);
  console.log('PASS: camera off/on preserves mic-only sharing and then resumes video');
  await b.evaluate("fixture.conn.ws.close(4005, 'test-reconnect'); true");
  await until(b, 'globalThis.welcomed > 1', 'WebSocket did not reconnect');
  await Promise.all([frames(a), frames(b), frames(c,2)]);
  console.log('PASS: camera publishing and both remote decoders recover after a full WebSocket reconnect');
  const services = fs.readFileSync(path.join(root, 'public/js/ui/services.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'extension/service.js'), 'utf8');
  const dock = services.slice(services.indexOf('function dockCamItems()'), services.indexOf('function enterTheater()'));
  const receiver = service.slice(service.indexOf('  function closeRtc()'), service.indexOf('  // hide the buttons'));
  await a.evaluate(`(async () => {
    const RTCPeerConnection = NativeLocalRTC;
    const S = {cam:true,me:{id:'localtest'}, peers:new Map([...fixture.relay.peers].map(([id])=>[id,{name:id,media:{cam:true}}])), remoteStreams:new Map([...fixture.relay.peers].map(([id,p])=>[id,p.stream]))};
    const mesh = {local:{video:fixture.track}}, clientId = 'localtest';
    const dock = {open:true,pc:null,rtcKey:'',cams:[],pendingIce:[]};
    let pc = null, pendingIce = [], streams = new Map(), host = null, ui = null;
    const renderFaces = () => {}, dockPush = () => {};
    const remote = {post:m=>{if(m.type==='dock-rtc') onRtc(m.data)}};
    const send = m => { if(m.type==='dock-rtc') onDockRtc(m.data); };
    ${dock}
    ${receiver}
    await dockRtcSync(); const end = performance.now() + 10000;
    const videos = [];
    while (streams.size!==dock.cams.length) { if(performance.now()>end)throw Error('No local overlay streams'); await new Promise(r=>setTimeout(r,50)); }
    for(const stream of streams.values()) {const v=document.createElement('video');v.muted=true;v.autoplay=true;v.srcObject=stream;document.body.append(v);await v.play();videos.push(v);}
    while(!videos.every(v=>v.videoWidth===160&&v.getVideoPlaybackQuality().totalVideoFrames>2)) {if(performance.now()>end)throw Error('Overlay camera did not render');await new Promise(r=>setTimeout(r,50));}
    dock.pc.close();closeRtc();videos.forEach(v=>v.remove());return true;
  })()`);
  console.log('PASS: decoded partner camera renders through the production same-browser Netflix presentation bridge');
  await wait(20000);
  for (const client of [a,b,c]) {
    const status = await client.evaluate('({errors: fixture.errors, queued: [...fixture.relay.peers.values()].map(p=>p.queuedBytes), buffered: [...fixture.relay.peers.values()].map(p=>p.buffer?.buffered.length ? p.buffer.buffered.end(p.buffer.buffered.length-1)-p.buffer.buffered.start(0) : 0)})');
    if (status.errors.length || status.queued.some(n=>n>100000) || status.buffered.some(n=>n>10)) throw Error(JSON.stringify(status));
  }
  console.log('PASS: sustained playback has no decoder errors and bounded queues/buffers');
  } else c = await browser('people', port);
  const social = fs.readFileSync(path.join(root, 'public/js/ui/social.js'), 'utf8');
  const people = social.slice(social.indexOf('function renderPeople()'), social.indexOf('function renderPeopleDrift()'));
  const page = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const panelStart = page.indexOf('<div class="panel-scroll" id="peoplePanel">');
  const panel = page.slice(panelStart, page.indexOf('</section>', panelStart));
  await c.call('Emulation.setDeviceMetricsOverride', { width: 340, height: 550, deviceScaleFactor: 1, mobile: false });
  await c.evaluate(`(async () => {
    fixture.conn.closedForGood=true;fixture.conn.ws.close();fixture.relay.closeAll();
    const style=document.createElement('link');style.rel='stylesheet';style.href='/css/app.css';document.head.append(style);await new Promise(r=>style.onload=r);
    document.documentElement.dataset.theme='dark';
    document.body.innerHTML='<main style="width:340px;height:550px;overflow:auto;background:var(--surface)">'+${JSON.stringify(panel)}+'</main>';
    document.getElementById('serverStatus').textContent='Server running';
    document.getElementById('serverDescription').textContent='Sharing stays on until you click Stop server or close the Watch Party window. Inactivity does not stop it.';
    document.getElementById('stopServer').disabled=false;
    const S={people:[{id:'host001',name:'Dudu',role:'host',admitted:true,status:{loaded:true},media:{cam:true}},{id:'guest01',name:'Baby Chikki',role:'guest',admitted:true,ip:'203.0.113.7',status:{loaded:true},media:{cam:true},perms:{playback:true,chat:true,react:true,camera:true}}],settings:{},movie:{kind:'service'}};
    const $=s=>document.querySelector(s),clientId='host001',isHost=true,renderBadges=()=>{},renderPeopleDrift=()=>{},kindOf=()=>'',setHtml=(el,html)=>{if(el._html!==html)el.innerHTML=el._html=html;};
    const esc=s=>String(s??'').replace(/[<>&"]/g,''),avatar=name=>'<div class="av" style="background:'+(name==='Dudu'?'#7fe3c6':'#7ac5e2')+'">'+name[0]+'</div>',icon=()=>'<svg viewBox="0 0 24 24" class="on"><path d="M3 6h12v12H3zM15 9l6-3v12l-6-3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
    ${people}
    renderPeople();globalThis.peopleRender=renderPeople;
    const details=$('details');if(document.querySelectorAll('details').length!==1||details.open||details.querySelector('.perm-grid').checkVisibility()||$('#startServer').checkVisibility())throw Error('Host controls are not in one collapsed section');
    if($('#peopleList').querySelector('button,input,details'))throw Error('Host controls escaped into participant rows');
    return true;
  })()`);
  const closed = await c.call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(root,'app/cache/people-controls-collapsed.png'),Buffer.from(closed.data,'base64'));
  await c.evaluate("document.querySelector('summary').click(); new Promise(r=>setTimeout(r,100))");
  await c.evaluate("peopleRender(); if(!document.querySelector('details').open || document.querySelector('.perm-grid').getBoundingClientRect().height<30 || !document.querySelector('#startServer').checkVisibility())throw Error('Expanded host controls did not persist'); document.querySelector('main').style.height='760px';true");
  await c.call('Emulation.setDeviceMetricsOverride', { width: 340, height: 760, deviceScaleFactor: 1, mobile: false });
  const opened = await c.call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(root,'app/cache/people-controls-expanded.png'),Buffer.from(opened.data,'base64'));
  console.log('PASS: People controls collapse, expand, and retain expansion through actual DOM rerenders; screenshots saved');
  const sender=await browser('imageauthor',port), reader=await browser('imagereader',port);
  await until(sender,'!!globalThis.welcomed','Image sender not admitted');await until(reader,'!!globalThis.welcomed','Image reader not admitted');
  const sendChat= social.slice(social.indexOf('function sendChat(input)'),social.indexOf("$('#chatForm').addEventListener"));
  const servicesSource=fs.readFileSync(path.join(root,'public/js/ui/services.js'),'utf8');
  const dockMessage=servicesSource.slice(servicesSource.indexOf('function onDockMessage(m)'),servicesSource.indexOf('function dockCamItems()'));
  await sender.evaluate(`(async()=>{
    await import('/js/emoji-picker.js');
    const form=document.createElement('form'),input=document.createElement('input'),button=document.createElement('button');input.maxLength=500;button.type='submit';button.textContent='Send';form.append(input,button);document.body.append(form);
    const draft=WpEmoji.createDraft(input,{onError:message=>fixture.errors.push(message)});
    const conn=fixture.conn,isHost=false,S={perms:{chat:true}},noPerm=()=>{throw Error('Chat denied')},dockPushSoon=()=>{};
    ${sendChat}
    ${dockMessage}
    form.addEventListener('submit',event=>{event.preventDefault();if(fixture.sendInOverlay){onDockMessage({type:'ui-action',action:{op:'chat',text:input.value}});input.value='';input.dispatchEvent(new Event('input'));}else sendChat(input);});
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;const context=canvas.getContext('2d');context.fillStyle='#15b7d6';context.fillRect(0,0,640,360);context.fillStyle='#fff';context.font='48px sans-serif';context.fillText('Pasted image',100,180);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    fixture.paste=()=>{const data=new DataTransfer();data.items.add(new File([blob],'clipboard.png',{type:'image/png'}));const event=new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});input.dispatchEvent(event);if(!event.defaultPrevented)throw Error('Image paste was not intercepted');};
    fixture.form=form;fixture.input=input;input.value='Keep my draft';fixture.paste();form.requestSubmit();return true;
  })()`);
  await until(sender,"fixture.input.value.startsWith('data:image/webp;base64,')",'Pasted image did not create a draft');
  await sender.evaluate("if(!fixture.input.hidden || fixture.chat.length)throw Error('Image sent before confirmation');document.querySelector('[aria-label=\"Remove attachment\"]').click();if(fixture.input.value!=='Keep my draft')throw Error('Removing an image lost the typed draft');fixture.paste();true");
  await until(sender,"fixture.input.value.startsWith('data:image/webp;base64,')",'Replacement image was not prepared');
  await sender.evaluate('fixture.form.requestSubmit();true');
  await until(reader,'fixture.chat.length===1','Image message did not reach the other browser');
  await reader.evaluate(`(async()=>{await import('/js/emoji-picker.js');const message=fixture.chat[0];if(message.text.length>56000||!message.text.startsWith('data:image/webp;base64,'))throw Error('Image was truncated');const holder=document.createElement('div');holder.innerHTML=WpEmoji.chatHtml(message.text);document.body.append(holder);const image=holder.querySelector('img');await image.decode();if(image.naturalWidth!==640)throw Error('Received image pixels were lost');return true;})()`);
  await sender.evaluate('fixture.sendInOverlay=true;fixture.paste();true');await until(sender,"fixture.input.value.startsWith('data:image/webp;base64,')",'Overlay draft failed');await sender.evaluate('fixture.form.requestSubmit();true');
  await until(reader,'fixture.chat.length===2','Netflix overlay image forwarding truncated the image');
  console.log('PASS: real clipboard image paste creates a removable draft, blocks premature Send, and renders in another browser through main chat and Netflix forwarding');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const client of browsers) { try { await client.call('Browser.close', {}); } catch {} client.socket.close(); client.proc.kill(); }
  for (const client of wss.clients) client.terminate(); wss.close(); server.close(); room.shutdown();
});
