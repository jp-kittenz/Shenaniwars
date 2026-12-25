import { makeRng } from '../core/math.js';

/**
 * Procedural enterable buildings.
 *
 * A building is described in its own frame (x across its width, z across its
 * depth, y up from the ground floor) as a list of boxes ("parts"). Exterior
 * walls are cut around doors and windows on every storey, upper floors are
 * slabs with a stairwell hole, stairs are ramps that alternate sides so they
 * never stack, flat roofs are walkable (stairs continue up through a hatch),
 * and interiors are furnished per building type. Three predefined damage
 * states (intact, damaged, ruined) are derived deterministically from the
 * intact part list, so destruction is a cheap state swap rather than a
 * structural simulation.
 *
 * The same part list feeds rendering (chunk batches; furniture and small
 * trim only at high detail), physics colliders, walkable surfaces (soldiers
 * climb stairs and stand on floors and roofs), wall push-out for infantry and
 * navigation stamping.
 */

/** Part kinds. */
export const K = { WALL: 0, FLOOR: 1, ROOF: 2, RAMP: 3, FURN: 4, TRIM: 5, RUBBLE: 6, PILLAR: 7, GLASS: 8, LAMP: 9 };
/** Light-fixture colour (LAMP parts glow: drawn emissive). */
export const LAMP_C = 0xfff1d8;
/** Kinds soldiers can stand on. */
export const WALKABLE = new Set([K.FLOOR, K.ROOF, K.RAMP, K.RUBBLE]);
/** Kinds that get physics colliders. */
export const SOLID = new Set([K.WALL, K.FLOOR, K.ROOF, K.RAMP, K.RUBBLE, K.PILLAR]);

/**
 * @typedef {Object} Part
 * @property {number} x @property {number} y @property {number} z  centre (building frame)
 * @property {number} hx @property {number} hy @property {number} hz  half extents
 * @property {number} c   colour (hex)
 * @property {number} k   kind (K.*)
 * @property {number} lod 0 = high detail only (interior / trim), 1 = shell (all LODs)
 * @property {number} [rx] rotation about the local X axis (ramps, pitched roofs)
 * @property {number} [rz] rotation about the local Z axis (pitched roofs)
 * @property {boolean} [ground] ground-floor wall (navigation stamping)
 * @property {number} [g]  glass pane group (side * 4 + storey)
 */

/**
 * @typedef {Object} Opening
 * @property {number} side 0 +z (front), 1 -z, 2 +x, 3 -x
 * @property {number} u    centre along the wall (metres from its middle)
 * @property {number} w @property {number} y0 @property {number} y1 relative to the storey
 * @property {number} floor storey index
 * @property {'door'|'window'} kind
 */

/**
 * @typedef {Object} Building
 * @property {number} id @property {string} type
 * @property {number} x @property {number} y @property {number} z @property {number} rot
 * @property {number} w @property {number} d @property {number} floors @property {number} fh
 * @property {{wall: number, trim: number, roof: number, floor: number}} pal
 * @property {string} interior @property {'flat'|'gable'|'open'} roof
 * @property {Opening[]} openings
 * @property {number} state 0 intact, 1 damaged, 2 ruined
 * @property {number} hp @property {number} maxHp
 * @property {string} name   type, or the structure name (pier, tunnel, bridge)
 * @property {boolean} deck  structure carries a terrain deck (vehicles drive on it)
 * @property {number} glassBroken  bit mask of broken window panes (side * 4 + storey)
 * @property {number} [hqIndex]
 * @property {number} team  owning base (-1 none)
 * @property {boolean} hq   base headquarters (endgame objective)
 * @property {boolean} invulnerable
 * @property {number} seed
 * @property {(Part[]|null)[]} cache  parts per state
 * @property {any[]} colliders  physics handles (filled by the structure system)
 * @property {number[]} glass   glass prop ids
 */

const T = 0.25; // wall thickness
/** Open-plan building types (no interior partition wall). */
const NO_PARTITION = ['warehouse', 'hangar', 'vhangar', 'barn', 'garage', 'shed', 'bays'];
const GLASS = 0x7fa6b8;

/** Palettes by style. */
export const PALETTES = {
  plaster: [{ wall: 0xc9b99a, trim: 0x8b7d66, roof: 0x8a4b3a, floor: 0x7a6650 }, { wall: 0xb8b2a2, trim: 0x726d62, roof: 0x5d5a55, floor: 0x6b5a48 },
    { wall: 0xd2c4a2, trim: 0x9a8a6c, roof: 0x7b3f33, floor: 0x80694f }, { wall: 0xa9a49a, trim: 0x6a665f, roof: 0x4f4c48, floor: 0x655544 }],
  brick: [{ wall: 0x9b5a43, trim: 0x6e4232, roof: 0x4a4644, floor: 0x6b5644 }, { wall: 0x8a5745, trim: 0x5f3d30, roof: 0x3f3d3b, floor: 0x5f4d3e }],
  wood: [{ wall: 0x8a6440, trim: 0x5a4028, roof: 0x5e3a2a, floor: 0x6e5236 }, { wall: 0x9b3b2e, trim: 0xe0d6c4, roof: 0x4b4744, floor: 0x6e5236 }],
  concrete: [{ wall: 0x9a978f, trim: 0x6c6a65, roof: 0x5f5d59, floor: 0x77746e }],
  pampalona: [{ wall: 0xc2b08a, trim: 0x8c7a58, roof: 0x9a8a68, floor: 0x7d6e55 }],
  torsa: [{ wall: 0x6d7a5a, trim: 0x47513a, roof: 0x55604a, floor: 0x5d5f55 }],
  metal: [{ wall: 0x7d8288, trim: 0x55595e, roof: 0x6a6f74, floor: 0x5d6064 }],
};

/** Type presets: size ranges, storeys, storey height, roof, interior, door width. */
const PRESETS = {
  house: { w: [7, 10], d: [7, 9], floors: [1, 2], fh: 3, roof: 'gable', interior: 'house', door: 1.2, style: 'plaster' },
  farmhouse: { w: [8, 11], d: [8, 10], floors: [2, 2], fh: 3, roof: 'gable', interior: 'house', door: 1.2, style: 'wood' },
  apartment: { w: [12, 16], d: [9, 11], floors: [3, 3], fh: 3, roof: 'flat', interior: 'apartment', door: 1.4, style: 'plaster' },
  shop: { w: [8, 11], d: [8, 10], floors: [1, 2], fh: 3.2, roof: 'flat', interior: 'shop', door: 1.6, style: 'brick' },
  townhall: { w: [18, 18], d: [14, 14], floors: [2, 2], fh: 3.6, roof: 'flat', interior: 'office', door: 2.4, style: 'brick' },
  office: { w: [10, 12], d: [8, 9], floors: [1, 2], fh: 3.2, roof: 'flat', interior: 'office', door: 1.4, style: 'concrete' },
  warehouse: { w: [20, 28], d: [14, 18], floors: [1, 1], fh: 7, roof: 'flat', interior: 'warehouse', door: 5, style: 'metal' },
  barn: { w: [12, 14], d: [15, 18], floors: [1, 1], fh: 6, roof: 'gable', interior: 'barn', door: 4.5, style: 'wood' },
  garage: { w: [12, 14], d: [10, 11], floors: [1, 1], fh: 4.6, roof: 'flat', interior: 'garage', door: 6, style: 'concrete' },
  hangar: { w: [30, 34], d: [26, 30], floors: [1, 1], fh: 10, roof: 'flat', interior: 'hangar', door: 22, style: 'metal' },
  vhangar: { w: [26, 30], d: [13, 14], floors: [1, 1], fh: 6.5, roof: 'flat', interior: 'vhangar', door: 22, style: 'metal' },
  barracks: { w: [22, 26], d: [10, 11], floors: [2, 2], fh: 3.2, roof: 'flat', interior: 'barracks', door: 1.6, style: 'concrete' },
  hq: { w: [16, 18], d: [13, 14], floors: [2, 2], fh: 3.6, roof: 'flat', interior: 'hq', door: 2.2, style: 'concrete' },
  control: { w: [7, 7], d: [7, 7], floors: [3, 3], fh: 3.4, roof: 'flat', interior: 'office', door: 1.4, style: 'concrete' },
  shed: { w: [4, 5.5], d: [4, 5], floors: [1, 1], fh: 2.8, roof: 'flat', interior: 'shed', door: 1.2, style: 'wood' },
  tower: { w: [4, 4], d: [4, 4], floors: [1, 1], fh: 6.5, roof: 'open', interior: 'tower', door: 1.2, style: 'wood' },
  // Drive-in multi-bay vehicle garage (o.bays bays across its width, open roller doors on the front).
  bays: { w: [24, 24], d: [15, 15], floors: [1, 1], fh: 6, roof: 'flat', interior: 'bays', door: 6, style: 'concrete' },
};

const HP = { house: 900, farmhouse: 1000, apartment: 1800, shop: 1000, townhall: 2400, office: 1200, warehouse: 2000, barn: 900,
  garage: 1200, hangar: 3500, vhangar: 2400, barracks: 2400, hq: 4500, control: 1500, shed: 400, tower: 500, bays: 2600 };

let nextId = 0;
export function resetBuildingIds() { nextId = 0; }

/**
 * Creates a building of `type` at (x, y, z) facing `rot` (front = local +z).
 * @param {string} type @param {number} x @param {number} y @param {number} z @param {number} rot
 * @param {() => number} rng
 * @param {Partial<Building> & {style?: string, palIndex?: number, doors?: {side: number, u?: number, w?: number}[]}} [o]
 * @returns {Building}
 */
