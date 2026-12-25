import { stateOf } from '../systems/body-reads.js';
import * as THREE from 'three';
import { clamp, hypot2, hypot3 } from '../core/math.js';

const _q = new THREE.Quaternion();
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();
const _l = new THREE.Vector3();
const _w = new THREE.Vector3();
const _imp = { x: 0, y: 0, z: 0 };
const _av = { x: 0, y: 0, z: 0 };
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _qa = new THREE.Quaternion();

/**
 * Assisted flight (heavy transports): the sticks command a bank angle (roll) and a flight-path angle (pitch); the
 * turn rate follows from the bank (coordinated), lift always balances weight, speed comes from thrust, drag and
 * the climb. Stable at low speed where the free-lift model would climb or depart. Ground roll, rotation and
 * touchdown stay on the gear model.
 */
const ASSIST_TRANSPORT = { bank: 0.6, path: 0.3, bankRate: 0.5, pathRate: 0.22 };
const ASSIST_COMBAT = { bank: 1.22, path: 0.55, bankRate: 1.5, pathRate: 0.5 };
/** Path-angle range of the assisted autopilot for a flight model (the AI scales its pitch command by it). */
export const assistPath = (fl) => (fl.assisted ? ASSIST_TRANSPORT.path : ASSIST_COMBAT.path);

function stepAssisted(v, dt) {
  const body = v.body, c = v.controls, fl = v.def.flight, lv = body.linvel();
  // Transports: gentle limits. Combat jets flown by the AI: combat limits (steep banks, 30° dives and climbs).
  const P = fl.assisted ? ASSIST_TRANSPORT : ASSIST_COMBAT;
  let A = v._assist;
  if (!A || !A.on) {
    const sp = hypot3(lv.x, lv.y, lv.z) || 1;
    const path = Math.asin(clamp(lv.y / sp, -0.9, 0.9));
    // (the nose attitude at hand-over, e.g. rotated ~13° on the take-off roll, eases into the trim angle of attack
    // instead of snapping to the flight path)
    _f.set(0, 0, 1).applyQuaternion(v.quat);
    A = v._assist = { on: true, heading: v.yaw, path, bank: 0, speed: sp, aoa: clamp(Math.asin(clamp(_f.y, -1, 1)) - path, -0.1, 0.35) };
  }
  const throttle = clamp(c.throttle, 0, 1) * (v.thrustMul ?? 1);
  // Maximum-performance turn (missile defence, a turning fight: v._agile set by the AI each step): up to ~80° of
  // bank (≈ 6 g) and a faster roll, for combat airframes only, and only with the airspeed to carry it.
  const agile = !fl.assisted && v._agile > v.ctx.time;
  const maxB = agile ? clamp(1.22 + (A.speed - fl.stall * 1.6) / (fl.stall * 2), 1.22, 1.4) : (fl.maxBank || P.bank);
  const bankT = clamp(c.roll, -1, 1) * maxB, pathT = clamp(-c.pitch, -1, 1) * P.path;
  const bRate = agile ? 3 : P.bankRate, pRate = agile ? 0.9 : P.pathRate;
  A.bank += clamp(bankT - A.bank, -bRate * dt, bRate * dt);
  A.path += clamp(pathT - A.path, -pRate * dt, pRate * dt);
  if (A.speed < fl.stall) A.path = Math.min(A.path, -0.15 * (1 - A.speed / fl.stall) - 0.02); // too slow: the nose drops
  A.heading += (9.81 * Math.tan(A.bank) / Math.max(A.speed, 15)) * dt;
  const k = fl.thrust / (v.def.maxSpeed * v.def.maxSpeed);
  // Speed brakes (approach): an extra ~4 m/s² of drag while the brake is held.
  const airbrake = c.brake ? 4 : 0;
  // Induced drag of the turn: grows with the load factor n² - 1 (n = 1 / cos bank): a sustained 6 g turn bleeds
  // ~12 m/s², a 2.75 g one ~2.6 m/s² (energy fights: the aircraft that turns hardest slows down).
  const cb = Math.cos(A.bank), n2 = 1 / Math.max(cb * cb, 0.02);
  const induced = fl.assisted ? 0 : 0.35 * (n2 - 1);
  A.speed = Math.max(0, A.speed + (fl.thrust * throttle - k * A.speed * A.speed - 9.81 * Math.sin(A.path) - airbrake - induced) * dt);
  // Angle of attack (display attitude: the nose above the flight path): high and slow nose-up, ~1° at speed, more
  // under g; eases toward its trim value.
  const cbA = Math.max(Math.cos(A.bank), 0.15);
  const aoaT = clamp(0.2 * (fl.stall / Math.max(A.speed, fl.stall * 0.8)) ** 2 / cbA, 0.01, 0.3);
  A.aoa += (aoaT - (A.aoa ?? aoaT)) * Math.min(1, dt * 0.9);
  _e.set(-(A.path + A.aoa), A.heading, -A.bank);
  _qa.setFromEuler(_e);
  body.setRotation({ x: _qa.x, y: _qa.y, z: _qa.z, w: _qa.w }, true);
  body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  const cp = Math.cos(A.path);
  body.setLinvel({ x: Math.sin(A.heading) * cp * A.speed, y: Math.sin(A.path) * A.speed, z: Math.cos(A.heading) * cp * A.speed }, true);
  v.rotorSpeed = throttle;
}


