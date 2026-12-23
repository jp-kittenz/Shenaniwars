/**
 * Milestone 5 ballistics (src/systems/ballistics.ts).
 *
 * Pure, allocation-free maths for what a round does when it meets armour, a wall or water:
 *   - velocity / penetration decay with range (kinetic rounds) or none (chemical rounds),
 *   - 45× drag under water plus tumbling, so a rifle round is spent within ~1.8 m of water,
 *   - effective line-of-sight armour from the impact angle, the material and add-ons (ERA, cope cage),
 *   - oblique ricochets (APFSDS ≥ 72°, AP / rifle ≥ 68°, HEAT ≥ 78°),
 *   - resistance-coupled spall (clean over-penetration r < 0.08 throws almost no spall, peak near r ≈ 0.45),
 *   - fuze arming (`minFuzeRhaMm`): bursting rounds pass through thin skins as kinetic slugs,
 *   - far-side exit: what is left after the far wall carries on as a new ray.
 *
 * Also the M5 per-soldier typed arrays, allocated once at MM1 capacity (500 soldiers):
 * `suppressionPct` is the AI's own suppression buffer (no shadow copy), `ammoPools` the tracked rounds.
 *
 * Nothing here allocates per call: results go into the shared `PEN` record and the `SPALL` scratch pool.
 */

/** Pre-allocated headroom for the MM1 scale (250 v 250); M5 uses indices 0..199 (+ 200..239 reserves). */
/** Per-soldier ammunition pools: every soldier object (500 active + 100 strategic reserves). */
export const MM1_CAPACITY = 600;

// ------------------------------------------------------------------ materials

export const Mat = {
  COMPOSITE: 0, RHA: 1, ALUMINUM: 2, GLASS: 3, AIRFRAME: 4, CONCRETE: 5, EARTH: 6, BRICK: 7, TIMBER: 8, TENT: 9, TITANIUM: 10,
} as const;
export const MAT_NAMES = ['COMPOSITE_ARMOR', 'RHA_STEEL', 'ALUMINUM_ARMOR', 'BULLETPROOF_GLASS', 'AIRFRAME_ALLOY', 'HVM_FENCE / CONCRETE',
  'COMPACTED_EARTH / SANDBAGS', 'BRICK_MASONRY', 'TIMBER_PLANKS', 'SOFT_TENT', 'TITANIUM'];
/**
 * Material multipliers (M_material) against kinetic and chemical rounds, and the spall factor S_mat.
 * Composite figures in the armour table are already KE-equivalent millimetres, so composite is applied as the ratio
 * of the blueprint's multipliers (KE 1.85 → 1.00, CE 2.40 → 1.30) with its 0.35 spall factor.
 */
export const MAT_KE = new Float32Array([1.0, 1.0, 0.42, 0.18, 0.12, 0.28, 0.16, 0.14, 0.04, 0.01, 0.6]);
export const MAT_CE = new Float32Array([1.3, 1.0, 0.42, 0.18, 0.12, 0.28, 0.16, 0.14, 0.04, 0.01, 0.6]);
export const MAT_SPALL = new Float32Array([0.35, 1.0, 0.85, 0.25, 0.4, 1.25, 0.05, 1.1, 0.1, 0.1, 0.6]);

// ------------------------------------------------------------------ ammunition

export const AmmoKind = { BALL: 0, AP: 1, APFSDS: 2, APHE: 3, HEAT: 4, HE: 5, PROX: 6 } as const;
// @ts-ignore (plain data module)
import { ARSENAL, ALIAS } from '../weapons/arsenal-data.js';

export const AMMO_KIND_NAMES = ['ball', 'AP', 'APFSDS', 'APHE', 'HEAT', 'HE', 'proximity'];
/** Ricochet threshold (degrees from the surface normal) per kind; HE and proximity rounds burst, never skip. */
const RICOCHET_DEG = new Float32Array([68, 68, 72, 68, 78, 90, 90]);

export interface AmmoProfile {
  kind: number;
  /** Penetration at the muzzle (mm RHA) for kinetic rounds; constant for chemical ones. */
  p0: number;
  /** Air drag constant k (1/m): v(d) = v0·e^(−k·d). */
  kdrag: number;
  /** Bursting rounds: thinnest armour (mm RHA equivalent) that arms the fuze on entry (0 = always bursts). */
  minFuze: number;
  /** Maximum spall rays and the spall cone half-angle (degrees). */
  maxSpall: number;
  cone: number;
  /** Explosive filler (kg TNT) for bursting rounds (drives the penetration-burst overpressure). */
  tnt: number;
  /** Two shaped charges one behind the other: the first clears cages and reactive armour, the second goes in. */
  tandem: boolean;
}

