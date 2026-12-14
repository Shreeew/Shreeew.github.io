// The hole collection for Dagens runde: classic golf-architecture "template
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
    id: 'island', name: 'Øygreen', par: 3, count: 3,
    inspiration: '17. hull på TPC Sawgrass',
    about: 'Greenen ligger i vann. Bommer du, er det rett i dammen.',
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
    inspiration: '15. hull på North Berwick',
    about: 'Lang, skrå green som heller bort fra deg, med en dyp bunker foran til venstre.',
    build: ({ between }) => {
      const L = between(165, 195);
      const path = [P(0, 0), P(between(-5, 5), L)];
      const rot = between(0.65, 0.85); // axis from back-left to front-right
      const g = greenAt(end(path), between(19, 22), between(8, 9.5), rot);
      const axis = { x: Math.cos(rot), y: Math.sin(rot) }; // points front-right
      const front = { x: -axis.y, y: axis.x }; // points front-left
      return {
        par: 3, path, green: g, wind: [1, 6],
        slope: { x: -axis.x * 0.45, y: -axis.y * 0.45 }, // runs away to the back-left
        fairways: [{ halfWidth: 9, points: [{ x: g.x + axis.x * 30, y: g.y + 42 }, { x: g.x + axis.x * 12, y: g.y + axis.y * 12 }] }],
        bunkers: [
          { x: g.x + front.x * (g.ry + FRINGE + 4) - axis.x * 6, y: g.y + front.y * (g.ry + FRINGE + 4) - axis.y * 6, rx: 11, ry: 3.8, rot },
          { x: g.x - front.x * (g.ry + FRINGE + 3.5) + axis.x * 5, y: g.y - front.y * (g.ry + FRINGE + 3.5) + axis.y * 5, rx: 7, ry: 3, rot },
        ],
      };
    },
  },
  {
    id: 'postage', name: 'Frimerket', par: 3, count: 2,
    inspiration: '8. hull på Royal Troon',
    about: 'Kort hull med en bitteliten green og bunkere på alle kanter.',
    build: ({ rand, between }) => {
      const L = between(105, 125);
      const path = [P(0, 0), P(between(-6, 6), L)];
      const g = greenAt(end(path), between(7, 8.5), between(5.5, 6.5), between(-0.4, 0.4));
      return { par: 3, path, green: g, wind: [3, 8], treeDensity: 1.2, bunkers: greensideBunkers(g, 5, rand, between, 0.65) };
    },
  },
  {
    id: 'amen', name: 'Bekken foran', par: 3, count: 3,
    inspiration: '12. hull på Augusta National',
    about: 'Bred og grunn green med en bekk rett foran. Vinden er vanskelig å lese.',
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
    inspiration: '9. hull på Yale Golf Course',
    about: 'Lang green med en dyp dump på midten. Hullet står foran eller bak den.',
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
    inspiration: '11. hull på Old Course, St Andrews',
    about: 'Greenen heller kraftig mot deg, og det renner en elv rett bak.',
    build: ({ between }) => {
      const L = between(150, 175);
      const path = [P(0, 0), P(between(-6, 6), L)];
      const g = greenAt(end(path), between(13, 15), between(9, 11), between(-0.2, 0.2));
      const river = [];
      for (let x = -130; x <= 130; x += 26) river.push({ x: g.x + x, y: g.y - g.ry - between(16, 20) });
      return {
        par: 3, path, green: g, wind: [2, 8], treeDensity: 0.4,
        slope: { x: between(-0.1, 0.1), y: between(0.5, 0.6) },
        creeks: [{ halfWidth: 8, points: river }],
        bunkers: [
          { x: g.x + g.rx * 0.5, y: g.y + g.ry + FRINGE + 2.5, rx: 3.5, ry: 3, rot: 0 }, // the deep one in front
          { x: g.x - g.rx - FRINGE - 5, y: g.y - 2, rx: 4, ry: 8, rot: 0 },
        ],
      };
    },
  },
  {
    id: 'cliff', name: 'Klippen', par: 3, count: 2,
    inspiration: '7. hull på Pebble Beach',
    about: 'Kort hull ut mot havet. Kort, men vinden bestemmer.',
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
    inspiration: '5. hull på Mid Ocean Club',
    about: 'Doglegen går rundt en innsjø. Jo mer du kutter, desto kortere blir hullet.',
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
    inspiration: '17. hull på Old Course, St Andrews',
    about: 'Dogleg rundt en «hotellvegg» av trær. Smal, skrå green med en pottebunker foran og out of bounds rett bak.',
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
    id: 'burn', name: 'Bekkeløpet', par: 4, count: 6,
    inspiration: 'Barry Burn på Carnoustie',
    about: 'En bekk krysser fairwayen. Slå over den, eller legg deg foran.',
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
    id: 'plateau', name: 'Dobbelplatå', par: 4, count: 6,
    inspiration: 'Double Plateau-greenene til Seth Raynor',
    about: 'Greenen har to nivåer med en bratt kant imellom. Havner du på feil nivå, blir putten lang.',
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
    id: 'coast', name: 'Kystlinjen', par: 4, count: 5,
    inspiration: '8. hull på Pebble Beach',
    about: 'Havet følger hele den ene siden av hullet, og innspillet går over en vik.',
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
    id: 'drivable', name: 'Fristelsen', par: 4, count: 5,
    inspiration: '10. hull på The Belfry',
    about: 'Kort par 4. Du kan gå for greenen over dammen, eller spille trygt til høyre.',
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
    id: 'pots', name: 'Pottebunkere', par: 4, count: 6,
    inspiration: 'linksbanene i Skottland, som Carnoustie',
    about: 'Linksbane uten trær, men med små, dype pottebunkere overalt, og mye vind.',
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
    inspiration: 'klassiske parkbaner med trær langs fairwayen',
    about: 'En dogleg mellom trærne, med bunkere der drivet ofte lander.',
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
    id: 'waste', name: 'Ørkenbeltet', par: 5, count: 5,
    inspiration: '7. hull på Pine Valley',
    about: 'Et enormt sandbelte krysser hullet, og greenen er omringet av bunkere.',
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
    id: 'azalea', name: 'Azalea-svingen', par: 5, count: 4,
    inspiration: '13. hull på Augusta National',
    about: 'Dogleg langs en bekk som til slutt krysser foran greenen. Du kan nå greenen på to slag hvis du tør.',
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
    id: 'snake', name: 'Slangen', par: 5, count: 5,
    inspiration: 'doble doglegs på klassiske parkbaner',
    about: 'Hullet svinger to ganger. Plasser ballen riktig, så får du se greenen.',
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
    id: 'long', name: 'Det lange', par: 5, count: 4,
    inspiration: '14. hull på Old Course, St Andrews',
    about: 'Langt linkshull med out of bounds langs høyre side, en gruppe pottebunkere og en kjempebunker midt i fairwayen.',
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
