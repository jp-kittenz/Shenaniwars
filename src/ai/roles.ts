/**
 * Infantry roles (Milestone 3, stage 2): twelve battlefield roles with distinct skins, the engineering triad's
 * capability gates, the four named special-forces teams, and the event-driven squad classifier. Pure data and
 * functions (unit-tested); the runtime that acts on them is src/systems/field-ops.js and the AI core.
 *
 * Roles sit on top of the soldier classes the AI core already reasons with (LEADER / RIFLEMAN / AT / SUPPORT /
 * SPOTTER / CREWMAN / PILOT): the class keeps the squad's fire-team shape and seat affinities, the role adds the
 * job — what a soldier can build, repair or heal, what he carries and how he looks.
 */

export const Role = {
  SOLDIER: 0, OPERATOR: 1, MEDIC: 2, SAPPER: 3, ENGINEER: 4, MECHANIC: 5, SCOUT: 6, SHOCK: 7, BREACHER: 8,
  MARKSMAN: 9, SF: 10, MORTAR: 11,
  /** Milestone 4: the thirteenth main role (independent / pair sniper). */
  SNIPER: 12,
} as const;
/** Main roles (Mortar Team is a weapon-crew attachment wearing the Soldier profile, see PROFILES). */
export const ROLE_COUNT = 13;
export const ROLE_NAMES = ['Soldier', 'Vehicle Operator', 'Medic', 'Sapper', 'Combat Engineer', 'Combat Mechanic', 'Scout',
  'Shock Trooper', 'Breacher', 'Marksman', 'Special Forces', 'Mortar Team', 'Sniper'];
/**
 * Render skins: the twelve Milestone-3 roles (0..11), the sniper's ghillie (12), a second special-forces skin
 * (each faction's two teams wear different shoulder patches), the mortar team's ammunition bearer (the gunner
 * carries the tube, the bearer the shells), the aircrew flight helmet and the ambulance crew. Every vertex carries
 * its skin bit set (bits 0..SKIN_COUNT-1) plus the cloth-tint flag, so all of them stay in one instanced batch
 * per team and detail level (4 draw calls).
 */
export const SKIN_SNIPER = 12;
export const SKIN_SF_B = 13;
export const SKIN_MORTAR_B = 14;
export const SKIN_AIRCREW = 15;
export const SKIN_AMBULANCE = 16;
export const SKIN_COUNT = 17;

// ---------------------------------------------------------------- 25 sub-role profiles (Milestone 4; SF sniper added)

/** Profile ids (0..23): a main role plus its specialisation. */
export const Profile = {
  RIFLEMAN: 0, AUTO_RIFLEMAN: 1, AT_RIFLEMAN: 2,
  VEOP_CREW: 3, VEOP_SO: 4, VEOP_PILOT: 5, VEOP_SUPPLY: 6, VEOP_RECON: 7, VEOP_MEDICAL: 8,
  MEDIC: 9, SAPPER: 10, ENGINEER: 11, MECH_GROUND: 12, MECH_AIR: 13, MECH_NAVAL: 14,
  SCOUT: 15, SHOCK: 16, BREACHER: 17, MARKSMAN: 18,
  SF_LEADER: 19, SF_MEDIC: 20, SF_RECON: 21, SF_OPERATOR: 22,
  SNIPER: 23,
  /** SF team sniper (slot 4): long-range overwatch of the team's approach and target. */
  SF_SNIPER: 24,
} as const;
export const PROFILE_COUNT = 25;
/** Pre-allocated profile slots (MM1 capacity). */
export const MAX_ROLE_PROFILES = 25;
export const PROFILE_NAMES = [
  'Rifleman', 'Automatic Rifleman', 'Anti-Tank Rifleman',
  'Standard Crew', 'Special Operations Driver/Pilot', 'Fixed-Wing & Attack Pilot', 'Logistics & Transport Driver/Pilot', 'Recon Vehicle Crew', 'Medical Ambulance Crew',
  'Combat Medic', 'Combat Sapper', 'Field Engineer', 'Ground Mechanic', 'Aviation Mechanic', 'Naval Mechanic',
  'Forward Scout', 'Assault Shock Trooper', 'CQB Breacher', 'Squad Designated Marksman',
  'SF Team Leader', 'SF Combat Medic', 'SF Recon Specialist', 'SF Breacher / Saboteur',
  'Independent / Pair Sniper',
  'SF Sniper',
];
/** Callsign prefix per profile (Mortar Team crews keep profile 0 and read `Mtr.`, see callsign()). */
export const PROFILE_PREFIX = [
  'Pvt.', 'Pvt.', 'Pvt.',
  'VeOp.', 'VeOp, SO.', 'VeOp, Plt.', 'VeOp, Sup.', 'VeOp, Rcn.', 'VeOp, M.',
  'Med.', 'Sap.', 'Eng.', 'Mech, Grd.', 'Mech, Air.', 'Mech, Nav.',
  'Sct.', 'Shk.', 'Brch.', 'Mrk.',
  'SF, Ldr.', 'SF, M.', 'SF, Rcn.', 'SF, Op.',
  'Snp.',
  'SF, Snp.',
];
/** Main role of each profile. */
export const PROFILE_ROLE = new Uint8Array([
  0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 3, 4, 5, 5, 5, 6, 7, 8, 9, 10, 10, 10, 10, 12, 10,
]);

