import { settle } from '../core/shape.ts';
/**
 * Procedural walking with a gun (first person). Not a canned bob loop: the torso's motion is worked out each frame from
 * how the soldier is actually moving, and every step is a little different.
 *
 *  - Cadence follows speed (about 1.8 steps/s walking, 2.6 running, 3 sprinting); each step is half a stride cycle.
 *  - The torso rises over the standing leg and drops at heel strike (twice a stride), sways toward the standing foot
 *    (once a stride), twists against the legs and rocks its shoulders.
 *  - Direction of travel against the aim changes the walk: forward is a twist and a nod, strafing a lateral lurch
 *    and a shoulder rock (crossover steps), walking backwards short choppy steps with more nod.
 *  - The look angle changes how it reaches the gun: looking down the gun is hugged to the chest and rides the torso's
 *    bounce; looking up the arms are out and swing it more about the shoulders.
 *  - Stance: crouched steps are low and smooth (bent knees absorb them), prone is a crawl (big rolls, elbow surges).
 *    Aiming down the sights braces the gun; sprinting swings it across the chest.
 *  - Each heel strike (and landing a jump) is a footfall jolt (`strike`, a velocity change in m/s) that the gun body
 *    takes as an impulse, so the gun's own mass and the arms decide how it shudders.
 *  - Every step gets its own length and lateral scatter, so no two strides are the same.
 *
 * Outputs are in the body frame (x left, y up, z forward; metres and radians). No allocation.
 */
export class GaitSway {
  /** Stride phase (rad): one step per π. */
  phase = 0;
  /** Eased walking amplitude 0..1, and the direction of travel against the aim (smoothed). */
  amp = 0; dirF = 1; dirL = 0;
  /** This step's own scale and lateral scatter. */
  stepK = 1; stepLat = 0;
  /** The next step's scale, eased into (no pop at the footfall). */
  private stepKt = 1;
  steps = 0;
  // outputs
  x = 0; y = 0; z = 0; yaw = 0; pitch = 0; roll = 0;
  /** The head's (camera's) vertical bob, steadier than the torso's. */
  head = 0;
  /** Footfall jolt this frame (m/s, down; 0 none) and its sideways part (m/s, + left). */
  strike = 0; strikeLat = 0;
  private seed = 0x2f6b1;
  private wasGrounded = true;

  constructor() {
    settle(this, ['stepK', 'stepLat', 'stepKt', 'seed']);
  }

  private rnd(): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  reset(): void {
    this.phase = 0; this.amp = 0; this.x = this.y = this.z = this.yaw = this.pitch = this.roll = this.head = 0;
    this.strike = this.strikeLat = 0; this.wasGrounded = true;
  }

  /**
   * @param vF forward speed against the body (m/s, + forward) @param vL sideways (m/s, + left) @param vy vertical
   * @param stance 0 standing, 1 crouched, 2 prone, 3 kneeling @param look view pitch (rad, + up)
   * @param ads 0..1 aiming @param sprintT 0..1 sprinting
   */
  update(dt: number, vF: number, vL: number, vy: number, grounded: boolean, stance: number, look: number, ads: number, sprintT: number): void {
    this.strike = 0; this.strikeLat = 0;
    if (dt <= 0) return;
    const speed = Math.hypot(vF, vL);
    // landing a jump or a drop: one hard footfall
    if (grounded && !this.wasGrounded && vy < -2) this.strike = Math.min(0.3, -vy * 0.035);
    this.wasGrounded = grounded;
    const moving = grounded && speed > 0.25;
    const ka = 1 - Math.exp(-dt * (moving ? 5 : 7));
    this.amp += ((moving ? Math.min(1, speed / 1.4) : 0) - this.amp) * ka;
    if (speed > 0.25) {
      const kd = 1 - Math.exp(-dt * 6);
      this.dirF += (vF / speed - this.dirF) * kd; this.dirL += (vL / speed - this.dirL) * kd;
    }
    const prone = stance === 2, low = stance === 1 || stance === 3;
    const back = Math.max(0, -this.dirF), side = Math.min(1, Math.abs(this.dirL)), fwd = Math.max(0, this.dirF);
    // cadence (steps per second)
    let f = prone ? 0.8 + 0.6 * speed : Math.min(3.2, 1.25 + 0.42 * speed - 0.02 * speed * speed);
    if (low) f *= 0.9;
    f *= 1 + 0.15 * back;
    if (moving) {
      const before = Math.floor(this.phase / Math.PI);
      this.phase += Math.PI * f * dt;
      if (Math.floor(this.phase / Math.PI) !== before) {
        // heel strike: a jolt, and the next step's own length and scatter
        this.steps++;
        const k = (prone ? 0.25 : low ? 0.55 : 1) * this.stepK * (1 - 0.6 * ads) * this.amp;
        this.strike = Math.max(this.strike, (0.008 + 0.003 * Math.min(speed, 5)) * k * (1 + 0.4 * sprintT));
        this.strikeLat = this.dirL * 0.004 * Math.min(speed, 5) * k;
        this.stepKt = 0.88 + 0.24 * this.rnd();
        this.stepLat = (this.rnd() - 0.5) * 0.5;
      }
      if (this.phase > 2000 * Math.PI) this.phase -= 2000 * Math.PI;
    }
    this.stepK += (this.stepKt - this.stepK) * (1 - Math.exp(-dt * 6));
    const th = this.phase, s1 = Math.sin(th), c2 = Math.cos(2 * th);
    const a = this.amp * this.stepK * (1 - 0.6 * ads) * (1 + 0.35 * sprintT);
    // the look angle: down hugs the gun to the chest (rides the bounce), up holds it out (swings about the shoulders)
    const dn = Math.max(0, -look), up = Math.max(0, look);
    const stK = prone ? 0.3 : low ? 0.5 : 1;
    // (small: the arms soak up most of the torso's motion; it should read, not shake)
    const sp = Math.min(speed, 5);
    const v = (0.0035 + 0.0012 * sp) * stK * (1 + 0.15 * dn) * (1 - 0.3 * up) * (1 + 0.2 * back);
    const lat = (0.003 + 0.001 * sp + 0.006 * side * Math.min(1, sp / 2)) * (prone ? 3 : low ? 0.8 : 1);
    this.y = -v * c2 * a;
    this.x = (lat * s1 + this.dirL * 0.004 * c2 * Math.min(1, sp / 2) + this.stepLat * 0.003 * s1) * a;
    this.z = (-0.0018 * sp * Math.cos(2 * th + 0.6) * (0.4 + fwd) + (prone ? 0.02 * c2 : 0)) * a;
    this.yaw = (0.005 + 0.0014 * sp) * (0.35 + 0.65 * fwd + 0.4 * back) * (1 + 0.3 * up) * (1 + 0.6 * sprintT) * s1 * a;
    this.roll = ((0.004 + 0.006 * side) * (1 + 0.3 * dn) + (prone ? 0.05 : 0)) * s1 * a;
    this.pitch = (0.0015 + 0.0005 * sp) * (1 + 0.3 * back) * (1 + 0.15 * dn) * stK * c2 * a;
    // the head rides steadier than the torso (the neck evens it out): about the old 3 cm at a run
    this.head = -(0.006 + 0.004 * sp) * stK * c2 * this.amp * this.stepK * (1 - 0.5 * ads) * (1 + 0.3 * sprintT);
  }
}
