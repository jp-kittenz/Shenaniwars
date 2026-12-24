/**
 * MM1 — Destructive Capability Assessment (Q1 why + Q5 resources, zero allocation).
 *
 * Before a combatant spends ammunition, leaves cover or calls for ordnance it asks what its weapons can actually do
 * to the target from where it stands:
 *
 *  1. Penetration vs armour: ρ_pen = P_weapon(d) / T_eff(target face).
 *       ρ < 0.65          ineffective: no small-arms waste on heavy armour — designate it (ReconIntelReport + a CAS /
 *                         AT call), pop white smoke, break contact (Centre Peel) or hold the ambush.
 *       0.65 ≤ ρ < 1.05   module hunting: flanks, rear deck, running gear, optics, ERA plates — not the frontal plate.
 *       ρ ≥ 1.05          decisive perforation: high Q3 utility (hull / turret / crew and the spall behind).
 *  2. Structural hardness: a round that beats a wall's T_eff may be fired through it (wall-bang suppression); brick,
 *     concrete and HVM-fence walls are opened with explosive (breaching charge, 30 mm, tank HE) instead of the stack
 *     queueing in a defended doorway.
 *  3. Ordnance proportionality: warhead mass (tntEquivalentKg) and asset rarity against target value and cluster
 *     density — no tactical ballistic missile on a lone scout; heavy barrages on fortified checkpoints, radars,
 *     batteries and massed armour or infantry.
 */
import { ammoOf, penetrationAt, isChemical, MAT_KE, MAT_CE, Mat, wallResidual, AmmoKind } from '../systems/ballistics.ts';
import { ARCHETYPE_OF, Archetype } from './types.ts';
import { SOLDIER_CAPACITY } from './roles.ts';
import { ObsCat } from './intel.ts';

/**
 * Armour profiles live in entities/vehicle-damage.ts (outside the AI's type-checked tree): the game hands the lookup
 * over at start-up (setArmourSource). ERA adds 110 mm vs APFSDS, 380 mm vs HEAT per intact brick (same file).
 */
let armourOfDef: (def: any) => any = () => ({ hull: [10, 8, 8, 6], turret: null, matFront: Mat.RHA, mat: Mat.RHA, era: [0, 0, 0, 0] });
let ERA_KE = 110, ERA_CE = 380;
export function setArmourSource(fn: (def: any) => any, eraKE: number, eraCE: number): void { armourOfDef = fn; ERA_KE = eraKE; ERA_CE = eraCE; }

export const RHO_INEFFECTIVE = 0.65;
export const RHO_DECISIVE = 1.05;
export const Cap = { INEFFECTIVE: 0, MODULE_HUNT: 1, DECISIVE: 2 } as const;
export const CAP_NAMES = ['ineffective', 'module-hunting', 'decisive'];

export const capabilityStats = {
  checks: 0, ineffective: 0, moduleHunt: 0, decisive: 0,
  /** Infantry: small arms held on armour, and what they did instead. */
  smallArmsHeld: 0, designated: 0, smoked: 0, peeled: 0, ambush: 0,
  /** Vehicle gunners: mounts skipped as futile, and mounts used for module hunting. */
  mountsSkipped: 0, mountsModule: 0,
  wallBangs: 0, breachCharges: 0, breachesOpened: 0, breachVehicle: 0,
  ordnanceAccepted: 0, ordnanceDeclined: 0,
};
export function resetCapabilityStats(): void { for (const k in capabilityStats) (capabilityStats as any)[k] = 0; }

/** Per soldier (MM1 capacity): small-arms hold on futile armour until this time, and module-hunting aim. */
export const FUTILE_UNTIL = new Float32Array(SOLDIER_CAPACITY);
export const MODULE_AIM = new Uint8Array(SOLDIER_CAPACITY);
/** This soldier's rocket goes through the flank he sees: he aims at the hull's plate (1) or the turret's (2) (flankAimPoint). */
export const FLANK_AIM = new Uint8Array(SOLDIER_CAPACITY);

