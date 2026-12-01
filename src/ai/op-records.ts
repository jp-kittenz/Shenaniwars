/**
 * Operation records: the vocabulary of the three operation structures (standard, special, logistic) as the
 * operations panel shows them, the pure classifiers that fill each field from the situation an operation is planned
 * and run in, the operation codenames, and the record shape the runtimes (commander.ts, special-ops.js,
 * logistic-ops.js) export. Every field is read from live state — a record never carries a value the operation does
 * not actually act on.
 */
import { ROLE_NAMES, Role } from './roles.ts';
import { OpKind } from './operations.ts';

// ---------------------------------------------------------------- shared vocabulary

/** Standard operations: operating status. */
export const OpStatus = { STANDBY: 0, STARTING: 1, ONGOING: 2, FINISHED: 3 } as const;
export const OP_STATUS_NAMES = ['standby', 'starting', 'ongoing', 'finished'];
/** Special and logistic operations: operating status. */
export const XStatus = { STANDBY: 0, CONTEMPLATING: 1, INDEPTH_PLANNING: 2, STARTING: 3, ONGOING: 4, FINISHED: 5 } as const;
export const X_STATUS_NAMES = ['standby', 'contemplating', 'indepth planning', 'starting', 'ongoing', 'finished'];

export const TIME_SLOT_NAMES = ['SUNRISE', 'MORNING', 'NOON', 'SUNSET', 'DUSK', 'NIGHT', 'MIDNIGHT'];
export const WEATHER_NAMES = ['RAIN', 'FOGGY', 'CLEAR'];
/** Dark periods (stealth windows): DUSK, NIGHT, MIDNIGHT. */
export function darkSlot(slot: number): boolean { return slot >= 4; }
/** EnvironmentState.timeOfDay key → slot index. */
export function timeSlotOf(key: string): number { const i = TIME_SLOT_NAMES.indexOf(key); return i < 0 ? 2 : i; }
/** EnvironmentState.weather key → RAIN / FOGGY / CLEAR (overcast counts as clear). */
export function weatherOf(key: string): number { return key === 'LIGHT_RAIN' || key === 'HEAVY_STORM' ? 0 : key === 'COASTAL_FOG' ? 1 : 2; }

export const Medium = { LONG: 0, MODERATE: 1, SHORT: 2 } as const;
export const MEDIUM_NAMES = ['long-distance', 'moderate-distance', 'short-distance'];
/** Operating medium from the distance the force travels to the area (staging / home → objective). */
export function mediumOf(dist: number): number { return dist > 1100 ? Medium.LONG : dist > 450 ? Medium.MODERATE : Medium.SHORT; }

export const Style = { STEALTH: 0, DIRECT: 1, RUSH: 2, INDIRECT: 3, CAREFUL: 4 } as const;
export const STYLE_NAMES = ['STEALTH', 'DIRECT', 'RUSH', 'INDIRECT', 'CAREFUL'];

export const Behavior = { MULTI_ANGLE: 0, SINGLE_ANGLE: 1, WAVES: 2, NONE: 3 } as const;
export const BEHAVIOR_NAMES = ['Multi-angle', 'Single angle', 'Waves', 'None'];

/** Standard transportation. */
export const Transport = { CONVOY: 0, AIR: 1, HYBRID: 2, FOOT: 3, NAVAL: 4, NONE: 5 } as const;
export const TRANSPORT_NAMES = ['Convoy', 'Air', 'Hybrid', 'Foot', 'Naval', 'None'];
/** Special-operation transportation. */
export const SfTransport = { ADV_GROUND: 0, ADV_AIR: 1, NAVAL: 2, FOOT: 3, NONE: 4 } as const;
export const SF_TRANSPORT_NAMES = ['Advanced Ground Insertion', 'Advanced Air Insertion', 'Naval', 'Foot', 'None'];
/** Logistic transportation. */
export const LogTransport = { CONVOY: 0, AIR_DROP: 1, NAVAL: 2 } as const;
export const LOG_TRANSPORT_NAMES = ['Convoy', 'Air Drop', 'Naval'];

