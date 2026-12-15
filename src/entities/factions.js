import { VEHICLE_DEFS } from './vehicle-defs.js';
import { arsenalOf } from '../weapons/arsenal-data.js';

/**
 * Faction content: infantry loadouts, uniform palettes and vehicle rosters.
 * Pampalona fields its own roster (part 1 ground forces, part 2 artillery and air arm); Torsa has its own.
 */

/**
 * @typedef {Object} Faction
 * @property {string} id
 * @property {string[]} rifles     rifle ids, assigned round-robin
 * @property {number[]} rifleMix   cumulative share for each rifle
 * @property {string} launcher
 * @property {Record<string, number[]>} uniform  camo/kit palette (hex colours)
 * @property {boolean} balaclava
 * @property {{type: string, count: number, site: 'base'|'forward'|'helipad'|'runway'}[]} roster
 */

/** @type {Record<string, Faction>} */
export const FACTIONS = {
  pampalona: {
    id: 'pampalona',
    rifles: ['sm4e1', 'mk416'],
    rifleMix: [0.6, 1],
    launcher: 'pamm3a1',
    code: 'P',
    balaclava: false,
    uniform: {
      camo: [0xb39c74, 0x8c7752, 0x6f6b47, 0xcbb994],
      vest: [0x9a8461], helmet: [0xa48d68], skin: [0xd9a27a], cloth: [0x4a4436],
      gloves: [0x3b372f], boots: [0x5f4b34], strap: [0x5a4c36],
    },
    // Roster part 1 (ground forces) and part 2 (artillery, helicopters, jets, transports).
    roster: [
      { type: 'pim1a2', count: 2, site: 'base' }, { type: 'pim1a2', count: 1, site: 'forward' },
      { type: 'pim1a2sep3', count: 2, site: 'base' },
      { type: 'pim2a4', count: 1, site: 'base' }, { type: 'pim2a4', count: 2, site: 'forward' },
      { type: 'aicv30', count: 1, site: 'base' }, { type: 'aicv30', count: 1, site: 'forward' },
      { type: 'pim1126', count: 1, site: 'base' }, { type: 'pim1126', count: 2, site: 'forward' },
      { type: 'pim1127', count: 1, site: 'forward' },
      { type: 'pim1301', count: 2, site: 'forward' }, { type: 'pim202', count: 2, site: 'forward' },
      { type: 'vampa4', count: 2, site: 'base' }, { type: 'vampa4', count: 1, site: 'forward' },
      { type: 'atvampa4', count: 1, site: 'forward' },
      { type: 'cstvampa4', count: 1, site: 'base' }, { type: 'cstvampa4', count: 1, site: 'forward' },
      { type: 'pim1087', count: 1, site: 'base' },
      { type: 'mrt53', count: 1, site: 'base' }, { type: 'hurricane', count: 1, site: 'base' },
      { type: 'pimshoraa', count: 1, site: 'base' }, { type: 'vengeance', count: 1, site: 'base' },
      { type: 'pim270', count: 1, site: 'base' }, { type: 'pim270a2', count: 1, site: 'base' },
      { type: 'pim1150', count: 1, site: 'base' },
      { type: 'pim997', count: 5, site: 'hospital' },
      // Roster part 2: artillery and the air arm (each in its class's garage bay, pad or hangar).
      { type: 'pim142', count: 1, site: 'base' }, { type: 'pim109a7', count: 2, site: 'base' },
      { type: 'pha64', count: 2, site: 'helipad' }, { type: 'phut60', count: 1, site: 'helipad' }, { type: 'phu72', count: 1, site: 'helipad' },
      { type: 'pha1z', count: 1, site: 'helipad' }, { type: 'pharec6', count: 1, site: 'helipad' }, { type: 'pht53k', count: 1, site: 'helipad' },
      { type: 'pan10', count: 1, site: 'runway' }, { type: 'pan1k', count: 1, site: 'runway' }, { type: 'pan27j', count: 1, site: 'runway' },
      { type: 'fp22', count: 1, site: 'runway' }, { type: 'fp16', count: 1, site: 'runway' }, { type: 'fp35', count: 1, site: 'runway' },
    ],
  },
  torsa: {
    id: 'torsa',
    rifles: ['ak12', 'ak47'],
    rifleMix: [0.6, 1],
    launcher: 'rpg7',
    code: 'T',
    balaclava: true,
    uniform: {
      camo: [0x56653a, 0x6c7a47, 0x3e482b, 0x8b8a5d],
      vest: [0x4a5433], helmet: [0x55613a], skin: [0xcf9a74], cloth: [0x33382b],
      gloves: [0x262722], boots: [0x2a2420], strap: [0x3a4029],
    },
    roster: [
      { type: 'mbt', count: 2, site: 'base' }, { type: 'mbt', count: 1, site: 'forward' },
      { type: 'ht', count: 2, site: 'base' },
      // (MM1 parity: the Sprut-SD light tank has no row in the 34 ↔ 34 table; its two slots went to a T-80U and a Kurganets.)
      { type: 'ht', count: 1, site: 'base' }, { type: 'ifv2', count: 1, site: 'forward' },
      { type: 'apc', count: 1, site: 'base' }, { type: 'apc', count: 2, site: 'forward' },
      { type: 'ifv', count: 1, site: 'base' }, { type: 'ifv', count: 2, site: 'forward' },
      { type: 'truck', count: 2, site: 'base' }, { type: 'truck', count: 1, site: 'forward' },
      { type: 'supply', count: 1, site: 'base' }, { type: 'supply', count: 1, site: 'forward' },
      { type: 'mlrs', count: 1, site: 'base' }, { type: 'howitzer', count: 2, site: 'base' },
      { type: 'sam', count: 1, site: 'base' }, { type: 'spaag', count: 1, site: 'base' },
      { type: 'attackheli', count: 2, site: 'helipad' }, { type: 'transportheli', count: 2, site: 'helipad' },
      { type: 'strikejet', count: 1, site: 'runway' }, { type: 'fighter', count: 1, site: 'runway' },
      // Milestone 1 expansion (Torsa only)
      { type: 'ifv2', count: 1, site: 'forward' }, { type: 'atcst', count: 1, site: 'forward' }, { type: 'ost', count: 1, site: 'base' },
      { type: 'uaz', count: 2, site: 'forward' }, { type: 'tigr', count: 2, site: 'forward' }, { type: 'brdm', count: 1, site: 'forward' },
      { type: 'cev', count: 1, site: 'base' }, { type: 'grad', count: 1, site: 'base' }, { type: 'smerch', count: 1, site: 'base' },
      { type: 'radar', count: 1, site: 'base' }, { type: 'tel', count: 1, site: 'base' },
      { type: 'gunship', count: 1, site: 'helipad' }, { type: 'reconheli', count: 1, site: 'helipad' },
      { type: 'mi8r', count: 1, site: 'helipad' },
      { type: 'heavyheli', count: 1, site: 'helipad' },
      // Milestone 4: ZSA-T Linza armoured ambulances (MEDEVAC shuttles), parked at the field hospital, NCU drivers.
      { type: 'linza', count: 5, site: 'hospital' },
      { type: 'lightattack', count: 1, site: 'runway' }, { type: 'transportplane', count: 1, site: 'runway' },
      { type: 'fighter2', count: 1, site: 'runway' }, { type: 'fighter3', count: 1, site: 'runway' },
    ],
  },
};

