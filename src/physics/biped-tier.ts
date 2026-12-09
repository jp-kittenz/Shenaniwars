/**
 * Near tier of the continuous active ragdoll: the soldiers nearest the camera are whole rigid-body ragdolls
 * (biped.ts) — fourteen bodies on muscle-driven joints that stand, step and balance themselves, carry the rifle in
 * hands that are physically gripping it, and are knocked about, knocked down and killed by real impulses. Nothing on
 * them is animated: the renderer draws each body where the physics put it.
 *
 * The game still owns where a soldier is (his capsule: navigation, walls, vehicles, the AI's decisions). The body
 * follows it: the capsule's velocity is the muscles' command and the capsule's path is the residual controller's
 * reference, so he walks where the AI walks him — and when a hit or a blast takes his balance and he goes down, the
 * capsule is held where the body lies until he has got up again.
 *
 * Beyond the tier (and in every pose the rigid body does not model yet: seats, prone, downed, ropes, chutes,
 * ladders, CPR / drag / POW), soldiers keep the M2-2 balance layer over the procedural rig (active-ragdoll.ts).
 * Slots are reassigned with hysteresis (enter inside TIER_IN, leave beyond TIER_OUT); a soldier entering the tier
 * is snapped into a standing body at his capsule moving at his velocity.
 *
 * Deaths inside the tier keep their body: the muscles go slack (tone 0) and the corpse falls as it was struck,
 * drawn from its bodies for CORPSE_LIFE seconds (in place of the renderer's Verlet ragdoll).
 *
 * Zero per-frame allocation.
 */
import { Biped, Bd, Mode, NB } from './biped.ts';
import { qrot } from './xpbd-rig.ts';
import { WEAPON_MODELS } from '../entities/models/weapon-models.js';
import { BONE, RIG } from '../entities/soldier-rig.js';
import { groundAt } from '../entities/soldier.js';

/** Live bodies and corpses at once. */
export const TIER_LIVE = 24, TIER_CORPSES = 8, TIER_CAP = TIER_LIVE + TIER_CORPSES;
/** Camera distance (m) to enter / leave the tier. */
export const TIER_IN = 55, TIER_OUT = 65;
/** Seconds a corpse body stays (then the slot is freed and the corpse is no longer drawn). */
export const CORPSE_LIFE = 10;
/** Body more than this far from the capsule (m): snapped back (teleport, vehicle exit, the nav moved him). */
const SNAP_DIST = 1.6;
/** While on his feet the capsule is pulled to within this of the body (a shove carries him). */
const LEASH = 0.45;

/** Rendered bone → (body, proximal joint in the rig frame). */
const HIP_Y = RIG.hipY - RIG.hipDrop, WAIST_Y = RIG.hipY + RIG.waist, NECK_Y = WAIST_Y + RIG.neck, SHO_Y = WAIST_Y + RIG.shoulderY;
const ELB_Y = SHO_Y - RIG.upperArm, KNEE_Y = HIP_Y - RIG.thigh;
const BONE_BODY: [number, number, number[]][] = [
  [BONE.PELVIS, Bd.PELVIS, [0, RIG.hipY, 0]], [BONE.TORSO, Bd.TORSO, [0, WAIST_Y, 0]], [BONE.HEAD, Bd.HEAD, [0, NECK_Y, 0]],
  [BONE.UARM_L, Bd.UARM_L, [RIG.shoulderX, SHO_Y, 0]], [BONE.FARM_L, Bd.FARM_L, [RIG.shoulderX, ELB_Y, 0]],
  [BONE.UARM_R, Bd.UARM_R, [-RIG.shoulderX, SHO_Y, 0]], [BONE.FARM_R, Bd.FARM_R, [-RIG.shoulderX, ELB_Y, 0]],
  [BONE.THIGH_L, Bd.THIGH_L, [RIG.hipX, HIP_Y, 0]], [BONE.SHIN_L, Bd.SHIN_L, [RIG.hipX, KNEE_Y, 0]],
  [BONE.THIGH_R, Bd.THIGH_R, [-RIG.hipX, HIP_Y, 0]], [BONE.SHIN_R, Bd.SHIN_R, [-RIG.hipX, KNEE_Y, 0]],
];
const TORSO_J = [0, WAIST_Y, 0];
/** Bones that ride on the torso (pack, slung weapons, chute) and on the weapon in hand (its magazine). */
const TORSO_RIDERS = [BONE.PACK, BONE.RIFLE_A, BONE.MAG_A, BONE.RIFLE_B, BONE.MAG_B, BONE.LAUNCHER, BONE.ROCKET];
/** Hit zones (active-ragdoll RagHit) → body. */
const ZONE_BODY = [Bd.TORSO, Bd.HEAD, Bd.THIGH_L, Bd.THIGH_R, Bd.UARM_L, Bd.UARM_R, Bd.PELVIS];

