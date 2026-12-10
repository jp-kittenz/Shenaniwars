/**
 * The first-person gun as a rigid body held by muscles (after the reference recordings: a physics-sandbox shooter
 * where the gun is a real object in the world, carried by the body's arms, not a picture glued to the camera).
 *
 * The gun has its real mass and an inertia tensor from its length. Nothing sets its pose directly: every frame the
 * body computes where it *wants* the gun (the hold, aimed at what the eye looks at) and three things act on it:
 *
 *  - The two hands, each a spring-damper "muscle" pulling its point of the gun (the pistol grip, the support hand's
 *    hold) toward where that hand wants to be. Their force is capped by arm strength, so a quick swing or a heavy gun
 *    saturates them and the gun trails, overshoots and settles; tired arms sag and wobble. Because the forces act at
 *    two points under and behind the centre of mass, they also turn the gun: lateral hauls cant it, a hand that
 *    lags lets the muzzle drift.
 *  - The butt against the chest / shoulder: soft in its place, stiff when driven back into the body (that is what
 *    stops the recoil).
 *  - The wrists: a modest torque that keeps the gun upright (roll) and steadies it.
 *
 * Plus gravity at the centre of mass, recoil (the momentum of bullet and powder gas, applied along the bore, above
 * the centre of mass, so the muzzle climbs), and contact penalties where the barrel meets a wall.
 *
 * Frame: the gun's local frame is weapon-models.js's (origin at the pistol grip, +X the shooter's left, +Y up, +Z the
 * muzzle). Integrated in world space with sub-steps (semi-implicit Euler, ≤ 1/240 s). No allocation per frame.
 */

const G = 9.81;
/** Sub-step length (s). */
const H_MAX = 1 / 240;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

export const GUN_TUNING = {
  /** Hand muscle stiffness (N/m) at full strength, and the force each arm can give (N). */
  kGrip: 1200, kSupport: 950, fArm: 240,
  /** Butt in place: soft (N/m); driven back into the body: stiff (N/m), with its damping (N·s/m) and cap (N). */
  kButt: 450, kButtHard: 3000, cButtHard: 100, fButt: 900,
  /** Damping ratio of the hand muscles. */
  zeta: 0.5,
  /** Wrist torque stiffness (N·m/rad), damping (N·m·s/rad) and cap (N·m). */
  kWrist: 14, cWrist: 0.7, tWrist: 9,
  /** Contact penalty (N/m), damping (N·s/m) and friction damping (N·s/m). */
  kContact: 9000, cContact: 140, cFriction: 40,
  /** Powder-gas factor on the bullet's momentum (rifles ~1.5–1.8). */
  gas: 1.7,
};

export class GunBody {
  /** Mass (kg), inverse inertia about the centre of mass in the gun's axes (x, y, z = bore). */
  m = 3.5; private iIx = 1; private iIy = 1; private iIz = 1;
  /** Centre of mass, gun-local. */
  readonly com = new Float64Array(3);
  /** Gun-local points: pistol grip, support hand, butt. */
  readonly grip = new Float64Array(3); readonly support = new Float64Array(3); readonly butt = new Float64Array(3);
  /** State: centre of mass (world), velocity, orientation quaternion (x, y, z, w), angular velocity (world). */
  readonly p = new Float64Array(3); readonly v = new Float64Array(3);
  readonly q = new Float64Array([0, 0, 0, 1]); readonly w = new Float64Array(3);
  /** Rotation matrix of q (row-major 3×3: R[r*3+c]; columns are the gun's x, y, z axes in world). */
  readonly R = new Float64Array(9);
  /** Desired gun origin pose this frame and last (rotation row-major 3×3, origin). */
  private readonly Rd = new Float64Array(9); private readonly od = new Float64Array(3);
  private readonly Rd0 = new Float64Array(9); private readonly od0 = new Float64Array(3);
  private live = false;
  /** Arm strength 0..1 (soreness), how much the muscles anticipate the target's motion 0..1, butt engaged 0..1. */
  strength = 1; ff = 0.35; buttOn = 1; handsOn = 1;
  /** The body's own velocity (world m/s): carried by the shoulders, so it is anticipated in full (only changes of it
   * shove the gun). */
  readonly fv = new Float64Array(3);
  /** Contacts: up to 2 planes (gun-local point, plane point, plane normal), set each frame. */
  private readonly cL = new Float64Array(6); private readonly cP = new Float64Array(6); private readonly cN = new Float64Array(6);
  nContacts = 0;
  /** Extra torque this frame (world, N·m): tremor. */
  readonly extraT = new Float64Array(3);
  readonly stats = { steps: 0, saturated: 0, contactFrames: 0, depth: 0 };
  // scratch
  private readonly t0 = new Float64Array(3); private readonly t1 = new Float64Array(3);
  private readonly rv = new Float64Array(3);

