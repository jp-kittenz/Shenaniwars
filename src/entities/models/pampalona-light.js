import {
  tubeX, RUBBER, PAINT2, DARK, PAINT, STEEL, box, merge, mirror, side, tubeZ, GLASS, top, cyl, LENS, tessellatePaint, place,
} from './kit.js';
import { cabShell, fitCab, INT } from './cabs.js';
import { runningGear, lockerBox, rearEnd, fuelTank } from './trucks.js';
import { bar } from './pampalona.js';

/**
 * The light Pampalona vehicles: the four-wheel-drive car, the mortar truck and the rocket artillery truck.
 */

const SIDES = [-1, 1];
const SHADE = 0x484a48;
const LAMP_WHITE = 0xe1d6bc;
const TAIL_RED = 0x962820;
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/** Road wheel with a bolt circle and tread blocks; `runFlat` gives the spoked dark rim. */
export function roadWheel(r, w, runFlat = false) {
  const parts = [tubeX(0.986 * r, w * 0.82, 0, 0, 0, 32, RUBBER), tubeX(0.927 * r, w, 0, 0, 0, 32, RUBBER)];
  for (const s of SIDES) {
    const x = s * w / 2;
    parts.push(tubeX(0.837 * r, 0.036, x, 0, 0, 32, 0x242526), tubeX(0.795 * r, 0.042, x, 0, 0, 32, RUBBER),
      tubeX(0.598 * r, 0.054, x, 0, 0, 28, runFlat ? SHADE : PAINT2), tubeX(0.533 * r, 0.058, x, 0, 0, 24, runFlat ? DARK : PAINT),
      tubeX(0.253 * r, 0.102, x, 0, 0, 16, runFlat ? SHADE : PAINT2), tubeX(0.182 * r, 0.12, x, 0, 0, 14, runFlat ? STEEL : PAINT));
    for (let j = 0; j < 32; j++) {
      const rx = j * Math.PI / 16 + s * 0.029;
      parts.push(box(w * 0.51, r * 0.079, r * 0.139, s * w * 0.236, r * 0.962 * Math.cos(rx), r * 0.962 * Math.sin(rx), RUBBER, rx, s * 0.18));
      if (j % 4 == 0) {
        const cs = Math.cos(rx), sn = Math.sin(rx);
        if (runFlat) parts.push(box(0.033, r * 0.38, 0.045, x + s * 0.029, r * 0.378 * cs, r * 0.378 * sn, SHADE, rx));
        parts.push(tubeX(0.022, 0.029, x + s * 0.039, r * 0.367 * cs, r * 0.367 * sn, 7, runFlat ? STEEL : DARK));
      }
    }
  }
  return merge(parts);
}

/** Interior mirror, visors and the outside mirrors on their arms. */
export function cabRoofFittings(spec, o) {
  const { w, zB, zF, yRoof, yBelt, rake } = o;
  const y = yRoof - 0.15, zVisor = spec.cabin.wheel.z - spec.cabin.fit[0].rim.forward;
  spec.hull.push(box(0.132, 0.058, 0.063, 0, yRoof - 0.062, (zB + zF) / 2, PAINT2),
    ...mirror([...[zVisor - 0.151, zVisor + 0.05].map((z) => box(0.034, 0.113, 0.036, w / 2 - 0.12, y + 0.053, z, DARK)),
      bar(w / 2 - 0.043, yBelt + 0.06, zF - rake * 0.49, w / 2 + 0.19, yBelt + 0.171, zF - rake * 0.49, 0.021, DARK),
      box(0.065, 0.309, 0.145, w / 2 + 0.19, yBelt + 0.299, zF - rake * 0.49, PAINT2),
      box(0.062, 0.263, 0.025, w / 2 + 0.19, yBelt + 0.299, zF - rake * 0.49 - 0.075, STEEL)]));
}