const _g = new Float64Array(3), _o = new Float64Array(3);
const _M = new Float64Array(16), _T = new Float64Array(16), _I = new Float64Array(16);
const _pp = { x: 0, y: 0, z: 0 };

export class BipedTier {
  readonly B: Biped;
  readonly game: any;
  /** Soldier in each slot (null: free), and each soldier's slot (−1: none). */
  readonly who: any[] = new Array(TIER_CAP).fill(null);
  readonly slotOf: Int16Array;
  /** Corpse timer per slot (> 0: a corpse). */
  readonly corpse = new Float64Array(TIER_CAP);
  /** The soldier whose body is being stepped (for the ground query). */
  private cur: any = null;
  enabled = true;
  /** Live bodies allowed (quality: fewer on weak devices) and physics substeps per frame. */
  maxLive = TIER_LIVE; sub = 6;
  stats = { live: 0, corpses: 0, snaps: 0, falls: 0, ms: 0 };
  private readonly cand: any[] = [];

  constructor(game: any, maxSoldiers = 1024) {
    this.game = game;
    this.slotOf = new Int16Array(maxSoldiers).fill(-1);
    const ground = (x: number, z: number, y: number, out: Float64Array) => this.ground(x, z, y, out);
    this.B = new Biped(TIER_CAP, ground);
    this.B.wall_ = (x: number, y: number, z: number, r: number, out: Float64Array) => this.wall(x, y, z, r, out);
  }

  /** Ground height and slope under (x, z) near height y: terrain, decks, building floors and stairs. */
  private ground(x: number, z: number, y: number, out: Float64Array): void {
    const g = this.game, t = g.map.terrain;
    const h = groundAt(t, g.physics ? g.physics.structures : null, x, z, y + 0.5);
    out[0] = h;
    // slope (dh/dx, dh/dz): the terrain's; floors are level
    if (Math.abs(h - t.height(x, z)) < 0.05) {
      const e = 0.4;
      out[1] = (t.height(x + e, z) - t.height(x - e, z)) / (2 * e); out[2] = (t.height(x, z + e) - t.height(x, z - e)) / (2 * e);
    } else { out[1] = 0; out[2] = 0; }
  }

  /** Walls and solid props: pushes a contact sphere out (horizontal). */
  private wall(x: number, y: number, z: number, r: number, out: Float64Array): boolean {
    const ph = this.game.physics;
    if (!ph) return false;
    const s = this.cur, feet = s ? s.pos.y : y - 1;
    // the structure test takes feet height and blocks knee-to-head; a sphere low on the legs is left to the floor
    if (y - feet < 0.45) return false;
    _pp.x = x; _pp.y = feet; _pp.z = z;
    let hit = false;
    if (ph.structures && ph.structures.pushOut(_pp, r)) hit = true;
    if (ph.pushOut(_pp, r)) hit = true;
    if (!hit) return false;
    out[0] = _pp.x - x; out[1] = 0; out[2] = _pp.z - z;
    return true;
  }

  /** Can soldier s be a whole-body ragdoll right now? (Poses the rigid body does not model stay procedural.) */
  eligible(s: any): boolean {
    if (!s.alive || s.isPlayer || s.vehicle || !s.grounded || s.parachute || s.rappel || s.downed || s.stance === 2) return false;
    if (s.transT > 0 || s.ladder || s.climb || s.pow) return false;
    const P = this.game.ai && this.game.ai.physical;
    if (P && P.physicalAction && s.id < P.physicalAction.length && P.physicalAction[s.id]) return false;
    return true;
  }

