/**
 * M2-2 PD-controller continuous active ragdoll, balancing all the time.
 *
 * Every living soldier is a ragdoll that holds himself up, every frame — walking, running, crouching, crawling,
 * riding, falling. Nothing is canned and nothing sleeps while he is alive:
 *  - Balance: his centre of mass is an inverted pendulum over his feet (lean pitch / roll, pivoting at the ankles, or
 *    at the hips when seated). A balance controller fights gravity and the inertia of his own motion: he leans into a
 *    start and a turn, his body pitches over his feet when he stops short, his weight shifts from foot to foot with
 *    the gait, and he never stands perfectly still (postural sway). Pushed past ~11° (a blast, a hit while running,
 *    a hard landing) the ankles cannot hold him: he stumbles — catch steps in the direction he is falling, arms
 *    thrown out — until the support is back under him.
 *  - Inertia: every body feels the soldier's acceleration as a pseudo-force (start, stop, turn, jump, landing), so
 *    the head nods, the arms and the rifle swing and lag, the knees give on landing, all on their own springs.
 *    (He rides out his own motion: only an outside shove can make him stumble.)
 *  - Footfalls: each heel strike jolts the chain (spine, head, arms, the knee taking the load).
 *  - The procedural animation stays the target pose the muscles drive toward.
 *
 * Every soldier carries 16 ragdoll bodies (soldier-skeleton RagdollBody). The procedural rig (soldier-rig.js
 * poseSoldier) is the TARGET pose; this layer integrates a small-angle offset θ (rotation about the body's local
 * x / y / z) and its angular velocity ω per body with a proportional-derivative joint motor
 *
 *     τ = Kp · (θt − θ) − Kd · θ̇          (Kp, Kd per body; Kp scaled by the soldier's stiffness)
 *
 * at a fixed 60 Hz substep, and poseSoldier rotates each body by θ on top of the animation. So bullets, blasts and
 * recoil physically push limbs, which then spring back under muscle control instead of playing a canned flinch.
 *
 *  - Ballistic / blast impulses go into the struck body (and, attenuated, its parent and children) as an angular
 *    impulse r × J in the soldier's local frame, and relax that limb's Kp for ~0.7 s.
 *  - Stiffness: 1 alive and conscious; 0.05 unconscious (downed) and for PLAY_DEAD (alive but limp); 0 on KIA (the
 *    death itself hands over to the renderer's Verlet ragdoll pool, seeded from the same impulse buffer).
 *  - Physical actions (PhysAct from the director's 2 Hz semantic layer) pick posture targets in poseSoldier: lying
 *    downed, CPR compressions, POW hands behind the head, BUDDY_DRAG on the drag handle, FAST_ROPE hand/boot wrap.
 *  - LOD: FULL (16 bodies) within 90 m of the camera, or promoted by a hit / blast, medic triage or the player's
 *    squad; PROXY (pelvis, spine, head: the capsule + upper torso) beyond, the balance layer on every one of them;
 *    SLEEP only for the dead.
 *
 * Zero per-frame allocation: every buffer is a typed array sized for POSE_CAPACITY (1,000) soldiers.
 */
import { POSE_CAPACITY, RAGDOLL_BONES, BODY_PARENT, RagdollBody } from '../entities/soldier-skeleton.ts';

const N = POSE_CAPACITY, B = RAGDOLL_BONES;
/** Fixed substep (s) and the most substeps one frame may run (a hitch never explodes the integrator). */
export const RAG_H = 1 / 60;
const MAX_SUB = 4;
/** Full articulation radius (m). */
export const RAG_FULL_DIST = 90;
export const RagLod = { SLEEP: 0, PROXY: 1, FULL: 2 } as const;
/** Proxy bodies (beyond 90 m): pelvis, lower / upper spine, head. */
const PROXY_BODIES = 4;

