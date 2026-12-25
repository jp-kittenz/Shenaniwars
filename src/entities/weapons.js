/**
 * Weapon definitions and per-holder weapon state.
 *
 * Damage against vehicles is scaled by the target's armour class:
 *   soft  — trucks, light cars       light — APCs, IFVs, light tanks, SPAAG, howitzer
 *   heavy — main battle tanks        heli / jet — aircraft
 */

import { settle } from '../core/shape.ts';
import { ARSENAL, CATS, ALIAS } from '../weapons/arsenal-data.js';

/** @typedef {'soft'|'light'|'heavy'|'heli'|'jet'} ArmorClass */

/**
 * @typedef {Object} WeaponDef
 * @property {string} id
 * @property {string} name
 * @property {'hitscan'|'projectile'} type
 * @property {'rifle'|'launcher'|'vehicle'} slot
 * @property {number} damage
 * @property {number} rpm
 * @property {number} mag       rounds per magazine (Infinity = belt fed)
 * @property {number} reserve   spare rounds carried (Infinity = unlimited)
 * @property {number} reload    seconds (tactical reload)
 * @property {number} [reloadEmpty] seconds when reloading from an empty magazine
 * @property {number} spread    radians of random cone
 * @property {number} range
 * @property {boolean} auto
 * @property {string} sound
 * @property {number} headMul
 * @property {Record<ArmorClass, number>} vsVehicle
 * @property {number} [radius]  blast radius (projectiles)
 * @property {number} [splash]  small blast radius for explosive hitscan rounds
 * @property {number} [speed]   muzzle velocity (projectiles)
 * @property {number} [gravity] projectile drop (m/s²)
 * @property {number} [life]    projectile lifetime (s)
 * @property {'air'|'guided'} [homing]  'air' locks aircraft, 'guided' follows the launcher's aim line
 * @property {number} [turn]    homing turn rate (rad/s)
 * @property {number} [lockRange]
 * @property {boolean} [artillery] aim with a ballistic solution instead of line of sight
 * @property {boolean} [drop]   released with the carrier's velocity (bombs)
 * @property {boolean} [trail]  smoke trail behind the projectile
 * @property {boolean} [vls]    vertical launch from an erector (see tel-launch.js)
 * @property {number} [size]    projectile visual scale
 * @property {number} [zoom]    vertical FOV when aiming down sights
 * @property {number} [recoil]  view kick per shot (first person)
 */

const V = (soft, light, heavy, heli, jet) => ({ soft, light, heavy, heli, jet });