  private release(k: number): void {
    const s = this.who[k];
    if (s && this.slotOf[s.id] === k) this.slotOf[s.id] = -1;
    if (s) s.bodyDown = false;
    this.who[k] = null; this.corpse[k] = 0;
    this.B.S.live[k] = 0;
  }

  private assign(k: number, s: any): void {
    const B = this.B;
    this.who[k] = s; this.slotOf[s.id] = k; this.corpse[k] = 0;
    this.cur = s;
    const model = s.weapon ? WEAPON_MODELS[s.weapon.id] : null;
    B.spawn(k, s.pos.x, s.pos.y, s.pos.z, s.yaw, model && model.kind !== 'launcher' ? model : model);
    B.snap(k, s.pos.x, s.pos.y, s.pos.z, s.yaw, s.moveX || 0, 0, s.moveZ || 0);
    B.follow[k] = 1;
    B.vC[k * 2] = s.moveX || 0; B.vC[k * 2 + 1] = s.moveZ || 0;
    this.stats.snaps++;
  }

  /** Per frame: (re)assign slots by camera distance, drive and step every body, couple capsules to bodies. */
  update(dt: number, camX: number, camZ: number): void {
    if (!this.enabled) return;
    const t0 = performance.now();
    const g = this.game, B = this.B, S = B.S, soldiers = g.soldiers;
    // 1) release: out of range, no longer eligible (corpses age out)
    let live = 0;
    for (let k = 0; k < TIER_CAP; k++) {
      const s = this.who[k];
      if (!s) continue;
      if (this.corpse[k] > 0) { this.corpse[k] -= dt; if (this.corpse[k] <= 0 || s.alive) this.release(k); continue; }
      const d2 = (s.pos.x - camX) ** 2 + (s.pos.z - camZ) ** 2;
      if (d2 > TIER_OUT * TIER_OUT || !this.eligible(s) && !(s.alive && B.mode[k] !== Mode.LOCO)) { this.release(k); continue; }
      live++;
    }
    // 2) admit the nearest eligible soldiers into free live slots
    if (live < this.maxLive) {
      const cand = this.cand; cand.length = 0;
      for (let i = 0; i < soldiers.length; i++) {
        const s = soldiers[i];
        if (s.id >= this.slotOf.length || this.slotOf[s.id] >= 0 || !this.eligible(s)) continue;
        const d2 = (s.pos.x - camX) ** 2 + (s.pos.z - camZ) ** 2;
        if (d2 > TIER_IN * TIER_IN) continue;
        s._tierD2 = d2; cand.push(s);
      }
      cand.sort(byD2);
      for (let i = 0; i < cand.length && live < this.maxLive; i++) {
        let k = -1;
        for (let j = 0; j < TIER_CAP; j++) if (!this.who[j]) { k = j; break; }
        if (k < 0) break;
        this.assign(k, cand[i]); live++;
      }
    }
    // 3) drive and step
    let corpses = 0;
    for (let k = 0; k < TIER_CAP; k++) {
      const s = this.who[k];
      if (!s) continue;
      this.cur = s;
      if (this.corpse[k] > 0) { corpses++; B.step(k, dt, this.sub); continue; }
      this.drive(k, s);
      B.step(k, Math.min(dt, 1 / 30), this.sub);
      this.couple(k, s);
    }
    this.cur = null;
    this.stats.live = live; this.stats.corpses = corpses; this.stats.ms = performance.now() - t0;
    void S;
  }

