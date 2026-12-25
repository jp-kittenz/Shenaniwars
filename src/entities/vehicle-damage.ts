/**
 * Milestone 5: simplified War Thunder-style module damage (src/entities/vehicle-damage.ts).
 *
 * Every vehicle type gets an armour profile (hull and turret front / side / rear / roof in mm, material, ERA bricks,
 * glass) and a set of internal modules (12 types) laid out as spheres in body-local space, plus its crew seats.
 * A round that strikes a vehicle is resolved by ballistics.ts against the struck face; if it gets through, its core
 * travels on through the interior and spall fans out in a cone: whatever module or crewman lies on those paths is
 * hit. Modules go GREEN (>75 %) → YELLOW (40–75 %) → ORANGE (1–39 %) → RED (0 %), with physical consequences:
 *   ENGINE / JET_TURBINE red: no propulsion (aircraft declare MAYDAY);  TRACKS_OR_WHEELS / TRANSMISSION red: mobility
 *   kill (the turret still fights);  AMMO_RACK red: a 3 s flame cook-off, the crew bails out, then a detonation scaled
 *   by the rounds actually left (an empty rack only scorches);  FUEL_TANK red: an internal fire at 12 hp/s with two
 *   automatic extinguisher charges;  OPTICS_RADAR red: the gunner is blind beyond 120 m and radars go dark;
 *   TAIL_ROTOR red: yaw spin → MAYDAY (coaxial rotors are immune);  MAIN_ROTOR / CONTROL_SURFACES red: MAYDAY.
 * Also: embarked troops and cargo vehicles take spall, 81 mm smoke when painted or immobilised, flooding in water,
 * and a 6 m tow tether. Mechanics restore modules worst-first through Vehicle.repair.
 *
 * No allocation per hit: module tables are built once per vehicle type, per-vehicle state is fixed typed arrays.
 */
import { settle } from '../core/shape.ts';
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { ammoOf, resolveImpact, Outcome, spallCone, SPALL, AmmoKind, Mat, isKinetic, deflect, OUT3, type AmmoProfile } from '../systems/ballistics.ts';

export const Mod = {
  ENGINE: 0, TRANSMISSION: 1, TRACKS_OR_WHEELS: 2, TURRET_RING: 3, GUN_BREECH_BARREL: 4, AMMO_RACK: 5, FUEL_TANK: 6,
  OPTICS_RADAR: 7, MAIN_ROTOR: 8, TAIL_ROTOR: 9, JET_TURBINE: 10, CONTROL_SURFACES: 11,
} as const;
export const MOD_NAMES = ['ENGINE', 'TRANSMISSION', 'TRACKS_OR_WHEELS', 'TURRET_RING', 'GUN_BREECH_BARREL', 'AMMO_RACK', 'FUEL_TANK',
  'OPTICS_RADAR', 'MAIN_ROTOR', 'TAIL_ROTOR', 'JET_TURBINE', 'CONTROL_SURFACES'];
/** Damage points that take a module from 100 % to 0 %. */
const MOD_HP = new Float32Array([400, 300, 300, 350, 280, 240, 260, 120, 420, 200, 360, 260]);
/**
 * What each module soaks off a penetrator passing through it (mm RHA equivalent): the engine block and the gun breech
 * stop a lot, the fuel stops a shaped-charge jet far better than a dart (FUEL_JET), a crewman very little (CREW_MM).
 * The interior is a real layout of these volumes (moduleTable): what sits behind what decides what a round reaches.
 */
export const MOD_MM = new Float32Array([130, 90, 25, 45, 160, 30, 55, 10, 12, 6, 85, 6]);
export const FUEL_JET = 4, CREW_MM = 14;
const HT = new Float32Array(40), HI = new Int16Array(40);

export const ModState = { GREEN: 0, YELLOW: 1, ORANGE: 2, RED: 3 } as const;
export const MOD_STATE_NAMES = ['GREEN', 'YELLOW', 'ORANGE', 'RED'];
export function modState(integrity: number): number {
  return integrity > 0.75 ? ModState.GREEN : integrity >= 0.4 ? ModState.YELLOW : integrity > 0 ? ModState.ORANGE : ModState.RED;
}

// ------------------------------------------------------------------ armour profiles

/** Zones: 0..3 hull front / side / rear / roof, 4..7 turret front / side / rear / roof. */
export const ZONE_NAMES = ['hull front', 'hull side', 'hull rear', 'hull roof', 'turret front', 'turret side', 'turret rear', 'turret roof'];

export interface ArmourProfile {
  name: string;
  /** mm, [front, side, rear, roof]. */
  hull: number[];
  turret: number[] | null;
  /** Material of the frontal zones and of the rest. */
  matFront: number;
  mat: number;
  /** ERA bricks per zone (hull F/S, turret F/S) and their add-on (mm vs APFSDS / vs HEAT). */
  era: number[];
  /** Layout family for the module table. */
  layout: 'tank' | 'ifv' | 'truck' | 'car' | 'heli' | 'jet' | 'static';
  /** Bustle ammunition (turret rear) instead of a hull carousel. */
  bustle?: boolean;
  /** Blow-out panels over the bustle rack: a rack fire vents out of the turret rear and the crew lives. */
  blowout?: boolean;
  engineFront?: boolean;
  /** Turret starts at this fraction of the hull half-height above the centre. */
  turretY?: number;
  coaxial?: boolean;
  twinEngine?: boolean;
  /** Unmanned turret: crew sit in the hull, turret hits never reach them. */
  unmanned?: boolean;
  /** Carries rounds / rockets / missiles / cargo that can go up (sympathetic detonation). */
  ammo?: boolean;
  optics?: boolean;
  /** Deepest water (m) it can ford before the engine floods (amphibious: swims). */
  ford: number;
  /** 81 mm smoke launchers. */
  smoke?: boolean;
  /** Can tow an immobilised friendly vehicle. */
  tow?: boolean;
  /** Cargo hold (embarked troops / vehicles take spall). */
  hold?: boolean;
}

const A = (name: string, hull: number[], turret: number[] | null, layout: ArmourProfile['layout'], o: Partial<ArmourProfile> = {}): ArmourProfile =>
  ({ name, hull, turret, layout, matFront: o.matFront ?? o.mat ?? Mat.RHA, mat: o.mat ?? Mat.RHA, era: o.era ?? [0, 0, 0, 0], ford: o.ford ?? 1.0, blowout: o.blowout ?? !!o.bustle, ...o } as ArmourProfile);

/** Structural wear past which a vehicle is beyond repair (see VehicleDamageState.wear). */
export const IRREPARABLE = 2.4;
const _hp = { x: 0, y: 0, z: 0 };

