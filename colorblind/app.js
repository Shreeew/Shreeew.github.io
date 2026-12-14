import {
  ALPHABET, LIVES, PLATES_PER_DAY, buildPlate, dailyPuzzle, endlessPlate, localDateString,
  psychedelia, shareText,
} from './plate.js';

const NOTHING = '–'; // stored answer for "I see nothing"
// Storage keys keep the app's original name ("fargeblind"), so saved stats survive the rename.
const STATS_KEY = 'fargeblind:stats';
const BEST_KEY = 'fargeblind:endless-best';
const $ = (id) => document.getElementById(id);

const today = localDateString();
const puzzle = dailyPuzzle(today);
const stateKey = `fargeblind:${today}`;
const state = load(stateKey, { answers: [] });
const plates = puzzle.plates.map(buildPlate); // ~1 000 dots each, built once

let mode = 'daily';
let current = state.answers.length;

// Endless run: not seeded by date, so every run is different.
const endless = { score: 0, lives: LIVES, plate: null, dots: null, answered: false };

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

const currentDots = () => (mode === 'daily' ? plates[current] : endless.dots);

// ---------- Shared plate UI ----------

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
  none.textContent = 'I see nothing';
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

function showDots(dots, label) {
  drawPlate($('plate'), dots);
  $('plate').setAttribute('aria-label', label);
  $('status').textContent = 'Which character do you see?';
  $('status').className = 'status';
  $('next').hidden = true;
  setKeyboardEnabled(true);
}

function showFeedback(ch, correct) {
  const ok = ch === correct;
  $('status').textContent = ok ? `Correct, it was ${correct}!` : `It was ${correct}.`;
  $('status').className = `status ${ok ? 'ok' : 'bad'}`;
  setKeyboardEnabled(false, ch);
  $('next').hidden = false;
  $('next').focus();
  return ok;
}

function answer(ch) {
  if (mode === 'daily') answerDaily(ch);
  else answerEndless(ch);
}

$('next').addEventListener('click', () => (mode === 'daily' ? nextDaily() : nextEndless()));

// ---------- Daily game ----------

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

function showDailyPlate() {
  renderProgress();
  showDots(plates[current], `Colour plate ${current + 1} of ${PLATES_PER_DAY}`);
}

function answerDaily(ch) {
  if (current >= PLATES_PER_DAY || state.answers.length > current) return;
  state.answers.push(ch);
  save(stateKey, state);
  showFeedback(ch, puzzle.plates[current].answer);
  renderProgress();
  if (current === PLATES_PER_DAY - 1) {
    recordStats();
    $('next').textContent = 'See result';
  }
}

function nextDaily() {
  current += 1;
  if (current >= PLATES_PER_DAY) showResult();
  else showDailyPlate();
}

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
  $('result-title').textContent = `${score} of ${PLATES_PER_DAY}`;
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
  const text = shareText(puzzle.number, results(), location.href.split('#')[0]);
  try {
    if (navigator.share) await navigator.share({ text });
    else {
      await navigator.clipboard.writeText(text);
      $('share-status').textContent = 'Copied to clipboard.';
    }
  } catch { /* user cancelled */ }
});

function enterDaily() {
  $('progress').hidden = false;
  $('hud').hidden = true;
  $('over').hidden = true;
  $('next').textContent = current === PLATES_PER_DAY - 1 ? 'See result' : 'Next plate';
  if (current >= PLATES_PER_DAY) {
    $('game').hidden = true;
    showResult();
  } else {
    $('result').hidden = true;
    $('game').hidden = false;
    showDailyPlate();
    // Restore feedback if the current plate was answered before switching mode.
    if (state.answers.length > current) {
      showFeedback(state.answers[current], puzzle.plates[current].answer);
    }
  }
}

// ---------- Endless mode ----------

// The page background follows the score: --wild goes from 0 to 1.
function setWildness(score) {
  const t = mode === 'endless' ? psychedelia(score) : 0;
  document.body.style.setProperty('--wild', t.toFixed(3));
  document.body.classList.toggle('trippy', t >= 0.6);
}

function renderHud() {
  $('lives').textContent = '♥'.repeat(endless.lives) + '♡'.repeat(LIVES - endless.lives);
  $('lives').setAttribute('aria-label', `${endless.lives} ${endless.lives === 1 ? 'life' : 'lives'} left`);
  $('score').textContent = endless.score;
  $('best').textContent = load(BEST_KEY, 0);
}

function newEndlessPlate() {
  endless.plate = endlessPlate(Math.random, endless.score, endless.plate?.answer);
  endless.dots = buildPlate(endless.plate);
  endless.answered = false;
  $('next').textContent = 'Next plate';
  showDots(endless.dots, `Endless plate ${endless.score + 1}`);
}

function startEndless() {
  endless.score = 0;
  endless.lives = LIVES;
  endless.plate = null;
  $('over').hidden = true;
  $('game').hidden = false;
  setWildness(0);
  renderHud();
  newEndlessPlate();
}

function answerEndless(ch) {
  if (endless.answered) return;
  endless.answered = true;
  const ok = showFeedback(ch, endless.plate.answer);
  if (ok) {
    endless.score += 1;
    setWildness(endless.score);
  } else {
    endless.lives -= 1;
  }
  if (endless.score > load(BEST_KEY, 0)) save(BEST_KEY, endless.score);
  renderHud();
  if (endless.lives === 0) $('next').textContent = 'See result';
}

function nextEndless() {
  if (endless.lives > 0) return newEndlessPlate();
  $('game').hidden = true;
  $('over').hidden = false;
  $('over-score').textContent = endless.score;
  const best = load(BEST_KEY, 0);
  $('over-best').textContent = endless.score >= best && endless.score > 0
    ? 'New personal best!' : `Your best is ${best}.`;
  $('again').focus();
}

$('again').addEventListener('click', startEndless);

function enterEndless() {
  $('progress').hidden = true;
  $('result').hidden = true;
  $('hud').hidden = false;
  if (!endless.plate) startEndless();
  else {
    // Resume the run that was in progress.
    const over = endless.lives === 0 && endless.answered;
    $('game').hidden = over;
    $('over').hidden = !over;
    setWildness(endless.score);
    renderHud();
    if (!over) {
      showDots(endless.dots, `Endless plate ${endless.score + 1}`);
      if (endless.answered) {
        $('status').textContent = '';
        setKeyboardEnabled(false);
        $('next').hidden = false;
      }
    }
  }
}

// ---------- Mode switch ----------

function setMode(next) {
  mode = next;
  for (const b of document.querySelectorAll('.mode-tabs button')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  setWildness(endless.score);
  if (mode === 'daily') enterDaily();
  else enterEndless();
}

for (const b of document.querySelectorAll('.mode-tabs button')) {
  b.addEventListener('click', () => setMode(b.dataset.mode));
}

// ---------- Help and keyboard ----------

$('help-open').addEventListener('click', () => $('help').showModal());

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('help').open || $('game').hidden) return;
  const key = e.key.toUpperCase();
  if (ALPHABET.includes(key)) answer(key);
});

// Redraw at the right resolution if the layout changes size.
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const dots = currentDots();
    if (!$('game').hidden && dots) drawPlate($('plate'), dots);
  }, 150);
});

// ---------- Start ----------

$('day-number').textContent = `#${puzzle.number}`;
buildKeyboard();
setMode(location.hash === '#endless' ? 'endless' : 'daily');
if (!localStorage.getItem(STATS_KEY) && state.answers.length === 0 && mode === 'daily') {
  $('help').showModal();
}
