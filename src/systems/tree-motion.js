import * as THREE from 'three';
import { KINDS, SPECIES, stumpShape } from '../world/tree-models.js';
import { placement, propTint, treeSpecies } from '../world/prop-geometry.js';
import { canBatch } from './batch-space.js';
import { quickBatch } from './batch-cull.js';
import { BLASTS, FALLEN, LEANS, TreeField, WASHES } from './trees.js';

/** Loose leaves and splinters in the air at once; stumps kept; how far off (m) leaves, leaning and falling are shown. */
const CHIPS = 320, STUMPS = 240, LEAF_DIST = 100, LEAN_DIST = 130, FALL_DIST = 420, BLAST_DIST = 260, G = 9.81;
/** A trunk is leant on from this gap (m) to the hull, and stays so until the hull is that far off. Damping of the way over and back. */
const TOUCH = 0.5, LET_GO = 1, DAMP = 0.8;
const _pl = { sx: 1, sy: 1, sz: 1, oy: 0 }, _m = new THREE.Matrix4(), _n = new THREE.Matrix4(), _q = new THREE.Quaternion(), _r = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(),
  _axis = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _e = new THREE.Euler(), _c = new THREE.Color(), _sph = new THREE.Sphere(), _cut = new THREE.Vector4(), _push = { x: 0, z: 0 }, _seen = new Set();
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Leaf colours by species, two bark browns at the end. */
const LEAF = [[0x33573a, 0x4c7342, 0x6c8c4a], [0x47682c, 0x5f7f34, 0x7d9440], [0x6b8c37, 0x8ba447, 0xaebd5c]].map((l) => [...l, 0x5b4634, 0xa98a5e].map((h) => new THREE.Color(h)));

/** Momentum (kg m/s) of a vehicle that snaps tree `p`. */
export const breaksAt = (p) => SPECIES[treeSpecies(p.id)].breaks * p.scale * p.scale;

/**
 * Gap (m) between the hull of `v` and the trunk of `p`; negative inside. `out` gets the way the hull pushes the trunk
 * (x, z, unit): square off the side it stands against.
 */
export function trunkGap(v, p, out = null) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw), dx = p.x - v.pos.x, dz = p.z - v.pos.z, h = v.def.half;
  const lx = dx * c - dz * s, lz = dx * s + dz * c, ox = Math.abs(lx) - h[0], oz = Math.abs(lz) - h[2], x = Math.max(ox, 0), z = Math.max(oz, 0), d = Math.hypot(x, z);
  if (out) {
    let nx = x, nz = z, n = d;
    if (d < 0.02) { nx = ox > oz ? 1 : 0; nz = 1 - nx; n = 1; }
    nx *= Math.sign(lx) / n; nz *= Math.sign(lz) / n;
    out.x = nx * c + nz * s; out.z = nz * c - nx * s;
  }
  return d - 0.32 * p.scale;
}

/**
 * What moves the trees besides the wind (shader: trees.js): rotor wash and low passes, blasts, vehicles leaning on them,
 * and the fall of those that break, each in its own way. All of it in small fixed pools; standing trees have no body in
 * the physics world but their trunk's fixed collider.
 */
export class TreeMotion {
  /** @param {any} game @param {TreeField} field */
  constructor(game, field) {
    this.game = game; this.field = field; this.terrain = game.map.terrain;
    this.time = 0;
    /** @type {{t: number, x: number, z: number, r: number, k: number}[]} */
    this.blasts = Array.from({ length: BLASTS }, () => ({ t: -99, x: 0, z: 0, r: 1, k: 0 }));
    this.washes = Array.from({ length: WASHES }, () => ({ v: /** @type {any} */ (null), hover: 0, wake: 0, vx: 0, vz: 0, acc: 0 }));
    /** Slot 0 stays empty: the trees that lean on nothing read it. */
    this.leans = Array.from({ length: LEANS }, () => ({ p: /** @type {any} */ (null), v: /** @type {any} */ (null), x: 0, z: 0, vx: 0, vz: 0, tx: 0, tz: 0, k: 20 }));
    /** @type {any[]} */
    this.falls = [];
    this.stats = { leans: 0, falls: 0, shorn: 0, chips: 0, blasts: 0 };
    this._down(); this._chips();
  }

