import { settle } from '../core/shape.ts';
import { CONFIG, GROUP } from '../core/config.js';
import { clamp } from '../core/math.js';
import { groups } from './physics.js';
import { K, SOLID, WALKABLE, buildingParts, toLocal, buildingRadius } from '../world/buildings.js';

const CELL = 16;
const STEP_UP = 0.65;
const _l = { x: 0, z: 0 };
/** surface(): x, z, y asked, height found (handed over unboxed: every man asks it at every step). */
const _sf = new Float64Array(4);

/**
 * Buildings (and the bridge) in the running game: physics colliders for
 * every solid part, walkable surfaces for infantry (floors, stairs, roofs),
 * height-aware wall push-out, damage with predefined structural states,
 * navigation updates and save / restore. Damage persists until repaired
 * (bridge) or the match ends.
 */
const NONE = Object.freeze([]);
/** The list of every empty cell of the grid. (Not the frozen one: another kind of list to the compiled loops) @type {number[]} */
const EMPTY = [];

export class StructureSystem {
  /**
   * @param {any} game  (map, physics, nav, chunks, bus)
   */
  constructor(game) {
    this.game = game;
    this.map = game.map;
    /** @type {import('../world/buildings.js').Building[]} */
    this.list = game.map.buildings;
    const half = this.map.terrain.half;
    this.half = half;
    this.n = Math.ceil(CONFIG.world.size / CELL);
    /** @type {number[][]} building ids per hash cell */
    this.hash = Array.from({ length: this.n * this.n }, () => EMPTY);   // (one empty list for all empty cells: physics.js _hash)
    for (const b of this.list) {
      const r = buildingRadius(b);
      for (let cz = this._c(b.z - r); cz <= this._c(b.z + r); cz++) for (let cx = this._c(b.x - r); cx <= this._c(b.x + r); cx++) {
        const k = cz * this.n + cx;
        if (this.hash[k] === EMPTY) this.hash[k] = [b.id]; else this.hash[k].push(b.id);
      }
      this._addColliders(b);
    }
    /** Bridge repair progress (engineer-seconds). */
    this.repair = new Map();
    this.stats = { colliders: 0, destroyed: 0 };
    for (const b of this.list) this.stats.colliders += b.colliders.length;
    settle(this, [], ['platforms', 'phash']);
  }

  _c(v) { return clamp(Math.floor((v + this.half) / CELL), 0, this.n - 1); }

  // ---------------------------------------------------------------- platforms (watchtowers)

  /**
   * A climbable platform (checkpoint watchtower): a square deck of half size `h` at height `y`, centred at (x, z)
   * with local axes along yaw, and a ladder — a 2.6 m steep strip from the ground up to the middle of its back edge.
   * Infantry stand on the deck and climb the ladder like a steep stair (player and bots alike).
   */
  addPlatform(x, z, yaw, h, y) {
    const T = this.map.terrain, uzx = Math.sin(yaw), uzz = Math.cos(yaw), uxx = Math.cos(yaw), uxz = -Math.sin(yaw);
    const fx = x - uzx * (h + 2.6), fz = z - uzz * (h + 2.6);
    const p = { x, z, y, h, uxx, uxz, uzx, uzz, fx, fz, fy: T.height(fx, fz), topX: x - uzx * (h - 0.4), topZ: z - uzz * (h - 0.4) };
    (this.platforms || (this.platforms = [])).push(p);
    if (!this.phash) this.phash = new Map();
    for (let cz = this._c(z - h - 3); cz <= this._c(z + h + 3); cz++) for (let cx = this._c(x - h - 3); cx <= this._c(x + h + 3); cx++) {
      const k = cz * this.n + cx; if (!this.phash.has(k)) this.phash.set(k, []); this.phash.get(k).push(p);
    }
    return p;
  }

  /** Platform whose deck covers (x, z), or null. */
  platformAt(x, z) {
    const L = this.phash && this.phash.get(this._c(z) * this.n + this._c(x));
    if (!L) return null;
    for (const p of L) { const dx = x - p.x, dz = z - p.z; if (Math.abs(dx * p.uxx + dz * p.uxz) <= p.h && Math.abs(dx * p.uzx + dz * p.uzz) <= p.h) return p; }
    return null;
  }

  _platformSurface(x, z, y) {
    const L = this.phash && this.phash.get(this._c(z) * this.n + this._c(x));
    if (!L) return -Infinity;
    let best = -Infinity;
    for (const p of L) {
      const dx = x - p.x, dz = z - p.z, lx = dx * p.uxx + dz * p.uxz, lz = dx * p.uzx + dz * p.uzz;
      let h = -Infinity;
      if (Math.abs(lx) <= p.h && Math.abs(lz) <= p.h) h = p.y;
      else if (Math.abs(lx) <= 0.5 && lz < -p.h && lz >= -p.h - 2.6) { const t = (lz + p.h + 2.6) / 2.6; h = p.fy + (p.y - p.fy) * t; }
      if (h <= y + STEP_UP && h > best) best = h;
    }
    return best;
  }

