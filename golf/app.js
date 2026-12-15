import {
  FRINGE, MAX_STROKES, formatDiff, hashString, localDateString, mulberry32, scoreEmoji, scoreName, shareText, slopeAt, surfaceAt, tierAt,
} from './course.js';
import { HOLES, ROUND_LENGTH, dailyRound, getHole } from './holes.js';
import {
  CLUBS, DT, HOLE_RADIUS, LIE, SHOTS, SPINS, canUseClub, clubById, flight, isPutt, lieFactor, noiseFrom, shotById,
  simulateShot, spread, suggestClub,
} from './physics.js';

const $ = (id) => document.getElementById(id);
const STATS_KEY = 'golf:round-stats';
const today = localDateString();
const roundKey = `golf:round:${today}`;
const canvas = $('course');
const ctx = canvas.getContext('2d');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const SURFACE_NAME = { tee: 'Tee', fairway: 'Fairway', green: 'Green', rough: 'Rough', sand: 'Bunker' };

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

// ---------- Game state ----------
// A round is 9 holes; `play` is the hole being played right now.

const daily = dailyRound(today);
let mode = 'daily';
let round; // { ids, index, scores, play }
let course;
let image; // pre-rendered static course
let play; // { ball, strokes, trail, paths, done, holed }
let phase = 'aim'; // 'aim' | 'flying' | 'hole-done' | 'round-done'
let shot = null; // the shot being animated
const aim = { angle: 0, power: 0.5, visible: false };
const sel = { club: 'driver', shot: 'normal', spin: 'none' }; // chosen club, shot type and spin
let drag = null;

function freshPlay(c) {
  return { ball: { ...c.tee }, strokes: 0, trail: [], paths: [], done: false, holed: false };
}

function startHole() {
  course = getHole(round.ids[round.index]);
  image = renderCourseImage(course);
  if (!round.play) round.play = freshPlay(course);
  play = round.play;
  shot = null;
  aim.visible = false;
  aim.angle = angleToHole();
  aim.power = 0.5;
  camera.snap = true;
  resetSelection();

  const daily = mode === 'daily';
  $('round-title').textContent = daily ? `Daily Round #${round.number}` : 'Practice';
  $('reroll').hidden = daily;
  $('hole-name').textContent = daily ? `Hole ${round.index + 1} · ${course.name}` : course.name;
  $('hole-meta').innerHTML = `Par <strong>${course.par}</strong> · <strong>${course.length} m</strong>`;
  $('hole-about').textContent = `Inspired by ${course.inspiration}. ${course.about}`;
  $('wind-arrow').style.transform = `rotate(${course.wind.angle}rad)`;
  $('wind-arrow').style.visibility = course.wind.speed ? 'visible' : 'hidden';
  $('wind-speed').textContent = course.wind.speed ? `${course.wind.speed} m/s` : 'No wind';
  renderScorecard();
  updateHud();

  if (round.scores.length === round.ids.length) { phase = 'round-done'; showRoundResult(); }
  else if (play.done) { phase = 'hole-done'; showHoleResult(); }
  else { phase = 'aim'; $('result').hidden = true; }
  status(introText());
  requestDraw();
}

const ballSurface = () => surfaceAt(course, play.ball.x, play.ball.y);
const angleToHole = () => Math.atan2(course.hole.y - play.ball.y, course.hole.x - play.ball.x);
const distToHole = () => Math.hypot(course.hole.x - play.ball.x, course.hole.y - play.ball.y);

function introText() {
  if (play.done) return '';
  const first = mode === 'daily' && round.index === 0 && play.strokes === 0;
  if (first) return 'Drag back and let go, like a slingshot. A longer drag hits harder.';
  if (play.strokes === 0) return '';
  if (isPutt(ballSurface())) return 'On the green! The arrows show which way the green slopes.';
  return '';
}

function status(text) { $('status').textContent = text; }

function updateHud() {
  $('strokes').textContent = play.strokes;
  $('to-pin').textContent = play.holed ? '–' : `${Math.round(distToHole())} m`;
  const s = ballSurface();
  const lie = LIE[s] && LIE[s] < 1 ? ` (${Math.round(LIE[s] * 100)} % distance)` : '';
  $('lie').textContent = play.holed ? 'In the hole' : `${SURFACE_NAME[s] ?? ''}${lie}`;
}