export function createBuilding(type, x, y, z, rot, rng, o = {}) {
  if (type === 'custom' || type === 'bridge') {
    // Hand-built structures (bridge, piers, tunnel): explicit part lists per state.
    const hp = o.hp ?? 99999;
    return /** @type {Building} */ ({
      id: nextId++, type, name: o.name || type, x, y, z, rot, w: o.w, d: o.d, floors: 1, fh: 3, pal: PALETTES.concrete[0],
      interior: 'none', roof: 'flat', openings: [], state: 0, hp, maxHp: hp, team: -1, hq: false, invulnerable: !!o.invulnerable,
      deck: !!o.deck, seed: Math.floor(rng() * 1e9), cache: [o.parts, o.damaged || o.parts, o.ruined || o.parts], colliders: [], glass: [], glassBroken: 0,
    });
  }
  const p = PRESETS[type];
  const r = (a) => a[0] + (a[1] - a[0]) * rng();
  const w = o.w ?? Math.round(r(p.w) * 2) / 2, d = o.d ?? Math.round(r(p.d) * 2) / 2;
  const floors = o.floors ?? Math.round(r(p.floors));
  const pals = PALETTES[o.style || p.style];
  const pal = pals[(o.palIndex ?? Math.floor(rng() * pals.length)) % pals.length];
  const b = /** @type {Building} */ ({
    id: nextId++, type, name: type, x, y, z, rot, w, d, floors, fh: o.fh ?? p.fh, pal, deck: false, glassBroken: 0,
    interior: p.interior, roof: o.roof || p.roof, openings: [],
    state: o.state ?? 0, hp: HP[type], maxHp: HP[type], team: o.team ?? -1, hq: !!o.hq, invulnerable: !!o.invulnerable, military: !!o.military, drive: type === 'bays' || !!o.drive,
    seed: Math.floor(rng() * 1e9), cache: [null, null, null], colliders: [], glass: [],
  });
  if (b.state === 1) b.hp = b.maxHp * 0.55;
  if (b.state === 2) b.hp = 0;
  // Drive-in garage: one tall roller door per bay across the front, a pedestrian door at the back.
  if (type === 'bays') {
    const n = b.bays = o.bays || 3, bw = w / n;
    o = { ...o, doors: [...Array.from({ length: n }, (_, i) => ({ side: 0, u: -w / 2 + bw * (i + 0.5), w: bw - 1.1 })), { side: 1, u: -w / 2 + bw * 0.5, w: 1.2 }] };
  }
  // Doors: front by default (wide doors for hangars / garages / barns), plus a back door on larger buildings.
  const doors = o.doors || [{ side: 0, u: 0 }];
  for (const dr of doors) {
    const wide = (dr.w ?? p.door) > 4;
    b.openings.push({ side: dr.side, u: dr.u ?? 0, w: dr.w ?? p.door, y0: 0, y1: Math.min(b.fh - 0.4, wide ? b.fh - 0.8 : 2.2), floor: 0, kind: 'door' });
  }
  if (!o.doors && w * d > 90 && p.door < 4) b.openings.push({ side: 1, u: (rng() - 0.5) * (w * 0.4), w: p.door, y0: 0, y1: 2.2, floor: 0, kind: 'door' });
  // Windows every ~3.2 m on every side and storey (shops: big display windows on the ground floor).
  if (type !== 'hangar' && type !== 'vhangar' && type !== 'tower') {
    for (let side = 0; side < 4; side++) {
      const L = side < 2 ? w : d;
      const n = Math.floor((L - 1.6) / 3.2);
      for (let f = 0; f < b.floors; f++) {
        for (let i = 0; i < n; i++) {
          // (a small shop front: its two windows move out to clear the door between them)
          const pair = type === 'shop' && !f && !side && n === 2 && !o.doors;
          const u = pair ? (i ? 1 : -1) * (L / 4 + 0.32) : -L / 2 + 0.8 + 3.2 * (i + 0.5) + (L - 1.6 - n * 3.2) / 2;
          if (b.openings.some((op) => op.side === side && op.floor === f && Math.abs(op.u - u) < op.w / 2 + 0.9)) continue;
          const big = type === 'shop' && f === 0 && side === 0;
          const high = type === 'warehouse' || type === 'barn' || type === 'bays';
          const ww = big ? (pair ? Math.min(2.4, L / 2 - 1.75) : 2.4) : high ? 1.6 : 1.2;
          const y0 = big ? 0.45 : high ? b.fh - 2 : 0.95;
          const y1 = big ? 2.5 : high ? b.fh - 0.9 : Math.min(b.fh - 0.5, 2.3);
          b.openings.push({ side, u, w: ww, y0, y1, floor: f, kind: 'window' });
        }
      }
    }
  }
  return b;
}

/** Parts of a building in a damage state (cached). */
export function buildingParts(b, state = b.state) {
  if (!b.cache[state]) b.cache[state] = state === 0 ? intactParts(b) : damagedParts(b, state, buildingParts(b, 0));
  return /** @type {Part[]} */ (b.cache[state]);
}

const box = (P, x, y, z, hx, hy, hz, c, k, lod = 1, extra = null) => {
  const p = { x, y, z, hx, hy, hz, c, k, lod };
  if (extra) Object.assign(p, extra);
  P.push(p);
  return p;
};

/** Stairwell strip for storey f → f+1 (alternating sides so ramps never stack). */
function stairwell(b, f) {
  const run = Math.min(b.d - 2 * T - 1.6, b.fh * 1.75);
  const left = f % 2 === 0;
  const x0 = left ? -b.w / 2 + T : b.w / 2 - T - 1.3, x1 = x0 + 1.3;
  const z0 = -b.d / 2 + T + 0.6, z1 = z0 + run;
  return { x0, x1, z0, z1, run, up: left ? 1 : -1 };
}

function intactParts(b) {
  /** @type {Part[]} */
  const P = [];
  const { w, d, fh, floors, pal } = b;
  const rng = makeRng(b.seed);
  if (b.roof === 'open') return towerParts(b, P);
  const H = floors * fh;
  // Exterior walls with openings.
  for (let side = 0; side < 4; side++) {
    const L = side < 2 ? w : d - 2 * T;
    for (let f = 0; f < floors; f++) {
      const base = f * fh, top = base + fh;
      const ops = b.openings.filter((op) => op.side === side && op.floor === f).sort((a, c) => a.u - c.u);
      let cur = -L / 2;
      const seg = (u0, u1, y0, y1) => {
        if (u1 - u0 < 0.05 || y1 - y0 < 0.05) return;
        const u = (u0 + u1) / 2, hu = (u1 - u0) / 2, y = (y0 + y1) / 2, hy = (y1 - y0) / 2;
        const ground = f === 0 && y0 < 1.5;
        if (side === 0) box(P, u, y, d / 2 - T / 2, hu, hy, T / 2, pal.wall, K.WALL, 1, { ground });
        else if (side === 1) box(P, u, y, -d / 2 + T / 2, hu, hy, T / 2, pal.wall, K.WALL, 1, { ground });
        else if (side === 2) box(P, w / 2 - T / 2, y, u, T / 2, hy, hu, pal.wall, K.WALL, 1, { ground });
        else box(P, -w / 2 + T / 2, y, u, T / 2, hy, hu, pal.wall, K.WALL, 1, { ground });
      };
      for (const op of ops) {
        const a = Math.max(-L / 2, op.u - op.w / 2), e = Math.min(L / 2, op.u + op.w / 2);
        seg(cur, a, base, top);
        seg(a, e, base, base + op.y0);
        seg(a, e, base + op.y1, top);
        cur = e;
      }
      seg(cur, L / 2, base, top);
    }
  }
  // Floors: ground slab, upper slabs with the stairwell hole of the flight arriving from below.
  // Drive-in garages have no slab (vehicles roll straight in on the concrete apron) and a closed roof.
  if (b.type === 'bays') {
    box(P, 0, fh - 0.1, 0, w / 2, 0.12, d / 2, pal.roof, K.ROOF, 1);
    for (let i = 1; i < b.bays; i++) box(P, -w / 2 + (w / b.bays) * i, fh / 2, -0.3, 0.15, fh / 2, d / 2 - T - 0.3, pal.wall, K.WALL, 1, { ground: true });
  } else if (!b.drive) box(P, 0, 0.06, 0, w / 2 - T, 0.06, d / 2 - T, pal.floor, K.FLOOR, 0);
  const levels = b.type === 'bays' ? 0 : b.roof === 'flat' ? floors : floors - 1;
  for (let f = 0; f < levels; f++) {
    const s = stairwell(b, f), y = (f + 1) * fh;
    const roof = f === floors - 1;
    const kind = roof ? K.ROOF : K.FLOOR, col = roof ? pal.roof : pal.floor;
    // Slab around the hole (x0..x1 × z0..z1).
    const ix0 = -w / 2 + T, ix1 = w / 2 - T, iz0 = -d / 2 + T, iz1 = d / 2 - T;
    const rect = (x0, x1, z0, z1) => { if (x1 - x0 > 0.05 && z1 - z0 > 0.05) box(P, (x0 + x1) / 2, y - 0.1, (z0 + z1) / 2, (x1 - x0) / 2, 0.11, (z1 - z0) / 2, col, kind, 1); };
    rect(ix0, s.x0, iz0, iz1);
    rect(s.x1, ix1, iz0, iz1);
    rect(s.x0, s.x1, iz0, s.z0);
    rect(s.x0, s.x1, s.z1, iz1);
    // Ramp (stairs) from storey f to f+1 inside the stairwell.
    const len = Math.hypot(s.run, fh), ang = Math.atan2(fh, s.run);
    box(P, (s.x0 + s.x1) / 2, f * fh + fh / 2, (s.z0 + s.z1) / 2, 0.62, 0.08, len / 2, pal.trim, K.RAMP, 1, { rx: -ang });
    if (roof) {
      // Parapet and a hatch rim; the roof is a fighting position.
      box(P, 0, H + 0.45, d / 2 - 0.1, w / 2, 0.45, 0.1, pal.wall, K.WALL, 1);
      box(P, 0, H + 0.45, -d / 2 + 0.1, w / 2, 0.45, 0.1, pal.wall, K.WALL, 1);
      box(P, w / 2 - 0.1, H + 0.45, 0, 0.1, 0.45, d / 2 - 0.2, pal.wall, K.WALL, 1);
      box(P, -w / 2 + 0.1, H + 0.45, 0, 0.1, 0.45, d / 2 - 0.2, pal.wall, K.WALL, 1);
    }
  }
  if (b.roof === 'gable') {
    // Pitched roof (not walkable): two tilted slabs plus gable ends.
    const rise = Math.min(3, w * 0.32), half = w / 2 + 0.4, len = Math.hypot(half, rise), ang = Math.atan2(rise, half);
    box(P, -half / 2, H + rise / 2, 0, len / 2, 0.09, d / 2 + 0.4, pal.roof, K.TRIM, 1, { rz: ang });
    box(P, half / 2, H + rise / 2, 0, len / 2, 0.09, d / 2 + 0.4, pal.roof, K.TRIM, 1, { rz: -ang });
    box(P, 0, H + 0.1, 0, w / 2 - T, 0.1, d / 2 - T, pal.floor, K.ROOF, 0);
    for (const s of [1, -1]) box(P, 0, H + rise / 2, s * (d / 2 - T / 2), half, rise / 2, T / 2, pal.wall, K.TRIM, 1, { gable: true });
  }
  // Interior partition with a doorway on each storey of larger buildings.
  if (w * d > 70 && !NO_PARTITION.includes(b.type)) {
    for (let f = 0; f < floors; f++) {
      const y = f * fh + fh / 2, zc = d * 0.12;
      const gap = 1.1, x0 = -w / 2 + T + 1.6, xg = x0 + 2.2;
      box(P, (x0 + xg - gap) / 2 - 0.25, y, zc, (xg - gap - x0) / 2, fh / 2, 0.06, pal.trim, K.WALL, 0);
      box(P, (xg + w / 2 - T) / 2, y, zc, (w / 2 - T - xg) / 2, fh / 2, 0.06, pal.trim, K.WALL, 0);
    }
  }
  partFittings(b, P, rng);
  partFacade(b, P, rng);
  return P;
}

