<div align="center">

# 🎬 Watch Party

**Watch movies from your PC together with friends across the world. One shared frame. Full source quality. No accounts. No cloud.**

<img src="assets/hero.svg" width="100%" alt="Everyone watching the same frame on different devices"/>

<p>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows-0078D6?style=flat-square"/>
  <img alt="Node" src="https://img.shields.io/badge/node-22.23.4%2B-339933?style=flat-square&logo=node.js&logoColor=white"/>
  <img alt="Chromium extension" src="https://img.shields.io/badge/Chromium-MV3-4285F4?style=flat-square&logo=googlechrome&logoColor=white"/>
  <a href="../benchmark/README.md"><img alt="Sync benchmark" src="../.github/badges/sync.svg"/></a>
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green?style=flat-square"/>
</p>

<p>
  <a href="#quick-start-windows-release"><strong>Quick start →</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#security-model">Security</a> ·
  <a href="#hosting-a-watch-party">Hosting</a>
</p>

</div>

Watch Party is a tiny self-hosted server for the host's Windows PC. Guests open an invite link in any browser; the movie streams straight from the host's disk to each guest; a shared clock keeps every player within about 50 ms. Chat, emoji reactions, webcams, scene bookmarks and streaming-service sync (Netflix, YouTube, Prime Video and friends) are built in.

### At a glance

| | | |
|:---:|:---:|:---:|
| 🎞️ **Full source quality** <br/><sub>no re-encoding, no capture</sub> | ⏱️ **~50 ms sync** <br/><sub>everyone on the same frame</sub> | 🔐 **No cloud, no accounts** <br/><sub>peer-to-peer over your WAN</sub> |
| 🎬 **Any movie file** <br/><sub>MKV, MP4, HDR, Dolby Vision</sub> | 📺 **Any streaming service** <br/><sub>Netflix, Prime, Hulu, Disney+, …</sub> | 🍥 **Anime, no extension** <br/><sub>native HLS on iPhone / iPad</sub> |
| 💬 **Chat + reactions** <br/><sub>timed to the exact movie frame</sub> | 📷 **Webcams + mic** <br/><sub>shared through the room connection</sub> | ⚡ **Instant start** <br/><sub>watch while the file is still preparing</sub> |

---

## Table of contents

