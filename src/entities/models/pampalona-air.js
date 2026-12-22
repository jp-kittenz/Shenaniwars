import {
  PAINT, TEAM, DARK, STEEL, RUBBER, GLASS, LENS, box, cyl, tubeX, tubeZ, sphere, cone, mirror, place, fuselage, wing, wingLine, fin, propeller,
  navLights, pitot, antenna, heliLeg, COCKPIT, CABIN2, MFD, MFD2, tagInterior, ring, stringer,
} from './aerokit.js';
import { cutFuselage } from './cockpits.js';
import { side, smoothNormals } from './kit.js';
import { heliBody, jetCockpit, b8, bomb, aam, nozzle } from './aircraft-models.js';
import { bothSides, rotorHeads, noseLeg, gearLegs } from './aircraft-parts.js';
import { bar } from './pampalona.js';

const RACK_GREY = 0x5f6650;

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
const MISSILE = 0xd4d7d2, HELLFIRE = 0x5d6450;

// ------------------------------------------------------------------ shared parts

/** Pampalona roundel (team colour disc with a dark ring) facing ±X on a fuselage side, or up on a wing (`up`). */
function roundel(x, y, z, r, up = false) {
  const disc = cyl(r, r, 0.02, 18, 0, 0, 0, TEAM), rim = cyl(r * 1.18, r * 1.18, 0.012, 18, 0, -0.006, 0, DARK);
  if (up) return [disc.translate(x, y, z), rim.translate(x, y, z)];
  return [place(disc, x, y, z, 0, 0, Math.PI / 2), place(rim, x - Math.sign(x || 1) * 0.006, y, z, 0, 0, Math.PI / 2)];
}