/** Shaped charges from this penetration up (mm) are tandem ones: Kornet, TOW, Hellfire, Javelin, RPG-28 / -30. */
export const TANDEM_MM = 600;
/** Explosive filler (kg TNT) from which a bursting round no longer cares about a cage: 122 / 155 mm shells, bombs, heavy rockets. */
export const HEAVY_HE_KG = 5;

const P = (kind: number, p0: number, kdrag: number, minFuze = 0, tnt = 0): AmmoProfile => ({
  kind, p0, kdrag, minFuze,
  maxSpall: kind === AmmoKind.HEAT ? 24 : kind === AmmoKind.APFSDS ? 18 : kind === AmmoKind.APHE || kind === AmmoKind.HE ? 16 : kind === AmmoKind.AP ? 6 : 3,
  cone: kind === AmmoKind.HEAT ? 42 : kind === AmmoKind.APFSDS ? 22 : kind === AmmoKind.HE || kind === AmmoKind.APHE ? 35 : 15,
  tnt, tandem: kind === AmmoKind.HEAT && p0 >= TANDEM_MM,
});

/** Per weapon id (weapons.js). Rifle drag ≈ 7.62×39 losing ~half its velocity by 600 m. */
export const AMMO: Record<string, AmmoProfile> = {
  rifle: P(AmmoKind.BALL, 6, 0.0013), ak47: P(AmmoKind.BALL, 7, 0.0015), ak12: P(AmmoKind.BALL, 6, 0.0013),
  rpk16: P(AmmoKind.BALL, 6, 0.0013), vss: P(AmmoKind.BALL, 5, 0.0022), pdw: P(AmmoKind.BALL, 4, 0.002),
  saiga12: P(AmmoKind.BALL, 2, 0.006), svd: P(AmmoKind.BALL, 10, 0.0011), sv98: P(AmmoKind.BALL, 11, 0.001),
  pkt: P(AmmoKind.BALL, 9, 0.0012), mountedMG: P(AmmoKind.BALL, 9, 0.0012),
  kord: P(AmmoKind.AP, 24, 0.0016),
  // 30 mm / 23 mm belts: AP-T mixed with HE-I, modelled as one bursting round with a sensitive-but-not-instant fuze.
  ac30: P(AmmoKind.APHE, 60, 0.0009, 14, 0.05), gsh30: P(AmmoKind.APHE, 62, 0.0009, 14, 0.05),
  aa30: P(AmmoKind.APHE, 55, 0.001, 14, 0.05), aa23: P(AmmoKind.APHE, 30, 0.0012, 14, 0.02),
  cannon: P(AmmoKind.APFSDS, 450, 0.00012), cannon125: P(AmmoKind.APFSDS, 560, 0.00011), cannon125hv: P(AmmoKind.APFSDS, 650, 0.0001),
  // The FPV drone's warhead: a single-stage rocket grenade.
  fpvSuicide: P(AmmoKind.HEAT, 500, 0),
  launcher: P(AmmoKind.HEAT, 500, 0), rpg7: P(AmmoKind.HEAT, 500, 0), atgm: P(AmmoKind.HEAT, 650, 0), vikhr: P(AmmoKind.HEAT, 900, 0),
  rockets80: P(AmmoKind.HEAT, 400, 0), rockets: P(AmmoKind.HE, 35, 0, 0, 2.0),
  mortar82: P(AmmoKind.HE, 18, 0, 0, 0.4), howitzer: P(AmmoKind.HE, 60, 0, 25, 6.0), mlrs: P(AmmoKind.HE, 70, 0, 25, 30),
  grad: P(AmmoKind.HE, 45, 0, 20, 6.4), smerch: P(AmmoKind.HE, 75, 0, 25, 40), tbm: P(AmmoKind.HE, 120, 0, 25, 480),
  bomb500: P(AmmoKind.HE, 90, 0, 20, 200),
  // Pampalona (roster part 1)
  m256: P(AmmoKind.APFSDS, 600, 0.0001), m256a4: P(AmmoKind.APFSDS, 700, 0.00009), m240: P(AmmoKind.BALL, 9, 0.0012),
  m2hb: P(AmmoKind.AP, 24, 0.0016), m242: P(AmmoKind.APHE, 66, 0.0008, 12, 0.03), mk44: P(AmmoKind.APHE, 75, 0.0008, 14, 0.05),
  xm914: P(AmmoKind.APHE, 60, 0.0009, 14, 0.05), tow: P(AmmoKind.HEAT, 850, 0), hellfire: P(AmmoKind.HEAT, 900, 0),
  m26: P(AmmoKind.HE, 60, 0, 25, 22), gmlrs: P(AmmoKind.HE, 70, 0, 25, 40), hurricane: P(AmmoKind.HE, 120, 0, 25, 450),
  stinger: P(AmmoKind.PROX, 20, 0, 0, 3), stinger8: P(AmmoKind.PROX, 20, 0, 0, 3),
  // Pampalona (roster part 2)
  gmlrs6: P(AmmoKind.HE, 70, 0, 25, 40), m284: P(AmmoKind.HE, 62, 0, 25, 7.0),
  m230: P(AmmoKind.APHE, 58, 0.001, 14, 0.04), m197: P(AmmoKind.APHE, 40, 0.0011, 12, 0.03), gau8: P(AmmoKind.APHE, 90, 0.0008, 14, 0.06),
  gau22: P(AmmoKind.APHE, 60, 0.0009, 14, 0.04), m61: P(AmmoKind.APHE, 40, 0.0011, 12, 0.03), m134: P(AmmoKind.BALL, 9, 0.0012),
  gau21: P(AmmoKind.AP, 24, 0.0016), gau19: P(AmmoKind.AP, 24, 0.0016),
  hydra70: P(AmmoKind.HEAT, 380, 0), hydra7: P(AmmoKind.HEAT, 380, 0), apkws: P(AmmoKind.HEAT, 420, 0),
  mk82: P(AmmoKind.HE, 80, 0, 20, 89), gbu32: P(AmmoKind.HE, 90, 0, 20, 200),
  aim120: P(AmmoKind.PROX, 20, 0, 0, 10), aim9: P(AmmoKind.PROX, 20, 0, 0, 5),
  aam: P(AmmoKind.PROX, 20, 0, 0, 7), arm: P(AmmoKind.HE, 40, 0, 0, 9), agm88: P(AmmoKind.HE, 40, 0, 0, 9), sam: P(AmmoKind.PROX, 20, 0, 0, 20), basesam: P(AmmoKind.PROX, 20, 0, 0, 20),
};
const FALLBACK = P(AmmoKind.BALL, 6, 0.0013);
// Infantry arsenal (arsenal-data.js): each weapon's round; the old placeholder ids follow their new weapons.
for (const id in ARSENAL) { const a = ARSENAL[id]; if (a.ammo) AMMO[id] = P(a.ammo[0], a.ammo[1], a.ammo[2]); }
for (const old in ALIAS) AMMO[old] = AMMO[(ALIAS as any)[old]];
export function ammoOf(id: string): AmmoProfile { return AMMO[id] || FALLBACK; }
export const isChemical = (k: number): boolean => k === AmmoKind.HEAT;
export const isKinetic = (k: number): boolean => k === AmmoKind.BALL || k === AmmoKind.AP || k === AmmoKind.APFSDS || k === AmmoKind.APHE;

