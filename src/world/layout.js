/**
 * Island layout (pure data). The 5000 m terrain grid inside a 6220 m sea (CONFIG.world: ~30 km² of water): an 8 km²
 * mainland with a natural coastline (MAINLAND, coastDist), the offshore island NOVEMBER ~410 m off its south coast
 * and the distant island PAPA ~1.2 km off its north coast. Coordinates below are
 * written in the original 1344 m layout frame and spread to the full map at load (MAP_SX / MAP_SZ, shifted
 * by MAP_OZ); entries marked `abs` are already in world metres. Only positions are spread: every
 * site, building, street, road width and base keeps its 1:1 size. Pampalona's base sits on the west coast, Torsa's on the
 * east coast; twelve capturable objectives with distinct roles in between.
 *
 * Balance: the objectives are point-symmetric about the centre in pairs
 * (ALPHA↔ECHO, BRAVO↔GOLF, INDIA↔DELTA, FOXTROT↔HOTEL, CHARLIE↔JULIET), with
 * LIMA in the middle and KILO on the centre line, so neither side starts
 * with the better half. Each base has three gate roads to mirrored targets.
 * The river is the one deliberate asymmetry in terrain: it isolates CHARLIE
 * (bridge + ford), while JULIET's mirror position is a coastal harbour.
 */

/**
 * @typedef {'town-ruined'|'town-intact'|'town-farm'|'village'|'outpost-turrets'|'outpost-river'|'outpost-helipad'
 *   |'outpost-runway'|'depot-large'|'depot-forest'|'harbor'|'harbor-cranes'} SiteKind
 */

/** @type {{name: string, x: number, z: number, kind: SiteKind, radius: number, lift?: number}[]} */
export const FLAGS = [
  { name: 'ALPHA', x: -160, z: 150, kind: 'town-ruined', radius: 95 },
  { name: 'BRAVO', x: -340, z: -170, kind: 'outpost-turrets', radius: 55 },
  { name: 'CHARLIE', x: -330, z: 565, kind: 'outpost-river', radius: 55 },
  { name: 'DELTA', x: 340, z: -300, kind: 'depot-large', radius: 80 },
  { name: 'ECHO', x: 160, z: -150, kind: 'town-intact', radius: 85 },
  { name: 'FOXTROT', x: -130, z: -400, kind: 'outpost-helipad', radius: 55 },
  { name: 'GOLF', x: 340, z: 170, kind: 'outpost-runway', radius: 60 },
  { name: 'HOTEL', x: 130, z: 400, kind: 'town-farm', radius: 60 },
  { name: 'INDIA', x: -340, z: 300, kind: 'depot-forest', radius: 60 },
  { name: 'JULIET', x: 330, z: -565, kind: 'harbor', radius: 60 },
  { name: 'KILO', x: 0, z: 588, kind: 'harbor-cranes', radius: 60 },
  { name: 'LIMA', x: 0, z: 0, kind: 'village', radius: 50, lift: 12 },
  // Centre line, point-symmetric pair around LIMA: the rooftop stronghold town (north) and the ruined outpost (south).
  { name: 'MIKE', x: 0, z: 304, kind: 'town-mike', radius: 90 },
  // Offshore island 350 m south of the mainland: harbour village, docks, forward airstrip. Reached by air only.
  { name: 'NOVEMBER', x: 0, z: 0, kind: 'island-november', radius: 70, abs: true },
  { name: 'OSCAR', x: 0, z: -304, kind: 'outpost-ruined', radius: 70 },
  // Distant island far off the north coast: naval harbour, landing beach, coastal battery. Its holder stages
  // amphibious assaults from it (forward spawn, landing craft) and its battery covers the northern sea lanes.
  { name: 'PAPA', x: 0, z: 0, kind: 'island-papa', radius: 80, abs: true },
];

/**
 * Military bases (uncapturable spawn bases) at the very west / east edges.
 * Local frame: +u points inland (toward the map centre), +v along the coast.
 * The coastline runs at u = COAST; the runway along it, piers out to sea.
 */
export const BASES = [
  { team: 0, x: -570, z: 0, inland: 1 },
  { team: 1, x: 570, z: 0, inland: -1 },
];
/**
 * Base frame (u inland from the base centre, v along the coast). Four connected parts:
 *  PT1 ground forces inland (u 58 → wall), PT2 fixed-wing airfield (+v, seaward), PT3 helicopters and artillery
 *  (middle, seaward), PT4 harbour (−v end, on the coast). A ring road at u = 58 joins them; the runway runs along
 *  the coast through PT3 and PT2. Gates: three in the inland wall, one in each side wall (PT1's flank gates).
 */
export const BASE = {
  coast: -72, wall: 236, halfLength: 360, ring: 58,
  runway: { u: -20, v0: -110, v1: 330, width: 26 },
  /** Gates in base-local coordinates (inland wall, then the two side walls). */
  gateList: [{ u: 236, v: -60 }, { u: 236, v: 40 }, { u: 236, v: 140 }, { u: 150, v: -360 }, { u: 150, v: 360 }],
  /** Harbour slips (PT4): water basins cut in from the sea with a concrete launch ramp at the inland end. */
  slips: [{ v: -342, hw: 11 }, { v: -300, hw: 11 }, { v: -258, hw: 11 }],
  slipInland: -38,
};