export function capClass(rho: number): number { return rho < RHO_INEFFECTIVE ? Cap.INEFFECTIVE : rho < RHO_DECISIVE ? Cap.MODULE_HUNT : Cap.DECISIVE; }

/** Armour face a shooter at (sx, sz) sees: 0 front, 1 side, 2 rear (±40° / ±140° off the hull's heading). */
export function aspectZone(v: any, sx: number, sz: number): number {
  const dx = sx - v.pos.x, dz = sz - v.pos.z, d = Math.hypot(dx, dz) || 1;
  const c = (Math.sin(v.yaw) * dx + Math.cos(v.yaw) * dz) / d;
  return c > 0.766 ? 0 : c < -0.766 ? 2 : 1;
}

/**
 * T_eff (mm RHA-equivalent) of a vehicle's face `zone` against a kinetic or chemical round: the hull and, when it has
 * one, the turret figure times the material multiplier plus intact ERA; the weaker of the two (a shooter picks it).
 * `roof` (top attack: mortars, bomblets, diving rounds) uses the roof figures.
 */
export function teff(def: any, zone: number, chem: boolean, roof = false): number {
  const p = armourOfDef(def), z = roof ? 3 : zone;
  const mul = (zone === 0 && !roof ? (chem ? MAT_CE[p.matFront] : MAT_KE[p.matFront]) : (chem ? MAT_CE[p.mat] : MAT_KE[p.mat]));
  const era = roof ? 0 : chem ? ERA_CE : ERA_KE;
  const eraHull = zone === 0 ? p.era[0] : zone === 1 ? p.era[1] : 0, eraTur = zone === 0 ? p.era[2] : zone === 1 ? p.era[3] : 0;
  let t = p.hull[z] * mul + (eraHull > 0 ? era : 0);
  if (p.turret) t = Math.min(t, p.turret[z] * mul + (eraTur > 0 ? era : 0));
  return Math.max(0.5, t);
}

/** ρ_pen of weapon `weaponId` fired from (sx, sz) at vehicle v (penetration after `dist` m of air). */
export function rhoPen(weaponId: string, dist: number, v: any, sx: number, sz: number, roof = false): number {
  const a = ammoOf(weaponId);
  capabilityStats.checks++;
  const p = penetrationAt(a, dist);
  return p / teff(v.def, aspectZone(v, sx, sz), isChemical(a.kind), roof);
}

/** From this far off the nose or tail (cosine, 33 degrees) a shot at a vehicle's middle goes in through its flank. */
const FLANK_COS = 0.84;

/**
 * ρ_pen through the weaker plate of the flank a shooter at (sx, sz) sees, hull or turret, as the damage code reckons it:
 * the plate is met at a slant, so its thickness counts divided by the sine of his angle off the nose, and reactive
 * blocks still on it count in full (an MBT's turret flank carries none). `out.turret` says which plate. 0 when he sees
 * too little of the flank.
 */
export function rhoFlank(weaponId: string, dist: number, v: any, sx: number, sz: number, out: { turret: number }): number {
  const dx = sx - v.pos.x, dz = sz - v.pos.z, d = Math.sqrt(dx * dx + dz * dz) || 1;
  const c = (Math.sin(v.yaw) * dx + Math.cos(v.yaw) * dz) / d;
  if (c > FLANK_COS || c < -FLANK_COS) return 0;
  const a = ammoOf(weaponId), p = armourOfDef(v.def), chem = isChemical(a.kind), S = v.dmgState;
  const mul = (chem ? MAT_CE[p.mat] : MAT_KE[p.mat]) / Math.sqrt(1 - c * c), era = chem ? ERA_CE : ERA_KE;
  let t = p.hull[1] * mul + ((S ? S.era[1] : p.era[1]) > 0 ? era : 0);
  out.turret = 0;
  if (p.turret) { const u = p.turret[1] * mul + ((S ? S.era[5] : p.era[3]) > 0 ? era : 0); if (u < t) { t = u; out.turret = 1; } }
  return penetrationAt(a, dist) / Math.max(0.5, t);
}