// Scorecard: one cell per hole. Birdies get a circle and bogeys a square,
// like on a real card.
function renderScorecard() {
  const card = $('scorecard');
  card.hidden = mode !== 'daily';
  if (card.hidden) return;
  card.replaceChildren(...round.ids.map((id, i) => {
    const li = document.createElement('li');
    const par = round.pars[i];
    const s = round.scores[i];
    li.innerHTML = `<span class="n">${i + 1}</span><span class="s">${s ?? par}</span>`;
    if (s === undefined) li.classList.add('todo');
    else li.dataset.diff = String(Math.max(-2, Math.min(2, s - par)));
    if (i === round.index && s === undefined) li.classList.add('current');
    li.title = `Hole ${i + 1}, par ${par}${s !== undefined ? `: ${s} ${s === 1 ? 'stroke' : 'strokes'}` : ''}`;
    return li;
  }));
  const done = round.scores.length;
  const diff = round.scores.reduce((a, s, i) => a + s - round.pars[i], 0);
  $('round-score').textContent = done ? formatDiff(diff) : '';
}

// ---------- Club, shot type and spin ----------

// What actually gets hit: on the green it is always the putter, and the
// shot type and spin only matter for full shots.
function currentShot() {
  if (clubById(sel.club).putter) return { club: 'putter', shot: 'normal', spin: 'none' };
  return { ...sel };
}

// Before each shot: suggest a club for the distance, back to a normal shot.
function resetSelection() {
  sel.club = suggestClub(ballSurface(), distToHole());
  sel.shot = 'normal';
  sel.spin = 'none';
  renderControls();
}

function choice(list, current, onPick, label, extra = () => '') {
  return list.map((item) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(item.id === current));
    b.innerHTML = `${label(item)}${extra(item)}`;
    b.title = item.name;
    b.addEventListener('click', () => { onPick(item.id); renderControls(); if (aim.visible) status(aimText()); requestDraw(); });
    return b;
  });
}

function renderControls() {
  const surface = ballSurface();
  const putting = clubById(sel.club).putter;
  const clubs = choice(CLUBS, sel.club, (id) => { sel.club = id; }, (c) => `<b>${c.short}</b>`,
    (c) => (c.putter ? '<small>putt</small>' : `<small>${Math.round(c.carry * lieFactor(c, surface))} m</small>`));
  clubs.forEach((b, i) => { b.disabled = !canUseClub(CLUBS[i], surface); });
  $('clubs').replaceChildren(...clubs);
  const shots = choice(SHOTS, sel.shot, (id) => { sel.shot = id; }, (t) => t.name);
  const spins = choice(SPINS, sel.spin, (id) => { sel.spin = id; }, (t) => t.name);
  for (const b of [...shots, ...spins]) b.disabled = putting;
  $('shots').replaceChildren(...shots);
  $('spins').replaceChildren(...spins);
}

// ---------- Shooting ----------

function shoot(angle, power) {
  if (phase !== 'aim' || power < (isPutt(ballSurface()) ? 0.0005 : 0.02)) return;
  const from = { ...play.ball };
  // The miss for this stroke comes from the date, the hole and the stroke
  // number, so everyone gets the same luck on the same shot.
  const seed = mode === 'daily'
    ? hashString(`golf-spread:${today}:${course.id}:${play.strokes}`)
    : Math.floor(Math.random() * 2 ** 32);
  const result = simulateShot(course, from, angle, power, { ...currentShot(), noise: noiseFrom(mulberry32(seed)) });
  play.strokes += 1;
  phase = 'flying';
  aim.visible = false;
  shot = { from, result, t: 0, speed: isPutt(ballSurface()) ? 1.2 : 1.7 };
  if (reduceMotion) shot.t = result.frames.length * DT;
  status('');
  requestDraw();
}

function finishShot() {
  const { result, from } = shot;
  const path = result.frames.filter((_, i) => i % 6 === 0).map((f) => [round1(f.x), round1(f.y)]);
  path.push([round1(result.end.x), round1(result.end.y)]);
  play.paths.push(path);
  shot = null;

  if (result.outcome === 'holed') {
    play.holed = true;
    play.ball = { ...course.hole };
    play.trail.push('holed');
  } else if (result.outcome === 'water' || result.outcome === 'out') {
    play.strokes += 1; // penalty stroke
    play.trail.push(result.outcome);
    play.ball = from;
    status(result.outcome === 'water'
      ? 'Splash! One penalty stroke. You hit again from the same spot.'
      : 'Out of bounds. One penalty stroke, and you hit again.');
  } else {
    play.ball = result.end;
    play.trail.push(result.surface);
    const odd = { plug: 'Plugged! It stopped dead where it landed. ', kick: 'Bad kick! It hit something hard and bounced off sideways. ' };
    status((odd[result.event] ?? '') + afterShotText(result.surface));
  }

  if (play.holed || play.strokes >= MAX_STROKES) {
    play.done = true;
    round.scores.push(play.strokes);
    if (round.scores.length === round.ids.length) {
      phase = 'round-done';
      if (mode === 'daily') recordStats();
      showRoundResult();
    } else {
      phase = 'hole-done';
      showHoleResult();
    }
    renderScorecard();
  } else {
    phase = 'aim';
    aim.angle = angleToHole();
    resetSelection();
  }
  persist();
  updateHud();
  requestDraw();
}