function towerParts(b, P) {
  const h = b.fh, c = b.pal.trim, s = 1.7;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(P, sx * s, h / 2, sz * s, 0.12, h / 2, 0.12, c, K.PILLAR, 1);
  box(P, 0, h, 0, 2.1, 0.12, 2.1, b.pal.floor, K.FLOOR, 1);
  // Railings; the back one has a gap where the ladder arrives.
  for (const [x, z, hx, hz] of [[0, 2.05, 2.1, 0.05], [-0.85, -2.05, 1.25, 0.05], [1.85, -2.05, 0.25, 0.05], [2.05, 0, 0.05, 2.1], [-2.05, 0, 0.05, 2.1]]) {
    box(P, x, h + 0.55, z, hx, 0.5, hz, b.pal.wall, K.WALL, 1);
  }
  box(P, 0, h + 2.4, 0, 2.3, 0.08, 2.3, b.pal.roof, K.TRIM, 1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(P, sx * 1.95, h + 1.5, sz * 1.95, 0.06, 0.9, 0.06, c, K.TRIM, 0);
  // Diagonal braces on the four sides in two bays, and the platform's side rails.
  const slope = Math.atan2(h / 2, 2 * s), brace = Math.hypot(s, h / 4);
  for (const e of [-1, 1]) {
    for (const bay of [0, 1]) {
      const y = h * (0.25 + 0.5 * bay), a = bay ? slope : -slope;
      box(P, e * s, y, 0, 0.063, 0.069, brace, c, K.TRIM, 0, { rx: a });
      box(P, 0, y, e * s, brace, 0.069, 0.063, c, K.TRIM, 0, { rz: a });
    }
    box(P, e * 2.05, h + 1.08, 0, 0.08, 0.043, 2.1, c, K.TRIM, 0);
  }
  // Ladder ramp up the back.
  const len = Math.hypot(h, 3.2), ang = Math.atan2(h, 3.2);
  box(P, 0.9, h / 2, -3.6, 0.45, 0.06, len / 2, c, K.RAMP, 1, { rx: -ang });
  return P;
}

/** Military building types with detailed, lit interiors (furnishMil). */
const MIL = new Set(['bays', 'hangar', 'hq', 'barracks', 'control', 'office', 'warehouse', 'vhangar']);

/**
 * Detailed, deterministic interiors for base buildings, with light fixtures (LAMP parts, recorded in b.lamps for
 * the light system) and spawn points (b.spawns, barracks). Furniture keeps clear of the stairwells, the partition
 * and every doorway; vehicle bays and hangar floors stay clear for the vehicles and aircraft.
 */
function furnishMil(b, P) {
  const { w, d, fh, floors, type } = b;
  const lamps = b.lamps = [], spawns = b.spawns = [];
  const METAL = 0x5a5f63, STEEL = 0x8a9095, DARKM = 0x2c3034, WOOD = 0x6b4e33, OLIVE = 0x55603a, RED = 0x9a2a22, YEL = 0xc9a23a;
  const SCREEN = 0x6fc4ff, GREEN = 0x59d98a;
  const F = (x, y, z, hx, hy, hz, c, k = K.FURN) => box(P, x, y, z, hx, hy, hz, c, k, 0);
  const lamp = (x, y, z, hx, hz) => { box(P, x, y, z, hx, 0.04, hz, LAMP_C, K.LAMP, 0); box(P, x, y + 0.06, z, hx + 0.05, 0.03, hz + 0.05, 0x3a3d40, K.TRIM, 0); lamps.push([x, y - 0.4, z]); };
  const screen = (x, y, z, hx, hy, hz, c = SCREEN) => box(P, x, y, z, hx, hy, hz, c, K.LAMP, 0);
  const partitioned = w * d > 70 && !NO_PARTITION.includes(type);
  const zc = d * 0.12;
  /** Footprint (local x0..x1, z0..z1) on storey f is free of stairs, partition and doorways. */
  const free = (f, x0, x1, z0, z1) => {
    if (x0 < -w / 2 + T + 0.05 || x1 > w / 2 - T - 0.05 || z0 < -d / 2 + T + 0.05 || z1 > d / 2 - T - 0.05) return false;
    const levels = b.roof === 'flat' ? floors : floors - 1;
    for (const g of [f, f - 1]) {
      if (g < 0 || g >= levels || type === 'bays') continue;
      const st = stairwell(b, g);
      if (x1 > st.x0 - 0.5 && x0 < st.x1 + 0.5 && z1 > st.z0 - 0.6 && z0 < st.z1 + 0.9) return false;
    }
    if (partitioned && z1 > zc - 0.45 && z0 < zc + 0.45) return false;
    for (const op of b.openings) {
      if (op.kind !== 'door' || op.floor !== f) continue;
      if (op.side === 0 && z1 > d / 2 - 2.2 && x1 > op.u - op.w / 2 - 0.4 && x0 < op.u + op.w / 2 + 0.4) return false;
      if (op.side === 1 && z0 < -d / 2 + 2.2 && x1 > op.u - op.w / 2 - 0.4 && x0 < op.u + op.w / 2 + 0.4) return false;
      if (op.side >= 2 && (op.side === 2 ? x1 > w / 2 - 2.2 : x0 < -w / 2 + 2.2) && z1 > op.u - op.w / 2 - 0.4 && z0 < op.u + op.w / 2 + 0.4) return false;
    }
    if (partitioned) { const x0g = -w / 2 + T + 1.6, xg = x0g + 2.2; if (z1 > zc - 1.6 && z0 < zc + 1.6 && x1 > xg - 1.4 && x0 < xg + 0.1) return false; }
    return true;
  };
  const desk = (f, x, z, face = 1, mon = true) => {
    const y = f * fh;
    if (!free(f, x - 0.8, x + 0.8, z - 0.75, z + 0.75)) return false;
    F(x, y + 0.74, z, 0.75, 0.03, 0.38, 0x5d5348); for (const sx of [-1, 1]) F(x + sx * 0.7, y + 0.36, z, 0.03, 0.36, 0.34, DARKM);
    F(x, y + 0.45, z + face * 0.6, 0.24, 0.04, 0.24, 0x2b2e33); F(x, y + 0.72, z + face * 0.82, 0.22, 0.25, 0.03, 0x2b2e33); // chair
    F(x, y + 0.21, z + face * 0.6, 0.055, 0.21, 0.055, DARKM); F(x, y + 0.13, z + face * 0.6, 0.24, 0.025, 0.2, DARKM); // chair's leg and foot
    F(x, y + 0.786, z + face * 0.15, 0.23, 0.016, 0.082, DARKM);
    if (mon) { F(x, y + 0.8, z - face * 0.18, 0.05, 0.05, 0.05, DARKM); F(x, y + 1.02, z - face * 0.2, 0.28, 0.18, 0.025, 0x1c1f22); screen(x, y + 1.02, z - face * 0.17, 0.25, 0.15, 0.006); }
    F(x + 0.45, y + 0.78, z + face * 0.1, 0.16, 0.01, 0.12, 0xd8d2c0); // papers
    return true;
  };
  const ceiling = (f, nx, nz, len = 0.9) => {
    const y = (f + 1) * fh - 0.29;
    for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
      const x = -w / 2 + (w / nx) * (i + 0.5), z = -d / 2 + (d / nz) * (k + 0.5);
      // (none hanging in the stairwell)
      const st = stairwell(b, f);
      if (!(x + 0.16 > st.x0 && x - 0.16 < st.x1 && z + len > st.z0 && z - len < st.z1)) lamp(x, y, z, 0.16, len);
    }
  };
  switch (type) {
    case 'bays': {
      const n = b.bays, bw = w / n;
      for (let i = 0; i < n; i++) {
        const cx = -w / 2 + bw * (i + 0.5), x0 = cx - bw / 2 + 0.2, x1 = cx + bw / 2 - 0.2, zb = -d / 2 + T;
        // Floor: yellow bay edge lines and a centre guide, oil stain.
        for (const sx of [-1, 1]) F(cx + sx * (bw / 2 - 0.55), 0.015, 0, 0.06, 0.015, d / 2 - 0.6, YEL);
        F(cx, 0.012, d / 2 - 1.2, 0.5, 0.012, 0.06, 0xd8d2c0);
        F(cx + 0.3, 0.008, -0.5, 0.7, 0.008, 0.9, 0x24221f);
        // Back wall: workbench, pegboard with tools, toolbox, vice; a shelf of jerrycans; tyre stack and drums in the corners.
        if (free(0, cx - 1.1, cx + 1.1, zb + 0.06, zb + 0.75)) {
          F(cx, 0.9, zb + 0.4, 1.1, 0.04, 0.35, 0x7a6448);
          F(cx, 0.45, zb + 0.4, 1.05, 0.43, 0.3, METAL);
          F(cx, 1.75, zb + 0.04, 1, 0.55, 0.02, 0x8a7f6a);
          for (let t = 0; t < 6; t++) F(cx - 0.8 + t * 0.32, 1.65 + t % 2 * 0.3, zb + 0.08, 0.04, 0.16, 0.03, t % 3 === 0 ? RED : DARKM);
          F(cx - 0.5, 0.98, zb + 0.4, 0.22, 0.06, 0.18, RED);
          F(cx + 0.55, 1, zb + 0.35, 0.12, 0.08, 0.1, 0x3a6b8a);
        }
        F(x0 + 0.5, 2.6, zb + 0.35, 0.45, 0.03, 0.3, STEEL); for (let t = 0; t < 3; t++) F(x0 + 0.2 + t * 0.3, 2.85, zb + 0.35, 0.11, 0.22, 0.08, t === 1 ? OLIVE : 0x3d4a2e);
        for (let t = 0; t < 4; t++) F(x1 - 0.5, 0.2 + t * 0.32, zb + 0.6, 0.42, 0.14, 0.42, 0x1f1f1f);
        for (let t = 0; t < 3; t++) F(x0 + 0.45 + (t % 2) * 0.62, 0.45, zb + 1.5 + (t > 1 ? 0.6 : 0), 0.28, 0.45, 0.28, t === 1 ? 0x2f4a6b : 0x7a2a2a);
        // Side walls: fire extinguisher, first-aid box, lockers by the back; engine hoist gantry over the back of every other bay.
        F(x0 + 0.08, 1.0, d / 2 - 2.2, 0.08, 0.28, 0.08, RED); F(x1 - 0.06, 1.5, -1.5, 0.05, 0.18, 0.18, 0xe8e4da);
        for (let t = 0; t < 2; t++) F(x1 - 0.25, 0.95, zb + 2.2 + t * 0.62, 0.22, 0.95, 0.3, STEEL);
        if (i % 2 === 0) { for (const sx of [-1, 1]) F(cx + sx * (bw / 2 - 0.45), fh / 2 - 0.3, zb + 2.4, 0.08, fh / 2 - 0.4, 0.08, YEL); F(cx, fh - 0.75, zb + 2.4, bw / 2 - 0.4, 0.1, 0.1, YEL); F(cx, fh - 1.4, zb + 2.4, 0.04, 0.6, 0.04, DARKM); }
        // Lighting: two long fixtures per bay, a lamp over the roller door outside.
        for (const z of [-d / 4, d / 4 - 0.5]) lamp(cx, fh - 0.25, z, 0.14, 1.9);
        box(P, cx, fh - 0.6, d / 2 + 0.25, 0.25, 0.08, 0.2, LAMP_C, K.LAMP, 0); lamps.push([cx, fh - 1, d / 2 + 0.6]);
        // Roller door coil and guides; bay number plate.
        box(P, cx, fh - 0.55, d / 2 - 0.45, bw / 2 - 0.55, 0.28, 0.28, 0x6a6f74, K.TRIM, 0);
        box(P, cx, fh - 0.25, d / 2 + 0.05, 0.35, 0.18, 0.03, 0xe8e4da, K.TRIM, 0);
        for (let t = 0; t <= i; t++) box(P, cx - 0.12 * i / 2 + t * 0.12, fh - 0.25, d / 2 + 0.07, 0.025, 0.12, 0.02, 0x22262a, K.TRIM, 0);
      }
      break;
    }
    case 'hangar': case 'vhangar': {
      const big = type === 'hangar', H = fh;
      // High-bay lights in a grid; aircraft parking box on the floor; team stripe along the back wall.
      ceiling(0, big ? 3 : 4, big ? 3 : 2, big ? 1.2 : 0.8);
      F(0, 0.13, 0, w / 2 - 3, 0.012, 0.08, YEL); F(0, 0.13, 0, 0.08, 0.012, d / 2 - 3, YEL);
      for (const sx of [-1, 1]) F(sx * (w / 2 - 3), 0.13, 0, 0.08, 0.012, d / 2 - 3, YEL);
      box(P, 0, H * 0.55, -d / 2 + T + 0.03, w / 2 - 0.5, 0.35, 0.02, b.team === 1 ? 0xf2762e : 0x1fb8a8, K.TRIM, 0);
      // Along the back wall: workbenches, tool cabinets, parts racks; a crew office with a lit window in one corner.
      const zb = -d / 2 + T;
      for (let i = 0; i < Math.floor((w - 12) / 4); i++) {
        const x = -w / 2 + 7 + i * 4;
        if (x + 1.6 <= w / 2 - 7.1 && free(0, x - 1.6, x + 1.6, zb + 0.06, zb + 1.1)) {
          if (i % 3 === 2) {
            for (let k = 0; k < 3; k++) F(x, 0.6 + k * 1.1, zb + 0.6, 1.6, 0.04, 0.5, STEEL);
            for (const sx of [-1, 1]) F(x + sx * 1.55, 1.7, zb + 0.6, 0.04, 1.7, 0.5, 0x2e5d8a);
            F(x - 0.6, 1.9, zb + 0.6, 0.4, 0.25, 0.35, OLIVE);
            F(x + 0.5, 0.9, zb + 0.6, 0.5, 0.25, 0.4, 0x8a6a3c);
          } else {
            F(x, 0.9, zb + 0.45, 1.5, 0.04, 0.4, 0x7a6448);
            F(x, 0.45, zb + 0.45, 1.45, 0.43, 0.35, METAL);
            F(x, 1.7, zb + 0.05, 1.4, 0.6, 0.02, 0x8a7f6a);
            F(x - 0.7, 1, zb + 0.4, 0.25, 0.08, 0.18, RED);
          }
        }
      }
      const ox = w / 2 - 4, oz = zb + 3;
      for (const [x, z, hx, hz] of [[ox - 3, oz, 0.05, 3], [ox, oz + 3, 3, 0.05]]) F(x, 1.3, z, hx, 1.3, hz, 0x9a9488);
      box(P, ox, 1.7, oz + 3.06, 1.6, 0.5, 0.02, 0xffe8b0, K.LAMP, 0); lamps.push([ox, 2.4, oz]);
      desk(0, ox, oz - 0.8, 1); F(ox + 1.6, 1.0, oz - 1.8, 0.4, 1.0, 0.5, STEEL);
      // Ground equipment by the side walls (clear of the aircraft): work stands with steps, tow tractor, fuel / start carts, extinguishers.
      for (const sx of [-1, 1]) {
        const x = sx * (w / 2 - 2.2);
        if (free(0, x - 0.9, x + 0.9, 1.3, 3.9)) {
          F(x, 1.25, 2, 0.9, 0.05, 0.7, YEL);
          for (const k of [-1, 1]) F(x + k * 0.85, 0.62, 2, 0.04, 0.62, 0.65, YEL);
          for (let t = 0; t < 4; t++) {
            const hy = 0.13 * (t + 1);
            F(x, hy, 3.68 - t * 0.28, 0.6, hy, 0.14, YEL);
          }
        }
        if (sx < 0 && free(0, x - 0.75, x + 0.75, -5.2, -2.8)) {
          F(x, 0.55, -4, 0.75, 0.5, 1.2, 0x5a6a3a);
          F(x, 1.15, -4.6, 0.6, 0.12, 0.35, DARKM);
        }
        if (free(0, x - 0.7, x + 0.7, 6, 8)) {
          F(x, 0.6, 7, 0.7, 0.6, 1, 0xb5b0a0);
          F(x, 1.3, 7, 0.5, 0.12, 0.6, RED);
        }
        F(sx * (w / 2 - 0.35), 1.0, d / 2 - 2.5, 0.1, 0.3, 0.1, RED);
      }
      // Open hangar doors stowed at both sides of the opening; a lamp over the door outside.
      if (big) for (const sx of [-1, 1]) box(P, sx * (w / 2 - 1.6), H / 2 - 0.4, d / 2 - 0.6, 1.4, H / 2 - 0.6, 0.12, 0x6a6f74, K.TRIM, 0);
      for (const sx of [-1, 1]) { box(P, sx * w / 4, H - 1.2, d / 2 + 0.3, 0.3, 0.1, 0.25, LAMP_C, K.LAMP, 0); lamps.push([sx * w / 4, H - 1.6, d / 2 + 0.8]); }
      break;
    }
    case 'hq': case 'office': case 'control': {
      for (let f = 0; f < floors; f++) {
        const y = f * fh, top = f === floors - 1;
        ceiling(f, Math.max(2, Math.round(w / 5)), 2, 0.7);
        if (type === 'control' && top) {
          // Tower cab: consoles under the windows, radar scopes, a supervisor desk.
          // Console units around the cab walls wherever the stairs leave room.
          let k = 0;
          for (const [ax, az, along] of [[0, d / 2 - 0.65, 'x'], [w / 2 - 0.65, 0, 'z'], [-w / 2 + 0.65, 0, 'z'], [0, -d / 2 + 0.65, 'x']]) {
            const L = (along === 'x' ? w : d) / 2 - 0.9;
            for (let t = -L; t <= L + 0.01; t += 0.8) {
              const x = along === 'x' ? t : ax, z = along === 'x' ? az : t, hx = along === 'x' ? 0.38 : 0.3, hz = along === 'x' ? 0.3 : 0.38;
              if (!free(f, x - hx, x + hx, z - hz, z + hz)) continue;
              F(x, y + 0.5, z, hx, 0.5, hz, 0x3a3f45); F(x, y + 1.02, z, hx, 0.02, hz, 0x2b2e33);
              F(x, y + 1.08, z, 0.07, 0.05, 0.07, DARKM);
              screen(x, y + 1.25, z, along === 'x' ? 0.26 : 0.02, 0.17, along === 'x' ? 0.02 : 0.26, k++ % 3 ? SCREEN : GREEN);
            }
          }
          desk(f, -0.6, -0.6, -1);
          continue;
        }
        if (type === 'hq' && f === 0) {
          // Operations room: map table, wall map and status screens, radio rack, desks along the walls.
          if (free(f, -2.4, 2.4, -d / 2 + 1.6, -d / 2 + 4.4)) {
            const zt = -d / 2 + 3;
            F(0, y + 0.45, zt, 1.9, 0.45, 1.0, 0x3a3326); F(0, y + 0.92, zt, 1.85, 0.02, 0.95, 0x3d5a3a);
            for (let i = 0; i < 6; i++) F(-1.4 + i * 0.55, y + 0.95, zt - 0.5 + (i % 3) * 0.4, 0.12, 0.01, 0.09, [0x2f4a6b, RED, 0xd8d2c0][i % 3]);
            box(P, 0, y + 1.9, -d / 2 + T + 0.03, 2.6, 0.75, 0.02, 0x9a8c66, K.TRIM, 0);
            for (let i = 0; i < 3; i++) screen(-w / 2 + 3 + i * 1.6, y + 2.0, -d / 2 + T + 0.05, 0.65, 0.4, 0.01, i === 1 ? GREEN : SCREEN);
          }
          for (const x of [w / 2 - 1.2]) if (free(f, x - 0.4, x + 0.4, -1.5, 0.5)) { F(x, y + 1.0, -0.5, 0.35, 1.0, 0.9, 0x30353a); for (let i = 0; i < 6; i++) box(P, x - 0.36, y + 0.5 + i * 0.25, -0.5 + (i % 3 - 1) * 0.3, 0.01, 0.025, 0.025, i % 2 ? GREEN : RED, K.LAMP, 0); }
        }
        // Desks along the walls in the back and front rooms; filing cabinets and a notice board.
        let placed = 0;
        for (const zz of [-d / 2 + 1.4, d / 2 - 1.5]) for (let x = -w / 2 + 2.2; x < w / 2 - 1.5; x += 2.4) if (placed < (type === 'hq' ? 6 : 4) && desk(f, x, zz, zz < 0 ? 1 : -1)) placed++;
        for (const x of [w / 2 - 0.6, -w / 2 + 0.6]) if (free(f, x - 0.3, x + 0.3, zc + 1.0, zc + 2.0)) { F(x, y + 0.65, zc + 1.5, 0.25, 0.65, 0.4, STEEL); F(x, y + 1.2, zc + 1.5, 0.26, 0.01, 0.38, 0x6a6f74); }
        // Upper floors: a second row of desks in the back room, a lounge (sofa, low table, water cooler) in front.
        if (f > 0) {
          for (let x = -w / 2 + 3.5; x < w / 2 - 2; x += 2.6) if (placed < 12 && desk(f, x, -d / 2 + 4.4, -1)) placed++;
          const lx = w / 2 - 2.6, lz = d / 2 - 2.2;
          if (free(f, lx - 1.3, lx + 1.3, lz - 1.3, lz + 0.9)) {
            F(lx, y + 0.25, lz + 0.2, 1.2, 0.25, 0.45, 0x55603a); F(lx, y + 0.6, lz + 0.55, 1.2, 0.35, 0.1, 0x55603a);
            F(lx, y + 0.25, lz - 0.9, 0.6, 0.22, 0.35, 0x4a3a2a); F(lx - 0.2, y + 0.5, lz - 0.9, 0.12, 0.03, 0.09, 0xd8d2c0);
          }
          if (free(f, -w / 2 + 0.6, -w / 2 + 1.2, d / 2 - 1.2, d / 2 - 0.6)) { F(-w / 2 + 0.9, y + 0.55, d / 2 - 0.9, 0.2, 0.55, 0.2, 0xe8e4da); F(-w / 2 + 0.9, y + 1.25, d / 2 - 0.9, 0.14, 0.18, 0.14, 0x7fb8d8); }
        }
        // Briefing table with three chairs a side.
        if (type === 'hq' && f === floors - 1 && free(f, -1.6, 1.6, zc + 1.4, zc + 3.4)) {
          F(0, y + 0.74, zc + 2.4, 1.5, 0.04, 0.7, 0x4a3a2a);
          for (const e of [-1, 1]) {
            F(e * 1.26, y + 0.35, zc + 2.4, 0.055, 0.35, 0.58, METAL);
            for (const x of [-1.2, 0, 1.2]) {
              F(x, y + 0.45, zc + 2.4 + e, 0.22, 0.04, 0.22, DARKM);
              F(x, y + 0.21, zc + 2.4 + e, 0.08, 0.21, 0.08, METAL);
              F(x, y + 0.69, zc + 2.4 + e * 1.2, 0.22, 0.23, 0.026, DARKM);
            }
          }
        }
      }
      break;
    }
    case 'barracks': {
      for (let f = 0; f < floors; f++) {
        const y = f * fh;
        ceiling(f, Math.max(3, Math.round(w / 5)), 1, 1.0);
        // Bunk beds in a row against the back wall, a locker beside each; table and benches in the front room.
        for (let x = -w / 2 + 1.4; x < w / 2 - 1; x += 1.9) {
          const z = -d / 2 + T + 1.15;
          if (!free(f, x - 0.55, x + 0.55, z - 1.1, z + 1.1)) continue;
          for (const yy of [0.4, 1.35]) { F(x, y + yy, z, 0.45, 0.05, 1.0, METAL); F(x, y + yy + 0.08, z, 0.42, 0.06, 0.96, OLIVE); F(x, y + yy + 0.16, z - 0.8, 0.3, 0.05, 0.14, 0xd8d2c0); }
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) F(x + sx * 0.43, y + 0.85, z + sz * 0.98, 0.03, 0.85, 0.03, DARKM);
          if (free(f, x + 0.6, x + 0.95, z + 0.4, z + 1.1)) { F(x + 0.78, y + 0.95, z + 0.7, 0.17, 0.95, 0.3, STEEL); F(x + 0.78, y + 1.6, z + 0.99, 0.12, 0.02, 0.005, DARKM); }
        }
        for (let x = -w / 2 + 3; x < w / 2 - 2; x += 5) {
          const z = d / 2 - 2.0;
          if (!free(f, x - 1.3, x + 1.3, z - 0.9, z + 0.9)) continue;
          F(x, y + 0.74, z, 1.1, 0.04, 0.4, WOOD); for (const sx of [-1, 1]) F(x + sx * 0.95, y + 0.37, z, 0.04, 0.37, 0.35, DARKM);
          for (const sz of [-1, 1]) {
            F(x, y + 0.42, z + sz * 0.7, 1.0, 0.04, 0.14, WOOD);
            for (const s of [-1, 1]) F(x + s * 0.8, y + 0.19, z + sz * 0.7, 0.045, 0.19, 0.11, DARKM);
          }
          F(x - 0.4, y + 0.8, z, 0.08, 0.06, 0.08, 0x3a6b8a); F(x + 0.3, y + 0.79, z + 0.1, 0.15, 0.01, 0.1, 0xd8d2c0);
          if (f === 0) spawns.push([x, z - 1.4], [x + 1.6, z - 1.5]);
        }
        // Spawn points: along the aisle between the bunks and the partition (ground floor).
        if (f === 0) for (let x = -w / 2 + 3.2; x < w / 2 - 2; x += 3) if (free(0, x - 0.4, x + 0.4, -d / 2 + 2.9, -d / 2 + 3.7)) spawns.push([x, -d / 2 + 3.3]);
        // Weapon rack and notice board on the partition.
        if (free(f, w / 2 - 2.6, w / 2 - 0.6, zc - 0.9, zc - 0.5)) { F(w / 2 - 1.6, y + 0.9, zc - 0.7, 0.9, 0.9, 0.12, WOOD); for (let i = 0; i < 6; i++) F(w / 2 - 2.3 + i * 0.28, y + 1.1, zc - 0.58, 0.03, 0.5, 0.03, 0x1c1f22); }
      }
      break;
    }
    case 'warehouse': {
      ceiling(0, Math.max(2, Math.round(w / 7)), 2, 1.6);
      // Racking rows down the length, strapped crates (solid cover) by the front wall, an office desk by the door.
      for (let x = -w / 2 + 3; x < w / 2 - 2; x += 5) {
        // (the middle stays open for vehicles)
        if (Math.abs(x) < 2.5 || !free(0, x - 0.7, x + 0.7, -d / 2 + 1.5, d / 2 - 3)) continue;
        for (let k = 0; k < 3; k++) F(x, 0.8 + k * 1.5, -1, 0.6, 0.04, d / 2 - 3.2, 0xc0732e);
        for (const sz of [-1, 1]) F(x, 2.4, -1 + sz * (d / 2 - 3.2), 0.6, 2.4, 0.05, 0x2e5d8a);
        for (let k = 0; k < 6; k++) F(x, 1.15 + (k % 3) * 1.5, -d / 2 + 2.6 + Math.floor(k / 3) * 3.4, 0.5, 0.32, 0.5, k % 2 ? 0x8a6a3c : OLIVE);
      }
      for (const s of [-1, 1]) {
        for (let j = 0; j < 3; j++) {
          const x = s * (3.9 + j * 1.55), z = d / 2 - 1.45;
          if (x < -w / 2 + 4 || !free(0, x - 0.68, x + 0.68, z - 0.62, z + 0.62)) continue;
          const hy = j % 2 ? 0.72 : 0.5;
          box(P, x, hy, z, 0.64, hy, 0.59, WOOD, K.PILLAR, 0);
          for (const e of [-0.45, 0.45]) F(x + e, hy, z, 0.036, hy + 0.009, 0.6, STEEL);
        }
      }
      desk(0, -w / 2 + 2.2, d / 2 - 1.8, -1);
      break;
    }
  }
}

