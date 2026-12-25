import { settle } from '../core/shape.ts';
import * as THREE from 'three';
import { LOCK_CONE, LOCK_TIME } from '../weapons/lock-on.ts';
import { CONFIG } from '../core/config.js';
import { clamp, damp, angleDelta, smoothstep } from '../core/math.js';
import { MASK_LOS, MASK_SHOT } from '../systems/physics.js';
import { FACTIONS } from './factions.js';
import { gunWith, swapKey } from './models/weapon-models.js';
import { foregrip } from '../weapons/attachments-data.js';
import { buildSoldierParts, mergeSkinned, partShown, isClothPart } from './models/soldier-model.js';
import { SKIN_TINT, PALETTE } from '../systems/soldier-renderer.js';
import { factionById } from '../core/manifests.ts';
import { merge } from './models/kit.js';
import { BONE, RIG, holdWeapon, ik, limbMatrix } from './soldier-rig.js';
import { ballisticPitch } from './weapons.js';
import { ITEMS } from '../weapons/arsenal-data.js';
import { GRIPS, ANGLES, CANTABLE, gripGroup, gripAllowed, bestGrip, bestAngle } from '../weapons/grips.ts';
import { WeaponHandling, assistPick, ASSIST_CONE, ASSIST_CONE_ADS, ASSIST_RANGE, ASSIST_SHOT } from '../weapons/weapon-handling.ts';
import { GunBody } from '../weapons/gun-body.ts';
import { GaitSway } from '../weapons/gait-sway.ts';
import { RecoilStats } from '../weapons/recoil-solver.ts';
import { Brass } from '../render/brass.js';
import { sidearmIdx, canWork } from '../systems/downed.js';

/** Stance tap order (stand 0 → crouch 1 → kneel 3 → prone 2 → stand) and walking speed per stance. */
const STANCE_NEXT = [1, 3, 0, 2];
const STANCE_SPEED_P = [1, 0.6, 0.3, 0.5];

const S = CONFIG.soldier;
const _look = { x: 0, y: 0 };
const _eye = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const _rh = new THREE.Vector3(), _lh = new THREE.Vector3(), _el = new THREE.Vector3(), _hd = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _W = new THREE.Matrix4(), _MAG = new THREE.Matrix4(), _T = new THREE.Matrix4();
const FP_FWD = new THREE.Vector3(0, 0, 1);
const _hold = { reloadT: -1, empty: false, loaded: true, sprint: 0, low: 0, kick: 0, ads: 0, fp: true, lhx: 0, lhy: 0, lhz: 0, cant: 0, act: 0, actT: 0, drop: 0 };
/** Grip evaluator input (reused). */
const _sit = { stance: 0, ads: 0, firing: false, auto: false, sore: 0, moving: 0, reloading: false, range: 100, att: {} };
const NO_GRIPS = [];
const _proj = new THREE.Vector3();
const _hudLook = new THREE.Vector3();
const _jf = new THREE.Vector3(), _ju = new THREE.Vector3(), _jl = new THREE.Vector3();
const _pick = new Float64Array(4), _elOut = new Float64Array(3);
const _wh = new THREE.Vector3(), _wp = new THREE.Vector3();
const _R = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _eul = new THREE.Euler();
// Body-held gun (gun-body.ts): neutral hold, animation delta, desired / simulated world poses, view-frame mapping.
const _hold0 = { reloadT: -1, empty: false, loaded: true, sprint: 0, low: 0, kick: 0, ads: 0, fp: true, lhx: 0, lhy: 0, lhz: 0, cant: 0, act: 0, actT: 0, drop: 0 };
const _W0 = new THREE.Matrix4(), _MAG0 = new THREE.Matrix4(), _D = new THREE.Matrix4(), _Bw = new THREE.Matrix4(), _Gm = new THREE.Matrix4(), _K = new THREE.Matrix4();
const _rh0 = new THREE.Vector3(), _lh0 = new THREE.Vector3();
const _hf = new THREE.Vector3(), _hl = new THREE.Vector3(), _hu = new THREE.Vector3(), _vf = new THREE.Vector3(), _vl = new THREE.Vector3(), _vu = new THREE.Vector3();
const _bf = new THREE.Vector3(), _bl = new THREE.Vector3(), _go = new THREE.Vector3(), _gx = new THREE.Vector3(), _gy = new THREE.Vector3(), _gz = new THREE.Vector3();
const _ao = new THREE.Vector3(), _ax = new THREE.Vector3(), _ay = new THREE.Vector3(), _az = new THREE.Vector3(), _aim = new THREE.Vector3();
const _shW = [new THREE.Vector3(), new THREE.Vector3()], _tgt = new THREE.Vector3(), _hl2 = new THREE.Vector3();
const _Rd = new Float64Array(9), _od = new Float64Array(3), _g3 = new Float64Array(3), _g3b = new Float64Array(3), _gl = new Float64Array(3);
const _sup3 = new Float64Array(3), _butt3 = new Float64Array(3), _com3 = new Float64Array(3);
/** Shoulders in the torso frame (x left, y up, z forward; from the eye): the support shoulder rolls forward a little. */
const SHW_R = [-0.17, -0.25, -0.05], SHW_L = [0.16, -0.25, 0.0];
/** Arm reach (m): upper arm + forearm, a little short of locked straight. */
const REACH = 0.58;
/** The top of the stock stays this far under the eye (m) when looking down (not aiming). */
const BUTT_CLEAR = 0.15;

/**
 * Flush parts of the gun in hand (a rail on the receiver, a mag in its well, a sight on its base) share face planes,
 * and at a foot from the eye with a precise depth buffer those planes fight. Each part is grown about its own centre
 * by a hair, the smallest the most, so a detail always sits just proud of what it rests on: 0.03 mm a rank, never
 * more than 0.4 mm or a fifth of the part's thinnest half. In place, before merging; body and mag ranked together.
 * The sights stay as they are: their openings and posts are in line to a fraction of that.
 * @param {THREE.BufferGeometry[]} parts
 */
function vmProud(parts) {
  const info = [...new Set(parts)].map((p) => {
    p.computeBoundingBox();
    const b = p.boundingBox, h = new THREE.Vector3().subVectors(b.max, b.min).multiplyScalar(0.5);
    return { p, h, c: new THREE.Vector3().addVectors(b.min, b.max).multiplyScalar(0.5), v: h.x * h.y * h.z };
  }).sort((a, b) => b.v - a.v);
  info.forEach(({ p, h, c }, rank) => {
    const m = Math.max(1e-5, Math.min(h.x, h.y, h.z));
    const d = Math.min(0.00003 * rank, 0.0004, 0.2 * m);
    if (d <= 0) return;
    const sx = (h.x + d) / Math.max(h.x, 1e-5), sy = (h.y + d) / Math.max(h.y, 1e-5), sz = (h.z + d) / Math.max(h.z, 1e-5);
    const a = /** @type {Float32Array} */ (p.attributes.position.array);
    for (let j = 0; j < a.length; j += 3) {
      a[j] = c.x + (a[j] - c.x) * sx; a[j + 1] = c.y + (a[j + 1] - c.y) * sy; a[j + 2] = c.z + (a[j + 2] - c.z) * sz;
    }
    p.attributes.position.needsUpdate = true;
    p.boundingBox = null;
  });
}

