import { PAINT, PAINT2, TEAM, DARK, STEEL, RUBBER, box, cyl, tubeX, tubeZ, side, top, merge, runningGear, weldFloaters, weldGeometry } from './kit.js';

/**
 * The bodies of the three vehicles without a hand-built v14 model (scout car, battle tank, light tank): hull, running
 * gear and turret are derived from the vehicle's own definition (its half extents, wheels, seats and gun), and the
 * secondary mounts are kept from its earlier model.
 */

const AMBER = 0xf49c34, PANE = 0x486d78, LAMP_WHITE = 0xf7ebc0, SIDES = [-1, 1];

/** A road wheel with tread blocks, a rim and its bolts. */
function dressWheel(r, w) {
  const parts = [tubeX(r * 0.94, w, 0, 0, 0, 16, RUBBER), tubeX(r * 0.75, w + 0.028, 0, 0, 0, 14, DARK), tubeX(r * 0.61, w + 0.055, 0, 0, 0, 12, PAINT),
    tubeX(r * 0.43, w + 0.069, 0, 0, 0, 12, STEEL), tubeX(r * 0.26, w + 0.105, 0, 0, 0, 8, PAINT2)];
  for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8, cs = Math.cos(a), sn = Math.sin(a);
    parts.push(box(w * 1.055, r * 0.096, r * 0.27, 0, cs * r * 0.945, sn * r * 0.945, 0x2b2b28, a, i % 2 ? 0.18 : -0.18));
    if (!(i % 2)) parts.push(tubeX(0.023, w + 0.087, 0, cs * r * 0.508, sn * r * 0.508, 5, DARK));
  }
  return merge(parts);
}

/** Wheels with their axles, struts and mudguards; `y` is the underside of the body. */
function dressWheels(def, spec, y) {
  const wr = def.wheelRadius, x = Math.abs(def.wheels[0].pos[0]), w = Math.min(0.49, wr * 0.77);
  spec.wheel = dressWheel(wr, w);
  for (const z of new Set(def.wheels.map((wheel) => wheel.pos[2]))) {
    spec.hull.push(tubeX(0.104, x * 2, 0, wr, z, 8, DARK), tubeX(0.19, 0.41, 0, wr, z, 8, STEEL));
    for (const s of SIDES) {
      spec.hull.push(box(0.14, y - wr, 0.19, s * x * 0.61, (y + wr) / 2, z, DARK),
        side([[z - wr, 2 * wr], [z - 0.59 * wr, 2 * wr + 0.16], [z + 0.59 * wr, 2 * wr + 0.16], [z + wr, 2 * wr], [z + wr * 0.64, 2 * wr + 0.035],
          [z - wr * 0.64, 2 * wr + 0.035]], w + 0.16, PAINT2, s * (x - 0.052)));
    }
  }
}

/** Tracks with their links, the shelf over them and the side skirts; `y` is the hull's deck. */
function dressTracks(def, spec, y) {
  const parts = spec.hull, [hw, , hl] = def.half, x = Math.abs(def.wheels[0].pos[0]);
  const reach = hl - 0.91, n = Math.round(reach / 0.38) + 1, step = 2 * reach / (n - 1), w = 2 * (hw - x) + 0.045;
  const zs = Array.from({ length: n }, (_, i) => -reach + i * step), links = Math.floor(reach / 0.17), skirt = Math.min(0.69, y - 0.68);
  for (const s of SIDES) {
    parts.push(...runningGear({ x: s * x, w, zs, r: step * 0.484, zRear: 0.37 - hl, zFront: hl - 0.37, top: 1.02 }));
    for (let j = -links; j <= links; j++) for (const ly of [0.029, 1.016]) parts.push(box(w + 0.032, 0.052, 0.06, s * x, ly, 0.17 * j, 0x24241f));
    parts.push(box(w + 0.22, 0.105, 2 * hl - 0.26, s * (x - 0.05), 1.095, 0, PAINT2));
    for (let j = 0; j < n; j++) {
      const z0 = zs[j] - step * 0.48, z1 = z0 + step * 0.954;
      parts.push(side([[z0, 0.79], [z0 + 0.13, 0.675], [z1, 0.74], [z1, 0.69 + skirt], [z0, 0.69 + skirt]], 0.133, PAINT, s * (hw + 0.044)),
        box(0.156, 0.062, 0.19, s * (hw + 0.055), 0.61 + skirt, zs[j], STEEL),
        box(0.048, 0.058, step * 0.6, s * (hw + 0.115), 0.84, zs[j], j === 1 ? TEAM : PAINT2));
    }
  }
}

