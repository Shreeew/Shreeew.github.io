// The hole collection for Daily Round: classic golf-architecture "template
// holes", each a small function that builds one hole in a local frame (tee
// at (0, 0), played towards negative y). Every template is varied with a seed
// and sometimes mirrored, giving 81 holes. Each day plays 9 of them.
//
// The holes are inspired by famous holes, not copies of them: the shape of
// the idea (an island green, a Redan, a Cape) is generic golf architecture.

import {
  FRINGE, buildHole, dayNumber, hashString, mulberry32, norm, pointAlong, polylineLength, shuffle, sideways,
} from './course.js';

// ---------- Small building helpers ----------

const UP = -Math.PI / 2;
const P = (x, d) => ({ x, y: -d }); // x sideways, d metres forward from the tee
const step = (from, angle, dist) => ({ x: from.x + Math.cos(angle) * dist, y: from.y + Math.sin(angle) * dist });

// A path that goes straight up to a bend, turns by `turn` radians
// (negative = left), and continues until it is `total` metres long.
function dogleg({ bendX, bendD, turn, total, endX }) {
  const tee = P(0, 0);
  const bend = P(bendX, bendD);
  const first = Math.hypot(bend.x, bend.y);
  const angle = Math.atan2(bend.y, bend.x) + turn;
  let end = step(bend, angle, total - first);
  if (endX !== undefined) end = { x: endX, y: end.y };
  return [tee, bend, end];
}

// The part of a path between two distances, with any bends in between.
function slice(path, from, to) {
  const pts = [pointAlong(path, from)];
  let walked = 0;
  for (let i = 1; i < path.length; i++) {
    walked += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    if (walked > from && walked < to) pts.push(path[i]);
  }
  pts.push(pointAlong(path, to));
  return pts.map(({ x, y }) => ({ x, y }));
}

const fairway = (path, from, to, halfWidth) => ({ halfWidth, points: slice(path, from, to) });

// Distance from an ellipse's centre to its edge in world direction `a`.
function edgeR(e, a) {
  const rel = a - e.rot;
  return 1 / Math.hypot(Math.cos(rel) / e.rx, Math.sin(rel) / e.ry);
}

// A bunker hugging the green at world angle `a`, curved along its edge.
function greensideBunker(g, a, between, size = 1) {
  const ry = between(2.8, 4.2) * size;
  const d = edgeR(g, a) + FRINGE + ry + between(0.5, 2);
  return { x: g.x + Math.cos(a) * d, y: g.y + Math.sin(a) * d, rx: between(5, 9) * size, ry, rot: a + Math.PI / 2 };
}

function greensideBunkers(g, n, rand, between, size) {
  const out = [];
  const start = rand() * 2 * Math.PI;
  for (let i = 0; i < n; i++) {
    out.push(greensideBunker(g, start + (i * 2 * Math.PI) / n + between(-0.4, 0.4), between, size));
  }
  return out;
}

// A clump of trees (used to guard the inside of a dogleg).
function clump(center, n, spread, between) {
  return Array.from({ length: n }, () => ({
    x: center.x + between(-spread, spread), y: center.y + between(-spread, spread), r: between(3, 5),
  }));
}

// Where the inside of the bend at path[i] is.
function inside(path, i) {
  const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
  const u = norm(a.x - b.x, a.y - b.y);
  const v = norm(c.x - b.x, c.y - b.y);
  return norm(u.x + v.x, u.y + v.y);
}

// A wavy stream across the path at distance d, `reach` metres to each side.
function creekAcross(path, d, reach, between, halfWidth = 3.5) {
  const p = pointAlong(path, d);
  const points = [];
  for (let off = -reach; off <= reach; off += reach / 5) {
    const q = sideways(p, off);
    const wobble = between(-4, 4);
    points.push({ x: q.x + Math.cos(p.angle) * wobble, y: q.y + Math.sin(p.angle) * wobble });
  }
  return { halfWidth, points };
}

const greenAt = (p, rx, ry, rot = 0) => ({ x: p.x, y: p.y, rx, ry, rot });
const end = (path) => path[path.length - 1];

// ---------- Templates ----------