/** Per-body motor gains: Kp (N·m/rad), inertia I (kg·m²); Kd = 2ζ√(Kp·I) with ζ = 0.55 (a little springy). */
const KP = new Float32Array([420, 320, 260, 60, 90, 45, 12, 90, 45, 12, 200, 120, 30, 200, 120, 30]);
const INERTIA = new Float32Array([2.2, 1.6, 1.4, 0.22, 0.3, 0.15, 0.03, 0.3, 0.15, 0.03, 0.9, 0.5, 0.08, 0.9, 0.5, 0.08]);
const KD = new Float32Array(B), INV_I = new Float32Array(B);
for (let b = 0; b < B; b++) { KD[b] = 2 * 0.55 * Math.sqrt(KP[b] * INERTIA[b]); INV_I[b] = 1 / INERTIA[b]; }
/** Lever arm (m) from the pivot to where a hit lands on each body (angular impulse = lever × linear impulse). */
const LEVER = new Float32Array([0.15, 0.2, 0.25, 0.12, 0.15, 0.15, 0.05, 0.15, 0.15, 0.05, 0.2, 0.2, 0.05, 0.2, 0.2, 0.05]);
/** Joint limit (rad) on the offset. */
const LIMIT = 1.1;
/** How long a struck limb stays relaxed (s) and how far its Kp drops. */
const RELAX_T = 0.7, RELAX_DROP = 0.85;
/** Seconds a hit / blast keeps a soldier at FULL articulation. */
const PROMOTE_T = 3;

/** Hit zone hint → struck body (agent-state HitZone: NONE, HEAD, TORSO, LEGS, BLAST, SPALL) + anatomy arm hits. */
/**
 * Balance layer. Lean pivots: COM height (m) standing / crouching / seated; the lean (off the one he means) the ankles
 * can hold before a stumble (rad, ~7°); the reflex gain on a hit's linear impulse (a soldier reacts to a strike with more than the bare
 * momentum: he is knocked off his line).
 */
const G = 9.81, L_STAND = 1.0, L_CROUCH = 0.72, STUMBLE_AT = 0.12, LEAN_MAX = 0.6, MASS = 80;
const REFLEX_HIT = 3.5, REFLEX_BLAST = 9;
/** Body response to the soldier's acceleration (rad per m/s²): horizontal, vertical (landing / footfall), yaw (per rad/s²). */
const DEFL = new Float32Array([0.001, 0.002, 0.003, 0.005, 0.007, 0.009, 0.006, 0.007, 0.009, 0.006, 0.001, 0.002, 0, 0.001, 0.002, 0]);
const DEFLV = new Float32Array([0.001, 0.002, 0.003, 0.004, 0.003, 0.005, 0.002, 0.003, 0.005, 0.002, -0.004, 0.008, 0, -0.004, 0.008, 0]);
const DEFLY = new Float32Array([0, 0.001, 0.002, 0.004, 0.005, 0.004, 0.002, 0.005, 0.004, 0.002, 0, 0, 0, 0, 0, 0]);
/** Hip / head strategy: each body's share of the lean it counters (pitch, roll) — the head keeps the eyes level. */
const BX = new Float32Array([0, -0.15, -0.2, -0.5, -0.3, -0.1, 0, -0.3, -0.1, 0, 0, 0, 0, 0, 0, 0]);
const BZ = new Float32Array([0, 0.15, 0.2, 0.5, 0.3, 0.1, 0, 0.3, 0.1, 0, 0, 0, 0, 0, 0, 0]);
/** Heel-strike jolt per body (rad/s per m/s of impact). */
const JOLT = new Float32Array([0, 0.08, 0.15, 0.3, 0.2, 0.45, 0.2, 0.2, 0.45, 0.2, -0.1, 0.35, 0, -0.1, 0.35, 0]);
const cl = (x: number, m: number): number => (x > m ? m : x < -m ? -m : x);
/** Balance mode. */
export const Bal = { STAND: 0, SEATED: 1, AIR: 2, LYING: 3 } as const;

