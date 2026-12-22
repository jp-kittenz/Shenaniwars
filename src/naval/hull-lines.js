/**
 * Hull forms drawn from tables: each class has stations along its length with its own waterline, deck edge, section
 * and keel, in place of the one parametric hull of hullShape (ship-model.js).
 */

/**
 * Hull lines by class: fraction of the length from the stern, half breadth at the waterline and at the deck, fullness
 * of the section, keel rise.
 */
const HULL_LINES = { amphib: [[0, 0.91, 1, 0.35, 0], [0.1, 0.96, 1, 0.7, 0], [0.21, 1, 1, 1, 0], [0.74, 1, 1, 1, 0], [0.867, 0.88, 1, 1, 0],
    [0.945, 0.54, 0.98, 1, 0], [1, 0, 0.36, 0.78, 0]],
  rhib: [[0, 0.78, 0.84, 0.7, 0], [0.32, 0.84, 0.85, 1, 0], [0.52, 0.8, 0.85, 0.96, 0.04], [0.74, 0.65, 0.78, 0.82, 0.45], [0.9, 0.39, 0.55, 0.49, 0.93],
    [0.985, 0.07, 0.24, 0.22, 1], [1, 0, 0, 0.18, 1]],
  lcraft: [[0, 0.96, 1, 0.82, 0], [0.14, 1, 1, 1, 0], [0.71, 1, 1, 1, 0], [0.86, 0.93, 0.97, 1, 0], [0.96, 0.74, 0.83, 0.83, 0], [1, 0.65, 0.76, 0.55, 0]],
  missileboat: [[0, 0.74, 0.84, 0.43, 0], [0.12, 0.9, 0.91, 0.82, 0], [0.34, 0.99, 1.09, 1, 0], [0.54, 1, 1.09, 1, 0], [0.62, 0.94, 0.96, 1, 0.02],
    [0.79, 0.7, 0.83, 1, 0.27], [0.92, 0.33, 0.49, 0.93, 0.68], [0.988, 0.062, 0.14, 0.48, 0.96], [1, 0, 0, 0.38, 1]],
  patrolboat: [[0, 0.96, 0.97, 0.61, 0], [0.1, 1, 1, 0.97, 0], [0.47, 1, 1, 1, 0], [0.63, 0.92, 0.97, 1, 0.05], [0.76, 0.77, 0.83, 1, 0.28],
    [0.9, 0.4, 0.54, 0.99, 0.61], [0.98, 0.09, 0.2, 0.79, 0.92], [1, 0, 0, 0.64, 1]],
  carrier: [[0, 0.72, 0.87, 0.38, 0], [0.045, 0.82, 0.94, 0.61, 0], [0.16, 0.97, 1, 1, 0], [0.32, 1, 1.04, 1, 0], [0.64, 1, 1.04, 1, 0], [0.77, 0.89, 1, 1, 0],
    [0.87, 0.61, 0.83, 0.96, 0], [0.95, 0.28, 0.55, 0.81, 0], [1, 0, 0, 0.34, 0]],
  frigate: [[0, 0.79, 0.94, 0.29, 0], [0.06, 0.88, 0.96, 0.6, 0], [0.19, 0.98, 1, 1, 0], [0.49, 1, 1.025, 1, 0], [0.65, 0.97, 1, 1, 0.02],
    [0.75, 0.84, 0.94, 1, 0.29], [0.84, 0.63, 0.78, 1, 0.58], [0.94, 0.26, 0.39, 0.98, 0.84], [1, 0, 0, 0.74, 1]],
  cruiser: [[0, 0.69, 0.79, 0.31, 0], [0.025, 0.81, 0.92, 0.47, 0], [0.12, 0.96, 1, 0.91, 0], [0.21, 1, 1.02, 1, 0], [0.58, 1, 1.02, 1, 0],
    [0.71, 0.91, 0.98, 1, 0.04], [0.79, 0.77, 0.9, 1, 0.18], [0.82, 0.7, 0.847, 1, 0.68], [0.925, 0.33, 0.48, 1, 0.89], [1, 0, 0, 0.68, 1]],
  destroyer: [[0, 0.74, 0.86, 0.26, 0], [0.028, 0.85, 0.96, 0.4, 0], [0.15, 0.982, 1, 1, 0], [0.47, 1, 1.04, 1, 0], [0.63, 0.98, 1.02, 1, 0.02],
    [0.77, 0.86, 0.98, 1, 0.18], [0.85, 0.66, 0.824, 1, 0.46], [0.94, 0.29, 0.41, 0.99, 0.81], [1, 0, 0, 0.63, 1]],
  corvette: [[0, 0.85, 0.964, 0.45, 0], [0.13, 0.96, 1, 0.95, 0], [0.33, 1, 1.024, 1, 0], [0.57, 1, 1.04, 1, 0], [0.69, 0.95, 1.01, 1, 0.03],
    [0.75, 0.86, 0.95, 0.99, 0.53], [0.865, 0.56, 0.72, 0.97, 0.81], [0.96, 0.16, 0.28, 0.76, 0.96], [1, 0, 0, 0.42, 1]] };

