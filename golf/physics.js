// Ball physics for Daily Round. A fixed-timestep simulation in metres and
// seconds. The ball has a height (z) so it can fly over water and trees;
// the view is top-down, so height is only drawn as a shadow offset.
// Pure: same input, same path, on every device.

import { slopeAt, surfaceAt } from './course.js';

export const DT = 1 / 120; // seconds per simulation step
export const MAX_CARRY = 230; // metres, full power from a good lie
export const MAX_PUTT = 25; // metres, full power on the green
export const HOLE_RADIUS = 0.6; // generous, so a good putt drops
export const CAPTURE_SPEED = 2.6; // faster than this rolls over the hole
export const TREE_HEIGHT = 11; // a ball higher than this clears trees
export const WIND_ACCEL = 0.45; // m/s² of drift per m/s of wind

// How much of the full distance you get from each lie.
export const LIE = { tee: 1, fairway: 1, green: 1, rough: 0.8, sand: 0.55 };

// Rolling resistance: deceleration = a + b·v². The v² term stops fast balls
// quickly (think backspin and long grass), the constant one stops slow ones.
const ROLL = {
  tee: { a: 3, b: 0.03 },
  fairway: { a: 3, b: 0.03 },
  green: { a: 0.32, b: 0.12 }, // fast, like a tournament green: slow balls glide a long way
  rough: { a: 8, b: 0.08 },
  sand: { a: 30, b: 0.2 },
};

// On landing: share of horizontal speed kept, and how high it bounces.
const LANDING = {
  tee: { keep: 0.35, rest: 0.3 },
  fairway: { keep: 0.35, rest: 0.3 },
  green: { keep: 0.12, rest: 0.2 }, // soft enough to hold an approach shot
  rough: { keep: 0.25, rest: 0.12 },
  sand: { keep: 0.03, rest: 0 },
};

export const isPutt = (surface) => surface === 'green';

export function windVector(wind) {
  return { x: Math.cos(wind.angle) * wind.speed, y: Math.sin(wind.angle) * wind.speed };
}

// Starting speed that makes a putt roll `dist` metres on a flat green.
// Solves v·dv/dx = -(a + b·v²) for v₀.
export function puttSpeed(dist) {
  const { a, b } = ROLL.green;
  return Math.sqrt((a / b) * (Math.exp(2 * b * dist) - 1));
}

// ---------- Clubs, shot types and spin ----------
// Every club and shot type is just a handful of numbers that scale the same
// flight model: how far, how high, how long in the air, how much the wind
// bites, how much the ball rolls out, and how much it curves.

export const CLUBS = [
  { id: 'driver', name: 'Driver', short: 'Dr', carry: 230, apex: 30, time: 3.6, spin: 0.1, lies: ['tee', 'fairway'] },
  { id: 'wood3', name: '3-wood', short: '3W', carry: 205, apex: 28, time: 3.4, spin: 0.2, lies: ['tee', 'fairway', 'rough'] },
  { id: 'iron5', name: '5-iron', short: '5i', carry: 175, apex: 27, time: 3.2, spin: 0.35 },
  { id: 'iron7', name: '7-iron', short: '7i', carry: 150, apex: 28, time: 3.0, spin: 0.5 },
  { id: 'iron9', name: '9-iron', short: '9i', carry: 125, apex: 30, time: 2.9, spin: 0.7 },
  { id: 'wedge', name: 'Wedge', short: 'W', carry: 95, apex: 28, time: 2.7, spin: 0.9 },
  { id: 'sand', name: 'Sand wedge', short: 'SW', carry: 70, apex: 24, time: 2.5, spin: 1, sandLie: 0.9 },
  { id: 'putter', name: 'Putter', short: 'P', putter: true, lies: ['green'] },
];
export const clubById = (id) => CLUBS.find((c) => c.id === id) ?? CLUBS[0];

