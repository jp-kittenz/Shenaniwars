/**
 * First-person weapon handling: the gun and the arms as physical things in the world, not a picture glued to the
 * camera.
 *
 *  - Inertia. The gun is a mass on a spring-damper hanging from the hands. When the view turns, the gun keeps its
 *    world orientation for a moment and the hands haul it round (it trails, overshoots a little and settles); it
 *    cants into the turn. Moving, stopping, jumping and landing shove it the same way. Heavier weapons (kg from
 *    recoil-solver's table) are slower and swing further; aiming down the sights braces it (stiffer, less travel).
 *    Shots kick it up and back and it springs home.
 *  - Collision. The barrel is swept from the eye along where it actually points (lag included) against the world,
 *    the terrain and vehicles. Pushed into a wall the gun tucks back and up; swung into one it bounces off. A gun
 *    jammed against something does not fire.
 *  - Loose arms. Each elbow is a Verlet particle in world space between a shoulder and a hand that stay on the grip:
 *    it hangs under gravity, swings with the turns and is pulled softly toward the natural (IK) elbow, so the arms
 *    move like arms — loose, but never out of their sockets.
 *  - Smooth motion. A gait loop (figure of eight, longer and lower when sprinting), breathing, and eased stance
 *    blends ride on top, so the hand-authored hold poses and reloads keep playing smoothly.
 *  - Subtle aim assist. A little look friction while the crosshair is on an enemy, a gentle pull toward him while
 *    you are already turning or moving (never when the stick is still), and shots within ~1.2° of his centre of mass
 *    bent toward it.
 *
 * View-local frame (the view model's): +x the left, +y up, +z forward. Angles: yaw + to the left, pitch + up.
 * No allocation per frame.
 */
import { RecoilStats } from './recoil-solver.ts';

const TAU = Math.PI * 2;
const angleTo = (from: number, to: number): number => { let d = (to - from) % TAU; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; return d; };
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** Travel limits of the gun relative to the view (rad, m). */
const MAX_YAW = 0.2, MAX_PITCH = 0.15, MAX_ROLL = 0.3, MAX_POS = 0.06;
/** Aim assist: cone (rad) hip / ADS, range (m), the shot-alignment cone. */
export const ASSIST_CONE = 0.06, ASSIST_CONE_ADS = 0.08, ASSIST_RANGE = 150, ASSIST_SHOT = 0.021;

export class WeaponHandling {
  /** Gun angular offset from the view (rad) and its rate. */
  yaw = 0; pitch = 0; roll = 0; vYaw = 0; vPitch = 0; vRoll = 0;
  /** Gun positional offset (m, view-local) and its rate. */
  x = 0; y = 0; z = 0; vx = 0; vy = 0; vz = 0;
  /** 0..1 how far the gun is tucked back against an obstacle. */
  tuck = 0;
  /** Eased stance blends and loops. */
  sprintT = 0; gait = 0; breath = 0; bobX = 0; bobY = 0; breathPitch = 0;
  /** Weapon mass (kg). */
  kg = 3.5;
  /** Look-rate multiplier from the aim assist (1 off target). */
  friction = 1;
  /** Arm strength 0..1 (soreness wears it down: the hands haul the gun back onto the aim more slowly). */
  strength = 1;
  /** Tremor state (low-passed noise driving the gun, rad/s). */
  /** Tremor (low-passed noise, rad/s): read by the gun body as torque. */
  trY = 0; trP = 0; private trSeed = 1;
  /** Elbow particles, world space: per arm x, y, z, previous x, y, z. */
  readonly elbow = new Float64Array(12);
  private readonly elbowLive = [false, false];
  private lastYaw = NaN; private lastPitch = 0; private lastVx = 0; private lastVy = 0; private lastVz = 0;
  readonly stats = { bumps: 0, tuckedFrames: 0, blockedShots: 0, assistFrames: 0, pulls: 0, aligned: 0 };

