import { PAINT, DARK, STEEL, RUBBER, GLASS, LENS, box, cyl, tubeZ, tubeX, side, top, mirror, cone, front } from './kit.js';
import { INT, fitCab, mirrors, truckTyre } from './cabs.js';

const CRATE = 0x5b6236;

// ------------------------------------------------------------------ running gear and chassis

/** Distinct axle stations (z) of a wheeled def. */
const axleZs = (def) => [...new Set(def.wheels.map((w) => +w.pos[2].toFixed(2)))].sort((a, b) => b - a);
/** Widest wheel offset from the centre line. */
const track = (def) => Math.max(...def.wheels.map((w) => Math.abs(w.pos[0])));

/** Ladder frame (two C-section rails and cross-members), axles with differential housings, leaf springs. */
export function runningGear(def, z0, z1, yRail, o = {}) {
  const r = def.wheelRadius, tw = track(def), p = [];
  const rx = o.railX ?? 0.45;
  for (const s of [-1, 1]) p.push(box(0.09, 0.28, z1 - z0, s * rx, yRail, (z0 + z1) / 2, DARK), box(0.05, 0.05, z1 - z0, s * (rx + 0.03), yRail + 0.12, (z0 + z1) / 2, DARK));
  for (let z = z0 + 0.4; z < z1 - 0.2; z += 1.3) p.push(box(rx * 2, 0.16, 0.1, 0, yRail, z, DARK));
  for (const z of axleZs(def)) {
    p.push(tubeX(0.08, tw * 2 - 0.3, 0, r, z, 8, DARK), cyl(0.2, 0.2, 0.32, 10, 0, r, z, DARK, Math.PI / 2), box(0.3, 0.24, 0.26, 0, r + 0.04, z, DARK));
    for (const s of [-1, 1]) {
      p.push(box(0.09, 0.07, 1.15, s * rx, (r + yRail) / 2 + 0.02, z, STEEL), box(0.11, 0.05, 0.9, s * rx, (r + yRail) / 2 - 0.04, z, STEEL)); // leaf spring pack
      p.push(box(0.1, Math.max(0.1, yRail - r - 0.1), 0.1, s * rx, (r + yRail) / 2, z, DARK)); // spring hanger / damper
      p.push(cyl(0.12, 0.12, 0.08, 8, s * (tw - 0.36), r, z, STEEL, 0, 0, Math.PI / 2)); // hub reduction
    }
  }
  return p;
}

/** Mudguard arching over a wheel (both sides): top plate, front / rear lips, rubber mud flap. */
function mudguards(def, z, o = {}) {
  const r = def.wheelRadius, tw = track(def), w = o.w ?? 0.5, y = o.y ?? r * 2 + 0.12, len = o.len ?? r * 2 + 0.25;
  return mirror([box(w, 0.04, len, tw, y, z, o.color ?? PAINT), box(w, 0.25, 0.04, tw, y - 0.12, z + len / 2, o.color ?? PAINT, -0.3),
    box(w, 0.25, 0.04, tw, y - 0.12, z - len / 2, o.color ?? PAINT, 0.3), box(w - 0.04, 0.42, 0.02, tw, y - 0.46, z - len / 2 - 0.05, RUBBER),
    box(0.04, 0.3, 0.04, tw - w / 2 + 0.03, y - 0.15, z, DARK)]);
}

/** Cylindrical fuel tank on the frame side, with straps, filler cap and step plate. */
function fuelTank(x, y, z, len, r = 0.3) {
  return [tubeZ(r, r, z - len / 2, z + len / 2, x, y, 12, PAINT), ...[-0.3, 0.3].map((k) => tubeZ(r + 0.012, r + 0.012, z + k * len - 0.03, z + k * len + 0.03, x, y, 12, DARK)),
    cyl(0.07, 0.07, 0.08, 8, x - Math.sign(x) * 0.08, y + r, z + len * 0.35, DARK), box(0.32, 0.03, len * 0.6, x, y + r + 0.02, z, STEEL)];
}

/** Battery / tool box with a ribbed lid. */
function lockerBox(x, y, z, w, h, d) {
  return [box(w, h, d, x, y, z, PAINT), box(w + 0.02, 0.04, d + 0.02, x, y + h / 2, z, DARK), box(0.02, 0.06, 0.1, x + Math.sign(x) * (w / 2 + 0.01), y + h * 0.2, z, STEEL)];
}

/** Spare wheel (vertical, across the truck, facing aft) on a carrier frame. */
function spareWheel(x, y, z, r, w, across = true) {
  const p = across ? [tubeZ(r, r, z - w / 2, z + w / 2, x, y, 16, RUBBER), tubeZ(r * 0.6, r * 0.6, z - w / 2 - 0.02, z + w / 2 + 0.02, x, y, 12, PAINT), tubeZ(r * 0.2, r * 0.2, z - w / 2 - 0.05, z + w / 2 + 0.05, x, y, 6, STEEL)]
    : [tubeX(r, w, x, y, z, 16, RUBBER), tubeX(r * 0.6, w + 0.03, x, y, z, 12, PAINT), tubeX(r * 0.2, w + 0.06, x, y, z, 6, STEEL)];
  p.push(box(0.08, r * 2.1, 0.08, x - r * 0.9, y, z, DARK), box(0.08, r * 2.1, 0.08, x + r * 0.9, y, z, DARK));
  return p;
}

/** Vertical exhaust stack with a guard and rain cap, behind the cab. */
function exhaust(x, z, y0, y1) {
  return [cyl(0.07, 0.07, y1 - y0, 8, x, (y0 + y1) / 2, z, DARK), cyl(0.1, 0.1, (y1 - y0) * 0.5, 8, x, y0 + (y1 - y0) * 0.55, z, STEEL), box(0.16, 0.02, 0.16, x, y1 + 0.02, z, DARK, 0.4)];
}

/** Air intake snorkel / filter can behind the cab. */
function airFilter(x, z, y0, y1) {
  return [cyl(0.17, 0.17, 0.5, 10, x, y1 - 0.25, z, PAINT), cyl(0.18, 0.18, 0.06, 10, x, y1 + 0.02, z, DARK), cyl(0.08, 0.08, y1 - y0 - 0.45, 8, x, (y0 + y1 - 0.45) / 2, z, DARK)];
}

/** Rear lamps, reflectors, bumper and tow hitch. */
function rearEnd(z, y, hw) {
  return [box(hw * 2 - 0.3, 0.16, 0.14, 0, y, z - 0.07, DARK), cyl(0.07, 0.09, 0.2, 8, 0, y - 0.02, z - 0.2, STEEL, Math.PI / 2),
    ...mirror([box(0.32, 0.12, 0.06, hw - 0.3, y + 0.14, z - 0.05, DARK), box(0.09, 0.08, 0.02, hw - 0.4, y + 0.14, z - 0.085, 0x7a1f1a), box(0.09, 0.08, 0.02, hw - 0.3, y + 0.14, z - 0.085, INT.AMBER),
      box(0.09, 0.08, 0.02, hw - 0.2, y + 0.14, z - 0.085, 0x7a1f1a), box(0.12, 0.06, 0.02, hw - 0.3, y - 0.05, z - 0.15, 0x8a2a20)])];
}

/**
 * Drop-side cargo bed: floor on cross-bearers, planked sides with stake pockets, hinges and latches, a raised
 * headboard with a window guard, tailgate with steps.
 */
function cargoBed(z0, z1, y, w, h, o = {}) {
  const L = z1 - z0, zc = (z0 + z1) / 2, p = [box(w, 0.1, L, 0, y, zc, PAINT)];
  for (let z = z0 + 0.3; z < z1; z += 0.6) p.push(box(w - 0.1, 0.12, 0.08, 0, y - 0.1, z, DARK));
  for (const s of [-1, 1]) {
    p.push(box(0.06, h, L, s * (w / 2 - 0.03), y + h / 2 + 0.05, zc, PAINT));
    for (let k = 1; k < 3; k++) p.push(box(0.012, 0.02, L - 0.04, s * (w / 2 + 0.002), y + 0.05 + (h * k) / 3, zc, DARK)); // plank lines
    p.push(box(0.03, 0.05, L, s * (w / 2 + 0.01), y + h + 0.03, zc, STEEL)); // top rail
    for (let z = z0 + 0.5; z < z1 - 0.2; z += 1.0) p.push(box(0.05, h + 0.04, 0.08, s * (w / 2 + 0.02), y + h / 2 + 0.05, z, STEEL));
    for (let z = z0 + 1.0; z < z1 - 0.2; z += 2.0) p.push(box(0.04, 0.08, 0.14, s * (w / 2 + 0.035), y + h * 0.75, z, DARK)); // latches
  }
  p.push(box(w, h + 0.45, 0.06, 0, y + (h + 0.45) / 2 + 0.05, z1 - 0.03, PAINT), ...[-0.6, 0, 0.6].map((x) => box(0.05, 0.35, 0.03, x, y + h + 0.28, z1 - 0.07, DARK)));
  if (!o.noGate) p.push(box(w, h, 0.06, 0, y + h / 2 + 0.05, z0 + 0.03, PAINT), box(w - 0.1, 0.02, 0.03, 0, y + h * 0.5, z0, DARK));
  p.push(...[-0.6, 0.6].map((x) => box(0.3, 0.04, 0.18, x, y - 0.35, z0 + 0.1, STEEL)));
  return p;
}

// ------------------------------------------------------------------ cab presets

/** SAM / radar operator cabin (box shelter) with doors, vents, cable reels and a ladder. */
function shelter(z0, z1, y0, y1, w, o = {}) {
  const L = z1 - z0, zc = (z0 + z1) / 2, hw = w / 2;
  const p = [box(w, y1 - y0, L, 0, (y0 + y1) / 2, zc, PAINT), box(w + 0.04, 0.06, L + 0.04, 0, y1 + 0.03, zc, DARK), box(w + 0.04, 0.06, L + 0.04, 0, y0, zc, DARK)];
  for (const sd of [-1, 1]) {
    p.push(box(0.03, (y1 - y0) - 0.2, 0.03, sd * (hw + 0.01), (y0 + y1) / 2, z0 + 0.06, DARK), box(0.03, (y1 - y0) - 0.2, 0.03, sd * (hw + 0.01), (y0 + y1) / 2, z1 - 0.06, DARK));
    p.push(box(0.04, 0.3, 0.5, sd * (hw + 0.02), y1 - 0.4, zc + L * 0.25, DARK), ...[0, 1, 2].map((i) => box(0.05, 0.03, 0.46, sd * (hw + 0.03), y1 - 0.5 + i * 0.1, zc + L * 0.25, STEEL))); // vent
  }
  if (o.door !== false) p.push(box(0.04, (y1 - y0) - 0.35, 0.8, hw + 0.02, (y0 + y1) / 2 - 0.05, zc - L * 0.2, PAINT), box(0.05, 0.04, 0.12, hw + 0.05, (y0 + y1) / 2, zc - L * 0.2 + 0.3, STEEL),
    box(0.02, 0.3, 0.3, hw + 0.03, (y0 + y1) / 2 + 0.4, zc - L * 0.2, GLASS), ...[0.25, 0.55, 0.85].map((k) => box(0.3, 0.04, 0.05, hw + 0.2, y0 - k, zc - L * 0.2, STEEL)));
  return p;
}

/** Hydraulic outrigger jack (down / stowed). */
function jack(x, z, y0, y1) {
  return [box(0.2, y1 - y0, 0.2, x, (y0 + y1) / 2, z, DARK), cyl(0.07, 0.07, 0.4, 8, x, y0 - 0.15, z, STEEL), box(0.36, 0.05, 0.36, x, y0 - 0.38, z, DARK)];
}

