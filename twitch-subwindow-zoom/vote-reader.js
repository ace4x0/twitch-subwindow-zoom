// Reads the vote numbers drawn in the MurderCrumpet contest stream.
// The digits use one fixed pixel font, blue on the left and red on the right,
// so: pick out digit-coloured pixels, split them into digits by column, scale
// each digit onto an 8x12 grid and match it against reference shapes built from
// screenshots of the stream. Unsure readings return ok:false so the caller can
// fall back to showing the picture instead of a wrong number.
(function (root) {
  'use strict';
  const GW = 8, GH = 12;
  const MAX_DIST = 10;      // correct reads scored <= 6.05 on test screenshots
  const MIN_MARGIN = 0.15;  // runner-up must be >= 15% further away (correct reads: >= 0.33)
  const TEMPLATES = {
    '0': [0, 0.306, 0.958, 1, 1, 1, 0.755, 0.083, 0.236, 0.972, 1, 0.917, 0.917, 0.917, 1, 0.801, 0.972, 1, 0.431, 0.056, 0.056, 0.148, 0.755, 1, 1, 0.657, 0, 0, 0, 0, 0.176, 0.889, 1, 0.611, 0, 0.102, 0.259, 0, 0.056, 0.875, 1, 0.611, 0, 0.667, 1, 0.222, 0.056, 0.917, 1, 0.611, 0, 0.625, 1, 0.25, 0.056, 0.917, 1, 0.611, 0, 0.389, 0.699, 0.083, 0.056, 0.861, 1, 0.611, 0, 0, 0, 0, 0.074, 0.917, 1, 0.833, 0.019, 0, 0, 0, 0.407, 0.958, 0.838, 1, 0.819, 0.639, 0.597, 0.616, 0.958, 1, 0.028, 0.546, 0.972, 1, 1, 1, 0.935, 0.333],
    '1': [0, 0.215, 0.444, 0.829, 0.898, 0.093, 0, 0, 0.25, 0.986, 1, 1, 1, 0.208, 0, 0, 0.083, 0.574, 0.792, 1, 1, 0.208, 0, 0, 0, 0, 0, 0.736, 0.979, 0.208, 0, 0, 0, 0, 0, 0.694, 0.958, 0.208, 0, 0, 0, 0, 0, 0.694, 0.958, 0.208, 0, 0, 0, 0, 0, 0.694, 0.958, 0.167, 0, 0, 0, 0, 0, 0.694, 0.958, 0.188, 0, 0, 0, 0, 0, 0.713, 0.986, 0.167, 0, 0, 0, 0, 0.104, 0.764, 1, 0.403, 0, 0, 0.014, 0.525, 0.718, 0.979, 1, 0.875, 0.646, 0.215, 0.194, 0.833, 0.931, 0.958, 0.986, 0.903, 0.88, 0.674],
    '2': [0.056, 0.556, 0.926, 1, 0.972, 0.852, 0.574, 0.046, 0.713, 1, 0.981, 0.944, 0.917, 0.944, 1, 0.648, 1, 0.704, 0.148, 0, 0, 0.148, 0.833, 1, 0.241, 0.093, 0, 0, 0, 0, 0.352, 0.963, 0, 0, 0, 0, 0, 0.037, 0.685, 1, 0, 0, 0, 0, 0.097, 0.667, 0.986, 0.736, 0, 0, 0, 0.222, 0.787, 1, 0.648, 0.056, 0, 0, 0.259, 0.852, 1, 0.667, 0.037, 0, 0, 0.204, 0.87, 0.963, 0.565, 0.019, 0, 0, 0.231, 0.852, 0.963, 0.537, 0.037, 0, 0, 0, 0.861, 1, 0.963, 0.704, 0.426, 0.444, 0.426, 0.315, 0.951, 1, 1, 1, 1, 1, 1, 0.944],
    '3': [0.037, 0.5, 0.917, 1, 1, 0.833, 0.694, 0.111, 0.63, 1, 0.926, 0.611, 0.611, 0.926, 1, 0.75, 0.944, 0.713, 0.111, 0, 0, 0.111, 0.602, 1, 0, 0, 0, 0, 0, 0, 0.278, 0.889, 0, 0, 0, 0, 0, 0, 0.639, 1, 0, 0, 0, 0.167, 0.556, 0.815, 1, 1, 0, 0, 0, 0.306, 0.889, 0.963, 1, 1, 0, 0, 0, 0, 0, 0.111, 0.722, 1, 0, 0, 0, 0, 0, 0, 0.148, 0.889, 0.833, 0.389, 0, 0, 0, 0, 0.389, 0.963, 0.88, 1, 0.639, 0.278, 0.278, 0.481, 1, 1, 0.093, 0.667, 1, 1, 1, 1, 0.852, 0.185],
    '4': [0, 0, 0, 0, 0, 0.12, 0.796, 0.796, 0, 0, 0, 0, 0.056, 0.796, 1, 1, 0, 0, 0, 0.111, 0.833, 1, 1, 1, 0, 0, 0.111, 0.75, 1, 0.926, 1, 1, 0, 0.111, 0.667, 1, 0.667, 0.167, 0.963, 1, 0.222, 0.833, 1, 0.611, 0, 0, 0.907, 1, 0.917, 1, 0.926, 0, 0, 0.12, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.806, 0.889, 0.889, 0.889, 0.889, 0.926, 1, 1, 0, 0.167, 0.167, 0.167, 0.167, 0.25, 0.963, 1, 0, 0, 0, 0, 0, 0, 0.806, 1, 0, 0, 0, 0, 0, 0, 0.528, 0.917],
    '5': [0.556, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.111, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0.167, 0.333, 0.333, 0.333, 0.333, 0.056, 1, 1, 1, 1, 1, 1, 1, 0.75, 0.667, 1, 0.556, 0.167, 0, 0.056, 0.667, 1, 0, 0, 0, 0, 0, 0, 0, 0.889, 0.056, 0.111, 0, 0, 0, 0, 0, 0.667, 0.778, 1, 0.278, 0, 0, 0, 0.056, 0.944, 0.333, 1, 1, 0.667, 0.667, 0.667, 0.889, 1, 0, 0.25, 0.917, 1, 1, 1, 1, 0.5],
    '6': [0, 0.5, 1, 1, 1, 1, 1, 0.25, 0.75, 1, 1, 0.5, 0.5, 0.75, 1, 1, 1, 0.75, 0, 0, 0, 0, 0.5, 1, 1, 0.167, 0, 0, 0, 0, 0, 0, 1, 0.75, 0.5, 0.5, 0.5, 0.5, 0.5, 0, 1, 1, 1, 1, 1, 1, 1, 0.75, 1, 1, 0.5, 0, 0, 0.25, 0.75, 1, 1, 0.167, 0, 0, 0, 0, 0, 0.833, 1, 0, 0, 0, 0, 0, 0, 0.5, 1, 0.25, 0, 0, 0, 0, 0, 1, 1, 1, 0.5, 0, 0, 0.25, 0.75, 1, 0.167, 0.667, 1, 1, 1, 1, 0.833, 0.333],
    '7': [0.722, 0.963, 1, 0.926, 0.944, 0.889, 0.889, 0.806, 1, 1, 0.88, 0.722, 0.722, 0.722, 0.917, 1, 1, 0.676, 0.111, 0.111, 0.111, 0.111, 0.278, 1, 0.361, 0, 0, 0, 0, 0, 0.37, 1, 0, 0, 0, 0, 0, 0.167, 0.843, 1, 0, 0, 0, 0, 0, 0.426, 1, 0.852, 0, 0, 0, 0, 0.083, 0.806, 1, 0.241, 0, 0, 0, 0, 0.611, 1, 0.796, 0, 0, 0, 0, 0.148, 1, 0.944, 0.12, 0, 0, 0, 0, 0.574, 1, 0.63, 0, 0, 0, 0, 0, 0.667, 1, 0.157, 0, 0, 0, 0, 0, 0.593, 0.944, 0, 0, 0],
    '8': [0, 0.333, 0.833, 0.889, 0.833, 0.833, 0.667, 0.25, 0.583, 1, 1, 0.833, 0.833, 0.833, 1, 0.833, 1, 1, 0.528, 0.111, 0.167, 0.389, 0.694, 1, 1, 0.694, 0, 0, 0, 0, 0.333, 0.833, 1, 0.917, 0.083, 0, 0, 0, 0.5, 1, 0.861, 1, 0.889, 0.62, 0.611, 0.75, 1, 1, 0.667, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.583, 0, 0, 0.25, 0.833, 1, 1, 0.556, 0, 0, 0, 0, 0.111, 0.833, 1, 0.833, 0, 0, 0, 0, 0.333, 0.917, 0.917, 1, 0.75, 0.5, 0.5, 0.583, 0.917, 1, 0.111, 0.611, 1, 1, 1, 1, 0.944, 0.333],
    '9': [0, 0.25, 0.75, 0.667, 0.5, 0.5, 0.25, 0, 0.25, 1, 1, 1, 1, 1, 1, 0.5, 0.75, 1, 0.75, 0.333, 0, 0.25, 1, 1, 1, 0.667, 0, 0, 0, 0, 0.167, 1, 1, 0.75, 0, 0, 0, 0, 0, 1, 1, 0.75, 0, 0, 0, 0, 0.25, 1, 0.75, 1, 0.75, 0.5, 0.5, 0.75, 1, 1, 0.167, 0.667, 1, 1, 1, 1, 1, 0.833, 0, 0, 0, 0.167, 0.75, 1, 1, 0.25, 0, 0, 0, 0, 0.75, 1, 0.75, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0.556, 1, 0.667, 0, 0]
  };

  function isDigitPixel(r, g, b, side) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const v = mx / 255, s = mx ? (mx - mn) / mx : 0;
    if (v < 0.6 || s < 0.35) return false;
    let h;
    const d = mx - mn;
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
    return side === 'L' ? (h >= 205 && h <= 235) : (h >= 330 || h <= 5);
  }

  // rgba: Uint8ClampedArray of a w x h crop around one number. side: 'L' (blue) or 'R' (red).
  function readNumber(rgba, w, h, side) {
    const m = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) m[i] = isDigitPixel(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], side) ? 1 : 0;
    const cols = new Array(w).fill(0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cols[x] += m[y * w + x];
    const runs = [];
    for (let x = 0; x < w;) {
      if (cols[x] > 0) { const s = x; while (x < w && cols[x] > 0) x++; runs.push([s, x]); } else x++;
    }
    const ext = ([a, b]) => {
      let top = -1, bot = -1;
      for (let y = 0; y < h; y++) {
        let any = false;
        for (let x = a; x < b; x++) if (m[y * w + x]) { any = true; break; }
        if (any) { if (top < 0) top = y; bot = y + 1; }
      }
      return top < 0 ? [0, 0] : [top, bot];
    };
    const rs = runs.map((r) => ({ r, e: ext(r) }));
    if (!rs.length) return { ok: false, why: 'no digits' };
    const maxh = Math.max(...rs.map(({ e }) => e[1] - e[0]));
    if (maxh < h * 0.35) return { ok: false, why: 'too small' };
    const digits = rs.filter(({ r, e }) => (e[1] - e[0]) >= 0.7 * maxh &&
      cols.slice(r[0], r[1]).reduce((a, c) => a + c, 0) > maxh * 1.5);
    if (!digits.length || digits.length > 4) return { ok: false, why: 'digit count ' + digits.length };
    let text = '', worst = 0, minMargin = 1;
    for (const { r: [a, b], e: [t, bt] } of digits) {
      const gh = bt - t, cw = gh * 0.62, L = (a + b) / 2 - cw / 2;
      const vec = [];
      for (let gy = 0; gy < GH; gy++) {
        const y0 = Math.trunc(t + gy * gh / GH), y1 = Math.max(y0 + 1, Math.trunc(t + (gy + 1) * gh / GH));
        for (let gx = 0; gx < GW; gx++) {
          const x0 = Math.trunc(L + gx * cw / GW), x1 = Math.max(x0 + 1, Math.trunc(L + (gx + 1) * cw / GW));
          let tot = 0, n = 0;
          for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
            n++; if (xx >= 0 && xx < w && m[yy * w + xx]) tot++;
          }
          vec.push(n ? tot / n : 0);
        }
      }
      let best = null, bestD = Infinity, second = Infinity;
      for (const ch in TEMPLATES) {
        const tp = TEMPLATES[ch]; let d = 0;
        for (let i = 0; i < vec.length; i++) d += (vec[i] - tp[i]) ** 2;
        if (d < bestD) { second = bestD; bestD = d; best = ch; } else if (d < second) second = d;
      }
      const margin = (second - bestD) / (second || 1);
      worst = Math.max(worst, bestD); minMargin = Math.min(minMargin, margin);
      text += best;
    }
    const ok = worst <= MAX_DIST && minMargin >= MIN_MARGIN && !(text.length > 1 && text[0] === '0');
    return { ok, text, worst, minMargin };
  }

  root.TSZVoteReader = { readNumber };
  if (typeof module !== 'undefined') module.exports = root.TSZVoteReader;
})(typeof window !== 'undefined' ? window : globalThis);