/** Roads between objectives (indices into FLAGS); mirrored pairs listed together. */
export const ROADS = [
  [0, 1], [4, 6], // ALPHA–BRAVO / ECHO–GOLF
  [0, 8], [4, 3], // ALPHA–INDIA / ECHO–DELTA
  [0, 11], [4, 11], // ALPHA–LIMA / ECHO–LIMA
  [0, 7], [4, 5], // ALPHA–HOTEL / ECHO–FOXTROT
  [1, 5], [6, 7], // BRAVO–FOXTROT / GOLF–HOTEL
  [1, 11], [6, 11], // BRAVO–LIMA / GOLF–LIMA
  [8, 2], [3, 9], // INDIA–CHARLIE (bridge) / DELTA–JULIET
  [0, 10], [4, 9], // ALPHA–KILO / ECHO–JULIET
  [2, 10], [9, 5], // CHARLIE–KILO (ford) / JULIET–FOXTROT
  [7, 10], // HOTEL–KILO
  [12, 11], [14, 11], // MIKE–LIMA / OSCAR–LIMA
  [12, 0], [14, 4], // MIKE–ALPHA / OSCAR–ECHO
  [12, 7], [14, 5], // MIKE–HOTEL / OSCAR–FOXTROT
  [12, 10], // MIKE–KILO
];
/** Road crossing the river on the bridge (the other crossings are fords). */
export const BRIDGE_ROAD = [8, 2];

/** Roads from a base gate to nearby objectives: [team, flag index]. */
export const BASE_ROADS = [[0, 1], [0, 8], [0, 5], [1, 6], [1, 3], [1, 7]];

/** River separating CHARLIE from the mainland: centreline, half width of the channel and of the banks. */
export const RIVER = {
  points: [[-590, 456], [-560, 452], [-430, 446], [-300, 436], [-200, 450], [-150, 510], [-138, 600], [-132, 720]],
  halfWidth: 15,
  bankWidth: 14,
  depth: -2.6,
};
/** Shallow wading spot for infantry (x along the river where the bed rises). */
export const WADE = [{ x: -470, depth: 0.25 }];

/** Farm fields around HOTEL: centre, half sizes, yaw, crop (3 wheat, 4 green, 5 ploughed — terrain SURF codes). */
export const FIELDS = [
  { x: 230, z: 335, hx: 62, hz: 42, yaw: 0.12, crop: 3 },
  { x: 245, z: 470, hx: 60, hz: 42, yaw: -0.06, crop: 4 },
  { x: 40, z: 320, hx: 48, hz: 36, yaw: 0.3, crop: 5 },
  { x: 170, z: 535, hx: 52, hz: 30, yaw: 0.05, crop: 3 },
  { x: 40, z: 450, hx: 34, hz: 40, yaw: -0.2, crop: 4 },
];

/** Forest zones that raise tree density (heavy forest around INDIA, mirrored woods elsewhere). */
export const FORESTS = [
  { x: -340, z: 300, r: 175, density: 1.0 },
  { x: 340, z: -300, r: 60, density: 0.25 },
  { x: -470, z: 120, r: 95, density: 0.65 },
  { x: 470, z: -120, r: 95, density: 0.65 },
  { x: -60, z: -230, r: 115, density: 0.55 },
  { x: 60, z: 230, r: 100, density: 0.45 },
  { x: -230, z: 560, r: 110, density: 0.6 },
  { x: 230, z: -560, r: 90, density: 0.45 },
  { x: 420, z: 400, r: 110, density: 0.55 },
  { x: -420, z: -400, r: 110, density: 0.55 },
  { x: 160, z: 140, r: 70, density: 0.4 },
  { x: -160, z: -140, r: 70, density: 0.4 },
];

/** Forest trails through INDIA's woods (polylines; trees are kept off them). */
export const TRAILS = [
  [[-340, 300], [-395, 360], [-450, 410]],
  [[-340, 300], [-265, 250], [-200, 238]],
  [[-340, 300], [-410, 230], [-470, 196]],
];

/**
 * Converts base-local (u inland, v along the coast) to world coordinates.
 * Both axes flip with `inland`, so the two bases are point-symmetric.
 */
export function baseToWorld(b, u, v) {
  return { x: b.x + u * b.inland, z: b.z + v * b.inland };
}

// ---------------------------------------------------------------- the 8 km² island

/**
 * Terrain edge (m) and the spread of the original layout (x × 2.8, z × 1.9, shifted north 200 m) over the mainland:
 * an 8 km² island (3.8 × 2.9 km) with a natural coastline — two broad headlands carrying the bases (their coast runs
 * straight along the 720 m base frontage: runway, harbour slips), bays either side of them, a peninsula to the
 * north-east, a lobe to the south-west, capes and coves all round. The offshore island NOVEMBER keeps its shape and
 * its place across the sound from the south coast.
 */