export const RagHit = { TORSO: 0, HEAD: 1, LEG_L: 2, LEG_R: 3, ARM_L: 4, ARM_R: 5, BLAST: 6 } as const;
const HIT_BODY = new Uint8Array([RagdollBody.SPINE_UPPER, RagdollBody.HEAD, RagdollBody.THIGH_L, RagdollBody.THIGH_R,
  RagdollBody.UPPER_ARM_L, RagdollBody.UPPER_ARM_R, RagdollBody.SPINE_LOWER]);

export class ActiveRagdoll {
  /** Per soldier × body × (x, y, z): offset angle θ (rad) and angular velocity ω (rad/s). */
  readonly theta = new Float32Array(N * B * 3);
  readonly omega = new Float32Array(N * B * 3);
  /** Posture target offset θt per soldier × body × axis (physical actions add to the procedural target). */
  readonly target = new Float32Array(N * B * 3);
  /** Per soldier × body: Kp relaxation 0..1 after a hit (decays over RELAX_T). */
  readonly relax = new Float32Array(N * B);
  /** Per soldier: stiffness multiplier on every Kp (1 alive, 0.05 unconscious / playing dead, 0 KIA). */
  readonly stiff = new Float32Array(N).fill(1);
  /** Per soldier: RagLod and the time until a hit promotion lapses. */
  readonly lod = new Uint8Array(N);
  readonly promoted = new Float32Array(N);
  /** Per soldier: awake (state not yet back at rest). */
  readonly awake = new Uint8Array(N);
  /** Per soldier: COM lean (pitch forward +, roll to his left +, rad) and its rate. */
  readonly lean = new Float32Array(N * 2);
  readonly leanV = new Float32Array(N * 2);
  /** Per soldier: smoothed velocity (x, y, z), local acceleration (forward, left, up; m/s²), yaw rate and yaw accel. */
  readonly vel = new Float32Array(N * 3);
  readonly accL = new Float32Array(N * 3);
  readonly yawRate = new Float32Array(N * 2);
  /** Per soldier: stumbling (s left), the world direction he is falling (x, z) and how hard (0..1). */
  readonly stumble = new Float32Array(N);
  readonly stumbleDir = new Float32Array(N * 3);
  /** Per soldier: an outside shove (hit, blast, hard landing) still unsettling him (s left). Only a shove can trip a
   *  soldier: his own starts, stops and turns he rides out (the AI moves him like a trained runner). */
  readonly shoved = new Float32Array(N);
  /** Per soldier: Bal mode this frame. */
  readonly mode = new Uint8Array(N);
  private readonly last = new Float32Array(N * 4);
  private readonly hasLast = new Uint8Array(N);
  private readonly stepIdx = new Int32Array(N);
  private readonly wasGrounded = new Uint8Array(N);
  stats = { substeps: 0, full: 0, proxy: 0, asleep: 0, hits: 0, kicks: 0, us: 0, balancing: 0, stumbles: 0, footfalls: 0, landings: 0 };
  private acc = 0;
  /** This frame's velocity / acceleration smoothing factors (shared by every soldier). */
  private kv = 0; private ka = 0;

  private readonly game: any;
  constructor(game: any) { this.game = game; }

  reset(): void {
    this.theta.fill(0); this.omega.fill(0); this.target.fill(0); this.relax.fill(0); this.stiff.fill(1);
    this.lod.fill(0); this.promoted.fill(0); this.awake.fill(0); this.acc = 0;
    this.lean.fill(0); this.leanV.fill(0); this.vel.fill(0); this.accL.fill(0); this.yawRate.fill(0); this.stumble.fill(0); this.shoved.fill(0);
    this.hasLast.fill(0); this.mode.fill(0);
  }

