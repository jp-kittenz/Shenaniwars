/**
 * Milestone 5 quality-tier matrix (LOW budget Android / MEDIUM default APK / HIGH flagship & desktop).
 * Only visuals scale with the tier: ballistics, voxel cover and navigation, and every AI decision are identical.
 */
export const QUALITY_TIERS = /** @type {const} */ ({
  LOW: { lod: [90, 300], rebakeMs: 0.2, debrisDynamic: 40, debrisStatic: 1000, wrecks: 36, gear: 128, plumeSites: 10, plumeHeight: 220, plumeQuads: 0.5, softPlume: false },
  MEDIUM: { lod: [140, 450], rebakeMs: 0.3, debrisDynamic: 80, debrisStatic: 2000, wrecks: 54, gear: 128, plumeSites: 18, plumeHeight: 300, plumeQuads: 1, softPlume: false },
  HIGH: { lod: [180, 550], rebakeMs: 0.35, debrisDynamic: 120, debrisStatic: 3000, wrecks: 72, gear: 128, plumeSites: 32, plumeHeight: 400, plumeQuads: 1, softPlume: true },
});

/** @param {string} q 'low' | 'medium' | 'high' (URL / settings) → tier key. */
export function tierKey(q) {
  const k = String(q || 'medium').toUpperCase();
  return k === 'LOW' || k === 'HIGH' ? k : 'MEDIUM';
}

/** @param {any} game */
export function tierOf(game) { return QUALITY_TIERS[(game && game.qualityTier) || 'MEDIUM']; }
