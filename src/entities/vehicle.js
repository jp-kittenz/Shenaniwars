import { settle } from '../core/shape.ts';
import * as THREE from 'three';
import { partLevels } from './vehicle-lod.js';
import { CONFIG, GROUP } from '../core/config.js';
import { clamp, turnToward, angleDelta } from '../core/math.js';
import { IO } from '../world/terrain.js';
import { groups } from '../systems/physics.js';
import { buildVehicleVisual, moveDoor, turnCovers } from './vehicle-visual.js';
import { WeaponState } from './weapons.js';
import { stepHelicopter } from './helicopter.js';
import { startCrash, stepCrash } from './air-crash.js';
import { setupTrackAnim, stepTrackAnim } from './track-anim.js';
import { stepJet } from './aircraft.js';
import { batchable, finish } from './vehicle-batch.js';
import { telLocked, telPitch } from './tel-launch.js';
import { stateOf } from '../systems/body-reads.js';
import { stockFor, fuelBurn, kitsFor } from '../ai/logistics.ts';

const _q = new THREE.Quaternion();
/** Shared pennant geometry / materials (one per team). */
const PENNANT = { pole: null, flag: null, mats: [] };
export function pennantKit() {
  if (!PENNANT.pole) {
    PENNANT.pole = new THREE.CylinderGeometry(0.025, 0.035, 2.4, 4);
    PENNANT.pole.translate(0, 1.2, 0);
    PENNANT.flag = new THREE.BufferGeometry();
    PENNANT.flag.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.45, 0, 0, -0.22, -0.9], 3));
    PENNANT.flag.computeVertexNormals();
    PENNANT.mats = CONFIG.teams.map((t) => new THREE.MeshBasicMaterial({ color: t.color, side: THREE.DoubleSide }));
    PENNANT.poleMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
  }
  return PENNANT;
}
function makePennant(v) {
  pennantKit();
  const g = new THREE.Group();
  g.add(new THREE.Mesh(PENNANT.pole, PENNANT.poleMat));
  const f = new THREE.Mesh(PENNANT.flag, PENNANT.mats[v.spawn.team] || PENNANT.mats[0]);
  f.position.y = 2.0;
  g.add(f);
  const d = v.def;
  g.position.set(-d.half[0] * 0.75, d.half[1] + 0.15, -d.half[2] * 0.55);
  v.visual.root.add(g);
  return g;
}

// ---- proxy: a parked, unmanned vehicle drawn as one mesh per material baked from its exact pose (the same picture
// — every part, its colours, materials and shadow — at a fraction of the draw calls: a base or a harbour of parked
// vehicles and aircraft cost hundreds of calls, one per part per vehicle, in the main pass and again per shadow cascade)
const PROXY_NEAR2 = 25 * 25;
// With batches (vehicle-batch.js) the stand-in goes into a shared batch, and so do the parts of vehicles that are crewed
// or moving. The full scene graph is drawn inside 30 m; a vehicle going away is batched from 34 m (25 / 29 m for a
// parked one), so that one at the boundary does not switch back and forth.
const STAND_OUT2 = 29 * 29, LIVE_NEAR2 = 30 * 30, LIVE_OUT2 = 34 * 34;
/** Running treads show up to here (the hull of a tank that has moved draws itself: its shader slides the cleats). */
const TREAD2 = 60 * 60;
/** The inside of a closed cab shows through its windows up to here. */
const CABIN2 = 60 * 60;
/** Proxied parts are taken off every render pass by their layer mask (the game's own visibility toggles stay intact). */
const LAYER_ON = 1, LAYER_OFF = 0;
/** Metres from the player beyond which wheels feel the ground with fewer looks (_coasting). */
const PROBE_FAR = 400;
const _pi = new THREE.Matrix4();
/** Pose signature of the parts that move, and of which parts show (a new bake when it changes). */
function proxySig(v) {
  const vis = v.visual, cab = batchedCab(v);
  let s = (vis.gear && vis.gear.visible ? 1 : 0) + (!cab && vis.interior.visible ? 2 : 0) + (v.alive ? 4 : 0);
  for (let j = 0, ms = vis.mounts; j < ms.length; j++) { const m = ms[j]; if (m) s += m.yaw.rotation.y * 13.1 + m.pitch.rotation.x * 7.3 + (m.pitch.visible ? 0.5 : 0); }
  if (vis.trailer) s += vis.trailer.rotation.y * 3.7 + vis.trailer.rotation.x * 2.9;
  for (let i = 0; i < v.hatchOpen.length; i++) s += v.hatchOpen[i] * (i + 1.7);
  for (let i = 0; i < v.doorOpen.length; i++) s += v.doorOpen[i] * (i + 2.3);
  for (let n = 0, rs = vis.rotors; n < rs.length; n++) { const r = rs[n]; s += r.node.rotation.x + r.node.rotation.y * 1.3 + r.node.rotation.z * 1.7; }
  // (parts shown or hidden: spent rounds, damage, lights)
  let k = 0;
  const F = vis.full;
  F.traverse((o) => { if (o === F) return; k++; if (o.visible && !(cab && (o === vis.interior || o.renderOrder === 2))) s += k * 0.0131; });
  return s;
}
/** Whether the stand-in no longer looks like the vehicle: another pose, or wheels that stand or point otherwise. */
function outdated(v) {
  const W = v._bakedWheels, D = v.wheelDist;
  if (W && v.visual.wheels) {
    if (Math.abs(W[D.length] - v.steerAngle) > 0.06) return true;
    for (let i = 0; i < D.length; i++) if (Math.abs(W[i] - D[i]) > 0.04) return true;
  }
  return proxySig(v) !== v._proxySig;
}
/** With batches a closed cabin is drawn beside the stand-in, not baked in: nothing to bake again when it comes into sight. */
function batchedCab(v) { return !!v.ctx.batches && !v.visual.ins.open; }
/** Plain-material opaque meshes are baked; custom shaders, glass and anything textured, skinned or morphed stay live. */
function bakeable(o) {
  if (!o.isMesh || o.isSkinnedMesh || o.renderOrder || o.instanceColor) return false;
  const m = o.material;
  if (!m || Array.isArray(m) || m.isShaderMaterial || m.transparent || m.map || m.alphaTest > 0) return false;
  const g = o.geometry;
  return !!(g && g.attributes.position && g.attributes.normal && !(g.morphAttributes && g.morphAttributes.position));
}
/** Restores the parts of the last bake to the render passes. */
function unhideBaked(vis) { if (vis._baked) for (const o of vis._baked) o.layers.mask = LAYER_ON; }
/**
 * Bakes the shown, bakeable parts under vis.full, in the root's frame: one indexed mesh per material and shadow role,
 * written straight into typed arrays.
 */
