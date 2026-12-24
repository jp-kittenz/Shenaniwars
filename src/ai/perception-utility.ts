import { SUPPRESSION } from '../systems/ballistics.ts';
import { Play, type PlayParts, type SquadPlays } from './squad-play.ts';
import { Cap as CapClass, RHO_DECISIVE, RHO_INEFFECTIVE, rhoPen, classify, capabilityStats, FUTILE_UNTIL, MODULE_AIM, FLANK_AIM, rhoFlank, aspectZone } from './capability.ts';
import { THERMAL_TYPES } from './smoke.ts';
// @ts-ignore -- plain JS module
import { airPicture, SPAAG_OWN_AIR, SPAAG_CUED_AIR } from './air-picture.js';
// @ts-ignore -- plain JS module
import { inCaptureVolume } from '../world/flag-volume.js';
import { Deliberation, Domain, Q_NAMES, stagnationPenalty } from './deliberation.ts';
import { AgentStateBuffers } from './agent-state.ts';
import { TacticalRadioBus } from './radio-bus.ts';
import { SmokeField } from './smoke.ts';
import { SpatialGrid } from './spatial-grid.ts';
import { SquadBlackboard, SquadKind, squadGoal } from './squad-convoy.ts';
import { CoverField, FoliageField, ThreatSet } from './terrain-analysis.ts';
import { Cap, Role, can, repairCeiling, repairRate, SOLDIER_CAPACITY } from './roles.ts';
import { ObservationBoard, ObsCat, UrbanField, concealment, roleConcealment, ROLE_OPTICS, ReconIntelPool, Comp, RPosture, RFlag, reporterQuality, sightingUncertainty } from './intel.ts';
import {
  ACTION_COMMIT, ACTION_COUNT, ACTION_NAMES, AI_TUNING, Action, Archetype, ARCHETYPE_OF, Logistics, Order, PF, Posture,
  RadioType, SoldierClass, Stance, clamp, clamp01, hash01, rand,
} from './types.ts';
import type { AgentLike, FlagLike, GameLike, SoldierLike, VehicleLike } from './types.ts';

// ---------------------------------------------------------------- perception memory

/**
 * Per-observer contact memory, structure-of-arrays with K slots per observer:
 * detection level (0..1.2), last-known position + time, LoS cache and flags.
 */
export class PerceptionMemory {
  readonly k: number;
  readonly target: Int32Array;
  readonly level: Float32Array;
  readonly lkpX: Float32Array;
  readonly lkpY: Float32Array;
  readonly lkpZ: Float32Array;
  readonly lkpT: Float32Array;
  readonly losT: Float32Array;
  readonly flags: Uint8Array;
  /** Velocity estimate from successive sightings (exit prediction once the line of sight breaks). */
  readonly vx: Float32Array;
  readonly vz: Float32Array;

  constructor(observers: number, k: number) {
    this.k = k;
    const n = observers * k;
    this.target = new Int32Array(n).fill(-1);
    this.level = new Float32Array(n);
    this.lkpX = new Float32Array(n); this.lkpY = new Float32Array(n); this.lkpZ = new Float32Array(n);
    this.lkpT = new Float32Array(n).fill(-100);
    this.losT = new Float32Array(n).fill(-100);
    this.flags = new Uint8Array(n);
    this.vx = new Float32Array(n); this.vz = new Float32Array(n);
  }

  find(o: number, t: number): number {
    const b = o * this.k;
    for (let i = b; i < b + this.k; i++) if (this.target[i] === t) return i;
    return -1;
  }

  /** Slot for target t: existing, empty, or the weakest unacquired one. */
  alloc(o: number, t: number): number {
    const b = o * this.k;
    let empty = -1, weakest = -1, wl = 1e9;
    for (let i = b; i < b + this.k; i++) {
      const tt = this.target[i];
      if (tt === t) return i;
      if (tt < 0) { if (empty < 0) empty = i; continue; }
      const score = this.level[i] + ((this.flags[i] & PF.ACQUIRED) ? 2 : 0) + ((this.flags[i] & PF.VISIBLE) ? 1 : 0);
      if (score < wl) { wl = score; weakest = i; }
    }
    const slot = empty >= 0 ? empty : weakest;
    this.target[slot] = t; this.level[slot] = 0; this.flags[slot] = 0; this.lkpT[slot] = -100; this.losT[slot] = -100; this.vx[slot] = 0; this.vz[slot] = 0;
    return slot;
  }

  clearSlot(i: number): void { this.target[i] = -1; this.level[i] = 0; this.flags[i] = 0; }

  clear(o: number): void {
    const b = o * this.k;
    for (let i = b; i < b + this.k; i++) this.clearSlot(i);
  }
}

/** Two-tier ring buffer of LoS requests (global slot indices). */
class LosQueue {
  private readonly hi: Int32Array;
  private readonly lo: Int32Array;
  private hiHead = 0; private hiCount = 0;
  private loHead = 0; private loCount = 0;
  constructor(capacity: number) { this.hi = new Int32Array(capacity); this.lo = new Int32Array(capacity); }
  push(slot: number, high: boolean): boolean {
    const q = high ? this.hi : this.lo;
    if (high) {
      if (this.hiCount === q.length) return false;
      q[(this.hiHead + this.hiCount++) % q.length] = slot;
    } else {
      if (this.loCount === q.length) return false;
      q[(this.loHead + this.loCount++) % q.length] = slot;
    }
    return true;
  }
  pop(): number {
    if (this.hiCount > 0) { const v = this.hi[this.hiHead]; this.hiHead = (this.hiHead + 1) % this.hi.length; this.hiCount--; return v; }
    if (this.loCount > 0) { const v = this.lo[this.loHead]; this.loHead = (this.loHead + 1) % this.lo.length; this.loCount--; return v; }
    return -1;
  }
  get size(): number { return this.hiCount + this.loCount; }
  clear(): void { this.hiCount = this.loCount = 0; }
}

/** Services the engine needs from the vehicle orchestrator (set after construction). */
export interface InfantryVehicleHooks {
  ticketVehicle(soldierId: number): VehicleLike | null;
  tryBoard(s: SoldierLike): boolean;
  nearestSupply(team: number, x: number, z: number, radius: number): VehicleLike | null;
  archetypeOfSeat(s: SoldierLike): number;
  /** Where an unassigned crewman / pilot should wait (beside a vehicle lacking a driver). */
  crewPost(s: SoldierLike, out: Float32Array): boolean;
  /** The soldier cannot reach the vehicle he reserved: release the seat (and do not send him there again soon). */
  abandonTicket(s: SoldierLike): void;
  /** Seat index of the soldier's reservation (-1 none). */
  ticketSeat(s: SoldierLike): number;
}

// ---------------------------------------------------------------- scratch (module-level, reused)

const CAND = new Int32Array(1024);
/** MM1: next time each soldier may designate futile armour (ai/capability.ts). */
const DESIGNATE_AT = new Float32Array(SOLDIER_CAPACITY);
/** Milestone 5: a module at ORANGE or worse (vehicle-damage.ts). */
function modulesDamaged(v: any): boolean {
  const S = v.dmgState;
  if (!S) return false;
  const i = S.mostDamaged();
  return i >= 0 && S.integ[i] < 0.4;
}
const IDS = new Int32Array(128);
/** Milestone 5: per-soldier investigation point on the LKP cone (set by the tactical tick). */
const INV_X = new Float32Array(SOLDIER_CAPACITY), INV_Z = new Float32Array(SOLDIER_CAPACITY), INV_ON = new Uint8Array(SOLDIER_CAPACITY);
const SCORES = new Float32Array(ACTION_COUNT);
/** Field duty scratch: [x, z, building (-1 ground), stance, may fire, sprint, arrive radius, look yaw]; Q1–Q5 answers. */
const DUTY_POS = new Float32Array(9);
const DUTY_ANS = new Float32Array(5);
const RQ = new Float32Array(2);
const C2 = new Float32Array(2);
/** Way out of a fight (PerceptionUtility.wayOut): its direction, the enemies already counted, the turns tried at a shore. */
const OUT_DIR = new Float32Array(2), OUT_SEEN = new Int32Array(64), OUT_TURN = [0, 0.8, -0.8, 1.5, -1.5];
const GOAL = new Float32Array(2);
const SCREEN_X = new Float32Array([4.5, -4.5, 7, -7, 0, 3, -3, 0]);
const SCREEN_Z = new Float32Array([-5, -5, -1, -1, -9, -11, -11, -14]);

// An AT gunner's walk round a tank (huntTank): which one, until when, his next look for a spot, the spot, and when he may try
// again. ROCKET: penetration of his rocket over the armour it meets from where he stands.
const HUNT_TIME = 26;
const FLANK = { turret: 0 };
const HUNT_ID = new Int32Array(SOLDIER_CAPACITY).fill(-1), HUNT_UNTIL = new Float32Array(SOLDIER_CAPACITY), HUNT_NEXT = new Float32Array(SOLDIER_CAPACITY), HUNT_REST = new Float32Array(SOLDIER_CAPACITY);
const HUNT_X = new Float32Array(SOLDIER_CAPACITY).fill(NaN), HUNT_Z = new Float32Array(SOLDIER_CAPACITY), ROCKET = new Float32Array(SOLDIER_CAPACITY), HUNT_THERE = new Float32Array(SOLDIER_CAPACITY);

/**
 * Perception (time-sliced LoS, gradual detection, LKP memory, acoustic cues,
 * squad / radio sharing) and the infantry utility brain (hysteresis-gated
 * action selection, cover scoring against all known sightlines, bounding
 * overwatch, flanking, AT ambush discipline, armour screening, danger-close
 * holds and self-preservation).
 */
export class PerceptionAndUtilityEngine {
  readonly memory: PerceptionMemory;
  readonly S: number;
  readonly V: number;
  agents: (AgentLike | null)[] = [];
  hooks: InfantryVehicleHooks | null = null;
  /** Last acute danger per soldier (blast close by, point-blank fire): breaks a move commitment. */
  readonly acuteAt: Float32Array;
  private readonly delib = new Deliberation(Domain.SOLDIER);
  /** Last deliberation per soldier: up to 4 (action, failed question) pairs, 0xff = end. For the debug overlay. */
  readonly traceBuf = new Uint8Array(4096 * 4);
  readonly stats = { rays: 0, raysQueued: 0, perceptions: 0, tactical: 0, cohesionWaits: 0, circleHolds: 0, aheadWaits: 0, dropRegrouped: 0, upperMoves: 0, gateHeld: 0, feintSmoke: 0, fireLaneSteps: 0, roofAssaults: 0, concealedSkips: 0, crateUses: 0, repairs: 0, panicSmoke: 0, fragPrep: 0, predictions: 0, cautionChecks: 0, cautionBounds: 0, threatAiming: 0, reportsDeduped: 0, reconReports: 0, coneSweeps: 0, scavenged: 0, tankHunts: 0 };
  /** Sensory backbone (intel.ts): built-up / ruin field with per-side cleared cells, side-wide observations. */
  urban: UrbanField | null = null;
  board: ObservationBoard | null = null;
  /** Milestone 4: epistemic recon reports filed by scouts, snipers, marksmen and SF recon (set by the director). */
  recon: ReconIntelPool | null = null;
  /** Caution bias at the soldier's goal for the deliberation in progress (set per tactical tick). */
  private caution = 0;
  /** Last acquisition / tactical-tick time per target for radio throttling. */
  private readonly nextNoise: Float32Array;
  private readonly los = new LosQueue(2048);
  private readonly threats = new ThreatSet(16);
  private readonly game: GameLike;
  private readonly st: AgentStateBuffers;
  private readonly grid: SpatialGrid;
  /** Per-side grids (soldiers + crewed vehicles of that side), set by the director (MM1). */
  enemyGrids: SpatialGrid[] | null = null;
  /** Who is resting (set by the director), and what rouses a resting soldier. */
  calm: { tier: Uint8Array } | null = null;
  onWake: (o: number) => void = () => {};
  /** All squads of both sides (set by the director). */
  squads: SquadBlackboard[] = [];
  /** The squads' drills and each man's part in them (set by the director). */
  plays: SquadPlays | null = null;
  /** Manned aircraft, in the order of the vehicles' list, as of `airT`. */
  private readonly air: any[] = [];
  private airT = -1;
  private readonly cover: CoverField;
  private readonly foliage: FoliageField;
  private readonly smoke: SmokeField;
  private readonly radio: TacticalRadioBus;

  constructor(game: GameLike, st: AgentStateBuffers, grid: SpatialGrid, cover: CoverField, foliage: FoliageField,
    smoke: SmokeField, radio: TacticalRadioBus) {
    this.game = game; this.st = st; this.grid = grid; this.cover = cover; this.foliage = foliage;
    this.smoke = smoke; this.radio = radio;
    this.S = game.soldiers.length;
    this.acuteAt = new Float32Array(game.soldiers.length).fill(-1e3);
    this.V = game.vehicles.list.length;
    this.memory = new PerceptionMemory(Math.max(this.S, SOLDIER_CAPACITY), AI_TUNING.memorySlots);
    this.nextNoise = new Float32Array(this.S);
  }

  entity(t: number): SoldierLike | VehicleLike {
    return t < this.S ? this.game.soldiers[t] : this.game.vehicles.list[t - this.S];
  }
  index(e: SoldierLike | VehicleLike): number { return e.kind === 'soldier' ? e.id : this.S + e.id; }

  reset(): void {
    for (let o = 0; o < this.S; o++) this.memory.clear(o);
    this.los.clear();
  }

  onSpawn(id: number): void { this.memory.clear(id); this.st.resetSoldier(id, this.game.time); }

  // ================================================================= perception

  /** Sensor profile of an observer: range, focal/peripheral cone, air range, thermal. */
  private sensor(s: SoldierLike, out: Float32Array): void {
    let range = (s.cls === SoldierClass.SPOTTER ? 230 : 170) * (ROLE_OPTICS[(s as any).role] ?? 1), focal = 0.87, periph = 0.42, air = 450, thermal = 0;
    const v = s.vehicle;
    if (v) {
      const arch = ARCHETYPE_OF[v.def.type];
      if (v.def.kind !== 'ground') { range = 420; focal = 0.5; periph = -0.5; air = 900; thermal = 1; }
      else if (arch === Archetype.SAM) { range = 200; focal = 0.5; periph = -1; air = v.radarOn ? ((v.def as any).radarRange || 1000) : 300; thermal = 1; }
      else if (arch === Archetype.SPAAG) {
        // Own fire-control radar to 2.6 km; handed tracks out to 3.5 km under a friendly search radar (MRT-53 /
        // 96L6E). Radar silent (emission control): the optical sight only.
        range = 230; focal = 0.6; periph = -1; thermal = 1;
        air = (v as any).radarOn === false ? 900 : airPicture(this.game).cued(v.team, v.pos.x, v.pos.z) ? SPAAG_CUED_AIR : SPAAG_OWN_AIR;
      }
      else { range = 240; focal = 0.64; periph = -0.17; air = 500; thermal = 1; }
      // Milestone 5: thermal night / smoke vision only on equipped types, and only while OPTICS_RADAR survives; a
      // blinded gunner sees nothing beyond 120 m.
      const vv = v as any;
      if (v.def.kind === 'ground' && !THERMAL_TYPES.has(v.def.type) && arch !== Archetype.SAM && arch !== Archetype.SPAAG) thermal = 0;
      if (vv.opticsDead) { thermal = 0; range = Math.min(range, 120); if (arch === Archetype.SAM || arch === Archetype.SPAAG) air = 300; }
    }
    // Darkness, rain and fog shorten how far an observer sees (thermal sights ignore the dark).
    const atm = this.game.atmosphere;
    if (atm) range *= thermal ? atm.thermalRange : atm.range;
    // EnvironmentState: nobody sees past the current visibility (fog, storm, darkness), aircraft included
    // (radars excepted: SAM / SPAAG keep their air range).
    const env = (this.game as any).environment;
    if (env) {
      const cap = thermal ? env.thermalRangeMeters : env.visibilityRangeMeters;
      range = Math.min(range, cap);
      if (air < 600) air = Math.min(air, cap * 1.6);
    }
    out[0] = range; out[1] = focal; out[2] = periph; out[3] = air; out[4] = thermal;
  }

  /** One perception tick for observer o (soldier id). */
  perceive(o: number): void {
    const g = this.game, time = g.time, s = g.soldiers[o], mem = this.memory, K = mem.k;
    if (!s.alive || s.isPlayer) return;
    this.stats.perceptions++;
    const dt = Math.min(1, time - this.st.lastPerception[o]);
    this.st.lastPerception[o] = time;
    const sens = SENSOR;
    this.sensor(s, sens);
    const range = sens[0], focal = sens[1], periph = sens[2], airRange = sens[3], thermal = sens[4] > 0;
    const v = s.vehicle;
    const ex = s.pos.x, ez = s.pos.z;
    let facing = s.yaw;
    if (v) facing = v.mountList(s.seat).length ? v.aimYaw[s.seat] : v.yaw;
    const fx = Math.sin(facing), fz = Math.cos(facing);
    const sup = this.st.suppression[o];
    const skill = (s.ai ? s.ai.skill : 1) * (s.cls === SoldierClass.SPOTTER ? 1.4 : 1) * (1 - 0.5 * sup);
    const base = o * K;

    // 1) Decay and staleness.
    for (let i = base; i < base + K; i++) {
      if (mem.target[i] < 0) continue;
      if ((mem.flags[i] & PF.VISIBLE) && time - mem.losT[i] > 1.0) mem.flags[i] &= ~PF.VISIBLE;
      if (!(mem.flags[i] & PF.VISIBLE)) {
        mem.level[i] = Math.max(0, mem.level[i] - 0.12 * dt);
        if ((mem.flags[i] & PF.ACQUIRED) && mem.level[i] < 0.35 && time - mem.lkpT[i] > 6) mem.flags[i] &= ~PF.ACQUIRED;
        if (time - mem.lkpT[i] > AI_TUNING.forgetAfter && mem.level[i] <= 0) mem.clearSlot(i);
      }
    }

    // 2) Candidates near the observer (+ aircraft at long range).
    // (the enemy side's grid when the director provides it: no friendlies to discard one by one)
    const eg = this.enemyGrids && (s.team === 0 || s.team === 1) ? this.enemyGrids[1 - s.team] : this.grid;
    let n = eg.queryRadius(ex, ez, range, CAND);
    if (airRange > range) {
      // (the manned aircraft are picked out of all the vehicles once a step, for everybody)
      if (this.airT !== time) {
        this.airT = time; this.air.length = 0;
        for (const av of g.vehicles.list) if (av.isAircraft && av.alive && av.occupied) this.air.push(av);
      }
      const list = this.air;
      for (let i = 0; i < list.length && n < CAND.length; i++) {
        const av = list[i];
        if (!av.alive || av.team === s.team) continue;
        const d2 = (av.pos.x - ex) ** 2 + (av.pos.z - ez) ** 2;
        if (d2 > range * range && d2 < airRange * airRange) CAND[n++] = this.S + av.id;
      }
    }
    const current = s.ai && s.ai.target ? this.index(s.ai.target) : -1;
    const atmo = g.atmosphere;
    for (let c = 0; c < n; c++) {
      const t = CAND[c];
      if (t === o) continue;
      let tx: number, ty: number, tz: number, vis: number, isAir = false;
      if (t < this.S) {
        const e = g.soldiers[t];
        if (!e.alive || e.team === s.team) continue;
        tx = e.pos.x; tz = e.pos.z;
        // Cheap rejects first (MM1: hundreds of candidates at 250 v 250): out of range, or outside the field of view
        // and not the current target — before the vehicle seat, foliage and concealment lookups.
        if (t !== current) {
          const qx = tx - ex, qz = tz - ez, q2 = qx * qx + qz * qz;
          if (q2 > range * range) continue;
          if (q2 >= 64) { const qd = Math.sqrt(q2), qc = (qx * fx + qz * fz) / qd; if (qc <= periph) continue; }
        }
        if (e.vehicle && !e.vehicle.seatExposed(e.seat)) continue;
        ty = e.pos.y + (e.stance === Stance.PRONE ? 0.35 : (e.stance === Stance.CROUCH || e.stance === Stance.KNEEL) ? 1.0 : 1.35);
        // Unified stealth model (intel.ts): stance, motion, foliage, ruins / buildings, light and weather, and
        // the signatures that give a man away (muzzle flash, a lit flashlight, a searchlight beam: `spotted`).
        vis = concealment(e.stance === Stance.PRONE ? 2 : (e.stance === Stance.CROUCH || e.stance === Stance.KNEEL) ? 1 : 0, e.speed, this.foliage.at(tx, tz),
          this.urban ? this.urban.at(tx, tz) : 0, e.spotted, thermal, atmo ? atmo.vis : 1, CONC);
        // Role kit (Milestone 4): the sniper's ghillie, the scout's veil, SF low-vis kit.
        vis = roleConcealment((e as any).role | 0, vis, CONC, e.spotted > 0);
        // Low, slow and hidden: picked up only close in (a distant patrol does not see him at all).
        if (t !== current && (tx - ex) * (tx - ex) + (tz - ez) * (tz - ez) > (range * CONC[0]) ** 2) { this.stats.concealedSkips++; continue; }
      } else {
        const ev = g.vehicles.list[t - this.S];
        if (!ev.alive || !ev.occupied || ev.team === s.team || ev === v) continue;
        tx = ev.pos.x; ty = ev.pos.y + 0.4; tz = ev.pos.z;
        isAir = ev.isAircraft;
        vis = isAir ? 3 : 2.2;
        if (ev.airspeed > 2) vis *= 1.3;
        if (thermal) vis *= 1.4;
        else if (atmo) vis *= atmo.vehVis;
        if (!isAir) vis *= 1 - this.foliage.at(tx, tz) * 0.35;
      }
      const dx = tx - ex, dz = tz - ez, d = Math.sqrt(dx * dx + dz * dz) || 0.01;
      const maxR = isAir ? airRange : range;
      if (d > maxR) continue;
      const cos = (dx * fx + dz * fz) / d;
      const af = d < 8 ? 1 : cos > focal ? 1 : cos > periph ? 0.35 : isAir && d < 260 ? 0.25 : 0;
      if (af === 0 && t !== current) continue;
      let df = 1 - (d / maxR) * (d / maxR);
      if (d < 15) df *= 2;
      const rate = AI_TUNING.baseDetectRate * Math.max(0.05, df) * af * vis * skill;
      const slot = mem.alloc(o, t);
      // Line of sight is cached and refreshed through the global, budgeted queue.
      if (time - mem.losT[slot] > AI_TUNING.losValid && !(mem.flags[slot] & PF.PENDING)) {
        if (this.los.push(slot, t === current || d < 50)) { mem.flags[slot] |= PF.PENDING; this.stats.raysQueued++; }
      }
      if (mem.flags[slot] & PF.VISIBLE) {
        mem.level[slot] = Math.min(1.2, mem.level[slot] + rate * dt);
        // Velocity from successive sightings (smoothed), for where it went once the line breaks.
        const sdt = time - mem.lkpT[slot];
        if (sdt > 0.05 && sdt < 1.6) {
          const k = Math.min(1, sdt * 1.5);
          mem.vx[slot] += ((tx - mem.lkpX[slot]) / sdt - mem.vx[slot]) * k; mem.vz[slot] += ((tz - mem.lkpZ[slot]) / sdt - mem.vz[slot]) * k;
        } else if (sdt >= 1.6) { mem.vx[slot] = 0; mem.vz[slot] = 0; }
        mem.lkpX[slot] = tx; mem.lkpY[slot] = ty; mem.lkpZ[slot] = tz; mem.lkpT[slot] = time;
        if (mem.level[slot] >= 1 && !(mem.flags[slot] & PF.ACQUIRED)) {
          mem.flags[slot] |= PF.ACQUIRED;
          this.onAcquire(s, t, tx, ty, tz, time);
        }
        if ((mem.flags[slot] & PF.ACQUIRED) && time > this.st.nextShareAt[o]) {
          this.st.nextShareAt[o] = time + 1;
          // Side-wide situational awareness: merged into one observation per ~35 m cluster and category.
          if (this.board) this.board.observe(s.team, t, this.obsCat(t), tx, tz, mem.vx[slot], mem.vz[slot], o, time);
          if (this.recon) this.fileRecon(s, t, tx, tz, mem.vx[slot], mem.vz[slot], CONC[0], time);
          const q = s.squad as SquadBlackboard | null;
          if (q) q.addContact(t, tx, ty, tz, time, t < this.S ? 1 : 2);
        }
      }
    }

    // 3) Squad-shared contacts (no line of sight: LKP only, for suppression and cueing).
    const q = s.squad as SquadBlackboard | null;
    if (q) {
      for (let i = 0; i < q.cTarget.length; i++) {
        const t = q.cTarget[i];
        if (t < 0 || time - q.cT[i] > 4) continue;
        let slot = mem.find(o, t);
        if (slot < 0) { slot = mem.alloc(o, t); mem.level[slot] = 0.5; }
        if (!(mem.flags[slot] & PF.VISIBLE) && q.cT[i] > mem.lkpT[slot]) {
          mem.flags[slot] |= PF.SHARED;
          mem.lkpX[slot] = q.cX[i]; mem.lkpY[slot] = q.cY[i]; mem.lkpZ[slot] = q.cZ[i]; mem.lkpT[slot] = q.cT[i];
          mem.level[slot] = Math.max(mem.level[slot], 0.5);
        }
      }
    }
    this.selectTarget(o);
    // Standing here with nothing in sight: this room / corner / stairwell counts as cleared for our side.
    if (this.urban && !v && !(s.ai && s.ai.targetVisible)) this.urban.markCleared(s.team, ex, ez, time);
  }