/** Hellfire launcher: rail beam and four missiles (2 × 2) hanging under a pylon at (x, y, z). */
function hellfireRack(x, y, z, len = 1.55) {
  const p = [box(0.12, 0.2, len * 0.8, x, y + 0.22, z, DARK), box(0.5, 0.092, len * 0.75, x, y + 0.12, z, DARK)];
  p.push(box(0.451, 0.091, len * 0.66, x, y - 0.119, z, RACK_GREY), box(0.057, 0.37, len * 0.56, x, y - 0.039, z, RACK_GREY));
  for (const dx of [-0.14, 0.14]) for (const dy of [0, -0.24]) {
    p.push(tubeZ(0.085, 0.085, z - len / 2, z + len / 2 - 0.22, x + dx, y + dy, 10, HELLFIRE), cone(0.085, 0.22, 10, x + dx, y + dy, z + len / 2 - 0.11, HELLFIRE, Math.PI / 2),
      ...[0, 1, 2, 3].map((k) => place(box(0.01, 0.1, 0.16, 0, 0.09, 0, HELLFIRE), x + dx, y + dy, z - len / 2 + 0.12, 0, 0, (k * Math.PI) / 2 + Math.PI / 4)));
  }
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

const smooth = (hull) => { for (const g of hull) if (g.attributes.position.count > 200) smoothNormals(g); return hull; };

/**
 * PHA-64 Athabas (AH-64 Apache): stepped tandem cockpit (gunner in front, pilot raised behind) under flat framed
 * panes, TADS/PNVS nose turret, M230 chin gun, avionics cheeks, engine nacelles with exhaust suppressors, stub
 * wings with a 19-tube Hydra pod inboard and four Hellfires outboard, mast-mounted radar over a four-blade rotor,
 * tail wheel, stabilator, four-blade tail rotor on the left.
 */
function pha64Model(def) {
  const sq = 3.46;
  const st = [[5.47, 0.19, 1.02, 1.49], [5.24, 0.383, 0.954, 1.603], [4.69, 0.476, 0.861, 1.696], [4.18, 0.513, 0.823, 2.127], [3.12, 0.557, 0.798, 2.504],
    [2.404, 0.568, 0.793, 2.698], [1.41, 0.585, 0.78, 2.82], [0.844, 0.604, 0.798, 2.815], [0.19, 0.62, 0.807, 2.633], [-1.61, 0.589, 0.781, 2.523],
    [-2.56, 0.486, 0.84, 2.199], [-3.323, 0.353, 1.015, 1.98], [-6.73, 0.212, 1.178, 1.828], [-7.72, 0.171, 1.216, 1.799]];
  const spec = heliBody(def, st,
    { sq, segs: 28, nv: 20,
      deck: { z0: 0.85, z1: 5.24, floor: 0.95, sill: 1.6, panelZ: 2.3, roof: 2.8, rearSeats: [1],
        holes: [...bothSides(1, 2.46, 0.154, 0.377), ...bothSides(2.551, 4.101, 0.094, 0.394), { z0: 4.154, z1: 4.727, v0: 0.121, v1: 0.879, glass: true }] } });
  const hull = spec.hull;
  hull.push(...gunnerStation(1.75, 4.19, 0.789), ...[1, 2.505, 4.13].flatMap((z) => ring(st, z, { sq, w: 0.052, d: 0.071, color: PAINT })),
    ...mirror([...stringer(st, 1, 4.683, 0.688, { sq, w: 0.052, n: 15, color: PAINT }), bar(0.575, 1.617, 2.653, 0.554, 2.585, 2.427, 0.036, PAINT),
      bar(0.483, 1.349, 4.706, 0.457, 2.06, 4.122, 0.042, PAINT), box(0.077, 0.36, 0.601, 2.4, 1.079, 0.91, RACK_GREY)]),
    sphere(0.3, 0, 1.05, 5.42, PAINT, 1, 1, 1, 12, 8), box(0.46, 0.22, 0.1, 0, 1.05, 5.68, DARK),
    ...[-0.12, 0.12].map((x) => box(0.14, 0.12, 0.03, x, 1.05, 5.74, LENS)), sphere(0.15, 0, 1.45, 5.28, PAINT), box(0.12, 0.1, 0.03, 0, 1.45, 5.42, LENS),
    ...mirror([fuselage([[4.84, 0.038, 0.99, 1.16], [3.96, 0.185, 0.866, 1.303], [1.31, 0.311, 0.919, 1.548], [-0.72, 0.117, 1.04, 1.437]], PAINT, 0.566, 16,
        3.5),
      fuselage([[0.989, 0.26, 1.875, 2.398], [0.664, 0.412, 1.812, 2.545], [-1.374, 0.434, 1.804, 2.544], [-1.93, 0.354, 1.819, 2.431]], PAINT, 0.866, 20, 3.64),
      tubeZ(0.219, 0.219, 0.968, 1.01, 0.866, 2.136, 18, DARK), tubeZ(0.115, 0.071, 1, 1.113, 0.866, 2.136, 14, STEEL),
      box(0.733, 0.594, 0.204, 0.884, 2.127, -1.947, DARK), ...[1.954, 2.119, 2.284].map((y) => box(0.722, 0.049, 0.093, 0.884, y, -2.048, STEEL)),
      ...[-1.106, -0.882, 0.423].map((z) => box(0.051, 0.524, 0.05, 1.285, 2.172, z, STEEL)),
      wing({ x0: 0.55, x1: 2.65, le0: 1.4, c0: 1.1, le1: 1.2, c1: 0.85, y0: 1.72, y1: 1.62, t0: 0.12, t1: 0.1 }), box(0.08, 0.26, 0.6, 1.6, 1.52, 1, DARK),
      ...b8(1.6, 1.25, 0.95, 0.24, 1.65), box(0.08, 0.2, 0.6, 2.4, 1.5, 0.95, DARK), ...hellfireRack(2.4, 1.1, 0.95), box(0.1, 0.08, 0.3, 2.68, 1.6, 1.2, DARK),
      ...heliLeg(1.05, 2.35, 0.311, 1.036), bar(0.414, 1.064, 3.119, 1.048, 0.412, 2.366, 0.057, STEEL),
      wing({ x0: 0.054, x1: 1.675, le0: -7.072, c0: 0.886, le1: -7.174, c1: 0.637, y0: 1.677, y1: 1.677, t0: 0.131, t1: 0.102 }),
      ...roundel(0.306, 1.526, -4.56, 0.15)]),
    ...tailWheel(-8.085, 1.363, 0.178), cyl(0.063, 0.094, 0.621, 12, 0, 3.539, 0, DARK), sphere(0.601, 0, 3.891, 0, PAINT, 1, 0.319, 1, 24, 12),
    cyl(0.57, 0.57, 0.039, 24, 0, 3.849, 0, STEEL), fin({ x: 0, y0: 1.492, y1: 3.923, le0: -6.531, c0: 1.259, le1: -7.537, c1: 0.827, t0: 0.168, t1: 0.117 }),
    ...antenna(0, 2.663, 0.361, 0.263), ...antenna(0, 0.84, 0.5, -0.25), ...navLights(2.676, 1.616, 1.214));
  const rotors = rotorHeads(hull, [0, 3.347, 4, 6.62, 0.386, 28, 2.555], [0.297, 3.377, -7.616, 4, 1.304, 0.189]);
  return { lamps: [0, 0.9, 4.05], scheme: OD_GREEN, glass: spec.glass, hull: smooth(hull), cabin: spec.cabin,
    mounts: { 2: { yaw: [box(0.36, 0.22, 0.42, 0, 0.06, 0, PAINT), cyl(0.12, 0.12, 0.2, 10, 0, 0.18, 0, DARK)],
        pitch: [box(0.2, 0.2, 0.6, 0, 0, 0.05, DARK), box(0.12, 0.08, 0.5, 0.15, 0.06, -0.05, 0x4a5530), tubeZ(0.042, 0.036, 0.3, 1.75, 0, 0, 8, STEEL),
          tubeZ(0.06, 0.06, 1.6, 1.75, 0, 0, 8, DARK)] } },
    rotors };
}

/**
 * PHU-72 (EC145 / UH-72): big glazed nose with chin windows, side-by-side cockpit, cabin with sliding door and
 * windows, roof-mounted twin engines, boom springing from the cabin roof over the clamshell doors, stabiliser with
 * end plates, two-blade tail rotor, four-blade rotor, skids.
 */
function phu72Model(def) {
  const sq = 2.39;
  const st = [[4.51, 0.055, 1.268, 1.47], [4.454, 0.298, 1.103, 1.631], [4.264, 0.567, 0.937, 1.82], [3.918, 0.737, 0.783, 2.035], [3.526, 0.833, 0.694, 2.211],
    [2.821, 0.912, 0.579, 2.427], [2.15, 0.934, 0.546, 2.484], [-1.219, 0.934, 0.546, 2.484], [-1.526, 0.865, 0.607, 2.416], [-1.834, 0.72, 0.821, 2.333],
    [-2.155, 0.513, 1.226, 2.251], [-2.478, 0.267, 1.831, 2.207], [-5.35, 0.179, 1.867, 2.179], [-5.834, 0.137, 1.88, 2.173]];
  const spec = heliBody(def, st,
    { sq, nv: 24, segs: 32, skirtGap: 0.14,
      deck: { roundChin: true, floorEnd: 3.45, z0: 2.1, z1: 4.51, floor: 0.754, sill: 1.348, panelZ: 3.514, roof: 2.436,
        holes: [...bothSides(3.367, 4.49, 0.139, 0.482), ...bothSides(3.634, 4.413, 0.021, 0.119), ...bothSides(2.236, 3.29, 0.146, 0.353),
          ...bothSides(2.489, 3.265, 0.393, 0.473)] },
      bay: { z0: -1.516, z1: 2.1, floor: 0.754, roof: 2.369, wins: [-0.89, 0.921, 1.69], door: [0.158, 1.536], bothSides: true, bareSkin: true, doorTop: 0.328,
        doorSeats: [2, 3, 4, 5, 6, 7], winV: [0.16, 0.287], winHalf: 0.338 } });
  const hull = spec.hull;
  hull.push(...ring(st, 3.33, { sq, color: PAINT }), ...stringer(st, 2.128, 4.51, Math.PI / 2, { sq, color: PAINT, n: 18 }),
    fuselage([[1.956, 0.225, 2.316, 2.537], [1.528, 0.544, 2.318, 2.839], [0.803, 0.609, 2.321, 2.987], [-0.632, 0.646, 2.311, 2.891],
        [-1.33, 0.58, 2.205, 2.732], [-2.334, 0.275, 2.019, 2.298]],
      PAINT, 0, 24),
    ...mirror([tubeZ(0.149, 0.183, -1.858, -1.263, 0.365, 2.518, 16, STEEL), tubeZ(0.117, 0.119, -1.885, -1.84, 0.365, 2.518, 14, DARK),
      ...Array.from({ length: 7 }, (_, i) => box(0.076, 0.167, 0.038, 0.59, 2.611, 0.318 + i * 0.079, DARK, 0.16)),
      wing({ x0: 0.063, x1: 1.492, le0: -4.411, c0: 0.564, le1: -4.559, c1: 0.478, y0: 2.031, y1: 2.031, t0: 0.14, t1: 0.109 }),
      side([[-4.536, 2.328], [-4.446, 2.274], [-4.493, 1.69], [-5.896, 1.702], [-5.014, 1.955], [-4.978, 2.296]], 0.066, PAINT, 1.474),
      ...stringer(st, -2.242, -1.546, 0, { sq, color: STEEL, w: 0.027 }), tubeZ(0.051, 0.051, -0.423, 2.599, 1.024, 0.051, 12, STEEL),
      bar(1.024, 0.051, 2.578, 1.024, 0.102, 2.767, 0.051, STEEL), bar(1.024, 0.102, 2.767, 1.024, 0.197, 2.913, 0.051, STEEL),
      ...[0.029, 2.164].flatMap((z0) => [bar(1.024, 0.056, z0, 0.871, 0.413, z0, 0.052, STEEL), bar(0.871, 0.413, z0, 0.396, 0.753, z0, 0.052, STEEL)]),
      ...roundel(0.93, 1.103, -0.572, 0.123)]),
    side([[-4.965, 1.989], [-6.179, 3.014], [-6.895, 3.014], [-6.04, 1.94], [-6.173, 1.247], [-5.617, 1.245]], 0.142, PAINT), ...navLights(1.475, 2.263, -4.52),
    sphere(0.114, 0, 0.821, 3.702, LENS));
  const rotors = rotorHeads(hull, [0.682, 3.278, 4, 5.102, 0.274, 28, 2.901], [0.264, 2.976, -6.47, 2, 0.921, 0.145]);
  return { lamps: [0, 0.76, 3.65], scheme: HELO_GREEN, glass: spec.glass, hull: smooth(hull), cabin: spec.cabin, rotors };
}

/**
 * PHT-53K Grand Monarch (CH-53K): big framed flight deck, long hold with windows, window guns and a crew door,
 * rear ramp under the upswept tail, sponsons with the main gear, engines over the cabin, seven-blade rotor, tall
 * fin with the four-blade tail rotor and gull stabiliser, refuelling probe.
 */
function pht53kModel(def) {
  const { floor, hinge, length, hw } = def.rampDeck, sq = 3.01;
  const st = [[9.931, 0.131, 1.329, 1.701], [9.78, 0.699, 1.022, 2.047], [9.459, 1.117, 0.851, 2.699], [8.957, 1.398, 0.748, 3.246],
    [8.291, 1.552, 0.699, 3.736], [7.651, 1.64, 0.645, 3.985], [7, 1.66, 0.642, 4.093], [-4.979, 1.66, 0.642, 4.093], [-5, 1.66, 0.901, 4.093],
    [-8.213, 1.331, 2.796, 3.82], [-9.167, 0.929, 3.026, 3.801], [-11.636, 0.496, 3.033, 3.804], [-12.324, 0.391, 3.056, 3.862]];
  const seats = def.seats.map((seat, i) => i).filter((i) => i > 3);
  const spec = heliBody(def, st,
    { sq, nv: 22, segs: 32, roundBelly: true,
      deck: { roundChin: true, floorEnd: 8.95, z0: 7, z1: 9.931, floor: 1.55, sill: 2.391, panelZ: 8.784, roof: 3.95, roomy: true,
        holes: [...bothSides(7.386, 8.501, 0.092, 0.298), ...bothSides(8.592, 9.523, 0.113, 0.481), ...bothSides(7.98, 8.494, 0.34, 0.447)] },
      bay: { z0: -8.213, z1: 7, floor, openBottom: 0.1, openRear: true, roof: 3.855, floorZ0: hinge, rampCut: true, wins: [6.55, 2.965, -0.024, -3.197],
        winHalf: 0.324, door: [4.729, 5.767], doorTop: 0.198, bareSkin: true, doorSeats: [2, 3], winV: [0.149, 0.209] } });
  const hull = spec.hull;
  hull.push(...ring(st, 8.546, { sq, w: 0.082, d: 0.09, color: PAINT }), ...stringer(st, 7.821, 9.881, Math.PI / 2, { sq, w: 0.084, n: 16, color: PAINT }),
    fuselage([[7.746, 0.454, 3.727, 4.011], [6.471, 1.146, 3.72, 4.609], [5.106, 1.327, 3.701, 4.926], [0.585, 1.339, 3.701, 4.938],
        [-1.451, 1.187, 3.783, 4.742], [-2.527, 0.844, 3.86, 4.108]],
      PAINT, 0, 24, 3.2),
    ...mirror([fuselage([[5.717, 0.435, 3.138, 4.026], [5.299, 0.586, 3.078, 4.273], [3.269, 0.605, 3.063, 4.277], [2.648, 0.415, 3.313, 4.15]], PAINT, 1.795,
        22, 2.51),
      tubeZ(0.381, 0.384, 5.686, 5.746, 1.795, 3.58, 20, DARK), tubeZ(0.212, 0.112, 5.734, 5.993, 1.795, 3.58, 16, STEEL),
      tubeZ(0.397, 0.42, 2.29, 2.77, 1.795, 3.746, 18, STEEL), tubeZ(0.346, 0.346, 2.274, 2.34, 1.795, 3.746, 18, DARK),
      ...[3.32, 5.077].map((z) => box(0.056, 0.568, 0.063, 2.375, 3.666, z, STEEL)), bar(1.473, 2.074, 6.55, 1.627, 1.997, 6.55, 0.1, PAINT),
      fuselage([[4.463, 0.115, 1.226, 1.439], [3.867, 0.444, 0.968, 1.67], [2.462, 0.524, 0.865, 1.824], [-1.593, 0.525, 0.867, 1.819],
          [-2.587, 0.443, 0.979, 1.683], [-3.353, 0.065, 1.23, 1.382]],
        PAINT, 2.799, 22),
      wing({ x0: 1.332, x1: 2.897, le0: 3.273, c0: 5.49, le1: 2.096, c1: 3.346, y0: 1.595, y1: 1.519, t0: 0.127, t1: 0.137 }),
      ...heliLeg(2.02, -1.155, 0.443, 1.582, { w: 0.311 }), tubeX(0.442, 0.311, 2.35, 0.443, -1.155, 18, RUBBER),
      tubeX(0.24, 0.343, 2.35, 0.443, -1.155, 14, STEEL), ...roundel(1.656, 2.303, -1.733, 0.282),
      ...Array.from({ length: 8 }, (_, i) => box(0.096, 0.423, 0.071, 1.283, 4.248, 0.144 + i * 0.135, DARK, 0.24))]),
    ...noseLeg(8.866, 0.327, 1.124), sphere(0.412, 1.024, 1.33, 9.424, PAINT, 1, 1, 1.548), sphere(0.314, 0.27, 1.295, 9.869, DARK),
    tubeZ(0.078, 0.066, 9.386, 12.824, 1.024, 1.332, 12, STEEL), tubeZ(0.112, 0.093, 12.656, 12.989, 1.024, 1.332, 12, DARK),
    fin({ x: 0, y0: 3.315, y1: 6.683, le0: -10.497, c0: 1.842, le1: -12.673, c1: 0.919, t0: 0.184, t1: 0.14 }),
    side([[-10.348, 3.188], [-12.286, 3.335], [-12.737, 1.816]], 0.139, PAINT),
    wing({ x0: -0.035, x1: 3.419, le0: -12.49, c0: 1.326, le1: -12.696, c1: 1.071, y0: 6.252, y1: 6.385, t0: 0.124, t1: 0.112 }),
    ...navLights(3.282, 1.394, 1.066));
  const rotors = rotorHeads(hull, [2.118, 5.551, 6, 11.566, 0.622, 17, 4.825], [-0.579, 6.379, -12.907, 4, 2.411, 0.367]), open = 0.52;
  const parts = [box(hw * 2, 0.08, length, 0, 0, -length / 2, PAINT), box(2.4, 0.02, length - 0.1, 0, 0.05, -length / 2 + 0.03, CABIN2)];
  for (let i = 0; i < 7; i++) parts.push(box(2.3, 0.025, 0.06, 0, 0.07, -0.3 - i * 0.45, DARK));
  for (const s of [-1, 1]) parts.push(box(0.06, 0.16, length - 0.2, s * 1.25, 0.1, -length / 2, STEEL));
  for (const g of parts) g.rotateX(open);
  spec.cabin.doors.push({ x: 0, y: floor, z: hinge, axis: 'x', open: -(open + Math.asin(floor / length)), seats, geo: parts, glass: [] });
  spec.cabin.parts.push(box(2.45, 0.051, 3.138, 0, 3.56, -6.601, CABIN2));
  return { lamps: [0, 0.71, 7.48], scheme: NAVY_GREY, glass: spec.glass, hull: smooth(hull), cabin: spec.cabin, rotors,
    mounts: { 0: doorGun(1.1, true), 1: doorGun(1.1, true) } };
}

/**
 * PHUT-60 Raven (UH-60 Black Hawk): low wide cabin with the gunner windows and sliding doors, flight deck with
 * framed panes, engines either side of the rotor head, four-blade rotor, canted tail rotor on the right, big
 * stabilator, fixed main gear and tail wheel, wire cutters.
 */
function phut60Model(def) {
  const sq = 3.18;
  const st = [[5.699, 0.116, 1.283, 1.61], [5.438, 0.619, 1.042, 1.861], [4.827, 0.927, 0.827, 2.067], [4.194, 1.037, 0.688, 2.781],
    [3.709, 1.105, 0.654, 2.894], [2.6, 1.111, 0.651, 2.921], [-2.539, 1.111, 0.651, 2.897], [-3.454, 0.847, 0.785, 2.679], [-5.07, 0.51, 0.987, 2.235],
    [-7.913, 0.294, 1.341, 1.96], [-8.534, 0.232, 1.452, 2.002]];
  const doorSeats = def.seats.map((seat, i) => i).filter((i) => i > 3);
  const spec = heliBody(def, st,
    { sq, segs: 28, nv: 22, skirtGap: 0.12,
      deck: { roundChin: true, floorEnd: 4.67, z0: 2.6, z1: 5.699, floor: 1.2, sill: 1.75, panelZ: 4.24, roof: 2.82,
        holes: [...bothSides(2.789, 3.984, 0.127, 0.331), ...bothSides(4.079, 4.886, 0.11, 0.486), ...bothSides(3.189, 3.987, 0.373, 0.465)] },
      bay: { z0: -2.499, z1: 2.6, floor: 0.789, roof: 2.838, wins: [2.05, -1.119, -1.944], winHalf: 0.325, door: [-0.57, 1.399], doorTop: 0.325,
        bothSides: true, bareSkin: true, doorSeats, winV: [0.157, 0.281] } });
  const hull = spec.hull;
  hull.push(...ring(st, 4.033, { sq, color: PAINT }), ...stringer(st, 3.92, 4.91, Math.PI / 2, { sq, color: PAINT }),
    fuselage([[3.18, 0.308, 2.789, 2.964], [2.031, 0.791, 2.768, 3.326], [-0.981, 0.858, 2.699, 3.391], [-2.74, 0.669, 2.584, 3.033],
        [-3.71, 0.429, 2.353, 2.659]],
      PAINT, 0, 22),
    ...mirror([fuselage([[1.238, 0.243, 2.756, 3.205], [0.927, 0.379, 2.585, 3.358], [-1.188, 0.401, 2.61, 3.379], [-2.41, 0.262, 2.686, 3.279]], PAINT, 0.849,
        18, 2.711),
      tubeZ(0.21, 0.209, 1.229, 1.268, 0.849, 2.976, 16, DARK), tubeZ(0.279, 0.303, -2.687, -2.316, 0.849, 2.981, 14, STEEL),
      tubeZ(0.224, 0.246, -2.711, -2.67, 0.849, 2.981, 16, DARK), ...[-1.166, -0.955, 0.759].map((z) => box(0.044, 0.445, 0.046, 1.23, 2.988, z, STEEL)),
      bar(0.863, 1.344, 2.05, 1.2, 1.47, 2.05, 0.069, PAINT), ...heliLeg(1.291, 2.625, 0.329, 1.064),
      bar(0.863, 1.244, 3.464, 1.289, 0.397, 2.635, 0.066, STEEL),
      wing({ x0: 0.072, x1: 2.271, le0: -7.358, c0: 1.332, le1: -7.579, c1: 1.103, y0: 1.548, y1: 1.548, t0: 0.126, t1: 0.101 }),
      ...roundel(0.439, 1.642, -5.926, 0.187)]),
    ...tailWheel(-6.879, 1.398, 0.182), fin({ x: 0, y0: 1.655, y1: 4.086, le0: -7.242, c0: 1.352, le1: -9.166, c1: 0.82, t0: 0.177, t1: 0.127, cant: -0.1 }),
    sphere(0.336, 0, 1.533, 5.576, PAINT, 1.15, 0.922, 1.18), sphere(0.179, 0.252, 1.298, 5.76, LENS),
    tubeZ(0.069, 0.048, 5.103, 7.817, -0.551, 1.151, 12, STEEL), tubeZ(0.085, 0.079, 7.58, 7.902, -0.551, 1.151, 12, DARK),
    bar(-0.551, 1.163, 5.511, -0.332, 1.432, 5.297, 0.084, PAINT), ...antenna(0, 3.166, -1.591), ...navLights(1.074, 1.715, 3.218));
  const rotors = rotorHeads(hull, [0.498, 3.793, 4, 8.118, 0.477, 24, 3.281], [-0.526, 3.789, -9.318, 4, 1.467, 0.236]);
  return { lamps: [0, 0.85, 4.6], scheme: { base: [0x405853], belly: 0x354744 }, glass: spec.glass, hull: smooth(hull), cabin: spec.cabin, rotors,
    mounts: { 0: doorGun(0.9), 1: doorGun(0.9) } };
}

/**
 * PHA-1Z Seal (AH-1Z Viper): very narrow fuselage, tandem cockpit under a long framed canopy, nose sensor ball,
 * three-barrel chin turret, stub wings with Hydra, Hellfire and wingtip Sidewinder stations, engines beside the
 * rotor pylon, four-blade bearingless rotor, skids, tail rotor on the right.
 */
function pha1zModel(def) {
  const sq = 2.91;
  const st = [[5.566, 0.232, 0.946, 1.54], [5.092, 0.384, 0.776, 1.694], [4.777, 0.429, 0.704, 1.868], [3.926, 0.483, 0.671, 2.384],
    [3.148, 0.489, 0.665, 2.461], [1.321, 0.512, 0.671, 2.584], [0.603, 0.542, 0.683, 2.892], [-0.569, 0.545, 0.705, 2.924], [-1.689, 0.51, 0.756, 2.729],
    [-2.565, 0.421, 0.844, 2.067], [-3.53, 0.335, 0.971, 1.962], [-6.944, 0.192, 1.235, 1.876], [-7.851, 0.148, 1.377, 1.851]];
  const spec = heliBody(def, st,
    { sq, nv: 22, segs: 28,
      deck: { z0: 1.089, z1: 5.341, floor: 0.889, sill: 1.535, panelZ: 2.31, roof: 2.59, rearSeats: [1],
        holes: [...bothSides(1.307, 2.959, 0.146, 0.412), ...bothSides(3.035, 3.905, 0.114, 0.412), { z0: 3.962, z1: 4.879, v0: 0.114, v1: 0.886, glass: true }] } });
  const hull = spec.hull;
  hull.push(...gunnerStation(1.667, 4.151, 0.674), ...[1.273, 3, 3.934].flatMap((z) => ring(st, z, { sq, color: PAINT, w: 0.044, d: 0.065 })),
    sphere(0.314, 0, 1.251, 5.647, PAINT, 1, 1, 1, 18, 12), tubeZ(0.201, 0.173, 5.864, 5.968, 0, 1.251, 16, DARK),
    tubeZ(0.112, 0.112, 5.96, 5.981, 0, 1.251, 14, LENS), bar(0, 1.456, 5.241, 0, 2.147, 5.241, 0.024, DARK),
    ...mirror([...stringer(st, 1.332, 4.715, 0.811, { sq, w: 0.048, n: 16, color: PAINT }), bar(0.482, 1.418, 2.821, 0.433, 2.441, 3.139, 0.041, DARK),
      fuselage([[0.718, 0.241, 1.758, 2.386], [0.387, 0.374, 1.637, 2.561], [-1.363, 0.39, 1.679, 2.522], [-2.324, 0.318, 1.724, 2.345],
          [-2.789, 0.229, 1.843, 2.222]],
        PAINT, 0.643, 22, 3.047),
      tubeZ(0.201, 0.212, 0.695, 0.738, 0.643, 2.083, 16, DARK), tubeZ(0.211, 0.231, -2.929, -2.693, 0.643, 2.019, 16, STEEL),
      tubeZ(0.164, 0.181, -2.951, -2.922, 0.643, 2.019, 16, DARK), ...[-1.353, -0.637, 0.315].map((z) => box(0.039, 0.517, 0.051, 1.014, 2.088, z, STEEL)),
      ...Array.from({ length: 6 }, (_, i) => box(0.057, 0.188, 0.048, 1.02, 2.124, -0.587 + i * 0.084, DARK, 0.155)),
      wing({ x0: 0.45, x1: 2.6, le0: 1.2, c0: 1, le1: 1, c1: 0.8, y0: 1.62, y1: 1.56, t0: 0.12, t1: 0.1 }), box(0.08, 0.22, 0.55, 1.45, 1.45, 0.8, DARK),
      ...b8(1.45, 1.28, 0.75, 0.22, 1.55), box(0.08, 0.2, 0.55, 2.05, 1.45, 0.75, DARK), ...hellfireRack(2.05, 1.08, 0.75, 1.45),
      box(0.06, 0.1, 1.1, 2.62, 1.47, 0.65, DARK), ...aam(2.62, 1.38, 0.75, 1.9, 0.065, MISSILE),
      wing({ x0: 0.11, x1: 1.398, le0: -6.253, c0: 0.76, le1: -6.384, c1: 0.639, y0: 1.586, y1: 1.586, t0: 0.123, t1: 0.076 }),
      ...roundel(0.296, 1.522, -4.841, 0.143)]),
    ...skid(0.933, -0.956, 2.754, 1.879, -0.295, 0.739),
    fin({ x: 0, y0: 1.453, y1: 3.118, le0: -6.201, c0: 1.249, le1: -8.081, c1: 0.364, t0: 0.154, t1: 0.117 }),
    bar(0, 1.494, -7.393, 0, 1.172, -8.639, 0.033, STEEL), ...navLights(2.595, 1.561, 0.974));
  const rotors = rotorHeads(hull, [0.296, 3.473, 4, 7.289, 0.366, 28, 2.782], [-0.293, 2.891, -8.083, 4, 1.33, 0.165]);
  return { lamps: [0, 0.87, 3.68], scheme: NAVY_GREY, glass: spec.glass, hull: smooth(hull), cabin: spec.cabin,
    mounts: { 2: { yaw: [cyl(0.26, 0.28, 0.25, 14, 0, 0.1, 0, PAINT), box(0.3, 0.12, 0.3, 0, 0.25, 0, DARK)],
        pitch: [box(0.2, 0.2, 0.5, 0, 0, 0.05, DARK),
          ...[0, 1, 2].map((k) => {
            const ang = k / 3 * Math.PI * 2;
            return tubeZ(0.025, 0.025, 0.3, 1.3, Math.cos(ang) * 0.05, Math.sin(ang) * 0.05, 6, STEEL);
          }),
          tubeZ(0.09, 0.09, 1.15, 1.22, 0, 0, 10, DARK)] } },
    rotors };
}

/**
 * PHAREC-6 Small Eagle (AH-6 Little Bird): egg-shaped glazed cabin, open doorways, two pilots and two in the back,
 * a stores beam with miniguns and seven-tube rocket pods, six-blade rotor, slim boom with a T-tail and end plates,
 * two-blade tail rotor, skids.
 */
function pharec6Model(def) {
  const sq = 2.014;
  const st = [[2.675, 0.073, 1.168, 1.292], [2.523, 0.389, 0.936, 1.526], [2.239, 0.573, 0.763, 1.813], [1.916, 0.706, 0.655, 2.079],
    [1.524, 0.785, 0.591, 2.277], [1.078, 0.808, 0.577, 2.356], [0.374, 0.816, 0.567, 2.378], [-0.45, 0.789, 0.606, 2.341], [-0.808, 0.725, 0.676, 2.291],
    [-0.964, 0.691, 0.712, 2.269], [-1.571, 0.489, 0.973, 2.201], [-1.882, 0.408, 1.376, 2.169], [-2.533, 0.195, 1.793, 2.113], [-5.508, 0.115, 1.842, 2.013],
    [-5.983, 0.132, 1.829, 2.066]];
  const spec = heliBody(def, st,
    { sq, segs: 32, nv: 26,
      deck: { roundChin: true, floorEnd: 1.91, z0: -0.808, z1: 2.675, floor: 0.683, sill: 1.081, panelZ: 1.941, roof: 2.288, rearSeats: [2, 3],
        holes: [...bothSides(1.882, 2.662, 0.046, 0.487), ...bothSides(0.779, 1.831, 0.067, 0.467).map((w) => ({ ...w, round: true })),
          { z0: -0.523, z1: 0.705, v0: 0, v1: 0.341 }, { z0: -0.523, z1: 0.705, v0: 0.659, v1: 1 }] } });
  const hull = spec.hull;
  hull.push(...stringer(st, 0.714, 2.667, Math.PI / 2, { sq, n: 16, w: 0.039 }), ...ring(st, 1.856, { sq, a0: -0.828, a1: Math.PI + 0.828, w: 0.041 }),
    ...ring(st, 0.732, { sq, a0: -0.706, a1: Math.PI + 0.706, w: 0.055 }), box(3.062, 0.102, 0.178, 0, 0.995, 0.399, DARK),
    ...mirror([...stringer(st, 1.876, 2.668, -0.148, { sq, w: 0.036, n: 8 }), bar(0.693, 0.872, 0.782, 0.67, 2.033, 0.406, 0.047, DARK),
      box(0.14, 0.14, 0.7, 1.05, 0.95, 0.75, DARK),
      ...[0, 1, 2, 3, 4, 5].map((k) => {
        const ang = k / 6 * Math.PI * 2;
        return tubeZ(0.014, 0.014, 0.9, 1.5, 1.05 + Math.cos(ang) * 0.045, 0.95 + Math.sin(ang) * 0.045, 5, STEEL);
      }),
      box(0.12, 0.2, 0.2, 1.05, 1.06, 0.3, 0x4a5530), ...b8(1.45, 0.9, 0.35, 0.17, 1.2),
      wing({ x0: 0.035, x1: 0.994, le0: -5.665, c0: 0.599, le1: -5.771, c1: 0.486, y0: 2.898, y1: 2.898, t0: 0.116, t1: 0.091 }),
      side([[-5.777, 2.694], [-5.733, 3.036], [-6.242, 3.036], [-6.283, 2.711]], 0.044, PAINT, 0.974),
      tubeZ(0.105, 0.135, -1.643, -1.059, 0.245, 2.178, 14, DARK), ...roundel(0.181, 1.953, -2.951, 0.081)]),
    ...skid(0.971, -0.946, 2.026, 1.103, -0.484, 0.616, 0.047),
    fuselage([[0.926, 0.184, 2.203, 2.356], [0.467, 0.499, 2.153, 2.546], [-1.446, 0.423, 2.119, 2.54], [-1.666, 0.268, 2.006, 2.336]], PAINT, 0, 18, 3.18),
    side([[-5.506, 1.909], [-5.883, 2.982], [-6.286, 2.982], [-5.958, 1.906], [-5.984, 1.042], [-5.694, 1.144]], 0.103, PAINT),
    bar(0, 1.229, -5.734, 0, 0.988, -6.222, 0.019, STEEL), ...navLights(1.479, 1.027, 0.431));
  const rotors = rotorHeads(hull, [0.042, 2.862, 5, 4.628, 0.176, 32, 2.496], [0.24, 1.924, -5.871, 2, 0.851, 0.139]);
  return { lamps: [0, 0.674, 1.61], scheme: SOF_BLACK, glass: spec.glass, hull: smooth(hull), cabin: spec.cabin, rotors };
}

/**
 * PAN-10 Colt (A-10): straight low wing with gear pods, engines on pylons over the rear fuselage, twin fins at the
 * tailplane tips, bubble canopy over the titanium bathtub, the seven-barrel gun's muzzle in the nose, eleven
 * pylons with rocket pods and bombs.
 */
function pan10Model(def) {
  const sq = 2.78;
  const st = [[6.174, 0.124, 1.247, 1.523], [5.916, 0.306, 1.125, 1.736], [5.157, 0.467, 1.042, 2.005], [4.758, 0.504, 1.012, 2.116],
    [3.73, 0.582, 0.987, 2.23], [2.191, 0.602, 0.984, 2.34], [1.252, 0.601, 0.971, 2.297], [-1.19, 0.57, 1.012, 2.231], [-2.877, 0.487, 1.119, 2.129],
    [-4.652, 0.298, 1.218, 2.028], [-6.276, 0.164, 1.403, 1.88], [-6.509, 0.048, 1.567, 1.734]];
  const spec = jetCockpit(def, st,
    { z0: 2.191, z1: 4.758, floor: 1.35, sill: 2.076, panelZ: 4.312, sq,
      canopy: [[4.758, 2.126], [4.165, 2.611], [3.844, 2.761], [3.456, 2.806], [3.067, 2.768], [2.191, 2.35]], bows: [4.041], mirrorZ: 3.898 });
  const o = { x0: 0.479, x1: 2.469, le0: 1.412, c0: 2.837, le1: 1.391, c1: 2.801, y0: 1.331, y1: 1.331, t0: 0.145, t1: 0.115 };
  const o2 = { x0: 2.469, x1: 7.433, le0: 1.391, c0: 2.801, le1: 0.857, c1: 1.797, y0: 1.331, y1: 1.721, t0: 0.115, t1: 0.083 };
  const o3 = { x0: 0.128, x1: 2.52, le0: -4.516, c0: 1.711, le1: -4.576, c1: 1.544, y0: 1.676, y1: 1.676, t0: 0.079, t1: 0.071 };
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const ang = i / 7 * Math.PI * 2;
    parts.push(tubeZ(0.022, 0.022, 5.6, 6.38, Math.cos(ang) * 0.09, 1.242 + Math.sin(ang) * 0.09, 6, STEEL));
  }
  return { scheme: HOG, glass: spec.glass, cabin: spec.cabin, gear: gearLegs(def, 1.145, 1.107), lamps: [0, 1.05, 5.24],
    hull: smooth([fuselage(cutFuselage(st, 2.191, 4.758, 1.35), PAINT, 0, 28, sq), ...spec.hull, ...parts, tubeZ(0.15, 0.126, 5.591, 6.28, 0, 1.242, 16, DARK),
      ...mirror([fuselage([[-1.242, 0.594, 2.043, 3.231], [-1.504, 0.664, 1.974, 3.3], [-2.045, 0.683, 1.953, 3.321], [-3.328, 0.627, 2.014, 3.259],
            [-3.729, 0.541, 2.094, 3.176], [-3.964, 0.436, 2.201, 3.073]],
          PAINT, 1.232, 32, 2),
        tubeZ(0.556, 0.571, -1.287, -1.213, 1.232, 2.637, 32, STEEL), tubeZ(0.512, 0.512, -1.241, -1.198, 1.232, 2.637, 32, DARK),
        ...Array.from({ length: 22 }, (_, i) => place(box(0.024, 0.373, 0.039, 0, 0.31, 0, 0x555b5f), 1.232, 2.637, -1.187, 0, 0, i * Math.PI / 11)),
        cone(0.143, 0.241, 16, 1.232, 2.637, -1.076, STEEL, Math.PI / 2), ...nozzle(1.232, 2.637, -3.932, 0.422, 0.204),
        wing({ x0: 0.241, x1: 1.265, le0: -1.414, c0: 2.219, le1: -1.862, c1: 1.58, y0: 1.896, y1: 2.446, t0: 0.182, t1: 0.156 }), wing(o), wing(o2),
        wingLine(o, 0.729), wingLine(o2, 0.718, 0.017, 0.51), wingLine(o2, 0.718, 0.524, 0.958), wingLine(o2, 0.122, 0.028, 0.963, 0x626970),
        fuselage([[2.32, 0.026, 1.102, 1.204], [2.15, 0.208, 0.921, 1.389], [1.83, 0.302, 0.843, 1.441], [0.115, 0.301, 0.824, 1.431],
            [-1.096, 0.184, 0.974, 1.346], [-1.74, 0.021, 1.161, 1.205]],
          PAINT, 2.19, 20),
        ...[0.861, 1.344, 3.159, 4.061, 4.954].map((x) => box(0.081, 0.249, 1.001, x, 1.143 + Math.max(0, x - 2.469) * 0.078, 0.137, STEEL)),
        ...bomb(0.861, 0.931, 0.154, 0.136, 1.425), ...bomb(1.344, 0.931, 0.154, 0.136, 1.425), ...b8(3.159, 0.986, 0.123, 0.181, 1.51),
        ...b8(4.061, 1.054, 0.123, 0.181, 1.51), ...bomb(4.954, 1.124, 0.123, 0.15, 1.481), wing(o3), wingLine(o3, 0.704, 0.034, 0.981),
        fin({ x: 2.478, y0: 1.299, y1: 3.713, le0: -4.464, c0: 1.628, le1: -4.872, c1: 0.932, t0: 0.11, t1: 0.084 }), ...roundel(0.469, 1.648, -3.008, 0.18)]),
      ...navLights(7.421, 1.724, 0.516), ...pitot(0.566, 1.927, 1.706, 7.029), ...antenna(0, 2.194, 0.683, 0.199), ...antenna(0, 1.139, -1.512, -0.236),
      box(0.274, 0.045, 0.452, 0, 1.94, 5.326, STEEL, 0.317)]) };
}