/**
 * Civil interiors: each storey's furniture, set as near as it fits to where it belongs (beds and shelves to the back
 * wall, sofas to the front), clear of stairs, doorways, the partition and what already stands there.
 */
function partFittings(b, out, rng) {
  const { w: width, d, fh, floors, type, interior } = b;
  if (MIL.has(type)) {
    furnishMil(b, out);
    return;
  }
  const oak = 0x8f603e, darkOak = 0x513b30, cream = 0xeee1cb, iron = 0x39474c, fabric = [0x416a6b, 0x8b483b, 0x556580, 0x807140][b.seed % 4],
    goods = [0xb5643c, 0x627a6a, 0xc19b51, 0x537484, 0xd5c7a4], hx = width / 2 - T, hz = d / 2 - T;
  for (let f = 0; f < floors; f++) {
    const floorY = f * fh + (f ? 0.01 : b.drive ? 0 : 0.12), taken = [];
    const take = (x, z, ex, ez) => taken.push({ x: x, z, hx: ex, hz: ez });
    for (const g of [f - 1, f]) {
      if (g >= 0 && g < floors - (b.roof === 'flat' ? 0 : 1)) {
        const stair = stairwell(b, g);
        take((stair.x0 + stair.x1) / 2, (stair.z0 + stair.z1) / 2, 0.77, stair.run / 2 + 0.92);
      }
    }
    for (const opening of b.openings) {
      if (opening.floor === f && opening.kind === 'door') {
        const end = opening.side % 2 ? -1 : 1;
        if (opening.side < 2) take(opening.u, end * (hz - 1), opening.w / 2 + 0.2, 1);
        else take(end * (hx - 1), opening.u, 1, opening.w / 2 + 0.2);
      }
    }
    if (width * d > 70 && !NO_PARTITION.includes(type)) {
      take(0, d * 0.12, hx, 0.31);
      take(-hx + 3.15, d * 0.12, 0.84, 1.45);
    }
    if (['warehouse', 'barn', 'garage'].includes(type)) take(0, 0, 1.8, hz);
    const put = (x, y, z, ex, hy, ez, c, kind = K.FURN) => box(out, x, floorY + y, z, ex, hy, ez, c, kind, 0);
    /** Builds a piece of the given half extents at the free spot nearest (wantX, wantZ), if there is one. */
    function place(wantX, wantZ, halfX, halfZ, build) {
      const mx = hx - halfX - 0.08, mz = hz - halfZ - 0.08;
      let best = Infinity, bx, bz;
      for (let j = 0; j <= Math.ceil(mx * 4); j++) {
        for (let k = 0; k <= Math.ceil(mz * 4); k++) {
          const x = Math.min(mx, j * 0.5 - mx), z = Math.min(mz, k * 0.5 - mz), dist = (x - wantX) ** 2 + (z - wantZ) ** 2;
          if (!(dist >= best || taken.some((t) => Math.abs(x - t.x) < t.hx + halfX + 0.13 && Math.abs(z - t.z) < t.hz + halfZ + 0.13))) {
            best = dist;
            bx = x;
            bz = z;
          }
        }
      }
      if (Number.isFinite(best)) {
        take(bx, bz, halfX, halfZ);
        build(bx, bz);
      }
    }
    // a shelf of goods
    const shelf = (x, z) => {
      for (const s of [-1, 1]) put(x + s * 0.84, 0.95, z, 0.04, 0.95, 0.26, iron);
      for (let j = 0; j < 4; j++) {
        put(x, 0.24 + j * 0.52, z, 0.81, 0.035, 0.26, oak);
        for (let k = 0; k < 4 && j < 3; k++) {
          const h = 0.08 + rng() * 0.115;
          put(x - 0.59 + k * 0.39, 0.275 + h + j * 0.52, z, 0.155, h, 0.18, goods[Math.floor(rng() * 5)]);
        }
      }
    };
    // a desk with a till or monitor
    const desk = (x, z) => {
      put(x, 0.46, z, 1, 0.46, 0.34, oak);
      put(x, 0.96, z, 1.05, 0.04, 0.39, cream);
      for (const s of [-1, 1]) {
        put(x + s * 0.49, 0.47, z + 0.35, 0.45, 0.37, 0.016, darkOak);
        put(x + s * 0.49, 0.69, z + 0.38, 0.13, 0.018, 0.02, cream);
      }
      put(x + 0.62, 1.065, z, 0.24, 0.065, 0.2, iron);
      put(x + 0.62, 1.22, z - 0.12, 0.2, 0.115, 0.04, iron);
      put(x + 0.62, 1.22, z - 0.077, 0.175, 0.09, 0.006, 0x77a6ac);
    };
    if (width * d > 70 && !NO_PARTITION.includes(type)) {
      const wallZ = d * 0.12 + 0.08, x = 1.9;
      put(x, 1.55, wallZ, 0.92, 0.52, 0.024, darkOak);
      if (interior === 'shop' && !f) {
        put(x, 1.55, wallZ + 0.026, 0.85, 0.45, 0.012, 0x264341);
        for (let j = 0; j < 4; j++) {
          put(1.58, 1.83 - j * 0.18, wallZ + 0.041, 0.32 + j * 0.035, 0.019, 0.005, cream);
          put(2.47, 1.83 - j * 0.18, wallZ + 0.041, 0.13, 0.022, 0.005, 0xe5b65a);
        }
      } else {
        put(x, 1.55, wallZ + 0.026, 0.85, 0.45, 0.012, 0x8eb9bb);
        put(2.41, 1.74, wallZ + 0.041, 0.13, 0.13, 0.005, 0xf3c577);
        put(1.56, 1.42, wallZ + 0.041, 0.51, 0.17, 0.005, 0x517574);
        put(x, 1.24, wallZ + 0.052, 0.85, 0.14, 0.007, 0x315055);
      }
    }
    if (interior === 'house' || interior === 'apartment' || interior === 'shop' && f > 0) {
      place(-hx, -hz, 1, 0.74,
        (x, z) => {
          put(x, 0.19, z, 1, 0.19, 0.74, darkOak);
          put(x, 0.48, z, 0.97, 0.1, 0.7, cream);
          put(x + 0.33, 0.61, z, 0.63, 0.04, 0.71, fabric);
          put(x - 0.65, 0.64, z, 0.2, 0.06, 0.48, 0xfff0da);
          put(x - 0.96, 0.64, z, 0.04, 0.28, 0.74, oak);
        });
      place(hx, hz, 1.04, 0.49,
        (x, z) => {
          put(x, 0.21, z, 1.04, 0.2, 0.49, darkOak);
          put(x, 0.67, z + 0.38, 1.04, 0.31, 0.11, fabric);
          for (const s of [-1, 1]) {
            put(x + s * 0.466, 0.48, z - 0.1, 0.45, 0.08, 0.36, fabric);
            put(x + s * 0.98, 0.5, z - 0.1, 0.06, 0.18, 0.39, fabric);
            put(x + s * 0.59, 0.69, z + 0.17, 0.17, 0.14, 0.09, s > 0 ? cream : 0xc0894d);
          }
        });
      place(hx - 1, hz - 2, 0.93, 0.61,
        (x, z) => {
          put(x, 0.005, z, 0.93, 0.005, 0.61, fabric);
          put(x, 0.012, z, 0.85, 0.003, 0.54, 0xc2a986);
          put(x, 0.47, z, 0.74, 0.04, 0.43, oak);
          for (const s of [-1, 1]) put(x + s * 0.59, 0.22, z, 0.045, 0.22, 0.35, darkOak);
          put(x - 0.23, 0.54, z, 0.18, 0.03, 0.14, 0x365264);
          put(x + 0.32, 0.59, z + 0.12, 0.07, 0.08, 0.07, cream);
        });
      place(hx, -hz, 0.88, 0.26, shelf);
    } else if (interior === 'shop') {
      place(hx, hz - 1, 1.06, 0.4, desk);
      for (const wallX of [-hx, 0, hx]) place(wallX, -hz, 0.88, 0.26, shelf);
      place(hx - 2, -hz / 2, 0.86, 0.48,
        (x, z) => {
          put(x, 0.31, z, 0.73, 0.31, 0.39, darkOak);
          put(x, 0.665, z, 0.86, 0.045, 0.48, oak);
          for (let k = 0; k < 4; k++) {
            for (const s of [-1, 1]) {
              const h = 0.11 + 0.055 * ((k + s + 2) % 3);
              put(x - 0.57 + k * 0.38, 0.71 + h, z + s * 0.21, 0.16, h, 0.16, goods[k + 1]);
            }
          }
        });
    } else if (interior === 'office') {
      for (const s of [-1, 1]) {
        place(s * hx, -hz, 1.06, 0.4, desk);
        place(s * hx, hz, 0.88, 0.26, shelf);
      }
    } else if (interior === 'barn') for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
      place(s * hx, -hz + k * 3, 0.82, 0.58,
        (x, z) => {
          for (let n = 0; n < 1 + k % 2; n++) {
            put(x, 0.43 + n * 0.86, z, 0.8, 0.43, 0.55, 0xc6a255, K.PILLAR);
            for (const s2 of [-1, 1]) put(x + s2 * 0.48, 0.43 + n * 0.86, z, 0.025, 0.432, 0.558, 0x8c693a);
          }
        });
    }
    else if (interior === 'garage') {
      for (const s of [-1, 1]) {
        place(s * hx, -hz, 1.06, 0.4, desk);
        place(s * hx, 0, 0.88, 0.26, shelf);
        place(s * hx, hz, 0.52, 0.41,
          (x, z) => {
            put(x, 0.56, z, 0.52, 0.56, 0.39, 0x933c34);
            for (let m = 0; m < 5; m++) put(x, 0.18 + m * 0.2, z + 0.4, 0.41, 0.025, 0.01, 0xb5b3a7);
            put(x, 1.15, z, 0.52, 0.03, 0.4, iron);
          });
      }
    } else if (interior === 'shed') place(0, -hz, 0.88, 0.26, shelf);
    const ceiling = fh * (f + 1) - (b.roof === 'gable' && f === floors - 1 ? 0 : 0.21), lampZ = -Math.min(hz * 0.48, 2);
    box(out, 0, ceiling - 0.043, lampZ, 0.45, 0.045, 0.18, iron, K.FURN, 0);
    box(out, 0, ceiling - 0.104, lampZ, 0.4, 0.019, 0.15, 0xe3c89a, K.LAMP, 0);
  }
}

