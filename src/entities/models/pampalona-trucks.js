import { side, PAINT2, PAINT, top, box, DARK, STEEL, mirror, tubeX, tubeZ, RUBBER, cyl, LENS } from './kit.js';
import { INT, seat, fitCab, mirrors, truckTyre } from './cabs.js';
import { roadWheel, armouredCab } from './pampalona-light.js';
import { runningGear, rearEnd, fuelTank, lockerBox } from './trucks.js';
import { bar } from './pampalona.js';

/**
 * The Pampalona cargo and medical trucks and the open car.
 */

const SIDES = [-1, 1];
const SHADE = 0x454b34;
const FRAME_DARK = 0x40403b;
const DESERT = { base: [0xbfa677], belly: 0x99865f, panels: true };

/** PiM1301 light utility: open tube-framed 4×4 with its seats, dashboard and wheel in the hull. */
export function openCarModel(def) {
  const wheel = { x: 0.42, y: 1.308, z: 1.222, tilt: 0.682, r: 0.161 };
  const parts = [...runningGear(def, -2.324, 2.311, 0.499, { railX: 0.391 }),
    side([[-1.128, 0.491], [-1.041, 0.633], [1.305, 0.633], [1.182, 0.412]], 1.801, PAINT2),
    side([[1.04, 0.603], [1.04, 1.223], [1.263, 1.372], [2.554, 1.077], [2.459, 0.676]], 1.204, PAINT),
    top([[-0.942, 1.187], [0.942, 1.187], [0.927, 2.194], [0.726, 2.569], [-0.726, 2.569], [-0.927, 2.194]], 0.99, 0.094, PAINT, 0.977).rotateX(0.198).translate(0,
      0.49, -0.187),
    box(1.532, 0.316, 0.179, 0, 1.049, 1.173, FRAME_DARK), box(0.499, 0.139, 0.071, 0.42, 1.187, 1.139, DARK),
    bar(0.42, 1.105, 1.144, 0.42, 1.308, 1.222, 0.037, STEEL), box(1.569, 0.15, 0.141, 0, 0.736, 2.393, PAINT2),
    box(1.336, 0.161, 0.095, 0, 0.912, 2.485, DARK),
    ...Array.from({ length: 8 }, (_, i) => box(0.036, 0.164, 0.041, (i - 3.5) * 0.159, 0.916, 2.541, FRAME_DARK)),
    side([[-2.482, 0.857], [-2.482, 1.112], [-1.121, 1.112], [-0.905, 0.564], [-2.182, 0.564]], 1.242, PAINT2),
    box(1.893, 0.093, 1.331, 0, 1.134, -1.826, PAINT), box(1.792, 0.224, 0.133, 0, 0.969, -2.428, PAINT),
    ...mirror([side([[0.947, 0.591], [0.985, 1.18], [1.299, 1.371], [2.538, 1.083], [2.431, 0.897], [2.211, 1.003], [1.342, 1.078], [1.186, 0.595]], 0.343,
        PAINT, 0.759),
      side([[-2.453, 0.802], [-2.206, 1.196], [-1.577, 1.196], [-1.232, 0.897], [-1.183, 0.646], [-1.105, 0.663], [-1.158, 0.991], [-1.544, 1.267],
          [-2.251, 1.267], [-2.526, 0.798]],
        0.383, PAINT, 0.793),
      side([[-0.962, 0.484], [-0.817, 0.627], [1.15, 0.627], [1.067, 0.406]], 0.094, PAINT, 0.899),
      ...[-0.607, -0.421, -0.232, 0.121, 0.323, 0.503].map((z) => tubeX(0.04, 0.031, 0.945, 0.547, z, 12, DARK).scale(1, 1, 1.24)),
      box(0.311, 0.091, 0.061, 0.699, 1.066, 2.487, DARK), box(0.213, 0.047, 0.032, 0.704, 1.072, 2.522, INT.LAMP),
      box(0.201, 0.092, 0.051, 0.755, 1.026, -2.512, 0x87251b), bar(0.893, 1.171, 1.149, 0.857, 1.916, 0.688, 0.039),
      bar(0.857, 1.916, 0.688, 0.857, 1.989, -1.049, 0.037), bar(0.857, 1.989, -1.049, 0.857, 2.369, -1.091, 0.037),
      bar(0.899, 0.571, 0.085, 0.857, 1.951, -0.127, 0.044), bar(0.898, 0.565, -0.849, 0.857, 2.369, -1.091, 0.043),
      bar(0.857, 2.369, -1.091, 0.857, 2.369, -2.434, 0.039), bar(0.857, 2.369, -2.434, 0.893, 1.062, -2.476, 0.038),
      bar(0.88, 1.185, -0.946, 0.857, 2.369, -2.434, 0.022), bar(0.882, 1.174, -2.428, 0.857, 1.987, -1.067, 0.022),
      bar(0.881, 1.125, -2.436, -0.857, 2.361, -2.434, 0.029), side([[-2.409, 1.871], [-1.227, 1.871], [-1.79, 1.508]], 0.052, PAINT, 0.863),
      ...[-2.161, -2.008, -1.825, -1.64, -1.482].map((z, i) => tubeX(i === 2 ? 0.089 : 0.049, 0.064, 0.867, 1.769, z, 14, FRAME_DARK)),
      ...[0.492, -0.293].map((z1) => tubeZ(0.051, 0.051, z1 - 0.148, z1, 0.855, 1.943 - 0.041 * z1, 10, DARK)),
      ...[0.424, -0.248].map((z) => bar(0.856, 1.927, z, 0.624, 1.843, z, 0.021, DARK))])];
  for (const [z, y] of [[0.688, 1.916], [-0.127, 1.951], [-0.94, 1.989], [-1.091, 2.369], [-2.434, 2.369]]) parts.push(tubeX(0.038, 1.739, 0, y, z, 10, PAINT));
  const fit = def.seats.map(({ pos: [x, ySeat, z] }, i) => {
    const on = i >= 4, floor = on ? 1.173 : 0.626, drop = on ? 0 : 0.174, y = ySeat + def.ride - drop;
    parts.push(...seat(x, y, z, floor, { w: 0.486, color: SHADE, back: on ? 0.575 : 0.654, headrest: false }));
    for (const s of SIDES) parts.push(bar(x + s * 0.139, y + 0.058, z - 0.19, x + s * 0.107, y + 0.564, z - 0.305, 0.019, DARK));
    return { drop, scale: on ? 0.817 : 0.852, legRoom: y - floor,
      ...(i === 0 ? { rim: { up: wheel.y - y, forward: wheel.z - z, r: wheel.r, tilt: wheel.tilt } } : {}) };
  });
  return { scheme: DESERT, hull: parts, lamps: [0.704, 1.072, 2.544], wheel: roadWheel(def.wheelRadius, 0.357, true),
    cabin: { seats: fit.map((_, i) => i), fit, roof: 2.369 - def.ride, wheel, zB: -2.491, zF: 1.341, doors: [] } };
}

