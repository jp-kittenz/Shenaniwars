import { fitCab, INT } from './cabs.js';
import { side, PAINT, box, PAINT2, tubeX, STEEL, DARK, mirror, tubeZ, cyl, RUBBER, tessellatePaint } from './kit.js';
import { cabRoofFittings, roadWheel } from './pampalona-light.js';
import { runningGear, rearEnd, lockerBox } from './trucks.js';
import { tracks } from './armour.js';
import { bar } from './pampalona.js';

/**
 * The Pampalona rocket launchers (wheeled and tracked) and the ambulance.
 */

const SIDES = [-1, 1];
const TAIL_RED = 0xa62b27;
const SHADE = 0x454943;
const POD_GREEN = 0x515a3b;
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const WOODLAND = { base: [0x845643, 0x45513a, 0x34363a, 0x60734e, 0x515f42, 0x684739], belly: 0x393c33, scale: 1.132, panels: true };
const SAND = { base: [0xd7bf8e], belly: 0xab9065, panels: true };

/** Three-seat armoured launcher cab, on wheels (PiM142) or tracks (PiM270). */
function launcherCab(def, wheeled, sand) {
  const z = wheeled ? 3.454 : 3.322, zB = wheeled ? 1.749 : 1.553, yF = wheeled ? 1.517 : 1.214, y = wheeled ? 2.265 : 2.006, yRoof = wheeled ? 2.979 : 2.764,
    w = wheeled ? 2.244 : 2.98;
  const o = { zB, zF: z, yB: yF - 0.134, yF, yBelt: y, yRoof, w, rake: wheeled ? 0.307 : 0.418, split: wheeled ? true : 3,
    door: [zB + (wheeled ? 0.245 : 0.36), z - (wheeled ? 0.46 : 0.503)], windowBorder: wheeled ? 0.229 : 0.183, windowSill: 0.157, windowCap: 0.238,
    pillar: 0.106, armoured: true };
  const spec = fitCab(def, o, { wheelR: 0.166, wheelUp: 0.391, tilt: 0.541 }), parts = spec.hull;
  for (const s of SIDES) {
    const x2 = s * (w / 2 - 0.025);
    parts.push(side([[o.door[1], y], [o.door[1], yRoof], [z - o.rake, yRoof], [z, y]], 0.067, PAINT, x2),
      box(0.047, 0.07, 0.144, x2, y - 0.121, z - 0.228, PAINT2),
      ...rows(3, (z2) => tubeX(0.019, 0.063, x2 + s * 0.018, y + 0.045, z - 0.105 - z2 * 0.11, 8, STEEL)));
  }
  cabRoofFittings(spec, o);
  for (const door of spec.cabin.doors) {
    const x2 = door.side * 0.061, z2 = o.door[1] - o.door[0], y3 = y - door.y;
    door.geo.push(box(0.064, 0.053, z2 - 0.085, x2, y3 - 0.04, -z2 / 2, PAINT2),
      ...[0.177, 0.623].map((y4) => box(0.072, 0.141, 0.091, door.side * 0.083, y4, -0.046, PAINT2)),
      box(0.037, 0.056, 0.203, door.side * 0.102, 0.51, -z2 + 0.169, DARK));
  }
  const rx = Math.atan2(o.rake, yRoof - y);
  for (const x2 of wheeled ? [-0.512, 0.512] : [-0.932, 0, 0.932]) {
    const w2 = wheeled ? 0.958 : 0.889, size = wheeled ? 1 : sand ? 2 : 4;
    for (let j = 0; j < size; j++) {
      const y3 = wheeled ? 0.565 : (sand ? 0.145 : 0.134) + j * (sand ? 0.414 : 0.157);
      parts.push(box(w2, wheeled ? 0.132 : sand ? 0.055 : 0.084, 0.088, x2, y + y3, z + 0.026 - y3 * Math.tan(rx), sand ? PAINT2 : PAINT, -rx));
    }
    parts.push(bar(x2 - 0.302, y + 0.143, z - 0.022, x2 + 0.106, yRoof - 0.127, z - o.rake + 0.107, 0.013, DARK));
  }
  const x = wheeled ? 0.861 : 1.144, y2 = wheeled ? 1.134 : 1.609, z0 = z + 0.158;
  parts.push(box(w, 0.137, 0.22, 0, yRoof - 0.044, z - o.rake, PAINT2), box(0.877, 0.062, 0.78, 0.479, yRoof + 0.101, zB + 0.688, PAINT2),
    box(0.771, 0.041, 0.684, 0.479, yRoof + 0.146, zB + 0.688, PAINT),
    side([[z - 0.395, yF - 0.122], [z + 0.164, yF - 0.098], [z + 0.222, y - 0.251], [z, y - 0.196]], w - 0.096, PAINT),
    ...mirror([box(0.514, 0.226, 0.114, x, y2, z0, PAINT2),
      ...[-0.11, 0.066].flatMap((x2) => [tubeZ(0.081, 0.081, z0 + 0.036, z0 + 0.082, x + x2, y2, 14, DARK),
        tubeZ(0.054, 0.054, z0 + 0.074, z0 + 0.098, x + x2, y2, 14, INT.LAMP)]),
      tubeZ(0.05, 0.05, z0 + 0.04, z0 + 0.094, x + 0.203, y2, 12, INT.AMBER), box(0.118, 0.129, 0.17, w / 2 - 0.179, yRoof + 0.074, zB + 0.131, PAINT2),
      cyl(0.009, 0.015, wheeled ? 0.451 : sand ? 0.833 : 1.411, 7, w / 2 - 0.179, yRoof + (wheeled ? 0.35 : sand ? 0.535 : 0.82), zB + 0.131, DARK)]));
  if (wheeled) {
    parts.push(box(2.236, 0.243, 0.274, 0, 1.133, 3.48, PAINT), box(0.873, 0.422, 0.061, 0, 1.717, 3.664, SHADE),
      ...rows(6, (y3) => box(0.866, 0.029, 0.051, 0, 1.536 + y3 * 0.069, 3.704, PAINT2)), box(0.057, 0.426, 0.059, 0, 1.715, 3.731, PAINT),
      ...mirror([side([[1.759, 1.443], [2.049, 1.246], [2.791, 1.246], [3.121, 0.986], [3.383, 1.297], [3.383, 1.471]], 0.378, PAINT, 0.933),
        box(0.561, 0.093, 0.526, 0.814, 1.303, 3.28, PAINT2), box(0.122, 0.09, 0.139, 0.928, 2.993, 1.901, PAINT2),
        box(0.253, 0.113, 0.461, 0.808, 1.355, 3.43, PAINT), box(0.267, 0.068, 0.639, 1.096, 1.276, 2.51, SHADE),
        box(0.077, 0.392, 0.078, 1.104, 1.468, 2.908, PAINT2), box(0.218, 0.084, 0.093, 0.78, 3.036, 3.042, INT.AMBER)]));
  }
  else {
    parts.push(box(2.948, 0.14, 0.192, 0, 1.244, 3.478, PAINT2), ...[1.941, 2.733].map((z2) => box(0.062, 0.142, 0.063, 0.816, 2.934, z2, PAINT2)),
      tubeZ(0.027, 0.027, 1.923, 2.752, 0.816, 3.007, 9, PAINT2));
  }
  return { ...spec, lamps: [x, y2, z0 + 0.104] };
}