/**
 * Each faction's arsenal by loadout slot, in a fixed order: a weapon's index in its slot list is its render variant
 * (the soldier mesh carries every variant; the instance picks one per slot).
 */
for (const f of Object.values(FACTIONS)) {
  f.arsenal = {
    primary: [...arsenalOf(f.code, 'rifle'), ...arsenalOf(f.code, 'sniper'), ...arsenalOf(f.code, 'dmr'), ...arsenalOf(f.code, 'smgH'), ...arsenalOf(f.code, 'shotgun')],
    secondary: [...arsenalOf(f.code, 'pistol'), ...arsenalOf(f.code, 'smgL')],
    heavy: [...arsenalOf(f.code, 'launcher'), ...arsenalOf(f.code, 'antidrone'), ...arsenalOf(f.code, 'misc')],
  };
}

/** Render variant index of weapon `id` in faction f's slot list (31: none / not in this faction's arsenal). */
export function weaponVariant(f, slot, id) {
  const i = f.arsenal[slot].indexOf(id);
  return i < 0 ? 31 : i;
}

/** @param {number} team */
export const factionOf = (team, teams) => FACTIONS[teams[team].faction];

/** Soldier classes (mirrors src/ai/types.ts SoldierClass). */
export const CLASS = { LEADER: 0, RIFLEMAN: 1, AT: 2, SUPPORT: 3, SPOTTER: 4, CREWMAN: 5, PILOT: 6 };