/** Per vehicle type (vehicle-defs.js). Figures from the M5 roster; types it does not list are given close analogues. */
export const ARMOUR: Record<string, ArmourProfile> = {
  // Pampalona (placeholders): an MBT, a scout car, a gunship.
  tank: A('MBT', [640, 105, 50, 28], [720, 210, 65, 35], 'tank', { matFront: Mat.COMPOSITE, era: [3, 2, 3, 0], bustle: true, ammo: true, optics: true, ford: 2.5, smoke: true }),
  jeep: A('scout car', [4, 4, 4, 2], null, 'car', { ford: 0.8 }),
  heli: A('gunship', [24, 14, 14, 14], null, 'heli', { matFront: Mat.TITANIUM, mat: Mat.AIRFRAME, ammo: true, optics: true, hold: true }),
  // Pampalona (roster part 1): own profiles; the module layout comes from the profile's family.
  pim1a2: A('PiM1A2', [700, 120, 55, 30], [900, 250, 70, 38], 'tank', { matFront: Mat.COMPOSITE, bustle: true, ammo: true, optics: true, ford: 1.2, smoke: true }),
  pim1a2sep3: A('PiM1A2 SEPv3', [760, 130, 60, 32], [980, 280, 75, 40], 'tank', { matFront: Mat.COMPOSITE, era: [0, 2, 0, 0], bustle: true, ammo: true, optics: true, ford: 1.2, smoke: true }),
  pim2a4: A('PiM2A4E1', [70, 45, 30, 20], [60, 40, 30, 20], 'ifv', { era: [2, 2, 0, 0], ammo: true, optics: true, ford: 1.0, smoke: true, hold: true }),
  aicv30: A('AICV-30', [45, 30, 20, 12], [30, 20, 15, 10], 'ifv', { unmanned: true, ammo: true, optics: true, ford: 1.5, smoke: true, hold: true }),
  pim1126: A('PiM1126', [30, 20, 15, 10], [14, 10, 8, 8], 'ifv', { unmanned: true, ammo: true, optics: true, ford: 1.2, smoke: true, hold: true }),
  pim1127: A('PiM1127', [30, 20, 15, 10], [14, 10, 8, 8], 'ifv', { unmanned: true, ammo: true, optics: true, ford: 1.2, smoke: true }),
  pim1301: A('PiM1301', [3, 3, 3, 2], null, 'car', { ford: 0.75 }),
  vampa4: A('VAMP A4', [8, 5, 5, 4], null, 'truck', { ford: 1.2, tow: true, hold: true }),
  atvampa4: A('AT-VAMP A4', [12, 8, 8, 6], [12, 8, 8, 6], 'truck', { ammo: true, ford: 1.2 }),
  cstvampa4: A('CST-VAMP A4', [12, 8, 8, 6], [12, 8, 8, 6], 'truck', { ammo: true, ford: 1.2 }),
  pim1087: A('PiM1087', [22, 16, 14, 12], null, 'truck', { ammo: true, ford: 1.2, tow: true }),
  pim202: A('PiM202', [22, 14, 12, 10], null, 'car', { ammo: true, ford: 0.8, hold: true }),
  mrt53: A('MRT-53', [8, 5, 5, 4], null, 'truck', { optics: true, ford: 1.2 }),
  hurricane: A('Hurricane', [12, 8, 8, 6], null, 'truck', { ammo: true, ford: 1.2 }),
  pimshoraa: A('PiM-SHORAA', [30, 20, 15, 10], [16, 12, 10, 8], 'ifv', { unmanned: true, ammo: true, optics: true, ford: 1.2, smoke: true }),
  vengeance: A('Vengeance', [6, 4, 4, 3], [8, 6, 6, 6], 'truck', { ammo: true, optics: true, ford: 0.8 }),
  pim270: A('PiM270', [20, 15, 12, 10], null, 'truck', { ammo: true, optics: true, ford: 1.0 }),
  pim270a2: A('PiM270A2', [30, 20, 15, 12], null, 'truck', { ammo: true, optics: true, ford: 1.0 }),
  pim1150: A('PiM1150', [700, 120, 55, 30], [120, 60, 40, 25], 'tank', { matFront: Mat.COMPOSITE, ford: 1.2, tow: true, optics: true, smoke: true }),
  pim997: A('PiM997A3', [6, 4, 4, 3], null, 'car', { ford: 0.8, hold: true }),
  // Pampalona (roster part 2): artillery and the air arm.
  pim142: A('PiM142 MORAS', [14, 9, 8, 6], null, 'truck', { ammo: true, optics: true, ford: 1.0 }),
  pim109a7: A('PiM109A7', [45, 32, 20, 16], [45, 32, 20, 16], 'ifv', { mat: Mat.ALUMINUM, bustle: true, ammo: true, optics: true, ford: 1.1, smoke: true }),
  pha64: A('PHA-64 Athabas', [26, 12, 12, 12], null, 'heli', { matFront: Mat.TITANIUM, mat: Mat.AIRFRAME, ammo: true, optics: true }),
  phu72: A('PHU-72', [5, 4, 4, 4], null, 'heli', { mat: Mat.AIRFRAME, hold: true }),
  pht53k: A('PHT-53K Grand Monarch', [14, 8, 8, 8], null, 'heli', { mat: Mat.AIRFRAME, hold: true }),
  phut60: A('PHUT-60 Raven', [12, 7, 7, 7], null, 'heli', { mat: Mat.AIRFRAME, hold: true }),
  pha1z: A('PHA-1Z Seal', [20, 10, 10, 10], null, 'heli', { matFront: Mat.TITANIUM, mat: Mat.AIRFRAME, ammo: true, optics: true }),
  pharec6: A('PHAREC-6 Small Eagle', [5, 4, 4, 4], null, 'heli', { mat: Mat.AIRFRAME, optics: true }),
  pan10: A('PAN-10 Colt', [38, 16, 16, 16], null, 'jet', { matFront: Mat.TITANIUM, mat: Mat.AIRFRAME, twinEngine: true, ammo: true, optics: true }),
  fp35: A('FP-35 Tempest II', [14, 8, 8, 8], null, 'jet', { mat: Mat.AIRFRAME, ammo: true, optics: true }),
  fp22: A('FP-22 Tyrant', [15, 9, 9, 9], null, 'jet', { mat: Mat.AIRFRAME, twinEngine: true, ammo: true, optics: true }),
  fp16: A('FP-16 Combat Hawk', [12, 7, 7, 7], null, 'jet', { mat: Mat.AIRFRAME, ammo: true, optics: true }),
  pan1k: A('PAN-1K Sky Incursor II', [10, 6, 6, 6], null, 'jet', { mat: Mat.AIRFRAME, ammo: true, optics: true }),
  pan27j: A('PAN-27J', [12, 7, 7, 7], null, 'jet', { mat: Mat.AIRFRAME, twinEngine: true, hold: true }),
  // Torsa.
  mbt: A('M-90M', [690, 115, 55, 30], [780, 240, 70, 38], 'tank', { matFront: Mat.COMPOSITE, era: [3, 2, 3, 0], ammo: true, optics: true, ford: 2.5, smoke: true }),
  ht: A('M-80BVM', [640, 105, 50, 28], [720, 210, 65, 35], 'tank', { matFront: Mat.COMPOSITE, era: [3, 2, 3, 0], ammo: true, optics: true, ford: 2.5, smoke: true }),
  lt: A('Sprut-SD', [40, 18, 15, 10], [45, 25, 15, 12], 'tank', { mat: Mat.ALUMINUM, ammo: true, optics: true, ford: 1.5, smoke: true }),
  apc: A('CAV-90', [32, 18, 14, 10], [35, 20, 14, 10], 'ifv', { ammo: true, optics: true, ford: 1.5, smoke: true, tow: false, hold: true }),
  ifv: A('TCM-2', [33, 19, 16, 10], [38, 22, 16, 12], 'ifv', { engineFront: true, ammo: true, optics: true, ford: 1.5, smoke: true, tow: true, hold: true }),
  ifv2: A('Pazurganet-2', [95, 55, 35, 22], [95, 55, 35, 22], 'ifv', { matFront: Mat.COMPOSITE, era: [2, 1, 0, 0], engineFront: true, unmanned: true, ammo: true, optics: true, ford: 1.5, smoke: true, hold: true }),
  brdm: A('ZMB-2', [24, 14, 12, 8], [14, 10, 8, 8], 'ifv', { ammo: true, optics: true, ford: 1.5 }),
  spaag: A('BSA-44U Tukana', [18, 14, 10, 9], [18, 14, 10, 9], 'ifv', { ammo: true, optics: true, ford: 1.0 }),
  howitzer: A('TAS-S', [32, 20, 16, 14], [32, 20, 16, 14], 'ifv', { bustle: true, ammo: true, optics: true, ford: 1.2 }),
  cev: A('TORA-2M', [580, 105, 50, 28], [80, 40, 30, 20], 'tank', { matFront: Mat.COMPOSITE, ford: 1.8, tow: true, optics: true }),
  truck: A('Takolav 4450', [8, 4, 4, 4], null, 'truck', { ford: 1.2, tow: true, hold: true }),
  supply: A('Takolav 5570', [26, 20, 16, 12], [26, 20, 16, 12], 'truck', { ammo: true, ford: 1.2 }),
  atcst: A('Takoma 5580', [26, 20, 16, 12], [26, 20, 16, 12], 'truck', { ammo: true, ford: 1.2 }),
  ost: A('Takoma 7800A', [24, 18, 16, 12], null, 'truck', { ammo: true, ford: 1.2, tow: true }),
  mlrs: A('Suraga M1', [12, 6, 6, 6], null, 'truck', { ammo: true, ford: 1.2 }),
  grad: A('BD-21 Kalora', [8, 5, 5, 5], null, 'truck', { ammo: true, ford: 1.2 }),
  smerch: A('BD-30 Kaskov', [14, 8, 8, 8], null, 'truck', { ammo: true, optics: true, ford: 1.2 }),
  tel: A('Alexander MS', [18, 12, 10, 8], null, 'truck', { ammo: true, ford: 1.2 }),
  radar: A('2S96T', [12, 6, 6, 6], null, 'truck', { optics: true, ford: 1.2 }),
  sam: A('Mangari-M1', [16, 14, 14, 10], [14, 14, 14, 10], 'truck', { ammo: true, optics: true, ford: 1.2 }),
  uaz: A('UGAL-469', [4, 4, 4, 2], null, 'car', { ford: 0.7 }),
  tigr: A('Pananta-R', [22, 16, 14, 10], null, 'car', { ford: 1.0, hold: true }),
  linza: A('Latizka-S', [26, 18, 16, 12], null, 'car', { ford: 1.0, hold: true }),
  attackheli: A('TAK-50', [28, 12, 12, 12], null, 'heli', { matFront: Mat.TITANIUM, mat: Mat.AIRFRAME, coaxial: true, ammo: true, optics: true }),
  transportheli: A('Mali-8', [10, 6, 6, 6], null, 'heli', { mat: Mat.AIRFRAME, hold: true }),
  gunship: A('Mali 24', [14, 7, 7, 7], null, 'heli', { mat: Mat.AIRFRAME, ammo: true, hold: true }),
  reconheli: A('Mali 2', [6, 4, 4, 4], null, 'heli', { mat: Mat.AIRFRAME, optics: true }),
  mi8r: A('Mali 17', [10, 6, 6, 6], null, 'heli', { mat: Mat.AIRFRAME, hold: true, optics: true }),
  heavyheli: A('Mali 26', [16, 8, 8, 8], null, 'heli', { mat: Mat.AIRFRAME, hold: true }),
  strikejet: A('Tan-25', [34, 14, 14, 14], null, 'jet', { matFront: Mat.TITANIUM, mat: Mat.AIRFRAME, twinEngine: true, ammo: true, optics: true }),
  lightattack: A('YUGA 130', [12, 7, 7, 7], null, 'jet', { mat: Mat.AIRFRAME, twinEngine: true, ammo: true }),
  fighter: A('Tan-27', [14, 8, 8, 8], null, 'jet', { mat: Mat.AIRFRAME, twinEngine: true, ammo: true, optics: true }),
  fighter2: A('MAG 31', [14, 8, 8, 8], null, 'jet', { mat: Mat.AIRFRAME, twinEngine: true, ammo: true, optics: true }),
  fighter3: A('TAN 35', [14, 8, 8, 8], null, 'jet', { mat: Mat.AIRFRAME, twinEngine: true, ammo: true, optics: true }),
  transportplane: A('Ki 212', [14, 8, 8, 8], null, 'jet', { mat: Mat.AIRFRAME, twinEngine: true, hold: true }),
  hmgturret: A('HMG emplacement', [10, 2, 2, 2], null, 'static', { ammo: true }),
  aaturret: A('ZU-23', [10, 2, 2, 2], null, 'static', { ammo: true }),
  searchlight: A('searchlight', [3, 2, 2, 2], null, 'static', { optics: true }),
  coastgun: A('coastal gun', [60, 40, 40, 30], null, 'static', { ammo: true }),
};
const GENERIC = A('vehicle', [10, 8, 8, 6], null, 'truck');
export function armourOf(type: string): ArmourProfile { return ARMOUR[type] || GENERIC; }
/** A def's own profile (its key), else its class's. */
export function armourOfDef(def: any): ArmourProfile { return ARMOUR[def.key] || ARMOUR[def.type] || GENERIC; }
/** ERA add-on per intact brick (mm vs APFSDS, vs HEAT / ATGM). */
export const ERA_KE = 110, ERA_CE = 380;
/**
 * Sapper cope cage, against what comes down from above: shaped charges and light high explosive (see resolveImpact);
 * mm it adds against a light burst, and how much of it is left after stopping one shaped charge.
 */
export const CAGE_MM = 140, CAGE_WEAR = 0.34;

// ------------------------------------------------------------------ module layouts

type Row = [number, number, number, number, number]; // module, x, y, z, r as fractions of the half extents
const LAYOUT: Record<string, Row[]> = {
  tank: [[Mod.ENGINE, 0, 0, -0.72, 0.3], [Mod.TRANSMISSION, 0, -0.35, -0.92, 0.22], [Mod.TURRET_RING, 0, 0.55, 0.05, 0.28],
    [Mod.GUN_BREECH_BARREL, 0, 0.75, 0.25, 0.18], [Mod.AMMO_RACK, 0, -0.5, 0, 0.3], [Mod.FUEL_TANK, -0.6, -0.1, 0.62, 0.2], [Mod.OPTICS_RADAR, 0.35, 1.15, 0.35, 0.14]],
  ifv: [[Mod.ENGINE, 0, 0, -0.72, 0.28], [Mod.TRANSMISSION, 0, -0.35, -0.9, 0.2], [Mod.TURRET_RING, 0, 0.6, 0.1, 0.25],
    [Mod.GUN_BREECH_BARREL, 0, 0.85, 0.3, 0.15], [Mod.AMMO_RACK, 0.4, -0.2, 0.15, 0.25], [Mod.FUEL_TANK, 0, -0.2, -0.55, 0.2], [Mod.OPTICS_RADAR, 0.3, 1.1, 0.3, 0.12]],
  truck: [[Mod.ENGINE, 0, 0, 0.8, 0.22], [Mod.TRANSMISSION, 0, -0.6, 0.45, 0.18], [Mod.FUEL_TANK, 0.85, -0.5, 0.2, 0.18],
    [Mod.AMMO_RACK, 0, 0.3, -0.4, 0.4], [Mod.TURRET_RING, 0, 0.75, -0.3, 0.22], [Mod.GUN_BREECH_BARREL, 0, 0.95, -0.15, 0.15], [Mod.OPTICS_RADAR, 0, 0.95, -0.3, 0.25]],
  car: [[Mod.ENGINE, 0, 0, 0.75, 0.25], [Mod.TRANSMISSION, 0, -0.5, 0.3, 0.15], [Mod.FUEL_TANK, 0, -0.3, -0.8, 0.2], [Mod.GUN_BREECH_BARREL, 0, 1.0, -0.1, 0.15]],
  heli: [[Mod.ENGINE, 0, 0.75, 0.05, 0.22], [Mod.MAIN_ROTOR, 0, 1.0, 0, 0.25], [Mod.TAIL_ROTOR, 0, 0.4, -0.95, 0.15], [Mod.FUEL_TANK, 0, -0.4, 0, 0.25],
    [Mod.AMMO_RACK, 0, -0.5, 0.3, 0.2], [Mod.OPTICS_RADAR, 0, -0.3, 0.95, 0.12], [Mod.CONTROL_SURFACES, 0, 0.3, -0.75, 0.15], [Mod.GUN_BREECH_BARREL, 0, -0.7, 0.8, 0.12]],
  jet: [[Mod.JET_TURBINE, 0.35, 0, -0.65, 0.2], [Mod.JET_TURBINE, -0.35, 0, -0.65, 0.2], [Mod.FUEL_TANK, 0, 0, 0, 0.3], [Mod.CONTROL_SURFACES, 0, 0.4, -0.9, 0.2],
    [Mod.OPTICS_RADAR, 0, 0, 0.95, 0.1], [Mod.AMMO_RACK, 0, -0.4, 0.3, 0.18], [Mod.GUN_BREECH_BARREL, 0.3, -0.2, 0.55, 0.1]],
  static: [[Mod.TURRET_RING, 0, 0, 0, 0.4], [Mod.GUN_BREECH_BARREL, 0, 0.4, 0.3, 0.3], [Mod.AMMO_RACK, 0.6, -0.4, -0.3, 0.25], [Mod.OPTICS_RADAR, 0, 0.5, 0, 0.3]],
};

