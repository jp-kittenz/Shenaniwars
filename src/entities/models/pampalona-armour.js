import { mirror, cyl, PAINT2, PAINT, box, STEEL, tubeX, DARK, tubeZ, side, top, RUBBER, LENS, front, tessellatePaint, sphere } from './kit.js';
import { scope, grilles, cupola, gun, hmg, lamp, tracks, smokeBank } from './armour.js';
import { milWheel, bar, crows } from './pampalona.js';
import { roadWheel } from './pampalona-light.js';

/**
 * The Pampalona armour: main battle tank, breacher, infantry fighting vehicle, troop carriers and their variants.
 */

const TAIL_RED = 0x9e3327;
const SHADE = 0x474b46;
const LOUVRE = 0x252926;
const SIGHT_GLASS = 0x3c6067;
const SIDES = [-1, 1];
const WOODLAND = { base: [0x565758, 0xa1a29c, 0x737578, 0x4a4d4d], belly: 0x5b5d58, scale: 1.52, panels: true };
const DESERT = { base: [0xd4b17b], belly: 0xb59060, panels: true };
const MARINE_CAMO = { base: [0xb09462, 0x91af63, 0x718d55, 0x4c524f], scale: 1.3, belly: 0x475538, panels: true };

/** Pair of headlamps and the point their beams start from. */
function hullLamps(x, y, z) {
  return { lamps: [x, y, z + 0.08], parts: mirror(lamp(x, y, z)) };
}

/** Round crew hatch. */
function hatch(x, y, z, r) {
  return [cyl(r, r + 0.03, 0.06, 16, x, y + 0.02, z, PAINT2), cyl(r - 0.035, r - 0.035, 0.048, 16, x, y + 0.069, z, PAINT),
    box(0.22, 0.055, 0.047, x, y + 0.11, z - 0.06, STEEL), tubeX(0.042, 0.31, x, y + 0.065, z - r + 0.02, 10, SHADE)];
}

/** Whip aerial on its base. */
function aerial(x, y, z, len) {
  return [cyl(0.037, 0.064, 0.19, 9, x, y + 0.09, z, PAINT2), cyl(0.009, 0.017, len, 6, x, y + 0.15 + len / 2, z, DARK)];
}

/** Tracks without skirts; `front` for the front-drive PiM2 hull, else the PiM1 hull. */
function exposedTracks(front) {
  return tracks({ x: front ? 1.29 : 1.49, w: front ? 0.54 : 0.64,
    zs: front ? [-1.99, -1.24, -0.49, 0.49, 1.24, 1.99] : [-2.46, -1.75, -1.04, -0.33, 0.38, 1.09, 2.02], r: front ? 0.35 : 0.334, zRear: front ? -2.79 : -3.22,
    zFront: front ? 2.79 : 3.36, top: 1.04, sprY: 0.774, idlY: 0.748, rollers: [-1.6, 0, 1.6], hullY: 1.06, front, exposed: true });
}

/** Stowage rack round the back of the turret. */
function bustleRack(long) {
  const z = long ? -3.29 : -2.92, parts = [box(2.85, 0.063, -z - 1.55, 0, -0.092, (z - 1.55) / 2, PAINT2)];
  for (const y of [-0.055, 0.15, 0.355]) {
    parts.push(tubeX(0.025, 2.86, 0, y, z, 8, PAINT2));
    for (const s of SIDES) parts.push(tubeZ(0.024, 0.024, z, -0.33, s * 1.42, y, 10, PAINT2));
  }
  for (const x of [-1.42, -0.71, 0, 0.71, 1.42]) parts.push(box(0.046, 0.54, 0.05, x, 0.144, z, PAINT));
  return parts;
}

/** PiM1 hull shared by both tanks and the breacher. */
function abramsHull() {
  const headlamps = hullLamps(1.46, 1.263, 3.875);
  return { hull: [...headlamps.parts, side([[-3.87, 0.47], [-3.87, 1.27], [3.88, 1.27], [3.22, 0.47]], 2.38, PAINT2),
      side([[-3.93, 1.03], [-3.93, 1.58], [-3.74, 1.678], [-2.12, 1.678], [-1.15, 1.49], [1.32, 1.49], [3.72, 1.34], [3.94, 1.2], [3.78, 1.03]], 3.61, PAINT),
      cyl(1.41, 1.47, 0.086, 32, 0, 1.519, 0.15, SHADE), ...hatch(0, 1.419, 2.43, 0.32), ...scope(0, 1.53, 2.72), ...grilles(0, 1.692, -3.73, -2.27, 2.15),
      ...mirror([...exposedTracks(false), box(1.02, 0.49, 0.09, 0.551, 1.206, -3.955, DARK),
        ...Array.from({ length: 10 }, (_, i) => box(0.041, 0.47, 0.048, 0.104 + i * 0.101, 1.208, -4.011, SHADE)),
        box(0.81, 0.06, 1.5, 1.39, 1.679, -2.95, PAINT), box(0.14, 0.097, 0.08, 1.67, 1.44, -3.969, TAIL_RED), ...scope(0.25, 1.516, 2.65, 0.34),
        side([[-3.91, 1.095], [-3.91, 1.592], [-3.74, 1.651], [-2.11, 1.651], [-1.23, 1.47], [1.34, 1.47], [3.72, 1.32], [3.91, 1.18], [3.35, 0.707],
            [-2.81, 0.707], [-2.96, 1.095]],
          0.132, PAINT2, 1.826)])],
    lamps: headlamps.lamps };
}