/** @type {Record<string, WeaponDef>} */
export const WEAPONS = {
  // --- Pampalona (placeholder kit, unchanged in behaviour) --------------------------
  rifle: {
    id: 'rifle', name: 'CARBINE', type: 'hitscan', slot: 'rifle', damage: 27, rpm: 620, mag: 30, reserve: 180,
    reload: 2.1, reloadEmpty: 2.6, spread: 0.011, range: 300, auto: true, sound: 'shot', headMul: 2.2,
    vsVehicle: V(1, 0.08, 0, 0.6, 0.4), zoom: 48, recoil: 0.0065,
  },
  launcher: {
    id: 'launcher', name: 'LAUNCHER', type: 'projectile', slot: 'launcher', damage: 560, rpm: 40, mag: 1, reserve: 5,
    reload: 3.2, spread: 0.004, range: 400, auto: false, sound: 'rocket', radius: 7, speed: 75, gravity: 4, headMul: 1,
    vsVehicle: V(1.2, 1, 0.6, 1.5, 1.2), trail: true, zoom: 55, recoil: 0.03,
  },
  // --- Torsa ----------------------------------------------------------------------------
  ak47: {
    id: 'ak47', name: 'AK-47', type: 'hitscan', slot: 'rifle', damage: 34, rpm: 600, mag: 30, reserve: 150,
    reload: 2.5, reloadEmpty: 3.1, spread: 0.014, range: 320, auto: true, sound: 'shotAK', headMul: 2.2,
    vsVehicle: V(1.1, 0.1, 0, 0.6, 0.45), zoom: 52, recoil: 0.0095,
  },
  ak12: {
    id: 'ak12', name: 'AK-12', type: 'hitscan', slot: 'rifle', damage: 28, rpm: 700, mag: 30, reserve: 180,
    reload: 2.3, reloadEmpty: 2.9, spread: 0.009, range: 340, auto: true, sound: 'shot', headMul: 2.2,
    vsVehicle: V(1, 0.08, 0, 0.55, 0.4), zoom: 40, recoil: 0.0068,
  },
  // --- Role weapons (Milestone 3; both factions) ------------------------------------------
  svd: {
    id: 'svd', name: 'SVD MARKSMAN RIFLE', type: 'hitscan', slot: 'rifle', damage: 78, rpm: 45, mag: 10, reserve: 60,
    reload: 2.6, reloadEmpty: 3.1, spread: 0.0009, range: 650, auto: false, sound: 'shot', headMul: 2.6,
    vsVehicle: V(1, 0.1, 0, 0.6, 0.4), zoom: 18, recoil: 0.014,
  },
  sv98: {
    id: 'sv98', name: 'SV-98 SNIPER RIFLE', type: 'hitscan', slot: 'rifle', damage: 118, rpm: 34, mag: 10, reserve: 50,
    reload: 3.0, reloadEmpty: 3.6, spread: 0.0004, range: 900, auto: false, sound: 'shot', headMul: 3,
    vsVehicle: V(1.1, 0.12, 0, 0.65, 0.45), zoom: 10, recoil: 0.018,
  },
  rpk16: {
    id: 'rpk16', name: 'RPK-16 LMG', type: 'hitscan', slot: 'rifle', damage: 27, rpm: 680, mag: 95, reserve: 380,
    reload: 4.2, reloadEmpty: 4.8, spread: 0.012, range: 360, auto: true, sound: 'shot', headMul: 2,
    vsVehicle: V(1.1, 0.1, 0, 0.6, 0.4), zoom: 44, recoil: 0.0058,
  },
  saiga12: {
    id: 'saiga12', name: 'SAIGA-12 BREACHING SHOTGUN', type: 'hitscan', slot: 'rifle', damage: 62, rpm: 240, mag: 10, reserve: 50,
    reload: 2.8, reloadEmpty: 3.3, spread: 0.032, range: 55, auto: false, sound: 'shot', headMul: 1.5,
    vsVehicle: V(0.6, 0.02, 0, 0.3, 0.2), zoom: 60, recoil: 0.016,
  },
  vss: {
    id: 'vss', name: 'SUPPRESSED CARBINE', type: 'hitscan', slot: 'rifle', damage: 31, rpm: 720, mag: 30, reserve: 240,
    reload: 2.0, reloadEmpty: 2.5, spread: 0.007, range: 360, auto: true, sound: 'shot', headMul: 2.4, quiet: 0.28,
    vsVehicle: V(1, 0.08, 0, 0.55, 0.4), zoom: 36, recoil: 0.0055,
  },
  pdw: {
    id: 'pdw', name: 'FOLDING-STOCK PDW', type: 'hitscan', slot: 'rifle', damage: 23, rpm: 820, mag: 30, reserve: 150,
    reload: 1.9, reloadEmpty: 2.3, spread: 0.014, range: 180, auto: true, sound: 'shot', headMul: 2,
    vsVehicle: V(0.9, 0.05, 0, 0.5, 0.3), zoom: 52, recoil: 0.006,
  },
  mortar82: {
    id: 'mortar82', name: '82MM MORTAR', type: 'projectile', slot: 'launcher', damage: 420, rpm: 14, mag: 1, reserve: 18,
    reload: 0, spread: 0.022, range: 620, auto: false, sound: 'cannon', radius: 9, speed: 88, gravity: 14, life: 25,
    artillery: true, headMul: 1, vsVehicle: V(1.3, 0.8, 0.35, 1, 1), size: 0.9, dangerClose: 45,
  },
  rpg7: {
    id: 'rpg7', name: 'RPG-7', type: 'projectile', slot: 'launcher', damage: 620, rpm: 30, mag: 1, reserve: 4,
    reload: 3.4, spread: 0.006, range: 420, auto: false, sound: 'rocket', radius: 6.5, speed: 115, gravity: 3.5,
    headMul: 1, vsVehicle: V(1.2, 1, 0.6, 1.4, 1.2), trail: true, zoom: 50, recoil: 0.035,
  },
  // --- Vehicle armament -----------------------------------------------------------------
  mountedMG: {
    id: 'mountedMG', name: 'MOUNTED MG', type: 'hitscan', slot: 'vehicle', damage: 30, rpm: 540, mag: Infinity, reserve: 0,
    reload: 0, spread: 0.014, range: 350, auto: true, sound: 'shotHeavy', headMul: 1.8, vsVehicle: V(1.2, 0.15, 0, 0.8, 0.6),
  },
  cannon: {
    id: 'cannon', name: '105MM CANNON', type: 'projectile', slot: 'vehicle', damage: 900, rpm: 17, mag: Infinity, reserve: 0,
    reload: 0, spread: 0.002, range: 600, auto: false, sound: 'cannon', radius: 9, speed: 140, gravity: 6, headMul: 1,
    vsVehicle: V(2, 1.3, 1, 2, 2),
  },
  rockets: {
    id: 'rockets', name: 'ROCKET PODS', type: 'projectile', slot: 'vehicle', damage: 240, rpm: 260, mag: 14, reserve: Infinity,
    reload: 8, spread: 0.012, range: 500, auto: true, sound: 'rocket', radius: 6.5, speed: 110, gravity: 1.5, headMul: 1,
    vsVehicle: V(1.5, 1, 0.45, 1.5, 1.5), trail: true,
  },
  pkt: {
    id: 'pkt', name: 'PKT 7.62', type: 'hitscan', slot: 'vehicle', damage: 30, rpm: 650, mag: 250, reserve: Infinity,
    reload: 5, spread: 0.012, range: 380, auto: true, sound: 'shotHeavy', headMul: 1.8, vsVehicle: V(1.1, 0.1, 0, 0.6, 0.5),
  },
  kord: {
    id: 'kord', name: 'KORD 12.7', type: 'hitscan', slot: 'vehicle', damage: 48, rpm: 600, mag: 150, reserve: Infinity,
    reload: 5, spread: 0.012, range: 450, auto: true, sound: 'shotHeavy', headMul: 1.5, vsVehicle: V(1.4, 0.35, 0.02, 1, 0.9),
  },
  cannon125: {
    id: 'cannon125', name: '125MM 2A46', type: 'projectile', slot: 'vehicle', damage: 950, rpm: 9, mag: Infinity, reserve: 0,
    reload: 0, spread: 0.0015, range: 700, auto: false, sound: 'cannon', radius: 8, speed: 170, gravity: 5, headMul: 1,
    vsVehicle: V(2, 1.3, 1, 2, 2), size: 1.2,
  },
  cannon125hv: {
    id: 'cannon125hv', name: '125MM 2A46M-1', type: 'projectile', slot: 'vehicle', damage: 1150, rpm: 7.5, mag: Infinity,
    reserve: 0, reload: 0, spread: 0.0012, range: 750, auto: false, sound: 'cannon', radius: 8.5, speed: 185, gravity: 5,
    headMul: 1, vsVehicle: V(2, 1.3, 1, 2, 2), size: 1.25,
  },
  ac30: {
    id: 'ac30', name: '30MM 2A42', type: 'hitscan', slot: 'vehicle', damage: 60, rpm: 500, mag: 160, reserve: Infinity,
    reload: 6, spread: 0.006, range: 550, auto: true, sound: 'autocannon', splash: 2.2, headMul: 1,
    vsVehicle: V(1.5, 0.6, 0.06, 1.4, 1.4),
  },
  atgm: {
    id: 'atgm', name: 'KONKURS ATGM', type: 'projectile', slot: 'vehicle', damage: 1100, rpm: 20, mag: 1, reserve: Infinity,
    reload: 9, spread: 0, range: 700, auto: false, sound: 'rocket', radius: 5, speed: 85, gravity: 0, life: 9,
    homing: 'guided', turn: 1.6, headMul: 1, vsVehicle: V(1, 1.1, 0.9, 1, 0), trail: true, size: 1.1,
  },
  rockets80: {
    id: 'rockets80', name: 'S-8 ROCKETS', type: 'projectile', slot: 'vehicle', damage: 260, rpm: 300, mag: 20, reserve: Infinity,
    reload: 10, spread: 0.012, range: 550, auto: true, sound: 'rocket', radius: 6.5, speed: 120, gravity: 1.5, headMul: 1,
    vsVehicle: V(1.5, 1, 0.45, 1.5, 1.5), trail: true,
  },
  vikhr: {
    id: 'vikhr', name: 'VIKHR ATGM', type: 'projectile', slot: 'vehicle', damage: 1100, rpm: 30, mag: 4, reserve: Infinity,
    reload: 14, spread: 0, range: 800, auto: false, sound: 'rocket', radius: 5, speed: 110, gravity: 0, life: 9,
    homing: 'guided', turn: 1.8, headMul: 1, vsVehicle: V(1, 1.1, 0.9, 1, 0), trail: true, size: 1.1,
  },
  gsh30: {
    id: 'gsh30', name: '30MM CANNON', type: 'hitscan', slot: 'vehicle', damage: 70, rpm: 900, mag: 250, reserve: Infinity,
    reload: 8, spread: 0.008, range: 650, auto: true, sound: 'autocannon', splash: 2.4, headMul: 1,
    vsVehicle: V(1.5, 0.7, 0.12, 1.5, 1.5),
  },
  bomb500: {
    id: 'bomb500', name: 'FAB-500 BOMBS', type: 'projectile', slot: 'vehicle', damage: 1800, rpm: 120, mag: 4, reserve: Infinity,
    reload: 25, spread: 0, range: 900, auto: false, sound: 'release', radius: 16, speed: 0, gravity: 9.81, life: 20,
    drop: true, headMul: 1, vsVehicle: V(1.5, 1.2, 1, 1, 1), size: 1.8,
  },
  aam: {
    id: 'aam', name: 'R-73 AAM', type: 'projectile', slot: 'vehicle', damage: 900, rpm: 60, mag: 4, reserve: Infinity,
    reload: 18, spread: 0, range: 900, auto: false, sound: 'missile', radius: 7, speed: 170, gravity: 0, life: 12,
    homing: 'air', seeker: 'ir', burn: 2.8, vmax: 560, maxG: 40, turn: 2.6, lockRange: 800, headMul: 1, vsVehicle: V(0, 0, 0, 1.3, 1.4), trail: true, size: 1.2,
  },
  sam: {
    id: 'sam', name: '57E6 SAM', type: 'projectile', slot: 'vehicle', damage: 1100, rpm: 40, mag: 12, reserve: Infinity,
    reload: 30, spread: 0, range: 1000, auto: false, sound: 'missile', radius: 8, speed: 190, gravity: 0, life: 12,
    homing: 'air', seeker: 'radar', burn: 3.6, vmax: 620, maxG: 30, turn: 2.2, lockRange: 950, headMul: 1, vsVehicle: V(0, 0, 0, 1.2, 1.3), trail: true, size: 1.4,
  },  // Fixed base air-defence missile: two hits to bring down a jet or a helicopter.
  basesam: {
    id: 'basesam', name: 'BASE SAM', type: 'projectile', slot: 'vehicle', damage: 520, rpm: 40, mag: 12, reserve: Infinity,
    reload: 30, spread: 0, range: 1000, auto: false, sound: 'missile', radius: 8, speed: 190, gravity: 0, life: 12,
    homing: 'air', seeker: 'radar', burn: 3.6, vmax: 620, maxG: 30, turn: 2.2, lockRange: 950, headMul: 1, vsVehicle: V(0, 0, 0, 1.2, 1.3), trail: true, size: 1.4,
  },
  // Anti-radiation missile (SEAD): homes on an emitting SAM radar from outside its envelope; a radar that goes dark
  // leaves it flying at the last emission point (a crew that shuts down and moves off is missed).
  arm: {
    id: 'arm', name: 'KH-31P ARM', type: 'projectile', slot: 'vehicle', damage: 1300, rpm: 30, mag: 2, reserve: Infinity,
    reload: 75, spread: 0, range: 1550, auto: false, sound: 'missile', radius: 9, speed: 380, gravity: 0, life: 7,
    homing: 'arm', turn: 1.1, lockRange: 1550, headMul: 1, vsVehicle: V(1.4, 0.9, 0.3, 0.6, 0), trail: true, size: 1.4,
  },
  aa23: {
    id: 'aa23', name: '4× 23MM AZP-23', type: 'hitscan', slot: 'vehicle', damage: 34, rpm: 1500, mag: 500, reserve: Infinity,
    reload: 9, spread: 0.012, range: 600, airRange: 3500, mv: 970, auto: true, sound: 'autocannon', splash: 1.6, headMul: 1,
    vsVehicle: V(1.2, 0.3, 0.02, 1.5, 1.8),
  },
  aa30: {
    id: 'aa30', name: '2× 30MM 2A38', type: 'hitscan', slot: 'vehicle', damage: 42, rpm: 1200, mag: 350, reserve: Infinity,
    reload: 9, spread: 0.01, range: 650, airRange: 3500, mv: 960, auto: true, sound: 'autocannon', splash: 2, headMul: 1,
    vsVehicle: V(1.3, 0.35, 0.03, 1.5, 1.8),
  },
  mlrs: {
    id: 'mlrs', name: '300MM ROCKETS', type: 'projectile', slot: 'vehicle', damage: 650, rpm: 150, mag: 12, reserve: Infinity,
    // Uragan-1M 300 mm warheads: 22 m lethal fragmentation radius (blast suppression reaches ~70 m), extra
    // structural damage (structureMul), craters; fire missions keep an 85 m friendly safety buffer.
    reload: 28, spread: 0.02, range: 950, auto: true, sound: 'rocket', radius: 22, speed: 115, gravity: 14, life: 25,
    artillery: true, headMul: 1, vsVehicle: V(1.5, 1, 0.6, 1, 1), trail: true, size: 1.9, structureMul: 1.8, crater: 3.6, dangerClose: 85,
  },
  grad: {
    id: 'grad', name: '122MM GRAD ROCKETS', type: 'projectile', slot: 'vehicle', damage: 420, rpm: 120, mag: 40, reserve: Infinity,
    // BM-21: forty light rockets rippled fast (rapid salvo), quick reload, smaller warheads than the 300 mm.
    reload: 18, spread: 0.028, range: 1100, auto: true, sound: 'rocket', radius: 15, speed: 125, gravity: 14, life: 25,
    artillery: true, headMul: 1, vsVehicle: V(1.4, 0.9, 0.5, 1, 1), trail: true, size: 1.3, structureMul: 1.3, crater: 2.4, dangerClose: 70,
  },
  smerch: {
    id: 'smerch', name: '300MM SMERCH ROCKETS', type: 'projectile', slot: 'vehicle', damage: 820, rpm: 60, mag: 12, reserve: Infinity,
    // BM-30: long-range heavy barrage; slow to reload, the widest beaten zone of any rocket.
    reload: 40, spread: 0.018, range: 1600, auto: true, sound: 'rocket', radius: 26, speed: 160, gravity: 14, life: 30,
    artillery: true, headMul: 1, vsVehicle: V(1.6, 1.1, 0.7, 1, 1), trail: true, size: 2.1, structureMul: 2, crater: 4.2, dangerClose: 110,
  },
  tbm: {
    id: 'tbm', name: 'THEATRE BALLISTIC MISSILE', type: 'projectile', slot: 'vehicle', damage: 3800, rpm: 20, mag: 2, reserve: Infinity,
    // Strategic strike: two missiles, a long reload, a huge warhead (structures and armour alike).
    reload: 150, spread: 0.004, range: 2200, auto: false, sound: 'rocket', radius: 38, speed: 150, gravity: 9.81, life: 45,
    artillery: true, vls: true, headMul: 1, vsVehicle: V(2, 1.6, 1.2, 1, 1), trail: true, size: 3.2, structureMul: 3, crater: 6, dangerClose: 160,
  },
  lamp: {
    id: 'lamp', name: 'SEARCHLIGHT', type: 'light', slot: 'vehicle', damage: 0, rpm: 60, mag: Infinity, reserve: 0,
    reload: 0, spread: 0, range: 320, auto: false, sound: '', headMul: 1, vsVehicle: V(0, 0, 0, 0, 0),
  },
  howitzer: {
    id: 'howitzer', name: '152MM 2A64', type: 'projectile', slot: 'vehicle', damage: 1300, rpm: 8, mag: Infinity, reserve: 0,
    reload: 0, spread: 0.004, range: 1000, auto: false, sound: 'cannon', radius: 13, speed: 120, gravity: 14, life: 25,
    artillery: true, headMul: 1, vsVehicle: V(1.5, 1.2, 0.9, 1, 1), size: 1.4,
  },
};