/**
 * Kit bits a profile carries (what it is drawn with and what it can do with it). The render skin is derived
 * from the kit (PROFILE_SKIN) so the whole registry stays inside the one instanced batch.
 */
export const Kit = {
  RIFLE: 1 << 0, MG: 1 << 1, AT_LAUNCHER: 1 << 2, TANKER_HELMET: 1 << 3, FLIGHT_HELMET: 1 << 4, REPAIR_TORCH: 1 << 5,
  TRAUMA_KIT: 1 << 6, MINES: 1 << 7, COPE_CAGE: 1 << 8, ENTRENCHING: 1 << 9, TOOLBOX: 1 << 10, BINOCULARS: 1 << 11,
  LASER_DESIGNATOR: 1 << 12, EXTRA_FRAGS: 1 << 13, BREACH_CHARGE: 1 << 14, FLASHBANG: 1 << 15, DMR_OPTIC: 1 << 16,
  SUPPRESSED: 1 << 17, SATCHEL: 1 << 18, GHILLIE: 1 << 19, SNIPER_RIFLE: 1 << 20, SMOKE: 1 << 21, RED_CROSS: 1 << 22,
  MORTAR_TUBE: 1 << 23, MORTAR_BASEPLATE: 1 << 24,
} as const;
const K = Kit;
export const PROFILE_KIT = new Uint32Array([
  /* 0 rifleman      */ K.RIFLE | K.SMOKE,
  /* 1 auto rifleman */ K.MG | K.SMOKE,
  /* 2 AT rifleman   */ K.RIFLE | K.AT_LAUNCHER,
  /* 3 crew          */ K.TANKER_HELMET | K.REPAIR_TORCH,
  /* 4 SO pilot      */ K.FLIGHT_HELMET | K.SMOKE,
  /* 5 pilot         */ K.FLIGHT_HELMET,
  /* 6 logistics     */ K.TANKER_HELMET | K.TOOLBOX,
  /* 7 recon crew    */ K.TANKER_HELMET | K.BINOCULARS,
  /* 8 ambulance     */ K.TRAUMA_KIT | K.RED_CROSS,
  /* 9 medic         */ K.RIFLE | K.TRAUMA_KIT | K.RED_CROSS | K.SMOKE,
  /* 10 sapper       */ K.RIFLE | K.MINES | K.COPE_CAGE | K.ENTRENCHING,
  /* 11 engineer     */ K.MG | K.ENTRENCHING | K.TOOLBOX,
  /* 12 mech ground  */ K.RIFLE | K.TOOLBOX | K.REPAIR_TORCH,
  /* 13 mech air     */ K.RIFLE | K.TOOLBOX,
  /* 14 mech naval   */ K.RIFLE | K.TOOLBOX,
  /* 15 scout        */ K.RIFLE | K.BINOCULARS | K.LASER_DESIGNATOR | K.SMOKE,
  /* 16 shock        */ K.RIFLE | K.EXTRA_FRAGS | K.SMOKE,
  /* 17 breacher     */ K.RIFLE | K.BREACH_CHARGE | K.FLASHBANG,
  /* 18 marksman     */ K.RIFLE | K.DMR_OPTIC,
  /* 19 SF leader    */ K.RIFLE | K.SUPPRESSED | K.LASER_DESIGNATOR | K.SMOKE,
  /* 20 SF medic     */ K.RIFLE | K.SUPPRESSED | K.TRAUMA_KIT,
  /* 21 SF recon     */ K.RIFLE | K.SUPPRESSED | K.BINOCULARS | K.LASER_DESIGNATOR,
  /* 22 SF operator  */ K.RIFLE | K.SUPPRESSED | K.SATCHEL | K.BREACH_CHARGE,
  /* 23 sniper       */ K.SNIPER_RIFLE | K.GHILLIE | K.BINOCULARS,
  /* 24 SF sniper    */ K.SNIPER_RIFLE | K.SUPPRESSED | K.GHILLIE | K.BINOCULARS,
]);