/**
 * KamAZ-5350 6×6 troop / cargo truck: Mustang cab, drop-side bed under a canvas tilt with the rear flap rolled up,
 * fuel tank and battery box on the frame, spare wheel and air intake behind the cab.
 */
function truckModel(def) {
  const spec = fitCab(def,
    { w: 2.31, zB: 2.272, zF: 3.859, yB: 1.206, yF: 1.484, yBelt: 2.187, yRoof: 3.03, split: true, rake: 0.236, door: [2.416, 3.531], rearWin: true,
      quarter: false },
    { only: [0, 1], tilt: 0.55, wheelR: 0.193 });
  const color = 0x946f52, red = 0x705139;
  const parts = [...spec.hull, ...mirrors(1.155, 2.444, 3.643, 0.183), ...runningGear(def, -3.841, 3.713, 1.05),
    ...mudguards(def, 2.75, { y: 1.259, len: 1.417, w: 0.51 }), ...fuelTank(0.893, 0.916, 0.491, 1.429), ...lockerBox(-0.906, 0.931, 0.323, 0.47, 0.438, 1.123),
    ...cargoBed(-3.876, 1.601, 1.334, 2.49, 0.43, { noGate: true }), box(1.3, 0.2, 0.48, 0, 1.236, 1.915, DARK), box(1.89, 0.19, 0.202, 0, 1.104, -3.845, DARK),
    ...spareWheel(0, 1.947, 1.921, 0.599, 0.407), ...exhaust(-0.891, 2.115, 1.079, 3.217), ...airFilter(0.938, 2.106, 1.225, 2.772),
    ...rearEnd(-3.881, 1.118, 1.218), box(2.315, 0.29, 0.226, 0, 1.135, 3.773, PAINT), box(2.498, 0.221, 0.269, 0, 0.942, 3.895, DARK),
    box(1.396, 0.379, 0.078, 0, 1.302, 3.886, DARK), box(0.536, 0.137, 0.037, -0.683, 1.94, 3.861, 0x262720), box(0.525, 0.124, 0.029, 0, 0.939, 4.044, STEEL),
    box(2.294, 0.038, 0.115, 0, 3.069, 3.608, PAINT), box(2.476, 1.131, 0.043, 0, 2.372, 1.57, color)];
  for (let i = 0; i < 4; i++) parts.push(box(1.414, 0.029, 0.052, 0, 1.158 + i * 0.096, 3.941, 0x393d26));
  for (const x of [-0.487, 0, 0.487]) parts.push(box(0.028, 0.36, 0.036, x, 1.302, 3.96, PAINT));
  for (const door of spec.cabin.doors) {
    const side = door.side;
    door.geo.push(tubeX(0.174, 0.043, 0.039 * side, 1.797 - door.y, -0.422, 16, 0xa53726),
      box(0.052, 0.041, 0.269, side * 0.048, 1.811 - door.y, -0.422, 0xf2dfba), box(0.059, 0.104, 0.045, side * 0.048, 1.816 - door.y, -0.422, 0xe4b453));
  }
  const seats = [2, 3, 4, 5, 6, 7];
  const doors = [{ x: 0, y: 1.385, z: -3.86, axis: 'x', open: -1.52, seats,
      geo: [box(2.36, 0.413, 0.068, 0, 0.206, 0, PAINT), ...[-0.941, 0, 0.941].map((x) => box(0.064, 0.425, 0.05, x, 0.209, -0.044, 0x393d26))] }];
  for (const x of [-1, 1]) {
    parts.push(tubeZ(0.144, 0.144, 3.824, 3.942, x * 0.911, 1.313, 14, DARK), tubeZ(0.109, 0.109, 3.935, 3.966, x * 0.911, 1.313, 14, 0xede7cf),
      box(0.146, 0.061, 0.053, x * 0.98, 0.939, 4.03, 0xc98a49), box(0.366, 0.044, 0.346, x * 1.028, 0.807, 3.583, STEEL),
      box(0.055, 0.431, 0.049, x * 1.112, 1.015, 3.716, DARK), box(0.044, 1.137, 5.487, x * 1.241, 2.371, -1.143, color),
      box(1.321, 0.061, 5.489, x * 0.624, 3.079, -1.143, color, 0, 0, -x * 0.247), box(0.035, 0.052, 5.475, x * 1.266, 1.832, -1.143, red),
      box(0.048, 0.101, 0.061, x * 1.338, 2.194, 3.597, DARK));
    for (const z of [-2.876, -0.876, 1.124]) parts.push(box(0.063, 0.119, 0.084, x * 1.248, 1.66, z, PAINT));
    for (let j = 0; j < 13; j++) parts.push(tubeX(0.024, 0.038, x * 1.275, 1.841, -3.786 + j * 0.438, 6, DARK));
    for (let j = 0; j < 5; j++) {
      const z = -3.812 + j * 1.33;
      parts.push(box(0.026, 1.118, 0.038, x * 1.261, 2.381, z, red), box(1.298, 0.032, 0.04, x * 0.62, 3.111, z, red, 0, 0, -x * 0.247));
    }
    const front2 = front([[0, 0], [-x * 1.231, 0], [-x * 1.231, 1.413], [0, 1.096]], -0.038, 0.007, color);
    doors.push({ x: x * 1.24, y: 1.808, z: -3.866, axis: 'y', open: -x * 1.48, seats,
      geo: [front2, box(0.271, 0.22, 0.025, -x * 1.094, 0.921, -0.054, 0x855e42), box(0.262, 0.022, 0.028, -x * 1.092, 1.023, -0.069, red),
        box(0.031, 1.381, 0.036, -x * 1.206, 0.692, -0.047, red), box(0.033, 1.134, 0.033, -x * 0.491, 0.574, -0.051, red)] });
  }
  parts.push(front([[-1.225, 2.902], [0, 3.217], [1.225, 2.902]], 1.523, 1.571, color));
  return { scheme: { base: [0x575934], panels: true }, cabin: spec.cabin, glass: spec.glass, hull: parts, doors, lamps: [0.911, 1.313, 3.977],
    wheel: truckTyre(def.wheelRadius, 0.416, { hub: 0x252625, lugs: 22 }) };
}

/**
 * Pantsir-S1 on the KamAZ-6560 8×8: Mustang cab, equipment module behind it, rear operator cabin under the combat
 * module (12 missiles + twin 30 mm, tracking radar on the front, search radar spinning on top).
 */
function samModel(def) {
  const khaki = 0xc2b482, color = 0x978b62, color2 = 0x6b6248;
  const spec = fitCab(def,
    { zB: 2.932, zF: 4.717, w: 2.397, yB: 1.242, yF: 1.501, yBelt: 2.212, yRoof: 3.093, door: [3.131, 4.335], windowBorder: 0.136, windowSill: 0.104,
      windowCap: 0.124, rake: 0.314, rearWin: false },
    { tilt: 0.59, wheelR: 0.193 });
  const parts = [...spec.hull, ...runningGear(def, -4.646, 4.588, 1.108), ...mirrors(1.19, 2.433, 4.54, 0.22), ...rearEnd(-4.691, 1.172, 1.213),
    box(2.442, 0.302, 0.303, 0, 0.947, 4.626, PAINT), box(2.315, 0.218, 0.329, 0, 1.162, 4.578, color), box(1.36, 0.362, 0.061, 0, 1.515, 4.733, DARK),
    box(2.457, 0.188, 7.519, 0, 1.455, -0.888, color), box(2.296, 0.157, 0.707, 0, 1.574, 2.411, color), box(2.324, 1.224, 0.657, 0, 2.217, 2.411, PAINT),
    side([[0.494, 1.524], [0.494, 2.625], [1.189, 2.866], [1.989, 2.866], [1.989, 1.524]], 2.311, PAINT), box(2.387, 0.982, 5.054, 0, 2.018, -2.102, PAINT),
    box(2.403, 0.069, 5.046, 0, 2.521, -2.098, color), cyl(0.963, 1.028, 0.246, 18, 0, 2.638, -2, PAINT), ...fuelTank(0.875, 0.967, 0.119, 1.328, 0.351),
    box(2.083, 0.214, 0.825, 0, 1.311, 0, DARK), ...lockerBox(-0.939, 1.031, 0.013, 0.469, 0.453, 1.123)];
  for (const z of [3.15, 1.75, -1.6, -3]) parts.push(...mudguards(def, z, { y: 1.284, len: 1.319, w: 0.456, color }));
  for (let i = 0; i < 4; i++) parts.push(box(1.354, 0.024, 0.046, 0, 1.379 + i * 0.091, 4.767, color));
  for (const s of [-1, 1]) {
    parts.push(tubeZ(0.143, 0.143, 4.689, 4.786, s * 0.939, 1.519, 12, color2), box(0.317, 0.115, 0.042, s * 0.89, 0.939, 4.784, STEEL),
      box(0.062, 0.145, 0.116, s * 1.413, 2.182, 4.402, DARK), box(0.089, 1.224, 0.606, s * 1.154, 2.211, 2.41, color2),
      box(0.058, 0.946, 0.681, s * 1.159, 2.209, 1.443, color), box(0.044, 0.844, 0.602, s * 1.197, 2.209, 1.443, PAINT),
      box(0.047, 0.104, 0.126, s * 1.232, 2.203, 1.673, color2), box(0.049, 0.712, 0.655, s * 1.206, 2.056, -4.168, color2),
      box(0.045, 0.889, 3.966, s * 1.204, 1.993, -1.696, color), box(0.039, 0.782, 3.854, s * 1.232, 1.992, -1.701, 0xac9f73));
    for (let j = 0; j < 9; j++) {
      parts.push(box(0.061, 1.173, 0.029, s * 1.213, 2.205, 2.147 + j * 0.066, color), box(0.048, 0.026, 0.641, s * 1.243, 1.769 + j * 0.071, -4.169, color));
    }
    for (let j = 0; j < 3; j++) parts.push(box(0.072, 0.042, 3.958, s * 1.253, 1.68 + j * 0.306, -1.69, color2));
    for (let j = 0; j < 7; j++) parts.push(box(0.049, 0.803, 0.041, s * 1.261, 1.992, -3.611 + j * 0.643, color));
    for (const z of [-4.183, 0.744]) parts.push(...jack(s * 1.108, z, 0.71, 1.616));
    for (const x of [0.588, 1.056]) parts.push(box(0.046, 1.578, 0.056, s * x, 1.962, -4.738, STEEL, 0.117));
    for (let j = 0; j < 6; j++) parts.push(box(0.501, 0.034, 0.047, s * 0.823, 1.368 + j * 0.244, -4.805 + j * 0.029, STEEL));
  }
  const yaw = [cyl(0.926, 1.012, 0.191, 16, 0, -0.412, 0, color),
    side([[-1.27, -0.351], [1.124, -0.351], [1.166, 0.204], [0.824, 0.537], [-1.067, 0.534]], 1.167, PAINT), tubeX(0.14, 2.488, 0, 0.45, 0.2, 12, color2),
    tubeZ(0.445, 0.414, 1.002, 1.349, 0, 0.23, 16, color), tubeZ(0.396, 0.396, 1.343, 1.366, 0, 0.23, 16, 0xcd8951),
    box(0.872, 0.326, 0.481, 0, 0.559, -0.976, PAINT), cyl(0.124, 0.181, 0.407, 10, 0, 0.809, -0.966, STEEL),
    cyl(0.17, 0.216, 0.248, 12, 0, 0.643, 0.352, color), box(0.274, 0.167, 0.239, 0, 0.812, 0.352, PAINT), box(0.213, 0.081, 0.028, 0, 0.826, 0.481, LENS)];
  const pitch = [];
  for (const s of [-1, 1]) {
    pitch.push(box(0.618, 0.77, 0.577, s * 0.942, 0.288, -0.041, color), box(0.201, 0.338, 0.855, s * 1.288, -0.089, 0.164, color2));
    for (const z of [-0.718, 0.14, 1.141]) pitch.push(box(0.552, 0.851, 0.06, s * 0.9, 0.627, z, color));
    yaw.push(side([[-1.061, -0.238], [0.962, -0.238], [0.747, 0.188], [-0.973, 0.188]], 0.139, color, s * 0.637));
  }
  for (const [x, y] of def.mounts[1].muzzles) {
    pitch.push(tubeZ(0.113, 0.113, -0.823, 1.586, x, y, 12, PAINT), tubeZ(0.122, 0.122, 1.524, 1.6, x, y, 12, color),
      tubeZ(0.104, 0.104, -0.847, -0.803, x, y, 12, color2));
  }
  for (const [x, y] of def.mounts[0].muzzles) pitch.push(tubeZ(0.042, 0.032, 0.511, 1.7, x, y, 9, STEEL), tubeZ(0.058, 0.058, 1.549, 1.689, x, y, 9, DARK));
  const pts = [[-0.63, -0.331], [-0.39, -0.595], [0.39, -0.595], [0.63, -0.331], [0.63, 0.361], [0.46, 0.548], [-0.46, 0.548], [-0.63, 0.361]];
  const geos = [box(1.377, 1.292, 0.246, 0, 0, 0, color), front(pts, 0.106, 0.155, PAINT), front(pts, -0.161, -0.108, khaki),
    box(1.382, 0.067, 0.297, 0, -0.614, 0, color2)];
  for (const s of [-1, 1]) geos.push(box(0.047, 1.393, 0.277, s * 0.68, 0.026, 0, PAINT), box(0.073, 0.777, 0.104, s * 0.669, -0.221, -0.258, color, 0.37));
  for (const g of geos) g.scale(0.78, 1, 0.55);
  return { scheme: { base: [khaki], belly: color, panels: true }, cabin: spec.cabin, glass: spec.glass, hull: parts, lamps: [0.939, 1.519, 4.802],
    mounts: { 0: { yaw, pitch } }, wheel: truckTyre(def.wheelRadius, 0.427, { hub: DARK, lugs: 22 }),
    spinners: [{ mount: 0, pos: [0, 1.592, -0.966], rate: 2.5, geos }] };
}

