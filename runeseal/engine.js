// Pure geometry and puzzle logic. No DOM here, so everything can be tested with `node --test`.
//
// Coordinates: the seal's centre is (0, 0), y points down (as in SVG).
// Angles are in degrees, 0 = straight up, positive direction = clockwise.

export const rad = (d) => (d * Math.PI) / 180;

/** Polar point (r, a) -> [x, y] with 0° straight up and clockwise. */
export function polar(r, a) {
  return [r * Math.sin(rad(a)), -r * Math.cos(rad(a))];
}

/** Rotate [x, y] by `a` degrees around the origin. */
export function rotate([x, y], a) {
  const c = Math.cos(rad(a));
  const s = Math.sin(rad(a));
  return [x * c - y * s, x * s + y * c];
}

const f = (n) => +n.toFixed(2);

/**
 * Turns one primitive into SVG path data and a few points (for the bounding box).
 * Primitives:
 *   { arc: [r, a0, a1] }            arc along a circle with radius r from a0 to a1
 *   { line: [[r, a], [r, a]] }      straight stroke between two polar points
 *   { circle: [r, a, rr] }          circle with radius rr centred on a polar point
 *   { dot: [r, a, rr] }             filled circle
 *   { polygon: [[r, a], ...] }      closed polygon of polar points
 */
export function primitive(p) {
  if (p.arc) {
    const [r, a0, a1] = p.arc;
    const span = a1 - a0;
    const points = [];
    for (let i = 0; i <= 24; i++) points.push(polar(r, a0 + (span * i) / 24));
    if (Math.abs(span) >= 359.99) {
      const [x0, y0] = polar(r, a0);
      const [x1, y1] = polar(r, a0 + 180);
      return {
        d: `M${f(x0)} ${f(y0)}A${r} ${r} 0 1 1 ${f(x1)} ${f(y1)}A${r} ${r} 0 1 1 ${f(x0)} ${f(y0)}Z`,
        points,
      };
    }
    const [x0, y0] = polar(r, a0);
    const [x1, y1] = polar(r, a1);
    const large = Math.abs(span) > 180 ? 1 : 0;
    const sweep = span > 0 ? 1 : 0;
    return { d: `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${large} ${sweep} ${f(x1)} ${f(y1)}`, points };
  }
  if (p.line) {
    const [a, b] = p.line.map(([r, v]) => polar(r, v));
    return { d: `M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}`, points: [a, b] };
  }
  if (p.circle || p.dot) {
    const [r, a, rr] = p.circle || p.dot;
    const [cx, cy] = polar(r, a);
    return {
      d: `M${f(cx - rr)} ${f(cy)}a${rr} ${rr} 0 1 0 ${f(2 * rr)} 0a${rr} ${rr} 0 1 0 ${f(-2 * rr)} 0Z`,
      points: [[cx - rr, cy - rr], [cx + rr, cy + rr]],
      filled: !!p.dot,
    };
  }
  if (p.polygon) {
    const pts = p.polygon.map(([r, v]) => polar(r, v));
    return { d: 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z', points: pts };
  }
  throw new Error('Unknown primitive: ' + JSON.stringify(p));
}

/** Moves a path built from M/L/A (absolute) and a (relative) commands. */
export function translatePath(d, dx, dy) {
  return d.replace(/([MLA])([^MLAaZ]+)/g, (_, cmd, args) => {
    const n = args.trim().split(/[\s,]+/).map(Number);
    if (cmd === 'A') {
      n[5] += dx;
      n[6] += dy;
    } else {
      n[0] += dx;
      n[1] += dy;
    }
    return cmd + n.map(f).join(' ');
  });
}

/**
 * Builds a piece shape from its definition. The strokes are drawn in the seal's coordinates
 * for "rotation 0". The pivot is the centre of the bounding box, and the paths are moved so
 * the pivot becomes (0, 0) locally.
 */
export function buildShape(def) {
  const parts = def.strokes.map(primitive);
  const all = parts.flatMap((d) => d.points);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const sym = def.sym ?? 360;
  // Shapes with rotational symmetry must rotate around the symmetry centre (default: the seal's centre),
  // otherwise a core turned 120° ends up somewhere else than one turned 0°.
  const pivot =
    sym !== 360
      ? def.center ?? [0, 0]
      : [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const radius = Math.max(...all.map(([x, y]) => Math.hypot(x - pivot[0], y - pivot[1])));
  const stroke = parts.filter((d) => !d.filled).map((d) => translatePath(d.d, -pivot[0], -pivot[1])).join('');
  const fill = parts.filter((d) => d.filled).map((d) => translatePath(d.d, -pivot[0], -pivot[1])).join('');
  return { id: def.id, name: def.name, stroke, fill, pivot, radius, sym };
}

/** Where (and at what angle) a shape should sit when it is in a given slot. */
export function slotPose(slot, shape) {
  const rotation = slot.rotation ?? 0;
  const [x, y] = rotate(shape.pivot, rotation);
  return { x, y, rot: rotation };
}

/** Smallest angular distance between a and b when the shape has rotational symmetry `sym` (0 = fully round). */
export function angleDistance(a, b, sym = 360) {
  if (sym === 0) return 0;
  const d = (((a - b) % sym) + sym) % sym;
  return Math.min(d, sym - d);
}

/** The angle closest to `current` that is equivalent to `target` under the symmetry. Keeps pieces from spinning when they lock. */
export function nearestEquivalent(current, target, sym = 360) {
  if (sym === 0) return current;
  const k = Math.round((current - target) / sym);
  return target + k * sym;
}

/**
 * Finds a free slot the piece can snap into. All slots with the same shape are
 * equivalent, so four identical arcs can go in any of the four arc holes.
 */
export function findSnap(piece, slots, shapeMap, tol = { distance: 45, angle: 20 }) {
  let best = null;
  for (const s of slots) {
    if (s.filled || s.shape !== piece.shape) continue;
    const shape = shapeMap[s.shape];
    const target = slotPose(s, shape);
    const distance = Math.hypot(piece.x - target.x, piece.y - target.y);
    const angle = angleDistance(piece.rot, target.rot, shape.sym);
    if (distance <= tol.distance && angle <= tol.angle) {
      const score = distance / tol.distance + angle / tol.angle;
      if (!best || score < best.score) best = { slot: s, target, score };
    }
  }
  return best;
}

/** Small, fast seeded PRNG, so a random seal can be shared as a link. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
