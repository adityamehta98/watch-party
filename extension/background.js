// Watch Party Sync: connects a Watch Party page with a streaming tab (Netflix, Prime Video, ...),
// and shows the party (chat, cameras, people, controls) in Chrome's side panel next to the video.
// It never sees or touches the video stream itself, only play / pause / seek / volume.
importScripts('services.js', 'ad-domains.js', 'playback-history.js', 'extension-update.js');
const extensionUpdater = WPExtensionUpdate.create(chrome);
chrome.runtime.onInstalled?.addListener(details => {
  if (details.reason === 'update') extensionUpdater.restore().catch(() => {});
});

const parties = new Set(); // one entry per open Watch Party page
const docks = new Set();   // one entry per open side panel
const theaterTabs = new Set(); // tabs showing the "watch here" window (party + streaming site side by side)
const theaterParty = new Map(); // theater tab -> origin of the Watch Party page inside it
const customHosts = new Map();  // theater tab -> { host, blockPopups } for the custom site it shows
function originOf(url) { try { return new URL(url).origin; } catch { return ''; } }
function partyPageUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.username || u.password) return false;
    return (u.protocol === 'https:' && /^\/join\/[A-Za-z0-9]+\/?$/.test(u.pathname)) ||
      (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname) && /^\/host\/[A-Za-z0-9]+\/?$/.test(u.pathname));
  } catch { return false; }
}
function extensionPage(url, file) {
  try { const u = new URL(url); return u.href.split(/[?#]/)[0] === chrome.runtime.getURL(file); } catch { return false; }
}
const theaterSender = sender => sender?.id === chrome.runtime.id && sender.tab && !sender.frameId && extensionPage(sender.url, 'theater.html');
function customSite(url, partyOrigin, blockPopups) {
  try {
    const u = new URL(String(url || ''));
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.origin === partyOrigin) return null;
    return { host: u.hostname.toLowerCase(), blockPopups: blockPopups !== false };
  } catch { return null; }
}

// clicking the toolbar icon opens the party panel
try { chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {}); } catch { /* older Chrome */ }

function post(port, msg) { try { port.postMessage(msg); } catch { /* closed */ } }
function extensionHello() {
  return { type: 'hello', version: chrome.runtime.getManifest?.().version, verified: true,
    updates: true, settings: true, extensionId: chrome.runtime.id };
}
async function serviceAccess(url) {
  if (!chrome.permissions?.contains) return null;
  let origin; try { origin = new URL(url).origin; } catch { return null; }
  if (!/^https?:\/\//.test(origin)) return null;
  const allowed = await chrome.permissions.contains({ origins: [origin + '/*'] });
  return { origin, allowed };
}
async function reportServiceAccess(party) {
  const watch = party.watch;
  if (!watch) return;
  const access = await serviceAccess(watch.url);
  if (access && party.watch === watch) post(party.port, { type: 'service-access', service: watch.service, ...access });
}
async function updateFromParty(party, m) {
  const tabs = [party.tabId, ...[...parties].flatMap(p => [p.tabId, p.link?.tabId, p.pendingTab])];
  return m.op === 'check' ? extensionUpdater.check(m.required, { passive: !!m.passive }) : m.op === 'apply' ? extensionUpdater.apply(tabs) : { status: 'error' };
}

function allowedUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && !!wpServiceOf(u.hostname);
  } catch { return false; }
}

// ------------------------------------------------ which party a side panel shows
function partyForDock(dock) {
  const list = [...parties];
  // the bar on top of a player belongs to the party that watches in that very tab
  if (dock.kind === 'player') return list.find(p => (p.link && p.link.tabId === dock.tabId) || p.pendingTab === dock.tabId || p.tabId === dock.tabId) || null;
  return list.find(p => p.link && p.linkWindow === dock.windowId)
    || list.find(p => p.windowId === dock.windowId && p.watch)
    || list.find(p => p.windowId === dock.windowId)
    || list.find(p => p.watch)
    || list[0] || null;
}
function rebindDocks() {
  for (const d of docks) {
    const p = partyForDock(d);
    if (p === d.party) continue;
    if (d.party) setDockOpen(d.party);
    d.party = p;
    if (p) { post(d.port, { type: 'bound', theater: !!p.inTheater }); setDockOpen(p); if (p.ui) post(d.port, { type: 'ui', ui: p.ui }); }
    else post(d.port, { type: 'none' });
  }
}
function docksOf(party) { return [...docks].filter(d => d.party === party); }
function setDockOpen(party) {
  const list = docksOf(party);
  const open = list.length > 0;
  // cameras go to one panel at a time (the newest one)
  const primary = list.includes(party.primary) ? party.primary : (list[list.length - 1] || null);
  if (primary !== party.primary) {
    party.primary = primary;
    if (primary && party.dockOpen) post(party.port, { type: 'dock-rtc', data: { restart: true } });
  }
  const panel = list.some(d => d.kind !== 'player');
  party.panelOpen = panel; // (chat then shows in the panel, not on top of the video)
  if (open === party.dockOpen) return;
  party.dockOpen = open;
  post(party.port, { type: 'dock-state', open });
}
const rootFrame = party => (party.link && party.link.rootFrame != null ? party.link.rootFrame : 0);

