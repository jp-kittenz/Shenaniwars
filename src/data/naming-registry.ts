// @ts-ignore (plain data module)
import { ARSENAL, ALIAS } from '../weapons/arsenal-data.js';
/**
 * MM1 user-authored naming registry.
 *
 * Internal simulation ids (vehicle-defs keys, weapon ids), armour / module colliders and ballistic figures never change
 * here; this file only says what each thing is CALLED — its display name, HUD label and radio callsign — so the final
 * legal names can be edited in one place without touching AI, physics or damage code. Applied once at start-up
 * (applyNamingRegistry, src/systems/game.js) onto the defs' `label` / weapons' `name` fields that every HUD, radio and
 * log line already reads.
 *
 * The 34 ↔ 34 dual-faction parity table (MM1 blueprint §5) is `PARITY`: one row per archetype, the Pampalona key and
 * its Torsa counterpart (ZSU-23-4 Shilka retained). Rows pair by role, not by internal class — e.g. PiM142 MORAS (class
 * `grad`) is paired with the BM-30 Smerch.
 */

export interface VehicleName {
  /** Display name (menus, cards, the parity table). */
  name: string;
  /** HUD / radio label (upper case by convention). */
  label: string;
  /** Radio callsign stem (the radio UI adds a number: "SABRE 2"). */
  callsign: string;
}

export interface ParityRow { row: number; archetype: string; pampalona: string; torsa: string; note: string }

const V = (name: string, label: string, callsign: string): VehicleName => ({ name, label, callsign });