/** PiM1150 engineer: PiM1 hull with the mine plough, a low superstructure and lane markers. */
export function breacherModel() {
  const { hull, lamps } = abramsHull();
  hull.push(top([[-0.462, 2.21], [-1.655, 1.113], [-1.655, -2.105], [1.655, -2.105], [1.655, 1.113], [0.462, 2.21]], 1.559, 0.654, PAINT, 0.897),
    box(2.737, 0.131, 2.389, 0, 2.228, -0.875, PAINT2), ...cupola(-0.491, 2.246, 0.351, 0.392), ...hatch(0.516, 2.215, 0.387, 0.32),
    cyl(0.361, 0.406, 0.21, 20, -0.5, 2.498, 0.35, PAINT), box(2.11, 0.327, 0.336, 0, 1.14, 3.976, PAINT2), tubeX(0.129, 2.475, 0, 0.882, 4.138, 16, SHADE),
    box(1.823, 0.214, 0.437, 0, 0.697, 4.593, PAINT),
    ...mirror([box(1.252, 0.553, 2.367, 0.691, 2.532, -0.971, PAINT), box(1.193, 0.081, 2.317, 0.691, 2.845, -0.971, PAINT2),
      box(1.146, 0.043, 2.213, 0.691, 2.893, -0.971, PAINT), box(0.887, 0.503, 0.191, 0.683, 2.359, -2.216, PAINT2),
      ...[-1.506, -0.336].map((z) => box(1.223, 0.069, 0.073, 0.69, 2.919, z, PAINT2)),
      ...[-1, 1].map((s) => bar(0.682 + s * 0.448, 2.932, -1.983, 0.681 + s * 0.131, 2.963, 0.137, 0.044, PAINT2)), ...aerial(1.163, 2.878, -1.963, 1.025),
      ...aerial(0.704, 2.864, -1.927, 0.73), tubeX(0.397, 0.193, 1.464, 2.153, -1.113, 24, RUBBER), tubeX(0.305, 0.215, 1.467, 2.153, -1.113, 20, PAINT),
      tubeX(0.106, 0.25, 1.476, 2.153, -1.113, 12, PAINT2), box(0.166, 0.387, 0.584, 1.579, 2.012, -0.157, SHADE),
      ...[1.912, 2.057, 2.168].map((y) => box(0.061, 0.032, 0.592, 1.67, y, -0.157, PAINT2)),
      ...[0.492, 1.087].map((z) => box(0.193, 0.511, 0.554, 1.551, 1.962, z, PAINT)),
      ...[0, 1, 2, 3].map((x) => box(0.388, 0.466, 0.198, 0.551 + x * 0.257, 1.959, 2.16 - x * 0.239, PAINT, 0.293, -0.749)),
      box(0.771, 0.698, 0.443, 0.737, 2.052, -3.258, PAINT), ...vaneStack(0.737),
      ...Array.from({ length: 6 }, (_, i) => box(0.093, 0.719, 0.989, 1.891, 1.077, -2.271 + i * 1.012, PAINT))]));
  for (const x of [-1.196, 0, 1.196]) {
    hull.push(side([[4.543, 0.748], [5.017, 1.351], [5.822, 1.666], [7.091, 1.021], [7.466, 0.154], [7.243, 0.141], [6.921, 0.812], [5.829, 1.369],
          [5.207, 1.137], [4.716, 0.627]],
        0.168, PAINT, x),
      side([[6.631, 0.076], [8.017, 0.076], [8.322, 0.253], [8.041, 0.167], [6.616, 0.163]], 0.248, PAINT2, x),
      tubeX(0.131, 0.257, x, 1.393, 5.742, 16, PAINT2), bar(x, 1.073, 4.041, x, 1.391, 5.742, 0.067, STEEL),
      bar(x, 0.915, 4.055, x, 0.584, 5.201, 0.106, PAINT2));
  }
  for (const s of SIDES) {
    hull.push(box(2.326, 0.61, 0.138, s * 1.251, 0.519, 5.51, PAINT, 0.276, s * 0.486),
      box(2.361, 0.098, 0.294, s * 1.241, 0.211, 5.628, PAINT2, 0.142, s * 0.486), bar(s * 0.253, 0.791, 6.052, s * 2.309, 0.791, 4.967, 0.054, PAINT2),
      bar(s * 0.369, 0.857, 4.076, s * 1.86, 0.519, 5.231, 0.092, PAINT), bar(s * 0.922, 0.638, 4.603, s * 1.233, 0.691, 5.416, 0.079, SHADE),
      top([[s * 2.181, 4.928], [s * 2.414, 4.885], [s * 2.87, 5.135], [s * 2.256, 5.106]], 0.194, 0.491, PAINT, 0.843));
    for (let j = 0; j < 10; j++) hull.push(box(0.069, 0.088, 0.595, s * (0.293 + j * 0.209), 0.156, 6.281 - j * 0.111, STEEL, 0.284, s * 0.486));
  }
  const mount = crows(1.35);
  remoteStationFeed(mount);
  return { hull, lamps, scheme: DESERT, mounts: { 0: mount } };
}

/** Rear exhaust vanes. */
function vaneStack(x) {
  return Array.from({ length: 5 }, (_, i) => box(0.045, 0.68, 0.471, x - 0.309 + i * 0.154, 2.055, -3.258, PAINT2));
}

