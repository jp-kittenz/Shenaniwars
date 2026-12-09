/**
 * Articulated rigid bodies for the active ragdolls: a small XPBD solver (Müller et al. 2020, "Detailed Rigid Body
 * Simulation with Extended Position Based Dynamics") written for many identical rigs at once, in typed arrays.
 *
 * Every rig is the same skeleton of NB rigid bodies joined by ball joints with anatomical swing / twist limits.
 * Bodies move only under gravity, contacts, joint constraints and the torques their muscles (the controller) put
 * between them — nothing is ever posed directly.
 *
 *  - Integration: substeps of h with one constraint pass each (the XPBD recipe: many small steps, no iterations).
 *  - Joints: point-to-point (hard) and swing-twist limits about the child's bone axis (hard), solved as positional
 *    and rotational corrections weighted by the generalized inverse masses.
 *  - Muscles: torque pairs between parent and child (stable-PD, saturated), applied in the velocity prediction.
 *  - Contacts: spheres fixed to the bodies against the ground (a per-frame local plane per sphere: terrain,
 *    structure floors, decks) and against wall planes found per frame; static friction in the position pass,
 *    dynamic friction in the velocity pass.
 *
 * Frames: rest pose = every body at identity orientation (soldier facing +z, +x his left, +y up), so a joint's
 * relative rotation is identity standing straight with the arms hanging. Positions are Float64 (world metres).
 * No allocation after construction.
 */

export interface Skeleton {
  /** Bodies per rig. */
  nb: number;
  /** Joints: parent / child body, anchor in the parent's / child's frame (rest offsets from the bodies' COM). */
  parent: Int8Array; child: Int8Array; anchorP: Float64Array; anchorC: Float64Array;
  /** Swing (about x, about z) and twist (about y) limits per joint: [sxLo, sxHi, szLo, szHi, twLo, twHi]. */
  limits: Float64Array;
  /** Mass (kg) and principal inertia (kg·m², body frame) per body. */
  mass: Float64Array; inertia: Float64Array;
  /** Contact spheres: body, local offset (3), radius. */
  cBody: Int8Array; cOff: Float64Array; cRad: Float64Array;
  /** Rest COM of each body in the rig frame (soldier-local, feet at the origin). */
  rest: Float64Array;
}

/** Ground query: writes height, d(height)/dx, d(height)/dz into out[0..2] (walkable surface under / near y). */
export type GroundFn = (x: number, z: number, y: number, out: Float64Array) => void;
/** Wall query: pushes a point of radius r out of the world; writes the push (x, y, z) into out, returns true if hit. */
export type WallFn = (x: number, y: number, z: number, r: number, out: Float64Array) => boolean;

const _g = new Float64Array(3);
const _t = new Float64Array(3);
const _u = new Float64Array(3);
const _qa = new Float64Array(4), _qb = new Float64Array(4), _qc = new Float64Array(4), _qd = new Float64Array(4);

// ---------------------------------------------------------------- quaternion / vector helpers (x, y, z, w)

