import RAPIER from '@dimforge/rapier3d-compat';
import { quickBodies, stepped } from './body-reads.js';
import { CONFIG, GROUP } from '../core/config.js';
import { clamp, hypot2, hypot3 } from '../core/math.js';

/** Packs Rapier interaction groups. */
export const groups = (member, filter) => ((member << 16) | filter) >>> 0;
export const MASK_LOS = groups(0xffff, GROUP.WORLD | GROUP.TERRAIN);
export const MASK_SHOT = groups(0xffff, GROUP.WORLD | GROUP.TERRAIN | GROUP.VEHICLE);
/** Static props and structures only (no heightfield): losClear marches the terrain itself. */
export const MASK_PROPS = groups(0xffff, GROUP.WORLD);

const HASH_CELL = 16;
/** The list of every empty cell. @type {any[]} */
const EMPTY = [];
/** Props without collision (foliage soldiers and vehicles push through). */
const NO_COLLIDER = new Set(['bush']);

/**
 * @typedef {Object} RayResult
 * @property {boolean} hit
 * @property {number} toi  distance along the ray
 * @property {number} nx @property {number} ny @property {number} nz
 * @property {{kind:'terrain'|'prop'|'vehicle', ref:any}|null} target
 */

/**
 * Rapier (WASM) world wrapper: terrain heightfield, static prop colliders,
 * ray queries with a shared result object, and a 2D obstacle hash used for
 * cheap soldier-vs-prop resolution (soldiers are kinematic, not rigid bodies).
 */
export class PhysicsSystem {
  /**
   * @param {import('../world/map-generator.js').GameMap} map
   * @returns {Promise<PhysicsSystem>}
   */
  static async create(map) {
    // (the engine keeps its memory to itself: noted as it is loaded, so that the debug readout can say how large it has grown)
    const load = WebAssembly.instantiate; let mem = null;
    WebAssembly.instantiate = /** @type {any} */ (async (/** @type {any[]} */ ...a) => { const r = await load.apply(WebAssembly, a), e = (r.instance || r).exports; mem = (e && e.memory) || mem; return r; });
    try { await RAPIER.init(); } finally { WebAssembly.instantiate = load; }
    quickBodies(RAPIER);
    const P = new PhysicsSystem(map);
    /** @type {WebAssembly.Memory|null} */
    P.memory = mem;
    return P;
  }

  /** @param {import('../world/map-generator.js').GameMap} map */
  constructor(map) {
    this.R = RAPIER;
    this.map = map;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = CONFIG.fixedDt;
    /** @type {Map<number, {kind:'terrain'|'prop'|'vehicle', ref:any}>} */
    this.userData = new Map();
    this.events = new RAPIER.EventQueue(true);
    /** A tractor and its own trailer do not push each other; every other pair collides (vehicle.js tags both). */
    this.hooks = {
      filterContactPair: (a, b) => {
        const A = this.userData.get(a), B = this.userData.get(b);
        return A?.kind === 'vehicle' && A.ref === B?.ref ? null : RAPIER.SolverFlags.COMPUTE_IMPULSE;
      },
      filterIntersectionPair: () => true,
    };
    /** Collision groups of static world geometry (voxel chunk and wreck colliders use the same). */
    this.worldGroups = groups(GROUP.WORLD, 0xffff);
    this._ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    /** @type {RayResult} */
    this.result = { hit: false, toi: 0, nx: 0, ny: 1, nz: 0, target: null };

    this._buildTerrain();
    const hn = Math.ceil(CONFIG.world.size / HASH_CELL);
    this._hashN = hn;
    /** @type {import('../world/map-generator.js').Prop[][]} */
    // (nearly every one of the ~98,000 cells is empty: they share one empty list, which nobody writes to. A list each was
    // a tenth of all objects a full garbage collection has to go through)
    this._hash = Array.from({ length: hn * hn }, () => EMPTY);
    for (const p of map.props) this._addProp(p);
    // Rapier builds its query acceleration structure during a step; prime it so
    // ray queries work before the first simulated frame.
    this.world.step(); stepped();
  }