/** Every vehicle def key → its names. */
export const VehicleRegistry: Record<string, VehicleName> = {
  // ---------------------------------------------------------------- Pampalona (34)
  pim1a2: V('PiM1A2', 'PiM1A2 MBT', 'SABRE'),
  pim1a2sep3: V('PiM1A2 SEPv3', 'PiM1A2 SEPv3 HEAVY TANK', 'WARHAMMER'),
  pim2a4: V('PiM2A4E1 Stanley', 'PiM2A4E1 STANLEY IFV', 'STANLEY'),
  aicv30: V('AICV-30', 'AICV-30 AMPH-IFV', 'MARLIN'),
  pim1126: V('PiM1126', 'PiM1126 APC', 'COURIER'),
  pim1127: V('PiM1127', 'PiM1127 RECON CAR', 'LOOKOUT'),
  pim1301: V('PiM1301', 'PiM1301 JEEP', 'RANGER'),
  vampa4: V('VAMP A4', 'VAMP A4 TRANSPORT', 'MULE'),
  atvampa4: V('AT-VAMP A4', 'AT-VAMP A4 SUPPLY', 'QUIVER'),
  cstvampa4: V('CST-VAMP A4', 'CST-VAMP A4 SUPPLY', 'PANTRY'),
  pim1087: V('PiM1087', 'PiM1087 OPERATIONS SUPPLY', 'VAULT'),
  pim202: V('PiM202 LTQRFV', 'PiM202 LTQRFV', 'HORNET'),
  mrt53: V('MRT-53', 'MRT-53 MOBILE RADAR', 'WATCHTOWER'),
  hurricane: V('Hurricane Missile System', 'HURRICANE MISSILE SYSTEM', 'TEMPEST'),
  pimshoraa: V('PiM-SHORAA', 'PiM-SHORAA SPAAG', 'UMBRELLA'),
  vengeance: V('PAN/PA-1 Vengeance', 'PAN/PA-1 VENGEANCE SAM', 'AEGIS'),
  pim270: V('PiM270', 'PiM270 MLRS', 'THUNDER'),
  pim270a2: V('PiM270A2', 'PiM270A2 MLRS', 'THUNDER HEAVY'),
  pim1150: V('PiM728', 'PiM728 ENGINEER', 'BULLDOZER'),
  pim997: V('PiM997A3', 'PiM997A3 AMBULANCE', 'MERCY'),
  pim142: V('PiM142 MORAS', 'PiM142 MORAS', 'LONGBOW'),
  pim109a7: V('PiM109A7 Crusader', 'PiM109A7 CRUSADER', 'ANVIL'),
  pha64: V('PHA-64 Athabas', 'PHA-64 ATHABAS', 'WARRIOR'),
  phu72: V('PHU-72 Sioux', 'PHU-72 SIOUX', 'SPARROW'),
  pht53k: V('PHT-53K Grand Monarch', 'PHT-53K GRAND MONARCH', 'MONARCH'),
  phut60: V('PHUT-60 Raven', 'PHUT-60 RAVEN', 'RAVEN'),
  pha1z: V('PHA-1Z Seal', 'PHA-1Z SEAL', 'SEAL'),
  pharec6: V('PHAREC-6 Small Eagle', 'PHAREC-6 SMALL EAGLE', 'EAGLE'),
  pan10: V('PAN-10 Colt', 'PAN-10 COLT', 'COLT'),
  fp35: V('FP-35 Tempest II', 'FP-35 TEMPEST II', 'TEMPEST'),
  fp22: V('FP-22 Tyrant', 'FP-22 TYRANT', 'TYRANT'),
  fp16: V('FP-16 Combat Hawk', 'FP-16 COMBAT HAWK', 'HAWK'),
  pan1k: V('PAN-1K Sky Incursor II', 'PAN-1K SKY INCURSOR II', 'INCURSOR'),
  pan27j: V('PAN-27J', 'PAN-27J TRANSPORT', 'ATLAS'),
  // ---------------------------------------------------------------- Torsa (34)
  mbt: V('T-90', 'T-90 MBT', 'GRANIT'),
  ht: V('T-80U', 'T-80U HEAVY TANK', 'MOLOT'),
  ifv2: V('Kurganets 25', 'KURGANETS-25 IFV', 'KURGAN'),
  ifv: V('BMP-2', 'BMP-2 AMPH-IFV', 'BEREG'),
  apc: V('BTR-90', 'BTR-90 APC', 'STRELA'),
  brdm: V('BRDM-2', 'BRDM-2 RECON', 'DOZOR'),
  uaz: V('UAZ-469', 'UAZ-469 JEEP', 'KOZLIK'),
  truck: V('Kamaz', 'KAMAZ TRANSPORT', 'GRUZ'),
  atcst: V('AT-CST', 'AT-CST KAMAZ-44108', 'KOLCHAN'),
  supply: V('CST', 'CST KAMAZ-63501', 'KLAD'),
  ost: V('OST', 'OST ARMOURED SUPPLY', 'SEIF'),
  tigr: V('GAZ Tigr', 'GAZ TIGR QRF', 'TIGR'),
  radar: V('96L6E', '96L6E RADAR', 'GLAZ'),
  tel: V('Iskander-M', 'ISKANDER-M TEL', 'KINZHAL'),
  spaag: V('ZSU-23-4 Shilka', 'ZSU-23-4 SHILKA', 'SHILKA'),
  sam: V('Pantsir S1', 'PANTSIR-S1 SAM', 'PANTSIR'),
  grad: V('BM-21 Grad', 'BM-21 GRAD MLRS', 'GRAD'),
  mlrs: V('Uragan M1', 'URAGAN-1M MLRS', 'URAGAN'),
  cev: V('IMR-2', 'IMR-2 ENGINEER', 'KROT'),
  linza: V('ZSA-T Linza', 'ZSA-T LINZA AMBULANCE', 'LINZA'),
  smerch: V('BM-30 Smerch', 'BM-30 SMERCH MLRS', 'SMERCH'),
  howitzer: V('MSTA-S', 'MSTA-S HOWITZER', 'MSTA'),
  attackheli: V('KA-50', 'KA-50 ATTACK HELO', 'AKULA'),
  reconheli: V('Mi-2', 'MI-2 UTILITY HELO', 'STRIZH'),
  heavyheli: V('Mi-26', 'MI-26 HEAVY LIFT', 'BYK'),
  transportheli: V('Mi-17', 'MI-17 TRANSPORT HELO', 'PCHELA'),
  gunship: V('Mi-24', 'MI-24 GUNSHIP', 'KROKODIL'),
  mi8r: V('Mi-8 (Recon/SOF)', 'MI-8 RECON/SOF HELO', 'FILIN'),
  strikejet: V('Su-25', 'SU-25 STRIKE JET', 'GRACH'),
  fighter: V('Su-30', 'SU-30 FIGHTER', 'SOKOL'),
  fighter2: V('Su-27', 'SU-27 FIGHTER', 'ZHURAVL'),
  fighter3: V('MiG-31', 'MIG-31 INTERCEPTOR', 'BERKUT'),
  lightattack: V('Yak-130', 'YAK-130 LIGHT ATTACK', 'YASTREB'),
  transportplane: V('Il-212', 'IL-212 TRANSPORT', 'AIST'),
  // ---------------------------------------------------------------- outside the parity table
  jeep: V('Scout car', 'SCOUT CAR', 'SCOUT'),
  tank: V('Battle tank', 'BATTLE TANK', 'TANK'),
  heli: V('Gunship', 'GUNSHIP', 'GUNSHIP'),
  lt: V('Sprut-SD', 'SPRUT-SD LIGHT TANK', 'SPRUT'),
  hmgturret: V('HMG emplacement', 'HMG EMPLACEMENT', 'POST'),
  aaturret: V('ZU-23 AA gun', 'ZU-23 AA GUN', 'ZENIT'),
  searchlight: V('Searchlight', 'SEARCHLIGHT', 'LAMP'),
  coastgun: V('Coastal gun', '152MM COASTAL GUN', 'BATTERY'),
};

