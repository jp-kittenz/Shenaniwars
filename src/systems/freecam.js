import { clamp } from '../core/math.js';
import { CONFIG } from '../core/config.js';

/**
 * Free camera: detaches the view from the player and flies it over the battlefield (screenshots, watching the bots).
 * Toggled with the CAM button (touch) or B (keyboard). While it is on, the player's soldier stands still and holds
 * fire; the camera moves where it looks:
 *  - move stick / WASD: fly (forward follows the view, pitch included); the stick pushed fully / Shift: fast;
 *  - look: drag (touch) or mouse;
 *  - up / down: hold JUMP (touch) or Space / C (keyboard).
 * The camera never goes below 1.5 m above the ground or water. Works while dead too.
 *
 * Smoothing (all frame-rate independent, exponential):
 *  - look: the view eases toward the drag / mouse target (time constant LOOK_TAU), so lumpy touch deltas glide;
 *  - movement: the camera has a velocity that eases toward the stick's (ACCEL_TAU speeding up, BRAKE_TAU slowing
 *    down), so it starts, turns and stops like a camera dolly instead of snapping;
 *  - fast mode: a boost that ramps in over ~0.6 s and out over ~0.4 s (no jump from 22 to 90 m/s at the stick rim);
 *  - ground: below the floor the camera is eased back up rather than snapped;
 *  - field of view eases back to normal (no pop when entering from aiming down sights).
 */
const SPEED = 22, FAST = 90, VERT = 14;
const LOOK_TAU = 0.07, ACCEL_TAU = 0.28, BRAKE_TAU = 0.2, BOOST_IN = 0.6, BOOST_OUT = 0.4, FLOOR_TAU = 0.08, FOV_TAU = 0.15;
/** 1 − e^(−dt/τ): the share of the way to a target covered in dt. */
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

export class FreeCam {
  /** @param {import('./game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.on = false;
    this.yaw = 0; this.pitch = -0.2;
    /** Where the look input points (the view eases toward it). */
    this.tYaw = 0; this.tPitch = -0.2;
    /** Camera velocity (m/s) and the fast-mode boost (0..1). */
    this.vx = 0; this.vy = 0; this.vz = 0; this.boost = 0;
    this._look = { x: 0, y: 0 };
  }

  /** Turns the free camera on (starting where the current view is) or off (back to the player). */
  toggle(on = !this.on) {
    const g = this.game, cam = g.render.camera;
    this.on = on;
    if (on) {
      cam.rotation.order = 'YXZ';
      this.yaw = this.tYaw = cam.rotation.y; this.pitch = this.tPitch = clamp(cam.rotation.x, -1.5, 1.5);
      cam.rotation.z = 0;
      this.vx = this.vy = this.vz = 0; this.boost = 0;
    }
    document.body.classList.toggle('freecam', on);
    if (!on) g.input.take('jump'); // (JUMP was the climb button: no jump on the way back)
    if (g.playerCtl && g.playerCtl.viewRoot) g.playerCtl.viewRoot.visible = !on && g.player.alive && !g.player.vehicle;
    g.bus.emit('notice', on ? 'FREECAM — tap CAM to return' : 'BACK TO YOUR SOLDIER');
  }

  /** Per frame while on: the player's soldier holds still; the camera flies. */
  update(dt) {
    const g = this.game, input = g.input, cam = g.render.camera, p = g.player;
    if (p.alive && !p.vehicle) { p.moveX = p.moveZ = 0; p.sprinting = false; }
    // (a player at the wheel leaves the vehicle braked, not driving on with the last input)
    if (p.alive && p.vehicle && p.seat === 0 && p.vehicle.controls) { const c = p.vehicle.controls; c.throttle = 0; c.steer = 0; c.brake = true; }
    // Look: the input moves a target; the view eases toward it.
    input.consumeLook(this._look);
    this.tYaw -= this._look.x;
    this.tPitch = clamp(this.tPitch - this._look.y, -1.5, 1.5);
    const kl = ease(dt, LOOK_TAU);
    this.yaw += (this.tYaw - this.yaw) * kl;
    this.pitch += (this.tPitch - this.pitch) * kl;
    // Fast mode ramps in and out.
    this.boost = clamp(this.boost + (input.sprint ? dt / BOOST_IN : -dt / BOOST_OUT), 0, 1);
    const b = this.boost * this.boost * (3 - 2 * this.boost); // smoothstep
    const speed = SPEED + (FAST - SPEED) * b;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // Camera forward is -Z rotated by yaw / pitch; right is +X rotated by yaw.
    const fx = -sy * cp, fy = sp, fz = -cy * cp, rx = cy, rz = -sy;
    const f = input.moveY, r = input.moveX;
    // (touch: the look drag also sets stickY, so only the JUMP button lifts there)
    const up = clamp((input.jumpHeld ? 1 : 0) + (input.isTouch ? 0 : input.stickY || 0), -1, 1);
    // Velocity eases toward what the controls ask for: quicker to stop than to get going.
    const wx = (fx * f + rx * r) * speed, wz = (fz * f + rz * r) * speed, wy = fy * f * speed + up * VERT * (1 + 2 * b);
    const moving = f !== 0 || r !== 0 || up !== 0;
    const kv = ease(dt, moving ? ACCEL_TAU : BRAKE_TAU);
    this.vx += (wx - this.vx) * kv; this.vy += (wy - this.vy) * kv; this.vz += (wz - this.vz) * kv;
    cam.position.x += this.vx * dt; cam.position.y += this.vy * dt; cam.position.z += this.vz * dt;
    const T = g.map.terrain, half = T.seaHalf - 5;
    if (Math.abs(cam.position.x) > half) { cam.position.x = clamp(cam.position.x, -half, half); this.vx = 0; }
    if (Math.abs(cam.position.z) > half) { cam.position.z = clamp(cam.position.z, -half, half); this.vz = 0; }
    // Ground: eased back up (never more than 1 m under the floor), and no further downward speed into it.
    const floor = Math.max(T.height(cam.position.x, cam.position.z), CONFIG.world.waterLevel) + 1.5;
    if (cam.position.y < floor) {
      cam.position.y = Math.max(floor - 1, cam.position.y + (floor - cam.position.y) * ease(dt, FLOOR_TAU));
      if (this.vy < 0) this.vy = 0;
    }
    if (cam.position.y > 900) { cam.position.y = 900; if (this.vy > 0) this.vy = 0; }
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    if (Math.abs(cam.fov - g.render.baseFov) > 0.01) { cam.fov += (g.render.baseFov - cam.fov) * ease(dt, FOV_TAU); cam.updateProjectionMatrix(); }
    if (g.playerCtl && g.playerCtl.viewRoot) g.playerCtl.viewRoot.visible = false;
  }
}
