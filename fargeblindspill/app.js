import {
  ALPHABET, PLATES_PER_DAY, buildPlate, dailyPuzzle, localDateString, shareText,
} from './plate.js';

const NOTHING = '–'; // stored answer for "Ser ingenting"
const STATS_KEY = 'fargeblind:stats';
const $ = (id) => document.getElementById(id);

const today = localDateString();
const puzzle = dailyPuzzle(today);
const stateKey = `fargeblind:${today}`;
const state = load(stateKey, { answers: [] });
const plates = puzzle.plates.map(buildPlate); // ~1 000 dots each, built once

let current = state.answers.length;

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

// ---------- Drawing ----------

function drawPlate(canvas, dots) {
  const size = canvas.clientWidth || 120;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  const half = canvas.width / 2;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const d of dots) {
    ctx.beginPath();
    ctx.arc(half + d.x * half, half + d.y * half, d.r * half, 0, 2 * Math.PI);
    ctx.fillStyle = d.color;
    ctx.fill();
  }
}

// ---------- Game flow ----------

const results = () => state.answers.map((a, i) => a === puzzle.plates[i].answer);

function renderProgress() {
  const res = results();
  $('progress').innerHTML = '';
  for (let i = 0; i < PLATES_PER_DAY; i++) {
    const li = document.createElement('li');
    if (i < res.length) li.className = res[i] ? 'ok' : 'bad';
    else if (i === current) li.className = 'current';
    li.setAttribute('aria-label', `Plate ${i + 1}`);
    $('progress').append(li);
  }
}

function buildKeyboard() {
  const kb = $('keyboard');
  for (const ch of ALPHABET) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = ch;
    b.dataset.char = ch;
    b.addEventListener('click', () => answer(ch));
    kb.append(b);
  }
  const none = document.createElement('button');
  none.type = 'button';
  none.className = 'wide';
  none.textContent = 'Ser ingenting';
  none.dataset.char = NOTHING;
  none.addEventListener('click', () => answer(NOTHING));
  kb.append(none);
}

function setKeyboardEnabled(enabled, picked) {
  for (const b of $('keyboard').children) {
    b.disabled = !enabled;
    b.classList.toggle('picked', b.dataset.char === picked);
  }
}

function showPlate() {
  renderProgress();
  drawPlate($('plate'), plates[current]);
  $('plate').setAttribute('aria-label', `Fargeplate ${current + 1} av ${PLATES_PER_DAY}`);
  $('status').textContent = 'Hvilket tegn ser du?';
  $('status').className = 'status';
  $('next').hidden = true;
  setKeyboardEnabled(true);
}

function answer(ch) {
  if (current >= PLATES_PER_DAY || state.answers.length > current) return;
  state.answers.push(ch);
  save(stateKey, state);
  const correct = puzzle.plates[current].answer;
  const ok = ch === correct;
  $('status').textContent = ok ? `Riktig, det var ${correct}!` : `Det var ${correct}.`;
  $('status').className = `status ${ok ? 'ok' : 'bad'}`;
  setKeyboardEnabled(false, ch);
  renderProgress();
  if (current === PLATES_PER_DAY - 1) {
    recordStats();
    $('next').textContent = 'Se resultatet';
  }
  $('next').hidden = false;
  $('next').focus();
}

$('next').addEventListener('click', () => {
  current += 1;
  if (current >= PLATES_PER_DAY) showResult();
  else showPlate();
});

// ---------- Stats and result ----------

function recordStats() {
  const stats = load(STATS_KEY, { played: 0, streak: 0, totalScore: 0, lastDate: null });
  if (stats.lastDate === today) return;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  stats.streak = stats.lastDate === localDateString(yesterday) ? stats.streak + 1 : 1;
  stats.played += 1;
  stats.totalScore += results().filter(Boolean).length;
  stats.lastDate = today;
  save(STATS_KEY, stats);
}

function showResult() {
  const res = results();
  const score = res.filter(Boolean).length;
  $('game').hidden = true;
  $('result').hidden = false;
  renderProgress();
  $('result-title').textContent = `${score} av ${PLATES_PER_DAY}`;
  $('result-squares').textContent = res.map((ok) => (ok ? '🟩' : '🟥')).join('');

  const list = $('result-list');
  list.innerHTML = '';
  puzzle.plates.forEach((p, i) => {
    const li = document.createElement('li');
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    li.append(c, `${p.answer}${res[i] ? ' ✓' : ` (${state.answers[i]})`}`);
    list.append(li);
    requestAnimationFrame(() => drawPlate(c, plates[i]));
  });

  const stats = load(STATS_KEY, { played: 0, streak: 0, totalScore: 0 });
  $('stat-played').textContent = stats.played;
  $('stat-streak').textContent = stats.streak;
  $('stat-avg').textContent = stats.played ? (stats.totalScore / stats.played).toFixed(1) : '–';
  tickCountdown();
}

function tickCountdown() {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const s = Math.max(0, Math.floor((midnight - now) / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  $('countdown').textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  if (s === 0) location.reload();
  else setTimeout(tickCountdown, 1000);
}

$('share').addEventListener('click', async () => {
  const text = shareText(puzzle.number, results(), location.href.split('#')[0]);
  try {
    if (navigator.share) await navigator.share({ text });
    else {
      await navigator.clipboard.writeText(text);
      $('share-status').textContent = 'Kopiert til utklippstavlen.';
    }
  } catch { /* user cancelled */ }
});

// ---------- Help and keyboard ----------

$('help-open').addEventListener('click', () => $('help').showModal());

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('help').open) return;
  const key = e.key.toUpperCase();
  if (ALPHABET.includes(key)) answer(key);
});

// Redraw at the right resolution if the layout changes size.
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (current < PLATES_PER_DAY) drawPlate($('plate'), plates[current]); }, 150);
});

// ---------- Start ----------

$('day-number').textContent = `#${puzzle.number}`;
buildKeyboard();
if (current >= PLATES_PER_DAY) showResult();
else {
  showPlate();
  if (!localStorage.getItem(STATS_KEY) && state.answers.length === 0) $('help').showModal();
}
