/**
 * MM1 entitlements (stubs). Cosmetic and content unlocks the UI can already ask about; nothing is sold or checked
 * against a server yet. Everything is off by default; for testing, `?ent=nameframe,emblem` (or `?ent=all`) turns
 * entitlements on for the session. No gameplay system reads these.
 */
export const Entitlement = {
  /** Special Nameframe: a decorated border on the player's radio cards and name tag. */
  SPECIAL_NAMEFRAME: 'nameframe',
  /** "Sparks of the Cave" emblem. */
  SPARKS_OF_THE_CAVE_EMBLEM: 'emblem',
  /** Special Badge (profile / scoreboard). */
  SPECIAL_BADGE: 'badge',
  /** Expansion factions (future). */
  EXPANSION_FACTIONS: 'factions',
  /** Expansion maps (future). */
  EXPANSION_MAPS: 'maps',
} as const;
export type EntitlementId = typeof Entitlement[keyof typeof Entitlement];

let owned: Set<string> | null = null;
function load(): Set<string> {
  if (owned) return owned;
  owned = new Set();
  try {
    const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '').get('ent');
    if (q) for (const k of q.split(',')) owned.add(k.trim());
  } catch { /* no location (tests) */ }
  return owned;
}

/** Does the player own entitlement `id`? (stub: URL flag only) */
export function hasEntitlement(id: EntitlementId): boolean { const o = load(); return o.has('all') || o.has(id); }

/** CSS class of the player's nameframe on radio cards ('' without one). */
export function nameframeClass(): string { return hasEntitlement(Entitlement.SPECIAL_NAMEFRAME) ? 'nf-special' : ''; }

/** Emblem / badge glyphs for the HUD (null without the entitlement). */
export function emblem(): string | null { return hasEntitlement(Entitlement.SPARKS_OF_THE_CAVE_EMBLEM) ? '✦' : null; }
export function badge(): string | null { return hasEntitlement(Entitlement.SPECIAL_BADGE) ? '★' : null; }

/** Expansion content gates (stubs). */
export function expansionFactions(): boolean { return hasEntitlement(Entitlement.EXPANSION_FACTIONS); }
export function expansionMaps(): boolean { return hasEntitlement(Entitlement.EXPANSION_MAPS); }