export const SHOTS = [
  { id: 'normal', name: 'Normal' },
  { id: 'stinger', name: 'Stinger', carry: 0.95, apex: 0.3, time: 0.75, wind: 0.35, keep: 1.6, rest: 0.6 },
  { id: 'flop', name: 'Flop', carry: 0.6, apex: 1.8, time: 1.25, wind: 1.4, keep: 0.35, rest: 0.5 },
  { id: 'draw', name: 'Draw', curve: -1, keep: 1.2 },
  { id: 'fade', name: 'Fade', curve: 1, keep: 0.85 },
  { id: 'chip', name: 'Chip', carry: 0.5, apex: 0.35, time: 0.7, wind: 0.5, keep: 2, rest: 0.5 },
];
export const shotById = (id) => SHOTS.find((s) => s.id === id) ?? SHOTS[0];

export const SPINS = [
  { id: 'top', name: 'Topspin' },
  { id: 'none', name: 'No spin' },
  { id: 'back', name: 'Backspin' },
];
const SPIN_SIGN = { top: -1, none: 0, back: 1 };

// A clean lie lets the club grip the ball; grass and sand between club and
// ball kill most of the spin.
const LIE_SPIN = { tee: 1, fairway: 1, green: 1, rough: 0.4, sand: 0.6 };
const CURVE = 0.08; // a draw or fade lands this share of the carry off line

export function canUseClub(club, surface) {
  return club.lies ? club.lies.includes(surface) : surface !== 'green';
}

// How much of the club's full distance you get from a lie.
export function lieFactor(club, surface) {
  if (surface === 'sand' && club.sandLie) return club.sandLie;
  return LIE[surface] ?? 1;
}

// The flight for a club, shot type and power: carry distance, time in the
// air, apex height, gravity that makes those fit, and the sideways curve.
export function flight(surface, power, { club = 'driver', shot = 'normal' } = {}) {
  const c = clubById(club);
  const t = shotById(shot);
  const carry = c.carry * power * lieFactor(c, surface) * (t.carry ?? 1);
  const time = c.time * (0.33 + 0.67 * power) * (t.time ?? 1);
  const apex = c.apex * (0.1 + 0.9 * power) * (t.apex ?? 1);
  const curve = (t.curve ?? 0) * CURVE * carry; // metres sideways at landing (+ = right)
  return { carry, time, apex, curve, gravity: (8 * apex) / (time * time) };
}

// Spread (one standard deviation): how far off line in radians, and how
// far off in distance as a share of the carry. Long clubs, bad lies, hard
// shot types and full swings spread more.
const SHOT_SPREAD = { normal: 1, stinger: 1.3, flop: 1.5, draw: 1.15, fade: 1.15, chip: 0.8 };
const LIE_SPREAD = { tee: 0.8, fairway: 1, rough: 1.6, sand: 1.8, green: 0 };
export function spread(surface, power, { club = 'driver', shot = 'normal' } = {}) {
  const c = clubById(club);
  if (c.putter || isPutt(surface)) return { angle: 0, carry: 0 };
  const length = 0.5 + c.carry / 230; // 0.8 for the sand wedge, 1.5 for the driver
  const swing = 0.6 + 0.6 * power ** 3; // easy swings are much straighter
  const k = length * swing * (SHOT_SPREAD[shot] ?? 1) * (LIE_SPREAD[surface] ?? 1);
  return { angle: 0.018 * k, carry: 0.035 * k };
}

// Two seeded numbers with roughly normal spread in [-2.5, 2.5], from any
// uniform random function. Same seed, same miss, for every player.
// The last two numbers are plain uniform 0..1 and decide rare bounces.
export function noiseFrom(rand) {
  const g = () => (rand() + rand() + rand() - 1.5) * 2; // sum of uniforms ≈ normal
  return [g(), g(), rand(), rand()];
}