  /**
   * A ballistic or blast impulse (world N·s) on soldier i facing `yaw`, landing on `zone` (RagHit). The struck body
   * takes r × J (local frame), its parent and children half of it; the limb's Kp relaxes; FULL articulation for 3 s.
   */
  hit(i: number, yaw: number, jx: number, jy: number, jz: number, zone: number): void {
    if (i < 0 || i >= N) return;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // Local frame: +z the soldier's forward (sin yaw, cos yaw), +x his left.
    const lx = jx * c - jz * s, lz = jx * s + jz * c;
    const blast = zone === RagHit.BLAST;
    const first = blast ? 0 : HIT_BODY[zone] ?? RagdollBody.SPINE_UPPER, last = blast ? B - 1 : first;
    for (let b = first; b <= last; b++) {
      const k = blast ? 0.5 : 1;
      this.kickBody(i, b, lz * LEVER[b] * k, (Math.random() - 0.5) * 0.3 * Math.abs(lx + lz) * LEVER[b], -lx * LEVER[b] * k);
      this.relax[i * B + b] = 1;
      if (!blast) {
        const p = BODY_PARENT[b];
        if (p >= 0) { this.kickBody(i, p, lz * LEVER[p] * 0.5, 0, -lx * LEVER[p] * 0.5); this.relax[i * B + p] = Math.max(this.relax[i * B + p], 0.5); }
        for (let ch = b + 1; ch < B; ch++) if (BODY_PARENT[ch] === b) this.kickBody(i, ch, lz * LEVER[ch] * 0.6, 0, -lx * LEVER[ch] * 0.6);
      }
    }
    // A vertical blast component lifts the legs out (pelvis pitch) as well.
    if (blast && jy > 0) this.kickBody(i, RagdollBody.PELVIS, -jy * 0.05, 0, 0);
    // Balance: the strike knocks his centre of mass off its line (he may stumble).
    const gain = (blast ? REFLEX_BLAST : REFLEX_HIT) / MASS, L = this.mode[i] === Bal.SEATED ? 0.6 : L_STAND;
    this.leanV[i * 2] += lz * gain / L; this.leanV[i * 2 + 1] += lx * gain / L;
    this.shoved[i] = 0.8;
    this.promoted[i] = PROMOTE_T; this.awake[i] = 1; this.stats.hits++;
  }

  /** Adds angular impulse (N·m·s) about body b's local x / y / z. */
  kickBody(i: number, b: number, ax: number, ay: number, az: number): void {
    const o = (i * B + b) * 3, inv = INV_I[b];
    this.omega[o] += ax * inv; this.omega[o + 1] += ay * inv; this.omega[o + 2] += az * inv;
    this.awake[i] = 1;
  }

  /** Recoil (recoil-solver): the 70 % share as angular impulse into the shoulder / spine chain. */
  recoil(i: number, spine: number, yaw: number): void {
    if (i < 0 || i >= N) return;
    this.kickBody(i, RagdollBody.SPINE_UPPER, -spine * 0.6, yaw * 0.4, 0);
    this.kickBody(i, RagdollBody.UPPER_ARM_R, -spine * 0.25, 0, 0);
    this.kickBody(i, RagdollBody.HEAD, -spine * 0.08, 0, 0);
    this.leanV[i * 2] -= spine * 0.15;
    this.stats.kicks++;
  }

  /** Posture target offset of body b (physical actions). */
  setTarget(i: number, b: number, x: number, y: number, z: number): void {
    const o = (i * B + b) * 3; this.target[o] = x; this.target[o + 1] = y; this.target[o + 2] = z;
    if (x || y || z) this.awake[i] = 1;
  }

  /** Clears every body's offset and posture target (respawn). */
  clear(i: number): void {
    const o = i * B * 3;
    this.theta.fill(0, o, o + B * 3); this.omega.fill(0, o, o + B * 3); this.target.fill(0, o, o + B * 3);
    this.relax.fill(0, i * B, i * B + B); this.awake[i] = 0; this.promoted[i] = 0; this.stiff[i] = 1;
    this.lean[i * 2] = this.lean[i * 2 + 1] = this.leanV[i * 2] = this.leanV[i * 2 + 1] = 0;
    this.accL[i * 3] = this.accL[i * 3 + 1] = this.accL[i * 3 + 2] = 0; this.stumble[i] = 0; this.shoved[i] = 0; this.hasLast[i] = 0;
  }

