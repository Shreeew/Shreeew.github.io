// Pure logic for Daily Round: seeded randomness, geometry, surfaces and the
// hole builder. No DOM here, so everything can be tested in Node.
// Units: metres. The y axis points down; holes are played upwards.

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

// Fisher-Yates shuffle with a seeded random function.
export function shuffle(list, rand) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---------- Geometry helpers ----------

export function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distToPolyline(points, x, y) {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    best = Math.min(best, distToSegment(x, y, a.x, a.y, b.x, b.y));
  }
  return best;
}

export function polylineLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

// The point a given distance along a polyline, plus the direction there.
export function pointAlong(points, dist) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist <= seg || i === points.length - 1) {
      const t = seg ? Math.max(0, Math.min(1, dist / seg)) : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    dist -= seg;
  }
  return { ...points[0], angle: 0 };
}

// Move sideways from a point on a path: positive `off` is to the right of
// the direction of play.
export function sideways(p, off) {
  return { x: p.x - Math.sin(p.angle) * off, y: p.y + Math.cos(p.angle) * off };
}

export function norm(x, y) {
  const l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
}

// Rotated ellipse {x, y, rx, ry, rot}. `grow` makes it bigger on all sides,
// which is a cheap way to ask "is this point within `grow` metres of it?".
export function inEllipse(e, x, y, grow = 0) {
  const c = Math.cos(-e.rot);
  const s = Math.sin(-e.rot);
  const dx = x - e.x;
  const dy = y - e.y;
  const u = (dx * c - dy * s) / (e.rx + grow);
  const v = (dx * s + dy * c) / (e.ry + grow);
  return u * u + v * v <= 1;
}

// ---------- Surfaces ----------

export const FRINGE = 2; // metres of short grass around the green

// What the ball is lying on at (x, y). Order matters: the green and its
// fringe win over water (so island greens work), water beats sand, and so on.
export function surfaceAt(course, x, y) {
  if (x < 0 || y < 0 || x > course.width || y > course.height) return 'out';
  if (inEllipse(course.green, x, y)) return 'green';
  if (inEllipse(course.green, x, y, FRINGE)) return 'fairway';
  for (const w of course.water) if (inEllipse(w, x, y)) return 'water';
  for (const c of course.creeks) if (distToPolyline(c.points, x, y) <= c.halfWidth) return 'water';
  for (const b of course.bunkers) if (inEllipse(b, x, y)) return 'sand';
  const t = course.teeBox;
  if (Math.abs(x - t.x) <= t.w / 2 && Math.abs(y - t.y) <= t.h / 2) return 'tee';
  for (const f of course.fairways) if (distToPolyline(f.points, x, y) <= f.halfWidth) return 'fairway';
  return 'rough';
}

// Tiers: a band across the green where it drops steeply. A tier is a line
// (point + unit normal) and the band runs `width` metres along the normal;
// inside it the ball is pulled along the normal (downhill). Everywhere else
// the green has its gentle base slope.
export function tierAt(course, x, y) {
  for (const t of course.tiers) {
    const d = (x - t.x) * t.nx + (y - t.y) * t.ny;
    if (d >= 0 && d <= t.width) return t;
  }
  return null;
}

export function slopeAt(course, x, y) {
  const t = tierAt(course, x, y);
  return t ? { x: t.nx * t.strength, y: t.ny * t.strength } : course.slope;
}

// ---------- Hole builder ----------
// Templates (holes.js) describe a hole in a local frame: tee at (0, 0),
// played towards negative y. buildHole mirrors it if asked, moves it into a
// box with margins, adds trees, wind and a pin, and checks the result.

const DEFAULT_MARGIN = 40;

export function buildHole(template, seed, { mirror = false } = {}) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const rand = mulberry32(seed + attempt * 7919);
    const between = (a, b) => a + (b - a) * rand();
    const spec = template.build({ rand, between, sign: () => (rand() < 0.5 ? -1 : 1) });
    const course = place(spec, mirror);
    addTrees(course, spec, rand, between);
    course.wind = {
      angle: rand() * 2 * Math.PI,
      speed: Math.round(between(...(spec.wind ?? [0, 6]))),
    };
    if (!spec.slope) {
      const a = rand() * 2 * Math.PI;
      const m = between(0.05, 0.22); // gentle: on a fast green a steeper tilt would never let the ball stop
      course.slope = { x: Math.cos(a) * m, y: Math.sin(a) * m };
    }
    course.hole = spec.pin ? course.hole : pickPin(course, rand);
    if (course.hole && isValid(course)) return course;
  }
  throw new Error(`could not build ${template.id} from seed ${seed}`);
}