export const MAP_SIZE = 5000;
/** (MAP_OZ: the islands sit 410 m south of the grid's centre, leaving the northern sea for PAPA) */
export const MAP_SX = 2.8, MAP_SZ = 1.9, MAP_OZ = -410;
/** Mainland: centre, superellipse half axes and exponent (shape: coastDist). */
export const MAINLAND = { cx: 0, cz: MAP_OZ, ax: 1890, az: 1370, n: 2.0 };
/** Coastline harmonics (radius factor by angle; even orders keep the big shape point-symmetric) and features. */
const C_AMP = [0.05, 0.04, 0.035, 0.03, 0.018], C_K = [2, 4, 6, 10, 16], C_PH = [0.995, 4.377, 2.573, 4.135, 2.67];
/** Capes (+) and bays (−): [angle (0 east, π/2 north), angular width, radius factor]. */
const C_FEAT = [[0.42, 0.16, -0.17], [-0.42, 0.14, -0.13], [2.72, 0.15, -0.15], [-2.72, 0.17, -0.18], [0.95, 0.13, 0.17],
  [-2.0, 0.16, 0.14], [2.2, 0.1, 0.07], [-1.2, 0.12, -0.1], [1.5, 0.07, -0.06], [-0.85, 0.09, 0.12]];
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function coastRadius(t) {
  let h = 0;
  for (let i = 0; i < C_FEAT.length; i++) { const f = C_FEAT[i], a = Math.atan2(Math.sin(t - f[0]), Math.cos(t - f[0])) / f[1]; h += f[2] * Math.exp(-a * a); }
  for (let i = 0; i < C_AMP.length; i++) h += C_AMP[i] * Math.sin(C_K[i] * t + C_PH[i]);
  h += 0.014 * Math.sin(23 * t + 1.1) + 0.01 * Math.sin(31 * t + 2.9) + 0.007 * Math.sin(43 * t + 0.4);
  // (no wobble where the bases' headlands meet the sea)
  const s = Math.sin(t) / 0.2;
  return 1 + h * (1 - Math.exp(-s * s));
}
/**
 * Metres inland of the mainland's waterline at a world point (negative: out to sea), before the small-scale coast
 * noise the generator adds. Smooth, cheap: the relief, the coast profile, harbours and bases use it.
 */
export function coastDist(x, z) {
  const M = MAINLAND, dx = x - M.cx, dz = z - M.cz, u = dx / M.ax, v = dz / M.az;
  const rho = Math.pow(Math.abs(u) ** M.n + Math.abs(v) ** M.n, 1 / M.n) || 1e-6;
  const org = (coastRadius(Math.atan2(v, u)) - rho) * Math.hypot(dx, dz) / rho;
  // the bases' frontage: a straight coast (x = ±ax) along their 720 m, easing into the organic coast as a broad cape
  const wb = sstep(1050, 430, Math.abs(dz)) * sstep(1150, 1600, Math.abs(dx));
  return org + (M.ax - Math.abs(dx) - org) * wb;
}
/** Offshore island NOVEMBER: ellipse centre and semi-axes, plateau height (centre placed below, off the south coast). */
export const ISLAND = { x: 0, z: 0, ax: 330, az: 96, h: 4.5 };
/** The distant island PAPA: ellipse centre and semi-axes, plateau height (centre placed below, far off the north coast). */
export const PAPA = { x: 0, z: 0, ax: 430, az: 190, h: 6 };
/** Layout frame (original 1344 m coordinates) of a world point: harbour orientation, coast tests. */
export function toLayout(x, z) { return { x: x / MAP_SX, z: (z - MAP_OZ) / MAP_SZ }; }
const SPREAD = (p) => { p.x *= MAP_SX; p.z = p.z * MAP_SZ + MAP_OZ; };
for (const f of FLAGS) if (!f.abs) SPREAD(f);
// the bases: their coast (base frame u = BASE.coast, ~8 m of beach seaward of it) on the headlands' straight shore
for (const b of BASES) { b.x = Math.sign(b.x) * (MAINLAND.ax - 80); b.z = MAP_OZ; }
// NOVEMBER: 414 m off the south coast on the centre line (its old place across the sound)
{
  let z = MAP_OZ;
  while (coastDist(0, z - 5) > 0) z -= 5;
  ISLAND.z = z - 414;
  const nv = FLAGS.find((f) => f.kind === 'island-november'); nv.z = ISLAND.z - 3;
}
// PAPA: on the centre line, its south shore ~1 km off the mainland's north coast, 310 m inside the grid's edge
{
  PAPA.z = MAP_SIZE / 2 - 310 - PAPA.az;
  const pf = FLAGS.find((f) => f.kind === 'island-papa'); pf.z = PAPA.z + 20;
}
for (const p of RIVER.points) { p[0] *= MAP_SX; p[1] = p[1] * MAP_SZ + MAP_OZ; }
for (const w of WADE) w.x *= MAP_SX;
for (const f of FIELDS) SPREAD(f);
for (const f of FORESTS) { SPREAD(f); f.r *= 2.2; }
for (const t of TRAILS) for (const p of t) { p[0] *= MAP_SX; p[1] = p[1] * MAP_SZ + MAP_OZ; }