  /** Advances every awake soldier at fixed substeps. `cx, cz` the camera (LOD), `squad` the player's squad. */
  step(dt: number, cx: number, cz: number, squad: any): void {
    const t0 = performance.now();
    this.acc = Math.min(this.acc + dt, RAG_H * MAX_SUB);
    let sub = 0;
    while (this.acc >= RAG_H) { this.acc -= RAG_H; sub++; }
    this.stats.substeps = sub;
    this.kv = 1 - Math.exp(-dt / 0.05); this.ka = 1 - Math.exp(-dt / 0.08);
    const soldiers = this.game.soldiers, P = this.game.ai && this.game.ai.physical, n = Math.min(soldiers.length, N);
    const full2 = RAG_FULL_DIST * RAG_FULL_DIST, pose: Float32Array | null = this.game.pose ? this.game.pose.ragdollBoneQuats : null;
    let full = 0, proxy = 0, asleep = 0;
    for (let i = 0; i < n; i++) {
      const s = soldiers[i];
      // Stiffness: KIA limp, unconscious / playing dead nearly limp.
      const act = P ? P.physicalAction[i] : 0;
      this.stiff[i] = !s.alive ? 0 : s.downed || act === 6 ? 0.05 : 1;
      if (this.promoted[i] > 0) this.promoted[i] -= dt;
      if (!s.alive) { if (this.awake[i] || this.hasLast[i]) { this.clear(i); this.stiff[i] = 0; } this.lod[i] = RagLod.SLEEP; asleep++; continue; }
      // Alive: always balancing.
      this.awake[i] = 1;
      this.sense(i, s, dt, act);
      const d2 = (s.pos.x - cx) ** 2 + (s.pos.z - cz) ** 2;
      const triage = act === 5 || act === 17 || act === 18 || act === 4;
      const lod = d2 < full2 || this.promoted[i] > 0 || triage || (squad && s.squad === squad) ? RagLod.FULL : RagLod.PROXY;
      this.lod[i] = lod;
      if (lod === RagLod.FULL) full++; else proxy++;
      const nb = lod === RagLod.FULL ? B : PROXY_BODIES;
      // Demoted to the proxy: the limbs settle back onto the animation at once.
      if (lod === RagLod.PROXY) { const o = (i * B + PROXY_BODIES) * 3, e = (i + 1) * B * 3; this.theta.fill(0, o, e); this.omega.fill(0, o, e); }
      for (let k = 0; k < sub; k++) { this.balance(i, s, RAG_H); this.integrate(i, nb, RAG_H); }
      // Relaxation decays in real time; so does a stumble.
      const ro = i * B;
      for (let b = 0; b < nb; b++) if (this.relax[ro + b] > 0) this.relax[ro + b] = Math.max(0, this.relax[ro + b] - dt / RELAX_T);
      if (this.stumble[i] > 0) this.stumble[i] = Math.max(0, this.stumble[i] - dt);
      if (this.shoved[i] > 0) this.shoved[i] = Math.max(0, this.shoved[i] - dt);
      // M1 contract: the bodies' offsets as quaternions (SoldierPoseBuffers.ragdollBoneQuats).
      if (pose) this.writeQuats(i, pose);
    }
    this.stats.full = full; this.stats.proxy = proxy; this.stats.asleep = asleep; this.stats.balancing = full + proxy;
    this.stats.us = (performance.now() - t0) * 1000;
  }

