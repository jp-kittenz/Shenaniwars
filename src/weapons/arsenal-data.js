/**
 * Infantry arsenal (pure data, no imports): every primary, secondary and heavy-utility item the two factions field,
 * with the stats the game needs (weapons.js builds the WeaponDefs, ballistics.ts the ammunition, recoil-solver.ts the
 * recoil, weapon-models.js the models from `m`).
 *
 * Fields: name, fac ('P' Pampalona, 'T' Torsa, 'B' both), cat (category below), dmg, rpm, mag, mags (spare magazines),
 * rl / rle (reload / from empty, s), sp (spread, rad), rng (m), auto, burst (rounds per pull), zoom (ADS fov),
 * kg (weapon mass), bg / mv (bullet g, muzzle m/s), quiet (sound radius multiplier), att (attachment rails: vfg / afg),
 * bipod (rest-capable), ammo [kind, p0 mm, kdrag] (kind: 0 ball, 1 AP, 4 HEAT), m (model parameters).
 *
 * Model parameters (weapon-models.js gunModel): t type, rec receiver length, hg handguard length, bar exposed barrel,
 * st stock (col, fix, fold, skel, wood, none, bull, thumb), mg magazine (stanag, ak, ak545, box20, box10, box5, pistol,
 * smg, smgc, p90, helical, tube, drum), sg sight (iron, rds, acog, scope, big), sup suppressor / integral, c body colour,
 * f furniture colour.
 */

/** Categories: slot they fill and how they are held. */
export const CATS = {
  rifle: { slot: 'primary', label: 'RIFLES', hold: 'rifle' },
  sniper: { slot: 'primary', label: 'SNIPERS', hold: 'sniper' },
  dmr: { slot: 'primary', label: 'MARKSMAN RIFLES', hold: 'dmr' },
  smgH: { slot: 'primary', label: 'SMG HEAVY', hold: 'smg' },
  shotgun: { slot: 'primary', label: 'SHOTGUNS', hold: 'shotgun' },
  pistol: { slot: 'secondary', label: 'PISTOLS', hold: 'pistol' },
  smgL: { slot: 'secondary', label: 'SMG LIGHT', hold: 'smg' },
  launcher: { slot: 'heavy', label: 'LAUNCHERS', hold: 'launcher' },
  antidrone: { slot: 'heavy', label: 'ANTI-DRONE', hold: 'tool' },
  misc: { slot: 'heavy', label: 'MISC', hold: 'tool' },
};

const BLK = 0x1e2023, TANP = 0x9a8662, POLY = 0x26282a, PLUM = 0x3a3c3f, OD = 0x4a5232, WOOD = 0x7a4a26, PLUMB = 0x6e3418, FDE = 0x8c7a56;