/** The light 4×4 family: PiM202 with the four-door cab and roof turret, Vengeance with two doors and the missile turret on its bed. */
export function humveeModel(def) {
  const isVengeance = def.key === 'vengeance', zB = isVengeance ? -0.211 : -1.191;
  const o = { zB, zF: 1.039, yB: 0.486, yF: 0.596, yBelt: 1.294, yRoof: isVengeance ? 1.875 : 1.986, w: 2.144, split: true, rake: 0.096, pillar: 0.078,
    door: [zB + 0.091, 0.87], windowBorder: 0.159, windowSill: 0.084, windowCap: 0.147 };
  const shell = cabShell(o);
  shell.doors = cabShell({ ...o, door: [-0.105, 0.87] }).doors.flatMap((door) => {
    const x = door.side * 0.041;
    door.geo.push(box(0.04, 0.616, 0.728, x, 0.374, -0.482, isVengeance ? LAMP_WHITE : PAINT2), box(0.026, 0.039, 0.631, x, 0.776, -0.487, PAINT2),
      box(0.026, 0.038, 0.634, x, o.yRoof - 0.696, -0.487, PAINT2), ...[-0.794, -0.179].map((z) => box(0.023, o.yRoof - 1.448, 0.036, x, 1.011, z, PAINT2)),
      box(0.056, 0.075, 0.108, x, 0.633, -0.879, DARK));
    if (isVengeance) door.geo.push(...rows(6, (y) => box(0.02, 0.015, 0.724, x * 1.52, 0.117 + y * 0.102, -0.482, SHADE)));
    else door.geo.push(...SIDES.map((s) => bar(x * 1.52, 0.108, -0.487 + s * 0.336, x * 1.52, 0.643, -0.487 - s * 0.336, 0.029, PAINT)));
    return isVengeance ? [door] : [door, { ...door, z: -0.125, geo: door.geo.map((g) => g.clone()), glass: door.glass.map((g) => g.clone()) }];
  });
  const spec = fitCab(def, o, { shell, skip: [1], wheelUp: 0.41, wheelR: 0.176, tilt: 0.51 });
  for (const door of spec.cabin.doors) door.seats = door.seats.filter((seat) => def.seats[seat].pos[2] < 0 == door.z < 0);
  cabRoofFittings(spec, o);
  const hull = spec.hull;
  hull.push(...runningGear(def, -2.377, 2.328, 0.56), side([[0.965, 0.577], [0.965, 1.325], [1.921, 1.211], [2.409, 1.067], [2.409, 0.773]], 1.344, PAINT),
    box(2.12, 0.351, 0.183, 0, 0.945, 2.345, PAINT), box(2.183, 0.107, 0.12, 0, 0.735, 2.414, DARK), box(0.81, 0.041, 0.785, 0, 1.287, 1.546, DARK, 0.119),
    ...rows(10, (y) => box(0.821, 0.029, 0.034, 0, 1.349 - y * 0.009, 1.198 + y * 0.076, PAINT2, 0.119)),
    ...rows(7, (x) => box(0.071, 0.237, 0.031, (x - 3) * 0.116, 0.932, 2.447, DARK)),
    ...mirror([side([[0.988, 0.506], [0.988, 1.318], [1.954, 1.204], [2.41, 1.067], [2.41, 0.79], [2.236, 0.79], [2.011, 1.039], [1.319, 1.039]], 0.427, PAINT,
        0.869),
      side([[-2.394, 0.808], [-2.394, 1.169], [-0.884, 1.169], [-0.884, 0.514], [-1.035, 0.514], [-1.324, 1.043], [-2.017, 1.043], [-2.212, 0.808]], 0.423,
        PAINT, 0.868),
      tubeZ(0.118, 0.118, 2.423, 2.459, 0.553, 0.929, 16, SHADE), tubeZ(0.081, 0.081, 2.458, 2.468, 0.553, 0.929, 16, INT.LAMP),
      tubeZ(0.058, 0.058, 2.415, 2.466, 0.916, 1.005, 12, INT.AMBER), box(0.106, 0.085, 1.964, 1.03, 0.507, -0.009, PAINT2),
      box(0.388, 0.362, 0.033, 0.886, 0.644, -2.325, RUBBER), box(0.184, 0.152, 0.078, 0.937, 0.938, -2.397, TAIL_RED)]));
  if (!isVengeance) {
    hull.push(box(1.377, 0.599, 1.274, 0, 0.864, -1.772, PAINT), box(2.148, 0.883, 1.23, 0, 1.583, -1.793, PAINT),
      box(2.182, 0.078, 1.249, 0, 1.994, -1.81, PAINT),
      ...mirror([box(0.483, 0.483, 0.046, 0.387, 1.574, -2.413, PAINT2), box(0.409, 0.359, 0.044, 0.387, 1.601, -2.446, GLASS),
        box(0.093, 0.406, 0.186, 1.077, 1.609, -2.235, PAINT2), tubeX(0.092, 0.052, 1.081, 1.263, -1.329, 16, DARK),
        box(0.101, 1.39, 0.036, 1.027, 1.263, -0.114, PAINT)]),
      bar(-0.998, 1.014, -2.39, -0.998, 2.637, -2.676, 0.014, DARK),
      top([[-0.79, 0.63], [0.79, 0.63], [0.79, -1.45], [-0.79, -1.45]], 2.032, 0.102, PAINT2, 0.89));
    spec.mounts = { 0: { yaw: [cyl(0.449, 0.55, 0.137, 22, 0, -0.044, 0, DARK), box(0.466, 0.232, 0.54, 0, 0.105, -0.017, SHADE),
          tubeX(0.09, 0.958, 0, 0.185, 0.148, 12, DARK),
          ...mirror([box(0.101, 0.446, 0.348, 0.419, 0.228, 0.135, PAINT), ...rows(6, (y) => box(0.034, 0.024, 0.283, 0.475, 0.099 + y * 0.05, 0.135, SHADE))])],
        pitch: [side([[-0.567, -0.118], [-0.567, 0.121], [0.752, 0.121], [0.504, -0.113]], 0.54, DARK), box(0.396, 0.141, 0.33, 0, -0.081, -0.49, SHADE),
          tubeZ(0.093, 0.066, 0.43, 0.927, 0, 0, 12, PAINT), tubeZ(0.044, 0.032, 0.92, 2.1, 0, 0, 12, SHADE)] } };
  } else {
    hull.push(box(1.405, 0.621, 2.216, 0, 0.828, -1.302, PAINT), box(2.153, 0.103, 2.203, 0, 1.154, -1.302, PAINT2),
      box(1.51, 0.355, 0.402, 0, 0.991, -2.586, PAINT), cyl(0.578, 0.651, 0.143, 20, 0, 1.259, -1.15, DARK),
      ...rows(5, (y) => box(0.768, 0.068, 0.039, 0, 0.764 + y * 0.074, 2.472, LAMP_WHITE)));
    const yaw = [side([[-1.004, -0.979], [-1.004, -0.48], [-0.77, -0.358], [-0.77, 0.027], [0.689, 0.027], [1.001, -0.3], [1.001, -0.979]], 1.186, PAINT),
      box(0.924, 0.051, 0.962, 0, 0.042, -0.113, LAMP_WHITE), box(0.898, 0.241, 0.051, 0, -0.377, 0.992, GLASS),
      ...mirror([box(0.038, 0.274, 0.427, 0.596, -0.347, 0.601, LENS), tubeX(0.143, 0.302, 0.657, 0.077, 0.05, 16, PAINT2)])];
    const pitch = [...mirror([box(0.512, 0.521, 1.679, 0.98, 0, 0.115, PAINT), ...[-0.601, 0.131, 0.9].map((z) => box(0.549, 0.552, 0.052, 0.98, 0, z, PAINT2)),
        box(0.513, 0.516, 0.046, 0.98, 0, 0.963, DARK), box(0.243, 0.272, 0.628, 0.993, -0.333, -0.361, PAINT2)]),
      box(0.148, 0.183, 0.567, -0.98, -0.42, 0.207, DARK), tubeZ(0.033, 0.024, 0.455, 1, -0.98, -0.42, 9, STEEL)];
    for (const [x, y] of def.mounts[0].muzzles) {
      pitch.push(tubeZ(0.085, 0.085, 0.976, 1, x, y, 12, SHADE), tubeZ(0.051, 0.051, 0.997, 1.005, x, y, 10, LAMP_WHITE));
    }
    for (const geos of [hull, yaw, pitch]) tessellatePaint(geos, 0.182);
    spec.mounts = { 0: { yaw, pitch } };
  }
  return { ...spec, lamps: [0.553, 0.929, 2.47], wheel: roadWheel(def.wheelRadius, 0.333),
    scheme: isVengeance
      ? { base: [0x69543e, 0x372f33, 0x73764a, 0x626a3d, 0x75583d, 0x35313a], scale: 0.86, belly: 0x4c502e, panels: true }
      : { base: [0x829662], belly: 0x596949, panels: true } };
}

