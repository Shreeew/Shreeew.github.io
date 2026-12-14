// Pure logic for Fargeblind: seeded randomness, glyphs, dot packing, colours
// and the daily puzzle. No DOM here, so everything can be tested in Node.

// ---------- Seeded randomness ----------

// FNV-1a: turns a string (e.g. a date) into a 32-bit seed.
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// mulberry32: tiny PRNG. Same seed -> same sequence on every device.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Glyphs ----------
// Each glyph is a list of strokes (polylines) in a 4 x 6 box, y pointing down.
// A point belongs to the glyph if it is close enough to any stroke.

function arc(cx, cy, rx, ry, fromDeg, toDeg, steps = 16) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((fromDeg + (toDeg - fromDeg) * (i / steps)) * Math.PI) / 180;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

const SIX = [
  arc(2, 4.2, 1.9, 1.8, 0, 360, 24),
  arc(4, 4.2, 3.9, 4.2, -180, -100, 10),
];
const P_SHAPE = [
  [[0, 6], [0, 0], [2.2, 0]],
  arc(2.2, 1.7, 1.8, 1.7, -90, 90),
  [[2.2, 3.4], [0, 3.4]],
];

export const GLYPHS = {
  0: [arc(2, 3, 2, 3, 0, 360, 28)],
  1: [[[0.9, 1.3], [2.3, 0], [2.3, 6]]],
  2: [[...arc(2, 1.9, 1.9, 1.9, -180, 30), [0, 6], [4, 6]]],
  3: [arc(2, 1.5, 1.8, 1.5, -160, 90), arc(2, 4.5, 2, 1.5, -90, 160)],
  4: [[[3, 6], [3, 0], [0, 4.2], [4, 4.2]]],
  5: [[[3.8, 0], [0.5, 0], [0.5, 2.8]], arc(2, 4.1, 1.9, 1.9, -135, 150)],
  6: SIX,
  7: [[[0, 0], [4, 0], [1.5, 6]]],
  8: [arc(2, 1.5, 1.6, 1.5, 0, 360, 20), arc(2, 4.4, 1.9, 1.6, 0, 360, 20)],
  9: SIX.map((s) => s.map(([x, y]) => [4 - x, 6 - y])), // a 6 turned upside down
  A: [[[0, 6], [2, 0], [4, 6]], [[0.7, 4], [3.3, 4]]],
  C: [arc(2.2, 3, 2.1, 3, 40, 320, 24)],
  E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]],
  F: [[[4, 0], [0, 0], [0, 6]], [[0, 3], [3, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0, 3.6]], [[1.3, 2.5], [4, 6]]],
  L: [[[0, 0], [0, 6], [4, 6]]],
  N: [[[0, 6], [0, 0], [4, 6], [4, 0]]],
  P: P_SHAPE,
  R: [...P_SHAPE, [[2, 3.4], [4, 6]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  U: [[[0, 0], [0, 4], ...arc(2, 4, 2, 2, 180, 0), [4, 0]]],
  V: [[[0, 0], [2, 6], [4, 0]]],
  X: [[[0, 0], [4, 6]], [[4, 0], [0, 6]]],
  Y: [[[0, 0], [2, 3], [4, 0]], [[2, 3], [2, 6]]],
};

// Letters that look like digits (O/0, I/1, S/5, Z/2, B/8, ...) are left out on purpose.
export const ALPHABET = Object.keys(GLYPHS);

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Distance from a point in glyph units to the nearest stroke.
export function glyphDistance(char, gx, gy) {
  let best = Infinity;
  for (const stroke of GLYPHS[char]) {
    for (let i = 0; i < stroke.length - 1; i++) {
      best = Math.min(best, distToSegment(gx, gy, stroke[i], stroke[i + 1]));
    }
  }
  return best;
}

// Plate coordinates: unit disc centred on (0, 0). The 4 x 6 glyph box is
// scaled to GLYPH_HEIGHT of the disc diameter and centred.
const GLYPH_HEIGHT = 1.15;
const STROKE_HALF_WIDTH = 0.68; // in glyph units

export function insideGlyph(char, x, y) {
  const scale = 6 / GLYPH_HEIGHT;
  const gx = x * scale + 2;
  const gy = y * scale + 3;
  return glyphDistance(char, gx, gy) < STROKE_HALF_WIDTH;
}

// ---------- Dot packing ----------
// Random sampling with rejection: throw darts, keep the ones that do not
// overlap. Big dots first, then smaller ones fill the gaps. A uniform grid
// makes the overlap check look at nearby dots only.

const RADIUS_PASSES = [0.042, 0.034, 0.027, 0.021, 0.016, 0.012];
const GAP = 0.005;

export function packDots(rand, { attemptsPerPass = 2500 } = {}) {
  const cell = 2 * RADIUS_PASSES[0] + GAP;
  const cols = Math.ceil(2 / cell);
  const grid = new Map();
  const dots = [];
  const key = (cx, cy) => cy * cols + cx;
  const toCell = (v) => Math.floor((v + 1) / cell);

  for (const maxR of RADIUS_PASSES) {
    for (let i = 0; i < attemptsPerPass; i++) {
      const r = maxR * (0.8 + 0.2 * rand());
      // Uniform point in the disc, kept fully inside the rim.
      const a = rand() * 2 * Math.PI;
      const d = Math.sqrt(rand()) * (1 - r);
      const x = d * Math.cos(a), y = d * Math.sin(a);
      const cx = toCell(x), cy = toCell(y);
      let ok = true;
      for (let ox = -1; ox <= 1 && ok; ox++) {
        for (let oy = -1; oy <= 1 && ok; oy++) {
          for (const other of grid.get(key(cx + ox, cy + oy)) ?? []) {
            if (Math.hypot(x - other.x, y - other.y) < r + other.r + GAP) { ok = false; break; }
          }
        }
      }
      if (!ok) continue;
      const dot = { x, y, r };
      dots.push(dot);
      const k = key(cx, cy);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(dot);
    }
  }
  return dots;
}

// ---------- Colour ----------
// OKLCH is a perceptual colour space: L = lightness, C = chroma (colourfulness),
// h = hue angle. Figure and background get the SAME lightness spread, so the
// only cue is hue. That is exactly what a red-green colour deficiency blurs.

export function oklchToRgb(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
}

const inGamut = (rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

// Lower the chroma until the colour fits on an sRGB screen (keeps L and h).
export function toCss(L, C, h) {
  let rgb = oklchToRgb(L, C, h);
  let c = C;
  while (!inGamut(rgb) && c > 0) {
    c -= 0.005;
    rgb = oklchToRgb(L, Math.max(c, 0), h);
  }
  const [r, g, b] = rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  return `rgb(${r} ${g} ${b})`;
}

// Hue pairs (figure, background), from easy to hard. Orange/red vs green
// lies roughly along the red-green confusion direction.
export const LEVELS = [
  { figure: 35, background: 140 },
  { figure: 45, background: 128 },
  { figure: 55, background: 118 },
  { figure: 63, background: 112 },
  { figure: 70, background: 106 },
];

export function dotColor(rand, hue) {
  const L = 0.56 + 0.22 * rand(); // same spread for figure and background
  const C = 0.1 + 0.05 * rand();
  const h = hue + (rand() - 0.5) * 12;
  return toCss(L, C, h);
}

// ---------- Daily puzzle ----------

export const PLATES_PER_DAY = 5;
export const LAUNCH_DATE = '2026-12-14';

export function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dayNumber(dateStr) {
  const ms = Date.parse(`${dateStr}T00:00:00Z`) - Date.parse(`${LAUNCH_DATE}T00:00:00Z`);
  return Math.round(ms / 86400000) + 1;
}

// The full puzzle for one date: which characters, and a seed per plate.
export function dailyPuzzle(dateStr) {
  const rand = mulberry32(hashString(`fargeblind:${dateStr}`));
  const pool = [...ALPHABET];
  const plates = [];
  for (let i = 0; i < PLATES_PER_DAY; i++) {
    const idx = Math.floor(rand() * pool.length);
    const [answer] = pool.splice(idx, 1);
    plates.push({ answer, seed: Math.floor(rand() * 2 ** 32), level: LEVELS[i] });
  }
  return { date: dateStr, number: dayNumber(dateStr), plates };
}

// Everything needed to draw one plate: dots with a colour each.
export function buildPlate({ answer, seed, level }) {
  const rand = mulberry32(seed);
  const shift = (rand() - 0.5) * 10; // small daily variation of the hues
  const dots = packDots(rand);
  return dots.map((d) => {
    const figure = insideGlyph(answer, d.x, d.y);
    const hue = (figure ? level.figure : level.background) + shift;
    return { ...d, figure, color: dotColor(rand, hue) };
  });
}

// ---------- Result sharing ----------

export function shareText(number, results, url) {
  const score = results.filter(Boolean).length;
  const squares = results.map((ok) => (ok ? '🟩' : '🟥')).join('');
  return `Fargeblind #${number} ${score}/${results.length}\n${squares}${url ? `\n${url}` : ''}`;
}