/** Bumper, headlights and indicators at (y, z); a radiator grille on wheeled vehicles. */
function dressFront(spec, hw, z, y, grille) {
  const parts = spec.hull;
  spec.lamps = [hw * 0.735 - 0.056, y, z + 0.108];
  parts.push(box(hw * 1.94, 0.18, 0.21, 0, y - 0.21, z - 0.033, DARK), box(0.68, 0.135, 0.24, 0, y - 0.195, z, STEEL));
  if (grille) {
    parts.push(box(hw * 0.98, 0.39, 0.12, 0, y + 0.04, z - 0.035, RUBBER));
    for (let i = -2; i <= 2; i++) parts.push(box(hw * 0.93, 0.034, 0.06, 0, y + 0.04 + i * 0.073, z + 0.028, STEEL));
    parts.push(box(0.16, 0.145, 0.045, 0, y + 0.04, z + 0.071, TEAM, 0, 0, 0.785));
  }
  for (const s of SIDES) {
    const x = s * hw * 0.735;
    parts.push(box(hw * 0.42, 0.235, 0.29, x, y, z - 0.098, PAINT2), box(0.304, 0.169, 0.065, x, y, z + 0.047, RUBBER),
      tubeZ(0.066, 0.053, z + 0.068, z + 0.097, x - s * 0.056, y, 8, LAMP_WHITE), box(0.059, 0.101, 0.04, x + s * 0.081, y, z + 0.083, AMBER),
      box(0.085, 0.205, 0.16, s * hw * 0.52, y - 0.22, z + 0.05, PAINT));
  }
}

/** A tank's hull: belly, sloped nose, side plates with stowage, engine louvres, driver's hatch and tow hooks. */
function dressArmour(def, spec) {
  const parts = spec.hull, [hw, hh, hl] = def.half, y = hh + def.ride, belly = 0.42, nose = def.faction === 'pampalona' ? 0.86 : 1.09, yNose = y - 0.49;
  const zf = hl - nose, len = zf + hl, zm = (zf - hl) / 2;
  parts.push(box(1.57 * hw, 0.22, 2 * hl - 0.62, 0, belly + 0.11, -0.31, PAINT2),
    side([[zf - 0.34, belly], [hl - 0.66, belly], [hl, yNose - 0.12], [hl, yNose + 0.14], [zf, y], [zf - 0.35, y]], hw * 1.86, PAINT),
    box(hw * 1.87, 0.128, len, 0, y - 0.065, zm, PAINT), box(hw * 1.81, y - belly - 0.04, 0.18, 0, (y + belly) / 2, 0.09 - hl, PAINT2));
  const n = Math.ceil(len / 0.86), step = len / n;
  for (const s of SIDES) {
    const x = s * hw;
    parts.push(box(0.376, y - 1.061, len + 0.162, x * 0.832, (y + 1.037) / 2, zm, PAINT2), box(0.19, y - belly - 0.12, len + 0.09, x * 0.737, (y + belly) / 2, zm, PAINT2));
    // side plates with their stowage straps
    for (let j = 0; j < n; j++) {
      const z0 = j * step - hl, z1 = z0 + step - 0.031, z = (z0 + z1) / 2;
      parts.push(side([[z0, y - 0.46], [z1 - 0.12, y - 0.46], [z1, y - 0.32], [z1, y - 0.04], [z0, y - 0.04]], hw * 0.27, PAINT, x * 0.866),
        box(0.07, 0.1, 0.32, x, y - 0.218, z, j === n - 2 ? TEAM : DARK), box(0.08, 0.035, 0.26, x, y - 0.196, z, STEEL));
    }
    // tail light, engine louvres, periscope
    parts.push(box(0.17, 0.12, 0.13, x * 0.85, y - 0.21, -hl, 0x992f24), box(0.42, 0.07, 0.68, x * 0.67, y, 0.61 - hl, DARK));
    for (let j = 0; j < 6; j++) parts.push(box(0.375, 0.043, 0.045, x * 0.67, y + 0.043, 0.36 - hl + j * 0.099, STEEL, -0.25));
    parts.push(box(0.31, 0.126, 0.26, x * 0.7, y + 0.037, zf - 0.22, PAINT2), box(0.236, 0.069, 0.045, x * 0.7, y + 0.054, zf - 0.082, PANE));
  }
  // splash board on the nose, tow hooks
  const slope = Math.atan2(0.35, nose), zs = hl - nose * 0.517;
  parts.push(box(hw * 1.259, 0.087, 0.165, 0, y - 0.176, zs, PAINT2, slope));
  for (const s of SIDES) {
    parts.push(box(0.17, 0.136, 0.21, s * hw * 0.527, y - 0.158, zs, STEEL, slope), box(0.116, 0.15, 0.195, s * hw * 0.746, yNose - 0.178, hl - 0.095, STEEL));
  }
  dressFront(spec, hw, hl, yNose, false);
}

