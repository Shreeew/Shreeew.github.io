// The piece sets. Everything is data: a shape is a list of primitives (see engine.js),
// and a slot says which shape goes there and how far the whole shape is rotated
// around the seal's centre. Swap out or add sets here without touching the engine.

import { mulberry32 } from './engine.js';

const around = (n, start = 0) => Array.from({ length: n }, (_, i) => start + (360 / n) * i);

export const RING_SEAL = {
  id: 'ring-seal',
  name: 'The Ring Seal',
  shapes: [
    {
      id: 'guardian',
      name: 'Guardian',
      strokes: [
        { arc: [400, -37, 37] },
        { line: [[400, 0], [448, 0]] },
        { line: [[400, -28], [370, -28]] },
        { line: [[400, 28], [370, 28]] },
        { dot: [426, -14, 6] },
        { dot: [426, 14, 6] },
      ],
    },
    {
      id: 'moon',
      name: 'Moon',
      strokes: [
        { circle: [400, 45, 20] },
        { dot: [400, 45, 6] },
        { line: [[380, 45], [262, 45]] },
      ],
    },
    {
      id: 'bow',
      name: 'Bow',
      strokes: [
        { arc: [240, -55, 55] },
        { line: [[240, -9], [210, 0]] },
        { line: [[210, 0], [240, 9]] },
        { dot: [188, 0, 7] },
      ],
    },
    {
      id: 'ray',
      name: 'Ray',
      strokes: [
        { line: [[92, 60], [226, 60]] },
        { line: [[160, 53], [160, 67]] },
        { dot: [240, 60, 9] },
      ],
    },
    {
      id: 'core',
      name: 'Core',
      sym: 120,
      strokes: [
        { polygon: [[150, 0], [150, 120], [150, 240]] },
        { circle: [0, 0, 46] },
        { dot: [0, 0, 10] },
      ],
    },
    {
      id: 'crown',
      name: 'Crown',
      strokes: [
        { arc: [470, -18, 18] },
        { line: [[470, 0], [522, 0]] },
        { line: [[470, -11], [500, -11]] },
        { line: [[470, 11], [500, 11]] },
      ],
    },
    {
      id: 'root',
      name: 'Root',
      strokes: [
        { arc: [470, 162, 198] },
        { line: [[470, 180], [528, 180]] },
        { line: [[506, 171], [506, 189]] },
      ],
    },
  ],
  slots: [
    ...around(4).map((rotation) => ({ shape: 'guardian', rotation })),
    ...around(4).map((rotation) => ({ shape: 'moon', rotation })),
    ...around(3).map((rotation) => ({ shape: 'bow', rotation })),
    ...around(3).map((rotation) => ({ shape: 'ray', rotation })),
    { shape: 'core', rotation: 0 },
    { shape: 'crown', rotation: 0 },
    { shape: 'root', rotation: 0 },
  ],
};

export const SUN_WHEEL = {
  id: 'sun-wheel',
  name: 'The Sun Wheel',
  shapes: [
    {
      id: 'spoke',
      name: 'Spoke',
      strokes: [{ arc: [380, -45, 45] }, { line: [[380, 0], [132, 0]] }, { dot: [412, 0, 9] }],
    },
    { id: 'hub', name: 'Hub', sym: 0, strokes: [{ circle: [0, 0, 120] }, { circle: [0, 0, 44] }] },
  ],
  slots: [...around(4).map((rotation) => ({ shape: 'spoke', rotation })), { shape: 'hub', rotation: 0 }],
};

