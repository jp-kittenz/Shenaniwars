import { meter } from '../systems/frame-meter.js';
import { settle } from '../core/shape.ts';
import { hypot2, hypot3 } from '../core/math.js';
import * as THREE from 'three';
import { CONFIG, GROUP } from '../core/config.js';
import { groups } from '../systems/physics.js';
import { merge, box } from '../entities/models/kit.js';
import { BASES, baseToWorld, BASE } from '../world/layout.js';
import { SHIP_DEFS, SHIP_PAINT, shipsOfTeam } from './ship-defs.js';
import { buildShipModel, beam } from './ship-model.js';
import { stack, compact, drawLevel, levelAt } from '../world/mesh-lod.js';
import { resolveShipContacts } from './hull-contact.js';
import { seaHeight } from '../systems/water.js';
import { SHIPS } from './ship-hook.js';
import { berthFor, slipBerth, PIER, PIERS } from './harbour.js';
import { shipLighting } from './ship-lighting.js';
import { createFleetBatch } from './fleet-batch.js';
import { shipMountParts } from './ship-mounts.js';
import { Deck, deckY } from '../world/terrain.js';

/**
 * Naval vessels in the running game (non-respawnable).
 *
 *  - Handling: displacement hulls — slow to gather way, slow to answer the helm (the rudder only bites with way on, the
 *    turn rate lags by tens of seconds on the big ships), a tactical radius of several ship lengths. They heave, pitch
 *    and roll with the swell, less the bigger they are.
 *  - Sea routing: a 40 m depth grid of the sea with a clearance transform; each ship plans round the islands on it
 *    (A*), keeps its keel off the bottom and its hull off other ships.
 *  - Aboard: decks, ladders, rooms and doors are the generated layout (ship-model.js) moved with the ship; soldiers
 *    stand on them (Soldier groundAt → surface()), are held by the walls (pushOut()), and are carried with the ship
 *    between frames; aircraft and vehicles ride the flight deck / helicopter pads (dynamic terrain decks).
 *  - Damage: module based — hull sections flood when holed below the waterline (damage control slows and pumps it),
 *    fires burn and spread, the engine room, bridge, radar and magazines can be knocked out; a magazine that goes up
 *    breaks the ship's back (a blast at the magazine, a fast sinking) — only the men near the explosion die. Enough
 *    water and the ship founders: she settles, lists and goes down over minutes, time for the crew to take to the
 *    boats. A sunk ship never comes back.
 */

/** How far a dock ship rises when she deballasts alongside (her dock floor comes clear of the water). */
const BALLAST_RISE = 3.0;
/** How far a hull lying still may sway from its physics body before that is put right (m at the hull's ends). */
const STILL_TOL = 0.01;
// (the hull as one compound collider, among her pieces: `_piece`)
const SHELL = -1;
/** What a body is given to move by (`_placeBody`): plain numbers, one of each for all the ships. */
const _at = { x: 0.1, y: 0.1, z: 0.1 }, _turn = { x: 0.1, y: 0.1, z: 0.1, w: 0.1 };
/** Metres from the player beyond which a ship's helm and the swell under her are looked at every fourth step. */
const DISTANT = 400;
/** A vehicle or aircraft on the move this near a ship has her body follow her every step (m). */
const LOOSE_NEAR = 25;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _l = new THREE.Vector3(), _q2 = new THREE.Quaternion(), _ls = new THREE.Vector3(), _lv = { x: 0, y: 0, z: 0 }, _zero = { x: 0, y: 0, z: 0 };
const _dm = new THREE.Matrix4(), _dq = new THREE.Quaternion(), _dv = new THREE.Vector3(), _ds = new THREE.Vector3(), _dUp = new THREE.Vector3(0, 1, 0);
const CELL = 4;          // layout grid cell (m)
const STEP = 0.65;       // step-up height for walkers
const NAV = 40;          // sea routing grid (m)

/** Layout spatial index (built once per def). */
function indexLayout(L) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  const grow = (a, b, c, d) => { x0 = Math.min(x0, a); x1 = Math.max(x1, b); z0 = Math.min(z0, c); z1 = Math.max(z1, d); };
  for (const w of L.walk) grow(w.x0, w.x1, w.z0, w.z1);
  for (const w of L.walls) grow(Math.min(w.ax, w.bx), Math.max(w.ax, w.bx), Math.min(w.az, w.bz), Math.max(w.az, w.bz));
  x0 -= 2; z0 -= 2; x1 += 2; z1 += 2;
  const nx = Math.ceil((x1 - x0) / CELL), nz = Math.ceil((z1 - z0) / CELL);
  const W = new Array(nx * nz).fill(null), S = new Array(nx * nz).fill(null), D = new Array(nx * nz).fill(null);
  const put = (G, a, b, c, d, item) => {
    const ia = Math.max(0, Math.floor((a - x0) / CELL)), ib = Math.min(nx - 1, Math.floor((b - x0) / CELL));
    const ja = Math.max(0, Math.floor((c - z0) / CELL)), jb = Math.min(nz - 1, Math.floor((d - z0) / CELL));
    for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) { const k = j * nx + i; (G[k] || (G[k] = [])).push(item); }
  };
  for (const w of L.walk) put(W, w.x0, w.x1, w.z0, w.z1, w);
  for (const w of L.walls) put(S, Math.min(w.ax, w.bx) - w.t, Math.max(w.ax, w.bx) + w.t, Math.min(w.az, w.bz) - w.t, Math.max(w.az, w.bz) + w.t, w);
  // (door cells cover the reach of the interact prompt, 1.8 m round the doorway)
  L.doors.forEach((d, i) => { const hw = Math.max(d.w / 2 + 0.4, 1.8); put(D, d.x - hw, d.x + hw, d.z - hw, d.z + hw, i); });
  return { x0, z0, nx, nz, W, S, D, x1, z1 };
}
/** Edge of the bins that tell a walker which ships are near him (m). */
const WALK_BIN = 128;
const cellOf = (I, x, z) => {
  const i = Math.floor((x - I.x0) / CELL), j = Math.floor((z - I.z0) / CELL);
  return i < 0 || j < 0 || i >= I.nx || j >= I.nz ? -1 : j * I.nx + i;
};

function walkY(w, x, z) {
  if (x < w.x0 || x > w.x1 || z < w.z0 || z > w.z1) return -Infinity;
  return w.ax ? w.y0 + (w.y1 - w.y0) * ((x - w.x0) / (w.x1 - w.x0 || 1)) : w.y0 + (w.y1 - w.y0) * ((z - w.z0) / (w.z1 - w.z0 || 1));
}

