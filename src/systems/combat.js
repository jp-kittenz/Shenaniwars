import { settle } from '../core/shape.ts';
import { hypot2, hypot3 } from '../core/math.js';
import { airMissileStep, airMissileLaunch, missileStats } from './missile-guidance.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../core/config.js';
import { Pool } from '../core/pool.js';
import { MASK_SHOT } from './physics.js';
import { MenGrid } from './men-grid.js';
import { impactPoint, telQueue, telState } from '../entities/tel-launch.js';
import { ammoOf, AmmoKind, penetrationAt, waterLethality, reflect, propArmour, buildingArmour, wallResidual, wallThickness, SUPPRESSION } from './ballistics.ts';
import { EXIT } from '../entities/vehicle-damage.ts';
import { How, Charge } from './explosions.js';

const _d = new THREE.Vector3();
/** Near tier: the weapon body's muzzle and bore (world). */
const _muzO = new THREE.Vector3(), _boreP = new Float64Array(3), _boreD = new Float64Array(3);
/** How far (rad) the bore may pull a shot off the aim: the physical sway of the rifle in the hands. */
const BORE_PULL = 0.035;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _t = new THREE.Vector3();
const _mp = new THREE.Vector3();
const _md = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _up = new THREE.Vector3(0, 1, 0), _vr = new THREE.Vector3();
const PROJECTILES = 128;

/** Ray vs sphere; returns entry distance or -1. */
function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz;
  const t = lx * dx + ly * dy + lz * dz;
  if (t < 0) return -1;
  const d2 = lx * lx + ly * ly + lz * lz - t * t;
  if (d2 > r * r) return -1;
  return t - Math.sqrt(r * r - d2);
}

/** Can this soldier be hit by small arms (not sealed inside a vehicle)? */
const exposed = (s) => s.alive && (!s.vehicle || s.vehicle.seatExposed(s.seat));

/** Hit-sphere centres for a soldier's stance: head, torso, legs (xyz each) + bounding centre y. */
const _hs = new Float32Array(10);
function hitLayout(s) {
  const p = s.pos;
  if (s.stance === 2 && !s.vehicle) {
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
    _hs[0] = p.x + fx * 0.65; _hs[1] = p.y + 0.36; _hs[2] = p.z + fz * 0.65;
    _hs[3] = p.x; _hs[4] = p.y + 0.3; _hs[5] = p.z;
    _hs[6] = p.x - fx * 0.75; _hs[7] = p.y + 0.22; _hs[8] = p.z - fz * 0.75;
    _hs[9] = p.y + 0.3;
  } else {
    // Seated (open vehicle, riding on a hull) is about as tall as kneeling.
    const k = s.vehicle ? 0.62 : s.stance === 1 ? 0.7 : s.stance === 3 ? 0.66 : 1;
    _hs[0] = p.x; _hs[1] = p.y + 1.62 * k; _hs[2] = p.z;
    _hs[3] = p.x; _hs[4] = p.y + 1.12 * k; _hs[5] = p.z;
    _hs[6] = p.x; _hs[7] = p.y + 0.45 * k; _hs[8] = p.z;
    _hs[9] = p.y + 0.95 * k;
  }
  return _hs;
}
/** Near-miss candidates of one hitscan shot (soldier index, distance along the ray, miss distance). */
const NEAR = new Int32Array(24);
const NEAR_T = new Float32Array(24);
const NEAR_D = new Float32Array(24);

/**
 * @typedef {Object} Projectile
 * @property {number} slot
 * @property {THREE.Vector3} pos @property {THREE.Vector3} vel
 * @property {number} life @property {number} age @property {number} [fxAcc]  exhaust emission accumulator (m)
 * @property {import('../entities/weapons.js').WeaponDef} def
 * @property {import('../entities/soldier.js').Soldier|null} shooter
 * @property {any} excludeBody
 * @property {any} target            locked aircraft for 'air' missiles
 * @property {any} guide             launching vehicle for 'guided' missiles
 * @property {number} mount
 */

/**
 * @typedef {Object} FireOptions
 * @property {import('../entities/vehicle.js').Vehicle} [vehicle]  launching vehicle (inherits its velocity)
 * @property {number} [mount]   mount index (guided missiles follow its aim)
 * @property {any} [lock]       target for air-to-air / surface-to-air missiles
 * @property {any} [air]        aircraft a gun round was laid on with lead (resolved against its motion, _airShot)
 */

/** Fields of a shell or missile that hold fractions, and those only some of them have (see core/shape.ts). */
const SHOT_LATE = ['point', 'tvx', 'tvy', 'tvz', 'tax', 'tay', 'taz', 'cmT', 'stalled', 'gLoad', 'fxAcc', 'lost', 'skin', 'weap', '_navThr'];
const SHOT = ['life', 'age', 'energy', 'flown', '_engT', '_r0', '_fl0', 'gax', 'gay', 'gaz', 'ax', 'ay', 'az', 'tvx', 'tvy', 'tvz', 'tax', 'tay', 'taz', 'cmT', 'gLoad', 'fxAcc'];

/**
 * Everything that deals damage: hitscan fire (with optional explosive
 * splash), pooled ballistic / guided / homing projectiles and bombs, blast
 * damage, destructible props, kills and vehicle destruction.
 */
