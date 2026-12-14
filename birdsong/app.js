import {
  BIRDS_PER_DAY, LIVES, dailyPuzzle, isDone, livesLeft, localDateString, newGame, photoMatched,
  reveal, score, shareText, tryMatch, verdicts,
} from './game.js';
import { colour, melSpectrogram } from './spectrogram.js';

// Storage keys keep the app's original name ("fuglesang"), so saved stats survive the rename.
const STATS_KEY = 'fuglesang:stats';
const PAIR_COLOURS = ['#d0652f', '#2f6fd0', '#a53fa0', '#23875a', '#b08a12'];
const $ = (id) => document.getElementById(id);

const today = localDateString();
const stateKey = `fuglesang:${today}`;
const birds = await (await fetch('birds.json')).json();
const puzzle = dailyPuzzle(today, Object.keys(birds));
const saved = load(stateKey, null);
const game = saved?.game ?? newGame();
let dismissedOutOfLives = saved?.dismissedOutOfLives ?? false;

let selectedSound = null;
let selectedPhoto = null;

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}
const persist = () => save(stateKey, { game, dismissedOutOfLives });

// ---------- Audio ----------
// Files are fetched and decoded up front. Decoding happens in an
// OfflineAudioContext, which (unlike a normal AudioContext) may be created
// before the user has tapped anything. Playback needs a real AudioContext,
// which browsers only allow to start after a tap.

const DECODE_RATE = 44100;
const decoded = new Map(); // bird id -> { buffer, spectrogram }
let audioCtx = null;
let playing = null; // { id, source, startedAt, card }

async function decodeBird(id) {
  const data = await (await fetch(birds[id].audio)).arrayBuffer();
  const offline = new OfflineAudioContext(1, 1, DECODE_RATE);
  const buffer = await offline.decodeAudioData(data);
  const spectrogram = melSpectrogram(buffer.getChannelData(0), buffer.sampleRate, {
    fftSize: 2048, hop: 512, bands: 64,
  });
  decoded.set(id, { buffer, spectrogram });
}

function stop() {
  if (!playing) return;
  playing.source.onended = null;
  playing.source.stop();
  for (const c of document.querySelectorAll(`.sound[data-bird="${playing.id}"]`)) {
    c.classList.remove('playing');
  }
  playing = null;
}

function play(id) {
  const wasPlaying = playing?.id === id;
  stop();
  if (wasPlaying || !decoded.has(id)) return;
  audioCtx ??= new AudioContext();
  audioCtx.resume();
  const source = audioCtx.createBufferSource();
  source.buffer = decoded.get(id).buffer;
  source.connect(audioCtx.destination);
  source.start();
  source.onended = stop;
  playing = { id, source, startedAt: audioCtx.currentTime };
  for (const c of document.querySelectorAll(`.sound[data-bird="${id}"]`)) c.classList.add('playing');
  requestAnimationFrame(movePlayheads);
}

// The playhead is a thin line moved with a CSS transform, so the spectrogram
// itself never has to be redrawn while playing.
function movePlayheads() {
  if (!playing) return;
  const { buffer } = decoded.get(playing.id);
  const progress = Math.min(1, (audioCtx.currentTime - playing.startedAt) / buffer.duration);
  for (const c of document.querySelectorAll(`.sound[data-bird="${playing.id}"]`)) {
    c.style.setProperty('--progress', progress.toFixed(4));
  }
  requestAnimationFrame(movePlayheads);
}

// ---------- Spectrogram drawing ----------

function drawSpectrogram(canvas, { frames, bands, values }) {
  canvas.width = frames;
  canvas.height = bands;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(frames, bands);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < bands; b++) {
      const [r, g, bl] = colour(values[f * bands + b]);
      const p = ((bands - 1 - b) * frames + f) * 4; // low frequencies at the bottom
      img.data[p] = r;
      img.data[p + 1] = g;
      img.data[p + 2] = bl;
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function soundCard(id, index) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'sound';
  card.dataset.bird = id;
  card.style.setProperty('--pair', PAIR_COLOURS[index]);
  card.innerHTML = `<span class="num">${index + 1}</span>
    <span class="spectro"><canvas aria-hidden="true"></canvas><span class="playhead"></span></span>`;
  const spectro = card.querySelector('.spectro');
  new ResizeObserver(() => spectro.style.setProperty('--w', `${spectro.clientWidth}px`)).observe(spectro);
  return card;
}

