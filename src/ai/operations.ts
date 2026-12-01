/**
 * Operation phase model (Milestone 4): every operation carries condition-driven phase percentages (0..1) that
 * advance from what is physically true on the ground — never a phase timer — plus the ten standard operation
 * types the theater commander's methods map onto, and the special / logistic operation vocabularies. Pure
 * functions (unit-tested); the runtime is src/ai/commander.ts (standard), src/systems/field-ops.js (special) and
 * src/systems/logistic-ops.js (logistic).
 */

export const StdPhase = {
  PLANNING: 0, ASSEMBLING: 1, LOCATING: 2, FIGHT_PLANNING: 3, EXECUTING: 4, CONSOLIDATING: 5, CONTEMPLATING: 6, FINISHING: 7,
  RETREATING: 8, EXTRACTING: 9, REPLANNING: 10,
} as const;
export const STD_PHASE_NAMES = ['Planning', 'Assembling', 'Locating', 'Fight Planning', 'Executing', 'Consolidating', 'Contemplating', 'Finishing',
  'Retreating', 'Extracting', 'Replanning'];

export const OpKind = {
  CAPTURE: 0, SIEGE: 1, ASSAULT: 2, FLANKING: 3, SURPRISE_ATTACK: 4, DEFENSE: 5, PRESSURE: 6, WEAKEN: 7, BLOCKADE: 8, RESCUE: 9,
} as const;
export const OP_KIND_NAMES = ['CAPTURE', 'SIEGE', 'ASSAULT', 'FLANKING', 'SURPRISE ATTACK', 'DEFENSE', 'PRESSURE', 'WEAKEN', 'BLOCKADE', 'RESCUE'];
export const MAX_OPERATIONS_PER_SIDE = 12;

/**
 * Standard operation type from the commander's method and the situation it was planned in.
 * @param method commander OpType: 0 SECURE, 1 ASSAULT, 2 PRESSURE, 3 AIR_ASSAULT, 4 SIEGE, 5 STRIKE, 6 HUNT, 7 DEFEND
 * @param visibility 0..1 (fog / rain / dusk lower it) @param approachLessons failed approaches on this objective
 * @param relievesPocket the objective opens a corridor to a pocket of ours
 */
export function classifyOperation(method: number, visibility: number, approachLessons: number, relievesPocket: boolean, pivoted: boolean): number {
  if (pivoted) return OpKind.BLOCKADE;
  switch (method) {
    case 0: return relievesPocket ? OpKind.RESCUE : visibility < 0.6 ? OpKind.SURPRISE_ATTACK : OpKind.CAPTURE;
    case 1: case 3: return relievesPocket ? OpKind.RESCUE : visibility < 0.6 ? OpKind.SURPRISE_ATTACK : approachLessons > 0 ? OpKind.FLANKING : OpKind.ASSAULT;
    case 2: return OpKind.PRESSURE;
    case 4: return OpKind.SIEGE;
    case 5: case 6: return OpKind.WEAKEN;
    case 7: return OpKind.DEFENSE;
    default: return OpKind.ASSAULT;
  }
}

/** Utility bonus a candidate gets from the time / weather window (surprise attacks like fog, rain and dusk). */
export function windowBonus(kind: number, visibility: number): number {
  return kind === OpKind.SURPRISE_ATTACK ? 0.35 * (1 - visibility) : 0;
}

/** Assembling %: the fraction of assigned combat power physically inside the staging perimeter. */
export function assemblingPct(present: number, assigned: number): number { return assigned <= 0 ? 0 : Math.min(1, present / assigned); }

/** Ready to leave the assembly area: everyone (95 %), or 80 % when urgency is high or a counter-attack threatens. */
export function assembled(pct: number, urgency: number, counterAttack: boolean): boolean { return pct >= 0.95 || (pct >= 0.8 && (urgency > 0.75 || counterAttack)); }

/** Locating %: distance covered toward the line of departure, and recon confidence on the objective (≥ 0.55). */
export function locatingPct(covered: number, total: number, reconConf: number): number {
  const d = total <= 0 ? 1 : Math.min(1, covered / total);
  return 0.7 * d + 0.3 * Math.min(1, reconConf / 0.55);
}

/**
 * Fight Planning %: squads in their assault / support-by-fire sub-positions, preparatory fire registered (rounds
 * landed on the objective, or no fire support to wait for), recon confidence. A JOINT operation holds at 95 %
 * until its partner gets there too (or the partner aborts).
 */
