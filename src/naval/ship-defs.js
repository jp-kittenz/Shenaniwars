/**
 * Naval vessels (non-respawnable): one of each class per side, from the reference photos.
 *
 * Ship-local frame (metres): +z toward the bow, +x to port (left), +y up, y = 0 on the design waterline. The hull
 * runs from z = -L/2 (transom, at deck level) to z = +L/2 (stem head). Positions of superstructure blocks, mounts,
 * pads and boats are in this frame; `side` −1 puts a block on the starboard side (islands are on starboard).
 *
 * Hull: L length overall, B waterline beam, T draft, D freeboard of the main deck at midships, bowRise extra sheer at
 * the stem, fine (bow fineness: 1 bluff … 3 very fine), transom (transom width / beam), flare (deck beam / waterline
 * beam), rake (stem rake, m). Optional `flightDeck` (carriers, LHD): the flight deck slab overhanging the hull on
 * sponsons, its angled landing area and, on the Torsa carrier, the ski-jump.
 *
 * Blocks (superstructure): {z0, z1, w (width), x (centre), levels (3 m each), inset (per level, m), kind}. Each level is
 * a real room with doors, windows and an internal ladder; the top level of the `bridge` block is the bridge.
 *
 * Mounts (weapon systems, each crewed by its own bot): {type, z, x, deck (raised above the deck, m), face (0 fore,
 * π aft), arc (half traverse)}. Types: gun127, gun130x2, gun130, gun100, gun76, gun57, ciws (Phalanx / AK-630 by
 * faction), ram (short-range SAM launcher), sam (rotary SAM launcher), vls (cells: SAM and land-attack / anti-ship),
 * ashm (canister anti-ship missiles), hmg (12.7 mm).
 *
 * Aviation: pads [{z, x}] (helicopter spots), hangar {z0, z1, w, h}, wing: aircraft keys parked on deck at the start.
 *
 * Crew: ncu (non-combat units with jobs: roles per the brief) and 100 crewmen (lightweight soldiers).
 * Dynamics: vmax (m/s), acc (m/s²), turnR (tactical radius at speed, m). ECM / CIWS / SAM per the class.
 */

/** NCU roles aboard (labels shown as the unit's callsign). */
export const NCU_ROLES = {
  CAPTAIN: 'Captain',
  FDO: 'Flight Deck Op.',
  DECKOP: 'Deck Operator',
  MECH_NAV: 'Mech, Nav.',
  MECH_AIR: 'Mech, Air.',
  MECH_GND: 'Mech, Gnd.',
  MED_NAV: 'Med, Nav.',
  FIRE: 'Firefighter',
  SPOTTER: 'Spotter',
};

/** NCU complement per class (sums: 30 for carriers / amphibs, 20 for the escorts). */
const NCU_CARRIER = [['CAPTAIN', 1], ['FDO', 6], ['MECH_NAV', 5], ['MECH_AIR', 5], ['MED_NAV', 3], ['FIRE', 6], ['SPOTTER', 4]];
const NCU_AMPHIB = [['CAPTAIN', 1], ['DECKOP', 5], ['MECH_NAV', 4], ['MECH_AIR', 4], ['MECH_GND', 4], ['MED_NAV', 3], ['FIRE', 5], ['SPOTTER', 4]];
const NCU_ESCORT = [['CAPTAIN', 1], ['MECH_NAV', 5], ['MED_NAV', 3], ['FIRE', 7], ['SPOTTER', 4]];

/** Paint. */
export const SHIP_PAINT = {
  pampalona: { hull: 0x8a9298, deck: 0x4b4f52, super: 0x949ca2, trim: 0x6d757b, flight: 0x3f4346 },
  torsa: { hull: 0x7c868e, deck: 0x55524a, super: 0x88929a, trim: 0x626c74, flight: 0x45484a },
};
export const ANTIFOUL = 0x7a3227, BOOT = 0x262829;

