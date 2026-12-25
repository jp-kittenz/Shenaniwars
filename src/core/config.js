import { TeamSlots } from './manifests.ts';
/**
 * Global tunables. Everything gameplay- or budget-related lives here so that
 * balancing never requires touching system code.
 */

/**
 * @typedef {Object} QualityTier
 * @property {number} maxPixelRatio  Upper bound for the dynamic-resolution scaler.
 * @property {number} minPixelRatio  Lower bound for the dynamic-resolution scaler.
 * @property {number} cascades       CSM cascade count (0 = shadows off).
 * @property {number} shadowMapSize  Per-cascade shadow map resolution.
 * @property {number} shadowFar      Max shadow distance in metres.
 * @property {boolean} post          Enables the HDR post chain (bloom/grade/vignette).
 * @property {boolean} ssao          Depth-based ambient occlusion in the composite pass.
 * @property {number} msaa           MSAA samples on the scene target.
 * @property {boolean} antialias     Multisampled canvas (only the tier without the post chain draws straight to it).
 * @property {number} viewDist       Camera far plane (the far landscape reaches it).
 * @property {number} hiLodDist      Distance under which chunks use full detail.
 * @property {number} chunkDist      Detailed (streamed) terrain / props / buildings out to here; the far landscape beyond.
 * @property {number} particles      Particle pool capacity.
 */

/** @type {Record<'low'|'medium'|'high', QualityTier>} */
export const QUALITY = {
  low: {
    maxPixelRatio: 1.25, minPixelRatio: 0.85, cascades: 0, shadowMapSize: 512, shadowFar: 0,
    post: false, ssao: false, msaa: 0, antialias: true, viewDist: 2400, chunkDist: 480, hiLodDist: 110, particles: 512,
  },
  medium: {
    maxPixelRatio: 1.5, minPixelRatio: 0.85, cascades: 2, shadowMapSize: 2048, shadowFar: 160,
    post: true, ssao: false, msaa: 2, antialias: false, viewDist: 3000, chunkDist: 600, hiLodDist: 150, particles: 1024,
  },
  high: {
    maxPixelRatio: 2, minPixelRatio: 1.5, cascades: 3, shadowMapSize: 2048, shadowFar: 170,
    post: true, ssao: true, msaa: 4, antialias: false, viewDist: 3400, chunkDist: 680, hiLodDist: 200, particles: 2048,
  },
};

export const CONFIG = {
  seed: 20261,
  fixedDt: 1 / 60,
  world: {
    size: 5000,       // metres, square, centred on origin: the terrain / navigation grid (the 8 km² island, NOVEMBER, PAPA)
    /** The sea (metres, square, centred on origin): 20 km² of water round the islands (8.8 km² of land). Beyond the grid the seabed
     *  is the grid edge's (deep, flat); ships, swimmers and boats may go anywhere inside it. */
    seaSize: 5370,
    heightRes: 2,     // metres per heightmap sample
    chunkSize: 64,    // metres per streaming chunk
    navCell: 2,       // metres per navigation cell (fine enough for doorways)
    waterLevel: 0,
  },
  /** Team slots 0..1 bound from the faction manifests (src/core/manifests.ts). */
  teams: TeamSlots.slice(0, 2).map((t) => ({ name: t.faction.teamName, color: t.faction.colour, css: t.faction.css, faction: t.faction.id })),
  match: {
    /** Soldiers per side, the human included. `?bots=N` overrides it for testing. */
    soldiersPerTeam: 250,
    tickets: 900,
    captureRadius: 16,
    captureTime: 9,       // seconds for one uncontested soldier to flip a neutral flag
    bleedInterval: 4,     // seconds per ticket bled from the team holding fewer flags
    respawnTime: 5,
    vehicleRespawnTime: 35,
    squadSize: 4,
    /** Aircraft leaving this distance beyond the island edge are lost. */
    airLimit: 330,
  },
  soldier: {
    walkSpeed: 4.6,
    sprintSpeed: 7.2,
    radius: 0.42,
    eyeHeight: 1.62,
    jumpSpeed: 5.2,
    gravity: 15,
    health: 100,
    regenDelay: 6,
    regenRate: 12,
  },
  ai: {
    thinkInterval: 0.22,
    viewRange: 170,
    fovCos: Math.cos((115 * Math.PI) / 360), // half-angle of a 115° cone
    hearRange: 90,
    pathsPerFrame: 6,
    /** Milliseconds of A* allowed per frame (at least one request always runs). */
    pathBudgetMs: 1.6,
    damageVsPlayer: 0.55,
  },
};