/**
 * Aim point for a rocket through the flank: the middle of the vehicle (its crew and ammunition), at the height of the turret
 * (above the hull line) or of the hull. Aimed at the middle of the plate instead, a slanting jet passes behind the crew.
 */
export function flankAimPoint(v: any, turret: boolean, out: Float32Array): void {
  const h = v.def.half, along = -0.15 * h[2];
  out[0] = v.pos.x + Math.sin(v.yaw) * along; out[1] = v.pos.y + (turret ? 0.68 * h[1] : 0); out[2] = v.pos.z + Math.cos(v.yaw) * along;
}

/** Q5 multiplier on a weapon's utility from ρ: 0 futile, 0.55 module hunting, 1.15 decisive. */
export function rhoUtility(rho: number): number { return rho < RHO_INEFFECTIVE ? 0 : rho < RHO_DECISIVE ? 0.55 : 1.15; }

/** Records one classification in the stats; returns the class. */
export function classify(rho: number): number {
  const c = capClass(rho);
  if (c === Cap.INEFFECTIVE) capabilityStats.ineffective++; else if (c === Cap.MODULE_HUNT) capabilityStats.moduleHunt++; else capabilityStats.decisive++;
  return c;
}

/**
 * Module-hunting aim point on vehicle v for a shooter at (sx, sz) (world, into out[0..2]): the running gear low on the
 * hull side, the engine deck from behind, the optics block from the front.
 */
export function moduleAimPoint(v: any, sx: number, sz: number, out: Float32Array): void {
  const zone = aspectZone(v, sx, sz), h = v.def.half, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  let along = 0, y = -h[1] * 0.6;
  if (zone === 2) { along = -h[2] * 0.6; y = h[1] * 0.35; }            // rear engine deck
  else if (zone === 0) { along = h[2] * 0.2; y = h[1] * 0.95; }        // optics / sights on the turret roof line
  else along = ((v.id & 1) ? 0.55 : -0.55) * h[2];                     // drive sprocket or idler, low on the side
  out[0] = v.pos.x + fx * along; out[1] = v.pos.y + y; out[2] = v.pos.z + fz * along;
}

// ------------------------------------------------------------------ structures

/** Wall-bang: does weapon `weaponId` at `dist` m beat a packed obstacle (propArmour / buildingArmour) at cos θ? */
export function canWallBang(packed: number, weaponId: string, dist: number, cosT: number): boolean {
  if (!packed) return false;
  const a = ammoOf(weaponId);
  return wallResidual(packed, penetrationAt(a, dist), cosT, isChemical(a.kind)) > 0;
}

/** Explosive (kg TNT) a deliberate breach of a wall of this packed material needs; 0 when small arms go through. */
export function breachChargeKg(packed: number): number {
  const mat = packed >>> 16, cm = packed & 0xffff;
  if (mat === Mat.TIMBER || mat === Mat.TENT || mat === Mat.GLASS) return 0;
  if (mat === Mat.CONCRETE) return 1.2 + cm * 0.04;   // HVM fence / reinforced concrete
  if (mat === Mat.EARTH) return 2 + cm * 0.02;
  return 0.6 + cm * 0.03;                             // brick masonry, steel sheet
}

/** tntEquivalentKg of one round of a weapon (its ammunition profile's filler). */
export function tntOf(weaponId: string): number { return ammoOf(weaponId).tnt; }
/** Breaching rounds against a packed wall: 30 mm-class HE-I, HE shells, tank and missile rounds. */
export function canBreach(weaponId: string, packed: number): boolean {
  const a = ammoOf(weaponId);
  if (!packed) return false;
  // Autocannon HE-I bursts (≥ 20 g filler) chew a hole in a few rounds; HE shells; tank and missile rounds.
  if (a.kind === AmmoKind.APHE) return a.tnt >= 0.02;
  if (a.kind === AmmoKind.HE) return a.tnt >= 0.3;
  return (a.kind === AmmoKind.APFSDS || a.kind === AmmoKind.HEAT) && a.p0 >= 400;
}