/** Water is 45× draggier than air; a spinning round also tumbles on entry (stability length 0.6 m). */
export const WATER_DRAG_MUL = 45;
const TUMBLE_LEN = 0.6;

/** Penetration (mm RHA) after `dist` m of air and `water` m of water: P = P0·(v/v0)^1.45 for kinetic rounds. */
export function penetrationAt(a: AmmoProfile, dist: number, water = 0): number {
  if (!isKinetic(a.kind)) return a.p0;
  const kd = a.kdrag * (dist + WATER_DRAG_MUL * water);
  return a.p0 * Math.exp(-1.45 * kd) * (water > 0 ? Math.exp(-water / TUMBLE_LEN) : 1);
}

/** Fraction of a round's damage left after `water` metres of water (velocity² and tumbling). */
export function waterLethality(a: AmmoProfile, water: number): number {
  if (water <= 0 || !isKinetic(a.kind)) return 1;
  const v = Math.exp(-a.kdrag * WATER_DRAG_MUL * water);
  return v * v * Math.exp(-water / TUMBLE_LEN);
}

// ------------------------------------------------------------------ penetration result

export const Outcome = { NONE: 0, RICOCHET: 1, NON_PEN: 2, PEN: 3, OVERPEN: 4 } as const;
export const OUTCOME_NAMES = ['none', 'ricochet', 'non-penetration', 'penetration', 'over-penetration'];