  /** The soldier's intent → the body's commands. */
  private drive(k: number, s: any): void {
    const B = this.B, o = k * 2;
    B.cmdV[o] = s.moveX || 0; B.cmdV[o + 1] = s.moveZ || 0;
    B.cmdYaw[k] = s.yaw; B.aimYaw[k] = s.yaw; B.aimPitch[k] = s.pitch || 0;
    B.crouch[k] = s.stance === 1 ? 1 : 0;
    B.sprint[k] = s.sprinting && s.speed > 5.4 ? 1 : 0;
    B.lowReady[k] = s.alert ? 0 : 1;
    const ws = s.weapon, model = ws ? WEAPON_MODELS[ws.id] : null;
    if (model !== B.model[k]) B.setWeapon(k, model);
    B.reloadT[k] = ws && ws.reloading ? ws.reloadProgress : -1;
    B.reloadEmpty[k] = ws && ws.reloadEmpty ? 1 : 0;
    B.loaded[k] = ws && ws.ammo > 0 ? 1 : 0;
    // the path he is meant to be on: his capsule
    const r3 = k * 3;
    B.ref[r3] = s.pos.x; B.ref[r3 + 2] = s.pos.z;
  }

  /** Body ↔ capsule: on his feet the capsule leads (leashed to the body); down, the body leads and he is held. */
  private couple(k: number, s: any): void {
    const B = this.B, c = B.com, o = k * 3;
    const dx = c[o] - s.pos.x, dz = c[o + 2] - s.pos.z, d = Math.hypot(dx, dz);
    if (B.mode[k] !== Mode.LOCO) {
      // knocked down or getting up: he stays where his body is
      s.bodyDown = true;
      const kp = k * NB * 3;
      s.pos.x = B.S.x[kp]; s.pos.z = B.S.x[kp + 2];
      return;
    }
    if (s.bodyDown) { s.bodyDown = false; this.stats.falls++; }
    if (d > SNAP_DIST) { B.snap(k, s.pos.x, s.pos.y, s.pos.z, s.yaw, s.moveX || 0, 0, s.moveZ || 0); this.stats.snaps++; return; }
    if (d > LEASH) { const e = (d - LEASH) / d; s.pos.x += dx * e; s.pos.z += dz * e; }
  }

  /** A ballistic or blast impulse (world N·s) on soldier s at world point (px, py, pz) (NaN: by zone). */
  hit(s: any, jx: number, jy: number, jz: number, zone: number, blast: boolean, px = NaN, py = NaN, pz = NaN): boolean {
    const k = s.id < this.slotOf.length ? this.slotOf[s.id] : -1;
    if (k < 0) return false;
    const B = this.B, S = B.S, nb = S.nb;
    if (blast) {
      // the blast front takes the whole body (a little more on the trunk), and his balance with it
      for (let b = 0; b < NB; b++) {
        const kb = k * nb + b, m = 1 / S.im[kb], share = m / B.totalMass;
        S.impulse(k, b, S.x[kb * 3], S.x[kb * 3 + 1], S.x[kb * 3 + 2], jx * share, jy * share, jz * share);
      }
      B.bal[k] = Math.max(0, B.bal[k] - Math.hypot(jx, jy, jz) / 60);
      return true;
    }
    const b = ZONE_BODY[zone] ?? Bd.TORSO, kb = k * nb + b;
    if (!Number.isFinite(px)) { px = S.x[kb * 3]; py = S.x[kb * 3 + 1]; pz = S.x[kb * 3 + 2]; }
    S.impulse(k, b, px, py, pz, jx, jy, jz);
    B.bal[k] = Math.max(0, B.bal[k] - Math.hypot(jx, jy, jz) / 40);
    return true;
  }

  /** A kill: the body goes slack where it is and stays as a corpse. Returns false if he has no body (use the pool). */
  kill(s: any, jx: number, jy: number, jz: number): boolean {
    const k = s.id < this.slotOf.length ? this.slotOf[s.id] : -1;
    if (k < 0) return false;
    const B = this.B, S = B.S;
    B.tone[k] = 0; B.follow[k] = 0;
    S.impulse(k, Bd.TORSO, S.x[(k * NB + Bd.TORSO) * 3], S.x[(k * NB + Bd.TORSO) * 3 + 1], S.x[(k * NB + Bd.TORSO) * 3 + 2], jx, jy, jz);
    // the rifle drops from the dead hands
    S.jOn[k * S.nj + 12] = 0; S.jOn[k * S.nj + 13] = 0;
    this.corpse[k] = CORPSE_LIFE;
    s.bodyDown = false;
    return true;
  }