// ------------------------------------------------ linking a party page with a streaming tab
function link(party, tabId, frameId, st, windowId) {
  party.link = { tabId, frameId, area: st.area || 0, rootFrame: st.root ? frameId : null };
  party.linkWindow = windowId;
  post(party.port, { type: 'linked', tabId, service: st.service, title: st.title || '', theater: !!party.inTheater });
  rebindDocks();
}
function unlink(party) {
  if (!party.link) return;
  party.link = null;
  post(party.port, { type: 'unlinked' });
  rebindDocks();
}

async function openPanel(windowId, tabId) {
  try {
    if (windowId != null) await chrome.sidePanel.open({ windowId });
    else if (tabId != null) await chrome.sidePanel.open({ tabId });
    return true;
  } catch { return false; } // Chrome only allows this right after a click
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name === 'party') onPartyPort(port);
  else if (port.name === 'dock') onDockPort(port);
  else if (port.name === 'theater') {
    if (!theaterSender(port.sender)) { port.disconnect(); return; }
    port.onMessage.addListener(message => {
      if (message?.wp === 'theater-hello' && partyPageUrl(message.party)) registerTheater(port.sender, message).catch(() => {});
    });
  }
});

async function registerTheater(sender, message) {
  const tab = sender.tab.id;
  theaterTabs.add(tab);
  theaterParty.set(tab, originOf(message.party));
  // A cached party iframe can reconnect before the theater hello.
  for (const party of parties) if (party.tabId === tab && originOf(party.port.sender?.url) === theaterParty.get(tab)) {
    party.inTheater = true;
    if (party.pendingTab == null) party.pendingTab = tab;
  }
  if ('custom' in message) {
    const site = customSite(message.custom, theaterParty.get(tab), message.blockPopups);
    if (site) customHosts.set(tab, site); else customHosts.delete(tab);
  }
  await updateFrameRules();
  injectTabFrames(tab);
}

async function prepareTheater(sender, message) {
  if (message.serviceUrl && allowedUrl(message.serviceUrl)) {
    const access = await serviceAccess(message.serviceUrl).catch(() => null);
    if (access?.allowed === false) return { ok: false, siteAccess: access.origin };
  }
  await registerTheater(sender, message);
  return { ok: true };
}