/**
 * 96L6E all-altitude detector on an MZKT-7930: wide cab, generator behind it, operator shelter, raised mast with
 * the rotating phased-array antenna, four outrigger jacks.
 */
function radarModel(def) {
  const spec = heavyChassis(def), parts = spec.hull, color = 0x414b39;
  parts.push(...shelter(-5.049, -1.037, 1.448, 3.037, 2.499, { door: false }), ...lockerBox(0, 2.047, 2.864, 2.49, 1.243, 1.271),
    box(1.352, 0.68, 1.562, 0, 1.756, 0.996, PAINT), cyl(0.539, 0.739, 0.47, 16, 0, 2.26, 0.996, color), cyl(0.544, 0.536, 0.746, 16, 0, 2.806, 0.996, PAINT),
    box(1.432, 0.151, 1.482, 0, 3.153, 0.996, color), box(2.222, 0.15, 0.679, 0, 1.546, -0.434, STEEL),
    ...mirror([box(0.345, 0.868, 1.109, 1.243, 1.857, 0.973, PAINT), box(0.19, 0.184, 1.745, 1.499, 1.618, -0.502, color, 0, -0.769),
      ...jack(2.074, -1.112, 0.577, 1.746), box(0.492, 1.201, 0.479, 0.896, 2.205, -5.052, color), box(0.48, 0.629, 0.117, 1.033, 2.332, -5.212, PAINT)]));
  for (const s of [-1, 1]) {
    for (const z of [-4.323, -1.883]) {
      parts.push(box(0.092, 1.27, 0.742, s * 1.267, 2.268, z, color), box(0.056, 1.187, 0.661, s * 1.32, 2.269, z, PAINT),
        box(0.062, 0.047, 0.163, s * 1.364, 2.195, z + 0.158, STEEL));
      for (let k = 0; k < 4; k++) parts.push(box(0.052, 0.084, 0.182, s * 1.254, 1.938 + k * 0.196, z + 0.485, DARK));
    }
    for (let j = 0; j < 7; j++) parts.push(box(0.043, 0.82, 0.058, s * 1.253, 2.041, 2.518 + j * 0.114, color));
    for (const z of [-0.863, -0.311]) parts.push(box(0.084, 1.287, 0.058, s * 1.105, 2.235, z, STEEL));
    for (let j = 0; j < 5; j++) parts.push(box(0.065, 0.036, 0.578, s * 1.121, 1.749 + j * 0.232, -0.588, color));
  }
  parts.push(box(0.729, 0.491, 0.63, 0, 2.513, -0.782, color), box(0.458, 0.296, 0.296, 0, 2.871, -0.775, PAINT),
    ...mirror([box(0.087, 0.082, 0.565, 1.123, 2.665, -0.947, color), box(0.132, 0.69, 0.142, 1.137, 1.996, -0.781, PAINT)]));
  const geos = [cyl(0.626, 0.676, 0.218, 18, 0, 0.066, 0, STEEL), box(1.861, 0.529, 0.849, 0, 0.384, 0, PAINT),
    box(2.184, 3.416, 0.259, 0, 2.309, 0.311, PAINT, -0.071), box(1.99, 3.22, 0.054, 0, 2.311, 0.459, 0x354744, -0.071),
    box(1.338, 2.96, 0.305, 0, 2.169, 0.057, color, -0.071),
    ...mirror([box(0.224, 3.238, 0.323, 0.769, 2.179, 0.083, PAINT, -0.071), box(0.119, 2.488, 0.145, 0.53, 1.611, -0.188, STEEL, 0.208)])];
  for (let i = 0; i < 13; i++) {
    geos.push(box(2.069, 0.041, 0.057, 0, 0.732 + i * 0.26, 0.592 - i * 0.0185, color, -0.071),
      box(1.343, 0.068, 0.087, 0, 0.743 + i * 0.243, -0.019 - i * 0.0173, PAINT, -0.071));
  }
  return { ...spec, spinners: [{ mount: -1, pos: [0, 3.239, 0.996], rate: 1.4, geos }] };
}

/**
 * 9A53 Uragan-1M on the MZKT-7930: wide four-pane cab, equipment module, two 6-round 300 mm pods on the traversing
 * launcher at the rear, stabiliser jacks.
 */
function mlrsModel(def) {
  const spec = fitCab(def,
    { w: 2.83, zB: 4.389, zF: 6.162, yB: 1.253, yF: 1.817, yBelt: 2.417, yRoof: 3.437, rake: -0.094, door: [4.527, 5.863], windowBorder: 0.272,
      windowSill: 0.167, windowCap: 0.215, pillar: 0.093, frontWall: 0.125 },
    { tilt: 0.62, wheelR: 0.198 });
  const parts = [...spec.hull, ...mirrors(1.407, 2.568, 6.173, 0.214), ...runningGear(def, -6.083, 6.104, 1.174), ...rearEnd(-6.074, 1.203, 1.41),
    side([[-6.014, 0.682], [4.887, 0.682], [6.118, 1.207], [6.118, 1.393], [-6.014, 1.393]], 1.415, 0x28292b),
    side([[4.235, 0.653], [4.981, 0.653], [6.098, 1.195], [6.098, 1.273], [4.235, 1.273]], 2.218, DARK), box(1.619, 0.511, 1.337, 0, 0.973, -1.593, 0x282b27),
    box(2.794, 0.182, 10.453, 0, 1.529, -0.878, PAINT), box(2.888, 0.187, 0.207, 0, 1.289, 6.177, DARK), box(2.722, 1.337, 1.546, 0, 2.272, 3.469, PAINT),
    box(2.75, 0.086, 1.611, 0, 2.971, 3.461, 0x434d30), box(1.639, 0.694, 1.152, 0, 1.928, 2.183, PAINT), box(1.25, 0.417, 0.952, 0, 1.814, -0.372, PAINT),
    cyl(0.828, 0.944, 0.255, 16, 0, 1.735, -4.91, DARK), cyl(0.537, 0.551, 0.182, 16, 0.629, 3.523, 5.174, PAINT),
    cyl(0.403, 0.423, 0.064, 16, 0.629, 3.629, 5.174, 0x444d32)];
  for (const x of [-0.464, 0.464]) parts.push(box(0.062, 0.969, 0.088, x, 2.909, 6.188, PAINT, 0.092));
  for (const x of [-0.903, 0, 0.903]) parts.push(box(0.041, 0.677, 0.044, x, 2.955, 6.255, DARK, 0.092, 0, -0.232));
  for (const z of [3.48, 1.13, -2.82, -4.95]) parts.push(...mudguards(def, z, { y: 1.443, len: 1.543, w: 0.582 }));
  for (const x of [-1, 1]) {
    const x2 = x * 1.331;
    parts.push(box(0.122, 0.427, 10.571, x * 0.738, 1.181, -0.688, 0x353637), box(0.64, 0.688, 0.914, x * 0.979, 0.875, -1.578, DARK),
      box(0.043, 0.557, 0.824, x * 1.303, 0.871, -1.578, 0x303134), box(0.074, 0.066, 0.173, x * 1.336, 1.071, -1.578, STEEL),
      box(0.541, 0.618, 0.648, x * 0.961, 0.947, -3.883, DARK), box(0.637, 0.521, 0.39, x * 0.979, 0.954, -5.851, DARK),
      box(0.441, 0.203, 0.996, x * 1.099, 1.693, -1.613, PAINT));
    for (let j = 0; j < 7; j++) parts.push(box(0.127, 0.035, 1.353, x * (0.085 + 0.189 * j), 3.023, 3.461, STEEL));
    parts.push(box(0.434, 0.228, 0.103, x * 1.121, 1.554, 6.187, DARK), tubeZ(0.106, 0.097, 6.228, 6.277, x * 1.092, 1.554, 12, STEEL),
      box(0.062, 0.253, 0.11, x * 1.628, 2.291, 6.053, DARK), box(0.133, 0.142, 1.37, x2, 3.008, 3.511, PAINT),
      box(0.499, 0.836, 0.664, x * 1.117, 1.103, 2.201, PAINT), tubeZ(0.337, 0.337, -1.085, 0.298, x * 0.985, 0.943, 14, 0x333537),
      ...[-0.896, 0.133].map((z0) => tubeZ(0.358, 0.358, z0, z0 + 0.072, x * 0.985, 0.943, 14, DARK)), box(0.547, 0.208, 1.312, x * 0.981, 1.341, -0.398, DARK),
      ...jack(x2, -3.871, 0.625, 1.725), side([[-4.161, 1.611], [-3.959, 0.778], [-3.761, 0.778], [-3.602, 1.611]], 0.149, PAINT, x2),
      box(0.065, 1.234, 0.065, x * 0.315, 1.143, -6.181, STEEL), box(0.076, 1.012, 0.071, x * 1.217, 3.322, 4.707, DARK));
    for (let j = 0; j < 3; j++) parts.push(box(0.05, 0.042, 0.599, x * 1.373, 0.872 + j * 0.238, 2.201, 0x38402c));
    for (let j = 0; j < 2; j++) {
      parts.push(box(0.054, 0.971, 0.672, x * 1.378, 2.308, 3.083 + j * 0.774, 0x434c34), box(0.039, 0.831, 0.564, x * 1.413, 2.305, 3.083 + j * 0.774, PAINT));
    }
    for (let j = 0; j < 6; j++) parts.push(box(0.076, 0.045, 0.718, x2, 1.888 + j * 0.169, 3.164, STEEL));
  }
  for (let i = 0; i < 5; i++) parts.push(box(0.682, 0.041, 0.061, 0, 0.646 + i * 0.25, -6.181, STEEL));
  parts.push(cyl(0.085, 0.085, 0.524, 8, 0.512, 1.413, -6.104, 0x973427), cyl(0.013, 0.018, 1.346, 6, -1.217, 4.43, 4.707, DARK));
  const yaw = [cyl(0.722, 0.756, 0.203, 16, 0, -0.488, 0, PAINT), tubeX(0.199, 2.094, 0, 0, 0, 12, STEEL)],
    pitch = [box(0.557, 0.228, 2.736, 0, 0.071, 1.016, 0x414b31)];
  for (const s of [-1, 1]) {
    yaw.push(side([[-0.533, -0.507], [0.741, -0.507], [0.309, 0.076], [-0.225, 0.087]], 0.199, PAINT, s * 0.446));
    const x = s * 0.87;
    pitch.push(box(1.036, 0.8, 6.494, x, 0.494, 2.38, PAINT), box(1.088, 0.084, 4.296, x, 0.076, 1.577, 0x424c30),
      box(1.075, 0.839, 0.858, x, 0.494, 5.192, 0x4c5837));
    for (const z of [-0.812, 0.884, 2.639, 4.591, 5.585]) {
      pitch.push(box(1.103, 0.874, 0.062, x, 0.494, z, 0x394329), box(1.126, 0.109, 0.129, x, 0.447, z, STEEL));
    }
    for (const z of [0.12, 1.108, 2.944]) pitch.push(box(0.636, 0.143, 0.179, s * 0.344, 0.091, z, STEEL));
  }
  for (const [x, y] of def.mounts[0].muzzles) {
    pitch.push(tubeZ(0.156, 0.156, -0.901, -0.857, x, y, 12, DARK), tubeZ(0.133, 0.133, -0.917, -0.882, x, y, 12, PAINT),
      tubeZ(0.151, 0.151, 5.609, def.mounts[0].barrel, x, y, 12, 0x424b31));
  }
  return { scheme: { base: [0x536039], panels: true }, hull: parts, cabin: spec.cabin, glass: spec.glass, lamps: [1.092, 1.554, 6.289],
    mounts: { 0: { yaw, pitch } }, wheel: truckTyre(def.wheelRadius, 0.508, { hub: DARK, lugs: 22 }) };
}