export const TEMPLATES = [
  // ----- Par 3 -----
  {
    id: 'island', name: 'Island Green', par: 3, count: 3,
    inspiration: 'the 17th at TPC Sawgrass',
    about: 'The green sits in the water. Miss it, and you are in the pond.',
    build: ({ rand, between }) => {
      const L = between(115, 140);
      const path = [P(0, 0), P(between(-10, 10), L)];
      const r = between(11, 13);
      const g = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      return {
        par: 3, path, green: g, island: true, wind: [2, 7], margins: { top: 45 },
        water: [{ x: g.x, y: g.y + between(-4, 4), rx: r + between(18, 26), ry: r + between(16, 22), rot: between(-0.3, 0.3) }],
      };
    },
  },
  {
    id: 'redan', name: 'Redan', par: 3, count: 3,
    inspiration: 'the 15th at North Berwick',
    about: 'A long, angled green that slopes away from you, with a deep bunker short left.',
    build: ({ between }) => {
      const L = between(165, 195);
      const path = [P(0, 0), P(between(-5, 5), L)];
      const rot = between(0.65, 0.85); // axis from back-left to front-right
      const g = greenAt(end(path), between(19, 22), between(8, 9.5), rot);
      const axis = { x: Math.cos(rot), y: Math.sin(rot) }; // points front-right
      const front = { x: -axis.y, y: axis.x }; // points front-left
      return {
        par: 3, path, green: g, wind: [1, 6],
        slope: { x: -axis.x * 0.22, y: -axis.y * 0.22 }, // runs away to the back-left
        fairways: [{ halfWidth: 9, points: [{ x: g.x + axis.x * 30, y: g.y + 42 }, { x: g.x + axis.x * 12, y: g.y + axis.y * 12 }] }],
        bunkers: [
          { x: g.x + front.x * (g.ry + FRINGE + 4) - axis.x * 6, y: g.y + front.y * (g.ry + FRINGE + 4) - axis.y * 6, rx: 11, ry: 3.8, rot },
          { x: g.x - front.x * (g.ry + FRINGE + 3.5) + axis.x * 5, y: g.y - front.y * (g.ry + FRINGE + 3.5) + axis.y * 5, rx: 7, ry: 3, rot },
        ],
      };
    },
  },
  {
    id: 'postage', name: 'Postage Stamp', par: 3, count: 2,
    inspiration: 'the 8th at Royal Troon',
    about: 'A short hole with a tiny green and bunkers on every side.',
    build: ({ rand, between }) => {
      const L = between(105, 125);
      const path = [P(0, 0), P(between(-6, 6), L)];
      const g = greenAt(end(path), between(7, 8.5), between(5.5, 6.5), between(-0.4, 0.4));
      return { par: 3, path, green: g, wind: [3, 8], treeDensity: 1.2, bunkers: greensideBunkers(g, 5, rand, between, 0.65) };
    },
  },
  {
    id: 'amen', name: 'The Creek', par: 3, count: 3,
    inspiration: 'the 12th at Augusta National',
    about: 'A wide, shallow green with a creek right in front. The wind is hard to read.',
    build: ({ between }) => {
      const L = between(140, 160);
      const path = [P(0, 0), P(between(-8, 8), L)];
      const g = greenAt(end(path), between(15, 18), between(5.5, 7), between(-0.2, 0.2));
      return {
        par: 3, path, green: g, wind: [3, 8],
        creeks: [creekAcross(path, L - g.ry - FRINGE - between(9, 12), 100, between)],
        bunkers: [
          { x: g.x + between(-5, 5), y: g.y + g.ry + FRINGE + 3, rx: 5, ry: 2.5, rot: 0 },
          { x: g.x - 8, y: g.y - g.ry - FRINGE - 3.5, rx: 6, ry: 3, rot: 0.1 },
          { x: g.x + 9, y: g.y - g.ry - FRINGE - 3.5, rx: 5, ry: 3, rot: -0.1 },
        ],
      };
    },
  },
  {
    id: 'biarritz', name: 'Biarritz', par: 3, count: 2,
    inspiration: 'the 9th at Yale Golf Course',
    about: 'A long green with a deep swale in the middle. The hole is cut in front of it or behind it.',
    build: ({ between }) => {
      const L = between(185, 210);
      const path = [P(0, 0), P(between(-6, 6), L)];
      const g = greenAt(end(path), between(8, 10), between(24, 28), 0);
      const side = g.rx + FRINGE + 3.5;
      return {
        par: 3, path, green: g, wind: [1, 6],
        tiers: [
          { x: g.x, y: g.y + 4, nx: 0, ny: -1, width: 4, strength: 1 },
          { x: g.x, y: g.y - 4, nx: 0, ny: 1, width: 4, strength: 1 },
        ],
        fairways: [{ halfWidth: 9, points: [{ x: g.x, y: g.y + g.ry + 30 }, { x: g.x, y: g.y + g.ry }] }],
        bunkers: [
          { x: g.x - side, y: g.y, rx: 3, ry: 14, rot: 0 },
          { x: g.x + side, y: g.y, rx: 3, ry: 14, rot: 0 },
        ],
      };
    },
  },
  {
    id: 'eden', name: 'Eden', par: 3, count: 3,
    inspiration: 'the 11th on the Old Course, St Andrews',
    about: 'The green slopes hard towards you, and a river runs right behind it.',
    build: ({ between }) => {
      const L = between(150, 175);
      const path = [P(0, 0), P(between(-6, 6), L)];
      const g = greenAt(end(path), between(13, 15), between(9, 11), between(-0.2, 0.2));
      const river = [];
      for (let x = -130; x <= 130; x += 26) river.push({ x: g.x + x, y: g.y - g.ry - between(16, 20) });
      return {
        par: 3, path, green: g, wind: [2, 8], treeDensity: 0.4,
        slope: { x: between(-0.04, 0.04), y: between(0.22, 0.26) },
        creeks: [{ halfWidth: 8, points: river }],
        bunkers: [
          { x: g.x + g.rx * 0.5, y: g.y + g.ry + FRINGE + 2.5, rx: 3.5, ry: 3, rot: 0 }, // the deep one in front
          { x: g.x - g.rx - FRINGE - 5, y: g.y - 2, rx: 4, ry: 8, rot: 0 },
        ],
      };
    },
  },
  {
    id: 'cliff', name: 'The Cliff', par: 3, count: 2,
    inspiration: 'the 7th at Pebble Beach',
    about: 'A short hole out towards the sea. Short, but the wind decides.',
    build: ({ rand, between }) => {
      const L = between(95, 115);
      const path = [P(0, 0), P(between(-4, 4), L)];
      const g = greenAt(end(path), between(8, 10), between(7, 8.5), rand() * Math.PI);
      const gap = g.rx + FRINGE + between(4, 7);
      return {
        par: 3, path, green: g, wind: [4, 9], treeDensity: 0.4,
        water: [
          { x: g.x - gap - 80, y: -L * 0.65, rx: 80, ry: L * 0.9 + 30, rot: 0 },
          { x: g.x - 25, y: g.y - g.ry - FRINGE - between(8, 12) - 25, rx: 70, ry: 25, rot: 0 },
        ],
        bunkers: [
          greensideBunker(g, Math.PI / 2 + between(-0.3, 0.3), between, 0.7),
          greensideBunker(g, between(-0.4, 0.4), between, 0.7),
          greensideBunker(g, -Math.PI / 4 + between(-0.3, 0.3), between, 0.6),
        ],
      };
    },
  },

  // ----- Par 4 -----
  {
    id: 'cape', name: 'Cape', par: 4, count: 6,
    inspiration: 'the 5th at Mid Ocean Club',
    about: 'The dogleg bends around a lake. The more you cut off, the shorter the hole.',
    build: ({ rand, between }) => {
      const path = dogleg({ bendX: between(0, 12), bendD: between(195, 215), turn: -between(0.5, 0.75), total: between(340, 390) });
      const L = polylineLength(path);
      const hw = between(13, 16);
      const inner = inside(path, 1);
      const off = hw + between(10, 18);
      const g = end(path);
      const r = between(12, 15);
      const green = greenAt(g, r, r * between(0.8, 1), rand() * Math.PI);
      return {
        par: 4, path, green, wind: [1, 7],
        fairways: [fairway(path, 70, L, hw)],
        water: [{ x: path[1].x + inner.x * off, y: path[1].y + inner.y * off, rx: between(38, 50), ry: between(18, 24), rot: Math.atan2(g.y, g.x) }],
        bunkers: greensideBunkers(green, 2, rand, between),
      };
    },
  },
  {
    id: 'road', name: 'Road', par: 4, count: 5,
    inspiration: 'the 17th on the Old Course, St Andrews',
    about: 'A dogleg around a "hotel wall" of trees. A narrow, angled green with a pot bunker in front and out of bounds right behind.',
    build: ({ between }) => {
      const path = dogleg({ bendX: between(-10, 0), bendD: between(215, 235), turn: between(0.45, 0.65), total: between(360, 410) });
      const L = polylineLength(path);
      const hw = between(13, 15);
      const g = end(path);
      const dir = Math.atan2(g.y - path[1].y, g.x - path[1].x);
      const green = greenAt(g, between(17, 19), between(5.5, 6.5), dir + Math.PI / 2 + 0.5);
      const back = { x: Math.cos(dir), y: Math.sin(dir) };
      const left = { x: Math.sin(dir), y: -Math.cos(dir) };
      const potD = edgeR(green, dir + Math.PI) + FRINGE + 2.6;
      const inner = inside(path, 1);
      const hotel = { x: path[1].x + inner.x * (hw + 22), y: path[1].y + inner.y * (hw + 22) };
      return {
        par: 4, path, green, wind: [2, 8], margins: { top: 8, right: 10 },
        fairways: [fairway(path, 70, L - 4, hw)],
        trees: clump(hotel, 22, 16, between),
        bunkers: [{ x: g.x - back.x * potD + left.x * between(1, 4), y: g.y - back.y * potD + left.y * between(1, 4), rx: 3, ry: 2.6, rot: dir + Math.PI / 2 }],
      };
    },
  },
  {
    id: 'burn', name: 'The Burn', par: 4, count: 6,
    inspiration: 'the Barry Burn at Carnoustie',
    about: 'A burn crosses the fairway. Carry it, or lay up short.',
    build: ({ rand, between }) => {
      const path = [P(0, 0), P(between(-15, 15), between(150, 190)), P(between(-25, 25), between(340, 375))];
      const L = polylineLength(path);
      const hw = between(13, 16);
      const dc = between(205, 230);
      const r = between(12, 15);
      const green = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      return {
        par: 4, path, green, wind: [1, 7],
        fairways: [fairway(path, 70, dc - 12, hw), fairway(path, dc + 10, L, hw)],
        creeks: [creekAcross(path, dc, 110, between)],
        bunkers: greensideBunkers(green, 2, rand, between),
      };
    },
  },
  {
    id: 'plateau', name: 'Double Plateau', par: 4, count: 6,
    inspiration: "Seth Raynor's Double Plateau greens",
    about: 'The green has two tiers with a steep edge between them. End up on the wrong tier, and the putt gets long.',
    build: ({ rand, between, sign }) => {
      const path = [P(0, 0), P(sign() * between(5, 25), between(200, 230)), P(sign() * between(0, 25), between(360, 405))];
      const L = polylineLength(path);
      const hw = between(13, 16);
      const g = greenAt(end(path), between(15, 17), between(14, 16), 0);
      const a = Math.PI / 2 + between(-0.4, 0.4); // tier faces the front
      const n = { x: Math.cos(a), y: Math.sin(a) };
      const p = pointAlong(path, between(225, 245));
      return {
        par: 4, path, green: g, wind: [1, 7],
        tiers: [{ x: g.x - n.x * 1.25, y: g.y - n.y * 1.25, nx: n.x, ny: n.y, width: 2.5, strength: 1.6 }],
        fairways: [fairway(path, 70, L, hw)],
        bunkers: [
          { ...sideways(p, -hw * 0.7), rx: 9, ry: 4, rot: p.angle + Math.PI / 2 },
          { ...sideways(p, hw * 0.8), rx: 8, ry: 4, rot: p.angle + Math.PI / 2 },
          ...greensideBunkers(g, 2, rand, between),
        ],
      };
    },
  },
  {
    id: 'coast', name: 'The Coastline', par: 4, count: 5,
    inspiration: 'the 8th at Pebble Beach',
    about: 'The sea runs along one whole side of the hole, and the approach crosses a cove.',
    build: ({ rand, between }) => {
      const bendD = between(240, 260);
      const path = dogleg({ bendX: between(0, 10), bendD, turn: -between(0.35, 0.55), total: between(350, 390) });
      const L = polylineLength(path);
      const hw = between(13, 15);
      const r = between(11, 14);
      const green = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      const inner = inside(path, 1);
      const mid = { x: (path[1].x + path[2].x) / 2, y: (path[1].y + path[2].y) / 2 };
      const dir = Math.atan2(path[2].y - path[1].y, path[2].x - path[1].x);
      return {
        par: 4, path, green, wind: [3, 9], treeDensity: 0.3,
        fairways: [fairway(path, 70, bendD + 10, hw), fairway(path, L - 30, L, 10)],
        water: [
          { x: -hw - between(10, 16) - 60, y: -bendD * 0.55, rx: 60, ry: bendD * 0.5, rot: 0 },
          { x: mid.x + inner.x * between(18, 26), y: mid.y + inner.y * between(18, 26), rx: 32, ry: 16, rot: dir },
        ],
        bunkers: greensideBunkers(green, 2, rand, between, 0.8),
      };
    },
  },
  {
    id: 'drivable', name: 'The Temptation', par: 4, count: 5,
    inspiration: 'the 10th at The Belfry',
    about: 'A short par 4. Go for the green over the pond, or play it safe to the right.',
    build: ({ rand, between }) => {
      const path = [P(0, 0), P(between(20, 30), between(170, 190)), P(between(-15, 0), between(255, 280))];
      const L = polylineLength(path);
      const r = between(11, 13);
      const green = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      const dir = Math.atan2(green.y, green.x);
      const d = Math.hypot(green.x, green.y) - r - FRINGE - between(16, 22);
      return {
        par: 4, path, green, wind: [1, 6], treeDensity: 1.3,
        fairways: [fairway(path, 60, L, between(12, 14))],
        water: [{ x: Math.cos(dir) * d - 6, y: Math.sin(dir) * d, rx: 18, ry: 12, rot: dir }],
        bunkers: [greensideBunker(green, between(-0.5, 0.5), between)],
      };
    },
  },
  {
    id: 'pots', name: 'Pot Bunkers', par: 4, count: 6,
    inspiration: 'the links courses of Scotland, like Carnoustie',
    about: 'A links hole with no trees, but small, deep pot bunkers everywhere, and plenty of wind.',
    build: ({ rand, between }) => {
      const path = [P(0, 0), P(between(-15, 15), between(180, 220)), P(between(-15, 15), between(370, 415))];
      const L = polylineLength(path);
      const hw = between(14, 17);
      const r = between(12, 15);
      const green = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      const pots = [];
      const n = 8 + Math.floor(rand() * 5);
      for (let i = 0; i < n; i++) {
        const p = pointAlong(path, between(150, L - 40));
        pots.push({ ...sideways(p, between(-hw - 5, hw + 5)), rx: between(2.5, 3.5), ry: between(2.4, 3), rot: rand() * Math.PI });
      }
      return {
        par: 4, path, green, wind: [4, 10], treeDensity: 0.15,
        fairways: [fairway(path, 60, L, hw)],
        bunkers: [...pots, ...greensideBunkers(green, 3, rand, between, 0.5)],
      };
    },
  },
  {
    id: 'parkland', name: 'Parkland', par: 4, count: 6,
    inspiration: 'classic parkland courses with trees lining the fairway',
    about: 'A dogleg between the trees, with bunkers where drives tend to land.',
    build: ({ rand, between, sign }) => {
      const path = dogleg({ bendX: sign() * between(5, 15), bendD: between(190, 220), turn: sign() * between(0.25, 0.5), total: between(300, 390) });
      const L = polylineLength(path);
      const hw = between(12, 16);
      const r = between(12, 16);
      const green = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      const inner = inside(path, 1);
      const corner = { x: path[1].x + inner.x * (hw + 24), y: path[1].y + inner.y * (hw + 24) };
      const p = pointAlong(path, between(200, 240));
      const water = [];
      if (rand() < 0.5) {
        const q = pointAlong(path, L * between(0.45, 0.75));
        water.push({ ...sideways(q, sign() * (hw + between(8, 20))), rx: between(18, 30), ry: between(10, 16), rot: q.angle });
      }
      return {
        par: 4, path, green, wind: [0, 6], water,
        fairways: [fairway(path, 70, L, hw)],
        trees: clump(corner, 12, 16, between),
        bunkers: [{ ...sideways(p, sign() * hw * 0.8), rx: 9, ry: 4.5, rot: p.angle }, ...greensideBunkers(green, 2, rand, between)],
      };
    },
  },

  // ----- Par 5 -----
  {
    id: 'waste', name: 'The Wasteland', par: 5, count: 5,
    inspiration: 'the 7th at Pine Valley',
    about: 'A huge belt of sand crosses the hole, and the green is ringed by bunkers.',
    build: ({ rand, between }) => {
      const path = [P(0, 0), P(between(-15, 15), between(250, 280)), P(between(-20, 20), between(500, 535))];
      const L = polylineLength(path);
      const hw = between(13, 16);
      const r = between(12, 14);
      const green = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      const dc = between(310, 330);
      const p = pointAlong(path, dc);
      const ry = between(36, 44);
      return {
        par: 5, path, green, wind: [1, 7], corridor: 14,
        fairways: [fairway(path, 70, dc - ry - 2, hw), fairway(path, dc + ry + 2, L, hw)],
        bunkers: [{ x: p.x, y: p.y, rx: ry, ry: between(45, 60), rot: p.angle }, ...greensideBunkers(green, 5, rand, between, 0.8)],
      };
    },
  },
  {
    id: 'azalea', name: 'Azalea Bend', par: 5, count: 4,
    inspiration: 'the 13th at Augusta National',
    about: 'A dogleg along a creek that finally crosses in front of the green. You can reach the green in two if you dare.',
    build: ({ rand, between }) => {
      const path = dogleg({ bendX: between(0, 10), bendD: between(240, 260), turn: -between(0.45, 0.65), total: between(460, 500) });
      const L = polylineLength(path);
      const hw = between(13, 15);
      const r = between(12, 15);
      const green = greenAt(end(path), r, r * between(0.75, 0.9), rand() * Math.PI);
      const s = (d, off) => sideways(pointAlong(path, d), off);
      const cross = L - r - FRINGE - between(10, 14);
      const inner = inside(path, 1);
      return {
        par: 5, path, green, wind: [1, 7],
        fairways: [fairway(path, 70, cross - 10, hw)],
        creeks: [{ halfWidth: 3.5, points: [s(150, -(hw + 14)), s(250, -(hw + 12)), s(L - 70, -(hw + 9)), s(cross, -(hw + 4)), s(cross, 40)] }],
        trees: clump({ x: path[1].x + inner.x * (hw + 45), y: path[1].y + inner.y * (hw + 45) }, 16, 18, between),
        bunkers: greensideBunkers(green, 2, rand, between),
      };
    },
  },
  {
    id: 'snake', name: 'The Snake', par: 5, count: 5,
    inspiration: 'double doglegs on classic parkland courses',
    about: 'The hole bends twice. Put the ball in the right spot, and you get to see the green.',
    build: ({ rand, between, sign }) => {
      const s1 = sign();
      const path = [P(0, 0), P(s1 * between(25, 50), between(170, 200)), P(-s1 * between(20, 45), between(330, 370)), P(between(-15, 15), between(470, 510))];
      const L = polylineLength(path);
      const hw = between(12, 15);
      const r = between(12, 15);
      const green = greenAt(end(path), r, r * between(0.8, 1), rand() * Math.PI);
      const corner = (i) => {
        const n = inside(path, i);
        return { x: path[i].x + n.x * (hw + 24), y: path[i].y + n.y * (hw + 24) };
      };
      const p = pointAlong(path, between(220, 260));
      return {
        par: 5, path, green, wind: [0, 6],
        fairways: [fairway(path, 70, L, hw)],
        trees: [...clump(corner(1), 10, 14, between), ...clump(corner(2), 10, 14, between)],
        bunkers: [{ ...sideways(p, sign() * hw * 0.8), rx: 9, ry: 4.5, rot: p.angle }, ...greensideBunkers(green, 2, rand, between)],
      };
    },
  },
  {
    id: 'long', name: 'The Long One', par: 5, count: 4,
    inspiration: 'the 14th on the Old Course, St Andrews',
    about: 'A long links hole with out of bounds down the right, a cluster of pot bunkers and a giant bunker in the middle of the fairway.',
    build: ({ rand, between }) => {
      const path = [P(0, 0), P(between(-12, -4), between(250, 270)), P(between(-10, 5), between(505, 540))];
      const L = polylineLength(path);
      const hw = between(15, 18);
      const r = between(13, 16);
      const green = greenAt(end(path), r, r * between(0.75, 0.9), rand() * Math.PI);
      const beardies = [];
      for (let i = 0; i < 4; i++) {
        const p = pointAlong(path, between(215, 250));
        beardies.push({ ...sideways(p, -between(hw * 0.4, hw + 3)), rx: 3, ry: 2.6, rot: rand() * Math.PI });
      }
      const h = pointAlong(path, L - between(95, 115));
      return {
        par: 5, path, green, wind: [3, 9], treeDensity: 0.2, margins: { right: 12 },
        fairways: [fairway(path, 60, L, hw)],
        bunkers: [...beardies, { x: h.x, y: h.y, rx: 7, ry: 12, rot: h.angle }, ...greensideBunkers(green, 2, rand, between, 0.8)],
      };
    },
  },
];