function onPartyPort(port) {
  if (port.sender?.id !== chrome.runtime.id || !partyPageUrl(port.sender.url)) { port.disconnect(); return; }
  const tab = port.sender && port.sender.tab;
  if (tab && theaterParty.has(tab.id) && originOf(port.sender.url) !== theaterParty.get(tab.id)) { port.disconnect(); return; }
  const party = { port, watch: null, link: null, pendingTab: null, tabId: tab && tab.id, frameId: port.sender ? port.sender.frameId : 0, windowId: tab && tab.windowId, ui: null, dockOpen: false, inTheater: false };
  // inside the "watch here" window, the streaming site sits in the same tab
  if (tab && theaterTabs.has(tab.id)) { party.inTheater = true; party.pendingTab = tab.id; }
  parties.add(party);
  if (extensionHello().version) post(port, extensionHello());
  // this tab keeps everyone connected while you watch in another tab: don't let Chrome unload it
  if (tab) chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  port.onDisconnect.addListener(() => {
    parties.delete(party);
    rebindDocks();
  });
  port.onMessage.addListener(async m => {
    switch (m.type) {
      case 'extension-info':
        if (extensionHello().version) post(port, extensionHello());
        reportServiceAccess(party).catch(() => {});
        break;
      case 'extension-update':
        updateFromParty(party, m).then(result => post(port, { type: 'extension-update-result', id: m.id, result }),
          () => post(port, { type: 'extension-update-result', id: m.id, result: { status: 'error', error: 'Could not update the extension.' } }));
        break;
      case 'extension-settings':
        // The extension opens its own details in the same browser/profile. A
        // native browser launch cannot identify the profile that owns this tab.
        chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id, windowId: party.windowId, active: true })
          .then(() => post(port, { type: 'extension-settings-result', id: m.id, result: { status: 'opened' } }),
            () => post(port, { type: 'extension-settings-result', id: m.id, result: { status: 'error' } }));
        break;
      case 'playback-history': {
        if (!/^\/host\//.test(new URL(port.sender.url).pathname)) return;
        const saved = await chrome.storage.local.get(null), entries = [];
        for (const [key, data] of Object.entries(saved)) {
          const service = /^wp\.progress\.v1:([^:]+):/.exec(key)?.[1];
          if (!service) continue;
          for (const value of Object.values(data?.entries || {})) {
            const entry = WPPlayback.clean(value, service);
            if (entry) entries.push({ ...entry, service });
          }
        }
        post(port, { type: 'playback-history', entries: entries.sort((a, b) => b.lastWatched - a.lastWatched).slice(0, 500) });
        break;
      }
      case 'watch':
        party.watch = { service: m.service, url: m.url, launchTitle: String(m.launchTitle || '').slice(0, 140), launchId: String(m.launchId || '').slice(0, 80), playbackRef: m.playbackRef || null, blockPopups: m.blockPopups !== false };
        reportServiceAccess(party).catch(() => {});
        if (party.link) post(port, { type: 'linked', tabId: party.link.tabId, service: m.service });
        rebindDocks();
        break;
      case 'unwatch':
        party.watch = null;
        unlink(party);
        break;
      case 'open': {
        if (!allowedUrl(m.url)) return;
        const t = await chrome.tabs.create({ url: m.url, active: true, windowId: party.windowId });
        party.pendingTab = t.id;
        if (party.link && party.link.tabId !== t.id) unlink(party);
        break;
      }
      case 'show': {
        const tabId = party.link ? party.link.tabId : party.pendingTab;
        if (tabId != null) chrome.tabs.update(tabId, { active: true }).catch(() => {});
        break;
      }
      case 'navigate':
        // the host moved on to another title: take this person's streaming tab there too
        if (!allowedUrl(m.url)) return;
        if (wpServiceOf(new URL(m.url).hostname) === 'netflix' && (party.link || party.pendingTab != null)) {
          chrome.tabs.sendMessage(party.link?.tabId ?? party.pendingTab, { wp: 'navigate', url: m.url }).catch(() => {
            post(port, { type: 'ext-problem', kind: 'navigation', error: 'Netflix navigation is not connected. Reload the Watch Party extension and retry.' });
          });
          break;
        }
        if (party.link) chrome.tabs.update(party.link.tabId, { url: m.url }).catch(() => {});
        else {
          // the tab we opened for them earlier (still on the service's front page, say), or a new one
          let done = false;
          if (party.pendingTab != null) done = await chrome.tabs.update(party.pendingTab, { url: m.url, active: true }).then(() => true).catch(() => false);
          if (!done) { const t = await chrome.tabs.create({ url: m.url, active: true, windowId: party.windowId }); party.pendingTab = t.id; }
        }
        break;
      case 'cmd':
        if (party.link) chrome.tabs.sendMessage(party.link.tabId, { wp: 'cmd', cmd: m.cmd }, { frameId: party.link.frameId }).catch(() => unlink(party));
        break;
      case 'quality-settings':
        if (party.link) {
          if (party.watch?.service === 'netflix') { chrome.tabs.create({ url: 'https://www.netflix.com/settings/playback', active: true, windowId: party.windowId }); break; }
          await chrome.tabs.update(party.link.tabId, { active: true }).catch(() => {});
          chrome.tabs.sendMessage(party.link.tabId, { wp: 'cmd', cmd: { op: 'quality' } }, { frameId: party.link.frameId }).catch(() => unlink(party));
        }
        break;
      case 'overlay':
        // chat is already on screen in the side panel or the "watch here" window; the video only shows it in fullscreen
        if (party.link) chrome.tabs.sendMessage(party.link.tabId, { wp: 'overlay', item: m.item, dockOpen: !!(party.panelOpen || party.inTheater) }, { frameId: rootFrame(party) }).catch(() => {});
        break;
      case 'allow-tab':
        // the party page itself is opening a tab (a sign-in page, say): not an ad
        party.allowTabUntil = Date.now() + 4000;
        break;
      case 'ui':
        if (!m.ui || typeof m.ui !== 'object') break;
        party.ui = { chat: party.ui?.chat || [], ...m.ui };
        for (const d of docksOf(party)) post(d.port, { type: 'ui', ui: m.ui });
        break;
      case 'ui-time':
        for (const d of docksOf(party)) post(d.port, m);
        break;
      case 'dock-rtc':
        if (party.primary) post(party.primary.port, m);
        break;
      default:
    }
  });
}