/** Shared result record (read it immediately; the next call overwrites it). */
export const PEN = {
  outcome: 0 as number,
  /** Penetration available at the impact (mm). */
  p: 0,
  /** Effective line-of-sight armour (mm) including add-ons. */
  teff: 0,
  /** Impact angle from the normal (degrees). */
  angle: 0,
  /** r = Teff / P. */
  r: 0,
  pRem: 0,
  /** f_spall(r) (0..1), spall rays and per-fragment damage. */
  fSpall: 0,
  nSpall: 0,
  fragDmg: 0,
  /** Core damage multiplier on the base damage; core path length (m). */
  coreMul: 0,
  coreLen: 0,
  /** Bursting round armed on entry (PENETRATION_BURST). */
  burst: false,
  /** ERA brick / cope cage that took part (consumed by the caller). */
  era: false,
  cage: false,
  /** Ricochet: 45 % of the kinetic energy leaves along the reflected vector. */
  ricochetEnergy: 0,
};

/** Smooth spall curve: peaks near r ≈ 0.45, low for both clean over-penetration and a bare penetration. */
export function fSpall(r: number): number { return Math.min(1, 0.2 + 2.1 * r * (1.35 - r)); }

/** What a cope cage does to shaped charges (see resolveImpact): single-stage ones caught outright, the jet left of the rest, of a tandem's. */
export const CAGE_CATCH = 0.5, CAGE_JET = 0.45, CAGE_TANDEM = 0.88;

/** Ricochet probability for an impact angle θ (degrees) and threshold θr. */
export function ricochetChance(theta: number, thetaR: number): number {
  if (theta < thetaR) return 0;
  return Math.max(0.15, Math.min(0.96, (theta - thetaR) / (90 - thetaR)));
}

/**
 * Resolves one impact. `t` is nominal thickness (mm), `mat` the material, `cosTheta` the cosine of the angle between
 * the round's path and the surface normal, `eraKE` / `eraCE` the add-on armour of an intact ERA brick (0 none),
 * `cage` the cope cage add-on (top attack only, 0 none), `roll` a 0..1 random for the ricochet roll.
 *
 * A cope cage works by where it sets a warhead off, not as armour:
 *   single-stage shaped charge  half of them are caught (the nose crushed on a strut, no jet); the rest go off too far
 *                               out and the jet keeps 45 % of its reach;
 *   tandem shaped charge        the first charge opens the cage, the second one keeps 88 %;
 *   light high explosive        (mortar bombs, light rockets, below HEAVY_HE_KG) bursts on it: the add-on, as armour;
 *   heavy high explosive        not stopped at all, and nothing is left of the cage;
 *   kinetic rounds              never notice it.
 */
export function resolveImpact(a: AmmoProfile, p: number, t: number, mat: number, cosTheta: number,
  eraKE: number, eraCE: number, cage: number, roll: number): typeof PEN {
  const R = PEN;
  const c = Math.max(0, Math.min(1, Math.abs(cosTheta)));
  const theta = Math.acos(c) * 57.29578;
  R.p = p; R.angle = theta; R.era = false; R.cage = false; R.burst = false;
  R.nSpall = 0; R.fragDmg = 0; R.coreMul = 0; R.coreLen = 0; R.fSpall = 0; R.pRem = 0; R.ricochetEnergy = 0;
  // Ricochet (HE / proximity rounds never skip).
  const thR = RICOCHET_DEG[a.kind];
  if (thR < 90 && roll < ricochetChance(theta, thR)) {
    R.outcome = Outcome.RICOCHET; R.teff = 0; R.r = 0; R.ricochetEnergy = 0.45;
    return R;
  }
  const chem = isChemical(a.kind);
  const m = chem ? MAT_CE[mat] : MAT_KE[mat];
  const cosC = Math.max(Math.cos(78 / 57.29578), c);
  let addon = 0;
  if (eraKE > 0 || eraCE > 0) { const e = chem ? eraCE : a.kind === AmmoKind.APFSDS ? eraKE : 0; if (e > 0) { addon += e; R.era = true; } }
  if (cage > 0 && chem) {
    R.cage = true;
    if (a.tandem) p *= CAGE_TANDEM;
    else if (roll < CAGE_CATCH) { R.outcome = Outcome.NON_PEN; R.teff = p; R.r = 1; return R; }
    else p *= CAGE_JET;
    R.p = p;
  } else if (cage > 0 && a.kind === AmmoKind.HE) { R.cage = true; if (a.tnt < HEAVY_HE_KG) addon += cage; }
  const teff = (t * m) / cosC + addon;
  R.teff = teff;
  R.r = p > 0 ? teff / p : 99;
  // Bursting rounds: the fuze arms only on armour at least `minFuze` thick.
  R.burst = (a.kind === AmmoKind.APHE || a.kind === AmmoKind.HE) && teff >= a.minFuze;
  if (p <= teff) {
    R.outcome = Outcome.NON_PEN;
    // Non-penetrating HE still bursts on the outside (blast only, no spall inside).
    return R;
  }
  const pRem = p - teff, r = teff / p;
  R.pRem = pRem;
  const f = fSpall(r);
  R.fSpall = f;
  const smat = MAT_SPALL[mat];
  if (r < 0.08) {
    // Clean over-penetration: the core keeps its full lethality along its path, but almost no spall.
    R.outcome = Outcome.OVERPEN;
    R.coreMul = 1;
    R.nSpall = Math.max(1, Math.min(3, Math.round(a.maxSpall * f * 0.2)));
    R.fragDmg = (14 + 0.12 * pRem) * smat * f * 0.2;
  } else {
    R.outcome = Outcome.PEN;
    R.coreMul = 0.45 + 0.55 * Math.min(1, r + 0.35);
    R.nSpall = Math.round(a.maxSpall * f);
    R.fragDmg = (14 + 0.12 * pRem) * smat * f;
  }
  // HEAT jets and APFSDS rods carry on a fixed distance; bullets lose themselves quickly inside.
  R.coreLen = Math.min(4.5, 0.035 * pRem);
  if (R.burst) { R.nSpall = Math.min(24, Math.round(R.nSpall * 1.5) + 2); R.fragDmg *= 1.3; }
  return R;
}