/**
 * FP-35 Tempest II (F-35): chined nose, frameless bubble canopy and the dorsal hump, intakes beside the cockpit,
 * trapezoid wing, canted twin fins, all-moving tails, single round nozzle, gun bump and the closed bay doors.
 */
function fp35Model(def) {
  const sq = 3.24;
  const st = [[6.092, 0.037, 1.946, 2.008], [5.664, 0.261, 1.749, 2.23], [4.735, 0.489, 1.551, 2.467], [4.501, 0.54, 1.507, 2.536], [3.48, 0.647, 1.401, 2.636],
    [2.11, 0.842, 1.339, 2.785], [1.802, 1.041, 1.286, 2.748], [0.596, 1.337, 1.209, 2.683], [-1.346, 1.39, 1.214, 2.599], [-3.494, 1.204, 1.316, 2.526],
    [-4.63, 0.934, 1.407, 2.418], [-5.316, 0.564, 1.433, 2.477]];
  const spec = jetCockpit(def, st,
    { z0: 2.11, z1: 4.501, floor: 1.85, sill: 2.482, panelZ: 4.117, sq,
      canopy: [[4.501, 2.544], [4.198, 2.894], [3.855, 3.114], [3.441, 3.271], [3.095, 3.324], [2.806, 3.253], [2.11, 2.787]], bows: [4.088], bowW: 0.027,
      mirrorZ: 3.905 });
  const o = { x0: 0.99, x1: 4.316, le0: 1.052, c0: 4.029, le1: -1.831, c1: 1.289, y0: 1.953, y1: 1.936, t0: 0.074, t1: 0.054 };
  const o2 = { x0: 0.641, x1: 2.938, le0: -3.122, c0: 3.431, le1: -5.133, c1: 0.769, y0: 1.952, y1: 1.969, t0: 0.057, t1: 0.041 };
  return { scheme: LO_GREY, glass: spec.glass, cabin: spec.cabin, gear: gearLegs(def, 1.546, 1.344), lamps: [0, 1.53, 4.626],
    hull: smooth([fuselage(cutFuselage(st, 2.11, 4.501, 1.85), PAINT, 0, 28, sq), ...spec.hull,
      fuselage([[2.113, 0.446, 2.486, 2.792], [1.211, 0.671, 2.435, 2.967], [-0.392, 0.638, 2.41, 2.754], [-3.458, 0.133, 2.396, 2.539]], PAINT, 0, 22, 2.817),
      ...mirror([fuselage([[2.517, 0.346, 1.545, 2.366], [2.048, 0.413, 1.416, 2.479], [0.496, 0.423, 1.372, 2.477], [-2.896, 0.381, 1.423, 2.406],
            [-4.76, 0.224, 1.739, 2.206], [-5.49, 0.041, 1.887, 2.051]],
          PAINT, 0.969, 12, 3.912),
        fuselage([[2.606, 0.266, 1.646, 2.271], [2.51, 0.317, 1.611, 2.328]], DARK, 0.994, 10, 3.634),
        sphere(0.233, 0.763, 1.971, 2.579, PAINT, 1, 1.46, 1.213, 14, 10),
        wing({ x0: 0.435, x1: 1.353, le0: 4.128, c0: 3.642, le1: 2.19, c1: 1.72, y0: 2.01, y1: 2.08, t0: 0.062, t1: 0.064 }), wing(o),
        wingLine(o, 0.728, 0.064, 0.95, 0x454b55), wingLine(o, 0.123, 0.082, 0.961, 0x535a61), wing(o2), wingLine(o2, 0.748, 0.041, 0.887, 0x50535d),
        fin({ x: 0.937, y0: 2.191, y1: 4.154, le0: -3.016, c0: 2.704, le1: -4.958, c1: 1.012, t0: 0.081, t1: 0.057, cant: -0.382 }),
        ...[0.49, 0.914].map((x) => box(0.028, 0.042, 2.882, x, 1.239, -0.465, 0x565e63)), ...roundel(3.061, 2.014, -1.649, 0.183, true)]),
      ...nozzle(0, 1.956, -5.29, 0.555, 0.493), ...navLights(4.288, 1.941, -2.227)]) };
}

