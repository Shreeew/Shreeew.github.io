// Pure logic for Colorblind: seeded randomness, glyphs, dot packing, colours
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
// h = hue angle. We use it to pick pleasant base colours with a random
// lightness, then hide the figure along a "confusion direction" (see below).

function oklchToLinear(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// Linear light -> the gamma-encoded sRGB values a screen expects.
const encode = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const inGamut = (rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

export function oklchToRgb(L, C, hDeg) {
  return oklchToLinear(L, C, hDeg).map(encode);
}

// Linear RGB of an OKLCH colour, with chroma lowered until it fits sRGB.
function baseLinear(L, C, h) {
  let c = C;
  let lin = oklchToLinear(L, c, h);
  while (!inGamut(lin) && c > 0) {
    c = Math.max(0, c - 0.005);
    lin = oklchToLinear(L, c, h);
  }
  return lin.map((v) => Math.min(1, Math.max(0, v)));
}

export function linearToCss(lin) {
  const [r, g, b] = lin.map((v) => Math.round(Math.min(1, Math.max(0, encode(v))) * 255));
  return `rgb(${r} ${g} ${b})`;
}

// Colour vision deficiency simulation (Machado, Oliveira & Fernandes 2009,
// severity 1.0). Each 3x3 matrix maps linear RGB to what a person with that
// deficiency sees. protan = missing L (red) cones, deutan = missing M (green)
// cones, tritan = missing S (blue) cones.
export const SIMULATION = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

export function simulate(type, lin) {
  return SIMULATION[type].map((row) => row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2]);
}

// The trick: the protan and deutan matrices squash 3D colour into 2D, so there
// is one direction (the null space, found with an SVD) that they cannot see.
// Two colours that differ only along that direction look identical to that
// person, but different to everyone else. That is a confusion line.
// The tritan matrix is almost but not quite flat; its weakest direction is used.
// The sign is chosen so the figure gets the "warm"/"blue" side.
export const CONFUSION = {
  protan: [1, -0.1453, -0.003],   // more red
  deutan: [1, -0.4187, 0.0308],   // more red, less green
  tritan: [0.1232, -0.257, 1],    // more blue
};

// Base colours (OKLCH) per type, chosen to look like classic plates.
const BASE = {
  protan: { C: 0.07, h: 95 },
  deutan: { C: 0.07, h: 95 },
  tritan: { C: 0.05, h: 150 },
};

export const TYPES = Object.keys(CONFUSION);

// Step along the confusion line (in linear RGB), from easy to hard.
export const LEVELS = [0.5, 0.38, 0.28, 0.2, 0.14];

// Figure = base + step/2, background = base - step/2 along the confusion
// direction. The step is shrunk per dot if needed to stay inside sRGB, which
// keeps both colours on the same confusion line.
export function dotColor(rand, type, step, figure) {
  const { C, h } = BASE[type];
  const lin = baseLinear(0.56 + 0.2 * rand(), C * (0.6 + 0.8 * rand()), h + (rand() - 0.5) * 30);
  const v = CONFUSION[type];
  let half = step / 2;
  for (let i = 0; i < 3; i++) {
    if (v[i] !== 0) half = Math.min(half, Math.min(lin[i], 1 - lin[i]) / Math.abs(v[i]));
  }
  const sign = figure ? 1 : -1;
  return lin.map((c, i) => c + sign * half * v[i]);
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
  // The seed keeps the original name ("fargeblind"), so the daily plates did not change with the rename.
  const rand = mulberry32(hashString(`fargeblind:${dateStr}`));
  const pool = [...ALPHABET];
  const plates = [];
  for (let i = 0; i < PLATES_PER_DAY; i++) {
    const idx = Math.floor(rand() * pool.length);
    const [answer] = pool.splice(idx, 1);
    plates.push({ answer, seed: Math.floor(rand() * 2 ** 32), level: LEVELS[i] });
  }
  // Deficiency types use their own random stream, so adding them did not
  // change which characters a date gets.
  const types = dailyTypes(mulberry32(hashString(`fargeblind-types:${dateStr}`)));
  plates.forEach((p, i) => { p.type = types[i]; });
  return { date: dateStr, number: dayNumber(dateStr), plates };
}

// A random type per plate, redrawn until the day has at least one red-green
// plate and at least one blue-yellow plate, so nobody sees all or nothing.
export function dailyTypes(rand) {
  for (;;) {
    const types = Array.from({ length: PLATES_PER_DAY }, () => TYPES[Math.floor(rand() * TYPES.length)]);
    if (types.includes('tritan') && types.some((t) => t !== 'tritan')) return types;
  }
}

// Everything needed to draw one plate: dots with a colour each.
export function buildPlate({ answer, seed, level, type }) {
  const rand = mulberry32(seed);
  const dots = packDots(rand);
  return dots.map((d) => {
    const figure = insideGlyph(answer, d.x, d.y);
    const lin = dotColor(rand, type, level, figure);
    return { ...d, figure, lin, color: linearToCss(lin) };
  });
}

// ---------- Result sharing ----------

export function shareText(number, results, url) {
  const score = results.filter(Boolean).length;
  const squares = results.map((ok) => (ok ? '🟩' : '🟥')).join('');
  return `Colorblind #${number} ${score}/${results.length}\n${squares}${url ? `\n${url}` : ''}`;
}

// ---------- Endless mode ----------

export const LIVES = 3;

// Step along the confusion line for the n-th plate (0-based) in endless mode.
// Starts as easy as plate 1 of the daily game, shrinks ~6 % per plate and
// never goes below a floor where normal vision can still (just) see it.
export function endlessStep(n) {
  return Math.max(0.1, LEVELS[0] * 0.94 ** n);
}

// A fresh plate: random character (never the same twice in a row) and type.
export function endlessPlate(rand, n, previous) {
  let answer;
  do answer = ALPHABET[Math.floor(rand() * ALPHABET.length)]; while (answer === previous);
  return {
    answer,
    seed: Math.floor(rand() * 2 ** 32),
    level: endlessStep(n),
    type: TYPES[Math.floor(rand() * TYPES.length)],
  };
}

// How wild the background is, from 0 (calm) to 1 (fully psychedelic).
export function psychedelia(score) {
  return Math.min(1, score / 25);
}