// Rare things that happen on the first bounce: the ball plugs in soft
// ground and stops dead, or hits something hard (a sprinkler head, a root)
// and kicks off at an odd angle.
const ODD_BOUNCE = { tee: 0.04, fairway: 0.04, rough: 0.08, green: 0.02, sand: 0 };
export function oddBounce(surface, chanceRoll, kindRoll) {
  if (chanceRoll === undefined || chanceRoll >= (ODD_BOUNCE[surface] ?? 0)) return null;
  if (surface !== 'green' && kindRoll < 0.45) return { kind: 'plug' };
  const u = surface === 'green' ? kindRoll : (kindRoll - 0.45) / 0.55; // 0..1
  const side = u < 0.5 ? -1 : 1;
  const turn = side * (0.6 + 0.8 * Math.abs(u * 2 - 1)); // 35° to 80°
  return { kind: 'kick', turn };
}

// Suggest a club for a distance: the shortest one that gets there.
export function suggestClub(surface, dist) {
  if (surface === 'green') return 'putter';
  const usable = CLUBS.filter((c) => !c.putter && canUseClub(c, surface));
  const enough = [...usable].reverse().find((c) => c.carry * lieFactor(c, surface) >= dist * 0.92);
  return (enough ?? usable[0]).id;
}

// Where the aim marker goes: carry for a full shot, roll for a putt.
export function expectedDistance(surface, power, opts = {}) {
  return isPutt(surface) ? MAX_PUTT * power : flight(surface, power, opts).carry;
}