  /** Observation category of perceived entity t. */
  /**
   * Milestone 4: a scout / sniper / marksman / SF recon specialist turns a sighting into a recon report — strength
   * (enemies of the same kind around the target), composition, posture from the target's motion relative to our
   * base, heading, threat to our side, exposure, identity when close enough for the optics to resolve it.
   */
  private fileRecon(s: SoldierLike, t: number, tx: number, tz: number, vx: number, vz: number, hidden: number, time: number): void {
    if (!reporterQuality((s as any).role | 0, (s as any).profile | 0, RQ)) return;
    const g = this.game, dist = Math.hypot(tx - s.pos.x, tz - s.pos.z), optics = RQ[1];
    let comp = 0, strength = 1, threat = 0.3, decay = 0.012, flags = 0;
    if (t < this.S) {
      const e = g.soldiers[t];
      comp = Comp.INFANTRY | (e.launcher ? Comp.AT_THREAT : 0);
      if (e.muzzleFlash > 0) flags |= RFlag.HAS_MUZZLE_FLASH;
      if ((e as any).role === 12 && e.muzzleFlash > 0) flags |= RFlag.IS_SNIPER_GLINT;
      const q = e.squad as SquadBlackboard | null;
      // Strength is an estimate from what this observer can actually see around the target (no peeking at the
      // enemy squad's roster): the men in sight, scaled up for the ones likely hidden — more so the less he can see.
      if (q) {
        let seen = 0;
        for (let i = 0; i < q.count; i++) {
          const m = g.soldiers[q.members[i]];
          if (!m.alive || m.vehicle || (m.pos.x - tx) ** 2 + (m.pos.z - tz) ** 2 > 40 * 40) continue;
          const sl = this.memory.find(s.id, m.id);
          if (sl >= 0 && (this.memory.flags[sl] & PF.VISIBLE)) seen++;
        }
        strength = Math.max(1, Math.round(Math.max(1, seen) * (1 + (0.15 + 0.5 * (1 - hidden)) * hash01(s.id, t + (time | 0)))));
      }
      threat = e.launcher ? 0.55 : 0.3;
    } else {
      const ev = g.vehicles.list[t - this.S], A = ARCHETYPE_OF[ev.def.type];
      if (ev.isAircraft) return;
      comp = Comp.ARMOR;
      if (A === Archetype.SAM || A === Archetype.SPAAG) comp |= Comp.AA_THREAT;
      if (A === Archetype.MLRS || A === Archetype.HOWITZER) comp |= Comp.ARTILLERY;
      if (A === Archetype.SUPPLY || A === Archetype.MEDEVAC) comp = Comp.LOGISTICS;
      threat = ev.def.armor === 'heavy' ? 0.9 : ev.def.armor === 'medium' ? 0.7 : 0.45;
      decay = 0.03;
    }
    const sp = Math.hypot(vx, vz), base = (g.map as any).bases ? (g.map as any).bases[s.team] : null;
    let posture: number = RPosture.DEFENDING;
    if (sp < 0.6) posture = hidden < 0.35 ? RPosture.AMBUSH_HIDDEN : RPosture.DEFENDING;
    else if (base) {
      const bf = g.capture.flags[base.flag], toX = bf.x - tx, toZ = bf.z - tz, d = Math.hypot(toX, toZ) || 1;
      const cos = (vx * toX + vz * toZ) / (sp * d);
      posture = cos > 0.3 ? RPosture.ADVANCING : cos < -0.3 ? (sp > 4 ? RPosture.ROUTED : RPosture.RETREATING) : RPosture.DEFENDING;
      decay = Math.max(decay, 0.02);
    }
    if (posture === RPosture.DEFENDING) decay *= 0.5;
    const fol = this.foliage.at(tx, tz);
    const vuln = Math.max(0, Math.min(1, (1 - fol) * 0.5 + (strength <= 2 ? 0.3 : 0) + (posture === RPosture.RETREATING || posture === RPosture.ROUTED ? 0.3 : 0)));
    const unc = sightingUncertainty(dist, 1 - hidden, optics);
    // Confidence falls with distance and with how hidden the target is: a report is an assessment, not a fact.
    const conf = Math.max(0.2, Math.min(1, RQ[0] + 0.15 * optics * (1 - Math.min(1, dist / 700)) - 0.25 * (1 - hidden)));
    // Identity only when the optics resolve the man or vehicle: certain up close, a growing chance of "unknown"
    // with distance and concealment (otherwise the side would know exactly who is where).
    const idRange = 120 + 220 * optics, idP = dist < idRange ? (1 - dist / idRange) * (0.4 + 0.6 * hidden) + (dist < 40 ? 0.5 : 0) : 0;
    const id = hash01(s.id * 7 + 3, t + (time | 0)) < idP ? t : -1;
    // The plotted position is off by up to the uncertainty radius (a range-and-bearing estimate, not a GPS fix).
    const ea = hash01(t, s.id + (time | 0)) * 6.2832, er = unc * 0.6 * hash01(s.id, t * 3 + (time | 0));
    const px = tx + Math.cos(ea) * er, pz = tz + Math.sin(ea) * er;
    this.recon!.report(s.team, s.id, time, px, pz, unc, conf, decay, strength, comp, posture, Math.atan2(vx, vz), Math.min(1, threat + (posture === RPosture.ADVANCING ? 0.2 : 0)), vuln, id, flags);
    // Air defence or armour spotted: on the air net (SEAD target / recon) for the aircrews.
    const net = (g as any).ai && (g as any).ai.airNet;
    if (net && (comp & (Comp.AA_THREAT | Comp.ARMOR))) net.send(comp & Comp.AA_THREAT ? net.T.SEAD : net.T.RECON, s.team, s.id, t, tx, tz, comp & Comp.AA_THREAT ? 3 : 2, time);
    this.stats.reconReports++;
  }

  private obsCat(t: number): number {
    if (t < this.S) return this.game.soldiers[t].launcher ? ObsCat.AT_INFANTRY : ObsCat.INFANTRY;
    const ev = this.game.vehicles.list[t - this.S];
    return ev.isAircraft ? ObsCat.AIR : ev.def.armor === 'heavy' || ev.def.armor === 'medium' ? ObsCat.ARMOUR : ObsCat.LIGHT_VEHICLE;
  }

  /** Spot reports: aircraft → AIR_THREAT; armour seen by spotters, LTs and infantry → CAS request. */
  private onAcquire(s: SoldierLike, t: number, x: number, y: number, z: number, time: number): void {
    if (t < this.S) return;
    const ev = this.game.vehicles.list[t - this.S];
    const q = s.squad as SquadBlackboard | null;
    const sq = q ? q.id : -1;
    // One report per observed group: the first observer of a cluster calls it in, the others do not repeat it.
    if (this.board) {
      const r = this.board.observe(s.team, t, this.obsCat(t), x, z, ev.vel.x, ev.vel.z, s.id, time);
      if (!this.board.shouldReport(r, time, 20)) { this.stats.reportsDeduped++; return; }
    }
    if (ev.isAircraft) {
      const m = this.radio.publish(RadioType.AIR_THREAT, s.team, s.id, sq, x, y, z, t, ev.def.kind === 'jet' ? 3 : 2, time);
      if (m) { m.vx = ev.vel.x; m.vz = ev.vel.z; }
      return;
    }
    const arch = ARCHETYPE_OF[ev.def.type];
    const lase = s.cls === SoldierClass.SPOTTER || (s.vehicle !== null && ARCHETYPE_OF[s.vehicle.def.type] === Archetype.LT);
    if (ev.def.armor === 'heavy' || arch === Archetype.MLRS || arch === Archetype.SAM || arch === Archetype.HOWITZER) {
      const m = this.radio.publish(RadioType.CAS_REQUEST, s.team, s.id, sq, x, y, z, t, ev.def.armor === 'heavy' ? 2 : 1, time, 0, lase);
      if (m) { m.vx = x - s.pos.x; m.vz = z - s.pos.z; }
      if (lase) this.radio.publish(RadioType.FIRE_MISSION, s.team, s.id, sq, x, y, z, t, 1, time, 0, true);
    }
  }

  /** Processes up to `budget` queued line-of-sight checks. */
  processLos(budget: number): void {
    const g = this.game, mem = this.memory, K = mem.k, time = g.time;
    while (budget > 0 && this.los.size > 0) {
      const slot = this.los.pop();
      if (slot < 0) break;
      mem.flags[slot] &= ~PF.PENDING;
      const t = mem.target[slot];
      if (t < 0) continue;
      const o = (slot / K) | 0;
      const s = g.soldiers[o];
      if (!s.alive) continue;
      const e = this.entity(t);
      if (!e.alive) { mem.clearSlot(slot); continue; }
      budget--;
      this.stats.rays++;
      const ay = s.pos.y + (s.vehicle ? 1.6 : s.stance === Stance.PRONE ? 0.35 : (s.stance === Stance.CROUCH || s.stance === Stance.KNEEL) ? 1.1 : 1.6);
      let by: number;
      if (e.kind === 'soldier') by = e.pos.y + (e.stance === Stance.PRONE ? 0.3 : (e.stance === Stance.CROUCH || e.stance === Stance.KNEEL) ? 0.95 : 1.3);
      else by = e.pos.y + 0.3;
      // Smoke screens (multispectral, incl. 81 mm vehicle smoke) blind every sight.
      let clear = !this.smoke.blocks(s.pos.x, ay, s.pos.z, e.pos.x, by, e.pos.z, time);
      // Milestone 5: plumes and burning wrecks hide what is behind them (8 m grid, three lookups) — except from thermal
      // sights (T-90, T-80U, Kurganets, Ka-52, Mi-17, Su-25 …) until their optics are shot out.
      const sv = s.vehicle as any, thermal = sv !== null && sv !== undefined && THERMAL_TYPES.has(sv.def.type) && !sv.opticsDead;
      const SG = (g as any).ai && (g as any).ai.smokeGrid;
      if (clear && !thermal && SG && SG.lineOcclusion(s.pos.x, s.pos.z, e.pos.x, e.pos.z) > 0.55) clear = false;
      if (clear) clear = g.physics.losClear(s.pos.x, ay, s.pos.z, e.pos.x, by, e.pos.z);
      mem.losT[slot] = time;
      if (clear) mem.flags[slot] |= PF.VISIBLE; else mem.flags[slot] &= ~PF.VISIBLE;
    }
  }

  /** Does this seat have an anti-aircraft mount (e.g. the scout car's pintle MG)? */
  private seatAA(v: VehicleLike, seat: number): boolean {
    const list = v.mountList(seat);
    for (let i = 0; i < list.length; i++) if (v.def.mounts[list[i]].aa) return true;
    return false;
  }

  /** Threat priority of target e for observer s (0 = ignore). */
  private priority(s: SoldierLike, e: SoldierLike | VehicleLike): number {
    const v = s.vehicle;
    // Airborne aircraft are air defence's job: infantry and ordinary ground crews spot and report them (AIR_THREAT)
    // but keep fighting the ground battle. Aircraft crews keep their own air-to-air rules below.
    if (e.kind === 'vehicle' && e.isAircraft && e.altitude > 3) {
      if (!v) {
        // Infantry against aircraft: only a helicopter close overhead (low and near) is worth the rounds — rifles
        // at short range, a launcher a little further (a hovering or slow helicopter is a fair rocket target).
        // Anything higher, further or fast stays air defence's job (reported, not engaged).
        if (e.def.kind !== 'heli') return 0;
        const d = Math.hypot(e.pos.x - s.pos.x, e.pos.y - s.pos.y, e.pos.z - s.pos.z);
        // (120 m is as far as he fires an unguided rocket at one, ai-agent.js: beyond that he looks for armour)
        const rocket = s.cls === SoldierClass.AT && d < 120 && s.launcher !== null && s.launcher.ammo + s.launcher.reserve > 0 && Math.abs(e.speed) < 25;
        if (d > (rocket ? 260 : 150) || e.altitude > (rocket ? 120 : 90) || !this.canHurt(s, e)) return 0;
        return rocket ? 2.2 : d < 80 ? 1.5 : 0.9;
      }
      if (!v.isAircraft) {
        const arch = ARCHETYPE_OF[v.def.type];
        const aa = arch === Archetype.SAM || arch === Archetype.SPAAG || this.seatAA(v, s.seat);
        if (!aa || !this.canHurt(s, e)) return 0;
        if (arch !== Archetype.SAM && arch !== Archetype.SPAAG) return e.altitude < 150 ? 2.8 : 2;   // AA-tasked mount
      }
    }
    if (e.kind === 'soldier') {
      if (v) {
        const arch = ARCHETYPE_OF[v.def.type];
        if (arch === Archetype.SAM || arch === Archetype.FIGHTER) return 0;
        if (!this.canHurt(s, e)) return 0;
        return (e.launcher ? 1.5 : 1) * (arch === Archetype.SPAAG ? 0.7 : arch === Archetype.STRIKE_JET ? 0.6 : 1);
      }
      return e.launcher && s.cls !== SoldierClass.AT ? 1.15 : 1;
    }
    if (!this.canHurt(s, e)) return 0;
    const air = e.isAircraft, armor = e.def.armor, tArch = ARCHETYPE_OF[e.def.type];
    if (v) {
      const arch = ARCHETYPE_OF[v.def.type];
      switch (arch) {
        case Archetype.FIGHTER:
          return tArch === Archetype.FIGHTER ? 4 : tArch === Archetype.STRIKE_JET ? 3.5 : tArch === Archetype.ATTACK_HELI ? 3 : air ? 2.5 : 0.2;
        case Archetype.SAM: return air ? (e.def.kind === 'jet' ? 3 : e.altitude > 80 ? 3 : 2.4) : 0;
        case Archetype.SPAAG: return air ? (e.altitude < 150 ? 3.2 : 2.4) : armor === 'soft' ? 0.9 : 0.4;
        case Archetype.STRIKE_JET: case Archetype.ATTACK_HELI:
          return air ? 0.4 : armor === 'heavy' ? 2.6 : armor === 'light' ? 2.2 : 1.6;
        default:
          return air ? 0.8 : armor === 'heavy' ? 2.2 : armor === 'light' ? 1.9 : 1.3;
      }
    }
    if (air) return 0.6;
    // Armour within a rocket's reach is the business of whoever has a rocket left, before the riflemen beside it: the AT
    // gunner's above all. Without one it is only something to get away from.
    const rocket = s.launcher !== null && s.launcher.ammo + s.launcher.reserve > 0;
    if (armor === 'soft') return rocket && s.cls === SoldierClass.AT ? 1.4 : 0.8;
    if (!rocket) return 0.2;
    const near = (e.pos.x - s.pos.x) ** 2 + (e.pos.z - s.pos.z) ** 2 < 160 * 160;
    return s.cls === SoldierClass.AT ? (near ? 4.5 : 2.4) : near ? 1.8 : 0.4;
  }