function persist() {
  if (mode === 'daily') save(roundKey, round);
}

const round1 = (v) => Math.round(v * 10) / 10;

function afterShotText(surface) {
  const left = Math.round(distToHole());
  if (surface === 'green') {
    if (left <= 2) return 'So close! It is right next to the hole.';
    const tier = tierAt(course, play.ball.x, play.ball.y) ? ' It is on a slope.' : '';
    return `On the green, ${left} m from the hole.${tier}`;
  }
  if (surface === 'sand') return `In the bunker. From here the ball only goes 55 % as far. ${left} m to go.`;
  if (surface === 'rough') return `In the rough. ${left} m to go.`;
  return `${SURFACE_NAME[surface] ?? 'Nice'}! ${left} m to go.`;
}

function nextHole() {
  round.index += 1;
  round.play = null;
  persist();
  startHole();
}

// ---------- Results and stats ----------

function holeTitle() {
  return play.holed ? `${scoreName(play.strokes, course.par)}!` : 'Picked up';
}

function showHoleResult() {
  $('result').hidden = false;
  $('result-title').textContent = holeTitle();
  $('result-sub').textContent = play.holed
    ? `${play.strokes} ${play.strokes === 1 ? 'stroke' : 'strokes'} on a par ${course.par}`
    : `The ball was picked up after ${MAX_STROKES} strokes.`;
  $('result-squares').textContent = '';
  $('next-hole').hidden = false;
  $('next-hole').textContent = mode === 'daily' ? `Next hole (${round.index + 2} of ${round.ids.length}) →` : 'New practice hole →';
  $('round-extra').hidden = true;
  $('new-hole').hidden = true;
}

function showRoundResult() {
  const total = round.scores.reduce((a, b) => a + b, 0);
  const par = round.pars.reduce((a, b) => a + b, 0);
  $('result').hidden = false;
  $('next-hole').hidden = true;
  $('new-hole').hidden = false;
  if (mode !== 'daily') {
    showHoleResult();
    return;
  }
  $('result-title').textContent = `${total} strokes (${formatDiff(total - par)})`;
  $('result-sub').textContent = `Round complete. Last hole: ${holeTitle().replace('!', '').toLowerCase()}.`;
  $('result-squares').textContent = round.scores.map((s, i) => scoreEmoji(s, round.pars[i])).join('');
  $('round-extra').hidden = false;
  const stats = load(STATS_KEY, { played: 0, streak: 0, totalDiff: 0, best: null });
  $('stat-played').textContent = stats.played;
  $('stat-streak').textContent = stats.streak;
  $('stat-best').textContent = stats.best === null ? '–' : formatDiff(stats.best);
  tickCountdown();
}

function recordStats() {
  const stats = load(STATS_KEY, { played: 0, streak: 0, totalDiff: 0, best: null, last: null });
  if (stats.last === today) return;
  const diff = round.scores.reduce((a, s, i) => a + s - round.pars[i], 0);
  const yesterday = localDateString(new Date(Date.now() - 86400000));
  stats.streak = stats.last === yesterday ? stats.streak + 1 : 1;
  stats.played += 1;
  stats.totalDiff += diff;
  stats.best = stats.best === null ? diff : Math.min(stats.best, diff);
  stats.last = today;
  save(STATS_KEY, stats);
}