/**
 * Pampalona's own weapons (roster part 1). Each is derived from the closest existing weapon, so it keeps that
 * weapon's handling, ammunition class and AI behaviour, then renamed and re-tuned. `base` names the parent.
 */
const derive = (base, id, name, o = {}) => { WEAPONS[id] = { ...WEAPONS[base], ...o, id, name, base }; };
derive('cannon125', 'm256', '120MM M256', { damage: 980, rpm: 10, speed: 180, spread: 0.0013 });
derive('cannon125hv', 'm256a4', '120MM M256 (M829A4)', { damage: 1180, rpm: 9.5, speed: 190, spread: 0.0011 });
derive('pkt', 'm240', 'M240 7.62');
derive('kord', 'm2hb', 'M2HB 12.7', { rpm: 550 });
derive('ac30', 'm242', '25MM M242 BUSHMASTER', { damage: 52, rpm: 200, mag: 300, splash: 1.8, range: 560 });
derive('ac30', 'mk44', '30MM MK44 BUSHMASTER II', { damage: 62, rpm: 200, mag: 200 });
derive('atgm', 'tow', 'TOW-2B ATGM', { damage: 1150, range: 750, speed: 90 });
derive('vikhr', 'hellfire', 'AGM-114L HELLFIRE', { mag: 2, reload: 16, range: 850 });
derive('arm', 'agm88', 'AGM-88 HARM', {});
derive('aa30', 'xm914', '30MM XM914', { damage: 60, rpm: 600, mag: 200, spread: 0.008 });
derive('sam', 'stinger', 'FIM-92 STINGER', { damage: 760, mag: 4, reload: 22, range: 800, lockRange: 780, speed: 180, radius: 6, size: 1.0, seeker: 'ir', burn: 2.5, vmax: 540, maxG: 28 });
derive('stinger', 'stinger8', 'FIM-92 STINGER (8)', { mag: 8, reload: 30 });
derive('mlrs', 'm26', '227MM M26 ROCKETS', { damage: 600, mag: 12, rpm: 140, range: 1000, radius: 19 });
derive('smerch', 'gmlrs', '227MM GMLRS', { damage: 720, mag: 12, rpm: 70, range: 1600, radius: 17, spread: 0.006 });
derive('tbm', 'hurricane', 'HURRICANE MISSILE', { mag: 2, damage: 3600, radius: 36, speed: 160 });
// Pampalona roster part 2 (artillery and aircraft)
derive('smerch', 'gmlrs6', '227MM GMLRS (6-POD)', { damage: 720, mag: 6, rpm: 60, reload: 26, range: 1600, radius: 17, spread: 0.006 });
derive('howitzer', 'm284', '155MM M284', { damage: 1250, rpm: 6, range: 1100, spread: 0.0035 });
derive('gsh30', 'm230', '30MM M230 CHAIN GUN', { damage: 64, rpm: 625, mag: 300, spread: 0.009 });
derive('gsh30', 'm197', '20MM M197 GATLING', { damage: 50, rpm: 750, mag: 300, splash: 1.8, spread: 0.01 });
derive('gsh30', 'gau8', '30MM GAU-8 AVENGER', { damage: 92, rpm: 1800, mag: 400, reload: 10, splash: 2.8, spread: 0.007, vsVehicle: { soft: 1.6, light: 0.9, heavy: 0.22, heli: 1.5, jet: 1.5 } });
derive('gsh30', 'gau22', '25MM GAU-22/A', { damage: 58, rpm: 1500, mag: 180, splash: 2.0, spread: 0.006 });
derive('gsh30', 'm61', '20MM M61A2 VULCAN', { damage: 48, rpm: 1800, mag: 480, splash: 1.6, spread: 0.007 });
derive('pkt', 'm134', '7.62MM M134 MINIGUN', { damage: 26, rpm: 2000, mag: 1500, spread: 0.014 });
derive('kord', 'gau21', '12.7MM GAU-21', { rpm: 1000, mag: 300 });
derive('kord', 'gau19', '12.7MM GAU-19/B POD', { rpm: 1300, mag: 600, spread: 0.01 });
derive('rockets80', 'hydra70', 'HYDRA 70 ROCKETS', { damage: 250, mag: 19, reload: 10 });
derive('rockets80', 'hydra7', 'HYDRA 70 (7-TUBE)', { damage: 250, mag: 14, reload: 9 });
derive('rockets80', 'apkws', 'APKWS LASER ROCKETS', { damage: 300, mag: 14, spread: 0.004, reload: 10 });
derive('bomb500', 'mk82', 'MK 82 BOMBS', { damage: 1250, radius: 12, mag: 4, reload: 22 });
derive('bomb500', 'gbu32', 'GBU-32 JDAM', { damage: 1700, radius: 15, mag: 2, reload: 25 });
derive('aam', 'aim120', 'AIM-120 AMRAAM', { damage: 950, range: 1000, lockRange: 950, speed: 190, seeker: 'radar', burn: 4.2, vmax: 640, maxG: 32 });
derive('aam', 'aim9', 'AIM-9X SIDEWINDER', { damage: 880, turn: 3.2, range: 850, burn: 2.6, maxG: 45 });
// Naval weapons (src/naval/naval-weapons.js): ship guns (gun-artillery shells), CIWS, area / point-defence SAMs and
// sea-skimming anti-ship missiles (homing 'ship': radar seeker, spoofed by chaff unless the launcher has ECCM).
derive('howitzer', 'navgun127', '127MM NAVAL GUN', { damage: 950, radius: 11, speed: 165, gravity: 14, range: 1900, rpm: 16, spread: 0.009, life: 30, dangerClose: 60 });
derive('navgun127', 'navgun130x2', '130MM TWIN NAVAL GUN', { damage: 980, rpm: 30 });
derive('navgun127', 'navgun100', '100MM NAVAL GUN', { damage: 650, radius: 9, speed: 152, range: 1600, rpm: 20 });
derive('navgun127', 'navgun76', '76MM NAVAL GUN', { damage: 480, radius: 8, speed: 140, range: 1400, rpm: 40, size: 1.1 });
derive('navgun127', 'navgun57', '57MM NAVAL GUN', { damage: 300, radius: 6, speed: 125, range: 1100, rpm: 70, size: 0.9 });
derive('aa30', 'navciws', '20MM CIWS', { damage: 36, rpm: 3000, mag: Infinity, range: 700, airRange: 1800, spread: 0.006, splash: 1.2 });
derive('sam', 'navsam', 'NAVAL SAM', { damage: 1000, range: 1600, lockRange: 1500, life: 14, mag: Infinity, reload: 0 });
derive('sam', 'navpdm', 'POINT-DEFENCE MISSILE', { homing: 'pd', damage: 300, radius: 6, speed: 260, turn: 4.5, life: 7, range: 1100, mag: Infinity, reload: 0, size: 0.9 });
derive('atgm', 'navashm', 'ANTI-SHIP MISSILE', { homing: 'ship', damage: 2200, radius: 14, speed: 230, turn: 0.9, life: 16, range: 3200, mag: Infinity, reload: 0, size: 2.2, sound: 'missile', vsVehicle: V(2, 1.6, 1.2, 1, 1) });
derive('atgm', 'navlacm', 'LAND-ATTACK CRUISE MISSILE', { homing: 'lacm', damage: 1400, radius: 18, speed: 210, turn: 0.7, life: 24, range: 4200, mag: Infinity, reload: 0, size: 2.0, sound: 'missile', vsVehicle: V(2.4, 1.8, 1.4, 1.2, 1) });
derive('kord', 'navhmg', '12.7MM DECK MG', { mag: Infinity });
// Coastal battery gun (src/naval/coastal.js): a long 152 mm piece in a concrete casemate, reaching across the sea lanes.
derive('navgun127', 'coastgun', '152MM COASTAL GUN', { damage: 1300, radius: 13, speed: 200, range: 2800, rpm: 8, mag: Infinity, size: 1.3, dangerClose: 80 });


