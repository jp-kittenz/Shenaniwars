/**
 * FPV drone flight (a quadcopter as a rigid body, not a free camera).
 *
 *  - Four motors give one thrust along the body's up axis; throttle sets it (hover is about 1 / thrust-to-weight,
 *    ~35–40 %), the motors spool with a short lag. Gravity and quadratic air drag do the rest: to go forward the
 *    drone must tilt, and it loses height doing so unless the throttle comes up.
 *  - Flight controller, two modes like Betaflight's:
 *      ANGLE: the sticks command a tilt (released, it levels itself); throttle is tilt-compensated.
 *      ACRO:  the sticks command rotation rates; released, it holds whatever attitude it has (flips are possible).
 *    Yaw is always a rate. The rate loop follows commands with a ~35 ms response.
 *  - The battery: current from the throttle, mAh used, cell voltage with sag under load; empty, the motors stop.
 *  - The link: video and control degrade with distance from the pilot's antenna (and with terrain or buildings in
 *    between, and jamming): the video frame rate drops, static rises, and below a floor the image is lost; after a
 *    second without control the flight controller's failsafe disarms and the drone falls.
 *  - An autopilot for bots' drones flies the same physics (a velocity → tilt / throttle controller); the player's
 *    CURSOR mode flies through it too (a mini helicopter: it holds its height, the stick moves it, it faces the cursor).
 *
 * Frames: world x / y (up) / z; body x left, y up, z forward (the game's convention). `R` is row-major body → world
 * (its columns are the body's left, up and forward in the world). No allocation per step.
 */
// @ts-ignore -- plain JS module
import { settle } from '../core/shape.ts';
import { hypot2, hypot3 } from '../core/math.js';

export const DRONE_SPEC = {
  // 7" quad carrying an RPG warhead; impact fused
  suicide: { kg: 1.9, tw: 3.0, cd: 0.04, rate: 9, tilt: 0.95, camTilt: 0.35, cells: 6, mah: 3000, iMax: 85, range: 4000, fov: 92, fw: '2.25', vmax: 30 },
  // 10" heavy lifter with a release under it (two grenades)
  bomber: { kg: 3.6, tw: 2.4, cd: 0.12, rate: 5, tilt: 0.6, camTilt: 0.26, cells: 6, mah: 10000, iMax: 120, range: 5000, fov: 88, fw: '2.31', vmax: 14 },
  // folding camera quad with a gimbal under the nose: quiet, long range
  recon: { kg: 0.9, tw: 2.6, cd: 0.04, rate: 5, tilt: 0.55, camTilt: 0, cells: 4, mah: 5000, iMax: 30, range: 8000, fov: 78, fw: '3.04', vmax: 18 },
  // 5" racer with a small charge, for ramming drones
  interceptor: { kg: 1.1, tw: 4.5, cd: 0.03, rate: 12, tilt: 1.1, camTilt: 0.6, cells: 6, mah: 1800, iMax: 110, range: 3000, fov: 100, fw: '2.25', vmax: 38 },
} as const;
export type DroneKind = keyof typeof DRONE_SPEC;

export const G = 9.81;
const H_MAX = 1 / 240;
/** Slope of a strike's last stretch (rise over run): steep enough to come in on a tank's roof. */
const STRIKE_SLOPE = 0.5;
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

export class DroneFlight {
  readonly kind: DroneKind;
  readonly spec: (typeof DRONE_SPEC)[DroneKind];
  readonly p = new Float64Array(3);
  readonly v = new Float64Array(3);
  /** Body → world, row-major. */
  readonly R = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  /** Body rates (rad/s): x pitch (+ nose down), y yaw (+ left), z roll (+ right). */
  readonly w = new Float64Array(3);
  // inputs
  /** Throttle as set (0..1; holds where it is put). */
  throttle = 0;
  /** Sticks: pitch (+ forward / nose down), roll (+ right), yaw (+ left), each -1..1. */
  sp = 0; sr = 0; sy = 0;
  acro = false;
  armed = true;
  // state
  thrust = 0;
  current = 0; mahUsed = 0;
  /** Link 0..1 (1 clear), and how long it has been below the floor. */
  link = 1; lostT = 0;
  /** How much of the link's path is blocked (0..1, eased: terrain or a building in between weakens it gradually). */
  blockT = 0;
  /** Distance from the operator as a share of the link's range (the video's look grows with it from launch). */
  distK = 0;
  readonly tmp = new Float64Array(3);

