import * as THREE from 'three';
import { angleDelta, clamp, smoothstep } from '../core/math.js';
import { WEAPON_MODELS } from './models/weapon-models.js';
import { CATS } from '../weapons/arsenal-data.js';
import { gaitUpdate, gaitCarry, GaitOut, GAIT_CAP } from './gait.ts';

/** The torso's axes while the arms are placed. */
const _tRight = new THREE.Vector3(), _tUp = new THREE.Vector3(), _tFwd = new THREE.Vector3();

/** Bone slots of the soldier skeleton (body parts, carried kit, accessories). */
export const BONE = {
  PELVIS: 0, TORSO: 1, HEAD: 2, UARM_L: 3, FARM_L: 4, UARM_R: 5, FARM_R: 6,
  THIGH_L: 7, SHIN_L: 8, THIGH_R: 9, SHIN_R: 10,
  RIFLE_A: 11, MAG_A: 12, RIFLE_B: 13, MAG_B: 14, LAUNCHER: 15, ROCKET: 16, PACK: 17, CHUTE: 18,
};
export const BONE_COUNT = 19;

/** Skeleton dimensions (metres). */
export const RIG = {
  hipY: 0.86, waist: 0.12, neck: 0.5, shoulderX: 0.25, shoulderY: 0.4,
  upperArm: 0.3, foreArm: 0.31, hipX: 0.11, hipDrop: 0.05, thigh: 0.4, shin: 0.39,
  aimY: 1.41, seatHip: 0.14,
};

// Scratch objects (the rig never allocates per frame).
const _m = Array.from({ length: 12 }, () => new THREE.Matrix4());
const [_root, _pelvis, _torso, _head, _aim, _w, _t1, _t2, _limb, _mag, _frame, _yawRoot] = _m;
/** Crouch: pelvis drop and leg fold. Prone: body pitched forward about the feet. */
const CROUCH_DROP = 0.28, PRONE_PITCH = 1.45;
/** Kneeling: pelvis height (right knee on the ground under the hip). */
const KNEEL_HIP = 0.49;
const _v = Array.from({ length: 16 }, () => new THREE.Vector3());
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _one = new THREE.Vector3(1, 1, 1);
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const KEY = Array.from({ length: 12 }, () => new THREE.Vector3());

const tr = (m, x, y, z) => m.multiply(_t1.makeTranslation(x, y, z));
const rx = (m, a) => (a ? m.multiply(_t1.makeRotationX(a)) : m);
const ry = (m, a) => (a ? m.multiply(_t1.makeRotationY(a)) : m);
const rz = (m, a) => (a ? m.multiply(_t1.makeRotationZ(a)) : m);
const at = (m, p, out) => out.set(p[0], p[1], p[2]).applyMatrix4(m);

/**
 * Two-bone IK. Places the elbow on the side of `pole`.
 * @returns {THREE.Vector3} the (possibly clamped) hand position in `hand`
 */
export function ik(shoulder, target, a, b, pole, elbow, hand) {
  const d = _v[14].subVectors(target, shoulder);
  let len = d.length();
  if (len < 1e-5) { d.set(0, -1, 0); len = 1e-5; }
  d.multiplyScalar(1 / len);
  len = clamp(len, Math.abs(a - b) + 0.02, a + b - 0.002);
  hand.copy(shoulder).addScaledVector(d, len);
  const cosA = clamp((a * a + len * len - b * b) / (2 * a * len), -1, 1);
  const n = _v[15].subVectors(pole, shoulder);
  n.addScaledVector(d, -n.dot(d));
  if (n.lengthSq() < 1e-8) n.set(0, -1, 0).addScaledVector(d, -d.y);
  n.normalize();
  elbow.copy(shoulder).addScaledVector(d, a * cosA).addScaledVector(n, a * Math.sqrt(1 - cosA * cosA));
  return hand;
}

/** Bone matrix for a limb hanging from joint `p` to joint `q` (geometry runs along -Y). */
export function limbMatrix(p, q, fwdHint, out) {
  _y.subVectors(p, q);
  if (_y.lengthSq() < 1e-10) _y.set(0, 1, 0);
  _y.normalize();
  _x.crossVectors(_y, fwdHint);
  if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
  _x.normalize();
  _z.crossVectors(_x, _y);
  out.makeBasis(_x, _y, _z).setPosition(p);
  return out;
}

/** Smoothstep keyframe track over points. @param {number[]} times */
function track(times, pts, n, t, out) {
  if (t <= times[0]) return out.copy(pts[0]);
  for (let i = 0; i < n - 1; i++) {
    if (t <= times[i + 1]) return out.lerpVectors(pts[i], pts[i + 1], smoothstep(times[i], times[i + 1], t));
  }
  return out.copy(pts[n - 1]);
}

/**
 * @typedef {Object} HoldParams
 * @property {number} reloadT   0..1 progress, or -1 when not reloading
 * @property {boolean} empty    reload from an empty magazine (racks the bolt)
 * @property {boolean} loaded   launcher has a rocket seated
 * @property {number} sprint    0..1 port-arms carry
 * @property {number} low       0..1 relaxed low-ready carry
 * @property {number} kick      0..1 recoil
 * @property {number} ads       0..1 aim down sights (first person only)
 * @property {boolean} fp       first-person frame
 * @property {number} [lhx]     support-hand offset from the gun's support point (grip; weapon frame)
 * @property {number} [lhy]
 * @property {number} [lhz]
 * @property {number} [cant]    gun roll (gun angle / one-handed cant)
 * @property {number} [act]     arm action: 1 inspect, 2 ammo check, 3 weapon switch, 6 fumbled gun picked back up
 * @property {number} [actT]    0..1 through the arm action
 * @property {number} [drop]    0..1 a strapped gun let go to hang on its sling
 */

/**
 * Weapon placement and hand/magazine targets in the aim frame (third person)
 * or view frame (first person). Writes the weapon matrix to `outW`, the
 * magazine matrix to `outMag` (returns its state) and hand targets.
 * @param {import('./models/weapon-models.js').WeaponModel} model
 * @param {HoldParams} p
 * @returns {'attached'|'hand'|'hidden'} magazine / rocket state
 */