/** @type {Record<string, any>} */
export const ARSENAL = {
  // ===================================================================== PAMPALONA
  // --- rifles
  sm4e1: { name: 'SM4E1', fac: 'P', cat: 'rifle', dmg: 27, rpm: 800, mag: 30, mags: 6, rl: 2.2, rle: 2.7, sp: 0.0105, rng: 320, auto: true, zoom: 46, kg: 3.0, bg: 4.0, mv: 880, att: { vfg: 1, afg: 1 }, ammo: [0, 6, 0.0013],
    m: { t: 'ar', rec: 0.24, hg: 0.2, bar: 0.1, st: 'col', mg: 'stanag', sg: 'rds', c: BLK, f: BLK } },
  sm16e4: { name: 'SM16E4', fac: 'P', cat: 'rifle', dmg: 28, rpm: 800, mag: 30, mags: 6, rl: 2.3, rle: 2.8, sp: 0.0085, rng: 420, auto: false, burst: 3, zoom: 40, kg: 3.6, bg: 4.0, mv: 948, att: { afg: 1 }, ammo: [0, 7, 0.0012],
    m: { t: 'ar', rec: 0.24, hg: 0.3, bar: 0.17, st: 'fix', mg: 'stanag', sg: 'acog', c: BLK, f: BLK } },
  mk416: { name: 'MK416', fac: 'P', cat: 'rifle', dmg: 28, rpm: 850, mag: 30, mags: 6, rl: 2.2, rle: 2.7, sp: 0.009, rng: 340, auto: true, zoom: 44, kg: 3.5, bg: 4.0, mv: 880, att: { vfg: 1, afg: 1 }, ammo: [0, 6, 0.0013],
    m: { t: 'ar', rec: 0.25, hg: 0.24, bar: 0.08, st: 'col', mg: 'stanag', sg: 'rds', c: 0x2a2b2c, f: FDE } },
  carbanh: { name: 'CARBAN-H', fac: 'P', cat: 'rifle', dmg: 38, rpm: 600, mag: 20, mags: 6, rl: 2.5, rle: 3.0, sp: 0.0095, rng: 450, auto: true, zoom: 40, kg: 3.6, bg: 9.5, mv: 790, att: { vfg: 1, afg: 1 }, ammo: [0, 10, 0.0011],
    m: { t: 'scar', rec: 0.3, hg: 0.18, bar: 0.12, st: 'fold', mg: 'box20', sg: 'acog', c: TANP, f: BLK } },
  // --- snipers
  sm107: { name: 'SM107', fac: 'P', cat: 'sniper', dmg: 165, rpm: 60, mag: 10, mags: 3, rl: 3.4, rle: 3.9, sp: 0.0005, rng: 1200, auto: false, zoom: 8, kg: 12.9, bg: 42, mv: 853, bipod: 1, ammo: [1, 30, 0.0007], vs: [1.6, 0.3, 0.02, 1, 0.8],
    m: { t: '50cal', rec: 0.42, hg: 0.3, bar: 0.38, st: 'fix', mg: 'box10', sg: 'big', c: 0x3a3d33, f: BLK } },
  sm110a1: { name: 'SM110A1', fac: 'P', cat: 'sniper', dmg: 84, rpm: 90, mag: 20, mags: 4, rl: 2.7, rle: 3.2, sp: 0.0006, rng: 900, auto: false, zoom: 11, kg: 4.0, bg: 11.3, mv: 780, bipod: 1, ammo: [0, 11, 0.001],
    m: { t: 'ar', rec: 0.27, hg: 0.3, bar: 0.18, st: 'col', mg: 'box20', sg: 'scope', sup: 1, c: FDE, f: FDE } },
  // --- marksman rifles
  sm110dmr: { name: 'SM110A1 DMR', fac: 'P', cat: 'dmr', dmg: 74, rpm: 130, mag: 20, mags: 5, rl: 2.6, rle: 3.1, sp: 0.0009, rng: 700, auto: false, zoom: 18, kg: 4.1, bg: 11.3, mv: 780, att: { afg: 1 }, bipod: 1, ammo: [0, 10, 0.0011],
    m: { t: 'ar', rec: 0.27, hg: 0.3, bar: 0.14, st: 'col', mg: 'box20', sg: 'scope', c: FDE, f: BLK } },
  sm38sdmr: { name: 'SM38 SDMR', fac: 'P', cat: 'dmr', dmg: 34, rpm: 180, mag: 30, mags: 6, rl: 2.3, rle: 2.8, sp: 0.0012, rng: 560, auto: false, zoom: 22, kg: 3.6, bg: 4.0, mv: 900, att: { vfg: 1, afg: 1 }, ammo: [0, 7, 0.0012],
    m: { t: 'ar', rec: 0.25, hg: 0.3, bar: 0.12, st: 'col', mg: 'stanag', sg: 'scope', c: 0x2a2b2c, f: FDE } },
  carbansmk20: { name: 'CARBAN SMK20', fac: 'P', cat: 'dmr', dmg: 70, rpm: 140, mag: 20, mags: 5, rl: 2.6, rle: 3.1, sp: 0.001, rng: 650, auto: false, zoom: 18, kg: 4.6, bg: 9.5, mv: 830, att: { afg: 1 }, bipod: 1, ammo: [0, 10, 0.0011],
    m: { t: 'scar', rec: 0.3, hg: 0.26, bar: 0.18, st: 'skel', mg: 'box20', sg: 'scope', c: TANP, f: BLK } },
  smk12spr: { name: 'SMK12 SPR', fac: 'P', cat: 'dmr', dmg: 40, rpm: 160, mag: 30, mags: 6, rl: 2.3, rle: 2.8, sp: 0.001, rng: 600, auto: false, zoom: 20, kg: 4.5, bg: 5.0, mv: 870, att: { afg: 1 }, bipod: 1, ammo: [0, 8, 0.0011],
    m: { t: 'ar', rec: 0.25, hg: 0.3, bar: 0.16, st: 'fix', mg: 'stanag', sg: 'scope', sup: 1, c: BLK, f: BLK } },
  // --- heavy SMGs
  pamsmk45: { name: 'PAM SMK45', fac: 'P', cat: 'smgH', dmg: 30, rpm: 600, mag: 25, mags: 6, rl: 2.1, rle: 2.6, sp: 0.013, rng: 150, auto: true, zoom: 52, kg: 2.3, bg: 15, mv: 285, att: { vfg: 1 }, ammo: [0, 3, 0.0024],
    m: { t: 'smg', rec: 0.26, hg: 0.12, bar: 0.04, st: 'fold', mg: 'smg', sg: 'rds', c: POLY, f: POLY } },
  pamsm7a1: { name: 'PAM SM7A1', fac: 'P', cat: 'smgH', dmg: 33, rpm: 750, mag: 25, mags: 6, rl: 2.2, rle: 2.7, sp: 0.012, rng: 200, auto: true, zoom: 50, kg: 3.4, bg: 7.1, mv: 720, att: { vfg: 1, afg: 1 }, ammo: [0, 6, 0.0016],
    m: { t: 'ar', rec: 0.24, hg: 0.14, bar: 0.06, st: 'fold', mg: 'box20', sg: 'rds', c: FDE, f: BLK } },
  pamst90: { name: 'PAM ST90', fac: 'P', cat: 'smgH', dmg: 22, rpm: 900, mag: 50, mags: 4, rl: 2.6, rle: 3.1, sp: 0.012, rng: 170, auto: true, zoom: 52, kg: 2.6, bg: 2.0, mv: 715, ammo: [1, 8, 0.002],
    m: { t: 'p90', rec: 0.5, hg: 0, bar: 0.03, st: 'bull', mg: 'p90', sg: 'rds', c: 0x2d2e30, f: OD } },
  // --- shotguns
  grass590: { name: 'GRASSEMBEN 590A1', fac: 'P', cat: 'shotgun', dmg: 72, rpm: 75, mag: 8, mags: 4, rl: 3.8, rle: 4.3, sp: 0.034, rng: 45, auto: false, pump: 1, zoom: 60, kg: 3.3, bg: 32, mv: 400, ammo: [0, 2, 0.006],
    m: { t: 'pump', rec: 0.24, hg: 0.22, bar: 0.18, st: 'fix', mg: 'tube', sg: 'iron', c: BLK, f: BLK } },
  carb1014: { name: 'CARBRANA M1014', fac: 'P', cat: 'shotgun', dmg: 62, rpm: 240, mag: 7, mags: 4, rl: 3.5, rle: 4.0, sp: 0.032, rng: 50, auto: false, zoom: 60, kg: 3.8, bg: 32, mv: 400, ammo: [0, 2, 0.006],
    m: { t: 'pump', rec: 0.26, hg: 0.2, bar: 0.2, st: 'col', mg: 'tube', sg: 'rds', c: BLK, f: BLK } },
  // --- pistols
  sm17: { name: 'SM17', fac: 'P', cat: 'pistol', dmg: 24, rpm: 420, mag: 17, mags: 3, rl: 1.6, rle: 1.9, sp: 0.016, rng: 60, auto: false, zoom: 60, kg: 0.83, bg: 8.0, mv: 375, ammo: [0, 3, 0.0024],
    m: { t: 'pistol', rec: 0.19, c: 0x3b3a33, f: FDE } },
  pammk27: { name: 'PAM MK27', fac: 'P', cat: 'pistol', dmg: 24, rpm: 440, mag: 15, mags: 3, rl: 1.5, rle: 1.8, sp: 0.017, rng: 55, auto: false, zoom: 60, kg: 0.7, bg: 8.0, mv: 375, ammo: [0, 3, 0.0024],
    m: { t: 'pistol', rec: 0.175, c: 0x2a2b2c, f: 0x2a2b2c } },
  sm9a1: { name: 'SM9A1', fac: 'P', cat: 'pistol', dmg: 25, rpm: 400, mag: 15, mags: 3, rl: 1.6, rle: 1.9, sp: 0.016, rng: 60, auto: false, zoom: 60, kg: 0.95, bg: 8.0, mv: 381, ammo: [0, 3, 0.0024],
    m: { t: 'pistol', rec: 0.215, c: 0x2c2d2f, f: 0x2c2d2f } },
  // --- light SMGs
  pamsp9: { name: 'PAM SP9', fac: 'P', cat: 'smgL', dmg: 20, rpm: 950, mag: 30, mags: 4, rl: 1.9, rle: 2.3, sp: 0.016, rng: 100, auto: true, zoom: 56, kg: 1.4, bg: 8.0, mv: 400, att: { vfg: 1 }, ammo: [0, 3, 0.0024],
    m: { t: 'smgc', rec: 0.2, hg: 0.05, bar: 0.03, st: 'fold', mg: 'smgc', sg: 'rds', c: POLY, f: POLY } },
  pamsm5k: { name: 'PAM SM5K', fac: 'P', cat: 'smgL', dmg: 21, rpm: 900, mag: 30, mags: 4, rl: 2.0, rle: 2.4, sp: 0.015, rng: 110, auto: true, zoom: 56, kg: 2.0, bg: 8.0, mv: 375, att: { vfg: 1 }, ammo: [0, 3, 0.0024],
    m: { t: 'smgc', rec: 0.22, hg: 0.06, bar: 0.03, st: 'none', mg: 'smg', sg: 'iron', c: BLK, f: BLK } },
  pamacm9k: { name: 'PAM ACM9K', fac: 'P', cat: 'smgL', dmg: 21, rpm: 1000, mag: 30, mags: 4, rl: 1.9, rle: 2.3, sp: 0.015, rng: 110, auto: true, zoom: 56, kg: 2.5, bg: 8.0, mv: 380, att: { vfg: 1, afg: 1 }, ammo: [0, 3, 0.0024],
    m: { t: 'smgc', rec: 0.22, hg: 0.08, bar: 0.03, st: 'fold', mg: 'smgc', sg: 'rds', c: POLY, f: POLY } },
  strmkxp: { name: 'STRAN MKX-P', fac: 'P', cat: 'smgL', dmg: 22, rpm: 850, mag: 30, mags: 4, rl: 2.0, rle: 2.4, sp: 0.014, rng: 120, auto: true, zoom: 54, kg: 2.2, bg: 8.0, mv: 390, att: { vfg: 1, afg: 1 }, ammo: [0, 3, 0.0024],
    m: { t: 'smgc', rec: 0.22, hg: 0.1, bar: 0.03, st: 'col', mg: 'smgc', sg: 'rds', c: 0x2a2b2c, f: 0x2a2b2c } },
  // --- launchers
  stm136: { name: 'STM136A1', fac: 'P', cat: 'launcher', dmg: 620, rpm: 30, mag: 1, mags: 0, rl: 2.6, sp: 0.005, rng: 300, speed: 120, grav: 3.5, radius: 6, kg: 6.7, disposable: 1, zoom: 50, ammo: [4, 420, 0], m: { t: 'at4', c: OD } },
  pamm3a1: { name: 'PAM M3A1', fac: 'P', cat: 'launcher', dmg: 660, rpm: 20, mag: 1, mags: 3, rl: 3.8, sp: 0.004, rng: 450, speed: 140, grav: 3.0, radius: 7, kg: 6.6, zoom: 46, ammo: [4, 500, 0], m: { t: 'gustaf', c: OD } },
  pamsgm148: { name: 'PAM SGM-148', fac: 'P', cat: 'launcher', dmg: 1150, rpm: 12, mag: 1, mags: 1, rl: 5.5, sp: 0, rng: 900, speed: 90, grav: 0, radius: 6, kg: 22.3, homing: 'lock', zoom: 30, life: 14, ammo: [4, 760, 0], m: { t: 'javelin', c: OD } },

  // ===================================================================== TORSA
  // --- rifles (the old ids ak12 / ak47 keep their place: the AI tests and tools know them)
  ak12: { name: 'TK-12', fac: 'T', cat: 'rifle', dmg: 28, rpm: 700, mag: 30, mags: 6, rl: 2.3, rle: 2.9, sp: 0.009, rng: 340, auto: true, zoom: 40, kg: 3.5, bg: 3.4, mv: 880, att: { vfg: 1, afg: 1 }, ammo: [0, 6, 0.0013],
    m: { t: 'ak', rec: 0.3, hg: 0.2, bar: 0.1, st: 'col', mg: 'ak545', sg: 'rds', c: POLY, f: POLY } },
  ak47: { name: 'TK-47', fac: 'T', cat: 'rifle', dmg: 34, rpm: 600, mag: 30, mags: 5, rl: 2.5, rle: 3.1, sp: 0.014, rng: 320, auto: true, zoom: 52, kg: 3.9, bg: 7.9, mv: 715, ammo: [0, 7, 0.0015],
    m: { t: 'ak', rec: 0.3, hg: 0.19, bar: 0.12, st: 'wood', mg: 'ak', sg: 'iron', c: BLK, f: WOOD } },
  tk15: { name: 'TK-15', fac: 'T', cat: 'rifle', dmg: 34, rpm: 700, mag: 30, mags: 5, rl: 2.4, rle: 3.0, sp: 0.0105, rng: 330, auto: true, zoom: 42, kg: 3.6, bg: 7.9, mv: 715, att: { vfg: 1, afg: 1 }, ammo: [0, 7, 0.0015],
    m: { t: 'ak', rec: 0.3, hg: 0.2, bar: 0.1, st: 'col', mg: 'ak', sg: 'rds', c: POLY, f: POLY } },
  tk103: { name: 'TK-103', fac: 'T', cat: 'rifle', dmg: 34, rpm: 600, mag: 30, mags: 5, rl: 2.5, rle: 3.1, sp: 0.012, rng: 320, auto: true, zoom: 48, kg: 3.4, bg: 7.9, mv: 715, ammo: [0, 7, 0.0015],
    m: { t: 'ak', rec: 0.3, hg: 0.19, bar: 0.12, st: 'fold', mg: 'ak', sg: 'iron', c: BLK, f: PLUM } },
  tk74m: { name: 'TK-74M', fac: 'T', cat: 'rifle', dmg: 27, rpm: 650, mag: 30, mags: 6, rl: 2.3, rle: 2.9, sp: 0.01, rng: 330, auto: true, zoom: 48, kg: 3.4, bg: 3.4, mv: 900, ammo: [0, 6, 0.0013],
    m: { t: 'ak', rec: 0.3, hg: 0.19, bar: 0.12, st: 'fold', mg: 'ak545', sg: 'iron', c: BLK, f: PLUMB } },
  // --- snipers
  tchv: { name: 'TCHV', fac: 'T', cat: 'sniper', dmg: 84, rpm: 100, mag: 10, mags: 5, rl: 2.7, rle: 3.2, sp: 0.0007, rng: 850, auto: false, zoom: 11, kg: 4.4, bg: 9.6, mv: 830, bipod: 1, ammo: [0, 11, 0.001],
    m: { t: 'ak', rec: 0.32, hg: 0.32, bar: 0.18, st: 'col', mg: 'box10', sg: 'scope', c: POLY, f: POLY } },
  tfm5000: { name: 'TFM-5000', fac: 'T', cat: 'sniper', dmg: 128, rpm: 34, mag: 5, mags: 6, rl: 3.0, rle: 3.6, sp: 0.0004, rng: 1000, auto: false, bolt: 1, zoom: 9, kg: 6.5, bg: 16.2, mv: 900, bipod: 1, ammo: [0, 14, 0.0009],
    m: { t: 'bolt', rec: 0.3, hg: 0.3, bar: 0.3, st: 'skel', mg: 'box5', sg: 'big', c: 0x2f3133, f: OD } },
  stvm: { name: 'STVM', fac: 'T', cat: 'sniper', dmg: 80, rpm: 90, mag: 10, mags: 5, rl: 2.7, rle: 3.2, sp: 0.0008, rng: 800, auto: false, zoom: 12, kg: 5.0, bg: 9.6, mv: 830, bipod: 1, ammo: [0, 10, 0.0011],
    m: { t: 'ak', rec: 0.32, hg: 0.3, bar: 0.3, st: 'skel', mg: 'box10', sg: 'scope', c: BLK, f: POLY } },
  // --- marksman rifles (the old svd / vss ids keep their place)
  svd: { name: 'STVS', fac: 'T', cat: 'dmr', dmg: 78, rpm: 110, mag: 10, mags: 6, rl: 2.6, rle: 3.1, sp: 0.0009, rng: 650, auto: false, zoom: 18, kg: 4.7, bg: 9.6, mv: 810, ammo: [0, 10, 0.0011],
    m: { t: 'ak', rec: 0.32, hg: 0.26, bar: 0.26, st: 'fold', mg: 'box10', sg: 'scope', c: BLK, f: POLY } },
  stavu: { name: 'STAVU', fac: 'T', cat: 'dmr', dmg: 74, rpm: 600, mag: 10, mags: 6, rl: 2.6, rle: 3.1, sp: 0.0013, rng: 600, auto: true, zoom: 20, kg: 4.4, bg: 9.6, mv: 800, ammo: [0, 10, 0.0011],
    m: { t: 'bullpup', rec: 0.5, hg: 0.16, bar: 0.18, st: 'bull', mg: 'box10', sg: 'scope', sup: 1, c: BLK, f: POLY } },
  vss: { name: 'VAS VENTIS', fac: 'T', cat: 'dmr', dmg: 33, rpm: 800, mag: 20, mags: 6, rl: 2.0, rle: 2.5, sp: 0.0045, rng: 360, auto: true, zoom: 30, kg: 2.6, bg: 16, mv: 290, quiet: 0.28, ammo: [0, 5, 0.0022],
    m: { t: 'ak', rec: 0.26, hg: 0, bar: 0, st: 'skel', mg: 'box20', sg: 'scope', sup: 2, c: BLK, f: WOOD } },
  vasjks94: { name: 'VAS JKS-94', fac: 'T', cat: 'dmr', dmg: 33, rpm: 700, mag: 20, mags: 6, rl: 2.0, rle: 2.5, sp: 0.005, rng: 340, auto: true, zoom: 32, kg: 2.8, bg: 16, mv: 290, quiet: 0.3, ammo: [0, 5, 0.0022],
    m: { t: 'ak', rec: 0.26, hg: 0.08, bar: 0, st: 'col', mg: 'box20', sg: 'acog', sup: 1, c: POLY, f: POLY } },
  // --- heavy SMGs
  sra2m: { name: 'SRA-2M', fac: 'T', cat: 'smgH', dmg: 26, rpm: 900, mag: 30, mags: 5, rl: 2.0, rle: 2.5, sp: 0.014, rng: 160, auto: true, zoom: 52, kg: 1.7, bg: 7.9, mv: 410, att: { vfg: 1 }, ammo: [1, 7, 0.002],
    m: { t: 'smgc', rec: 0.24, hg: 0.06, bar: 0.04, st: 'thumb', mg: 'smg', sg: 'rds', c: BLK, f: BLK } },
  kapas22m: { name: 'KAPAS-22M', fac: 'T', cat: 'smgH', dmg: 23, rpm: 750, mag: 30, mags: 5, rl: 2.1, rle: 2.6, sp: 0.013, rng: 150, auto: true, zoom: 52, kg: 2.4, bg: 8.0, mv: 400, att: { vfg: 1 }, ammo: [0, 3, 0.0024],
    m: { t: 'ak', rec: 0.26, hg: 0.08, bar: 0.04, st: 'fold', mg: 'smg', sg: 'rds', c: POLY, f: POLY } },
  kapasp2020: { name: 'KAPAS-P20-20', fac: 'T', cat: 'smgH', dmg: 23, rpm: 750, mag: 30, mags: 5, rl: 2.1, rle: 2.6, sp: 0.012, rng: 170, auto: true, zoom: 52, kg: 2.9, bg: 8.0, mv: 400, att: { vfg: 1, afg: 1 }, ammo: [0, 3, 0.0024],
    m: { t: 'ak', rec: 0.28, hg: 0.12, bar: 0.04, st: 'fold', mg: 'smg', sg: 'rds', c: BLK, f: POLY } },
  // --- shotguns (the old saiga12 id keeps its place)
  saiga12: { name: 'ASKAI 18.5', fac: 'T', cat: 'shotgun', dmg: 62, rpm: 240, mag: 5, mags: 6, rl: 2.8, rle: 3.3, sp: 0.032, rng: 55, auto: false, zoom: 60, kg: 4.3, bg: 32, mv: 400, ammo: [0, 2, 0.006],
    m: { t: 'ak', rec: 0.3, hg: 0.16, bar: 0.18, st: 'fold', mg: 'box5', sg: 'iron', c: BLK, f: POLY } },
  vasver12: { name: 'VAS VER-12', fac: 'T', cat: 'shotgun', dmg: 64, rpm: 260, mag: 8, mags: 5, rl: 3.0, rle: 3.5, sp: 0.031, rng: 55, auto: false, zoom: 60, kg: 4.5, bg: 32, mv: 400, ammo: [0, 2, 0.006],
    m: { t: 'ak', rec: 0.3, hg: 0.18, bar: 0.2, st: 'fold', mg: 'box10', sg: 'rds', c: BLK, f: BLK } },
  // --- pistols
  tsm44: { name: 'TSM-44', fac: 'T', cat: 'pistol', dmg: 24, rpm: 400, mag: 18, mags: 3, rl: 1.6, rle: 1.9, sp: 0.017, rng: 55, auto: false, zoom: 60, kg: 0.95, bg: 8.0, mv: 400, ammo: [0, 3, 0.0024],
    m: { t: 'pistol', rec: 0.2, c: 0x2b2c2e, f: 0x2b2c2e } },
  lestravmplz: { name: 'LESTRAV MPLZ', fac: 'T', cat: 'pistol', dmg: 24, rpm: 420, mag: 14, mags: 3, rl: 1.5, rle: 1.8, sp: 0.016, rng: 55, auto: false, zoom: 60, kg: 0.8, bg: 8.0, mv: 400, ammo: [0, 3, 0.0024],
    m: { t: 'pistol', rec: 0.19, c: 0x26282a, f: 0x26282a } },
  tsm6pv: { name: 'TSM-6PV', fac: 'T', cat: 'pistol', dmg: 28, rpm: 380, mag: 18, mags: 3, rl: 1.7, rle: 2.0, sp: 0.016, rng: 60, auto: false, zoom: 60, kg: 0.95, bg: 7.9, mv: 410, ammo: [1, 6, 0.002],
    m: { t: 'pistol', rec: 0.205, c: 0x2e3032, f: 0x2e3032 } },
  // --- light SMGs
  lestravtp2000: { name: 'LESTRAV TP-2000', fac: 'T', cat: 'smgL', dmg: 20, rpm: 700, mag: 44, mags: 3, rl: 2.0, rle: 2.4, sp: 0.016, rng: 100, auto: true, zoom: 56, kg: 1.4, bg: 8.0, mv: 400, ammo: [0, 3, 0.0024],
    m: { t: 'smgc', rec: 0.2, hg: 0.04, bar: 0.03, st: 'fold', mg: 'smgc', sg: 'iron', c: POLY, f: POLY } },
  kapasp91: { name: 'KAPAS-P91', fac: 'T', cat: 'smgL', dmg: 18, rpm: 1000, mag: 30, mags: 4, rl: 1.8, rle: 2.2, sp: 0.018, rng: 90, auto: true, zoom: 58, kg: 1.4, bg: 6.1, mv: 310, ammo: [0, 2, 0.0026],
    m: { t: 'smgc', rec: 0.22, hg: 0.03, bar: 0.04, st: 'fold', mg: 'smgc', sg: 'iron', c: BLK, f: BLK } },
  kapas919k: { name: 'KAPAS-919K', fac: 'T', cat: 'smgL', dmg: 18, rpm: 900, mag: 30, mags: 4, rl: 1.9, rle: 2.3, sp: 0.017, rng: 95, auto: true, zoom: 58, kg: 1.7, bg: 6.1, mv: 320, ammo: [0, 2, 0.0026],
    m: { t: 'smgc', rec: 0.22, hg: 0.04, bar: 0.04, st: 'fold', mg: 'smgc', sg: 'iron', c: 0x2f3133, f: 0x2f3133 } },
  kapasp19: { name: 'KAPAS-P19', fac: 'T', cat: 'smgL', dmg: 19, rpm: 680, mag: 64, mags: 2, rl: 2.6, rle: 3.0, sp: 0.016, rng: 110, auto: true, zoom: 56, kg: 2.1, bg: 6.1, mv: 330, ammo: [0, 2, 0.0026],
    m: { t: 'ak', rec: 0.28, hg: 0.1, bar: 0.06, st: 'fold', mg: 'helical', sg: 'iron', c: BLK, f: POLY } },
  // --- launchers (the old rpg7 id keeps its place)
  ratl30: { name: 'RATL-30', fac: 'T', cat: 'launcher', dmg: 720, rpm: 30, mag: 1, mags: 0, rl: 2.6, sp: 0.005, rng: 250, speed: 120, grav: 3.5, radius: 6, kg: 10.3, disposable: 1, decoy: 1, zoom: 50, ammo: [4, 600, 0], m: { t: 'rpg30', c: OD } },
  rpg7: { name: 'RATL-7V2', fac: 'T', cat: 'launcher', dmg: 620, rpm: 30, mag: 1, mags: 3, rl: 3.4, sp: 0.006, rng: 420, speed: 115, grav: 3.5, radius: 6.5, kg: 7.0, zoom: 50, ammo: [4, 500, 0], m: { t: 'rpg', c: 0x30332f } },
  ratl28: { name: 'RATL-28', fac: 'T', cat: 'launcher', dmg: 950, rpm: 30, mag: 1, mags: 0, rl: 2.8, sp: 0.006, rng: 220, speed: 110, grav: 4, radius: 7, kg: 13, disposable: 1, zoom: 50, ammo: [4, 900, 0], m: { t: 'rpg28', c: OD } },

  // ===================================================================== HEAVY UTILITY (both)
  netgun: { name: 'NET GUN', fac: 'B', cat: 'antidrone', dmg: 0, rpm: 30, mag: 1, mags: 4, rl: 2.4, sp: 0.02, rng: 35, speed: 45, grav: 6, kg: 3.2, net: 1, zoom: 55, m: { t: 'netgun', c: 0x3a3f30 } },
  jammer: { name: 'LIGHT JAMMING DEVICE', fac: 'B', cat: 'antidrone', tool: 'jammer', kg: 3.1, rng: 400, m: { t: 'jammer', c: 0x2f3330 } },
  radartrk: { name: 'RADAR TRACKING DEVICE', fac: 'B', cat: 'misc', tool: 'radar', kg: 2.2, rng: 600, m: { t: 'radar', c: 0x3b3f36 } },
  metaldet: { name: 'METAL DETECTOR', fac: 'B', cat: 'misc', tool: 'detector', kg: 1.6, rng: 4, m: { t: 'detector', c: 0x2b2d2f } },
  shovel: { name: 'SHOVEL', fac: 'B', cat: 'misc', tool: 'shovel', kg: 1.4, dmg: 55, rng: 2, m: { t: 'shovel', c: 0x4a4f3a } },
};