/** PiM1087 cab-over cab. */
function operationsCab(def) {
  const yBelt = 2.433;
  const spec = fitCab(def,
    { zB: 2.589, zF: 4.31, yB: 1.52, yF: 1.697, yBelt, yRoof: 3.365, w: 2.408, rake: 0.291, split: true, door: [2.761, 3.792], quarter: false, rearWin: false,
      pillar: 0.081, frontWall: 0.112 });
  const parts = spec.hull, y = 1.232, po = def.seats[0].pos[2];
  parts.push(box(0.19, 0.044, 0.114, 0, 3.305, 6.898999999999999 / 2, FRAME_DARK),
    ...mirror([box(0.032, 0.107, 0.045, 1.084, 3.2710000000000004, po + 0.052, FRAME_DARK),
      box(0.032, 0.107, 0.045, 1.084, 3.2710000000000004, po - 0.151, FRAME_DARK)]));
  parts.push(...mirrors(1.185, 2.762, 4.074999999999999, 0.284), ...mirror([box(0.032, 0.232, 0.039, 1.455, 2.505, 4.071, DARK)]),
    side([[3.5869999999999997, 1.266], [3.9299999999999997, 1.227], [4.356, 1.605], [4.356, yBelt], [4.137, yBelt], [4.137, 1.577]], 2.342, PAINT),
    box(2.402, 0.177, 0.185, 0, 1.107, 4.329, PAINT2), box(0.871, 0.569, 0.078, 0, 1.597, 4.387, DARK),
    ...mirror([box(0.456, 0.213, 0.108, 0.918, y, 4.375, PAINT2), tubeZ(0.093, 0.093, 4.414, 4.452999999999999, 0.827, y, 12, FRAME_DARK),
      tubeZ(0.061, 0.061, 4.451, 4.467, 0.827, y, 12, INT.LAMP), tubeZ(0.057, 0.057, 4.42, 4.457999999999999, 1.014, y, 10, INT.AMBER),
      box(0.37, 0.059, 0.459, 1.036, 1.2850000000000001, 3.7409999999999997, FRAME_DARK), box(0.073, 0.421, 0.095, 1.156, 1.494, 3.8669999999999995, PAINT2),
      box(0.133, 0.061, 0.151, 1.02, 3.4120000000000004, 3.8779999999999997, INT.AMBER), box(0.061, 0.148, 0.223, 1.201, 1.9240000000000002, 2.672, FRAME_DARK)]));
  for (let i = 0; i < 7; i++) parts.push(box(0.867, 0.029, 0.052, 0, 1.36 + i * 0.077, 4.435, FRAME_DARK));
  parts.push(box(2.238, 0.078, 0.294, 0, 2.165, 4.412999999999999, PAINT2), ...mirror([box(0.153, 0.081, 0.103, 0.497, 3.41, 3.9359999999999995, INT.AMBER)]));
  return { ...spec, lamps: [0.827, y, 4.470999999999999] };
}