  /**
   * The gun in hand: mass (kg), overall length (m) and its local points. Inertia: a slender body whose mass sits
   * mostly round the receiver (0.8 × the uniform rod), plus a little about the bore.
   */
  setGun(kg: number, len: number, grip: ArrayLike<number>, support: ArrayLike<number>, butt: ArrayLike<number>, com: ArrayLike<number>): void {
    this.m = Math.max(0.6, kg);
    const it = Math.max(0.01, this.m * len * len / 12 * 0.8), ir = Math.max(0.002, this.m * 0.0035);
    this.iIx = 1 / it; this.iIy = 1 / it; this.iIz = 1 / ir;
    for (let i = 0; i < 3; i++) { this.grip[i] = grip[i]; this.support[i] = support[i]; this.butt[i] = butt[i]; this.com[i] = com[i]; }
  }

  /** Teleport onto a pose (row-major rotation, origin): no motion. */
  place(R: ArrayLike<number>, o: ArrayLike<number>): void {
    for (let i = 0; i < 9; i++) { this.R[i] = R[i]; this.Rd[i] = this.Rd0[i] = R[i]; }
    for (let i = 0; i < 3; i++) { this.od[i] = this.od0[i] = o[i]; this.v[i] = 0; this.w[i] = 0; }
    quatFromMat(this.R, this.q);
    this.local(this.com, this.p, o);
    this.live = true;
  }

  reset(): void { this.live = false; this.nContacts = 0; }

  /** World point of a gun-local point, given the origin `o` (defaults to the current origin). */
  local(l: ArrayLike<number>, out: Float64Array | number[], o?: ArrayLike<number>): void {
    const R = this.R;
    if (o) {
      out[0] = o[0] + R[0] * l[0] + R[1] * l[1] + R[2] * l[2];
      out[1] = o[1] + R[3] * l[0] + R[4] * l[1] + R[5] * l[2];
      out[2] = o[2] + R[6] * l[0] + R[7] * l[1] + R[8] * l[2];
      return;
    }
    const c = this.com, x = l[0] - c[0], y = l[1] - c[1], z = l[2] - c[2];
    out[0] = this.p[0] + R[0] * x + R[1] * y + R[2] * z;
    out[1] = this.p[1] + R[3] * x + R[4] * y + R[5] * z;
    out[2] = this.p[2] + R[6] * x + R[7] * y + R[8] * z;
  }

  /** The gun's origin (pistol grip) in world. */
  origin(out: Float64Array | number[]): void {
    const R = this.R, c = this.com;
    out[0] = this.p[0] - (R[0] * c[0] + R[1] * c[1] + R[2] * c[2]);
    out[1] = this.p[1] - (R[3] * c[0] + R[4] * c[1] + R[5] * c[2]);
    out[2] = this.p[2] - (R[6] * c[0] + R[7] * c[1] + R[8] * c[2]);
  }

  /** Column-major 4×4 (three.js Matrix4.elements layout) of the gun's origin pose. */
  matrix(out: Float64Array | number[] | Float32Array): void {
    const R = this.R;
    this.origin(this.t0);
    out[0] = R[0]; out[1] = R[3]; out[2] = R[6]; out[3] = 0;
    out[4] = R[1]; out[5] = R[4]; out[6] = R[7]; out[7] = 0;
    out[8] = R[2]; out[9] = R[5]; out[10] = R[8]; out[11] = 0;
    out[12] = this.t0[0]; out[13] = this.t0[1]; out[14] = this.t0[2]; out[15] = 1;
  }