  /** Has soldier s (alive or a fresh corpse) got a body? */
  has(s: any): boolean { return s.id < this.slotOf.length && this.slotOf[s.id] >= 0; }
  /** Slot of a corpse by soldier (−1 none). */
  slot(s: any): number { return s.id < this.slotOf.length ? this.slotOf[s.id] : -1; }

  /**
   * Renderer hook: overwrites the bone matrices of slot k (already posed procedurally at out[off..]) with the bodies:
   * every body bone from its rigid body, the held weapon from the gun body, and what rides on the torso / weapon
   * carried along rigidly. `weaponBone` / `magBone`: the held weapon's bones (−1: none in hand).
   */
  writeBones(k: number, out: Float32Array, off: number, weaponBone: number, magBone: number): void {
    const S = this.B.S, nb = S.nb, sk = S.sk;
    // riders on the torso: new = torsoNew · inv(torsoOld) · old
    readM(out, off + BONE.TORSO * 16, _T);
    invRigid(_T, _I);
    bodyMatrix(S, k * nb + Bd.TORSO, sk.rest, Bd.TORSO, TORSO_J, _M);
    mul(_M, _I, _T); // _T = torsoNew · inv(torsoOld)
    for (let i = 0; i < TORSO_RIDERS.length; i++) {
      const b = TORSO_RIDERS[i];
      if (b === weaponBone || b === magBone || out[off + b * 16 + 15] === 0) continue;
      readM(out, off + b * 16, _I); mul(_T, _I, _M); writeM(_M, out, off + b * 16);
    }
    if (out[off + BONE.CHUTE * 16 + 15] !== 0) { readM(out, off + BONE.CHUTE * 16, _I); mul(_T, _I, _M); writeM(_M, out, off + BONE.CHUTE * 16); }
    for (let i = 0; i < BONE_BODY.length; i++) {
      const e = BONE_BODY[i], body = e[1];
      bodyMatrix(S, k * nb + body, sk.rest, body, e[2], _M);
      writeM(_M, out, off + e[0] * 16);
    }
    // the weapon in hand: its body's frame is the model frame shifted by the weapon's centre of mass
    if (weaponBone >= 0 && out[off + weaponBone * 16 + 15] !== 0) {
      readM(out, off + weaponBone * 16, _T); invRigid(_T, _I);
      const kg = k * nb + Bd.GUN, gc = this.B.gunCom, o = k * 3;
      rigid(S.q, kg * 4, S.x[kg * 3], S.x[kg * 3 + 1], S.x[kg * 3 + 2], -gc[o], -gc[o + 1], -gc[o + 2], _M);
      writeM(_M, out, off + weaponBone * 16);
      if (magBone >= 0 && out[off + magBone * 16 + 15] !== 0) {
        mul(_M, _I, _T); readM(out, off + magBone * 16, _I); mul(_T, _I, _M); writeM(_M, out, off + magBone * 16);
      }
    }
  }

  /**
   * A shot's recoil (N·s) into the weapon body: back along the bore, a little up, at the grip — the arms and the
   * shoulder take it through their joints and muscles (muzzle climb and the rock of the torso are physical).
   */
  kick(s: any, J: number): void {
    const k = this.slot(s);
    if (k < 0 || !this.B.model[k]) return;
    const S = this.B.S, kg = k * S.nb + Bd.GUN, m = this.B.model[k], gc = this.B.gunCom, o = k * 3;
    qrot(S.q, kg * 4, 0, 0, 1, _o, 0);
    qrot(S.q, kg * 4, m.grip[0] - gc[o], m.grip[1] - gc[o + 1] + 0.06, m.grip[2] - gc[o + 2], _g, 0);
    S.impulse(k, Bd.GUN, S.x[kg * 3] + _g[0], S.x[kg * 3 + 1] + _g[1], S.x[kg * 3 + 2] + _g[2], -_o[0] * J, -_o[1] * J + J * 0.25, -_o[2] * J);
  }

