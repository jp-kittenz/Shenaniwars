import { settle } from '../core/shape.ts';
import { suppressionSpread, allyInCone, ammoOf, propArmour, buildingArmour } from '../systems/ballistics.ts';
import { MODULE_AIM, FLANK_AIM, flankAimPoint, moduleAimPoint, canWallBang, capabilityStats } from '../ai/capability.ts';
import { MASK_LOS } from '../systems/physics.js';
const FF_IDS = new Int32Array(96);
import { AA_SHOULDER_SLEW, aaTrack, isAircraft } from '../ai/aa-aim.js';
/** Reused fire options for a round laid on an aircraft (combat._airShot). */
const _airOpts = { air: null };
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { clamp, turnToward, angleDelta, hypot2, hypot3 } from '../core/math.js';
import { NavState } from '../systems/navigation.js';
import { driveGround, flyHeli, flyJet, aircraftGuard, operateMount } from '../ai/vehicle-pilot.js';

const _eye = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _cc = new Float32Array(2);
/** Movement speed multiplier per stance (stand, crouch, prone crawl, kneel: rises into a crouched walk). */
const STANCE_SPEED = [1, 0.55, 0.28, 0.5];
/** Weapon sway multiplier per stance. */
const STANCE_SPREAD = [1, 0.8, 0.62, 0.72];

/**
 * Per-bot actuator. Decisions live in the AI director (src/ai/*.ts):
 * perception and the utility brain write *intent* here at 4–5 Hz (goal,
 * stance, fire mode, weapon preference, vehicle orders), and `update()` turns
 * that intent into motion, aiming, trigger pulls and vehicle controls every
 * frame. Nothing in this class decides what to do.
 */
const FT = new Float32Array(2);

/** Own-side vehicle ids near one soldier (_watchTraffic), no allocation. */
const _traffic = new Int32Array(128);
const _map = new Float32Array(3);

export class AIAgent {
  /**
   * @param {import('../systems/game.js').Game} game
   * @param {import('./soldier.js').Soldier} soldier
   */
  constructor(game, soldier) {
    this.game = game;
    this.s = soldier;
    // Deterministic per-soldier skill (accuracy / reaction).
    this.skill = 0.75 + ((soldier.id * 0.754877666) % 1) * 0.5;
    this.nav = new NavState();
    /** Current action / vehicle mode name (debug, telemetry). */
    this.state = 'patrol';
    this.reset();
    // Fields the movement, driving and flying code keeps on the agent, declared here so that every agent has the same
    // shape (hidden class): added on the fly, ~620 agents had ~70 shapes and every field access in the AI took the slow,
    // generic path. A number field starts as NaN, which every use of it reads as it read the field being absent
    // (comparisons, `|| 0`, arithmetic), and keeps it a plain number field; fields whose absence is tested stay undefined.
    this.duT = NaN; this._plX = NaN; this._plZ = NaN; this._dcT = NaN; this._pl = undefined; this._dcX = NaN;
    this.padVel = undefined; this._dcZ = NaN; this._asT = NaN; this._dcOk = undefined; this.hAlt = undefined; this.stopWhy = undefined;
    this.hvx = undefined; this.hvz = NaN; this.dodgedAt = NaN; this.bridgeWaitSince = NaN; this.hlvx = undefined; this._onGear = undefined;
    this.hlvz = undefined; this.towDrive = undefined; this.hax = NaN; this.towHooked = undefined; this.lastYaw = undefined; this.gBlockT = NaN;
    this.haz = NaN; this.steerOut = NaN; this.depart = undefined; this.whiskerT = NaN; this.formLead = undefined; this._gbCounted = undefined;
    this.gBlockLog = undefined; this.armT = undefined; this.stuckPath = NaN; this.taxiVia = undefined; this.revT = NaN; this.gSideLog = undefined;
    this.rotateT = NaN; this.lineUp = undefined; this.revX = NaN; this.progressYaw = undefined; this.gBlockBy = undefined; this._taxiLine = undefined;
    this.revZ = NaN; this._nap = undefined; this._taxiKey = undefined; this.revLast = NaN; this._taxiIdx = NaN; this.shipPick = NaN;
    this.lastStuckCause = undefined; this.orbits = NaN; this.sepNext = NaN; this.shipT = undefined; this.stuckEvents = NaN; this.sepWith = undefined;
    this.shipPass = NaN; this.stuckAt = NaN; this.detour = undefined; this.jDx = undefined; this.airSepT = NaN; this.jDy = NaN;
    this.jDz = NaN; this.jRollErr = undefined; this.jPitchErr = undefined; this.jdR = NaN; this.jdP = NaN; this.climbOut = undefined;
    this.aaTarget = undefined; this.aaStart = NaN; this.aaVX = NaN; this.aaVY = NaN; this.aaVZ = NaN; this.aaAX = NaN; this.aaAY = NaN; this.aaAZ = NaN;
    this.aaPX = NaN; this.aaPY = NaN; this.aaPZ = NaN; this.aaAcquisitions = 0; this.aaBarrage = 0; this.noRevUntil = NaN; this.revGiveUps = 0;
    this.rampBest = undefined; this.rampT = undefined; this.boardAt = undefined; this._roofT = NaN; this._roof = NaN; this.noChase = NaN; this.capModAt = undefined; this.wingEngT = NaN;
    this.bfmMode = undefined; this.bfmRevAt = NaN; this.bfmSide = 0; this.evadeUntil = NaN; this.evadeYaw = NaN; this.mdef = undefined; this.mdefSeen = NaN; this.cas = undefined; this.casRelease = undefined; this.gateAlt = undefined;
    settle(this, [
      'lastX', 'lastZ', 'driveX', 'driveZ', 'hAlt', 'hvx', 'hlvx', 'hlvz', 'turnRev', 'carrotX', 'carrotZ', 'avoidT', 'avoidYaw', 'progressX',
      'cornerV', 'clearAhead', 'sidestep', 'sideX', 'sideZ', 'flGX', 'flGZ', 'dodgeX', 'dodgeZ', 'dodgeUntil', 'progressZ', 'detourX', 'detourZ',
      'detourUntil', 'scanVel', 'scanPitch', 'scanTargetPitch', 'arriveR', 'nearZ', 'reverseTimer', 'flBadUntil', 'giveUpZ', 'giveUpT', 'stuck',
      'wedgeX', 'wedgeZ', 'wedgeT', 'lastYaw', 'jetZ', 'progressYaw', 'yieldX', 'yieldZ', 'yieldUntil', 'speedCap', 'jetX', 'lastSeenX', 'lastSeenY',
      'lastSeenZ', 'lastSeenTime', 'acquireTime', 'jetPullUntil', 'jDx', 'jRollErr', 'jPitchErr', 'shuffleT', 'taxiZ', 'burstPause', 'jetVX',
      'jetVZ', 'artyX', 'artyY', 'artyZ', 'artyUntil', 'bfmMode', 'jetAlt', 'rampBest', 'rampT', 'artySpread', 'stuckX', 'stuckZ', 'stuckGoalX',
      'stuckGoalZ', 'stuckTotal', 'lofOkUntil', 'reconX', 'reconY', 'reconZ', 'reconUntil', 'lofBlockedAt', 'noLineUntil', 'landYaw', 'gateAlt',
      'heliAlt', 'glideK', 'siegeY', 'siegeUntil', 'capHeldAt', 'taxiX', 'goAround', 'capModAt', 'shipOx', 'shipOz', 'shipOut'
    ], ['glideK', '_rwChk', 'capHeldAt', 'boardInto', 'shipShots', 'whiskerRecover', 'shipOx', 'shipOz', 'shipOut', 'tug']);
  }