/** Keys kept in the code but outside the MM1 rosters: placeholders, the legacy Sprut-SD, and static emplacements. */
export const NON_ROSTER = ['jeep', 'tank', 'heli', 'lt', 'hmgturret', 'aaturret', 'searchlight', 'coastgun'];

const R = (row: number, archetype: string, pampalona: string, torsa: string, note = ''): ParityRow => ({ row, archetype, pampalona, torsa, note });
/** MM1 blueprint §5: 34 Pampalona ↔ 34 Torsa, by archetype (ZSU-23-4 Shilka retained). */
export const PARITY: ParityRow[] = [
  R(1, 'Main Battle Tank', 'pim1a2', 'mbt', 'bustle vs carousel AMMO_RACK + ERA'),
  R(2, 'Heavy Tank', 'pim1a2sep3', 'ht', 'up-armoured composite, thermal optics'),
  R(3, 'IFV', 'pim2a4', 'ifv2', 'tracked autocannon + ATGM, 81 mm smoke'),
  R(4, 'AMPH-IFV', 'aicv30', 'ifv', 'swims the ≤ 3.5 m littoral shelf'),
  R(5, 'APC', 'pim1126', 'apc', '8×8, run-flat tyres'),
  R(6, 'Recon Car', 'pim1127', 'brdm', 'mast / turret optics'),
  R(7, 'Jeep', 'pim1301', 'uaz', 'air-droppable'),
  R(8, 'Transport Truck', 'vampa4', 'truck', 'troops, POW transfer, tow'),
  R(9, 'Anti-Tank Supply Truck', 'atvampa4', 'atcst', 'AT / launcher crates'),
  R(10, 'Combat Supply Truck', 'cstvampa4', 'supply', 'small-arms / frag / medical crates'),
  R(11, 'Operations Supply Truck', 'pim1087', 'ost', '40-crate vault'),
  R(12, 'Humvee / Light Armoured', 'pim202', 'tigr', 'QRF / SOF mobility'),
  R(13, 'Mobile RADAR Truck', 'mrt53', 'radar', 'air surveillance + counter-battery'),
  R(14, 'Mobile Missile Truck', 'hurricane', 'tel', 'theatre ballistic missile TEL'),
  R(15, 'SPAAG', 'pimshoraa', 'spaag', 'Shilka retained'),
  R(16, 'Mobile SAM', 'vengeance', 'sam', 'radar SAM, NOE-masked below 22 m'),
  R(17, 'MLRS', 'pim270', 'grad', 'saturation / creeping barrages'),
  R(18, 'MLRS 2', 'pim270a2', 'mlrs', 'longer range, heavier HE'),
  R(19, 'Combat Engineering Vehicle', 'pim1150', 'cev', 'sim id pim1150 shown as PiM728'),
  R(20, 'Ambulance', 'pim997', 'linza', 'MEDEVAC shuttle'),
  R(21, 'Advanced MLRS', 'pim142', 'smerch', 'shoot and scoot'),
  R(22, 'Mobile Howitzer', 'pim109a7', 'howitzer', '155 / 152 mm SP'),
  R(23, 'Attack Helicopter', 'pha64', 'attackheli', '30 mm, ATGMs, thermal optics'),
  R(24, 'Utility Helicopter', 'phu72', 'reconheli', 'light scout / liaison'),
  R(25, 'Heavy Transport Helo', 'pht53k', 'heavyheli', '24 troops or 2 light vehicles'),
  R(26, 'Transport Helicopter', 'phut60', 'transportheli', '14 troops, all insertion modes'),
  R(27, 'Gunship Helicopter', 'pha1z', 'gunship', 'rockets / ATGM + 6–8 pax'),
  R(28, 'Recon Helicopter', 'pharec6', 'mi8r', 'SF rooftop drop / fast rope'),
  R(29, 'Strike Jet', 'pan10', 'strikejet', 'titanium CAS, 30 mm AP'),
  R(30, 'Fighter Jet', 'fp35', 'fighter', 'multirole SEAD / CAS'),
  R(31, 'Fighter Jet 2', 'fp22', 'fighter2', 'air superiority'),
  R(32, 'Fighter Jet 3', 'fp16', 'fighter3', 'fighter-bomber / interceptor'),
  R(33, 'Light Attack Aircraft', 'pan1k', 'lightattack', 'armed overwatch, long loiter'),
  R(34, 'Light Transport Aircraft', 'pan27j', 'transportplane', '16 paratroops + 1 light vehicle'),
];