  _buildTerrain() {
    const t = this.map.terrain;
    // 2 m, the rendered terrain's finest grid (chunk 64 m / 32 segments): with 4 m samples the physics surface cut
    // the corners of flattened pads, garage floors and road cuts, and vehicles parked on them sank into the drawn floor.
    const step = 2;
    const nr = Math.round(t.size / step);
    const heights = new Float32Array((nr + 1) * (nr + 1));
    for (let ix = 0; ix <= nr; ix++) {
      for (let iz = 0; iz <= nr; iz++) {
        heights[ix * (nr + 1) + iz] = t.baseHeight(-t.half + ix * step, -t.half + iz * step);
      }
    }
    if (t.freezePhysics) t.freezePhysics();
    const desc = RAPIER.ColliderDesc.heightfield(nr, nr, heights, { x: t.size, y: 1, z: t.size })
      .setCollisionGroups(groups(GROUP.TERRAIN, 0xffff)).setFriction(0.9);
    const col = this.world.createCollider(desc);
    col.clearShapeCache();   // (a second copy of all heights, 24 MB)
    this.userData.set(col.handle, this._terrainRef = { kind: 'terrain', ref: null });
  }

  /** Creates (or re-creates) the static collider of a prop. @param {import('../world/map-generator.js').Prop} p */
  createPropCollider(p) {
    const R = RAPIER;
    let desc;
    if (NO_COLLIDER.has(p.type)) return;
    if (p.type === 'tree') {
      const hh = 2.4 * p.scale;
      desc = R.ColliderDesc.cylinder(hh, 0.32 * p.scale).setTranslation(p.x, p.y + hh, p.z);
    } else if (p.type === 'rock') {
      desc = R.ColliderDesc.ball(p.r).setTranslation(p.x, p.y + p.r * 0.25, p.z);
    } else if (p.type === 'streetlight' || p.type === 'pole' || p.type === 'radar') {
      const hh = p.type === 'streetlight' ? 3.6 : p.type === 'pole' ? 5 : 3.5;
      desc = R.ColliderDesc.cylinder(hh, 0.14).setTranslation(p.x, p.y + hh, p.z);
    } else if (p.type === 'crane') {
      desc = R.ColliderDesc.cuboid(2.5, 8.5, 2.5).setTranslation(p.x, p.y + 8.5, p.z).setRotation({ x: 0, y: Math.sin(p.rot / 2), z: 0, w: Math.cos(p.rot / 2) });
    } else {
      desc = R.ColliderDesc.cuboid(p.hx, p.hy, p.hz)
        .setTranslation(p.x, p.y + p.hy - (p.type === 'wall' ? 0.15 : 0.05), p.z)
        .setRotation({ x: 0, y: Math.sin(p.rot / 2), z: 0, w: Math.cos(p.rot / 2) });
    }
    desc.setCollisionGroups(groups(GROUP.WORLD, 0xffff));
    p.collider = this.world.createCollider(desc);
    p.collider.clearShapeCache();   // (its shape once more as objects of ours: read from the engine if ever asked for)
    this.userData.set(p.collider.handle, { kind: 'prop', ref: p });
  }