  // ---------------------------------------------------------------- blasts, wash

  /** The front of a blast of radius `r` sets the trees round it swinging. Every explosion comes through here (explosions.js). */
  blast(x, y, z, r) {
    if (!(r >= 2.5) || y - this.terrain.height(x, z) > 25) return;
    const c = this.game.render.camera.position, reach = clamp(r * 4.2, 14, 75);
    // (a battle has more of them than there is room for: those too far off to be seen take no one's place)
    if ((x - c.x) ** 2 + (z - c.z) ** 2 > (BLAST_DIST + reach) ** 2) return;
    const left = (q) => q.k * Math.exp(q.t - this.time) / (30 + Math.hypot(q.x - c.x, q.z - c.z));
    let b = this.blasts[0];
    for (const q of this.blasts) if (left(q) < left(b)) b = q;
    b.t = this.time; b.x = x; b.z = z; b.r = reach; b.k = clamp(r / 8, 0.4, 1.3);
    this.stats.blasts++;
    const near = this.game.physics.propsNear(x, z);
    let n = 0;
    for (const p of near) if (p.type === 'tree' && !p.felled && n < 4 && Math.hypot(p.x - x, p.z - z) < r * 1.6 + 3) { n++; this.leaves(p, 9, 0.75, { x, z, out: 5 + r * 0.7, up: 3.5 }); }
  }

  _wash(dt, cam) {
    const W = this.washes, best = [];
    for (const v of this.game.vehicles.list) {
      if (!v.isAircraft || !v.alive || !v.body) continue;
      const jet = v.def.kind === 'jet', turning = v.rotorSpeed || 0;
      if (jet ? !(v.airspeed > 35) : !(turning > 0.35)) continue;
      const d = Math.hypot(v.pos.x - cam.x, v.pos.z - cam.z);
      if (d > 320) continue;
      const alt = v.altitude;
      if (alt > 56) continue;
      const hover = jet ? 0 : smooth(44, 16, alt) * Math.min(1, turning) * (1 - smooth(9, 22, v.airspeed)), wake = smooth(56, 14, alt) * smooth(9, 28, v.airspeed) * (jet ? 1 : 0.75);
      if (hover + wake > 0.02) best.push({ v, hover, wake, d: d - (hover + wake) * 60 });
    }
    best.sort((a, b) => a.d - b.d); best.length = Math.min(best.length, WASHES);
    for (const w of W) if (w.v && !best.some((b) => b.v === w.v)) { w.hover -= dt * 1.4; w.wake -= dt * 0.7; if (w.hover <= 0.01 && w.wake <= 0.01) w.v = null; }
    let any = false;
    const k = 1 - Math.exp(-dt * 5);
    for (const b of best) {
      let w = W.find((q) => q.v === b.v);
      if (!w) { w = W.find((q) => !q.v); if (!w) continue; w.v = b.v; w.hover = w.wake = 0; w.vx = b.v.vel.x; w.vz = b.v.vel.z; }
      w.hover += (b.hover - w.hover) * k; w.wake += (b.wake - w.wake) * k; w.vx += (b.v.vel.x - w.vx) * k; w.vz += (b.v.vel.z - w.vz) * k;
    }
    const at = this.field.washAt.value, to = this.field.wash.value;
    W.forEach((w, i) => {
      if (!w.v) { at[i].w = 0; return; }
      any = true;
      const h = w.v.def.half, jet = w.v.def.kind === 'jet', R = jet ? clamp(h[0] + 3, 6, 12) : clamp(h[2] * 1.15, 4.5, 13);
      at[i].set(w.v.pos.x, w.v.pos.y, w.v.pos.z, R); to[i].set(Math.max(0, w.hover), Math.max(0, w.wake), w.vx, w.vz);
      if (!jet && w.hover > 0.45 && w.v.altitude < 30) this._peel(w, R, dt, cam);
    });
    return any;
  }

