'use strict';

const CACHE = 'watch-party-shell-v73';
const SHELL = new Set([
  '/favicon.svg', '/icon-192.png', '/icon-512.png', '/css/app.css',
  '/js/app.js', '/js/ui/core.js', '/js/ui/sources.js', '/js/ui/controls.js', '/js/ui/services.js', '/js/ui/social.js', '/js/ui/host.js', '/js/ui/browse.js', '/js/ui/anime.js',
  '/js/capabilities.js', '/js/file-playback.js', '/js/media.js', '/js/net.js',
  '/js/platform.js', '/js/theme.js', '/js/player.js', '/js/player-window.js', '/js/camera-relay.js', '/js/camera-protocol.js', '/js/sync.js', '/js/visuals.js',
  '/js/fullscreen.js', '/js/subtitles.js',
  '/js/youtube-end.js',
  '/js/anime-resume.js', '/js/playback-resume.js', '/js/camera-layout.js', '/js/camera-gallery.js', '/js/player-menu.js', '/js/live-captions.js',
  '/js/emoji-picker.js', '/js/notifications.js', '/data/emoji.json',
]);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([...SHELL])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('watch-party-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || (!SHELL.has(url.pathname) && url.pathname !== '/vendor/hls.min.js')) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const cacheKey = url.pathname;
    // Network first: after an update every device gets the new page code at once; the cache is only an offline fallback.
    // 'no-cache' still asks the server every time, but an unchanged file comes back as a tiny 304.
    try {
      const response = await fetch(request, { cache: 'no-cache' });
      if (response.ok) cache.put(cacheKey, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      throw error;
    }
  }));
});