export function holdWeapon(model, p, outW, outMag, rightHand, leftHand) {
  const launcher = model.kind === 'launcher';
  const hold = p.fp ? model.holdFP : model.hold;
  let px = hold[0], py = hold[1], pz = hold[2], yaw = 0, pitch = 0, roll = p.cant || 0;
  if (p.fp && p.ads > 0) {
    px += (-model.sight[0] - px) * p.ads; py += (-model.sight[1] - py) * p.ads; pz += (-model.sight[2] - pz) * p.ads;
  }
  // Carries.
  if (p.low > 0) { pitch -= 0.5 * p.low; yaw += 0.3 * p.low; px += 0.04 * p.low; py -= 0.06 * p.low; pz -= 0.06 * p.low; }
  if (p.sprint > 0) { pitch += 0.55 * p.sprint; yaw += 0.95 * p.sprint; px += 0.14 * p.sprint; py -= 0.08 * p.sprint; pz -= 0.14 * p.sprint; }
  pz -= 0.035 * p.kick; pitch += 0.07 * p.kick;
  // Arm actions.
  const act = p.act | 0, aT = p.actT || 0;
  let handOff = 0, ammoChk = 0;
  if (act === 1) {
    // inspect: turn the gun to show its left side, roll it over to the right, bring it back
    const e = smoothstep(0, 0.18, aT) * (1 - smoothstep(0.82, 1, aT)), over = smoothstep(0.4, 0.62, aT);
    yaw -= (0.75 - 1.4 * over) * e; roll += (0.35 + 0.5 * over) * e; pitch += 0.15 * e;
    px -= 0.07 * e; py += 0.04 * e; pz -= 0.08 * e;
  } else if (act === 2) {
    // ammo check: tilt the gun, the support hand pulls the magazine a little and seats it again
    const e = smoothstep(0, 0.2, aT) * (1 - smoothstep(0.8, 1, aT));
    roll += 0.5 * e; pitch += 0.12 * e; px -= 0.04 * e; py += 0.03 * e; pz -= 0.04 * e;
    ammoChk = smoothstep(0.15, 0.35, aT) * (1 - smoothstep(0.65, 0.85, aT));
  } else if (act === 3) {
    // weapon switch: lower one out of view, raise the other
    const b = aT < 0.5 ? smoothstep(0, 0.5, aT) : 1 - smoothstep(0.5, 1, aT);
    py -= 0.32 * b; pitch -= 0.9 * b; roll += 0.3 * b; px += 0.05 * b;
  } else if (act === 6) {
    // fumbled (no strap): it slips out of the hands and falls, then is picked back up from below
    const f = aT < 0.25 ? smoothstep(0, 0.25, aT) : aT < 0.7 ? 1 : 1 - smoothstep(0.7, 1, aT);
    py -= 0.6 * f; pitch -= 1.2 * f; roll -= 0.6 * f; pz -= 0.1 * f;
    handOff = aT < 0.25 ? smoothstep(0, 0.12, aT) : aT < 0.7 ? 1 - smoothstep(0.5, 0.7, aT) : 0;
  } else if (act === 7) {
    // patting out burning clothes: the gun swings down, both hands slap at the chest and thighs
    const e = smoothstep(0, 0.15, aT) * (1 - smoothstep(0.85, 1, aT));
    py -= 0.35 * e; pitch -= 1.1 * e; roll += 0.4 * e;
    handOff = e;
  }
  const dr = p.drop || 0;
  if (dr > 0) {
    // let go on its sling: it swings down onto the chest, muzzle low; the hands fall away to the sides
    py -= 0.3 * dr; pitch -= 1.25 * dr; roll += 0.35 * dr; px -= 0.06 * dr; pz -= 0.05 * dr;
    handOff = Math.max(handOff, dr);
  }
  const r = p.reloadT;
  if (r >= 0 && !launcher) {
    const c = smoothstep(0, 0.14, r) * (1 - smoothstep(0.84, 0.97, r));
    roll += 0.55 * c; pitch += 0.22 * c; px += 0.03 * c; py -= 0.05 * c; pz -= 0.06 * c;
    if (p.fp) { py += 0.03 * c; px -= 0.05 * c; }
  } else if (r >= 0) {
    const l = smoothstep(0, 0.15, r) * (1 - smoothstep(0.85, 1, r));
    pitch -= 0.42 * l; px += 0.04 * l; py -= 0.14 * l; pz -= 0.1 * l;
  }
  outW.makeTranslation(px, py, pz);
  _q.setFromEuler(_e.set(-pitch, yaw, roll, 'YXZ'));
  outW.multiply(_t2.makeRotationFromQuaternion(_q));

  at(outW, model.grip, rightHand);
  const sp = model.support;
  const S = KEY[0].set(sp[0] + (p.lhx || 0), sp[1] + (p.lhy || 0), sp[2] + (p.lhz || 0)).applyMatrix4(outW);
  const wellX = model.magWell[0], wellY = model.magWell[1], wellZ = model.magWell[2];
  const g = model.magGrab;
  let state = 'attached';
  if (r < 0 && ammoChk > 0 && !launcher) {
    // (the magazine follows the hand a few centimetres out of the well)
    const G = at(outW, [wellX + g[0], wellY + g[1] - 0.06 * ammoChk, wellZ + g[2]], KEY[1]);
    leftHand.lerpVectors(S, G, Math.min(1, ammoChk * 2));
    if (ammoChk > 0.5) state = 'hand';
  } else if (r < 0) {
    leftHand.copy(S);
    if (launcher && !p.loaded) state = 'hidden';
  } else if (!launcher) {
    const G = at(outW, [wellX + g[0], wellY + g[1], wellZ + g[2]], KEY[1]);
    const Go = at(outW, [wellX + g[0], wellY + g[1] - 0.12, wellZ + g[2] + 0.04], KEY[2]);
    const P = p.fp ? KEY[3].set(0.16, -0.5, 0.12) : KEY[3].set(0.06, -0.25, 0.22);
    const In = at(outW, [wellX + g[0], wellY + g[1] - 0.08, wellZ + g[2] + 0.06], KEY[4]);
    const C0 = at(outW, [model.charge[0], model.charge[1] + 0.05, model.charge[2] + 0.02], KEY[5]);
    const C = at(outW, model.charge, KEY[6]);
    const Cb = at(outW, [model.charge[0], model.charge[1], model.charge[2] - 0.09], KEY[7]);
    if (p.empty) track([0, 0.14, 0.2, 0.3, 0.38, 0.46, 0.6, 0.68, 0.74, 0.78, 0.83, 0.95], [S, G, G, Go, P, P, In, G, C0, C, Cb, S], 12, r, leftHand);
    else track([0, 0.14, 0.2, 0.3, 0.38, 0.46, 0.6, 0.68, 0.86], [S, G, G, Go, P, P, In, G, S], 9, r, leftHand);
    state = r < 0.2 || r >= 0.68 ? 'attached' : r < 0.36 || r >= 0.42 ? 'hand' : 'hidden';
  } else {
    const B = p.fp ? KEY[1].set(0.12, 0.2, -0.25) : KEY[1].set(0.06, 0.14, -0.3);
    const A = at(outW, [wellX + g[0], wellY + g[1], wellZ + g[2] + 0.32], KEY[2]);
    const I = at(outW, [wellX + g[0], wellY + g[1], wellZ + g[2]], KEY[3]);
    track([0, 0.12, 0.26, 0.46, 0.66, 0.74, 0.9], [S, B, B, A, I, I, S], 7, r, leftHand);
    state = r < 0.24 ? 'hidden' : r < 0.7 ? 'hand' : 'attached';
  }
  if (handOff > 0) {
    // hands off the gun: they hang by the sides (first person: low in the view)
    let ry = p.fp ? -0.55 : -0.45, ly = ry, rz = p.fp ? 0.1 : 0.05, lz = rz;
    if (act === 7) {
      // alternating slaps, high (chest) and low (thighs), ~5 a second
      const ph = aT * 6 * Math.PI;
      ry = -0.32 - 0.18 * Math.max(0, Math.sin(ph)); ly = -0.32 - 0.18 * Math.max(0, -Math.sin(ph));
      rz = 0.22 + 0.06 * Math.cos(ph); lz = 0.22 - 0.06 * Math.cos(ph);
    }
    rightHand.lerp(KEY[8].set(p.fp ? 0.2 : 0.18, ry, rz), handOff);
    leftHand.lerp(KEY[9].set(p.fp ? -0.2 : -0.18, ly, lz), handOff);
  }
  if (state === 'attached') outMag.copy(outW).multiply(_t2.makeTranslation(wellX, wellY, wellZ));
  else if (state === 'hand') {
    outMag.copy(outW).setPosition(0, 0, 0).premultiply(_t2.makeTranslation(leftHand.x, leftHand.y, leftHand.z));
    outMag.multiply(_t2.makeTranslation(-g[0], -g[1], -g[2]));
  }
  return state;
}

const ZERO16 = new Float32Array(16);
const _hold = /** @type {HoldParams} */ ({ reloadT: -1, empty: false, loaded: true, sprint: 0, low: 0, kick: 0, ads: 0, fp: false });

/**
 * Maps a weapon id to its bone slots by loadout slot: primary on the RIFLE bones, the sidearm (pistol / light SMG)
 * on the second rifle bones, heavy utility (launchers, anti-drone, tools) on the launcher bones.
 * @param {{launcher: string}} faction
 */
export function weaponBones(faction, id, out = _wbOut) {
  const m = WEAPON_MODELS[id], cat = m && m.cat ? CATS[m.cat] : null, ls = cat ? cat.slot : '';
  if (ls === 'heavy' || id === faction.launcher) { out[0] = BONE.LAUNCHER; out[1] = BONE.ROCKET; }
  else if (ls === 'secondary') { out[0] = BONE.RIFLE_B; out[1] = BONE.MAG_B; }
  else { out[0] = BONE.RIFLE_A; out[1] = BONE.MAG_A; }
  return out;
}
const _wbOut = [0, 0];