let countdownTimer;
function tickCountdown() {
  clearTimeout(countdownTimer);
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const s = Math.max(0, Math.floor((midnight - now) / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  $('countdown').textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  if (s === 0) location.reload();
  else countdownTimer = setTimeout(tickCountdown, 1000);
}

$('share').addEventListener('click', async () => {
  const holes = round.pars.map((par) => ({ par }));
  const text = shareText(round.number, holes, round.scores, location.href.split(/[?#]/)[0]);
  try {
    if (navigator.share) await navigator.share({ text });
    else {
      await navigator.clipboard.writeText(text);
      $('share-status').textContent = 'Copied to clipboard.';
    }
  } catch { /* user cancelled */ }
});

$('next-hole').addEventListener('click', () => (mode === 'daily' ? nextHole() : newPractice()));
$('new-hole').addEventListener('click', () => setMode('practice', true));
$('reroll').addEventListener('click', () => { if (phase !== 'flying') newPractice(); });

// ---------- Modes ----------

let practice = null;

function setMode(next, forceNew = false) {
  mode = next;
  for (const b of document.querySelectorAll('.mode-tabs button')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  if (mode === 'daily') {
    const saved = load(roundKey, null);
    round = saved?.ids?.join() === daily.ids.join() ? saved : { ...daily, index: 0, scores: [], play: null };
    startHole();
  } else if (forceNew || !practice) newPractice();
  else { round = practice; startHole(); }
}

// Practice: any hole from the collection, one at a time.
function newPractice(id) {
  const pick = id ?? HOLES[Math.floor(Math.random() * HOLES.length)].id;
  practice = { ids: [pick], pars: [getHole(pick).par], index: 0, scores: [], play: null };
  round = practice;
  mode = 'practice';
  for (const b of document.querySelectorAll('.mode-tabs button')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  startHole();
}

for (const b of document.querySelectorAll('.mode-tabs button')) {
  b.addEventListener('click', () => setMode(b.dataset.mode));
}

// ---------- Camera ----------
// Shows a box around the ball and the green (and, mid-shot, where the ball
// will end up), so the view zooms in as you get closer to the hole.

const camera = { cx: 0, cy: 0, scale: 1, snap: true };
let view = { w: 1, h: 1 };

function cameraTarget() {
  const overview = Math.min(view.w / course.width, view.h / course.height) * 0.96;
  // When the hole is finished, show all of it with every shot drawn on.
  if ((phase === 'hole-done' || phase === 'round-done') && !shot) return { cx: course.width / 2, cy: course.height / 2, scale: overview };
  const pts = [play.ball, course.green];
  if (shot) pts.push(shot.from, shot.result.end);
  const onGreen = !shot && isPutt(ballSurface()) || shot && isPutt(surfaceAt(course, shot.from.x, shot.from.y));
  const pad = onGreen ? 5 : 25;
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const p of pts) {
    const r = p === course.green ? Math.max(course.green.rx, course.green.ry) + FRINGE : 0;
    minX = Math.min(minX, p.x - r); maxX = Math.max(maxX, p.x + r);
    minY = Math.min(minY, p.y - r); maxY = Math.max(maxY, p.y + r);
  }
  minX -= pad; maxX += pad; minY -= pad; maxY += pad;
  const scale = Math.max(overview, Math.min(view.w / (maxX - minX), view.h / (maxY - minY), 40));
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, scale };
}

function updateCamera() {
  const t = cameraTarget();
  const k = camera.snap || reduceMotion ? 1 : 0.08;
  camera.snap = false;
  camera.cx += (t.cx - camera.cx) * k;
  camera.cy += (t.cy - camera.cy) * k;
  camera.scale += (t.scale - camera.scale) * k;
  return Math.abs(t.scale - camera.scale) / t.scale > 0.002 || Math.hypot(t.cx - camera.cx, t.cy - camera.cy) > 0.05;
}

const toScreen = (x, y) => [(x - camera.cx) * camera.scale + view.w / 2, (y - camera.cy) * camera.scale + view.h / 2];

// ---------- Static course image ----------

const PX_PER_M = 3;
const MAX_PUTT_M = 25;
const COLORS = {
  out: '#456b30', rough: '#5e8b40', fairway: '#79ad4c', fairwayStripe: '#84b856', fringe: '#6ea445',
  green: '#95cf69', greenLight: '#a6da7b', sand: '#eadcb0', sandRim: '#c8b37d', water: '#3f86b8',
  waterEdge: '#2f6f9c', ripple: '#86bde0', treeShadow: 'rgb(20 35 15 / 0.35)', tree: '#2f5a2a', treeTop: '#43773a',
};

function renderCourseImage(c) {
  const img = document.createElement('canvas');
  img.width = Math.ceil(c.width * PX_PER_M);
  img.height = Math.ceil(c.height * PX_PER_M);
  const g = img.getContext('2d');
  g.scale(PX_PER_M, PX_PER_M);

  // Rough with a little speckle so it doesn't look flat.
  g.fillStyle = COLORS.rough;
  g.fillRect(0, 0, c.width, c.height);
  const rand = mulberry32(c.seed ^ 0x9e3779b9);
  for (let i = 0; i < c.width * c.height * 0.12; i++) {
    g.fillStyle = rand() < 0.5 ? 'rgb(0 0 0 / 0.07)' : 'rgb(255 255 255 / 0.05)';
    g.fillRect(rand() * c.width, rand() * c.height, 0.7, 0.7);
  }

  // Fairway with mowing stripes, drawn on its own layer so the stripes can
  // be clipped to the fairway shape with 'source-atop'.
  const layer = document.createElement('canvas');
  layer.width = img.width;
  layer.height = img.height;
  const f = layer.getContext('2d');
  f.scale(PX_PER_M, PX_PER_M);
  f.lineCap = 'round';
  f.lineJoin = 'round';
  f.strokeStyle = COLORS.fairway;
  f.fillStyle = COLORS.fairway;
  for (const fw of c.fairways) {
    f.lineWidth = fw.halfWidth * 2;
    f.beginPath();
    fw.points.forEach((p, i) => (i ? f.lineTo(p.x, p.y) : f.moveTo(p.x, p.y)));
    f.stroke();
  }
  const t = c.teeBox;
  f.fillRect(t.x - t.w / 2, t.y - t.h / 2, t.w, t.h);
  f.globalCompositeOperation = 'source-atop';
  f.fillStyle = COLORS.fairwayStripe;
  for (let y = 0; y < c.height; y += 16) f.fillRect(0, y, c.width, 8);
  g.drawImage(layer, 0, 0, c.width, c.height);

  // Tee markers.
  for (const dx of [-t.w / 2 + 1.5, t.w / 2 - 1.5]) {
    g.fillStyle = '#f4f1e8';
    g.beginPath();
    g.arc(t.x + dx, t.y - t.h / 2 + 1.5, 0.9, 0, 2 * Math.PI);
    g.fill();
  }

  // Creeks: a thick round-capped line, with a darker bank underneath.
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const k of c.creeks) {
    for (const [extra, color] of [[1.2, COLORS.waterEdge], [0, COLORS.water]]) {
      g.strokeStyle = color;
      g.lineWidth = (k.halfWidth + extra) * 2;
      g.beginPath();
      k.points.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.stroke();
    }
  }

  for (const w of c.water) {
    ellipsePath(g, w, 0);
    g.fillStyle = COLORS.water;
    g.fill();
    g.lineWidth = 1.2;
    g.strokeStyle = COLORS.waterEdge;
    g.stroke();
    // A few ripples.
    g.strokeStyle = COLORS.ripple;
    g.lineWidth = 0.5;
    for (let i = 0; i < 4; i++) {
      const a = rand() * 2 * Math.PI;
      const r = 0.2 + rand() * 0.45;
      const x = w.x + Math.cos(a) * w.rx * r * Math.cos(w.rot) - Math.sin(a) * w.ry * r * Math.sin(w.rot);
      const y = w.y + Math.cos(a) * w.rx * r * Math.sin(w.rot) + Math.sin(a) * w.ry * r * Math.cos(w.rot);
      g.beginPath();
      g.arc(x, y + 3, 4, -Math.PI * 0.75, -Math.PI * 0.25);
      g.stroke();
    }
  }

  return img;
}

function ellipsePath(g, e, grow) {
  g.beginPath();
  g.ellipse(e.x, e.y, e.rx + grow, e.ry + grow, e.rot, 0, 2 * Math.PI);
}

// ---------- Drawing ----------

function resize() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  view = { w: rect.width, h: rect.height };
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  camera.snap = true;
  requestDraw();
}

function draw() {
  const dpr = window.devicePixelRatio || 1;
  const s = camera.scale;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = COLORS.out;
  ctx.fillRect(0, 0, view.w, view.h);

  // World space: metres.
  ctx.save();
  ctx.translate(view.w / 2, view.h / 2);
  ctx.scale(s, s);
  ctx.translate(-camera.cx, -camera.cy);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(image, 0, 0, course.width, course.height);

  // Out-of-bounds line.
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1.5 / s;
  ctx.strokeStyle = 'rgb(255 255 255 / 0.5)';
  ctx.strokeRect(0, 0, course.width, course.height);
  ctx.setLineDash([]);

  // Bunkers are drawn live (not in the image) so they stay sharp up close.
  for (const b of course.bunkers) {
    ellipsePath(ctx, b, 0.6);
    ctx.fillStyle = COLORS.sandRim;
    ctx.fill();
    ellipsePath(ctx, b, 0);
    ctx.fillStyle = COLORS.sand;
    ctx.fill();
  }
  drawGreen(s);

  // Earlier shots as faint dotted lines.
  ctx.lineWidth = 1.5 / s;
  ctx.setLineDash([2 / s, 4 / s]);
  ctx.strokeStyle = 'rgb(255 255 255 / 0.55)';
  for (const path of play.paths) {
    ctx.beginPath();
    path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Trees: shadows first, then crowns with a highlight.
  ctx.fillStyle = COLORS.treeShadow;
  for (const t of course.trees) {
    ctx.beginPath();
    ctx.ellipse(t.x + t.r * 0.45, t.y + t.r * 0.45, t.r * 1.05, t.r, 0, 0, 2 * Math.PI);
    ctx.fill();
  }
  for (const t of course.trees) {
    ctx.fillStyle = COLORS.tree;
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = COLORS.treeTop;
    ctx.beginPath();
    ctx.arc(t.x - t.r * 0.25, t.y - t.r * 0.25, t.r * 0.6, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();

  // Screen space: things that keep a readable pixel size at any zoom.
  drawHoleAndFlag(s);
  if (phase === 'aim' && aim.visible) drawAim(s);
  drawCancelZone();
  drawBall(s);
}

function drawGreen(s) {
  const g = course.green;
  ellipsePath(ctx, g, FRINGE);
  ctx.fillStyle = COLORS.fringe;
  ctx.fill();
  const r = Math.max(g.rx, g.ry);
  const grad = ctx.createRadialGradient(g.x - r * 0.3, g.y - r * 0.3, 0, g.x, g.y, r);
  grad.addColorStop(0, COLORS.greenLight);
  grad.addColorStop(1, COLORS.green);
  ellipsePath(ctx, g, 0);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.save();
  ellipsePath(ctx, g, -0.3);
  ctx.clip();
  // Tiers: the steep bands get a darker shade, darkest at the bottom.
  for (const t of course.tiers) {
    const x0 = t.x;
    const y0 = t.y;
    const lin = ctx.createLinearGradient(x0, y0, x0 + t.nx * t.width, y0 + t.ny * t.width);
    lin.addColorStop(0, 'rgb(30 70 20 / 0.05)');
    lin.addColorStop(1, 'rgb(30 70 20 / 0.28)');
    ctx.fillStyle = lin;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.rotate(Math.atan2(t.ny, t.nx));
    ctx.fillRect(0, -200, t.width, 400);
    ctx.restore();
  }

  // Slope arrows (downhill), only when zoomed in enough to read them.
  if (s >= 7) {
    ctx.lineWidth = 0.18;
    ctx.lineCap = 'round';
    const step = 3;
    for (let y = g.y - r; y <= g.y + r; y += step) {
      for (let x = g.x - r; x <= g.x + r; x += step) {
        const ox = (Math.floor((y - g.y) / step) % 2) * step / 2;
        const slope = slopeAt(course, x + ox, y);
        const m = Math.hypot(slope.x, slope.y);
        ctx.strokeStyle = `rgb(40 80 30 / ${Math.min(0.85, 0.3 + m * 1.2)})`;
        const size = m > 0.8 ? 0.8 : 0.5;
        ctx.save();
        ctx.translate(x + ox, y);
        ctx.rotate(Math.atan2(slope.y, slope.x));
        ctx.beginPath();
        ctx.moveTo(-size, -size);
        ctx.lineTo(size * 0.4, 0);
        ctx.lineTo(-size, size);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

function drawHoleAndFlag(s) {
  const [hx, hy] = toScreen(course.hole.x, course.hole.y);
  const r = Math.max(2.5, HOLE_RADIUS * 0.6 * s);
  ctx.fillStyle = '#16200f';
  ctx.beginPath();
  ctx.arc(hx, hy, r, 0, 2 * Math.PI);
  ctx.fill();
  if (play.holed) return;
  const pole = Math.max(22, Math.min(40, s * 2.5));
  // Shadow, then pole and flag leaning "up" out of the screen.
  ctx.strokeStyle = 'rgb(0 0 0 / 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(hx + pole * 0.5, hy + pole * 0.25);
  ctx.stroke();
  ctx.strokeStyle = '#f6f3ea';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(hx, hy - pole);
  ctx.stroke();
  ctx.fillStyle = '#d9473b';
  ctx.beginPath();
  ctx.moveTo(hx + 1, hy - pole);
  ctx.lineTo(hx + 1 + pole * 0.5, hy - pole + pole * 0.17);
  ctx.lineTo(hx + 1, hy - pole + pole * 0.34);
  ctx.fill();
}

function currentBall() {
  if (!shot) return { ...play.ball, z: 0 };
  const frames = shot.result.frames;
  const i = Math.min(frames.length - 1, Math.floor(shot.t / DT));
  return frames[i];
}

function drawBall(s) {
  if (play.holed && !shot) return;
  const b = currentBall();
  const [x, y] = toScreen(b.x, b.y);
  const r = Math.max(2.8, Math.min(6, 0.14 * s)) * (1 + b.z / 25);
  const lift = b.z * Math.max(0.7, s * 0.6);
  ctx.fillStyle = 'rgb(0 0 0 / 0.3)';
  ctx.beginPath();
  ctx.ellipse(x + b.z * 0.15 * s, y + b.z * 0.08 * s, r, r * 0.8, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = 'rgb(0 0 0 / 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y - Math.min(lift, 60), r, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
}

function drawAim(s) {
  const [bx, by] = toScreen(play.ball.x, play.ball.y);
  const surface = ballSurface();
  const opts = currentShot();
  const putt = isPutt(surface);
  const f = flight(surface, aim.power, opts);
  const dist = putt ? MAX_PUTT_M * aim.power : f.carry;
  const curve = putt ? 0 : f.curve;
  const dx = Math.cos(aim.angle);
  const dy = Math.sin(aim.angle);
  // Point at share t of the flight: forward along the aim, curving sideways
  // with t² (a constant sideways push, like the physics).
  const at = (t) => [bx + (dx * dist * t - dy * curve * t * t) * s, by + (dy * dist * t + dx * curve * t * t) * s];
  const [ex, ey] = at(1);

  if (drag) {
    // The "rubber band" from where you pressed to your finger.
    ctx.strokeStyle = 'rgb(255 255 255 / 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(drag.x0, drag.y0);
    ctx.lineTo(drag.x, drag.y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgb(255 255 255 / 0.9)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const [x, y] = at(i / 24);
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  if (putt) {
    const head = 8;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(ex + dx * head, ey + dy * head);
    ctx.lineTo(ex - dy * head * 0.6, ey + dx * head * 0.6);
    ctx.lineTo(ex + dy * head * 0.6, ey - dx * head * 0.6);
    ctx.fill();
    return;
  }
  // The spread: an ellipse about 1.5 standard deviations wide, so most
  // shots land inside it.
  const sp = spread(surface, aim.power, opts);
  const across = Math.max(5, 1.5 * sp.angle * dist * s);
  const along = Math.max(5, 1.5 * sp.carry * dist * s);
  const [px, py] = at(0.98);
  ctx.fillStyle = 'rgb(255 255 255 / 0.15)';
  ctx.beginPath();
  ctx.ellipse(ex, ey, along, across, Math.atan2(ey - py, ex - px), 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(ex, ey, 2.5, 0, 2 * Math.PI);
  ctx.fill();
}

// ---------- Main loop ----------

let raf = 0;
let last = 0;
function requestDraw() {
  if (!raf) raf = requestAnimationFrame(frame);
}
function frame(now) {
  raf = 0;
  const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
  last = now;
  if (shot) {
    shot.t += dt * shot.speed;
    if (shot.t >= shot.result.frames.length * DT) finishShot();
  }
  const moving = updateCamera();
  draw();
  if (shot || moving || drag) requestDraw();
  else last = 0;
}

// ---------- Input ----------

const maxDrag = () => Math.max(110, Math.min(260, Math.min(view.w, view.h) * 0.38));

// Full shots are linear in drag length. Putts use a curve (power = t²) so
// short putts get more finger travel and can be dosed precisely.
function dragToPower(t, putt) {
  const c = Math.min(1, t);
  return putt ? c * c : c;
}

function aimText() {
  const surface = ballSurface();
  const pct = `${Math.round(aim.power * 100)} %`;
  if (isPutt(surface)) {
    const m = MAX_PUTT_M * aim.power;
    return `Putter · rolls about ${m < 3 ? m.toFixed(1) : Math.round(m)} m on the flat`;
  }
  const o = currentShot();
  const d = Math.round(flight(surface, aim.power, o).carry);
  const extras = [o.shot !== 'normal' && shotById(o.shot).name, o.spin !== 'none' && SPINS.find((x) => x.id === o.spin).name]
    .filter(Boolean).map((x) => ` · ${x}`).join('');
  return `${clubById(o.club).name}${extras} · ${pct} · about ${d} m carry`;
}

// Cancelling a shot: drag back into the circle where you pressed and let
// go, press Escape, or put a second finger down.
const CANCEL_RADIUS = 26;

function cancelDrag() {
  if (!drag) return;
  drag = null;
  aim.visible = false;
  status('Shot cancelled.');
  requestDraw();
}

canvas.addEventListener('pointerdown', (e) => {
  if (drag) { cancelDrag(); return; } // second finger
  if (phase !== 'aim') return;
  const r = canvas.getBoundingClientRect();
  drag = { x0: e.clientX - r.left, y0: e.clientY - r.top, x: e.clientX - r.left, y: e.clientY - r.top, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
  requestDraw();
});

canvas.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const r = canvas.getBoundingClientRect();
  drag.x = e.clientX - r.left;
  drag.y = e.clientY - r.top;
  const vx = drag.x0 - drag.x;
  const vy = drag.y0 - drag.y;
  const len = Math.hypot(vx, vy);
  if (len < CANCEL_RADIUS) {
    aim.visible = false;
    if (drag.moved) status('Let go here to cancel the shot.');
    requestDraw();
    return;
  }
  drag.moved = true;
  aim.angle = Math.atan2(vy, vx);
  aim.power = dragToPower((len - CANCEL_RADIUS) / maxDrag(), isPutt(ballSurface()));
  aim.visible = true;
  status(aimText());
  requestDraw();
});

function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  if (!aim.visible) { if (drag.moved) cancelDrag(); else { drag = null; requestDraw(); } return; }
  drag = null;
  shoot(aim.angle, aim.power);
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', cancelDrag);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) cancelDrag(); });

// The cancel circle where the drag started.
function drawCancelZone() {
  if (!drag) return;
  const inside = !aim.visible;
  ctx.fillStyle = inside ? 'rgb(217 71 59 / 0.85)' : 'rgb(0 0 0 / 0.25)';
  ctx.strokeStyle = 'rgb(255 255 255 / 0.8)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(drag.x0, drag.y0, CANCEL_RADIUS, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
  const k = 7;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(drag.x0 - k, drag.y0 - k); ctx.lineTo(drag.x0 + k, drag.y0 + k);
  ctx.moveTo(drag.x0 + k, drag.y0 - k); ctx.lineTo(drag.x0 - k, drag.y0 + k);
  ctx.stroke();
}

function cycle(list, key, step) {
  const i = list.findIndex((x) => x.id === sel[key]);
  sel[key] = list[(i + step + list.length) % list.length].id;
  renderControls();
}

canvas.addEventListener('keydown', (e) => {
  if (phase !== 'aim') return;
  const step = e.shiftKey ? 5 : 1;
  const keys = {
    ArrowLeft: () => { aim.angle -= (step * Math.PI) / 180; },
    ArrowRight: () => { aim.angle += (step * Math.PI) / 180; },
    ArrowUp: () => { aim.power = Math.min(1, aim.power + 0.01 * step); },
    ArrowDown: () => { aim.power = Math.max(0.02, aim.power - 0.01 * step); },
    q: () => cycle(CLUBS.filter((c) => canUseClub(c, ballSurface())), 'club', -1),
    e: () => cycle(CLUBS.filter((c) => canUseClub(c, ballSurface())), 'club', 1),
    s: () => cycle(SHOTS, 'shot', 1),
    b: () => cycle(SPINS, 'spin', 1),
    ' ': () => shoot(aim.angle, aim.power),
    Enter: () => shoot(aim.angle, aim.power),
  };
  if (!keys[e.key.length === 1 ? e.key.toLowerCase() : e.key]) return;
  e.preventDefault();
  aim.visible = true;
  keys[e.key.length === 1 ? e.key.toLowerCase() : e.key]();
  if (phase === 'aim') status(aimText());
  requestDraw();
});

// ---------- Help and start ----------

$('help-open').addEventListener('click', () => $('help').showModal());
new ResizeObserver(resize).observe(canvas);

// ?hole=cape-1 opens a specific hole in practice mode (handy for testing).
// ?hull= is the old Norwegian name and still works.
const params = new URLSearchParams(location.search);
const wanted = params.get('hole') ?? params.get('hull');
if (wanted && HOLES.some((h) => h.id === wanted)) newPractice(wanted);
else setMode('daily');
if (!localStorage.getItem(STATS_KEY) && !load(roundKey, null) && !wanted) $('help').showModal();