  /** A contact plane this frame: gun-local point `l` is kept on the open side of the plane (point, unit normal). */
  contact(l: ArrayLike<number>, px: number, py: number, pz: number, nx: number, ny: number, nz: number): void {
    if (this.nContacts >= 2) return;
    const k = this.nContacts++ * 3;
    this.cL[k] = l[0]; this.cL[k + 1] = l[1]; this.cL[k + 2] = l[2];
    this.cP[k] = px; this.cP[k + 1] = py; this.cP[k + 2] = pz;
    this.cN[k] = nx; this.cN[k + 1] = ny; this.cN[k + 2] = nz;
  }

  /** An impulse J (N·s, world) at gun-local point `l`. */
  impulse(l: ArrayLike<number>, jx: number, jy: number, jz: number): void {
    this.local(l, this.t1);
    const rx = this.t1[0] - this.p[0], ry = this.t1[1] - this.p[1], rz = this.t1[2] - this.p[2];
    this.v[0] += jx / this.m; this.v[1] += jy / this.m; this.v[2] += jz / this.m;
    this.applyAng(ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx, 1);
  }

  /**
   * A shot: the momentum of the bullet and the powder gas (bullet g, muzzle velocity m/s) straight back along the
   * bore at the bore line (boreY, at the chamber boreZ). The shooter pushes back from below the bore (the chest or
   * shoulder and the grip sit under it), so the reaction also flips the muzzle up: that couple is put in as an upward
   * push at the muzzle (`flip`, a fraction of J; less for straight-line stocks), plus a slight sideways scatter from an
   * imperfect hold (r1, r2 in −0.5..0.5). Returns J (N·s).
   */
  shot(bulletG: number, mv: number, boreY: number, boreZ: number, muzzleZ: number, r1: number, r2: number, mul = 1, flip = 0.12): number {
    const J = bulletG / 1000 * mv * GUN_TUNING.gas * mul;
    const R = this.R;
    this.t0[0] = 0; this.t0[1] = boreY; this.t0[2] = boreZ;
    this.impulse(this.t0, -R[2] * J, -R[5] * J, -R[8] * J);
    const sx = r1 * 0.05, sy = flip * (1 + r2 * 0.5);
    this.t0[2] = muzzleZ;
    this.impulse(this.t0, (R[0] * sx + R[1] * sy) * J, (R[3] * sx + R[4] * sy) * J, (R[6] * sx + R[7] * sy) * J);
    return J;
  }

  /**
   * One frame toward the desired origin pose (row-major rotation `Rd`, origin `od`). The targets move smoothly
   * from last frame's to this frame's across the sub-steps.
   */
  step(dt: number, Rd: ArrayLike<number>, od: ArrayLike<number>): void {
    if (!this.live) { this.place(Rd, od); return; }
    if (dt <= 0) return;
    dt = Math.min(dt, 1 / 15);
    // a jump of the target (respawn, vehicle exit, teleport): no swing across the map
    const jx = od[0] - this.od[0], jy = od[1] - this.od[1], jz = od[2] - this.od[2];
    if (jx * jx + jy * jy + jz * jz > 1.5 * 1.5) { this.place(Rd, od); return; }
    for (let i = 0; i < 9; i++) { this.Rd0[i] = this.Rd[i]; this.Rd[i] = Rd[i]; }
    for (let i = 0; i < 3; i++) { this.od0[i] = this.od[i]; this.od[i] = od[i]; }
    // the target's angular velocity (for the anticipation term): rotation from last frame's to this frame's
    relRotvec(this.Rd0, this.Rd, this.rv);
    const wdx = this.rv[0] / dt, wdy = this.rv[1] / dt, wdz = this.rv[2] / dt;
    const n = Math.min(10, Math.ceil(dt / H_MAX)), h = dt / n;
    // targets at the start of each sub-step: integrating carries the gun to where the target is at its end (no lag of one sub-step)
    for (let s = 0; s < n; s++) this.sub(h, s / n, dt, wdx, wdy, wdz);
    this.stats.steps += n;
    if (this.nContacts) this.stats.contactFrames++;
    this.nContacts = 0;
    this.extraT[0] = this.extraT[1] = this.extraT[2] = 0;
  }

