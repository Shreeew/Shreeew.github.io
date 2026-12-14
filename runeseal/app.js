import { buildShape, slotPose, findSnap, nearestEquivalent, rotate, angleDistance } from './engine.js';
import { SETS, generateSeal } from './seals.js';

const NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const svg = $('board');
const layers = { trace: $('trace'), locked: $('locked'), free: $('free') };
const handle = { g: $('handle'), line: $('handle-line'), knob: $('handle-knob'), arrow: $('handle-arrow') };

const MIN_WORLD = 1180; // smallest side of the view in world coordinates
const TOL = { distance: 46, angle: 18 };

let state = null;
let vb = { x: -590, y: -590, w: 1180, h: 1180 };
let soundOn = true;
let arrowScale = 1;

// ---------- setup ----------

function makeEl(name, attr = {}, parent) {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attr)) el.setAttribute(k, v);
  if (parent) parent.appendChild(el);
  return el;
}

function loadSet(set) {
  const shapeMap = Object.fromEntries(set.shapes.map((d) => [d.id, buildShape(d)]));
  const slots = set.slots.map((s, i) => ({ ...s, id: i, filled: false }));
  for (const l of Object.values(layers)) l.replaceChildren();
  svg.classList.remove('complete');
  $('done').open && $('done').close();

  // Trace (outline of the finished seal)
  for (const s of slots) {
    const shape = shapeMap[s.shape];
    const { x, y, rot } = slotPose(s, shape);
    const g = makeEl('g', { transform: `translate(${x} ${y}) rotate(${rot})` }, layers.trace);
    makeEl('path', { d: shape.stroke }, g);
    if (shape.fill) makeEl('path', { d: shape.fill, class: 'fill' }, g);
  }

  const pieces = slots.map((s, i) => {
    const shape = shapeMap[s.shape];
    const el = makeEl('g', { class: 'piece', tabindex: 0, 'aria-label': shape.name }, layers.free);
    makeEl('path', { class: 'hit', d: shape.stroke + shape.fill }, el);
    makeEl('path', { class: 'stroke', d: shape.stroke }, el);
    if (shape.fill) makeEl('path', { class: 'fill', d: shape.fill }, el);
    const p = { id: i, shape: s.shape, x: 0, y: 0, rot: 0, locked: false, el };
    el.addEventListener('pointerdown', (e) => pressPiece(e, p));
    el.addEventListener('focus', () => select(p));
    return p;
  });

  state = { set, shapeMap, slots, pieces, selected: null, start: null, end: null, helped: false, snaps: 0 };
  updateViewBox();
  shuffle();
  $('set').value = set.id.startsWith('seed-') ? 'random' : set.id;
  info(`${set.name}: ${pieces.length} runes. Drag them into place, and rotate with the handle, two fingers, the scroll wheel or Q/E.`);
}

function shuffle() {
  const t = state;
  for (const s of t.slots) s.filled = false;
  t.start = null;
  t.end = null;
  t.helped = false;
  t.snaps = 0;
  svg.classList.remove('complete');
  for (const p of t.pieces) {
    p.locked = false;
    p.el.classList.remove('locked', 'blink', 'selected');
    p.el.setAttribute('tabindex', 0);
    layers.free.appendChild(p.el);
    placeRandomly(p);
  }
  select(null);
  updateStatus();
}

function placeRandomly(p) {
  const shape = state.shapeMap[p.shape];
  const margin = Math.min(shape.radius, 280) + 15;
  const inside = (x, y) => ({
    x: Math.min(vb.x + vb.w - margin, Math.max(vb.x + margin, x)),
    y: Math.min(vb.y + vb.h - margin, Math.max(vb.y + margin, y)),
  });
  let pos = null;
  for (let attempt = 0; attempt < 60 && !pos; attempt++) {
    const x = vb.x + margin + Math.random() * (vb.w - 2 * margin);
    const y = vb.y + margin + Math.random() * (vb.h - 2 * margin);
    if (Math.hypot(x, y) > 560 || attempt > 45) pos = { x, y };
  }
  pos = inside(pos.x, pos.y);
  p.x = pos.x;
  p.y = pos.y;
  p.rot = Math.round(Math.random() * 72) * 5;
  // Don't let a piece start so close that it snaps in by itself
  if (findSnap(p, state.slots, state.shapeMap, { distance: 120, angle: 40 })) p.rot += 90;
  draw(p);
}