  /**
   * What soldier i's body feels this frame: his acceleration (from his actual travel, smoothed; a teleport resets
   * it), his turn rate, heel strikes and landings; and his balance mode.
   */
  private sense(i: number, s: any, dt: number, act: number): void {
    const L = this.last, o4 = i * 4, o3 = i * 3, v = this.vel, a = this.accL;
    const seated = !!s.vehicle && !s.ragdollPose;
    this.mode[i] = s.downed || act === 6 || act === 5 || (s.stance === 2 && !seated) ? Bal.LYING : seated ? Bal.SEATED
      : !s.grounded || s.parachute || s.rappel ? Bal.AIR : Bal.STAND;
    if (dt <= 0) return;
    if (!this.hasLast[i]) {
      L[o4] = s.pos.x; L[o4 + 1] = s.pos.y; L[o4 + 2] = s.pos.z; L[o4 + 3] = s.yaw;
      v[o3] = v[o3 + 1] = v[o3 + 2] = 0; a[o3] = a[o3 + 1] = a[o3 + 2] = 0; this.yawRate[i * 2] = this.yawRate[i * 2 + 1] = 0;
      this.stepIdx[i] = Math.floor((s.walkPhase || 0) / Math.PI); this.wasGrounded[i] = s.grounded ? 1 : 0; this.hasLast[i] = 1;
      return;
    }
    const rx = (s.pos.x - L[o4]) / dt, ry = (s.pos.y - L[o4 + 1]) / dt, rz = (s.pos.z - L[o4 + 2]) / dt;
    let dyaw = s.yaw - L[o4 + 3]; dyaw -= Math.round(dyaw / (2 * Math.PI)) * 2 * Math.PI;
    L[o4] = s.pos.x; L[o4 + 1] = s.pos.y; L[o4 + 2] = s.pos.z; L[o4 + 3] = s.yaw;
    // (a jump of more than 25 m/s in one frame is a teleport — respawn, a seat change — not motion)
    if (Math.abs(rx - v[o3]) + Math.abs(rz - v[o3 + 2]) > 25 || Math.abs(ry - v[o3 + 1]) > 40) {
      v[o3] = rx; v[o3 + 1] = ry; v[o3 + 2] = rz; a[o3] = a[o3 + 1] = a[o3 + 2] = 0; return;
    }
    const kv = this.kv, ka = this.ka;
    const px = v[o3], py = v[o3 + 1], pz = v[o3 + 2];
    v[o3] += (rx - px) * kv; v[o3 + 1] += (ry - py) * kv; v[o3 + 2] += (rz - pz) * kv;
    const ax = (v[o3] - px) / dt, ay = (v[o3 + 1] - py) / dt, az = (v[o3 + 2] - pz) / dt;
    const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    const aF = ax * sy + az * cy, aLf = ax * cy - az * sy;
    a[o3] += (cl(aF, 15) - a[o3]) * ka; a[o3 + 1] += (cl(aLf, 15) - a[o3 + 1]) * ka; a[o3 + 2] += (cl(ay, 40) - a[o3 + 2]) * ka;
    const yr = dyaw / dt, y0 = this.yawRate[i * 2];
    this.yawRate[i * 2] += (cl(yr, 12) - y0) * kv;
    this.yawRate[i * 2 + 1] += (cl((this.yawRate[i * 2] - y0) / dt, 30) - this.yawRate[i * 2 + 1]) * ka;
    const mode = this.mode[i];
    // Heel strike: a jolt up the chain, harder the faster he goes.
    const si = Math.floor((s.walkPhase || 0) / Math.PI);
    if (si !== this.stepIdx[i]) {
      this.stepIdx[i] = si;
      if (mode === Bal.STAND && s.speed > 0.5) {
        const j = 0.35 + s.speed * 0.12, ob = (i * B) * 3;
        for (let b = 0; b < B; b++) this.omega[ob + b * 3] += JOLT[b] * j;
        this.stats.footfalls++;
      }
    }
    // Landing: the knees take it, the body folds forward over them; a hard one can put him off balance.
    if (s.grounded && !this.wasGrounded[i] && py < -2 && !seated) {
      const k = Math.min(1.5, -py / 6), ob = (i * B) * 3;
      for (let b = 0; b < B; b++) this.omega[ob + b * 3] += JOLT[b] * k * 4;
      this.leanV[i * 2] += k * 0.6;
      if (k > 0.8) this.shoved[i] = 0.8;
      this.stats.landings++;
    }
    this.wasGrounded[i] = s.grounded ? 1 : 0;
  }