  private sub(h: number, u: number, dt: number, wdx: number, wdy: number, wdz: number): void {
    const T = GUN_TUNING, R = this.R, m = this.m, st = clamp(this.strength, 0.2, 1.2);
    // gravity, and the arms carrying the gun's weight (a fresh hold does not sag; tired arms let it droop)
    let fx = 0, fy = -m * G * (1 - Math.min(1, st) * this.handsOn * 0.97), fz = 0, tx = this.extraT[0], ty = this.extraT[1], tz = this.extraT[2];
    // ---- hands (and butt): muscles at points
    for (let k = 0; k < 3; k++) {
      const L = k === 0 ? this.grip : k === 1 ? this.support : this.butt;
      let kk: number, fMax: number, cc: number;
      if (k < 2) {
        kk = (k === 0 ? T.kGrip : T.kSupport) * st * this.handsOn; fMax = T.fArm * st * this.handsOn;
        cc = 2 * T.zeta * Math.sqrt(kk * m * 0.4);
      } else { kk = T.kButt * this.buttOn; fMax = T.fButt * this.buttOn; cc = 2 * 0.7 * Math.sqrt(kk * m * 0.3); }
      if (kk <= 0) continue;
      // target point: last frame's desired pose → this frame's, at u; and its velocity
      const ax = this.Rd0[0] * L[0] + this.Rd0[1] * L[1] + this.Rd0[2] * L[2] + this.od0[0];
      const ay = this.Rd0[3] * L[0] + this.Rd0[4] * L[1] + this.Rd0[5] * L[2] + this.od0[1];
      const az = this.Rd0[6] * L[0] + this.Rd0[7] * L[1] + this.Rd0[8] * L[2] + this.od0[2];
      const bx = this.Rd[0] * L[0] + this.Rd[1] * L[1] + this.Rd[2] * L[2] + this.od[0];
      const by = this.Rd[3] * L[0] + this.Rd[4] * L[1] + this.Rd[5] * L[2] + this.od[1];
      const bz = this.Rd[6] * L[0] + this.Rd[7] * L[1] + this.Rd[8] * L[2] + this.od[2];
      const gx = ax + (bx - ax) * u, gy = ay + (by - ay) * u, gz = az + (bz - az) * u;
      const f = this.ff, fv = this.fv;
      const vtx = fv[0] + ((bx - ax) / dt - fv[0]) * f, vty = fv[1] + ((by - ay) / dt - fv[1]) * f, vtz = fv[2] + ((bz - az) / dt - fv[2]) * f;
      // the gun's point now, and its velocity
      const lx = L[0] - this.com[0], ly = L[1] - this.com[1], lz = L[2] - this.com[2];
      const rx = R[0] * lx + R[1] * ly + R[2] * lz, ry = R[3] * lx + R[4] * ly + R[5] * lz, rz = R[6] * lx + R[7] * ly + R[8] * lz;
      const px = this.p[0] + rx, py = this.p[1] + ry, pz = this.p[2] + rz;
      const vx = this.v[0] + this.w[1] * rz - this.w[2] * ry, vy = this.v[1] + this.w[2] * rx - this.w[0] * rz, vz = this.v[2] + this.w[0] * ry - this.w[1] * rx;
      let Fx = kk * (gx - px) + cc * (vtx - vx), Fy = kk * (gy - py) + cc * (vty - vy), Fz = kk * (gz - pz) + cc * (vtz - vz);
      if (k === 2) {
        // driven back into the body (along the bore): the chest / shoulder stops it hard
        const bzx = R[2], bzy = R[5], bzz = R[8];
        const back = (px - gx) * -bzx + (py - gy) * -bzy + (pz - gz) * -bzz; // how far behind its place
        if (back > 0) {
          const vb = vx * -bzx + vy * -bzy + vz * -bzz;
          const f = (T.kButtHard * back + T.cButtHard * Math.max(0, vb)) * this.buttOn;
          Fx += bzx * f; Fy += bzy * f; Fz += bzz * f;
        }
      }
      const F2 = Fx * Fx + Fy * Fy + Fz * Fz;
      if (F2 > fMax * fMax) { const s = fMax / Math.sqrt(F2); Fx *= s; Fy *= s; Fz *= s; this.stats.saturated++; }
      fx += Fx; fy += Fy; fz += Fz;
      tx += ry * Fz - rz * Fy; ty += rz * Fx - rx * Fz; tz += rx * Fy - ry * Fx;
    }
    // ---- wrists: toward the desired orientation (this frame's), with anticipation of its turning
    relRotvec(this.R, this.Rd, this.rv);
    const kw = T.kWrist * st * this.handsOn, cw = T.cWrist * Math.max(0.3, st);
    let Tx = kw * this.rv[0] + cw * (wdx * this.ff - this.w[0]);
    let Ty = kw * this.rv[1] + cw * (wdy * this.ff - this.w[1]);
    let Tz = kw * this.rv[2] + cw * (wdz * this.ff - this.w[2]);
    const T2 = Tx * Tx + Ty * Ty + Tz * Tz, tMax = T.tWrist * st;
    if (T2 > tMax * tMax) { const s = tMax / Math.sqrt(T2); Tx *= s; Ty *= s; Tz *= s; }
    tx += Tx; ty += Ty; tz += Tz;
    // ---- contacts (penalty at the touching point)
    let depth = 0;
    for (let c = 0; c < this.nContacts; c++) {
      const k = c * 3, L = this.t1;
      L[0] = this.cL[k] - this.com[0]; L[1] = this.cL[k + 1] - this.com[1]; L[2] = this.cL[k + 2] - this.com[2];
      const rx = R[0] * L[0] + R[1] * L[1] + R[2] * L[2], ry = R[3] * L[0] + R[4] * L[1] + R[5] * L[2], rz = R[6] * L[0] + R[7] * L[1] + R[8] * L[2];
      const nx = this.cN[k], ny = this.cN[k + 1], nz = this.cN[k + 2];
      const d = (this.cP[k] - this.p[0] - rx) * nx + (this.cP[k + 1] - this.p[1] - ry) * ny + (this.cP[k + 2] - this.p[2] - rz) * nz;
      if (d <= 0) continue;
      depth = Math.max(depth, d);
      const vx = this.v[0] + this.w[1] * rz - this.w[2] * ry, vy = this.v[1] + this.w[2] * rx - this.w[0] * rz, vz = this.v[2] + this.w[0] * ry - this.w[1] * rx;
      const vn = vx * nx + vy * ny + vz * nz;
      const fn = Math.min(2500, T.kContact * d - T.cContact * Math.min(0, vn));
      const vtx = vx - nx * vn, vty = vy - ny * vn, vtz = vz - nz * vn;
      const Fx = nx * fn - vtx * T.cFriction, Fy = ny * fn - vty * T.cFriction, Fz = nz * fn - vtz * T.cFriction;
      fx += Fx; fy += Fy; fz += Fz;
      tx += ry * Fz - rz * Fy; ty += rz * Fx - rx * Fz; tz += rx * Fy - ry * Fx;
    }
    this.stats.depth = depth;
    // ---- integrate (semi-implicit Euler)
    this.v[0] += fx / m * h; this.v[1] += fy / m * h; this.v[2] += fz / m * h;
    this.applyAng(tx, ty, tz, h);
    this.p[0] += this.v[0] * h; this.p[1] += this.v[1] * h; this.p[2] += this.v[2] * h;
    const q = this.q, wx = this.w[0], wy = this.w[1], wz = this.w[2];
    const qx = q[0], qy = q[1], qz = q[2], qw = q[3], hh = 0.5 * h;
    q[0] += hh * (wx * qw + wy * qz - wz * qy);
    q[1] += hh * (wy * qw + wz * qx - wx * qz);
    q[2] += hh * (wz * qw + wx * qy - wy * qx);
    q[3] += hh * (-wx * qx - wy * qy - wz * qz);
    const ql = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    q[0] /= ql; q[1] /= ql; q[2] /= ql; q[3] /= ql;
    matFromQuat(q, this.R);
  }

