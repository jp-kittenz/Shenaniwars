/**
 * M2-2 70-30 recoil solver.
 *
 * Each infantry shot's recoil momentum p = m_bullet · v_muzzle (+ the propellant gas jet, ×1.6) from the weapon's
 * caliber, against the weapon's mass, is split:
 *   - 70 % into the shoulder / spine chain: an angular impulse on the active ragdoll's upper spine, right upper arm
 *     and head (the body physically rocks back and recovers under its PD motors);
 *   - 30 % into the wrist / muzzle: a muzzle-climb offset (pitch up, random yaw) that springs back, plus a dispersion
 *     bloom that widens the next rounds' cone (combat.fire multiplies its spread by spreadMul(i)).
 * Arm hits (anatomy) raise the wrist share's sway. Typed arrays for 1,000 soldiers; no allocation.
 */
import { POSE_CAPACITY, RECOIL_SPLIT } from '../entities/soldier-skeleton.ts';
// @ts-ignore (plain data module)
import { ARSENAL, ALIAS } from './arsenal-data.js';

const N = POSE_CAPACITY;
/** Caliber / mass stats per infantry weapon id: bullet mass (g), muzzle velocity (m/s), weapon mass (kg). */
export const RecoilStats: Record<string, readonly [number, number, number]> = {
  rifle: [4.0, 910, 3.4], ak47: [7.9, 715, 3.9], ak12: [3.4, 880, 3.5], svd: [9.6, 830, 4.3], sv98: [13.0, 820, 6.2],
  rpk16: [3.4, 900, 4.8], saiga12: [32, 400, 3.6], vss: [16, 290, 2.6], pdw: [2.0, 715, 2.4],
  launcher: [0, 0, 6.4], rpg7: [0, 0, 7.0], mortar82: [0, 0, 14],
};
// Infantry arsenal (arsenal-data.js): every weapon's round and mass; launchers and tools are recoilless here.
for (const id in ARSENAL) { const a = ARSENAL[id]; RecoilStats[id] = [a.bg || 0, a.mv || 0, a.kg || 3]; }
for (const old in ALIAS) RecoilStats[old] = RecoilStats[(ALIAS as any)[old]];
const DEFAULT: readonly [number, number, number] = [4.0, 900, 3.6];
/** Muzzle climb spring (1/s) and bloom recovery (1/s). */
const CLIMB_K = 9, BLOOM_K = 3.2;

export class RecoilSolver {
  /** Per soldier: muzzle climb (pitch, yaw, rad) — the 30 % wrist share, applied to the aim frame and the shot cone. */
  readonly muzzle = new Float32Array(N * 2);
  /** Per soldier: dispersion bloom (multiplier − 1 on the weapon spread). */
  readonly bloom = new Float32Array(N);
  /** Per soldier: arm-wound sway multiplier (anatomy; 1 healthy). */
  readonly armSway = new Float32Array(N).fill(1);
  stats = { shots: 0, maxBloom: 0 };

  private readonly game: any;
  constructor(game: any) { this.game = game; }

  reset(): void { this.muzzle.fill(0); this.bloom.fill(0); this.armSway.fill(1); }

  /** Recoil impulse (N·s) of one shot of weapon `id`. */
  static impulse(id: string): number {
    const st = RecoilStats[id] || DEFAULT;
    // Recoilless launchers: the back-blast cancels most of it; a small shove remains.
    if (st[0] === 0) return 1.2;
    return st[0] * 1e-3 * st[1] * 1.6;
  }

  /** One shot by soldier i facing `yaw` with weapon def `def`. */
  fire(i: number, def: any, stanceMul: number): void {
    if (i < 0 || i >= N) return;
    const st = RecoilStats[def.id] || DEFAULT, J = RecoilSolver.impulse(def.id), mass = st[2];
    // Free recoil velocity of the weapon (m/s) → how hard it drives into the shoulder; stance braces it.
    const vr = J / mass, k = stanceMul;
    const shoulder = J * RECOIL_SPLIT[0] * k, wrist = vr * RECOIL_SPLIT[1] * k * this.armSway[i];
    const g = this.game;
    if (g.ragdoll) g.ragdoll.recoil(i, shoulder, (Math.random() - 0.5) * shoulder * 0.4);
    // Wrist: muzzle climb (rad) and bloom.
    this.muzzle[i * 2] += wrist * 0.05;
    this.muzzle[i * 2 + 1] += (Math.random() - 0.5) * wrist * 0.03;
    this.bloom[i] = Math.min(3, this.bloom[i] + wrist * 0.35);
    if (this.bloom[i] > this.stats.maxBloom) this.stats.maxBloom = this.bloom[i];
    this.stats.shots++;
  }

  /** Spread multiplier for soldier i's next shot. */
  spreadMul(i: number): number { return i >= 0 && i < N ? 1 + this.bloom[i] : 1; }

  /** Springs muzzle climb and bloom back (every simulation step; only soldiers that have fired carry state). */
  update(dt: number, n: number): void {
    const m = this.muzzle, b = this.bloom, kc = Math.exp(-CLIMB_K * dt), kb = Math.exp(-BLOOM_K * dt);
    for (let i = 0; i < n && i < N; i++) {
      if (b[i] === 0 && m[i * 2] === 0) continue;
      m[i * 2] *= kc; m[i * 2 + 1] *= kc; b[i] *= kb;
      if (b[i] < 1e-3 && Math.abs(m[i * 2]) < 1e-4) { b[i] = 0; m[i * 2] = 0; m[i * 2 + 1] = 0; }
    }
  }
}