/**
 * Iskander-M TEL on the MZKT-7930: wide cab, equipment section, long armoured launcher compartment whose roof
 * doors are opened, two missiles on the erector beam.
 */
function telModel(def) {
  const spec = heavyChassis(def), color = 0x50532d, parts = spec.hull;
  parts.push(...shelter(2.824, 4.443, 1.584, 3.013, 2.842, { door: false }), box(2.848, 1.692, 2.193, 0, 2.388, 1.715, PAINT),
    box(2.84, 0.429, 7.057, 0, 1.829, -2.863, color), box(1.922, 0.129, 2.001, 0, 3.235, 1.721, color), cyl(0.394, 0.445, 0.114, 8, 0.446, 3.337, 1.586, PAINT),
    box(2.598, 0.122, 0.153, 0, 2.146, -6.249, STEEL),
    ...mirror([box(0.265, 1.434, 7.021, 1.34, 2.417, -2.859, PAINT), tubeZ(0.056, 0.056, -6.344, 0.609, 1.149, 3.328, 10, color),
      box(0.384, 0.1, 7.044, 1.312, 3.185, -2.86, PAINT, 0, 0, -0.396), box(0.302, 1.361, 0.174, 1.316, 2.487, -6.386, color),
      box(0.483, 0.814, 0.133, 1.105, 2.367, -6.321, PAINT), box(0.618, 0.413, 0.125, 1.118, 1.771, -6.392, color),
      box(0.37, 0.148, 0.069, 1.129, 1.784, -6.474, INT.RED), box(0.177, 0.595, 0.275, 1.056, 2.328, -6.173, STEEL)]));
  for (const s of [-1, 1]) {
    for (let j = 0; j < 9; j++) {
      const z = -5.946 + j * 0.946;
      parts.push(box(0.089, 0.557, 0.904, s * 1.467, 2.237, z, PAINT), box(0.065, 0.074, 0.234, s * 1.524, 2.447, z, color),
        box(0.074, 0.054, 0.066, s * 1.514, 2.038, z - 0.371, STEEL));
    }
    for (const z of [-4.615, -1.106]) for (const y of [2.735, 3.019]) parts.push(box(0.061, 0.061, 3.296, s * 1.481, y, z, color));
    parts.push(box(0.067, 0.822, 0.871, s * 1.434, 2.283, 3.796, DARK));
    for (let j = 0; j < 7; j++) parts.push(box(0.049, 0.041, 0.806, s * 1.47, 1.944 + j * 0.111, 3.796, color));
  }
  const mount = def.mounts[0], yaw = [tubeX(0.168, 2.202, 0, 0, 0, 14, STEEL)];
  const pitch = [box(2.289, 1.095, 0.134, 0, 0.051, -0.256, PAINT),
    ...mirror([box(0.882, 0.89, 0.048, 0.543, 0.05, -0.337, color), box(0.786, 0.813, 0.045, 0.543, 0.05, -0.373, PAINT),
      box(0.054, 0.867, 0.068, 0.312, 0.061, -0.421, STEEL), ...[0, 1, 2, 3].map((y) => box(0.27, 0.043, 0.071, 0.216, -0.272 + y * 0.211, -0.439, color))]),
    box(0.32, 0.216, 6.834, 0, -0.403, 3.177, STEEL),
    ...[0.58, 2.637, 4.742, 5.67].flatMap((z) => [box(2.064, 0.112, 0.175, 0, -0.337, z, color), ...mirror([box(0.593, 0.157, 0.203, 0.62, -0.263, z, DARK)])])];
  const rounds = mount.muzzles.map(([x, y]) => [tubeZ(0.431, 0.431, 0.177, 5.28, x, y, 18, 0x687044), cone(0.431, 1.32, 18, x, y, 5.94, 0x848560, Math.PI / 2),
    ...[0.29, 1.571, 5.173].map((z0) => tubeZ(0.447, 0.447, z0, z0 + 0.08, x, y, 16, color))]);
  const covers = [-1, 1].map((s) => ({ side: s, pos: [s * 1.149, 0.673, 0],
    geos: [box(1.142, 0.083, 6.989, -s * 0.572, 0, 3.351, color), box(0.053, 0.044, 6.964, -s * 1.087, 0.059, 3.35, PAINT),
      ...Array.from({ length: 15 }, (_, j) => box(1.057, 0.032, 0.052, -s * 0.542, 0.049, 0.143 + j * 0.452, PAINT))] }));
  return { ...spec, mounts: { 0: { yaw, pitch, rounds, covers } } };
}

/**
 * BM-21 Grad on the Ural-4320 6×6: bonneted three-seat cab with a two-pane screen, long bonnet with the tall
 * vertical-slat grille between the wings, round headlamps on the wings, spare wheel behind the cab, 40-tube
 * launcher pivoting at the rear of the turntable.
 */
function gradModel(def) {
  const color = 0x484f34, wr = def.wheelRadius;
  const spec = fitCab(def,
    { zB: 0.751, zF: 2.057, w: 2.105, yB: 1.244, yF: 1.466, yBelt: 1.984, yRoof: 2.798, door: [0.826, 1.782], split: true, rake: 0.182, pillar: 0.066,
      windowBorder: 0.069, windowCap: 0.089, windowSill: 0.067 },
    { wheelR: 0.173, wheelUp: 0.394, tilt: 0.47 });
  const parts = [...spec.hull, ...runningGear(def, -3.594, 3.313, 0.978), box(1.451, 0.488, 5.984, 0, 0.939, 0.097, color),
    side([[2.011, 1.067], [3.504, 1.067], [3.504, 1.649], [3.356, 1.749], [2.723, 1.887], [2.011, 1.918]], 1.123, PAINT),
    top([[-0.94, 2.03], [-0.57, 3.431], [0.57, 3.431], [0.94, 2.03]], 1.533, 0.124, PAINT), box(0.943, 0.827, 0.095, 0, 1.24, 3.495, DARK),
    box(2.238, 0.178, 0.223, 0, 0.916, 3.58, STEEL), ...mirrors(1.045, 2.183, 1.916, 0.209), ...spareWheel(0, 1.874, 0.511, 0.551, 0.369),
    ...exhaust(-0.927, 0.566, 1.025, 2.51), box(2.201, 0.22, 0.217, 0, 1.135, -3.541, color), ...rearEnd(-3.61, 1.013, 1.171),
    box(2.306, 0.169, 4.151, 0, 1.331, -1.568, PAINT), ...lockerBox(0, 1.575, -0.104, 1.311, 0.367, 0.651),
    ...mirror([box(0.282, 0.151, 2.357, 0.996, 1.443, -1.136, color), box(0.083, 0.097, 1.652, 1.119, 1.519, -0.854, STEEL),
      box(0.425, 0.139, 0.514, 0.852, 1.594, -0.063, PAINT), box(0.109, 0.113, 0.291, 0.803, 1.703, -0.05, color)]),
    cyl(0.764, 0.838, 0.343, 16, 0, 1.558, -2.4, color),
    ...mirror([box(0.044, 0.227, 0.052, 1.254, 1.957, 1.879, DARK),
      side([[1.638, 0.946], [2.023, 1.317], [3.511, 1.32], [3.511, 1.453], [2.024, 1.447], [1.48, 0.997]], 0.633, PAINT, 0.882),
      tubeZ(0.183, 0.181, 3.217, 3.484, 0.793, 1.238, 14, color), tubeZ(0.114, 0.118, 3.477, 3.516, 0.793, 1.238, 12, INT.LAMP),
      box(0.184, 0.113, 0.142, 0.846, 1.504, 3.359, INT.AMBER), box(0.063, 0.216, 0.147, 0.822, 0.896, 3.703, DARK),
      box(0.533, 0.137, 1.062, 0.842, 1.193, 1.159, color), box(0.44, 0.093, 0.841, 0.985, 0.879, 1.091, STEEL),
      box(0.134, 0.325, 0.147, 0.952, 1.015, 1.125, color), ...fuelTank(0.931, 0.917, 0.029, 0.968, 0.294),
      box(0.531, 0.491, 0.084, 1.003, 0.867, -3.216, RUBBER), ...jack(1.027, -3.406, 0.824, 1.354)])];
  for (let i = -6; i <= 6; i++) parts.push(box(0.032, 0.754, 0.055, i * 0.069, 1.254, 3.556, color));
  for (const s of [-1, 1]) {
    for (let j = 0; j < 6; j++) parts.push(box(0.051, 0.118, 0.098, s * 0.563, 1.712, 2.163 + j * 0.145, DARK));
    for (const y of [-1.12, -2.52, 2.41]) parts.push(coilSpring(s * 0.994, y, wr, 0.463, color));
  }
  const yaw = [cyl(0.711, 0.733, 0.137, 16, 0, -0.172, 0, PAINT),
    ...mirror([side([[-0.933, 0.367], [-0.781, -0.182], [0.641, -0.177], [0.59, 0.012], [-0.61, 0.335]], 0.152, PAINT, 0.694),
      tubeX(0.137, 0.188, 0.703, 0.301, -0.75, 12, STEEL)])];
  return { scheme: { base: [0x697047], panels: true }, hull: parts, glass: spec.glass, cabin: spec.cabin, lamps: [0.793, 1.238, 3.521],
    wheel: truckTyre(wr, 0.424, { hub: color, lugs: 24 }), mounts: { 0: { yaw, pitch: rocketTubes(def) } } };
}

