// Procedural gait lab: drives a stand-in soldier through scenarios and poses him with the real rig (poseSoldier +
// gait.ts). Exports the scenarios and a runner (gait-tests.mjs, gait-film.mjs use them).
//   node tools/gait-lab.mjs [scenario]   — prints per-scenario metrics
import * as THREE from 'three';
import { poseSoldier, PoseCtx, BONE } from '../src/entities/soldier-rig.js';
import { gaitReset, gaitStats, gaitSwinging } from '../src/entities/gait.ts';

export const FACTION = { rifles: ['ak47'], launcher: 'rpg7' };
const flat = () => 0;
const stairs = (x, z) => (z > 2 ? Math.min(8, Math.floor((z - 2) / 0.3) + 1) * 0.17 : 0);
const slope = (k) => (x, z) => z * k;

/** A scenario: ground(x, z), duration, and the command each frame: (s, t) → sets s.moveX / moveZ / yaw / stance … */
export const GSCEN = {
  stand: { T: 4, cmd() {} },
  walk: { T: 6, cmd(s, t) { s.moveZ = t > 0.5 ? 1.4 : 0; } },
  jog: { T: 6, cmd(s, t) { s.moveZ = t > 0.5 ? 3.2 : 0; } },
  run: { T: 6, cmd(s, t) { s.moveZ = t > 0.5 ? 5 : 0; } },
  sprint: { T: 6, cmd(s, t) { s.moveZ = t > 0.5 ? 6.5 : 0; s.sprinting = t > 0.5; } },
  stop: { T: 6, cmd(s, t) { s.moveZ = t > 0.5 && t < 3 ? 4 : 0; } },
  strafe: { T: 6, cmd(s, t) { s.moveX = t > 0.5 ? 2 : 0; } },
  back: { T: 6, cmd(s, t) { s.moveZ = t > 0.5 ? -1.5 : 0; } },
  turnInPlace: { T: 5, cmd(s, t) { s.yaw = t > 1 ? Math.min(Math.PI / 2, (t - 1) * 2) : 0; } },
  circle: { T: 8, cmd(s, t) { s.yaw = t * 0.6; s.moveX = Math.sin(s.yaw) * 2.5; s.moveZ = Math.cos(s.yaw) * 2.5; } },
  crouchWalk: { T: 6, cmd(s, t) { s.stance = 1; s.moveZ = t > 0.5 ? 1.2 : 0; } },
  stairs: { T: 7, ground: stairs, cmd(s, t) { s.moveZ = t > 0.5 ? 1.2 : 0; } },
  slope: { T: 6, ground: slope(0.3), cmd(s, t) { s.moveZ = t > 0.5 ? 1.6 : 0; } },
  limp: { T: 6, limp: 1, cmd(s, t) { s.moveZ = t > 0.5 ? 1.0 : 0; } },
};

export function makeSoldier() {
  return {
    id: 0, team: 0, alive: true, downed: false, pow: 0, isPlayer: false, vehicle: null, ragdollPose: false, transT: 0, transPath: null,
    parachute: false, rappel: false, grounded: true, pitch: 0, yaw: 0, stance: 0, speed: 0, sprinting: false, walkPhase: 0,
    moveX: 0, moveZ: 0, pos: new THREE.Vector3(0, 0, 0), dragBy: -1, alert: true, muzzleFlash: 0, signalUntil: -1, launcher: null,
    camDist2: 25, weapon: { id: 'ak47', reloading: false, reloadProgress: 0, reloadEmpty: false, ammo: 30 }, weapons: [],
  };
}

const _m = new THREE.Matrix4(), _p = new THREE.Vector3();
/**
 * Runs scenario `name` at `hz` frames per second; calls frame(t, s, joints, bones) after each pose.
 * joints: 15 × xyz (pelvis, neck, head, L shoulder / elbow / hand, R …, L hip / knee / foot, R …).
 */
export function runGait(name, frame, hz = 60) {
  const sc = GSCEN[name], gnd = sc.ground || flat;
  PoseCtx.terrain = { height: gnd };
  PoseCtx.ground = (x, z) => gnd(x, z);
  const W = new Uint16Array(4), M = new Float32Array(4);
  if (sc.limp !== undefined) { W[0] = sc.limp ? 2 : 1; M[0] = 0.5; }
  PoseCtx.wounds = W; PoseCtx.mobility = M;
  const s = makeSoldier(), bones = new Float32Array(19 * 16), joints = new Float32Array(45);
  gaitReset(0);
  const dt = 1 / hz;
  for (let i = 0; i <= Math.round(sc.T * hz); i++) {
    const t = i * dt;
    s.moveX = s.moveZ = 0;
    sc.cmd(s, t);
    s.speed = Math.hypot(s.moveX, s.moveZ);
    s.vx = s.moveX; s.vz = s.moveZ;
    s.pos.x += s.moveX * dt; s.pos.z += s.moveZ * dt; s.pos.y = gnd(s.pos.x, s.pos.z);
    s.walkPhase += s.speed * dt * 2.1;
    poseSoldier(s, FACTION, t, bones, 0, joints);
    frame(t, s, joints, bones);
  }
}

/** Metrics of a scenario: foot skate in stance (m), worst leg stretch, steps, cadence, step length, pelvis height. */
export function measure(name) {
  const prev = new Float64Array(6), was = new Uint8Array(2);
  let skate = 0, stretch = 0, minHip = 9, maxHip = 0, below = 0, steps0 = gaitStats.steps, idle0 = gaitStats.idleSteps;
  let dist = 0, t0 = -1, t1 = 0;
  const z0 = { v: 0 };
  runGait(name, (t, s, J) => {
    for (let f = 0; f < 2; f++) {
      const o = (9 + f * 3) * 3, h = o, a = o + 6;
      const fx = J[a], fy = J[a + 1], fz = J[a + 2];
      // planted: the foot did not lift this frame (within 2 mm of the ground) — then it must not slide
      const gy = (GSCEN[name].ground || (() => 0))(fx, fz);
      const planted = !gaitSwinging(0, f);
      if (planted && was[f] && t > 0.6 && fy - gy < 0.035) skate = Math.max(skate, Math.hypot(fx - prev[f * 3], fz - prev[f * 3 + 2]));
      was[f] = planted ? 1 : 0;
      prev[f * 3] = fx; prev[f * 3 + 1] = fy; prev[f * 3 + 2] = fz;
      const L = Math.hypot(J[h] - fx, J[h + 1] - fy, J[h + 2] - fz);
      stretch = Math.max(stretch, L);
      if (fy < gy - 0.005) below++;
    }
    if (t > 2) { minHip = Math.min(minHip, J[1] - s.pos.y); maxHip = Math.max(maxHip, J[1] - s.pos.y); if (t0 < 0) { t0 = t; z0.v = Math.hypot(s.pos.x, s.pos.z); } t1 = t; dist = Math.hypot(s.pos.x, s.pos.z) - z0.v; }
  });
  const steps = gaitStats.steps - steps0, idle = gaitStats.idleSteps - idle0;
  return { skate, stretch, steps, idle, below, minHip, maxHip, dist, span: t1 - t0 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv[2];
  for (const name of Object.keys(GSCEN)) {
    if (only && name !== only) continue;
    const m = measure(name);
    console.log(`${name.padEnd(12)} skate ${(m.skate * 1000).toFixed(1)} mm  stretch ${m.stretch.toFixed(3)}  steps ${m.steps} idle ${m.idle}  below ${m.below}  pelvis ${m.minHip.toFixed(2)}..${m.maxHip.toFixed(2)}`);
  }
}