export function fightPlanningPct(inPosition: number, fireRegistered: boolean, reconConf: number, jointHold: boolean): number {
  const p = 0.45 * Math.min(1, inPosition) + 0.35 * (fireRegistered ? 1 : 0) + 0.2 * Math.min(1, reconConf / 0.55);
  return jointHold ? Math.min(0.95, p) : p;
}

/** Consolidating %: survivors in cover / on the objective facing the threat axis, and no enemy left close. */
export function consolidatingPct(inCover: number, enemyClose: number): number {
  return 0.65 * Math.min(1, inCover) + 0.35 * (enemyClose < 1 ? 1 : enemyClose < 3 ? 0.4 : 0);
}

/**
 * Contemplating: chain into an exploitation (PRESSURE / CAPTURE of a weak neighbour) without going home, or
 * finish and ask for relief. @returns Q1–Q5 for the exploitation
 */
export function exploitationAnswers(strengthPct: number, supplyPct: number, neighbourEnemy: number, neighbourDist: number, out: Float32Array): Float32Array {
  out[0] = neighbourDist < 700 ? 1 : 0;
  out[1] = neighbourEnemy <= 4 ? 1 : 0.3;
  out[2] = strengthPct >= 60 ? 1 : 0.2;
  out[3] = neighbourEnemy <= strengthPct / 20 ? 1 : 0.3;
  out[4] = supplyPct >= 45 ? 1 : 0;
  return out;
}

/** Abort thresholds: fall back (Retreating) below this combat-power ratio or at this casualty shock / supply. */
export const ABORT = { minCombatPowerRatio: 0.45, maxCasualtyShockPct: 40, criticalSupplyFloor: 20 } as const;

/** Which fallback, if any: 0 none, RETREATING, EXTRACTING (encircled, no friendly corridor). */
export function fallbackPhase(combatPowerRatio: number, casualtyShockPct: number, supplyPct: number, encircled: boolean): number {
  if (encircled) return StdPhase.EXTRACTING;
  if (combatPowerRatio < ABORT.minCombatPowerRatio || casualtyShockPct >= ABORT.maxCasualtyShockPct || supplyPct < ABORT.criticalSupplyFloor) return StdPhase.RETREATING;
  return 0;
}

// ---------------------------------------------------------------- special operations

export const SfStatus = { STANDBY: 0, CONTEMPLATING: 1, PLANNING: 2, STARTING: 3, ONGOING: 4, FINISHED: 5 } as const;
export const SF_STATUS_NAMES = ['standby', 'contemplating', 'indepth planning', 'starting', 'ongoing', 'finished'];
export const SfType = { POW_RESCUE: 0, CAPTURE: 1, SIEGE: 2, ASSASSINATION: 3, DESTRUCTION: 4, RAID: 5, VEHICLE_CAPTURE: 6, AMBUSH: 7 } as const;
export const SF_TYPE_NAMES = ['POW Rescue', 'Capture', 'Siege', 'Squad Assassination', 'Destruction', 'Raids', 'Vehicle Capture', 'Advanced Ambush'];
export const SfPhase = {
  TARGET_SELECTION: 0, INTEL_DEEP_SCAN: 1, INFILTRATION_ROUTE: 2, KIT_PREP: 3, INSERTION: 4, STALK: 5, STRIKE: 6, EXECUTION: 7,
  BREAK_CONTACT: 8, EXFIL: 9, DEBRIEF: 10, GO_LOUD: 11, EVASION: 12, EMERGENCY_EXTRACTION: 13, ABORT_SCATTER: 14,
} as const;
export const SF_PHASE_NAMES = ['Target Selection', 'Intel Deep-Scan', 'Infiltration Route', 'Kit & Transport Prep', 'Insertion', 'Stalk / Approach',
  'Breach / Strike', 'Objective Execution', 'Break Contact', 'Exfil Transit', 'Debrief / Stand-down', 'Go-Loud Adaptation', 'Evasion & Hide',
  'Emergency Extraction', 'Abort & Scatter'];

/**
 * Next special-operation phase from the team's situation (condition-driven, never timed).
 * @param intelConf recon confidence on the target; @param urgent target about to leave / prisoner about to move
 * @param atTarget team within striking distance; @param objectiveDone; @param detected compromised before the strike
 * @param odds enemy : team strength around them; @param casualties fraction lost; @param home back on friendly ground
 */