/**
 * BM-30 Smerch on the MAZ-543M 8×8: two separate two-seat fibreglass cabs either side of the engine, sloping
 * screens, 12 × 300 mm tubes over the whole deck pivoting at the rear, jacks.
 */
function smerchModel(def) {
  const spec = heavyChassis(def), color = 0x514b2d;
  spec.hull.push(box(1.934, 0.306, 0.078, -0.446, 2.317, 5.949, PAINT, 0.125), box(1.938, 0.263, 0.078, -0.448, 2.866, 6.017, PAINT, 0.125),
    box(0.973, 0.402, 0.081, 0.045, 2.59, 5.983, PAINT, 0.125), box(0.117, 0.406, 0.084, -1.356, 2.581, 5.984, PAINT, 0.125),
    box(0.099, 0.753, 0.088, 0.522, 2.589, 5.988, color, 0.125),
    ...mirror([box(0.077, 0.146, 0.172, 1.334, 2.122, 1.98, color), box(0.077, 0.146, 0.172, 1.334, 2.855, 1.98, color),
      box(0.064, 0.871, 0.052, 1.32, 2.251, 2.971, color),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((z) => box(0.062, 0.346, 0.063, 1.427, 1.819, -0.474 + z * 0.154, color))]),
    ...shelter(1.609, 3.268, 1.578, 3.191, 2.552, { door: false }), ...lockerBox(0, 1.812, 0.073, 2.846, 0.492, 1.604),
    box(2.286, 0.198, 4.695, 0, 1.735, -3.55, color), box(1.984, 0.223, 2.648, 0, 1.918, -4.463, PAINT), cyl(0.682, 0.717, 0.232, 16, 0, 1.862, -5.254, color),
    ...mirror([box(0.078, 1.284, 1.067, 1.292, 2.414, 2.455, PAINT), box(0.089, 0.431, 0.637, 1.338, 2.771, 2.462, color),
      box(0.074, 0.298, 0.499, 1.374, 2.771, 2.462, LENS), box(0.116, 0.067, 0.177, 1.337, 2.247, 2.798, STEEL),
      box(0.221, 0.438, 0.192, 1.176, 1.517, -5.733, PAINT), box(0.12, 0.504, 0.098, 1.016, 3.201, 2.985, color)]));
  const yaw = [box(2.244, 0.174, 1.653, 0, -0.089, 0.694, PAINT), tubeX(0.101, 2.331, 0, 0.032, 0, 14, STEEL),
    ...mirror([box(0.172, 0.236, 0.411, 1.045, 0.019, 0.092, color)])];
  return { ...spec, mounts: { 0: { yaw, pitch: rocketTubes(def) } } };
}

/**
 * UAZ-469: boxy 4×4 with a short bonnet, upright framed windscreen, steel doors with canvas uppers, canvas top
 * with side and rear windows, slotted grille between round headlamps, spare wheel on the tailgate.
 */
function uazModel(def) {
  const khaki = 0x77765b, color = 0x555f3a;
  const spec = fitCab(def,
    { zB: -1.829, zF: 0.969, yB: 0.507, yF: 0.611, yBelt: 1.256, yRoof: 1.984, w: 1.621, rake: 0.283, door: [-0.219, 0.625], split: true, pillar: 0.059,
      frontWall: 0.102, rearWin: true, upper: khaki, panes: [[-1.021, -0.263]], sill: 0.107, cap: 0.102, well: [-1.19, 0.37], roofCrown: 0.034 },
    { tilt: 0.39, wheelFwd: 0.388, wheelUp: 0.391, wheelR: 0.167, hump: 0.116 });
  const parts = [...spec.hull, ...runningGear(def, -1.778, 1.884, 0.483, { railX: 0.349 }),
    side([[0.883, 0.812], [1.728, 0.821], [1.905, 0.736], [1.902, 1.141], [1.73, 1.212], [0.921, 1.308]], 1.514, PAINT),
    box(1.469, 0.302, 0.258, 0, 0.759, 1.78, PAINT), box(1.799, 0.116, 0.137, 0, 0.631, 1.921, STEEL), box(1.677, 0.117, 0.128, 0, 0.616, -1.865, STEEL),
    box(1.598, 0.082, 1.42, 0, 2.009, -1.107, khaki), box(0.193, 0.224, 0.256, 0.328, 1.062, -1.922, STEEL),
    tubeZ(0.377, 0.376, -2.127, -1.899, 0.328, 1.062, 18, RUBBER), tubeZ(0.221, 0.217, -2.153, -2.121, 0.328, 1.062, 14, color),
    tubeZ(0.084, 0.083, -2.173, -2.147, 0.328, 1.062, 10, STEEL),
    ...mirror([tubeZ(0.129, 0.131, 1.874, 1.951, 0.563, 0.994, 14, color), tubeZ(0.094, 0.095, 1.941, 1.963, 0.563, 0.994, 16, INT.LAMP),
      tubeZ(0.051, 0.051, 1.887, 1.939, 0.624, 0.813, 10, INT.AMBER), box(0.16, 0.102, 0.064, 0.704, 0.811, -1.834, INT.RED),
      box(0.103, 0.052, 1.378, 0.842, 0.521, 0.031, STEEL), box(0.057, 0.211, 0.153, 0.836, 1.09, -0.238, color),
      box(0.033, 0.031, 0.136, 0.828, 1.193, -0.831, STEEL), box(0.132, 0.033, 0.054, 0.866, 1.388, 0.891, STEEL),
      box(0.041, 0.159, 0.085, 0.925, 1.44, 0.89, DARK), box(0.098, 0.109, 0.644, 0.782, 0.761, 0.025, color),
      box(0.191, 0.083, 0.132, 0.671, 0.56, -0.15, DARK)])];
  for (const y of [0.879, 1.071]) {
    parts.push(box(0.638, 0.121, 0.047, 0, y, 1.91, DARK));
    for (const s of [-1, 1]) parts.push(tubeZ(0.061, 0.061, 1.89, 1.934, s * 0.315, y, 10, DARK));
    for (let j = -4; j <= 4; j++) parts.push(box(0.012, 0.098, 0.017, j * 0.065, y, 1.935, STEEL));
  }
  for (let i = -3; i <= 3; i++) parts.push(box(0.032, 0.032, 0.711, i * 0.127, 1.262, 1.348, color, 0.113));
  for (const s of [-1, 1]) {
    for (const y of [1.19, -1.19]) parts.push(coilSpring(s * 0.751, y, 0.37, 0.247, color), box(0.176, 0.123, 0.642, s * 0.772, 0.928, y, PAINT));
    parts.push(box(0.034, 0.534, 0.033, s * 0.79, 1.59, -0.639, color), box(0.038, 0.563, 0.042, s * 0.788, 1.608, -1.014, khaki, -0.314),
      box(0.039, 0.713, 0.041, s * 0.796, 0.898, -0.938, color, -0.413), box(0.038, 0.633, 0.047, s * 0.82, 0.913, -0.307, color, -0.407));
    for (let j = 0; j < 4; j++) parts.push(box(0.04, 0.056, 0.071, s * 0.821, 1.269, -1.169 - j * 0.19, DARK));
  }
  return { scheme: { base: [0x697449], panels: true }, hull: parts, cabin: spec.cabin, glass: spec.glass, lamps: [0.563, 0.994, 1.974],
    wheel: truckTyre(0.37, 0.217, { hub: color, lugs: 22 }) };
}

/**
 * GAZ Tigr-M: long sloping bonnet with a bull bar, tall armoured four-door cabin with thick armoured glass and
 * firing ports, roof hatch with a shielded Kord, rear door carrying the spare wheel.
 */
function tigrModel(def) {
  const color = 0x798849, olive = 0x465030;
  const spec = fitCab(def,
    { zB: -2.427, zF: 1.098, yB: 0.542, yF: 0.749, yBelt: 1.595, yRoof: 2.244, w: 2.214, rake: 0.192, split: true, door: [-0.042, 0.832], armoured: true,
      windowBorder: 0.098, windowSill: 0.086, windowCap: 0.129, pillar: 0.105, panes: [[-1.941, -1.395], [-0.91, -0.273]], sill: 0.221, cap: 0.164,
      well: [-1.45, 0.53], rearWin: true },
    { tilt: 0.384, wheelFwd: 0.419, wheelR: 0.182, hump: 0.139 });
  const parts = [...spec.hull, ...runningGear(def, -2.44, 2.473, 0.659),
    side([[1.013, 1.168], [2.459, 1.179], [2.531, 1.295], [1.878, 1.581], [1.037, 1.676]], 2.116, PAINT),
    top([[-0.811, 1.027], [-0.719, 1.89], [-0.538, 2.126], [0.538, 2.126], [0.719, 1.89], [0.811, 1.027]], 1.442, 0.197, color, 0.872, [0, -0.093]),
    box(1.289, 0.568, 1.38, 0, 0.944, 1.805, olive), box(2.185, 0.234, 0.21, 0, 0.821, 2.507, PAINT), box(1.838, 0.119, 0.197, 0, 0.65, 2.569, DARK),
    box(1.124, 0.295, 0.084, 0, 1.143, 2.508, DARK), box(1.349, 0.063, 0.075, 0, 1.398, 2.661, DARK), box(1.876, 0.068, 0.078, 0, 0.958, 2.695, DARK),
    box(1.193, 0.156, 0.177, 0, 0.765, 2.689, STEEL), cyl(0.618, 0.664, 0.128, 22, 0, 2.351, -0.25, olive),
    cyl(0.536, 0.557, 0.113, 18, 0, 2.424, -0.25, color), box(0.836, 0.084, 0.601, 0, 2.488, -0.571, PAINT),
    box(0.418, 0.259, 0.261, -0.441, 1.384, -2.511, olive), tubeZ(0.526, 0.531, -2.807, -2.495, -0.441, 1.384, 18, RUBBER),
    tubeZ(0.33, 0.341, -2.838, -2.79, -0.441, 1.384, 16, color), tubeZ(0.121, 0.122, -2.877, -2.818, -0.441, 1.384, 10, STEEL),
    box(2.188, 0.152, 0.167, 0, 0.636, -2.476, DARK), ...mirrors(1.101, 1.748, 0.958, 0.208),
    ...mirror([box(0.139, 0.141, 0.428, 1.061, 1.253, 1.325, PAINT), box(0.144, 0.072, 1.471, 1.128, 0.573, 0.086, DARK),
      box(0.304, 0.349, 0.191, 0.793, 1.147, 2.448, PAINT), tubeZ(0.111, 0.114, 2.491, 2.56, 0.733, 1.138, 12, olive),
      tubeZ(0.079, 0.082, 2.55, 2.581, 0.733, 1.138, 12, INT.LAMP), tubeZ(0.049, 0.049, 2.499, 2.557, 0.908, 1.183, 10, INT.AMBER),
      box(0.078, 0.707, 0.069, 0.591, 1.049, 2.68, DARK, -0.103, 0, 0.198), box(0.514, 0.061, 0.077, 0.829, 1.318, 2.661, DARK, 0, 0.116, -0.194),
      box(0.074, 0.419, 0.079, 1.042, 1.13, 2.611, DARK, 0.171, 0, -0.337), box(0.049, 0.261, 0.062, 0.838, 0.818, 2.591, STEEL),
      box(0.283, 0.129, 0.073, 0.911, 0.812, -2.462, INT.RED), box(0.153, 0.852, 0.052, 1.041, 1.521, -2.439, olive),
      box(0.062, 0.193, 0.098, 1.071, 1.964, -2.489, STEEL), box(0.075, 0.225, 0.123, 1.112, 1.462, 0.916, DARK),
      tubeX(0.091, 0.224, 0.841, 2.291, 0.719, 10, olive), ...[0, 1].map((z) => cyl(0.064, 0.063, 0.316, 10, 0.843, 2.361, 0.657 + z * 0.186, STEEL, -0.59))])];
  for (let i = 0; i < 5; i++) parts.push(box(1.093, 0.019, 0.031, 0, 1.028 + i * 0.055, 2.555, STEEL));
  for (const s of [-1, 1]) {
    for (const y of [1.85, -1.45]) parts.push(coilSpring(s * 0.958, y, 0.53, 0.437, DARK));
    for (const z of [-1.664, -0.591]) parts.push(tubeX(0.078, 0.057, s * 1.098, 1.952, z, 10, olive));
    for (const z of [-2.128, -1.115, -0.194]) parts.push(box(0.034, 0.795, 0.039, s * 1.114, 1.831, z, olive));
    parts.push(box(0.061, 0.057, 1.862, s * 1.112, 1.533, -1.218, olive), box(0.038, 0.341, 0.073, s * 1.119, 1.407, -0.347, olive, -0.447),
      box(0.052, 0.177, 0.091, s * 1.298, 1.497, 0.924, DARK));
  }
  const barrel = def.mounts[0].barrel;
  const station = { yaw: [cyl(0.368, 0.368, 0.1, 14, 0, -0.18, 0, DARK), cyl(0.308, 0.308, 0.12, 14, 0, -0.12, 0, PAINT), box(0.12, 0.331, 0.12, 0, 0.014, 0, DARK),
      box(0.286, 0.418, 0.072, 0.237, 0.191, -0.456, color, -0.18), box(0.312, 0.093, 0.614, 0.152, 0.041, -0.225, olive)],
    pitch: [box(0.14, 0.17, 0.9, 0, 0, 0.2, DARK), box(0.2, 0.22, 0.28, 0.17, -0.06, 0.04, CRATE), box(0.05, 0.08, 0.2, -0.05, 0.12, -0.15, DARK),
      tubeZ(0.026, 0.022, 0.6, barrel - 0.027, 0, 0.03, 8, STEEL), tubeZ(0.045, 0.045, barrel - 0.101, barrel, 0, 0.03, 8, DARK),
      box(0.02, 0.1, 0.02, 0, 0.1, 0.65, DARK)] };
  return { scheme: { base: [0x849552], panels: true }, hull: parts, glass: spec.glass, cabin: spec.cabin, lamps: [0.733, 1.138, 2.594],
    wheel: truckTyre(0.53, 0.354, { hub: color, lugs: 21 }), mounts: { 0: station } };
}

