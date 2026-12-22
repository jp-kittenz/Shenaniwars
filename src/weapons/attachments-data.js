/**
 * Weapon attachments (pure data): what can sit in a gun's sockets, and what every gun leaves the armoury with. The
 * guns themselves carry none of it (gun-models.js builds the bare weapon and its sockets, gun-attachments.js the parts).
 *
 * Sockets: optic (top rail), muzzle (barrel thread), under (handguard), side (handguard rail), mag (magazine well).
 *
 * Aiming: the eye goes to `socket + ads`, for every optic on every gun (gunWith in weapon-models.js); there are no
 * offsets by weapon. `ads` is [x, height above the socket, minus the distance from the eye to it], metres. `fov` is the
 * field of view aimed through it when it is not the gun's own (its own sight keeps the gun's `zoom`), `ret` the reticle
 * (ui/scope.js), `mag` a magnified optic: the view narrows and its eyepiece fills the screen.
 */

/** @type {Record<string, Record<string, any>>} */
export const ATTACHMENTS = {
  optic: {
    iron_flip: { name: 'FLIP-UP IRONS', ads: [0, 0.036, -0.22], fov: 52 },
    iron_ak: { name: 'TANGENT IRONS', ads: [0, 0.022, -0.25], fov: 52 },
    iron_drum: { name: 'DRUM IRONS', ads: [0, 0.027, -0.24], fov: 54 },
    iron_ghost: { name: 'GHOST RING', ads: [0, 0.021, -0.25], fov: 58 },
    iron_pistol: { name: 'NOTCH AND POST', ads: [0, 0.0085, -0.3], fov: 60 },
    iron_tube: { name: 'POP-UP SIGHTS', ads: [0, 0.034, -0.2], fov: 50 },
    rds_micro: { name: 'MICRO RED DOT', ads: [0, 0.036, -0.17], fov: 48, ret: 'dot' },
    rds_comp: { name: 'COMBAT RED DOT', ads: [0, 0.04, -0.19], fov: 46, ret: 'dot' },
    holo: { name: 'HOLOGRAPHIC', ads: [0, 0.038, -0.17], fov: 46, ret: 'holo' },
    reflex: { name: 'OPEN REFLEX', ads: [0, 0.021, -0.18], fov: 50, ret: 'dot' },
    acog: { name: '4X COMBAT', ads: [0, 0.042, -0.14], fov: 30, ret: 'chevron', mag: 4 },
    lpvo: { name: '1-6X VARIABLE', ads: [0, 0.044, -0.2], fov: 20, ret: 'bdc', mag: 6 },
    scope: { name: '10X MARKSMAN', ads: [0, 0.047, -0.22], fov: 13, ret: 'mil', mag: 10 },
    scope_big: { name: '25X LONG RANGE', ads: [0, 0.056, -0.25], fov: 8, ret: 'mil', mag: 25 },
    pso: { name: '4X SIDE-MOUNT', ads: [0, 0.05, -0.22], fov: 18, ret: 'pso', mag: 4 },
    pgo: { name: 'ROCKET SIGHT', ads: [0, 0.045, -0.16], fov: 26, ret: 'pgo', mag: 3 },
    clu: { name: 'LAUNCH UNIT', ads: [0, 0.05, -0.2], fov: 30, ret: 'clu', mag: 4 },
  },
  muzzle: {
    none: { name: 'BARE THREAD', len: 0.012 },
    flash_a2: { name: 'BIRDCAGE', len: 0.045 },
    flash_prong: { name: 'THREE-PRONG', len: 0.055 },
    flash_long: { name: 'SLOTTED FLASH HIDER', len: 0.07 },
    brake_ak: { name: 'AK BRAKE', len: 0.075 },
    slant: { name: 'SLANT CUT', len: 0.03 },
    brake: { name: 'PORTED BRAKE', len: 0.06 },
    brake_big: { name: 'ARROWHEAD BRAKE', len: 0.1 },
    sup: { name: 'SUPPRESSOR', len: 0.17 },
  },
  under: {
    none: { name: 'NONE' },
    vfg: { name: 'VERTICAL FOREGRIP', grip: 'vfg' },
    afg: { name: 'ANGLED FOREGRIP', grip: 'afg' },
    bipod: { name: 'BIPOD' },
  },
  side: {
    none: { name: 'NONE' },
    laser: { name: 'LASER UNIT' },
    light: { name: 'WEAPON LIGHT' },
  },
  mag: {
    std: { name: 'ISSUE MAGAZINE' },
    window: { name: 'WINDOWED MAGAZINE' },
  },
};

export const SOCKETS = ['optic', 'muzzle', 'under', 'side', 'mag'];