// ---------- The collection of 81 holes ----------

const ROMAN = ['', ' II', ' III', ' IV', ' V', ' VI', ' VII'];

export const HOLES = TEMPLATES.flatMap((t) => Array.from({ length: t.count }, (_, i) => ({
  id: `${t.id}-${i + 1}`,
  name: `${t.name}${ROMAN[i]}`,
  par: t.par,
  template: t,
  seed: hashString(`${t.id}:${i}`),
  mirror: i % 2 === 1,
})));

const cache = new Map();
export function getHole(id) {
  if (!cache.has(id)) {
    const h = HOLES.find((x) => x.id === id);
    const course = buildHole(h.template, h.seed, { mirror: h.mirror });
    cache.set(id, { ...course, id: h.id, name: h.name, inspiration: h.template.inspiration, about: h.template.about });
  }
  return cache.get(id);
}

// ---------- Daily rotation ----------
// The 81 holes are reshuffled every 9 days. Within a block of 9 days every
// hole is played exactly once, and every round has 2 par 3s, 5 par 4s and
// 2 par 5s (par 36).

export const ROUND_SHAPE = { 3: 2, 4: 5, 5: 2 };
export const ROUND_LENGTH = 9;

export function dailyRound(dateStr) {
  const number = dayNumber(dateStr);
  const block = Math.floor((number - 1) / ROUND_LENGTH);
  const day = (((number - 1) % ROUND_LENGTH) + ROUND_LENGTH) % ROUND_LENGTH;
  const rand = mulberry32(hashString(`golf-block:${block}`));
  const picked = [];
  for (const par of [3, 4, 5]) {
    const pool = shuffle(HOLES.filter((h) => h.par === par), rand);
    const n = ROUND_SHAPE[par];
    picked.push(...pool.slice(day * n, day * n + n));
  }
  // Order the round: shuffled, but never two par 3s in a row and never
  // starting on a par 3.
  const order = mulberry32(hashString(`golf-order:${dateStr}`));
  let holes;
  do holes = shuffle(picked, order);
  while (holes[0].par === 3 || holes.some((h, i) => i > 0 && h.par === 3 && holes[i - 1].par === 3));
  return { date: dateStr, number, ids: holes.map((h) => h.id), pars: holes.map((h) => h.par) };
}