/** Module table of one vehicle type (local metres), built once. */
export interface ModuleTable { n: number; type: Uint8Array; x: Float32Array; y: Float32Array; z: Float32Array; r: Float32Array; }
const TABLES: Record<string, ModuleTable> = {};
export function moduleTable(def: any): ModuleTable {
  const key = def.key || def.type;
  if (TABLES[key]) return TABLES[key];
  const prof = armourOfDef(def), rows = LAYOUT[prof.layout];
  const keep: Row[] = [];
  for (const r0 of rows) {
    const r: Row = [r0[0], r0[1], r0[2], r0[3], r0[4]];
    const m = r[0];
    if ((m === Mod.AMMO_RACK) && !prof.ammo) continue;
    if (m === Mod.OPTICS_RADAR && !prof.optics) continue;
    if ((m === Mod.TURRET_RING) && !prof.turret && prof.layout !== 'static') continue;
    if (m === Mod.GUN_BREECH_BARREL && !(def.mounts && def.mounts.length)) continue;
    if (m === Mod.JET_TURBINE && !prof.twinEngine && r[1] < 0) continue;
    if (m === Mod.JET_TURBINE && !prof.twinEngine) r[1] = 0;
    if (m === Mod.TAIL_ROTOR && prof.coaxial) continue;
    if (prof.layout === 'tank' && m === Mod.AMMO_RACK && prof.bustle) { r[2] = 0.8; r[3] = -0.45; r[4] = 0.22; }
    if (prof.layout === 'ifv' && prof.engineFront && (m === Mod.ENGINE || m === Mod.TRANSMISSION)) { r[1] = -0.55; r[3] = m === Mod.ENGINE ? 0.65 : 0.85; }
    keep.push(r);
  }
  // Tracks / wheels are an exterior band on both sides (tested by region, kept in the table for state).
  keep.push([Mod.TRACKS_OR_WHEELS, 0, -0.7, 0, 0]);
  // (a tractor-trailer rig lays its modules out over the whole rig, unfolded: `moduleBox` {c, half}, body-local)
  const n = keep.length, h = def.moduleBox ? def.moduleBox.half : def.half, c0 = def.moduleBox ? def.moduleBox.c : [0, 0, 0];
  const t: ModuleTable = { n, type: new Uint8Array(n), x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), r: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const r = keep[i];
    t.type[i] = r[0]; t.x[i] = c0[0] + r[1] * h[0]; t.y[i] = c0[1] + r[2] * h[1]; t.z[i] = c0[2] + r[3] * h[2];
    t.r[i] = Math.max(0.25, r[4] * Math.min(h[0] * 2, h[2]));
  }
  if (prof.layout === 'heli' || prof.layout === 'jet') { for (let i = 0; i < n; i++) if (t.type[i] === Mod.TRACKS_OR_WHEELS) t.r[i] = 0; }
  TABLES[key] = t;
  return t;
}

// ------------------------------------------------------------------ pane optics

/**
 * Every veil pane is one optic on the hull (diegetic-sensors.ts), with its own integrity. Slots: 0 the DRIVER's
 * periscope (aircraft: the HUD camera), 1 the GUNNER's sight (it is the OPTICS_RADAR module), 2..5 the vision blocks
 * OPT1 / OPT3 / OPT2 / OPT4; aircraft: 2 / 3 the left / right SIDE CAMs, 4 the sensor under the nose (the
 * OPTICS_RADAR module). An optic at 0 shows NO SIGNAL in its pane; a damaged one shows the damage.
 */
export const OPTIC_SLOTS = 6;
export const OpticSlot = { FRONT: 0, GUNNER: 1, OPT1: 2, OPT3: 3, OPT2: 4, OPT4: 5, SIDE_L: 2, SIDE_R: 3, UNDER: 4 } as const;
/** Azimuth (+ left of the nose) of the ground vision blocks, as on the veil ring. */
const OPT_AZ = [0, 0, -0.86, 0.86, -2.0, 2.0];
/** Damage points that take a pane optic from 100 % to 0 % (a glass block: fragile). */
export const OPTIC_HP = 90;
function airLayout(def: any): boolean { const l = armourOfDef(def).layout; return l === 'heli' || l === 'jet'; }
/** The optic slot that is the OPTICS_RADAR module itself. */
export function moduleOpticSlot(def: any): number { return airLayout(def) ? OpticSlot.UNDER : OpticSlot.GUNNER; }
/** Body-local position (x left, y up, z forward; metres) of optic slot k into out. */
export function opticPos(def: any, k: number, out: number[]): void {
  const h = def.half;
  if (airLayout(def)) {
    if (k === 0) { out[0] = 0; out[1] = h[1] * 0.55; out[2] = h[2] * 0.62; }
    else if (k === 2 || k === 3) { out[0] = (k === 2 ? 1 : -1) * h[0] * 0.9; out[1] = 0; out[2] = h[2] * 0.3; }
    else { out[0] = 0; out[1] = -h[1] * 0.3; out[2] = h[2] * 0.95; }
  } else if (k === 0) { out[0] = 0; out[1] = h[1] * 0.55; out[2] = h[2] * 0.97; }
  else { const a = OPT_AZ[k]; out[0] = Math.sin(a) * h[0] * 0.92; out[1] = h[1] * 0.95; out[2] = Math.cos(a) * h[2] * 0.82; }
}
const _op = [0, 0, 0];

// ------------------------------------------------------------------ per-vehicle state

export class VehicleDamageState {
  readonly table: ModuleTable;
  readonly integ: Float32Array;
  readonly era: Uint8Array;
  /** Pane optics' integrity (OPTIC_SLOTS; the module's slot is unused: it reads the OPTICS_RADAR module). */
  readonly optic = new Float32Array(OPTIC_SLOTS).fill(1);
  readonly modSlot: number;
  /** Cope cage hit points (0 = none / collapsed). */
  cage = 0;
  cookAt = 0; cookTnt = 0;
  fireUntil = 0; fireCharges = 2; fireNext = 0;
  /** When the fire took hold (it spreads to the ammunition the longer it burns). */
  fireSince = 0;
  /** Blow-out panels vented the rack: flame out of the turret bustle until then (the crew lives). */
  blowUntil = 0; blown = false;
  /**
   * Structural wear: every hit that gets in, every module wrecked and every patch-up leaves the hull weaker. Repairs
   * can only bring a module back to cap() (1 − wear·0.35); past IRREPARABLE the vehicle is beyond repair.
   */
  wear = 0;
  /** Side of the last running-gear hit (+1 left / −1 right, body frame): the track that is thrown. */
  side = 1;
  flood = 0;
  /** Tow: a vehicle id towing this one (-1 none; the latest of `towN` ropes on it) and the one this tows. */
  towedBy = -1; towing = -1; towN = 0;
  smokeAt = -1e9;
  hits = 0; pens = 0; ricochets = 0;
  /** Cached overall condition (see VehicleDamageSystem.condition); it had a crew when last hit. */
  cond = 1; condDirty = true; hadCrew = false;
  constructor(def: any) {
    this.table = moduleTable(def);
    this.integ = new Float32Array(this.table.n).fill(1);
    this.modSlot = moduleOpticSlot(def);
    const p = armourOfDef(def);
    this.era = new Uint8Array(8);
    this.era[0] = p.era[0]; this.era[1] = p.era[1]; this.era[4] = p.era[2]; this.era[5] = p.era[3];
    settle(this, ['wear', 'cond', 'smokeAt', 'cookAt', 'cookTnt', 'fireUntil', 'fireNext', 'fireSince', 'flood', 'blowUntil']);
  }
  reset(def: any): void {
    this.integ.fill(1);
    this.optic.fill(1);
    const p = armourOfDef(def);
    this.era.fill(0); this.era[0] = p.era[0]; this.era[1] = p.era[1]; this.era[4] = p.era[2]; this.era[5] = p.era[3];
    this.cookAt = 0; this.cookTnt = 0; this.fireUntil = 0; this.fireCharges = 2; this.fireNext = 0; this.flood = 0;
    this.fireSince = 0; this.blowUntil = 0; this.blown = false; this.wear = 0; this.side = Math.random() < 0.5 ? -1 : 1;
    this.towedBy = -1; this.towing = -1; this.towN = 0; this.smokeAt = -1e9; this.cage = 0;
    this.cond = 1; this.condDirty = false; this.hadCrew = false;
  }
  /** Lowest integrity of modules of type `m` (1 if it has none). */
  worst(m: number): number {
    let w = 1;
    for (let i = 0; i < this.table.n; i++) if (this.table.type[i] === m && this.integ[i] < w) w = this.integ[i];
    return w;
  }
  /** Integrity of pane optic k (the gunner's sight / an aircraft's nose sensor is the OPTICS_RADAR module). */
  opticInteg(k: number): number { return k === this.modSlot ? this.worst(Mod.OPTICS_RADAR) : this.optic[k]; }
  /** The pane optic (not the module's) in the worst state, or −1 when all are whole. */
  worstOptic(): number {
    let best = -1, w = 1;
    for (let k = 0; k < OPTIC_SLOTS; k++) if (k !== this.modSlot && this.optic[k] < w - 1e-4) { w = this.optic[k]; best = k; }
    return best;
  }
  /** Count of modules of type `m` that are RED. */
  redCount(m: number): number {
    let c = 0;
    for (let i = 0; i < this.table.n; i++) if (this.table.type[i] === m && this.integ[i] <= 0) c++;
    return c;
  }
  has(m: number): boolean { for (let i = 0; i < this.table.n; i++) if (this.table.type[i] === m) return true; return false; }
  /** What a repair can still bring a module back to. */
  cap(): number { return Math.max(0.15, 1 - this.wear * 0.35); }
  /** Most damaged module index that a repair can still improve (−1 when none). */
  mostDamaged(): number {
    let best = -1, w = this.cap() - 1e-4;
    for (let i = 0; i < this.table.n; i++) if (this.integ[i] < w) { w = this.integ[i]; best = i; }
    return best;
  }
}

// ------------------------------------------------------------------ geometry helpers (no allocation)