function onDockPort(port) {
  if (port.sender?.id !== chrome.runtime.id || (!extensionPage(port.sender.url, 'sidebar.html') && !partyControlsTab(port.sender.tab?.id))) { port.disconnect(); return; }
  const dock = { port, windowId: null, party: null, kind: 'panel', tabId: port.sender && port.sender.tab ? port.sender.tab.id : null };
  docks.add(dock);
  port.onDisconnect.addListener(() => {
    docks.delete(dock);
    if (dock.party) setDockOpen(dock.party);
  });
  port.onMessage.addListener(async m => {
    if (m.type === 'hello') {
      dock.windowId = m.windowId != null ? m.windowId : (port.sender && port.sender.tab ? port.sender.tab.windowId : null);
      if (m.player) dock.kind = 'player';
      dock.party = null;
      rebindDocks();
      if (!dock.party) post(port, { type: 'none' });
      return;
    }
    const party = dock.party;
    if (!party) return;
    if (m.type === 'ui-action') post(party.port, m);
    else if (m.type === 'want-cams') {
      // this dock wants the cameras now (only one gets them at a time)
      if (party.primary !== dock) { party.primary = dock; post(party.port, { type: 'dock-rtc', data: { restart: true } }); }
    }
    else if (m.type === 'dock-rtc') { if (party.primary === dock) post(party.port, m); }
    else if (m.type === 'party-tab' && party.tabId != null) {
      chrome.tabs.update(party.tabId, { active: true }).catch(() => {});
    } else if (m.type === 'show-video' && party.link) {
      chrome.tabs.update(party.link.tabId, { active: true }).catch(() => {});
    } else if (m.type === 'big-screen') {
      try {
        const w = await chrome.windows.get(dock.windowId);
        await chrome.windows.update(dock.windowId, { state: w.state === 'fullscreen' ? 'maximized' : 'fullscreen' });
      } catch { /* ignore */ }
    }
  });
}