function fillSpectrogram(card) {
  const d = decoded.get(card.dataset.bird);
  if (d) drawSpectrogram(card.querySelector('canvas'), d.spectrogram);
}

// ---------- Board ----------

function renderBoard() {
  const sounds = $('sounds');
  sounds.innerHTML = '';
  puzzle.sounds.forEach((id, i) => {
    const li = document.createElement('li');
    const card = soundCard(id, i);
    card.setAttribute('aria-label', `Sound ${i + 1}`);
    card.addEventListener('click', () => pickSound(i));
    li.append(card);
    sounds.append(li);
  });

  const photos = $('photos');
  photos.innerHTML = '';
  puzzle.photos.forEach((id, j) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'photo';
    b.innerHTML = `<img alt="" src="${birds[id].photo}" decoding="async">
      <span class="name">${birds[id].name}</span>`;
    b.querySelector('img').alt = birds[id].name;
    b.addEventListener('click', () => pickPhoto(j));
    li.append(b);
    photos.append(li);
  });
  updateBoard();
}

function updateBoard() {
  const soundCards = $('sounds').querySelectorAll('.sound');
  soundCards.forEach((card, i) => {
    card.classList.toggle('matched', game.matched[i]);
    card.setAttribute('aria-pressed', String(selectedSound === i));
    card.querySelector('.answer')?.remove();
    if (game.matched[i]) {
      const tag = document.createElement('span');
      tag.className = 'answer';
      tag.textContent = birds[puzzle.sounds[i]].name;
      card.append(tag);
      card.setAttribute('aria-label', `Sound ${i + 1}: ${birds[puzzle.sounds[i]].name}`);
    }
  });
  $('photos').querySelectorAll('.photo').forEach((b, j) => {
    const done = photoMatched(game, puzzle, j);
    const soundIdx = puzzle.sounds.indexOf(puzzle.photos[j]);
    b.classList.toggle('matched', done);
    b.setAttribute('aria-pressed', String(selectedPhoto === j));
    b.style.setProperty('--pair', done ? PAIR_COLOURS[soundIdx] : 'transparent');
    b.querySelector('.badge')?.remove();
    if (done) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = soundIdx + 1;
      b.prepend(badge);
    }
  });

  const lives = livesLeft(game);
  $('lives').textContent = '♥'.repeat(lives) + '♡'.repeat(LIVES - lives);
  $('lives').setAttribute('aria-label', `${lives} ${lives === 1 ? 'life' : 'lives'} left`);
  $('out-of-lives').hidden = lives > 0 || dismissedOutOfLives || isDone(game);
  $('reveal-late').hidden = lives > 0 || !dismissedOutOfLives || isDone(game);
}

function setStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = `status ${kind}`;
}

function pickSound(i) {
  play(puzzle.sounds[i]);
  if (game.matched[i] || isDone(game)) return;
  selectedSound = selectedSound === i ? null : i;
  if (selectedSound !== null && selectedPhoto !== null) return attempt();
  if (selectedSound !== null) setStatus(`Which bird is sound ${i + 1}?`);
  updateBoard();
}

function pickPhoto(j) {
  if (photoMatched(game, puzzle, j) || isDone(game)) return;
  selectedPhoto = selectedPhoto === j ? null : j;
  if (selectedSound !== null && selectedPhoto !== null) return attempt();
  if (selectedPhoto !== null) setStatus('Pick the sound that goes with it.');
  updateBoard();
}

function attempt() {
  const i = selectedSound;
  const j = selectedPhoto;
  const name = birds[puzzle.photos[j]].name;
  selectedSound = null;
  selectedPhoto = null;
  const correct = tryMatch(game, puzzle, i, j);
  persist();
  if (correct) {
    setStatus(`Correct, sound ${i + 1} is the ${name.toLowerCase()}!`, 'ok');
  } else {
    setStatus(`No, sound ${i + 1} is not the ${name.toLowerCase()}.`, 'bad');
    const card = $('photos').children[j].firstChild;
    card.classList.remove('wrong');
    void card.offsetWidth; // restart the shake animation
    card.classList.add('wrong');
  }
  updateBoard();
  if (isDone(game)) finish();
}