/**
 * Profile of a soldier from his role, class and (for vehicle operators) the vehicle family he is mustered for.
 * @param role  main role (Role.*)
 * @param cls   soldier class (LEADER / RIFLEMAN / AT / SUPPORT / SPOTTER / CREWMAN / PILOT)
 * @param veh   vehicle type id the operator is mustered for ('' unknown)
 * @param sfSlot SF: slot in the team (0 leader … 5)
 */
export function profileFor(role: number, cls: number, veh = '', sfSlot = -1, aviation = false): number {
  switch (role) {
    case Role.SOLDIER: case Role.MORTAR: return cls === C.AT ? Profile.AT_RIFLEMAN : cls === C.SUPPORT && role === Role.SOLDIER ? Profile.AUTO_RIFLEMAN : Profile.RIFLEMAN;
    case Role.OPERATOR: return operatorProfile(veh, cls);
    case Role.MEDIC: return Profile.MEDIC;
    case Role.SAPPER: return Profile.SAPPER;
    case Role.ENGINEER: return Profile.ENGINEER;
    case Role.MECHANIC: return aviation ? Profile.MECH_AIR : Profile.MECH_GROUND;
    case Role.SCOUT: return Profile.SCOUT;
    case Role.SHOCK: return Profile.SHOCK;
    case Role.BREACHER: return Profile.BREACHER;
    case Role.MARKSMAN: return Profile.MARKSMAN;
    case Role.SF: return sfSlot === 0 ? Profile.SF_LEADER : sfSlot === 3 ? Profile.SF_MEDIC : sfSlot === 5 ? Profile.SF_RECON : sfSlot === 4 ? Profile.SF_SNIPER : Profile.SF_OPERATOR;
    case Role.SNIPER: return Profile.SNIPER;
    default: return Profile.RIFLEMAN;
  }
}

const SO_AIR = new Set(['reconheli']);
const ATTACK_AIR = new Set(['heli', 'attackheli', 'gunship', 'strikejet', 'fighter', 'fighter2', 'fighter3', 'lightattack']);
const LOGI_AIR = new Set(['transportheli', 'heavyheli', 'transportplane']);
const LOGI_GROUND = new Set(['truck', 'supply', 'atcst', 'ost', 'cev']);
const RECON_GROUND = new Set(['brdm', 'tigr', 'uaz', 'jeep']);
const MEDICAL = new Set(['linza']);

/** Vehicle Operator specialisation by the vehicle he is mustered for (pilots without one fly attack aircraft). */
export function operatorProfile(veh: string, cls: number): number {
  if (MEDICAL.has(veh)) return Profile.VEOP_MEDICAL;
  if (SO_AIR.has(veh)) return Profile.VEOP_SO;
  if (ATTACK_AIR.has(veh)) return Profile.VEOP_PILOT;
  if (LOGI_AIR.has(veh) || LOGI_GROUND.has(veh)) return Profile.VEOP_SUPPLY;
  if (RECON_GROUND.has(veh)) return Profile.VEOP_RECON;
  return cls === C.PILOT ? Profile.VEOP_PILOT : Profile.VEOP_CREW;
}

/**
 * How well an operator profile suits a vehicle type (seat-ticket affinity): 1 his own family, 0.6 another
 * operator family of the same domain (ground / air), 0.25 across domains. Crews still take any free vehicle when
 * nobody better is near — the affinity only orders the candidates.
 */
export function profileAffinity(profile: number, veh: string): number {
  const own = operatorProfile(veh, AIR_ANY.has(veh) ? C.PILOT : C.CREWMAN);
  if (own === profile) return 1;
  const air = (p: number) => p === Profile.VEOP_PILOT || p === Profile.VEOP_SO;
  if (air(own) === air(profile)) return 0.6;
  return 0.25;
}
const AIR_ANY = new Set([...SO_AIR, ...ATTACK_AIR, ...LOGI_AIR]);