export class CombatSystem {
  /** @param {import('./game.js').Game} game */
  constructor(game) {
    this.game = game;
    /** Gun rounds in flight at aircraft (see _airShot) and the spare records. */
    this._airLive = []; this._airRounds = [];
    /** Who a shell could touch on its way (update). */
    this._men = new MenGrid();
    // Rocket / missile body: olive tube, ogive nose, four tail fins (bullets are hitscan tracers, not projectiles).
    const mat = new THREE.MeshLambertMaterial({ color: 0x59604a });
    const parts = [new THREE.CylinderGeometry(0.075, 0.075, 0.8, 8).rotateX(Math.PI / 2), new THREE.ConeGeometry(0.075, 0.28, 8).rotateX(Math.PI / 2).translate(0, 0, 0.54)];
    for (let k = 0; k < 4; k++) parts.push(new THREE.BoxGeometry(0.012, 0.2, 0.16).translate(0, 0.12, -0.32).rotateZ((k * Math.PI) / 2));
    this.projMesh = new THREE.InstancedMesh(mergeGeometries(parts.map((g) => g.toNonIndexed())), mat, PROJECTILES);
    this.projMesh.frustumCulled = false;
    this.projMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < PROJECTILES; i++) this.projMesh.setMatrixAt(i, _zero);
    game.render.scene.add(this.projMesh);
    /** @type {Pool<Projectile>} */
    this.projectiles = new Pool(PROJECTILES, (i) => ({
      slot: i, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, age: 0, def: /** @type {any} */ (null),
      shooter: null, excludeBody: null, target: null, guide: null, mount: 0, flareChecked: false, proxHit: null, vls: null, energy: 1, flown: 0, launcher: null, lostWhy: null, _eng: null, _engT: null, _defLog: null, _r0: 0, _fl0: 0, gax: 0, gay: 0, gaz: 0, ax: 0, ay: 0, az: 0, armDark: false,
    }));
    for (const p of this.projectiles.items) settle(p, SHOT, SHOT_LATE, SHOT);
    game.bus.on('vehicle:destroyed', (v, attacker) => this._onVehicleDestroyed(v, attacker));
    /** Milestone 5 ballistics counters: vehicle hit outcomes (index = Outcome), exit rays, walls punched. */
    /** Air-target missile counters (missile-guidance.js: launches, stalls, gimbal breaks, decoys, notch, clutter, fuzes). */
    this.missileStats = missileStats;
    this.stats = { hitsSoldier: 0, vehHits: [0, 0, 0, 0, 0], exitRays: 0, wallPunch: 0, shellExits: 0, shellRicochets: 0, ffHolds: 0 };
    /** M2-3: the hit point of the round being resolved (hitscan), for the anatomy zone. */
    this._hpx = 0; this._hpy = 0; this._hpz = 0; this._hpSet = false; this._blastK = 0;
    settle(this, ['_flown', '_nx', '_ny', '_nz', '_hpx', '_hpy', '_hpz'], ['_lastDir', '_hasN', '_flown', '_lastDirect', '_lastDef', '_facts', '_nx', '_ny', '_nz', 'craters']);
  }

  /**
   * Fires if the weapon is ready: one round, or, of an automatic gun faster than the frames, every round that has come
   * due since the last frame (`weapon.volley` says how many).
   * @param {import('../entities/soldier.js').Soldier} shooter
   * @param {import('../entities/weapons.js').WeaponState} weapon
   * @param {THREE.Vector3} origin @param {THREE.Vector3} dir  unit aim direction
   * @param {number} [spreadMul]
   * @param {FireOptions} [opts]
   * @returns {boolean} whether a round left the barrel
   */
  fire(shooter, weapon, origin, dir, spreadMul = 1, opts) {
    if (!this._fireOne(shooter, weapon, origin, dir, spreadMul, opts, false)) return false;
    weapon.volley = 1;
    while (weapon.def.auto && weapon.cooldown <= 0 && this._fireOne(shooter, weapon, origin, dir, spreadMul, opts, true)) weapon.volley++;
    return true;
  }

  /** One round. `more`: a further one of the same frame (one report is heard for them all). */
  _fireOne(shooter, weapon, origin, dir, spreadMul, opts, more) {
    if (weapon.def.type === 'light' || !weapon.canFire()) return false;
    // (a swimmer has both arms in the water and every gun slung)
    if (shooter && shooter.swimming && !shooter.vehicle) return false;
    const def = weapon.def, g = this.game;
    if ((def.homing === 'air' || def.homing === 'arm') && !(opts && opts.lock && opts.lock.alive)) return false;
    // Shoot-look-shoot: a launcher (AI or player) keeps at most two missiles in the air at one target; it fires again
    // once those have hit or gone wide (a ripple of the whole 12-round magazine at one jet killed nearly every sortie).
    if (def.homing === 'air') {
      const lv = opts && opts.vehicle ? opts.vehicle : shooter.vehicle, P = this.projectiles.items;
      let n = 0;
      for (let i = 0; i < this.projectiles.active; i++) { const q = P[i]; if (q.target === opts.lock && q.def && q.def.homing === 'air' && (q.launcher === lv && lv ? true : q.shooter === shooter)) n++; }
      if (n >= 2) { this.stats.salvoHeld = (this.stats.salvoHeld || 0) + 1; return false; }
    }
    // An anti-radiation shot is one round per emitter until it has landed.
    if (def.homing === 'arm') {
      const P = this.projectiles.items;
      for (let i = 0; i < this.projectiles.active; i++) if (P[i].target === opts.lock && P[i].def && P[i].def.homing === 'arm') return false;
    }
    weapon.consume();
    let bloom = 1;
    if (!shooter.vehicle && shooter.id !== undefined) {
      if (g.pose) g.pose.recoil(shooter.id, def.recoil || 0, (Math.random() - 0.5) * (def.recoil || 0), g.soldierRenderer ? g.soldierRenderer._time : 0);
      // M2-2 70-30 recoil: this shot's cone carries the bloom of the ones before it; then the new kick lands.
      if (g.recoil) { bloom = g.recoil.spreadMul(shooter.id); g.recoil.fire(shooter.id, def, shooter.stance === 2 ? 0.55 : shooter.stance === 3 ? 0.7 : shooter.stance === 1 ? 0.8 : 1); }
    }
    const spread = def.spread * spreadMul * bloom;
    _d.set(dir.x + (Math.random() - 0.5) * 2 * spread, dir.y + (Math.random() - 0.5) * 2 * spread, dir.z + (Math.random() - 0.5) * 2 * spread).normalize();
    const vehicle = opts && opts.vehicle ? opts.vehicle : shooter.vehicle;
    if (def.vls && vehicle && telState(vehicle)) {
      // Vertical launch: the fire order sets the impact point (from the aim, not the erector) and queues the
      // missile; the launcher erects and fires it (tel-launch.js → launchVertical).
      const seat = vehicle.operatorSeat(opts && opts.mount !== undefined ? opts.mount : 0);
      const yaw = vehicle.aimYaw[seat], pitch = vehicle.aimPitch[seat], cp = Math.cos(pitch);
      _d.set(Math.sin(yaw) * cp + (Math.random() - 0.5) * 2 * spread, Math.sin(pitch), Math.cos(yaw) * cp + (Math.random() - 0.5) * 2 * spread).normalize();
      telQueue(vehicle, impactPoint(g, origin, _d, /** @type {number} */ (def.speed), /** @type {number} */ (def.gravity)), shooter);
      if (shooter.isPlayer) g.bus.emit('notice', vehicle.tel.erect < 1 ? 'HALT — ERECTING LAUNCHER' : 'LAUNCH SEQUENCE');
      return true;
    }
    // Near tier: the round leaves the physical barrel — from its muzzle, pulled off the aim by where the bore really
    // points (the rifle swaying in the hands, recoil not yet recovered), up to BORE_PULL.
    if (!vehicle && g.bipeds && shooter.id !== undefined && g.bipeds.muzzle(shooter, _boreP, _boreD)) {
      origin = _muzO.set(_boreP[0], _boreP[1], _boreP[2]);
      let ex = _boreD[0] - _d.x, ey = _boreD[1] - _d.y, ez = _boreD[2] - _d.z;
      const el = hypot3(ex, ey, ez);
      if (el > BORE_PULL) { ex *= BORE_PULL / el; ey *= BORE_PULL / el; ez *= BORE_PULL / el; }
      _d.set(_d.x + ex, _d.y + ey, _d.z + ez).normalize();
      g.bipeds.kick(shooter, Math.min(12, 2.5 * (def.recoil || 0.007) / 0.007));
    }
    const exclude = vehicle ? vehicle.body : undefined;
    shooter.spotted = 2.5;
    shooter.muzzleFlash = 0.05; shooter.lastShotT = g.time;
    if (!more) g.bus.emit('sound', def.sound, origin.x, origin.y, origin.z);
    if (shooter.isPlayer && !vehicle && def.type === 'hitscan') g.bus.emit('sound', 'casing', origin.x, shooter.pos.y, origin.z);
    g.bus.emit('noise', origin.x, origin.z, (def.type === 'hitscan' ? CONFIG.ai.hearRange : CONFIG.ai.hearRange * 1.6) * (def.quiet || 1), shooter.team, shooter.id);
    const big = def.type === 'projectile' ? (def.size || 1) * 2.2 : def.splash ? 1.6 : 1;
    if (!def.drop && !(shooter.isPlayer && !shooter.vehicle)) {
      g.particles.muzzleFlash(origin.x + _d.x * 0.3, origin.y + _d.y * 0.3, origin.z + _d.z * 0.3, _d.x, _d.y, _d.z, big);
    }
    if (def.type === 'hitscan') { if (!(opts && opts.air && this._airShot(shooter, def, origin, _d, opts.air, weapon))) this._hitscan(shooter, def, origin, _d, exclude, weapon); }
    else this._launch(shooter, def, origin, _d, exclude, vehicle, opts);
    if (g.airLedger && def.homing !== 'air') { const fv = vehicle || (shooter && shooter.vehicle); if (fv && fv.isAircraft) g.airLedger.shot(fv, def); }
    return true;
  }

  /**
   * A gun round laid on an aircraft with lead: the round flies at the weapon's muzzle velocity (def.mv, 900 m/s by
   * default) and drops under gravity while the aircraft flies on. Its fate is settled when it gets there, not when
   * it is fired: a round whose path passes anywhere near the aircraft's predicted track is kept in flight (pending)
   * and checked at its arrival time against where the aircraft really is then — so a turn, pull or bunt after the
   * burst left the gun throws it off (resolving at the trigger pull against a straight-line extrapolation made
   * every round a gunner laid true a hit, whatever the pilot did). Hit radius: the presented cross-section (0.84 of
   * the mean half extent, plus a quarter of the HE-I splash: no proximity fuze). Out to def.airRange (else
   * def.range); energy falls to 55 % at the end.
   * @returns {boolean} the round is accounted for (in flight, or a miss into open sky); false: resolve as a ground shot
   */
  _airShot(shooter, def, o, d, v, weapon) {
    if (!v || !v.alive || !v.isAircraft || !v.vel) return false;
    const g = this.game, mv = def.mv || 900, reach = def.airRange || def.range, st = this.stats;
    const rx = v.pos.x - o.x, ry = v.pos.y - o.y, rz = v.pos.z - o.z;
    const wx = v.vel.x - d.x * mv, wy = v.vel.y - d.y * mv, wz = v.vel.z - d.z * mv, ww = wx * wx + wy * wy + wz * wz;
    const tMax = reach / mv;
    let t = ww > 1e-6 ? -(rx * wx + ry * wy + rz * wz) / ww : 0;
    t = t < 0 ? 0 : t > tMax ? tMax : t;
    const mx = rx + wx * t, my = ry + wy * t + 4.905 * t * t, mz = rz + wz * t;
    const h = v.def.half, R = (h[0] + h[1] + h[2]) * 0.28 + (def.splash || 0) * 0.25;
    st.airShots = (st.airShots || 0) + 1;
    if (def.airRange) st.aaGunShots = (st.aaGunShots || 0) + 1;
    if (def.auto && weapon && ((weapon.shot | 0) % 5) === 0) g.particles.tracer(o.x + d.x * 1.2, o.y + d.y * 1.2, o.z + d.z * 1.2, d.x, d.y, d.z, Math.min(mv * t, 1500));
    // Nowhere near even if the aircraft held its course (beyond what it could manoeuvre into in the time): a miss.
    const slack = R + 0.5 * 60 * t * t;
    if (mx * mx + my * my + mz * mz > slack * slack) return d.y > 0.06;
    // Terrain between the gun and the meeting point stops it (the ground ray takes over).
    const hx = v.pos.x + v.vel.x * t, hy = v.pos.y + v.vel.y * t, hz = v.pos.z + v.vel.z * t;
    if (!g.physics.losClear(o.x, o.y, o.z, hx, hy, hz)) return false;
    if (v.occupied && v.team === shooter.team) return true;
    const q = this._airRounds.pop() || {};
    q.shooter = shooter; q.def = def; q.v = v; q.ox = o.x; q.oy = o.y; q.oz = o.z; q.dx = d.x; q.dy = d.y; q.dz = d.z;
    q.mv = mv; q.t = t; q.at = g.time + t; q.R = R; q.tMax = tMax;
    this._airLive.push(q);
    return true;
  }

  /** Pending gun rounds at aircraft: each is checked at its arrival time against where the aircraft is then. */
  _airRoundsUpdate() {
    const g = this.game, L = this._airLive, now = g.time;
    for (let i = L.length - 1; i >= 0; i--) {
      const q = L[i];
      if (now < q.at) continue;
      L[i] = L[L.length - 1]; L.pop(); this._airRounds.push(q);
      const v = q.v;
      if (!v.alive || !v.vel) continue;
      // The round at its arrival time, and the aircraft then (backed off by the part of the step past it); the
      // closest approach within a step either side (a round covers ~30 m a step).
      const t = q.t, late = now - q.at, mv = q.mv;
      const px = q.ox + q.dx * mv * t, py = q.oy + q.dy * mv * t - 4.905 * t * t, pz = q.oz + q.dz * mv * t;
      const ax = v.pos.x - v.vel.x * late, ay = v.pos.y - v.vel.y * late, az = v.pos.z - v.vel.z * late;
      const rx = ax - px, ry = ay - py, rz = az - pz;
      const wx = v.vel.x - q.dx * mv, wy = v.vel.y - q.dy * mv, wz = v.vel.z - q.dz * mv, ww = wx * wx + wy * wy + wz * wz;
      let s = ww > 1e-6 ? -(rx * wx + ry * wy + rz * wz) / ww : 0;
      s = s < -0.05 ? -0.05 : s > 0.05 ? 0.05 : s;
      const mx = rx + wx * s, my = ry + wy * s, mz = rz + wz * s;
      if (mx * mx + my * my + mz * mz > q.R * q.R) continue;
      this._airHit(q.shooter, q.def, v, q.dx, q.dy, q.dz, q.R, t, q.tMax, mv);
    }
  }

  _airHit(shooter, def, v, dx, dy, dz, R, t, tMax, mv) {
    const g = this.game, st = this.stats, d = { x: dx, y: dy, z: dz };
    if (v.occupied && shooter && v.team === shooter.team) return;
    const mul = def.vsVehicle[v.def.armor] || 0, leth = 1 - 0.45 * (t / tMax), V = g.vdmg;
    if (mul > 0) {
      g.particles.sparks(v.pos.x, v.pos.y, v.pos.z, 3);
      if (V) V.hit(v, def, def.damage * mul * leth, shooter, v.pos.x - d.x * R, v.pos.y - d.y * R, v.pos.z - d.z * R, d.x, d.y, d.z, -d.x, -d.y, -d.z, mv * t, 0, null);
      else v.damage(def.damage * mul * leth, shooter);
      if (shooter && shooter.isPlayer) g.bus.emit('hit', false, false);
    }
    st.airHits = (st.airHits || 0) + 1;
    if (def.airRange) st.aaGunHits = (st.aaGunHits || 0) + 1;
  }

  /**
   * Hitscan round (Milestone 5 ballistics): up to four segments. A segment ends at a soldier, a vehicle (armour is
   * resolved by vehicle-damage.ts: ricochets bounce on with 45 % energy, over-penetrations leave the far side), a
   * thin obstacle the round can punch through (timber, tents, sheet metal, brick for heavy rounds), or anything
   * else. Penetration and lethality fall with range, and 45× faster under water.
   */
  _hitscan(shooter, def, o, d, exclude, weapon = null) {
    const g = this.game, A = ammoOf(def.id), wl = CONFIG.world.waterLevel, V = g.vdmg;
    const chem = A.kind === AmmoKind.HEAT;
    let ox = o.x, oy = o.y, oz = o.z, dx = d.x, dy = d.y, dz = d.z, flown = 0, energy = 1, water = 0;
    /** @type {any} */
    let excl = exclude;
    /** @type {any} */
    let lastHit = null;
    for (let seg = 0; seg < 4; seg++) {
      const range = def.range - flown;
      if (range < 1 || energy < 0.08) break;
      const res = g.physics.castRay(ox, oy, oz, dx, dy, dz, range, MASK_SHOT, excl);
      let best = res.toi;
      const target = res.target, nx = res.nx, ny = res.ny, nz = res.nz, worldHit = res.hit;
      /** @type {import('../entities/soldier.js').Soldier|null} */
      let victim = null;
      let head = false;
      let nNear = 0;
      const list = g.soldiers;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.team === shooter.team || !exposed(s) || s === lastHit) continue;
        const p = s.pos;
        // Near-miss bookkeeping (suppression): the supersonic crack within 2.5 m of the chest.
        const lx = p.x - ox, ly = p.y + 1 - oy, lz = p.z - oz, along = lx * dx + ly * dy + lz * dz;
        if (along > 0 && along < range && nNear < NEAR.length) {
          const miss2 = lx * lx + ly * ly + lz * lz - along * along;
          if (miss2 < SUPPRESSION.crackR * SUPPRESSION.crackR) { NEAR[nNear] = i; NEAR_T[nNear] = along; NEAR_D[nNear] = Math.sqrt(Math.max(0, miss2)); nNear++; }
        }
        const h = hitLayout(s);
        // Cheap bounding test before the three hit spheres (raySphere, written out: every man on the map, at every round).
        const bx = p.x - ox, by = h[9] - oy, bz = p.z - oz, bt = bx * dx + by * dy + bz * dz;
        if (bt < 0) continue;
        const bd = bx * bx + by * by + bz * bz - bt * bt;
        if (bd > 1.15 * 1.15 || bt - Math.sqrt(1.15 * 1.15 - bd) < 0) continue;
        let t = raySphere(ox, oy, oz, dx, dy, dz, h[0], h[1], h[2], 0.23);
        const isHead = t >= 0;
        if (t < 0) t = raySphere(ox, oy, oz, dx, dy, dz, h[3], h[4], h[5], 0.42);
        if (t < 0) t = raySphere(ox, oy, oz, dx, dy, dz, h[6], h[7], h[8], 0.36);
        if (t >= 0 && t < best) { best = t; victim = s; head = isHead; }
      }
      if (g.ai) {
        for (let k = 0; k < nNear; k++) {
          const s = list[NEAR[k]];
          if (s === victim || NEAR_T[k] > best + 2) continue;
          g.ai.onSuppress(s.id, (0.06 + def.damage * 0.004) * (1.4 - NEAR_D[k] / SUPPRESSION.crackR) * Math.max(0.3, energy), ox, oz);
        }
      }
      const hx = ox + dx * best, hy = oy + dy * best, hz = oz + dz * best;
      const SS = g.soundscape;
      if (SS && !shooter.isPlayer) SS.flyby(ox, oy, oz, dx, dy, dz, best, def);
      // Water on this segment: the part of the path below the surface.
      if (oy < wl || hy < wl) {
        if (oy < wl && hy < wl) water += best;
        else { const tw = (wl - oy) / (hy - oy || 1e-6); water += oy < wl ? best * tw : best * (1 - tw); }
      }
      // Tracer every fifth round of an automatic weapon (belts and magazines loaded 1-in-5); single-shot rifles fire
      // ball (the player's own shots always streak, as aiming feedback). Offset so the player's own tracers do not
      // start inside the camera.
      if (seg === 0 && shooter.isPlayer && !shooter.vehicle && shooter._muzzle && best > 2) {
        // the player's own: out of the real muzzle of the gun in his hands, to where the round goes
        const m = shooter._muzzle, ex = hx - m.x, ey = hy - m.y, ez = hz - m.z, el = hypot3(ex, ey, ez) || 1;
        g.particles.tracer(m.x, m.y, m.z, ex / el, ey / el, ez / el, el, 1);
      } else if (seg === 0 && (shooter.isPlayer || (def.auto && weapon && ((weapon.shot | 0) % 5) === 0))) g.particles.tracer(ox + dx * 1.2, oy + dy * 1.2 - (shooter.isPlayer && !shooter.vehicle ? 0.12 : 0), oz + dz * 1.2, dx, dy, dz, best - 1.2);
      flown += best;
      const leth = energy * waterLethality(A, water);
      if (victim) {
        if (!g.traumaFx) g.particles.impact(hx, hy, hz, -dx, 0.4, -dz, 0.45, 0.06, 0.05);
        if (SS) SS.impact('flesh', hx, hy, hz);
        this._hpx = hx; this._hpy = hy; this._hpz = hz; this._hpSet = true;
        this.damageSoldier(victim, def.damage * (head ? def.headMul : 1) * leth, shooter, dx, dy, dz, head, def.name);
        this._hpSet = false;
        this.stats.hitsSoldier++;
        // High-powered rounds pass through a body (a low-penetration bullet stops).
        const pLeft = penetrationAt(A, flown, water) * energy - 8;
        if (pLeft > 6 && def.damage >= 45 && !def.splash) { energy *= 0.5; lastHit = victim; ox = hx + dx * 0.6; oy = hy + dy * 0.6; oz = hz + dz * 0.6; continue; }
        if (def.splash) this.blast(hx, hy, hz, def.splash, def.damage * 0.6 * leth, shooter, def.name, false);
        return;
      }
      if (!worldHit || !target) return;
      if (target.kind === 'vehicle') {
        g.particles.sparks(hx, hy, hz, 3);
        const v = target.ref, mul = def.vsVehicle[v.def.armor];
        if (!v.alive || (v.occupied && v.team === shooter.team)) { if (def.splash) this.blast(hx, hy, hz, def.splash, def.damage * 0.6 * leth, shooter, def.name, false); return; }
        if (shooter.isPlayer && mul > 0) g.bus.emit('hit', false, false);
        const out = V ? V.hit(v, def, def.damage * mul * leth, shooter, hx, hy, hz, dx, dy, dz, nx, ny, nz, flown, water, null) : (v.damage(def.damage * mul * leth, shooter), 3);
        this.stats.vehHits[out] = (this.stats.vehHits[out] || 0) + 1;
        if (SS) SS.impact(out === 1 ? 'ricochet' : def.damage >= 60 ? 'clang' : 'impMetal', hx, hy, hz);
        if (out === 1) {
          // Ricochet: off along the reflected path with 45 % of the energy.
          const r = reflect(dx, dy, dz, nx, ny, nz);
          dx = r[0]; dy = r[1]; dz = r[2]; energy *= 0.45; ox = hx + dx * 0.2; oy = hy + dy * 0.2; oz = hz + dz * 0.2; excl = v.body; lastHit = null;
          g.particles.sparks(hx, hy, hz, 6);
          continue;
        }
        if (V && EXIT.ok) {
          ox = EXIT.x; oy = EXIT.y; oz = EXIT.z; dx = EXIT.dx; dy = EXIT.dy; dz = EXIT.dz; energy *= EXIT.frac; excl = v.body; lastHit = null;
          this.stats.exitRays++;
          continue;
        }
        if (def.splash) this.blast(hx, hy, hz, def.splash, def.damage * 0.6 * leth, shooter, def.name, false);
        return;
      }
      if (target.kind === 'ship') {
        // a warship's plating: small arms spark off it; cannon rounds hole it (splash rounds through the blast below)
        g.particles.sparks(hx, hy, hz, 3);
        if (SS) SS.impact(def.damage >= 60 ? 'clang' : 'impMetal', hx, hy, hz);
        if (!def.splash && g.ships) g.ships.onHit(target.ref, def, def.damage * leth, shooter, hx, hy, hz);
        if (def.splash) this.blast(hx, hy, hz, def.splash, def.damage * 0.6 * leth, shooter, def.name, false);
        return;
      }
      const prop = target.kind === 'prop', bld = target.kind === 'building';
      if (SS && !def.splash) SS.impact(hy < wl + 0.2 && !prop && !bld ? 'splashS' : bld ? 'impHard' : prop ? 'impWood' : 'impDirt', hx, hy, hz);
      if (!def.splash) g.particles.impact(hx, hy, hz, nx, ny, nz, prop || bld ? 0.35 : 0.3, prop || bld ? 0.33 : 0.24, prop || bld ? 0.3 : 0.14);
      if (prop && target.ref.destructible) this.damageProp(target.ref, def.damage * leth * (def.splash ? 1 : 0.3));
      if (bld && g.structures) g.structures.onBulletHit(target.ref, hx, hy, hz);
      if (g.voxels && bld) g.voxels.impact(target.ref, hx, hy, hz, dx, dy, dz, def.damage * leth * (def.splash ? 2 : 0.25), 0);
      // Thin obstacles: punch through and carry on with what is left.
      const packed = prop ? propArmour(target.ref.type) : bld ? buildingArmour(target.ref.type) : 0;
      if (packed && !def.splash) {
        const cosT = -(dx * nx + dy * ny + dz * nz);
        const p = penetrationAt(A, flown, water) * energy;
        const left = wallResidual(packed, p, cosT, chem);
        if (left > 0) {
          const th = wallThickness(packed) / Math.max(0.25, Math.abs(cosT)) + 0.04;
          energy *= Math.max(0.15, left / Math.max(1, p));
          ox = hx + dx * th; oy = hy + dy * th; oz = hz + dz * th; excl = undefined; lastHit = null;
          this.stats.wallPunch++;
          continue;
        }
      }
      if (def.splash) this.blast(hx, hy, hz, def.splash, def.damage * 0.6 * leth, shooter, def.name, false);
      return;
    }
  }

  /**
   * Vertical launch of round `round` from a TEL erector: cold-launch pop now, booster ignition a moment later,
   * vertical climb, then pitch-over onto a ballistic arc that comes down on `target` (see _vls).
   * @param {any} v launcher @param {number} mount @param {number} round @param {THREE.Vector3} target @param {any} shooter
   */
  launchVertical(v, mount, round, target, shooter) {
    const w = v.weapons[mount], def = w.def, g = this.game;
    const p = this.projectiles.acquire(true);
    if (!p) return;
    const shot = w.shot; w.shot = round; v.getMuzzle(mount, _p, _d); w.shot = shot;
    // The missile's middle sits ~3 m below the erector tip.
    p.pos.copy(_p).addScaledVector(_d, -3.2);
    p.vel.set(0, 17, 0);
    p.life = (def.life || 45) + 20; p.age = 0;
    p.def = def; p.shooter = shooter; p.excludeBody = v.body; p.target = null; p.guide = null; p.mount = mount;
    p.flareChecked = false; p.fxAcc = 0;
    p.vls = { phase: 0, target: target.clone(), t0: 0, tf: 0, launcher: v };
    g.rocketFX.coldLaunch(_p, v.pos.y - v.def.ride);
    g.bus.emit('sound', 'cannon', _p.x, _p.y, _p.z);
  }

  /** Vertical-launch flight: pop, ignition, vertical boost, pitch-over onto the ballistic arc to the target. */
  _vls(p, dt) {
    const s = p.vls, a = p.age, g = this.game, fx = g.rocketFX;
    if (s.phase === 0) {
      if (a < 0.45) return;
      // Booster ignition: blinding flash, a cloud rolling out around the launcher, cover pieces flung off.
      s.phase = 1;
      const gy = Math.max(g.map.terrain.height(p.pos.x, p.pos.z), 0);
      fx.launch(p.pos, _up, (p.def.size || 1) * 0.85, gy);
      fx.ignitionFlash(p.pos, 3.2, gy);
      for (let k = 0; k < 14; k++) {
        const a2 = Math.random() * Math.PI * 2, sp = 3 + Math.random() * 9;
        const dark = 0.06 + Math.random() * 0.08;
        g.particles.emit(p.pos.x, p.pos.y - 2, p.pos.z, Math.cos(a2) * sp, 5 + Math.random() * 12, Math.sin(a2) * sp,
          2.5 + Math.random() * 2, 0.18 + Math.random() * 0.22, 0.18, dark, dark, dark, 1, false, 9.8, 0.15);
      }
      g.bus.emit('sound', p.def.sound, p.pos.x, p.pos.y, p.pos.z);
      g.bus.emit('noise', p.pos.x, p.pos.z, CONFIG.ai.hearRange * 2.5, p.shooter ? p.shooter.team : -1, p.shooter ? p.shooter.id : -1);
      return;
    }
    if (s.phase === 1) {
      // Straight up on the booster.
      p.vel.y += 58 * dt;
      p.vel.x *= 0.9; p.vel.z *= 0.9;
      if (a < 1.9) return;
      s.phase = 2; s.t0 = a;
      const D = hypot2(s.target.x - p.pos.x, s.target.z - p.pos.z);
      s.tf = Math.max(8, D / 150 + 5);
      return;
    }
    if (s.phase === 2) {
      // Pitch-over: the velocity swings from vertical onto the arc that lands on the target.
      const k = Math.min(1, (a - s.t0) / 2.2), tf = Math.max(1.5, s.tf - (a - s.t0)), G = /** @type {number} */ (p.def.gravity);
      _vr.set((s.target.x - p.pos.x) / tf, (s.target.y - p.pos.y) / tf + 0.5 * G * tf, (s.target.z - p.pos.z) / tf);
      if (k >= 1) { p.vel.copy(_vr); p.vel.y += G * dt; s.phase = 3; return; }
      p.vel.lerp(_vr, Math.min(1, k * k * 0.12 + dt * 1.6 * k));
    }
  }

  _launch(shooter, def, o, d, exclude, vehicle, opts) {
    const p = this.projectiles.acquire(true);
    if (!p) return;
    p.pos.copy(o).addScaledVector(d, def.drop ? 0 : 0.6);
    p.vel.copy(d).multiplyScalar(/** @type {number} */ (def.speed));
    // Launched from a moving aircraft (or dropped): inherit its velocity.
    if (vehicle && (def.drop || vehicle.isAircraft)) p.vel.add(vehicle.vel);
    if (def.drop) p.vel.y -= 1.5;
    p.life = def.life || 6;
    p.age = 0;
    p.def = def; p.shooter = shooter; p.excludeBody = exclude || null;
    p.target = (def.homing === 'air' || def.homing === 'arm' || def.homing === 'ship' || def.homing === 'pd') && opts ? opts.lock : null;
    // land-attack cruise missile: a ground point (climb out, cruise low over the ground, dive onto it)
    p.point = def.homing === 'lacm' && opts && opts.point ? opts.point : null;
    if (def.homing === 'arm' && p.target) {
      // Last emission point (an ARM flies there when the radar goes dark); the target crew may hear it coming.
      const t = p.target; p.armDark = false; p.ax = t.pos.x; p.ay = t.pos.y + 1; p.az = t.pos.z;
      t._armInbound = this.game.time + o.distanceTo(t.pos) / /** @type {number} */ (def.speed); t._armBy = shooter;
      this.stats.armShots = (this.stats.armShots || 0) + 1;
    }
    // Command-guided SAMs: the launcher's radar must stay lit while its missiles fly.
    if ((def.id === 'sam') && vehicle) vehicle._guiding = this.game.time + 5;
    p.launcher = vehicle || null;
    if (def.homing === 'air') airMissileLaunch(p);
    p.flareChecked = false;
    p.guide = def.homing === 'guided' ? vehicle || null : null;
    p.mount = opts && opts.mount !== undefined ? opts.mount : 0;
    p.fxAcc = 0;
    p.vls = null;
    p.energy = 1; p.flown = 0;
    // Milestone 5: gun and rocket launches are back-traced by enemy 96L6E radars (counter-battery).
    if (def.artillery && vehicle && this.game.indirect) this.game.indirect.onLaunch(vehicle);
    if (def.trail) {
      const fx = this.game.rocketFX, gy = Math.max(this.game.map.terrain.height(o.x, o.z), 0);
      if (def.artillery) fx.launch(p.pos, d, (def.size || 1) * 0.8, gy);
      else if (!vehicle || !vehicle.isAircraft) fx.launch(p.pos, d, 0.3, gy);
    }
    if (p.target && def.homing === 'air') this.game.bus.emit('missile:launch', p.target, shooter);
    if (def.homing === 'air' && this.game.airLedger) this.game.airLedger.missileLaunch(p, shooter, p.target);
    // Milestone 5: a command-guided ATGM rides the gunner's laser / sight line: the armour it is laid on knows.
    if (def.homing === 'guided') {
      const list = this.game.vehicles.list, team = shooter ? shooter.team : -1;
      let best = null, bc = Math.cos(0.12);
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!v.alive || !v.occupied || v.team === team || v.def.kind !== 'ground') continue;
        const vx = v.pos.x - o.x, vy = v.pos.y - o.y, vz = v.pos.z - o.z, dist = hypot3(vx, vy, vz);
        if (dist > (def.range || 700) || dist < 20) continue;
        const c = (vx * d.x + vy * d.y + vz * d.z) / dist;
        if (c > bc) { bc = c; best = v; }
      }
      if (best) this.game.bus.emit('vehicle:painted', best, o.x, o.z);
    }
  }

  /** Steers a guided or homing projectile. */
  _steer(p, dt) {
    const def = p.def;
    let goal = null;
    if (p.target) {
      const t = p.target;
      if (!t.alive) { p.target = null; return; }
      // Countermeasures: each missile rolls once against a live salvo. Radar-guided SAMs are spoofed by chaff,
      // infrared missiles by flares (one dispenser throws both).
      if (def.homing === 'arm') {
        // Anti-radiation: steer on the emitter while it radiates, else on where it last did.
        if (t.radarOn !== false) { p.ax = t.pos.x; p.ay = t.pos.y + 1; p.az = t.pos.z; }
        else if (!p.armDark) { p.armDark = true; this.stats.armDark = (this.stats.armDark || 0) + 1; }
        goal = _t.set(p.ax, p.ay, p.az);
        const dt2 = p.pos.distanceTo(t.pos);
        if (dt2 < 7) { p.life = 0; p.proxHit = t; this.stats.armHits = (this.stats.armHits || 0) + 1; }
        else if (p.pos.distanceTo(goal) < 6) p.life = 0;
      } else {
      const ship = def.homing === 'ship';
      const radarGuided = def.id === 'sam' || def.id === 'basesam' || ship;
      const cm = radarGuided ? t.chaffUntil || 0 : t.flareUntil;
      if (cm > this.game.time && !p.flareChecked) {
        p.flareChecked = true;
        // (a warship's chaff and jamming against an anti-ship missile: its own launcher's ECCM halves the odds)
        if (Math.random() < (ship ? (p.shooter && p.shooter.eccm ? 0.22 : 0.45) : radarGuided ? 0.6 : 0.72)) { p.target = null; return; }
      }
      const dist = p.pos.distanceTo(t.pos);
      const tof = dist / Math.max(40, p.vel.length());
      goal = _t.copy(t.pos).addScaledVector(t.vel || _s.set(0, 0, 0), Math.min(tof, 3));
      // sea-skimming: low over the water, then into the hull side above the waterline
      if (ship) goal.y = t.pos.y + (dist > 220 ? 5 : t.def.D * 0.55);
      if (dist < 7) { p.life = 0; p.proxHit = t; }
      }
    } else if (p.point) {
      const P = p.point, T = this.game.map.terrain, dh = hypot2(P.x - p.pos.x, P.z - p.pos.z);
      if (dh > 420) {
        // cruise: 40 m over whatever is ahead (terrain-following), toward the point
        const ax = p.pos.x + p.vel.x * 2, az = p.pos.z + p.vel.z * 2;
        goal = _t.set(P.x, Math.max(T.height(ax, az), T.height(p.pos.x, p.pos.z), 0) + 40, P.z);
      } else goal = _t.set(P.x, P.y + 0.5, P.z);
    } else if (p.guide) {
      const v = p.guide;
      if (!v.alive || !v.operator(p.mount)) { p.guide = null; return; }
      v.getMuzzle(p.mount, _mp, _md);
      const along = Math.max(30, _mp.distanceTo(p.pos) + 25);
      goal = _t.copy(_mp).addScaledVector(_md, along);
    }
    if (!goal) return;
    const speed = p.vel.length();
    _d.copy(p.vel).multiplyScalar(1 / speed);
    _s.subVectors(goal, p.pos).normalize();
    const ang = Math.acos(Math.min(1, Math.max(-1, _d.dot(_s))));
    const maxTurn = (def.turn || 1.5) * dt;
    if (ang > 1e-4) {
      const k = Math.min(1, maxTurn / ang);
      _d.lerp(_s, k).normalize();
    }
    p.vel.copy(_d).multiplyScalar(Math.max(speed, /** @type {number} */ (def.speed)));
  }

  /** @param {number} dt */
  update(dt) {
    this._airRoundsUpdate();
    const g = this.game, pool = this.projectiles, cam = g.render.camera, men = this._men;
    men.stale();
    const pxScale = g.render.pixelHeight * 0.5 / Math.tan((cam.fov * Math.PI) / 360);
    for (let i = pool.active - 1; i >= 0; i--) {
      const p = pool.items[i];
      p.age += dt;
      p.proxHit = null;
      if (p.def.homing === 'air') airMissileStep(p, dt, g);
      else if (p.def.homing && p.age > 0.15) this._steer(p, dt);
      if (p.vls) this._vls(p, dt);
      p.vel.y -= /** @type {number} */ (p.def.gravity) * dt;
      const speed = p.vel.length() || 1e-3, step = speed * dt;
      _d.copy(p.vel).multiplyScalar(1 / speed);
      const res = g.physics.castRay(p.pos.x, p.pos.y, p.pos.z, _d.x, _d.y, _d.z, step, MASK_SHOT, p.excludeBody || undefined);
      let t = res.hit ? res.toi : -1;
      /** @type {any} */
      let direct = res.hit && res.target && res.target.kind === 'vehicle' ? res.target.ref : null;
      const team = p.shooter ? p.shooter.team : -1;
      if (!p.def.homing || p.def.homing === 'guided') {
        for (let n = men.near(g.soldiers, exposed, p.pos.x, p.pos.z, p.pos.x + _d.x * step, p.pos.z + _d.z * step, 0.7), k = 0; k < n; k++) {
          const s = g.soldiers[men.found[k]];
          if (s.team === team || !exposed(s)) continue;
          const ts = raySphere(p.pos.x, p.pos.y, p.pos.z, _d.x, _d.y, _d.z, s.pos.x, hitLayout(s)[4], s.pos.z, 0.7);
          if (ts >= 0 && ts <= step && (t < 0 || ts < t)) { t = ts; direct = null; }
        }
      }
      p.life -= dt;
      // a net (net gun) brings down any enemy drone it passes near
      if (p.def.net && g.utilities) { g.utilities.net(p.pos.x, p.pos.y, p.pos.z, team); men.stale(); }
      if (p.proxHit) direct = p.proxHit;
      if (t >= 0 || p.life <= 0) {
        if (t >= 0) p.pos.addScaledVector(_d, Math.max(0, t - 0.15));
        // where it came from shapes the blast (ejecta skew away from the incoming direction)
        this._lastDir = { x: _d.x, y: _d.y, z: _d.z };
        // Struck surface (M5 ballistics: face and impact angle on armour).
        this._hasN = !!(direct && res.hit && res.target && res.target.ref === direct);
        if (this._hasN) { this._nx = res.nx; this._ny = res.ny; this._nz = res.nz; }
        this._flown = p.flown + Math.max(0, t);
        if (p._eng && g.airLedger) g.airLedger.missileEnd(p);
        this.explode(p.pos.x, p.pos.y, p.pos.z, p.def, p.shooter, direct, p.energy);
        men.stale();   // (a crew may have bailed out)
        this.projMesh.setMatrixAt(p.slot, _zero);
        pool.releaseAt(i);
        continue;
      }
      const px = p.pos.x, py = p.pos.y, pz = p.pos.z;
      p.pos.addScaledVector(_d, step);
      p.flown += step;
      if (p.vls && p.vls.phase === 0) {
        // Cold-launch pop: the missile itself, thrown out of the launcher before its motor lights.
        _m.compose(p.pos, _q.setFromUnitVectors(Z, _d), _s.set(6, 6, 5.5));
        this.projMesh.setMatrixAt(p.slot, _m);
        continue;
      }
      if (p.def.trail) {
        // Rockets and missiles fly as light: a glowing rod and nozzle flare at the head of the smoke.
        g.rocketFX.trail(p, px, py, pz);
        g.rocketFX.body(p, _d);
        this.projMesh.setMatrixAt(p.slot, _zero);
        continue;
      }
      if (p.def.artillery) {
        // Gun-artillery shells: a glowing dot that cools as it flies, with a smoke trail that thins out.
        g.rocketFX.shell(p, px, py, pz);
        this.projMesh.setMatrixAt(p.slot, _zero);
        continue;
      }
      // Tank shells glow like tracer rounds; bombs fall dark.
      if (!p.def.drop) g.particles.tracer(px, py, pz, _d.x, _d.y, _d.z, step, 0.5);
      // True size, with a floor of about a pixel so a distant body does not vanish.
      const sc = p.def.size || 1, k = Math.max(sc, p.pos.distanceTo(cam.position) * 7 / pxScale);
      _m.compose(p.pos, _q.setFromUnitVectors(Z, _d), _s.set(k, k, sc));
      this.projMesh.setMatrixAt(p.slot, _m);
    }
    this.projMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Radial damage to exposed soldiers (line-of-sight checked) and props.
   * @param {boolean} [effects] spawn the full explosion effect
   */
  blast(x, y, z, radius, damage, shooter, cause, effects = true) {
    const g = this.game, team = shooter ? shooter.team : -1;
    if (effects) {
      // What the blast hit decides what it throws up, and whether something catches fire.
      const kind = this._blastKind(x, y, z, radius);
      this._lastDirect = null; this._lastDef = null;
      if (g.explosions) g.explosions.blast(x, y, z, radius, kind, this._lastDir || null); else g.particles.explosionCtx(x, y, z, radius, kind);
      this._lastDir = null;
      const F = g.fires, R = Math.random(), fx = this._facts;
      // (whatever went off: shell, rocket, grenade, mine, drone, cook-off; the trees fall or burn by its size)
      if (g.voxels && !(fx && fx.midair)) g.voxels.trees.blast(x, z, radius, fx ? fx.incendiary : 0.1, damage, y);
      // High incendiary factor (cook-offs, fuel, thermobaric, white phosphorus) always starts a fire.
      if (F && fx && fx.incendiary >= 0.7 && !fx.midair) F.ignite(x, g.map.terrain.height(x, z), z, 1.2 + radius * 0.08, 40 + 30 * fx.incendiary, fx.incendiary);
      if (F) {
        const gy = g.map.terrain.height(x, z);
        if (kind === 'huge') { for (let i = 0; i < 4; i++) { const a = R * 6.3 + i * 1.6, d = 4 + i * 5; F.ignite(x + Math.cos(a) * d, gy, z + Math.sin(a) * d, 2.5, 50 + i * 10); } }
        else if (kind === 'vehicle' && R < 0.5) F.ignite(x, y - 0.5, z, 1.2, 25);
        else if (kind === 'building' && R < 0.45 * Math.min(1, radius / 6)) F.ignite(x, y, z, 1.4, 40);
        else if (kind === 'vegetation' && R < 0.35 * Math.min(1, radius / 6) && !(g.atmosphere && g.atmosphere.weather === 'rain')) F.ignite(x, gy, z, 1 + radius * 0.08, 30);
      }
    } else g.particles.sparks(x, y, z, 4);
    for (let i = 0; i < g.soldiers.length; i++) {
      const s = g.soldiers[i];
      const dx = s.pos.x - x, dz = s.pos.z - z;
      if (Math.abs(dx) > radius || Math.abs(dz) > radius) continue;
      if (!exposed(s) || (s.team === team && s !== shooter)) continue;
      const cy = hitLayout(s)[4], dy = cy - y;
      // Going prone shrinks the exposed silhouette to fragments.
      const dist = hypot3(dx, dy, dz) * (s.stance === 2 ? 1.35 : 1);
      if (dist > radius || !g.physics.losClear(x, y + 0.6, z, s.pos.x, cy + 0.2, s.pos.z)) continue;
      const k = 1 - dist / radius, inv = 1 / (dist || 1);
      // Channelled overpressure: 1.6× for someone in the same room, 1.4× along the same trench.
      const F = this._facts;
      let ch = 1;
      if (F && F.channel > 1 && dist < radius * 0.7 && g.explosions) ch = F.interior ? (g.explosions._inside(s.pos.x, s.pos.y + 1, s.pos.z) ? 1.6 : 1) : (g.explosions._inTrench(s.pos.x, s.pos.z) ? 1.4 : 1);
      // Battle-made cover (DynamicCoverGrid): down in a crater, behind rubble or a wreck, fragments mostly pass over.
      const cg = g.coverGrid, cv = cg ? cg.coverAt(s.pos.x, s.pos.z, s.stance | 0) : 0;
      this._blastK = k * (1 - 0.6 * cv);
      this.damageSoldier(s, Math.min(damage, 260) * k * ch * (1 - 0.6 * cv) * (s === shooter ? 0.5 : 1), shooter, dx * inv * 2.5, 1.2, dz * inv * 2.5, false, cause || 'BLAST');
      this._blastK = 0;
    }
    const props = g.physics.propsNear(x, z);
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (!p.alive || !p.destructible) continue;
      const dist = hypot2(p.x - x, p.z - z);
      if (dist < radius) this.damageProp(p, damage * (1 - dist / radius));
    }
    // Structures: damage states (persist until the match resets), shattered windows, the bridge.
    if (g.structures) g.structures.blast(x, y, z, radius, damage);
    // Warships: holing, flooding, fires, knocked-out compartments and mounts.
    if (g.ships) g.ships.blast(x, y, z, radius, damage, shooter, cause);
  }

  /**
   * Shell crater: a bowl with a low rim pressed into the terrain heightfield (soldiers walk down into it and a
   * prone soldier inside is below the surrounding ground: cover). The terrain mesh of that chunk is rebuilt;
   * the vehicle physics heightfield keeps its original shape. Capped per match.
   */
  _crater(x, z, r, depth) {
    const g = this.game, t = g.map.terrain;
    if ((this.craters = (this.craters || 0)) >= 600 || x < -t.half || x > t.half || z < -t.half || z > t.half) return;
    if (t.baseHeight(x, z) < 0.6) return; // not in water
    this.craters++;
    // Milestone 5: a crater on a runway (or its taxiway shoulders) closes the strip until it is graded.
    for (const rw of g.map.runways || []) {
      const al = (x - rw.x0) * rw.dx + (z - rw.z0) * rw.dz, lat = (x - rw.x0) * -rw.dz + (z - rw.z0) * rw.dx;
      if (al < -r || al > rw.len + r || Math.abs(lat) > rw.width / 2 + r + 6) continue;
      (rw.craters || (rw.craters = [])).push({ x, z, r, depth, work: 0 });
      g.bus.emit('runway:cratered', rw);
      if (g.atc && g.atc.say) g.atc.say(rw.team >= 0 ? rw.team : 0, 'Tower', 'Runway cratered — runway closed, all traffic divert or hold.');
      break;
    }
    const n = t.n, res = t.res, R = r * 1.5;
    const i0 = Math.max(0, Math.floor((x - R + t.half) / res)), i1 = Math.min(n - 1, Math.ceil((x + R + t.half) / res));
    const j0 = Math.max(0, Math.floor((z - R + t.half) / res)), j1 = Math.min(n - 1, Math.ceil((z + R + t.half) / res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const sx = -t.half + i * res, sz = -t.half + j * res, d = hypot2(sx - x, sz - z) / r;
      if (d < 1) t.heights[j * n + i] -= depth * (1 - d * d);
      else if (d < 1.5) t.heights[j * n + i] += depth * 0.3 * Math.sin((d - 1) / 0.5 * Math.PI);
    }
    if (g.chunks && g.chunks.markDirtyAt) g.chunks.markDirtyAt(x, z);
    // A crater is prone cover (DynamicCoverGrid).
    if (g.coverGrid) g.coverGrid.crater(x, z, r);
  }

  /** Grades crater k of a runway back to the surface it had (the exact inverse of the crater stamp). */
  fillCrater(rw, k) {
    const c = rw.craters && rw.craters[k];
    if (!c) return;
    rw.craters.splice(k, 1);
    const g = this.game, t = g.map.terrain, n = t.n, res = t.res, R = c.r * 1.5;
    const i0 = Math.max(0, Math.floor((c.x - R + t.half) / res)), i1 = Math.min(n - 1, Math.ceil((c.x + R + t.half) / res));
    const j0 = Math.max(0, Math.floor((c.z - R + t.half) / res)), j1 = Math.min(n - 1, Math.ceil((c.z + R + t.half) / res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const sx = -t.half + i * res, sz = -t.half + j * res, d = hypot2(sx - c.x, sz - c.z) / c.r;
      if (d < 1) t.heights[j * n + i] += c.depth * (1 - d * d);
      else if (d < 1.5) t.heights[j * n + i] -= c.depth * 0.3 * Math.sin((d - 1) / 0.5 * Math.PI);
    }
    if (g.chunks && g.chunks.markDirtyAt) g.chunks.markDirtyAt(c.x, c.z);
    if (!rw.craters.length && g.atc && g.atc.say) g.atc.say(rw.team >= 0 ? rw.team : 0, 'Tower', 'Runway graded and open.');
  }

  /**
   * Explosive impact: direct-hit damage to a struck vehicle plus radial
   * damage to soldiers, vehicles and destructible props.
   * @param {import('../entities/weapons.js').WeaponDef} def
   * @param {import('../entities/soldier.js').Soldier|null} shooter
   * @param {import('../entities/vehicle.js').Vehicle|null} [direct]
   */
  /** What an explosion hit: 'huge' | 'water' | 'vehicle' | 'building' | 'hard' | 'vegetation' | 'dirt'. */
  _blastKind(x, y, z, radius) {
    const g = this.game, T = g.map.terrain, gy = T.height(x, z);
    if ((this._lastDef && this._lastDef.vls) || radius >= 25) return this._facts && this._facts.midair ? 'air' : 'huge';
    // Milestone 5: a burst well clear of ground, water and buildings (Q5 MIDAIR) is an airburst, not a wall hit.
    if (this._facts && this._facts.midair) return 'air';
    if (gy < CONFIG.world.waterLevel - 0.3 && y < CONFIG.world.waterLevel + 1.5) return 'water';
    if (this._lastDirect) return 'vehicle';
    if (y - gy > 1.2 || g.nav.blocked(x, z)) return 'building';
    const sf = T.surfAt(x, z);
    if (sf === 1 || sf === 2 || sf === 6 || T.pavedAt(x, z) > 0) return 'hard';
    if (sf === 3 || sf === 4 || sf === 8) return 'vegetation';
    return 'dirt';
  }

  explode(x, y, z, def, shooter, direct = null, energy = 1) {
    // a round with a broken solution (NaN) goes nowhere rather than poisoning the spatial lookups
    if (!Number.isFinite(x + y + z)) {
      if (!this._nanSeen) { this._nanSeen = true; console.warn('explode: non-finite position', def && def.id, shooter && shooter.vehicle && shooter.vehicle.def && shooter.vehicle.def.type); }
      return;
    }
    // (a warship is damaged by the blast itself: ShipSystem.blast)
    if (direct && direct.kind === 'ship') direct = null;
    // a point-defence missile meeting an inbound missile: both go up in the air
    if (direct && direct.kind === 'missile') { direct.kill(); direct = null; }
    this._lastDirect = direct && direct.kind === 'vehicle' ? direct : null;
    this._lastDef = def;
    const g = this.game, radius = /** @type {number} */ (def.radius);
    const team = shooter ? shooter.team : -1;
    // the bodies lying close are thrown about (gone, with their kit)
    if (g.inventory && radius > 0) g.inventory.disturb(x, z, Math.min(6, radius * 0.6));
    // Milestone 5: a direct hit on armour is resolved as a penetration problem first (vehicle-damage.ts). Tank guns
    // fire APFSDS at armour (a dart: no blast) and HE-FRAG at anything soft.
    let dart = false;
    if (direct && direct.alive && !(direct.occupied && direct.team === team)) {
      const base = def.damage * def.vsVehicle[direct.def.armor] * energy;
      const A = g.vdmg ? g.vdmg.ammoFor(def, direct) : null;
      if (g.vdmg && A && A.kind !== AmmoKind.PROX && this._hasN) {
        const d = this._lastDir || _up;
        const out = g.vdmg.hit(direct, def, base, shooter, x, y, z, d.x, d.y, d.z, this._nx, this._ny, this._nz, this._flown || 0, 0, A);
        dart = A.kind === AmmoKind.APFSDS;
        if (dart && out === 1) {
          // Ricochet: the rod skips off with 45 % of its energy.
          const r = reflect(d.x, d.y, d.z, this._nx, this._ny, this._nz);
          this._relaunch(def, shooter, x + r[0] * 0.4, y + r[1] * 0.4, z + r[2] * 0.4, r[0], r[1], r[2], energy * 0.45, direct.body, (this._flown || 0));
          this.stats.shellRicochets++;
        } else if (EXIT.ok) {
          this._relaunch(def, shooter, EXIT.x, EXIT.y, EXIT.z, EXIT.dx, EXIT.dy, EXIT.dz, energy * EXIT.frac, direct.body, (this._flown || 0));
          this.stats.shellExits++;
        }
      } else direct.damage(base, shooter);
      if (shooter && shooter.isPlayer) g.bus.emit('hit', false, false);
    }
    this._hasN = false;
    g.bus.emit('sound', dart ? (direct ? 'clang' : 'cannon') : 'explosion', x, y, z);
    if (y < CONFIG.world.waterLevel + 1.5) g.bus.emit('sound', 'splash', x, y, z);
    g.bus.emit('noise', x, z, dart ? 90 : 160, team, shooter ? shooter.id : -1);
    if (dart) {
      // A kinetic hit: sparks, a puff of spall, no fireball.
      g.particles.sparks(x, y, z, 14);
      g.particles.smoke(x, y, z, 0.8);
      this._lastDir = null;
      return;
    }
    // The seven causal questions (explosions.js): where, from where, how much, how, surface or midair, what surface,
    // what charge. A dud (grazing / wet impact) lies as live UXO instead of exploding.
    const EX = g.explosions, A = ammoOf(def.id);
    const F = EX && EX.evaluate ? EX.evaluate(x, y, z, this._lastDir || null, A.tnt || Math.max(0.2, radius * 0.15), A.kind === AmmoKind.PROX ? How.PROXIMITY_AIRBURST : How.DIRECT_IMPACT_FUZE,
      A.kind === AmmoKind.HEAT ? Charge.SHAPED_HEAT : Charge.HE_FRAG, direct) : null;
    if (F && !F.midair && !direct && EX.maybeDud(x, y, z, def, F)) { g.particles.sparks(x, y, z, 3); this._lastDir = null; return; }
    this._facts = F;
    if (g.ai) {
      // Blast suppression: everyone within 2.2 × R_blast ducks, regardless of side.
      const r3 = radius * SUPPRESSION.blastMul;
      for (let i = 0; i < g.soldiers.length; i++) {
        const s = g.soldiers[i];
        if (!s.alive || s.vehicle) continue;
        const dx = s.pos.x - x, dz = s.pos.z - z;
        if (Math.abs(dx) > r3 || Math.abs(dz) > r3) continue;
        const dist = hypot2(dx, dz);
        if (dist < r3) g.ai.onSuppress(s.id, 0.75 * (1 - dist / r3) * Math.min(1, energy + 0.3), x, z);
        // POWs under fire (Milestone 5): they hit the dirt, and shelling by their own side feeds a breakout (REVOLT).
        if (s.pow && dist < r3) { s.shelledT = g.time; s.stance = 2; }
      }
    }
    g.bus.emit('shake', x, y, z, radius);
    this.blast(x, y, z, radius, def.damage * energy, shooter, def.name, true);
    // Heavy rockets: extra structural damage (collapses bunkers and buildings faster) and a crater.
    if (def.structureMul && g.structures) g.structures.blast(x, y, z, radius * 0.7, def.damage * (def.structureMul - 1));
    if (def.crater && y - g.map.terrain.height(x, z) < 2.5 && !(F && F.midair)) this._crater(x, z, def.crater, 0.9);
    // Milestone 5: blasts carve voxels out of nearby buildings, knock out checkpoint assets.
    const VX = g.voxels;
    if (VX && !(F && F.midair)) {
      if (g.structures) { const near = g.structures.near(x, z); for (let k = 0; k < near.length; k++) { const b = g.map.buildings[near[k]]; if (b && (b.x - x) ** 2 + (b.z - z) ** 2 < (radius + Math.max(b.w, b.d)) ** 2) VX.impact(b, x, y, z, (this._lastDir || _up).x, (this._lastDir || _up).y, (this._lastDir || _up).z, def.damage * energy * (def.structureMul || 1) * 0.5, radius); } }
      VX.checkpointBlast(x, z, radius, def.damage * energy);
    }
    if (g.trenches && g.trenches.bunkers.length) g.trenches.blast(x, z, radius, def.damage * energy * (def.structureMul || 1));
    // Overpressure sets off mines, stocked supply dumps and loaded OST vaults nearby.
    if (F && EX.sympathetic && radius >= 5) EX.sympathetic(x, z, Math.max(F.rBlast * 1.5, radius * 0.6), null);
    this._facts = null;
    const vehicles = g.vehicles.list;
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v === direct || !v.alive || (v.occupied && v.team === team)) continue;
      const dist = v.pos.distanceTo(_p.set(x, y, z)) - v.def.half[0];
      if (dist < radius) {
        v.damage(def.damage * energy * 0.3 * (1 - Math.max(0, dist) / radius) * def.vsVehicle[v.def.armor], shooter);
        // Fragments and overpressure strip running gear, sights and rotors.
        if (g.vdmg) g.vdmg.blastNear(v, x, y, z, radius, def.damage * energy * 0.35);
      }
    }
  }

  /** Continues a projectile (over-penetration exit or ricochet) with a fraction of its energy. */
  _relaunch(def, shooter, x, y, z, dx, dy, dz, energy, exclude, flown) {
    if (energy < 0.08) return;
    const p = this.projectiles.acquire(true);
    if (!p) return;
    p.pos.set(x, y, z);
    p.vel.set(dx, dy, dz).multiplyScalar(/** @type {number} */ (def.speed) * Math.sqrt(energy));
    p.life = 1.5; p.age = 0; p.def = def; p.shooter = shooter; p.excludeBody = exclude || null;
    p.target = null; p.guide = null; p.point = null; p.flareChecked = false; p.mount = 0; p.fxAcc = 0; p.vls = null;
    p.energy = energy; p.flown = flown;
  }

  /** @param {import('../world/map-generator.js').Prop} p */
  damageProp(p, amount) {
    if (!p.alive || !p.destructible) return;
    p.hp -= amount;
    if (p.hp > 0) return;
    p.alive = false;
    const g = this.game;
    g.physics.removeProp(p);
    g.nav.stampProp(p, -1);
    g.chunks.removeDestructible(p);
    const wood = p.type === 'crate' || p.type === 'fence';
    for (let i = 0; i < 3; i++) g.particles.impact(p.x, p.y + p.hy, p.z, 0, 1, 0, wood ? 0.3 : 0.4, wood ? 0.2 : 0.4, wood ? 0.1 : 0.38);
    g.particles.smoke(p.x, p.y + p.hy, p.z, 1.2);
    g.bus.emit('prop:destroyed', p);
  }

  /**
   * @param {import('../entities/soldier.js').Soldier} victim
   * @param {import('../entities/soldier.js').Soldier|null} attacker
   * @param {string} [cause]
   */
  damageSoldier(victim, amount, attacker, dx = 0, dy = 0, dz = 0, head = false, cause = '') {
    if (!victim.alive) return;
    const g = this.game;
    if (victim.isPlayer && attacker && !attacker.isPlayer) amount *= CONFIG.ai.damageVsPlayer;
    const F = g.fieldOps;
    // Field fortifications: a finished trench stage soaks part of the hit (parapet, sandbags, overhead cover).
    if (F && !victim.vehicle) amount *= F.protection(victim);
    // Prisoners (hands up, escorted) are not shot at: only stray rounds and fragments reach them.
    if (victim.pow) amount *= 0.1;
    // Stripped of vest and helmet (a prisoner, or one who broke out): nothing between him and the round.
    if (victim.stripped) amount *= 1.25;
    // The Organic Anatomy System (anatomy.ts): no hit-points. Where the round struck (region, vessel, organ, bone),
    // the vest / helmet and their wear, a blast's distance, a fall or a wheel decide: nothing, knocked flat, down,
    // or dead. M2-2: the impulse into the active ragdoll's struck body.
    const A = g.anatomy, blast = /MINE|BLAST|DEMOLITION|CANNON|ROCKET|MISSILE|BOMB|MM|GRENADE|SHELL|IED|CHARGE/.test(cause || '');
    let ragZone = head ? 1 : blast ? 6 : 0, out = 0;
    const T = g.traumaFx;
    if (A && victim.id < A.bloodVolume.length) {
      if (this._hpSet) out = A.bullet(victim, this._hpx, this._hpy, this._hpz, dx, dz, amount, head);
      else if (blast || this._blastK > 0) out = A.blast(victim, this._blastK > 0 ? this._blastK : Math.min(0.8, amount / 180), amount);
      else if (cause === 'FALL') out = A.trauma(victim, 'fall', amount / 12);
      else if (/ROADKILL|RUN OVER|RAN OVER|CRUSH|VEHICLE/.test(cause || '')) out = A.trauma(victim, 'runover', amount);
      else out = A.blast(victim, Math.min(0.7, amount / 220), amount);
      const r = A.lastReg;
      if (r >= 5) { const left = r === 5 || r === 6 || r === 9 || r === 10 || r === 13 || r === 15; const arm = r <= 8 || r === 13 || r === 14; ragZone = arm ? (left ? 4 : 5) : (left ? 2 : 3); }
      else if (r === 2) ragZone = 0; else if (r === 3 || r === 4) ragZone = 6;
      if (T) T.onHit(victim, A, this._hpSet ? this._hpx : victim.pos.x, this._hpSet ? this._hpy : victim.pos.y + 1.1, this._hpSet ? this._hpz : victim.pos.z, dx, dy, dz, amount, blast);
    } else {
      victim.health -= amount;
      out = victim.health <= 0 ? 3 : 0;
    }
    if (g.ragdoll && !victim.vehicle) {
      const J = Math.min(60, amount) * (blast ? 0.25 : 0.12) * (out === 1 ? 1.6 : 1);
      g.ragdoll.hit(victim.id, victim.yaw, dx * J, (blast ? 0.6 : dy) * J, dz * J, ragZone);
      // a severe wound gives him a whole rigid body (injury tier): it takes the impulse where it lands (a blast front
      // on the whole body, much harder); knocked flat, he falls
      if (g.bipeds) {
        const k = blast ? 10 : out === 1 ? 4 : 1.5;
        victim._knockHit = out >= 1;
        g.bipeds.hit(victim, dx * J * k, (blast ? 0.6 : dy) * J * k, dz * J * k, ragZone, blast, this._hpSet ? this._hpx : NaN, this._hpy, this._hpz, amount);
        victim._knockHit = false;
      }
    }
    if (A && victim.id < A.bloodVolume.length) victim.health = victim.vital = A.vitality(victim.id);
    victim.lastDamageTime = g.time;
    // Milestone 5: the impulse and hit zone for the future active ragdoll (semantic arrays, agent-state.ts).
    if (g.ai && g.ai.physical) g.ai.physical.impulse(victim.id, dx * amount * 0.05, dy * amount * 0.05, dz * amount * 0.05, head ? 1 : cause && cause.indexOf('spall') >= 0 ? 5 : dy > 0.9 ? 4 : 2, g.time);
    if (attacker) victim.lastAttacker = attacker;
    if (g.ai && victim.ai && attacker !== victim) g.ai.onDamaged(victim, attacker);
    if (F && F.social && attacker && attacker !== victim) F.social.onHit(victim, attacker);
    if (g.learning && attacker !== victim) g.learning.onHit(victim, attacker, amount);
    if (victim.isPlayer) g.bus.emit('player:damaged', amount, attacker);
    const killed = out === 3;
    if (attacker && attacker.isPlayer && attacker !== victim) g.bus.emit('hit', killed, head);
    // M2-6: a squadmate calls the hit, the wounded man answers.
    if (g.radioDialogue && g.radioDialogue.talk && attacker && !victim.vehicle) g.radioDialogue.talk.onHit(victim, attacker, killed);
    if (killed) { this.kill(victim, attacker, dx, dy, dz, cause); return; }
    // Down (unconscious, a spine, a lost leg, a major organ, the heart's clock): field-ops' casualty path, the player's
    // too (downed.js); maybe the adrenaline to get up and run.
    if (out === 2 && !victim.downed && A) A.goDown(victim, cause || 'WOUNDED');
  }

  /** @param {import('../entities/soldier.js').Soldier} victim */
  kill(victim, attacker, dx = 0, dy = 0, dz = 0, cause = '') {
    if (!victim.alive) return;
    const g = this.game;
    // Killed in his seat: the body stays there (vehicle-bodies.js), his last input runs on.
    let seated = false;
    if (victim.vehicle) {
      const v = victim.vehicle;
      seated = !!(g.vehicleBodies && g.vehicleBodies.onCrewDeath(victim, v, victim.seat));
      v.exit(victim);
    }
    // near tier: the body itself goes slack and falls as it was struck; otherwise the renderer's Verlet ragdoll
    if (!seated && !(g.bipeds && g.bipeds.kill(victim, dx * 40, dy * 20, dz * 40))) g.soldierRenderer.spawnRagdoll(victim, dx * 3, dy * 2, dz * 3);
    if (g.pose) { g.pose.impulse(victim.id, dx * 3, dy * 2, dz * 3); if (victim.id < g.pose.semanticPoseFlags.length) g.pose.semanticPoseFlags[victim.id] = 128; }
    victim.alive = false;
    victim.health = 0; victim.vital = 0;
    victim.burning = false; victim.knockT = 0; victim.feign = false;
    victim.deaths++;
    victim.parachute = false;
    victim.downed = false;
    victim.respawnTimer = CONFIG.match.respawnTime;
    if (attacker && attacker !== victim && attacker.team !== victim.team) attacker.kills++;
    g.bus.emit('kill', attacker, victim, cause);
  }

  /** @param {import('../entities/vehicle.js').Vehicle} v */
  _onVehicleDestroyed(v, attacker) {
    const g = this.game, kind = v.deathKind;
    // Killed in the air: it breaks up where it was hit and falls burning (AirCrashes takes it from here); the crew
    // go with it.
    if (v.crashing && v.crashing.kind === 'dead') {
      if (g.explosions) g.explosions.blast(v.pos.x, v.pos.y, v.pos.z, 5, 'vehicle', null); else g.particles.explosionCtx(v.pos.x, v.pos.y, v.pos.z, 5, 'vehicle');
      g.bus.emit('sound', 'explosion', v.pos.x, v.pos.y, v.pos.z);
      g.bus.emit('shake', v.pos.x, v.pos.y, v.pos.z, 6);
      for (let i = 0; i < v.seats.length; i++) { const s = v.seats[i]; if (s) this.kill(s, attacker && attacker.team !== s.team ? attacker : null, 0, 2, 0, v.def.label); }
      return;
    }
    // Death by irreparability: it simply stops — battered, smoking, no fire; the crew climb out alive.
    if (kind === 'wreck') {
      g.particles.smoke(v.pos.x, v.pos.y + 1, v.pos.z, 2.2);
      g.bus.emit('sound', 'clank', v.pos.x, v.pos.y + 1, v.pos.z);
      for (let i = 0; i < v.seats.length; i++) { const s = v.seats[i]; if (s && s.alive) v.exit(s); }
      if (v.seats.some((s) => s && s.isPlayer)) g.bus.emit('notice', 'VEHICLE BEYOND REPAIR');
      return;
    }
    // Burnt out (a fuel fire nobody put out): no blast, a long blaze; whoever stayed inside burnt with it.
    if (kind === 'fuel') {
      g.particles.smoke(v.pos.x, v.pos.y + 1, v.pos.z, 2.6);
      if (g.fires) g.fires.ignite(v.pos.x, v.pos.y, v.pos.z, Math.min(2.4, v.def.half[0] + 0.4), 60 + Math.random() * 40);
      for (let i = 0; i < v.seats.length; i++) {
        const s = v.seats[i];
        if (!s) continue;
        if (v.def.seats[i].exterior) v.exit(s); else this.kill(s, attacker && attacker.team !== s.team ? attacker : null, 0, 1, 0, 'BURNED');
      }
      return;
    }
    // Cook-off (the rack's blast already went off) and everything else: it goes up.
    if (g.explosions) g.explosions.blast(v.pos.x, v.pos.y, v.pos.z, 9, 'vehicle', null); else g.particles.explosionCtx(v.pos.x, v.pos.y, v.pos.z, 9, 'vehicle');
    // The wreck burns.
    if (g.fires && !v.isAircraft) g.fires.ignite(v.pos.x, v.pos.y, v.pos.z, Math.min(2.4, v.def.half[0] + 0.4), 45 + Math.random() * 30);
    g.bus.emit('sound', 'explosion', v.pos.x, v.pos.y, v.pos.z);
    g.bus.emit('shake', v.pos.x, v.pos.y, v.pos.z, 10);
    // (from the whole length of the hull, not its middle)
    if (g.voxels) g.voxels.trees.blast(v.pos.x, v.pos.z, 9 + v.def.half[2], 0.7, 400, v.pos.y);
    for (let i = 0; i < v.seats.length; i++) {
      const s = v.seats[i];
      if (!s) continue;
      // Riders on the deck are thrown clear (badly hurt); everyone inside goes with the vehicle.
      if (v.def.seats[i].exterior) {
        v.exit(s);
        this.damageSoldier(s, 70, attacker && attacker.team !== s.team ? attacker : null, 0, 3, 0, false, v.def.label);
      } else this.kill(s, attacker && attacker.team !== s.team ? attacker : null, 0, 2, 0, v.def.label);
    }
    if (!v.def.static) v.body.applyImpulse({ x: 0, y: v.mass * 3, z: 0 }, true);
  }
}