  constructor(kind: DroneKind) {
    this.kind = kind;
    this.spec = DRONE_SPEC[kind];
    settle(this, ['sr', 'sy', 'thrust', 'current', 'mahUsed', 'distK', 'throttle', 'sp', 'blockT', 'link']);
  }

  get mass(): number { return this.spec.kg; }
  /** Throttle that holds a level hover. */
  get hoverThrottle(): number { return 1 / this.spec.tw; }
  get soc(): number { return clamp(1 - this.mahUsed / this.spec.mah, 0, 1); }
  /** Cell voltage (resting curve, minus sag under load). */
  get cellV(): number {
    const s = this.soc;
    return 3.3 + 0.62 * s + 0.28 * Math.pow(s, 6) - this.current * 0.0105 * (3000 / this.spec.mah);
  }
  get packV(): number { return this.cellV * this.spec.cells; }
  /** Nose pitch against the horizon (rad, + up) and roll (rad, + right wing down). */
  get pitchAngle(): number { return Math.asin(clamp(this.R[5], -1, 1)); }
  get rollAngle(): number { return Math.atan2(this.R[3], this.R[4]); }
  /** Heading (rad; the game's yaw: forward = (sin, 0, cos)). */
  get heading(): number { return Math.atan2(this.R[2], this.R[8]); }

  place(x: number, y: number, z: number, yaw: number): void {
    this.p[0] = x; this.p[1] = y; this.p[2] = z;
    this.v[0] = this.v[1] = this.v[2] = 0; this.w[0] = this.w[1] = this.w[2] = 0;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // columns: left (c, 0, -s), up (0, 1, 0), forward (s, 0, c)
    this.R.set([c, 0, s, 0, 1, 0, -s, 0, c]);
    this.thrust = 0;
  }

  /** One frame. */
  step(dt: number): void {
    if (dt <= 0) return;
    dt = Math.min(dt, 1 / 15);
    const n = Math.min(12, Math.ceil(dt / H_MAX)), h = dt / n;
    for (let i = 0; i < n; i++) this.sub(h);
    this.orthonormalize();
  }

