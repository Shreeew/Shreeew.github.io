// Ball physics for Dagens runde. A fixed-timestep simulation in metres and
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
  green: { a: 1.2, b: 0.06 },
  rough: { a: 8, b: 0.08 },
  sand: { a: 30, b: 0.2 },
};

// On landing: share of horizontal speed kept, and how high it bounces.
const LANDING = {
  tee: { keep: 0.35, rest: 0.3 },
  fairway: { keep: 0.35, rest: 0.3 },
  green: { keep: 0.25, rest: 0.2 },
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

// The flight for a given power: carry distance, time in the air, apex height.
export function flight(surface, power) {
  const carry = MAX_CARRY * power * (LIE[surface] ?? 1);
  const time = 1.2 + 2.4 * power;
  const apex = 3 + 27 * power;
  return { carry, time, apex, gravity: (8 * apex) / (time * time) };
}

// Where the aim marker goes: carry for a full shot, roll for a putt.
export function expectedDistance(surface, power) {
  return isPutt(surface) ? MAX_PUTT * power : flight(surface, power).carry;
}

// Simulate one shot. Returns the path (one frame per step) and the outcome:
// 'holed', 'rest', 'water' or 'out'.
export function simulateShot(course, start, angle, power, { maxTime = 40 } = {}) {
  power = Math.max(0, Math.min(1, power));
  const startSurface = surfaceAt(course, start.x, start.y);
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  const ball = { x: start.x, y: start.y, z: 0, vx: 0, vy: 0, vz: 0 };
  let gravity = 9.81;

  if (isPutt(startSurface)) {
    const v = puttSpeed(MAX_PUTT * power);
    ball.vx = dir.x * v;
    ball.vy = dir.y * v;
  } else {
    const f = flight(startSurface, power);
    const v = f.carry / f.time;
    ball.vx = dir.x * v;
    ball.vy = dir.y * v;
    ball.vz = (4 * f.apex) / f.time;
    gravity = f.gravity;
  }

  const wind = windVector(course.wind);
  const frames = [{ x: ball.x, y: ball.y, z: 0 }];
  const done = (outcome) => ({ outcome, frames, end: { x: ball.x, y: ball.y }, surface: surfaceAt(course, ball.x, ball.y) });

  for (let t = 0; t < maxTime; t += DT) {
    const airborne = ball.z > 0 || ball.vz > 0;
    if (airborne) {
      ball.vx += wind.x * WIND_ACCEL * DT;
      ball.vy += wind.y * WIND_ACCEL * DT;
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
        ball.vx *= l.keep;
        ball.vy *= l.keep;
        ball.vz = -ball.vz * l.rest;
        if (ball.vz < 1) ball.vz = 0;
      }
    } else {
      const s = surfaceAt(course, ball.x, ball.y);
      if (s === 'water' || s === 'out') return done(s);
      let speed = Math.hypot(ball.vx, ball.vy);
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