/** Forward cab and engine module carrying the spare: VAMP A4 family and the Hurricane tractor. */
export function armouredCab(def) {
  const isHurricane = def.key === 'hurricane', isVampa4 = def.key === 'vampa4', z = isHurricane ? 4.06 : 5.114, zB = z - (isHurricane ? 2.134 : 1.635),
    yBelt = isVampa4 ? 2.179 : 2.081, yRoof = isVampa4 ? 2.996 : 2.882;
  const o = { zB, zF: z, yB: 1.319, yF: 1.473, yBelt, yRoof, w: 2.456, rake: isVampa4 ? 0.365 : 0.302, split: true, door: [zB + 0.116, z - 0.438],
    windowBorder: 0.107, windowCap: 0.108, pillar: 0.079, roofCrown: 0.018 };
  const spec = fitCab(def, o);
  cabRoofFittings(spec, o);
  const hull = spec.hull, w = isVampa4 ? 0.591 : 0.874;
  hull.push(side([[z - 0.91, 1.354], [z + 0.079, 1.701], [z + 0.079, 1.502], [z - 0.714, 0.959], [z - 0.929, 0.959]], 2.391, PAINT2),
    box(2.488, 0.153, 0.182, 0, 1.636, z + 0.038, PAINT), box(w, 0.45, 0.064, 0, 1.365, z + 0.079, DARK),
    ...rows(10, (x) => box(0.019, 0.432, 0.038, w * (x / 10 - 0.45), 1.368, z + 0.124, PAINT2)),
    ...rows(3, (y) => box(w, 0.025, 0.048, 0, 1.233 + y * 0.132, z + 0.138, PAINT2)),
    ...mirror([box(0.456, 0.241, 0.167, 0.946, 1.775, z + 0.058, PAINT2), box(0.391, 0.173, 0.04, 0.946, 1.775, z + 0.15, SHADE),
      ...[0.859, 1.038].map((x) => tubeZ(0.068, 0.068, z + 0.159, z + 0.19, x, 1.779, 14, INT.LAMP)), box(0.389, 0.066, 0.221, 1.012, 0.905, z - 0.672, DARK),
      box(0.046, 0.44, 0.061, 1.177, 1.122, z - 0.684, PAINT2), box(0.047, 0.419, 0.068, 0.848, 1.105, z - 0.684, PAINT2),
      box(0.133, 0.124, 0.168, 0.502, 1.21, z + 0.083, PAINT2), box(0.244, 0.081, 0.091, 0.955, 1.944, z + 0.113, PAINT),
      bar(0.751, 1.699, z + 0.196, 0.751, 1.926, z + 0.196, 0.015, SHADE), bar(0.751, 1.926, z + 0.196, 1.168, 1.926, z + 0.144, 0.015, SHADE),
      bar(1.168, 1.926, z + 0.144, 1.168, 1.629, z + 0.144, 0.015, SHADE), bar(0.779, yBelt + 0.093, z - 0.013, 0.432, yBelt + 0.286, z - 0.094, 0.014, DARK),
      box(0.702, 0.031, 0.042, 0.606, yBelt + 0.13, z - 0.047, DARK, 0, 0, 0.084), box(0.169, 0.067, 0.098, 1.01, yRoof + 0.055, z - 0.52, INT.AMBER)]));
  const z2 = zB - 1.481, z3 = zB - 0.736;
  hull.push(box(2.348, 1.413, 1.488, 0, 2.065, z3, PAINT), box(2.374, 0.093, 1.489, 0, 2.821, z3, PAINT2),
    roadWheel(def.wheelRadius, 0.401).rotateZ(Math.PI / 2).translate(0, 3.067, z3), box(0.071, 0.042, 1.226, 0, 3.319, z3, PAINT),
    ...mirror([box(0.069, 1.092, 1.159, 1.186, 2.133, z3, DARK), ...rows(14, (y) => box(0.066, 0.024, 1.119, 1.206, 1.649 + y * 0.074, z3, SHADE)),
      ...[-0.56, -0.199, 0.199, 0.56].map((z4) => box(0.063, 1.141, 0.051, 1.239, 2.139, z3 + z4, PAINT2)),
      box(0.466, 0.14, 0.181, 0.888, 1.416, z2 + 0.103, PAINT2)]));
  if (!isHurricane) {
    hull.push(...mirror([...lockerBox(0.817, 1.862, 1.737, 0.671, 0.831, 0.473), box(0.772, 0.153, 0.529, 0.728, 1.463, 1.737, PAINT2),
      bar(1.04, 1.534, 1.624, 1.04, 2.651, 1.624, 0.052, PAINT2), box(0.199, 0.171, 0.206, 1.04, 2.588, 1.624, PAINT)]));
  }
  return { ...spec, lamps: [0.86, 1.774, z + 0.193], wheel: roadWheel(def.wheelRadius, 0.442),
    scheme: { base: [isHurricane ? 0x667154 : isVampa4 ? 0xd7be91 : 0xc3a375], belly: isHurricane ? 0x45523e : isVampa4 ? 0xb69f76 : 0x997c59, panels: true } };
}