/**
 * FP-22 Tyrant (F-22): long chined nose, frameless canopy, caret intakes, diamond wing, widely canted twin fins,
 * large tails, two-dimensional vectoring nozzles, side bays.
 */
function fp22Model(def) {
  const sq = 2.55;
  const st = [[8.65, 0.025, 2.2, 2.23], [8.08, 0.38, 2.01, 2.45], [7.11, 0.685, 1.83, 2.74], [6.47, 0.763, 1.74, 2.83], [5.2, 0.865, 1.59, 2.93],
    [4.04, 0.94, 1.48, 3.06], [2.7, 1.32, 1.39, 3.12], [1, 1.49, 1.36, 3.01], [-2.7, 1.54, 1.46, 2.9], [-5.35, 1.39, 1.62, 2.76], [-6.93, 1.17, 1.82, 2.54],
    [-7.97, 0.22, 2.11, 2.3]];
  const spec = jetCockpit(def, st,
    { z0: 4.04, z1: 6.96, floor: 2.01, sill: 2.69, panelZ: 6.37, sq,
      canopy: [[7.03, 2.74], [6.61, 3.09], [6.12, 3.46], [5.58, 3.64], [5.03, 3.67], [4.49, 3.51], [4.02, 3.04]], bows: [6.61], bowW: 0.027, mirrorZ: 6.48 });
  const o = { x0: 1.61, x1: 6.55, le0: 1.97, c0: 7.79, le1: -2.99, c1: 1.15, y0: 2.32, y1: 2.19, t0: 0.065, t1: 0.084 };
  const o2 = { x0: 1.06, x1: 2.72, le0: -5.09, c0: 2.22, le1: -6.21, c1: 2.65, y0: 2.23, y1: 2.165, t0: 0.082, t1: 0.05 };
  const o3 = { x0: 2.72, x1: 4.28, le0: -6.21, c0: 2.65, le1: -7.26, c1: 1.17, y0: 2.165, y1: 2.13, t0: 0.05, t1: 0.062 };
  const parts = [fuselage(cutFuselage(st, 4.04, 6.96, 2.01), PAINT, 0, 24, sq), ...spec.hull,
    fuselage([[4.15, 0.56, 2.77, 3.09], [3.52, 0.65, 2.7, 3.21], [0.25, 0.55, 2.69, 3.06], [-4, 0.25, 2.68, 2.85]], PAINT, 0, 14),
    ...mirror([wing({ x0: 0.51, x1: 1.96, le0: 7.28, c0: 9.21, le1: 3.29, c1: 6.35, y0: 2.31, y1: 2.32, t0: 0.025, t1: 0.047 }),
      fuselage([[4.19, 0.17, 2.18, 2.46], [3.58, 0.61, 1.62, 2.56], [3.09, 0.77, 1.36, 2.7], [0.9, 0.84, 1.34, 2.78], [-2.65, 0.8, 1.44, 2.82],
          [-5.53, 0.65, 1.64, 2.71], [-6.6, 0.5, 1.79, 2.58]],
        PAINT, 1.18, 8, 4),
      place(box(0.96, 0.75, 0.081, 0, 0, 0, DARK), 1.31, 1.962, 3.751, 0, 0.46, 0.45), wing(o), wingLine(o, 0.13, 0.12, 0.994, 0xa5aaae),
      wingLine(o, 0.785, 0.13, 0.65), wingLine(o, 0.785, 0.66, 0.986), wing(o2), wing(o3), wingLine(o3, 0.82, 0.09, 0.98),
      fin({ x: 1.48, y0: 2.34, y1: 5.33, le0: -3.44, c0: 3.86, le1: -4.83, c1: 1.43, t0: 0.066, t1: 0.07, cant: -0.456 }),
      fuselage([[-5.98, 0.681, 1.71, 2.69], [-6.89, 0.63, 1.78, 2.59], [-7.59, 0.56, 1.93, 2.46]], 0x43474b, 0.737, 12, 5),
      box(1.07, 0.41, 0.14, 0.737, 2.185, -7.61, 0x16191b),
      ...[-1, 1].flatMap((s) => Array.from({ length: 6 }, (_, j) => box(0.178, 0.071, 1.06, 0.267 + 0.188 * j, 2.186 + s * 0.314, -7.17, 0x676766, -s * 0.152))),
      ...roundel(4.28, 2.376, -1.89, 0.316, true)]),
    ...navLights(6.545, 2.19, -3.24), ...antenna(0, 1.4, -1, -0.185)];
  return { scheme: RAPTOR, glass: spec.glass, cabin: spec.cabin, hull: smooth(parts), gear: gearLegs(def, 1.773, 1.514) };
}