/** Every weapon id → display name (HUD weapon line, kill feed, radio). */
export const WeaponRegistry: Record<string, string> = {
  rifle: 'CARBINE', launcher: 'LAUNCHER', ak47: 'AK-47', ak12: 'AK-12', svd: 'SVD MARKSMAN RIFLE', sv98: 'SV-98 SNIPER RIFLE',
  rpk16: 'RPK-16 LMG', saiga12: 'SAIGA-12 BREACHING SHOTGUN', vss: 'SUPPRESSED CARBINE', pdw: 'FOLDING-STOCK PDW',
  mortar82: '82MM MORTAR', rpg7: 'RPG-7', mountedMG: 'MOUNTED MG', cannon: '105MM CANNON', rockets: 'ROCKET PODS',
  pkt: 'PKT 7.62', kord: 'KORD 12.7', cannon125: '125MM 2A46', cannon125hv: '125MM 2A46M-1', ac30: '30MM 2A42',
  atgm: 'KONKURS ATGM', rockets80: 'S-8 ROCKETS', vikhr: 'VIKHR ATGM', gsh30: '30MM CANNON', bomb500: 'FAB-500 BOMBS',
  aam: 'R-73 AAM', arm: 'KH-31P ARM', agm88: 'AGM-88 HARM', sam: '57E6 SAM', basesam: 'BASE SAM', aa23: '4× 23MM AZP-23', aa30: '2× 30MM 2A38', mlrs: '300MM ROCKETS',
  grad: '122MM GRAD ROCKETS', smerch: '300MM SMERCH ROCKETS', tbm: 'THEATRE BALLISTIC MISSILE', lamp: 'SEARCHLIGHT',
  howitzer: '152MM 2A64', m256: '120MM M256', m256a4: '120MM M256 (M829A4)', m240: 'M240 7.62', m2hb: 'M2HB 12.7',
  m242: '25MM M242 BUSHMASTER', mk44: '30MM MK44 BUSHMASTER II', tow: 'TOW-2B ATGM', hellfire: 'AGM-114L HELLFIRE',
  xm914: '30MM XM914', stinger: 'FIM-92 STINGER', stinger8: 'FIM-92 STINGER (8)', m26: '227MM M26 ROCKETS', gmlrs: '227MM GMLRS',
  hurricane: 'HURRICANE MISSILE', gmlrs6: '227MM GMLRS (6-POD)', m284: '155MM M284', m230: '30MM M230 CHAIN GUN',
  m197: '20MM M197 GATLING', gau8: '30MM GAU-8 AVENGER', gau22: '25MM GAU-22/A', m61: '20MM M61A2 VULCAN',
  m134: '7.62MM M134 MINIGUN', gau21: '12.7MM GAU-21', gau19: '12.7MM GAU-19/B POD', hydra70: 'HYDRA 70 ROCKETS',
  hydra7: 'HYDRA 70 (7-TUBE)', apkws: 'APKWS LASER ROCKETS', mk82: 'MK 82 BOMBS', gbu32: 'GBU-32 JDAM',
  aim120: 'AIM-120 AMRAAM', aim9: 'AIM-9X SIDEWINDER',
  navgun127: '127MM NAVAL GUN', navgun130x2: '130MM TWIN NAVAL GUN', navgun100: '100MM NAVAL GUN', navgun76: '76MM NAVAL GUN',
  navgun57: '57MM NAVAL GUN', navciws: '20MM CIWS', navsam: 'NAVAL SAM', navpdm: 'POINT-DEFENCE MISSILE', navashm: 'ANTI-SHIP MISSILE', navlacm: 'LAND-ATTACK CRUISE MISSILE',
  navhmg: '12.7MM DECK MG', coastgun: '152MM COASTAL GUN',
};
// The infantry arsenal (src/weapons/arsenal-data.js) carries its own display names.
for (const id in ARSENAL) WeaponRegistry[id] = (ARSENAL as Record<string, { name: string }>)[id].name;
for (const id in ALIAS) WeaponRegistry[id] = (ARSENAL as Record<string, { name: string }>)[(ALIAS as Record<string, string>)[id]].name;

