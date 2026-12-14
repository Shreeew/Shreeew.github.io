// Pure functions for geometry and ranking. Used by app.js and tested with node.
(function (exports) {
  const R = 6371000; // earth radius in metres
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;

  /** Straight-line distance (metres) between two points. */
  function distance(a, b) {
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  /** Bearing from a to b in degrees (0 = north, 90 = east). */
  function bearing(a, b) {
    const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
    const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }

  // Streets aren't straight lines: multiply the straight-line distance by a detour factor.
  const DETOUR = 1.3;
  const WALKING_SPEED = 80; // metres per minute (about 4.8 km/h)

  function walkingMinutes(metres) {
    return (metres * DETOUR) / WALKING_SPEED;
  }

  /**
   * Ranks venues.
   *  - "cheapest": lowest price, distance as the tiebreak
   *  - "nearest": shortest distance
   *  - "value": lowest total cost = price + nokPerMin * walking minutes
   * Places without a known price get the median price + a 10 % uncertainty premium in value mode,
   * and end up last in cheapest mode.
   * maxMetres limits the straight-line distance; 0 means no limit.
   */
  function rank(venues, pos, { mode = "value", nokPerMin = 3, maxMetres = 0 } = {}) {
    const known = venues.map((u) => u.price_half_litre).filter((p) => typeof p === "number").sort((a, b) => a - b);
    const median = known.length ? known[Math.floor(known.length / 2)] : 120;
    const rows = venues
      .filter((u) => typeof u.lat === "number" && typeof u.lng === "number")
      .map((u) => {
        const metres = distance(pos, u);
        const min = walkingMinutes(metres);
        const knownPrice = typeof u.price_half_litre === "number";
        const price = knownPrice ? u.price_half_litre : median * 1.1;
        return { ...u, metres, min, knownPrice, bearing: bearing(pos, u), cost: price + nokPerMin * min };
      })
      .filter((r) => !maxMetres || r.metres <= maxMetres);

    const sorters = {
      cheapest: (a, b) => (b.knownPrice - a.knownPrice) || (a.price_half_litre - b.price_half_litre) || (a.metres - b.metres),
      nearest: (a, b) => a.metres - b.metres,
      value: (a, b) => a.cost - b.cost || a.metres - b.metres,
    };
    return rows.sort(sorters[mode] || sorters.value);
  }

  // Search radius steps in metres. 0 = no limit ("Alle").
  const RADIUS_STEPS = [500, 1000, 2000, 0];
  const DEFAULT_RADIUS = 1000;

  /** Reads a stored radius, falling back to the default for anything that isn't a step. */
  function parseRadius(value) {
    const n = Number(value);
    return value != null && value !== "" && RADIUS_STEPS.includes(n) ? n : DEFAULT_RADIUS;
  }

  /** The next wider step, or null when there is no limit already. */
  function nextRadius(current) {
    const i = RADIUS_STEPS.indexOf(current);
    return i >= 0 && i < RADIUS_STEPS.length - 1 ? RADIUS_STEPS[i + 1] : null;
  }

  function radiusLabel(m) {
    if (!m) return "Alle";
    return m < 1000 ? `${m} m` : `${m / 1000} km`;
  }

  /** Shortest path between two angles, in the range (-180, 180]. */
  function angleDiff(from, to) {
    let d = ((to - from) % 360 + 540) % 360 - 180;
    return d === -180 ? 180 : d;
  }

  /** Low-pass filter for the compass heading that handles the 359° -> 0° wrap. */
  function smooth(previous, next, alpha = 0.2) {
    if (previous == null || Number.isNaN(previous)) return next;
    return (previous + alpha * angleDiff(previous, next) + 360) % 360;
  }

  // Norwegian number format (decimal comma), since the app is for Norwegian users.
  function formatDistance(m) {
    if (m < 1000) return `${Math.round(m / 10) * 10} m`;
    return `${(m / 1000).toFixed(1).replace(".", ",")} km`;
  }

  Object.assign(exports, {
    distance, bearing, walkingMinutes, rank, angleDiff, smooth, formatDistance,
    RADIUS_STEPS, parseRadius, nextRadius, radiusLabel,
  });
})(typeof module !== "undefined" ? module.exports : (window.Ranking = {}));