// ---------- drawing ----------

function draw(p) {
  p.el.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${p.rot.toFixed(1)})`);
  if (p === state.selected) drawHandle();
}

function handleDistance(p) {
  const r = state.shapeMap[p.shape].radius;
  return Math.max(110, Math.min(r * 0.55 + 70, 220));
}

function drawHandle() {
  const p = state.selected;
  if (!p || p.locked) {
    handle.g.style.display = 'none';
    return;
  }
  handle.g.style.display = '';
  const [dx, dy] = rotate([0, -handleDistance(p)], p.rot);
  const hx = p.x + dx;
  const hy = p.y + dy;
  Object.entries({ x1: p.x, y1: p.y, x2: hx, y2: hy }).forEach(([k, v]) => handle.line.setAttribute(k, v));
  handle.knob.setAttribute('cx', hx);
  handle.knob.setAttribute('cy', hy);
  handle.arrow.setAttribute('transform', `translate(${hx} ${hy}) rotate(${p.rot}) scale(${arrowScale})`);
}

function updateViewBox() {
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const s = Math.min(r.width, r.height) / MIN_WORLD;
  const w = r.width / s;
  const h = r.height / s;
  vb = { x: -w / 2, y: -h / 2, w, h };
  svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  // The hit area and the handle should be big enough for a finger, whatever the screen size
  svg.style.setProperty('--hit', `${Math.max(44, 40 / s)}px`);
  handle.knob.setAttribute('r', Math.max(22, 20 / s));
  arrowScale = Math.max(1, 20 / s / 22);
  if (!state) return;
  for (const p of state.pieces) {
    if (p.locked) continue;
    p.x = Math.min(vb.x + vb.w - 40, Math.max(vb.x + 40, p.x));
    p.y = Math.min(vb.y + vb.h - 40, Math.max(vb.y + 40, p.y));
    draw(p);
  }
}

// ---------- selection and status ----------

function select(p) {
  const t = state;
  if (t.selected) t.selected.el.classList.remove('selected');
  t.selected = p && !p.locked ? p : null;
  if (t.selected) {
    t.selected.el.classList.add('selected');
    layers.free.appendChild(t.selected.el); // on top
    const shape = t.shapeMap[p.shape];
    const same = t.slots.filter((s) => s.shape === p.shape);
    const filled = same.filter((s) => s.filled).length;
    info(same.length > 1 ? `${shape.name} · ${filled} of ${same.length} in place` : shape.name);
  }
  drawHandle();
}

function info(text) {
  $('info').textContent = text;
}

function updateStatus() {
  const t = state;
  const placed = t.slots.filter((s) => s.filled).length;
  $('counter').textContent = `${placed}/${t.slots.length}`;
  $('time').textContent = formatTime(t.start ? (t.end ?? performance.now()) - t.start : 0);
}

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

setInterval(() => state && state.start && !state.end && updateStatus(), 500);

// ---------- pointer: drag, rotate, two fingers ----------

const pointers = new Map();
let mode = null; // 'drag' | 'rotate' | 'two'
let anchor = null;

function toWorld(e) {
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  return { x: p.x, y: p.y };
}

const angleTo = (from, to) => (Math.atan2(to.x - from.x, -(to.y - from.y)) * 180) / Math.PI;

function startClock() {
  if (!state.start) state.start = performance.now();
}

function pressPiece(e, p) {
  if (p.locked || state.end) return;
  e.preventDefault();
  e.stopPropagation();
  select(p);
  startClock();
  svg.setPointerCapture(e.pointerId);
  const pt = toWorld(e);
  pointers.set(e.pointerId, pt);
  if (pointers.size >= 2) return startTwoFingers();
  mode = 'drag';
  anchor = { dx: p.x - pt.x, dy: p.y - pt.y };
}

handle.knob.addEventListener('pointerdown', (e) => {
  const p = state.selected;
  if (!p) return;
  e.preventDefault();
  e.stopPropagation();
  svg.setPointerCapture(e.pointerId);
  const pt = toWorld(e);
  pointers.set(e.pointerId, pt);
  mode = 'rotate';
  anchor = { rot0: p.rot, v0: angleTo(p, pt) };
});

function startTwoFingers() {
  const p = state.selected;
  const [p1, p2] = [...pointers.values()];
  mode = 'two';
  anchor = {
    rot0: p.rot,
    v0: angleTo(p1, p2),
    x0: p.x,
    y0: p.y,
    mx: (p1.x + p2.x) / 2,
    my: (p1.y + p2.y) / 2,
  };
}

svg.addEventListener('pointerdown', (e) => {
  // A hit on the background. If a piece is already under a finger, this becomes finger number two.
  if (state.selected && pointers.size === 1 && mode === 'drag') {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, toWorld(e));
    startTwoFingers();
    return;
  }
  if (!mode) select(null);
});

svg.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const pt = toWorld(e);
  pointers.set(e.pointerId, pt);
  const p = state.selected;
  if (!p) return;
  if (mode === 'drag') {
    p.x = pt.x + anchor.dx;
    p.y = pt.y + anchor.dy;
  } else if (mode === 'rotate') {
    p.rot = anchor.rot0 + (angleTo(p, pt) - anchor.v0);
    if (e.shiftKey) p.rot = Math.round(p.rot / 15) * 15;
  } else if (mode === 'two' && pointers.size >= 2) {
    const [p1, p2] = [...pointers.values()];
    p.rot = anchor.rot0 + (angleTo(p1, p2) - anchor.v0);
    p.x = anchor.x0 + (p1.x + p2.x) / 2 - anchor.mx;
    p.y = anchor.y0 + (p1.y + p2.y) / 2 - anchor.my;
  }
  draw(p);
});

function releasePointer(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  const p = state.selected;
  if (mode === 'two' && pointers.size === 1 && p) {
    const pt = [...pointers.values()][0];
    mode = 'drag';
    anchor = { dx: p.x - pt.x, dy: p.y - pt.y };
    return;
  }
  if (pointers.size === 0) {
    mode = null;
    if (p) trySnap(p);
  }
}
svg.addEventListener('pointerup', releasePointer);
svg.addEventListener('pointercancel', releasePointer);

let wheelTimer = null;
svg.addEventListener(
  'wheel',
  (e) => {
    const p = state.selected;
    if (!p) return;
    e.preventDefault();
    startClock();
    p.rot += Math.sign(e.deltaY || e.deltaX) * (e.shiftKey ? 5 : 15);
    draw(p);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => trySnap(p), 300);
  },
  { passive: false },
);

window.addEventListener('keydown', (e) => {
  const p = state.selected;
  if (e.key === 'Escape') return select(null);
  if (!p || e.target.tagName === 'SELECT') return;
  const step = e.shiftKey ? 40 : 10;
  const actions = {
    q: () => (p.rot -= e.shiftKey ? 5 : 15),
    e: () => (p.rot += e.shiftKey ? 5 : 15),
    ArrowLeft: () => (p.x -= step),
    ArrowRight: () => (p.x += step),
    ArrowUp: () => (p.y -= step),
    ArrowDown: () => (p.y += step),
    Enter: () => trySnap(p),
    ' ': () => trySnap(p),
  };
  const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!action) return;
  e.preventDefault();
  startClock();
  action();
  draw(p);
});

// ---------- snapping, locking and victory ----------

function animate(p, target, ms = 220) {
  return new Promise((done) => {
    const from = { x: p.x, y: p.y, rot: p.rot };
    const sym = state.shapeMap[p.shape].sym;
    const toRot = nearestEquivalent(p.rot, target.rot, sym);
    const t0 = performance.now();
    const frame = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      p.x = from.x + (target.x - from.x) * e;
      p.y = from.y + (target.y - from.y) * e;
      p.rot = from.rot + (toRot - from.rot) * e;
      draw(p);
      if (k < 1) requestAnimationFrame(frame);
      else done();
    };
    requestAnimationFrame(frame);
  });
}

async function trySnap(p) {
  if (p.locked) return;
  const hit = findSnap(p, state.slots, state.shapeMap, TOL);
  if (!hit) return;
  hit.slot.filled = true;
  await lock(p, hit.target);
}

async function lock(p, target) {
  p.locked = true;
  if (state.selected === p) select(null);
  await animate(p, target);
  p.el.classList.add('locked', 'blink');
  p.el.removeAttribute('tabindex');
  layers.locked.appendChild(p.el);
  state.snaps++;
  chime(state.snaps / state.slots.length);
  const shape = state.shapeMap[p.shape];
  info(`${shape.name} is in place.`);
  updateStatus();
  if (state.slots.every((s) => s.filled)) complete();
}

function complete() {
  const t = state;
  if (t.end) return;
  t.end = performance.now();
  if (!t.start) t.start = t.end;
  updateStatus();
  select(null);
  svg.classList.add('complete');
  const wave = $('shockwave');
  wave.classList.remove('go');
  void wave.getBBox();
  wave.classList.add('go');
  chord();
  setTimeout(() => {
    $('done-text').textContent = t.helped
      ? `${t.set.name} assembled itself. Try doing it by hand!`
      : `You assembled ${t.set.name.replace(/^The /, 'the ')} from ${t.slots.length} runes in ${formatTime(t.end - t.start)}.`;
    $('done').show();
  }, 1400);
}

async function solve() {
  const t = state;
  if (t.end) return;
  t.helped = true;
  const waiting = t.pieces.filter((p) => !p.locked);
  let i = 0;
  for (const p of waiting) {
    const free = t.slots.filter((s) => !s.filled && s.shape === p.shape);
    // Pick the free slot that is closest, so the pieces fly as short as possible
    const shape = t.shapeMap[p.shape];
    free.sort((a, c) => {
      const pa = slotPose(a, shape);
      const pc = slotPose(c, shape);
      return Math.hypot(p.x - pa.x, p.y - pa.y) + angleDistance(p.rot, pa.rot, shape.sym) -
        (Math.hypot(p.x - pc.x, p.y - pc.y) + angleDistance(p.rot, pc.rot, shape.sym));
    });
    const slot = free[0];
    slot.filled = true;
    const target = slotPose(slot, shape);
    setTimeout(() => {
      p.locked = true;
      animate(p, target, 700).then(() => {
        p.locked = false;
        lock(p, target);
      });
    }, i++ * 90);
  }
}

// ---------- sound (Web Audio, no files) ----------

let audioContext = null;
function tone(frequency, start, duration, volume = 0.08) {
  if (!soundOn) return;
  audioContext ??= new (window.AudioContext || window.webkitAudioContext)();
  const ctx = audioContext;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(volume, t0 + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.05);
}

const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]; // pentatonic
function chime(share) {
  const semitone = SCALE[Math.min(SCALE.length - 1, Math.floor(share * (SCALE.length - 1)))];
  const f = 220 * Math.pow(2, semitone / 12);
  tone(f, 0, 0.9);
  tone(f * 2, 0.02, 0.6, 0.03);
}
function chord() {
  [220, 277.18, 329.63, 440, 554.37].forEach((f, i) => tone(f, i * 0.09, 2.6, 0.05));
}

// ---------- buttons and URL ----------

// Older links used Norwegian names (#frø=42, #ringsegl, #solhjul), so those still work.
const OLD_SET_NAMES = { ringsegl: 'ring-seal', solhjul: 'sun-wheel' };

function setFromHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  const m = h.match(/^(?:seed|fr(?:ø|o))=(\d+)$/);
  if (m) return generateSeal(Number(m[1]));
  return SETS[OLD_SET_NAMES[h] || h] || SETS['ring-seal'];
}

function newRandom() {
  const seed = Math.floor(Math.random() * 1e6);
  location.hash = `seed=${seed}`;
}

$('set').addEventListener('change', (e) => {
  if (e.target.value === 'random') newRandom();
  else location.hash = e.target.value;
});
$('shuffle').addEventListener('click', () => shuffle());
$('solve').addEventListener('click', solve);
$('hint').addEventListener('click', (e) => {
  const on = svg.classList.toggle('hint');
  e.currentTarget.setAttribute('aria-pressed', on);
});
$('sound').addEventListener('click', (e) => {
  soundOn = !soundOn;
  e.currentTarget.setAttribute('aria-pressed', soundOn);
});
$('again').addEventListener('click', () => {
  $('done').close();
  shuffle();
});
$('new').addEventListener('click', () => {
  $('done').close();
  newRandom();
});

window.addEventListener('hashchange', () => loadSet(setFromHash()));
new ResizeObserver(() => updateViewBox()).observe(svg);

loadSet(setFromHash());

// For testing and for the curious in the console
window.runeseal = { get state() { return state; }, solve, shuffle };