// ------------------------------------------------------------------ spall scratch pool

/** 24-slot scratch for spall ray directions (unit x, y, z). */
export const SPALL = new Float32Array(24 * 3);

/**
 * Fills SPALL with `n` unit directions inside a cone of half-angle `coneDeg` around (dx, dy, dz); `rnd` gives 0..1.
 * Returns the count written (≤ 24).
 */
export function spallCone(dx: number, dy: number, dz: number, n: number, coneDeg: number, rnd: () => number): number {
  n = Math.min(24, n);
  // Orthonormal basis around d.
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(dy) > 0.9) { ux = 1; uy = 0; }
  // u = normalize(up × d), w = d × u
  let ax = uy * dz - uz * dy, ay = uz * dx - ux * dz, az = ux * dy - uy * dx;
  const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
  const bx = dy * az - dz * ay, by = dz * ax - dx * az, bz = dx * ay - dy * ax;
  const tanC = Math.tan(coneDeg / 57.29578);
  for (let i = 0; i < n; i++) {
    const phi = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * tanC;
    let x = dx + (ax * Math.cos(phi) + bx * Math.sin(phi)) * rr;
    let y = dy + (ay * Math.cos(phi) + by * Math.sin(phi)) * rr;
    let z = dz + (az * Math.cos(phi) + bz * Math.sin(phi)) * rr;
    const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    SPALL[i * 3] = x; SPALL[i * 3 + 1] = y; SPALL[i * 3 + 2] = z;
  }
  return n;
}

/** Reflects (dx, dy, dz) about the unit normal n into OUT3. */
export const OUT3 = new Float32Array(3);
export function reflect(dx: number, dy: number, dz: number, nx: number, ny: number, nz: number): Float32Array {
  const k = 2 * (dx * nx + dy * ny + dz * nz);
  OUT3[0] = dx - k * nx; OUT3[1] = dy - k * ny; OUT3[2] = dz - k * nz;
  return OUT3;
}

/** Deflects a unit direction by `deg` degrees in a random plane (exit rays: 1°–4° by r). Writes OUT3. */
export function deflect(dx: number, dy: number, dz: number, deg: number, rnd: () => number): Float32Array {
  spallCone(dx, dy, dz, 1, deg, rnd);
  OUT3[0] = SPALL[0]; OUT3[1] = SPALL[1]; OUT3[2] = SPALL[2];
  return OUT3;
}

// ------------------------------------------------------------------ walls and props