/** Tracked carrier behind the cab. */
function trackedLauncherHull(sand) {
  return [side([[-3.461, 0.914], [-3.461, 1.072], [-0.177, 1.072], [0.139, 1.201], [3.479, 1.201], [3.396, 0.884], [2.864, 0.474], [-2.784, 0.474]], 2.176,
      PAINT2),
    box(3.078, 0.126, 6.924, 0, 0.986, 0.018, PAINT), box(2.971, 0.163, 3.373, 0, 1.124, 1.786, PAINT), box(2.811, 0.928, 0.991, 0, 1.653, 1.033, PAINT),
    box(2.859, 0.081, 1.005, 0, 2.143, 1.031, PAINT2), box(0.798, 0.052, 0.676, -0.863, 2.198, 1.034, PAINT),
    box(0.058, 0.811, 0.763, -1.412, 1.691, 1.011, DARK), ...rows(10, (z) => box(0.049, 0.795, 0.027, -1.45, 1.693, 0.665 + z * 0.076, SHADE)),
    box(0.052, 0.773, 0.816, 1.423, 1.693, 1.045, PAINT2), box(0.043, 0.661, 0.683, 1.455, 1.691, 1.046, PAINT),
    ...SIDES.map((s) => bar(1.483, 1.39, 1.046 + s * 0.32, 1.483, 1.992, 1.046 - s * 0.32, 0.021, PAINT2)),
    ...mirror([...tracks({ x: 1.293, w: 0.514, zs: [-2.164, -1.326, -0.294, 0.527, 1.563, 2.382], r: 0.314, zRear: -2.921, zFront: 3.117, top: 0.896,
        sprY: 0.614, idlY: 0.586, rollers: [-1.614, 0.103, 1.724], hullY: 0.92, front: true, exposed: true, openLoop: true }),
      box(0.08, 0.156, 6.917, 1.521, 0.959, 0.019, PAINT2), box(0.217, 0.115, 0.074, 1.313, 0.981, -3.456, TAIL_RED),
      box(0.183, 0.113, 0.127, 1.421, 1.287, 1.651, TAIL_RED), ...rows(9, (z) => tubeX(0.025, 0.033, 1.562, 0.969, -3.146 + z * 0.757, 7, SHADE)),
      ...(sand ? [box(0.325, 0.137, 0.266, 1.321, 2.202, 1.327, PAINT), bar(1.454, 1.313, 0.719, 1.454, 2.16, 1.304, 0.037, SHADE)] : [])])];
}