/** Column `k` of a table at `x` (first column), eased between rows. */
export function curveAt(rows, x, k, smooth = true) {
  if (x <= rows[0][0]) return rows[0][k];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if (x > b[0]) continue;
    const span = b[0] - a[0], u = (x - a[0]) / span, rise = b[k] - a[k];
    if (!smooth || !rise) return a[k] + rise * u;
    const slopeOf = (p, q) => (q[k] - p[k]) / (q[0] - p[0]);
    const limited = (slope) => slope * rise > 0 ? 2 * slope * rise / (slope + rise / span) : 0;
    const m0 = i === 1 ? rise : limited(slopeOf(rows[i - 2], a)), m1 = i === rows.length - 1 ? rise : limited(slopeOf(b, rows[i + 1]));
    return a[k] + rise * u * u * (3 - 2 * u) + u * (1 - u) * ((1 - u) * m0 - u * m1);
  }
  return rows.at(-1)[k];
}

export const skiZ = (t) => 21 - 9 * t;

/** Height of the ski-jump above the deck, `t` 0 at its foot .. 1 at the lip. */
export const skiY = (ski, t) => ski.h * Math.max(0, t) ** 1.7;

/** The hull form of a ship drawn from its table: the same functions hullShape gives for the generic hull. */
export function hullLines(def) {
  const { L, T, rake, profile, flightDeck } = def, B = def.B / 2, rows = def.stations ?? HULL_LINES[profile || def.lines];
  const wl = (x) => B * curveAt(rows, x, 1);
  const ski = flightDeck?.ski;
  const along = (t) => (L * (t - 0.5) - ski.z0) / (ski.z1 - ski.z0);
  const deckW = (x) => {
    if (!ski || along(x) <= -0.54) return B * curveAt(rows, x, 2);
    const u = along(x), w = Math.min(1, 1 + u / 0.54);
    return B * curveAt(rows, x, 2) * (1 - w * w * (3 - 2 * w)) + skiZ(u) * w * w * (3 - 2 * w);
  };
  const keel = (x) => -T * curveAt(rows, x, 3);
  const deckY = (x) => flightDeck && !flightDeck.aftOnly ? flightDeck.y - 0.6 + (ski ? skiY(ski, along(x)) : 0) : def.D + def.bowRise * curveAt(rows, x, 4);
  const zAt = (t, y) => {
    const stem = Math.max(0, (t - 0.74) / 0.26) ** 2, counter = (def.wellDeck || def.fit ? 0 : 1) * Math.max(0, 1 - t / 0.105) ** 2,
      up = Math.max(0, Math.min(1, y / deckY(t)));
    return L * (t - 0.5) - rake * stem * (1 - up) + counter * (1 - up) * T * 0.67;
  };
  const knuckle = profile === 'corvette' ? 0.64 : profile === 'carrier' ? 0.32 : 0.48;
  function width(t, y) {
    const half = wl(t);
    if (y >= 0) {
      const up = Math.min(1, y / deckY(t));
      return ski && t > 0.74
        ? half + (deckW(t) - half) * up ** 1.58
        : half + (deckW(t) - half) * (up < knuckle ? 0.18 * up / knuckle : 0.18 + 0.82 * (up - knuckle) / (1 - knuckle));
    }
    const depth = Math.min(1, y / keel(t));
    if (profile === 'rib') return half * (1 - 0.96 * depth);
    if (profile === 'lighter') return half * (1 - 0.14 * depth ** 3);
    const flat = (profile === 'carrier' ? 0.66 : 0.43) * Math.min(1, t * 8, (1 - t) * 5);
    return half * (flat + (1 - flat) * Math.sqrt(1 - depth ** 3));
  }
  return { B, T, L, wl, deckW, keel, deckY, zAt, fd: flightDeck, width, stations: rows.map((row) => row[0]) };
}

/** The Torsa carrier's flight deck: z, half width to port, to starboard. */
const CARRIER_DECK = [[-152, 20, 20], [-146, 21, 30], [-126, 32, 33], [-116, 34, 33], [-109, 34, 32], [-101, 35, 34], [-43, 35, 34], [-17, 34, 34], [8, 39, 34],
  [40, 40, 34], [48, 40, 33], [55, 21, 32], [72, 21, 31], [82, 21, 32], [100, 21, 32], [104, 21, 21]];

export const carrierDeckHalf = (z, port) => curveAt(CARRIER_DECK, z, port ? 1 : 2, false);