// Syllables for made-up, Norse-sounding rune names.
const SYLLABLES_A = ['Ul', 'Vor', 'Ský', 'Tor', 'Hel', 'Run', 'Eik', 'Sol', 'Myr', 'Fen', 'Ask', 'Kal', 'Ís', 'Brá'];
const SYLLABLES_B = ['dr', 'ra', 'ven', 'ning', 'gard', 'kre', 'stav', 'mor', 'vik', 'heim', 'tå', 'lund'];

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Makes a new, symmetric seal from a seed. The same seed always gives the same seal. */
export function generateSeal(seed) {
  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const used = new Set();
  const name = () => {
    let n;
    do n = pick(SYLLABLES_A) + pick(SYLLABLES_B);
    while (used.has(n));
    used.add(n);
    return n;
  };
  const shapes = [];
  const slots = [];
  const add = (shape, rotations) => {
    shapes.push(shape);
    for (const rotation of rotations) slots.push({ shape: shape.id, rotation });
  };

  // Outer ring, split into n equal arcs
  const R1 = 400;
  const n = pick([3, 4, 5, 6]);
  const gap = pick([8, 10, 12]);
  const h1 = (360 / n - gap) / 2;
  const outer = [{ arc: [R1, -h1, h1] }];
  const ornaments = [
    () => outer.push({ line: [[R1, 0], [R1 + 40 + Math.round(rng() * 20), 0]] }),
    () => outer.push({ dot: [R1 + 24, -h1 * 0.45, 6] }, { dot: [R1 + 24, h1 * 0.45, 6] }),
    () => outer.push({ line: [[R1, -h1 * 0.75], [R1 - 30, -h1 * 0.75]] }, { line: [[R1, h1 * 0.75], [R1 - 30, h1 * 0.75]] }),
    () => outer.push({ circle: [R1 + 40, 0, 11] }),
    () => outer.push({ arc: [R1 - 20, -h1 * 0.5, h1 * 0.5] }),
  ];
  const chosen = new Set();
  while (chosen.size < 2 + Math.floor(rng() * 2)) chosen.add(Math.floor(rng() * ornaments.length));
  if (chosen.has(0) && chosen.has(3)) chosen.delete(3);
  for (const i of chosen) ornaments[i]();
  add({ id: 'outer', name: name(), strokes: outer }, Array.from({ length: n }, (_, i) => (360 / n) * i));

  // Inner ring
  const R2 = pick([220, 240, 260]);
  const m = pick([2, 3, 4].filter((x) => x !== n));
  const h2 = (360 / m - 10) / 2;
  const inner = [{ arc: [R2, -h2, h2] }];
  if (rng() < 0.5) inner.push({ line: [[R2, -8], [R2 - 30, 0]] }, { line: [[R2 - 30, 0], [R2, 8]] });
  else inner.push({ dot: [R2 - 26, 0, 7] }, { dot: [R2 - 26, -h2 * 0.5, 5] }, { dot: [R2 - 26, h2 * 0.5, 5] });
  if (rng() < 0.6) inner.push({ line: [[R2, -h2], [R2 + 24, -h2]] }, { line: [[R2, h2], [R2 + 24, h2]] });
  add({ id: 'inner', name: name(), strokes: inner }, Array.from({ length: m }, (_, i) => (360 / m) * i));

  // Moons in the gaps of the outer ring, with spokes in towards the inner ring
  if (rng() < 0.65) {
    const a = 180 / n;
    const r = Math.min(20, 0.4 * R1 * (gap * Math.PI) / 180);
    const strokes = [{ circle: [R1, a, r] }];
    if (rng() < 0.7) strokes.push({ line: [[R1 - r - 2, a], [R2 + 20, a]] });
    else strokes.push({ dot: [R1, a, 5] });
    add({ id: 'moon', name: name(), strokes }, Array.from({ length: n }, (_, i) => (360 / n) * i));
  }

  // The core: a regular polygon or a star polygon
  const p = pick([3, 4, 5, 6, 7, 8]);
  const Rc = Math.min(pick([120, 135, 150]), R2 - 60);
  const step = p === 5 || p === 7 ? (rng() < 0.6 ? 2 : 1) : p === 8 && rng() < 0.5 ? 3 : 1;
  const core = [];
  if (gcd(p, step) === 1) {
    core.push({ polygon: Array.from({ length: p }, (_, i) => [Rc, ((i * step) % p) * (360 / p)]) });
  }
  if (rng() < 0.7) core.push({ circle: [0, 0, Math.round(Rc * 0.33)] });
  core.push({ dot: [0, 0, 9] });
  add({ id: 'core', name: name(), sym: 360 / p, strokes: core }, [0]);

  // Rays between the core and the inner ring
  if (rng() < 0.7) {
    const k = pick([m, p].filter((x) => x <= 6));
    const a = 180 / k;
    const from = Rc * Math.cos(Math.PI / p) + 14;
    const strokes = [{ line: [[from, a], [R2 - 14, a]] }];
    if (rng() < 0.5) strokes.push({ line: [[(from + R2) / 2, a - 6], [(from + R2) / 2, a + 6]] });
    else strokes.push({ dot: [R2 - 14, a, 6] });
    add({ id: 'ray', name: name(), strokes }, Array.from({ length: k }, (_, i) => (360 / k) * i));
  }

  // Crown on top
  if (rng() < 0.5) {
    add(
      {
        id: 'crown',
        name: name(),
        strokes: [{ arc: [R1 + 70, -16, 16] }, { line: [[R1 + 70, 0], [R1 + 120, 0]] }, { dot: [R1 + 132, 0, 7] }],
      },
      [0],
    );
  }

  return { id: `seed-${seed}`, name: `Seal #${seed}`, shapes, slots };
}

export const SETS = { 'ring-seal': RING_SEAL, 'sun-wheel': SUN_WHEEL };
