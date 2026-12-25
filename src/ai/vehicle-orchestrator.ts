import { settle } from '../core/shape.ts';
// @ts-ignore -- plain JS module
import { BASES, BASE } from '../world/layout.js';
// @ts-ignore -- plain JS module
import { along } from './flight-plan.js';
// @ts-ignore -- plain JS module
import { airfieldGraph, nearestNode, taxiInRoute, towRoute } from './airfield-graph.js';
import { tntOf, targetValue, ordnanceProportionate } from './capability.ts';
import { cepFor, DANGER_CLOSE_MUL } from '../systems/ballistics.ts';
// @ts-ignore -- plain JS module
import { CrewState, crewBB, crewState, setCrewState } from './vehicle-crew.js';
import { AgentStateBuffers } from './agent-state.ts';
import { PerceptionAndUtilityEngine } from './perception-utility.ts';
import { RadioMessage, TacticalRadioBus } from './radio-bus.ts';
import type { RadioListener } from './radio-bus.ts';
import { SmokeField } from './smoke.ts';
import { GateCandidate, GateContext, GateResult, evaluatePurposeGate } from './purpose-gate.ts';
import { Deliberation, Domain, Q_NAMES } from './deliberation.ts';
import { SpatialGrid } from './spatial-grid.ts';
import { ObsCat } from './intel.ts';
import { VehiclePark } from './vehicle-park.ts';
import { SquadAndConvoyManager, SquadBlackboard, SquadKind, squadGoal } from './squad-convoy.ts';
import type { ConvoyHooks } from './squad-convoy.ts';
import { CoverField, FoliageField } from './terrain-analysis.ts';
import { TruckClass, escortsWanted, routeRisk, truckClassOf } from './logistics.ts';
import { lureAnswers } from './emergent.ts';
import { Role, profileAffinity } from './roles.ts';
import { towRatingTons, towWeightTons } from '../data/naming-registry.ts';
import {
  AI_TUNING, Action, Archetype, ARCHETYPE_OF, Insert, Logistics, MsgState, Order, Posture, RADIO_TYPE_COUNT, RadioType, SeatRole, SoldierClass, TicketState,
  clamp, hash01, rand,
} from './types.ts';
import type { AgentLike, FlagLike, GameLike, SoldierLike, VehicleLike } from './types.ts';

// ---------------------------------------------------------------- data

/** A module at ORANGE or worse (vehicle-damage.ts), as perception-utility judges a repair job. */
function modulesDamaged(v: any): boolean {
  const S = v.dmgState;
  if (!S) return false;
  const i = S.mostDamaged();
  return i >= 0 && S.integ[i] < 0.4;
}
/** Scratch list of mechanic posts (repairPoint). */
const MECH_POSTS: { x: number; z: number }[] = [];
/** An atomic reservation of one seat by one soldier, with a time-to-live. */
export class SeatTicket {
  id = 0;
  vehicleId = -1;
  seat = -1;
  role: number = SeatRole.PASSENGER;
  soldierId = -1;
  squadId = -1;
  expires = 0;
  state: number = TicketState.FREE;

  constructor() {
    settle(this, ['expires']);
  }
}

/** Vehicle controller modes. */
/** Base taxiway centreline: its distance from the runway centreline (base.js: runway u −20, taxiway u 7). */
const TAXIWAY_LAT = 27;
/** Where on the runway (metres from the threshold) a transport stands to load. */
const LOAD_AL = 34;
/** Combat-jet sortie length (s airborne) and turnaround on the ground (rearm, refuel). */
const SORTIE_S = (globalThis as any).__sortieS || 210, TURNAROUND_S = 40;

export const VMode = {
  PARKED: 0, BOARDING: 1, TRANSIT: 2, DISMOUNT: 3, OVERWATCH: 4, RETURN: 5, HOLD: 6, FIRE: 7, SCOOT: 8,
  LOITER: 9, ATTACK: 10, EGRESS: 11, LAND: 12, UNLOAD: 13, HIDE: 14, POPUP: 15, RESUPPLY: 16, SUPPORT: 17, FLANK: 18,
  ROPE: 19, PARA: 20, SERVICE: 21,
  /** Milestone 4: autorotation / emergency landing after a MAYDAY; hover resupply over a drop point. */
  MAYDAY: 22, HOVER_SUPPLY: 23,
  /** Naval craft: hover over a boat under way and winch her squad up the rope (craft-ops.js). */
  HOIST: 24,
} as const;
export const VMODE_NAMES = ['parked', 'boarding', 'transit', 'dismount', 'overwatch', 'return', 'hold', 'fire', 'scoot',
  'loiter', 'attack', 'egress', 'land', 'unload', 'hide', 'popup', 'resupply', 'support', 'flank', 'fast-rope', 'paradrop', 'repair', 'mayday', 'hover supply', 'hoist'] as const;

/** Strategic tasking of a vehicle (implemented by the theater commander). */
export interface VehicleTasking {
  /** Sets man.objective / firing position / phase; false when the vehicle has no strategic task. */
  vehicleOrder(v: VehicleLike, man: VehicleManifest, time: number): boolean;
  /** The vehicle's part in an operation, in words ('' when none). */
  vehicleRole(id: number): string;
  /** Operation the vehicle is assigned to, or -1. */
  vehicleOpId(id: number): number;
}

/** Per-vehicle crew manifest: seat roles, reservations and controller state. */
export class VehicleManifest {
  readonly vehicleId: number;
  readonly archetype: number;
  readonly seatRole: Uint8Array;
  /** Ticket index per seat (-1 free). */
  readonly ticket: Int32Array;
  mode: number = VMode.PARKED;
  /** Why an indirect-fire vehicle is or is not firing (explainability). */
  fireWhy = '';
  fireTurnT = 0;
  /** Assignment record (see trackTask): kind, signature, previous signature, since when, why it changed, free since. */
  taskKind = 0; taskSig = -1; taskPrevSig = -1; taskT = 0; taskPrevT = 0; taskWhy = ''; freeSince = 0;
  /** CAS execution: attack passes flown / with weapons fired, rounds at the last check. */
  casPasses = 0; casFired = 0; casShots = 0;
  modeTime = 0;
  waitUntil = 0;
  /** After a drop the vehicle stands still until then, so the passengers get clear of it. */
  unloadUntil = 0;
  /**
   * The squad this vehicle was sent for (-1 none), and the squads that filled its spare seats on the way to the same
   * place. Seats are shared; only a special-forces lift is `exclusive`.
   */
  private sent = -1;
  readonly pool: number[] = [];
  exclusive = false;
  get squadId(): number { return this.sent; }
  set squadId(id: number) { if (id !== this.sent) { this.pool.length = 0; this.exclusive = id >= 0 && VehicleManifest.alone(id); this.holdSince = -1; } this.sent = id; }
  /** Whether a squad shares its ride with nobody (special forces); set by the orchestrator. */
  static alone: (squadId: number) => boolean = () => false;
  /** Driving over to pick a squad up; heavy transport holding for a second squad since (-1 not); landing spots given up. */
  comingFor = false; holdSince = -1; lzTries = 0; lzBad: number[] = [];
  reserved = 0;
  objective: FlagLike | null = null;
  objectiveTime = -100;
  msg: RadioMessage | null = null;
  msgId = 0;
  tx = 0; ty = 0; tz = 0;
  hasPoint = false;
  dismountX = 0; dismountZ = 0;
  hideX = 0; hideZ = 0;
  radarOn = false; radarUntil = 0; radarToggleAt = 0;
  /** Transport aircraft: current job ('' | 'para' | 'airland' | 'supply'), light vehicle in the hold, run-in passed. */
  planeJob = ''; cargoV = -1; runIn = false; runUX = 0; runUZ = 1;
  /** Two-ship flight (strike aircraft / fighters): the lead's vehicle index (-1: none / it leads), has a wingman. */
  wingLead = -1; hasWing = false;
  shotsAtMove = 0;
  missionErr = 25;
  /** Milestone 5: a forward observer has eyes on the current fire mission's target zone (re-checked every 6 s). */
  spotted = false; spotAt = -100;
  missionShots = 0;
  missions = 0;
  smokeReadyAt = 0;
  flareReadyAt = 0;
  evadeUntil = 0;
  /** Gunship fly-by over a contested objective: when the last one began, until when the current one runs. */
  flybyT = 0; flybyUntil = 0;
  /** Air insertion: when the first passenger boarded; whether this sortie already waved off a hot LZ. */
  boardFirstT = 0; waved = false; lzMarked = false;
  lastHealth = 0;
  /** When it last took damage (urgent dismounts). */
  hitT = -100;
  /** When the cargo vehicle was in the hold (the stick boards after it). */
  cargoInT = 0;
  /** Pre-departure roll call in progress (see rollCall). */
  roll: { start: number; next: number; asked: boolean; said: Set<number>; waitSaid: boolean; leaderSaid: boolean; final: number } | null = null;
  damageRate = 0;
  passes = 0;
  nextHullDown = 0;
  idleSince = 0;
  /** Has an anti-aircraft mount (ground air defence besides SAM / SPAAG). */
  aaCapable = false;
  /** Commander tasking: operation phase (-1 none) and firing position. */
  opPhase = -1;
  hasFire = false;
  fireX = 0; fireZ = 0;
  /**
   * Transport task: the passengers' destination taken at departure (kept for
   * the whole trip unless their squad is legitimately re-tasked), progress
   * watchdog, and the reason the last trip ended.
   */
  destX = 0; destZ = 0; destCheck = 0;
  bestD = 1e9; bestAt = 0; transitStart = 0;
  lastTrip = '';
  /**
   * The squad this vehicle transports / supports (-1 none) and the relationship state:
   * 'boarding' | 'riding' | 'escort' | 'standby' | 'pickup' | 'released' | 'lost', reason, since when;
   * standby waiting point; carrying out an extraction (drop at the nearest friendly flag, then complete the ticket).
   */
  supports = -1; supportState = 'none'; supportWhy = ''; supportT = 0; waitX = 0; waitZ = 0; extracting = false;
  /** Riders on a tank's deck: their squad, how long the tank waits for them, time spent stopped while carrying them. */
  readonly riderSquads: number[] = [];
  get riderSquad(): number { return this.riderSquads.length ? this.riderSquads[0] : -1; }
  set riderSquad(id: number) { this.riderSquads.length = 0; if (id >= 0) this.riderSquads.push(id); }
  riderWaitUntil = 0; riderStill = 0; riderT = 0;
  /** Next crew ↔ infantry contact talk-on. */
  talkAt = 0;
  /** Tank desant mechanic (soldier id, -1 none) and until when the tank waits while he repairs it. */
  mech = -1; mechHoldUntil = 0;
  /** Maintenance: heading for a repair point (supply truck or service station) until patched up. */
  servicing = false; svcX = 0; svcZ = 0; svcAt = -100;
  /** Milestone 5 tow & winch: the immobilised friendly vehicle being recovered (-1 none), phase, start time. */
  towJob = -1; towPhase = 0; towAt = 0; towRehooks = 0; towStep = 0;
  /** Self-tasking: next look for a squad to lift (trucks), next self-called fire mission (batteries). */
  liftLookAt = 0; selfFireAt = 0;
  /** Idle probe: a new firing position round the objective after a long, empty hold. */
  probeX = 0; probeZ = 0; probeUntil = 0; probeSide = 1;
  /** Milestone 5: runway crater being graded by this IMR-2 (index into runway.craters of `fillRw`; -1 none). */
  fillRw: any = null; fillAt = 0;
  /** IMR-2 dig assist: the engineers' build site it is blading for (null none), and when it was tasked. */
  digSite: any = null; digAt = 0; digSquad = -1;
  /** Resupply run (finite stowage): heading for a Bay 1 / supply truck until rearmed, and when it last weighed one. */
  rearming = false; rearmT = -100;
  /** Supply truck logistics: 0 idle, 1 loading at HQ, 2 en route, 3 offloading, 4 returning; target location. */
  logi = 0; logiLoc: any = null; logiT = 0; dropMsg = -1;
  /** Escort duty: the supply truck this vehicle escorts (-1 none), slot in its escort, and a truck's escorts. */
  escortOf = -1; escortSlot = 0; escorts: number[] = [];
  /** Escort answered on the ground vehicle net (a convoy in trouble): held until this time even off a supply run. */
  escortUntil = -1;
  /** Since when the vehicle has had passengers but no driver (-1: it has one). */
  noDriverT = -1;
  /** When it was told to drive aboard a transport aircraft. */
  loadSince = 0;
  /** Level hover-supply: the supply truck this helicopter restocks from a 4–6 m hover beside it (-1 none). */
  hoverTruck = -1;
  /** Hoist over a boat (VMode.HOIST): the craft, steady over her hoist point, told the lift is done. */
  hoistCraft: any = null; hoistSteady = false; hoistDone = false;
  /** Milestone 4: MAYDAY declared (emergency landing site), helicopter convoy leader / escorted transport, hover-supply ticket, pre-flight prep done until. */
  /** A planned way to the drop point (flight-plan.js: x, z, x, z, …), followed as long as that is where it goes. */
  way: (number[] & { step?: number }) | null = null; wayX = 0; wayZ = 0; wayT = 0;
  noeT = -1; mayday = false; maydayX = 0; maydayZ = 0; convoyLead = -1; escortHeli = -1; hoverMsg: any = null; hoverMsgId = 0; prepUntil = 0; prepAsked = 0; refitAt = -1;
  /** Helicopter insertion: squad, method (Insert.*), drop zone, next jumper timer. */
  insertSquad = -1;
  /** Air assault picking its squad up where it stands (out in the field) instead of at the pad. */
  fieldPickup = false;
  /** A job this crew turned down (Q1–Q5 failed): no new claims until then. */
  declineUntil = 0;
  /** Artillery: when the launch path became blocked, and a reposition in progress for the held mission. */
  fireBlockT = 0;
  resumeFire = false;
  /** Transport aircraft this (light) vehicle is being driven into, -1 none. */
  loadInto = -1;
  /** Transport aircraft: taxi route to its loading point on the runway, the point, and the light vehicle it takes. */
  loadQ: { x: number; z: number }[] | null = null;
  loadReady = false;
  cargoTried = false;
  insertMethod = 0;
  dropX = 0; dropZ = 0;
  nextDrop = 0;

  constructor(v: VehicleLike) {
    this.vehicleId = v.id;
    this.archetype = ARCHETYPE_OF[v.def.type];
    const n = v.def.seats.length;
    this.seatRole = new Uint8Array(n);
    this.ticket = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      const r = v.def.seats[i].role;
      this.seatRole[i] = i === 0 ? (v.def.kind === 'ground' ? SeatRole.DRIVER : SeatRole.PILOT)
        : r === 'gunner' ? SeatRole.GUNNER : r === 'commander' ? SeatRole.COMMANDER : r === 'rider' ? SeatRole.RIDER
          : r === 'supplier' ? SeatRole.SUPPLIER : SeatRole.PASSENGER;
    }
    this.lastHealth = v.health;
    for (let i = 0; i < v.def.mounts.length; i++) if (v.def.mounts[i].aa) this.aaCapable = true;
    settle(this, [
      'taskT', 'objectiveTime', 'idleSince', 'talkAt', 'modeTime', 'waitUntil', 'supportT', 'tx', 'hideX', 'hideZ', 'radarToggleAt', 'noDriverT',
      'taskPrevT', 'fireX', 'fireZ', 'boardFirstT', 'dismountX', 'dismountZ', 'destCheck', 'bestAt', 'transitStart', 'gStillT', 'gStillX', 'gStillZ',
      'bestD', 'liftLookAt', 'capT', 'digAt', 'destZ', 'lastHealth', 'hitT', 'damageRate', 'selfFireAt', 'airSince', 'tz', 'unloadUntil',
      'freeSince', 'dropX', 'dropZ', 'destX', 'prepAsked', 'waitX', 'waitZ', 'prepUntil', 'radarUntil', 'flareReadyAt', 'evadeUntil', 'declineUntil',
      'seadUntil', 'noeT', 'armDarkT', 'armAt', 'armSeen', 'cargoInT', 'missionErr', 'spotAt', 'smokeReadyAt', 'runUX', 'runUZ', 'maydayX',
      'maydayZ', 'nextDrop', 'svcAt', 'fireBlockT', 'wayZ', 'wayT', 'refitAt', 'towAt', 'fireTurnT', 'escortUntil', 'logiT', 'holdSince', 'rearmT',
      'towStep', 'wayX', 'loadSince', 'nextHullDown', 'svcX', 'svcZ', 'linedT', 'flybyT', 'flybyUntil', 'riderWaitUntil', 'riderT', 'riderStill',
      'mechHoldUntil', 'turnUntil'
    ], [
      'gStillT', 'airSince', 'gStillX', 'gStillZ', 'capP', 'capT', 'shot0', 'passBase', 'sead', 'seadUntil', 'armE', 'armShot0', 'armAt', 'armDarkT',
      'armSeen', 'taxiQ', 'towT', 'bugOuts', 'seadDone', 'seadPasses', 'dryLogged', 'lined', 'linedT', 'turnUntil'
    ]);
  }

  setMode(m: number, time: number): void { if (this.mode !== m) { this.mode = m; this.modeTime = time; } }
}

// ---------------------------------------------------------------- tables

const A = Archetype;
/** Archetypes that carry an infantry squad. */
const CARRIER = new Uint8Array(18);
CARRIER[A.APC] = 1; CARRIER[A.IFV] = 1; CARRIER[A.TRUCK] = 1; CARRIER[A.TRANSPORT_HELI] = 1;
/** Seat roles that carry infantry (inside the compartment or on the deck). */
const CARGO = new Uint8Array(8);
CARGO[SeatRole.PASSENGER] = 1; CARGO[SeatRole.RIDER] = 1;
/** Armour that takes riders on its deck while driving where it is going anyway. */
const RIDE_ON = new Uint8Array(18);
RIDE_ON[A.MBT] = 1; RIDE_ON[A.HT] = 1; RIDE_ON[A.LT] = 1;
/** How far a man walks to a parked carrier, and to one that came for his squad (m). */
const BOOK_R = 180, PICKUP_R = 150;
/** Squads share a ride when their destinations are this close (m). */
const SAME_WAY = 300;
/** Seats a carrier must have free for n men: one short is put up with, two for a squad bigger than any truck (they come after on the next ride). */
const needSeats = (n: number): number => (n >= 7 ? n - 2 : n > 2 ? n - 1 : n);
/** A transport with this many passenger seats is heavy: it does not fly with less than HEAVY_FILL of them taken. */
const HEAVY_SEATS = 14, HEAVY_FILL = 0.35;
/** Stand-off from the objective flag (m) by archetype. */
/** Vehicle assignment kinds (VehicleManifest.taskKind). */
export const TASK_NAMES = ['idle', 'operation', 'carrying squad', 'supporting squad', 'radio request', 'repairs', 'going home', 'own initiative'];

/** Angle wrapped to [-π, π). */
function wrapPi(a: number): number { return a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI; }

const STANDOFF = new Float32Array([35, 45, 120, 70, 45, 120, 85, 420, 380, 140, 90, 0, 0, 0, 0, 0, 0, 0]);
/** Crew assignment order by archetype (lower first). */
const CREW_PRIORITY = new Uint8Array([0, 0, 2, 3, 1, 6, 5, 4, 4, 2, 2, 0, 1, 1, 1, 7, 1, 3]);
/** Armour factor in the stay-inside survival estimate. */
const ARMOR_K: Record<string, number> = { heavy: 1.6, light: 1.1, soft: 0.7, heli: 0.8, jet: 0.8 };

// ---------------------------------------------------------------- scratch

const IDS = new Int32Array(128);
const T2 = new Float32Array(2);
const P4 = new Float32Array(3), P5 = new Float32Array(3);
const P3V = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; } } as any;
const P2 = new Float32Array(2);
/** Recovery: a stuck (0) or immobilised (1) hull's call for a tow, and the helpers sent (vehicle ids). */
interface Recovery { car: any; reason: number; at: number; x: number; z: number; dx: number; dz: number; tx: number; tz: number; need: number; pull: number; helpers: number[]; retryAt: number; hookedAt: number; noHelp?: boolean; under?: boolean; }
/** Same as vehicle-damage.ts towPull / towNeed (that module is outside the AI type-check). */
function towPull(v: any): number { const d = v.def; return Math.min(d.engineForce || 0, (d.grip || 1) * d.mass * 9.81 * 0.75) * 0.8; }
function towNeed(car: any, bellied: boolean): number { const d = car.def; return (d.brakeForce || 0) * 0.35 + (bellied ? d.mass * 9.81 * 0.33 : 0); }
const REC_DIRS = [Math.PI, 0, Math.PI / 2, -Math.PI / 2, Math.PI * 0.75, -Math.PI * 0.75];
const P3 = new Float32Array(3);
const LURE = new Float32Array(2);
const CAND_X = new Float32Array(12);
/** Known enemy AT positions (scratch, see knownAtThreats). */
const AT_X = new Float32Array(32), AT_Z = new Float32Array(32);
const CAND_Z = new Float32Array(12);
const CAND_S = new Float32Array(12);

/**
 * Crew and vehicle orchestration: reservation tickets (no greedy rushes to a
 * single seat), class-affinity crew assignment, squad-synchronised boarding,
 * safe dismount nodes, survival-scored bailout, countermeasures and one
 * behaviour controller per archetype, all driven by the tactical radio.
 */
export class VehicleOrchestrator implements ConvoyHooks, RadioListener {
  readonly manifests: VehicleManifest[] = [];
  readonly tickets: SeatTicket[] = [];
  private readonly gateCtx = new GateContext();
  private readonly gateOut = new GateResult();
  private readonly delib = new Deliberation(Domain.VEHICLE);
  readonly stats = {
    /** Milestone 4 air operations. */
    /** Milestone 5: crews out on an ammunition cook-off or a flooding hull; 81 mm smoke on paint / mobility kill. */
    bailCookoff: 0, armDark: 0, armRuns: 0, armShots: 0, smokePainted: 0, smokeMkill: 0, radarMasked: 0, opticsBlind: 0, towJobs: 0, towAttached: 0, towDelivered: 0, towAborted: 0, recovReq: 0, recovStuck: 0, recovMkill: 0, recovHelpers: 0, recovUnder: 0, recovCancelled: 0, recovFreed: 0, recovFailed: 0, recovRehook: 0, recovNoHelper: 0, recovSpare: 0, runwayDiverts: 0, runwayFills: 0, fillJobs: 0, digJobs: 0, digOnSite: 0, digSwitch: 0, talkOns: 0, talkOnContacts: 0, digEnd: {} as Record<string, number>, liftOffers: 0, selfFires: 0, selfCas: 0, idleProbes: 0, groundTows: 0, pushbacks: 0, casChained: 0, graphTaxiIns: 0, rtbOrdnance: 0, flightsFormed: 0, flightsSplit: 0, wingStrikes: 0, wingEngages: 0, planeForwardDrops: 0, holdBailouts: 0, holdParaDrops: 0,
    cargoLinks: 0, cargoLinked: 0, noe: 0, mayday: 0, maydayFixedWing: 0, ejections: 0, csarBeacons: 0, maydayLanded: 0, csarPickups: 0, heliConvoys: 0, heliEscorts: 0, hoverSupply: 0, hoverCrates: 0, truckHoverSupply: 0, truckHoverCrates: 0, quickLandings: 0, hoverJumps: 0, rooftopDrops: 0, idleStandby: 0, forwardRefits: 0, preflightWaits: 0,
    strays: 0, reserved: 0, boarded: 0, expired: 0, expiredPassenger: 0, expiredTimeout: 0, unreachableSeats: 0, bailouts: 0, dismounts: 0,
    /** Trips: dropped at the planned point / short of it because the way was blocked / passengers lost on the way. */
    trips: 0, delivered: 0, blockedDrops: 0, interrupted: 0, retasked: 0, partialHops: 0, boardFailed: 0, splitAvoided: 0, pooled: 0, heavyHolds: 0, heavyOff: 0, pickupsOff: 0, lzRetries: 0, pullOuts: 0, notches: 0, flybys: 0, flybyShock: 0, waveOffs: 0, fieldPickups: 0, hoists: 0, declinedJobs: 0, forwardLandings: 0, shadowMoves: 0, planeAborts: 0, planeTaxiHome: 0, driveAboard: 0, winched: 0, urgentDismounts: 0, calmDismounts: 0, smokeOnLock: 0, fireRepositions: 0, lzMarks: 0, craters: 0, assaultVectors: 0, reboards: 0, planeLifts: 0, planeSupplyRuns: 0, planeAirdrops: 0, planeVehicleDrops: 0, planeCargoLoads: 0, planeLandings: 0, atAwareDrops: 0, holdStable: 0, hullDown: 0, angleFront: 0, smokeExtract: 0,
    /** Milestone 3 logistics: resupply runs taken / declined, OST runs, deliveries, escorts, CST crate drops. */
    rearmRuns: 0, rearmDeclined: 0, ostRuns: 0, ostDeclined: 0, ostDeliveries: 0, escortsAssigned: 0, armourEscorts: 0, noDestination: 0, tookWheel: 0, noPilot: 0, loadAbandoned: 0, standbyLifted: 0, taxiAborts: 0, escortSquads: 0, crateDrops: 0, lures: 0, lureDeclined: 0,
    /** Tank riders: trips, and why they got off. */
    /** Transport relationships: transitions by state, pickups by the squad's own transport, extractions. */
    rel: {} as Record<string, number>, ownPickups: 0, extractClaims: 0, extractDelivered: 0, fireAborts: 0, fireShifted: 0, fireTurns: 0, fireTurnFails: 0, taskChanges: {} as Record<string, number>, taskThrash: 0, gapToNextTask: 0, nextTasks: 0,
    desantAssigned: 0, desantRepairs: 0, desantBoardings: 0,
    riderTrips: 0, riderArrived: 0, riderContact: 0, riderDiverted: 0, riderStopped: 0, riderHit: 0, riderAborted: 0,
  };
  agents: (AgentLike | null)[] = [];
  friendlyMaskT = -1;
  /** Per soldier: a vehicle it failed to reach in time, and until when not to send it there again. */
  private readonly noSeatV: Int32Array;
  private readonly noSeatUntil: Float32Array;
  /** Where carrier trips got stuck (x, z, metres short), newest last; for evaluation. */
  readonly blockedAt: number[] = [];
  /** Vehicles withheld from AI crews (scripted tests, player-reserved). */
  readonly locked: Uint8Array;
  /** Strategic tasking per team (theater commanders). */
  tasking: (VehicleTasking | null)[] = [null, null];
  /** Last enemy aircraft report per team (AIR_THREAT radio). */
  private readonly lastAirThreat = new Float32Array([-1e3, -1e3]);
  /** Vehicle indices in crew-assignment priority order. */
  private readonly crewOrder: Int32Array;
  private airGroupT = 2;
  private recovT = 0.5;
  private readonly freeTickets: Int32Array;
  private freeCount = 0;
  private nextTicketId = 1;
  private assignTimer = 0;
  private airTimer = 0;
  private readonly lzMarks = Array.from({ length: 6 }, () => ({ x: 0, z: 0, until: -1, night: false, next: 0 }));
  private capTimer = 0;
  private vehiclePhase = 0;
  private vehicleRound = 0;
  private vehicleAcc = 0;
  private readonly game: GameLike;
  private readonly st: AgentStateBuffers;
  private readonly radio: TacticalRadioBus;
  private readonly squads: SquadAndConvoyManager;
  private readonly engine: PerceptionAndUtilityEngine;
  private readonly smoke: SmokeField;
  private readonly cover: CoverField;
  private readonly foliage: FoliageField;
  private readonly grid: SpatialGrid;
  private readonly S: number;
  /** Base vehicle parks (slots, lanes) and dynamic vehicle obstacles for route planning. */
  readonly park: VehiclePark;

  constructor(game: GameLike, st: AgentStateBuffers, radio: TacticalRadioBus, squads: SquadAndConvoyManager,
    engine: PerceptionAndUtilityEngine, smoke: SmokeField, cover: CoverField, foliage: FoliageField, grid: SpatialGrid) {
    this.game = game; this.st = st; this.radio = radio; this.squads = squads; this.engine = engine;
    this.smoke = smoke; this.cover = cover; this.foliage = foliage; this.grid = grid;
    this.S = game.soldiers.length;
    VehicleManifest.alone = (id) => !!(squads.squads[id] as any).sfName;
    this.park = new VehiclePark(game);
    let seats = 0;
    for (const v of game.vehicles.list) { this.manifests.push(new VehicleManifest(v)); seats += v.def.seats.length; }
    this.locked = new Uint8Array(game.vehicles.list.length);
    this.noSeatV = new Int32Array(this.S).fill(-1); this.noSeatUntil = new Float32Array(this.S);
    // Crew priority: armour and air defence first, then fires, carriers, logistics.
    const n = game.vehicles.list.length;
    this.crewOrder = new Int32Array(n);
    for (let i = 0; i < n; i++) this.crewOrder[i] = i;
    for (let i = 1; i < n; i++) {
      const id = this.crewOrder[i], k = CREW_PRIORITY[this.manifests[id].archetype];
      let j = i - 1;
      while (j >= 0 && CREW_PRIORITY[this.manifests[this.crewOrder[j]].archetype] > k) { this.crewOrder[j + 1] = this.crewOrder[j]; j--; }
      this.crewOrder[j + 1] = id;
    }
    const cap = seats + 64;
    this.freeTickets = new Int32Array(cap);
    for (let i = 0; i < cap; i++) { this.tickets.push(new SeatTicket()); this.freeTickets[this.freeCount++] = cap - 1 - i; }
    radio.subscribe(RadioType.AIR_THREAT, this);
    settle(this, ['friendlyMaskT']);
  }

  /** Withholds (or releases) a vehicle from AI crews; open reservations on it are cancelled. */
  lock(v: VehicleLike, on: boolean): void {
    this.locked[v.id] = on ? 1 : 0;
    if (!on) return;
    const man = this.manifests[v.id];
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0) this.releaseTicket(man.ticket[i]);
    for (const q of this.chalks(man)) if (q.vehicle === v.id) { q.vehicle = -1; q.posture = Posture.ASSAULT; }
    man.squadId = -1; man.mode = VMode.PARKED;
  }

  reset(): void {
    for (let i = 0; i < this.tickets.length; i++) if (this.tickets[i].state !== TicketState.FREE) this.releaseTicket(i);
    for (const m of this.manifests) {
      m.mode = VMode.PARKED; m.squadId = -1; m.insertSquad = -1; m.fieldPickup = false; m.comingFor = false; m.lzTries = 0; m.lzBad.length = 0; (this.game.vehicles.list[m.vehicleId] as any).loadSpot = null; m.msg = null; m.objective = null; m.radarOn = false; m.missions = 0;
      m.riderSquad = -1; m.mech = -1; m.mechHoldUntil = 0; m.digSite = null; m.digSquad = -1; m.servicing = false; m.svcAt = -100; m.supports = -1; m.supportState = 'none'; m.extracting = false;
    }
  }

  // ================================================================= tickets

  /**
   * Atomically reserves `seat` of `v` for soldier `s`. Fails when the seat is
   * occupied or already reserved, or when the soldier already holds a ticket.
   * @returns ticket index or -1
   */
  reserve(s: SoldierLike, v: VehicleLike, seat: number, squadId: number, time: number): number {
    const man = this.manifests[v.id];
    if (seat < 0 || seat >= v.seats.length || v.seats[seat] || man.ticket[seat] >= 0 || this.st.ticket[s.id] >= 0 || this.freeCount === 0) return -1;
    const idx = this.freeTickets[--this.freeCount];
    const t = this.tickets[idx];
    t.id = this.nextTicketId++; t.vehicleId = v.id; t.seat = seat; t.role = man.seatRole[seat];
    t.soldierId = s.id; t.squadId = squadId; t.state = TicketState.RESERVED;
    const d = Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z);
    t.expires = time + AI_TUNING.ticketTtlMin + d / 3;
    // (a goal given up on earlier says nothing about the way to this seat)
    if (s.ai && s.ai.navStatus === 'unreachable') s.ai.navStatus = 'idle';
    man.ticket[seat] = idx;
    this.st.ticket[s.id] = idx;
    this.engine?.onWake(s.id);
    this.stats.reserved++;
    return idx;
  }

  releaseTicket(idx: number): void {
    const t = this.tickets[idx];
    if (t.state === TicketState.FREE) return;
    const man = this.manifests[t.vehicleId];
    if (man.ticket[t.seat] === idx) man.ticket[t.seat] = -1;
    if (t.soldierId >= 0 && this.st.ticket[t.soldierId] === idx) this.st.ticket[t.soldierId] = -1;
    t.state = TicketState.FREE; t.soldierId = -1;
    this.freeTickets[this.freeCount++] = idx;
  }

  ticketVehicle(soldierId: number): VehicleLike | null {
    const idx = this.st.ticket[soldierId];
    if (idx < 0) return null;
    const t = this.tickets[idx];
    return t.state === TicketState.RESERVED ? this.game.vehicles.list[t.vehicleId] : null;
  }

  /** Called by a ticket holder that reached its vehicle. */
  ticketSeat(s: SoldierLike): number {
    const idx = this.st.ticket[s.id];
    return idx < 0 ? -1 : this.tickets[idx].seat;
  }

  tryBoard(s: SoldierLike): boolean {
    const idx = this.st.ticket[s.id];
    if (idx < 0) return false;
    const t = this.tickets[idx], v = this.game.vehicles.list[t.vehicleId];
    if (!v.alive || (v.isAircraft && v.altitude > 2.5)) { this.releaseTicket(idx); return false; }
    // nobody climbs into a moving vehicle (the aircraft still taxiing out); on its own ship's deck, moving over the deck.
    // (Measured against the ship wherever it stood, a ship's helicopter waiting ashore was "moving" for as long as the ship
    // sailed, and turned every man away.)
    const na = (this.game as any).navalAir, sp = (v as any).navShip && na && na.onOwnDeck(v) ? na.deckSpeed(v) : Math.abs(v.speed);
    if (sp > 1.5) return false;
    let seat = t.seat;
    if (v.seats[seat]) {
      // Someone (the player) took it: look for another free seat of the same role.
      seat = -1;
      const man = this.manifests[v.id];
      for (let i = 0; i < v.seats.length; i++) if (!v.seats[i] && man.seatRole[i] === t.role && man.ticket[i] < 0) { seat = i; break; }
    }
    const ok = seat >= 0 && v.enter(s, seat) >= 0;
    this.releaseTicket(idx);
    if (ok) {
      this.stats.boarded++;
      const a = s.ai;
      if (a) {
        a.nav.clear(); a.nav.vehicle = false; a.hasGoal = false; a.stuckTotal = 0;
        // Take over the gun where it points now (no swing round from a default heading).
        const own = v.def.seatMounts[seat];
        a.scanYaw = own && own.length ? v.yaw + v.mountYaw[own[0]] : s.yaw; a.scanVel = 0; a.scanAt = 0;
      }
      if (seat === 0) this.manifests[v.id].idleSince = this.game.time;
    }
    return ok;
  }

  /**
   * Why an intact vehicle has no driver, from the actual crew state (debug overlay, evaluation):
   * 'manned' | 'locked' | 'burning' | 'crew on the way' | 'held for air assault' | 'no free pilot' |
   * 'no free crewman' | 'crew free but not assigned' (the last one would be an assignment bug).
   */
  unusedReason(v: VehicleLike): string {
    if (v.seats[0]) return 'manned';
    const man = this.manifests[v.id];
    if (this.locked[v.id]) return 'locked';
    if (v.health < v.def.health * AI_TUNING.criticalBurn * 1.6) return 'burning';
    if (man.ticket[0] >= 0) return 'crew on the way';
    const team = v.spawn.team, pilot = v.isAircraft;
    let free = 0;
    for (const s of this.game.soldiers) {
      if (!s.alive || s.team !== team || s.vehicle || s.isPlayer) continue;
      if (pilot ? s.cls === SoldierClass.PILOT : s.cls === SoldierClass.CREWMAN) { if (this.st.ticket[s.id] < 0) free++; }
    }
    if (free > 0) return 'crew free but not assigned';
    return pilot ? 'no free pilot' : 'no free crewman';
  }

  /** The holder found no way to its vehicle: release the seat and remember the vehicle as out of reach for a while. */
  abandonTicket(s: SoldierLike): void {
    const idx = this.st.ticket[s.id];
    if (idx < 0) return;
    this.noSeatV[s.id] = this.tickets[idx].vehicleId; this.noSeatUntil[s.id] = this.game.time + 60;
    this.stats.unreachableSeats++;
    this.releaseTicket(idx);
  }

  /** Expires tickets whose holders died or ran out of time. */
  private sweepTickets(time: number): void {
    for (let i = 0; i < this.tickets.length; i++) {
      const t = this.tickets[i];
      if (t.state !== TicketState.RESERVED) continue;
      const s = this.game.soldiers[t.soldierId], v = this.game.vehicles.list[t.vehicleId];
      // (a stick waiting by a ramp aircraft's ramp, or walking up it, keeps its seats while the aircraft loads)
      if (s.alive && !s.vehicle && v.alive && (v as any).def.rampDeck && t.expires - time < 5 && (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2 < 30 * 30) t.expires = time + 5;
      // The clock runs only while there is something to board: not while the carrier still drives, taxis or flies up.
      if (s.alive && !s.vehicle && v.alive && CARGO[t.role] && !this.readyToLoad(v)) t.expires = Math.max(t.expires, time + AI_TUNING.ticketTtlMin + Math.hypot(s.pos.x - v.pos.x, s.pos.z - v.pos.z) / 3);
      if (time > t.expires || !s.alive || s.vehicle || !v.alive) {
        if (CARGO[t.role]) this.stats.expiredPassenger++;
        // Could not get there in time: do not send this soldier back to the same vehicle for a while.
        if (time > t.expires && s.alive && !s.vehicle) { this.noSeatV[s.id] = v.id; this.noSeatUntil[s.id] = time + 60; this.stats.expiredTimeout++; }
        this.releaseTicket(i); this.stats.expired++;
      }
    }
  }

  /** Standing still with its doors reachable (a transport aircraft: at its loading point, ramp down)? */
  private readyToLoad(v: VehicleLike): boolean {
    const man = this.manifests[v.id];
    // (nobody to drive it out of its bay, or on his way to: the men are not kept waiting for it)
    if ((v as any).loadSpot && !v.seats[0] && man.ticket[0] < 0) (v as any).loadSpot = null;
    if ((v as any).loadSpot || Math.abs(v.speed) > 1.5) return false;
    return !(man.archetype === A.TRANSPORT_PLANE && man.mode === VMode.BOARDING && !man.loadReady);
  }

  // ================================================================= shared seats

  /** Everyone's squads on this vehicle: the one it was sent for, then those that filled its spare seats. */
  chalks(man: VehicleManifest): SquadBlackboard[] {
    const out: SquadBlackboard[] = [];
    if (man.squadId >= 0) out.push(this.squads.squads[man.squadId]);
    for (const id of man.pool) out.push(this.squads.squads[id]);
    return out;
  }

  /** Where most of a squad on foot stands (the man with the most mates within 50 m): the mean can be empty ground. */
  private gatherPoint(q: SquadBlackboard, out: Float32Array): number {
    let best = -1;
    out[0] = q.cx; out[1] = q.cz;
    for (let i = 0; i < q.count; i++) {
      const s = this.game.soldiers[q.members[i]];
      if (!s.alive || s.vehicle) continue;
      const n = this.menWithin(q, s.pos.x, s.pos.z, 50) + (s.id === q.leader ? 0.5 : 0);
      if (n > best) { best = n; out[0] = s.pos.x; out[1] = s.pos.z; }
    }
    return Math.max(0, best | 0);
  }

  /** Men of a squad on foot, free to ride, within r of (x, z). */
  private menWithin(q: SquadBlackboard, x: number, z: number, r: number): number {
    let n = 0;
    for (let i = 0; i < q.count; i++) {
      const s = this.game.soldiers[q.members[i]];
      if (!s.alive || s.vehicle || s.isPlayer || !s.ai || s.cls === SoldierClass.CREWMAN || s.cls === SoldierClass.PILOT) continue;
      if ((s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < r * r) n++;
    }
    return n;
  }

  /** Books seats for the men of `q` standing within r of (x, z), the leader first, then the nearest. */
  private bookSeats(v: VehicleLike, man: VehicleManifest, q: SquadBlackboard, x: number, z: number, r: number, time: number): number {
    const before = man.reserved, near: { s: SoldierLike; d: number }[] = [];
    for (let i = 0; i < q.count; i++) {
      const s = this.game.soldiers[q.members[i]], d = Math.hypot(s.pos.x - x, s.pos.z - z);
      if (d < r) near.push({ s, d: s.id === q.leader ? -1 : d });
    }
    near.sort((a, b) => a.d - b.d);
    for (const m of near) this.reservePassenger(m.s, v, man, q, time);
    return man.reserved - before;
  }

  /** Is `q` going to the same place as the squad this vehicle was sent for? */
  private sameWay(man: VehicleManifest, q: SquadBlackboard): boolean {
    if (man.exclusive || man.squadId < 0 || (q as any).sfName) return false;
    const p = this.squads.squads[man.squadId];
    if (p === q || man.pool.includes(q.id)) return false;
    if (squadGoal(p, P4) < 0 || squadGoal(q, P5) < 0) return false;
    return (p.objective !== null && p.objective === q.objective && p.order === q.order) || Math.hypot(P4[0] - P5[0], P4[1] - P5[1]) < SAME_WAY;
  }

  /** Another squad shares the ride. */
  private addChalk(v: VehicleLike, man: VehicleManifest, q: SquadBlackboard): void {
    man.pool.push(q.id);
    q.vehicle = v.id; q.posture = Posture.MOUNTED;
    this.stats.pooled++;
  }

  /** Seats for passengers on a vehicle (taken or not). */
  seatsOf(v: VehicleLike): number {
    const man = this.manifests[v.id];
    let n = 0;
    for (let i = 0; i < v.seats.length; i++) if (man.seatRole[i] === SeatRole.PASSENGER) n++;
    return n;
  }

  /** Fewest men worth flying in it (0: no minimum). */
  minLoad(v: VehicleLike): number { const n = this.seatsOf(v); return n >= HEAVY_SEATS ? Math.ceil(n * HEAVY_FILL) : 0; }

  /** A heavy transport about to leave nearly empty: 0 go, 1 hold for another squad, 2 not worth the flight. */
  private loadGate(v: VehicleLike, man: VehicleManifest, aboard: number, time: number): number {
    if (man.exclusive || aboard === 0 || aboard >= this.minLoad(v)) return 0;
    if (man.holdSince < 0) { man.holdSince = time; man.waitUntil = Math.max(man.waitUntil, time + 45); this.stats.heavyHolds++; }
    if (time - man.holdSince < 45) return 1;
    this.stats.heavyOff++;
    man.lastTrip = `lift called off: ${aboard} aboard an aircraft for ${this.seatsOf(v)}`;
    return 2;
  }

  /** Room left on a lift that has not taken off, for one more squad going the same way (the theater commander asks). */
  liftRoom(heli: number): number {
    const man = heli >= 0 ? this.manifests[heli] : null;
    if (!man || man.insertSquad < 0 || man.exclusive || !(man.mode === VMode.BOARDING || (man.mode === VMode.EGRESS && man.fieldPickup))) return 0;
    const v = this.game.vehicles.list[heli];
    let n = this.freePassengerSeats(v, man);
    if (man.fieldPickup) for (const q of this.chalks(man)) n -= q.dismounted;
    return Math.max(0, n);
  }

  /** One more squad for a booked lift: at the pad when it loads there, at the landing zone when it comes out. */
  joinInsertion(heli: number, q: SquadBlackboard, time: number): boolean {
    if (this.liftRoom(heli) < 1 || (q as any).sfName) return false;
    const v = this.game.vehicles.list[heli], man = this.manifests[heli];
    if (man.pool.includes(q.id) || man.squadId === q.id) return false;
    if (man.fieldPickup) {
      if (this.menWithin(q, man.dismountX, man.dismountZ, 180) < 1) return false;
      q.destX = man.dismountX; q.destZ = man.dismountZ; q.destR = 12;
    } else {
      if (this.bookSeats(v, man, q, v.pos.x, v.pos.z, 350, time) < 1) return false;
      q.destX = v.pos.x; q.destZ = v.pos.z; q.destR = 10;
      man.waitUntil = Math.max(man.waitUntil, time + this.padWait(v, man));
    }
    this.addChalk(v, man, q);
    q.order = Order.AIRLIFT;
    return true;
  }

  /** Boarding window for an aircraft on its pad: the furthest booked man's walk. */
  private padWait(v: VehicleLike, man: VehicleManifest): number {
    let far = 0;
    for (let i = 0; i < man.ticket.length; i++) {
      const s = man.ticket[i] >= 0 ? this.game.soldiers[this.tickets[man.ticket[i]].soldierId] : null;
      if (s && s.alive) far = Math.max(far, Math.hypot(s.pos.x - v.pos.x, s.pos.z - v.pos.z));
    }
    return Math.min(130, 25 + far / 3);
  }

  /** The aircraft could not get down at the squad: the lift is off and everyone is free again. */
  private abortPickup(v: VehicleLike, man: VehicleManifest, time: number): void {
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) this.releaseTicket(man.ticket[i]);
    for (const q of this.chalks(man)) if (q.vehicle === v.id) q.vehicle = -1;
    if (man.insertSquad >= 0) { const q = this.squads.squads[man.insertSquad]; if (q.vehicle === v.id) q.vehicle = -1; }
    if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) {
      this.radio.release(man.msg, 'nowhere to land');
      // (what one helicopter could not do there the next cannot either: vehicles on the ground have the first call on it now)
      if (this.groundRide(man.msg)) { (man.msg as any).noLzId = man.msg.id; (man.msg as any).noLzT = time; man.msg.expires = Math.max(man.msg.expires, time + 35); }
    }
    man.msg = null; man.insertSquad = -1; man.squadId = -1; man.fieldPickup = false; man.lzTries = 0; man.lzBad.length = 0;
    man.lastTrip = 'no place to land at the squad'; man.idleSince = time;
    this.stats.pickupsOff++;
    man.setMode(VMode.RETURN, time);
  }

  /** Is there a crewed, empty ground carrier with nothing to do near enough to answer this request? */
  private groundRide(m: RadioMessage): boolean {
    const nav: any = this.game.nav;
    for (const v of this.game.vehicles.list) {
      const V = v as any, x = this.manifests[v.id];
      if (!v.alive || v.isAircraft || V.def.naval || V.dockShip || v.team !== m.team || !v.seats[0] || !v.def.passengers || x.squadId >= 0 || x.supports >= 0 || x.opPhase >= 0 || x.servicing || this.locked[v.id]) continue;
      if ((v.pos.x - m.x) ** 2 + (v.pos.z - m.z) ** 2 < 500 * 500 && (!nav.sameLandmass || nav.sameLandmass(v.pos.x, v.pos.z, m.x, m.z))) return true;
    }
    return false;
  }

  /**
   * A carrier in a garage bay has its troop door against the back wall: it pulls out until the door is clear of the
   * building and loads there (`loadSpot`, driven to by ctlCarrier; the men wait beside it, perception-utility.ts).
   */
  private setLoadSpot(v: VehicleLike): void {
    const V = v as any;
    V.loadSpot = null;
    if (v.isAircraft || !V.def.rearAccess || !V.accessPoint) return;
    let seat = -1;
    for (let i = 1; i < v.seats.length && seat < 0; i++) if (V.def.seats[i].role === 'passenger' && !V.def.seats[i].front) seat = i;
    if (seat < 0) return;
    V.accessPoint(seat, P3V);
    const ax = P3V.x, az = P3V.z, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    if (!this.indoors(ax, az, 0)) return;
    for (let d = 3; d <= 40; d += 1.5) {
      if (this.indoors(ax + fx * d, az + fz * d, 2.5)) continue;
      const x = v.pos.x + fx * d, z = v.pos.z + fz * d;
      if (!(this.game.nav as any).rayClear || (this.game.nav as any).rayClear(v.pos.x, v.pos.z, x, z)) { V.loadSpot = { x, z, t: -1 }; this.stats.pullOuts++; }
      return;
    }
  }

  /** Inside a building's footprint grown by m? */
  private indoors(x: number, z: number, m: number): boolean {
    for (const b of (this.game.map as any).buildings as any[]) {
      const dx = x - b.x, dz = z - b.z;
      if (dx * dx + dz * dz > (b.w + b.d + m) ** 2 || b.state >= 2 || b.deck) continue;
      const c = Math.cos(b.rot), n = Math.sin(b.rot);
      if (Math.abs(dx * c - dz * n) < b.w / 2 + m && Math.abs(dx * n + dz * c) < b.d / 2 + m) return true;
    }
    return false;
  }

  /** A seat taken directly (the player) voids any reservation on it. */
  onEnter(v: VehicleLike, s: SoldierLike, seat: number): void {
    const idx = this.manifests[v.id].ticket[seat];
    if (idx >= 0 && this.tickets[idx].soldierId !== s.id) this.releaseTicket(idx);
  }

  onSoldierDeath(s: SoldierLike): void {
    if (this.st.ticket[s.id] >= 0) this.releaseTicket(this.st.ticket[s.id]);
  }

  onVehicleDestroyed(v: VehicleLike): void {
    const man = this.manifests[v.id];
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0) this.releaseTicket(man.ticket[i]);
    if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.release(man.msg, `${v.def.label.toLowerCase()} destroyed`);
    if (man.insertSquad >= 0) { const q = this.squads.squads[man.insertSquad]; if (q.vehicle === v.id) q.vehicle = -1; }
    for (const q of this.chalks(man)) if (q.vehicle === v.id) q.vehicle = -1;
    (v as any).loadSpot = null; man.fieldPickup = false; man.lzTries = 0; man.lzBad.length = 0; man.comingFor = false;
    man.digSite = null; man.digSquad = -1;
    if (man.supports >= 0) {
      const q = this.squads.squads[man.supports];
      if (q.transport === v.id) {
        // Destroyed coming to fetch them or carrying them: no more vehicles are sent into that for a while.
        const enRoute = man.supportState === 'pickup' || man.supportState === 'riding' || man.extracting;
        q.transport = -1; q.transportState = 'lost'; q.transportT = this.game.time;
        q.transportWhy = enRoute ? 'transport destroyed on the way; no vehicle will be sent here for 90 s' : 'transport destroyed';
        if (enRoute) q.noLiftUntil = Math.max(q.noLiftUntil, this.game.time + 90);
      }
      this.stats.rel.lost = (this.stats.rel.lost || 0) + 1;
      man.supports = -1; man.supportState = 'lost'; man.extracting = false;
    }
    for (const id of man.riderSquads) { const q = this.squads.squads[id]; if (q.vehicle === v.id) { q.vehicle = -1; q.posture = Posture.ASSAULT; } }
    man.msg = null; man.squadId = -1; man.mode = VMode.PARKED; man.insertSquad = -1; man.riderSquad = -1; man.servicing = false;
    v.ropes = false;
  }

  // ================================================================= helicopter insertions

  /** A transport helicopter parked at its pad with a pilot and nothing to do, or -1. */
  idleTransport(team: number, ashore = false, onShip: any = null): number {
    const list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!this.isIdleTransport(i, team)) continue;
      // (ashore: not one of a ship's air group; onShip: only one of that ship's)
      if ((ashore && (v as any).navShip) || (onShip && (v as any).navShip !== onShip)) continue;
      return i;
    }
    return -1;
  }

  /** Every transport helicopter of a side that idleTransport would accept. */
  idleTransports(team: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.manifests.length; i++) if (this.manifests[i].archetype === A.TRANSPORT_HELI && this.isIdleTransport(i, team)) out.push(i);
    return out;
  }

  private isIdleTransport(i: number, team: number): boolean {
    const v = this.game.vehicles.list[i], man = this.manifests[i], p = v.seats[0];
    return man.archetype === A.TRANSPORT_HELI && v.alive && !this.locked[i] && (v.occupied ? v.team : v.spawn.team) === team &&
      !!p && !!p.ai && man.mode === VMode.PARKED && man.squadId < 0 && man.insertSquad < 0 && !man.msg && v.altitude <= 2.5 && v.health >= v.def.health * 0.5;
  }

  /**
   * Standing resupply drop zone for an idle transport aircraft: the flag its side holds furthest from the aircraft
   * (at least 1.2 km) with friendly troops within 250 m and no enemy within 300 m; the drop point is 60 m short of
   * it on the home side. False when there is none.
   */
  private forwardDrop(v: VehicleLike, out: number[] | Float32Array): boolean {
    const flags = this.game.capture.flags, team = v.occupied ? v.team : (v as any).spawn.team;
    let best: any = null, bd = 1200 * 1200;
    for (const f of flags) {
      if (f.owner !== team || f.base) continue;
      const d = (f.x - v.pos.x) ** 2 + (f.z - v.pos.z) ** 2;
      if (d <= bd || this.friendliesNear(team, f.x, f.z, 250) < 2 || this.enemiesNear(team, f.x, f.z, 300) > 0) continue;
      bd = d; best = f;
    }
    if (!best) return false;
    const d = Math.sqrt(bd);
    out[0] = best.x - ((best.x - v.pos.x) / d) * 60; out[1] = best.z - ((best.z - v.pos.z) / d) * 60;
    return true;
  }

  /** A transport aircraft parked, crewed and free for a job (-1 none). */
  idlePlane(team: number): number {
    const list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const v = list[i], man = this.manifests[i];
      if (man.archetype !== A.TRANSPORT_PLANE || !v.alive || this.locked[i] || (v.occupied ? v.team : v.spawn.team) !== team) continue;
      const p = v.seats[0];
      if (!p || !p.ai || man.mode !== VMode.PARKED || man.squadId >= 0 || man.insertSquad >= 0 || man.msg || man.planeJob) continue;
      if (v.altitude > 2.5 || v.health < v.def.health * 0.5) continue;
      return i;
    }
    return -1;
  }

  /**
   * How a transport aircraft puts a squad down near (x, z): air-landed on an airstrip we can use within 450 m of
   * it when nobody hostile is around the strip, otherwise by parachute.
   */
  planeMethod(team: number, x: number, z: number): number {
    const rw = this.usableRunway(team, x, z, 450);
    if (rw && this.contactsNear(team, (rw.x0 + rw.x1) / 2, (rw.z0 + rw.z1) / 2, 250, this.game.time) === 0) return Insert.LAND;
    return Insert.PARA;
  }

  /** Nearest runway a side may use: its own, or a neutral airstrip whose nearest flag it holds (null none in range). */
  usableRunway(team: number, x: number, z: number, maxD = 1e9): any {
    const flags = this.game.capture.flags;
    let best = null, bd = maxD * maxD;
    for (const rw of (this.game.map as any).runways) {
      const cx = (rw.x0 + rw.x1) / 2, cz = (rw.z0 + rw.z1) / 2;
      // Milestone 5: a cratered strip is closed until IMR-2 / engineers grade it.
      if (rw.craters && rw.craters.length) continue;
      if (rw.team !== team) {
        if (rw.team >= 0) continue;
        let nf = null, nd = 1e12;
        for (const f of flags) { const d = (f.x - cx) ** 2 + (f.z - cz) ** 2; if (d < nd) { nd = d; nf = f; } }
        if (!nf || nf.owner !== team) continue;
      }
      const d = (cx - x) ** 2 + (cz - z) ** 2;
      if (d < bd) { bd = d; best = rw; }
    }
    return best;
  }

  /** Landing set-up for a runway: the direction whose roll-out ends nearest the stand it will taxi to. */
  private landingOn(rw: any, tx: number, tz: number): any {
    const end = (x0: number, z0: number, dx: number, dz: number) => (x0 + dx * 400 - tx) ** 2 + (z0 + dz * 400 - tz) ** 2;
    if (end(rw.x0, rw.z0, rw.dx, rw.dz) <= end(rw.x1, rw.z1, -rw.dx, -rw.dz)) return rw;
    return { ...rw, base: rw.base || rw, x0: rw.x1, z0: rw.z1, x1: rw.x0, z1: rw.z0, dx: -rw.dx, dz: -rw.dz, yaw: rw.yaw + Math.PI };
  }

  /** Commander request: board squad `q` on helicopter `heli` and insert it at (x, z) by `method` (Insert.*). */
  requestInsertion(heli: number, q: SquadBlackboard, x: number, z: number, method: number, time: number): boolean {
    const v = this.game.vehicles.list[heli], man = this.manifests[heli];
    this.gatherPoint(q, P4);
    const gx = P4[0], gz = P4[1];
    man.squadId = q.id; man.reserved = 0; man.lzTries = 0; man.lzBad.length = 0; man.holdSince = -1;
    const far = Math.hypot(gx - v.pos.x, gz - v.pos.z);
    // (in the field: seats are booked when the helicopter is down beside them)
    const field = (far > 300 || !!(v as any).navShip) && v.isAircraft && man.archetype === A.TRANSPORT_HELI;
    if (field ? this.menWithin(q, gx, gz, 150) < Math.max(1, this.menWithin(q, gx, gz, 450) * 0.6) || this.freePassengerSeats(v, man) === 0 : this.bookSeats(v, man, q, v.pos.x, v.pos.z, Math.max(350, far + 60), time) === 0) { man.squadId = -1; return false; }
    man.insertSquad = q.id; man.insertMethod = method; man.dropX = x; man.dropZ = z;
    { const atc = (this.game as any).atc; if (atc) atc.assigned(v, `${method === Insert.PARA ? 'paradrop' : method === Insert.ROPE ? 'fast-rope insertion' : 'air assault'} near ${this.squads.flagName(x, z)}, squad ${q.id}`); }
    q.vehicle = heli; q.posture = Posture.MOUNTED;
    q.order = Order.AIRLIFT;
    // (a ship's helicopter always goes to fetch it: a squad cannot walk out onto her flight deck)
    if (field) {
      // Squad out in the field: the helicopter flies to it, lands beside it and picks it up there (the squad waits
      // where it is; its seats are reserved when the helicopter is down).
      man.reserved = 1; man.fieldPickup = true;
      // (the landing spot: open ground near the squad — not the roof of the barracks it is standing beside)
      this.heliLz(gx, gz, P2);
      man.dismountX = P2[0]; man.dismountZ = P2[1]; man.lzMarked = false;
      q.destX = gx; q.destZ = gz; q.destR = 12;
      man.setMode(VMode.EGRESS, time);
      this.stats.fieldPickups++;
      return true;
    }
    man.fieldPickup = false;
    // The squad's goal is the pad until it is airborne, then the drop zone (canopies steer there).
    q.destX = v.pos.x; q.destZ = v.pos.z; q.destR = 10;
    // Boarding window sized to the walk to the pad.
    man.waitUntil = time + this.padWait(v, man);
    man.setMode(VMode.BOARDING, time);
    return true;
  }

  /**
   * Craft-ops (naval craft): a transport helicopter flies out to a boat and hovers 12 m over her hoist point, matching
   * her way, while her squad climbs the rope into it one at a time (craft-ops.js calls hoistBoard for each). Then it
   * carries them on: inserted at (x, z) by `method` when given, else back to land them beside its pad.
   */
  requestHoist(heli: number, q: SquadBlackboard, craft: any, x: number, z: number, method: number, time: number): boolean {
    const v = this.game.vehicles.list[heli], man = this.manifests[heli];
    if (!v || man.mode !== VMode.PARKED || this.locked[heli]) return false;
    man.squadId = q.id; man.reserved = q.alive;
    man.hoistCraft = craft; man.hoistSteady = false; man.hoistDone = false;
    if (Number.isFinite(x)) { man.insertSquad = q.id; man.insertMethod = method; man.dropX = x; man.dropZ = z; }
    else { man.insertSquad = -1; man.dropX = (v as any).spawn.x + 30; man.dropZ = (v as any).spawn.z + 30; }
    q.vehicle = heli; q.posture = Posture.MOUNTED; q.order = Order.AIRLIFT;
    { const atc = (this.game as any).atc; if (atc) atc.assigned(v, `hoist from ${craft.def.name}, squad ${q.id}`); }
    man.setMode(VMode.HOIST, time);
    this.stats.hoists++;
    return true;
  }

  /** Hoisting helicopter steady over its boat (the next man may climb). */
  hoistReady(heli: number): boolean { const man = this.manifests[heli]; return !!man && man.mode === VMode.HOIST && man.hoistSteady; }

  /** A soldier at the top of the rope: into a free passenger seat. */
  hoistBoard(heli: number, o: any): boolean {
    const v = this.game.vehicles.list[heli], man = this.manifests[heli];
    for (let i = 1; i < v.seats.length; i++) {
      if (v.seats[i] || man.seatRole[i] !== SeatRole.PASSENGER) continue;
      o.pinned = false; o.rappel = false;
      return v.enter(o, i) === i;
    }
    return false;
  }

  /** The lift is over (everyone up, or the boat gone): fly them on. */
  hoistFinish(heli: number): void { const man = this.manifests[heli]; if (man && man.mode === VMode.HOIST) man.hoistDone = true; }

  private ctlHoist(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const c = man.hoistCraft, aboard = this.passengersAboard(v, man);
    const lost = !c || !c.alive || c.sunk || time - man.modeTime > 240;
    if (man.hoistDone || lost) {
      v.ropes = false; man.hoistCraft = null; man.hoistSteady = false;
      const q = man.squadId >= 0 ? this.squads.squads[man.squadId] : null;
      if (aboard > 0) {
        man.dismountX = man.dropX; man.dismountZ = man.dropZ;
        if (man.insertSquad < 0 && q) { q.destX = man.dropX; q.destZ = man.dropZ; q.destR = 15; }
        man.setMode(VMode.TRANSIT, time);
      } else {
        if (q && q.vehicle === v.id) { q.vehicle = -1; q.posture = Posture.ASSAULT; }
        man.squadId = -1; man.insertSquad = -1; man.setMode(VMode.RETURN, time);
      }
      return;
    }
    const hp = c.L.craft && c.L.craft.hoist ? c.L.craft.hoist : { x: 0, y: c.def.D, z: 0 };
    const w = c.toWorld(hp.x, hp.y, hp.z, new (c.pos.constructor as any)());
    // (lead her a second: the helicopter matches her way)
    const sx = w.x + c.vel.x * 1.0, sz = w.z + c.vel.z * 1.0, d = Math.hypot(sx - v.pos.x, sz - v.pos.z);
    if (d > 60) { a.heliAlt = this.aaAlong(v, sx, sz, time) ? 16 : 28; a.heliTransit = true; a.heliHover = false; this.drive(a, sx, sz); man.hoistSteady = false; v.ropes = false; return; }
    a.heliHover = true; a.heliAlt = 12; a.heliTransit = false; this.drive(a, sx, sz);
    man.hoistSteady = d < 6 && v.altitude > 7 && v.altitude < 19 && Math.abs(v.airspeed - Math.abs(c.speed)) < 4;
    v.ropes = man.hoistSteady || (v.ropes && d < 10);
    if (time < man.evadeUntil) this.flares(v, time);
  }

  insertionPending(heli: number, squadId: number): boolean {
    if (heli < 0) return false;
    const man = this.manifests[heli];
    return man.insertSquad === squadId || (man.insertSquad >= 0 && man.pool.includes(squadId));
  }

  /** Operation cancelled before take-off: free the seats and the helicopter (airborne insertions finish on their own). */
  cancelInsertion(heli: number, squadId: number): void {
    if (heli < 0) return;
    const man = this.manifests[heli];
    const v = this.game.vehicles.list[heli];
    // (still on its way out to the squad, nobody aboard: it turns round)
    if (man.insertSquad === squadId && man.fieldPickup && (man.mode === VMode.EGRESS || man.mode === VMode.LAND)) { this.abortPickup(v, man, this.game.time); return; }
    if (man.insertSquad !== squadId || man.mode !== VMode.BOARDING) return;
    (v as any).stickAt = null;
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) this.releaseTicket(man.ticket[i]);
    for (const q of this.chalks(man)) if (q.vehicle === heli) q.vehicle = -1;
    if (this.passengersAboard(v, man) > 0) this.dismountPassengers(v);
    man.insertSquad = -1; man.squadId = -1; man.setMode(VMode.PARKED, this.game.time); man.idleSince = this.game.time;
  }

  /** One passenger out of the door: on a fast-rope (rappel) or by parachute (high pass). */
  private dropOne(v: VehicleLike, man: VehicleManifest, rope: boolean): boolean {
    const chalks = this.chalks(man);
    for (let i = 1; i < v.seats.length; i++) {
      const o = v.seats[i];
      const carried = o ? chalks.find((q) => q === o.squad) || (chalks.length ? chalks[0] : null) : null;
      if (!o || !o.ai || (man.seatRole[i] !== SeatRole.PASSENGER && !(carried && o.squad === carried))) continue;
      const side = (i & 1) ? 1 : -1;
      if (carried) { carried.destX = man.dropX; carried.destZ = man.dropZ; carried.destR = 14; }
      v.exit(o);
      if (rope) {
        // Slide down the rope from the side door, below the hovering airframe.
        const lx = Math.cos(v.yaw), lz = -Math.sin(v.yaw);
        o.parachute = false; o.rappel = true; o.velY = -1;
        o.pos.x = v.pos.x + lx * side * (v.def.half[0] + 0.5); o.pos.z = v.pos.z + lz * side * (v.def.half[0] + 0.5);
        o.pos.y = v.pos.y - 0.8;
      }
      return true;
    }
    return false;
  }

  /** A building under (or just behind) the aircraft, where a vehicle dropped now would come down. */
  /** Open ground for a helicopter to set down near (x, z): clear of buildings, trees and water, within ~90 m. */
  private heliLz(x: number, z: number, out: number[] | Float32Array, bad: number[] = []): boolean {
    const T = this.game.map.terrain, B = (this.game.map as any).buildings as any[];
    const clear = (px: number, pz: number) => {
      if (!T.inBounds(px, pz, 30) || T.height(px, pz) < 0.5 || this.foliage.at(px, pz) > 0.25) return false;
      if (Math.abs(T.height(px + 6, pz) - T.height(px - 6, pz)) + Math.abs(T.height(px, pz + 6) - T.height(px, pz - 6)) > 3) return false;
      for (let i = 0; i < B.length; i++) { const b = B[i], r = Math.max(b.w || 0, b.d || 0) / 2 + 12; if (Math.abs(b.x - px) < r && Math.abs(b.z - pz) < r) return false; }
      for (let k = 0; k < bad.length; k += 2) if (Math.hypot(bad[k] - px, bad[k + 1] - pz) < 24) return false;
      // Nothing standing under the rotor disc (lamp posts, masts, tents, parked vehicles): it came to rest on top of
      // them, metres up, and never got its skids down.
      for (let k = 0; k < 9; k++) {
        const r = k ? 6.5 : 0, qx = px + Math.cos(k * Math.PI / 4) * r, qz = pz + Math.sin(k * Math.PI / 4) * r, gy = Math.max(0, T.height(qx, qz));
        if ((this.game as any).physics.obstacleAlong(qx, gy + 30, qz, 0, -1, 0, 40) < 28.6) return false;
      }
      return true;
    };
    for (let r = 0; r <= 90; r += 15) {
      for (let k = 0, n = r ? 8 : 1; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r * 0.05, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
        if (clear(px, pz)) { out[0] = px; out[1] = pz; return true; }
      }
    }
    out[0] = x; out[1] = z;
    return false;
  }

  /** Where a helicopter sets men down at their own base: beside its pad, else a clear place inside the walls or just outside them. */
  private homeLz(v: VehicleLike, out: Float32Array): void {
    // (a ship's helicopter has its place on deck: 30 m beside that is the sea)
    if (!(v as any).navShip && this.heliLz(v.spawn.x + 30, v.spawn.z + 30, out)) return;
    const b = BASES.find((k: any) => k.team === v.team);
    if (b) for (const u of [100, 170, BASE.wall + 60]) for (const w of [0, 130, -130, 250, -250]) if (this.heliLz(b.x + b.inland * u, b.z + w, out)) return;
    out[0] = v.spawn.x + 30; out[1] = v.spawn.z + 30;
  }

  private roofBelow(v: VehicleLike): boolean {
    const bx = v.pos.x - Math.sin(v.yaw) * 20, bz = v.pos.z - Math.cos(v.yaw) * 20;
    for (const b of (this.game.map as any).buildings) {
      const r = Math.max(b.w || 0, b.d || 0) / 2 + 10;
      if (Math.abs(b.x - bx) < r && Math.abs(b.z - bz) < r) return true;
    }
    return false;
  }

  private finishInsertion(v: VehicleLike, man: VehicleManifest, time: number): void {
    if (man.insertSquad >= 0) for (const q of man.squadId >= 0 ? this.chalks(man) : [this.squads.squads[man.insertSquad]]) {
      q.vehicle = -1; q.posture = Posture.ASSAULT; q.objectiveTime = time;
      // Post-touchdown assault vector: straight at the objective's capture ring (no attack waypoint, no regroup
      // walk), and the capture decision (final assault / suppress-and-bound / pinned) is taken at once.
      const f = q.objective;
      if (f && f.owner !== q.team) {
        q.order = Order.ATTACK; q.axisDone = true; q.destX = f.x; q.destZ = f.z; q.destR = 12; q.planTime = -100;
        q.capFlag = f.id; q.capBestD = Math.hypot(f.x - q.cx, f.z - q.cz); q.capBestT = time - 16;
        this.stats.assaultVectors++;
      }
    }
    man.insertSquad = -1; man.squadId = -1;
    v.ropes = false;
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) this.releaseTicket(man.ticket[i]);
    man.setMode(VMode.RETURN, time);
  }

  // ================================================================= crew assignment

  /** Seat-role affinity of a soldier class (0 = never). */
  private affinity(cls: number, role: number, arch: number): number {
    // Emplacements are manned by the infantry holding the position, never by vehicle crews or pilots.
    if (arch === A.TURRET) return cls === SoldierClass.RIFLEMAN ? 0.8 : cls === SoldierClass.SUPPORT ? 0.6 : cls === SoldierClass.AT ? 0.35 : cls === SoldierClass.SPOTTER ? 0.3 : 0;
    if (role === SeatRole.PILOT) return cls === SoldierClass.PILOT ? 1 : 0;
    // The supplier in the cargo bed: an ammo bearer by trade, else any rifle or crewman.
    if (role === SeatRole.SUPPLIER) return cls === SoldierClass.SUPPORT ? 0.9 : cls === SoldierClass.CREWMAN ? 0.6 : cls === SoldierClass.RIFLEMAN ? 0.55 : cls === SoldierClass.PILOT ? 0 : 0.25;
    if (role === SeatRole.DRIVER) {
      if (cls === SoldierClass.CREWMAN) return 1;
      if (cls === SoldierClass.SUPPORT) return 0.55;
      if (arch === A.TRUCK) return cls === SoldierClass.RIFLEMAN ? 0.5 : cls === SoldierClass.AT ? 0 : 0.25;
      return cls === SoldierClass.RIFLEMAN ? 0.3 : 0;
    }
    if (role === SeatRole.GUNNER || role === SeatRole.COMMANDER) {
      const air = arch === A.ATTACK_HELI || arch === A.TRANSPORT_HELI;
      if (cls === SoldierClass.CREWMAN) return air ? 0.7 : 0.9;
      if (cls === SoldierClass.PILOT) return air && arch === A.ATTACK_HELI ? 0.8 : 0.1;
      if (cls === SoldierClass.AT) return 0.75; // heavy weapons on exposed mounts
      if (cls === SoldierClass.RIFLEMAN) return 0.45;
      if (cls === SoldierClass.SUPPORT) return 0.35;
      return 0.15;
    }
    return 0;
  }

  /** Which seats an archetype wants crewed (driver always; gunners for weapons platforms). */
  private wantsSeat(v: VehicleLike, seat: number, man: VehicleManifest): boolean {
    const role = man.seatRole[seat];
    if (role === SeatRole.DRIVER || role === SeatRole.PILOT) return true;
    if (role === SeatRole.PASSENGER) return false;
    if (role === SeatRole.SUPPLIER) return true;
    const arch = man.archetype;
    if (role === SeatRole.COMMANDER) return arch === A.MBT || arch === A.HT || arch === A.MEDEVAC;
    return v.def.seatMounts[seat].length > 0;
  }

  /** Fills driver / pilot / gunner seats with the best-suited free soldiers (1 Hz). */
  /**
   * Fills seats by class affinity (1 Hz): pass 0 drivers / pilots, pass 1
   * gunners and commanders, vehicles in crew-priority order (armour and air
   * defence before logistics). Candidates are the side's crewmen and pilots
   * (crew squads, any distance) plus the fire team boarding that carrier.
   */
  private assignCrews(time: number): void {
    const list = this.game.vehicles.list, order = this.crewOrder;
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < order.length; k++) {
        const vi = order[k], v = list[vi], man = this.manifests[vi];
        // Burning hulls are not re-crewed (no bail / re-board loops) until a supply truck patches them up.
        if (!v.alive || this.locked[vi] || (v.isAircraft && v.altitude > 2.5) || v.health < v.def.health * AI_TUNING.criticalBurn * 1.6) continue;
        const playerDriver = !!v.seats[0] && v.seats[0].isPlayer;
        const driverSet = !!v.seats[0] || man.ticket[0] >= 0;
        if (pass === 0) { if (!driverSet) this.fillSeat(v, man, 0, time); continue; }
        if (!driverSet) continue;
        for (let seat = 1; seat < v.seats.length; seat++) {
          if (v.seats[seat] || man.ticket[seat] >= 0 || !this.wantsSeat(v, seat, man)) continue;
          // A human driver keeps the main gun: no bot takes the seat it falls back from.
          if (playerDriver && v.def.fallbackFrom[0] === seat) continue;
          this.fillSeat(v, man, seat, time);
        }
      }
    }
  }

  /**
   * Side that may man an emplacement: its owner for base guns; for outpost
   * guns, whoever holds the objective it stands at (-1: nobody yet).
   */
  turretTeam(v: VehicleLike): number {
    if (v.occupied) return v.team;
    if (v.spawn.team >= 0) return v.spawn.team;
    const flags = this.game.capture.flags;
    let best = -1, bd = 120 * 120;
    for (const f of flags) { const d = (f.x - v.pos.x) ** 2 + (f.z - v.pos.z) ** 2; if (!f.base && d < bd) { bd = d; best = f.owner; } }
    return best;
  }

  private fillSeat(v: VehicleLike, man: VehicleManifest, seat: number, time: number): void {
    const turret = man.archetype === A.TURRET;
    // Coastal guns are worked by their battery crews (src/naval/coastal.js); only a player takes the layer's seat.
    if (turret && (v.def as any).autoCrew) return;
    const team = turret ? this.turretTeam(v) : v.occupied ? v.team : v.spawn.team, role = man.seatRole[seat];
    if (team < 0) return;
    const squads = this.squads.squads, soldiers = this.game.soldiers;
    let best: SoldierLike | null = null, bestScore = 0.02;
    for (let qi = 0; qi < squads.length; qi++) {
      const q = squads[qi];
      if (q.team !== team) continue;
      if (turret) {
        // Only a squad holding this position mans its gun (one member; the rest keep defending).
        if (q.kind !== SquadKind.INFANTRY || (q.order !== Order.DEFEND && q.order !== Order.HOLD && q.garrison < 0) || q.vehicle >= 0) continue;
        if ((q.destX - v.pos.x) ** 2 + (q.destZ - v.pos.z) ** 2 > 70 * 70) continue;
      } else if (q.kind === SquadKind.INFANTRY && man.squadId !== q.id && !man.pool.includes(q.id)) continue; // fire teams only crew the carrier they board; crews mount anything
      for (let i = 0; i < q.count; i++) {
        const s = soldiers[q.members[i]];
        if (!s.alive || s.isPlayer || !s.ai || s.vehicle || this.st.ticket[s.id] >= 0) continue;
        if (this.noSeatV[s.id] === v.id && time < this.noSeatUntil[s.id]) continue;
        // The field hospital's ambulances: their NCU drivers (VeOp Amb.) take the wheel, and drive nothing else.
        if (!!(s as any).ncuAmb !== (seat === 0 && !!(v as any).spawn.hospital) && ((s as any).ncuAmb || seat === 0)) continue;
        let aff = this.affinity(s.cls, role, man.archetype);
        // Milestone 4: the ambulance's attendant seat is a medic's; operators prefer the family they trained on.
        if (man.archetype === A.MEDEVAC && role === SeatRole.COMMANDER) aff = (s as any).role === Role.MEDIC ? 1 : (s as any).profile === 8 ? 0.9 : 0;
        else if ((s as any).role === Role.OPERATOR) aff *= 0.55 + 0.45 * profileAffinity((s as any).profile, v.def.type);
        if (aff <= 0) continue;
        const d = Math.hypot(s.pos.x - v.pos.x, s.pos.z - v.pos.z);
        if (d > (turret ? 45 : q.kind === SquadKind.INFANTRY ? 60 : 900)) continue;
        if (turret && s.id === q.leader) continue;
        const score = aff * (1 - d / 1000);
        if (score > bestScore) { bestScore = score; best = s; }
      }
    }
    if (best) this.reserve(best, v, seat, -1, time);
  }

  /**
   * Waiting post for an unassigned crewman / pilot: beside the highest-priority
   * vehicle of its side that still lacks a driver (null when none).
   */
  crewPost(s: SoldierLike, out: Float32Array): boolean {
    const list = this.game.vehicles.list, order = this.crewOrder, pilot = s.cls === SoldierClass.PILOT;
    let bestD = 1e12, found = false;
    for (let k = 0; k < order.length; k++) {
      const v = list[order[k]], man = this.manifests[order[k]];
      if (!v.alive || this.locked[v.id] || v.seats[0] || man.ticket[0] >= 0 || v.isAircraft !== pilot || man.archetype === A.TURRET) continue;
      if (!!(v as any).spawn.hospital !== !!(s as any).ncuAmb) continue;
      if (v.health < v.def.health * AI_TUNING.criticalBurn * 1.6) continue;
      if ((v.occupied ? v.team : v.spawn.team) !== s.team) continue;
      const d = (v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2;
      if (d < bestD) { bestD = d; out[0] = v.pos.x + v.def.half[0] + 4; out[1] = v.pos.z; found = true; }
    }
    return found;
  }

  /**
   * Squad-synchronised boarding: a squad whose objective is far claims the
   * nearest carrier with room; passenger tickets are reserved for its members
   * first and the driver waits for them (T_wait or 75 % aboard).
   */
  private squadSyncBoarding(time: number): void {
    const list = this.game.vehicles.list;
    for (let qi = 0; qi < this.squads.squads.length; qi++) {
      const q = this.squads.squads[qi];
      if (q.kind !== SquadKind.INFANTRY || q.vehicle >= 0 || q.dismounted < 1 || q.order === Order.AIRLIFT) continue;
      // Purpose gate (REBOARD_TRANSPORT): mount up again only when the next objective is far, the squad is not
      // pinned, an intact carrier with room is within 120 m and the ride actually gets it there.
      if (squadGoal(q, P2) < 0) continue;
      const G = this.gateCtx;
      G.nextDist = Math.hypot(P2[0] - q.cx, P2[1] - q.cz);
      G.pinned = q.contactCentroid(time, 10, P3) > 0 || (q.order === Order.ATTACK && q.axisDone) ||
        q.posture === Posture.BOUND || q.posture === Posture.FLANK || q.posture === Posture.HOLD;
      G.footFavoured = !(this.game.nav as any).sameLandmass(q.cx, q.cz, P2[0], P2[1]);
      G.carrierOk = true; G.carrierDist = 0;
      if (!evaluatePurposeGate(G, GateCandidate.REBOARD_TRANSPORT, this.gateOut).ok) continue;
      let best: VehicleLike | null = null, bs = 1e9, share = false;
      // (special forces ride alone: an empty carrier, and nobody else gets into it)
      const alone = !!(q as any).sfName;
      for (let vi = 0; vi < list.length; vi++) {
        const v = list[vi], man = this.manifests[vi];
        // Its own transport waiting nearby (standby / escort / overwatch) takes it back aboard.
        const own = q.transport === vi && man.supports === q.id;
        // Transport helicopters are the theater commander's: air assaults (land / fast-rope / parachute), not taxi rides.
        if (man.archetype === A.TRANSPORT_HELI && this.tasking[q.team]) continue;
        // Not the carrier it just failed to board; and no lift at all toward an objective where transport failed before.
        if ((vi === q.noRideV && time < q.noRideUntil) || time < q.noLiftUntil) continue;
        if (!v.alive || this.locked[vi] || v.health < v.def.health * 0.4 || !CARRIER[man.archetype] || (v.occupied ? v.team : v.spawn.team) !== q.team) continue;
        if (!(v.seats[0] || man.ticket[0] >= 0) || (v.seats[0] && v.seats[0].isPlayer)) continue;
        // Loading for another squad that goes the same way: its spare seats are free for the asking.
        const shared = man.squadId >= 0;
        if (alone && (shared || this.othersAboard(v, man, q))) continue;
        if (shared ? man.exclusive || man.mode !== VMode.BOARDING || man.extracting || man.comingFor || !this.sameWay(man, q) : q.dismounted < 2) continue;
        const idleMode = man.mode === VMode.PARKED || man.mode === VMode.BOARDING || man.mode === VMode.RETURN ||
          ((man.mode === VMode.OVERWATCH || man.mode === VMode.HOLD || man.mode === VMode.SUPPORT) && man.opPhase < 0 && (own || man.supports < 0));
        if (!idleMode) continue;
        if (v.isAircraft && v.altitude > 2.5) continue;
        const d = Math.hypot(v.pos.x - q.cx, v.pos.z - q.cz);
        if (d > 400) continue;
        // Counted man by man: three in four of those hereabouts are within reach of it, and there is room for (nearly) all of them:
        // a carrier that takes only part of a squad splits it in two. (Men half the map away are apart already;
        // strayRides looks after them.)
        const n = this.menWithin(q, v.pos.x, v.pos.z, BOOK_R);
        if (n < Math.max(shared ? 1 : 2, Math.ceil(this.menWithin(q, v.pos.x, v.pos.z, 450) * 0.75))) continue;
        if (this.freePassengerSeats(v, man) < needSeats(n)) continue;
        // The nearest, but a shared seat before a second engine started.
        const sc = d + (shared ? -60 : 0) + (own ? -30 : 0);
        if (sc < bs) { bs = sc; best = v; share = shared; }
      }
      if (!best) continue;
      const man = this.manifests[best.id];
      if (share) {
        if (this.bookSeats(best, man, q, best.pos.x, best.pos.z, BOOK_R, time) === 0) continue;
        this.addChalk(best, man, q);
        man.waitUntil = Math.max(man.waitUntil, Math.min(time + this.boardingWait(best, man), man.modeTime + 90));
        continue;
      }
      this.stats.reboards += q.transportState === 'standby' || q.transportState === 'escort' || q.transportState === 'released' ? 1 : 0;
      man.squadId = q.id; man.reserved = 0; man.comingFor = false;
      if (this.bookSeats(best, man, q, best.pos.x, best.pos.z, BOOK_R, time) === 0) { man.squadId = -1; continue; }
      q.vehicle = best.id;
      q.posture = Posture.MOUNTED;
      this.setLoadSpot(best);
      // Long enough for the furthest member to walk over (a fixed 15 s was shorter than the walk from 90 m, so
      // carriers left part-loaded), bounded at 45 s.
      man.waitUntil = time + this.boardingWait(best, man);
      man.setMode(VMode.BOARDING, time);
      this.relate(best, man, q, 'boarding', 'squad has a long way to go');
    }
  }

  /**
   * Men cut off from their squad (left behind by a full lift, back from the base after a wound): a free seat on any
   * carrier that is loading near them and goes to where their squad goes is theirs.
   */
  private strayRides(time: number): void {
    const list = this.game.vehicles.list;
    this.loading.length = 0;
    for (let vi = 0; vi < list.length; vi++) {
      const v = list[vi], man = this.manifests[vi];
      if (v.alive && v.team >= 0 && man.mode === VMode.BOARDING && man.squadId >= 0 && !man.exclusive && !man.extracting && !man.comingFor && !this.locked[vi] && this.freePassengerSeats(v, man) > 0) this.loading.push(vi);
    }
    if (!this.loading.length) return;
    for (const q of this.squads.squads) {
      if (q.kind !== SquadKind.INFANTRY || q.alive < 2 || (q as any).sfName || q.dismounted === 0) continue;
      const ride = q.vehicle >= 0 && q.dismounted * 2 <= q.alive ? list[q.vehicle] : null;
      if (ride) { P4[0] = ride.pos.x; P4[1] = ride.pos.z; } else this.gatherPoint(q, P4);
      const mx = P4[0], mz = P4[1];
      for (let i = 0; i < q.count; i++) {
        const s = this.game.soldiers[q.members[i]];
        if (!s.alive || s.vehicle || s.isPlayer || !s.ai || this.st.ticket[s.id] >= 0 || time < (this.strayNext[s.id] || 0) || (s.pos.x - mx) ** 2 + (s.pos.z - mz) ** 2 < 300 * 300) continue;
        if (s.cls === SoldierClass.CREWMAN || s.cls === SoldierClass.PILOT) continue;
        for (const vi of this.loading) {
          const v = list[vi], man = this.manifests[vi];
          if (v.team !== q.team || (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2 > BOOK_R * BOOK_R || this.freePassengerSeats(v, man) === 0) continue;
          const lead = man.insertSquad >= 0 ? null : this.squads.squads[man.squadId], tx = lead ? (squadGoal(lead, P5) >= 0 ? P5[0] : NaN) : man.dropX, tz = lead ? P5[1] : man.dropZ;
          // (nearer to his squad, or to where it is bound, by more than half the way)
          if (Number.isNaN(tx) || lead === q) continue;
          const own = squadGoal(q, P4) >= 0 ? Math.hypot(P4[0] - tx, P4[1] - tz) : 1e9;
          if (Math.min(own, Math.hypot(mx - tx, mz - tz)) > Math.max(SAME_WAY, Math.hypot(mx - s.pos.x, mz - s.pos.z) * 0.4)) continue;
          this.reservePassenger(s, v, man, q, time);
          if (this.st.ticket[s.id] < 0) continue;
          this.stats.strays++; this.strayNext[s.id] = time + 15;     // (one who finds no way to it does not ask again every second)
          man.waitUntil = Math.max(man.waitUntil, Math.min(time + this.boardingWait(v, man), man.modeTime + 90));
          break;
        }
      }
    }
  }
  private readonly loading: number[] = [];
  /** When a cut-off man may be offered a ride again, by soldier id. */
  private readonly strayNext: number[] = [];

  private reservePassenger(s: SoldierLike | undefined, v: VehicleLike, man: VehicleManifest, q: SquadBlackboard, time: number): void {
    if (!s || !s.alive || s.isPlayer || !s.ai || s.vehicle || this.st.ticket[s.id] >= 0) return;
    if (s.cls === SoldierClass.CREWMAN || s.cls === SoldierClass.PILOT) return;
    // The squad's AT gunner mans a free weapon station (heavy weapons affinity); everyone else rides in the back.
    if (s.cls === SoldierClass.AT) {
      for (let i = 1; i < v.seats.length; i++) {
        if (man.seatRole[i] !== SeatRole.GUNNER || v.seats[i] || man.ticket[i] >= 0 || !v.def.seatMounts[i].length) continue;
        if (v.seats[0] && v.seats[0].isPlayer && v.def.fallbackFrom[0] === i) continue;
        if (this.reserve(s, v, i, q.id, time) >= 0) { man.reserved++; return; }
      }
    }
    // Inside first; when the compartment is full, the rest ride on the deck.
    for (let pass = 0; pass < 2; pass++) {
      const role = pass === 0 ? SeatRole.PASSENGER : SeatRole.RIDER;
      for (let i = 0; i < v.seats.length; i++) {
        if (man.seatRole[i] !== role || v.seats[i] || man.ticket[i] >= 0) continue;
        if (this.reserve(s, v, i, q.id, time) >= 0) man.reserved++;
        return;
      }
    }
  }

  /** Does anyone of another squad sit in the back, or have a seat there promised to him? */
  private othersAboard(v: VehicleLike, man: VehicleManifest, q: SquadBlackboard): boolean {
    for (let i = 0; i < v.seats.length; i++) {
      if (!CARGO[man.seatRole[i]]) continue;
      const s: any = v.seats[i] || (man.ticket[i] >= 0 ? this.game.soldiers[man.ticket[i]] : null);
      if (s && s.squad !== q) return true;
    }
    return false;
  }

  /** Free cargo positions: interior passenger seats plus exterior rider positions. */
  private freePassengerSeats(v: VehicleLike, man: VehicleManifest): number {
    let n = 0;
    for (let i = 0; i < v.seats.length; i++) if (CARGO[man.seatRole[i]] && !v.seats[i] && man.ticket[i] < 0) n++;
    return n;
  }

  /** Boarding wait for the soldiers holding cargo tickets on v: the furthest one's walk, 15–45 s. */
  private boardingWait(v: VehicleLike, man: VehicleManifest): number {
    let far = 0;
    for (let i = 0; i < man.ticket.length; i++) {
      const k = man.ticket[i];
      if (k < 0) continue;
      const s = this.game.soldiers[this.tickets[k].soldierId];
      if (s && s.alive) far = Math.max(far, Math.hypot(s.pos.x - v.pos.x, s.pos.z - v.pos.z));
    }
    return Math.min(70, Math.max(AI_TUNING.transportWait, far / 3 + 8));
  }

  /**
   * Members of the carried squad still on their way to the vehicle: on foot and either holding a seat on it
   * (within r metres) or already beside it (within 40 m).
   */
  private missingNear(v: VehicleLike, man: VehicleManifest, r: number): number {
    if (man.squadId < 0) return 0;
    let n = 0;
    for (const q of this.chalks(man)) for (let i = 0; i < q.count; i++) {
      const s = this.game.soldiers[q.members[i]];
      if (!s.alive || s.vehicle || s.isPlayer) continue;
      const d2 = (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2, k = this.st.ticket[s.id];
      if (d2 < 40 * 40 || (d2 < r * r && k >= 0 && this.tickets[k].vehicleId === v.id)) n++;
    }
    return n;
  }

  /** Whether every soldier still walking to a reserved cargo seat is more than r metres from the vehicle. */
  private pendingFar(v: VehicleLike, man: VehicleManifest, r: number): boolean {
    for (let i = 0; i < man.ticket.length; i++) {
      const k = man.ticket[i];
      if (k < 0 || !CARGO[man.seatRole[i]]) continue;
      const s = this.game.soldiers[this.tickets[k].soldierId];
      if (s && s.alive && (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2 < r * r) return false;
    }
    return true;
  }

  private passengersAboard(v: VehicleLike, man: VehicleManifest): number {
    let n = 0;
    for (let i = 0; i < v.seats.length; i++) if (CARGO[man.seatRole[i]] && v.seats[i]) n++;
    return n;
  }

  /** Members of the carried squad sitting in gunner seats (they ride along and dismount with it). */
  private carriedGunners(v: VehicleLike, man: VehicleManifest): number {
    if (man.squadId < 0) return 0;
    const Q = this.chalks(man);
    let n = 0;
    for (let i = 1; i < v.seats.length; i++) if (man.seatRole[i] !== SeatRole.PASSENGER && v.seats[i] && Q.includes(v.seats[i]!.squad as any)) n++;
    return n;
  }

  private pendingPassengerTickets(man: VehicleManifest): number {
    let n = 0;
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) n++;
    return n;
  }

  // ================================================================= frame update

  update(dt: number): void {
    const time = this.game.time, list = this.game.vehicles.list;
    this.sweepTickets(time);
    if (this.ejected.length) this.tickEjections(time);
    this.park.update(dt, (id) => this.manifests[id].mode === VMode.RETURN);
    this.selfTaskAir(0, time); this.selfTaskAir(1, time);
    // Who can answer which request on each side right now (crewed providers); requests nobody can answer are turned down.
    if ((this.capTimer -= dt) <= 0) {
      this.capTimer = 1;
      const cap = this.radio.capacity;
      cap.fill(0);
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!v.alive || !v.seats[0]) continue;
        const a = this.manifests[i].archetype, k = v.team * RADIO_TYPE_COUNT;
        if (a === A.MLRS || a === A.HOWITZER) cap[k + RadioType.FIRE_MISSION]++;
        if (a === A.ATTACK_HELI || a === A.STRIKE_JET) cap[k + RadioType.CAS_REQUEST]++;
        if (a === A.SUPPLY || a === A.TRANSPORT_PLANE) cap[k + RadioType.LOGISTICS_REQUEST]++;
        if (CARRIER[a]) cap[k + RadioType.EXTRACT_REQUEST]++;
      }
      this.radio.capacityKnown = true;
    }
    this.assignTimer -= dt;
    if (this.assignTimer <= 0) { this.assignTimer = 1; this.assignCrews(time); this.squadSyncBoarding(time); this.strayRides(time); this.riderBoarding(time); this.mechanicDesant(time); this.cevAttach(time); }
    // Air: radar-lock warnings and low fly-by shock, four times a second.
    this.airTimer -= dt;
    if (this.airTimer <= 0) { this.airTimer = 0.25; this.scanLocks(time); this.flybyShock(); }
    this.emitLzMarks(time);
    if ((this.airGroupT -= dt) <= 0) { this.airGroupT = 2; this.airGroups(time); this.cargoLinks(time); }
    if ((this.recovT -= dt) <= 0) { this.recovT = 0.5; this.tickRecovery(time); }
    // Controllers: 4 Hz per vehicle, staggered by id.
    const n = list.length;
    // (fractional accumulator: exactly vehicleHz per vehicle, not rounded up every frame)
    this.vehicleAcc = Math.min(this.vehicleAcc + n * AI_TUNING.vehicleHz * dt, n);
    const perFrame = this.vehicleAcc | 0;
    this.vehicleAcc -= perFrame;
    for (let k = 0; k < perFrame; k++) {
      if ((this.vehiclePhase = (this.vehiclePhase + 1) % n) === 0) this.vehicleRound++;
      const v = list[this.vehiclePhase], d = v.driver;
      // (a crew at rest far from the player, calm.ts: every other time)
      if (d && !v.isAircraft && this.engine?.calm?.tier[d.id] && ((this.vehicleRound + v.id) & 1)) continue;
      this.tickVehicle(v, time);
    }
  }

  /**
   * Claims the best open request of a type and runs the crew's own Q1–Q5 on it before taking it on: why (a live
   * request from our side), necessary (the requesting squad still needs it), benefit against risk (how hot the
   * spot is for this kind of vehicle), outcome (something there to help or hit) and resources (health, ammunition,
   * seats). A job that fails is handed back for someone better placed (Q6: the crew keeps what it was doing, and
   * does not claim again for a few seconds).
   */
  private take(v: VehicleLike, man: VehicleManifest, type: number, range: number, time: number, minR = 0): RadioMessage | null {
    if (time < man.declineUntil) return null;
    const m = this.radio.claim(type as any, v.team, v.id, v.pos.x, v.pos.z, range, time, minR);
    if (!m) return null;
    // M1 radio SUPPLY (AIR): an airdrop request is left to the transport aircraft for 40 s before trucks take it over.
    if ((m as any).preferAir && !v.isAircraft && time - m.time < 40) { this.radio.release(m, 'airdrop requested'); return null; }
    if (v.isAircraft && (m as any).noLzId === m.id && time - (m as any).noLzT < 30) { this.radio.release(m, 'no landing zone there: left to ground transport'); man.declineUntil = time + 8; return null; }
    const hp = v.health / v.def.health;
    const D = this.delib.begin(v.id, time, hash01(v.id, 13), clamp(1 - hp, 0, 1));
    D.propose(type, 1); D.next();
    const hot = this.contactsNear(v.team, m.x, m.z, 90, time);
    const q = m.senderSquad >= 0 ? this.squads.squads[m.senderSquad] : null;
    let ammo = 0;
    for (const w of v.weapons) if (w && (w.ammo > 0 || w.reserve > 0)) { ammo = 1; break; }
    let r: number;
    if (type === RadioType.EXTRACT_REQUEST) {
      const air = v.isAircraft;
      // Most of the squad already sits in something else: nobody to pick up.
      if (q && q.kind === SquadKind.INFANTRY && this.beingCarried(q)) { D.none(); this.radio.callOff(m, 'already picked up', time); return null; }
      // A landing zone already overrun is no pick-up: a helicopter (or truck) lost there helps nobody.
      // (Nobody with room for all of them came in 12 s: then whoever takes half. Nine men waited in vain for a light
      // helicopter of six seats; the rest ask again once the first lift is away.)
      const men = q && q.kind === SquadKind.INFANTRY ? q.dismounted : 1, room = time - m.time > 12 ? Math.min(needSeats(men), Math.ceil(men / 2)) : needSeats(men);
      r = D.check(true, !q || (q.alive > 0 && q.dismounted > 0), hot < (air ? 4 : 3) ? 1 : 0.2, !q || q.alive > 0,
        hp > (air ? 0.45 : 0.35) && this.freePassengerSeats(v, man) >= Math.max(1, room));
    } else if (type === RadioType.FIRE_MISSION) {
      // MM1 ordnance proportionality (ai/capability.ts): the warhead's tntEquivalentKg and the asset's rarity against
      // the value of what is known to be there — no TBM / Hurricane / heavy rocket on a lone scout (Q3 benefit).
      let tnt = 0;
      for (const w of v.weapons) if (w && w.def.artillery) { tnt = Math.max(tnt, tntOf(w.def.id)); }
      const B: any = (this.game as any).ai && (this.game as any).ai.board;
      const worth = B && tnt > 0 ? ordnanceProportionate(tnt, targetValue(this.game, B, v.team, m.x, m.z, 70, time) + (m.priority >= 3 ? 3 : 0)) : 1;
      r = D.check(true, true, worth, true, ammo);
    } else if (type === RadioType.CAS_REQUEST) {
      r = D.check(true, true, hp > 0.35 ? 1 : 0.2, true, ammo && hp > 0.3);
    } else {
      r = D.check(true, !q || q.alive > 0, hot < 5 ? 1 : 0.3, true, hp > 0.3);
    }
    if (r) {
      D.none();
      this.radio.release(m, `declined by ${v.def.label} (${Q_NAMES[r]}${type === RadioType.FIRE_MISSION && r === 3 ? ': disproportionate ordnance' : ''})`);
      man.declineUntil = time + 8;
      this.stats.declinedJobs++;
      return null;
    }
    D.choose(type);
    const atc = (this.game as any).atc;
    if (atc && v.isAircraft) atc.assigned(v, `${type === RadioType.CAS_REQUEST ? 'close air support' : type === RadioType.EXTRACT_REQUEST ? 'extraction' : type === RadioType.LOGISTICS_REQUEST ? 'supply drop' : 'fire mission'} near ${this.squads.flagName(m.x, m.z)}`);
    return m;
  }

  /**
   * Q5 for a squad's support request: how much of a support kind the side has ready, 0..1 (0 artillery, 1 close air
   * support, 2 airlift, 3 ground transport). Crewed providers count fully; intact ones still waiting for a crew
   * count partly (a crew is assigned within seconds when a job comes up).
   */
  supportOn(team: number, kind: number): number {
    const list = this.game.vehicles.list;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || v.team !== team && v.occupied) continue;
      const a = this.manifests[i].archetype;
      const fits = kind === 0 ? a === A.MLRS || a === A.HOWITZER
        : kind === 1 ? a === A.ATTACK_HELI || a === A.STRIKE_JET
        : kind === 2 ? a === A.TRANSPORT_HELI
        : CARRIER[a] === 1 && a !== A.TRANSPORT_HELI && !v.isAircraft;
      if (!fits) continue;
      if (v.seats[0] && v.team === team) n += 1;
      else if (!v.occupied && (v as any).spawn && (v as any).spawn.team === team) n += 0.6;
    }
    return Math.min(1, n);
  }

  private tickVehicle(v: VehicleLike, time: number): void {
    const man = this.manifests[v.id];
    // Damage monitor: rate of incoming damage and "mobility hits".
    const lost = man.lastHealth - v.health;
    man.damageRate = man.damageRate * 0.8 + Math.max(0, lost) * 0.8;
    // A heavy round that did not get through still tells the crew they are being engaged (vehicle-damage.ts flags it).
    const bigHit = lost > v.def.health * 0.08 || !!(v as any)._bigHit;
    (v as any)._bigHit = false;
    if (lost > 0.5) man.hitT = this.game.time;
    man.lastHealth = v.health;
    if (!v.alive) return;
    const d = v.driver;
    const a = d && d.ai ? d.ai : null;
    if (bigHit && v.occupied) {
      if (v.isAircraft) this.flares(v, time); else this.popSmoke(v);
      const RL = (this.game as any).radioLog;
      if (RL && !v.isAircraft) RL.vehHit(v);
    }
    // MAYDAY (Milestone 4): a helicopter below a quarter of its hull autorotates to an emergency landing instead of
    // the crew jumping out at height (they get out once it is down).
    if (a && v.def.kind === 'heli' && !man.mayday && man.mode !== VMode.MAYDAY && v.altitude > 4 && (v.health < v.def.health * 0.25 || (v as any).flightCritical)) this.declareMayday(v, man, time);
    if (a && man.mode === VMode.MAYDAY) { this.ctlMayday(v, man, a, time); return; }
    // Fixed-wing MAYDAY: the call goes out on the air net and the tower takes it as an emergency (air-traffic.js);
    // if it is lost, the crew ejects and a CSAR beacon goes up where they land (tickEjections).
    if (a && v.isAircraft && v.def.kind !== 'heli' && !man.mayday && v.altitude > 4 && (v.health < v.def.health * 0.25 || (v as any).flightCritical)) this.declareFixedWingMayday(v, man, time);
    if (v.occupied && v.driver !== null && v.driver.ai !== null && this.shouldBail(v, man, time)) { this.bailCrew(v); return; }
    // A ground vehicle left without a driver (killed, bailed, out to repair) with bots still aboard: after 3 s one of
    // them takes the wheel instead of the vehicle standing there indefinitely.
    if (!v.driver && v.occupied && !v.isAircraft && !(v as any).cargoOf && !v.def.static) {
      if (man.noDriverT < 0) man.noDriverT = time;
      else if (time - man.noDriverT > 3) {
        for (let i = 1; i < v.seats.length; i++) { const s: any = v.seats[i]; if (s && s.ai && !s.isPlayer && s.alive && (v as any).takeWheel && (v as any).takeWheel(s)) { this.stats.tookWheel++; break; } }
        man.noDriverT = -1;
      }
    } else man.noDriverT = -1;
    // An aircraft that lost its pilot on the ground while loading (killed on the apron, called away), with none coming:
    // the load is called off after 20 s, or those aboard would sit in it for good.
    if (!v.driver && v.isAircraft && man.mode === VMode.BOARDING && man.ticket[0] < 0 && v.altitude < 2) {
      if (man.noDriverT < 0) man.noDriverT = time;
      else if (time - man.noDriverT > 20) {
        man.noDriverT = -1; this.stats.noPilot++;
        if (man.insertSquad >= 0) this.cancelInsertion(v.id, man.insertSquad);
        if (man.mode === VMode.BOARDING) {
          for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0) this.releaseTicket(man.ticket[i]);
          for (const q of this.chalks(man)) if (q.vehicle === v.id) q.vehicle = -1;
          if (this.passengersAboard(v, man) > 0) this.dismountPassengers(v);
          man.squadId = -1; man.setMode(VMode.PARKED, time); man.idleSince = time;
        }
      }
      return;
    }
    if (!a) return;
    // Being driven aboard a landing craft (or riding in one): her loading routine sets the driver's goal (craft-ops.js)
    // (from the moment she claims it: in the one frame between the claim and her first word to the driver it could still
    // offer a squad a lift, and those men then sat in it until she was done with it)
    if ((v as any).craftDrive || (v as any).craftLift) return;
    // An aircraft boxed in on the ground for 45 s (taxi blocked both ways): the insertion it was loading for is
    // called off and the squad gets out, instead of sitting aboard indefinitely.
    // (waiting for the runway, or standing with its ramp down for the stick, is not being boxed in)
    if (v.isAircraft && man.mode === VMode.BOARDING && (a.jetHold || man.loadReady) && (a as any).gBlockT > 0) (a as any).gBlockT = 0;
    const by = (a as any).gBlockBy, queue = by && by.isAircraft && by.driver && this.manifests[by.id].mode !== VMode.PARKED; // (traffic ahead moves on)
    if (v.isAircraft && (a as any).gBlockT > (queue ? 120 : 45) && man.insertSquad >= 0 && man.mode === VMode.BOARDING) {
      this.cancelInsertion(v.id, man.insertSquad); (a as any).gBlockT = 0; this.stats.taxiAborts++;
    }
    if (man.archetype === A.TURRET) { this.ctlTurret(v, a, time); return; }
    if (man.loadInto >= 0) { this.ctlDriveAboard(v, man, a, time); return; }
    a.speedCap = v.def.maxSpeed; a.faceYaw = NaN; a.holdVehicle = false; a.pursuit = false; a.arriveR = 6;
    (a as any).towDrive = null; (a as any).towHooked = false;
    a.heliTransit = false; a.heliAlt = 42;
    man.hasFire = false; man.opPhase = -1;
    // Crews watch toward their objective (turret sector scans centre there when no target).
    if (man.objective) {
      const yaw = Math.atan2(man.objective.x - v.pos.x, man.objective.z - v.pos.z);
      for (let i = 0; i < v.seats.length; i++) { const o = v.seats[i]; if (o && o.ai) o.ai.lookYaw = yaw; }
    }
    // Tier 2 bait: a scout vehicle facing armour it cannot penetrate lures it onto friendly AT / mines behind.
    if (v.def.kind === 'ground' && this.lure(v, man, a, time)) { this.squads.applySlot(v, a); this.trackTask(v, man, time); return; }
    // Escort duty for a supply run (OST): stay with the truck until it is home.
    if (man.escortOf >= 0 && this.ctlEscort(v, man, a, time)) { this.squads.applySlot(v, a); this.trackTask(v, man, time); return; }
    // Maintenance before duties: a badly damaged ground vehicle with nobody to deliver goes to be repaired.
    if (v.def.kind === 'ground' && man.towJob >= 0) { this.ctlTow(v, man, a, time); return; }
    if (v.def.kind === 'ground' && this.recov.size) { const R = this.recov.get(v.id); if (R && this.ctlRecovered(v, a, R)) return; }
    if (v.def.kind === 'ground' && man.fillRw) { this.ctlFill(v, man, a, time); return; }
    if (v.def.kind === 'ground' && man.digSquad >= 0) { this.ctlDig(v, man, a, time); return; }
    if (v.def.kind === 'ground' && this.needsService(v, man, time)) { this.ctlService(v, man, a, time); this.squads.applySlot(v, a); this.trackTask(v, man, time); return; }
    // A vehicle stolen by a special-forces team (Milestone 4 vehicle capture): straight back to friendly lines.
    const sfDrive = (v as any).sfDrive as { x: number; z: number } | null;
    if (sfDrive && v.def.kind === 'ground') { this.drive(a, sfDrive.x, sfDrive.z); a.arriveR = 12; this.squads.applySlot(v, a); this.trackTask(v, man, time); return; }
    const tk = this.tasking[v.team];
    if (!(tk && tk.vehicleOrder(v, man, time))) this.updateObjective(v, man, time);
    switch (man.archetype) {
      case A.MBT: this.ctlMBT(v, man, a, time, false); break;
      case A.HT: this.ctlMBT(v, man, a, time, true); break;
      case A.LT: this.ctlLT(v, man, a, time); break;
      case A.APC: case A.IFV: case A.TRUCK:
        // Just unloaded: stand still a moment so the squad gets clear of the hull before it moves off.
        if (time < man.unloadUntil && !v.isAircraft) { a.holdVehicle = true; a.speedCap = 0; (v as any).hazard = time + 1; break; }
        this.ctlCarrier(v, man, a, time); break;
      case A.SUPPLY: this.ctlSupply(v, man, a, time); break;
      case A.MLRS: case A.HOWITZER: this.ctlArtillery(v, man, a, time); break;
      case A.SAM: this.ctlSAM(v, man, a, time); break;
      case A.SPAAG: this.ctlSPAAG(v, man, a, time); break;
      case A.ATTACK_HELI: this.ctlAttackHeli(v, man, a, time); break;
      case A.TRANSPORT_HELI: this.ctlTransportHeli(v, man, a, time); break;
      case A.TRANSPORT_PLANE: this.ctlTransportPlane(v, man, a, time); break;
      case A.STRIKE_JET: this.ctlStrikeJet(v, man, a, time); break;
      case A.FIGHTER: this.ctlFighter(v, man, a, time); break;
      case A.MEDEVAC: this.ctlMedevac(v, man, a, time); break;
    }
    if (man.riderSquad >= 0) this.tickRiders(v, man, a, time);
    // Its desant mechanic is off the deck working on it: the tank waits (unless it is being shot at).
    if (man.mechHoldUntil > time && this.crewThreat(v, P3) === 0) { a.holdVehicle = true; a.speedCap = 0; }
    if (v.def.kind === 'ground' && !(v.def as any).static) this.crewCoordination(v, man, a, time, bigHit);
    this.talkOn(v, man, time);
    if (v.def.kind === 'ground') this.squads.applySlot(v, a);
    this.trackTask(v, man, time);
  }

  /**
   * Crew blackboard, commander's part (see vehicle-crew.js): smoke and extract after a heavy AT hit, and the
   * frontal armour angled at the worst AT / armour threat whenever the vehicle holds in contact.
   */
  private crewCoordination(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number, bigHit: boolean): void {
    const bb = crewBB(v);
    const w = this.crewThreat(v, P3);
    P2[0] = P3[0]; P2[1] = P3[1];
    const armoured = (v.def as any).armor === 'heavy' || (v.def as any).armor === 'medium';
    // An AT weapon laid on us (an RPG gunner taking aim, an ATGM or tank gun traversed onto us): smoke now, before
    // the shot, and turn the front to it.
    if (armoured && P3[2] > 0 && time - ((bb as any).smokeT ?? -1e3) > 25) {
      (bb as any).smokeT = time; this.popSmoke(v); this.stats.smokeOnLock++;
      a.faceYaw = Math.atan2(P2[0] - v.pos.x, P2[1] - v.pos.z);
    }
    if (bigHit && w >= 2.5 && v.health < v.def.health * 0.6 && crewState(v, time) !== CrewState.SMOKE_AND_EXTRACT) {
      // Out of the killzone: 45 m straight away from the shooter (or back the way it came), smoke already popped.
      let dx = v.pos.x - P2[0], dz = v.pos.z - P2[1];
      const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      let ex = v.pos.x + dx * 45, ez = v.pos.z + dz * 45;
      if (this.game.nav.blocked(ex, ez, true)) { ex = v.pos.x - Math.sin(v.yaw) * 35; ez = v.pos.z - Math.cos(v.yaw) * 35; }
      bb.extractX = ex; bb.extractZ = ez; bb.threatX = P2[0]; bb.threatZ = P2[1];
      setCrewState(bb, CrewState.SMOKE_AND_EXTRACT, time, 9);
      this.popSmoke(v); this.stats.smokeExtract++;
    }
    if (crewState(v, time) === CrewState.SMOKE_AND_EXTRACT) {
      a.holdVehicle = false; a.pursuit = false; a.speedCap = v.def.maxSpeed; this.drive(a, bb.extractX, bb.extractZ);
      if (Math.hypot(bb.extractX - v.pos.x, bb.extractZ - v.pos.z) < 8) bb.state = CrewState.NONE;
      return;
    }
    if (armoured && a.holdVehicle && w >= 2.5) {
      // Frontal armour at the worst AT / armour threat (the tank controllers may already have set this).
      a.faceYaw = Math.atan2(P2[0] - v.pos.x, P2[1] - v.pos.z);
      if (crewState(v, time) === CrewState.NONE) { setCrewState(bb, CrewState.ANGLE_FRONT, time, 3); this.stats.angleFront++; }
    }
  }

  /**
   * Crew ↔ infantry talk-on (every 2 s): the crew and the squad it is working with (supporting, carrying, or with
   * riders on the deck) pass each other their fresh contacts (seen within 4 s) as last-known positions. Each side
   * only learns what the other actually saw; nothing is shared with a squad the vehicle has no relationship with.
   */
  private talkOn(v: VehicleLike, man: VehicleManifest, time: number): void {
    if (time < man.talkAt || !v.driver) return;
    man.talkAt = time + 2;
    const crew: any = (v.driver as any).squad;
    const qi = man.supports >= 0 ? man.supports : man.squadId >= 0 ? man.squadId : man.riderSquad;
    if (!crew || qi < 0) return;
    const q: any = this.squads.squads[qi];
    if (!q || q === crew || q.alive === 0) return;
    // Within shouting / intercom-phone / short-range radio distance of the squad.
    if (Math.hypot(q.cx - v.pos.x, q.cz - v.pos.z) > 400) return;
    let n = 0;
    const pass = (from: any, to: any) => {
      for (let i = 0; i < from.cTarget.length; i++) {
        const t = from.cTarget[i];
        if (t < 0 || time - from.cT[i] > 4) continue;
        let k = -1;
        for (let j = 0; j < to.cTarget.length; j++) if (to.cTarget[j] === t) { k = j; break; }
        if (k >= 0 && to.cT[k] >= from.cT[i]) continue;
        to.addContact(t, from.cX[i], from.cY[i], from.cZ[i], from.cT[i], from.cThreat[i]); n++;
      }
    };
    pass(q, crew); pass(crew, q);
    if (n) { this.stats.talkOns++; this.stats.talkOnContacts += n; }
  }

  /**
   * Assignment record: what the vehicle is doing (operation role, carrying a squad, supporting a squad, a radio
   * request, repairs, going home, its own initiative, nothing), where, since when and why it last changed.
   * Changes that come straight back within 30 s are counted as thrash; the time from finishing a task to the
   * next task is measured.
   */
  private trackTask(v: VehicleLike, man: VehicleManifest, time: number): void {
    const tk = this.tasking[v.team];
    const kind = man.servicing ? 5 : man.opPhase >= 0 && man.opPhase < 5 && tk && tk.vehicleRole(v.id) ? 1
      : man.squadId >= 0 ? 2 : man.supports >= 0 ? 3 : man.msg && this.radio.holds(man.msg, v.id, man.msgId) ? 4
      : man.mode === VMode.RETURN ? 6 : man.objective ? 7 : 0;
    const obj = man.objective ? man.objective.id : -1;
    const sig = kind * 1000 + (kind === 4 ? (man.msg ? man.msg.id % 1000 : 0) : obj + 1);
    if (sig === man.taskSig) return;
    const prevKind = man.taskKind, prevSig = man.taskSig;
    if (prevSig >= 0) {
      const key = `${TASK_NAMES[prevKind]}→${TASK_NAMES[kind]}`;
      this.stats.taskChanges[key] = (this.stats.taskChanges[key] || 0) + 1;
      if (sig === man.taskPrevSig && time - man.taskT < 30) this.stats.taskThrash++;
      // Finished a real task (anything but idle / own initiative / going home): time until the next one.
      if (prevKind >= 1 && prevKind <= 5 && (kind === 0 || kind === 6 || kind === 7)) man.freeSince = time;
      if (kind >= 1 && kind <= 5 && man.freeSince > 0) { this.stats.gapToNextTask += time - man.freeSince; this.stats.nextTasks++; man.freeSince = 0; }
    }
    man.taskPrevSig = prevSig; man.taskSig = sig; man.taskKind = kind; man.taskPrevT = man.taskT; man.taskT = time;
    const cw = tk && (tk as any).vehWhy ? (tk as any).vehWhy[v.id] : '';
    man.taskWhy = prevSig < 0 ? 'first task' : kind === 5 ? 'damaged: going for repairs' : kind === 6 ? (man.lastTrip || 'nothing left to do out there') : kind === 1 ? `commander: ${tk ? tk.vehicleRole(v.id) : ''}`
      : prevKind === 1 ? 'operation ended / vehicle released' : cw && kind === 7 ? cw : man.supportWhy || man.lastTrip || `${TASK_NAMES[prevKind]} ended`;
  }

  // ================================================================= transport relationships

  /** Records a relationship change on both sides (squad and vehicle) with its reason. */
  private relate(v: VehicleLike, man: VehicleManifest, q: SquadBlackboard | null, state: string, why: string): void {
    const time = this.game.time;
    const ended = state === 'released' || state === 'lost';
    if (q && (!ended || q.transport === v.id)) { q.transport = ended ? -1 : v.id; q.transportState = state; q.transportWhy = why; q.transportT = time; }
    man.supports = ended ? -1 : q ? q.id : -1; man.supportState = state; man.supportWhy = why; man.supportT = time;
    this.stats.rel[state] = (this.stats.rel[state] || 0) + 1;
  }

  /**
   * Keeps an unloaded transport's relationship honest: it ends when the squad is gone, rides with someone
   * else, the vehicle is tasked elsewhere by the commander or needs repairs, or nobody has needed it for
   * four minutes. An escort that lost touch with its squad drops back to standby. A squad that asks to be
   * pulled out gets its own transport first.
   */
  private upkeepRelation(v: VehicleLike, man: VehicleManifest, time: number): void {
    // Carrying out an extraction: keep the ticket ours and alive until the squad is delivered.
    if (man.extracting && man.msg && this.radio.holds(man.msg, v.id, man.msgId)) { man.msg.claimTime = time; if (man.msg.expires < time + 30) man.msg.expires = time + 30; }
    if (man.supports < 0 || man.squadId >= 0) return;
    const q = this.squads.squads[man.supports];
    if (q.alive === 0) { this.relate(v, man, q, 'released', 'squad wiped out'); return; }
    if (q.transport !== v.id) { this.relate(v, man, q, 'released', 'squad moved on with another vehicle'); return; }
    if (man.servicing) { this.relate(v, man, q, 'released', 'vehicle went for repairs'); return; }
    if (man.opPhase >= 0) { this.relate(v, man, q, 'released', 'commander tasked the vehicle elsewhere'); return; }
    // The bond lasts: released only when the squad has gone far beyond reach for a long time (8 min).
    const sqD = Math.hypot(q.cx - v.pos.x, q.cz - v.pos.z);
    if (man.supportState === 'standby' && time - man.supportT > 480 && sqD > 900) { this.relate(v, man, q, 'released', 'squad out of reach for 8 min'); return; }
    // A squad that has dug in (holding / defending) will not need a ride soon: after 150 s the standby is lifted and
    // the vehicle goes back to its own work instead of idling at the waiting point.
    if (man.supportState === 'standby' && time - man.supportT > 150 && (q.order === Order.HOLD || q.order === Order.DEFEND || q.garrison >= 0)) {
      this.stats.standbyLifted++; this.relate(v, man, q, 'released', 'squad dug in; standby lifted'); return;
    }
    if (man.supportState === 'escort' && sqD > 400) this.relate(v, man, q, 'standby', 'squad moved out of escort range');
    // Standby: shadow the squad, holding ~110 m behind it (toward home) when it has moved on, out of the line of
    // fire but close enough to come forward and pick it up.
    if (man.supportState === 'standby' && man.mode === VMode.HOLD && Math.hypot(q.cx - man.waitX, q.cz - man.waitZ) > 280 &&
      q.contactCentroid(time, 10, P3) === 0 && time - man.modeTime > 6) {
      let bx = v.pos.x - q.cx, bz = v.pos.z - q.cz;
      const bd = Math.hypot(bx, bz) || 1; bx /= bd; bz /= bd;
      const wx = q.cx + bx * 110, wz = q.cz + bz * 110;
      if (!this.game.nav.blocked(wx, wz, true)) { man.waitX = wx; man.waitZ = wz; man.supportT = time; man.setMode(VMode.HOLD, time); this.stats.shadowMoves++; }
    }
    // Extraction asked for: the squad's own transport answers it.
    const m = q.extractMsg;
    if (q.extractState === 'requested' && m && m.state === MsgState.OPEN && m.id === q.extractMsgId && time >= q.noLiftUntil) {
      m.state = MsgState.CLAIMED; m.claimedBy = v.id; m.claimTime = time; m.aliveT = time; if (!m.firstClaim) m.firstClaim = time;
      man.msg = m; man.msgId = m.id; man.extracting = true; this.stats.extractClaims++;
      this.startPickup(v, man, q, time, 'extraction requested');
      return;
    }
    // The squad needs to go far again: its transport comes to get it.
    if (q.vehicle < 0 && q.dismounted >= 2 && time >= q.noLiftUntil && q.contactCentroid(time, 8, P2) === 0 && squadGoal(q, P2) >= 0 &&
      Math.hypot(P2[0] - q.cx, P2[1] - q.cz) > 220 && (q.cx - v.pos.x) ** 2 + (q.cz - v.pos.z) ** 2 < 900 * 900 &&
      this.freePassengerSeats(v, man) >= Math.max(2, needSeats(this.gatherPoint(q, P4))) && this.menWithin(q, P4[0], P4[1], PICKUP_R) >= this.menWithin(q, P4[0], P4[1], 450) * 0.75) {
      this.stats.ownPickups++;
      this.startPickup(v, man, q, time, 'squad has a long way to go');
    }
  }

  /** Drives to the squad and boards it (seats reserved now; the carrier waits longer while it is still driving up). */
  private startPickup(v: VehicleLike, man: VehicleManifest, q: SquadBlackboard, time: number, why: string): void {
    this.gatherPoint(q, P4);
    man.squadId = q.id; man.reserved = 0; man.comingFor = true; (v as any).loadSpot = null;
    this.bookSeats(v, man, q, P4[0], P4[1], PICKUP_R, time);
    q.vehicle = v.id;
    // (its drive over; the boarding window starts when it is there)
    man.waitUntil = time + 40 + Math.hypot(P4[0] - v.pos.x, P4[1] - v.pos.z) / 4;
    man.setMode(VMode.BOARDING, time);
    this.relate(v, man, q, 'pickup', why);
  }

  /** More of the squad in vehicles than on foot, or its ride is already loading? */
  private beingCarried(q: SquadBlackboard): boolean { return q.alive > 0 && (q.dismounted * 2 < q.alive || q.vehicle >= 0); }

  /** After the drop: what the transport does for its squad depends on its kind and the squad's task. */
  private afterDrop(v: VehicleLike, man: VehicleManifest, q: SquadBlackboard, time: number): void {
    const arch = man.archetype;
    if (man.extracting) {
      man.extracting = false;
      if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) { this.radio.complete(man.msg); this.stats.extractDelivered++; }
      man.msg = null;
      this.relate(v, man, q, 'released', 'extraction delivered');
      man.setMode(arch === A.TRUCK ? VMode.RETURN : VMode.OVERWATCH, time);
      return;
    }
    if (arch === A.IFV) { this.relate(v, man, q, 'escort', 'IFV fights alongside the squad it delivered'); man.setMode(VMode.SUPPORT, time); return; }
    if (q.opId >= 0 || q.order !== Order.NONE || q.garrison >= 0) {
      // Wait out of the way, 60 m back toward home from the drop, ready to pick the squad up again.
      let dx = v.spawn.x - v.pos.x, dz = v.spawn.z - v.pos.z;
      const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      man.waitX = v.pos.x + dx * 60; man.waitZ = v.pos.z + dz * 60;
      if (this.game.nav.blocked(man.waitX, man.waitZ, true)) { man.waitX = v.pos.x; man.waitZ = v.pos.z; }
      this.relate(v, man, q, 'standby', 'squad on a task; waiting nearby for a pickup');
      man.setMode(VMode.HOLD, time);
      return;
    }
    // A free squad keeps its transport too: it waits back from the drop, shadows the squad as it moves on, and
    // comes to get it when it has a long way to go again (the squad and its vehicle stay a unit).
    let dx = v.spawn.x - v.pos.x, dz = v.spawn.z - v.pos.z;
    const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    man.waitX = v.pos.x + dx * 50; man.waitZ = v.pos.z + dz * 50;
    if (this.game.nav.blocked(man.waitX, man.waitZ, true)) { man.waitX = v.pos.x; man.waitZ = v.pos.z; }
    this.relate(v, man, q, 'standby', 'squad on its own objective; staying with it');
    man.setMode(VMode.HOLD, time);
  }

  // ================================================================= tank riders

  /**
   * Tank riders: a squad with a long way to go climbs onto the deck of
   * armour near it that is driving toward the same place anyway (its drive
   * target close to the squad's goal), if the whole squad fits. The tank
   * waits for them briefly; they get off when they arrive, when the tank
   * turns away, under fire, when it stops for long, or when it is hit hard.
   */
  private riderBoarding(time: number): void {
    const list = this.game.vehicles.list, soldiers = this.game.soldiers;
    for (let qi = 0; qi < this.squads.squads.length; qi++) {
      const q = this.squads.squads[qi];
      if (q.kind !== SquadKind.INFANTRY || q.vehicle >= 0 || q.dismounted < 2 || q.dismounted < q.alive || q.order === Order.AIRLIFT) continue;
      if (q.contactCentroid(time, 10, P2) > 0) continue;
      if (q.posture === Posture.BOUND || q.posture === Posture.FLANK || q.posture === Posture.HOLD) continue;
      if (squadGoal(q, P2) < 0) continue;
      const gx = P2[0], gz = P2[1], dq = Math.hypot(gx - q.cx, gz - q.cz);
      if (dq < 260) continue;
      let best = -1, bd = 70 * 70;
      for (let vi = 0; vi < list.length; vi++) {
        const v = list[vi], man = this.manifests[vi];
        if (!RIDE_ON[man.archetype] || !v.alive || v.team !== q.team || !v.occupied || this.locked[vi]) continue;
        // (a second squad climbs on only while the tank still stands for the first)
        if (man.riderSquad >= 0 && (time > man.riderWaitUntil || Math.abs(v.speed) > 1)) continue;
        const d = v.driver;
        if (!d || d.isPlayer || !d.ai || man.servicing || this.squads.convoyOf[vi] >= 0 || v.health < v.def.health * 0.5) continue;
        if (vi === q.noRideV && time < q.noRideUntil) continue;
        const dd = (v.pos.x - q.cx) ** 2 + (v.pos.z - q.cz) ** 2;
        if (dd > bd) continue;
        // Going the same way: still far from its own destination, and that destination is near where the squad is going.
        const a = d.ai, tx = a.driveX, tz = a.driveZ;
        if (Math.hypot(tx - v.pos.x, tz - v.pos.z) < 180) continue;
        if (Math.hypot(tx - gx, tz - gz) > dq * 0.35 + 80) continue;
        if (this.freeRiderSeats(v, man) < q.alive) continue;
        bd = dd; best = vi;
      }
      if (best < 0) continue;
      const v = list[best], man = this.manifests[best];
      let n = 0;
      for (let i = 0; i < q.count; i++) {
        const s = soldiers[q.members[i]];
        if (!s.alive || s.vehicle || s.isPlayer || !s.ai || this.st.ticket[s.id] >= 0) continue;
        for (let k = 0; k < v.seats.length; k++) {
          if (man.seatRole[k] !== SeatRole.RIDER || v.seats[k] || man.ticket[k] >= 0) continue;
          if (this.reserve(s, v, k, q.id, time) >= 0) n++;
          break;
        }
      }
      if (n === 0) continue;
      if (man.riderSquad >= 0) { man.riderSquads.push(q.id); this.stats.pooled++; } else man.riderSquad = q.id;
      man.riderWaitUntil = time + 14; man.riderStill = 0; man.riderT = time;
      q.vehicle = best; q.posture = Posture.MOUNTED;
      this.stats.riderTrips++;
    }
  }

  /**
   * Tank desant mechanics: a third of the ground combat mechanics (mustered with `desant`) ride on the deck of a
   * crewed MBT / heavy / light tank of their side (one per tank, the nearest without one). Riding, they get off when
   * their tank is damaged (below 90 % or a module knocked out) and halted with no enemy on it, repair it (their own
   * REPAIR action; the tank waits up to 30 s at a time), and climb back on. Their tank lost, they pick another or
   * take a mechanic's post (field-ops).
   */
  private mechanicDesant(time: number): void {
    const list = this.game.vehicles.list, soldiers = this.game.soldiers;
    for (const s of soldiers) {
      const x = s as any;
      if (!x.desant) continue;
      if (!s.alive || s.isPlayer || x.downed || x.pow || !s.ai) { if (x.desantV >= 0) { const m = this.manifests[x.desantV]; if (m.mech === s.id) m.mech = -1; } x.desantV = -1; continue; }
      let vi: number = x.desantV ?? -1;
      let v = vi >= 0 ? list[vi] : null;
      if (v && this.manifests[vi].mech !== s.id) { if (s.vehicle === v) v.exit(s); vi = -1; v = null; x.desantV = -1; }
      if (v && (!v.alive || v.team !== s.team || !v.occupied || !v.driver || v.driver.isPlayer)) {
        const m = this.manifests[vi]; if (m.mech === s.id) m.mech = -1;
        if (s.vehicle === v) v.exit(s);
        vi = -1; v = null; x.desantV = -1;
      }
      if (!v) {
        if (s.vehicle) continue;
        let bd = 450 * 450;
        for (let i = 0; i < list.length; i++) {
          const c = list[i], m = this.manifests[i];
          if (!RIDE_ON[m.archetype] || !c.alive || c.team !== s.team || !c.occupied || m.mech >= 0 || !c.driver || c.driver.isPlayer) continue;
          if (this.freeRiderSeats(c, m) < 1) continue;
          const d = (c.pos.x - s.pos.x) ** 2 + (c.pos.z - s.pos.z) ** 2;
          if (d < bd) { bd = d; vi = i; }
        }
        if (vi < 0) continue;
        v = list[vi]; x.desantV = vi; this.manifests[vi].mech = s.id; this.stats.desantAssigned++;
      }
      const man = this.manifests[vi];
      const damaged = v.health < v.def.health * 0.9 || modulesDamaged(v);
      if (s.vehicle === v) {
        if (damaged && Math.abs(v.speed) < 1.2 && this.crewThreat(v, P3) === 0) {
          v.exit(s); man.mechHoldUntil = time + 30; this.stats.desantRepairs++;
        }
        continue;
      }
      if (s.vehicle) continue;
      // On foot by his tank: repairing it (the tank waits), else back on the deck.
      if (damaged && Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 12 && this.st.action[s.id] === Action.REPAIR) { man.mechHoldUntil = Math.max(man.mechHoldUntil, time + 3); continue; }
      if (this.st.ticket[s.id] >= 0) continue;
      for (let k = 0; k < v.seats.length; k++) {
        if (man.seatRole[k] !== SeatRole.RIDER || v.seats[k] || man.ticket[k] >= 0) continue;
        if (this.reserve(s, v, k, s.squad ? (s.squad as any).id : -1, time) >= 0) {
          this.stats.desantBoardings++;
          // The tank waits for him if he is close; a long walk, it carries on and he catches it at its next halt.
          if (Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 60 && this.crewThreat(v, P3) === 0) man.mechHoldUntil = Math.max(man.mechHoldUntil, time + 12);
        }
        break;
      }
    }
  }

  private freeRiderSeats(v: VehicleLike, man: VehicleManifest): number {
    let n = 0;
    for (let i = 0; i < v.seats.length; i++) if (man.seatRole[i] === SeatRole.RIDER && !v.seats[i] && man.ticket[i] < 0) n++;
    return n;
  }

  private tickRiders(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const dt = Math.min(1, time - man.riderT);
    man.riderT = time;
    man.riderStill = Math.abs(v.speed) < 1 ? man.riderStill + dt : 0;
    for (const id of man.riderSquads.slice()) this.tickRiderSquad(v, man, a, this.squads.squads[id], time);
  }

  private tickRiderSquad(v: VehicleLike, man: VehicleManifest, a: AgentLike, q: SquadBlackboard, time: number): void {
    let aboard = 0, pending = 0;
    for (let i = 0; i < v.seats.length; i++) {
      if (man.seatRole[i] !== SeatRole.RIDER) continue;
      const o = v.seats[i];
      if (o && o.squad === q) aboard++;
      if (man.ticket[i] >= 0 && this.tickets[man.ticket[i]].squadId === q.id) pending++;
    }
    // Climbing on: the tank waits (briefly) for its riders.
    if (pending > 0) {
      if (time < man.riderWaitUntil) { a.holdVehicle = true; return; }
      for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && man.seatRole[i] === SeatRole.RIDER && this.tickets[man.ticket[i]].squadId === q.id) this.releaseTicket(man.ticket[i]);
      if (aboard > 0 && aboard < q.alive) { this.dropRiders(v, man, q, -1); return; }   // never split a squad
    }
    if (aboard === 0) {
      if (q.vehicle === v.id) q.vehicle = -1;
      q.noRideV = v.id; q.noRideUntil = time + 60;
      man.riderSquads.splice(man.riderSquads.indexOf(q.id), 1); return;
    }
    let why = -1;
    const goalR = squadGoal(q, P2);
    const dGoal = goalR >= 0 ? Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) : 0;
    if (goalR < 0 || dGoal < 110) why = 0;
    else if (v.health < v.def.health * 0.5 || man.servicing) why = 4;
    else if (this.crewThreat(v, P3) > 0 || q.contactCentroid(time, 4, P3) > 0 || man.damageRate > v.def.health * 0.01) why = 1;
    else if (Math.hypot(a.driveX - P2[0], a.driveZ - P2[1]) > dGoal - 20 && Math.hypot(a.driveX - v.pos.x, a.driveZ - v.pos.z) > 20) why = 2;
    else {
      if (man.riderStill > 10 && time > man.riderWaitUntil) why = 3;
    }
    if (why >= 0) this.dropRiders(v, man, q, why);
  }

  /** Riders get off (the tank stops for it unless it is under fire). */
  private dropRiders(v: VehicleLike, man: VehicleManifest, q: SquadBlackboard, why: number): void {
    for (let i = 0; i < v.seats.length; i++) {
      const o = v.seats[i];
      if (o && o.ai && man.seatRole[i] === SeatRole.RIDER && o.squad === q) v.exit(o);
    }
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && man.seatRole[i] === SeatRole.RIDER && this.tickets[man.ticket[i]].squadId === q.id) this.releaseTicket(man.ticket[i]);
    if (q.vehicle === v.id) { q.vehicle = -1; q.posture = Posture.ASSAULT; q.rallyX = v.pos.x; q.rallyZ = v.pos.z; }
    const at = man.riderSquads.indexOf(q.id);
    if (at >= 0) man.riderSquads.splice(at, 1);
    const st = this.stats;
    if (why === 0) st.riderArrived++; else if (why === 1) st.riderContact++; else if (why === 2) st.riderDiverted++;
    else if (why === 3) st.riderStopped++; else if (why === 4) st.riderHit++; else st.riderAborted++;
  }

  /**
   * Emplacement gunner: watches toward the nearest objective not held by its
   * side; leaves the gun when its squad is ordered elsewhere (the gun stays
   * for whoever holds the position next).
   */
  private ctlTurret(v: VehicleLike, a: AgentLike, time: number): void {
    const s = v.seats[0] as SoldierLike;
    const q = s.squad as SquadBlackboard | null;
    const holding = q && (q.order === Order.DEFEND || q.order === Order.HOLD || q.garrison >= 0) &&
      (q.destX - v.pos.x) ** 2 + (q.destZ - v.pos.z) ** 2 < 80 * 80;
    if (!holding && time - (a.lastSeenTime || 0) > 6) { v.exit(s); return; }
    const flags = this.game.capture.flags;
    let best = -1, bd = 1e12;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      if (f.owner === v.team) continue;
      const d = (f.x - v.pos.x) ** 2 + (f.z - v.pos.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) a.lookYaw = Math.atan2(flags[best].x - v.pos.x, flags[best].z - v.pos.z);
  }

  // ================================================================= shared behaviours

  /**
   * Below half health (and not carrying passengers, not in a convoy, not in
   * a close fight) a ground vehicle breaks off to the nearest repair point,
   * and stays until it is back above 90 %. No repair point in reach: it
   * carries on with its duties.
   */
  private needsService(v: VehicleLike, man: VehicleManifest, time: number): boolean {
    const frac = v.health / v.def.health;
    if (this.rearmRun(v, man, time, frac)) return true;
    if (man.servicing && frac > 0.9) { man.servicing = false; man.setMode(VMode.PARKED, time); man.idleSince = time; return false; }
    if (!man.servicing) {
      if (frac > 0.5 || man.archetype === A.SUPPLY || (this.squads.convoyOf[v.id] >= 0 && frac > 0.35)) return false;
      if (man.mode === VMode.BOARDING || man.mode === VMode.TRANSIT || man.mode === VMode.DISMOUNT || this.passengersAboard(v, man) > 0) return false;
      if (this.crewThreat(v, P2) > 0 && Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) < 120 && frac > 0.25) return false;
    }
    if (time - man.svcAt > 10) {
      man.svcAt = time;
      if (!this.repairPoint(v, P2)) { man.servicing = false; return false; }
      man.svcX = P2[0]; man.svcZ = P2[1];
    }
    if (!man.servicing) { man.servicing = true; man.setMode(VMode.SERVICE, time); man.objective = null; }
    return true;
  }

  /**
   * Finite stowage (Milestone 3): below 25 % primary ordnance or fuel the crew weighs a resupply run through
   * Q1–Q6 — why (stock low), necessary (not carrying a squad / mid-delivery), benefit (not in a close fight it can
   * still answer), outcome (a Bay 1 with stock or a halted CST / AT-CST exists), resources (within reach) — and,
   * when it holds, drives to Bay 1 of the nearest owned supply zone (or beside the truck) and halts; the logistics
   * system runs the hatch-pop / throw / catch sequence there. Ends once fully restocked.
   */
  private rearmRun(v: VehicleLike, man: VehicleManifest, time: number, frac: number): boolean {
    const L = (this.game as any).logistics;
    if (!L || man.archetype === A.SUPPLY || v.isAircraft || (v.def as any).static) return false;
    const vv = v as any;
    if (man.rearming) {
      if ((!L.depleted(vv) && !vv._rearming) || time - man.rearmT > 180) { man.rearming = false; man.setMode(VMode.PARKED, time); man.idleSince = time; return false; }
      if (!vv._rearming && time - man.svcAt > 10) {
        man.svcAt = time;
        if (!L.rearmPoint(vv, P2)) { man.rearming = false; return false; }
        man.svcX = P2[0]; man.svcZ = P2[1];
      }
      return true;
    }
    if (!L.needsRearm(vv) || time - man.rearmT < 25) return false;
    man.rearmT = time;
    const D = this.delib.begin(v.id, time, hash01(v.id, 29), clamp(1 - frac, 0, 1));
    D.propose(1, 1); D.next();
    const src = L.rearmPoint(vv, P2);
    const busy = man.mode === VMode.BOARDING || man.mode === VMode.TRANSIT || man.mode === VMode.DISMOUNT || this.passengersAboard(v, man) > 0;
    const fight = this.crewThreat(v, P3) > 0 && Math.hypot(P3[0] - v.pos.x, P3[1] - v.pos.z) < 150;
    const dist = src ? Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) : 1e9;
    const r = D.check(true, busy ? 0.2 : 1, fight && L.stockLow(vv) > 0.08 && (vv.fuel ?? 1) > 0.08 ? 0.3 : 1, !!src, dist < 1400);
    if (r !== 0) { D.none(); this.stats.rearmDeclined++; return false; }
    D.choose(1);
    man.rearming = true; man.svcX = P2[0]; man.svcZ = P2[1]; man.svcAt = time; man.objective = null;
    man.setMode(VMode.SERVICE, time);
    this.stats.rearmRuns++;
    (this.game as any).logistics.note(`${v.def.label} crew: stock ${(L.stockLow(vv) * 100).toFixed(0)} %, fuel ${((vv.fuel ?? 1) * 100).toFixed(0)} % → resupply at ${src.def ? src.def.label : src.name + ' Bay 1'} (${dist.toFixed(0)} m)`);
    return true;
  }

  /** Nearest friendly repair point: a stopped supply truck within 700 m, else a service station of ours within 1000 m. */
  private repairPoint(v: VehicleLike, out: Float32Array): boolean {
    const list = this.game.vehicles.list;
    let bd = 700 * 700, found = false;
    // A combat mechanic on station within 900 m first (full repairs, modules included).
    const FO = (this.game as any).fieldOps;
    if (FO && FO.mechPosts && !v.isAircraft) {
      const posts = FO.mechPosts(v.team, MECH_POSTS);
      let md = 900 * 900;
      for (const p of posts) { const d = (p.x - v.pos.x) ** 2 + (p.z - v.pos.z) ** 2; if (d < md) { md = d; out[0] = p.x; out[1] = p.z; found = true; } }
      if (found) return true;
    }
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t === v || !t.alive || this.manifests[i].archetype !== A.SUPPLY || (t.occupied ? t.team : t.spawn.team) !== v.team) continue;
      const d = (t.pos.x - v.pos.x) ** 2 + (t.pos.z - v.pos.z) ** 2;
      if (d < bd) { bd = d; out[0] = t.pos.x; out[1] = t.pos.z; found = true; }
    }
    if (found) return true;
    const st = (this.game.map as any).supplies as { x: number; z: number; r: number; team: number; flag?: number }[] | undefined;
    if (!st) return false;
    const flags = this.game.capture.flags;
    bd = 1000 * 1000;
    for (const p of st) {
      const team = p.team >= 0 ? p.team : p.flag !== undefined && p.flag >= 0 ? flags[p.flag].owner : -1;
      if (team !== v.team) continue;
      const d = (p.x - v.pos.x) ** 2 + (p.z - v.pos.z) ** 2;
      if (d < bd) { bd = d; out[0] = p.x; out[1] = p.z; found = true; }
    }
    return found;
  }

  private ctlService(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    man.setMode(VMode.SERVICE, time);
    this.drive(a, man.svcX, man.svcZ);
    // A resupply pulls right into the bay (the throws need it within 7 m and halted).
    if (man.rearming) a.arriveR = 3;
    a.holdVehicle = Math.hypot(man.svcX - v.pos.x, man.svcZ - v.pos.z) < (man.rearming ? 4.5 : 10) || !!(v as any)._rearming;
    if (v.radarOn !== undefined && man.archetype !== A.SAM) v.radarOn = man.archetype === A.SPAAG;
  }

  private readonly _going = new Uint16Array(64);

  /** Front-line flag for a vehicle: contested or enemy-held, nearest, spread across the team. */
  private updateObjective(v: VehicleLike, man: VehicleManifest, time: number): void {
    if (man.objective && time - man.objectiveTime < 20 && !(man.objective.owner === v.team && man.objective.contestedBy < 0)) return;
    const flags = this.game.capture.flags;
    // (how many of the side's other vehicles already go for each flag, counted in one pass over them, not one for every flag)
    const going = this._going, list = this.game.vehicles.list;
    going.fill(0);
    for (let k = 0; k < this.manifests.length; k++) {
      const o = this.manifests[k];
      if (o === man || !o.objective || list[k].team !== v.team) continue;
      const i = flags.indexOf(o.objective);
      if (i >= 0) going[i]++;
    }
    let best: FlagLike | null = null, bs = 1e12;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      const mine = f.owner === v.team, contested = f.contestedBy >= 0 && f.contestedBy !== v.team;
      // Ground vehicles only fight for objectives on their own landmass (not across the sound to NOVEMBER).
      if (!v.isAircraft && !(this.game.nav as any).sameLandmass(v.pos.x, v.pos.z, f.x, f.z)) continue;
      let s = Math.hypot(f.x - v.pos.x, f.z - v.pos.z) * (0.85 + hash01(v.id, i) * 0.3);
      if (mine && !contested) s += 900;
      for (let k = going[i]; k > 0; k--) s += 40;
      if (s < bs) { bs = s; best = f; }
    }
    man.objective = best; man.objectiveTime = time;
  }

  /** Point `dist` metres from the flag on the vehicle's side of it. */
  private standoffPoint(v: VehicleLike, f: { x: number; z: number }, dist: number, out: Float32Array): void {
    let dx = v.pos.x - f.x, dz = v.pos.z - f.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    out[0] = f.x + dx * dist; out[1] = f.z + dz * dist;
  }

  private drive(a: AgentLike, x: number, z: number): void { a.driveX = x; a.driveZ = z; }

  /** Why a vehicle is setting out on its trip, in words: the stated purpose of a convoy it leads. */
  /**
   * What the vehicle's trip is for, as a key shared by vehicles on the same job: its operation, else the squad it
   * carries / the objective it moves up to (by its objective flag), else a trip home. -1: no shared task.
   */
  taskKey(v: VehicleLike): number {
    const man = this.manifests[v.id], tk = this.tasking[v.team];
    const op = tk ? tk.vehicleOpId(v.id) : -1;
    if (op >= 0) return 1000 + op;
    if (man.mode === VMode.RETURN) return 3000 + v.team;
    const f = man.objective;
    return f ? 2000 + this.game.capture.flags.indexOf(f) : -1;
  }

  purpose(v: VehicleLike): string {
    const man = this.manifests[v.id], tk = this.tasking[v.team];
    const role = tk ? tk.vehicleRole(v.id) : '';
    if (role) return role;
    const aboard = this.passengersAboard(v, man);
    if (aboard > 0 && man.squadId >= 0) return `troop lift: squad ${man.squadId} (${aboard} aboard)`;
    if (man.extracting) return 'extraction run';
    if (man.mode === VMode.RETURN) return 'returning to base';
    if (man.archetype === A.SUPPLY) return 'resupply run';
    return man.objective ? 'moving up to the front' : 'repositioning';
  }

  /** Total rounds fired by a vehicle's weapons (to tell whether an attack pass actually engaged). */
  private shotsFired(v: VehicleLike): number {
    let n = 0;
    for (let i = 0; i < v.weapons.length; i++) n += (v.weapons[i] as any).shot || 0;
    return n;
  }

  /** Best known threat to a vehicle from its crew's targets (AT soldiers and armour first). */
  /**
   * Worst threat to this vehicle (threat assessment): what its crew is tracking, weighted by lethal capability
   * against it and whether it is aimed at it (an RPG gunner or an ATGM / tank gun laid on us counts half again);
   * plus AT teams and armour the side has observed close by that the crew has not picked up yet.
   * out[0..1] where, out[2] 1 when an AT weapon is laid on us.
   */
  private crewThreat(v: VehicleLike, out: Float32Array): number {
    let best = 0;
    out[2] = 0;
    for (let i = 0; i < v.seats.length; i++) {
      const o = v.seats[i];
      const a = o && o.ai;
      if (!a || !a.target) continue;
      const t = a.target;
      let w = t.kind === 'soldier' ? (t.launcher ? 3 : 1) : t.def.armor === 'heavy' ? 4 : t.def.armor === 'light' ? 2.5 : 1;
      // Aimed at us? (soldier: his target is this vehicle; vehicle: its main mount points at us)
      let aimed = false;
      if (t.kind === 'soldier') aimed = !!(t.launcher && t.ai && t.ai.target === v);
      else if (t.pos && (t as any).mountYaw && (t as any).mountYaw.length) {
        const dx = v.pos.x - t.pos.x, dz = v.pos.z - t.pos.z, d = Math.hypot(dx, dz) || 1;
        const y = t.yaw + (t as any).mountYaw[0]; aimed = (Math.sin(y) * dx + Math.cos(y) * dz) / d > 0.97; }
      if (aimed) w *= 1.5;
      if (w > best) { best = w; out[0] = a.lastSeenX; out[1] = a.lastSeenZ; out[2] = aimed && w >= 3 ? 1 : 0; }
    }
    // Observed AT teams / armour near us that no one aboard has in sight yet.
    const B = this.engine?.board, time = this.game.time;
    if (B && best < 2.5) {
      for (let i = 0; i < B.cap; i++) {
        if (B.team[i] !== v.team || time - B.last[i] > 15 || (B.cat[i] !== 1 && B.cat[i] !== 3)) continue;
        const d = Math.hypot(B.x[i] - v.pos.x, B.z[i] - v.pos.z);
        if (d > 260) continue;
        const w = B.cat[i] === 3 ? 3 : 2.5;
        if (w > best) { best = w; out[0] = B.x[i]; out[1] = B.z[i]; }
      }
    }
    return best;
  }

  private agentOfMount(v: VehicleLike, mount: number): AgentLike | null {
    const m = v.def.mounts[mount];
    const s = v.seats[m.seat] || (m.fallbackSeat !== undefined ? v.seats[m.fallbackSeat] : null);
    return s && s.ai ? s.ai : null;
  }

  private friendliesNear(team: number, x: number, z: number, r: number): number {
    const n = this.grid.queryRadius(x, z, r, IDS);
    let c = 0;
    for (let i = 0; i < n; i++) {
      const id = IDS[i];
      if (id < this.S) { const s = this.game.soldiers[id]; if (s.alive && s.team === team) c++; }
      else { const v = this.game.vehicles.list[id - this.S]; if (v.alive && v.occupied && v.team === team) c += 2; }
    }
    return c;
  }

  private enemiesNear(team: number, x: number, z: number, r: number): number {
    const n = this.grid.queryRadius(x, z, r, IDS, 0, this.S);
    let c = 0;
    for (let i = 0; i < n; i++) { const s = this.game.soldiers[IDS[i]]; if (s.alive && s.team !== team && !s.vehicle) c++; }
    return c;
  }

  /**
   * Bail only when the hull is burning AND the outside is more survivable:
   * nearby cover, few enemies close, no point-blank fire. Aircraft only bail
   * high enough for a parachute; lower down they try to land.
   */
  private shouldBail(v: VehicleLike, man: VehicleManifest, time: number): boolean {
    // Milestone 5: an ammunition cook-off (3 s to the blast) or a flooding hull gets everyone out at once.
    const D = (v as any).dmgState;
    if (D && (D.cookAt > 0 || (D.flood > 0.6 && !v.isAircraft))) { this.stats.bailCookoff++; return true; }
    const frac = v.health / v.def.health;
    if (frac > AI_TUNING.criticalBurn) return false;
    if (v.isAircraft) {
      if (v.altitude > 30) return frac < 0.12;
      return v.altitude < 1.5 && v.airspeed < 3;
    }
    let inside = frac * 4 * (ARMOR_K[v.def.armor] || 1) - (man.damageRate / v.def.health) * 12;
    if (frac < 0.12) inside -= 1; // burning
    const coverN = Math.min(4, this.cover.grid.query(v.pos.x, v.pos.z, 15, IDS));
    const close = this.enemiesNear(v.team, v.pos.x, v.pos.z, 30);
    const near = this.enemiesNear(v.team, v.pos.x, v.pos.z, 70);
    const outside = coverN * 0.15 + (1 - Math.min(1, near / 4)) * 0.5 - close * 0.35 + this.foliage.at(v.pos.x, v.pos.z) * 0.2;
    void time;
    return outside > inside;
  }

  private bailCrew(v: VehicleLike): void {
    let n = 0;
    const eject = v.isAircraft && v.def.kind !== 'heli' && v.altitude > 8;
    for (let i = 0; i < v.seats.length; i++) {
      const o = v.seats[i];
      if (o && o.ai) { v.exit(o); (o as any).bailT = this.game.time; n++; if (eject) this.ejected.push({ s: o, v: v.id, team: v.team }); }
    }
    if (eject && n) this.stats.ejections++;
    if (n === 0) return;
    this.stats.bailouts++;
    v.controls.throttle = 0; v.controls.brake = true;
  }

  /** Passenger exit (crew keep their seats); the squad resumes the assault from the drop point. */
  /**
   * M1 radio "Open for Squads" / lift commissions: a squad books passenger seats on a (player-driven) vehicle and
   * walks to it through the normal ticket path. Returns the seats booked.
   */
  boardSquad(v: VehicleLike, q: SquadBlackboard): number {
    const man = this.manifests[v.id], time = this.game.time;
    if (!man || !v.alive || (man.exclusive && man.squadId !== q.id) || ((q as any).sfName && this.othersAboard(v, man, q))) return 0;
    const n = this.bookSeats(v, man, q, v.pos.x, v.pos.z, 200, time);
    if (n > 0) {
      // A second squad joins the first: it does not take its place.
      if (man.squadId < 0) { man.squadId = q.id; q.vehicle = v.id; q.posture = Posture.MOUNTED; }
      else if (man.squadId !== q.id && !man.pool.includes(q.id)) this.addChalk(v, man, q);
    }
    return n;
  }

  /** Free passenger places on a vehicle (seats and deck). */
  freeSeats(v: VehicleLike): number { return this.freePassengerSeats(v, this.manifests[v.id]); }

  /** Everyone riding as a passenger gets out; with `only`, just that squad (the others stay for their own stop). */
  dismountPassengers(v: VehicleLike, only: SquadBlackboard | null = null): number {
    const man = this.manifests[v.id];
    const chalks = only ? [only] : this.chalks(man);
    // Where the threat is, read from the crew and passengers before they get out.
    const threat = this.crewThreat(v, T2) > 0;
    // How they get out (situational): under fire, the vehicle hit / burning, or contact close by, everyone out at
    // once and fanned out (urgent); otherwise one after another through the troop door / down the ramp into a file
    // behind the vehicle (calm).
    const hurt = v.health < v.def.health * 0.5 || !!(v as any).burning;
    const urgent = threat || hurt || this.game.time - man.hitT < 6;
    const out: SoldierLike[] = [];
    for (let i = 1; i < v.seats.length; i++) {
      const o = v.seats[i];
      // Passengers, plus the carried squad's own gunner, dismount; vehicle crews stay.
      if (o && o.ai && ((CARGO[man.seatRole[i]] && !only) || chalks.includes(o.squad as any))) out.push(o);
    }
    const n = out.length;
    const VV = v as any;
    const dur = n ? (VV.dismount ? VV.dismount(out, urgent) : (out.forEach((o) => v.exit(o)), 3.5)) : 0;
    if (n) { if (urgent) this.stats.urgentDismounts++; else this.stats.calmDismounts++; }
    for (const q of chalks) {
      q.vehicle = -1; q.posture = Posture.ASSAULT; q.rallyX = v.pos.x; q.rallyZ = v.pos.z; q.objectiveTime = this.game.time;
      // Rally beside the vehicle, on the side away from the threat (or toward the squad's goal), clear of its path.
      const sx = Math.cos(v.yaw), sz = -Math.sin(v.yaw);
      let side = 1;
      if (threat) side = (T2[0] - v.pos.x) * sx + (T2[1] - v.pos.z) * sz > 0 ? -1 : 1;
      else if (squadGoal(q, P2) >= 0) side = (P2[0] - v.pos.x) * sx + (P2[1] - v.pos.z) * sz >= 0 ? 1 : -1;
      let rx = v.pos.x + sx * side * (v.def.half[0] + 6), rz = v.pos.z + sz * side * (v.def.half[0] + 6);
      if (this.game.nav.blocked(rx, rz)) { rx = v.pos.x - sx * side * (v.def.half[0] + 6); rz = v.pos.z - sz * side * (v.def.half[0] + 6); }
      q.dropT = this.game.time; q.dropX = rx; q.dropZ = rz; q.dropV = v.id; q.dropGathered = false;
    }
    if (n) man.unloadUntil = this.game.time + Math.max(3.5, dur);
    for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]] && (!only || this.tickets[man.ticket[i]].squadId === only.id)) this.releaseTicket(man.ticket[i]);
    if (!only) man.squadId = -1;
    else if (man.pool.includes(only.id)) man.pool.splice(man.pool.indexOf(only.id), 1);
    else if (man.squadId === only.id) { const rest = man.pool.slice(); man.squadId = rest.length ? rest.shift()! : -1; man.pool.push(...rest); }
    if (n) this.stats.dismounts++;
    return n;
  }

  // ================================================================= Milestone 5: damage reactions

  /**
   * A friendly infantry squad on foot with a long walk ahead (> 350 m to its objective, attacking or moving up, not
   * already refused a ride lately) within 600 m of the truck, on the same landmass: the one an idle truck goes for.
   */
  private walkingSquad(v: VehicleLike, time: number): SquadBlackboard | null {
    let best: SquadBlackboard | null = null, bs = 0;
    const nav: any = this.game.nav;
    for (const q of this.squads.squads) {
      if (!q.alive || q.team !== v.team || q.kind !== SquadKind.INFANTRY || q.vehicle >= 0 || (q as any).sfName || (q as any).pow) continue;
      if (time < q.noRideUntil || time < q.noLiftUntil || !q.objective) continue;
      // Attacking, moving up, or on its own initiative toward an objective it does not hold.
      if (q.order !== Order.ATTACK && q.order !== Order.MOVE && !(q.order === Order.NONE && q.objective.owner !== q.team)) continue;
      const left = Math.hypot(q.objective.x - q.cx, q.objective.z - q.cz), d = Math.hypot(q.cx - v.pos.x, q.cz - v.pos.z);
      // A mortar crew (tube, baseplate, rounds) is carried forward rather than walked: from 250 m and first in line.
      let mortar = 0;
      for (let i = 0; i < q.count; i++) { const m: any = this.game.soldiers[q.members[i]]; if (m && m.alive && m.role === Role.MORTAR) mortar++; }
      if (left < (mortar >= 2 ? 250 : 350) || d > 600 || d > left) continue;
      if (nav.sameLandmass && !nav.sameLandmass(v.pos.x, v.pos.z, q.cx, q.cz)) continue;
      if (this.manifests.some((m: VehicleManifest) => m.squadId === q.id || m.pool.includes(q.id))) continue;
      // Room for the men who stand together (three seats are no lift for a squad of eight).
      if (this.freePassengerSeats(v, this.manifests[v.id]) < Math.max(2, needSeats(this.gatherPoint(q, P4)))) continue;
      const sc = left - d * 0.5 + (mortar >= 2 ? 400 : 0);
      if (sc > bs) { bs = sc; best = q; }
    }
    return best;
  }

  /**
   * Self-tasked fires: an idle battery with no fire mission open picks the strongest fresh enemy observation in its
   * range band (well clear of friendlies) and calls a mission on it — preparatory fire instead of waiting at the park.
   * The strategic TEL only fires at a big concentration.
   */
  private selfTaskFires(v: VehicleLike, man: VehicleManifest, time: number, minR: number, maxR: number): void {
    if (time < man.selfFireAt) return;
    man.selfFireAt = time + (v.def.type === 'tel' ? 120 : 25);
    const B: any = (this.game as any).ai && (this.game as any).ai.board;
    if (!B) return;
    let best = -1, bs = 0;
    B.each(v.team, time, 25, (i: number) => {
      const d = Math.hypot(B.x[i] - v.pos.x, B.z[i] - v.pos.z);
      if (d < Math.max(minR, 120) || d > maxR) return;
      const sc = B.estimatedCount(i) * B.confidence(i, time) * (B.cat[i] === 3 ? 2 : B.cat[i] === 2 ? 1.4 : 1);
      if (sc > bs && this.friendliesNear(v.team, B.x[i], B.z[i], 90) === 0) { bs = sc; best = i; }
    });
    if (best < 0 || bs < (v.def.type === 'tel' ? 8 : 1.2)) return;
    const x = B.x[best], z = B.z[best];
    if (this.radio.publish(RadioType.FIRE_MISSION, v.team, v.driver ? v.driver.id : -1, -1, x, this.game.map.terrain.height(x, z), z, -1, 1, time, 0, false)) this.stats.selfFires++;
  }

  /**
   * Idle strike aircraft and attack helicopters (parked, armed, nothing asked of them): every 30 s per side the air
   * component puts in a CAS request on the best fresh enemy vehicle observation away from our own troops, so the
   * existing strike pipeline flies a sortie instead of the aircraft sitting at the airfield.
   */
  private selfTaskAir(team: number, time: number): void {
    if (time < this.airSelfAt[team]) return;
    this.airSelfAt[team] = time + 20;
    const list = this.game.vehicles.list;
    let idle = 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i], m = this.manifests[i];
      if (!v.alive || !v.occupied || v.team !== team || !v.isAircraft) continue;
      // (parked at the airfield, or loitering with nothing to do)
      if ((m.archetype === A.STRIKE_JET || m.archetype === A.ATTACK_HELI) && (m.mode === VMode.PARKED || m.mode === VMode.LOITER) && !m.msg && time - m.idleSince > 30) idle++;
    }
    if (!idle) return;
    const B: any = (this.game as any).ai && (this.game as any).ai.board;
    if (!B) return;
    // Targets: enemy vehicles first, then groups of infantry (a squad dug in on a flag is a CAS target too), away from
    // our own troops; fresh within 30 s.
    let best = -1, bs = 0;
    B.each(team, time, 30, (i: number) => {
      const c = B.cat[i];
      if (c === ObsCat.AIR) return;
      const n = B.estimatedCount(i);
      if ((c === ObsCat.INFANTRY || c === ObsCat.AT_INFANTRY) && n < 3) return;
      const sc = B.confidence(i, time) * (c === ObsCat.ARMOUR ? 2 : c === ObsCat.LIGHT_VEHICLE ? 1 : 0.5) * n;
      if (sc > bs && this.friendliesNear(team, B.x[i], B.z[i], 80) === 0) { bs = sc; best = i; }
    });
    if (best < 0 || bs < 0.5) return;
    const x = B.x[best], z = B.z[best];
    if (this.radio.publish(RadioType.CAS_REQUEST, team, -1, -1, x, this.game.map.terrain.height(x, z), z, -1, 1, time, 0, false)) this.stats.selfCas++;
  }

  /**
   * Holding at a standoff point with nothing in sight is not overwatch any more after a while: after 75 s holding and
   * a minute without a target, the vehicle moves to a new firing position 40° round the objective and a fifth
   * closer (alternating sides) — looking for a line of sight instead of idling. Not while the commander has it on
   * an operation's firing position.
   */
  private idleProbe(v: VehicleLike, man: VehicleManifest, f: { x: number; z: number }, time: number): void {
    if (man.opPhase >= 0 || man.hasFire || time < man.probeUntil) return;
    if (man.mode !== VMode.HOLD || time - man.modeTime < 75) return;
    const gun = this.agentOfMount(v, 0) as any;
    if (gun && time - (gun.lastSeenTime || -1e9) < 60) return;
    const dx = v.pos.x - f.x, dz = v.pos.z - f.z, d = Math.max(60, Math.hypot(dx, dz) * 0.8);
    man.probeSide = -man.probeSide || 1;
    const a = Math.atan2(dx, dz) + 0.7 * man.probeSide;
    let px = f.x + Math.sin(a) * d, pz = f.z + Math.cos(a) * d;
    if ((this.game.nav as any).blocked(px, pz, true)) { px = f.x + Math.sin(a) * d * 1.25; pz = f.z + Math.cos(a) * d * 1.25; }
    man.probeX = px; man.probeZ = pz; man.probeUntil = time + 70;
    this.stats.idleProbes++;
  }

  /** A friendly vehicle has been immobilised: its crew fires 81 mm smoke and calls for recovery (requestRecovery). */
  onMobilityKill(v: VehicleLike): void {
    const g: any = this.game, V = g.vdmg;
    if (!V || !v.alive || v.isAircraft || (v.def as any).static) return;
    if (v.occupied && v.driver && v.driver.ai) {
      const t = this.crewThreat(v, P2) > 0;
      if (V.smoke(v, t ? P2[0] : v.pos.x + Math.sin(v.yaw) * 60, t ? P2[1] : v.pos.z + Math.cos(v.yaw) * 60)) this.stats.smokeMkill++;
    }
    this.requestRecovery(v, 1);
  }

  /** A runway was cratered: the side that uses it sends its nearest free IMR-2 to grade it. */
  onRunwayCratered(rw: any): void {
    const g: any = this.game, list = g.vehicles.list;
    if (!rw.craters || !rw.craters.length) return;
    const c = rw.craters[0], teams = rw.team >= 0 ? [rw.team] : [0, 1];
    for (const team of teams) {
      let best = -1, bd = 1e12;
      for (let i = 0; i < list.length; i++) {
        const o = list[i], m = this.manifests[i];
        if (!o.alive || o.def.type !== 'cev' || o.team !== team || !o.driver || !o.driver.ai || m.fillRw || m.towJob >= 0 || m.squadId >= 0) continue;
        const d = (o.pos.x - c.x) ** 2 + (o.pos.z - c.z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0) { const m = this.manifests[best]; m.fillRw = rw; m.fillAt = this.game.time; m.objective = null; this.stats.fillJobs++; }
    }
  }

  /**
   * Combat engineers broke ground on a trench / checkpoint / barracks: their side's nearest free IMR-2 within 1.5 km
   * drives over and blades the earthworks with them (the site works twice as fast while it is within 25 m).
   * @returns whether a vehicle was tasked
   */
  private cevAt = 0;

  requestDig(site: any, time: number): boolean {
    const g: any = this.game, list = g.vehicles.list, nav: any = g.nav;
    // Already attached to this engineer squad: it just gets the new site.
    for (let i = 0; i < list.length; i++) { const m = this.manifests[i]; if (m.digSquad === site.squad && list[i].alive) { m.digSite = site; m.digAt = time; return true; } }
    let best = -1, bd = 1500 * 1500;
    for (let i = 0; i < list.length; i++) {
      const o = list[i], m = this.manifests[i];
      if (!o.alive || o.def.type !== 'cev' || o.team !== site.team || !o.driver || !o.driver.ai) continue;
      // Attached to another engineer squad that is not digging right now: it goes where the work is.
      const busy = m.digSquad >= 0 && m.digSite && !m.digSite.done && !m.digSite.dead;
      if (m.fillRw || busy || m.towJob >= 0 || m.squadId >= 0 || m.insertSquad >= 0 || m.servicing) continue;
      if (nav.sameLandmass && !nav.sameLandmass(o.pos.x, o.pos.z, site.x, site.z)) continue;
      const d = (o.pos.x - site.x) ** 2 + (o.pos.z - site.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) return false;
    const m = this.manifests[best];
    if (m.msg && this.radio.holds(m.msg, list[best].id, m.msgId)) this.radio.release(m.msg, 'tasked to dig');
    if (m.digSquad >= 0 && m.digSquad !== site.squad) this.stats.digSwitch = ((this.stats as any).digSwitch || 0) + 1;
    m.msg = null; m.digSite = site; m.digSquad = site.squad; m.digAt = time; m.objective = null;
    this.stats.digJobs++;
    return true;
  }

  /**
   * Every 10 s: a free, crewed IMR-2 attaches to its side's nearest combat-engineer squad (3+ engineers alive, no
   * other IMR-2 with it) within 1.5 km, so it is already with the group when the group breaks ground.
   */
  private cevAttach(time: number): void {
    if (time < this.cevAt) return;
    this.cevAt = time + 10;
    const g: any = this.game, list = g.vehicles.list, nav: any = g.nav;
    for (let i = 0; i < list.length; i++) {
      const v = list[i], m = this.manifests[i];
      if (!v.alive || v.def.type !== 'cev' || !v.driver || !v.driver.ai) continue;
      if (m.fillRw || m.digSquad >= 0 || m.towJob >= 0 || m.squadId >= 0 || m.insertSquad >= 0 || m.servicing) continue;
      let best: any = null, bd = 1500;
      for (const q of this.squads.squads) {
        if (q.team !== v.team || q.kind !== SquadKind.INFANTRY || q.alive < 3 || (q as any).sfName) continue;
        let eng = 0;
        for (let k = 0; k < q.count; k++) { const s: any = g.soldiers[q.members[k]]; if (s && s.alive && s.role === Role.ENGINEER) eng++; }
        if (eng < 3 || this.manifests.some((o: VehicleManifest) => o.digSquad === q.id)) continue;
        const d = Math.hypot(q.cx - v.pos.x, q.cz - v.pos.z);
        if (d < bd && (!nav.sameLandmass || nav.sameLandmass(v.pos.x, v.pos.z, q.cx, q.cz))) { bd = d; best = q; }
      }
      if (!best) continue;
      if (m.msg && this.radio.holds(m.msg, v.id, m.msgId)) this.radio.release(m.msg, 'attached to engineers');
      m.msg = null; m.digSquad = best.id; m.digSite = null; m.digAt = time; m.objective = null;
      this.stats.digJobs++;
    }
  }

  /**
   * IMR-2 attached to an engineer squad: blades beside its current site, otherwise follows the squad (25 m back) so
   * it is there when the next one is started. Released 4 minutes after the squad's last site, when the squad is
   * gone, or when it is being aimed at by AT or a gun, or enemy heavy armour is in sight.
   */
  private ctlDig(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const q: any = this.squads.squads[man.digSquad], s = man.digSite;
    const release = (k: string) => { this.stats.digEnd[k] = (this.stats.digEnd[k] || 0) + 1; man.digSite = null; man.digSquad = -1; man.setMode(VMode.PARKED, time); man.idleSince = time; };
    if (!q || q.alive < 2) return release('squad gone');
    if (time - man.digAt > 360) return release('no more work');
    // Earthworks are front-line work: it pulls out only when a launcher or a gun is laid on it, or enemy heavy armour is in sight.
    if (this.crewThreat(v, P3) >= 4 || P3[2] === 1) return release('threat');
    man.setMode(VMode.SERVICE, time);
    const live = s && !s.done && !s.dead;
    if (!live) man.digSite = null;
    const tx = live ? s.x + Math.sin(s.yaw + Math.PI / 2) * 10 : q.cx, tz = live ? s.z + Math.cos(s.yaw + Math.PI / 2) * 10 : q.cz;
    const d = Math.hypot(tx - v.pos.x, tz - v.pos.z);
    if (d > (live ? 12 : 25)) { this.drive(a, tx, tz); a.arriveR = live ? 8 : 20; }
    else { a.holdVehicle = true; if (live) this.stats.digOnSite++; }
  }

  /** IMR-2 grading a cratered runway: drive to the first crater, blade it for 10 s, move on to the next. */
  private ctlFill(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const rw = man.fillRw, g: any = this.game;
    if (!rw || !rw.craters || !rw.craters.length || time - man.fillAt > 400) { man.fillRw = null; man.setMode(VMode.PARKED, time); man.idleSince = time; return; }
    man.setMode(VMode.SERVICE, time);
    const c = rw.craters[0];
    this.drive(a, c.x, c.z);
    if (Math.hypot(c.x - v.pos.x, c.z - v.pos.z) < 7) {
      a.holdVehicle = true;
      c.work = (c.work || 0) + Math.min(0.5, time - (c.lastT ?? time)); c.lastT = time;
      if (c.work >= 10 && g.combat && g.combat.fillCrater) { g.combat.fillCrater(rw, 0); this.stats.runwayFills++; man.fillAt = time; }
    }
  }

  /** An ATGM is guided onto `v` (laser / command line): armour pops 81 mm smoke toward the launcher. */
  onPainted(v: VehicleLike, fromX: number, fromZ: number): void {
    const V = (this.game as any).vdmg;
    if (!V || !v.occupied || !v.driver || !v.driver.ai) return;
    if (V.smoke(v, fromX, fromZ)) this.stats.smokePainted++;
  }

  /** A holed transport (Il-212 / Mi-26 / carriers): troops jump while it is high enough, otherwise get out. */
  onHoldCritical(v: VehicleLike): void {
    const man = this.manifests[v.id], time = this.game.time;
    if (!man || this.passengersAboard(v, man) === 0) return;
    if (v.isAircraft && v.altitude > 60) {
      if (man.mode === VMode.PARA) return;
      man.tx = v.pos.x + Math.sin(v.yaw) * 400; man.tz = v.pos.z + Math.cos(v.yaw) * 400; man.nextDrop = time;
      man.setMode(VMode.PARA, time); this.stats.holdParaDrops++;
    } else if (!v.isAircraft || v.altitude < 2) { this.dismountPassengers(v); this.stats.holdBailouts++; }
  }

  // ---------------------------------------------------------------- recovery (tow ropes)

  /** Open recovery requests by car id. */
  private recov = new Map<number, Recovery>();

  /**
   * A hull calls for help: `reason` 0 = stuck (bellied in a trench, wedged on a ditch / wreck; from the pilot's stuck
   * detection), 1 = immobilised (mobility kill). Picks the way out (stuck: the way it came if that is open, else the
   * first open side; immobilised: toward the nearest repair point), the pull it needs (towNeed: its weight and dead
   * brakes / running gear) and sends tow-capable friendlies nearest first until their combined pull (towPull)
   * covers it, up to three. Nobody free: it asks again every 10 s. Idempotent per car.
   */
  requestRecovery(v: VehicleLike, reason: number): boolean {
    const g: any = this.game, V = g.vdmg, time = g.time, car: any = v;
    if (!V || !car.alive || car.isAircraft || car.def.kind !== 'ground' || car.def.static || car.cargoOf || this.recov.has(car.id)) return false;
    const nav: any = g.nav;
    const ci = nav.toCell(car.pos.z) * nav.n + nav.toCell(car.pos.x);
    const bellied = reason === 0 || !!(nav.trench && nav.trench[ci]);
    const R: Recovery = { car, reason, at: time, x: car.pos.x, z: car.pos.z, dx: 0, dz: 1, tx: 0, tz: 0, need: towNeed(car, bellied), pull: 0, helpers: [], retryAt: 0, hookedAt: -1 };
    if (reason === 1 && this.repairPoint(car, P2) && Math.hypot(P2[0] - car.pos.x, P2[1] - car.pos.z) > 25) {
      R.tx = P2[0]; R.tz = P2[1];
      const l = Math.hypot(R.tx - car.pos.x, R.tz - car.pos.z);
      R.dx = (R.tx - car.pos.x) / l; R.dz = (R.tz - car.pos.z) / l;
    } else {
      // Out the way it came first (the ground behind it carried it there), then forward, then the sides.
      let ok = false;
      for (let k = 0; k < REC_DIRS.length && !ok; k++) {
        const yaw = car.yaw + REC_DIRS[k], dx = Math.sin(yaw), dz = Math.cos(yaw);
        ok = true;
        for (let r = 8; r <= 32 && ok; r += 8) {
          const x = car.pos.x + dx * r, z = car.pos.z + dz * r;
          if (nav.blocked(x, z, true) || (r >= 16 && nav.trench[nav.toCell(z) * nav.n + nav.toCell(x)])) ok = false;
        }
        if (ok) { R.dx = dx; R.dz = dz; }
      }
      if (!ok) { R.dx = -Math.sin(car.yaw); R.dz = -Math.cos(car.yaw); }
      R.tx = car.pos.x + R.dx * 40; R.tz = car.pos.z + R.dz * 40;
    }
    this.recov.set(car.id, R);
    this.stats.recovReq++;
    // A stuck hull gets 8 s to rock itself free before anyone is pulled off their duties; immobilised: at once.
    if (reason === 0) { this.stats.recovStuck++; R.retryAt = time + 8; } else { this.stats.recovMkill++; this.assignRecovery(R, time); }
    return true;
  }

  /** Sends free tow-capable friendlies (nearest first, heavy enough to matter) until their pull covers the need. */
  private assignRecovery(R: Recovery, time: number): void {
    const g: any = this.game, V = g.vdmg, list = g.vehicles.list, car = R.car;
    R.retryAt = time + 10;
    while (R.pull < R.need && R.helpers.length < 3) {
      let best = -1, bd = 500 * 500;
      for (let i = 0; i < list.length; i++) {
        const o = list[i], m = this.manifests[i];
        if (o === car || !o.alive || o.team !== car.team || !o.driver || !o.driver.ai || !V.canTow(o) || this.recov.has(o.id)) continue;
        // Weight class: a light truck does not go for a heavy tank on its own (it would only dig itself in).
        // (M1 towWeightClassTons: a hull rated for the car's tonnage; a player's request wants one rated for it alone.)
        const rated = towRatingTons(o.def), w = towWeightTons(car.def);
        if (rated > 0 && w > 0 ? rated < w * (R.reason === 2 && R.helpers.length === 0 ? 1 : 0.34) : o.def.mass < car.def.mass * 0.35) continue;
        if (m.towJob >= 0 || m.insertSquad >= 0 || this.passengersAboard(o, m) > 0 || m.servicing || m.fillRw || m.digSquad >= 0) continue;
        const d = (o.pos.x - car.pos.x) ** 2 + (o.pos.z - car.pos.z) ** 2;
        // A squad's empty vehicle close by lends a hand (its squad is on foot nearby anyway).
        if (m.squadId >= 0 && d > 200 * 200) continue;
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) break;
      const o = list[best], m = this.manifests[best];
      if (m.msg && this.radio.holds(m.msg, o.id, m.msgId)) this.radio.release(m.msg, 'tasked to tow');
      m.msg = null; m.towJob = car.id; m.towPhase = 0; m.towAt = time; m.objective = null;
      R.helpers.push(o.id); R.pull += towPull(o);
      this.stats.towJobs++; this.stats.recovHelpers++;
    }
    if (!R.helpers.length) { if (!R.noHelp) { R.noHelp = true; this.stats.recovNoHelper++; } }
    else if (R.pull < R.need && !R.under) { R.under = true; this.stats.recovUnder++; }
  }

  /** Tow helpers sent for a car (empty when none / no request). */
  recoveryHelpers(carId: number): readonly number[] { const R = this.recov.get(carId); return R ? R.helpers : []; }
  /** Calls off a car's recovery (player CANCEL). */
  cancelRecovery(carId: number): void { const R = this.recov.get(carId); if (R) this.endRecovery(R, 'cancel'); }

  /** Ends a request: every helper unhooks and stands down. */
  private endRecovery(R: Recovery, outcome: 'cancel' | 'freed' | 'delivered' | 'failed'): void {
    const g: any = this.game, V = g.vdmg, time = g.time;
    for (const id of R.helpers) {
      const o = g.vehicles.list[id], m = this.manifests[id];
      if (V && o) V.detachTow(o);
      if (m && m.towJob === R.car.id) { m.towJob = -1; m.towPhase = 0; m.setMode(VMode.PARKED, time); m.idleSince = time; }
    }
    if (V) V.detachCar(R.car);
    this.recov.delete(R.car.id);
    if (outcome === 'cancel') this.stats.recovCancelled++;
    else if (outcome === 'freed') { this.stats.recovFreed++; this.stats.towDelivered++; }
    else if (outcome === 'delivered') this.stats.towDelivered++;
    else { this.stats.recovFailed++; this.stats.towAborted++; }
  }

  /**
   * Twice a second: requests whose car got itself out before anyone hooked on are called off (it drove 8 m clear,
   * or is rolling again); a stuck car dragged 12 m clear is free; an immobilised one is delivered at the repair
   * point (or repaired where it stands before the rope goes on); hopeless ones give up (stuck 4 min, tow 7 min).
   */
  private tickRecovery(time: number): void {
    if (!this.recov.size) return;
    const g: any = this.game, V = g.vdmg;
    for (const R of this.recov.values()) {
      const car = R.car;
      if (!car.alive || car.cargoOf) { this.endRecovery(R, 'failed'); continue; }
      for (let k = R.helpers.length - 1; k >= 0; k--) {
        const o = g.vehicles.list[R.helpers[k]], m = this.manifests[R.helpers[k]];
        if (!o || !o.alive || !o.driver || m.towJob !== car.id) {
          if (o && V) V.detachTow(o);
          if (m && m.towJob === car.id) m.towJob = -1;
          R.pull -= o ? towPull(o) : 0; R.helpers.splice(k, 1);
        }
      }
      const ropes = V ? V.ropesOn(car) : 0;
      if (ropes > 0 && R.hookedAt < 0) R.hookedAt = time;
      const moved = Math.hypot(car.pos.x - R.x, car.pos.z - R.z);
      if (R.reason === 0) {
        const a: any = car.driver && car.driver.ai;
        // Got itself out (drove 8 m clear, or rolling with the stuck count reset), or stopped trying (no stuck
        // event for 25 s: holding, parked, crew gone) before anyone hooked on: the call is off.
        if (R.hookedAt < 0 && (moved > 8 || (Math.abs(car.speed) > 2.5 && a && a.stuckRepeat === 0 && time - R.at > 4) || !a || time - (a.stuckAt || R.at) > 25)) { this.endRecovery(R, 'cancel'); continue; }
        if (R.hookedAt >= 0 && moved > 12) { this.endRecovery(R, 'freed'); continue; }
        if (time - R.at > 240) { this.endRecovery(R, 'failed'); continue; }
      } else {
        if (R.hookedAt < 0 && (car.mobility ?? 1) > 0) { this.endRecovery(R, 'cancel'); continue; }
        if (Math.hypot(car.pos.x - R.tx, car.pos.z - R.tz) < 25) { this.endRecovery(R, 'delivered'); continue; }
        if (time - R.at > 420) { this.endRecovery(R, 'failed'); continue; }
      }
      if (R.pull < R.need && time >= R.retryAt && R.helpers.length < 3) this.assignRecovery(R, time);
    }
  }

  /**
   * The hull being recovered, once a rope is on: a stuck hull with a live engine drives with the pull (forward, or
   * backing out when the pull is behind it); an immobilised one sits in neutral and is dragged (the rope solver
   * releases its brakes). Straight and slow (towDrive in the pilot): no stuck reflexes fighting the rope.
   */
  private ctlRecovered(v: VehicleLike, a: AgentLike, R: Recovery): boolean {
    const g: any = this.game, V = g.vdmg, aa: any = a;
    if (!V || V.ropesOn(v) === 0) return false;
    const ahead = Math.sin(v.yaw) * R.dx + Math.cos(v.yaw) * R.dz;
    const tx = v.pos.x + R.dx * 30, tz = v.pos.z + R.dz * 30;
    const mm: any = this.manifests[v.id], T = mm.towT || (mm.towT = { x: 0, z: 0, back: false, hold: false, cap: 3, thr: 0.6 });
    aa.towDrive = T;
    T.x = tx; T.z = tz; T.cap = 3; T.thr = 0.6;
    T.hold = !(R.reason === 0 && ((v as any).mobility ?? 1) > 0 && Math.abs(ahead) > 0.3);
    T.back = ahead < 0;
    return true;
  }

  /**
   * Tow & winch helper, the way a crew does it: drive to a staging point out on the pull side of the car (helpers
   * abreast, 4.5 m apart), turn round so the tail faces it, back up until the rear hitch is a few metres from the
   * car's nearer end and hook the rope; wait (brakes on, rope on) until the partners sent with it are hooked or
   * 45 s have passed, then pull together: straight out along the free way (stuck) or to the repair point
   * (immobilised). The rope physics does the rest: no tether, no teleport. A rope that parts is re-hooked (three
   * times at most).
   */
  private ctlTow(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const g: any = this.game, V = g.vdmg, R = this.recov.get(man.towJob), aa: any = a;
    if (!R || !V) { man.towJob = -1; man.towPhase = 0; man.setMode(VMode.PARKED, time); return; }
    const car = R.car;
    man.setMode(VMode.SERVICE, time);
    const k = R.helpers.indexOf(v.id), n = R.helpers.length, off = (k - (n - 1) / 2) * 4.5;
    const px = -R.dz, pz = R.dx;
    const yawDot = Math.sin(v.yaw) * R.dx + Math.cos(v.yaw) * R.dz;
    const mm: any = man, T = mm.towT || (mm.towT = { x: 0, z: 0, back: false, hold: false, cap: 3, thr: 1 });
    T.hold = false; T.back = false; T.cap = 3; T.thr = 1;
    if (!V.hooked(v)) {
      if (man.towPhase === 1) { man.towPhase = 0; man.towAt = time; this.stats.recovRehook++; if ((man.towRehooks = (man.towRehooks || 0) + 1) > 3) { this.dropHelper(R, v, man); return; } }
      const lead = car.def.half[2] + v.def.half[2] + 2;
      // Already on the move behind the others: stand down if they have it, else re-stage ahead of it.
      if (man.towPhase >= 2 && Math.abs(car.speed) > 1 && V.ropesOn(car) > 0) {
        let hp = 0;
        for (const id of R.helpers) { const o = g.vehicles.list[id]; if (o !== v && V.hooked(o)) hp += towPull(o); }
        if (hp >= R.need * 0.7) { this.stats.recovSpare++; this.dropHelper(R, v, man, false); return; }
        if (V.hitchGap(v, car) > 14) { man.towPhase = 0; man.towAt = time; }
      }
      if (man.towPhase === 0) {
        // Staging point out on the pull side.
        const sx = car.pos.x + R.dx * (lead + 16) + px * off, sz = car.pos.z + R.dz * (lead + 16) + pz * off;
        this.drive(a, sx, sz); a.arriveR = 4;
        if (Math.hypot(sx - v.pos.x, sz - v.pos.z) < 9 && Math.abs(v.speed) < 4) { man.towPhase = yawDot > 0.4 ? 3 : 2; man.towStep = time; }
        else if (time - man.towAt > 150) this.dropHelper(R, v, man);
        return;
      }
      if (man.towPhase === 2) {
        // Turn round (the pilot's three-point turn / pivot) until the tail faces the car.
        this.drive(a, car.pos.x + R.dx * (lead + 46) + px * off, car.pos.z + R.dz * (lead + 46) + pz * off);
        if (yawDot > 0.7 || time - man.towStep > 35) { man.towPhase = 3; man.towStep = time; }
        return;
      }
      // Back up to the car and hook on.
      T.back = true; T.cap = 2.2; T.thr = 0.55;
      T.x = car.pos.x + R.dx * lead + px * off; T.z = car.pos.z + R.dz * lead + pz * off;
      aa.towDrive = T;
      const gap = V.hitchGap(v, car);
      if ((gap < 5 || time - man.towStep > 40) && V.attachTow(v, car)) { man.towPhase = 1; man.towAt = time; this.stats.towAttached++; }
      else if (time - man.towStep > 45) this.dropHelper(R, v, man);
      return;
    }
    man.towPhase = 1;
    // Wait for the partners (hooked pull short of the need, someone still on the way).
    let hookedPull = 0, waiting = 0;
    for (const id of R.helpers) { const o = g.vehicles.list[id]; if (V.hooked(o)) hookedPull += towPull(o); else waiting++; }
    if (hookedPull < R.need && waiting > 0 && time - man.towAt < 45) { T.hold = true; aa.towDrive = T; return; }
    const rope = V.ropeOf(v), front = rope && rope.tEnd > 0;
    aa.towHooked = true;
    if (R.reason === 0 || front) {
      // Straight out along the free way (or reversing on the front hooks).
      T.x = car.pos.x + R.dx * 45 + px * off; T.z = car.pos.z + R.dz * 45 + pz * off;
      if (R.reason === 1) { T.x = R.tx + px * off; T.z = R.tz + pz * off; }
      T.back = !!front; T.cap = front ? 2.5 : 3.5; T.thr = 1;
      aa.towDrive = T;
    } else {
      this.drive(a, R.tx + px * off, R.tz + pz * off);
      a.speedCap = 5;
    }
    if (time - man.towAt > (R.reason === 0 ? 90 : 360)) this.dropHelper(R, v, man);
  }
  private dropHelper(R: Recovery, v: VehicleLike, man: VehicleManifest, aborted = true): void {
    const V: any = (this.game as any).vdmg, time = this.game.time;
    if (V) V.detachTow(v);
    man.towJob = -1; man.towPhase = 0; man.towRehooks = 0; man.setMode(VMode.PARKED, time); man.idleSince = time;
    const k = R.helpers.indexOf(v.id);
    if (k >= 0) { R.helpers.splice(k, 1); R.pull -= towPull(v); }
    if (!aborted) { R.need = Math.min(R.need, R.pull); return; }
    this.stats.towAborted++;
    R.retryAt = Math.min(R.retryAt, time + 5);
  }

  popSmoke(v: VehicleLike): void {
    const man = this.manifests[v.id], time = this.game.time;
    if (time < man.smokeReadyAt || v.isAircraft) return;
    man.smokeReadyAt = time + 30;
    let fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    if (this.crewThreat(v, P2) > 0) { fx = P2[0] - v.pos.x; fz = P2[1] - v.pos.z; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l; }
    const x = v.pos.x + fx * 9, z = v.pos.z + fz * 9;
    this.smoke.deploy(x, this.game.map.terrain.height(x, z) + 1.5, z, 10, 18, time);
  }

  private flares(v: VehicleLike, time: number): void {
    const man = this.manifests[v.id];
    if (time < man.flareReadyAt) return;
    if (v.deployFlares(time)) { man.flareReadyAt = time + 7; man.evadeUntil = time + 4; }
  }

  scanSky(v: VehicleLike): void { const man = this.manifests[v.id]; man.radarOn = true; man.radarUntil = this.game.time + 15; v.radarOn = true; }

  /** A homing missile was launched at `target` (combat event). */
  onMissileLaunch(target: VehicleLike, shooter?: SoldierLike): void {
    if (target.kind !== 'vehicle' || !target.isAircraft || !target.driver || target.driver.isPlayer) return;
    // Missile warning: flares, and a notch away from the launch point (see rwrWarn / the flight autopilots).
    const sp = shooter ? (shooter.vehicle ? shooter.vehicle.pos : shooter.pos) : null;
    this.rwrWarn(target, sp ? sp.x : target.pos.x + Math.sin(target.yaw) * 500, sp ? sp.z : target.pos.z + Math.cos(target.yaw) * 500, true);
  }

  /**
   * Radar / missile warning on aircraft v from (x, z): flares (if a missile is in the air), and the pilot breaks
   * perpendicular to the threat bearing (a notch — a radar or IR seeker loses an aircraft crossing its line of
   * sight) and dives for terrain masking for a few seconds.
   */
  private rwrWarn(v: VehicleLike, x: number, z: number, missile: boolean): void {
    const time = this.game.time, a = v.driver && v.driver.ai;
    if (!a) return;
    // (countermeasures are timed by the pilot's missile defence, maws.js: a salvo at launch is wasted)
    void missile;
    if (time < (a as any).evadeUntil) return;
    (a as any).evadeUntil = time + (missile ? 5 : 3.5);
    (a as any).evadeYaw = Math.atan2(x - v.pos.x, z - v.pos.z);
    this.stats.notches++;
  }

  /**
   * Low fly-by shock: an aircraft screaming over at under 35 m AGL and 15+ m/s suppresses and shakes the morale of
   * exposed enemy infantry within 30 m of its track (no damage).
   */
  private flybyShock(): void {
    const list = this.game.vehicles.list, soldiers = this.game.soldiers, S = soldiers.length;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || !v.isAircraft || !v.occupied || v.altitude > 35 || v.altitude < 4 || Math.hypot(v.vel.x, v.vel.z) < 15) continue;
      const n = this.grid.queryRadius(v.pos.x, v.pos.z, 30, IDS, 0, S);
      let hit = 0;
      for (let k = 0; k < n; k++) {
        const s = soldiers[IDS[k]];
        if (!s.alive || s.vehicle || s.team === v.team || !s.ai) continue;
        this.engine.onSuppress(s.id, 0.35, v.pos.x, v.pos.z);
        this.st.morale[s.id] = Math.max(0, this.st.morale[s.id] - 0.06);
        hit++;
      }
      if (hit) { this.stats.flybyShock += hit; this.stats.flybys++; }
    }
  }

  /** Our side's recent contacts (≤ 20 s) within r of (x, z). */
  private contactsNear(team: number, x: number, z: number, r: number, time: number): number {
    let n = 0;
    for (const q of this.squads.squads) {
      if (q.team !== team) continue;
      for (let k = 0; k < q.cTarget.length; k++) if (q.cTarget[k] >= 0 && time - q.cT[k] < 20 && (q.cX[k] - x) ** 2 + (q.cZ[k] - z) ** 2 < r * r) n++;
    }
    return n;
  }

  /**
   * Secondary LZ for a wave-off, away from the threat: walkable, gentle slope (< 15°), few contacts. For an
   * insertion it stays inside the objective's 180 m assault ring (110–175 m from the flag); for a pick-up it is
   * 150–250 m from the planned zone.
   */
  private secondaryLz(v: VehicleLike, man: VehicleManifest, out: Float32Array): boolean {
    const nav = this.game.nav as any, t = this.game.map.terrain as any, time = this.game.time;
    const threat = this.crewThreat(v, T2) > 0;
    const q = man.insertSquad >= 0 ? this.squads.squads[man.insertSquad] : null, f = q && q.objective ? q.objective : null;
    const cx = f ? f.x : man.dismountX, cz = f ? f.z : man.dismountZ;
    const away = threat ? Math.atan2(cx - T2[0], cz - T2[1]) : Math.atan2(v.pos.x - cx, v.pos.z - cz);
    const radii = f ? [115, 145, 175] : [160, 210, 250];
    let best = -1e9;
    for (let k = 0; k < 12; k++) for (const r of radii) {
      const yaw = away + (k - 5.5) * 0.3, x = cx + Math.sin(yaw) * r, z = cz + Math.cos(yaw) * r;
      if (f && Math.hypot(x - man.dismountX, z - man.dismountZ) < 60) continue;
      if (!t.inBounds(x, z, 30) || nav.blocked(x, z) || t.slope(x, z) > 0.27 || !nav.sameLandmass(x, z, man.dismountX, man.dismountZ)) continue;
      const s = -this.contactsNear(v.team, x, z, 90, time) * 2 - Math.abs(k - 4.5) * 0.2 - r / 400;
      if (s > best) { best = s; out[0] = x; out[1] = z; }
    }
    return best > -1e9;
  }

  /** LZ marker: coloured smoke column by day, red flares at night or in fog (a few seconds of particles). */
  private markLz(x: number, z: number, time: number): void {
    const env = (this.game as any).environment, dark = env ? env.ambientLightFactor < 0.45 || env.visibilityRangeMeters < 450 : false;
    const slot = this.lzMarks.findIndex((m) => m.until < time);
    const m = slot >= 0 ? this.lzMarks[slot] : this.lzMarks[0];
    m.x = x; m.z = z; m.until = time + 18; m.night = dark; m.next = 0;
    this.stats.lzMarks++;
  }

  private emitLzMarks(time: number): void {
    const p = (this.game as any).particles, t = this.game.map.terrain;
    if (!p) return;
    for (const m of this.lzMarks) {
      if (m.until < time || time < m.next) continue;
      m.next = time + 0.25;
      const y = Math.max(t.height(m.x, m.z), 0) + 0.4;
      if (m.night) p.emit(m.x, y + 0.3, m.z, (Math.random() - 0.5) * 0.6, 2.2, (Math.random() - 0.5) * 0.6, 1.4, 0.9, 0.4, 3.2, 0.25, 0.15, 1, true, -1.5, 0.3);
      else p.emit(m.x, y, m.z, (Math.random() - 0.5) * 0.8, 1.6 + Math.random() * 0.6, (Math.random() - 0.5) * 0.8, 6, 1.5, 6, 0.25, 0.72, 0.3, 0.55, false, -0.25, 0.6);
    }
  }

  /** Radar locks held by enemy air defences on our aircraft (checked a few times a second). */
  private scanLocks(time: number): void {
    const list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.alive || !s.occupied || !(s as any).locks) continue;
      const locks = (s as any).locks as (VehicleLike | null)[];
      for (let k = 0; k < locks.length; k++) {
        const t = locks[k];
        if (t && t.alive && t.isAircraft && t.team !== s.team && t.driver && !t.driver.isPlayer) this.rwrWarn(t, s.pos.x, s.pos.z, false);
        // A radar lock gives the emitter away: the locked side now knows where that launcher is (airspace.js).
        const AS = (this.game as any).airspace;
        if (t && t.isAircraft && t.team !== s.team && AS) AS.reveal(t.team, s, time);
      }
    }
    void time;
  }

  /** AIR_THREAT: cue SAM / SPAAG / fighter crews and light up SAM radars. */
  onRadio(m: RadioMessage): void {
    const list = this.game.vehicles.list, time = this.game.time;
    this.lastAirThreat[m.team] = time;
    for (let i = 0; i < list.length; i++) {
      const v = list[i], man = this.manifests[i];
      if (!v.alive || !v.occupied || v.team !== m.team) continue;
      const arch = man.archetype;
      if (arch !== A.SAM && arch !== A.SPAAG && arch !== A.FIGHTER && !man.aaCapable) continue;
      const d = Math.hypot(v.pos.x - m.x, v.pos.z - m.z);
      if (d > (arch === A.FIGHTER ? 1500 : 1100)) continue;
      if (arch === A.SAM) { man.radarOn = true; man.radarUntil = time + 12; v.radarOn = true; }
      if (m.targetIdx < 0) continue;
      for (let s = 0; s < v.seats.length; s++) {
        const o = v.seats[s];
        if (o && o.ai) this.engine.cue(o.id, m.targetIdx, m.x, m.y, m.z);
      }
    }
  }

  nearestSupply(team: number, x: number, z: number, radius: number): VehicleLike | null {
    const list = this.game.vehicles.list;
    let best: VehicleLike | null = null, bd = radius * radius;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || this.manifests[i].archetype !== A.SUPPLY || (v.occupied ? v.team : v.spawn.team) !== team) continue;
      const d = (v.pos.x - x) ** 2 + (v.pos.z - z) ** 2;
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }

  archetypeOfSeat(s: SoldierLike): number { return s.vehicle ? this.manifests[s.vehicle.id].archetype : -1; }

  /**
   * Safe dismount node near an objective: on the friendly approach, close to
   * cover, away from known threats and danger zones, preferring defilade
   * (no line of sight from the main threat — at most three raycasts).
   */
  private computeDismount(v: VehicleLike, man: VehicleManifest, fx: number, fz: number, standoff: number, time: number): void {
    const team = v.team;
    const q = man.squadId >= 0 ? this.squads.squads[man.squadId] : null;
    let threatN = 0, tx = fx, tz = fz;
    if (q) threatN = q.contactCentroid(time, 20, P2);
    if (threatN > 0) { tx = P2[0]; tz = P2[1]; }
    const enemyHeld = man.objective && man.objective.owner >= 0 && man.objective.owner !== team;
    let dx = v.pos.x - fx, dz = v.pos.z - fz;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    const terrain = this.game.map.terrain;
    let n = 0;
    for (let k = -2; k <= 2; k++) {
      const ang = k * 0.38, c = Math.cos(ang), s = Math.sin(ang);
      const rx = dx * c - dz * s, rz = dx * s + dz * c;
      CAND_X[n] = fx + rx * standoff; CAND_Z[n] = fz + rz * standoff; n++;
    }
    CAND_X[n] = fx + dx * standoff * 0.7; CAND_Z[n] = fz + dz * standoff * 0.7; n++;
    // Known AT killzones (launcher teams, enemy armour our side has seen): candidates further back on the approach
    // too, so a carrier unloads 60–100 m short of them behind cover instead of driving in with a full bay.
    const nAt = v.def.kind === 'ground' ? this.knownAtThreats(team, fx, fz, 260, time) : 0;
    if (nAt > 0) for (const extra of [45, 80]) { CAND_X[n] = fx + dx * (standoff + extra); CAND_Z[n] = fz + dz * (standoff + extra); n++; }
    for (let i = 0; i < n; i++) {
      const x = CAND_X[i], z = CAND_Z[i];
      let s = -1e9;
      if (terrain.inBounds(x, z, 30) && !this.game.nav.blocked(x, z, v.def.kind === 'ground')) {
        s = Math.min(6, this.cover.grid.query(x, z, 16, IDS)) * 0.15 + this.foliage.at(x, z) * 0.4;
        const dt = Math.hypot(x - tx, z - tz);
        if (threatN > 0 || enemyHeld) s += Math.min(1, dt / 80) * 0.6;
        if (nAt > 0) {
          let dAt = 1e9;
          for (let k = 0; k < nAt; k++) dAt = Math.min(dAt, Math.hypot(x - AT_X[k], z - AT_Z[k]));
          s += dAt < 60 ? -3 : dAt < 100 ? 0.8 : 0.3;
          if (dAt < 100) this.stats.atAwareDrops++;
        }
        if (this.radio.inDangerZone(team, x, z, 15, time) >= 0) s -= 3;
        s -= Math.hypot(x - v.pos.x, z - v.pos.z) * 0.001;
      }
      CAND_S[i] = s;
    }
    // Defilade check for the three best candidates.
    for (let pass = 0; pass < 3; pass++) {
      let bi = -1;
      for (let i = 0; i < n; i++) if (CAND_S[i] > -1e8 && CAND_S[i] < 1e8 && (bi < 0 || CAND_S[i] > CAND_S[bi])) bi = i;
      if (bi < 0) break;
      const x = CAND_X[bi], z = CAND_Z[bi];
      const hidden = !this.game.physics.losClear(tx, terrain.height(tx, tz) + 2, tz, x, terrain.height(x, z) + 1.5, z);
      CAND_S[bi] += (hidden ? 0.6 : 0) + 1e8; // mark evaluated (offset removed below)
    }
    let best = -1;
    for (let i = 0; i < n; i++) {
      const s = CAND_S[i] >= 1e8 ? CAND_S[i] - 1e8 : CAND_S[i];
      if (best < 0 || s > (CAND_S[best] >= 1e8 ? CAND_S[best] - 1e8 : CAND_S[best])) best = i;
    }
    man.dismountX = CAND_X[best]; man.dismountZ = CAND_Z[best];
  }

  /** Our side's recent sightings (≤ 30 s) of enemy AT launchers and armour within r of (x, z); fills AT_X / AT_Z. */
  private knownAtThreats(team: number, x: number, z: number, r: number, time: number): number {
    let n = 0;
    const soldiers = this.game.soldiers, S = soldiers.length, list = this.game.vehicles.list;
    for (const q of this.squads.squads) {
      if (q.team !== team) continue;
      for (let k = 0; k < q.cTarget.length && n < AT_X.length; k++) {
        const t = q.cTarget[k];
        if (t < 0 || time - q.cT[k] > 30 || (q.cX[k] - x) ** 2 + (q.cZ[k] - z) ** 2 > r * r) continue;
        const at = t < S ? soldiers[t].launcher !== null && soldiers[t].alive : list[t - S] && list[t - S].alive && (list[t - S].def as any).armor === 'heavy';
        if (at) { AT_X[n] = q.cX[k]; AT_Z[n] = q.cZ[k]; n++; }
      }
    }
    return n;
  }

  // ================================================================= 15 archetype controllers

  /**
   * MBT / HT. Spearhead / breakthrough anchor: stand off the objective,
   * orient the frontal glacis at the worst AT threat, seek hull-down crests.
   * The heavy tank waits for an infantry screen before entering close terrain
   * and keeps advancing under fire.
   */
  private ctlMBT(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number, heavy: boolean): void {
    const f = man.objective;
    if (!f) { a.holdVehicle = true; return; }
    this.standoffPoint(v, f, STANDOFF[man.archetype], P2);
    let gx = P2[0], gz = P2[1];
    // Commander's firing position: line of sight onto the objective, hull-down where possible, clear of known AT.
    if (man.hasFire) { gx = man.fireX; gz = man.fireZ; }
    this.idleProbe(v, man, f, time);
    if (time < man.probeUntil) { gx = man.probeX; gz = man.probeZ; }
    const dist = Math.hypot(f.x - v.pos.x, f.z - v.pos.z);
    if (heavy) {
      a.speedCap = v.def.maxSpeed * 0.85;
      // No blind push into the fortified flag without infantry around.
      const screen = this.friendliesNear(v.team, v.pos.x, v.pos.z, 35) - v.occupants * 2;
      if (dist < 80 && screen < 3) { this.standoffPoint(v, f, 75, P2); gx = P2[0]; gz = P2[1]; }
    }
    this.drive(a, gx, gz);
    const threat = this.crewThreat(v, P2);
    // (the pilot settles anywhere within 18 m of a point it has stopped near: that is holding too, not a transit)
    const dg = Math.hypot(gx - v.pos.x, gz - v.pos.z), holding = dg < 10 || ((a as any).settled && dg < 18);
    man.setMode(threat > 0 ? VMode.OVERWATCH : holding ? VMode.HOLD : VMode.TRANSIT, time);
    if (threat > 0) {
      a.faceYaw = Math.atan2(P2[0] - v.pos.x, P2[1] - v.pos.z);
      if (holding && time > man.nextHullDown) {
        man.nextHullDown = time + 6;
        if (this.hullDown(v, P2[0], P2[1], P2)) { this.drive(a, P2[0], P2[1]); man.setMode(VMode.HIDE, time); return; }
      }
    }
    a.holdVehicle = holding && (!heavy || threat > 0 || dist < 50 || man.hasFire);
    // Holding with no target: hull toward the objective (frontal armour where trouble will come from).
    if (a.holdVehicle && threat === 0) a.faceYaw = Math.atan2(f.x - v.pos.x, f.z - v.pos.z);
  }

  /** Hull-down search: a spot where a crest 0.6–1.8 m high lies between the hull and the threat. */
  private hullDown(v: VehicleLike, tx: number, tz: number, out: Float32Array): boolean {
    const terrain = this.game.map.terrain;
    let dx = tx - v.pos.x, dz = tz - v.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    let best = -1, bestScore = -1;
    for (let i = 0; i < 6; i++) {
      const ang = (i - 2.5) * 0.5, r = 10 + (i % 3) * 10;
      const c = Math.cos(ang), s = Math.sin(ang);
      const x = v.pos.x + (dx * c - dz * s) * r * 0.6 + (-dz) * (i - 2.5) * 6, z = v.pos.z + (dx * s + dz * c) * r * 0.6 + dx * (i - 2.5) * 6;
      if (this.game.nav.blocked(x, z, true)) continue;
      const h = terrain.height(x, z), crest = terrain.height(x + dx * 8, z + dz * 8) - h;
      if (crest < 0.6 || crest > 1.8) continue;
      const score = 2 - Math.abs(crest - 1.1) - Math.hypot(x - v.pos.x, z - v.pos.z) * 0.02;
      if (score > bestScore) { bestScore = score; best = i; out[0] = x; out[1] = z; }
    }
    return best >= 0;
  }

  /**
   * LT: recon flanker. Avoids frontal duels with heavy armour (repositions to
   * a flank), shoots and scoots, and lases armour for friendly CAS / artillery
   * (spot reports from its crew are laser-marked).
   */
  private ctlLT(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const f = man.objective;
    if (!f) { a.holdVehicle = true; return; }
    const g = this.agentOfMount(v, 0);
    const t = g ? g.target : null;
    if (t && t.kind === 'vehicle' && t.def.armor === 'heavy' && g && g.targetVisible) {
      const dx = v.pos.x - t.pos.x, dz = v.pos.z - t.pos.z, d = Math.hypot(dx, dz) || 1;
      const facing = (Math.sin(t.yaw) * dx + Math.cos(t.yaw) * dz) / d;
      if (facing > 0.6 && d < 320) {
        // Frontal aspect: break contact sideways toward concealment.
        const side = this.foliage.at(t.pos.x - dz / d * 70, t.pos.z + dx / d * 70) > this.foliage.at(t.pos.x + dz / d * 70, t.pos.z - dx / d * 70) ? 1 : -1;
        man.setMode(VMode.FLANK, time);
        man.tx = t.pos.x - (dz / d) * 80 * side + (dx / d) * 40; man.tz = t.pos.z + (dx / d) * 80 * side + (dz / d) * 40;
      }
      // Re-mark the tank for CAS every few seconds.
      const sq = v.driver && v.driver.squad ? (v.driver.squad as SquadBlackboard).id : -1;
      const m = this.radio.publish(RadioType.CAS_REQUEST, v.team, v.driver ? v.driver.id : -1, sq, t.pos.x, t.pos.y, t.pos.z,
        this.engine.index(t), 2, time, 0, true);
      if (m) { m.vx = t.pos.x - v.pos.x; m.vz = t.pos.z - v.pos.z; }
    }
    const shots = v.weapons[0].shot;
    if (man.mode === VMode.FLANK) {
      this.drive(a, man.tx, man.tz);
      if (Math.hypot(man.tx - v.pos.x, man.tz - v.pos.z) < 15 || time - man.modeTime > 25) man.setMode(VMode.HOLD, time);
      return;
    }
    // Shoot and scoot: relocate after each main-gun shot.
    if (shots !== man.shotsAtMove && man.mode === VMode.HOLD) {
      man.shotsAtMove = shots;
      const ang = rand(this.st.rng, v.driver ? v.driver.id : 0) * Math.PI * 2;
      man.tx = v.pos.x + Math.cos(ang) * 30; man.tz = v.pos.z + Math.sin(ang) * 30;
      man.setMode(VMode.SCOOT, time);
    }
    if (man.mode === VMode.SCOOT && time - man.modeTime < 6) { this.drive(a, man.tx, man.tz); return; }
    this.standoffPoint(v, f, STANDOFF[A.LT], P2);
    if (man.hasFire) { P2[0] = man.fireX; P2[1] = man.fireZ; }
    this.idleProbe(v, man, f, time);
    if (time < man.probeUntil) { P2[0] = man.probeX; P2[1] = man.probeZ; }
    this.drive(a, P2[0], P2[1]);
    const dP = Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z), there = dP < 12 || ((a as any).settled && dP < 18);
    man.setMode(there ? VMode.HOLD : VMode.TRANSIT, time);
    a.holdVehicle = there;
  }

  /**
   * Drive home and park: reserve a free slot in the base park that fits (its own first), drive into it and
   * stop. A slot it cannot get into (jammed approach) is given up for another one rather than retried.
   * Returns true once parked.
   */
  private goHome(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
    const sl = this.park.claim(v, time);
    const hx = sl ? sl.x : v.spawn.x, hz = sl ? sl.z : v.spawn.z;
    this.drive(a, hx, hz);
    a.arriveR = sl ? 2.5 : 8;
    const dh = Math.hypot(hx - v.pos.x, hz - v.pos.z);
    if (sl && dh < 3.5) {
      a.holdVehicle = true; this.park.parked(v, sl);
      man.setMode(VMode.PARKED, time); man.idleSince = time;
      return true;
    }
    if (sl && dh < 40 && a.stuckRepeat >= 2) { this.park.failed(v, time); a.stuckRepeat = 0; return false; }
    // No slot free: wait at the edge of the park, not in its lanes.
    if (!sl && (dh < 14 || (dh < 45 && a.stuckRepeat >= 1))) { a.holdVehicle = true; man.setMode(VMode.PARKED, time); man.idleSince = time; return true; }
    return false;
  }

  /**
   * APC / IFV / transport truck (and the light scout car): squad-sync
   * boarding, transit to a safe dismount node, unload, then
   *  - APC: medium-range overwatch, backing off from AT;
   *  - IFV: advance with the dismounted squad, suppressing;
   *  - truck: return to base for the next wave.
   */
  private ctlCarrier(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const arch = man.archetype, f = man.objective;
    let aboard = this.passengersAboard(v, man);
    // Air-defence escort: with enemy aircraft about, an empty carrier with a manned AA mount (scout car)
    // shadows the nearest friendly squad so its gunner can cover them, instead of idling at base.
    if (man.aaCapable && aboard === 0 && this.aaManned(v) && time - this.lastAirThreat[v.team] < 45 &&
      (man.mode === VMode.PARKED || man.mode === VMode.RETURN || man.mode === VMode.OVERWATCH || man.mode === VMode.SUPPORT)) {
      man.setMode(VMode.SUPPORT, time);
      const q = this.nearestSquadWithin(v, 450);
      if (q) {
        const hasC = q.contactCentroid(time, 10, P2) > 0;
        const tx = hasC ? P2[0] : q.objective ? q.objective.x : q.cx, tz = hasC ? P2[1] : q.objective ? q.objective.z : q.cz;
        let dx = tx - q.cx, dz = tz - q.cz;
        const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
        this.drive(a, q.cx - dx * 28, q.cz - dz * 28);
        a.holdVehicle = Math.hypot(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 12;
      } else a.holdVehicle = true;
      return;
    }
    this.upkeepRelation(v, man, time);
    // An empty carrier with nothing to do answers a nearby extraction request (helicopters do the same).
    if (aboard === 0 && man.squadId < 0 && man.supports < 0 && man.opPhase < 0 && !man.servicing && v.def.passengers > 0 &&
      (man.mode === VMode.PARKED || man.mode === VMode.OVERWATCH || man.mode === VMode.RETURN) && time > man.radarToggleAt) {
      man.radarToggleAt = time + 2;
      const m = this.take(v, man, RadioType.EXTRACT_REQUEST, 500, time);
      if (m && m.senderSquad >= 0 && time < this.squads.squads[m.senderSquad].noLiftUntil) {
        // The last vehicle sent to them was destroyed on the way: not another one into the same fire.
        this.radio.callOff(m, 'the last vehicle sent there was destroyed', time);
      } else if (m && m.senderSquad >= 0) {
        man.msg = m; man.msgId = m.id; man.extracting = true; this.stats.extractClaims++;
        this.startPickup(v, man, this.squads.squads[m.senderSquad], time, 'answering an extraction request');
        return;
      }
    }
    // Nobody to carry: an idle truck / jeep offers a lift to a squad with a long walk ahead.
    if (arch === A.TRUCK && aboard === 0 && man.squadId < 0 && man.supports < 0 && man.opPhase < 0 && !man.servicing &&
      (man.mode === VMode.PARKED || man.mode === VMode.HOLD || man.mode === VMode.OVERWATCH) && time - man.idleSince > 20 && time > man.liftLookAt) {
      man.liftLookAt = time + 8;
      const q = this.walkingSquad(v, time);
      if (q) { this.stats.liftOffers++; this.startPickup(v, man, q, time, 'offering a lift to the front'); return; }
    }
    switch (man.mode) {
      case VMode.PARKED:
        a.holdVehicle = true;
        // Waiting somewhere that is not a parking slot (a lane, the field): go and take a slot at home.
        if (aboard === 0 && man.squadId < 0 && man.supports < 0 && time - man.idleSince > 12 && !this.park.inSlot(v)) { man.setMode(VMode.RETURN, time); return; }
        if (v.def.passengers === 0 || (time - man.idleSince > 25 && arch !== A.TRUCK)) man.setMode(arch === A.IFV ? VMode.SUPPORT : VMode.OVERWATCH, time);
        if (aboard > 0 && f) this.startTransit(v, man, time);
        return;
      case VMode.BOARDING: {
        a.holdVehicle = true;
        if (man.comingFor && man.squadId >= 0) {
          const q = this.squads.squads[man.squadId];
          // To where most of them stand (the middle of a scattered squad can be empty ground).
          this.gatherPoint(q, P4);
          if (q.alive > 0 && q.dismounted > 0 && (P4[0] - v.pos.x) ** 2 + (P4[1] - v.pos.z) ** 2 > 22 * 22 && time < man.waitUntil) {
            this.drive(a, P4[0], P4[1]); a.holdVehicle = false;
            return;
          }
          // There: seats for whoever is near now, and the time it takes them to climb in.
          man.comingFor = false;
          this.bookSeats(v, man, q, v.pos.x, v.pos.z, PICKUP_R, time);
          man.modeTime = time; man.waitUntil = time + this.boardingWait(v, man);
        }
        const spot = (v as any).loadSpot as { x: number; z: number; t: number } | null;
        if (spot) {
          // Out of the garage bay first, until the troop door is clear of the building.
          const left = Math.hypot(spot.x - v.pos.x, spot.z - v.pos.z);
          if (spot.t < 0) spot.t = time;
          if (left > 2.5 && time - spot.t < 30) { this.drive(a, spot.x, spot.z); a.arriveR = 1.5; a.holdVehicle = false; a.speedCap = 5; return; }
          (v as any).loadSpot = null;
          man.modeTime = time; man.waitUntil = time + this.boardingWait(v, man);
        }
        v.holdDoors();
        const pending = this.pendingPassengerTickets(man);
        // Everyone who reserved a seat gets aboard; the carrier leaves short only once those still missing are far
        // off or it has waited a while (and never past waitUntil).
        const missing = this.missingNear(v, man, 150), want = aboard + pending;
        const full = aboard > 0 && ((pending === 0 && this.freePassengerSeats(v, man) === 0) ||
          (pending > 0 && aboard >= Math.ceil(want * AI_TUNING.boardFraction) && (time - man.modeTime > 45 || this.pendingFar(v, man, BOOK_R))));
        if ((full || time > man.waitUntil || (pending === 0 && aboard > 0 && missing <= 1)) && !f) {
          // Loaded with nowhere to go (the squad has no objective any more): they get out and walk with their squad
          // instead of sitting in the vehicle at the pickup point indefinitely.
          if (aboard > 0) this.dismountPassengers(v);
          for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) this.releaseTicket(man.ticket[i]);
          for (const q of this.chalks(man)) if (q.vehicle === v.id) q.vehicle = -1;
          if (man.squadId >= 0) this.relate(v, man, this.squads.squads[man.squadId], 'released', 'no destination for the ride');
          this.stats.noDestination++;
          man.squadId = -1; man.setMode(VMode.PARKED, time); man.idleSince = time;
          return;
        }
        if ((full || time > man.waitUntil || (pending === 0 && aboard > 0 && missing <= 1)) && f) {
          const leaderAboard = this.chalks(man).some((cq) => cq.leader >= 0 && this.game.soldiers[cq.leader].vehicle === v);
          if (aboard > 0 && missing > aboard && !leaderAboard) {
            // Most of the squad nearby is still on foot and the leader with them: no driving off with a few of them
            // (they would walk back to the leader after the drop); they get out again and the squad walks together.
            // With the leader aboard, the ride goes: those on foot follow the leader toward the same goal.
            this.stats.splitAvoided++;
            const q = this.squads.squads[man.squadId];
            q.noRideV = v.id; q.noRideUntil = time + 90;
            this.relate(v, man, q, 'released', 'too few of the squad aboard: they walk together');
            this.dismountPassengers(v);
            q.dropT = -1e9;
          }
          aboard = this.passengersAboard(v, man);
          for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) this.releaseTicket(man.ticket[i]);
          if (aboard > 0) this.startTransit(v, man, time);
          else {
            // Nobody made it: the squad walks and does not try this carrier again for a while.
            if (man.squadId >= 0) {
              const q = this.squads.squads[man.squadId];
              q.noRideV = v.id; q.noRideUntil = time + 90;
              for (const c of this.chalks(man)) if (c.vehicle === v.id) c.vehicle = -1;
              this.relate(v, man, q, 'released', 'squad never made it aboard');
            }
            if (man.extracting && man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.release(man.msg, 'squad never made it aboard');
            man.extracting = false;
            this.stats.boardFailed++;
            man.squadId = -1; man.setMode(VMode.PARKED, time); man.idleSince = time;
          }
        }
        return;
      }
      case VMode.TRANSIT: {
        if (aboard === 0) {
          // Everyone got out on the way (bailed out, or the squad was pulled off): the trip ends here.
          this.stats.interrupted++; man.lastTrip = 'passengers left on the way';
          if (man.squadId >= 0) {
            const q = this.squads.squads[man.squadId];
            q.transportFailT = time;
            // They got out early (bailed / pulled off): wait where we are in case they need us again.
            man.waitX = v.pos.x; man.waitZ = v.pos.z;
            this.relate(v, man, q, 'standby', 'passengers got out before the drop point');
            man.squadId = -1; man.setMode(VMode.HOLD, time); return;
          }
          man.squadId = -1; man.setMode(arch === A.TRUCK ? VMode.RETURN : arch === A.IFV ? VMode.SUPPORT : VMode.OVERWATCH, time); return;
        }
        this.superviseTransit(v, man, a, time);
        if (man.mode !== VMode.TRANSIT) return;
        this.drive(a, man.dismountX, man.dismountZ);
        a.arriveR = 5; // a delivery goes all the way (no settling short of the drop point)
        const dd = Math.hypot(man.dismountX - v.pos.x, man.dismountZ - v.pos.z);
        // Arrived (or wedged within 30 m of the drop point after repeated attempts: close enough to walk).
        if (dd < 12 || (dd < 30 && a.stuckRepeat >= 3)) {
          a.holdVehicle = true;
          if (v.speed < 3) { this.stats.delivered++; man.lastTrip = `delivered ${dd.toFixed(0)} m from the drop point`; man.setMode(VMode.DISMOUNT, time); }
        }
        return;
      }
      case VMode.DISMOUNT: {
        a.holdVehicle = true;
        const sid = man.squadId;
        this.dismountPassengers(v);
        if (sid >= 0) this.afterDrop(v, man, this.squads.squads[sid], time);
        else man.setMode(arch === A.TRUCK ? VMode.RETURN : arch === A.IFV ? VMode.SUPPORT : VMode.OVERWATCH, time);
        return;
      }
      case VMode.HOLD:
        if (man.supportState === 'standby') {
          // Waiting for the squad: out of the way, backing off if anti-tank fire finds us.
          this.drive(a, man.waitX, man.waitZ);
          a.holdVehicle = Math.hypot(man.waitX - v.pos.x, man.waitZ - v.pos.z) < 10;
          if (this.atThreatened(v)) { this.crewThreat(v, P2); this.backOff(v, a, P2[0], P2[1], 150); }
          return;
        }
        man.setMode(arch === A.TRUCK ? VMode.RETURN : VMode.OVERWATCH, time);
        return;
      case VMode.RETURN:
        this.goHome(v, man, a, time);
        return;
      case VMode.SUPPORT: {
        if (man.hasFire) {
          // Tasked by the commander: fight from the firing position (support by fire for the assault).
          this.drive(a, man.fireX, man.fireZ);
          a.holdVehicle = Math.hypot(man.fireX - v.pos.x, man.fireZ - v.pos.z) < 10;
          if (this.atThreatened(v)) { this.crewThreat(v, P2); this.backOff(v, a, P2[0], P2[1], 150); this.popSmoke(v); }
          return;
        }
        // IFV: stay with the squad it delivered (or the nearest friendly squad), on the threat side, behind it.
        const q = man.supports >= 0 && man.supportState === 'escort' ? this.squads.squads[man.supports] : this.nearestSquad(v);
        if (!q || !f) { man.setMode(VMode.OVERWATCH, time); return; }
        const hasC = q.contactCentroid(time, 10, P2) > 0;
        const tx = hasC ? P2[0] : f.x, tz = hasC ? P2[1] : f.z;
        let dx = tx - q.cx, dz = tz - q.cz;
        const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
        this.drive(a, q.cx - dx * 15 + dz * 8, q.cz - dz * 15 - dx * 8);
        a.holdVehicle = Math.hypot(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 12;
        a.speedCap = Math.min(v.def.maxSpeed, 8);
        if (this.atThreatened(v)) { this.backOff(v, a, tx, tz, 140); this.popSmoke(v); }
        return;
      }
      case VMode.OVERWATCH:
      default: {
        if (!f) { a.holdVehicle = true; return; }
        if (arch === A.TRUCK) { man.setMode(VMode.RETURN, time); return; }
        this.standoffPoint(v, f, arch === A.APC ? 80 : 50, P2);
        if (man.hasFire) { P2[0] = man.fireX; P2[1] = man.fireZ; }
        this.drive(a, P2[0], P2[1]);
        a.holdVehicle = Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) < 12;
        if (this.atThreatened(v)) { this.crewThreat(v, P2); this.backOff(v, a, P2[0], P2[1], 150); this.popSmoke(v); }
        // Empty carriers return to pick up the next squad once the fight moves on.
        if (time - man.modeTime > 60 && v.def.passengers > 0 && !this.atThreatened(v)) man.setMode(VMode.RETURN, time);
      }
    }
  }

  /**
   * Departure: the destination is the passengers' squad goal at this moment
   * (assembly area, attack position or flag) and stays fixed for the trip;
   * the drop point is right at a safe destination, short of a flag the squad
   * has to fight for.
   */
  private startTransit(v: VehicleLike, man: VehicleManifest, time: number): void {
    const f = man.objective;
    const q = man.squadId >= 0 ? this.squads.squads[man.squadId] : null;
    if (q) this.relate(v, man, q, 'riding', man.extracting ? 'being pulled out' : 'on the way');
    const RL = (this.game as any).radioLog;
    if (RL && q && !v.isAircraft) RL.rolling(v, q, man.extracting ? { name: 'the rear' } : q.objective || f);
    const home = man.extracting && q ? this.squads.nearestFriendlyFlag(q) : null;
    if (home) { man.destX = home.x; man.destZ = home.z; }
    else if (q && squadGoal(q, P2) >= 0) { man.destX = P2[0]; man.destZ = P2[1]; }
    else if (q && q.objective) { man.destX = q.objective.x; man.destZ = q.objective.z; }
    else if (f) { man.destX = f.x; man.destZ = f.z; }
    else return;
    this.planDrop(v, man, time);
    man.destCheck = time; man.bestD = 1e9; man.bestAt = time; man.transitStart = time;
    if (v.driver && v.driver.ai) v.driver.ai.partialHops = 0;
    this.stats.trips++;
    man.setMode(VMode.TRANSIT, time);
  }

  /** Drop point for the current destination: right at it when the squad only has to get there, short of it when it has to fight. */
  private planDrop(v: VehicleLike, man: VehicleManifest, time: number): void {
    const q = man.squadId >= 0 ? this.squads.squads[man.squadId] : null;
    const safe = q !== null && (q.order === Order.HOLD || q.order === Order.SUPPORT || q.order === Order.MOVE || q.order === Order.DEFEND);
    this.computeDismount(v, man, man.destX, man.destZ, safe ? 12 : STANDOFF[man.archetype], time);
  }

  /**
   * Keeps a trip coherent: the destination changes only when the squad is
   * re-tasked (its goal moved), the drop point is re-planned around the same
   * destination on new contact or when it turns into a danger zone, and a
   * trip that stops making progress ends with a drop short of the goal
   * instead of circling forever. Partial paths are followed on, not taken as
   * arrival.
   */
  private superviseTransit(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const q = man.squadId >= 0 ? this.squads.squads[man.squadId] : null;
    if (time - man.destCheck > 3) {
      man.destCheck = time;
      if (q && squadGoal(q, P2) >= 0 && (P2[0] - man.destX) ** 2 + (P2[1] - man.destZ) ** 2 > 50 * 50) {
        man.destX = P2[0]; man.destZ = P2[1];
        this.planDrop(v, man, time);
        man.bestD = 1e9; man.bestAt = time;
        this.stats.retasked++;
      } else if (this.radio.inDangerZone(v.team, man.dismountX, man.dismountZ, 15, time) >= 0 ||
        (q && time - man.modeTime > 8 && q.contactCentroid(time, 4, P2) > 0)) {
        this.computeDismount(v, man, man.destX, man.destZ, STANDOFF[man.archetype] + 20, time);
        man.modeTime = time;
      }
    }
    const d = Math.hypot(man.dismountX - v.pos.x, man.dismountZ - v.pos.z);
    if (d < man.bestD - 10) { man.bestD = d; man.bestAt = time; }
    // Forming up with a convoy (or its column waiting for a straggler) is waiting, not being blocked.
    const ci = this.squads.convoyOf[v.id];
    if (ci >= 0 && (this.squads.convoys[ci].state === 'assembling' || this.squads.convoys[ci].waitT > 0)) man.bestAt = time;
    // No progress for 40 s (blocked road, wrecks, a pocket the planner cannot get out of): drop here and let them walk.
    // A convoy waiting for its column is not stuck: it gets much longer.
    const limit = this.squads.convoyOf[v.id] >= 0 ? 60 : 40;
    if (time - man.bestAt > limit && v.speed < 2) {
      this.stats.blockedDrops++;
      if (man.squadId >= 0) this.squads.squads[man.squadId].transportFailT = time;
      // Remember the trap for 2 min: routes (this vehicle's next trip, and everyone else's) are planned around it
      // instead of driving into the same spot again.
      const nav = this.game.nav as any;
      if (nav.setDyn) nav.setDyn(200000 + v.id, v.pos.x + Math.sin(v.yaw) * (v.def.half[2] + 3), v.pos.z + Math.cos(v.yaw) * (v.def.half[2] + 3), v.yaw, v.def.half[0] + 2, 3.5, time + 120);
      this.blockedAt.push(Math.round(v.pos.x), Math.round(v.pos.z), Math.round(d));
      if (this.blockedAt.length > 60) this.blockedAt.splice(0, 3);
      man.lastTrip = `blocked ${d.toFixed(0)} m short of the drop point after ${(time - man.transitStart).toFixed(0)} s`;
      this.stats.partialHops += a.partialHops;
      man.setMode(VMode.DISMOUNT, time);
    }
  }

  /** Light armour facing AT: an enemy launcher within 120 m or heavy armour within 200 m. */
  private atThreatened(v: VehicleLike): boolean {
    for (let i = 0; i < v.seats.length; i++) {
      const o = v.seats[i], a = o && o.ai;
      if (!a || !a.target || !a.targetVisible) continue;
      const t = a.target, d = Math.hypot(t.pos.x - v.pos.x, t.pos.z - v.pos.z);
      if (t.kind === 'soldier' && t.launcher && d < 120) return true;
      if (t.kind === 'vehicle' && t.def.armor === 'heavy' && d < 200) return true;
    }
    return false;
  }

  private backOff(v: VehicleLike, a: AgentLike, tx: number, tz: number, dist: number): void {
    let dx = v.pos.x - tx, dz = v.pos.z - tz;
    const d = Math.hypot(dx, dz) || 1;
    if (d >= dist) return;
    dx /= d; dz /= d;
    this.drive(a, tx + dx * dist, tz + dz * dist);
    a.holdVehicle = false;
  }

  /** An AI soldier sits behind an anti-aircraft mount. */
  private aaManned(v: VehicleLike): boolean {
    for (let i = 0; i < v.def.mounts.length; i++) {
      if (!v.def.mounts[i].aa) continue;
      const o = v.seats[v.operatorSeat(i)];
      if (o && o.ai) return true;
    }
    return false;
  }

  private nearestSquadWithin(v: VehicleLike, r: number): SquadBlackboard | null {
    let best: SquadBlackboard | null = null, bd = r * r;
    for (let i = 0; i < this.squads.squads.length; i++) {
      const q = this.squads.squads[i];
      if (q.team !== v.team || q.kind !== SquadKind.INFANTRY || q.dismounted < 2) continue;
      const d = (q.cx - v.pos.x) ** 2 + (q.cz - v.pos.z) ** 2;
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  private nearestSquad(v: VehicleLike): SquadBlackboard | null {
    let best: SquadBlackboard | null = null, bd = 150 * 150;
    for (let i = 0; i < this.squads.squads.length; i++) {
      const q = this.squads.squads[i];
      if (q.team !== v.team || q.kind !== SquadKind.INFANTRY || q.dismounted < 2) continue;
      const d = (q.cx - v.pos.x) ** 2 + (q.cz - v.pos.z) ** 2;
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  /**
   * SUPPLY trucks (Milestone 3 doctrine).
   *  - OST (40 crates, unarmed): bulk hauler answering LOGISTICS_RESUPPLY_NEEDED from field locations — loads at an
   *    HQ Bay 2, routes on secure-rear roads (frontline penalty on its path search), offloads crate by crate at the
   *    location's Bay 2, returns to reload. Every run takes at least one escort (more with route risk / urgency).
   *  - CST (20 crates, Kord) and AT-CST (20 crates, Kornet): combat supply with the advancing squads / armour —
   *    answer squad ammunition requests at a rendezvous behind the requester, where the supplier tosses a 10-use
   *    crate off the tailgate; vehicles low on stock rendezvous beside them; empty, they reload at an HQ.
   */
  private ctlSupply(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const L = (this.game as any).logistics;
    const cls = truckClassOf(v.def.type);
    if (L && cls === TruckClass.OST) { this.ctlOst(v, man, a, time, L); return; }
    // Empty bed: back to an HQ to reload.
    if (L && L.crates(v) <= 0) {
      const hq = L.hqZone(v.team, v.pos.x, v.pos.z);
      if (hq) {
        this.drive(a, hq.bay2.x, hq.bay2.z); a.arriveR = 4;
        const there = Math.hypot(hq.bay2.x - v.pos.x, hq.bay2.z - v.pos.z) < 8;
        a.holdVehicle = there;
        if (there && Math.abs(v.speed) < 1) L.loadAt(v, hq);
        return;
      }
    }
    if (!man.msg || !this.radio.holds(man.msg, v.id, man.msgId)) {
      man.msg = this.take(v, man, RadioType.LOGISTICS_REQUEST, 450, time);
      if (man.msg) { man.msgId = man.msg.id; man.setMode(VMode.RESUPPLY, time); }
    }
    if (man.msg && man.mode === VMode.RESUPPLY) {
      const m = man.msg;
      // Rendezvous 20 m behind the requester, toward home.
      let dx = v.spawn.x - m.x, dz = v.spawn.z - m.z;
      const d = Math.hypot(dx, dz) || 1;
      this.drive(a, m.x + (dx / d) * 20, m.z + (dz / d) * 20);
      const there = Math.hypot(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 14;
      a.holdVehicle = there;
      // Halted at the rendezvous: the supplier tosses a crate off the tailgate for the squad.
      const near = Math.hypot(m.x - v.pos.x, m.z - v.pos.z) < 40;
      if ((there || near) && L && man.dropMsg !== m.id && Math.abs(v.speed) < 2.5 && L.truckDrop(v, `squad ${m.senderSquad} ammunition request`) >= 0) { man.dropMsg = m.id; this.stats.crateDrops++; }
      if (there && time - man.modeTime > 25) { this.radio.complete(m, 'crate dropped'); man.msg = null; man.setMode(VMode.HOLD, time); }
      return;
    }
    const f = man.objective;
    if (!f) { a.holdVehicle = true; return; }
    this.standoffPoint(v, f, STANDOFF[A.SUPPLY], P2);
    this.drive(a, P2[0], P2[1]);
    a.holdVehicle = Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) < 12;
  }

  /** OST bulk logistics run (see ctlSupply). */
  private ctlOst(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number, L: any): void {
    (v as any).logisticsRoute = true;
    const hq = L.hqZone(v.team, v.pos.x, v.pos.z);
    const goTo = (x: number, z: number, r: number): boolean => {
      this.drive(a, x, z); a.arriveR = 4;
      const there = Math.hypot(x - v.pos.x, z - v.pos.z) < r;
      a.holdVehicle = there;
      return there && Math.abs(v.speed) < 1;
    };
    if (man.logi === 0) {
      // Half-empty: reload before taking a run.
      if (L.crates(v) < (v as any).cratesMax * 0.5 && hq) { man.logi = 1; man.logiT = time; }
      else {
        const m = this.radio.claim(RadioType.LOGISTICS_RESUPPLY_NEEDED as any, v.team, v.id, v.pos.x, v.pos.z, 3200, time);
        if (m) {
          const loc = L.locationAt(m.x, m.z);
          const F = (this.game as any).ai?.frontline;
          const zoneAt = (x: number, z: number) => (F ? F.zoneAt(v.team, x, z) : 0);
          const risk = routeRisk(zoneAt, v.pos.x, v.pos.z, m.x, m.z);
          const D = this.delib.begin(v.id, time, hash01(v.id, 41), 0);
          D.propose(1, 1); D.next();
          // Q1 signal · Q2 still short · Q3 benefit vs route risk (urgent locations accept more) · Q4 a location ·
          // Q5 crates aboard.
          const r = D.check(true, loc && loc.current < loc.max, risk < 10 + m.priority ? 1 : 0.3, !!loc, L.crates(v) > 0);
          if (r === 0) {
            D.choose(1);
            man.msg = m; man.msgId = m.id; man.logi = 2; man.logiLoc = loc; man.logiT = time;
            m.status = 'OST en route';
            const want = escortsWanted(risk, m.priority);
            const got = this.assignEscorts(v, man, want, time);
            this.stats.ostRuns++;
            L.note(`OST claims ${loc.name} (${loc.current}/${loc.max}) resupply: route risk ${risk.toFixed(1)}, priority ${m.priority} → ${want} escort${want > 1 ? 's' : ''} wanted, ${got} assigned`);
          } else { D.none(); this.radio.release(m, `OST declined (${Q_NAMES[r]})`); this.stats.ostDeclined++; }
        } else if (hq) goTo(hq.bay2.x, hq.bay2.z, 8);
        else a.holdVehicle = true;
      }
      if (man.logi === 0) return;
    }
    if (man.logi === 1 || man.logi === 4) {
      if (!hq) { man.logi = 0; return; }
      if (goTo(hq.bay2.x, hq.bay2.z, 8)) {
        L.loadAt(v, hq);
        if (man.logi === 4) this.releaseEscorts(man, 'run complete');
        man.logi = 0;
      }
      return;
    }
    const loc = man.logiLoc, m = man.msg;
    if (!loc || (m && !this.radio.holds(m, v.id, man.msgId) && man.logi === 2)) { man.logi = 4; man.msg = null; return; }
    if (man.logi === 2) {
      if (m) this.radio.extend(m, time, 240, 'OST en route');
      // Hold for the escort to form up at the start (up to 20 s).
      if (time - man.logiT < 20 && man.escorts.length && !this.escortsClose(v, man)) { a.holdVehicle = true; return; }
      if (goTo(loc.bay2.x, loc.bay2.z, 9)) { man.logi = 3; man.logiT = time; L.note(`OST at ${loc.name} Bay 2: offloading`); }
      return;
    }
    if (man.logi === 3) {
      a.holdVehicle = true; a.speedCap = 0;
      if (m) this.radio.extend(m, time, 240, 'offloading');
      if (time - man.logiT >= 1) {
        man.logiT = time;
        const n = L.offloadStep(v, loc, 2);
        if (n === 0 || L.owner(loc) !== v.team) {
          if (m && this.radio.holds(m, v.id, man.msgId)) this.radio.complete(m, `${loc.delivered} crates delivered`);
          L.note(`OST offloaded at ${loc.name}: stock ${loc.current}/${loc.max}, ${L.crates(v)} crates left aboard`);
          man.msg = null; man.logi = 4; this.stats.ostDeliveries++;
        }
      }
    }
  }

  /**
   * Vehicle / recon lure (Milestone 3, baiting tier 2 — emergent, no bait state): a fast scout vehicle (BRDM-2,
   * Tigr-M, UAZ, scout car) that sees enemy armour beyond its frontal penetration weighs a slugfest (Q3 low: it
   * cannot hurt it) against luring it: harassing bursts while it reverses down the corridor behind it, where
   * friendly AT teams / ATGM vehicles or logged mines wait (Q4).
   */
  private lure(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
    const t = v.def.type, vv = v as any;
    if (t !== 'brdm' && t !== 'tigr' && t !== 'uaz' && t !== 'jeep') return false;
    if (vv.lureUntil > time) {
      this.drive(a, vv.lureX, vv.lureZ); a.arriveR = 8; a.speedCap = v.def.maxSpeed * 0.6;
      if (Math.hypot(vv.lureX - v.pos.x, vv.lureZ - v.pos.z) < 10) vv.lureUntil = 0;
      man.setMode(VMode.EGRESS, time);
      return true;
    }
    if (time < (vv.lureT || 0)) return false;
    vv.lureT = time + 3;
    let tank: VehicleLike | null = null;
    for (let i = 0; i < v.seats.length; i++) {
      const o = v.seats[i];
      const tg = o && o.ai ? o.ai.target : null;
      if (tg && tg.kind === 'vehicle' && tg.alive && !tg.isAircraft && tg.def.armor === 'heavy' && o!.ai!.targetVisible) { tank = tg; break; }
    }
    if (!tank) return false;
    let pen = false;
    for (const w of v.weapons) if (w && w.def.vsVehicle && w.def.vsVehicle.heavy > 0.3) pen = true;
    // The corridor behind: 160 m straight away from the tank.
    const dx = v.pos.x - tank.pos.x, dz = v.pos.z - tank.pos.z, d = Math.hypot(dx, dz) || 1;
    const bx = v.pos.x + (dx / d) * 160, bz = v.pos.z + (dz / d) * 160;
    let at = 0;
    for (const s of this.game.soldiers) if (s.alive && s.team === v.team && !s.vehicle && s.launcher && s.launcher.ammo + s.launcher.reserve > 0 && Math.hypot(s.pos.x - bx, s.pos.z - bz) < 200) at += 0.5;
    for (const o of this.game.vehicles.list) if (o !== v && o.alive && o.team === v.team && o.occupied && o.weapons.some((w: any) => w && w.def.vsVehicle && w.def.vsVehicle.heavy >= 0.6) && Math.hypot(o.pos.x - bx, o.pos.z - bz) < 250) at += 1;
    const FO = (this.game as any).fieldOps;
    let mines = 0;
    if (FO) for (let i = 0; i < FO.mineN; i++) if (FO.mteam[i] === v.team && Math.hypot(FO.mx[i] - (v.pos.x + bx) / 2, FO.mz[i] - (v.pos.z + bz) / 2) < 90) mines += 0.5;
    const A = lureAnswers(pen, Math.min(1, at), Math.min(1, mines), LURE);
    const D = this.delib.begin(v.id + 9000, time, hash01(v.id, 53), 1 - v.health / v.def.health);
    D.propose(0, A[0]); D.propose(1, A[1]);
    for (let op = D.next(); op >= 0; op = D.next()) {
      if (op === 0 && D.check(true, true, A[0], true, true) === 0) { D.choose(0); return false; }
      if (op === 1 && D.check(true, !pen, 1 - A[0], A[1], v.health > v.def.health * 0.2) === 0) {
        D.choose(1);
        vv.lureUntil = time + 22; vv.lureX = bx; vv.lureZ = bz;
        this.stats.lures++;
        (this.game as any).logistics?.note(`${v.def.label} spots ${tank.def.label} it cannot penetrate: harassing bursts and a reverse down the corridor onto ${at > 0 ? 'friendly AT' : ''}${at > 0 && mines > 0 ? ' and ' : ''}${mines > 0 ? 'logged mines' : ''} (slugfest Q3 ${A[0].toFixed(2)}, lure Q4 ${A[1].toFixed(2)})`);
        if (FO) FO.note(`lure: ${v.def.label} draws ${tank.def.label} toward ${at > 0 ? 'AT teams' : 'mines'} ${Math.hypot(bx - v.pos.x, bz - v.pos.z).toFixed(0)} m behind`);
        return true;
      }
    }
    D.none(); this.stats.lureDeclined++;
    return false;
  }

  /** Assigns up to n free combat vehicles (Tigr-M, BTR, BMP, BRDM) near a supply truck as its escort. */
  private assignEscorts(v: VehicleLike, man: VehicleManifest, n: number, time: number): number {
    const list = this.game.vehicles.list;
    this.releaseEscorts(man, 'new run');
    for (let k = 0; k < n; k++) {
      let best = -1, bd = 1200 * 1200;
      for (let i = 0; i < list.length; i++) {
        const e = list[i], em = this.manifests[i];
        if (e === v || !e.alive || e.team !== v.team || !e.seats[0] || e.isAircraft || em.escortOf >= 0 || em.digSquad >= 0 || em.servicing || em.rearming) continue;
        const ar = em.archetype;
        if (ar !== A.APC && ar !== A.IFV && ar !== A.LT) continue;
        if (this.passengersAboard(e, em) > 0 || em.mode === VMode.BOARDING || em.mode === VMode.TRANSIT || em.mode === VMode.DISMOUNT) continue;
        const tk = this.tasking[e.team];
        if (tk && tk.vehicleOpId(e.id) >= 0) continue;
        const d = (e.pos.x - v.pos.x) ** 2 + (e.pos.z - v.pos.z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) break;
      const em = this.manifests[best];
      em.escortOf = v.id; em.escortSlot = man.escorts.length; man.escorts.push(best);
      em.setMode(VMode.SUPPORT, time);
      this.stats.escortsAssigned++;
    }
    // No vehicle free: an infantry squad rides along on the truck's benches instead (escort by riflemen).
    if (!man.escorts.length) {
      const q = this.nearestSquad(v);
      if (q && q.vehicle < 0) { this.stats.escortSquads++; (this.game as any).logistics?.note(`OST escort: squad ${q.id} rides along (no escort vehicle free)`); return 1; }
    }
    return man.escorts.length;
  }

  /**
   * Ground vehicle net ESCORT_REQ: the nearest free armour (tank, heavy tank, IFV, APC, light tank) within 900 m —
   * crewed, empty of passengers, not in an operation or on another escort — joins the convoy vehicle for two
   * minutes. @returns its vehicle index, or -1 when no armour can go (an infantry squad answers instead)
   */
  answerEscort(team: number, convoy: number, time: number): number {
    const list = this.game.vehicles.list, t = list[convoy], tm = this.manifests[convoy];
    if (!t || !t.alive || !tm) return -1;
    let best = -1, bd = 900 * 900;
    for (let i = 0; i < list.length; i++) {
      const e = list[i], em = this.manifests[i];
      if (e === t || !e.alive || e.team !== team || !e.seats[0] || e.isAircraft || !em || em.escortOf >= 0 || em.digSquad >= 0 || em.servicing || em.rearming) continue;
      const ar = em.archetype;
      if (ar !== A.MBT && ar !== A.HT && ar !== A.IFV && ar !== A.APC && ar !== A.LT) continue;
      if (this.passengersAboard(e, em) > 0 || em.mode === VMode.BOARDING || em.mode === VMode.TRANSIT || em.mode === VMode.DISMOUNT) continue;
      const tk = this.tasking[e.team];
      if (tk && tk.vehicleOpId(e.id) >= 0) continue;
      const d = (e.pos.x - t.pos.x) ** 2 + (e.pos.z - t.pos.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) return -1;
    const em = this.manifests[best];
    em.escortOf = convoy; em.escortSlot = tm.escorts.length; em.escortUntil = time + 120; tm.escorts.push(best);
    em.setMode(VMode.SUPPORT, time);
    this.stats.escortsAssigned++; this.stats.armourEscorts++;
    return best;
  }

  private releaseEscorts(man: VehicleManifest, why: string): void {
    for (const i of man.escorts) { const em = this.manifests[i]; if (em) { em.escortOf = -1; em.setMode(VMode.PARKED, this.game.time); } }
    if (man.escorts.length) (this.game as any).logistics?.note(`OST escort released (${why})`);
    man.escorts.length = 0;
  }

  private escortsClose(v: VehicleLike, man: VehicleManifest): boolean {
    const list = this.game.vehicles.list;
    for (const i of man.escorts) { const e = list[i]; if (e.alive && Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z) > 60) return false; }
    return true;
  }

  /** Escort: lead 30 m ahead of the truck (first slot) or trail 25 m behind it, matching its speed. */
  private ctlEscort(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
    const t = this.game.vehicles.list[man.escortOf], tm = this.manifests[man.escortOf];
    if (!t || !t.alive || !tm || (tm.logi === 0 && man.escortUntil < time) || tm.escorts.indexOf(v.id) < 0) {
      if (tm) { const k = tm.escorts.indexOf(v.id); if (k >= 0) tm.escorts.splice(k, 1); }
      man.escortOf = -1; man.escortUntil = -1; return false;
    }
    const ahead = man.escortSlot === 0 ? 30 : -25 - 12 * (man.escortSlot - 1);
    const s = Math.sin(t.yaw), c = Math.cos(t.yaw);
    this.drive(a, t.pos.x + s * ahead, t.pos.z + c * ahead);
    a.arriveR = 8;
    a.speedCap = Math.max(6, Math.abs(t.speed) + 3);
    a.holdVehicle = Math.abs(t.speed) < 0.6 && Math.hypot(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 14;
    man.setMode(VMode.SUPPORT, time);
    return true;
  }

  /**
   * MLRS / MOBILE HOWITZER: indirect fire from the rear on radio fire
   * missions (or contested flags), danger-close checked; the MLRS fires a
   * salvo then shoots-and-scoots, the howitzer walks rounds in on spotter
   * feedback and displaces after two missions.
   */
  private ctlArtillery(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const mlrs = man.archetype === A.MLRS;
    const gunner = this.agentOfMount(v, 0);
    const w = v.weapons[0];
    if (man.mode === VMode.SCOOT) {
      this.drive(a, man.tx, man.tz);
      if (man.resumeFire && man.msg) this.radio.extend(man.msg, time, 90, 'battery repositioning');
      if (Math.hypot(man.tx - v.pos.x, man.tz - v.pos.z) < (man.resumeFire ? 6 : 10) || time - man.modeTime > 30) {
        // Repositioned for a clear launch path: straight back to the mission it was firing.
        if (man.resumeFire && man.msg && this.radio.holds(man.msg, v.id, man.msgId)) { man.resumeFire = false; man.setMode(VMode.FIRE, time); man.fireTurnT = 0; }
        else { man.resumeFire = false; man.setMode(VMode.HOLD, time); }
      }
      return;
    }
    // Keep well back from the front.
    const f = man.objective;
    const df = f ? Math.hypot(f.x - v.pos.x, f.z - v.pos.z) : 0;
    if (f && df < 330 && man.mode !== VMode.FIRE) {
      // Back as far as there is ground to stand on that leads there. With the front close to its own base the full
      // distance lay behind the base wall: no way to it, and the battery ground against the garages for minutes. No
      // such point: it fights from where it is.
      const N = this.game.nav as any, own = N.nearestFree(v.pos.x, v.pos.z, true, 6);
      // (a move of less than 80 m gains a gun nothing)
      for (let d = STANDOFF[man.archetype]; d > df + 80; d -= 40) {
        this.standoffPoint(v, f, d, P2);
        const c = N.nearestFree(P2[0], P2[1], true, 2);
        if (c < 0 || (own >= 0 && N.land[c] !== N.land[own])) continue;
        this.drive(a, P2[0], P2[1]);
        return;
      }
    }
    // On the big map the front is often beyond the battery's reach from its park: displace forward to a
    // firing position ~55 % of range back from the front (never closer than 380 m), then wait for missions.
    if (f && df > w.def.range * 0.8 && man.mode !== VMode.FIRE && !(man.msg && this.radio.holds(man.msg, v.id, man.msgId))) {
      const back = Math.max(380, w.def.range * 0.55);
      const dx = v.pos.x - f.x, dz = v.pos.z - f.z, d = Math.hypot(dx, dz) || 1;
      let px = f.x + (dx / d) * back, pz = f.z + (dz / d) * back;
      if (this.game.nav.blocked(px, pz, true)) { px = f.x + (dx / d) * (back + 60); pz = f.z + (dz / d) * (back + 60); }
      man.fireWhy = `displacing forward: the front is ${df.toFixed(0)} m away, beyond reach`;
      this.drive(a, px, pz);
      return;
    }
    a.holdVehicle = true;
    // Launchers with limited traverse (the MLRS: ±46° either side of the cab) and a minimum elevation can only
    // engage what lies in front of the hull and beyond a minimum range: missions are taken only where they can
    // be fired, and the vehicle turns to bring the launcher to bear before it can fire.
    const m0 = v.def.mounts[0] as any;
    const limited = m0 && m0.yawMin !== undefined;
    const g0 = w.def.gravity || 9.81, sp = w.def.speed || 100;
    const minR = m0 && m0.pitchMin > 0 ? (sp * sp * Math.sin(2 * m0.pitchMin)) / g0 + 15 : 0;
    if ((!man.msg || !this.radio.holds(man.msg, v.id, man.msgId)) && time > man.waitUntil) {
      if (!gunner) man.fireWhy = 'no gunner or driver to operate the launcher';
      else if (w.ammo <= 0 && w.reloading) man.fireWhy = 'reloading';
      else {
        man.msg = this.take(v, man, RadioType.FIRE_MISSION, w.def.range * 0.95, time, minR);
        if (man.msg) {
          man.msgId = man.msg.id; man.missionShots = 0; man.setMode(VMode.FIRE, time); man.fireTurnT = 0;
          // Milestone 5: range-scaled CEP, tightened 60 % when a friendly observer has eyes on the target zone.
          const IF = (this.game as any).indirect, rng = Math.hypot(man.msg.x - v.pos.x, man.msg.z - v.pos.z);
          man.spotted = IF ? IF.spotted(v.team, man.msg.x, man.msg.z) : false; man.spotAt = time;
          man.missionErr = cepFor(w.def, rng, man.spotted, man.msg.lased);
        }
        else {
          man.fireWhy = minR > 0 ? `no fire mission open between ${minR.toFixed(0)} and ${(w.def.range * 0.95).toFixed(0)} m` : 'no fire mission open in range';
          // Nobody is asking: the battery's own fire direction picks a target off the side's observations.
          this.selfTaskFires(v, man, time, minR, w.def.range * 0.95);
        }
      }
    }
    if (!man.msg || man.mode !== VMode.FIRE || !gunner) {
      // Ready for the next mission: face the front (a launcher that faces away cannot fire at all).
      const f = man.objective;
      if (limited && f) { const brg = Math.atan2(f.x - v.pos.x, f.z - v.pos.z); if (Math.abs(wrapPi(brg - v.yaw)) > 0.6) a.faceYaw = brg; }
      return;
    }
    const m = man.msg;
    if (limited) {
      const brg = Math.atan2(m.x - v.pos.x, m.z - v.pos.z), rel = wrapPi(brg - v.yaw);
      if (Math.abs(rel) > m0.yawMax - 0.08) {
        a.faceYaw = brg;
        if (man.fireTurnT === 0) { man.fireTurnT = time; this.stats.fireTurns++; }
        man.fireWhy = `turning to bring the launcher to bear (${Math.round(Math.abs(rel) * 57)}° off, traverse ±${Math.round(m0.yawMax * 57)}°)`;
        this.radio.extend(m, time, 90, 'battery turning to bear');
        // Could not turn within 40 s (boxed in): hand the mission back for another battery.
        if (time - man.fireTurnT > 40) { this.stats.fireTurnFails++; this.radio.release(m, 'launcher could not be brought to bear'); man.msg = null; man.setMode(VMode.HOLD, time); gunner.artyUntil = 0; man.waitUntil = time + 6; man.fireWhy = 'could not turn to bear; mission handed back'; }
        return;
      }
    }
    // Is the launch path clear? Rockets leave the rails low and climb: a building, a tree line or a rise right in
    // front of the launcher would take the salvo. Checked along the launcher's current elevation; blocked for more
    // than a moment, the crew moves to open ground nearby with a clear line toward the target and fires from there.
    {
      // (only once the launcher has had time to elevate onto the mission)
      const obs = time - man.modeTime > 4 ? this.launchObstructed(v, m.x, m.z) : 0;
      if (obs) {
        man.fireBlockT = man.fireBlockT || time;
        man.fireWhy = `launch path blocked ${obs.toFixed(0)} m out`;
        if (time - man.fireBlockT > 1.2) {
          if (this.clearFiringSpot(v, m.x, m.z, P2)) {
            man.tx = P2[0]; man.tz = P2[1]; man.fireBlockT = 0; this.stats.fireRepositions++;
            man.fireWhy = 'moving to a firing spot with a clear launch path';
            this.radio.extend(m, time, 90, 'battery repositioning');
            gunner.artyUntil = 0;
            man.setMode(VMode.SCOOT, time); man.resumeFire = true;
            return;
          }
        }
        gunner.artyUntil = 0;
        this.radio.extend(m, time, 90, 'battery clearing its launch path');
        return;
      }
      man.fireBlockT = 0;
    }
    man.fireWhy = 'firing';
    this.radio.extend(m, time, 90, 'battery firing');
    // Danger close: abort if friendlies are inside the beaten zone.
    const radius = (w.def.radius || 10) * DANGER_CLOSE_MUL;
    // Danger close: friendlies (usually the squad that called it) are inside the beaten zone. Walk the aim point
    // beyond the enemy, away from them (up to 40 m); only if that is still unsafe is the mission turned down.
    let ax = m.x, az = m.z;
    // Heavy rockets carry their own (larger) friendly safety buffer.
    const safe = Math.max(radius + man.missionErr, (w.def as any).dangerClose || 0);
    // Fortification mask (Milestone 3): never onto our own trenches, supply crates or occupied buildings.
    const FOm = (this.game as any).fieldOps;
    if (FOm && FOm.masked(v.team, ax, az, radius)) { FOm.stats.masked++; this.friendlyMaskT = time; }
    // Q2 override (Milestone 5): a last stand — the calling squad is being overrun (3:1 or worse within 60 m of the aim
    // point) — takes the rounds danger close rather than be overrun.
    const lastStand = m.priority >= 2 && this.enemiesNear(v.team, ax, az, 60) >= 3 * Math.max(1, this.friendliesNear(v.team, ax, az, 60));
    if (lastStand && this.friendliesNear(v.team, ax, az, safe) > 0) { const IF = (this.game as any).indirect; if (IF) IF.stats.dangerCloseOverrides++; }
    if (!lastStand && (this.friendliesNear(v.team, ax, az, safe) > 0 || (FOm && FOm.masked(v.team, ax, az, radius)))) {
      let fx = 0, fz = 0, n = 0;
      const k = this.grid.queryRadius(ax, az, safe + 30, IDS, 0, this.S);
      for (let i = 0; i < k; i++) { const s = this.game.soldiers[IDS[i]]; if (s.alive && s.team === v.team) { fx += s.pos.x; fz += s.pos.z; n++; } }
      if (n) {
        fx /= n; fz /= n;
        let dx = ax - fx, dz = az - fz; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
        for (let shift = 10; shift <= 40; shift += 10) {
          if (this.friendliesNear(v.team, m.x + dx * shift, m.z + dz * shift, safe) === 0 && !(FOm && FOm.masked(v.team, m.x + dx * shift, m.z + dz * shift, radius))) { ax = m.x + dx * shift; az = m.z + dz * shift; this.stats.fireShifted++; break; }
        }
      }
      if (ax === m.x && az === m.z) {
        this.stats.fireAborts++; man.fireWhy = 'turned down: friendlies inside the beaten zone';
        // Turned down: friendlies too close to the target. The ticket lapses so the requester knows it was not fired.
        this.radio.callOff(m, 'friendlies inside the beaten zone', time); man.msg = null; man.setMode(VMode.HOLD, time); gunner.artyUntil = 0; man.waitUntil = time + 4; return;
      }
    }
    // Spotter feedback narrows the spread on each salvo while the request keeps being refreshed.
    const shots = w.shot;
    if (shots !== man.shotsAtMove) {
      man.shotsAtMove = shots; man.missionShots++;
      // Walking the rounds in needs someone watching the fall of shot (the requester refreshing, or an observer).
      if (time - man.spotAt > 6) { const IF = (this.game as any).indirect; man.spotted = IF ? IF.spotted(v.team, m.x, m.z) : false; man.spotAt = time; }
      if (!mlrs && ((time - m.time < 6 && m.expires - time > 20) || man.spotted)) man.missionErr = Math.max(4, man.missionErr * 0.65);
    }
    const ang = hash01(m.id, man.missionShots) * Math.PI * 2, r = man.missionErr * hash01(man.missionShots, m.id);
    gunner.artyX = ax + Math.cos(ang) * r; gunner.artyZ = az + Math.sin(ang) * r; gunner.artyY = this.game.map.terrain.height(ax, az);
    gunner.artyUntil = time + 1;
    gunner.artySpread = man.missionErr;
    this.radio.addDangerZone(v.team, ax, az, radius, time + 14, time);
    const done = mlrs ? man.missionShots >= 12 || (w.ammo <= 0 && w.reloading) : man.missionShots >= 6;
    if (done) {
      this.radio.complete(m, `fire mission fired (${man.missionShots} rounds)`); man.msg = null; gunner.artyUntil = 0; man.missions++;
      if (man.missions % (mlrs ? 2 : 3) === 0) {
        // Displace to dodge counter-battery fire.
        const id = v.driver ? v.driver.id : 0;
        const away = Math.atan2(v.pos.x - m.x, v.pos.z - m.z) + (rand(this.st.rng, id) - 0.5) * 1.6;
        const dist = 90 + rand(this.st.rng, id) * 40;
        man.tx = v.pos.x + Math.sin(away) * dist; man.tz = v.pos.z + Math.cos(away) * dist;
        if (!this.game.map.terrain.inBounds(man.tx, man.tz, 40)) { man.tx = v.pos.x - Math.sin(away) * dist; man.tz = v.pos.z - Math.cos(away) * dist; }
        man.setMode(VMode.SCOOT, time);
      } else man.setMode(VMode.HOLD, time);
    }
  }

  /**
   * Distance to the first obstacle on a launcher's path toward (tx, tz) at its current elevation (rails / tubes), or 0
   * when the first 90 m are clear. Three rays: along the launch line and slightly either side of it.
   */
  private launchObstructed(v: VehicleLike, tx: number, tz: number): number {
    const P = (this.game as any).physics;
    if (!P || !P.obstacleAlong) return 0;
    const m0 = v.def.mounts[0] as any, yaw = Math.atan2(tx - v.pos.x, tz - v.pos.z);
    const vv = v as any, pitch = Math.max(0.12, vv.mountPitch ? vv.mountPitch[0] : 0);
    const h = m0 && m0.pos ? m0.pos[1] - (v.def as any).ride + 0.4 : 1.8;
    const ox = v.pos.x + Math.sin(v.yaw) * (m0 && m0.pos ? m0.pos[2] : 0), oz = v.pos.z + Math.cos(v.yaw) * (m0 && m0.pos ? m0.pos[2] : 0), oy = v.pos.y + h;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    for (const off of [0, -0.06, 0.06]) {
      const dx = Math.sin(yaw + off) * cp, dz = Math.cos(yaw + off) * cp;
      const d = P.obstacleAlong(ox, oy, oz, dx, sp, dz, 90, (v as any).body);
      if (d < 89) return d;
    }
    return 0;
  }

  /** Open ground 25–60 m away with a clear launch path toward (tx, tz) (and drivable). */
  private clearFiringSpot(v: VehicleLike, tx: number, tz: number, out: Float32Array): boolean {
    const P = (this.game as any).physics, nav = this.game.nav, T = this.game.map.terrain;
    if (!P || !P.obstacleAlong) return false;
    const yaw = Math.atan2(tx - v.pos.x, tz - v.pos.z);
    const pitch = Math.max(0.12, (v as any).mountPitch ? (v as any).mountPitch[0] : 0.3);
    for (let ring = 25; ring <= 60; ring += 17) {
      for (let k = 0; k < 10; k++) {
        const a = yaw + Math.PI + (k - 4.5) * 0.55;
        const x = v.pos.x + Math.sin(a) * ring, z = v.pos.z + Math.cos(a) * ring;
        if (nav.blocked(x, z, true) || !T.inBounds(x, z, 30)) continue;
        const oy = T.height(x, z) + 2.6, yw = Math.atan2(tx - x, tz - z);
        if (P.obstacleAlong(x, oy, z, Math.sin(yw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yw) * Math.cos(pitch), 90) >= 89) { out[0] = x; out[1] = z; return true; }
      }
    }
    return false;
  }

  /**
   * MOBILE SAM: radar emission discipline (short bursts, lit on air-threat
   * reports), prefers jets and high gunships (perception priorities), and
   * displaces with the radar dark after firing.
   */
  private ctlSAM(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const id = v.driver ? v.driver.id : 0;
    if (man.mode === VMode.SCOOT) {
      man.radarOn = false;
      this.drive(a, man.tx, man.tz);
      if (Math.hypot(man.tx - v.pos.x, man.tz - v.pos.z) < 10 || time - man.modeTime > 25) man.setMode(VMode.HOLD, time);
    } else {
      if (time > man.radarUntil && time > man.radarToggleAt) {
        man.radarOn = !man.radarOn;
        man.radarToggleAt = time + (man.radarOn ? 6 : 10) + rand(this.st.rng, id) * 4;
      }
      if (time < man.radarUntil) man.radarOn = true;
      // Command guidance: the radar stays lit while its missiles fly.
      if ((v as any)._guiding > time) man.radarOn = true;
      // Anti-radiation missile inbound: a crew that hears the launch call (about half do) shuts the radar down and
      // displaces — dropping its own missiles in flight; one that does not keeps radiating and takes the hit.
      const ai = (v as any)._armInbound || 0, sm = man as any;
      if (ai > time && sm.armSeen !== ai) {
        sm.armSeen = ai;
        if (rand(this.st.rng, id) < 0.5 + 0.15 * (man.radarOn ? 0 : 1)) {
          man.radarOn = false; man.radarUntil = 0; man.radarToggleAt = time + 14; (v as any)._guiding = 0;
          const ang = rand(this.st.rng, id) * Math.PI * 2;
          man.tx = v.pos.x + Math.cos(ang) * 90; man.tz = v.pos.z + Math.sin(ang) * 90;
          if (!this.game.map.terrain.inBounds(man.tx, man.tz, 40)) { man.tx = v.pos.x - Math.cos(ang) * 90; man.tz = v.pos.z - Math.sin(ang) * 90; }
          man.setMode(VMode.SCOOT, time); this.stats.armDark++;
          v.radarOn = false; return;
        }
      }
      const f = man.objective;
      if (f) { this.standoffPoint(v, f, STANDOFF[A.SAM], P2); this.drive(a, P2[0], P2[1]); a.holdVehicle = Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) < 12; }
      else a.holdVehicle = true;
      const sam = v.weapons.length > 1 ? v.weapons[1].shot : 0;
      if (sam - man.shotsAtMove >= 2) {
        man.shotsAtMove = sam;
        const ang = rand(this.st.rng, id) * Math.PI * 2;
        man.tx = v.pos.x + Math.cos(ang) * 80; man.tz = v.pos.z + Math.sin(ang) * 80;
        if (!this.game.map.terrain.inBounds(man.tx, man.tz, 40)) { man.tx = v.pos.x - Math.cos(ang) * 80; man.tz = v.pos.z - Math.sin(ang) * 80; }
        man.setMode(VMode.SCOOT, time);
      }
    }
    v.radarOn = man.radarOn;
  }

  /**
   * SPAAG: SHORAD / convoy escort. Rides in convoys as the air umbrella,
   * otherwise shadows the nearest friendly armour; perception priorities
   * favour low helicopters and strafing jets and fall back to ground targets.
   */
  private ctlSPAAG(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    v.radarOn = true;
    if (this.squads.convoyOf[v.id] >= 0) return;
    const list = this.game.vehicles.list;
    let best: VehicleLike | null = null, bd = 220 * 220;
    for (let i = 0; i < list.length; i++) {
      const o = list[i], arch = this.manifests[i].archetype;
      if (o === v || !o.alive || !o.occupied || o.team !== v.team || (arch !== A.MBT && arch !== A.HT && arch !== A.IFV)) continue;
      const d = (o.pos.x - v.pos.x) ** 2 + (o.pos.z - v.pos.z) ** 2;
      if (d < bd) { bd = d; best = o; }
    }
    if (best) {
      const h = best.yaw;
      this.drive(a, best.pos.x - Math.sin(h) * 25, best.pos.z - Math.cos(h) * 25);
      a.holdVehicle = Math.hypot(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 10;
      man.setMode(VMode.SUPPORT, time);
      return;
    }
    man.setMode(VMode.OVERWATCH, time);
    const f = man.objective;
    if (!f) { a.holdVehicle = true; return; }
    this.standoffPoint(v, f, STANDOFF[A.SPAAG], P2);
    this.drive(a, P2[0], P2[1]);
    a.holdVehicle = Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) < 12;
    void time;
  }

  /**
   * ATTACK HELICOPTER: nap-of-the-earth hunter-killer. Hides low behind a
   * terrain mask, pops up to fire on CAS-designated (or visible) armour, drops
   * back down; flares and descends when a missile is launched at it.
   */
  private ctlAttackHeli(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const crit = v.health / v.def.health < 0.3;
    a.heliLand = false;
    if (crit) {
      // Too damaged to stay: any accepted strike goes back to the pool for another aircraft.
      if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.release(man.msg, 'gunship damaged, returning to base');
      man.msg = null;
      a.heliLand = true; this.drive(a, v.spawn.x, v.spawn.z); a.heliTransit = true; return;
    }
    // Escort duty for a helicopter convoy: hold station 120 m off the lead transport (its guns still engage).
    if (man.escortHeli >= 0 && !(man.msg && this.radio.holds(man.msg, v.id, man.msgId))) {
      const t = this.game.vehicles.list[man.escortHeli];
      a.heliAlt = 35; a.heliTransit = true;
      this.drive(a, t.pos.x + Math.cos(t.yaw) * 120, t.pos.z - Math.sin(t.yaw) * 120);
      return;
    }
    if (!man.msg || !this.radio.holds(man.msg, v.id, man.msgId)) {
      man.msg = this.take(v, man, RadioType.CAS_REQUEST, 1150, time);
      if (man.msg) { man.msgId = man.msg.id; man.hasPoint = false; man.casFired = 0; man.casPasses = 0; man.casShots = this.shotsFired(v); }
    }
    let tx: number, tz: number, ty: number;
    if (man.msg) {
      const m = man.msg;
      tx = m.x; tz = m.z; ty = m.y;
      if (m.targetIdx >= 0 && v.seats[0]) this.engine.cue(v.seats[0].id, m.targetIdx, tx, ty, tz);
      // Executed: the target is destroyed, or two attack passes were flown with weapons fired into the area,
      // or four pop-ups found nothing to shoot at the mark (reported as such).
      if (m.targetIdx >= 0 && !this.engine.entity(m.targetIdx).alive) { this.radio.complete(m, 'target destroyed'); man.msg = null; }
      else if (man.casFired >= 2) { this.radio.complete(m, 'attack passes flown on the target area'); man.msg = null; }
      else if (man.casPasses >= 4) { this.radio.complete(m, 'searched the mark: no target found'); man.msg = null; }
      else if (!this.radio.extend(m, time, 150, man.mode === VMode.POPUP ? 'gunship attacking' : man.mode === VMode.HIDE ? 'gunship in position' : 'gunship en route')) {
        // Could not finish within the time cap: hand it back with the reason rather than hold it forever.
        this.radio.release(m, 'gunship could not finish in time'); man.msg = null; man.evadeUntil = time + 20;
      }
    }
    if (man.msg) {
      tx = man.msg.x; tz = man.msg.z; ty = man.msg.y;
    } else if (man.objective) {
      tx = man.objective.x; tz = man.objective.z; ty = man.objective.y;
      // No strike to fly and our troops are contesting the objective: a low, fast fly-by (20–30 m) over it now
      // and then (shock and suppression on the defenders, see flybyShock), from the hide and back.
      const o = man.objective;
      if (o.owner !== v.team && o.contestedBy === v.team && v.health > v.def.health * 0.6 && time - (man.flybyT || 0) > 50) {
        man.flybyT = time; man.flybyUntil = time + 14; this.stats.flybys++;
      }
      if (time < (man.flybyUntil || 0)) {
        const dx = tx - man.hideX, dz = tz - man.hideZ, d = Math.hypot(dx, dz) || 1;
        a.heliAlt = 24; a.heliTransit = true;
        this.drive(a, tx + (dx / d) * 160, tz + (dz / d) * 160);
        return;
      }
    }
    else { a.heliAlt = 30; this.drive(a, v.spawn.x, v.spawn.z); return; }
    if (!man.hasPoint || time - man.modeTime > 30 || Math.hypot(man.tx - tx, man.tz - tz) > 60) {
      this.pickHide(v, man, tx, ty, tz, time);
      man.tx = tx; man.tz = tz; man.hasPoint = true;
      man.setMode(VMode.TRANSIT, time);
    }
    const evading = time < man.evadeUntil;
    switch (man.mode) {
      case VMode.TRANSIT:
        // Nap-of-the-earth ingress (15–35 m AGL).
        a.heliAlt = 25; a.heliTransit = true;
        this.drive(a, man.hideX, man.hideZ);
        if (Math.hypot(man.hideX - v.pos.x, man.hideZ - v.pos.z) < 25) man.setMode(VMode.HIDE, time);
        break;
      case VMode.HIDE:
        a.heliAlt = 15; a.heliTransit = true;
        this.drive(a, man.hideX, man.hideZ);
        if (time - man.modeTime > 5 && !evading) man.setMode(VMode.POPUP, time);
        break;
      case VMode.POPUP:
        // Pop up (60–90 m), point at the target area and let the gunner / pilot fire (rocket passes dive from here).
        a.heliAlt = 70; a.heliTransit = true;
        this.drive(a, man.hideX + (tx - man.hideX) * 0.08, man.hideZ + (tz - man.hideZ) * 0.08);
        if (time - man.modeTime > 7 || evading) {
          man.setMode(VMode.HIDE, time); man.passes++;
          if (man.msg) { man.casPasses++; const sh = this.shotsFired(v); if (sh > man.casShots) man.casFired++; man.casShots = sh; }
          if (man.passes % 3 === 0) this.pickHide(v, man, tx, ty, tz, time);
        }
        break;
      default: man.setMode(VMode.TRANSIT, time);
    }
    if (evading) a.heliAlt = 8;
  }

  /** Hide position 220–300 m from the target with terrain masking (≤ 2 raycasts). */
  private pickHide(v: VehicleLike, man: VehicleManifest, tx: number, ty: number, tz: number, time: number): void {
    const terrain = this.game.map.terrain;
    const base = Math.atan2(v.pos.x - tx, v.pos.z - tz);
    let bestX = tx + Math.sin(base) * 260, bestZ = tz + Math.cos(base) * 260, found = false;
    for (let k = 0; k < 4 && !found; k++) {
      const ang = base + (k - 1.5) * 0.45 + (hash01(v.id, (time | 0) + k) - 0.5) * 0.2, r = 220 + k * 25;
      const x = tx + Math.sin(ang) * r, z = tz + Math.cos(ang) * r;
      if (!terrain.inBounds(x, z, 20)) continue;
      if (k < 2) {
        const masked = !this.game.physics.losClear(tx, ty + 2, tz, x, Math.max(terrain.height(x, z), 0) + 12, z);
        if (masked) { bestX = x; bestZ = z; found = true; }
      } else if (!found) { bestX = x; bestZ = z; }
    }
    man.hideX = bestX; man.hideZ = bestZ;
  }

  /**
   * TRANSPORT HELICOPTER: air assault. Loads a squad at the pad (or answers
   * an extraction request), flies a low ingress corridor offset from known
   * air defences, pops flares on approach, lands at a safe LZ, unloads and
   * extracts immediately back to the pad.
   */
  private ctlTransportHeli(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    // On its way to a squad that asked to be pulled out, or taking it aboard: say so. The claim was never renewed, so any
    // pick-up over 50 s was taken for a crew gone silent and the squad was told nobody was coming, with the helicopter there.
    if (man.msg && man.msg.type === RadioType.EXTRACT_REQUEST && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.extend(man.msg, time, 240, man.mode === VMode.EGRESS ? 'helicopter inbound' : 'helicopter picking them up');
    const aboard = this.passengersAboard(v, man) + this.carriedGunners(v, man);
    a.heliLand = false; a.heliHover = false;
    if (man.mode !== VMode.ROPE && man.mode !== VMode.HOIST) v.ropes = false;
    // (rotors back on for any job: the stand-by flag was only ever cleared in the parked branch, so one tasked straight
    // from the pad to a pick-up sat there at full collective with its rotors stopped)
    if (man.mode !== VMode.PARKED && (v as any).idleStandby) (v as any).idleStandby = false;
    switch (man.mode) {
      case VMode.PARKED: case VMode.BOARDING: {
        if (man.mode === VMode.BOARDING) v.holdDoors();
        a.heliLand = true; this.drive(a, v.pos.x, v.pos.z);
        // AirInsertionBlackboard: no take-off until every living soldier on the manifest is aboard, or 12 s after
        // the first of them got in (the boarding window caps the whole wait).
        if (man.mode === VMode.BOARDING && aboard > 0 && man.boardFirstT <= 0) man.boardFirstT = time;
        if (man.mode !== VMode.BOARDING) man.boardFirstT = 0;
        // (12 s was shorter than the walk of men already in sight of it: those within 150 m are waited for)
        // (a special forces team goes whole, so its helicopter gives the last ones twice as long)
        const team = man.insertSquad >= 0 && !!(this.squads.squads[man.insertSquad] as any).sfName;
        const ready = man.reserved > 0 && aboard > 0 && (this.pendingPassengerTickets(man) === 0 || (!team && time - man.boardFirstT > 12 && this.pendingFar(v, man, 150)) || time - man.boardFirstT > (team ? 90 : 45));
        const gate = man.mode === VMode.BOARDING && (ready || time > man.waitUntil) ? this.loadGate(v, man, aboard, time) : 0;
        if (gate === 2 && man.insertSquad >= 0) { this.cancelInsertion(v.id, man.insertSquad); return; }
        if (gate === 0 && man.mode === VMode.BOARDING && (ready || time > man.waitUntil) && (aboard === 0 || (this.preflight(v, man, time) && this.rollCall(v, man, time)))) {
          man.boardFirstT = 0; man.waved = false; man.roll = null;
          for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) this.releaseTicket(man.ticket[i]);
          if (aboard > 0) {
            const q = man.squadId >= 0 ? this.squads.squads[man.squadId] : null;
            const f = q && q.objective ? q.objective : man.objective;
            if (man.insertSquad >= 0) { man.dismountX = man.dropX; man.dismountZ = man.dropZ; }
            else if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) {
              // Extraction pick-up done: fly them home.
              this.radio.complete(man.msg); man.msg = null;
              this.homeLz(v, P2);
              man.dismountX = P2[0]; man.dismountZ = P2[1];
            } else if (f) this.computeDismount(v, man, f.x, f.z, 70, time);
            man.setMode(VMode.TRANSIT, time);
          } else {
            // Nobody came: the request goes back on the net for someone else, and a helicopter out in the field flies home.
            if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.release(man.msg, 'squad never made it aboard');
            man.msg = null; man.squadId = -1; man.insertSquad = -1; man.fieldPickup = false; man.idleSince = time;
            const na = (this.game as any).navalAir, home = (v as any).navShip && na ? na.onOwnDeck(v) : Math.hypot(v.pos.x - v.spawn.x, v.pos.z - v.spawn.z) < 60;
            man.setMode(home ? VMode.PARKED : VMode.RETURN, time);
          }
        }
        if (man.mode === VMode.PARKED && man.insertSquad < 0 && time - man.idleSince > 20) {
          man.msg = this.take(v, man, RadioType.EXTRACT_REQUEST, 1800, time);
          if (man.msg) {
            // (a checked landing zone within the men's reach, not the very spot they stand on: that can be the foot of a cliff)
            this.heliLz(man.msg.x, man.msg.z, P2);
            man.msgId = man.msg.id; man.dismountX = P2[0]; man.dismountZ = P2[1]; man.lzTries = 0; man.lzBad.length = 0; man.setMode(VMode.EGRESS, time);
          }
          else if (this.takeHoverSupply(v, man, time)) man.setMode(VMode.HOVER_SUPPLY, time);
          else if (this.takeTruckSupply(v, man, time)) man.setMode(VMode.HOVER_SUPPLY, time);
        }
        // IDLE_STANDBY: parked with nothing to do for 25 s — rotors off on the pad (spinning up again takes time).
        const standby = man.mode === VMode.PARKED && man.insertSquad < 0 && time - man.idleSince > 25;
        if (standby && !(v as any).idleStandby) this.stats.idleStandby++;
        (v as any).idleStandby = standby;
        return;
      }
      case VMode.EGRESS: {
        // Flying out to an extraction LZ (the squad waiting there marks it).
        a.heliAlt = 25; a.heliTransit = true;
        this.drive(a, man.dismountX, man.dismountZ);
        if (!man.lzMarked && Math.hypot(man.dismountX - v.pos.x, man.dismountZ - v.pos.z) < 320) { man.lzMarked = true; this.markLz(man.dismountX, man.dismountZ, time); }
        // The squad it answers was picked up by somebody else meanwhile: home again.
        if (man.msg && !man.fieldPickup && man.msg.senderSquad >= 0) {
          const q = this.squads.squads[man.msg.senderSquad];
          if (q.kind === SquadKind.INFANTRY && this.beingCarried(q)) { if (this.radio.holds(man.msg, v.id, man.msgId)) this.radio.callOff(man.msg, 'already picked up', time); man.msg = null; man.setMode(VMode.RETURN, time); return; }
          // They have moved on since they called: down where they are now, not where they were.
          if (q.alive > 0 && q.dismounted > 0 && Math.hypot(q.cx - man.msg.x, q.cz - man.msg.z) > 120) {
            man.msg.x = q.cx; man.msg.z = q.cz; this.heliLz(q.cx, q.cz, P2, man.lzBad); man.dismountX = P2[0]; man.dismountZ = P2[1]; man.lzMarked = false;
          }
        }
        if (Math.hypot(man.dismountX - v.pos.x, man.dismountZ - v.pos.z) < 40) { man.setMode(VMode.LAND, time); man.tx = 1; man.bestD = 1e9; man.bestAt = time; }
        return;
      }
      case VMode.TRANSIT: {
        const para = man.insertSquad >= 0 && man.insertMethod === Insert.PARA;
        // Paradrops cross the zone high and fast; everything else comes in low — and with enemy air defence known
        // along the route, nap of the earth (12–25 m AGL, terrain-following).
        const noe = !para && this.aaAlong(v, man.dismountX, man.dismountZ, time);
        if (noe && man.noeT !== man.modeTime) { man.noeT = man.modeTime; this.stats.noe++; }
        a.heliAlt = para ? 115 : noe ? 16 : 25; a.heliTransit = true;
        this.corridor(v, man.dismountX, man.dismountZ, P2);
        const d = Math.hypot(man.dismountX - v.pos.x, man.dismountZ - v.pos.z);
        // Helicopter convoy: a follower keeps a staggered slot 80–120 m behind its leader until the run-in.
        const lead = man.convoyLead >= 0 ? this.game.vehicles.list[man.convoyLead] : null;
        if (lead && lead.alive && d > 350) {
          const ly = lead.yaw, side = (v.id & 1) ? 1 : -1;
          this.drive(a, lead.pos.x - Math.sin(ly) * 95 + Math.cos(ly) * 55 * side, lead.pos.z - Math.cos(ly) * 95 - Math.sin(ly) * 55 * side);
        } else {
          // (special forces: the way planned round what their side knows of)
          if (man.way && man.wayX === man.dismountX && man.wayZ === man.dismountZ) along(man.way, v.pos.x, v.pos.z, 220, P2); else man.way = null;
          this.drive(a, P2[0], P2[1]);
        }
        if (d < 300 && d > 120) this.flares(v, time);
        // Hot LZ (purpose gate, Q3): the zone has filled with enemies, or we are taking fire on the approach:
        // wave off once to a secondary LZ 150–250 m away on the side away from the threat.
        if (!para && d < 450 && d > 60 && !man.waved) {
          const hot = this.contactsNear(v.team, man.dismountX, man.dismountZ, 80, time);
          if (hot >= 3 || man.damageRate > v.def.health * 0.05 || this.crewThreat(v, T2) >= 2.5) {
            man.waved = true;
            // (special forces: their operation picks the other landing zone, special-ops.js riding; this one lies by the nearest flag, and the
            // way to it led over the target)
            if (!(man.insertSquad >= 0 && (this.squads.squads[man.insertSquad] as any).sfName) && this.secondaryLz(v, man, P2)) {
              man.dismountX = P2[0]; man.dismountZ = P2[1];
              if (man.insertSquad >= 0) { man.dropX = P2[0]; man.dropZ = P2[1]; }
              this.stats.waveOffs++; man.lzMarked = false;
            }
          }
        }
        // The LZ is marked for the pilot: coloured smoke by day, red flares at night / in fog (visual only).
        if (!para && d < 320 && !man.lzMarked) { man.lzMarked = true; this.markLz(man.dismountX, man.dismountZ, time); }
        if (para && d < 220 && v.altitude < 70) {
          // Too low for the jump: open out from the zone while climbing, then run in again.
          const ax = (v.pos.x - man.dismountX) / (d || 1), az = (v.pos.z - man.dismountZ) / (d || 1);
          this.drive(a, man.dismountX + ax * 300, man.dismountZ + az * 300);
        } else if (para && d < 95) {
          // Run in over the drop zone and keep going: jumpers spread along the line.
          const dx = (man.dismountX - v.pos.x) / (d || 1), dz = (man.dismountZ - v.pos.z) / (d || 1);
          man.tx = man.dismountX + dx * 320; man.tz = man.dismountZ + dz * 320;
          man.nextDrop = time; man.setMode(VMode.PARA, time);
        } else if (man.insertSquad >= 0 && (man.insertMethod === Insert.ROPE || man.insertMethod === Insert.HOVER_JUMP || man.insertMethod === Insert.ROOFTOP) && d < 45) { man.nextDrop = time + 1.5; man.setMode(VMode.ROPE, time); }
        else if (!para && d < 40) { man.setMode(VMode.LAND, time); man.tx = 0; man.bestD = 1e9; man.bestAt = time; }
        return;
      }
      case VMode.ROPE: {
        // Fast-rope: hover over the drop point at rope height; one soldier down each rope at a time. Onto a roof
        // (MIKE's six-storey hall) the hover height counts from the roof, not the street.
        let roofH = 0;
        for (const fl of (this.game as any).capture.flags) {
          if (!fl.host || fl.host.state >= 2 || Math.hypot(fl.host.x - man.dropX, fl.host.z - man.dropZ) > 14) continue;
          roofH = Math.max(0, fl.host.floors * fl.host.fh + (fl.host.y || 0) - this.game.map.terrain.height(man.dropX, man.dropZ));
        }
        // Milestone 4 modes: fast-rope 10–16 m (two ropes, 1.1 s a soldier on each); low hover jump 2.5–3.5 m over
        // rough ground (0.35 s stagger); rooftop drop 1.5–2.5 m over a flat roof of three storeys or more.
        const method = man.insertMethod;
        if (method === Insert.ROOFTOP) { const fr = (this.game as any).floors; const node = fr && fr.rooftopAt ? fr.rooftopAt(man.dropX, man.dropZ, 20) : null; if (node) roofH = Math.max(roofH, node.y - this.game.map.terrain.height(man.dropX, man.dropZ)); }
        const jump = method === Insert.HOVER_JUMP || method === Insert.ROOFTOP;
        const hoverH = method === Insert.HOVER_JUMP ? 3 : method === Insert.ROOFTOP ? 2 : 13;
        a.heliHover = true; a.heliAlt = hoverH + roofH; a.heliTransit = false;
        this.drive(a, man.dropX, man.dropZ);
        const h = Math.hypot(man.dropX - v.pos.x, man.dropZ - v.pos.z), above = v.altitude - roofH;
        const steady = jump ? h < 5 && v.airspeed < 3 && above > 1.2 && above < 5 : h < 7 && v.airspeed < 4 && above > 7 && above < 19;
        v.ropes = !jump && (steady || (v.ropes && above < 22));
        if (steady && time > man.nextDrop && aboard > 0) {
          this.dropOne(v, man, !jump); man.nextDrop = time + (jump ? 0.35 : 0.55);
          if (method === Insert.HOVER_JUMP) this.stats.hoverJumps++; else if (method === Insert.ROOFTOP) this.stats.rooftopDrops++;
        }
        if (aboard === 0 || time - man.modeTime > 40) { if (aboard > 0) this.dismountPassengers(v); this.finishInsertion(v, man, time); this.stats.dismounts++; }
        if (time < man.evadeUntil) this.flares(v, time);
        return;
      }
      case VMode.PARA: {
        a.heliAlt = 115; a.heliTransit = true;
        this.drive(a, man.tx, man.tz);
        if (time > man.nextDrop && aboard > 0) { this.dropOne(v, man, false); man.nextDrop = time + 0.3; }
        if (aboard === 0) { this.finishInsertion(v, man, time); this.stats.dismounts++; }
        return;
      }
      case VMode.LAND:
        a.heliLand = true; this.drive(a, man.dismountX, man.dismountZ);
        if (a.landed) {
          if (man.tx === 1 && (man.msg || man.fieldPickup)) {
            // Extraction (the requesting squad) or a field pick-up for an air assault (the inserting squad): board it.
            const q = this.squads.squads[man.msg ? man.msg.senderSquad : man.insertSquad];
            man.fieldPickup = false; man.lzTries = 0; man.lzBad.length = 0;
            if (q && q.alive > 0) {
              if (man.squadId !== q.id) man.squadId = q.id;
              man.reserved = 0;
              for (const c of this.chalks(man)) {
                this.bookSeats(v, man, c, v.pos.x, v.pos.z, 200, time);
                c.vehicle = v.id; c.posture = Posture.MOUNTED;
              }
            }
            // Wait long enough for the men to cover the distance to the LZ (12 s was shorter than the walk).
            man.waitUntil = time + Math.min(75, this.padWait(v, man));
            man.prepUntil = time + 300;      // (it has just flown here: no pre-flight checks for 20 s in a field with everybody aboard)
            man.setMode(VMode.BOARDING, time);
          } else man.setMode(VMode.UNLOAD, time);
        } else {
          // Not getting any lower (resting on something, or blown off): another spot, twice; then the pickup is off,
          // and men with a drop still to make go down the ropes. It used to fly home and stay booked for good.
          if (v.altitude < man.bestD - 0.5) { man.bestD = v.altitude; man.bestAt = time; }
          if (time - man.modeTime < 30 && (time - man.bestAt < 5 || v.altitude > 24)) return;
          man.lzBad.push(v.pos.x, v.pos.z); man.lzTries++; this.stats.lzRetries++;
          const pickup = man.tx === 1 && (man.msg !== null || man.fieldPickup);
          if (man.lzTries <= 2) {
            this.heliLz(man.dismountX, man.dismountZ, P2, man.lzBad);
            man.dismountX = P2[0]; man.dismountZ = P2[1]; man.lzMarked = false;
            if (!pickup && man.insertSquad >= 0) { man.dropX = P2[0]; man.dropZ = P2[1]; }
            man.setMode(pickup ? VMode.EGRESS : VMode.TRANSIT, time);
          } else if (pickup) this.abortPickup(v, man, time);
          else if (man.insertSquad >= 0 && aboard > 0) { man.insertMethod = Insert.ROPE; man.nextDrop = time + 1.5; man.lzTries = 0; man.setMode(VMode.ROPE, time); }
          else { man.lzTries = 0; man.setMode(VMode.RETURN, time); }
        }
        return;
      case VMode.UNLOAD: {
        a.heliLand = true;
        if (aboard > 0) this.dismountPassengers(v);
        // Quick landing on a contested LZ: 3.5 s on the skids under the door guns, then up whoever is still aboard.
        const quick = man.insertSquad >= 0 && man.insertMethod === Insert.QUICK;
        if (quick && time - man.modeTime > 3.5) { if (aboard > 0) this.dismountPassengers(v); this.stats.quickLandings++; this.finishInsertion(v, man, time); return; }
        if (aboard === 0 || time - man.modeTime > 8) { if (man.insertSquad >= 0) this.finishInsertion(v, man, time); else man.setMode(VMode.RETURN, time); }
        return;
      }
      case VMode.MAYDAY: this.ctlMayday(v, man, a, time); return;
      case VMode.HOVER_SUPPLY: this.ctlHoverSupply(v, man, a, time); return;
      case VMode.HOIST: this.ctlHoist(v, man, a, time); return;
      case VMode.RETURN: {
        a.heliAlt = 30; a.heliTransit = true;
        // Forward airfield refit: a damaged or empty helicopter lands at the nearest owned helipad / airstrip
        // (FOXTROT, GOLF, NOVEMBER...) when that is well short of home, refits there, and flies on.
        const fw = this.forwardField(v);
        const hx = fw ? fw.x : v.spawn.x, hz = fw ? fw.z : v.spawn.z;
        this.drive(a, hx, hz);
        if (Math.hypot(hx - v.pos.x, hz - v.pos.z) < 25) {
          a.heliLand = true;
          if (a.landed) {
            if (fw) { if (man.refitAt < 0) man.refitAt = time; if (time - man.refitAt > 10) { this.refit(v); man.refitAt = -1; this.stats.forwardRefits++; man.setMode(VMode.PARKED, time); man.idleSince = time; } }
            else { man.setMode(VMode.PARKED, time); man.idleSince = time; }
          }
        }
        return;
      }
      default: man.setMode(VMode.PARKED, time);
    }
  }

  /** Ingress waypoint offset sideways away from known enemy air defence along the route. */
  private corridor(v: VehicleLike, x: number, z: number, out: Float32Array): void {
    out[0] = x; out[1] = z;
    const list = this.game.vehicles.list;
    let dx = x - v.pos.x, dz = z - v.pos.z;
    const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    for (let i = 0; i < list.length; i++) {
      const o = list[i], arch = this.manifests[i].archetype;
      if (!o.alive || !o.occupied || o.team === v.team || (arch !== A.SAM && arch !== A.SPAAG)) continue;
      // Distance of the AA site from the route line; push the waypoint away from it.
      const px = o.pos.x - v.pos.x, pz = o.pos.z - v.pos.z, along = px * dx + pz * dz;
      if (along < 0 || along > d) continue;
      // (one that stands by the landing place itself is not to be got round: bent away from it on the last leg, the helicopter flew
      // past the zone and on)
      if (d - along < 300) continue;
      const lat = px * -dz + pz * dx;
      if (Math.abs(lat) > 250) continue;
      const push = (250 - Math.abs(lat)) * (lat > 0 ? -1 : 1);
      out[0] = v.pos.x + dx * Math.min(along, d * 0.6) + -dz * push;
      out[1] = v.pos.z + dz * Math.min(along, d * 0.6) + dx * push;
      return;
    }
  }

  /**
   * TRANSPORT AIRCRAFT (Il-112V). Jobs come from the situation, not a script:
   *  - paratroop / air-landed lift: the theater commander books it like a transport helicopter (requestInsertion)
   *    for far or offshore objectives; it waits for the stick to board at its stand, picks up an idle light vehicle
   *    for the drop when one is parked nearby, takes off, flies a run-in track over the drop zone at jump height
   *    and drops the vehicle and then the jumpers along it; for an air-landed lift it lands on the airstrip by the
   *    objective, unloads and flies home;
   *  - supply airdrop: idle on the ground, it takes an ammunition request that no truck has answered and is far from
   *    the base, and drops a pallet that becomes a resupply point;
   *  - afterwards it lands on the nearest runway its side can use and taxis to its stand.
   */
  private ctlTransportPlane(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const aboard = this.passengersAboard(v, man) + this.carriedGunners(v, man);
    const list = this.game.vehicles.list as any[];
    a.jetHold = false;
    const startRun = (x: number, z: number) => {
      man.dismountX = x; man.dismountZ = z; man.runIn = false;
      // Run-in track: from where the aircraft is toward the drop zone (fixed for the whole run).
      const dx = x - v.pos.x, dz = z - v.pos.z, d = Math.hypot(dx, dz) || 1;
      man.runUX = dx / d; man.runUZ = dz / d;
      a.landRw = null; a.landPhase = ''; a.landed = false;
      man.setMode(VMode.TRANSIT, time);
    };
    switch (man.mode) {
      case VMode.PARKED: case VMode.BOARDING: {
        a.jetHold = true; a.landRw = null; a.jetMode = 0;
        if (man.mode === VMode.BOARDING) {
          // A light vehicle rides along on paradrops: the squad's own light vehicle if it has one, else an idle
          // one nearby. One of the stick drives it over to the ramp and up into the hold.
          if (man.insertMethod === Insert.PARA && (v.def as any).cargoVehicles && man.cargoV < 0 && !man.cargoTried) {
            man.cargoTried = true;
            const q = man.insertSquad >= 0 ? this.squads.squads[man.insertSquad] : null;
            const team = v.occupied ? v.team : v.spawn.team;
            const LIGHT = (t: string) => t === 'uaz' || t === 'tigr' || t === 'jeep';
            let pick = -1, bd = 700 * 700;
            if (q && q.transport >= 0) { const o = list[q.transport]; if (o && o.alive && !o.cargoOf && LIGHT(o.def.type) && !(o.occupied && !o.seats[0]?.ai)) pick = q.transport; }
            if (pick < 0) for (let i = 0; i < list.length; i++) {
              const o = list[i];
              if (o === v || !o.alive || o.occupied || o.cargoOf || this.locked[i] || !LIGHT(o.def.type) || o.spawn.team !== team || this.manifests[i].mode !== VMode.PARKED) continue;
              const d = (o.pos.x - v.pos.x) ** 2 + (o.pos.z - v.pos.z) ** 2;
              if (d < bd) { bd = d; pick = i; }
            }
            if (pick >= 0 && q) {
              const o = list[pick], om = this.manifests[pick];
              // A driver from the stick (not the leader): his seat in the aircraft is given up for the wheel.
              // (one who can take the wheel is found first; nobody else's seat is touched)
              let drv: SoldierLike | null = o.seats[0] && o.seats[0].ai ? o.seats[0] : null;
              if (!drv && om.ticket[0] < 0) for (let k = q.count - 1; k >= 0 && !drv; k--) {
                const s2 = this.game.soldiers[q.members[k]];
                if (!s2.alive || s2.vehicle || s2.isPlayer || q.members[k] === q.leader) continue;
                if (Math.hypot(s2.pos.x - o.pos.x, s2.pos.z - o.pos.z) > 400 || s2.cls === SoldierClass.AT) continue;
                const ti = this.st.ticket[s2.id];
                if (ti >= 0) this.releaseTicket(ti);
                drv = s2;
                if (this.reserve(s2, o, 0, q.id, time) < 0) { drv = null; this.reservePassenger(s2, v, man, q, time); break; }
              }
              if (drv) { om.loadInto = v.id; om.loadSince = time; man.cargoV = pick; this.stats.planeCargoLoads++; }
            }
          }
          // First the aircraft taxis out to its loading point at the head of the runway (the stick and its vehicle
          // come to it there); then the ramp comes down.
          if (!man.loadReady) {
            if (!man.loadQ) man.loadQ = this.loadingRoute(v);
            const tq = man.loadQ;
            if (tq && tq.length && (v as any).grounded > 0) {
              const rwL = this.homeRunway(v);
              if (rwL) {
                const al = (x: number, z: number) => (x - rwL.x0) * rwL.dx + (z - rwL.z0) * rwL.dz, la = (x: number, z: number) => (x - rwL.x0) * -rwL.dz + (z - rwL.z0) * rwL.dx;
                // Rolled past a point of the route while going round something, already on the strip: on to the next.
                while (tq.length > 1 && !(tq[0] as any).lineUp && Math.abs(la(v.pos.x, v.pos.z)) < 14 && al(v.pos.x, v.pos.z) < al((tq[0] as any).x, (tq[0] as any).z) - 6) { tq.shift(); a.landed = false; }
                // The stick waits beside the loading point, not round the wheels of an aircraft that is taxiing.
                const e = tq[tq.length - 1] as any, sg = la(v.spawn.x, v.spawn.z) >= 0 ? 1 : -1;
                if (!(v as any).stickAt) (v as any).stickAt = { x: e.x - rwL.dx * 14 - rwL.dz * sg * 19, z: e.z - rwL.dz * 14 + rwL.dx * sg * 19 };
              }
              // The loading point is on the runway: the tower clears it onto the strip first (it then keeps the
              // runway until it rolls), so nothing backtracks into it or lands over it while the ramp is down.
              // It taxis out to the hold-short point without the runway; the clearance is needed only to enter it.
              const atc = (this.game as any).atc, rwH = this.homeRunway(v), wq = tq[0] as any;
              const latOf = (x: number, z: number) => rwH ? Math.abs((x - rwH.x0) * -rwH.dz + (z - rwH.z0) * rwH.dx) : 99;
              const onStrip = latOf(v.pos.x, v.pos.z) < 16;
              // (it holds on the taxiway line itself: its 11–12 m wing must stay out of the runway corridor)
              const ready = onStrip || (latOf(wq.x, wq.z) < 16 && latOf(v.pos.x, v.pos.z) < TAXIWAY_LAT + 4);
              const cleared = !atc || atc.mayDepart(v, ready);
              if (ready && !cleared) { a.jetHold = true; man.waitUntil = Math.max(man.waitUntil, time + 60); return; }
              a.jetHold = false; a.landRw = this.homeRunway(v); a.landPhase = 'taxi';
              (a as any).depart = null; // (a departure route planned at the stand is stale: it loads first)
              const wp = tq[0] as any, rw0 = a.landRw;
              (a as any).taxiVia = tq; // the taxi line runs through every remaining point (vehicle-pilot.js)
              a.taxiX = wp.x; a.taxiZ = wp.z;
              // The last point: it lines itself up on the spot facing down the runway (pivot, creep, stop).
              (a as any).lineUp = wp.lineUp && rw0 ? { x: wp.x, z: wp.z, yaw: rw0.yaw } : null;
              if (a.landed || (!wp.lineUp && Math.hypot(wp.x - v.pos.x, wp.z - v.pos.z) < 9)) {
                // Reached: on to the next point straight away (the pilot must not keep steering for this one, or it
                // reports it reached again and the next point is skipped).
                tq.shift(); a.landed = false; (a as any).lineUp = null;
                const nx = tq[0] as any;
                if (nx) { a.taxiX = nx.x; a.taxiZ = nx.z; (a as any).lineUp = nx.lineUp && rw0 ? { x: nx.x, z: nx.z, yaw: rw0.yaw } : null; }
                else return; // (falls through to the loading point next tick)
              }
              man.waitUntil = Math.max(man.waitUntil, time + 60);
              return;
            }
            man.loadReady = true; (v as any).stickAt = null; a.landRw = null; a.landPhase = ''; a.landed = false; (a as any).lineUp = null; (a as any).depart = null;
            this.crewCall(v, 'rampdown', man.cargoV >= 0 ? 'on the loading spot, ramp coming down. Vehicle first, then the stick.' : 'on the loading spot, ramp coming down. Stick, board up.', 60);
            man.waitUntil = Math.max(man.waitUntil, time + 75);
            // The stick is called to the ramp.
            const q = man.insertSquad >= 0 ? this.squads.squads[man.insertSquad] : null;
            if (q) { (this.game.vehicles as any).rampFoot(v, P3V); for (const c of this.chalks(man)) { c.destX = P3V.x; c.destZ = P3V.z; c.destR = 8; } }
          }
          // The stick waits beside the ramp until its vehicle is aboard (vehicle first, then the troops).
          (v as any).cargoPending = man.cargoV >= 0 && !list[man.cargoV].cargoOf;
          // Ramp down for the stick to walk up (and a vehicle to drive up); the runway stays ours meanwhile.
          (v as any).holdDoors(2.5);
          { const atc = (this.game as any).atc; if (atc) { atc.mayDepart(v); atc.loading(v); } }
          if (aboard > 0 && man.boardFirstT <= 0) man.boardFirstT = time;
          // The vehicle must be in the hold (it drives over and up the ramp) before the ramp closes.
          const cargoIn = man.cargoV < 0 || (!!list[man.cargoV].cargoOf && !list[man.cargoV].loading) || !list[man.cargoV].alive;
          // (the stick goes in after its vehicle: the wait for stragglers counts from when the vehicle is in)
          if (cargoIn && !man.cargoInT) man.cargoInT = time;
          if (!cargoIn) man.cargoInT = 0;
          const ready = man.reserved > 0 && aboard > 0 && (this.pendingPassengerTickets(man) === 0 || (time - Math.max(man.boardFirstT, man.cargoInT) > 25 && this.pendingFar(v, man, 90)) || time - Math.max(man.boardFirstT, man.cargoInT) > 60) && cargoIn;
          const gate = ready || time > man.waitUntil ? this.loadGate(v, man, aboard, time) : 0;
          if (gate === 2 && man.insertSquad >= 0) { this.cancelInsertion(v.id, man.insertSquad); return; }
          if (gate === 0 && (ready || (time > man.waitUntil && cargoIn) || time > man.waitUntil + 60) && (aboard === 0 || this.rollCall(v, man, time))) {
            man.boardFirstT = 0; man.roll = null;
            for (let i = 0; i < man.ticket.length; i++) if (man.ticket[i] >= 0 && CARGO[man.seatRole[i]]) this.releaseTicket(man.ticket[i]);
            man.loadQ = null; man.loadReady = false; (v as any).stickAt = null; (man as any).cargoTried = false;
            if (man.cargoV >= 0 && !list[man.cargoV].cargoOf) { const om = this.manifests[man.cargoV]; om.loadInto = -1; this.lock(list[man.cargoV], false); man.cargoV = -1; }
            if (aboard > 0) {
              man.planeJob = man.insertMethod === Insert.LAND ? 'airland' : 'para'; startRun(man.dropX, man.dropZ); this.stats.planeLifts++;
            }
            else { man.squadId = -1; man.insertSquad = -1; man.planeJob = ''; man.setMode(VMode.PARKED, time); man.idleSince = time; }
          }
          return;
        }
        // A job that never got airborne (aborted take-off): stand down, let the stick off, free the aircraft.
        if (man.mode === VMode.PARKED && man.planeJob && (v as any).grounded > 0 && time - man.modeTime > 20) {
          if (aboard > 0) this.dismountPassengers(v);
          if (man.cargoV >= 0) { const o = list[man.cargoV]; if (o.cargoOf) (this.game.vehicles as any).unloadCargo(v, o); this.manifests[man.cargoV].loadInto = -1; man.cargoV = -1; }
          man.planeJob = ''; man.loadQ = null; man.loadReady = false; (v as any).stickAt = null; man.cargoTried = false;
          if (man.insertSquad >= 0) this.finishInsertion(v, man, time); else { man.squadId = -1; man.idleSince = time; }
          this.stats.planeAborts++;
          return;
        }
        // Stood down away from its stand (a job cancelled at the loading point on the runway): ramp up, the
        // vehicle backs out, and it taxis back to its stand instead of sitting on the runway.
        if (man.mode === VMode.PARKED && !man.planeJob && man.insertSquad < 0 && (v as any).grounded > 0 && time - man.modeTime > 4
          && Math.hypot(v.pos.x - v.spawn.x, v.pos.z - v.spawn.z) > 25) {
          if (aboard > 0) this.dismountPassengers(v);
          if (man.cargoV >= 0) { const o = list[man.cargoV]; if (o.cargoOf) (this.game.vehicles as any).unloadCargo(v, o); this.manifests[man.cargoV].loadInto = -1; man.cargoV = -1; }
          man.loadQ = null; man.loadReady = false; (v as any).stickAt = null; man.cargoTried = false;
          man.setMode(VMode.RETURN, time); this.stats.planeTaxiHome++;
          return;
        }
        // Idle: an unanswered ammunition request far from the base gets an airdrop.
        if (!man.planeJob && man.insertSquad < 0 && time - man.idleSince > 20 && time > man.waitUntil) {
          const m = this.take(v, man, RadioType.LOGISTICS_REQUEST, 2600, time);
          if (m) {
            if (!(m as any).preferAir && (time - m.time < 20 || Math.hypot(m.x - v.pos.x, m.z - v.pos.z) < 650)) { this.radio.release(m, 'a truck is closer'); man.waitUntil = time + 15; }
            else { man.msg = m; man.msgId = m.id; man.planeJob = 'supply'; startRun(m.x, m.z); this.stats.planeSupplyRuns++; }
          } else if (time - man.idleSince > 75 && this.forwardDrop(v, P2)) {
            // Nothing asked for: a standing resupply run to the held flag furthest forward where our troops are
            // (same rule for both sides), so the aircraft flies instead of sitting on its stand all match.
            man.planeJob = 'supply'; startRun(P2[0], P2[1]); this.stats.planeSupplyRuns++; this.stats.planeForwardDrops++;
          } else man.waitUntil = time + 10;
        }
        return;
      }
      case VMode.TRANSIT: {
        if (man.planeJob === 'airland') {
          const rw = this.usableRunway(v.team, man.dismountX, man.dismountZ, 600);
          if (!rw) { man.planeJob = 'para'; man.insertMethod = Insert.PARA; return; }
          if (!a.landRw) { const mid = { x: (rw.x0 + rw.x1) / 2, z: (rw.z0 + rw.z1) / 2 }; a.landRw = this.landingOn(rw, mid.x, mid.z); a.landPhase = ''; a.taxiX = mid.x; a.taxiZ = mid.z; }
          if (a.landed) { a.landed = false; man.setMode(VMode.UNLOAD, time); }
          return;
        }
        // Run-in track: from 900 m short of the drop zone along the line from the base, at jump / drop height.
        const ux = man.runUX, uz = man.runUZ, half = this.game.map.terrain.half - 200;
        const runD = 900;
        const rx = clamp(man.dismountX - ux * runD, -half, half), rz = clamp(man.dismountZ - uz * runD, -half, half);
        if (!man.runIn && Math.hypot(rx - v.pos.x, rz - v.pos.z) < 220) {
          man.runIn = true;
          // On the run-in: red light, the stick stands up and hooks up; the ramp opens on the final stretch.
          if (man.planeJob === 'para') { (v as any).jumpLight = 'red'; this.crewCall(v, 'redlight', 'run-in. Red light: stand up, hook up, check equipment.', 40); }
        }
        a.jetMode = 2; a.jetAlt = man.planeJob === 'supply' ? 140 : 190; a.jetVX = ux; a.jetVZ = uz;
        a.jetX = man.runIn ? man.dismountX : rx; a.jetZ = man.runIn ? man.dismountZ : rz;
        if (man.planeJob === 'supply' && man.msg && !this.radio.holds(man.msg, v.id, man.msgId)) { man.msg = null; man.planeJob = ''; man.setMode(VMode.RETURN, time); return; }
        if (man.msg) this.radio.extend(man.msg, time, 120, 'transport aircraft inbound with supplies');
        const along = (man.dismountX - v.pos.x) * ux + (man.dismountZ - v.pos.z) * uz;
        const lat = Math.abs((man.dismountX - v.pos.x) * -uz + (man.dismountZ - v.pos.z) * ux);
        const d = Math.hypot(man.dismountX - v.pos.x, man.dismountZ - v.pos.z);
        if (d < 400 && d > 150) this.flares(v, time);
        if (man.runIn && along < 60 && lat < 90 && v.altitude > 60) {
          if (man.planeJob === 'supply') {
            (this.game.vehicles as any).airdrop(v.pos.x - Math.sin(v.yaw) * 14, v.pos.y - 4, v.pos.z - Math.cos(v.yaw) * 14, v.team, 24);
            if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.complete(man.msg, 'supplies airdropped');
            man.msg = null; this.stats.planeAirdrops++; man.planeJob = ''; man.setMode(VMode.RETURN, time);
          } else {
            man.tx = clamp(man.dismountX + ux * 1500, -half, half); man.tz = clamp(man.dismountZ + uz * 1500, -half, half); man.nextDrop = time; man.setMode(VMode.PARA, time);
            (v as any).jumpLight = 'green'; this.crewCall(v, 'greenlight', 'green light! Go, go, go!', 40);
          }
        } else if (man.runIn && along < -250) man.runIn = false; // overshot: go round for another run
        return;
      }
      case VMode.PARA: {
        // Over the drop zone: the ramp opens, the vehicle rolls out over it under its chute, and the stick follows
        // it out one by one off the end of the ramp.
        a.jetMode = 2; a.jetAlt = 190; a.jetX = man.tx; a.jetZ = man.tz;
        (v as any).holdDoors(2);
        const VS = this.game.vehicles as any;
        if (man.cargoV >= 0) {
          const o = list[man.cargoV];
          if (!o.cargoOf) {
            this.lock(o, false); man.cargoV = -1; this.stats.planeVehicleDrops++;
            // cargoManifestLink (Milestone 4): the stick knows which vehicle is theirs and who drives and guns it.
            const q = man.insertSquad >= 0 ? this.squads.squads[man.insertSquad] : null;
            if (q) {
              let drv = -1, gun = -1;
              for (let i = 0; i < q.count; i++) { const s = this.game.soldiers[q.members[i]]; if (!s.alive || s.id === q.leader) continue; if (drv < 0 && (s.cls === SoldierClass.RIFLEMAN || s.cls === SoldierClass.SUPPORT)) drv = s.id; else if (gun < 0 && s.cls !== SoldierClass.SPOTTER) gun = s.id; }
              (o as any).cargoManifestLink = { assignedSquadId: q.id, assignedDriverNpcId: drv, assignedGunnerNpcId: gun, vehicleEntityId: o.id, linked: false };
              q.transport = o.id; this.stats.cargoLinks++;
            }
          }
          // Over buildings: hold the vehicle a moment so it does not land on a roof (jumpers go first).
          else if (!o.sliding && !(time - man.modeTime < 8 && this.roofBelow(v)) && time - man.modeTime > 1) { VS.unloadCargo(v, o); man.nextDrop = time + 0.7; }
        }
        const sliding = man.cargoV >= 0 && list[man.cargoV].sliding;
        if (time > man.nextDrop && aboard > 0 && time - man.modeTime > 1.2 && (!sliding || time - man.modeTime > 2)) { this.dropOne(v, man, false); man.nextDrop = time + 0.45; }
        if (aboard === 0 && man.cargoV < 0) {
          man.planeJob = ''; this.finishInsertion(v, man, time); this.stats.dismounts++;
          (v as any).jumpLight = 'off'; this.crewCall(v, 'stickclear', 'stick clear, ramp closing. Returning to base.', 40);
        }
        return;
      }
      case VMode.UNLOAD: {
        // Air-landed: ramp down, the vehicle drives off first, then the troops walk down.
        a.jetHold = true;
        (v as any).holdDoors(2);
        if (man.cargoV >= 0) {
          const o = list[man.cargoV];
          if (!o.cargoOf) { this.lock(o, false); man.cargoV = -1; }
          else if (!o.sliding) (this.game.vehicles as any).unloadCargo(v, o);
        }
        if (aboard > 0 && (man.cargoV < 0 || time - man.modeTime > 4)) this.dismountPassengers(v);
        if ((aboard === 0 && man.cargoV < 0) || time - man.modeTime > 16) { man.planeJob = ''; this.finishInsertion(v, man, time); a.landRw = null; a.landPhase = ''; }
        return;
      }
      case VMode.RETURN: case VMode.LAND: this.ctlLanding(v, man, a, time); return;
      default: man.setMode(VMode.PARKED, time);
    }
  }


  /**
   * Roll call before an aircraft with troops aboard moves off: the pilot asks whether everyone is aboard; each rider
   * answers once he is in his seat (anyone still walking up the ramp / climbing in is waited for); the squad leader
   * reports the count; the pilot acknowledges, and only then does it roll / lift. A short, natural pause.
   * Returns true when it may go (or after 40 s, whatever happened).
   */
  private rollCall(v: VehicleLike, man: VehicleManifest, time: number): boolean {
    let R = man.roll;
    if (!R || time - R.start > 90) R = man.roll = { start: time, next: time + 0.8, asked: false, said: new Set<number>(), waitSaid: false, leaderSaid: false, final: 0 };
    const atc = (this.game as any).atc, team = v.team;
    if (time - R.start > 40) return true;
    // A hot pick-up (under fire, just hit): no roll call, everyone in and go.
    if (time - man.hitT < 8 || this.crewThreat(v, T2) > 0) { this.crewCall(v, 'hotgo', 'everyone in? Go, go, go!', 10); return true; }
    if (time < R.next) return false;
    if (!R.asked) {
      R.asked = true; R.next = time + 1.3;
      this.crewCall(v, 'rollcall', v.isAircraft && (v.def as any).rampDeck ? 'everyone aboard? Sound off when you are strapped in.' : 'all aboard? Sound off when you are in.', 5);
      return false;
    }
    let pending: SoldierLike | null = null, walking = 0, leader: SoldierLike | null = null;
    for (let i = 1; i < v.seats.length; i++) {
      const o = v.seats[i], sd = v.def.seats[i];
      if (!o || o.isPlayer || sd.role !== 'passenger' || (sd as any).front) continue;
      if ((o as any).transT > 0) { walking++; continue; }
      const q = o.squad as any;
      if (q && q.leader === o.id) leader = o;
      if (!R.said.has(o.id) && !pending) pending = o;
    }
    if (pending) {
      R.said.add(pending.id);
      const lines = ['Ready.', 'Good to go.', 'Strapped in, ready.', 'Set.', 'In and ready.', 'Ready to roll.'];
      if (atc) atc.say(team, (pending as any).name || 'Rifleman', lines[(pending.id * 7 + R.said.size) % lines.length]);
      R.next = time + 0.45 + ((pending.id * 0.37) % 1) * 0.55;
      return false;
    }
    if (walking > 0) {
      if (!R.waitSaid) { R.waitSaid = true; this.crewCall(v, 'rollwait', 'hold on, still one coming aboard.', 10); }
      R.next = time + 0.5;
      return false;
    }
    if (!R.leaderSaid) {
      R.leaderSaid = true; R.next = time + 1.0;
      if (leader && atc) atc.say(team, (leader as any).name || 'Squad leader', `all ${R.said.size} accounted for. Good to go.`);
      return false;
    }
    if (!R.final) { R.final = time; R.next = time + 1.2; this.crewCall(v, 'rollok', (v.def as any).rampDeck ? 'copy, all aboard. Ramp closing, rolling.' : 'copy, all aboard. Lifting.', 5); return false; }
    return true;
  }

  /** Crew chief / jumpmaster on the air net (heard by anyone flying or riding in an aircraft). */
  private crewCall(v: VehicleLike, topic: string, text: string, gap = 30): void {
    const atc = (this.game as any).atc;
    if (atc) atc._once(v.occupied ? v.team : (v as any).spawn.team, v, topic, gap, atc.callsign(v), `${atc.callsign(v)}, ${text}`);
  }

  /** The side's own runway. */
  private homeRunway(v: VehicleLike): any {
    return ((this.game.map as any).runways as any[]).find((r: any) => r.team === (v.occupied ? v.team : v.spawn.team)) || null;
  }

  /**
   * Taxi route from the stand to the loading point at the head of the runway: out to the taxiway, along it to the
   * threshold end, onto the centreline facing down the runway (so it can roll straight off once loaded).
   */
  private loadingRoute(v: VehicleLike): { x: number; z: number; lineUp?: boolean }[] | null {
    const rw = this.homeRunway(v);
    if (!rw || !((v as any).grounded > 0)) return null;
    const along = (v.pos.x - rw.x0) * rw.dx + (v.pos.z - rw.z0) * rw.dz, lat = (v.pos.x - rw.x0) * -rw.dz + (v.pos.z - rw.z0) * rw.dx;
    const sg = Math.sign(lat) || 1;
    const at = (al: number, la: number) => ({ x: rw.x0 + rw.dx * al - rw.dz * la, z: rw.z0 + rw.dz * al + rw.dx * la });
    // Already on the centreline near the threshold (landed there, came back to it): just line up on the spot.
    if (Math.abs(lat) < 6 && along < 120) return [{ ...at(LOAD_AL, 0), lineUp: true }];
    const q: { x: number; z: number; lineUp?: boolean }[] = [];
    if (Math.abs(lat) > TAXIWAY_LAT + 4) q.push(at(along, sg * TAXIWAY_LAT));
    // Down the taxiway, onto the runway toward the threshold; there it turns round on the spot and lines up on the
    // loading point facing down the runway (as close to the threshold as it can: the take-off roll needs most of the
    // strip, and the ramp and the vehicles lining up behind it need the room behind).
    const turn = Math.max(70, Math.min(along, 120));
    // A helicopter standing on a pad beside that turn-off is in the way of the wing (it stood there blocked until its
    // lift was called off): it turns onto the runway before it gets there instead.
    const wing = ((v.def as any).wingHalf || v.def.half[2] * 0.6) + 2;
    let early = 0;
    for (const o of this.game.vehicles.list) {
      if (o === v || !o.alive || !o.isAircraft || o.altitude > 3) continue;
      const al = (o.pos.x - rw.x0) * rw.dx + (o.pos.z - rw.z0) * rw.dz, la = sg * ((o.pos.x - rw.x0) * -rw.dz + (o.pos.z - rw.z0) * rw.dx);
      if (al < 20 || al > turn + 8 || la < 8 || la > TAXIWAY_LAT + wing + 6) continue;
      early = Math.max(early, al + 36);
    }
    if (early > 0 && along >= early - 4) q.push(at(early, sg * TAXIWAY_LAT), at(early - 26, sg * 6), at(48, sg * 3), at(22, sg * 2), { ...at(LOAD_AL, 0), lineUp: true });
    else q.push(at(turn, sg * TAXIWAY_LAT), at(48, sg * 10), at(22, sg * 2), { ...at(LOAD_AL, 0), lineUp: true });
    return q;
  }

  /**
   * A light vehicle being taken aboard a transport aircraft: its driver (one of the stick) drives it over on the
   * vehicle network to a point behind the lowered ramp, lines up with the aircraft and comes up to the foot of the
   * ramp; the load crew then winches it up the ramp into the hold, where the driver gets out and takes his seat.
   */
  private ctlDriveAboard(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const plane = this.game.vehicles.list[man.loadInto] as any, pm = this.manifests[man.loadInto];
    const VS = this.game.vehicles as any;
    // (also released when the aircraft no longer expects it, or never got its ramp down for it within 90 s — a
    // vehicle must not sit at the pickup point indefinitely waiting for a load that is not coming)
    const stale = pm && (pm.cargoV !== v.id || (!pm.loadReady && time - man.loadSince > 90));
    if (!plane || !plane.alive || (pm.mode !== VMode.BOARDING && pm.mode !== VMode.PARKED) || (v as any).cargoOf || stale) {
      if (!(v as any).cargoOf) {
        man.loadInto = -1; this.lock(v, false);
        if (stale && pm) { if (pm.cargoV === v.id) pm.cargoV = -1; this.stats.loadAbandoned++; }
      }
      return;
    }
    // Wait until the aircraft stands on its spot with the ramp all the way down (the ramp and hold floor are then
    // deck surfaces the wheels drive on).
    if (!pm.loadReady || !plane.rampDown) { this.drive(a, v.pos.x, v.pos.z); a.holdVehicle = true; (a as any).boardInto = -1; return; }
    VS.rampFoot(plane, P3V);
    const fx = Math.sin(plane.yaw), fz = Math.cos(plane.yaw), bx = -fx, bz = -fz;
    const lineX = P3V.x + bx * 14, lineZ = P3V.z + bz * 14;
    const dLine = Math.hypot(lineX - v.pos.x, lineZ - v.pos.z);
    // Line up straight behind the ramp first.
    a.holdVehicle = false;
    // Behind the ramp on its centreline: then it can drive straight up. Until then, round to a point well back on it.
    const back = -((v.pos.x - P3V.x) * fx + (v.pos.z - P3V.z) * fz), latF = (v.pos.x - P3V.x) * fz - (v.pos.z - P3V.z) * fx;
    if ((man as any).lined && (Math.abs(latF) > 4 || back > 30)) (man as any).lined = false;
    if (!(man as any).lined) {
      if (back > 8 && Math.abs(latF) < 3) { (man as any).lined = true; (man as any).linedT = time; }
      else { (a as any).boardInto = -1; a.pursuit = false; this.drive(a, lineX + bx * 4, lineZ + bz * 4); a.arriveR = 3; a.speedCap = dLine < 40 ? 5 : 12; return; }
    }
    // Then up the ramp on its own wheels and along the hold floor to its stowage spot, at a crawl: pure pursuit of a
    // point a few metres ahead on the aircraft's centreline (the airframe is not an obstacle now: it is where it goes).
    VS.holdPoint(plane, v, P3V);
    const ahead = Math.min(-((v.pos.x - P3V.x) * fx + (v.pos.z - P3V.z) * fz) + 0, 999); // (distance to the spot)
    const lead = Math.min(6, ahead + 3);
    const lat = (v.pos.x - P3V.x) * fz - (v.pos.z - P3V.z) * fx;
    const cx = P3V.x - fx * (ahead - lead), cz = P3V.z - fz * (ahead - lead);
    (a as any).boardInto = plane.id;
    this.drive(a, cx, cz); a.pursuit = true; a.arriveR = 0.5; a.speedCap = back > 2 ? 3 : 2.2;
    const along = (v.pos.x - P3V.x) * fx + (v.pos.z - P3V.z) * fz;
    const floorY = plane.pos.y - plane.def.ride + plane.def.rampDeck.floor;
    const aboard = Math.abs(lat) < 1.0 && v.pos.y - (v.def as any).ride > floorY - 0.35;
    if (aboard && along > -0.5) {
      // In the hold on its spot: brakes on, lashed down; the driver gets out and takes a seat in the cabin.
      v.controls.throttle = 0; v.controls.brake = true;
      VS.loadCargo(plane, v, 'parked');
      this.crewCall(plane, 'vehaboard', `${(v.def as any).label ? (v.def as any).label.split(' ')[0] : 'vehicle'} driven aboard, chocked and chained.`, 60);
      (man as any).lined = false; (a as any).boardInto = -1;
      this.stats.driveAboard++;
      return;
    }
    // Wedged on the ramp or against a wall for a long time: the load crew winches it in.
    if (time - ((man as any).linedT || time) > 45) {
      plane.holdDoors(4);
      VS.loadCargo(plane, v, true);
      (man as any).lined = false; (a as any).boardInto = -1;
      this.stats.winched++;
    }
  }

  /**
   * Fixed-wing recovery: approach and land on the home runway (or a nearer friendly strip), roll out, taxi along
   * the centreline abeam the stand, across to the taxiway and the hangar door, into the stand, where the ground
   * crew turns it round. RETURN sets it up; LAND flies it (see flyJet).
   */
  private ctlLanding(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
  if (man.mode === VMode.RETURN) {
      // Home, or the nearest runway we can use if home is far and one is closer.
      // Home runway by default; a friendly airstrip only when home is far and the strip is long enough.
      const runways = (this.game.map as any).runways as any[];
      const homeRw = runways.find((r: any) => r.team === v.team) || null;
      // Where to land (Q1–Q6): home (full service in the hangar) or a forward airstrip at a flag we hold, when it
      // saves a long flight or the aircraft is hurt, the strip is quiet, and long enough for this aircraft.
      const hurt = v.health < v.def.health * 0.4;
      const D = this.delib.begin(v.id, time, hash01(v.id, 13), hurt ? 0.8 : 0);
      const dist = (r: any) => Math.hypot((r.x0 + r.x1) / 2 - v.pos.x, (r.z0 + r.z1) / 2 - v.pos.z);
      const dHome = homeRw ? dist(homeRw) : 1e9;
      // Diversion score: nearness × runway integrity (craters) × (1 − threat at the strip); home counts half again
      // (rearm, refuel and repair only there) unless the aircraft is hurt and needs the nearest strip.
      const integrity = (r: any) => Math.max(0, 1 - (r.craters ? r.craters.length : 0) / 3);
      const threat = (r: any) => Math.min(1, this.enemiesNear(v.team, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, 300) / 4);
      const score = (r: any) => (1 / (1 + dist(r) / 1000)) * integrity(r) * (1 - threat(r)) * (r === homeRw && !hurt ? 1.5 : 1);
      const homeShut = !homeRw || integrity(homeRw) < 1;
      for (let i = 0; i < runways.length; i++) {
        const r = runways[i];
        if (r === homeRw || this.usableRunway(v.team, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, 5) === r) D.propose(i, score(r) * 1000);
      }
      let rw: any = null;
      // A carrier's jet recovers to its own deck while the ship is afloat and the flight deck works (naval-air.js).
      const deckRw = (this.game as any).navalAir ? (this.game as any).navalAir.deckRunway(v) : null;
      if (deckRw) {
        D.none();
        a.taxiX = v.spawn.x; a.taxiZ = v.spawn.z;
        a.landRw = deckRw; a.landPhase = ''; a.landed = false;
        man.tx = a.taxiX; man.tz = a.taxiZ; man.runIn = false;
        (man as any).taxiQ = []; (a as any).taxiVia = null;
        man.setMode(VMode.LAND, time);
        return;
      }
      for (let i = D.next(); i >= 0; i = D.next()) {
        const r = runways[i];
        // Milestone 5: a cratered runway fails Q4 (outcome) — divert to another strip if there is one.
        const cratered = integrity(r) < 1;
        if (cratered) this.stats.runwayDiverts++;
        const ok = r === homeRw ? D.check(true, true, true, !cratered, true)
          : D.check(true, hurt || homeShut || dHome - dist(r) > 500, threat(r) < 0.5,
            r.len >= (man.archetype === A.TRANSPORT_PLANE ? 380 : 340) && !cratered, true);
        if (ok === 0) { rw = r; D.choose(i); break; }
      }
      if (!rw) { D.none(); rw = homeRw; }
      const home = rw && rw.team === v.team;
      if (home || !rw) { a.taxiX = v.spawn.x; a.taxiZ = v.spawn.z; }
      else {
        // Forward airstrip: park on its apron socket (airfield-graph.js; the next departure taxis out from there).
        const G = airfieldGraph(rw), k = nearestNode(G, rw.x0, rw.z0, 'sa');
        const P = k >= 0 ? G.nodes[k] : { x: rw.x0 + rw.dx * 45 - rw.dz * 24, z: rw.z0 + rw.dz * 45 + rw.dx * 24 };
        a.taxiX = P.x; a.taxiZ = P.z; this.stats.forwardLandings++;
      }
      const onGround = (v as any).grounded > 0 && v.altitude < 1.5;
      if (onGround && !a.landRw && !home) { a.jetMode = 0; return; } // still on a strip after unloading: take off first
      // (on the ground at home already, a stood-down job: straight to the taxi in)
      if (rw) { a.landRw = this.landingOn(rw, a.taxiX, a.taxiZ); a.landPhase = onGround ? 'taxi' : ''; a.landed = false; }
      // Taxi in: along the centreline to abeam the stand, across to the taxiway, to the hangar door, into the
      // stand (home); elsewhere just off the runway.
      man.tx = a.taxiX; man.tz = a.taxiZ; man.runIn = false;
      let q: { x: number; z: number }[] = [];
      const route = rw ? taxiInRoute(rw, v.pos.x, v.pos.z, a.taxiX, a.taxiZ) : null;
      if (route && route.length) {
        // Over the airfield's sockets: turn-off on the centreline, taxiway, door, stand.
        q = route; this.stats.graphTaxiIns++;
        (a as any).taxiVia = q.slice();
        const first = q.shift()!;
        a.taxiX = first.x; a.taxiZ = first.z; man.runIn = true;
      } else if (rw) {
        const t = clamp((a.taxiX - rw.x0) * rw.dx + (a.taxiZ - rw.z0) * rw.dz, 30, rw.len - 30);
        const lat = (a.taxiX - rw.x0) * -rw.dz + (a.taxiZ - rw.z0) * rw.dx, sg = Math.sign(lat) || 1;
        const at = (al: number, la: number) => ({ x: rw.x0 + rw.dx * al - rw.dz * la, z: rw.z0 + rw.dz * al + rw.dx * la });
        q.push(at(t, 0));
        if (home && Math.abs(lat) > TAXIWAY_LAT + 6) { q.push(at(t, sg * TAXIWAY_LAT), at(t, sg * (TAXIWAY_LAT + 13))); }
        q.push({ x: man.tx, z: man.tz });
        (a as any).taxiVia = q.slice();
        const first = q.shift()!;
        a.taxiX = first.x; a.taxiZ = first.z; man.runIn = true;
      }
      (man as any).taxiQ = q;
      man.setMode(VMode.LAND, time);
      return;
  }
  {
      a.jetMode = 0;
      if (!a.landRw) { man.setMode(VMode.RETURN, time); return; }
      const tq = (man as any).taxiQ as { x: number; z: number }[] | undefined;
      if (a.landed && tq && tq.length) { const p = tq.shift()!; a.taxiX = p.x; a.taxiZ = p.z; a.landed = false; return; }
      if (a.landed && man.runIn) { man.runIn = false; a.taxiX = man.tx; a.taxiZ = man.tz; a.landed = false; return; }
      if (a.landed || (a.landPhase === 'taxi' && time - man.modeTime > 240)) {
        // On its stand in the hangar: the ground crew turns it round, nose to the door, for the next sortie.
        // (a tug pushes it onto its mark and turns it there at walking pace: no snap)
        if (a.landed && Math.hypot(v.pos.x - v.spawn.x, v.pos.z - v.spawn.z) < 12 && !(v as any).spawn.ship) {
          (a as any).tug = { q: [{ x: v.spawn.x, z: v.spawn.z }, { x: v.spawn.x, z: v.spawn.z, yaw: v.spawn.yaw }], i: 0, speed: 1.2, rate: 0.3, back: false };
          this.stats.pushbacks++;
        }
        a.landRw = null; a.landPhase = ''; a.landed = false; this.stats.planeLandings++;
        man.planeJob = ''; man.setMode(VMode.PARKED, time); man.idleSince = time;
      }
      return;
    }
  }

  /**
   * Combat-jet sortie cycle: after SORTIE_S airborne (fuel), or badly damaged, and not in the middle of a strike
   * run, it returns, lands and taxis into its hangar; there it is rearmed and refuelled (TURNAROUND_S) and sent
   * off again. Returns true while it has control.
   */
  private sortie(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
    const sm = man as any, vv = v as any;
    if (man.mode === VMode.RETURN || man.mode === VMode.LAND) {
      a.jetHold = false;
      this.ctlLanding(v, man, a, time);
      if ((man.mode as number) === VMode.PARKED) {
        for (const w of vv.weapons) w.refill();
        sm.turnUntil = time + TURNAROUND_S;
      }
      return true;
    }
    if (sm.turnUntil > 0) {
      // Turnaround in the hangar: engines off, brakes on.
      if (time < sm.turnUntil && vv.grounded > 0) { a.jetHold = true; man.setMode(VMode.PARKED, time); return true; }
      sm.turnUntil = 0; a.jetHold = false;
    }
    const airborne = !(vv.grounded > 0) && v.altitude > 20;
    // Stuck on the ground (an aborted take-off run off the end of the strip, wedged at a taxiway corner) and not
    // parked: after 90 s without moving 5 m the ground crew tows it back to its stand for a turnaround (not while it waits for clearance on its own stand), so it
    // neither holds the tower's runway slot nor blocks the aircraft queued behind it.
    // (Not while it waits its turn for the runway — at the hold-short point or queued on the taxiway behind one:
    // that is the tower's queue, and a tow back to the stand only sent it to the back of it again.)
    const atcQ = (this.game as any).atc, atcS = atcQ ? atcQ.side[atcQ._team(v)] : null;
    // (but one wedged nose to nose with another aircraft on the taxiway — 30 s held by it — is towed clear; of such a
    // pair only one: the other's tow frees the way)
    const blockBy = (a as any).gBlockBy, wedged = (a as any).gBlockT > 30 && !!blockBy && blockBy.isAircraft;
    const queued = !!atcS && atcS.depQ.has(v) && atcS.holder !== v && !wedged;
    if (wedged && blockBy.driver && blockBy.driver.ai && blockBy.driver.ai.tug) sm.gStillT = time;
    if (vv.grounded > 0 && man.mode !== VMode.PARKED && !a.jetHold && Math.hypot(v.pos.x - vv.spawn.x, v.pos.z - vv.spawn.z) > 25) {
      if (!(sm.gStillT > 0) || queued || Math.hypot(v.pos.x - sm.gStillX, v.pos.z - sm.gStillZ) > 5) { sm.gStillT = time; sm.gStillX = v.pos.x; sm.gStillZ = v.pos.z; }
      else if (time - sm.gStillT > (wedged ? 35 : 90)) {
        // A tug tows it (3 m/s, nose-first) back to its stand along the taxiway at home; at a forward strip onto
        // the strip's centreline near its threshold, lined up for the next departure.
        const sp = vv.spawn, aa = a as any, q: { x: number; z: number; yaw?: number }[] = [];
        const rws = this.game.map.runways || [];
        let rw: any = null, rd = 1e18;
        for (const r of rws) { const d = ((r.x0 + r.x1) / 2 - v.pos.x) ** 2 + ((r.z0 + r.z1) / 2 - v.pos.z) ** 2; if (d < rd) { rd = d; rw = r; } }
        if (rw && rw.team < 0 && rd < 600 * 600) {
          const al = 30; q.push({ x: rw.x0 + rw.dx * al, z: rw.z0 + rw.dz * al }, { x: rw.x0 + rw.dx * al, z: rw.z0 + rw.dz * al, yaw: rw.yaw });
        } else {
          const hr = rws.find((r: any) => r.team === v.team);
          const tr = hr ? towRoute(hr, v.pos.x, v.pos.z, sp.x, sp.z) : null;
          if (tr) { for (const pt of tr) q.push(pt); q.pop(); }
          else if (hr) {
            const at = (al: number, la: number) => ({ x: hr.x0 + hr.dx * al - hr.dz * la, z: hr.z0 + hr.dz * al + hr.dx * la });
            const t = clamp((sp.x - hr.x0) * hr.dx + (sp.z - hr.z0) * hr.dz, 30, hr.len - 30), lat = (sp.x - hr.x0) * -hr.dz + (sp.z - hr.z0) * hr.dx, sg = Math.sign(lat) || 1;
            const mal = clamp((v.pos.x - hr.x0) * hr.dx + (v.pos.z - hr.z0) * hr.dz, 30, hr.len - 30);
            q.push(at(mal, sg * TAXIWAY_LAT), at(t, sg * TAXIWAY_LAT), at(t, sg * (TAXIWAY_LAT + 13)));
          }
          q.push({ x: sp.x, z: sp.z }, { x: sp.x, z: sp.z, yaw: sp.yaw });
        }
        aa.tug = { q, i: 0, speed: 3, rate: 0.35, back: false };
        aa.depart = null; aa.rotateT = 0; a.landRw = null; a.landPhase = ''; a.jetMode = 0; a.jetHold = true;
        if (man.msg) { this.radio.release(man.msg, 'aircraft towed back to its stand'); man.msg = null; }
        sm.gStillT = 0; sm.airSince = -1; sm.turnUntil = time + 30;
        man.setMode(VMode.PARKED, time);
        this.stats.groundTows++;
        return true;
      }
    } else sm.gStillT = 0;
    if (!airborne) { sm.airSince = -1; return false; }
    if (!(sm.airSince >= 0)) { sm.airSince = time; sm.shot0 = this.pilotShots(vv); }
    // Fuel: SORTIE_S airborne brings it to the 30 % reserve. Ordnance: a sortie carries two loads of each of the
    // pilot's weapons; at 20 % left it goes home to rearm. Above both it keeps taking taskings (no idle holding).
    const fuel = time - sm.airSince > SORTIE_S, hurt = vv.health < vv.def.health * 0.4;
    const load = this.sortieLoad(vv), ord = load > 0 ? 1 - (this.pilotShots(vv) - sm.shot0) / load : 1, dry = ord <= 0.2;
    if (dry && !sm.dryLogged) { sm.dryLogged = true; this.stats.rtbOrdnance++; }
    if ((fuel || hurt || dry) && !(man.msg && man.mode === VMode.ATTACK && !hurt && !dry)) {
      sm.dryLogged = false;
      if (man.msg) { this.radio.release(man.msg, 'aircraft returning to base'); man.msg = null; }
      sm.airSince = -1;
      man.setMode(VMode.RETURN, time);
      this.ctlLanding(v, man, a, time);
      return true;
    }
    return false;
  }

  /**
   * Two-ship flights: an airborne strike aircraft or fighter with no flight pairs with the nearest airborne one of
   * its kind on its side within 1.5 km (the lower id leads); a flight breaks up when either is down, landing or
   * going home. The same rule for both sides.
   */
  private jetFlights(list: VehicleLike[]): void {
    const up = (v: any, m: VehicleManifest) => v.alive && v.occupied && !(v.grounded > 0) && v.altitude > 30 && m.mode !== VMode.RETURN && m.mode !== VMode.LAND && m.mode !== VMode.MAYDAY;
    for (let i = 0; i < list.length; i++) {
      const m = this.manifests[i];
      if (m.wingLead < 0) continue;
      const L = list[m.wingLead], lm = this.manifests[m.wingLead];
      if (!up(list[i], m) || !L || !up(L, lm) || L.team !== list[i].team) { lm.hasWing = false; m.wingLead = -1; this.stats.flightsSplit++; }
    }
    for (let i = 0; i < list.length; i++) {
      const v = list[i], m = this.manifests[i];
      if ((m.archetype !== A.STRIKE_JET && m.archetype !== A.FIGHTER) || m.wingLead >= 0 || m.hasWing || !up(v, m)) continue;
      let best = -1, bd = 1500 * 1500;
      for (let j = 0; j < list.length; j++) {
        const o = list[j], om = this.manifests[j];
        if (j === i || om.archetype !== m.archetype || om.wingLead >= 0 || om.hasWing || o.team !== v.team || !up(o, om)) continue;
        const d = (o.pos.x - v.pos.x) ** 2 + (o.pos.z - v.pos.z) ** 2;
        if (d < bd) { bd = d; best = j; }
      }
      if (best < 0) continue;
      const lead = Math.min(i, best), wing = Math.max(i, best);
      this.manifests[wing].wingLead = lead; this.manifests[lead].hasWing = true; this.stats.flightsFormed++;
    }
  }

  /**
   * Wingman: with no tasking of its own it joins its lead's — the lead's strike (its own passes on an axis swung
   * 40°, cleared hot by the lead's ticket) or the lead's air target — and otherwise flies a loose trail on the
   * lead's wing (jetMode 3). Returns true while it has control.
   */
  private flyWing(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
    if (man.wingLead < 0 || man.msg) return false;
    const L = this.game.vehicles.list[man.wingLead], lm = this.manifests[man.wingLead], la = L.driver && (L.driver as any).ai;
    if (!la) return false;
    const t = a.target;
    if (t && t.kind === 'vehicle' && t.isAircraft && a.targetVisible) return false; // its own fight
    const aa = a as any;
    if (lm.mode === VMode.ATTACK && lm.msg && man.archetype === A.STRIKE_JET) {
      const c = Math.cos(0.7), s = Math.sin(0.7);
      a.jetMode = 1; a.jetX = la.jetX; a.jetZ = la.jetZ;
      a.jetVX = la.jetVX * c - la.jetVZ * s; a.jetVZ = la.jetVX * s + la.jetVZ * c;
      a.artyX = la.artyX; a.artyY = la.artyY; a.artyZ = la.artyZ; a.artyUntil = time + 1;
      if (L.seats[0] && v.seats[0] && lm.msg.targetIdx >= 0) this.engine.cue(v.seats[0].id, lm.msg.targetIdx, lm.msg.x, lm.msg.y, lm.msg.z);
      if (man.mode !== VMode.ATTACK) { man.setMode(VMode.ATTACK, time); this.stats.wingStrikes++; }
      return true;
    }
    const lt = la.target;
    if (lt && lt.kind === 'vehicle' && lt.isAircraft && lt.alive && v.seats[0]) {
      this.engine.cue(v.seats[0].id, this.engine.index(lt), lt.pos.x, lt.pos.y, lt.pos.z);
      if (!aa.wingEngT || time - aa.wingEngT > 10) { aa.wingEngT = time; this.stats.wingEngages++; }
    }
    a.jetMode = 3; aa.formLead = L;
    man.setMode(VMode.SUPPORT, time);
    return true;
  }

  /** Rounds fired by the pilot's own weapons (seat 0, fixed mounts) since the aircraft was built. */
  private pilotShots(v: any): number {
    let n = 0;
    const ms = v.def.mounts;
    for (let i = 0; i < ms.length; i++) if (ms[i].seat === 0 && !(ms[i].turnRate > 0)) n += v.weapons[i].shot | 0;
    return n;
  }

  /** A sortie's ordnance: two loads of each of the pilot's own weapons. */
  private sortieLoad(v: any): number {
    let n = 0;
    const ms = v.def.mounts;
    for (let i = 0; i < ms.length; i++) if (ms[i].seat === 0 && !(ms[i].turnRate > 0)) n += (v.weapons[i].def.mag || 0) * 2;
    return n;
  }

  /**
   * STRIKE JET: loiter cap over the friendly side until a CAS ticket, then an
   * angled dive along the requester's marked vector, weapons release after a
   * danger-close check, pull-out with flares, back to the cap.
   */
  /**
   * Standoff SEAD with an anti-radiation missile: run in on the emitter, shoot from ~1.45 km (outside its 1 km
   * envelope) while its radar is lit, crank away while the missile flies. A radar that goes dark is held off at the
   * edge (the crew is displacing); after the shot or 15 s of silence the strike goes in through the gap.
   * Returns false once the ARM part is done (out of missiles, or finished): the caller falls back to its tasking.
   */
  private armSead(v: VehicleLike, man: VehicleManifest, a: AgentLike, e: any, time: number): boolean {
    const sm = man as any, ws = (v as any).weapons as any[];
    let w: any = null;
    for (let i = 0; i < ws.length; i++) if (ws[i].def.homing === 'arm') { w = ws[i]; break; }
    if (!w) return false;
    if (sm.armE !== e) { sm.armE = e; sm.armShot0 = w.shot | 0; sm.armAt = 0; sm.armDarkT = 0; this.stats.armRuns++; }
    if ((w.shot | 0) > sm.armShot0) { sm.armShot0 = w.shot | 0; sm.armAt = time; this.stats.armShots++; }
    const dx = e.pos.x - v.pos.x, dz = e.pos.z - v.pos.z, d = Math.max(1, Math.hypot(dx, dz)), ux = dx / d, uz = dz / d;
    const side = (v.id & 1) ? 1 : -1;
    (a as any).armT = null;
    a.jetMode = 2; a.jetAlt = 230; a.artyUntil = 0;
    if (sm.armAt && time - sm.armAt < 9) {
      // Crank: 70° off the line, keeping the emitter in view, while the missile flies.
      const cx = -uz * side, cz = ux * side;
      a.jetX = v.pos.x + (cx * 0.94 - ux * 0.34) * 900; a.jetZ = v.pos.z + (cz * 0.94 - uz * 0.34) * 900;
      a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw);
      return true;
    }
    if (sm.armAt) { sm.seadDone = e; sm.sead = null; sm.seadPasses = 0; sm.armE = null; return false; }   // shot taken: go in now
    if (w.ammo <= 0) return false;
    if (e.radarOn === false && d < 1650) {
      // Dark: orbit at the edge of its envelope, waiting for it to light up; after 15 s, take the gap.
      if (!sm.armDarkT) sm.armDarkT = time;
      if (time - sm.armDarkT > 15) { sm.seadDone = e; sm.sead = null; sm.armE = null; return false; }
      const R = 1500, cx = -uz * side, cz = ux * side;
      a.jetX = e.pos.x - ux * R + cx * 500; a.jetZ = e.pos.z - uz * R + cz * 500;
    } else {
      sm.armDarkT = 0;
      a.jetX = e.pos.x; a.jetZ = e.pos.z;
      if (d < 1600) (a as any).armT = e;
    }
    a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw);
    return true;
  }

  private ctlStrikeJet(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    (a as any).armT = null;
    if (this.sortie(v, man, a, time)) return;
    (a as any).formLead = null;
    const terrain = this.game.map.terrain;
    if (!man.msg || !this.radio.holds(man.msg, v.id, man.msgId)) {
      man.msg = null;
      if (time > man.evadeUntil) {
        // (anywhere on the map: a strike aircraft with fuel and ordnance takes the next tasking instead of holding)
        man.msg = this.take(v, man, RadioType.CAS_REQUEST, 2600, time);
        // Under an enemy base's SAM umbrella: not a job for a strike aircraft (hand it back for artillery).
        const AS0 = (this.game as any).airspace;
        if (man.msg && AS0 && AS0.threatAt(v.team, man.msg.x, man.msg.z, ['base']) > 0.5) {
          this.radio.release(man.msg, 'target under enemy base air defence'); man.msg = null; man.evadeUntil = time + 12; AS0.stats.casHeld++;
        }
        if (man.msg) { man.msgId = man.msg.id; man.passes = 0; (man as any).passBase = (a as any).cas ? (a as any).cas.passes : 0; man.setMode(VMode.ATTACK, time); }
      }
    }
    if (!man.msg && this.flyWing(v, man, a, time)) return;
    if (man.msg && man.mode === VMode.ATTACK) {
      const m = man.msg;
      if (m.targetIdx >= 0) {
        const e = this.engine.entity(m.targetIdx);
        if (!e.alive) { this.radio.complete(m, 'target destroyed'); man.msg = null; man.setMode(VMode.LOITER, time); return; }
        m.x = e.pos.x; m.y = e.pos.y; m.z = e.pos.z;
        if (v.seats[0]) this.engine.cue(v.seats[0].id, m.targetIdx, m.x, m.y, m.z);
      }
      // Danger close: abort the run if friendlies are at the impact point; the second time it is called off
      // (the requester hears why) instead of being picked up and aborted again until it times out.
      if (this.friendliesNear(v.team, m.x, m.z, 25) > 0) {
        if (m.handbacks >= 1) this.radio.callOff(m, 'friendlies too close to the target', time);
        else this.radio.release(m, 'run aborted: friendlies at the target');
        man.msg = null; man.evadeUntil = time + 15; man.setMode(VMode.LOITER, time);
        a.jetMode = 0; return;
      }
      if (!this.radio.extend(m, time, 120, man.passes > 0 ? `strike run ${man.passes + 1} of 3` : 'strike aircraft inbound')) {
        this.radio.release(m, 'aircraft could not complete the runs in time'); man.msg = null; man.evadeUntil = time + 20; man.setMode(VMode.LOITER, time); a.jetMode = 0; return;
      }
      const vlen = Math.hypot(m.vx, m.vz);
      a.jetMode = 1; a.jetX = m.x; a.jetZ = m.z;
      // SEAD: a known enemy SAM / SPAAG covering the target is attacked first (it would shoot the strike down on
      // its run). Its passes do not count toward the tasking's three.
      const AS = (this.game as any).airspace, sm = man as any, Cs = (a as any).cas;
      if (AS) {
        AS.noteWork(v.team, m.x, m.z);
        if (!sm.sead || !sm.sead.alive || time > sm.seadUntil) {
          const sv = AS.coverBy(v.team, m.x, m.z);
          if (sv && sv !== sm.seadDone) { sm.sead = sv; sm.seadUntil = time + 60; AS.stats.sead++; } else sm.sead = null;
        }
        if (sm.sead && sm.sead.alive && this.armSead(v, man, a, sm.sead, time)) {
          this.radio.extend(m, time, 120, 'SEAD: anti-radiation shot on the enemy SAM radar');
          return;
        }
        if (sm.sead && sm.sead.alive) {
          const e = sm.sead;
          a.jetX = e.pos.x; a.jetZ = e.pos.z; a.artyX = e.pos.x; a.artyY = e.pos.y; a.artyZ = e.pos.z; a.artyUntil = time + 1;
          a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw); a.jetAlt = 220;
          if (Cs && Cs.passes - sm.passBase > man.passes) { sm.passBase = Cs.passes - man.passes; sm.seadPasses = (sm.seadPasses || 0) + 1; }
          if (sm.seadPasses >= 2) { sm.seadDone = e; sm.sead = null; sm.seadPasses = 0; }
          this.radio.extend(m, time, 120, 'suppressing enemy air defence first');
          return;
        } else if (sm.sead) { sm.seadDone = sm.sead; sm.sead = null; sm.seadPasses = 0; }
      }
      a.jetVX = vlen > 1 ? m.vx / vlen : Math.sin(v.yaw); a.jetVZ = vlen > 1 ? m.vz / vlen : Math.cos(v.yaw);
      a.jetAlt = 220;
      a.artyX = m.x; a.artyY = m.y; a.artyZ = m.z; a.artyUntil = time + 1;
      const d = Math.hypot(m.x - v.pos.x, m.z - v.pos.z);
      if (d < 500) this.radio.addDangerZone(v.team, m.x, m.z, 22, time + 6, time);
      if (time < a.jetPullUntil && d < 300) this.flares(v, time);
      // Passes are counted by the pilot's attack (cas.js: a dive through the release window to the pull-out).
      const C = (a as any).cas;
      if (C && C.passes - (man as any).passBase > man.passes) {
        man.passes = C.passes - (man as any).passBase;
        if (man.passes >= 3) { this.radio.complete(m, 'strike delivered (3 runs)'); man.msg = null; man.setMode(VMode.LOITER, time); this.stats.casChained++; }
      }
      return;
    }
    // Loiter cap between the nearest friendly flag and the front.
    man.setMode(VMode.LOITER, time);
    const f = man.objective;
    a.jetMode = 0; a.jetAlt = 250; a.artyUntil = 0;
    const own = this.nearestOwnFlag(v);
    a.jetX = f ? (own ? (f.x + own.x) / 2 : f.x) : 0;
    a.jetZ = f ? (own ? (f.z + own.z) / 2 : f.z) : 0;
    void terrain;
  }

  /**
   * FIGHTER: combat air patrol over the front at altitude, intercepting
   * hostile air in priority order (fighter → strike jet → attack helicopter →
   * transport helicopter) with throttle managed for energy.
   */
  private ctlFighter(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    if (this.sortie(v, man, a, time)) return;
    (a as any).formLead = null;
    const t = a.target;
    // No chasing over the enemy's SAMs: a target deep in known enemy SAM cover (more than one launcher's worth,
    // and further in than we are) is left to it; the fighter goes back to its CAP station.
    const AS0 = (this.game as any).airspace;
    const deep = !!(t && AS0 && t.kind === 'vehicle' && t.isAircraft && AS0.threatAt(v.team, t.pos.x, t.pos.z, ['sam', 'base']) > 1.1
      && AS0.threatAt(v.team, t.pos.x, t.pos.z, ['sam', 'base']) > AS0.threatAt(v.team, v.pos.x, v.pos.z, ['sam', 'base']) - 0.2);
    if (deep) { (a as any).noChase = time + 4; (man as any).bugOuts = ((man as any).bugOuts || 0) + 1; AS0.stats.bugOuts = (AS0.stats.bugOuts || 0) + 1; }
    if (t && !deep && t.kind === 'vehicle' && t.isAircraft) {
      // In sight: the pilot's BFM (jetMode 0 → bfm.js). Not in sight (a radar / radio contact): intercept course to
      // where it is, at its height (jetMode 2 is a point-to-point leg; it was also used for the fight itself, so
      // fighters flew to the contact point instead of fighting).
      if (a.targetVisible) a.jetMode = 0;
      else { a.jetMode = 2; a.jetX = t.pos.x; a.jetZ = t.pos.z; a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw); a.jetAlt = Math.max(150, t.altitude); }
      man.setMode(VMode.ATTACK, time); return;
    }
    if (this.flyWing(v, man, a, time)) return;
    man.setMode(VMode.LOITER, time);
    const f = man.objective;
    a.jetMode = 0; a.jetAlt = 300;
    // Combat air patrol (airspace.js): the contested sky that matters most — where hostile aircraft have been,
    // over friendly strike work, near the front — outside known enemy SAM cover. Re-picked every 20 s.
    const AS = (this.game as any).airspace, sm = man as any;
    if (AS && (!(sm.capT > time) || !sm.capP)) {
      const P = sm.capP || (sm.capP = [0, 0]);
      if (AS.capPoint(v.team, P, v.pos.x, v.pos.z)) { sm.capT = time + 20; AS.stats.capMoves++; } else sm.capP = null;
    }
    if (sm.capP) { a.jetX = sm.capP[0]; a.jetZ = sm.capP[1]; }
    else { a.jetX = f ? f.x : 0; a.jetZ = f ? f.z : 0; }
  }

  // ================================================================= Milestone 4: air operations

  /**
   * cargoManifestLink: once an air-dropped light vehicle is down, its assigned driver and gunner are booked into
   * their seats (seat tickets) so the stick crews its own vehicle instead of leaving it on the drop zone.
   */
  private cargoLinks(time: number): void {
    const list = this.game.vehicles.list, soldiers = this.game.soldiers;
    for (let i = 0; i < list.length; i++) {
      const v = list[i], L = (v as any).cargoManifestLink;
      if (!L || L.linked || !v.alive || v.altitude > 2 || (v as any).cargoOf || (v as any).sliding) continue;
      const man = this.manifests[i];
      const book = (id: number, seat: number) => {
        if (id < 0 || seat < 0 || seat >= v.seats.length || v.seats[seat] || man.ticket[seat] >= 0) return;
        const s = soldiers[id];
        if (s.alive && !s.vehicle && !s.parachute && this.st.ticket[s.id] < 0) this.reserve(s, v, seat, L.assignedSquadId, time);
      };
      book(L.assignedDriverNpcId, 0);
      let gunSeat = -1;
      for (let k = 1; k < v.seats.length; k++) if (man.seatRole[k] === SeatRole.GUNNER) { gunSeat = k; break; }
      book(L.assignedGunnerNpcId, gunSeat);
      if (v.seats[0]) { L.linked = true; this.stats.cargoLinked++; }
    }
  }

  /** Known enemy air defence (SAM / SPAAG / radar) within 1.5 km of the route to (x, z). */
  private aaAlong(v: VehicleLike, x: number, z: number, time: number): boolean {
    const list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const e = list[i], arch = this.manifests[i].archetype;
      if (!e.alive || e.team === v.team || !(arch === A.SAM || arch === A.SPAAG)) continue;
      if (!this.crewSawAny(v.team, e, time)) continue;
      const dx = x - v.pos.x, dz = z - v.pos.z, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((e.pos.x - v.pos.x) * dx + (e.pos.z - v.pos.z) * dz) / L2));
      if (Math.hypot(v.pos.x + dx * t - e.pos.x, v.pos.z + dz * t - e.pos.z) < 1500) return true;
    }
    return false;
  }

  /** Our side has an observation on vehicle e (the observation board). */
  private crewSawAny(team: number, e: VehicleLike, time: number): boolean {
    const B = (this.game as any).ai && (this.game as any).ai.board;
    if (!B) return false;
    for (let i = 0; i < B.cap; i++) if (B.team[i] === team && time - B.last[i] < 120 && (B.x[i] - e.pos.x) ** 2 + (B.z[i] - e.pos.z) ** 2 < 80 * 80) return true;
    return false;
  }

  /**
   * MAYDAY: a helicopter below 25 % hull calls it on the air net and autorotates to the nearest flat clearing on
   * the way to friendly lines, lands, and the crew and passengers get out; a CSAR beacon goes up (air-net packet +
   * an extraction request) and the crew waits for pick-up.
   */
  private declareMayday(v: VehicleLike, man: VehicleManifest, time: number): void {
    man.mayday = true; this.stats.mayday++;
    (this.game as any).bus.emit('mayday', v, false);
    const T = this.game.map.terrain;
    const home = (this.game.capture.flags as any[]).find((f) => f.base && f.owner === v.team) || null;
    let bx = v.pos.x, bz = v.pos.z, bs = -1e9;
    for (let k = 0; k < 24; k++) {
      const a = k * Math.PI / 12, r = 120 + (k % 3) * 120, x = v.pos.x + Math.sin(a) * r, z = v.pos.z + Math.cos(a) * r;
      if (!T.inBounds(x, z, 30) || T.height(x, z) < 0.5 || this.game.nav.blocked(x, z, true)) continue;
      let flat = true; const h = T.height(x, z);
      for (let j = 0; j < 6 && flat; j++) if (Math.abs(T.height(x + Math.cos(j) * 8, z + Math.sin(j) * 8) - h) > 1.4) flat = false;
      if (!flat) continue;
      const toward = home ? -Math.hypot(home.x - x, home.z - z) / 200 : 0;
      const s = toward - r / 400 - this.foliage.at(x, z) * 2;
      if (s > bs) { bs = s; bx = x; bz = z; }
    }
    man.maydayX = bx; man.maydayZ = bz;
    if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.release(man.msg, 'MAYDAY');
    man.msg = null;
    const net = (this.game as any).ai && (this.game as any).ai.airNet;
    if (net) net.send(net.T.MAYDAY, v.team, v.driver ? v.driver.id : -1, v.id, bx, bz, 4, time);
    man.setMode(VMode.MAYDAY, time);
  }

  /** Crews that ejected from fixed-wing aircraft, until they are on the ground (CSAR beacon at the landing point). */
  private readonly ejected: { s: any; v: number; team: number }[] = [];
  private readonly airSelfAt = new Float32Array(2);

  private declareFixedWingMayday(v: VehicleLike, man: VehicleManifest, time: number): void {
    man.mayday = true; this.stats.mayday++; this.stats.maydayFixedWing++;
    (this.game as any).bus.emit('mayday', v, true);
    if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.release(man.msg, 'MAYDAY');
    man.msg = null;
    const net = (this.game as any).ai && (this.game as any).ai.airNet;
    if (net) net.send(net.T.MAYDAY, v.team, v.driver ? v.driver.id : -1, v.id, v.pos.x, v.pos.z, 4, time);
  }

  private tickEjections(time: number): void {
    const list = this.game.vehicles.list, net = (this.game as any).ai && (this.game as any).ai.airNet;
    for (let k = this.ejected.length - 1; k >= 0; k--) {
      const e = this.ejected[k], s = e.s;
      if (!s.alive || s.vehicle) { this.ejected.splice(k, 1); continue; }
      if (!s.grounded || s.parachute) continue;
      this.ejected.splice(k, 1);
      const v = list[e.v] as any;
      if (v && !(v.csar && time - v.csar.t < 240)) v.csar = { x: s.pos.x, z: s.pos.z, t: time, team: e.team };
      if (net) net.send(net.T.CSAR, e.team, s.id, e.v, s.pos.x, s.pos.z, 4, time);
      this.radio.publish(RadioType.EXTRACT_REQUEST, e.team, s.id, s.squad ? s.squad.id : -1, s.pos.x, s.pos.y, s.pos.z, -1, 4, time);
      this.stats.csarBeacons++;
    }
  }

  private ctlMayday(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    a.heliLand = true; a.heliTransit = false; this.drive(a, man.maydayX, man.maydayZ);
    if (!a.landed) return;
    this.stats.maydayLanded++;
    const pilot = v.driver;
    const net = (this.game as any).ai && (this.game as any).ai.airNet;
    if (net) net.send(net.T.CSAR, v.team, pilot ? pilot.id : -1, v.id, v.pos.x, v.pos.z, 4, time);
    if (pilot) this.radio.publish(RadioType.EXTRACT_REQUEST, v.team, pilot.id, pilot.squad ? (pilot.squad as any).id : -1, v.pos.x, v.pos.y, v.pos.z, -1, 4, time);
    (v as any).csar = { x: v.pos.x, z: v.pos.z, t: time, team: v.team };
    this.bailCrew(v);
    if (this.passengersAboard(v, man) > 0) this.dismountPassengers(v);
    man.mayday = false; man.setMode(VMode.PARKED, time); man.idleSince = time;
  }

  /**
   * Aerial hover resupply: an idle transport helicopter takes an ammunition request far from any supply truck,
   * flies crates out and sling-drops them from a level hover 8–12 m up, 15 m off the road so ground traffic is
   * not blocked.
   */
  private takeHoverSupply(v: VehicleLike, man: VehicleManifest, time: number): boolean {
    const list = this.game.vehicles.list;
    const m = this.radio.claim(RadioType.LOGISTICS_REQUEST, v.team, v.id, v.pos.x, v.pos.z, 1600, time);
    if (!m) return false;
    if (m.subtype !== 0) { this.radio.release(m); return false; }
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.alive && t.occupied && t.team === v.team && this.manifests[i].archetype === A.SUPPLY && Math.hypot(t.pos.x - m.x, t.pos.z - m.z) < 600) { this.radio.release(m); return false; }
    }
    man.hoverMsg = m; man.hoverMsgId = m.id;
    const T = this.game.map.terrain;
    let ox = 15, oz = 0;
    if (T.roadAt(m.x, m.z) > 0.3) for (let k = 0; k < 8; k++) { const a = k * 0.785; if (T.roadAt(m.x + Math.sin(a) * 15, m.z + Math.cos(a) * 15) < 0.2) { ox = Math.sin(a) * 15; oz = Math.cos(a) * 15; break; } }
    man.tx = m.x + ox; man.tz = m.z + oz; man.nextDrop = 0;
    this.stats.hoverSupply++;
    (v as any).supplyHover = true;
    return true;
  }

  /**
   * Level hover-supply (4–6 m AGL): an idle transport helicopter takes the side's emptiest supply truck (OST, CST,
   * AT-CST below 35 % of its crates, at least 250 m from home, within 1.8 km) and restocks it from a level hover
   * beside it — the hover height follows the ground under the helicopter, so it works on uneven ground.
   */
  private takeTruckSupply(v: VehicleLike, man: VehicleManifest, time: number): boolean {
    const L = (this.game as any).logistics, list = this.game.vehicles.list;
    if (!L || v.def.role !== 'airlift' || (v.def as any).observer) return false;
    let best = -1, bs = 1e9;
    for (let i = 0; i < list.length; i++) {
      const t = list[i] as any;
      if (!t.alive || t.team !== v.team || !t.occupied || truckClassOf(t.def.type) < 0 || (t.hoverBy >= 0 && t.hoverBy !== v.id)) continue;
      const fill = L.crates(t) / Math.max(1, t.cratesMax);
      if (fill > 0.35 || Math.hypot(t.pos.x - t.spawn.x, t.pos.z - t.spawn.z) < 250) continue;
      const d = Math.hypot(t.pos.x - v.pos.x, t.pos.z - v.pos.z);
      if (d > 1800) continue;
      const s = fill * 1000 + d;
      if (s < bs) { bs = s; best = i; }
    }
    if (best < 0) return false;
    man.hoverTruck = best; (list[best] as any).hoverBy = v.id; man.nextDrop = 0;
    this.stats.truckHoverSupply++;
    (v as any).supplyHover = true;
    const RL = (this.game as any).radioLog;
    if (RL) RL.push(1, v.team, RL.vehicle(v.id), `${RL.vehicle(best)}, hold position — coming alongside with pallets.`, false);
    return true;
  }

  private ctlTruckSupply(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const t = this.game.vehicles.list[man.hoverTruck] as any, L = (this.game as any).logistics;
    const end = (): void => { if (t && t.hoverBy === v.id) t.hoverBy = -1; man.hoverTruck = -1; (v as any).supplyHover = false; man.setMode(VMode.RETURN, time); };
    if (!t || !t.alive || !L || time - man.modeTime > 240 || t.crates >= t.cratesMax) { end(); return; }
    // Station: 10 m off the truck's right side (its left when that is steeper), level with the ground beneath.
    const T = this.game.map.terrain, rx = Math.cos(t.yaw), rz = -Math.sin(t.yaw);
    let side = 1;
    if (Math.abs(T.height(t.pos.x + rx * 10, t.pos.z + rz * 10) - T.height(t.pos.x, t.pos.z)) > Math.abs(T.height(t.pos.x - rx * 10, t.pos.z - rz * 10) - T.height(t.pos.x, t.pos.z)) + 0.5) side = -1;
    const sx = t.pos.x + rx * 10 * side, sz = t.pos.z + rz * 10 * side, d = Math.hypot(sx - v.pos.x, sz - v.pos.z);
    if (d > 60) { a.heliAlt = this.aaAlong(v, sx, sz, time) ? 16 : 28; a.heliTransit = true; a.heliHover = false; this.drive(a, sx, sz); return; }
    a.heliHover = true; a.heliAlt = 5; a.heliTransit = false; this.drive(a, sx, sz);
    const steady = d < 4 && v.airspeed < 2.5 && v.altitude > 3.5 && v.altitude < 6.5 && Math.abs(t.speed) < 1.5;
    if (steady && time > man.nextDrop) {
      // One pallet every 1.5 s, four crates each.
      t.crates = Math.min(t.cratesMax, L.crates(t) + 4);
      man.nextDrop = time + 1.5;
      this.stats.truckHoverCrates += 4;
      if (t.crates >= t.cratesMax) {
        const RL = (this.game as any).radioLog;
        if (RL) RL.push(1, v.team, RL.vehicle(t.id), `Restocked, ${t.cratesMax} crates. Thanks, out.`, true);
        (this.game as any).logistics.note(`level hover-supply: ${v.def.label} restocked ${t.def.label} ${t.id} beside it (${t.cratesMax} crates)`); end();
      }
    }
  }

  private ctlHoverSupply(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    if (man.hoverTruck >= 0) { this.ctlTruckSupply(v, man, a, time); return; }
    const m = man.hoverMsg;
    if (!m || !this.radio.holds(m, v.id, man.hoverMsgId) || time - man.modeTime > 240) {
      if (m && this.radio.holds(m, v.id, man.hoverMsgId)) this.radio.release(m, 'hover resupply abandoned');
      (v as any).supplyHover = false; man.hoverMsg = null; man.setMode(VMode.RETURN, time); return;
    }
    this.radio.extend(m, time, 240, 'helicopter inbound with sling load');
    const d = Math.hypot(man.tx - v.pos.x, man.tz - v.pos.z);
    if (d > 60) { a.heliAlt = this.aaAlong(v, man.tx, man.tz, time) ? 16 : 30; a.heliTransit = true; this.drive(a, man.tx, man.tz); return; }
    a.heliHover = true; a.heliAlt = 10; a.heliTransit = false; this.drive(a, man.tx, man.tz);
    const steady = d < 5 && v.airspeed < 3 && v.altitude > 7 && v.altitude < 13;
    const L = (this.game as any).logistics;
    if (steady && L && time > man.nextDrop) {
      L.dropCrate(v.team, v.pos.x, v.pos.y - 2, v.pos.z, m.x + (man.nextDrop ? 1.5 : -1.5), m.z);
      this.stats.hoverCrates++;
      if (man.nextDrop) { this.radio.complete(m, 'crates sling-dropped by helicopter'); man.hoverMsg = null; (v as any).supplyHover = false; man.setMode(VMode.RETURN, time); }
      else man.nextDrop = time + 2;
    }
  }

  /** Nearest owned forward helipad / airstrip clearly short of home, for a helicopter that needs a refit. */
  private forwardField(v: VehicleLike): { x: number; z: number } | null {
    const needs = v.health < v.def.health * 0.6 || v.weapons.some((w) => w.def && w.reserve !== Infinity && w.ammo + w.reserve < (w.def.mag + w.def.reserve) * 0.25);
    if (!needs) return null;
    const home = Math.hypot(v.spawn.x - v.pos.x, v.spawn.z - v.pos.z);
    let best: { x: number; z: number } | null = null, bd = home - 300;
    for (const f of this.game.capture.flags as any[]) {
      if (f.owner !== v.team || f.base || !(f.kind === 'outpost-helipad' || f.kind === 'outpost-runway' || f.name === 'NOVEMBER' || f.name === 'GOLF' || f.name === 'FOXTROT')) continue;
      const d = Math.hypot(f.x - v.pos.x, f.z - v.pos.z);
      if (d < bd) { bd = d; best = { x: f.x + 12, z: f.z + 12 }; }
    }
    return best;
  }

  /** Refit at a forward airfield: rearm and a field repair. */
  private refit(v: VehicleLike): void {
    for (const w of v.weapons) if (w.def && w.reserve !== Infinity) { w.ammo = w.def.mag; w.reserve = w.def.reserve; }
    v.repair(v.def.health * 0.3);
  }

  /**
   * PRE_FLIGHT_PREP: before a helicopter leaves the pad an aviation mechanic (Mech, Air.) walks out and checks it
   * (field-ops offers the duty); with no mechanic able to come, the crew does its own check after 20 s.
   */
  private preflight(v: VehicleLike, man: VehicleManifest, time: number): boolean {
    if (man.prepUntil > time) return true;
    if (man.prepAsked > 0 && (v as any).prepDone && (v as any).prepDone >= man.prepAsked) { man.prepUntil = time + 300; return true; }
    if (!man.prepAsked || time - man.prepAsked > 60) { man.prepAsked = time; this.stats.preflightWaits++; }
    (v as any).prepWanted = man.prepAsked;
    if (time - man.prepAsked > 20) { man.prepUntil = time + 300; return true; }
    return false;
  }

  /**
   * Helicopter convoys and escorts (every 2 s): transports flying to the same area form a staggered convoy behind
   * the lowest-numbered one; an idle attack helicopter of the side escorts the lead.
   */
  private airGroups(time: number): void {
    const list = this.game.vehicles.list;
    this.jetFlights(list);
    for (let i = 0; i < list.length; i++) {
      const v = list[i], man = this.manifests[i];
      if (man.archetype !== A.TRANSPORT_HELI) continue;
      const prevLead = man.convoyLead;
      man.convoyLead = -1;
      if (!v.alive || man.mode !== VMode.TRANSIT) continue;
      for (let j = 0; j < i; j++) {
        const o = list[j], om = this.manifests[j];
        if (om.archetype !== A.TRANSPORT_HELI || !o.alive || o.team !== v.team || om.mode !== VMode.TRANSIT) continue;
        if (Math.hypot(om.dismountX - man.dismountX, om.dismountZ - man.dismountZ) > 400 || Math.hypot(o.pos.x - v.pos.x, o.pos.z - v.pos.z) > 700) continue;
        man.convoyLead = j; if (prevLead !== j) this.stats.heliConvoys++;
        break;
      }
    }
    for (let i = 0; i < list.length; i++) {
      const v = list[i], man = this.manifests[i];
      if (man.archetype !== A.ATTACK_HELI) continue;
      if (man.escortHeli >= 0) {
        const t = list[man.escortHeli], tm = this.manifests[man.escortHeli];
        if (!t.alive || !v.alive || !(tm.mode === VMode.TRANSIT || tm.mode === VMode.ROPE || tm.mode === VMode.LAND || tm.mode === VMode.UNLOAD)) { tm.escortHeli = -1; man.escortHeli = -1; }
        continue;
      }
      if (!v.alive || !v.occupied || man.msg || v.health < v.def.health * 0.5) continue;
      for (let j = 0; j < list.length; j++) {
        const t = list[j], tm = this.manifests[j];
        if (tm.archetype !== A.TRANSPORT_HELI || !t.alive || t.team !== v.team || tm.mode !== VMode.TRANSIT || tm.convoyLead >= 0 || tm.escortHeli >= 0) continue;
        if (Math.hypot(t.pos.x - v.pos.x, t.pos.z - v.pos.z) > 1500) continue;
        man.escortHeli = j; tm.escortHeli = i; this.stats.heliEscorts++;
        break;
      }
    }
    void time;
  }

  /**
   * ZSA-T Linza (Milestone 4): the MEDEVAC shuttle. The casualty pickups themselves are decided and executed by
   * field operations (src/systems/field-ops.js medevac*); here the crew drives where that run wants it, or waits
   * at the nearest owned flag / the base with the engine running.
   */
  private ctlMedevac(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
    const run = (v as any).medevac as { state: number; x: number; z: number; hold: boolean; why: string } | undefined;
    if (run && run.state > 0) {
      this.drive(a, run.x, run.z); a.arriveR = 5;
      if (run.hold) { a.holdVehicle = true; a.speedCap = 0; }
      return;
    }
    // A field-hospital ambulance: back to its stand beside the hospital's helipad, waiting there for a call.
    const sp = (v as any).spawn;
    if (sp && sp.hospital) {
      this.drive(a, sp.x, sp.z); a.arriveR = 3;
      if (Math.hypot(sp.x - v.pos.x, sp.z - v.pos.z) < 4.5) { a.holdVehicle = true; a.speedCap = 0; }
      return;
    }
    // Idle: forward staging point behind the front (field-ops medical), engine running.
    const st = run as any;
    if (st && Number.isFinite(st.stageX)) {
      this.drive(a, st.stageX, st.stageZ); a.arriveR = 8;
      if (Math.hypot(st.stageX - v.pos.x, st.stageZ - v.pos.z) < 10) { a.holdVehicle = true; a.speedCap = 0; }
      return;
    }
    this.goHome(v, man, a, time);
  }

  private nearestOwnFlag(v: VehicleLike): FlagLike | null {
    const flags = this.game.capture.flags;
    let best: FlagLike | null = null, bd = 1e12;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      if (f.owner !== v.team) continue;
      const d = (f.x - v.pos.x) ** 2 + (f.z - v.pos.z) ** 2;
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  /** Debug: count of manifests per controller mode. */
  modeHistogram(out: Int32Array): void {
    out.fill(0);
    for (let i = 0; i < this.manifests.length; i++) if (this.game.vehicles.list[i].occupied) out[this.manifests[i].mode]++;
  }

  /** Tickets currently reserved (debug). */
  activeTickets(): number {
    let n = 0;
    for (let i = 0; i < this.tickets.length; i++) if (this.tickets[i].state === TicketState.RESERVED) n++;
    return n;
  }
}

/** Seconds a CAS / fire-mission ticket stays exclusive before reopening (see TacticalRadioBus.update). */
export const TICKET_STATES = MsgState;
export const LOGISTICS = Logistics;
export const clampValue = clamp;
