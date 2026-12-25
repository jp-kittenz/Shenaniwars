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
  AVIATOR: 'Aviator',
};

/** NCU complement per class (sums: 30 for carriers / amphibs, 20 for the escorts). */
const NCU_CARRIER = [['CAPTAIN', 1], ['FDO', 6], ['MECH_NAV', 5], ['MECH_AIR', 5], ['MED_NAV', 3], ['FIRE', 6], ['SPOTTER', 4]];
const NCU_AMPHIB = [['CAPTAIN', 1], ['DECKOP', 5], ['MECH_NAV', 4], ['MECH_AIR', 4], ['MECH_GND', 4], ['MED_NAV', 3], ['FIRE', 5], ['SPOTTER', 4]];
const NCU_ESCORT = [['CAPTAIN', 1], ['MECH_NAV', 5], ['MED_NAV', 3], ['FIRE', 7], ['SPOTTER', 4]];

/** Paint. */
export const SHIP_PAINT = {
  pampalona: { hull: 0x8a9298, deck: 0x4b4f52, super: 0x949ca2, trim: 0x6d757b, flight: 0x3f4346 },
  torsa: { hull: 0x7c868e, deck: 0x6a4b3d, super: 0x88929a, trim: 0x626c74, flight: 0x45484a },
};
export const ANTIFOUL = 0x7a3227, BOOT = 0x262829;

const P = Math.PI;