/** Material and thickness (m) of world obstacles, so rounds can punch through thin ones. */
export function propArmour(type: string): number {
  // Packs material (high byte) and thickness in cm (low 16 bits); 0 = not penetrable (rock, terrain).
  switch (type) {
    case 'fence': return (Mat.TIMBER << 16) | 5;
    case 'crate': return (Mat.TIMBER << 16) | 3;
    case 'tent': case 'medtent': case 'vehtent': return (Mat.TENT << 16) | 1;
    case 'sandbag': case 'sandbags': return (Mat.EARTH << 16) | 60;
    case 'wall': return (Mat.CONCRETE << 16) | 25;
    case 'barrier': case 'hesco': return (Mat.EARTH << 16) | 100;
    case 'tree': return (Mat.TIMBER << 16) | 40;
    case 'pole': case 'streetlight': return (Mat.RHA << 16) | 1;
    case 'container': return (Mat.RHA << 16) | 1;
    case 'fueltank': return (Mat.RHA << 16) | 1;
    case 'bench': return (Mat.TIMBER << 16) | 5;
    case 'debris': return (Mat.CONCRETE << 16) | 20;
    case 'well': return (Mat.BRICK << 16) | 30;
    case 'tankwreck': return (Mat.RHA << 16) | 30;
    default: return 0;
  }
}
/** Building walls: brick masonry 25 cm (concrete for military / industrial blocks is handled by the caller). */
export const BRICK_WALL = (Mat.BRICK << 16) | 25;
export const CONCRETE_WALL = (Mat.CONCRETE << 16) | 30;
/** Wall of a building by its type: sheet-steel sheds, concrete blocks, brick everything else. */
export function buildingArmour(type: string): number {
  if (type === 'hangar' || type === 'warehouse' || type === 'bays') return (Mat.RHA << 16) | 1;
  if (type === 'apartment' || type === 'office' || type === 'hq' || type === 'control' || type === 'bridge') return CONCRETE_WALL;
  return BRICK_WALL;
}
/** Thickness (mm) a round of penetration `p` needs to beat a packed obstacle at cos θ; returns the residual or −1. */
export function wallResidual(packed: number, p: number, cosT: number, chem: boolean): number {
  if (!packed) return -1;
  const mat = packed >>> 16, cm = packed & 0xffff;
  const teff = (cm * 10 * (chem ? MAT_CE[mat] : MAT_KE[mat])) / Math.max(0.2, Math.abs(cosT));
  return p > teff ? p - teff : -1;
}
export const wallThickness = (packed: number): number => (packed & 0xffff) / 100;

// ------------------------------------------------------------------ per-soldier M5 arrays (MM1 capacity)

/** Suppression levels per soldier are the AI's own `AgentStateBuffers.suppression` (allocated at MAX_SOLDIERS = 500). */
export const SUPPRESSION = {
  /** Supersonic crack radius (m) and blast suppression reach (× R_blast). */
  crackR: 2.5, blastMul: 2.2,
  /** Linear decay per second in cover / in the open. */
  decayCover: 0.14, decayOpen: 0.06,
  /** Above this, the stance target is forced down (crouch / prone) and dispersion widens. */
  heavy: 0.55,
} as const;

/** Dispersion multiplier from suppression: 1× calm … 1.5× at the heavy threshold … 3.5× fully suppressed. */
export function suppressionSpread(s: number): number {
  if (s <= 0.2) return 1;
  if (s < SUPPRESSION.heavy) return 1 + 0.5 * (s - 0.2) / (SUPPRESSION.heavy - 0.2);
  return 1.5 + 2 * Math.min(1, (s - SUPPRESSION.heavy) / (1 - SUPPRESSION.heavy));
}

/** Tracked ammunition: magazines / rockets / frags / smoke per soldier, mirrored from their weapons at 4 Hz. */
export const AmmoSlot = { MAGS: 0, ROCKETS: 1, FRAGS: 2, SMOKE: 3 } as const;
export class AmmoPools {
  readonly mags = new Uint16Array(MM1_CAPACITY);
  readonly rockets = new Uint16Array(MM1_CAPACITY);
  readonly frags = new Uint16Array(MM1_CAPACITY);
  readonly smoke = new Uint16Array(MM1_CAPACITY);
  /** Full loadout per soldier (for scarcity). */
  readonly magsFull = new Uint16Array(MM1_CAPACITY);
  readonly rocketsFull = new Uint16Array(MM1_CAPACITY);
  /** 0..1 scarcity (1 = dry), the Micro-MLP `ammoScarcity` input. */
  readonly scarcity = new Float32Array(MM1_CAPACITY);

  /** Mirrors one soldier's weapons into the pools (called from the tactical tick; no allocation). */
  sync(id: number, rifle: any, launcher: any, frags: number, smoke: number): number {
    const mag = rifle && rifle.def.mag !== Infinity ? rifle.def.mag : 30;
    const left = rifle ? rifle.ammo + (rifle.reserve === Infinity ? 999 : rifle.reserve) : 0;
    const full = rifle ? (rifle.def.mag === Infinity ? 999 : rifle.def.mag) + (rifle.def.reserve === Infinity ? 999 : rifle.def.reserve) : 1;
    this.mags[id] = Math.min(65535, Math.ceil(left / mag));
    this.magsFull[id] = Math.max(1, Math.ceil(full / mag));
    const rl = launcher ? launcher.ammo + launcher.reserve : 0;
    this.rockets[id] = rl; this.rocketsFull[id] = launcher ? launcher.def.mag + launcher.def.reserve : 0;
    this.frags[id] = frags; this.smoke[id] = smoke;
    const r = this.mags[id] / this.magsFull[id];
    const at = this.rocketsFull[id] > 0 ? this.rockets[id] / this.rocketsFull[id] : 1;
    const sc = 1 - Math.min(r, 0.65 + 0.35 * at);
    this.scarcity[id] = sc < 0 ? 0 : sc > 1 ? 1 : sc;
    return this.scarcity[id];
  }
}

