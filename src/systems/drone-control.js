/**
 * The player's FPV drone: controls, camera, gimbal, lock, vision and the video link's look (game.droneCtl).
 *
 * Controls (touch / keyboard). MODE (Q) cycles ANGLE → ACRO → CURSOR; ANGLE is the default.
 *  - ANGLE / ACRO (FPV, a transmitter's two sticks, Mode 2): the left stick's height is the throttle and stays where
 *    it is left (its centre is hover), its sideways travel yaws; the right stick pitches and rolls and springs back
 *    (ANGLE tilts and self-levels; ACRO commands rotation rates). Keyboard: WASD pitch / roll, Space / Shift and
 *    C / Ctrl walk the throttle, the mouse or the arrows yaw.
 *  - CURSOR (a mini helicopter flown with a cursor): the right thumb / mouse moves the view, and the drone turns to
 *    face it; the left stick (WASD) flies it toward where the view points (forward / back) and sideways; UP / DOWN
 *    climb and descend. Let go and it brakes to a hover and holds its height. Flown through the autopilot.
 *  - With REC on (recon), the right stick (or thumb) moves the gimbal instead (the drone hovers on its heading).
 *  - FIRE: detonate / release / mark. EXIT (E): hand the drone back.
 *  - Bomber: CAM (V) pans the camera smoothly between the nose and straight down at the ground (held level there).
 *  - Recon: REC (V) frees the gimbal camera under the drone (any direction but up into the airframe), + / −
 *    (= / -) zoom, LOCK (L) locks the camera onto what is under (or near) the crosshair; locked, the sticks fly the drone
 *    and only LOCK lets go (a vehicle or a soldier is followed
 *    as it moves, else the spot on the ground), VISION (N) TV → THERMAL → NIGHT.
 *
 * The camera: a fixed FPV camera on the nose, tilted up (suicide, interceptor, bomber), or the recon's
 * stabilised gimbal. The pilot sees the drone's own nose parts (the warhead, front arms) in the view-model pass.
 * The video: the link's quality sets the frame rate (frames held), the static and, lost, "NO IMAGE" (renderer.link).
 * No per-frame allocation.
 */
import * as THREE from 'three';
import { buildDrone } from '../entities/models/drone-models.js';
import { LINK_FLOOR } from './drone-flight.ts';
import { MASK_SHOT } from './physics.js';
import { DroneOsd } from '../ui/drone-osd.js';

