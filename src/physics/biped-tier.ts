/**
 * Injury tier: whole rigid-body ragdolls (biped.ts) for the soldiers near the camera who are hurt badly enough that
 * their body takes over — shot in the leg, stunned by a head hit, struck hard in the trunk, thrown by a blast,
 * downed or dying. Fourteen bodies on muscle-driven joints: a leg wound buckles the knee under his weight and he
 * stumbles or goes down, a stun crumples him, a casualty lies slack, a death falls as it was struck. Healthy soldiers
 * are never here: they walk on the procedural gait (entities/gait.ts) with the M2 hit-flinch springs on top.
 *
 * A soldier enters at the moment of the injury, seeded from the bones the renderer drew last frame (so the hand-over
 * is seamless), moving at his capsule's velocity. The game still owns where he is (navigation, the AI's decisions):
 * on his feet the body follows his capsule; knocked down, the capsule is held where the body lies until he is up.
 * Once his wounds have settled (limb weakness and shock healed, on his feet and balanced for a moment) he is released
 * and the renderer blends his last body pose back into the animation; a lasting wound shows from then on as a limp.
 * Downed casualties keep their body (it sleeps once still) until they are dragged, treated or die.
 *
 * Deaths keep their body as a corpse: the muscles go slack (tone 0) and it falls as it was struck, drawn from its
 * bodies for CORPSE_LIFE seconds (in place of the renderer's Verlet ragdoll).
 *
 * Zero per-frame allocation.
 */
import { Biped, Bd, Mode, NB } from './biped.ts';
import { qrot, qbasis, qmul, qconjMul } from './xpbd-rig.ts';
import { WEAPON_MODELS } from '../entities/models/weapon-models.js';
import { BONE, RIG } from '../entities/soldier-rig.js';
import { groundAt } from '../entities/soldier.js';
import { PhysAct } from '../ai/agent-state.ts';
import { gaitReset } from '../entities/gait.ts';
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** Live bodies and corpses at once. */
export const TIER_LIVE = 24, TIER_CORPSES = 16, TIER_CAP = TIER_LIVE + TIER_CORPSES;
/** Within this camera distance (m) a body takes the full substeps; beyond it, `subFar` (it holds, with less margin). */
export const TIER_NEAR = 25;
/** Camera distance (m) within which an injury (or a death) gets a body / beyond which it is released. */
export const TIER_IN = 55, TIER_OUT = 65;
/** Seconds a corpse body stays (then the slot is freed and the corpse is no longer drawn). */
export const CORPSE_LIFE = 10;
/** Released once his wounds have settled and he has stood balanced this long (s). */
const CALM_T = 1.2;
/** Leg / shock weakness below which a wound counts as settled. */
const CALM_HURT = 0.15;
/** Top speed of a whole body (m/s): a loaded soldier's sprint. Faster commands are held to it (the capsule waits on
 *  its leash): past this the running gait loses its margin and falls. */