  reset() {
    /** @type {any} Soldier or Vehicle */
    this.target = null;
    this.targetVisible = false;
    this.lastSeenX = 0; this.lastSeenY = 0; this.lastSeenZ = 0; this.lastSeenTime = -100;
    this.acquireTime = 0;
    // Infantry intent.
    this.goalX = 0; this.goalZ = 0; this.hasGoal = false; this.sprint = false;
    // Upper floors (src/ai/floors.ts): the building whose upper level the goal is on, and the stair-route state.
    this.upB = -1; this.upK = 1; this.flK = 0;
    this.flMode = 0; this.flB = -1; if (!this.flPts) this.flPts = new Float32Array(64); this.flN = 0; this.flI = 0;
    this.flT = 0; this.flBest = 1e9; this.flFail = 0; this.flGX = 0; this.flGZ = 0; this.flBadB = -1; this.flBadUntil = 0;
    /** 0 = hold fire, 1 = fire at visible target, 2 = suppress last known position */
    this.fireMode = 0;
    /** 0 = automatic choice, 1 = rifle, 2 = launcher */
    this.weaponPref = 0;
    this.burstLeft = 4; this.burstPause = 0;
    // Vehicle crew intent (read by src/ai/vehicle-pilot.js).
    this.driveX = 0; this.driveZ = 0; this.holdVehicle = false;
    this.speedCap = 1e9; this.faceYaw = NaN;
    /** Drive straight at (driveX, driveZ) without pathing (convoy followers with a clear line). */
    this.pursuit = false;
    this.heliLand = false; this.heliTransit = false; this.heliAlt = 42; this.landed = false; this.heliHover = false;
    /** Direction to watch when idle at a fighting position (NaN = none). */
    this.lookYaw = NaN;
    /** Gun / gaze search and scan state (natural sweeping instead of snapping back). */
    this.scanYaw = this.s.yaw; this.scanVel = 0; this.scanPitch = 0;
    this.scanAt = 0; this.scanTarget = this.s.yaw; this.scanTargetPitch = 0;
    /** Jets: 0 loiter over (jetX, jetZ), 1 attack run along (jetVX, jetVZ), 2 intercept the target. */
    this.jetMode = 0; this.jetX = 0; this.jetZ = 0; this.jetVX = 0; this.jetVZ = 1; this.jetAlt = 250; this.jetPullUntil = 0;
    this.jetHold = false; this.landRw = null; this.landPhase = ''; this.landYaw = 0; this.taxiX = 0; this.taxiZ = 0; this.patt = ''; this.asTurn = 0; this.goAround = 0;
    /** Indirect-fire aim point, validity and dispersion (m). */
    this.artyX = 0; this.artyY = 0; this.artyZ = 0; this.artyUntil = 0; this.artySpread = 0;
    /** Endgame siege: point on an exposed enemy HQ to hit with explosives while no enemy is in sight. */
    this.siegeX = 0; this.siegeY = 0; this.siegeZ = 0; this.siegeUntil = 0;
    /** Until then that rocket comes before anything but an enemy close by: he stands still for it (special-ops.js standoff). */
    this.siegeFirst = 0;
    /** Milestone 5 reconnaissance by fire (a suspected position, no target in sight). */
    /** When his route was last planned, and when bending it is next worth trying. */
    this._planT = -1e9; this._shiftT = 0;
    this.reconX = 0; this.reconY = 0; this.reconZ = 0; this.reconUntil = 0;
    // Low-level driving / walking state.
    this.stuck = 0; this.stuckTotal = 0; this.reverseTimer = 0; this.repath = 0; this.progressX = 0; this.progressZ = 0;
    /** Repeated stuck events at one spot, and the detour taken to get out. */
    this.stuckRepeat = 0; this.stuckX = 0; this.stuckZ = 0; this.stuckGoalX = 0; this.stuckGoalZ = 0;
    /** Partial paths followed to their end on the way to the current goal (re-planned from there). */
    this.partialHops = 0;
    this.detourX = 0; this.detourZ = 0; this.detourUntil = 0;
    /** @type {{x:number, z:number}|null} direct walk target (no path planning), set by the boarding logic */
    this.walkTo = null; this.rampK = 0;
    /** Vehicle driving: arrival radius at the final path point, three-point turn state, jam re-routes. */
    this.arriveR = 6; this.turnRev = 0; this.turnSide = 1; this.kTurns = 0; this.jamReroutes = 0; this.carrotX = 0; this.carrotZ = 0; this.carrotBad = false; this.cornerV = 99; this.settled = false; this.settleHolds = 0; this.shuffleT = 0; this.shuffleDir = 1;
    /** Idle looking about: heading it was facing when it stopped, current glance pitch. */
    this.idleYaw = 0; this.glancePitch = 0;
    /** Getting out of a friendly vehicle's way: where to, until when, how often (stats). */
    this.trafficAt = 0; this.dodgeX = 0; this.dodgeZ = 0; this.dodgeUntil = 0; this.dodgeHold = false; this.dodges = 0;
    /** Asked to pull aside for a stuck friendly vehicle: where to, and until when. */
    this.yieldX = 0; this.yieldZ = 0; this.yieldUntil = 0;
    this.penX = 0; this.penZ = 0; this.penT = 0;         // trying to walk and getting nowhere (_climbOut)
    this.nearX = NaN; this.nearZ = 0; this.nearT = 0;                                      // how long a pace away from the goal
    this.wedgeX = 0; this.wedgeZ = 0; this.wedgeT = 0;   // rocking on the spot (vehicle-pilot.js)
    this.bayTry = null;                                  // getting nowhere in a garage bay (vehicle-pilot.js bayExit)
    /** Line of fire: checked until, consecutive blocked bursts, last aimed shot found blocked, no line from here until. */
    this.lofOkUntil = 0; this.lofBlocked = 0; this.lofBlockedAt = -1e3; this.noLineUntil = 0;
    /** What the soldier knows about its target: 0 none, 1 suspected (heard/cued), 2 reported by others, 3 own last sighting, 4 in sight. */
    this.know = 0;
    /** Obstacle avoidance (src/ai/vehicle-pilot.js): chosen heading, clear distance on it, boxed-in escape. */
    this.avoidT = 0; this.avoidYaw = 0; this.clearAhead = 99; this.boxedIn = false; this.escapeSide = 1; this.reverseSteer = 1;
    this.moveStuck = 0; this.lastX = 0; this.lastZ = 0; this.sidestep = 0; this.sideX = 0; this.sideZ = 0;
    /**
     * Organic walking: the heading he is walking (turns at a human rate), a personal stride (±8 % walking speed),
     * weave (slow left-right wander) and amble (how slowly he strolls when nothing is going on); the eased
     * tactical pace; arrival hysteresis and the look-ahead node cache.
     */
    {
      const h = (k) => ((this.s.id * k) % 1 + 1) % 1;
      this.headYaw = NaN; this.stride = 0.92 + h(0.6180339887) * 0.16; this.weaveA = 0.05 + h(0.4142135) * 0.09;
      this.weaveF = 0.25 + h(0.7320508) * 0.3; this.amble = h(0.2360679) * 0.14; this.pace = 1;
    }
    this.atGoal = false; this._gpx = NaN; this._gpz = NaN; this._gvx = 0; this._gvz = 0; this._laK = 0; this._laLen = -1; this._laX0 = NaN; this._laT = 0;
    /**
     * Walking progress toward the current goal: best distance so far, when it last improved, the recovery
     * step reached (0 none, 1 re-planned, 2 detoured, 3 gave up) and the goal given up on (with when).
     * Status for the debug overlay: 'moving' | 'replanning' | 'detour' | 'unreachable' | 'idle'.
     */
    this.progGX = NaN; this.progGZ = 0; this.progBest = 1e9; this.progT = 0; this.recover = 0;
    this.giveUpX = NaN; this.giveUpZ = 0; this.giveUpT = -1e3;
    this.navStatus = 'idle';
    this.nav.clear();
    this.nav.vehicle = false;
  }