  /** Muzzle point and direction of soldier s's weapon body (world), for firing from the barrel; false if no body. */
  muzzle(s: any, pos: Float64Array, dir: Float64Array): boolean {
    const k = this.slot(s);
    if (k < 0 || !this.B.model[k]) return false;
    const S = this.B.S, kg = k * S.nb + Bd.GUN, m = this.B.model[k], gc = this.B.gunCom, o = k * 3;
    qrot(S.q, kg * 4, m.muzzle[0] - gc[o], m.muzzle[1] - gc[o + 1], m.muzzle[2] - gc[o + 2], _g, 0);
    pos[0] = S.x[kg * 3] + _g[0]; pos[1] = S.x[kg * 3 + 1] + _g[1]; pos[2] = S.x[kg * 3 + 2] + _g[2];
    qrot(S.q, kg * 4, 0, 0, 1, dir, 0);
    return true;
  }
}

function byD2(a: any, b: any): number { return a._tierD2 - b._tierD2; }

/** Column-major 4×4 (three.js layout) of a body: world = x + R(q)·(p − rest + J) for bone-local p. */
function bodyMatrix(S: any, kb: number, rest: Float64Array, b: number, J: number[], out: Float64Array): void {
  rigid(S.q, kb * 4, S.x[kb * 3], S.x[kb * 3 + 1], S.x[kb * 3 + 2], J[0] - rest[b * 3], J[1] - rest[b * 3 + 1], J[2] - rest[b * 3 + 2], out);
}

/** out = T(x) · R(q) · T(o). */
function rigid(q: Float64Array, k: number, x: number, y: number, z: number, ox: number, oy: number, oz: number, out: Float64Array): void {
  const qx = q[k], qy = q[k + 1], qz = q[k + 2], qw = q[k + 3];
  const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
  const m0 = 1 - 2 * (yy + zz), m1 = 2 * (xy + wz), m2 = 2 * (xz - wy);
  const m4 = 2 * (xy - wz), m5 = 1 - 2 * (xx + zz), m6 = 2 * (yz + wx);
  const m8 = 2 * (xz + wy), m9 = 2 * (yz - wx), m10 = 1 - 2 * (xx + yy);
  out[0] = m0; out[1] = m1; out[2] = m2; out[3] = 0;
  out[4] = m4; out[5] = m5; out[6] = m6; out[7] = 0;
  out[8] = m8; out[9] = m9; out[10] = m10; out[11] = 0;
  out[12] = x + m0 * ox + m4 * oy + m8 * oz; out[13] = y + m1 * ox + m5 * oy + m9 * oz; out[14] = z + m2 * ox + m6 * oy + m10 * oz; out[15] = 1;
}

function readM(src: Float32Array, off: number, out: Float64Array): void { for (let i = 0; i < 16; i++) out[i] = src[off + i]; }
function writeM(m: Float64Array, out: Float32Array, off: number): void { for (let i = 0; i < 16; i++) out[off + i] = m[i]; }

/** out = a · b (column-major). out must not alias a or b. */
const _mm = new Float64Array(16);
function mul(a: Float64Array, b: Float64Array, out: Float64Array): void {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    _mm[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  out.set(_mm);
}

/** Inverse of a rigid (rotation + translation, possibly uniformly scaled) matrix. */
function invRigid(m: Float64Array, out: Float64Array): void {
  // general inverse via the 3×3 block (bones may carry a scale)
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
  const A = e * i - f * h, B_ = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B_ + c * C || 1e-9, id = 1 / det;
  const i00 = A * id, i01 = -(b * i - c * h) * id, i02 = (b * f - c * e) * id;
  const i10 = B_ * id, i11 = (a * i - c * g) * id, i12 = -(a * f - c * d) * id;
  const i20 = C * id, i21 = -(a * h - b * g) * id, i22 = (a * e - b * d) * id;
  const tx = m[12], ty = m[13], tz = m[14];
  out[0] = i00; out[1] = i10; out[2] = i20; out[3] = 0;
  out[4] = i01; out[5] = i11; out[6] = i21; out[7] = 0;
  out[8] = i02; out[9] = i12; out[10] = i22; out[11] = 0;
  out[12] = -(i00 * tx + i01 * ty + i02 * tz); out[13] = -(i10 * tx + i11 * ty + i12 * tz); out[14] = -(i20 * tx + i21 * ty + i22 * tz); out[15] = 1;
  void _o;
}