/** Render skin of a profile (role skin, with the aircrew / ambulance / SF-B / mortar-bearer variants). */
export function profileSkin(profile: number, role: number, sfTeam = -1, mortarBearer = false): number {
  if (profile === Profile.SNIPER) return SKIN_SNIPER;
  if (profile === Profile.VEOP_PILOT || profile === Profile.VEOP_SO) return SKIN_AIRCREW;
  if (profile === Profile.VEOP_MEDICAL) return SKIN_AMBULANCE;
  if (role === Role.SF) return sfTeam === 1 ? SKIN_SF_B : Role.SF;
  if (role === Role.MORTAR) return mortarBearer ? SKIN_MORTAR_B : Role.MORTAR;
  return role;
}

/** Callsign prefix of a soldier (mortar crews read `Mtr.` on the rifleman profile; NCOs `Cpl.`). */
export function callsign(profile: number, role: number, leader = false): string {
  if (role === Role.MORTAR) return 'Mtr.';
  if (profile <= Profile.AT_RIFLEMAN && leader) return 'Cpl.';
  return PROFILE_PREFIX[profile] ?? 'Pvt.';
}

/** Active soldier capacity (MM1: 250 v 250 = 500, indices 0..499; also the Micro-MLP's slot count). */
export const MAX_SOLDIERS = 500;
/** Strategic reserves per side (MM1: 50): held at the HQ, committed at IMPORTANCE ≥ 80 %, never replaced. */
export const STRATEGIC_RESERVE_PER_SIDE = 50;
/**
 * Per-soldier SoA slot capacity: MM2 headroom (500 v 500 = 1,000). MM1 fills 500 active plus the 2 × 2 × 25 PMC
 * contractors (indices 500..599); every per-soldier typed array is allocated at this size once, so MM2's activation
 * changes counts, not layouts. The Micro-MLP keeps its 500-slot layout (reserves decide at neutral 1×).
 * The navy's ship crews and aircrews come on top (1,146 soldiers in all): a soldier past the end of these arrays read
 * `undefined` from them, and a pilot's time step came out NaN — his helicopter froze in the air.
 */
export const SOLDIER_CAPACITY = 2048;
/** Soldier objects MM1 musters (active + reserves). */
export const MM1_SOLDIERS = MAX_SOLDIERS + 2 * STRATEGIC_RESERVE_PER_SIDE;

/** Soldier classes (mirrors types.ts SoldierClass, kept local so this module has no imports). */
const C = { LEADER: 0, RIFLEMAN: 1, AT: 2, SUPPORT: 3, SPOTTER: 4, CREWMAN: 5, PILOT: 6 };

/**
 * Squad role templates (six per squad, in fire-team template order LEADER, RIFLEMAN, AT, SUPPORT, RIFLEMAN,
 * SPOTTER). Squads cycle through them so every company has line, assault, engineer, pioneer and fire-support
 * squads.
 */
export const SQUAD_ROLES: readonly (readonly number[])[] = [
  /* line      */ [Role.SOLDIER, Role.SOLDIER, Role.SOLDIER, Role.MEDIC, Role.SHOCK, Role.SCOUT],
  /* assault   */ [Role.SHOCK, Role.BREACHER, Role.SOLDIER, Role.MEDIC, Role.SHOCK, Role.MARKSMAN],
  /* engineers */ [Role.ENGINEER, Role.ENGINEER, Role.ENGINEER, Role.MEDIC, Role.ENGINEER, Role.ENGINEER],
  /* pioneers  */ [Role.SOLDIER, Role.SAPPER, Role.SOLDIER, Role.MECHANIC, Role.SAPPER, Role.SCOUT],
  /* fire spt  */ [Role.SOLDIER, Role.MORTAR, Role.MORTAR, Role.MORTAR, Role.SNIPER, Role.SCOUT], // 3-man mortar crew
  /* line 2    */ [Role.SOLDIER, Role.MECHANIC, Role.SOLDIER, Role.MEDIC, Role.SAPPER, Role.MARKSMAN],
];
export const SQUAD_KIND_NAMES = ['line', 'assault', 'engineers', 'pioneers', 'fire support', 'line'];

/** Named special-forces teams per faction (two each), staged at the main HQ. */
export const SF_TEAMS: Record<string, readonly [string, string]> = {
  torsa: ['Spetkrill', 'TSB Omega Group'],
  pampalona: ['Alpha Force', 'Viper Team-8'],
};

/**
 * Role (and skin) of the `index`-th soldier of a team. `infantry` soldiers come first in squads of six; the last
 * two infantry squads are the faction's special forces; crewmen and pilots are vehicle operators.
 * @returns [role, skin, sfTeam (-1 / 0 / 1), squad kind (-1 for crews)]
 */
