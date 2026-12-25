import { settle } from '../core/shape.ts';
import { hypot2, hypot3 } from '../core/math.js';
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { WeaponState } from './weapons.js';
import { seaHeight } from '../systems/water.js';
import { SHIPS } from '../naval/ship-hook.js';

const S = CONFIG.soldier;
const PARACHUTE_FALL = 5.5;
/** Controlled slide speed down a fast-rope. */
const RAPPEL_FALL = 6;
const SAFE_FALL = 13;
/** Swimming: water deeper than this (chest deep) floats him; his feet ride SWIM_SINK below the surface, face down. */
const SWIM_DEPTH = 1.45, SWIM_SINK = 0.3;
/** Swimming speed against walking (≈ 1.5 m/s; ≈ 2.3 m/s flat out). */
const SWIM_K = 0.32;
const _seat = new THREE.Vector3();

/** Whether (x, z) is still in the parked aircraft's hold whose deck `d0` the player stands on, or off the lip of its ramp. */
function inHold(terrain, d0, x, z) {
  const d1 = terrain.deckAt(x, z);
  if (d1 && d1.group === d0.group) return true;
  const lz = (x - d0.x) * d0.s + (z - d0.z) * d0.c, lx = (x - d0.x) * d0.c - (z - d0.z) * d0.s;
  return d0.kind === 'ramp' && lz < -d0.hl + 0.5 && Math.abs(lx) < d0.hw + 0.3;
}

let _onStructure = false;
/** The ship whose deck won in the last groundAt (null if none). */
let _onShip = null;
/**
 * Ground under a soldier: the terrain (bridges excluded) or the highest
 * building floor, stair, roof or deck he can stand on from height `y`.
 * Sets `_onStructure` when a structure surface wins.
 */
export function groundAt(terrain, st, x, z, y) {
  _g[0] = x; _g[1] = z; _g[2] = y;
  _groundAt(terrain, st);
  return _g[3];
}
/** (x, z, y in, height out: as arguments and result each would be a boxed number, for every man at every step) */
const _g = new Float64Array(4);
function _groundAt(terrain, st) {
  const x = _g[0], z = _g[1], y = _g[2];
  let h = terrain.baseHeight(x, z);
  _onStructure = false; _onShip = null;
  // A parked cargo aircraft's ramp and hold floor (deck surfaces): stood on when within a step of his feet (from
  // the ramp's lip up, not from under the belly).
  if (terrain.decks.length) {
    const d = terrain.deckAt(x, z);
    if (d && !d.ship && d.group !== undefined) {
      const dy = d.y0 + (d.y1 - d.y0) * (((x - d.x) * d.s + (z - d.z) * d.c) / d.hl * 0.5 + 0.5);
      if (dy > h && dy <= y + 0.6) { h = dy; _onStructure = true; }
    }
  }
  // Ships: decks, passageways, ladders and compartments (they move: their layout in the ship's frame)
  const sh = SHIPS.sys;
  if (sh) { const sy = sh.surface(x, z, y); if (sy > h) { h = sy; _onStructure = true; _onShip = sh._hit; } }
  if (st) {
    const s = st.surface(x, z, y);
    if (s > h) { _onStructure = true; _onShip = null; h = s; }
  }
  _g[3] = h;
}

/**
 * An infantry unit: the human player and every bot share this class. Soldiers
 * are kinematic (terrain-following with prop push-out) rather than rigid
 * bodies, which keeps two hundred of them cheaper than a handful of vehicles.
 */