  /** Building ids in the hash cell holding (x, z); empty off the map. */
  near(x, z) { return this.hash[this._c(z) * this.n + this._c(x)] || NONE; }

  // ---------------------------------------------------------------- physics

  _addColliders(b) {
    const ph = this.game.physics, R = ph.R, world = ph.world;
    const parts = buildingParts(b);
    const cy = Math.cos(b.rot / 2), sy = Math.sin(b.rot / 2);
    const c = Math.cos(b.rot), s = Math.sin(b.rot), ref = { kind: 'building', ref: b };
    for (const p of parts) {
      if (!SOLID.has(p.k)) continue;
      // Milestone 5: a voxelised part has its own chunk colliders (voxel-destruction.ts).
      if (b.voxParts && b.voxParts.has(p)) continue;
      // Thin decorative slabs under 6 cm are not worth a collider.
      if (p.hy < 0.03 && p.k !== K.FLOOR) continue;
      let qx = 0, qy = sy, qz = 0, qw = cy;
      if (p.rx || p.rz) {
        // q = qYaw * qTilt
        const a = (p.rx || p.rz) / 2, ta = Math.sin(a), tw = Math.cos(a);
        const tx = p.rx ? ta : 0, tz = p.rz ? ta : 0;
        qw = cy * tw; qx = cy * tx + sy * tz; qy = sy * tw; qz = cy * tz - sy * tx;
      }
      const desc = R.ColliderDesc.cuboid(p.hx, Math.max(0.05, p.hy), p.hz)
        .setTranslation(b.x + p.x * c + p.z * s, b.y + p.y, b.z - p.x * s + p.z * c)
        .setRotation({ x: qx, y: qy, z: qz, w: qw })
        .setCollisionGroups(groups(GROUP.WORLD, 0xffff));
      const col = world.createCollider(desc);
      col.clearShapeCache();
      ph.userData.set(col.handle, ref);
      b.colliders.push(col);
    }
  }

  /** Rebuilds a building's box colliders (after a part was voxelised). */
  rebuildColliders(b) { this._removeColliders(b); this._addColliders(b); }

  _removeColliders(b) {
    const ph = this.game.physics;
    for (const col of b.colliders) { ph.userData.delete(col.handle); ph.world.removeCollider(col, false); }
    b.colliders.length = 0;
  }

  // ---------------------------------------------------------------- infantry support

  /** Walkable parts of a building's current state (cached per state). */
  _walk(b) {
    if (!b._walk || b._walkState !== b.state) {
      b._walk = buildingParts(b).filter((p) => WALKABLE.has(p.k));
      b._walls = buildingParts(b).filter((p) => (p.k === K.WALL || p.k === K.PILLAR) && Math.abs(p.rx || 0) <= 0.15 && !p.rz);
      // the walls as flat records of one shape for pushOut's per-soldier loop (see _walkAt)
      b._wallRec = b._walls.map((p) => ({ x: +p.x, z: +p.z, hx: +p.hx, hz: +p.hz, y0: p.y - p.hy, y1: p.y + p.hy }));
      b._walkState = b.state;
      b._sg = null;
    }
    return b._walk;
  }

  /**
   * The walkable parts whose footprint covers local (lx, lz): a 2 m cell index over the building, built once per
   * state (surface() is asked for every soldier near a building every frame; a house has a hundred-odd parts). The
   * cells hold flat surface records of one shape (the parts themselves come in many shapes, which made every
   * property read in the hot loop a slow, megamorphic one): x, z, half extents, top, and the ramp's run and rise.
   */
  _walkAt(b, lx, lz) {
    const parts = this._walk(b);
    let G = b._sg;
    if (!G) {
      const x0 = -b.w / 2 - 3, z0 = -b.d / 2 - 3, nx = Math.ceil((b.w + 6) / 2) + 1, nz = Math.ceil((b.d + 6) / 2) + 1;
      const cells = new Array(nx * nz).fill(null);
      for (const p of parts) {
        if (p.rz) continue; // (never a surface: partSurface)
        const ex = p.hx, ez = p.rx ? Math.abs(p.hz * Math.cos(p.rx)) : p.hz;
        const ramp = p.rx ? 1 : 0, run = ramp ? p.hz * Math.cos(p.rx) : 0;
        const rec = { x: +p.x, z: +p.z, hx: +p.hx, ez: +ez, ramp, run, rise: ramp ? -p.hz * Math.sin(p.rx) : 0, y: +p.y, hy: +p.hy, top: p.y + p.hy };
        const ax = Math.max(0, Math.floor((p.x - ex - x0) / 2 - 0.01)), bx = Math.min(nx - 1, Math.floor((p.x + ex - x0) / 2 + 0.01));
        const az = Math.max(0, Math.floor((p.z - ez - z0) / 2 - 0.01)), bz = Math.min(nz - 1, Math.floor((p.z + ez - z0) / 2 + 0.01));
        for (let z = az; z <= bz; z++) for (let x = ax; x <= bx; x++) { const k = z * nx + x; (cells[k] || (cells[k] = [])).push(rec); }
      }
      G = b._sg = { x0, z0, nx, nz, cells };
    }
    const cx = Math.floor((lx - G.x0) / 2), cz = Math.floor((lz - G.z0) / 2);
    if (cx < 0 || cz < 0 || cx >= G.nx || cz >= G.nz) return NONE;
    return G.cells[cz * G.nx + cx] || NONE;
  }