/**
 * FP-16 Combat Hawk (F-16): chin intake under the cockpit, frameless bubble canopy, blended strakes and cropped
 * delta, single fin with the chute housing, ventral fins, tip Sidewinders, AMRAAMs and wing tanks.
 */
function fp16Model(def) {
  const sq = 2.258;
  const st = [[6.535, 0.032, 1.768, 1.827], [5.987, 0.239, 1.618, 2.067], [5.399, 0.395, 1.557, 2.208], [4.661, 0.476, 1.532, 2.375],
    [3.61, 0.523, 1.459, 2.462], [2.099, 0.613, 1.398, 2.536], [0.811, 0.669, 1.314, 2.428], [-1.339, 0.686, 1.289, 2.352], [-3.427, 0.61, 1.313, 2.273],
    [-4.679, 0.581, 1.312, 2.315], [-5.522, 0.529, 1.323, 2.318]];
  const spec = jetCockpit(def, st,
    { z0: 2.099, z1: 4.661, floor: 1.75, sill: 2.284, panelZ: 4.239, sq,
      canopy: [[4.661, 2.383], [4.309, 2.774], [3.908, 3.053], [3.568, 3.167], [3.211, 3.217], [2.893, 3.181], [2.502, 3.054], [2.099, 2.743]],
      bows: [4.395, 2.859], bowW: 0.034, mirrorZ: 4.222 });
  const o = { x0: 0.841, x1: 4.268, le0: 0.783, c0: 3.465, le1: -1.748, c1: 0.938, y0: 1.854, y1: 1.853, t0: 0.069, t1: 0.051 };
  const o2 = { x0: 0.463, x1: 2.451, le0: -3.316, c0: 2.776, le1: -4.935, c1: 0.837, y0: 1.773, y1: 1.542, t0: 0.057, t1: 0.041 };
  return { scheme: VIPER, glass: spec.glass, cabin: spec.cabin, gear: gearLegs(def, 1.172, 1.921), lamps: [0, 1.527, 4.885],
    hull: smooth([fuselage(cutFuselage(st, 2.099, 4.661, 1.75), PAINT, 0, 28, sq), ...spec.hull,
      fuselage([[2.974, 0.542, 0.892, 1.534], [2.712, 0.611, 0.857, 1.638], [1.119, 0.614, 0.887, 1.649], [-0.84, 0.52, 1.067, 1.575],
          [-2.127, 0.26, 1.252, 1.485]],
        PAINT, 0, 26, 2.588),
      fuselage([[3.009, 0.466, 0.951, 1.433], [2.952, 0.49, 0.929, 1.467]], DARK, 0, 24, 2.583), box(0.942, 0.068, 0.179, 0, 1.486, 2.994, STEEL),
      fuselage([[2.104, 0.349, 2.291, 2.752], [1.255, 0.41, 2.253, 2.618], [-2.583, 0.287, 2.183, 2.389], [-4.13, 0.172, 2.173, 2.291]], PAINT, 0, 18),
      ...mirror([fuselage([[3.961, 0.038, 1.911, 2.084], [2.61, 0.263, 1.764, 2.245], [1.05, 0.476, 1.588, 2.349], [-0.284, 0.504, 1.564, 2.282],
            [-3.181, 0.369, 1.612, 2.157], [-4.561, 0.101, 1.715, 2.043]],
          PAINT, 0.602, 20, 2.847),
        wing({ x0: 0.399, x1: 1.188, le0: 4.493, c0: 4.669, le1: 1.057, c1: 1.439, y0: 1.949, y1: 1.893, t0: 0.042, t1: 0.053 }), wing(o),
        wingLine(o, 0.729, 0.058, 0.918), wingLine(o, 0.132, 0.066, 0.982, 0x656d73), box(0.087, 0.092, 2.452, 4.264, 1.836, -1.553, STEEL),
        ...aam(4.301, 1.819, -1.51, 3.121, 0.072, MISSILE), box(0.077, 0.303, 0.828, 3.547, 1.671, -1.755, STEEL),
        ...aam(3.547, 1.485, -1.536, 2.718, 0.081, 0xc8ccc8),
        ...[2.419, 2.965].flatMap((x) => [box(0.083, 0.342, 1.171, x, 1.668, -1.334, STEEL),
          fuselage([[0.677, 0.012, 1.32, 1.37], [0.313, 0.162, 1.187, 1.511], [-2.112, 0.168, 1.181, 1.517], [-2.753, 0.038, 1.311, 1.387]], PAINT, x, 18, 2)]),
        wing(o2), wingLine(o2, 0.76, 0.047, 0.937), side([[-3.081, 1.531], [-3.516, 0.929], [-4.181, 1.036], [-4.307, 1.632]], 0.053, PAINT, 0.433)]),
      fin({ x: 0, y0: 2.196, y1: 4.557, le0: -2.698, c0: 3.001, le1: -5.105, c1: 1.012, t0: 0.109, t1: 0.065 }),
      tubeZ(0.143, 0.197, -6.074, -4.113, 0, 2.367, 16, PAINT), ...nozzle(0, 1.82, -5.491, 0.511, 0.734), ...pitot(6.487, 6.976, 1.785),
      ...navLights(4.221, 1.86, -1.789), ...antenna(0, 2.347, -1.829, 0.18)]) };
}

