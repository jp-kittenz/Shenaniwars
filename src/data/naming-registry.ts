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
};

/** Keys kept in the code but outside the MM1 rosters: placeholders, the legacy Sprut-SD, and static emplacements. */
export const NON_ROSTER = ['jeep', 'tank', 'heli', 'lt', 'hmgturret', 'aaturret', 'searchlight'];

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
};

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