/** Display names onto the defs / weapons (once, at start-up). Returns the keys the registry did not know. */
export function applyNamingRegistry(defs: Record<string, any>, weapons: Record<string, any>): string[] {
  const missing: string[] = [];
  for (const k in defs) {
    const n = VehicleRegistry[k];
    if (!n) { missing.push(k); continue; }
    defs[k].label = n.label; defs[k].displayName = n.name; defs[k].callsign = n.callsign;
  }
  for (const id in weapons) {
    const n = WeaponRegistry[id];
    if (n) weapons[id].name = n; else missing.push(id);
  }
  return missing;
}

/** Callsign of a vehicle for the radio: its registry stem and the vehicle's number. */
export function vehicleCallsign(def: any, id: number): string {
  const n = VehicleRegistry[def.key] || VehicleRegistry[def.type];
  return `${n ? n.callsign : 'UNIT'} ${(id % 9) + 1}`;
}

// ================================================================ M1: sensor rigs, tow weights, PMC, MM3 slots

/**
 * DiegeticSensorRig (M1 schema; M2 renders it). `opticCapability` is what the vehicle's physical optics can show,
 * `veilRadiusScale` the constant radius of the concentric veil shell (every pane of one hull shares it so
 * overlapping panes merge without clipping the hull), `opticPanes` the viewports. Zero runtime cost in M1: nothing
 * reads it per frame. Vehicles without physical optics (open jeeps, unarmoured trucks, RHIBs) are strictly NONE
 * with no panes.
 */
export type OpticCapability = 'NONE' | 'NVG_ONLY' | 'NVG_THERMAL';
export type OpticPane = 'DRIVER' | 'TURRET' | 'GUNNER' | 'OPT1' | 'OPT2' | 'OPT3' | 'OPT4' | 'HUD' | 'BOTTOM_CAM' | 'SIDE_CAM' | 'BOMB_CAM' | 'AA_TURRET' | 'SENSOR_BALL';
export interface DiegeticSensorRig { opticCapability: OpticCapability; veilRadiusScale: number; opticPanes: readonly OpticPane[] }
/** Per-vehicle physical facts the radio and recovery read: the rig and the vehicle's tow weight class (tonnes). */
export interface VehicleMeta { rig: DiegeticSensorRig; towWeightClassTons: number }