function place(spec, mirror) {
  const fx = mirror ? -1 : 1;
  const pt = (p) => ({ x: p.x * fx, y: p.y });
  const ell = (e) => ({ ...e, x: e.x * fx, rot: mirror ? -e.rot : e.rot });

  let c = {
    par: spec.par,
    path: spec.path.map(pt),
    fairways: (spec.fairways ?? []).map((f) => ({ halfWidth: f.halfWidth, points: f.points.map(pt) })),
    green: ell(spec.green),
    bunkers: (spec.bunkers ?? []).map(ell),
    water: (spec.water ?? []).map(ell),
    creeks: (spec.creeks ?? []).map((k) => ({ halfWidth: k.halfWidth, points: k.points.map(pt) })),
    tiers: (spec.tiers ?? []).map((t) => ({ ...t, x: t.x * fx, nx: t.nx * fx })),
    trees: (spec.trees ?? []).map((t) => ({ x: t.x * fx, y: t.y, r: t.r })),
    slope: spec.slope ? { x: spec.slope.x * fx, y: spec.slope.y } : null,
    hole: spec.pin ? pt(spec.pin) : null,
    island: Boolean(spec.island),
  };
  const m = { top: DEFAULT_MARGIN, bottom: DEFAULT_MARGIN, left: DEFAULT_MARGIN, right: DEFAULT_MARGIN, ...spec.margins };
  if (mirror) [m.left, m.right] = [m.right, m.left];

  // Bounding box of what matters for play: path, green, fairways. Hazards
  // may stick out past the edge (an ocean does not end at the map).
  const xs = [];
  const ys = [];
  const add = (x, y) => { xs.push(x); ys.push(y); };
  for (const p of c.path) add(p.x, p.y);
  for (const f of c.fairways) for (const p of f.points) { add(p.x - f.halfWidth, p.y - f.halfWidth); add(p.x + f.halfWidth, p.y + f.halfWidth); }
  const gr = Math.max(c.green.rx, c.green.ry) + FRINGE;
  add(c.green.x - gr, c.green.y - gr);
  add(c.green.x + gr, c.green.y + gr);
  for (const b of c.bunkers) { const r = Math.max(b.rx, b.ry); add(b.x - r, b.y - r); add(b.x + r, b.y + r); }
  const minX = Math.min(...xs) - m.left;
  const minY = Math.min(...ys) - m.top;
  const width = Math.ceil(Math.max(...xs) + m.right - minX);
  const height = Math.ceil(Math.max(...ys) + m.bottom - minY);

  const move = (o) => ({ ...o, x: o.x - minX, y: o.y - minY });
  c = {
    ...c,
    width, height,
    path: c.path.map(move),
    fairways: c.fairways.map((f) => ({ ...f, points: f.points.map(move) })),
    green: move(c.green),
    bunkers: c.bunkers.map(move),
    water: c.water.map(move),
    creeks: c.creeks.map((k) => ({ ...k, points: k.points.map(move) })),
    tiers: c.tiers.map(move),
    trees: c.trees.map(move),
    hole: c.hole ? move(c.hole) : null,
  };
  c.tee = { ...c.path[0] };
  c.teeBox = { x: c.tee.x, y: c.tee.y, w: 12, h: 8 };
  c.length = Math.round(polylineLength(c.path));
  return c;
}