/**
 * ZSA-T Linza armoured ambulance (Milestone 4, after the reference photos): 4×4 MRAP chassis with a short, faceted
 * armoured bonnet (slotted grille, recessed round lamps, angular wings), a tall cab with a big two-piece armoured
 * windscreen and a snorkel up the right A-pillar, and a flat-sided medical module behind it carrying white discs
 * with red crosses, vent louvres, a side door with a fold-down step, a rear door with a roof ladder, and a
 * telescopic antenna mast.
 */
function linzaModel(def) {
  const color = 0x343c37, darkGrey = 0x525c50, red = 0xac2431;
  const spec = fitCab(def,
    { zB: 0.227, zF: 1.899, yB: 0.954, yF: 1.097, yBelt: 2.096, yRoof: 2.846, w: 2.18, rake: 0.361, split: false, door: [0.641, 1.481], quarter: false,
      rearWin: false, pillar: 0.128, frontWall: 0.095, armoured: true },
    { only: [0, 1], tilt: 0.55, wheelUp: 0.45, wheelFwd: 0.39 });
  const hull = [...runningGear(def, -3.069, 3.041, 0.847), ...spec.hull, ...mirrors(1.07, 2.364, 1.596, 0.267),
    ...mirror([box(0.041, 0.284, 0.037, 1.337, 2.172, 1.596, DARK)]), box(2.066, 1.666, 0.133, 0, 1.996, 0.188, DARK),
    box(2.221, 0.07, 0.511, 0, 2.864, 1.486, color, 0.069),
    side([[1.765, 1.032], [1.765, 2.113], [2.45, 1.989], [3.091, 1.745], [3.177, 1.567], [3.139, 0.904]], 1.503, PAINT),
    box(1.226, 0.603, 0.098, 0, 1.291, 3.163, DARK),
    ...Array.from({ length: 8 }, (_, i) => box(0.067, 0.614, 0.083, (i - 3.5) * 0.149, 1.301, 3.231, darkGrey, 0.081)),
    box(1.281, 0.184, 0.162, 0, 1.681, 3.139, color), box(2.125, 0.244, 0.248, 0, 0.913, 3.164, color), box(0.901, 0.351, 0.213, 0, 0.707, 3.116, color),
    tubeX(0.106, 0.636, 0, 0.867, 3.304, 14, DARK), box(0.514, 0.127, 0.042, 0, 1.071, 3.309, 0x88493a), box(2.275, 0.147, 3.281, 0, 1.031, -1.493, color),
    box(2.24, 1.962, 0.088, 0, 2.056, 0.115, PAINT), box(2.314, 0.115, 3.374, 0, 3.063, -1.492, darkGrey), box(2.357, 0.052, 3.408, 0, 3.012, -1.491, color),
    box(1.607, 0.094, 1.144, 0, 3.131, -0.806, color), tubeX(0.136, 1.421, 0, 3.225, -0.204, 16, DARK), cyl(0.033, 0.072, 1.21, 10, 0.89, 3.675, -0.055, color),
    cyl(0.055, 0.055, 0.089, 10, 0.89, 4.309, -0.055, red), cyl(0.075, 0.081, 1.042, 10, -1.116, 2.336, 1.788, DARK, -0.35),
    tubeZ(0.108, 0.106, 1.071, 1.681, -1.117, 2.826, 14, DARK), box(2.276, 0.132, 0.25, 0, 0.778, -3.052, DARK)];
  const cabin = spec.cabin;
  cabin.ownBay = true;
  cabin.parts = [];
  for (const x of [1, -1]) {
    hull.push(...[-2.801, -1.783, -0.493].flatMap((z) => [box(0.066, 0.096, 0.203, x * 0.976, 3.147, z, color),
        tubeX(0.049, 0.085, x * 0.976, 3.18, z, 9, STEEL)]),
      box(0.492, 0.121, 0.357, x * 0.755, 3.156, -2.209, darkGrey),
      ...[0, 1, 2, 3, 4].map((z) => box(0.352, 0.034, 0.021, x * 0.755, 3.216, -2.091 - z * 0.058, DARK)),
      side([[1.172, 0.867], [1.444, 1.345], [2.415, 1.343], [2.658, 1.227], [2.844, 0.81], [3.204, 0.806], [3.152, 1.493], [2.717, 1.752], [1.824, 1.918],
          [1.503, 1.784]],
        0.596, PAINT, x * 0.998),
      side([[1.393, 1.37], [2.414, 1.37], [2.636, 1.266], [2.794, 0.911], [2.692, 0.913], [2.542, 1.207], [2.394, 1.288], [1.443, 1.283], [1.215, 0.782],
          [1.121, 0.782]],
        0.513, color, x * 1.067),
      box(0.524, 0.469, 0.143, x * 0.873, 1.364, 3.132, color), tubeZ(0.149, 0.149, 3.177, 3.245, x * 0.859, 1.398, 16, DARK),
      tubeZ(0.098, 0.098, 3.236, 3.262, x * 0.859, 1.398, 16, INT.LAMP), box(0.155, 0.068, 0.034, x * 1.031, 1.169, 3.213, INT.AMBER),
      box(0.152, 0.245, 0.127, x * 0.344, 0.619, 3.193, STEEL), tubeX(0.074, 0.246, x * 0.344, 0.537, 3.221, 10, DARK),
      box(0.295, 0.092, 1.296, x * 1.089, 0.939, 0.602, color), box(0.254, 0.077, 0.981, x * 1.097, 0.642, 0.605, STEEL),
      ...[0.145, 1.049].map((z) => box(0.073, 0.327, 0.065, x * 1.174, 0.809, z, color)), box(0.064, 0.284, 0.328, x * 1.085, 2.187, 0.441, color),
      ...[0, 1, 2, 3].map((y) => box(0.078, 0.024, 0.29, x * 1.097, 2.096 + y * 0.058, 0.442, darkGrey)),
      box(0.088, 1.937, 3.194, x * 1.089, 2.057, -1.493, PAINT), box(0.381, 0.345, 3.072, x * 1.071, 1.54, -1.429, darkGrey),
      box(0.204, 0.074, 3.083, x * 1.187, 1.736, -1.43, PAINT, 0, 0, -x * 0.434),
      side([[0.108, 0.848], [0.108, 1.47], [-1.185, 1.47], [-0.814, 0.848]], 0.442, PAINT, x * 1.025), box(0.399, 0.84, 0.403, x * 1.028, 0.973, -2.745, color),
      box(0.417, 0.067, 0.387, x * 1.027, 1.135, -2.748, darkGrey), box(0.456, 0.853, 0.048, x * 1.023, 0.678, -2.404, RUBBER),
      box(0.337, 0.187, 0.087, x * 0.94, 0.931, -3.169, DARK), box(0.24, 0.106, 0.045, x * 0.94, 0.938, -3.227, red),
      tubeX(0.315, 0.024, x * 1.14, 2.39, -1.497, 32, 0xe7e9e0), box(0.017, 0.411, 0.121, x * 1.158, 2.39, -1.497, red),
      ...[-1, 1].map((s) => box(0.017, 0.122, 0.151, x * 1.158, 2.39, -1.497 + s * 0.135, red)), box(0.083, 1.985, 0.091, x * 1.092, 2.041, -3.105, color),
      ...[-0.222, -0.889, -1.556, -2.223, -2.738].map((z) => box(0.024, 0.049, 0.099, x * 1.265, 1.556, z, DARK)),
      ...Array.from({ length: 10 }, (_, j) => tubeX(0.023, 0.035, x * 1.155, 3.059, -2.964 + j * 0.329, 8, STEEL)));
    for (const z of [-0.603, -1.903]) {
      const y = z < -1 ? 1.75 : 1.15;
      cabin.parts.push(box(0.492, 0.106, 0.517, x * 0.62, y - 0.053, z, 0x49584c), box(0.493, 0.572, 0.076, x * 0.62, y + 0.256, z - 0.249, color),
        box(0.472, y - 1.077, 0.432, x * 0.62, (y + 1.047) / 2, z, darkGrey));
    }
    cabin.doors.push({ side: x, axis: 'y', open: -x * 1.47, x: x * 1.045, y: 1.105, z: -3.105, seats: [2, 3, 4, 5], glass: [],
      geo: [box(1.034, 1.894, 0.094, -x * 0.523, 0.947, 0, PAINT), box(0.917, 1.76, 0.031, -x * 0.519, 0.946, -0.054, darkGrey),
        box(0.07, 0.347, 0.065, -x * 0.922, 0.918, -0.09, DARK), ...[0.286, 1.545].map((y) => box(0.146, 0.088, 0.088, -x * 0.051, y, -0.055, STEEL))] });
  }
  const parts = [];
  for (const x of [0.597, 0.912]) {
    parts.push(box(0.037, 1.831, 0.041, x, 2.049, -3.284, STEEL), ...[1.237, 2.872].map((y) => box(0.044, 0.044, 0.21, x, y, -3.201, color)));
  }
  for (let i = 0; i < 7; i++) parts.push(box(0.332, 0.035, 0.045, 0.755, 1.111 + i * 0.278, -3.286, STEEL));
  const at = cabin.doors.find((door) => door.side === 1 && door.z < -3);
  at.geo.push(...parts.map((g) => g.translate(-at.x, -at.y, -at.z)));
  return { scheme: { base: [0x4a5549], panels: true }, hull, cabin, glass: spec.glass, lamps: [0.859, 1.398, 3.274],
    wheel: truckTyre(def.wheelRadius, 0.426, { hub: color, lugs: 24 }), mounts: {} };
}