// Each class (and within air, each type) has its own set of AR panes. Ground: the common ring of curved panes around
// the hull (DRIVER = the front pane; GUNNER / TURRET / AA_TURRET add their section to it; OPT1..4 the other ring
// panes: front-right, rear-right, left, rear-left).
const P_MBT: readonly OpticPane[] = ['DRIVER', 'GUNNER', 'OPT1', 'OPT3', 'OPT2', 'OPT4'];
const P_IFV: readonly OpticPane[] = ['DRIVER', 'GUNNER', 'OPT1', 'OPT3', 'OPT2', 'OPT4'];
const P_APC: readonly OpticPane[] = ['DRIVER', 'TURRET', 'OPT1', 'OPT3', 'OPT2'];
const P_RCN: readonly OpticPane[] = ['DRIVER', 'TURRET', 'OPT1', 'OPT3'];
const P_CAB: readonly OpticPane[] = ['DRIVER'];
const P_ART: readonly OpticPane[] = ['DRIVER', 'GUNNER', 'OPT3'];
const P_AA: readonly OpticPane[] = ['DRIVER', 'AA_TURRET', 'OPT1', 'OPT3', 'OPT2', 'OPT4'];
const P_ROT: readonly OpticPane[] = ['HUD', 'BOTTOM_CAM'];
const P_ROT_RCN: readonly OpticPane[] = ['HUD', 'SENSOR_BALL'];
const P_ROT_LIFT: readonly OpticPane[] = ['HUD'];
const P_FTR: readonly OpticPane[] = ['HUD', 'SIDE_CAM'];
const P_JET: readonly OpticPane[] = ['HUD', 'SIDE_CAM', 'BOMB_CAM'];
const P_ATK: readonly OpticPane[] = ['HUD', 'BOMB_CAM'];
const P_LIFT: readonly OpticPane[] = ['HUD', 'SIDE_CAM'];
const NO_PANES: readonly OpticPane[] = [];
const M = (optic: OpticCapability, veil: number, panes: readonly OpticPane[], tons: number): VehicleMeta =>
  ({ rig: { opticCapability: optic, veilRadiusScale: veil, opticPanes: optic === 'NONE' ? NO_PANES : panes }, towWeightClassTons: tons });
const T = 'NVG_THERMAL', N = 'NVG_ONLY', O = 'NONE';