/** Supporting factors (bit mask; 0 = None). */
export const Sup = { ARTILLERY: 1, AIR: 2, RESERVES: 4, EXTRACTION: 8, ANTI_AIR: 16 } as const;
export const SUP_NAMES = ['Artillery', 'Air Support', 'Reinforcement Reserves', "Extraction Standby's", 'Anti-Air'];
export function supportNames(mask: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < SUP_NAMES.length; i++) if (mask & (1 << i)) out.push(SUP_NAMES[i]);
  return out.length ? out : ['None'];
}

export const Fallback = { RETREAT: 0, EXTRACTION: 1, CHANGE: 2, ADAPT: 3, NONE: 4 } as const;
export const FALLBACK_NAMES = ['Retreat', 'Extraction', 'Change', 'Adapt', 'None'];

// ---------------------------------------------------------------- standard operations

/** Standard operation type names (operations.ts OpKind order). */
export const STD_TYPE_NAMES = ['CAPTURE', 'SIEGE', 'ASSAULT', 'FLANKING', 'SURPRISE ATTACK', 'DEFENSE', 'PRESSURE', 'WEAKEN', 'BLOCKADE', 'RESCUE'];

/**
 * Execution style of a standard operation. @param method commander OpType (0 SECURE … 7 DEFEND)
 * @param kind OpKind @param urgency the commander's urgency (> 1.4: behind and losing ground)
 */
export function stdStyle(method: number, kind: number, urgency: number): number {
  if (kind === OpKind.SURPRISE_ATTACK) return Style.STEALTH;
  if (method === 5 || method === 6 || kind === OpKind.WEAKEN || (method === 2 && kind === OpKind.PRESSURE)) return Style.INDIRECT;
  if (urgency > 1.4 || kind === OpKind.RESCUE) return Style.RUSH;
  return Style.DIRECT;
}

/** Behaviour of execution: flanking positions → multi-angle; sieges and reinforced pushes → waves; fires → none. */
export function stdBehavior(method: number, kind: number, hasFlankAxis: boolean, squads: number): number {
  if (method === 5 || method === 6 || method === 7) return Behavior.NONE;
  if (kind === OpKind.SIEGE || kind === OpKind.BLOCKADE) return Behavior.WAVES;
  if (hasFlankAxis && squads >= 2) return Behavior.MULTI_ANGLE;
  return squads >= 4 ? Behavior.WAVES : Behavior.SINGLE_ANGLE;
}

/** Transportation from what is actually carrying the force (air assault helicopter, squads riding vehicles). */
export function stdTransport(method: number, air: boolean, riding: number, squads: number): number {
  if (method === 5) return Transport.NONE;
  if (air && riding > 0) return Transport.HYBRID;
  if (air || method === 3) return Transport.AIR;
  if (riding > 0) return riding >= Math.max(1, squads) ? Transport.CONVOY : Transport.HYBRID;
  return Transport.FOOT;
}

/** Planned fallback: Extraction for air assaults and pocket reliefs, Adapt for sieges, Change for fires, else Retreat. */
export function stdFallback(method: number, kind: number): number {
  if (method === 3 || kind === OpKind.RESCUE) return Fallback.EXTRACTION;
  if (kind === OpKind.SIEGE || kind === OpKind.BLOCKADE) return Fallback.ADAPT;
  if (method === 5 || method === 6 || kind === OpKind.WEAKEN) return Fallback.CHANGE;
  if (kind === OpKind.DEFENSE) return Fallback.NONE;
  return Fallback.RETREAT;
}