export class Soldier {
  /**
   * @param {number} id @param {number} team @param {boolean} isPlayer
   * @param {string[]} loadout weapon ids, rifle first
   */
  constructor(id, team, isPlayer, loadout) {
    this.id = id;
    this.kind = 'soldier';
    this.team = team;
    this.isPlayer = isPlayer;
    this.name = isPlayer ? 'YOU' : `${CONFIG.teams[team].name[0]}-${String(id).padStart(3, '0')}`;
    /** Feet position (seat surface while riding). */
    this.pos = new THREE.Vector3();
    this.velY = 0;
    this.yaw = 0;
    this.pitch = 0;
    /** Desired planar velocity for this frame (m/s, world space). */
    this.moveX = 0;
    /** Actual ground velocity (eases toward the commanded moveX / moveZ). */
    this.vx = 0; this.vz = 0;
    this.moveZ = 0;
    this.speed = 0;
    this.walkPhase = 0;
    this.grounded = true;
    this.sprinting = false;
    /** Combat posture (weapon shouldered); relaxed soldiers carry at low ready. */
    this.alert = false;
    this.parachute = false;
    /** Sliding down a fast-rope from a hovering helicopter. */
    this.rappel = false;
    this.health = S.health;
    this.alive = false;
    this.respawnTimer = 0;
    /** M2-5 staging: held for the loadout check until this time; 2 while aboard a reinforcement transport. */
    this.stageHold = 0; this.staged = 0;
    this.lastDamageTime = -100;
    /** @type {Soldier|null} */
    this.lastAttacker = null;
    this.setLoadout(loadout);
    /** @type {import('./vehicle.js').Vehicle|null} */
    this.vehicle = null;
    this.seat = -1;
    /** Climbing into / out of a vehicle: remaining time, duration, start and end points, direction. */
    this.transT = 0; this.transDur = 0; this.transOut = false;
    /** Seconds to wait at the troop door before climbing in / out (door opening, the man ahead). */
    this.transWait = 0;
    this.transFrom = new THREE.Vector3(); this.transTo = new THREE.Vector3();
    /**
     * Walked route of the transition (troop door / ramp): world points [x, y, z, ...] from where he stands to the
     * seat (in) or from the seat to where he steps off (out); null for the short climb straight in / out.
     * @type {number[]|null}
     */
    this.transPath = null;
    /** Queued dismount: still seated until this time (his turn at the door), then out over `exitDur` seconds. */
    this.exitAt = 0; this.exitDur = 0; this.exitUrgent = false;
    this.kills = 0;
    this.deaths = 0;
    /** Seconds the unit stays revealed on the enemy minimap after firing. */
    this.spotted = 0;
    this.muzzleFlash = 0;
    /** Bone-texture row (assigned by the renderer). */
    this.row = 0;
    /** Set while the renderer snapshots a standing pose for a ragdoll. */
    this.ragdollPose = false;
    /** @type {import('./ai-agent.js').AIAgent|null} */
    this.ai = null;
    /** Non-combat unit (NCU): a soldier tailored to one job, driven by a small state machine (hospital.js), not the combat AI: 0 none, else his kind. */
    this.ncu = 0;
    /** What kind of NCU he is (game.js): picks his uniform. */
    this.ncuKind = '';
    /** NCU pose (soldier-rig.js NCU): sitting, typing, flying, reading papers, supporting / carrying a casualty, tending. */
    this.ncuAct = 0;
    /** Held in place by a script (no physics). */
    this.pinned = false;
    /** Squad blackboard (src/ai/squad-convoy.ts). @type {any} */
    this.squad = null;
    /** 0 stand, 1 crouch, 2 prone, 3 kneel (changes hitboxes, eye height and speed). */
    this.stance = 0;
    /** Soldier class (src/ai/types.ts SoldierClass): drives loadout, seat affinity and squad role. */
    this.cls = 1;
    /** Role (src/ai/roles.ts Role), render skin, special-forces team (-1 none) and squad kind (template). */
    this.role = 0; this.skin = 0; this.sfTeam = -1; this.squadKind = 0;
    /** Milestone 4: sub-role profile (roles.ts Profile), callsign prefix, the vehicle an operator is mustered for. */
    this.profile = 0; this.callsign = 'Pvt.'; this.musterVeh = '';
    /** Health light wounds heal back up to on their own (lowered by a serious wound, raised by Tier-2 care). */
    this.woundCap = 100; this.paceMul = 1;
    /** Strategic reserve (held at the HQ until committed), permadeath, committed by the commander, ever deployed. */
    this.reserve = false; this.permadeath = false; this.committed = true; this.everSpawned = false;
    /** M1 PMC: detachment index (-1 none), contractor kit bits, fire-team start, insertion (0 HQ, 1 paradrop, 2 fast-rope) and drop point. */
    /** M1 radio tasking: patient id a medic was sent to, vehicle id a mechanic was sent to (-1 none). */
    this.medTask = -1; this.repTask = -1;
    /** Organic Anatomy System state mirrored on the soldier (anatomy.ts): knocked flat until, vitality, one arm, burning, trip risk, adrenaline until. */
    this.knockT = 0; this.knocked = false; this.vital = 100; this.oneArm = false; this.noArms = false; this.burning = false; this.tripRisk = 0; this.adrenT = 0;
    this.dropGun = false; this.stumbleT = 0; this.feign = false; this.treatedT = 0; this.heartGame = 0; this.downMode = 0; this.downCause = '';
    this.pmc = -1; this.pmcKit = 0; this.goggle = 0; this.gear = 0; this.opticBits = 0; this.mobility = 1; this.crawl = false; this.squadBreak = false; this.pmcInsert = 0; this.pmcX = 0; this.pmcZ = 0;
    /** Squad morale 0..1 (mirrors the AI buffer) and POW state (0 free, 1 surrendered / escorted, 2 delivered). */
    this.pow = 0;
    /** In deep water: swimming at the surface (soldier.js movement; stance held at 2 meanwhile). */
    this.stepOver = 0;   // s left of climbing over logs (ai-agent.js _progress)
    this.swimming = false; this._preSwim = 0;
    /** The ship he stands aboard (carried with her), or null. */
    this.ship = null;
    // Fields other systems keep on the soldier, declared here so that every soldier has the same shape (hidden class).
    // Added on the fly in whatever order each soldier met those systems, 1024 soldiers had ~140 different shapes, and
    // every read and write of a soldier's fields anywhere (AI, movement, rendering) took the slow, generic path. The
    // starting values read the same as the field being absent did to every use of it (comparisons with the clock,
    // `|| 0`, `?? -1`, truthiness); fields whose absence is tested for stay undefined.
    this.hosp = null; this._armDecided = 0; this.armChoice = 0; this.dragLoad = 0; this.downed = false;
    this.desant = undefined; this.desantV = undefined; this.ncuAmb = undefined;
    this.naval = undefined; this.navalShip = undefined; this.post = undefined; this.crewJob = undefined;
    // (learning.js register(): the same values)
    this.lifeGeneration = 0; this.learningGraceTimer = 0;
    this.hasCompletedSpecialistAction = false; this.roleBlendRemaining = 0;
    this._mlpProfile = 0; this._mlpPrevVeh = false; this._mlpPrevChute = false; this._mlpPrevPow = false;
    this._mlpElig = false; this._mlpCover = 0; this._mlpFront = 0; this._mlpMA = 0; this._mlpTraceT = 0; this._mlpShots = 0; this._mlpWoundT = -1e9;
    this._muzzle = undefined; this.kit = undefined; this.boostT = 0; this.painT = 0; this.thermal = false;
    this._avFor = undefined; this._avT = 0; this._readyT = 0; this._kept = 0; this.wading = 0; this.dragT = 0; this._bcT = 0;
    // (soldier-renderer.js: distance to the camera, pose bookkeeping; never rendered yet)
    this.camDist2 = Infinity; this._lod = 0; this._postKey = -1; this.poseT = -1; this.poseRow = -1; this._fade = -1;
    this._wLoad = null; this._wCode = 0; this._gShip = null; this._gMat = null;
    this.nextUtil = 0; this.mortarTarget = undefined; this.signalUntil = 0; this.signalYaw = 0; this.lootT = 0;
    this.exitSlot = 0; this.bodyYaw = undefined; this._knockHit = false; this._flew = false; this.bailT = undefined;
    this.attach = undefined; this.enrollT = NaN; this.craft = undefined; this.lcm = undefined; this.climbIn = undefined; this.lastShotT = NaN; this.surrT = NaN; this.tripped = NaN;
    this.vengeTarget = undefined; this.feignUntil = NaN; this._ambush = undefined; this._ropeT = NaN; this.downFireT = NaN; this._dfT = NaN; this.patT = NaN; this._inFire = NaN;
    this._litterT = undefined; this._litterV = undefined; this._litterHold = undefined;
    this.dragCover = undefined; this._dragFor = undefined; this.dragStyle = undefined;
    settle(this, [
      'mortarTarget', '_readyT', 'stepOver', 'velY', '_avT', 'exitAt', 'learningGraceTimer', 'muzzleFlash', 'vengeTarget', 'health',
      'lastDamageTime', 'vital', 'mobility', '_mlpWoundT', 'tripRisk', 'stumbleT', 'knockT', 'wading', 'treatedT', '_litterT', 'painT', 'bailT',
      'adrenT', 'transT', 'transDur', 'paceMul', 'revoltT', '_dstT', '_dragFor', 'dragStyle', 'shelledT', '_rkT', 'freedT', 'stageHold', 'lootT',
      'spotted'
    ], ['armor', 'stripped', 'revoltT', '_dst', '_dstT', 'shelledT', '_rkT', 'freedT', '_leg2']);
  }