const _M = new THREE.Matrix4(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const GIMBAL_UP = 0.17, GIMBAL_DOWN = -Math.PI / 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** Flight modes (MODE cycles them). */
export const ANGLE = 0, ACRO = 1, CURSOR = 2;
/** The throttle stick (-1..1, centre hover) → throttle 0..1. */
const thrCurve = (y, h) => (y >= 0 ? h + y * (1 - h) : h * (1 + y));

export class DroneControl {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** The drone flown, or the last one (its picture freezes and fades to NO IMAGE after a loss). */
    this.d = null;
    this.feedUntil = 0; this.feedWhy = '';
    /** Camera (world): position, forward, up; vertical field of view (deg). */
    this.pos = new THREE.Vector3(); this.fwd = new THREE.Vector3(0, 0, 1); this.up = new THREE.Vector3(0, 1, 0); this.fov = 80;
    /** Video link state for the renderer: static 0..1, no image 0..1, frame rate. */
    this.link = { stat: 0, noImage: 0, fps: 60, analog: 1 };
    this._cam = new Float64Array(6);
    this.cockpit = {};
    const r = game.render;
    if (r && r.vmScene) {
      const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
      for (const k of ['suicide', 'bomber', 'recon', 'interceptor']) {
        const g = buildDrone(k);
        const grp = { mesh: g.cockpit ? new THREE.Mesh(g.cockpit, mat) : null, camera: g.camera };
        if (grp.mesh) { grp.mesh.matrixAutoUpdate = false; grp.mesh.frustumCulled = false; grp.mesh.visible = false; r.vmScene.add(grp.mesh); }
        this.cockpit[k] = grp;
      }
    }
    this.osd = typeof document !== 'undefined' ? new DroneOsd(game) : null;
    this.stats = { flights: 0, locks: 0, frames: 0, held: 0 };
  }

  /** A drone is launched and its camera taken. */
  begin(d) {
    this.d = d; this.feedUntil = 0;
    // ANGLE (two sticks) by default; the throttle stick starts at hover; the cursor view where the soldier looked
    if (d.mode === undefined) d.mode = ANGLE;
    d.f.acro = d.mode === ACRO;
    d.ay = d.f.heading; d.ap = 0;
    this.game.input.dThr = 0;
    this.stats.flights++;
    const input = this.game.input;
    // (stale presses from on foot are not drone commands)
    for (const e of ['stance', 'jump', 'reload', 'swap', 'view', 'light', 'interact']) input.take(e);
  }

  /** Control lost or handed back: the last picture freezes, washes out to NO IMAGE, then the view returns. */
  end(d, why) {
    if (this.d !== d) return;
    this.feedUntil = why === 'RELEASED' ? 0 : this.game.time + 1.4;
    this.feedWhy = why;
  }

  /** True while the drone's picture is up (flying, or the lost feed's last moment). */
  get active() {
    const U = this.game.utilities;
    return !!(U && U.piloting) || this.game.time < this.feedUntil;
  }

  /** Player input → the drone's sticks, throttle and payload (called by the flight loop before its step). */
  fly(d, dt) {
    const g = this.game, input = g.input, f = d.f, k = input._keys;
    const L = (g.playerCtl && g.playerCtl._droneLook) || { x: 0, y: 0 };
    const recon = d.kind === 'recon';
    const up = input.held.dUp || k.Space || k.ShiftLeft, dn = input.held.dDown || k.KeyC || k.ControlLeft;
    if (d.mode === CURSOR) {
      // ---- CURSOR: the view follows the thumb / mouse, the drone faces it; the stick flies it, it holds its height
      const gim = recon && d.rec;
      if (gim) {
        // (locked: the gimbal tracks on its own; a stray thumb does not break the lock, LOCK does)
        if (!d.lock && (L.x || L.y)) { const zs = 1 / d.zoom; d.gy -= L.x * zs; d.gp = clamp(d.gp - L.y * zs, GIMBAL_DOWN, GIMBAL_UP); }
      } else {
        d.ay -= L.x; d.ap = clamp(d.ap - L.y, -1.4, 0.9);
        while (d.ay - f.heading > Math.PI) d.ay -= 2 * Math.PI;
        while (d.ay - f.heading < -Math.PI) d.ay += 2 * Math.PI;
      }
      const S = f.spec, vmax = S.vmax || 15, hy = gim ? f.heading : d.ay, pp = gim ? 0 : d.ap;
      const fw = clamp(input.moveY, -1, 1), sd = clamp(input.moveX, -1, 1), cp = Math.cos(pp);
      const sh = Math.sin(hy), ch = Math.cos(hy), climb = clamp(vmax * 0.45, 4, 12);
      // toward the view (down a dive, up a climb), sideways along its right (-cos, 0, sin)
      const vx = (sh * cp * fw - ch * sd * 0.7) * vmax, vz = (ch * cp * fw + sh * sd * 0.7) * vmax;
      // (the cursor's pitch only climbs or dives past ±8°, so a level-ish view flies level)
      const pe = Math.sign(pp) * Math.max(0, Math.abs(pp) - 0.14);
      let vy = Math.sin(pe) * fw * vmax + (up ? climb : 0) - (dn ? climb : 0);
      // a soft floor 2.5 m over the ground, unless it is diving on purpose (cursor down) or DOWN is held
      const agl = f.p[1] - g.map.terrain.height(f.p[0], f.p[2]);
      if (!dn && pp > -0.3 && agl < 2.5) vy = Math.max(vy, (2.5 - agl) * 2);
      f.autopilot(vx, vy, vz, hy);
    } else {
      // ---- ANGLE / ACRO: the two sticks (touch), or WASD + mouse / arrows and the throttle keys
      const sticks = input.droneSticks;
      f.sp = sticks ? input.dPitch : input.moveY; f.sr = sticks ? input.dRoll : input.moveX;
      const yawIn = sticks ? input.dYaw : (k.ArrowRight ? 1 : 0) - (k.ArrowLeft ? 1 : 0);
      if (recon && d.rec && d.lock) {
        // locked: the gimbal holds the target by itself, so the sticks fly the drone as usual (orbit, close in)
        f.sy = clamp(-yawIn, -1, 1);
      } else if (recon && d.rec) {
        // the gimbal follows the right stick (rates) or the dragged thumb / mouse; the drone hovers on its heading
        f.sp = 0; f.sr = 0;
        const zs = 1 / d.zoom;
        let gx = L.x, gy = L.y;
        if (sticks) { gx += input.dRoll * 1.5 * dt; gy -= input.dPitch * 1.1 * dt; }
        if (gx || gy) { d.gy -= gx * zs; d.gp = clamp(d.gp - gy * zs, GIMBAL_DOWN, GIMBAL_UP); }
        f.sy = clamp(-yawIn, -1, 1);
      } else f.sy = clamp(-yawIn - (dt > 0 && !sticks ? L.x / dt * 0.22 : 0), -1, 1);
      // throttle: the stick's height (it stays), or the keys walk it; centre = hover
      if (!sticks) {
        if (up) input.dThr = Math.min(1, input.dThr + 0.9 * dt);
        if (dn) input.dThr = Math.max(-1, input.dThr - 0.9 * dt);
      }
      f.throttle = thrCurve(input.dThr, f.hoverThrottle);
      // ANGLE: near the centre the throttle also leans against the climb / sink, so a centred stick holds about its
      // height (ACRO: the bare throttle)
      if (d.mode === ANGLE) f.throttle = clamp(f.throttle - 0.04 * f.v[1] * (1 - Math.abs(input.dThr)), 0, 1);
    }
    for (const e of ['stance', 'jump', 'reload']) input.take(e);
    if (input.take('dMode') || input.take('swap')) {
      d.mode = (d.mode + 1) % 3; f.acro = d.mode === ACRO;
      // (into CURSOR: the view and the heading start where the drone points; back into ANGLE: the throttle at hover)
      if (d.mode === CURSOR) { d.ay = f.heading; d.ap = clamp(f.pitchAngle + (f.spec.camTilt || 0), -1.4, 0.9); }
      else if (d.mode === ANGLE) input.dThr = 0;
      g.bus.emit('notice', ['ANGLE', 'ACRO', 'CURSOR'][d.mode]);
    }
    const camKey = input.take('view');
    if (d.kind === 'bomber' && (input.take('dCam') || camKey)) d.camDown = !d.camDown;
    if (recon) {
      if (input.take('dRec') || camKey) { d.rec = !d.rec; if (!d.rec) { d.lock = null; d.zoom = 1; } }
      if (d.rec) {
        const zi = input.held.dZin || k.Equal || k.NumpadAdd, zo = input.held.dZout || k.Minus || k.NumpadSubtract;
        if (zi) d.zoom = Math.min(20, d.zoom * Math.exp(1.6 * dt));
        if (zo) d.zoom = Math.max(1, d.zoom * Math.exp(-1.6 * dt));
        if (input.take('dLock') || input.take('light')) this.toggleLock(d);
      }
    }
    if (input.fire && !this._fireHeld) g.utilities._droneAction(d);
    this._fireHeld = input.fire;
    if (input.take('interact')) { const U = g.utilities; f.armed = false; d.on = false; U._lose(d, 'RELEASED'); }
  }

  /** VISION on a recon drone: TV → THERMAL → NIGHT. */
  cycleVision() {
    const d = this.d;
    if (!d || d.kind !== 'recon') return '';
    d.vision = (d.vision + 1) % 3;
    return ['TV', 'THERMAL', 'NIGHT VISION'][d.vision];
  }

  /** LOCK: onto the vehicle or soldier under the crosshair (followed as it moves), else the spot hit. */
  toggleLock(d) {
    if (d.lock) { d.lock = null; this.game.bus.emit('notice', 'UNLOCKED'); return; }
    const g = this.game, P = this.pos, F = this.fwd;
    const r = g.physics.castRay(P.x, P.y, P.z, F.x, F.y, F.z, 2500, MASK_SHOT, null);
    if (!r.hit) { g.bus.emit('notice', 'NO TARGET'); return; }
    const hx = P.x + F.x * r.toi, hy = P.y + F.y * r.toi, hz = P.z + F.z * r.toi;
    let ent = null, kind = '';
    if (r.target && r.target.kind === 'vehicle') { ent = r.target.ref; kind = 'vehicle'; }
    else {
      // a vehicle the crosshair is just off (a few metres from the spot hit, more when far)
      const vl = g.vehicles && g.vehicles.list, reach = 4 + r.toi * 0.02;
      let bv = reach * reach;
      if (vl) for (const v of vl) {
        if (!v.alive) continue;
        const ex = v.pos.x - hx, ey = v.pos.y + 1 - hy, ez = v.pos.z - hz, e2 = ex * ex + ey * ey + ez * ez;
        if (e2 < bv) { bv = e2; ent = v; kind = 'vehicle'; }
      }
    }
    if (!ent) {
      // a soldier near the line (they are not in the physics world)
      let best = Infinity;
      for (const s of g.soldiers) {
        if (!s.alive) continue;
        const sx = s.pos.x - P.x, sy = s.pos.y + 1 - P.y, sz = s.pos.z - P.z, t = sx * F.x + sy * F.y + sz * F.z;
        if (t < 0 || t > r.toi + 2) continue;
        const ex = sx - F.x * t, ey = sy - F.y * t, ez = sz - F.z * t, e2 = ex * ex + ey * ey + ez * ez, lim = 1.2 + t * 0.02;
        if (e2 < lim * lim && e2 < best) { best = e2; ent = s; kind = 'soldier'; }
      }
    }
    const lk = { ent, kind, x: hx, y: hy, z: hz, ox: 0, oy: 0, oz: 0 };
    if (ent) { lk.ox = hx - ent.pos.x; lk.oy = hy - ent.pos.y; lk.oz = hz - ent.pos.z; if (kind === 'soldier') { lk.ox = 0; lk.oy = 1.1; lk.oz = 0; } }
    d.lock = lk;
    this.stats.locks++;
    g.bus.emit('notice', kind === 'vehicle' ? 'LOCKED · VEHICLE' : kind === 'soldier' ? 'LOCKED · PERSON' : 'LOCKED · POINT');
  }

  /** Whether a point (relative to the drone) is in the camera's view and within what it can make out. */
  inView(dx, dy, dz) {
    const L = Math.hypot(dx, dy, dz) || 1, F = this.fwd;
    const cosA = (dx * F.x + dy * F.y + dz * F.z) / L;
    const half = this.fov * Math.PI / 360 * 1.2;
    return cosA > Math.cos(half) && L < 140 + 260 * Math.sqrt(this.d ? this.d.zoom : 1);
  }

  /**
   * Puts the game camera on the drone's camera. Returns the field of view, or 0 when there is no picture to show.
   * @param {THREE.PerspectiveCamera} cam
   */
  camera(dt, cam) {
    const g = this.game, U = g.utilities, d = U && U.piloting ? U.piloting : (g.time < this.feedUntil ? this.d : null);
    const live = !!(U && U.piloting);
    for (const k in this.cockpit) if (this.cockpit[k].mesh) this.cockpit[k].mesh.visible = false;
    if (!d) { this._off(); return 0; }
    this.d = d;
    const f = d.f, R = f.R, spec = f.spec, C = this.cockpit[d.kind];
    if (live) {
      // ---- camera direction
      if (d.kind === 'recon') {
        const hdg = f.heading;
        if (!d.rec) {
          // (CURSOR: the camera looks where the cursor points; else it rests just below the nose)
          const ty = d.mode === CURSOR ? d.ay - hdg : 0, tp = d.mode === CURSOR ? clamp(d.ap, GIMBAL_DOWN, GIMBAL_UP) : -0.2;
          const kk = 1 - Math.exp(-(d.mode === CURSOR ? 30 : 4) * dt);
          d.gy += (ty - d.gy) * kk; d.gp += (tp - d.gp) * kk; d.zoom = 1;
        }
        else if (d.lock) {
          const lk = d.lock;
          if (lk.ent) {
            if ((lk.kind === 'soldier' && !lk.ent.alive) || (lk.kind === 'vehicle' && !lk.ent.alive)) { /* keeps the last spot */ } else { lk.x = lk.ent.pos.x + lk.ox; lk.y = lk.ent.pos.y + lk.oy; lk.z = lk.ent.pos.z + lk.oz; }
          }
          const cx = this.pos.x, cy = this.pos.y, cz = this.pos.z;
          const dx = lk.x - cx, dy = lk.y - cy, dz = lk.z - cz, h = Math.hypot(dx, dz) || 1e-6;
          let wy = Math.atan2(dx, dz) - hdg;
          while (wy > Math.PI) wy -= 2 * Math.PI;
          while (wy < -Math.PI) wy += 2 * Math.PI;
          // (the gimbal motors slew fast but not instantly)
          let ey = wy - d.gy;
          while (ey > Math.PI) ey -= 2 * Math.PI;
          while (ey < -Math.PI) ey += 2 * Math.PI;
          const kk = 1 - Math.exp(-14 * dt);
          d.gy += ey * kk;
          d.gp += (clamp(Math.atan2(dy, h), GIMBAL_DOWN, GIMBAL_UP) - d.gp) * kk;
        }
        // stabilised: heading + gimbal yaw, gimbal pitch, no roll
        const y = hdg + d.gy, cp = Math.cos(d.gp);
        this.fwd.set(Math.sin(y) * cp, Math.sin(d.gp), Math.cos(y) * cp);
        this.up.set(-Math.sin(y) * Math.sin(d.gp), cp, -Math.cos(y) * Math.sin(d.gp));
      } else if (d.mode === CURSOR) {
        // CURSOR: the view is the cursor (stabilised, no roll); the bomber's still pans to straight down and back
        let p = d.ap;
        if (d.kind === 'bomber') {
          d.camT = clamp((d.camT || 0) + (d.camDown ? 1 : -1) * dt / 0.9, 0, 1);
          const e = d.camT * d.camT * (3 - 2 * d.camT);
          p += (-Math.PI / 2 + 0.001 - p) * e;
        }
        const y = d.ay, cp = Math.cos(p), sp = Math.sin(p);
        this.fwd.set(Math.sin(y) * cp, sp, Math.cos(y) * cp);
        this.up.set(-Math.sin(y) * sp, cp, -Math.cos(y) * sp);
        d.cam = p;
      } else {
        // fixed mount on the airframe; the bomber's pans smoothly to straight down and back, and down there it is
        // on a stabilised mount (level to the ground, turned with the heading): a body-fixed downward camera swings
        // the whole picture around with every tilt of the right stick, which is no way to aim a drop
        let e = 0;
        if (d.kind === 'bomber') {
          d.camT = clamp((d.camT || 0) + (d.camDown ? 1 : -1) * dt / 0.9, 0, 1);
          e = d.camT * d.camT * (3 - 2 * d.camT);
          d.cam = spec.camTilt + (-Math.PI / 2 - spec.camTilt) * e;
        } else d.cam = spec.camTilt;
        const s = Math.sin(d.cam), c = Math.cos(d.cam);
        // body (0, s, c) forward and (0, c, -s) up → world
        this.fwd.set(R[1] * s + R[2] * c, R[4] * s + R[5] * c, R[7] * s + R[8] * c);
        this.up.set(R[1] * c - R[2] * s, R[4] * c - R[5] * s, R[7] * c - R[8] * s);
        if (e > 0) {
          const h = f.heading, p = -Math.PI / 2 + 0.001 + (spec.camTilt + Math.PI / 2) * (1 - e), cp = Math.cos(p), sp = Math.sin(p);
          const sh = Math.sin(h), ch = Math.cos(h);
          this.fwd.multiplyScalar(1 - e).add(_a.set(sh * cp, sp, ch * cp).multiplyScalar(e)).normalize();
          this.up.multiplyScalar(1 - e).add(_a.set(-sh * sp, cp, -ch * sp).multiplyScalar(e));
          this.up.addScaledVector(this.fwd, -this.up.dot(this.fwd)).normalize();
        }
      }
      const co = C.camera;
      this.pos.set(f.p[0] + R[0] * co[0] + R[1] * co[1] + R[2] * co[2], f.p[1] + R[3] * co[0] + R[4] * co[1] + R[5] * co[2], f.p[2] + R[6] * co[0] + R[7] * co[1] + R[8] * co[2]);
      this.fov = spec.fov * 0.85 / (d.kind === 'recon' ? d.zoom : 1);
    }
    // ---- the game camera (looks down its -Z: basis right, up, back)
    _c.copy(this.fwd).negate();
    _a.crossVectors(this.up, this.fwd).negate(); // right = -(up × forward)
    _M.makeBasis(_a, _b.copy(this.up), _c);
    cam.position.copy(this.pos);
    cam.quaternion.setFromRotationMatrix(_M);
    // ---- the airframe parts in view (fixed cameras)
    if (C.mesh && d.kind !== 'recon' && d.mode !== CURSOR) {
      C.mesh.matrix.set(R[0], R[1], R[2], f.p[0], R[3], R[4], R[5], f.p[1], R[6], R[7], R[8], f.p[2], 0, 0, 0, 1);
      C.mesh.visible = true;
      g.render.vmVisible = true;
      g.render.syncViewModelCamera();
    }
    // ---- the video link
    const q = live ? f.link : 0;
    const L = this.link;
    // An analog FPV feed is never clean (the composite's always-on grain, scan lines and wobble, renderer link.analog):
    // ~24–32 frames a second at best, wandering; snow from launch, growing with the distance, then with the link's fade.
    const t = g.time;
    L.fps = live ? Math.min(f.videoFps(), Math.round(28 + 4 * Math.sin(t * 1.9) * Math.sin(t * 0.71 + 1.3))) : 60;
    L.stat = live ? clamp(0.16 + 0.22 * Math.min(1, f.distK) + 0.75 * Math.pow(clamp((0.9 - q) / 0.8, 0, 1), 1.4), 0, 1) : 0.5;
    L.analog = 1;
    const noImg = live ? clamp((LINK_FLOOR * 2 - q) / LINK_FLOOR, 0, 1) : 1;
    L.noImage += (noImg - L.noImage) * (1 - Math.exp(-dt * (live ? 6 : 3)));
    g.render.link = L;
    this.stats.frames++;
    if (this.osd) this.osd.update(dt, d, this, live);
    return this.fov;
  }

  /** No drone picture: the OSD and the link's look go away. */
  idle() { this._off(); }

  _off() {
    const g = this.game;
    // the airframe parts drawn over the view (view-model layer) go with the picture; left up, they would sit over
    // the soldier's own view at the drone's last pose (a black screen when it hovered close)
    for (const k in this.cockpit) if (this.cockpit[k].mesh) this.cockpit[k].mesh.visible = false;
    if (g.render.link) { g.render.link = null; this.link.noImage = 0; this.link.stat = 0; }
    if (this.osd) this.osd.hide();
  }
}