  /** The weapon in hand (its mass sets the spring). */
  setWeapon(id: string): void {
    const st = RecoilStats[id];
    this.kg = st ? Math.max(1.5, st[2]) : 3.5;
  }

  /** Forget the motion history (respawn, getting out of a vehicle, teleport). */
  reset(): void {
    this.yaw = this.pitch = this.roll = this.vYaw = this.vPitch = this.vRoll = 0;
    this.x = this.y = this.z = this.vx = this.vy = this.vz = 0;
    this.tuck = 0; this.friction = 1; this.lastYaw = NaN;
    this.resetArms();
  }
  resetArms(): void { this.elbowLive[0] = this.elbowLive[1] = false; }

  /**
   * One frame. `yaw`, `pitch` the view (rad); (wvx, wvy, wvz) the soldier's world velocity; `speed` horizontal m/s;
   * `ads` 0..1; `sprint` true while sprinting.
   */
  step(dt: number, yaw: number, pitch: number, wvx: number, wvy: number, wvz: number, speed: number, grounded: boolean, ads: number, sprint: boolean): void {
    if (dt <= 0) return;
    dt = Math.min(dt, 1 / 20);
    if (Number.isNaN(this.lastYaw)) { this.lastYaw = yaw; this.lastPitch = pitch; this.lastVx = wvx; this.lastVy = wvy; this.lastVz = wvz; }
    const m = Math.sqrt(this.kg / 3.5);
    // Inertia: the gun holds its world orientation while the frame turns under it (a braced, aimed gun follows more).
    const dYaw = angleTo(this.lastYaw, yaw), dPitch = pitch - this.lastPitch;
    const follow = 0.35 * ads;
    this.yaw -= dYaw * (1 - follow); this.pitch -= dPitch * (1 - follow);
    const turnRate = dYaw / dt;
    // Spring-damper back onto the hold: ~3 Hz for a 3.5 kg rifle at the hip, slower when heavier, stiffer aimed.
    const w = TAU * (3.0 + 1.8 * ads) / m * (0.55 + 0.45 * this.strength), k = w * w, c = 2 * 0.5 * w;
    this.vYaw += (-k * this.yaw - c * this.vYaw) * dt; this.yaw += this.vYaw * dt;
    this.vPitch += (-k * this.pitch - c * this.vPitch) * dt; this.pitch += this.vPitch * dt;
    const rollT = clamp(-turnRate * 0.03, -MAX_ROLL, MAX_ROLL) * (1 - 0.7 * ads);
    this.vRoll += (k * (rollT - this.roll) - c * this.vRoll) * dt; this.roll += this.vRoll * dt;
    if (this.yaw > MAX_YAW) { this.yaw = MAX_YAW; if (this.vYaw > 0) this.vYaw = 0; } else if (this.yaw < -MAX_YAW) { this.yaw = -MAX_YAW; if (this.vYaw < 0) this.vYaw = 0; }
    if (this.pitch > MAX_PITCH) { this.pitch = MAX_PITCH; if (this.vPitch > 0) this.vPitch = 0; } else if (this.pitch < -MAX_PITCH) { this.pitch = -MAX_PITCH; if (this.vPitch < 0) this.vPitch = 0; }
    // Body acceleration (view-local) shoves the gun the other way. (A respawn / teleport jump, > 400 m/s², is ignored.)
    const ax = (wvx - this.lastVx) / dt, ay = (wvy - this.lastVy) / dt, az = (wvz - this.lastVz) / dt;
    if (ax * ax + ay * ay + az * az < 400 * 400) {
      const sy = Math.sin(yaw), cy = Math.cos(yaw);
      const aF = ax * sy + az * cy, aL = ax * cy - az * sy;
      const g = 0.0011 * m * (1 - 0.6 * ads);
      this.vz -= aF * g; this.vx -= aL * g; this.vy -= clamp(ay, -40, 40) * g * 0.8;
      this.vYaw -= aL * g * 0.4; // a sidestep swings the muzzle a little too
    }
    const wp = TAU * 2.4 / m, kp = wp * wp, cp = 2 * 0.6 * wp;
    this.vx += (-kp * this.x - cp * this.vx) * dt; this.x = clamp(this.x + this.vx * dt, -MAX_POS, MAX_POS);
    this.vy += (-kp * this.y - cp * this.vy) * dt; this.y = clamp(this.y + this.vy * dt, -MAX_POS, MAX_POS);
    this.vz += (-kp * this.z - cp * this.vz) * dt; this.z = clamp(this.z + this.vz * dt, -MAX_POS, MAX_POS);
    // Gait (a figure of eight per stride pair, longer and lower sprinting) and breathing, eased in and out.
    this.sprintT += ((sprint ? 1 : 0) - this.sprintT) * (1 - Math.exp(-6 * dt));
    if (grounded) this.gait += speed * dt * (1.3 - 0.2 * this.sprintT);
    const amp = Math.min(1, speed / 4) * (1 - 0.85 * ads) * (grounded ? 1 : 0.3);
    this.bobX += (Math.sin(this.gait) * 0.011 * amp * (1 + 0.8 * this.sprintT) - this.bobX) * Math.min(1, dt * 12);
    this.bobY += (-Math.abs(Math.cos(this.gait)) * 0.013 * amp * (1 + this.sprintT) - this.bobY) * Math.min(1, dt * 12);
    this.breath += dt * (1.6 + 1.4 * this.sprintT);
    this.breathPitch = Math.sin(this.breath) * 0.006 * (1 - 0.6 * ads);
    this.lastYaw = yaw; this.lastPitch = pitch; this.lastVx = wvx; this.lastVy = wvy; this.lastVz = wvz;
  }