  /** World-space point to shoot at. @param {THREE.Vector3} out */
  aimPoint(out) {
    const t = this.target;
    if (this.fireMode === 2 || !t) return out.set(this.lastSeenX, this.lastSeenY + 1.1, this.lastSeenZ);
    // MM1 module hunting (0.65 ≤ ρ < 1.05): running gear, rear deck or optics instead of the plate (ai/capability.ts).
    if (t.kind === 'vehicle' && MODULE_AIM[this.s.id] && !t.isAircraft) { moduleAimPoint(t, this.s.pos.x, this.s.pos.z, _map); return out.set(_map[0], _map[1], _map[2]); }
    if (t.kind === 'vehicle' && FLANK_AIM[this.s.id] && !t.isAircraft && this.s.weapon === this.s.launcher) { flankAimPoint(t, FLANK_AIM[this.s.id] === 2, _map); return out.set(_map[0], _map[1], _map[2]); }
    const h = t.kind === 'vehicle' ? 0.2 : t.stance === 2 ? 0.3 : t.stance === 1 || t.stance === 3 ? 0.85 : 1.15;
    return out.set(t.pos.x, t.pos.y + h, t.pos.z);
  }

  _distTo(x, z) { return hypot2(x - this.s.pos.x, z - this.s.pos.z); }

  // --- Per-frame execution ----------------------------------------------------------

  /** @param {number} dt */
  update(dt) {
    const s = this.s;
    if (!s.alive) return;
    const v = s.vehicle;
    if (v) {
      s.moveX = s.moveZ = 0;
      s.sprinting = false;
      s.alert = true;
      s.stance = 0;
      // (a ship's dock vehicle is driven by her dock routine: naval/dock-ops.js)
      if (s.seat === 0 && !v.def.static && !v.dockDrive) {
        if (v.def.kind === 'heli') { flyHeli(this, v, dt); aircraftGuard(this, v, dt); }
        else if (v.def.kind === 'jet') { flyJet(this, v, dt); aircraftGuard(this, v, dt); }
        else driveGround(this, v, dt);
      }
      const armed = v.mountList(s.seat).length > 0;
      if (armed) operateMount(this, v, dt);
      s.yaw = armed ? v.aimYaw[s.seat] : v.yaw;
      return;
    }
    // Downed (incapacitated, waiting for a drag / a medic): no movement, no fire. Prisoners walk where they are
    // taken, unarmed.
    if (s.downed) { s.moveX = s.moveZ = 0; s.sprinting = false; s.stance = 2; return; }
    this._move(dt);
    if (s.pow) { s.alert = false; s.sprinting = false; return; }
    this._aimAndFire(dt);
  }

  /**
   * A friendly vehicle bearing down on this soldier (moving, heading at him, within ~18 m): step off its path
   * to the side it is not turning to. Checked a few times a second; cheap (vehicle list only).
   */
  _watchTraffic() {
    const s = this.s, g = this.game;
    if (g.time < this.trafficAt) return;
    this.trafficAt = g.time + 0.4 + (s.id % 5) * 0.03;
    // Own side's vehicles within 45 m, from the AI's per-side grid (MM1: not the whole vehicle list per soldier).
    const ai = g.ai, TG = ai && ai.teamGrids, S = g.soldiers.length;
    let n = 0;
    if (TG && (s.team === 0 || s.team === 1)) n = TG[s.team].queryRadius(s.pos.x, s.pos.z, 45, _traffic, S, 0x7fffffff);
    else { const L = g.vehicles.list; for (let i = 0; i < L.length && n < _traffic.length; i++) _traffic[n++] = S + i; }
    for (let j = 0; j < n; j++) {
      const v = g.vehicles.list[_traffic[j] - S];
      if (!v.alive || v.def.kind !== 'ground' || v.def.static || v.team !== s.team || Math.abs(v.speed) < 2.5) continue;
      const dx = s.pos.x - v.pos.x, dz = s.pos.z - v.pos.z;
      // Cheap reject before the heading: out of reach of the swept box in any direction.
      const reach = v.def.half[2] + 6 + Math.abs(v.speed) * 1.2 + v.def.half[0] + 1.6;
      if (dx * dx + dz * dz > reach * reach) continue;
      const dir = v.speed > 0 ? 1 : -1, fx = Math.sin(v.yaw) * dir, fz = Math.cos(v.yaw) * dir;
      const along = dx * fx + dz * fz;
      if (along < v.def.half[2] || along > v.def.half[2] + 6 + Math.abs(v.speed) * 1.2) continue;
      const lat = dx * fz - dz * fx;
      if (Math.abs(lat) > v.def.half[0] + 1.6) continue;
      const side = lat >= 0 ? 1 : -1, off = v.def.half[0] + 3;
      const x = s.pos.x + fz * side * (off - Math.abs(lat)) + fx * 1.5, z = s.pos.z - fx * side * (off - Math.abs(lat)) + fz * 1.5;
      if (g.nav.blocked(x, z)) continue;
      this.dodgeX = x; this.dodgeZ = z; this.dodgeUntil = g.time + 1.8; this.dodgeHold = false; this.dodges++;
      // Look at it, too.
      this.scanTarget = Math.atan2(-dx, -dz); this.scanAt = g.time + 2;
      return;
    }
  }