  canHurt(s: SoldierLike, e: SoldierLike | VehicleLike): boolean {
    // Prisoners and the downed are not fought (Milestone 3).
    if (e.kind === 'soldier' && ((e as any).pow || (e as any).downed)) return false;
    const v = s.vehicle;
    if (v) {
      // Includes crew weapons that fall back to this seat while the gunner's seat is empty.
      const list = v.mountList(s.seat);
      const armor = e.kind === 'vehicle' ? e.def.armor : 'soft';
      for (let i = 0; i < list.length; i++) {
        const def = v.weapons[list[i]].def;
        if (e.kind === 'soldier') { if (def.homing !== 'air' && (def.type === 'hitscan' || (def.radius || 0) > 0)) return true; continue; }
        if (def.homing === 'air') { if (e.isAircraft && e.altitude > 3) return true; continue; }
        if (!(def.vsVehicle[armor] > 0.05)) continue;
        // MM1: a direct-fire gun that cannot perforate the face it sees (ρ_pen < 0.65) is no threat to that hull: the
        // crew picks something it can hurt (artillery fires on areas and is exempt).
        if (!e.isAircraft && !def.artillery && rhoPen(def.id, Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z), e, v.pos.x, v.pos.z) < RHO_INEFFECTIVE) continue;
        return true;
      }
      return false;
    }
    if (e.kind === 'soldier') return true;
    const l = s.launcher;
    if (l && l.ammo + l.reserve > 0 && e.def.armor !== 'jet') return true;
    return s.rifle.def.vsVehicle[e.def.armor] > 0.05;
  }

  /** Chooses the agent's target from its memory (visible first, then fresh LKPs). */
  selectTarget(o: number): void {
    const g = this.game, s = g.soldiers[o], a = s.ai, mem = this.memory, K = mem.k, time = g.time;
    if (!a) return;
    const base = o * K;
    let best = -1, bestScore = 0, bestVisible = false;
    const cur = a.target ? this.index(a.target) : -1;
    for (let i = base; i < base + K; i++) {
      const t = mem.target[i];
      if (t < 0) continue;
      const f = mem.flags[i];
      if (!(f & (PF.ACQUIRED | PF.SHARED | PF.CUED))) continue;
      const e = this.entity(t);
      if (!e.alive) { mem.clearSlot(i); continue; }
      // Prisoners and the downed are not engaged; nor is a man playing dead, until someone walks right up to him.
      // (a casualty who fires back from the ground is a target again for a few seconds)
      if (e.kind === 'soldier' && ((e as any).pow || ((e as any).downed && !((e as any).downFireT > time - 4)))) continue;
      if (e.kind === 'soldier' && (e as any).feignUntil > time) {
        if ((mem.lkpX[i] - s.pos.x) ** 2 + (mem.lkpZ[i] - s.pos.z) ** 2 > 36) continue;
        const FO = (g as any).fieldOps; if (FO) FO.medical.discovered(e);
      }
      // A shot that just found the line blocked overrides a stale "visible" for the current target.
      const visible = (f & PF.VISIBLE) !== 0 && (f & PF.ACQUIRED) !== 0 && !(t === cur && time - a.lofBlockedAt < 1);
      const age = time - mem.lkpT[i];
      // (a gunner on his way round a tank keeps it in mind longer: smoke and walls are what he goes behind)
      if (!visible && age > (time < HUNT_UNTIL[o] && HUNT_ID[o] === t ? 14 : 7)) continue;
      const p = this.priority(s, e);
      if (p <= 0) continue;
      const d = Math.hypot(mem.lkpX[i] - s.pos.x, mem.lkpZ[i] - s.pos.z);
      // Threat assessment: lethal against what I am × aiming at me × my vulnerability (proximity in the 1/(1+d)).
      let score = p * (visible ? 1 : 0.3) / (1 + d / 90) * (t === cur ? 1.3 : 1) * this.threatFactor(s, e, visible);
      // Milestone 4: the squad's observed Nemesis, and a grieving man's killer, are fired on first whenever they
      // are actually in sight (no tracking through walls: the bonus needs a live sighting).
      if (visible) { const sq = s.squad as any; if (sq && sq.nemesis === t) score *= 1.8; if ((s as any).vengeTarget === t) score *= 2.5; }
      if (visible && HUNT_ID[o] === t && time < HUNT_UNTIL[o]) score *= 2.5;   // (the tank he went round to get, not the rifleman beside it)
      if (score > bestScore) { bestScore = score; best = i; bestVisible = visible; }
    }
    if (best < 0) {
      a.target = null; a.targetVisible = false; a.know = 0;
      return;
    }
    const bf = mem.flags[best];
    a.know = bestVisible ? 4 : (bf & PF.ACQUIRED) ? 3 : (bf & PF.SHARED) ? 2 : 1;
    const t = mem.target[best];
    if (t !== cur) a.acquireTime = time + (0.25 + hash01(o, t) * 0.35) / a.skill;
    a.target = this.entity(t);
    a.targetVisible = bestVisible;
    a.lastSeenX = mem.lkpX[best]; a.lastSeenY = mem.lkpY[best]; a.lastSeenZ = mem.lkpZ[best]; a.lastSeenTime = mem.lkpT[best];
    // Out of sight while moving: where it has probably got to (velocity × time since, 3–6 s horizon, stopped
    // short of anything it cannot walk / drive through), so the soldier suppresses the exit corner and searches
    // the way it went instead of staring at the wall it disappeared behind.
    if (!bestVisible) {
      const age = time - mem.lkpT[best], vx = mem.vx[best], vz = mem.vz[best], sp = Math.hypot(vx, vz);
      if (age > 0.3 && age < 6 && sp > 0.8) {
        const T = Math.min(age, 3 + Math.min(3, sp * 0.4)), nav = this.game.nav, veh = t >= this.S;
        const L = Math.min(sp * T, 40), ux = vx / sp, uz = vz / sp;
        let px = mem.lkpX[best], pz = mem.lkpZ[best];
        for (let k = 2; k <= L; k += 2) {
          const qx = mem.lkpX[best] + ux * k, qz = mem.lkpZ[best] + uz * k;
          if (nav.blocked(qx, qz, veh)) break;
          px = qx; pz = qz;
        }
        a.lastSeenX = px; a.lastSeenZ = pz;
        this.stats.predictions++;
      }
    }
  }

  /**
   * Threat factor of enemy e to observer s (threatScore without the distance term, which the caller already
   * has): what it can do to me (an RPG gunner or a gun aimed at a vehicle, a vehicle's gun at infantry), whether
   * it points at me now, and how vulnerable I am to it.
   */
  private threatFactor(s: SoldierLike, e: SoldierLike | VehicleLike, visible: boolean): number {
    const v = s.vehicle, meArmoured = !!v && (v.def.armor === 'heavy' || v.def.armor === 'medium');
    let lethal = 1, vulnerable = 1, aiming = 0;
    const dx = s.pos.x - e.pos.x, dz = s.pos.z - e.pos.z, d = Math.hypot(dx, dz) || 1;
    if (e.kind === 'soldier') {
      const at = !!(e.launcher && e.launcher.ammo + e.launcher.reserve > 0);
      lethal = v ? (at ? 2.6 : 0.6) : at ? 1.25 : 1;
      vulnerable = meArmoured ? (at ? 1.2 : 0.3) : 1;
      if (visible) {
        const ea = e.ai;
        if (ea && ea.target && (ea.target === s || (v && ea.target === v))) aiming = 1;
        else if ((Math.sin(e.yaw) * dx + Math.cos(e.yaw) * dz) / d > 0.95) aiming = 0.6;
      }
    } else {
      const gun = e.weapons && e.weapons.length > 0, heavy = e.def.armor === 'heavy' || e.def.armor === 'medium';
      lethal = !gun ? 0.3 : e.isAircraft ? 1.5 : heavy ? (v ? 2.4 : 1.7) : 1.3;
      vulnerable = v ? (meArmoured ? 1 : 1.3) : 1.2;
      if (visible && gun && e.mountYaw && e.mountYaw.length) {
        const yaw = e.yaw + e.mountYaw[0];
        if ((Math.sin(yaw) * dx + Math.cos(yaw) * dz) / d > 0.97) aiming = 1;
      }
    }
    if (aiming > 0) this.stats.threatAiming++;
    return lethal * (1 + 0.8 * aiming) * vulnerable;
  }

  /** External cue (radio AIR_THREAT, laser mark): seeds an LKP; detection still needs line of sight. */
  cue(o: number, t: number, x: number, y: number, z: number): void {
    const mem = this.memory, slot = mem.alloc(o, t);
    mem.flags[slot] |= PF.CUED;
    this.onWake(o);
    mem.level[slot] = Math.max(mem.level[slot], 0.6);
    mem.lkpX[slot] = x; mem.lkpY[slot] = y; mem.lkpZ[slot] = z; mem.lkpT[slot] = this.game.time;
  }

  // ================================================================= events

  /** Gunfire heard by enemy bots within `radius` (rate-limited per shooter). */
  onNoise(x: number, z: number, radius: number, team: number, shooterId: number): void {
    const g = this.game, time = g.time, mem = this.memory;
    if (shooterId >= 0 && shooterId < this.S) {
      if (this.nextNoise[shooterId] > time) return;
      this.nextNoise[shooterId] = time + 0.6;
    }
    const n = this.grid.queryRadius(x, z, radius, IDS, 0, this.S);
    for (let i = 0; i < n; i++) {
      const o = IDS[i], s = g.soldiers[o];
      if (s.team === team || !s.alive || s.isPlayer || !s.ai) continue;
      if (shooterId < 0) continue;
      const slot = mem.alloc(o, shooterId);
      if (mem.flags[slot] & PF.VISIBLE) continue;
      const d = Math.hypot(s.pos.x - x, s.pos.z - z);
      const err = d * 0.08;
      mem.flags[slot] |= PF.HEARD;
      mem.lkpX[slot] = x + (hash01(o, shooterId + (time | 0)) - 0.5) * 2 * err;
      mem.lkpZ[slot] = z + (hash01(shooterId, o + (time | 0)) - 0.5) * 2 * err;
      mem.lkpY[slot] = g.map.terrain.height(mem.lkpX[slot], mem.lkpZ[slot]) + 1.2;
      mem.lkpT[slot] = time;
      mem.level[slot] = Math.max(mem.level[slot], 0.3);
      this.onWake(o);
    }
  }

  onDamaged(victimId: number, attacker: SoldierLike | null): void {
    const st = this.st, time = this.game.time;
    st.lastHitAt[victimId] = time;
    this.onWake(victimId);
    st.suppression[victimId] = Math.min(1, st.suppression[victimId] + 0.35);
    st.morale[victimId] = Math.max(0, st.morale[victimId] - 0.08);
    if (!attacker || attacker.id < 0 || attacker.team === this.game.soldiers[victimId].team) return; // id < 0: base air defence
    const v = this.game.soldiers[victimId];
    st.threatX[victimId] += attacker.pos.x - v.pos.x; st.threatZ[victimId] += attacker.pos.z - v.pos.z;
    // Being hit reveals the shooter's direction (not a wall-hack: an approximate LKP).
    const mem = this.memory, slot = mem.alloc(victimId, attacker.id);
    if (!(mem.flags[slot] & PF.VISIBLE)) {
      mem.flags[slot] |= PF.HEARD;
      mem.lkpX[slot] = attacker.pos.x; mem.lkpY[slot] = attacker.pos.y + 1.2; mem.lkpZ[slot] = attacker.pos.z; mem.lkpT[slot] = time;
      mem.level[slot] = Math.max(mem.level[slot], 0.6);
    }
  }

  /** Near misses and nearby blasts. */
  onSuppress(id: number, amount: number, fromX: number, fromZ: number): void {
    const st = this.st, s = this.game.soldiers[id];
    st.suppression[id] = Math.min(1, st.suppression[id] + amount);
    this.onWake(id);
    // A heavy single dose (a blast close by, fire from point blank) counts as acute danger for the purpose gate.
    if (amount > 0.3 || (fromX - s.pos.x) ** 2 + (fromZ - s.pos.z) ** 2 < 15 * 15) this.acuteAt[id] = this.game.time;
    st.threatX[id] += (fromX - s.pos.x) * 0.2; st.threatZ[id] += (fromZ - s.pos.z) * 0.2;
  }

  onDeath(victimId: number): void {
    const s = this.game.soldiers[victimId], q = s.squad as SquadBlackboard | null;
    if (!q) return;
    for (let i = 0; i < q.count; i++) {
      const m = q.members[i];
      if (m === victimId) continue;
      const o = this.game.soldiers[m];
      if (!o.alive) continue;
      if ((o.pos.x - s.pos.x) ** 2 + (o.pos.z - s.pos.z) ** 2 < 40 * 40) this.st.morale[m] = Math.max(0, this.st.morale[m] - 0.15);
    }
    this.cover.release(this.st.coverNode[victimId], victimId);
    this.st.coverNode[victimId] = -1;
  }

  // ================================================================= utility (infantry)

  /** Tactical decision for a dismounted bot (4 Hz, staggered by id). */
  tactical(o: number): void {
    const g = this.game, s = g.soldiers[o], a = s.ai, st = this.st, time = g.time;
    if (!a || !s.alive || s.vehicle) return;
    // Down (waiting for a drag / medic) or a prisoner: field-ops drives him (src/systems/field-ops.js).
    if ((s as any).downed || (s as any).pow) { a.target = null; a.fireMode = 0; return; }
    this.stats.tactical++;
    const dtT = Math.min(1, time - st.lastTactical[o]);
    st.lastTactical[o] = time;

    // --- Self-preservation state ------------------------------------------------
    st.threatX[o] *= Math.exp(-0.3 * dtT); st.threatZ[o] *= Math.exp(-0.3 * dtT);
    const q = s.squad as SquadBlackboard | null;
    const leader = q && q.leader >= 0 ? g.soldiers[q.leader] : null;
    const nearLeader = leader && leader !== s && leader.alive && !leader.vehicle && (leader.pos.x - s.pos.x) ** 2 + (leader.pos.z - s.pos.z) ** 2 < 30 * 30;
    const inCover = st.coverNode[o] >= 0 && (this.cover.x[st.coverNode[o]] - s.pos.x) ** 2 + (this.cover.z[st.coverNode[o]] - s.pos.z) ** 2 < 4;
    // Milestone 5 ballistic suppression (suppressionPct): decays 0.14/s in cover, 0.06/s in the open.
    st.suppression[o] = Math.max(0, st.suppression[o] - dtT * (inCover || s.stance === 2 ? SUPPRESSION.decayCover : SUPPRESSION.decayOpen));
    const sup = st.suppression[o];
    st.morale[o] = clamp01(st.morale[o] + dtT * ((nearLeader ? 0.05 : 0.02) + (inCover ? 0.04 : 0) - sup * 0.08));
    const morale = st.morale[o];
    const hp = s.health / 100;
    const rifle = s.rifle;
    const ammo = (rifle.ammo + rifle.reserve) / (rifle.def.mag + rifle.def.reserve);

    // --- Threat picture -----------------------------------------------------------
    const threats = this.threats;
    threats.clear();
    const mem = this.memory, K = mem.k, base = o * K;
    let heardSlot = -1;
    for (let i = base; i < base + K; i++) {
      const t = mem.target[i];
      if (t < 0 || time - mem.lkpT[i] > 15) continue;
      const f = mem.flags[i];
      if (f & (PF.ACQUIRED | PF.SHARED)) threats.add(mem.lkpX[i], mem.lkpZ[i], t < this.S ? 1 : 2);
      else if (f & PF.HEARD) { threats.add(mem.lkpX[i], mem.lkpZ[i], 0.5); if (heardSlot < 0 || mem.lkpT[i] > mem.lkpT[heardSlot]) heardSlot = i; }
    }
    if (q) {
      for (let i = 0; i < q.cTarget.length; i++) if (q.cTarget[i] >= 0 && time - q.cT[i] < 10) threats.add(q.cX[i], q.cZ[i], 0.6);
    }
    const threatW = threats.centroid(C2), hasThreat = threatW > 0;
    const tcx = C2[0], tcz = C2[1];
    const t = a.target, visible = t !== null && a.targetVisible;
    const tdist = t ? Math.hypot(a.lastSeenX - s.pos.x, a.lastSeenZ - s.pos.z) : 1e9;
    const threatened = hasThreat && (visible || time - st.lastHitAt[o] < 4 || sup > 0.25);
    const protection = inCover ? this.cover.protection(st.coverNode[o], threats) : -0.5;
    const danger = this.radio.inDangerZone(s.team, s.pos.x, s.pos.z, 12, time);
    const ticket = st.ticket[o] >= 0 && this.hooks ? this.hooks.ticketVehicle(o) : null;
    const posture = q ? q.posture : Posture.ASSAULT;
    const ft = st.fireteam[o];
    // Where the squad's orders want this soldier: assembly area, attack position, support position or flag.
    const goalR = q ? squadGoal(q, GOAL) : -1;
    // At the objective: inside its radius, or (a squad holding ground with planned fighting positions) anywhere in
    // the planned area. Defenders at posts up to 34 m out used to count as "not there", walk in toward the flag,
    // count as arrived, and walk back out to the post: back and forth for as long as they defended.
    let atObj = goalR >= 0 && ((GOAL[0] - s.pos.x) ** 2 + (GOAL[1] - s.pos.z) ** 2 < (goalR + 6) ** 2 ||
      (q !== null && q.planMode >= 0 && (q.planX - s.pos.x) ** 2 + (q.planZ - s.pos.z) ** 2 < 46 * 46));
    // A rooftop objective still to be taken is only reached on the roof, not standing under it.
    if (atObj && q && q.objective && (q.objective as any).host && q.objective.owner !== s.team && !inCaptureVolume(q.objective, s.pos.x, s.pos.y, s.pos.z, AI_TUNING.captureRadius)) atObj = false;
    const isLeader = q !== null && q.leader === o;
    const crew = s.cls === SoldierClass.CREWMAN || s.cls === SoldierClass.PILOT;
    // Armour, or a helicopter hanging low and slow in reach of a launcher.
    const armorTarget = t !== null && t.kind === 'vehicle' && t.def.armor !== 'soft' &&
      (!t.isAircraft || ((t as VehicleLike).def.kind === 'heli' && t.altitude < 120 && Math.abs(t.speed) < 25));
    const launcherReady = s.launcher !== null && s.launcher.ammo + s.launcher.reserve > 0;
    let aspect = 0;
    if (armorTarget && !(t as VehicleLike).isAircraft) {
      const tv = t as VehicleLike;
      const fy = tv.yaw;
      const toMeX = s.pos.x - tv.pos.x, toMeZ = s.pos.z - tv.pos.z, dm = Math.hypot(toMeX, toMeZ) || 1;
      aspect = Math.acos(clamp((Math.sin(fy) * toMeX + Math.cos(fy) * toMeZ) / dm, -1, 1)); // 0 = we face its front
    }

    // Temperament: a fixed trait per soldier (0 cautious … 1 bold); leaders and the more skilled are a little
    // bolder. It shifts how readily they go to ground, press on, or break, so a squad never reacts as one.
    const bold = clamp01(hash01(o, 991) * 0.75 + (isLeader ? 0.15 : 0) + (a.skill - 1) * 0.4 + 0.08);
    // On the move with a purpose (attack / move order, or heading for a flag to take): a distant enemy is
    // engaged on the move, not a reason to stop; close or suppressing threats still stop the squad.
    const onTask = q !== null && goalR >= 0 && !atObj && !crew && (q.order === Order.ATTACK || q.order === Order.MOVE ||
      (q.order === Order.NONE && q.objective !== null && q.objective.owner !== s.team));
    const marching = onTask && visible && tdist > 150 - 50 * bold && sup < 0.35 && hp > 0.5;

    // --- Scores --------------------------------------------------------------------------
    const sc = SCORES;
    sc.fill(0);
    sc[Action.PATROL] = 0.12;
    if (goalR >= 0 && !atObj && !crew) sc[Action.ADVANCE] = 0.38 + (isLeader ? 0.05 : 0);
    // Final assault: inside 75 m of an enemy / neutral flag the attackers close in with marching fire instead of trading shots.
    const fo = q ? q.objective : null;
    // ...and for a squad that has decided on a final assault (see SquadAndConvoyManager.updateCapture), from further out;
    // free squads taking a flag on their own initiative rush the last 60 m the same way.
    const fd2 = fo ? (fo.x - s.pos.x) ** 2 + (fo.z - s.pos.z) ** 2 : 1e12;
    const rush = q !== null && fo !== null && fo.owner !== s.team && !(fo as any).base && fd2 > 9 * 9 &&
      ((q.order === Order.ATTACK && q.axisDone && (fd2 < 75 * 75 || (time < q.assaultUntil && fd2 < 170 * 170))) ||
       (q.order === Order.NONE && q.vehicle < 0 && (fd2 < 60 * 60 || (time < q.assaultUntil && fd2 < 170 * 170))));
    if (rush) sc[Action.ADVANCE] = Math.max(sc[Action.ADVANCE], 0.74 + (hp > 0.5 ? 0.06 : 0) - 0.35 * sup);
    st.rushing[o] = rush ? 1 : 0;
    if (posture === Posture.REGROUP && !isLeader && leader && leader.alive && !leader.vehicle &&
      (leader.pos.x - s.pos.x) ** 2 + (leader.pos.z - s.pos.z) ** 2 > 15 * 15) sc[Action.REGROUP] = 0.5;
    // Just off a vehicle: first get clear of the hull, then gather at the rally point beside it until most of the
    // squad is together (or 12 s have passed), so it moves on as a squad instead of scattering from the doors.
    if (q !== null && !crew && time - q.dropT < 12 && !q.dropGathered && this.dropGathering(q, s, time)) sc[Action.REGROUP] = time - q.dropT < 4 ? 0.85 : 0.6;
    if (visible) {
      sc[Action.ENGAGE] = marching ? 0.34 : 0.55 + (tdist < 80 ? 0.15 : 0) - 0.25 * sup + (bold - 0.5) * 0.08;
      if (posture === Posture.BOUND && ft !== (q as SquadBlackboard).boundTeam) sc[Action.ENGAGE] += 0.1;
    } else if (t !== null && time - a.lastSeenTime < 6) {
      const overwatch = (posture === Posture.BOUND && q && ft !== q.boundTeam) || (posture === Posture.FLANK && q && ft !== q.flankTeam);
      // Suppression is worth choosing only with our own sighting and a line of fire from here.
      const canSuppress = a.know >= 3 && time >= a.noLineUntil;
      sc[Action.SUPPRESS] = canSuppress ? (overwatch ? 0.62 : 0.3) : 0;
      sc[Action.ENGAGE] = 0.33;
    }
    // Suppress-and-bound: the covering team smokes the defenders' line once, then lays down fire for the bounders.
    if (q && q.capState === 'suppress-and-bound' && ft !== q.boundTeam) {
      if (q.sbSmoke && hasThreat && st.smokeReadyAt[o] <= time && (s.cls === SoldierClass.LEADER || s.cls === SoldierClass.SUPPORT)) { q.sbSmoke = false; this.maybeSmoke(o, hasThreat, tcx, tcz); this.stats.feintSmoke++; }
      if (t !== null && time - a.lastSeenTime < 8 && a.know >= 3) sc[Action.SUPPRESS] = Math.max(sc[Action.SUPPRESS], 0.66);
    }
    // Fire and movement: the bounding team moves (unless pinned), the other fire team covers it.
    if (q && posture === Posture.BOUND && ft === q.boundTeam && !(visible && tdist < 35)) sc[Action.BOUND] = 0.75 - 0.3 * sup;
    if (q && posture === Posture.FLANK && ft === q.flankTeam) sc[Action.FLANK] = 0.7;
    if (threatened) {
      sc[Action.TAKE_COVER] = (0.35 + 0.45 * sup + 0.3 * (1 - hp) + (s.weapon.reloading ? 0.25 : 0)) * (1 - Math.max(0, protection)) * (1.2 - 0.4 * bold);
    }
    if ((hp < 0.35 && threatened) || morale < 0.12 + 0.16 * (1 - bold)) { sc[Action.RETREAT] = 0.75 + Math.max(0, 0.35 - hp); st.wantOut[o] = time + 1.5; }
    if (ammo < 0.2) sc[Action.RESUPPLY] = 0.6 + (0.2 - ammo);
    if (ticket) sc[Action.BOARD] = 0.92;
    // A noise: free squads go and look; soldiers holding a post (defend / hold / support) only for one right by
    // them, otherwise they turn to watch that way from where they are.
    const holdingPost = q !== null && (q.order === Order.DEFEND || q.order === Order.HOLD || q.order === Order.SUPPORT) && q.planMode >= 0;
    if (!visible && heardSlot >= 0 && !t && time - mem.lkpT[heardSlot] < 8 && this.leash(q, mem.lkpX[heardSlot], mem.lkpZ[heardSlot]) &&
      (!holdingPost || (mem.lkpX[heardSlot] - s.pos.x) ** 2 + (mem.lkpZ[heardSlot] - s.pos.z) ** 2 < 25 * 25)) sc[Action.INVESTIGATE] = 0.42;
    st.heardYaw[o] = heardSlot >= 0 && time - mem.lkpT[heardSlot] < 8 ? Math.atan2(mem.lkpX[heardSlot] - s.pos.x, mem.lkpZ[heardSlot] - s.pos.z) : NaN;
    // Milestone 5 investigation (intel.ts): suspicion from heard / seen / found stimuli. With nothing in sight the
    // soldier works the last-known-position cone (each investigator takes his own point on it — no conga line through
    // one doorway); a steady gunner with a tight cone reconnoitres it by fire instead.
    INV_ON[o] = 0;
    const INV = (g as any).ai && (g as any).ai.investigation;
    if (INV && !visible && !t && heardSlot < 0) {
      const susp = INV.suspicion[o], age = time - INV.susT[o];
      if (susp > 0.4 && age < 30 && this.leash(q, INV.susX[o], INV.susZ[o]) && !(holdingPost && (INV.susX[o] - s.pos.x) ** 2 + (INV.susZ[o] - s.pos.z) ** 2 > 40 * 40)) {
        const cr = INV.coneRadius(age), ang = (st.slot[o] * 2.399963 + (o & 3)) % 6.2832;
        INV_X[o] = INV.susX[o] + Math.cos(ang) * cr * 0.6; INV_Z[o] = INV.susZ[o] + Math.sin(ang) * cr * 0.6; INV_ON[o] = 1;
        sc[Action.INVESTIGATE] = Math.max(sc[Action.INVESTIGATE], 0.34 + 0.3 * susp);
        const steady = sup < 0.3 && ammo > 0.4 && (s.cls === SoldierClass.SUPPORT || s.cls === SoldierClass.LEADER || (s as any).role === Role.MARKSMAN);
        if (steady && susp > 0.7 && cr < 22 && a.reconUntil < time && (INV.susX[o] - s.pos.x) ** 2 + (INV.susZ[o] - s.pos.z) ** 2 < 250 * 250) {
          a.reconUntil = time + 2.5; a.reconX = INV.susX[o]; a.reconZ = INV.susZ[o]; a.reconY = g.map.terrain.height(INV.susX[o], INV.susZ[o]) + 1;
          INV.stats.reconByFire++;
        }
      }
    }
    if (danger >= 0) sc[Action.HOLD] = 0.97;
    if (crew && !ticket) sc[Action.CREW_WAIT] = 0.45;
    // Engineering triad / medics (Milestone 3 capability gates): only medics (and special forces) treat wounds;
    // combat mechanics do full vehicle repairs, sappers patch wheels and tyres on wheeled vehicles only.
    const role = (s as any).role ?? 0;
    // Medics: a downed casualty is worth crawling to under moderate fire; light wounds wait for a lull.
    if (can(role, Cap.HEAL) && sup < 0.8) {
      const h = this.findHeal(s);
      st.healTarget[o] = h;
      if (h >= 0) sc[Action.HEAL] = (g.soldiers[h] as any).downed ? 0.88 - 0.25 * sup : (s as any).medTask >= 0 ? 0.86 : sup < 0.5 ? 0.6 : 0;
    }
    if (sup < 0.5) {
      if (repairCeiling(role, false) > 0 && this.findRepair(s) >= 0) sc[Action.REPAIR] = (s as any).repTask >= 0 ? 0.86 : role === Role.MECHANIC ? 0.66 : 0.5;
    }
    // --- Milestone 3: field operations (the candidates come from src/systems/field-ops.js; the gate below decides).
    const FO = (this.game as any).fieldOps;
    if (FO) {
      if (FO.jobOf(o, null) >= 0) sc[Action.BUILD] = 0.62 - 0.3 * sup;
      if (FO.dragJob(o, null) >= 0) sc[Action.DRAG] = 0.93;
      if (FO.escortJob(o, null) >= 0) sc[Action.ESCORT] = 0.7;
      // Milestone 4 field duty (sniper post, CPR, litter, playing dead, vengeance, cope cages, pre-flight, loot...).
      if (FO.dutyOf && FO.dutyOf(o, null) >= 0) sc[Action.DUTY] = FO.dutyScore(o);
      if ((s as any).role === Role.MORTAR && (s as any).skin === Role.MORTAR && (s as any).mortarTarget >= 0 && !(visible && tdist < 60)) sc[Action.MORTAR] = 0.68;
      // Panic: a bounded survival reaction (4–8 s): smoke if he has it, and the nearest hard cover.
      if (FO.panicking(o)) {
        sc[Action.TAKE_COVER] = 0.99;
        if (st.smokeReadyAt[o] <= time && hasThreat) { this.maybeSmoke(o, hasThreat, tcx, tcz); st.smokeReadyAt[o] = Math.max(st.smokeReadyAt[o], time + 30); this.stats.panicSmoke++; }
      }
      // Ambush perimeter / empty-flag ambush: fire discipline until the enemy is in the crossfire.
      // Fire held for concealment — unless the enemy is on top of him, or he is already under effective fire (the
      // concealment is gone; sitting out a firefight only bleeds the squad's nerve). Same rule for every squad.
      if (q && (q as any).holdFireUntil > time && !(visible && tdist < 35) && !(threatened && sup > 0.45)) { sc[Action.ENGAGE] = 0; sc[Action.SUPPRESS] = 0; sc[Action.INVESTIGATE] = 0; if (threatened) sc[Action.TAKE_COVER] = Math.max(sc[Action.TAKE_COVER], 0.5); }
      // CQB geometry: breachers and shock troopers lead the stack; frag prep into a room with a known enemy.
      if (q && (q as any).cqb > 0.5 && ((s as any).role === Role.BREACHER || (s as any).role === Role.SHOCK)) {
        if (sc[Action.ADVANCE] > 0) sc[Action.ADVANCE] += 0.12;
        if (t && tdist < 16 && tdist > 4 && time >= ((s as any).fragAt || 0) && this.urban && this.urban.caution(s.team, a.lastSeenX, a.lastSeenZ, time) > 0.3) {
          (s as any).fragAt = time + 20;
          let friendly = false;
          for (let i = 0; i < q.count; i++) { const m = g.soldiers[q.members[i]]; if (m !== s && m.alive && (m.pos.x - a.lastSeenX) ** 2 + (m.pos.z - a.lastSeenZ) ** 2 < 36) friendly = true; }
          if (!friendly) { (g as any).combat.blast(a.lastSeenX, s.pos.y + 0.6, a.lastSeenZ, 4.5, 95, s, 'FRAG', true); this.stats.fragPrep++; if (FO) FO.stats.fragPrep++; }
        }
      }
    }
    // --- MM1 Destructive Capability Assessment (Q1 + Q5, ai/capability.ts): ρ_pen = P(d) / T_eff of the face he sees.
    MODULE_AIM[o] = 0; FLANK_AIM[o] = 0;
    let tank = false;                                          // armour he must get away from, or can kill
    if (t !== null && t.kind === 'vehicle' && !(t as VehicleLike).isAircraft && (visible || time - a.lastSeenTime < 6 || (time < HUNT_UNTIL[o] && HUNT_ID[o] === this.index(t as VehicleLike)))) {
      const tv = t as VehicleLike;
      const rr = rhoPen(rifle.def.id, tdist, tv, s.pos.x, s.pos.z);
      let rl = launcherReady ? rhoPen((s.launcher as any).def.id, tdist, tv, s.pos.x, s.pos.z) : 0;
      // (from 33 degrees off its nose the flank lies open at a slant: there he reckons with, and aims at, its weaker plate.
      // Aimed at the middle of the hull, the rocket spends itself on the reactive blocks)
      if (launcherReady && tv.def.armor !== 'soft') {
        const rf = rhoFlank((s.launcher as any).def.id, tdist, tv, s.pos.x, s.pos.z, FLANK);
        if (rf > 0 && (rf > rl || aspectZone(tv, s.pos.x, s.pos.z) === 1)) { rl = rf; FLANK_AIM[o] = 1 + FLANK.turret; }
      }
      const cls = classify(Math.max(rr, rl));
      // His rocket does not go through the side it shows him: round its flank with it, behind smoke (huntTank). In front
      // of it he keeps the rocket; once he looks at its side or tail (or has run out of time for more) he fires.
      ROCKET[o] = rl;
      const loaded = launcherReady && (s.launcher as any).ammo > 0;             // (reloading is done in cover)
      if (s.cls === SoldierClass.AT && launcherReady && tv.def.armor !== 'soft' && rl < RHO_DECISIVE && tdist > 40 && hp > 0.3 && time >= HUNT_REST[o]) {
        // (its guns have found him: more smoke, and on. Lying down in the open, or a rocket at the front plate, is his end: six
        // of them in a row do nothing to it there, one or two through the side finish it)
        if (visible && st.suppression[o] > 0.6 && HUNT_ID[o] === this.index(tv)) this.smokeRun(o, q, tv, time);
        sc[Action.AMBUSH] = 0.98;
      }
      if (cls === CapClass.INEFFECTIVE) {
        // Nothing he carries hurts it from here (a rifle on an MBT's plate): no small-arms waste.
        sc[Action.ENGAGE] = 0; sc[Action.SUPPRESS] = 0;
        const fresh = FUTILE_UNTIL[o] < time; // (counted once per hold, not per evaluation)
        if (fresh) capabilityStats.smallArmsHeld++;
        FUTILE_UNTIL[o] = time + 2.5;
        // Designate it for the assets that can (ReconIntelReport + a CAS / anti-armour call), once per 20 s.
        if (visible && time >= DESIGNATE_AT[o]) { DESIGNATE_AT[o] = time + 20; this.designate(s, tv, time); }
        const closing = aspect < 1.2 && tdist < 160; // its front toward us, inside its killing range
        if (closing && tdist < 110) tank = true;
        if (closing && tdist < 110) { const was = st.smokeReadyAt[o]; this.maybeSmoke(o, true, tv.pos.x, tv.pos.z); if (st.smokeReadyAt[o] !== was) capabilityStats.smoked++; }
        if (closing && tdist < 90) { sc[Action.RETREAT] = Math.max(sc[Action.RETREAT], 0.72); if (fresh) capabilityStats.peeled++; }  // break contact (Centre Peel)
        else { sc[Action.TAKE_COVER] = Math.max(sc[Action.TAKE_COVER], 0.58); if (fresh) capabilityStats.ambush++; }               // hold the ambush, concealed
      } else if (cls === CapClass.MODULE_HUNT) {
        // Marginal: running gear, rear deck, optics, ERA plates — not the frontal plate. The AT gunner waits for a
        // flank or rear shot unless it is about to roll over him.
        MODULE_AIM[o] = 1;
        if (launcherReady && visible) tank = true;
      } else if (rl >= RHO_DECISIVE && visible) { // decisive: high Q3
        const at = s.cls === SoldierClass.AT && loaded;
        sc[Action.ENGAGE] = Math.max(sc[Action.ENGAGE], at ? 0.96 : 0.62); tank = true;
        if (at) { sc[Action.DRAG] = Math.min(sc[Action.DRAG], 0.6); sc[Action.HEAL] = Math.min(sc[Action.HEAL], 0.6); sc[Action.DUTY] = Math.min(sc[Action.DUTY], 0.6); }   // (the shot first, the wounded after)
      }
      // (the wait and the walk round it are over, or it is on top of them: whatever the rocket can still break)
      if (loaded && visible && sc[Action.AMBUSH] === 0 && rl < RHO_DECISIVE && rl > 0.3 && s.cls === SoldierClass.AT) { sc[Action.ENGAGE] = Math.max(sc[Action.ENGAGE], tdist < 70 ? 0.92 : 0.76); tank = true; }
      // At its flank, but it is behind something: a little closer, as long as the walk round it has time left.
      if (loaded && !visible && rl >= RHO_DECISIVE && time < HUNT_UNTIL[o] && tdist > 25) sc[Action.AMBUSH] = 0.98;
      // (with the rocket on his shoulder and the tank before him he does not lie down first: the shot is his cover)
      if (s.cls === SoldierClass.AT && loaded && hp > 0.3 && (sc[Action.AMBUSH] > 0 || sc[Action.ENGAGE] > 0.9)) { sc[Action.TAKE_COVER] = Math.min(sc[Action.TAKE_COVER], 0.4); sc[Action.RETREAT] = Math.min(sc[Action.RETREAT], 0.5); }
    }
    // The squad's withdrawal broke down (pinned, or down to a man or two): the nearest cover, nothing else.
    if (q !== null && time < q.coverUntil && !crew && !ticket && danger < 0 && threatened) {
      sc[Action.TAKE_COVER] = 0.95; sc[Action.ADVANCE] = 0; sc[Action.BOUND] = 0; sc[Action.FLANK] = 0; sc[Action.PATROL] = 0; sc[Action.REGROUP] = 0;
      this.maybeSmoke(o, hasThreat, tcx, tcz);
    }
    // Committed to a drill with his squad (squad-play.ts): he does his part of it instead of weighing again, unless
    // something will not wait: a seat, a strike coming in, a casualty in his hands, a shot for his launcher, no ammunition,
    // an enemy right on top of him, or a tank: one coming at him, or one he has a rocket for. Panic takes a man out of an attack, not out of a withdrawal: falling back by turns
    // with somebody covering him is what the frightened need.
    const PL = this.plays;
    if (PL !== null && q !== null && q.play !== Play.NONE && PL.parts.el[o] >= 0 && !tank && !ticket && danger < 0 && !crew && !(visible && tdist < 14) && ammo > 0.04 &&
      !(q.play !== Play.PEEL && FO && FO.panicking(o)) && sc[Action.AMBUSH] === 0 && sc[Action.DRAG] === 0 && sc[Action.HEAL] < 0.8 && sc[Action.DUTY] < 0.7 && sc[Action.MORTAR] === 0 &&
      !(q.play !== Play.PEEL && hp < 0.22)) {
      this.playPart(o, q, a, s, PL.parts, visible, time);
      if (FUTILE_UNTIL[o] > time && a.weaponPref === 0) a.fireMode = 0;
      return;
    }
    // His squad is falling back by turns and he has no turn in it (he was off to a side, or joined late): back with them,
    // not on at the enemy, round his flank or home by another way while they leave.
    // (And for ten seconds after it: the squad gathers behind its middle and covers, before anyone runs for home alone.)
    if (PL !== null && q !== null && (q.play === Play.PEEL ? PL.parts.el[o] < 0 : q.play === Play.NONE && time - q.playPeelT < 10 && q.playWhy === 'done') && !tank && !ticket && danger < 0 && !crew && !(visible && tdist < 14) && sc[Action.AMBUSH] === 0 && sc[Action.DRAG] === 0 &&
      sc[Action.HEAL] < 0.8 && sc[Action.DUTY] < 0.7 && sc[Action.MORTAR] === 0 && (s.pos.x - q.playCX) ** 2 + (s.pos.z - q.playCZ) ** 2 < 150 * 150) {
      this.fallIn(o, q, a, s, PL.parts, visible, time);
      return;
    }
    // Contact just broken: the squad sorts itself out where it has fallen back to, instead of walking straight into the same fire.
    if (q !== null && q.play === Play.NONE && time - q.playPeelT < 12) { sc[Action.ADVANCE] *= 0.2; sc[Action.PATROL] *= 0.2; sc[Action.FLANK] = 0; sc[Action.BOUND] = 0; }
    // Screening armour is for squads on the move or attacking, never for a garrison holding its positions.
    const mobile = !q || q.order === Order.NONE || q.order === Order.ATTACK || q.order === Order.MOVE;
    if (!visible && !crew && mobile && this.findScreenTank(s) !== null) sc[Action.SCREEN] = 0.5;

    // --- Deliberate: Q1–Q5 for each candidate action, best first; Q6 falls through to the next ----------
    const cur = st.action[o];
    // Reward-modulated Micro-MLP: re-weighs each candidate's utility (sign-aware, ×0.5–1.5) from what this soldier
    // has learned this match (src/ai/micro-mlp.ts, src/systems/learning.js). Exactly 1× when learning is off.
    const LS = (g as any).learning;
    if (LS && LS.enabled) LS.modulate(o, s, sc, hp, morale, ammo, threatW, inCover ? clamp01(protection) : 0, visible ? tdist : 1e4, sup, cur, ACTION_COUNT);
    const D = this.delib.begin(o, time, bold, Math.max(sup, 1 - hp));
    // Urban caution bias where he is heading: un-cleared doorways, stairwells and upper floors of a built-up area.
    const cgx = a.hasGoal ? a.goalX : s.pos.x, cgz = a.hasGoal ? a.goalZ : s.pos.z;
    this.caution = this.urban ? Math.max(this.urban.caution(s.team, cgx, cgz, time), 0.6 * this.urban.caution(s.team, s.pos.x, s.pos.z, time)) : 0;
    // Hysteresis keeps the current action — unless it has stagnated (stuck / unreachable goal: Milestone 4 stagnation penalty).
    const stag = stagnationPenalty(time - st.actionStart[o], a.navStatus === 'unreachable' || a.stuckRepeat > 1 ? 0 : 1);
    for (let i = 0; i < ACTION_COUNT; i++) if (sc[i] > 0) D.propose(i, sc[i] + (i === cur ? AI_TUNING.hysteresis - stag : 0));
    let best = -1;
    for (let act = D.next(); act >= 0; act = D.next()) {
      if (this.answerAction(D, o, act, cur, s, a, q, t, visible, tdist, sup, hp, bold, ammo, morale, threatened, protection, inCover,
        threats, hasThreat, tcx, tcz, launcherReady, aspect, heardSlot, ticket, fo, ft, time) === 0) { best = D.choose(act); break; }
    }
    if (best < 0) { D.none(); best = sc[cur] > 0 ? cur : Action.PATROL; }
    if (best !== cur && best !== D.lastIds[0]) this.stats.gateHeld++;
    if (o < 4096) { const b = o * 4; for (let k = 0; k < 4; k++) this.traceBuf[b + k] = k < D.lastN ? (D.lastIds[k] << 3) | D.lastFail[k] : 0xff; }
    if (best !== cur) {
      const urgent = best === Action.HOLD || best === Action.BOARD || (best === Action.RETREAT && hp < 0.25) || (best === Action.TAKE_COVER && sup > 0.7);
      const committed = time < st.commitUntil[o] && sc[cur] > 0;
      if (committed && !urgent && sc[best] - sc[cur] < AI_TUNING.interruptMargin) best = cur;
    }
    if (best !== cur) {
      st.action[o] = best; st.actionStart[o] = time; st.commitUntil[o] = time + ACTION_COMMIT[best];
      st.arrived[o] = 0;
      if (best !== Action.TAKE_COVER && best !== Action.BOUND && best !== Action.ENGAGE) { this.cover.release(st.coverNode[o], o); st.coverNode[o] = -1; }
    }
    st.actionScore[o] = sc[best];
    a.state = ACTION_NAMES[best];
    this.execute(o, best, dtT, hasThreat, tcx, tcz, tdist, visible, armorTarget, aspect, launcherReady, danger, heardSlot, ticket);
    if (FUTILE_UNTIL[o] > time && a.weaponPref === 0) a.fireMode = 0;
    // (Cover posts are reserved per soldier, so only open-ground moves are spaced.)
    if (q && (best === Action.ADVANCE || best === Action.FLANK || best === Action.REGROUP) && !((a.upB ?? -1) >= 0)) this.spaceGoal(o, q, s, a);
    // Taking a flag: a soldier at the capture circle does not step out of it for cover or a better shot (a capture
    // counts bodies in the circle); his moves are kept inside it. Breaking off badly hurt (retreat) still goes.
    if (q && fo && fo.owner !== s.team && best !== Action.RETREAT && best !== Action.BOARD && best !== Action.HOLD &&
      (q.capState === 'in the circle' || q.capState === 'capturing' || q.capState === 'final assault') && fd2 < 20 * 20 && a.hasGoal) {
      const R = AI_TUNING.captureRadius - 3, gx = a.goalX - fo.x, gz = a.goalZ - fo.z, gd = Math.hypot(gx, gz);
      if (gd > R) {
        const x = fo.x + (gx / gd) * R, z = fo.z + (gz / gd) * R;
        if (!g.nav.blocked(x, z)) { a.goalX = x; a.goalZ = z; } else a.hasGoal = false;
        this.stats.circleHolds++;
      }
    }
  }

  /**
   * Q1–Q5 for one candidate action of a soldier (see deliberation.ts). Answers are drawn from what the soldier
   * actually knows: its own sightings and memory, its squad's orders and posture, what squadmates are already
   * doing, its health, ammunition and gear. Returns 0 when the action holds, else the failed question.
   */
  private answerAction(D: Deliberation, o: number, act: number, cur: number, s: SoldierLike, a: AgentLike, q: SquadBlackboard | null,
    t: any, visible: boolean, tdist: number, sup: number, hp: number, bold: number, ammo: number, morale: number, threatened: boolean,
    protection: number, inCover: boolean, threats: any, hasThreat: boolean, tcx: number, tcz: number, launcherReady: boolean, aspect: number,
    heardSlot: number, ticket: VehicleLike | null, fo: FlagLike | null, ft: number, time: number): number {
    const st = this.st;
    const acute = time - this.acuteAt[o] < 1.2 || (visible && tdist < 20) || sup > 0.8;
    const moving = cur === Action.ADVANCE || cur === Action.BOUND || cur === Action.FLANK;
    const stopping = act === Action.TAKE_COVER || act === Action.ENGAGE || act === Action.SUPPRESS || act === Action.INVESTIGATE || act === Action.PATROL;
    // Q2 shared by every stop: a move in progress holds for its minimum commitment (1.5–2 s by temperament).
    const held = moving && stopping && (act as number) !== (cur as number) && !acute && time - st.actionStart[o] < 1.5 + 0.5 * bold;
    // Committed to taking a flag (rushing, final assault, in the circle, or bounding in a suppress-and-bound).
    const committed = q !== null && fo !== null && fo.owner !== s.team && (st.rushing[o] === 1 || q.capState === 'final assault' ||
      q.capState === 'capturing' || q.capState === 'in the circle' || (q.capState === 'suppress-and-bound' && ft === q.boundTeam));
    const rounds = s.rifle.ammo + s.rifle.reserve > 0 ? 1 : 0;
    const lof = time >= a.noLineUntil ? 1 : 0;
    const range = (s.weapon && s.weapon.def && s.weapon.def.range) || 300;
    switch (act) {
      case Action.ENGAGE: {
        const why = visible || (t !== null && time - a.lastSeenTime < 6);
        // Committed attackers answer distant fire on the move; a stop pays only for a close threat.
        const benefit = committed && tdist > 40 && sup < 0.6 && !acute ? 0.2 : tdist < range * (0.8 + 0.4 * bold) ? 1 : 0.35;
        return D.check(why, held ? 0 : 1, benefit, lof || visible ? 1 : 0, rounds);
      }
      case Action.SUPPRESS: {
        const why = t !== null && a.know >= 3;
        // Necessary only while too few squadmates are already firing on that line (bounders need cover anyway).
        const covering = q !== null && ((q.posture === Posture.BOUND && ft !== q.boundTeam) || (q.posture === Posture.FLANK && ft !== q.flankTeam) || q.capState === 'suppress-and-bound');
        const others = q ? this.squadDoing(q, o, Action.SUPPRESS) : 0;
        const need = held ? 0 : covering || others < 2 + Math.round(bold * 2) ? 1 : 0.2;
        // (fire into the doorway / window before going in: more worth it where nothing is cleared yet)
        const benefit = covering ? 1 : committed && !acute ? 0.25 + 0.3 * this.caution : 0.6 + 0.3 * this.caution;
        return D.check(why, need, benefit, lof, ammo > 0.12 ? 1 : 0);
      }
      case Action.TAKE_COVER: {
        // Already well protected: going for other cover does not add anything.
        const need = held ? 0 : inCover && protection > 0.75 && !s.weapon.reloading ? 0.3 : 1;
        const coverGain = st.coverNode[o] >= 0 ? this.cover.protection(st.coverNode[o], threats) : 0.3;
        const benefit = committed && tdist > 40 && sup < 0.6 && coverGain < 0.45 && !acute ? 0.2 : 1;
        // Somewhere to go: a cover post or concealment nearby, or real fire that makes going prone worth it.
        const near = this.cover.grid.query(s.pos.x, s.pos.z, 25, IDS) > 0;
        return D.check(threatened || acute, need, benefit, near || sup > 0.4 ? 1 : 0.3, 1);
      }
      case Action.ADVANCE: {
        // Walking into heavy fire without being committed does not help the squad.
        let benefit = st.rushing[o] === 1 || committed || sup < 0.7 || bold > 0.65 ? 1 : 0.3;
        // Un-cleared rooms and stairwells ahead (urban caution): walking upright into them gains little over
        // bounding with cover; it needs the health to absorb a surprise (Q3, Q5). A final rush still goes.
        const c = this.caution;
        if (c > 0.15) this.stats.cautionChecks++;
        if (st.rushing[o] !== 1) benefit *= 1 - 0.55 * c;
        return D.check(true, 1, benefit, 1, hp > 0.2 + 0.3 * c && (rounds || st.rushing[o] === 1) ? 1 : 0.3);
      }
      case Action.BOUND: case Action.FLANK: {
        // Bounding (one team covers, the other moves corner to corner) is the way through un-cleared rooms.
        const c = this.caution;
        if (c > 0.35) this.stats.cautionBounds++;
        return D.check(q !== null, 1, sup < 0.85 ? Math.min(1, 0.85 + 0.3 * c) : 0.2 + 0.3 * c, 1, rounds && hp > 0.25 ? 1 : 0);
      }
      case Action.RETREAT: {
        const need = threatened || morale < 0.2 || hp < 0.3 ? 1 : 0.4;
        return D.check(true, need, 1, 1, 1);
      }
      case Action.RESUPPLY: {
        // Running for ammo at point blank leaves the squad short a rifle: only once really empty.
        const benefit = visible && tdist < 40 && ammo > 0.04 ? 0.3 : 1;
        return D.check(ammo < 0.2, 1, benefit, 1, 1);
      }
      case Action.BOARD:
        return D.check(ticket !== null, 1, 1, ticket !== null && ticket.alive, 1);
      case Action.INVESTIGATE: {
        // One or two looking is enough; the rest keep their places.
        const others = q ? this.squadDoing(q, o, Action.INVESTIGATE) : 0;
        const need = held ? 0 : others < 2 + Math.round(bold) ? 1 : 0.2;
        return D.check(heardSlot >= 0 || INV_ON[o] === 1, need, hp > 0.45 ? 1 : 0.3, 1, ammo > 0.15 ? 1 : 0);
      }
      case Action.AMBUSH:
        // (on his way round it the smoke or a wall may hide it for a while: he knows where it is)
        return D.check((visible || time < HUNT_UNTIL[o]) && t !== null, 1, tdist < 400 ? 1 : 0.3, 1, launcherReady);
      case Action.REGROUP:
        return D.check(true, 1, !(visible && tdist < 30) || bold > 0.8 ? 1 : 0.4, 1, 1);
      case Action.HEAL: case Action.REPAIR: {
        const others = q ? this.squadDoing(q, o, act) : 0;
        // A downed casualty: the medic goes in under moderate fire (Q3 holds up to 0.8 suppression).
        const ht = act === Action.HEAL ? this.st.healTarget[o] : -1;
        const downed = ht >= 0 && (this.game.soldiers[ht] as any).downed;
        return D.check(true, others < 1 || downed ? 1 : 0.3, sup < 0.5 || (downed && sup < 0.8) ? 1 : 0.3, 1, 1);
      }
      case Action.SCREEN:
        return D.check(true, held ? 0 : 1, !(visible && tdist < 60) ? 1 : 0.4, 1, 1);
      case Action.BUILD:
        // Q1 a site of his squad · Q2 not with an enemy at point blank · Q3 not under heavy fire · Q4/Q5 he is a builder.
        return D.check(true, visible && tdist < 50 ? 0.2 : 1, sup < 0.55 ? 1 : 0.3, 1, hp > 0.3);
      case Action.DRAG:
        // (the rescue itself was weighed through Q1–Q6 when he took it: field-ops dragJob)
        return D.check(true, 1, hp > 0.3 ? 1 : 0.2, 1, 1);
      case Action.ESCORT:
        return D.check(true, visible && tdist < 40 ? 0.3 : 1, 1, 1, 1);
      case Action.MORTAR:
        return D.check(true, others3(this, q, o) < 1 ? 1 : 0.4, sup < 0.6 ? 1 : 0.3, 1, 1);
      case Action.DUTY: {
        // The duty's own answers (field-ops weighed why / need / benefit / outcome / resources for this soldier).
        const FO = (this.game as any).fieldOps;
        if (!FO || !FO.dutyAnswers(o, DUTY_ANS)) return D.check(false, 0, 0, 0, 0);
        return D.check(DUTY_ANS[0], DUTY_ANS[1], DUTY_ANS[2], DUTY_ANS[3], DUTY_ANS[4]);
      }
      default:
        // PATROL, HOLD (danger zone), CREW_WAIT: always grounded; PATROL is everyone's last resort.
        return D.check(true, act === Action.PATROL && held ? 0 : 1, 1, 1, 1);
    }
  }

  /** Squadmates (other than o) currently doing `act`. */
  /** "engage✗benefit → cover✓" for the debug overlay. */
  traceOf(o: number): string {
    if (o >= 4096) return '';
    let out = '';
    for (let k = 0; k < 4; k++) {
      const c = this.traceBuf[o * 4 + k];
      if (c === 0xff) break;
      out += (k ? ' → ' : '') + ACTION_NAMES[c >> 3] + ((c & 7) ? `✗${Q_NAMES[c & 7]}` : '✓');
    }
    return out;
  }

  private squadDoing(q: SquadBlackboard, o: number, act: number): number {
    let n = 0;
    const m = q.members;
    for (let i = 0; i < m.length; i++) { const id = m[i]; if (id >= 0 && id !== o && this.st.action[id] === act && this.game.soldiers[id].alive) n++; }
    return n;
  }

  private execute(o: number, act: number, dtT: number, hasThreat: boolean, tcx: number, tcz: number, tdist: number, visible: boolean,
    armorTarget: boolean, aspect: number, launcherReady: boolean, danger: number, heardSlot: number, ticket: VehicleLike | null): void {
    const g = this.game, s = g.soldiers[o], a = s.ai as AgentLike, st = this.st, time = g.time;
    const q = s.squad as SquadBlackboard | null;
    const obj = q ? q.objective : null;
    a.weaponPref = 0;
    a.lookYaw = NaN;
    const walking = (a as any).walkTo; (a as any).walkTo = null;
    let stance: number = Stance.STAND;
    switch (act) {
      case Action.ENGAGE: {
        // Aimed fire at what we see; suppressive fire only at our own recent sighting. A position known only from
        // a comrade's report or a sound is watched and approached, not shot at; no line from here: stop and move.
        const noLine = time < a.noLineUntil;
        a.fireMode = noLine ? 0 : visible ? 1 : a.know >= 3 ? 2 : 0;
        if (!visible) a.lookYaw = Math.atan2(a.lastSeenX - s.pos.x, a.lastSeenZ - s.pos.z);
        // The launcher (2; 1 would be the rifle): at armour it goes through from here, at what is too close to wait for, at
        // aircraft and soft vehicles; for an AT gunner also when he has had his time to get round it.
        // (a helicopter: the AT man judges for himself, from close by only; nobody else throws a rocket after one)
        if (armorTarget && (a.target as VehicleLike).isAircraft) a.weaponPref = s.cls === SoldierClass.AT ? 0 : 1;
        else if (armorTarget && launcherReady && (ROCKET[o] >= RHO_DECISIVE || tdist < 60 || s.cls === SoldierClass.AT)) a.weaponPref = 2;
        else if (a.target && a.target.kind === 'vehicle' && a.target.def.armor === 'soft' && launcherReady) a.weaponPref = 2;
        // His shot is there now, rocket loaded: he stops and takes it, before he goes back to a post or anywhere else.
        if (a.weaponPref === 2 && visible && !noLine && armorTarget && s.cls === SoldierClass.AT && ROCKET[o] >= RHO_DECISIVE && (s.launcher as any).ammo > 0) { a.hasGoal = false; stance = Stance.CROUCH; break; }
        // Holding a post (defence / hold / support): fight from it. No random shuffles or drifting toward the enemy;
        // a blocked line moves the soldier a few metres along, never more than 10 m from the post.
        const post = this.postOf(o, q);
        if (post >= 0 && q) {
          const px = q.plan.x[post], pz = q.plan.z[post];
          if (noLine && (s.pos.x - px) ** 2 + (s.pos.z - pz) ** 2 < 8 * 8 && !a.hasGoal) {
            const dx = a.lastSeenX - s.pos.x, dz = a.lastSeenZ - s.pos.z, d = Math.hypot(dx, dz) || 1, side = o & 1 ? 1 : -1;
            const x = s.pos.x - (dz / d) * side * 4, z = s.pos.z + (dx / d) * side * 4;
            if (!g.nav.blocked(x, z) && (x - px) ** 2 + (z - pz) ** 2 < 10 * 10) { this.go(a, x, z, false); break; }
          }
          if (!noLine || (s.pos.x - px) ** 2 + (s.pos.z - pz) ** 2 > 10 * 10) {
            if (!this.arrivedAt(s, px, pz, 1.4)) this.go(a, px, pz, false); else if (!a.hasGoal || this.arrivedAt(s, a.goalX, a.goalZ, 1.2)) a.hasGoal = false;
          }
          stance = !a.hasGoal ? q.plan.stance[post] : Stance.STAND;
          break;
        }
        if (noLine && !a.hasGoal) {
          const dx = a.lastSeenX - s.pos.x, dz = a.lastSeenZ - s.pos.z, d = Math.hypot(dx, dz) || 1, side = o & 1 ? 1 : -1;
          const x = s.pos.x + (dx / d) * 6 - (dz / d) * side * 4, z = s.pos.z + (dz / d) * 6 + (dx / d) * side * 4;
          if (!g.nav.blocked(x, z)) { this.go(a, x, z, false); break; }
        }
        const effective = a.weaponPref ? 200 : 140;
        // Leash: no chasing kills away from the task; fight from where the orders put us.
        const chase = this.leash(q, a.lastSeenX, a.lastSeenZ);
        if (tdist > effective && !chase) { if (!this.occupy(o, q, a, s)) a.hasGoal = false; }
        else if (tdist > effective) this.moveViaCover(o, a.lastSeenX, a.lastSeenZ, 22, 0.6, hasThreat, tcx, tcz);
        else if (st.coverNode[o] >= 0) this.go(a, this.cover.x[st.coverNode[o]], this.cover.z[st.coverNode[o]], false);
        else if (time - st.actionStart[o] > 1.5 && rand(st.rng, o) < 0.35 * dtT * 4) {
          // Short lateral shuffles under fire.
          const dx = a.lastSeenX - s.pos.x, dz = a.lastSeenZ - s.pos.z, d = Math.hypot(dx, dz) || 1, side = rand(st.rng, o) < 0.5 ? 1 : -1;
          const x = s.pos.x - (dz / d) * side * 3, z = s.pos.z + (dx / d) * side * 3;
          if (!g.nav.blocked(x, z)) this.go(a, x, z, false); else a.hasGoal = false;
        } else if (!a.hasGoal || this.arrivedAt(s, a.goalX, a.goalZ, 1.2)) a.hasGoal = false;
        stance = !a.hasGoal && (tdist > 80 || (st.coverNode[o] >= 0 && this.cover.isLow(st.coverNode[o]))) ? Stance.CROUCH : Stance.STAND;
        break;
      }
      case Action.SUPPRESS:
        // Suppression needs our own recent sighting and a line of fire from here.
        a.fireMode = time < a.noLineUntil || a.know < 3 ? 0 : 2;
        if (st.coverNode[o] >= 0) this.go(a, this.cover.x[st.coverNode[o]], this.cover.z[st.coverNode[o]], false); else a.hasGoal = false;
        stance = Stance.CROUCH;
        break;
      case Action.TAKE_COVER: {
        if (st.coverNode[o] < 0 || !this.cover.valid(st.coverNode[o])) this.pickCover(o, 24, 0, hasThreat, tcx, tcz, 0, 0);
        const c = st.coverNode[o];
        if (c >= 0) {
          this.go(a, this.cover.x[c], this.cover.z[c], !this.arrivedAt(s, this.cover.x[c], this.cover.z[c], 4));
          const there = this.arrivedAt(s, this.cover.x[c], this.cover.z[c], 1.3);
          stance = there ? (this.cover.isLow(c) || st.suppression[o] > 0.6 ? Stance.CROUCH : Stance.STAND) : Stance.STAND;
          if (there && st.suppression[o] > 0.8) stance = Stance.PRONE;
        } else {
          // No cover nearby: get low.
          a.hasGoal = false;
          stance = st.suppression[o] > 0.5 ? Stance.PRONE : Stance.CROUCH;
        }
        a.fireMode = visible ? 1 : 0;
        if (st.suppression[o] > 0.65) this.maybeSmoke(o, hasThreat, tcx, tcz);
        break;
      }
      case Action.BOUND: {
        const c = st.coverNode[o];
        const needNew = c < 0 || !this.cover.valid(c) || (st.arrived[o] && time - st.actionStart[o] > 1);
        if (needNew && !st.arrived[o]) {
          const ox = obj ? obj.x : tcx, oz = obj ? obj.z : tcz;
          this.pickCover(o, 28, 0.5, hasThreat, tcx, tcz, ox, oz);
        }
        const cn = st.coverNode[o];
        if (cn >= 0) {
          this.go(a, this.cover.x[cn], this.cover.z[cn], true);
          if (this.arrivedAt(s, this.cover.x[cn], this.cover.z[cn], 1.5)) { st.arrived[o] = 1; a.hasGoal = false; stance = Stance.CROUCH; }
        } else if (obj) {
          // No cover in reach: short rush toward the objective instead.
          const dx = obj.x - s.pos.x, dz = obj.z - s.pos.z, d = Math.hypot(dx, dz) || 1;
          this.go(a, s.pos.x + (dx / d) * 15, s.pos.z + (dz / d) * 15, true);
          if (time - st.actionStart[o] > 4) st.arrived[o] = 1;
        } else st.arrived[o] = 1;
        a.fireMode = st.arrived[o] && visible ? 1 : 0;
        break;
      }
      case Action.FLANK:
        if (q) this.go(a, q.flankX, q.flankZ, true);
        a.fireMode = visible && tdist < 40 ? 1 : 0;
        break;
      case Action.RETREAT: {
        this.fallback(o, C2);
        // (Several of a squad breaking off together withdraw as one, by turns: Center Peel, squad-play.ts. This is one man.)
        this.go(a, C2[0], C2[1], true);
        a.fireMode = visible && tdist < 30 ? 1 : 0;
        if (st.suppression[o] > 0.5) this.maybeSmoke(o, hasThreat, tcx, tcz);
        break;
      }
      case Action.RESUPPLY: {
        // Ammunition is physical (Milestone 3): the nearest friendly 10-use crate (a supply zone's pallets or one a
        // truck tossed off its tailgate); within 4 m he takes a charge. None in reach: toward a halted supply truck
        // (its supplier drops one on the radio request below) or the nearest friendly supply zone.
        const LG = (this.game as any).logistics;
        const ci = LG ? LG.nearestCrate(s.team, s.pos.x, s.pos.z, 260, C2) : -1;
        if (ci >= 0) {
          if ((C2[0] - s.pos.x) ** 2 + (C2[1] - s.pos.z) ** 2 < 3.6 * 3.6) { if (LG.useCrate(ci, s)) this.stats.crateUses++; a.hasGoal = false; }
          else this.go(a, C2[0], C2[1], !visible);
        } else {
          // Milestone 5 battlefield scavenging: the gear of the fallen within 60 m, before a long walk to a truck.
          const GP = (g as any).gear, gi = GP ? GP.nearest(s.pos.x, s.pos.z, 60) : -1;
          if (gi >= 0) {
            if ((GP.x[gi] - s.pos.x) ** 2 + (GP.z[gi] - s.pos.z) ** 2 < 2.5 * 2.5) { if (GP.take(gi, s)) this.stats.scavenged++; a.hasGoal = false; }
            else this.go(a, GP.x[gi], GP.z[gi], !visible);
            break;
          }
          const truck = this.hooks ? this.hooks.nearestSupply(s.team, s.pos.x, s.pos.z, 220) : null;
          if (truck) this.go(a, truck.pos.x + 4, truck.pos.z + 4, true);
          else { const f = this.nearestFriendlyFlag(s); if (f) this.go(a, f.x, f.z, true); }
        }
        if (time > st.nextRadioAt[o]) {
          st.nextRadioAt[o] = time + 20;
          this.radio.publish(RadioType.LOGISTICS_REQUEST, s.team, o, q ? q.id : -1, s.pos.x, s.pos.y, s.pos.z, -1, 1, time, Logistics.AMMO);
        }
        a.fireMode = visible ? 1 : 0;
        break;
      }
      case Action.BOARD:
        if (ticket) {
          // The vehicle cannot be reached from here: give the seat up now instead of holding it until it expires.
          // To the seat's door: a carrier's troop door at the back (opened for him), otherwise beside the hull.
          const tv = ticket as any, seatI = this.hooks ? this.hooks.ticketSeat(s) : -1;
          // (a helicopter's ramp is no floor to walk on, vehicles.js _updateDecks: he gets in at its foot as at any back door.
          // Waiting for it to count as down, nobody ever got into the back of the PHT-53K)
          const rampSeat = seatI >= 0 && tv.def.rampDeck && tv.def.kind !== 'heli' && tv.def.seats[seatI].role === 'passenger' && !tv.def.seats[seatI].front;
          if (a.navStatus === 'unreachable' && this.hooks) {
            // (standing by a ramp that is still up, or behind a carrier about to pull out, is waiting, not being lost)
            const waiting = ((tv.loadSpot && seatI > 0) || (rampSeat && (tv.stickAt || !tv.rampDown))) && (tv.pos.x - s.pos.x) ** 2 + (tv.pos.z - s.pos.z) ** 2 < (tv.stickAt ? 250 * 250 : 60 * 60);
            if (!waiting) { this.hooks.abandonTicket(s); a.hasGoal = false; break; }
            (a as any).giveUpT = -100; (a as any).progGX = NaN; a.navStatus = 'moving';
          }
          // A transport plane still taxiing to its loading point: the stick goes there and waits beside the strip.
          if (tv.stickAt && rampSeat && !walking) {
            this.go(a, tv.stickAt.x + ((s.id * 7) % 5 - 2) * 1.6, tv.stickAt.z + ((s.id * 3) % 5 - 2) * 1.6, true);
            a.fireMode = visible && tdist < 50 ? 1 : 0;
            break;
          }
          // The carrier pulls out of its garage bay first: wait beside the spot where its door will be.
          // (its crew goes straight in: without a driver it goes nowhere)
          const backSeat = seatI > 0 && tv.def.seats[seatI].role === 'passenger' && !tv.def.seats[seatI].front;
          if (tv.loadSpot && backSeat && !walking) {
            const L = tv.loadSpot, fx = Math.sin(tv.yaw), fz = Math.cos(tv.yaw), back = tv.def.half[2] + 1.5 - (s.id % 3) * 1.3, side = (s.id & 1 ? 1 : -1) * (tv.def.half[0] + 2.6);
            this.go(a, L.x - fx * back + fz * side, L.z - fz * back - fx * side, true);
            a.fireMode = visible && tdist < 50 ? 1 : 0;
            break;
          }
          if (rampSeat && (tv.rampDown || tv.inHold(s.pos))) {
            // Ramp aircraft, ramp down: up the ramp on his own feet, along the hold to his row, then he sits down.
            const W = tv.boardWalk(seatI);
            // Vehicle first: the stick waits off to the side of the ramp while its vehicle drives up.
            if (tv.cargoPending && !tv.inHold(s.pos)) {
              const side = (s.id & 1 ? 1 : -1) * (5 + (s.id % 3) * 1.2), fx = Math.sin(tv.yaw), fz = Math.cos(tv.yaw);
              this.go(a, W[0].x + fz * side - fx * 1.5, W[0].z - fx * side - fz * 1.5, false);
              (a as any).rampK = 0; a.fireMode = 0;
              break;
            }
            const nearLip = (W[0].x - s.pos.x) ** 2 + (W[0].z - s.pos.z) ** 2 < 3 * 3;
            if (!walking && !nearLip && !tv.inHold(s.pos)) { (a as any).rampK = 0; this.go(a, W[0].x, W[0].z, true); tv.holdDoors(2); a.fireMode = 0; break; }
            let k = Math.min((a as any).rampK | 0, W.length - 1);
            const A = a as any, dk = Math.hypot(W[k].x - s.pos.x, W[k].z - s.pos.z);
            // (the first point, behind the lip, only needs reaching roughly: the stick queues up there)
            if (dk < (k === 0 ? 2.0 : 0.5)) { k++; A.rampBest = 1e9; }
            // No headway for 4 s (blocked by something on the way): on to the next point, or into the seat.
            else if (dk < (A.rampBest ?? 1e9) - 0.3) { A.rampBest = dk; A.rampT = time; }
            else if (time - (A.rampT ?? time) > 4) { k++; A.rampBest = 1e9; A.rampT = time; }
            if (A.rampT === undefined || k === 0 && !walking) A.rampT = time;
            A.rampK = k; tv.holdDoors(2);
            if (k >= W.length) { (a as any).walkTo = null; (a as any).rampK = 0; if (this.hooks) this.hooks.tryBoard(s); }
            else { (a as any).walkTo = W[k]; a.hasGoal = false; }
            a.fireMode = 0;
            break;
          }
          if (seatI >= 0 && tv.def.rearAccess && tv.def.seats[seatI].role === 'passenger' && !tv.def.seats[seatI].front) {
            tv.accessPoint(seatI, _acc);
            this.go(a, _acc.x, _acc.z, true);
            const dd = (_acc.x - s.pos.x) ** 2 + (_acc.z - s.pos.z) ** 2;
            if (dd < 12 * 12) tv.holdDoors(2);
            // (a ramp aircraft is boarded on foot once its ramp is down: wait at its foot for it)
            if (dd < 2.6 * 2.6 && this.hooks && !rampSeat) this.hooks.tryBoard(s);
          } else {
            this.go(a, ticket.pos.x, ticket.pos.z, true);
            const reach = Math.max(ticket.def.half[0], ticket.def.half[2] * 0.5) + 3.4;
            if ((ticket.pos.x - s.pos.x) ** 2 + (ticket.pos.z - s.pos.z) ** 2 < reach * reach && this.hooks) this.hooks.tryBoard(s);
          }
        }
        a.fireMode = visible && tdist < 50 ? 1 : 0;
        break;
      case Action.INVESTIGATE:
        if (heardSlot >= 0) this.go(a, this.memory.lkpX[heardSlot], this.memory.lkpZ[heardSlot], false);
        else if (INV_ON[o]) { this.go(a, INV_X[o], INV_Z[o], false); this.stats.coneSweeps++; stance = Stance.CROUCH; }
        a.fireMode = 0;
        break;
      case Action.AMBUSH:
        // AT discipline: hold the rocket until it shows a flank or rear, and go and get that flank.
        a.weaponPref = 2;
        a.fireMode = 0;
        // (there: flat on the ground, nothing for its gunners to see, until its flank opens to him)
        if (this.huntTank(o, q, s, a, tdist, time)) { if (!a.hasGoal) stance = Stance.PRONE; break; }
        if (st.coverNode[o] < 0) this.pickCover(o, 12, 0, hasThreat, tcx, tcz, 0, 0);
        if (st.coverNode[o] >= 0) this.go(a, this.cover.x[st.coverNode[o]], this.cover.z[st.coverNode[o]], false); else a.hasGoal = false;
        stance = this.foliage.at(s.pos.x, s.pos.z) > 0.4 ? Stance.PRONE : Stance.CROUCH;
        break;
      case Action.SCREEN: {
        const tank = this.findScreenTank(s);
        if (tank) {
          const k = st.slot[o] % 8, h = tank.yaw, cs = Math.cos(h), sn = Math.sin(h);
          const lx = SCREEN_X[k], lz = SCREEN_Z[k];
          this.go(a, tank.pos.x + cs * lx + sn * lz, tank.pos.z - sn * lx + cs * lz, Math.hypot(tank.pos.x - s.pos.x, tank.pos.z - s.pos.z) > 15);
        }
        a.fireMode = visible ? 1 : 0;
        break;
      }
      case Action.HOLD: {
        // Danger close: step out of the friendly impact zone and wait.
        const dz = this.radio;
        const cx = dz.dangerX[danger], cz = dz.dangerZ[danger], r = dz.dangerR[danger] + 18;
        const dx = s.pos.x - cx, dzz = s.pos.z - cz, d = Math.hypot(dx, dzz) || 1;
        if (d < r) this.go(a, cx + (dx / d) * r, cz + (dzz / d) * r, true); else a.hasGoal = false;
        a.fireMode = visible ? 1 : 0;
        stance = d >= r ? Stance.CROUCH : Stance.STAND;
        break;
      }
      case Action.REGROUP: {
        if (q && time - q.dropT < 12 && !q.dropGathered) {
          // Post-dismount rally: a loose wedge around the rally point, facing the way the squad is going.
          this.formationSlot(o, q.dropX, q.dropZ, q.heading, C2);
          if (st.slot[o] === 0 || g.nav.blocked(C2[0], C2[1])) { C2[0] = q.dropX; C2[1] = q.dropZ; }
          if (!this.arrivedAt(s, C2[0], C2[1], 2)) this.go(a, C2[0], C2[1], true); else a.hasGoal = false;
          a.fireMode = visible ? 1 : 0;
          break;
        }
        const l = q && q.leader >= 0 ? g.soldiers[q.leader] : null;
        if (l) this.formationSlot(o, l.pos.x, l.pos.z, q ? q.heading : 0, C2), this.keepSlot(o, a, l, C2), this.go(a, C2[0], C2[1], Math.hypot(l.pos.x - s.pos.x, l.pos.z - s.pos.z) > 40);
        a.fireMode = visible ? 1 : 0;
        break;
      }
      case Action.REPAIR: {
        const vid = this.findRepair(s);
        st.repairTarget[o] = vid;
        if (vid >= 0) {
          const v = g.vehicles.list[vid];
          this.go(a, v.pos.x + v.def.half[0] + 1.5, v.pos.z, false);
          const role = (s as any).role ?? 0;
          const ceil = repairCeiling(role, (v.def as any).maxSteer === 0);
          const mods = modulesDamaged(v);
          if ((v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2 < 49 && (v.health < v.def.health * ceil || mods)) {
            v.repair(mods ? v.def.health * repairRate(role) * dtT : Math.min(v.def.health * ceil - v.health, v.def.health * repairRate(role) * dtT));
            this.stats.repairs++;
          }
        }
        a.fireMode = visible ? 1 : 0;
        stance = Stance.CROUCH;
        break;
      }
      case Action.HEAL: {
        const mid = this.findHeal(s);
        st.healTarget[o] = mid;
        if (mid >= 0) {
          const m = g.soldiers[mid];
          this.go(a, m.pos.x + 0.8, m.pos.z, true);
          if ((m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2 < 9) {
            m.health = Math.min((g as any).fieldOps ? (g as any).fieldOps.healCap(m, s) : 100, m.health + 12 * dtT);
            if ((g as any).fieldOps) (g as any).fieldOps.social.event(mid, o, 5, dtT * 0.08); // HEALED_ME
          }
        }
        a.fireMode = visible ? 1 : 0;
        stance = Stance.CROUCH;
        break;
      }
      case Action.BUILD: {
        const FO = (g as any).fieldOps;
        if (FO && FO.jobOf(o, C2) >= 0) {
          if (!this.arrivedAt(s, C2[0], C2[1], 4)) this.go(a, C2[0], C2[1], false);
          else { a.hasGoal = false; FO.work(o, dtT); }
        }
        a.fireMode = visible ? 1 : 0;
        stance = Stance.CROUCH;
        break;
      }
      case Action.DRAG: {
        const FO = (g as any).fieldOps;
        if (FO && FO.dragGoal(o, C2)) this.go(a, C2[0], C2[1], true);
        a.fireMode = 0;
        stance = Stance.CROUCH;
        break;
      }
      case Action.ESCORT: {
        const FO = (g as any).fieldOps;
        const p = FO ? FO.escortJob(o, C2) : -1;
        if (p >= 0) { const pw = g.soldiers[p]; this.go(a, pw.pos.x - 2.5, pw.pos.z - 2.5, false); }
        a.fireMode = visible ? 1 : 0;
        break;
      }
      case Action.DUTY: {
        const FO = (g as any).fieldOps;
        const k = FO ? FO.dutyOf(o, DUTY_POS) : -1;
        if (k >= 0) {
          const r = DUTY_POS[6] || 2.5;
          // A duty upstairs: arrived only on the right level of that building (floors.ts routes there).
          const upB = DUTY_POS[2], upK = DUTY_POS[8] || 1, fl = (this.game as any).floors;
          const level = upB < 0 || !fl || fl.currentLevel(upB, s) === upK;
          if (!this.arrivedAt(s, DUTY_POS[0], DUTY_POS[1], r) || !level) { this.go(a, DUTY_POS[0], DUTY_POS[1], DUTY_POS[5] > 0); if (upB >= 0) { a.upB = upB; a.upK = upK; } }
          else { a.hasGoal = false; if (upB >= 0) { a.upB = upB; a.upK = upK; } FO.dutyWork(o, dtT); }
          if (!Number.isNaN(DUTY_POS[7])) a.lookYaw = DUTY_POS[7];
          a.fireMode = DUTY_POS[4] > 0 && visible ? 1 : 0;
          stance = DUTY_POS[3] | 0;
        }
        break;
      }
      case Action.MORTAR: {
        // Emplaced: the tube is set up where he stands (field-ops fires it on the observed cluster).
        a.hasGoal = false; a.fireMode = 0;
        stance = Stance.CROUCH;
        break;
      }
      case Action.CREW_WAIT: {
        // Stand by the vehicle that needs a crew; otherwise hold near the crew squad's base.
        if (this.hooks && this.hooks.crewPost(s, C2)) {
          if (!this.arrivedAt(s, C2[0], C2[1], 3)) this.go(a, C2[0], C2[1], Math.hypot(C2[0] - s.pos.x, C2[1] - s.pos.z) > 40);
          else a.hasGoal = false;
          a.fireMode = visible ? 1 : 0;
          break;
        }
        const f = obj || this.nearestFriendlyFlag(s);
        if (f && (!a.hasGoal || this.arrivedAt(s, a.goalX, a.goalZ, 2))) {
          const ang = rand(st.rng, o) * Math.PI * 2, r = 8 + rand(st.rng, o) * 14;
          this.go(a, f.x + Math.cos(ang) * r, f.z + Math.sin(ang) * r, false);
        }
        a.fireMode = visible ? 1 : 0;
        break;
      }
      case Action.ADVANCE: {
        const gr = q ? squadGoal(q, GOAL) : -1;
        if (gr >= 0) {
          const ox = GOAL[0], oz = GOAL[1];
          const leader = q && q.leader >= 0 ? g.soldiers[q.leader] : null;
          let gx: number, gz: number;
          // The leader waits a little for stragglers (not under fire, not for ever); stragglers hurry to catch up.
          if (q && leader === s && !visible && this.waitForStragglers(q, s, ox, oz, time)) {
            a.hasGoal = false; a.lookYaw = Math.atan2(q.lagX - s.pos.x, q.lagZ - s.pos.z); a.fireMode = 0;
            break;
          }
          const dL2 = leader ? (leader.pos.x - s.pos.x) ** 2 + (leader.pos.z - s.pos.z) ** 2 : 1e12;
          const lagging = q !== null && leader !== null && leader !== s && leader.alive && !leader.vehicle && dL2 > 30 * 30;
          // The leader sets a pace the squad can hold: no running off while anyone on foot trails by more than 30 m.
          let trail = false;
          if (q && leader === s) for (let i = 0; i < q.count && !trail; i++) { const m = g.soldiers[q.members[i]]; if (m !== s && m.alive && !m.vehicle && (m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2 > 30 * 30) trail = true; }
          // Stragglers catch up with the leader (not off to the goal on their own) unless the leader is very far away;
          // a member already further along than a distant leader (dropped ahead) does not walk back:
          // it waits there for the leader to come up for a while after the drop, then goes on to the goal.
          const ahead = leader !== null && leader !== s && dL2 > 50 * 50 &&
            (ox - s.pos.x) ** 2 + (oz - s.pos.z) ** 2 < ((ox - leader.pos.x) ** 2 + (oz - leader.pos.z) ** 2) * 0.6;
          if (ahead && q && time - q.dropT < 40 && !visible) {
            a.hasGoal = false; a.lookYaw = Math.atan2(ox - s.pos.x, oz - s.pos.z); a.fireMode = 0; this.stats.aheadWaits++;
            break;
          }
          if (!leader || leader === s || !leader.alive || leader.vehicle || dL2 > 220 * 220 || ahead) {
            // Leaders (and stragglers) head for the goal, fanned out around it.
            const k = st.slot[o], ang = k * 2.4, r = Math.min(gr * 0.7, 4 + (k % 4) * 2.2);
            gx = ox + Math.cos(ang) * r; gz = oz + Math.sin(ang) * r;
          } else {
            // Members keep their own corridor off the leader's path instead of a single-file line.
            this.corridorSlot(o, leader.pos.x, leader.pos.z, q ? q.heading : 0, C2);
            this.keepSlot(o, a, leader, C2);
            gx = C2[0]; gz = C2[1];
          }
          if (this.radio.inDangerZone(s.team, gx, gz, 15, time) >= 0) { a.hasGoal = false; break; }
          const rushing = st.rushing[o] === 1;
          // A rooftop objective (MIKE): within 80 m, the goal is on the roof, reached by the stairs (floors.ts).
          const fl = q ? q.objective as any : null, floors = (g as any).floors;
          // The capture volume of a rooftop objective is its roof: the top level of the host building (every flight).
          const roofK = fl && fl.host && fl.hostIndex >= 0 && floors && floors.top ? Math.max(1, floors.top(fl.hostIndex)) : 1;
          const roof = fl && fl.host && fl.host.state < 2 && fl.hostIndex >= 0 && floors && floors.ok(fl.hostIndex, a, roofK) &&
            (fl.x - s.pos.x) ** 2 + (fl.z - s.pos.z) ** 2 < 80 * 80 && fl.owner !== s.team;
          if (rushing || roof) {
            // Into the flag circle, spread around it, firing on the move (on a roof: within 3.5 m of the pole).
            const k = st.slot[o], ang = k * 2.4, r = roof ? 1.5 + (k % 3) * 1 : 3 + (k % 4) * 2.5;
            gx = ox + Math.cos(ang) * r; gz = oz + Math.sin(ang) * r;
          }
          this.go(a, gx, gz, lagging || (!rushing && !trail && Math.hypot(ox - s.pos.x, oz - s.pos.z) > 30));
          if (roof) { a.upB = fl.hostIndex; a.upK = roofK; this.stats.roofAssaults++; }
          // Marching fire: shooting at what is in sight while still moving on.
          a.fireMode = rushing ? (visible ? 1 : a.target && time - a.lastSeenTime < 4 ? 2 : 0) : visible && tdist < 230 ? 1 : 0;
          break;
        }
        a.fireMode = 0;
        break;
      }
      default: {
        // At the goal: take the planned fighting position and watch the threat axis.
        if (this.occupy(o, q, a, s)) { a.fireMode = 0; stance = this.occupyStance; break; }
        // PATROL around the objective.
        const f = obj;
        if (f && (!a.hasGoal || this.arrivedAt(s, a.goalX, a.goalZ, 1.5))) {
          // (an objective across the water has no walking route: patrol where we are until a lift comes)
          const nav = g.nav as any, across = nav.sameLandmass && !nav.sameLandmass(s.pos.x, s.pos.z, f.x, f.z);
          const cx = across ? s.pos.x : f.x, cz = across ? s.pos.z : f.z;
          const ang = rand(st.rng, o) * Math.PI * 2, r = 3 + rand(st.rng, o) * 11;
          const x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r;
          if (!g.nav.blocked(x, z)) this.go(a, x, z, false);
        }
        a.fireMode = 0;
      }
    }
    // Prone under heavy suppression when holding still (any action), crouch when firing from range.
    if (!a.hasGoal && st.suppression[o] > 0.8 && act !== Action.ENGAGE) stance = Stance.PRONE;
    // Milestone 5: above 0.55 suppression the stance target is forced down (crouch, prone when still and pinned).
    if (st.suppression[o] > SUPPRESSION.heavy && stance === Stance.STAND && act !== Action.ADVANCE && act !== Action.RETREAT && !(act === Action.AMBUSH && a.hasGoal && time < HUNT_UNTIL[o])) stance = Stance.CROUCH;   // (a dash round a tank is run, not crept)
    const moving = a.hasGoal && !this.arrivedAt(s, a.goalX, a.goalZ, 1.5);
    // Nothing going on (no enemy seen for 25 s, nothing heard, not under fire): no crouching about for no reason.
    // Field duties used to default to a crouch (prep, looting, welding, carrying...): upright on the way, a knee
    // while working at the spot. Mortar crews keep to their tube.
    {
      const tNow = this.game.time;
      const calm = !(a.target && tNow - a.lastSeenTime < 25) && st.suppression[o] < 0.12 && Number.isNaN(st.heardYaw[o]);
      if (stance === Stance.CROUCH && act !== Action.MORTAR) {
        if (act === Action.DUTY && !moving) stance = calm ? Stance.KNEEL : stance;
        else if (calm) stance = Stance.STAND;
      }
    }
    // Holding still and shooting from a crouch: most take a knee (steadier), unless low cover needs the crouch.
    if (!moving && stance === Stance.CROUCH && a.fireMode === 1 && (o % 3) !== 0) stance = Stance.KNEEL;
    s.stance = moving && (stance === Stance.PRONE || stance === Stance.KNEEL) ? Stance.CROUCH : stance;
  }

  // ---------------------------------------------------------------- squad plays

  /** One man's part in his squad's play: his turn to move, or to lie still and fire so that the others can. */
  private playPart(o: number, q: SquadBlackboard, a: AgentLike, s: SoldierLike, P: PlayParts, visible: boolean, time: number): void {
    const st = this.st, sup = st.suppression[o], march = q.play === Play.MARCH, back = q.play === Play.PEEL, moves = march || P.el[o] === (q.playTurn & 1);
    (a as any).walkTo = null; a.weaponPref = 0; a.lookYaw = Math.atan2(q.playEX - s.pos.x, q.playEZ - s.pos.z);
    let act: number, stance: number = Stance.STAND;
    if (moves && P.turn[o] !== q.playTurn) { P.turn[o] = q.playTurn; P.there[o] = this.playSpot(o, q, s, P, march, back, time) ? 0 : 1; }
    if (march && !P.there[o] && this.arrivedAt(s, P.x[o], P.z[o], 9) && !this.playSpot(o, q, s, P, march, back, time)) P.there[o] = 1;
    // (a mover the fire has caught in the open goes to ground where he is)
    if (moves && !march && !P.there[o] && (this.arrivedAt(s, P.x[o], P.z[o], 1.5) || sup > 0.85)) P.there[o] = 1;
    if (moves && !P.there[o]) {
      act = march ? Action.ADVANCE : back ? Action.RETREAT : Action.BOUND;
      this.go(a, P.x[o], P.z[o], !march);
      a.fireMode = 0;
      if (march) this.playFire(o, q, a, s, P, visible, time);
      else if (back && sup > 0.5) this.maybeSmoke(o, true, q.playEX, q.playEZ);
    } else {
      act = visible ? Action.ENGAGE : Action.SUPPRESS;
      a.hasGoal = false; a.sprint = false;
      stance = sup > 0.7 ? Stance.PRONE : (o % 3) !== 0 ? Stance.KNEEL : Stance.CROUCH;
      this.playFire(o, q, a, s, P, visible, time);
      // Nothing to be hit from here (a wall or a bank in the way): a few steps to the side of his lane.
      if (time < a.noLineUntil && sup < 0.7) {
        const k = (o & 1 ? 1 : -1) * 4, x = s.pos.x + q.playAZ * k + q.playAX * 2, z = s.pos.z - q.playAX * k + q.playAZ * 2;
        if (!this.game.nav.blocked(x, z)) { this.go(a, x, z, false); stance = Stance.STAND; a.noLineUntil = time; }
      }
    }
    if (st.action[o] !== act) { st.action[o] = act; st.actionStart[o] = time; }
    st.commitUntil[o] = time + 0.8; st.actionScore[o] = 0.9;
    a.state = ACTION_NAMES[act];
    s.stance = stance;
  }

  /** Outside the withdrawal his squad is making: he gets behind its middle, then faces the enemy and covers like the rest. */
  private fallIn(o: number, q: SquadBlackboard, a: AgentLike, s: SoldierLike, P: PlayParts, visible: boolean, time: number): void {
    const st = this.st, ax = q.playAX, az = q.playAZ, dx = s.pos.x - q.playCX, dz = s.pos.z - q.playCZ, along = dx * ax + dz * az, side = clamp(dx * az - dz * ax, -25, 25);
    (a as any).walkTo = null; a.weaponPref = 0; a.lookYaw = Math.atan2(q.playEX - s.pos.x, q.playEZ - s.pos.z);
    let act: number = Action.RETREAT, stance: number = Stance.STAND;
    const x = q.playCX - ax * 16 + az * side, z = q.playCZ - az * 16 - ax * side;
    if (along > -9 && !this.game.nav.blocked(x, z)) { this.go(a, x, z, true); a.fireMode = 0; }
    else {
      act = visible ? Action.ENGAGE : Action.SUPPRESS;
      a.hasGoal = false; a.sprint = false; stance = st.suppression[o] > 0.7 ? Stance.PRONE : Stance.CROUCH;
      this.playFire(o, q, a, s, P, visible, time);
    }
    if (st.action[o] !== act) { st.action[o] = act; st.actionStart[o] = time; }
    st.commitUntil[o] = time + 0.8; st.actionScore[o] = 0.9;
    a.state = ACTION_NAMES[act];
    s.stance = stance;
  }

  /** Fire as part of a play: at whoever he sees, at where he last saw them, else at the squad's known contact if his line there is open. */
  private playFire(o: number, q: SquadBlackboard, a: AgentLike, s: SoldierLike, P: PlayParts, visible: boolean, time: number): void {
    if (visible) { a.fireMode = 1; return; }
    if (a.target && a.know >= 3 && time - a.lastSeenTime < 8 && time >= a.noLineUntil) { a.fireMode = 2; return; }
    a.fireMode = 0;
    const dx = q.playEX - s.pos.x, dz = q.playEZ - s.pos.z, d = Math.hypot(dx, dz);
    if (d > 200 || d < 8) return;
    const y = this.game.map.terrain.height(q.playEX, q.playEZ) + 1;
    if (time - P.lineT[o] > 1) {
      // (as for any suppressive fire: the first stretch must be clear, or the rounds go into the bank in front of him)
      const e = s.pos.y + (s.stance === Stance.STAND ? 1.55 : 1.05), k = Math.min(1, 14 / d);
      P.lineT[o] = time; P.line[o] = (this.game as any).physics.losClear(s.pos.x, e, s.pos.z, s.pos.x + dx * k, e + (y - e) * k, s.pos.z + dz * k) ? 1 : 0;
    }
    if (P.line[o]) { a.reconX = q.playEX; a.reconY = y; a.reconZ = q.playEZ; a.reconUntil = time + 0.4; }
  }

  /** Where this turn takes him: past the men who cover him, in his own lane, behind something if there is anything. False: nowhere to go. */
  private playSpot(o: number, q: SquadBlackboard, s: SoldierLike, P: PlayParts, march: boolean, back: boolean, time: number): boolean {
    const ax = q.playAX, az = q.playAZ, S = this.game.soldiers, nav = this.game.nav, along = (x: number, z: number) => (x - q.playCX) * ax + (z - q.playCZ) * az;
    const me = along(s.pos.x, s.pos.z), side = (s.pos.x - q.playCX) * az - (s.pos.z - q.playCZ) * ax;
    let far: number;
    if (march) {
      const f = q.objective; far = f ? Math.min(22, Math.max(0, along(f.x, f.z) - me)) : 22;
      if (far < 4) return false;
    } else {
      let front = back ? 1e9 : -1e9;
      for (let i = 0; i < q.count; i++) { const m = q.members[i]; if (P.el[m] < 0 || P.el[m] === P.el[o]) continue; const k = along(S[m].pos.x, S[m].pos.z); front = back ? Math.min(front, k) : Math.max(front, k); }
      if (Math.abs(front) > 1e8) front = me;
      far = back ? -clamp(me - front + 9, 12, 22) : Math.min(clamp(front + 9 - me, 9, 19), Math.hypot(q.playEX - s.pos.x, q.playEZ - s.pos.z) - 22);
      if (!back && far < 5) return false;
    }
    const lane = clamp(P.lane[o] - side, -6, 6);
    for (let i = 0; i < 6; i++) {
      const k = far * (i < 3 ? 1 : 0.6), w = i % 3 === 0 ? lane : lane + (i % 3 === 1 ? 5 : -5), x = s.pos.x + ax * k + az * w, z = s.pos.z + az * k - ax * w;
      if (nav.blocked(x, z)) continue;
      P.x[o] = x; P.z[o] = z;
      if (!march) {
        let best = -1, bs = 0.15; const n = Math.min(24, this.cover.grid.query(x, z, 6, IDS));
        for (let j = 0; j < n; j++) {
          const c = IDS[j]; if (this.cover.floor[c] || !this.cover.valid(c) || !this.cover.available(c, o, time)) continue;
          const v = this.cover.protection(c, this.threats) - Math.hypot(this.cover.x[c] - x, this.cover.z[c] - z) / 15; if (v > bs) { bs = v; best = c; }
        }
        this.cover.release(this.st.coverNode[o], o); this.st.coverNode[o] = best;
        if (best >= 0) { this.cover.reserve(best, o, time + 10); P.x[o] = this.cover.x[best]; P.z[o] = this.cover.z[best]; }
      }
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- helpers

  /** Stance chosen by the last successful occupy(). */
  private occupyStance: number = Stance.CROUCH;

  /**
   * Moves to (or stays at) this soldier's planned fighting position and sets
   * the direction to watch. False when the squad has no position plan.
   */
  private occupy(o: number, q: SquadBlackboard | null, a: AgentLike, s: SoldierLike): boolean {
    if (!q || q.planMode < 0) return false;
    let k = -1;
    for (let i = 0; i < q.count; i++) if (q.members[i] === o) { k = i; break; }
    if (k < 0 || k >= q.plan.count) return false;
    const px = q.plan.x[k], pz = q.plan.z[k];
    // A post upstairs: reached by the stairs (floors.ts); arrived only once actually up there.
    const node = q.plan.node[k], upB = node >= 0 && this.cover.floor[node] ? this.cover.bld[node] : -1;
    const floors = (this.game as any).floors;
    const there = this.arrivedAt(s, px, pz, upB >= 0 ? 0.9 : 1.4) && (upB < 0 || (floors && floors.isUp(upB, s)));
    if (!there && upB >= 0 && floors && !floors.ok(upB, a)) {
      // The stairs to that post did not work out for this soldier (blocked, collapsed): hold where it is.
      a.hasGoal = false; this.occupyStance = Stance.CROUCH;
    } else if (!there) {
      this.go(a, px, pz, upB < 0 && Math.hypot(px - s.pos.x, pz - s.pos.z) > 25); a.upB = upB; this.occupyStance = Stance.STAND;
      if (upB >= 0) this.stats.upperMoves++;
    }
    else {
      a.hasGoal = false; this.occupyStance = q.plan.stance[k];
      // Quiet for a while at the post: now and then stand up to look over the position, then get down again
      // (per soldier, out of step with the others; never while there is anything to shoot at).
      const time = this.game.time, quiet = !(a.target && time - a.lastSeenTime < 20) && this.st.suppression[o] < 0.1;
      if (quiet && this.occupyStance !== Stance.STAND && hash01(o, Math.floor((time + o * 3.7) / 14)) < 0.3) this.occupyStance = Stance.STAND;
    }
    // Something heard nearby: watch that way from the post instead of the planned sector.
    a.lookYaw = Number.isNaN(this.st.heardYaw[o]) ? q.plan.yaw[k] : this.st.heardYaw[o];
    return true;
  }

  /** Index of this soldier's post in its squad's position plan, when the squad holds ground (else -1). */
  private postOf(o: number, q: SquadBlackboard | null): number {
    if (!q || q.planMode < 0 || !(q.order === Order.DEFEND || q.order === Order.HOLD || q.order === Order.SUPPORT)) return -1;
    for (let i = 0; i < q.count && i < q.plan.count; i++) if (q.members[i] === o) return i;
    return -1;
  }

  /** Is (x, z) within the squad's task area (or close to the squad itself)? Squads without orders roam freely. */
  private leash(q: SquadBlackboard | null, x: number, z: number): boolean {
    if (!q || q.order === Order.NONE) return true;
    if ((x - q.cx) ** 2 + (z - q.cz) ** 2 < 45 * 45) return true;
    const r = q.order === Order.ATTACK ? 90 : q.order === Order.MOVE || q.order === Order.AIRLIFT ? 35 : 60;
    return (x - q.destX) ** 2 + (z - q.destZ) ** 2 < r * r;
  }

  private go(a: AgentLike, x: number, z: number, sprint: boolean): void {
    a.goalX = x; a.goalZ = z; a.hasGoal = true; a.sprint = sprint; a.upB = -1; a.upK = 1;
  }

  private arrivedAt(s: SoldierLike, x: number, z: number, r: number): boolean {
    return (s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < r * r;
  }

  /** Post-dismount: whether this soldier should still gather at the squad's rally point. */
  private dropGathering(q: SquadBlackboard, s: SoldierLike, time: number): boolean {
    if (s.vehicle) return false;
    const dx = s.pos.x - q.dropX, dz = s.pos.z - q.dropZ;
    // Too far to be part of the drop (left behind at the pick-up): no use walking to the rally point.
    if (dx * dx + dz * dz > 60 * 60) return false;
    // Still beside the vehicle: get clear first.
    const v = q.dropV >= 0 ? this.game.vehicles.list[q.dropV] : null;
    if (v && time - q.dropT < 4 && (v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2 < (v.def.half[2] + 4) ** 2) return true;
    let n = 0, near = 0;
    for (let i = 0; i < q.count; i++) {
      const m = this.game.soldiers[q.members[i]];
      if (!m.alive || m.vehicle) continue;
      const ex = m.pos.x - q.dropX, ez = m.pos.z - q.dropZ, e2 = ex * ex + ez * ez;
      if (e2 > 60 * 60) continue;
      n++; if (e2 < 12 * 12) near++;
    }
    if (n === 0 || near >= Math.ceil(n * 0.7)) { q.dropGathered = true; this.stats.dropRegrouped++; return false; }
    return true;
  }

  /**
   * Squad cohesion on the move: when a third of the squad on foot has fallen more than 45 m behind the leader
   * (and the goal is still some way off), the leader stops and looks back for up to 15 s, then goes on (and does
   * not wait again for 40 s). Writes the stragglers' centroid to q.lagX / q.lagZ.
   */
  private waitForStragglers(q: SquadBlackboard, s: SoldierLike, gx: number, gz: number, time: number): boolean {
    if (time < q.waitCool || (gx - s.pos.x) ** 2 + (gz - s.pos.z) ** 2 < 50 * 50 || q.contactCentroid(time, 6, C2) > 0) { q.waitSince = 0; return false; }
    let lag = 0, n = 0, lx = 0, lz = 0;
    for (let i = 0; i < q.count; i++) {
      const m = this.game.soldiers[q.members[i]];
      if (!m.alive || m.vehicle || m === s) continue;
      n++;
      if ((m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2 > 45 * 45) { lag++; lx += m.pos.x; lz += m.pos.z; }
    }
    if (n === 0 || lag < Math.max(1, Math.ceil(n / 3))) {
      if (q.waitSince > 0) { q.waitSince = 0; q.waitCool = time + 10; }
      return false;
    }
    if (q.waitSince === 0) { q.waitSince = time; this.stats.cohesionWaits++; }
    if (time - q.waitSince > 15) { q.waitSince = 0; q.waitCool = time + 40; return false; }
    q.lagX = lx / lag; q.lagZ = lz / lag;
    return true;
  }

  /**
   * Persistent movement corridor: each soldier keeps its own lateral offset (−12…+12 m, fixed per soldier) and a
   * 2–4 m stagger behind the leader — a loose skirmish line in the open — compressed to a staggered double file
   * (±1.8 m) on roads and streets.
   */
  private corridorSlot(o: number, lx: number, lz: number, heading: number, out: Float32Array): void {
    const k = this.st.slot[o], road = this.game.map.terrain.roadAt(lx, lz) > 0.3;
    const side = k % 2 === 1 ? 1 : -1, rank = Math.ceil(k / 2);
    const lat = road ? side * 1.8 : (hash01(o, 77) * 2 - 1) * 12;
    const back = road ? 3.5 * k : 2 + hash01(o, 78) * 2 + rank * 1.5;
    const cs = Math.cos(heading), sn = Math.sin(heading);
    let x = lx + cs * lat - sn * back, z = lz - sn * lat - cs * back;
    if (this.game.nav.blocked(x, z)) { x = lx + cs * lat * 0.3 - sn * back; z = lz - sn * lat * 0.3 - cs * back; }
    out[0] = x; out[1] = z;
  }

  /**
   * A slot beside a leader who is standing still stays where it is: the squad's heading and middle shift a little all the
   * time, and the slots with them. Less than 3 m is no reason to get up and go.
   */
  private keepSlot(o: number, a: AgentLike, leader: SoldierLike, out: Float32Array): void {
    const act = this.st.action[o];
    if (!a.hasGoal || (act !== Action.ADVANCE && act !== Action.REGROUP) || leader.speed > 0.6 || (a.upB ?? -1) >= 0) return;
    if ((a.goalX - out[0]) ** 2 + (a.goalZ - out[1]) ** 2 < 9) { out[0] = a.goalX; out[1] = a.goalZ; }
  }

  /**
   * Squad spacing on the move (O(squad size)): goals within 3.5 m of a squadmate are pushed apart, and a goal whose
   * path crosses a firing squadmate's line of fire (within 25 m in front of the muzzle) steps around behind it.
   */
  private spaceGoal(o: number, q: SquadBlackboard, s: SoldierLike, a: AgentLike): void {
    if (!a.hasGoal) return;
    let gx = a.goalX, gz = a.goalZ, moved = false;
    for (let i = 0; i < q.count; i++) {
      const m = this.game.soldiers[q.members[i]];
      if (m === s || !m.alive || m.vehicle) continue;
      const dx = gx - m.pos.x, dz = gz - m.pos.z, d2 = dx * dx + dz * dz;
      const sp = (q as any).cqb > 0.5 ? 1.4 : 3.5; // CQB: stacked entry pairs, shoulder to shoulder
      if (d2 < sp * sp) {
        const d = Math.sqrt(d2) || 1, push = sp - d;
        gx += (dx / d) * push; gz += (dz / d) * push; moved = true;
      }
      const ma = m.ai;
      if (ma && ma.fireMode > 0 && ma.target) {
        // Line of fire: from m toward its target.
        const fx = ma.lastSeenX - m.pos.x, fz = ma.lastSeenZ - m.pos.z, fl = Math.hypot(fx, fz) || 1, ux = fx / fl, uz = fz / fl;
        // Does the segment s → goal pass in front of the muzzle within 25 m and 1.5 m of the line?
        for (let t = 0.25; t <= 1; t += 0.25) {
          const px = s.pos.x + (gx - s.pos.x) * t - m.pos.x, pz = s.pos.z + (gz - s.pos.z) * t - m.pos.z;
          const along = px * ux + pz * uz, lat = px * -uz + pz * ux;
          if (along > 1 && along < Math.min(25, fl) && Math.abs(lat) < 1.5) {
            // Go round behind the shooter instead.
            const back = (s.pos.x - m.pos.x) * ux + (s.pos.z - m.pos.z) * uz;
            if (back > 0) { gx = m.pos.x - ux * 3 + (lat >= 0 ? -uz : uz) * 3; gz = m.pos.z - uz * 3 + (lat >= 0 ? ux : -ux) * 3; }
            else { gx -= -uz * (lat >= 0 ? 1 : -1) * (1.6 - Math.abs(lat)); gz -= ux * (lat >= 0 ? 1 : -1) * (1.6 - Math.abs(lat)); }
            moved = true; this.stats.fireLaneSteps++;
            break;
          }
        }
      }
    }
    if (moved && !this.game.nav.blocked(gx, gz)) { a.goalX = gx; a.goalZ = gz; }
  }

  /** Wedge slot around the leader, facing `heading`. */
  private formationSlot(o: number, lx: number, lz: number, heading: number, out: Float32Array): void {
    const k = this.st.slot[o], rank = Math.ceil(k / 2), side = k % 2 === 1 ? 1 : -1;
    const lat = 4.5 * rank * side, back = 4 * rank;
    const cs = Math.cos(heading), sn = Math.sin(heading);
    out[0] = lx + cs * lat - sn * back; out[1] = lz - sn * lat - cs * back;
  }

  /** Reserves the best cover node in range (protection vs all sightlines, distance, objective pull). */
  private pickCover(o: number, maxDist: number, objWeight: number, hasThreat: boolean, tcx: number, tcz: number, ox: number, oz: number): number {
    const s = this.game.soldiers[o], st = this.st, time = this.game.time;
    const limit = 32;
    let n = this.cover.grid.query(s.pos.x, s.pos.z, maxDist, IDS);
    if (n > limit) n = limit;
    let best = -1, bestScore = -1e9;
    for (let i = 0; i < n; i++) {
      const c = IDS[i];
      if (this.cover.floor[c] || !this.cover.valid(c) || !this.cover.available(c, o, time)) continue;
      const sc = this.cover.score(c, s.pos.x, s.pos.z, this.threats, maxDist, ox, oz, objWeight, tcx, tcz, hasThreat);
      if (sc > bestScore) { bestScore = sc; best = c; }
    }
    this.cover.release(st.coverNode[o], o);
    st.coverNode[o] = best;
    if (best >= 0) this.cover.reserve(best, o, time + 10);
    return best;
  }

  /** Approaches a point from cover to cover. */
  private moveViaCover(o: number, x: number, z: number, step: number, objWeight: number, hasThreat: boolean, tcx: number, tcz: number): void {
    const s = this.game.soldiers[o], a = s.ai as AgentLike, st = this.st;
    const c = st.coverNode[o];
    if (c < 0 || this.arrivedAt(s, this.cover.x[c], this.cover.z[c], 1.5)) this.pickCover(o, step, objWeight, hasThreat, tcx, tcz, x, z);
    const n = st.coverNode[o];
    if (n >= 0) this.go(a, this.cover.x[n], this.cover.z[n], true);
    else this.go(a, x, z, false);
  }

  /**
   * An AT gunner with a tank's front plate before him walks round it: to where he looks at its side, on the side he is
   * nearer to, behind something if there is anything, while the squad's smoke stands between them. For 26 s at most; after
   * that he uses the rocket from wherever he has got to (and is back with his squad). False: nowhere to go, wait here.
   */
  private huntTank(o: number, q: SquadBlackboard | null, s: SoldierLike, a: AgentLike, tdist: number, time: number): boolean {
    const tv = a.target as VehicleLike | null;
    if (!tv || tv.kind !== 'vehicle') return false;
    const st = this.st, nav = this.game.nav, id = this.index(tv);
    if (time >= HUNT_UNTIL[o] || HUNT_ID[o] !== id) {
      if (HUNT_ID[o] === id && time < HUNT_UNTIL[o] + 1) { HUNT_REST[o] = time + 14; HUNT_ID[o] = -1; return false; }
      HUNT_ID[o] = id; HUNT_UNTIL[o] = time + HUNT_TIME; HUNT_NEXT[o] = 0; HUNT_X[o] = NaN; HUNT_THERE[o] = 0; this.stats.tankHunts++;
    }
    const seen = a.targetVisible, open = ROCKET[o] >= RHO_DECISIVE, smoky = time >= HUNT_NEXT[o] && !seen && this.smokeBetween(s.pos.x, s.pos.z, tv.pos.x, tv.pos.z, time);
    if (time >= HUNT_NEXT[o] && open && !smoky) {
      HUNT_NEXT[o] = time + 1.5;
      const k = Math.min(20, tdist - 20) / (tdist || 1); HUNT_X[o] = s.pos.x + (a.lastSeenX - s.pos.x) * k; HUNT_Z[o] = s.pos.z + (a.lastSeenZ - s.pos.z) * k;
    } else if (time >= HUNT_NEXT[o]) {
      HUNT_NEXT[o] = time + 2.5;
      // Its nose points this way; its flank lies open from 33 degrees off it (capability.ts rhoFlank). A tank that comes on is met
      // where it will be when he gets there, so a short dash to the side is often enough.
      const vx = tv.vel ? tv.vel.x : 0, vz = tv.vel ? tv.vel.z : 0, fx = Math.sin(tv.yaw), fz = Math.cos(tv.yaw);
      let best = 1e9;
      // (the spot he is making for, or lies at, stays as long as the tank will show him its flank there within a few seconds)
      // (but it has halted or turned toward him, and still shows its nose after 3 s there: on, round it as it stands now)
      // (or it is at the right angle, or he is there, and the smoke he came behind now hides the tank from him: on, to where he sees past it)
      const late = (HUNT_THERE[o] > 0 && time - HUNT_THERE[o] > (smoky ? 0.5 : 3)) || (open && smoky);
      if (!Number.isNaN(HUNT_X[o]) && !late) for (let k = 0; k < 4 && best > 0; k++) {
        const eta = Math.hypot(HUNT_X[o] - s.pos.x, HUNT_Z[o] - s.pos.z) / 6 + k * 1.5, px = HUNT_X[o] - tv.pos.x - vx * eta, pz = HUNT_Z[o] - tv.pos.z - vz * eta, R = Math.hypot(px, pz);
        if (R > 28 && R < 110 && fx * px + fz * pz < 0.8 * R) best = -1e9;
      }
      for (let i = 0; i < 27 && best > -1e9; i++) {
        const lead = late ? 0 : 3 + 4 * (i % 3), R = (late ? 32 : 45) + 25 * (((i / 3) | 0) % 3), ang = (late ? 0.9 : 0.7) + 0.3 * ((i / 9) | 0), cx = tv.pos.x + vx * lead, cz = tv.pos.z + vz * lead;
        const side = (s.pos.x - cx) * fz - (s.pos.z - cz) * fx >= 0 ? 1 : -1, c = Math.cos(ang) * R, n = Math.sin(ang) * R * side, x = cx + fx * c + fz * n, z = cz + fz * c - fx * n;
        const walk = Math.hypot(x - s.pos.x, z - s.pos.z);
        if (walk > 95 || !late && walk > 5.5 * (lead + 6) && Math.abs(vx) + Math.abs(vz) > 1 || nav.blocked(x, z) || this.game.map.terrain.height(x, z) < 0.6) continue;
        const cost = walk + (this.cover.grid.query(x, z, 6, IDS) > 0 ? -10 : 0);
        if (cost < best && late && this.smokeBetween(x, z, cx, cz, time)) continue;
        if (cost < best) { best = cost; HUNT_X[o] = x; HUNT_Z[o] = z; }
      }
      if (best > 1e8) { HUNT_NEXT[o] = time + 1; HUNT_X[o] = NaN; return false; }
    }
    if (Number.isNaN(HUNT_X[o])) return false;
    if (HUNT_UNTIL[o] - time > HUNT_TIME - 1) this.smokeRun(o, q, tv, time);
    this.cover.release(st.coverNode[o], o); st.coverNode[o] = -1;
    if (this.arrivedAt(s, HUNT_X[o], HUNT_Z[o], 2)) { a.hasGoal = false; if (!HUNT_THERE[o]) HUNT_THERE[o] = time; return true; }
    HUNT_THERE[o] = 0;
    this.go(a, HUNT_X[o], HUNT_Z[o], true);
    return true;
  }

  /** Smoke (grenades, or the plume of a fire) stands on the line between two points. */
  private smokeBetween(ax: number, az: number, bx: number, bz: number, time: number): boolean {
    const T = this.game.map.terrain, SG = (this.game as any).ai && (this.game as any).ai.smokeGrid;
    return this.smoke.blocks(ax, T.height(ax, az) + 1.1, az, bx, T.height(bx, bz) + 1.2, bz, time) || (SG && SG.lineOcclusion(ax, az, bx, bz) > 0.55);
  }

  /**
   * MM1: mark armour this soldier cannot hurt for the assets that can — a ReconIntelReport (armour, verified by sight)
   * and a close-air-support call on it (the AT teams and armour of the side pick it up off the board).
   */
  private designate(s: SoldierLike, tv: VehicleLike, time: number): void {
    const q = s.squad as SquadBlackboard | null, idx = this.index(tv);
    if (this.recon) this.fileRecon(s, idx, tv.pos.x, tv.pos.z, tv.vel ? tv.vel.x : 0, tv.vel ? tv.vel.z : 0, 1, time);
    if (this.board) this.board.observe(s.team, idx, ObsCat.ARMOUR, tv.pos.x, tv.pos.z, tv.vel ? tv.vel.x : 0, tv.vel ? tv.vel.z : 0, s.id, time);
    this.radio.publish(RadioType.CAS_REQUEST, s.team, s.id, q ? q.id : -1, tv.pos.x, tv.pos.y, tv.pos.z, idx, 2, time, 0, false);
    capabilityStats.designated++;
  }

  /**
   * Smoke for an AT gunner on his way round a tank: whoever of the squad still has some throws it (35 m at most) between the
   * tank and the first stretch of his way. The spot he makes for stays clear, or he could not shoot from it.
   */
  private smokeRun(o: number, q: SquadBlackboard | null, tv: VehicleLike, time: number): void {
    if (q === null || time < q.runSmoke || Number.isNaN(HUNT_X[o])) return;
    const s = this.game.soldiers[o], st = this.st, mx = s.pos.x + (HUNT_X[o] - s.pos.x) * 0.25, mz = s.pos.z + (HUNT_Z[o] - s.pos.z) * 0.25;
    const dx = tv.pos.x - mx, dz = tv.pos.z - mz, d = Math.hypot(dx, dz) || 1, k = Math.min(14, d * 0.35), x = mx + (dx / d) * k, z = mz + (dz / d) * k;
    let by = -1, bd = 45 * 45;
    for (let i = 0; i < q.count; i++) {
      const m = this.game.soldiers[q.members[i]];
      if (!m.alive || m.vehicle || (m as any).downed || m.isPlayer || (m.cls !== SoldierClass.LEADER && m.cls !== SoldierClass.SUPPORT) || time < st.smokeReadyAt[m.id]) continue;
      const e = (m.pos.x - x) ** 2 + (m.pos.z - z) ** 2;
      if (e < bd) { bd = e; by = m.id; }
    }
    if (by < 0) return;
    const m = this.game.soldiers[by], e = Math.sqrt(bd), f = e > 35 ? 35 / e : 1, sx = m.pos.x + (x - m.pos.x) * f, sz = m.pos.z + (z - m.pos.z) * f;
    st.smokeReadyAt[by] = 1e9; q.runSmoke = time + 5; q.nextSmoke = Math.max(q.nextSmoke, time + 25);
    this.smoke.deploy(sx, this.game.map.terrain.height(sx, sz) + 1, sz, 7, 16, time);
  }

  private maybeSmoke(o: number, hasThreat: boolean, tcx: number, tcz: number): void {
    const s = this.game.soldiers[o], st = this.st, time = this.game.time;
    if (!hasThreat || time < st.smokeReadyAt[o] ) return;
    // Smoke grenades: leaders and engineers carry one per life; one screen per squad every 25 s.
    if (s.cls !== SoldierClass.LEADER && s.cls !== SoldierClass.SUPPORT) return;
    const q = s.squad as SquadBlackboard | null;
    if (q) { if (time < q.nextSmoke) return; q.nextSmoke = time + 25; }
    st.smokeReadyAt[o] = 1e9;
    const dx = tcx - s.pos.x, dz = tcz - s.pos.z, d = Math.hypot(dx, dz) || 1;
    const k = Math.min(10, d * 0.4);
    const x = s.pos.x + (dx / d) * k, z = s.pos.z + (dz / d) * k;
    this.smoke.deploy(x, this.game.map.terrain.height(x, z) + 1, z, 7, 16, time);
  }

  /**
   * Which way is out for a man at (x, z): away from everything his squad and the squads beside it know of (seen in the
   * last 12 s), each enemy counted once, by its threat and more the nearer it is. A lone rifleman close by weighs less
   * than a section behind him, so nobody runs from the one into the other. @returns the number of enemies counted
   */
  private wayOut(q: SquadBlackboard, x: number, z: number, out: Float32Array): number {
    const time = this.game.time, squads = this.squads;
    let n = 0, sx = 0, sz = 0;
    for (let k = -1; k < squads.length; k++) {
      const o = k < 0 ? q : squads[k];
      if (k >= 0 && (o === q || o.team !== q.team || !o.alive || (o.cx - x) ** 2 + (o.cz - z) ** 2 > 220 * 220)) continue;
      for (let i = 0; i < o.cTarget.length; i++) {
        const t = o.cTarget[i]; if (t < 0 || time - o.cT[i] > 12) continue;
        const dx = x - o.cX[i], dz = z - o.cZ[i], d = Math.hypot(dx, dz); if (d > 300) continue;
        let seen = false; for (let j = 0; j < n && !seen; j++) seen = OUT_SEEN[j] === t;
        if (seen || n >= OUT_SEEN.length) continue;
        OUT_SEEN[n++] = t;
        const w = Math.max(0.2, o.cThreat[i]) / ((40 + d) * (d || 1));
        sx += dx * w; sz += dz * w;
      }
    }
    const l = Math.hypot(sx, sz);
    if (!n || l < 1e-6) return 0;
    out[0] = sx / l; out[1] = sz / l;
    return n;
  }

  /**
   * Retreat destination: nearby support soldier (medic), supply truck, rally point or friendly flag, whichever comes
   * first that does not lie toward the enemy; with none, straight away from the known enemy force.
   */
  private fallback(o: number, out: Float32Array): void {
    const g = this.game, s = g.soldiers[o], q = s.squad as SquadBlackboard | null, px = s.pos.x, pz = s.pos.z;
    const known = q ? this.wayOut(q, px, pz, OUT_DIR) : 0, ax = OUT_DIR[0], az = OUT_DIR[1];
    // (a few steps in any direction are no walk into the enemy; further off it must not lead toward him)
    const clear = (x: number, z: number): boolean => { const d = Math.hypot(x - px, z - pz); return !known || d < 12 || ((x - px) * ax + (z - pz) * az) / d > -0.2; };
    if (q) {
      for (let i = 0; i < q.count; i++) {
        const m = g.soldiers[q.members[i]];
        if (m === s || !m.alive || m.vehicle || m.cls !== SoldierClass.SUPPORT) continue;
        if ((m.pos.x - px) ** 2 + (m.pos.z - pz) ** 2 < 80 * 80 && clear(m.pos.x, m.pos.z)) { out[0] = m.pos.x; out[1] = m.pos.z; return; }
      }
    }
    const truck = this.hooks ? this.hooks.nearestSupply(s.team, px, pz, 150) : null;
    if (truck && clear(truck.pos.x, truck.pos.z)) { out[0] = truck.pos.x + 4; out[1] = truck.pos.z; return; }
    if (q && q.rallyX !== 0 && (q.rallyX - px) ** 2 + (q.rallyZ - pz) ** 2 > 100 && clear(q.rallyX, q.rallyZ)) { out[0] = q.rallyX; out[1] = q.rallyZ; return; }
    const flags = g.capture.flags; let best = null, bd = 1e12;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i]; if (f.owner !== s.team) continue;
      const d = (f.x - px) ** 2 + (f.z - pz) ** 2;
      if (d < bd && clear(f.x, f.z)) { bd = d; best = f; }
    }
    if (best) { out[0] = best.x; out[1] = best.z; return; }
    let ux = ax, uz = az;
    if (!known) { const tx = this.st.threatX[o], tz = this.st.threatZ[o], l = Math.hypot(tx, tz) || 1; ux = -tx / l; uz = -tz / l; }
    // (not into the sea: the nearest dry way that still leads off)
    const T = g.map.terrain;
    for (let k = 0; k < 5; k++) {
      const a = OUT_TURN[k], c = Math.cos(a), n = Math.sin(a), x = px + (ux * c - uz * n) * 40, z = pz + (ux * n + uz * c) * 40;
      out[0] = x; out[1] = z;
      if (T.height(x, z) > 0.4) return;
    }
  }

  private nearestFriendlyFlag(s: SoldierLike): { x: number; z: number } | null {
    const flags = this.game.capture.flags;
    let best = null, bd = 1e12;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      if (f.owner !== s.team) continue;
      const d = (f.x - s.pos.x) ** 2 + (f.z - s.pos.z) ** 2;
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  /** Friendly MBT / HT nearby that the squad's objective is taking into close terrain. */
  private findScreenTank(s: SoldierLike): VehicleLike | null {
    const q = s.squad as SquadBlackboard | null;
    if (!q || q.kind !== SquadKind.INFANTRY || !q.objective) return null;
    const n = this.grid.queryRadius(s.pos.x, s.pos.z, 45, IDS, this.S, this.S + this.V);
    for (let i = 0; i < n; i++) {
      const v = this.game.vehicles.list[IDS[i] - this.S];
      if (!v.alive || v.team !== s.team || !v.driver || v.driver.isPlayer) continue;
      const arch = ARCHETYPE_OF[v.def.type];
      if (arch !== Archetype.MBT && arch !== Archetype.HT) continue;
      // Close terrain: the tank is near the (fortified) objective flag.
      if ((v.pos.x - q.objective.x) ** 2 + (v.pos.z - q.objective.z) ** 2 < 90 * 90) return v;
    }
    return null;
  }

  private findRepair(s: SoldierLike): number {
    // M1 radio Request Repair: a mechanic tasked to a named hull goes to it whatever the distance.
    const rt = (s as any).repTask;
    if (rt >= 0) { const v = this.game.vehicles.list[rt]; if (v && v.alive && v.team === s.team && v.speed < 2) return rt; }
    const role = (s as any).role ?? 0;
    const n = this.grid.queryRadius(s.pos.x, s.pos.z, role === Role.MECHANIC ? 90 : 60, IDS, this.S, this.S + this.V);
    let best = -1, worst = 0.7;
    for (let i = 0; i < n; i++) {
      const v = this.game.vehicles.list[IDS[i] - this.S];
      if (!v.alive || (v.occupied && v.team !== s.team) || v.speed > 2 || v.isAircraft && v.altitude > 1) continue;
      // What this role may repair: sappers only wheels on wheeled vehicles, up to 60 %; mechanics anything.
      const ceil = repairCeiling(role, (v.def as any).maxSteer === 0);
      // Milestone 5: a knocked-out module (immobilised, jammed gun, blind sights) needs a mechanic whatever the hull.
      const f = Math.min(v.health / v.def.health, modulesDamaged(v) ? 0.45 : 1);
      if (f < Math.min(worst, ceil)) { worst = f; best = v.id; }
    }
    return best;
  }

  private findHeal(s: SoldierLike): number {
    // M1 radio MEDICAL order: a medic tasked to a named patient goes to him whatever the distance.
    const mt = (s as any).medTask;
    if (mt >= 0) { const m = this.game.soldiers[mt]; if (m && m.alive && m.team === s.team && !m.vehicle) return mt; }
    // Any wounded friendly within 70 m (not only his own squad): a downed man first, the nearest and worst after.
    const FO = (this.game as any).fieldOps;
    const n = this.grid.queryRadius(s.pos.x, s.pos.z, 70, IDS, 0, this.S);
    let best = -1, bs = -1e9;
    for (let i = 0; i < n; i++) {
      const m = this.game.soldiers[IDS[i]];
      if (!m || m === s || !m.alive || m.team !== s.team || m.vehicle || (m as any).pow || m.health >= 60) continue;
      // Nothing more a medic can do here (Tier-1 cap without an ambulance / tent).
      if (FO && FO.medical && !(m as any).downed && m.health >= FO.medical.capFor(m, s) - 1) continue;
      if (FO && FO.medical && FO.medical.stabilised(m)) continue; // tourniquet on, waiting for the litter
      const d = Math.hypot(m.pos.x - s.pos.x, m.pos.z - s.pos.z);
      if (!(m as any).downed && d > 35) continue;
      const sc = ((m as any).downed ? 100 : 0) + (60 - m.health) * 0.5 - d * 0.6 + (m.squad === s.squad ? 8 : 0);
      if (sc > bs) { bs = sc; best = m.id; }
    }
    return best;
  }

}

/** Squadmates (other than o) already firing the mortar. */
function others3(self: any, q: SquadBlackboard | null, o: number): number { return q ? self.squadDoing(q, o, Action.MORTAR) : 0; }

const SENSOR = new Float32Array(5);
const CONC = new Float32Array(1);
const _acc = { x: 0, y: 0, z: 0 };