export function roleFor(index: number, cls: number, infantry: number): [number, number, number, number] {
  if (cls === C.CREWMAN || cls === C.PILOT) return [Role.OPERATOR, Role.OPERATOR, -1, -1];
  const squad = Math.floor(index / 6), squads = Math.floor(infantry / 6);
  // The last two full squads of the line: the named special-forces teams (squad 0 holds the human player).
  if (squads >= 4 && squad >= squads - 2 && squad < squads) {
    const team = squad - (squads - 2);
    return [Role.SF, team === 0 ? Role.SF : SKIN_SF_B, team, -2];
  }
  const kind = squad % SQUAD_ROLES.length;
  // The player's squad (squad 0) is always a line squad.
  const r = SQUAD_ROLES[squad === 0 ? 0 : kind][index % 6];
  // Mortar crew: the gunner (rifleman slot) and two ammunition bearers / loaders.
  const skin = r === Role.MORTAR && cls !== C.RIFLEMAN ? SKIN_MORTAR_B : r === Role.SNIPER ? SKIN_SNIPER : r;
  return [r, skin, -1, squad === 0 ? 0 : kind];
}

/** Role weapon (overrides the faction rifle); null keeps the faction's rifle. */
export function roleWeapon(role: number, cls: number): string | null {
  switch (role) {
    case Role.MARKSMAN: return 'svd';
    case Role.ENGINEER: return 'rpk16';
    case Role.BREACHER: return 'saiga12';
    case Role.SF: return 'vss';
    case Role.SNIPER: return 'sv98';
    case Role.OPERATOR: case Role.MECHANIC: case Role.SAPPER: return cls === C.AT ? null : 'pdw';
    default: return null;
  }
}

// ---------------------------------------------------------------- engineering triad: capability gates

export const Cap = {
  MINES: 1, SMALL_TURRET: 2, HASTY_COVER: 4, WHEEL_REPAIR: 8, TRENCH: 16, BARRACKS: 32, CHECKPOINT: 64, FULL_REPAIR: 128,
  HEAL: 256, MORTAR: 512, BREACH: 1024,
  /** Milestone 4: sappers weld cope cages / armour skirts onto vehicles and bunkers; Tier-2 surgery. */
  COPE_CAGE: 2048, SURGERY: 4096,
  /** Sappers: anti-tank obstacles (Czech hedgehogs) across an armour approach. */
  OBSTACLES: 8192,
} as const;

/** What each role can do (bit set of Cap). */
export const ROLE_CAPS: readonly number[] = [
  /* Soldier   */ 0,
  /* Operator  */ 0,
  /* Medic     */ Cap.HEAL | Cap.SURGERY,
  /* Sapper    */ Cap.MINES | Cap.SMALL_TURRET | Cap.HASTY_COVER | Cap.WHEEL_REPAIR | Cap.COPE_CAGE | Cap.OBSTACLES,
  /* Engineer  */ Cap.TRENCH | Cap.BARRACKS | Cap.CHECKPOINT | Cap.HASTY_COVER,
  /* Mechanic  */ Cap.FULL_REPAIR,
  /* Scout     */ 0,
  /* Shock     */ Cap.BREACH,
  /* Breacher  */ Cap.BREACH,
  /* Marksman  */ 0,
  /* SF        */ Cap.MINES | Cap.BREACH | Cap.HEAL | Cap.SURGERY,
  /* Mortar    */ Cap.MORTAR,
  /* Sniper    */ 0,
];

export function can(role: number, cap: number): boolean { return ((ROLE_CAPS[role] ?? 0) & cap) !== 0; }

/**
 * How much of a vehicle a role may repair, as the health fraction it can bring the vehicle up to (0: none).
 * Sappers only patch wheels and tyres on wheeled vehicles (up to 60 %); mechanics do full repairs (hull, turret,
 * engine, tracks) on anything.
 */
export function repairCeiling(role: number, tracked: boolean): number {
  if (can(role, Cap.FULL_REPAIR)) return 1;
  if (can(role, Cap.WHEEL_REPAIR)) return tracked ? 0 : 0.6;
  return 0;
}

/** Repair rate (fraction of the vehicle's health per second) by role. */
export function repairRate(role: number): number { return can(role, Cap.FULL_REPAIR) ? 0.035 : can(role, Cap.WHEEL_REPAIR) ? 0.015 : 0; }