const L = new Float64Array(12); // scratch
/** World → body-local for a vector with the vehicle's unit quaternion (rotate by the conjugate). Writes L[0..2]. */
function toLocal(q: any, x: number, y: number, z: number, o = 0): void {
  const qx = -q.x, qy = -q.y, qz = -q.z, qw = q.w;
  const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
  L[o] = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  L[o + 1] = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  L[o + 2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}
/**
 * A world point, direction and normal into the vehicle's body frame (L[0..8]). Points on an articulated trailer go
 * through the trailer's frame and come out as if the trailer stood straight behind the hitch, where the module
 * table lays its modules out (`def.moduleBox`).
 */
function rigLocal(v: any, x: number, y: number, z: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number): void {
  const T = v.trailer;
  if (T) {
    toLocal(T.q, x - T.h.x, y - T.h.y, z - T.h.z, 0);
    if (L[2] < -0.3) {
      const hl = v.def.trailer.hl;
      L[0] += hl[0]; L[1] += hl[1]; L[2] += hl[2];
      toLocal(T.q, dx, dy, dz, 3); toLocal(T.q, nx, ny, nz, 6);
      return;
    }
  }
  toLocal(v.quat, x - v.pos.x, y - v.pos.y, z - v.pos.z, 0);
  toLocal(v.quat, dx, dy, dz, 3);
  toLocal(v.quat, nx, ny, nz, 6);
}
/** Body-local → world vector. Writes L[o..o+2]. */
function toWorld(q: any, x: number, y: number, z: number, o = 0): void {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
  L[o] = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  L[o + 1] = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  L[o + 2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}
/** Segment (p + d·t, t ∈ [0, len]) vs sphere: entry t or −1. */
function segSphere(px: number, py: number, pz: number, dx: number, dy: number, dz: number, len: number, cx: number, cy: number, cz: number, r: number): number {
  const lx = cx - px, ly = cy - py, lz = cz - pz, t = lx * dx + ly * dy + lz * dz;
  if (t < -r || t > len + r) return -1;
  const tc = Math.max(0, Math.min(len, t));
  const ex = px + dx * tc - cx, ey = py + dy * tc - cy, ez = pz + dz * tc - cz;
  return ex * ex + ey * ey + ez * ez <= r * r ? tc : -1;
}
/** Exit distance of a ray from a point inside the box of half extents h (local). */
function boxExit(px: number, py: number, pz: number, dx: number, dy: number, dz: number, h: number[]): number {
  let t = 1e9;
  if (dx > 1e-6) t = Math.min(t, (h[0] - px) / dx); else if (dx < -1e-6) t = Math.min(t, (-h[0] - px) / dx);
  if (dy > 1e-6) t = Math.min(t, (h[1] - py) / dy); else if (dy < -1e-6) t = Math.min(t, (-h[1] - py) / dy);
  if (dz > 1e-6) t = Math.min(t, (h[2] - pz) / dz); else if (dz < -1e-6) t = Math.min(t, (-h[2] - pz) / dz);
  return Math.max(0, t);
}

/** Exit hand-off of the last hit (world): set when the core leaves the far side with penetration to spare. */
export const EXIT = { ok: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, frac: 0, p: 0 };

const _seat = { x: 0, y: 0, z: 0 } as any;
const PICK: number[] = new Array(16).fill(0);
const _wp = new THREE.Vector3();

// Tow ropes: pool size, cable length (hitch to hitch at hook-up), slack past which it parts, spring rate (rad/s).
const MAX_ROPES = 24, ROPE_MAX = 18, ROPE_SNAP = 6, ROPE_W = 2 * Math.PI * 0.9;
const RA = new Float32Array(3), RB = new Float32Array(3);
const IMP = { x: 0, y: 0, z: 0 }, PT = { x: 0, y: 0, z: 0 };
/** One tow rope between two hulls (pooled). */
export interface TowRope { tower: any; car: any; end: number; tEnd: number; len: number; rated: number; tension: number; taut: number; }
/** What a tow-capable vehicle can pull on its own, N: its engine or its traction, whichever runs out first. */
export function towPull(v: any): number { const d = v.def; return Math.min(d.engineForce || 0, (d.grip || 1) * d.mass * 9.81 * 0.75) * 0.8; }
/**
 * Pull needed to recover `car`, N: an immobilised hull drags its brakes / dead tracks (its rolling cap); a hull
 * bellied in a trench or ditch also has to be lifted over the lip (a third of its weight).
 */
export function towNeed(car: any, bellied: boolean): number { const d = car.def; return (d.brakeForce || 0) * 0.35 + (bellied ? d.mass * 9.81 * 0.33 : 0); }

// ------------------------------------------------------------------ the system

/**
 * Owns the per-vehicle damage state, resolves hits, and runs the timed consequences (cook-offs, fires, flooding,
 * smoke, tows). Attached as `game.vdmg`.
 */
export class VehicleDamageSystem {
  game: any;
  readonly stats = {
    hits: 0, pens: 0, overpens: 0, nonPens: 0, ricochets: 0, eraUsed: 0, cageSaves: 0, spallRays: 0, crewHits: 0, crewKills: 0,
    moduleRed: 0, mKills: 0, knockedOut: 0, wrecked: 0, burntOut: 0, cookoffs: 0, cookoffInert: 0, fires: 0, fireOut: 0, exits: 0, cargoHits: 0, smoke: 0, floods: 0,
    tows: 0, towDone: 0, ropeSnaps: 0, ropePeak: 0, maydays: 0, fuzeDud: 0, bursts: 0, modRepairs: 0, modPath: 0, absorbed: 0,
  };
  readonly byModuleRed = new Uint16Array(12);
  private tick = 0;
  /** Kind of the round being resolved (AmmoKind; −1 blast / fire / crash): decides whether fuel lights. */
  hitKind = -1;
  /** Tow ropes in use (first `nRopes` of the pool). */
  readonly ropes: TowRope[] = [];
  nRopes = 0;

  constructor(game: any) {
    this.game = game;
    for (let i = 0; i < MAX_ROPES; i++) this.ropes.push({ tower: null, car: null, end: 1, tEnd: -1, len: 6, rated: 0, tension: 0, taut: 0 });
  }

  state(v: any): VehicleDamageState {
    return v.dmgState || (v.dmgState = new VehicleDamageState(v.def));
  }

  /**
   * A round strikes vehicle `v` at world point (hx, hy, hz) travelling along unit (dx, dy, dz); (nx, ny, nz) is the
   * outward surface normal there; `dist` the distance flown, `water` metres flown under water. `base` is the
   * legacy hull damage of a full hit (def.damage × vsVehicle). Returns the Outcome; EXIT says whether the round
   * carries on beyond the far side.
   */
  hit(v: any, wdef: any, base: number, attacker: any, hx: number, hy: number, hz: number, dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number, dist: number, water = 0, ammo: AmmoProfile | null = null): number {
    const out = this.hitInner(v, wdef, base, attacker, hx, hy, hz, dx, dy, dz, nx, ny, nz, dist, water, ammo);
    this.hitKind = -1;
    return out;
  }

  private hitInner(v: any, wdef: any, base: number, attacker: any, hx: number, hy: number, hz: number, dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number, dist: number, water = 0, ammo: AmmoProfile | null = null): number {
    EXIT.ok = false;
    if (!v.alive) return Outcome.NONE;
    const S = this.state(v), def = v.def, prof = armourOfDef(def), h = def.half;
    const a = ammo || this.ammoFor(wdef, v);
    this.hitKind = a.kind;
    this.stats.hits++; S.hits++;
    // Into the body frame (a hit on an articulated trailer: through the trailer's frame, unfolded behind the hitch).
    rigLocal(v, hx, hy, hz, dx, dy, dz, nx, ny, nz);
    const lx = L[0], ly = L[1], lz = L[2];
    const ldx = L[3], ldy = L[4], ldz = L[5];
    const lnx = L[6], lny = L[7], lnz = L[8];
    // Which face: the dominant axis of the local normal (the hull is a box: a reliable face from the collider).
    const ax = Math.abs(lnx), ay = Math.abs(lny), az = Math.abs(lnz);
    let face = ay >= ax && ay >= az ? 3 : az >= ax ? (lnz > 0 ? 0 : 2) : 1;
    // Plunging fire comes down on the roof whatever face it clipped.
    if (ldy < -0.6) face = 3;
    const turret = prof.turret !== null && ly > h[1] * (prof.turretY ?? 0.35);
    const zone = (turret ? 4 : 0) + face;
    const t = turret ? (prof.turret as number[])[face] : prof.hull[face];
    const mat = face === 0 ? prof.matFront : prof.mat;
    const eraN = S.era[zone];
    // (from above; or onto the roof at a flatter angle: it still has to come in under the cage)
    const topAttack = ldy < -0.35 || (face === 3 && ldy < -0.2);
    const cage = topAttack && S.cage > 0 ? CAGE_MM : 0;
    const cosT = -(ldx * lnx + ldy * lny + ldz * lnz) / (Math.hypot(lnx, lny, lnz) || 1);
    const p = this.penAt(a, dist, water);
    const R = resolveImpact(a, p, t, mat, cosT, eraN > 0 ? 110 : 0, eraN > 0 ? 380 : 0, cage, Math.random());
    const g = this.game;
    // Hit marks on the hull (VehicleScars): a pock, a gouge, a hole or a scorch, by the round and how it struck.
    if (g.scars) g.scars.impact(v, hx, hy, hz, dx, dy, dz, a.kind, R.outcome, a.p0, cosT, R.era);
    if (R.era) { S.era[zone] = eraN - 1; this.stats.eraUsed++; g.particles && g.particles.sparks(hx, hy, hz, 8); }
    if (R.cage) {
      if (R.outcome === Outcome.NON_PEN) this.stats.cageSaves++;
      // (a burst on it tears it off; a rocket grenade or an FPV's charge takes a third of it with it)
      S.cage = a.kind === AmmoKind.HE || a.tandem ? 0 : S.cage - CAGE_WEAR < 0.05 ? 0 : S.cage - CAGE_WEAR;
    }
    // Exterior modules: tracks / wheels on the lower sides, optics on the roof, rotors on top — any hit can hurt them.
    this.exterior(v, S, lx, ly, lz, a, base, R.outcome);
    if (R.outcome === Outcome.RICOCHET) {
      this.stats.ricochets++; S.ricochets++;
      v.noteHit(attacker);
      return R.outcome;
    }
    if (R.outcome === Outcome.NON_PEN) {
      this.stats.nonPens++;
      // Nothing inside is hurt (the exterior modules above took what they took); a heavy hit still shakes the crew.
      v.noteHit(attacker);
      if (a.kind === AmmoKind.APFSDS || a.kind === AmmoKind.HEAT || a.kind === AmmoKind.HE) v._bigHit = true;
      if (a.kind === AmmoKind.APFSDS || a.kind === AmmoKind.HE) for (let k = 0; k < v.seats.length; k++) { const s0 = v.seats[k]; if (s0 && s0.alive && this.game.ai) this.game.ai.onSuppress(s0.id, 0.4, hx - dx, hz - dz); }
      this.refresh(v);
      return R.outcome;
    }
    // Through the armour.
    this.stats.pens++; S.pens++;
    if (R.outcome === Outcome.OVERPEN) this.stats.overpens++;
    if (R.burst) this.stats.bursts++;
    else if ((a.kind === AmmoKind.APHE || a.kind === AmmoKind.HE) && a.minFuze > 0) this.stats.fuzeDud++;
    v.noteHit(attacker);
    v._bigHit = true;
    S.hadCrew = v.occupied;
    // Core path: kinetic rounds travel the whole interior unless spent; HEAT jets reach coreLen.
    const inside = boxExit(lx, ly, lz, ldx, ldy, ldz, h);
    const kin = isKinetic(a.kind);
    const pathLen = kin ? Math.min(inside, Math.max(R.coreLen, R.pRem > 2 ? inside : R.coreLen)) : Math.min(inside, R.coreLen);
    const crewCore = Math.max(wdef ? wdef.damage : 30, R.pRem * 0.8) * R.coreMul;
    const pLeft = this.sweep(v, S, lx, ly, lz, ldx, ldy, ldz, pathLen, base * R.coreMul, crewCore, attacker, prof, 1, R.pRem, !kin);
    // Spall cone.
    if (R.nSpall > 0) {
      const n = spallCone(ldx, ldy, ldz, R.nSpall, a.cone, Math.random);
      this.stats.spallRays += n;
      for (let i = 0; i < n; i++) this.sweep(v, S, lx, ly, lz, SPALL[i * 3], SPALL[i * 3 + 1], SPALL[i * 3 + 2], 2.8, R.fragDmg * 2.2, R.fragDmg, attacker, prof, 0);
    }
    // Penetration burst: overpressure through the whole crew compartment.
    if (R.burst && a.tnt > 0) {
      const op = Math.min(200, 25 + 300 * a.tnt);
      for (let i = 0; i < v.seats.length; i++) { const s = v.seats[i]; if (s && s.alive && !(prof.unmanned && turret)) this.crewHit(v, s, op * (0.6 + 0.4 * Math.random()), attacker); }
      this.damageType(v, S, Mod.AMMO_RACK, op * 0.8, attacker);
    }
    // Embarked cargo vehicles in the hold.
    if (prof.hold) this.cargoHit(v, R.fragDmg * R.nSpall * 0.3 + base * 0.2, attacker);
    // Far side: whatever is left after the far wall carries on.
    if (kin && v.alive) {
      const ex = lx + ldx * inside, ey = ly + ldy * inside, ez = lz + ldz * inside;
      // Far face: dominant axis at the exit point.
      const fx = Math.abs(ex) / h[0], fy = Math.abs(ey) / h[1], fz = Math.abs(ez) / h[2];
      const f2 = fy >= fx && fy >= fz ? 3 : fz >= fx ? (ez > 0 ? 0 : 2) : 1;
      const tExit = prof.hull[f2] * (f2 === 0 ? (prof.matFront === Mat.COMPOSITE ? 1 : 1) : 1);
      const cosE = Math.max(0.2, f2 === 3 ? Math.abs(ldy) : f2 === 1 ? Math.abs(ldx) : Math.abs(ldz));
      const exitMat = f2 === 0 ? prof.matFront : prof.mat;
      const mk = exitMat === Mat.AIRFRAME ? 0.12 : exitMat === Mat.TITANIUM ? 0.6 : exitMat === Mat.ALUMINUM ? 0.42 : 1;
      const pExit = pLeft - (tExit * mk) / cosE;
      if (pExit > 1 && pathLen >= inside - 0.05) {
        toWorld(v.quat, ex, ey, ez, 0);
        const d = deflect(dx, dy, dz, 1 + 3 * Math.min(1, R.r), Math.random);
        EXIT.ok = true; EXIT.x = v.pos.x + L[0] + d[0] * 0.15; EXIT.y = v.pos.y + L[1] + d[1] * 0.15; EXIT.z = v.pos.z + L[2] + d[2] * 0.15;
        EXIT.dx = d[0]; EXIT.dy = d[1]; EXIT.dz = d[2]; EXIT.p = pExit; EXIT.frac = Math.min(1, pExit / Math.max(1, p));
        this.stats.exits++;
      }
    }
    this.refresh(v);
    this.checkKill(v, attacker);
    return R.outcome;
  }

  /** Penetration available after flight (handles chemical rounds' invariance). */
  private penAt(a: AmmoProfile, dist: number, water: number): number {
    if (!isKinetic(a.kind)) return a.p0;
    const kd = a.kdrag * (dist + 45 * water);
    return a.p0 * Math.exp(-1.45 * kd) * (water > 0 ? Math.exp(-water / 0.6) : 1);
  }

  /** Ammunition the shooter would pick for this target: tank guns fire APFSDS at armour, HE-FRAG at anything soft. */
  ammoFor(wdef: any, v: any): AmmoProfile {
    const a = ammoOf(wdef ? wdef.id : '');
    if (a.kind === AmmoKind.APFSDS && v && (v.def.armor === 'soft' || v.def.armor === 'heli')) return HE_FRAG;
    return a;
  }

  /**
   * Walks one ray through the interior. Spall (core 0): only the first module or crewman on the path is hit. The core
   * path (core 1) meets everything along it in order: each module takes damage scaled by the penetration still left,
   * then soaks its MOD_MM off it; once nothing is left the path stops there. Returns the penetration left (core only).
   */
  private sweep(v: any, S: VehicleDamageState, px: number, py: number, pz: number, dx: number, dy: number, dz: number, len: number,
    modDmg: number, crewDmg: number, attacker: any, prof: ArmourProfile, core: number, pen = 0, jet = false): number {
    const T = S.table;
    let firstT = 1e9, firstM = -1, n = 0;
    for (let i = 0; i < T.n; i++) {
      if (T.r[i] <= 0) continue;
      const t = segSphere(px, py, pz, dx, dy, dz, len, T.x[i], T.y[i], T.z[i], T.r[i]);
      if (t < 0) continue;
      if (core) { if (n < 40) { HT[n] = t; HI[n++] = i; } }
      else if (t < firstT) { firstT = t; firstM = i; }
    }
    // Crew seats.
    for (let k = 0; k < v.seats.length; k++) {
      const s = v.seats[k];
      if (!s || !s.alive) continue;
      // Unmanned turret: the crew sit in the hull, below the turret line.
      if (!this.seatLocal(v, k)) continue;
      // A seated crewman: torso over the seat, legs and hips down in the hull (two spheres).
      let t = segSphere(px, py, pz, dx, dy, dz, len, _seat.x, _seat.y, _seat.z, 0.42);
      if (t < 0) t = segSphere(px, py, pz, dx, dy, dz, len, _seat.x, _seat.y - 0.75, _seat.z + 0.15, 0.45);
      if (t < 0) continue;
      if (core) { if (n < 40) { HT[n] = t; HI[n++] = 100 + k; } }
      else if (t < firstT) { firstT = t; firstM = 100 + k; }
    }
    if (!core) {
      if (firstM >= 100) { const s = v.seats[firstM - 100]; if (s && s.alive) this.crewHit(v, s, crewDmg, attacker); }
      else if (firstM >= 0) this.damageModule(v, S, firstM, modDmg, attacker);
      return 0;
    }
    // in order along the path (insertion sort: a handful of entries)
    for (let a = 1; a < n; a++) { const t = HT[a], i = HI[a]; let b = a - 1; while (b >= 0 && HT[b] > t) { HT[b + 1] = HT[b]; HI[b + 1] = HI[b]; b--; } HT[b + 1] = t; HI[b + 1] = i; }
    const p0 = Math.max(pen, 40);
    let left = p0;
    for (let a = 0; a < n && left > 0; a++) {
      const f = 0.35 + 0.65 * Math.min(1, left / p0), i = HI[a];
      if (i >= 100) {
        const s = v.seats[i - 100];
        if (s && s.alive) this.crewHit(v, s, crewDmg * f, attacker);
        left -= CREW_MM;
      } else {
        const m = T.type[i];
        this.damageModule(v, S, i, modDmg * f, attacker);
        left -= MOD_MM[m] * (jet && m === Mod.FUEL_TANK ? FUEL_JET : 1);
      }
      this.stats.modPath++;
    }
    if (left <= 0) this.stats.absorbed++;
    return Math.max(0, left - (p0 - pen));
  }

  /** Seat centre in body-local space (into _seat); false if the seat has no position. */
  private seatLocal(v: any, k: number): boolean {
    const sd = v.def.seats[k];
    if (!sd || !sd.pos || sd.exterior) return false;
    // Seat surfaces are body-local after normalize(); the torso sits ~0.5 m above the seat.
    _seat.x = sd.pos[0]; _seat.y = sd.pos[1] + 0.45; _seat.z = sd.pos[2];
    return true;
  }

  private crewHit(v: any, s: any, dmg: number, attacker: any): void {
    const C = this.game.combat;
    if (!C || dmg <= 0) return;
    this.stats.crewHits++;
    const S = this.state(v);
    if (v.occupied) S.hadCrew = true;
    C.damageSoldier(s, dmg, attacker && attacker.team !== s.team ? attacker : null, 0, 1, 0, false, `${v.def.label} spall`);
    if (!s.alive) {
      this.stats.crewKills++;
      if (attacker) this.game.bus.emit('vdmg:crew', v, s, attacker);
      // Every crewman inside is dead: the crew is knocked out, but the vehicle is not — it stays where it is, still
      // operable by whoever moves the bodies and climbs in (only irreparability, a cook-off or a fire kill a vehicle).
      if (S.hadCrew && !v.occupied && v.alive) { this.stats.knockedOut++; if (attacker) v.lastAttacker = attacker; this.game.bus.emit('vehicle:crewDead', v, attacker); }
    }
  }

  // ---------------------------------------------------------------- condition, generic damage, kills

  /** Module weights in the vehicle's overall condition. */
  private static readonly W = new Float32Array([3, 1.5, 1.5, 1, 1.5, 2, 1.5, 0.5, 3, 2, 3, 2]);

  /**
   * Overall condition 0..1 from module integrity (weighted), capped by a fire (0.2), a cook-off (0.03) or flooding.
   * Cached; recomputed when a module changes. This is what `Vehicle.health` reports — there are no hit points.
   */
  condition(v: any): number {
    const S = v.dmgState as VehicleDamageState | undefined;
    if (!S) return 1;
    if (S.condDirty) {
      const T = S.table, W = VehicleDamageSystem.W;
      let sw = 0, si = 0;
      for (let i = 0; i < T.n; i++) { const w = W[T.type[i]]; sw += w; si += w * S.integ[i]; }
      S.cond = sw > 0 ? si / sw : 1;
      S.condDirty = false;
    }
    let c = S.cond;
    const time = this.game.time;
    if (S.cookAt > 0) c = Math.min(c, 0.03);
    else if (S.fireUntil > time) c = Math.min(c, 0.2);
    if (S.flood > 0.3) c = Math.min(c, 1 - S.flood);
    return c;
  }

  /**
   * Generic damage (blast fragments, a crash, a fire, a proximity warhead, mines): `amount` is in the vehicle's
   * rating units (fraction f = amount / def.health of a full write-off). Armour keeps most of it to the outside
   * (running gear, sights, rotors); soft skins let it into every module and to the crew.
   */
  generic(v: any, amount: number, attacker: any, kind: string): void {
    if (!v.alive || amount <= 0) return;
    const S = this.state(v), T = S.table, prof = armourOfDef(v.def);
    const air = prof.layout === 'heli' || prof.layout === 'jet';
    const soft = v.def.armor === 'soft' || air;
    const f = amount / v.def.health;
    // (blasts, fires and crashes are incendiary; mines and the like too)
    this.hitKind = -1;
    let tot = 0;
    for (let i = 0; i < T.n; i++) tot += MOD_HP[T.type[i]];
    const share = kind === 'crash' ? 0.9 : kind === 'fire' ? 1 : v.def.armor === 'heavy' ? 0.35 : v.def.armor === 'light' ? 0.7 : 1;
    let pts = f * tot * share;
    const picks = Math.max(1, Math.min(6, 1 + Math.round(f * 8)));
    for (let k = 0; k < picks && pts > 0; k++) {
      const i = this.pickModule(T, kind, soft, air);
      if (i < 0) break;
      const d = pts / (picks - k);
      this.damageModule(v, S, i, d, attacker);
      pts -= d;
      if (!v.alive) return;
    }
    // Blast and fragments: the glass on the outside takes its share (one optic, sometimes two).
    if (kind !== 'fire' && kind !== 'crash') {
      for (let k = 0; k < 2; k++) {
        if (Math.random() >= Math.min(0.8, f * 3) * (k ? 0.4 : 1)) break;
        let o = (Math.random() * OPTIC_SLOTS) | 0;
        if (o === S.modSlot) o = (o + 1) % OPTIC_SLOTS;
        S.optic[o] = Math.max(0, S.optic[o] - Math.min(1.2, 0.25 + f * 4) * (0.6 + 0.6 * Math.random()));
      }
    }
    // Fragments through a thin skin / an open cab reach the crew.
    if ((soft || v.def.openSeats) && kind !== 'crash' && kind !== 'fire') {
      for (let k = 0; k < v.seats.length; k++) { const s0 = v.seats[k]; if (s0 && s0.alive && !v.def.seats[k].exterior && Math.random() < 0.5) this.crewHit(v, s0, amount * 0.15, attacker); }
    }
    this.refresh(v);
    this.checkKill(v, attacker);
  }

  /** A module for generic damage: crashes hit running gear / airframe; armour shields the interior. */
  private pickModule(T: ModuleTable, kind: string, soft: boolean, air: boolean): number {
    const r = Math.random();
    let want = -1;
    if (kind === 'crash') want = air ? (r < 0.4 ? Mod.CONTROL_SURFACES : r < 0.7 ? Mod.MAIN_ROTOR : Mod.ENGINE) : (r < 0.6 ? Mod.TRACKS_OR_WHEELS : r < 0.85 ? Mod.TRANSMISSION : Mod.ENGINE);
    else if (kind === 'fire') want = r < 0.4 ? Mod.FUEL_TANK : r < 0.7 ? Mod.ENGINE : Mod.AMMO_RACK;
    else if (kind === 'mine') want = r < 0.65 ? Mod.TRACKS_OR_WHEELS : r < 0.85 ? Mod.TRANSMISSION : Mod.ENGINE;
    else if (!soft) want = r < 0.55 ? Mod.TRACKS_OR_WHEELS : r < 0.8 ? Mod.OPTICS_RADAR : r < 0.9 ? Mod.GUN_BREECH_BARREL : -2;
    if (want >= 0) { const a: number[] = PICK; let n = 0; for (let i = 0; i < T.n; i++) if (T.type[i] === want && (T.r[i] > 0 || want === Mod.TRACKS_OR_WHEELS)) a[n++] = i; if (n) return a[(Math.random() * n) | 0]; }
    // Anything (soft skins, or the odd fragment that finds a way into an armoured hull).
    for (let tries = 0; tries < 6; tries++) { const i = (Math.random() * T.n) | 0; if (T.r[i] > 0 || T.type[i] === Mod.TRACKS_OR_WHEELS) return i; }
    return 0;
  }

  /**
   * How a vehicle dies without hit points: its ammunition goes up (detonate), a fire nobody put out burns it out,
   * its crew is all dead (crewHit), it is wrecked beyond use (overall condition < 12 %), or an aircraft hits the
   * ground hard (Vehicle.capture).
   */
  checkKill(v: any, attacker: any): void {
    if (!v.alive) return;
    const S = v.dmgState as VehicleDamageState | undefined;
    if (!S) return;
    if (S.condDirty) this.condition(v);
    if (S.cond < 0.12 || S.wear >= IRREPARABLE) { this.stats.wrecked++; if (attacker) v.lastAttacker = attacker; v.deathKind = 'wreck'; v.destroy(); }
  }

  /** A mine under the hull: running gear gone, the belly blast reaches light / soft vehicles' crew. */
  mine(v: any, at: boolean): void {
    if (!v.alive) return;
    const S = this.state(v), T = S.table;
    for (let i = 0; i < T.n; i++) if (T.type[i] === Mod.TRACKS_OR_WHEELS) this.damageModule(v, S, i, at ? 1e4 : 200, null);
    const heavy = v.def.armor === 'heavy';
    this.damageType(v, S, Mod.TRANSMISSION, at ? (heavy ? 150 : 400) : 60, null);
    if (!heavy) for (let k = 0; k < v.seats.length; k++) { const s0 = v.seats[k]; if (s0 && s0.alive) this.crewHit(v, s0, at ? (v.def.armor === 'soft' ? 120 : 60) : 25, null); }
    this.refresh(v); this.checkKill(v, null);
  }

  /** SF demolition charge on the engine deck / ammunition: engine and rack destroyed (the rack cooks off if loaded). */
  demolish(v: any, by: any): void {
    if (!v.alive) return;
    const S = this.state(v);
    this.damageType(v, S, Mod.ENGINE, 1e4, by);
    this.damageType(v, S, Mod.FUEL_TANK, 1e4, by);
    this.damageType(v, S, Mod.AMMO_RACK, 1e4, by);
    this.refresh(v); this.checkKill(v, by);
  }

  private exterior(v: any, S: VehicleDamageState, lx: number, ly: number, lz: number, a: AmmoProfile, base: number, outcome: number): void {
    const h = v.def.half, T = S.table, prof = armourOfDef(v.def);
    const big = a.kind === AmmoKind.APFSDS || a.kind === AmmoKind.HEAT || a.kind === AmmoKind.HE || a.kind === AmmoKind.APHE || a.kind === AmmoKind.AP;
    // Running gear: the lower 40 % of the sides.
    if (prof.layout !== 'heli' && prof.layout !== 'jet' && prof.layout !== 'static' && Math.abs(lx) > h[0] * 0.72 && ly < -h[1] * 0.15 && (big || outcome >= Outcome.PEN)) {
      S.side = lx >= 0 ? 1 : -1;
      for (let i = 0; i < T.n; i++) if (T.type[i] === Mod.TRACKS_OR_WHEELS) this.damageModule(v, S, i, base * (outcome >= Outcome.PEN ? 0.9 : 0.5), null);
    }
    for (let i = 0; i < T.n; i++) {
      const m = T.type[i];
      // Sights and radar arrays sit outside: even rifle fire can smash them.
      if (m === Mod.OPTICS_RADAR) {
        const dd = (lx - T.x[i]) ** 2 + (ly - T.y[i]) ** 2 + (lz - T.z[i]) ** 2;
        if (dd < (T.r[i] + 0.35) ** 2) this.damageModule(v, S, i, Math.max(base, 20) * 1.2, null);
      } else if ((m === Mod.MAIN_ROTOR && ly > h[1] * 0.8) || (m === Mod.TAIL_ROTOR && lz < -h[2] * 0.8)) this.damageModule(v, S, i, Math.max(base, 15), null);
    }
    // The pane optics (periscopes, vision blocks, cameras): anything that lands next to one can crack or smash it.
    for (let k = 0; k < OPTIC_SLOTS; k++) {
      if (k === S.modSlot || S.optic[k] <= 0) continue;
      opticPos(v.def, k, _op);
      const dd = (lx - _op[0]) ** 2 + (ly - _op[1]) ** 2 + (lz - _op[2]) ** 2;
      if (dd < 0.55 * 0.55) S.optic[k] = Math.max(0, S.optic[k] - Math.max(base, 20) * 1.2 / OPTIC_HP);
    }
  }

  /** Applies `dmg` points to module i and handles the state transition. */
  damageModule(v: any, S: VehicleDamageState, i: number, dmg: number, attacker: any): void {
    if (dmg <= 0 || S.integ[i] <= 0) return;
    const m = S.table.type[i];
    const was = S.integ[i];
    S.integ[i] = Math.max(0, S.integ[i] - dmg / MOD_HP[m]);
    S.condDirty = true;
    S.wear += (was - S.integ[i]) * 0.12 + (S.integ[i] <= 0 ? 0.16 : 0);
    // M1 radio CREW callouts (radio-dialogue.ts): probabilistic battle-damage assessments by the shooter's crew.
    if (attacker) this.game.bus.emit('vdmg:module', v, m, S.integ[i], attacker);
    if (S.integ[i] > 0) return;
    this.stats.moduleRed++; this.byModuleRed[m]++;
    const g = this.game, time = g.time;
    // The running gear gives: a track is thrown (or a wheel torn off) on the side that was hit.
    if (m === Mod.TRACKS_OR_WHEELS && g.scars) g.scars.gearBroken(v, S.side);
    if (m === Mod.AMMO_RACK && S.cookAt === 0 && !S.blown) {
      const frac = this.ammoFraction(v);
      if (frac >= 0.02 && armourOfDef(v.def).blowout) { this.blowout(v, S); return; }
      if (frac < 0.02) {
        this.stats.cookoffInert++;
        if (g.fires) g.fires.ignite(v.pos.x, v.pos.y, v.pos.z, 0.8, 8);
      } else {
        // Up to 3 s of flame jetting out of every hatch, then the rack goes: whoever is still inside dies with it.
        S.cookAt = time + 0.6 + Math.random() * 2.4; S.cookTnt = this.rackTnt(v) * frac; this.stats.cookoffs++;
        if (attacker) v.lastAttacker = attacker;
        g.bus.emit('vehicle:cookoff', v);
        g.bus.emit('notice', v.seats.some((s: any) => s && s.isPlayer) ? 'AMMO FIRE — BAIL OUT!' : '');
      }
    } else if (m === Mod.FUEL_TANK && S.fireUntil <= time) {
      // Fuel goes up only for a round that can light it: HE, shaped charges and burning fragments nearly always;
      // a hot kinetic penetrator sometimes; rifle-calibre ball rarely (diesel is hard to light, petrol less so).
      const k = this.hitKind, soft = v.def.armor === 'soft';
      const pIgnite = k === -1 ? 1 : k === AmmoKind.HE || k === AmmoKind.HEAT || k === AmmoKind.APHE ? 0.88 : k === AmmoKind.APFSDS || k === AmmoKind.AP ? 0.5 : soft ? 0.3 : 0.12;
      if (Math.random() < pIgnite) {
        S.fireUntil = time + 30; S.fireCharges = 2; S.fireNext = time + 2; S.fireSince = time; this.stats.fires++;
        if (attacker) v.lastAttacker = attacker;
        this.fuelFlash(v, attacker);
      }
    }
    this.refresh(v);
  }

  private damageType(v: any, S: VehicleDamageState, m: number, dmg: number, attacker: any): void {
    for (let i = 0; i < S.table.n; i++) if (S.table.type[i] === m) this.damageModule(v, S, i, dmg, attacker);
  }

  /** Remaining ammunition as a fraction of the full load (weapons with finite stowage; unlimited ones count full). */
  ammoFraction(v: any): number {
    let have = 0, full = 0;
    for (const w of v.weapons) {
      if (w.def.type === 'light') continue;
      const cap = (w.stockLoaded ?? (w.def.mag === Infinity ? 0 : w.def.mag)) + (w.stockReserve ?? (w.def.reserve === Infinity ? 0 : w.def.reserve));
      if (cap <= 0) { have += 1; full += 1; continue; }
      have += Math.max(0, w.ammo + (w.reserve === Infinity ? 0 : w.reserve)); full += cap;
    }
    if (v.def.supplyUses) { have += (v.supplyLeft ?? v.def.supplyUses); full += v.def.supplyUses; }
    return full > 0 ? have / full : 0;
  }

  /** TNT equivalent of a full ammunition load (kg). */
  private rackTnt(v: any): number {
    const t = v.def.type;
    if (t === 'tel') return 400; if (t === 'smerch' || t === 'mlrs') return 160; if (t === 'grad') return 120;
    if (t === 'ost') return 60; if (t === 'howitzer') return 70; if (t === 'mbt' || t === 'ht' || t === 'tank') return 45;
    if (t === 'sam') return 30; return v.def.armor === 'heavy' ? 40 : 18;
  }

  /** Penetrating hits into a hold: carried vehicles take spall; a critically holed transport gets its troops out. */
  private cargoHit(v: any, dmg: number, attacker: any): void {
    const list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.cargoOf === v && c.alive) { c.damage(dmg, attacker); this.stats.cargoHits++; }
    }
    if (v.health < v.def.health * 0.35 && v.occupied) this.game.bus.emit('vehicle:holdCritical', v);
  }

  /** HE overpressure / fragments near a vehicle (no direct hit): running gear and exterior sights. */
  blastNear(v: any, x: number, y: number, z: number, radius: number, dmg: number): void {
    if (!v.alive || dmg <= 0) return;
    const S = this.state(v), T = S.table;
    rigLocal(v, x, y, z, 0, 0, 0, 0, 1, 0);
    for (let i = 0; i < T.n; i++) {
      const m = T.type[i];
      if (m !== Mod.TRACKS_OR_WHEELS && m !== Mod.OPTICS_RADAR && m !== Mod.MAIN_ROTOR && m !== Mod.TAIL_ROTOR) continue;
      const d = Math.hypot(L[0] - T.x[i], L[1] - T.y[i], L[2] - T.z[i]);
      if (d < radius) { if (m === Mod.TRACKS_OR_WHEELS) S.side = L[0] >= 0 ? 1 : -1; this.damageModule(v, S, i, dmg * (1 - d / radius) * 0.6, null); }
    }
    if (this.game.scars) this.game.scars.scorch(v, x, y, z, radius, dmg);
    this.refresh(v);
  }

  /** Recomputes the derived vehicle flags from module states. */
  refresh(v: any): void {
    const S = this.state(v), prof = armourOfDef(v.def);
    const eng = S.worst(Mod.ENGINE), tr = S.worst(Mod.TRANSMISSION), tk = S.worst(Mod.TRACKS_OR_WHEELS);
    const f = (x: number) => x <= 0 ? 0 : x < 0.4 ? 0.6 : x <= 0.75 ? 0.85 : 1;
    const wasMob = v.mobility ?? 1;
    v.mobility = (prof.layout === 'heli' || prof.layout === 'jet') ? 1 : f(eng) * f(tr) * f(tk);
    if (wasMob > 0 && v.mobility === 0 && prof.layout !== 'static') { this.stats.mKills++; this.game.bus.emit('vehicle:mkill', v); }
    // Air: thrust and flight-critical failures.
    if (prof.layout === 'jet') {
      const n = S.redCount(Mod.JET_TURBINE), tot = prof.twinEngine ? 2 : 1;
      v.thrustMul = n >= tot ? 0 : n > 0 ? 0.55 : f(S.worst(Mod.JET_TURBINE)) * 0.3 + 0.7;
      v.flightCritical = n >= tot || S.worst(Mod.CONTROL_SURFACES) <= 0;
    } else if (prof.layout === 'heli') {
      const rotor = S.worst(Mod.MAIN_ROTOR);
      v.thrustMul = rotor <= 0 ? 0.25 : eng <= 0 ? 0.35 : 1;
      v.tailLost = !prof.coaxial && S.worst(Mod.TAIL_ROTOR) <= 0;
      v.flightCritical = rotor <= 0 || eng <= 0 || v.tailLost || S.worst(Mod.CONTROL_SURFACES) <= 0;
    } else { v.thrustMul = 1; v.flightCritical = false; }
    v.turretJam = S.worst(Mod.TURRET_RING) <= 0;
    v.gunDisabled = S.worst(Mod.GUN_BREECH_BARREL) <= 0;
    v.opticsDead = prof.optics ? S.worst(Mod.OPTICS_RADAR) <= 0 : false;
    if (v.opticsDead && v.radarOn) v.radarOn = false;
    // The main gun (mount 0) jams with its breech.
    if (v.weapons && v.weapons[0]) v.weapons[0].jammed = v.gunDisabled;
  }

  /** Vehicle.repair hook: mechanics restore the worst module first. Returns true if anything was mended. */
  repairModules(v: any, amount: number): boolean {
    const S = v.dmgState as VehicleDamageState | undefined;
    if (!S) return false;
    const i = S.mostDamaged(), o = S.worstOptic();
    if (i < 0 && o < 0) return false;
    // (a smashed vision block is swapped before a module that is in better shape)
    if (o >= 0 && (i < 0 || S.optic[o] < S.integ[i])) {
      S.optic[o] = Math.min(1, S.optic[o] + amount / OPTIC_HP * 1.5);
      this.stats.modRepairs++;
      return true;
    }
    // Fires go out and cook-offs cannot be stopped by a spanner.
    S.integ[i] = Math.min(S.cap(), S.integ[i] + amount / MOD_HP[S.table.type[i]] * 1.5);
    S.wear += amount / MOD_HP[S.table.type[i]] * 0.02;   // (patched, not new)
    S.condDirty = true;
    if (S.table.type[i] === Mod.FUEL_TANK && S.integ[i] > 0) S.fireUntil = 0;
    this.stats.modRepairs++;
    this.refresh(v);
    return true;
  }

  /** 0..1: the vehicle this soldier rides is cooking off, burning or flooding (Micro-MLP `vehicleCriticalDanger`). */
  criticalDanger(v: any, time: number): number {
    const S = v && v.dmgState as VehicleDamageState | undefined;
    if (!S) return 0;
    if (S.cookAt > 0) return 1;
    if (S.fireUntil > time) return 0.8;
    if (S.flood > 0.3) return Math.min(1, S.flood);
    return 0;
  }

  // ---------------------------------------------------------------- timed consequences

  update(dt: number): void {
    const g = this.game, time = g.time, list = g.vehicles.list;
    this.tick++;
    for (let i = 0; i < list.length; i++) {
      const v = list[i], S = v.dmgState as VehicleDamageState | undefined;
      if (!v.alive) continue;
      // Flooding (every vehicle, checked at ~6 Hz, staggered).
      if (((this.tick + i) & 3) === 0 && !v.isAircraft && !v.def.static) this.flooding(v, dt * 4, time);
      if (!S) continue;
      if (S.cookAt > 0) {
        // Flame roaring out of every hatch (and the gun's breech ports) until the rack goes.
        if (g.particles) this.hatchFlames(v, 1);
        if (time >= S.cookAt) this.detonate(v, S);
        continue;
      }
      if (S.blowUntil > time && g.particles) this.ventFlames(v);
      if (S.fireUntil > time) {
        // The fire eats engine, fuel and ammunition (12 points a second) and scorches the crew compartment.
        if ((this.tick & 7) === 0) {
          // (the longer it burns the more of the hull it has: after ~8 s it is at the ammunition in earnest)
          const spread = time - S.fireSince > 8 ? 2.4 : 1;
          this.hitKind = -1;
          this.damageType(v, S, Mod.ENGINE, 12 * dt * 8, null); this.damageType(v, S, Mod.FUEL_TANK, 12 * dt * 8, null);
          this.damageType(v, S, Mod.AMMO_RACK, 6 * spread * dt * 8, null); this.damageType(v, S, Mod.TRANSMISSION, 3 * spread * dt * 8, null);
          S.wear += 0.006 * spread * dt * 8;
          if (S.cookAt > 0) continue;
          for (let k = 0; k < v.seats.length; k++) { const s0 = v.seats[k]; if (s0 && s0.alive && !v.def.seats[k].exterior) this.crewHit(v, s0, 2.5 * dt * 8, v.lastAttacker); }
          S.condDirty = true;
          if (!v.alive) continue;
        }
        if (g.particles && (this.tick % 6) === 0) g.particles.smoke(v.pos.x, v.pos.y + v.def.half[1], v.pos.z, 1.2);
        if (time >= S.fireNext && S.fireCharges > 0) {
          S.fireCharges--; S.fireNext = time + 3;
          if (Math.random() < 0.65) { S.fireUntil = 0; this.stats.fireOut++; }
        }
        // Both charges spent and still burning when the fire has run its course: the vehicle is burnt out.
        if (S.fireUntil > 0 && S.fireUntil - time < dt * 1.5 && S.fireCharges === 0) { this.stats.burntOut++; S.fireUntil = 0; v.deathKind = 'fuel'; v.destroy(); continue; }
        if (S.wear >= IRREPARABLE) { this.checkKill(v, v.lastAttacker); if (!v.alive) continue; }
        // flames licking out of the engine deck while it burns
        if (g.particles && (this.tick & 3) === 0) this.hatchFlames(v, 0.35);
      }
      if (S.towing >= 0 || S.towedBy >= 0) this.tow(v, S, dt);
    }
  }

  /** Flame jets out of the hatches (cook-off: strength 1; a fuel fire: weaker, lazier). */
  private hatchFlames(v: any, k: number): void {
    const g = this.game, hs = v.visual && v.visual.hatches, h = v.def.half;
    const n = hs && hs.length ? hs.length : 1;
    for (let j = 0; j < n; j++) {
      if (Math.random() > k) continue;
      if (hs && hs.length) { hs[j].node.getWorldPosition(_wp); _hp.x = _wp.x; _hp.y = _wp.y + 0.2; _hp.z = _wp.z; }
      else { _hp.x = v.pos.x; _hp.y = v.pos.y + h[1] + 0.3; _hp.z = v.pos.z; }
      const up = k >= 1 ? 10 + Math.random() * 8 : 2.5 + Math.random() * 2;
      g.particles.emit(_hp.x, _hp.y, _hp.z, (Math.random() - 0.5) * 1.6, up, (Math.random() - 0.5) * 1.6, k >= 1 ? 0.55 : 0.8, k >= 1 ? 0.55 : 0.4, k >= 1 ? 1.3 : 0.9, 1, 0.62, 0.22, 1, true, -1.5, 0.5);
      if (k >= 1 && Math.random() < 0.3) g.particles.emit(_hp.x, _hp.y + 1, _hp.z, (Math.random() - 0.5), 6, (Math.random() - 0.5), 1.4, 0.8, 2.6, 0.12, 0.11, 0.1, 0.6, false, -0.5, 0.8);
    }
  }

  /** Blow-out panels venting: a jet of flame up and back out of the turret bustle, away from the crew. */
  private ventFlames(v: any): void {
    const g = this.game, m = v.visual && v.visual.mounts && v.visual.mounts[0], h = v.def.half;
    const yaw = (v.yaw || 0) + (v.mountYaw ? v.mountYaw[0] : 0), bx = -Math.sin(yaw), bz = -Math.cos(yaw);
    if (m && m.yaw) m.yaw.getWorldPosition(_wp); else _wp.set(v.pos.x, v.pos.y + h[1], v.pos.z);
    const x = _wp.x + bx * h[2] * 0.45, y = _wp.y + 0.5, z = _wp.z + bz * h[2] * 0.45;
    for (let j = 0; j < 2; j++) g.particles.emit(x, y, z, bx * 4 + (Math.random() - 0.5) * 2, 9 + Math.random() * 6, bz * 4 + (Math.random() - 0.5) * 2, 0.5, 0.5, 1.4, 1, 0.66, 0.25, 1, true, -1.5, 0.4);
    if ((this.tick & 3) === 0) g.particles.smoke(x, y + 2, z, 1.4);
  }

  /** The rack goes up behind blow-out panels: they blow, the flame vents out of the bustle, the crew lives. */
  private blowout(v: any, S: VehicleDamageState): void {
    const g = this.game;
    S.blown = true; S.blowUntil = g.time + 7;
    this.stats.cookoffs++;
    // (the bustle's rounds are gone; what is in the ready rack by the gun is all there is)
    const w = v.weapons && v.weapons[0];
    if (w && w.reserve !== Infinity) w.reserve = 0;
    g.bus.emit('sound', 'explosion', v.pos.x, v.pos.y + v.def.half[1], v.pos.z);
    g.bus.emit('vehicle:blowout', v);
    if (v.seats.some((s: any) => s && s.isPlayer)) g.bus.emit('notice', 'AMMO FIRE — BLOW-OUT PANELS VENTED');
    this.refresh(v);
  }

  /** Fuel lights: a flash through the compartment — burns, sometimes worse, for whoever is inside. */
  private fuelFlash(v: any, attacker: any): void {
    const g = this.game, h = v.def.half;
    if (g.particles) for (let j = 0; j < 8; j++) g.particles.emit(v.pos.x + (Math.random() - 0.5) * h[0], v.pos.y + h[1] * 0.5, v.pos.z + (Math.random() - 0.5) * h[2], (Math.random() - 0.5) * 4, 3 + Math.random() * 4, (Math.random() - 0.5) * 4, 0.7, 0.8, 2.2, 1, 0.55, 0.2, 1, true, -1, 0.6);
    g.bus.emit('sound', 'rocket', v.pos.x, v.pos.y + 1, v.pos.z);
    for (let k = 0; k < v.seats.length; k++) {
      const s0 = v.seats[k];
      if (!s0 || !s0.alive || v.def.seats[k].exterior) continue;
      // (not always lethal: who sits nearest the tank takes the worst of it)
      this.crewHit(v, s0, 12 + Math.random() * (Math.random() < 0.3 ? 70 : 30), attacker);
    }
    if (v.seats.some((s: any) => s && s.isPlayer)) g.bus.emit('notice', 'FUEL FIRE!');
  }

  private detonate(v: any, S: VehicleDamageState): void {
    const g = this.game, W = S.cookTnt;
    S.cookAt = 0;
    v.deathKind = 'ammo';
    // A last roar out of every hatch as the rack goes.
    if (g.particles) for (let j = 0; j < 4; j++) this.hatchFlames(v, 1);
    // A carousel / hull rack under the turret ring lifts the turret clean off (often).
    const prof = armourOfDef(v.def);
    if (prof.turret && !prof.blowout && W > 8 && Math.random() < 0.6 && g.turretToss) g.turretToss(v, W);
    const R = 2.4 * Math.pow(Math.max(0.1, W), 0.38);
    v.coldWreck = true;
    if (g.combat) {
      g.combat._lastDir = null;
      // Q4 AMMO_COOKOFF: high incendiary factor, a burning hulk.
      if (g.explosions && g.explosions.evaluate) g.combat._facts = g.explosions.evaluate(v.pos.x, v.pos.y + 0.5, v.pos.z, null, W, 3, 0, null);
      g.combat.blast(v.pos.x, v.pos.y + 0.5, v.pos.z, R, Math.min(600, 80 + W * 8), v.lastAttacker || null, 'AMMO COOK-OFF', true);
      g.combat._facts = null;
    }
    // Sympathetic detonation of neighbouring racks.
    if (g.explosions && g.explosions.sympathetic) g.explosions.sympathetic(v.pos.x, v.pos.z, R, v);
    v.destroy();
  }

  /** Water at the hull: non-amphibious engines flood past their fording depth; deeper still and the crew get out. */
  private flooding(v: any, dt: number, time: number): void {
    const g = this.game, T = g.map.terrain, wl = CONFIG.world.waterLevel;
    const depth = wl - T.height(v.pos.x, v.pos.z);
    const prof = armourOfDef(v.def);
    // Littoral speeds (M5 §7): dry upper beach −15 % for wheels; surf 0.75×; snorkelling tanks 0.5×; amphibious hulls
    // swim at 12–16 km/h.
    const tracked = v.def.maxSteer === 0;
    if (depth <= -0.6 && depth > -2.5) v.wadeMul = tracked ? 1 : (T.surfAt && T.surfAt(v.pos.x, v.pos.z) === 0 ? 0.85 : 1);
    else if (depth <= 0.3) v.wadeMul = depth > -0.6 ? 0.75 : 1;
    else if (v.def.amphibious && depth > 1.2) v.wadeMul = Math.min(1, (v.def.type === 'brdm' ? 3.3 : v.def.type === 'apc' ? 4.2 : 3.9) / Math.max(1, v.def.maxSpeed));
    else v.wadeMul = prof.ford >= 2.4 && depth > 1 ? 0.5 : 0.75;
    if (depth <= 0.3) { if (v.dmgState) v.dmgState.flood = Math.max(0, v.dmgState.flood - dt * 0.2); return; }
    if (v.def.amphibious) return;
    const S = this.state(v);
    if (depth > prof.ford) {
      if (S.flood === 0) this.stats.floods++;
      S.flood = Math.min(1, S.flood + dt * 0.35 * (depth - prof.ford + 0.3));
      this.damageType(v, S, Mod.ENGINE, dt * 120 * (depth - prof.ford + 0.5), null);
      if (S.flood > 0.6) g.bus.emit('vehicle:flooded', v);
    }
  }

  // ---------------------------------------------------------------- 81 mm smoke

  /** Fires the 81 mm smoke launchers (white, multispectral) if fitted and loaded; returns true if it did. */
  smoke(v: any, fromX: number, fromZ: number): boolean {
    const prof = armourOfDef(v.def), g = this.game;
    if (!prof.smoke || !v.alive) return false;
    const S = this.state(v), time = g.time;
    if (time - S.smokeAt < 40) return false;
    S.smokeAt = time;
    let fx = fromX - v.pos.x, fz = fromZ - v.pos.z;
    const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
    const sm = g.ai && g.ai.smoke;
    if (sm) for (let k = -1; k <= 1; k++) {
      const a = Math.atan2(fx, fz) + k * 0.45, x = v.pos.x + Math.sin(a) * 26, z = v.pos.z + Math.cos(a) * 26;
      sm.deploy(x, g.map.terrain.height(x, z) + 2, z, 9, 22, time, 0);
    }
    this.stats.smoke++;
    return true;
  }

  // ---------------------------------------------------------------- tow & winch

  /** IMR-2, Kamaz, OST and BMP-2 carry a tow cable / winch. */
  canTow(v: any): boolean { return !!armourOfDef(v.def).tow && v.alive && (v.mobility ?? 1) > 0 && !(v.dmgState && v.dmgState.towN > 0); }

  /**
   * Hooks a tow rope from `tower`'s hitch (rear, or the front hooks when nose-on) to the end of `car` facing it. The rope is a real constraint between
   * the two rigid bodies (stepRopes): slack it does nothing, taut it pulls both bodies along the line with a damped
   * spring capped at the cable's rated load. Several towers can hook one car (a heavy hull needs two or three).
   * Fails when the hitches are more than 18 m apart (the cable length).
   */
  attachTow(tower: any, car: any): boolean {
    if (!armourOfDef(tower.def).tow || !tower.alive || !car.alive || tower === car || this.nRopes >= MAX_ROPES) return false;
    const A = this.state(tower), B = this.state(car);
    if (A.towing >= 0 || A.towN > 0 || B.towing >= 0) return false;
    const R = this.ropes[this.nRopes];
    R.tower = tower; R.car = car;
    R.end = (tower.pos.x - car.pos.x) * Math.sin(car.yaw) + (tower.pos.z - car.pos.z) * Math.cos(car.yaw) >= 0 ? 1 : -1;
    // The tower's rear hitch, or its front tow hooks when it stands nose-on (it then pulls in reverse).
    R.tEnd = (car.pos.x - tower.pos.x) * Math.sin(tower.yaw) + (car.pos.z - tower.pos.z) * Math.cos(tower.yaw) > 0 ? 1 : -1;
    this.hitch(tower, R.tEnd, RA); this.hitch(car, R.end, RB);
    const d = Math.hypot(RA[0] - RB[0], RA[1] - RB[1], RA[2] - RB[2]);
    if (d > ROPE_MAX) return false;
    R.len = Math.max(3, d + 0.4); R.taut = 0; R.tension = 0;
    // Rated load: what the tower can pull on its own (engine or traction, whichever runs out first).
    R.rated = towPull(tower) * 1.6;
    this.nRopes++;
    A.towing = car.id; B.towedBy = tower.id; B.towN++;
    this.stats.tows++;
    return true;
  }
  /** Unhooks `tower`'s rope (if any). */
  detachTow(tower: any): void {
    for (let i = 0; i < this.nRopes; i++) if (this.ropes[i].tower === tower) { this.dropRope(i); this.stats.towDone++; return; }
    const A = tower.dmgState as VehicleDamageState | undefined;
    if (A) A.towing = -1;
    tower.towSpeedMul = 1;
  }
  /** Unhooks every rope on `car`. */
  detachCar(car: any): void {
    for (let i = this.nRopes - 1; i >= 0; i--) if (this.ropes[i].car === car) { this.dropRope(i); this.stats.towDone++; }
  }
  /** Number of ropes on `car`, and whether `tower` has one hooked. */
  ropesOn(car: any): number { return car.dmgState ? car.dmgState.towN : 0; }
  hooked(tower: any): boolean { return !!tower.dmgState && tower.dmgState.towing >= 0; }
  /** The rope `tower` has hooked (null none). */
  ropeOf(tower: any): TowRope | null { for (let i = 0; i < this.nRopes; i++) if (this.ropes[i].tower === tower) return this.ropes[i]; return null; }
  /** Distance from `tower`'s rear hitch to the nearer end of `car` (for backing up to it). */
  hitchGap(tower: any, car: any): number {
    this.hitch(tower, -1, RA);
    const end = (tower.pos.x - car.pos.x) * Math.sin(car.yaw) + (tower.pos.z - car.pos.z) * Math.cos(car.yaw) >= 0 ? 1 : -1;
    this.hitch(car, end, RB);
    return Math.hypot(RA[0] - RB[0], RA[2] - RB[2]);
  }
  private dropRope(i: number): void {
    const R = this.ropes[i], A = R.tower.dmgState, B = R.car.dmgState;
    if (A) A.towing = -1;
    R.tower.towSpeedMul = 1;
    if (B) { B.towN = Math.max(0, B.towN - 1); if (B.towN === 0) B.towedBy = -1; else if (B.towedBy === R.tower.id) B.towedBy = this.ropes[i === 0 && this.nRopes > 1 ? 1 : 0].tower.id; }
    R.car._towed = B ? B.towN > 0 : false;
    // Swap-remove (the slot objects are reused, never reallocated).
    const last = this.nRopes - 1;
    if (i !== last) { this.ropes[i] = this.ropes[last]; this.ropes[last] = R; }
    R.tower = null; R.car = null;
    this.nRopes--;
  }

  /** World position of a vehicle's tow hitch: centreline, at `end` (+1 front, -1 rear), a little below the CoM. */
  hitch(v: any, end: number, out: Float32Array | number[]): void {
    const q = v.body.rotation(), t = v.body.translation();
    const lz = end * (v.def.half[2] + 0.15), ly = -v.def.half[1] * 0.25;
    // Rotate (0, ly, lz) by q: v' = v + 2w(q×v) + 2q×(q×v).
    const cx = q.y * lz - q.z * ly, cy = -q.x * lz, cz = q.x * ly;
    out[0] = t.x + 2 * (q.w * cx + q.y * cz - q.z * cy);
    out[1] = t.y + ly + 2 * (q.w * cy + q.z * cx - q.x * cz);
    out[2] = t.z + lz + 2 * (q.w * cz + q.x * cy - q.y * cx);
  }

  /**
   * Fixed-step rope solver (called by VehicleSystem.fixedUpdate before the vehicles step): each taut rope applies
   * equal and opposite impulses at the two hitches along the rope, a damped spring on the stretch past its length
   * (critically damped on the pair's reduced mass), capped at the rope's rated load. No teleports: both hulls stay
   * fully simulated (suspension, terrain, collisions), so a hull dragged out of a trench climbs its edge on its wheels.
   * A rope stretched 6 m past its length (a tower bolting off, a snag) parts.
   */
  stepRopes(dt: number): void {
    for (let i = this.nRopes - 1; i >= 0; i--) {
      const R = this.ropes[i], a = R.tower, b = R.car;
      if (!a.alive || !b.alive || !a.enabled || !b.enabled || a.cargoOf || b.cargoOf) { this.dropRope(i); this.stats.towDone++; continue; }
      b._towed = true;
      this.hitch(a, R.tEnd, RA); this.hitch(b, R.end, RB);
      let nx = RA[0] - RB[0], ny = RA[1] - RB[1], nz = RA[2] - RB[2];
      const d = Math.hypot(nx, ny, nz);
      R.tension = 0;
      if (d > R.len + ROPE_SNAP) { this.dropRope(i); this.stats.ropeSnaps++; continue; }
      if (d <= R.len || d < 1e-3) { a.towSpeedMul = 0.7; continue; }
      nx /= d; ny /= d; nz /= d;
      const ba = a.body, bb = b.body;
      if (bb.isSleeping()) bb.wakeUp();
      // Separation speed of the hitches along the rope (point velocities: v + w × r).
      const ta = ba.translation(), la = ba.linvel(), wa = ba.angvel(), tb = bb.translation(), lb = bb.linvel(), wb = bb.angvel();
      const rax = RA[0] - ta.x, ray = RA[1] - ta.y, raz = RA[2] - ta.z, rbx = RB[0] - tb.x, rby = RB[1] - tb.y, rbz = RB[2] - tb.z;
      const vax = la.x + wa.y * raz - wa.z * ray, vay = la.y + wa.z * rax - wa.x * raz, vaz = la.z + wa.x * ray - wa.y * rax;
      const vbx = lb.x + wb.y * rbz - wb.z * rby, vby = lb.y + wb.z * rbx - wb.x * rbz, vbz = lb.z + wb.x * rby - wb.y * rbx;
      const vr = (vax - vbx) * nx + (vay - vby) * ny + (vaz - vbz) * nz;
      const mu = a.mass * b.mass / (a.mass + b.mass);
      const k = mu * ROPE_W * ROPE_W, c = 2 * mu * ROPE_W;
      const T = Math.min(R.rated, Math.max(0, k * (d - R.len) + c * vr));
      R.tension = T; R.taut += dt;
      a.towSpeedMul = 0.45;
      const J = T * dt;
      IMP.x = nx * J; IMP.y = ny * J; IMP.z = nz * J; PT.x = RB[0]; PT.y = RB[1]; PT.z = RB[2];
      bb.applyImpulseAtPoint(IMP, PT, true);
      IMP.x = -IMP.x; IMP.y = -IMP.y; IMP.z = -IMP.z; PT.x = RA[0]; PT.y = RA[1]; PT.z = RA[2];
      ba.applyImpulseAtPoint(IMP, PT, true);
      if (T > this.stats.ropePeak) this.stats.ropePeak = Math.round(T);
    }
  }

  /** Tower bookkeeping per frame: a dead car drops the rope (stepRopes does the physics). */
  private tow(v: any, S: VehicleDamageState, _dt: number): void {
    if (S.towing < 0) return;
    let hooked = false;
    for (let i = 0; i < this.nRopes; i++) if (this.ropes[i].tower === v) { hooked = true; break; }
    if (!hooked) { S.towing = -1; v.towSpeedMul = 1; }
  }

  /** Armour of `v` facing a shot from (fx, fz) as RHA mm vs this weapon (for AI aspect choice). */
  facingArmour(v: any, wdef: any, fx: number, fz: number): number {
    const prof = armourOfDef(v.def);
    toLocal(v.quat, fx - v.pos.x, 0, fz - v.pos.z, 0);
    const ax = Math.abs(L[0]), az = Math.abs(L[2]);
    const face = az >= ax ? (L[2] > 0 ? 0 : 2) : 1;
    const a = ammoOf(wdef ? wdef.id : '');
    const chem = a.kind === AmmoKind.HEAT;
    const mat = face === 0 ? prof.matFront : prof.mat;
    const m = chem ? (mat === Mat.COMPOSITE ? 1.3 : 1) : 1;
    const S = v.dmgState as VehicleDamageState | undefined;
    const era = S ? S.era[face] : face === 0 ? prof.era[0] : face === 1 ? prof.era[1] : 0;
    return prof.hull[face] * m * (mat === Mat.AIRFRAME ? 0.12 : mat === Mat.TITANIUM ? 0.6 : mat === Mat.ALUMINUM ? 0.42 : 1) + (era > 0 ? (chem ? 380 : a.kind === AmmoKind.APFSDS ? 110 : 0) : 0);
  }
}

/** HE-FRAG for tank guns firing at soft targets. */
const HE_FRAG: AmmoProfile = { kind: AmmoKind.HE, p0: 60, kdrag: 0, minFuze: 6, maxSpall: 16, cone: 35, tnt: 3 };
export { OUT3 };