export const TIER_VMAX = 6.5;
/** Body more than this far from the capsule (m): snapped back (teleport, vehicle exit, the nav moved him). */
const SNAP_DIST = 1.6;
/** …for this long (s), or ever beyond SNAP_FAR (m): a body braking from a run may overshoot a capsule that stopped */
const SNAP_T = 0.75, SNAP_FAR = 4;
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
  /** each capsule's position after the last coupling and its measured (smoothed) velocity */
  private readonly last = new Float64Array(TIER_CAP * 2);
  private readonly vm = new Float64Array(TIER_CAP * 2);
  /** how long each body has been beyond SNAP_DIST from its capsule */
  private readonly apart = new Float64Array(TIER_CAP);
  /** each slot's squared camera distance this frame (substep level of detail) */
  private readonly d2 = new Float64Array(TIER_CAP);
  /** (debug) seconds since a wall last pushed any part of the body */
  private readonly wallT = new Float64Array(TIER_CAP).fill(99);
  /** The soldier whose body is being stepped (for the ground query). */
  private cur: any = null;
  private dtNow = 1 / 60;
  enabled = true;
  /** Live bodies allowed (quality: fewer on weak devices) and physics substeps per frame. */
  maxLive = TIER_LIVE; sub = 6; subFar = 4;
  /** Frame budget (ms) for the whole tier: over it, the live count backs off (farthest bodies go back to animation). */
  budgetMs = 3;
  /** the adaptive live cap (≤ maxLive) and the smoothed tier cost */
  liveCap = TIER_LIVE; private ema = 0; private adaptT = 0;
  /** debug: when an array, every fall and desync snap is recorded in it (tools only) */
  log: any[] | null = null;
  /** (debug) per slot: the drive inputs since admission (up to 60 s), attached to each logged fall for replay in the lab */
  private rec: number[][][] = [];
  stats = { live: 0, corpses: 0, snaps: 0, admits: 0, seeded: 0, released: 0, cap: TIER_LIVE, hits: 0, kills: 0, falls: 0, ms: 0 };
  private readonly cand: any[] = [];
  /** seconds each live body has stood with its wounds settled */
  private readonly calm = new Float64Array(TIER_CAP);
  private camX = 1e9; private camZ = 1e9; private nLive = 0; private nCorpses = 0;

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

  /** Could soldier s have a body right now? (Poses the rigid body does not model stay procedural.) A casualty can. */
  eligible(s: any): boolean {
    if (!s.alive || s.isPlayer || s.vehicle || s.parachute || s.rappel) return false;
    if (!s.downed && (!s.grounded || s.stance === 2)) return false;
    if (s.transT > 0 || s.ladder || s.climb || s.pow) return false;
    return !this.acted(s);
  }

  /** Is soldier s in a scripted physical action (drag, CPR, rope, digging, a seat…)? Those stay procedural.
   *  Moving, firing, taking cover, flinching and lying wounded are the body's own business. */
  private acted(s: any): boolean {
    const P = this.game.ai && this.game.ai.physical;
    const a = P && P.physicalAction && s.id < P.physicalAction.length ? P.physicalAction[s.id] : 0;
    return a !== PhysAct.IDLE && a !== PhysAct.MOVE && a !== PhysAct.FIRE && a !== PhysAct.COVER &&
      a !== PhysAct.SUPPRESSION_FLINCH && a !== PhysAct.RECON_FIRE && a !== PhysAct.DOWNED;
  }

  /** Is soldier s flinching under fire this moment? (he ducks: a crouch the body has to balance through) */
  private flinch(s: any): boolean {
    const P = this.game.ai && this.game.ai.physical;
    return !!(P && P.physicalAction && s.id < P.physicalAction.length && P.physicalAction[s.id] === PhysAct.SUPPRESSION_FLINCH);
  }

  /** A body already in the tier that is down (knocked over, getting up, or wounded and helpless) stays physical. */
  private held(k: number, s: any): boolean {
    return s.alive && !s.vehicle && !this.acted(s) && (s.downed || this.B.mode[k] !== Mode.LOCO);
  }

  private release(k: number): void {
    const s = this.who[k];
    if (s && this.slotOf[s.id] === k) this.slotOf[s.id] = -1;
    if (s) { s.bodyDown = false; if (s.alive) { gaitReset(s.id); this.stats.released++; } }
    this.who[k] = null; this.corpse[k] = 0;
    this.B.S.live[k] = 0;
  }

  /** Gives soldier s the body in slot k: in the pose he was drawn in last frame (standing, if he was not drawn). */
  private assign(k: number, s: any): void {
    const B = this.B;
    this.who[k] = s; this.slotOf[s.id] = k; this.corpse[k] = 0; this.calm[k] = 0;
    this.cur = s;
    const model = s.weapon ? WEAPON_MODELS[s.weapon.id] : null;
    B.spawn(k, s.pos.x, s.pos.y, s.pos.z, s.yaw, model);
    B.crouch[k] = s.stance === 1 || s.stance === 3 ? 1 : 0;
    B.snap(k, s.pos.x, s.pos.y, s.pos.z, s.yaw, s.moveX || 0, 0, s.moveZ || 0);
    if (this.seed(k, s)) this.stats.seeded++;
    // (his intended path runs from where he stands at the commanded velocity, as in the lab; the capsule is not
    // the reference: it leads the body by up to the leash, and the stabiliser would drag him forward to it)
    B.follow[k] = 0;
    B.vC[k * 2] = s.moveX || 0; B.vC[k * 2 + 1] = s.moveZ || 0;
    this.last[k * 2] = s.pos.x; this.last[k * 2 + 1] = s.pos.z;
    this.vm[k * 2] = s.moveX || 0; this.vm[k * 2 + 1] = s.moveZ || 0;
    this.d2[k] = (s.pos.x - this.camX) ** 2 + (s.pos.z - this.camZ) ** 2;
    this.stats.admits++;
    if (this.rec[k]) this.rec[k].length = 0;
  }

  /**
   * Seeds body k from the bone matrices the renderer drew soldier s with (the inverse of writeBones), so the body
   * takes over from the animation without a pop. Bodies with no bone of their own (feet; the rifle when it is not
   * drawn) keep where the standing snap put them relative to their parent. False if he was not drawn lately.
   */
  private seed(k: number, s: any): boolean {
    const R = this.game.soldierRenderer;
    const off = R && R.boneRow ? R.boneRow(s) : -1;
    if (off < 0) return false;
    const data: Float32Array = R.rowData, wb: number = R.rowWeapon;
    for (let i = 0; i < BONE_BODY.length; i++) if (data[off + BONE_BODY[i][0] * 16 + 15] === 0) return false;
    const S = this.B.S, nb = S.nb, sk = S.sk, x = S.x, q = S.q;
    // the riders' poses relative to their parents, from the snap
    for (let i = 0; i < RIDE.length; i++) {
      const c = k * nb + RIDE[i][0], p = k * nb + RIDE[i][1];
      qconjMul(q, p * 4, q, c * 4, _rq, i * 4);
      qrot(q, p * 4, x[c * 3] - x[p * 3], x[c * 3 + 1] - x[p * 3 + 1], x[c * 3 + 2] - x[p * 3 + 2], _rx, i * 3, true);
    }
    for (let i = 0; i < BONE_BODY.length; i++) {
      const e = BONE_BODY[i], b = e[1], J = e[2];
      readM(data, off + e[0] * 16, _M);
      setBody(S, k * nb + b, _M, J[0] - sk.rest[b * 3], J[1] - sk.rest[b * 3 + 1], J[2] - sk.rest[b * 3 + 2], 1);
    }
    let gun = false;
    if (this.B.model[k] && wb >= 0 && data[off + wb * 16 + 15] !== 0) {
      readM(data, off + wb * 16, _M);
      const gc = this.B.gunCom, o = k * 3;
      setBody(S, k * nb + Bd.GUN, _M, gc[o], gc[o + 1], gc[o + 2], -1);
      gun = true;
    }
    for (let i = 0; i < RIDE.length; i++) {
      if (gun && RIDE[i][0] === Bd.GUN) continue;
      const c = k * nb + RIDE[i][0], p = k * nb + RIDE[i][1];
      qmul(q, p * 4, _rq, i * 4, q, c * 4);
      qrot(q, p * 4, _rx[i * 3], _rx[i * 3 + 1], _rx[i * 3 + 2], _g, 0);
      x[c * 3] = x[p * 3] + _g[0]; x[c * 3 + 1] = x[p * 3 + 1] + _g[1]; x[c * 3 + 2] = x[p * 3 + 2] + _g[2];
    }
    // nothing under the ground: lift the whole body by its deepest contact
    let lift = 0;
    for (let c = 0; c < S.nc; c++) {
      S.point(k, sk.cBody[c], sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _g);
      this.ground(_g[0], _g[2], _g[1], _o);
      lift = Math.max(lift, _o[0] + sk.cRad[c] - _g[1]);
    }
    const vx = s.moveX || 0, vz = s.moveZ || 0;
    for (let b = 0; b < nb; b++) {
      const kb = k * nb + b;
      x[kb * 3 + 1] += lift;
      for (let a = 0; a < 3; a++) S.xp[kb * 3 + a] = x[kb * 3 + a];
      for (let a = 0; a < 4; a++) S.qp[kb * 4 + a] = q[kb * 4 + a];
      S.v[kb * 3] = vx; S.v[kb * 3 + 1] = 0; S.v[kb * 3 + 2] = vz;
      S.w[kb * 3] = S.w[kb * 3 + 1] = S.w[kb * 3 + 2] = 0;
    }
    S.refreshI(k);
    this.B.resetRef(k);
    return true;
  }

  /** Per frame: (re)assign slots by camera distance, drive and step every body, couple capsules to bodies. */
  update(dt: number, camX: number, camZ: number): void {
    if (!this.enabled) return;
    const t0 = performance.now();
    this.dtNow = dt;
    const g = this.game, B = this.B, S = B.S, soldiers = g.soldiers;
    this.camX = camX; this.camZ = camZ;
    // 1) release: out of range, no longer able to have a body, or recovered (corpses age out)
    let live = 0, far = -1, farD2 = -1;
    for (let k = 0; k < TIER_CAP; k++) {
      const s = this.who[k];
      if (!s) continue;
      if (this.corpse[k] > 0) { this.corpse[k] -= dt; if (this.corpse[k] <= 0 || s.alive) this.release(k); continue; }
      const d2 = (s.pos.x - camX) ** 2 + (s.pos.z - camZ) ** 2;
      this.d2[k] = d2;
      if (d2 > TIER_OUT * TIER_OUT || !this.eligible(s) && !this.held(k, s)) { this.release(k); continue; }
      // his wounds have settled and he has stood balanced a moment: back to the animation (a limp, if it lasts)
      if (!s.downed && B.mode[k] === Mode.LOCO && this.settled(k)) {
        this.calm[k] += dt;
        if (this.calm[k] > CALM_T) { this.release(k); continue; }
      } else this.calm[k] = 0;
      if (B.mode[k] === Mode.LOCO && d2 > farD2) { farD2 = d2; far = k; }
      live++;
    }
    // over budget: one body a frame goes back to the animation (the farthest one on his feet)
    const cap = Math.min(this.maxLive, this.liveCap);
    if (live > cap && far >= 0) { this.release(far); live--; }
    // 2) casualties in range get a body (the injuries themselves admit through hit())
    if (live < cap) {
      const cand = this.cand; cand.length = 0;
      for (let i = 0; i < soldiers.length; i++) {
        const s = soldiers[i];
        if (!s.downed || !s.alive || s.id >= this.slotOf.length || this.slotOf[s.id] >= 0 || !this.eligible(s)) continue;
        const d2 = (s.pos.x - camX) ** 2 + (s.pos.z - camZ) ** 2;
        if (d2 > TIER_IN * TIER_IN) continue;
        s._tierD2 = d2; cand.push(s);
      }
      if (cand.length > 1) cand.sort(byD2);
      for (let i = 0; i < cand.length && live < cap; i++) {
        const k = this.free();
        if (k < 0) break;
        this.assign(k, cand[i]); live++;
      }
    }
    this.nLive = live;
    // 3) drive and step
    let corpses = 0;
    for (let k = 0; k < TIER_CAP; k++) {
      const s = this.who[k];
      if (!s) continue;
      this.cur = s;
      if (this.corpse[k] > 0) {
        corpses++;
        // a corpse that has come to rest sleeps (no cost) until something strikes it
        if (S.asleep[k]) continue;
        B.step(k, Math.min(dt, 1 / 30), this.subFar);
        if (this.resting(k)) { if (++S.still[k] > 30) S.asleep[k] = 1; } else S.still[k] = 0;
        continue;
      }
      // a casualty lying still sleeps (no cost) until he is struck, moved or revived
      if (S.asleep[k]) { if (s.downed) continue; S.asleep[k] = 0; S.still[k] = 0; }
      this.drive(k, s, dt);
      B.step(k, Math.min(dt, 1 / 30), this.d2[k] < TIER_NEAR * TIER_NEAR ? this.sub : this.subFar);
      if (s.downed && B.mode[k] !== Mode.LOCO) { if (this.resting(k)) { if (++S.still[k] > 45) S.asleep[k] = 1; } else S.still[k] = 0; }
      if (this.log) {
        const S2 = B.S, nc = S2.nc; let any = false;
        for (let c = 0; c < nc; c++) { const q = (k * nc + c) * 3; if (S2.wall[q] !== 0 || S2.wall[q + 2] !== 0) { any = true; break; } }
        this.wallT[k] = any ? 0 : this.wallT[k] + dt;
      }
      this.couple(k, s);
      this.last[k * 2] = s.pos.x; this.last[k * 2 + 1] = s.pos.z;
    }
    this.cur = null; this.nCorpses = corpses;
    const ms = performance.now() - t0;
    this.stats.live = live; this.stats.corpses = corpses; this.stats.ms = ms;
    // adapt the live cap to the budget (slowly: one body per half second)
    this.ema += (ms - this.ema) * 0.05;
    this.adaptT += dt;
    if (this.adaptT > 0.5) {
      this.adaptT = 0;
      if (this.ema > this.budgetMs && this.liveCap > 4) this.liveCap--;
      else if (this.ema < this.budgetMs * 0.7 && this.liveCap < this.maxLive && live >= this.liveCap) this.liveCap++;
    }
    this.stats.cap = this.liveCap;
    void S;
  }

  /** Body k's wounds have settled: limbs and shock healed, no stun, his balance back. */
  private settled(k: number): boolean {
    const B = this.B, h = B.hurt, o = k * 4;
    return h[o] < CALM_HURT && h[o + 1] < CALM_HURT && h[o + 2] < CALM_HURT && h[o + 3] < CALM_HURT &&
      B.shk[k] < 0.05 && B.stun[k] <= 0 && B.bal[k] > 0.7;
  }

  private free(): number {
    for (let j = 0; j < TIER_CAP; j++) if (!this.who[j]) return j;
    return -1;
  }

  /**
   * Is this hit bad enough for his body to take over? A leg wound (the knee gives), a head hit the helmet held (a
   * stun), a pelvis wound, a heavy trunk hit, a blast that throws him, or any wound that leaves him near death.
   * Arms and grazes stay on the animation (the M2 flinch springs answer those).
   */
  severe(s: any, zone: number, blast: boolean, dmg: number): boolean {
    if (s.downed || s._knockHit || s.knocked || s.health < 30) return true;
    if (blast) return dmg >= 12;
    switch (zone) {
      case 1: return true;
      case 2: case 3: return dmg >= 6;
      case 6: return dmg >= 10;
      case 0: return dmg >= 30;
      default: return false;
    }
  }

  /** Soldier s gets a body now, if he can have one, is in range and the budget allows. */
  admit(s: any): boolean {
    if (!this.enabled || s.id >= this.slotOf.length || this.slotOf[s.id] >= 0 || !this.eligible(s)) return false;
    if ((s.pos.x - this.camX) ** 2 + (s.pos.z - this.camZ) ** 2 > TIER_IN * TIER_IN) return false;
    if (this.nLive >= Math.min(this.maxLive, this.liveCap)) return false;
    const k = this.free();
    if (k < 0) return false;
    this.assign(k, s); this.nLive++;
    return true;
  }

  /** Every part of body k nearly still (a settled corpse). */
  private resting(k: number): boolean {
    const S = this.B.S, nb = S.nb;
    for (let b = 0; b < nb; b++) {
      const o = (k * nb + b) * 3;
      if (S.v[o] * S.v[o] + S.v[o + 1] * S.v[o + 1] + S.v[o + 2] * S.v[o + 2] > 0.01 || S.w[o] * S.w[o] + S.w[o + 1] * S.w[o + 1] + S.w[o + 2] * S.w[o + 2] > 0.04) return false;
    }
    return true;
  }

  /** The soldier's intent → the body's commands. */
  private drive(k: number, s: any, dt: number): void {
    const B = this.B, o = k * 2;
    // wounded and down: his muscles go slack and he collapses; he cannot get up until he is revived
    if (s.downed || s.knocked) {
      B.tone[k] = s.knocked && !s.downed ? 0.4 : 0.25;
      if (B.mode[k] === Mode.LOCO) { B.mode[k] = Mode.FALLEN; B.modeT[k] = 0; B.stats.falls++; }
    } else B.tone[k] = 1;
    // what his capsule actually did (blocked by a wall, slowed by water or a wound), not just what he wanted
    const ix = s.moveX || 0, iz = s.moveZ || 0, il = Math.hypot(ix, iz);
    let mx = (s.pos.x - this.last[o]) / Math.max(dt, 1e-3), mz = (s.pos.z - this.last[o + 1]) / Math.max(dt, 1e-3);
    const ml = Math.hypot(mx, mz), cap = Math.max(il, 1) * 1.2;
    if (ml > cap) { mx *= cap / ml; mz *= cap / ml; }      // a teleport is not a velocity
    const a = Math.min(1, dt * 12);
    this.vm[o] += (mx - this.vm[o]) * a; this.vm[o + 1] += (mz - this.vm[o + 1]) * a;
    // the measured speed, steered by his intent (so a stop or a turn is not a frame late)
    // (only the part of it along his intent: a capsule pushed back off a wall is not moving forward)
    const vl = il > 1e-3 ? clamp((this.vm[o] * ix + this.vm[o + 1] * iz) / il, 0, il) : 0;
    const vc = Math.min(vl, TIER_VMAX);
    B.cmdV[o] = il > 1e-3 ? ix * vc / il : 0; B.cmdV[o + 1] = il > 1e-3 ? iz * vc / il : 0;
    B.cmdYaw[k] = s.yaw; B.aimYaw[k] = s.yaw; B.aimPitch[k] = s.pitch || 0;
    B.crouch[k] = s.stance === 1 || s.stance === 3 || this.flinch(s) ? 1 : 0;
    B.sprint[k] = s.sprinting && s.speed > 5.4 ? 1 : 0;
    B.lowReady[k] = s.alert ? 0 : 1;
    const ws = s.weapon, model = ws ? WEAPON_MODELS[ws.id] : null;
    if (model !== B.model[k]) B.setWeapon(k, model);
    if (this.log) {
      const R = this.rec[k] || (this.rec[k] = []);
      R.push([dt, B.cmdV[o], B.cmdV[o + 1], B.cmdYaw[k], B.aimYaw[k], B.aimPitch[k], B.crouch[k], B.sprint[k], B.lowReady[k], B.ground[k]]);
      if (R.length > 3600) R.shift();
    }
    B.reloadT[k] = ws && ws.reloading ? ws.reloadProgress : -1;
    B.reloadEmpty[k] = ws && ws.reloadEmpty ? 1 : 0;
    B.loaded[k] = ws && ws.ammo > 0 ? 1 : 0;
  }

  /** Body ↔ capsule: on his feet the capsule leads (leashed to the body); down, the body leads and he is held. */
  private couple(k: number, s: any): void {
    const B = this.B, c = B.com, o = k * 3;
    const dx = c[o] - s.pos.x, dz = c[o + 2] - s.pos.z, d = Math.hypot(dx, dz);
    if (B.mode[k] !== Mode.LOCO) {
      // knocked down or getting up: he stays where his body is
      if (this.log && !s.bodyDown && B.mode[k] === Mode.FALLEN) this.note('fall', k, s, d);
      s.bodyDown = true;
      const kp = k * NB * 3;
      s.pos.x = B.S.x[kp]; s.pos.z = B.S.x[kp + 2];
      return;
    }
    if (s.bodyDown) { s.bodyDown = false; this.stats.falls++; }
    this.apart[k] = d > SNAP_DIST ? this.apart[k] + Math.min(this.dtNow, 1 / 30) : 0;
    if (d > SNAP_FAR || this.apart[k] > SNAP_T) { this.apart[k] = 0; if (this.log) this.note('snap', k, s, d); B.snap(k, s.pos.x, s.pos.y, s.pos.z, s.yaw, B.cmdV[k * 2], 0, B.cmdV[k * 2 + 1]); this.stats.snaps++; return; }
    if (d > LEASH) { const e = (d - LEASH) / d; s.pos.x += dx * e; s.pos.z += dz * e; }
  }

  private note(kind: string, k: number, s: any, d: number): void {
    const B = this.B, o = k * 3, P = this.game.ai && this.game.ai.physical;
    const f = (v: number) => Math.round(v * 100) / 100;
    this.log!.push({ kind, t: f(this.game.time), id: s.id, d: f(d), pos: [f(s.pos.x), f(s.pos.y), f(s.pos.z)], com: [f(B.com[o]), f(B.com[o + 1]), f(B.com[o + 2])],
      ground: f(B.ground[k]), slope: [f(B.gSlope[k * 2]), f(B.gSlope[k * 2 + 1])], cmd: [f(B.cmdV[k * 2]), f(B.cmdV[k * 2 + 1])], intent: [f(s.moveX || 0), f(s.moveZ || 0)],
      v: [f(B.comV[o]), f(B.comV[o + 1]), f(B.comV[o + 2])], crouch: B.crouch[k], act: P ? P.physicalAction[s.id] : -1, bal: f(B.bal[k]), air: f(B.air[k]),
      feet: B.feet[k], gait: B.gait[k], wallT: f(this.wallT[k]), yawOff: f(Math.atan2(Math.sin(s.yaw - Math.atan2(B.cmdV[k * 2], B.cmdV[k * 2 + 1])), Math.cos(s.yaw - Math.atan2(B.cmdV[k * 2], B.cmdV[k * 2 + 1])))), sprint: B.sprint[k], weapon: s.weapon ? s.weapon.id : null, up: f(B.torsoUp(k)), stance: s.stance, hp: f(s.health), rec: kind === 'fall' && this.rec[k] ? this.rec[k].slice() : null, weaponId: s.weapon ? s.weapon.id : null });
  }

  /**
   * A ballistic or blast impulse (world N·s) on soldier s at world point (px, py, pz) (NaN: by zone), `dmg` the
   * wound's damage. A severe one gives him a body first (severe()); false if he has none (the animation flinches).
   */
  hit(s: any, jx: number, jy: number, jz: number, zone: number, blast: boolean, px = NaN, py = NaN, pz = NaN, dmg = 0): boolean {
    let k = s.id < this.slotOf.length ? this.slotOf[s.id] : -1;
    if (k < 0) {
      if (!this.severe(s, zone, blast, dmg) || !this.admit(s)) return false;
      k = this.slotOf[s.id];
    }
    const B = this.B, S = B.S, nb = S.nb;
    this.stats.hits++;
    if (blast) {
      // the blast front takes the whole body (a little more on the trunk), and his balance with it
      for (let b = 0; b < NB; b++) {
        const kb = k * nb + b, m = 1 / S.im[kb], share = m / B.totalMass;
        S.impulse(k, b, S.x[kb * 3], S.x[kb * 3 + 1], S.x[kb * 3 + 2], jx * share, jy * share, jz * share);
      }
      const jm = Math.hypot(jx, jy, jz);
      B.bal[k] = Math.max(0, B.bal[k] - jm / 60);
      B.wound(k, -1, 0, clamp(jm / 120, 0, 0.9));
      return true;
    }
    const b = ZONE_BODY[zone] ?? Bd.TORSO, kb = k * nb + b;
    if (!Number.isFinite(px)) { px = S.x[kb * 3]; py = S.x[kb * 3 + 1]; pz = S.x[kb * 3 + 2]; }
    S.impulse(k, b, px, py, pz, jx, jy, jz);
    // the wound where it struck (severity from the round's impulse): his own muscles do the rest
    const jm = Math.hypot(jx, jy, jz), sv = clamp(jm / 8, 0.25, 1);
    switch (zone) {
      case 2: case 3: B.wound(k, zone - 2, 0.45 + 0.4 * sv, 0.1 * sv); break; // leg: the knee gives, he stumbles
      case 4: case 5: B.wound(k, zone - 2, 0.5 + 0.4 * sv, 0.05 * sv); break; // arm: the rifle sags
      case 1: B.wound(k, -1, 0, 0.7 + 0.25 * sv, 0.3 + 0.4 * sv); break; // head (the helmet held): stunned, he crumples
      case 6: B.wound(k, 0, 0.3 * sv, 0.35 * sv); B.wound(k, 1, 0.3 * sv, 0); break; // pelvis: both legs
      default: B.wound(k, -1, 0, 0.25 + 0.35 * sv); // chest/belly: a stagger
    }
    B.bal[k] = Math.max(0, B.bal[k] - jm / 40 - (zone === 0 || zone === 1 ? 0.3 * sv : 0));
    return true;
  }

  /** A kill: the body goes slack where it is and stays as a corpse. Returns false if he has no body (use the pool). */
  kill(s: any, jx: number, jy: number, jz: number): boolean {
    let k = s.id < this.slotOf.length ? this.slotOf[s.id] : -1;
    if (k < 0) {
      // a death in range takes a body as it falls (while there is room for one more corpse)
      if (!this.enabled || s.id >= this.slotOf.length || !this.eligible(s) || this.nCorpses >= TIER_CORPSES) return false;
      if ((s.pos.x - this.camX) ** 2 + (s.pos.z - this.camZ) ** 2 > TIER_IN * TIER_IN || (k = this.free()) < 0) return false;
      this.assign(k, s);
    } else this.nLive--;
    this.nCorpses++;
    const B = this.B, S = B.S;
    B.tone[k] = 0; B.follow[k] = 0;
    S.impulse(k, Bd.TORSO, S.x[(k * NB + Bd.TORSO) * 3], S.x[(k * NB + Bd.TORSO) * 3 + 1], S.x[(k * NB + Bd.TORSO) * 3 + 2], jx, jy, jz);
    // the rifle drops from the dead hands
    S.jOn[k * S.nj + 12] = 0; S.jOn[k * S.nj + 13] = 0;
    this.corpse[k] = CORPSE_LIFE; this.stats.kills++;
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

/** Bodies with no bone of their own, and the body they ride on while seeding. */
const RIDE: [number, number][] = [[Bd.FOOT_L, Bd.SHIN_L], [Bd.FOOT_R, Bd.SHIN_R], [Bd.GUN, Bd.FARM_R]];
const _rq = new Float64Array(RIDE.length * 4), _rx = new Float64Array(RIDE.length * 3);

/**
 * Body kb from a bone matrix M: the rotation of M (its columns normalised: bones may be scaled) and the position
 * M's origin + sign · R·(ox, oy, oz) — writeBones inverted (bone = T(x)·R·T(o) for sign 1 with o = J − rest, and
 * weapon bone = T(x)·R·T(−gunCom) for sign −1 with o = gunCom).
 */
function setBody(S: any, kb: number, M: Float64Array, ox: number, oy: number, oz: number, sign: number): void {
  const ax = Math.hypot(M[0], M[1], M[2]) || 1, ay = Math.hypot(M[4], M[5], M[6]) || 1, az = Math.hypot(M[8], M[9], M[10]) || 1;
  qbasis(M[0] / ax, M[1] / ax, M[2] / ax, M[4] / ay, M[5] / ay, M[6] / ay, M[8] / az, M[9] / az, M[10] / az, S.q, kb * 4);
  qrot(S.q, kb * 4, ox, oy, oz, _o, 0);
  S.x[kb * 3] = M[12] - sign * _o[0]; S.x[kb * 3 + 1] = M[13] - sign * _o[1]; S.x[kb * 3 + 2] = M[14] - sign * _o[2];
}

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