/** A tank's turret, relative to its main gun's pivot, with rings under the guns that ride on it. */
function dressTurret(def) {
  const mount = def.mounts[0], pamp = def.faction === 'pampalona', x = def.half[0] * 0.764, z = Math.max(x * 0.76, mount.trunnion[2] + 0.06);
  const back = pamp ? x * 1.33 : x * 1.06, y = 0.494, y0 = Math.min(-0.06, def.half[1] - mount.pos[1] + 0.045);
  const yaw = [cyl(x * 0.79, x * 0.82, 0.18, 14, 0, y0, 0, DARK),
    top([[-x * 0.7, -back], [x * 0.7, -back], [x, -back * 0.66], [x, z * 0.42], [x * 0.38, z], [-x * 0.38, z], [-x, z * 0.42], [-x, -back * 0.66]], y0, y - y0, PAINT,
      pamp ? 0.82 : 0.69, [0, -0.084])];
  for (const s of SIDES) {
    // cheek armour, side bin with its lid, sight, smoke dischargers
    yaw.push(top([[s * 0.21, z + 0.058], [s * x * 0.58, z + 0.02], [s * x * 1.066, z * 0.29], [s * x, -0.21], [s * x * 0.44, -0.24]], y0 + 0.096, y - y0 - 0.174, PAINT2, 0.79, [0, -0.061]),
      box(x * 0.29, 0.35, back * 0.59, s * x * 0.892, y - 0.305, -back * 0.444, PAINT), box(x * 0.3, 0.063, back * 0.607, s * x * 0.892, y - 0.126, -back * 0.444, STEEL),
      box(0.064, 0.129, back * 0.19, s * x * 1.024, y - 0.284, -back * 0.444, TEAM), box(0.294, 0.233, 0.34, s * x * 0.47, y + 0.043, 0.095, PAINT2),
      box(0.219, 0.099, 0.045, s * x * 0.47, y + 0.059, 0.272, PANE), box(0.376, 0.171, 0.24, s * x * 0.774, y - 0.215, 0.36, STEEL));
    for (let j = 0; j < 3; j++) yaw.push(tubeZ(0.049, 0.054, 0.342, 0.642, s * (x * 0.666 + j * 0.117), y - 0.157 - j * 0.044, 7, DARK));
  }
  // bustle rack; commander's hatch, his sight and the aerial
  yaw.push(box(x * 1.39, 0.29, 0.36, 0, y - 0.255, 0.037 - back, DARK));
  for (let i = -2; i <= 2; i++) yaw.push(box(0.075, 0.356, 0.39, i * x * 0.316, y - 0.25, 0.03 - back, PAINT));
  const hx = -x * 0.34, hz = -back * 0.408;
  yaw.push(cyl(0.24, 0.272, 0.123, 10, hx, y + 0.042, hz, PAINT2), cyl(0.216, 0.215, 0.057, 10, hx, y + 0.121, hz, PAINT),
    box(0.235, 0.177, 0.17, x * 0.341, y + 0.078, hz, STEEL), box(0.172, 0.088, 0.044, x * 0.341, y + 0.097, hz + 0.09, PANE),
    cyl(0.046, 0.079, 0.178, 7, x * 0.477, y + 0.048, -back * 0.61, DARK), cyl(0.009, 0.016, 0.604, 5, x * 0.477, y + 0.422, -back * 0.61, STEEL));
  for (const m of def.mounts) {
    if (m.parent !== 0) continue;
    const [mx, my, mz] = m.pos.map((v, i) => v - mount.pos[i]);
    if (my > y) yaw.push(cyl(0.122, 0.178, my - y + 0.213, 9, mx, (my + y) / 2 - 0.067, mz, DARK));
  }
  // the gun: mantlet, thermal sleeve, bore evacuator, muzzle
  const r = 0.108, len = mount.barrel;
  const pitch = [tubeX(0.202, 0.458, 0, 0, 0, 10, STEEL), tubeZ(r * 1.76, r * 1.31, -0.11, len * 0.28, 0, 0, 10, PAINT2),
    tubeZ(r, r * 0.78, len * 0.26, len - 0.12, 0, 0, 10, STEEL), tubeZ(r * 1.25, r * 1.21, len * 0.39, len * 0.53, 0, 0, 10, PAINT),
    tubeZ(r * 1.18, r * 1.34, len - 0.23, len - 0.012, 0, 0, 10, DARK), tubeZ(r * 0.82, r * 0.82, len - 0.026, len, 0, 0, 10, 0x101213)];
  return { yaw, pitch };
}