/** Builds a combat-engineer group (3–6) can raise, with their work-seconds per stage. */
export const Build = { TRENCH: 0, BARRACKS: 1, CHECKPOINT: 2, MG_NEST: 3, MINEFIELD: 4, SANDBAGS: 5, HEDGEHOGS: 6 } as const;
export const BUILD_NAMES = ['modular trench', 'forward barracks', 'checkpoint', 'MG emplacement', 'minefield', 'sandbag cover', 'hedgehog line'];
/** Engineer-seconds per stage, and stages, per build. */
export const BUILD_WORK = [24, 60, 90, 20, 8, 10, 18];
export const BUILD_STAGES = [3, 1, 1, 1, 1, 1, 1];
export const TRENCH_STAGE_NAMES = ['earth parapet', 'sandbagged trench', 'overhead-covered firing bay'];
/** Engineers a build needs at once (a lone engineer cannot raise a checkpoint). */
export const BUILD_CREW = [2, 3, 3, 1, 1, 1, 1];
/** Which role capability each build needs. */
export const BUILD_CAP = [Cap.TRENCH, Cap.BARRACKS, Cap.CHECKPOINT, Cap.SMALL_TURRET, Cap.MINES, Cap.HASTY_COVER, Cap.OBSTACLES];

// ---------------------------------------------------------------- squad classification

export const SquadClass = {
  LIGHT: 0, MOTORIZED: 1, MECHANIZED: 2, ARMORED: 3, CAVALRY: 4, AIRBORNE: 5, AIRMOBILE: 6, MARINE: 7, ALPINE: 8,
} as const;
export const SQUAD_CLASS_NAMES = ['Light Infantry', 'Motorized', 'Mechanized', 'Armored', 'Armored Cavalry', 'Airborne', 'Airmobile', 'Marine', 'Alpine'];
export const SQUAD_CLASS_TAGS = ['LIGHT', 'MOT', 'MECH', 'ARMOR', 'CAV', 'AIRBORNE', 'AIRMOBILE', 'MARINE', 'ALPINE'];

/** Vehicle families the classifier needs (by vehicle type id). */
const WHEELED_LIGHT = new Set(['truck', 'uaz', 'tigr', 'supply', 'jeep', 'ost']);
const IFV_APC = new Set(['ifv', 'ifv2', 'apc', 'atcst']);
const TANKS = new Set(['mbt', 'ht', 'tank', 'lt']);
const RECON = new Set(['brdm', 'lt']);
const ROTARY = new Set(['transportheli', 'heavyheli', 'reconheli', 'gunship', 'heli', 'attackheli']);
const AMPHIBIOUS = new Set(['ifv2', 'brdm']);

export interface SquadFacts {
  /** Type id of the vehicle the squad is paired with (its own transport / the one it rides), '' none. */
  vehicle: string;
  /** Aboard a cargo aircraft staged for a paradrop. */
  paradrop: boolean;
  /** Members that are scouts / marksmen / crew operators (counts). */
  scouts: number; operators: number; members: number;
  /** Squad centre over water or heading across it (coastal crossing). */
  water: boolean;
  /** Mean ground height above sea and slope at the squad (m, 0..1). */
  elevation: number; slope: number;
}

/** Elevation (m above sea) and slope from which a foot squad counts as alpine. */
export const ALPINE_ELEVATION = 38, ALPINE_SLOPE = 0.32;

/**
 * Classifies a squad from its current facts (event-driven: on roster change, boarding / leaving a vehicle,
 * airborne insertion, or crossing an elevation band — never polled per frame).
 */
export function classifySquad(f: SquadFacts): number {
  if (f.paradrop) return SquadClass.AIRBORNE;
  const v = f.vehicle;
  if (v) {
    if (ROTARY.has(v)) return SquadClass.AIRMOBILE;
    if (v === 'transportplane') return SquadClass.AIRBORNE;
    if (f.water && AMPHIBIOUS.has(v)) return SquadClass.MARINE;
    if (TANKS.has(v) && f.operators * 2 >= f.members) return SquadClass.ARMORED;
    if ((RECON.has(v) || v === 'tigr') && f.scouts > 0) return SquadClass.CAVALRY;
    if (TANKS.has(v)) return SquadClass.ARMORED;
    if (IFV_APC.has(v)) return SquadClass.MECHANIZED;
    if (WHEELED_LIGHT.has(v)) return SquadClass.MOTORIZED;
    return SquadClass.MOTORIZED;
  }
  if (f.elevation >= ALPINE_ELEVATION || f.slope >= ALPINE_SLOPE) return SquadClass.ALPINE;
  return SquadClass.LIGHT;
}