/**
 * The outside: window glass, sills, frames and shutters, door frames and canopies, storey bands, corner boards, the
 * gable's ridge and barge boards, chimneys, shop awnings, the steel frames of sheds and the masts of headquarters.
 */
function partFacade(b, P, rng) {
  const { w: width, d, fh, floors, pal, type } = b, eaves = fh * floors, home = b.interior === 'house' || type === 'apartment',
    trim = home ? [0x355e60, 0x566a48, 0x934936, 0x425771][b.seed % 4] : pal.trim, pale = home || type === 'townhall' ? 0xe4d9bc : 0xb7b4a8;
  const piece = (x, y, z, hx, hy, hz, c, more = null) => box(P, x, y, z, hx, hy, hz, c, K.TRIM, 0, more);
  /** A part on the facade of side 0..3 (+z, -z, +x, -x): u along the wall, `out` from its face; hn is its half depth. */
  function onSide(side, u, y, out, hu, hy, hn, c, kind = K.TRIM, more = null) {
    const dir = side % 2 ? -1 : 1;
    if (side < 2) box(P, u, y, dir * (d / 2 + out), hu, hy, hn, c, kind, 0, more);
    else box(P, dir * (width / 2 + out), y, u, hn, hy, hu, c, kind, 0, more);
  }
  for (const opening of b.openings) {
    const { side, u, floor } = opening, hw = opening.w / 2, y = floor * fh + (opening.y1 + opening.y0) / 2, hh = (opening.y1 - opening.y0) / 2;
    if (opening.kind === 'window') {
      onSide(side, u, y, -T / 2, hw, hh, 0.02, GLASS, K.GLASS, { g: side * 4 + Math.min(3, floor) });
      onSide(side, u, y - hh - 0.057, -0.085, hw + 0.13, 0.056, 0.27, pale);
      onSide(side, u, y + hh + 0.047, 0.037, hw + 0.09, 0.048, 0.074, pale);
      for (const s of [-1, 1]) {
        onSide(side, u + s * (hw + 0.04), y, 0.015, 0.043, hh, 0.052, pale);
        if (home && side < 2) onSide(side, u + s * (hw + 0.267), y, 0.032, 0.171, hh, 0.049, trim);
      }
      if (side < 2 || type === 'control') onSide(side, u, y, -T / 2, 0.026, hh, 0.062, 0x39444b, K.GLASS, { g: side * 4 + Math.min(3, floor) });
    } else {
      const gate = opening.w >= 4;
      for (const s of [-1, 1]) {
        const jamb = u + s * (hw + 0.088);
        onSide(side, jamb, y, 0.048, 0.086, hh, 0.081, trim);
        onSide(side, jamb, 0.22, 0.063, 0.092, 0.22, 0.092, gate ? 0xe0ae43 : pale);
      }
      onSide(side, u, y + hh + 0.092, 0.066, hw + 0.18, 0.09, 0.106, trim);
      if (!gate && type !== 'shop' && fh > 2.7) {
        onSide(side, u, y + hh + 0.25, 0.34, hw + 0.32, 0.067, 0.38, pale);
        for (const s of [-1, 1]) onSide(side, u + s * (hw + 0.09), y + hh + 0.13, 0.22, 0.048, 0.056, 0.21, trim);
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    const half = (i < 2 ? width : d) / 2;
    for (let j = 1; j <= floors; j++) onSide(i, 0, fh * j - 0.108, 0.044, half + 0.06, 0.087, 0.064, pal.trim);
    if (b.roof === 'flat' && type !== 'bays') onSide(i, 0, eaves + 0.92, -0.1, half + 0.04, 0.037, 0.15, pale);
    if (home || type === 'shop' || type === 'townhall') for (const s of [-1, 1]) onSide(i, s * (half - 0.106), eaves / 2, 0.018, 0.096, eaves / 2, 0.043, pale);
  }
  if (b.roof === 'gable') {
    const rise = Math.min(3, width * 0.32), run = width / 2 + 0.4;
    piece(0, eaves + rise + 0.054, 0, 0.155, 0.084, d / 2 + 0.44, pal.trim);
    for (const s of [-1, 1]) {
      piece(s * run, eaves, 0, 0.063, 0.131, d / 2 + 0.42, pal.trim);
      for (const s2 of [-1, 1]) {
        piece(s * run / 2, eaves + rise / 2, s2 * (d / 2 + 0.41), Math.hypot(run, rise) / 2, 0.125, 0.05, pale, { rz: -s * Math.atan2(rise, run) });
      }
      if (home) for (let j = 1; j <= 3; j++) piece(0, eaves + rise * 0.23 + j * 0.134, s * (d / 2 + 0.042), 0.48 - j * 0.046, 0.048, 0.058, trim);
    }
    if (home) {
      piece(width * 0.29, eaves + rise * 0.51, -d * 0.23, 0.28, rise * 0.51, 0.31, 0x975844);
      piece(width * 0.29, eaves + rise * 1.02, -d * 0.23, 0.34, 0.084, 0.37, pale);
    }
  }
  if (type === 'shop') {
    const stripe = rng() < 0.5 ? 0x9d4034 : 0x285b65, n = 2 * Math.floor(width / 1.16) + 1, step = (width - 0.38) / n;
    for (let i = 0; i < n; i++) {
      const x = step * (i - (n - 1) / 2), c = i % 2 ? 0xf3e6c8 : stripe;
      piece(x, fh - 0.337, 0.63 + d / 2, step * 0.5, 0.043, 0.683, c, { rx: 0.246 });
      piece(x, fh - 0.6, 1.28 + d / 2, step * 0.5, 0.116, 0.035, c);
    }
  }
  if (type === 'warehouse' || type === 'hangar' || type === 'vhangar' || type === 'bays' || type === 'garage') {
    const stair = b.roof === 'flat' && type !== 'bays' ? stairwell(b, floors - 1) : null;
    for (const s of [-1, 1]) {
      for (let z = -d / 2 + 0.4; z < d / 2; z += 3.2) if (!b.openings.some((opening) => opening.side === (s > 0 ? 2 : 3) &&
        Math.abs(z - opening.u) < opening.w / 2 + 0.19)) piece(s * (width / 2 + 0.065), eaves * 0.5, z, 0.096, eaves * 0.5, 0.092, pal.trim);
      if (!(stair && s * stair.x0 > 0)) piece(s * (width / 2 - 0.38), eaves - 0.49, 0, 0.13, 0.18, d / 2 - T, 0x414a51);
    }
    const frames = Math.max(2, Math.floor(d / 5));
    for (let i = 0; i < frames; i++) {
      const z = d * ((i + 0.5) / frames - 0.5);
      if (!(stair && z > stair.z0 - 0.2 && z < stair.z1 + 0.2)) {
        piece(0, eaves - 0.32, z, width / 2 - T, 0.12, 0.087, 0x454e57);
        for (const s of [-1, 1]) piece(s * (width / 2 - 0.93), eaves - 0.81, z, 0.8, 0.064, 0.055, pal.trim, { rz: -s * 0.61 });
      }
    }
  }
  if (type === 'hq' || type === 'control') {
    piece(width / 4, eaves + 2.5, -d / 4, 0.05, 2.5, 0.05, 0x9a9a9a);
    piece(width / 4, eaves + 0.4, -d / 4, 0.6, 0.4, 0.6, 0x55595e);
    for (const y of [1.4, 2.6, 3.8]) piece(width / 4, eaves + y, -d / 4, 0.62, 0.025, 0.03, 0xa6adb1);
    if (type === 'control') for (let i = 0; i < 4; i++) for (const y of [eaves - fh + 0.75, eaves - 0.37]) {
      onSide(i, 0, y, 0.12, (i < 2 ? width : d) / 2 + 0.21, 0.12, 0.16, 0x334951);
    }
  }
}

/**
 * Damaged / ruined variants: deterministic subsets of the intact parts.
 * Damaged: chunks of upper walls and roof missing, rubble inside.
 * Ruined: walls broken off at 0.6–2 m, upper floors and roof collapsed, rubble mounds.
 */
function damagedParts(b, state, intact) {
  const rng = makeRng(b.seed + state * 7919);
  /** @type {Part[]} */
  const P = [];
  const H = b.floors * b.fh;
  intact.forEach((p, i) => {
    if (p.k === K.GLASS) return;
    const r = ((Math.imul(b.seed + i * 2654435761, 0x9e3779b1) >>> 0) % 1000) / 1000;
    if (state === 1) {
      const upper = p.y - p.hy > b.fh * 0.6;
      if ((p.k === K.WALL || p.k === K.ROOF) && upper && r < 0.35) return;
      // (facade trim and lamps hang on walls that may be gone; so does furniture up at the ceiling)
      if (p.k === K.TRIM || p.k === K.LAMP || p.k === K.FURN && p.y > H - 0.35) return;
      P.push(p);
      return;
    }
    // Ruined.
    if (p.k === K.FURN || p.k === K.LAMP || p.k === K.TRIM || p.k === K.ROOF || p.k === K.RAMP) return;
    if (p.k === K.FLOOR && p.y > 0.5) return;
    if (p.k === K.WALL || p.k === K.PILLAR) {
      const bottom = p.y - p.hy;
      const cut = 0.6 + r * 1.6;
      if (bottom > cut || p.rx || p.rz) return;
      const top = Math.min(p.y + p.hy, cut);
      P.push({ ...p, y: (bottom + top) / 2, hy: (top - bottom) / 2 });
      return;
    }
    P.push(p);
  });
  // Rubble: inside the footprint (damaged) or heaped over it (ruined).
  const n = state === 1 ? 4 : 9;
  for (let i = 0; i < n; i++) {
    const x = (rng() - 0.5) * (b.w - 1.5), z = (rng() - 0.5) * (b.d - 1.5);
    const s = state === 1 ? 0.5 + rng() * 0.6 : 0.8 + rng() * Math.min(1.6, H * 0.18);
    P.push({ x, y: s * 0.45, z, hx: s * (0.8 + rng() * 0.6), hy: s * 0.45, hz: s * (0.8 + rng() * 0.6), c: rng() < 0.5 ? b.pal.wall : 0x6f6a62, k: K.RUBBLE, lod: 1 });
  }
  return P;
}

// ---------------------------------------------------------------- geometry emission

/**
 * Appends the boxes of `parts` (filtered by LOD) to growable vertex arrays.
 * Flat-shaded, non-indexed (36 vertices per box). `tint` modulates colours.
 * @param {{pos: Float32Array, nrm: Float32Array, col: Float32Array, n: number}} out
 */
export function emitParts(b, parts, lod, out) {
  const c = Math.cos(b.rot), s = Math.sin(b.rot);
  for (const p of parts) {
    if (lod === 1 && p.lod === 0) continue;
    if (p.k === K.GLASS && (b.glassBroken >> p.g) & 1) continue;
    // Milestone 5: voxelised parts are drawn by their own chunk meshes.
    if (b.voxParts && b.voxParts.has(p)) continue;
    emitBox(out, p, b.x, b.y, b.z, c, s);
    // Up close, stair ramps get steps on top (the smooth ramp stays the collider).
    if (lod || p.k !== K.RAMP || !p.rx || b.type === 'custom' || b.type === 'bridge') continue;
    const run = 2 * p.hz * Math.cos(p.rx), rise = -2 * p.hz * Math.sin(p.rx), steps = Math.min(24, Math.ceil(Math.abs(rise) / 0.205));
    const step = { ...p, rx: 0, hy: Math.abs(rise) / steps / 2, hz: run / steps * 0.501, tread: true, c: b.pal.floor };
    for (let j = 0; j < steps; j++) {
      const t = (j + 0.5) / steps - 0.5;
      step.y = p.y + rise * t + p.hy;
      step.z = p.z + run * t;
      emitBox(out, step, b.x, b.y, b.z, c, s);
    }
  }
}

const FACES = [
  [[1, 0, 0], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]],
  [[-1, 0, 0], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]]],
  [[0, 1, 0], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]],
  [[0, -1, 0], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]]],
  [[0, 0, 1], [[1, -1, 1], [1, 1, 1], [-1, 1, 1], [-1, -1, 1]]],
  [[0, 0, -1], [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]]],
];
const TRI = [0, 1, 2, 0, 2, 3];

