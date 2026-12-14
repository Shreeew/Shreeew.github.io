// Pure game logic for Birdsong: the daily puzzle, matching and scoring.
// No DOM here, so everything can be tested in Node.

export const BIRDS_PER_DAY = 5;
export const LIVES = 3;
export const LAUNCH_DATE = '2026-12-14';

// ---------- Seeded randomness (same as Colorblind) ----------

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

// Fisher-Yates shuffle driven by the seeded generator (returns a new array).
export function shuffle(items, rand) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Dates ----------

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

// ---------- Daily puzzle ----------

// Picks today's birds from the pool. `sounds` is the order of the sound cards,
// `photos` the order of the pictures. Both hold bird ids, and the photo order
// is never the same as the sound order (that would make it trivial).
export function dailyPuzzle(dateStr, birdIds) {
  // The seed keeps the original name ("fuglesang"), so the daily birds did not change with the rename.
  const rand = mulberry32(hashString(`fuglesang:${dateStr}`));
  const sounds = shuffle(birdIds, rand).slice(0, BIRDS_PER_DAY);
  let photos = shuffle(sounds, rand);
  while (photos.every((id, i) => id === sounds[i])) photos = shuffle(sounds, rand);
  return { date: dateStr, number: dayNumber(dateStr), sounds, photos };
}

// ---------- Matching ----------

// matched[i] is true once sound i has been paired with its picture.
// wrong[i] counts wrong guesses made with sound i selected.
export function newGame() {
  return {
    matched: Array(BIRDS_PER_DAY).fill(false),
    wrong: Array(BIRDS_PER_DAY).fill(0),
    revealed: false,
  };
}

export const mistakes = (game) => game.wrong.reduce((a, b) => a + b, 0);
export const livesLeft = (game) => Math.max(0, LIVES - mistakes(game));
export const isDone = (game) => game.revealed || game.matched.every(Boolean);

// Pair sound card `soundIdx` with picture `photoIdx`. Mutates `game` and
// returns true if it was the right picture. When only one pair is left it is
// matched automatically, since there is nothing left to guess.
export function tryMatch(game, puzzle, soundIdx, photoIdx) {
  if (isDone(game) || game.matched[soundIdx]) return false;
  if (photoMatched(game, puzzle, photoIdx)) return false;
  const correct = puzzle.sounds[soundIdx] === puzzle.photos[photoIdx];
  if (correct) game.matched[soundIdx] = true;
  else game.wrong[soundIdx] += 1;
  const open = game.matched.map((m, i) => (m ? -1 : i)).filter((i) => i >= 0);
  if (open.length === 1) game.matched[open[0]] = true;
  return correct;
}

export function photoMatched(game, puzzle, photoIdx) {
  const soundIdx = puzzle.sounds.indexOf(puzzle.photos[photoIdx]);
  return game.matched[soundIdx];
}

// Give up and show the answers. Pairs not found are marked as revealed.
export function reveal(game) {
  game.revealed = true;
}

// One verdict per sound card: found on the first try, found after a wrong
// guess, or shown by the answer key.
export function verdicts(game) {
  return game.matched.map((m, i) => {
    if (!m) return 'revealed';
    return game.wrong[i] === 0 ? 'first' : 'later';
  });
}

export function score(game) {
  return game.matched.filter(Boolean).length;
}

const SQUARE = { first: '🟩', later: '🟨', revealed: '🟥' };

export function shareText(number, game, url) {
  const lives = livesLeft(game);
  const hearts = lives > 0 ? '♥'.repeat(lives) + '♡'.repeat(LIVES - lives) : '💔';
  const squares = verdicts(game).map((v) => SQUARE[v]).join('');
  return `Birdsong #${number} 🐦 ${score(game)}/${BIRDS_PER_DAY} ${hearts}\n${squares}${url ? `\n${url}` : ''}`;
}
