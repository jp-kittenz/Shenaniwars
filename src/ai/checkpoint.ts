/**
 * Checkpoints (Milestone 4): uncapturable, lootable, destructible "little flags". Each combines one primary
 * function with one or two secondaries; which ones is decided by need, place and a five-axis trait evaluator —
 * there is no table of banned pairs: a contradictory pairing (a blockade that doubles as a POW camp) simply fails
 * its utility gate, unless a side is trapped in a shrinking pocket, where desperation overrides depth.
 * Pure data and functions (unit-tested); the runtime is src/systems/checkpoints.js.
 */

export const CpFn = {
  BLOCKADE: 0, QUICK_STOP: 1, ROUTING: 2, SUPPLY_DEPOT: 3, MEDICAL_CENTER: 4, RELIEF_ZONE: 5, ASSEMBLY_ZONE: 6, RECON: 7,
  INTELLIGENCE_GATHERING: 8, COMMUNICATION: 9, POW_CAMP: 10,
} as const;
export const CP_FN_NAMES = ['BLOCKADE', 'QUICK_STOP', 'ROUTING', 'SUPPLY_DEPOT', 'MEDICAL_CENTER', 'RELIEF_ZONE', 'ASSEMBLY_ZONE', 'RECON',
  'INTELLIGENCE_GATHERING', 'COMMUNICATION', 'POW_CAMP'];
export const CP_FN_COUNT = 11;
export const MAX_CHECKPOINTS = 24;

/**
 * Five continuous traits per function (0..1): combatExposure, signature, vulnerability, securityDemand,
 * idealDepth (0 frontline … 1 deep rear).
 */
export const TRAITS: readonly (readonly number[])[] = [
  /* BLOCKADE               */ [0.95, 0.6, 0.25, 0.5, 0.1],
  /* QUICK_STOP             */ [0.5, 0.4, 0.45, 0.25, 0.35],
  /* ROUTING                */ [0.45, 0.35, 0.4, 0.3, 0.4],
  /* SUPPLY_DEPOT           */ [0.35, 0.55, 0.65, 0.7, 0.6],
  /* MEDICAL_CENTER         */ [0.2, 0.45, 0.85, 0.55, 0.65],
  /* RELIEF_ZONE            */ [0.4, 0.4, 0.5, 0.45, 0.45],
  /* ASSEMBLY_ZONE          */ [0.45, 0.6, 0.5, 0.5, 0.35],
  /* RECON                  */ [0.6, 0.2, 0.55, 0.3, 0.15],
  /* INTELLIGENCE_GATHERING */ [0.3, 0.35, 0.6, 0.65, 0.7],
  /* COMMUNICATION          */ [0.3, 0.85, 0.6, 0.6, 0.6],
  /* POW_CAMP               */ [0.1, 0.4, 0.9, 0.9, 0.9],
];
const EXP = 0, SIG = 1, VUL = 2, SEC = 3, DEP = 4;

/**
 * Utility of a secondary function alongside a primary at a site of a given depth. Penalties:
 *   exposureHazard = max(0, primary.combatExposure − (1 − secondary.vulnerability)) × 1.8
 *   depthSpread    = |primary.idealDepth − secondary.idealDepth| × 1.4
 * plus the secondary's own misfit to the site depth and the security it would demand. In a collapsing pocket
 * (pocketCompression > 0.85) depth stops mattering.
 */
export function pairUtility(primary: number, secondary: number, siteDepth: number, need: number, pocketCompression: number): number {
  if (primary === secondary) return -1;
  const P = TRAITS[primary], S = TRAITS[secondary];
  const exposureHazard = Math.max(0, P[EXP] - (1 - S[VUL])) * 1.8;
  const desperate = pocketCompression > 0.85;
  const depthSpread = desperate ? 0 : Math.abs(P[DEP] - S[DEP]) * 1.4;
  const misfit = desperate ? 0 : Math.abs(S[DEP] - siteDepth) * 0.8;
  return 0.6 + 0.6 * need - (desperate ? exposureHazard * 0.2 : exposureHazard) - depthSpread - misfit - 0.15 * S[SEC] - 0.1 * S[SIG] * (1 - siteDepth);
}