/** Room for `more` numbers after the `out.n` already there. */
function room(out, more) {
  if (out.n + more <= out.pos.length) return;
  const size = Math.max(out.n + more, out.pos.length * 2);
  for (const k of ['pos', 'nrm', 'col']) { const a = new Float32Array(size); a.set(out[k]); out[k] = a; }
}

/** The four corners of the face being written, in the world. */
const _q = new Float64Array(12);

/**
 * Appends one box: 36 vertices, flat-shaded. (A damaged building's chunk is written anew in the middle of a battle, thousands
 * of boxes at a stroke: no list or vector is made on the way.)
 * @param {{pos: Float32Array, nrm: Float32Array, col: Float32Array, n: number}} out  n: numbers written so far
 */
export function emitBox(out, p, bx, by, bz, c, s) {
  const r = ((p.c >> 16) & 255) / 255, g = ((p.c >> 8) & 255) / 255, bl = (p.c & 255) / 255;
  // sRGB-ish palette → linear-ish vertex colours (matches the rest of the world's colouring).
  let cr = r * r, cg = g * g, cb = bl * bl;
  // Light fixtures: colour + 1 marks the vertex emissive (decoded by the building material).
  if (p.k === K.LAMP) { cr += 1; cg += 1; cb += 1; }
  room(out, 108);
  const pos = out.pos, nrm = out.nrm, col = out.col, Q = _q;
  // (the part's own tilt: rx about X, then rz about Z)
  const rx = !!p.rx, rz = !!p.rz, xc = rx ? Math.cos(p.rx) : 1, xs = rx ? Math.sin(p.rx) : 0, zc = rz ? Math.cos(p.rz) : 1, zs = rz ? Math.sin(p.rz) : 0;
  let o = out.n;
  for (let f = 0; f < 6; f++) {
    const n = FACES[f][0], corners = FACES[f][1];
    if (p.tread && (n[1] < 0 || n[2] > 0)) continue; // (a step's underside and back are never seen)
    let x = n[0], y = n[1], z = n[2];
    if (rx) { const y2 = y * xc - z * xs, z2 = y * xs + z * xc; y = y2; z = z2; }
    if (rz) { const x2 = x * zc - y * zs, y2 = x * zs + y * zc; x = x2; y = y2; }
    const wnx = x * c + z * s, wny = y, wnz = -x * s + z * c;
    for (let i = 0; i < 4; i++) {
      const k = /** @type {number[]} */ (corners[i]);
      // (a gable's top edge closes to a point)
      x = p.gable && k[1] > 0 ? 0 : k[0] * p.hx; y = k[1] * p.hy; z = k[2] * p.hz;
      if (rx) { const y2 = y * xc - z * xs, z2 = y * xs + z * xc; y = y2; z = z2; }
      if (rz) { const x2 = x * zc - y * zs, y2 = x * zs + y * zc; x = x2; y = y2; }
      const lx = p.x + x, ly = p.y + y, lz = p.z + z;
      Q[i * 3] = bx + lx * c + lz * s; Q[i * 3 + 1] = by + ly; Q[i * 3 + 2] = bz - lx * s + lz * c;
    }
    for (let i = 0; i < 6; i++, o += 3) {
      const k = TRI[i] * 3;
      pos[o] = Q[k]; pos[o + 1] = Q[k + 1]; pos[o + 2] = Q[k + 2];
      nrm[o] = wnx; nrm[o + 1] = wny; nrm[o + 2] = wnz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    }
  }
  out.n = o;
}