  /** Building-local (lx, lz) of a world point into `_l`, with the building's rotation's sine and cosine cached. */
  _local(b, x, z) {
    let R = b._rot;
    if (!R || R.r !== b.rot) R = b._rot = { r: b.rot, c: Math.cos(b.rot), s: Math.sin(b.rot) };
    const dx = x - b.x, dz = z - b.z;
    _l.x = dx * R.c - dz * R.s; _l.z = dx * R.s + dz * R.c;
    return R;
  }

  /** Wall and pillar parts that block a walking soldier (cached per state). */
  _walls(b) { this._walk(b); return b._walls; }

  /**
   * Highest walkable building surface at (x, z) that a soldier at height y can
   * stand on (at most a step above his feet), or -Infinity.
   */
  surface(x, z, y) {
    const ids = this.near(x, z);
    if (ids.length === 0 && !this.phash) return -Infinity;
    _sf[0] = x; _sf[1] = z; _sf[2] = y;
    this._surface(ids);
    return _sf[3];
  }

  _surface(ids) {
    const x = _sf[0], z = _sf[1], y = _sf[2];
    let best = this.phash ? this._platformSurface(x, z, y) : -Infinity;
    const lim = y + STEP_UP;
    for (let i = 0; i < ids.length; i++) {
      const b = this.list[ids[i]];
      this._local(b, x, z);
      const lx = _l.x, lz = _l.z;
      if (Math.abs(lx) > b.w / 2 + 2 || Math.abs(lz) > b.d / 2 + 2) continue;
      const recs = this._walkAt(b, lx, lz), by = b.y;
      for (let k = 0; k < recs.length; k++) {
        const r = recs[k];
        // (partSurface, on the flat record)
        if (Math.abs(lx - r.x) > r.hx) continue;
        let h;
        if (r.ramp) { if (Math.abs(lz - r.z) > r.ez) continue; h = r.y + (lz - r.z) / r.run * r.rise + r.hy; }
        else { if (Math.abs(lz - r.z) > r.ez) continue; h = r.top; }
        const wy = by + h;
        if (wy <= lim && wy > best) best = wy;
      }
    }
    _sf[3] = best;
  }