/** Utility of a primary function at a site: need for it, and how well the site's depth suits it. */
export function primaryUtility(fn: number, siteDepth: number, need: number): number {
  return 0.3 + 0.8 * need - Math.abs(TRAITS[fn][DEP] - siteDepth) * 0.9;
}

/** Needs the runtime measures (0..1 each), indexed by function. */
export interface SiteNeeds { [fn: number]: number }

/**
 * Chooses the functions of a new checkpoint: the best primary, then up to two secondaries that clear 0.5.
 * @param needs per-function need 0..1 @returns [primary, secondary1 (-1), secondary2 (-1)]
 */
export function chooseFunctions(siteDepth: number, needs: ArrayLike<number>, pocketCompression: number, out: Int8Array): Int8Array {
  let p = 0, pu = -1e9;
  for (let f = 0; f < CP_FN_COUNT; f++) { const u = primaryUtility(f, siteDepth, needs[f] || 0); if (u > pu) { pu = u; p = f; } }
  out[0] = p; out[1] = -1; out[2] = -1;
  let k = 1;
  for (let pass = 0; pass < 2; pass++) {
    let best = -1, bu = 0.5;
    for (let f = 0; f < CP_FN_COUNT; f++) {
      if (f === p || f === out[1]) continue;
      let u = pairUtility(p, f, siteDepth, needs[f] || 0, pocketCompression);
      if (k === 2) u = Math.min(u, pairUtility(out[1], f, siteDepth, needs[f] || 0, pocketCompression));
      if (u > bu) { bu = u; best = f; }
    }
    if (best < 0) break;
    out[k++] = best;
  }
  return out;
}

// ---------------------------------------------------------------- 31-asset catalogue

export const Asset = {
  // Tents (4)
  MEDICAL_TENT: 0, MILITARY_TENT: 1, VEHICLE_TENT: 2, COMMAND_TENT: 3,
  // Fences (4)
  ANTI_CLIMB_FENCE: 4, HVM_FENCE: 5, SANDBAGS: 6, NO_FENCE: 7,
  // Functionals (14)
  SUPPLY_ZONE: 8, EXTRACTION_AREA: 9, HMG: 10, WATCHTOWER: 11, GATES: 12, VEHICLE_PARKING: 13, ASSEMBLY_AREA: 14, HELIPAD: 15,
  LIGHTS: 16, ATGM_POD: 17, SPOTLIGHT: 18, RADAR: 19, DROP_OFF_ZONE: 20, CARVED_PATHWAYS: 21,
  // Decors (9)
  FLAGPOLE: 22, BARBED_WIRE: 23, DRYING_STAND: 24, DINING_TABLE: 25, ANTENNA: 26, WIRES: 27, PLANKS: 28, CLOTHS: 29, BOXES: 30,
} as const;
export const ASSET_COUNT = 31;
export const ASSET_NAMES = ['Medical Tent', 'Ordinary Military Tent', 'Vehicle Tent', 'Command Tent', 'Anti-climb Fences', 'HVM Fences', 'Sandbags', 'None',
  'Supply Zone', 'Extraction Area', "HMG's", 'Small Watchtowers', 'Gates', 'Vehicle Parking', 'Small Assembly Area', 'Small Helipads', 'Lights', 'ATGM pods',
  'Spotlights', 'Small RADAR appliances', 'Drop-off Zone', 'Carved Pathways', 'Flagpole with factions flag', 'Barbed wires', 'Uniform drying stand',
  'Small dining tables', 'Antennas', 'Wires connecting to eachother', 'Planks', 'Cloths', 'Boxes'];
/** Major structures sit on an earth / timber / sandbag plinth down to the footprint's lowest corner. */
export const MAJOR = new Set<number>([Asset.MEDICAL_TENT, Asset.MILITARY_TENT, Asset.VEHICLE_TENT, Asset.COMMAND_TENT, Asset.WATCHTOWER, Asset.HELIPAD, Asset.RADAR]);