// ---------------------------------------------------------------- queries

/** World → building-local (x across, z deep). */
export function toLocal(b, x, z, out) {
  const dx = x - b.x, dz = z - b.z, c = Math.cos(b.rot), s = Math.sin(b.rot);
  out.x = dx * c - dz * s;
  out.z = dx * s + dz * c;
  return out;
}

/**
 * Height of a walkable part at building-local (lx, lz), or -Infinity.
 * Ramps interpolate along their length; slabs report their top surface.
 */
export function partSurface(p, lx, lz) {
  if (p.rz) return -Infinity;
  if (p.rx) {
    // Ramp along local z: footprint is its run (cos) in z, width hx in x.
    const run = p.hz * Math.cos(p.rx), rise = -p.hz * Math.sin(p.rx);
    if (Math.abs(lx - p.x) > p.hx || Math.abs(lz - p.z) > Math.abs(run)) return -Infinity;
    const t = (lz - p.z) / run;   // -1..1
    return p.y + t * rise + p.hy;
  }
  if (Math.abs(lx - p.x) > p.hx || Math.abs(lz - p.z) > p.hz) return -Infinity;
  return p.y + p.hy;
}

/**
 * Walk-through openings at ground level in building-local coordinates:
 * exterior doors (normal pointing out) and the doorways of the interior
 * partition. Navigation carves these so agents can path in and out.
 * @returns {{x: number, z: number, nx: number, nz: number, w: number}[]}
 */
