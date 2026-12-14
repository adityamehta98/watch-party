// Runs inside Netflix's own page. Netflix's player must be moved with its own controls
// (changing the video's time directly makes Netflix show an error), so we call its player API.
(() => {
  if (window.__wpNetflix) return;
  window.__wpNetflix = true;
  function protectSideChat(theaterOrigin) {
    let sideChatFocused = false;
    const notify = action => window.parent.postMessage({ wpTheater: action }, theaterOrigin);
    const focus = HTMLElement.prototype.focus;
    // Netflix calls focus() as its controls fade, which can move the keyboard
    // from a sibling iframe. Only suppress on the player page; the profile picker
    // and PIN gate need focus() to navigate between profiles.
    HTMLElement.prototype.focus = function (...args) {
      if (!sideChatFocused || !/^\/watch\/\d+/.test(location.pathname)) return Reflect.apply(focus, this, args);
    };
    window.addEventListener('message', e => {
      if (e.source === window.parent && e.origin === theaterOrigin && e.data?.wpTheater === 'side-chat-focus') {
        sideChatFocused = e.data.active === true;
      }
    });
    const releaseForInput = e => {
      if (!e.isTrusted || !sideChatFocused) return;
      sideChatFocused = false;
      notify('player-interaction');
    };
    window.addEventListener('pointerdown', releaseForInput, true);
    window.addEventListener('keydown', releaseForInput, true);
    window.addEventListener('focus', () => { if (sideChatFocused) notify('player-focus'); });
    notify('player-focus-ready');
  }
  const theaterOrigin = location.ancestorOrigins?.[0];
  if (window.parent !== window && /^chrome-extension:\/\/[a-p]{32}$/.test(theaterOrigin || '')) protectSideChat(theaterOrigin);

  function player() {
    try {
      const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
      const ids = vp.getAllPlayerSessionIds();
      return ids.length ? vp.getVideoPlayerBySessionId(ids[ids.length - 1]) : null;
    } catch { return null; }
  }
  window.addEventListener('message', e => {
    if (e.source !== window || e.origin !== location.origin || !e.data || e.data.source !== 'wp-cs') return;
    const { op, t } = e.data;
    const p = player();
    const v = document.querySelector('video');
    const result = (ok, error = '') => window.postMessage({ source: 'wp-netflix', op, ok, error }, location.origin);
    try {
      if (op === 'navigate') {
        const url = new URL(t, location.origin);
        if (url.origin !== location.origin || !/^\/watch\/\d+\/?$/.test(url.pathname)) { result(false, 'invalid-title'); return; }
        const link = [...document.querySelectorAll('a[href]')].find(el => {
          try { const href = new URL(el.href); return href.origin === url.origin && href.pathname === url.pathname; } catch { return false; }
        });
        if (link) link.click();
        else {
          // Notify the existing SPA router. A document reload discards Netflix's
          // in-memory unlocked profile and can send the viewer back to the PIN gate.
          history.pushState({}, '', url.pathname);
          window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        }
        result(true);
      }
      else if (op === 'seek') {
        if (p && Number.isFinite(t) && t >= 0) { p.seek(Math.round(t * 1000)); result(true); }
        else result(false, 'unavailable');
      }
      else if (op === 'play') {
        if (!p && !v) { result(false, 'unavailable'); return; }
        Promise.resolve(p ? p.play() : v.play()).then(() => result(true), error => result(false, error?.name || 'blocked'));
      }
      else if (op === 'pause') { if (p) p.pause(); else if (v) v.pause(); }
      // through Netflix's own player, so its volume slider shows the same level
      else if (op === 'volume') { if (p && p.setVolume) p.setVolume(Math.max(0, Math.min(1, t))); else if (v) v.volume = Math.max(0, Math.min(1, t)); }
      else if (op === 'mute') { if (p && p.setMuted) p.setMuted(!!t); else if (v) v.muted = !!t; }
    } catch (error) { if (op === 'play' || op === 'seek') result(false, error?.name || 'unavailable'); }
  });
})();