  /**
   * Arm tremor: tired or strained arms shake the gun (amp: rad/s of low-passed noise; 0 = steady hands).
   */
  tremor(dt: number, amp: number): void {
    if (dt <= 0) return;
    const k = 1 - Math.exp(-dt * 14);
    this.trSeed = (Math.imul(this.trSeed, 1103515245) + 12345) & 0x7fffffff;
    const r1 = this.trSeed / 0x7fffffff - 0.5;
    this.trSeed = (Math.imul(this.trSeed, 1103515245) + 12345) & 0x7fffffff;
    const r2 = this.trSeed / 0x7fffffff - 0.5;
    this.trY += (r1 * 2 * amp - this.trY) * k; this.trP += (r2 * 2 * amp - this.trP) * k;
    this.vYaw += this.trY * dt * 30; this.vPitch += this.trP * dt * 30;
  }

  /** A shot: the gun jumps up and back (scaled by recoil strength, less for a heavy gun) and springs home. */
  fired(strength: number, r: number): void {
    const m = Math.sqrt(this.kg / 3.5);
    this.vPitch += 1.5 * strength / m;
    this.vYaw += (r - 0.5) * 0.7 * strength / m;
    this.vz -= 0.3 * strength / m;
  }

  /**
   * The barrel sweep: `toi` how far from the eye the barrel line meets something, `reach` how far the muzzle is.
   * Tucks the gun back; a swing that drives it into something bounces it off.
   */
  collide(dt: number, toi: number, reach: number): void {
    const target = clamp((reach - toi) / (reach * 0.7), 0, 1);
    if (target > this.tuck + 0.15 && Math.abs(this.vYaw) + Math.abs(this.vPitch) > 0.8) {
      this.vYaw *= -0.35; this.vPitch *= -0.35; this.stats.bumps++;
    }
    this.tuck += (target - this.tuck) * (1 - Math.exp(-(target > this.tuck ? 22 : 7) * dt));
    if (this.tuck > 0.05) this.stats.tuckedFrames++;
  }

  /** The gun is jammed against something: it cannot be brought to bear. */
  blocked(): boolean { return this.tuck > 0.6; }