  /**
   * One balance substep: the centre of mass as an inverted pendulum over the feet, held by the ankles and hips
   * against gravity and the soldier's own acceleration; a stumble (catch steps) when the ankles cannot hold it.
   */
  private balance(i: number, s: any, h: number): void {
    const o = i * 2, a = this.accL, o3 = i * 3, ln = this.lean, lv = this.leanV, mode = this.mode[i];
    // θ̈ = (g/L)·θ − dist·a + kc·(θt − θ) − dc·θ̇ : gravity tips him further, his own acceleration throws the centre of
    // mass back (a start) or on over his feet (a stop), the controller pulls toward the target lean.
    let gl: number, kc: number, dc: number, dist: number, tp: number, tr: number;
    // Postural sway: nobody stands perfectly still.
    const t = this.game.time || 0, sw = 0.008 * Math.sin(t * 1.1 + i * 2.3) + 0.005 * Math.sin(t * 2.7 + i);
    if (mode === Bal.STAND) {
      const L = s.stance === 1 ? L_CROUCH : L_STAND;
      gl = G / L; kc = 3 * gl; dc = 2 * 0.6 * Math.sqrt(2 * gl); dist = 0.4 / L;
      // Lean into the acceleration (and into a turn); the weight moves from foot to foot with the gait.
      const gait = Math.sin(s.walkPhase || 0) * 0.035 * Math.min(1, (s.speed || 0) / 4);
      // (and a runner carries his weight a little forward)
      const v = this.vel, vf = v[o3] * Math.sin(s.yaw) + v[o3 + 2] * Math.cos(s.yaw);
      tp = cl(0.3 * a[o3] / G, 0.14) + cl(vf, 7) * 0.008 + sw; tr = cl(0.7 * a[o3 + 1] / G, 0.2) + gait + sw * 0.6;
      // Catch steps put the feet back under him.
      if (this.stumble[i] > 0) { kc += 30; dc += 4; }
    } else if (mode === Bal.SEATED) {
      // Seated: the hips hold the torso against the vehicle's surges and turns.
      gl = 0; kc = 45; dc = 2 * 0.45 * Math.sqrt(45); dist = 0.9; tp = sw * 0.5; tr = sw * 0.3;
    } else if (mode === Bal.AIR) { gl = 0; kc = 6; dc = 4; dist = 0; tp = 0; tr = 0; }
    else { gl = 0; kc = 120; dc = 22; dist = 0; tp = 0; tr = 0; }
    for (let k = 0; k < 2; k++) {
      const th = ln[o + k];
      const acc = gl * th - dist * a[o3 + k] + kc * ((k ? tr : tp) - th) - dc * lv[o + k];
      let w = lv[o + k] + acc * h, x = th + w * h;
      if (x > LEAN_MAX) { x = LEAN_MAX; if (w > 0) w = 0; } else if (x < -LEAN_MAX) { x = -LEAN_MAX; if (w < 0) w = 0; }
      lv[o + k] = w; ln[o + k] = x;
    }
    // Past what the ankles hold: a stumble — catch steps toward the fall, arms out.
    if (mode === Bal.STAND) {
      // (only leaning further than he means to counts — leaning into his own start, stop or turn, or lagging behind
      // it, is not losing his balance;
      // and only while it is still growing: coming back upright out of a turn is not falling)
      const ep = ln[o] * lv[o] > 0 ? Math.max(0, Math.abs(ln[o]) - Math.abs(tp)) : 0;
      const er = ln[o + 1] * lv[o + 1] > 0 ? Math.max(0, Math.abs(ln[o + 1]) - Math.abs(tr)) : 0, m = Math.hypot(ep, er);
      const p = ep * Math.sign(ln[o]), r = er * Math.sign(ln[o + 1]);
      if (m > STUMBLE_AT && this.stumble[i] <= 0 && this.shoved[i] > 0) {
        const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
        // forward (sin, cos), left (cos, −sin)
        this.stumbleDir[o3] = (p * sy + r * cy) / m; this.stumbleDir[o3 + 1] = (p * cy - r * sy) / m;
        this.stumbleDir[o3 + 2] = Math.min(1, (m - STUMBLE_AT) / 0.25 + 0.3);
        this.stumble[i] = 0.45 + 0.4 * this.stumbleDir[o3 + 2];
        this.promoted[i] = Math.max(this.promoted[i], 1.5);
        this.stats.stumbles++;
      }
    }
  }