function* bakeSteps(v) {
  const vis = v.visual, root = vis.root, sig = proxySig(v);
  v._animateParts(true);
  if (vis.wheels) { const W = v._bakedWheels = new Float32Array(v.wheelDist.length + 1); W.set(v.wheelDist); W[v.wheelDist.length] = v.steerAngle; }
  if (!v.ctx.batches) unhideBaked(vis);          // (with batches they are back already, or drawn from the batch)
  root.updateMatrixWorld(true);
  _pi.copy(root.matrixWorld).invert();
  // Parts whose material differs from the vehicle's own only in its flat colour fold into the vehicle's material,
  // the colour baked into the vertices: one draw call for most of the model (the shadow follows the vehicle's).
  const base = vis.material;
  const plain = !!base && !!base.vertexColors && base.color.r === 1 && base.color.g === 1 && base.color.b === 1;
  const foldable = (m) => m === base || (plain && m.type === base.type && m.side === base.side && !!m.flatShading === !!base.flatShading
    && m.opacity === 1 && !m.emissiveMap && !m.lightMap && !m.aoMap && !m.envMap && !m.wireframe);
  /** @type {Map<any, {mat: any, parts: any[], tint: any[], at: THREE.Matrix4[], lods: import('./vehicle-lod.js').Levels[], nv: number, ni: number}>} */
  const groups = new Map(), baked = [], B = v.ctx.batches, cab = batchedCab(v);
  /** @type {any[]} with batches: parts drawn beside the baked model (glass, the closed cabin), shown or not */
  const beside = [];
  if (B) {
    vis.root.traverse((o) => { if (batchable(o) && o.material.transparent) beside.push(o); });
    if (cab) vis.interior.traverse((o) => { if (bakeable(o)) beside.push(o); });
  }
  const aside = new Set(beside);
  let live = 0;
  vis.full.traverseVisible((o) => {
    if ((!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite) || aside.has(o)) return;
    if (!bakeable(o)) { live++; return; }
    const fold = foldable(o.material), mat = fold ? base : o.material;
    let G = groups.get(mat);
    if (!G) groups.set(mat, G = { mat, parts: [], tint: [], at: [], lods: [], nv: 0, ni: 0 });
    // (its simpler versions: a stand-in is only ever seen from 25 m on)
    const L = partLevels(o, vis), geo = L.geo, inst = o.isInstancedMesh ? o.count : 1, pc = geo.attributes.position.count;
    // (a folded part's colour relative to the vehicle material's; its own vertex colours only if it uses them)
    G.parts.push(o); G.tint.push(fold && o.material !== base ? o.material : null);
    G.lods.push(L);
    G.nv += pc * inst; G.ni += (B ? (geo.index ? geo.index.count : pc) : L.ranges[0].count) * inst;
    // (the pose of this moment: the rest may take a few frames)
    for (let q = 0; q < inst; q++) { const M = new THREE.Matrix4(); if (o.isInstancedMesh) { o.getMatrixAt(q, M); M.premultiply(o.matrixWorld); } else M.copy(o.matrixWorld); G.at.push(M.premultiply(_pi)); }
    baked.push(o);
  });
  if (!vis.proxy) { vis.proxy = new THREE.Group(); vis.proxy.matrixAutoUpdate = false; root.add(vis.proxy); }
  const P = vis.proxy;
  for (const c of P.children) c.geometry.dispose();
  P.clear();
  vis._proxyCasters = [];
  /** @type {{geo: THREE.BufferGeometry, ranges: {start: number, count: number}[], mat: any}[]} */
  const models = [];
  for (const G of groups.values()) {
    const vc = !!G.mat.vertexColors;
    let tr = 1, tg = 1, tb = 1, useCs = true;
    const pos = new Float32Array(G.nv * 3), nor = new Float32Array(G.nv * 3), col = vc ? new Uint8Array(G.nv * 3) : null;
    const idx = G.nv > 65535 ? new Uint32Array(G.ni) : new Uint16Array(G.ni);
    let vo = 0, io = 0;
    /** Where the vertices of each copy of each part start. @type {number[]} */
    const first = [];
    const put = (geo, M, from, to) => {
      const e = M.elements, ps = geo.attributes.position, ns = geo.attributes.normal, cs = geo.attributes.color, n = ps.count;
      // normal matrix of an affine M: its upper 3x3 inverse-transposed
      const a = e[0], b = e[4], c = e[8], d = e[1], f = e[5], g = e[9], h = e[2], i = e[6], j = e[10];
      const A = f * j - g * i, B = -(d * j - g * h), C = d * i - f * h, det = a * A + b * B + c * C, id = det ? 1 / det : 0;
      const n00 = A * id, n01 = B * id, n02 = C * id, n10 = -(b * j - c * i) * id, n11 = (a * j - c * h) * id, n12 = -(a * i - b * h) * id;
      const n20 = (b * g - c * f) * id, n21 = -(a * g - c * d) * id, n22 = (a * f - b * d) * id;
      // (plain attributes read straight from their arrays; interleaved or normalised ones through the accessors)
      const direct = (A) => A && !A.isInterleavedBufferAttribute && !A.normalized ? A.array : null;
      const pa = direct(ps), na = direct(ns), ca = cs ? direct(cs) : null, cst = cs ? cs.itemSize : 3;
      for (let k = from; k < to; k++) {
        const k3 = k * 3;
        const x = pa ? pa[k3] : ps.getX(k), y = pa ? pa[k3 + 1] : ps.getY(k), z = pa ? pa[k3 + 2] : ps.getZ(k), w = (vo + k) * 3;
        pos[w] = e[0] * x + e[4] * y + e[8] * z + e[12]; pos[w + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pos[w + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        const nx = na ? na[k3] : ns.getX(k), ny = na ? na[k3 + 1] : ns.getY(k), nz = na ? na[k3 + 2] : ns.getZ(k);
        const ox = n00 * nx + n01 * ny + n02 * nz, oy = n10 * nx + n11 * ny + n12 * nz, oz = n20 * nx + n21 * ny + n22 * nz;
        const l = 1 / (Math.sqrt(ox * ox + oy * oy + oz * oz) || 1); nor[w] = ox * l; nor[w + 1] = oy * l; nor[w + 2] = oz * l;
        if (col) {
          let r = tr, gg = tg, bb = tb;
          if (cs && useCs) {
            if (ca) { const c = k * cst; r *= ca[c]; gg *= ca[c + 1]; bb *= ca[c + 2]; } else { r *= cs.getX(k); gg *= cs.getY(k); bb *= cs.getZ(k); }
          }
          col[w] = (r >= 1 ? 1 : r) * 255 + 0.5 | 0; col[w + 1] = (gg >= 1 ? 1 : gg) * 255 + 0.5 | 0; col[w + 2] = (bb >= 1 ? 1 : bb) * 255 + 0.5 | 0;
        }
      }
      if (to < n) return;
      first.push(vo);
      vo += n;
    };
    for (let pi = 0, at = 0; pi < G.parts.length; pi++) {
      const o = G.parts[pi], t = G.tint[pi];
      if (t) { const bc = base.color; tr = t.color.r / (bc.r || 1); tg = t.color.g / (bc.g || 1); tb = t.color.b / (bc.b || 1); useCs = !!t.vertexColors; }
      else { tr = tg = tb = 1; useCs = true; }
      const from = G.lods[pi].geo, n = from.attributes.position.count;
      for (let q = o.isInstancedMesh ? o.count : 1; q > 0; q--, at++) for (let k = 0; k < n; k += 4096) { put(from, G.at[at], k, Math.min(n, k + 4096)); yield; }
    }
    // (the finest version of every part, then the next one: each version of the whole model in one piece)
    const ranges = [];
    for (let lv = 0; lv < (B ? G.lods[0].ranges.length : 1); lv++) {
      const start = io;
      for (let pi = 0, at = 0; pi < G.parts.length; pi++) {
        const o = G.parts[pi], r = G.lods[pi].ranges[lv], ix = G.lods[pi].geo.index;
        for (let q = o.isInstancedMesh ? o.count : 1; q > 0; q--, at++) for (let k = r.start, e = r.start + r.count, b = first[at]; k < e; k++) idx[io++] = (ix ? ix.array[k] : k) + b;
        yield;
      }
      ranges.push({ start, count: io - start });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    if (B) { models.push({ geo, ranges, mat: G.mat }); continue; }
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, G.mat);
    m.matrixAutoUpdate = false; m.receiveShadow = true; m.castShadow = !!v._shadowOn;
    vis._proxyCasters.push(m);
    P.add(m);
  }
  if (B) yield* B.setProxy(v, models, beside);
  vis._baked = baked;
  // (every shown part baked: the whole model can leave the scene walk; else only the baked parts leave the passes)
  vis._allBaked = live === 0;
  P.visible = false; P.matrixWorldNeedsUpdate = true;
  v._proxySig = sig;
}
function bakeProxy(v) {
  const t0 = performance.now();
  finish(bakeSteps(v));
  _lastBake = performance.now();
  bakeCost(_lastBake - t0); PROXY_STATS.bakes++;
}
function bakeCost(ms) { PROXY_STATS.ms += ms; if (ms > PROXY_STATS.most) PROXY_STATS.most = ms; }
/** With batches: the stand-in being baked, a slice a frame; its vehicle is drawn from its parts until it is ready. @type {{v: any, steps: Generator}|null} */
let _job = null;
/** Once a frame (vehicles.js), before the vehicles choose how they are drawn. @param {number} [budget] milliseconds */
export function stepBake(budget = 1) {
  if (!_job) return;
  const t0 = performance.now();
  let done = false;
  while (!done && performance.now() - t0 < budget) done = !!_job.steps.next().done;
  if (done) { _job = null; PROXY_STATS.bakes++; }
  bakeCost(performance.now() - t0);
}
/** Shows the proxy in place of the baked parts, or the parts again. */
function setProxy(v, on) {
  const vis = v.visual;
  v._proxyOn = on;
  if (v.ctx.batches) v.ctx.batches.showProxy(v, on); else vis.proxy.visible = on;
  if (vis._allBaked) { vis.full.visible = !on; unhideBaked(vis); }
  else { vis.full.visible = true; for (const o of vis._baked) o.layers.mask = on ? LAYER_OFF : LAYER_ON; }
}
/** Bakes a vehicle's proxy ahead of need (the loading screen): none is baked mid-match unless a part has moved. */
export function prebakeProxy(v) {
  if (!v.visual || !v.visual.full || (!v.ctx.batches && v.def.static) || v._proxyOn) return;
  // (no physics step yet: the wheels where the springs will hold them, not still inside the hull)
  const d = v.def, rest = d.suspRest + d.wheelRadius - d.suspSag;
  if (v.wheelDist.length && v.wheelDist.every((x) => x === 0)) { v.wheelDist.fill(rest); v._syncVisual(); }
  bakeProxy(v);
}
/** Proxy bake count, milliseconds and the most in one frame (profiling). */
export const PROXY_STATS = { bakes: 0, ms: 0, most: 0 };
/** One proxy bake every few milliseconds at most: a base coming into view bakes over a few frames, not in one. */
let _lastBake = -1e9;

const _qi = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _acc = new THREE.Vector3();
/** Length of a polyline [x, y, z, ...]. */
const _left = new THREE.Vector3();
const _eyeP = [0, 0, 0];
const _wp = new THREE.Vector3();
const _cp = new THREE.Vector3();
const _vp = new THREE.Vector3();
const _wf = new THREE.Vector3();
const _ws = new THREE.Vector3();
const _n = new THREE.Vector3();
const _r = new THREE.Vector3();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _sc = new THREE.Vector3(1, 1, 1), _sc0 = new THREE.Vector3(1e-4, 1e-4, 1e-4);
const _wq = new THREE.Quaternion();
const _we = new THREE.Euler(0, 0, 0, 'YXZ');
const _imp = { x: 0, y: 0, z: 0 };
/** Summed wheel impulses of one step: linear (_J) and angular about the centre of mass (_L). */
const _J = new THREE.Vector3(), _L = new THREE.Vector3(), _com = { x: 0, y: 0, z: 0 };
/** The body's state as stepWheels and capture read it (the engine fills these in place instead of making new objects). */
const _pt = { x: 0, y: 0, z: 0 };

/**
 * @typedef {Object} VehicleContext
 * @property {import('../systems/physics.js').PhysicsSystem} physics
 * @property {import('../world/terrain.js').Terrain} terrain
 * @property {import('../core/event-bus.js').EventBus} bus
 * @property {THREE.Scene|null} scene
 * @property {(m: THREE.Material) => THREE.Material} setupMaterial
 */

/**
 * @typedef {Object} VehicleControls
 * @property {number} throttle   -1..1 drive (ground); 0..1 engine power (jets)
 * @property {number} steer      -1..1, positive = turn left (ground)
 * @property {boolean} brake
 * @property {number} pitch      -1..1, positive = nose down
 * @property {number} roll       -1..1, positive = bank right
 * @property {number} yaw        -1..1, positive = turn left
 * @property {number} collective -1..1 climb rate command (helicopters)
 */

/**
 * A drivable rigid-body vehicle. Ground vehicles ride a custom raycast
 * suspension whose per-wheel normal load caps tyre friction (weight transfer,
 * traction loss on slopes); tanks reuse it with skid steering. Helicopters
 * and jets delegate to their flight models but share seats, weapons, damage
 * and interpolation.
 */
export class Vehicle {
  /**
   * @param {VehicleContext} ctx
   * @param {import('./vehicle-defs.js').VehicleDef} def
   * @param {import('../world/map-generator.js').VehicleSpawn} spawn
   * @param {number} id
   */
  constructor(ctx, def, spawn, id) {
    this.ctx = ctx;
    this.terrain = ctx.terrain;
    this.def = def;
    this.spawn = spawn;
    this.id = id;
    this.kind = 'vehicle';
    /** Cached flags / heading (hot getters). */
    this._air = def.kind !== 'ground';
    this._yq = new Float64Array([NaN, 0, 0, 0]); this._yaw = 0;
    this.team = spawn.team;
    this.alive = true;
    this.wreckTimer = 0;
    this.respawnTimer = 0;
    this.idleTime = 0;
    /** Planned-convoy membership for the pennant: 0 none, 1 forming up, 2 on the move (set by the AI). */
    this.convoyFlag = 0;
    /** @type {(import('./soldier.js').Soldier|null)[]} */
    this.seats = def.seats.map(() => null);
    /** Selected weapon (index into def.seatMounts[seat]) per seat. */
    this.seatWeapon = new Int8Array(def.seats.length);
    /** @type {VehicleControls} */
    this.controls = { throttle: 0, steer: 0, brake: false, pitch: 0, roll: 0, yaw: 0, collective: 0 };
    /** World-space aim request per seat. */
    this.aimYaw = new Float32Array(def.seats.length);
    this.aimPitch = new Float32Array(def.seats.length);
    this.mountYaw = new Float32Array(def.mounts.length);
    this.mountPitch = new Float32Array(def.mounts.length);
    this.weapons = def.mounts.map((m) => new WeaponState(m.weapon));
    // Finite stowage (Milestone 3): every weapon of a mobile vehicle carries a caliber-labelled stock; fuel and
    // internal repair kits likewise. Fixed emplacements keep unlimited supply (they are fed from the site).
    if (!def.static) for (const w of this.weapons) { const st = stockFor(w.id, w.def.mag); if (st) w.limit(st[0], st[1]); }
    /** Fuel 0..1 (ground vehicles burn it; empty, the engine stalls). */
    this.fuel = 1;
    /** Internal repair kits on board (crew patch-ups between resupplies). */
    this.kits = this.kitsMax = def.static ? 0 : kitsFor(def.armor);
    /** Homing lock per mount (target entity) for 'air' missiles. */
    this.locks = def.mounts.map(() => null);
    this.wheelDist = new Float32Array(def.wheels.length);
    /** Steps since its wheels went over to the cheaper probes (_coasting). */
    this._wheelStep = 0;
    this.wheelSpin = 0;
    this.steerAngle = 0;
    this.grounded = 0;
    this.speed = 0;
    this.airspeed = 0;
    this.heading = spawn.yaw;
    this.rotorSpeed = 0;
    this.lastAttacker = null;
    /** Countermeasures: flares spoof 'air' missiles until this time; smoke launcher cooldown. */
    this.flareUntil = 0;
    this.flareReadyAt = 0;
    this.flares = def.kind === 'ground' ? 0 : def.kind === 'jet' ? 12 : 6;
    this.smokeCooldown = 0;
    this.chaffUntil = 0;
    /** Milestone 5 module damage (vehicle-damage.ts): drive left (0 = mobility kill), thrust left, failures. */
    this.dmgState = null;
    this.mobility = 1; this.thrustMul = 1; this.flightCritical = false; this.turretJam = false; this.gunDisabled = false; this.opticsDead = false;
    this.coldWreck = false;
    /** Towing caps speed at 0.45×; wading / fording slows to `wadeMul`. */
    this.towSpeedMul = 1; this.wadeMul = 1;
    /** On a tow rope this step (set by the rope solver, vehicle-damage.ts stepRopes). */
    this._towed = false;
    /** Search radar emitting (air-defence vehicles): extends air detection range, reveals the emitter. */
    this.radarOn = false;
    /** Transport aircraft carrying this vehicle in its hold (null when free), and whether it is under a parachute. */
    this.cargoOf = null; this.chute = false; this.airdropped = false;
    /** Fast-ropes deployed from the side doors (transport helicopters). */
    this.ropes = false;
    this._flipTimer = 0;
    this._detailOn = true;
    this._shadowOn = true;
    /** Hatch opening per seat (0 closed .. 1 open: crew turned out), door opening per door, door timer. */
    this.hatchOpen = new Float32Array(def.seats.length);
    this._hasHatch = new Uint8Array(def.seats.length);
    this._doorT = 0;
    /** @type {number|null} manual door state (player): 1 open, 0 shut, null automatic */
    this.doorManual = null;
    /** @type {number|null} player hatch preference */
    this.hatchPref = null;
    /** Seat whose crewman is held turned out of the hatch (resupply catch), -1 none. */
    this.hatchHold = -1;
    /** Recent combat (hit, or a crewman sees an enemy): the crew buttons up. */
    this._combatT = 0;
    /** The player is looking from one of this vehicle's seats (interior drawn). */
    this.seatView = false;

    // (the compound hull's collider list only exists on some: declared for all, so every vehicle has the same shape)
    this.colliders = undefined; this.collider = undefined;
    const R = ctx.physics.R;
    const y = this._restHeight(spawn.x, spawn.z);
    const desc = (def.static ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.dynamic()).setTranslation(spawn.x, y, spawn.z)
      .setRotation({ x: 0, y: Math.sin(spawn.yaw / 2), z: 0, w: Math.cos(spawn.yaw / 2) })
      .setLinearDamping(def.kind === 'ground' ? 0.03 : 0.02).setAngularDamping(def.kind === 'ground' ? 1.4 : 1.5);
    if (def.kind === 'jet' || def.kind === 'heli' || def.maxSpeed >= 35) desc.setCcdEnabled(true);
    this.body = ctx.physics.world.createRigidBody(desc);
    /** Whether its body is in the physics (setEnabled): asked several times a step for each vehicle, too often to ask the engine. */
    this.enabled = true;
    const fr = def.kind === 'jet' ? 0.3 : 0.6, cg = groups(GROUP.VEHICLE, GROUP.WORLD | GROUP.VEHICLE | 0xfff0);
    if (def.colliders) {
      // Compound hull: the first box carries the whole mass with the inertia of the full bounding cuboid (so it
      // flies and rolls as before); the rest are massless walls.
      const [hx, hy, hz] = def.half, m = def.mass;
      this.colliders = def.colliders.map((b, k) => {
        const d = R.ColliderDesc.cuboid(b.h[0], b.h[1], b.h[2]).setTranslation(b.c[0], b.c[1], b.c[2]).setFriction(fr).setRestitution(0.05).setCollisionGroups(cg);
        if (k === 0) d.setMassProperties(m, { x: -b.c[0], y: -b.c[1], z: -b.c[2] }, { x: m * (hy * hy + hz * hz) / 3, y: m * (hx * hx + hz * hz) / 3, z: m * (hx * hx + hy * hy) / 3 }, { x: 0, y: 0, z: 0, w: 1 });
        else d.setDensity(0);
        const c = ctx.physics.world.createCollider(d, this.body);
        ctx.physics.tagVehicle(c, this);
        return c;
      });
      this.collider = this.colliders[0];
    } else {
      this.collider = ctx.physics.world.createCollider(
        R.ColliderDesc.cuboid(def.half[0], def.half[1], def.half[2]).setMass(def.mass).setFriction(fr)
          .setRestitution(0.05).setCollisionGroups(cg), this.body);
      ctx.physics.tagVehicle(this.collider, this);
    }
    this.mass = def.mass;
    // Articulated trailer (tractor-trailer rigs, towed trailers): a kinematic body that follows the hitch (see
    // _trailerStep). Its collider reports hits as this vehicle's and blocks shots, sight and other vehicles like the
    // hull; the contact with its own tractor at the hitch is filtered out (PhysicsSystem.hooks).
    this.trailer = null;
    if (def.trailer) {
      const D = def.trailer;
      const tb = ctx.physics.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, y, spawn.z));
      const tc = ctx.physics.world.createCollider(R.ColliderDesc.cuboid(D.half[0], D.half[1], D.half[2]).setCollisionGroups(cg).setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS), tb);
      ctx.physics.tagVehicle(tc, this);
      this.trailer = { body: tb, collider: tc, ax: 0, az: 0, curH: new THREE.Vector3(), prevH: new THREE.Vector3(), curQ: new THREE.Quaternion(), prevQ: new THREE.Quaternion(),
        h: new THREE.Vector3(), q: new THREE.Quaternion(), phi: 0 };
    }

    const nW = Math.max(1, def.wheels.length);
    this._k = (def.mass * 9.81) / (nW * Math.max(def.suspSag, 0.01));
    this._c = 2 * Math.sqrt(this._k * (def.mass / nW)) * def.suspDamp;
    this._yawInertia = (def.mass * (def.half[0] ** 2 + def.half[2] ** 2)) / 3;

    this.prevPos = new THREE.Vector3(spawn.x, y, spawn.z);
    this.curPos = this.prevPos.clone();
    this.prevQuat = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, spawn.yaw);
    this.curQuat = this.prevQuat.clone();
    /** Interpolated transform used by rendering, cameras and gameplay queries. */
    this.pos = this.prevPos.clone();
    this.quat = this.prevQuat.clone();
    this.vel = new THREE.Vector3();
    this._lastVel = new THREE.Vector3();

    if (this.trailer) this._trailerReset();
    this.visual = buildVehicleVisual(def, spawn.team, ctx.setupMaterial);
    setupTrackAnim(this);
    // (everything built so far under one node: the far proxy stands in for it; later additions — pennant, chute —
    // stay outside and show either way)
    { const vr = this.visual.root, full = new THREE.Group(); while (vr.children.length) full.add(vr.children[0]); vr.add(full); if (this.visual.glass) vr.add(this.visual.glass); this.visual.full = full; this.visual.proxy = null; this._proxyOn = false; }
    for (const h of this.visual.hatches) this._hasHatch[h.seat] = 1;
    this.doorOpen = new Float32Array(this.visual.doors.length);
    // Fields other systems keep on the vehicle, declared here so that every vehicle has the same shape (hidden class):
    // added on the fly, ~200 vehicles had ~55 shapes and every field access in the driving, flying and rendering code
    // took the slow, generic path. Number fields start as NaN (read by every use as the field being absent was);
    // fields whose absence is tested stay undefined.
    this._wheelSig = NaN;
    this.pooled = undefined; this.navShip = undefined; this.medevac = undefined; this.poolable = undefined; this.knockedOut = undefined; this._proxySig = NaN; this.deathKind = undefined; this._turretGone = null; this._tossMesh = null;
    this._carried = undefined; this._groundShip = undefined; this.dockShip = undefined; this._settle = NaN; this._lashM = undefined; this.tel = undefined;
    this._lash = undefined; this._decks = undefined; this._bigHit = undefined; this.rampDown = undefined; this._jlMat = undefined; this._assist = undefined;
    this._proxyChk = id % 15; this._proxyDirty = undefined; this._poseWas = NaN; /** Wheel heights and steering of the stand-in. @type {Float32Array|null} */ this._bakedWheels = null; this.oppNext = undefined; this._jl = undefined; this._proxyCool = NaN; this.lureT = NaN;
    this._jlState = undefined; this.logisticsRoute = undefined; this._padUp = undefined; this.crewBB = undefined; this.crates = undefined; this.idleStandby = undefined;
    this.cratesMax = undefined; this.prepWanted = NaN; this.hazard = NaN; this.dockDrive = undefined; this.craftDrive = undefined; this.chained = undefined; this._rearming = undefined; this._pennant = undefined;
    this._rearmedAt = NaN; this.crashes = NaN; this._clock = NaN; this._ashore = undefined; this.crashT = NaN; this._vb = null;
    // (its own driving, crashing and mounts)
    this._slopes = new Float32Array(Math.max(1, def.wheels.length) * 3); this._onDeck = false; this._read = false; this._rest = id; this._jolt = NaN; this._treeSpeed = NaN;
    /** Traversing speed of each mount. */
    this.slew = new Float32Array(def.mounts.length);
    this._hitT = NaN; this._doorQueue = NaN; this._slT = NaN; this._agile = NaN; this._trailT = NaN; this._tailSpin = NaN; this.tailLost = undefined; this._trapped = undefined;
    /** @type {any} dead hand on the controls */ this.deadman = null; /** @type {any} */ this.crashing = null; /** @type {any} */ this.spin = undefined;
    // (orders, loading and the deck of a ship)
    this.loadSpot = undefined; this.stickAt = undefined; this.cargoPending = undefined; this.jumpLight = undefined; this.csar = undefined; this.supplyHover = undefined; this.hoverBy = undefined; this.sfDrive = undefined;
    this.oppFlag = undefined; this.oppUntil = NaN; this.craftLift = undefined; this.craftSlot = undefined; this.navLaunch = undefined; this.deckTaxi = undefined; this._deckParked = undefined; this._dockDead = undefined;
    // (fighting, and what is left of it)
    this._lockT = undefined; this._guiding = NaN; this._armInbound = NaN; this._armBy = undefined; this._lastFireT = NaN; this._killedBy = undefined; this.exposedUntil = NaN; this.lampManual = undefined;
    this.bodies = undefined; this._scars = undefined; this._scarSys = undefined; this._gear = undefined; this._wheelGone = undefined; this._chuteMesh = undefined;
    /** Trunks it leans on (tree-motion.js). @type {any} */ this._trunks = null;
    if (ctx.scene) ctx.scene.add(this.visual.root);
    this._syncVisual();
    settle(this, [
      'rotorSpeed', '_doorT', 'fuel', 'steerAngle', 'oppNext', 'crates', 'cratesMax', '_combatT', 'oppFlag', 'flareUntil', 'flareReadyAt',
      'chaffUntil', 'wreckTimer', 'craftSlot', '_wheelGone', 'thrustMul', 'idleTime', 'mobility', 'towSpeedMul', '_flipTimer'
    ], ['stow', 'loading']);
  }

  _restHeight(x, z) {
    return Math.max(this.terrain.height(x, z), CONFIG.world.waterLevel - 0.4) + this.def.ride + 0.02;
  }

  get isAircraft() { return this._air; }

  /** Height of the hull bottom above the terrain. */
  get altitude() { return this.pos.y - this.def.ride - Math.max(this.terrain.height(this.pos.x, this.pos.z), CONFIG.world.waterLevel); }

  // --- Seats ----------------------------------------------------------------

  get driver() { return this.seats[0]; }
  get occupied() { for (let i = 0; i < this.seats.length; i++) if (this.seats[i]) return true; return false; }
  /** Occupant of seat i can be seen and shot (open vehicle, riding outside the hull, or turned out of an open hatch). */
  /** Seat behind glass (cab / cockpit) whose occupant is visible from outside while the interior is drawn. */
  seatGlazed(i) { const v = this.visual; return !!(v.cabinSeats && v.cabinSeats.has(i) && v.interior.visible); }

  seatExposed(i) { return !!(this.def.openSeats || (i >= 0 && (this.def.seats[i].exterior || this.hatchOpen[i] > 0.6))); }

  /**
   * World position of seat i (turret crews ride round with the turret).
   * @param {number} i @param {THREE.Vector3} out
   */
  seatWorld(i, out) { return this._seatPoint(i, this.def.seats[i].pos, out); }

  /** Seat-camera eye of seat i (turned out of the hatch for armour crews). @param {THREE.Vector3} out */
  seatEye(i, out) {
    const e = this.visual.ins.eyes;
    _eyeP[0] = e[i * 3]; _eyeP[1] = e[i * 3 + 1]; _eyeP[2] = e[i * 3 + 2];
    return this._seatPoint(i, _eyeP, out);
  }

  _seatPoint(i, p, out) {
    let x = p[0], z = p[2];
    const t = this.def.seats[i].turret;
    if (t >= 0) {
      const m = this.def.mounts[t].pos, a = this.mountYaw[t], c = Math.cos(a), sn = Math.sin(a);
      const dx = x - m[0], dz = z - m[2];
      x = m[0] + dx * c + dz * sn; z = m[2] - dx * sn + dz * c;
    }
    return out.set(x, p[1], z).applyQuaternion(this.quat).add(this.pos);
  }
  get occupants() { let n = 0; for (let i = 0; i < this.seats.length; i++) if (this.seats[i]) n++; return n; }
  hasFreeSeat() { for (let i = 0; i < this.seats.length; i++) if (!this.seats[i]) return true; return false; }
  /** A vehicle is boardable by a team when alive, not held by the enemy and not full. */
  boardableBy(team) { return this.alive && this.hasFreeSeat() && (!this.occupied || this.team === team); }

  /**
   * @param {import('./soldier.js').Soldier} s
   * @param {number} [prefer] seat to take when free
   * @returns {number} seat index or -1
   */
  /**
   * Where a soldier gets in or out of a seat: behind the hull at the troop door (rear doors, tailgate, ramp) for the
   * compartment of a carrier, otherwise beside the seat's side of the hull.
   * @param {number} seat @param {{x:number, y:number, z:number}} out
   */
  accessPoint(seat, out) {
    const sd = this.def.seats[seat], h = this.def.half;
    const rear = this.def.rearAccess && sd && sd.role === 'passenger' && !sd.front;
    const side = sd && sd.pos[0] >= 0 ? 1 : -1;
    _acc.set(rear ? side * 0.5 : side * (h[0] + 1.3), 0, rear ? (this.def.accessZ ?? -h[2] - 1.2) : (sd ? sd.pos[2] : 0)).applyQuaternion(this.quat);
    out.x = this.pos.x + _acc.x; out.z = this.pos.z + _acc.z;
    out.y = Math.max(this.terrain.height(out.x, out.z), this.pos.y - this.def.ride);
    return out;
  }

  /** Seconds a soldier waits at the troop door for it to open (and for the one ahead of him to get through). */
  _doorWait(seat) {
    const sd = this.def.seats[seat];
    if (!this.def.rearAccess || !sd || sd.role !== 'passenger' || sd.front || !this.doorOpen.length) return 0;
    let open = 0;
    for (const d of this.doorOpen) open += d;
    open /= this.doorOpen.length;
    const t = this.ctx.time || 0;
    const wait = Math.max(open > 0.7 ? 0 : 0.55 * (1 - open / 0.7), (this._doorQueue || 0) - t);
    this._doorQueue = t + wait + 0.35;
    return wait;
  }

  /** Local (body) point to world. */
  _lw(x, y, z, out) { return out.set(x, y, z).applyQuaternion(this.quat).add(this.pos); }

  /**
   * Walked route between seat i and the ground through the troop door / down the ramp, as world points
   * [x, y, z, ...] from the ground point `g` to the seat (reverse it for getting out); null when the seat is
   * entered straight from beside the hull. Carriers: from behind, through the rear door, down the middle of the
   * compartment to the seat's row, then into the seat. Ramp aircraft: up the ramp, along the hold floor.
   */
  accessRoute(i, g) {
    const sd = this.def.seats[i], def = this.def;
    if (!sd || !def.rearAccess || sd.role !== 'passenger' || sd.front || (this.isAircraft && this.altitude > 3)) return null;
    const R = def.rampDeck, p = sd.pos, gy = -def.ride + 0.02;
    const floor = R ? R.floor - def.ride : p[1] - 0.42;
    const pts = [g.x, g.y, g.z];
    const add = (x, y, z) => { this._lw(x, y, z, _acc); pts.push(_acc.x, _acc.y, _acc.z); };
    if (R) {
      const run = Math.sqrt(Math.max(0.1, R.length * R.length - R.floor * R.floor));
      add(0, gy + Math.max(0, this.terrain.height(this.pos.x, this.pos.z) - (this.pos.y - def.ride)), R.hinge - run - 0.3); // ramp lip
      add(0, floor, R.hinge + 0.2);                       // top of the ramp
    } else {
      const back = -def.half[2];
      add(0, gy, back - 0.8);                             // behind the door
      add(0, floor, back + 0.5);                           // through it
    }
    add(0, floor, p[2]);                                   // down the aisle to his row
    add(p[0], p[1], p[2]);                                 // into the seat
    return pts;
  }

  /** Inside the hold of a ramp aircraft (on its floor or ramp)? */
  inHold(p) {
    const R = this.def.rampDeck;
    if (!R) return false;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), dx = p.x - this.pos.x, dz = p.z - this.pos.z;
    const lz = dx * s + dz * c, lx = dx * c - dz * s;
    return Math.abs(lx) < R.hw + 0.3 && lz > R.hinge - 0.4 && lz < R.front + 0.6 && p.y > this.pos.y - this.def.ride + R.floor - 0.6;
  }

  /**
   * Waypoints (world x, z) for walking aboard a ramp aircraft to seat i on foot: behind the ramp's lip, the top of
   * the ramp, the aisle at the seat's row, and in front of the seat.
   */
  boardWalk(i) {
    const R = this.def.rampDeck, p = this.def.seats[i].pos;
    const run = Math.sqrt(Math.max(0.1, R.length * R.length - R.floor * R.floor));
    const out = [];
    for (const [x, z] of [[0, R.hinge - run - 0.8], [0, R.hinge + 0.8], [0, p[2]], [p[0] * 0.55, p[2]]]) { this._lw(x, 0, z, _acc); out.push({ x: _acc.x, z: _acc.z }); }
    return out;
  }

  /** The free passenger seat nearest to p (taking a seat from inside the hold), or -1. */
  nearestFreeSeat(p, role = 'passenger') {
    let best = -1, bd = 1e9;
    for (let i = 0; i < this.seats.length; i++) {
      const sd = this.def.seats[i];
      if (this.seats[i] || sd.role !== role || sd.front) continue;
      this.seatWorld(i, _acc);
      const d = (_acc.x - p.x) ** 2 + (_acc.z - p.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  enter(s, prefer = -1) {
    if (!this.boardableBy(s.team)) return -1;
    const i = prefer >= 0 && !this.seats[prefer] ? prefer : this.seats.indexOf(null);
    // Straight into the seat (no scripted climb-in / walk-in: it read as sliding through the hull).
    this._doorT = Math.max(this._doorT, 2.5);
    s.transFrom.copy(s.pos); s.transT = s.transDur = 0; s.transOut = false; s.transWait = 0; s.transPath = null;
    this.seats[i] = s;
    s.vehicle = this; s.seat = i;
    this.team = s.team;
    if (i === 0) { this.deadman = null; if (this.crashing && this.crashing.kind === 'pilot') this.crashing = null; }
    if (this.spin) for (let m = 0; m < this.spin.length; m++) if (this.operatorSeat(m) === i) this.spin[m] = 0;
    // a body in the seat: a soldier of the AI drags it out first; the player is asked (vehicle-bodies.js)
    if (this.bodies && this.bodies[i] && this.ctx.bus) this.ctx.bus.emit('vehicle:bodySeat', this, s, i);
    this._doorT = 2.5;
    this.aimYaw[i] = s.yaw; this.aimPitch[i] = 0;
    this.seatWeapon[i] = 0;
    if (i === 0) {
      this.heading = this.yaw;
      if (this.def.kind === 'jet') this.controls.throttle = this.grounded ? 0 : 0.85;
    }
    this.body.wakeUp();
    this.ctx.bus.emit('vehicle:enter', this, s, i);
    return i;
  }

  /** Moves a soldier to the next free seat (cycling). */
  /** A passenger moves into the empty driver's seat (AI: the driver was lost). @returns true when he did */
  takeWheel(s) {
    if (this.seats[0] || s.vehicle !== this || s.seat <= 0) return false;
    this.seats[s.seat] = null;
    this.seats[0] = s; s.seat = 0;
    this.deadman = null;
    if (this.bodies && this.bodies[0]) this.ctx.bus.emit('vehicle:bodySeat', this, s, 0);
    this.heading = this.yaw;
    this.ctx.bus.emit('vehicle:enter', this, s, 0);
    return true;
  }

  switchSeat(s) {
    const n = this.seats.length;
    for (let k = 1; k < n; k++) {
      const j = (s.seat + k) % n;
      if (this.seats[j] || (this.bodies && this.bodies[j])) continue;
      this.seats[s.seat] = null;
      this.seats[j] = s; s.seat = j;
      this.aimYaw[j] = s.yaw; this.aimPitch[j] = s.pitch;
      if (j === 0) this.heading = this.yaw;
      this.ctx.bus.emit('vehicle:enter', this, s, j);
      return true;
    }
    return false;
  }

  /**
   * Dismount in order (AI). Calm: one after another through the troop door / down the ramp at a walk, forming a
   * file behind the vehicle. Urgent (contact, hit, burning): everyone out at once at a run, fanning out to both
   * sides. The passengers stay seated until their turn (no one hangs in mid-air at the door).
   * @param {import('./soldier.js').Soldier[]} list @param {boolean} urgent
   */
  dismount(list, urgent) {
    const t = this.ctx.time || 0;
    // The door / ramp opens first (fast when it is urgent).
    const open = this.doorOpen.length ? this.doorOpen.reduce((a, b) => a + b, 0) / this.doorOpen.length : 1;
    const lead = this.def.rearAccess ? (urgent ? 0.25 : 0.4 + (1 - open) * (this.def.rampDeck ? 1.6 : 0.6)) : 0;
    this._doorT = Math.max(this._doorT, 4);
    let k = 0;
    const gap = urgent ? 0.14 : this.def.rampDeck ? 0.55 : 0.75;
    for (const s of list) {
      if (s.vehicle !== this) continue;
      s.exitAt = t + lead + k * gap;
      s.exitUrgent = urgent; s.exitSlot = k;
      k++;
    }
    // Seconds until the last one is out and clear (the vehicle waits that long before moving off).
    return k ? lead + (k - 1) * gap + (urgent ? 0.8 : 2.4) : 0;
  }

  /** Queued dismounts whose turn has come get out (called every frame). */
  processExits() {
    const t = this.ctx.time || 0;
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i];
      if (s && s.exitAt > 0 && t >= s.exitAt) { s.exitAt = 0; this.exit(s, { urgent: s.exitUrgent, slot: s.exitSlot || 0, queued: true }); }
    }
  }

  /** @param {import('./soldier.js').Soldier} s @param {{urgent?: boolean, slot?: number, queued?: boolean}} [o] */
  exit(s, o = {}) {
    if (s.vehicle !== this) return;
    s.exitAt = 0;
    const seat = s.seat;
    this.seatWorld(seat, s.transFrom);
    this._doorT = 2.5;
    this.seats[seat] = null;
    s.vehicle = null; s.seat = -1;
    const airborne = this.isAircraft && this.altitude > 3;
    const R = this.def.rampDeck, sdx = this.def.seats[seat];
    if (R && s.isPlayer && !airborne && this.grounded > 0 && Math.abs(this.speed) < 0.6 && sdx.role === 'passenger' && !sdx.front) {
      // The player stands up from his seat into the aisle of the hold and walks out himself (the ramp comes down).
      const p = sdx.pos;
      this._lw(p[0] * 0.4, R.floor - this.def.ride + 0.02, p[2], s.pos);
      s.transTo.copy(s.pos); s.transPath = null;
      s.velY = 0; s.grounded = true; s.parachute = false; s.yaw = this.yaw + Math.PI;
      s.transT = s.transDur = 0; s.transOut = false; s.transWait = 0;
      this.holdDoors(3);
      if (seat === 0) { const c = this.controls; c.steer = c.pitch = c.roll = c.yaw = c.collective = 0; }
      this.ctx.bus.emit('vehicle:exit', this, s);
      return;
    }
    if (airborne && this.def.rearAccess && this.def.accessZ !== undefined) {
      // Jumping from the end of the open ramp, below and behind the hold.
      _acc.set(0, -1.6, this.def.accessZ - 1.5).applyQuaternion(this.quat);
      s.pos.set(this.pos.x + _acc.x, this.pos.y + _acc.y, this.pos.z + _acc.z);
    } else if (airborne) { s.pos.x = this.pos.x; s.pos.z = this.pos.z; s.pos.y = this.pos.y - this.def.half[1] - 0.8; }
    else this.accessPoint(seat, s.pos);
    s.velY = airborne ? Math.min(0, this.vel.y) : 0;
    s.grounded = !airborne;
    // Bailing out of an aircraft deploys a parachute.
    s.parachute = airborne && this.altitude > 8;
    s.yaw = this.yaw;
    // Climbing out: a short move from the seat to the ground beside the vehicle (not when bailing out of an aircraft).
    // Through the troop door: it opens first, then they come out one after another.
    s.transPath = null;
    if (!airborne) {
      // Where he steps off: a calm file behind the troop door (alternating sides), or fanned out wide when urgent.
      const sd = this.def.seats[seat], rear = this.def.rearAccess && sd && sd.role === 'passenger' && !sd.front;
      if (rear && (o.queued || o.urgent)) {
        const k = o.slot || 0, side = k & 1 ? 1 : -1, az = this.def.accessZ ?? -this.def.half[2] - 1.2;
        const lx = o.urgent ? side * (1.8 + (k >> 1) * 0.9) : side * 0.7, lz = az - (o.urgent ? 1.5 + (k % 3) * 0.6 : 0.6 + (k >> 1) * 1.0);
        _acc.set(lx, 0, lz).applyQuaternion(this.quat);
        s.pos.x = this.pos.x + _acc.x; s.pos.z = this.pos.z + _acc.z;
        s.pos.y = Math.max(this.terrain.height(s.pos.x, s.pos.z), this.pos.y - this.def.ride);
      }
      // Out straight onto his spot (no scripted climb-out / walk down the aisle; the order of the file is kept by
      // the dismount queue).
      s.transTo.copy(s.pos); s.transPath = null; s.transOut = false; s.transWait = 0; s.transT = s.transDur = 0;
    } else s.transT = 0;
    if (seat === 0) {
      const c = this.controls;
      c.steer = c.pitch = c.roll = c.yaw = c.collective = 0;
      c.throttle = this.def.kind === 'jet' ? c.throttle : 0;
    }
    this.ctx.bus.emit('vehicle:exit', this, s);
  }

  /**
   * Mounts a seat currently operates: its own, plus crew weapons that fall
   * back to it while their seat is empty (a lone driver still fights the gun).
   * @returns {number[]}
   */
  mountList(seat) {
    const from = this.def.fallbackFrom[seat];
    return from >= 0 && !this.seats[from] ? this.def.seatMountsFallback[seat] : this.def.seatMounts[seat];
  }

  /** Seat that operates mount `k` right now. */
  operatorSeat(k) {
    const m = this.def.mounts[k], base = m.coax !== undefined ? this.def.mounts[m.coax] : m;
    return this.seats[base.seat] || base.fallbackSeat === undefined ? base.seat : base.fallbackSeat;
  }

  /** Soldier operating mount `k` (or null). */
  operator(k) { return this.seats[this.operatorSeat(k)]; }

  /** Pops a flare salvo (aircraft); returns false while reloading or out. */
  deployFlares(time) {
    if (this.flares <= 0 || time < this.flareReadyAt) return false;
    this.flares--;
    this.flareUntil = time + 2.2;
    // The same dispenser throws chaff: radar-guided missiles are spoofed by it, infrared ones by the flares.
    this.chaffUntil = time + 2.2;
    this.flareReadyAt = time + 3;
    this.ctx.bus.emit('flares', this);
    return true;
  }

  /** Mount index of the weapon a seat currently has selected (-1 = unarmed seat). */
  seatMount(seat) {
    const list = this.mountList(seat);
    if (!list || !list.length) return -1;
    return list[this.seatWeapon[seat] % list.length];
  }

  /** Cycles a seat's selected weapon; returns the new mount index. */
  cycleWeapon(seat) {
    const list = this.mountList(seat);
    if (!list || list.length < 2) return this.seatMount(seat);
    this.seatWeapon[seat] = (this.seatWeapon[seat] + 1) % list.length;
    return this.seatMount(seat);
  }

  /** Chassis yaw (heading of local +Z). */
  get yaw() {
    // Cached against the quaternion it was computed from (read hundreds of times a frame by the AI).
    const q = this.quat;
    if (q.x === this._yq[0] && q.y === this._yq[1] && q.z === this._yq[2] && q.w === this._yq[3]) return this._yaw;
    _fwd.set(0, 0, 1).applyQuaternion(q);
    this._yq[0] = q.x; this._yq[1] = q.y; this._yq[2] = q.z; this._yq[3] = q.w;
    return (this._yaw = Math.atan2(_fwd.x, _fwd.z));
  }

  /** World forward vector. @param {THREE.Vector3} out */
  forward(out) { return out.set(0, 0, 1).applyQuaternion(this.quat); }

  // --- Damage -----------------------------------------------------------------

  /**
   * Milestone 5 (no hit points): what a vehicle can still do is its modules and its crew (vehicle-damage.ts). `health`
   * is only a read-only summary of their condition (def.health × 0..1) for the HUD and the AI's judgements.
   */
  get health() { return this.alive ? this.def.health * (this.ctx.vdmg ? this.ctx.vdmg.condition(this) : 1) : 0; }
  set health(_v) { /* derived from modules; nothing to store */ }

  /** Records a hit (combat clock, last attacker) without damaging anything by itself. */
  noteHit(attacker) {
    this._combatT = 20;
    if (attacker) { this._hitT = this.ctx.time || 0; this.lastAttacker = attacker; }
  }

  /**
   * Damage that is not a resolved penetration (blast, fragments, a crash, a fire, a proximity warhead): spread over
   * the modules and, for soft-skinned vehicles, the crew (vehicle-damage.ts `generic`). Only an overwhelming amount
   * (≥ 1.5× the vehicle's rating: drowned, off the map, demolition) wrecks it outright.
   * @param {number} amount @param {any} [attacker] @param {string} [kind] 'blast' | 'crash' | 'fire' | 'mine'
   */
  damage(amount, attacker, kind = 'blast') {
    if (!this.alive || amount <= 0) return;
    this.noteHit(attacker);
    if (amount >= this.def.health * 1.5) { this.destroy(); return; }
    const V = this.ctx.vdmg;
    if (V) V.generic(this, amount, attacker, kind);
  }

  /** @param {number} amount repair work (in the vehicle's rating units): mends modules, worst first */
  repair(amount) {
    if (!this.alive) return false;
    const V = this.ctx.vdmg;
    return V ? V.repairModules(this, amount) : false;
  }

  destroy() {
    if (!this.alive) return;
    this.alive = false;
    this.wreckTimer = 14;
    // killed in the air: the wreck falls (and stays until it has come down: AirCrash)
    if (this.isAircraft && (this.def.kind === 'heli' || this.def.kind === 'jet') && this.altitude > 5 && startCrash(this, 'dead')) this.wreckTimer = 90;
    // (burnt black by a cook-off, a fuel fire or a blast; only battered when it is merely beyond repair)
    this.visual.material.color.setScalar(this.deathKind === 'wreck' ? 0.5 : 0.22);
    this.ctx.bus.emit('vehicle:destroyed', this, this.lastAttacker);
  }

  /** Puts its body (and its trailer's) into the physics or takes it out. */
  setEnabled(on) {
    this.enabled = on;
    this.body.setEnabled(on);
    this.trailer?.body.setEnabled(on);
  }

  /** Returns the vehicle to its spawn pad, fully repaired. */
  reset() {
    const s = this.spawn, y = this._restHeight(s.x, s.z);
    this.setEnabled(true);
    this.body.setTranslation({ x: s.x, y, z: s.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }, true);
    if (!this.def.static) {
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    this.alive = true;
    this.knockedOut = false;
    this.deathKind = undefined;
    this.deadman = null; if (this.spin) this.spin.fill(0);
    if (this.bodies) this.bodies.fill(null);
    if (this._turretGone) { this._turretGone.visible = true; this._turretGone = null; }
    this._tossMesh = null;
    if (this._scarSys) this._scarSys.clear(this);
    this.crashing = null; this._tailSpin = 0; this.tailLost = false;
    this.team = s.team;
    this.rotorSpeed = 0;
    this.hatchOpen.fill(0); this._combatT = 0; this._doorT = 0; this.seatView = false; this.doorManual = null; this.hatchPref = null; this.hatchHold = -1;
    if (this.doorOpen) this.doorOpen.fill(0);
    this.heading = s.yaw;
    this.lastAttacker = null;
    this.idleTime = 0;
    this.controls.throttle = 0;
    this.mountYaw.fill(0); this.mountPitch.fill(0); this.seatWeapon.fill(0);
    this.flareUntil = 0; this.flareReadyAt = 0; this.flares = this.def.kind === 'ground' ? 0 : this.def.kind === 'jet' ? 12 : 6; this.smokeCooldown = 0; this.radarOn = false; this.ropes = false;
    this.chaffUntil = 0;
    this.airdropped = false;
    // Milestone 5 module damage: whole again.
    if (this.dmgState) this.dmgState.reset(this.def);
    this.mobility = 1; this.thrustMul = 1; this.flightCritical = false; this.turretJam = false; this.gunDisabled = false; this.opticsDead = false;
    this.coldWreck = false; this.towSpeedMul = 1; this._towed = false;
    if (this.cargoOf || this.chute) { this.cargoOf = null; this.chute = false; this.visual.root.visible = true; if (this._chuteMesh) { this.visual.root.remove(this._chuteMesh); this._chuteMesh = null; } }
    for (const w of this.weapons) w.refill();
    this.fuel = 1; this.kits = this.kitsMax;
    if (this.tel) { this.tel.erect = 0; this.tel.queue.length = 0; this.tel.gone.length = 0; this.tel.hold = 0; }
    this.visual.material.color.setScalar(1);
    this.visual.root.visible = true;
    this.teleported();
  }

  /** Ground crew moves the (stopped) vehicle to (x, z) facing `yaw`: an aircraft turned round on its stand. */
  towTo(x, z, yaw) {
    const t = this.body.translation();
    this.body.setTranslation({ x, y: t.y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.teleported();
  }

  /**
   * One step of a ground-crew tug (pushback / tow): sets the pose a short way on, with no velocity, and keeps the
   * render interpolation (unlike towTo, which is a relocation). Called every frame while the tug has it.
   */
  tugTo(x, z, yaw) {
    const t = this.body.translation();
    this.body.setTranslation({ x, y: t.y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this._lastVel.set(0, 0, 0);
  }

  /** Call after moving the body directly: re-syncs state without registering a crash. */
  teleported() {
    const lv = this.body.linvel();
    this._lastVel.set(lv.x, lv.y, lv.z);
    this._read = false;
    this.capture();
    if (this.trailer) this._trailerReset();
    this.prevPos.copy(this.curPos); this.prevQuat.copy(this.curQuat);
    this.interpolate(1);
  }

  // --- Simulation -------------------------------------------------------------

  /** Applies drive, suspension and flight forces for one fixed step. */
  fixedUpdate(dt) {
    this.prevPos.copy(this.curPos);
    this.prevQuat.copy(this.curQuat);
    if (!this.enabled) return;
    const k = this.def.kind;
    // going down (pilot dead, or destroyed in the air): no longer flown
    if (this.crashing && (k === 'heli' || k === 'jet')) { stepCrash(this, dt); return; }
    if (k === 'heli') stepHelicopter(this, dt);
    else if (k === 'jet') stepJet(this, dt);
    else {
      // A missile launcher with its erector up (or going up) is jacked and braked: it cannot drive.
      const driving = this.alive && this.driver !== null && !(this.tel && telLocked(this)), c = this.controls;
      if (driving && !this.def.static && k === 'ground') this.fuel = Math.max(0, this.fuel - fuelBurn(c.throttle !== 0 ? this.speed + 2 : 0, this.def.maxSpeed, dt));
      const dm = this.deadman;
      if (!driving && dm && this.alive && this.driver === null && !this.def.static) {
        // A dead hand on the controls: the vehicle runs on until it crashes, runs dry or is destroyed.
        this.fuel = Math.max(0, this.fuel - fuelBurn(this.speed + 2, this.def.maxSpeed, dt) * (dm.kind === 'circle' ? 3 : 1));
        dm.t += dt;
        if (dm.kind === 'crash') { dm.thr *= 1 - dt * 0.06; dm.steer = clamp(dm.steer + (Math.random() - 0.5) * dt * 3 + dm.drift * dt, -1, 1); }
        const live = this.fuel > 0 && (this.mobility ?? 1) > 0;
        if (!live || (dm.kind === 'crash' && dm.t > 3 && Math.abs(this.speed) < 0.4)) this.deadman = null;
        if (this.body.isSleeping()) this.body.wakeUp();
        this.stepWheels(dt, live ? dm.thr : 0, dm.steer, !live);
        return;
      }
      // Out of fuel: the engine stalls (steering and brakes still work).
      const thr = driving && this.fuel > 0 ? c.throttle : 0;
      // On a tow rope the hull rolls free (brakes off, gearbox in neutral unless its own driver helps pull).
      this.stepWheels(dt, thr, driving ? c.steer : 0, this._towed ? false : !driving || c.brake);
    }
  }

  /** The mounts and weapons over the `dt` seconds of physics just stepped. */
  aim(dt) {
    if (!this.enabled || (this.crashing && this.isAircraft)) return;
    this._updateMounts(dt);
  }

  /**
   * Whether this step may do with less feeling for the ground: a ground vehicle far from the player, all its wheels down
   * on land (not a deck), on no steep slope and not just run into anything. Its wheels then start from where they found
   * the ground last step (one look each instead of two), and each keeps the slope under it for four steps (at 15 m/s: a
   * metre) instead of measuring it anew with four looks.
   */
  _coasting(up) {
    const e = this.ctx.eye, p = this.curPos;
    return this.def.kind === 'ground' && !!e && (p.x - e.x) ** 2 + (p.z - e.z) ** 2 > PROBE_FAR ** 2 && this.grounded === this.def.wheels.length
      && !this._onDeck && !this._towed && up > 0.94 && (this.ctx.time || 0) - (this._jolt || -9) > 1;
  }

  /**
   * Raycast suspension + tyre model (also the landing gear of jets).
   * @param {number} throttle -1..1 @param {number} steer -1..1 @param {boolean} brake
   */
  stepWheels(dt, throttle, steer, brake) {
    const body = this.body, def = this.def;
    // (lashed to a ship's deck: the deck carries it, ships._lashStep)
    if (this._lash) return;
    // (a ground vehicle whose driver gives no input stays asleep too: a crewed vehicle holding its position)
    const idle = throttle === 0 && steer === 0 && brake && this.def.kind === 'ground';
    if (body.isSleeping()) {
      if ((!this.driver || idle) && !this._towed) return;
      body.wakeUp();
    }
    // (plain numbers throughout: see stateOf)
    const S = stateOf(body), tx = S[0], ty = S[1], tz = S[2], lvx = S[7], lvy = S[8], lvz = S[9], avx = S[10], avy = S[11], avz = S[12], Q = /** @type {any} */ (_q);
    Q._x = S[3]; Q._y = S[4]; Q._z = S[5]; Q._w = S[6];
    _up.set(0, 1, 0).applyQuaternion(_q);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    const skid = def.maxSteer === 0;
    const fwdSpeed = lvx * _fwd.x + lvy * _fwd.y + lvz * _fwd.z;
    this.speed = fwdSpeed;
    const steerAngle = skid ? 0 : steer * def.maxSteer / (1 + Math.abs(fwdSpeed) * 0.07);
    const nW = def.wheels.length;
    const maxLen = def.suspRest + def.wheelRadius;
    let grounded = 0;
    // The wheels' impulses are summed here and applied once (a linear and an angular impulse about the centre of mass:
    // exactly what applying each at its point does — the velocities they read were taken before any was applied).
    // Two physics-engine calls per wheel per step, each building wasm vectors, were a large share of the frame.
    // (kept as plain numbers, here and in the ground's answers: handed to a function each fraction is a boxed number)
    let Jx = 0, Jy = 0, Jz = 0, Lx = 0, Ly = 0, Lz = 0, com = null;
    const T = this.terrain;
    // (ground velocity under the wheels: zero ashore, the deck's on a ship)
    let gx = 0, gz = 0, gw = 0;
    this._groundShip = null;
    const coast = this._coasting(_up.y), slope = this._slopes || (this._slopes = new Float32Array(nW * 3));
    if (coast) this._wheelStep++; else if (this._wheelStep) { this._wheelStep = 0; slope.fill(0); }
    this._onDeck = false;

    if (_up.y > 0.25) {
      for (let i = 0; i < nW; i++) {
        const w = def.wheels[i];
        _wp.x = w.pos[0]; _wp.y = w.pos[1]; _wp.z = w.pos[2]; _wp.applyQuaternion(_q);
        _r.copy(_wp);
        _wp.x += tx; _wp.y += ty; _wp.z += tz;
        // Ray along -up against the heightfield (two fixed-point refinements).
        // (a deck well above the wheel is a deckhead: a vehicle in a ship's dock under her flight deck)
        IO[2] = _wp.y + 1.2;
        let dist = 0;
        if (coast) dist = this.wheelDist[i]; else { IO[0] = _wp.x; IO[1] = _wp.z; T._ground(true); dist = (_wp.y - IO[3]) / _up.y; }
        IO[0] = _wp.x - _up.x * dist; IO[1] = _wp.z - _up.z * dist; T._ground(true);
        dist = (_wp.y - IO[3]) / _up.y;
        if (dist >= maxLen) { this.wheelDist[i] = maxLen; continue; }
        // a ship's deck moves: the tyre works against the deck under it (the ship's way and her turn), not the sea bed
        const hd = T.hitDeck, gs = hd && hd.ship;
        if (hd) this._onDeck = true;
        if (gs) { gx = gs.vel.x + gs.yawRate * (_wp.z - gs.pos.z); gz = gs.vel.z - gs.yawRate * (_wp.x - gs.pos.x); gw = gs.yawRate; this._groundShip = gs; }
        grounded++;
        this.wheelDist[i] = Math.max(dist, def.wheelRadius * 0.6);
        const back = -dist;
        _cp.x = _wp.x + _up.x * back; _cp.y = _wp.y + _up.y * back; _cp.z = _wp.z + _up.z * back;
        // Velocity of the anchor point: v + w x r.
        _vp.x = lvx + avy * _r.z - avz * _r.y - gx; _vp.y = lvy + avz * _r.x - avx * _r.z; _vp.z = lvz + avx * _r.y - avy * _r.x - gz;
        const comp = Math.min(maxLen - dist, def.suspRest + 0.25);
        let load = this._k * comp - this._c * _vp.dot(_up);
        load = clamp(load, 0, this.mass * 9.81 * 2.2);
        // (an impulse i at r from the centre of mass: i to the linear sum, r x i to the angular one)
        let ix = _up.x * load * dt, iy = _up.y * load * dt, iz = _up.z * load * dt;
        if (!com) com = body.worldCom(_com);
        let rx = _wp.x - com.x, ry = _wp.y - com.y, rz = _wp.z - com.z;
        Jx += ix; Jy += iy; Jz += iz;
        Lx += ry * iz - rz * iy; Ly += rz * ix - rx * iz; Lz += rx * iy - ry * ix;

        // Tyre frame on the ground plane.
        if (coast && slope[i * 3 + 1] > 0 && ((this._wheelStep + i) & 3)) { _n.x = slope[i * 3]; _n.y = slope[i * 3 + 1]; _n.z = slope[i * 3 + 2]; }
        else {
          IO[4] = _cp.x; IO[5] = _cp.z; T._normal(_n, false, true);
          if (coast) { slope[i * 3] = _n.x; slope[i * 3 + 1] = _n.y; slope[i * 3 + 2] = _n.z; }
        }
        _wf.copy(_fwd);
        // A steered wheel behind the centre (a taildragger's tail wheel) turns the other way for the same turn.
        if (w.steer && steerAngle !== 0) _wf.applyAxisAngle(_up, w.pos[2] < 0 ? -steerAngle : steerAngle);
        _wf.addScaledVector(_n, -_wf.dot(_n)).normalize();
        _ws.crossVectors(_n, _wf);
        const vF = _vp.dot(_wf);
        // Skid-steer hulls resist side slip at the hull, not per bogie, so they can pivot.
        const vS = skid ? (lvx - gx) * _ws.x + lvy * _ws.y + (lvz - gz) * _ws.z : _vp.dot(_ws);

        let thr = throttle;
        if (skid) thr = clamp(throttle + (w.pos[0] > 0 ? -steer : steer) * 0.9, -1, 1);
        let force;
        if (brake) force = clamp(-vF * this.mass * 5, -def.brakeForce, def.brakeForce);
        else if (thr !== 0 && w.driven) {
          const dir = Math.sign(thr);
          const along = vF * dir;
          // Milestone 5: a damaged engine / transmission / running gear loses drive (0 = mobility kill); towing caps speed.
          const topSpeed = (dir > 0 ? def.maxSpeed : def.reverseSpeed) * this.towSpeedMul * this.wadeMul;
          force = along < -0.6 ? dir * def.brakeForce : thr * def.engineForce * this.mobility * clamp(1.15 - along / topSpeed, 0, 1);
        } else force = clamp(-vF * this.mass * def.rolling, -def.brakeForce * 0.35, def.brakeForce * 0.35);
        let jF = (force / nW) * dt;
        let jS = -vS * (this.mass / nW) * def.lateralGrip;
        // Friction circle: the tyre can only transmit what its normal load allows.
        const budget = def.grip * load * dt;
        const want = Math.sqrt(jF * jF + jS * jS);   // (not Math.hypot, which makes garbage: this is every wheel at every step)
        if (want > budget) { const k = budget / want; jF *= k; jS *= k; }
        ix = _wf.x * jF + _ws.x * jS; iy = _wf.y * jF + _ws.y * jS; iz = _wf.z * jF + _ws.z * jS;
        // Apply most of the way up toward the CoM plane: keeps some body roll without flipping.
        const lift = ((tx - _cp.x) * _up.x + (ty - _cp.y) * _up.y + (tz - _cp.z) * _up.z) * 0.72;
        rx = _cp.x + _up.x * lift - com.x; ry = _cp.y + _up.y * lift - com.y; rz = _cp.z + _up.z * lift - com.z;
        Jx += ix; Jy += iy; Jz += iz;
        Lx += ry * iz - rz * iy; Ly += rz * ix - rx * iz; Lz += rx * iy - ry * ix;
      }
      _J.x = Jx; _J.y = Jy; _J.z = Jz; _L.x = Lx; _L.y = Ly; _L.z = Lz;
      if (com) { body.applyImpulse(_J, true); body.applyTorqueImpulse(_L, true); }
    } else if (!this.occupied && this.alive && Math.abs(fwdSpeed) < 1 && this.def.kind === 'ground') {
      // Flipped and abandoned: quietly self-right so the vehicle is not lost for the match.
      this._flipTimer += dt;
      if (this._flipTimer > 4) { this._flipTimer = 0; this._selfRight(); }
    }
    this.grounded = grounded;
    if (gx || gz) this.speed = (lvx - gx) * _fwd.x + lvy * _fwd.y + (lvz - gz) * _fwd.z;
    this.wheelSpin += (this.speed / Math.max(def.wheelRadius, 0.1)) * dt;
    this.steerAngle = steerAngle;
    // Amphibious hulls float and swim: buoyancy up to the waterline, track / water-jet thrust and drag in water.
    if (def.amphibious) {
      const depth = CONFIG.world.waterLevel - (ty - def.ride + 0.3);
      if (depth > 0) {
        const m = this.mass;
        _imp.x = 0; _imp.y = m * (9.81 * Math.min(1.25, depth / 0.9) - lvy * 1.2) * dt; _imp.z = 0;
        body.applyImpulse(_imp, true);
        _fwd.set(0, 0, 1).applyQuaternion(_q);
        const thrust = m * 2.2 * throttle * dt, drag = m * 0.6 * dt;
        _imp.x = _fwd.x * thrust - lvx * drag; _imp.y = 0; _imp.z = _fwd.z * thrust - lvz * drag;
        body.applyImpulse(_imp, true);
        const yawRate = avx * _up.x + avy * _up.y + avz * _up.z;
        const j = (steer * 0.5 - yawRate) * this._yawInertia * Math.min(1, 6 * dt);
        _imp.x = _up.x * j; _imp.y = _up.y * j; _imp.z = _up.z * j;
        body.applyTorqueImpulse(_imp, true);
      }
    }

    if (skid && grounded >= 3) {
      const yawRate = avx * _up.x + avy * _up.y + avz * _up.z;
      const target = steer * def.turnRate * (throttle < -0.1 ? -1 : 1) + gw;
      const j = (target - yawRate) * this._yawInertia * Math.min(1, 9 * dt);
      _imp.x = _up.x * j; _imp.y = _up.y * j; _imp.z = _up.z * j;
      body.applyTorqueImpulse(_imp, true);
    }
    // Parked and settled: put the body to sleep (no suspension rays, no solver work) until its driver gives an input
    // or something hits it. The suspension impulses above wake it every step otherwise, and most of the fleet stands
    // empty in its garages for most of the match.
    if ((!this.driver || (idle && !this._groundShip)) && !this._towed && grounded === nW && Math.abs(lvx) + Math.abs(lvy) + Math.abs(lvz) < 0.1 && Math.abs(avx) + Math.abs(avy) + Math.abs(avz) < 0.06) {
      if ((this._settle = (this._settle || 0) + dt) > 1) { this._settle = 0; body.sleep(); }
    } else this._settle = 0;
  }

  _selfRight() {
    const t = this.body.translation();
    const yaw = this.yaw;
    this.body.setTranslation({ x: t.x, y: this._restHeight(t.x, t.z) + 0.4, z: t.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this._lastVel.set(0, 0, 0);
  }

  /** Slews each weapon mount toward its operator's requested world aim. */
  _updateMounts(dt) {
    const def = this.def;
    _qi.copy(this.curQuat).invert();
    for (let i = 0; i < def.mounts.length; i++) {
      const m = def.mounts[i];
      this.weapons[i].update(dt);
      if (m.coax !== undefined) { this.mountYaw[i] = this.mountYaw[m.coax]; this.mountPitch[i] = this.mountPitch[m.coax]; continue; }
      // Vertical-launch erector: driven by the launch sequence, not by the aim (the missile steers itself).
      if (this.tel && i === this.tel.mount) { this.mountYaw[i] = 0; this.mountPitch[i] = telPitch(this); continue; }
      if (m.turnRate === 0) continue;
      // Milestone 5: a jammed turret ring stops the traverse (hull-fixed mounts and elevation still work).
      if (this.turretJam && m.yawMin === undefined && this.def.kind === 'ground') { const op0 = this.operatorSeat(i); if (this.seats[op0]) { const cp0 = Math.cos(this.aimPitch[op0]); _v.set(Math.sin(this.aimYaw[op0]) * cp0, Math.sin(this.aimPitch[op0]), Math.cos(this.aimYaw[op0]) * cp0).applyQuaternion(_qi); this.mountPitch[i] += clamp(clamp(Math.asin(clamp(_v.y, -1, 1)), m.pitchMin, m.pitchMax) - this.mountPitch[i], -m.turnRate * dt, m.turnRate * dt); } continue; }
      // Spinning turret: its gunner died traversing it and the drive still runs — it keeps going round
      // (whoever else is aboard cannot override a dead man's hand on the traverse).
      const sp = this.spin && this.spin[i];
      if (sp && !this.seats[(m.coax !== undefined ? def.mounts[m.coax] : m).seat]) { if (this.alive) this.mountYaw[i] = (this.mountYaw[i] + sp * dt) % (Math.PI * 2); continue; }
      const op = this.operatorSeat(i);
      if (!this.seats[op]) continue;
      const yaw = this.aimYaw[op], pitch = this.aimPitch[op];
      const y0 = this.mountYaw[i];
      const cp = Math.cos(pitch);
      _v.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp).applyQuaternion(_qi);
      let wantYaw = Math.atan2(_v.x, _v.z);
      if (m.yawMin !== undefined) wantYaw = clamp(wantYaw, m.yawMin, /** @type {number} */ (m.yawMax));
      const wantPitch = clamp(Math.asin(clamp(_v.y, -1, 1)), m.pitchMin, m.pitchMax);
      this.mountYaw[i] = m.yawMin !== undefined
        ? this.mountYaw[i] + clamp(wantYaw - this.mountYaw[i], -m.turnRate * dt, m.turnRate * dt)
        : turnToward(this.mountYaw[i], wantYaw, m.turnRate * dt);
      this.mountPitch[i] += clamp(wantPitch - this.mountPitch[i], -m.turnRate * dt, m.turnRate * dt);
      // (how fast it is traversing right now: a gunner killed mid-traverse leaves it spinning)
      if (m.yawMin === undefined) (this.slew || (this.slew = new Float32Array(def.mounts.length)))[i] = angleDelta(y0, this.mountYaw[i]) / dt;
    }
  }

  /** How far (rad) mount `i` still is from its operator's requested aim. */
  aimError(i) {
    const m = this.def.mounts[i];
    if (m.turnRate === 0 || (this.tel && i === this.tel.mount)) return 0;
    const k = m.coax !== undefined ? m.coax : i;
    const seat = this.operatorSeat(k);
    _qi.copy(this.curQuat).invert();
    const yaw = this.aimYaw[seat], cp = Math.cos(this.aimPitch[seat]);
    _v.set(Math.sin(yaw) * cp, Math.sin(this.aimPitch[seat]), Math.cos(yaw) * cp).applyQuaternion(_qi);
    return Math.abs(angleDelta(this.mountYaw[k], Math.atan2(_v.x, _v.z)));
  }

  /**
   * World-space muzzle position and firing direction of mount `i` for the next
   * shot (multi-barrel mounts cycle through their muzzles).
   * @param {THREE.Vector3} outPos @param {THREE.Vector3} outDir
   */
  getMuzzle(i, outPos, outDir) {
    const def = this.def, m = def.mounts[i];
    const base = m.coax !== undefined ? def.mounts[m.coax] : m;
    const yaw = this.mountYaw[i], pitch = this.mountPitch[i], cp = Math.cos(pitch);
    // Yaw pivot (follows a parent turret's rotation when mounted on one).
    const p = /** @type {number[]} */ (base.pos);
    if (base.parent !== undefined) {
      const pp = /** @type {number[]} */ (def.mounts[base.parent].pos), py = this.mountYaw[base.parent];
      const dx = p[0] - pp[0], dz = p[2] - pp[2], c = Math.cos(py), s = Math.sin(py);
      _a.set(pp[0] + dx * c + dz * s, p[1], pp[2] - dx * s + dz * c);
    } else _a.set(p[0], p[1], p[2]);
    // Pitch frame: yaw about Y, then pitch (positive = up).
    _wq.setFromEuler(_we.set(-pitch, yaw, 0, 'YXZ'));
    const tr = base.trunnion || [0, 0, 0];
    _v.set(tr[0], tr[1], tr[2]).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    _a.add(_v);
    const list = m.muzzles, off = m.offset;
    let ox = 0, oy = 0, oz = 0;
    if (off) { ox += off[0]; oy += off[1]; oz += off[2]; }
    if (list && list.length) { const mz = list[this.weapons[i].shot % list.length]; ox += mz[0]; oy += mz[1]; oz += mz[2]; }
    _v.set(ox, oy, oz + (m.barrel || 0)).applyQuaternion(_wq);
    outDir.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
    if (base.trailer && this.trailer) {
      // Launcher on the trailer: through the trailer's frame about the hitch.
      const hl = def.trailer.hl, T = this.trailer;
      outPos.copy(_a).add(_v).sub(_b.set(hl[0], hl[1], hl[2])).applyQuaternion(T.q).add(T.h);
      outDir.applyQuaternion(T.q);
      return;
    }
    outPos.copy(_a).add(_v).applyQuaternion(this.quat).add(this.pos);
    outDir.applyQuaternion(this.quat);
  }

  /** Captures the post-step transform and converts hard impacts into damage. */
  capture() {
    // (one that has gone to sleep has been read since: nothing moves it without waking it)
    const asleep = this.enabled && this.body.isSleeping();
    if (asleep && this._read) return;
    this._read = asleep;
    const S = stateOf(this.body), tx = S[0], ty = S[1], tz = S[2], lx = S[7], ly = S[8], lz = S[9];
    // (written in place: each fraction handed to a function that the compiler does not take in is a boxed number)
    const P = this.curPos, V = this.vel, last = this._lastVel;
    P.x = tx; P.y = ty; P.z = tz;
    const Q = /** @type {any} */ (this.curQuat);
    Q._x = S[3]; Q._y = S[4]; Q._z = S[5]; Q._w = S[6]; Q._onChangeCallback();
    V.x = lx; V.y = ly; V.z = lz;
    this.airspeed = V.length();
    if (this.alive && this.enabled) {
      const dv = Math.sqrt((lx - last.x) ** 2 + (ly - last.y) ** 2 + (lz - last.z) ** 2);
      if (dv > 0.8) this._jolt = this.ctx.time || 0;
      const threshold = this.def.kind === 'heli' ? 3.2 : this.def.kind === 'jet' ? 5 : 5.5;
      if (dv > threshold) {
        // Collision: counted for the driving statistics (unless a blast just threw it: a hit in the last 0.3 s).
        const now = this.ctx.time || 0;
        if (now - (this._hitT || -1e9) > 0.3) { this.crashes = (this.crashes || 0) + 1; this.crashT = now; }
        // An aircraft hitting the ground hard, or a vehicle in a violent smash, is wrecked; lesser knocks damage the
        // running gear / airframe modules.
        if (dv > (this.def.kind === 'heli' ? 14 : this.def.kind === 'jet' ? 22 : 18)) this.destroy();
        else this.damage((dv - threshold) * this.def.crashDamage, null, 'crash');
      }
      const half = this.terrain.seaHalf;
      const lost = this.isAircraft
        ? Math.max(Math.abs(tx), Math.abs(tz)) > half + CONFIG.match.airLimit
        : !this.terrain.inSea(tx, tz, 3);
      // Drowned in deep water, or flown / driven off the edge of the world.
      if ((ty < -3 && !this.def.amphibious) || lost) this.destroy();
    }
    last.x = lx; last.y = ly; last.z = lz;
    if (this.trailer) this._trailerStep();
  }

  /** Hitch point in world space from the latest physics state. */
  _hitchWorld(out) {
    const hl = this.def.trailer.hl;
    return out.set(hl[0], hl[1], hl[2]).applyQuaternion(this.curQuat).add(this.curPos);
  }

  /** Trailer straight behind the hitch (spawn, reset, teleport). */
  _trailerReset() {
    const T = this.trailer, D = this.def.trailer;
    this._hitchWorld(T.curH);
    _fwd.set(0, 0, 1).applyQuaternion(this.curQuat);
    const yaw = Math.atan2(_fwd.x, _fwd.z);
    T.ax = T.curH.x - Math.sin(yaw) * D.L; T.az = T.curH.z - Math.cos(yaw) * D.L;
    T.phi = 0;
    this._trailerPose(yaw, true);
    T.prevH.copy(T.curH); T.prevQ.copy(T.curQ); T.h.copy(T.curH); T.q.copy(T.curQ);
  }

  /**
   * Trailer kinematics, once per physics step: the hitch moves with the tractor and the trailer's axle follows it
   * along a tractrix (it stays on the line to the hitch, at the trailer's wheelbase), so the trailer swings out and
   * tracks inside the tractor in a turn and straightens behind it; the articulation is limited to `maxAngle`. Its
   * pitch follows the ground under its axle.
   */
  _trailerStep() {
    const T = this.trailer, D = this.def.trailer;
    T.prevH.copy(T.curH); T.prevQ.copy(T.curQ);
    this._hitchWorld(T.curH);
    _fwd.set(0, 0, 1).applyQuaternion(this.curQuat);
    const yaw = Math.atan2(_fwd.x, _fwd.z);
    let th = Math.atan2(T.curH.x - T.ax, T.curH.z - T.az);
    const phi = angleDelta(yaw, th);
    if (Math.abs(phi) > D.maxAngle) th = yaw + Math.sign(phi) * D.maxAngle;
    T.phi = angleDelta(yaw, th);
    T.ax = T.curH.x - Math.sin(th) * D.L; T.az = T.curH.z - Math.cos(th) * D.L;
    this._trailerPose(th, false);
    if (T.body.isEnabled() !== this.enabled) T.body.setEnabled(this.enabled);
  }

  /** Orientation from the heading and the ground under the axle; places the kinematic collider. */
  _trailerPose(th, now) {
    const T = this.trailer, D = this.def.trailer;
    const ground = Math.max(this.terrain.height(T.ax, T.az), CONFIG.world.waterLevel - 0.4);
    const sb = clamp((ground + D.wheelR - T.curH.y - D.wy) / D.L, -0.5, 0.5);
    T.curQ.setFromEuler(_we.set(Math.asin(sb), th, 0, 'YXZ'));
    _a.set(D.c[0], D.c[1], D.c[2]).applyQuaternion(T.curQ).add(T.curH);
    if (now) { T.body.setTranslation(_a, true); T.body.setRotation(T.curQ, true); }
    else { T.body.setNextKinematicTranslation(_a); T.body.setNextKinematicRotation(T.curQ); }
  }

  /** Blends the two most recent physics states for jitter-free rendering. */
  interpolate(alpha) {
    // (one that stands where it stood at the last step, and is already shown there, has nothing to blend)
    if (!(this.pos.equals(this.curPos) && this.prevPos.equals(this.curPos))) this.pos.lerpVectors(this.prevPos, this.curPos, alpha);
    if (!(this.quat.equals(this.curQuat) && this.prevQuat.equals(this.curQuat))) this.quat.slerpQuaternions(this.prevQuat, this.curQuat, alpha);
    if (this.trailer) { const T = this.trailer; T.h.lerpVectors(T.prevH, T.curH, alpha); T.q.slerpQuaternions(T.prevQ, T.curQ, alpha); }
    this._syncVisual();
  }

  _syncVisual() {
    const vis = this.visual, def = this.def;
    if (!vis.root.position.equals(this.pos)) vis.root.position.copy(this.pos);
    if (!vis.root.quaternion.equals(this.quat)) vis.root.quaternion.copy(this.quat);
    // The trailer node turns about the hitch by the trailer's attitude relative to the tractor.
    if (vis.trailer && this.trailer) vis.trailer.quaternion.copy(this.quat).invert().multiply(this.trailer.q);
    if (vis.wheels) {
      // (only when a wheel moved: a parked fleet re-uploading every wheel matrix every frame was pure waste)
      let sig = this.wheelSpin * 1.618 + this.steerAngle * 7.31;
      for (let i = 0; i < def.wheels.length; i++) sig += this.wheelDist[i] * (i + 3.7);
      if (sig !== this._wheelSig) {
        this._wheelSig = sig;
        for (let i = 0; i < def.wheels.length; i++) {
          const w = def.wheels[i];
          _v.set(w.pos[0], w.pos[1] - (this.wheelDist[i] - def.wheelRadius), w.pos[2]);
          _wq.setFromEuler(_we.set(this.wheelSpin, w.steer ? this.steerAngle : 0, 0, 'YXZ'));
          _m4.compose(_v, _wq, i === this._wheelGone ? _sc0 : _sc);
          vis.wheels.setMatrixAt(i, _m4);
        }
        vis.wheels.instanceMatrix.needsUpdate = true;
      }
    }
    for (let i = 0; i < vis.mounts.length; i++) {
      const node = vis.mounts[i];
      if (!node) continue;
      const parent = def.mounts[i].parent;
      const y = this.mountYaw[i] - (parent !== undefined ? this.mountYaw[parent] : 0), x = -this.mountPitch[i];
      if (node.yaw.rotation.y !== y) node.yaw.rotation.y = y;
      if (node.pitch.rotation.x !== x) node.pitch.rotation.x = x;
      if (node.covers) turnCovers(node.covers, -x);
    }
  }

  /**
   * Hatches and doors: the crew turns out of open hatches when there is no
   * fight (an AI crewman with a visible enemy, or a hit, buttons the vehicle
   * up for 20 s; the player is turned out while looking from the seat);
   * doors open while people get in or out (and while a helicopter's ropes are
   * down). Runs for every vehicle (turned-out crews can be seen and shot);
   * the meshes are only animated near the camera.
   */
  _updateHatches(dt) {
    const seats = this.seats;
    if (this._combatT > 0) this._combatT -= dt;
    for (let i = 0; i < seats.length; i++) {
      const o = seats[i];
      if (o && o.ai && o.ai.target && o.ai.targetVisible) { this._combatT = Math.max(this._combatT, 20); break; }
    }
    const k = Math.min(1, dt * 2.5);
    for (let i = 0; i < seats.length; i++) {
      if (!this._hasHatch[i]) continue;
      const o = seats[i];
      const want = o && this.alive && (i === this.hatchHold || (o.isPlayer ? (this.hatchPref ?? this.seatView) : this._combatT <= 0)) ? 1 : 0;
      this.hatchOpen[i] += (want - this.hatchOpen[i]) * k;
    }
    if (this._doorT > 0) this._doorT -= dt;
    // Abandoned out in the field (crew bailed out or killed): doors left hanging open, so an empty vehicle
    // reads differently from a manned one with its hatches shut for combat.
    // A manual open / close (player, key G) holds until the vehicle drives off or the jet takes off.
    if (this.doorManual !== null && ((this.def.kind === 'ground' && Math.abs(this.speed) > 6) || (this.def.kind === 'jet' && this.altitude > 2) || !this.alive)) this.doorManual = null;
    const dWant = this.doorManual !== null ? this.doorManual : this._doorT > 0 || this.ropes || (this.alive && !this.occupied && this.idleTime > 2) ? 1 : 0;
    for (let i = 0; i < this.doorOpen.length; i++) this.doorOpen[i] += (dWant - this.doorOpen[i]) * Math.min(1, dt * 3);
  }

  /** Opens or closes every door, ramp, tailgate and canopy of the vehicle (player request). */
  toggleDoors() {
    if (!this.doorOpen.length) return false;
    let sum = 0;
    for (const d of this.doorOpen) sum += d;
    this.doorManual = sum / this.doorOpen.length > 0.5 ? 0 : 1;
    return true;
  }

  /** Player turns out of / closes down the hatch over their seat. @param {number} seat */
  toggleHatch(seat) {
    if (seat < 0 || !this._hasHatch[seat]) return false;
    this.hatchPref = this.hatchOpen[seat] > 0.5 ? 0 : 1;
    return true;
  }

  /** Keeps a door open (boarding / unloading in progress). */
  holdDoors(t = 1.5) { if (this._doorT < t) this._doorT = t; }

  /** Moves hatch lids, doors and (when the interior is drawn) the controls. */
  /** @param {boolean} [cab]  the controls in the cabin too, seen or not (for a stand-in) */
  _animateParts(cab = false) {
    const vis = this.visual;
    // (a rotation set re-derives the node's quaternion even when unchanged: only what moved is set)
    for (const h of vis.hatches) { const a = -this.hatchOpen[h.seat] * 1.75; if (h.node.rotation.x !== a) h.node.rotation.x = a; }
    for (let i = 0; i < vis.doors.length; i++) moveDoor(vis.doors[i], this.doorOpen[i]);
    if (!vis.interior.visible && !cab) return;
    const c = this.controls;
    for (const ct of vis.controls) {
      const n = ct.node;
      switch (ct.kind) {
        case 'wheel': n.rotation.set(ct.tilt ?? 0.5, 0, -this.steerAngle * 5); break;
        case 'tiller': n.rotation.x = -Math.max(0, ct.side * (c.steer || 0)) * 0.45 - Math.max(0, -(c.throttle || 0)) * 0.2; break;
        case 'cyclic': case 'stick': n.rotation.set((c.pitch || 0) * 0.25, 0, -(c.roll || 0) * 0.25); break;
        case 'collective': n.rotation.x = -(c.collective || 0) * 0.3; break;
        case 'throttle': n.rotation.x = -(c.throttle || 0) * 0.6; break;
      }
    }
  }

  /** Per-frame cosmetic update (rotors, radars, LOD). @param {number} camDistSq */
  updateVisual(dt, camDistSq) {
    // running treads: near the camera, while it moves
    if (this.visual.track && camDistSq < TREAD2 && this.enabled && !this.body.isSleeping()) stepTrackAnim(this, dt);
    const vis = this.visual;
    // Convoy pennant: a small team-coloured flag on a whip aerial marks vehicles travelling as a planned convoy
    // (flown half-mast-low while it forms up), so a column reads differently from traffic that happens to bunch.
    const pen = this.convoyFlag > 0 && this.alive && camDistSq < 260 * 260;
    if (pen && !this._pennant) this._pennant = makePennant(this);
    if (this._pennant) {
      this._pennant.visible = pen;
      if (pen) {
        const f = this._pennant.children[1];
        f.position.y = this.convoyFlag === 1 ? 1.2 : 2.0;
        f.rotation.y = Math.sin(this._clock = (this._clock || 0) + dt * (2.5 + Math.abs(this.speed) * 0.4)) * 0.35;
      }
    }
    this._updateHatches(dt);
    // Shown by its stand-in, parked and empty: nothing on it moves. It is looked over every fourth frame.
    if (this._proxyOn && !pen && !this.occupied && !this.seatView && !this._towed && camDistSq > PROXY_NEAR2 && !this.ctx.noProxy && this.vel.lengthSq() < 0.04 && (this._rest = ((this._rest ?? this.id) + 1) & 3)) return;
    // Glazed cabs and cockpits: the interior shows through the windows from outside when near.
    // Full quality at any range: no distance-based level of detail on vehicles.
    // (a cabin's interior only through the tinted glass up close: past 60 m it is not to be made out)
    vis.interior.visible = this.seatView || vis.ins.open || (!!vis.cabin && camDistSq < CABIN2 * (vis.interior.visible ? 1.21 : 1));
    if (vis.doorGlass.length && vis.doorGlass[0].visible !== vis.interior.visible) for (let i = 0, gs = vis.doorGlass; i < gs.length; i++) { const g = gs[i]; g.visible = vis.interior.visible; }
    if (vis.glass) vis.glass.visible = true;
    this._animateParts();
    for (let j = 0, rs = vis.rotors; j < rs.length; j++) { const r = rs[j];
      const a = this.rotorSpeed * r.rate * r.dir * dt;
      if (a === 0) continue;
      if (r.axis === 'y') r.node.rotation.y += a; else if (r.axis === 'z') r.node.rotation.z += a; else r.node.rotation.x += a;
    }
    // Aircraft position lights burn while crewed; the red beacons flash once a second, the wingtip strobes double-flash.
    const al = vis.airLights;
    if (al) {
      const on = this.alive && this.occupied;
      if (al.steady.visible !== on) al.steady.visible = on;
      if (on) {
        al.t += dt;
        const b = (al.t + al.phase) % 1.05, st = (al.t + al.phase * 1.7) % 1.4;
        al.beacon.visible = b < 0.16;
        al.strobe.visible = st < 0.05 || (st > 0.13 && st < 0.18);
      } else { al.beacon.visible = false; al.strobe.visible = false; }
    }
    // Helicopter searchlight: aimed by its operator (the co-pilot / gunner, else the pilot) — where a player looks,
    // where a bot's target is; with nothing to look at it sweeps slowly ahead and below.
    const hl = vis.headlights;
    if (hl && hl.pivot && hl.lit) {
      const opSeat = this.seats[1] ? 1 : 0, op = this.seats[opSeat];
      let ly, lp;
      const aimed = op && (op.isPlayer || (op.ai && op.ai.target));
      if (aimed) {
        ly = Math.atan2(Math.sin(this.aimYaw[opSeat] - this.yaw), Math.cos(this.aimYaw[opSeat] - this.yaw));
        lp = (this.aimPitch[opSeat] || 0);
      } else {
        this._slT = (this._slT || 0) + dt;
        ly = Math.sin(this._slT * 0.35) * 0.7; lp = -0.55 + Math.sin(this._slT * 0.23) * 0.15;
      }
      const ty = Math.max(-1.7, Math.min(1.7, ly)), tp = Math.max(-1.45, Math.min(0.15, lp));
      const k = Math.min(1, dt * 3);
      hl.pivot.rotation.y += (ty - hl.pivot.rotation.y) * k;
      hl.pivot.rotation.x += (-tp - hl.pivot.rotation.x) * k;
    }
    // Retractable gear: down near the ground, up once well airborne.
    if (vis.gear) vis.gear.visible = !this.isAircraft || this.altitude < 25 || this.grounded > 0;
    // Strategic missile TEL: the missiles leave the erector when fired and are back after the reload.
    if (this.def.magazineMount !== undefined && vis.mounts[this.def.magazineMount]) {
      const w = this.weapons[this.def.magazineMount], mv = /** @type {any} */ (vis.mounts[this.def.magazineMount]);
      // Separate rounds: each leaves the rails when its missile launches.
      if (mv.rounds) for (let k = 0; k < mv.rounds.length; k++) mv.rounds[k].visible = this.tel ? !this.tel.gone[k] : !w || w.ammo > k;
      else mv.pitch.visible = !w || w.ammo > 0;
    }
    if (vis.spinners.length && this.alive && this.occupied) for (let n = 0, ss = vis.spinners; n < ss.length; n++) { const s = ss[n]; s.node.rotation.y += s.rate * dt; }
    if (!this._detailOn) { this._detailOn = true; for (const d of vis.detail) d.visible = true; }
    if (vis.wheels) vis.wheels.visible = true;
    // parked and unmanned, not right beside the camera: the baked proxy. A part that moves or shows / hides takes
    // the vehicle off its proxy for a moment and it is baked again once it has settled.
    const still = this._lash || (this.vel.lengthSq() < 0.04 && Math.abs(this.rotorSpeed || 0) < 1e-3);
    const now = performance.now();
    const B = this.ctx.batches;
    const proxy = camDistSq > (B && !this._proxyOn ? STAND_OUT2 : PROXY_NEAR2) && !this.ctx.noProxy && !this.occupied && !this.seatView && still && (B || !this.def.static) && !this._towed
      && !(now < (this._proxyCool || 0));
    if (proxy) {
      if (this._proxyOn && (this._proxyChk = (this._proxyChk || 0) + 1) % 4 === 0 && outdated(this)) {
        setProxy(this, false); this._proxyCool = now + 1500; this._proxyDirty = true;
      } else if (!this._proxyOn && now - _lastBake > 6) {
        // (with batches one is baked at a time, over a few frames)
        if (B && _job) { /* wait, drawn from its parts */ }
        else if (!vis.proxy || this._proxyDirty || outdated(this)) {
          // (batched it costs nothing to wait: baked once its pose has been the same for a second, or a turret still
          // turning home would be baked over and over)
          const sig = B ? proxySig(this) : 0;
          if (B && sig !== this._poseWas) { this._poseWas = sig; this._proxyCool = now + 1000; }
          else {
            this._proxyDirty = false;
            if (B) _job = { v: this, steps: bakeSteps(this) }; else { bakeProxy(this); setProxy(this, true); }
          }
        } else {
          if (B) B.detachLive(this);
          setProxy(this, true);
        }
      }
    } else if (this._proxyOn) setProxy(this, false);
    if (this.def.static) vis.root.visible = this.alive || this.wreckTimer > 0;
    if (B) {
      B.setDistance(this, Math.sqrt(camDistSq));
      // anything else past the near distance (crewed, moving, or settling before its stand-in shows): its own parts, batched
      const on = B.isLive(this), live = !this._proxyOn && !this.seatView && !this.ctx.noProxy && vis.root.visible && camDistSq > (on ? LIVE_NEAR2 : LIVE_OUT2);
      if (live && !on) { if (now - _lastBake > 6) { B.attachLive(this); _lastBake = performance.now(); } } else if (on && !live) B.detachLive(this);
      if (B.isLive(this)) { const T = vis.track; B.updateLive(this, !!T && camDistSq < TREAD2 && (T.u.x !== 0 || T.u.y !== 0)); }
    }
    // Shadows: every vehicle inside the shadow range casts (beyond it the cascades do not reach anyway).
    const shadowR = 180;
    const shadow = camDistSq < shadowR * shadowR * (this._shadowOn ? 1.1 : 1);
    if (shadow !== this._shadowOn) {
      this._shadowOn = shadow;
      if (B) B.detachShade(this);
      for (let mI = 0, ms = vis.casters; mI < ms.length; mI++) { const m = ms[mI]; m.castShadow = shadow; }
      if (vis._proxyCasters) for (let mI2 = 0, mList = vis._proxyCasters; mI2 < mList.length; mI2++) { const m = mList[mI2]; m.castShadow = shadow; }
    }
    // (right by the camera it draws itself; its shadow, in every shadow map again, comes from the batches)
    if (B) {
      const want = shadow && vis.root.visible && !this._proxyOn && !B.isLive(this) && !this.ctx.noProxy, has = B.hasShade(this);
      if (has && want) B.updateShade(this);
      else if (has) B.detachShade(this);
      else if (want && now - _lastBake > 6) { B.attachShade(this); _lastBake = performance.now(); }
    }
  }

  serialize() {
    const p = this.curPos, q = this.curQuat;
    const lv = this.vel;
    return { id: this.id, p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w], lv: [lv.x, lv.y, lv.z], mods: this.dmgState ? Array.from(this.dmgState.integ) : null, alive: this.alive, team: this.team, rt: this.respawnTimer };
  }

  deserialize(d) {
    this.reset();
    this.body.setTranslation({ x: d.p[0], y: d.p[1], z: d.p[2] }, true);
    this.body.setRotation({ x: d.q[0], y: d.q[1], z: d.q[2], w: d.q[3] }, true);
    this.team = d.team; this.respawnTimer = d.rt || 0;
    if (d.mods && this.ctx.vdmg) { const S = this.ctx.vdmg.state(this); S.integ.set(d.mods); this.ctx.vdmg.refresh(this); }
    if (!d.alive) { this.alive = false; this.wreckTimer = 3; this.visual.material.color.setScalar(0.22); }
    // (its way: an aircraft saved in flight keeps flying; read as no impact by the crash check)
    if (d.lv && d.alive) this.body.setLinvel({ x: d.lv[0], y: d.lv[1], z: d.lv[2] }, true);
    this.teleported();
  }
}