/**
 * Arcade fixed-wing flight model tuned for touch controls.
 *
 * - Thrust along the nose; quadratic drag sized so full throttle settles at
 *   the airframe's top speed.
 * - Lift along the wing's up vector grows with (airspeed / stall speed)², so
 *   banking turns the aircraft and slowing below stall makes it sink.
 * - The flight path is pulled toward where the nose points (the effect of the
 *   wing and tail at speed), which is what makes rate-commanded sticks feel
 *   like flying rather than pushing a rock.
 * - Sticks command pitch / roll / yaw rates; authority fades at low speed and
 *   a stalled nose drops on its own.
 * On the ground the airframe rolls on its landing gear (the shared raycast
 * suspension) with nose-wheel steering and brakes.
 *
 * @param {import('./vehicle.js').Vehicle} v
 * @param {number} dt
 */
export function stepJet(v, dt) {
  const body = v.body, c = v.controls, def = v.def, fl = def.flight;
  const piloted = v.alive && v.seats[0] !== null;
  // Assisted flight once well airborne (and until it is back down near the ground on the way in): transports
  // always, every aircraft flown by the AI (it commands heading and flight-path angle; the player flies the raw
  // rate-commanded model).
  const ai = !!(v.seats[0] && !v.seats[0].isPlayer);
  if (fl.assisted || ai) {
    const A = v._assist;
    // (the wheel rays do not run while assisted: touchdown is detected from the height above the ground)
    if (piloted && v.grounded === 0 && (v.altitude > 4 || (A && A.on && v.altitude > 0.5))) { stepAssisted(v, dt); return; }
    if (A) A.on = false;
  }
  const throttle = piloted ? clamp(c.throttle, 0, 1) : 0;
  v.rotorSpeed = throttle;
  if (body.isSleeping()) {
    if (!piloted) return;
    body.wakeUp();
  }
  // Landing gear: steer with the rudder, brake with zero throttle.
  const braking = !piloted || c.brake || throttle < 0.04;
  v.stepWheels(dt, 0, piloted ? c.yaw : 0, braking);
  // Roll-out: wheel brakes plus spoilers / drag chute slow a landed aircraft at ~8 m/s² (the wheel friction
  // alone let it run off the end of a 440 m strip).
  if (piloted && c.brake && v.grounded > 0) {
    // (over the ground: on a carrier, over her moving deck)
    const lv0 = body.linvel(), gs = v._groundShip, rx = gs ? lv0.x - gs.vel.x : lv0.x, rz = gs ? lv0.z - gs.vel.z : lv0.z, hs = hypot2(rx, rz);
    if (hs > 1) { const dv = Math.min(hs, 8 * dt) / hs, m0 = v.mass; body.applyImpulse({ x: -rx * dv * m0, y: 0, z: -rz * dv * m0 }, true); }
  }

  const S = stateOf(body), lvx = S[7], lvy = S[8], lvz = S[9], avx = S[10], avy = S[11], avz = S[12], Q = /** @type {any} */ (_q);
  Q._x = S[3]; Q._y = S[4]; Q._z = S[5]; Q._w = S[6];
  _f.set(0, 0, 1).applyQuaternion(_q);
  _u.set(0, 1, 0).applyQuaternion(_q);
  _l.set(1, 0, 0).applyQuaternion(_q);
  const speed = hypot3(lvx, lvy, lvz);
  const fs = lvx * _f.x + lvy * _f.y + lvz * _f.z;
  const ratio = clamp(fs / fl.stall, 0, 1.7);
  const onGround = v.grounded > 0;
  const m = v.mass;

  // Thrust and drag.
  const thrust = fl.thrust * throttle * (v.thrustMul ?? 1);
  const k = fl.thrust / (def.maxSpeed * def.maxSpeed);
  let ix = _f.x * thrust - lvx * speed * k, iy = _f.y * thrust - lvy * speed * k, iz = _f.z * thrust - lvz * speed * k;
  // Lift along the wing's up vector.
  // (an assisted transport rolling on its gear at low power makes no lift: it stays down after touchdown)
  // Lift balances the weight (1 g) in steady flight at or above the stall speed; pulling (nose-up stick) loads
  // the wing up to 1.6 g for turns and climbs. (A flat 1.6 g at every cruise speed made every aircraft that was
  // not actively pushing climb without end.) Below the stall speed lift falls away with the square of the speed.
  const pull = piloted ? clamp(-c.pitch, 0, 1) : 0;
  // (a wreck makes no lift: a jet destroyed at speed on the ground does not glide off again)
  const lift = !v.alive || (fl.assisted && onGround && throttle < 0.5) ? 0 : 9.81 * Math.min(ratio * ratio, 1 + 0.6 * pull);
  ix += _u.x * lift; iy += _u.y * lift; iz += _u.z * lift;
  _imp.x = ix * m * dt; _imp.y = iy * m * dt; _imp.z = iz * m * dt;
  body.applyImpulse(_imp, true);

  // Flight-path alignment: bleed off velocity that is not along the nose.
  if (speed > 4 && !onGround) {
    const px = lvx - _f.x * fs, py = lvy - _f.y * fs, pz = lvz - _f.z * fs;
    const frac = 1 - Math.exp(-2.4 * Math.min(ratio, 1) * dt);
    _imp.x = -px * frac * m; _imp.y = -py * frac * m; _imp.z = -pz * frac * m;
    body.applyImpulse(_imp, true);
  }

  // Rate-commanded attitude. Right axis = -left; positive rotation about it raises the nose.
  if (piloted || !onGround) {
    const auth = onGround ? (ratio > 0.82 ? 0.6 : 0) : clamp(0.3 + ratio * 0.7, 0.3, 1);
    const pitchRate = (piloted ? -c.pitch * fl.pitchRate : 0) * auth;
    const rollRate = onGround ? 0 : (piloted ? c.roll * fl.rollRate : 0) * auth;
    const yawRate = onGround ? 0 : (piloted ? c.yaw * fl.yawRate : 0) * auth;
    // A stalled wing lets the nose fall.
    const stallDrop = !onGround && ratio < 0.7 ? (0.7 - ratio) * 1.1 : 0;
    _w.set(0, 0, 0)
      .addScaledVector(_l, -(pitchRate - stallDrop))
      .addScaledVector(_u, yawRate)
      .addScaledVector(_f, rollRate);
    const blend = 1 - Math.exp(-(onGround ? 4 : 6) * dt);
    if (onGround) {
      // Rolling on the gear: only the rotation (pitch) is commanded; the nose wheel steers.
      if (auth > 0) {
        const wl = -(pitchRate - stallDrop);
        const pc = avx * _l.x + avy * _l.y + avz * _l.z;
        const d = (wl - pc) * blend;
        _av.x = avx + _l.x * d; _av.y = avy + _l.y * d; _av.z = avz + _l.z * d;
        body.setAngvel(_av, true);
      }
      // Taxiing slowly: differential braking and power pivot the aircraft on its gear (turning round on a strip).
      if (piloted && throttle > 0.04 && Math.abs(fs) < 4 && Math.abs(c.yaw) > 0.3) {
        const cur = body.angvel();
        // (held at the pivot rate, not blended toward it: the main gear's side friction took most of a blend back
        // each step, leaving ~0.07 rad/s — half a minute to turn onto a runway)
        _av.x = cur.x; _av.y = c.yaw * 0.45; _av.z = cur.z;
        body.setAngvel(_av, true);
      }
    } else {
      _av.x = avx + (_w.x - avx) * blend; _av.y = avy + (_w.y - avy) * blend; _av.z = avz + (_w.z - avz) * blend;
      body.setAngvel(_av, true);
    }
  }
}