// Trees grow in clumps in the rough, never on the line of play. A template
// can ask for more or fewer (links courses have almost none).
function addTrees(c, spec, rand, between) {
  const corridor = spec.corridor ?? 12;
  const ok = (t) => {
    if (t.x < 3 || t.y < 3 || t.x > c.width - 3 || t.y > c.height - 3) return false;
    if (distToPolyline(c.path, t.x, t.y) < corridor + t.r) return false;
    if (inEllipse(c.green, t.x, t.y, FRINGE + 6 + t.r)) return false;
    if (Math.hypot(t.x - c.tee.x, t.y - c.tee.y) < 16) return false;
    if (surfaceAt(c, t.x, t.y) !== 'rough') return false;
    if (c.water.some((w) => inEllipse(w, t.x, t.y, t.r + 1))) return false;
    if (c.creeks.some((k) => distToPolyline(k.points, t.x, t.y) < k.halfWidth + t.r + 1)) return false;
    if (c.bunkers.some((b) => inEllipse(b, t.x, t.y, t.r))) return false;
    return !c.trees.some((o) => Math.hypot(o.x - t.x, o.y - t.y) < (o.r + t.r) * 0.8);
  };
  // Template trees (tree walls etc.) are checked too, but not against the corridor.
  c.trees = c.trees.filter((t) => surfaceAt(c, t.x, t.y) === 'rough' && !inEllipse(c.green, t.x, t.y, FRINGE + 4 + t.r));
  const clumps = Math.round(((c.width * c.height) / 9000) * (spec.treeDensity ?? 1));
  for (let k = 0; k < clumps; k++) {
    const cx = rand() * c.width;
    const cy = rand() * c.height;
    const n = 3 + Math.floor(rand() * 7);
    for (let i = 0; i < n; i++) {
      const t = { x: cx + between(-16, 16), y: cy + between(-16, 16), r: between(2.5, 5) };
      if (ok(t)) c.trees.push(t);
    }
  }
}

// A pin somewhere on the green, not on a tier slope and not on the edge.
function pickPin(c, rand) {
  const g = c.green;
  for (let i = 0; i < 200; i++) {
    const a = rand() * 2 * Math.PI;
    const r = Math.sqrt(rand()) * 0.7;
    const u = Math.cos(a) * g.rx * r;
    const v = Math.sin(a) * g.ry * r;
    const p = { x: g.x + u * Math.cos(g.rot) - v * Math.sin(g.rot), y: g.y + u * Math.sin(g.rot) + v * Math.cos(g.rot) };
    if (!inEllipse(g, p.x, p.y, -2)) continue;
    const near = c.tiers.some((t) => {
      const d = (p.x - t.x) * t.nx + (p.y - t.y) * t.ny;
      return d > -1.5 && d < t.width + 1.5;
    });
    if (!near) return p;
  }
  return null;
}

function isValid(c) {
  // Water may only touch the green on purpose (island greens): walk around
  // the green a couple of metres outside the fringe and look for water.
  const g = c.green;
  let dry = true;
  for (let i = 0; i < 32 && !c.island; i++) {
    const a = (i / 32) * 2 * Math.PI;
    const u = Math.cos(a) * (g.rx + FRINGE + 2);
    const v = Math.sin(a) * (g.ry + FRINGE + 2);
    const x = g.x + u * Math.cos(g.rot) - v * Math.sin(g.rot);
    const y = g.y + u * Math.sin(g.rot) + v * Math.cos(g.rot);
    if (c.water.some((w) => inEllipse(w, x, y)) || c.creeks.some((k) => distToPolyline(k.points, x, y) <= k.halfWidth)) dry = false;
  }
  return dry
    && surfaceAt(c, c.tee.x, c.tee.y) === 'tee'
    && surfaceAt(c, c.hole.x, c.hole.y) === 'green'
    && !tierAt(c, c.hole.x, c.hole.y);
}

// ---------- Dates ----------

export const LAUNCH_DATE = '2026-12-14';
export const MAX_STROKES = 10;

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

// ---------- Scoring and sharing ----------

export function scoreName(strokes, par) {
  if (strokes === 1) return 'Hole in one';
  const diff = strokes - par;
  const names = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double bogey', 3: 'Triple bogey' };
  return names[diff] ?? `+${diff}`;
}

export function scoreEmoji(strokes, par) {
  if (strokes === 1) return '⛳';
  const diff = strokes - par;
  if (diff <= -2) return '🦅';
  if (diff === -1) return '🐦';
  if (diff === 0) return '🟩';
  if (diff === 1) return '🟨';
  return '🟥';
}

export const formatDiff = (d) => (d === 0 ? 'E' : d > 0 ? `+${d}` : `−${-d}`);

export function shareText(number, holes, scores, url) {
  const total = scores.reduce((a, b) => a + b, 0);
  const par = holes.slice(0, scores.length).reduce((a, h) => a + h.par, 0);
  const row = scores.map((s, i) => scoreEmoji(s, holes[i].par)).join('');
  return `Daily Round #${number} · ${total} strokes (${formatDiff(total - par)})\n${row}${url ? `\n${url}` : ''}`;
}
