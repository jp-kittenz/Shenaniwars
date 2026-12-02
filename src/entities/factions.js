import { VEHICLE_DEFS } from './vehicle-defs.js';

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
    rifles: ['rifle'],
    rifleMix: [1],
    launcher: 'launcher',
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
      { type: 'pim997', count: 2, site: 'base' },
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
      // Milestone 4: ZSA-T Linza armoured ambulances (MEDEVAC shuttles).
      { type: 'linza', count: 2, site: 'base' },
      { type: 'lightattack', count: 1, site: 'runway' }, { type: 'transportplane', count: 1, site: 'runway' },
      { type: 'fighter2', count: 1, site: 'runway' }, { type: 'fighter3', count: 1, site: 'runway' },
    ],
  },
};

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

/**
 * Loadout for a soldier: only the AT class carries a launcher (one per fire
 * team); the human always carries both weapons.
 * @param {Faction} f
 * @param {number} index   index of the soldier within its team
 * @param {boolean} isPlayer
 * @param {number} [cls]   soldier class
 * @returns {string[]} weapon ids, rifle first
 */
export function loadoutFor(f, index, isPlayer, cls = CLASS.RIFLEMAN) {
  const r = ((index * 0.6180339887) % 1);
  let rifle = f.rifles[0];
  // Leaders and spotters favour the modern rifle.
  if (cls !== CLASS.LEADER && cls !== CLASS.SPOTTER) {
    for (let i = 0; i < f.rifles.length; i++) if (r < f.rifleMix[i]) { rifle = f.rifles[i]; break; }
  }
  const at = isPlayer || cls === CLASS.AT;
  return at ? [rifle, f.launcher] : [rifle];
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
  for (const r of f.roster) for (let i = 0; i < r.count; i++) {
    const c = classOf(r.type);
    if (isAircraft(r.type)) a.push(c);
    else { g.push(c); if (TWO_CREW.has(c)) g.push(c); }
  }
  // Interleave so a capped crew pool still covers every family (tanks, transports, ambulances, recon).
  const spread = (list, n) => { const out = []; for (let i = 0; i < n; i++) out.push(list.length ? list[Math.floor(i * list.length / Math.max(1, n))] : ''); return out; };
  return { crew: spread(g, crew), pilots: spread(a, pilots) };
}
