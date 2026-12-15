/**
 * Procedural locomotion: where a soldier's feet are, and what his pelvis and torso do, for the animated rig
 * (soldier-rig.js poseSoldier). No physics: a planted-foot stepping model driven by his actual velocity.
 *
 *  - Feet are planted on the ground (terrain, decks, floors, stairs) and stay put through stance: no skating.
 *  - Cadence and stride follow human gait data: walking ~1.9 steps/s at 1.4 m/s (0.7 m steps), running ~3 steps/s
 *    at 5 m/s; the stance share of the cycle falls from ~62 % walking to ~32 % sprinting (a flight phase).
 *  - Each swing foot aims where it must land to stay under him (Raibert-style: the hip's position at touchdown plus
 *    half the stance travel), re-aimed every frame, so starts, stops, turns, strafing and backing up all step right.
 *  - Standing, he shuffles a foot back under him when he turns or drifts (idle steps).
 *  - The pelvis rises over the stance leg walking (inverted pendulum) and sinks into it running (spring), sways over
 *    the stance foot, turns with the swinging leg and drops on the swing side; it lowers to keep both feet in reach
 *    on slopes and stairs. The torso leans with speed and acceleration, banks into turns and counter-rotates to keep
 *    the chest (and rifle) on the aim.
 *  - A leg wound (anatomy): a limp — a short, careful stance on the bad leg, the pelvis dipping over it, the body
 *    leaning off it, a stiff low swing.
 *
 * Zero per-frame allocation: per-soldier state in typed arrays indexed by soldier id.
 */

export const GAIT_CAP = 1024;
const TAU = Math.PI * 2;
/** A swinging foot touches down at this fraction of its swing (then waits, planted, for its stance). */
const LAND = 0.92;
/** Leg geometry (soldier-rig RIG): hip joint drop below the pelvis origin, lateral offset, thigh + shin. */
const HIP_X = 0.11, HIP_DROP = 0.05, LEG = 0.79, ANKLE_H = 0.03, HIP_Y = 0.86;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Ground height under (x, z) near height y. */
export type GroundFn = (x: number, z: number, y: number) => number;

/** One soldier's locomotion inputs. */
export interface GaitIn {
  id: number; x: number; y: number; z: number; yaw: number;
  /** velocity (m/s, world x / z) */
  vx: number; vz: number;
  /** crouching 0..1; sprinting; limp: −1 none, 0 left leg, 1 right leg; and its severity 0..1 */
  crouch: number; sprint: boolean; limp: number; limpK: number;
}

/** Output: feet (world, ankle points) and the pelvis / torso offsets poseSoldier applies (pelvis frame, rig local). */
export const GaitOut = {
  feet: new Float64Array(6),
  /** pelvis: height offset from the nominal hip height (m, includes crouch drop), lateral (+ his left), yaw, roll */
  dy: 0, dx: 0, yaw: 0, roll: 0,
  /** torso lean forward and bank to his left (rad); a small rifle sway with the stride (rad) */
  leanF: 0, leanS: 0, aimYaw: 0,
  /** swing lift of each foot (m), 0 in stance (the knee folds more on a high swing) */
  liftL: 0, liftR: 0,
  /** running (a flight phase) this frame */
  running: false,
};

const T = new Float64Array(GAIT_CAP).fill(NaN);
const PH = new Float64Array(GAIT_CAP);
const FEET = new Float64Array(GAIT_CAP * 6);
const LIFT = new Float64Array(GAIT_CAP * 6);
const SW = new Uint8Array(GAIT_CAP * 2);
const VS = new Float64Array(GAIT_CAP * 2);
const ACC = new Float64Array(GAIT_CAP * 2);
const YAW = new Float64Array(GAIT_CAP * 2);
const RUN = new Uint8Array(GAIT_CAP);
/** idle step: which foot (−1 none), progress 0..1, from / to */
const IDLE = new Int8Array(GAIT_CAP).fill(-1);
const IDLE_T = new Float64Array(GAIT_CAP);
const IDLE_P = new Float64Array(GAIT_CAP * 6);
const LEAN = new Float64Array(GAIT_CAP * 2);
const DROP = new Float64Array(GAIT_CAP);
/** Stats for tests and tuning. */
export const gaitStats = { steps: 0, idleSteps: 0, resets: 0 };