// Simulate one shot. Returns the path (one frame per step) and the outcome:
// 'holed', 'rest', 'water' or 'out'. Without options it is a plain driver.
// `noise` is two numbers (about -2.5..2.5) that pick where inside the spread
// this shot goes; [0, 0] (the default) hits it exactly as aimed.
export function simulateShot(course, start, angle, power, {
  maxTime = 40, club = 'driver', shot = 'normal', spin = 'none', noise = [0, 0],
} = {}) {
  power = Math.max(0, Math.min(1, power));
  const startSurface = surfaceAt(course, start.x, start.y);
  const sp = spread(startSurface, power, { club, shot });
  angle += noise[0] * sp.angle;
  power *= 1 + noise[1] * sp.carry;
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  const left = { x: dir.y, y: -dir.x };
  const ball = { x: start.x, y: start.y, z: 0, vx: 0, vy: 0, vz: 0 };
  const type = shotById(shot);
  const spinAmount = (SPIN_SIGN[spin] ?? 0) * (clubById(club).spin ?? 0) * (LIE_SPIN[startSurface] ?? 1);
  let gravity = 9.81;
  let side = 0; // sideways acceleration for draws and fades
  let windShare = 1;

  if (isPutt(startSurface)) {
    const v = puttSpeed(MAX_PUTT * power);
    ball.vx = dir.x * v;
    ball.vy = dir.y * v;
  } else {
    const f = flight(startSurface, power, { club, shot });
    const v = f.carry / f.time;
    ball.vx = dir.x * v;
    ball.vy = dir.y * v;
    ball.vz = (4 * f.apex) / f.time;
    gravity = f.gravity;
    side = (2 * f.curve) / (f.time * f.time);
    windShare = type.wind ?? 1;
  }

  const wind = windVector(course.wind);
  const frames = [{ x: ball.x, y: ball.y, z: 0 }];
  let event = null;
  const done = (outcome) => ({ outcome, event, frames, end: { x: ball.x, y: ball.y }, surface: surfaceAt(course, ball.x, ball.y) });
  let landed = false;
  let zip = 0; // backspin speed saved for when the ball settles

  for (let t = 0; t < maxTime; t += DT) {
    const airborne = ball.z > 0 || ball.vz > 0;
    if (airborne) {
      ball.vx += wind.x * WIND_ACCEL * windShare * DT;
      ball.vy += wind.y * WIND_ACCEL * windShare * DT;
      if (!landed) {
        ball.vx -= left.x * side * DT;
        ball.vy -= left.y * side * DT;
      }
      ball.vz -= gravity * DT;
      ball.x += ball.vx * DT;
      ball.y += ball.vy * DT;
      ball.z += ball.vz * DT;
      if (ball.z < TREE_HEIGHT) hitTrees(course, ball);
      if (ball.z <= 0) {
        ball.z = 0;
        const s = surfaceAt(course, ball.x, ball.y);
        if (s === 'water' || s === 'out') { frames.push({ x: ball.x, y: ball.y, z: 0 }); return done(s); }
        const l = LANDING[s];
        let keep = l.keep;
        let rest = l.rest;
        if (!landed) {
          keep = Math.min(0.9, keep * (type.keep ?? 1));
          rest *= type.rest ?? 1;
          // Backspin bites on the first bounce; topspin makes it run.
          if (spinAmount > 0) {
            keep *= 1 - 0.75 * spinAmount;
            if (s === 'green' || s === 'fairway') zip = spinAmount * 0.12 * Math.hypot(ball.vx, ball.vy);
          } else if (spinAmount < 0) {
            keep = Math.min(0.9, keep * (1 - 0.6 * spinAmount));
          }
          landed = true;
          const odd = oddBounce(s, noise[2], noise[3]);
          if (odd?.kind === 'plug') {
            keep = 0;
            rest = 0;
            zip = 0;
            event = 'plug';
          } else if (odd?.kind === 'kick') {
            const c = Math.cos(odd.turn);
            const sn = Math.sin(odd.turn);
            [ball.vx, ball.vy] = [ball.vx * c - ball.vy * sn, ball.vx * sn + ball.vy * c];
            keep = Math.min(0.9, keep * 1.4);
            rest = Math.min(0.6, rest * 1.6);
            zip = 0;
            event = 'kick';
          }
        }
        ball.vx *= keep;
        ball.vy *= keep;
        ball.vz = -ball.vz * rest;
        if (ball.vz < 1) {
          ball.vz = 0;
          // Settled on the ground: the backspin pulls the ball back
          // against the direction it was hit.
          if (zip > 0) {
            ball.vx -= dir.x * zip;
            ball.vy -= dir.y * zip;
            zip = 0;
          }
        }
      }
    } else {
      const s = surfaceAt(course, ball.x, ball.y);
      if (s === 'water' || s === 'out') return done(s);
      const speed = Math.hypot(ball.vx, ball.vy);
      if (Math.hypot(ball.x - course.hole.x, ball.y - course.hole.y) < HOLE_RADIUS && speed < CAPTURE_SPEED) {
        ball.x = course.hole.x;
        ball.y = course.hole.y;
        frames.push({ x: ball.x, y: ball.y, z: 0 });
        return done('holed');
      }
      const { a, b } = ROLL[s];
      const decel = a + b * speed * speed;
      if (speed <= decel * DT) return done('rest');
      ball.vx -= (ball.vx / speed) * decel * DT;
      ball.vy -= (ball.vy / speed) * decel * DT;
      if (s === 'green') {
        const slope = slopeAt(course, ball.x, ball.y);
        ball.vx += slope.x * DT;
        ball.vy += slope.y * DT;
      }
      ball.x += ball.vx * DT;
      ball.y += ball.vy * DT;
      hitTrees(course, ball);
    }
    frames.push({ x: ball.x, y: ball.y, z: ball.z });
  }
  return done('rest');
}

// Bounce off a trunk/crown: reflect the velocity along the normal and lose
// most of the energy. A ball in the air drops out of the tree.
function hitTrees(course, ball) {
  for (const tree of course.trees) {
    const dx = ball.x - tree.x;
    const dy = ball.y - tree.y;
    const d = Math.hypot(dx, dy);
    if (d >= tree.r || d === 0) continue;
    const nx = dx / d;
    const ny = dy / d;
    ball.x = tree.x + nx * tree.r;
    ball.y = tree.y + ny * tree.r;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= 1.3 * vn * nx;
      ball.vy -= 1.3 * vn * ny;
    }
    ball.vx *= 0.4;
    ball.vy *= 0.4;
    if (ball.vz > 0) ball.vz = 0;
  }
}