/** PiM1A2 tank; `sep` for the SEPv3 with reactive tiles, data-link housing and the protection system. */
export function abramsModel(sep) {
  const { hull, lamps } = abramsHull();
  const parts = [cyl(1.36, 1.37, 0.106, 32, 0, -0.287, 0, PAINT2),
    top([[-0.39, 1.89], [-1.58, 1.17], [-1.58, -0.58], [-1.29, -1.46], [-1.21, -1.88], [1.21, -1.88], [1.29, -1.46], [1.58, -0.58], [1.58, 1.17], [0.39, 1.89]],
      -0.285, 0.675, PAINT, 0.787, [0, -0.016]),
    box(2.39, 0.46, 1.19, 0, 0.131, -1.955, PAINT), ...bustleRack(sep), ...cupola(-0.55, 0.481, -0.5, 0.382), ...hatch(0.57, 0.387, -0.46, 0.353),
    box(0.39, 0.228, 0.41, -0.672, 0.493, 0.545, PAINT), box(0.296, 0.118, 0.037, -0.672, 0.518, 0.755, LENS),
    ...mirror([box(1.11, 0.046, 0.82, 0.57, 0.395, -1.56, PAINT2), box(1.064, 0.042, 0.774, 0.57, 0.42, -1.56, PAINT), ...aerial(1.075, 0.348, -2.311, 0.55),
      ...smokeBank(1.4, 0.153, 0.916, 4, 0.47), ...[-0.38, -1.11, -1.85, -2.48].map((z) => box(0.045, 0.495, 0.047, 1.42, 0.139, z, PAINT2))])];
  for (const s of SIDES) {
    for (let j = 0; j < 6; j++) {
      const z = -2.28 + j * 1.013, h = 0.73 - Math.max(0, z - 1) * 0.068;
      hull.push(box(0.094, h, 0.997, s * 1.894, 0.71 + h / 2, z, PAINT), box(0.026, 0.077, 0.142, s * 1.944, 0.793, z - 0.347, PAINT2));
    }
    if (sep) {
      for (let j = 0; j < 17; j++) {
        for (const y of [0.766, 1.176]) {
          const z0 = -2.366 + 0.343 * j;
          hull.push(front([[s * 1.92, y - 0.199], [s * 2.029, y - 0.175], [s * 2.062, y + 0.15], [s * 1.92, y + 0.198]], z0 - 0.163, z0 + 0.163, PAINT));
        }
      }
      for (let j = 0; j < 7; j++) {
        const z = -1.125 + j * 0.338, x = s * (1.531 - Math.max(0, -z - 0.49) * 0.25);
        parts.push(box(0.283, 0.45, 0.327, x, -0.015, z, PAINT, 0, 0, s * 0.1), box(0.206, 0.18, 0.288, x - s * 0.085, 0.286, z, PAINT2));
      }
      for (const xc of [-0.55, 0.56]) {
        const x = xc + s * 0.32;
        parts.push(box(0.064, 0.56, 0.53, x, 0.663, -0.5, PAINT), box(0.072, 0.237, 0.351, x, 0.754, -0.5, SIGHT_GLASS),
          box(0.056, 0.067, 0.556, x, 0.936, -0.5, PAINT2));
      }
    }
  }
  if (sep) {
    parts.push(box(0.58, 0.4, 0.07, 0.56, 0.714, -0.251, PAINT), box(0.4, 0.206, 0.085, 0.56, 0.756, -0.242, SIGHT_GLASS),
      box(0.23, 0.13, 0.7, 0, 0.442, 1.53, PAINT2), tubeZ(0.039, 0.029, 1.82, 3.11, 0, 0.465, 10, STEEL));
  }
  hull.push(...mirror([box(0.873, 0.06, 0.769, 1.325, 1.415, 2.83, PAINT, 0.063), tubeX(0.054, 0.295, 1.347, 1.425, 3.157, 10, PAINT2),
    box(0.22, 0.081, 0.152, 1.447, 1.323, 3.778, SHADE), box(0.133, 0.068, 0.095, 0.837, 0.751, 3.506, STEEL),
    box(0.098, 0.049, 1.5, 1.719, 1.706, -2.94, PAINT2)]));
  parts.push(...mirror([box(0.4, 0.292, 0.837, 1.26, 0.119, -1.434, PAINT), box(0.417, 0.038, 0.847, 1.26, 0.264, -1.434, PAINT2),
    box(0.143, 0.121, 0.127, 1.068, 0.439, -1.478, PAINT), box(0.139, 0.063, 0.047, 1.068, 0.447, -1.411, LENS)]));
  const pitch = [box(0.625, 0.531, 0.667, 0, 0, 0.054, PAINT2), tubeZ(0.19, 0.148, 0.31, 0.716, 0, 0, 14, PAINT),
    ...gun(0.53, 4.77, 0.111, 0.087, { evac: 0.31, bands: [0.061, 0.265, 0.49, 0.946] })];
  const mount = sep ? crows(1.15) : hmg(0.61);
  if (sep) {
    remoteStationFeed(mount);
    parts.push(box(0.084, 0.43, 0.68, -0.9, 0.602, -0.53, PAINT2));
  } else {
    tessellatePaint(hull, 0.34);
    tessellatePaint(parts, 0.28);
  }
  return { lamps, scheme: sep ? DESERT : WOODLAND, hull, mounts: { 0: { yaw: parts, pitch }, 2: mount } };
}