/** Forgets soldier i's gait (respawn, teleport): the next update stands him with his feet under him. */
export function gaitReset(i: number): void { if (i >= 0 && i < GAIT_CAP) T[i] = NaN; }

/** Soldier i stands on something that moved rigidly (a ship): his remembered foot points ride with it.
 *  e: column-major 4×4 (three.js Matrix4 elements) of the motion since his last gait update. */
export function gaitCarry(i: number, e: ArrayLike<number>): void {
  if (i < 0 || i >= GAIT_CAP || Number.isNaN(T[i])) return;
  const f6 = i * 6;
  for (let k = 0; k < 6; k += 3) { mv(FEET, f6 + k, e); mv(LIFT, f6 + k, e); mv(IDLE_P, f6 + k, e); }
}
function mv(a: Float64Array, o: number, e: ArrayLike<number>): void {
  const x = a[o], y = a[o + 1], z = a[o + 2];
  a[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
  a[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
  a[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
}

/** Is soldier i's foot `side` in the air (a swing or an idle step)? (tests) */
export function gaitSwinging(i: number, side: number): boolean { return SW[i * 2 + side] === 1 || IDLE[i] === side; }

/** Where soldier i's foot `side` (0 left, 1 right) is now (world), for tests. */
export function gaitFoot(i: number, side: number, out: Float64Array): void {
  const o = i * 6 + side * 3; out[0] = FEET[o]; out[1] = FEET[o + 1]; out[2] = FEET[o + 2];
}

const _h = new Float64Array(3);
/** Heel-off of planted foot `side`: the ankle's offset (world) as the foot rolls over its toes, by how far behind the
 *  hip it is along his travel. */
function heel(i: number, side: number, g: GaitIn, vx: number, vz: number, v: number, run: boolean, out: Float64Array): void {
  out[0] = out[1] = out[2] = 0;
  if (v < 0.2) return;
  const o = i * 6 + side * 3, ux = vx / v, uz = vz / v;
  rest(g.x, g.z, g.yaw, side, _r, 2);
  const behind = -((FEET[o] - _r[2]) * ux + (FEET[o + 2] - _r[3]) * uz);
  const th = clamp((behind - 0.08) / 0.35, 0, 1) * (run ? 1.0 : 0.6);
  if (th <= 0) return;
  // ankle about the toes 0.13 m ahead of it (along his travel)
  const L = 0.14, back = L * (1 - Math.cos(th));
  out[0] = ux * back; out[2] = uz * back; out[1] = L * Math.sin(th);
}

/** Rest point of foot `side` under a standing soldier (world x, z into out[0], out[1]). */
function rest(x: number, z: number, yaw: number, side: number, out: Float64Array, o: number): void {
  const lat = (side ? -1 : 1) * (HIP_X + 0.01), c = Math.cos(yaw), s = Math.sin(yaw);
  // rig local +x (his left) → world (cos yaw, −sin yaw); forward (sin yaw, cos yaw)
  out[o] = x + c * lat + s * 0.02; out[o + 1] = z - s * lat + c * 0.02;
}
const _r = new Float64Array(4);

/**
 * Advances soldier g.id's gait to time t and writes GaitOut. Call once per posed frame; dt is measured per soldier
 * (a long gap, a teleport or time running backwards resets him standing).
 */
export function gaitUpdate(g: GaitIn, t: number, ground: GroundFn): void {
  const i = g.id, O = GaitOut, f6 = i * 6;
  let dt = t - T[i];
  const vx = g.vx, vz = g.vz;
  // reset: first sight, a gap (not posed for a while), time reversed (replay), or a teleport
  const far = Number.isNaN(dt) ? true : Math.hypot(FEET[f6] - g.x, FEET[f6 + 2] - g.z) > 2.5;
  if (far || dt < 0 || dt > 0.5) {
    for (let s = 0; s < 2; s++) {
      rest(g.x, g.z, g.yaw, s, _r, 0);
      const o = f6 + s * 3;
      FEET[o] = _r[0]; FEET[o + 2] = _r[1]; FEET[o + 1] = ground(_r[0], _r[1], g.y);
      SW[i * 2 + s] = 0;
    }
    PH[i] = 0; VS[i * 2] = vx; VS[i * 2 + 1] = vz; ACC[i * 2] = ACC[i * 2 + 1] = 0; YAW[i * 2] = g.yaw; YAW[i * 2 + 1] = 0;
    IDLE[i] = -1; LEAN[i * 2] = LEAN[i * 2 + 1] = 0; RUN[i] = 0; DROP[i] = 0;
    dt = 0; gaitStats.resets++;
  }
  T[i] = t;
  // smoothed velocity, acceleration (his frame: forward, left) and turn rate
  const sy = Math.sin(g.yaw), cy = Math.cos(g.yaw);
  if (dt > 0) {
    const kv = 1 - Math.exp(-dt / 0.08), ka = 1 - Math.exp(-dt / 0.15);
    const pvx = VS[i * 2], pvz = VS[i * 2 + 1];
    VS[i * 2] += (vx - pvx) * kv; VS[i * 2 + 1] += (vz - pvz) * kv;
    const ax = (VS[i * 2] - pvx) / dt, az = (VS[i * 2 + 1] - pvz) / dt;
    ACC[i * 2] += (clamp(ax * sy + az * cy, -12, 12) - ACC[i * 2]) * ka;
    ACC[i * 2 + 1] += (clamp(ax * cy - az * sy, -12, 12) - ACC[i * 2 + 1]) * ka;
    let dy = g.yaw - YAW[i * 2]; dy -= Math.round(dy / TAU) * TAU;
    YAW[i * 2] = g.yaw;
    YAW[i * 2 + 1] += (clamp(dy / dt, -6, 6) - YAW[i * 2 + 1]) * kv;
  }
  const v = Math.hypot(VS[i * 2], VS[i * 2 + 1]), svx = VS[i * 2], svz = VS[i * 2 + 1];
  // running above ~3 m/s (with a little hysteresis)
  const run = v > (RUN[i] ? 2.6 : 3.1) && g.crouch < 0.5;
  RUN[i] = run ? 1 : 0;
  // cadence (steps / s), stride period, stance share of the cycle (duty), swing clearance
  // (each man his own rhythm: ±5 % cadence, so a file of soldiers never steps in unison)
  const own = 0.95 + ((((i + 1) * 0.6180339887) % 1) * 0.1);
  const cad = (run ? clamp(2.6 + 0.14 * v, 2.7, 3.6) : clamp(1.5 + 0.36 * v, 1.5, 2.6) * (1 - 0.15 * g.crouch)) * own;
  const Ts = 2 / cad;
  // (stance share as seen: the foot is down from 92 % of its swing, so the cycle's own duty is a little less)
  const seen = run ? clamp(0.36 - 0.02 * (v - 3), 0.27, 0.36) : clamp(0.66 - 0.03 * v, 0.58, 0.66), duty = (seen - (1 - LAND)) / LAND;
  const clr = (run ? 0.12 + 0.025 * v : 0.07 + 0.025 * v) * (0.85 + (((i + 1) * 0.41421356) % 1) * 0.3);
  const moving = v > 0.12;
  const swinging = SW[i * 2] || SW[i * 2 + 1];
  // the cycle advances while he moves (and finishes a step he has started); a limp hurries off the bad leg
  if ((moving || swinging) && dt > 0) {
    let rate = 1 / Ts;
    if (g.limp >= 0) {
      const u = (PH[i] + (g.limp ? 0.5 : 0)) % 1;
      if (u < duty) rate *= 1 + 0.7 * g.limpK;
    }
    PH[i] = (PH[i] + dt * rate) % 1;
  }
  const ph = PH[i];
  // feet
  O.liftL = O.liftR = 0;
  for (let s = 0; s < 2; s++) {
    const o = f6 + s * 3, u = (ph + (s ? 0.5 : 0)) % 1;
    const inSwing = (moving || SW[i * 2 + s]) && u >= duty;
    if (inSwing) {
      if (!SW[i * 2 + s]) {
        SW[i * 2 + s] = 1; heel(i, s, g, svx, svz, v, run, _h);
        LIFT[o] = FEET[o] + _h[0]; LIFT[o + 1] = FEET[o + 1] + _h[1]; LIFT[o + 2] = FEET[o + 2] + _h[2]; gaitStats.steps++; IDLE[i] = -1;
      }
      // (time left until the foot touches down: it lands at LAND of the swing)
      const w = (u - duty) / (1 - duty), left = Math.max(0, LAND - w) * (1 - duty) * Ts;
      // where the hip will be at touchdown, plus half the stance travel (lands under the centre of mass)
      rest(g.x + svx * left, g.z + svz * left, g.yaw, s, _r, 0);
      // (humans land a little short of the neutral point and push off long behind: more so running)
      const half = seen * Ts * (run ? 0.3 : 0.4);
      let lx = _r[0] + svx * half, lz = _r[1] + svz * half;
      // a step no longer than the leg allows
      const hx = _r[0], hz = _r[1], dx = lx - hx, dz = lz - hz, dl = Math.hypot(dx, dz), mx = run ? 0.75 : 0.5;
      if (dl > mx) { lx = hx + dx * mx / dl; lz = hz + dz * mx / dl; }
      // the foot travels and lands by LAND of the swing, then waits planted for the stance
      const wl = Math.min(1, w / LAND), e = smooth(wl), gy = ground(lx, lz, g.y);
      const bad = g.limp === s ? 1 - 0.5 * g.limpK : 1;
      FEET[o] = LIFT[o] + (lx - LIFT[o]) * e; FEET[o + 2] = LIFT[o + 2] + (lz - LIFT[o + 2]) * e;
      const lift = clr * bad * Math.sin(Math.PI * wl) * (wl < 0.5 ? 1 : 1 - 0.3 * (wl - 0.5));
      FEET[o + 1] = LIFT[o + 1] + (gy - LIFT[o + 1]) * e + lift;
      if (s) O.liftR = lift; else O.liftL = lift;
    } else if (SW[i * 2 + s]) {
      // touchdown: planted on the ground where it landed
      SW[i * 2 + s] = 0;
      FEET[o + 1] = ground(FEET[o], FEET[o + 2], g.y);
    }
  }
  // standing: a foot that has drifted from under him (he turned, or stopped off balance) steps back
  if (!moving && !SW[i * 2] && !SW[i * 2 + 1]) {
    if (IDLE[i] < 0) {
      let worst = -1, we = 0.15;
      for (let s = 0; s < 2; s++) {
        rest(g.x, g.z, g.yaw, s, _r, 0);
        const e = Math.hypot(FEET[f6 + s * 3] - _r[0], FEET[f6 + s * 3 + 2] - _r[1]);
        if (e > we) { we = e; worst = s; }
      }
      if (worst >= 0) {
        IDLE[i] = worst; IDLE_T[i] = 0; gaitStats.idleSteps++;
        const o = f6 + worst * 3;
        IDLE_P[f6] = FEET[o]; IDLE_P[f6 + 1] = FEET[o + 1]; IDLE_P[f6 + 2] = FEET[o + 2];
      }
    }
    if (IDLE[i] >= 0) {
      const s = IDLE[i], o = f6 + s * 3;
      IDLE_T[i] = Math.min(1, IDLE_T[i] + dt / 0.3);
      rest(g.x, g.z, g.yaw, s, _r, 0);
      const e = smooth(IDLE_T[i]), gy = ground(_r[0], _r[1], g.y);
      FEET[o] = IDLE_P[f6] + (_r[0] - IDLE_P[f6]) * e; FEET[o + 2] = IDLE_P[f6 + 2] + (_r[1] - IDLE_P[f6 + 2]) * e;
      const lift = 0.06 * Math.sin(Math.PI * IDLE_T[i]);
      FEET[o + 1] = IDLE_P[f6 + 1] + (gy - IDLE_P[f6 + 1]) * e + lift;
      if (s) O.liftR = lift; else O.liftL = lift;
      if (IDLE_T[i] >= 1) IDLE[i] = -1;
    }
  } else IDLE[i] = -1;
  // a planted foot never stretches the leg: dragged after the hip if he is carried off it
  for (let s = 0; s < 2; s++) {
    if (SW[i * 2 + s] || IDLE[i] === s) continue;
    const o = f6 + s * 3;
    rest(g.x, g.z, g.yaw, s, _r, 0);
    const dx = FEET[o] - _r[0], dz = FEET[o + 2] - _r[1], d = Math.hypot(dx, dz), mx = run ? 1.0 : 0.62;
    if (d > mx) { FEET[o] = _r[0] + dx * mx / d; FEET[o + 2] = _r[1] + dz * mx / d; FEET[o + 1] = ground(FEET[o], FEET[o + 2], g.y); }
  }
  for (let k = 0; k < 6; k++) O.feet[k] = FEET[f6 + k];
  for (let s = 0; s < 2; s++) {
    O.feet[s * 3 + 1] += ANKLE_H;
    // a planted foot behind him rolls up onto its toes (heel-off): the leg stays long through push-off
    if (!SW[i * 2 + s] && IDLE[i] !== s && moving) { heel(i, s, g, svx, svz, v, run, _h); O.feet[s * 3] += _h[0]; O.feet[s * 3 + 1] += _h[1]; O.feet[s * 3 + 2] += _h[2]; }
  }
  // pelvis: inverted-pendulum rise walking, spring compression running, sway over the stance foot, swing-hip turn
  const amp = moving ? Math.min(1, v / 1.5) : 0;
  let dy: number;
  if (run) dy = -0.05 - 0.01 * (v - 3) - (0.025 + 0.004 * v) * Math.cos(TAU * 2 * (ph - duty * 0.5));
  else dy = -0.015 - (0.008 + 0.01 * Math.min(v, 2.5)) * amp * Math.cos(TAU * 2 * (ph - 0.04));
  dy -= g.crouch * 0.28;
  // limping: the pelvis dips while the bad leg carries him
  if (g.limp >= 0 && moving) { const u = (ph + (g.limp ? 0.5 : 0)) % 1; if (u < duty) dy -= 0.035 * g.limpK * Math.sin(Math.PI * u / duty); }
  // both feet in reach (slopes, stairs, a long stride): the pelvis lowers
  const hy = g.y + HIP_Y - HIP_DROP + dy;
  let drop = 0;
  for (let s = 0; s < 2; s++) {
    if ((s ? O.liftR : O.liftL) > 0.03) continue; // (a foot high in the air folds its knee instead)
    rest(g.x, g.z, g.yaw, s, _r, 0);
    const o = s * 3, hx = O.feet[o] - _r[0], hz = O.feet[o + 2] - _r[1], h2 = hx * hx + hz * hz, L = LEG * 0.985;
    const top = O.feet[o + 1] + Math.sqrt(Math.max(0.04, L * L - h2));
    if (hy - top > drop) drop = hy - top;
  }
  // (eased: a foot leaving the ground must not snap the hips back up in one frame)
  const kd = dt > 0 ? 1 - Math.exp(-dt / 0.05) : 1;
  DROP[i] += (Math.min(drop, 0.4) - DROP[i]) * kd;
  dy -= DROP[i];
  O.dy = dy;
  const sway = run ? 0.012 : 0.022 * amp + (moving ? 0 : 0);
  O.dx = sway * Math.sin(TAU * ph);
  O.yaw = (run ? 0.13 : 0.06 + 0.035 * Math.min(v, 2.5)) * amp * Math.sin(TAU * ph);
  O.roll = (run ? 0.02 : 0.035) * amp * Math.sin(TAU * ph);
  O.aimYaw = 0.012 * amp * Math.sin(TAU * ph);
  O.running = run;
  // torso lean: with speed, into acceleration (braking leans back), banked into a turn; off a bad leg
  let lf = run ? 0.1 + 0.03 * (v - 3) : 0.035 * Math.min(v, 2.5);
  if (g.sprint && run) lf += 0.06;
  lf += clamp(0.03 * ACC[i * 2], -0.12, 0.16);
  let ls = clamp(v * YAW[i * 2 + 1] * 0.03, -0.16, 0.16) + clamp(-0.015 * ACC[i * 2 + 1], -0.08, 0.08);
  if (g.limp >= 0) ls += (g.limp ? 1 : -1) * 0.06 * g.limpK; // leans away from the bad leg (his right = −)
  const kl = dt > 0 ? 1 - Math.exp(-dt / 0.12) : 0;
  LEAN[i * 2] += (lf - LEAN[i * 2]) * kl; LEAN[i * 2 + 1] += (ls - LEAN[i * 2 + 1]) * kl;
  O.leanF = LEAN[i * 2]; O.leanS = LEAN[i * 2 + 1];
}