/** Prioritized roles per standard type (never special forces — standard operations do not draft them). */
export const STD_PRIO_ROLES: readonly (readonly number[])[] = [
  /* CAPTURE   */ [Role.SOLDIER, Role.SHOCK, Role.MEDIC],
  /* SIEGE     */ [Role.ENGINEER, Role.SAPPER, Role.MORTAR, Role.SHOCK],
  /* ASSAULT   */ [Role.SHOCK, Role.BREACHER, Role.MARKSMAN, Role.MEDIC],
  /* FLANKING  */ [Role.SCOUT, Role.SHOCK, Role.MARKSMAN],
  /* SURPRISE  */ [Role.SCOUT, Role.SNIPER, Role.SHOCK],
  /* DEFENSE   */ [Role.SAPPER, Role.ENGINEER, Role.MARKSMAN, Role.MEDIC],
  /* PRESSURE  */ [Role.MARKSMAN, Role.MORTAR, Role.SNIPER],
  /* WEAKEN    */ [Role.MORTAR, Role.SCOUT, Role.OPERATOR],
  /* BLOCKADE  */ [Role.SAPPER, Role.MARKSMAN, Role.ENGINEER],
  /* RESCUE    */ [Role.MEDIC, Role.SHOCK, Role.OPERATOR],
];
/** Prioritized vehicle archetypes per standard type (types.ts Archetype indices). */
export const STD_PRIO_VEH: readonly (readonly number[])[] = [
  /* CAPTURE   */ [4, 3],
  /* SIEGE     */ [0, 1, 8, 7],
  /* ASSAULT   */ [0, 4, 3],
  /* FLANKING  */ [2, 4],
  /* SURPRISE  */ [12, 2],
  /* DEFENSE   */ [0, 10, 15],
  /* PRESSURE  */ [4, 2, 8],
  /* WEAKEN    */ [7, 8, 13, 11],
  /* BLOCKADE  */ [0, 4],
  /* RESCUE    */ [12, 17, 4],
];

/** Allocation bonus (0..1) of a squad whose members fill the operation's prioritized roles. */
export function prioFit(roles: ArrayLike<number>, n: number, prio: readonly number[]): number {
  if (!n || !prio.length) return 0;
  let hit = 0;
  for (let i = 0; i < n; i++) if (prio.indexOf(roles[i]) >= 0) hit++;
  return Math.min(1, hit / Math.max(2, n * 0.5));
}

/**
 * Stealth window: a strongly held objective, nothing urgent, daylight now and a dark period (DUSK / NIGHT /
 * MIDNIGHT) within two periods → the operation stands by for it. @returns the slot to wait for, or -1
 */
export function stealthWindow(slot: number, weather: number, enemyEst: number, urgency: number, kind: number): number {
  if (kind === OpKind.DEFENSE || kind === OpKind.RESCUE || kind === OpKind.WEAKEN || kind === OpKind.PRESSURE) return -1;
  if (urgency > 1.05 || enemyEst < 4 || darkSlot(slot) || weather !== 2) return -1;
  for (let k = 1; k <= 2; k++) { const s = (slot + k) % 7; if (darkSlot(s)) return s; }
  return -1;
}

// ---------------------------------------------------------------- special operations

export const SfStage = {
  PLANNING: 0, ASSEMBLING: 1, RESEARCH: 2, LOCATING: 3, REQUEST_INTEL: 4, ONSITE_CONTEMPLATING: 5, INDEPTH_PLANNING: 6,
  IDENTIFYING_PARAMETERS: 7, EXECUTING: 8, CONSIDERING: 9, FINISHING: 10, HOLDING: 11, RETREATING: 12, EXTRACTING: 13, REPLANNING: 14,
} as const;
export const SF_STAGE_NAMES = ['planning', 'assembling', 'research', 'locating', 'request intel', 'onsite contemplating', 'indepth planning',
  'identifying parameters', 'executing', 'considering', 'finishing', 'holding', 'retreating', 'extracting', 'replanning'];
export const SF_STAGE_COUNT = 15;
export const SF_MAIN_STAGES = 11;
/** Operating status by stage. */
export const SF_STATUS_OF = [2, 3, 2, 3, 2, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4];

/** Inputs of the special-operation stage machine (all read from the ground each tick). */
export interface SfSituation {
  routeReady: boolean;
  /** Fraction of the team gathered round its leader. */
  gathered: number;
  /** Recon confidence on the target 0..1, and whether the team's own observers have a fresh contact on it. */
  intel: number; eyesOn: boolean;
  /** Urgent target (prisoner about to be moved, convoy on the move). */
  urgent: boolean;
  /** At the infiltration point (or inserted there). */
  inserted: boolean;
  /** At the observation point short of the target (request intel). */
  atObservation: boolean;
  /** Seconds the team has watched from the observation point without a contact. */
  watchedBlind: number;
  /** Entry chosen (indepth planning). */
  entryReady: boolean;
  /** Within striking distance. */
  atTarget: boolean;
  /** Target still where it should be (identifying parameters), objective done. */
  targetValid: boolean; done: boolean;
  /** Compromised; enemy : team strength; casualties (fraction lost); contact broken; on friendly ground. */
  detected: boolean; odds: number; casualties: number; clear: boolean; home: boolean;
}