  /** ω += I⁻¹(world) · τ · h. */
  private applyAng(tx: number, ty: number, tz: number, h: number): void {
    const R = this.R;
    // to gun axes (Rᵀ τ), scale by the inverse inertia, back to world (R ·)
    const bx = (R[0] * tx + R[3] * ty + R[6] * tz) * this.iIx * h;
    const by = (R[1] * tx + R[4] * ty + R[7] * tz) * this.iIy * h;
    const bz = (R[2] * tx + R[5] * ty + R[8] * tz) * this.iIz * h;
    this.w[0] += R[0] * bx + R[1] * by + R[2] * bz;
    this.w[1] += R[3] * bx + R[4] * by + R[5] * bz;
    this.w[2] += R[6] * bx + R[7] * by + R[8] * bz;
  }

  /** Angle (rad) between the gun's bore and the desired bore. */
  boreError(): number {
    const R = this.R, D = this.Rd;
    return Math.acos(clamp(R[2] * D[2] + R[5] * D[5] + R[8] * D[8], -1, 1));
  }
}

/** Row-major rotation matrix of a unit quaternion (x, y, z, w). */
export function matFromQuat(q: ArrayLike<number>, R: Float64Array | number[]): void {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
  R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
  R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
}

/** Unit quaternion of a row-major rotation matrix. */
export function quatFromMat(R: ArrayLike<number>, q: Float64Array | number[]): void {
  const tr = R[0] + R[4] + R[8];
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q[3] = 0.25 * s; q[0] = (R[7] - R[5]) / s; q[1] = (R[2] - R[6]) / s; q[2] = (R[3] - R[1]) / s;
  } else if (R[0] > R[4] && R[0] > R[8]) {
    const s = Math.sqrt(1 + R[0] - R[4] - R[8]) * 2;
    q[3] = (R[7] - R[5]) / s; q[0] = 0.25 * s; q[1] = (R[1] + R[3]) / s; q[2] = (R[2] + R[6]) / s;
  } else if (R[4] > R[8]) {
    const s = Math.sqrt(1 + R[4] - R[0] - R[8]) * 2;
    q[3] = (R[2] - R[6]) / s; q[0] = (R[1] + R[3]) / s; q[1] = 0.25 * s; q[2] = (R[5] + R[7]) / s;
  } else {
    const s = Math.sqrt(1 + R[8] - R[0] - R[4]) * 2;
    q[3] = (R[3] - R[1]) / s; q[0] = (R[2] + R[6]) / s; q[1] = (R[5] + R[7]) / s; q[2] = 0.25 * s;
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
}