/** @type {Record<string, any>} */
export const SHIP_DEFS = {
  // ------------------------------------------------------------------------------------------------ carriers
  p_carrier: {
    // (per the Nimitz-class photo and kit sheet: angled deck to port, island aft of amidships on the starboard edge,
    // three starboard deck-edge elevators (two forward of the island, one aft) and one to port, two bow and two waist
    // catapults, the hull number painted on the bow end of the deck)
    key: 'p_carrier', faction: 'pampalona', team: 0, cls: 'carrier', name: 'PNV Cardigan', hullNo: '76', label: 'AIRCRAFT CARRIER',
    L: 316, B: 40, T: 11, D: 10, bowRise: 2, fine: 2.2, transom: 0.72, flare: 1.08, rake: 9, profile: 'carrier',
    paint: { hull: 0x858f98, super: 0xa2abb2, deck: 0x60666e, flight: 0x555b61, anti: 0x832b25 },
    stations: [[0, 0.72, 0.91, 0.54, 0], [0.07, 0.87, 1, 0.84, 0], [0.21, 0.97, 1.06, 0.98, 0], [0.42, 1, 1.08, 1, 0], [0.63, 0.98, 1.07, 1, 0],
      [0.75, 0.87, 0.99, 0.98, 0], [0.86, 0.59, 0.86, 0.94, 0], [0.94, 0.27, 0.65, 0.86, 0], [0.985, 0.06, 0.29, 0.7, 0], [1, 0, 0.025, 0.58, 0]],
    flightDeck: {
      y: 19, z0: -158, z1: 160, port: 42, stbd: 36, angle: 0.142, angleZ0: -155, angleZ1: 43, angleX: 0, landW: 11, bow: 'square',
      edges: [[-158, 19, 24], [-145, 23, 29], [-130, 36, 34], [-112, 37, 35], [-82, 40, 36], [33, 41, 36], [58, 42, 36], [82, 20, 35], [96, 20, 26], [133, 17, 21],
        [160, 15, 15]], cats: [[-10, 56, 157, 0.055], [3, 58, 157, 0.065], [11, -57, 41, 0.14], [23, -55, 40, 0.106]],
      elevators: [{ side: -1, z0: 14, z1: 36, d: 15 }, { side: -1, z0: -29, z1: -7, d: 15 }, { side: -1, z0: -104, z1: -82, d: 15 }, { side: 1, z0: -106, z1: -85, d: 16 }],
      deckNo: true,
    },
    hangar: { z0: -110, z1: 76, w: 31, y0: 10, h: 7.5 },
    blocks: [{ kind: 'island', z0: -62, z1: -34, w: 11, x: -29, base: 19, levels: 5, batter: 0.045,
      setbacks: [null, null, [0.25, 1, 1], [0.4, 2, 1], [0.5, 3, 2]], bridgeLevel: 4 }],
    masts: [{ z: -44, x: -29, base: 34, h: 19, type: 'lattice' }],
    radars: [{ z: -44, x: -29, y: 53, type: 'rot', size: 3.6 }, { z: -55, x: -29, y: 35, type: 'dome', size: 1.5 }],
    funnels: [],
    mounts: [
      { type: 'ram', z: 150, x: -20, deck: 16, face: 0.6, arc: 1.6 }, { type: 'ram', z: -150, x: 25, deck: 16, face: P - 0.6, arc: 1.6 },
      { type: 'ciws', z: 140, x: 21, deck: 16, face: 0.8, arc: 1.7 }, { type: 'ciws', z: -152, x: -28, deck: 16, face: P + 0.6, arc: 1.7 },
      { type: 'sam', z: 120, x: -26, deck: 16, face: -0.6, arc: 1.5 }, { type: 'sam', z: -140, x: -32, deck: 16, face: P + 0.4, arc: 1.5 },
    ],
    // the air wing (16, per the deck-handling diagram): five fighters along the starboard edge forward of the island,
    // two abeam the island, two fighters and the light attack aircraft across the port bow, two on the port quarter by
    // the preps box; the helicopters (transport, two gunships, attack) on the starboard spots aft
    pads: [{ z: -80, x: -25 }, { z: -100, x: -24 }, { z: -120, x: -23 }, { z: -141, x: -21 }],
    spots: [
      { z: 124, x: -14, yaw: 2.17, kind: 'jet', via: 'S' }, { z: 106, x: -16, yaw: 2.17, kind: 'jet', via: 'S' }, { z: 88, x: -20, yaw: 2.17, kind: 'jet', via: 'S' },
      { z: 70, x: -27, yaw: 2.17, kind: 'jet', via: 'S' }, { z: 52, x: -27, yaw: 2.17, kind: 'jet', via: 'S' },
      { z: -38, x: -15, yaw: 1.571, kind: 'jet', via: 'T' }, { z: -56, x: -15, yaw: 1.571, kind: 'jet', via: 'T' },
      { z: 116, x: 11, yaw: -2.17, kind: 'jet', via: 'M' }, { z: 98, x: 12, yaw: -2.17, kind: 'jet', via: 'M' }, { z: 80, x: 13, yaw: -2.17, kind: 'jet', via: 'M' },
      { z: -106, x: 29, yaw: -1.571, kind: 'jet', via: 'P' }, { z: -124, x: 28, yaw: -1.571, kind: 'jet', via: 'P' },
    ],
    wing: ['fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'lightattack', 'fighter', 'fighter', 'transportheli', 'gunship', 'gunship', 'attackheli'],
    // deck traffic (deck-net.js): the streets, the junction on the taxi line, the preps box on the angled deck
    deckNet: { S: -3, M: 1, sEnd: 14, mEnd: 40, jz: -4, prep: -128 },
    boats: 8, ncu: NCU_CARRIER, crewmen: 100,
    vmax: 15, acc: 0.25, turnR: 500, hp: 9000, ecm: true, sections: 8,
  },
  t_carrier: {
    // (the INTENDED DESIGN per the Kuznetsov blueprint and photo: a 12° ski-jump bow, an angled deck to port, a tall
    // island on the starboard edge aft of amidships crowned by its cylindrical radar housing, the uptake in the island's
    // after end, two starboard deck-edge elevators, twelve flush missile hatches in the forward deck, red underbody)
    key: 't_carrier', faction: 'torsa', team: 1, cls: 'carrier', name: 'TP. Admiral Tolstoy', hullNo: '063', label: 'AIRCRAFT CARRIER',
    profile: 'carrier', paint: { deck: 0x5c6062, hull: 0x747f86, super: 0x959fa6, trim: 0x515d67, anti: 0x802d28, flight: 0x525960 },
    L: 304, B: 36, T: 10, D: 10, bowRise: 3, fine: 2.4, transom: 0.7, flare: 1.1, rake: 19,
    flightDeck: {
      taper: true, y: 19, z0: -152, z1: 152, port: 37, stbd: 34, angle: 0.123, angleZ0: -146, angleZ1: 48, angleX: 4, landW: 11, ski: { z0: 104, z1: 152, h: 7.5 }, bow: 'ski',
      elevators: [{ side: -1, z0: -4, z1: 13, d: 15 }, { side: -1, z0: -84, z1: -67, d: 15 }],
    },
    hangar: { z0: -95, z1: 60, w: 30, y0: 10, h: 7.5 },
    blocks: [{ kind: 'island', z0: -68, z1: -5, w: 11.8, x: -29, base: 19, levels: 5, batter: 0.035,
      setbacks: [null, [0, 1, 1], [0.35, 5, 2], [0.6, 7, 3], [1, 11, 12]], bridgeLevel: 3 }],
    masts: [{ z: -24, x: -29, base: 34, h: 15, type: 'lattice' }],
    radars: [
      { z: -38, x: -29, y: 34, type: 'cyl', size: 4.2 }, { z: -36, x: -29, y: 29, type: 'faces', size: 3 },
      { z: -24, x: -29, y: 49, type: 'rot', size: 2.4 }, { z: -15, x: -29, y: 29, type: 'dome', size: 1.3 },
    ],
    funnels: [{ z: -50, x: -29, w: 7, d: 8, base: 34, h: 4 }],
    mounts: [
      { type: 'vls', z: 80, x: 0, deck: 0, cells: 12, round: true },
      { type: 'sam', z: 119, x: 20, deck: 16, face: 0.6, arc: 1.6 }, { type: 'sam', z: -140, x: -34, deck: 16, face: P + 0.5, arc: 1.6 },
      { type: 'ciws', z: 118, x: -20, deck: 16, face: -0.7, arc: 1.7 }, { type: 'ciws', z: -145, x: 30, deck: 16, face: P - 0.6, arc: 1.7 },
      { type: 'ciws', z: 60, x: 36, deck: 16, face: 1.4, arc: 1.5 }, { type: 'ciws', z: -80, x: -33, deck: 16, face: -1.6, arc: 1.5 },
    ],
    // the air wing (17, per the deck-handling diagram): six fighters along the starboard edge forward of the island,
    // two abeam the island, two fighters and the light attack aircraft across the port bow, two on the port quarter by
    // the preps box; the helicopters (two gunships, transport, attack) on the starboard spots aft
    pads: [{ z: -78, x: -25 }, { z: -98, x: -25 }, { z: -118, x: -24 }, { z: -139, x: -22 }],
    spots: [
      { z: 96, x: -25, yaw: 2.17, kind: 'jet', via: 'S' }, { z: 80, x: -25, yaw: 2.17, kind: 'jet', via: 'S' }, { z: 64, x: -25, yaw: 2.17, kind: 'jet', via: 'S' },
      { z: 48, x: -25, yaw: 2.17, kind: 'jet', via: 'S' }, { z: 32, x: -25, yaw: 2.17, kind: 'jet', via: 'S' }, { z: 16, x: -25, yaw: 2.17, kind: 'jet', via: 'S' },
      { z: -28, x: -15, yaw: 1.571, kind: 'jet', via: 'T' }, { z: -44, x: -15, yaw: 1.571, kind: 'jet', via: 'T' },
      { z: 92, x: 11, yaw: -2.17, kind: 'jet', via: 'M' }, { z: 76, x: 12, yaw: -2.17, kind: 'jet', via: 'M' }, { z: 60, x: 13, yaw: -2.17, kind: 'jet', via: 'M' },
      { z: -96, x: 29, yaw: -1.571, kind: 'jet', via: 'P' }, { z: -112, x: 29, yaw: -1.571, kind: 'jet', via: 'P' },
    ],
    wing: ['fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'lightattack', 'fighter', 'fighter', 'gunship', 'gunship', 'transportheli', 'attackheli'],
    deckNet: { S: -13, M: 1, sEnd: 20, mEnd: 44, jz: 6, prep: -118 },
    boats: 8, ncu: NCU_CARRIER, crewmen: 100,
    vmax: 14.5, acc: 0.25, turnR: 500, hp: 8800, ecm: true, sections: 8,
  },
  // ------------------------------------------------------------------------------------------------ cruisers
  // (superstructures are built as runs of deckhouses of different heights, stepping down fore and aft as in the
  // blueprints; mounts on a deckhouse stand on its roof (deck 0 over a roof), tubs stand on the open deck)
  p_cruiser: {
    // Ticonderoga: tall forward deckhouse with the SPY faces, lattice foremast, two funnels, the after deckhouse with
    // its own SPY faces and mainmast, the twin hangars, 5-inch guns fore and aft, VLS fore and aft
    key: 'p_cruiser', faction: 'pampalona', team: 0, cls: 'cruiser', name: 'PNV Thrashhaster', hullNo: '67', label: 'CRUISER', profile: 'ticonderoga',
    L: 173, B: 16.8, T: 6.5, D: 6.5, bowRise: 3.4, rake: 10,
    stations: [[0, 0.82, 0.91, 0.38, 0], [0.1, 0.91, 0.98, 0.87, 0], [0.25, 0.99, 1, 1, 0], [0.64, 1, 1, 1, 0], [0.74, 0.89, 0.98, 0.97, 0.21],
      [0.83, 0.64, 0.86, 0.95, 0.47], [0.94, 0.21, 0.38, 0.86, 0.81], [1, 0, 0.012, 0.63, 1]],
    paint: { hull: 0x9da5ac, super: 0xa8b0b8, deck: 0x646a71, anti: 0x782e28 },
    blocks: [
      { kind: 'bridge', z0: 14, z1: 31, bridgeDoorFraction: 0.79, w: 14, x: 0, levels: 4, batter: 0.045, bridgeLevel: 3,
        setbacks: [null, null, [0, 0, 1], [0.2, 0.4, 5]] },
      { kind: 'house', z0: -14, z1: 12.6, doorFraction: 0.51, w: 11.8, x: 0, levels: 2, batter: 0.034 },
      { kind: 'hangar', z0: -30, z1: -15.4, w: 14.2, x: 0, levels: 1 },
    ],
    masts: [{ z: 19, x: 0, base: 18.5, h: 15, type: 'lattice' }, { z: -4, x: 0, base: 12.5, h: 33, type: 'lattice' }],
    radars: [
      { z: 27, x: 0, y: 11, type: 'spy', size: 3.2 }, { z: -4, x: 0, y: 45.5, type: 'rot', size: 2.7 },
      { z: 19, x: 0, y: 33.5, type: 'rot', size: 2 }, { z: 22, x: 3.5, y: 19.4, type: 'dome', size: 0.93 },
    ],
    funnels: [],
    mounts: [
      { type: 'gun127', z: 53, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'gun127', z: -73, x: 0, deck: 0, face: P, arc: 2.6 },
      { type: 'vls', z: 41, x: 0, deck: 0, cells: 61 }, { type: 'vls', z: -60, x: 0, deck: 0, cells: 61 },
      { type: 'ciws', z: 16, x: 3.6, deck: 0, face: 1.0, arc: 2.0 }, { type: 'ciws', z: -28, x: 0, deck: 0, face: P, arc: 2.4 },
      { type: 'ashm', z: -82, x: 0, deck: 0, face: -1.57, n: 4 },
    ],
    pads: [{ z: -42, x: 0 }], wing: ['heli'],
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 16, acc: 0.4, turnR: 290, hp: 4200, ecm: true, sections: 6,
  },
  t_cruiser: {
    // Kirov: a long forecastle with the missile hatches, a stepped pyramid of superstructure amidships with two
    // pyramid masts and the big search radars, the twin 130 mm aft, red decks and underbody
    key: 't_cruiser', faction: 'torsa', team: 1, cls: 'cruiser', name: 'TNN Lakovyan', hullNo: '099', label: 'CRUISER', profile: 'cruiser',
    paint: { deck: 0x913e39, hull: 0x78838e, super: 0x929ca7, trim: 0x545b68, anti: 0x802d28, flight: 0x525960 },
    L: 252, B: 28.5, T: 9, D: 8.5, bowRise: 6, fine: 2.02, transom: 0.823, flare: 1.018, rake: 17,
    blocks: [
      { kind: 'bridge', z0: 12, z1: 32, w: 17, x: 0, base: 0, levels: 3, batter: 0.065, setbacks: [null, [0.3, 0, 2], [0.65, 0, 5]], bridgeLevel: 2 },
      { kind: 'house', z0: -10, z1: 10.4, w: 17, x: 0, base: 0, levels: 5, batter: 0.045, setbacks: [null, [0, 0, 1], [0.3, 0, 2], [1, 1, 4], [2, 2, 6]] },
      { kind: 'house', z0: -37, z1: -11.6, w: 16, x: 0, base: 0, levels: 5, batter: 0.055,
        setbacks: [null, [0.2, 1, 0], [0.6, 3, 0], [1.4, 5, 1], [2.1, 6, 1]] },
      { kind: 'house', z0: -71, z1: -38.6, w: 14, x: 0, base: 0, levels: 2, batter: 0.05, setbacks: [null, [1, 6, 1]] },
    ],
    masts: [{ z: -15, x: 0, base: 23.5, h: 17, type: 'pyramid' }, { z: -43, x: 0, base: 14.5, h: 15, type: 'pyramid' }],
    radars: [{ z: -15, x: 0, y: 42, type: 'rot', size: 4 }, { z: -43, x: 0, y: 31, type: 'rot', size: 3.4 }, { z: 24, x: 0, y: 24.6, type: 'dome', size: 2.2 }],
    funnels: [{ z: -27, x: 0, w: 8, d: 10, base: 23.5, h: 5 }],
    mounts: [
      { type: 'vls', z: 43, x: 0, deck: 0, cells: 20, hatches: true }, { type: 'vls', z: 61, x: 0, deck: 0, cells: 12, round: true },
      { type: 'gun130x2', z: -84, x: 0, deck: 0, face: P, arc: 2.6 },
      { type: 'ciws', z: 35, x: 9, deck: 3, face: 0.8, arc: 1.8 }, { type: 'ciws', z: 35, x: -9, deck: 3, face: -0.8, arc: 1.8 },
      { type: 'ciws', z: -82, x: 6, deck: 3, face: P - 0.9, arc: 1.8 }, { type: 'sam', z: 92, x: 0, deck: 0, face: 0, arc: 2.4 },
    ],
    pads: [{ z: -112, x: 0 }], wing: ['heli'],
    boats: 6, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 15.5, acc: 0.32, turnR: 390, hp: 6000, ecm: true, sections: 7,
  },
  // ------------------------------------------------------------------------------------------------ frigates
  p_frigate: {
    // Constellation: an angular forward superstructure carrying the tall mast and the flat radar faces, the
    // funnel in the after deckhouse, the hangar and flight deck aft
    key: 'p_frigate', faction: 'pampalona', team: 0, cls: 'frigate', name: 'PNV Grand Salamander', hullNo: '62', label: 'FRIGATE',
    L: 151, B: 19.8, T: 5.7, D: 7, bowRise: 1.7, fine: 2.5, transom: 0.74, flare: 1.08, rake: 9, profile: 'frigate',
    paint: { hull: 0x91989f, super: 0xa1a9ae, deck: 0x636a70, anti: 0x922c23 },
    stations: [[0, 0.8, 0.91, 0.47, 0], [0.1, 0.89, 0.98, 0.84, 0], [0.28, 0.98, 1.04, 0.98, 0], [0.49, 1, 1.05, 1, 0], [0.64, 0.95, 1.02, 1, 0],
      [0.76, 0.78, 0.92, 0.98, 0], [0.83, 0.58, 0.76, 0.96, 0.05], [0.94, 0.2, 0.34, 0.83, 0.58], [1, 0, 0.01, 0.62, 1]],
    blocks: [
      { kind: 'bridge', z0: 10, z1: 39, w: 16, x: 0, base: 0, levels: 4, batter: 0.115, setbacks: [null, [0.3, 0, 4], [0.45, 0, 7], [0.5, 1, 8]], bridgeLevel: 3 },
      { kind: 'house', z0: -8, z1: 8, w: 10, x: 0, base: 0, levels: 2, batter: 0.08 },
      { kind: 'house', z0: -27, z1: -10, w: 15, x: 0, base: 0, levels: 2, batter: 0.12 },
      { kind: 'hangar', z0: -45, z1: -29, w: 15, x: 0, base: 0, levels: 1 },
    ],
    masts: [{ z: 16, x: 0, base: 19, h: 18, type: 'stealth' }],
    radars: [{ z: 16, x: 0, y: 37, type: 'rot', size: 1.5 }],
    funnels: [],
    mounts: [
      { type: 'gun57', z: 53, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 44, x: 0, deck: 0, cells: 32 },
      { type: 'ashm', z: -1, x: 0, deck: 0, face: 1.57, n: 4 }, { type: 'ram', z: -38, x: 0, deck: 0, face: P, arc: 2.6 },
      { type: 'ciws', z: 25, x: 0, deck: 0, face: 0, arc: 2.4 },
    ],
    pads: [{ z: -60, x: 0 }], wing: ['heli'], hangar: { z0: -45, z1: -29, w: 15, h: 6 },
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 13.5, acc: 0.36, turnR: 240, hp: 3200, ecm: true, sections: 6,
  },
  t_frigate: {
    // Gorshkov: a pyramid mast rising out of the forward superstructure, the 130 mm and the VLS forward, a low
    // after deckhouse with the funnel and the hangar
    key: 't_frigate', faction: 'torsa', team: 1, cls: 'frigate', name: 'TNN Vladimitz', hullNo: '461', label: 'FRIGATE', profile: 'frigate',
    paint: { deck: 0x404e53, hull: 0x667780, super: 0x788993, trim: 0x47545d, anti: 0x802d28, flight: 0x525960 },
    L: 135, B: 16, T: 4.5, D: 6.5, bowRise: 2.8, fine: 2.15, transom: 0.87, flare: 1.025, rake: 10,
    blocks: [
      { kind: 'bridge', z0: 6, z1: 27, w: 12.8, x: 0, base: 0, levels: 3, batter: 0.174, setbacks: [null, [0, 0, 4], [0.1, 0, 8]], bridgeLevel: 2 },
      { kind: 'house', z0: -7, z1: 4.6, w: 10.1, x: 0, base: 0, levels: 3, batter: 0.12, setbacks: [null, [0, 0, 0], [0.25, 0, 0]] },
      { kind: 'house', z0: -45, z1: -8.4, w: 12.5, x: 0, base: 0, levels: 2, batter: 0.09, setbacks: [null, [0.3, 0, 9]] },
    ],
    masts: [{ z: 11, x: 0, base: 15.5, h: 10, type: 'pyramid' }],
    radars: [{ z: 21, x: 0, y: 14, type: 'dome', size: 1.75 }, { z: 11, x: 0, y: 26.6, type: 'rot', size: 1.8 }],
    funnels: [{ z: -14, x: 0, w: 4.5, d: 7, base: 12.5, h: 4 }],
    mounts: [
      { type: 'gun130', z: 42, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 30, x: 0, deck: 0, cells: 16 },
      { type: 'vls', z: 35.5, x: 0, deck: 0, cells: 32, skip: true }, { type: 'ciws', z: -28, x: 3.4, deck: 0, face: 1.6, arc: 1.7 },
      { type: 'ciws', z: -28, x: -3.4, deck: 0, face: -1.6, arc: 1.7 },
    ],
    pads: [{ z: -55, x: 0 }], wing: ['heli'], hangar: { z0: -44, z1: -36, w: 12, h: 6 },
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 14.5, acc: 0.4, turnR: 220, hp: 2900, ecm: true, sections: 6,
  },
  // ------------------------------------------------------------------------------------------------ destroyers
  p_destroyer: {
    // Arleigh Burke: the tall forward superstructure with the SPY faces and the raked tripod mast, the forward and
    // after funnels in low deckhouses, the twin hangars aft, VLS fore and aft
    key: 'p_destroyer', faction: 'pampalona', team: 0, cls: 'destroyer', name: 'PNV Aphrodite', hullNo: '51', label: 'DESTROYER', profile: 'burke',
    L: 155, B: 20, T: 6.3, D: 6, bowRise: 4.4, rake: 11, paint: { hull: 0x959fa8, super: 0xa4adb4, deck: 0x68737b, anti: 0x80322e },
    stations: [[0, 0.69, 0.81, 0.23, 0], [0.1, 0.81, 0.91, 0.58, 0], [0.22, 0.96, 0.99, 0.99, 0.31], [0.47, 1, 1, 1, 0.32], [0.68, 0.96, 1, 1, 0.34],
      [0.79, 0.79, 0.91, 0.98, 0.48], [0.94, 0.26, 0.38, 0.9, 0.86], [1, 0, 0.018, 0.67, 1]],
    blocks: [
      { kind: 'bridge', z0: 13, z1: 34, w: 16.7, x: 0, levels: 4, batter: 0.13, bridgeLevel: 3,
        setbacks: [null, [0, 0, 1], [0.46, 0, 2], [0.55, 0.8, 3.4]] },
      { kind: 'house', z0: -1, z1: 11.6, w: 13, x: 0, levels: 2, batter: 0.146 },
      { kind: 'house', z0: -31, z1: -6, w: 13.4, x: 0, levels: 2, batter: 0.14 },
    ],
    masts: [{ z: 16.6, x: 0, base: 19.6, h: 22 }],
    radars: [{ z: 29, x: 0, y: 13.1, type: 'spy', size: 3 }, { z: 16.6, x: 0, y: 41.6, type: 'rot', size: 1.35 }],
    funnels: [],
    mounts: [
      { type: 'gun127', z: 49, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 41, x: 0, deck: 0, cells: 29 },
      { type: 'vls', z: -41, x: 0, deck: 0, cells: 61 }, { type: 'ciws', z: 36, x: 0, deck: 3, face: 0, arc: 2.4 },
      { type: 'ciws', z: -29, x: 0, deck: 0, face: P, arc: 2.4 }, { type: 'ashm', z: -34, x: 0, deck: 0, face: 1.57, n: 4 },
    ],
    pads: [{ z: -65, x: 0 }], wing: ['heli'],
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 16, acc: 0.43, turnR: 250, hp: 3600, ecm: true, sections: 6,
  },
  t_destroyer: {
    // Udaloy: bridge forward with its lattice foremast, two pairs of side-by-side funnels in a long low deckhouse,
    // the lattice mainmast between them, the twin hangars aft, orange-red decks
    key: 't_destroyer', faction: 'torsa', team: 1, cls: 'destroyer', name: 'TNN Skalanski', hullNo: '480', label: 'DESTROYER', profile: 'destroyer',
    paint: { deck: 0x74463d, hull: 0x899197, super: 0xa6aaae, trim: 0x626970, anti: 0x802d28, flight: 0x525960 },
    L: 163, B: 19.3, T: 6.2, D: 7.5, bowRise: 3, fine: 2.5, transom: 0.86, flare: 1.035, rake: 13,
    blocks: [
      { kind: 'bridge', z0: 5, z1: 27, w: 14, x: 0, base: 0, levels: 4, batter: 0.047, setbacks: [null, [0, 0, 2], [0.35, 1, 3], [0.65, 2, 4]],
        bridgeLevel: 3 },
      { kind: 'house', z0: -27, z1: 3.5, w: 13, x: 0, base: 0, levels: 2, batter: 0.06, setbacks: [null, [0.48, 1, 0]] },
      { kind: 'hangar', z0: -60, z1: -37, w: 15, x: 0, base: 0, levels: 1, inset: 0 },
    ],
    masts: [{ z: 8.5, x: 0, base: 19.5, h: 14, type: 'lattice' }, { z: -14, x: 0, base: 13.5, h: 16, type: 'lattice' }],
    radars: [{ z: 8.5, x: 0, y: 34.5, type: 'rot', size: 2.6 }, { z: -14, x: 0, y: 30.5, type: 'rot', size: 3.2 }],
    funnels: [{ z: -0.8, x: 2.6, w: 3.2, d: 6, base: 13.5, h: 5 }, { z: -0.8, x: -2.6, w: 3.2, d: 6, base: 13.5, h: 5 },
      { z: -21, x: 2.6, w: 3.2, d: 6, base: 13.5, h: 5 }, { z: -21, x: -2.6, w: 3.2, d: 6, base: 13.5, h: 5 }],
    mounts: [
      { type: 'gun100', z: 46, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'gun100', z: 36, x: 0, deck: 2.4, face: 0, arc: 2.6 },
      { type: 'ashm', z: 28.8, x: 4.2, deck: 0, face: 0.12, n: 4 }, { type: 'ashm', z: 28.8, x: -4.2, deck: 0, face: -0.12, n: 4, skip: true },
      { type: 'vls', z: 58, x: 0, deck: 0, cells: 8, round: true }, { type: 'ciws', z: -34, x: 4, deck: 0, face: 1.6, arc: 1.7 },
      { type: 'ciws', z: -34, x: -4, deck: 0, face: -1.6, arc: 1.7 },
    ],
    pads: [{ z: -70, x: 0 }], wing: ['heli', 'heli'],
    boats: 4, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 15.5, acc: 0.4, turnR: 260, hp: 3700, ecm: true, sections: 6,
  },
  // ------------------------------------------------------------------------------------------------ corvettes
  p_corvette: {
    // Freedom: a broad, slab-sided superstructure running most of the length, the pole mast with its radar over the
    // bridge, twin funnels aft, the wide hangar and the big flight deck
    key: 'p_corvette', faction: 'pampalona', team: 0, cls: 'corvette', name: 'PNV Trukaya', hullNo: '1', label: 'CORVETTE', profile: 'freedom',
    L: 118, B: 17.5, T: 4.3, D: 6.5, bowRise: 1.8, rake: 8,
    stations: [[0, 0.89, 0.98, 0.31, 0], [0.06, 0.94, 1, 0.65, 0], [0.15, 0.98, 1, 0.96, 0], [0.5, 1, 1, 1, 0], [0.73, 0.95, 1, 0.97, 0.12],
      [0.84, 0.81, 0.96, 0.88, 0.46], [0.92, 0.46, 0.7, 0.71, 0.79], [1, 0, 0.02, 0.39, 1]],
    paint: { hull: 0xb6bcc0, super: 0xb1b8be, deck: 0x777c7e, anti: 0x8e211d },
    blocks: [
      { kind: 'bridge', z0: -6, z1: 27, w: 15.4, x: 0, levels: 3, batter: 0.105, bridgeLevel: 2, setbacks: [null, [0, 0, 3], [0.1, 0, 7]] },
      { kind: 'house', z0: -18, z1: -7.3, w: 15.4, x: 0, levels: 3, batter: 0.105 },
      { kind: 'hangar', z0: -30, z1: -19.3, w: 15.4, x: 0, levels: 1, batter: 0.105 },
    ],
    masts: [{ z: 4, x: 0, base: 15.5, h: 16, type: 'pole' }],
    radars: [{ z: 4, x: 0, y: 31.5, type: 'rot', size: 1.55 }, { z: 11, x: 2.7, y: 16.3, type: 'dome', size: 1.05 }],
    funnels: [],
    mounts: [
      { type: 'gun57', z: 34, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'ram', z: -25, x: 0, deck: 0, face: P, arc: 2.6 },
      { type: 'ashm', z: -2, x: -3, deck: 0, face: -1.57, n: 4 }, { type: 'hmg', z: 12, x: 5, deck: 0, face: 1.4, arc: 1.4 },
    ],
    pads: [{ z: -44, x: 0 }], wing: ['heli'], hangar: { z0: -30, z1: -19.3, w: 15.4, h: 6 },
    boats: 3, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 20, acc: 0.55, turnR: 180, hp: 2200, ecm: true, sections: 5,
  },
  t_corvette: {
    // Project 20380: a compact stealthy superstructure with the pyramid mast, 100 mm forward with the VLS behind it,
    // the funnel and the hangar aft
    key: 't_corvette', faction: 'torsa', team: 1, cls: 'corvette', name: 'TNN Zatziyana', hullNo: '530', label: 'CORVETTE', profile: 'corvette',
    paint: { deck: 0x99423a, hull: 0x88919d, super: 0xa2a9b1, trim: 0x566272, anti: 0x802d28, flight: 0x525960 },
    L: 104, B: 13, T: 3.7, D: 6, bowRise: 2.4, fine: 2.7, transom: 0.935, flare: 1.052, rake: 7,
    blocks: [
      { kind: 'bridge', z0: -1, z1: 21, w: 10.7, x: 0, base: 0, levels: 3, batter: 0.16, setbacks: [null, [0.1, 0.5, 3], [0.25, 1, 6]], bridgeLevel: 2 },
      { kind: 'house', z0: -29, z1: -2.6, w: 10.5, x: 0, base: 0, levels: 2, batter: 0.096, setbacks: [null, [0.7, 0.5, 5]] },
    ],
    masts: [{ z: 8, x: 0, base: 15, h: 11, type: 'pyramid' }],
    radars: [{ z: 13, x: 0, y: 16, type: 'dome', size: 1.18 }, { z: 8, x: 0, y: 26.6, type: 'rot', size: 1.6 }],
    funnels: [{ z: -12, x: 0, w: 3.5, d: 5, base: 12, h: 3 }],
    mounts: [
      { type: 'gun100', z: 29, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'vls', z: 23.8, x: 0, deck: 0, cells: 12, round: true },
      { type: 'ashm', z: -6, x: 0, deck: 0, face: 1.57, n: 4 }, { type: 'ciws', z: 4, x: 0, deck: 0, face: 0, arc: 2.2 },
      { type: 'ciws', z: -24, x: 0, deck: 0, face: P, arc: 2.2 },
    ],
    pads: [{ z: -42, x: 0 }], wing: ['heli'], hangar: { z0: -34, z1: -28, w: 10, h: 5.5 },
    boats: 3, ncu: NCU_ESCORT, crewmen: 100,
    vmax: 14, acc: 0.5, turnR: 160, hp: 1900, ecm: true, sections: 5,
  },
  // ------------------------------------------------------------------------------------------------ amphibious
  p_amphib: {
    key: 'p_amphib', faction: 'pampalona', team: 0, cls: 'amphib', name: 'PNV Aria Mantis', hullNo: '17', label: 'AMPHIBIOUS ASSAULT SHIP',
    profile: 'sanantonio',
    L: 208, B: 31.9, T: 7, D: 11.8, bowRise: 1.45, rake: 5, paint: { hull: 0x87959f, super: 0x96a4ad, deck: 0x606c74, anti: 0x183f73 },
    stations: [[0, 0.87, 0.98, 0.49, 0], [0.09, 0.94, 1, 0.83, 0], [0.23, 1, 1, 1, 0], [0.54, 1, 1, 1, 0], [0.69, 0.979, 1, 1, 0.72], [0.8, 0.89, 0.96, 0.99, 1],
      [0.9, 0.65, 0.74, 0.97, 1], [0.975, 0.28, 0.34, 0.89, 1], [1, 0, 0.033, 0.69, 1]],
    blocks: [
      { kind: 'bridge', z0: 22, z1: 69, w: 24, x: 0.7, levels: 4, batter: 0.106, bridgeLevel: 3,
        setbacks: [null, [0.28, 0.4, 1.6], [0.68, 1.3, 3.3], [1.16, 2.9, 5.2]] },
      { kind: 'house', z0: -9, z1: 20.6, doorFraction: 0.36, w: 24, x: 0.7, levels: 2, batter: 0.105 },
      { kind: 'house', z0: -26, z1: -10.4, w: 27, x: 0, levels: 4, batter: 0.15 },
      { kind: 'hangar', z0: -37, z1: -27.4, w: 26, x: 0, levels: 1 },
    ],
    masts: [{ z: 50, x: 0, base: 25, h: 16 }, { z: -18.2, x: 0, base: 23.8, h: 19 }],
    radars: [{ z: 42, x: 6, type: 'dome', size: 1.42 }, { z: 42, x: -5.5, type: 'dome', size: 1.42 }],
    funnels: [],
    mounts: [
      { type: 'ram', z: 71.7, x: 0, deck: 2.4, face: 0, arc: 1.8 }, { type: 'ram', z: -34, x: -8, deck: 0, face: P, arc: 1.8 },
      { type: 'gun57', z: 81, x: 0, deck: 0, face: 0, arc: 2.4 }, { type: 'hmg', z: 31, x: 8, deck: 0, face: 1.5, arc: 1.5 },
      { type: 'hmg', z: 31, x: -6.6, deck: 0, face: -1.5, arc: 1.5 },
    ],
    flightDeck: { y: 11.8, z0: -104, z1: -37, port: 15.6, stbd: 15.6, angle: 0, aftOnly: true },
    wellDeck: { z0: -104, z1: -4, w: 17, y: -1.2 },
    pads: [{ z: -56, x: 0 }, { z: -88, x: 0 }], wing: ['transportheli', 'attackheli'],
    landingCraft: 2, troops: 0,
    boats: 6, ncu: NCU_AMPHIB, crewmen: 100,
    vmax: 11, acc: 0.25, turnR: 340, hp: 5200, ecm: true, sections: 7,
  },
  t_amphib: {
    key: 't_amphib', faction: 'torsa', team: 1, cls: 'amphib', name: 'TNN Dr. Tropoz', hullNo: '901', label: 'AMPHIBIOUS ASSAULT SHIP',
    paint: { anti: 0x922f29, flight: 0x656c71 }, lines: 'amphib',
    L: 220, B: 38, T: 7.5, D: 10, bowRise: 2, fine: 2.1, transom: 0.86, flare: 1.06, rake: 7,
    flightDeck: { y: 19, z0: -110, z1: 110, port: 20, stbd: 21, angle: 0, bow: 'amphib' },
    hangar: { z0: -80, z1: 70, w: 28, y0: 10, h: 7.5 },
    wellDeck: { z0: -110, z1: 14, w: 19, y: -1.2 },
    blocks: [{ kind: 'island', z0: -17, z1: 47, w: 11, x: -15, base: 19, levels: 5, batter: 0.041,
      setbacks: [null, null, null, [0.3, 0, 1], [0.5, 12, 5]], bridgeLevel: 3 }],
    masts: [{ z: 6, x: -15, base: 34, h: 17 }, { z: 34, x: -15, base: 34, h: 10 }],
    radars: [{ z: 6, x: -15, y: 52, type: 'rot', size: 1.74 }],
    funnels: [{ z: -9, x: -15, w: 7.2, d: 9, h: 6.4 }, { z: 20, x: -15, w: 6.9, d: 10, h: 3 }],
    mounts: [
      { type: 'ciws', z: 100, x: 16, deck: 16, face: 0.7, arc: 1.7 }, { type: 'ciws', z: -106, x: -17, deck: 16, face: P + 0.7, arc: 1.7 },
      { type: 'sam', z: 96, x: -15, deck: 16, face: -0.7, arc: 1.6 }, { type: 'sam', z: -104, x: 15, deck: 16, face: P - 0.7, arc: 1.6 },
      { type: 'gun76', z: 104, x: 0, deck: 8.6, face: 0, arc: 1.9, skip: true },
    ],
    pads: [{ z: 65, x: 10 }, { z: 30, x: 10 }, { z: -5, x: 10 }, { z: -40, x: 10 }, { z: -75, x: 10 }, { z: -55, x: -9 }],
    wing: ['transportheli', 'transportheli', 'attackheli'],
    landingCraft: 2, troops: 0,
    boats: 6, ncu: NCU_AMPHIB, crewmen: 100,
    vmax: 11, acc: 0.25, turnR: 350, hp: 5600, ecm: true, sections: 7,
  },
};

// =====================================================================================================================
// Respawnable naval vessels (small craft): RHIB, landing craft, missile boat, patrol boat for each faction.
//
// They are ships like the others (walkable decks, crewed mounts, module damage, flooding), with `small: true`: no
// interior below deck, no classified folders, no brows; their fittings are built by craft-model.js (`fit`). Unlike
// the warships they come back: a lost craft is replaced at her home mooring after `respawn` seconds (craft.js).
// `count` hulls of each are expanded below into one def per hull (key + number, the model shared by `model`).
//
//   seats     passengers carried (jockey seats on a RHIB, the well of a landing craft, the deck of the boats)
//   cargo     landing craft: the vehicle deck (ship-local rectangle) vehicles drive onto over the bow ramp
//   ramp      landing craft: the bow ramp (length, width) lowered onto a beach or a slip
//   davits    patrol boat: RHIBs carried in davits / on the stern ramp, launched like lifeboats
//   foils     missile boat (Pampalona): hydrofoil; foilborne above `foilV` m/s, the hull lifted clear of the water
//   lacm      land-attack cruise missiles in the `lacm` launchers; ashm the anti-ship rounds per canister mount
//   moor      where she lies at home: 'slip' (a harbour slip, bow to the ramp), 'quay' (along the basin's quay),
//             'pier' (outboard along a pier, after the warship there)
// =====================================================================================================================

const NCU_RHIB = [['CAPTAIN', 1]];
const NCU_LC = [['CAPTAIN', 1], ['DECKOP', 1], ['MECH_NAV', 1]];
const NCU_MB = [['CAPTAIN', 1], ['MECH_NAV', 1], ['FIRE', 1], ['SPOTTER', 1]];
const NCU_PB = [['CAPTAIN', 1], ['MECH_NAV', 1], ['MED_NAV', 1], ['FIRE', 1], ['SPOTTER', 1], ['DECKOP', 1]];

/** The small-craft classes, in roster order. */
export const CRAFT_CLASSES = ['rhib', 'lcraft', 'missileboat', 'patrolboat'];
export const CRAFT_LABEL = { rhib: 'RHIB', lcraft: 'LANDING CRAFT', missileboat: 'MISSILE BOAT', patrolboat: 'PATROL BOAT' };

const CRAFT_SPECS = {
  // ------------------------------------------------------------------------------------------------ Torsa
  t_rhib: {
    // "Hunkdakriz" (reference sheet 1): deep-V hull inside a grey inflatable collar, two rows of six suspension jockey
    // seats either side of the centreline, the steering console amidships under a T-top with its radar post, a
    // hydraulic platform over the twin waterjets aft, a 12.7 mm on the platform and another on the bow
    faction: 'torsa', team: 1, cls: 'rhib', name: 'Hunkdakriz', hullNo: 'H', count: 4, lines: 'rhib',
    L: 11.6, B: 3.0, T: 0.6, D: 1.05, bowRise: 0.55, fine: 1.7, transom: 0.86, flare: 1.08, rake: 1.6,
    fit: 'rhib', seats: 12, seatRows: 2, collar: 0x87929a, console: { z: 0.86 }, platform: true, jets: 2,
    mounts: [{ type: 'hmg', z: 4.3, x: 0, deck: 0, face: 0, arc: 1.9 }, { type: 'hmg', z: -5.0, x: 0, deck: 0.2, face: Math.PI, arc: 1.9 }],
    ncu: NCU_RHIB, crewmen: 0, boats: 0,
    vmax: 19, acc: 2.4, turnR: 26, hp: 160, sections: 2, respawn: 120, moor: 'quay',
    paint: { hull: 0x7c868e, deck: 0x727d84, anti: 0x2c2f31, boot: 0x2c2f31 },
  },
  t_lcraft: {
    // "TNN Yakashta" (reference sheet 2): a ramped landing craft, the long open vehicle well forward, a two-level
    // bridge house aft with the lattice mast, the 30 mm gun mount on the forecastle beside the ramp
    faction: 'torsa', team: 1, cls: 'lcraft', name: 'TNN Yakashta', hullNo: '7', count: 3, lines: 'lcraft',
    L: 34, B: 8.8, T: 1.2, D: 1.5, bowRise: 0, fine: 7, transom: 0.94, flare: 1.02, rake: 1.4, squareBow: true,
    fit: 'lcraft', seats: 24, cargo: { z0: -5.5, z1: 13.4, w: 6.4 }, ramp: { len: 3.45, w: 5.6 },
    blocks: [{ kind: 'bridge', z0: -15.6, z1: -7.6, w: 6.3, x: 0, base: 0, levels: 1, batter: 0.062, bridgeLevel: 0 }],
    masts: [{ z: -10.5, x: 0, base: 4.5, h: 5.7, type: 'lattice' }],
    radars: [{ z: -10.5, x: 0, y: 11, type: 'rot', size: 1.0 }],
    funnels: [{ z: -14.2, x: 0, w: 1.6, d: 1.6, base: 4.5, h: 1.6 }],
    mounts: [{ type: 'ciws', z: 13.5, x: 3.37, deck: 1.82, face: 0.3, arc: 2.2 }, { type: 'hmg', z: -6.8, x: 3.3, deck: 0, face: 1.3, arc: 1.6 }],
    ncu: NCU_LC, crewmen: 2, boats: 0,
    vmax: 6.5, acc: 0.45, turnR: 55, hp: 700, sections: 3, respawn: 240, moor: 'slip',
    paint: { hull: 0x7c868e, deck: 0x626c74, anti: 0x2b2d2e, boot: 0x262829 },
  },
  t_missileboat: {
    // "TNN Kashamir" (reference sheet 3): fast missile corvette; red hull and decks, the 76 mm forward, the bridge and
    // lattice mast amidships, two pairs of big canisters angled out over the beam, two 30 mm mounts aft
    faction: 'torsa', team: 1, cls: 'missileboat', name: 'TNN Kashamir', hullNo: '95', count: 2, lines: 'missileboat',
    L: 56, B: 10.2, T: 2.6, D: 3.6, bowRise: 1.4, fine: 2.6, transom: 0.8, flare: 1.08, rake: 3,
    fit: 'missileboat', lowerDeck: true, companionwayZ: -26, paint: { deck: 0x963c38, anti: 0x892c2c },
    blocks: [
      { kind: 'bridge', z0: -2, z1: 11.5, w: 5.6, x: 0, levels: 2, batter: 0.065, setbacks: [null, [0.1, 1, 0.65]], bridgeLevel: 1 },
      { kind: 'house', z0: -17, z1: -3.6, w: 5.2, x: 0, levels: 1, batter: 0.074 },
    ],
    masts: [{ z: 1, x: 0, base: 9.6, h: 8.6 }],
    radars: [{ z: 1, x: 0, y: 19.2, type: 'rot', size: 1.15 }, { z: 6, x: 0, y: 10.6, type: 'dome', size: 0.85 }],
    funnels: [{ z: -6, x: 0, w: 2, d: 3, base: 6.6, h: 1.4 }],
    mounts: [
      { type: 'gun76', z: 20, x: 0, deck: 0, face: 0, arc: 2.6 },
      { type: 'ashm', z: -6.7, x: 4.12, deck: 0, face: 0.35, n: 2, rounds: 4 },
      { type: 'lacm', z: -6.7, x: -4.12, deck: 0, face: -0.35, n: 2, rounds: 6 },
      { type: 'ciws', z: -18, x: 2.2, deck: 0.8, face: Math.PI - 0.6, arc: 2.0 },
      { type: 'ciws', z: -18, x: -2.2, deck: 0.8, face: Math.PI + 0.6, arc: 2.0, skip: true },
    ],
    ncu: NCU_MB, crewmen: 6, boats: 0, seats: 8,
    vmax: 18, acc: 0.9, turnR: 110, hp: 1100, ecm: true, sections: 4, respawn: 420, moor: 'pier',
    // (naval grey like the frigates: the faction hull paint, standard antifouling and boot-top)
  },
  t_patrolboat: {
    // "TNN Victor" (reference sheet 4: Project 22460): long forecastle, the superstructure forward with the 30 mm
    // ahead of it, two RHIBs in their davits amidships, the long helicopter deck aft
    faction: 'torsa', team: 1, cls: 'patrolboat', name: 'TNN Victor', hullNo: '051', count: 2, lines: 'patrolboat',
    L: 62, B: 10.6, T: 3.0, D: 4.4, bowRise: 1.6, fine: 2.5, transom: 0.82, flare: 1.08, rake: 3,
    fit: 'patrolboat', lowerDeck: true, companionwayZ: -18.7, paint: { deck: 0x59656d, anti: 0x353d44 },
    blocks: [
      { kind: 'bridge', z0: 0.6, z1: 15, w: 8.2, x: 0, levels: 2, batter: 0.12, setbacks: [null, [0.16, 1.1, 4.3]], bridgeLevel: 1 },
      { kind: 'house', z0: -13, z1: -1, w: 4.2, x: 0, levels: 1, batter: 0.09 },
    ],
    masts: [{ z: 4.6, x: 0, base: 10.4, h: 8 }],
    radars: [{ z: 4.6, x: 0, y: 19.4, type: 'rot', size: 1.2 }, { z: 8, x: 0, y: 11, type: 'dome', size: 0.73 }],
    funnels: [{ z: -11, x: 0, w: 2.2, d: 3, base: 10.4, h: 1.6 }],
    mounts: [{ type: 'ciws', z: 18.6, x: 0, deck: 0, face: 0, arc: 2.5 }, { type: 'hmg', z: 9, x: 4.4, deck: 0, face: 1.4, arc: 1.5 }, { type: 'hmg', z: 9, x: -4.4, deck: 0, face: -1.4, arc: 1.5 }],
    pads: [{ z: -24, x: 0 }], wing: [],
    davits: 2, boats: 0, seats: 16, supply: 6,
    ncu: NCU_PB, crewmen: 8,
    vmax: 15, acc: 0.6, turnR: 140, hp: 1500, sections: 4, respawn: 360, moor: 'pier',
  },
  // ------------------------------------------------------------------------------------------------ Pampalona
  p_rhib: {
    // "Mark VI" (reference sheet 5): long RHIB, the collar round a deep-V hull, two rows of jockey seats, the
    // console with its radar arch, a 12.7 mm on the bow and another aft, twin outboards
    faction: 'pampalona', team: 0, cls: 'rhib', name: 'Mark VI', hullNo: 'M', count: 4, profile: 'rib',
    L: 11.0, B: 2.72, T: 0.58, D: 0.84, bowRise: 0.38, rake: 1.36,
    stations: [[0, 0.88, 0.93, 0.8, 0], [0.15, 0.96, 1, 0.95, 0], [0.51, 1, 1, 1, 0], [0.71, 0.87, 0.97, 0.92, 0.12], [0.85, 0.55, 0.76, 0.76, 0.55],
      [0.96, 0.17, 0.31, 0.45, 0.96], [1, 0, 0.02, 0.18, 1]],
    fit: 'rhib', seats: 10, collar: 0x41494c, console: { z: 1.43 }, platform: true, jets: 2,
    mounts: [{ type: 'hmg', z: 3.78, x: 0, deck: 0, face: 0, arc: 1.9 }, { type: 'hmg', z: -4.86, x: 0, deck: 0, face: Math.PI, arc: 1.9 }],
    ncu: NCU_RHIB, crewmen: 0, boats: 0,
    vmax: 18, acc: 2.2, turnR: 26, hp: 150, sections: 2, respawn: 120, moor: 'quay',
    paint: { hull: 0x4a4f4c, deck: 0x2f3331, anti: 0x2a2c2b, boot: 0x2a2c2b },
  },
  p_lcraft: {
    // "Mc. Custar" (reference sheet 6): an LCM: the open well with high sides and the bow ramp, the wheelhouse and
    // exhausts aft, gussets along the well coaming
    faction: 'pampalona', team: 0, cls: 'lcraft', name: 'Mc. Custar', hullNo: '8', count: 3, profile: 'lighter',
    L: 26, B: 7.4, T: 1.45, D: 1.3, bowRise: 0, rake: 0.86, squareBow: true,
    stations: [[0, 0.84, 0.89, 0.29, 0], [0.12, 0.95, 1, 0.64, 0], [0.31, 1, 1, 1, 0], [0.64, 1, 1, 0.97, 0], [0.86, 0.98, 1, 0.58, 0], [0.94, 0.93, 0.98, 0.34, 0],
      [1, 0.75, 0.82, 0.12, 0]],
    fit: 'lcraft', seats: 20, cargo: { z0: -5.7, z1: 10.8, w: 5.35 }, ramp: { len: 3.12, w: 5.28 },
    blocks: [{ kind: 'bridge', z0: -11.06, z1: -7.68, w: 3.28, x: 0, levels: 1, batter: 0.012, bridgeLevel: 0 }],
    masts: [{ z: -10.2, x: 0, base: 4.3, h: 3.85, type: 'pole' }],
    radars: [], funnels: [],
    mounts: [{ type: 'hmg', z: -6.0, x: 2.6, deck: 0, face: 0.8, arc: 1.7 }, { type: 'hmg', z: -6.0, x: -2.6, deck: 0, face: -0.8, arc: 1.7 }],
    ncu: NCU_LC, crewmen: 2, boats: 0,
    vmax: 6, acc: 0.45, turnR: 45, hp: 560, sections: 3, respawn: 240, moor: 'slip',
    paint: { hull: 0x5d6660, deck: 0x4a4f4b, anti: 0x2b2f30, boot: 0x262829 },
  },
  p_missileboat: {
    // "PNV Sequite" (reference sheet 7: Pegasus-class hydrofoil): a short deep hull on three foils (one forward,
    // two aft), the 76 mm on the foredeck, the deckhouse with the radome on its lattice mast, the two banks of four
    // canisters on the after deck angled out to either quarter
    faction: 'pampalona', team: 0, cls: 'missileboat', name: 'PNV Sequite', hullNo: '1', count: 2, profile: 'pegasus',
    L: 40, B: 8.6, T: 2.0, D: 2.64, bowRise: 0.68, rake: 3, paint: { hull: 0xa6abad, super: 0xb8bfc1, deck: 0x58616a, anti: 7568000, boot: 0x161b20 },
    stations: [[0, 0.77, 0.86, 0.68, 0], [0.17, 0.89, 0.88, 0.86, 0], [0.31, 0.98, 1, 0.98, 0], [0.58, 1, 1, 1, 0], [0.73, 0.91, 0.96, 0.95, 0.25],
      [0.86, 0.68, 0.81, 0.88, 0.64], [0.97, 0.22, 0.37, 0.6, 0.96], [1, 0, 0.034, 0.34, 1]],
    fit: 'missileboat', foils: { fz: 13.6, az: -10.3, span: 8.2, depth: 6.45 }, foilV: 11,
    blocks: [{ kind: 'bridge', z0: -10.1, z1: 8, w: 6.18, x: 0, levels: 2, batter: 0.046, bridgeLevel: 1, bridgeDoorFraction: 0.83,
      setbacks: [null, [0.14, 7, 0.31]] }],
    masts: [{ z: -4.78, x: 0, base: 5.8, h: 10.4 }],
    radars: [{ z: -4.78, x: 0, y: 16.2, type: 'rot', size: 1.02 }],
    funnels: [],
    mounts: [
      { type: 'gun76', z: 11.65, x: 0, deck: 0, face: 0, arc: 2.6 },
      { type: 'ashm', z: -17.4, x: 2.28, deck: 0, face: -0.39, n: 4, rounds: 4 },
      { type: 'lacm', z: -17.4, x: -2.28, deck: 0, face: 0.39, n: 4, rounds: 6 },
      { type: 'hmg', z: -7.5, x: 2.25, deck: 0, face: 1.4, arc: 1.5 },
    ],
    ncu: NCU_MB, crewmen: 5, boats: 0, seats: 8,
    vmax: 24, acc: 1.2, turnR: 120, hp: 950, ecm: true, sections: 4, respawn: 420, moor: 'pier',
  },
  p_patrolboat: {
    // "PNV Camine" (reference sheet 8): a fast patrol boat: the gun forward, the bridge house amidships with its
    // pole mast, an open after deck with the stern ramp and the RHIB on it, a 12.7 mm each side aft
    faction: 'pampalona', team: 0, cls: 'patrolboat', name: 'PNV Camine', hullNo: '21', count: 2, profile: 'cutter',
    L: 51, B: 7.85, T: 2.17, D: 3.0, bowRise: 1.33, rake: 3.8,
    stations: [[0, 0.87, 0.95, 0.46, 0], [0.14, 0.95, 0.99, 0.53, 0], [0.19, 0.97, 1, 1, 0], [0.52, 1, 1, 0.93, 0], [0.76, 0.85, 0.93, 0.75, 0.41],
      [0.89, 0.54, 0.67, 0.62, 0.74], [0.97, 0.15, 0.23, 0.42, 0.96], [1, 0, 0.015, 0.2, 1]],
    paint: { hull: 0x939da3, super: 0xa6aeb0, deck: 0x626f72, anti: 0x343f43 },
    fit: 'patrolboat', sternRamp: true, lowerDeck: true, companionwayZ: -16.7,
    blocks: [{ kind: 'bridge', z0: -0.65, z1: 13.7, w: 5.34, x: 0, levels: 2, batter: 0.04, bridgeLevel: 1, setbacks: [null, [0, 0, 4.2]] },
      { kind: 'house', z0: -10, z1: -2, w: 4.38, x: 0, levels: 1 }],
    masts: [{ z: 1, x: 0, base: 9, h: 7.9, type: 'lattice' }],
    radars: [{ z: 1, x: 0, y: 16.9, type: 'rot', size: 1.28 }],
    funnels: [],
    mounts: [{ type: 'gun57', z: 17, x: 0, deck: 0, face: 0, arc: 2.6 }, { type: 'hmg', z: -8.8, x: 0, deck: 0, face: P, arc: 1.5 }, { type: 'hmg', z: -3.4, x: -1.4, deck: 0, face: -1.6, arc: 1.5 }],
    davits: 1, boats: 0, seats: 12, supply: 4,
    ncu: NCU_PB, crewmen: 6,
    vmax: 17, acc: 0.8, turnR: 100, hp: 1100, sections: 4, respawn: 360, moor: 'pier',
  },
};

// one def per hull: `t_rhib1` … (the model is shared: `model`)
for (const [key, spec] of Object.entries(CRAFT_SPECS)) {
  for (let i = 0; i < spec.count; i++) {
    const k = `${key}${i + 1}`;
    SHIP_DEFS[k] = {
      ...spec, key: k, model: key, inst: i, small: true,
      name: spec.cls === 'rhib' ? `${spec.name} ${i + 1}` : spec.count > 1 ? `${spec.name} ${['I', 'II', 'III', 'IV'][i]}` : spec.name,
      hullNo: spec.cls === 'rhib' ? `${spec.hullNo}${i + 1}` : `${spec.hullNo}${i + 1}`,
      label: CRAFT_LABEL[spec.cls], mounts: spec.mounts.map((m) => ({ ...m })),
      blocks: spec.blocks ? spec.blocks.map((b) => ({ ...b })) : [], masts: spec.masts || [], radars: spec.radars || [], funnels: spec.funnels || [],
      pads: spec.pads || [], wing: spec.wing || [],
    };
  }
}

// (all with the same fields in the same order, like the vehicles': 18 shapes among 34 ships made every read a slow one)
{
  const names = new Set(); for (const k in SHIP_DEFS) for (const n in SHIP_DEFS[k]) names.add(n);
  for (const k in SHIP_DEFS) { const from = SHIP_DEFS[k], def = /** @type {any} */ ({}); for (const n of names) def[n] = from[n]; SHIP_DEFS[k] = def; }
}

/** Is this def a respawnable small craft? */
export const isCraft = (def) => !!(def && def.small);

/** Lifeboat / landing-craft defs: small craft driven by the same dynamics. */
export const CRAFT_DEFS = {
  lifeboat: { key: 'lifeboat', cls: 'lifeboat', L: 8.5, B: 3, T: 0.7, D: 1.6, vmax: 6, acc: 0.6, turnR: 18, hp: 120, seats: 25 },
  lcm: { key: 'lcm', cls: 'landing', L: 22, B: 6.4, T: 1.2, D: 2.6, vmax: 7, acc: 0.5, turnR: 35, hp: 600, seats: 20 },
};

/** Class display order and the per-team roster. */
export const SHIP_ORDER = ['carrier', 'amphib', 'cruiser', 'destroyer', 'frigate', 'corvette', 'missileboat', 'patrolboat', 'lcraft', 'rhib'];
export const shipsOfTeam = (team) => Object.values(SHIP_DEFS).filter((d) => d.team === team).sort((a, b) => SHIP_ORDER.indexOf(a.cls) - SHIP_ORDER.indexOf(b.cls) || (a.inst || 0) - (b.inst || 0));

/** NCU list (role keys, expanded) for a def. */
/**
 * The embarked aircrew (apart from the ship's company): the pilots of her own air group, who fly nothing else —
 * six for a carrier's wing, three for an amphibious ship, one per helicopter of an escort's flight.
 */
export function aviatorCount(def) {
  return def.cls === 'carrier' ? 6 : def.cls === 'amphib' ? 3 : (def.wing || []).length;
}

export function ncuList(def) {
  const out = [];
  for (const [r, n] of def.ncu) for (let i = 0; i < n; i++) out.push(r);
  return out;
}