/** Collision groups (Rapier 16/16 bit membership/filter). */
export const GROUP = {
  WORLD: 0x0001,
  VEHICLE: 0x0002,
  WRECK: 0x0004,
  /** The terrain heightfield (inside the vehicles' 0xfff0 filter; line-of-sight checks march it in JS instead). */
  TERRAIN: 0x0010,
};

/**
 * What phones and tablets change in each tier: no multisampling and no ambient occlusion, whichever tier the menu picks
 * (both cost fill rate and heat), and a lower resolution range on HIGH.
 * @type {Record<'low'|'medium'|'high', Partial<QualityTier>>}
 */
const MOBILE_QUALITY = {
  low: { antialias: false },
  medium: { msaa: 0 },
  high: { maxPixelRatio: 1.5, minPixelRatio: 1, msaa: 0, ssao: false },
};

/**
 * How many fixed physics steps a slow frame may catch up with at most; `?substeps=N` (1..4) to compare on a device.
 * The whole game's clock is held to it: below 60 / N frames a second everything, men, vehicles, ships and timers, runs in
 * slow motion together, and every frame has less to do.
 */
export const MAX_SUBSTEPS = 4;
/**
 * The limit a device starts with: 2 on phones and tablets, where four steps in a slow frame make the next one slower still;
 * 4 elsewhere. MAX STEPS in the pause menu changes it. @param {boolean} [mobile]
 */
export function defaultSubsteps(mobile = isMobileDevice()) { return mobile ? 2 : MAX_SUBSTEPS; }
/** @returns {number} 0: not asked for */
export function chosenSubsteps() {
  const n = parseInt((typeof location !== 'undefined' && new URLSearchParams(location.search).get('substeps')) || '', 10);
  return n >= 1 ? Math.min(MAX_SUBSTEPS, n) : 0;
}

/** Phone or tablet (iPadOS calls itself a Macintosh, with touch). ?profile=mobile|desktop overrides, for testing. */
export function isMobileDevice() {
  const forced = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('profile') : null;
  if (forced === 'mobile' || forced === 'desktop') return forced === 'mobile';
  const nav = typeof navigator !== 'undefined' ? navigator : /** @type {any} */ ({}), ua = nav.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints || 0) > 1);
}

/** The settings of a tier on this device. @param {'low'|'medium'|'high'} name @param {boolean} [mobile] @returns {QualityTier} */
export function qualityProfile(name, mobile = isMobileDevice()) {
  return mobile ? { ...QUALITY[name], ...MOBILE_QUALITY[name] } : QUALITY[name];
}

/**
 * Picks a starting quality tier from coarse device signals. The dynamic
 * resolution scaler then fine-tunes at runtime.
 * @returns {'low'|'medium'|'high'}
 */
export function detectQuality() {
  const nav = typeof navigator !== 'undefined' ? navigator : /** @type {any} */ ({});
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '') || (nav.maxTouchPoints || 0) > 1;
  const cores = nav.hardwareConcurrency || 4;
  const mem = /** @type {any} */ (nav).deviceMemory || 4;
  if (!mobile) return cores >= 8 ? 'high' : 'medium';
  if (cores >= 8 && mem >= 6) return 'medium';
  return cores >= 6 && mem >= 4 ? 'medium' : 'low';
}