/** Pampalona's old placeholder ids keep working: the carbine becomes the SM4E1, the launcher the M3A1. */
export const ALIAS = { rifle: 'sm4e1', launcher: 'pamm3a1' };

/** Ids in a faction's arsenal by category, in display order ('P' / 'T'). */
export function arsenalOf(fac, cat) {
  const out = [];
  for (const id in ARSENAL) { const a = ARSENAL[id]; if (a.cat === cat && (a.fac === fac || a.fac === 'B')) out.push(id); }
  return out;
}

/** Light-utility, utility and vision items (grams; uses; caps). */
export const ITEMS = {
  // --- utility (6.5 kg budget): drones
  droneCarrier: { name: 'DRONE CARRIER', g: 330, group: 'drones', carrier: 1, slots: 2, note: '2 FPV drone backpack (+50 g per drone)' },
  fpvSuicide: { name: 'FPV SUICIDE DRONE', g: 950, group: 'drones', drone: 'suicide', needs: 'droneCarrier', extra: 50 },
  fpvBomber: { name: 'FPV BOMBER DRONE', g: 1500, group: 'drones', drone: 'bomber', needs: 'droneCarrier', extra: 50 },
  fpvRecon: { name: 'FPV RECON DRONE', g: 450, group: 'drones', drone: 'recon', needs: 'droneCarrier', extra: 50 },
  fpvInterceptor: { name: 'FPV INTERCEPTOR DRONE', g: 945, group: 'drones', drone: 'interceptor', needs: 'droneCarrier', extra: 50 },
  // mines
  mineBelt: { name: 'MINE BELT', g: 120, group: 'mines', carrier: 1, cap: 2000, note: '2 kg mine belt (+120 g per mine)' },
  atMine: { name: 'ANTI-TANK MINE', g: 1000, group: 'mines', mine: 'at', needs: 'mineBelt', extra: 120 },
  landmine: { name: 'LANDMINE', g: 500, group: 'mines', mine: 'ap', needs: 'mineBelt', extra: 120 },
  // throwables
  grenade: { name: 'GRENADE', g: 550, group: 'throwables', throw: 'frag' },
  flashbang: { name: 'FLASHBANG', g: 350, group: 'throwables', throw: 'flash' },
  incendiary: { name: 'INCENDIARY', g: 575, group: 'throwables', throw: 'fire' },
  smoke: { name: 'SMOKE', g: 450, group: 'throwables', throw: 'smoke' },
  blast: { name: 'BLAST', g: 670, group: 'throwables', throw: 'blast' },
  // utility straps (2 only)
  strapP5: { name: 'PRIMARY 5-MAG SUPPORT', g: 130, group: 'straps', mags: ['primary', 5] },
  strapP3: { name: 'PRIMARY 3-MAG SUPPORT', g: 75, group: 'straps', mags: ['primary', 3] },
  strapS10: { name: 'SECONDARY 10-MAG SUPPORT', g: 135, group: 'straps', mags: ['secondary', 10] },
  strapS5: { name: 'SECONDARY 5-MAG SUPPORT', g: 75, group: 'straps', mags: ['secondary', 5] },
  strapS3: { name: 'SECONDARY 3-MAG SUPPORT', g: 40, group: 'straps', mags: ['secondary', 3] },
  strapR6: { name: '6-ROCKET STRAP', g: 350, group: 'straps', mags: ['heavy', 6] },
  strapR4: { name: '4-ROCKET STRAP', g: 200, group: 'straps', mags: ['heavy', 4] },
  // vision (1 only): goggle tier (optics) 1 mono, 2 bino, 3 quad, 4 fusion
  nvg4: { name: '4 LENS NVG', g: 150, group: 'vision', goggle: 3 },
  nvg2: { name: '2 LENS NVG', g: 100, group: 'vision', goggle: 2 },
  nvg1: { name: '1 LENS NVG', g: 75, group: 'vision', goggle: 1 },
  thermal2: { name: '2 LENS THERMAL MONO', g: 120, group: 'vision', goggle: 1, thermal: 1 },
  hybrid2: { name: '2 LENS HYBRID', g: 145, group: 'vision', goggle: 4 },
  // --- light utility (in the bag, 600 g)
  bag: { name: 'BAG', g: 100, group: 'light', carrier: 1, cap: 600, note: 'needed; holds 600 g' },
  bandageRoll: { name: 'STERILIZED ROLL BANDAGE', g: 70, group: 'light', uses: 5, med: 'bandage' },
  bandageTri: { name: 'TRIANGULAR BANDAGE', g: 20, group: 'light', uses: 1, med: 'sling' },
  acetaminophen: { name: 'ACETAMINOPHEN PACK', g: 20, group: 'light', uses: 5, med: 'pain' },
  tourniquet: { name: 'TOURNIQUET', g: 50, group: 'light', uses: 1, med: 'tourniquet' },
  gauze: { name: 'HEMOSTATIC GAUZE', g: 45, group: 'light', uses: 5, med: 'gauze' },
  npa: { name: 'NPA', g: 85, group: 'light', uses: 3, med: 'airway' },
  knife: { name: 'POCKET KNIFE', g: 110, group: 'light', uses: 0, tool: 'knife' },
  txa: { name: 'TRANEXAMIC ACID', g: 85, group: 'light', uses: 1, med: 'txa' },
  binoculars: { name: 'BINOCULARS', g: 95, group: 'light', uses: 0, tool: 'binoculars' },
  paracord: { name: 'PARACORD (8M)', g: 20, group: 'light', uses: 1, tool: 'paracord' },
  flareGun: { name: 'FLARE GUN', g: 150, group: 'light', uses: 3, tool: 'flare' },
  morphine: { name: 'MORPHINE SYRINGE', g: 45, group: 'light', uses: 1, med: 'morphine' },
  ration: { name: 'RATION PACK', g: 135, group: 'light', uses: 7, food: 'ration' },
  water: { name: 'WATER CAN', g: 210, group: 'light', uses: 10, food: 'water' },
  map: { name: 'MAP', g: 5, group: 'light', uses: 0, tool: 'map' },
  glowsticks: { name: 'GLOW STICK PACK', g: 145, group: 'light', uses: 10, tool: 'glow' },
  chestSeal: { name: 'CHEST SEAL', g: 45, group: 'light', uses: 2, med: 'seal' },
  splint: { name: 'SPLINT', g: 70, group: 'light', uses: 1, med: 'splint' },
};

/** Utility budget (g) and the light-utility bag capacity (g). */
export const UTILITY_CAP = 6500, BAG_CAP = 600;