- [Features](#features)
- [Quick start (Windows release)](#quick-start-windows-release)
- [Running from source](#running-from-source)
- [Building `WatchParty.exe`](#building-watchpartyexe)
- [How it works](#how-it-works)
- [Security model](#security-model)
- [Network setup](#network-setup)
- [Streaming services (Netflix, YouTube, …)](#streaming-services-netflix-youtube-)
- [Movies & TV (no extension)](#movies--tv-no-extension)
- [Hosting a watch party](#hosting-a-watch-party)
- [Configuration (`config.json`)](#configuration-configjson)
- [Project structure](#project-structure)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)
- [Credits and license](#credits-and-license)

---

## Features

<p align="center"><img src="assets/features-grid.svg" width="100%" alt="Feature grid"/></p>

### What makes it different

- **Nothing to install for guests, no accounts for anyone.** Guests open a link in their browser. The host double-clicks one file.
- **No outside services.** Guests connect straight to the host's PC over an encrypted link. The movie, chat, reactions and webcams all go between the host's PC and the guests.
- **Original quality.** Each viewer's browser plays the actual movie file, so 4K stays 4K and the sound always matches the picture. Nothing is screen-captured or re-encoded live.
- **Tight sync.** Everyone stays within about 50 ms, late joiners included. If one viewer falls behind, the room pauses until they catch up.
- **Reproducible sync benchmark.** The checked-in p50/p95 badge is generated from the real adaptive tuning policy under deterministic desktop, Wi-Fi, iPad, mobile, jitter, buffer, and stall profiles; [`benchmark/README.md`](../benchmark/README.md) documents the limits.
- **Sync Observatory.** The host sees every participant's RTT, drift, buffer health, bounded correction history, stall/recovery timeline, a room confidence score, and actionable quality recommendations.
- **Shared moments.** Reactions are scheduled for the same movie timestamp, chat carries a clickable scene time, and controllers can save named scene bookmarks that appear on the seek bar.
- **Adaptive theater visuals.** Host-owned movies can tint the player edges from tiny local frame samples; no frame or color telemetry leaves the browser. Reduced-motion, data-saver, low-memory, low-battery, and manual battery-saver modes automatically remove costly effects. QR invitations animate only when a guest actually reaches the room.
- **Installable PWA shell.** Install the room on a phone, tablet, or desktop for standalone chat, room controls, reactions, and the manual-sync clock. Only static UI code is cached; invite pages, keys, messages, metrics, and media stay network-only.
- **Host control.** The host approves each guest and decides per person who can play/pause/seek, chat, react, and use a camera and mic.
- **Instant start.** A movie that needs preparing becomes watchable a few seconds after **Prepare** starts. One `ffmpeg` pass writes a growing, authenticated HLS stream straight from the source; the room can press play after the first two finished segments while the rest is prepared in the background.
- **Capability-aware delivery.** Each viewer gets the best path their browser can play: byte-range MP4 for finished movies, Safari's native HLS on Mac/iPhone/iPad, and [hls.js](https://github.com/video-dev/hls.js) everywhere else. A source that fails or stalls on start falls back to the next one without reloading the page.
- **Movie library.** Watch Party scans your folders, checks each file with `ffprobe`, and offers one-click **Prepare** (repackage, fix audio, strip Dolby Vision, compress, extract subtitles, instant-start stream) with `ffmpeg`. Short tags such as **MKV** or **Dolby Vision** explain why a file needs work; click one for the details.
- **Streaming services.** Syncs Netflix, Prime Video, Hulu, Peacock, Crunchyroll, Paramount+, Max, Disney+, Apple TV+ and YouTube. Everyone plays from their own account and Watch Party keeps you together.
- **Movies & TV, no extension.** Search TMDB plus a free Public Domain/Creative Commons catalog, choose a movie or TV episode, and switch between available languages. Playback stays in Watch Party's own synchronized player; HLS uses its adaptive renditions and direct files use the highest available resolution.
- **Anime, no extension.** Search by title and play an episode right in the page on any device, iPad and iPhone included. Watch Party resolves a real HLS stream and proxies it through the host, so it is synced exactly like a movie, carries subtitles and intro/outro skips, and shows no ads. Playback uses Watch Party's own controls. If a source cannot be resolved, an error lets you retry without switching to the provider's player.
- **Anime watch history.** Admitted viewers share Continue watching cover cards with a gold progress bar. Hover or keyboard focus reveals Play, episode details, and an X to hide the card without deleting history. Hidden cards stay hidden until you select an episode again. Saved timestamps and watched indicators appear in the search result's episode dropdown. Resume resolves a fresh stream and starts at the saved position, even after restarting Watch Party. Episodes become watched at 90%. Progress uses the host player's actual position, saves to `watch-history.json` beside the app about every five seconds (and on pause, leaving the page, or shutdown), and is shared across sub/dub versions. History is stored on the host PC and shared with admitted room members. The host reports progress while connected; an eligible guest takes over when no host viewer is connected. Only the host can hide cards or manually change watched markers. Keep this file when moving or updating the app; it is separate from disposable media caches. Tracking starts with this version; earlier viewing cannot be recovered.
- **Webcams and mic.** Live WebM media travels through the authenticated room WebSocket, including public Tailscale links. Media is forwarded in memory and is not saved. Camera tiles can be moved and resized over the movie.
- **Works with awkward networks.** Automatic UPnP port opening, Tailscale (private sharing, real HTTPS certificates, or a public Funnel link), or a Cloudflare tunnel as a last resort.
- **Phones and tablets supported** for anime, local movies and YouTube. Streaming-service extension sync requires a Chromium browser on a computer; Safari/mobile users can follow the live clock manually.

---

## Quick start (Windows release)

> Use this if you just want to host a party. To work on the code, see [Running from source](#running-from-source).

1. **Download** the latest release zip from the [Releases](https://github.com/adityamehta98/watch-party/releases) page and extract it anywhere (for example `D:\watch-party`). It contains:
   ```
   WatchParty.exe           the whole app (Node + server + web page in one file)
   refresh.bat              starts Watch Party (installs an update first, if one is waiting in _update)
   bin\                     ffmpeg.exe, ffprobe.exe and their DLLs
   extension\               the Watch Party Sync browser extension
   README.md
   ```
2. **Set your home network to Private:** Start → Settings → Network & internet → Wi-Fi (or Ethernet) → your network → **Network profile type: Private**.
3. **Double-click `refresh.bat`** (or `WatchParty.exe`). You'll see two one-time prompts:
   - *"Windows protected your PC"*: click **More info**, then **Run anyway** (the app is unsigned).
   - *"Windows Defender Firewall has blocked some features"*: tick **Private networks** only, then **Allow**.
4. Your browser opens the **host page**. In **Library**, add the folders that hold your movies.
5. Watch privately, or choose **People → Start server** to invite guests. Then open **Room → Your connection** to check the guest link (see [Network setup](#network-setup)).
6. **Library → Show in room** on a movie, then **Invite → Copy invite message** and send it to your friends.

Watch Party starts as a private player and stays running until you close its browser window. A temporary socket disconnect or a background tab does not close the player. **People → Stop server** disconnects guests while preserving private playback. Once started, sharing stays on during inactivity, with or without guests. Closing all host windows shuts down the whole app after a short reload grace period, including guest sharing, chat and generated playback caches. Watch history, settings, tools and certificates remain. Double-clicking `WatchParty.exe` while it's running reopens the page. Log output goes to `cache\watchparty.log` during the session.

Continue watching includes Netflix, supported streaming services, local movies and YouTube alongside anime. It records observed host playback in `watch-history.json`, including the canonical title link and timestamp. The host extension also imports previously saved Watch Party streaming progress when available; viewing that was never recorded cannot be recovered. Resume opens the saved title and synchronizes to its saved position. Camera and microphone buttons remain available in the top bar on the home screen.

Netflix joins keep the room destination through login and profile PIN entry. A `/watch` address alone does not count as arriving at the movie: the player must report loaded video. After unlock, recovery navigates inside the existing Netflix document to preserve the unlocked profile. If Netflix's page router does not respond, the app reports the failure without repeatedly reloading the PIN gate. Fullscreen chat retains keyboard focus until closed or clicked outside. Every player, service overlay and side panel offers the same room reactions.

A loaded Netflix title is shared even when the host pauses to wait for guests. Login detection matches actual PIN controls and ignores loading spinners and invisible cached forms. A brief loss of the host's playback report retries title publication instead of leaving the room in browse mode.

---

## Running from source

### Requirements

| Tool | Version | Notes |
|---|---|---|
| [Node.js](https://nodejs.org/) | 18.17 or newer (22 LTS recommended) | Runs the server |
| [ffmpeg + ffprobe](https://ffmpeg.org/download.html) | Recent build | Needed to read and prepare movies |
| Chrome / Edge / Brave | Recent | Host page and the optional extension |
| Safari | 15+ | Web app for anime/local movies/YouTube; manual clock for external streaming services |
| Tailscale | Optional | Only for apartments, CGNAT or trusted HTTPS |

### Steps

```bash
git clone https://github.com/adityamehta98/watch-party.git
cd watch-party
npm install
npm start
```

`npm start` runs `node server/index.js`. On first start it:

1. creates `config.json` with defaults and a random `adminKey`,
2. creates a self-signed HTTPS certificate in `cache/`,
3. opens `http://127.0.0.1:8765/host/<adminKey>` in your browser as a private player.

Tailscale, router mappings, tunnels and the webcam relay start only after **People → Start server**. Use **Stop server** to turn off sharing while leaving the private player open.

### Where ffmpeg is found

The server looks for `ffmpeg` / `ffprobe` (and optional `cloudflared`) in this order:

1. `bin/` next to the app (`bin\ffmpeg.exe` on Windows),
2. on Windows: the WinGet links folder, `C:\Program Files\ffmpeg\bin`, `C:\ffmpeg\bin`,
3. anything on your `PATH` (`where` / `which`),
4. on Windows: WinGet package folders.

The quickest Windows install is `winget install Gyan.FFmpeg`. On macOS use `brew install ffmpeg`, on Debian/Ubuntu `sudo apt install ffmpeg`.

> **Platform note:** the packaged app and the setup instructions target Windows. The server is plain Node and should start on macOS and Linux too, but Windows-only bits (message boxes, the `.bat` launcher, firewall prompts) won't apply there.

---

## Building `WatchParty.exe`

The Windows build packs Node, the bundled server and every file in `public/` into one executable with [Node Single Executable Applications (SEA)](https://nodejs.org/api/single-executable-applications.html).

### Extra build tools

`esbuild` and `postject` are dev dependencies, so `npm install` already fetched them. You also need:

- a **Windows `node.exe` of the exact same version** as the Node running the build,
- a folder with **Windows ffmpeg binaries** (`ffmpeg.exe`, `ffprobe.exe`, DLLs; for example a "shared" build from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) or [BtbN](https://github.com/BtbN/FFmpeg-Builds/releases)),
- optionally `osslsigncode` (strips Node's original signature, which becomes invalid after injection).

### Build

On Windows, double-click `build.bat`. It installs the npm packages, caches a matching Windows `node.exe` and an ffmpeg "shared" build under `build\cache\` (reused on later builds), and then runs:

```bash
node build/build-windows.js /path/to/windows/node.exe /path/to/ffmpeg/bin
```

(you can also run that line directly if you already have both.) The output goes to `build/output/WatchParty/`. What the script does:

1. **Bundles** `server/index.js` and its dependencies into one CommonJS file with esbuild.
2. **Checks** that the Chromium manifest matches `LATEST_EXT_VERSION` in `public/js/media.js`, and fails if it differs.
3. **Packages the Chromium extension** to `public/ext/watch-party-sync.zip`, then copies its folder to `build/output/WatchParty/extension/`.
4. **Embeds** every file under `public/` as a SEA asset, plus the hls.js player from `node_modules` (served as `/vendor/hls.min.js`).
5. **Injects** the blob into a copy of `node.exe` with `postject`.
6. **Switches the PE subsystem** from console to GUI so the app runs without a console window.
7. **Copies** ffmpeg, ffprobe, their DLLs, the ffmpeg license and this README into `build/output/WatchParty/`.

Put `refresh.bat` next to the exe, zip the `build/output/WatchParty` folder and attach it to a GitHub release.

Build the extension downloads alone with `npm run build:extensions`. When changing the extension, bump `version` in `extension/manifest.json` and `LATEST_EXT_VERSION` in `public/js/media.js` together.

For a Chrome Web Store upload, use `npm run build:extension-store`; it creates a separate ZIP with the manifest at the archive root. Account setup, listing drafts and remaining publication steps are in [CHROME_STORE_PUBLICATION.md](CHROME_STORE_PUBLICATION.md).

---

## How it works

```mermaid
flowchart LR
  subgraph host["Host PC: WatchParty.exe (Node), one port 8765"]
    guard["guard.js<br/>room-key gate, lockout"]
    server["index.js<br/>HTTPS + WebSocket"]
    room["room.js<br/>shared timeline, permissions,<br/>auto-wait, Sync Observatory"]
    lib["library.js<br/>scan, ffprobe, prepare jobs"]
    ffmpeg[("ffmpeg / ffprobe")]
    cache[("cache/<br/>growing HLS, finished MP4,<br/>subtitles")]
    media["/media/<br/>byte ranges + signed HLS"]
    cameras["camera-relay.js<br/>authenticated media forwarding"]
    reach["upnp.js / tailscale.js / tunnel.js"]
  end
  viewer["Each viewer's browser<br/>app.js + ui/*.js, player.js, file-playback.js"]
  ext["Watch Party Sync extension<br/>(Netflix, Prime Video, ...)"]

  viewer -->|"wss: play/pause/seek, chat, status"| guard --> server <--> room
  room <--> lib --> ffmpeg --> cache
  viewer -->|"https: MP4 ranges or HLS segments"| media --> cache
  viewer <-->|"wss: webcams and mic"| cameras <--> room
  ext <-->|"drives the service's own player"| viewer
  reach -.->|"makes port 8765 reachable"| server
```

The host's PC is the only server. Every viewer downloads the movie directly from it and plays it locally; the room only shares a timeline ("position P was playing at server time T"), and each player keeps itself on that timeline.

### 1. One port, one secret

Everything (web page, WebSocket, movie bytes, camera relay) runs on **one TCP port, 8765** for HTTPS/WebSocket. Every guest URL contains a random 24-character room key (`/join/<key>`), kept in `config.json` so the invite link stays the same between starts. Requests without a valid key get a plain `404`, so the server doesn't reveal itself. The host page (`/host/<adminKey>`) only answers requests from `localhost`.

### 2. Streaming the movie

The server doesn't push video. Each guest's `<video>` element fetches the file from `/media/…` with **HTTP byte-range requests** (`server/media.js`), the same way a browser plays any large video from a website. This means:

- quality is exactly the source file (4K HDR stays 4K),
- seeking is instant, because the browser just asks for a different byte range,
- the host's **upload bandwidth** is the limit: roughly *bitrate × number of guests*.

Movies prepared with **Instant start** also have a fragmented-MP4 **HLS** copy: 4-second-or-longer segments cut on keyframes. HLS is what lets a movie play while it is still being prepared, and it recovers better on Apple devices. The server rewrites every playlist entry to carry the room key, accepts only `index.m3u8`, `init.mp4` and `seg-NNNNN.m4s` names, and serves playlists with `no-cache` so a growing playlist is re-read.

Each viewer picks a source with `public/js/capabilities.js`, and `public/js/file-playback.js` attaches it to the one `<video>` the sync engine controls:

<p align="center"><img src="assets/delivery.svg" width="100%" alt="Per-viewer delivery path selection"/></p>

- **Why hls.js on Chrome?** Recent Chrome versions report native HLS support, but Chrome's built-in player gives up on a playlist that is still growing (`DEMUXER_ERROR_COULD_NOT_PARSE`). Only Safari's native player is trusted; everything else uses hls.js (vendored, served from `/vendor/hls.min.js`) with a VOD-style configuration and a large forward buffer for 4K files.
- **Formats can change mid-movie.** When the finished MP4 appears, the server re-broadcasts the movie. Viewers who are already playing keep their working HLS source (`reconcileDeliverySources`); anyone who joins later gets the ranged MP4.

### 3. Preparing files for browsers

Browsers can't play every container or codec. `server/library.js` runs `ffprobe` on each file and decides whether it can play as-is. If not, **Prepare** runs an `ffmpeg` job that, depending on the file:

- **remuxes** (MKV → MP4, no re-encode, no quality loss),
- **converts audio** (for example DTS/TrueHD/AC-3 → AAC),
- **strips Dolby Vision** metadata (fixes the "sound but black screen" problem),
- **extracts text subtitles** to WebVTT (or picks up a matching `.srt` next to the movie),
- optionally **compresses for streaming** (about 20 to 25 Mbps), using a hardware encoder when one works (and falls back to the CPU encoder if the graphics card can't handle the file).
- with **Instant start** (on by default), builds the HLS stream first so the movie is watchable within seconds.

**Original quality** preserves supported HEVC video without re-encoding. HEVC still requires a decoder in each viewer's browser. If a device cannot play it, **Options → H.264 compatibility copy** explicitly creates a slower H.264 conversion at the original resolution. The app does not force every HEVC file through conversion.

**Instant start, step by step.** The old pipeline wrote a complete MP4 and then read that multi-gigabyte file a second time to cut HLS, so nobody could watch until both passes finished. Now the expensive pass writes the stream directly from the source, and the browser MP4 is a cheap stream copy at the end:

```mermaid
sequenceDiagram
  autonumber
  participant Host as Host page
  participant Lib as library.js
  participant FF as ffmpeg
  participant Room as room.js
  participant V as Viewers
  Host->>Lib: Prepare (instant start)
  Lib->>FF: pass 1: source to fMP4 HLS in id.hls.part/<br/>(EVENT playlist, temp_file)
  loop every 100 ms
    Lib->>Lib: init.mp4 + sufficient finished video for a stable start?
  end
  Lib-->>Host: "Ready to watch, still preparing in background"
  Host->>Room: Show in room
  Room-->>V: movie with growing HLS, play starts
  FF-->>Lib: pass 1 done (playlist gets ENDLIST)
  Lib->>FF: pass 2: init.mp4 + segments to MP4 (stream copy)<br/>+ text subtitles to WebVTT
  Lib->>Lib: rename id.hls.part to id.hls, write id.json
  Lib-->>Room: library update
  Room-->>V: movie now also has the direct MP4
```

Details that make this safe:

- **No half-written segments.** The playlist is an HLS `EVENT` playlist written with `temp_file`, so a segment only appears in it once ffmpeg has finished writing it. While the job runs, only the job's own `*.hls.part` folder is served; a failed or cancelled job is never treated as a prepared copy.
- **A real playback lead.** A growing stream needs at least 24 seconds of completed video before it is offered as ready. If conversion is slower than real time, the required lead grows so playback does not immediately catch the encoder. A completed short movie is available immediately. Seeking past the prepared portion still requires waiting for those segments.
- **Apple-friendly HEVC.** Stream-copied HEVC is tagged `hvc1` and gets its parameter sets rebuilt (`hevc_mp4toannexb,extract_extradata`), without which iOS can wait forever on the first frame. Dolby Vision RPUs are stripped with `dovi_rpu` when the bundled ffmpeg has it; otherwise the video is re-encoded.
- **Audio stays on the video clock.** Audio the browser can't play is re-encoded to AAC (Windows' `aac_mf` encoder when it works, ffmpeg's `aac` otherwise) through `aresample=async=1`, which fills or trims tiny gaps so long movies don't drift.
- **The MP4 copy reads the fragments as one file.** Pass 2 opens `init.mp4` and the segments in order through ffmpeg's `concatf:` protocol. Reading them through ffmpeg's HLS demuxer instead started the finished MP4's audio about 10 seconds late.

Prepared copies go in `cache/` and are deleted when the app stops. Generated captions, probe metadata and session status are also cleared; watch history is stored separately.

### 4. Keeping everyone in sync

- **Clock sync** (`public/js/net.js`): every client keeps measuring the offset between its clock and the server's over the WebSocket, NTP-style.
- **Shared timeline** (`server/room.js`): the room stores *"position P was playing at server time T, at rate 1.0"* (or *paused at P*). Play, pause and seek update that state and broadcast it, with a short start delay so every player starts on the same tick.
- **Adaptive drift correction** (`public/js/player.js`, `public/js/sync.js`): each player compares its `currentTime` with the shared timeline. An RTT-aware deadband and smoothed drift prevent oscillation; low-buffer players avoid aggressive speed-ups and repeated seeks. Large drift still triggers a decisive seek. Late joiners compute the current room position and jump there.
- **Buffering:** if a viewer stalls for more than 1.5 s, the room pauses everyone at the same position and resumes together 0.7 s after all players report ready (or after 30 s). Someone who stalls 3 times in 4 minutes stops pausing the room for 15 minutes and catches up on their own; the host is told why.

<p align="center"><img src="assets/sync-timeline.svg" width="100%" alt="How viewers stay within ~50 ms of the shared timeline"/></p>

<details>
<summary><b>Sequence diagram: play → sync → stall → resume</b></summary>

```mermaid
sequenceDiagram
  participant C as Whoever presses play
  participant S as room.js (server clock)
  participant P as Every player
  C->>S: play at position P
  S->>S: state = playing from P at server time T (T slightly ahead)
  S-->>P: state
  Note over P: each player knows its offset to the<br/>server clock from NTP-style pings (net.js)
  P->>P: before T: park on the frame at P. At T: play
  loop every 200 ms (player.js + sync.js)
    P->>P: drift = currentTime - (P + time since T)
    alt drift larger than about 0.9 s
      P->>P: seek to the target plus the learned seek time
    else small drift
      P->>P: speed up or slow down by up to 6 to 10 %<br/>(Safari: tiny precise jumps instead)
    end
  end
  P-->>S: status: buffering, drift, buffer ahead, RTT
  opt a player stalls for more than 1.5 s
    S-->>P: pause everyone at the same position
    S-->>P: resume together once all are ready
  end
```

</details>

- **Sync Observatory:** the Room's **Sync** tab renders live RTT rings, drift, buffer health, recent correction decisions, synchronization confidence, stall/recovery markers, and suggestions such as preparing a 720p copy for a struggling guest. These numbers change every second, so they travel in their own host-only `observatory` message; the people list is only re-sent (to the host and guests separately) when it actually changes. Telemetry is bounded in memory, resets with the movie, and is never written to disk.

<p align="center"><img src="assets/observatory.svg" width="100%" alt="Sync Observatory: live drift, buffer, rate, and quality advice per viewer"/></p>
- **Shared moments:** the server timestamps reactions slightly ahead so every synced screen animates them on the same movie frame. Chat messages carry their movie position, and scene bookmarks are bounded to the current title. These moment records stay in room memory and are never written to configuration or disk.
- **Adaptive visuals:** ambient theater colors come from a 12×7 local sample of host-owned video at most a few times per second; samples are neither transmitted nor stored. Effects stop in background tabs and are disabled for reduced-motion, data-saver, low-memory, low-battery, or manual battery-saver modes. Sidebar and QR handoff motion uses only compositor-friendly transforms and opacity.

### 5. Webcams and mic

`public/js/camera-relay.js` records VP8/Opus WebM and sends bounded binary chunks through the authenticated room WebSocket. `server/camera-relay.js` forwards those ordered bytes only to admitted participants. Receivers decode with Media Source Extensions; video and microphone output are separate, so an audio permission prompt cannot block camera video. There is one transport, with no direct peer connection, STUN/TURN setup, or alternate transport. Current Chrome or Edge is required for this recording/playback pipeline.

Late admission starts a new WebM stream so the new decoder receives its initialization segment. [MediaRecorder chunks form one ordered recording](https://www.w3.org/TR/mediastream-recording/); arbitrary chunks cannot be discarded. Queue limits therefore stop a broken stream explicitly instead of corrupting it. Received media is held only in bounded memory. The extension uses a local, same-browser presentation bridge to display the decoded camera tracks above Netflix; it does not connect to the partner's browser.

Run `npm run test:cameras` for the isolated multi-process Chrome test. It forbids direct WebRTC between viewers and exercises both camera directions, microphone audio, late admission, camera toggles, reconnects and extension presentation. It does not launch or rebuild the installed app.

### 6. Reaching the host from the internet

In order of preference:

| Method | File | When |
|---|---|---|
| **UPnP** | `server/upnp.js` | Router supports it. Start server opens the port; Stop server or closing the app closes it. |
| **Manual port forward** | – | Port 8765 TCP to the host PC |
| **Tailscale** | `server/tailscale.js` | Apartments or CGNAT. Private sharing, a trusted `*.ts.net` HTTPS cert, or a public **Funnel** link |
| **Cloudflare quick tunnel** | `server/tunnel.js` | If `cloudflared` is in `bin/`. Cameras use the same WebSocket connection. |

Without Tailscale certificates, `server/cert.js` creates a **self-signed certificate** using only Node's built-in crypto. Browsers allow camera and mic only on HTTPS pages, so guests click past a one-time "not private" warning.

### 7. Streaming services

For Netflix and similar services the video can't be shared, because DRM blacks out captured or relayed video. Instead, everyone plays the title **on their own account**, and the **Watch Party Sync** extension (Manifest V3) drives each person's player:

- `extension/service.js` runs on the streaming site, finds the main `<video>`, reports its position, and applies play/pause/seek commands. Your own clicks in the player are shared with the room.
- `extension/netflix-main.js` runs in Netflix's page context and uses Netflix's own player API, because setting `currentTime` directly triggers an error there.
- `extension/party.js` relays messages between the Watch Party page and the extension. `background.js` connects the two tabs and decides where the sync scripts run. Only `party.js` (on Watch Party pages) still comes from the manifest; the service scripts are added on demand, and only to tabs a party controls:

```mermaid
flowchart TD
  load["A page or frame finishes loading"] --> party{"Is the tab controlled by a party?<br/>(the watch-here window, or a<br/>service tab the party opened)"}
  party -->|"no"| skip["Nothing runs. Pages you browse<br/>on your own are never touched"]
  party -->|"yes"| own{"Is it the Watch Party page itself?"}
  own -->|"yes"| skip
  own -->|"no"| known{"A known streaming service?"}
  known -->|"yes"| svc["Inject services.js + service.js<br/>(+ netflix-main.js on Netflix)"]
  known -->|"no"| custom{"Did the host open a custom site in this tab?"}
  custom -->|"yes"| cs["Inject sync + ad-cleanup scripts"]
  custom -->|"no"| skip
```
- `sidebar.*` and `theater.*` show the party (chat, cameras, controls) in Chrome's side panel or in a combined "watch here" window.
- On the web page, `public/js/media.js` wraps the remote player (and the YouTube IFrame player) in an adapter that behaves like a `<video>` element, so the same sync engine drives all of them.

**YouTube** normally needs no extension: `server/youtube.js` searches youtube.com without an API key, and embeddable videos play in the YouTube player for everyone, phones included. If a video blocks embedding, choose **Play in Watch Party**. Watch Party Sync 1.17.22 or later loads the YouTube watch page inside the Watch Party window on Chromium desktop browsers, alongside the party controls.

---

## Security model

Watch Party opens **one port (8765)**, and only while the app is running.

- **Invisible without the link.** Requests without the secret key get a plain `404` for everything. The key is 24 random characters (about 140 bits).
- **New link every run.** The invite key changes each time the app starts. **New link** in the Room tab rotates it instantly and disconnects everyone.
- **Brute-force lockout** (`server/guard.js`). An IP with 10 wrong attempts in 10 minutes is blocked for an hour. There are also per-IP connection limits and idle-connection timeouts. Only real guesses count as attempts; requests that phones and browsers make on their own never lock a guest out:

```mermaid
flowchart TD
  req["Request from outside this PC"] --> key{"Carries the room key?<br/>(invite URL or invite cookie)"}
  key -->|"yes"| serve["Served. A missing movie file is a<br/>plain 404, never a strike"]
  key -->|"no"| icon{"A public icon?<br/>(favicon, touch icon)"}
  icon -->|"yes"| iconok["Served"]
  icon -->|"no"| guest{"Same address as a guest<br/>already in the room?"}
  guest -->|"yes"| quiet["Plain 404, no strike"]
  guest -->|"no"| strike["Plain 404 + 1 strike<br/>(10 in 10 min = blocked for 1 h)"]
```
- **Host approval.** You can require approval for each guest. **People** shows each guest's IP so you can spot strangers. **Lock room** stops new joins.
- **Host-only admin.** The host page, library and settings answer only on `localhost`, even with the admin key.
- **Encrypted.** Guests always use HTTPS. Plain HTTP from the internet is only redirected to HTTPS.
- **Read-only for guests.** Guests can stream only the movie currently shown. They can't browse files and can't upload anything.
- **Camera and microphone privacy.** The host relays this media between admitted party members through the room's secure WebSocket. Guests use the host's connection to receive it.
- **Clean shutdown.** When the app stops it removes the UPnP mapping and turns off any public link.

Guests need a valid invite key, which Watch Party keeps across restarts. Changing the invite replaces that key. The self-signed certificate means guests see a browser warning when connecting. Use Tailscale HTTPS to avoid the warning.

> **Don't commit `config.json` or `cache/`.** They contain your admin key, TLS private keys and local paths. Both are listed in `.gitignore`.

---

## Network setup

### Green dot in the Room tab
The router opened the port automatically. You're done.

### Red dot: one-time router change
Open your router's admin page (often `192.168.0.1` or `192.168.1.1`, or your ISP's app), then do one of these:

- **Option A (easiest):** turn on **UPnP**, then click **Try router again** in the Room tab.
- **Option B:** forward **TCP port 8765** to this PC's local IP (shown in the Room tab). Then enter your public IP under **Public address** (or click **Look up**).
- **Don't use DMZ.** It exposes your whole PC.

### Apartments and student housing (no router access)
Use **[Tailscale](https://tailscale.com/)** (free):

1. Install Tailscale on the host PC and sign in.
2. In the Tailscale admin console go to **Machines** → **…** next to your PC → **Share**, and send the share link to each friend.
3. Each friend installs Tailscale and accepts the share (once). Watch Party switches the invite link to your `100.x.x.x` address automatically.

- **No certificate warning:** in the Tailscale admin console go to **DNS → HTTPS Certificates → Enable HTTPS**, then restart Watch Party. The invite becomes `https://your-pc.your-tailnet.ts.net:8765/…` with a trusted certificate.
- **Link for anyone, no Tailscale for guests:** turn on **Room → Public link for anyone** (Tailscale Funnel). Webcams don't work over it (TCP only) and speed is limited, so use a "Compress for streaming" copy.
- Watch Party connects Tailscale on this PC when it starts (opening the Tailscale app if needed) and disconnects it when it stops, so the public link is ready from the start.

### Provider shares IP addresses (CGNAT: T-Mobile Home Internet, Starlink, …)
Direct connections can't work. Use Tailscale as above, or put `cloudflared.exe` in `bin/` and set `"tunnel": "cloudflare"` in `config.json`. Cameras use the same WebSocket connection.

---

## Streaming services (Netflix, YouTube, …)

In **Library → Watch together on a streaming service**, click a service.

- **YouTube** plays inside the Watch Party page for everyone, phones included. Most videos need no sign-in or extension. For videos that block the embedded player, **Play in Watch Party** uses the Watch Party Sync extension on desktop to keep playback inside the app window.
- **Netflix, Prime Video, Hulu, Peacock, Crunchyroll, Paramount+, Max, Disney+, Apple TV+** need the free **Watch Party Sync** extension, installed once by everyone watching:
  1. Host: click **Install extension files**. Guests: click **Download Windows installer** and run it. Approve the installer; it uses the fixed per-user folder `%LOCALAPPDATA%\WatchParty\SyncExtension`. No folder is chosen in the installer. A manual ZIP download remains available.
  2. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`) and turn on **Developer mode**.
  3. Turn off any old Watch Party Sync copy loaded from a different folder, then click **Load unpacked**. Paste `%LOCALAPPDATA%\WatchParty\SyncExtension` into the folder picker's address bar, press Enter and click **Select Folder**. Keep only this copy enabled.
  4. Reload the Watch Party page and click a service tile.

Exact first-install steps, Netflix site-access instructions, and the later update flow are in [EXTENSION_INSTALLATION.md](EXTENSION_INSTALLATION.md). After setup, the downloaded installer can be removed: the helper and extension remain in AppData. Existing browser history is not removed by the file updater. A copy loaded from a different path can have a different browser extension ID, so keep the old entry disabled if its local data is still needed.

The current extension is distributed as a development build. A normal **Add extension** confirmation and automatic browser updates require a published browser-store listing. On Windows, even an extension bundled with a native app must come from the Chrome Web Store for Chrome’s supported external-install flow; showing our own permission dialog does not replace that requirement. See [Chrome’s distribution rules](https://developer.chrome.com/docs/extensions/how-to/distribute) and [bundled-software installation](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions). No store listing is configured in this build.

Safari extension/native companion packaging has been retired. Safari and iPhone/iPad web playback remain supported.

How it behaves:

- Everyone signs in with **their own** account. When the host (or anyone with playback control) presses play, everyone's tab jumps to the same title and position. Episode changes follow too.
- The service's own play/pause/seek controls are shared with the room.
- Picking a streaming service on a Movies & TV result selects a unique exact title match and opens its native Play or Resume control. Catalog IDs and release years distinguish titles; ambiguous results and unverified remakes require manual selection. Login/profile gates wait for you, and a lost login redirect returns to the requested search. No fuzzy first-result selection is used.
- **Streaming progress (extension 1.15.0).** The extension saves provider show and playback IDs, season/episode numbers when exposed by the service, position, duration and last-watched time in device-local extension storage every five seconds and on pause, page exit or backgrounding. Searches for a previously watched catalog title reopen its exact saved playback URL and restore its timestamp before party sync takes over. Progress survives app/browser restarts and party disconnections, stays local to that browser installation, and is separate from anime history. An existing native Resume can import the service's progress on first use; a new Play starts at zero. Episode numbers remain unknown when the service does not expose them, while the provider playback ID still identifies the episode. No earlier unsaved viewing can be reconstructed.
- Playback is confirmed from the player, rather than assumed after clicking. If autoplay or Netflix's player API prevents playback/seeking, the party shows a message to use the service's controls; it never repeatedly presses Play or overwrites a saved timestamp with an unsuccessful restore. Reload the updated extension and restart the app to use this flow. Service markup and regional availability can require manual selection.
- **Skip Intro / Skip Recap / Skip Credits / Next Episode** are pressed automatically in the host's window, and everyone follows. You can turn this off under the service tiles.
- **Ads:** when one person gets an ad, the room waits for them.
- **Safari, iPhone/iPad and Android:** open the streaming service separately and follow the live clock. Chat and reactions remain in the party page.
- **Home-screen app:** tap **Install** (Chromium) or **Share → Add to Home Screen** (Safari). The installed shell keeps chat, reactions, controls, and manual sync together in a standalone window; external service playback opens separately.
- **Brave + Netflix "Something went wrong":** turn Shields off for netflix.com.
- **Extension updates (1.17.10 onward):** click **Update extension**, approve opening the installed helper if asked, then **Reload page** when ready. The helper updates the same AppData folder and removes obsolete files. It asks approval for new update sources or new permissions. Host app releases refresh an already approved managed folder on startup. Store installations use the browser's updater instead. Older unmanaged copies need the one-time installer/browser steps. Compatible 1.17.8/1.17.9 players are not blocked merely because a newer updater is available.
- The extension's sync script only runs in tabs a Watch Party is using: the "watch here" window, a service tab the party opened, and a custom site the host opened. Nothing runs on pages you open yourself. It synchronizes playback metadata and does not intentionally read login cookies or passwords. Its broad permissions still grant access to controlled page content; use trusted sites and see PRIVACY.md.

### Custom site (any website with a video)

In **Library → Watch together on a streaming service → Custom site**, the host pastes the link of any page with a video and clicks **Open for everyone**.

- Chromium opens the page inside the Watch Party theater window. Safari/mobile users can open the site separately and follow the clock.
- **Only the host controls it.** When the host presses play, pause or skips in the site's own player, everyone follows. A guest's clicks are undone and their player follows the host. Guests with playback control lose it while a custom site is on.
- When the host moves to another page on the site (the next episode, say) and plays it, everyone's window follows.
- Players that sit in a frame inside the page (common on video sites) work too.
- **Ad pop-ups and pop-unders are blocked (on by default):** cross-site tabs opened by the custom site or its player frames are closed at once and focus returns to the Watch Party. Same-site buttons and navigation still work. This does not add an iframe sandbox, so players cannot reject playback with a “Sandbox detected” error.
- **Built-in ad blocker (always on for custom sites, nowhere else):** ad and pop-up networks are blocked (`extension/ad-domains.js`), pop-up and pop-under tabs are closed the moment they open, invisible click-catching layers over the video and the page are removed, and links that would take over the whole window stay inside the site's box. The video and the site's own buttons keep working.
- Everyone watching needs the extension. If a video doesn't start by itself, click play once inside it. A site may still refuse the combined theater layout; use its own tab when needed.

---

## Movies & TV (no extension)

The **Movies & TV** picker plays in Watch Party's own player, so neither the host nor guests need a browser extension. It searches two sources, and can also hand a mainstream title off to a licensed streaming service:

- **Free media:** video whose Internet Archive metadata declares Public Domain, CC0, CC BY, or CC BY-SA licensing. Watch Party filters restricted items, unsupported files and unsupported or missing license metadata. The result card links to the source and declared license; metadata alone does not establish an uploader's rights.
- **Mainstream metadata:** TMDB supplies search results, posters and episode metadata; it does **not** supply video. For these titles, the host must configure media URLs they own, license, or are otherwise authorized to redistribute.
- **Watch on a licensed service:** for a mainstream title with no authorized source, the result card lists the subscription services that carry it (from TMDB watch providers, US region) as **Watch on …** buttons. Choosing one opens that service — deep-linked to the title's search — through Watch Party's streaming-service sync: everyone signs in with their own account and the room stays in sync. Like the Streaming services tab, this path uses the Watch Party Sync extension.

There is no legal source that makes every commercial movie or series free. A mainstream title won't play in Watch Party's own player unless the host supplies an authorized source — but the **Watch on a licensed service** buttons let the room watch it together on a subscription service you already pay for.

1. Free licensed search works immediately and needs no account or extension. Optionally create a TMDB API Read Access Token, then paste it under **Room → Movies & TV catalog** to add mainstream metadata. The token stays on the host PC.
2. Add authorized HLS or direct-file sources to `movieTvSources` in `config.json`.
3. Restart Watch Party, open **Movies & TV**, search, choose a title or episode, and select a language.

Example:

```json
{
  "tmdbToken": "your TMDB API Read Access Token",
  "movieTvSources": [
    {
      "type": "movie",
      "tmdbId": 603,
      "language": "en",
      "languageLabel": "English",
      "quality": 2160,
      "format": "hls",
      "url": "https://media.example.com/movies/example/master.m3u8",
      "subtitles": [
        {
          "language": "en",
          "label": "English",
          "url": "https://media.example.com/movies/example/en.vtt"
        }
      ]
    },
    {
      "type": "tv",
      "tmdbId": 1396,
      "season": 1,
      "episode": 1,
      "language": "fr",
      "languageLabel": "French",
      "quality": 1080,
      "format": "mp4",
      "url": "https://media.example.com/shows/example/s01e01-fr.mp4"
    }
  ]
}
```

Each source may also include `duration`, `referer`, and a `headers` object when your authorized media host requires them. Source URLs and credentials never appear in room state: the server validates the destination, assigns an opaque media URL, proxies playlists, segments, direct-file ranges and subtitles, and only makes the currently selected title available to guests.

For a selected language, Watch Party chooses the source with the largest `quality` value. If equally rated HLS and direct sources exist, HLS is preferred so its rendition ladder can adapt to each viewer's connection. Put the highest-quality authorized master playlist in `url` when you want the player to select among 4K/1080p/etc. automatically.

---

## Hosting a watch party

1. Double-click **refresh.bat** (or **WatchParty.exe**).
2. **Library → Show in room** on a movie. Press **Prepare** first if it says **Needs prep**.
3. **Invite → Copy invite message with instructions** and send it.
4. Approve each guest in the **Let in / Deny** pop-up.
5. Optionally click **Lock room** in **People** once everyone is in.
6. Press play. Late arrivals jump to the right spot automatically.
7. Close the Watch Party tab when you're done. A few seconds later the app stops, the port closes and the link stops working.

**Letting others pick:** anyone with playback control also gets the **Library** tab. They can show your movies, start **Prepare**, search YouTube or pick a streaming service. They can't see folder names, change folders or delete prepared copies.

**Keyboard:** `Space` play/pause · `←`/`→` back/forward 10 s (tap repeatedly to jump further) · `↑`/`↓` volume · `M` mute · `F` fullscreen · `Enter` chat
**Swipes:** swipe right or left on the picture (or two fingers sideways on a trackpad) to skip ±20 s. Swipe up/down on the left half for local picture brightness and on the right half for local volume. On iOS, use device volume buttons when the browser blocks script volume changes.

### What guests need
- **Chrome on a computer** is best for 4K HEVC, with **Settings → System → Use graphics acceleration** on. Edge and Safari work too. Firefox may not play HEVC.
- **Headphones** if their mic is on, to avoid echo.
- If a guest hears sound but sees no picture, **People** shows "Sound only" next to them. Fix it with Chrome + hardware acceleration, or a **Compress for streaming** copy.

### Quality and bandwidth
Each guest downloads the movie from you while watching, so your **upload** speed is the limit (bitrate × viewers). Enter it in **Room → Home upload speed** to get warnings. For heavy files use **Options → Compress for streaming**.

### Subtitles
Text subtitles inside MKVs are extracted during **Prepare**. A same-named `.srt` next to the movie also works. Blu-ray image subtitles (PGS) can't be shown in browsers. Each viewer toggles subtitles with **CC**.

For automatic anime captions, paste your Wyzie key once in **Settings → Anime subtitles → Save subtitle key**. When the selected stream's captions fail, Watch Party looks up an alternative for the exact anime, episode and selected language. **CC → Find alternative subtitles** also works when a stream has no captions. Your language choice carries into Next Episode. The key stays on the host PC; everyone in the party shares one download. Matching uses [AniBridge's episode mappings](https://github.com/anibridge/anibridge-mappings), including season and split-cour offsets. Missing or ambiguous mappings are reported instead of guessing another episode. Available captions can differ from a dub's dialogue or the stream's timing; use **CC → Earlier / Later** as needed. Provider coverage and request limits still apply.

Automatic captions are fetched only for episodes you watch, and their cache is capped at **20 MB**, evicting the oldest automatic files. The shared episode index uses about **9 MB**, refreshes weekly and is reused across all anime. No full-series caption packs or videos are downloaded by this feature.

Optional manually saved captions can also be served from `cache/subtitles/anime-ANILIST_ID/dub/EPISODE.en.vtt` (use `sub` for Japanese audio). These appear as **English (saved)**, switch with the episode, and are available only to the current party for that episode. They survive restarts and cache eviction and are not included in app builds. Match the subtitle edition to the audio/video edition.

To import a ZIP containing episode-named SRT files, run `python build/import-anime-captions.py captions.zip --anilist-id 21175 --audio dub`. The importer converts them to browser-compatible WebVTT. If timing differs from your stream, use **CC → Earlier / Later** to adjust subtitles in half-second steps. The adjustment stays on your device and is remembered for that series and audio language; video playback is unchanged.

---

## Configuration (`config.json`)

Created automatically on first run, under `app/` in a source checkout (beside the exe in a flat portable release). Most settings can also be changed from the host page. See [`config.example.json`](config.example.json). Delete `config.json` to reset everything.

| Key | Default | Description |
|---|---|---|
| `port` | `8765` | TCP port for pages, media, and the room WebSocket |
| `bind` | `"0.0.0.0"` | Interface to listen on |
| `folders` | `[]` | Movie folders to scan |
| `cacheDir` | `"cache"` | Where prepared copies, certs and logs go. Point it at a big drive if needed. |
| `keepPrepared` | `false` | Legacy startup setting; full app shutdown always clears generated playback caches |
| `tmdbToken` | `""` | TMDB API Read Access Token used server-side for Movies & TV search and episode metadata |
| `freeMedia` | `true` | Search explicitly licensed Public Domain/Creative Commons video from curated Internet Archive collections |
| `movieTvSources` | `[]` | Authorized HLS/direct movie and TV episode sources; see [Movies & TV](#movies--tv-no-extension) |
| `linkMode` | `"secure"` | `"secure"` = HTTPS (webcams work). `"plain"` = HTTP (no warning, no webcams). |
| `upnp` | `false` | Opt in to automatic router port forwarding in Settings |
| `upnpInterface` | `""` | Optional IPv4 address of the adapter to use for router discovery |
| `publicHost` | `""` | Your public IP or hostname if you forward the port yourself |
| `publicUrl` | `""` | Full override of the invite base URL (for example your own domain) |
| `publicLink` | `false` | Tailscale Funnel public link (TCP only) |
| `tunnel` | `"none"` | `"cloudflare"` to use `bin/cloudflared` (last resort) |
| `uploadMbps` | `0` | Your home upload speed, used for bitrate warnings |
| `maxChunkMB` | `32` | Max size of one media response chunk |
| `room.autoWait` | `true` | Pause the room while someone buffers |
| `room.requireApproval` | `false` | Ask the host before letting each guest in |
| `room.maxGuests` | `8` | Maximum number of guests |
| `room.defaults` | all `true` | Default permissions for new guests: `playback`, `chat`, `react`, `camera` |
| `adminKey` | *(generated)* | Secret for the host page URL. **Keep private.** |
| `roomKey` | *(generated)* | The secret in the invite link (`/join/<roomKey>`). Stays the same between starts, so your invite link doesn't change; **Room → Make a new invite link** replaces it. |

---

## Project structure

```
watch-party/
├── app/                    private data, cache, tools and extension (ignored)
├── server/                 Node backend
├── public/                 web player and chat
├── extension/              Chromium extension source
├── test/                   regression tests
├── benchmark/              sync simulation and FFmpeg validation
├── build/                  packaging scripts and Knip configuration
│   ├── cache/              downloaded build tools and assembly scratch files (ignored)
│   └── output/WatchParty/  portable release (ignored)
├── docs/                   guides, notices and sample configuration
├── WatchParty.exe          main executable (ignored)
├── refresh.bat             launches the executable or installs an update
├── build.bat               builds and installs into app/
├── package.json
└── package-lock.json
```

The web page's own code is split by feature, each file under 1,000 lines:

| File | What it holds |
| --- | --- |
| `public/js/app.js` | Entry: connects to the room, routes its messages, loads the selected title |
| `public/js/ui/core.js` | Shared helpers, who this browser is, the room state and the active player |
| `public/js/ui/sources.js` | File and stream sources, subtitles, ambient light, battery saver |
| `public/js/ui/controls.js` | Player controls, seeking, gestures, volume, fullscreen, menus, shortcuts |
| `public/js/ui/services.js` | Streaming services through the extension: setup, updates, side panel, theater |
| `public/js/ui/social.js` | Reactions, notifications, chat, saved scenes, cameras, people, pop-out window |
| `public/js/ui/host.js` | Server and invite, room settings, the host's movie library |
| `public/js/ui/browse.js` | YouTube browser (search, related, playlists, watch history), Movies & TV search |
| `public/js/ui/anime.js` | Anime search, history, loading overlay, episode switching, skipping |
| `public/js/theme.js` | Sets light or dark before first paint |

Modules import what they use from each other; only `core.js` is imported by all. Tests that cut the page code by text markers read it through `test/app-source.js`, which joins these files back into one script. On the server, `room.js` keeps the room and its timeline, `room-messages.js` holds what the room does with each message a browser sends, and `upstream.js` has the one relay that both media proxies (anime and Movies & TV) hand their streams through. No source file is over 1,000 lines; the long regression suite is split into `test/regression.test.js` and `test/media-pipeline.test.js`.

Runtime dependencies are just [`ws`](https://github.com/websockets/ws) (WebSocket), [`qrcode`](https://github.com/soldair/node-qrcode) (QR code for invite links) and [`hls.js`](https://github.com/video-dev/hls.js) (HLS playback in browsers without a usable native player). Everything else (TLS certificates, UPnP, media forwarding, range serving) is written with Node's standard library.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Friends get **"can't reach this page"** | Check the Room tab. If you missed the firewall prompt: Start → *Allow an app through Windows Firewall* → WatchParty → tick **Private**. Make sure the network profile is Private. |
| A friend gets **"Not found"** | They have an old link. Links change every run, so send the current one. |
| A friend is **blocked** after mistyping | Room tab → **Unblock all**. |
| **Black screen with sound** | Dolby Vision file: **Prepare** it again. Otherwise the guest should use Chrome with graphics acceleration on, or use a compressed copy. |
| Someone **keeps buffering** | Your upload or their download is too slow for the file. Use **Compress for streaming**. |
| **Sound is seconds behind the picture**, or a movie only plays once **Prepare** has finished | The copy was made by an older version. **Prepare** it again. |
| **No sound** for a guest | They click the orange **Tap to turn sound on** button (browser autoplay rules). |
| **Port 8765 is in use** | Close the other program, or change `"port"` in `config.json`. |
| Closed the host tab by accident | Double-click `WatchParty.exe` again within a few seconds and the page reopens. |
| Streaming service stopped syncing | Reload the extension at `chrome://extensions`. Sites change their players, so the extension may need an update. |
| Need logs | `cache/watchparty.log` |

---

## Limitations

- The host's **upload speed** caps quality × number of guests.
- The room allows **eight guests by default**. Each additional viewer uses some of the host's upload bandwidth when cameras or microphones are active.
- Blu-ray **PGS image subtitles** aren't supported in browsers.
- **Firefox** may not play HEVC/4K files.
- Streaming-service sync depends on each site's player and **can break when a site changes**. Safari/mobile browsers use manual sync for external streaming services; native web playback remains available.
- Watch Party doesn't and can't re-stream DRM content. Every viewer needs their own subscription.

---

## Credits and license

- Watch Party's own code is released under the [MIT License](../LICENSE).
- [FFmpeg](https://ffmpeg.org/) is a separate project under LGPL/GPL. Release builds ship its binaries in `bin/` with `FFMPEG-LICENSE.txt`. They aren't part of this repository.
- Uses [`ws`](https://github.com/websockets/ws), [`qrcode`](https://github.com/soldair/node-qrcode) and [`hls.js`](https://github.com/video-dev/hls.js) (Apache-2.0; its license ships as `/vendor/hls.LICENSE.txt`).
- Netflix, YouTube, Prime Video, Hulu, Peacock, Crunchyroll, Paramount+, Max, Disney+ and Apple TV+ are trademarks of their respective owners. This project isn't affiliated with or endorsed by any of them.

Please only share content you have the right to share.

## Audit and privacy

See [privacy and storage](PRIVACY.md), [third-party notices](THIRD_PARTY_NOTICES.md), and [validation scope](AUDIT_COVERAGE.md).

Run `npm run audit:unused` for unused-code analysis and `npm run test:ffmpeg` for local compatibility checks. Private reports stay under `app/cache/`.

## Light and dark theme

The half-circle button in the top bar switches between light and dark. The first visit follows the device setting; the choice is then remembered in that browser. The picture area and its controls stay dark in both themes, like any video player; the top bar, side panel, dialogs, home screen and the YouTube browser follow the theme. The extension's side panel follows the theme of the Watch Party page it is connected to (extension 1.17.16 onward); the chat overlay drawn on top of a streaming service's video stays dark.

## YouTube watch history

The **History** chip in the YouTube browser lists the videos the room has watched, newest first; pick one to play it again. It reads the same saved playback history as Continue watching, so it survives restarts and is recorded by the host's player.

## Page loading

Page files are sent gzip-compressed and carry a content tag (`ETag`). Browsers ask again on every load, so an update reaches everyone at once, but an unchanged file is answered with a short `304 Not Modified` instead of a new download.

## Notification history and emoji

Only one popup is shown at a time. The silent bell has no badge/count and opens your own received notifications with timestamps. Only the host can clear every viewer's history. Closing the panel keeps it; closing the host executable erases the in-memory history. Storage is bounded to 1,000 recent notices across the room.

The local Unicode Emoji 18.0 catalog includes 3,963 emoji, categories, search and skin tones for chat. Reactions keep their compact set of quick buttons. Supported emoji use the device font; missing color glyphs use static Google Noto artwork in the picker and rendered chat, without search analytics or GIPHY calls. Reload extension 1.17.6 after updating.

Continue Watching hides a series when its most recently watched episode is the known final episode with at most five minutes remaining. For short episodes, at least half must be watched. Saved progress remains available from the library and episode picker. Unknown episode totals are retained.

Optional free GIF chat uses your own GIPHY beta key (100 API calls/hour, shared by
all viewers). Add it in Room settings, then open chat's emoji picker → GIFs. Search
runs on explicit submit; choose a result and press Send. The key is editable only
by the host and necessarily visible to admitted clients for GIPHY's direct-browser
API. No paid plan or automatic upgrade is configured. See [instructions](instructions.md) and
[privacy](PRIVACY.md) for setup and third-party requests.

The chat composer previews GIF/sticker attachments before sending. A separate
Google Noto tab provides 881 searchable animated stickers without an API key;
GIPHY quota errors automatically switch to it. Sticker search runs locally, with
images loaded from Google (CC BY 4.0). GIPHY's required attribution is kept in a
compact GIF search header, and emoji-only messages appear larger.

GIF/sticker previews clear immediately after Send in the room, extension sidebar
and video overlay. Sent media has no text-link caption; provider/license credits
remain in the image tooltip, bundled notices. New hand emoji with skin tones use Noto artwork when the base hand is
missing from the device font.

The picker has no Google credit rows or information icon. Artwork credits remain
in tooltips and bundled notices. GIPHY’s required badge appears only beside
the icon tabs in GIF mode, with no extra header or footer row.

The media picker and attachment previews use icons instead of visible labels,
headings, hints or placeholders. Search remains available through the magnifier;
skin tones use hand swatches. Control names and status details remain available
to screen readers and on hover. The GIPHY badge stays legible at full opacity.

Emoji, GIFs and stickers share one responsive picker size, including loading or
empty results. The local catalog and first emoji page prepare during browser idle
time; missing first-page glyph images start loading before opening. No GIPHY
request is made until its tab is chosen. An immediate click before preparation
finishes can still wait for the initial local request or artwork download.