  /** One PD substep of soldier i's first `nb` bodies; returns the residual (|θ − θt| + |ω|). */
  private integrate(i: number, nb: number, h: number): number {
    const th = this.theta, om = this.omega, tg = this.target, rl = this.relax, st = this.stiff[i];
    const lp = this.lean[i * 2], lr = this.lean[i * 2 + 1], A = this.accL, i3 = i * 3;
    const aF = A[i3], aL = A[i3 + 1], aU = A[i3 + 2], yA = this.yawRate[i * 2 + 1];
    // Stumbling: the arms go out for balance.
    const flail = this.stumble[i] > 0 ? this.stumbleDir[i3 + 2] * Math.min(1, this.stumble[i] * 3) : 0;
    let res = 0;
    for (let b = 0; b < nb; b++) {
      const o = (i * B + b) * 3;
      const kp = KP[b] * st * (1 - RELAX_DROP * rl[i * B + b]), kd = KD[b] * (0.3 + 0.7 * st), inv = INV_I[b];
      // Inertial coupling: a child lags its parent's swing (secondary motion), a fraction of the parent's ω.
      const p = BODY_PARENT[b], po = p >= 0 ? (i * B + p) * 3 : -1;
      // The body's own acceleration as a pseudo-force (it lags a start, swings on, nods on landing) …
      const kpi = KP[b] * inv;
      const fx = (-aF * DEFL[b] + aU * DEFLV[b]) * kpi, fy = -yA * DEFLY[b] * kpi, fz = aL * DEFL[b] * kpi;
      // … and the balance targets: hips and head counter the lean; arms out when stumbling.
      const arm = b === RagdollBody.UPPER_ARM_L ? 1 : b === RagdollBody.UPPER_ARM_R ? -1 : 0;
      const bx = BX[b] * lp - (arm ? flail * 0.5 : 0), bz = BZ[b] * lr - arm * flail * 0.9;
      for (let a = 0; a < 3; a++) {
        const e = tg[o + a] + (a === 0 ? bx : a === 2 ? bz : 0) - th[o + a];
        let w = om[o + a] + ((kp * e - kd * om[o + a]) * inv + (a === 0 ? fx : a === 1 ? fy : fz)) * h;
        if (po >= 0) w -= om[po + a] * 0.02;
        let t = th[o + a] + w * h;
        if (t > LIMIT) { t = LIMIT; if (w > 0) w = 0; } else if (t < -LIMIT) { t = -LIMIT; if (w < 0) w = 0; }
        om[o + a] = w; th[o + a] = t;
        res += Math.abs(e) + Math.abs(w) * 0.1;
      }
    }
    return res;
  }

  /** Writes soldier i's body offsets as quaternions into the M1 contract buffer (SoldierPoseBuffers.ragdollBoneQuats). */
  writeQuats(i: number, out: Float32Array): void {
    const th = this.theta;
    if ((i + 1) * B * 4 > out.length) return;
    for (let b = 0; b < B; b++) {
      const o = (i * B + b) * 3, q = (i * B + b) * 4;
      const x = th[o] * 0.5, y = th[o + 1] * 0.5, z = th[o + 2] * 0.5, w = 1, l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
      out[q] = x * l; out[q + 1] = y * l; out[q + 2] = z * l; out[q + 3] = w * l;
    }
  }
}