/** Infantry fire-team template: leader, two riflemen, one AT gunner, an engineer/medic and a spotter. */
const SQUAD_TEMPLATE = [CLASS.LEADER, CLASS.RIFLEMAN, CLASS.AT, CLASS.SUPPORT, CLASS.RIFLEMAN, CLASS.SPOTTER];
/** Roster entries name a def key; crews and pilots go by its class (vehicle-defs `type`, shared across factions). */
const classOf = (key) => (VEHICLE_DEFS[key] ? VEHICLE_DEFS[key].type : key);
const isAircraft = (key) => !!VEHICLE_DEFS[key] && VEHICLE_DEFS[key].kind !== 'ground';
/** Ground vehicles that bring a dedicated gunner along with the driver (the scout car's gunner is its air defence). */
const TWO_CREW = new Set(['tank', 'mbt', 'ht', 'jeep', 'linza']);

/**
 * Vehicle crews a faction musters: one pilot per aircraft, one crewman per
 * ground vehicle plus a gunner for main battle tanks (capped at 40 % of the team).
 * @param {Faction} f @param {number} perTeam
 */
export function crewCounts(f, perTeam) {
  let crew = 0, pilots = 0;
  for (const r of f.roster) {
    if (r.site === 'hospital') continue; // (the field hospital's ambulances: NCU drivers, hospital.js)
    if (isAircraft(r.type)) pilots += r.count;
    else crew += r.count * (TWO_CREW.has(classOf(r.type)) ? 2 : 1);
  }
  const cap = Math.floor(perTeam * 0.4);
  if (crew + pilots > cap) { const k = cap / (crew + pilots); crew = Math.floor(crew * k); pilots = Math.floor(pilots * k); }
  return { crew, pilots };
}

/**
 * Class of the `index`-th soldier of a team: infantry fire teams first
 * (template order), then crewmen, then pilots at the end of the list.
 * @param {Faction} f @param {number} index @param {number} perTeam
 */
export function classFor(f, index, perTeam) {
  const { crew, pilots } = crewCounts(f, perTeam);
  const infantry = perTeam - crew - pilots;
  if (index >= infantry + crew) return CLASS.PILOT;
  if (index >= infantry) return CLASS.CREWMAN;
  return SQUAD_TEMPLATE[index % SQUAD_TEMPLATE.length];
}

/** Role numbers (src/ai/roles.ts Role) the arsenal picks by. */
const R = { OPERATOR: 1, SAPPER: 3, ENGINEER: 4, MECHANIC: 5, BREACHER: 8, MARKSMAN: 9, SF: 10, SNIPER: 12 };
const pick = (list, k) => list[Math.floor(((k * 0.6180339887) % 1) * list.length) % list.length];