/** Push (x, z) out of a segment wall; returns the corrected point or null. */
function pushSeg(w, x, z, r, out) {
  const dx = w.bx - w.ax, dz = w.bz - w.az, l2 = dx * dx + dz * dz || 1e-6;
  let t = ((x - w.ax) * dx + (z - w.az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const px = w.ax + dx * t, pz = w.az + dz * t, ex = x - px, ez = z - pz, d2 = ex * ex + ez * ez, R = r + w.t;
  if (d2 >= R * R) return false;
  const d = Math.sqrt(d2);
  if (d < 1e-5) { const l = Math.sqrt(l2); out.x = px - dz / l * R; out.z = pz + dx / l * R; return true; }
  out.x = px + ex / d * R; out.z = pz + ez / d * R;
  return true;
}

const _o = { x: 0, z: 0 }, _sv = new THREE.Vector3();
/** surface(): x, z, y asked, height found (handed over unboxed). A shut door as a wall (pushOut). */
const _sf = new Float64Array(4), _door = { ax: 0, az: 0, bx: 0, bz: 0, t: 0.05 };

// =====================================================================================================================

/** Length of (x, z): Math.hypot makes garbage at every call. */
const dist2 = (x, z) => Math.sqrt(x * x + z * z);

export class Ship {
  constructor(sys, def, x, z, yaw, id) {
    this.sys = sys; this.def = def; this.id = id; this.team = def.team; this.kind = 'ship';
    this.name = def.name; this.label = def.label;
    this.model = sys.models.get(def.model || def.key);
    this.L = this.model.layout; this.I = this.model.index;
    this.pos = new THREE.Vector3(x, 0, z);
    this.yaw = yaw; this.pitch = 0; this.roll = 0; this.heave = 0;
    this.speed = 0; this.yawRate = 0; this.throttle = 0; this.rudder = 0;
    this.vel = new THREE.Vector3();
    this.mat = new THREE.Matrix4(); this.inv = new THREE.Matrix4(); this.prev = new THREE.Matrix4(); this.frame0 = new THREE.Matrix4(); this.delta = new THREE.Matrix4(); this.dYaw = 0;
    this.alive = true;           // afloat and fighting
    this.sinking = 0;            // 0 afloat … 1 gone
    this.sunk = false;
    // (no hit points: she is lost only to flooding — holes below the waterline, compartment by compartment — or a
    // magazine going up; gunfire, fire and blast wreck her rooms and mounts. `tough` scales what one hit does.)
    this.tough = def.hp;
    const nS = def.sections || 6;
    this.flood = new Float32Array(nS); this.leak = new Float32Array(nS);
    this.fires = [];              // {x,y,z (local), t, size}
    this.modules = { engine: 1, bridge: 1, radar: 1, steering: 1, magazine: 1, aviation: 1 };
    this.order = { kind: 'moor', x, z, t: 0 };
    this.route = null; this.routeI = 0; this._replan = 0;
    this.doorOpen = new Float32Array(this.L.doors.length);
    this.doorWant = new Float32Array(this.L.doors.length);
    this.doorHold = new Float32Array(this.L.doors.length);
    this._doorDirty = true;
    this.radius = hypot2(def.L / 2, (def.flightDeck ? Math.max(def.flightDeck.port, def.flightDeck.stbd) : def.B)) + 4;
    this.docs = this.L.docs.map((d, i) => ({ ...d, i, taken: -1 }));
    this.abandon = false; this.abandonT = 0;
    this.lastHitBy = null; this.deathCause = '';
    this.mounts = [];            // filled by the weapons system
    this.decks = [];             // dynamic terrain decks (flight deck, pads)
    this.moored = true;
    /** The ship whose well deck she has just backed out of, until she is clear of her (no hull contact with her). */
    this.launchHost = null;
    // What the other systems keep on a ship, declared here so that all have the same shape (hidden class): added on the
    // fly, 34 ships had 31 shapes. Numbers start as NaN, which every use reads as it read the field being absent;
    // those whose absence is tested stay undefined.
    /** @type {any} her berth line */ this.berth = null; this.atBerth = false; /** @type {any} */ this.visual = undefined; this._doorMoved = undefined;
    /** @type {any} */ this.body = undefined; /** @type {any[]} */ this.colliders = undefined; this.shell = undefined; this.binX = NaN; this.binZ = NaN;
    this.crew = undefined; this.boatsLeft = undefined; this._posts = undefined; this.crewmen = undefined; this.sig = undefined; this.fireVeh = undefined;
    this.chaffUntil = NaN; this.wpnNext = NaN; this.ashmNext = NaN; this.track = undefined; this.fireMission = undefined; this.net = undefined; this.wing = undefined;
    this.home = undefined; this.task = undefined; this.leg = 0; this.leg2 = 0; this.op = undefined; this.taskUntil = NaN; this.station = undefined; this.foe = undefined;
    this._doorAt = undefined; this._doorMat = undefined; this.distant = undefined; this._crewFar = undefined; this._crewDt = NaN; this._crewDirty = undefined; this._crewGone = undefined;
    this._mustered = undefined; this._abandonAt = NaN; this.boatLoad = undefined; this._mSlot = undefined; this._aviators = undefined; this._avT = NaN; this.padVel = undefined; this.exposedUntil = NaN;
    this.tug = undefined; this.tugYaw = NaN; this.tugVx = NaN; this.tugVz = NaN; this.tvx = NaN; this.tvz = NaN; this.depart = undefined; this.shelled = undefined; this._sent = undefined; this._loose = undefined;
    this._clearT = NaN; this._fxT = NaN; this._swell = undefined; this._shoalTurn = 0; this.foilLift = NaN; this.listDir = undefined; this._magGone = undefined; this.respawnAt = undefined; this.respawns = undefined;
    this._outline = undefined; this._outlineYaw = NaN; this._outlineX = NaN; this._outlineZ = NaN;
    // (a gate and what goes through it; the small craft)
    this.gateCol = undefined; this.rampDeck = undefined; this.apron = undefined; this.ballast = NaN; this.gateT = NaN; this._gateShown = NaN; this._ballastShown = NaN; this.quayY = undefined; this.dockBusy = undefined;
    this.cargo = undefined; this.vcargo = undefined; this.stowedIn = undefined; this.stowSlot = undefined; this.rampWant = undefined; this.beached = undefined; this.lane = NaN; this._homing = undefined;
    this.backOff = undefined; this.backOffFrom = undefined; this._bp = undefined; this._top = undefined; this._lp = undefined; this._stages = undefined;
    this._updateMatrix();
    this.prev.copy(this.mat); this.frame0.copy(this.mat);
    settle(this, [
      'speed', 'throttle', '_clearT', 'yawRate', 'rudder', '_replan', 'chaffUntil', 'tvx', '_top', '_lp', 'ashmNext', 'listDir', 'sinking',
      'abandonT', 'tvz', 'respawnAt', 'backOff', 'respawns'
    ]);
  }

  /** Local → world (point). */
  toWorld(lx, ly, lz, out) { return out.set(lx, ly, lz).applyMatrix4(this.mat); }
  toLocal(x, y, z, out) { return out.set(x, y, z).applyMatrix4(this.inv); }
  get forwardX() { return Math.sin(this.yaw); }
  get forwardZ() { return Math.cos(this.yaw); }

  _updateMatrix() {
    _e.set(this.pitch, this.yaw, this.roll, 'YXZ');
    _q.setFromEuler(_e);
    this.mat.compose(_v.set(this.pos.x, this.heave, this.pos.z), _q, _s);
    this.inv.copy(this.mat).invert();
    this.pos.y = this.heave;
  }
}

/**
 * Simpler ships with distance (to her side, m; nearer through a scope): each version stays within a third of a pixel of
 * a 1080-line screen where it begins, and drops rails, wires and fittings thinner than that.
 */
const SHIP_FROM = [70, 180, 420, 1100], SHIP_LODS = [{ error: 0.03, small: 0.12 }, { error: 0.05, small: 0.4, thin: 0.08 }, { error: 0.12, small: 1, thin: 0.2 }, { error: 0.4, small: 2.5, thin: 0.5, mast: 6 }];
/** Mooring lines (9 cm) are drawn up to here (m). */
const LINES_TO = 260;

export class ShipSystem {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    const T = game.map.terrain;
    this.terrain = T;
    /** built models (one per def) */
    this.models = new Map();
    for (const def of Object.values(SHIP_DEFS)) {
      // (the respawnable craft of a class share one model)
      if (this.models.has(def.model || def.key)) continue;
      const m = buildShipModel(def);
      // hull walls: the waterline outline, so swimmers and boats meet the hull side
      this._hullWalls(def, m);
      m.index = indexLayout(m.layout);
      this.models.set(def.model || def.key, m);
    }
    this._navGrid();
    /** @type {Ship[]} */
    this.list = [];
    // pieces of hulls just switched off, and the step it was done in (`_switch`)
    /** @type {{ s: any, i: number, step: number }[]} */ this._off = [];
    let id = 0;
    for (let team = 0; team < 2; team++) {
      const placed = [], defs = shipsOfTeam(team);
      for (const def of defs) {
        // her berth alongside a pier of the side's harbour (else an anchorage off the base)
        const berth = def.small && (def.moor === 'slip' || def.moor === 'quay')
          ? slipBerth(def, T, (x, z) => this.clearAt(def.T, x, z) >= this._need(def)) : berthFor(def, defs);
        const at = berth || this._anchorage(def, team, placed);
        const s = new Ship(this, def, at.x, at.z, at.yaw, id++);
        s.berth = berth; s.atBerth = !!berth;
        placed.push(s);
        this.list.push(s);
      }
    }
    this._visuals();
    this._physics();
    this.walkBins = new Map();
    this._decks();
    this._gangways();
    this.stats = { sunk: [0, 0], hits: 0, floods: 0 };
    this._hit = null;
    this.time = 0;
    SHIPS.sys = this;
  }

  // ------------------------------------------------------------------------------------------------ build helpers

  _hullWalls(def, m) {
    const S = m.shape, L = m.layout, n = 40;
    for (const s of [1, -1]) {
      let last = null;
      for (let i = 0; i <= n; i++) {
        const t = i / n, z = -S.L / 2 + t * S.L, w = Math.max(0.2, S.wl(Math.min(1, t))) + 0.15;
        const p = [s * w, z];
        if (last) L.walls.push({ ax: last[0], az: last[1], bx: p[0], bz: p[1], y0: -def.T, y1: Math.min(def.D, 2.5) - 0.6, t: 0.2, hull: true });
        last = p;
      }
    }
    // (the ends of the hull: `end` 1 bow, -1 stern, so an open gate lets boats through)
    const w0 = S.wl(0) + 0.15, w1 = Math.max(0.35, S.wl(1) + 0.15), zs = -S.L / 2;
    L.walls.push({ ax: -w1, az: -zs, bx: w1, bz: -zs, end: 1, y0: -def.T, y1: def.D, t: 0.2, hull: true });
    L.walls.push({ ax: -w0, az: zs, bx: w0, bz: zs, end: -1, y0: -def.T, y1: 1.8, t: 0.2, hull: true });
  }

  /** Sea routing grid: depth at 40 m, a clearance (distance to shallow water) per depth class. */
  _navGrid() {
    const T = this.terrain, half = T.seaHalf, n = Math.ceil(2 * half / NAV);
    this.nav = { n, half, depth: new Float32Array(n * n), clear: new Float32Array(n * n) };
    const N = this.nav;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = -half + (i + 0.5) * NAV, z = -half + (j + 0.5) * NAV;
      let d = 1e9;
      for (const [ox, oz] of [[0, 0], [-15, -15], [15, -15], [-15, 15], [15, 15]]) d = Math.min(d, -T.baseHeight(x + ox, z + oz));
      N.depth[j * n + i] = d;
    }
    // the harbour basins (piers, berthed ships) are no sea room for routing: ships come and go along their berth lines
    // under the berthing manoeuvre; and the edge of the sea area is no thoroughfare
    for (const b of BASES) {
      const v0 = PIERS[0].v - 85, v1 = PIERS[PIERS.length - 1].v + 65, u0 = BASE.coast - PIER.len - 30;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = -half + (i + 0.5) * NAV, z = -half + (j + 0.5) * NAV;
        const u = (x - b.x) * b.inland, v = (z - b.z) * b.inland;
        if (u > u0 && u < BASE.coast + 60 && v > v0 && v < v1) N.depth[j * n + i] = 0;
      }
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (i < 2 || j < 2 || i >= n - 2 || j >= n - 2) N.depth[j * n + i] = 0;
  }

  /** Sea room (metres to water too shallow for draft T, or the harbour / edge) at a world point. */
  clearAt(T, x, z) {
    const N = this.nav, n = N.n, C = this._clearFor(T);
    const i = Math.floor((x + N.half) / NAV), j = Math.floor((z + N.half) / NAV);
    return i < 0 || j < 0 || i >= n || j >= n ? 0 : C[j * n + i];
  }

  /** The nearest point to (x, z) with at least `need` metres of sea room for draft T (null if none within ~2 km). */
  seaRoomNear(T, x, z, need) {
    const N = this.nav, n = N.n, C = this._clearFor(T);
    const gi = Math.floor((x + N.half) / NAV), gj = Math.floor((z + N.half) / NAV);
    for (let r = 0; r < 50; r++) {
      let best = -1, bd = 1e9;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const ii = gi + di, jj = gj + dj;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n || C[jj * n + ii] < need) continue;
        const d = di * di + dj * dj; if (d < bd) { bd = d; best = jj * n + ii; }
      }
      if (best >= 0) return { x: -N.half + ((best % n) + 0.5) * NAV, z: -N.half + (((best / n) | 0) + 0.5) * NAV };
    }
    return null;
  }

  /** Clearance grid for a draft (metres from water shallower than draft + 3), cached per draft. */
  _clearFor(T) {
    const key = Math.round(T);
    this._clr = this._clr || new Map();
    let c = this._clr.get(key);
    if (c) return c;
    const N = this.nav, n = N.n;
    c = new Float32Array(n * n).fill(1e6);
    for (let k = 0; k < n * n; k++) if (N.depth[k] < T + 3) c[k] = 0;
    // grassfire (8-neighbour, chamfer): down the grid from its west, north and the two corners between, then back up
    for (let pass = 0; pass < 2; pass++) {
      const s = pass === 0 ? 1 : -1, side = NAV, slant = 1.41 * NAV;
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const j = s > 0 ? b : n - 1 - b, i = s > 0 ? a : n - 1 - a, k = j * n + i;
        let m = c[k];
        if (m === 0) continue;
        if (a > 0) { const v = c[k - s] + side; if (v < m) m = Math.fround(v); }
        if (b > 0) {
          const up = k - s * n;
          let v = c[up] + side; if (v < m) m = Math.fround(v);
          if (a > 0) { v = c[up - s] + slant; if (v < m) m = Math.fround(v); }
          if (a < n - 1) { v = c[up + s] + slant; if (v < m) m = Math.fround(v); }
        }
        c[k] = m;
      }
    }
    this._clr.set(key, c);
    return c;
  }

  /** A* over the sea grid from (ax, az) to (bx, bz) for a ship; returns world points or null. */
  route(ship, bx, bz) {
    const N = this.nav, n = N.n, half = N.half, def = ship.def;
    const C = this._clearFor(def.T), need = def.small ? this._need(def) : Math.max(Math.max(def.B, def.flightDeck ? 50 : 0) * 0.5 + 25, def.L * 0.3 + 20);
    const cell = (x, z) => { const i = Math.max(0, Math.min(n - 1, Math.floor((x + half) / NAV))), j = Math.max(0, Math.min(n - 1, Math.floor((z + half) / NAV))); return j * n + i; };
    let s = cell(ship.pos.x, ship.pos.z), g = cell(bx, bz);
    // goal on a navigable cell nearby
    if (C[g] < need) { let best = -1, bd = 1e9; const gi = g % n, gj = (g / n) | 0; for (let r = 1; r < 12 && best < 0; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const ii = gi + di, jj = gj + dj; if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue; const k = jj * n + ii; if (C[k] >= need && di * di + dj * dj < bd) { bd = di * di + dj * dj; best = k; } } if (best < 0) return null; g = best; }
    const G = new Float32Array(n * n).fill(1e9), F = new Int32Array(n * n).fill(-1), closed = new Uint8Array(n * n);
    const h = (k) => hypot2((k % n) - (g % n), ((k / n) | 0) - ((g / n) | 0));
    // open set: a binary heap on f = g + 1.05 h (cells may sit in it more than once; stale entries are skipped)
    const hk = [], hf = [];
    const push = (k, f) => {
      let i = hk.length; hk.push(k); hf.push(f);
      while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; hk[i] = hk[p]; hf[i] = hf[p]; i = p; }
      hk[i] = k; hf[i] = f;
    };
    const pop = () => {
      const top = hk[0], lk = hk.pop(), lf = hf.pop();
      if (hk.length) {
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          if (l >= hk.length) break;
          const c = r < hk.length && hf[r] < hf[l] ? r : l;
          if (hf[c] >= lf) break;
          hk[i] = hk[c]; hf[i] = hf[c]; i = c;
        }
        hk[i] = lk; hf[i] = lf;
      }
      return top;
    };
    G[s] = 0; push(s, h(s) * 1.05);
    let iter = 0;
    while (hk.length && iter++ < 60000) {
      const k = pop();
      if (k === g) break;
      if (closed[k]) continue; closed[k] = 1;
      const i = k % n, j = (k / n) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
        const kk = jj * n + ii;
        if (closed[kk] || (C[kk] < need && kk !== s)) continue;
        const ng = G[k] + (di && dj ? 1.414 : 1) + (C[kk] < need * 2 ? 0.6 : 0);
        if (ng < G[kk]) { G[kk] = ng; F[kk] = k; push(kk, ng + h(kk) * 1.05); }
      }
    }
    if (F[g] < 0 && g !== s) return null;
    const pts = [];
    for (let k = g; k >= 0 && k !== s; k = F[k]) pts.push([-half + (k % n + 0.5) * NAV, -half + (((k / n) | 0) + 0.5) * NAV]);
    pts.reverse();
    // string-pull: drop points with a clear straight line
    const out = [];
    let a = [ship.pos.x, ship.pos.z];
    for (let i = 0; i < pts.length; i++) {
      const next = pts[i + 1];
      if (next && this._lineClear(a[0], a[1], next[0], next[1], C, need)) continue;
      out.push(pts[i]); a = pts[i];
    }
    if (!out.length || out[out.length - 1][0] !== bx) out.push([bx, bz]);
    return out;
  }

  _lineClear(ax, az, bx, bz, C, need) {
    const N = this.nav, n = N.n, half = N.half, d = dist2(bx - ax, bz - az), steps = Math.ceil(d / (NAV * 0.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const ii = Math.floor((x + half) / NAV), jj = Math.floor((z + half) / NAV);
      if (ii < 0 || jj < 0 || ii >= n || jj >= n || C[jj * n + ii] < need) return false;
    }
    return true;
  }

  /** Water depth (m) at a world point (sea routing grid resolution plus the exact terrain). */
  depthAt(x, z) { return -this.terrain.baseHeight(x, z); }

  /** Anchorage for a ship off its side's base: deep enough under the whole hull, clear of the others. */
  _anchorage(def, team, placed) {
    const b = BASES.find((q) => q.team === team) || BASES[team];
    const C = this._clearFor(def.T), need = Math.max(def.B, def.flightDeck ? 55 : 0) * 0.5 + 20;
    const N = this.nav, n = N.n, half = N.half;
    // along the coast (bow toward −v: south for the west base), stepping out to sea
    const coastYaw = team === 0 ? Math.PI : 0;
    let best = null, bs = 1e18;
    for (let u = BASE.coast - 140; u > BASE.coast - 700; u -= 30) {
      for (let v = -900; v <= 700; v += 30) {
        const p = baseToWorld(b, u, v);
        if (Math.abs(p.x) > half - def.L / 2 - 30 || Math.abs(p.z) > half - def.L / 2 - 30) continue;
        // hull footprint clear (bow, stern, both beams)
        let ok = true;
        for (const k of [-0.5, -0.25, 0, 0.25, 0.5]) {
          const x = p.x + Math.sin(coastYaw) * def.L * k, z = p.z + Math.cos(coastYaw) * def.L * k;
          const ii = Math.floor((x + half) / NAV), jj = Math.floor((z + half) / NAV);
          if (ii < 0 || jj < 0 || ii >= n || jj >= n || C[jj * n + ii] < need) { ok = false; break; }
        }
        if (!ok) continue;
        for (const o of placed) {
          // capsule distance between hull axes
          const dl = Math.abs((p.z - o.pos.z) * Math.cos(coastYaw) + (p.x - o.pos.x) * Math.sin(coastYaw)), dw = Math.abs((p.x - o.pos.x) * Math.cos(coastYaw) - (p.z - o.pos.z) * Math.sin(coastYaw));
          if (dl < (def.L + o.def.L) / 2 + 40 && dw < (o.radius > 100 || def.flightDeck ? 110 : 60)) { ok = false; break; }
        }
        if (!ok) continue;
        // near the base's harbour end, small ships nearer the coast
        const score = Math.abs(v + 260) * 1.0 + Math.abs(u - BASE.coast) * (def.L > 200 ? 0.5 : 1.6);
        if (score < bs) { bs = score; best = { x: p.x, z: p.z, yaw: coastYaw }; }
      }
    }
    if (!best) { const p = baseToWorld(b, BASE.coast - 500 - placed.length * 60, -200 + placed.length * 120); best = { x: p.x, z: p.z, yaw: coastYaw }; }
    return best;
  }

  // ------------------------------------------------------------------------------------------------ visuals

  _visuals() {
    const g = this.game, R = g.render;
    const stylize = this._stylize = R.stylize ? (m) => R.stylize(R.setupMaterial(m), 0.26, 0.55) : R.setupMaterial;
    this.material = stylize(new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.doorGeo = new THREE.BoxGeometry(1, 1, 1); this.doorGeo.translate(0.5, 0.5, 0);
    this.doorMat = stylize(new THREE.MeshLambertMaterial({ color: 0x7c868c }));
    // a classified folder (manila, a red band, a white label), lying flat: the documents raiders hunt for
    this.docGeo = merge([box(0.31, 0.018, 0.24, 0, 0.009, 0, 0xc9a85c), box(0.312, 0.02, 0.05, 0, 0.0095, -0.06, 0xb0302a), box(0.12, 0.02, 0.05, 0.06, 0.0095, 0.06, 0xece8dc)], 0, false);
    const geoCache = new Map(), mountGeo = new Map();
    const geos = (def) => {
      const mk = def.model || def.key;
      let c = geoCache.get(mk);
      if (c) return c;
      const m = this.models.get(mk);
      const prep = (list) => list.map((x) => { if (!x.attributes.normal) x.computeVertexNormals(); return x; });
      // (the generator's loose parts, some 120,000 geometries for the fleet, are used up here and let go: held for the match
      // they were 375 MB for every full collection to walk through. A second build makes them anew from the definition)
      const { ext, int, glass } = m.ext ? m : buildShipModel(def);
      m.ext = m.int = m.glass = null;
      c = {
        ext: stack(merge(prep(ext), 0, true), SHIP_LODS),
        int: int.length ? compact(merge(prep(int), 0, true)) : new THREE.BufferGeometry(),
        glass: glass.length ? stack(merge(prep(glass), 0, false), SHIP_LODS) : null,
      };
      if (int.length) c.int.computeBoundingBox();
      geoCache.set(mk, c);
      return c;
    };
    for (const s of this.list) {
      const G = geos(s.def);
      const root = new THREE.Group();
      root.matrixAutoUpdate = false;
      const lighting = shipLighting(s, R, stylize);
      const ext = drawLevel(new THREE.Mesh(G.ext.geo, lighting.hull), G.ext.ranges); ext.castShadow = true; ext.receiveShadow = true;
      const int = new THREE.Mesh(G.int, lighting.inside); int.receiveShadow = true; int.visible = false;
      root.add(ext, int);
      /** Meshes drawn simpler with distance (render). */
      const levels = [ext];
      if (G.glass) { const gl = drawLevel(new THREE.Mesh(G.glass.geo, lighting.glass), G.glass.ranges); gl.renderOrder = 2; root.add(gl); levels.push(gl); }
      const nd = s.L.doors.length;
      const doors = new THREE.InstancedMesh(this.doorGeo, this.doorMat, Math.max(1, nd));
      doors.count = nd; doors.frustumCulled = false;
      root.add(doors);
      // the folders: inside, so shown with the interior
      const docs = new THREE.InstancedMesh(this.docGeo, this.material, Math.max(1, s.docs.length));
      docs.count = s.docs.length; docs.frustumCulled = false; docs.visible = false;
      root.add(docs);
      s.visual = { root, ext, int, lighting, doors, docs, turrets: [], gate: null, levels, level: 0, half: null };
      if (!G.ext.geo.boundingBox) G.ext.geo.computeBoundingBox();
      s.visual.half = G.ext.geo.boundingBox;
      if (s.L.gate) {
        const Gt = s.L.gate, node = new THREE.Object3D();
        node.position.set(0, Gt.y, Gt.z);
        const gm = new THREE.Mesh(merge(Gt.geo.map((x) => { const c = x.clone(); if (!c.attributes.normal) c.computeVertexNormals(); return c; }), 0, false), this.material);
        gm.castShadow = true; node.add(gm); root.add(node);
        s.visual.gate = node;
      }
      // turrets (yaw / pitch nodes) for every trainable mount
      for (const mt of s.L.mounts) {
        if (mt.static) { s.visual.turrets.push(null); continue; }
        const tg = shipMountParts(mt.type, s.def.faction, SHIP_PAINT[s.def.faction]);
        const yawN = new THREE.Object3D(), pitchN = new THREE.Object3D();
        yawN.position.set(mt.x, mt.y, mt.z); yawN.rotation.y = mt.face || 0;
        pitchN.position.fromArray(tg.trunnion);
        const prep = (list) => list.map((x) => { if (!x.attributes.normal) x.computeVertexNormals(); return x; });
        // (one geometry for each kind of mount: before, every mount of every ship had its own)
        const mk = `${mt.type}:${s.def.faction}`;
        let mg = mountGeo.get(mk);
        if (!mg) mountGeo.set(mk, mg = { yaw: stack(merge(prep(tg.yaw), 0, true), SHIP_LODS), pitch: stack(merge(prep(tg.pitch), 0, true), SHIP_LODS) });
        const ym = drawLevel(new THREE.Mesh(mg.yaw.geo, this.material), mg.yaw.ranges), pm = drawLevel(new THREE.Mesh(mg.pitch.geo, this.material), mg.pitch.ranges);
        levels.push(ym, pm);
        ym.castShadow = pm.castShadow = true;
        yawN.add(ym); pitchN.add(pm); yawN.add(pitchN); root.add(yawN);
        s.visual.turrets.push({ yaw: yawN, pitch: pitchN, barrel: tg.barrel, trunnion: tg.trunnion });
      }
      g.render.scene.add(root);
      this._syncVisual(s);
      this._syncDoors(s);
      this._syncDocs(s);
    }
  }

  // ------------------------------------------------------------------------------------------------ harbour

  /**
   * Gangways (brows) and mooring lines of the berthed ships: a brow from the pier deck up (or down) to the landing on
   * the ship's pier side, swung out flat along the pier while she is away, lowered onto her when she is alongside
   * (a walkable dynamic deck then); head, stern and spring lines to the pier's bollards while she is berthed.
   */
  _gangways() {
    const g = this.game, T = this.terrain;
    this.gangways = [];
    for (const s of this.list) {
      const B = s.berth, brows = s.L.brows || [];
      if (!B || !brows.length) continue;
      // her pier side (local x sign): the pier's centre line relative to her centre, across her heading
      const px = B.x + B.lx * (B.pierV - B.v), pz = B.z + B.lz * (B.pierV - B.v);
      const lxw = Math.cos(s.yaw), lzw = -Math.sin(s.yaw);
      const side = ((px - B.x) * lxw + (pz - B.z) * lzw) > 0 ? 1 : -1;
      const br = brows.find((b) => b.side === side) || brows[0];
      s.toWorld(br.x, br.y, br.z, _v);
      const tx = _v.x, ty = _v.y, tz = _v.z;
      // the pier end: 1.6 m in from the pier edge facing her, landward along the pier far enough for a ≤ 0.32 slope
      const toPier = Math.sign(B.pierV - B.v), edgeV = B.pierV - toPier * (PIER.w / 2 - 1.6);
      const dl = Math.abs((tx - B.x) * B.lx + (tz - B.z) * B.lz - (edgeV - B.v));
      const qy = T.height(px, pz);
      const dy = ty - qy, da = Math.max(2.5, Math.sqrt(Math.max(0, (Math.abs(dy) / 0.32) ** 2 - dl * dl)));
      // the pier point: across to the edge line, then landward (−seaward) by da
      const ex = tx + B.lx * ((edgeV - B.v) - ((tx - B.x) * B.lx + (tz - B.z) * B.lz)), ez = tz + B.lz * ((edgeV - B.v) - ((tx - B.x) * B.lx + (tz - B.z) * B.lz));
      const bx = ex - B.sx * da, bz = ez - B.sz * da;
      const hx = tx - bx, hz = tz - bz, hlen = dist2(hx, hz), len = dist2(hlen, dy);
      const rot = Math.atan2(hx, hz), pitch = Math.atan2(dy, hlen);
      // the brow's mesh, built flat along +z from its hinge on the pier
      const P = [box(1.3, 0.08, len, 0, 0.04, len / 2, 0x8b9196)];
      for (let k = 0.3; k < len - 0.2; k += 0.4) P.push(box(1.2, 0.03, 0.05, 0, 0.095, k, 0x6d7478));
      for (const sd of [-1, 1]) {
        P.push(box(0.08, 0.25, len, sd * 0.68, 0.1, len / 2, 0x6d7478), box(0.05, 0.05, len, sd * 0.68, 1.12, len / 2, 0xc9c2b0), box(0.04, 0.04, len, sd * 0.68, 0.65, len / 2, 0xc9c2b0));
        for (let k = 0.2; k <= len; k += 1.5) P.push(box(0.05, 1.0, 0.05, sd * 0.68, 0.62, Math.min(len - 0.05, k), 0x9aa1a6));
      }
      P.push(box(1.5, 0.12, 0.6, 0, 0.06, len - 0.3, 0x2c2d2e), box(1.6, 0.05, 0.8, 0, 0.025, 0.4, 0xd8b23a));
      const brow = stack(merge(P, 0, false), SHIP_LODS.slice(0, 3)), inner = drawLevel(new THREE.Mesh(brow.geo, this.material), brow.ranges);
      inner.castShadow = true;
      inner.name = 'gangways';
      const hinge = new THREE.Group();
      hinge.position.set(bx, qy + 0.02, bz); hinge.add(inner);
      g.render.scene.add(hinge);
      // mooring lines: bow and stern lines out ahead / astern, two springs, to bollards on the pier edge
      const S = s.model.shape, L = [];
      const edgeV2 = B.pierV - toPier * (PIER.w / 2 - 0.8);
      for (const [t, along] of [[0.93, s.def.L * 0.62], [0.06, -s.def.L * 0.62], [0.62, -s.def.L * 0.18], [0.38, s.def.L * 0.18]]) {
        const lz = -S.L / 2 + t * S.L, lw = S.deckW(t) - 0.4, ly = Math.min(S.deckY(t), s.def.D) + 0.3;
        s.toWorld(side * lw, ly, lz, _v);
        const ax = _v.x, ay = _v.y, az = _v.z;
        const c = (ax - B.x) * B.sx + (az - B.z) * B.sz + along;
        const qx = B.x + B.sx * c + B.lx * (edgeV2 - B.v), qz = B.z + B.sz * c + B.lz * (edgeV2 - B.v);
        beam(L, [ax, ay, az], [qx, qy + 0.6, qz], 0.09, 0xcfc6a8);
        L.push(box(0.6, 0.6, 0.6, qx, qy + 0.3, qz, 0x2c2d2e));
      }
      const lines = new THREE.Mesh(merge(L, 0, false), this.material);
      lines.name = 'mooring lines';
      g.render.scene.add(lines);
      const deck = new Deck({ alive: false, group: 'gangway', x: (bx + tx) / 2, z: (bz + tz) / 2, c: Math.cos(rot), s: Math.sin(rot), hw: 0.62, hl: hlen / 2, y0: qy + 0.1, y1: ty, minX: 0, maxX: 0, minZ: 0, maxZ: 0 });
      const R = hlen / 2 + 1;
      deck.minX = deck.x - R; deck.maxX = deck.x + R; deck.minZ = deck.z - R; deck.maxZ = deck.z + R;
      T.decks.push(deck);
      // stowed: lying flat along the pier, swung landward about the hinge
      const stowYaw = Math.atan2(-B.sx, -B.sz);
      const gw = { ship: s, hinge, inner, lines, deck, t: s.atBerth ? 1 : 0, rot, pitch, stowYaw, dy, hlen, ty, rise: 0 };
      this.gangways.push(gw);
      this._poseGangway(gw);
    }
  }

  _poseGangway(gw) {
    // (a dock ship deballasted alongside stands higher: the brow tilts up with her)
    gw.rise = (gw.ship.ballast || 0) * BALLAST_RISE;
    gw.pitch = Math.atan2(gw.dy + gw.rise, gw.hlen); gw.deck.y1 = gw.ty + gw.rise;
    const e = gw.t * gw.t * (3 - 2 * gw.t);
    let dy = gw.rot - gw.stowYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    gw.hinge.rotation.set(0, gw.stowYaw + dy * e, 0);
    // (raised a little mid-swing, clear of the bollards)
    gw.inner.rotation.x = -(gw.pitch * e + Math.sin(Math.PI * e) * 0.12);
    gw.deck.alive = gw.t > 0.98 && gw.ship.atBerth && !gw.ship.sunk;
    gw.lines.visible = gw.ship.atBerth && !gw.ship.sunk && !gw.far;
  }

  _gangwayStep(dt) {
    for (const gw of this.gangways || []) {
      const want = gw.ship.atBerth && gw.ship.moored && !gw.ship.sunk ? 1 : 0;
      if (gw.t === want) { if (gw.deck.alive !== (want === 1 && gw.ship.atBerth) || gw.rise !== (gw.ship.ballast || 0) * BALLAST_RISE) this._poseGangway(gw); continue; }
      gw.t = want > gw.t ? Math.min(1, gw.t + dt / 9) : Math.max(0, gw.t - dt / 7);
      this._poseGangway(gw);
    }
  }

  /** Sends a ship home to her berth: to her turning point, swung round by tugs, astern up the line, made fast. */
  returnToBerth(s, speed = 0.8) {
    if (!s.alive || !s.berth) return;
    if (s.atBerth) return;
    s.order = { kind: 'berth', phase: 'transit', x: s.berth.ax, z: s.berth.az, speed, t: this.time };
    s.route = null; s._replan = 0; s.moored = false; s.depart = null;
  }

  /** Berthing manoeuvre (order.kind 'berth'): the tugs hold her on the line once she is at her turning point. */
  _berthing(s, o, dt) {
    const B = s.berth, def = s.def;
    if (o.phase === 'transit') {
      s.tug = false;
      this._steer(s, o, dt);
      const d = dist2(o.x - s.pos.x, o.z - s.pos.z);
      if (d < Math.max(def.small ? 25 : 70, def.L * 0.55) && Math.abs(s.speed) < (def.small ? 2.5 : 1.6)) o.phase = 'turn';
      return;
    }
    s.tug = true; s.rudder = 0;
    let err = B.yaw - s.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
    const along = (s.pos.x - B.x) * B.sx + (s.pos.z - B.z) * B.sz, across = (s.pos.x - B.x) * B.lx + (s.pos.z - B.z) * B.lz;
    if (o.phase === 'turn') {
      // stop, swing her round to the berth heading, and walk her over onto the berth line
      s.throttle = 0;
      s.tugYaw = Math.max(-0.02, Math.min(0.02, err * 0.06));
      const k = Math.max(-0.5, Math.min(0.5, -across * 0.03)), ka = Math.max(-0.5, Math.min(0.5, (B.reach - along) * 0.02));
      s.tugVx = B.lx * k + B.sx * ka; s.tugVz = B.lz * k + B.sz * ka;
      if (Math.abs(err) < 0.012 && Math.abs(s.yawRate) < 0.003 && Math.abs(across) < 4) o.phase = 'astern';
      return;
    }
    // astern up the line: slowing as she closes her berth, held on the line by the tugs (a slip craft goes in ahead,
    // her bow to the ramp)
    const want = (B.bowIn ? 1 : -1) * Math.min(2.4, 0.3 + Math.max(0, along) * 0.015);
    s.throttle = B.bowIn ? Math.min(0.3, want / Math.max(1, def.vmax)) : Math.max(-0.3, want / Math.max(1, def.vmax));
    s.tugYaw = Math.max(-0.01, Math.min(0.01, err * 0.08));
    const k = Math.max(-0.4, Math.min(0.4, -across * 0.06));
    s.tugVx = B.lx * k; s.tugVz = B.lz * k;
    if (along < 0.4) {
      s.speed = 0; s.throttle = 0; s.yawRate = 0; s.tug = false;
      s.pos.x = B.x; s.pos.z = B.z; s.yaw = B.yaw;
      s.order = { kind: 'moor', x: B.x, z: B.z, t: this.time };
      s.moored = true; s.atBerth = true;
    }
  }

  /** Folder instances: on their table or deck, turned a little each; a taken folder is gone. */
  _syncDocs(s) {
    const m = s.visual && s.visual.docs;
    if (!m) return;
    s.docs.forEach((d, i) => {
      _dq.setFromAxisAngle(_dUp, ((i * 2.399) % 6.283) - 3.14);
      _dv.set(d.x, d.y + 0.004, d.z); _ds.setScalar(d.taken >= 0 ? 0 : 1);
      m.setMatrixAt(i, _dm.compose(_dv, _dq, _ds));
    });
    m.instanceMatrix.needsUpdate = true;
  }

  _syncVisual(s) {
    const r = s.visual.root;
    r.matrix.copy(s.mat); r.matrixWorldNeedsUpdate = true;
  }

  _syncDoors(s) {
    const D = s.L.doors, im = s.visual.doors;
    for (let i = 0; i < D.length; i++) {
      const d = D[i], a = Math.atan2(d.uz, d.ux), open = s.doorOpen[i];
      // leaf hinged at (hx, hz), swinging up to 100° (outward for exterior doors)
      _e.set(0, -a + (d.ext ? -1 : 1) * open * 1.75, 0, 'YXZ');
      _q.setFromEuler(_e);
      _m.compose(_v.set(d.hx, d.y, d.hz), _q, _l.set(d.w - 0.04, d.h - 0.02, 0.06));
      im.setMatrixAt(i, _m);
    }
    im.instanceMatrix.needsUpdate = true;
    s._doorDirty = false; s._doorMoved = true;
  }

  // ------------------------------------------------------------------------------------------------ physics bodies

  _physics() {
    const ph = this.game.physics, R = ph.R, world = ph.world;
    for (const s of this.list) {
      const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(s.pos.x, s.heave, s.pos.z)
        .setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }));
      s.body = body;
      this._colliders(s);
    }
  }

  /** The hull's collision boxes (and the gate / bow ramp leaf) on her kinematic body. */
  _colliders(s) {
    s.colliders = [];
    for (let i = 0; i < s.L.colliders.length; i++) s.colliders.push(this._piece(s, i));
    if (s.L.gate) s.colliders.push(s.gateCol = this._piece(s, s.L.colliders.length));
    s.shell = null;
  }

  /** One solid piece of her: hull box `i`, the gate leaf after the last box, or all the boxes as one for SHELL. */
  _piece(s, i) {
    const ph = this.game.physics, R = ph.R, C = s.L.colliders, size = (c) => [Math.max(0.05, c.hx), Math.max(0.05, c.hy), Math.max(0.05, c.hz)];
    let desc, part = null;
    if (i === SHELL) {
      const still = { x: 0, y: 0, z: 0, w: 1 };
      desc = R.ColliderDesc.compound(C.map((c) => new R.Cuboid(...size(c))), C.map((c) => ({ x: c.x, y: c.y, z: c.z })), C.map(() => still));
    } else if (i < C.length) {
      part = C[i];
      desc = R.ColliderDesc.cuboid(...size(part)).setTranslation(part.x, part.y, part.z);
    } else {
      const Gt = s.L.gate;
      desc = R.ColliderDesc.cuboid(Gt.w / 2, Gt.len / 2, 0.25).setTranslation(0, Gt.y + Gt.len / 2, Gt.z + 0.2 * (Gt.dir || -1));
    }
    const col = ph.world.createCollider(desc.setCollisionGroups(groups(GROUP.WORLD, 0xffff)).setFriction(0.9), s.body);
    ph.userData.set(col.handle, { kind: 'ship', ref: s, part });
    return col;
  }

  /**
   * Switches one piece of her on or off. A piece that is off must not stay on her body: whenever the body moves, the
   * engine counts such a collider as one more removal, and any removal has it rebuild its whole search tree, all 46 000
   * colliders of the map, in every step (2-3 ms in place of 0.2). So once a step has been made with it off
   * (`_dropPieces`) a tiny loose collider, switched off too, takes its place in the world's list. The place is held
   * because the engine goes through what touches in the order of that list: with another order a helicopter standing on
   * her deck would settle a hair differently, and the battle would take another course.
   */
  _switch(s, i, on) {
    const col = i === SHELL ? s.shell : s.colliders[i];
    if (!on) {
      if (col.isEnabled()) { col.setEnabled(false); this._off.push({ s, i, step: this._step || 0 }); }
    } else if (col.parent()) col.setEnabled(true);
    else { this.game.physics.world.removeCollider(col, false); this._setPiece(s, i, this._piece(s, i)); }
  }

  _setPiece(s, i, col) {
    if (i === SHELL) { s.shell = col; return; }
    if (s.colliders[i] === s.gateCol) s.gateCol = col;
    s.colliders[i] = col;
  }

  _dropPieces() {
    const ph = this.game.physics, Q = this._off, now = this._step || 0; let n = 0;
    for (; n < Q.length && Q[n].step < now; n++) {
      const { s, i } = Q[n], col = i === SHELL ? s.shell : s.colliders[i];
      // (on again meanwhile, sunk, or gone already)
      if (!col || col.isEnabled() || !col.parent()) continue;
      ph.userData.delete(col.handle); ph.world.removeCollider(col, false);
      this._setPiece(s, i, ph.world.createCollider(ph.R.ColliderDesc.ball(0.05).setEnabled(false)));
    }
    if (n) Q.splice(0, n);
  }

  /**
   * All her boxes as one collider (the same boxes in one compound, so a shell, a sight line, a wheel or a hull meets the
   * same ship) once she has been under way for 3 s: a hundred-odd boxes moved every step, each looked up among the 46 000
   * colliders of the world, were half the physics step once the fleets had sailed. The gate stays a collider of its own.
   */
  _shell(s, on) {
    if (on === !!s.shelled) return;
    s.shelled = on; meter.swaps++;
    if (on && !s.shell) s.shell = this._piece(s, SHELL);
    else if (s.shell) this._switch(s, SHELL, on);
    // (aboard her mother's dock none of them are on: craft-ops.js)
    if (!s.stowedIn) for (let i = 0; i < s.L.colliders.length; i++) this._switch(s, i, !on);
  }

  /** Sea room a ship needs for routing (m). */
  _need(def) { return def.small ? Math.max(def.B * 0.5 + 14, def.L * 0.3 + 10) : Math.max(def.B * 0.5 + 25, def.L * 0.3 + 20); }

  // ------------------------------------------------------------------------------------------------ dynamic decks

  _decks() {
    const T = this.terrain;
    for (const s of this.list) {
      for (const d of s.L.decks) {
        const deck = new Deck({ alive: true, group: 'ship' + s.id, ship: s, kind: d.kind, lx: d.x0 !== undefined ? (d.x0 + d.x1) / 2 : 0, lz: (d.z0 + d.z1) / 2,
          hw: d.x0 !== undefined ? (d.x1 - d.x0) / 2 : d.hw, hl: (d.z1 - d.z0) / 2, ly0: d.y0 ?? d.y, ly1: d.y1 ?? d.y, x: 0, z: 0, c: 1, s: 0, y0: 0, y1: 0, minX: 0, maxX: 0, minZ: 0, maxZ: 0 });
        s.decks.push(deck); T.decks.push(deck);
      }
      const W = s.L.well, Gt = s.L.gate;
      if (W && Gt) {
        // the dock floor (vehicles), and the lowered gate as a ramp to the quay (its slope set by _gateStep)
        for (const kind of ['dock', 'ramp']) {
          const dir = Gt.dir || -1;
          const deck = new Deck({ alive: kind === 'dock', group: 'ship' + s.id, ship: s, kind, lx: 0, lz: kind === 'dock' ? (W.z0 + W.z1) / 2 + 0.2 * dir : Gt.z + 5 * dir, hw: kind === 'dock' && s.def.small ? (W.x1 - W.x0) / 2 - 0.2 : Gt.w / 2 - 0.4,
            hl: kind === 'dock' ? (W.z1 - W.z0) / 2 + 0.2 : 5, ly0: W.y, ly1: W.y, x: 0, z: 0, c: 1, s: 0, y0: 0, y1: 0, minX: 0, maxX: 0, minZ: 0, maxZ: 0 });
          s.decks.push(deck); T.decks.push(deck);
          if (kind === 'ramp') s.rampDeck = deck;
        }
        // a landing craft's ramp: a fillet where the toe meets the ground (a slip or a beach falls away from her ramp
        // at an angle: the wheels roll over a curve, not into a V), shaped by _gateStep
        if (s.def.small) {
          s.apron = [];
          for (let k = 0; k < 4; k++) {
            const a = new Deck({ alive: false, group: 'ship' + s.id, ship: s, kind: 'apron', lx: 0, lz: Gt.z, hw: Gt.w / 2 - 0.4, hl: 0.5, ly0: Gt.y, ly1: Gt.y, x: 0, z: 0, c: 1, s: 0, y0: 0, y1: 0, minX: 0, maxX: 0, minZ: 0, maxZ: 0 });
            s.apron.push(a); s.decks.push(a); T.decks.push(a);
          }
        }
      }
      for (const p of s.L.pads) {
        if (s.L.decks.some((d) => d.kind === 'flight' && p.z > d.z0 && p.z < d.z1)) continue;
        const deck = new Deck({ alive: true, group: 'ship' + s.id, ship: s, kind: 'pad', lx: p.x, lz: p.z, hw: 8, hl: 8, ly0: p.y, ly1: p.y, x: 0, z: 0, c: 1, s: 0, y0: 0, y1: 0, minX: 0, maxX: 0, minZ: 0, maxZ: 0 });
        s.decks.push(deck); T.decks.push(deck);
      }
      this._placeDecks(s);
    }
  }

  _placeDecks(s) {
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    const sp = Math.sin(s.pitch), crossSlope = Math.sin(s.roll) * Math.cos(s.pitch), bx = Math.floor(s.pos.x / WALK_BIN), bz = Math.floor(s.pos.z / WALK_BIN);
    if (bx !== s.binX || bz !== s.binZ) {
      s.binX = bx;
      s.binZ = bz;
      this.walkBinsDirty = true;
    }
    for (const d of s.decks) {
      s.toWorld(d.lx, (d.ly0 + d.ly1) / 2, d.lz, _v);
      const r = dist2(d.hw, d.hl) + 1;
      // (the deck's own slope plus the ship's pitch along it)
      // (positive pitch puts the bow down)
      const dp = sp * d.hl;
      d.crossSlope = crossSlope;
      d.x = _v.x; d.z = _v.z; d.c = c; d.s = sn;
      d.y0 = _v.y - (d.ly1 - d.ly0) / 2 + dp; d.y1 = _v.y + (d.ly1 - d.ly0) / 2 - dp;
      d.minX = d.x - r; d.maxX = d.x + r; d.minZ = d.z - r; d.maxZ = d.z + r;
      d.alive = s.sinking < 0.35 && ((d.kind !== 'ramp' && d.kind !== 'apron') || (s.gateT || 0) > 0.98 && (d.kind !== 'apron' || d.hl > 0.3));
    }
    this.terrain.deckEpoch++;
  }

  /** The ships a walker at (x, z) could be aboard or beside (from bins refilled when a ship changes bin), or undefined. */
  _walkersNear(x, z) {
    if (this.walkBinsDirty) this._fillWalkBins();
    return this.walkBins.get(Math.floor(z / WALK_BIN) * 1024 + Math.floor(x / WALK_BIN));
  }

  _fillWalkBins() {
    {
      for (const bin of this.walkBins.values()) bin.length = 0;
      for (let i = 0, ss = this.list; i < ss.length; i++) { const s = ss[i];
        const n = Math.ceil((s.radius + 3) / WALK_BIN);
        for (let j = s.binZ - n; j <= s.binZ + n; j++) {
          for (let k = s.binX - n; k <= s.binX + n; k++) {
            const key = j * 1024 + k;
            if (!this.walkBins.has(key)) this.walkBins.set(key, []);
            this.walkBins.get(key).push(s);
          }
        }
      }
      this.walkBinsDirty = false;
    }
  }

  // ------------------------------------------------------------------------------------------------ queries (walkers)

  /** The ship whose hull bounds hold (x, z) (null if none). */
  shipAt(x, z, margin = 0) {
    for (let i = 0; i < this.list.length; i++) {
      const s = this.list[i];
      if (s.sunk) continue;
      const dx = x - s.pos.x, dz = z - s.pos.z, r = s.radius + margin;
      if (dx * dx + dz * dz < r * r) return s;
    }
    return null;
  }

  /**
   * Highest ship walk surface at world (x, z) at most a step above height y; -Infinity if none. Sets `this._hit` to
   * the ship (or null).
   */
  surface(x, z, y) {
    this._hit = null;
    const near = this._walkersNear(x, z);
    if (!near) return -Infinity;
    _sf[0] = x; _sf[1] = z; _sf[2] = y;
    this._surface(near);
    return _sf[3];
  }

  _surface(near) {
    const x = _sf[0], z = _sf[1], y = _sf[2];
    let best = -Infinity;
    for (let i = 0; i < near.length; i++) {
      const s = near[i];
      if (s.sunk || s.stowedIn) continue;
      const dx = x - s.pos.x, dz = z - s.pos.z;
      if (dx * dx + dz * dz > s.radius * s.radius) continue;
      s.toLocal(x, y, z, _l);
      const k = cellOf(s.I, _l.x, _l.z);
      if (k < 0) continue;
      const W = s.I.W[k];
      if (!W) continue;
      let ly = -Infinity;
      for (let j = 0; j < W.length; j++) {
        const h = walkY(W[j], _l.x, _l.z);
        if (h > ly && h <= _l.y + STEP) ly = h;
      }
      if (ly === -Infinity) continue;
      s.toWorld(_l.x, ly, _l.z, _v);
      // a flooded deck of a sinking ship holds nobody up (he swims)
      if (s.sinking > 0 && _v.y < CONFIG.world.waterLevel - 1.0) continue;
      if (_v.y > best) { best = _v.y; this._hit = s; }
    }
    _sf[3] = best;
  }

  /** Highest walk surface of a ship at ship-local (lx, lz) at or below yMax; -Infinity if none. */
  localGround(s, lx, lz, yMax) {
    const k = cellOf(s.I, lx, lz);
    if (k < 0 || !s.I.W[k]) return -Infinity;
    let ly = -Infinity;
    for (const w of s.I.W[k]) { const h = walkY(w, lx, lz); if (h > ly && h <= yMax) ly = h; }
    return ly;
  }

  /** Pushes a walker at feet height pos.y out of ship walls and closed doors. */
  pushOut(pos, radius, swimming = false) {
    let moved = false;
    const near = this._walkersNear(pos.x, pos.z);
    if (!near) return false;
    for (let i = 0; i < near.length; i++) {
      const s = near[i];
      if (s.sunk || s.stowedIn) continue;
      const dx = pos.x - s.pos.x, dz = pos.z - s.pos.z;
      if (dx * dx + dz * dz > (s.radius + 2) * (s.radius + 2)) continue;
      s.toLocal(pos.x, pos.y, pos.z, _l);
      let lx = _l.x, lz = _l.z, hit = false;
      // a swimmer inside the underwater hull goes out by the nearest side or end (unless he is in an open well deck)
      const end = s.def.L * 0.5;
      if (swimming && _l.y < -0.12 && _l.y > -s.def.T - 1.7 && Math.abs(lz) < end && !s.sinking) {
        const wl = s.model.shape.wl(lz / s.def.L + 0.5), gate = s.L.gate;
        if (!(gate && s.gateT >= 0.5 && Math.abs(lx) < gate.w * 0.5 && (gate.dir || -1) * (lz - gate.z) > -s.def.L * 0.5) && Math.abs(lx) < wl) {
          if (end - Math.abs(lz) < wl - Math.abs(lx)) lz = Math.sign(lz || 1) * (end + radius + 0.21);
          else lx = Math.sign(lx || 1) * (wl + radius + 0.37);
          hit = true;
        }
      }
      const fy = _l.y;
      for (let pass = 0; pass < 2; pass++) {
        const k = cellOf(s.I, lx, lz);
        if (k < 0) break;
        const Sg = s.I.S[k];
        if (Sg) for (let j = 0; j < Sg.length; j++) {
          const w = Sg[j];
          // (the hull end under an open gate is open too)
          if (w.end && s.L.gate && w.end === (s.L.gate.dir || -1) && s.gateT >= 0.5 && Math.abs(lx) + radius < s.L.gate.w * 0.5) continue;
          if (w.y1 < fy + 0.45 || w.y0 > fy + 1.7) continue;
          if (pushSeg(w, lx, lz, radius, _o)) { lx = _o.x; lz = _o.z; hit = true; }
        }
        const Dg = s.I.D[k];
        if (Dg) for (let j = 0; j < Dg.length; j++) {
          const di = Dg[j], d = s.L.doors[di];
          if (s.doorOpen[di] > 0.6 || d.y > fy + 1.0 || d.y + d.h < fy + 0.45) continue;
          _door.ax = d.hx; _door.az = d.hz; _door.bx = d.hx + d.ux * d.w; _door.bz = d.hz + d.uz * d.w;
          if (pushSeg(_door, lx, lz, radius, _o)) { lx = _o.x; lz = _o.z; hit = true; }
        }
      }
      if (hit) { s.toWorld(lx, _l.y, lz, _v); pos.x = _v.x; pos.z = _v.z; moved = true; }
    }
    return moved;
  }

  /** Nearest door of any ship within `r` of a world point at feet height y: {ship, i, d}. */
  doorNear(x, y, z, r = 1.7) {
    let best = null, bd = r;
    for (const s of this.list) {
      if (s.sunk) continue;
      const dx = x - s.pos.x, dz = z - s.pos.z;
      if (dx * dx + dz * dz > (s.radius + 3) ** 2) continue;
      s.toLocal(x, y, z, _l);
      const k = cellOf(s.I, _l.x, _l.z);
      if (k < 0 || !s.I.D[k]) continue;
      for (const di of s.I.D[k]) {
        const d = s.L.doors[di];
        if (Math.abs(_l.y - d.y) > 1.2) continue;
        const dd = dist2(_l.x - d.x, _l.z - d.z);
        if (dd < bd) { bd = dd; best = { ship: s, i: di, d: dd }; }
      }
    }
    return best;
  }

  /** Opens (want 1) or closes (want 0) a door; `hold` seconds before it may swing shut by itself (bots). */
  setDoor(s, i, want, hold = 0) {
    s.doorWant[i] = want;
    s.doorHold[i] = hold;
  }

  /**
   * Player prompt aboard: a door within reach (OPEN / CLOSE), a classified folder (COLLECT), or a lifeboat station
   * of a sinking ship (LIFEBOAT). Returns {label, act} or null.
   */
  playerAction(s) {
    if (!s.alive || s.vehicle) return null;
    const doc = this.docNear(s);
    if (doc) return { label: 'COLLECT', act: 'doc', doc };
    if (this.game.shipCrew) { const b = this.game.shipCrew.boatNear(s); if (b) return { label: 'LIFEBOAT', act: 'boat', b }; }
    const d = this.doorNear(s.pos.x, s.pos.y, s.pos.z);
    if (d) return { label: d.ship.doorWant[d.i] > 0.5 ? 'CLOSE' : 'OPEN', act: 'door', d };
    return null;
  }

  doPlayerAction(s, a) {
    if (a.act === 'door') { const d = a.d; this.setDoor(d.ship, d.i, d.ship.doorWant[d.i] > 0.5 ? 0 : 1, 1e9); this.game.bus.emit('sound', 'clank', s.pos.x, s.pos.y, s.pos.z); }
    else if (a.act === 'doc') this.collectDoc(s, a.doc.ship, a.doc.i);
    else if (a.act === 'boat' && this.game.shipCrew) this.game.shipCrew.boardBoat(s, a.b);
  }

  /** An uncollected folder of an enemy ship within reach of a soldier. */
  docNear(sol, r = 1.8) {
    for (const s of this.list) {
      if (s.sunk || s.team === sol.team) continue;
      const dx = sol.pos.x - s.pos.x, dz = sol.pos.z - s.pos.z;
      if (dx * dx + dz * dz > s.radius * s.radius) continue;
      s.toLocal(sol.pos.x, sol.pos.y, sol.pos.z, _l);
      for (const d of s.docs) {
        if (d.taken >= 0) continue;
        if (Math.abs(_l.y - d.y) < 1.2 && dist2(_l.x - d.x, _l.z - d.z) < r) return { ship: s, i: d.i };
      }
    }
    return null;
  }

  collectDoc(sol, s, i) {
    const d = s.docs[i];
    if (!d || d.taken >= 0) return false;
    d.taken = sol.team;
    this._syncDocs(s);
    this.game.bus.emit('ship:doc', sol, s, i);
    return true;
  }

  // ------------------------------------------------------------------------------------------------ damage

  /** A projectile struck ship `s` at world (x, y, z): module damage, holing, fire. */
  onHit(s, def, dmg, shooter, x, y, z) {
    if (s.sunk || dmg <= 0 || (shooter && shooter.team === s.team)) return;
    // small arms barely scratch a warship; shells, rockets and missiles do the work
    const big = def.splash || dmg >= 120;
    const k = big ? 1 : dmg >= 40 ? 0.08 : 0.01;
    this._damage(s, dmg * k, shooter, x, y, z, big ? (def.splash || 2) : 0, def.name || '');
  }

  /** Blast (shell, missile, bomb) near ships. */
  blast(x, y, z, radius, damage, shooter, cause) {
    // a gun shell's blast is mostly spent on plating and upperworks; heavy warheads (missiles, bombs) go deep
    const mul = radius >= 14 ? 1 : 0.3;
    for (const s of this.list) {
      if (s.sunk || (shooter && shooter.team === s.team && cause !== 'MAGAZINE')) continue;
      const dx = x - s.pos.x, dz = z - s.pos.z;
      if (dx * dx + dz * dz > (s.radius + radius) ** 2) continue;
      s.toLocal(x, y, z, _l);
      // distance to the hull's bounding box in local space
      const S = s.model.shape, hw = (s.def.flightDeck ? Math.max(s.def.flightDeck.port, s.def.flightDeck.stbd) : S.B * 1.1);
      const ex = Math.max(0, Math.abs(_l.x) - hw), ez = Math.max(0, Math.abs(_l.z) - S.L / 2), ey = Math.max(0, _l.y - 40, -s.def.T - _l.y);
      const d = hypot3(ex, ey, ez);
      if (d > radius) continue;
      this._damage(s, damage * (1 - d / radius) * 0.8 * mul, shooter, x, y, z, radius, cause || 'BLAST');
    }
  }

  _damage(s, amount, shooter, x, y, z, splash, cause) {
    if (amount <= 0 || s.sunk) return;
    this.stats.hits++;
    if (shooter) s.lastHitBy = shooter;
    s.toLocal(x, y, z, _l);
    const L = s.L, nS = s.flood.length, T = s.tough;
    const sec = Math.max(0, Math.min(nS - 1, Math.floor((_l.z - s.model.zStern) / ((s.model.zBow - s.model.zStern) / nS))));
    // holed at or below the waterline: that compartment takes water (a heavy burst opens its neighbours a little
    // too; the watertight bulkheads hold the rest)
    if (splash > 0 && _l.y < 1.2) {
      const h = amount / T * (_l.y < -1 ? 1.2 : 0.7);
      s.leak[sec] += h;
      if (splash >= 10) { if (sec > 0) s.leak[sec - 1] += h * 0.25; if (sec < nS - 1) s.leak[sec + 1] += h * 0.25; }
      this.stats.floods++;
    }
    // crewmen near the burst are killed; a burst inside or on deck may start a fire
    if (splash > 0 && this.game.shipCrew) this.game.shipCrew.crewBlast(s, _l.x, _l.y, _l.z, Math.min(30, splash * 1.4));
    if (splash >= 2 && s.fires.length < 12 && Math.random() < 0.5) s.fires.push({ x: _l.x, y: Math.max(_l.y, -1), z: _l.z, size: Math.min(3, 0.6 + amount / 300), t: 0, room: -2 });
    // the rooms the burst reaches (a burst outside the hull is mostly stopped by the plating)
    const reach = splash * 0.3, outside = Math.abs(_l.x) > s.model.shape.B * 0.5 + 0.5 || _l.y > s.def.D + 0.5;
    for (const r of L.rooms) {
      if (_l.x < r.x0 - reach || _l.x > r.x1 + reach || _l.z < r.z0 - reach || _l.z > r.z1 + reach || _l.y < r.y - reach || _l.y > r.y + r.h + reach) continue;
      this._wreckRoom(s, r, amount / (T * (r.kind === 'magazine' ? 0.5 : 0.25)) * (outside ? 0.35 : 1), shooter);
    }
    // mounts close to the hit are disabled
    for (const m of s.mounts) if (m && dist2(m.lx - _l.x, m.lz - _l.z) < 3 + splash && Math.abs(m.ly - _l.y) < 4 + splash) m.hp = Math.max(0, m.hp - amount * 1.5);
    this.game.bus.emit('ship:hit', s, amount, shooter);
  }

  /** Damage k (0..1 of the module) to the system a room houses. */
  _wreckRoom(s, r, k, shooter) {
    const M = s.modules;
    k = Math.min(1, k);
    if (r.kind === 'engine') M.engine = Math.max(0, M.engine - k);
    else if (r.kind === 'bridge') { M.bridge = Math.max(0, M.bridge - k); M.steering = Math.max(0.2, M.steering - k * 0.5); }
    else if (r.kind === 'cic' || r.kind === 'radio') M.radar = Math.max(0, M.radar - k * 0.7);
    else if (r.kind === 'hangar') M.aviation = Math.max(0, M.aviation - k * 0.6);
    else if (r.kind === 'magazine') {
      M.magazine = Math.max(0, M.magazine - k);
      // a magazine set off: her back is broken
      if (M.magazine <= 0 && !s._magGone) this._magazine(s, r, shooter);
    }
  }

  /** How fit she is to fight (0..1): flooding, engines, bridge (for the naval AI). */
  condition(s) {
    let fl = 0; for (let i = 0; i < s.flood.length; i++) fl += s.flood[i];
    fl /= s.flood.length;
    return Math.max(0, Math.min(1 - fl * 2.5, s.modules.engine, 0.3 + s.modules.bridge * 0.7));
  }

  _magazine(s, r, shooter) {
    s._magGone = true;
    const cx = (r.x0 + r.x1) / 2, cy = r.y + 1.5, cz = (r.z0 + r.z1) / 2;
    s.toWorld(cx, cy, cz, _v);
    const g = this.game;
    // the blast kills those near it — not the whole crew
    if (g.combat) g.combat.blast(_v.x, _v.y, _v.z, 26, 900, shooter || null, 'MAGAZINE', true);
    for (let i = 0; i < s.flood.length; i++) s.leak[i] += Math.max(0, 1 - Math.abs(i - r.section) * 0.5) * 0.6;
    this._founder(s, 'MAGAZINE');
    g.bus.emit('notice', `${s.name.toUpperCase()} — MAGAZINE DETONATION`);
  }

  /** The ship is lost: she founders (sinks over minutes); abandon ship. */
  _founder(s, cause) {
    if (!s.alive) return;
    s.alive = false; s.deathCause = cause;
    s.abandon = true; s.abandonT = this.time;
    for (let i = 0; i < s.leak.length; i++) s.leak[i] = Math.max(s.leak[i], 0.05);
    // she goes down by one end and lists to one side (the worse-holed end and side if there is one)
    if (s.listDir === undefined) s.listDir = Math.random() < 0.5 ? -1 : 1;
    let worst = 0; for (let i = 1; i < s.leak.length; i++) if (s.leak[i] > s.leak[worst]) worst = i;
    if (s.leak[worst] <= 0.05) worst = Math.random() < 0.5 ? 0 : s.leak.length - 1;
    s.leak[worst] += 0.25;
    this.game.bus.emit('ship:lost', s, cause);
    this.game.bus.emit('notice', `${s.name.toUpperCase()} IS SINKING`);
  }

  // ------------------------------------------------------------------------------------------------ simulation

  /** Per frame, before the fixed steps: damage, flooding, fires, doors; the frame's start pose for carrying. */
  update(dt) {
    this.time += dt;
    const me = this.game.player && this.game.player.pos;
    for (let i = 0, ss = this.list; i < ss.length; i++) { const s = ss[i];
      if (s.sunk && s.respawnAt !== undefined && this.time >= s.respawnAt) this.respawn(s);
      if (s.sunk) continue;
      s.frame0.copy(s.mat);
      s.distant = !!me && !s.tug && !s.depart && s.order.kind !== 'berth' && (s.pos.x - me.x) ** 2 + (s.pos.z - me.z) ** 2 > (DISTANT + s.radius) ** 2;
      this._damageStep(s, dt);
      this._doors(s, dt);
    }
    this._gangwayStep(dt);
    for (let j = 0, shs = this.list; j < shs.length; j++) { const sh = shs[j]; if (sh.L.gate && !sh.sunk) this._gateStep(sh, dt); }
  }

  /**
   * A dock ship alongside: she deballasts (rises ~3 m, the dock drains), then her stern gate comes down onto the quay
   * as a ramp; before she sails the gate goes up and she ballasts down again. (Vehicles drive in and out over it.)
   */
  _gateStep(s, dt) {
    const Gt = s.L.gate, dir = Gt.dir || -1, craft = !!s.def.small;
    // (a landing craft's bow ramp comes down at her slip and wherever her coxswain beaches her: s.rampWant)
    // (at sea, launching the craft in her dock: the gate comes down and the dock floods — no deballasting: craft-ops)
    const flood = !craft && s.floodOut > this.time;
    const want = (craft ? s.rampWant || (s.atBerth && s.moored) : (s.atBerth && s.moored || s.dockBusy || flood)) && s.alive && !s.abandon ? 1 : 0;
    s.ballast = s.ballast || 0; s.gateT = s.gateT || 0;
    if (want) {
      if (s.ballast < 1 && !craft && !flood) s.ballast = Math.min(1, s.ballast + dt / 45);
      else if (s.gateT < 1) s.gateT = Math.min(1, s.gateT + dt / (craft ? 6 : 16));
    } else if (s.gateT > 0) s.gateT = Math.max(0, s.gateT - dt / (craft ? 6 : 14));
    else if (s.ballast > 0) s.ballast = Math.max(0, s.ballast - dt / 40);
    if (s.gateT === s._gateShown && s.ballast === s._ballastShown) return;
    s._gateShown = s.gateT; s._ballastShown = s.ballast;
    // the quay under the ramp's toe (sampled once she is in), the opening angle that rests the toe on it
    const hingeY = s.heave + Gt.y; // (the heave carries the rise)
    if (s.quayY === undefined || s.gateT === 0) {
      // (where the toe actually lands: on a sloping slip or beach that is short of the horizontal reach, lower down)
      let reach = Gt.len;
      for (let k = 0; k < 4; k++) {
        s.toWorld(0, 0, Gt.z + dir * (reach + 0.3), _v);
        s.quayY = this.terrain.baseHeight(_v.x, _v.z);
        const c0 = Math.max(-0.9, Math.min(0.9, (s.quayY + 0.08 - hingeY) / Gt.len));
        reach = Gt.len * Math.sqrt(1 - c0 * c0);
      }
    }
    const c = Math.max(-0.9, Math.min(0.9, (s.quayY + 0.08 - hingeY) / Gt.len));
    const aOpen = dir * Math.acos(c), e = s.gateT * s.gateT * (3 - 2 * s.gateT);
    if (s.visual && s.visual.gate) s.visual.gate.rotation.x = aOpen * e;
    if (s.gateCol) this._switch(s, s.L.colliders.length, s.gateT < 0.5);
    // the ramp deck along the lowered leaf
    const R = s.rampDeck;
    if (R) {
      const reach = Gt.len * Math.abs(Math.sin(aOpen));
      // (a landing craft's ramp runs on past its toe into the ground at the same slope: the deck is the higher of the
      // two, so wheels roll from the beach or the slip onto the leaf without a lip at the toe)
      const ext = craft ? 2.5 : 0, slope = reach > 0.1 ? Gt.len * c / reach : 0;
      R.lz = Gt.z + dir * (reach + ext) / 2; R.hl = (reach + ext) / 2 + 0.3;
      const toe = Gt.y + Gt.len * c + 0.15 + slope * ext;
      if (dir < 0) { R.ly0 = toe; R.ly1 = Gt.y + 0.15; } else { R.ly0 = Gt.y + 0.15; R.ly1 = toe; }
      if (s.apron && s.gateT >= 1) this._apron(s, reach, Gt.y + Gt.len * c + 0.15);
    }
  }

  /**
   * The fillet at a lowered craft ramp's toe: a quadratic curve from a point up the leaf, through the inside of the
   * angle the leaf makes with the ground at the toe, to a point on the ground ahead — four deck strips along it.
   * Craft-local; sampled from the ground once the ramp is down (she lies still on the slip or the beach then).
   */
  _apron(s, reach, toeY) {
    const Gt = s.L.gate, dir = Gt.dir || -1, T = this.terrain, d = 2.4, ahead = 3.2;
    const gy = (z) => { s.toWorld(0, 0, z, _v); return T.baseHeight(_v.x, _v.z) - s.heave; };
    const zt = Gt.z + dir * reach;
    // P0 on the leaf, V the toe (on the ground), P2 on the ground ahead
    const z0 = zt - dir * d, y0 = toeY + (Gt.y + 0.15 - toeY) * (d / Math.max(reach, d));
    const z2 = zt + dir * ahead, y2 = Math.max(gy(z2), toeY - 0.5) + 0.04, zv = zt, yv = Math.max(toeY, gy(zt) + 0.04);
    const P = (t) => [(1 - t) * (1 - t) * z0 + 2 * t * (1 - t) * zv + t * t * z2, (1 - t) * (1 - t) * y0 + 2 * t * (1 - t) * yv + t * t * y2];
    for (let k = 0; k < s.apron.length; k++) {
      const a = s.apron[k], [za, ya] = P(k / s.apron.length), [zb, yb] = P((k + 1) / s.apron.length);
      a.lz = (za + zb) / 2; a.hl = Math.abs(zb - za) / 2 + 0.05;
      // (ly0 is the deck's −z end)
      if (za < zb) { a.ly0 = ya; a.ly1 = yb; } else { a.ly0 = yb; a.ly1 = ya; }
    }
  }

  /** Fixed physics step: helm, engines, sea-keeping; the kinematic hull and its decks; vehicles parked aboard ride. */
  fixedUpdate(h) {
    if (this._off.length) this._dropPieces();
    // every hull steers and moves first, then those in contact are pushed apart, then they are placed
    for (const s of this.list) {
      if (s.sunk) continue;
      s.prev.copy(s.mat);
      if (s.stowedIn) continue;
      // (far from the player the helm is minded every fourth step, 15 times a second, the hulls taking turns)
      if (!s.distant) this._control(s, h);
      else if (((this._step || 0) + s.id) % 4 === 0) this._control(s, h * 4);
      this._dynamics(s, h);
    }
    resolveShipContacts(this.list, h);
    for (const s of this.list) if (!s.sunk && !s.stowedIn) s._updateMatrix();
    for (const s of this.list) {
      if (s.sunk) continue;
      if (s.stowedIn) {
        // a craft stowed in an amphibious ship's well deck rides in her, keel on the dock floor (craft-ops.js)
        // (after her mother has moved this step)
        const H = s.stowedIn, o = s.stowSlot;
        H.toWorld(o.x, o.y + s.def.T, o.z, _sv);
        s.pos.x = _sv.x; s.pos.z = _sv.z; s.heave = _sv.y; s.yaw = H.yaw; s.pitch = H.pitch; s.roll = H.roll; s.speed = H.speed;
        s._updateMatrix();
      }
      this._placeDecks(s);
      if (s.body) this._placeBody(s);
    }
    this._step = (this._step || 0) + 1;
    this._carryVehicles();
  }

  /**
   * Her body for the physics step. Under way it follows her every step. Lying still (moored, stowed, holding) she only
   * sways by a fraction of a millimetre a step, and while nothing is loose on or against her the body rests: it is put
   * right when some corner of the hull has swayed more than STILL_TOL from it, and sleeps in between — a kinematic body
   * is otherwise worked on every step with all its boxes, whether it gets a new pose or not.
   * The boxes stay as they are: shells, sight lines and hulls meet the same ship.
   */
  _placeBody(s) {
    const b = s.body, W = s._sent || (s._sent = { x: NaN, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 });
    if (s.id % 6 === (this._step || 0) % 6) {
      this._looseBy(s);
      // (once she is one collider she stays so: changing over costs more than a step of either)
      if (!s.alive || s.stowedIn) { s._clearT = 0; this._shell(s, false); }
      else if (s.speed === 0) s._clearT = 0;
      else if ((s._clearT = (s._clearT || 0) + 0.1) > 3) this._shell(s, true);
    }
    const lying = !s._loose && s.speed === 0 && s.sinking === 0 && !s.tug && Math.abs(s.yawRate) < 1e-3;
    if (lying) {
      const D = s.def, off = Math.abs(s.pos.x - W.x) + Math.abs(s.heave - W.y) + Math.abs(s.pos.z - W.z)
        + (Math.abs(s.pitch - W.pitch) + Math.abs(s.yaw - W.yaw)) * D.L * 0.5 + Math.abs(s.roll - W.roll) * (D.D + D.T);
      if (off < STILL_TOL) { if (!b.isSleeping()) b.sleep(); return; }
    }
    W.x = s.pos.x; W.y = s.heave; W.z = s.pos.z; W.pitch = s.pitch; W.yaw = s.yaw; W.roll = s.roll;
    _q.setFromEuler(_e.set(s.pitch, s.yaw, s.roll, 'YXZ'));
    const p = _at, q = _turn;
    p.x = s.pos.x; p.y = s.heave; p.z = s.pos.z; q.x = _q.x; q.y = _q.y; q.z = _q.z; q.w = _q.w;
    // (put right without a velocity: a centimetre made good in one step would read as 0.6 m/s to whatever touches her)
    if (lying) { b.setTranslation(p, false); b.setRotation(q, false); return; }
    if (b.isSleeping()) b.wakeUp();
    b.setNextKinematicTranslation(p); b.setNextKinematicRotation(q);
  }

  /**
   * Vehicles, aircraft and boats neither lashed down nor asleep: on, over or right beside her (`_loose`).
   */
  _looseBy(s) {
    s._loose = false;
    const list = this.game.vehicles ? this.game.vehicles.list : [], D = s.def, hx = s.radius - D.L / 2 + D.B, hz = D.L / 2;
    for (let i = 0; i < list.length; i++) {
      const v = list[i], dx = v.pos.x - s.pos.x, dz = v.pos.z - s.pos.z, r = s.radius + LOOSE_NEAR;
      if (dx > r || dx < -r || dz > r || dz < -r || v._lash || !v.body || !v.enabled || v.body.isSleeping()) continue;
      s.toLocal(v.pos.x, v.pos.y, v.pos.z, _l);
      const ax = Math.abs(_l.x) - hx, az = Math.abs(_l.z) - hz, up = _l.y - D.D;
      if (ax < LOOSE_NEAR && az < LOOSE_NEAR && up < 60) { s._loose = true; return; }
    }
  }

  /** After the fixed steps, before the soldiers move: those aboard ride with the ship's motion over the frame. */
  carry() {
    for (const s of this.list) {
      if (s.sunk) continue;
      s.delta.multiplyMatrices(s.mat, _m.copy(s.frame0).invert());
      const e0 = s.frame0.elements;
      s.dYaw = s.yaw - Math.atan2(e0[8], e0[10]);
      s.dYaw = Math.atan2(Math.sin(s.dYaw), Math.cos(s.dYaw));
    }
    const so = this.game.soldiers;
    for (let i = 0; i < so.length; i++) {
      const u = so[i], s = u.ship;
      if (!s || !u.alive || u.vehicle) continue;
      if (s.sunk) { u.ship = null; continue; }
      u.pos.applyMatrix4(s.delta);
      u.yaw += s.dYaw;
    }
  }

  _carryVehicles() {
    const list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || !v.body) { v._lash = null; continue; }
      v._carried = false;
      // lashed down: an unmanned aircraft or vehicle at rest on her deck is chained to it, and rides exactly with the
      // deck's motion (heave, pitch, roll and turns) until someone takes it over, a tow comes, or she goes down
      const Ls = v._lash;
      if (Ls) {
        const s = Ls.s;
        if ((v.occupied && !v.chained) || v._towed || s.sunk || s.sinking >= 0.35 || v.navLaunch || v.deckTaxi) { v._lash = null; v.body.wakeUp(); }
        else { this._lashStep(v, s, Ls.m); continue; }
      }
      // (whether one not lashed has come to rest on a deck: each is looked at every third step)
      if ((i + this._step) % 3 || !this._walkersNear(v.pos.x, v.pos.z)?.length) continue;
      const s = this._deckShip(v);
      if (!s) continue;
      const lv = v.body.linvel();
      if ((!v.occupied || v.chained) && !v._towed && !v.navLaunch && !v.deckTaxi && s.sinking < 0.35) {
        const rx = v.pos.x - s.pos.x, rz = v.pos.z - s.pos.z;
        const gx = s.vel.x + s.yawRate * rz, gz = s.vel.z - s.yawRate * rx;
        if (Math.abs(lv.x - gx) + Math.abs(lv.z - gz) + Math.abs(lv.y) < 0.5) {
          const t = v.body.translation(), r = v.body.rotation();
          const m = (v._lashM || (v._lashM = new THREE.Matrix4()));
          m.compose(_l.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _s).premultiply(_m.copy(s.mat).invert());
          v._lash = { s, m };
          this._lashStep(v, s, m);
          continue;
        }
      }
      // Not lashed: on its wheels the tyres grip the moving deck (vehicle.stepWheels), on its hull or skids the deck's
      // contact drags it; either way it has her way already. (Moving it with her as well — the old carry — doubled
      // that whenever it bounced off its wheels for a step, and threw taxiing aircraft forward along the deck.)
    }
  }

  /** A lashed vehicle's pose from the deck (no wheel work: vehicle.stepWheels skips it). */
  _lashStep(v, s, m) {
    _m.multiplyMatrices(s.mat, m).decompose(_l, _q, _ls);
    // (kept awake at the deck's velocity: a sleeping body reads still, and the crash check took the difference from
    // her way for an impact)
    const b = v.body;
    b.setTranslation(_l, true); b.setRotation(_q, true);
    const rx = _l.x - s.pos.x, rz = _l.z - s.pos.z;
    _lv.x = s.vel.x + s.yawRate * rz; _lv.y = 0; _lv.z = s.vel.z - s.yawRate * rx;
    b.setLinvel(_lv, true); b.setAngvel(_zero, true);
    v._lastVel.set(_lv.x, 0, _lv.z);
    v.grounded = v.def.wheels ? v.def.wheels.length : 1;
  }

  /** Presentation (after the camera has moved). */
  render(dt, cam) {
    // (through a scope a ship is as large as one that much nearer)
    const R = this.game.render, zoom = Math.max(1, Math.tan(R.baseFov * Math.PI / 360) / Math.tan(R.camera.fov * Math.PI / 360));
    for (let i = 0, gws = this.gangways || []; i < gws.length; i++) { const gw = gws[i];
      const d = hypot3(gw.deck.x - cam.x, gw.deck.y0 - cam.y, gw.deck.z - cam.z) / zoom;
      const far = d > LINES_TO * (gw.far ? 0.9 : 1), U = gw.inner.userData;
      if (far !== !!gw.far) { gw.far = far; gw.lines.visible = !far && gw.ship.atBerth && !gw.ship.sunk; }
      U.level = levelAt(d, SHIP_FROM, U.level);
    }
    for (let j = 0, ss = this.list; j < ss.length; j++) { const s = ss[j];
      if (s.sunk) { if (s.visual.root.visible) s.visual.root.visible = false; continue; }
      this._syncVisual(s);
      if (s._doorDirty) this._syncDoors(s);
      s.toLocal(cam.x, cam.y, cam.z, _l);
      const V = s.visual, h = V.half, level = levelAt(hypot3(Math.max(0, h.min.x - _l.x, _l.x - h.max.x), Math.max(0, h.min.y - _l.y, _l.y - h.max.y), Math.max(0, h.min.z - _l.z, _l.z - h.max.z)) / zoom, SHIP_FROM, V.level);
      if (level !== V.level) { V.level = level; for (let k = 0, ms = V.levels; k < ms.length; k++) { const m = ms[k]; m.userData.level = level; } V.doors.visible = level < 4; }
      // interior geometry near the camera only
      const box = s.visual.int.geometry.boundingBox, near = !!box && box.distanceToPoint(_l) < (s.visual.int.visible ? 44 : 40);
      if (s.visual.int.visible !== near) { s.visual.int.visible = near; s.visual.docs.visible = near; }
      this._fx(s, dt, cam);
    }
    if (this.fleet) this.fleet.render();
  }

  /** Behind the loading screen, when the crews' boats are aboard as well: all ships into shared batches (fleet-batch.js). */
  batchParts() { this.fleet = createFleetBatch(this, this._stylize); }

  _control(s, dt) {
    // orders → throttle / rudder (the naval AI and moorings set s.order; a dead bridge or engine room limits them)
    const o = s.order;
    if (!s.alive) { s.throttle = Math.max(0, s.throttle - dt * 0.05); s.rudder *= 0.99; return; }
    if (s.backOff && this.time < s.backOff) { s.throttle = this.time < (s.backOffFrom || 0) ? 0 : -0.4; s.rudder = 0; s.tug = false; return; }
    if (o.kind === 'moor' || o.kind === 'hold') { s.throttle = 0; s.rudder = 0; s.tug = false; return; }
    if (o.kind === 'berth') { this._berthing(s, o, dt); return; }
    s.tug = false;
    // leaving her berth: the brow comes in first, then straight out along the berth line past the pier heads
    if (s.depart) {
      const B = s.berth, D = s.depart;
      if (this.time < D.at || (s.gateT || 0) > 0 || (s.ballast || 0) > 0.05) { s.throttle = 0; s.rudder = 0; return; }
      const along = (s.pos.x - B.x) * B.sx + (s.pos.z - B.z) * B.sz, across = (s.pos.x - B.x) * B.lx + (s.pos.z - B.z) * B.lz;
      // (a small craft only needs to be clear of the slip mouth before she turns and goes on under her own power)
      const clear = s.def.small && B.bowIn ? Math.min(B.reach - s.def.L * 0.2, s.def.L * 1.5 + 30) : B.reach - s.def.L * 0.2;
      if (along > clear) {
        // out of the slip stern first: a small craft swings round to seaward on the spot before going ahead (her bow
        // still pointing at the ramp would read as shoal water ahead and kill her way)
        let e2 = B.yaw + Math.PI - s.yaw; e2 = Math.atan2(Math.sin(e2), Math.cos(e2));
        if (s.def.small && B.bowIn && Math.abs(e2) > 0.2) {
          s.tug = true; s.throttle = 0; s.rudder = 0;
          s.tugYaw = Math.sign(e2) * Math.min(0.35, 0.1 + Math.abs(e2) * 0.3);
          s.tugVx = B.sx * 0.8; s.tugVz = B.sz * 0.8;
          return;
        }
        s.depart = null; s.tug = false;
      }
      else if (B.bowIn) {
        // out of the slip astern, the tugs (her own engines astern, in effect) holding her on its line
        let err = B.yaw - s.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
        s.tug = true; s.throttle = 0; s.rudder = 0;
        s.tugYaw = Math.max(-0.02, Math.min(0.02, err * 0.08));
        const k = Math.max(-0.5, Math.min(0.5, -across * 0.06)), sp = s.def.small ? Math.min(4, 1.6 + Math.max(0, along) * 0.05) : Math.min(2.6, 0.8 + along * 0.02);
        s.tugVx = B.sx * sp + B.lx * k; s.tugVz = B.sz * sp + B.lz * k;
        return;
      } else {
        // hold the line (a little rudder against any drift), easy ahead
        const want = B.yaw + Math.max(-0.08, Math.min(0.08, -across * 0.01 * (B.lx * Math.cos(B.yaw) - B.lz * Math.sin(B.yaw) > 0 ? 1 : -1)));
        let err = want - s.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
        s.rudder = Math.max(-1, Math.min(1, err * 4 - s.yawRate * 20));
        s.throttle = 0.35;
        return;
      }
    }
    this._steer(s, o, dt);
  }

  /** Route following toward order point (o.x, o.z) at o.speed: A* legs, easing in to the goal, shoals and traffic. */
  _steer(s, o, dt) {
    if ((s._replan -= dt) <= 0 || !s.route) {
      s._replan = 20;
      const r = this.route(s, o.x, o.z);
      if (r) { s.route = r; s.routeI = 0; }
      else {
        // no way from here (she has strayed into shoal water, or the goal is on it): out to the nearest sea room
        // first, then try again
        const need = s.def.L * 0.3 + 30, e = this.seaRoomNear(s.def.T, s.pos.x, s.pos.z, need);
        s.route = e ? [[e.x, e.z]] : null; s.routeI = 0; s._replan = 8;
      }
    }
    if (!s.route || !s.route.length) { s.throttle = 0; return; }
    let p = s.route[Math.min(s.routeI, s.route.length - 1)];
    const dist = dist2(p[0] - s.pos.x, p[1] - s.pos.z);
    const last = s.routeI >= s.route.length - 1;
    if (!last && dist < Math.max(120, s.def.turnR * 0.5)) { s.routeI++; p = s.route[s.routeI]; }
    const want = Math.atan2(p[0] - s.pos.x, p[1] - s.pos.z);
    let err = want - s.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
    s.rudder = Math.max(-1, Math.min(1, err * 2.2 - s.yawRate * s.def.turnR / Math.max(2, s.def.vmax) * 0.9));
    const goalD = dist2(o.x - s.pos.x, o.z - s.pos.z);
    let thr = o.speed ?? 1;
    // slow for a hard turn, and ease in to the goal (a big ship carries her way a long time)
    thr *= 1 - Math.min(0.35, Math.abs(err) * 0.3);
    const stopD = s.speed * s.speed / (2 * s.def.acc * 0.7) + s.def.L * 0.4;
    if (last && goalD < stopD) thr = Math.min(thr, Math.max(0, (goalD - s.def.L * 0.3) / stopD));
    if (o.beach && last) thr = Math.max(thr, s.beached ? 0 : 0.25);
    else if (last && goalD < s.def.L * 0.6) { thr = 0; if (o.kind === 'goto') o.kind = 'hold'; }
    // keel clearance ahead: shallow water — hard over and slow
    const look = s.def.L * 0.5 + Math.max(0, s.speed) * (s.def.small ? 6 : 15);
    const ax = s.pos.x + Math.sin(s.yaw) * look, az = s.pos.z + Math.cos(s.yaw) * look;
    // (a craft running in to beach herself means to take the ground: no shoal avoidance on the final run)
    if (o.beach && last) { /* the run in: _dynamics grounds her */ }
    else if (this.depthAt(ax, az) < s.def.T + 1) {
      // shoaling ahead: hard over and slow; with no way on to turn, go astern (the stern swings the other way)
      const turn = s._shoalTurn || (s._shoalTurn = err >= 0 ? 1 : -1);
      if (s.speed > 1.2) { thr = Math.min(thr, 0.15); s.rudder = turn; } else { thr = -0.25; s.rudder = -turn; s._replan = Math.min(s._replan, 4); }
    } else s._shoalTurn = 0;
    // other ships ahead
    for (const o2 of this.list) {
      if (o2 === s || o2.sunk) continue;
      const rx = o2.pos.x - s.pos.x, rz = o2.pos.z - s.pos.z, d = dist2(rx, rz);
      const lim = (s.def.L + o2.def.L) * 0.5 + (s.def.small ? 12 : 60);
      if (d > lim + s.speed * 30) continue;
      const ahead = (rx * Math.sin(s.yaw) + rz * Math.cos(s.yaw)) / (d || 1);
      // (close aboard: keep a little way on so the rudder bites and she swings clear; never a dead stop bow to bow)
      if (ahead > 0.3) { thr = Math.min(thr, d < lim * 0.55 ? 0.12 : 0.35); const side = rx * Math.cos(s.yaw) - rz * Math.sin(s.yaw); s.rudder = side > 0 ? -1 : 1; }
    }
    s.throttle = thr;
  }

  _dynamics(s, dt) {
    const def = s.def;
    const engine = s.alive ? 0.25 + 0.75 * s.modules.engine : 0;
    const flooded = this._floodFrac(s);
    const vmax = def.vmax * engine * (1 - flooded * 0.7);
    const target = s.throttle * vmax;
    const acc = def.acc * (Math.abs(target) > Math.abs(s.speed) && target * s.speed >= 0 ? 1 : 1.6);
    s.speed += Math.max(-acc * dt, Math.min(acc * dt, target - s.speed));
    if (s.speed < 0.005 && target === 0) s.speed = 0;
    // yaw rate: the rudder's command (needs way on) followed with the hull's lag
    const steer = s.modules.steering;
    // (the rudder bites with way on; at low speed the bow thruster turns her a little on the spot)
    const cmd = s.tug ? s.tugYaw || 0 : s.rudder * steer * (s.speed / def.turnR + 0.01 * Math.max(0, 1 - Math.abs(s.speed) / 3) * (s.speed < -0.2 ? -1 : 1));
    const tau = s.tug ? 6 : 3 + def.L / 40;
    s.yawRate += (cmd - s.yawRate) * Math.min(1, dt / tau);
    if (s.moored && s.atBerth) { s.yawRate = 0; s.speed = 0; }
    s.yaw += s.yawRate * dt;
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
    s.vel.set(fx * s.speed, 0, fz * s.speed);
    // (tugs push her bodily: sideways onto the berth line, along it at the turning point)
    if (s.tug) { s.tvx = (s.tvx || 0) + ((s.tugVx || 0) - (s.tvx || 0)) * Math.min(1, dt / 5); s.tvz = (s.tvz || 0) + ((s.tugVz || 0) - (s.tvz || 0)) * Math.min(1, dt / 5); s.vel.x += s.tvx; s.vel.z += s.tvz; }
    else s.tvx = s.tvz = 0;
    s.pos.x += s.vel.x * dt; s.pos.z += s.vel.z * dt;
    const lim = this.terrain.seaHalf - def.L / 2 - 10;
    // (at the edge of the sea area she is held, and loses her way: her velocity is what the deck under the aircraft and
    // vehicles aboard does — a velocity she was not making slid everything on deck forward)
    if (Math.abs(s.pos.x) > lim) { s.pos.x = Math.sign(s.pos.x) * lim; s.vel.x = 0; s.speed *= Math.max(0, 1 - dt * 0.5); }
    if (Math.abs(s.pos.z) > lim) { s.pos.z = Math.sign(s.pos.z) * lim; s.vel.z = 0; s.speed *= Math.max(0, 1 - dt * 0.5); }
    // grounding: a ship driven onto a shoal stops dead
    const bowDepth = this.depthAt(s.pos.x + fx * def.L * 0.45, s.pos.z + fz * def.L * 0.45);
    if (bowDepth < def.T * 0.8) {
      s.speed *= Math.max(0, 1 - dt * 2);
      // a craft driven in on purpose: beached (her forefoot on the sand, held there with a touch of power)
      if (def.small && s.order.beach) { s.beached = true; if (s.speed < 0.3) s.speed = 0; }
    } else if (s.beached && (s.speed < -0.2 || bowDepth > def.T * 1.3)) s.beached = false;
    if (s.beached && s.speed > 0) s.speed = 0;
    // sea-keeping: heave, pitch and roll from the swell under the hull, heavy and slow (low-passed by size)
    const t = this.game.time;
    const hL = def.L * 0.4, k = Math.min(1, dt / (1.2 + def.L / 90));
    // (what she follows so slowly is looked up every fourth step for a ship far from the player)
    const W = s._swell || (s._swell = { bow: NaN, stern: 0, port: 0, stbd: 0 });
    if (!s.distant || W.bow !== W.bow || ((this._step || 0) + s.id) % 4 === 0) {
      W.bow = seaHeight(s.pos.x + fx * hL, s.pos.z + fz * hL); W.stern = seaHeight(s.pos.x - fx * hL, s.pos.z - fz * hL);
      W.port = seaHeight(s.pos.x + fz * def.B * 0.5, s.pos.z - fx * def.B * 0.5); W.stbd = seaHeight(s.pos.x - fz * def.B * 0.5, s.pos.z + fx * def.B * 0.5);
    }
    const { bow, stern, port, stbd } = W;
    const rollAmp = Math.max(0.2, 2.0 - def.L / 110) * Math.PI / 180;
    // sinking: she settles, trims toward the flooded end and lists
    const sinkY = -s.sinking * (def.D + def.T + 6), trim = this._trim(s);
    const wantHeave = (bow + stern + port + stbd) / 4 * 0.6 + sinkY - flooded * def.T * 0.25;
    const wantPitch = -Math.atan2(bow - stern, 2 * hL) * 0.5 + trim * s.sinking * 0.12 + trim * flooded * 0.03;
    const wantRoll = Math.atan2(port - stbd, def.B) * 0.4 + Math.sin(t * (0.5 + 30 / def.L) + s.id) * rollAmp * 0.5 - s.yawRate * s.speed * 0.3
      + (s.listDir || 0) * (s.sinking * 0.3 + flooded * 0.05);
    // (alongside in the basin: the swell barely reaches her)
    const calm = s.atBerth || s.beached ? 0.25 : 1;
    // hydrofoil: at speed she rises on her foils, the hull clear of the water and the swell
    if (def.foils) s.foilLift = (s.foilLift || 0) + ((s.alive && s.speed > (def.foilV || 11) ? def.foils.depth - def.T - 0.4 : 0) - (s.foilLift || 0)) * Math.min(1, dt / 4);
    s.heave += (wantHeave * calm * (s.foilLift > 0.3 ? 0.3 : 1) + (s.ballast || 0) * BALLAST_RISE + (s.foilLift || 0) - s.heave) * k;
    s.pitch += (wantPitch * calm - s.pitch) * k;
    s.roll += (wantRoll * calm - s.roll) * k;
  }

  _floodFrac(s) { let f = 0; for (let i = 0; i < s.flood.length; i++) f += s.flood[i]; return f / s.flood.length; }
  _trim(s) { const n = s.flood.length; let m = 0, t = 0; for (let i = 0; i < n; i++) { m += s.flood[i] * (i / (n - 1) - 0.5); t += s.flood[i]; } return t > 0 ? m / t * 2 : 0; }

  _damageStep(s, dt) {
    const crew = this.game.shipCrew;
    // damage control: firefighters and mechanics aboard and alive slow leaks and put out fires
    const dc = crew ? crew.damageControl(s) : 0.5;
    let total = 0;
    for (let i = 0; i < s.flood.length; i++) {
      if (s.leak[i] > 0) {
        s.flood[i] = Math.min(1, s.flood[i] + s.leak[i] * dt * 0.02);
        s.leak[i] = Math.max(0, s.leak[i] - dt * 0.004 * dc * (s.alive ? 1 : 0.3));
      } else if (s.alive) s.flood[i] = Math.max(0, s.flood[i] - dt * 0.0015 * dc);
      total += s.flood[i];
    }
    if (s.listDir === undefined && total > 0.2) s.listDir = Math.random() < 0.5 ? -1 : 1;
    // fires: burn the ship slowly, spread, go out under the hoses
    for (let i = s.fires.length - 1; i >= 0; i--) {
      const f = s.fires[i];
      f.t += dt;
      // a fire wrecks the room it burns in (a magazine it reaches may cook off)
      if (f.room === undefined || f.room === -2) {
        f.room = -1;
        for (const r of s.L.rooms) if (f.x >= r.x0 - 0.5 && f.x <= r.x1 + 0.5 && f.z >= r.z0 - 0.5 && f.z <= r.z1 + 0.5 && f.y >= r.y - 0.5 && f.y <= r.y + r.h) { f.room = r.id; break; }
      }
      if (f.room >= 0) { const r = s.L.rooms.find((q) => q.id === f.room); if (r) this._wreckRoom(s, r, f.size * dt * (r.kind === 'magazine' ? 0.0025 : 0.004), s.lastHitBy); }
      // (a fire grows until the firefighters reach it: crew.js puts it out)
      f.size = Math.min(3.5, f.size + dt * (0.012 - dc * 0.004));
      if (f.size <= 0.05) { s.fires.splice(i, 1); continue; }
      if (f.size > 2 && s.fires.length < 12 && Math.random() < dt * 0.02) s.fires.push({ x: f.x + (Math.random() - 0.5) * 12, y: f.y, z: f.z + (Math.random() - 0.5) * 12, size: 0.5, t: 0 });
    }
    // too much water: she founders
    const nS = s.flood.length;
    let full = 0; for (let i = 0; i < nS; i++) if (s.flood[i] > 0.9) full++;
    if (s.alive && (total / nS > 0.42 || full >= Math.ceil(nS / 3))) this._founder(s, 'FLOODING');
    // sinking: down over minutes (fast after a magazine)
    if (!s.alive) {
      const rate = (s.deathCause === 'MAGAZINE' ? 1 / 70 : 1 / (150 + s.def.L * 0.8)) * (s.def.small ? 2.5 : 1);
      s.sinking = Math.min(1, s.sinking + dt * rate * (0.4 + s.sinking));
      if (s.sinking >= 1 && !s.sunk) this._sink(s);
    }
  }

  _sink(s) {
    s.sunk = true;
    s.visual.root.visible = false;
    const ph = this.game.physics;
    if (s.shell) { s.colliders.push(s.shell); s.shell = null; }
    s.shelled = false;
    for (const c of s.colliders) { ph.userData.delete(c.handle); ph.world.removeCollider(c, false); }
    s.colliders.length = 0;
    for (const d of s.decks) d.alive = false;
    this.stats.sunk[s.team]++;
    // a respawnable craft comes back at her berth (a new hull off the slip / out of the yard) after her interval
    if (s.def.small && s.def.respawn) s.respawnAt = this.time + s.def.respawn;
    this.game.bus.emit('ship:sunk', s);
    this.game.bus.emit('notice', `${s.name.toUpperCase()} HAS SUNK`);
  }

  _doors(s, dt) {
    const D = s.L.doors;
    for (let i = 0; i < D.length; i++) {
      if (s.doorHold[i] > 0) s.doorHold[i] -= dt; else if (s.doorWant[i] > 0 && s.doorHold[i] <= 0 && s.doorHold[i] > -1) s.doorWant[i] = 0;
      const w = s.doorWant[i], o = s.doorOpen[i];
      if (o !== w) { s.doorOpen[i] = w > o ? Math.min(w, o + dt * 1.6) : Math.max(w, o - dt * 1.3); s._doorDirty = true; }
    }
  }

  /** The ship whose deck a vehicle rests on (null if none). */
  _deckShip(v) {
    const t = v.body.translation(), d = this.terrain.deckAt(t.x, t.z, t.y + 1.5);
    if (!d || !d.ship) return null;
    return Math.abs(t.y - (v.def.ride || 0) - deckY(d, t.x, t.z)) < 2.5 ? d.ship : null;
  }

  // ------------------------------------------------------------------------------------------------ effects

  _fx(s, dt, cam) {
    const P = this.game.particles;
    if (!P) return;
    // her fires are the game's fires (flames, embers, glow, the smoke column), fixed to her and kept alight while
    // they burn aboard
    const F = this.game.fires;
    if (F) for (const f of s.fires) {
      if (!f.fx || !F.list.includes(f.fx)) {
        s.toWorld(f.x, f.y + 0.3, f.z, _v);
        if (_v.y < -0.4) continue;
        f.fx = F.ignite(_v.x, _v.y, _v.z, f.size, 8, 0.8, s);
      }
      f.fx.size = Math.min(4, Math.max(0.3, f.size * 1.15)); f.fx.until = Math.max(f.fx.until, this.game.time + 5);
    }
    const dx = cam.x - s.pos.x, dz = cam.z - s.pos.z, far = dx * dx + dz * dz > 2500 * 2500;
    s._fxT = (s._fxT || 0) - dt;
    if (s._fxT > 0 || far) return;
    s._fxT = 0.12;
    // funnel haze under way, bow wave and wake foam
    if (s.speed > 1.5 && this.game.water) {
      const w = this.game.water, fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), L = s.def.L;
      w.splat(s.pos.x + fx * L * 0.48, s.pos.z + fz * L * 0.48, Math.max(4, s.def.B * 0.4), Math.min(1, s.speed / 10), 0);
      for (const sd of [1, -1]) w.splat(s.pos.x - fx * L * 0.3 + fz * sd * s.def.B * 0.55, s.pos.z - fz * L * 0.3 - fx * sd * s.def.B * 0.55, s.def.B * 0.35, Math.min(1, s.speed / 12) * 0.8, 0);
      w.splat(s.pos.x - fx * L * 0.52, s.pos.z - fz * L * 0.52, s.def.B * 0.6, Math.min(1, s.speed / 8), 0);
    }
  }

  // ------------------------------------------------------------------------------------------------ orders (naval AI)

  /** Sends a ship to a point (sea routing). */
  goTo(s, x, z, speed = 1) {
    if (!s.alive) return;
    if (s.atBerth && s.berth) { s.depart = { at: this.time + 11 }; s.atBerth = false; }
    s.order = { kind: 'goto', x, z, speed, t: this.time };
    s.route = null; s._replan = 0; s.moored = false;
  }

  hold(s) { s.order = { kind: 'hold', x: s.pos.x, z: s.pos.z, t: this.time }; }

  /** Runs a craft in to beach herself at (x, z) (a landing beach, a river bank): she takes the ground and stays. */
  beachAt(s, x, z, speed = 0.6) {
    this.goTo(s, x, z, speed);
    s.order.beach = true; s.beached = false;
  }

  /** Backs a beached craft off (astern a few lengths) before her next order. */
  unbeach(s) { s.beached = false; s.rampWant = false; s.order = { kind: 'hold', x: s.pos.x, z: s.pos.z, t: this.time }; s.backOff = this.time + 6; }

  /**
   * A respawnable craft lost and her interval up: a new hull of her class at her berth — afloat, undamaged, armed
   * (NavalWeapons re-arms her) and manned (her crew respawn aboard, crew.js) — on 'ship:respawn'.
   */
  respawn(s) {
    const B = s.berth;
    if (!B) { s.respawnAt = undefined; return; }
    // (nothing of hers left lying on her berth: wait while another hull or a vehicle blocks it)
    for (const o of this.list) if (o !== s && !o.sunk && dist2(o.pos.x - B.x, o.pos.z - B.z) < (o.def.L + s.def.L) * 0.35) { s.respawnAt = this.time + 10; return; }
    s.respawnAt = undefined;
    s.pos.set(B.x, 0, B.z); s.yaw = B.yaw; s.pitch = 0; s.roll = 0; s.heave = 0;
    s.speed = 0; s.yawRate = 0; s.throttle = 0; s.rudder = 0; s.vel.set(0, 0, 0); s.tug = false; s.tvx = s.tvz = 0;
    s.alive = true; s.sinking = 0; s.sunk = false; s.abandon = false; s.abandonT = 0; s.deathCause = ''; s.lastHitBy = null;
    s.flood.fill(0); s.leak.fill(0); s.fires.length = 0; s.listDir = undefined; s._magGone = false; s.foilLift = 0;
    for (const k of Object.keys(s.modules)) s.modules[k] = 1;
    s.order = { kind: 'moor', x: B.x, z: B.z, t: this.time }; s.route = null; s.depart = null; s.atBerth = true; s.moored = true; s.launchHost = null;
    s.gateT = 0; s._gateShown = -1; s.quayY = undefined; s.rampWant = false; s.beached = false; s.op = null; s.task = null;
    s._updateMatrix(); s.prev.copy(s.mat); s.frame0.copy(s.mat); s.delta.identity(); s.dYaw = 0;
    if (s.body) {
      _q.setFromEuler(_e.set(0, s.yaw, 0, 'YXZ'));
      s.body.setTranslation({ x: s.pos.x, y: 0, z: s.pos.z }, true);
      s.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
      s.body.setNextKinematicTranslation({ x: s.pos.x, y: 0, z: s.pos.z });
      s.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
      this._colliders(s);
    }
    this._placeDecks(s);
    if (s.visual) { s.visual.root.visible = true; if (s.visual.gate) s.visual.gate.rotation.x = 0; this._syncVisual(s); }
    s.respawns = (s.respawns || 0) + 1;
    this.game.bus.emit('ship:respawn', s);
    this.game.bus.emit('notice', `${s.name.toUpperCase()} — NEW HULL AT HER BERTH`);
  }

  serialize() {
    return this.list.map((s) => [s.pos.x, s.pos.z, s.yaw, s.speed, s.modules.engine, s.sinking, s.sunk ? 1 : 0, Array.from(s.flood), s.docs.map((d) => d.taken), s.atBerth ? 1 : 0]);
  }

  deserialize(a) {
    if (!Array.isArray(a)) return;
    a.forEach((r, i) => {
      const s = this.list[i];
      if (!s || !r) return;
      s.pos.x = r[0]; s.pos.z = r[1]; s.yaw = r[2]; s.speed = r[3]; s.modules.engine = r[4]; s.sinking = r[5];
      if (r[6] && !s.sunk) { s.alive = false; this._sink(s); }
      (r[7] || []).forEach((f, k) => { s.flood[k] = f; });
      (r[8] || []).forEach((t, k) => { if (s.docs[k]) s.docs[k].taken = t; });
      this._syncDocs(s);
      // away from the berth: hold where she lies (the naval tasking gives her the next order)
      if (r[9] === 0 || (r[9] === undefined && s.berth && dist2(s.pos.x - s.berth.x, s.pos.z - s.berth.z) > 30)) {
        s.atBerth = false; s.moored = false; s.depart = null; s.order = { kind: 'hold', x: s.pos.x, z: s.pos.z, t: this.time };
      }
      s.vel.set(Math.sin(s.yaw) * s.speed, 0, Math.cos(s.yaw) * s.speed);
      s._updateMatrix(); s.prev.copy(s.mat);
      this._placeDecks(s);
      // the hull's body jumps there (a kinematic move would sweep her from the berth in one step and fling whatever
      // stands where she arrives), and whatever was lashed to her old place lets go (vehicles come back after this)
      if (s.body) {
        _q.setFromEuler(_e.set(s.pitch, s.yaw, s.roll, 'YXZ'));
        s.body.setTranslation({ x: s.pos.x, y: s.heave, z: s.pos.z }, true);
        s.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
        s.body.setNextKinematicTranslation({ x: s.pos.x, y: s.heave, z: s.pos.z });
        s.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
      }
    });
    for (const v of this.game.vehicles.list) if (v._lash) v._lash = null;
  }
}