const P = Math.PI;

/** @type {Record<string, any>} */
export const SHIP_DEFS = {
  // ------------------------------------------------------------------------------------------------ carriers
  p_carrier: {
    key: 'p_carrier', faction: 'pampalona', team: 0, cls: 'carrier', name: 'PNV Cardigan', hullNo: '76', label: 'AIRCRAFT CARRIER',
    L: 316, B: 40, T: 11, D: 10, bowRise: 2, fine: 2.2, transom: 0.72, flare: 1.08, rake: 9,
    flightDeck: { y: 19, z0: -158, z1: 160, port: 40, stbd: 36, angle: 0.16, angleZ0: -150, angleZ1: 60, cats: [[-6, 60, 150], [8, 70, 150], [18, -10, 70], [26, -30, 50]], bow: 'square' },
    hangar: { z0: -100, z1: 70, w: 30, y0: 10, h: 7.5 },
    blocks: [{ kind: 'island', z0: -2, z1: 26, w: 11, x: -31, base: 19, levels: 5, inset: 0.4, bridgeLevel: 4 }],
    masts: [{ z: 8, x: -31, base: 34, h: 16, type: 'lattice' }],
    radars: [{ z: 14, x: -31, y: 41, type: 'rot', size: 4 }, { z: 2, x: -31, y: 36, type: 'dome', size: 1.5 }],
    funnels: [],
    mounts: [
      { type: 'ram', z: 150, x: -30, deck: 16, face: 0.6, arc: 1.6 }, { type: 'ram', z: -150, x: 33, deck: 16, face: P - 0.6, arc: 1.6 },
      { type: 'ciws', z: 140, x: 33, deck: 16, face: 0.8, arc: 1.7 }, { type: 'ciws', z: -152, x: -26, deck: 16, face: P + 0.6, arc: 1.7 },
      { type: 'sam', z: 120, x: -32, deck: 16, face: -0.6, arc: 1.5 }, { type: 'sam', z: -140, x: -30, deck: 16, face: P + 0.4, arc: 1.5 },
    ],
    pads: [{ z: -60, x: -20 }, { z: -95, x: -20 }, { z: -130, x: -18 }],
    spots: [{ z: 120, x: -14, yaw: 0, kind: 'jet' }, { z: 100, x: -14, yaw: 0, kind: 'jet' }, { z: 80, x: -18, yaw: -0.4, kind: 'jet' }, { z: -20, x: -24, yaw: -0.5, kind: 'jet' }],
    wing: ['strikejet', 'fighter', 'fighter', 'transportheli', 'heli'],
    boats: 8, ncu: NCU_CARRIER, crewmen: 100,
    vmax: 15, acc: 0.07, turnR: 900, hp: 9000, ecm: true, sections: 8,
  },
  t_carrier: {
    key: 't_carrier', faction: 'torsa', team: 1, cls: 'carrier', name: 'TP. 23000', hullNo: '230', label: 'AIRCRAFT CARRIER',
    L: 300, B: 40, T: 11, D: 10, bowRise: 3, fine: 2.4, transom: 0.7, flare: 1.08, rake: 10,
    flightDeck: { y: 19, z0: -150, z1: 146, port: 38, stbd: 35, angle: 0.15, angleZ0: -140, angleZ1: 40, ski: { z0: 100, z1: 146, h: 7 }, bow: 'ski' },
    hangar: { z0: -95, z1: 60, w: 30, y0: 10, h: 7.5 },
    blocks: [
      { kind: 'island', z0: 30, z1: 50, w: 10, x: -30, base: 19, levels: 4, inset: 0.5, bridgeLevel: 3 },
      { kind: 'island', z0: -40, z1: -18, w: 10, x: -30, base: 19, levels: 4, inset: 0.5 },
    ],
    masts: [{ z: 40, x: -30, base: 31, h: 12, type: 'stealth' }, { z: -29, x: -30, base: 31, h: 10, type: 'stealth' }],
    radars: [{ z: 40, x: -30, y: 34, type: 'faces', size: 3 }, { z: -29, x: -30, y: 33, type: 'faces', size: 2.6 }],
    funnels: [{ z: -12, x: -30, w: 6, d: 8, base: 19, h: 9 }],
    mounts: [
      { type: 'sam', z: 135, x: 30, deck: 16, face: 0.6, arc: 1.6 }, { type: 'sam', z: -140, x: -29, deck: 16, face: P + 0.5, arc: 1.6 },
      { type: 'ciws', z: 125, x: -30, deck: 16, face: -0.7, arc: 1.7 }, { type: 'ciws', z: -145, x: 30, deck: 16, face: P - 0.6, arc: 1.7 },
      { type: 'ciws', z: 60, x: 37, deck: 16, face: 1.4, arc: 1.5 }, { type: 'ciws', z: -80, x: -33, deck: 16, face: -1.6, arc: 1.5 },
    ],
    pads: [{ z: -65, x: -18 }, { z: -100, x: -18 }, { z: -132, x: -16 }],
    spots: [{ z: 85, x: 6, yaw: 0, kind: 'jet' }, { z: 65, x: -12, yaw: 0, kind: 'jet' }, { z: 10, x: -22, yaw: -0.5, kind: 'jet' }, { z: -5, x: -22, yaw: -0.5, kind: 'jet' }],
    wing: ['strikejet', 'fighter', 'fighter', 'transportheli', 'heli'],
    boats: 8, ncu: NCU_CARRIER, crewmen: 100,
    vmax: 14.5, acc: 0.07, turnR: 900, hp: 8800, ecm: true, sections: 8,
  },
  // ------------------------------------------------------------------------------------------------ cruisers
  p_cruiser: {
    key: 'p_cruiser', faction: 'pampalona', team: 0, cls: 'cruiser', name: 'PNV Thrashhaster', hullNo: '67', label: 'CRUISER',
    L: 173, B: 16.8, T: 6.5, D: 6.5, bowRise: 3.4, fine: 2.6, transom: 0.62, flare: 1.08, rake: 6,
    blocks: [
      { kind: 'bridge', z0: 12, z1: 44, w: 13.5, x: 0, base: 0, levels: 4, inset: 0.6, bridgeLevel: 3, faces: true },
      { kind: 'house', z0: -40, z1: -6, w: 12.5, x: 0, base: 0, levels: 3, inset: 0.5, faces: true },
      { kind: 'hangar', z0: -64, z1: -44, w: 13, x: 0, base: 0, levels: 1, inset: 0 },
    ],
    masts: [{ z: 22, x: 0, base: 12.5, h: 14, type: 'lattice' }, { z: -18, x: 0, base: 9.5, h: 11, type: 'lattice' }],
    radars: [{ z: 36, x: 0, y: 11, type: 'spy', size: 3.6 }, { z: -34, x: 0, y: 8, type: 'spy', size: 3.6 }, { z: 22, x: 0, y: 27, type: 'rot', size: 2.2 }],
    funnels: [{ z: 4, x: 0, w: 4, d: 6, base: 6.5, h: 6.5 }, { z: -2, x: 0, w: 4, d: 5, base: 6.5, h: 5.5, skip: true }],
    mounts: [
      { type: 'gun127', z: 66, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'gun127', z: -76, x: 0, deck: 0, face: P, arc: 2.6 },
      { type: 'vls', z: 54, x: 0, deck: 0, cells: 61 }, { type: 'vls', z: -70, x: 0, deck: 0, cells: 61, skip: true },
      { type: 'ciws', z: 34, x: -5.8, deck: 9.5, face: -1.2, arc: 1.8 }, { type: 'ciws', z: -42, x: 5.8, deck: 6.6, face: P + 1.0, arc: 1.8 },
      { type: 'ashm', z: -48, x: 0, deck: 3.4, face: -1.57, n: 4 },
    ],
    pads: [{ z: -76, x: 0 }], wing: ['heli'],
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 16, acc: 0.11, turnR: 520, hp: 4200, ecm: true, sections: 6,
  },
  t_cruiser: {
    key: 't_cruiser', faction: 'torsa', team: 1, cls: 'cruiser', name: 'TNN Lakovyan', hullNo: '099', label: 'CRUISER',
    L: 252, B: 28.5, T: 9, D: 8.5, bowRise: 4, fine: 2.3, transom: 0.7, flare: 1.06, rake: 8,
    blocks: [
      { kind: 'bridge', z0: 20, z1: 62, w: 20, x: 0, base: 0, levels: 6, inset: 1.2, bridgeLevel: 5 },
      { kind: 'house', z0: -40, z1: 14, w: 17, x: 0, base: 0, levels: 4, inset: 1.0 },
      { kind: 'house', z0: -74, z1: -46, w: 14, x: 0, base: 0, levels: 2, inset: 0.6 },
    ],
    masts: [{ z: 40, x: 0, base: 26.5, h: 14, type: 'pyramid' }, { z: -10, x: 0, base: 20.5, h: 14, type: 'pyramid' }],
    radars: [{ z: 40, x: 0, y: 41, type: 'rot', size: 4 }, { z: -10, x: 0, y: 35, type: 'rot', size: 3.4 }, { z: 56, x: 0, y: 19, type: 'dome', size: 2.6 }],
    funnels: [{ z: -24, x: 0, w: 7, d: 10, base: 20.5, h: 5 }],
    mounts: [
      { type: 'vls', z: 92, x: 0, deck: 0, cells: 20, hatches: true }, { type: 'vls', z: 112, x: 0, deck: 0, cells: 12, round: true },
      { type: 'gun130x2', z: -96, x: 0, deck: 0, face: P, arc: 2.6 },
      { type: 'ciws', z: 72, x: 9, deck: 3, face: 0.8, arc: 1.8 }, { type: 'ciws', z: 72, x: -9, deck: 3, face: -0.8, arc: 1.8 },
      { type: 'ciws', z: -80, x: 6, deck: 6, face: P - 0.9, arc: 1.8 }, { type: 'sam', z: 120, x: 0, deck: 0, face: 0, arc: 2.4 },
    ],
    pads: [{ z: -112, x: 0 }], wing: ['heli'],
    boats: 6, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 15.5, acc: 0.09, turnR: 700, hp: 6000, ecm: true, sections: 7,
  },
  // ------------------------------------------------------------------------------------------------ frigates
  p_frigate: {
    key: 'p_frigate', faction: 'pampalona', team: 0, cls: 'frigate', name: 'PNV Grand Salamander', hullNo: '62', label: 'FRIGATE',
    L: 151, B: 19.8, T: 5.7, D: 7, bowRise: 2.6, fine: 2.5, transom: 0.74, flare: 1.08, rake: 5,
    blocks: [
      { kind: 'bridge', z0: 18, z1: 42, w: 15, x: 0, base: 0, levels: 4, inset: 0.6, bridgeLevel: 3, faces: true },
      { kind: 'house', z0: -42, z1: 18, w: 14, x: 0, base: 0, levels: 2, inset: 0.5 },
    ],
    masts: [{ z: 30, x: 0, base: 12, h: 14, type: 'stealth' }],
    radars: [{ z: 30, x: 0, y: 17, type: 'faces', size: 3 }],
    funnels: [{ z: -14, x: 0, w: 5, d: 8, base: 6, h: 5 }],
    mounts: [
      { type: 'gun57', z: 58, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 48, x: 0, deck: 0, cells: 32 },
      { type: 'ashm', z: -2, x: 0, deck: 6.0, face: 1.57, n: 4 }, { type: 'ram', z: -38, x: 0, deck: 6.2, face: P, arc: 2.6 },
    ],
    pads: [{ z: -60, x: 0 }], wing: ['heli'], hangar: { z0: -48, z1: -38, w: 13, h: 6 },
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 13.5, acc: 0.1, turnR: 440, hp: 3200, ecm: true, sections: 6,
  },
  t_frigate: {
    key: 't_frigate', faction: 'torsa', team: 1, cls: 'frigate', name: 'TNN Vladimitz', hullNo: '461', label: 'FRIGATE',
    L: 135, B: 16, T: 4.5, D: 6.5, bowRise: 2.8, fine: 2.6, transom: 0.7, flare: 1.08, rake: 5,
    blocks: [
      { kind: 'bridge', z0: 14, z1: 36, w: 13.5, x: 0, base: 0, levels: 4, inset: 0.7, bridgeLevel: 3 },
      { kind: 'house', z0: -38, z1: 14, w: 12.5, x: 0, base: 0, levels: 2, inset: 0.6 },
    ],
    masts: [{ z: 26, x: 0, base: 12.5, h: 15, type: 'pyramid' }],
    radars: [{ z: 26, x: 0, y: 22, type: 'faces', size: 2.4 }, { z: 26, x: 0, y: 29, type: 'rot', size: 2 }],
    funnels: [{ z: -14, x: 0, w: 4.5, d: 7, base: 6.5, h: 4 }],
    mounts: [
      { type: 'gun130', z: 52, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 42, x: 0, deck: 0, cells: 16 },
      { type: 'vls', z: 34, x: 0, deck: 3, cells: 32, skip: true }, { type: 'ciws', z: -6, x: 5.6, deck: 6.4, face: 1.6, arc: 1.7 },
      { type: 'ciws', z: -6, x: -5.6, deck: 6.4, face: -1.6, arc: 1.7 },
    ],
    pads: [{ z: -55, x: 0 }], wing: ['heli'], hangar: { z0: -44, z1: -36, w: 12, h: 6 },
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 14.5, acc: 0.11, turnR: 400, hp: 2900, ecm: true, sections: 6,
  },
  // ------------------------------------------------------------------------------------------------ destroyers
  p_destroyer: {
    key: 'p_destroyer', faction: 'pampalona', team: 0, cls: 'destroyer', name: 'PNV Aphrodite', hullNo: '51', label: 'DESTROYER',
    L: 155, B: 20, T: 6.3, D: 6, bowRise: 4.4, fine: 2.4, transom: 0.74, flare: 1.1, rake: 6,
    blocks: [
      { kind: 'bridge', z0: 16, z1: 40, w: 16, x: 0, base: 0, levels: 4, inset: 0.8, bridgeLevel: 3, faces: true },
      { kind: 'house', z0: -46, z1: -8, w: 14, x: 0, base: 0, levels: 2, inset: 0.6, faces: true },
    ],
    masts: [{ z: 22, x: 0, base: 12, h: 14, type: 'tripod' }],
    radars: [{ z: 33, x: 0, y: 9, type: 'spy', size: 3.6 }, { z: -40, x: 0, y: 6.4, type: 'spy', size: 3.2 }],
    funnels: [{ z: 6, x: 0, w: 4, d: 7, base: 6, h: 8 }, { z: -12, x: 0, w: 4, d: 6, base: 12, h: 3 }],
    mounts: [
      { type: 'gun127', z: 58, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 46, x: 0, deck: 0, cells: 29 },
      { type: 'vls', z: -56, x: 0, deck: 0, cells: 61 }, { type: 'ciws', z: 42, x: 0, deck: 8.2, face: 0, arc: 2.4 },
      { type: 'ciws', z: -48, x: 0, deck: 6.2, face: P, arc: 2.4 }, { type: 'ashm', z: -66, x: 0, deck: 1.4, face: 1.57, n: 4 },
    ],
    pads: [{ z: -66, x: 0 }], wing: ['heli'],
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 16, acc: 0.12, turnR: 460, hp: 3600, ecm: true, sections: 6,
  },
  t_destroyer: {
    key: 't_destroyer', faction: 'torsa', team: 1, cls: 'destroyer', name: 'TNN Skalanski', hullNo: '480', label: 'DESTROYER',
    L: 163, B: 19.3, T: 6.2, D: 7.5, bowRise: 3, fine: 2.5, transom: 0.72, flare: 1.06, rake: 6,
    blocks: [
      { kind: 'bridge', z0: 22, z1: 46, w: 15, x: 0, base: 0, levels: 4, inset: 0.6, bridgeLevel: 3 },
      { kind: 'house', z0: -40, z1: 22, w: 14, x: 0, base: 0, levels: 2, inset: 0.6 },
      { kind: 'hangar', z0: -60, z1: -40, w: 15, x: 0, base: 0, levels: 1, inset: 0 },
    ],
    masts: [{ z: 32, x: 0, base: 13.5, h: 16, type: 'lattice' }, { z: -10, x: 0, base: 7.5, h: 16, type: 'lattice' }],
    radars: [{ z: 32, x: 0, y: 30, type: 'rot', size: 2.6 }, { z: -10, x: 0, y: 24, type: 'rot', size: 3.2 }],
    funnels: [{ z: 10, x: 0, w: 4, d: 6, base: 13.5, h: 5 }, { z: -24, x: 0, w: 4, d: 6, base: 13.5, h: 5 }],
    mounts: [
      { type: 'gun100', z: 66, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'gun100', z: 56, x: 0, deck: 2.4, face: 0, arc: 2.6 },
      { type: 'ashm', z: 30, x: 7.4, deck: 2, face: 0.12, n: 4 }, { type: 'ashm', z: 30, x: -7.4, deck: 2, face: -0.12, n: 4, skip: true },
      { type: 'vls', z: 76, x: 0, deck: 0, cells: 8, round: true }, { type: 'ciws', z: 4, x: 6.8, deck: 8, face: 1.6, arc: 1.7 },
      { type: 'ciws', z: 4, x: -6.8, deck: 8, face: -1.6, arc: 1.7 },
    ],
    pads: [{ z: -70, x: 0 }], wing: ['heli', 'heli'],
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 15.5, acc: 0.11, turnR: 480, hp: 3700, ecm: true, sections: 6,
  },
  // ------------------------------------------------------------------------------------------------ corvettes
  p_corvette: {
    key: 'p_corvette', faction: 'pampalona', team: 0, cls: 'corvette', name: 'PNV Trukaya', hullNo: '1', label: 'CORVETTE',
    L: 118, B: 17.5, T: 4.3, D: 6.5, bowRise: 1.8, fine: 2.8, transom: 0.86, flare: 1.08, rake: 4,
    blocks: [
      { kind: 'bridge', z0: 16, z1: 34, w: 14, x: 0, base: 0, levels: 3, inset: 0.6, bridgeLevel: 2, faces: true },
      { kind: 'house', z0: -26, z1: 16, w: 15, x: 0, base: 0, levels: 2, inset: 0.4 },
    ],
    masts: [{ z: 24, x: 0, base: 9.5, h: 12, type: 'pole' }],
    radars: [{ z: 24, x: 0, y: 17, type: 'rot', size: 2 }],
    funnels: [{ z: -8, x: 3.5, w: 3, d: 5, base: 6.5, h: 4 }, { z: -8, x: -3.5, w: 3, d: 5, base: 6.5, h: 4 }],
    mounts: [
      { type: 'gun57', z: 42, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'ram', z: -22, x: 0, deck: 6.4, face: P, arc: 2.6 },
      { type: 'ashm', z: 10, x: 0, deck: 9.6, face: -1.57, n: 4 }, { type: 'hmg', z: 14, x: 7, deck: 6.4, face: 1.4, arc: 1.4 },
    ],
    pads: [{ z: -44, x: 0 }], wing: ['heli'], hangar: { z0: -30, z1: -24, w: 14, h: 6 },
    boats: 3, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 20, acc: 0.16, turnR: 320, hp: 2200, ecm: true, sections: 5,
  },
  t_corvette: {
    key: 't_corvette', faction: 'torsa', team: 1, cls: 'corvette', name: 'TNN Zatziyana', hullNo: '530', label: 'CORVETTE',
    L: 104, B: 13, T: 3.7, D: 6, bowRise: 2.4, fine: 2.7, transom: 0.72, flare: 1.08, rake: 4,
    blocks: [
      { kind: 'bridge', z0: 8, z1: 26, w: 11, x: 0, base: 0, levels: 3, inset: 0.6, bridgeLevel: 2 },
      { kind: 'house', z0: -28, z1: 8, w: 10.5, x: 0, base: 0, levels: 2, inset: 0.5 },
    ],
    masts: [{ z: 16, x: 0, base: 9, h: 13, type: 'pyramid' }],
    radars: [{ z: 16, x: 0, y: 17, type: 'faces', size: 2 }, { z: 16, x: 0, y: 23, type: 'rot', size: 1.6 }],
    funnels: [{ z: -10, x: 0, w: 3.5, d: 5, base: 6, h: 3.5 }],
    mounts: [
      { type: 'gun100', z: 38, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 29, x: 0, deck: 0, cells: 12, round: true },
      { type: 'ashm', z: -16, x: 0, deck: 6, face: 1.57, n: 4 }, { type: 'ciws', z: 4, x: 4.6, deck: 6, face: 1.4, arc: 1.7 },
      { type: 'ciws', z: -24, x: 0, deck: 6, face: P, arc: 2.2 },
    ],
    pads: [{ z: -42, x: 0 }], wing: ['heli'], hangar: { z0: -34, z1: -28, w: 10, h: 5.5 },
    boats: 3, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 14, acc: 0.14, turnR: 300, hp: 1900, ecm: true, sections: 5,
  },
  // ------------------------------------------------------------------------------------------------ amphibious
  p_amphib: {
    key: 'p_amphib', faction: 'pampalona', team: 0, cls: 'amphib', name: 'PNV Aria Mantis', hullNo: '17', label: 'AMPHIBIOUS ASSAULT SHIP',
    L: 208, B: 31.9, T: 7, D: 9, bowRise: 3.2, fine: 2.2, transom: 0.84, flare: 1.05, rake: 6,
    blocks: [
      { kind: 'bridge', z0: 34, z1: 70, w: 27, x: 0, base: 0, levels: 4, inset: 0.8, bridgeLevel: 3 },
      { kind: 'house', z0: -26, z1: 34, w: 29, x: 0, base: 0, levels: 3, inset: 0.5 },
      { kind: 'hangar', z0: -40, z1: -26, w: 24, x: 0, base: 0, levels: 2, inset: 0 },
    ],
    masts: [{ z: 50, x: 0, base: 21, h: 22, type: 'aem' }, { z: -16, x: 0, base: 18, h: 20, type: 'aem' }],
    radars: [{ z: 50, x: 0, y: 46, type: 'dome', size: 1.6 }],
    funnels: [],
    mounts: [
      { type: 'ram', z: 74, x: 8, deck: 2.4, face: 0.5, arc: 1.8 }, { type: 'ram', z: -33, x: -8, deck: 0, face: P - 0.5, arc: 1.8 },
      { type: 'gun57', z: 80, x: 0, deck: 0, face: 0, arc: 2.4 }, { type: 'hmg', z: 30, x: 14.5, deck: 9, face: 1.5, arc: 1.5 },
      { type: 'hmg', z: 30, x: -14.5, deck: 9, face: -1.5, arc: 1.5 },
    ],
    flightDeck: { y: 9, z0: -104, z1: -40, port: 15.8, stbd: 15.8, angle: 0, aftOnly: true },
    wellDeck: { z0: -104, z1: -46, w: 15, y: -1.2 },
    pads: [{ z: -60, x: 0 }, { z: -88, x: 0 }], wing: ['transportheli', 'attackheli'],
    landingCraft: 2, troops: 0,
    boats: 6, ncu: NCU_AMPHIB, crewmen: 100,
    vmax: 11, acc: 0.07, turnR: 620, hp: 5200, ecm: true, sections: 7,
  },
  t_amphib: {
    key: 't_amphib', faction: 'torsa', team: 1, cls: 'amphib', name: 'TNN Dr. Tropoz', hullNo: '901', label: 'AMPHIBIOUS ASSAULT SHIP',
    L: 220, B: 38, T: 7.5, D: 10, bowRise: 2, fine: 2.1, transom: 0.86, flare: 1.06, rake: 7,
    flightDeck: { y: 19, z0: -110, z1: 104, port: 19.5, stbd: 21, angle: 0, bow: 'round' },
    hangar: { z0: -80, z1: 70, w: 28, y0: 10, h: 7.5 },
    wellDeck: { z0: -110, z1: -82, w: 15, y: -1.2 },
    blocks: [{ kind: 'island', z0: -6, z1: 40, w: 10, x: -15.5, base: 19, levels: 4, inset: 0.6, bridgeLevel: 3 }],
    masts: [{ z: 18, x: -15.5, base: 31, h: 14, type: 'stealth' }],
    radars: [{ z: 18, x: -15.5, y: 34, type: 'faces', size: 2.6 }],
    funnels: [{ z: 4, x: -15.5, w: 6, d: 8, base: 31, h: 3 }],
    mounts: [
      { type: 'ciws', z: 100, x: 16, deck: 16, face: 0.7, arc: 1.7 }, { type: 'ciws', z: -106, x: -17, deck: 16, face: P + 0.7, arc: 1.7 },
      { type: 'sam', z: 96, x: -15, deck: 16, face: -0.7, arc: 1.6 }, { type: 'sam', z: -104, x: 15, deck: 16, face: P - 0.7, arc: 1.6 },
      { type: 'gun76', z: 104, x: 0, deck: 8.6, face: 0, arc: 1.9, skip: true },
    ],
    pads: [{ z: 70, x: 6 }, { z: 40, x: 6 }, { z: -20, x: 6 }, { z: -60, x: 6 }],
    wing: ['transportheli', 'transportheli', 'attackheli'],
    landingCraft: 2, troops: 0,
    boats: 6, ncu: NCU_AMPHIB, crewmen: 100,
    vmax: 11, acc: 0.07, turnR: 640, hp: 5600, ecm: true, sections: 7,
  },
};

/** Lifeboat / landing-craft defs: small craft driven by the same dynamics. */
export const CRAFT_DEFS = {
  lifeboat: { key: 'lifeboat', cls: 'lifeboat', L: 8.5, B: 3, T: 0.7, D: 1.6, vmax: 6, acc: 0.6, turnR: 18, hp: 120, seats: 25 },
  lcm: { key: 'lcm', cls: 'landing', L: 22, B: 6.4, T: 1.2, D: 2.6, vmax: 7, acc: 0.5, turnR: 35, hp: 600, seats: 20 },
};

/** Class display order and the per-team roster. */
export const SHIP_ORDER = ['carrier', 'amphib', 'cruiser', 'destroyer', 'frigate', 'corvette'];
export const shipsOfTeam = (team) => Object.values(SHIP_DEFS).filter((d) => d.team === team).sort((a, b) => SHIP_ORDER.indexOf(a.cls) - SHIP_ORDER.indexOf(b.cls));

/** NCU list (role keys, expanded) for a def. */
export function ncuList(def) {
  const out = [];
  for (const [r, n] of def.ncu) for (let i = 0; i < n; i++) out.push(r);
  return out;
}