/** out = q ⊗ p */
export function qmul(q: Float64Array | number[], qo: number, p: Float64Array | number[], po: number, out: Float64Array, oo: number): void {
  const ax = q[qo], ay = q[qo + 1], az = q[qo + 2], aw = q[qo + 3];
  const bx = p[po], by = p[po + 1], bz = p[po + 2], bw = p[po + 3];
  out[oo] = aw * bx + ax * bw + ay * bz - az * by;
  out[oo + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[oo + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[oo + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** out = q ⊗ conj(p) */
export function qmulConj(q: Float64Array | number[], qo: number, p: Float64Array | number[], po: number, out: Float64Array, oo: number): void {
  const ax = q[qo], ay = q[qo + 1], az = q[qo + 2], aw = q[qo + 3];
  const bx = -p[po], by = -p[po + 1], bz = -p[po + 2], bw = p[po + 3];
  out[oo] = aw * bx + ax * bw + ay * bz - az * by;
  out[oo + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[oo + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[oo + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** out = conj(q) ⊗ p */
export function qconjMul(q: Float64Array | number[], qo: number, p: Float64Array | number[], po: number, out: Float64Array, oo: number): void {
  const ax = -q[qo], ay = -q[qo + 1], az = -q[qo + 2], aw = q[qo + 3];
  const bx = p[po], by = p[po + 1], bz = p[po + 2], bw = p[po + 3];
  out[oo] = aw * bx + ax * bw + ay * bz - az * by;
  out[oo + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[oo + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[oo + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** Rotates (x, y, z) by q (or its conjugate) into out[oo..]. */
export function qrot(q: Float64Array | number[], qo: number, x: number, y: number, z: number, out: Float64Array, oo: number, conj = false): void {
  const qx = conj ? -q[qo] : q[qo], qy = conj ? -q[qo + 1] : q[qo + 1], qz = conj ? -q[qo + 2] : q[qo + 2], qw = q[qo + 3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[oo] = x + qw * tx + qy * tz - qz * ty;
  out[oo + 1] = y + qw * ty + qz * tx - qx * tz;
  out[oo + 2] = z + qw * tz + qx * ty - qy * tx;
}
/** Rotation vector (axis × angle) of quaternion q, shortest way round. */
export function qlog(q: Float64Array | number[], qo: number, out: Float64Array, oo: number): void {
  let x = q[qo], y = q[qo + 1], z = q[qo + 2], w = q[qo + 3];
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.sqrt(x * x + y * y + z * z);
  if (s < 1e-9) { out[oo] = 2 * x; out[oo + 1] = 2 * y; out[oo + 2] = 2 * z; return; }
  const a = 2 * Math.atan2(s, w) / s;
  out[oo] = x * a; out[oo + 1] = y * a; out[oo + 2] = z * a;
}
/** Quaternion from rotation vector. */
export function qexp(x: number, y: number, z: number, out: Float64Array, oo: number): void {
  const a = Math.sqrt(x * x + y * y + z * z);
  if (a < 1e-9) { out[oo] = x * 0.5; out[oo + 1] = y * 0.5; out[oo + 2] = z * 0.5; out[oo + 3] = 1; return; }
  const s = Math.sin(a * 0.5) / a;
  out[oo] = x * s; out[oo + 1] = y * s; out[oo + 2] = z * s; out[oo + 3] = Math.cos(a * 0.5);
}
/** Quaternion from an orthonormal basis (columns x, y, z). */
export function qbasis(xx: number, xy: number, xz: number, yx: number, yy: number, yz: number, zx: number, zy: number, zz: number, out: Float64Array, oo: number): void {
  const tr = xx + yy + zz;
  let x, y, z, w;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); w = 0.25 / s; x = (yz - zy) * s; y = (zx - xz) * s; z = (xy - yx) * s; }
  else if (xx > yy && xx > zz) { const s = 2 * Math.sqrt(1 + xx - yy - zz); w = (yz - zy) / s; x = 0.25 * s; y = (yx + xy) / s; z = (zx + xz) / s; }
  else if (yy > zz) { const s = 2 * Math.sqrt(1 + yy - xx - zz); w = (zx - xz) / s; x = (yx + xy) / s; y = 0.25 * s; z = (zy + yz) / s; }
  else { const s = 2 * Math.sqrt(1 + zz - xx - yy); w = (xy - yx) / s; x = (zx + xz) / s; y = (zy + yz) / s; z = 0.25 * s; }
  const l = 1 / Math.hypot(x, y, z, w);
  out[oo] = x * l; out[oo + 1] = y * l; out[oo + 2] = z * l; out[oo + 3] = w * l;
}
export function qyaw(yaw: number, out: Float64Array, oo: number): void { out[oo] = 0; out[oo + 1] = Math.sin(yaw / 2); out[oo + 2] = 0; out[oo + 3] = Math.cos(yaw / 2); }

// ---------------------------------------------------------------- the rig store

export class RigStore {
  readonly sk: Skeleton;
  readonly cap: number;
  readonly nb: number; readonly nj: number; readonly nc: number;
  /** Per body (rig·nb + b): position, previous position, orientation, previous orientation, velocity, spin. */
  readonly x: Float64Array; readonly xp: Float64Array; readonly q: Float64Array; readonly qp: Float64Array;
  readonly v: Float64Array; readonly w: Float64Array;
  /** Per body: inverse mass, inverse principal inertia; the torque / force the muscles put on it this substep. */
  readonly im: Float64Array; readonly ii: Float64Array; readonly tq: Float64Array; readonly fo: Float64Array;
  /** Per rig × joint: anchors (rig-specific, so a carried weapon can change its grip). */
  readonly aP: Float64Array; readonly aC: Float64Array;
  /** Per rig × joint: joint enabled (0 = broken, e.g. the support hand off the handguard). */
  readonly jOn: Uint8Array;
  /** Per rig × joint: positional compliance (0 = hard). */
  readonly jComp: Float64Array;
  /** Per rig × contact sphere: the ground plane under it this frame (height, slope x, slope z), the wall push and
   *  where it was found, and the depth it was pushed out of the ground last substep (contact detection). */
  readonly gH: Float64Array; readonly wall: Float64Array; readonly wref: Float64Array; readonly cLam: Float64Array;
  /** per contact: pushed out of a wall this substep */
  readonly wHit: Uint8Array;
  /** Per rig × contact sphere: enabled. */
  readonly cOn: Uint8Array;
  /**
   * Muscles, per rig × joint: target relative rotation (child in the parent's frame), stiffness Kp (N·m/rad), damping
   * Kd (N·m·s/rad), strength (max torque, N·m), and the torque it actually exerted last substep (world vector).
   * Solved implicitly as compliant XPBD drives (compliance 1/Kp, the multiplier capped at strength·h²), so stiff
   * muscles never blow up the integration.
   */
  readonly dT: Float64Array; readonly dKp: Float64Array; readonly dKd: Float64Array; readonly dMax: Float64Array; readonly dTau: Float64Array;
  /** Per rig: in use, sleeping (corpse at rest). */
  readonly live: Uint8Array; readonly asleep: Uint8Array;
  /** Per rig: frames at rest (sleep counter). */
  readonly still: Uint16Array;
  /** Per rig: contacts touching this frame (count per body). */
  readonly touch: Uint8Array;
  g = 9.81;
  mu = 0.9;
  stats = { substeps: 0, rigs: 0 };

  constructor(sk: Skeleton, cap: number) {
    this.sk = sk; this.cap = cap; this.nb = sk.nb; this.nj = sk.parent.length; this.nc = sk.cBody.length;
    const nB = cap * this.nb;
    this.x = new Float64Array(nB * 3); this.xp = new Float64Array(nB * 3);
    this.q = new Float64Array(nB * 4); this.qp = new Float64Array(nB * 4);
    this.v = new Float64Array(nB * 3); this.w = new Float64Array(nB * 3);
    this.im = new Float64Array(nB); this.ii = new Float64Array(nB * 3);
    this.tq = new Float64Array(nB * 3); this.fo = new Float64Array(nB * 3);
    this.aP = new Float64Array(cap * this.nj * 3); this.aC = new Float64Array(cap * this.nj * 3);
    this.jOn = new Uint8Array(cap * this.nj); this.jComp = new Float64Array(cap * this.nj);
    this.gH = new Float64Array(cap * this.nc * 3); this.wall = new Float64Array(cap * this.nc * 3); this.wref = new Float64Array(cap * this.nc * 3); this.cLam = new Float64Array(cap * this.nc); this.wHit = new Uint8Array(cap * this.nc);
    this.cOn = new Uint8Array(cap * this.nc);
    this.dT = new Float64Array(cap * this.nj * 4); this.dKp = new Float64Array(cap * this.nj); this.dKd = new Float64Array(cap * this.nj);
    this.dMax = new Float64Array(cap * this.nj); this.dTau = new Float64Array(cap * this.nj * 3);
    this.live = new Uint8Array(cap); this.asleep = new Uint8Array(cap); this.still = new Uint16Array(cap);
    this.touch = new Uint8Array(nB);
  }

  /** Resets rig r to the rest pose standing at (px, py, pz) facing yaw, at rest. */
  place(r: number, px: number, py: number, pz: number, yaw: number): void {
    const sk = this.sk, nb = this.nb;
    qyaw(yaw, _qa, 0);
    for (let b = 0; b < nb; b++) {
      const k = r * nb + b;
      qrot(_qa, 0, sk.rest[b * 3], sk.rest[b * 3 + 1], sk.rest[b * 3 + 2], _t, 0);
      this.x[k * 3] = this.xp[k * 3] = px + _t[0]; this.x[k * 3 + 1] = this.xp[k * 3 + 1] = py + _t[1]; this.x[k * 3 + 2] = this.xp[k * 3 + 2] = pz + _t[2];
      for (let a = 0; a < 4; a++) this.q[k * 4 + a] = this.qp[k * 4 + a] = _qa[a];
      for (let a = 0; a < 3; a++) { this.v[k * 3 + a] = 0; this.w[k * 3 + a] = 0; this.tq[k * 3 + a] = 0; this.fo[k * 3 + a] = 0; }
      const m = sk.mass[b];
      this.im[k] = m > 0 ? 1 / m : 0;
      for (let a = 0; a < 3; a++) this.ii[k * 3 + a] = sk.inertia[b * 3 + a] > 0 ? 1 / sk.inertia[b * 3 + a] : 0;
    }
    for (let j = 0; j < this.nj; j++) {
      const o = (r * this.nj + j) * 3;
      for (let a = 0; a < 3; a++) { this.aP[o + a] = sk.anchorP[j * 3 + a]; this.aC[o + a] = sk.anchorC[j * 3 + a]; }
      this.jOn[r * this.nj + j] = 1; this.jComp[r * this.nj + j] = 0;
      const d = r * this.nj + j;
      this.dT[d * 4] = this.dT[d * 4 + 1] = this.dT[d * 4 + 2] = 0; this.dT[d * 4 + 3] = 1;
      this.dKp[d] = this.dKd[d] = this.dMax[d] = 0; this.dTau[d * 3] = this.dTau[d * 3 + 1] = this.dTau[d * 3 + 2] = 0;
    }
    for (let c = 0; c < this.nc; c++) { this.cOn[r * this.nc + c] = 1; this.cLam[r * this.nc + c] = 0; }
    this.live[r] = 1; this.asleep[r] = 0; this.still[r] = 0;
  }

  /** Sets body b of rig r's mass and principal inertia (a weapon change). */
  setMass(r: number, b: number, m: number, ix: number, iy: number, iz: number): void {
    const k = r * this.nb + b;
    this.im[k] = m > 0 ? 1 / m : 0; this.ii[k * 3] = 1 / ix; this.ii[k * 3 + 1] = 1 / iy; this.ii[k * 3 + 2] = 1 / iz;
  }

  /** out = I_world⁻¹ · (x, y, z) for body k. */
  invI(k: number, x: number, y: number, z: number, out: Float64Array): void {
    const q = this.q, o = k * 4, ii = this.ii;
    qrot(q, o, x, y, z, _u, 0, true);
    _u[0] *= ii[k * 3]; _u[1] *= ii[k * 3 + 1]; _u[2] *= ii[k * 3 + 2];
    qrot(q, o, _u[0], _u[1], _u[2], out, 0);
  }

  /** Adds a world-space torque pair: +τ on body c, −τ on body p (a muscle between them). */
  torque(r: number, p: number, c: number, tx: number, ty: number, tz: number): void {
    const kc = (r * this.nb + c) * 3, kp = (r * this.nb + p) * 3, t = this.tq;
    t[kc] += tx; t[kc + 1] += ty; t[kc + 2] += tz;
    if (p >= 0) { t[kp] -= tx; t[kp + 1] -= ty; t[kp + 2] -= tz; }
  }

  /** Applies an impulse (N·s) at world point (px, py, pz) on body b of rig r. */
  impulse(r: number, b: number, px: number, py: number, pz: number, jx: number, jy: number, jz: number): void {
    const k = r * this.nb + b, im = this.im[k];
    this.v[k * 3] += jx * im; this.v[k * 3 + 1] += jy * im; this.v[k * 3 + 2] += jz * im;
    const rx = px - this.x[k * 3], ry = py - this.x[k * 3 + 1], rz = pz - this.x[k * 3 + 2];
    this.invI(k, ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx, _g);
    this.w[k * 3] += _g[0]; this.w[k * 3 + 1] += _g[1]; this.w[k * 3 + 2] += _g[2];
    this.asleep[r] = 0; this.still[r] = 0;
  }

  /** World position of a point given in body b's frame. */
  point(r: number, b: number, lx: number, ly: number, lz: number, out: Float64Array, oo = 0): void {
    const k = r * this.nb + b;
    qrot(this.q, k * 4, lx, ly, lz, out, oo);
    out[oo] += this.x[k * 3]; out[oo + 1] += this.x[k * 3 + 1]; out[oo + 2] += this.x[k * 3 + 2];
  }

  /** Velocity of a world point fixed to body k. */
  pointVel(k: number, px: number, py: number, pz: number, out: Float64Array): void {
    const rx = px - this.x[k * 3], ry = py - this.x[k * 3 + 1], rz = pz - this.x[k * 3 + 2];
    const wx = this.w[k * 3], wy = this.w[k * 3 + 1], wz = this.w[k * 3 + 2];
    out[0] = this.v[k * 3] + wy * rz - wz * ry; out[1] = this.v[k * 3 + 1] + wz * rx - wx * rz; out[2] = this.v[k * 3 + 2] + wx * ry - wy * rx;
  }

  /**
   * Per frame, before the substeps: the ground plane and wall push under every contact sphere of rig r.
   * (Bodies move centimetres per frame, so a local plane per sphere is exact enough and costs one query each.)
   */
  sense(r: number, ground: GroundFn, wall: WallFn | null): void {
    const sk = this.sk, nc = this.nc;
    for (let c = 0; c < nc; c++) {
      const o = r * nc + c;
      if (!this.cOn[o]) continue;
      const b = sk.cBody[c];
      this.point(r, b, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _t, 0);
      ground(_t[0], _t[2], _t[1], _g);
      // (store the plane as a height at this x, z and its slope)
      this.gH[o * 3] = _g[0] - _g[1] * _t[0] - _g[2] * _t[2]; this.gH[o * 3 + 1] = _g[1]; this.gH[o * 3 + 2] = _g[2];
      this.wref[o * 3] = _t[0]; this.wref[o * 3 + 1] = _t[1]; this.wref[o * 3 + 2] = _t[2];
      if (wall && wall(_t[0], _t[1], _t[2], sk.cRad[c], _u)) { this.wall[o * 3] = _u[0]; this.wall[o * 3 + 1] = _u[1]; this.wall[o * 3 + 2] = _u[2]; }
      else { this.wall[o * 3] = this.wall[o * 3 + 1] = this.wall[o * 3 + 2] = 0; }
    }
  }

  /**
   * One substep of rig r. `muscles` (the controller) is called first to fill the torques for this substep.
   */
  substep(r: number, h: number): void {
    const nb = this.nb, x = this.x, xp = this.xp, q = this.q, qp = this.qp, v = this.v, w = this.w, im = this.im;
    const g = this.g, tq = this.tq, fo = this.fo;
    // Predict.
    for (let b = 0; b < nb; b++) {
      const k = r * nb + b, k3 = k * 3, k4 = k * 4;
      if (im[k] === 0) continue;
      v[k3] += fo[k3] * im[k] * h; v[k3 + 1] += (fo[k3 + 1] * im[k] - g) * h; v[k3 + 2] += fo[k3 + 2] * im[k] * h;
      this.invI(k, tq[k3], tq[k3 + 1], tq[k3 + 2], _g);
      w[k3] += _g[0] * h; w[k3 + 1] += _g[1] * h; w[k3 + 2] += _g[2] * h;
      xp[k3] = x[k3]; xp[k3 + 1] = x[k3 + 1]; xp[k3 + 2] = x[k3 + 2];
      qp[k4] = q[k4]; qp[k4 + 1] = q[k4 + 1]; qp[k4 + 2] = q[k4 + 2]; qp[k4 + 3] = q[k4 + 3];
      x[k3] += v[k3] * h; x[k3 + 1] += v[k3 + 1] * h; x[k3 + 2] += v[k3 + 2] * h;
      this.spin(k, w[k3] * h, w[k3 + 1] * h, w[k3 + 2] * h);
    }
    // Constraints: muscles (soft), joints (positions, then limits), contacts.
    this.solveDrives(r, h);
    this.solveJoints(r, h);
    this.solveLimits(r);
    this.solveJoints(r, h);
    this.solveContacts(r);
    // Velocities from the corrected positions.
    for (let b = 0; b < nb; b++) {
      const k = r * nb + b, k3 = k * 3, k4 = k * 4;
      if (im[k] === 0) continue;
      v[k3] = (x[k3] - xp[k3]) / h; v[k3 + 1] = (x[k3 + 1] - xp[k3 + 1]) / h; v[k3 + 2] = (x[k3 + 2] - xp[k3 + 2]) / h;
      qmulConj(q, k4, qp, k4, _qa, 0);
      const s = _qa[3] < 0 ? -2 / h : 2 / h;
      w[k3] = _qa[0] * s; w[k3 + 1] = _qa[1] * s; w[k3 + 2] = _qa[2] * s;
    }
    this.velocityPass(r, h);
    this.damp(r, h);
    for (let b = 0; b < nb; b++) { const k3 = (r * nb + b) * 3; tq[k3] = tq[k3 + 1] = tq[k3 + 2] = 0; fo[k3] = fo[k3 + 1] = fo[k3 + 2] = 0; }
  }

  /** Muscles as compliant rotational drives toward their targets, each capped at its strength. */
  private solveDrives(r: number, h: number): void {
    const sk = this.sk, nb = this.nb, nj = this.nj, q = this.q;
    for (let j = 0; j < nj; j++) {
      const d = r * nj + j, kp = this.dKp[d];
      this.dTau[d * 3] = this.dTau[d * 3 + 1] = this.dTau[d * 3 + 2] = 0;
      if (kp <= 0 || !this.jOn[d]) continue;
      const ka = r * nb + sk.parent[j], kb = r * nb + sk.child[j];
      qmul(q, ka * 4, this.dT, d * 4, _qa, 0);       // where the child should be (world)
      qmulConj(_qa, 0, q, kb * 4, _qb, 0);          // the rotation taking it there
      qlog(_qb, 0, _t, 0);
      const th = Math.sqrt(_t[0] * _t[0] + _t[1] * _t[1] + _t[2] * _t[2]);
      if (th < 1e-7) continue;
      const nx = _t[0] / th, ny = _t[1] / th, nz = _t[2] / th;
      this.invI(ka, nx, ny, nz, _g); let w = nx * _g[0] + ny * _g[1] + nz * _g[2];
      this.invI(kb, nx, ny, nz, _g); w += nx * _g[0] + ny * _g[1] + nz * _g[2];
      let lam = th / (w + 1 / (kp * h * h));
      const cap = this.dMax[d] * h * h;
      if (lam > cap) lam = cap;
      this.invI(ka, nx * lam, ny * lam, nz * lam, _g); this.spin(ka, -_g[0], -_g[1], -_g[2]);
      this.invI(kb, nx * lam, ny * lam, nz * lam, _g); this.spin(kb, _g[0], _g[1], _g[2]);
      const tau = lam / (h * h);
      this.dTau[d * 3] = nx * tau; this.dTau[d * 3 + 1] = ny * tau; this.dTau[d * 3 + 2] = nz * tau;
    }
  }

  /** Muscle damping: an implicit damper on each joint's relative spin (part of the same strength budget). */
  private damp(r: number, h: number): void {
    const sk = this.sk, nb = this.nb, nj = this.nj, w = this.w;
    for (let j = 0; j < nj; j++) {
      const d = r * nj + j, kd = this.dKd[d];
      if (kd <= 0 || !this.jOn[d]) continue;
      const ka = r * nb + sk.parent[j], kb = r * nb + sk.child[j];
      const rx = w[kb * 3] - w[ka * 3], ry = w[kb * 3 + 1] - w[ka * 3 + 1], rz = w[kb * 3 + 2] - w[ka * 3 + 2];
      const rl = Math.sqrt(rx * rx + ry * ry + rz * rz);
      if (rl < 1e-6) continue;
      const nx = rx / rl, ny = ry / rl, nz = rz / rl;
      this.invI(ka, nx, ny, nz, _g); let wg = nx * _g[0] + ny * _g[1] + nz * _g[2];
      this.invI(kb, nx, ny, nz, _g); wg += nx * _g[0] + ny * _g[1] + nz * _g[2];
      let p = kd * rl * h / (1 + kd * h * wg);
      const cap = this.dMax[d] * h;
      if (p > cap) p = cap;
      this.invI(ka, nx * p, ny * p, nz * p, _g); w[ka * 3] += _g[0]; w[ka * 3 + 1] += _g[1]; w[ka * 3 + 2] += _g[2];
      this.invI(kb, nx * p, ny * p, nz * p, _g); w[kb * 3] -= _g[0]; w[kb * 3 + 1] -= _g[1]; w[kb * 3 + 2] -= _g[2];
    }
  }

  /** q_k += ½ [δ, 0] ⊗ q_k, normalized. */
  private spin(k: number, dx: number, dy: number, dz: number): void {
    const q = this.q, o = k * 4, qx = q[o], qy = q[o + 1], qz = q[o + 2], qw = q[o + 3];
    let nx = qx + 0.5 * (dx * qw + dy * qz - dz * qy), ny = qy + 0.5 * (dy * qw + dz * qx - dx * qz);
    let nz = qz + 0.5 * (dz * qw + dx * qy - dy * qx), nw = qw + 0.5 * (-dx * qx - dy * qy - dz * qz);
    const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
    q[o] = nx * l; q[o + 1] = ny * l; q[o + 2] = nz * l; q[o + 3] = nw * l;
  }

  /**
   * Positional correction closing world points pa (body ka, offset ra) and pb (body kb, offset rb); kb < 0 = the
   * static world. `comp` compliance (m/N); returns the impulse magnitude.
   */
  private posFix(ka: number, kb: number, rax: number, ray: number, raz: number, rbx: number, rby: number, rbz: number,
    dx: number, dy: number, dz: number, comp: number, h: number): number {
    const c = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (c < 1e-9) return 0;
    const nx = dx / c, ny = dy / c, nz = dz / c;
    // generalized inverse masses
    let wa = 0, wb = 0;
    let ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0;
    if (ka >= 0 && this.im[ka] > 0) {
      ax = ray * nz - raz * ny; ay = raz * nx - rax * nz; az = rax * ny - ray * nx;
      this.invI(ka, ax, ay, az, _g);
      wa = this.im[ka] + ax * _g[0] + ay * _g[1] + az * _g[2];
    }
    if (kb >= 0 && this.im[kb] > 0) {
      bx = rby * nz - rbz * ny; by = rbz * nx - rbx * nz; bz = rbx * ny - rby * nx;
      this.invI(kb, bx, by, bz, _g);
      wb = this.im[kb] + bx * _g[0] + by * _g[1] + bz * _g[2];
    }
    const lam = c / (wa + wb + comp / (h * h));
    const px = nx * lam, py = ny * lam, pz = nz * lam;
    // d = pa − pb: a moves by −P, b by +P.
    if (wa > 0) {
      const k3 = ka * 3, m = this.im[ka];
      this.x[k3] -= px * m; this.x[k3 + 1] -= py * m; this.x[k3 + 2] -= pz * m;
      this.invI(ka, ray * pz - raz * py, raz * px - rax * pz, rax * py - ray * px, _g);
      this.spin(ka, -_g[0], -_g[1], -_g[2]);
    }
    if (wb > 0) {
      const k3 = kb * 3, m = this.im[kb];
      this.x[k3] += px * m; this.x[k3 + 1] += py * m; this.x[k3 + 2] += pz * m;
      this.invI(kb, rby * pz - rbz * py, rbz * px - rbx * pz, rbx * py - rby * px, _g);
      this.spin(kb, _g[0], _g[1], _g[2]);
    }
    return lam;
  }

  /** Rotational correction: turns body kb relative to ka by the rotation vector (ex, ey, ez). */
  private rotFix(ka: number, kb: number, ex: number, ey: number, ez: number): void {
    const th = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (th < 1e-9) return;
    const nx = ex / th, ny = ey / th, nz = ez / th;
    let wa = 0, wb = 0;
    if (ka >= 0 && this.im[ka] > 0) { this.invI(ka, nx, ny, nz, _g); wa = nx * _g[0] + ny * _g[1] + nz * _g[2]; }
    if (kb >= 0 && this.im[kb] > 0) { this.invI(kb, nx, ny, nz, _g); wb = nx * _g[0] + ny * _g[1] + nz * _g[2]; }
    if (wa + wb <= 0) return;
    const lam = th / (wa + wb);
    if (wa > 0) { this.invI(ka, nx * lam, ny * lam, nz * lam, _g); this.spin(ka, -_g[0], -_g[1], -_g[2]); }
    if (wb > 0) { this.invI(kb, nx * lam, ny * lam, nz * lam, _g); this.spin(kb, _g[0], _g[1], _g[2]); }
  }

  private solveJoints(r: number, h: number): void {
    const sk = this.sk, nb = this.nb, nj = this.nj, q = this.q, x = this.x;
    for (let j = 0; j < nj; j++) {
      if (!this.jOn[r * nj + j]) continue;
      const ka = r * nb + sk.parent[j], kb = r * nb + sk.child[j], o = (r * nj + j) * 3;
      qrot(q, ka * 4, this.aP[o], this.aP[o + 1], this.aP[o + 2], _t, 0);
      qrot(q, kb * 4, this.aC[o], this.aC[o + 1], this.aC[o + 2], _u, 0);
      const dx = x[ka * 3] + _t[0] - x[kb * 3] - _u[0], dy = x[ka * 3 + 1] + _t[1] - x[kb * 3 + 1] - _u[1], dz = x[ka * 3 + 2] + _t[2] - x[kb * 3 + 2] - _u[2];
      this.posFix(ka, kb, _t[0], _t[1], _t[2], _u[0], _u[1], _u[2], dx, dy, dz, this.jComp[r * nj + j], h);
    }
  }

  /** Swing-twist limits of every joint (child relative to parent, about the child's bone axis y). */
  private solveLimits(r: number): void {
    const sk = this.sk, nb = this.nb, nj = this.nj, q = this.q, L = sk.limits;
    for (let j = 0; j < nj; j++) {
      if (!this.jOn[r * nj + j]) continue;
      const lo = j * 6;
      if (L[lo] === -9) continue; // free (weld handled by its own constraint)
      const ka = r * nb + sk.parent[j], kb = r * nb + sk.child[j];
      qconjMul(q, ka * 4, q, kb * 4, _qa, 0); // relative
      if (_qa[3] < 0) { _qa[0] = -_qa[0]; _qa[1] = -_qa[1]; _qa[2] = -_qa[2]; _qa[3] = -_qa[3]; }
      // twist about y, swing the rest
      const tl = Math.hypot(_qa[1], _qa[3]) || 1;
      let ty = _qa[1] / tl, tw = _qa[3] / tl;
      // swing = rel ⊗ conj(twist)
      _qb[0] = 0; _qb[1] = ty; _qb[2] = 0; _qb[3] = tw;
      qmulConj(_qa, 0, _qb, 0, _qc, 0);
      qlog(_qc, 0, _t, 0);
      let tAng = 2 * Math.atan2(ty, tw);
      if (tAng > Math.PI) tAng -= 2 * Math.PI; else if (tAng < -Math.PI) tAng += 2 * Math.PI;
      const sx = _t[0], sz = _t[2];
      const cx = sx < L[lo] ? L[lo] : sx > L[lo + 1] ? L[lo + 1] : sx;
      const cz = sz < L[lo + 2] ? L[lo + 2] : sz > L[lo + 3] ? L[lo + 3] : sz;
      const ct = tAng < L[lo + 4] ? L[lo + 4] : tAng > L[lo + 5] ? L[lo + 5] : tAng;
      if (cx === sx && cz === sz && ct === tAng) continue;
      // the clamped relative rotation, in world: q_a ⊗ swing_c ⊗ twist_c
      qexp(cx, 0, cz, _qb, 0);
      _qc[0] = 0; _qc[1] = Math.sin(ct / 2); _qc[2] = 0; _qc[3] = Math.cos(ct / 2);
      qmul(_qb, 0, _qc, 0, _qd, 0);
      qmul(q, ka * 4, _qd, 0, _qb, 0);
      qmulConj(_qb, 0, q, kb * 4, _qc, 0); // world rotation taking b onto its clamped orientation
      qlog(_qc, 0, _t, 0);
      this.rotFix(ka, kb, _t[0], _t[1], _t[2]);
    }
  }

  private solveContacts(r: number): void {
    const sk = this.sk, nb = this.nb, nc = this.nc, x = this.x, xp = this.xp, q = this.q, qp = this.qp;
    for (let c = 0; c < nc; c++) {
      const o = r * nc + c;
      this.cLam[o] = 0;
      if (!this.cOn[o]) continue;
      const k = r * nb + sk.cBody[c], rad = sk.cRad[c];
      if (this.im[k] === 0) continue;
      qrot(q, k * 4, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _t, 0);
      const px = x[k * 3] + _t[0], py = x[k * 3 + 1] + _t[1], pz = x[k * 3 + 2] + _t[2];
      // Ground plane: y = H + gx·x + gz·z; normal (−gx, 1, −gz).
      const gx = this.gH[o * 3 + 1], gz = this.gH[o * 3 + 2];
      const hgt = this.gH[o * 3] + gx * px + gz * pz;
      const nl = 1 / Math.sqrt(gx * gx + 1 + gz * gz), nx = -gx * nl, ny = nl, nz = -gz * nl;
      const pen = (hgt - (py - rad)) * nl;
      if (pen > 0) {
        // contact point on the sphere's surface
        const rx = _t[0] - nx * rad, ry = _t[1] - ny * rad, rz = _t[2] - nz * rad;
        this.posFix(-1, k, 0, 0, 0, rx, ry, rz, nx * pen, ny * pen, nz * pen, 0, 1);
        // (the correction depth: pen / h is the normal velocity change, which bounds the friction)
        this.cLam[o] = pen;
        this.touch[k] = 1;
        // static friction: undo the tangential slide of the contact point this substep while it is within the cone
        qrot(qp, k * 4, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _u, 0);
        qrot(q, k * 4, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _t, 0);
        const ddx = x[k * 3] + _t[0] - xp[k * 3] - _u[0], ddy = x[k * 3 + 1] + _t[1] - xp[k * 3 + 1] - _u[1], ddz = x[k * 3 + 2] + _t[2] - xp[k * 3 + 2] - _u[2];
        const dn = ddx * nx + ddy * ny + ddz * nz;
        const tx = ddx - dn * nx, ty = ddy - dn * ny, tz = ddz - dn * nz, tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
        if (tl > 1e-9 && tl < this.mu * pen) this.posFix(-1, k, 0, 0, 0, _t[0] - nx * rad, _t[1] - ny * rad, _t[2] - nz * rad, -tx, -ty, -tz, 0, 1);
      }
      // Walls: the push found this frame, as a plane through the pushed-out point.
      const wx = this.wall[o * 3], wy = this.wall[o * 3 + 1], wz = this.wall[o * 3 + 2], wl = Math.sqrt(wx * wx + wy * wy + wz * wz);
      this.wHit[o] = 0;
      if (wl > 1e-6) {
        qrot(q, k * 4, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _t, 0);
        const ux = wx / wl, uy = wy / wl, uz = wz / wl;
        // how far the sphere has moved back out along the push since the query (the frame's first position)
        const pen2 = wl - ((x[k * 3] + _t[0] - this.wallRef(o, 0)) * ux + (x[k * 3 + 1] + _t[1] - this.wallRef(o, 1)) * uy + (x[k * 3 + 2] + _t[2] - this.wallRef(o, 2)) * uz);
        if (pen2 > 0) { this.posFix(-1, k, 0, 0, 0, _t[0], _t[1], _t[2], ux * pen2, uy * pen2, uz * pen2, 0, 1); this.touch[k] = 1; this.wHit[o] = 1; }
      }
    }
  }
  /** (walls: the sphere centre at query time) */
  private wallRef(o: number, a: number): number { return this.wref[o * 3 + a]; }

  /** Dynamic friction and no bounce, on the contacts that carried load this substep. */
  private velocityPass(r: number, h: number): void {
    const sk = this.sk, nb = this.nb, nc = this.nc, x = this.x, q = this.q, v = this.v, w = this.w;
    // walls: the push-out is not a bounce either (restitution 0 along the push; no wall friction)
    for (let c = 0; c < nc; c++) {
      const o = r * nc + c;
      if (!this.wHit[o]) continue;
      const k = r * nb + sk.cBody[c];
      const wx = this.wall[o * 3], wy = this.wall[o * 3 + 1], wz = this.wall[o * 3 + 2], wl = Math.sqrt(wx * wx + wy * wy + wz * wz);
      if (wl < 1e-6) continue;
      const ux = wx / wl, uy = wy / wl, uz = wz / wl;
      qrot(q, k * 4, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _t, 0);
      const rx = _t[0], ry = _t[1], rz = _t[2];
      this.pointVel(k, x[k * 3] + rx, x[k * 3 + 1] + ry, x[k * 3 + 2] + rz, _u);
      const vn = _u[0] * ux + _u[1] * uy + _u[2] * uz;
      if (vn <= 0) continue;
      // impulse −vn along the push at the sphere centre
      const ax = -(ry * uz - rz * uy), ay = -(rz * ux - rx * uz), az = -(rx * uy - ry * ux);
      this.invI(k, ax, ay, az, _g);
      const wgen = this.im[k] + ax * _g[0] + ay * _g[1] + az * _g[2], p = vn / wgen;
      v[k * 3] -= ux * p * this.im[k]; v[k * 3 + 1] -= uy * p * this.im[k]; v[k * 3 + 2] -= uz * p * this.im[k];
      w[k * 3] += _g[0] * p; w[k * 3 + 1] += _g[1] * p; w[k * 3 + 2] += _g[2] * p;
    }
    for (let c = 0; c < nc; c++) {
      const o = r * nc + c, lam = this.cLam[o];
      if (lam <= 0) continue;
      const k = r * nb + sk.cBody[c], rad = sk.cRad[c];
      const gx = this.gH[o * 3 + 1], gz = this.gH[o * 3 + 2], nl = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      const nx = -gx * nl, ny = nl, nz = -gz * nl;
      qrot(q, k * 4, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _t, 0);
      const rx = _t[0] - nx * rad, ry = _t[1] - ny * rad, rz = _t[2] - nz * rad;
      this.pointVel(k, x[k * 3] + rx, x[k * 3 + 1] + ry, x[k * 3 + 2] + rz, _u);
      const vn = _u[0] * nx + _u[1] * ny + _u[2] * nz;
      const tx = _u[0] - vn * nx, ty = _u[1] - vn * ny, tz = _u[2] - vn * nz, vt = Math.sqrt(tx * tx + ty * ty + tz * tz);
      // desired change: no normal velocity at all (no bounce: the push-out of this substep must not become a
      // separating speed — restitution 0, Müller 2020 eq. 34) and the slide slowed by μ·(normal impulse)
      let dvx = -vn * nx, dvy = -vn * ny, dvz = -vn * nz;
      if (vt > 1e-6) {
        const d = Math.min(this.mu * lam / h, vt);
        dvx -= tx / vt * d; dvy -= ty / vt * d; dvz -= tz / vt * d;
      }
      const dl = Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz);
      if (dl < 1e-9) continue;
      const ux = dvx / dl, uy = dvy / dl, uz = dvz / dl;
      const ax = ry * uz - rz * uy, ay = rz * ux - rx * uz, az = rx * uy - ry * ux;
      this.invI(k, ax, ay, az, _g);
      const wgen = this.im[k] + ax * _g[0] + ay * _g[1] + az * _g[2];
      const p = dl / wgen;
      v[k * 3] += ux * p * this.im[k]; v[k * 3 + 1] += uy * p * this.im[k]; v[k * 3 + 2] += uz * p * this.im[k];
      w[k * 3] += _g[0] * p; w[k * 3 + 1] += _g[1] * p; w[k * 3 + 2] += _g[2] * p;
    }
  }
}
