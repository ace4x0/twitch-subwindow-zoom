// Twitch Sub-Window Zoom
// Zooms + crops the Twitch <video> so one picture-in-picture window inside the
// stream fills the player (and the screen, in fullscreen).
// Regions are fractions (0..1) of the video frame, stored per channel.
(() => {
  'use strict';

  // Estimated from MurderCrumpet's "Best Avatar Contest" layout (16:9 inner area
  // of each window). Use "Set 1"/"Set 2" on the toolbar to re-draw them.
  const DEFAULT_REGIONS = {
    murdercrumpet: {
      1: { x: 0.1995, y: 0.240, w: 0.3475, h: 0.349 }, // measured picture edges (inside frame border)
      2: { x: 0.651, y: 0.240, w: 0.349, h: 0.349 }, // measured: right of frame/winner border, picture runs to the stream edge
      3: { x: 0.597, y: 0.000, w: 0.399, h: 0.411 }, // top-right video
      num1: { x: 0.496, y: 0.684, w: 0.050, h: 0.046 }, // left vote number
      num2: { x: 0.654, y: 0.684, w: 0.050, h: 0.046 }, // right vote number
      streamer: { x: 0.000, y: 0.375, w: 0.205, h: 0.625 }, // streamer's avatar, bottom-left
      name1: { x: 0.263, y: 0.095, w: 0.220, h: 0.055 },      // "1 <name>" label above Window 1
      name2: { x: 0.7155, y: 0.095, w: 0.220, h: 0.055 },     // "2 <name>" label above Window 2
    },
  };
  const FALLBACK = DEFAULT_REGIONS.murdercrumpet;

  let channel = null;
  let regions = null;
  let active = 0;          // 0 = normal view, 1/2/3 = zoomed window
  let weEnteredFs = false; // reset zoom when leaving a fullscreen we started
  let video = null, host = null, bar = null, cal = null;
  let resizeObs = null;
  let meterCanvas = null, meterRaf = 0;
  let meterText = null, voteGood = null, voteStatus = ''; // read vote numbers (text overlay)
  let streamerCanvas = null, streamerRaf = 0;
  let popupCanvas = null, popupRaf = 0;
  let nameCanvas = null;               // name label shown on a zoomed Window 1 / 2
  const nameCache = {};                // latest clear copy of each name label
  let bothCanvas = null, bothRaf = 0;
  const BOTH = 12;                   // "1 + 2" side-by-side view
  let guidesEl = null, showGuides = false;
  let layoutOK = false, layoutHits = 0, layoutMisses = 0; // is the two-window contest layout on screen?
  let viewIsAuto = false;            // current zoom was chosen by Auto play / auto-switch, not the user
  let playHold = null, lastPlayState = null, playStatus = ''; // Auto play: hold after manual view change
  let w3Dismissed = false;           // user changed view while the popup was up: don't auto-switch until it leaves
  let autoSwitched = null;           // view we auto-switched away from (0 = full stream, 1, 2); null = none
  let w3Seen = false, w3Hits = 0, w3Misses = 0, w3Error = '';

  const clone = (o) => JSON.parse(JSON.stringify(o));
  // Runs on Twitch (live + VODs) and crump.gg (MurderCrumpet's official VOD archive).
  const SITE = /(^|\.)crump\.gg$/.test(location.hostname) ? 'crump' : 'twitch';
  const ENABLE_KEY = SITE === 'crump' ? 'enabledCrump' : 'enabled';
  // Settings are kept per Twitch channel; crump.gg is MurderCrumpet's, so it
  // shares that channel's settings (same layout, same Set areas).
  const channelFromPath = () => SITE === 'crump' ? 'murdercrumpet' : (location.pathname.split('/')[1] || '').toLowerCase();
  const key = (ch) => 'regions:' + ch;

  const AREA_KEYS = ['1', '2', '3', 'num1', 'num2', 'streamer', 'name1', 'name2'];

  async function loadRegions(ch) {
    const k = key(ch);
    const got = await chrome.storage.sync.get(k);
    // Merge so windows added later (e.g. 3) still get defaults when 1/2 were customised.
    const defs = clone(DEFAULT_REGIONS[ch] || FALLBACK);
    const saved = got[k] || {};
    regions = { ...defs, ...saved };
    // Areas only come from storage if the user drew them with a Set button.
    // (Older versions saved every area on any toggle, which froze the defaults
    // and hid later fixes to them.)
    regions.custom = saved.custom || {};
    for (const a of AREA_KEYS) if (!regions.custom[a]) regions[a] = defs[a];
    // v1.18 defaults: Auto 1->3 and Auto 2->3 on, Auto stream->3 off, Popup on
    // (Popup only shows when the current view isn't auto-switching anyway).
    // Applied once to existing settings.
    if ((regions.settingsVersion || 0) < 5) {
      regions.autoSwitch0 = false;
      regions.autoSwitch1 = regions.autoSwitch2 = true;
      regions.popupOn = true;
      regions.settingsVersion = 5;
      saveRegions();
    }
  }
  const saveRegions = () => chrome.storage.sync.set({ [key(channel)]: regions });

  function findPlayer() {
    if (SITE === 'crump') {
      // Only the player on a VOD page (crump.gg/vods/<id>).
      if (!/^\/vods\/[^/]+/.test(location.pathname)) return null;
      const v = document.querySelector('.crump-video-skin video');
      return v ? { v, p: v.closest('.crump-video-skin') } : null;
    }
    const v = document.querySelector('[data-a-target="video-player"] video') ||
              document.querySelector('.video-player video');
    if (!v) return null;
    const p = v.closest('[data-a-target="video-player"]') || v.closest('.video-player') || v.parentElement;
    return { v, p };
  }

  // Box (in video-element px) where the frame is actually drawn (object-fit: contain).
  function contentBox(ew, eh) {
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const s = Math.min(ew / vw, eh / vh);
    const w = vw * s, h = vh * s;
    return { x: (ew - w) / 2, y: (eh - h) / 2, w, h };
  }

  // The area the zoomed window should fill: the player, trimmed to what is
  // actually on screen (in fullscreen Twitch's player box can extend past the
  // screen, which pushed the zoom off-centre).
  const clipCache = { host: null, t: 0, els: [] };
  function visibleBox() {
    const boxes = [host.getBoundingClientRect(),
                   { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }];
    if (document.fullscreenElement) boxes.push(document.fullscreenElement.getBoundingClientRect());
    // a parent that clips its contents (Twitch keeps a 16:9 player box and
    // cuts it off when the window is short and wide)
    const now = performance.now();
    if (clipCache.host !== host || now - clipCache.t > 250) {
      clipCache.host = host; clipCache.t = now; clipCache.els = [];
      for (let el = host.parentElement; el && el !== document.body; el = el.parentElement) {
        const cs = getComputedStyle(el);
        if (cs.overflowY !== 'visible' || cs.overflowX !== 'visible') clipCache.els.push(el);
      }
    }
    for (const el of clipCache.els) boxes.push(el.getBoundingClientRect());
    const left = Math.max(...boxes.map((b) => b.left));
    const top = Math.max(...boxes.map((b) => b.top));
    const right = Math.min(...boxes.map((b) => b.right));
    const bottom = Math.min(...boxes.map((b) => b.bottom));
    return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
  }

  function applyZoom() {
    const from = lastView, fromP = lastPieces;
    applyZoomNow();
    const to = active;
    if (from !== to) hideHover();   // a corner / Full stream button belongs to the old view
    let toP = null;
    try { toP = viewPieces(to); } catch (e) { toP = null; }
    if (from !== to && fromP && toP && transitionMode() !== 'off' && !cal && !showGuides && !document.hidden) {
      startTransition(fromP, toP);
    } else if (from === to && to === 3 && !trans && fromP && toP && transitionMode() !== 'off' && !cal && !showGuides &&
               sourceMoved(fromP, toP)) {
      startTransition(fromP, toP);   // Window 3 grew (a narrow alert replaced by a full popup): glide out
    } else if (trans && from === to && toP) {
      trans.toP = toP;   // same view, new geometry (player resized, popup grew): aim there
    } else if (from !== to) {
      endTransition();
    }
    if (from !== to && (to === 1 || to === 2)) nameFlash(to);
    lastView = to;
    lastPieces = toP;
  }

  function applyZoomNow() {
    if (!video || !host) return;
    video.style.transform = '';
    video.style.clipPath = '';
    if (active && active !== BOTH && !regions[active]) active = 0;
    if (active === 0 || active === BOTH) fromBoth = false; // click-back only applies to a window zoomed from 1 + 2
    host.classList.toggle('tsz-zoomed', !!active);
    host.classList.toggle('tsz-compact', host.clientWidth < 1500);
    host.classList.toggle('tsz-offsite', !barWanted());
    updateButtons();
    updateMeter();
    updateStreamer();
    updatePopup();
    updatePip();
    fitMenu();
    updateGuides();
    updateBoth();
    drawNameOverlay();
    if (active) hideHover();
    updateHints(null);
    if (!active) return;
    if (active === BOTH || active === 3) { video.style.clipPath = 'inset(50%)'; return; } // hide video; canvas draws the view

    const r = regionFor(active);
    const vr = video.getBoundingClientRect();
    const pr = visibleBox();
    const c = contentBox(vr.width, vr.height);

    // Region in video-local px
    const rx = c.x + r.x * c.w, ry = c.y + r.y * c.h;
    const rw = r.w * c.w,       rh = r.h * c.h;

    const s = Math.min(pr.width / rw, pr.height / rh);
    // Player centre expressed in video-local coords
    const pcx = pr.left + pr.width / 2 - vr.left;
    const pcy = pr.top + pr.height / 2 - vr.top;
    const tx = pcx - s * (rx + rw / 2);
    const ty = pcy - s * (ry + rh / 2);

    // Hide everything outside the chosen window (clip is applied pre-transform).
    video.style.clipPath =
      `inset(${ry}px ${vr.width - rx - rw}px ${vr.height - ry - rh}px ${rx}px)`;
    video.style.transformOrigin = '0 0';
    video.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
  }

  // ---- Live copy of the two vote numbers, shown at the bottom while zoomed ----
  // The numbers are pixels in the stream, so we redraw just those two small
  // patches of the video onto a canvas every frame, side by side.
  const CONTROLS_CLEARANCE = 110; // px kept free for Twitch's scrub bar + controls
  function updateMeter() {
    if (!meterCanvas) return;
    cancelAnimationFrame(meterRaf);
    const a = R('num1'), b = R('num2');
    const show = !!(active && a && b && regions.meterOn !== false && video.videoWidth);
    meterCanvas.hidden = !show;
    if (meterText) meterText.hidden = true;
    if (!show) return;
    showVoteText(); // swaps the picture for read numbers when the reader is confident

    const vw = video.videoWidth, vh = video.videoHeight;
    const src = [a, b].map((r) => ({ sx: r.x * vw, sy: r.y * vh, sw: r.w * vw, sh: r.h * vh }));
    const pr = visibleBox(), hr = host.getBoundingClientRect();
    const h = Math.max(28, pr.height * 0.07);   // on-screen height of each number
    const gap = h * 0.6;
    const ws = src.map((s) => h * s.sw / s.sh);
    const w = ws[0] + gap + ws[1];
    Object.assign(meterCanvas.style, {
      width: w + 'px', height: h + 'px',
      // Bottom-right corner: stream captions are usually centred, so a corner
      // covers them far less than the middle did. (Crump is bottom-left,
      // the popup copy top-right.)
      left: pr.left - hr.left + pr.width - w - 16 + 'px',
      top: pr.top - hr.top + pr.height - h - CONTROLS_CLEARANCE + 'px',
    });
    if (meterText) Object.assign(meterText.style, {
      right: hr.right - (pr.left + pr.width) + 16 + 'px',
      top: pr.top - hr.top + pr.height - h - CONTROLS_CLEARANCE + 'px',
      height: h + 'px',
      fontSize: Math.round(h * 0.72) + 'px',
    });
    const dpr = window.devicePixelRatio || 1;
    meterCanvas.width = Math.round(w * dpr);
    meterCanvas.height = Math.round(h * dpr);
    const ctx = meterCanvas.getContext('2d');
    const dx = [0, (ws[0] + gap) * dpr];
    const draw = () => {
      ctx.clearRect(0, 0, meterCanvas.width, meterCanvas.height);
      src.forEach((s, i) =>
        ctx.drawImage(video, s.sx, s.sy, s.sw, s.sh, dx[i], 0, ws[i] * dpr, meterCanvas.height));
      meterRaf = requestAnimationFrame(draw);
    };
    draw();
  }

  // ---- Reading the vote numbers (vote-reader.js) ----
  // Every 300 ms while the votes overlay is up, read both numbers from the
  // video. Confident readings show as clean text; if a reading is unsure for
  // more than 1.5 s, the picture copy comes back so nothing wrong is shown.
  const VOTE_HOLD_MS = 1500;
  function voteRegions() {
    const a = R('num1'), b = R('num2'); // left number is right-aligned, right one left-aligned
    const top = Math.min(a.y, b.y) - 0.008, bot = Math.max(a.y + a.h, b.y + b.h) + 0.007;
    return { L: [a.x + a.w - 0.08, top, a.x + a.w, bot], R: [b.x + 0.001, top, b.x + 0.081, bot] };
  }
  function voteCheck() {
    if (!host || !regions || !meterText || !video?.videoWidth) return;
    const meterWanted = active && regions.meterOn !== false;
    if ((!meterWanted && !layoutOK) || !R('num1') || !R('num2') || !window.TSZVoteReader) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    const res = {};
    try {
      for (const [side, [x0, y0, x1, y1]] of Object.entries(voteRegions())) {
        const H = 60, W = Math.round(H * (x1 - x0) * vw / ((y1 - y0) * vh));
        const { W: gw, H: gh } = grabRGBA(x0, y0, x1, y1, W, H);
        res[side] = TSZVoteReader.readNumber(lastGrab, gw, gh, side);
      }
    } catch (e) { voteStatus = 'Cannot read video pixels'; return; }
    if (res.L.ok && res.R.ok) {
      voteGood = { L: res.L.text, R: res.R.text, t: Date.now() };
      voteStatus = `Reading votes: ${res.L.text} - ${res.R.text}`;
      if (layoutOK) recordVotes(res.L.text, res.R.text);
    } else {
      voteStatus = 'Not sure of the numbers right now, showing the picture';
    }
    showVoteText();
  }
  function showVoteText() {
    if (!meterText || !meterCanvas) return;
    const fresh = voteGood && Date.now() - voteGood.t < VOTE_HOLD_MS;
    const want = !meterCanvas.hidden || !meterText.hidden; // overlay is meant to be up
    const text = !!(want && fresh);
    if (text) {
      meterText.querySelector('.tsz-vL').textContent = voteGood.L;
      meterText.querySelector('.tsz-vR').textContent = voteGood.R;
    }
    meterText.hidden = !text;
    meterCanvas.style.visibility = text ? 'hidden' : '';
  }

  // ---- Contestant names: copied from the labels above the frames ----
  // Names are free text in any font, so they are copied as pictures, not read.
  // The copy is only replaced when the *letters* change: each check compares
  // the white text pixels (ignoring the scenery behind, which moves), and a
  // new name has to be seen twice in a row before it replaces the old one.
  // While the popup covers a label nothing is compared, so the copy holds.
  const overlaps = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const SIG_W = 320, SIG_H = 80;   // sharp enough to keep the thin white letters (tested on screenshots)
  const sigCanvas = document.createElement('canvas');
  sigCanvas.width = SIG_W; sigCanvas.height = SIG_H;
  const sigCtx = sigCanvas.getContext('2d', { willReadFrequently: true });
  // Which cells of the label hold white (letter) pixels.
  function nameSignature(r) {
    const vw = video.videoWidth, vh = video.videoHeight;
    sigCtx.drawImage(video, r.x * vw, r.y * vh, r.w * vw, r.h * vh, 0, 0, SIG_W, SIG_H);
    const d = sigCtx.getImageData(0, 0, SIG_W, SIG_H).data, sig = new Uint8Array(SIG_W * SIG_H);
    for (let i = 0; i < sig.length; i++) {
      const R_ = d[i * 4], G = d[i * 4 + 1], B = d[i * 4 + 2], mx = Math.max(R_, G, B), mn = Math.min(R_, G, B);
      sig[i] = mx > 225 && (mx - mn) < 0.12 * mx ? 1 : 0;
    }
    return sig;
  }
  function sigDiff(a, b) {
    let both = 0, either = 0;
    for (let i = 0; i < a.length; i++) { if (a[i] || b[i]) either++; if (a[i] && b[i]) both++; }
    return either ? 1 - both / either : 0;
  }
  // Tight box around "[badge] Name" inside the label crop, in pixels: find the
  // coloured number badge (blue for 1, red for 2), then the white text that
  // follows it (stopping at a gap wider than ~1.2 badge heights), plus a small
  // margin. null if no badge is found (then the whole crop is used).
  function nameBounds(d, w, h, n) {
    const xs = [], ys = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx < 153 || (mx - mn) < 0.5 * mx) continue;            // v > 0.6, s > 0.5
      let hue; const dd = mx - mn;
      if (mx === r) hue = ((g - b) / dd) % 6; else if (mx === g) hue = (b - r) / dd + 2; else hue = (r - g) / dd + 4;
      hue *= 60; if (hue < 0) hue += 360;
      if (n === 1 ? (hue >= 205 && hue <= 235) : (hue >= 340 || hue <= 10)) { xs.push(x); ys.push(y); }
    }
    if (xs.length < 20) return null;
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const k = xs.length, bx0 = xs[Math.floor(k * 0.05)], bx1 = xs[Math.floor(k * 0.95)];
    const by0 = ys[Math.floor(k * 0.05)], by1 = ys[Math.floor(k * 0.95)], bh = by1 - by0 + 1;
    // The badge is a compact, roughly square block of colour; scattered
    // red / blue pixels (a popup sliding over the label) are not.
    const bw = bx1 - bx0 + 1, fill = (k * 0.9) / (bw * bh);
    if (bw / bh < 0.5 || bw / bh > 2 || fill < 0.45 || bh > 0.9 * h || bh < 0.12 * h) return null;
    const ty0 = Math.max(0, Math.round(by0 - 0.2 * bh)), ty1 = Math.min(h, Math.round(by1 + 0.35 * bh));
    let end = -1, gap = 0, started = false;
    for (let x = Math.round(bx1 + 0.15 * bh); x < w; x++) {
      let white = false;
      for (let y = ty0; y < ty1 && !white; y++) {
        const i = (y * w + x) * 4, mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        white = mx > 242 && (mx - mn) < 0.08 * mx;                // near-pure white (pale sky is greyer)
      }
      if (white) { started = true; end = x; gap = 0; } else if (started && ++gap > 1.2 * bh) break;
    }
    if (end < 0) return null;
    const m = 0.45 * bh;                                          // margin around badge + name
    const x0 = Math.max(0, Math.round(bx0 - m)), x1 = Math.min(w, Math.round(end + 1 + m));
    const y0 = Math.max(0, Math.round(by0 - m)), y1 = Math.min(h, Math.round(by1 + 1 + m));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  const nameScratch = document.createElement('canvas');
  // requireBadge: only take it if the number badge is found (a popup sliding
  // over the label changes the pixels too, and must not replace the name).
  function captureName(n, r, requireBadge = false) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const w = Math.round(r.w * vw), h = Math.round(r.h * vh);
    nameScratch.width = w; nameScratch.height = h;
    const sctx = nameScratch.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(video, r.x * vw, r.y * vh, r.w * vw, r.h * vh, 0, 0, w, h);
    let b = null;
    try { b = nameBounds(sctx.getImageData(0, 0, w, h).data, w, h, n); } catch (e) { /* unreadable */ }
    if (!b && requireBadge) return false;
    if (!b) b = { x: 0, y: 0, w, h };
    let c = nameCache[n];
    if (!c) c = nameCache[n] = document.createElement('canvas');
    c.width = b.w; c.height = b.h;
    c.getContext('2d').drawImage(nameScratch, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
    c.fresh = true;
    c.region = r;
    return true;
  }
  function updateNameCache() {
    if (!video?.videoWidth || !layoutOK) return;
    let changed = false;
    for (const n of [1, 2]) {
      const r = R('name' + n);
      // Skip while a popup covers (or is coming in over) the label.
      if (!r || ((w3Seen || w3Hits > 0) && overlaps(r, w3Box || R(3)))) continue;
      const c = nameCache[n], sig = nameSignature(r);
      const moved = !c || !c.region || ['x', 'y', 'w', 'h'].some((k) => Math.abs(c.region[k] - r[k]) > 0.002);
      if (moved) {   // label moved: a new copy, but it must show the badge (except the very first)
        if (captureName(n, r, !!c)) { nameCache[n].sig = sig; nameCache[n].pending = 0; changed = true; }
        continue;
      }
      if (sigDiff(sig, c.sig) > 0.5) {   // same name: <=0.20, different names: >=0.83 on screenshots
        if (++c.pending >= 2 && captureName(n, r, true)) { c.sig = sig; c.pending = 0; changed = true; }
      } else c.pending = 0;
    }
    if (changed) drawNameOverlay();
  }
  // Zoomed into Window 1 / 2: that contestant's name, top-left.
  function drawNameOverlay() {
    if (!nameCanvas) return;
    if (host) clearSiteBanner();
    const c = (active === 1 || active === 2) && nameCache[active];
    const show = !!(c && c.fresh && regions.namesOn !== false && layoutOK);
    nameCanvas.hidden = !show;
    if (!show) return;
    const pr = visibleBox(), hr = host.getBoundingClientRect();
    const h = Math.max(24, pr.height * 0.07), w = h * c.width / c.height;
    // Where the zoomed picture actually is (it's fitted inside the player, so
    // a tall player has black bars above / below it).
    const r = regionFor(active), aspect = (r.w * video.videoWidth) / (r.h * video.videoHeight);
    const dh = Math.min(pr.height, pr.width / aspect), dw = dh * aspect;
    const picLeft = pr.left - hr.left + (pr.width - dw) / 2, picTop = pr.top - hr.top + (pr.height - dh) / 2;
    // In the black bar just above the picture when there's room, else just
    // inside its top-left corner; never under a site banner (crump.gg).
    const minTop = (parseFloat(host.style.getPropertyValue('--tsz-top')) || 0) + 8;
    let top = picTop - h - 8;
    if (top < minTop) top = Math.max(picTop + 12, minTop);
    Object.assign(nameCanvas.style, {
      width: w + 'px', height: h + 'px',
      left: Math.max(pr.left - hr.left + 12, picLeft + 12) + 'px', top: top + 'px',
    });
    const dpr = window.devicePixelRatio || 1;
    nameCanvas.width = Math.round(w * dpr); nameCanvas.height = Math.round(h * dpr);
    nameCanvas.getContext('2d').drawImage(c, 0, 0, nameCanvas.width, nameCanvas.height);
  }

  // ---- Live copy of the streamer's avatar, bottom-left while zoomed ----
  function updateStreamer() {
    if (!streamerCanvas) return;
    cancelAnimationFrame(streamerRaf);
    const r = regions.streamer;
    // Only while the contest layout is up: in other scenes (e.g. his live camera
    // view) the streamer isn't in that corner.
    const show = !!(active && r && regions.streamerOn !== false && layoutOK && video.videoWidth);
    streamerCanvas.hidden = !show;
    if (!show) return;

    const vw = video.videoWidth, vh = video.videoHeight;
    const sx = r.x * vw, sy = r.y * vh, sw = r.w * vw, sh = r.h * vh;
    const pr = visibleBox(), hr = host.getBoundingClientRect();
    let h = pr.height * 0.45, w = h * sw / sh;
    if (w > pr.width * 0.3) { w = pr.width * 0.3; h = w * sh / sw; }
    Object.assign(streamerCanvas.style, {
      width: w + 'px', height: h + 'px',
      left: pr.left - hr.left + 12 + 'px',
      top: pr.top - hr.top + pr.height - h - CONTROLS_CLEARANCE + 'px',
    });
    const dpr = window.devicePixelRatio || 1;
    streamerCanvas.width = Math.round(w * dpr);
    streamerCanvas.height = Math.round(h * dpr);
    const ctx = streamerCanvas.getContext('2d');
    const draw = () => {
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, streamerCanvas.width, streamerCanvas.height);
      streamerRaf = requestAnimationFrame(draw);
    };
    draw();
  }

  // ---- "Show boxes": outline every saved area on the normal (unzoomed) view ----
  const GUIDES = [
    ['1', 'Window 1', '#3b82f6'], ['2', 'Window 2', '#ef4444'], ['3', 'Window 3', '#22c55e'],
    ['num1', 'Vote L', '#facc15'], ['num2', 'Vote R', '#facc15'], ['streamer', 'Streamer', '#d946ef'],
    ['name1', 'Name 1', '#38bdf8'], ['name2', 'Name 2', '#38bdf8'],
  ];
  function updateGuides() {
    if (!guidesEl) return;
    const show = showGuides && !active && video.videoWidth;
    guidesEl.hidden = !show;
    guidesEl.innerHTML = '';
    if (!show) return;
    const vr = video.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const c = contentBox(vr.width, vr.height);
    for (let [k, label, color] of GUIDES) {
      const r = k === '3' ? regionFor(3) : R(k);
      if (!r) continue;
      if (k === '3' && w3Seen && w3Box) label = 'Window 3 (detected)';
      const d = document.createElement('div');
      d.className = 'tsz-guide';
      Object.assign(d.style, {
        left: vr.left - hr.left + c.x + r.x * c.w + 'px',
        top: vr.top - hr.top + c.y + r.y * c.h + 'px',
        width: r.w * c.w + 'px',
        height: r.h * c.h + 'px',
        borderColor: color,
      });
      const t = document.createElement('span');
      t.textContent = label;
      t.style.background = color;
      d.appendChild(t);
      guidesEl.appendChild(d);
    }
  }

  // ---- Detect the top-right popup ("Window 3"), whatever its size ----
  // There's no data for it, so we read pixels. Window 2's frame has a solid
  // black bar along its top (y ~0.16-0.24). The popup always starts at the top
  // of the frame and hangs down over that bar, so: whichever columns of the bar
  // are NOT black = where the popup is.
  //  - bar all black            -> no popup
  //  - part of the bar covered  -> popup; right edge = end of covered span;
  //                                left edge = start of span, or if the span
  //                                reaches the bar's left end, the strongest
  //                                vertical edge just left of window 2
  //  - whole bar covered        -> the big popup: use the saved Window 3 box
  // Tested against screenshots of all three popup sizes + two without.
  // Defaults for the built-in layout; setFrameBoxes() moves them with Window 2's frame.
  let BAR_X0 = 0.655, BAR_X1 = 0.995, BAR_Y0 = 0.195, BAR_Y1 = 0.23; // avoids frame border, VIDEO/WINNER tags
  // Thin strip right inside Window 2's top edge. A popup covers it too; a clip
  // that's a little taller than widescreen reaches into the strip above but
  // not up to here.
  let TOP_Y0 = 0.165, TOP_Y1 = 0.181;
  let EDGE_X0 = 0.57, EDGE_X1 = 0.665, EDGE_Y0 = 0.065, EDGE_Y1 = 0.15;
  const DARK_LUMA = 30, DARK_ROWS = 0.9;
  const POPUP_WITH_GIFT_LINE_H = 0.455;  // popup ends ~0.411; gifter line below it ends ~0.445
  const GIFT_LINE_MIN_W = 0.24;          // gifter line is ~0.22 wide, centred under the popup

  // Window 3 as two pieces: the popup exactly, plus the "X just gifted N subs!"
  // strip under it (centred, at least wide enough for the line). Drawing them
  // separately keeps narrow popups from pulling in the stream on either side.
  function w3Pieces(box) {
    const pieces = [box];
    const top = box.y + box.h;
    if (top < POPUP_WITH_GIFT_LINE_H - 0.01) {
      const w = Math.max(box.w, GIFT_LINE_MIN_W);
      const x = Math.max(0, Math.min(1 - w, box.x + box.w / 2 - w / 2));
      pieces.push({ x, y: top, w, h: POPUP_WITH_GIFT_LINE_H - top });
    }
    return pieces;
  }
  // Stack pieces vertically, each centred, at scale k (video px -> canvas px).
  function stackLayout(src, k, areaW, areaH) {
    const W = Math.max(...src.map((s) => s.sw)) * k, H = src.reduce((a, s) => a + s.sh, 0) * k;
    let y = (areaH - H) / 2;
    return src.map((s) => {
      const d = { x: (areaW - s.sw * k) / 2, y, w: s.sw * k, h: s.sh * k };
      y += d.h;
      return d;
    }).map((d) => ({ ...d, W, H }));
  }
  const toSrc = (r, vw, vh) => ({ sx: r.x * vw, sy: r.y * vh, sw: r.w * vw, sh: r.h * vh });
  const W3_HITS_TO_SWITCH = 3;           // ~1.2 s of seeing it
  const W3_MISSES_TO_RETURN = 5;         // ~2 s of not seeing it
  const probe = document.createElement('canvas');
  const pctx = probe.getContext('2d', { willReadFrequently: true });
  let w3Box = null, w3Status = '', w3LastLeft = null, w3LastRight = null;

  // Grab a patch of the current frame as a luma array.
  function grab(x0, y0, x1, y1, maxW, maxH) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const W = Math.max(8, Math.min(maxW, Math.round((x1 - x0) * vw)));
    const H = Math.max(4, Math.min(maxH, Math.round((y1 - y0) * vh)));
    if (probe.width !== W || probe.height !== H) { probe.width = W; probe.height = H; }
    pctx.drawImage(video, x0 * vw, y0 * vh, (x1 - x0) * vw, (y1 - y0) * vh, 0, 0, W, H);
    const px = pctx.getImageData(0, 0, W, H).data; // throws if the video is cross-origin
    const L = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) L[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
    return { L, W, H };
  }

  let lastGrab = null;
  function grabRGBA(x0, y0, x1, y1, maxW, maxH) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const W = Math.max(8, Math.min(maxW, Math.round((x1 - x0) * vw)));
    const H = Math.max(4, Math.min(maxH, Math.round((y1 - y0) * vh)));
    if (probe.width !== W || probe.height !== H) { probe.width = W; probe.height = H; }
    pctx.drawImage(video, x0 * vw, y0 * vh, (x1 - x0) * vw, (y1 - y0) * vh, 0, 0, W, H);
    lastGrab = pctx.getImageData(0, 0, W, H).data;
    return { W, H };
  }

  // Strongest vertical edge in the strip just left of window 2.
  function strongestLeftEdge() {
    const { L, W, H } = grab(EDGE_X0, EDGE_Y0, EDGE_X1, EDGE_Y1, 400, 80);
    let bestX = 0, bestM = -1;
    for (let x = 1; x < W - 1; x++) {
      let sum = 0;
      for (let y = 0; y < H; y++) sum += Math.abs(L[y * W + x + 1] - L[y * W + x - 1]);
      if (sum > bestM) { bestM = sum; bestX = x; }
    }
    return EDGE_X0 + (bestX / W) * (EDGE_X1 - EDGE_X0);
  }

  function detectW3() {
    if (!video?.videoWidth) return null;
    const { L, W, H } = grab(BAR_X0, BAR_Y0, BAR_X1, BAR_Y1, 800, 40);
    const T = grab(BAR_X0, TOP_Y0, BAR_X1, TOP_Y1, W, 12);   // same columns, thin strip at the top edge
    const topCovered = (x) => {
      let dark = 0;
      for (let y = 0; y < T.H; y++) if (T.L[y * T.W + x] < DARK_LUMA) dark++;
      return dark / T.H < DARK_ROWS;
    };
    const toX = (i) => BAR_X0 + (i / W) * (BAR_X1 - BAR_X0);
    // A vertical video in Window 2 fills the strip's middle with picture: only
    // the black bars down its sides can tell us whether a popup covers them.
    // (A small popup sitting entirely over the picture can't be seen then.)
    // (The confirmed shape lags a new clip by a second or two, so if it still
    // says widescreen, take a quick look of our own.)
    let sh = autoLayout?.shape2?.mode === 'pillar' ? autoLayout.shape2 : null;
    if (!sh && autoLayout?.frames && !w3Seen) {
      const now = picShape(autoLayout.frames[1]);
      if (now?.mode === 'pillar') sh = now;
    }
    const usable = (i) => !sh || toX(i + 1) < sh.x0 - 0.004 || toX(i) > sh.x1 + 0.004;
    const covered = [];
    let n = 0;
    for (let x = 0; x < W; x++) {
      if (!usable(x)) continue;
      n++;
      let dark = 0;
      for (let y = 0; y < H; y++) if (L[y * W + x] < DARK_LUMA) dark++;
      if (dark / H < DARK_ROWS && topCovered(x)) covered.push(x);
    }
    if (n < 0.1 * W) return { found: false, frac: 0, paused: true };   // too little bar left to check
    const frac = covered.length / n;
    if (frac < 0.03) return { found: false, frac };
    const r3 = regions[3] || { x: 0.597, w: 0.399 };
    if (frac > 0.98) return { found: true, frac, left: r3.x, right: r3.x + r3.w };
    const a = toX(covered[0]), b = toX(covered[covered.length - 1] + 1);
    const right = b > BAR_X1 - 0.02 ? 0.996 : b;   // reaches (nearly) the bar's end: the stream's edge
    // Only look further left when the popup really covers the bar's first column;
    // a popup starting just inside the bar (e.g. 0.6625) has its left edge right there.
    // (allow a few dark columns at the start: the popup's own picture can be dark at its edge)
    const left = covered[0] > 0.03 * W ? a : strongestLeftEdge();
    return { found: true, frac, left, right };
  }

  // Window 3's box: the detected popup when it's showing, else the saved one.
  // Effective region for an area: one you drew with a Set button wins, then the
  // position found by the layout finder, then the built-in default.
  function R(k) {
    if (regions.custom && regions.custom[k]) return regions[k];
    return (autoLayout && autoLayout[k]) || regions[k];
  }

  function regionFor(n) {
    if (n === 3 && w3Seen && w3Box) return w3Box;
    return R(n);
  }

  // ---- Find the two contestant frames (so layout changes are handled) ----
  // Each frame is a black box with the 16:9 picture centred in it. Scan the
  // frame for long rows of near-black pixels, group rows whose dark run starts
  // and ends at the same x, and each group with dark rows spanning >=25% of the
  // height is a frame. Everything else (pictures, names, vote numbers, the
  // popup check) is placed relative to the two frames found. When they cannot
  // be found the contest layout is not on screen and nothing auto-zooms.
  // Tested on 9 screenshots of the current layout (pictures within 0.1% of
  // hand measurements, incl. with the popup covering Window 2's top) and a
  // normal scene (no frames found).
  let autoLayout = null, pendingLayout = null, finderTick = 0;
  function findFrames() {
    const { L, W, H } = grab(0, 0, 1, 1, 960, 540);
    const tol = 0.012 * W, clusters = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W;) {
        if (L[y * W + x] < 28) {
          const s0 = x;
          while (x < W && L[y * W + x] < 28) x++;
          if (x - s0 >= 0.2 * W) {
            let c = clusters.find((c) => Math.abs(c.s - s0) <= tol && Math.abs(c.e - x) <= tol);
            if (!c) clusters.push(c = { s: s0, e: x, rows: new Set(), ss: [], es: [] });
            c.rows.add(y); c.ss.push(s0); c.es.push(x);
          }
        } else x++;
      }
    }
    const med = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
    const cands = clusters.filter((c) => c.rows.size >= 0.02 * H).map((c) => {
      const rows = [...c.rows];
      const top = Math.min(...rows) / H, bot = (Math.max(...rows) + 1) / H;
      return { x0: med(c.ss) / W, x1: med(c.es) / W, top, bot, full: bot - top >= 0.25 };
    }).filter((c) => c.x1 - c.x0 >= 0.2 && c.x1 - c.x0 <= 0.6);
    cands.sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0));
    const kept = [];
    for (const c of cands) {   // drop dark patches inside a wider frame (dark scenes)
      if (kept.some((k) => Math.min(c.x1, k.x1) - Math.max(c.x0, k.x0) > 0.5 * (c.x1 - c.x0))) continue;
      kept.push(c);
    }
    const full = kept.filter((c) => c.full);
    for (const c of kept) {    // popup covering a frame's top: borrow the top from a level frame
      if (c.full) continue;
      const m = full.find((f) => Math.abs(f.bot - c.bot) < 0.01);
      if (m) { c.top = m.top; c.full = true; c.borrowedTop = m; }
    }
    const frames = kept.filter((c) => c.full).sort((a, b) => a.x0 - b.x0);
    if (frames.length === 1) {   // the other may hold a vertical video: no black above/below it
      const p = pillarPartner(L, W, H, frames[0]);
      if (p) frames.push(p);
      frames.sort((a, b) => a.x0 - b.x0);
    }
    if (frames.length === 0) {   // both may hold vertical videos: find both by their side bars
      const pf = pillarFrames(L, W, H);
      if (pf) frames.push(...pf);
    }
    if (frames.length !== 2) return null;
    frames.forEach(refineFrame);
    for (const f of frames) if (f.borrowedTop) {   // follow the refined partner
      f.top = f.borrowedTop.top;
      if (f.pillar) f.bot = f.borrowedTop.bot;
    }
    const [a, b] = frames, wa = a.x1 - a.x0, wb = b.x1 - b.x0;
    if (a.x1 > b.x0 || Math.abs(wa - wb) > 0.15 * Math.max(wa, wb) || Math.abs(a.bot - b.bot) > 0.02) return null;
    return frames;
  }
  // A frame showing a vertical video has black bars down its left and right
  // sides instead of above and below. Look for such a pair of bars at the same
  // height as the frame that was found, spanning about the same width.
  function pillarPartner(L, W, H, f) {
    const y0 = Math.round((f.top + 0.05) * H), y1 = Math.round((f.bot - 0.01) * H); // skip the VIDEO tag strip
    if (y1 - y0 < 10) return null;
    const dark = [];
    for (let x = 0; x < W; x++) {
      let d = 0;
      for (let y = y0; y < y1; y++) if (L[y * W + x] < 28) d++;
      dark.push(d / (y1 - y0) >= 0.95);
    }
    const runs = [];
    for (let x = 0; x < W;) {
      if (!dark[x]) { x++; continue; }
      const s = x; while (x < W && dark[x]) x++;
      if (x - s >= 0.015 * W) runs.push({ s: s / W, e: x / W });
    }
    const fw = f.x1 - f.x0;
    let best = null;
    for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
      const x0 = runs[i].s, x1 = runs[j].e, w = x1 - x0;
      if (runs[j].s - runs[i].e < 0.1 * fw) continue;               // room for a picture between the bars
      if (Math.abs(w - fw) > 0.1 * fw) continue;                    // same size as the found frame
      if (Math.min(x1, f.x1) - Math.max(x0, f.x0) > 0) continue;    // not overlapping it
      const err = Math.abs(w - fw);
      if (!best || err < best.err) best = { err, x0, x1 };
    }
    return best && { x0: best.x0, x1: best.x1, top: f.top, bot: f.bot, full: true, borrowedTop: f, pillar: true };
  }

  // Both frames showing vertical videos: neither has black above / below the
  // picture, only tall black bars down both sides. Find those bars (columns
  // whose longest dark run is long and starts / ends at the same rows as their
  // neighbours'), then pick two pairs of bars that make two frames of the same
  // size at the same height.
  function pillarFrames(L, W, H) {
    const runs = [];
    for (let x = 0; x < W; x++) {
      let best = null, s = -1;
      for (let y = 0; y <= H; y++) {
        const d = y < H && L[y * W + x] < 28;
        if (d && s < 0) s = y;
        if (!d && s >= 0) { if (!best || y - s > best.e - best.s) best = { s, e: y }; s = -1; }
      }
      runs.push(best && best.e - best.s >= 0.25 * H ? best : null);
    }
    const bars = [];
    for (let x = 0; x < W;) {
      if (!runs[x]) { x++; continue; }
      const g = { s: x, ys: [], ye: [] };
      // group by where the dark run ends: the top of a bar can be cut short by
      // the VIDEO / WINNER tag in the frame's corner, the bottom can't
      while (x < W && runs[x] && (!g.ye.length || Math.abs(runs[x].e - g.ye[g.ye.length - 1]) <= 3)) {
        g.ys.push(runs[x].s); g.ye.push(runs[x].e); x++;
      }
      g.e = x;
      if (g.e - g.s >= 0.015 * W) {
        const med = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
        bars.push({ s: g.s / W, e: g.e / W, top: med(g.ys) / H, bot: med(g.ye) / H });
      }
    }
    const frame = (a, b) => {
      const w = b.e - a.s;
      if (Math.abs(a.top - b.top) > 0.02 || Math.abs(a.bot - b.bot) > 0.02) return null;
      if (w < 0.2 || w > 0.6 || b.s - a.e < 0.05) return null;
      // the picture between the bars must be solid along its edges (not text on black)
      const lit = (fx) => {
        const x = Math.min(W - 1, Math.max(0, Math.round(fx * W)));
        const y0 = Math.round(a.top * H), y1 = Math.round(a.bot * H);
        let n = 0; for (let y = y0; y < y1; y++) if (L[y * W + x] >= 28) n++;
        return n / Math.max(1, y1 - y0);
      };
      if ((lit(a.e + 0.5 / W) + lit(b.s - 1.5 / W)) / 2 < 0.5) return null;
      return { x0: a.s, x1: b.e, top: Math.min(a.top, b.top), bot: Math.max(a.bot, b.bot), full: true, barW: a.e - a.s };
    };
    let best = null;
    for (let i = 0; i < bars.length; i++) for (let j = i + 1; j < bars.length; j++) {
      const f1 = frame(bars[i], bars[j]);
      if (!f1) continue;
      for (let k = j + 1; k < bars.length; k++) for (let l = k + 1; l < bars.length; l++) {
        const f2 = frame(bars[k], bars[l]);
        if (!f2 || Math.abs(f1.bot - f2.bot) > 0.02) continue;
        const err = Math.abs((f1.x1 - f1.x0) - (f2.x1 - f2.x0));
        if (err > 0.15 * (f1.x1 - f1.x0)) continue;
        if (!best || err < best.err) best = { err, f: [f1, f2] };
      }
    }
    return best && best.f;
  }

  // The coarse scan works on a shrunk copy, where the frame's thin grey border
  // blurs into the black and shifts edges by a pixel or two. Re-measure each
  // edge at full resolution in a thin strip: the edge is where >=80% of the
  // strip is black.
  function refineFrame(f) {
    const vh = video.videoHeight, vw = video.videoWidth;
    const darkFrac = (L, n, step, count, stride) => {
      let d = 0;
      for (let i = 0; i < count; i++) if (L[n + i * stride] < 28) d++;
      return d / count;
    };
    const M = 0.012;
    // left / right: columns across the bottom black band (no tags there)
    const by0 = f.bot - 0.03, by1 = f.bot - 0.008;
    for (const side of ['x0', 'x1']) {
      const a = f[side] - M, b = f[side] + M;
      const { L, W, H } = grab(a, by0, b, by1, 4000, 4000);
      const cols = [];
      for (let x = 0; x < W; x++) cols.push(darkFrac(L, x, 0, H, W) >= 0.8);
      // walk outward from inside the frame until the black stops (the border)
      if (side === 'x0') {
        let i = W - 1; if (!cols[i]) continue;
        while (i > 0 && cols[i - 1]) i--;
        f.x0 = a + (i / W) * (b - a);
      } else {
        let i = 0; if (!cols[i]) continue;
        while (i < W - 1 && cols[i + 1]) i++;
        f.x1 = a + ((i + 1) / W) * (b - a);
      }
    }
    // top / bottom: rows across the middle half of the frame (avoids VIDEO/WINNER tags)
    const w = f.x1 - f.x0;
    const [mx0, mx1] = f.barW ? [f.x0 + 0.003, f.x0 + f.barW - 0.003] : [f.x0 + w * 0.25, f.x0 + w * 0.75];
    for (const side of ['top', 'bot']) {
      if (side === 'top' && f.borrowedTop) continue;   // covered by the popup
      // search further outward (up to 5%) than inward: an empty frame's corner
      // tag can make the coarse scan stop well short of the real edge
      const a = side === 'top' ? f.top - 0.05 : f.bot - M, b = side === 'top' ? f.top + M : f.bot + 0.05;
      const { L, W, H } = grab(mx0, a, mx1, b, 4000, 4000);
      const rows = [];
      for (let y = 0; y < H; y++) rows.push(darkFrac(L, y * W, 0, W, 1) >= 0.8);
      if (side === 'top') {
        let i = H - 1; if (!rows[i]) continue;
        while (i > 0 && rows[i - 1]) i--;
        f.top = a + (i / H) * (b - a);
      } else {
        let i = 0; if (!rows[i]) continue;
        while (i < H - 1 && rows[i + 1]) i++;
        f.bot = a + ((i + 1) / H) * (b - a);
      }
    }
    // a frame touching the stream's edge: outside the picture reads as black too
    f.x0 = Math.max(0, f.x0); f.x1 = Math.min(1, f.x1);
    f.top = Math.max(0, f.top); f.bot = Math.min(1, f.bot);
  }

  // Everything placed relative to the frames (offsets measured on two layouts).
  function deriveLayout([f1, f2]) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const pic = (f) => {
      const w = f.x1 - f.x0, ph = w * (vw / vh) * 9 / 16, cy = (f.top + f.bot) / 2;
      return { x: f.x0 + 0.0005, y: cy - ph / 2, w: w - 0.001, h: ph };
    };
    const name = (f) => {
      const w = 0.63 * (f.x1 - f.x0);
      return { x: (f.x0 + f.x1) / 2 - w / 2, y: f.top - 0.064, w, h: 0.055 };
    };
    return {
      frames: [f1, f2],
      1: pic(f1), 2: pic(f2),
      wide1: pic(f1), wide2: pic(f2),
      num1: { x: f1.x1 - 0.0015 - 0.05, y: f1.bot + 0.014, w: 0.05, h: 0.046 },
      num2: { x: f2.x0 + 0.003, y: f2.bot + 0.014, w: 0.05, h: 0.046 },
      name1: name(f1), name2: name(f2),
    };
  }
  function setFrameBoxes(f2) {
    BAR_X0 = f2.x0 + 0.004; BAR_X1 = f2.x1 - 0.005; BAR_Y0 = f2.top + 0.036; BAR_Y1 = f2.top + 0.071;
    TOP_Y0 = f2.top + 0.006; TOP_Y1 = f2.top + 0.022;
    EDGE_X0 = f2.x0 - 0.081; EDGE_X1 = f2.x0 + 0.014; EDGE_Y0 = f2.top - 0.094; EDGE_Y1 = f2.top - 0.009;
  }
  const sameFrames = (p, q) => !!(p && q) && p.every((f, i) =>
    ['x0', 'x1', 'top', 'bot'].every((k) => Math.abs(f[k] - q[i][k]) < 0.004));
  // Whether the contest layout is on screen; a new layout is adopted once it
  // has been seen twice in a row.
  // Is a known frame still on screen? A widescreen video leaves black bars
  // above and below the picture, a vertical one leaves them left and right;
  // either way the frame is there. A normal scene has neither.
  function framePresent(f, i) {
    const dark = (x0, y0, x1, y1) => {
      const { L } = grab(x0, y0, x1, y1, 200, 200);
      let d = 0;
      for (const v of L) if (v < 28) d++;
      return d / L.length >= 0.9;
    };
    const w = f.x1 - f.x0, mx0 = f.x0 + w * 0.25, mx1 = f.x0 + w * 0.75;   // middle: avoids VIDEO/WINNER tags
    const botDark = dark(mx0, f.bot - 0.03, mx1, f.bot - 0.005);
    // Window 2's top black bar is hidden while a popup covers it; its bottom one is still there.
    const topDark = dark(mx0, f.top + 0.005, mx1, f.top + 0.03) || (i === 1 && (w3Seen || w3Hits > 0));
    const tb = topDark && botDark;
    // side bars (vertical / square video); for Window 2 only their lower half,
    // since a popup covers its top part
    const ly0 = i === 1 ? (f.top + f.bot) / 2 : f.top + 0.05;
    const lr = dark(f.x0 + 0.003, ly0, f.x0 + 0.02, f.bot - 0.05) && dark(f.x1 - 0.02, ly0, f.x1 - 0.003, f.bot - 0.05);
    return tb || lr;
  }

  // Shape of the video inside each frame: vertical videos are pillarboxed
  // (black down both sides, full frame height). Needs the same answer twice
  // in a row before switching, so a dark scene can't flip it for one check.
  function picShape(f, lowerHalf = false) {
    // skip the top strip of the frame: the VIDEO / WINNER tags sit there
    // (lowerHalf: a popup covers Window 2's top, look below it)
    const y0 = lowerHalf ? (f.top + f.bot) / 2 : f.top + 0.045, y1 = f.bot - 0.01;
    const H = 120, W = Math.max(40, Math.round(H * (f.x1 - f.x0) / (y1 - y0) * video.videoWidth / video.videoHeight));
    const { L } = grab(f.x0, y0, f.x1, y1, W, H);
    const colDark = [];
    for (let x = 0; x < W; x++) {
      let d = 0;
      for (let y = 0; y < H; y++) if (L[y * W + x] < 28) d++;
      colDark.push(d / H >= 0.95);
    }
    let a = 0; while (a < W && colDark[a]) a++;
    let b = W; while (b > a && colDark[b - 1]) b--;
    if (a >= W) return null;              // whole frame black: can't tell, keep what we had
    // nearly black (a cut / fade between clips): a few faint pixels must not
    // decide the shape either
    let darkCols = 0;
    for (let x = 0; x < W; x++) if (colDark[x]) darkCols++;
    let darkPx = 0;
    for (let i = 0; i < L.length; i++) if (L[i] < 28) darkPx++;
    if (darkPx / L.length > 0.85 && darkCols < W) {
      // still fine to confirm a pillar whose sides are black and middle is lit
      const mid = b - a;
      if (!(a >= 0.08 * W && W - b >= 0.08 * W && mid >= 0.15 * W)) return null;
    }
    if (a >= 0.08 * W && W - b >= 0.08 * W && b - a >= 0.15 * W) {
      // Black down both sides. A real narrower-than-widescreen video (phone
      // 9:16 up to square / 4:3) has solid picture all the way down its left and
      // right edges and fills the height.
      // A title card (white text on black) or a fade / dark scene doesn't: then
      // we can't tell, so keep the shape we had rather than flip back and forth.
      const lit = (x) => { let n = 0; for (let y = 0; y < H; y++) if (L[y * W + x] >= 28) n++; return n / H; };
      const edge = (lit(a) + lit(a + 1) + lit(b - 1) + lit(b - 2)) / 4;
      const ratio = (b - a) / (H * (f.bot - f.top) / (y1 - y0));
      if (edge < 0.5 || ratio < 0.45 || ratio > 1.6) return null;
      return { mode: 'pillar', x0: f.x0 + (a / W) * (f.x1 - f.x0), x1: f.x0 + (b / W) * (f.x1 - f.x0) };
    }
    return letterShape(f, lowerHalf);
  }
  // Wider than widescreen (cinematic 2.35:1 etc.): black above and below the
  // picture inside the 16:9 area too. The picture's top and bottom rows are lit
  // all the way across and it's centred; otherwise (subtitles in the bar, a
  // dark scene, a title card) we can't tell, so keep the shape we had.
  function letterShape(f, lowerHalf) {
    const vw = video.videoWidth, vh = video.videoHeight, fh = f.bot - f.top;
    const ph = Math.min(fh, (f.x1 - f.x0) * (vw / vh) * 9 / 16);    // the 16:9 picture's height
    const { L, W, H } = grab(f.x0, f.top, f.x1, f.bot, 160, 240);
    const xa = Math.round(W * 0.25), xb = Math.round(W * 0.75);     // middle: avoids the corner tags
    const rowDark = (y) => { let d = 0; for (let x = xa; x < xb; x++) if (L[y * W + x] < 28) d++; return d / (xb - xa) >= 0.97; };
    const rowLit = (y) => { let n = 0; for (let x = 0; x < W; x++) if (L[y * W + x] >= 28) n++; return n / W; };
    let b = H; while (b > 0 && rowDark(b - 1)) b--;
    let a = 0;
    if (lowerHalf) a = H - b;                         // popup over the top: assume it's centred
    else while (a < b && rowDark(a)) a++;
    if (b - a < 4) return null;                       // all black
    const wideBar = (fh - ph) / 2 / fh * H;           // where a 16:9 picture's bars end
    const top = a, bot = H - b;
    if (top < wideBar + 0.04 * H || bot < wideBar + 0.04 * H) return { mode: 'wide' };
    if (Math.abs(top - bot) > 0.03 * H) return null;  // not centred
    if ((rowLit(a) + rowLit(Math.min(a + 1, b - 1)) + rowLit(b - 1) + rowLit(Math.max(b - 2, a))) / 4 < 0.6) return null;
    const y0 = f.top + (a / H) * fh, y1 = f.top + (b / H) * fh;
    const aspect = ((f.x1 - f.x0) * vw) / ((y1 - y0) * vh);
    if (aspect < 1.95 || aspect > 3.6) return null;
    return { mode: 'letter', y0, y1 };
  }
  const shapeSeen = { 1: null, 2: null };
  function updateShapes() {
    if (!autoLayout) return;
    let changed = false;
    autoLayout.frames.forEach((f, i) => {
      const n = i + 1, sh = picShape(f, n === 2 && (w3Seen || w3Hits > 0));
      if (!sh) return;
      const prev = shapeSeen[n]; shapeSeen[n] = sh;
      const near = (p, q) => ['x0', 'x1', 'y0', 'y1'].every((k) => p[k] === undefined || Math.abs(p[k] - q[k]) < 0.006);
      const same = prev && prev.mode === sh.mode && (sh.mode === 'wide' || near(prev, sh));
      if (!same) return;                  // wait for a second matching look
      const cur = autoLayout['shape' + n];
      const differs = !cur || cur.mode !== sh.mode || (sh.mode !== 'wide' && !near(cur, sh));
      if (!differs) return;
      autoLayout['shape' + n] = sh;
      const wide = autoLayout['wide' + n];
      autoLayout[n] = sh.mode === 'pillar'
        ? { x: sh.x0 + 0.0005, y: f.top + 0.002, w: sh.x1 - sh.x0 - 0.001, h: f.bot - f.top - 0.004 }
        : sh.mode === 'letter' ? { x: wide.x, y: sh.y0 + 0.001, w: wide.w, h: sh.y1 - sh.y0 - 0.002 }
        : wide;
      changed = true;
    });
    if (changed) applyZoom();
  }

  function measureLayout() {
    const fr = findFrames();
    if (!fr) {
      // Not found as two letterboxed frames, but the known ones may still be
      // there (e.g. a vertical video fills a frame's height). One of them still
      // showing its black bars is enough: a clip can fill its frame completely
      // (no bars at all) while a popup covers the other one's top.
      const keep = !!autoLayout && autoLayout.frames.some(framePresent);
      if (keep) updateShapes();
      return keep;
    }
    // Same left / right edges but a different top / bottom while the frames we
    // have are still on screen: an empty (all black) frame or its corner tag
    // threw off the row scan. A real move / resize changes the width too.
    const sameX = autoLayout && fr.every((f, i) =>
      Math.abs(f.x0 - autoLayout.frames[i].x0) < 0.006 && Math.abs(f.x1 - autoLayout.frames[i].x1) < 0.006 &&
      f.top >= autoLayout.frames[i].top - 0.002 && f.bot <= autoLayout.frames[i].bot + 0.002);   // only ever shorter
    if (sameX && !sameFrames(fr, autoLayout.frames) && autoLayout.frames.some(framePresent)) {
      pendingLayout = null;
      updateShapes();
      return true;
    }
    if (!autoLayout || !sameFrames(fr, autoLayout.frames)) {
      if (sameFrames(fr, pendingLayout)) {
        autoLayout = deriveLayout(fr); pendingLayout = null;
        layoutChangedAt = performance.now();
        setFrameBoxes(fr[1]);
        applyZoom();
      } else pendingLayout = fr;
    } else pendingLayout = null;
    updateShapes();
    return true;
  }
  // The windows are on screen but may be moving (the streamer dragging them,
  // or the scene changing): the last look missed them, a new position is
  // waiting to be confirmed, or one was adopted moments ago. Popup checks and
  // Auto play read pixels at the frames' positions, so they wait for this to
  // settle instead of reacting to a moving window.
  let layoutChangedAt = 0;
  function layoutSettled() {
    return layoutMisses === 0 && !pendingLayout && performance.now() - layoutChangedAt > 3000;
  }
  function updateLayout() {
    if (finderTick++ % 3) return;                // whole-frame scan ~every 1.2 s
    let ok;
    try { ok = measureLayout(); } catch (e) { return; } // unreadable: leave as is
    layoutHits = ok ? layoutHits + 1 : 0;
    layoutMisses = ok ? 0 : layoutMisses + 1;
    const was = layoutOK;
    if (layoutHits >= 2) layoutOK = true;        // ~2.4 s
    if (layoutMisses >= 2) layoutOK = false;     // ~2.4 s
    if (was && !layoutOK) {
      // Layout gone: drop popup state, and undo any zoom the auto modes made.
      w3Seen = false; w3Box = null; w3Hits = 0; w3Misses = 0;
      for (const n of [1, 2]) Object.assign(motion[n], { prev: null, hits: 0, misses: 0, moving: false });
      if (active && viewIsAuto) { active = 0; autoSwitched = null; viewIsAuto = false; }
      applyZoom();
    } else if (!was && layoutOK) {
      applyZoom(); // layout back: bring the streamer / names overlays back
    }
  }

  function autoCheck() {
    renderDebug();
    if (!host || !regions || !video?.videoWidth) return;
    updateLayout();
    try { updateNameCache(); } catch (e) { /* unreadable video */ }
    if (!layoutOK) {
      w3Status = 'Contest layout not on screen, so nothing auto-zooms';
      updateButtons();
      return;
    }
    if (!layoutSettled() && !w3Seen) {
      w3Hits = 0;
      w3Status = 'Windows moving: waiting for them to settle';
      updateButtons();
      return;
    }
    const auto2 = regions.autoSwitch2 === true;   // Auto 2->3 (default on via settings migration)
    const auto1 = regions.autoSwitch1 === true;   // Auto 1->3 (default on via settings migration)
    const auto0 = regions.autoSwitch0 === true;   // Auto stream->3, default off
    const autoBoth = regions.autoSwitchBoth !== false; // 1 + 2 mode's own setting, default on
    let d;
    try { d = detectW3(); w3Error = ''; }
    catch (e) { w3Error = 'Cannot read video pixels on this page'; d = null; }
    if (!d) { updateButtons(); return; }

    const wasSeen = w3Seen;
    // Popups slide / fade in: until both edges stop moving between
    // two checks, keep counting from 1 so we switch once it's fully in.
    const sliding = d.found && !w3Seen && w3LastLeft !== null &&
      (Math.abs(d.left - w3LastLeft) > 0.01 || Math.abs(d.right - w3LastRight) > 0.01);
    w3LastLeft = d.found ? d.left : null;
    w3LastRight = d.found ? d.right : null;
    w3Hits = d.found ? (sliding ? 1 : w3Hits + 1) : 0;
    w3Misses = d.found ? 0 : w3Misses + 1;
    if (w3Hits >= W3_HITS_TO_SWITCH) w3Seen = true;
    if (w3Misses >= W3_MISSES_TO_RETURN) { w3Seen = false; w3Box = null; w3Dismissed = false; }

    let boxChanged = false;
    if (d.found && w3Hits >= W3_HITS_TO_SWITCH) {
      const r3 = regions[3] || { y: 0, h: 0.411 };
      // Exactly the popup; the gift line under it is added separately (w3Pieces).
      // While one popup is showing, the box only grows (widest edges seen so far):
      // a popup doesn't shrink on screen, but a dark frame at its edge can make
      // one check see it narrower, which made the crop jump in and out.
      let left = d.left, right = d.right;
      if (w3Box) { left = Math.min(left, w3Box.x); right = Math.max(right, w3Box.x + w3Box.w); }
      const nb = { x: left, y: r3.y, w: right - left, h: r3.h };
      boxChanged = !w3Box || Math.abs(nb.x - w3Box.x) > 0.002 || Math.abs(nb.w - w3Box.w) > 0.002;
      if (boxChanged) w3Box = nb;
    }
    w3Status = d.found
      ? `Window 3 ${w3Seen ? 'detected' : 'appearing'}: x ${d.left.toFixed(3)} to ${d.right.toFixed(3)}`
      : d.paused ? 'Popup check paused: Window 2 is showing a vertical video that fills it'
      : `Window 3 not detected (${Math.round(d.frac * 100)}% of window 2's top bar covered)`;

    // Full stream: with Auto play on it has its own setting (default on), else the normal one.
    const autoFull = autoPlayOn() ? regions.autoSwitchPlay !== false : auto0;
    const from0 = ((active === 0 && autoFull) || (active === BOTH && autoBoth)) && !cal && !showGuides; // not while drawing/checking boxes
    if (w3Seen && !w3Dismissed && ((active === 2 && auto2) || (active === 1 && auto1) || from0)) {
      autoSwitched = active; active = 3; viewIsAuto = true; applyZoom();
    } else if (active === 3 && autoSwitched !== null && !w3Seen) {
      active = autoSwitched; autoSwitched = null; viewIsAuto = true; applyZoom();
    } else if (boxChanged && (active === 3 || showGuides)) {
      applyZoom(); // popup changed size while we're showing it
    } else if (wasSeen !== w3Seen || boxChanged) {
      updatePopup();
    }
    updateButtons();
  }

  // ---- Auto play: zoom whichever of Window 1 / 2 is playing ----
  // Compare each window's picture with the previous check. Frozen/paused video
  // repeats the same frame, so almost no pixels change; playing video changes
  // plenty. Only one playing -> zoom it; both or neither -> full stream.
  const MOTION_W = 64, MOTION_H = 36;
  const MOTION_PIXEL_DELTA = 8;     // luma change that counts as "this pixel changed"
  const MOTION_FRACTION = 0.01;     // >1% of pixels changed = moving this check
  // Switch delay (menu "Switch delay": Short / Medium / Long; checks run every 0.4 s):
  //   hits   = checks of movement to call a window playing
  //   misses = checks of stillness to call it frozen
  //   leave  = checks the new view must stay wanted before leaving a zoomed view
  const SPEEDS = {
    quick:  { hits: 1, misses: 3, leave: 4,  label: 'Short' },   // ~0.4 s in, ~1.6 s out
    normal: { hits: 2, misses: 5, leave: 8,  label: 'Medium' },  // ~0.8 s in, ~3 s out
    steady: { hits: 4, misses: 8, leave: 15, label: 'Long' },  // ~1.6 s in, ~6 s out
  };
  const SPEED_ORDER = ['quick', 'normal', 'steady'];
  const speed = () => SPEEDS[regions?.playSpeed] || SPEEDS.quick;
  const DOMINANCE = 4;              // both "moving" but one changes 4x more...
  const FLICKER_MAX = 0.03;         // ...AND the weaker one averages under 3%: it's just flicker
                                    // (a calm but real video was seen at ~16%, flicker ~1-3%)
  let leaveWant = null, leaveCount = 0;
  const mprobe = document.createElement('canvas');
  mprobe.width = MOTION_W; mprobe.height = MOTION_H;
  const mctx = mprobe.getContext('2d', { willReadFrequently: true });
  const motion = { 1: { prev: null, key: '', frac: 0, hits: 0, misses: 0, moving: false },
                   2: { prev: null, key: '', frac: 0, hits: 0, misses: 0, moving: false } };

  // Window area to watch; skip the part the top-right popup covers (it moves).
  function motionRegion(n) {
    const r = R(n);
    const p = w3Seen && w3Box;
    if (!p || p.x >= r.x + r.w || p.x + p.w <= r.x) return r;
    const top = Math.max(r.y, p.y + p.h);
    return top < r.y + r.h - 0.05 ? { ...r, y: top, h: r.y + r.h - top } : r;
  }

  function updateMotion(n) {
    const m = motion[n], r = motionRegion(n);
    const vw = video.videoWidth, vh = video.videoHeight;
    mctx.drawImage(video, r.x * vw, r.y * vh, r.w * vw, r.h * vh, 0, 0, MOTION_W, MOTION_H);
    const px = mctx.getImageData(0, 0, MOTION_W, MOTION_H).data; // throws if cross-origin
    const cur = new Float32Array(MOTION_W * MOTION_H);
    for (let i = 0; i < cur.length; i++) cur[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
    const key = [r.x, r.y, r.w, r.h].map((v) => v.toFixed(3)).join();
    if (m.prev && m.key === key) {
      let changed = 0;
      for (let i = 0; i < cur.length; i++) if (Math.abs(cur[i] - m.prev[i]) > MOTION_PIXEL_DELTA) changed++;
      m.frac = changed / cur.length;
      m.ema = (m.ema || 0) * 0.6 + m.frac * 0.4;   // ~2 s smoothing
      const moved = m.frac > MOTION_FRACTION;
      m.hits = moved ? m.hits + 1 : 0;
      m.misses = moved ? 0 : m.misses + 1;
      if (m.hits >= speed().hits) m.moving = true;
      if (m.misses >= speed().misses) m.moving = false;
    }
    m.prev = cur; m.key = key;
  }

  // ---- Alt+D: live debug panel (what the auto features see) ----
  let dbgEl = null, dbgOn = false;
  function renderDebug() {
    if (!dbgOn || !host) { dbgEl?.remove(); dbgEl = null; return; }
    if (!dbgEl) { dbgEl = document.createElement('pre'); dbgEl.className = 'tsz-debug'; host.appendChild(dbgEl); }
    const f = (x) => (x * 100).toFixed(1).padStart(5) + '%';
    const m = (n) => { const o = motion[n]; return `W${n}  change ${f(o.frac || 0)}  avg ${f(o.ema || 0)}  ` +
      `hits ${o.hits} still ${o.misses}  -> ${o.moving ? 'PLAYING' : 'frozen'}`; };
    const fr = autoLayout?.frames;
    const views = { 0: 'full stream', 1: 'Window 1', 2: 'Window 2', 3: 'Window 3', [BOTH]: '1 + 2' };
    dbgEl.textContent = [
      `Twitch Sub-Window Zoom ${chrome.runtime.getManifest().version}   (Alt+D to hide)`,
      `layout ${layoutOK ? 'FOUND' : 'not found'}` + (fr ? `  W1 x ${fr[0].x0.toFixed(3)}-${fr[0].x1.toFixed(3)}  W2 x ${fr[1].x0.toFixed(3)}-${fr[1].x1.toFixed(3)}  y ${fr[0].top.toFixed(3)}-${fr[0].bot.toFixed(3)}` : ''),
      `Auto play ${regions.autoPlay === false ? 'OFF' : 'on'}  state ${lastPlayState ?? '-'}  view ${views[active] ?? active}${viewIsAuto ? ' (auto)' : ''}` +
        (playHold !== null ? `  held by you at ${playHold}` : '') + (leaveWant !== null ? `  leaving for ${views[leaveWant]} ${leaveCount}/${speed().leave}` : ''),
      'shapes  ' + [1, 2].map((n) => { const sh = autoLayout?.['shape' + n];
        return `W${n} ${sh?.mode || 'wide'}` + (sh?.mode === 'pillar' ? ` ${sh.x0.toFixed(3)}-${sh.x1.toFixed(3)}` : sh?.mode === 'letter' ? ` y ${sh.y0.toFixed(3)}-${sh.y1.toFixed(3)}` : ''); }).join('  '),
      m(1), m(2),
      `popup ${w3Seen ? 'SEEN' : 'no'}` + (w3Seen && w3Box ? `  box x ${w3Box.x.toFixed(3)}-${(w3Box.x + w3Box.w).toFixed(3)} y ${w3Box.y.toFixed(3)}-${(w3Box.y + w3Box.h).toFixed(3)}` : '') + `  ${w3Status || ''}`,
      `votes ${voteStatus || '-'}`,
    ].join('\n');
  }

  function autoPlayCheck() {
    if (!host || !regions || regions.autoPlay === false || !video?.videoWidth) return;
    if (!R(1) || !R(2)) return;
    if (!layoutOK) {
      playStatus = 'Contest layout not on screen, so Auto play is waiting';
      updateButtons();
      return;
    }
    try { updateMotion(1); updateMotion(2); }
    catch (e) { playStatus = 'Cannot read video pixels on this page'; updateButtons(); return; }
    if (!layoutSettled()) {   // windows moving: their pixels change because they move, not play
      for (const n of [1, 2]) Object.assign(motion[n], { hits: 0, moving: false });
      playStatus = 'Windows moving: Auto play waits for them to settle';
      updateButtons();
      return;
    }
    let m1 = motion[1].moving, m2 = motion[2].moving;
    if (m1 && m2) {   // compression flicker / small overlays make a frozen window "move" a little
      const e1 = motion[1].ema || 0, e2 = motion[2].ema || 0;
      if (e2 < FLICKER_MAX && e1 > DOMINANCE * e2) m2 = false;
      else if (e1 < FLICKER_MAX && e2 > DOMINANCE * e1) m1 = false;
    }
    const voting = votingOn();
    lastPlayState = `${+m1}${+m2}`;
    const pct = (n) => (motion[n].frac * 100).toFixed(1) + '%';
    playStatus = `Window 1 ${m1 ? 'playing' : 'frozen'} (${pct(1)} changing), ` +
                 `Window 2 ${m2 ? 'playing' : 'frozen'} (${pct(2)} changing)` +
                 (voting ? ' - voting open, so no zooming in' : '') +
                 (playHold !== null ? ' - paused: you picked a view' : '');
    updateButtons();
    if (cal || showGuides) return;
    if (playHold !== null) {
      if (lastPlayState === playHold) return; // keep the user's choice until things change
      playHold = null;
    }
    // Voting open (this pair's votes are past 0 - 0): both clips loop side by
    // side, and their motion flickers, so ignore it and stay on the full
    // stream (or 1 + 2 with that option on) until the next pair comes up.
    // Both playing: full stream, or 1 + 2 if that option is on. Neither: full stream.
    // "1 + 2 instead of full stream": 1 + 2 wherever the full stream would be.
    const home = regions.homeBoth === true ? BOTH : 0;
    const both = regions.playBoth === true ? BOTH : home;
    const want = voting ? both : m1 && !m2 ? 1 : m2 && !m1 ? 2 : m1 && m2 ? both : home;
    const current = active === 3 && autoSwitched !== null ? autoSwitched : active;
    if (current === want) { leaveWant = null; leaveCount = 0; return; }
    // "Keep zoom on pause": neither clip playing -> stay on the current view
    // until one starts again (instead of going to the full stream).
    if (want === home && !m1 && !m2 && current !== home && regions.pauseKeep === true) { leaveWant = null; leaveCount = 0; return; }
    // Zooming in is quick; leaving a zoomed window waits until the new choice
    // has held for ~3 s, so a quiet moment or a blip in the other window
    // doesn't throw you out of a video that's still playing.
    if ((current === 1 || current === 2 || current === BOTH) && want !== current) {
      if (leaveWant !== want) { leaveWant = want; leaveCount = 0; }
      if (++leaveCount < speed().leave) return;
    }
    leaveWant = null; leaveCount = 0;
    if (active === 3 && autoSwitched !== null) { autoSwitched = want; return; } // go there when the popup leaves
    active = want; viewIsAuto = true; applyZoom();
  }

  // ---- "1 + 2": Window 1 left, Window 2 right, each as big as fits ----
  // One <video> can only be zoomed to one spot, so we hide it and draw both
  // windows onto a canvas every frame. The canvas sits right after the video
  // in the page so Twitch's controls and our overlays stay on top of it.
  function updateBoth() {
    cancelAnimationFrame(bothRaf);
    const show = video?.videoWidth &&
      ((active === BOTH && R(1) && R(2)) || (active === 3 && regionFor(3)));
    if (!show) { bothCanvas?.remove(); bothCanvas = null; return; }
    if (!bothCanvas) {
      bothCanvas = document.createElement('canvas');
      bothCanvas.className = 'tsz-both';
      video.insertAdjacentElement('afterend', bothCanvas);
    }
    const vw = video.videoWidth, vh = video.videoHeight;
    const pr = visibleBox();
    const op = (bothCanvas.offsetParent || host).getBoundingClientRect();
    Object.assign(bothCanvas.style, {
      left: pr.left - op.left + 'px', top: pr.top - op.top + 'px',
      width: pr.width + 'px', height: pr.height + 'px',
    });
    const dpr = window.devicePixelRatio || 1;
    const CW = Math.round(pr.width * dpr), CH = Math.round(pr.height * dpr);
    bothCanvas.width = CW; bothCanvas.height = CH;
    const { src, dst, namesHere } = canvasLayout(active, CW, CH, dpr);
    bothDst = active === BOTH ? dst : [];
    const ctx = bothCanvas.getContext('2d');
    const draw = () => {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, CW, CH);
      src.forEach((s, i) => ctx.drawImage(video, s.sx, s.sy, s.sw, s.sh, dst[i].x, dst[i].y, dst[i].w, dst[i].h));
      if (namesHere) dst.forEach((d, i) => {   // contestant name centred above each window
        const c = nameCache[i + 1];
        if (!c || !c.fresh) return;
        // as tall as 16% of the window, but no taller than the space above it
        // and no wider than the window itself
        const ratio = c.width / c.height;
        const nh = Math.max(8, Math.min(d.h * 0.16, d.y - 14 * dpr, (d.w * 0.95) / ratio)), nw = nh * ratio;
        ctx.drawImage(c, d.x + d.w / 2 - nw / 2, Math.max(0, d.y - nh - 8 * dpr), nw, nh);
      });
      bothRaf = requestAnimationFrame(draw);
    };
    draw();
  }

  // Where the canvas views draw from (video px) and to (canvas px, CW x CH).
  function canvasLayout(view, CW, CH, dpr) {
    const vw = video.videoWidth, vh = video.videoHeight;
    let src, dst;
    const namesHere = view === BOTH && regions.namesOn !== false && layoutOK;
    if (view === 3) {
      // Window 3: popup + gift line stacked, as big as fits.
      src = w3Pieces(regionFor(3)).map((r) => toSrc(r, vw, vh));
      const Wt = Math.max(...src.map((s) => s.sw)), Ht = src.reduce((a, s) => a + s.sh, 0);
      dst = stackLayout(src, Math.min(CW / Wt, CH / Ht), CW, CH);
    } else {
      // 1 + 2: fit each window into half the width (minus a small gap), same scale for both.
      // With names on, keep a strip at the top free for them (tall vertical
      // videos would otherwise fill the whole height and leave no room).
      src = [R(1), R(2)].map((r) => toSrc(r, vw, vh));
      const gap = 8 * dpr, halfW = (CW - gap) / 2;
      const top = namesHere ? Math.round(CH * 0.09) : 0, availH = CH - top;
      const k = Math.min(...src.map((s) => Math.min(halfW / s.sw, availH / s.sh)));
      dst = src.map((s, i) => {
        const w = s.sw * k, h = s.sh * k;
        const x = i === 0 ? halfW - w : halfW + gap;   // hug the centre gap
        return { x, y: top + (availH - h) / 2, w, h };
      });
    }
    return { src, dst, namesHere };
  }

  // ---- Transitions between views (toolbar "Transition": Zoom / Fade / Off) ----
  // Every view is a list of pieces: a rectangle of the video (s, video px)
  // drawn at a rectangle of the player (d, fractions of the player box).
  // During a view change a canvas over the player draws both views:
  //   Zoom: pieces fly from where they are in the old view to where they are
  //         in the new one (1 + 2 and Window 3 too), and what isn't in the
  //         new view fades to black.
  //   Fade: the new view fades in over the old one.
  const TRANSITIONS = { zoom: 'Zoom', fade: 'Fade', off: 'Off' };
  const TRANSITION_ORDER = ['zoom', 'fade', 'off'];
  const transitionMode = () => (regions && regions.transition in TRANSITIONS ? regions.transition : 'zoom');
  const TRANS_MS = { zoom: 380, fade: 300 };
  let lastView = 0, lastPieces = null, trans = null;

  function viewPieces(view) {
    if (!video?.videoWidth || !host) return null;
    const vw = video.videoWidth, vh = video.videoHeight;
    const pr = visibleBox();
    if (view === BOTH || view === 3) {
      if (view === BOTH ? !(R(1) && R(2)) : !regionFor(3)) return null;
      const { src, dst } = canvasLayout(view, pr.width, pr.height, 1);
      return src.map((s, i) => ({ s, d: { x: dst[i].x / pr.width, y: dst[i].y / pr.height, w: dst[i].w / pr.width, h: dst[i].h / pr.height } }));
    }
    if (view === 0) {
      const vr = video.getBoundingClientRect();
      if (!vr.width) return null;
      const c = contentBox(vr.width, vr.height);
      return [{ s: { sx: 0, sy: 0, sw: vw, sh: vh },
        d: { x: (vr.left - pr.left + c.x) / pr.width, y: (vr.top - pr.top + c.y) / pr.height, w: c.w / pr.width, h: c.h / pr.height } }];
    }
    const r = regionFor(view);
    if (!r) return null;
    const s = toSrc(r, vw, vh);
    const k = Math.min(pr.width / s.sw, pr.height / s.sh);
    const w = s.sw * k, h = s.sh * k;
    return [{ s, d: { x: (pr.width - w) / 2 / pr.width, y: (pr.height - h) / 2 / pr.height, w: w / pr.width, h: h / pr.height } }];
  }

  // Where a piece of video would sit in another view: use that view's piece
  // nearest to it (same scale and offset), so off-screen windows slide in.
  function placeIn(pieces, s) {
    const cx = s.sx + s.sw / 2, cy = s.sy + s.sh / 2;
    const dist = (p) => {
      const inX = cx >= p.s.sx && cx <= p.s.sx + p.s.sw, inY = cy >= p.s.sy && cy <= p.s.sy + p.s.sh;
      return inX && inY ? 0 : Math.hypot(cx - (p.s.sx + p.s.sw / 2), cy - (p.s.sy + p.s.sh / 2));
    };
    const p = pieces.reduce((a, b) => (dist(b) < dist(a) ? b : a));
    const kx = p.d.w / p.s.sw, ky = p.d.h / p.s.sh;
    return { x: p.d.x + (s.sx - p.s.sx) * kx, y: p.d.y + (s.sy - p.s.sy) * ky, w: s.sw * kx, h: s.sh * ky };
  }
  const lerpRect = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  // The video area shown changed (not just the player size).
  const sourceMoved = (A, B) => A.length !== B.length || A.some((p, i) => {
    const q = B[i].s, tol = 0.01 * video.videoWidth;
    return Math.abs(p.s.sx - q.sx) > tol || Math.abs(p.s.sw - q.sw) > tol || Math.abs(p.s.sy - q.sy) > tol || Math.abs(p.s.sh - q.sh) > tol;
  });
  const zoomOf = (pieces) => Math.max(...pieces.map((p) => p.d.w / p.s.sw));

  function endTransition() {
    if (!trans) return;
    cancelAnimationFrame(trans.raf);
    clearTimeout(trans.timer);
    trans.canvas.remove();
    trans = null;
    host?.classList.remove('tsz-anim');
  }

  function startTransition(fromP, toP) {
    endTransition();
    const mode = transitionMode();
    const canvas = document.createElement('canvas');
    canvas.className = 'tsz-both tsz-trans';
    (bothCanvas || video).insertAdjacentElement('afterend', canvas);
    host.classList.add('tsz-anim');
    trans = { canvas, fromP, toP, mode, t0: performance.now(), raf: 0,
              zoomIn: zoomOf(toP) >= zoomOf(fromP) * 0.999 };
    // Safety net: if the browser stops animation frames (background or
    // covered window), don't leave the transition canvas over the view.
    trans.timer = setTimeout(() => { if (trans?.canvas === canvas) endTransition(); }, TRANS_MS[mode] + 250);
    const ctx = canvas.getContext('2d');
    const frame = () => {
      if (!trans || trans.canvas !== canvas || !video?.videoWidth) { endTransition(); return; }
      const t = Math.min(1, (performance.now() - trans.t0) / TRANS_MS[mode]);
      const e = ease(t);
      const pr = visibleBox();
      const op = (canvas.offsetParent || host).getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const CW = Math.round(pr.width * dpr), CH = Math.round(pr.height * dpr);
      Object.assign(canvas.style, { left: pr.left - op.left + 'px', top: pr.top - op.top + 'px', width: pr.width + 'px', height: pr.height + 'px' });
      if (canvas.width !== CW || canvas.height !== CH) { canvas.width = CW; canvas.height = CH; }
      const put = (p, r, a = 1) => {
        if (a <= 0) return;
        ctx.globalAlpha = Math.min(1, a);
        ctx.drawImage(video, p.s.sx, p.s.sy, p.s.sw, p.s.sh, r.x * CW, r.y * CH, r.w * CW, r.h * CH);
      };
      const dim = (a) => { if (a > 0) { ctx.globalAlpha = Math.min(1, a); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, CW, CH); } };
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, CW, CH);
      const A = trans.fromP, B = trans.toP;
      if (mode === 'fade') {
        A.forEach((p) => put(p, p.d));
        B.forEach((p) => put(p, p.d, e));
      } else if (trans.zoomIn) {
        // Zooming in: the old view grows / slides away and darkens; the new
        // pieces come from where they were in the old view, on top.
        A.forEach((p) => put(p, lerpRect(p.d, placeIn(B, p.s), e)));
        dim(e);
        B.forEach((p) => put(p, lerpRect(placeIn(A, p.s), p.d, e)));
      } else {
        // Zooming out: the new view shrinks into place and lightens; the old
        // pieces go to where they are in the new view, on top.
        B.forEach((p) => put(p, lerpRect(placeIn(A, p.s), p.d, e)));
        dim(1 - e);
        A.forEach((p) => put(p, lerpRect(p.d, placeIn(B, p.s), e)));
      }
      ctx.globalAlpha = 1;
      if (t >= 1) { endTransition(); return; }
      trans.raf = requestAnimationFrame(frame);
    };
    frame();
  }

  // ---- Popup overlay: live copy of Window 3 in the top-right corner while ----
  // ---- zoomed on another window, same share of the screen as on stream.   ----
  function updatePopup() {
    if (!popupCanvas) return;
    cancelAnimationFrame(popupRaf);
    const r = w3Box;
    const show = !!(regions.popupOn !== false && w3Seen && r && active && active !== 3 && video.videoWidth);
    popupCanvas.hidden = !show;
    if (!show) { updatePip(); return; }

    const vw = video.videoWidth, vh = video.videoHeight;
    const src = w3Pieces(r).map((p) => toSrc(p, vw, vh));
    const pr = visibleBox(), hr = host.getBoundingClientRect();
    const k = Math.min(pr.width / vw, pr.height / vh); // the whole stream's scale on this screen
    const w = Math.max(...src.map((s) => s.sw)) * k, h = src.reduce((a, s) => a + s.sh, 0) * k;
    Object.assign(popupCanvas.style, {
      width: w + 'px', height: h + 'px',
      left: pr.left - hr.left + pr.width - w + 'px',
      top: pr.top - hr.top + 'px',
    });
    const dpr = window.devicePixelRatio || 1;
    popupCanvas.width = Math.round(w * dpr);
    popupCanvas.height = Math.round(h * dpr);
    const ctx = popupCanvas.getContext('2d');
    const dst = stackLayout(src, k * dpr, popupCanvas.width, popupCanvas.height);
    const draw = () => {
      ctx.clearRect(0, 0, popupCanvas.width, popupCanvas.height);
      src.forEach((s, i) => ctx.drawImage(video, s.sx, s.sy, s.sw, s.sh, dst[i].x, dst[i].y, dst[i].w, dst[i].h));
      popupRaf = requestAnimationFrame(draw);
    };
    draw();
    updatePip();   // the mini view sits under the popup copy
  }

  // Picking a view only goes fullscreen with the "Go fullscreen" option on
  // (off by default); Shift-click does the opposite of the option.
  const pickFs = () => regions?.pickFs === true;
  async function select(n, { shift = false } = {}) {
    if (cal) endCalibrate();
    let fullscreen = pickFs() !== shift;
    hideHover();
    // Switching between zoomed views keeps whatever size you're watching at.
    if (active !== 0 && !document.fullscreenElement && !shift) fullscreen = false;
    active = (n === active) ? 0 : n;
    autoSwitched = null;
    w3Dismissed = w3Seen; playHold = lastPlayState; fromBoth = false; viewIsAuto = false;
    applyZoom();
    if (active && fullscreen && !document.fullscreenElement) {
      // Use Twitch's own fullscreen button so its player layout resizes
      // properly (fullscreening our host element left the inner containers
      // at their old size, so the zoom sat at the top and got clipped).
      const twitchFs = host.querySelector('button[data-a-target="player-fullscreen-button"]') ||
                       document.querySelector('button[data-a-target="player-fullscreen-button"]') ||
                       host.querySelector('button[aria-label="Enter fullscreen"]');   // crump.gg
      weEnteredFs = true;
      if (twitchFs) {
        twitchFs.click();
      } else {
        try { await host.requestFullscreen(); }
        catch (e) { weEnteredFs = false; /* zoom still applies */ }
      }
    }
  }

  // The Auto stream->3 button has two saved settings: one for the full stream
  // (default off) and one for 1 + 2 mode (default on). While in 1 + 2 the
  // button shows and changes the 1 + 2 one.
  const inBoth = () => active === BOTH || (active === 3 && autoSwitched === BOTH);
  // ...and a third for the full stream while Auto play is on (default on).
  const autoPlayOn = () => regions.autoPlay !== false;
  const autoStreamShown = () => inBoth() ? regions.autoSwitchBoth !== false
    : autoPlayOn() ? regions.autoSwitchPlay !== false
    : regions.autoSwitch0 === true;

  const setTitle = (el, t) => { if (el.title !== t) el.title = t; };
  function updateButtons() {
    if (!bar) return;
    bar.querySelectorAll('[data-win]').forEach((b) =>
      b.classList.toggle('tsz-on', Number(b.dataset.win) === active));
    const vb = bar.querySelector('[data-act="meter"]');
    if (vb) {
      vb.classList.toggle('tsz-on', regions.meterOn !== false);
      setTitle(vb, 'Show the two vote numbers while zoomed. ' + (voteStatus || ''));
    }
    bar.querySelector('[data-act="streamer"]')?.classList.toggle('tsz-on', regions.streamerOn !== false);
    bar.querySelector('[data-act="names"]')?.classList.toggle('tsz-on', regions.namesOn !== false);
    bar.querySelector('[data-act="popup"]')?.classList.toggle('tsz-on', regions.popupOn !== false);
    const ap = bar.querySelector('[data-act="autoplay"]');
    if (ap) {
      const on = regions.autoPlay !== false;
      ap.classList.toggle('tsz-on', on);
      setTitle(ap, 'Zoom whichever of Window 1 / 2 is playing; ' +
        (regions.homeBoth === true || regions.playBoth === true ? '1 + 2 when both are; ' : 'full stream when both are; ') +
        (regions.pauseKeep === true ? 'stays put when neither is. ' : regions.homeBoth === true ? '1 + 2 when neither is. ' : 'full stream when neither is. ') +
        'Picking a view yourself pauses it until that changes. ' + (on ? playStatus || 'Checking...' : 'Off'));
    }
    const apOff = regions.autoPlay === false;
    const sw = (act, on, dis = false) => {
      const b = bar.querySelector(`[data-act="${act}"]:not([data-v])`);
      if (b) { b.classList.toggle('tsz-on', !!on); b.disabled = dis; }
    };
    const use12 = regions.homeBoth === true ? 'always' : regions.playBoth === true ? 'both' : 'off';
    bar.querySelectorAll('[data-act="use12"][data-v]').forEach((b) => {
      b.classList.toggle('tsz-on', b.dataset.v === use12);
      b.disabled = apOff;
    });
    sw('pausekeep', regions.pauseKeep === true, apOff);
    sw('pip', regions.pipOn !== false);
    sw('flash', regions.flashOn !== false);
    sw('pickfs', pickFs());
    if (hoverBtns) for (const k of ['1', '2']) {
      hoverBtns[k].textContent = pickFs() ? '⛶ Fullscreen' : '⛶ Zoom';
      setTitle(hoverBtns[k], (pickFs() ? 'Fullscreen window ' : 'Zoom window ') + k);
    }
    const wt = (n, t) => { const b = bar.querySelector(`[data-win="${n}"]`); if (b) setTitle(b, t + (pickFs() ? ' Shift-click: without fullscreen' : ' Shift-click: also go fullscreen')); };
    wt(1, 'Window 1 (Alt+1).'); wt(2, 'Window 2 (Alt+2).'); wt(3, 'Window 3: the popup (Alt+3).'); wt(BOTH, '1 + 2: both windows side by side (Alt+4).');
    sw('score', scoreOpen);
    sw('menu', host?.classList.contains('tsz-menu-open'));
    sw('guides', showGuides);
    const curSpeed = regions.playSpeed in SPEEDS ? regions.playSpeed : 'quick';
    bar.querySelectorAll('[data-act="playspeed"][data-v]').forEach((b) => {
      b.classList.toggle('tsz-on', b.dataset.v === curSpeed);
      b.disabled = apOff;
    });
    bar.querySelectorAll('[data-act="transition"][data-v]').forEach((b) => b.classList.toggle('tsz-on', b.dataset.v === transitionMode()));
    bar.querySelector('.tsz-mh .tsz-dot')?.classList.toggle('tsz-dot-seen', w3Seen);
    const fullOn = autoPlayOn() ? regions.autoSwitchPlay !== false : regions.autoSwitch0 === true;
    [['auto3', 'zoomed on Window 2', regions.autoSwitch2 === true],
     ['auto13', 'zoomed on Window 1', regions.autoSwitch1 === true],
     ['w3full', autoPlayOn() ? 'on the full stream (Auto play on)' : 'on the full stream', fullOn],
     ['w3both', 'in 1 + 2', regions.autoSwitchBoth !== false]]
      .forEach(([act, from, on]) => {
        const btn = bar.querySelector(`[data-act="${act}"]`);
        if (!btn) return;
        btn.classList.toggle('tsz-on', on);
        setTitle(btn, `When ${from}, switch to Window 3 when a popup appears (and back when it leaves). ` +
          (!on ? 'Off' : w3Error || w3Status || 'Checking...'));
      });
  }

  // ---- Calibration: drag a box over the video to define window N ----
  const calLabel = (n) => n === 'num1' ? 'the LEFT vote number'
    : n === 'num2' ? 'the RIGHT vote number'
    : n === 'streamer' ? 'the streamer' : 'window ' + n;

  // `next`: calibrate another region straight after this one (used for num1 -> num2).
  function startCalibrate(n, next) {
    active = 0;
    applyZoom();
    cal = document.createElement('div');
    cal.className = 'tsz-cal';
    cal.innerHTML = `<div class="tsz-cal-hint">Drag a box around ${calLabel(n)} &middot; Esc to cancel</div>`;
    const box = document.createElement('div');
    box.className = 'tsz-cal-box';
    box.hidden = true;
    cal.appendChild(box);
    host.appendChild(cal);

    let start = null;
    const hr = () => host.getBoundingClientRect();
    swallow(cal);
    cal.addEventListener('pointerdown', (e) => {
      start = { x: e.clientX, y: e.clientY };
      cal.setPointerCapture(e.pointerId);
      box.hidden = false;
      draw(e);
    });
    cal.addEventListener('pointermove', (e) => start && draw(e));
    cal.addEventListener('pointerup', (e) => {
      if (!start) return;
      const vr = video.getBoundingClientRect();
      const c = contentBox(vr.width, vr.height);
      const clamp = (v) => Math.min(1, Math.max(0, v));
      const x1 = clamp((Math.min(start.x, e.clientX) - vr.left - c.x) / c.w);
      const y1 = clamp((Math.min(start.y, e.clientY) - vr.top - c.y) / c.h);
      const x2 = clamp((Math.max(start.x, e.clientX) - vr.left - c.x) / c.w);
      const y2 = clamp((Math.max(start.y, e.clientY) - vr.top - c.y) / c.h);
      start = null;
      if (x2 - x1 < 0.01 || y2 - y1 < 0.01) { box.hidden = true; return; } // too small, retry
      regions[n] = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      regions.custom = { ...regions.custom, [n]: true };
      saveRegions();
      endCalibrate();
      applyZoom(); // refresh outlines
      if (next) startCalibrate(next);
    });
    function draw(e) {
      const r = hr();
      box.style.left = Math.min(start.x, e.clientX) - r.left + 'px';
      box.style.top = Math.min(start.y, e.clientY) - r.top + 'px';
      box.style.width = Math.abs(e.clientX - start.x) + 'px';
      box.style.height = Math.abs(e.clientY - start.y) + 'px';
    }
  }
  function endCalibrate() { cal?.remove(); cal = null; }

  // Stop Twitch's player from treating our clicks as pause / fullscreen toggles.
  function swallow(el) {
    ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']
      .forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
  }

  const AUTO_KEYS = { auto03: 'autoSwitch0', auto13: 'autoSwitch1', auto3: 'autoSwitch2' };

  // ---- Toolbar icons (line drawings, coloured by the button text colour) ----
  const svg = (inner) => `<svg class="tsz-ic" viewBox="0 0 20 16" aria-hidden="true">${inner}</svg>`;
  const gearPath = (() => {
    let d = '';
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4, c = Math.cos(a), s_ = Math.sin(a);
      d += `M${(10 + 4.6 * c).toFixed(2)} ${(8 + 4.6 * s_).toFixed(2)}L${(10 + 6.6 * c).toFixed(2)} ${(8 + 6.6 * s_).toFixed(2)}`;
    }
    return d;
  })();
  const ICONS = {
    win: (n) => svg(`<rect x="1.5" y="1.5" width="17" height="13" rx="2.5"/><text x="10" y="12" text-anchor="middle">${n}</text>`),
    both: svg('<rect x="1" y="3" width="8" height="10" rx="1.5"/><rect x="11" y="3" width="8" height="10" rx="1.5"/>'),
    full: svg('<rect x="1.5" y="1.5" width="17" height="13" rx="2.5"/><rect class="f" x="4" y="5" width="5" height="4" rx=".8"/><rect class="f" x="11" y="5" width="5" height="4" rx=".8"/>'),
    auto: svg('<circle cx="10" cy="8" r="6.5"/><path class="f" d="M8.4 5.1L13 8l-4.6 2.9z"/>'),
    trophy: svg('<path d="M6 2h8v4.5a4 4 0 0 1-8 0z"/><path d="M6 3.5H3.5c0 2 1 3.2 2.8 3.4M14 3.5h2.5c0 2-1 3.2-2.8 3.4M10 10.5v2.5M7 14.5h6"/>'),
    gear: svg(`<circle cx="10" cy="8" r="3.6" stroke-width="2"/><circle cx="10" cy="8" r="1.2"/><path d="${gearPath}" stroke-width="2.4"/>`),
    votes: svg('<path d="M5 14V8M10 14V2.5M15 14V6" stroke-width="2.6"/>'),
    tag: svg('<path d="M2.5 2.5h6.8l8.2 6.7-5.3 5.3-8.4-6.6z"/><circle cx="6.3" cy="5.6" r="1.1"/>'),
    person: svg('<circle cx="10" cy="5" r="3"/><path d="M4 15c0-3.3 2.7-5.2 6-5.2s6 1.9 6 5.2"/>'),
    popup: svg('<rect x="1.5" y="1.5" width="17" height="13" rx="2.5"/><rect class="f" x="11" y="3.5" width="5.5" height="4" rx=".8"/>'),
    pip: svg('<rect x="1.5" y="1.5" width="17" height="13" rx="2.5"/><rect class="f" x="11" y="8.5" width="5.5" height="4" rx=".8"/>'),
    spark: svg('<path d="M10 1.5l1.9 4.6 4.6 1.9-4.6 1.9L10 14.5l-1.9-4.6L3.5 8l4.6-1.9z"/>'),
    pause: svg('<path d="M7.5 3.5v9M12.5 3.5v9" stroke-width="2.4"/>'),
    speed: svg('<path d="M3 13a7 7 0 1 1 14 0"/><path d="M10 13l3.6-4.4" stroke-width="2"/>'),
    zoom: svg('<rect x="6" y="5" width="8" height="6" rx="1"/><path d="M1.5 5V1.5H5M18.5 11v3.5H15M1.5 11v3.5H5M18.5 5V1.5H15"/>'),
    help: svg('<circle cx="10" cy="8" r="6.5"/><text x="10" y="11.4" text-anchor="middle">?</text>'),
    copy: svg('<rect x="6" y="4" width="10" height="11" rx="1.5"/><path d="M4 12V2.5A1 1 0 0 1 5 1.5h7"/>'),
    trash: svg('<path d="M3.5 4.5h13M8 4.5V2.8h4v1.7M5.2 4.5l.9 10h7.8l.9-10M8.5 7.5v4.5M11.5 7.5v4.5"/>'),
    undo: svg('<path d="M5.2 9.5a5 5 0 1 0 1.3-4.6"/><path d="M6.6 1.8v3.4H3.2"/>'),
    keys: svg('<rect x="1.5" y="3" width="17" height="10" rx="2"/><path d="M5 6.5h1M9.5 6.5h1M14 6.5h1M6 10h8"/>'),
  };

  // The menu drops down inside the player: keep it within the player's height.
  function fitMenu() {
    const m = bar?.querySelector('.tsz-menu');
    if (!m || !host?.classList.contains('tsz-menu-open')) return;
    const hr = host.getBoundingClientRect(), mr = m.getBoundingClientRect();
    m.style.maxHeight = Math.max(140, Math.min(window.innerHeight, hr.bottom) - mr.top - 8) + 'px';
  }
  function closeMenu() {
    if (!host?.classList.contains('tsz-menu-open')) return;
    host.classList.remove('tsz-menu-open');
    updateButtons();
  }
  document.addEventListener('pointerdown', (e) => {   // click anywhere else closes the menu
    if (host?.classList.contains('tsz-menu-open') && bar && !bar.contains(e.target)) closeMenu();
  }, true);

  // ---- Mini view: the other window, small and live, while zoomed on 1 / 2 ----
  let pipCanvas = null, pipRaf = 0, pipFor = 0;
  function updatePip() {
    if (!pipCanvas) return;
    cancelAnimationFrame(pipRaf);
    const other = active === 1 ? 2 : active === 2 ? 1 : 0;
    const r = other && regionFor(other);
    const show = !!(r && regions.pipOn !== false && layoutOK && video?.videoWidth && !cal && !showGuides);
    pipCanvas.hidden = !show;
    pipFor = show ? other : 0;
    if (!show) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    const src = toSrc(r, vw, vh);
    const pr = visibleBox(), hr = host.getBoundingClientRect();
    let w = pr.width * 0.2, h = (w * src.sh) / src.sw;
    if (h > pr.height * 0.28) { h = pr.height * 0.28; w = (h * src.sw) / src.sh; }
    const minTop = (parseFloat(host.style.getPropertyValue('--tsz-top')) || 0) + 8;
    let top = Math.max(pr.top - hr.top + 12, minTop);
    if (popupCanvas && !popupCanvas.hidden) top = Math.max(top, popupCanvas.offsetTop + popupCanvas.offsetHeight + 10);
    Object.assign(pipCanvas.style, {
      width: w + 'px', height: h + 'px', top: top + 'px',
      left: pr.left - hr.left + pr.width - w - 12 + 'px',
    });
    pipCanvas.title = `Window ${other}: click to switch to it`;
    const dpr = window.devicePixelRatio || 1;
    pipCanvas.width = Math.round(w * dpr); pipCanvas.height = Math.round(h * dpr);
    const ctx = pipCanvas.getContext('2d');
    const draw = () => {
      ctx.drawImage(video, src.sx, src.sy, src.sw, src.sh, 0, 0, pipCanvas.width, pipCanvas.height);
      pipRaf = requestAnimationFrame(draw);
    };
    draw();
  }

  // ---- Name flash: the contestant's name, big, when a new one is zoomed ----
  let flashEl = null;
  const flashedSig = {};
  function nameFlash(n) {
    if (!flashEl || regions.flashOn === false || !layoutOK) return;
    const c = nameCache[n];
    if (!c || !c.fresh || !c.sig || flashedSig[n] === c.sig) return;   // once per contestant
    flashedSig[n] = c.sig;
    const pr = visibleBox(), hr = host.getBoundingClientRect();
    let h = Math.max(36, pr.height * 0.12), w = (h * c.width) / c.height;
    if (w > pr.width * 0.8) { w = pr.width * 0.8; h = (w * c.height) / c.width; }
    Object.assign(flashEl.style, {
      width: w + 'px', height: h + 'px',
      left: pr.left - hr.left + (pr.width - w) / 2 + 'px',
      top: pr.top - hr.top + (pr.height - h) / 2 + 'px',
    });
    const dpr = window.devicePixelRatio || 1;
    flashEl.width = Math.round(w * dpr); flashEl.height = Math.round(h * dpr);
    flashEl.getContext('2d').drawImage(c, 0, 0, flashEl.width, flashEl.height);
    flashEl.classList.remove('tsz-flash-go');
    void flashEl.offsetWidth;   // restart the animation
    flashEl.classList.add('tsz-flash-go');
  }

  // ---- Rounds: each matchup's names and final votes ----
  // A round is a pair of names (copied pictures). The vote numbers are read
  // all the time while the contest layout is up; a reading must repeat once
  // before it counts, and a round's total only goes up (the numbers reset to
  // 0 before the next pair's names appear). A new round ignores the previous
  // round's final numbers while they're still on screen.
  const rounds = [];
  let curRound = null, curSigs = [null, null], voteCand = null;
  let scoreEl = null, scoreOpen = false;
  const copyCanvas = (c) => { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0); return o; };

  // Rounds are saved per stream / VOD (its page address) for 12 hours, so
  // a reload doesn't lose them. Name pictures are kept as PNGs, and each
  // name's letter pattern as packed bits so a reloaded round still matches.
  let roundsKey = null, roundsLoading = false, saveTimer = 0, roundsStarted = null;
  const streamKey = () => 'rounds:' + location.hostname.replace(/^www\./, '') + location.pathname.toLowerCase().replace(/\/+$/, '');
  // Kept for 12 hours from the first saved round (no stream lasts that long,
  // and a VOD watched at any time of day keeps its list while it's watched).
  const ROUNDS_KEEP_MS = 12 * 3600 * 1000;
  function packSig(sig) {
    const b = new Uint8Array(Math.ceil(sig.length / 8));
    for (let i = 0; i < sig.length; i++) if (sig[i]) b[i >> 3] |= 1 << (i & 7);
    let str = '';
    for (let i = 0; i < b.length; i += 4096) str += String.fromCharCode(...b.subarray(i, i + 4096));
    return btoa(str);
  }
  function unpackSig(txt) {
    const str = atob(txt), sig = new Uint8Array(SIG_W * SIG_H);
    for (let i = 0; i < sig.length; i++) sig[i] = (str.charCodeAt(i >> 3) >> (i & 7)) & 1;
    return sig;
  }
  function imgToCanvas(url) {
    const c = document.createElement('canvas');
    const im = new Image();
    im.onload = () => { c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); renderScore(); };
    im.src = url;
    return c;
  }
  // Switch to this page's rounds (another VOD / channel has its own list).
  function useRoundsFor(key) {
    if (key === roundsKey) return;
    roundsKey = key;
    rounds.length = 0;
    curRound = null; curSigs = [null, null]; voteCand = null; roundsStarted = null;
    roundsLoading = true;
    chrome.storage.local.get(null).then((all) => {
      const now = Date.now(), old = Object.keys(all).filter((k) => k.startsWith('rounds:') && !(all[k]?.exp > now));
      if (old.length) chrome.storage.local.remove?.(old);
      const saved = all[key];
      if (roundsKey === key && saved?.exp > now && Array.isArray(saved.list)) {
        roundsStarted = saved.started || saved.exp - ROUNDS_KEEP_MS;
        for (const r of saved.list) {
          try {
            rounds.push({ sig1: unpackSig(r.s1), sig2: unpackSig(r.s2), img1: imgToCanvas(r.i1), img2: imgToCanvas(r.i2),
                          L: r.L, R: r.R, n: r.n, t0: r.t0, t1: r.t1, carry: null,
                          dw: r.dw && typeof r.dw === 'object' ? r.dw : { [r.L + ':' + r.R]: 1 } });
          } catch (e) { /* skip a damaged entry */ }
        }
        rounds.sort((a, b) => a.t0 - b.t0);
      }
    }).catch(() => {}).finally(() => { if (roundsKey === key) { roundsLoading = false; renderScore(); } });
  }
  // Wipe this stream's list (Rounds panel / More options).
  function clearRounds() {
    clearTimeout(saveTimer); saveTimer = 0;
    rounds.length = 0;
    curRound = null; curSigs = [null, null]; voteCand = null; roundsStarted = null;
    if (roundsKey) chrome.storage.local.remove?.(roundsKey);
    renderScore();
  }
  // Destructive buttons ask for a second click within 3 s.
  function confirmClick(btn, msg, act) {
    if (btn.dataset.armed) { delete btn.dataset.armed; delete btn.dataset.msg; act(); return; }
    btn.dataset.armed = '1'; btn.dataset.msg = msg;
    setTimeout(() => { delete btn.dataset.armed; if (btn.dataset.msg === msg) delete btn.dataset.msg; }, 3000);
  }
  function saveRounds() {   // at most every 2 s while votes keep changing
    if (saveTimer) return;
    const key = roundsKey;
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      if (!key || key !== roundsKey) return;
      const list = shownRounds().filter((r) => r.n > 0).map((r) => ({
        s1: packSig(r.sig1), s2: packSig(r.sig2), i1: r.img1.toDataURL('image/png'), i2: r.img2.toDataURL('image/png'),
        L: r.L, R: r.R, n: r.n, t0: r.t0, t1: r.t1, dw: topDwell(r.dw),
      }));
      if (!list.length) return;
      if (!roundsStarted) roundsStarted = Date.now();
      chrome.storage.local.set({ [key]: { started: roundsStarted, exp: roundsStarted + ROUNDS_KEEP_MS, list } }).catch(() => {});
    }, 2000);
  }

  let lastVoteT = null, voteHoldUntil = 0;
  function recordVotes(Ltext, Rtext) {
    useRoundsFor(streamKey());
    if (roundsLoading) return;
    // After a jump in the video (seek, VOD resume) the names on record are
    // from before it: wait 3 s for them to catch up.
    const vt = video.currentTime;
    if (lastVoteT !== null && Math.abs(vt - lastVoteT) > 5) { voteHoldUntil = performance.now() + 3000; voteCand = null; curSigs = [null, null]; }
    lastVoteT = vt;
    if (performance.now() < voteHoldUntil) return;
    const L = parseInt(String(Ltext).replace(/\D/g, ''), 10), Rv = parseInt(String(Rtext).replace(/\D/g, ''), 10);
    if (!Number.isFinite(L) || !Number.isFinite(Rv)) return;
    const c1 = nameCache[1], c2 = nameCache[2];
    if (!c1?.fresh || !c2?.fresh || !c1.sig || !c2.sig) return;
    const key = L + ':' + Rv;
    if (!voteCand || voteCand.key !== key) { voteCand = { key }; return; }   // must read the same twice
    const t = video.currentTime;
    if (c1.sig !== curSigs[0] || c2.sig !== curSigs[1]) {
      curSigs = [c1.sig, c2.sig];
      const prev = curRound;
      if (prev) { settleRound(prev, false); renderScore(); saveRounds(); }
      curRound = rounds.find((r) => sigDiff(r.sig1, c1.sig) <= 0.5 && sigDiff(r.sig2, c2.sig) <= 0.5) || null;
      if (!curRound) {
        curRound = { sig1: c1.sig, sig2: c2.sig, img1: copyCanvas(c1), img2: copyCanvas(c2), L: 0, R: 0, n: 0,
                     t0: t, t1: t, carry: prev ? prev.L + ':' + prev.R : null, dw: {} };
        rounds.push(curRound);
        rounds.sort((a, b) => a.t0 - b.t0);
      }
    }
    const r = curRound;
    if (key === r.carry && r.n === 0) return;   // last round's numbers still showing
    r.t1 = Math.max(r.t1, t);
    // How long each reading stays up (video seconds). Something walking in
    // front of the numbers, or a misread, only lasts a moment; the final
    // numbers stay up until the next pair, so the longest-shown reading wins
    // once the round is over (that also keeps the rare real vote reduction).
    r.dw = r.dw || {};
    if (r.lastKey && t - r.lastT > 0 && t - r.lastT < 3) r.dw[r.lastKey] = (r.dw[r.lastKey] || 0) + (t - r.lastT);
    if (!(key in r.dw)) r.dw[key] = 0;
    r.lastKey = key; r.lastT = t;
    if (key !== '0:0') r.n++;
    const was = r.L + ':' + r.R;
    settleRound(r, true);
    if (r.L + ':' + r.R !== was) { renderScore(); saveRounds(); }
  }
  // While its round is on: the newest reading, unless it's below the
  // longest-shown one (a dip: probably something in front of the numbers).
  // After: the longest-shown reading.
  function settleRound(r, live) {
    const keys = Object.keys(r.dw || {}).filter((k) => k !== '0:0');
    if (!keys.length) return;
    let best = keys[0];
    for (const k of keys) if (r.dw[k] > r.dw[best]) best = k;
    const tot = (k) => k.split(':').reduce((a, b) => a + Number(b), 0);
    const pick = live && r.lastKey && r.lastKey !== '0:0' && tot(r.lastKey) >= tot(best) ? r.lastKey : best;
    [r.L, r.R] = pick.split(':').map(Number);
  }
  // Saved: just the readings that matter (the longest-shown ones).
  function topDwell(dw) {
    const out = {};
    Object.entries(dw || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([k, v]) => { out[k] = Math.round(v * 10) / 10; });
    return out;
  }
  // Voting has started for the pair on screen: their round is past 0 - 0, the
  // numbers are still being read, and the names haven't changed since.
  // A brief dropout (unsure reading, someone walking past the names) keeps it
  // on for 4 s, but new names end it at once.
  // The live reading counts too (votes climb too fast early on to be recorded):
  // past 0 - 0 twice in a row, and not the last pair's numbers still showing.
  let votingSigs = null, votingT = 0, liveHits = 0;
  function votingOn() {
    const r = curRound, s1 = nameCache[1]?.sig, s2 = nameCache[2]?.sig;
    const fresh = voteGood && Date.now() - voteGood.t < 5000;
    const names = !!(r && s1 && s1 === curSigs[0] && s2 === curSigs[1]);
    const num = (x) => parseInt(String(x).replace(/\D/g, ''), 10) || 0;
    const live = names && fresh && num(voteGood.L) + num(voteGood.R) > 0 && num(voteGood.L) + ':' + num(voteGood.R) !== r.carry;
    liveHits = live ? liveHits + 1 : 0;
    if (names && fresh && (r.L + r.R > 0 || liveHits >= 2)) { votingSigs = [s1, s2]; votingT = performance.now(); return true; }
    return !!(votingSigs && performance.now() - votingT < 4000 && s1 === votingSigs[0] && s2 === votingSigs[1]);
  }
  const shownRounds = () => rounds.filter((r) => r === curRound || (r.L + r.R > 0 && r.t1 - r.t0 >= 15));
  function toggleScore() {
    useRoundsFor(streamKey());
    scoreOpen = !scoreOpen;
    if (scoreEl) scoreEl.hidden = !scoreOpen;
    renderScore();
    updateButtons();
  }
  function renderScore() {
    if (!scoreEl || !scoreOpen) return;
    const body = scoreEl.querySelector('.tsz-score-body');
    const list = shownRounds();
    if (!list.length) {
      body.innerHTML = '<div class="tsz-score-empty">Rounds show up here once the vote numbers are on screen.</div>';
      return;
    }
    body.replaceChildren(...list.map((r, i) => {
      const row = document.createElement('div');
      row.className = 'tsz-sr' + (r === curRound ? ' tsz-now' : '');
      const win = r.L > r.R ? 1 : r.R > r.L ? 2 : 0;
      const num = document.createElement('span'); num.className = 'tsz-sn'; num.textContent = i + 1;
      const a = r.img1, b = r.img2;
      a.className = 'tsz-sname' + (win === 1 ? ' tsz-win' : '');
      b.className = 'tsz-sname' + (win === 2 ? ' tsz-win' : '');
      const v = document.createElement('span'); v.className = 'tsz-sv';
      v.innerHTML = `<b class="${win === 1 ? 'tsz-win' : ''}">${r.L}</b><i>vs</i><b class="${win === 2 ? 'tsz-win' : ''}">${r.R}</b>`;
      row.append(num, a, v, b);
      return row;
    }));
  }
  // The rounds as one picture (to paste into Discord etc.).
  function scorePicture() {
    const list = shownRounds();
    const W = 620, RH = 48, top = 44, H = top + list.length * RH + 12;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d');
    x.fillStyle = '#18181b'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#fff'; x.font = '700 18px Inter, Arial, sans-serif'; x.fillText('Rounds', 16, 28);
    list.forEach((r, i) => {
      const y = top + i * RH, nh = 28, win = r.L > r.R ? 1 : r.R > r.L ? 2 : 0;
      if (i % 2 === 0) { x.fillStyle = 'rgba(255,255,255,0.04)'; x.fillRect(0, y, W, RH); }
      x.fillStyle = '#adadb8'; x.font = '600 14px Inter, Arial, sans-serif'; x.textAlign = 'left';
      x.fillText(String(i + 1), 14, y + 29);
      const w1 = Math.min(220, (nh * r.img1.width) / r.img1.height), w2 = Math.min(220, (nh * r.img2.width) / r.img2.height);
      const x1 = 262 - w1, x2 = 358, yy = y + (RH - nh) / 2;
      x.fillStyle = '#9147ff';
      if (win === 1) x.fillRect(x1 - 4, yy - 4, w1 + 8, nh + 8);
      if (win === 2) x.fillRect(x2 - 4, yy - 4, w2 + 8, nh + 8);
      x.drawImage(r.img1, x1, yy, w1, nh);
      x.drawImage(r.img2, x2, yy, w2, nh);
      x.fillStyle = '#fff'; x.font = '700 18px Inter, Arial, sans-serif'; x.textAlign = 'center';
      x.fillText(`${r.L}  –  ${r.R}`, 310, y + 30);
    });
    return c;
  }
  async function copyScore(btn) {
    const c = scorePicture();
    const say = (t) => { btn.dataset.msg = t; setTimeout(() => { delete btn.dataset.msg; }, 1800); };
    try {
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      say('Copied');
    } catch (e) {   // no clipboard access: save the picture instead
      const a = document.createElement('a');
      a.href = c.toDataURL('image/png'); a.download = 'rounds.png'; a.click();
      say('Saved');
    }
  }

  // ---- First-time tips ----
  let tipsEl = null, tipsState = 'unknown';
  // Centre the welcome on the part of the player you can see, below a site banner.
  function placeTips() {
    if (!tipsEl || tipsEl.hidden || !host) return;
    const hr = host.getBoundingClientRect(), vb = visibleBox();
    const room = parseFloat(host.style.getPropertyValue('--tsz-top')) || 0;
    const top = Math.max(vb.top - hr.top, room), bottom = vb.top - hr.top + vb.height;
    const needLine = tipsEl.querySelector('.tsz-need');
    if (needLine) needLine.hidden = layoutOK;
    if (tipsEl.classList.contains('tsz-compact')) {
      // bottom-right corner, clear of the player's controls (~70 px)
      const right = vb.left - hr.left + vb.width - 12;
      Object.assign(tipsEl.style, { left: right - tipsEl.offsetWidth / 2 + 'px',
        top: Math.max(top + 8 + tipsEl.offsetHeight / 2, bottom - 72 - tipsEl.offsetHeight / 2) + 'px',
        maxHeight: Math.max(120, bottom - top - 24) + 'px' });
      return;
    }
    Object.assign(tipsEl.style, { left: vb.left - hr.left + vb.width / 2 + 'px', top: (top + bottom) / 2 + 'px',
      maxHeight: Math.max(120, bottom - top - 24) + 'px' });
  }
  function showTips() {
    if (!tipsEl) return;
    updateWelcome(); clearSiteBanner();
    tipsEl.classList.remove('tsz-compact');
    tipsEl.hidden = false;
    placeTips();
    tipsState = 'shown';
  }
  function maybeShowTips() {
    if (tipsState === 'unknown') {
      tipsState = 'loading';
      chrome.storage.local.get('tipsSeen').then((g) => { tipsState = g.tipsSeen ? 'seen' : 'todo'; }).catch(() => { tipsState = 'seen'; });
      return;
    }
    if (tipsState === 'todo' && host && tipsEl && layoutOK && barWanted() && !cal) showTips();
    placeTips();
  }

  // Every setting for this channel back to how it came (areas too).
  function restoreDefaults() {
    regions = { ...clone(DEFAULT_REGIONS[channel] || FALLBACK), custom: {}, settingsVersion: 5,
                autoSwitch0: false, autoSwitch1: true, autoSwitch2: true, popupOn: true };
    saveRegions();
    showGuides = false;
    active = 0; autoSwitched = null; w3Dismissed = w3Seen; playHold = null; fromBoth = false; viewIsAuto = false;
    applyZoom(); updateButtons(); updateWelcome();
  }

  // Welcome: the three ways to watch, as pictures; picking one sets Auto play.
  const WATCH_MODES = {
    follow: { autoPlay: true, homeBoth: false },
    side: { autoPlay: true, homeBoth: true, playBoth: false },
    manual: { autoPlay: false },
  };
  const watchMode = () => regions?.autoPlay === false ? 'manual' : regions?.homeBoth === true ? 'side' : 'follow';
  function pickWatchMode(m) {
    Object.assign(regions, WATCH_MODES[m]);
    playHold = null;
    if (m === 'manual' && viewIsAuto) { active = 0; autoSwitched = null; viewIsAuto = false; applyZoom(); }
    saveRegions(); updateButtons(); updateWelcome();
    if (tipsEl && !tipsEl.hidden) { tipsEl.classList.add('tsz-compact'); placeTips(); }
  }
  function updateWelcome() {
    tipsEl?.querySelectorAll('[data-mode]').forEach((c) => c.classList.toggle('tsz-pick', c.dataset.mode === watchMode()));
  }
  // Little pictures of each view (16:9).
  const PIC = {
    full: `<svg viewBox="0 0 160 90" aria-hidden="true"><rect width="160" height="90" rx="6" class="bg"/>
      <rect x="32" y="22" width="56" height="40" rx="2" class="win"/><rect x="104" y="22" width="56" height="40" rx="2" class="win"/>
      <rect x="44" y="12" width="32" height="6" rx="2" class="tag1"/><rect x="116" y="12" width="32" height="6" rx="2" class="tag2"/>
      <circle cx="16" cy="66" r="11" class="me"/><rect x="5" y="76" width="22" height="14" rx="5" class="me"/>
      <text x="74" y="74" class="v1">12</text><text x="108" y="74" class="v2">9</text></svg>`,
    zoom: `<svg viewBox="0 0 160 90" aria-hidden="true"><rect width="160" height="90" rx="6" class="win"/>
      <rect x="8" y="7" width="40" height="9" rx="2" class="tag1"/>
      <rect x="118" y="7" width="34" height="20" rx="2" class="pip"/>
      <circle cx="18" cy="68" r="9" class="me"/><rect x="9" y="76" width="18" height="14" rx="4" class="me"/>
      <text x="118" y="82" class="v1">12</text><text x="138" y="82" class="v2">9</text></svg>`,
    side: `<svg viewBox="0 0 160 90" aria-hidden="true"><rect width="160" height="90" rx="6" class="bg"/>
      <rect x="2" y="24" width="77" height="44" rx="2" class="win"/><rect x="81" y="24" width="77" height="44" rx="2" class="win"/>
      <rect x="22" y="13" width="36" height="7" rx="2" class="tag1"/><rect x="101" y="13" width="36" height="7" rx="2" class="tag2"/></svg>`,
  };

  function buildBar() {
    bar = document.createElement('div');
    bar.className = 'tsz-bar';
    const I = ICONS;
    const row = (act, icon, label, title) =>
      `<button class="tsz-row" data-act="${act}"${title ? ` title="${title}"` : ''}>${icon}<span>${label}</span><i class="tsz-sw"></i></button>`;
    const seg = (act, icon, label, opts, title) =>
      `<div class="tsz-segrow" title="${title}">${icon}<span>${label}</span><div class="tsz-seg">` +
      opts.map(([v, t]) => `<button data-act="${act}" data-v="${v}">${t}</button>`).join('') + '</div></div>';
    bar.innerHTML = `
      <button data-win="1" title="Window 1 (Alt+1). Shift-click: also go fullscreen">${I.win(1)}</button>
      <button data-win="2" title="Window 2 (Alt+2). Shift-click: also go fullscreen">${I.win(2)}</button>
      <button data-win="3" title="Window 3: the popup (Alt+3). Shift-click: also go fullscreen">${I.win(3)}</button>
      <button data-win="12" title="1 + 2: both windows side by side (Alt+4). Shift-click: also go fullscreen">${I.both}</button>
      <button data-act="reset" title="Full stream (Alt+0)">${I.full}</button>
      <span class="tsz-sep"></span>
      <button data-act="autoplay">${I.auto}<span>Auto</span></button>
      <span class="tsz-sep"></span>
      <button data-act="score" title="Rounds: the final votes of each matchup">${I.trophy}</button>
      <button data-act="menu" title="More options">${I.gear}</button>
      <div class="tsz-menu">
        <div class="tsz-grp"><div class="tsz-mh">When you pick a view</div>
        ${row('pickfs', I.full, 'Also go fullscreen', 'When on, the 1 / 2 / 3 / 1 + 2 buttons and clicking a window also make the player fullscreen. Shift-click does the opposite.')}
        </div>
        <div class="tsz-grp"><div class="tsz-mh">Show while zoomed</div>
        ${row('meter', I.votes, 'Votes', 'The two vote numbers, bottom-right')}
        ${row('names', I.tag, 'Names', "The contestant's name, top-left")}
        ${row('streamer', I.person, 'Streamer', 'The streamer, bottom-left')}
        ${row('pip', I.pip, 'Other window', 'A small live view of the other window; click it to switch')}
        ${row('flash', I.spark, 'Name flash', "Show the contestant's name big for a moment when a new one is zoomed")}
        </div>
        <div class="tsz-grp"><div class="tsz-mh">Popups <span class="tsz-dot"></span></div>
        ${row('popup', I.popup, 'Copy while zoomed', 'While zoomed on Window 1 or 2, a live copy of the popup (Window 3) top-right when one appears. Separate from switching to Window 3 below')}
        <div class="tsz-msub">Switch to Window 3 from</div>
        ${row('w3full', I.full, 'Full stream')}
        ${row('auto13', I.win(1), 'Window 1')}
        ${row('auto3', I.win(2), 'Window 2')}
        ${row('w3both', I.both, '1 + 2')}
        </div>
        <div class="tsz-grp"><div class="tsz-mh">Auto play options</div>
        ${seg('use12', I.both, 'Use 1&nbsp;+&nbsp;2', [['off', 'Off'], ['both', 'Both play'], ['always', 'Always']], 'When Auto play shows 1 + 2 instead of the full stream. Off: never. Both play: when both clips play, including during voting (if the streamer forgets to pause one clip while the other plays, both count as playing, so it shows 1 + 2 then too). Always: 1 + 2 whenever a single window is not playing on its own, never the full stream')}
        ${row('pausekeep', I.pause, 'Keep zoom on pause', 'When both clips are paused, stay on the current view instead of the full stream')}
        ${seg('playspeed', I.speed, 'Switch delay', [['quick', 'Short'], ['normal', 'Medium'], ['steady', 'Long']], 'How long Auto play waits before switching to the window that started playing (or away from one that stopped). Short: switches right away. Long: ignores brief movement')}
        </div>
        <div class="tsz-grp"><div class="tsz-mh">Animation</div>
        ${seg('transition', I.zoom, 'Transition', [['zoom', 'Zoom'], ['fade', 'Fade'], ['off', 'Off']], 'How the picture moves whenever the view changes, picked by you or by Auto play')}
        </div>
        <div class="tsz-grp"><div class="tsz-mh">Areas</div>
        <div class="tsz-grid">
          <button data-set="1" title="Draw window 1's area">Set 1</button>
          <button data-set="2" title="Draw window 2's area">Set 2</button>
          <button data-set="3" title="Draw window 3's area">Set 3</button>
          <button data-set="votes" title="Draw boxes around the left then right vote number">Set votes</button>
          <button data-set="streamer" title="Draw a box around the streamer">Set streamer</button>
          <button data-act="guides" title="Outline every saved area on the full stream so you can check they line up">Show boxes</button>
          <button data-act="defaults" title="Put the areas back to the built-in ones (other settings stay)">Reset areas</button>
        </div>
        </div>
        <button class="tsz-row tsz-plain" data-act="clearrounds" title="Wipe the Rounds list for this stream / VOD">${I.trash}<span>Clear rounds</span></button>
        <button class="tsz-row tsz-plain" data-act="restore" title="Put every setting for this channel back to how it came, the areas too (click twice)">${I.undo}<span>Restore defaults</span></button>
        <button class="tsz-row tsz-plain" data-act="tips">${I.help}<span>Show welcome</span></button>
      </div>`;
    swallow(bar);
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.set || b.dataset.act === 'guides' || b.dataset.act === 'defaults') closeMenu();
      if (b.dataset.win) select(Number(b.dataset.win), { shift: e.shiftKey });
      else if (b.dataset.set === 'votes') startCalibrate('num1', 'num2');
      else if (b.dataset.set === 'streamer') startCalibrate('streamer');
      else if (b.dataset.set) startCalibrate(Number(b.dataset.set));
      else if (b.dataset.act === 'streamer') {
        regions.streamerOn = regions.streamerOn === false;
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'meter') {
        regions.meterOn = regions.meterOn === false;
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'names') {
        regions.namesOn = regions.namesOn === false;
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'popup') {
        regions.popupOn = regions.popupOn === false;
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'autoplay') {
        regions.autoPlay = regions.autoPlay === false;
        playHold = null;
        saveRegions();
        updateButtons();
      }
      else if (b.dataset.act === 'menu') { host.classList.toggle('tsz-menu-open'); fitMenu(); updateButtons(); }
      else if (b.dataset.act === 'score') toggleScore();
      else if (b.dataset.act === 'tips') { closeMenu(); showTips(); }
      else if (b.dataset.act === 'clearrounds') {
        useRoundsFor(streamKey());
        const label = b.querySelector('span');
        confirmClick(b, 'armed', () => { clearRounds(); label.textContent = 'Rounds cleared'; setTimeout(() => { label.textContent = 'Clear rounds'; }, 2000); });
        if (b.dataset.armed) { label.textContent = 'Click again to clear'; setTimeout(() => { if (label.textContent === 'Click again to clear') label.textContent = 'Clear rounds'; }, 3000); }
      }
      else if (b.dataset.act === 'pip') { regions.pipOn = regions.pipOn === false; saveRegions(); applyZoom(); }
      else if (b.dataset.act === 'pickfs') { regions.pickFs = !pickFs(); saveRegions(); updateButtons(); }
      else if (b.dataset.act === 'flash') { regions.flashOn = regions.flashOn === false; saveRegions(); updateButtons(); }
      else if (b.dataset.act === 'w3full') {
        // With Auto play on, the full stream has its own remembered setting.
        if (autoPlayOn()) regions.autoSwitchPlay = regions.autoSwitchPlay === false;
        else regions.autoSwitch0 = regions.autoSwitch0 !== true;
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'w3both') { regions.autoSwitchBoth = regions.autoSwitchBoth === false; saveRegions(); applyZoom(); }
      else if (b.dataset.act === 'use12' && b.dataset.v) {
        regions.homeBoth = b.dataset.v === 'always';
        regions.playBoth = b.dataset.v === 'both';
        saveRegions();
        updateButtons();
      }
      else if (b.dataset.act === 'pausekeep') {
        regions.pauseKeep = regions.pauseKeep !== true;
        saveRegions();
        updateButtons();
      }
      else if (b.dataset.act === 'transition') {
        const i = TRANSITION_ORDER.indexOf(transitionMode());
        regions.transition = b.dataset.v || TRANSITION_ORDER[(i + 1) % TRANSITION_ORDER.length];
        saveRegions();
        updateButtons();
      }
      else if (b.dataset.act === 'playspeed') {
        const i = SPEED_ORDER.indexOf(regions.playSpeed in SPEEDS ? regions.playSpeed : 'quick');
        regions.playSpeed = b.dataset.v || SPEED_ORDER[(i + 1) % SPEED_ORDER.length];
        saveRegions();
        updateButtons();
      }
      else if (b.dataset.act === 'auto123') {
        const on = !(regions.autoSwitch1 === true && regions.autoSwitch2 === true);
        regions.autoSwitch1 = regions.autoSwitch2 = on;
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'auto03' && !inBoth() && autoPlayOn()) {
        regions.autoSwitchPlay = regions.autoSwitchPlay === false; // remembered for Auto play
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'auto03' && inBoth()) {
        regions.autoSwitchBoth = regions.autoSwitchBoth === false; // remembered for 1 + 2 mode
        saveRegions();
        applyZoom();
      }
      else if (AUTO_KEYS[b.dataset.act]) {
        const k = AUTO_KEYS[b.dataset.act];
        regions[k] = regions[k] !== true;
        saveRegions();
        applyZoom();
      }
      else if (b.dataset.act === 'guides') {
        showGuides = !showGuides;
        if (showGuides) active = 0; // outlines are drawn on the full stream
        applyZoom();
      }
      else if (b.dataset.act === 'reset') { active = 0; autoSwitched = null; w3Dismissed = w3Seen; playHold = lastPlayState; fromBoth = false; viewIsAuto = false; applyZoom(); }
      else if (b.dataset.act === 'restore') {
        const label = b.querySelector('span');
        confirmClick(b, 'armed', () => { restoreDefaults(); label.textContent = 'Defaults restored'; setTimeout(() => { label.textContent = 'Restore defaults'; }, 2000); });
        if (b.dataset.armed) { label.textContent = 'Click again to restore'; setTimeout(() => { if (label.textContent === 'Click again to restore') label.textContent = 'Restore defaults'; }, 3000); }
      }
      else if (b.dataset.act === 'defaults') {
        regions = { ...clone(DEFAULT_REGIONS[channel] || FALLBACK), meterOn: regions.meterOn, streamerOn: regions.streamerOn, namesOn: regions.namesOn, autoSwitch2: regions.autoSwitch2, popupOn: regions.popupOn, autoSwitch1: regions.autoSwitch1, autoSwitch0: regions.autoSwitch0, autoSwitchBoth: regions.autoSwitchBoth, autoPlay: regions.autoPlay, autoSwitchPlay: regions.autoSwitchPlay, playBoth: regions.playBoth, homeBoth: regions.homeBoth, pipOn: regions.pipOn, flashOn: regions.flashOn, pauseKeep: regions.pauseKeep, transition: regions.transition, playSpeed: regions.playSpeed, pickFs: regions.pickFs, settingsVersion: regions.settingsVersion, custom: {} };
        saveRegions();
        applyZoom();
      }
    });
    host.appendChild(bar);
    meterCanvas = document.createElement('canvas');
    meterCanvas.className = 'tsz-meter';
    meterCanvas.hidden = true;
    host.appendChild(meterCanvas);
    meterText = document.createElement('div');
    meterText.className = 'tsz-votes';
    meterText.hidden = true;
    meterText.innerHTML = '<span class="tsz-vL"></span><span class="tsz-vsep">vs</span><span class="tsz-vR"></span>';
    host.appendChild(meterText);
    streamerCanvas = document.createElement('canvas');
    streamerCanvas.className = 'tsz-streamer';
    streamerCanvas.hidden = true;
    host.appendChild(streamerCanvas);
    popupCanvas = document.createElement('canvas');
    popupCanvas.className = 'tsz-popup';
    popupCanvas.hidden = true;
    host.appendChild(popupCanvas);
    nameCanvas = document.createElement('canvas');
    nameCanvas.className = 'tsz-name';
    nameCanvas.hidden = true;
    host.appendChild(nameCanvas);
    pipCanvas = document.createElement('canvas');
    pipCanvas.className = 'tsz-pip';
    pipCanvas.hidden = true;
    swallow(pipCanvas);
    pipCanvas.addEventListener('click', () => { if (pipFor) setView(pipFor); });
    host.appendChild(pipCanvas);
    flashEl = document.createElement('canvas');
    flashEl.className = 'tsz-flash';
    host.appendChild(flashEl);
    scoreEl = document.createElement('div');
    scoreEl.className = 'tsz-score';
    scoreEl.hidden = !scoreOpen;
    scoreEl.innerHTML = `<div class="tsz-score-head">${ICONS.trophy}<span>Rounds</span>
      <button data-act="copy" title="Copy the rounds as a picture (to paste into Discord etc.)">${ICONS.copy}</button>
      <button data-act="clear" title="Clear this stream's rounds">${ICONS.trash}</button>
      <button data-act="close" title="Close">×</button></div><div class="tsz-score-body"></div>
      <div class="tsz-score-note" title="The numbers are read from the video picture. Something passing in front of them can cause a misread; the result kept is the one shown longest.">Best effort: read from the video, so a number can be off.</div>`;
    swallow(scoreEl);
    scoreEl.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.act === 'close') toggleScore();
      else if (b?.dataset.act === 'clear') { useRoundsFor(streamKey()); confirmClick(b, 'Click again to clear', clearRounds); }
      else if (b?.dataset.act === 'copy') copyScore(b);
    });
    host.appendChild(scoreEl);
    renderScore();
    tipsEl = document.createElement('div');
    tipsEl.className = 'tsz-tips';
    tipsEl.hidden = true;
    tipsEl.innerHTML = `<div class="tsz-tips-h">Welcome to Sub-Window Zoom</div>
      <div class="tsz-tips-sub">It zooms into the contest windows for you. How would you like to watch? Pick one: this box moves to the corner so you can see it work, and you can try the others.</div>
      <div class="tsz-need">Open MurderCrumpet's avatar contest (live on Twitch, or a VOD at crump.gg/vods) and press play to see each one work.</div>
      <div class="tsz-compact-msg">Watch it work. Try another, or press Done.</div>
      <div class="tsz-modes">
        <button class="tsz-mode" data-mode="follow">${PIC.zoom}<b>Follow the clip</b><span>Auto zooms into whichever window is playing, back to the full stream between clips.</span></button>
        <button class="tsz-mode" data-mode="side">${PIC.side}<b>Side by side</b><span>Both windows big, next to each other; zooms in when only one plays.</span></button>
        <button class="tsz-mode" data-mode="manual">${PIC.full}<b>I'll pick</b><span>The normal stream. Click a window or a toolbar button to zoom yourself.</span></button>
      </div>
      <div class="tsz-tip">${ICONS.win(1)}<span><b>Click a window</b> to zoom into it; click again to go back. The <b>toolbar</b> appears at the top when you move the mouse.</span></div>
      <div class="tsz-tip">${ICONS.popup}<span><b>Popups</b> (gift alerts) open in Window 3 by themselves.</span></div>
      <div class="tsz-tip">${ICONS.trophy}<span><b>Rounds</b> lists each matchup's final votes (best effort, read from the video).</span></div>
      <div class="tsz-tip">${ICONS.gear}<span><b>More options</b> has everything else; this screen is there as <b>Show welcome</b>.</span></div>
      <button class="tsz-tips-ok"><span class="tsz-ok-full">Start watching</span><span class="tsz-ok-compact">Done</span></button>`;
    tipsEl.querySelectorAll('[data-mode]').forEach((c) => c.addEventListener('click', () => pickWatchMode(c.dataset.mode)));
    updateWelcome();
    swallow(tipsEl);
    tipsEl.querySelector('.tsz-tips-ok').addEventListener('click', () => {
      tipsEl.hidden = true;
      tipsState = 'seen';
      chrome.storage.local.set({ tipsSeen: true });
    });
    host.appendChild(tipsEl);
    buildHover();
    guidesEl = document.createElement('div');
    guidesEl.className = 'tsz-guides';
    guidesEl.hidden = true;
    host.appendChild(guidesEl);
  }

  // Show the toolbar on mouse movement, hide it fully after 2.5 s idle.
  let barTimer = 0;
  // ---- Hover buttons on the full stream: fullscreen a window / open 1 + 2 ----
  // We don't cover the video with anything clickable; instead we watch where
  // the mouse is and only show (and make clickable) the matching button.
  let hoverBtns = null;
  let bothDst = [];      // where windows 1 and 2 are drawn in 1 + 2 mode (canvas px)
  let fromBoth = false;  // zoomed into 1/2 by clicking it in 1 + 2: a click goes back

  // Like picking a view from the toolbar, but without the fullscreen request.
  function setView(n) {
    hideHover();
    active = n; autoSwitched = null; viewIsAuto = false;
    w3Dismissed = w3Seen; playHold = lastPlayState;
    applyZoom();
  }

  // Which of Window 1 / 2 (on the full stream) the mouse is over, as {n, rect} in host px.
  function fullStreamWindowAt(e) {
    if (!layoutOK || active || cal || showGuides || !video?.videoWidth || !R(1) || !R(2)) return null;
    const hr = host.getBoundingClientRect();
    const mx = e.clientX - hr.left, my = e.clientY - hr.top;
    for (const n of [1, 2]) {
      const r = hostRect(R(n));
      if (mx >= r.left && mx <= r.left + r.width && my >= r.top && my <= r.top + r.height) return { n, rect: r };
    }
    return null;
  }

  // In 1 + 2: click a window to zoom it. Zoomed from 1 + 2: click to go back.
  // Runs in the capture phase so Twitch doesn't also treat the click as pause.
  function coversPlayer(el) {
    const r = el.getBoundingClientRect(), h = host.getBoundingClientRect();
    return r.width >= 0.8 * h.width && r.height >= 0.8 * h.height;
  }
  function onPlayerClick(e) {
    if (!host || cal) return;
    const ctl = e.target.closest?.('.tsz-bar, .tsz-hoverbtn, .tsz-cal, .tsz-pip, .tsz-score, .tsz-tips, button, [role="slider"], [data-a-target="player-controls"], .media-controls');
    // Twitch covers the whole paused player with an invisible "Play" button;
    // that's not a control to leave alone, it's the picture.
    if (ctl && !(ctl.tagName === 'BUTTON' && coversPlayer(ctl))) return;
    const fw = fullStreamWindowAt(e);
    if (fw) { // full stream: click Window 1 / 2 to zoom it (+ fullscreen with that option)
      e.stopPropagation(); e.preventDefault();
      select(fw.n, { shift: e.shiftKey });
      return;
    }
    if (active === BOTH && bothCanvas) {
      const cr = bothCanvas.getBoundingClientRect();
      const sx = cr.width / bothCanvas.width; // canvas px -> css px
      const hit = bothDst.findIndex((d) =>
        e.clientX >= cr.left + d.x * sx && e.clientX <= cr.left + (d.x + d.w) * sx &&
        e.clientY >= cr.top + d.y * sx && e.clientY <= cr.top + (d.y + d.h) * sx);
      e.stopPropagation(); e.preventDefault();
      // Black space around the windows: pause / play, like a click on the
      // player anywhere else (the Full stream button leaves 1 + 2).
      if (hit < 0) { togglePlay(); return; }
      setView(hit + 1);
      fromBoth = true;
      updateHints(null); revealBar(); // show the "click to go back" hint straight away
    } else if (active === 1 || active === 2 || active === 3) {
      // Zoomed into a window: click goes back to 1 + 2 if that's where you came
      // from, otherwise to the full stream.
      e.stopPropagation(); e.preventDefault();
      const back = fromBoth ? BOTH : 0;
      fromBoth = false;
      setView(back);
    }
  }
  function updatePlayBtn() {
    const b = hoverBtns?.play;
    if (!b || !video) return;
    const paused = video.paused;
    // crump.gg shows its own play button over a paused video: leave that one
    b.classList.toggle('tsz-play-off', SITE === 'crump' && paused);
    if (b.dataset.paused === String(paused)) return;
    b.dataset.paused = String(paused);
    b.innerHTML = paused
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5.5" width="4" height="13" rx="1"/><rect x="13.5" y="5.5" width="4" height="13" rx="1"/></svg>';
    b.title = paused ? 'Play' : 'Pause';
  }
  // Press the player's own play / pause button (so Twitch / crump.gg keep
  // their state in step); the bare video as a fallback.
  function togglePlay() {
    const btn = host.querySelector('button[data-a-target="player-play-pause-button"]') ||
      host.querySelector('button.media-button[aria-label="Play"], button.media-button[aria-label="Pause"]');
    if (btn) btn.click();
    else if (video) video.paused ? video.play().catch(() => {}) : video.pause();
  }
  // Twitch toggles fullscreen on double-click; don't let that fire in these views.
  function onPlayerDblClick(e) {
    if (active) { e.stopPropagation(); e.preventDefault(); }
  }
  function buildHover() {
    hoverBtns = {};
    for (const [k, label, title] of [
      ['1', '⛶ Fullscreen', 'Fullscreen window 1'],
      ['2', '⛶ Fullscreen', 'Fullscreen window 2'],
      ['both', '1 + 2', 'Window 1 and 2 side by side'],
      ['full', 'Full stream', 'Back to the full stream (Alt+0)'],
      ['play', '', 'Pause / play'],
    ]) {
      const b = document.createElement('button');
      b.className = 'tsz-hoverbtn' + (k === 'both' || k === 'full' ? ' tsz-hoverbtn-mid' : k === 'play' ? ' tsz-hoverbtn-play' : '');
      b.textContent = label;
      b.title = title;
      swallow(b);
      b.addEventListener('click', (e) => {
        if (k !== 'play') hideHover();
        if (k === 'full') { fromBoth = false; setView(0); return; }
        if (k === 'play') { togglePlay(); setTimeout(updatePlayBtn, 150); revealBar(); return; }
        select(k === 'both' ? BOTH : Number(k), { shift: e.shiftKey });
      });
      host.appendChild(b);
      hoverBtns[k] = b;
    }
    host.addEventListener('mouseleave', hideHover);
    buildHints();
    host.addEventListener('click', onPlayerClick, true);
    host.addEventListener('dblclick', onPlayerDblClick, true);
  }
  function hideHover() {
    if (hoverBtns) Object.values(hoverBtns).forEach((b) => b.classList.remove('tsz-hover-on'));
  }
  // A region of the frame as a box in host pixels.
  function hostRect(r) {
    const vr = video.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const c = contentBox(vr.width, vr.height);
    return { left: vr.left - hr.left + c.x + r.x * c.w, top: vr.top - hr.top + c.y + r.y * c.h,
             width: r.w * c.w, height: r.h * c.h };
  }
  function updateHover(e) {
    if (!hoverBtns) return;
    // never over our own panels (menu, Rounds, tips, mini view)
    if (host.classList.contains('tsz-menu-open') ||
        e?.target?.closest?.('.tsz-bar, .tsz-score, .tsz-tips, .tsz-pip')) return hideHover();
    // Zoomed into a window or 1 + 2: a pause / play button in the middle
    // (a click on the picture there changes the view instead).
    if (active && !cal) {
      // centre of the part of the player you can see (Twitch's player box
      // can reach below the window when it isn't fullscreen)
      const hr = host.getBoundingClientRect(), vb = visibleBox();
      Object.assign(hoverBtns.play.style, { left: vb.left - hr.left + vb.width / 2 + 'px', top: vb.top - hr.top + vb.height / 2 + 'px' });
      updatePlayBtn();
    }
    // 1 + 2: a "Full stream" button in the black space under the windows
    // (clicking the black space itself is a normal player click).
    if (active === BOTH && bothCanvas && bothDst.length && !cal) {
      const cr = bothCanvas.getBoundingClientRect(), hr = host.getBoundingClientRect();
      const sx = cr.width / bothCanvas.width;
      const bot = cr.top - hr.top + Math.max(...bothDst.map((d) => d.y + d.h)) * sx;
      const vb = visibleBox(), room = vb.top - hr.top + vb.height - bot;
      Object.assign(hoverBtns.full.style, { left: vb.left - hr.left + vb.width / 2 + 'px',
        top: (room > 90 ? bot + 36 : bot - 30) + 'px' });   // under the windows, else just inside them
      for (const k in hoverBtns) hoverBtns[k].classList.toggle('tsz-hover-on', k === 'full' || k === 'play');
      return;
    }
    if (active && !cal) {
      for (const k in hoverBtns) hoverBtns[k].classList.toggle('tsz-hover-on', k === 'play');
      return;
    }
    if (!layoutOK || active || cal || showGuides || !video?.videoWidth || !R(1) || !R(2)) return hideHover();
    const hr = host.getBoundingClientRect();
    const mx = e.clientX - hr.left, my = e.clientY - hr.top;
    const a = hostRect(R(1)), b = hostRect(R(2));
    const midTop = Math.max(a.top, b.top), midBottom = Math.min(a.top + a.height, b.top + b.height);
    const mid = { left: a.left + a.width, top: midTop, width: b.left - (a.left + a.width), height: midBottom - midTop };
    const inside = (r) => r.width > 0 && r.height > 0 &&
      mx >= r.left && mx <= r.left + r.width && my >= r.top && my <= r.top + r.height;
    const which = inside(a) ? '1' : inside(b) ? '2' : inside(mid) ? 'both' : null;
    const place = (btn, x, y) => Object.assign(btn.style, { left: x + 'px', top: y + 'px' });
    place(hoverBtns['1'], a.left + a.width - 10, a.top + a.height - 10);   // bottom-right corner
    place(hoverBtns['2'], b.left + b.width - 10, b.top + b.height - 10);
    place(hoverBtns.both, mid.left + mid.width / 2, mid.top + mid.height / 2); // centre of the gap
    for (const k in hoverBtns) hoverBtns[k].classList.toggle('tsz-hover-on', k === which);
  }

  // ---- Click hints for 1 + 2: outline + label on hover, zoom cursors, "click to go back" ----
  let hintBox = null, hintPill = null;
  function buildHints() {
    hintBox = document.createElement('div');
    hintBox.className = 'tsz-hintbox';
    hintBox.innerHTML = '<span>🔍 Click to zoom</span>';
    hintPill = document.createElement('div');
    hintPill.className = 'tsz-hintpill';
    hintPill.textContent = 'Click anywhere to go back to 1 + 2';
    host.append(hintBox, hintPill);
  }
  function updateHints(e) {
    if (!hintBox) return;
    let box = null;
    if (active === BOTH && bothCanvas && e) {
      const cr = bothCanvas.getBoundingClientRect(), hr = host.getBoundingClientRect();
      const sx = cr.width / bothCanvas.width;
      const d = bothDst.find((d) =>
        e.clientX >= cr.left + d.x * sx && e.clientX <= cr.left + (d.x + d.w) * sx &&
        e.clientY >= cr.top + d.y * sx && e.clientY <= cr.top + (d.y + d.h) * sx);
      if (d) box = { left: cr.left - hr.left + d.x * sx, top: cr.top - hr.top + d.y * sx, width: d.w * sx, height: d.h * sx };
    }
    let fullStream = false;
    if (!box && e) {
      const fw = fullStreamWindowAt(e);
      if (fw) { box = fw.rect; fullStream = true; } // outline only; the corner button is the label
    }
    hintBox.classList.toggle('tsz-hint-nolabel', fullStream);
    hintBox.classList.toggle('tsz-hint-on', !!box);
    if (box) Object.assign(hintBox.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
    const back = active === 1 || active === 2 || active === 3;
    const inBothView = active === BOTH;
    hintPill.textContent = inBothView
      ? 'Click a window to zoom it'
      : fromBoth ? 'Click anywhere to go back to 1 + 2' : 'Click anywhere to go back to the full stream';
    hintPill.classList.toggle('tsz-hint-on', back || inBothView);
    host.classList.toggle('tsz-cur-in', !!box);
    host.classList.toggle('tsz-cur-out', back);
  }

  // The toolbar is only offered where it does something: the channels listed
  // in the popup, or any stream / VOD showing the two-window contest layout (or
  // while already zoomed / setting areas). Elsewhere it stays out of the way.
  // Channels list: set in the extension's popup (default: MurderCrumpet only).
  let barChannels = ['murdercrumpet'];
  chrome.storage.sync.get('channels').then((g) => { if (Array.isArray(g.channels)) barChannels = g.channels; });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'sync' && ch.channels && chrome.runtime?.id) {
      barChannels = Array.isArray(ch.channels.newValue) ? ch.channels.newValue : ['murdercrumpet'];
      if (host) host.classList.toggle('tsz-offsite', !barWanted());
    }
  });
  function barWanted() { return barChannels.includes(channel) || layoutOK || !!active || !!cal || showGuides; }
  // crump.gg shows its own title banner over the top of the player (outside
  // it, layered above) whenever the mouse is over it, except in fullscreen.
  // Push the toolbar and hint pill down below that banner.
  function clearSiteBanner() {
    let room = 0;
    if (SITE === 'crump' && !document.fullscreenElement) {
      const banner = host.closest('.cr-watch-main')?.querySelector(':scope > .z-20');
      if (banner) room = Math.max(0, Math.round(banner.getBoundingClientRect().bottom - host.getBoundingClientRect().top));
      if (room > host.clientHeight / 3) room = 0;   // something else; don't push the bar off the player
    }
    host.style.setProperty('--tsz-top', room + 'px');
  }
  function revealBar(e) {
    if (!host) return;
    if (e) { updateHover(e); updateHints(e); }
    clearSiteBanner();
    placeTips();
    host.classList.toggle('tsz-offsite', !barWanted());
    if (!barWanted()) { host.classList.remove('tsz-show'); return; }
    host.classList.add('tsz-show');
    clearTimeout(barTimer);
    barTimer = setTimeout(() => host?.classList.remove('tsz-show'), 2500);
  }

  function detach() {
    endTransition(); lastView = 0; lastPieces = null;
    host?.removeEventListener('mousemove', revealBar);
    host?.classList.remove('tsz-show');
    if (video) { video.style.transform = ''; video.style.clipPath = ''; }
    host?.classList.remove('tsz-host', 'tsz-zoomed', 'tsz-offsite');
    bar?.remove();
    cancelAnimationFrame(meterRaf);
    meterCanvas?.remove();
    meterCanvas = null;
    meterText?.remove();
    meterText = null;
    cancelAnimationFrame(streamerRaf);
    streamerCanvas?.remove();
    streamerCanvas = null;
    cancelAnimationFrame(popupRaf);
    popupCanvas?.remove();
    popupCanvas = null;
    nameCanvas?.remove();
    nameCanvas = null;
    cancelAnimationFrame(pipRaf);
    pipCanvas?.remove(); pipCanvas = null;
    flashEl?.remove(); flashEl = null;
    scoreEl?.remove(); scoreEl = null;
    tipsEl?.remove(); tipsEl = null;
    if (tipsState === 'shown') tipsState = 'todo';
    host?.classList.remove('tsz-menu-open');
    if (hoverBtns) Object.values(hoverBtns).forEach((b) => b.remove());
    hoverBtns = null;
    host?.removeEventListener('mouseleave', hideHover);
    hintBox?.remove(); hintPill?.remove(); hintBox = hintPill = null;
    host?.classList.remove('tsz-cur-in', 'tsz-cur-out');
    host?.removeEventListener('click', onPlayerClick, true);
    host?.removeEventListener('dblclick', onPlayerDblClick, true);
    cancelAnimationFrame(bothRaf);
    bothCanvas?.remove();
    bothCanvas = null;
    guidesEl?.remove();
    guidesEl = null;
    endCalibrate();
    resizeObs?.disconnect();
    video = host = bar = null;
  }

  async function tick() {
    const ch = channelFromPath();
    if (ch !== channel) {
      channel = ch;
      active = 0;
      await loadRegions(ch);
    }
    const found = findPlayer();
    if (!found) { if (host) detach(); return; }
    if (found.v === video && found.p === host && host.contains(bar)) return;

    detach();
    video = found.v;
    host = found.p;
    host.classList.add('tsz-host');
    host.addEventListener('mousemove', revealBar);
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    buildBar();
    video.addEventListener('loadedmetadata', applyZoom);
    video.addEventListener('play', updatePlayBtn);
    video.addEventListener('pause', updatePlayBtn);
    resizeObs = new ResizeObserver(() => applyZoom());
    resizeObs.observe(host);
    applyZoom();
  }

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && weEnteredFs) {
      weEnteredFs = false;
      active = 0; autoSwitched = null; w3Dismissed = w3Seen; playHold = lastPlayState; fromBoth = false; viewIsAuto = false;
    }
    applyZoom();
    // Layout keeps settling after the fullscreen switch; re-centre a few times.
    [100, 300, 800].forEach((ms) => setTimeout(applyZoom, ms));
  });
  window.addEventListener('resize', () => { applyZoom(); placeTips(); });

  document.addEventListener('keydown', (e) => {
    if (!host || !e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.code === 'KeyD') { e.preventDefault(); dbgOn = !dbgOn; renderDebug(); return; }
    const m = /^Digit([1234])$/.exec(e.code);
    if (m) {
      e.preventDefault();
      select(m[1] === '4' ? BOTH : Number(m[1]));
    } else if (e.code === 'Digit0') {
      e.preventDefault();
      active = 0; autoSwitched = null; w3Dismissed = w3Seen; playHold = lastPlayState; fromBoth = false; viewIsAuto = false;
      applyZoom();
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (cal) { endCalibrate(); return; }
    // Esc leaves 1 + 2 (in fullscreen the browser's own Esc exit already does this).
    if (active === BOTH && !document.fullscreenElement) { e.preventDefault(); setView(0); }
  }, true);

  // Twitch is a single-page app: keep re-checking for the player / channel.
  // When the extension is reloaded/updated, Chrome leaves this old copy running
  // in open tabs next to the new one. Detect that and shut this copy down.
  const timers = [];
  function alive() {
    if (chrome.runtime?.id) return true;
    timers.forEach(clearInterval);
    active = 0;
    detach();
    return false;
  }

  // On/off switch in the toolbar popup (the extension's icon). Off = put the
  // player back exactly as Twitch had it and do nothing until switched on.
  let enabled = true;
  function setEnabled(on) {
    if (on === enabled) return;
    enabled = on;
    if (on) { tick(); return; }
    dbgOn = false; renderDebug();
    active = 0; autoSwitched = null; viewIsAuto = false; fromBoth = false;
    w3Seen = false; w3Box = null; w3Hits = 0; w3Misses = 0;
    layoutOK = false; layoutHits = 0; layoutMisses = 0;
    if (document.fullscreenElement && weEnteredFs) document.exitFullscreen().catch(() => {});
    detach();
  }
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch[ENABLE_KEY] && alive()) setEnabled(ch[ENABLE_KEY].newValue !== false);
  });
  const on = () => alive() && enabled;
  chrome.storage.local.get(ENABLE_KEY).then((g) => {
    enabled = g[ENABLE_KEY] !== false;
    if (enabled) tick();
  });
  timers.push(setInterval(() => on() && tick(), 1000));
  timers.push(setInterval(() => on() && maybeShowTips(), 1500));
  timers.push(setInterval(() => on() && autoCheck(), 400));
  timers.push(setInterval(() => on() && autoPlayCheck(), 400));
  timers.push(setInterval(() => on() && voteCheck(), 300));
})();