/** Half-ring wheel-arch lip standing on its two ends. */
function coilSpring(x, y, z, w, color) {
  const parts = [];
  for (const [r, dir] of [[z + 0.143, 1], [z + 0.062, -1]]) {
    for (let j = 0; j <= 10; j++) {
      const ang = 0.227 + (dir > 0 ? j : 10 - j) * (Math.PI - 0.454) / 10;
      parts.push([y + r * Math.cos(ang), z + r * Math.sin(ang)]);
    }
  }
  return side(parts, w, color, x);
}

/** The supply, combat-support and passenger trucks: one cab and frame, three bodies. */
function flatbedTruck(def) {
  const isOst = def.key === 'ost', isAtcst = def.key === 'atcst', isSupply = def.key === 'supply', z = isAtcst ? -4.731 : isOst ? -4.213 : -3.568,
    z1 = isAtcst ? 1.93 : isOst ? 1.12 : 1.177, zF = isAtcst ? 4.643 : isOst ? 3.841 : 3.445, zB = isAtcst ? 2.974 : isOst ? 1.984 : 1.658,
    y = isAtcst ? 1.453 : isOst ? 1.495 : 1.388, yRoof = isAtcst ? 3.137 : isOst ? 3.148 : 2.944, yBelt = yRoof - (isOst ? 0.58 : 0.731), w = isOst ? 2.298 : 2.406,
    hw = w / 2, color = isSupply ? 0x73695b : isOst ? 0x4f5847 : 0x414937, wr = def.wheelRadius;
  const spec = fitCab(def,
    { zB, zF, w, yB: wr * 2 + 0.078, yF: wr * 2 + 0.302, yRoof, yBelt, split: isOst, rake: isOst ? 0.114 : 0.224, door: [zB + (isSupply ? 0.414 : 0.235), zF - 0.342],
      pillar: 0.077, rearWin: !isOst, armoured: isOst, windowBorder: isOst ? 0.163 : 0.089, windowSill: 0.073, windowCap: 0.094 },
    { wheelR: 0.192, tilt: 0.534, hump: isSupply ? 0 : 0.164 });
  const step = z1 - z, z2 = (z1 + z) / 2, h = isOst ? 0.839 : 0.787, size = isAtcst ? 3 : 2;
  const parts = [...spec.hull, ...runningGear(def, z, zF, wr + 0.454, { railX: 0.628 }), ...rearEnd(z + 0.02, y - 0.272, 1.221),
    ...mirrors(hw - 0.013, yBelt + 0.168, zF - (isOst ? 0.091 : 0.135), 0.216), box(1.533, 0.431, zF - z - 0.173, 0, y - 0.336, (zF + z) / 2, DARK),
    box(2.473, 0.118, step, 0, y, z2, color), box(2.446, h, 0.073, 0, y + h / 2 + 0.05, z1 - 0.027, PAINT), box(w, 0.311, 0.147, 0, 1.294, zF + 0.029, PAINT),
    box(w + 0.094, 0.182, 0.247, 0, 0.988, zF + 0.115, STEEL), box(2.129, 0.162, 0.206, 0, 1.132, zF + 0.061, color),
    box(isOst ? 0.729 : 1.452, isOst ? 0.638 : 0.304, 0.074, 0, 1.552, zF + 0.032, DARK), box(w - 0.079, 0.093, 0.141, 0, yRoof - 0.011, zF - 0.149, color),
    cyl(0.336, 0.357, 0.077, 16, 0.491, yRoof + 0.107, zF - 0.956, color), ...airFilter(-0.905, zB - 0.166, 1.127, yRoof - 0.092),
    ...exhaust(0.937, zB - 0.144, 1.18, yRoof - 0.145), ...spareWheel(0, y + 0.586, (z1 + zB) / 2, wr, 0.341),
    box(1.432, 0.413, zB - z1, 0, y - 0.117, (z1 + zB) / 2, STEEL)];
  const y2 = isOst ? 8 : 4;
  for (let i = 0; i < y2; i++) parts.push(box(isOst ? 0.681 : 1.399, 0.025, 0.053, 0, 1.552 + (i - (y2 - 1) / 2) * 0.073, zF + 0.081, color));
  for (const x2 of [-0.241, 0, 0.241]) parts.push(box(0.103, 0.064, 0.097, x2, yRoof + 0.068, zF - 0.284, INT.AMBER));
  const x = isOst ? 0.954 : 0.917, y3 = isOst ? 1.436 : 1.551;
  for (const s of [-1, 1]) {
    parts.push(box(0.046, 0.178, 0.044, s * (hw + 0.192), yBelt - 0.091, zF - (isOst ? 0.128 : 0.169), DARK),
      tubeZ(0.148, 0.148, zF - 0.016, zF + 0.104, s * x, y3, 14, color), tubeZ(0.103, 0.113, zF + 0.093, zF + 0.125, s * x, y3, 14, INT.LAMP),
      box(0.154, 0.071, 0.055, s * 0.973, 1.146, zF + 0.173, INT.AMBER),
      box(0.045, 0.348, 0.05, s * 0.77, yBelt + 0.138, zF - 0.047, STEEL, 0.235, 0, s * 0.713), box(0.342, 0.129, 0.595, s * 0.972, 1.097, zB + 0.177, STEEL),
      box(0.336, 0.071, 0.497, s * 0.97, 0.813, zB + 0.149, DARK), box(0.051, 0.306, 0.068, s * 1.044, 0.964, zB + 0.234, STEEL),
      box(0.176, 0.201, step, s * 1.098, y - 0.122, z2, STEEL), box(0.061, h, step, s * 1.19, y + 0.05 + h / 2, z2, PAINT));
    if (isOst) {
      parts.push(box(0.365, 0.995, 0.119, s * 0.956, 1.957, zF + 0.034, PAINT), box(0.062, 0.785, 0.056, s * 0.755, 2.113, zF + 0.033, color),
        box(0.846, 0.054, 0.061, s * 0.554, 2.497, zF + 0.032, color), box(0.14, 0.138, 0.099, s * 0.502, 0.988, zF + 0.253, DARK),
        box(0.431, 0.421, 0.123, s * 1.027, 1.419, zF + 0.003, color), box(0.309, 0.258, 0.074, s * 1.021, 2.139, zF + 0.104, color));
      for (let j = -1; j <= 1; j++) {
        parts.push(box(0.018, 0.343, 0.029, s * x + j * 0.083, y3, zF + 0.141, STEEL), box(0.321, 0.028, 0.069, s * x, y3 + j * 0.163, zF + 0.118, STEEL));
      }
    } else parts.push(box(2.261, 0.092, 0.076, 0, 1.912 + s * 0.119, zF + 0.019, PAINT));
    for (const y4 of axleZs(def)) {
      parts.push(coilSpring(s * 1.016, y4, wr, 0.458, STEEL), box(0.417, 0.451, 0.051, s * 1.008, wr + 0.035, y4 - wr - 0.124, RUBBER));
    }
    for (let j = 0; j <= size; j++) {
      const z4 = z + 0.066 + j * (step - 0.132) / size;
      parts.push(box(0.109, h + 0.114, 0.126, s * 1.212, y + 0.051 + h / 2, z4, color), box(0.115, 0.075, 0.149, s * 1.213, y + 0.198, z4, STEEL));
    }
    for (let j = 0; j < size; j++) {
      const z4 = (step - 0.132) / size, z5 = z + 0.066 + (j + 0.5) * z4;
      for (let k = 0; k < 5; k++) parts.push(box(0.042, 0.053, z4 - 0.124, s * 1.229, y + 0.136 + k * (h - 0.151) / 4, z5, k === 2 ? color : PAINT));
      for (const s2 of [-1, 1]) {
        parts.push(box(0.094, 0.119, 0.144, s * 1.221, y + 0.061, z5 + s2 * z4 * 0.347, STEEL),
          box(0.021, 0.044, 0.096, s * 1.258, y + 0.344, z5 + s2 * z4 * 0.338, DARK));
      }
    }
    const z3 = isSupply ? 0.179 : isAtcst ? -0.248 : 0.627;
    parts.push(...lockerBox(s * 0.986, 0.929, z3 + 0.59, 0.463, 0.61, 0.648), ...fuelTank(s * 0.956, 0.935, z3 - 0.419, 1.201, 0.323),
      box(0.585, 0.225, 1.942, s * 0.882, 1.244, z3, STEEL));
  }
  const seats = def.seats.map((seat, i) => i).filter((i) => !spec.cabin.seats.includes(i));
  spec.cabin.ownBay = true;
  for (const i of seats) {
    const seat = def.seats[i], [x2, y4, z3] = seat.pos, legRoom = def.ride + y4 - (isOst ? 0.037 : 0);
    parts.push(box(0.469, 0.109, 0.47, x2, legRoom - 0.054, z3, 0x484936), box(0.117, legRoom - y - 0.128, 0.302, x2, (legRoom + y) / 2 - 0.029, z3, STEEL),
      box(0.459, 0.436, 0.082, x2, legRoom + 0.148, z3 + (seat.face ? 0.249 : -0.249), color));
    if (isOst) spec.cabin.fit[i] = { drop: 0.037, scale: 0.867, legRoom: legRoom - y - 0.059 };
  }
  const mounts = {};
  if (isOst) {
    parts.push(box(1.601, 0.081, step, 0, 3.138, z2, PAINT), box(1.608, 0.097, 0.128, 0, 3.118, z, color), box(2.257, 0.101, 0.186, 0, 0.925, z - 0.091, STEEL),
      box(1.408, 0.353, 0.083, 0, 2.254, zF + 0.023, PAINT),
      front([[-1.219, 2.201], [-1.219, 2.743], [-0.802, 3.143], [0.802, 3.143], [1.219, 2.743], [1.219, 2.201]], z1 - 0.084, z1, PAINT));
    for (const s of [-1, 1]) {
      parts.push(box(0.094, 0.671, step, s * 1.165, 2.463, z2, PAINT), box(0.635, 0.079, step, s * 0.986, 2.933, z2, PAINT, 0, 0, -s * 0.759),
        front([[s * 0.778, 1.51], [s * 1.212, 1.51], [s * 1.212, 2.737], [s * 0.8, 3.138], [s * 0.778, 3.138]], z - 0.039, z + 0.052, PAINT),
        box(0.081, 1.563, 0.093, s * 0.805, 2.328, z - 0.012, color), box(0.208, 0.152, 0.069, s * 1.032, 1.652, z - 0.046, INT.RED),
        box(0.082, 0.639, 0.067, s * 0.932, 1.204, z - 0.087, DARK));
      for (let j = 0; j < 7; j++) {
        const z3 = z + 0.061 + (step - 0.122) * j / 6;
        parts.push(box(0.073, 0.574, 0.052, s * 1.202, 2.501, z3, color), box(0.618, 0.036, 0.052, s * 1.021, 2.955, z3, color, 0, 0, -s * 0.759));
      }
      for (const z3 of [-3.74, -1.678, 0.37]) {
        parts.push(box(0.069, 0.253, 0.29, s * 1.206, 2.549, z3, DARK), box(0.049, 0.184, 0.213, s * 1.238, 2.55, z3, LENS));
      }
      spec.cabin.doors.push({ side: s, x: s * 0.779, y: y + 0.062, z, axis: 'y', open: -s * 1.736, seats,
        geo: [box(0.767, 1.522, 0.087, -s * 0.387, 0.766, 0, PAINT), box(0.291, 0.249, 0.047, -s * 0.394, 1.124, -0.053, color),
          box(0.221, 0.177, 0.043, -s * 0.394, 1.125, -0.082, LENS), box(0.04, 0.32, 0.055, -s * 0.624, 0.521, -0.065, STEEL),
          ...[0.267, 1.316].map((y4) => box(0.154, 0.091, 0.064, 0, y4, -0.044, STEEL))] });
    }
  } else {
    spec.cabin.doors.push({ x: 0, y: y + 0.06, z, axis: 'x', open: -1.714, seats,
      geo: [box(2.322, 0.771, 0.077, 0, 0.384, 0, PAINT), ...[0.134, 0.374, 0.614].map((y4) => box(2.27, 0.063, 0.043, 0, y4, -0.043, color))] });
    const mount = def.mounts[0], po = mount.pos[2], h2 = mount.pos[1] + def.ride - y;
    parts.push(cyl(0.276, 0.418, h2 - 0.091, 14, 0, y + h2 / 2, po, color), cyl(0.571, 0.585, 0.13, 16, 0, y + 0.101, po, STEEL));
    for (const s of [-1, 1]) {
      const z3 = isAtcst ? -1.894 : -1.761;
      parts.push(box(0.581, 0.432, 0.737, s * 0.819, y + 0.265, z3, CRATE),
        ...[-0.209, 0.209].map((z4) => box(0.602, 0.451, 0.043, s * 0.819, y + 0.267, z3 + z4, color)));
    }
    const yaw = [cyl(0.442, 0.476, 0.156, 16, 0, -0.038, 0, DARK), ...mirror([box(0.115, 0.354, 0.434, isAtcst ? 0.234 : 0.267, 0.167, 0, PAINT)])];
    const pitch = [tubeX(0.142, 0.562, 0, 0, 0, 12, STEEL)];
    if (isAtcst) {
      pitch.push(box(0.381, 0.337, 0.684, 0, 0.053, 0.128, color), box(0.286, 0.176, 0.055, 0, 0.103, 0.479, LENS));
      for (const [x2, y4] of mount.muzzles) {
        pitch.push(tubeZ(0.103, 0.103, -0.676, mount.barrel - 0.049, x2, y4, 14, 0x6c754e),
          tubeZ(0.115, 0.115, mount.barrel - 0.111, mount.barrel - 0.006, x2, y4, 14, DARK),
          tubeZ(0.086, 0.086, mount.barrel - 0.01, mount.barrel, x2, y4, 12, color), tubeZ(0.113, 0.113, -0.729, -0.644, x2, y4, 12, STEEL));
      }
      for (const z3 of [-0.459, 0.461]) pitch.push(box(1.083, 0.468, 0.081, 0, 0, z3, PAINT));
    } else {
      yaw.push(...mirror([box(0.134, 0.221, 0.385, 0.373, 0.172, -0.065, color), tubeX(0.091, 0.095, 0.316, mount.trunnion[1], mount.trunnion[2], 12, STEEL)]));
      pitch.push(box(0.402, 0.301, 0.749, 0, 0.017, 0.219, PAINT), box(0.233, 0.112, 0.247, 0, 0.207, 0.071, STEEL),
        box(0.183, 0.077, 0.031, 0, 0.21, 0.201, LENS), tubeZ(0.11, 0.075, 0.543, 0.914, 0, 0, 12, color),
        tubeZ(0.058, 0.049, 0.867, mount.barrel, 0, 0, 12, STEEL), tubeZ(0.075, 0.074, mount.barrel - 0.197, mount.barrel - 0.005, 0, 0, 12, DARK));
    }
    mounts[0] = { yaw, pitch };
  }
  return { scheme: { base: [isSupply ? 0xb7a68c : isOst ? 0x767954 : 0x677051], panels: true }, hull: parts, glass: spec.glass, cabin: spec.cabin,
    lamps: [x, y3, zF + 0.135], wheel: truckTyre(wr, 0.421, { hub: color, lugs: 22 }), mounts };
}