/** Next stage from the situation (condition-driven, never timed). */
export function sfNextStage(stage: number, s: SfSituation): number {
  if (s.casualties > 0.6 && stage !== SfStage.FINISHING) return SfStage.RETREATING;
  // Compromised before the strike: outnumbered → hold (go to ground); viable → replan as a loud attack.
  if (s.detected && stage >= SfStage.LOCATING && stage <= SfStage.IDENTIFYING_PARAMETERS) return s.odds > 3 ? SfStage.HOLDING : SfStage.REPLANNING;
  if (stage === SfStage.HOLDING && s.odds > 3 && s.casualties > 0.3) return SfStage.EXTRACTING;
  switch (stage) {
    case SfStage.PLANNING: return s.routeReady ? SfStage.ASSEMBLING : stage;
    case SfStage.ASSEMBLING: return s.gathered >= 0.85 ? SfStage.RESEARCH : stage;
    case SfStage.RESEARCH: return s.intel >= 0.7 || s.urgent ? SfStage.LOCATING : SfStage.REQUEST_INTEL;
    case SfStage.REQUEST_INTEL: return s.intel >= 0.7 || s.eyesOn ? SfStage.LOCATING : s.atObservation && s.watchedBlind > 25 ? SfStage.REPLANNING : stage;
    case SfStage.LOCATING: return s.inserted ? SfStage.ONSITE_CONTEMPLATING : stage;
    case SfStage.ONSITE_CONTEMPLATING: return s.odds > 3 ? SfStage.HOLDING : SfStage.INDEPTH_PLANNING;
    case SfStage.INDEPTH_PLANNING: return s.entryReady ? SfStage.IDENTIFYING_PARAMETERS : stage;
    case SfStage.IDENTIFYING_PARAMETERS: return !s.targetValid ? SfStage.REPLANNING : s.atTarget ? SfStage.EXECUTING : stage;
    case SfStage.EXECUTING: return s.done ? SfStage.CONSIDERING : stage;
    case SfStage.CONSIDERING: return s.clear ? SfStage.FINISHING : stage;
    case SfStage.HOLDING: return s.odds <= 1.5 ? (s.casualties > 0.3 ? SfStage.FINISHING : SfStage.LOCATING) : stage;
    case SfStage.REPLANNING: return !s.targetValid ? SfStage.FINISHING : s.atTarget ? SfStage.EXECUTING : stage;
    default: return stage;
  }
}

/** Prioritized subroles per special type (support the team asks for; never other SF). */
export const SF_PRIO_ROLES: readonly (readonly number[])[] = [
  /* POW Rescue       */ [Role.MEDIC, Role.SNIPER],
  /* Capture          */ [Role.SNIPER, Role.SCOUT],
  /* Siege            */ [Role.MORTAR, Role.SNIPER],
  /* Assassination    */ [Role.SNIPER, Role.SCOUT],
  /* Destruction      */ [Role.SAPPER, Role.SNIPER],
  /* Raids            */ [Role.SNIPER, Role.SAPPER],
  /* Vehicle Capture  */ [Role.MECHANIC, Role.OPERATOR],
  /* Advanced Ambush  */ [Role.SAPPER, Role.SCOUT],
];
export const SF_PRIO_VEH: readonly (readonly number[])[] = [[12], [12, 3], [7, 8], [12], [12], [3, 12], [12], [2]];
export function sfStyle(type: number, stage: number, urgent: boolean): number {
  if (stage === SfStage.REPLANNING) return Style.DIRECT;
  if (urgent) return Style.RUSH;
  return type === 2 ? Style.INDIRECT : Style.STEALTH;
}
export function sfBehavior(type: number): number { return type === 2 || type === 7 ? Behavior.MULTI_ANGLE : type === 5 ? Behavior.SINGLE_ANGLE : Behavior.SINGLE_ANGLE; }