// ------------------------------------------------------------------ friendly fire cone

/** Half-angle of the muzzle cone checked for friendlies before a shot (3°). */
export const FF_CONE_COS = Math.cos(3 / 57.29578);

/**
 * True when an ally stands inside a 3° cone along the aim (from the eye at (ox, oy, oz), unit dir d, out to `dist`).
 * `ids` / `n` are candidates from the AI spatial grid, indices into `soldiers`. No allocation.
 */
export function allyInCone(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, dist: number,
  ids: Int32Array, n: number, soldiers: any[], selfId: number, team: number): boolean {
  for (let k = 0; k < n; k++) {
    const i = ids[k];
    if (i === selfId) continue;
    const o = soldiers[i];
    if (!o || !o.alive || o.team !== team || o.vehicle) continue;
    const p = o.pos;
    const lx = p.x - ox, ly = p.y + 1.1 - oy, lz = p.z - oz;
    const along = lx * dx + ly * dy + lz * dz;
    if (along < 1 || along > dist) continue;
    const l = Math.hypot(lx, ly, lz) || 1;
    // Inside the cone, or within a body width of the line at close range.
    if (along / l > FF_CONE_COS || lx * lx + ly * ly + lz * lz - along * along < 0.45 * 0.45) return true;
  }
  return false;
}

// ------------------------------------------------------------------ indirect fire (2.3)

/**
 * Circular error probable (m) of an indirect-fire round at `range` m: tube artillery ≈ 0.6 % of range + 6 m,
 * rockets ≈ 1.2 % + 10 m, ballistic missiles ≈ 0.3 % + 5 m. A forward observer with eyes on the target zone tightens
 * it by 60 %; a laser designation halves it again.
 */
export function cepFor(def: any, range: number, spotted: boolean, lased: boolean): number {
  let cep = def.vls ? 0.003 * range + 5 : def.trail ? 0.012 * range + 10 : 0.006 * range + 6;
  if (spotted) cep *= 0.4;
  if (lased) cep *= 0.5;
  return Math.max(3, cep);
}

/** Roles that call and adjust fire (Scout, Sniper, SF recon); vehicle types with observer optics (BRDM-2, Mi-2). */
export const SPOTTER_ROLES = new Uint8Array([0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 1]);

/** DANGER_CLOSE: friendlies inside R_blast × 1.35 of the aim point. */
export const DANGER_CLOSE_MUL = 1.35;

/**
 * Counter-battery (96L6E): a launch from an enemy gun or rocket battery is back-traced by any healthy 96L6E radar
 * within range of it; the radar's side gets a high-priority ReconIntelReport on the launcher, a fire mission on it
 * for its own MSTA-S / Uragan batteries and a CAS request for TAC-AIR.
 */
export class IndirectFire {
  game: any;
  readonly stats = { launches: 0, tracked: 0, counterMissions: 0, casRequests: 0, spotted: 0, unspotted: 0, plunging: 0, dangerCloseOverrides: 0 };
  /** Per-vehicle last time a track was posted on it (rate limit). */
  private readonly lastTrack = new Float32Array(256).fill(-1e9);
  constructor(game: any) { this.game = game; }

  /** Last artillery launch per side (special operations weigh batteries that are firing). */
  readonly lastLaunchAt = new Float32Array([-1e9, -1e9]);

