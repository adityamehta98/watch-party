'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Room } = require('../server/room');

test('missing Netflix episode artwork reuses the exact known show without changing saved progress', async () => {
  const { playbackResumeEntries, playbackResumeCard } = await import('../public/js/playback-resume.js');
  const known = { id: 'ep10', service: 'netflix', title: 'Rising ImpactE10Playoffs', position: 1400, duration: 1435, updatedAt: 10,
    netflix: { title: 'Rising Impact', seriesId: '81563026', episode: 10, episodeTitle: 'Playoffs', season: 1,
      finalEpisode: false, poster: 'https://occ-1.nflxso.net/dnm/api/v6/show.jpg' } };
  const latest = { id: 'ep12', service: 'netflix', url: 'https://www.netflix.com/watch/81686149',
    title: 'Rising ImpactE12To the Battlefield!', position: 393, duration: 1699, updatedAt: 20 };
  const before = JSON.stringify([known, latest]);
  const entries = playbackResumeEntries([known, latest]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].netflix.poster, known.netflix.poster);
  assert.equal(entries[0].netflix.episode, 12);
  assert.equal(entries[0].netflix.season, undefined, 'never infer a season or completion from another episode');
  assert.equal(entries[0].netflix.finalEpisode, undefined);
  assert.equal(entries[0].url, latest.url);
  assert.equal(entries[0].position, latest.position);
  const html = playbackResumeCard(entries[0], true);
  assert.match(html, /show\.jpg/);
  assert.match(html, /Ep 12 — To the Battlefield!/);
  assert.match(html, /Resume at 6:33 \/ 28:19/);
  assert.equal(JSON.stringify([known, latest]), before);
  assert.equal(playbackResumeEntries([known, { ...latest, hidden: true }]).length, 0);
  assert.equal(playbackResumeEntries([known, { ...latest, position: 1698 }]).length, 0);
  const ambiguous = { ...known, id: 'other', netflix: { ...known.netflix, seriesId: '999' } };
  assert.equal(playbackResumeEntries([known, ambiguous, latest])[0].netflix, undefined);
  assert.equal(playbackResumeEntries([known, { ...latest, title: 'Rising ImpactfulE12Other show' }])[0].netflix, undefined);
  const verified = { ...latest, netflix: { title: 'Rising Impact', seriesId: '81563026', episode: 12 } };
  assert.equal(playbackResumeEntries([known, ambiguous, verified])[0].netflix.poster, known.netflix.poster);
});

test('switching a restricted YouTube video into the in-app service player retains its asset, position and play state', t => {
  const messages = [];
  const room = new Room({ config: { roomKey: 'youtubeFallbackTest123', room: { autoWait: false } }, library: {} });
  t.after(() => room.shutdown());
  const host = { id: 'hostclient', name: 'Host', role: 'host', admitted: true, perms: { playback: true },
    ws: { readyState: 1, send(raw) { messages.push(JSON.parse(raw)); } } };
  room.clients.set(host.id, host);
  const url = 'https://www.youtube.com/watch?v=abcdefghijk';
  room.selectUrl(host, url, false, { title: 'Selected video', duration: 900, position: 123, playing: true });
  const id = room.movie.id;
  room.onMessage(host, { type: 'select-url', url, inTabs: true, title: room.movie.title, duration: 900, position: 123, playing: true });
  assert.equal(room.movie.kind, 'service');
  assert.equal(room.movie.service, 'youtube');
  assert.equal(room.movie.id, id);
  assert.equal(room.state.position, 123);
  assert.equal(room.state.playing, true);
  assert.equal(messages.filter(m => m.type === 'movie').length, 2);
  room.selectUrl(host, url, false, { position: 123 });
  assert.equal(room.movie.kind, 'youtube', 'switching back also changes the adapter');
});

test('page headers identify the YouTube embedding origin without exposing the room URL', () => {
  const source = fs.readFileSync(path.join(__dirname, '../server/index.js'), 'utf8');
  const fn = source.slice(source.indexOf('function securityHeaders('), source.indexOf('\n}', source.indexOf('function securityHeaders(')) + 2);
  const headers = {};
  const context = vm.createContext({ effectiveHost: () => 'localhost:1234', isTheaterPage: () => false, artworkSources: '' });
  vm.runInContext(fn, context);
  context.securityHeaders({}, { setHeader(name, value) { headers[name] = value; } });
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  const page = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(page, /<meta name="referrer" content="strict-origin-when-cross-origin">/);
  assert.doesNotMatch(page, /<meta name="referrer" content="no-referrer">/);
  assert.equal(headers['X-Frame-Options'], 'DENY');
});

test('YouTube restriction offers the host an in-app fallback and identifies error 153 separately', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/ui/controls.js'), 'utf8');
  const fn = source.slice(source.indexOf('function renderNotice()'), source.indexOf('\nfor (const event', source.indexOf('function renderNotice()')));
  const el = {};
  const context = vm.createContext({ $: () => el, tuneIn: {}, hideTuneIn() {}, S: { movie: { kind: 'youtube' } },
    M: { isAdapter: true, error: { yt: 150 } }, player: {}, isHost: true, esc: x => x });
  vm.runInContext(fn, context);
  context.renderNotice();
  assert.match(el.innerHTML, /data-youtube-party/);
  assert.match(el.innerHTML, /Play in Watch Party/);
  context.isHost = false;
  context.renderNotice();
  assert.doesNotMatch(el.innerHTML, /data-youtube-party/);
  context.M.error.yt = 153;
  context.renderNotice();
  assert.match(el.innerHTML, /could not identify/);
  assert.doesNotMatch(el.innerHTML, /blocks the embedded player/);
});