// ---------------------------------------------------------------- logistic operations

export const LogKind = { FLAG_SUPPLY: 0, SQUAD_RESUPPLY: 1, POW_EXTRACTION: 2, POW_RELOCATION: 3, MEDEVAC: 4, MEDICAL_RELOCATION: 5 } as const;
export const LOG_KIND_NAMES = ['Flag Supply Delivery', 'Critical Squad Resupply', 'POW Extraction', 'POW Relocation', 'MEDEVAC', 'Medical Relocation'];
export const LogStage = { PLANNING: 0, ASSEMBLING: 1, LOCATING: 2, EXECUTING: 3, FINISHING: 4, HOLDING: 5, RETREATING: 6, EXTRACTING: 7, REPLANNING: 8 } as const;
export const LOG_STAGE_NAMES = ['planning', 'assembling', 'locating', 'executing', 'finishing', 'holding', 'retreating', 'extracting', 'replanning'];
export const LOG_STAGE_COUNT = 9;
export const LOG_MAIN_STAGES = 5;
export const LOG_STATUS_OF = [2, 3, 4, 4, 4, 4, 4, 4, 4];
export const LOG_PRIO_ROLES: readonly (readonly number[])[] = [
  [Role.OPERATOR, Role.ENGINEER], [Role.OPERATOR, Role.MECHANIC], [Role.SOLDIER, Role.MEDIC], [Role.SOLDIER, Role.OPERATOR], [Role.MEDIC, Role.OPERATOR], [Role.MEDIC, Role.OPERATOR],
];
export const LOG_PRIO_VEH: readonly (readonly number[])[] = [[6, 5], [6, 12], [5, 3], [5, 3], [17], [17, 12]];
/** Logistic execution style: RUSH when urgent (casualties, critical stocks, ambushed), CAREFUL on a hot corridor, else DIRECT. */
export function logStyle(danger: number, urgent: boolean): number { return urgent ? Style.RUSH : danger > 4 ? Style.CAREFUL : Style.DIRECT; }

// ---------------------------------------------------------------- names and records

const CODE_A = ['IRON', 'GREY', 'SILENT', 'NORTHERN', 'BROKEN', 'RED', 'COLD', 'HIGH', 'LONG', 'BLACK', 'WHITE', 'AMBER', 'STONE', 'DEEP', 'FAR', 'QUIET'];
const CODE_B = ['ANVIL', 'HARVEST', 'LANTERN', 'TIDE', 'SPEAR', 'HERON', 'FURNACE', 'BRIDGE', 'COMPASS', 'WOLF', 'ORCHARD', 'SPARROW', 'HAMMER', 'RIVER', 'CROWN', 'GLACIER'];
/** Deterministic operation codename from side, family and id ("OPERATION GREY HERON"). */
export function codename(team: number, family: number, id: number): string {
  const h = Math.imul((id + 1) * 2654435761 + team * 97 + family * 7919, 0x9e3779b1) >>> 0;
  return `${CODE_A[h % CODE_A.length]} ${CODE_B[(h >>> 8) % CODE_B.length]}`;
}

export function roleNames(ids: Iterable<number>): string[] { const out: string[] = []; for (const r of ids) if (r >= 0 && r < ROLE_NAMES.length && out.indexOf(ROLE_NAMES[r]) < 0) out.push(ROLE_NAMES[r]); return out; }

/** One operation as the panel shows it. */
export interface OpRecord {
  family: 'standard' | 'special' | 'logistic';
  key: string; id: number; name: string; team: number;
  importance: number; status: string;
  /** Current stage and every stage with its completion (fallbacks separately). */
  stage: string; stages: { name: string; pct: number }[]; fallbacks: { name: string; pct: number }[];
  team_name?: string;
  squads: number; vehicles: number; vehicleTypes: string[]; roles: string[]; participants: number; joint: string;
  reason: string; prioRoles: string[]; prioVehicles: string[]; plannedPop?: number;
  time: string; weather: string; medium: string; style: string; behavior?: string; transport: string; type: string;
  supports: string[]; area: string; fallback: string;
  /** Seconds since it started, and since it finished (finished ones). */
  age: number; endedAgo?: number; outcome?: string;
}
