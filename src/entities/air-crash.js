import * as THREE from 'three';
import { clamp } from '../core/math.js';

/**
 * Aircraft going down. An aircraft whose pilot is killed in the air, or that is destroyed in the air, is no longer
 * flown: this replaces its flight model until it hits the ground (or the sea).
 *  - 'pilot'  (the pilot dead, the airframe sound): a jet holds its last throttle and rolls off into a widening
 *             spiral dive as the nose drops; a helicopter's frozen controls let it drift, tilt further and further
 *             and sink until it falls out of the sky. (There is no circling: it always comes down.)
 *  - 'dead'   (destroyed in the air): the wreck tumbles end over end on its momentum, a jet's wings still giving
 *             a little lift, a helicopter none at all.
 * A helicopter whose tail rotor is shot away (pilot alive) also yaws round and round, which its pilot cannot stop
 * (tailSpin). The crash step is a rigid-body model: gravity from the physics world, quadratic drag, what is left of
 * the lift along the wing / disc, and an angular velocity steered toward the failure's roll, pitch and yaw.
 */

const _q = new THREE.Quaternion(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _l = new THREE.Vector3(), _w = new THREE.Vector3();
const _imp = { x: 0, y: 0, z: 0 }, _av = { x: 0, y: 0, z: 0 };
const _bQ = { x: 0, y: 0, z: 0, w: 1 }, _bV = { x: 0, y: 0, z: 0 }, _bW = { x: 0, y: 0, z: 0 };
const rnd = (a, b) => a + Math.random() * (b - a);
const sgn = () => (Math.random() < 0.5 ? -1 : 1);

/** Starts the fall. @param {any} v @param {'pilot'|'dead'} kind */
export function startCrash(v, kind) {
  if (!v.isAircraft || (v.crashing && v.crashing.kind === 'dead')) return false;
  const heli = v.def.kind === 'heli', lv = v.body.linvel();
  const dead = kind === 'dead';
  v.crashing = {
    kind, t: 0, heli,
    // body-frame rates the airframe settles into (rad/s)
    roll: dead ? sgn() * rnd(1.2, 3) : sgn() * (heli ? rnd(0.05, 0.15) : rnd(0.12, 0.35)),
    pitch: dead ? sgn() * rnd(0.6, 2) : -(heli ? rnd(0.03, 0.08) : rnd(0.05, 0.12)),
    yaw: dead ? sgn() * rnd(0.3, 1.5) : heli ? sgn() * rnd(0.1, 0.5) : 0,
    // lift still made (fraction of 1 g at speed), the throttle left on
    lift: dead ? (heli ? 0 : 0.25) : heli ? 0.9 : 0.9,
    thr: dead ? 0 : clamp(v.controls.throttle, 0, 1),
    // a dead pilot's slumped hand: the helicopter's tilt grows (rad/s)
    tilt: heli && !dead ? rnd(0.04, 0.09) : 0,
    speed0: Math.hypot(lv.x, lv.y, lv.z),
  };
  if (v._assist) v._assist.on = false;
  if (v.body.isSleeping()) v.body.wakeUp();
  return true;
}

/** One fixed step of the fall (in place of the flight model). */
export function stepCrash(v, dt) {
  const C = v.crashing, body = v.body, def = v.def, m = v.mass;
  C.t += dt;
  const q = body.rotation(_bQ), lv = body.linvel(_bV), av = body.angvel(_bW);
  _q.set(q.x, q.y, q.z, q.w);
  _f.set(0, 0, 1).applyQuaternion(_q);
  _u.set(0, 1, 0).applyQuaternion(_q);
  _l.set(1, 0, 0).applyQuaternion(_q);
  const speed = Math.hypot(lv.x, lv.y, lv.z);
  let ix = 0, iy = 0, iz = 0;
  if (C.heli) {
    // the rotor runs down (dead) or keeps turning on its frozen collective, sinking more and more as it tilts
    v.rotorSpeed = Math.max(0, v.rotorSpeed - dt * (C.kind === 'dead' ? 0.8 : 0.05));
    C.lift = C.kind === 'dead' ? 0 : Math.max(0.35, C.lift - dt * 0.02);
    const up = Math.max(0, _u.y);
    const L = 9.81 * C.lift * v.rotorSpeed / Math.max(0.6, up);
    ix += _u.x * L; iy += _u.y * L; iz += _u.z * L;
    const k = 0.13;
    ix -= lv.x * k; iz -= lv.z * k; iy -= lv.y * Math.abs(lv.y) * 0.004;
    // the tilt grows: roll and pitch rates build with time
    C.roll += Math.sign(C.roll || 1) * C.tilt * dt; C.pitch += Math.sign(C.pitch || -1) * C.tilt * 0.6 * dt;
  } else {
    const fl = def.flight;
    const fs = lv.x * _f.x + lv.y * _f.y + lv.z * _f.z, ratio = clamp(fs / fl.stall, 0, 1.6);
    const thrust = fl.thrust * C.thr * (v.thrustMul ?? 1), kd = fl.thrust / (def.maxSpeed * def.maxSpeed);
    ix += _f.x * thrust - lv.x * speed * kd; iy += _f.y * thrust - lv.y * speed * kd; iz += _f.z * thrust - lv.z * speed * kd;
    const L = 9.81 * Math.min(ratio * ratio, 1) * C.lift;
    ix += _u.x * L; iy += _u.y * L; iz += _u.z * L;
    // the airframe still weathervanes into the airflow (much less once it tumbles)
    if (speed > 4) {
      const px = lv.x - _f.x * fs, py = lv.y - _f.y * fs, pz = lv.z - _f.z * fs;
      const frac = 1 - Math.exp(-(C.kind === 'dead' ? 0.4 : 1.8) * Math.min(ratio, 1) * dt);
      _imp.x = -px * frac * m; _imp.y = -py * frac * m; _imp.z = -pz * frac * m;
      body.applyImpulse(_imp, true);
    }
    // the spiral tightens; the nose drops further as the speed builds
    C.roll *= 1 + dt * 0.08;
    if (C.kind === 'pilot') C.pitch = Math.max(-0.45, C.pitch - dt * 0.015);
    v.rotorSpeed = C.thr;
  }
  _imp.x = ix * m * dt; _imp.y = iy * m * dt; _imp.z = iz * m * dt;
  body.applyImpulse(_imp, true);
  // attitude: body rates steered toward the failure's (pitch about −left, yaw about up, roll about the nose)
  _w.set(0, 0, 0).addScaledVector(_l, -C.pitch).addScaledVector(_u, C.yaw).addScaledVector(_f, C.roll);
  const blend = 1 - Math.exp(-(C.kind === 'dead' ? 1.5 : 2.5) * dt);
  _av.x = av.x + (_w.x - av.x) * blend; _av.y = av.y + (_w.y - av.y) * blend; _av.z = av.z + (_w.z - av.z) * blend;
  body.setAngvel(_av, true);
}

/**
 * Helicopter with its tail rotor gone (pilot alive): the torque of the main rotor turns the airframe round and
 * round; the pilot keeps pitch and roll. Added to the flight model's yaw. @returns {number} yaw rate to impose
 */
export function tailSpinRate(v) {
  if (!v._tailSpin) v._tailSpin = (Math.random() < 0.5 ? -1 : 1) * rnd(2.2, 3.4);
  return v._tailSpin * Math.min(1, v.rotorSpeed);
}