export function buildingPortals(b) {
  const out = [];
  if (b.type === 'custom' || b.type === 'bridge') return out;
  const { w, d } = b;
  if (b.roof === 'open') { out.push({ x: 0.9, z: -5.4, nx: 0, nz: -1, w: 1 }); return out; }
  // MM1 deliberate breaches: holes blown through an outer wall are entries like the doors (field-ops.js).
  if (b.breaches) for (const br of b.breaches) out.push(br);
  for (const op of b.openings) {
    if (op.kind !== 'door' || op.floor !== 0) continue;
    if (op.side === 0) out.push({ x: op.u, z: d / 2, nx: 0, nz: 1, w: op.w });
    else if (op.side === 1) out.push({ x: op.u, z: -d / 2, nx: 0, nz: -1, w: op.w });
    else if (op.side === 2) out.push({ x: w / 2, z: op.u, nx: 1, nz: 0, w: op.w });
    else out.push({ x: -w / 2, z: op.u, nx: -1, nz: 0, w: op.w });
  }
  if (w * d > 70 && !NO_PARTITION.includes(b.type)) {
    const zc = d * 0.12, x0 = -w / 2 + T + 1.6, xg = x0 + 2.2;
    out.push({ x: xg - 0.675, z: zc, nx: 0, nz: 1, w: 1.35 }, { x: (-w / 2 + T + x0 - 0.25) / 2, z: zc, nx: 0, nz: 1, w: 1.35 });
  }
  return out;
}

/** Footprint radius (for spatial hashing). */
export function buildingRadius(b) { return Math.hypot(b.w, b.d) / 2 + 1; }
