/**
 * Social fabric and observation-gated reputation (Milestone 4): pure functions, unit-tested. The runtime that
 * keeps the typed arrays and feeds them battlefield events is src/systems/social.js.
 *
 * Bonds: every soldier keeps up to 12 squadmate slots with four tracks — affinity (−100..100), trust (0..100),
 * gratitude debt (0..100) and shared exposure (0..255 s of fighting side by side under fire). Tiers emerge from
 * the tracks; nothing pairs soldiers by script.
 *
 * Reputation: an enemy earns reputation in a squad's memory only through what its members actually observed —
 * a direct sighting, a muzzle flash / tracer origin / scope glint in the incoming shot's cone, or a recon relay.
 * An unobserved kill leaves a directional danger cone and no name.
 */

export const BOND_SLOTS = 12;

export const BondTier = { STRANGER: 0, COMRADE: 1, BATTLE_BUDDY: 2, SWORN: 3, STRAINED: 4 } as const;
export const BOND_TIER_NAMES = ['stranger', 'comrade', 'battle buddy', 'sworn brothers', 'strained'];

/** Tier of a bond from its four tracks. Strain overrides friendship; a life debt overrides everything else. */
export function bondTier(affinity: number, trust: number, gratitude: number, exposure: number): number {
  if (affinity < -30 || trust < 20) return BondTier.STRAINED;
  if (gratitude >= 65 || (affinity >= 80 && trust >= 85)) return BondTier.SWORN;
  if (affinity >= 55 && trust >= 70 && exposure >= 60) return BondTier.BATTLE_BUDDY;
  if (exposure >= 20 && trust >= 50) return BondTier.COMRADE;
  return BondTier.STRANGER;
}

/** Starting affinity of two new squadmates: 0..15, less for clashing temperaments (0 cautious … 1 bold). */
export function initialAffinity(temperA: number, temperB: number, h: number): number {
  return Math.round(15 * h - 12 * Math.abs(temperA - temperB));
}

export const BondEvent = {
  /** Seconds side by side under fire (per second). */
  SHARED_FIRE: 0,
  /** Watched the mate cover his move (per second). */
  COVERED_ME: 1,
  /** The mate panicked / ran during an assault. */
  MATE_FLED: 2,
  /** The mate dragged me out of the fire lane. */
  DRAGGED_ME: 3,
  /** The mate brought me back with CPR. */
  CPR_ME: 4,
  /** The mate treated my wounds. */
  HEALED_ME: 5,
  /** The mate killed the man about to finish me while I was down. */
  SAVED_ME: 6,
  /** The mate's rounds came close to me (friendly-fire near miss). */
  NEAR_MISS: 7,
  /** The mate shared ammunition / bandages when I ran low. */
  SHARED: 8,
} as const;

/**
 * Track deltas for one event, written into out = [affinity, trust, gratitude, exposure].
 * @param k event strength (seconds for the per-second events, 1 for one-off events)
 */
export function bondDelta(event: number, k: number, out: Float32Array): Float32Array {
  out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 0;
  switch (event) {
    case BondEvent.SHARED_FIRE: out[0] = 0.25 * k; out[1] = 0.15 * k; out[3] = k; break;
    case BondEvent.COVERED_ME: out[1] = 0.6 * k; out[0] = 0.1 * k; break;
    case BondEvent.MATE_FLED: out[1] = -12 * k; out[0] = -6 * k; break;
    case BondEvent.DRAGGED_ME: out[2] = 66 * k; out[1] = 15 * k; out[0] = 20 * k; break;
    case BondEvent.CPR_ME: out[2] = 70 * k; out[1] = 12 * k; out[0] = 25 * k; break;
    case BondEvent.HEALED_ME: out[2] = 15 * k; out[1] = 4 * k; out[0] = 5 * k; break;
    case BondEvent.SAVED_ME: out[2] = 45 * k; out[1] = 10 * k; out[0] = 15 * k; break;
    case BondEvent.NEAR_MISS: out[1] = -6 * k; out[0] = -8 * k; break;
    case BondEvent.SHARED: out[1] = 5 * k; out[0] = 4 * k; break;
  }
  return out;
}