/** Every vehicle key → sensor rig and tow weight class (same keys as VehicleRegistry). */
export const VehicleMetaRegistry: Record<string, VehicleMeta> = {
  // Pampalona
  pim1a2: M(T, 1.3, P_MBT, 62), pim1a2sep3: M(T, 1.3, P_MBT, 67), pim2a4: M(T, 1.2, P_IFV, 34), aicv30: M(T, 1.2, P_IFV, 30),
  pim1126: M(T, 1.2, P_APC, 19), pim1127: M(T, 1.1, P_RCN, 18), pim1301: M(O, 1, P_CAB, 3), vampa4: M(O, 1.1, P_CAB, 12),
  atvampa4: M(O, 1.1, P_CAB, 13), cstvampa4: M(O, 1.1, P_CAB, 13), pim1087: M(N, 1.1, P_CAB, 22), pim202: M(N, 1, P_CAB, 7),
  mrt53: M(N, 1.1, P_CAB, 18), hurricane: M(N, 1.2, P_CAB, 25), pimshoraa: M(T, 1.2, P_AA, 20), vengeance: M(T, 1.2, P_AA, 22),
  pim270: M(N, 1.2, P_ART, 25), pim270a2: M(N, 1.2, P_ART, 26), pim1150: M(N, 1.3, P_CAB, 60), pim997: M(O, 1, P_CAB, 4),
  pim142: M(N, 1.1, P_ART, 16), pim109a7: M(T, 1.3, P_ART, 39), pha64: M(T, 1.4, P_ROT, 10), phu72: M(N, 1.3, P_ROT_LIFT, 4),
  pht53k: M(N, 1.7, P_ROT_LIFT, 33), phut60: M(N, 1.4, P_ROT_LIFT, 10), pha1z: M(T, 1.4, P_ROT, 8), pharec6: M(T, 1.3, P_ROT_RCN, 4),
  pan10: M(T, 1.6, P_ATK, 23), fp35: M(T, 1.6, P_JET, 22), fp22: M(T, 1.6, P_FTR, 30), fp16: M(T, 1.5, P_JET, 14),
  pan1k: M(T, 1.5, P_ATK, 6), pan27j: M(N, 1.8, P_LIFT, 32),
  // Torsa
  mbt: M(T, 1.3, P_MBT, 46), ht: M(T, 1.3, P_MBT, 46), ifv2: M(T, 1.2, P_IFV, 25), ifv: M(T, 1.2, P_IFV, 14),
  apc: M(T, 1.2, P_APC, 22), brdm: M(T, 1.1, P_RCN, 7), uaz: M(O, 1, P_CAB, 2), truck: M(O, 1.1, P_CAB, 15),
  atcst: M(O, 1.1, P_CAB, 15), supply: M(O, 1.1, P_CAB, 15), ost: M(N, 1.1, P_CAB, 20), tigr: M(N, 1, P_CAB, 7),
  radar: M(N, 1.1, P_CAB, 20), tel: M(N, 1.2, P_CAB, 40), spaag: M(T, 1.2, P_AA, 21), sam: M(T, 1.2, P_AA, 30),
  grad: M(N, 1.1, P_ART, 14), mlrs: M(N, 1.2, P_ART, 20), cev: M(N, 1.3, P_CAB, 45), linza: M(N, 1.1, P_CAB, 14),
  smerch: M(N, 1.2, P_ART, 43), howitzer: M(T, 1.3, P_ART, 42), attackheli: M(T, 1.4, P_ROT, 10), reconheli: M(N, 1.3, P_ROT_RCN, 3),
  heavyheli: M(N, 1.8, P_ROT_LIFT, 56), transportheli: M(N, 1.4, P_ROT_LIFT, 12), gunship: M(T, 1.4, P_ROT, 12), mi8r: M(T, 1.4, P_ROT_RCN, 12),
  strikejet: M(T, 1.6, P_JET, 17), fighter: M(T, 1.6, P_FTR, 34), fighter2: M(T, 1.6, P_FTR, 30), fighter3: M(T, 1.7, P_JET, 46),
  lightattack: M(T, 1.5, P_ATK, 10), transportplane: M(N, 1.8, P_LIFT, 50),
  // outside the parity table
  jeep: M(O, 1, P_CAB, 3), tank: M(T, 1.3, P_MBT, 55), heli: M(T, 1.4, P_ROT, 9), lt: M(T, 1.2, P_RCN, 18),
  hmgturret: M(O, 1, P_CAB, 1), aaturret: M(O, 1, P_CAB, 1), searchlight: M(O, 1, P_CAB, 1), coastgun: M(O, 1, P_CAB, 2),
};

/** Recovery rating (tonnes) of each tow-capable hull: the heaviest single vehicle it is rated to recover. */
export const TowRating: Record<string, number> = { pim1150: 70, cev: 60, vampa4: 22, truck: 22, pim1087: 28, ost: 28, ifv: 20 };

/** Tow weight class of a vehicle def (tonnes; 0 when unknown). */
export function towWeightTons(def: any): number { const m = VehicleMetaRegistry[def.key] || VehicleMetaRegistry[def.type]; return m ? m.towWeightClassTons : 0; }
/** Tow rating of a recovery hull (0 = cannot tow). */
export function towRatingTons(def: any): number { return TowRating[def.key] ?? TowRating[def.type] ?? 0; }
/** Sensor rig of a vehicle def. */
export function sensorRig(def: any): DiegeticSensorRig { return (VehicleMetaRegistry[def.key] || VehicleMetaRegistry[def.type] || VehicleMetaRegistry.jeep).rig; }

// ---------------------------------------------------------------- PMC contracted detachments

/** What a contracted detachment is hired to do (drives its kit and the commander's use of it). */
export type PMCRoleMix = 'HEAVY_ASSAULT' | 'ANTI_ARMOR' | 'RECON_SNIPER' | 'AIRBORNE_QRF';
/** How it reaches the fight when the contract is activated. */
export type PMCInsertion = 'PARADROP' | 'FAST_ROPE' | 'MOTORIZED';
/** Contractor kit bits (rendered in the instanced soldier shader, see soldier-model.js KIT_* constants). */
export const PMCKit = { PLATE_CARRIER: 1, BALL_CAP: 2, BOONIE: 4, HIGH_CUT: 8, ROLLED_SLEEVES: 16, CHEST_RIG: 32 } as const;

