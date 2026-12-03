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
 */
const SPEED = 22, FAST = 90, VERT = 14;

export class FreeCam {
  /** @param {import('./game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.on = false;
    this.yaw = 0; this.pitch = -0.2;
    this._look = { x: 0, y: 0 };
  }

  /** Turns the free camera on (starting where the current view is) or off (back to the player). */
  toggle(on = !this.on) {
    const g = this.game, cam = g.render.camera;
    this.on = on;
    if (on) {
      cam.rotation.order = 'YXZ';
      this.yaw = cam.rotation.y; this.pitch = clamp(cam.rotation.x, -1.5, 1.5);
      cam.rotation.z = 0;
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
    input.consumeLook(this._look);
    this.yaw -= this._look.x;
    this.pitch = clamp(this.pitch - this._look.y, -1.5, 1.5);
    const speed = input.sprint ? FAST : SPEED;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // Camera forward is -Z rotated by yaw / pitch; right is +X rotated by yaw.
    const fx = -sy * cp, fy = sp, fz = -cy * cp, rx = cy, rz = -sy;
    const f = input.moveY, r = input.moveX;
    // (touch: the look drag also sets stickY, so only the JUMP button lifts there)
    let up = (input.jumpHeld ? 1 : 0) + (input.isTouch ? 0 : input.stickY || 0);
    up = clamp(up, -1, 1);
    cam.position.x += (fx * f + rx * r) * speed * dt;
    cam.position.y += (fy * f) * speed * dt + up * VERT * (input.sprint ? 3 : 1) * dt;
    cam.position.z += (fz * f + rz * r) * speed * dt;
    const T = g.map.terrain, half = T.half - 5;
    cam.position.x = clamp(cam.position.x, -half, half);
    cam.position.z = clamp(cam.position.z, -half, half);
    const floor = Math.max(T.height(cam.position.x, cam.position.z), CONFIG.world.waterLevel) + 1.5;
    if (cam.position.y < floor) cam.position.y = floor;
    if (cam.position.y > 900) cam.position.y = 900;
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    if (cam.fov !== g.render.baseFov) { cam.fov = g.render.baseFov; cam.updateProjectionMatrix(); }
    if (g.playerCtl && g.playerCtl.viewRoot) g.playerCtl.viewRoot.visible = false;
  }
}