// ------------------------------------------------------------------ ordnance proportionality

/** Rarity class of an indirect-fire round by its filler: 0 tube / light rocket, 1 MLRS, 2 heavy (TBM, Hurricane, bombs). */
export function ordnanceClass(tntKg: number): number { return tntKg >= 80 ? 2 : tntKg >= 18 ? 1 : 0; }
export const ORDNANCE_NAMES = ['tube / light rocket', 'MLRS', 'heavy (TBM / heavy rocket / bomb)'];
/** Minimum target value per class (a squad-sized cluster is ~6; a lone scout 1). */
export const ORDNANCE_MIN_VALUE = [1, 4, 9];

/**
 * Value of what side `team` knows to be at (x, z): its ObservationBoard records within r, each weighted by category
 * (infantry 1, AT team 1.5, light vehicle 2.5, armour 5, aircraft 3) times the record's estimated strength, plus
 * high-value vehicle types seen there (radars / SAMs, artillery batteries: +6) and a fortified enemy checkpoint (+5).
 */
export function targetValue(game: any, board: any, team: number, x: number, z: number, r: number, time: number): number {
  let v = 0;
  const S = game.soldiers.length, V = game.vehicles.list;
  for (let i = 0; i < board.cap; i++) {
    if (board.team[i] !== team || time - board.last[i] > 60) continue;
    if ((board.x[i] - x) ** 2 + (board.z[i] - z) ** 2 > r * r) continue;
    const c = board.cat[i], n = Math.max(1, board.idN[i]);
    v += n * (c === ObsCat.ARMOUR ? 5 : c === ObsCat.LIGHT_VEHICLE ? 2.5 : c === ObsCat.AIR ? 3 : c === ObsCat.AT_INFANTRY ? 1.5 : 1);
    if (c === ObsCat.ARMOUR || c === ObsCat.LIGHT_VEHICLE) {
      const base = i * 12;
      for (let k = 0; k < board.idN[i] && k < 12; k++) {
        const id = board.ids[base + k];
        if (id < S) continue;
        const ve = V[id - S];
        const arch = ve ? ARCHETYPE_OF[ve.def.type] : -1;
        if (arch === Archetype.SAM || arch === Archetype.MLRS || arch === Archetype.HOWITZER || arch === Archetype.SPAAG) v += 6;
      }
    }
  }
  const cps = game.fieldOps && game.fieldOps.cps && game.fieldOps.cps.list;
  if (cps) for (const cp of cps) if (cp && cp.team !== team && !cp.dead && (cp.x - x) ** 2 + (cp.z - z) ** 2 < r * r) { v += 5; break; }
  return v;
}

/** Q3 for a fire mission: is a round of this filler proportionate to the target value? 1 yes, 0.2 no. */
export function ordnanceProportionate(tntKg: number, value: number): number {
  const ok = value >= ORDNANCE_MIN_VALUE[ordnanceClass(tntKg)];
  if (ok) capabilityStats.ordnanceAccepted++; else capabilityStats.ordnanceDeclined++;
  return ok ? 1 : 0.2;
}

export function capabilitySummary(): string {
  const s = capabilityStats;
  return `ρ checks ${s.checks} (ineffective ${s.ineffective}, module ${s.moduleHunt}, decisive ${s.decisive}); small arms held ${s.smallArmsHeld} ` +
    `(designate ${s.designated}, smoke ${s.smoked}, peel ${s.peeled}, ambush ${s.ambush}); mounts skipped ${s.mountsSkipped}, module ${s.mountsModule}; ` +
    `wall-bangs ${s.wallBangs}; breach charges ${s.breachCharges}, opened ${s.breachesOpened} (vehicle ${s.breachVehicle}); ` +
    `ordnance accepted ${s.ordnanceAccepted}, declined ${s.ordnanceDeclined}`;
}