/** A hollow troop compartment with benches and a ramp opening: the shell the carriers are built on. */
function troopHull(def, z0, y0, y1, hw, z1) {
  const h = y1 - y0 - 0.093, d = z1 - z0, z = z0 + d / 2;
  const hull = [box(hw * 2, 0.119, d, 0, y0 - 0.055, z, PAINT2), box(hw * 2, 0.104, d, 0, y1 - 0.052, z, PAINT), box(1.92, h, 0.089, 0, y0 + h / 2, z1, SHADE),
    ...mirror([box(hw - 0.9, h, d, (hw + 0.9) / 2, y0 + h / 2, z, PAINT), box(0.08, h, 0.099, 0.918, y0 + h / 2, z0, PAINT2),
      box(0.18, 0.082, 0.063, hw - 0.144, y0 + h - 0.148, z0 - 0.027, TAIL_RED), tubeZ(0.029, 0.029, z0 + 0.164, z1, 0.784, y1 - 0.177, 9, STEEL)])];
  for (const { role, pos: [x, ySeat, z2] } of def.seats) {
    if (role !== 'passenger') continue;
    const y = ySeat + def.ride;
    hull.push(box(0.427, 0.124, 0.616, x, y - 0.062, z2, SHADE), box(0.103, 0.545, 0.61, Math.sign(x) * 0.849, y + 0.17, z2, LOUVRE),
      box(0.31, y - y0 - 0.11, 0.43, x, (y + y0 - 0.11) / 2, z2, PAINT2));
  }
  const parts = [box(1.777, h, 0.112, 0, h / 2, 0, PAINT), box(0.794, h - 0.17, 0.042, 0.328, h / 2, -0.063, PAINT2),
    box(0.713, h - 0.245, 0.037, 0.328, h / 2, -0.094, PAINT), box(0.165, 0.046, 0.061, 0.141, h * 0.473, -0.132, STEEL),
    box(0.263, 0.124, 0.036, 0.33, h * 0.733, -0.124, LENS)];
  for (const s of SIDES) parts.push(tubeX(0.053, 0.31, s * 0.62, 0.058, 0, 10, STEEL), box(0.052, h - 0.16, 0.05, s * 0.794, h / 2, -0.059, PAINT2));
  for (let i = 1; i < 8; i++) parts.push(box(1.61, 0.023, 0.023, 0, i * h / 8, 0.061, SHADE));
  return { hull, cabin: { ownBay: true, seats: [] },
    doors: [{ x: 0, y: y0, z: z0 - 0.044, axis: 'x', open: -Math.PI / 2 - Math.asin((y0 - 0.07) / h), ramp: true, geo: parts }] };
}

/** Autocannon with its recoil sleeve. */
function cannon30(long) {
  const z1 = long ? 2.7 : 2.65;
  return [box(0.419, 0.354, 0.56, 0, 0, 0.066, PAINT2), tubeZ(0.127, 0.094, 0.285, 0.751, 0, 0, 12, PAINT), tubeZ(0.067, 0.036, 0.71, z1, 0, 0, 12, STEEL),
    tubeZ(0.055, 0.055, z1 - 0.219, z1, 0, 0, 10, DARK), tubeZ(0.029, 0.029, z1 - 0.02, z1 + 0.004, 0, 0, 10, 0x121415)];
}

/** PiM2A4E1: slab hull under reactive tiles, two-man turret with the missile box. */
export function bradleyModel(def) {
  const spec = troopHull(def, -3.29, 0.584, 2.049, 1.432, -0.39), headlamps = hullLamps(1.192, 1.528, 3.027), parts = spec.hull;
  parts.push(...headlamps.parts);
  parts.push(side([[-0.41, 0.465], [-0.41, 2.049], [1.805, 2.049], [3.286, 1.388], [3.272, 1.133], [2.717, 0.465]], 2.863, PAINT),
    ...grilles(-0.522, 2.066, 0.99, 1.821, 0.93), ...hatch(0.783, 2.052, 1.546, 0.353), ...scope(0.783, 2.116, 1.824), ...scope(1.023, 2.104, 1.756, 0.41),
    cyl(0.993, 1.074, 0.12, 24, -0.15, 2.076, 0.3, SHADE), box(1.511, 0.069, 0.92, 0, 2.076, -2.474, PAINT2),
    ...mirror([...exposedTracks(true), box(0.666, 0.061, 0.82, 0.361, 2.128, -2.474, PAINT), box(0.188, 0.682, 5.368, 1.498, 1.379, -0.531, PAINT2),
      box(0.23, 0.36, 0.128, 1.262, 1.504, -3.332, PAINT2)]));
  for (const s of SIDES) {
    for (let j = 0; j < 7; j++) {
      const z = -2.744 + 0.846 * j;
      parts.push(box(0.119, 0.48, 0.831, s * 1.608, 0.948, z, PAINT), box(0.051, 0.032, 0.307, s * 1.702, 0.981, z, SHADE));
      for (const z2 of [-0.148, 0.148]) parts.push(box(0.074, 0.064, 0.046, s * 1.68, 1.001, z + z2, PAINT2));
    }
    for (let j = 0; j < 15; j++) {
      for (let k = 0; k < (j < 11 ? 2 : 1); k++) {
        const z = -3 + 0.38 * j, y = 1.411 + k * 0.41;
        parts.push(box(0.132, 0.398, 0.369, s * 1.596, y, z, PAINT));
        for (const y2 of [-0.122, 0.122]) parts.push(box(0.023, 0.033, 0.033, s * 1.665, y + y2, z - 0.131, SHADE));
      }
    }
    for (let j = 0; j < 4; j++) for (let k = 0; k < 2; k++) {
      parts.push(box(0.326, 0.144, 0.382, s * (0.175 + j * 0.339), 1.599 + k * 0.166, 2.935 - k * 0.352, PAINT, 0.42));
    }
  }
  const yaw = [top([[-0.28, 1.074], [-0.986, 0.618], [-1.04, -0.897], [-0.68, -1.298], [0.842, -1.298], [1.015, -0.786], [1.015, 0.702], [0.323, 1.074]],
      -0.253, 0.639, PAINT, 0.92),
    ...cupola(0.415, 0.469, -0.48, 0.328), ...hatch(-0.391, 0.389, -0.445, 0.325), box(0.449, 0.373, 0.422, -0.487, 0.507, 0.446, PAINT2),
    box(0.341, 0.149, 0.061, -0.487, 0.563, 0.652, LENS), box(0.461, 0.631, 1.363, 1.153, 0.09, -0.289, PAINT),
    box(0.42, 0.527, 0.049, 1.153, 0.09, 0.407, SHADE), ...[-0.042, 0.219].map((y) => tubeZ(0.115, 0.115, 0.416, 0.462, 1.153, y, 12, LOUVRE)),
    box(1.692, 0.362, 0.496, 0, 0.041, -1.43, PAINT2), box(1.751, 0.087, 0.543, 0, 0.247, -1.43, PAINT),
    ...mirror([...aerial(0.811, 0.353, -0.846, 0.774), ...smokeBank(0.764, 0.052, 0.643, 4, 0.36)])];
  yaw.push(...mirror([box(0.267, 0.163, 0.292, 0.73, 0.426, -0.607, PAINT2), box(0.199, 0.079, 0.057, 0.73, 0.442, -0.453, LENS),
    box(0.083, 0.112, 0.098, 0.384, 0.471, -0.162, SHADE)]));
  parts.push(...mirror([box(0.346, 0.094, 0.61, 1.147, 2.074, -2.719, PAINT), box(0.2, 0.093, 0.177, 1.149, 2.163, -2.605, PAINT2),
    tubeZ(0.03, 0.03, -2.998, -1.363, 1.269, 2.133, 8, STEEL), box(0.112, 0.115, 0.123, 1.27, 2.086, -1.363, PAINT2)]));
  return { ...spec, lamps: headlamps.lamps, scheme: { base: [0xa69a79], belly: 0x726c55, panels: true }, mounts: { 0: { yaw, pitch: cannon30(false) } } };
}