const D = (optic, muzzle = 'none', under = 'none', side = 'none', mag = 'std') => ({ optic, muzzle, under, side, mag });
/** What each gun is issued with. */
export const DEFAULT_ATTACHMENTS = {
  // Pampalona
  sm4e1: D('rds_comp', 'flash_a2', 'vfg', 'laser'),
  sm16e4: D('acog', 'flash_a2', 'none', 'laser'),
  mk416: D('holo', 'flash_a2', 'afg', 'laser', 'window'),
  carbanh: D('acog', 'flash_prong', 'vfg'),
  sm107: D('scope_big', 'brake_big', 'bipod'),
  sm110a1: D('scope', 'sup', 'bipod'),
  sm110dmr: D('lpvo', 'flash_prong', 'bipod'),
  sm38sdmr: D('lpvo', 'flash_prong', 'afg', 'none', 'window'),
  carbansmk20: D('scope', 'flash_prong', 'bipod'),
  smk12spr: D('scope', 'sup', 'bipod'),
  pamsmk45: D('rds_micro', 'none', 'vfg'),
  pamsm7a1: D('holo', 'flash_a2', 'vfg', 'light'),
  pamst90: D('rds_micro', 'none'),
  grass590: D('iron_ghost'),
  carb1014: D('rds_micro'),
  sm17: D('iron_pistol'),
  pammk27: D('iron_pistol'),
  sm9a1: D('iron_pistol'),
  pamsp9: D('rds_micro', 'none', 'vfg'),
  pamsm5k: D('iron_drum', 'none', 'vfg'),
  pamacm9k: D('reflex', 'none', 'vfg'),
  strmkxp: D('holo', 'none', 'afg', 'light'),
  stm136: D('iron_tube'),
  pamm3a1: D('holo'),
  pamsgm148: D('clu'),
  // Torsa
  ak12: D('holo', 'brake_ak', 'vfg'),
  ak47: D('iron_ak', 'slant'),
  tk15: D('rds_comp', 'brake_ak', 'vfg'),
  tk103: D('iron_ak', 'brake_ak'),
  tk74m: D('iron_ak', 'brake_ak'),
  tchv: D('scope', 'flash_prong', 'bipod'),
  tfm5000: D('scope_big', 'brake', 'bipod'),
  stvm: D('pso', 'flash_long', 'bipod'),
  svd: D('pso', 'flash_long'),
  stavu: D('pso', 'sup'),
  vss: D('pso'),
  vasjks94: D('acog', 'sup'),
  sra2m: D('rds_micro', 'none', 'vfg'),
  kapas22m: D('rds_micro', 'none', 'vfg'),
  kapasp2020: D('holo', 'none', 'vfg'),
  saiga12: D('iron_ak', 'none'),
  vasver12: D('rds_comp', 'brake'),
  tsm44: D('iron_pistol'),
  lestravmplz: D('iron_pistol'),
  tsm6pv: D('iron_pistol'),
  lestravtp2000: D('iron_drum'),
  kapasp91: D('iron_drum'),
  kapas919k: D('iron_drum'),
  kapasp19: D('iron_ak', 'none'),
  ratl30: D('iron_tube'),
  rpg7: D('iron_tube'),
  ratl28: D('iron_tube'),
  netgun: D('reflex'),
};

const RAIL_OPTICS = ['iron_flip', 'rds_micro', 'rds_comp', 'holo', 'reflex', 'acog', 'lpvo', 'scope', 'scope_big'];
/**
 * What gun `id` of category `cat` takes in socket `slot`, its own first. (Any optic centres on any gun; the lists only
 * leave out what nobody would mount.) `rails`: the foregrips its handguard has rails for (arsenal-data.js `att`).
 */
export function fits(id, cat, slot, rails = {}) {
  const d = DEFAULT_ATTACHMENTS[id];
  if (!d) return [];
  const own = d[slot], out = [own], add = (...l) => { for (const k of l) if (!out.includes(k)) out.push(k); };
  const long = cat !== 'pistol' && cat !== 'launcher' && cat !== 'antidrone';
  if (slot === 'optic') {
    if (long) add(...RAIL_OPTICS); else if (cat === 'pistol') add('reflex', 'rds_micro');
    else if (id === 'rpg7') add('pgo');
    else if (id === 'netgun') add('rds_micro');
  } else if (slot === 'muzzle') {
    if (long && cat !== 'shotgun' && id !== 'vss' && id !== 'sm107') add('none', 'flash_a2', 'flash_prong', 'brake', 'sup'); else if (cat === 'pistol') add('sup');
  } else if (slot === 'under') {
    if (long) { add('none'); if (rails.vfg) add('vfg'); if (rails.afg) add('afg'); }
  } else if (slot === 'side') { if (long && id !== 'vss' && id !== 'pamst90') add('none', 'laser', 'light'); } else if (slot === 'mag' && (cat === 'rifle' || cat === 'dmr')) add('std', 'window');
  return out;
}

/** The attachments of gun `id` with the swaps `own` ({slot: attachment}) over its issue; one to a socket, always. */
export function mounted(id, own) {
  const d = DEFAULT_ATTACHMENTS[id];
  if (!d) return null;
  if (!own) return d;
  const out = { ...d };
  for (const k of SOCKETS) if (own[k] && ATTACHMENTS[k][own[k]]) out[k] = own[k];
  return out;
}

const HOLDS = { none: {}, vfg: { vfg: 1 }, afg: { afg: 1 }, bipod: {} };
/** The support-hand holds the mounted foregrip allows (weapons/grips.ts `req`). */
export function foregrip(id, own) {
  const m = mounted(id, own);
  return m && HOLDS[m.under] || HOLDS.none;
}

/** Saved swaps with only what still fits: {weapon id: {socket: attachment}}. */
export function validSwaps(saved, arsenal) {
  const out = {};
  for (const id in saved || {}) {
    const a = arsenal[id];
    if (!a || !DEFAULT_ATTACHMENTS[id]) continue;
    for (const slot of SOCKETS) {
      const k = saved[id] && saved[id][slot];
      if (k && k !== DEFAULT_ATTACHMENTS[id][slot] && fits(id, a.cat, slot, a.att).includes(k)) (out[id] ||= {})[slot] = k;
    }
  }
  return out;
}