/** 6×6 chassis and flat deck behind the cab. */
function wheeledLauncherHull(def) {
  return [...runningGear(def, -3.524, 3.262, 1.045), ...rearEnd(-3.496, 1.005, 1.101), box(2.234, 0.129, 3.914, 0, 1.285, -1.516, PAINT),
    box(2.118, 0.13, 1.654, 0, 1.247, 1.215, PAINT2), ...lockerBox(0.832, 1.046, 0.783, 0.607, 0.492, 1.158),
    ...lockerBox(-0.822, 1.05, 0.755, 0.611, 0.467, 1.184), ...lockerBox(-0.548, 1.725, 0.792, 0.922, 0.725, 0.647),
    box(1.955, 0.871, 0.316, 0, 1.756, 1.512, PAINT2), tubeX(0.195, 0.448, 1.008, 1.785, 1.497, 16, PAINT),
    ...mirror([box(0.567, 0.079, 1.345, 0.968, 1.255, 2.239, PAINT), box(0.502, 0.074, 2.758, 1.006, 1.237, -1.949, PAINT2),
      box(0.521, 0.722, 0.071, 1.004, 0.851, -3.338, RUBBER), box(0.168, 0.214, 2.948, 1.091, 1.07, -0.134, PAINT),
      ...[0.284, 0.659, 1.035].map((z) => tubeX(0.129, 0.234, 1.028, 0.755, z, 12, PAINT2)), bar(1.113, 1.273, 2.891, 1.113, 0.787, 3.105, 0.031, PAINT2),
      bar(1.113, 0.787, 3.105, 0.823, 1.111, 3.42, 0.031, PAINT2)]),
    cyl(0.119, 0.119, 1.483, 14, -0.989, 2.018, 1.48, PAINT), cyl(0.079, 0.079, 0.262, 14, -0.989, 2.86, 1.48, DARK)];
}