  private sub(h: number): void {
    const S = this.spec, R = this.R, m = S.kg;
    const on = this.armed && this.soc > 0;
    // ---- rate commands
    let cx: number, cy: number, cz: number;
    const yawRate = this.sy * Math.min(4, S.rate * 0.5);
    if (this.acro) {
      // rates with a little expo
      const ex = (u: number) => u * (0.45 + 0.55 * u * u);
      cx = ex(this.sp) * S.rate; cz = ex(this.sr) * S.rate; cy = yawRate;
    } else {
      // angle: the wanted body up from the heading frame, tilted forward by pitch and right by roll
      const tp = this.sp * S.tilt, tr = this.sr * S.tilt;
      const fx = R[2], fz = R[8], fl = hypot2(fx, fz) || 1, hx = fx / fl, hz = fz / fl; // heading
      const lx = hz, lz = -hx; // its left
      // up_d: (0,1,0) tipped toward forward by tp (nose down) and toward the right by tr (right side down)
      const sp = Math.sin(tp), sr = Math.sin(tr), cp = Math.cos(tp), cr = Math.cos(tr);
      let ux = hx * sp * cr - lx * sr, uy = cp * cr, uz = hz * sp * cr - lz * sr;
      const ul = hypot3(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      // error: current up × wanted up, in body axes
      const bx = R[1], by = R[4], bz = R[7];
      const ex = by * uz - bz * uy, ey = bz * ux - bx * uz, ez = bx * uy - by * ux;
      // world → body (Rᵀ)
      const k = 7;
      const ox = (R[0] * ex + R[3] * ey + R[6] * ez) * k;
      const oz = (R[2] * ex + R[5] * ey + R[8] * ez) * k;
      // (the body's x is left: a rotation about +x tips the nose down)
      cx = clamp(ox, -S.rate, S.rate); cz = clamp(oz, -S.rate, S.rate); cy = yawRate;
    }
    if (!on) { cx = this.w[0] * 0.98; cy = this.w[1] * 0.98; cz = this.w[2] * 0.98; }
    const kr = on ? 1 - Math.exp(-h / 0.035) : 1 - Math.exp(-h / 0.6);
    this.w[0] += (cx - this.w[0]) * kr; this.w[1] += (cy - this.w[1]) * kr; this.w[2] += (cz - this.w[2]) * kr;
    // ---- attitude: R ← R · exp([ω]× h)
    this.rotateBody(this.w[0] * h, this.w[1] * h, this.w[2] * h);
    // ---- thrust (motors spool), tilt compensated in ANGLE
    const upY = R[4];
    let thr = clamp(this.throttle, 0, 1);
    if (!this.acro) thr = Math.min(1, thr / clamp(upY, 0.55, 1));
    const tCmd = on ? thr * S.tw * m * G : 0;
    this.thrust += (tCmd - this.thrust) * (1 - Math.exp(-h / 0.045));
    // ---- the battery
    const tf = this.thrust / (S.tw * m * G);
    this.current = on ? 0.3 + S.iMax * Math.pow(tf, 1.5) : 0;
    this.mahUsed += this.current * h / 3.6;
    // ---- forces
    const sp = hypot3(this.v[0], this.v[1], this.v[2]);
    const ax = (R[1] * this.thrust - S.cd * sp * this.v[0]) / m;
    const ay = (R[4] * this.thrust - S.cd * sp * this.v[1]) / m - G;
    const az = (R[7] * this.thrust - S.cd * sp * this.v[2]) / m;
    this.v[0] += ax * h; this.v[1] += ay * h; this.v[2] += az * h;
    this.p[0] += this.v[0] * h; this.p[1] += this.v[1] * h; this.p[2] += this.v[2] * h;
  }

  /** Rotates the body by the small rotation vector (x, y, z) in body axes (Rodrigues). */
  rotateBody(x: number, y: number, z: number): void {
    const a = hypot3(x, y, z);
    if (a < 1e-9) return;
    const kx = x / a, ky = y / a, kz = z / a, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
    const r00 = c + kx * kx * t, r01 = kx * ky * t - kz * s, r02 = kx * kz * t + ky * s;
    const r10 = ky * kx * t + kz * s, r11 = c + ky * ky * t, r12 = ky * kz * t - kx * s;
    const r20 = kz * kx * t - ky * s, r21 = kz * ky * t + kx * s, r22 = c + kz * kz * t;
    const R = this.R;
    for (let i = 0; i < 3; i++) {
      const a0 = R[i * 3], a1 = R[i * 3 + 1], a2 = R[i * 3 + 2];
      R[i * 3] = a0 * r00 + a1 * r10 + a2 * r20;
      R[i * 3 + 1] = a0 * r01 + a1 * r11 + a2 * r21;
      R[i * 3 + 2] = a0 * r02 + a1 * r12 + a2 * r22;
    }
  }

  /** Gram–Schmidt on the columns (forward kept, up re-orthogonalised, left = up × forward). */
  orthonormalize(): void {
    const R = this.R;
    let fx = R[2], fy = R[5], fz = R[8];
    let l = hypot3(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
    let ux = R[1], uy = R[4], uz = R[7];
    const d = ux * fx + uy * fy + uz * fz; ux -= fx * d; uy -= fy * d; uz -= fz * d;
    l = hypot3(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l;
    const lx = uy * fz - uz * fy, ly = uz * fx - ux * fz, lz = ux * fy - uy * fx;
    R[0] = lx; R[3] = ly; R[6] = lz; R[1] = ux; R[4] = uy; R[7] = uz; R[2] = fx; R[5] = fy; R[8] = fz;
  }

  /**
   * Autopilot (bots): sets sticks and throttle to fly at velocity (vx, vy, vz) facing `yaw`. ANGLE mode.
   */
  autopilot(vx: number, vy: number, vz: number, yaw: number): void {
    this.acro = false;
    const S = this.spec, R = this.R;
    // wanted horizontal acceleration → tilt (forward / right in the heading frame)
    // (plus what drag takes at the wanted speed, so it reaches it)
    const vt = hypot2(vx, vz), dk = S.cd * vt / S.kg;
    const axw = clamp((vx - this.v[0]) * 1.4 + dk * vx, -16, 16), azw = clamp((vz - this.v[2]) * 1.4 + dk * vz, -16, 16);
    const fx = R[2], fz = R[8], fl = hypot2(fx, fz) || 1, hx = fx / fl, hz = fz / fl;
    const aF = axw * hx + azw * hz, aR = -(axw * hz - azw * hx);
    this.sp = clamp(Math.atan2(aF, G) / S.tilt, -1, 1);
    this.sr = clamp(Math.atan2(aR, G) / S.tilt, -1, 1);
    let dy = yaw - Math.atan2(fx, fz);
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    this.sy = clamp(dy * 1.5, -1, 1);
    this.throttle = clamp(this.hoverThrottle * (1 + (vy - this.v[1]) * 0.25), 0.05, 1);
  }

  /**
   * One step of a strike on something at (tx, ty, tz) moving at (tvx, tvz), at up to `speed` over the ground: out at `cruise`
   * metres of height (absolute), then down a slope of about 27 degrees that ends on it. It flies in the target's own frame
   * (the target's motion plus so much straight at it), which leads a moving target by itself. While it is still above the
   * slope it closes in more slowly: a quadcopter falls no faster than gravity lets it, and one that keeps its speed from 25 m
   * up flies over the target and hits the ground behind it.
   */
  strike(tx: number, ty: number, tz: number, tvx: number, tvz: number, speed: number, cruise: number): void {
    const p = this.p, dx = tx - p[0], dz = tz - p[2], h = hypot2(dx, dz) || 1e-3, ux = dx / h, uz = dz / h;
    // the most it can close in at, straight at the target, without going faster than `speed` over the ground
    const al = tvx * ux + tvz * uz, sq = al * al - (tvx * tvx + tvz * tvz) + speed * speed;
    let vc = clamp(sq > 0 ? Math.sqrt(sq) - al : speed * 0.3, speed * 0.3, speed);
    const line = ty + h * STRIKE_SLOPE, diving = line < cruise + 4;
    let vy: number;
    if (!diving) vy = (cruise - p[1]) * 0.8;
    else {
      // (how far above the slope it will be in a moment: the motors take that long to answer)
      const over = p[1] + (this.v[1] + vc * STRIKE_SLOPE) * 0.35 - line;
      vc *= clamp(1.1 - Math.max(0, over) / 9, 0.25, 1);
      vy = h > 10 ? -vc * STRIKE_SLOPE - over * 1.8 : (ty - p[1]) * vc / Math.max(1, h);
    }
    // (the autopilot eases into a new speed; a strike pushes it harder)
    const wx = tvx + ux * vc, wz = tvz + uz * vc, v = this.v;
    this.autopilot(wx + (wx - v[0]) * 1.2, clamp(vy, -16, 10), wz + (wz - v[2]) * 1.2, Math.atan2(dx, dz));
  }

  /**
   * Link quality from the distance to the pilot's antenna (m), whether the line between is blocked, and jamming (0..1).
   * Updates `link` (smoothed) and `lostT` (time below the floor).
   */
  updateLink(dt: number, dist: number, blocked: boolean, jam: number): void {
    const R0 = this.spec.range;
    // distance sets the link (effects grow steadily from 40 % of the range); an obstruction weakens it gradually
    // (eased over ~1.5 s, so a line of sight that flickers past terrain does not switch the effects on and off)
    this.blockT += ((blocked ? 1 : 0) - this.blockT) * (1 - Math.exp(-dt / 1.5));
    this.distK = dist / R0;
    let q = 1 - smooth(0.4 * R0, R0, dist);
    q *= 1 - 0.35 * this.blockT * smooth(0.1 * R0, 0.4 * R0, dist);
    q *= 1 - clamp(jam, 0, 1) * 0.97;
    this.link += (q - this.link) * (1 - Math.exp(-dt * 3));
    if (this.link < LINK_FLOOR) this.lostT += dt; else this.lostT = 0;
    // the flight controller's failsafe: no control for a second → disarm
    if (this.lostT > 1) this.armed = false;
  }

  /** Video frame rate for the link (60 clear, falling to ~10 at the floor). */
  videoFps(): number {
    const q = this.link;
    return q >= 0.85 ? 60 : Math.max(8, Math.round(10 + 50 * Math.pow(Math.max(0, q - LINK_FLOOR) / (0.85 - LINK_FLOOR), 1.3)));
  }
}

/** Below this the picture is gone ("NO IMAGE") and control lost. */
export const LINK_FLOOR = 0.06;

function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * The drone camera's direction in body axes for a mount pitch (rad, + up): forward (0, sin, cos) and up
 * (0, cos, -sin). For the bomber's pan to straight down, the mount pitch goes to -π/2.
 */
export function mountAxes(pitch: number, out: Float64Array): Float64Array {
  out[0] = 0; out[1] = Math.sin(pitch); out[2] = Math.cos(pitch);
  out[3] = 0; out[4] = Math.cos(pitch); out[5] = -Math.sin(pitch);
  return out;
}
