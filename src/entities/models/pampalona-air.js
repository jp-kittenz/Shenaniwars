import {
  PAINT, TEAM, DARK, STEEL, RUBBER, GLASS, LENS, box, cyl, tubeX, tubeZ, sphere, cone, mirror, place, fuselage,
  wing, wingLine, fin, stationAt, halfWidthAt, rotor, smallRotor, propeller, navLights, pitot, antenna,
  heliLeg, COCKPIT, COCKPIT2, CABIN2, MFD, MFD2, tagInterior,
} from './aerokit.js';
import { cutFuselage } from './cockpits.js';
import { side, smoothNormals } from './kit.js';
import { INT } from './cabs.js';
import { heliBody, jetCockpit, b8, bomb, aam, nozzle } from './aircraft-models.js';

/**
 * Pampalona air arm (roster part 2), built on the aircraft kit like the Torsa aircraft: fuselages lofted through
 * stations, hollow skins with framed glazing where people sit (furnished flight decks, tandem attack cockpits,
 * troop cabins and a cargo hold), airfoil wings / fins / blades, rotor heads, propellers that spin about the
 * forward axis, stores matching each mount's muzzles. Ground coordinates, +Z forward, +X left.
 */

// ------------------------------------------------------------------ paint

const OD_GREEN = { base: [0x4a5238], belly: 0x454c36 };
const HELO_GREEN = { base: [0x3f4636], belly: 0x3a4032 };
const NAVY_GREY = { base: [0x737a7e], belly: 0x81888c };
const SOF_BLACK = { base: [0x2b2e30], belly: 0x2b2e30 };
const HOG = { base: [0x6f777b, 0x5d6468], belly: 0x868d91, scale: 2.4 };
const LO_GREY = { base: [0x666b70], belly: 0x6c7176 };
const RAPTOR = { base: [0x8a9095, 0x777d82], belly: 0x8f959a, scale: 3.2 };
const VIPER = { base: [0x8d9499, 0x737a7f], belly: 0x9ca3a8, scale: 2.6 };
const WARDEN = { base: [0x566579], belly: 0x737f91 };
const SPARTAN = { base: [0x787f83], belly: 0x8f969a, panels: true };
const LAU = 0x5f6650, MISSILE = 0xd4d7d2, HELLFIRE = 0x5d6450;

// ------------------------------------------------------------------ shared parts

/** Pampalona roundel (team colour disc with a dark ring) facing ±X on a fuselage side, or up on a wing (`up`). */
function roundel(x, y, z, r, up = false) {
  const disc = cyl(r, r, 0.02, 18, 0, 0, 0, TEAM), rim = cyl(r * 1.18, r * 1.18, 0.012, 18, 0, -0.006, 0, DARK);
  if (up) return [disc.translate(x, y, z), rim.translate(x, y, z)];
  return [place(disc, x, y, z, 0, 0, Math.PI / 2), place(rim, x - Math.sign(x || 1) * 0.006, y, z, 0, 0, Math.PI / 2)];
}

/** Hellfire launcher: rail beam and four missiles (2 × 2) hanging under a pylon at (x, y, z). */
function hellfireRack(x, y, z, len = 1.55) {
  const p = [box(0.12, 0.2, len * 0.8, x, y + 0.22, z, DARK), box(0.5, 0.06, len * 0.75, x, y + 0.12, z, DARK)];
  for (const dx of [-0.14, 0.14]) for (const dy of [0, -0.24]) {
    p.push(tubeZ(0.085, 0.085, z - len / 2, z + len / 2 - 0.22, x + dx, y + dy, 10, HELLFIRE), cone(0.085, 0.22, 10, x + dx, y + dy, z + len / 2 - 0.11, HELLFIRE, Math.PI / 2),
      ...[0, 1, 2, 3].map((k) => place(box(0.01, 0.1, 0.16, 0, 0.09, 0, HELLFIRE), x + dx, y + dy, z - len / 2 + 0.12, 0, 0, (k * Math.PI) / 2 + Math.PI / 4)));
  }
  return p;
}

/** Skids: two tubes on bowed cross tubes up to the belly (yBelly) at z0 / z1. */
function skids(x, zA, zB, zC0, zC1, yBelly, r = 0.045) {
  const p = [];
  for (const s of [-1, 1]) {
    p.push(tubeZ(r, r, zA, zB, s * x, r, 8, STEEL), place(tubeZ(r, r, 0, 0.35, 0, 0, 8, STEEL), s * x, r + 0.07, zB, -0.45, 0, 0));
    for (const zc of [zC0, zC1]) p.push(box(0.07, yBelly - r, 0.07, s * (x - 0.05), (yBelly + r) / 2, zc, STEEL, 0, 0, s * 0.18));
  }
  for (const zc of [zC0, zC1]) p.push(box(x * 1.6, 0.06, 0.07, 0, yBelly - 0.02, zc, STEEL));
  return p;
}

/** Pintle door gun (M240 / GAU-21): { yaw, pitch }. */
function doorGun(barrel, heavy = false) {
  const r = heavy ? 0.03 : 0.022;
  return {
    yaw: [box(0.06, 0.5, 0.06, 0, -0.3, 0, DARK), box(0.2, 0.06, 0.2, 0, -0.06, 0, STEEL)],
    pitch: [box(heavy ? 0.16 : 0.12, heavy ? 0.18 : 0.15, 0.85, 0, 0, 0.3, DARK), box(0.16, 0.18, 0.22, 0.14, -0.04, 0.18, 0x4a5530),
      tubeZ(r, r * 0.85, 0.6, 0.6 + barrel, 0, 0.02, 8, STEEL), box(0.04, 0.12, 0.06, 0, -0.1, -0.05, DARK), ...(heavy ? [tubeZ(0.05, 0.05, 0.55 + barrel, 0.62 + barrel, 0, 0.02, 8, DARK)] : [])],
  };
}

/** Second instrument panel for the front (gunner) seat of a tandem cockpit, with its sight and grips. */
function gunnerStation(y, z, w) {
  return tagInterior([box(w, 0.42, 0.12, 0, y, z, COCKPIT, -0.15), box(w, 0.05, 0.22, 0, y + 0.23, z + 0.05, COCKPIT),
    box(0.18, 0.15, 0.02, -0.14, y + 0.02, z - 0.07, MFD, -0.15), box(0.18, 0.15, 0.02, 0.14, y + 0.02, z - 0.07, MFD2, -0.15),
    box(0.16, 0.2, 0.3, 0, y + 0.05, z - 0.2, DARK), box(0.1, 0.06, 0.06, 0, y + 0.18, z - 0.32, LENS), // sight / TEDAC hood
    ...[-0.22, 0.22].map((x) => box(0.05, 0.12, 0.06, x, y - 0.1, z - 0.42, RUBBER))]);
}

/** Tandem attack-helicopter canopy openings: front (gunner) and raised rear (pilot) panes, a centre spine left. */
function tandemHoles(gz0, gz1, step, pz0) {
  return [
    { z0: gz1 - 0.55, z1: gz1, v0: 0.3, v1: 0.7, glass: true }, // gunner windscreen
    { z0: gz0, z1: gz1 - 0.6, v0: 0.08, v1: 0.44, glass: true }, { z0: gz0, z1: gz1 - 0.6, v0: 0.56, v1: 0.92, glass: true },
    { z0: step - 0.25, z1: step + 0.05, v0: 0.3, v1: 0.7, glass: true }, // pilot windscreen over the step
    { z0: pz0, z1: step - 0.3, v0: 0.08, v1: 0.44, glass: true }, { z0: pz0, z1: step - 0.3, v0: 0.56, v1: 0.92, glass: true },
  ];
}

const smooth = (hull) => { for (const g of hull) if (g.attributes.position.count > 200) smoothNormals(g); return hull; };

// ------------------------------------------------------------------ models