/**
 * Loadout for a soldier: [primary, secondary, heavy?] weapon ids from his faction's arsenal by role and class.
 * Riflemen take the faction's rifle mix; marksmen a marksman rifle, snipers a sniper rifle, breachers a shotgun,
 * special forces a quiet / modern rifle, crews and sappers a heavy SMG. Everyone carries a sidearm; only the AT class
 * a launcher (one per fire team). The human carries a launcher too (until his own loadout replaces it).
 * @param {Faction} f
 * @param {number} index   index of the soldier within its team
 * @param {boolean} isPlayer
 * @param {number} [cls]   soldier class
 * @param {number} [role]  roles.ts Role
 * @param {boolean} [sfSniper]
 * @returns {string[]} weapon ids, primary first
 */
export function loadoutFor(f, index, isPlayer, cls = CLASS.RIFLEMAN, role = 0, sfSniper = false) {
  const A = (cat) => arsenalOf(f.code, cat);
  const r = ((index * 0.6180339887) % 1);
  let primary = f.rifles[0];
  if (sfSniper || role === R.SNIPER) primary = pick(A('sniper'), index);
  else if (role === R.MARKSMAN) primary = pick(A('dmr'), index);
  else if (role === R.BREACHER) primary = pick(A('shotgun'), index);
  else if (role === R.SF) primary = f.code === 'T' ? pick(['vss', 'vasjks94'], index) : pick(['mk416', 'sm38sdmr'], index);
  else if (role === R.ENGINEER) primary = f.code === 'T' ? 'tk15' : 'carbanh';
  else if ((role === R.OPERATOR || role === R.MECHANIC || role === R.SAPPER) && cls !== CLASS.AT) primary = pick(A('smgH'), index);
  else {
    const rifles = A('rifle');
    // Leaders and spotters favour the modern rifle; the rest are spread over the rifle mix and the other rifles.
    if (cls !== CLASS.LEADER && cls !== CLASS.SPOTTER) {
      for (let i = 0; i < f.rifles.length; i++) if (r < f.rifleMix[i]) { primary = f.rifles[i]; break; }
      if (((index * 0.381966) % 1) < 0.3) primary = pick(rifles, index * 7 + 3);
    }
  }
  const secondary = (role === R.OPERATOR) ? pick(A('smgL'), index) : pick(A('pistol'), index);
  const at = isPlayer || cls === CLASS.AT;
  if (!at) return [primary, secondary];
  // AT: mostly the faction's reloadable launcher, some disposables and (Pampalona) the guided one.
  const L = A('launcher'), k = ((index * 0.7548776662) % 1);
  const heavy = k < 0.6 ? f.launcher : pick(L.filter((id) => id !== f.launcher), index);
  return [primary, secondary, heavy];
}

/**
 * Which vehicle type each crewman and pilot is mustered for (Milestone 4 operator profiles): ground vehicles in
 * roster order for the crewmen (two seats for the two-crew hulls), aircraft for the pilots; the crew cap can
 * leave the tail of the list without a crew of its own.
 * @param {Faction} f @param {number} perTeam @returns {{crew: string[], pilots: string[]}}
 */
export function crewPlan(f, perTeam) {
  const { crew, pilots } = crewCounts(f, perTeam);
  const g = [], a = [];
  for (const r of f.roster) for (let i = 0; i < r.count && r.site !== 'hospital'; i++) {
    const c = classOf(r.type);
    if (isAircraft(r.type)) a.push(c);
    else { g.push(c); if (TWO_CREW.has(c)) g.push(c); }
  }
  // Interleave so a capped crew pool still covers every family (tanks, transports, ambulances, recon).
  const spread = (list, n) => { const out = []; for (let i = 0; i < n; i++) out.push(list.length ? list[Math.floor(i * list.length / Math.max(1, n))] : ''); return out; };
  return { crew: spread(g, crew), pilots: spread(a, pilots) };
}
