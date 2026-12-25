import { settle } from '../core/shape.ts';
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { fieldWorks } from './level-batch.js';

/**
 * Milestone 5: ProceduralTrenchBuilder (src/systems/trenches.js).
 *
 * When engineers finish the first stage of a trench site (field-ops.js), a whole trench network is laid out around
 * it in one of five coherent archetypes, chosen from where it is:
 *   REVERSE_SLOPE_DEFENSE      a fire trench on the contour just behind a crest, away from the enemy;
 *   BEACH_ANTI_LANDING_BELT    a belt along the dunes above the dry beach (isoline at ~3 m);
 *   CHECKPOINT_OUTWORK_RING    a ring of fire bays round a checkpoint;
 *   SIEGE_SAP_APPROACH         a zig-zag sap pushed toward an enemy objective (65°–90° traverses);
 *   VEHICLE_HULL_DOWN_REDOUBT  a U-shaped pit with a ramp for an armoured vehicle.
 * Fire trenches are 1.4 m deep and 1.1 m wide with 0.45 m spoil / sandbag parapets, follow the hill isoline (Newton
 * snapping to the start height) and break into traverses; 1.6 m-wide communication crawlways (1.0 m deep) lead back;
 * the third stage adds 1,400 HP overhead bunkers. The trench is cut into the terrain height grid (rendered on the
 * 2 m grid), its cells form a sub-cell waypoint layer in the navigation grid (infantry prefer to move inside it),
 * and they register as cover. IMR-2 engineering vehicles halve the build time.
 */
export const TrenchKind = { REVERSE_SLOPE_DEFENSE: 0, BEACH_ANTI_LANDING_BELT: 1, CHECKPOINT_OUTWORK_RING: 2, SIEGE_SAP_APPROACH: 3, VEHICLE_HULL_DOWN_REDOUBT: 4 };
export const TRENCH_KIND_NAMES = ['REVERSE_SLOPE_DEFENSE', 'BEACH_ANTI_LANDING_BELT', 'CHECKPOINT_OUTWORK_RING', 'SIEGE_SAP_APPROACH', 'VEHICLE_HULL_DOWN_REDOUBT'];
export const TRENCH = { depth: 1.4, halfWidth: 0.55, parapet: 0.45, crawlDepth: 1.0, crawlHalf: 0.8, bunkerHp: 1400 };
const MAX_SEG = 768;