/** 8×8 carriers: AICV-30 with the boat bow and 30 mm turret, PiM1126 with the remote machine gun. */
export function troopCarrierModel(def) {
  const isAicv30 = def.key === 'aicv30', z0 = isAicv30 ? -4.365 : -3.48, x = isAicv30 ? 1.51 : 1.379, y = isAicv30 ? 2.36 : 2.195, y0 = isAicv30 ? 0.898 : 0.783, y2 = isAicv30 ? 1.339 : 1.187,
    spec = troopHull(def, z0, y0, y, 0.951, 1.01), parts = spec.hull;
  parts.push(side(isAicv30
      ? [[0.99, 0.762], [0.99, 2.36], [2.72, 2.36], [4.452, 1.919], [3.342, 0.626]]
      : [[0.99, 0.659], [0.99, 2.195], [1.757, 2.195], [3.492, 1.547], [3.439, 1.22], [2.822, 0.718]],
    1.9, PAINT));
  for (const s of SIDES) {
    const pts = [[0.928, y2], [x, y2], [x, y - 0.223], [x - 0.236, y], [0.928, y]];
    parts.push(front(pts.map(([u, v]) => [s * u, v]), z0, isAicv30 ? 2.662 : 1.766, PAINT),
      side(isAicv30 ? [[2.65, y2], [2.65, y], [4.46, 1.919], [3.923, y2]] : [[1.75, y2], [1.75, y], [3.491, 1.547], [3.441, y2]], x - 0.94, PAINT, s * (x + 0.94) / 2),
      tubeZ(0.049, 0.049, z0 + 0.11, 1.72, s * x, y2 + 0.041, 9, PAINT2), ...aerial(s * 1.007, y - 0.016, z0 + 0.28, isAicv30 ? 0.436 : 0.358),
      ...hatch(s * 0.532, y, z0 + 0.782, 0.366));
    for (let j = 0; j < 5; j++) {
      const z = z0 + 0.523 + j * 0.784;
      parts.push(box(0.092, 0.53, 0.767, s * x, y2 + 0.328, z, PAINT), box(0.066, 0.083, 0.132, s * (x + 0.047), y2 + 0.512, z, PAINT2));
    }
  }
  for (const { pos: [x2, , z] } of def.wheels) {
    parts.push(tubeX(0.118, 0.664, x2 * 0.76, def.wheelRadius, z, 10, SHADE), box(0.176, 0.225, 0.31, x2 * 0.65, y0 - 0.147, z, SHADE));
  }
  const size = isAicv30 ? hullLamps(1.218, 1.852, 4.372) : hullLamps(1.159, 1.429, 3.454);
  parts.push(...size.parts);
  if (isAicv30) {
    parts.push(box(2.669, 0.094, 0.971, 0, 2.244, 4.411, PAINT, -0.829), tubeX(0.071, 2.67, 0, 1.91, 4.089, 12, PAINT2), ...hatch(0.63, y, 2.12, 0.377),
      cyl(0.13, 0.139, 0.45, 12, -0.691, 2.574, 2.145, PAINT), cyl(0.235, 0.226, 0.064, 14, -0.691, 2.808, 2.145, PAINT2),
      cyl(0.794, 0.87, 0.147, 24, 0, 2.404, -0.4, PAINT2),
      ...mirror([tubeZ(0.298, 0.282, -4.52, -4.074, 1.222, 1.099, 14, PAINT2), tubeZ(0.217, 0.221, -4.547, -4.5, 1.222, 1.099, 14, DARK),
        box(0.069, 0.636, 1.03, 1.54, 1.771, 1.701, DARK),
        ...Array.from({ length: 8 }, (_, i) => box(0.052, 0.032, 0.97, 1.583, 1.51 + i * 0.074, 1.701, SHADE)),
        box(0.077, 0.611, 0.038, 1.59, 1.773, 1.701, PAINT2)]));
    const yaw = [top([[-1, 0.537], [-1, -0.785], [-0.728, -0.991], [0.728, -0.991], [1, -0.785], [1, 0.537], [0.61, 0.838], [-0.61, 0.838]], -0.141, 0.494,
        PAINT, 0.954),
      ...mirror([box(0.596, 0.39, 0.491, 0.685, 0.117, 0.674, PAINT2), ...smokeBank(0.345, -0.017, 0.898, 3, 0.29)]),
      cyl(0.063, 0.123, 0.344, 10, -0.595, 0.49, -0.481, PAINT2), sphere(0.201, -0.595, 0.795, -0.481, PAINT),
      box(0.192, 0.115, 0.088, -0.595, 0.795, -0.306, LENS), box(0.341, 0.158, 0.25, 0.333, 0.411, -0.529, PAINT2)];
    parts.push(...mirror([box(0.667, 0.073, 1.139, 0.366, y + 0.026, -2.249, PAINT), box(0.096, 0.058, 0.261, 0.626, y + 0.085, -2.541, PAINT2),
      tubeZ(0.043, 0.043, -3.97, -1.69, 1.165, y + 0.021, 9, PAINT2), box(0.19, 0.071, 0.136, 1.165, y + 0.036, -1.744, PAINT),
      box(0.146, 0.119, 0.138, 1.067, 1.839, 4.346, SHADE)]));
    tessellatePaint(parts, 0.316);
    tessellatePaint(yaw, 0.257);
    return { ...spec, lamps: size.lamps, scheme: MARINE_CAMO, wheel: milWheel(def.wheelRadius, 0.442), mounts: { 0: { yaw, pitch: cannon30(true) } } };
  }
  parts.push(...hatch(0.654, y, 1.35, 0.33), ...scope(0.66, y + 0.123, 1.617), ...grilles(-0.624, y + 0.008, 0.223, 1.667, 0.602),
    cyl(0.409, 0.446, 0.179, 18, -0.15, 2.268, 1, PAINT2),
    ...mirror([box(0.25, 0.114, 0.178, 0.797, 1.201, 3.438, PAINT2), tubeZ(0.143, 0.143, 1.127, 1.879, 1.331, 1.736, 14, PAINT2),
      box(0.112, 0.397, 2.824, 1.467, 1.813, -1.605, PAINT2), box(0.132, 0.325, 2.747, 1.48, 1.81, -1.605, PAINT)]));
  for (let i = 0; i < 14; i++) for (const y3 of [0, 1]) for (const s of SIDES) {
    parts.push(tubeX(y3 ? 0.061 : 0.043, 0.023, s * 1.548, 1.731 + 0.149 * y3, -2.858 + i * 0.193, 10, LOUVRE));
  }
  parts.push(box(2.41, 0.113, 0.966, 0, y - 0.05, -1.496, PAINT2),
    ...mirror([box(1.14, 0.043, 0.901, 0.591, y + 0.023, -1.496, PAINT), box(0.924, 0.074, 1.117, 0.544, y + 0.019, -0.372, PAINT),
      tubeZ(0.036, 0.036, -2.871, 0.246, 1.078, y + 0.03, 9, PAINT2),
      ...[-2.871, -1.795, -0.572, 0.246].map((z) => box(0.122, 0.106, 0.123, 1.078, y + 0.024, z, PAINT2)),
      box(0.463, 0.097, 0.417, 0.669, y + 0.026, -2.742, PAINT), box(0.177, 0.059, 0.061, 0.669, y + 0.095, -2.868, SHADE),
      box(0.432, 0.086, 0.511, 1.114, 1.853, 2.774, PAINT, 0.357), box(0.318, 0.149, 0.166, 0.978, 1.719, 3.127, PAINT2),
      tubeX(0.067, 0.196, 0.713, 1.498, 3.477, 10, STEEL), box(0.263, 0.164, 0.119, 0.721, 1.414, 3.457, PAINT2),
      box(0.118, 0.14, 0.097, 0.927, 1.01, 3.126, SHADE)]));
  const mount = crows(1.4);
  remoteStationFeed(mount);
  return { ...spec, lamps: size.lamps, scheme: { base: [0x565d52], belly: 0x41463e, panels: true }, wheel: milWheel(def.wheelRadius, 0.391),
    mounts: { 0: mount } };
}