/** A flat star (muzzle flash): `n` spikes of radius r0 between notches of radius r1, facing +Z. */
function starGeometry(n, r0, r1) {
  const pos = [];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 0.5) / n) * Math.PI * 2, a2 = ((i + 1) / n) * Math.PI * 2;
    // (spikes of uneven length read as a flash, not a badge)
    const r = r0 * (i % 2 ? 0.7 : 1);
    pos.push(0, 0, 0, Math.cos(a0) * r1, Math.sin(a0) * r1, 0, Math.cos(a1) * r, Math.sin(a1) * r, 0);
    pos.push(0, 0, 0, Math.cos(a1) * r, Math.sin(a1) * r, 0, Math.cos(a2) * r1, Math.sin(a2) * r1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/**
 * Cursor flight instructor (War Thunder Mobile style): flies the jet so its nose comes onto the aim direction
 * (aimYaw / aimPitch, world). It works out how the nose should move (straight toward the cursor, at a rate that eases
 * off as it arrives), banks toward that direction (capped at ~70° for turns) and splits the motion between the
 * elevator and the rudder by the bank it has, so it turns level and tracks without waiting for the roll.
 * Held bank buttons override the roll. Writes the stick (c.pitch / c.roll / c.yaw) of the raw rate-commanded model.
 */
function instructor(v, c, aimYaw, aimPitch, lr, dt) {
  const fl = v.def.flight, q = v.quat;
  _jf.set(0, 0, 1).applyQuaternion(q); _ju.set(0, 1, 0).applyQuaternion(q); _jl.set(1, 0, 0).applyQuaternion(q);
  const cp = Math.cos(aimPitch);
  const Tx = Math.sin(aimYaw) * cp, Ty = Math.sin(aimPitch), Tz = Math.cos(aimYaw) * cp;
  const tz = Tx * _jf.x + Ty * _jf.y + Tz * _jf.z, off = Math.acos(clamp(tz, -1, 1));
  const tx = -(Tx * _jl.x + Ty * _jl.y + Tz * _jl.z), ty = Tx * _ju.x + Ty * _ju.y + Tz * _ju.z;
  const av = v.body.angvel(), rollRate = av.x * _jf.x + av.y * _jf.y + av.z * _jf.z;
  // (bank right positive, full range: past 90° and inverted are told apart by the up vector)
  const bankNow = Math.atan2(_jl.y, _ju.y);
  const hdg = Math.atan2(_jf.x, _jf.z), dh = Math.atan2(Math.sin(aimYaw - hdg), Math.cos(aimYaw - hdg));
  const np = Math.asin(clamp(_jf.y, -1, 1));
  // Which way the nose should move (world, perpendicular to it): straight at the cursor; for a cursor well round
  // at about the same height, round the horizon (side picked from the heading and held: a cursor nearly behind
  // otherwise flips sides as the aircraft rolls) plus a height correction, so a turn neither climbs nor sinks.
  const flatTurn = Math.abs(dh) > 0.4 && Math.abs(aimPitch) < 0.6 && Math.abs(np) < 0.8;
  let ex, ey, ez, mag, vm = 0;
  if (flatTurn) {
    const side = Math.abs(dh) > 2.7 && v._tside ? v._tside : dh > 0 ? 1 : -1; // (+1 = left)
    v._tside = side;
    // (slow, it lets the nose sit a little low in the turn: trades some height for speed instead of bleeding into
    // a stall)
    const aimV = Math.min(aimPitch, -clamp((fl.stall * 1.5 - v.airspeed) / fl.stall, 0, 0.5) * 0.5);
    const hm = Math.min(Math.abs(dh), 1.2);
    vm = clamp((aimV - np) * 2.5, -0.8, 0.8);
    // left of the heading, horizontal; up, square to the nose
    ex = side * Math.cos(hdg) * hm - _jf.x * _jf.y * vm; ey = (1 - _jf.y * _jf.y) * vm; ez = -side * Math.sin(hdg) * hm - _jf.z * _jf.y * vm;
    mag = Math.hypot(hm, vm);
  } else {
    v._tside = 0;
    ex = Tx - _jf.x * tz; ey = Ty - _jf.y * tz; ez = Tz - _jf.z * tz;
    mag = off;
  }
  const el = Math.hypot(ex, ey, ez) || 1;
  ex /= el; ey /= el; ez /= el;
  const eu = ex * _ju.x + ey * _ju.y + ez * _ju.z, eL = ex * _jl.x + ey * _jl.y + ez * _jl.z;
  // Roll: lift toward that direction (for a cursor below and ahead: bank toward its side and push, never roll
  // inverted), the bank capped for turns; wings level as the nose arrives.
  let bankDes;
  // (a turn steepens its bank when the nose rides above the cursor's height and shallows it below)
  if (flatTurn) bankDes = -v._tside * clamp(0.45 + Math.abs(dh) * 0.9 - vm * 0.5, 0.3, 1.35);
  else {
    const toward = ty < 0 && off < 1.4 ? Math.atan2(tx, -ty) * 0.5 : Math.atan2(tx, ty);
    bankDes = bankNow + toward;
    if (off < 1.4) bankDes = clamp(bankDes, -1.2, 1.2);
  }
  const w = clamp((off - 0.05) / 0.3, 0, 1);
  const rollErr = w * Math.atan2(Math.sin(bankDes - bankNow), Math.cos(bankDes - bankNow)) + (1 - w) * -_jl.y;
  const rollT = lr !== 0 ? lr : clamp(rollErr * 2 - rollRate * 0.6, -1, 1);
  // Nose rate: closes on the cursor with a ~0.45 s time constant, up to what the wing can pull at this speed
  // (no snapping round at the stall). Elevator and rudder each take their share by the current bank.
  const fs = v.vel.x * _jf.x + v.vel.y * _jf.y + v.vel.z * _jf.z, ratio = clamp(fs / fl.stall, 0, 1.7);
  const auth = clamp(0.3 + ratio * 0.7, 0.3, 1);
  const pullMax = clamp((v.airspeed - fl.stall * 0.9) / (fl.stall * 1.2), 0.25, 1);
  const rate = Math.min(mag * 2.2, fl.pitchRate * auth * pullMax);
  // (both scaled back together when either runs out of travel: the nose keeps moving the right way, it does not
  // balloon up while the rudder is still swinging it round before the bank is in)
  const p0 = -rate * eu / (fl.pitchRate * auth), y0 = rate * eL / (fl.yawRate * auth);
  const sc = Math.min(1, 1 / Math.max(1e-3, Math.abs(y0)), p0 < 0 ? pullMax / -p0 : 0.85 / Math.max(1e-3, p0));
  const pitchT = p0 * sc, yawT = y0 * sc;
  // The stick moves at a hand's pace (no snapping from one stop to the other).
  const k = 1 - Math.exp(-12 * dt);
  c.roll += (rollT - c.roll) * k; c.pitch += (pitchT - c.pitch) * k; c.yaw += (yawT - c.yaw) * k;
}

/**
 * Translates input into the player soldier's actions (on foot and in every
 * vehicle seat) and drives the camera: first person with a rigged view model,
 * chase / orbit cameras in vehicles, a flight camera for jets, and a death cam.
 */
export class PlayerController {
  /**
   * @param {import('../systems/game.js').Game} game
   * @param {import('./soldier.js').Soldier} soldier
   */
  constructor(game, soldier) {
    this.game = game;
    this.recoil = 0;
    this.kick = 0;
    /**
     * Soreness (0..1): unsupported shooting tires the arms, so the gun shakes more and the hands haul it back onto
     * the aim more slowly. `soreFull` is how long he kept firing at full soreness (recovery is slower after);
     * `soreShown` is the meter's visibility (revealed while firing).
     */
    this.sore = 0; this.soreFull = 0; this.soreShown = 0; this.lastShotT = -10;
    /** Gun crosshair: where the barrel points, on screen (NDC x, y; `gunCrossOn` false when off-screen). */
    this.gunCross = { x: 0, y: 0 }; this.gunCrossOn = false;
    /** The view through the sight, for the HUD (ui/scope.js): eyepiece and mark opacity, the mark's place (NDC). */
    this.sightView = { on: false, ret: '', scoped: false, fov: 50, k: 0, tube: 0, mark: 0, x: 0, y: 0 };
    /**
     * Grip and gun angle (grips.ts): the support hand's hold and the gun's cant. The automatic evaluator picks them
     * for the moment unless the player took them by hand (long press GRIP, or Y, hands them back).
     */
    this.gripList = NO_GRIPS; this.gripIdx = -1; this.gripAuto = true; this._gripGroup = '';
    this.angleIdx = 0; this.angleAuto = true; this.canCant = false;
    this._gripEvalT = 0; this._rangeT = 0; this._range = 100;
    this.gripShown = 0; this.gripLabel = '';
    /** eased support-hand offset, cant and the hand-off arc of a grip change (0..1) */
    this._lh = new Float64Array(3); this._cant = 0; this._gripSw = 1;
    this.gripMod = { sore: 1, prec: 1, acc: 1, mob: 1, rl: 1 };
    /**
     * Arm actions (first person, independent of the camera): 1 inspect, 2 ammo check, 3 weapon switch, 6 a dropped
     * unstrapped gun picked back up. `dropped` (0..1, eased) is a strapped gun let go to hang on its sling.
     */
    this.armAct = 0; this.armT = 0; this.armDur = 1; this._swapTo = -1;
    this.dropped = false; this.dropAmt = 0; this.viewDip = 0;
    /** The body in reach he looks at (loot, inventory.js). */
    this.lootTarget = null;
    /** What the interact button does aboard a ship (door, folder, lifeboat), or null. */
    this.shipAct = null;
    this.shake = 0;
    this.adsT = 0;
    this.bob = 0;
    this.camYaw = 0;
    /** Seat view (inside / turned out) instead of the chase camera, the vehicle it shows, and seat-change easing. */
    this.seatViewOn = false;
    /** @type {any} */
    this._viewVeh = null;
    this._viewSeat = -1;
    this._seatBlend = 0;
    this._seatBlendFrom = new THREE.Vector3();
    this.camPitch = 0;
    /** Mount index of the vehicle weapon the player operates this frame (-1 = none). */
    this.mount = -1;
    /** @type {import('./vehicle.js').Vehicle|null} */
    this.nearVehicle = null;
    /** Current missile lock target (aircraft) for homing weapons. */
    this.lock = null;
    this.lockTime = 0;
    /** Range to the artillery aim point (m), or 0. */
    this.artyRange = 0;
    /** Screen-space boresight (NDC) for fixed aircraft weapons, or null. */
    this.boresight = null;
    /** Cursor flight (jets): aim direction (world yaw / pitch), whether it is live, its screen position (NDC). */
    this.aimOn = false; this.aimYaw = 0; this.aimPitch = 0; this.aimCursor = null; this._aimVeh = null; this._steer = 0;
    this._deathCam = new THREE.Vector3();
    /** The NPC that took over his body after STOP FIGHTING (hospital.js): the camera watches it while he waits. @type {any} */
    this.overhead = null;
    /** First-person eye offset from the feet, eased between stances. */
    this._eyeOff = new THREE.Vector3(0, CONFIG.soldier.eyeHeight, 0);
    this._camPos = new THREE.Vector3();
    this._resupply = 0;
    /** Crate within reach (index into the logistics crates, -1 none). */
    this.nearCrate = -1;
    this._flashT = 0;
    this._triggerHeld = false;
    /** The gun and arms as physical things: inertia, collision, loose elbows, aim assist (weapon-handling.ts). */
    this.handling = new WeaponHandling();
    /** The gun itself: a rigid body carried by the arms (gun-body.ts). */
    this.gun = new GunBody();
    /** Procedural walking: the torso's sway under the gun, the head's bob, footfall jolts. */
    this.gaitSway = new GaitSway();
    this._gLast = new THREE.Vector3(); this._gHas = false;
    this._gunId = '';
    /** The barrel against the world: how far the gun would be pushed into something (m), for the tuck. */
    this._jam = 0;
    /** Spent cases thrown from the gun (first person). */
    this.brass = new Brass(game.render.scene);
    this._ground = (x, z) => {
      const T = game.map.terrain, p = this.s.pos, dx = x - p.x, dz = z - p.z;
      // (near the soldier the floor he stands on, which may be a building's)
      return Math.max(T.height(x, z), dx * dx + dz * dz < 36 ? p.y : -1e9);
    };
    /** Aim-assist target (soldier index, -1 none), its chest point and angle off the crosshair. */
    this.assist = -1;
    this._lastPos = new THREE.Vector3(); this._hasLast = false;

    this.viewRoot = new THREE.Group();
    this.viewRoot.rotation.y = Math.PI;
    // (in the renderer's view-model scene, on its camera: drawn over the world, never cut by the near plane)
    game.render.vmCamera.add(this.viewRoot);
    this.flash = new THREE.Mesh(starGeometry(6, 0.2, 0.045),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.35, 0.8), transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide, forceSinglePass: true }));
    this.flash.visible = false;
    this.flash.matrixAutoUpdate = false;
    this.viewRoot.add(this.flash);
    /** @type {Record<string, any>} view-model kits per faction */
    this._kits = {};
    this.s = soldier;
    this.setSoldier(soldier);

    game.bus.on('shake', (x, y, z, radius) => {
      const d = this._camPos.distanceTo(_v.set(x, y, z));
      this.shake = Math.max(this.shake, clamp(1.6 - d / (radius * 5), 0, 1));
    });
    game.bus.on('player:damaged', (amount) => { this.shake = Math.max(this.shake, clamp(amount / 60, 0.15, 0.6)); });
    settle(this, ['shake']);
  }

  /** Switches control to another soldier (team change) and rebuilds the view model. */
  setSoldier(s) {
    this.s = s;
    /** Where the muzzle of his gun is (world), for the tracer to leave from. */
    if (!s._muzzle) s._muzzle = new THREE.Vector3();
    const factionId = CONFIG.teams[s.team].faction;
    for (const k in this._kits) this._kits[k].root.visible = false;
    if (!this._kits[factionId]) this._kits[factionId] = this._buildKit(factionId, s.team);
    this.kit = this._kits[factionId];
    if (this.handling) this.handling.reset();
    if (this.gun) this.gun.reset();
    if (this.gaitSway) this.gaitSway.reset();
    this._hasLast = false; this._gHas = false;
  }

  /** Arms (sleeves + gloves) and the faction's weapons as separate meshes for the view model. */
  _buildKit(factionId, team) {
    const root = new THREE.Group();
    this.viewRoot.add(root);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    // The gun in hand, a foot from the eye, reads as a flat black cut-out under the world's light: its own material
    // lifts the dark finishes so the shapes and the steel / polymer / wood read (shading kept).
    // (one material for every gun and everything mounted on it)
    const gunMat = this._gunMat || (this._gunMat = new THREE.MeshLambertMaterial({ vertexColors: true, color: new THREE.Color(1.9, 1.9, 1.9), emissive: new THREE.Color(0.016, 0.017, 0.019) }));
    const bones = buildSoldierParts(factionId, team, 0);
    const mk = (geo, m0 = mat) => {
      const m = new THREE.Mesh(geo, m0);
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      root.add(m);
      return m;
    };
    // The whole arms (the shoulders sit outside the view, so the upper arms show only when looking down, as they
    // would). The parts hold every role's kit (medic band, engineer pauldron, sniper ghillie, ...); the body shader
    // picks a soldier's own, this plain material cannot: the arms are merged from his own parts only (_fitArms),
    // else the other roles' shells overlap his sleeve and fight in depth.
    const arms = {}, armSrc = {};
    for (const b of [BONE.UARM_L, BONE.FARM_L, BONE.UARM_R, BONE.FARM_R]) { armSrc[b] = bones[b]; arms[b] = mk(new THREE.BufferGeometry()); }
    // (the rest of the body parts are not used here)
    bones.forEach((list, b) => { if (!arms[b]) for (const g of list) g.dispose(); });
    const pal = PALETTE[(factionById(factionId).uniformPaletteBits & 15) % PALETTE.length];
    // View-model weapons are built on first use (the loadout can hold any gun of the arsenal, with any attachments).
    const weapons = {};
    const weapon = (id, own) => {
      const key = `${id} ${swapKey(id, own)}`, model = gunWith(id, own);
      let e = weapons[key];
      if (!e) {
        const g = model.build(-1);
        vmProud(g.body.concat(g.mag).filter((p) => p.userData.slot !== 'optic'));
        e = weapons[key] = { body: mk(merge(g.body, 0, false), gunMat), mag: mk(g.mag.length ? merge(g.mag, 0, false) : new THREE.BufferGeometry(), gunMat), buttZ: -0.3, len: 0.8, buttTop: 0.05 };
        // the gun's extent along the bore (its butt and length, for the gun body)
        e.body.geometry.computeBoundingBox();
        const bb = e.body.geometry.boundingBox;
        e.buttZ = bb.min.z; e.len = Math.max(0.15, bb.max.z - bb.min.z); e.buttTop = bb.max.y;
      }
      return e;
    };
    return { root, arms, armSrc, armKey: -1, pal, weapons, weapon };
  }

  /** Rebuilds the first-person arms from the parts the soldier's own skin and gear show (on a change only). */
  _fitArms(inst) {
    const kit = this.kit;
    if (kit.armKey === inst) return;
    kit.armKey = inst;
    const tint = SKIN_TINT[inst & 31] || SKIN_TINT[0], pal = kit.pal;
    for (const b in kit.arms) {
      const list = [];
      for (const g of kit.armSrc[b]) if (partShown(g.userData.roles, inst)) list.push(g.clone());
      const geo = mergeSkinned([list]);
      // uniform cloth: the skin's tint over the faction palette (soldierTint() in the body shader)
      const col = geo.attributes.color.array, ro = geo.attributes.aRoles.array;
      for (let i = 0; i < ro.length; i++) if (isClothPart(ro[i])) { col[i * 3] *= tint.x * pal.x; col[i * 3 + 1] *= tint.y * pal.y; col[i * 3 + 2] *= tint.z * pal.z; }
      geo.deleteAttribute('aBone'); geo.deleteAttribute('aRoles'); geo.deleteAttribute('aWVar');
      const m = kit.arms[b];
      m.geometry.dispose();
      m.geometry = geo;
    }
  }

  /** True while the camera is inside the player's head. */
  /** On foot, or looking from a vehicle seat: the player's own body is not drawn. */
  get firstPerson() { return this.s.alive && (!this.s.vehicle || this.seatViewOn); }

  /** Seat view on/off; keeps the vehicle's interior / hatch state in step. */
  _setSeatView(on) {
    const v = this.s.vehicle;
    if (this._viewVeh && this._viewVeh !== v) this._viewVeh.seatView = false;
    this.seatViewOn = !!(on && v);
    this._viewVeh = this.seatViewOn ? v : null;
    if (v) v.seatView = this.seatViewOn;
  }

  /** @param {number} dt */
  update(dt) {
    const g = this.game, s = this.s, input = g.input;
    input.consumeLook(_look);
    this.mount = -1;
    this.boresight = null;
    this.aimCursor = null;
    this.artyRange = 0;
    if (s.alive) this.overhead = null;
    if (!s.alive) { s.moveX = s.moveZ = 0; this.nearVehicle = null; this.lock = null; if (this.seatViewOn) this._setSeatView(false); return; }
    if (this.seatViewOn && !s.vehicle) { this._setSeatView(false); this._viewSeat = -1; }
    // Aiming slows the look; through a telescopic sight it goes by how much the view is narrowed, so the picture moves
    // under the reticle as fast at any power.
    const adsScale = 1 + (Math.min(0.45, 0.8 * Math.tan(this.sightView.fov * Math.PI / 360) / Math.tan(g.render.baseFov * Math.PI / 360)) - 1) * this.adsT;
    // Flying an FPV drone (utilities.js): the soldier crouches where he is; the look input steers the drone.
    const U = g.utilities;
    if (U && g.droneCtl && g.droneCtl.active && !s.vehicle) {
      this._droneLook = _look;
      s.moveX = s.moveZ = 0; s.sprinting = false;
      if (s.stance === 0) s.stance = 3;
      return;
    }
    // A gun knocked out of his hands (anatomy: an arm hit): it hangs on the sling, or is fumbled and picked back up.
    if (s.dropGun) {
      s.dropGun = false;
      if (s.weapon.def.lslot !== 'secondary') { this.dropped = true; this.armAct = 0; } else { this.armAct = 6; this.armT = 0; this.armDur = 1.7; }
    }
    // One arm left (or a broken one): a two-handed gun is out of reach — the sidearm comes out.
    if (s.oneArm && !s.vehicle && s.weapon.def.lslot !== 'secondary') {
      const si = sidearmIdx(s);
      if (si >= 0 && this.armAct !== 3) { this.armAct = 3; this.armT = 0; this.armDur = 0.55; this._swapTo = si; }
    }
    if (s.vehicle) this._updateVehicle(dt, adsScale);
    else if (s.downed || s.knocked) this._updateDowned(dt, adsScale);
    else this._updateFoot(dt, adsScale);
  }

  /**
   * Down (anatomy) or knocked flat for a moment: no standing, no sprinting. Down, he crawls / scoots / rolls with
   * the stick (downed.js picks how from his body) and fires what his arms can work; knocked, he only looks.
   */
  _updateDowned(dt, adsScale) {
    const g = this.game, s = this.s, input = g.input, D = g.downed;
    for (const e of ['stance', 'stanceUp', 'stanceDown', 'interact']) input.take(e);
    if (!s.heartGame) input.take('jump');
    s.sprinting = false; s.alert = true;
    this.adsT = damp(this.adsT, 0, 14, dt);
    if (s.bodyYaw === undefined || Number.isNaN(s.bodyYaw)) s.bodyYaw = s.yaw;
    s.bodyYaw += angleDelta(s.bodyYaw, s.yaw) * (1 - Math.exp(-dt * 3));
    if (s.knocked && !s.downed) { s.moveX = s.moveZ = 0; return; }
    const mode = D ? D.modeFor(s) : 1;
    const sp = s.feign ? 0 : mode === 1 ? 0.6 : mode === 2 ? 0.4 : mode === 3 ? 0.25 : 0;
    const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    s.moveX = (sy * input.moveY - cy * input.moveX) * sp;
    s.moveZ = (cy * input.moveY + sy * input.moveX) * sp;
    s.downMode = sp > 0 && (input.moveX || input.moveY) ? mode : mode === 1 ? 1 : 0;
    const w = s.weapon;
    if (input.take('reload') && !s.noArms && w.startReload()) g.bus.emit('sound', 'reload');
    this._armActions(dt, w, input);
    // fire back from the ground: what his arms can work, wilder than standing
    if (input.fire && !s.feign && w.def.type !== 'tool' && canWork(s, w) && this.armAct === 0 && !this.dropped && (w.def.auto || !this._triggerHeld)) {
      s.eye(_eye);
      this._shotDir(_dir, false);
      if (g.combat.fire(s, w, _eye, _dir, 2.4)) { s.downFireT = g.time; this.handling.onShot && this.handling.onShot(); }
    }
    this._triggerHeld = input.fire;
  }

  _updateFoot(dt, adsScale) {
    const g = this.game, s = this.s, input = g.input, H = this.handling;
    const w = s.weapon;
    H.setWeapon(w.id);
    this._assist(dt, adsScale, input);
    this.lock = null;

    const ads = input.ads && !w.reloading;
    this.adsT = damp(this.adsT, ads ? 1 : 0, 14, dt);
    // Stance: a tap steps stand → crouch → kneel → prone → stand; hold and swipe up stands, down goes prone.
    // Sprinting or jumping from low stands him up first.
    // (swimming: no stances; soldier.js holds him face down at the surface and caps the speed)
    if (s.swimming) { input.take('stance'); input.take('stanceUp'); input.take('stanceDown'); }
    else {
      if (input.take('stance')) s.stance = STANCE_NEXT[s.stance | 0];
      if (input.take('stanceUp')) s.stance = 0;
      if (input.take('stanceDown')) s.stance = 2;
      if (input.sprint && s.stance !== 0 && Math.hypot(input.moveX, input.moveY) > 0.3) s.stance = 0;
    }
    const low = s.swimming ? 0 : s.stance | 0;
    const sprinting = input.sprint && !ads && !input.fire && low === 0;
    s.sprinting = sprinting;
    s.alert = true;
    this._grips(dt, w, input, ads);
    const speed = (sprinting ? S.sprintSpeed : S.walkSpeed) * (ads ? 0.55 : 1) * STANCE_SPEED_P[low] * (sprinting ? 1 : this.gripMod.mob);
    const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    // forward = (sin, cos), right = (-cos, sin)
    s.moveX = (sy * input.moveY - cy * input.moveX) * speed;
    s.moveZ = (cy * input.moveY + sy * input.moveX) * speed;
    if (!s.heartGame && input.take('jump')) { if (low === 0) s.jump(); else s.stance = low === 2 ? 1 : 0; }
    // The body turns after the view (drawn below the camera: renderer _poseSelf): a short lag, quicker on the move,
    // never more than ~40° behind.
    if (s.bodyYaw === undefined || Number.isNaN(s.bodyYaw)) s.bodyYaw = s.yaw;
    {
      let d = angleDelta(s.bodyYaw, s.yaw);
      d *= 1 - Math.exp(-dt * (5 + s.speed * 1.5));
      s.bodyYaw += d;
      const lag = angleDelta(s.bodyYaw, s.yaw);
      if (lag > 0.7) s.bodyYaw += lag - 0.7; else if (lag < -0.7) s.bodyYaw += lag + 0.7;
    }
    if (input.take('reload') && !this.dropped && this.armAct !== 3 && this.armAct !== 6) {
      if (this.armAct === 1 || this.armAct === 2) this.armAct = 0;
      if (w.startReload()) g.bus.emit('sound', 'reload');
    }
    this._armActions(dt, w, input);
    // Throwables, mines and drones (utilities.js): THROW (F) uses the selected one, V / long press picks the next.
    this._throwing(input, w);

    // Contextual vehicle entry.
    this.nearVehicle = g.vehicles.nearestBoardable(s.pos, s.team, 7.5, (v) => !v.isAircraft || v.altitude < 2);
    // Doors, ramps and canopies of the vehicle at hand open / close on request.
    if (input.take('doors') && this.nearVehicle) this.nearVehicle.toggleDoors();
    input.take('hatch');
    // Weapon light (L): on / off; it lights the way but gives the bearer away at night.
    if (input.take('light') && g.flashlights) g.bus.emit('notice', g.flashlights.toggle() ? 'FLASHLIGHT ON' : 'FLASHLIGHT OFF');
    // Ramp aircraft: the cabin is boarded on foot, up the ramp; inside the hold the nearest free seat is taken. From
    // outside only the flight deck is entered.
    const nv = this.nearVehicle;
    let seatPick = -1;
    if (nv && nv.def.rampDeck) {
      if (nv.inHold(s.pos)) seatPick = nv.nearestFreeSeat(s.pos);
      else { seatPick = !nv.seats[0] ? 0 : !nv.seats[1] ? 1 : -2; }
    }
    let pressed = input.take('interact');
    // Aboard (or alongside) a ship: a door within reach opens / closes, an enemy folder is taken, a lifeboat boarded.
    this.shipAct = !nv && g.ships ? g.ships.playerAction(s) : null;
    if (pressed && this.shipAct) { g.ships.doPlayerAction(s, this.shipAct); pressed = false; }
    const interact = pressed && nv;
    // Looting: the body he looks at, within reach (no vehicle or crate at hand).
    this.lootTarget = null;
    if (!nv && g.inventory) { s.eye(_eye); s.aimDir(_dir); this.lootTarget = g.inventory.lootAt(_eye.x, _eye.y, _eye.z, _dir.x, _dir.y, _dir.z); }
    if (pressed && !nv && this.lootTarget && g.kitUI) g.kitUI.openLoot(this.lootTarget);
    // Supply crates: within 4 m of a friendly crate (and no vehicle at hand), interact to rearm and patch up.
    const L = g.logistics;
    this.nearCrate = L && !nv ? L.nearestCrate(s.team, s.pos.x, s.pos.z, 4, null) : -1;
    if (pressed && !nv && this.nearCrate >= 0 && !L.useCrate(this.nearCrate, s)) g.bus.emit('notice', 'FULLY SUPPLIED');
    if (interact && seatPick === -2) g.bus.emit('notice', 'BOARD UP THE RAMP');
    if (interact && seatPick !== -2 && nv.enter(s, seatPick) >= 0) {
      this.camYaw = s.yaw;
      this.camPitch = 0;
      this.adsT = 0;
      return;
    }

    // A gun jammed against a wall cannot be brought to bear.
    if (input.fire && !sprinting && H.blocked() && !this._triggerHeld) { H.stats.blockedShots++; g.bus.emit('sound', 'clank'); }
    if (input.fire && !sprinting && w.def.type !== 'tool' && !H.blocked() && this.armAct === 0 && this.dropAmt < 0.2 && (w.def.auto || !this._triggerHeld)) {
      s.eye(_eye);
      this._shotDir(_dir, ads);
      const moving = s.speed > 1 ? 1.8 : 1;
      if (g.combat.fire(s, w, _eye, _dir, (ads ? 0.35 : 1.6) * moving * (s.grounded ? 1 : 2.5) * this.gripMod.acc)) {
        const heavy = w.def.type === 'projectile';
        const rec = w.def.recoil || 0.0065;
        // Recoil is the gun's: the momentum of the bullet and the powder gas, straight back along the bore, into the
        // gun body (gun-body.ts) — it kicks back into the chest and the muzzle climbs, the arms haul it back. The view
        // only gives a little (the head rides the shoulders).
        const st = RecoilStats[w.id], wm = gunWith(w.id, s.attach && s.attach[w.id]);
        // (muzzle flip by build: high bore over the hand on pistols, shotguns' drop stocks; straight-line rifles less)
        const cat = w.def.cat || '', flip = cat === 'pistol' ? 0.18 : cat === 'shotgun' ? 0.16 : cat === 'sniper' ? 0.1 : 0.12;
        if (heavy) this.gun.shot(60, 100, wm.muzzle[1], wm.magWell[2], wm.muzzle[2], Math.random() - 0.5, Math.random() - 0.5, 1, 0.05);
        else {
          this.gun.shot(st ? st[0] : 4, st ? st[1] : 900, wm.muzzle[1], wm.magWell[2], wm.muzzle[2], Math.random() - 0.5, Math.random() - 0.5, 1 + this.sore * 0.3, flip);
          // the spent case out of the ejection port: right, a little up and back, with the gun's own motion
          const B = this.gun, R = B.R, cs = Brass.caseFor(st ? st[0] : 4, st ? st[1] : 900), sp = 3.2 + Math.random() * 1.4;
          _gl[0] = -0.026; _gl[1] = wm.muzzle[1] + 0.008; _gl[2] = wm.magWell[2] + 0.035;
          B.local(_gl, _g3b);
          const ex = -1, ey = 0.5 + Math.random() * 0.25, ez = -0.12 - Math.random() * 0.15;
          this.brass.eject(_g3b[0], _g3b[1], _g3b[2], B.v[0] + (R[0] * ex + R[1] * ey + R[2] * ez) * sp, B.v[1] + (R[3] * ex + R[4] * ey + R[5] * ez) * sp,
            B.v[2] + (R[6] * ex + R[7] * ey + R[8] * ez) * sp, cs[0], cs[1], s.yaw);
        }
        this.recoil += rec * (heavy ? 0.5 : 0.22);
        s.pitch = Math.min(1.45, s.pitch + rec * 0.12);
        s.yaw += (Math.random() - 0.5) * rec * 0.15;
        // soreness from an unsupported gun: less kneeling or prone, least on a bipod
        const sup = this._support(w);
        this.sore = Math.min(1, this.sore + Math.min(0.06, rec * 1.6 + (heavy ? 0.05 : 0)) * (1 - sup) * Math.sqrt(this.handling.kg / 3.5) * this.gripMod.sore);
        this.lastShotT = g.time;
        this.kick = heavy ? 1.6 : 1;
        this._flashT = heavy ? 0 : 0.045;
      }
    }
    this._triggerHeld = input.fire;
    this._soreness(dt, w);
  }

  /**
   * Grip and angle: manual picks (GRIP / ANGLE buttons, T / K) or the automatic evaluator (every 0.4 s, with
   * hysteresis), then the combined stat multipliers and the eased support-hand pose for the view model.
   */
  _grips(dt, w, input, ads) {
    const g = this.game, s = this.s, cat = w.def.cat || '';
    const group = gripGroup(cat), list = group ? GRIPS[group] : NO_GRIPS;
    if (group !== this._gripGroup) { this._gripGroup = group; this.gripList = list; this.gripIdx = -1; this.angleIdx = 0; this._gripEvalT = 0; }
    this.canCant = !!CANTABLE[cat];
    // the situation
    if ((this._rangeT -= dt) <= 0) {
      this._rangeT = 0.3;
      s.eye(_eye); s.aimDir(_dir);
      const r = g.physics.castRay(_eye.x, _eye.y, _eye.z, _dir.x, _dir.y, _dir.z, 400, MASK_SHOT, s.body || null);
      this._range = this.assist >= 0 ? Math.min(Math.hypot(_pick[0] - _eye.x, _pick[1] - _eye.y, _pick[2] - _eye.z), r.hit ? r.toi : 400) : r.hit ? r.toi : 400;
    }
    _sit.stance = s.stance | 0; _sit.ads = this.adsT; _sit.firing = g.time - this.lastShotT < 0.6; _sit.auto = !!w.def.auto;
    _sit.sore = this.sore; _sit.moving = s.speed; _sit.reloading = w.reloading; _sit.range = this._range; _sit.att = foregrip(w.id, s.attach && s.attach[w.id]);
    if (input.take('gripLong') || input.take('angleLong')) { this.gripAuto = this.angleAuto = true; this._gripEvalT = 0; this._showGrip('AUTO GRIP'); }
    let changed = false;
    if (input.take('grip') && list.length > 1) {
      this.gripAuto = false;
      for (let k = 1; k <= list.length; k++) {
        const j = (this.gripIdx + k) % list.length;
        if (gripAllowed(list[j], _sit)) { changed = j !== this.gripIdx; this.gripIdx = j; break; }
      }
    }
    if (input.take('angle') && this.canCant) { this.angleAuto = false; this.angleIdx ^= 1; this._showGrip(ANGLES[this.angleIdx].name); }
    if (!this.canCant) this.angleIdx = 0;
    // a hold the situation no longer allows (stance, aiming) falls back to the evaluator's pick
    const forced = this.gripIdx >= 0 && !gripAllowed(list[this.gripIdx], _sit);
    if (list.length && (this.gripIdx < 0 || forced || ((this.gripAuto || this.angleAuto) && (this._gripEvalT -= dt) <= 0))) {
      this._gripEvalT = 0.4;
      // (no regrip in the middle of a reload)
      if ((this.gripAuto || forced || this.gripIdx < 0) && !(w.reloading && w.reloadProgress > 0.08)) {
        const b = bestGrip(list, _sit, forced ? -1 : this.gripIdx);
        if (b !== this.gripIdx && b >= 0) { changed = this.gripIdx >= 0; this.gripIdx = b; }
      }
      if (this.angleAuto && this.canCant) {
        const a = bestAngle(_sit, this.angleIdx);
        if (a !== this.angleIdx) { this.angleIdx = a; this._showGrip(ANGLES[a].name); }
      }
    }
    if (changed) { this._gripSw = 0; this._showGrip(list[this.gripIdx].name); }
    const gr = this.gripIdx >= 0 ? list[this.gripIdx] : null, an = ANGLES[this.angleIdx], m = this.gripMod;
    m.sore = (gr ? gr.sore : 1) * an.sore; m.prec = (gr ? gr.prec : 1) * an.prec; m.acc = (gr ? gr.acc : 1) * an.acc;
    m.mob = (gr ? gr.mob : 1) * an.mob; m.rl = (gr ? gr.rl : 1) * an.rl;
    w.reloadMul = m.rl;
    // the support hand slides to the new hold (lifting off the gun on the way); the gun rolls to its angle
    this._gripSw = Math.min(1, this._gripSw + dt / 0.35);
    const k = 1 - Math.exp(-dt * 12);
    for (let i = 0; i < 3; i++) this._lh[i] += ((gr ? gr.lh[i] : 0) - this._lh[i]) * k;
    this._cant += (an.cant * (1 - 0.6 * this.adsT) + (gr && gr.cant ? gr.cant : 0) - this._cant) * (1 - Math.exp(-dt * 7));
    this.gripShown = Math.max(0, this.gripShown - dt);
  }

  _showGrip(label) { this.gripLabel = label; this.gripShown = 1.8; }

  _throwing(input, w) {
    const g = this.game, s = this.s, U = g.utilities;
    const next = input.take('throwLong') || input.take('view');
    const go = input.take('seat') || input.take('throw');
    if (!U || !s.kit) return;
    if (w.def.type === 'tool' && input.fire && !this._triggerHeld) U.toolFire(s, w);
    if (!go && !next) return;
    const list = U.throwables(s.kit, this._throwList || (this._throwList = []));
    if (!list.length) { if (go) g.bus.emit('notice', 'NOTHING TO THROW'); return; }
    let i = list.indexOf(this.throwSel);
    if (i < 0) { i = 0; this.throwSel = list[0]; }
    if (next) { this.throwSel = list[(i + 1) % list.length]; this._showGrip(`${ITEMS[this.throwSel].name} ×${s.kit.util[this.throwSel]}`); }
    if (go && this.armAct === 0) {
      s.aimDir(_dir);
      const msg = U.use(s, this.throwSel, _dir.x, _dir.y, _dir.z, 1);
      this.kick = 0.8;
      if (msg) g.bus.emit('notice', msg);
      if (!(s.kit.util[this.throwSel] > 0)) this.throwSel = '';
    }
  }

  /**
   * Arm actions: inspect (long press GUN / I), ammo check (tap GUN / O), drop (swipe down on GUN / U: a strapped
   * gun hangs on its sling until fire or the button brings it back up; an unstrapped one is fumbled and picked back
   * up), and the weapon switch (lower one, raise the other). Firing cuts an inspect or ammo check short.
   */
  _armActions(dt, w, input) {
    const s = this.s;
    const strapped = w.def.lslot !== 'secondary';
    if (input.take('swap') && s.weapons.length > 1 && this.armAct !== 3 && this.armAct !== 6) {
      this.armAct = 3; this.armT = 0; this.armDur = w.def.lslot === 'secondary' ? 0.55 : 0.75; this._swapTo = (s.weaponIdx + 1) % s.weapons.length;
      this.dropped = false;
    }
    if (input.take('gunSwipe') && !w.reloading && this.armAct !== 3 && this.armAct !== 6) {
      if (this.dropped) this.dropped = false;
      else if (strapped) { this.dropped = true; this.armAct = 0; }
      else { this.armAct = 6; this.armT = 0; this.armDur = 1.7; }
    }
    if (this.dropped && ((input.fire && !this._triggerHeld) || input.take('gun') || input.take('gunLong'))) { this.dropped = false; this._triggerHeld = true; }
    if (this.armAct === 0 && !this.dropped && !w.reloading && this.dropAmt < 0.05) {
      if (input.take('gun')) {
        this.armAct = 2; this.armT = 0; this.armDur = 1.5;
        const f = w.ammo / Math.max(1, w.def.mag);
        this._showGrip(w.ammo <= 0 ? 'MAG: EMPTY' : f > 0.9 ? 'MAG: FULL' : f > 0.6 ? 'MAG: ~3/4' : f > 0.35 ? 'MAG: ~HALF' : f > 0.15 ? 'MAG: ~1/4' : 'MAG: LOW');
      } else if (input.take('gunLong')) { this.armAct = 1; this.armT = 0; this.armDur = 2.6; }
    } else { input.take('gun'); input.take('gunLong'); }
    if ((this.armAct === 1 || this.armAct === 2) && (input.fire || this.adsT > 0.5)) this.armAct = 0;
    if (this.armAct) {
      const prev = this.armT;
      this.armT = Math.min(1, this.armT + dt / this.armDur);
      if (this.armAct === 3 && prev < 0.5 && this.armT >= 0.5 && this._swapTo >= 0) { s.weaponIdx = this._swapTo; this._swapTo = -1; }
      if (this.armT >= 1) this.armAct = 0;
    }
    this.dropAmt = damp(this.dropAmt, this.dropped ? 1 : 0, this.dropped ? 7 : 9, dt);
    const dip = this.armAct === 6 ? Math.sin(Math.PI * Math.min(1, Math.max(0, (this.armT - 0.15) / 0.8))) : 0;
    this.viewDip = damp(this.viewDip, dip * 0.45, 10, dt);
  }

  /** How well the gun is supported (0 free-standing .. 0.9 prone on a bipod). */
  _support(w) {
    const st = this.s.stance | 0;
    return st === 2 ? (w.def.bipod ? 0.9 : 0.55) : st === 3 ? 0.3 : st === 1 ? 0.15 : 0;
  }

  /**
   * Soreness: holding a heavy gun up on the aim wears the arms a little; once the shooting stops it eases off, more
   * slowly after a long stretch at full soreness. Sore arms shake the gun and are weaker on the aim.
   */
  _soreness(dt, w) {
    const g = this.game, H = this.handling, sup = this._support(w), kg = H.kg;
    const gm = this.gripMod;
    this.sore = Math.min(1, this.sore + kg * 0.0022 * dt * this.adsT * (1 - sup) * gm.sore);
    const firing = g.time - this.lastShotT < 0.35;
    if (this.sore > 0.95 && firing) this.soreFull = Math.min(10, this.soreFull + dt);
    else if (this.sore < 0.6) this.soreFull = Math.max(0, this.soreFull - dt * 0.3);
    // (rations / water: a tiny boost to recovery; painkillers and a sling steady the arms a little)
    const boost = this.s.boostT > g.time ? 1.2 : 1, eased = (this.s.painT > g.time ? 0.8 : 1) * (this.s.slingT > g.time ? 0.85 : 1);
    if (!firing) this.sore = Math.max(0, this.sore - dt * 0.14 * boost / (1 + this.soreFull * 0.6) * (1 + sup));
    H.strength = (1 - 0.45 * this.sore) / gm.prec;
    H.tremor(dt, (this.sore ** 1.6 * 0.9 * Math.sqrt(kg / 3.5) * (1 - 0.6 * sup) + 0.004) * gm.prec * eased);
    this.soreShown = firing && this.sore > 0.02 ? 2.5 : Math.max(0, this.soreShown - dt);
  }

  /**
   * Look input with the subtle aim assist: friction while the crosshair is on an enemy, a gentle pull toward his
   * centre of mass only while the player is already turning or moving (never when the stick is still).
   */
  _assist(dt, adsScale, input) {
    const g = this.game, s = this.s, H = this.handling;
    s.eye(_eye); s.aimDir(_dir);
    const cone = ASSIST_CONE + (ASSIST_CONE_ADS - ASSIST_CONE) * this.adsT;
    let i = assistPick(_eye.x, _eye.y, _eye.z, _dir.x, _dir.y, _dir.z, g.soldiers, s.team, cone, ASSIST_RANGE, _pick);
    if (i >= 0) {
      const dx = _pick[0] - _eye.x, dy = _pick[1] - _eye.y, dz = _pick[2] - _eye.z, d = Math.hypot(dx, dy, dz);
      const r = g.physics.castRay(_eye.x, _eye.y, _eye.z, dx / d, dy / d, dz / d, d, MASK_SHOT, null);
      if (r.hit && r.toi < d - 0.5) i = -1;
    }
    this.assist = i;
    H.friction = 1;
    if (i >= 0) {
      const a = _pick[3], near = 1 - a / cone;
      H.friction = 1 - 0.3 * near * (0.6 + 0.4 * this.adsT);
      H.stats.assistFrames++;
    }
    const k = adsScale * H.friction;
    const lx = _look.x * k, ly = _look.y * k;
    s.yaw -= lx;
    s.pitch = clamp(s.pitch - ly, -1.45, 1.45);
    if (i >= 0 && (Math.abs(lx) + Math.abs(ly) > 1e-4 || Math.abs(input.moveX) + Math.abs(input.moveY) > 0.1)) {
      const dx = _pick[0] - _eye.x, dy = _pick[1] - _eye.y, dz = _pick[2] - _eye.z;
      const ty = Math.atan2(dx, dz), tp = Math.atan2(dy, Math.hypot(dx, dz));
      const pull = (1 - Math.exp(-(1.6 + 1.4 * this.adsT) * dt)) * (1 - _pick[3] / cone);
      s.yaw += angleDelta(s.yaw, ty) * pull;
      s.pitch = clamp(s.pitch + (tp - s.pitch) * pull * 0.7, -1.45, 1.45);
      H.stats.pulls++;
    }
  }

  /**
   * Where a shot goes: along the barrel (the swinging gun's lag shows, less when aimed), bent onto the assist
   * target's centre of mass when it is within ~1.2°.
   */
  _shotDir(out, ads) {
    const s = this.s, H = this.handling;
    // exactly along the barrel: the gun crosshair shows where that is
    const yaw = s.yaw + H.yaw, pitch = s.pitch + this.recoil + H.pitch + H.breathPitch;
    const cp = Math.cos(pitch);
    out.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
    if (this.assist >= 0) {
      _v.set(_pick[0] - _eye.x, _pick[1] - _eye.y, _pick[2] - _eye.z).normalize();
      const a = Math.acos(clamp(out.dot(_v), -1, 1));
      if (a < ASSIST_SHOT) { out.lerp(_v, 0.6 * (1 - a / ASSIST_SHOT) + 0.25).normalize(); H.stats.aligned++; }
    }
    return out;
  }

  _updateVehicle(dt, adsScale) {
    const g = this.game, s = this.s, input = g.input;
    const v = /** @type {import('./vehicle.js').Vehicle} */ (s.vehicle);
    const def = v.def, c = v.controls;
    this.nearVehicle = null;
    s.stance = 0; input.take('stance'); input.take('stanceUp'); input.take('stanceDown');
    s.alert = true; s.sprinting = false;
    input.take('jump');
    const reload = input.take('reload');
    if (input.take('interact')) {
      this._setSeatView(false);
      v.exit(s);
      s.pitch = 0;
      this.adsT = 0;
      return;
    }
    // A body in his seat: nothing works until it is moved (vehicle-bodies.js: MOVE BODY, then OUTSIDE / ASIDE).
    if (v.bodies && v.bodies[s.seat]) {
      if (s.seat === 0) { c.throttle = def.kind === 'jet' ? c.throttle : 0; c.steer = 0; c.brake = true; }
      input.take('reload'); input.take('seat');
      return;
    }
    if (input.take('doors')) v.toggleDoors();
    // Searchlight / headlights (L): on or off by hand (back to automatic when you get out).
    if (input.take('light') && v.visual.headlights) { v.lampManual = !v.visual.headlights.lit; g.bus.emit('notice', v.lampManual ? 'LIGHTS ON' : 'LIGHTS OFF'); }
    if (input.take('hatch')) v.toggleHatch(s.seat);
    if (input.take('view')) this._setSeatView(!this.seatViewOn);
    else if (this.seatViewOn && this._viewVeh !== v) this._setSeatView(true);
    if (input.take('seat')) v.switchSeat(s);
    if (input.take('swap')) {
      const m = v.cycleWeapon(s.seat);
      if (m >= 0) g.bus.emit('notice', v.weapons[m].def.name);
    }
    let mount = v.seatMount(s.seat);
    const pilot = s.seat === 0 && def.kind !== 'ground';
    // (a jet pilot's AIM zooms the view into the HUD pane)
    const canAim = (mount >= 0 && def.mounts[mount].turnRate > 0) || (pilot && def.kind === 'jet');
    this.adsT = damp(this.adsT, canAim && input.ads ? 1 : 0, 10, dt);

    // Flares / chaff (X, or the FLARE button in a jet).
    if (input.take('flares') && pilot && v.deployFlares(g.time)) g.bus.emit('notice', `FLARES · ${v.flares} LEFT`);
    if (pilot && def.kind === 'heli') {
      // Left thumb: cyclic (pitch/roll). Right thumb: yaw + collective.
      c.pitch = input.moveY; c.roll = input.moveX;
      c.yaw = -input.stickX; c.collective = input.stickY;
      s.yaw = v.yaw; s.pitch = 0;
    } else if (pilot) {
      if (this._aimVeh !== v) { this._aimVeh = v; this.aimOn = false; this._steer = 0; }
      // Jets (cursor flight): throttle slider; ◀ ▶ bank in the air and steer the nose wheel on the ground; in the
      // air a drag (or the mouse) moves the aim cursor and the instructor flies the nose onto it.
      c.throttle = input.throttleSet;
      const lr = ((input.bankR || input._kbR) ? 1 : 0) - ((input.bankL || input._kbL) ? 1 : 0);
      const airborne = v.grounded === 0 && v.altitude > 2.5;
      if (!airborne) {
        this.aimOn = false;
        // Nose-wheel steering, eased in and out (no snap to full lock).
        this._steer = (this._steer || 0) + clamp(-lr - (this._steer || 0), -2.5 * dt, 2.5 * dt);
        c.yaw = this._steer; c.roll = 0;
        // Rotation: at take-off speed with power up the nose comes up on its own.
        c.pitch = c.throttle > 0.5 && v.airspeed > def.flight.stall * 1.05 ? -0.6 : 0;
      } else {
        if (!this.aimOn) {
          // In the air: the cursor starts a little above the nose (keeps climbing away from the strip).
          v.forward(_fwd);
          this.aimYaw = Math.atan2(_fwd.x, _fwd.z); this.aimPitch = 0.16; // (~9° climb-out, not the rotation attitude)
          this.aimOn = true; this._steer = 0;
        }
        this.aimYaw -= _look.x * 0.9; this.aimPitch = clamp(this.aimPitch - _look.y * 0.9, -1.35, 1.35);
        instructor(v, c, this.aimYaw, this.aimPitch, lr, dt);
      }
      c.brake = false;
      s.yaw = v.yaw; s.pitch = 0;
    } else {
      s.yaw -= _look.x * adsScale;
      s.pitch = clamp(s.pitch - _look.y * adsScale, -1.2, 1.2);
      if (s.seat === 0) {
        c.throttle = input.moveY; c.steer = -input.moveX;
        c.brake = input.jumpHeld;
      }
    }
    this.mount = mount;
    if (mount < 0 && def.seats[s.seat].exterior) { this._riderFire(v, reload); return; }
    if (mount < 0) { this.lock = null; this._triggerHeld = input.fire; return; }
    const m = def.mounts[mount], w = v.weapons[mount], wdef = w.def;
    const cam = g.render.camera;
    cam.getWorldDirection(_dir);
    if (m.turnRate > 0) {
      // Converge the seat's weapon on what the crosshair is looking at.
      const reach = g.physics.castRay(cam.position.x, cam.position.y, cam.position.z, _dir.x, _dir.y, _dir.z, wdef.artillery ? wdef.range : 450, MASK_LOS, v.body).toi;
      _v.copy(cam.position).addScaledVector(_dir, Math.max(reach, 25));
      const pp = m.coax !== undefined ? def.mounts[m.coax] : m;
      _pos.set(pp.pos[0], pp.pos[1], pp.pos[2]).applyQuaternion(v.quat).add(v.pos);
      const dx = _v.x - _pos.x, dy = _v.y - _pos.y, dz = _v.z - _pos.z, flat = Math.hypot(dx, dz);
      let pitch = Math.atan2(dy, flat);
      if (wdef.artillery) {
        const p = ballisticPitch(flat, dy, /** @type {number} */ (wdef.speed), /** @type {number} */ (wdef.gravity), false);
        pitch = Number.isNaN(p) ? 0.78 : p;
        this.artyRange = Math.round(flat);
      }
      const seatOf = v.operatorSeat(mount);
      v.aimYaw[seatOf] = Math.atan2(dx, dz);
      v.aimPitch[seatOf] = pitch;
    }
    // Missile lock: the enemy aircraft nearest the crosshair / boresight.
    // The lock zone runs whenever this seat carries an air-to-air missile (detection), not only while it is selected.
    const aam = wdef.homing === 'air' ? mount : this._aamMount(v, mount);
    if (aam >= 0) this._updateLock(v, aam, dt); else this.lock = null;
    if (m.turnRate === 0 && pilot) this._boresight(v, mount);
    if (input.fire && (wdef.auto || !this._triggerHeld)) {
      v.getMuzzle(mount, _pos, _v);
      const lock = this.lock && this.lockTime >= LOCK_TIME ? this.lock : null;
      if (g.combat.fire(s, w, _pos, _v, 1, { vehicle: v, mount, lock })) {
        this.shake = Math.max(this.shake, wdef.type === 'projectile' ? 0.35 : 0.06);
      } else if (wdef.homing === 'air' && !lock && !this._triggerHeld) g.bus.emit('notice', 'NO LOCK');
    }
    this._triggerHeld = input.fire;
  }

  /**
   * Riding on a hull: free look, and the personal weapon can be fired toward
   * the crosshair (much less steady while the vehicle moves).
   */
  _riderFire(v, reload) {
    const g = this.game, s = this.s, input = g.input, w = s.weapon;
    this.lock = null;
    if (reload && w.startReload()) g.bus.emit('sound', 'reload');
    if (input.take('swap') && s.weapons.length > 1) s.weaponIdx = (s.weaponIdx + 1) % s.weapons.length;
    if (input.fire && (w.def.auto || !this._triggerHeld)) {
      const cam = g.render.camera;
      cam.getWorldDirection(_dir);
      const reach = g.physics.castRay(cam.position.x, cam.position.y, cam.position.z, _dir.x, _dir.y, _dir.z, 400, MASK_LOS, v.body).toi;
      _v.copy(cam.position).addScaledVector(_dir, Math.max(reach, 20));
      s.eye(_eye);
      _dir.subVectors(_v, _eye).normalize();
      s.yaw = Math.atan2(_dir.x, _dir.z); s.pitch = Math.asin(clamp(_dir.y, -1, 1));
      const moving = 1.6 + Math.min(2.5, Math.abs(v.speed) * 0.25);
      if (g.combat.fire(s, w, _eye, _dir, moving)) { this.kick = 1; this._flashT = 0.045; }
    }
    this._triggerHeld = input.fire;
  }

  /** A mount operated from the same seat as `mount` that fires air-homing missiles, or -1. */
  _aamMount(v, mount) {
    const seat = v.operatorSeat(mount);
    for (let i = 0; i < v.weapons.length; i++) if (v.weapons[i] && v.weapons[i].def.homing === 'air' && v.operatorSeat(i) === seat) return i;
    return -1;
  }

  _updateLock(v, mount, dt) {
    const g = this.game, def = v.weapons[mount].def, range = def.lockRange || def.range;
    const cam = g.render.camera;
    if (def.homing !== 'air') { this.lock = null; return; }
    const fixed = v.def.mounts[mount].turnRate === 0;
    if (fixed) v.forward(_fwd); else cam.getWorldDirection(_fwd);
    const origin = fixed ? v.pos : cam.position;
    // Frontal cone (lock-on.ts): the target held so far stays while it remains inside; otherwise the one nearest
    // the boresight. The ring then closes on it over LOCK_TIME.
    const cosCone = Math.cos(LOCK_CONE);
    const valid = (o) => {
      if (!o || !o.alive || !o.isAircraft || !o.occupied || o.team === this.s.team) return -2;
      _v.subVectors(o.pos, origin);
      const d = _v.length();
      if (d > range || d < 30) return -2;
      return _v.dot(_fwd) / d;
    };
    let best = null, bestDot = cosCone;
    if (valid(this.lock) > cosCone) best = this.lock;
    else for (const o of g.vehicles.list) { const dot = valid(o); if (dot > bestDot) { bestDot = dot; best = o; } }
    if (best !== this.lock) { this.lock = best; this.lockTime = 0; if (best) g.bus.emit('sound', 'lock'); }
    else if (best) { const was = this.lockTime; this.lockTime += dt; if (was < LOCK_TIME && this.lockTime >= LOCK_TIME) g.bus.emit('sound', 'locked'); }
  }

  /** Projects where a fixed weapon points onto the screen (aircraft gunsight). */
  _boresight(v, mount) {
    const cam = this.game.render.camera;
    v.getMuzzle(mount, _pos, _v);
    _proj.copy(_pos).addScaledVector(_v, 300).project(cam);
    this.boresight = _proj.z < 1 ? { x: _proj.x, y: _proj.y } : null;
  }

  /**
   * Poses the first-person arms and weapon (after the reference recordings): the gun is a rigid body in the world
   * (gun-body.ts), carried by the arms. The body wants it in a centre-chest hold below the eye that turns with the
   * torso (which trails the view) and pivots about the shoulders with the head's pitch, its bore running to what the
   * eye looks at; aiming brings the sight to the eye. The hand-authored animations (reload, inspect, ammo check,
   * weapon switch, sling drop, sprint carry) ride on top of that hold. The hands' muscles, the butt against the chest
   * and the wrists then haul the real gun toward it: it trails a swing, cants, overshoots and settles, kicks on a
   * shot and climbs, sags when the arms are tired, and is pushed back by walls. The arms reach from the shoulders to
   * wherever the hands are on it, elbows hanging loose. Call with the camera's final transform.
   */
  _poseViewModel(dt) {
    const g = this.game, s = this.s, w = s.weapon, kit = this.kit, H = this.handling, cam = g.render.camera, B = this.gun;
    const own = s.attach && s.attach[w.id], model = gunWith(w.id, own);
    this._fitArms((s.skin || 0) | s.gear);
    // Body motion (the soldier's actual travel this frame).
    let vx = 0, vy = 0, vz = 0;
    if (this._hasLast && dt > 0) { vx = (s.pos.x - this._lastPos.x) / dt; vy = (s.pos.y - this._lastPos.y) / dt; vz = (s.pos.z - this._lastPos.z) / dt; }
    if (vx * vx + vy * vy + vz * vz > 400) vx = vy = vz = 0; // (a teleport)
    this._lastPos.copy(s.pos); this._hasLast = true;
    H.setWeapon(w.id);
    H.step(dt, s.yaw, s.pitch + this.recoil, vx, vy, vz, s.speed, s.grounded, this.adsT, s.sprinting && s.speed > 3);
    // ---- the animated hold relative to the neutral one: a gun-local delta to put on top of the body's hold
    _hold.reloadT = w.reloading ? w.reloadProgress : -1;
    _hold.empty = w.reloadEmpty;
    _hold.loaded = w.ammo > 0;
    _hold.sprint = H.sprintT;
    _hold.low = 0; _hold.kick = 0; _hold.ads = 0; _hold.cant = 0;
    const arc = Math.sin(Math.PI * this._gripSw);
    _hold.lhx = this._lh[0] + 0.03 * arc; _hold.lhy = this._lh[1] - 0.07 * arc; _hold.lhz = this._lh[2] - 0.04 * arc;
    _hold.act = this.armAct; _hold.actT = this.armT; _hold.drop = this.dropAmt;
    holdWeapon(model, _hold, _W, _MAG, _rh, _lh);
    _hold0.lhx = _hold.lhx; _hold0.lhy = _hold.lhy; _hold0.lhz = _hold.lhz; _hold0.loaded = _hold.loaded;
    holdWeapon(model, _hold0, _W0, _MAG0, _rh0, _lh0);
    _D.copy(_W0).invert().multiply(_W);
    g.render.syncViewModelCamera();
    this.viewRoot.updateMatrixWorld(true);
    const VR = this.viewRoot.matrixWorld, E = cam.position;
    _vl.setFromMatrixColumn(VR, 0); _vu.setFromMatrixColumn(VR, 1); _vf.setFromMatrixColumn(VR, 2);
    // ---- where the body wants the gun
    const by = s.bodyYaw !== undefined && !Number.isNaN(s.bodyYaw) ? s.bodyYaw : s.yaw;
    // (the arms raise the gun with the view; looking down they keep it up at the chest, aimed down from there)
    const vp = s.pitch + this.recoil, hy = by + 0.5 * angleDelta(by, s.yaw), hp = (vp > 0 ? 0.6 : 0.3) * vp, ch = Math.cos(hp);
    const tuckIn = vp < 0 ? Math.min(0.16, -vp * 0.14) : 0;
    _bf.set(Math.sin(by), 0, Math.cos(by)); _bl.set(Math.cos(by), 0, -Math.sin(by));
    _hf.set(Math.sin(hy) * ch, Math.sin(hp), Math.cos(hy) * ch); _hl.set(Math.cos(hy), 0, -Math.sin(hy)); _hu.crossVectors(_hf, _hl);
    const hfp = model.holdFP, launcher = model.kind === 'launcher', ent = kit.weapon(w.id, own);
    const range = clamp(this._range || 60, 6, 250);
    if (!launcher) {
      // centre-chest hold: from a pivot between the shoulders, a little right of centre, the bore under the eye
      _go.copy(E).addScaledVector(_bf, -0.06); _go.y -= 0.24;
      _go.addScaledVector(_hl, hfp[0] * 0.42).addScaledVector(_hu, hfp[1] + 0.17 + tuckIn * 0.4).addScaledVector(_hf, hfp[2] + 0.12 - tuckIn);
      // aimed: the bore line (above the grip) runs to the aim point; breathing lifts it a hair
      _aim.copy(E).addScaledVector(_vf, range); _aim.y += H.breathPitch * range;
      _gz.copy(_aim).sub(_tgt.copy(_go).addScaledVector(_hu, model.muzzle[1])).normalize();
      _gy.copy(_hu).addScaledVector(_gz, -_hu.dot(_gz)).normalize();
      _gx.crossVectors(_gy, _gz);
    } else {
      // a launcher rides on the shoulder, along the view
      _go.copy(E).addScaledVector(_vl, hfp[0]).addScaledVector(_vu, hfp[1]).addScaledVector(_vf, hfp[2]);
      _gx.copy(_vl); _gy.copy(_vu); _gz.copy(_vf);
    }
    const ads = this.adsT;
    if (ads > 0.001) {
      // aiming down the sights: the eye point behind the mounted optic comes to the eye, the bore along the view
      _ao.copy(E).addScaledVector(_vl, -model.sight[0]).addScaledVector(_vu, -model.sight[1]).addScaledVector(_vf, -model.sight[2]);
      const k = ads * ads * (3 - 2 * ads);
      _go.lerp(_ao, k); _gx.lerp(_vl, k); _gy.lerp(_vu, k); _gz.lerp(_vf, k);
      _gz.normalize(); _gy.addScaledVector(_gz, -_gy.dot(_gz)).normalize(); _gx.crossVectors(_gy, _gz);
    }
    if (this._cant) {
      // gun angle (cant) about the bore
      const c = Math.cos(this._cant), sn = Math.sin(this._cant);
      _tgt.copy(_gy).multiplyScalar(c).addScaledVector(_gx, -sn);
      _gx.multiplyScalar(c).addScaledVector(_gy, sn); _gy.copy(_tgt);
    }
    // the walking torso under it (procedural: direction, speed, stance, look angle, this step's own scatter)
    const GS = this.gaitSway;
    _go.addScaledVector(_bl, GS.x).addScaledVector(_bf, GS.z); _go.y += GS.y;
    _Bw.makeBasis(_gx, _gy, _gz).setPosition(_go);
    _Bw.multiply(_K.makeRotationFromEuler(_eul.set(GS.pitch, GS.yaw, GS.roll, 'YXZ')));
    _Bw.multiply(_D);
    // jammed against something: the arms tuck it back, muzzle up
    const tk = H.tuck * H.tuck * (3 - 2 * H.tuck);
    if (tk > 0.001) _Bw.multiply(_R.makeTranslation(0, -0.05 * tk, -0.2 * tk)).multiply(_K.makeRotationX(-0.7 * tk));
    // the arms reach only so far: the hold comes in toward the shoulders
    _shW[0].copy(E).addScaledVector(_bl, SHW_L[0]).addScaledVector(_bf, SHW_L[2]); _shW[0].y += SHW_L[1];
    _shW[1].copy(E).addScaledVector(_bl, SHW_R[0]).addScaledVector(_bf, SHW_R[2]); _shW[1].y += SHW_R[1];
    if (_hold.reloadT < 0 && !this.armAct && this.dropAmt < 0.1) {
      for (let a = 0; a < 2; a++) {
        if (a === 0) _hl2.set(model.support[0] + _hold.lhx, model.support[1] + _hold.lhy, model.support[2] + _hold.lhz);
        else _hl2.set(model.grip[0], model.grip[1], model.grip[2]);
        _tgt.copy(_hl2).applyMatrix4(_Bw);
        const d = _tgt.distanceTo(_shW[a]);
        if (d > REACH) {
          _tgt.sub(_shW[a]);
          // (aiming, he draws the gun straight back along the line of sight, or the sights would leave the eye)
          const f = _tgt.dot(_vf), back = f - Math.sqrt(Math.max(0, f * f - d * d + REACH * REACH));
          _tgt.multiplyScalar((d - REACH) / d * (1 - ads)).addScaledVector(_vf, back * ads);
          _Bw.elements[12] -= _tgt.x; _Bw.elements[13] -= _tgt.y; _Bw.elements[14] -= _tgt.z;
        }
      }
    }
    // looking down, the bore runs down to what the eye sees and the butt would come up into the face: the arms carry
    // the gun lower (and a little out) until the top of the stock clears the eye (aiming brings the stock to the
    // cheek on purpose; a launcher rides on the shoulder)
    const clr = launcher ? 0 : 1 - ads;
    if (clr > 0.001) {
      _tgt.set(0, ent.buttTop, ent.buttZ).applyMatrix4(_Bw);
      const lift = (_tgt.y - (E.y - BUTT_CLEAR)) * clr;
      if (lift > 0) { _Bw.elements[12] += _bf.x * lift * 0.5; _Bw.elements[13] -= lift; _Bw.elements[14] += _bf.z * lift * 0.5; }
    }
    // ---- the gun body
    if (this._gunId !== ent) {
      this._gunId = ent;
      _com3[0] = 0; _com3[1] = model.muzzle[1] * 0.5 - 0.03; _com3[2] = model.magWell[2];
      _butt3[0] = 0; _butt3[1] = model.grip[1] * 0.3; _butt3[2] = ent.buttZ;
      B.setGun(H.kg, ent.len, model.grip, model.support, _butt3, _com3);
    }
    B.support[0] = model.support[0] + _hold.lhx; B.support[1] = model.support[1] + _hold.lhy; B.support[2] = model.support[2] + _hold.lhz;
    B.strength = H.strength;
    B.ff = 0.22 + 0.5 * ads;
    B.buttOn = model.kind === 'rifle' && _hold.reloadT < 0 && !this.armAct ? 1 - 0.6 * H.sprintT : 0.15;
    B.handsOn = 1 - 0.85 * this.dropAmt;
    B.fv[0] = vx; B.fv[1] = vy; B.fv[2] = vz;
    // tired arms shake it (tremor as torque about the up and the side axes)
    const ti = H.kg * ent.len * ent.len / 12 * 0.8 * 30;
    B.extraT[0] = (_hu.x * H.trY + _hl.x * -H.trP) * ti; B.extraT[1] = (_hu.y * H.trY + _hl.y * -H.trP) * ti; B.extraT[2] = (_hu.z * H.trY + _hl.z * -H.trP) * ti;
    // the barrel against the world: along the wanted bore from the butt, and from the eye to where the muzzle is
    const e = _Bw.elements;
    _gz.set(e[8], e[9], e[10]);
    _tgt.set(0, model.muzzle[1], ent.buttZ).applyMatrix4(_Bw);
    const reach = model.muzzle[2] - ent.buttZ + 0.05;
    _gl[0] = 0; _gl[1] = model.muzzle[1]; _gl[2] = model.muzzle[2];
    let jam = 0;
    let hit = g.physics.castRay(_tgt.x, _tgt.y, _tgt.z, _gz.x, _gz.y, _gz.z, reach, MASK_SHOT, s.body || null);
    if (hit.hit) {
      jam = reach - hit.toi;
      B.contact(_gl, _tgt.x + _gz.x * hit.toi, _tgt.y + _gz.y * hit.toi, _tgt.z + _gz.z * hit.toi, hit.nx, hit.ny, hit.nz);
    }
    B.local(_gl, _g3);
    let mx = _g3[0] - E.x, my = _g3[1] - E.y, mz = _g3[2] - E.z;
    const ml = Math.hypot(mx, my, mz) || 1;
    hit = g.physics.castRay(E.x, E.y, E.z, mx / ml, my / ml, mz / ml, ml + 0.03, MASK_SHOT, s.body || null);
    if (hit.hit) {
      jam = Math.max(jam, ml + 0.03 - hit.toi);
      B.contact(_gl, E.x + mx / ml * hit.toi, E.y + my / ml * hit.toi, E.z + mz / ml * hit.toi, hit.nx, hit.ny, hit.nz);
    }
    const tT = clamp(jam / 0.35, 0, 1);
    if (tT > H.tuck + 0.15 && B.w[0] * B.w[0] + B.w[1] * B.w[1] + B.w[2] * B.w[2] > 4) H.stats.bumps++;
    H.tuck += (tT - H.tuck) * (1 - Math.exp(-(tT > H.tuck ? 22 : 7) * dt));
    if (H.tuck > 0.05) H.stats.tuckedFrames++;
    this._jam = jam;
    _Rd[0] = e[0]; _Rd[1] = e[4]; _Rd[2] = e[8]; _Rd[3] = e[1]; _Rd[4] = e[5]; _Rd[5] = e[9]; _Rd[6] = e[2]; _Rd[7] = e[6]; _Rd[8] = e[10];
    _od[0] = e[12]; _od[1] = e[13]; _od[2] = e[14];
    // a footfall: the jolt comes up through the body into the gun (its mass and the arms decide the shudder)
    if (GS.strike > 0) B.impulse(B.support, _bl.x * GS.strikeLat * B.m, -GS.strike * B.m, _bl.z * GS.strikeLat * B.m);
    B.step(dt, _Rd, _od);
    B.matrix(_Gm.elements);
    B.local(_gl, _g3); s._muzzle.set(_g3[0], _g3[1], _g3[2]);
    // ---- where the barrel really points (the shot and the gun crosshair): its line out to the aim distance, from the eye
    B.local(_gl, _g3);
    const R = B.R;
    mx = _g3[0] + R[2] * range - E.x; my = _g3[1] + R[5] * range - E.y; mz = _g3[2] + R[8] * range - E.z;
    const pl = Math.hypot(mx, my, mz) || 1;
    H.yaw = angleDelta(s.yaw, Math.atan2(mx, mz));
    H.pitch = Math.asin(clamp(my / pl, -1, 1)) - (s.pitch + this.recoil);
    H.breathPitch = 0;
    // ---- draw: the animated gun, magazine and hands carried over onto the simulated gun (view frame)
    _inv.copy(VR).invert();
    _K.copy(_inv).multiply(_Gm).multiply(_R.copy(_W).invert());
    _W.premultiply(_K); _MAG.premultiply(_K); _rh.applyMatrix4(_K); _lh.applyMatrix4(_K);
    const magState = _hold.reloadT >= 0
      ? (model.kind === 'launcher' ? (_hold.reloadT < 0.24 ? 'hidden' : 'shown') : (_hold.reloadT >= 0.36 && _hold.reloadT < 0.42 ? 'hidden' : 'shown'))
      : (model.kind === 'launcher' && w.ammo <= 0 ? 'hidden' : 'shown');
    for (const id in kit.weapons) {
      const we = kit.weapons[id], on = we === ent;
      we.body.visible = on; we.mag.visible = on && magState === 'shown';
      if (on) { we.body.matrix.copy(_W); we.mag.matrix.copy(_MAG); }
    }
    // Arms: from the shoulders (torso frame) to the hands on the gun; the elbows hang loose in the world (they trail a
    // swing, sag, settle), pulled softly toward the natural elbow (down and out).
    for (let a = 0; a < 2; a++) {
      const shw = _shW[a], hand = a ? _rh : _lh, ub = a ? BONE.UARM_R : BONE.UARM_L, fb = a ? BONE.FARM_R : BONE.FARM_L, side = a ? -1 : 1;
      _ao.copy(shw).applyMatrix4(_inv);
      _tgt.copy(shw).addScaledVector(_bl, side * 0.3).addScaledVector(_bf, -0.05); _tgt.y -= 0.5; _tgt.applyMatrix4(_inv);
      ik(_ao, hand, RIG.upperArm, RIG.foreArm, _tgt, _el, _hd);
      _wh.copy(_hd).applyMatrix4(VR); _wp.copy(_el).applyMatrix4(VR);
      H.elbowStep(a, shw.x, shw.y, shw.z, _wh.x, _wh.y, _wh.z, _wp.x, _wp.y, _wp.z, RIG.upperArm, RIG.foreArm, dt, _elOut);
      _el.set(_elOut[0], _elOut[1], _elOut[2]).applyMatrix4(_inv);
      limbMatrix(_ao, _el, FP_FWD, kit.arms[ub].matrix);
      limbMatrix(_el, _hd, FP_FWD, kit.arms[fb].matrix);
    }
    if (this._flashT > 0) {
      this._flashT -= dt;
      this.flash.visible = this._flashT > 0;
      this.flash.matrix.copy(_W).multiply(_T.makeTranslation(model.muzzle[0], model.muzzle[1], model.muzzle[2] + 0.06))
        .multiply(_T.makeRotationZ(Math.random() * 6.28));
    } else this.flash.visible = false;
  }

  /** Positions the camera; call after vehicles are interpolated and soldiers moved. */
  updateCamera(dt) {
    const g = this.game, s = this.s, cam = g.render.camera, terrain = g.map.terrain;
    g.render.seatCamera = false;
    this.recoil = damp(this.recoil, 0, 9, dt);
    this.kick = damp(this.kick, 0, 16, dt);
    this.shake = damp(this.shake, 0, 5, dt);
    let fov = g.render.baseFov;
    const U = g.utilities, drone = s.alive && !s.vehicle && g.droneCtl && g.droneCtl.active;
    if (U && U.binocular && (!s.alive || s.vehicle || s.speed > 2.5 || g.input.fire)) U.binocular = false;
    const showVM = s.alive && !s.vehicle && !drone && !(U && U.binocular);
    if (!showVM) this.sightView.on = false;
    this.viewRoot.visible = showVM;
    g.render.vmVisible = showVM;
    if (!drone && g.droneCtl) g.droneCtl.idle();
    for (const k in this._kits) this._kits[k].root.visible = showVM && this._kits[k] === this.kit;

    const oh = this.overhead;
    if (!s.alive && oh && oh.alive) {
      // STOP FIGHTING: overhead over the body handed to the medics (an NPC now), until he redeploys
      cam.position.lerp(_v.set(oh.pos.x, oh.pos.y + 16, oh.pos.z - 7), 1 - Math.exp(-1.5 * dt));
      cam.lookAt(oh.pos.x, oh.pos.y + 0.5, oh.pos.z);
    } else if (!s.alive) {
      // Death cam: drift up and look down at where we fell.
      this._deathCam.y += dt * 2.2;
      cam.position.lerp(_v.copy(this._deathCam).add(_pos.set(0, 6, -7)), 1 - Math.exp(-2 * dt));
      cam.lookAt(this._deathCam.x, this._deathCam.y - 4, this._deathCam.z);
    } else if (!s.vehicle) {
      this._deathCam.set(s.pos.x, s.pos.y + 1, s.pos.z);
      // procedural walking (the soldier's real travel against his body: direction, speed, stance, look, aim)
      let gvx = 0, gvy = 0, gvz = 0;
      if (this._gHas && dt > 0) { gvx = (s.pos.x - this._gLast.x) / dt; gvy = (s.pos.y - this._gLast.y) / dt; gvz = (s.pos.z - this._gLast.z) / dt; }
      if (gvx * gvx + gvy * gvy + gvz * gvz > 400) gvx = gvy = gvz = 0;
      this._gLast.copy(s.pos); this._gHas = true;
      const gby = s.bodyYaw !== undefined && !Number.isNaN(s.bodyYaw) ? s.bodyYaw : s.yaw;
      const sgy = Math.sin(gby), cgy = Math.cos(gby);
      this.gaitSway.update(dt, gvx * sgy + gvz * cgy, gvx * cgy - gvz * sgy, gvy, !!s.grounded, s.stance | 0, s.pitch, this.adsT, this.handling.sprintT);
      const bobY = this.gaitSway.head;
      // eye height eases between stances (stand / crouch / kneel / prone)
      s.eye(_pos).sub(s.pos);
      const ek = 1 - Math.exp(-9 * dt);
      this._eyeOff.x += (_pos.x - this._eyeOff.x) * ek; this._eyeOff.y += (_pos.y - this._eyeOff.y) * ek; this._eyeOff.z += (_pos.z - this._eyeOff.z) * ek;
      cam.position.set(s.pos.x + this._eyeOff.x, s.pos.y + this._eyeOff.y + bobY, s.pos.z + this._eyeOff.z);
      cam.rotation.set(s.pitch + this.recoil - this.viewDip, s.yaw + Math.PI, 0, 'YXZ');
      this._sight(showVM);
      fov += (this.sightView.fov - fov) * this.sightView.k;
      if (U && U.binocular) fov = 9;
      if (drone) {
        // the drone's camera (drone-control.js): FPV nose camera or the recon's gimbal, its lens, its video link
        const df = g.droneCtl.camera(dt, cam);
        if (df) fov = df;
      }
    } else if (this.seatViewOn && s.vehicle === this._viewVeh) {
      // Seat view: from the occupant's eyes (turned out of the hatch for armour crews), easing between seats.
      g.render.seatCamera = true;
      const v = s.vehicle, def = v.def;
      this._deathCam.copy(v.pos);
      v.seatEye(s.seat, _pos);
      if (this._viewSeat !== s.seat) {
        if (this._viewSeat >= 0) { this._seatBlendFrom.copy(cam.position); this._seatBlend = 1; }
        this._viewSeat = s.seat;
      }
      if (this._seatBlend > 0) {
        this._seatBlend = Math.max(0, this._seatBlend - dt / 0.4);
        const k = this._seatBlend * this._seatBlend * (3 - 2 * this._seatBlend);
        _pos.lerp(this._seatBlendFrom, k);
      }
      cam.position.copy(_pos);
      if (s.seat === 0 && def.kind !== 'ground') {
        // Pilots look out along the airframe (it pitches and rolls with them).
        cam.quaternion.copy(v.quat).multiply(_flip);
      } else cam.rotation.set(s.pitch + this.recoil, s.yaw + Math.PI, 0, 'YXZ');
      fov -= 30 * this.adsT;
    } else {
      const v = s.vehicle, def = v.def;
      this._deathCam.copy(v.pos);
      const pilot = s.seat === 0 && def.kind !== 'ground';
      let yaw = s.yaw, pitch = s.pitch;
      this.aimCursor = null;
      if (pilot) {
        v.forward(_fwd);
        const noseYaw = def.kind === 'jet' ? Math.atan2(_fwd.x, _fwd.z) : v.yaw;
        const nosePitch = def.kind === 'jet' ? clamp(Math.asin(clamp(_fwd.y, -1, 1)), -0.9, 0.9) : 0;
        // The chase camera trails the airframe with a little lag so manoeuvres read well.
        // (cursor flight: the camera looks where the cursor points; the aircraft turns into the view)
        const aim = def.kind === 'jet' && this.aimOn;
        const tYaw = aim ? this.aimYaw : noseYaw, tPitch = aim ? clamp(this.aimPitch, -1.1, 1.1) : nosePitch;
        this.camYaw += angleDelta(this.camYaw, tYaw) * (1 - Math.exp(-(def.kind === 'jet' ? 6 : 4.5) * dt));
        this.camPitch += (tPitch - this.camPitch) * (1 - Math.exp(-5 * dt));
        yaw = this.camYaw; pitch = this.camPitch - 0.12;
      } else this.camYaw = yaw;
      const cp = Math.cos(pitch);
      _fwd.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
      const jetAim = pilot && def.kind === 'jet';
      const dist = def.camDist * (1 - (jetAim ? 0 : this.adsT) * 0.35);
      _pos.copy(v.pos).addScaledVector(_fwd, -dist);
      _pos.y += def.camHeight;
      const floor = Math.max(terrain.height(_pos.x, _pos.z), 0) + 0.8;
      if (_pos.y < floor) _pos.y = floor;
      _v.copy(v.pos).addScaledVector(_fwd, 30);
      _v.y += def.camHeight * 0.55;
      // Jet AIM: still the chase view, gently zoomed onto the HUD pane (a better look at what is ahead).
      let hudFov = 0, hudK = 0;
      if (jetAim && this.adsT > 0.001 && g.sensors) {
        hudFov = g.sensors.hudZoom(v, _pos, _hudLook);
        if (hudFov > 0) { hudK = this.adsT * this.adsT * (3 - 2 * this.adsT); _v.lerp(_hudLook, hudK); }
      }
      cam.position.copy(_pos);
      cam.lookAt(_v);
      if (pilot && def.kind === 'jet' && this.aimOn) {
        // The aim cursor on the screen: where the instructor is flying the nose to.
        const ac = Math.cos(this.aimPitch);
        cam.updateMatrixWorld();
        _proj.set(v.pos.x + Math.sin(this.aimYaw) * ac * 600, v.pos.y + Math.sin(this.aimPitch) * 600, v.pos.z + Math.cos(this.aimYaw) * ac * 600).project(cam);
        this.aimCursor = _proj.z < 1 ? { x: _proj.x, y: _proj.y } : null;
      }
      if (!jetAim) fov -= 34 * this.adsT;
      else if (hudK > 0) fov += (Math.min(fov, hudFov) - fov) * hudK;
    }
    // Roll the view keeps: a pilot at the controls banks with the airframe (the horizon tilts, the cockpit does not);
    // every other view is level. Shake is added to it.
    const bank = g.render.seatCamera && s.seat === 0 && s.vehicle.def.kind !== 'ground' ? cam.rotation.z : 0;
    if (this.shake > 0.01) {
      cam.rotation.x += (Math.random() - 0.5) * 0.035 * this.shake;
      cam.rotation.y += (Math.random() - 0.5) * 0.035 * this.shake;
      cam.rotation.z = bank + (Math.random() - 0.5) * 0.03 * this.shake;
    } else cam.rotation.z = bank;
    // M2-4 HELMET_CAM: the view from the right-side helmet rail, canted for point-shooting.
    if (g.optics && g.optics.view === 2 && s.alive && !s.vehicle) {
      cam.position.x -= Math.cos(s.yaw) * 0.19; cam.position.z += Math.sin(s.yaw) * 0.19; cam.position.y += 0.12;
      cam.rotation.z -= 0.28;
    }
    g.render.setFov(fov);
    this._camPos.copy(cam.position);
    // The view model last, against the camera's final transform (shake and helmet cam included).
    this.brass.update(dt, this._ground);
    if (showVM) this._poseViewModel(dt);
    else { this.handling.resetArms(); this.gun.reset(); this._hasLast = false; }
    this._gunCross(cam, showVM);
    // (behind the eyepiece there is no gun to see)
    if (this.sightView.tube >= 0.985) this.viewRoot.visible = g.render.vmVisible = false;
  }

  /** Through the sight: how far the view has narrowed, and how much of its eyepiece and mark shows. */
  _sight(on) {
    const s = this.s, V = this.sightView, m = gunWith(s.weapon.id, s.attach && s.attach[s.weapon.id]), t = this.adsT, o = m.optic;
    V.fov = m.fov; V.scoped = !!(o && o.mag); V.ret = o && o.ret || '';
    // (a telescopic sight comes to the eye first, then the view narrows into it)
    V.k = V.scoped ? smoothstep(0.25, 0.97, t) : t;
    V.on = on && !!V.ret && t > 0.4 && this.armAct === 0 && !s.weapon.reloading;
    V.tube = V.on && V.scoped ? smoothstep(0.5, 0.84, t) : 0;
    V.mark = V.on ? V.scoped ? V.tube : smoothstep(0.78, 0.96, t) : 0;
  }

  /** Gun crosshair: projects where the barrel points (60 m out) onto the screen. */
  _gunCross(cam, on) {
    const s = this.s, H = this.handling;
    this.gunCrossOn = false;
    if (!on || !s.alive || s.vehicle) return;
    const yaw = s.yaw + H.yaw, pitch = s.pitch + this.recoil + H.pitch + H.breathPitch, cp = Math.cos(pitch);
    s.eye(_eye);
    _proj.set(_eye.x + Math.sin(yaw) * cp * 60, _eye.y + Math.sin(pitch) * 60, _eye.z + Math.cos(yaw) * cp * 60).project(cam);
    if (_proj.z >= 1 || Math.abs(_proj.x) > 1 || Math.abs(_proj.y) > 1) return;
    this.gunCross.x = this.sightView.x = _proj.x; this.gunCross.y = this.sightView.y = _proj.y; this.gunCrossOn = true;
  }
}