  _move(dt) {
    const s = this.s, g = this.game, nav = this.nav;
    let mx = 0, mz = 0;
    const stance = s.stance | 0;
    if (!this.walkTo) this._watchTraffic();
    // Clear of a rolling aircraft's wing line: wait there for it to pass (walking on would take him back across it).
    if (!this.walkTo && this.dodgeHold && this.dodgeUntil > g.time && this._distTo(this.dodgeX, this.dodgeZ) <= 0.6) { s.moveX = 0; s.moveZ = 0; s.sprinting = false; return; }
    if (!this.walkTo && this.dodgeUntil > g.time && this._distTo(this.dodgeX, this.dodgeZ) > 0.6) {
      const dx = this.dodgeX - s.pos.x, dz = this.dodgeZ - s.pos.z, len = hypot2(dx, dz) || 1;
      const speed = CONFIG.soldier.walkSpeed * 1.3;
      s.moveX = (dx / len) * speed; s.moveZ = (dz / len) * speed; s.sprinting = false;
      return;
    }
    // Walking a short fixed route on his own feet with no path planning (up an aircraft's ramp and along its hold
    // to his seat: the planning grid has the parked airframe as an obstacle).
    if (this.walkTo) {
      const W = this.walkTo, dx = W.x - s.pos.x, dz = W.z - s.pos.z, len = hypot2(dx, dz);
      const speed = CONFIG.soldier.walkSpeed * 0.85;
      s.moveX = len > 0.12 ? (dx / len) * speed : 0; s.moveZ = len > 0.12 ? (dz / len) * speed : 0; s.sprinting = false;
      this.navStatus = 'boarding up the ramp';
      return;
    }
    // Upper floors: on the stairs / upstairs the soldier walks the stair route directly; on the ground with a goal
    // upstairs, the ground grid takes the soldier to the foot of the stairs first.
    let gx = this.goalX, gz = this.goalZ;
    if (this.siegeFirst > g.time && this._rocketFirst()) { this.hasGoal = false; s.stance = 1; }
    if (this.hasGoal && g.floors) {
      const fm = g.floors.steer(this, FT);
      if (fm === 1) {
        const dx = FT[0] - s.pos.x, dz = FT[1] - s.pos.z, len = hypot2(dx, dz);
        const speed = CONFIG.soldier.walkSpeed * Math.max(0.6, STANCE_SPEED[stance]);
        if (len > 0.25) { mx = (dx / len) * speed; mz = (dz / len) * speed; }
        this.navStatus = this.flMode === 3 ? 'stairs down' : 'stairs / upstairs';
        s.moveX = mx; s.moveZ = mz; s.sprinting = false;
        this._pen(mx, mz, dt);
        s.alert = this.target !== null || this.fireMode !== 0 || stance !== 0;
        return;
      }
      if (fm === 2) { gx = FT[0]; gz = FT[1]; }
    }
    // Watchtower decks: a goal on a platform is reached by its ladder — the path goes to the ladder's foot, then he
    // walks straight up the ladder onto the deck (structures.js platforms).
    if (this.hasGoal && g.structures && g.structures.phash) {
      // (the lookup is cached per goal)
      if (this._plX !== gx || this._plZ !== gz) { this._plX = gx; this._plZ = gz; this._pl = g.structures.platformAt(gx, gz); }
      const pl = this._pl;
      if (pl && s.pos.y < pl.y - 0.8) {
        const df = hypot2(pl.fx - s.pos.x, pl.fz - s.pos.z);
        const onLadder = s.pos.y > pl.fy + 0.3 && hypot2(pl.topX - s.pos.x, pl.topZ - s.pos.z) < 3.2;
        if (df < 1.3 || onLadder) {
          const dx = pl.topX - s.pos.x, dz = pl.topZ - s.pos.z, len = hypot2(dx, dz) || 1, sp = CONFIG.soldier.walkSpeed * 0.6;
          s.moveX = (dx / len) * sp; s.moveZ = (dz / len) * sp; s.sprinting = false;
          this.navStatus = 'climbing the ladder';
          return;
        }
        gx = pl.fx; gz = pl.fz;
      }
    }
    if (this.hasGoal) {
      // A goal given up on in the last 30 s (unreachable from here): stay put at the closest point reached
      // instead of grinding against the same wall again.
      if (g.time - this.giveUpT < 30 && hypot2(gx - this.giveUpX, gz - this.giveUpZ) < 4) {
        this.navStatus = 'unreachable';
        s.moveX = s.moveZ = 0; s.sprinting = false;
        s.alert = this.target !== null || this.fireMode !== 0 || stance !== 0;
        return;
      }
      this.repath -= dt;
      const direct = this._distTo(gx, gz);
      const stale = (hypot2(nav.tx - gx, nav.tz - gz) > 3.5 || nav.vehicle) && !this._shiftRoute(gx, gz, direct);
      // (one hop of a long route: the next hop is asked for 45 m before this one ends, so the walk never stops)
      const hopEnd = nav.hop && !nav.done && nav.len > 0 && hypot2(nav.path[nav.len * 2 - 2] - s.pos.x, nav.path[nav.len * 2 - 1] - s.pos.z) < 45;
      if ((stale || (nav.done && direct > 6) || hopEnd) && !nav.pending && this.repath <= 0) {
        nav.team = s.team; // (its side's minefields cost extra on the route)
        nav.quiet = !!(s.squad && s.squad.quiet); // (not to be seen on the way: special-ops)
        if (g.learning) g.learning.pathFlags(s, gx, gz, nav); // learned danger / opportunity memory per sector
        g.nav.request(nav, s.pos.x, s.pos.z, gx, gz, false);
        this._planT = g.time;
        // Deterministic jitter keeps repaths from synchronising across bots.
        this.repath = 0.7 + ((s.id * 0.37 + g.time) % 1) * 0.5;
      }
      // Without a path, only a goal a few metres away is walked to directly (positions hugging a wall).
      let tx = gx, tz = gz, have = direct < 6 && direct > 0.5, final = true;
      // The goal moved (a formation slot following the leader, a re-picked position): keep walking the current
      // route while the new one is planned, or straight at the goal when the way is clear. Stopping dead until the
      // new path arrived made soldiers walk, stop, walk, stop.
      const keepOld = stale && !nav.done && nav.len > 0 && hypot2(nav.tx - gx, nav.tz - gz) < 40;
      if (!nav.done && (!stale || keepOld)) {
        this._followPath(nav);
        if (!nav.done) {
          const k = this._lookAhead(nav);
          tx = nav.path[k * 2]; tz = nav.path[k * 2 + 1]; final = k >= nav.len - 1;
          have = true;
        }
        if (keepOld && direct < 25 && this._directOk(gx, gz)) { tx = gx; tz = gz; final = true; }
      } else if (!have && direct > 0.5 && this._directOk(gx, gz)) have = true;
      // (still waiting for the route: keep going the way he was going rather than stopping dead)
      if (!have && nav.pending && s.speed > 0.8 && direct > 3) { tx = s.pos.x + s.vx; tz = s.pos.z + s.vz; have = true; final = false; }
      if (this.detourUntil > g.time) { tx = this.detourX; tz = this.detourZ; have = true; final = false; if (this._distTo(tx, tz) < 1.2) this.detourUntil = 0; }
      // Arrival with hysteresis: once at the goal he stays put until it is clearly elsewhere (a formation slot that
      // creeps along with the leader no longer makes him walk, stop, walk, stop).
      if (direct < 0.6) this.atGoal = true; else if (direct > 1.8) this.atGoal = false;
      // (a goal just behind a wall, a post another man stands on: two paces away for 6 s is there, until he is given
      // another one)
      this.nearT = direct < 2.4 && !this.atGoal ? this.nearT + dt : 0;
      if (this.nearT > 6) { this.nearX = gx; this.nearZ = gz; }
      const settled = direct < 3 && hypot2(gx - this.nearX, gz - this.nearZ) < 1;
      if (settled) this.atGoal = true;
      // The goal's own velocity (a formation slot moving with the leader): arrived at a moving slot he walks along
      // with it at its pace instead of stopping and catching up again.
      if (dt > 0 && !Number.isNaN(this._gpx)) {
        const jx = gx - this._gpx, jz = gz - this._gpz, k = Math.min(1, dt * 2.5);
        if (jx * jx + jz * jz > 9) { this._gvx = 0; this._gvz = 0; } // (re-picked, not moving)
        else { this._gvx += (jx / dt - this._gvx) * k; this._gvz += (jz / dt - this._gvz) * k; }
      }
      this._gpx = gx; this._gpz = gz;
      const gsp = hypot2(this._gvx, this._gvz), follow = this.atGoal && gsp > 0.35 && direct < 1.8;
      if (this.atGoal && have && (direct < 1.8 || settled) && !follow && this.detourUntil <= g.time) have = false;
      if (follow && this.detourUntil <= g.time) { tx = gx + this._gvx * 0.8; tz = gz + this._gvz * 0.8; have = true; final = false; }
      this._progress(direct, gx, gz);
      // (why a soldier with a goal is standing still: debug / telemetry)
      this.stopWhy = have ? (this.recover >= 3 ? 'gaveup' : '') : nav.pending ? 'pathPending' : direct <= 1.8 ? 'atGoal' : nav.done ? 'noPath' : 'stale';
      if (have && this.recover < 3) {
        const sprint = this.sprint && stance === 0;
        // Milestone 4: a pace multiplier (prisoners under escort 0.55×, rescued prisoners 0.65×, litter bearers);
        // the tactical pace (stalking ... jogging, _paceFor) and his own stride, eased so the speed changes organically.
        this.pace += ((sprint ? 1 : this._paceFor(stance)) - this.pace) * Math.min(1, dt * 1.8);
        let speed = (sprint ? CONFIG.soldier.sprintSpeed : CONFIG.soldier.walkSpeed * this.pace * this.stride) * STANCE_SPEED[stance] * (s.paceMul || 1);
        // Easing into the goal over the last few metres (a slot moving with the leader: he matches its pace).
        if (final) speed = Math.max(speed * clamp(direct / 2.6, 0.32, 1), Math.min(speed, gsp * 1.1));
        if (follow) speed = Math.min(speed, gsp + direct * 0.5);
        speed = this._steer(tx, tz, speed, sprint, dt);
        mx = Math.sin(this.headYaw) * speed; mz = Math.cos(this.headYaw) * speed;
        // Bumping into something (a comrade, a crate): shuffle sideways briefly.
        this.moveStuck += dt;
        if (this.moveStuck > 1.1) {
          if (hypot2(s.pos.x - this.lastX, s.pos.z - this.lastZ) < 0.6 * STANCE_SPEED[stance]) {
            this.sidestep = 0.6;
            const side = (s.id + (g.time | 0)) & 1 ? 1 : -1;
            this.sideX = -mz * side; this.sideZ = mx * side;
          }
          this.moveStuck = 0; this.lastX = s.pos.x; this.lastZ = s.pos.z;
        }
      }
    } else this.navStatus = 'idle';
    if (this.sidestep > 0) { this.sidestep -= dt; mx = this.sideX; mz = this.sideZ; }
    s.moveX = mx; s.moveZ = mz;
    // Last resort: 40 s of trying to walk without getting 3 m away (over the quay wall from the water, a corner no path
    // knows about): he climbs out to the nearest open ground. Counted (navStats.climbedOut); the soak test prints it.
    this._pen(mx, mz, dt);
    s.sprinting = this.sprint && stance === 0 && this.fireMode === 0;
    s.alert = this.target !== null || this.fireMode !== 0 || stance !== 0;
  }

