/**
 * Entitlements (M1: stubs wired into the faction / map selection, radio nameframes, emblems and replay metadata).
 * Cosmetic and content unlocks; nothing is sold or checked against a server yet. FREE_BASE is always owned;
 * everything else is off by default. For testing, `?ent=nameframe,emblem` (or `?ent=all`) turns entitlements on
 * for the session. Content packs only gate selection: MM2/MM3 content stays quarantined whatever is owned.
 */
export const Entitlement = {
  /** Special Nameframe: a decorated border on the player's radio cards and name tag. */
  SPECIAL_NAMEFRAME: 'nameframe',
  /** "Sparks of the Cave" emblem. */
  SPARKS_OF_THE_CAVE_EMBLEM: 'emblem',
  /** Special Badge (profile / scoreboard). */
  SPECIAL_BADGE: 'badge',
  /** The base game: Pampalona, Torsa and the island. Always owned. */
  FREE_BASE: 'base',
  /** Closed-test access (MM2: Maiandros, the Maiandrian Demo Group, City of Vierris). */
  CLOSED_TESTER: 'tester',
  /** Maiandros faction pack (incl. the Maiandrian Demo Group). */
  PACK_MAIANDROS: 'pack_maiandros',
  /** City of Vierris map pack. */
  PACK_VIERRIS: 'pack_vierris',
  /** MM3 content packs (factions, maps, naval). */
  PACK_MM3_FACTIONS: 'pack_mm3_factions',
  PACK_MM3_MAPS: 'pack_mm3_maps',
  PACK_MM3_NAVAL: 'pack_mm3_naval',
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
export function hasEntitlement(id: EntitlementId): boolean { if (id === Entitlement.FREE_BASE) return true; const o = load(); return o.has('all') || o.has(id); }

/** Owned entitlement ids (sorted; for replay metadata). */
export function ownedEntitlements(): string[] {
  const out: string[] = [];
  for (const k in Entitlement) { const id = (Entitlement as any)[k] as EntitlementId; if (hasEntitlement(id)) out.push(id); }
  return out.sort();
}

/** CSS class of the player's nameframe on radio cards ('' without one). */
export function nameframeClass(): string { return hasEntitlement(Entitlement.SPECIAL_NAMEFRAME) ? 'nf-special' : ''; }

/** Emblem / badge glyphs for the HUD (null without the entitlement). */
export function emblem(): string | null { return hasEntitlement(Entitlement.SPARKS_OF_THE_CAVE_EMBLEM) ? '✦' : null; }
export function badge(): string | null { return hasEntitlement(Entitlement.SPECIAL_BADGE) ? '★' : null; }

/** Can content gated by `id` be selected? A closed tester may select the closed-test packs. */
export function canSelect(id: EntitlementId): boolean {
  if (hasEntitlement(id)) return true;
  return (id === Entitlement.PACK_MAIANDROS || id === Entitlement.PACK_VIERRIS) && hasEntitlement(Entitlement.CLOSED_TESTER);
}