  /**
   * One loose elbow (arm 0 left, 1 right), world space: shoulder S, hand H, the natural IK elbow P, bone lengths.
   * Writes the elbow into out[0..2].
   */
  elbowStep(arm: number, sx: number, sy: number, sz: number, hx: number, hy: number, hz: number, px: number, py: number, pz: number,
    upper: number, fore: number, dt: number, out: Float64Array | number[]): void {
    const E = this.elbow, o = arm * 6;
    const jx = E[o] - px, jy = E[o + 1] - py, jz = E[o + 2] - pz;
    if (this.elbowLive[arm] && jx * jx + jy * jy + jz * jz > 1) this.elbowLive[arm] = false; // teleported
    if (!this.elbowLive[arm]) { E[o] = E[o + 3] = px; E[o + 1] = E[o + 4] = py; E[o + 2] = E[o + 5] = pz; this.elbowLive[arm] = true; }
    dt = Math.min(dt, 1 / 30);
    // Verlet: carry on, damped, under gravity; then a soft pull toward the natural elbow (muscle tone).
    let x = E[o], y = E[o + 1], z = E[o + 2];
    const nx = x + (x - E[o + 3]) * 0.86, ny = y + (y - E[o + 4]) * 0.86 - 9.81 * dt * dt * 0.6, nz = z + (z - E[o + 5]) * 0.86;
    E[o + 3] = x; E[o + 4] = y; E[o + 5] = z;
    const tone = 1 - Math.exp(-16 * dt);
    x = nx + (px - nx) * tone; y = ny + (py - ny) * tone; z = nz + (pz - nz) * tone;
    // Bones keep their lengths: the shoulder and the hand (on the grip) are fixed, the elbow gives.
    for (let it = 0; it < 4; it++) {
      let dx = x - sx, dy = y - sy, dz = z - sz, d = Math.hypot(dx, dy, dz) || 1e-6, f = upper / d;
      x = sx + dx * f; y = sy + dy * f; z = sz + dz * f;
      dx = x - hx; dy = y - hy; dz = z - hz; d = Math.hypot(dx, dy, dz) || 1e-6; f = fore / d;
      x = hx + dx * f; y = hy + dy * f; z = hz + dz * f;
    }
    E[o] = x; E[o + 1] = y; E[o + 2] = z;
    out[0] = x; out[1] = y; out[2] = z;
  }
}

/**
 * Aim assist target: the enemy soldier whose centre of mass is nearest the line (ex, ey, ez) + t·(fx, fy, fz) by
 * angle, within `cone` (rad) and `range` (m). Writes his chest point and the angle into out[0..3]; returns his index
 * or −1. (Line of sight is the caller's.)
 */
export function assistPick(ex: number, ey: number, ez: number, fx: number, fy: number, fz: number, soldiers: any[], team: number,
  cone: number, range: number, out: Float64Array | number[]): number {
  let best = -1, bestA = cone;
  const cosCone = Math.cos(cone), r2 = range * range;
  for (let i = 0; i < soldiers.length; i++) {
    const s = soldiers[i];
    if (!s.alive || s.team === team || s.downed || s.pow || s.vehicle) continue;
    const cy = s.pos.y + (s.stance === 2 ? 0.3 : s.stance === 1 ? 0.85 : 1.2);
    const dx = s.pos.x - ex, dy = cy - ey, dz = s.pos.z - ez, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > r2 || d2 < 1) continue;
    const d = Math.sqrt(d2), c = (dx * fx + dy * fy + dz * fz) / d;
    if (c < cosCone) continue;
    // Angle, with near targets favoured a little (they are the threat).
    const a = Math.acos(Math.min(1, c)) * (0.85 + 0.15 * d / range);
    if (a < bestA) { bestA = a; best = i; out[0] = s.pos.x; out[1] = cy; out[2] = s.pos.z; out[3] = Math.acos(Math.min(1, c)); }
  }
  return best;
}