  _pen(mx, mz, dt) {
    const s = this.s;
    if (hypot2(s.pos.x - this.penX, s.pos.z - this.penZ) > 3 || !this.hasGoal || this.atGoal) { this.penX = s.pos.x; this.penZ = s.pos.z; this.penT = 0; }
    else if (mx * mx + mz * mz > 0.25 && (this.penT += dt) > 40) { this.penT = 0; this._climbOut(); }
  }

  /** Nothing solid within arm's reach of a man standing at (x, z). */
  _roomAt(x, z) {
    const P = this.game.physics, y = this.game.map.terrain.height(x, z);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      if (P.castRay(x, y + 0.9, z, Math.sin(a), 0, Math.cos(a), 0.7, MASK_LOS).hit || P.castRay(x, y + 1.6, z, Math.sin(a), 0, Math.cos(a), 0.7, MASK_LOS).hit) return false;
    }
    return true;
  }

  /** A walk of a few seconds straight to the nearest open ground, up and over what is in the way. */
  _climbOut() {
    const g = this.game, s = this.s, N = g.nav, T = g.map.terrain, P = this.nav.path, k = this.nav.idx;
    if (s.transT > 0 || s.ship || s.vehicle) return;
    let x = NaN, z = NaN;
    if (k < this.nav.len && this._distTo(P[k * 2], P[k * 2 + 1]) < 8 && !N.blocked(P[k * 2], P[k * 2 + 1])) { x = P[k * 2]; z = P[k * 2 + 1]; }
    else { const c = N.nearestFree(s.pos.x, s.pos.z, false, 7); if (c >= 0) { x = N.cx(c % N.n); z = N.cx((c / N.n) | 0); } }
    // (the map calls the ground under him open: he is wedged between two trunks it has no room for. A few paces on, then,
    // the way he was going if he can, wherever there is elbow room)
    if (!(this._distTo(x, z) > 0.8)) {
      const way = this.headYaw; x = NaN;
      for (let i = 0; i < 24 && Number.isNaN(x); i++) {
        const r = 2.5 + (i >> 3) * 1.2, a = way + ((i & 7) + 1 >> 1) * ((i & 1) ? 1 : -1) * Math.PI / 4, cx = s.pos.x + Math.sin(a) * r, cz = s.pos.z + Math.cos(a) * r;
        if (!N.blocked(cx, cz) && this._roomAt(cx, cz)) { x = cx; z = cz; }
      }
    }
    const d = this._distTo(x, z);
    if (!(d > 0.8 && d < 15)) return;
    // (onto dry or shallow ground only, never down to the sea bed)
    if (T.baseHeight(x, z) < CONFIG.world.waterLevel - 1) return;
    const y = T.baseHeight(x, z), top = Math.max(y, s.pos.y) + 0.35;
    s.transPath = [s.pos.x, s.pos.y, s.pos.z, s.pos.x + (x - s.pos.x) * 0.4, top, s.pos.z + (z - s.pos.z) * 0.4, x, y, z];
    s.transDur = s.transT = d / 1.8 + Math.abs(y - s.pos.y) / 0.9; s.transOut = true; s.transWait = 0;
    this.nav.len = 0; this.repath = 0; this.recover = 0;
    const st = g.navStats || (g.navStats = { stalls: 0, replans: 0, detours: 0, giveUps: 0, recovered: 0 });
    st.climbedOut = (st.climbedOut || 0) + 1;
  }

  /**
   * The goal has moved a few metres (a formation slot behind a walking leader, a post picked again): the route he has is bent
   * to it instead of asking for a new one, which slots used to do about once a second for every man. With a clear line he
   * simply steers for it; else the end of the route is moved, or one leg added, where that leg is clear to walk. A goal that
   * cannot be had that way is asked for, but after a short move no sooner than 3 s after the last time. Every 12 s a route
   * walked this way is planned afresh. True: the route stands as it is now.
   */
  _shiftRoute(gx, gz, direct) {
    const nav = this.nav, g = this.game, s = this.s, P = nav.path;
    if (nav.vehicle || nav.pending || this.recover > 0) return false;
    const st = g.ai && g.ai.st; if (st && st.action[s.id] === 9) return false; // (boarding keeps its own rules)
    const moved = hypot2(nav.tx - gx, nav.tz - gz);
    if (moved > 12 && direct > 25) return false;
    if (direct < 25 && this._directOk(gx, gz)) {
      P[0] = gx; P[1] = gz; nav.len = 1; nav.idx = 0; nav.tx = gx; nav.tz = gz; nav.hop = false; nav.partial = false; nav.failed = false;
      return true;
    }
    if (moved > 12 || nav.done || nav.len === 0) return false;
    if (g.time < this._shiftT) return true;
    this._shiftT = g.time + 0.4;
    // (one hop of a long route: its end is not the goal, and the next hop is asked for with the goal as it is then)
    if (nav.hop) { nav.tx = gx; nav.tz = gz; return true; }
    const k = nav.len - 1, ex = P[k * 2], ez = P[k * 2 + 1];
    if (g.time - this._planT < 12 && !nav.partial && hypot2(ex - nav.tx, ez - nav.tz) < 2.5) {
      if (k > nav.idx && g.nav.lineClear(P[k * 2 - 2], P[k * 2 - 1], gx, gz, false)) { P[k * 2] = gx; P[k * 2 + 1] = gz; nav.tx = gx; nav.tz = gz; return true; }
      if ((k + 2) * 2 <= P.length && g.nav.lineClear(ex, ez, gx, gz, false)) { P[k * 2 + 2] = gx; P[k * 2 + 3] = gz; nav.len++; nav.tx = gx; nav.tz = gz; return true; }
    }
    return g.time - this._planT < 3;
  }

  /**
   * Path following: past the nodes reached (1.6 m) or already passed along the next leg (pushed wide by the crowd,
   * a wide turn) without ever turning back for them.
   */
  _followPath(nav) {
    const s = this.s, P = nav.path;
    while (nav.idx < nav.len) {
      const nx = P[nav.idx * 2], nz = P[nav.idx * 2 + 1], dx = nx - s.pos.x, dz = nz - s.pos.z, d2 = dx * dx + dz * dz;
      if (d2 < 1.6 * 1.6) { nav.idx++; continue; }
      if (nav.idx + 1 < nav.len && d2 < 25) {
        const lx = P[nav.idx * 2 + 2] - nx, lz = P[nav.idx * 2 + 3] - nz;
        // (the first point can be the way round the end of the wall he stands at: not skipped while the wall is between)
        if ((s.pos.x - nx) * lx + (s.pos.z - nz) * lz > 0 && (nav.idx > 0 || this.game.nav.lineClear(s.pos.x, s.pos.z, P[nav.idx * 2 + 2], P[nav.idx * 2 + 3], false))) { nav.idx++; continue; }
      }
      break;
    }
  }

  /**
   * Look-ahead (string pulling): the furthest of the next two nodes he can walk to in a straight line, checked a
   * few times a second, so routes are cut across instead of walked node by node in straight legs and sharp turns.
   */
  _lookAhead(nav) {
    const s = this.s, g = this.game, P = nav.path;
    if (this._laLen !== nav.len || this._laX0 !== P[0] || this._laK < nav.idx || this._laK >= nav.len) { this._laK = nav.idx; this._laLen = nav.len; this._laX0 = P[0]; this._laT = 0; }
    if (g.time >= this._laT) {
      this._laT = g.time + 0.4 + (s.id % 7) * 0.03;
      this._laK = nav.idx;
      for (let j = Math.min(nav.len - 1, nav.idx + 2); j > nav.idx; j--) {
        const x = P[j * 2], z = P[j * 2 + 1];
        if ((x - s.pos.x) ** 2 + (z - s.pos.z) ** 2 < 35 * 35 && g.nav.lineClear(s.pos.x, s.pos.z, x, z, false)) { this._laK = j; break; }
      }
    }
    return this._laK;
  }

  /**
   * Steering: the heading turns toward the target at a human rate (quicker walking than sprinting) with a slow
   * personal weave, so walks curve instead of running in lines and snapping round corners. A target far behind
   * him: he slows and pivots rather than looping. Returns the speed to use.
   */
  _steer(tx, tz, speed, sprint, dt) {
    const s = this.s, g = this.game;
    let want = Math.atan2(tx - s.pos.x, tz - s.pos.z);
    const far = (tx - s.pos.x) ** 2 + (tz - s.pos.z) ** 2 > 16;
    if (far && this.fireMode === 0) want += Math.sin(g.time * this.weaveF + s.id * 1.7) * this.weaveA;
    if (Number.isNaN(this.headYaw) || s.speed < 0.25) this.headYaw = want; // starting off: set out the right way
    const d = angleDelta(this.headYaw, want), rate = (sprint ? 2.4 : 3.8) * dt;
    this.headYaw += d > rate ? rate : d < -rate ? -rate : d;
    const ad = Math.abs(d);
    return ad > 1.2 ? speed * Math.max(0.3, 1 - (ad - 1.2) * 0.9) : speed;
  }

  /**
   * Tactical pace (× walking speed) from what he is doing: strolling about calm, stalking toward a noise,
   * creeping in an ambush or a flank (slower = harder to spot, intel.ts concealment), the normal patrol walk,
   * hurrying to rejoin or to resupply.
   */
  _paceFor(stance) {
    const g = this.game, s = this.s, st = g.ai && g.ai.st;
    if (!st) return 1;
    const o = s.id, act = st.action[o], sup = st.suppression[o];
    const contact = this.target !== null && g.time - this.lastSeenTime < 20;
    if (sup > 0.3) return 1.15;
    switch (act) {
      case 10: return 0.62;                         // INVESTIGATE: stalking toward it
      case 11: case 6: case 12: return contact ? 0.85 : 0.58; // AMBUSH / FLANK / SCREEN: creeping
      case 14: case 8: case 9: return 1.2;          // REGROUP / RESUPPLY / BOARD: hurrying
      case 7: case 4: return 1.25;                  // RETREAT / TAKE_COVER
      case 0: case 13: return contact ? 0.9 : 0.72 + this.amble; // PATROL / HOLD: strolling
      default: return contact ? 0.92 : 1;
    }
  }

  /** A straight walk to (x, z) is clear (nav grid line check, cached for 0.3 s). */
  _directOk(x, z) {
    const g = this.game, s = this.s;
    if (g.time < this._dcT && hypot2(x - this._dcX, z - this._dcZ) < 2) return this._dcOk;
    this._dcT = g.time + 0.3; this._dcX = x; this._dcZ = z;
    this._dcOk = hypot2(x - s.pos.x, z - s.pos.z) < 60 && g.nav.lineClear(s.pos.x, s.pos.z, x, z, false);
    return this._dcOk;
  }

  /**
   * Progress watchdog toward the current goal. No metre gained in 5 s while trying to walk:
   * 1) re-plan from here, 2) step out to a clear point to the side and re-plan, 3) give up: the goal is
   * unreachable from here (the soldier holds where he is and the goal is refused for 30 s, so the tactical
   * layer picks something else). Each step happens once per goal; a new goal starts clean.
   */
  _progress(direct, gx, gz) {
    const g = this.game, s = this.s, nav = this.nav, st = g.navStats || (g.navStats = { stalls: 0, replans: 0, detours: 0, giveUps: 0, recovered: 0 });
    if (Number.isNaN(this.progGX) || hypot2(gx - this.progGX, gz - this.progGZ) > 3) {
      this.progGX = gx; this.progGZ = gz; this.progBest = direct; this.progT = g.time; this.recover = 0;
      this.navStatus = 'moving';
      return;
    }
    if (direct < this.progBest - 1 || direct < 1.5) {
      if (this.recover > 0 && this.recover < 3) st.recovered++;
      this.progBest = Math.min(this.progBest, direct); this.progT = g.time;
      if (this.recover < 3) { this.recover = 0; this.navStatus = 'moving'; }
      return;
    }
    // Waiting on purpose (holding still, path being searched) is not a stall.
    if (nav.pending || g.time - this.progT < 5) return;
    this.progT = g.time;
    if (this.recover === 0) {
      st.stalls++; st.replans++;
      this.recover = 1; this.navStatus = 'replanning';
      nav.len = 0; this.repath = 0;
      s.stepOver = 4; // (penned in by felled logs: over them)
    } else if (this.recover === 1) {
      st.detours++;
      this.recover = 2; this.navStatus = 'detour';
      // A clear point 4-7 m off to either side of the line to the goal, reachable in a straight line.
      const yaw = Math.atan2(gx - s.pos.x, gz - s.pos.z), side = s.id & 1 ? 1 : -1;
      for (let k = 0; k < 8; k++) {
        const a = yaw + (k & 1 ? -side : side) * (1.2 + (k >> 1) * 0.35), r = 4 + (k >> 1);
        const x = s.pos.x + Math.sin(a) * r, z = s.pos.z + Math.cos(a) * r;
        if (!g.nav.blocked(x, z) && g.nav.lineClear(s.pos.x, s.pos.z, x, z, false)) { this.detourX = x; this.detourZ = z; this.detourUntil = g.time + 3; break; }
      }
      nav.len = 0; this.repath = 1.5;
    } else if (this.recover === 2) {
      st.giveUps++;
      this.recover = 3; this.navStatus = 'unreachable';
      this.giveUpX = gx; this.giveUpZ = gz; this.giveUpT = g.time;
    }
  }

  /**
   * Line-of-fire check at the start of each burst (one ray): aimed fire needs a clear line to the target
   * (perception's "visible" can be a fraction of a second old); suppressive fire needs at least the first
   * 12 m clear (otherwise the rounds go into the wall in front of the shooter). Three blocked bursts in a
   * row mark the position as useless for 8 s: the soldier stops firing from here and moves (perception-utility).
   */
  /**
   * Friendly-fire gate (Milestone 5): is an ally inside a 3° cone along the aim, short of the target? Uses the AI
   * spatial grid (cells along the line), no allocation.
   */
  _allyInLine(dir, dist) {
    const g = this.game, s = this.s, ai = g.ai;
    if (!ai || !ai.grid || s.vehicle) return false;
    const reach = Math.min(dist - 1.5, 120);
    if (reach < 2) return false;
    const mx = _eye.x + dir.x * reach * 0.5, mz = _eye.z + dir.z * reach * 0.5;
    const n = ai.grid.queryRadius(mx, mz, reach * 0.5 + 2, FF_IDS, 0, g.soldiers.length);
    return allyInCone(_eye.x, _eye.y, _eye.z, dir.x, dir.y, dir.z, reach, FF_IDS, n, g.soldiers, s.id, s.team);
  }

  _lineOfFire(dx, dy, dz, dist) {
    const g = this.game, s = this.s;
    if (s.vehicle || g.time < this.lofOkUntil) return true;
    const k = this.fireMode === 2 ? Math.min(1, 12 / Math.max(1, dist)) : 0.97;
    const clear = g.physics.losClear(_eye.x, _eye.y, _eye.z, _eye.x + dx * k, _eye.y + dy * k, _eye.z + dz * k);
    const st = g.fireStats || (g.fireStats = { checks: 0, blocked: 0, aimedBlocked: 0, suppressBlocked: 0, gaveUp: 0 });
    st.checks++;
    if (clear) { this.lofBlocked = 0; this.lofOkUntil = g.time + 0.5; return true; }
    // MM1 wall-bang (ai/capability.ts): the first obstacle is one this round perforates (fence, tent, crate, sheet
    // steel at close range): fire through it instead of holding the burst.
    {
      const L = hypot3(dx, dy, dz) * k || 1, w = s.weapon && s.weapon.def;
      const hit = w ? g.physics.castRay(_eye.x, _eye.y, _eye.z, dx * k / L, dy * k / L, dz * k / L, L, MASK_LOS) : null;
      if (hit && hit.hit && hit.target && (hit.target.kind === 'prop' || hit.target.kind === 'building')) {
        const ref = hit.target.ref, packed = hit.target.kind === 'prop' ? propArmour(ref.type) : buildingArmour(ref.type);
        const cosT = Math.abs((dx * hit.nx + dy * hit.ny + dz * hit.nz) * k / L);
        if (canWallBang(packed, w.id, hit.toi, cosT)) { capabilityStats.wallBangs++; this.lofBlocked = 0; this.lofOkUntil = g.time + 0.5; return true; }
      }
    }
    st.blocked++;
    if (this.fireMode === 2) st.suppressBlocked++; else { st.aimedBlocked++; this.lofBlockedAt = g.time; this.targetVisible = false; }
    if (++this.lofBlocked >= 3) { this.noLineUntil = g.time + 8; this.lofBlocked = 0; st.gaveUp++; }
    return false;
  }

  /**
   * Something worth a look near an idle soldier, as a bearing (NaN if nothing): a friendly vehicle driving
   * past within 35 m, else an own-side soldier firing within 40 m. Checked only when a glance is due.
   */
  _activityYaw() {
    const s = this.s, g = this.game;
    let best = NaN, bd = 35 * 35;
    for (let i = 0, vs = g.vehicles.list; i < vs.length; i++) { const v = vs[i];
      if (!v.alive || Math.abs(v.speed) < 3 || v.def.kind !== 'ground') continue;
      const dx = v.pos.x - s.pos.x, dz = v.pos.z - s.pos.z, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = Math.atan2(dx, dz); }
    }
    if (!Number.isNaN(best)) return best;
    const q = s.squad;
    if (q && q.contactCentroid) {
      // The squad has contact the soldier cannot see himself: look that way.
      const c = _cc;
      if (q.contactCentroid(g.time, 6, c) > 0) return Math.atan2(c[0] - s.pos.x, c[1] - s.pos.z);
    }
    return NaN;
  }

  /** Chooses rifle or launcher from the preference and the target. */
  _pickWeapon(t) {
    const s = this.s, launcher = s.launcher;
    if (!launcher || launcher.ammo + launcher.reserve <= 0 || this.fireMode !== 1) return this._sidearm(t);
    if (this.weaponPref === 1) return 0;
    if (this.weaponPref === 2) return s.weapons.indexOf(launcher);
    let use = t.kind === 'vehicle' && t.def.kind !== 'jet' && (t.def.kind !== 'heli' || this._distTo(t.pos.x, t.pos.z) < 120);
    // Milestone 5: no rocket into armour it cannot defeat from here (front of an MBT) unless it is close — wait for
    // the flank or a closer shot (tracks and sights still take a hit up close).
    const V = this.game.vdmg;
    if (use && V && t.def.armor === 'heavy') {
      const armour = V.facingArmour(t, launcher.def, s.pos.x, s.pos.z);
      if (armour > ammoOf(launcher.def.id).p0 * 1.05 && this._distTo(t.pos.x, t.pos.z) > 60) use = false;
    }
    return use ? s.weapons.indexOf(launcher) : this._sidearm(t);
  }

  /**
   * Primary (0), or the sidearm when the primary is dry: out of ammunition, or empty and mid-reload with the enemy
   * close (drawing the pistol is faster than finishing the reload; the reload resumes when he switches back).
   */
  _sidearm(t) {
    const s = this.s, p = s.rifle, sec = s.secondary;
    if (!sec || sec.ammo + sec.reserve <= 0 || !p || p.ammo > 0) return 0;
    if (p.reserve > 0 && !(p.reloadTimer > 0 && this._distTo(t.pos.x, t.pos.z) < 25)) return 0;
    if (s.weapon === sec && p.reserve > 0 && sec.ammo <= 0) return 0;
    return s.weapons.indexOf(sec);
  }

  /** He has a rocket to put into what he was sent for, and nobody near enough to stop him. */
  _rocketFirst() {
    const L = this.s.launcher, t = this.target, time = this.game.time;
    return this.siegeFirst > time && this.siegeUntil > time && L !== null && L.ammo + L.reserve > 0 && !this.s.vehicle &&
      !(t && this.targetVisible && this._distTo(t.pos.x, t.pos.z) < 25);
  }

  _aimAndFire(dt) {
    const s = this.s, g = this.game;
    const t = this.target;
    // An AT gunner with a tank to deal with and an empty launcher keeps it in his hands and loads the next rocket (a weapon is only
    // loaded while it is held: he used to change back to his rifle after the first shot, and never had a second).
    const L = s.launcher;
    if (s.cls === 2 && L !== null && L.ammo <= 0 && L.reserve > 0 && t && t.kind === 'vehicle' && t.def.armor !== 'soft' && !t.isAircraft) {
      s.weaponIdx = s.weapons.indexOf(L);
      s.yaw = turnToward(s.yaw, Math.atan2(this.lastSeenX - s.pos.x, this.lastSeenZ - s.pos.z), 7.5 * dt);
      s.pitch += clamp(-s.pitch, -3 * dt, 3 * dt);
      return;
    }
    let wantYaw = s.yaw, wantPitch = 0, turnRate = 7.5;
    if (t && (this.fireMode !== 0 || this.targetVisible) && !this._rocketFirst()) {
      s.weaponIdx = this._pickWeapon(t);
      const def = s.weapon.def;
      s.eye(_eye);
      this.aimPoint(_aim);
      let dx = _aim.x - _eye.x, dy = _aim.y - _eye.y, dz = _aim.z - _eye.z;
      const air = isAircraft(t);
      let spreadMul = 1;
      if (air) {
        // Against aircraft: lagged lead, walk-on dispersion, acquisition delay, limited shoulder slew (aa-aim.js).
        spreadMul = aaTrack(this, t, dt, g.time, g.ai ? g.ai.st.suppression[s.id] : 0);
        const tof = hypot3(dx, dy, dz) / (def.type === 'projectile' ? /** @type {number} */ (def.speed) : 900);
        dx += this.aaVX * tof; dy += this.aaVY * tof; dz += this.aaVZ * tof;
        turnRate = AA_SHOULDER_SLEW;
      } else if (def.type === 'projectile' && this.fireMode === 1 && t.kind === 'vehicle' && t.vel) {
        // Lead moving vehicles by the time of flight.
        const tof = hypot3(dx, dy, dz) / /** @type {number} */ (def.speed);
        dx += t.vel.x * tof; dz += t.vel.z * tof;
      }
      const flat = hypot2(dx, dz), dist = hypot2(flat, dy);
      if (def.type === 'projectile') {
        const tof = dist / /** @type {number} */ (def.speed);
        dy += 0.5 * /** @type {number} */ (def.gravity) * tof * tof;
      }
      wantYaw = Math.atan2(dx, dz);
      wantPitch = Math.atan2(dy, flat);
      const canShoot = this.fireMode === 2 || (this.targetVisible && (t.kind !== 'vehicle' || def.vsVehicle[t.def.armor] > 0));
      const firing = this.fireMode !== 0 && canShoot && dist < def.range && g.time >= this.acquireTime && !(this.stunUntil > g.time) &&
        Math.abs(angleDelta(s.yaw, wantYaw)) < 0.09;
      if (firing) {
        if (this.burstPause > 0) this.burstPause -= dt;
        else if (!this._lineOfFire(dx, dy, dz, dist)) {
          // The shot would hit a wall or bank first: hold this burst; the tactical layer reconsiders (see noLineUntil).
          this.burstPause = 0.6;
        } else {
          const inv = 1 / hypot3(dx, dy, dz);
          _dir.set(dx * inv, dy * inv, dz * inv);
          // Accuracy degrades with range, movement and suppressive fire; skill and a braced stance tighten it.
          // Suppression widens dispersion (1.5×–3.5× above 0.55, ballistics.ts).
          const sup = g.ai ? g.ai.st.suppression[s.id] : 0;
          const spread = (2.6 + dist / 45 + (s.speed > 1 ? 1.6 : 0) + (this.fireMode === 2 ? 3 : 0)) * STANCE_SPREAD[s.stance | 0] / this.skill * suppressionSpread(sup);
          if (this._allyInLine(_dir, dist)) {
            // Friendly-fire cone: an ally is in the muzzle line. Hold the burst and side-step to clear it.
            this.burstPause = 0.5;
            if (this.sidestep <= 0 && s.stance !== 2) {
              const side = (s.id & 1) ? 1 : -1, sp = CONFIG.soldier.walkSpeed * 0.7;
              this.sidestep = 0.7; this.sideX = -_dir.z * side * sp; this.sideZ = _dir.x * side * sp;
            }
            if (g.combat.stats) g.combat.stats.ffHolds++;
          } else if (g.combat.fire(s, s.weapon, _eye, _dir, (def.type === 'projectile' ? 2 : spread) * spreadMul, air ? (_airOpts.air = t, _airOpts) : undefined) && (this.burstLeft -= s.weapon.volley) <= 0) {
            const r = (s.id * 0.618 + g.time * 1.7) % 1;
            this.burstPause = 0.3 + r * 0.75;
            this.burstLeft = 3 + ((r * 5) | 0);
          }
        }
      }
    } else if (this.reconUntil > g.time && !s.vehicle && s.rifle && s.rifle.ammo + s.rifle.reserve > 0) {
      // Reconnaissance by fire: short bursts into the suspected position to make whoever is there move or fire back.
      s.weaponIdx = 0;
      const def = s.weapon.def;
      s.eye(_eye);
      const dx = this.reconX - _eye.x, dy = this.reconY - _eye.y, dz = this.reconZ - _eye.z, flat = hypot2(dx, dz), dist = hypot2(flat, dy);
      wantYaw = Math.atan2(dx, dz); wantPitch = Math.atan2(dy, flat);
      if (dist < def.range && Math.abs(angleDelta(s.yaw, wantYaw)) < 0.1) {
        if (this.burstPause > 0) this.burstPause -= dt;
        else {
          const inv = 1 / Math.max(1e-3, dist);
          _dir.set(dx * inv, dy * inv, dz * inv);
          if (!this._allyInLine(_dir, dist) && g.combat.fire(s, s.weapon, _eye, _dir, 6) && (this.burstLeft -= s.weapon.volley) <= 0) { this.burstPause = 0.6; this.burstLeft = 3; }
        }
      }
    } else if (this.siegeUntil > g.time && s.launcher && s.launcher.ammo + s.launcher.reserve > 0 && !s.vehicle) {
      // Endgame: put rockets into an exposed enemy HQ while no enemy is in sight.
      s.weaponIdx = s.weapons.indexOf(s.launcher);
      const def = s.weapon.def;
      s.eye(_eye);
      let dx = this.siegeX - _eye.x, dy = this.siegeY - _eye.y, dz = this.siegeZ - _eye.z;
      const flat = hypot2(dx, dz), dist = hypot2(flat, dy);
      const tof = dist / /** @type {number} */ (def.speed);
      dy += 0.5 * /** @type {number} */ (def.gravity) * tof * tof;
      wantYaw = Math.atan2(dx, dz);
      wantPitch = Math.atan2(dy, flat);
      if (dist < def.range && Math.abs(angleDelta(s.yaw, wantYaw)) < 0.06 && Math.abs(s.pitch - wantPitch) < 0.06 && s.speed < 1) {
        if (this.burstPause > 0) this.burstPause -= dt;
        else {
          const inv = 1 / hypot3(dx, dy, dz);
          _dir.set(dx * inv, dy * inv, dz * inv);
          if (g.combat.fire(s, s.weapon, _eye, _dir, 2)) this.burstPause = 1.2 + ((s.id * 0.618) % 1);
        }
      }
    } else {
      s.weaponIdx = 0;
      const lost = g.time - this.lastSeenTime;
      if (this.lastSeenTime > 0 && lost < 10 && s.speed < 2.5) {
        // Keep watching where the enemy was last seen, sweeping wider as the trail goes cold.
        const spread = Math.min(0.5, 0.08 + lost * 0.04);
        wantYaw = Math.atan2(this.lastSeenX - s.pos.x, this.lastSeenZ - s.pos.z) + Math.sin(g.time * 0.7 + s.id) * spread;
        turnRate = 2.6;
      } else if ((s.speed < 0.8 || (!Number.isNaN(this.lookYaw) && s.speed < 1.5)) && !s.vehicle) {
        // Standing about: never a statue. Watch the sector (or the way it was facing), glancing left and right
        // with pauses, and turn to look at what is going on nearby: a vehicle going past, shooting close by.
        if (g.time > this.scanAt) {
          const r = ((s.id * 0.6180339 + Math.floor(g.time * 0.31) * 0.7548777) % 1);
          const act = this._activityYaw();
          const centre = Number.isNaN(this.lookYaw) ? this.idleYaw : this.lookYaw;
          if (!Number.isNaN(act)) { this.scanTarget = act; this.scanAt = g.time + 1.5 + r * 1.5; this.glancePitch = -0.05; }
          else { this.scanTarget = centre + (r - 0.5) * (Number.isNaN(this.lookYaw) ? 1.7 : 1.2); this.scanAt = g.time + 2 + r * 3.5; this.glancePitch = (r - 0.6) * 0.25; }
        }
        wantYaw = this.scanTarget;
        wantPitch = this.glancePitch;
        turnRate = 2.2;
      } else if (s.speed > 0.5) { wantYaw = Math.atan2(s.moveX, s.moveZ); this.idleYaw = wantYaw; }
    }
    s.yaw = turnToward(s.yaw, wantYaw, turnRate * dt);
    s.pitch += clamp(wantPitch - s.pitch, -3 * dt, 3 * dt);
  }
}