export const TRUCK_MODELS = {
  truck: truckModel, supply: flatbedTruck, atcst: flatbedTruck, ost: flatbedTruck, sam: samModel, radar: radarModel, mlrs: mlrsModel, tel: telModel,
  grad: gradModel, smerch: smerchModel, uaz: uazModel, tigr: tigrModel, linza: linzaModel,
};

export { fuelTank, lockerBox, rearEnd };

/** Eight-wheeled missile and radar carrier: cab, frame, engine bay and lockers. */
function heavyChassis(def) {
  const isRadar = def.key === 'radar', isSmerch = def.key === 'smerch', wr = def.wheelRadius, w = isRadar ? 2.598 : 2.962, x = w / 2,
    zB = isRadar ? 3.542 : isSmerch ? 3.388 : 4.468, z = isRadar ? 5.232 : isSmerch ? 5.913 : 6.384, d = -def.half[2] + 0.094,
    yRoof = isRadar ? 2.934 : isSmerch ? 3.017 : 3.085, yBelt = yRoof - 0.853, z2 = Math.max(...axleZs(def)) + wr + 0.075,
    size = isSmerch ? 0x736a3c : isRadar ? 0x606947 : 0x747337, color = isSmerch ? 0x554e32 : isRadar ? 0x434a36 : 0x50522f;
  const spec = fitCab(def,
    { w, zB, zF: z, yB: 2 * wr + 0.057, yF: 1.546, yRoof, yBelt, split: !isSmerch && 3, rake: -0.107, door: [zB + (isSmerch ? 1.159 : 0.248), z - 0.281],
      pillar: 0.091, windowBorder: 0.185, windowSill: 0.138, windowCap: 0.191, armoured: true,
      ...(isSmerch ? { panes: [[3.644, 4.266]], sill: 0.138, cap: 0.191 } : {}) },
    { wheelR: 0.184, wheelUp: isRadar ? 0.34 : 0.46, tilt: 0.448, anyDoor: true });
  const parts = [...spec.hull, ...runningGear(def, d, zB + 0.304, 1.037, { railX: 0.659 }),
    box(1.845, 0.771, zB - d + 0.323, 0, 0.998, (zB + d + 0.323) / 2, color), box(w - 0.048, 0.212, zB - d, 0, wr * 2 + 0.152, (zB + d) / 2, PAINT),
    side([[z2, 1.192], [z2 + 0.091, 0.572], [z - 1.144, 0.572], [z + 0.082, 1.144], [z + 0.082, 1.484], [z2, 1.485]], w - 0.042, PAINT),
    box(w + 0.072, 0.149, 0.224, 0, 1.216, z + 0.112, color), box(1.909, 0.51, 0.074, 0, 1.724, z + 0.034, DARK),
    box(w - 0.112, 0.127, 0.135, 0, yRoof - 0.018, z + 0.059, color), ...mirrors(x - 0.018, yBelt + 0.203, z - 0.089, 0.208), ...rearEnd(d, 1.157, x - 0.052),
    cyl(0.333, 0.347, 0.094, 16, 0.632, yRoof + 0.126, z - 0.892, color),
    ...mirror([box(0.047, 0.245, 0.053, x + 0.19, yBelt - 0.074, z - 0.122, DARK), tubeZ(0.144, 0.144, z - 0.019, z + 0.098, x - 0.21, 1.538, 12, color),
      tubeZ(0.09, 0.09, z + 0.063, z + 0.132, x - 0.21, 1.538, 12, INT.LAMP), box(0.12, 0.081, 0.077, x - 0.21, 1.803, z + 0.03, INT.AMBER),
      box(0.291, 0.127, 0.388, x - 0.159, 1.027, z2 + 0.304, STEEL), box(0.122, 0.143, 0.196, 0.973, 1.186, z + 0.237, DARK),
      box(0.463, 0.595, 0.088, x - 0.244, 0.937, d + 0.085, RUBBER)])];
  for (let i = -9; i <= 9; i++) parts.push(box(0.049, 0.484, 0.055, i * 0.098, 1.72, z + 0.078, color));
  for (const s of [-1, 1]) {
    for (const y of axleZs(def)) {
      parts.push(coilSpring(s * (x - 0.197), y, wr, 0.529, color), box(0.531, 0.136, 1.116, s * (x - 0.252), 2 * wr + 0.153, y, PAINT));
    }
    parts.push(...fuelTank(s * (x - 0.359), 0.972, isRadar ? -0.305 : -0.477, isRadar ? 1.19 : 1.32, 0.384),
      ...lockerBox(s * (x - 0.292), 1.055, isRadar ? 0.592 : 0.379, 0.532, 0.694, isSmerch ? 0.242 : 0.526),
      box(0.073, 0.297, 1.411, s * (x - 0.106), 1.344, -0.337, color), box(0.324, 0.947, 0.465, s * (x - 0.185), 1.042, d + 0.266, color));
    for (const z3 of isRadar ? [2.203, -2.355] : isSmerch ? [2.339, -3.274] : [2.533, -3.583]) {
      parts.push(box(0.406, 0.835, 0.348, s * (x - 0.161), 1.275, z3, PAINT), ...jack(s * (x - 0.099), z3, 0.805, 1.635));
    }
  }
  return { scheme: { base: [size], panels: true }, cabin: spec.cabin, glass: spec.glass, hull: parts, lamps: [x - 0.21, 1.538, z + 0.139],
    wheel: truckTyre(wr, isRadar ? 0.435 : 0.517, { hub: color, lugs: 26 }) };
}

/** The tube pack of a rocket launcher, with its straps and muzzle covers. */
function rocketTubes(def) {
  const isSmerch = def.key === 'smerch', mount = def.mounts[0], barrel = mount.barrel, r0 = isSmerch ? 0.187 : 0.068, x = isSmerch ? 1.223 : 0.756,
    color = isSmerch ? 0x554c2a : 0x424832, parts = [];
  for (const [x2, y2] of mount.muzzles) {
    parts.push(tubeZ(r0, r0, 0.013, barrel - 0.011, x2, y2, 12, PAINT), tubeZ(r0 * 1.048, r0 * 1.048, barrel - 0.123, barrel - 0.005, x2, y2, 12, color),
      tubeZ(r0 * 0.847, r0 * 0.847, barrel - 0.024, barrel, x2, y2, 12, DARK), tubeZ(r0 * 1.033, r0 * 1.033, -0.042, 0.076, x2, y2, 12, color),
      tubeZ(r0 * 0.812, r0 * 0.812, -0.049, -0.027, x2, y2, 12, isSmerch ? 0x82877c : DARK));
  }
  const y = isSmerch ? 0.09 : -0.217, h = isSmerch ? 1.317 : 0.412;
  for (const z of [barrel * 0.067, barrel * 0.361, barrel * 0.696, barrel * 0.967]) {
    parts.push(box(x * 2, 0.065, 0.097, 0, y, z, color), box(isSmerch ? 1.639 : x * 2, 0.063, 0.094, 0, h, z, color),
      ...mirror([box(0.056, h - y - (isSmerch ? 0.379 : 0), 0.099, x, (h + y) / 2 - (isSmerch ? 0.194 : 0), z, color)]));
    if (isSmerch) parts.push(...mirror([box(0.054, 0.613, 0.092, 1.015, 1.117, z, color, 0, 0, 0.812)]));
  }
  parts.push(...mirror([box(0.091, 0.09, barrel * 0.96, x - 0.092, y - 0.041, barrel * 0.494, color)]));
  if (isSmerch) {
    parts.push(box(0.72, 0.744, barrel * 0.949, 0, 0.472, barrel * 0.494, color),
      ...[0.25, 0.477, 0.696].map((y2) => box(0.68, 0.066, 0.154, 0, y2, 0.146, STEEL)));
  }
  return parts;
}