const A = Asset;
/** Functional assets each function brings (tents included). */
const FN_ASSETS: readonly (readonly number[])[] = [
  /* BLOCKADE   */ [A.GATES, A.HMG, A.ATGM_POD, A.SPOTLIGHT, A.MILITARY_TENT],
  /* QUICK_STOP */ [A.GATES, A.VEHICLE_PARKING, A.MILITARY_TENT, A.LIGHTS],
  /* ROUTING    */ [A.GATES, A.CARVED_PATHWAYS, A.LIGHTS, A.VEHICLE_PARKING],
  /* SUPPLY     */ [A.SUPPLY_ZONE, A.VEHICLE_TENT, A.DROP_OFF_ZONE, A.VEHICLE_PARKING],
  /* MEDICAL    */ [A.MEDICAL_TENT, A.EXTRACTION_AREA, A.HELIPAD, A.LIGHTS],
  /* RELIEF     */ [A.MILITARY_TENT, A.ASSEMBLY_AREA, A.SUPPLY_ZONE],
  /* ASSEMBLY   */ [A.ASSEMBLY_AREA, A.COMMAND_TENT, A.VEHICLE_PARKING],
  /* RECON      */ [A.WATCHTOWER, A.SPOTLIGHT, A.RADAR],
  /* INTEL      */ [A.COMMAND_TENT, A.ANTENNA, A.RADAR],
  /* COMM       */ [A.ANTENNA, A.RADAR, A.COMMAND_TENT],
  /* POW_CAMP   */ [A.MILITARY_TENT, A.WATCHTOWER, A.SPOTLIGHT, A.GATES],
];
const DECOR = [A.FLAGPOLE, A.BARBED_WIRE, A.DRYING_STAND, A.DINING_TABLE, A.ANTENNA, A.WIRES, A.PLANKS, A.CLOTHS, A.BOXES];

/** Fence by security demand and exposure (anti-climb for camps, HVM for front blockades, sandbags otherwise). */
export function fenceFor(primary: number, secondaries: ArrayLike<number>): number {
  if (primary === CpFn.POW_CAMP || secondaries[0] === CpFn.POW_CAMP) return A.ANTI_CLIMB_FENCE;
  if (TRAITS[primary][EXP] >= 0.9) return A.HVM_FENCE;
  if (TRAITS[primary][SEC] >= 0.5 || TRAITS[primary][EXP] >= 0.45) return A.SANDBAGS;
  return A.NO_FENCE;
}

/** Asset list of a checkpoint: functionals of its functions (deduplicated), its fence, the flagpole and decor. */
export function assetsFor(primary: number, sec: ArrayLike<number>, h: number): number[] {
  const out: number[] = [];
  const add = (a: number): void => { if (!out.includes(a)) out.push(a); };
  for (const a of FN_ASSETS[primary]) add(a);
  for (let i = 0; i < sec.length; i++) if (sec[i] >= 0) for (const a of FN_ASSETS[sec[i]].slice(0, 2)) add(a);
  add(fenceFor(primary, sec));
  add(A.FLAGPOLE);
  const n = 3 + Math.floor(h * 3);
  for (let i = 0; i < n; i++) add(DECOR[(i * 4 + Math.floor(h * 9)) % DECOR.length]);
  return out;
}

/**
 * Q1–Q5 for looting a checkpoint whose defenders are gone: why (defenders eliminated / routed), need (anything
 * left: crates, fuel, dossiers), benefit (we are short of something), outcome (no counter-attack inside the next
 * minute), resources (enough of us there).
 */
export function lootAnswers(defenders: number, stock: number, ourNeed: number, counterEta: number, looters: number, out: Float32Array): Float32Array {
  out[0] = defenders === 0 ? 1 : 0;
  out[1] = stock > 0 ? 1 : 0.4;
  out[2] = Math.min(1, 0.4 + ourNeed);
  out[3] = counterEta > 60 ? 1 : 0.3;
  out[4] = looters >= 2 ? 1 : 0;
  return out;
}

/** After looting: repurpose (hold it as ours) when it is on our side of the front, else demolish it. */
export function repurposeOrDemolish(depthForUs: number, holdForce: number): boolean { return depthForUs > 0.35 && holdForce >= 3; }