/** Launcher-loader on its turntable with two six-round pods. */
function rocketPod(def, wheeled, sand) {
  const mount = def.mounts[0], trunnion = mount.trunnion[2], x = wheeled ? 1.162 : 1.578, y = wheeled ? 0.897 : sand ? 1.184 : 1.251,
    z = wheeled ? 3.441 : sand ? 3.753 : 3.591;
  const yaw = [cyl(0.842, 0.908, wheeled ? 0.288 : 0.352, 28, 0, wheeled ? -0.236 : -0.253, 0, PAINT2),
    box(x * 1.69, 0.132, -trunnion + 1.183, 0, -0.116, (trunnion + 1.061) / 2, PAINT), tubeX(0.124, 2 * x - 0.047, 0, -0.012, trunnion, 16, SHADE)];
  const parts = [box(x * 2, 0.099, z + 0.178, 0, 0.002, (z - 0.178) / 2, PAINT2),
    ...mirror([side([[-0.234, 0.125], [-0.234, y - 0.106], [-0.123, y], [z, y], [z, 0.046], [-0.107, 0.046]], wheeled ? 0.441 : 0.296, PAINT,
        x - (wheeled ? 0.221 : 0.148)),
      ...[-0.071, z - 0.095].map((z2) => box(0.047, y - 0.146, 0.073, x, 0.526 * y, z2, PAINT2)),
      ...rows(3, (z2) => tubeX(0.034, 0.034, x + 0.013, y - 0.231, 0.061 + z2 * 0.165, 9, SHADE)), box(0.044, 0.081, 0.171, x + 0.014, 0.183, z - 0.49, PAINT2)])];
  const size = wheeled ? [0] : [-0.65, 0.65];
  for (const x2 of size) {
    parts.push(box(1.164, 0.866, z + 0.018, x2, 0.536, (z - 0.046) / 2, POD_GREEN));
    for (const z2 of [-0.048, z - 0.055]) parts.push(box(1.183, 0.921, 0.048, x2, 0.528, z2, SHADE));
  }
  for (const [x2, y2] of mount.muzzles) {
    for (const [z0, step] of [[-0.062, -1], [z - 0.039, 1]]) {
      const add = (r0, z1, color) => tubeZ(r0, r0, z0 + step * z1 - 0.021, z0 + step * z1 + 0.021, x2, y2, 16, color);
      parts.push(add(0.146, 0.008, PAINT2), add(0.122, 0.033, DARK), add(0.086, 0.054, POD_GREEN));
    }
  }
  if (wheeled) {
    for (const x2 of [-0.33, 0, 0.33]) parts.push(tubeZ(0.159, 0.159, -0.021, z - 0.041, x2, 0.852, 14, POD_GREEN));
    parts.push(...mirror([box(0.146, 0.157, mount.barrel, 0.734, y + 0.013, mount.barrel / 2, PAINT2),
        ...rows(4, (z2) => box(0.076, 0.728, 0.071, 1.174, 0.477, 0.169 + z2 * 0.948, PAINT2)),
        ...rows(3, (z2) => box(0.063, 0.601, 0.816, 1.169, 0.463, 0.652 + z2 * 0.945, PAINT))]),
      box(1.548, 0.163, 0.131, 0, y + 0.022, mount.barrel - 0.062, PAINT), box(0.564, 0.243, 0.83, 0, 1.073, 1.513, PAINT),
      ...[0.42, 1.907, 2.966].map((z2) => box(1.583, 0.077, 0.104, 0, 1.013, z2, PAINT)));
  } else if (parts.push(box(x * 2, 0.132, z + 0.134, 0, y - 0.061, (z - 0.134) / 2, PAINT), box(0.422, y - 0.021, z + 0.196, 0, y / 2, (z - 0.196) / 2, PAINT),
    box(0.383, 0.781, 0.135, 0, 0.497, -0.196, PAINT2),
    ...mirror([box(0.291, 0.147, 0.081, 1.375, 0.103, -0.203, PAINT2), box(0.116, 0.067, 0.042, 1.395, 0.105, -0.264, TAIL_RED)]),
    box(0.273, 0.114, 0.147, 0, y - 0.07, z + 0.036, PAINT2), box(0.239, 0.072, mount.barrel - 0.292, 0, y + 0.022, mount.barrel / 2 + 0.146, PAINT2),
    box(0.357, 0.173, mount.barrel - z, 0, y - 0.145, (mount.barrel + z) / 2, PAINT)),
  sand) for (const s of SIDES) {
    parts.push(...[0.289, 2.814].map((z2) => box(0.655, 0.046, 0.472, s * 0.863, y + 0.02, z2, PAINT2)),
      box(0.064, y - 0.022, 0.069, s * x, y / 2, z - 0.516, PAINT2), box(0.248, 0.137, 0.511, s * 0.803, -0.048, 3.235, SHADE));
  }
  return { yaw, pitch: parts };
}