/** PiM1087 6×6 chassis with tanks, lockers and mudguards. */
function operationsChassis(def) {
  const z = -4.26;
  return [...runningGear(def, z, 4.3, 1.144), ...rearEnd(z, 1.122, 1.224), ...fuelTank(0.876, 0.887, 0.363, 1.216, 0.312),
    ...lockerBox(-0.906, 0.966, 0.041, 0.562, 0.573, 1.44),
    ...mirror([box(0.134, 0.247, 5.946, 0.637, 1.385, -1.26, PAINT2), box(0.216, 0.398, 0.226, 0.633, 1.11, 0, FRAME_DARK),
      ...[-3, -1, 1].map((z2) => box(0.663, 0.144, 0.095, 0.695, 1.271, z2, PAINT2)), box(0.582, 0.074, 2.788, 1, 1.349, -2.235, PAINT),
      box(0.533, 0.887, 0.059, 1, 0.89, -3.611, RUBBER), box(0.548, 0.093, 1.391, 1, 1.343, 2.95, PAINT), box(0.537, 0.578, 0.049, 1, 1.036, 2.269, RUBBER),
      box(0.614, 0.143, 0.154, 0.717, 1.276, 2.95, PAINT2)])];
}

/** Spare wheel and lockers between cab and van. */
function spareAndLocker() {
  return [box(2.315, 0.132, 1.365, 0, 1.503, 1.85, PAINT), tubeX(0.592, 0.416, 0.839, 2.167, 1.909, 26, RUBBER),
    tubeX(0.332, 0.437, 0.839, 2.167, 1.909, 18, PAINT), box(0.237, 1.064, 0.222, 0.819, 1.852, 1.909, PAINT2),
    ...lockerBox(-0.579, 1.833, 1.854, 0.937, 0.551, 0.993), tubeZ(0.125, 0.125, 1.593, 2.262, -0.038, 1.718, 12, FRAME_DARK)];
}