/**
 * PAN-1K Sky Incursor II (AT-802U Sky Warden): long turboprop nose and five-blade propeller, framed cockpit high
 * over the low wing, sensor turret under the belly, taildragger gear on spring legs, gun pods, laser-guided rocket
 * pods and bombs under the long wing.
 */
function pan1kModel(def) {
  const sq = 3.35;
  const st = [[4.74, 0.23, 1.829, 2.339], [4.35, 0.374, 1.689, 2.499], [3.32, 0.484, 1.524, 2.608], [2.11, 0.58, 1.42, 2.674], [1.865, 0.598, 1.406, 2.732],
    [1.425, 0.6, 1.41, 3.462], [1.18, 0.601, 1.419, 3.54], [-0.461, 0.569, 1.46, 3.529], [-0.86, 0.532, 1.508, 2.836], [-1.174, 0.501, 1.552, 2.645],
    [-2.8, 0.328, 1.833, 2.52], [-4.67, 0.143, 2.051, 2.433], [-4.98, 0.051, 2.12, 2.37]];
  const spec = heliBody(def, st,
    { sq, nv: 30,
      deck: { z0: -0.89, z1: 1.92, floor: 1.69, sill: 2.46, panelZ: 1.39, roof: 3.42, stick: true,
        holes: [...[[-0.439, 0.36], [0.456, 1.34]].flatMap(([z0, z1]) => [0.135, 0.687].map((v0) => ({ z0, z1, v0, v1: v0 + 0.178, glass: true }))),
          ...[0.157, 0.514].map((v0) => ({ z0: 1.41, z1: 1.838, v0, v1: v0 + 0.329, glass: true }))] } });
  const o = { x0: 0.34, x1: 7.83, le0: 1.77, c0: 1.963, le1: 1.485, c1: 1.545, y0: 1.552, y1: 1.91, t0: 0.143, t1: 0.105 };
  const o2 = { x0: 0.095, x1: 2.345, le0: -3.781, c0: 1.21, le1: -4.084, c1: 0.841, y0: 2.271, y1: 2.295, t0: 0.094, t1: 0.085 };
  spec.hull.push(...mirror([wing(o), wingLine(o, 0.745, 0.041, 0.564), wingLine(o, 0.745, 0.58, 0.991), wingLine(o, 0.12, 0.07, 0.98, 0x59616c), wing(o2),
      wingLine(o2, 0.72, 0.08, 0.96), bar(0.113, 2.08, -4.514, 1.51, 2.29, -4.393, 0.021, STEEL),
      ...[2.2, 3.1, 3.9, 4.7].map((x) => box(0.075, 0.303, 0.67, x, 1.389 + 0.045 * x, 0.6, DARK)), tubeZ(0.16, 0.16, -0.3, 1, 2.2, 1.3, 12, 0x4f5552),
      tubeZ(0.03, 0.03, 1, 1.45, 2.2, 1.3, 6, STEEL), ...b8(3.1, 1.33, 0.45, 0.15, 1.3), ...b8(3.9, 1.38, 0.45, 0.15, 1.3), ...bomb(4.7, 1.35, 0.5, 0.15, 1.4),
      bar(0.49, 1.59, 1.231, 1.423, 0.406, 1.55, 0.094, 0x505a64), bar(1.31, 0.4, 1.55, 1.54, 0.4, 1.55, 0.1, STEEL),
      tubeX(0.4, 0.258, 1.45, 0.4, 1.55, 24, RUBBER), tubeX(0.173, 0.269, 1.45, 0.4, 1.55, 18, STEEL), tubeX(0.084, 0.286, 1.45, 0.4, 1.55, 12, DARK),
      bar(0.348, 2.11, 4.256, 0.543, 2.114, 3.9, 0.102, 0x544e49), tubeZ(0.082, 0.091, 3.801, 3.933, 0.545, 2.114, 12, DARK),
      box(0.049, 0.042, 0.209, 0.586, 2.556, 0.85, 0x932d2b), box(0.042, 0.058, 0.17, 0.578, 2.47, -0.18, DARK), ...roundel(0.369, 2.209, -2.445, 0.194),
      ...roundel(6.12, 1.934, 1.005, 0.275, true), ...[2.147, 2.301].map((y) => box(0.035, 0.104, 0.443, 0.435, y, -1.854, DARK, 0, -0.104)),
      bar(0.088, 2.09, -4.075, 0.076, 1.534, -4.515, 0.039, STEEL)]),
    tubeX(0.18, 0.106, 0, 1.531, -4.515, 16, RUBBER), tubeX(0.079, 0.17, 0, 1.531, -4.515, 10, STEEL), bar(0, 2.07, -4.759, 0, 1.586, -4.486, 0.032, DARK),
    fin({ x: 0, y0: 2.309, y1: 4.14, le0: -3.589, c0: 1.391, le1: -4.024, c1: 0.961, t0: 0.124, t1: 0.072 }), ...ring(st, 3.26, { sq, w: 0.022, d: 0.023 }),
    ...ring(st, 2.16, { sq, w: 0.026, d: 0.029 }), cyl(0.106, 0.116, 0.317, 10, 0, 1.352, 0.3, STEEL), sphere(0.209, 0, 1.185, 0.3, 0x586269),
    sphere(0.096, 0, 1.167, 0.469, LENS), box(0.28, 0.115, 0.265, 0, 1.704, 4.339, DARK), ...navLights(7.83, 1.91, 1.414), ...antenna(0, 3.5, -0.31));
  const geos = propeller(5, 1.381, 0.246);
  for (const g of geos.slice(0, 2)) g.scale(0.67, 0.67, 0.724);
  geos.push(cyl(0.366, 0.366, 0.097, 16, 0, 0, 0, DARK, Math.PI / 2));
  for (const g of geos.slice(2)) g.scale(0.99, 0.99, 0.47);
  spec.hull.push(tubeZ(0.206, 0.198, 4.654, 4.883, 0, 2.09, 16, STEEL));
  return { scheme: WARDEN, glass: spec.glass, hull: smooth(spec.hull), cabin: spec.cabin, gear: [],
    rotors: [{ pos: [0, 2.09, 4.849], axis: 'z', dir: 1, rate: 40, geos }] };
}