/** MRT-53 mobile radar: 6×6 cab-over, the radar face turning on its turntable, generator trailer behind. */
export function radarTruckModel(def) {
  const o = { zB: 2.547, zF: 4.418, yB: 1.583, yF: 1.767, yBelt: 2.428, yRoof: 3.443, w: 2.419, rake: 0.389, split: true, door: [2.746, 3.899],
    windowBorder: 0.131, windowCap: 0.132, pillar: 0.108 };
  const spec = fitCab(def, o);
  cabRoofFittings(spec, o);
  spec.hull.push(...runningGear(def, -4.365, 4.279, 1.164), ...rearEnd(-4.334, 1.099, 1.172), box(0.26, 0.215, 0.431, 0, 1.028, -4.427, SHADE),
    box(2.394, 0.194, 6.783, 0, 1.499, -0.928, PAINT), box(2.61, 0.283, 0.388, 0, 1.374, 4.395, PAINT2), box(1.655, 0.368, 0.19, 0, 1.132, 4.39, PAINT, 0.471),
    box(1.281, 0.316, 0.072, 0, 2.038, 4.446, DARK), ...rows(12, (x) => box(0.031, 0.314, 0.031, (x - 5.5) * 0.101, 2.039, 4.497, PAINT2)),
    box(0.471, 0.144, 0.496, 0, 1.41, 4.399, PAINT2), ...rows(6, (y) => box(0.714, 0.026, 0.053, 0, 1.063 + y * 0.046, 4.511 + y * 0.021, SHADE)),
    ...mirror([box(0.362, 0.473, 1.412, 1.077, 1.601, 3.22, PAINT), box(0.044, 0.861, 0.688, 0.933, 2.348, 1.977, DARK),
      ...rows(7, (y) => box(0.051, 0.036, 0.637, 0.95, 2.047 + y * 0.091, 1.977, PAINT2)), bar(1.182, 2.438, 4.409, 1.182, 3.434, 4.012, 0.041, SHADE),
      bar(0.063, 2.438, 4.409, 0.063, 3.434, 4.012, 0.034, SHADE), bar(0.048, 2.467, 4.417, 1.175, 2.467, 4.417, 0.037, SHADE),
      bar(0.164, 3.396, 4.052, 0.831, 2.501, 4.424, 0.022, DARK)]),
    box(1.847, 1.326, 1.056, 0, 2.247, 2.012, PAINT2), box(1.561, 0.644, 0.954, 0, 1.917, 0.995, PAINT),
    ...rows(5, (x) => box(0.178, 0.061, 0.121, (x - 2) * 0.426, 3.501, 3.834, INT.AMBER)), cyl(0.833, 0.949, 0.435, 24, 0, 1.803, -1.457, SHADE),
    cyl(0.941, 0.941, 0.104, 24, 0, 2.049, -1.457, PAINT),
    ...mirror([tubeZ(0.135, 0.135, 4.511, 4.626, 0.882, 1.392, 16, DARK), tubeZ(0.092, 0.092, 4.61, 4.637, 0.882, 1.392, 16, INT.LAMP),
      tubeZ(0.074, 0.074, 4.545, 4.622, 1.129, 1.392, 14, INT.AMBER), box(0.179, 0.159, 0.226, 0.537, 1.426, 4.625, PAINT),
      bar(0.244, 1.887, 4.521, 0.441, 2.208, 4.522, 0.028, PAINT), box(0.422, 0.072, 0.847, 1.071, 1.414, 3.107, PAINT2),
      box(0.111, 0.437, 0.17, 1.152, 3.357, 2.712, PAINT), cyl(0.009, 0.017, 3.782, 7, 1.152, 5.416, 2.712, DARK),
      tubeX(0.326, 0.315, 1.042, 2.016, 2.113, 20, PAINT), ...lockerBox(0.924, 1.081, 1.176, 0.591, 0.608, 1.042),
      ...lockerBox(0.913, 1.901, -3.712, 0.557, 0.626, 0.91),
      ...[0.315, -3.987].flatMap((z) => [box(0.351, 0.784, 0.267, 1.245, 1.288, z, PAINT2), cyl(0.094, 0.101, 0.928, 12, 1.323, 0.846, z, SHADE),
        cyl(0.214, 0.237, 0.067, 12, 1.323, 0.381, z, PAINT), bar(0.771, 1.226, z, 1.325, 0.432, z, 0.035, PAINT2)])]));
  const add = (geo) => place(geo, 0, 2.271, 0.212, -0.152);
  const geos = [box(1.797, 0.295, 1.099, 0, 0.085, 0, PAINT), box(0.763, 0.943, 0.608, 0, 0.506, 0, PAINT2), add(box(3.232, 3.491, 0.337, 0, 0, 0, PAINT2)),
    add(box(3.129, 3.378, 0.069, 0, 0, 0.187, 0xe0cdb3)), add(box(3.385, 0.433, 0.327, 0, 2.053, 0.03, PAINT))];
  for (const s of SIDES) {
    geos.push(add(box(0.108, 0.374, 0.139, s * 1.318, 1.794, 0, SHADE)), box(0.222, 0.787, 0.333, s * 0.765, 0.42, 0.066, PAINT),
      bar(s * 0.78, 0.186, -0.377, s * 1.501, 3.802, -0.214, 0.074, PAINT2), bar(s * 0.774, 0.117, 0.316, s * 1.511, 1.312, 0.183, 0.069, STEEL),
      ...rows(8, (y) => add(box(0.105, 0.13, 0.154, s * 1.599, -1.454 + y * 0.41, 0.116, SHADE))));
  }
  const trailer = [box(2.21, 0.178, 3.684, 0, 0.911, -7.597, PAINT2), box(1.618, 1.123, 3.434, 0, 1.556, -7.6, PAINT),
    box(1.72, 0.087, 3.506, 0, 2.14, -7.6, PAINT2), tubeX(0.09, 2.131, 0, 0.5, -7.75, 12, DARK), box(0.22, 0.147, 0.273, 0, 0.951, -4.683, STEEL),
    ...mirror([bar(0, 0.95, -4.625, 0.807, 0.924, -5.945, 0.071, DARK), roadWheel(0.5, 0.316).translate(1.021, 0.5, -7.75),
      box(0.514, 0.086, 1.437, 1.009, 1.075, -7.75, PAINT), box(0.059, 0.971, 1.444, 0.828, 1.592, -8.481, PAINT2),
      box(0.079, 0.09, 0.225, 0.862, 1.625, -8.926, SHADE), ...rows(9, (y) => box(0.053, 0.047, 1.167, 0.827, 1.218 + y * 0.081, -6.681, SHADE))])];
  return { ...spec, trailer, spinners: [{ mount: -1, pos: [0, 2.105, -1.457], rate: 0.9, geos }], wheel: roadWheel(def.wheelRadius, 0.457),
    scheme: { base: [0xd6bfa2], belly: 0xad9476, panels: true }, lamps: [0.882, 1.39, 4.64] };
}