  /** combat.js: an artillery round left vehicle `v`. */
  onLaunch(v: any): void {
    const g = this.game, time = g.time;
    this.stats.launches++;
    if (v && (v.team === 0 || v.team === 1)) { this.lastLaunchAt[v.team] = time; v._lastFireT = time; }
    if (!v || v.id >= 256 || time - this.lastTrack[v.id] < 20) return;
    const list = g.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r.alive || r.def.type !== 'radar' || !r.occupied || r.team === v.team || r.opticsDead) continue;
      const range = r.def.radarRange || 2400;
      if ((r.pos.x - v.pos.x) ** 2 + (r.pos.z - v.pos.z) ** 2 > range * range) continue;
      this.lastTrack[v.id] = time;
      this.stats.tracked++;
      const ai = g.ai, team = r.team, y = g.map.terrain.height(v.pos.x, v.pos.z);
      // Back-traced point of origin: a 25 m uncertainty circle, artillery composition, high threat.
      if (ai && ai.recon) ai.recon.report(team, r.driver ? r.driver.id : -1, time, v.pos.x, v.pos.z, 25, 0.9, 0.02, 1, 16, 1, 0, 1, 0.6, v.id, 0);
      if (ai && ai.board) ai.board.observe(team, v.id + 10000, 3, v.pos.x, v.pos.z, 0, 0, r.driver ? r.driver.id : -1, time);
      if (ai && ai.radio) {
        if (ai.radio.publish(2, team, -1, -1, v.pos.x, y, v.pos.z, -1, 3, time, 0, false)) this.stats.counterMissions++;
        if (ai.radio.publish(1, team, -1, -1, v.pos.x, y, v.pos.z, -1, 3, time, 0, false)) this.stats.casRequests++;
      }
      g.bus.emit('counterbattery', team, v);
      break;
    }
  }

  /** Is a friendly spotter (Scout / Sniper / SF, BRDM-2, Mi-2) watching the target zone? */
  spotted(team: number, x: number, z: number): boolean {
    const g = this.game, ai = g.ai, y = g.map.terrain.height(x, z) + 1.5;
    if (!ai || !ai.grid) return false;
    const n = ai.grid.queryRadius(x, z, 650, SPOT_IDS, 0, g.soldiers.length);
    for (let k = 0; k < n; k++) {
      const s = g.soldiers[SPOT_IDS[k]];
      if (!s || !s.alive || s.team !== team || !(SPOTTER_ROLES[s.role | 0] || (s.vehicle && (s.vehicle.def.observer)))) continue;
      if (g.physics.losClear(s.pos.x, s.pos.y + 1.6, s.pos.z, x, y, z)) { this.stats.spotted++; return true; }
    }
    this.stats.unspotted++;
    return false;
  }
}
const SPOT_IDS = new Int32Array(64);

// ------------------------------------------------------------------ ground gear (battlefield scavenging)

/**
 * Dropped gear of the fallen in a fixed 128-slot ring (oldest overwritten): rifle rounds and rockets a soldier short
 * of ammunition can pick up when nothing better is near (ammoScarcity → Q5 resources).
 */
export class GearPickups {
  readonly cap = 128;
  readonly x = new Float32Array(128); readonly z = new Float32Array(128); readonly t = new Float32Array(128).fill(-1e9);
  readonly rounds = new Uint16Array(128); readonly rockets = new Uint8Array(128); readonly team = new Int8Array(128);
  private next = 0;
  readonly stats = { dropped: 0, taken: 0, overwritten: 0 };

  drop(x: number, z: number, rounds: number, rockets: number, team: number, time: number): void {
    if (rounds <= 0 && rockets <= 0) return;
    const i = this.next; this.next = (i + 1) % this.cap;
    if (this.rounds[i] > 0 || this.rockets[i] > 0) this.stats.overwritten++;
    this.x[i] = x; this.z[i] = z; this.t[i] = time; this.rounds[i] = Math.min(65535, rounds); this.rockets[i] = Math.min(255, rockets); this.team[i] = team;
    this.stats.dropped++;
  }

  /** Nearest pickup with something in it within r of (x, z), or −1. */
  nearest(x: number, z: number, r: number): number {
    let best = -1, bd = r * r;
    for (let i = 0; i < this.cap; i++) {
      if (this.rounds[i] === 0 && this.rockets[i] === 0) continue;
      const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Takes what fits into the soldier's rifle reserve and launcher; returns true if anything was taken. */
  take(i: number, s: any): boolean {
    let took = false;
    const rf = s.rifle;
    if (rf && this.rounds[i] > 0 && rf.reserve !== Infinity) {
      const room = Math.max(0, rf.def.reserve - rf.reserve), n = Math.min(room, this.rounds[i]);
      if (n > 0) { rf.reserve += n; this.rounds[i] -= n; took = true; }
    }
    const L = s.launcher;
    if (L && this.rockets[i] > 0) {
      const room = Math.max(0, L.def.reserve - L.reserve), n = Math.min(room, this.rockets[i]);
      if (n > 0) { L.reserve += n; this.rockets[i] -= n; took = true; }
    }
    if (took) this.stats.taken++;
    return took;
  }
}