/**
 * PAN-27J (C-27J Spartan): the Il-212's hold (floor, ramp, colliders), with a rounded nose and many-paned flight
 * deck, a high wing with two turboprop nacelles and six-blade propellers, a tall fin with a dorsal fillet, a low-
 * set tailplane, gear sponsons.
 */
function pan27jModel(def) {
  const { hinge, floor, length } = def.rampDeck, doorSeats = def.seats.map((seat, i) => i).slice(2);
  const spec = heliBody(def,
    [[12.61, 0.057, 2.394, 2.512], [12.41, 0.588, 1.999, 2.975], [11.864, 1.082, 1.682, 3.389], [11.388, 1.294, 1.45, 3.61], [10.578, 1.592, 1.201, 4.302],
      [9.824, 1.771, 1.066, 4.534], [8.326, 1.851, 1.044, 4.606], [5, 1.86, 1.044, 4.627], [hinge, 1.86, 1.044, 4.627], [-5.3, 1.812, 1.534, 4.635],
      [-7.2, 1.592, 2.262, 4.642], [-9.454, 1.199, 3.179, 4.664], [-11.6, 0.684, 4.029, 4.68], [-12.52, 0.076, 4.456, 4.641]],
    { sq: 2.28, segs: 36, nv: 36, roundBelly: true,
      deck: { z0: 9.4, z1: 12.61, floor: 2.47, sill: 3.134, panelZ: 10.69, roof: 4.223, stick: true, roundChin: true,
        holes: [...[0.203, 0.51].map((v0) => ({ z0: 10.629, z1: 11.385, v0, v1: v0 + 0.287, glass: true })),
          ...[0.151, 0.7].flatMap((v0) => [9.66, 10.141].map((z0) => ({ z0, z1: z0 + 0.394, v0, v1: v0 + 0.149, glass: true }))),
          ...[0.054, 0.868].map((v0) => ({ z0: 10.482, z1: 11.327, v0, v1: v0 + 0.078, glass: true }))] },
      bay: { z0: -7.2, z1: 9.4, floor, openBottom: 0.1, openRear: true, roof: 4.15, floorZ0: hinge, rampCut: true, wins: [6.315, 3.785, -0.12],
        winV: [0.159, 0.209], winHalf: 0.122, doorTop: 0.232, slideDir: 1, door: [-3.28, -2.32], doorSeats, bareSkin: true } });
  const o = { x0: 1.12, x1: 5.83, le0: 3.773, c0: 4.052, le1: 3.732, c1: 4.011, y0: 4.645, y1: 4.637, t0: 0.157, t1: 0.132 };
  const o2 = { x0: 5.83, x1: 15.45, le0: 3.732, c0: 4.011, le1: 2.975, c1: 2.211, y0: 4.637, y1: 4.934, t0: 0.132, t1: 0.115 };
  const o3 = { x0: 0.297, x1: 6.55, le0: -8.077, c0: 3.283, le1: -9.997, c1: 1.236, y0: 4.421, y1: 4.541, t0: 0.116, t1: 0.1 };
  const x = 5.095;
  spec.hull.push(fuselage([[4.351, 0.451, 4.297, 4.57], [3.484, 1.342, 4.066, 5.083], [0.073, 1.413, 4.138, 5.112], [-1.538, 0.397, 4.241, 4.603]], PAINT, 0,
      24, 2.644),
    ...mirror([wing(o), wing(o2), wingLine(o, 0.771), wingLine(o2, 0.772, 0.017, 0.585), wingLine(o2, 0.772, 0.594, 0.984),
      wingLine(o2, 0.14, 0.025, 0.985, 0x535c62),
      fuselage([[6.011, 0.328, 3.71, 4.432], [5.526, 0.54, 3.367, 4.616], [4.107, 0.649, 3.248, 4.728], [2.34, 0.616, 3.392, 4.896],
          [0.151, 0.449, 3.756, 4.75], [-1.461, 0.067, 4.318, 4.556]],
        PAINT, x, 24, 2.432),
      tubeZ(0.228, 0.265, 5.266, 5.616, x, 3.654, 16, DARK), tubeZ(0.161, 0.221, 0.253, 1.137, 5.526, 4.06, 12, 0x363b3d), wing(o3),
      wingLine(o3, 0.726, 0.02, 0.97), ...roundel(12.721, 5.01, 1.582, 0.512, true),
      fuselage([[4.991, 0.066, 1.256, 1.525], [4.22, 0.376, 1.008, 1.871], [3.42, 0.59, 0.895, 2.017], [-0.895, 0.682, 0.892, 1.981],
          [-2.651, 0.432, 0.932, 1.812], [-3.442, 0.055, 1.131, 1.44]],
        PAINT, 1.616, 22, 2.43),
      tubeX(0.161, 0.086, 1.838, 2.91, 6.318, 14, GLASS), box(0.067, 0.164, 1.31, 1.849, 3.13, 7.456, TEAM)]),
    ...navLights(15.446, 4.93, 2.734), fin({ x: 0, y0: 4.4, y1: 10.633, le0: -7.186, c0: 5.312, le1: -10.693, c1: 1.821, t0: 0.141, t1: 0.122 }),
    fin({ x: 0, y0: 4.456, y1: 5.816, le0: -2.23, c0: 7.046, le1: -8.024, c1: 1.721, t0: 0.095, t1: 0.183 }), ...antenna(0, 4.59, 6.413),
    ...antenna(0, 4.57, -1.643));
  const gear = gearLegs(def, 1.255, 1.21);
  for (const s of [-1, 1]) {
    gear.push(box(0.134, 0.171, 1.577, s * 1.9, 0.45, -0.053, DARK), tubeX(0.45, 0.226, s * 1.9, 0.45, 0.624, 18, RUBBER),
      tubeX(0.248, 0.262, s * 1.9, 0.45, 0.624, 16, STEEL), tubeX(0.12, 0.285, s * 1.9, 0.45, 0.624, 10, DARK));
  }
  const open = 0.23;
  const parts = [box(2.7, 0.08, length, 0, 0, -length / 2, PAINT), box(2.52, 0.02, length - 0.1, 0, 0.05, -length / 2 + 0.03, CABIN2)];
  for (let i = 0; i < 8; i++) parts.push(box(2.43, 0.025, 0.06, 0, 0.07, -0.3 - i * 0.42, DARK));
  for (const s of [-1, 1]) parts.push(box(0.066, 0.168, length - 0.2, s * 1.283, 0.1, -length / 2, STEEL));
  for (const g of parts) g.rotateX(open);
  spec.cabin.doors.push({ x: 0, y: floor, z: hinge, axis: 'x', open: -(open + Math.asin(floor / length)), seats: doorSeats, geo: parts, glass: [] });
  return { scheme: SPARTAN, glass: spec.glass, hull: smooth(spec.hull), gear, cabin: spec.cabin,
    rotors: [-1, 1].map((s) => ({ pos: [s * x, 4.069, 6.121], axis: 'z', dir: s, rate: 30, geos: propeller(6, 2.337, 0.399) })) };
}