/** VAMP 8×8 chassis; `troop` adds what only the transport carries. */
function cargoChassis(def, troop) {
  const parts = [...runningGear(def, -4.994, 4.317, 1.171), ...rearEnd(-4.99, 1.151, 1.233),
    ...mirror([box(0.164, 0.26, 8.09, 0.591, 1.37, -0.864, PAINT2), box(0.571, 0.094, 3.011, 1, 1.377, 2.442, PAINT),
      box(0.571, 0.094, 3.071, 1, 1.377, -2.97, PAINT), box(0.54, 0.809, 0.057, 1, 0.935, -4.528, RUBBER), box(0.549, 0.749, 0.084, 1, 0.998, 0.893, PAINT2),
      ...[-4.348, -2.002, 1.413, 3.554].map((z) => box(0.761, 0.129, 0.087, 0.763, 1.389, z, PAINT2))])];
  if (troop) {
    parts.push(...fuelTank(0.894, 0.941, -0.317, 1.864, 0.373), ...lockerBox(-0.882, 0.995, -0.344, 0.596, 0.711, 2.088),
      ...mirror([box(0.532, 0.964, 0.118, 0.993, 0.849, -4.82, PAINT), box(0.103, 0.367, 0.422, 1.159, 1.266, -4.739, PAINT2)]));
  }
  else {
    parts.push(...mirror([...lockerBox(0.894, 0.971, -0.331, 0.702, 0.753, 2.056),
      ...[-1.148, -0.321, 0.486].map((z) => box(0.029, 0.772, 0.049, 1.244, 0.963, z, PAINT2)), box(0.231, 0.193, 0.373, 1.102, 1.413, -4.749, PAINT2),
      box(0.122, 0.76, 0.157, 1.246, 1.851, -4.779, PAINT), tubeX(0.166, 0.208, 1.258, 2.14, -4.784, 12, PAINT2)]));
  }
  return parts;
}

/** VAMP drop-side bed: benches and bows on the transport, crates and the weapon pedestal on the supply trucks. */
function cargoBody(def, spec) {
  const parts = spec.hull, isVampa4 = def.key === 'vampa4', z = isVampa4 ? -4.957 : -4.903, d = 1.433 - z, z2 = (z + 1.433) / 2, size = isVampa4 ? 4 : 6;
  parts.push(...cargoChassis(def, isVampa4), box(2.448, 0.144, d, 0, 1.56, z2, PAINT), box(2.401, 0.66, 0.064, 0, 1.945, 1.429, PAINT));
  for (const s of SIDES) {
    const x = s * 1.174;
    parts.push(box(0.074, 0.072, d, x, 2.238, z2, PAINT2), box(0.128, 0.082, d, x, 1.65, z2, PAINT2));
    for (let j = 0; j < size; j++) {
      const z3 = z + d * (j + 0.5) / size;
      parts.push(box(0.065, 0.577, d / size - 0.013, x, 1.922, z3, PAINT), box(0.036, 0.037, d / size - 0.061, x + s * 0.039, 1.733, z3, PAINT2));
    }
    for (let j = 0; j <= size; j++) {
      const z3 = z + 0.053 + j * (d - 0.106) / size;
      parts.push(box(0.072, 0.631, 0.071, s * 1.219, 1.945, z3, PAINT2), box(0.075, 0.086, 0.149, s * 1.246, 1.701, z3, FRAME_DARK),
        box(0.044, 0.213, 0.04, s * 1.253, 1.837, z3, PAINT));
      if (!isVampa4) continue;
      parts.push(cyl(0.024, 0.024, 1.418, 10, x, 2.416, z3, PAINT));
      const add = (ang) => [s * (0.881 + 0.293 * Math.cos(ang)), 3.122 + 0.293 * Math.sin(ang), z3];
      for (let k = 0; k < 6; k++) parts.push(bar(...add(k * Math.PI / 12), ...add((k + 1) * Math.PI / 12), 0.024));
      parts.push(tubeX(0.024, 0.892, s * 0.441, 3.415, z3, 10, PAINT));
    }
  }
  for (const rider of def.seats.slice(2)) {
    if (rider.role !== 'passenger') continue;
    const [x, y, z3] = rider.pos;
    parts.push(box(0.449, 0.081, 0.43, x, y + def.ride - 0.042, z3, PAINT2), ...[-0.154, 0.154].map((x2) => box(0.046, 0.364, 0.363, x + x2, 1.799, z3, PAINT)));
  }
  const seats = def.seats.flatMap((seat, i) => seat.pos[2] < 1.46 ? [i] : []);
  spec.cabin.doors.push({ side: 0, seats, x: 0, y: 1.637, z: z - 0.035, axis: 'x', open: -1.68,
    geo: [box(2.373, 0.596, 0.072, 0, 0.298, 0, PAINT), box(2.396, 0.063, 0.095, 0, 0.579, 0, PAINT2),
      ...[-1, -0.34, 0.34, 1].map((x) => box(0.077, 0.584, 0.043, x, 0.301, -0.049, PAINT2))] });
  if (isVampa4) return;
  parts.push(box(2.453, 0.137, 0.405, 0, 1.475, -4.79, PAINT2));
  for (const s of SIDES) if (!(s > 0 && def.key === 'cstvampa4')) {
    parts.push(...lockerBox(s * 0.841, 1.881, -1.394, 0.549, 0.502, 0.768), box(0.543, 0.051, 0.061, s * 0.841, 2.171, -1.394, FRAME_DARK));
  }
  const mount = def.mounts[0], po = mount.pos[2], h = mount.pos[1] + def.ride;
  parts.push(box(1.475, 0.132, 1.439, 0, 1.692, po, PAINT2), cyl(0.361, 0.597, h - 1.871, 16, 0, (h + 1.603) / 2, po, PAINT));
  const yaw = [cyl(0.421, 0.41, 0.196, 18, 0, -0.202, 0, FRAME_DARK)], pitch = [];
  if (def.key === 'atvampa4') {
    yaw.push(box(0.392, 0.531, 0.523, 0, 0.135, 0, PAINT), box(0.24, 0.34, 0.296, 0, 0.556, -0.041, PAINT2), box(0.171, 0.139, 0.034, 0, 0.576, 0.111, LENS));
    for (const [x, y] of mount.muzzles) {
      pitch.push(box(0.465, 0.247, 1.926, x, y, 0.306, PAINT), tubeZ(0.112, 0.112, 1.243, mount.barrel, x, y, 12, DARK),
        tubeZ(0.078, 0.078, mount.barrel - 0.013, mount.barrel + 0.001, x, y, 12, FRAME_DARK),
        ...[-0.468, 0.724].map((z3) => box(0.48, 0.263, 0.064, x, y, z3, PAINT2)));
    }
    pitch.push(tubeX(0.098, 1.118, 0, 0, 0, 12, STEEL));
  } else {
    yaw.push(top([[-0.528, -0.605], [0.528, -0.605], [0.623, 0.203], [0.277, 0.628], [-0.277, 0.628], [-0.623, 0.203]], -0.152, 0.558, PAINT, 0.818),
      box(0.552, 0.2, 0.398, 0, 0.468, -0.169, PAINT2), box(0.364, 0.119, 0.048, 0, 0.479, 0.035, LENS),
      ...mirror([box(0.192, 0.283, 0.641, 0.529, 0.117, -0.146, PAINT2)]));
    pitch.push(box(0.416, 0.342, 0.5, 0, 0, 0.038, FRAME_DARK), tubeZ(0.103, 0.072, 0.227, 0.795, 0, 0, 12, PAINT),
      tubeZ(0.06, 0.041, 0.746, mount.barrel, 0, 0, 12, STEEL), tubeZ(0.068, 0.068, mount.barrel - 0.193, mount.barrel, 0, 0, 12, DARK));
  }
  spec.mounts = { 0: { yaw, pitch } };
}