  /** @param {import('../world/map-generator.js').Prop} p */
  _addProp(p) {
    this.createPropCollider(p);
    if (NO_COLLIDER.has(p.type)) return;
    const reach = (p.r || hypot2(p.hx, p.hz)) + 1;
    const c0x = this._hc(p.x - reach), c1x = this._hc(p.x + reach);
    const c0z = this._hc(p.z - reach), c1z = this._hc(p.z + reach);
    for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
      const k = cz * this._hashN + cx;
      if (this._hash[k] === EMPTY) this._hash[k] = [p]; else this._hash[k].push(p);
    }
  }

  _hc(v) { return clamp(Math.floor((v + this.map.terrain.half) / HASH_CELL), 0, this._hashN - 1); }

  /** Props whose footprint may touch the hash cell containing (x, z). */
  propsNear(x, z) { return this._hash[this._hc(z) * this._hashN + this._hc(x)]; }

  /** Removes a destroyed prop's collider (the hash entry is skipped via `alive`). */
  removeProp(p) {
    if (!p.collider) return;
    this.userData.delete(p.collider.handle);
    this.world.removeCollider(p.collider, false);
    p.collider = null;
  }

  /** @param {any} collider @param {any} ref */
  tagVehicle(collider, ref) { this.userData.set(collider.handle, { kind: 'vehicle', ref }); }
  untag(collider) { this.userData.delete(collider.handle); }

  /**
   * One physics step. Calls the pipeline directly: World.step() also re-scans every collider and body handle
   * afterwards (to map ones created or removed inside the step), which with ~27k static colliders costs ~3 ms a
   * step in JS↔WASM calls while the simulation itself takes a few hundredths of a millisecond. Nothing is created
   * or removed inside a step here (createCollider / removeCollider keep the maps current themselves).
   */
  step() {
    const w = this.world;
    stepped();
    if (!w.physicsPipeline) { w.step(this.events, this.hooks); return; }
    w.physicsPipeline.step(w.gravity, w.integrationParameters, w.islands, w.broadPhase, w.narrowPhase, w.bodies, w.colliders,
      w.softBodies, w.impulseJoints, w.multibodyJoints, w.ccdSolver, this.events, this.hooks);
  }

  /**
   * Closest-hit ray query. The returned object is shared: read it immediately.
   * @param {number} mask  interaction groups (MASK_LOS / MASK_SHOT)
   * @param {any} [excludeBody]
   * @returns {RayResult}
   */
  castRay(ox, oy, oz, dx, dy, dz, maxDist, mask, excludeBody) {
    const ray = this._ray, res = this.result;
    ray.origin.x = ox; ray.origin.y = oy; ray.origin.z = oz;
    ray.dir.x = dx; ray.dir.y = dy; ray.dir.z = dz;
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, mask, undefined, excludeBody);
    if (!hit) { res.hit = false; res.toi = maxDist; res.target = null; }
    else {
      res.hit = true;
      res.toi = hit.timeOfImpact;
      res.nx = hit.normal.x; res.ny = hit.normal.y; res.nz = hit.normal.z;
      res.target = this.userData.get(hit.collider.handle) || null;
    }
    if ((mask & GROUP.TERRAIN) && (!res.target || res.target.kind !== 'terrain')) this._seam(ox, oy, oz, dx, dy, dz, res);
    return res;
  }

  /**
   * The ray tester lets a ray through where two triangles of the heightfield meet (about 1 in 13,000 at random, 1 in 16
   * exactly on a grid line). A ray that starts above the ground and ends under it without having hit it did just that:
   * the crossing is worked out here.
   */
  _seam(ox, oy, oz, dx, dy, dz, res) {
    const end = Math.min(res.toi, 1e4), half = this.map.terrain.half, ex = ox + dx * end, ez = oz + dz * end;
    if (ex < -half || ex > half || ez < -half || ez > half || oy + dy * end > this.groundAt(ex, ez) - 0.03) return;
    if (ox < -half || ox > half || oz < -half || oz > half || oy < this.groundAt(ox, oz) + 0.03) return;
    let a = 0, b = end; const flat = hypot2(dx, dz);
    if (flat > 1e-3) for (let t = 0, st = 1 / flat; t < end; t += st) { const u = Math.min(end, t + st); if (oy + dy * u < this.groundAt(ox + dx * u, oz + dz * u)) { a = t; b = u; break; } }
    for (let i = 0; i < 16; i++) { const m = (a + b) / 2; if (oy + dy * m < this.groundAt(ox + dx * m, oz + dz * m)) b = m; else a = m; }
    const x = ox + dx * b, z = oz + dz * b, e = 0.5, gx = this.groundAt(x - e, z) - this.groundAt(x + e, z), gz = this.groundAt(x, z - e) - this.groundAt(x, z + e), l = hypot3(gx, 1, gz);
    res.hit = true; res.toi = b; res.nx = gx / l; res.ny = 1 / l; res.nz = gz / l; res.target = this._terrainRef;
  }

  /** Height of the surface vehicles and shells collide with, on the very triangles of the collider (craters are not in it). */
  groundAt(x, z) {
    const T = this.map.terrain, H = T.physH || T.heights, n = T.n;
    const fx = clamp((x + T.half) / T.res, 0, n - 1.001), fz = clamp((z + T.half) / T.res, 0, n - 1.001);
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * n + ix, b = H[i + 1], c = H[i + n];
    if (tx + tz < 1) { const a = H[i]; return a + (b - a) * tx + (c - a) * tz; }
    const d = H[i + n + 1];
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }

  /** Distance along (dx,dy,dz) to the first static obstacle (buildings, trees, walls, terrain) within maxDist. */
  obstacleAlong(ox, oy, oz, dx, dy, dz, maxDist, excludeBody) {
    return this.castRay(ox, oy, oz, dx, dy, dz, maxDist, MASK_LOS, excludeBody).toi;
  }

  /** True when nothing static blocks the segment a->b. */
  losClear(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = hypot3(dx, dy, dz);
    if (len < 0.5) return true;
    // Terrain first, in JS (MM1: a Rapier ray through the 2 m heightfield cost ~20 µs over 300 m): sample the ground
    // under the segment every 2 m; a sample 5 cm above the line blocks it. Only a clear profile casts the ray, and
    // that ray only tests props and structures.
    const T = this.map.terrain, steps = Math.ceil(hypot2(dx, dz) / 2);
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      if (T.baseHeight(ax + dx * f, az + dz * f) > ay + dy * f + 0.05) return false;
    }
    const ray = this._ray;
    ray.origin.x = ax; ray.origin.y = ay; ray.origin.z = az;
    ray.dir.x = dx / len; ray.dir.y = dy / len; ray.dir.z = dz / len;
    return this.world.castRay(ray, len - 0.4, true, undefined, MASK_PROPS) === null;
  }

  /**
   * Pushes a circle (soldier footprint) out of nearby static props.
   * @param {{x:number, z:number}} pos mutated in place
   * @returns {boolean} whether any correction was applied
   */
  /** (stepOver: a man climbing over logs, which lie knee-high) */
  pushOut(pos, radius, stepOver = false) {
    const list = this.propsNear(pos.x, pos.z);
    let moved = false;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.alive || p.felled || (stepOver && p.type === 'log')) continue;
      const dx = pos.x - p.x, dz = pos.z - p.z;
      if (p.type === 'streetlight' || p.type === 'pole' || p.type === 'radar') {
        const pr = 0.16 + radius, d2 = dx * dx + dz * dz;
        if (d2 >= pr * pr) continue;
        const d = Math.sqrt(d2) || 0.001;
        pos.x = p.x + (dx / d) * pr; pos.z = p.z + (dz / d) * pr;
        moved = true;
        continue;
      }
      if (p.r > 0) {
        const pr = (p.type === 'tree' ? 0.34 * p.scale : p.r * 0.92) + radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= pr * pr) continue;
        const d = Math.sqrt(d2) || 0.001;
        pos.x = p.x + (dx / d) * pr; pos.z = p.z + (dz / d) * pr;
        moved = true;
      } else {
        const c = Math.cos(p.rot), s = Math.sin(p.rot);
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        const ox = p.hx + radius - Math.abs(lx), oz = p.hz + radius - Math.abs(lz);
        if (ox <= 0 || oz <= 0) continue;
        let nlx = lx, nlz = lz;
        if (ox < oz) nlx = Math.sign(lx || 1) * (p.hx + radius);
        else nlz = Math.sign(lz || 1) * (p.hz + radius);
        pos.x = p.x + nlx * c + nlz * s; pos.z = p.z - nlx * s + nlz * c;
        moved = true;
      }
    }
    return moved;
  }
}
