/**
 * M2-2 PD-controller continuous active ragdoll.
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
 *    squad; PROXY (pelvis, spine, head: the capsule + upper torso) beyond; SLEEP when at rest (no cost).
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
const EPS = 2e-4;

/** Hit zone hint → struck body (agent-state HitZone: NONE, HEAD, TORSO, LEGS, BLAST, SPALL) + anatomy arm hits. */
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
  stats = { substeps: 0, full: 0, proxy: 0, asleep: 0, hits: 0, kicks: 0, us: 0 };
  private acc = 0;

  private readonly game: any;
  constructor(game: any) { this.game = game; }

  reset(): void {
    this.theta.fill(0); this.omega.fill(0); this.target.fill(0); this.relax.fill(0); this.stiff.fill(1);
    this.lod.fill(0); this.promoted.fill(0); this.awake.fill(0); this.acc = 0;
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
  }

  /** Advances every awake soldier at fixed substeps. `cx, cz` the camera (LOD), `squad` the player's squad. */
  step(dt: number, cx: number, cz: number, squad: any): void {
    const t0 = performance.now();
    this.acc += dt;
    let sub = 0;
    while (this.acc >= RAG_H && sub < MAX_SUB) { this.acc -= RAG_H; sub++; }
    if (this.acc >= RAG_H) this.acc %= RAG_H;   // (only whole steps past the limit are dropped)
    this.stats.substeps = sub;
    const soldiers = this.game.soldiers, P = this.game.ai && this.game.ai.physical, n = Math.min(soldiers.length, N);
    const full2 = RAG_FULL_DIST * RAG_FULL_DIST, pose: Float32Array | null = this.game.pose ? this.game.pose.ragdollBoneQuats : null;
    let full = 0, proxy = 0, asleep = 0;
    for (let i = 0; i < n; i++) {
      const s = soldiers[i];
      // Stiffness: KIA limp, unconscious / playing dead nearly limp.
      const act = P ? P.physicalAction[i] : 0;
      this.stiff[i] = !s.alive ? 0 : s.downed || act === 6 ? 0.05 : 1;
      if (this.promoted[i] > 0) this.promoted[i] -= dt;
      if (!this.awake[i] || !s.alive) { if (!s.alive && this.awake[i]) { this.clear(i); this.stiff[i] = 0; } this.lod[i] = RagLod.SLEEP; asleep++; continue; }
      const d2 = (s.pos.x - cx) ** 2 + (s.pos.z - cz) ** 2;
      const triage = act === 5 || act === 17 || act === 18 || act === 4;
      const lod = d2 < full2 || this.promoted[i] > 0 || triage || (squad && s.squad === squad) ? RagLod.FULL : RagLod.PROXY;
      this.lod[i] = lod;
      if (lod === RagLod.FULL) full++; else proxy++;
      const nb = lod === RagLod.FULL ? B : PROXY_BODIES;
      // Demoted to the proxy: the limbs settle back onto the animation at once.
      if (lod === RagLod.PROXY) { const o = (i * B + PROXY_BODIES) * 3, e = (i + 1) * B * 3; this.theta.fill(0, o, e); this.omega.fill(0, o, e); }
      let energy = 0;
      for (let k = 0; k < sub; k++) energy = this.integrate(i, nb, RAG_H);
      // Relaxation decays in real time.
      const ro = i * B;
      for (let b = 0; b < nb; b++) if (this.relax[ro + b] > 0) this.relax[ro + b] = Math.max(0, this.relax[ro + b] - dt / RELAX_T);
      if (sub > 0 && energy < EPS && this.promoted[i] <= 0) { this.awake[i] = 0; this.theta.fill(0, i * B * 3, (i + 1) * B * 3); }
      // M1 contract: the bodies' offsets as quaternions (SoldierPoseBuffers.ragdollBoneQuats).
      if (pose) this.writeQuats(i, pose);
    }
    this.stats.full = full; this.stats.proxy = proxy; this.stats.asleep = asleep;
    this.stats.us = (performance.now() - t0) * 1000;
  }

  /** One PD substep of soldier i's first `nb` bodies; returns the residual (|θ − θt| + |ω|) for sleeping. */
  private integrate(i: number, nb: number, h: number): number {
    const th = this.theta, om = this.omega, tg = this.target, rl = this.relax, st = this.stiff[i];
    let res = 0;
    for (let b = 0; b < nb; b++) {
      const o = (i * B + b) * 3;
      const kp = KP[b] * st * (1 - RELAX_DROP * rl[i * B + b]), kd = KD[b] * (0.3 + 0.7 * st), inv = INV_I[b];
      // Inertial coupling: a child lags its parent's swing (secondary motion), a fraction of the parent's ω.
      const p = BODY_PARENT[b], po = p >= 0 ? (i * B + p) * 3 : -1;
      for (let a = 0; a < 3; a++) {
        const e = tg[o + a] - th[o + a];
        let w = om[o + a] + (kp * e - kd * om[o + a]) * inv * h;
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