/**
 * M2-2 pose context, set once by the soldier renderer: the active ragdoll's per-body offsets θ (soldier × 16 bodies ×
 * xyz) and awake flags, the recoil solver's muzzle climb, the director's physical action per soldier (PhysAct) and
 * the terrain (slope foot placement). poseSoldier reads them without allocating; null = M1 behaviour.
 */
/**
 * Non-combat unit (NCU) poses (soldier.ncuAct, set by the job's state machine — hospital.js): hands busy with the
 * job instead of a weapon. SIT / TYPE / PILOT / BENCH are seated (on a chair, in the cockpit, on a bench: the
 * script pins him at the seat); the rest stand or walk on the procedural gait (TEND kneels).
 */
export const NCU_ACT = { SIT: 1, TYPE: 2, PILOT: 3, DOCS: 4, SUPPORT: 5, CARRY: 6, TEND: 7, WALK: 8, LEAN: 9, BENCH: 10 };
/** Pelvis height above a chair-seated NCU's feet: soldier.pos.y = floor + NCU_SEAT_Y. */
export const NCU_SEAT_Y = 0.4;
export const PoseCtx = { theta: null, awake: null, muzzle: null, act: null, terrain: null, ground: null, wounds: null, mobility: null };
/** Procedural gait input (reused; gait.ts). */
const _gd = new THREE.Matrix4(), _gdi = new THREE.Matrix4();
/** The ship he stands on moved since his last pose: carry his planted feet with it (no walking in place). */
function shipCarry(s, id) {
  const sh = s.ship || (s.pinned ? s.navalShip : null);
  if (!sh || !sh.mat) { s._gShip = null; return; }
  if (s._gShip === sh) {
    _gd.multiplyMatrices(sh.mat, _gdi.copy(s._gMat).invert());
    gaitCarry(id, _gd.elements);
  } else { s._gShip = sh; if (!s._gMat) s._gMat = new THREE.Matrix4(); }
  s._gMat.copy(sh.mat);
}
const _gi = { id: 0, x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, crouch: 0, sprint: false, limp: -1, limpK: 0 };
const _groundT = (x, z) => PoseCtx.terrain.height(x, z);
/** PhysAct values poseSoldier turns into postures (agent-state.ts). */
const ACT = { BUDDY_DRAG: 4, CPR: 5, PLAY_DEAD: 6, SURRENDER: 7, FAST_ROPE: 9, ESCORTED: 21 };
const LEG_LEN = RIG.thigh + RIG.shin;

/**
 * Procedural upper body, per soldier (ids < UB_CAP; no allocation): breathing (faster after exertion), the head
 * glancing about when nothing is going on and making small saccades on the aim when alert, and personal posture
 * traits (slouch, head tilt, how he carries his rifle) so no two men stand or walk alike.
 */
const UB_CAP = 4096;
const UB = new Float32Array(UB_CAP * 8); // t, headYaw, headPitch, glanceAt, glanceYaw, glancePitch, breath, exertion
const UBo = { hy: 0, hp: 0, br: 0, ex: 0 };
const hashU = (i, k) => (((i + 1) * k) % 1 + 1) % 1;
function upperBody(id, time, alert, speed, sprint) {
  const o = id * 8;
  let dt = time - UB[o];
  if (!(dt >= 0 && dt < 0.5)) { dt = 0; UB[o + 3] = time + hashU(id, 0.7548776662) * 3; UB[o + 1] = UB[o + 2] = UB[o + 4] = UB[o + 5] = 0; UB[o + 6] = hashU(id, 0.5698402910) * 6.28; UB[o + 7] = 0; }
  UB[o] = time;
  // exertion builds while running, fades over ~15 s; breathing quickens with it
  UB[o + 7] += ((sprint ? 1 : speed > 2.5 ? 0.5 : 0) - UB[o + 7]) * Math.min(1, dt * (sprint ? 0.25 : 0.07));
  UB[o + 6] += dt * (1.5 + 2.4 * UB[o + 7]) * (0.9 + hashU(id, 0.3247179572) * 0.2);
  if (time >= UB[o + 3]) {
    const r1 = hashU(id + Math.floor(time * 7.3), 0.6180339887), r2 = hashU(id + Math.floor(time * 3.1), 0.4142135624);
    if (alert) { UB[o + 4] = (r1 - 0.5) * 0.12; UB[o + 5] = (r2 - 0.5) * 0.08; UB[o + 3] = time + 0.5 + r2 * 1.1; }
    else if (r1 < 0.3) { UB[o + 4] = 0; UB[o + 5] = 0; UB[o + 3] = time + 1.5 + r2 * 3; }
    else { UB[o + 4] = (r1 - 0.65) * 1.6; UB[o + 5] = -0.22 + r2 * 0.3; UB[o + 3] = time + 1.8 + r2 * 3.7; }
  }
  const k = 1 - Math.exp(-dt * (alert ? 9 : 4.5));
  UB[o + 1] += (UB[o + 4] - UB[o + 1]) * k; UB[o + 2] += (UB[o + 5] - UB[o + 2]) * k;
  UBo.hy = UB[o + 1]; UBo.hp = UB[o + 2]; UBo.br = Math.sin(UB[o + 6]); UBo.ex = UB[o + 7];
  return UBo;
}

/** NCU hands (soldier.ncuAct): where the job puts them (no allocation). */
function ncuHands(s, a, time, L, R) {
  const id = s.id, ph = s.walkPhase || 0, mv = Math.min(1, (s.speed || 0) / 1.5);
  if (a === 1 || a === 10) {
    // SIT at a desk: hands resting on it (now and then the right one reaches for a paper); BENCH: hands on the knees
    if (a === 10) { L.set(0.17, 0.2, 0.36).applyMatrix4(_yawRoot); R.set(-0.17, 0.2, 0.36).applyMatrix4(_yawRoot); return; }
    const r = Math.max(0, Math.sin(time * 0.45 + id * 1.7)) ** 6;
    L.set(0.2, 0.38, 0.4).applyMatrix4(_yawRoot); R.set(-0.2 + r * 0.12, 0.38 + r * 0.05, 0.4 + r * 0.1).applyMatrix4(_yawRoot);
  } else if (a === 2) {
    // TYPE: both hands on the keyboard, fingers working (small quick dabs), the hands drifting along the keys
    for (const [H, sd] of [[L, 1], [R, -1]]) {
      const tap = Math.max(0, Math.sin(time * 19 + sd * 2.1 + id)) * 0.014 + Math.max(0, Math.sin(time * 13 + sd * 0.7 + id * 3)) * 0.008;
      H.set(sd * 0.11 + Math.sin(time * 0.9 + sd + id) * 0.02, 0.4 + tap, 0.42).applyMatrix4(_yawRoot);
    }
  } else if (a === 3) {
    // PILOT: right hand on the cyclic (small corrections), left on the collective
    _frame.copy(_root); tr(_frame, 0, RIG.seatHip + RIG.waist + RIG.shoulderY, 0);
    R.set(Math.sin(time * 1.3 + id) * 0.02, -0.2, 0.3 + Math.sin(time * 0.9) * 0.015).applyMatrix4(_frame);
    L.set(0.3, -0.48 + Math.sin(time * 0.5) * 0.02, 0.32).applyMatrix4(_frame);
  } else if (a === 4) {
    // DOCS: a clipboard held at the chest, reading; every few seconds the right hand turns a page
    const f = Math.max(0, Math.sin(time * 1.1 + id * 2.3)) ** 10;
    L.set(0.1, 0.14, 0.3).applyMatrix4(_torso); R.set(-0.12 + f * 0.1, 0.17 + f * 0.12, 0.3 + f * 0.03).applyMatrix4(_torso);
  } else if (a === 5) {
    // SUPPORT: his left arm round the casualty's back (who walks on his left), the right hand holding the man's wrist
    L.set(0.6, 0.3, -0.08).applyMatrix4(_torso); R.set(0.2, 0.0, 0.3).applyMatrix4(_torso);
  } else if (a === 9) {
    // LEAN: the casualty's right arm over the shoulders of the man helping him (on his right), the left hand hanging
    R.set(-0.58, 0.42, -0.02).applyMatrix4(_torso); L.set(0.28, -0.2, 0.08).applyMatrix4(_torso);
  } else if (a === 6) {
    // CARRY: a man across the shoulders — one arm round his legs, the other holding his arm
    L.set(0.22, 0.42, 0.1).applyMatrix4(_torso); R.set(-0.2, 0.36, 0.16).applyMatrix4(_torso);
  } else if (a === 7) {
    // TEND: kneeling at a casualty, hands working low in front (checking a dressing, a pulse)
    for (const [H, sd] of [[L, 1], [R, -1]]) H.set(sd * 0.12 + Math.sin(time * 1.7 + sd + id) * 0.04, 0.42 + Math.sin(time * 2.3 + sd * 2 + id) * 0.03, 0.55).applyMatrix4(_yawRoot);
  } else {
    // WALK: empty hands, arms swinging against the stride
    for (const [H, sd] of [[L, 1], [R, -1]]) H.set(sd * 0.3, -0.13, 0.03 + sd * Math.sin(ph) * 0.16 * mv).applyMatrix4(_torso);
  }
}