/** The tracked and wheeled rocket artillery: one pod, two chassis. */
export function rocketLauncherModel(def) {
  const wheeled = def.key === 'pim142', sand = def.key === 'pim270a2', spec = launcherCab(def, wheeled, sand), mount = rocketPod(def, wheeled, sand);
  spec.hull.push(...(wheeled ? wheeledLauncherHull(def) : trackedLauncherHull(sand)));
  if (sand) for (const geos of [spec.hull, ...spec.cabin.doors.map((door) => door.geo), mount.yaw, mount.pitch]) tessellatePaint(geos, 0.231);
  return { ...spec, scheme: wheeled ? SAND : sand ? WOODLAND : { base: [0x607851], belly: 0x45543d, panels: true },
    wheel: wheeled ? roadWheel(def.wheelRadius, 0.404) : undefined, mounts: { 0: mount } };
}

/** PiM997A3 ambulance: two-door 4×4 with the tall box body, red crosses and rear doors. */
export function ambulanceModel(def) {
  const o = { zB: 0.019, zF: 1.469, yB: 0.516, yF: 0.661, yBelt: 1.319, yRoof: 1.966, w: 2.107, split: true, rake: 0.143, pillar: 0.082, windowBorder: 0.187,
    windowSill: 0.094, windowCap: 0.133, door: [0.137, 1.174] };
  const spec = fitCab(def, o, { only: [0, 1], wheelR: 0.161, wheelUp: 0.411, tilt: 0.527 });
  cabRoofFittings(spec, o);
  const hull = spec.hull, paleGrey = 0xecece0;
  for (const door of spec.cabin.doors) {
    const x = door.side * 0.051;
    door.geo.push(box(0.041, 0.578, 0.911, x, 0.331, -0.517, PAINT2), box(0.045, 0.486, 0.813, x * 1.23, 0.336, -0.517, PAINT),
      ...SIDES.map((s) => bar(x * 1.735, 0.119, -0.517 + s * 0.371, x * 1.735, 0.562, -0.517 - s * 0.371, 0.022, PAINT2)));
  }
  hull.push(...runningGear(def, -2.429, 2.211, 0.551),
    ...mirror([side([[1.161, 0.524], [1.317, 0.904], [1.982, 0.989], [2.227, 0.765], [2.369, 0.781], [2.157, 1.162], [1.388, 1.238], [1.147, 1.112]], 0.213,
        PAINT, 0.992),
      box(0.099, 0.127, 0.942, 0.98, 1.201, 1.723, PAINT2, 0.126), box(0.127, 0.092, 1.094, 0.985, 0.513, 0.58, PAINT2),
      tubeZ(0.034, 0.034, -2.369, -0.049, 1.099, 2.48, 10, PAINT2), box(0.194, 0.086, 0.072, 0.857, 1.252, 2.178, PAINT2),
      box(0.064, 0.128, 0.099, 1.129, 1.232, -0.258, PAINT2), box(0.066, 0.055, 0.624, 1.128, 1.175, -1.623, PAINT2)]),
    side([[1.387, 0.644], [1.387, 1.347], [2.273, 1.259], [2.542, 1.125], [2.542, 0.797]], 1.308, PAINT), box(0.822, 0.04, 0.586, 0, 1.324, 1.873, DARK, 0.098),
    ...rows(12, (y) => box(0.787, 0.018, 0.022, 0, 1.371 - y * 0.0046, 1.631 + y * 0.045, SHADE, 0.098)), box(1.317, 0.384, 0.057, 0, 0.961, 2.542, PAINT2),
    ...rows(7, (x) => box(0.061, 0.254, 0.037, (x - 3) * 0.113, 0.954, 2.576, DARK)), box(2.136, 0.084, 0.114, 0, 0.759, 2.524, DARK),
    box(1.415, 0.221, 2.542, 0, 0.686, -1.222, PAINT2), box(2.237, 0.15, 2.517, 0, 2.463, -1.173, PAINT),
    side([[-2.492, 2.431], [-2.338, 2.712], [0.131, 2.812], [1.093, 2.694], [1.652, 2.423]], 2.239, PAINT), box(2.231, 0.381, 1.673, 0, 2.241, 0.797, PAINT),
    box(2.093, 0.094, 1.665, 0, 2.029, 0.798, PAINT2), box(2.082, 0.321, 0.084, 0, 2.248, 1.638, PAINT2), box(0.326, 0.308, 0.023, 0, 2.238, 1.691, paleGrey),
    box(0.301, 0.084, 0.029, 0, 2.238, 1.709, TAIL_RED), box(0.088, 0.281, 0.034, 0, 2.238, 1.709, TAIL_RED), box(1.467, 0.066, 0.297, 0, 0.54, -2.605, SHADE),
    box(0.315, 0.035, 0.481, 0, 2.382, -1.513, INT.LAMP));
  spec.cabin.ownBay = true;
  for (const x of SIDES) {
    const x2 = x * 1.086;
    hull.push(side([[1.292, 1.038], [1.292, 1.341], [2.23, 1.243], [2.54, 1.131], [2.54, 0.781], [2.245, 0.781], [2.036, 1.054]], 0.429, PAINT, x * 0.858),
      tubeZ(0.108, 0.108, 2.531, 2.612, x * 0.521, 0.952, 14, DARK), tubeZ(0.076, 0.076, 2.604, 2.622, x * 0.521, 0.952, 14, INT.LAMP),
      box(0.179, 0.158, 0.097, x * 0.914, 1.027, 2.523, PAINT2), tubeZ(0.06, 0.06, 2.557, 2.593, x * 0.914, 1.026, 12, INT.AMBER),
      side([[-2.478, 1.134], [-2.478, 2.489], [0.049, 2.489], [0.049, 0.525], [-0.973, 0.525], [-1.251, 1.051], [-2.057, 1.051], [-2.23, 0.917]], 0.119, PAINT,
        x * 1.064),
      box(0.337, 0.309, 2.519, x * 0.864, 0.912, -1.212, PAINT2), box(0.052, 0.059, 2.492, x2 * 1.025, 1.312, -1.204, PAINT2),
      box(0.037, 0.976, 0.987, x * 1.136, 1.896, -1.235, paleGrey), box(0.029, 0.29, 0.947, x * 1.165, 1.896, -1.235, TAIL_RED),
      box(0.035, 0.946, 0.282, x * 1.165, 1.896, -1.235, TAIL_RED), box(0.317, 1.321, 0.112, x * 0.857, 1.727, -2.438, PAINT),
      box(0.427, 0.351, 0.095, x * 0.911, 0.843, -2.421, PAINT2), box(0.182, 0.103, 0.047, x * 0.911, 0.886, -2.481, TAIL_RED),
      box(0.072, 0.285, 0.201, x * 0.635, 0.682, -2.511, PAINT2));
    for (const y of [1.1, 1.7]) {
      hull.push(box(0.624, 0.081, 2.161, x * 0.628, y - 0.042, -1.235, 0x68705a), box(0.431, 0.075, 0.332, x * 0.618, y + 0.023, -0.379, 0xb8b8a4),
        ...[-0.187, 0.187].map((x4) => tubeZ(0.03, 0.03, -2.381, -0.089, x * 0.628 + x4, y - 0.084, 12, STEEL)),
        ...[-0.307, -1.282, -2.194].map((z) => box(0.728, 0.063, 0.066, x * 0.676, y - 0.103, z, SHADE)));
    }
    const x3 = -x * 0.342;
    spec.cabin.doors.push({ side: x, x: x * 0.705, y: 0.794, z: -2.497, open: -x * 1.546, seats: [2, 3, 4, 5],
      geo: [box(0.704, 1.602, 0.087, x3, 0.8, 0, PAINT), box(0.607, 1.434, 0.058, x3, 0.81, -0.049, PAINT2), box(0.548, 1.362, 0.036, x3, 0.806, -0.086, PAINT),
        box(0.417, 0.417, 0.023, x3, 1.107, -0.11, paleGrey), box(0.353, 0.112, 0.031, x3, 1.107, -0.128, TAIL_RED),
        box(0.114, 0.353, 0.035, x3, 1.107, -0.128, TAIL_RED), box(0.077, 0.213, 0.064, -x * 0.562, 0.568, -0.125, SHADE),
        ...[0.238, 1.351].map((y) => cyl(0.054, 0.054, 0.186, 10, 0, y, -0.044, SHADE))] });
  }
  tessellatePaint(hull, 0.304);
  return { ...spec, scheme: { base: [0x515b51, 0x464e40, 0x434d41, 0x565f52], belly: 0x33392e, scale: 1.57, panels: true },
    wheel: roadWheel(def.wheelRadius, 0.333), lamps: [0.521, 0.952, 2.625] };
}