/** One landing skid with its upturned toe and two struts. */
function skid(x, z0, z1, za, zb, yBelly, r = 0.045) {
  const parts = [tubeZ(r, r, z0, z1, x, r, 12, STEEL), bar(x, r, z1, x, r + 0.062, z1 + 0.216, r, STEEL),
    bar(x, r + 0.062, z1 + 0.216, x, r + 0.213, z1 + 0.389, r, STEEL)];
  for (const z of [za, zb]) {
    parts.push(bar(x, r, z, 0.84 * x, yBelly * 0.61, z - 0.052, r, STEEL),
      bar(0.84 * x, yBelly * 0.61, z - 0.052, 0.295 * x, yBelly + 0.112, z - 0.16, r, STEEL), tubeX(r, x * 0.67, 0.287 * x, yBelly + 0.079, z - 0.15, 10, DARK));
  }
  return mirror(parts);
}

/** Tail wheel on its fork, braced to the tail boom. */
function tailWheel(z, yTop, r) {
  return [tubeX(r, 0.156, 0, r, z, 18, RUBBER), tubeX(r * 0.52, 0.173, 0, r, z, 12, STEEL),
    ...mirror([bar(0.094, r, z, 0.094, r + 0.346, z + 0.127, 0.036, STEEL)]), tubeX(0.062, 0.236, 0, r + 0.34, z + 0.127, 10, DARK),
    bar(0, r + 0.34, z + 0.127, 0, yTop, z + 0.724, 0.056, STEEL), bar(0, r + 0.34, z + 0.127, 0, yTop, z + 0.168, 0.043, DARK)];
}

export const PAMPALONA_AIR_MODELS = {
  pha64: pha64Model, phu72: phu72Model, pht53k: pht53kModel, phut60: phut60Model, pha1z: pha1zModel, pharec6: pharec6Model, pan10: pan10Model,
  fp35: fp35Model, fp22: fp22Model, fp16: fp16Model, pan1k: pan1kModel, pan27j: pan27jModel,
};