export function sfNextPhase(phase: number, intelConf: number, urgent: boolean, routeReady: boolean, kitReady: boolean, inserted: boolean, atTarget: boolean,
  objectiveDone: boolean, detected: boolean, odds: number, casualties: number, clear: boolean, home: boolean): number {
  if (casualties > 0.6) return SfPhase.ABORT_SCATTER;
  if (phase >= SfPhase.STALK && phase <= SfPhase.EXECUTION && detected && odds > 3) return SfPhase.EVASION;
  if (phase === SfPhase.STALK && detected && odds <= 3) return SfPhase.GO_LOUD;
  if (phase === SfPhase.EVASION && odds > 3 && casualties > 0.3) return SfPhase.EMERGENCY_EXTRACTION;
  switch (phase) {
    case SfPhase.TARGET_SELECTION: return SfPhase.INTEL_DEEP_SCAN;
    case SfPhase.INTEL_DEEP_SCAN: return intelConf >= 0.7 || urgent ? SfPhase.INFILTRATION_ROUTE : phase;
    case SfPhase.INFILTRATION_ROUTE: return routeReady ? SfPhase.KIT_PREP : phase;
    case SfPhase.KIT_PREP: return kitReady ? SfPhase.INSERTION : phase;
    case SfPhase.INSERTION: return inserted ? SfPhase.STALK : phase;
    case SfPhase.STALK: case SfPhase.GO_LOUD: return atTarget ? SfPhase.STRIKE : phase;
    case SfPhase.STRIKE: return SfPhase.EXECUTION;
    case SfPhase.EXECUTION: return objectiveDone ? SfPhase.BREAK_CONTACT : phase;
    case SfPhase.BREAK_CONTACT: return clear ? SfPhase.EXFIL : phase;
    case SfPhase.EVASION: return odds <= 1.5 ? SfPhase.EXFIL : phase;
    case SfPhase.EMERGENCY_EXTRACTION: case SfPhase.EXFIL: case SfPhase.ABORT_SCATTER: return home ? SfPhase.DEBRIEF : phase;
    default: return phase;
  }
}

// ---------------------------------------------------------------- logistic operations

export const LogType = {
  FLAG_DELIVERY: 0, COMBAT_RESUPPLY: 1, AT_RESUPPLY: 2, MEDEVAC: 3, FIELD_RECOVERY: 4, CHECKPOINT_CONSTRUCTION: 5, FORTIFICATION: 6,
  AERIAL_HOVER_RESUPPLY: 7, POW_TRANSFER: 8,
} as const;
export const LOG_TYPE_NAMES = ['Flag Delivery', 'Combat Resupply', 'Anti-Tank Resupply', 'MEDEVAC Shuttle', 'Field Recovery & Repair', 'Checkpoint Construction',
  'Fortification & Breach Prep', 'Aerial Hover Resupply', 'POW Transfer'];
export const LogMode = { ROUTINE_DUTY: 0, OPERATIONAL_MISSION: 1 } as const;
export const Support = { ARMORED_ESCORT: 1, AIR_COVER: 2, SMOKE_SCREEN: 4, ENGINEER_PLATOON: 8 } as const;
export const SUPPORT_NAMES = ['armoredEscort', 'airCover', 'smokeScreen', 'engineerPlatoon'];
/** Danger above which a logistic run becomes an operational mission (theater slot, supporting factors). */
export const DANGER_ESCALATE = 4;

/**
 * Danger memory of a point (0..10): enemy strength our side knows of near it plus the ground's frontline zone
 * (contested 3, rear breach 5, pocket 4).
 */
export function dangerMemory(enemyStrength: number, zone: number): number {
  const z = zone === 2 ? 3 : zone === 3 ? 5 : zone === 4 ? 4 : 0;
  return Math.min(10, z + enemyStrength * 0.6);
}

/** Supporting factors an operational logistic mission asks for, from its type and the danger. */
export function supportFactors(type: number, danger: number, hasAirThreat: boolean): number {
  let f = 0;
  if (danger > DANGER_ESCALATE) f |= Support.ARMORED_ESCORT;
  if (danger > 6 && !hasAirThreat) f |= Support.AIR_COVER;
  if (danger > 5 || type === LogType.MEDEVAC) f |= Support.SMOKE_SCREEN;
  if (type === LogType.CHECKPOINT_CONSTRUCTION || type === LogType.FORTIFICATION) f |= Support.ENGINEER_PLATOON;
  return f;
}