  /** Pushes a soldier (feet at pos.y) out of walls and solid furniture overlapping his body height. */
  pushOut(pos, radius) {
    const ids = this.near(pos.x, pos.z);
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      const b = this.list[ids[i]];
      const R = this._local(b, pos.x, pos.z);
      if (Math.abs(_l.x) > b.w / 2 + 1 || Math.abs(_l.z) > b.d / 2 + 1) continue;
      this._walk(b);
      const parts = b._wallRec;
      let lx = _l.x, lz = _l.z, hit = false;
      const fy = pos.y - b.y, lo = fy + 0.45, hi = fy + 1.7;
      for (let k = 0; k < parts.length; k++) {
        const p = parts[k];
        // Body from knee height to head: a wall only blocks if it overlaps that band.
        if (p.y1 < lo || p.y0 > hi) continue;
        const ox = p.hx + radius - Math.abs(lx - p.x), oz = p.hz + radius - Math.abs(lz - p.z);
        if (ox <= 0 || oz <= 0) continue;
        if (ox < oz) lx = p.x + Math.sign(lx - p.x || 1) * (p.hx + radius);
        else lz = p.z + Math.sign(lz - p.z || 1) * (p.hz + radius);
        hit = true;
      }
      if (hit) {
        const c = R.c, s = R.s;
        pos.x = b.x + lx * c + lz * s; pos.z = b.z - lx * s + lz * c;
        moved = true;
      }
    }
    return moved;
  }

  // ---------------------------------------------------------------- damage

  /** Explosion damage to buildings within `radius` of (x, z); the blast also shatters nearby windows. */
  blast(x, y, z, radius, damage) {
    const ids = this.near(x, z);
    for (let i = 0; i < ids.length; i++) {
      const b = this.list[ids[i]];
      toLocal(b, x, z, _l);
      const ex = Math.max(0, Math.abs(_l.x) - b.w / 2), ez = Math.max(0, Math.abs(_l.z) - b.d / 2);
      const d = Math.hypot(ex, ez);
      if (d > radius * 1.6) continue;
      this.breakGlass(b, x, y, z, d < radius * 0.6 ? 0xffff : 0);
      if (d > radius) continue;
      this.damage(b, damage * (1 - d / radius) * 0.6);
    }
  }

  /**
   * Breaks the window panes of the wall face (and storey) nearest to a hit
   * point, or every pane in `all` (bit mask). Persistent until the match resets.
   */
  breakGlass(b, x, y, z, all = 0) {
    if (b.state > 0 || b.type === 'custom' || b.type === 'bridge') return;
    let mask = all;
    if (!mask) {
      toLocal(b, x, z, _l);
      const fx = Math.abs(_l.x) / (b.w / 2), fz = Math.abs(_l.z) / (b.d / 2);
      const side = fz >= fx ? (_l.z > 0 ? 0 : 1) : (_l.x > 0 ? 2 : 3);
      const storey = clamp(Math.floor((y - b.y) / b.fh), 0, 3);
      mask = 1 << (side * 4 + storey);
    }
    if ((b.glassBroken & mask) === mask) return;
    b.glassBroken |= mask;
    if (this.game.chunks) this.game.chunks.markBuildingDirty(b);
    if (this.game.particles) this.game.particles.sparks(x, y, z, 6);
    this.game.bus.emit('sound', 'glass', x, y, z);
  }

  /** A bullet struck a building at (x, y, z): windows of that face shatter. */
  onBulletHit(b, x, y, z) { this.breakGlass(b, x, y, z); }

  /** @param {import('../world/buildings.js').Building} b */
  damage(b, amount) {
    if (b.invulnerable || b.state === 2 || amount <= 0) return;
    b.hp = Math.max(0, b.hp - amount);
    const want = b.hp <= 0 ? 2 : b.hp < b.maxHp * 0.6 ? 1 : 0;
    if (want > b.state) this.setState(b, want);
    this.game.bus.emit('building:damaged', b);
  }

  /** Swaps a building to a predefined damage state: colliders, render batch, navigation. */
  setState(b, state) {
    if (b.state === state) return;
    const nav = this.game.nav;
    if (nav) nav.stampBuilding(b, -1);
    b.state = state;
    // A fallen bridge drops its deck: vehicles and soldiers on it go into the river.
    for (const d of this.map.terrain.decks) if (d.building === b.id) d.alive = state < 2;
    this._removeColliders(b);
    this._addColliders(b);
    if (nav) nav.stampBuilding(b, 1);
    if (this.game.chunks) this.game.chunks.markBuildingDirty(b);
    if (state === 2) this.stats.destroyed++;
    // Glass goes with the walls.
    if (state > 0 && this.game.combat) for (const id of b.glass) { const g = this.map.props[id]; if (g && g.alive) this.game.combat.damageProp(g, 99); }
    this.game.bus.emit('building:state', b, state);
  }

  /** Engineers rebuild a destroyed bridge (engineer-seconds of work). @returns {boolean} finished */
  repairBridge(b, amount) {
    if (b.type !== 'bridge' || b.state === 0) return false;
    const p = (this.repair.get(b.id) || 0) + amount;
    this.repair.set(b.id, p);
    if (p < 45) return false;
    this.repair.delete(b.id);
    b.hp = b.maxHp;
    this.setState(b, 0);
    this.game.bus.emit('notice', 'BRIDGE REPAIRED');
    return true;
  }

  // ---------------------------------------------------------------- state store

  serialize() { return this.list.map((b) => [b.state, Math.round(b.hp), b.glassBroken]); }

  deserialize(d) {
    d.forEach((a, i) => {
      const b = this.list[i];
      if (!b) return;
      b.hp = a[1];
      if ((a[2] || 0) !== b.glassBroken) { b.glassBroken = a[2] || 0; if (this.game.chunks) this.game.chunks.markBuildingDirty(b); }
      for (const dk of this.map.terrain.decks) if (dk.building === b.id) dk.alive = a[0] < 2;
      if (b.state !== a[0]) {
        const nav = this.game.nav;
        if (nav) nav.stampBuilding(b, -1);
        b.state = a[0];
        this._removeColliders(b);
        this._addColliders(b);
        if (nav) nav.stampBuilding(b, 1);
        if (this.game.chunks) this.game.chunks.markBuildingDirty(b);
      }
    });
  }
}