$('continue').addEventListener('click', () => {
  dismissedOutOfLives = true;
  persist();
  updateBoard();
});
for (const id of ['reveal', 'reveal-late']) {
  $(id).addEventListener('click', () => {
    reveal(game);
    persist();
    finish();
  });
}

// ---------- Result ----------

function finish() {
  recordStats();
  setTimeout(showResult, 900);
}

function recordStats() {
  const stats = load(STATS_KEY, { played: 0, streak: 0, totalScore: 0, lastDate: null });
  if (stats.lastDate === today) return;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  stats.streak = stats.lastDate === localDateString(yesterday) ? stats.streak + 1 : 1;
  stats.played += 1;
  stats.totalScore += score(game);
  stats.lastDate = today;
  save(STATS_KEY, stats);
}

const VERDICT_TEXT = { first: 'Right on the first try', later: 'Right after a wrong guess', revealed: 'From the answers' };
const SQUARE = { first: '🟩', later: '🟨', revealed: '🟥' };

function showResult() {
  $('game').hidden = true;
  $('result').hidden = false;
  const v = verdicts(game);
  const lives = livesLeft(game);
  $('result-title').textContent = `${score(game)} of ${BIRDS_PER_DAY}`;
  $('result-squares').textContent = v.map((x) => SQUARE[x]).join('');
  $('result-lives').textContent = lives > 0
    ? `${lives} of ${LIVES} lives left`
    : 'Out of lives';

  const list = $('result-list');
  list.innerHTML = '';
  puzzle.sounds.forEach((id, i) => {
    const bird = birds[id];
    const li = document.createElement('li');
    li.innerHTML = `<img alt="" src="${bird.photo}">
      <div><div class="who"></div><div class="sci"></div><div class="hint"></div></div>`;
    li.querySelector('img').alt = bird.name;
    li.querySelector('.who').textContent = `${i + 1}. ${bird.name}`;
    li.querySelector('.sci').textContent = bird.sci;
    li.querySelector('.hint').textContent = VERDICT_TEXT[v[i]];
    const card = soundCard(id, i);
    card.setAttribute('aria-label', `Play ${bird.name}`);
    card.addEventListener('click', () => play(id));
    li.append(card);
    list.append(li);
    fillSpectrogram(card);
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
  const text = shareText(puzzle.number, game, location.href.split('#')[0]);
  try {
    if (navigator.share) await navigator.share({ text });
    else {
      await navigator.clipboard.writeText(text);
      $('share-status').textContent = 'Copied to clipboard.';
    }
  } catch { /* user cancelled */ }
});

// ---------- Credits, help and keyboard ----------

function renderCredits() {
  const list = $('credits-list');
  for (const bird of Object.values(birds)) {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('strong'), { textContent: bird.name }));
    for (const [label, c] of [['Sound', bird.credits.audio], ['Photo', bird.credits.photo]]) {
      li.append(document.createElement('br'), `${label}: `);
      li.append(Object.assign(document.createElement('a'), {
        href: c.page, textContent: c.artist || 'unknown', target: '_blank', rel: 'noopener',
      }));
      li.append(', ');
      li.append(Object.assign(document.createElement('a'), {
        href: c.licenseUrl, textContent: c.license, target: '_blank', rel: 'noopener',
      }));
    }
    list.append(li);
  }
}

$('help-open').addEventListener('click', () => $('help').showModal());
$('credits-open').addEventListener('click', () => $('credits').showModal());

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  const n = Number(e.key);
  if (n >= 1 && n <= BIRDS_PER_DAY && !$('game').hidden) pickSound(n - 1);
});

// ---------- Start ----------

$('day-number').textContent = `#${puzzle.number}`;
renderCredits();
if (isDone(game)) {
  await Promise.all(puzzle.sounds.map(decodeBird));
  $('loading').hidden = true;
  showResult();
} else {
  renderBoard();
  await Promise.all(puzzle.sounds.map(async (id) => {
    await decodeBird(id);
    fillSpectrogram($('sounds').querySelector(`.sound[data-bird="${id}"]`));
  }));
  $('loading').hidden = true;
  if (!localStorage.getItem(STATS_KEY) && !saved) $('help').showModal();
}