/**
 * Poses a soldier: writes BONE_COUNT world matrices into `out` at `off`.
 * @param {import('./soldier.js').Soldier} s
 * @param {{rifles: string[], launcher: string}} faction
 * @param {Float32Array} out
 * @param {number} off
 * @param {Float32Array} [joints] optional 15×3 joint positions (for ragdolls)
 */
export function poseSoldier(s, faction, time, out, off, joints) {
  const V = _v;
  for (let b = 0; b < BONE_COUNT; b++) out.set(ZERO16, off + b * 16);
  const write = (b, m) => m.toArray(out, off + b * 16);
  const veh = s.vehicle;
  // NCU job pose (hands busy; seated on a chair, a bench or in a cockpit without a vehicle of the game's)
  const nA = veh ? 0 : s.ncuAct | 0, nSeat = (nA === 1 || nA === 2 || nA === 3 || nA === 10) && !s.downed && !s.ragdollPose;
  // (walking up a ramp / through a troop door to his seat: on his feet, not yet seated)
  const seated = (veh !== null && !s.ragdollPose && !(s.transT > 0 && s.transPath && s.transWait <= 0)) || nSeat;
  // Exterior rider on a hull: body follows the hull and faces the seat's way, head and rifle follow the look.
  const seatDef = seated && veh ? veh.def.seats[s.seat] : null;
  const rider = seatDef !== null && seatDef.role === 'rider';
  const rPose = rider ? seatDef.pose | 0 : 0;
  const chute = s.parachute && !s.grounded && !seated;
  const rope = s.rappel && !s.grounded && !seated && !chute;
  const pitch = clamp(s.pitch, -1.2, 1.2);
  const ws = s.weapon, model = WEAPON_MODELS[ws.id];
  const launcherInHands = model.kind === 'launcher';
  // M2-2: active ragdoll offsets (null when the soldier's bodies are at rest), muzzle climb, physical action.
  const id = s.id, C = PoseCtx;
  const th = C.theta && id >= 0 && id < C.awake.length && C.awake[id] ? C.theta : null, tb = id * 48;
  const act = C.act && id >= 0 && id < C.act.length && !seated ? C.act[id] : 0;
  // downed (downed.js picks how): on his back, crawling face down (the prone crawl), scooting / sitting up, rolling,
  // in the recovery position, or carried across a rescuer's shoulders
  const dm = s.downed ? s.downMode | 0 : 0;
  const back = s.downed && !seated && !chute && dm !== 1;           // downed: on his back (or a variant of it)
  const limpDead = act === ACT.PLAY_DEAD && !back;                  // playing dead: face down, limp
  const cpr = act === ACT.CPR && s.grounded;
  // (pow 3 is a hospital casualty, not a prisoner: no hands on the head)
  const pow = (act === ACT.SURRENDER || act === ACT.ESCORTED || (s.pow && s.pow !== 3)) && !seated && s.grounded;
  const kneel = cpr || (pow && s.speed < 0.3);
  const drag = act === ACT.BUDDY_DRAG && s.grounded;
  const st0 = seated || chute || !s.grounded ? 0 : kneel ? 0 : s.stance | 0;
  // NCU hands (not for the downed, prisoners, CPR, drags, canopies, ropes)
  const nH = nA && !back && !pow && !limpDead && !cpr && !drag && !chute && !rope ? nA : 0;
  // Kneeling (stance 3): one knee down while still; moving from it is a crouched walk.
  const knee1 = st0 === 3 && s.speed < 0.8 && !drag;
  const stance = st0 === 3 && !knee1 ? 1 : st0;
  // swimming (soldier.js: deep water): face down at the surface, breaststroke arms and a frog kick, every gun slung
  const swim = !!s.swimming && !seated && !back && !chute && !rope;
  const swimT = swim ? (time * (0.5 + Math.min(1, s.speed / 1.6) * 0.4) + hashU(id, 0.3183099)) % 1 : 0;
  const crouch = (stance === 1 || drag) && !swim, prone = (stance === 2 || limpDead || swim) && !back;
  const amp = seated || chute ? 0 : Math.min(1, s.speed / 5) * (prone ? 0.5 : 1);
  const sprint = !seated && !stance && s.sprinting && s.speed > 5.4 && !ws.reloading ? 1 : 0;
  const phase = s.walkPhase;

  let look = 0, rideBob = 0, rideSway = 0;
  // how the seat's compartment holds him (vehicle-interiors.js): lowered, scaled, his knees and the wheel's rim
  const fit = seatDef && veh.visual?.ins?.fit?.[s.seat], mountYaw = seatDef?.turret >= 0 ? veh.mountYaw[seatDef.turret] : 0;
  // Seated inside (driver, pilot, passenger on a bench): the body is fixed to the vehicle — tilting with it, facing
  // the seat's way (forward, or across the compartment on troop benches); the head turns to look. Open gunners
  // (static guns, door guns) still turn with their weapon; gunners under a hatch or in a turret turn with the turret.
  const fixedSeat = seated && !rider && seatDef !== null && !veh.def.static && (seatDef.role !== 'gunner' || fit || veh._hasHatch?.[s.seat]);
  if (fixedSeat) {
    _yawRoot.makeRotationFromQuaternion(veh.quat).setPosition(s.pos.x, s.pos.y, s.pos.z);
    const face = (seatDef.face || 0) + mountYaw;
    ry(_yawRoot, face);
    look = clamp(angleDelta(veh.yaw + face, s.yaw), -1.1, 1.1);
    if (fit) {
      tr(_yawRoot, 0, -fit.drop, 0);
      _yawRoot.multiply(_t1.makeScale(fit.scale, fit.scale, fit.scale));
    }
    const sp = Math.min(1, Math.abs(veh.speed || 0) / 8);
    rideBob = Math.sin(time * 8.1 + s.id * 1.3) * 0.008 * sp;
  } else if (rider) {
    _yawRoot.makeRotationFromQuaternion(veh.quat).setPosition(s.pos.x, s.pos.y, s.pos.z);
    ry(_yawRoot, seatDef.face || 0);
    // Looking around: head and shoulders turn toward the look direction (limited), the body stays put.
    look = clamp(angleDelta(veh.yaw + (seatDef.face || 0), s.yaw), -1.3, 1.3);
    // Riding motion: small jolts with speed, a slow sway.
    const sp = Math.min(1, Math.abs(veh.speed || 0) / 6);
    rideBob = Math.sin(time * 9.3 + s.id * 1.7) * 0.012 * sp + Math.sin(time * 2.1 + s.id) * 0.004;
    rideSway = Math.sin(time * 1.3 + s.id * 0.7) * (0.02 + 0.03 * sp);
  } else _yawRoot.makeRotationY(s.yaw).setPosition(s.pos.x, s.pos.y, s.pos.z);
  // Procedural locomotion (gait.ts): planted feet, pelvis and torso motion, for anyone on his feet.
  const gait = !seated && !prone && !back && !kneel && !knee1 && !limpDead && s.grounded && !chute && !rope && id >= 0 && id < GAIT_CAP && (C.ground || C.terrain);
  const G = GaitOut;
  if (gait) {
    shipCarry(s, id);
    _gi.id = id; _gi.x = s.pos.x; _gi.y = s.pos.y; _gi.z = s.pos.z; _gi.yaw = s.yaw; _gi.vx = s.vx || 0; _gi.vz = s.vz || 0;
    _gi.crouch = crouch ? 1 : 0; _gi.sprint = !!s.sprinting;
    // a leg wound (anatomy): limp on it
    const w = C.wounds && id < C.wounds.length ? C.wounds[id] : 0, lL = w & 17, lR = w & 34;
    _gi.limp = lL && !lR ? 0 : lR && !lL ? 1 : lL && lR ? 0 : -1;
    _gi.limpK = _gi.limp >= 0 ? clamp((C.mobility ? C.mobility[id] : 0.5) * 1.6, 0.4, 1) : 0;
    gaitUpdate(_gi, time, C.ground && s.camDist2 < 3600 ? C.ground : _groundT);
  }
  _root.copy(_yawRoot);
  if (back && dm === 4) { tr(_root, 0, 1.42, 0.05); rz(_root, 1.52); rx(_root, -0.1); }           // carried (fireman's carry)
  else if (back && (dm === 2 || dm === 6)) { tr(_root, 0, 0.08, 0.1); rx(_root, -0.35 - (dm === 2 ? Math.sin(time * 3 + id) * 0.08 : 0)); } // sat up / scooting
  else if (back && (dm === 3 || dm === 8)) { tr(_root, 0, 0.22, 0.86); rx(_root, -PRONE_PITCH); ry(_root, dm === 3 ? time * 2.2 % 6.283 : 0); rz(_root, dm === 8 ? 1.2 : 0); } // rolling / recovery position
  else if (back) { tr(_root, 0, 0.16, 0.86); rx(_root, -PRONE_PITCH); }
  else if (swim) { tr(_root, 0, 0.2 + Math.sin(swimT * 6.2832) * 0.03, -0.86); rx(_root, PRONE_PITCH - 0.12); }
  else if (prone) { tr(_root, 0, 0.2, -0.86); rx(_root, PRONE_PITCH); }
  // Slope adaptation and COM foot placement (standing, near): each foot finds the ground; the pelvis drops for the
  // downhill foot, the uphill knee folds, and the body leans into the slope.
  let footL = 0, footR = 0, pelvisDrop = 0, slopeLean = 0;
  const T = C.terrain;
  if (T && !gait && !seated && !prone && !back && !kneel && !knee1 && s.grounded && !chute && !rope && s.camDist2 < 3600) {
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), px = s.pos.x, pz = s.pos.z;
    const g0 = T.height(px, pz);
    if (Math.abs(g0 - s.pos.y) < 0.08) {
      const dL = T.height(px + cy * RIG.hipX, pz - sy * RIG.hipX) - s.pos.y, dR = T.height(px - cy * RIG.hipX, pz + sy * RIG.hipX) - s.pos.y;
      const k = 1 - Math.min(1, s.speed / 3) * 0.75;
      pelvisDrop = clamp(-Math.min(dL, dR), 0, 0.25) * k;
      footL = clamp(dL * k + pelvisDrop, 0, 0.35); footR = clamp(dR * k + pelvisDrop, 0, 0.35);
      const hF = T.height(px + sy * 0.35, pz + cy * 0.35) - T.height(px - sy * 0.35, pz - cy * 0.35);
      slopeLean = clamp(Math.atan2(hF, 0.7), -0.5, 0.5) * 0.35;
    }
  }
  // --- Hips & spine ----------------------------------------------------------------
  const bob = gait ? G.dy + (crouch ? CROUCH_DROP : 0) : seated || prone || back || knee1 ? 0 : -Math.abs(Math.sin(phase)) * 0.045 * amp;
  // (slope lean, gait or not: the body leans into the hill)
  if (gait && T && s.camDist2 < 3600) {
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), px = s.pos.x, pz = s.pos.z;
    const hF = T.height(px + sy * 0.35, pz + cy * 0.35) - T.height(px - sy * 0.35, pz - cy * 0.35);
    slopeLean = clamp(Math.atan2(hF, 0.7), -0.5, 0.5) * 0.35;
  }
  // CPR: 110 compressions a minute, the whole upper body driving down through straight arms.
  const comp = cpr ? 0.5 + 0.5 * Math.sin(time * 11.5 + id) : 0;
  const sway = rider ? rideSway : gait ? G.roll + Math.sin(time * 1.7 + s.id) * 0.006 : Math.sin(phase) * 0.06 * amp + Math.sin(time * 1.7 + s.id) * 0.01;
  const lean = nH === 2 ? 0.2 : nH === 1 || nH === 10 ? 0.1 : nH === 6 ? 0.28 : nH === 7 ? 0.35 : nH === 4 ? 0.06 : back ? 0 : prone ? -0.25 : rider ? (rPose === 2 ? 0.15 : 0.08) : cpr ? 0.75 + comp * 0.08 : pow ? -0.05 : drag ? 0.45 : knee1 ? 0.12 + slopeLean : gait ? G.leanF + (crouch ? 0.3 : 0) + slopeLean : amp * 0.1 + sprint * 0.2 + (crouch ? 0.3 : 0) + slopeLean;
  const twist = rider ? look : fixedSeat || back || cpr || pow || drag || limpDead ? 0 : seated || chute ? 0 : (launcherInHands ? -0.25 : -0.5) * (1 - sprint) * (prone ? 0.3 : 1);
  const hipH = rider && rPose === 2 ? 0.5 : RIG.seatHip;
  _pelvis.copy(_root);
  tr(_pelvis, gait ? G.dx : 0, seated ? hipH + rideBob : kneel ? 0.5 : knee1 ? KNEEL_HIP : RIG.hipY + bob - (crouch ? CROUCH_DROP : 0) - pelvisDrop, 0);
  // Riders stay seated (hips and legs fixed to the deck); the shoulders and head turn to look.
  rz(_pelvis, sway); ry(_pelvis, rider ? 0 : twist * 0.35 + (gait ? G.yaw : 0));
  if (th) { rx(_pelvis, th[tb]); ry(_pelvis, th[tb + 1]); rz(_pelvis, th[tb + 2]); }
  _torso.copy(_pelvis);
  tr(_torso, 0, RIG.waist, 0);
  // (walking, the shoulders counter-rotate the hips: the chest and the rifle stay on the aim)
  ry(_torso, rider ? look * 0.55 : twist * 0.65 - (gait ? G.yaw : 0)); rx(_torso, lean - (cpr || back ? 0 : pitch * (prone ? 0.05 : 0.12))); rz(_torso, gait ? G.leanS - sway * 0.8 : -sway * 0.5);
  if (th) { rx(_torso, th[tb + 3] + th[tb + 6]); ry(_torso, th[tb + 4] + th[tb + 7]); rz(_torso, th[tb + 5] + th[tb + 8]); }
  // procedural upper body (not for the seated, the prone, casualties, prisoners, CPR)
  const ubOn = id >= 0 && id < UB_CAP && !back && !cpr && !pow && !limpDead && !chute && !rope && !(seated && !rider && nH !== 1 && nH !== 10);
  const U = ubOn ? upperBody(id, time, !!(s.alert || s.isPlayer), s.speed, sprint > 0) : null;
  if (U) {
    // personal posture: a slouch, a set of the shoulders, breathing (deeper after exertion)
    rx(_torso, (hashU(id, 0.1234567) - 0.3) * 0.08 * (prone ? 0 : 1) + U.br * (0.01 + 0.02 * U.ex));
    rz(_torso, (hashU(id, 0.8765432) - 0.5) * 0.05);
  }
  _head.copy(_torso);
  tr(_head, 0, RIG.neck, 0);
  if (back) rx(_head, s.dragBy >= 0 ? -0.5 : -0.15 + Math.sin(time * 0.6 + id) * 0.1);
  else if (cpr || pow || limpDead) rx(_head, pow ? 0.35 : limpDead ? 0.9 : 0.25);
  else {
    ry(_head, (rider ? look * 0.45 : fixedSeat ? look * 0.8 : -twist) + (U ? U.hy : 0));
    rx(_head, -pitch * 0.55 - (lean - pitch * 0.12) * 0.8 - (prone ? PRONE_PITCH - 0.3 : 0) - (U ? U.hp : 0));
    if (U) rz(_head, (hashU(id, 0.3141592) - 0.5) * 0.1);
  }
  if (th) { rx(_head, th[tb + 9]); ry(_head, th[tb + 10]); rz(_head, th[tb + 11]); }
  write(BONE.PELVIS, _pelvis); write(BONE.TORSO, _torso); write(BONE.HEAD, _head);

  // --- Weapon ------------------------------------------------------------------------
  _aim.copy(_yawRoot);
  if (prone) tr(_aim, 0, 0.32, 0.55);
  else tr(_aim, 0, seated ? hipH + rideBob + RIG.waist + RIG.shoulderY : RIG.aimY + bob - (crouch ? CROUCH_DROP + 0.05 : knee1 ? RIG.hipY - KNEEL_HIP + 0.02 : 0), 0);
  if (rider) ry(_aim, look);
  if (gait) { ry(_aim, G.aimYaw); rz(_aim, G.leanS * 0.5); }
  rx(_aim, -pitch);
  // how he carries it (relaxed: a personal muzzle angle and cant), bobbing a little with his stride and breath
  if (U) {
    const relaxed = s.alert || s.isPlayer ? 0.25 : 1;
    rx(_aim, ((hashU(id, 0.5772156) - 0.5) * 0.12 * relaxed) + Math.sin(phase * 2) * 0.018 * amp + U.br * 0.006);
    rz(_aim, (hashU(id, 0.6931471) - 0.5) * 0.1 * relaxed);
  }
  // 70-30 recoil: the wrist's 30 % climbs the muzzle; the shoulder / spine's 70 % rocks the aim frame with the torso.
  if (C.muzzle && id >= 0 && id * 2 < C.muzzle.length) { const mc = C.muzzle[id * 2], my = C.muzzle[id * 2 + 1]; if (mc || my) { rx(_aim, -mc); ry(_aim, my); } }
  if (th) { rx(_aim, th[tb + 6] * 0.7); ry(_aim, th[tb + 7] * 0.7); }
  const rightHand = V[0], leftHand = V[1];
  const wbs = weaponBones(faction, ws.id), wb = wbs[0], mb = wbs[1];
  // Riders keep their rifle in their hands (low ready unless they are shooting). Casualties, medics at CPR,
  // prisoners and draggers have their hands busy.
  const handsOnWeapon = (!seated || rider) && !chute && !rope && !back && !limpDead && !cpr && !pow && !drag && !nH && !swim;
  if (handsOnWeapon) {
    _hold.reloadT = ws.reloading ? ws.reloadProgress : -1;
    _hold.empty = ws.reloadEmpty;
    _hold.loaded = ws.ammo > 0;
    _hold.sprint = sprint;
    _hold.low = rider ? (s.muzzleFlash > 0 || (s.isPlayer && s.alert && s.pitch !== 0) ? 0 : 1) : s.alert || s.isPlayer ? 0 : 1;
    _hold.kick = s.muzzleFlash > 0 ? 1 : 0;
    _hold.fp = false;
    _hold.ads = 0;
    // third person: patting out burning clothes (fires.js sets patT on bots; the player's PAT too)
    const pat = s.burning && s.patT > 0 && !s.downed ? 1 : 0;
    _hold.act = pat ? 7 : 0; _hold.actT = pat ? 0.5 + 0.35 * Math.sin((s.patT || 0) * 3) : 0;
    const st = holdWeapon(model, _hold, _w, _mag, rightHand, leftHand);
    rightHand.applyMatrix4(_aim); leftHand.applyMatrix4(_aim);
    _w.premultiply(_aim); _mag.premultiply(_aim);
    // the weapon hand stays clear of the plate carrier: pushed out along the torso's forward axis when it comes too near
    if (!prone && !seated) {
      const out0 = KEY[8].setFromMatrixColumn(_torso, 2), at = KEY[9].setFromMatrixPosition(_torso), push = Math.max(0, 0.302 - (rightHand.dot(out0) - at.dot(out0)));
      if (push) {
        rightHand.addScaledVector(out0, push);
        leftHand.addScaledVector(out0, push);
        _w.setPosition(at.setFromMatrixPosition(_w).addScaledVector(out0, push));
        _mag.setPosition(at.setFromMatrixPosition(_mag).addScaledVector(out0, push));
      }
    }
    write(wb, _w);
    if (st !== 'hidden') write(mb, _mag);
  }
  // Slung weapons: anything carried but not in hand rides on the back — which is taken by a drone rack, or by the seat.
  const backTaken = s.kit?.util?.droneCarrier || seated && veh && !rider && !veh.def.static && !seatDef?.exterior;
  if (!backTaken) for (const other of s.weapons) {
    if (handsOnWeapon && other === ws) continue;
    const otherModel = WEAPON_MODELS[other.id];
    // (men in working uniform show a pistol at most)
    if ((s.ncu || s.ncuAmb) && otherModel.kind !== 'pistol') continue;
    const obs = weaponBones(faction, other.id), ob = obs[0], omb = obs[1];
    _t2.copy(_torso);
    // Launchers and tools hang muzzle-down diagonally across the back; rifles ride muzzle-up the other way; pistols
    // sit holstered on the right thigh (muzzle down), light SMGs hang muzzle-down on a chest sling.
    if (ob === BONE.RIFLE_B) {
      if (otherModel.kind === 'pistol') { _t2.copy(_pelvis); tr(_t2, -0.2, -0.06, 0.02); rx(_t2, 1.5); }
      else { tr(_t2, -0.08, 0.16, 0.19); rx(_t2, 1.25); rz(_t2, -0.35); }
    } else if (otherModel.kind === 'launcher' || otherModel.kind === 'tool') { tr(_t2, 0.02, 0.22, -0.28); rz(_t2, -1.05); rx(_t2, 1.85); }
    else { tr(_t2, -0.04, 0.22, -0.25); rx(_t2, -1.3); rz(_t2, 0.5); }
    write(ob, _t2);
    if (otherModel.kind !== 'launcher' || other.ammo > 0) {
      _mag.copy(_t2).multiply(_t1.makeTranslation(otherModel.magWell[0], otherModel.magWell[1], otherModel.magWell[2]));
      write(omb, _mag);
    }
  }
  if (s.launcher && !backTaken && !s.ncu && !s.ncuAmb) { _t2.copy(_torso); tr(_t2, 0, 0.3, -0.31); write(BONE.PACK, _t2); }
  if (chute) { _t2.copy(_root); tr(_t2, 0, 1.25, 0); ry(_t2, Math.sin(time * 0.7) * 0.1); write(BONE.CHUTE, _t2); }

  // --- Arms ----------------------------------------------------------------------------
  _tRight.setFromMatrixColumn(_torso, 0); _tUp.setFromMatrixColumn(_torso, 1); _tFwd.setFromMatrixColumn(_torso, 2);
  const fwd = V[2].copy(_tFwd);
  const shL = V[3].set(RIG.shoulderX, RIG.shoulderY, 0).applyMatrix4(_torso);
  const shR = V[4].set(-RIG.shoulderX, RIG.shoulderY, 0).applyMatrix4(_torso);
  if (!handsOnWeapon) {
    _frame.copy(_root);
    if (nH) ncuHands(s, nH, time, leftHand, rightHand);
    else if (back && s.dragBy >= 0) {
      // Dragged by the vest's drag handle: arms trail over the head.
      leftHand.set(0.22, RIG.hipY + RIG.waist + 0.95, -0.05).applyMatrix4(_frame); rightHand.set(-0.22, RIG.hipY + RIG.waist + 0.95, -0.08).applyMatrix4(_frame);
    } else if (back) {
      // Downed on his back: one hand pressed on the wound, the other flung out on the ground.
      leftHand.set(0.06, RIG.hipY + 0.26, 0.2).applyMatrix4(_frame); rightHand.set(-0.5, RIG.hipY + 0.3, -0.06).applyMatrix4(_frame);
    } else if (limpDead) {
      // Playing dead: arms limp along the body (stiffness 0 on the active ragdoll).
      leftHand.set(0.32, RIG.hipY + 0.1, -0.06).applyMatrix4(_frame); rightHand.set(-0.4, RIG.hipY + 0.42, -0.04).applyMatrix4(_frame);
    } else if (cpr) {
      // CPR: locked arms, heel of the hands on the patient's sternum in front of the knees, compressing.
      const hy = 0.36 - comp * 0.06;
      leftHand.set(0.03, hy, 0.52).applyMatrix4(_yawRoot); rightHand.set(-0.03, hy + 0.02, 0.5).applyMatrix4(_yawRoot);
    } else if (pow) {
      // POW: fingers laced behind the head.
      leftHand.set(0.07, RIG.neck + 0.17, -0.13).applyMatrix4(_torso); rightHand.set(-0.07, RIG.neck + 0.17, -0.13).applyMatrix4(_torso);
    } else if (drag) {
      // BUDDY_DRAG: both hands clasp the casualty's drag handle, low in front, pulling as he backs away.
      leftHand.set(0.06, 0.5, 0.62).applyMatrix4(_yawRoot); rightHand.set(-0.06, 0.52, 0.6).applyMatrix4(_yawRoot);
    } else if (chute) { leftHand.set(0.22, 1.9, 0.05).applyMatrix4(_frame); rightHand.set(-0.22, 1.9, 0.05).applyMatrix4(_frame); }
    else if (swim) {
      // Breaststroke (root frame: +y along the body to the head, +z down into the water): glide with the arms out
      // in front, sweep out and down, pull in under the chest, shoot forward again.
      const t = swimT, k = (a, b) => smoothstep(a, b, t);
      const out = k(0.3, 0.55) * (1 - k(0.55, 0.75)), pull = k(0.5, 0.72) * (1 - k(0.78, 0.98));
      const hx = 0.12 + out * 0.45 - pull * 0.04, hy = 1.95 - out * 0.38 - pull * 0.6, hz = 0.05 + out * 0.12 + pull * 0.28;
      leftHand.set(hx, hy, hz).applyMatrix4(_frame); rightHand.set(-hx, hy, hz).applyMatrix4(_frame);
    }
    else if (rope) {
      // FAST_ROPE: hands wrapped round the rope, one above the other, braking.
      leftHand.set(0.02, 1.78, 0.17).applyMatrix4(_frame); rightHand.set(-0.01, 1.52, 0.17).applyMatrix4(_frame);
    }
    else {
      const role = veh ? veh.def.seats[s.seat].role : '';
      const gunner = role === 'gunner' || role === 'commander';
      tr(_frame, 0, RIG.seatHip + RIG.waist + RIG.shoulderY, 0);
      if (gunner) rx(_frame, -pitch);
      const c = veh ? veh.controls : null;
      if (veh && s.seat === 0 && veh.def.kind === 'ground' && !veh.def.static && veh.def.maxSteer > 0) {
        // Hands on the steering wheel rim, turning with it.
        const spin = -(veh.steerAngle || 0) * 5;
        for (const [hand, side] of [[leftHand, 1], [rightHand, -1]]) {
          const th = side * 1.2 - spin;
          if (fit?.rim) {
            // (the model's own wheel: its radius, tilt and place before the seat)
            const rim = fit.rim, rise = Math.cos(th) * rim.r;
            hand.set(Math.sin(th) * rim.r, rim.up + rise * Math.cos(rim.tilt), rim.forward + rise * Math.sin(rim.tilt))
              .multiplyScalar(1 / fit.scale).applyMatrix4(_yawRoot);
          } else hand.set(Math.sin(th) * 0.19, -0.14 + Math.cos(th) * 0.16, 0.36 - Math.cos(th) * 0.09).applyMatrix4(_frame);
        }
      } else if (veh && s.seat === 0 && veh.def.kind === 'ground' && !veh.def.static) {
        // Tiller bars: the lever on the side of the turn is pulled back.
        for (const [hand, side] of [[leftHand, 1], [rightHand, -1]]) {
          const pull = Math.max(0, side * (c.steer || 0)) * 0.45;
          hand.set(side * 0.2, -0.26, 0.32 - pull * 0.35).applyMatrix4(_frame);
        }
      } else if (veh && s.seat === 0 && veh.def.kind !== 'ground') {
        // Pilot: right hand on the cyclic / stick, left on the collective / throttle.
        const heli = veh.def.kind === 'heli';
        rightHand.set(-(c.roll || 0) * 0.08, heli ? -0.2 : -0.26, (heli ? 0.3 : 0.32) + (c.pitch || 0) * 0.06).applyMatrix4(_frame);
        leftHand.set(heli ? 0.3 : 0.28, heli ? -0.48 + (c.collective || 0) * 0.08 : -0.37, heli ? 0.32 : 0.07 + (c.throttle || 0) * 0.06).applyMatrix4(_frame);
      } else {
        leftHand.set(0.16, gunner ? -0.02 : -0.24, gunner ? 0.42 : 0.4).applyMatrix4(_frame);
        rightHand.set(-0.16, gunner ? -0.02 : -0.24, gunner ? 0.42 : 0.4).applyMatrix4(_frame);
      }
    }
  }
  // Hand signal (Milestone 4 diegetic intent): a leader changing the squad's posture raises his left arm toward
  // where he wants it to go for a moment (the rifle stays in his right hand).
  if (handsOnWeapon && !rider && s.signalUntil > time) {
    const sy = s.signalYaw - s.yaw, k = Math.min(1, (s.signalUntil - time) * 2.5);
    _frame.copy(_root); tr(_frame, 0, RIG.seatHip + RIG.waist + RIG.shoulderY + 0.75, 0);
    const tx = KEY[8].set(0.18 + Math.sin(sy) * 0.55, 0.3, Math.cos(sy) * 0.55).applyMatrix4(_frame);
    leftHand.lerp(tx, k);
  }
  const down = V[5].set(0, -1, 0);
  for (let li = 0; li < 2; li++) {
    const side = li ? -1 : 1, sh = li ? shR : shL, hand = li ? rightHand : leftHand, ub = li ? BONE.UARM_R : BONE.UARM_L, fb = li ? BONE.FARM_R : BONE.FARM_L;
    // Active ragdoll: the upper arm and forearm offsets swing the hand about the shoulder (torso axes).
    if (th) {
      const ao = tb + (li ? 21 : 12);
      const ax = th[ao] + th[ao + 3] * 0.5, az = th[ao + 2] + th[ao + 5] * 0.5;
      if (ax || az) {
        const d = KEY[9].subVectors(hand, sh), u = d.dot(_tUp), f = d.dot(fwd), l = d.dot(_tRight);
        const ca = Math.cos(ax), sa = Math.sin(ax), cz = Math.cos(az), sz = Math.sin(az);
        const u1 = u * ca - f * sa, f1 = u * sa + f * ca, l1 = l * cz - u1 * sz, u2 = l * sz + u1 * cz;
        hand.copy(sh).addScaledVector(_tRight, l1).addScaledVector(_tUp, u2).addScaledVector(fwd, f1);
      }
    }
    const pole = V[6].copy(sh).addScaledVector(down, 0.7).addScaledVector(_tRight, side * (pow ? 0.9 : handsOnWeapon ? 1.12 : 0.45)).addScaledVector(fwd, pow ? 0.2 : -0.15);
    if (pow) pole.y += 0.6;
    const elbow = V[7], h = V[8];
    ik(sh, hand, RIG.upperArm, RIG.foreArm, pole, elbow, h);
    write(ub, limbMatrix(sh, elbow, fwd, _limb));
    write(fb, limbMatrix(elbow, h, fwd, _limb));
    if (joints) {
      const o = side > 0 ? 3 : 6;
      joints.set([sh.x, sh.y, sh.z, elbow.x, elbow.y, elbow.z, h.x, h.y, h.z], o * 3);
    }
  }

  // --- Legs ------------------------------------------------------------------------------
  // Gait in the direction of travel: forward/back swing and side steps for strafing.
  let lx = 0, lz = 1;
  if (s.speed > 0.3) {
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    lx = s.vx * c - s.vz * sn; lz = s.vx * sn + s.vz * c;
    const l = Math.hypot(lx, lz) || 1; lx /= l; lz /= l;
  }
  const swingAmp = 0.55 * amp + 0.25 * sprint;
  if (gait) {
    // Two-bone IK from each hip onto its foot; the knee bends forward (a little out).
    const fw = V[2].setFromMatrixColumn(_yawRoot, 2), lat = V[6].setFromMatrixColumn(_yawRoot, 0);
    for (let li = 0; li < 2; li++) {
      const side = li ? -1 : 1;
      _t2.copy(_pelvis); tr(_t2, side * RIG.hipX, -RIG.hipDrop, 0);
      const hip = V[9].setFromMatrixPosition(_t2);
      const ank = V[11].set(G.feet[li * 3], G.feet[li * 3 + 1], G.feet[li * 3 + 2]);
      const pole = V[8].addVectors(hip, ank).multiplyScalar(0.5).addScaledVector(fw, 0.8).addScaledVector(lat, side * 0.02);
      const knee = V[10], foot = V[12];
      ik(hip, ank, RIG.thigh, RIG.shin, pole, knee, foot);
      write(li ? BONE.THIGH_R : BONE.THIGH_L, limbMatrix(hip, knee, fw, _limb));
      write(li ? BONE.SHIN_R : BONE.SHIN_L, limbMatrix(knee, foot, fw, _limb));
      if (joints) joints.set([hip.x, hip.y, hip.z, knee.x, knee.y, knee.z, foot.x, foot.y, foot.z], (side > 0 ? 9 : 12) * 3);
    }
  }
  for (let li = 0; li < 2 && !gait; li++) {
    const tbn = li ? BONE.THIGH_R : BONE.THIGH_L, sb = li ? BONE.SHIN_R : BONE.SHIN_L, side = li ? -1 : 1, ph = li ? Math.PI : 0;
    _t2.copy(_pelvis);
    tr(_t2, side * RIG.hipX, -RIG.hipDrop, 0);
    let knee;
    if (back) {
      // On his back: legs out, one knee drawn up (writhing a little unless dragged).
      const up = li ? 0 : (s.dragBy >= 0 ? 0.1 : 0.5 + Math.sin(time * 0.8 + id) * 0.1);
      rx(_t2, -up); rz(_t2, side * 0.12); knee = up * 1.6;
    } else if (kneel) {
      // Kneeling on both knees (CPR, a prisoner made to kneel): thighs upright, shins flat behind.
      rx(_t2, cpr ? -0.25 : -0.05); rz(_t2, side * 0.12); knee = 1.62;
    } else if (knee1) {
      // Taking a knee: the right knee down (shin flat behind), the left foot planted forward.
      if (side > 0) { rx(_t2, -1.4); rz(_t2, 0.12); knee = 1.45; } else { rx(_t2, -0.12); rz(_t2, -0.1); knee = 1.6; }
    } else if (rope) {
      // Boots wrapped round the rope: knees up, feet crossed and clamping it.
      rx(_t2, -0.45); rz(_t2, -side * 0.1); knee = 0.75;
    } else if (rider && rPose === 1) {
      // Knees drawn up, feet flat on the deck.
      rx(_t2, -2.15); rz(_t2, side * 0.28); knee = 2.35;
    } else if (rider && rPose === 2) {
      // Kneeling: one knee down on the deck, the other foot planted forward.
      if (side > 0) { rx(_t2, -1.45); rz(_t2, 0.1); knee = 1.5; } else { rx(_t2, -0.15); rz(_t2, -0.08); knee = 1.55; }
    } else if (rider) {
      // Legs over the hull edge, swinging a little with the ride.
      rx(_t2, -1.45); rz(_t2, side * 0.14);
      knee = 1.3 + Math.sin(time * 1.1 + s.id + side) * 0.08 + rideBob * 4;
    } else if (seated) { knee = fit ? Math.max(1.45, Math.acos(clamp((fit.legRoom / fit.scale - 0.39) / RIG.thigh, -1, 1))) : 1.45; rx(_t2, -knee); rz(_t2, side * 0.12); }
    else if (chute) { rx(_t2, -0.25 + Math.sin(time * 1.3 + ph) * 0.15); knee = 0.4; }
    else if (!s.grounded) { rx(_t2, -0.55); knee = 0.95; }
    else if (crouch) {
      const sw = Math.sin(phase + ph) * 0.35 * amp;
      rx(_t2, -1.0 - sw); rz(_t2, side * 0.08);
      knee = 1.7 + sw * 0.5;
    } else if (swim) {
      // Frog kick: knees drawn up and out while the arms pull, then the legs whip together straight behind.
      const t = swimT, draw = smoothstep(0.55, 0.85, t) * (1 - smoothstep(0.9, 1, t)) + (t < 0.12 ? 1 - smoothstep(0, 0.12, t) : 0);
      rx(_t2, 0.05 - draw * 0.75); rz(_t2, side * (0.1 + draw * 0.45));
      knee = 0.1 + draw * 1.5;
    } else if (prone) {
      // Low crawl: knees draw up alternately.
      const sw = Math.max(0, Math.sin(phase + ph)) * amp;
      rx(_t2, 0.05 - sw * 0.5); rz(_t2, side * (0.12 + sw * 0.25));
      knee = 0.15 + sw * 0.9;
    } else {
      const sw = Math.sin(phase + ph) * swingAmp;
      // Forward swing is a negative rotation about X; sideways about Z.
      _q.setFromEuler(_e.set(-sw * lz, 0, sw * lx * 0.8, 'XYZ'));
      _t2.multiply(_t1.makeRotationFromQuaternion(_q));
      rz(_t2, side * 0.04);
      knee = 0.08 + Math.max(0, Math.sin(phase + ph + 1.3)) * (0.9 * amp + 0.5 * sprint);
      // Slope: this foot's ground is `raise` above where the straight leg would reach; fold hip and knee to meet it.
      const raise = li ? footR : footL;
      if (raise > 0.005) { const a = Math.acos(clamp((LEG_LEN - raise) / LEG_LEN, 0.3, 1)); rx(_t2, -a); knee += 2 * a; }
    }
    if (th) {
      // Active ragdoll: thigh offset, and the knee takes the calf's; COM foot placement — the stance leg counters the
      // pelvis offset so the foot stays under the centre of mass.
      const lo = tb + (li ? 39 : 30);
      rx(_t2, th[lo] - th[tb] * 0.6); rz(_t2, th[lo + 2] - th[tb + 2] * 0.6);
      knee = Math.max(0, knee + th[lo + 3]);
    }
    write(tbn, _t2);
    if (joints) { _t1.copy(_t2); }
    const hip = V[9].setFromMatrixPosition(_t2);
    tr(_t2, 0, -RIG.thigh, 0);
    rx(_t2, knee);
    write(sb, _t2);
    if (joints) {
      const kneeP = V[10].setFromMatrixPosition(_t2);
      const foot = V[11].set(0, -RIG.shin, 0.05).applyMatrix4(_t2);
      joints.set([hip.x, hip.y, hip.z, kneeP.x, kneeP.y, kneeP.z, foot.x, foot.y, foot.z], (side > 0 ? 9 : 12) * 3);
    }
  }
  if (joints) {
    const pel = V[12].setFromMatrixPosition(_pelvis), neck = V[13].setFromMatrixPosition(_head);
    const headC = V[14].set(0, 0.15, 0).applyMatrix4(_head);
    joints.set([pel.x, pel.y, pel.z, neck.x, neck.y, neck.z, headC.x, headC.y, headC.z], 0);
  }
}