  /** @param {string[]} loadout */
  setLoadout(loadout) {
    this.weapons = loadout.map((id) => new WeaponState(id));
    this.weaponIdx = 0;
    /** @type {WeaponState} */
    this.rifle = this.weapons[0];
    /** @type {WeaponState|null} */
    this.launcher = this.weapons.find((w) => w.def.slot === 'launcher') || null;
    /** Sidearm (pistol / light SMG), drawn when the primary runs dry up close. @type {WeaponState|null} */
    this.secondary = this.weapons.find((w) => w.def.lslot === 'secondary') || null;
  }

  get weapon() { return this.weapons[this.weaponIdx]; }

  /** Eye position (accounts for vehicle seating). @param {THREE.Vector3} out */
  eye(out) {
    if (this.vehicle) return out.set(this.pos.x, this.pos.y + 0.9, this.pos.z);
    // downed (downed.js modes) or knocked flat: from the ground — sitting / scooting up a little, carried over a shoulder
    if (this.downed || this.knocked) {
      const m = this.downed ? this.downMode | 0 : 0;
      if (m === 4) return out.set(this.pos.x, this.pos.y + 1.35, this.pos.z);
      const h = m === 2 || m === 6 ? 0.78 : m === 1 ? 0.4 : 0.3, f = m === 1 ? 0.5 : 0.2;
      return out.set(this.pos.x + Math.sin(this.yaw) * f, this.pos.y + h, this.pos.z + Math.cos(this.yaw) * f);
    }
    if (this.stance === 2) return out.set(this.pos.x + Math.sin(this.yaw) * 0.6, this.pos.y + 0.42, this.pos.z + Math.cos(this.yaw) * 0.6);
    return out.set(this.pos.x, this.pos.y + (this.stance === 1 ? S.eyeHeight - 0.45 : this.stance === 3 ? S.eyeHeight - 0.5 : S.eyeHeight), this.pos.z);
  }

