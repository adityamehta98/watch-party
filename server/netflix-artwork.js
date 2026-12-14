'use strict';

const SITE = 'https://www.netflix.com';
const ARTWORK_VERSION = 2;
const pageCache = new Map();
const plainPosters = new Map();

function titleArtwork(html, titleId, cleanUrl) {
  const match = /\bnetflix\.reactContext\s*=\s*([\s\S]*?)<\/script>/i.exec(html);
  if (!match) return null;
  let models;
  try {
    const raw = match[1].trim().replace(/;$/, '');
    models = JSON.parse(raw.replace(/\\(?:\\|x[\da-f]{2}|.)/gi,
      token => token[1] === 'x' ? '\\u00' + token.slice(2) : token)).models;
  } catch { return null; }
  const posters = new Map();
  let related = [];
  const pending = [{ value: models?.graphqlClcs?.data, depth: 0 }];
  while (pending.length) {
    const { value, depth } = pending.pop();
    if (!value || typeof value !== 'object' || depth > 32) continue;
    if (['Show', 'Movie'].includes(value.__typename) && /^\d{1,12}$/.test(String(value.videoId))) {
      const art = value.boxshot300;
      const portrait = art?.available !== false && (!art?.width || art.height > art.width) ? cleanUrl(art?.url) : '';
      if (portrait) posters.set(String(value.videoId), portrait);
      if (String(value.videoId) === titleId && Array.isArray(value.similarVideos)) {
        related = [...new Set(value.similarVideos.map(video => String(video?.videoId || ''))
          .filter(id => /^\d{1,12}$/.test(id) && id !== titleId))].slice(0, 3);
      }
    }
    for (const child of Object.values(value)) if (child && typeof child === 'object') pending.push({ value: child, depth: depth + 1 });
  }
  return { posters, related };
}

async function relatedPosters(titleId, { request, signal, cleanUrl }) {
  const saved = request === fetch && pageCache.get(titleId);
  if (saved && saved.until > Date.now()) return saved.task;
  const task = (async () => {
    const posters = new Map();
    try {
      // Genre-shelf images include baked-in promotional banners. Use the plain
      // boxshot300 assets exposed by public title recommendations instead.
      const response = await request(`${SITE}/title/${titleId}`, {
        redirect: 'manual', signal, headers: { accept: 'text/html', 'accept-language': 'en' },
      });
      const limit = 6 * 1024 * 1024;
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
        await response.body?.cancel(); return posters;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) return posters;
        chunks.push(Buffer.from(chunk));
      }
      const html = Buffer.concat(chunks).toString('utf8');
      return titleArtwork(html, titleId, cleanUrl)?.posters || posters;
    } catch { /* Artwork is optional; keep the playable title and resume time. */ }
    return posters;
  })();
  if (request === fetch) {
    pageCache.set(titleId, { task, until: Date.now() + 60 * 60e3 });
    if (pageCache.size > 64) pageCache.delete(pageCache.keys().next().value);
  }
  return task;
}

async function resolveNetflixArtwork(html, titleId, options) {
  const artwork = titleArtwork(html, titleId, options.cleanUrl);
  if (!artwork) return '';
  const remember = posters => {
    if (options.request !== fetch) return;
    for (const [id, poster] of posters) {
      plainPosters.set(id, { poster, until: Date.now() + 6 * 60 * 60e3 });
      if (plainPosters.size > 1000) plainPosters.delete(plainPosters.keys().next().value);
    }
  };
  remember(artwork.posters);
  if (artwork.posters.has(titleId)) return artwork.posters.get(titleId);
  const saved = options.request === fetch && plainPosters.get(titleId);
  if (saved && saved.until > Date.now()) return saved.poster;
  for (const related of artwork.related) {
    const posters = await relatedPosters(related, options);
    remember(posters);
    if (posters.has(titleId)) return posters.get(titleId);
    if (options.signal?.aborted) break;
  }
  return '';
}

module.exports = { ARTWORK_VERSION, resolveNetflixArtwork };