/** Rotation vector (world axis × angle) taking orientation A to orientation B (row-major): log(B·Aᵀ). */
export function relRotvec(A: ArrayLike<number>, B: ArrayLike<number>, out: Float64Array | number[]): void {
  // M = B · Aᵀ
  const m00 = B[0] * A[0] + B[1] * A[1] + B[2] * A[2], m01 = B[0] * A[3] + B[1] * A[4] + B[2] * A[5], m02 = B[0] * A[6] + B[1] * A[7] + B[2] * A[8];
  const m10 = B[3] * A[0] + B[4] * A[1] + B[5] * A[2], m11 = B[3] * A[3] + B[4] * A[4] + B[5] * A[5], m12 = B[3] * A[6] + B[4] * A[7] + B[5] * A[8];
  const m20 = B[6] * A[0] + B[7] * A[1] + B[8] * A[2], m21 = B[6] * A[3] + B[7] * A[4] + B[8] * A[5], m22 = B[6] * A[6] + B[7] * A[7] + B[8] * A[8];
  const c = clamp((m00 + m11 + m22 - 1) / 2, -1, 1), ang = Math.acos(c);
  let x = m21 - m12, y = m02 - m20, z = m10 - m01;
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) { out[0] = out[1] = out[2] = 0; if (ang > 3) { out[0] = Math.PI; } return; }
  const k = ang / s; x *= k; y *= k; z *= k;
  out[0] = x; out[1] = y; out[2] = z;
}