export class ProceduralTrenchBuilder {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    const T = game.map.terrain;
    this.ax = new Float32Array(MAX_SEG); this.az = new Float32Array(MAX_SEG); this.bx = new Float32Array(MAX_SEG); this.bz = new Float32Array(MAX_SEG);
    this.depth = new Float32Array(MAX_SEG); this.half = new Float32Array(MAX_SEG); this.team = new Int8Array(MAX_SEG); this.net = new Int16Array(MAX_SEG);
    this.n = 0;
    /** 8 m occupancy grid: cells that hold trench (fast reject for `at`). */
    this.cell = 8; this.cn = Math.ceil(T.size / 8); this.half0 = T.size / 2;
    this.occ = new Uint8Array(this.cn * this.cn);
    /** @type {{kind:number, team:number, x:number, z:number, segs:number[], mesh:any, site:any}[]} */
    this.networks = [];
    /** @type {{x:number, z:number, yaw:number, hp:number, team:number, alive:boolean, mesh:any}[]} */
    this.bunkers = [];
    this.scene = game.render && game.render.scene;
    const R = game.render, lit = (/** @type {THREE.MeshLambertMaterial} */ m) => (R.setupMaterial ? R.setupMaterial(m) : m);
    /** Every trench, in one batch. @type {any} */
    this.dug = this.scene ? /** @type {any} */ (fieldWorks(game)).trenches : null;
    // (a dugout's roof: made with the match, its shader ready before the first is dug)
    this.roofGeo = new THREE.BoxGeometry(2.8, 0.5, 4.2);
    this.roofMat = this.scene ? lit(new THREE.MeshLambertMaterial({ color: 0x6b5a3c })) : null;
    if (this.scene && R.sample) R.sample(this.roofGeo, this.roofMat);
    this.stats = { networks: [0, 0, 0, 0, 0], segments: 0, metres: 0, crawlMetres: 0, bunkers: 0, bunkersLost: 0, cells: 0, imrAssists: 0 };
    settle(this, [], ['_cp']);
  }

  // ---------------------------------------------------------------- layout

  /** A trench site's first stage is done: lay out its network. */
  dig(site) {
    const g = this.game, T = g.map.terrain, team = site.team;
    const kind = this.chooseKind(site);
    const net = { kind, team, x: site.x, z: site.z, segs: [], mesh: null, site };
    const id = this.networks.length;
    this.networks.push(net);
    this.stats.networks[kind]++;
    const enemy = this.enemyDir(team, site.x, site.z);
    let line = [];
    if (kind === TrenchKind.CHECKPOINT_OUTWORK_RING) {
      const cp = this._cp;
      const R = Math.max(18, Math.min(30, cp && cp.radii ? Math.min(...cp.radii) * 0.85 : 22));
      const cx = cp ? cp.x : site.x, cz = cp ? cp.z : site.z;
      for (let k = 0; k <= 16; k++) { const a = (k / 16) * Math.PI * 2, r = R + (k % 2 ? 1.6 : -1.6); line.push([cx + Math.sin(a) * r, cz + Math.cos(a) * r]); }
    } else if (kind === TrenchKind.SIEGE_SAP_APPROACH) {
      // Zig-zag sap toward the enemy: legs of 7 m alternating ±40° about the axis (80° traverses).
      const ang = Math.atan2(enemy[0], enemy[1]);
      let x = site.x, z = site.z;
      line.push([x, z]);
      for (let k = 0; k < 8; k++) { const a = ang + (k % 2 ? 0.7 : -0.7); x += Math.sin(a) * 7; z += Math.cos(a) * 7; line.push([x, z]); }
    } else if (kind === TrenchKind.VEHICLE_HULL_DOWN_REDOUBT) {
      const ang = Math.atan2(enemy[0], enemy[1]), fx = Math.sin(ang), fz = Math.cos(ang), rx = fz, rz = -fx;
      // U: sides 9 m, front 5 m (facing the enemy), open at the back as a ramp.
      const c = [site.x, site.z];
      line = [[c[0] - rx * 2.5 - fx * 5, c[1] - rz * 2.5 - fz * 5], [c[0] - rx * 2.5 + fx * 4, c[1] - rz * 2.5 + fz * 4], [c[0] + rx * 2.5 + fx * 4, c[1] + rz * 2.5 + fz * 4], [c[0] + rx * 2.5 - fx * 5, c[1] + rz * 2.5 - fz * 5]];
      net.redoubt = true;
    } else {
      // Fire trench on the isoline (reverse slope: start 12 m behind the crest away from the enemy; beach: at +3 m).
      let sx = site.x, sz = site.z;
      if (kind === TrenchKind.REVERSE_SLOPE_DEFENSE) { sx -= enemy[0] * 12; sz -= enemy[1] * 12; }
      const h0 = kind === TrenchKind.BEACH_ANTI_LANDING_BELT ? CONFIG.world.waterLevel + 3 : T.height(sx, sz);
      line = this.isoline(sx, sz, h0, 6, 7);
    }
    // Fire bays: the straight runs break into traverses (lateral offsets alternate every leg).
    if (kind === TrenchKind.REVERSE_SLOPE_DEFENSE || kind === TrenchKind.BEACH_ANTI_LANDING_BELT) line = this.traverses(line, 1.4);
    for (let i = 0; i + 1 < line.length; i++) this.addSeg(line[i][0], line[i][1], line[i + 1][0], line[i + 1][1], TRENCH.depth, TRENCH.halfWidth, team, id, net);
    // Communication crawlway back toward friendly lines (not for a redoubt).
    if (!net.redoubt) {
      const mid = line[(line.length / 2) | 0];
      const bx = mid[0] - enemy[0] * 22, bz = mid[1] - enemy[1] * 22;
      this.addSeg(mid[0], mid[1], bx, bz, TRENCH.crawlDepth, TRENCH.crawlHalf / 2, team, id, net);
      this.stats.crawlMetres += 22;
    }
    this.carve(net);
    this.render(net);
    return net;
  }

  /** Archetype from the site's surroundings (checkpoint, coast, slope, armour nearby, otherwise a sap). */
  chooseKind(site) {
    const g = this.game, T = g.map.terrain, wl = CONFIG.world.waterLevel;
    const CP = g.fieldOps && g.fieldOps.cps;
    this._cp = null;
    if (CP && CP.list) for (const cp of CP.list) if (!cp.dead && cp.team === site.team && (cp.x - site.x) ** 2 + (cp.z - site.z) ** 2 < 70 * 70) { this._cp = cp; return TrenchKind.CHECKPOINT_OUTWORK_RING; }
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (T.height(site.x + Math.sin(a) * 60, site.z + Math.cos(a) * 60) < wl + 0.2) return TrenchKind.BEACH_ANTI_LANDING_BELT; }
    for (const v of g.vehicles.list) if (v.alive && v.occupied && v.team === site.team && (v.def.armor === 'heavy' || v.def.role === 'armor') && Math.abs(v.speed) < 1 && (v.pos.x - site.x) ** 2 + (v.pos.z - site.z) ** 2 < 40 * 40) return TrenchKind.VEHICLE_HULL_DOWN_REDOUBT;
    const e = 3, gx = T.height(site.x + e, site.z) - T.height(site.x - e, site.z), gz = T.height(site.x, site.z + e) - T.height(site.x, site.z - e);
    if (Math.hypot(gx, gz) / (2 * e) > 0.06) return TrenchKind.REVERSE_SLOPE_DEFENSE;
    // Close to an enemy objective: sap toward it; otherwise a fire trench on the contour.
    const enemyFlag = this.nearestEnemyFlag(site.team, site.x, site.z);
    return enemyFlag && enemyFlag.d < 260 ? TrenchKind.SIEGE_SAP_APPROACH : TrenchKind.REVERSE_SLOPE_DEFENSE;
  }

  nearestEnemyFlag(team, x, z) {
    let best = null, bd = 1e9;
    for (const f of this.game.capture.flags) { if (f.owner === team) continue; const d = Math.hypot(f.x - x, f.z - z); if (d < bd) { bd = d; best = f; } }
    return best ? { f: best, d: bd } : null;
  }

  /** Unit vector toward the enemy (nearest flag not ours). */
  enemyDir(team, x, z) {
    const e = this.nearestEnemyFlag(team, x, z);
    if (!e) return [0, team ? -1 : 1];
    const dx = e.f.x - x, dz = e.f.z - z, d = Math.hypot(dx, dz) || 1;
    return [dx / d, dz / d];
  }

  /**
   * Walks the contour at height h0 through (x, z): steps of `step` m perpendicular to the gradient, each snapped back
   * onto the isoline by a Newton step along the gradient. `n` steps each way.
   */
  isoline(x, z, h0, n, step) {
    const T = this.game.map.terrain, pts = [];
    const snap = (p) => {
      for (let it = 0; it < 3; it++) {
        const e = 1.5, gx = (T.height(p[0] + e, p[1]) - T.height(p[0] - e, p[1])) / (2 * e), gz = (T.height(p[0], p[1] + e) - T.height(p[0], p[1] - e)) / (2 * e);
        const g2 = gx * gx + gz * gz;
        if (g2 < 1e-4) break;
        const dh = h0 - T.height(p[0], p[1]), k = Math.max(-4, Math.min(4, dh / g2));
        p[0] += gx * k; p[1] += gz * k;
      }
      return p;
    };
    const walk = (dir) => {
      const out = [], p = snap([x, z]);
      for (let k = 0; k < n; k++) {
        const e = 1.5, gx = (T.height(p[0] + e, p[1]) - T.height(p[0] - e, p[1])), gz = (T.height(p[0], p[1] + e) - T.height(p[0], p[1] - e));
        let tx = -gz, tz = gx; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
        if (l < 1e-3) { tx = 1; tz = 0; }
        p[0] += tx * step * dir; p[1] += tz * step * dir;
        snap(p);
        out.push([p[0], p[1]]);
      }
      return out;
    };
    const a = walk(-1).reverse(), b = walk(1);
    pts.push(...a, snap([x, z]), ...b);
    return pts;
  }

  /** Breaks a line into fire bays and traverses: alternate points pushed ±off metres sideways (65°–90° kinks). */
  traverses(line, off) {
    const out = [];
    for (let i = 0; i < line.length; i++) {
      const p = line[i], q = line[Math.min(line.length - 1, i + 1)], r = line[Math.max(0, i - 1)];
      let dx = q[0] - r[0], dz = q[1] - r[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const s = i % 2 ? off : -off;
      out.push([p[0] - dz * s, p[1] + dx * s]);
    }
    return out;
  }

  addSeg(ax, az, bx, bz, depth, half, team, net, netObj) {
    if (this.n >= MAX_SEG) return -1;
    const i = this.n++;
    this.ax[i] = ax; this.az[i] = az; this.bx[i] = bx; this.bz[i] = bz; this.depth[i] = depth; this.half[i] = half; this.team[i] = team; this.net[i] = net;
    netObj.segs.push(i);
    const len = Math.hypot(bx - ax, bz - az);
    this.stats.segments++; if (depth >= TRENCH.depth) this.stats.metres += len;
    // Occupancy cells along the segment.
    const steps = Math.ceil(len / 4) + 1;
    for (let k = 0; k <= steps; k++) { const t = k / steps, c = this.cellOf(ax + (bx - ax) * t, az + (bz - az) * t); if (c >= 0) this.occ[c] = 1; }
    return i;
  }

  cellOf(x, z) {
    const cx = Math.floor((x + this.half0) / 8), cz = Math.floor((z + this.half0) / 8);
    return cx < 0 || cz < 0 || cx >= this.cn || cz >= this.cn ? -1 : cz * this.cn + cx;
  }

  /** Distance from (x, z) to segment i. */
  dist(i, x, z) {
    const ax = this.ax[i], az = this.az[i], dx = this.bx[i] - ax, dz = this.bz[i] - az, l2 = dx * dx + dz * dz || 1e-6;
    let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(ax + dx * t - x, az + dz * t - z);
  }

  /** Inside a trench (any side's)? One lookup outside trench areas. */
  at(x, z) {
    const c = this.cellOf(x, z);
    if (c < 0 || !this.occ[c]) return false;
    for (let i = 0; i < this.n; i++) if (this.dist(i, x, z) < this.half[i] + 0.35) return true;
    return false;
  }

  /** An enemy trench within r (trench raiding recognition). */
  enemyNear(team, x, z, r) {
    for (let i = 0; i < this.n; i++) if (this.team[i] !== team && this.dist(i, x, z) < r) return true;
    return false;
  }

  /** Damage multiplier for a soldier in a trench (or under a bunker). */
  protection(s) {
    const x = s.pos.x, z = s.pos.z, c = this.cellOf(x, z);
    if (c < 0 || !this.occ[c]) return 1;
    for (const b of this.bunkers) if (b.alive && (b.x - x) ** 2 + (b.z - z) ** 2 < 2.6 * 2.6) return 0.35;
    return this.at(x, z) ? (s.stance === 0 ? 0.6 : 0.4) : 1;
  }

  // ---------------------------------------------------------------- terrain, nav, cover

  /** Cuts the network into the height grid (floor −1.4 m, parapets +0.45 m), the nav grid and the cover grid. */
  carve(net) {
    const g = this.game, T = g.map.terrain, n = T.n, res = T.res, half = T.half, nav = g.nav, CG = g.coverGrid;
    const orig = new Map();
    for (const i of net.segs) {
      const minx = Math.min(this.ax[i], this.bx[i]) - 3, maxx = Math.max(this.ax[i], this.bx[i]) + 3;
      const minz = Math.min(this.az[i], this.bz[i]) - 3, maxz = Math.max(this.az[i], this.bz[i]) + 3;
      const i0 = Math.max(0, Math.floor((minx + half) / res)), i1 = Math.min(n - 1, Math.ceil((maxx + half) / res));
      const j0 = Math.max(0, Math.floor((minz + half) / res)), j1 = Math.min(n - 1, Math.ceil((maxz + half) / res));
      for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
        const x = -half + k * res, z = -half + j * res, d = this.dist(i, x, z), id = j * n + k;
        if (!orig.has(id)) orig.set(id, T.heights[id]);
        const h0 = orig.get(id);
        const floorR = Math.max(this.half[i], res * 0.5);
        if (d < floorR) T.heights[id] = Math.min(T.heights[id], h0 - this.depth[i]);
        else if (d < floorR + 1.4 && T.heights[id] >= h0) T.heights[id] = Math.max(T.heights[id], h0 + TRENCH.parapet * (1 - (d - floorR) / 1.4));
      }
      if (g.chunks && g.chunks.markDirtyAt) { g.chunks.markDirtyAt(this.ax[i], this.az[i]); g.chunks.markDirtyAt(this.bx[i], this.bz[i]); }
      // Waypoint layer and cover along the segment.
      const len = Math.hypot(this.bx[i] - this.ax[i], this.bz[i] - this.az[i]), steps = Math.ceil(len / 1) + 1;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, x = this.ax[i] + (this.bx[i] - this.ax[i]) * t, z = this.az[i] + (this.bz[i] - this.az[i]) * t;
        if (nav && nav.markTrench) nav.markTrench(x, z);
        if (CG && s % 2 === 0) { CG._stamp(CG.standing, x, z, 1, this.depth[i] >= TRENCH.depth ? 0.8 : 0.5); CG._stamp(CG.crouch, x, z, 1, 0.95); CG._stamp(CG.prone, x, z, 1, 0.95); }
      }
    }
    this.stats.cells += orig.size;
  }

  // ---------------------------------------------------------------- stages

  /** Later stages of the site: stage 2 sandbags the parapet (visual), stage 3 adds overhead bunkers. */
  stage(site) {
    const net = this.networks.find((n) => n.site === site);
    if (!net) return;
    if (site.stage >= 3 && !net.bunkered) {
      net.bunkered = true;
      const T = this.game.map.terrain;
      // One bunker per ~25 m of fire trench, centred on a segment.
      let acc = 25;
      for (const i of net.segs) {
        if (this.depth[i] < TRENCH.depth) continue;
        acc += Math.hypot(this.bx[i] - this.ax[i], this.bz[i] - this.az[i]);
        if (acc < 25) continue;
        acc = 0;
        const x = (this.ax[i] + this.bx[i]) / 2, z = (this.az[i] + this.bz[i]) / 2, yaw = Math.atan2(this.bx[i] - this.ax[i], this.bz[i] - this.az[i]);
        const b = { x, z, yaw, hp: TRENCH.bunkerHp, team: net.team, alive: true, mesh: null };
        if (this.scene) {
          const m = new THREE.Mesh(this.roofGeo, this.roofMat);
          m.position.set(x, T.height(x, z) + TRENCH.depth + 0.15, z); m.rotation.y = yaw;
          this.scene.add(m); b.mesh = m;
        }
        this.bunkers.push(b);
        this.stats.bunkers++;
      }
    }
  }

  /** A blast: overhead bunkers within reach lose hit points (1,400 each). */
  blast(x, z, radius, damage) {
    for (const b of this.bunkers) {
      if (!b.alive) continue;
      const d = Math.hypot(b.x - x, b.z - z);
      if (d > radius + 2) continue;
      b.hp -= damage * (1 - Math.max(0, d - 2) / (radius + 2));
      if (b.hp <= 0) { b.alive = false; this.stats.bunkersLost++; if (b.mesh) b.mesh.visible = false; }
    }
  }

  // ---------------------------------------------------------------- render

  /** Revetted walls and a duckboard floor (the cut itself is in the terrain mesh). */
  render(net) {
    if (!this.dug) return;
    const T = this.game.map.terrain, pos = [], col = [];
    const wall = [0.27, 0.21, 0.14], floor = [0.32, 0.26, 0.17], bag = [0.6, 0.54, 0.38];
    const quad = (a, b, c, d, rgb) => { for (const p of [a, b, c, a, c, d]) { pos.push(p[0], p[1], p[2]); col.push(rgb[0], rgb[1], rgb[2]); } };
    for (const i of net.segs) {
      const ax = this.ax[i], az = this.az[i], bx = this.bx[i], bz = this.bz[i], h = this.half[i], dep = this.depth[i];
      let dx = bx - ax, dz = bz - az; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const nx = -dz * h, nz = dx * h;
      const ya = T.height(ax, az), yb = T.height(bx, bz);
      const top = (x, z) => T.height(x, z);
      // Floor.
      quad([ax - nx, ya + 0.05, az - nz], [bx - nx, yb + 0.05, bz - nz], [bx + nx, yb + 0.05, bz + nz], [ax + nx, ya + 0.05, az + nz], floor);
      // Walls up to the original surface (depth above the floor).
      for (const sgn of [-1, 1]) {
        const ox = nx * sgn, oz = nz * sgn;
        quad([ax + ox, ya + 0.05, az + oz], [ax + ox, ya + dep, az + oz], [bx + ox, yb + dep, bz + oz], [bx + ox, yb + 0.05, bz + oz], wall);
        // Sandbag lip on the parapet.
        const lx = ox * 1.5, lz = oz * 1.5;
        quad([ax + lx, top(ax + lx, az + lz) + 0.05, az + lz], [bx + lx, top(bx + lx, bz + lz) + 0.05, bz + lz], [bx + lx, top(bx + lx, bz + lz) + 0.35, bz + lz], [ax + lx, top(ax + lx, az + lz) + 0.35, az + lz], bag);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    geo.computeVertexNormals();
    const i0 = net.segs[0];
    net.mesh = this.dug.add(this.ax[i0], this.az[i0], []);
    this.dug.set(net.mesh, 0, geo);
  }
}