  /** A helicopter right over the leaves strips some, and they go round in its wash. */
  _peel(w, R, dt, cam) {
    const v = w.v;
    if ((v.pos.x - cam.x) ** 2 + (v.pos.z - cam.z) ** 2 > (LEAF_DIST + R) ** 2) return;
    w.acc += dt * 44 * w.hover;
    for (let n = 0; w.acc >= 1 && n < 4; n++) {
      w.acc -= 1;
      const a = Math.random() * 6.283, r = R * (0.5 + Math.random() * 0.9), near = this.game.physics.propsNear(v.pos.x + Math.cos(a) * r, v.pos.z + Math.sin(a) * r);
      if (!near.length) continue;
      const p = near[(Math.random() * near.length) | 0];
      if (p.type !== 'tree' || p.felled || Math.hypot(p.x - v.pos.x, p.z - v.pos.z) > R * 1.45 + 2) continue;
      this.leaves(p, 2, 0.95, { x: v.pos.x, z: v.pos.z, out: 2.4, up: 1.6, swirl: 7 + 3 * Math.random(), R });
    }
  }

  // ---------------------------------------------------------------- vehicles against trees

  /**
   * A trunk with a hull against it (moving, stopped, parked, a wreck) leans away from it for as long as it stands there:
   * how fast the vehicle goes plays no part, only the gap. It comes back up once the vehicle has backed off.
   */
  _lean(dt, cam) {
    const L = this.leans, P = this.game.physics, list = this.game.vehicles.list;
    for (const s of L) { s.tx = s.tz = 0; }
    this._tick = (this._tick || 0) + 1;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.isAircraft || v.def.static || v.def.kind !== 'ground' || v.stowedIn) continue;
      if ((v.pos.x - cam.x) ** 2 + (v.pos.z - cam.z) ** 2 > LEAN_DIST ** 2) { v._trunks = null; continue; }
      // (which trunks stand round it changes only as it moves; one at rest is asked now and then)
      const moving = Math.abs(v.speed) > 0.25;
      let T = v._trunks;
      if (!T || moving || (this._tick + i) % 20 === 0) {
        T = v._trunks || (v._trunks = []); T.length = 0; _seen.clear();
        const h = v.def.half, sn = Math.sin(v.yaw), cs = Math.cos(v.yaw);
        for (let k = 0; k < 6; k++) {
          const a = (k & 1 ? 1 : -1) * h[0], b = ((k >> 1) - 1) * h[2];
          for (const p of P.propsNear(v.pos.x + a * cs + b * sn, v.pos.z - a * sn + b * cs)) if (p.type === 'tree' && p._tree && !p.felled && !_seen.has(p)) { _seen.add(p); if (trunkGap(v, p) < 2.5) T.push(p); }
        }
      }
      for (const p of T) {
        if (p.felled) continue;
        const gap = trunkGap(v, p, _push);
        let s = p._tree.slot ? L[p._tree.slot] : null;
        const held = !!s && s.v === v;
        if (gap > (held ? LET_GO : TOUCH)) continue;
        const fresh = !s;
        if (!s) { s = this._slot(p); if (!s) continue; }
        // (all the way over from the first touch on; the last of the way back it rises with the bumper)
        const give = TreeField.give(p), heavy = clamp(Math.sqrt(v.def.mass / 7000), 0.62, 2), lean = Math.min(0.62, (0.05 + 0.36 * give) * heavy) * smooth(LET_GO, 0.55, gap);
        s.v = v; s.tx += _push.x * lean; s.tz += _push.z * lean;
        if (fresh) {
          // the blow itself shakes it
          const hit = clamp(Math.abs(v._treeSpeed || v.speed) * v.def.mass / 60000, 0, 1) * (0.25 + give) * 1.6;
          s.vx += _push.x * hit; s.vz += _push.z * hit;
          if (hit > 0.2) this.leaves(p, 4 + Math.round(hit * 8), 0.9, { x: v.pos.x, z: v.pos.z, out: 1.2, up: 0.6 });
        }
      }
    }
    const U = this.field.leans.value;
    for (let i = 1; i < LEANS; i++) {
      const s = L[i];
      if (!s.p) continue;
      if (s.p.felled) { this._free(i); continue; }
      const c = 2 * DAMP * Math.sqrt(s.k);
      for (let t = dt; t > 0; t -= 1 / 60) {
        const h = Math.min(t, 1 / 60);
        s.vx += (-(s.x - s.tx) * s.k - s.vx * c) * h; s.vz += (-(s.z - s.tz) * s.k - s.vz * c) * h;
        s.x += s.vx * h; s.z += s.vz * h;
      }
      U[i].set(clamp(s.x, -0.5, 0.5), clamp(s.z, -0.5, 0.5), 0, 0);
      if (!s.tx && !s.tz && Math.abs(s.x) + Math.abs(s.z) < 0.002 && Math.abs(s.vx) + Math.abs(s.vz) < 0.01) this._free(i);
    }
  }

  _slot(p) {
    const L = this.leans;
    for (let i = 1; i < LEANS; i++) if (!L[i].p) {
      const s = L[i]; s.p = p; s.x = s.z = s.vx = s.vz = s.tx = s.tz = 0; s.k = 13 + 13 * (1 - Math.min(1, TreeField.give(p)));
      p._tree.slot = i; this.field.leans.value[i].set(0, 0, 0, 0); this.field.touch(p); this.stats.leans++;
      return s;
    }
    return null;
  }

  _free(i) { const s = this.leans[i]; if (s.p && s.p._tree) { s.p._tree.slot = 0; this.field.touch(s.p); } s.p = s.v = null; this.field.leans.value[i].set(0, 0, 0, 0); }

  // ---------------------------------------------------------------- falling

  /** What lies on the ground and the stumps, of every kind, in one draw call (each left out where it is out of sight). */
  _down() {
    const F = this.field, any = (g) => /** @type {any} */ (g), shapes = [...KINDS.map((k) => F._geometry([F.shapes[k].near], false).g), ...KINDS.map((k) => F._geometry([stumpShape(SPECIES[k].stump).geometry()], false).g)];
    // (without multi_draw every one in sight is a draw call of its own: far fewer stumps are kept)
    this.stumpCap = canBatch(this.game.render) ? STUMPS : 24;
    const M = this.down = new THREE.BatchedMesh(FALLEN + STUMPS, shapes.reduce((n, g) => n + g.attributes.position.count, 0), shapes.reduce((n, g) => n + any(g.index).count, 0), F.downMat);
    M.name = 'trees: fallen and stumps'; M.frustumCulled = false; M.castShadow = M.receiveShadow = true; M.sortObjects = false; M.matrixAutoUpdate = false;
    M.boundingSphere = new THREE.Sphere();   // (never measured: only read to order the scene's draws)
    any(M).customDepthMaterial = F.downDepth;
    quickBatch(M);
    const id = shapes.map((g) => M.addGeometry(g));
    this._lies = id.slice(0, 3); this._stands = id.slice(3);
    for (let i = 0; i < FALLEN; i++) { M.setVisibleAt(M.addInstance(id[0]), false); M.setColorAt(i, _cut.set(0, 0, 0, 1)); }
    this.game.render.scene.add(M);
    /** Falling and lying now; stumps standing, and the place of the next. */
    this.lying = 0; this.stumps = 0; this._stump = 0;
  }

  /**
   * Tree `p` breaks and falls towards `yaw`. `how.kind`: 'vehicle' (run over: over it goes with the bumper's speed), 'blast'
   * (close: shorn off above the ground and thrown), 'edge' (a blast's rim: cracks, then goes over slowly), 'shell' or
   * 'rotor' (shorn, falls away from the hit). False if it is too far off to be watched.
   */
  fall(p, yaw, how) {
    const cam = this.game.render.camera.position;
    this.field.remove(p);
    if ((p.x - cam.x) ** 2 + (p.z - cam.z) ** 2 > FALL_DIST ** 2) return false;
    const kind = KINDS.indexOf(treeSpecies(p.id)), K = SPECIES[KINDS[kind]], s = placement(p, _pl), y = this.terrain.height(p.x, p.z), R = Math.random;
    const sheared = how.kind === 'blast' || how.kind === 'shell' || how.kind === 'rotor', cut = sheared ? 0.4 + 0.6 * R() : 0.12;
    const f = { p, kind, yaw, how: how.kind, sx: s.sx, sy: s.sy, cut, L: K.H * s.sy - cut, x: p.x, y: y + cut, z: p.z, vx: 0, vy: 0, vz: 0, th: 0.03, om: 0.15, roll: p.rot, rollV: 0, t: 0, crack: 0, loose: false, hits: 0, still: false, gone: 0, tint: propTint(p), at: -1 };
    const dx = Math.sin(yaw), dz = Math.cos(yaw), size = 1.3 / Math.max(0.8, p.scale);
    if (how.kind === 'vehicle') {
      f.om = clamp(0.35 + 0.9 * (how.momentum || 0) / breaksAt(p), 0.5, 2.3); f.rollV = (R() - 0.5) * 1.1;
      this.leaves(p, 14, 0.85, { x: p.x - dx * 3, z: p.z - dz * 3, out: 2.2, up: 1.4 });
    } else if (how.kind === 'blast') {
      const k = clamp(how.power || 1, 0.6, 1.6) * size;
      f.vx = dx * 4.2 * k; f.vz = dz * 4.2 * k; f.vy = 4.4 * k; f.om = 1.5 + 1.3 * k * (0.7 + 0.6 * R()); f.rollV = (R() - 0.5) * 3.2; f.loose = true;
      this.leaves(p, 26, 1, { x: p.x - dx * 3, z: p.z - dz * 3, out: 8, up: 5 }); this.splinters(p.x, y + cut, p.z, 9);
    } else { f.crack = how.kind === 'edge' ? 0.55 : 0.3; f.om = 0.08; f.rollV = (R() - 0.5) * 0.5; this.splinters(p.x, y + 0.4 + cut, p.z, 5); }
    this._plant(p, kind, cut, sheared);
    this.falls.push(f); this.stats.falls++; if (sheared) this.stats.shorn++;
    if (this.falls.length > FALLEN) this._retire(0, true);
    return true;
  }

  _plant(p, kind, cut, sheared) {
    const M = this.down, w = SPECIES[KINDS[kind]].trunk * p.scale * 1.02 / 0.42, i = FALLEN + this._stump;
    this._stump = (this._stump + 1) % this.stumpCap;
    if (this.stumps < this.stumpCap) { this.stumps++; M.addInstance(this._stands[kind]); } else M.setGeometryIdAt(i, this._stands[kind]);
    _q.setFromAxisAngle(_up, p.rot * 1.7);
    M.setMatrixAt(i, _m.compose(_p.set(p.x, this.terrain.height(p.x, p.z), p.z), _q, _s.set(w, sheared ? cut * 1.15 : 0.3, w)));
    M.setColorAt(i, _cut.set(-9, 0, propTint(p), 1));
  }

  _fallStep(f, h) {
    const T = this.terrain, dx = Math.sin(f.yaw), dz = Math.cos(f.yaw), r = SPECIES[KINDS[f.kind]].trunk * f.sx * 0.8;
    f.t += h;
    if (f.loose) {
      f.vy -= G * h; f.x += f.vx * h; f.y += f.vy * h; f.z += f.vz * h;
      const g = T.height(f.x, f.z) + r;
      if (f.y < g) {
        f.y = g;
        if (f.vy < -2) { this._thud(f.x, g, f.z, 0.5); f.vy *= -0.24; } else f.vy = 0;
        // skids on along the slope
        const rub = Math.exp(-h * 5.5); f.vx *= rub; f.vz *= rub;
        if (Math.hypot(f.vx, f.vz) < 0.05) f.vx = f.vz = 0;
      }
    } else if (f.th > 1.05) {
      // the butt comes off its stump
      f.loose = true; f.vx = dx * 0.9; f.vz = dz * 0.9; f.vy = 0;
    }
    // over it goes about its butt until the crown lies on the ground, whatever its slope
    const reach = f.L * 0.8, crown = SPECIES[KINDS[f.kind]].crown[1] * f.sx, gy = T.height(f.x + dx * reach, f.z + dz * reach) + crown * 0.3;
    const rest = Math.PI / 2 - Math.atan2(gy - f.y, reach);
    f.om += 1.5 * G / f.L * Math.sin(Math.max(f.th, 0.02)) * (f.t < f.crack ? 0.12 : 1) * h;
    f.th += f.om * h;
    f.roll += f.rollV * h; f.rollV *= Math.exp(-h * (f.hits ? 4 : 0.6));
    if (f.th >= rest) {
      f.th = rest;
      if (f.om > 0.45) {
        if (!f.hits) { this.leavesAt(f.x + dx * reach, gy, f.z + dz * reach, f.kind, 22, crown, 2.6); this._thud(f.x + dx * reach, gy - crown * 0.3, f.z + dz * reach, 1.4); }
        f.hits++; f.om *= f.how === 'blast' ? -0.3 : -0.2;
      } else { f.om = 0; if (f.vy === 0 && !f.vx && !f.vz) f.still = true; }
    }
  }

  _thud(x, y, z, k) { const P = this.game.particles; if (P && P.dust) for (let i = 0; i < 3; i++) P.dust(x + (Math.random() - 0.5) * 2.4 * k, y + 0.2, z + (Math.random() - 0.5) * 2.4 * k, 1 + k); }

  _falls(dt) {
    const A = this.falls;
    // (the oldest make room before the pool is full: the crown goes, a bare log stays)
    if (A.length > FALLEN - 3 && !A[0].gone) A[0].gone = 0.001;
    for (let i = A.length - 1; i >= 0; i--) {
      const f = A[i];
      if (!f.still) for (let t = Math.min(dt, 0.1); t > 1e-6; t -= 1 / 60) this._fallStep(f, Math.min(t, 1 / 60));
      if (f.gone) { f.gone += dt * 1.2; if (f.gone >= 1) { this._retire(i, false); } }
    }
    const M = this.down;
    for (let i = 0; i < FALLEN; i++) {
      const f = A[i];
      if (!f) { if (i < this.lying) M.setVisibleAt(i, false); continue; }
      if (i >= this.lying) M.setVisibleAt(i, true);
      if (f.still && !f.gone && f.at === i) continue;   // (it lies where it lay)
      f.at = i;
      _axis.set(Math.cos(f.yaw), 0, -Math.sin(f.yaw));
      _q.setFromAxisAngle(_axis, f.th).multiply(_r.setFromAxisAngle(_up, f.roll));
      _m.compose(_p.set(f.x, f.y, f.z), _q, _s.set(f.sx, f.sy, f.sx)).multiply(_n.makeTranslation(0, -f.cut / f.sy, 0));
      M.setGeometryIdAt(i, this._lies[f.kind]); M.setMatrixAt(i, _m); M.setColorAt(i, _cut.set(f.cut / f.sy, f.gone, f.tint, 1));
    }
    this.lying = Math.min(A.length, FALLEN);
  }

  /** A fallen tree leaves the pool; its log stays (voxel-destruction.ts). */
  _retire(i) {
    const f = this.falls[i], L = Math.min(f.L, 7.5) * 0.92, V = this.game.voxels;
    this.falls.splice(i, 1);
    if (V && V.trees.log) V.trees.log(f.x, f.y, f.z, f.yaw, f.th, L, SPECIES[KINDS[f.kind]].trunk * f.sx, f.kind);
  }

  // ---------------------------------------------------------------- leaves in the air

  _chips() {
    // a folded lozenge, front and back: opaque and no thicker than a leaf
    const a = [0, 0, 0.1], b = [0.055, 0.022, 0], c = [0, 0, -0.1], d = [-0.055, 0.022, 0], g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, a, c, d, a, c, b, a, d, c].flat(), 3)); g.computeVertexNormals();
    const R = this.game.render, M = this.chips = new THREE.InstancedMesh(g, R.setupMaterial(new THREE.MeshLambertMaterial()), CHIPS);
    M.setColorAt(0, _c.setRGB(1, 1, 1)); M.count = 0; M.visible = false; M.frustumCulled = false; M.name = 'trees: leaves';
    M.instanceMatrix.setUsage(THREE.DynamicDrawUsage); M.instanceColor.setUsage(THREE.DynamicDrawUsage);
    R.scene.add(M);
    this.C = { n: 0, x: new Float32Array(CHIPS), y: new Float32Array(CHIPS), z: new Float32Array(CHIPS), vx: new Float32Array(CHIPS), vy: new Float32Array(CHIPS), vz: new Float32Array(CHIPS), life: new Float32Array(CHIPS),
      spin: new Float32Array(CHIPS), size: new Float32Array(CHIPS), cx: new Float32Array(CHIPS), cz: new Float32Array(CHIPS), swirl: new Float32Array(CHIPS), col: new Uint8Array(CHIPS) };
  }

  /** `n` leaves off the crown of `p`. `air`: what tears them off. */
  leaves(p, n, spread, air) {
    const k = KINDS.indexOf(treeSpecies(p.id)), K = SPECIES[KINDS[k]].crown, s = p.scale;
    this.leavesAt(p.x, p.y + K[0] * s, p.z, k, n, K[1] * s * spread, 0, air, K[2] * s * spread);
  }

  leavesAt(x, y, z, kind, n, r, burst, air = null, ry = r * 0.5) {
    const cam = this.game.render.camera;
    if ((x - cam.position.x) ** 2 + (z - cam.position.z) ** 2 > LEAF_DIST ** 2) return;
    _sph.center.set(x, y, z); _sph.radius = r + 5;
    if (!this.field._frustum.intersectsSphere(_sph)) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, u = 0.6 + 0.4 * Math.random(), v = Math.random() * 2 - 1, q = Math.sqrt(1 - v * v) * u;
      const px = x + Math.cos(a) * r * q, py = y + v * ry * u, pz = z + Math.sin(a) * r * q;
      let vx = Math.cos(a) * burst * q, vy = burst ? 1 + Math.random() * burst : 0, vz = Math.sin(a) * burst * q;
      if (air) { const dx = px - air.x, dz = pz - air.z, d = Math.hypot(dx, dz) || 1, o = air.out * (0.5 + 0.8 * Math.random()); vx += dx / d * o; vz += dz / d * o; vy += air.up * (0.3 + Math.random()); }
      this._chip(px, py, pz, vx, vy, vz, kind * 5 + (Math.random() * 3 | 0), 3 + Math.random() * 3, 1.3 + Math.random() * 1.1, air && air.swirl ? air : null);
    }
  }

  splinters(x, y, z, n) {
    const cam = this.game.render.camera.position;
    if ((x - cam.x) ** 2 + (z - cam.z) ** 2 > LEAF_DIST ** 2) return;
    for (let i = 0; i < n; i++) this._chip(x, y, z, (Math.random() - 0.5) * 7, 2 + Math.random() * 4, (Math.random() - 0.5) * 7, 3 + (Math.random() * 2 | 0), 1.4 + Math.random(), 1.2 + Math.random(), null);
  }

  _chip(x, y, z, vx, vy, vz, col, life, size, air) {
    const C = this.C, i = C.n < CHIPS ? C.n++ : (Math.random() * CHIPS) | 0;
    C.x[i] = x; C.y[i] = y; C.z[i] = z; C.vx[i] = vx; C.vy[i] = vy; C.vz[i] = vz; C.life[i] = life; C.size[i] = size; C.spin[i] = Math.random() * 40; C.col[i] = col;
    C.swirl[i] = air ? air.swirl : 0; C.cx[i] = air ? air.x : 0; C.cz[i] = air ? air.z : 0;
    this.stats.chips++;
  }

  _fly(dt) {
    const C = this.C, M = this.chips, T = this.terrain;
    if (!C.n) { M.visible = false; M.count = 0; return; }
    const drag = Math.exp(-dt * 1.9), h = Math.min(dt, 0.1), A = M.instanceMatrix.array;
    for (let i = 0; i < C.n; i++) {
      C.life[i] -= h;
      if (C.life[i] <= 0) {
        const j = --C.n;
        if (j !== i) for (const k in C) if (k !== 'n') C[k][i] = C[k][j];
        i--; continue;
      }
      if (C.swirl[i] > 0.2) {
        // round the rotor's axis and out, slower the longer it lasts
        const dx = C.x[i] - C.cx[i], dz = C.z[i] - C.cz[i], d = Math.hypot(dx, dz) + 0.3, w = C.swirl[i], k = 1 - Math.exp(-h * 4);
        C.vx[i] += (-dz / d * w + dx / d * w * 0.3 - C.vx[i]) * k; C.vz[i] += (dx / d * w + dz / d * w * 0.3 - C.vz[i]) * k;
        C.swirl[i] *= Math.exp(-h * 0.75);
      } else { C.vx[i] *= drag; C.vz[i] *= drag; }
      // flutters down at a metre or so a second
      C.vy[i] += (-1.5 + 0.7 * Math.sin(this.time * 5 + C.spin[i]) - C.vy[i]) * (1 - Math.exp(-h * 1.7));
      C.x[i] += C.vx[i] * h; C.y[i] += C.vy[i] * h; C.z[i] += C.vz[i] * h;
      const g = T.height(C.x[i], C.z[i]) + 0.04, down = C.y[i] <= g;
      if (down) { C.y[i] = g; C.vx[i] = C.vz[i] = C.vy[i] = 0; C.swirl[i] = 0; C.life[i] = Math.min(C.life[i], 1.6); } else C.spin[i] += h * (5 + (i % 5));
      const s = C.size[i] * Math.min(1, C.life[i] * 2.5), a = C.spin[i];
      _m.compose(_p.set(C.x[i], C.y[i], C.z[i]), _q.setFromEuler(down ? _e.set(0, a, 0) : _e.set(a * 1.1, a * 0.7, Math.sin(a) * 0.8)), _s.set(s, s, s)).toArray(A, i * 16);
      M.instanceColor.setXYZ(i, LEAF[C.col[i] / 5 | 0][C.col[i] % 5].r, LEAF[C.col[i] / 5 | 0][C.col[i] % 5].g, LEAF[C.col[i] / 5 | 0][C.col[i] % 5].b);
    }
    M.count = C.n; M.visible = C.n > 0;
    M.instanceMatrix.clearUpdateRanges(); M.instanceMatrix.addUpdateRange(0, C.n * 16); M.instanceMatrix.needsUpdate = true;
    M.instanceColor.clearUpdateRanges(); M.instanceColor.addUpdateRange(0, C.n * 3); M.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------- frame

  update(dt, cam) {
    this.time += dt;
    const air = this.field.air.value;
    air.x = this.time % 3600;
    let any = this._wash(dt, cam);
    const at = this.field.blastAt.value, k = this.field.blastK.value;
    this.blasts.forEach((b, i) => { const age = this.time - b.t, on = age < 5; k[i] = on ? b.k : 0; if (on) { any = true; at[i].set(b.x, b.z, age, b.r); } });
    air.w = any ? 1 : 0;
    this._lean(dt, cam); this._falls(dt); this._fly(dt);
  }
}