/** Suppression resistance a soldier draws from his best bond within reach (COMRADE +6 %, closer bonds more). */
export function bondSteadiness(tier: number, dist: number): number {
  if (tier === BondTier.STRAINED || tier === BondTier.STRANGER) return 0;
  const r = tier === BondTier.COMRADE ? 15 : 20;
  if (dist > r) return 0;
  return tier === BondTier.COMRADE ? 0.06 : tier === BondTier.BATTLE_BUDDY ? 0.1 : 0.14;
}

/**
 * Reaction to witnessing (or discovering) a close friend's death: VENGEANCE for a bold soldier with morale left,
 * GRIEF for a shaken / exhausted one. @returns [kind (1 vengeance, 2 grief, 0 none), duration s]
 */
export function bereavement(tier: number, temper: number, morale: number, hp: number, killerKnown: boolean, h: number, out: Float32Array): Float32Array {
  out[0] = 0; out[1] = 0;
  if (tier !== BondTier.BATTLE_BUDDY && tier !== BondTier.SWORN) return out;
  const courage = temper * 0.6 + morale * 0.3 + hp * 0.1;
  if (courage > 0.55 && killerKnown) { out[0] = 1; out[1] = 18 + 7 * h; }
  else { out[0] = 2; out[1] = 10 + 5 * h; }
  return out;
}

// ---------------------------------------------------------------- observation-gated attribution

export const Attrib = { NONE: 0, VISUAL: 1, SIGNATURE: 2, RELAY: 3 } as const;
export const ATTRIB_NAMES = ['unobserved', 'direct sighting', 'muzzle flash / tracer / glint', 'recon relay'];

/**
 * Confidence with which one ally can attribute an attack to the attacker.
 * @param sawAttacker ally's perception has the attacker in sight right now
 * @param optics 0..1 optics quality (scope, binoculars, vehicle sights)
 * @param signature attacker gave himself away (muzzle flash, tracer, scope glint) this moment
 * @param coneCos cosine between the ally's line to the signature and the incoming shot's line (1 = same line)
 * @param relay a recon report names the attacker (its confidence, 0 none)
 * @param smoke 0..1 smoke / darkness between the ally and the attacker
 * @returns [confidence 0..1, method]
 */
export function attribution(sawAttacker: boolean, optics: number, signature: boolean, coneCos: number, relay: number, smoke: number, out: Float32Array): Float32Array {
  let c = 0, m: number = Attrib.NONE;
  if (sawAttacker) { c = 0.85 + 0.15 * optics; m = Attrib.VISUAL; }
  // A flash within a 15° cone of the incoming fire (cos 15° ≈ 0.966).
  if (signature && coneCos > 0.966) { const s = 0.45 + 0.3 * (coneCos - 0.966) / 0.034; if (s > c) { c = s; m = Attrib.SIGNATURE; } }
  if (relay > 0) { const r = 0.7 + 0.2 * Math.min(1, relay); if (r > c) { c = r; m = Attrib.RELAY; } }
  c *= 1 - 0.7 * Math.min(1, smoke);
  out[0] = c; out[1] = c < 0.3 ? Attrib.NONE : m;
  return out;
}

/** Reputation impacts of observed events. */
export const RepEvent = { ALLY_KILL: 28, BUDDY_KILL: 45, VEHICLE_KILL: 35, PINNING: 12 } as const;
export const NEMESIS_REP = 75;
/** Reputation decay per second once the enemy has been out of sight for more than 45 s. */
export const REP_DECAY = 0.35, REP_MEMORY = 45;

/** Reputation gain of one observed event (below 0.3 confidence nothing is attributed). */
export function repGain(impact: number, confidence: number): number { return confidence < 0.3 ? 0 : impact * confidence; }