// --- Infantry arsenal (src/weapons/arsenal-data.js): every primary, secondary and heavy-utility item -----------------
for (const id in ARSENAL) {
  const a = ARSENAL[id], cat = CATS[a.cat], proj = a.cat === 'launcher' || a.net;
  /** @type {any} */
  const d = {
    id, name: a.name, cat: a.cat, lslot: cat.slot, type: a.tool ? 'tool' : proj ? 'projectile' : 'hitscan',
    slot: a.cat === 'launcher' ? 'launcher' : a.tool || a.net ? 'tool' : 'rifle',
    damage: a.dmg || 0, rpm: a.rpm || 60, mag: a.mag || 1, reserve: (a.mag || 1) * (a.mags ?? 0), reload: a.rl || 1,
    reloadEmpty: a.rle, spread: a.sp ?? 0.01, range: a.rng || 100, auto: !!a.auto, burst: a.burst || 0,
    sound: proj ? (a.net ? 'reload' : 'rocket') : a.quiet ? 'shot' : a.cat === 'sniper' && a.kg > 8 ? 'shotHeavy' : 'shot',
    headMul: proj ? 1 : a.cat === 'sniper' ? 2.8 : a.cat === 'shotgun' ? 1.5 : 2.2,
    vsVehicle: a.vs ? V(a.vs[0], a.vs[1], a.vs[2], a.vs[3], a.vs[4]) : proj && !a.net ? V(1.2, 1, 0.6, 1.4, 1.2) : a.net ? V(0, 0, 0, 0, 0) : V(1, 0.08, 0, 0.6, 0.4),
    zoom: a.zoom || 50, recoil: 0, kg: a.kg || 3, att: a.att || {}, bipod: !!a.bipod,
  };
  if (a.quiet) d.quiet = a.quiet;
  if (a.pump) d.pump = 1;
  if (a.bolt) d.bolt = 1;
  if (proj) { d.radius = a.radius || 0; d.speed = a.speed; d.gravity = a.grav ?? 3.5; d.trail = !a.net; if (a.life) d.life = a.life; }
  if (a.net) d.net = 1;
  if (a.homing) { d.homing = a.homing; d.turn = 1.4; d.lockRange = a.rng; d.topAttack = 1; }
  if (a.disposable) d.disposable = 1;
  if (a.decoy) d.decoy = 1;
  if (a.tool) d.tool = a.tool;
  // view kick per shot: recoil momentum against the weapon's mass (the old 0.0065 for a 5.56 carbine)
  const p = a.bg ? a.bg * 1e-3 * a.mv * 1.6 : proj ? 2 : 0;
  d.recoil = proj ? 0.03 : Math.min(0.05, 0.0065 * (p / 5.8) * Math.sqrt(3.4 / Math.max(0.7, a.kg)));
  WEAPONS[id] = d;
}
// Pampalona's placeholder ids are now its SM4E1 and M3A1 (the stats, names and models of those).
for (const [old, now] of Object.entries(ALIAS)) WEAPONS[old] = { ...WEAPONS[now], id: old };