// Messages from the streaming tabs and the party pages.
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || !m.wp || sender.id !== chrome.runtime.id) return;
  if (m.wp === 'extension-update') {
    if (!sender.tab || !partyPageUrl(sender.url) || ![...parties].some(p => p.tabId === sender.tab.id && p.port.sender.url === sender.url)) return;
    const tabs = [sender.tab.id, ...[...parties].flatMap(p => [p.tabId, p.link?.tabId, p.pendingTab])];
    const job = m.op === 'check' ? extensionUpdater.check(m.required, { passive: !!m.passive }) : m.op === 'apply' ? extensionUpdater.apply(tabs) : Promise.resolve({ status: 'error' });
    job.then(reply, () => reply({ status: 'error', error: 'Could not apply the update. Please try again.' }));
    return true;
  }
  if (m.wp === 'giphy-search') {
    let url; try { url = new URL(m.url); } catch { return; }
    if (url.origin !== 'https://api.giphy.com' || url.username || url.password || !/^\/v1\/gifs\/(?:search|trending)$/.test(url.pathname)) return;
    fetch(url.href, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000) }).then(async response => {
      if (!response.ok) throw Object.assign(Error(response.status === 429 ? 'Free GIF search limit reached. Try again later.' : 'GIPHY is unavailable. Check the key or try again later.'), { status: response.status });
      return response.json();
    }).then(reply, error => reply({ error: error.message, status: error.status })); return true;
  }
  if (m.wp === 'emoji-catalog') {
    fetch(chrome.runtime.getURL('emoji-data.json')).then(response => response.json()).then(reply, () => reply(null));
    return true;
  }
  if (m.wp === 'ping') { reply({ ok: true, ...extensionHello() }); return; }
  if (m.wp === 'service-navigate' && theaterSender(sender) && theaterTabs.has(sender.tab.id) && allowedUrl(m.url)) {
    chrome.tabs.sendMessage(sender.tab.id, { wp: 'navigate', url: m.url }).then(reply, () => reply({ ok: false, error: 'The service navigation is not connected. Retry when the page finishes loading.' }));
    return true;
  }
  if (m.wp === 'theater-hello' && theaterSender(sender) && partyPageUrl(m.party)) {
    prepareTheater(sender, m).then(reply, e => reply({ ok: false, error: String(e.message || e) }));
    return true;
  }
  if (m.wp === 'theater-open' && sender.tab && partyPageUrl(sender.url)) {
    const url = String(m.url || '');
    if (!partyPageUrl(url) || originOf(url) !== originOf(sender.url) || new URL(url).pathname !== new URL(sender.url).pathname) { reply({ ok: false, error: 'not this Watch Party page' }); return; }
    // Chromium "Watch here": turn this Watch Party tab into the window with the party and service side by side.
    theaterTabs.add(sender.tab.id);
    theaterParty.set(sender.tab.id, originOf(url));
    updateFrameRules()
      .then(() => chrome.tabs.update(sender.tab.id, { url: chrome.runtime.getURL('theater.html') + '#p=' + encodeURIComponent(url) }))
      .then(() => reply({ ok: true }), e => reply({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (m.wp === 'frame-allow' && theaterSender(sender) && theaterTabs.has(sender.tab.id)) {
    // the Watch Party window is about to show a custom site: let that site load inside it
    if (partyPageUrl(m.party) && originOf(m.party) === theaterParty.get(sender.tab.id)) theaterParty.set(sender.tab.id, originOf(m.party));
    const party = theaterParty.get(sender.tab.id);
    const site = customSite(m.url, party, m.blockPopups);
    if (site && party) customHosts.set(sender.tab.id, site); else customHosts.delete(sender.tab.id);
    updateFrameRules().then(() => reply({ ok: !!site }), e => reply({ ok: false, error: String(e.message || e) }));
    return true;
  }
  if (m.wp === 'open-panel') {
    // sent right after a click, which is when Chrome allows opening the panel
    openPanel(sender.tab ? sender.tab.windowId : null, sender.tab ? sender.tab.id : null).then(ok => reply({ ok }));
    return true;
  }
  if (!sender.tab) return;
  if (!partyControlsTab(sender.tab.id)) {
    if (m.wp === 'catalog-launch') reply(null);
    return;
  }
  const tabId = sender.tab.id, frameId = sender.frameId || 0;
  if (['catalog-launch', 'catalog-launch-unmatched', 'catalog-launch-progress'].includes(m.wp)) {
    const service = (() => { try { return wpServiceOf(new URL(sender.url).hostname); } catch { return null; } })();
    const party = [...parties].find(p => p.watch?.service === service && (p.watch.launchTitle || p.watch.playbackRef?.title) &&
      ((p.tabId === tabId && theaterTabs.has(tabId)) || p.pendingTab === tabId || p.link?.tabId === tabId));
    if (m.wp === 'catalog-launch-unmatched') {
      if (party && m.id === party.watch.launchId) post(party.port, { type: 'catalog-launch-result', id: m.id,
        error: String(m.error || '').slice(0, 300) || `Could not uniquely open "${party.watch.launchTitle}". Choose the title and Play or Resume inside the service to continue.` });
      reply({ ok: true });
    } else if (m.wp === 'catalog-launch-progress') {
      if (party?.watch.launchTitle && m.id === party.watch.launchId && ['search', 'signin', 'loading', 'manual', 'done'].includes(m.stage)) {
        post(party.port, { type: 'catalog-launch-result', id: m.id, stage: m.stage });
      }
      reply({ ok: true });
    } else {
      const owned = [...parties].some(p => p.tabId === tabId || p.pendingTab === tabId || p.link?.tabId === tabId);
      reply(party ? { id: party.watch.launchId, title: party.watch.launchTitle || party.watch.playbackRef.title, url: party.watch.url, service, meta: party.watch.playbackRef || {}, launch: !!party.watch.launchTitle } : owned ? { inactive: true } : null);
    }
    return;
  }
  for (const party of parties) {
    if (!party.watch) continue;
    // a custom site may hold a known player inside it (a YouTube embed, say): in the Watch Party
    // window showing that site, any video counts
    const svc = m.st && m.st.service || m.service;
    const customTab = party.watch.service === 'custom' && ((party.inTheater && party.tabId === tabId) || party.pendingTab === tabId);
    if (party.watch.service !== svc && !customTab) continue;
    if (m.wp === 'status') {
      const st = m.st;
      if (!party.link) {
        // link the tab we opened, or else the first tab of this service that is playing a video
        if (party.pendingTab == null || party.pendingTab === tabId) link(party, tabId, frameId, st, sender.tab.windowId);
        else continue;
      }
      if (party.link.tabId !== tabId) continue;
      // inside one tab, follow the frame with the biggest video (Crunchyroll plays in an inner frame),
      // or a new one once the old one has gone quiet (the page moved on to the next episode, say)
      if (party.link.frameId !== frameId) {
        const quiet = Date.now() - (party.link.at || 0) > 1500;
        if ((st.area || 0) > party.link.area * 1.2 || quiet) party.link.frameId = frameId; else continue;
      }
      party.link.area = st.area || 0;
      party.link.at = Date.now();
      if (st.root) party.link.rootFrame = frameId;
      post(party.port, { type: 'status', st: { ...st, url: wpSharedPageUrl(st.url), advanceFrom: wpSharedPageUrl(st.advanceFrom), selectedFrom: wpSharedPageUrl(st.selectedFrom) } });
    } else if (m.wp === 'page') {
      // the tab this party watches in (linked, or the one we opened / the window it lives in)
      const mine = party.link ? party.link.tabId === tabId : (party.pendingTab == null || party.pendingTab === tabId);
      if (mine) post(party.port, { type: 'page', url: wpSharedPageUrl(m.url), signin: !!m.signin });
    } else if (m.wp === 'navigation-error') {
      if (party.link?.tabId === tabId || party.pendingTab === tabId) post(party.port, { type: 'ext-problem', kind: 'navigation', error: String(m.error || '').slice(0, 300) });
    } else if (m.wp === 'quality-unavailable' && party.link?.tabId === tabId) {
      post(party.port, { type: 'ext-problem', kind: 'quality' });
    } else if (m.wp === 'user' && party.link && party.link.tabId === tabId) {
      post(party.port, { type: 'user', action: m.action, t: m.t, land: !!m.land, url: wpSharedPageUrl(m.url), vol: m.vol, muted: m.muted });
    }
  }
});

chrome.tabs.onRemoved.addListener(tabId => {
  theaterParty.delete(tabId);
  customHosts.delete(tabId);
  if (theaterTabs.delete(tabId)) updateFrameRules().catch(e => console.warn('frame rules', e));
  for (const party of parties) {
    if (party.link && party.link.tabId === tabId) unlink(party);
    if (party.pendingTab === tabId) party.pendingTab = null;
  }
});

// A tab ID is not permanent consent: typing another address into a theater must revoke its
// frame-header exceptions, popup cleanup and content-script injection for the new page.
function releaseTheaterTab(tabId) {
  const changed = theaterTabs.delete(tabId);
  theaterParty.delete(tabId);
  customHosts.delete(tabId);
  for (const party of parties) {
    if (party.link?.tabId === tabId) unlink(party);
    if (party.pendingTab === tabId) party.pendingTab = null;
    if (party.tabId === tabId) party.inTheater = false;
  }
  if (changed) updateFrameRules().catch(e => console.warn('frame rules', e));
}
if (chrome.webNavigation?.onBeforeNavigate) chrome.webNavigation.onBeforeNavigate.addListener(d => {
  if (d.frameId === 0 && theaterTabs.has(d.tabId) && !extensionPage(d.url, 'theater.html')) releaseTheaterTab(d.tabId);
});
if (chrome.webNavigation?.onCommitted) chrome.webNavigation.onCommitted.addListener(d => {
  if (d.frameId !== 0 || !theaterTabs.has(d.tabId)) return;
  if (!extensionPage(d.url, 'theater.html')) releaseTheaterTab(d.tabId);
});

// ---- content-script injection ------------------------------------------------------------------
// The sync scripts run ONLY in tabs and frames a party is actively using: the "watch here" window,
// a service tab the party opened, or the host's custom site. Pages you browse on your own are never
// touched, so the extension has no effect anywhere outside a live Watch Party.
function partyControlsTab(tabId) {
  if (theaterTabs.has(tabId)) return true;
  for (const party of parties) if (party.watch && ((party.link && party.link.tabId === tabId) || party.pendingTab === tabId)) return true;
  return false;
}
function injectFrame(tabId, frameId, url) {
  let u; try { u = new URL(url); } catch { return; }              // about:blank, data:, extension pages
  if (!/^https?:$/.test(u.protocol)) return;
  if (/^\/(join|host)\/[A-Za-z0-9]+\/?$/.test(u.pathname)) return; // never the Watch Party page itself
  const partyOrigin = theaterParty.get(tabId);
  if (partyOrigin && u.origin === partyOrigin) return;
  const target = { tabId, frameIds: [frameId] };
  if (wpServiceOf(u.hostname)) {
    chrome.scripting.executeScript({ target, files: ['services.js', 'playback-history.js', 'catalog-launch.js', 'emoji-picker.js', 'overlay-focus.js', 'service-navigation.js', 'service.js'] })
      .then(() => wpServiceOf(u.hostname) === 'netflix' ? chrome.scripting.executeScript({ target, world: 'MAIN', files: ['netflix-main.js'] }) : null)
      .catch(() => {});
    return;
  }
  if (!customHosts.has(tabId)) return;                            // a custom site, only where the host opened one
  chrome.scripting.executeScript({ target, func: () => { window.__wpCustom = true; } })
    .then(() => chrome.scripting.executeScript({ target, files: ['services.js', 'emoji-picker.js', 'overlay-focus.js', 'service-navigation.js', 'service.js', 'ad-domains.js', 'custom-clean.js'] }))
    .catch(() => {});
}
// every frame already loaded in a tab (a tab claimed after it loaded, or a woken-up background part);
// the content scripts guard against running twice, so re-injecting is safe
function injectTabFrames(tabId) {
  if (!chrome.webNavigation || !chrome.webNavigation.getAllFrames) return;
  chrome.webNavigation.getAllFrames({ tabId }).then(frames => { for (const f of frames || []) injectFrame(tabId, f.frameId, f.url); }).catch(() => {});
}
// fresh navigations inside a party-controlled tab
if (chrome.webNavigation && chrome.webNavigation.onDOMContentLoaded) {
  chrome.webNavigation.onDOMContentLoaded.addListener(d => { if (partyControlsTab(d.tabId)) injectFrame(d.tabId, d.frameId, d.url); });
}
if (chrome.webNavigation && chrome.webNavigation.onErrorOccurred) {
  chrome.webNavigation.onErrorOccurred.addListener(d => {
    // Only the service page directly inside this theater, never its ads or the party frame.
    if (!theaterTabs.has(d.tabId) || d.parentFrameId !== 0 || d.error === 'net::ERR_ABORTED') return;
    if (!allowedUrl(d.url) && !customHosts.has(d.tabId)) return;
    if (originOf(d.url) === theaterParty.get(d.tabId)) return;
    chrome.runtime.sendMessage({ wp: 'theater-frame-error', tabId: d.tabId, url: d.url, error: d.error }).catch(() => {});
  });
}

// Streaming sites normally refuse to be shown inside another page. Only in the "watch here" window
// (and only for the streaming sites listed in the manifest, plus the custom site the host opened
// there) the extension lets them load inside it. Every other tab and website is left exactly as it is.
const FRAME_RULE_ID = 1, CUSTOM_RULE_ID = 2, ADS_RULE_ID = 3;
let frameRulesQueue = Promise.resolve();
function updateFrameRules() {
  // Opening a theater, loading its service and worker recovery can arrive together. Each caller
  // must wait for its rules to be installed before navigating the embedded service.
  const update = frameRulesQueue.then(installFrameRules);
  frameRulesQueue = update.catch(() => {});
  return update;
}
async function installFrameRules() {
  const tabIds = [...theaterTabs];
  const strip = { type: 'modifyHeaders', responseHeaders: [{ header: 'x-frame-options', operation: 'remove' }, { header: 'content-security-policy', operation: 'remove' }] };
  const addRules = [];
  if (tabIds.length) addRules.push({ id: FRAME_RULE_ID, priority: 1, action: strip, condition: { tabIds, resourceTypes: ['sub_frame'], requestDomains: WP_SERVICE_DOMAINS } });
  // A window showing a custom site: that site and the pages inside it (players are often on other
  // sites, and sites move between addresses), but never the Watch Party page itself.
  const customTabs = [...customHosts.keys()].filter(t => theaterTabs.has(t));
  if (customTabs.length) {
    const partyHosts = new Set(['localhost', '127.0.0.1']);
    for (const t of customTabs) { try { partyHosts.add(new URL(theaterParty.get(t)).hostname); } catch { /* unknown */ } }
    addRules.push({ id: CUSTOM_RULE_ID, priority: 1, action: strip, condition: { tabIds: customTabs, resourceTypes: ['sub_frame'], excludedRequestDomains: [...partyHosts] } });
    // ad blocker: ad and pop-up networks don't load at all (custom sites only)
    addRules.push({ id: ADS_RULE_ID, priority: 2, action: { type: 'block' }, condition: { tabIds: customTabs, requestDomains: WP_AD_DOMAINS,
      resourceTypes: ['sub_frame', 'script', 'image', 'xmlhttprequest', 'media', 'ping', 'stylesheet', 'font', 'websocket', 'object', 'other'] } });
  }
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [FRAME_RULE_ID, CUSTOM_RULE_ID, ADS_RULE_ID], addRules });
}
// This background part is put to sleep by the browser after a little while and starts fresh when it's
// needed again. The rules that let the services load in the window outlive it, so pick up from them
// (wiping them here made Netflix & co "refuse to connect" on their next page change).
(async () => {
  try {
    for (const r of await chrome.declarativeNetRequest.getSessionRules()) {
      const tabs = (r.condition && r.condition.tabIds) || [];
      if (r.id === FRAME_RULE_ID) for (const t of tabs) theaterTabs.add(t);
      if (r.id === CUSTOM_RULE_ID) for (const t of tabs) if (!customHosts.has(t)) customHosts.set(t, { host: '', blockPopups: true });
    }
  } catch { /* none yet */ }
  try {
    for (const t of await chrome.tabs.query({ url: chrome.runtime.getURL('theater.html') + '*' })) {
      theaterTabs.add(t.id);
      try { const p = new URLSearchParams(new URL(t.url).hash.slice(1)).get('p'); if (p) theaterParty.set(t.id, originOf(p)); } catch { /* no address */ }
    }
  } catch { /* can't list them: the windows remind us themselves */ }
  for (const t of [...theaterTabs]) {
    try {
      const tab = await chrome.tabs.get(t);
      if (!extensionPage(tab.url || tab.pendingUrl, 'theater.html')) {
        theaterTabs.delete(t); customHosts.delete(t); theaterParty.delete(t);
      }
    } catch { theaterTabs.delete(t); customHosts.delete(t); theaterParty.delete(t); }
  }
  updateFrameRules().catch(e => console.warn('frame rules', e));
})();