/** Ammunition feed on the remote weapon station. */
function remoteStationFeed(mount) {
  mount.yaw.push(box(0.24, 0.082, 0.166, 0.167, -0.011, 0, STEEL));
  mount.pitch.push(box(0.215, 0.11, 0.139, 0.114, 0.022, 0.11, SHADE));
}

/** PiM1126 family: PiM1127 recon car and the PiM-SHORAA air-defence vehicle. */
export function strykerVariantModel(def) {
  const isPim1127 = def.key === 'pim1127', y = isPim1127 ? 2.125 : 2.301, spec = troopHull(def, -3.417, 0.761, y, 0.951, 1.01), parts = spec.hull,
    y2 = isPim1127 ? 1.631 : 1.474, z = isPim1127 ? 2.207 : 1.813;
  parts.push(side([[0.99, 0.65], [0.99, y], [z, y], [3.506, y2], [3.487, 1.12], [2.646, 0.643]], 1.892, PAINT),
    ...mirror([front([[0.921, 1.179], [1.414, 1.179], [1.414, 1.474], [1.242, y], [0.921, y]], -3.415, z, PAINT),
      side([[z - 0.013, 1.179], [z - 0.013, y], [3.481, y2], [3.462, 1.178]], 0.416, PAINT, 1.146), tubeZ(0.042, 0.042, -3.411, 3.018, 1.41, 1.209, 9, PAINT2),
      box(0.31, 0.287, 0.151, 1.127, 1.363, 3.456, PAINT2), tubeZ(0.103, 0.103, 3.51, 3.582, 1.133, 1.396, 16, SHADE),
      tubeZ(0.074, 0.074, 3.57, 3.599, 1.133, 1.396, 16, 0xf6e5bb), bar(1.319, 1.256, 3.487, 1.291, 1.586, 3.478, 0.021, STEEL),
      bar(1.291, 1.586, 3.478, 0.941, 1.536, 3.471, 0.021, STEEL), box(0.227, 0.37, 0.23, 1.077, 1.523, -3.476, PAINT2),
      box(0.15, 0.102, 0.062, 1.076, 1.574, -3.596, TAIL_RED), ...hatch(0.508, y, -2.245, 0.339),
      ...[-2.923, -1.499, -0.123, 1.257].map((z3) => box(0.037, 0.497, 0.045, 1.346, 1.611, z3, PAINT2, 0, 0, 0.18))]));
  for (const { pos: [x, , z3] } of def.wheels) {
    parts.push(tubeX(0.117, 0.68, x * 0.761, 0.56, z3, 12, SHADE), box(0.16, 0.275, 0.376, x * 0.67, 0.583, z3, SHADE));
  }
  for (const s of SIDES) {
    for (let j = 0; j < 13; j++) parts.push(tubeX(0.024, 0.042, s * 1.417, 1.424, -3.281 + j * 0.443, 7, STEEL));
    for (let j = 0; j < 6; j++) parts.push(tubeZ(0.021, 0.024, 3.479, 3.521, s * (0.123 + j * 0.144), 1.398, 7, STEEL));
  }
  const rx = Math.atan2(y - y2, 3.506 - z);
  const yGlacis = (zg) => y - (zg - z) * Math.tan(rx);
  const z2 = (3.506 + z) / 2;
  parts.push(box(1.914, 0.057, (3.506 - z) / Math.cos(rx) - 0.106, 0, yGlacis(z2), z2, PAINT2, rx),
    ...mirror([box(0.85, 0.047, 0.77, 0.46, yGlacis(z2) + 0.025, z2, PAINT, rx), bar(1.353, 1.309, 3.391, 1.296, 1.657, 3.327, 0.022, SHADE),
      tubeX(0.046, 0.293, 1.135, 1.537, 3.501, 8, SHADE),
      ...[-2.89, -1.88, -0.87, 0.14, 1.15].flatMap((z3) => [box(0.049, 0.446, 0.972, 1.386, 1.612, z3, PAINT, 0, 0, 0.184),
        box(0.045, 0.046, 0.181, 1.391, 1.781, z3, PAINT2), ...[-0.399, 0.399].map((z4) => tubeX(0.024, 0.051, 1.413, 1.607, z3 + z4, 8, SHADE))])]));
  for (const s of SIDES) for (const z3 of [z2 - 0.296, z2 + 0.296]) for (let k = 0; k < 4; k++) {
    parts.push(cyl(0.025, 0.029, 0.054, 7, s * (0.101 + 0.238 * k), yGlacis(z3) + 0.066, z3, STEEL, rx));
  }
  const base = { ...spec, lamps: [1.133, 1.396, 3.602], wheel: roadWheel(def.wheelRadius, 0.416) };
  if (isPim1127) {
    parts.push(side([[1.827, 2.041], [1.827, 2.319], [2.526, 2.291], [2.883, 1.756]], 0.991, PAINT, 0.586),
      box(0.827, 0.297, 0.042, 0.583, 2.127, 2.649, LENS, -0.586), box(1.02, 0.058, 0.798, 0.58, 2.328, 2.202, PAINT2),
      ...grilles(-0.607, y + 0.008, 1.31, 2.197, 0.777), cyl(0.395, 0.473, 0.167, 18, -0.15, 2.193, 0.214, PAINT2),
      cyl(0.21, 0.248, 0.184, 16, 0.45, 2.204, -2.651, PAINT2),
      ...mirror([box(0.908, 0.064, 1.489, 0.512, y + 0.029, -1.123, PAINT2), tubeZ(0.031, 0.031, -3.157, -0.37, 1.307, 2.283, 8, SHADE),
        ...[-3.121, -2.321, -1.543, -0.397].map((z3) => box(0.054, 0.415, 0.056, 1.306, 2.09, z3, PAINT2)),
        ...[-2.768, -1.948, -1.128, -0.308].map((z3) => box(0.216, 0.412, 0.781, 1.365, 1.837, z3, PAINT)),
        box(0.421, 0.592, 0.273, 1.125, 1.837, -3.506, PAINT, -0.135), box(0.409, 0.063, 0.306, 1.121, 2.126, -3.546, PAINT2),
        ...aerial(1.04, y - 0.01, 1.952, 1.056)]));
    const yaw2 = [cyl(0.332, 0.377, 0.124, 16, 0, -0.287, 0, LOUVRE),
      side([[-0.35, 0.136], [0.14, 0.136], [0.159, -0.044], [-0.227, -0.333], [-0.448, -0.291]], 0.309, PAINT2),
      box(0.368, 0.445, 0.52, 0.319, 0.11, 0.024, PAINT), box(0.319, 0.257, 0.042, 0.319, 0.16, 0.29, LENS),
      bar(-0.13, -0.286, -0.297, -0.131, 0.059, 0.019, 0.069, SHADE)];
    const pitch2 = [box(0.207, 0.201, 0.759, 0, 0, 0.043, LOUVRE), tubeZ(0.03, 0.022, 0.385, 1.4, 0, 0, 9, STEEL)];
    const light = { yaw: [cyl(0.069, 0.069, 0.351, 10, 0, -0.139, 0, SHADE), box(0.245, 0.164, 0.256, 0, 0.033, 0, PAINT2)],
      pitch: [box(0.121, 0.119, 0.501, 0, 0, 0.04, LOUVRE), tubeZ(0.019, 0.016, 0.282, 0.9, 0, 0, 8, STEEL)] };
    return { ...base, scheme: { base: [0x535847], belly: 0x393e36, panels: true }, mounts: { 0: { yaw: yaw2, pitch: pitch2 }, 1: light } };
  }
  parts.push(cyl(0.789, 0.846, 0.153, 24, 0, 2.366, -0.35, PAINT2), ...hatch(0.622, y, 1.309, 0.347),
    side([[1.505, 2.144], [1.505, 2.439], [1.878, 2.418], [2.163, 2.064]], 1.142, PAINT, 0.513),
    ...[0.144, 0.511, 0.878].map((x) => box(0.302, 0.127, 0.043, x, 2.349, 1.956, 0x41344c, -0.688)), box(1.149, 0.049, 0.441, 0.513, 2.441, 1.704, PAINT2),
    box(0.299, 0.193, 0.181, 0, 1.672, 3.221, PAINT2), box(0.133, 0.085, 0.081, 0, 1.719, 3.326, LENS),
    ...mirror([tubeZ(0.04, 0.04, 2.433, 2.903, 1.113, 1.959, 10, SHADE), box(0.106, 0.171, 0.088, 1.112, 1.892, 2.801, PAINT2),
      box(0.106, 0.133, 0.088, 1.112, 1.99, 2.496, PAINT2)]),
    ...scope(0.625, y + 0.099, 1.571), ...grilles(-0.618, y + 0.005, 0.589, 1.616, 0.799),
    ...mirror([box(0.144, 0.362, 2.987, 1.371, 1.949, -1.496, PAINT),
      ...Array.from({ length: 13 }, (_, i) => tubeX(0.066, 0.032, 1.447, 1.982, -2.833 + 0.222 * i, 12, LOUVRE)),
      bar(1.321, 1.36, 3.188, 1.574, 1.828, 3.126, 0.029, SHADE), box(0.078, 0.287, 0.152, 1.577, 1.895, 3.119, PAINT2)]));
  for (const s of SIDES) {
    for (const s2 of SIDES) {
      const z3 = s2 > 0 ? 1.417 : -3.069;
      parts.push(bar(s * 0.956, y - 0.018, z3 - 0.234 * s2, s * 1.108, y + 0.31, z3, 0.058, PAINT2), box(0.347, 0.086, 0.427, s * 1.067, y + 0.015, z3, PAINT2));
      for (const [z0, r0, color] of [[0, 0.337, SHADE], [0.061, 0.318, PAINT2], [0.098, 0.291, 0x788581]]) {
        parts.push(tubeZ(r0, r0, z0 - 0.059, z0 + 0.053, 0, 0, 22, color).rotateX(-0.251).rotateY(s * (s2 > 0 ? 0.877 : 2.269)).translate(s * 1.135, y + 0.302,
          z3));
      }
    }
  }
  const yaw = [top([[-0.784, -0.573], [0.784, -0.573], [0.789, 0.346], [0.441, 0.771], [-0.441, 0.771], [-0.789, 0.346]], -0.213, 0.407, PAINT, 0.922),
    box(0.685, 0.172, 0.089, 0, 0.053, 0.718, PAINT2), box(0.593, 0.121, 0.043, 0, 0.061, 0.775, 0x435754),
    box(0.167, 0.296, 0.347, 0.333, 0.176, 0.362, PAINT2), box(0.126, 0.136, 0.097, 0.333, 0.249, 0.562, LENS),
    bar(-0.492, 0.083, -0.408, -0.492, 0.573, -0.408, 0.027, SHADE), box(0.229, 0.162, 0.057, -0.492, 0.509, -0.408, PAINT),
    tubeX(0.112, 1.838, 0, 0.221, 0.228, 16, SHADE), box(0.441, 0.241, 0.486, 0, 0.226, -0.367, PAINT2), box(0.201, 0.098, 0.057, 0, 0.27, -0.109, LENS)];
  const pitch = [box(0.364, 0.28, 0.704, 0, 0, 0.041, PAINT), tubeZ(0.065, 0.048, 0.306, 0.661, 0, 0, 12, PAINT2),
    tubeZ(0.036, 0.023, 0.637, 2.1, 0, 0, 12, STEEL), tubeZ(0.044, 0.044, 1.953, 2.1, 0, 0, 10, LOUVRE), box(0.145, 0.157, 0.446, -0.3, 0.02, 0.053, SHADE),
    tubeZ(0.022, 0.02, 0.248, 0.5, -0.3, 0.02, 9, LOUVRE), box(0.521, 0.537, 1.091, 0.82, 0.12, -0.014, PAINT),
    ...[-0.464, 0.331].map((z3) => box(0.539, 0.558, 0.061, 0.82, 0.12, z3, PAINT2)), box(0.039, 0.227, 0.827, 1.089, 0.099, -0.037, PAINT2),
    ...[-0.604, 0.021].map((z3) => box(0.362, 0.671, 0.045, -0.919, 0.1, z3, PAINT2)), box(0.548, 0.561, 0.068, 0.82, 0.12, 0.517, PAINT2),
    box(0.083, 0.699, 1.087, -1.066, 0.1, -0.036, PAINT2), box(0.344, 0.067, 1.037, -0.898, 0.1, -0.014, PAINT)];
  for (const [x, y3] of def.mounts[1].muzzles) pitch.push(tubeZ(0.073, 0.073, 0.539, 0.561, 0.82 + x, 0.12 + y3, 12, LOUVRE));
  for (const y3 of [-0.04, 0.24]) {
    pitch.push(tubeZ(0.118, 0.118, -0.699, 0.454, -0.9, y3, 16, LOUVRE), tubeZ(0.119, 0.119, 0.213, 0.251, -0.9, y3, 16, 0xbba346),
      sphere(0.109, -0.9, y3, 0.448, 0xd4d1bc));
  }
  return { ...base, scheme: { base: [0x68795e], belly: 0x4b5948, panels: true }, mounts: { 0: { yaw, pitch } } };
}