/** PiM1087 armoured van with windows, side doors and an air conditioner. */
function operationsShelter(def, spec) {
  const parts = spec.hull, z = -4.247;
  parts.push(box(2.465, 0.129, 5.368, 0, 1.533, -1.584, PAINT), box(2.484, 0.113, 5.401, 0, 3.871, -1.589, PAINT),
    box(2.314, 2.226, 0.078, 0, 2.703, 1.051, PAINT), box(1.316, 0.679, 0.634, 0, 3.374, 1.387, PAINT2), box(1.192, 0.556, 0.052, 0, 3.37, 1.712, DARK),
    ...Array.from({ length: 8 }, (_, i) => box(1.168, 0.023, 0.053, 0, 3.131 + i * 0.068, 1.744, FRAME_DARK)));
  const riders = def.seats.flatMap((seat, i) => i >= 2 ? [i] : []);
  for (const s of SIDES) {
    const x = s * 1.177;
    parts.push(box(0.087, 2.235, 0.724, x, 2.703, -3.888, PAINT), box(0.087, 2.235, 3.783, x, 2.703, -0.811, PAINT),
      box(0.087, 0.347, 0.842, x, 3.649, -3.119, PAINT), box(0.115, 2.263, 0.099, x, 2.697, -4.174, PAINT2), box(0.103, 2.26, 0.119, x, 2.703, 0.978, PAINT2),
      box(0.081, 2.185, 3.164, s * 1.239, 2.706, -0.943, PAINT), box(0.111, 0.082, 3.218, s * 1.241, 3.776, -0.941, PAINT2),
      box(0.11, 0.064, 3.216, s * 1.241, 1.644, -0.941, PAINT2), ...lockerBox(s * 0.945, 1.131, -0.339, 0.446, 0.611, 1.086));
    for (let j = 0; j < 3; j++) {
      const z2 = -1.873 + j * 0.915;
      parts.push(box(0.041, 0.466, 0.748, s * 1.289, 3.244, z2, FRAME_DARK), box(0.047, 0.39, 0.685, s * 1.302, 3.244, z2, PAINT2),
        box(0.047, 0.356, 0.628, s * 1.308, 3.244, z2, 0x837e6f));
    }
    for (const z2 of [-3.96, -2.542, 0.622]) parts.push(box(0.117, 0.136, 0.133, x, 3.835, z2, FRAME_DARK));
    spec.cabin.doors.push({ side: s, seats: riders.filter((i) => Math.sign(def.seats[i].pos[0]) === s), x, y: 1.597, z: -3.525, axis: 'y', open: s * 1.536,
      geo: [box(0.099, 1.879, 0.815, 0, 0.94, 0.407, PAINT), box(0.12, 0.287, 0.272, 0, 1.336, 0.421, FRAME_DARK),
        box(0.132, 0.207, 0.2, 0, 1.336, 0.421, LENS), box(0.142, 0.055, 0.167, 0, 0.938, 0.627, STEEL),
        ...[0.19, 0.91, 1.663].map((y) => box(0.143, 0.11, 0.084, 0, y, 0.062, PAINT2))] });
    spec.cabin.doors.push({ side: s, seats: [2], x: s * 1.122, y: 1.597, z, axis: 'y', open: -s * 1.49,
      geo: [box(1.115, 2.219, 0.081, -s * 0.558, 1.111, 0, PAINT), box(1.016, 2.09, 0.043, -s * 0.558, 1.105, -0.048, PAINT2),
        box(0.954, 2.024, 0.04, -s * 0.558, 1.105, -0.078, PAINT), box(0.163, 0.056, 0.078, -s * 0.923, 1.062, -0.119, FRAME_DARK),
        ...[0.21, 0.998, 1.872].map((y) => box(0.197, 0.093, 0.134, -s * 0.105, y, -0.072, FRAME_DARK))] });
    for (const y of [1.676, 2.259, 2.842]) {
      parts.push(box(0.559, 0.055, 1.114, s * 0.827, y, 0.413, FRAME_DARK));
      for (const z2 of [0.188, 0.701]) parts.push(box(0.498, 0.467, 0.474, s * 0.827, y + 0.261, z2, SHADE));
    }
    parts.push(box(0.065, 1.832, 0.075, s * 1.084, 2.477, -0.132, FRAME_DARK));
  }
  parts.push(box(0.281, 0.306, 0.041, 0, 1.296, z, PAINT2), ...[-0.34, 0, 0.34].map((x) => box(0.153, 0.062, 0.056, x, 3.87, -4.29, 0x922b1c)));
}

/** The six-wheeled trucks: troops, ammunition, support, and the medical shelter. */
export function cargoTruckModel(def) {
  if (def.key !== 'pim1087') {
    const spec = armouredCab(def);
    spec.cabin.ownBay = true;
    cargoBody(def, spec);
    return spec;
  }
  const spec = operationsCab(def);
  spec.hull.push(...operationsChassis(def), ...spareAndLocker());
  spec.cabin.ownBay = true;
  for (const rider of def.seats.slice(2)) {
    if (rider.role !== 'passenger') continue;
    const [x, y, z] = rider.pos;
    spec.hull.push(...seat(x, y + def.ride, z, 1.593, { w: 0.432, back: 0.679, color: SHADE }));
  }
  operationsShelter(def, spec);
  return { ...spec, scheme: { base: [0xaaa18b], belly: 0x80796a, panels: true }, wheel: truckTyre(def.wheelRadius, 0.451, { lugs: 24 }) };
}