export interface PMCManifest {
  id: string;
  /** User-authored display name (edit freely; also the HQ compromise alert's name). */
  displayName: string;
  /** Radio callsign stem. */
  callsign: string;
  alignedFactions: readonly string[];
  roleMix: PMCRoleMix;
  insertion: PMCInsertion;
  /** PMCKit bits. */
  contractorKitBits: number;
  /** Doctrine bias of the veterans: [aggression, caution, accuracy bonus, morale floor]. */
  veteranDoctrineWeights: readonly [number, number, number, number];
}

const K = PMCKit;
/** Two contracted detachments per faction (25 contractors each at 250v250, 50 at MM2 500v500). Names are user-authored placeholders. */
export const PMCRegistry: Record<string, PMCManifest> = {
  halberd: { id: 'halberd', displayName: 'Halberd Risk Group', callsign: 'HALBERD', alignedFactions: ['pampalona'], roleMix: 'HEAVY_ASSAULT', insertion: 'MOTORIZED',
    contractorKitBits: K.PLATE_CARRIER | K.HIGH_CUT | K.ROLLED_SLEEVES, veteranDoctrineWeights: [0.8, 0.3, 0.12, 0.5] },
  kestrel: { id: 'kestrel', displayName: 'Kestrel Aviation Services', callsign: 'KESTREL', alignedFactions: ['pampalona'], roleMix: 'AIRBORNE_QRF', insertion: 'PARADROP',
    contractorKitBits: K.CHEST_RIG | K.BALL_CAP, veteranDoctrineWeights: [0.6, 0.5, 0.1, 0.45] },
  kremen: { id: 'kremen', displayName: 'Kremen Security Contract', callsign: 'KREMEN', alignedFactions: ['torsa'], roleMix: 'ANTI_ARMOR', insertion: 'MOTORIZED',
    contractorKitBits: K.PLATE_CARRIER | K.BOONIE, veteranDoctrineWeights: [0.7, 0.4, 0.1, 0.5] },
  buran: { id: 'buran', displayName: 'Buran Expeditionary Detachment', callsign: 'BURAN', alignedFactions: ['torsa'], roleMix: 'RECON_SNIPER', insertion: 'FAST_ROPE',
    contractorKitBits: K.CHEST_RIG | K.HIGH_CUT | K.ROLLED_SLEEVES, veteranDoctrineWeights: [0.5, 0.6, 0.15, 0.45] },
};
/** Contractors per detachment by match scale. */
export const PMC_SIZE_M1 = 25, PMC_SIZE_MM2 = 50;

// ---------------------------------------------------------------- MM3 schema slots (data only, quarantined)

/** Status of a slot: reserved for a later milestone, never instantiated in M1. */
export type SlotStatus = 'RESERVED_M3' | 'RESERVED_MM2';
export interface ExclusiveSlot { key: string; name: string; faction: string; status: SlotStatus }
/** The four faction exclusives (M3): schema slots only, no defs, models or spawns. */
export const EXCLUSIVE_SLOTS: readonly ExclusiveSlot[] = [
  { key: 'tsfv', name: 'TSFV [BMP-T Terminator II]', faction: 'torsa', status: 'RESERVED_M3' },
  { key: 'tos1', name: 'TOS-1', faction: 'torsa', status: 'RESERVED_M3' },
  { key: 'ac27j', name: 'AC-27J', faction: 'pampalona', status: 'RESERVED_M3' },
  { key: 'mv22', name: 'MV-22 Osprey', faction: 'pampalona', status: 'RESERVED_M3' },
];
/** Naval roster size per faction (M3); every slot is empty in M1. */
export const NAVAL_SLOTS = 10;
/** Factions beyond the two active ones (MM2 closed test / MM3): names only. */
export const FACTION_SLOTS: readonly { id: string; name: string; status: SlotStatus }[] = [
  { id: 'maiandros', name: 'Maiandros', status: 'RESERVED_MM2' },
  { id: 'maiandrian_demo_group', name: 'Maiandrian Demo Group', status: 'RESERVED_MM2' },
];