/** Hurricane: tractor with the launcher semi-trailer and its two large rounds. */
export function missileTruckModel(def) {
  const spec = armouredCab(def);
  spec.hull.push(...runningGear(def, -4.033, 3.866, 1.145), ...fuelTank(0.916, 1.013, -0.49, 1.381, 0.308),
    ...lockerBox(-0.912, 1.043, -0.562, 0.529, 0.462, 1.38), box(2.343, 0.131, 3.323, 0, 1.379, -2.452, PAINT2),
    cyl(0.622, 0.715, 0.124, 20, 0, 1.498, -2.45, DARK), box(2.338, 0.117, 2.297, 0, 1.365, -0.209, PAINT), box(0.692, 0.441, 0.831, 0, 1.608, -0.049, SHADE),
    ...mirror([box(0.598, 0.076, 2.952, 1.019, 1.336, 2.251, PAINT2)]));
  const parts = [box(0.836, 0.171, 0.78, 0, 1.56, -2.45, DARK), box(2.503, 0.195, 3.197, 0, 1.691, -2.451, PAINT2),
    box(2.521, 0.357, 7.719, 0, 1.438, -7.796, PAINT), box(2.606, 0.196, 0.208, 0, 1.283, -11.621, SHADE), box(2.543, 2.039, 0.09, 0, 2.624, -3.497, PAINT),
    box(2.177, 1.403, 2.227, 0, 2.475, -2.301, PAINT), box(2.251, 0.083, 2.313, 0, 3.2, -2.301, PAINT2), box(1.816, 0.539, 1.866, 0, 3.404, -2.302, PAINT),
    tubeX(0.189, 2.471, 0, 1.8, def.mounts[0].pos[2], 16, PAINT2)];
  for (const z of [-11.148, -10.15, -9.152]) {
    parts.push(tubeX(0.081, 2.087, 0, 0.471, z, 12, DARK), box(0.884, 0.625, 0.526, 0, 0.976, z, SHADE),
      ...SIDES.map((s) => roadWheel(0.471, 0.434).translate(s * 1.018, 0.471, z)));
  }
  for (const s of SIDES) {
    parts.push(box(0.117, 2.056, 8.163, s * 1.253, 2.628, -7.565, PAINT), box(0.112, 0.106, 8.179, s * 1.279, 3.637, -7.566, PAINT2),
      box(0.197, 0.85, 0.275, s * 1.145, 1.062, -4.457, SHADE), box(0.364, 0.102, 0.412, s * 1.145, 0.641, -4.457, PAINT2),
      box(1.277, 2.043, 0.117, s * 0.643, 2.631, -11.62, PAINT), box(0.043, 1.973, 0.059, s * 0.135, 2.622, -11.702, STEEL),
      ...rows(3, (y) => box(1.201, 0.055, 0.046, s * 0.65, 1.971 + y * 0.636, -11.693, PAINT2)),
      ...rows(25, (z) => box(0.031, 0.058, 0.398, s * 1.269, 1.542, -1.148 - z * 0.43, z % 2 ? LAMP_WHITE : TAIL_RED)),
      ...rows(10, (y) => box(0.044, 0.044, 1.227, s * 1.098, 2.059 + y * 0.091, -2.972, SHADE)),
      ...rows(4, (z) => tubeX(0.124, 0.049, s * 1.103, 2.811, -1.703 - z * 0.273, 14, DARK)));
    for (const z of [-5.367, -9.986]) {
      parts.push(box(0.035, 1.799, 1.035, s * 1.319, 2.598, z, PAINT2), box(0.043, 1.736, 0.943, s * 1.338, 2.601, z, PAINT),
        box(0.092, 0.205, 0.065, s * 1.379, 2.58, z + 0.352, SHADE));
    }
  }
  const pitch = [box(2.223, 0.143, 6.773, 0, -0.143, 3.371, LAMP_WHITE), ...rows(7, (z) => box(2.332, 0.096, 0.128, 0, -0.05, 0.316 + 1.023 * z, PAINT2))];
  const rounds = SIDES.map((s) => [tubeZ(0.526, 0.526, 0, def.mounts[0].barrel, s * 0.6, 0.55, 24, PAINT),
    ...[0, 1.526, 4.125, 5.732, def.mounts[0].barrel - 0.096].map((z0) => tubeZ(0.552, 0.552, z0, z0 + 0.096, s * 0.6, 0.55, 24, PAINT2))]);
  const covers = SIDES.map((s) => ({ side: s, pos: [s * 1.288, 1.517, 2.844],
    geos: [box(1.298, 0.094, 8.183, -s * 0.644, 0, 0, PAINT), ...rows(16, (z) => box(1.21, 0.032, 0.078, -s * 0.642, 0.057, -3.83 + z * 0.511, PAINT2))] }));
  return { ...spec, trailer: parts, mounts: { 0: { yaw: [tubeX(0.204, 2.36, 0, 0, 0, 16, DARK)], pitch, rounds, covers } } };
}