export const PAMPALONA_AIR_MODELS = {
  /** PHA-64 Athabas (AH-64 Apache): stepped tandem cockpit (gunner in front, pilot raised behind) under flat framed
   * panes, TADS/PNVS nose turret, M230 chin gun, avionics cheeks, engine nacelles with exhaust suppressors, stub wings
   * with a 19-tube Hydra pod inboard and four Hellfires outboard, mast-mounted radar over a four-blade rotor, tail
   * wheel, stabilator, four-blade tail rotor on the left. */
  pha64: (def) => {
    const sq = 2.6;
    const st = [[5.35, 0.16, 1.0, 1.35], [5.1, 0.4, 0.85, 1.7], [4.6, 0.5, 0.78, 2.05], [4.0, 0.53, 0.75, 2.32], [3.2, 0.55, 0.74, 2.42], [2.6, 0.57, 0.74, 2.5],
      [2.3, 0.58, 0.75, 2.8], [1.5, 0.6, 0.76, 2.92], [0.8, 0.62, 0.8, 2.8], [0.0, 0.62, 0.85, 2.6], [-1.0, 0.56, 0.95, 2.5], [-2.0, 0.4, 1.2, 2.35],
      [-3.0, 0.27, 1.45, 2.2], [-6.2, 0.2, 1.62, 2.1], [-6.7, 0.18, 1.65, 2.15]];
    const H = heliBody(def, st, { sq, deck: { z0: 0.85, z1: 5.2, floor: 0.95, sill: 1.6, panelZ: 2.3, roof: 2.9, rearSeats: [1], holes: tandemHoles(2.85, 5.05, 2.45, 1.0) } });
    const hull = H.hull;
    hull.push(...gunnerStation(1.75, 4.35, 0.8),
      sphere(0.3, 0, 1.05, 5.42, PAINT, 1, 1, 1, 12, 8), box(0.46, 0.22, 0.1, 0, 1.05, 5.68, DARK), ...[-0.12, 0.12].map((x) => box(0.14, 0.12, 0.03, x, 1.05, 5.74, LENS)), // TADS
      sphere(0.15, 0, 1.45, 5.28, PAINT), box(0.12, 0.1, 0.03, 0, 1.45, 5.42, LENS), // PNVS
      ...mirror([
        fuselage([[2.6, 0.06, 0.95, 1.5], [2.2, 0.22, 0.9, 1.65], [0.0, 0.26, 0.9, 1.72], [-0.8, 0.1, 1.0, 1.6]], PAINT, 0.6, 12), // avionics cheek
        fuselage([[0.95, 0.24, 2.05, 2.5], [0.5, 0.31, 1.98, 2.62], [-1.1, 0.31, 1.98, 2.62], [-1.7, 0.22, 2.05, 2.52]], PAINT, 0.85, 14), // engine nacelle
        tubeZ(0.2, 0.2, 0.9, 0.96, 0.85, 2.3, 12, DARK), box(0.28, 0.3, 0.5, 1.0, 2.25, -1.85, DARK, 0, 0.5, 0), // intake, black-hole exhaust
        wing({ x0: 0.55, x1: 2.65, le0: 1.4, c0: 1.1, le1: 1.2, c1: 0.85, y0: 1.72, y1: 1.62, t0: 0.12, t1: 0.1 }),
        box(0.08, 0.26, 0.6, 1.6, 1.52, 1.0, DARK), ...b8(1.6, 1.25, 0.95, 0.24, 1.65),
        box(0.08, 0.2, 0.6, 2.4, 1.5, 0.95, DARK), ...hellfireRack(2.4, 1.1, 0.95),
        box(0.1, 0.08, 0.3, 2.68, 1.6, 1.2, DARK), // chaff / IR dispenser
        ...heliLeg(1.05, 2.6, 0.3, 0.95), box(0.06, 0.06, 0.9, 0.85, 0.82, 2.35, DARK, 0, 0, 0),
        wing({ x0: 0.12, x1: 1.55, le0: -5.9, c0: 0.65, le1: -6.0, c1: 0.5, y0: 2.08, y1: 2.08, t0: 0.12, t1: 0.1 }), // stabilator
        ...roundel(0.26, 1.88, -3.6, 0.28),
      ]),
      cyl(0.16, 0.22, 0.7, 10, 0, 2.95, 0, DARK), cyl(0.48, 0.55, 0.12, 14, 0, 2.62, 0, PAINT), // mast, pylon fairing
      cyl(0.48, 0.48, 0.32, 18, 0, 3.66, 0, PAINT), cyl(0.04, 0.04, 0.25, 6, 0, 3.4, 0, DARK), // mast-mounted radar
      box(0.3, 0.22, 0.36, 0, 2.68, -1.35, DARK), // IR jammer
      fin({ x: 0, y0: 2.0, y1: 3.55, le0: -5.55, c0: 1.1, le1: -6.4, c1: 0.75, t0: 0.14, t1: 0.1 }),
      box(0.06, 0.55, 0.06, 0, 1.3, -5.9, STEEL), tubeX(0.16, 0.12, 0, 0.16, -5.95, 10, RUBBER), // tail wheel
      ...antenna(0, 2.55, -2.6), ...antenna(0, 0.85, 0.5, -0.25), ...navLights(2.68, 1.62, 1.35),
      box(0.04, 0.5, 0.04, 0, 2.95, 2.45, STEEL), box(0.04, 0.4, 0.04, 0, 0.6, 3.8, STEEL)); // wire cutters
    return {
      scheme: OD_GREEN, glass: H.glass, hull: smooth(hull), cabin: H.cabin,
      mounts: { 2: { yaw: [box(0.36, 0.22, 0.42, 0, 0.06, 0, PAINT), cyl(0.12, 0.12, 0.2, 10, 0, 0.18, 0, DARK)],
        pitch: [box(0.2, 0.2, 0.6, 0, 0, 0.05, DARK), box(0.12, 0.08, 0.5, 0.15, 0.06, -0.05, 0x4a5530), tubeZ(0.042, 0.036, 0.3, 1.75, 0, 0, 8, STEEL), tubeZ(0.06, 0.06, 1.6, 1.75, 0, 0, 8, DARK)] } },
      rotors: [
        { pos: [0, 3.3, 0], axis: 'y', dir: 1, rate: 28, geos: rotor(4, 5.8, 0.42, { droop: 0.025 }) },
        { pos: [0.24, 3.25, -6.15], axis: 'x', dir: 1, rate: 60, geos: smallRotor(4, 1.15, 0.2).map((g) => g.rotateZ(Math.PI / 2)) },
      ],
    };
  },

  /** PHU-72 (EC145 / UH-72): big glazed nose with chin windows, side-by-side cockpit, cabin with sliding door and
   * windows, roof-mounted twin engines, boom springing from the cabin roof over the clamshell doors, stabiliser with
   * end plates, two-blade tail rotor, four-blade rotor, skids. */
  phu72: (def) => {
    const sq = 2.4;
    const st = [[4.5, 0.15, 0.95, 1.3], [4.25, 0.55, 0.72, 1.85], [3.7, 0.8, 0.62, 2.25], [2.9, 0.88, 0.6, 2.45], [1.5, 0.9, 0.6, 2.5], [-0.6, 0.9, 0.6, 2.5],
      [-1.5, 0.88, 0.62, 2.45], [-1.8, 0.65, 1.45, 2.4], [-2.4, 0.32, 1.85, 2.35], [-6.0, 0.18, 2.02, 2.3], [-6.5, 0.16, 2.05, 2.32]];
    const H = heliBody(def, st, { sq, deck: { z0: 2.1, z1: 4.5, floor: 0.75, sill: 1.35, panelZ: 3.75, roof: 2.45,
      holes: [{ z0: 3.75, z1: 4.42, v0: 0.18, v1: 0.48, glass: true }, { z0: 3.75, z1: 4.42, v0: 0.52, v1: 0.82, glass: true },
        { z0: 2.25, z1: 3.65, v0: 0.06, v1: 0.42, glass: true }, { z0: 2.25, z1: 3.65, v0: 0.58, v1: 0.94, glass: true },
        { z0: 3.8, z1: 4.4, v0: 0.01, v1: 0.14, glass: true }, { z0: 3.8, z1: 4.4, v0: 0.86, v1: 0.99, glass: true }, { z0: 3.0, z1: 3.65, v0: 0.45, v1: 0.55, glass: true }] },
      bay: { z0: -1.55, z1: 2.1, floor: 0.75, roof: 2.4, wins: [-0.95, 0.85], door: [0.0, 1.75], doorSeats: [2, 3, 4, 5, 6, 7], winV: [0.16, 0.3] } });
    const hull = H.hull;
    hull.push(
      fuselage([[1.7, 0.35, 2.44, 2.6], [1.1, 0.62, 2.44, 2.95], [-1.3, 0.62, 2.44, 2.95], [-2.1, 0.3, 2.4, 2.62]], PAINT, 0, 16), // engine deck fairing
      ...mirror([tubeZ(0.14, 0.16, -2.25, -1.9, 0.38, 2.75, 10, DARK), box(0.02, 0.24, 0.9, 0.63, 2.72, 0.6, DARK),
        box(0.03, 1.0, 0.03, 0.89, 1.4, -1.55, DARK), // clamshell seam
        wing({ x0: 0.12, x1: 1.0, le0: -5.6, c0: 0.5, le1: -5.65, c1: 0.42, y0: 2.18, y1: 2.18, t0: 0.12, t1: 0.1 }),
        fin({ x: 1.02, y0: 1.95, y1: 2.55, le0: -5.5, c0: 0.5, le1: -5.6, c1: 0.4, t0: 0.12, t1: 0.1 }), // end plates
        ...roundel(0.89, 1.5, -1.0, 0.25), box(0.12, 0.05, 0.12, 0.9, 0.9, 3.5, INT.LAMP)]),
      ...skids(1.0, -1.6, 3.3, 2.4, -0.9, 0.62),
      cyl(0.15, 0.2, 0.4, 10, 0, 2.95, 0.2, DARK), cyl(0.45, 0.5, 0.1, 14, 0, 2.94, 0.2, PAINT),
      fin({ x: 0, y0: 2.2, y1: 3.05, le0: -5.95, c0: 0.75, le1: -6.4, c1: 0.5, t0: 0.14, t1: 0.1 }),
      box(0.05, 0.4, 0.4, 0, 1.85, -6.15, PAINT, 0.3), // ventral fin
      ...antenna(0, 2.92, -1.6), ...navLights(1.02, 2.2, -5.4), sphere(0.15, 0, 0.55, 3.6, LENS));
    return {
      scheme: HELO_GREEN, glass: H.glass, hull: smooth(hull), cabin: H.cabin,
      rotors: [
        { pos: [0, 3.15, 0.2], axis: 'y', dir: 1, rate: 28, geos: rotor(4, 4.7, 0.3, { droop: 0.03 }) },
        { pos: [0.2, 2.6, -6.3], axis: 'x', dir: 1, rate: 70, geos: smallRotor(2, 0.9, 0.16).map((g) => g.rotateZ(Math.PI / 2)) },
      ],
    };
  },

  /** PHT-53K Grand Monarch (CH-53K): big framed flight deck, long hold with windows, window guns and a crew door,
   * rear ramp under the upswept tail, sponsons with the main gear, engines over the cabin, seven-blade rotor, tall
   * fin with the four-blade tail rotor and gull stabiliser, refuelling probe. */
  pht53k: (def) => {
    const sq = 2.4;
    const st = [[9.75, 0.4, 1.55, 2.4], [9.35, 1.0, 1.15, 3.2], [8.7, 1.38, 0.9, 3.75], [7.8, 1.52, 0.75, 4.0], [6.8, 1.58, 0.7, 4.05], [-3.8, 1.58, 0.7, 4.0],
      [-5.0, 1.5, 0.95, 3.95], [-6.8, 1.15, 2.05, 3.9], [-8.4, 0.78, 2.85, 3.88], [-12.2, 0.5, 3.3, 3.92], [-13.7, 0.42, 3.4, 4.05]];
    const pax = def.seats.map((q, i) => i).filter((i) => i > 3);
    const H = heliBody(def, st, { sq, deck: { z0: 7.0, z1: 9.8, floor: 1.55, sill: 2.45, panelZ: 8.85, roof: 3.95, roomy: true },
      bay: { z0: -5.0, z1: 7.0, floor: 0.95, openBottom: 0.1, openRear: true, roof: 3.85, floorZ0: -4.95, wins: [6.55, 3.0, 0.0, -3.0], door: [4.4, 5.6], doorSeats: pax, winV: [0.2, 0.3] } });
    const hull = H.hull;
    hull.push(
      fuselage([[6.2, 0.55, 3.98, 4.35], [5.2, 1.2, 3.98, 4.95], [-1.2, 1.2, 3.98, 4.95], [-2.8, 0.55, 3.98, 4.45]], PAINT, 0, 18), // rotor pylon / engine deck
      ...mirror([
        fuselage([[4.6, 0.38, 4.25, 5.0], [4.1, 0.46, 4.18, 5.08], [1.2, 0.46, 4.18, 5.08], [0.6, 0.34, 4.28, 4.98]], PAINT, 1.25, 14), // engine nacelles
        tubeZ(0.32, 0.32, 4.55, 4.62, 1.25, 4.63, 12, DARK), box(0.3, 0.3, 0.5, 1.45, 4.7, 0.55, DARK, 0, 0.6, 0),
        side([[-1.4, 0.45], [-1.4, 1.85], [3.6, 1.85], [4.3, 1.3], [4.3, 0.45]], 0.85, PAINT, 1.98), // sponson
        box(0.15, 0.8, 0.15, 1.98, 0.6, 0.3, STEEL), tubeX(0.55, 0.42, 2.0, 0.55, 0.3, 16, RUBBER), tubeX(0.3, 0.44, 2.0, 0.55, 0.3, 10, STEEL),
        box(0.05, 0.6, 1.8, 2.42, 1.3, 1.6, TEAM),
        ...roundel(1.59, 2.5, -2.0, 0.55),
        box(0.12, 0.08, 0.08, 1.4, 1.1, 9.0, INT.LAMP),
      ]),
      ...mirror([box(0.12, 0.6, 0.12, 0.25, 0.65, 8.2, STEEL)]), tubeX(0.38, 0.28, 0.42, 0.38, 8.2, 12, RUBBER), tubeX(0.38, 0.28, -0.42, 0.38, 8.2, 12, RUBBER),
      tubeZ(0.07, 0.06, 9.0, 11.6, -1.15, 2.15, 8, STEEL), cone(0.1, 0.25, 8, -1.15, 2.15, 11.7, DARK, Math.PI / 2), // refuelling probe
      cyl(0.32, 0.42, 0.7, 10, 0, 5.2, 1.5, DARK),
      fin({ x: 0, y0: 3.9, y1: 7.4, le0: -11.9, c0: 2.4, le1: -13.3, c1: 1.5, t0: 0.15, t1: 0.11, cant: 0.12 }),
      wing({ x0: 0.1, x1: 2.6, le0: -13.0, c0: 1.2, le1: -13.2, c1: 0.9, y0: 6.55, y1: 6.85, t0: 0.12, t1: 0.1 }), // gull stabiliser (right)
      ...antenna(0, 4.95, -2.0), ...antenna(0, 0.7, 2.0, -0.3), ...navLights(2.4, 1.85, 2.5));
    // Rear ramp: hinged at the end of the hold floor, closes up flush under the tail, swings down to the ground.
    const RL = 3.7, RA = 0.52;
    const rampGeo = [box(2.6, 0.08, RL, 0, 0, -RL / 2, PAINT), box(2.4, 0.02, RL - 0.1, 0, 0.05, -RL / 2 + 0.03, CABIN2)];
    for (let k = 0; k < 7; k++) rampGeo.push(box(2.3, 0.025, 0.06, 0, 0.07, -0.3 - k * 0.45, DARK));
    for (const sx of [-1, 1]) rampGeo.push(box(0.06, 0.16, RL - 0.2, sx * 1.25, 0.1, -RL / 2, STEEL));
    for (const g of rampGeo) g.rotateX(RA);
    H.cabin.doors.push({ x: 0, y: 0.95, z: -5.0, axis: 'x', open: -(RA + Math.asin(0.95 / RL)), seats: pax, geo: rampGeo, glass: [] });
    H.cabin.parts.push(box(2.7, 0.04, 3.6, 0, 3.55, -6.8, CABIN2, -0.3));
    return {
      scheme: NAVY_GREY, glass: H.glass, hull: smooth(hull), cabin: H.cabin,
      mounts: { 0: doorGun(1.1, true), 1: doorGun(1.1, true) },
      rotors: [
        { pos: [0, 5.6, 1.5], axis: 'y', dir: 1, rate: 17, geos: rotor(7, 11, 0.75, { droop: 0.03, hub: 0.5 }) },
        { pos: [0.4, 6.8, -13.4], axis: 'x', dir: 1, rate: 45, geos: smallRotor(4, 2.4, 0.38).map((g) => g.rotateZ(Math.PI / 2)) },
      ],
    };
  },

  /** PHUT-60 Raven (UH-60 Black Hawk): low wide cabin with the gunner windows and sliding doors, flight deck with
   * framed panes, engines either side of the rotor head, four-blade rotor, canted tail rotor on the right, big
   * stabilator, fixed main gear and tail wheel, wire cutters. */
  phut60: (def) => {
    const sq = 2.5;
    const st = [[5.45, 0.2, 1.15, 1.55], [5.15, 0.6, 0.92, 2.1], [4.6, 0.85, 0.78, 2.5], [3.9, 0.95, 0.72, 2.72], [2.6, 1.0, 0.7, 2.75], [-2.4, 1.0, 0.7, 2.7],
      [-2.9, 0.85, 0.85, 2.62], [-3.6, 0.55, 1.4, 2.5], [-4.4, 0.32, 1.75, 2.42], [-7.0, 0.22, 1.95, 2.45], [-7.4, 0.2, 1.98, 2.6]];
    const pax = def.seats.map((q, i) => i).filter((i) => i > 3);
    const H = heliBody(def, st, { sq, deck: { z0: 2.6, z1: 5.5, floor: 1.2, sill: 1.75, panelZ: 4.5, roof: 2.72 },
      bay: { z0: -2.4, z1: 2.6, floor: 0.78, roof: 2.65, wins: [2.05, -1.75], door: [-0.65, 1.45], doorSeats: pax, winV: [0.2, 0.32] } });
    const hull = H.hull;
    hull.push(
      fuselage([[2.0, 0.4, 2.7, 2.85], [1.3, 0.72, 2.7, 3.12], [-1.6, 0.72, 2.7, 3.12], [-2.6, 0.3, 2.68, 2.85]], PAINT, 0, 16),
      ...mirror([
        fuselage([[0.9, 0.22, 2.82, 3.2], [0.5, 0.28, 2.78, 3.28], [-1.3, 0.28, 2.78, 3.28], [-1.75, 0.2, 2.86, 3.2]], PAINT, 0.6, 12),
        tubeZ(0.18, 0.18, 0.86, 0.92, 0.6, 3.03, 12, DARK), box(0.3, 0.26, 0.4, 0.78, 3.05, -1.85, DARK, 0, 0.6, 0),
        ...heliLeg(1.15, 2.35, 0.32, 1.05), box(0.06, 0.06, 1.0, 0.95, 0.95, 2.6, DARK),
        wing({ x0: 0.1, x1: 2.1, le0: -6.6, c0: 0.85, le1: -6.7, c1: 0.7, y0: 2.05, y1: 2.05, t0: 0.12, t1: 0.1 }), // stabilator
        box(0.03, 1.4, 0.03, 0.99, 1.5, -0.66, DARK), // door rail
        ...roundel(0.42, 2.12, -5.0, 0.26), box(0.12, 0.06, 0.06, 0.9, 0.9, 4.2, INT.LAMP),
      ]),
      box(0.03, 1.5, 1.95, -1.0, 1.5, 0.4, DARK).translate(0.005, 0, 0), // right sliding door outline
      cyl(0.2, 0.26, 0.5, 10, 0, 3.15, 0.1, DARK), cyl(0.5, 0.58, 0.12, 14, 0, 3.12, 0.1, PAINT),
      box(0.3, 0.2, 0.3, 0, 2.95, -2.2, DARK), // IR jammer
      fin({ x: 0, y0: 2.3, y1: 3.65, le0: -6.5, c0: 1.0, le1: -7.4, c1: 0.7, t0: 0.15, t1: 0.11, cant: -0.1 }),
      box(0.06, 0.55, 0.06, 0, 1.6, -6.1, STEEL), tubeX(0.18, 0.12, 0, 0.18, -6.15, 10, RUBBER),
      box(0.04, 0.5, 0.04, 0, 3.05, 4.0, STEEL), box(0.04, 0.4, 0.04, 0, 0.55, 4.6, STEEL),
      ...antenna(0, 3.05, -1.0), ...navLights(1.0, 1.4, 3.2));
    return {
      scheme: HELO_GREEN, glass: H.glass, hull: smooth(hull), cabin: H.cabin,
      mounts: { 0: doorGun(0.9), 1: doorGun(0.9) },
      rotors: [
        { pos: [0, 3.4, 0.1], axis: 'y', dir: 1, rate: 24, geos: rotor(4, 6.9, 0.46, { droop: 0.035 }) },
        { pos: [-0.3, 3.15, -7.05], axis: 'x', dir: 1, rate: 60, geos: smallRotor(4, 1.3, 0.22).map((g) => g.rotateZ(Math.PI / 2)) },
      ],
    };
  },

  /** PHA-1Z Seal (AH-1Z Viper): very narrow fuselage, tandem cockpit under a long framed canopy, nose sensor ball,
   * three-barrel chin turret, stub wings with Hydra, Hellfire and wingtip Sidewinder stations, engines beside the
   * rotor pylon, four-blade bearingless rotor, skids, tail rotor on the right. */
  pha1z: (def) => {
    const sq = 2.6;
    const st = [[5.65, 0.14, 1.1, 1.4], [5.35, 0.36, 0.95, 1.75], [4.7, 0.44, 0.86, 2.05], [3.9, 0.46, 0.82, 2.38], [3.0, 0.47, 0.82, 2.45], [2.55, 0.48, 0.82, 2.65],
      [1.6, 0.48, 0.85, 2.72], [0.9, 0.5, 0.9, 2.6], [0.0, 0.5, 0.95, 2.45], [-1.2, 0.42, 1.1, 2.35], [-2.2, 0.28, 1.35, 2.25], [-5.4, 0.2, 1.55, 2.15], [-5.9, 0.18, 1.58, 2.2]];
    const H = heliBody(def, st, { sq, deck: { z0: 0.85, z1: 5.3, floor: 0.92, sill: 1.55, panelZ: 2.35, roof: 2.72, rearSeats: [1], holes: tandemHoles(2.85, 5.1, 2.5, 1.0) } });
    const hull = H.hull;
    hull.push(...gunnerStation(1.68, 4.4, 0.7),
      sphere(0.3, 0, 1.22, 5.68, PAINT, 1, 1, 1, 12, 8), box(0.3, 0.2, 0.05, 0, 1.22, 5.95, LENS), // TSS sensor ball
      ...mirror([
        fuselage([[0.8, 0.2, 2.25, 2.6], [0.4, 0.26, 2.2, 2.7], [-1.0, 0.26, 2.2, 2.7], [-1.5, 0.18, 2.3, 2.62]], PAINT, 0.55, 12),
        tubeZ(0.16, 0.16, 0.76, 0.82, 0.55, 2.45, 12, DARK), place(tubeZ(0.14, 0.18, 0, 0.45, 0, 0, 10, DARK), 0.6, 2.55, -1.55, -0.6, 0, 0), // upturned exhaust
        wing({ x0: 0.45, x1: 2.6, le0: 1.2, c0: 1.0, le1: 1.0, c1: 0.8, y0: 1.62, y1: 1.56, t0: 0.12, t1: 0.1 }),
        box(0.08, 0.22, 0.55, 1.45, 1.45, 0.8, DARK), ...b8(1.45, 1.28, 0.75, 0.22, 1.55),
        box(0.08, 0.2, 0.55, 2.05, 1.45, 0.75, DARK), ...hellfireRack(2.05, 1.08, 0.75, 1.45),
        box(0.06, 0.1, 1.1, 2.62, 1.47, 0.65, DARK), ...aam(2.62, 1.38, 0.75, 1.9, 0.065, MISSILE),
        wing({ x0: 0.12, x1: 1.3, le0: -3.85, c0: 0.6, le1: -3.95, c1: 0.5, y0: 1.95, y1: 1.95, t0: 0.12, t1: 0.1 }),
        fin({ x: 1.32, y0: 1.75, y1: 2.2, le0: -3.8, c0: 0.55, le1: -3.9, c1: 0.45, t0: 0.12, t1: 0.1 }), // end plates
        ...roundel(0.29, 1.75, -2.9, 0.24),
      ]),
      ...skids(0.95, -1.4, 3.0, 2.2, -0.6, 0.85),
      cyl(0.15, 0.2, 0.55, 10, 0, 2.95, 0.1, DARK), cyl(0.42, 0.5, 0.12, 14, 0, 2.68, 0.1, PAINT),
      fin({ x: 0, y0: 2.0, y1: 3.35, le0: -5.1, c0: 1.0, le1: -5.85, c1: 0.7, t0: 0.15, t1: 0.1 }),
      box(0.05, 0.45, 0.35, 0, 1.4, -5.6, PAINT, 0.35), ...antenna(0, 2.45, -1.9), ...navLights(2.62, 1.58, 1.2),
      box(0.04, 0.45, 0.04, 0, 2.85, 2.6, STEEL), box(0.04, 0.35, 0.04, 0, 0.62, 4.9, STEEL));
    return {
      scheme: NAVY_GREY, glass: H.glass, hull: smooth(hull), cabin: H.cabin,
      mounts: { 2: { yaw: [cyl(0.26, 0.28, 0.25, 14, 0, 0.1, 0, PAINT), box(0.3, 0.12, 0.3, 0, 0.25, 0, DARK)],
        pitch: [box(0.2, 0.2, 0.5, 0, 0, 0.05, DARK), ...[0, 1, 2].map((k) => { const a = (k / 3) * Math.PI * 2; return tubeZ(0.025, 0.025, 0.3, 1.3, Math.cos(a) * 0.05, Math.sin(a) * 0.05, 6, STEEL); }),
          tubeZ(0.09, 0.09, 1.15, 1.22, 0, 0, 10, DARK)] } },
      rotors: [
        { pos: [0, 3.25, 0.1], axis: 'y', dir: 1, rate: 28, geos: rotor(4, 5.8, 0.5, { droop: 0.02 }) },
        { pos: [-0.22, 2.85, -5.7], axis: 'x', dir: 1, rate: 60, geos: smallRotor(4, 1.1, 0.2).map((g) => g.rotateZ(Math.PI / 2)) },
      ],
    };
  },

  /** PHAREC-6 Small Eagle (AH-6 Little Bird): egg-shaped glazed cabin, open doorways, two pilots and two in the back,
   * a stores beam with miniguns and seven-tube rocket pods, six-blade rotor, slim boom with a T-tail and end plates,
   * two-blade tail rotor, skids. */
  pharec6: (def) => {
    const sq = 2.0;
    const st = [[2.2, 0.12, 0.8, 1.1], [2.0, 0.48, 0.58, 1.55], [1.6, 0.66, 0.47, 1.95], [1.0, 0.74, 0.43, 2.2], [0.3, 0.74, 0.44, 2.25], [-0.3, 0.68, 0.5, 2.18],
      [-0.8, 0.55, 0.65, 2.02], [-1.2, 0.32, 0.95, 1.85], [-1.6, 0.17, 1.3, 1.72], [-4.6, 0.1, 1.44, 1.62], [-5.0, 0.09, 1.45, 1.65]];
    const H = heliBody(def, st, { sq, deck: { z0: -0.75, z1: 2.2, floor: 0.58, sill: 1.1, panelZ: 1.75, roof: 2.2, rearSeats: [2, 3],
      holes: [{ z0: 1.45, z1: 2.15, v0: 0.06, v1: 0.94, glass: true }, { z0: 0.95, z1: 1.45, v0: 0.42, v1: 0.58, glass: true },
        { z0: 0.55, z1: 1.45, v0: 0.04, v1: 0.42 }, { z0: 0.55, z1: 1.45, v0: 0.58, v1: 0.96 }, // open doorways
        { z0: -0.6, z1: 0.45, v0: 0.14, v1: 0.4, glass: true }, { z0: -0.6, z1: 0.45, v0: 0.6, v1: 0.86, glass: true }] } });
    const hull = H.hull;
    hull.push(
      box(2.5, 0.08, 0.16, 0, 0.9, 0.4, DARK), // stores beam
      ...mirror([
        box(0.14, 0.14, 0.7, 1.05, 0.95, 0.75, DARK), ...[0, 1, 2, 3, 4, 5].map((k) => { const a = (k / 6) * Math.PI * 2; return tubeZ(0.014, 0.014, 0.9, 1.5, 1.05 + Math.cos(a) * 0.045, 0.95 + Math.sin(a) * 0.045, 5, STEEL); }),
        box(0.12, 0.2, 0.2, 1.05, 1.06, 0.3, 0x4a5530), // ammo feed
        ...b8(1.45, 0.9, 0.35, 0.17, 1.2),
        wing({ x0: 0.05, x1: 0.85, le0: -4.5, c0: 0.45, le1: -4.6, c1: 0.35, y0: 2.3, y1: 2.3, t0: 0.12, t1: 0.1 }),
        fin({ x: 0.86, y0: 2.1, y1: 2.5, le0: -4.45, c0: 0.45, le1: -4.55, c1: 0.35, t0: 0.12, t1: 0.1 }),
        tubeZ(0.08, 0.1, -1.1, -0.85, 0.2, 2.1, 8, DARK),
      ]),
      ...skids(0.75, -1.2, 1.9, 1.35, -0.35, 0.5, 0.04),
      cyl(0.12, 0.16, 0.45, 10, 0, 2.38, 0.25, DARK), fuselage([[0.9, 0.3, 2.15, 2.3], [0.5, 0.42, 2.15, 2.48], [-0.6, 0.42, 2.12, 2.45], [-1.0, 0.2, 2.05, 2.25]], PAINT, 0, 14),
      fin({ x: 0, y0: 1.6, y1: 2.35, le0: -4.4, c0: 0.6, le1: -4.75, c1: 0.4, t0: 0.14, t1: 0.1 }),
      box(0.04, 0.4, 0.35, 0, 1.3, -4.6, PAINT, 0.3), sphere(0.14, 0, 0.55, 1.7, LENS), // ventral fin, FLIR
      ...roundel(0.16, 1.55, -2.6, 0.14), ...roundel(-0.16, 1.55, -2.6, 0.14), ...navLights(0.75, 0.95, 0.5), ...antenna(0, 2.2, -0.5));
    return {
      scheme: SOF_BLACK, glass: H.glass, hull: smooth(hull), cabin: H.cabin,
      rotors: [
        { pos: [0, 2.68, 0.25], axis: 'y', dir: 1, rate: 32, geos: rotor(6, 4.1, 0.2, { droop: 0.03, hub: 0.16 }) },
        { pos: [0.14, 1.75, -4.95], axis: 'x', dir: 1, rate: 80, geos: smallRotor(2, 0.7, 0.13).map((g) => g.rotateZ(Math.PI / 2)) },
      ],
    };
  },

  /** PAN-10 Colt (A-10): straight low wing with gear pods, engines on pylons over the rear fuselage, twin fins at the
   * tailplane tips, bubble canopy over the titanium bathtub, the seven-barrel gun's muzzle in the nose, eleven pylons
   * with rocket pods and bombs. */
  pan10: (def) => {
    const sq = 2.6;
    const st = [[6.1, 0.06, 1.48, 1.62], [5.8, 0.28, 1.32, 1.92], [5.2, 0.45, 1.15, 2.15], [4.5, 0.55, 1.05, 2.3], [3.6, 0.6, 1.0, 2.35], [2.6, 0.62, 1.0, 2.33],
      [1.4, 0.62, 1.02, 2.3], [0.0, 0.6, 1.05, 2.25], [-1.8, 0.52, 1.12, 2.2], [-3.6, 0.42, 1.25, 2.15], [-5.0, 0.34, 1.38, 2.1], [-6.0, 0.28, 1.48, 2.05]];
    const ck = jetCockpit(def, st, { z0: 2.55, z1: 4.75, floor: 1.35, sill: 1.98, panelZ: 4.5, sq, canopy: [[4.8, 2.3], [4.4, 2.72], [3.7, 2.95], [3.0, 2.9], [2.55, 2.38]], bows: [4.4], mirrorZ: 4.35 });
    const W = { x0: 0.55, x1: 6.5, le0: 1.4, c0: 2.6, le1: 0.75, c1: 1.45, y0: 1.3, y1: 1.55, t0: 0.13, t1: 0.1 };
    const T = { x0: 0.128, x1: 2.52, le0: -4.516, c0: 1.711, le1: -4.576, c1: 1.544, y0: 1.676, y1: 1.676, t0: 0.079, t1: 0.071 };
    const barrels = [];
    for (let k = 0; k < 7; k++) { const a = (k / 7) * Math.PI * 2; barrels.push(tubeZ(0.022, 0.022, 5.6, 6.38, Math.cos(a) * 0.09, 1.55 + Math.sin(a) * 0.09, 6, STEEL)); }
    return {
      scheme: HOG, glass: ck.glass, cabin: ck.cabin,
      hull: smooth([
        fuselage(cutFuselage(st, 2.55, 4.75, 1.35), PAINT, 0, 18, sq), ...ck.hull, ...barrels, tubeZ(0.14, 0.12, 5.55, 5.65, 0, 1.55, 10, DARK),
        ...mirror([
          fuselage([[-1.4, 0.4, 2.36, 3.16], [-1.75, 0.55, 2.21, 3.31], [-3.4, 0.55, 2.21, 3.31], [-4.2, 0.43, 2.33, 3.19], [-4.45, 0.36, 2.4, 3.12]], PAINT, 1.05, 16, 2.0),
          tubeZ(0.4, 0.4, -1.5, -1.43, 1.05, 2.76, 16, DARK), cone(0.16, 0.3, 10, 1.05, 2.76, -1.35, STEEL, Math.PI / 2), tubeZ(0.3, 0.3, -4.5, -4.42, 1.05, 2.76, 12, 0x1a1a1a),
          box(0.55, 0.32, 1.9, 0.62, 2.33, -2.75, PAINT), // engine pylon
          wing(W), wingLine(W, 0.72, 0.05, 0.6), wingLine(W, 0.72, 0.62, 0.95), wingLine(W, 0.1, 0.1, 0.95, 0x5c6468),
          fuselage([[2.3, 0.05, 1.0, 1.28], [1.8, 0.25, 0.85, 1.3], [-0.2, 0.27, 0.85, 1.3], [-1.0, 0.08, 1.0, 1.28]], PAINT, 1.6, 12), // gear pod
          ...[1.7, 2.45, 3.25, 4.05, 4.85].map((x) => box(0.06, 0.2, 0.8, x, 1.22 + (x - 0.55) * 0.042, 0.5, DARK)),
          ...bomb(1.7, 0.98, 0.45, 0.16, 1.5), ...b8(2.45, 1.0, 0.55, 0.2, 1.45), ...b8(3.25, 1.03, 0.55, 0.2, 1.45), ...bomb(4.05, 1.1, 0.4, 0.16, 1.5),
          box(0.3, 0.3, 1.6, 4.85, 1.2, 0.55, 0x4f5552), // ECM pod
          wing(T), wingLine(T, 0.68, 0.05, 0.95),
          fin({ x: 2.52, y0: 1.55, y1: 3.65, le0: -4.3, c0: 1.55, le1: -4.6, c1: 1.2, t0: 0.08, t1: 0.07 }), box(0.03, 1.8, 0.03, 2.52, 2.6, -5.75, DARK),
          ...roundel(0.43, 1.75, -3.0, 0.32), ...roundel(5.2, 1.61, 1.35, 0.32, true),
        ]),
        ...navLights(6.52, 1.55, 1.3), ...pitot(5.9, 6.5, 1.85, 0.3), box(0.04, 0.35, 0.04, 0, 2.5, 3.85, DARK),
        ...antenna(0, 2.25, 0.5), ...antenna(0, 1.05, -1.5, -0.3), box(0.25, 0.12, 0.6, 0, 2.32, 5.2, DARK, 0.1), // refuel receptacle
      ]),
    };
  },

  /** FP-35 Tempest II (F-35): chined nose, frameless bubble canopy and the dorsal hump, intakes beside the cockpit,
   * trapezoid wing, canted twin fins, all-moving tails, single round nozzle, gun bump and the closed bay doors. */
  fp35: (def) => {
    const sq = 3.2;
    const st = [[5.95, 0.05, 1.85, 1.93], [5.4, 0.32, 1.66, 2.17], [4.6, 0.5, 1.52, 2.38], [3.8, 0.62, 1.45, 2.52], [3.0, 0.78, 1.42, 2.58], [2.3, 1.12, 1.38, 2.6],
      [1.0, 1.22, 1.36, 2.55], [-1.0, 1.2, 1.38, 2.5], [-3.2, 1.0, 1.45, 2.42], [-4.8, 0.72, 1.55, 2.32], [-5.8, 0.58, 1.62, 2.26]];
    const ck = jetCockpit(def, st, { z0: 2.4, z1: 4.45, floor: 1.85, sill: 2.42, panelZ: 4.2, sq, canopy: [[4.5, 2.45], [4.0, 2.95], [3.3, 3.32], [2.7, 3.2], [2.4, 2.75]], bows: [4.05], bowW: 0.03, mirrorZ: 3.95 });
    const W = { x0: 0.99, x1: 4.316, le0: 1.052, c0: 4.029, le1: -1.831, c1: 1.289, y0: 1.953, y1: 1.936, t0: 0.074, t1: 0.054 };
    const T = { x0: 0.641, x1: 2.938, le0: -3.122, c0: 3.431, le1: -5.133, c1: 0.769, y0: 1.952, y1: 1.969, t0: 0.057, t1: 0.041 };
    return {
      scheme: LO_GREY, glass: ck.glass, cabin: ck.cabin,
      hull: smooth([
        fuselage(cutFuselage(st, 2.4, 4.45, 1.85), PAINT, 0, 20, sq), ...ck.hull,
        fuselage([[2.4, 0.42, 2.42, 2.72], [1.2, 0.55, 2.42, 2.78], [-1.5, 0.42, 2.4, 2.65], [-3.2, 0.12, 2.36, 2.44]], PAINT, 0, 16, 2.8), // dorsal hump
        ...mirror([
          place(box(0.38, 0.62, 0.05, 0, 0, 0, DARK), 0.98, 1.98, 2.55, 0, 0.55, 0), sphere(0.2, 0.84, 2.08, 2.75, PAINT, 1, 1, 1.4, 10, 6), // DSI intake
          wing(W), wingLine(W, 0.75, 0.05, 0.95), wingLine(W, 0.1, 0.1, 0.95, 0x5a5f63),
          wing(T), fin({ x: 0.85, y0: 2.35, y1: 3.65, le0: -2.85, c0: 1.9, le1: -3.95, c1: 0.95, t0: 0.05, t1: 0.04, cant: -0.42 }),
          box(0.02, 0.03, 2.6, 0.45, 1.36, 0.1, 0x55595d), // bay door seam
          ...roundel(3.0, 1.93, -1.05, 0.3, true),
        ]),
        box(0.16, 0.1, 1.2, 0.75, 2.47, 2.0, PAINT), tubeZ(0.03, 0.03, 2.6, 2.65, 0.75, 2.47, 6, DARK), // gun bump
        ...nozzle(0, 1.95, -5.8, 0.52, 0.6),
        box(0.4, 0.04, 0.5, 0, 2.62, 1.0, 0x55595d), // refuel door
        ...navLights(4.12, 1.86, -2.2), ...antenna(0, 1.36, -0.5, -0.2),
      ]),
    };
  },

  /** FP-22 Tyrant (F-22): long chined nose, frameless canopy, caret intakes, diamond wing, widely canted twin fins,
   * large tails, two-dimensional vectoring nozzles, side bays. */
  fp22: (def) => {
    const sq = 3.4;
    const st = [[8.5, 0.05, 2.15, 2.22], [7.8, 0.4, 1.92, 2.48], [6.8, 0.62, 1.78, 2.75], [5.8, 0.75, 1.7, 2.88], [4.8, 0.85, 1.66, 2.92], [4.2, 1.4, 1.62, 2.92],
      [2.0, 1.55, 1.58, 2.88], [-1.5, 1.55, 1.58, 2.82], [-4.5, 1.35, 1.62, 2.75], [-7.0, 1.05, 1.7, 2.65], [-8.4, 0.95, 1.75, 2.58]];
    const ck = jetCockpit(def, st, { z0: 4.55, z1: 6.95, floor: 2.1, sill: 2.72, panelZ: 6.6, sq, canopy: [[7.0, 2.8], [6.4, 3.3], [5.5, 3.62], [4.85, 3.5], [4.55, 3.1]], bows: [6.55], bowW: 0.03, mirrorZ: 6.45 });
    const W = { x0: 1.61, x1: 6.55, le0: 1.97, c0: 7.79, le1: -2.99, c1: 1.15, y0: 2.32, y1: 2.19, t0: 0.065, t1: 0.084 };
    const T = { x0: 1.25, x1: 4.3, le0: -5.7, c0: 2.6, le1: -7.4, c1: 1.1, y0: 2.15, y1: 2.12, t0: 0.05, t1: 0.04 };
    return {
      scheme: RAPTOR, glass: ck.glass, cabin: ck.cabin,
      hull: smooth([
        fuselage(cutFuselage(st, 4.55, 6.95, 2.1), PAINT, 0, 20, sq), ...ck.hull,
        fuselage([[4.6, 0.4, 2.7, 3.0], [3.0, 0.62, 2.7, 3.08], [-1.0, 0.55, 2.68, 3.0], [-3.5, 0.2, 2.65, 2.82]], PAINT, 0, 16, 3.0), // spine
        ...mirror([
          place(box(0.62, 0.78, 0.05, 0, 0, 0, DARK), 1.18, 2.24, 4.45, 0, 0.5, 0.2), // caret intake
          wing(W), wingLine(W, 0.78, 0.05, 0.95), wingLine(W, 0.1, 0.1, 0.95, 0x6f7479),
          wing(T), fin({ x: 1.45, y0: 2.7, y1: 4.55, le0: -3.7, c0: 2.9, le1: -5.6, c1: 1.35, t0: 0.05, t1: 0.04, cant: -0.48 }),
          box(0.95, 0.5, 0.9, 0.62, 2.12, -8.8, 0x3c3e40), box(0.75, 0.32, 0.1, 0.62, 2.12, -9.22, 0x1a1a1a), // 2-D nozzle
          box(0.02, 0.03, 2.2, 1.3, 1.62, 2.4, 0x6a7075), box(0.02, 0.03, 3.4, 0.55, 1.58, 0.2, 0x6a7075), // side / main bay seams
          ...roundel(4.0, 2.26, -1.6, 0.36, true),
        ]),
        box(0.12, 0.08, 0.35, -1.25, 2.82, 3.3, DARK), ...navLights(6.12, 2.1, -2.8), ...antenna(0, 1.58, -1.0, -0.2),
      ]),
    };
  },

  /** FP-16 Combat Hawk (F-16): chin intake under the cockpit, frameless bubble canopy, blended strakes and cropped
   * delta, single fin with the chute housing, ventral fins, tip Sidewinders, AMRAAMs and wing tanks. */
  fp16: (def) => {
    const sq = 2.4;
    const st = [[6.45, 0.05, 1.82, 1.88], [5.9, 0.3, 1.62, 2.1], [5.0, 0.46, 1.5, 2.35], [4.0, 0.53, 1.42, 2.5], [3.0, 0.6, 1.38, 2.48], [1.6, 0.66, 1.35, 2.38],
      [-0.5, 0.66, 1.35, 2.3], [-3.0, 0.6, 1.38, 2.22], [-5.0, 0.5, 1.45, 2.15], [-6.0, 0.45, 1.5, 2.1]];
    const ck = jetCockpit(def, st, { z0: 2.55, z1: 4.95, floor: 1.75, sill: 2.38, panelZ: 4.6, sq, canopy: [[5.0, 2.4], [4.5, 2.92], [3.6, 3.25], [3.0, 3.18], [2.55, 2.62]], bows: [2.95], mirrorZ: 4.4 });
    const W = { x0: 0.841, x1: 4.268, le0: 0.783, c0: 3.465, le1: -1.748, c1: 0.938, y0: 1.854, y1: 1.853, t0: 0.069, t1: 0.051 };
    const T = { x0: 0.463, x1: 2.451, le0: -3.316, c0: 2.776, le1: -4.935, c1: 0.837, y0: 1.773, y1: 1.542, t0: 0.057, t1: 0.041 };
    return {
      scheme: VIPER, glass: ck.glass, cabin: ck.cabin,
      hull: smooth([
        fuselage(cutFuselage(st, 2.55, 4.95, 1.75), PAINT, 0, 18, sq), ...ck.hull,
        fuselage([[3.75, 0.48, 0.95, 1.5], [3.0, 0.55, 0.92, 1.55], [0.5, 0.56, 0.95, 1.5], [-1.5, 0.42, 1.12, 1.45], [-2.5, 0.2, 1.3, 1.42]], PAINT, 0, 16, 2.6), // intake trunk
        box(0.86, 0.46, 0.04, 0, 1.22, 3.72, DARK), box(0.9, 0.05, 0.12, 0, 1.47, 3.75, STEEL), // intake mouth and lip
        fuselage([[2.6, 0.3, 2.3, 2.62], [1.0, 0.35, 2.3, 2.6], [-2.5, 0.25, 2.2, 2.4], [-4.0, 0.1, 2.15, 2.25]], PAINT, 0, 14), // spine
        ...mirror([
          wing({ x0: 0.55, x1: 0.95, le0: 4.2, c0: 3.2, le1: 1.0, c1: 0.4, y0: 1.9, y1: 1.89, t0: 0.04, t1: 0.03 }), // strake
          wing(W), wingLine(W, 0.72, 0.05, 0.6), wingLine(W, 0.72, 0.62, 0.95), wingLine(W, 0.12, 0.1, 0.95, 0x6b7277),
          box(0.06, 0.12, 2.6, 4.3, 1.82, -1.3, DARK), ...aam(4.3, 1.82, -1.35, 2.4, 0.065, MISSILE),
          box(0.06, 0.3, 0.8, 3.25, 1.7, -0.9, DARK), ...aam(3.25, 1.45, -1.1, 2.7, 0.08, 0xc8ccc8),
          box(0.06, 0.32, 0.8, 2.0, 1.7, -0.6, DARK), tubeZ(0.27, 0.27, -1.9, 0.8, 2.0, 1.36, 14, PAINT), cone(0.27, 0.6, 14, 2.0, 1.36, 1.1, PAINT, Math.PI / 2), cone(0.27, 0.4, 14, 2.0, 1.36, -2.1, PAINT, -Math.PI / 2), // wing tank
          wing(T), wingLine(T, 0.7, 0.05, 0.9),
          place(box(0.04, 0.42, 0.85, 0, 0, 0, PAINT), 0.42, 1.2, -3.7, 0, 0, 0.5), // ventral fin
          ...roundel(0.63, 1.95, -3.2, 0.26),
        ]),
        fin({ x: 0, y0: 2.2, y1: 4.25, le0: -2.9, c0: 2.6, le1: -5.05, c1: 0.95, t0: 0.06, t1: 0.05 }), box(0.03, 1.6, 0.03, 0, 3.3, -5.7, DARK),
        tubeZ(0.18, 0.16, -6.0, -5.3, 0, 2.35, 10, PAINT), // chute housing
        ...nozzle(0, 1.8, -6.0, 0.47, 0.55),
        tubeZ(0.04, 0.03, 2.55, 2.65, 0.72, 2.2, 6, DARK), ...pitot(6.4, 7.0, 1.85),
        ...navLights(4.3, 1.92, -0.6), ...antenna(0, 2.62, 1.2), ...antenna(0, 0.95, 0.2, -0.25),
      ]),
    };
  },

  /** PAN-1K Sky Incursor II (AT-802U Sky Warden): long turboprop nose and five-blade propeller, framed cockpit high
   * over the low wing, sensor turret under the belly, taildragger gear on spring legs, gun pods, laser-guided rocket
   * pods and bombs under the long wing. */
  pan1k: (def) => {
    const sq = 2.4;
    const st = [[4.75, 0.14, 1.95, 2.25], [4.5, 0.48, 1.7, 2.5], [3.8, 0.55, 1.6, 2.62], [2.6, 0.58, 1.55, 2.66], [1.9, 0.6, 1.5, 2.72], [1.4, 0.6, 1.48, 2.98],
      [0.5, 0.58, 1.48, 3.1], [-0.3, 0.55, 1.5, 3.02], [-1.0, 0.5, 1.58, 2.75], [-2.5, 0.38, 1.75, 2.55], [-4.0, 0.26, 1.9, 2.45], [-4.9, 0.18, 2.0, 2.5]];
    const H = heliBody(def, st, { sq, deck: { z0: -0.6, z1: 1.95, floor: 1.65, sill: 2.45, panelZ: 1.6, roof: 3.05, stick: true,
      holes: [{ z0: 1.45, z1: 1.92, v0: 0.28, v1: 0.72, glass: true }, { z0: -0.35, z1: 1.38, v0: 0.12, v1: 0.45, glass: true },
        { z0: -0.35, z1: 1.38, v0: 0.55, v1: 0.88, glass: true }, { z0: 0.2, z1: 1.38, v0: 0.47, v1: 0.53, glass: true }] } });
    const W = { x0: 0.34, x1: 7.83, le0: 1.77, c0: 1.963, le1: 1.485, c1: 1.545, y0: 1.552, y1: 1.91, t0: 0.143, t1: 0.105 };
    const T = { x0: 0.2, x1: 2.3, le0: -3.9, c0: 1.25, le1: -4.25, c1: 0.85, y0: 2.3, y1: 2.3, t0: 0.09, t1: 0.08 };
    const wy = (x) => W.y0 + ((W.y1 - W.y0) * (x - W.x0)) / (W.x1 - W.x0);
    const hull = H.hull;
    hull.push(
      ...mirror([
        wing(W), wingLine(W, 0.75, 0.05, 0.55), wingLine(W, 0.75, 0.57, 0.95),
        ...[2.2, 3.1, 3.9, 4.7].map((x) => box(0.06, 0.22, 0.7, x, wy(x) - 0.14, 0.6, DARK)),
        tubeZ(0.16, 0.16, -0.3, 1.0, 2.2, 1.3, 12, 0x4f5552), tubeZ(0.03, 0.03, 1.0, 1.45, 2.2, 1.3, 6, STEEL), // GAU-19 pod
        ...b8(3.1, 1.33, 0.45, 0.15, 1.3), ...b8(3.9, 1.38, 0.45, 0.15, 1.3), ...bomb(4.7, 1.35, 0.5, 0.15, 1.4),
        box(0.08, 0.22, 0.3, 0.62, 2.05, 3.9, DARK), tubeZ(0.08, 0.1, 3.7, 3.95, 0.66, 2.0, 8, 0x3a3c3e), // exhaust stacks
        wing(T), wingLine(T, 0.7, 0.05, 0.9), ...roundel(0.4, 2.15, -2.6, 0.26), ...roundel(6.0, 1.93, 1.15, 0.36, true),
      ]),
      fin({ x: 0, y0: 2.45, y1: 4.3, le0: -3.6, c0: 1.5, le1: -4.6, c1: 0.85, t0: 0.1, t1: 0.08 }), box(0.03, 1.5, 0.03, 0, 3.35, -4.7, DARK),
      sphere(0.24, 0, 1.25, 0.2, LENS), cyl(0.12, 0.12, 0.2, 8, 0, 1.45, 0.2, DARK), // sensor turret
      box(0.5, 0.2, 0.5, 0, 1.6, 4.3, DARK), box(0.36, 0.12, 0.04, 0, 1.62, 4.56, 0x3a3c3e), // oil cooler intake
      ...navLights(7.6, 1.86, 2.4), ...antenna(0, 3.05, -0.8), ...pitot(2.9, 3.5, 1.65, 6.5));
    return {
      scheme: WARDEN, glass: H.glass, hull: smooth(hull), cabin: H.cabin,
      rotors: [{ pos: [0, 2.1, 4.85], axis: 'z', dir: 1, rate: 40, geos: propeller(5, 1.35, 0.3) }],
    };
  },

  /** PAN-27J (C-27J Spartan): the Il-212's hold (floor, ramp, colliders), with a rounded nose and many-paned flight
   * deck, a high wing with two turboprop nacelles and six-blade propellers, a tall fin with a dorsal fillet, a low-set
   * tailplane, gear sponsons. */
  pan27j: (def) => {
    const sq = 2.8;
    const st = [[12.6, 0.15, 2.3, 2.55], [12.3, 0.8, 1.85, 3.3], [11.6, 1.3, 1.55, 4.0], [10.6, 1.6, 1.32, 4.38], [9.4, 1.74, 1.2, 4.48],
      [8.0, 1.78, 1.15, 4.5], [-3.6, 1.78, 1.15, 4.5], [-5.5, 1.74, 1.62, 4.52], [-7.5, 1.52, 2.4, 4.56], [-9.6, 1.08, 3.3, 4.62],
      [-11.6, 0.58, 3.92, 4.7], [-12.4, 0.2, 4.22, 4.65]];
    const H = heliBody(def, st, { sq, segs: 32, nv: 24, skirtGap: 0.12, deck: { z0: 9.4, z1: 12.05, floor: 2.47, sill: 3.25, panelZ: 10.95, roof: 4.2, stick: true,
      holes: [{ z0: 11.3, z1: 11.85, v0: 0.22, v1: 0.48, glass: true }, { z0: 11.3, z1: 11.85, v0: 0.52, v1: 0.78, glass: true },
        { z0: 10.15, z1: 11.15, v0: 0.14, v1: 0.3, glass: true }, { z0: 10.15, z1: 11.15, v0: 0.7, v1: 0.86, glass: true },
        { z0: 10.6, z1: 11.2, v0: 0.36, v1: 0.48, glass: true }, { z0: 10.6, z1: 11.2, v0: 0.52, v1: 0.64, glass: true }] },
      bay: { z0: -7.2, z1: 9.4, floor: 1.45, openBottom: 0.1, openRear: true, roof: 4.15, floorZ0: -3.55, wins: [7.0, 4.0, 1.0, -1.0], door: [-2.9, -1.9], doorSeats: def.seats.map((q, i) => i).filter((i) => i > 1), winV: [0.2, 0.26] } });
    const hull = H.hull;
    const W = { x0: 1.2, x1: 13.2, le0: 2.5, c0: 3.0, le1: 1.6, c1: 1.4, y0: 4.6, y1: 4.75, t0: 0.15, t1: 0.12 };
    const T = { x0: 0.3, x1: 5.0, le0: -10.6, c0: 2.2, le1: -11.5, c1: 1.1, y0: 4.55, y1: 4.75, t0: 0.12, t1: 0.1 };
    hull.push(fuselage([[3.2, 0.3, 4.32, 4.55], [2.6, 1.15, 4.3, 4.95], [0.0, 1.25, 4.3, 4.95], [-1.0, 0.35, 4.32, 4.6]], PAINT, 0, 24, 2.4),
      ...mirror([
        fuselage([[1.9, 0.12, 1.0, 1.7], [1.3, 0.42, 0.78, 2.0], [-2.2, 0.42, 0.78, 2.0], [-3.3, 0.12, 1.0, 1.75]], PAINT, 1.62, 18, 2.4), // gear sponson
        wing(W), wingLine(W, 0.72, 0.03, 0.5), wingLine(W, 0.72, 0.52, 0.95), wingLine(W, 0.12, 0.05, 0.95, 0x5e6866),
        fuselage([[4.65, 0.3, 3.75, 4.3], [4.2, 0.52, 3.45, 4.6], [1.6, 0.55, 3.4, 4.85], [0.2, 0.45, 3.6, 4.85], [-1.5, 0.16, 4.1, 4.75]], PAINT, 4.3, 18), // nacelle
        box(0.5, 0.1, 0.25, 4.3, 3.42, 4.1, DARK), tubeZ(0.14, 0.16, 0.3, 0.7, 4.75, 4.0, 10, 0x3a3c3e), // intake, exhaust
        box(0.14, 0.7, 0.14, 1.9, 0.7, -0.7, STEEL), tubeX(0.45, 0.32, 1.9, 0.45, -0.2, 14, RUBBER), tubeX(0.45, 0.32, 1.9, 0.45, -1.2, 14, RUBBER),
        wing(T), wingLine(T, 0.7, 0.05, 0.95), box(0.04, 0.45, 1.6, 1.79, 3.3, 6.8, TEAM),
        ...roundel(1.6, 3.4, -6.0, 0.5),
      ]),
      ...navLights(13.2, 4.75, 1.4),
      fin({ x: 0, y0: 4.5, y1: 9.3, le0: -8.6, c0: 3.4, le1: -11.4, c1: 1.6, t0: 0.14, t1: 0.11 }), box(0.03, 4.0, 0.03, 0, 6.8, -12.1, DARK),
      fin({ x: 0, y0: 4.5, y1: 5.3, le0: -5.2, c0: 3.6, le1: -8.2, c1: 1.2, t0: 0.12, t1: 0.1 }), // dorsal fillet
      box(0.12, 1.1, 0.12, 0, 0.95, 9.5, STEEL), tubeX(0.38, 0.5, 0, 0.38, 9.5, 12, RUBBER),
      ...antenna(0, 4.5, 6.0), ...antenna(0, 4.5, -2.0), ...pitot(11.8, 12.6, 3.2, 1.1));
    const RL = 3.6, RA = 0.23;
    const rampGeo = [box(2.5, 0.08, RL, 0, 0, -RL / 2, PAINT), box(2.3, 0.02, RL - 0.1, 0, 0.05, -RL / 2 + 0.03, CABIN2)];
    for (let k = 0; k < 7; k++) rampGeo.push(box(2.2, 0.025, 0.06, 0, 0.07, -0.3 - k * 0.42, DARK));
    for (const sx of [-1, 1]) rampGeo.push(box(0.06, 0.16, RL - 0.2, sx * 1.2, 0.1, -RL / 2, STEEL), box(0.05, 0.05, 0.9, sx * 0.95, -0.12, -RL + 0.6, STEEL, -0.5));
    for (const g of rampGeo) g.rotateX(RA);
    H.cabin.doors.push({ x: 0, y: 1.45, z: -3.6, axis: 'x', open: -(RA + 0.414), seats: def.seats.map((q, i) => i).filter((i) => i > 1), geo: rampGeo, glass: [] });
    H.cabin.parts.push(box(2.6, 0.04, 3.4, 0, 3.05, -5.6, CABIN2, -0.42));
    for (const g of hull) if (g.attributes.position.count > 200) smoothNormals(g);
    const prop = () => propeller(6, 1.65, 0.3);
    return {
      scheme: SPARTAN, glass: H.glass, hull, cabin: H.cabin,
      rotors: [
        { pos: [4.3, 4.02, 4.95], axis: 'z', dir: 1, rate: 30, geos: prop() },
        { pos: [-4.3, 4.02, 4.95], axis: 'z', dir: -1, rate: 30, geos: prop() },
      ],
    };
  },
};

export { stationAt, halfWidthAt, COCKPIT2 };