// Pop-ups and pop-unders from a custom site in the Watch Party window: closed the moment they open.
// (Tabs the party itself opens, like a sign-in page, are left alone.)
const checkingPopups = new Set();
function closeAdTab(tabId, fromTab, fromFrame, targetUrl) {
  const custom = customHosts.get(fromTab);
  if (!custom || !custom.blockPopups || checkingPopups.has(tabId)) return;
  const party = [...parties].find(p => p.tabId === fromTab && p.inTheater);
  if (party && (fromFrame === party.frameId || (party.allowTabUntil || 0) > Date.now())) return;
  // Keep a site's own legitimate buttons working. Ordinary same-site links are rewritten into the
  // embedded page by custom-clean.js; if a script still opens one, do not mistake it for an ad.
  const sameSite = url => {
    try {
      const host = new URL(url).hostname;
      return host && custom.host && (host === custom.host || host.endsWith('.' + custom.host) || custom.host.endsWith('.' + host));
    } catch { return false; }
  };
  if (sameSite(targetUrl)) return;
  // Close it a moment later, not at once: closing a tab while the page's own window.open() call is
  // still waiting for it leaves that page (often the video player) stuck and unresponsive.
  checkingPopups.add(tabId);
  setTimeout(async () => {
    try {
      const tab = await chrome.tabs.get(tabId);
      const address = tab.pendingUrl || tab.url || targetUrl;
      if (!customHosts.get(fromTab)?.blockPopups || sameSite(address) || /^(?:chrome|brave|edge|chrome-extension):/.test(address || '')) return;
      await chrome.tabs.remove(tabId);
      if (tab.active) await chrome.tabs.update(fromTab, { active: true });
    } catch { /* the viewer already closed it */ }
    finally { checkingPopups.delete(tabId); }
  }, 400);
}
if (chrome.webNavigation && chrome.webNavigation.onCreatedNavigationTarget) chrome.webNavigation.onCreatedNavigationTarget.addListener(d => closeAdTab(d.tabId, d.sourceTabId, d.sourceFrameId, d.url));
// (and tabs opened any other way: whatever the Watch Party window showing a custom site opens)
// (a new tab you open yourself, Ctrl+T, is the browser's own page and is left alone)
chrome.tabs.onCreated.addListener(t => {
  if (t.openerTabId == null || /^(chrome|brave|edge|chrome-extension):/.test(t.pendingUrl || t.url || '')) return;
  closeAdTab(t.id, t.openerTabId, -1, t.pendingUrl || t.url || '');
});