/**
 * Launch pitch that lands a projectile `dx` metres away horizontally and `dy`
 * metres higher. Returns NaN when the target is out of range.
 * @param {boolean} high  lob over obstacles instead of the flat trajectory
 */
export function ballisticPitch(dx, dy, speed, gravity, high = false) {
  if (gravity <= 0) return Math.atan2(dy, dx);
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * dx * dx + 2 * dy * v2);
  if (disc < 0) return NaN;
  const root = Math.sqrt(disc);
  return Math.atan((v2 + (high ? root : -root)) / (gravity * dx));
}

/** Mutable per-holder weapon state. */
export class WeaponState {
  /** @param {string} id key into WEAPONS */
  constructor(id) {
    this.id = id;
    this.def = WEAPONS[id];
    if (!this.def) throw new Error(`Unknown weapon "${id}"`);
    this.ammo = this.def.mag;
    this.reserve = this.def.reserve;
    /** Time to the next round (s); below zero by as much as the round is overdue (update). */
    this.cooldown = 0;
    /** Rounds that left at the last pull (combat.js: above 1 for a gun faster than the frames). */
    this.volley = 0;
    this.reloadTimer = 0;
    /** Duration of the reload in progress (drives the animation timeline). */
    this.reloadDuration = 1;
    /** Whether the reload in progress started from an empty magazine. */
    this.reloadEmpty = false;
    /** Index of the next barrel / pod / rail for multi-muzzle mounts. */
    this.shot = 0;
    this.jammed = false;
    /** Reload time multiplier (the grip the hands hold the gun with). */
    this.reloadMul = 1;
    /** Finite stowage (limit): rounds loaded and in reserve when full. @type {number|undefined} */
    this.stockLoaded = undefined;
    /** @type {number|undefined} */
    this.stockReserve = undefined;
    settle(this, ['cooldown', 'reloadTimer', 'reloadDuration', 'stockLoaded', 'ammo']);
  }
  refill() {
    this.ammo = this.stockLoaded ?? this.def.mag;
    this.reserve = this.stockReserve ?? this.def.reserve;
    this.reloadTimer = 0;
  }
  /**
   * Finite stowage (vehicle weapons): `loaded` rounds ready (belt or magazine) and `reserve` stowed; refill() and
   * resupply restore to these instead of the definition's unlimited values.
   */
  limit(loaded, reserve) {
    this.stockLoaded = loaded; this.stockReserve = reserve;
    this.ammo = loaded; this.reserve = reserve;
  }
  /** Capacity the reload logic tops the loaded rounds up to. */
  get magCap() { return this.stockLoaded !== undefined && this.def.mag === Infinity ? this.stockLoaded : this.def.mag; }
  /** 0..1 of the full stock left (1 for unlimited weapons). */
  get stockFrac() {
    if (this.stockLoaded === undefined) return 1;
    const full = this.stockLoaded + this.stockReserve;
    return full > 0 ? Math.max(0, Math.min(1, (this.ammo + this.reserve) / full)) : 1;
  }
  /** Adds `frac` of the full stock back (clamped to capacity). Returns the rounds added. */
  restock(frac) {
    if (this.stockLoaded === undefined) return 0;
    const full = this.stockLoaded + this.stockReserve, have = this.ammo + this.reserve;
    const add = Math.min(full - have, Math.ceil(full * frac));
    if (add <= 0) return 0;
    // Loaded rounds first (a belt-fed gun has no reserve), then the stowed reserve.
    const toLoad = Math.min(add, Math.max(0, this.stockLoaded - this.ammo));
    this.ammo += toLoad; this.reserve += add - toLoad;
    return add;
  }
  get reloading() { return this.reloadTimer > 0; }
  /** 0 → 1 progress of the current reload (0 when not reloading). */
  get reloadProgress() { return this.reloadTimer > 0 ? 1 - this.reloadTimer / this.reloadDuration : 0; }
  /** Milestone 5: a destroyed breech / barrel jams the weapon (vehicle-damage.ts). */
  canFire() { return !this.jammed && this.cooldown <= 0 && this.reloadTimer <= 0 && this.ammo > 0; }
  startReload() {
    if (this.reloadTimer > 0 || this.ammo >= this.def.mag || this.reserve <= 0) return false;
    this.reloadEmpty = this.ammo <= 0;
    this.reloadDuration = ((this.reloadEmpty && this.def.reloadEmpty) || this.def.reload) * this.reloadMul;
    this.reloadTimer = this.reloadDuration;
    return true;
  }
  /** Advances timers; returns true on the frame a reload completes. */
  update(dt) {
    // (due between two frames: how late it is counts toward the round after it, if this one leaves in the coming frame;
    // a gun that is not fired then owes nothing)
    if (this.cooldown > 0) this.cooldown -= dt; else this.cooldown = 0;
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const need = this.def.mag - this.ammo;
        const take = Math.min(need, this.reserve);
        this.ammo += take;
        this.reserve -= take;
        return true;
      }
    } else if (this.ammo <= 0 && this.reserve > 0) this.startReload();
    return false;
  }
  /** Consumes a round and arms the fire-rate timer. */
  consume() {
    this.ammo--;
    this.shot++;
    this.cooldown += 60 / this.def.rpm;
  }
}