/** The scout car's open body: chassis, bonnet, roll cage with its canopy, bumper bar; `y` is the frame's height. */
function dressOpenCar(def, spec, y) {
  const parts = spec.hull, [hw, , hl] = def.half, seat = def.seats[0].pos, zw = seat[2] + 0.594, yTop = seat[1] + def.ride + 1.31, belt = 1.346;
  const zFront = Math.max(hl, zw), bonnet = zFront - zw;
  for (const s of SIDES) {
    const x = s * hw * 0.86;
    parts.push(box(0.082, 0.082, hl + zw - 0.53, x, yTop, (zw - hl + 0.14) / 2, DARK), box(0.134, 0.268, hl + zw - 0.18, x, 0.817, (zw - hl + 0.18) / 2, PAINT),
      box(0.078, 1.328, 0.078, x, yTop - 0.613, zw - 0.204, STEEL, -0.295), box(0.07, 0.085, hl + zw - 0.48, x, 1.108, (zw - hl + 0.16) / 2, DARK));
    for (const z of [0.34 - hl, zw - 0.39]) parts.push(box(0.085, yTop - 0.66, 0.085, x, (yTop + 0.66) / 2, z, DARK));
  }
  for (const z of [0.34 - hl, zw - 0.39]) parts.push(box(1.77 * hw, 0.094, 0.091, 0, yTop - 0.013, z, STEEL));
  parts.push(box(1.79 * hw, 0.079, 0.69, 0, yTop + 0.04, zw - 0.724, PAINT2), box(1.78 * hw, 0.354, 0.18, 0, 1.17, zw, PAINT), box(1.81 * hw, 0.448, 0.115, 0, 0.873, 0.17 - hl, PAINT));
  // floor, bonnet with its louvres
  parts.push(box(hw * 1.669, 0.237, zFront + hl - 0.18, 0, y - 0.132, (zFront - hl) / 2, PAINT2),
    side([[zw - 0.043, y - 0.19], [zFront, y - 0.19], [zFront, belt - 0.192], [zw, belt - 0.023]], hw * 1.799, PAINT),
    box(hw * 0.936, 0.114, bonnet * 0.839, 0, belt - 0.108, zw + bonnet * 0.47, PAINT2, Math.atan2(0.169, bonnet)));
  for (let i = -2; i <= 2; i++) parts.push(box(0.045, 0.251, 0.049, i * hw * 0.153, belt - 0.348, zFront, DARK));
  dressFront(spec, hw, zFront, belt - 0.426, true);
  // chassis rails, tail lights, bumper bar
  for (const s of SIDES) {
    parts.push(box(0.174, 0.247, 2 * hl - 0.12, s * hw * 0.493, y - 0.302, 0, DARK), box(0.24, 0.098, 0.132, s * hw * 0.701, y - 0.091, 0.026 - hl, 0xb6311a),
      box(0.073, 0.694, 0.136, s * hw * 0.489, belt - 0.391, zFront + 0.135, DARK));
  }
  for (const dy of [0.147, 0.39]) parts.push(box(hw * 1.133, 0.052, 0.075, 0, belt - dy, zFront + 0.193, STEEL));
  // the gun stands on a bar across the cage
  const gun = def.mounts[0].pos;
  parts.push(box(hw * 1.77, 0.109, 0.19, 0, gun[1] + def.ride - 0.112, gun[2], DARK));
}

/** The dressed model of a ground vehicle; `model` is its earlier builder, which still gives the secondary mounts. */
export function dressVehicle(def, teamHex, model) {
  const pamp = def.faction === 'pampalona', mounts = { ...model(def, teamHex).mounts };
  const spec = {
    hull: [], mounts,
    scheme: { base: pamp ? [0xb09b70, 0x8a7855, 0x655d49] : [0x697451, 0x515c40, 0x394334], belly: 0x343833, scale: 1.74, seed: pamp ? 23 : 11, panels: true },
  };
  if (def.openSeats) {
    dressWheels(def, spec, 0.68);
    dressOpenCar(def, spec, 0.68);
  } else {
    const y = def.half[1] + def.ride, [gx, gy, gz] = def.mounts[0].pos, h = gy + def.ride;
    dressTracks(def, spec, y);
    dressArmour(def, spec);
    mounts[0] = dressTurret(def);
    // the turret's neck
    if (h > y) spec.hull.push(cyl(0.264, 0.396, h - y + 0.126, 12, gx, (h + y) / 2, gz, PAINT2));
  }
  for (const m of Object.values(mounts)) {
    for (const geos of [m.yaw, m.pitch]) if (geos?.length) geos.push(...weldGeometry(weldFloaters(geos, { tol: 0.002, maxGap: 0.115 })));
  }
  return spec;
}