  /** Unit aim direction from yaw/pitch. @param {THREE.Vector3} out */
  aimDir(out) {
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  spawn(x, y, z, yaw) {
    this.ncuAct = 0; this.pinned = false;
    this.hosp = null; this._armDecided = 0; this.armChoice = 0; this.heartGame = 0; this.feign = false; this.dragLoad = 0;
    this.woundCap = S.health;
    this.pos.set(x, y, z);
    this.velY = 0; this.yaw = yaw; this.pitch = 0;
    this.moveX = this.moveZ = 0; this.vx = this.vz = 0;
    this.health = S.health;
    this.alive = true;
    this.grounded = true;
    this.parachute = false;
    this.rappel = false;
    this.vehicle = null; this.seat = -1; this.transT = 0; this.transOut = false; this.transPath = null; this.exitAt = 0;
    this.stance = 0;
    this.weaponIdx = 0;
    for (const w of this.weapons) w.refill();
    this.lastAttacker = null;
    this.spotted = 0;
    this.knockT = 0; this.knocked = false; this.vital = 100; this.oneArm = false; this.noArms = false; this.burning = false; this.tripRisk = 0; this.adrenT = 0;
    this.dropGun = false; this.stumbleT = 0; this.feign = false; this.treatedT = 0; this.heartGame = 0; this.downMode = 0; this.downCause = '';
  }

  jump() {
    if (this.grounded && !this.vehicle) { this.velY = S.jumpSpeed; this.grounded = false; }
  }

  /**
   * Integrates one frame of movement.
   * @param {number} dt @param {number} time
   * @param {import('../world/terrain.js').Terrain} terrain
   * @param {import('../systems/physics.js').PhysicsSystem} physics
   * @returns {number} fall damage taken this frame (0 normally)
   */
  update(dt, time, terrain, physics) {
    if (!this.alive) return 0;
    if (this.spotted > 0) this.spotted -= dt;
    if (this.muzzleFlash > 0) this.muzzleFlash -= dt;
    // No hit-points and no regeneration (the Organic Anatomy System, anatomy.ts): `health` is the body's vitality,
    // written by the anatomy. Knocked flat (a helmet hit, pain run dry, a blast, a leg hit): no movement for a moment.
    this.knocked = this.knockT > time;
    if (this.knocked) { this.moveX = 0; this.moveZ = 0; this.sprinting = false; }
    // A broken leg trips him now and then while he hurries (anatomy.derive's tripRisk).
    if (this.tripRisk > 0 && !this.knocked && this.grounded && this.speed > 2.5 && Math.random() < this.tripRisk * dt * (this.speed / 5)) {
      this.knockT = time + 1.4; this.tripped = time;
    }
    for (let i = 0; i < this.weapons.length; i++) this.weapons[i].update(i === this.weaponIdx ? dt : 0);

    const v = this.vehicle;
    // Held in place by a script (a hospital worker on his chair, the medevac pilot in his cockpit): no physics.
    if (this.pinned && !v) { this.vx = this.vz = this.moveX = this.moveZ = 0; this.speed = 0; this.velY = 0; this.grounded = true; return 0; }
    if (v) {
      v.seatWorld(this.seat, _seat);
      if (this.transT > 0 && !this.transOut && this.transWait > 0) {
        // At the troop door, waiting for it to open (or for the man ahead to get in).
        this.transWait -= dt; this.pos.copy(this.transFrom);
      } else if (this.transT > 0 && !this.transOut && this.transPath) {
        // Walking in: up the ramp / through the troop door, down the aisle to his seat (the route ends at the seat).
        this.transT = Math.max(0, this.transT - dt);
        const P = this.transPath, n = P.length;
        P[n - 3] = _seat.x; P[n - 2] = _seat.y; P[n - 1] = _seat.z;
        this._walkPath(1 - this.transT / this.transDur, dt);
        if (this.transT === 0) this.transPath = null;
        return 0;
      } else if (this.transT > 0 && !this.transOut) {
        // Climbing in: from where he stood to the seat, with a step up.
        this.transT = Math.max(0, this.transT - dt);
        const k = 1 - this.transT / this.transDur, e = k * k * (3 - 2 * k);
        this.pos.lerpVectors(this.transFrom, _seat, e);
        this.pos.y += Math.sin(k * Math.PI) * 0.35;
      } else { this.transT = 0; this.transPath = null; this.pos.copy(_seat); }
      this.speed = 0; this.vx = this.vz = 0;
      this.grounded = true;
      this.parachute = false;
      return 0;
    }
    if (this.transT > 0 && this.transOut && this.transWait > 0) {
      // Waiting in the compartment for the troop door to open (or for the man ahead to get out).
      this.transWait -= dt; this.speed = 0; return 0;
    }
    if (this.transT > 0 && this.transOut && this.transPath) {
      // Walking out: down the aisle, out of the troop door / down the ramp, to where he steps off.
      if (this.swimming) { this.swimming = false; this.stance = this._preSwim; } // (climbing out of the water)
      this.transT = Math.max(0, this.transT - dt);
      this._walkPath(1 - this.transT / this.transDur, dt);
      if (this.transT === 0) { const P = this.transPath; this.pos.set(P[P.length - 3], P[P.length - 2], P[P.length - 1]); this.transPath = null; this.transOut = false; this.speed = 0; }
      return 0;
    }
    if (this.transT > 0 && this.transOut) {
      // Climbing out: from the seat down to the ground beside the vehicle (no walking meanwhile).
      this.transT = Math.max(0, this.transT - dt);
      const k = 1 - this.transT / this.transDur, e = k * k * (3 - 2 * k);
      this.pos.lerpVectors(this.transFrom, this.transTo, e);
      this.pos.y += Math.sin(k * Math.PI) * 0.25;
      this.speed = 0;
      if (this.transT === 0) { this.pos.copy(this.transTo); this.transOut = false; }
      return 0;
    }

    const pos = this.pos, st = physics.structures;
    const ground0 = groundAt(terrain, st, pos.x, pos.z, pos.y), x0 = pos.x, y0 = pos.y, z0 = pos.z, struct0 = _onStructure, ship0 = _onShip;
    // On the rope the soldier slides straight down; under a canopy he steers.
    // Milestone 5 littoral layer: the wet tidal surf (down to 0.8 m) slows him to 0.75×, the shallow shelf to 0.45×;
    // chest deep and deeper he swims (no invisible wall: the whole sea is open to him).
    const wl = CONFIG.world.waterLevel, depth0 = wl - ground0;
    const swim0 = !_onStructure && depth0 > SWIM_DEPTH && pos.y < wl + 0.4;
    let wade = swim0 ? SWIM_K : !_onStructure && depth0 > 0.1 ? (depth0 > 0.8 ? 0.45 : 0.75) : 1;
    // M2-3 anatomy: a leg wound limps (mobility), both legs (or a shattered femur) leave him crawling.
    wade *= (this.downed ? 1 : this.mobility) * (this.dragLoad ? 0.45 : 1);
    if (this.crawl && this.grounded) this.stance = 2;
    // Acceleration: the body speeds up, slows down and turns over a few tenths of a second instead of snapping to
    // the commanded velocity (walk → run, stop, about-turn); the human is quicker on his feet than the bots' ease-in.
    {
      const dvx = this.moveX - this.vx, dvz = this.moveZ - this.vz, dv = Math.sqrt(dvx * dvx + dvz * dvz);   // (Math.hypot makes garbage at every call, here for every man at every step)
      if (dv > 1e-4) {
        const speeding = this.moveX * this.moveX + this.moveZ * this.moveZ > this.vx * this.vx + this.vz * this.vz;
        const acc = (this.isPlayer ? (speeding ? 16 : 22) : (speeding ? 6.5 : 9)) * (this.stance === 2 ? 0.6 : 1);
        const k = Math.min(1, acc * dt / dv);
        this.vx += dvx * k; this.vz += dvz * k;
      }
    }
    let nx = this.rappel ? pos.x : pos.x + this.vx * dt * wade, nz = this.rappel ? pos.z : pos.z + this.vz * dt * wade;
    const step = Math.sqrt((nx - pos.x) ** 2 + (nz - pos.z) ** 2);
    if (step > 1e-5 && this.grounded) {
      const h1 = groundAt(terrain, st, nx, nz, pos.y);
      // Refuse terrain cliffs (stairs, ladders and floors are fine; a swimmer climbs out where the bank is low).
      // Under a bridge's end the bank is climbed, slowly: the path grid leads up there onto the road (its cells are the
      // deck's), and men who had swum or fallen off the bridge stood at the foot of the abutment for good.
      if (!_onStructure && (h1 - ground0) / step > 1.25 && !(swim0 && h1 < wl + 0.6)) {
        if (terrain.bridgedAt(nx, nz)) { nx = pos.x + (nx - pos.x) * 0.2; nz = pos.z + (nz - pos.z) * 0.2; }
        else { nx = pos.x; nz = pos.z; }
      }
    }
    this.wading = wade < 1 ? depth0 : 0;
    // Inside a parked aircraft's hold the walls hold the player in: he leaves only down the ramp, off its lip.
    if (this.isPlayer && step > 1e-5 && terrain.deckAt) {
      const d0 = terrain.deckAt(pos.x, pos.z);
      if (d0 && !d0.ship && d0.group !== undefined && pos.y > d0.y0 - 0.5) {
        // (blocked: slide along the wall)
        if (!inHold(terrain, d0, nx, nz)) { if (inHold(terrain, d0, nx, pos.z)) nz = pos.z; else if (inHold(terrain, d0, pos.x, nz)) nx = pos.x; else { nx = pos.x; nz = pos.z; } }
      }
    }
    const lim = terrain.seaHalf - 8;
    pos.x = Math.max(-lim, Math.min(lim, nx));
    pos.z = Math.max(-lim, Math.min(lim, nz));
    if (this.stepOver > 0) this.stepOver -= dt;
    if (this.grounded || pos.y - ground0 < 3) physics.pushOut(pos, S.radius, this.stepOver > 0);
    if (st) st.pushOut(pos, S.radius);
    if (SHIPS.sys) SHIPS.sys.pushOut(pos, S.radius, this.swimming);

    // (not moved, not pushed: the ground is the ground of a moment ago)
    let ground = ground0;
    if (pos.x !== x0 || pos.z !== z0 || pos.y !== y0) ground = groundAt(terrain, st, pos.x, pos.z, pos.y); else { _onStructure = struct0; _onShip = ship0; }
    const onShip = _onShip;
    // Deep water: the surface holds him up (a fall into it costs nothing below ~25 m/s).
    const deep = !_onStructure && wl - ground > SWIM_DEPTH;
    if (deep) ground = wl + seaHeight(pos.x, pos.z) - SWIM_SINK;
    let damage = 0;
    if (deep && this.grounded && pos.y < ground) pos.y = Math.min(ground, pos.y + Math.max(0.02, (ground - pos.y) * Math.min(1, dt * 4)));
    else if (!this.grounded || pos.y > ground + 0.35) {
      this.velY -= S.gravity * dt;
      if (this.parachute) this.velY = Math.max(this.velY, -PARACHUTE_FALL);
      if (this.rappel) this.velY = Math.max(this.velY, -RAPPEL_FALL);
      pos.y += this.velY * dt;
      this.grounded = false;
      if (pos.y <= ground) {
        if (this.velY < -(deep ? 25 : SAFE_FALL)) damage = (-this.velY - (deep ? 25 : SAFE_FALL)) * 12;
        pos.y = ground; this.velY = 0; this.grounded = true; this.parachute = false; this.rappel = false;
      }
    } else pos.y = ground;
    // aboard a ship: carried with her between frames (ShipSystem.carry)
    this.ship = onShip && this.grounded && pos.y < ground + 0.4 ? onShip : null;

    // Swimming: face down at the surface (prone height and hit volumes), back on his feet where it shallows.
    const swimming = deep && this.grounded && !this.vehicle;
    if (swimming !== this.swimming) {
      this.swimming = swimming;
      if (swimming) { this._preSwim = this.stance; this.stance = 2; }
      else if (this.stance === 2 && this._preSwim !== 2) this.stance = this._preSwim | 0;
    }
    if (swimming) this.stance = 2;
    this.speed = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    this.walkPhase += this.speed * dt * 2.1;
    if (damage > 0) return damage;
    return 0;   // (a whole number: nothing to box)
  }

  /** Position along the walked transition route at fraction k (0..1), walking pose and heading along it. */
  _walkPath(k, dt) {
    const P = this.transPath, n = P.length / 3;
    let len = 0;
    for (let i = 1; i < n; i++) len += hypot3(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2], P[i * 3 + 2] - P[i * 3 - 1]);
    let d = Math.max(0, Math.min(1, k)) * len;
    for (let i = 1; i < n; i++) {
      const ax = P[i * 3 - 3], ay = P[i * 3 - 2], az = P[i * 3 - 1], bx = P[i * 3], by = P[i * 3 + 1], bz = P[i * 3 + 2];
      const sl = hypot3(bx - ax, by - ay, bz - az);
      if (d <= sl || i === n - 1) {
        const t = sl > 1e-4 ? Math.min(1, d / sl) : 1;
        this.pos.set(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t);
        if (hypot2(bx - ax, bz - az) > 0.05) this.yaw = Math.atan2(bx - ax, bz - az);
        break;
      }
      d -= sl;
    }
    this.speed = this.transDur > 0 ? len / this.transDur : 0;
    this.moveX = this.vx = Math.sin(this.yaw) * this.speed; this.moveZ = this.vz = Math.cos(this.yaw) * this.speed;
    this.walkPhase += this.speed * dt * 2.1;
    this.grounded = true; this.velY = 0;
  }

  serialize() {
    const w = this.weapons;
    return {
      p: [this.pos.x, this.pos.y, this.pos.z], yaw: this.yaw, hp: this.health, alive: this.alive, rt: this.respawnTimer,
      k: this.kills, d: this.deaths, w: w.map((s) => [s.ammo, s.reserve === Infinity ? -1 : s.reserve]),
      // (the seat: a pilot saved in flight is back at the controls, not dropped out of the sky)
      v: this.vehicle && this.alive ? [this.vehicle.id, this.seat] : null,
    };
  }

  deserialize(d) {
    this.pos.fromArray(d.p);
    this.yaw = d.yaw; this.health = d.hp; this.alive = d.alive; this.respawnTimer = d.rt;
    this.kills = d.k; this.deaths = d.d;
    this.vehicle = null; this.seat = -1; this.velY = 0; this.grounded = false; this.parachute = false; this.rappel = false; this.transT = 0; this.transOut = false;
    d.w.forEach((a, i) => {
      const ws = this.weapons[i];
      if (!ws) return;
      ws.ammo = a[0]; ws.reserve = a[1] < 0 ? Infinity : a[1]; ws.reloadTimer = 0;
    });
  }
}
