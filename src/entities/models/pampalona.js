import * as THREE from 'three';
import {
  PAINT, TEAM, DARK, STEEL, RUBBER, GLASS, LENS,
  box, cyl, tubeZ, tubeX, sphere, cone, side, top, front, mirror, place, merge,
} from './kit.js';
import { INT, seat, fitCab, mirrors, truckTyre } from './cabs.js';
import {
  runningGear as chassis, mudguards, fuelTank, lockerBox, exhaust, airFilter, rearEnd, cargoBed, tilt, crates, axleZs, CRATE,
} from './trucks.js';
import { tracks, skirt, eraGrid, gun, smokeBank, cupola, scope, towCable, bin, hmg, grilles, lamp } from './armour.js';

/**
 * Pampalona roster, part 1 (ground forces), hand-built from the reference drawings and photos. Ground coordinates
 * (y = 0 on the ground at rest, +Z forward, +X to the vehicle's left); turret / launcher / gun parts relative to their
 * pivots in vehicle-defs.js. Glazed cabs (`glass`) are see-through with their interiors behind them (cabs.js); the
 * open PiM1301 carries its seats, dashboard and steering wheel in the hull. Families share builders: the PiM1A2 hull
 * (MBT, SEPv3, PiM1150 engineer), the PiM1126 8×8 hull (APC, recon car, SHORAA), the VAMP A4 cab (transport, AT and
 * HMG supply trucks, the Hurricane tractor), the PiM1087 cab (operations truck, MRT-53), the PiM202 4×4 (LTQRFV,
 * Vengeance, PiM997A3) and the PiM270 tracked launcher (both MLRS). Trailers (`trailer`) are authored straight behind
 * the hitch in the tractor's coordinates; the vehicle articulates them.
 */

// ------------------------------------------------------------------ paint

const NATO3 = { base: [0x4f5b3a, 0x66553a, 0x4f5b3a, 0x2f312d], scale: 2.3 };
const DESERT = { base: [0xb39c72] };
const SAND = { base: [0xa99474] };
const OD = { base: [0x4c5839] };
const ACV_CAMO = { base: [0x74905a, 0xa48a62, 0x5c6158], scale: 1.7 };
const WOODLAND = { base: [0x4b5937, 0x5f4c35, 0x2a2b26, 0x66704a], scale: 2.6 };
const CRATE2 = 0x6e6a45, RED = 0x7a1f1a, CERAMIC = 0x5b6448, SEAT_GREEN = 0x46513a, BLACK = 0x1e2022;

// ------------------------------------------------------------------ small helpers

/** Tube from (x0, y0, z0) to (x1, y1, z1): roll-cage bars, struts, rails. */
function bar(x0, y0, z0, x1, y1, z1, r = 0.035, color = PAINT, seg = 6) {
  const d = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0), L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return cyl(r, r, L, seg, 0, 0, 0, color).applyQuaternion(q).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** Off-road tyre on a six-spoke wheel (spokes on both faces, so it reads on either side of the vehicle). */
function spokeWheel(r, w, n = 6) {
  const p = [tubeX(r * 0.93, w, 0, 0, 0, 18, RUBBER), tubeX(r * 0.64, w * 0.62, 0, 0, 0, 14, 0x34373a), tubeX(r * 0.2, w * 0.7, 0, 0, 0, 8, BLACK)];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    for (const s of [-1, 1]) p.push(box(w * 0.42, 0.06, r * 0.18, s * w * (i % 2 ? 0.22 : 0.27), Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95, RUBBER, a, 0, 0));
  }
  for (const s of [-1, 1]) {
    p.push(tubeX(r * 0.66, 0.03, s * w * 0.3, 0, 0, 16, 0x2b2e30)); // rim lip
    for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; p.push(box(0.04, r * 0.48, 0.08, s * w * 0.31, Math.cos(a) * r * 0.38, Math.sin(a) * r * 0.38, 0x2b2e30, a, 0, 0)); }
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + 0.3; p.push(box(0.04, 0.03, 0.03, s * w * 0.36, Math.cos(a) * r * 0.12, Math.sin(a) * r * 0.12, STEEL)); }
  }
  return merge(p);
}

/** Military wheel with a bead-lock ring, bolt circle and tyre-inflation hub (8×8s). */
function milWheel(r, w) {
  const p = [tubeX(r * 0.94, w, 0, 0, 0, 18, RUBBER), tubeX(r * 0.6, w + 0.02, 0, 0, 0, 14, PAINT), tubeX(r * 0.25, w + 0.06, 0, 0, 0, 10, DARK)];
  for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; for (const s of [-1, 1]) p.push(box(w * 0.44, 0.05, r * 0.2, s * w * 0.25, Math.cos(a) * r * 0.96, Math.sin(a) * r * 0.96, RUBBER, a, 0, 0)); }
  for (const s of [-1, 1]) {
    p.push(tubeX(r * 0.62, 0.03, s * (w / 2 + 0.01), 0, 0, 16, DARK));
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; p.push(box(0.05, 0.04, 0.04, s * (w / 2 + 0.02), Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, STEEL)); }
    p.push(tubeX(r * 0.12, 0.1, s * (w / 2 + 0.05), 0, 0, 8, STEEL));
  }
  return merge(p);
}

/** CROWS-type remote weapon station with an M2: { yaw, pitch } (armoured sensor pod beside the gun). */
function crows(barrel = 1.35) {
  return {
    yaw: [cyl(0.34, 0.38, 0.14, 14, 0, -0.22, 0, DARK), box(0.22, 0.42, 0.34, 0, -0.04, -0.06, PAINT), box(0.3, 0.12, 0.3, 0, 0.2, -0.06, PAINT),
      box(0.16, 0.16, 0.36, 0.3, 0.02, 0.0, DARK), cyl(0.012, 0.012, 0.5, 4, -0.12, 0.45, -0.2, DARK)],
    pitch: [
      box(0.14, 0.17, 0.95, 0, 0, 0.2, DARK), box(0.05, 0.05, 0.6, 0, 0.11, 0.25, DARK), box(0.22, 0.22, 0.32, -0.2, -0.04, 0.0, 0x4a5530), // receiver, ammo can
      box(0.24, 0.22, 0.34, 0.28, 0.06, 0.12, PAINT), box(0.1, 0.1, 0.02, 0.24, 0.08, 0.3, LENS), box(0.07, 0.07, 0.02, 0.34, 0.06, 0.3, LENS), // sensor pod
      tubeZ(0.028, 0.024, 0.6, barrel, 0, 0.02, 8, STEEL), tubeZ(0.045, 0.045, barrel - 0.12, barrel + 0.02, 0, 0.02, 8, DARK),
    ],
  };
}

/** Pintle M240 with a small shield: { yaw, pitch }. */
function pintle(barrel = 0.9) {
  return {
    yaw: [box(0.1, 0.32, 0.1, 0, -0.16, 0, DARK), box(0.55, 0.36, 0.04, 0, 0.06, 0.25, PAINT), ...mirror([box(0.04, 0.3, 0.2, 0.27, 0.06, 0.15, PAINT, 0, 0.5, 0)])],
    pitch: [box(0.11, 0.13, 0.7, 0, 0, 0.12, DARK), box(0.14, 0.12, 0.18, -0.12, -0.05, 0.02, 0x4a5530), tubeZ(0.02, 0.018, 0.45, barrel, 0, 0.02, 6, STEEL), box(0.02, 0.12, 0.02, 0, -0.08, 0.5, DARK)],
  };
}

/** Round radar face on a bracket, facing along `yaw`. */
const radarDisc = (x, y, z, yaw, r = 0.26) => [place(cyl(r, r, 0.12, 14, 0, 0, 0, DARK, Math.PI / 2), x, y, z, 0, yaw, 0), place(cyl(r * 0.85, r * 0.85, 0.02, 14, 0, 0, 0.065, 0x5a6058, Math.PI / 2), x, y, z, 0, yaw, 0)];

/** Hexagonal multi-mission radar panel on a post (PiM-SHORAA), facing along `yaw`. */
const mhrPanel = (x, y, z, yaw) => [bar(x, y - 0.55, z, x, y - 0.12, z, 0.05, DARK), place(cyl(0.34, 0.34, 0.14, 6, 0, 0, 0, PAINT, Math.PI / 2), x, y, z, 0, yaw, 0),
  place(cyl(0.3, 0.3, 0.02, 6, 0, 0, 0.075, 0x60685c, Math.PI / 2), x, y, z, 0, yaw, 0)];

/** Bolted ceramic add-on panels along a hull side (x = outer face). */
function panelGrid(x, z0, z1, y0, y1, nz, ny, color = CERAMIC) {
  const p = [], dz = (z1 - z0) / nz, dy = (y1 - y0) / ny, s = Math.sign(x);
  for (let i = 0; i < nz; i++) for (let j = 0; j < ny; j++) {
    const zc = z0 + dz * (i + 0.5), yc = y0 + dy * (j + 0.5);
    p.push(box(0.07, dy - 0.035, dz - 0.035, x, yc, zc, color));
    for (const [a, b] of [[-0.32, -0.34], [0.32, -0.34], [-0.32, 0.34], [0.32, 0.34], [0, 0]]) p.push(cyl(0.022, 0.022, 0.02, 6, x + s * 0.045, yc + a * dy, zc + b * dz, DARK, 0, 0, Math.PI / 2));
  }
  return p;
}

/** Rear ramp of an armoured carrier, hinged at its bottom edge: an operable door (axis x), with a door in it. */
const ramp = (z, y, w, h, color = PAINT) => ({
  x: 0, y, z, axis: 'x', open: -1.45,
  geo: [box(w, h, 0.1, 0, h / 2, 0, color), box(w - 0.15, 0.04, 0.12, 0, h - 0.1, -0.01, DARK), box(0.72, h * 0.72, 0.04, 0.38, h * 0.48, -0.06, color),
    box(0.04, h * 0.72, 0.05, 0.74, h * 0.48, -0.07, DARK), box(0.04, h * 0.72, 0.05, 0.02, h * 0.48, -0.07, DARK), box(0.12, 0.08, 0.05, 0.62, h * 0.5, -0.08, STEEL),
    box(0.2, 0.14, 0.03, 0.38, h * 0.72, -0.08, LENS), box(0.5, 0.1, 0.04, -0.45, h * 0.75, -0.07, TEAM),
    ...[-0.75, 0.75].map((x) => box(0.1, 0.16, 0.08, x, h - 0.2, -0.08, RED))],
});

// ------------------------------------------------------------------ PiM1A2 family (MBT, SEPv3, engineer)

/** PiM1A2 hull: long shallow glacis, flat deck, turbine grilles, seven road wheels, armoured skirts thick at the front. */
function abramsHull(o = {}) {
  return [
    side([[-3.85, 0.5], [-3.85, 1.15], [3.5, 1.15], [3.92, 0.82], [3.55, 0.5]], 2.3, PAINT),
    side([[-3.95, 1.08], [-3.95, 1.5], [-3.8, 1.58], [2.3, 1.58], [3.95, 1.17], [3.95, 1.08]], 3.62, PAINT),
    box(3.6, 0.04, 0.05, 0, 1.6, -3.78, DARK), box(3.4, 0.05, 0.05, 0, 1.18, 3.94, DARK), // deck / nose edges
    // driver's hatch with three periscopes
    box(0.62, 0.12, 0.62, 0, 1.6, 2.85, PAINT), cyl(0.26, 0.28, 0.07, 12, 0, 1.68, 2.85, DARK), ...scope(0, 1.72, 3.12), ...scope(0.3, 1.66, 3.06, 0.35), ...scope(-0.3, 1.66, 3.06, -0.35),
    // turbine deck grilles, rear exhaust grille, tow pintle
    ...grilles(0, 1.6, -3.75, -2.1, 2.3), ...grilles(0, 1.6, -1.9, -1.2, 1.4),
    box(2.6, 0.75, 0.08, 0, 1.18, -3.96, DARK), ...[0, 1, 2, 3, 4].map((k) => box(2.5, 0.04, 0.05, 0, 0.9 + k * 0.13, -4.0, STEEL)),
    box(0.3, 0.24, 0.2, 0, 0.7, -3.98, STEEL),
    ...mirror([
      ...tracks({ x: 1.5, w: 0.64, zs: [-2.85, -1.9, -0.95, 0, 0.95, 1.9, 2.85], r: 0.32, zRear: -3.55, zFront: 3.5, top: 0.78, rollers: [-2.35, -0.5, 1.4], hullY: 0.9 }),
      ...skirt(1.86, -3.65, 3.85, 0.62, 1.14, o.era ? { era: o.era } : {}),
      ...[1.45, 2.45, 3.4].map((z) => box(0.12, 0.52, 0.94, 1.91, 0.88, z, PAINT)), ...[1.45, 2.45, 3.4].map((z) => box(0.02, 0.4, 0.04, 1.97, 0.88, z - 0.42, DARK)),
      ...lamp(1.3, 1.3, 3.88), box(0.12, 0.08, 0.04, 1.55, 1.4, 3.85, INT.AMBER), box(0.2, 0.14, 0.22, 0.9, 0.62, 3.9, DARK), // lamp, indicator, tow eye
      box(0.04, 0.22, 0.9, 1.92, 0.9, -1.4, TEAM),
      ...bin(1.4, 1.74, -1.1, 0.55, 0.3, 1.2), ...bin(1.42, 1.72, -2.6, 0.5, 0.26, 0.9), ...towCable(1.62, 1.62, -0.2, 1.4),
      box(0.25, 0.12, 0.08, 1.55, 1.55, -3.98, RED), box(0.06, 0.6, 0.06, 1.0, 1.9, -3.7, DARK),
      box(0.3, 0.06, 0.3, 1.1, 1.62, 0.6, STEEL), // hull fuel cap
    ]),
    ...(o.apu ? [box(1.05, 0.48, 0.62, -0.9, 1.84, -3.6, PAINT), ...grilles(-0.9, 2.09, -3.85, -3.35, 0.95), box(0.2, 0.2, 0.04, -0.6, 1.9, -3.92, DARK)] : []),
  ];
}

/** PiM1A2 turret (yaw parts about its pivot): flat angular turret with wedge cheeks, side stowage, bustle rack. */
function abramsTurret(sep) {
  const T = [
    top([[0.5, 2.05], [1.15, 1.72], [1.34, 0.85], [1.34, -1.05], [1.22, -2.6], [-1.22, -2.6], [-1.34, -1.05], [-1.34, 0.85], [-1.15, 1.72], [-0.5, 2.05]], -0.4, 0.8, PAINT, 0.95),
    box(2.3, 0.03, 0.04, 0, 0.41, 0.9, DARK), box(0.03, 0.03, 1.6, 0.6, 0.41, -1.6, DARK), box(0.03, 0.03, 1.6, -0.6, 0.41, -1.6, DARK), // blow-off panel seams
    // bustle rack: floor, rails, end frame, kit inside
    box(2.5, 0.05, 0.8, 0, -0.05, -3.02, DARK), ...mirror([box(0.05, 0.48, 0.8, 1.24, 0.19, -3.02, DARK), box(0.04, 0.04, 0.8, 1.24, 0.42, -3.02, DARK)]),
    box(2.5, 0.48, 0.05, 0, 0.19, -3.4, DARK), ...[-0.8, -0.4, 0, 0.4, 0.8].map((x) => box(0.03, 0.46, 0.03, x, 0.19, -3.42, DARK)),
    box(2.1, 0.36, 0.6, 0, 0.13, -3.0, 0x4c4f3a), box(0.9, 0.32, 0.5, 0.5, 0.45, -2.95, 0x575a42), box(0.6, 0.3, 0.45, -0.6, 0.42, -2.98, 0x3f4234),
    // gunner's primary sight doghouse (right front) with its armoured doors, loader's hatch (left), commander's station (right rear)
    box(0.52, 0.36, 0.72, -0.62, 0.52, 1.22, PAINT), box(0.4, 0.24, 0.04, -0.62, 0.52, 1.59, LENS), box(0.03, 0.26, 0.04, -0.4, 0.52, 1.6, DARK), box(0.03, 0.26, 0.04, -0.84, 0.52, 1.6, DARK),
    cyl(0.33, 0.33, 0.06, 14, 0.55, 0.42, -0.35, DARK), box(0.3, 0.04, 0.3, 0.55, 0.46, -0.35, PAINT),
    ...cupola(-0.55, 0.42, -0.35, 0.36),
    ...mirror([...smokeBank(1.2, 0.18, 1.25, 6, 0.5), box(0.04, 0.22, 1.0, 1.35, 0.05, -0.6, TEAM), box(0.06, 0.06, 1.8, 1.31, 0.33, -0.7, DARK),
      box(0.3, 0.44, 1.3, 1.46, 0.0, -1.6, PAINT), box(0.32, 0.04, 1.32, 1.46, 0.23, -1.6, DARK)]), // side stowage boxes
    box(0.1, 0.62, 0.1, -0.35, 0.68, -2.35, DARK), box(0.22, 0.1, 0.22, -0.35, 1.0, -2.35, DARK), // wind sensor mast
    cyl(0.012, 0.012, 2.2, 4, 1.05, 1.45, -2.4, DARK), cyl(0.012, 0.012, 2.0, 4, -1.05, 1.35, -2.4, DARK),
    // loader's M240 on its skate mount behind the armour shield
    box(0.5, 0.34, 0.04, 0.55, 0.66, -0.05, PAINT), box(0.1, 0.13, 0.62, 0.55, 0.62, 0.15, DARK), tubeZ(0.02, 0.018, 0.45, 0.85, 0.55, 0.62, 6, STEEL),
  ];
  if (!sep) T.push(cyl(0.24, 0.26, 0.4, 10, 0.55, 0.58, 0.55, PAINT), box(0.3, 0.22, 0.32, 0.55, 0.86, 0.55, PAINT), box(0.22, 0.12, 0.03, 0.55, 0.86, 0.72, LENS)); // CITV
  else T.push(
    box(0.44, 0.52, 0.52, 0.55, 0.62, 0.6, PAINT), box(0.32, 0.2, 0.03, 0.55, 0.7, 0.87, LENS), // CITV (taller)
    box(0.72, 0.22, 0.56, -0.15, 0.48, 1.56, PAINT), // ammunition data link housing
    ...mirror([box(0.32, 0.55, 0.8, 1.48, 0.12, -0.45, PAINT), ...radarDisc(1.62, 0.22, -0.1, Math.PI / 2 - 0.5, 0.18), box(0.2, 0.2, 0.2, 1.5, 0.5, -0.8, DARK)]), // APS
  );
  return T;
}

const abramsGun = (len = 5.1) => [box(0.86, 0.6, 0.44, 0, 0, 0.0, PAINT), box(0.62, 0.38, 0.1, 0, 0.02, 0.25, DARK), box(0.12, 0.12, 0.2, -0.42, 0.04, 0.2, DARK),
  ...gun(0.2, len, 0.088, 0.075, { evac: 0.42, bands: [0.12, 0.3, 0.55, 0.78] })];

// ------------------------------------------------------------------ PiM1126 family (8×8)

/** PiM1126 8×8 hull: sloped nose, tapered upper hull, bolted ceramic panels, roof hatches and racks, rear ramp. */
function strykerHull(o = {}) {
  const p = [
    side([[-3.5, 0.82], [-3.5, 1.95], [2.35, 1.95], [3.45, 1.55], [3.48, 1.28], [3.05, 0.82]], 2.6, PAINT),
    top([[1.3, 2.0], [1.3, -3.48], [-1.3, -3.48], [-1.3, 2.0]], 1.94, 0.32, PAINT, 0.9, [0, -0.08]), // tapered upper hull
    side([[1.6, 1.94], [1.6, 2.26], [2.1, 2.26], [3.45, 1.56], [3.4, 1.94]], 2.25, PAINT), // glacis
    box(2.3, 0.06, 0.62, 0, 1.0, 3.25, PAINT, -0.9), box(2.2, 0.05, 0.08, 0, 1.3, 3.5, DARK), // lower nose plate, bumper strip
    // driver's hatch + periscopes (front left), commander's cupola (front right), troop hatches, roof racks
    box(0.62, 0.1, 0.62, 0.6, 2.28, 2.0, PAINT), cyl(0.25, 0.25, 0.06, 12, 0.6, 2.34, 2.0, DARK), ...scope(0.6, 2.38, 2.28), ...scope(0.36, 2.3, 2.25, 0.4), ...scope(0.84, 2.3, 2.25, -0.4),
    ...cupola(-0.55, 2.34, 1.5, 0.3),
    box(1.7, 0.08, 1.3, 0, 2.29, -2.6, PAINT), box(0.06, 0.08, 1.3, 0, 2.34, -2.6, DARK), box(1.7, 0.04, 0.05, 0, 2.34, -1.96, DARK),
    ...mirror([box(0.05, 0.12, 3.6, 1.0, 2.35, -1.0, DARK), ...[-2.6, -1.4, -0.2, 1.0].map((z) => box(0.05, 0.16, 0.05, 1.0, 2.3, z, DARK))]), // roof racks
    ...grilles(-0.7, 2.29, 0.3, 1.2, 0.8),
    box(2.0, 1.35, 0.04, 0, 1.5, -3.5, DARK), // ramp opening
    ...mirror([
      ...panelGrid(1.32, -3.3, 1.8, 1.08, 1.92, 6, 2),
      ...panelGrid(1.25, 1.85, 3.15, 1.1, 1.72, 2, 1),
      ...[2.35, 1.12, -0.88, -2.1].map((z) => box(0.34, 0.08, 1.3, 1.18, 1.3, z, DARK)), // wheel arches
      ...lamp(1.0, 1.72, 3.05), box(0.12, 0.08, 0.04, 1.18, 1.92, 2.6, INT.AMBER), box(0.3, 0.3, 0.05, 0.95, 1.72, 3.18, DARK), // lamp guard
      ...smokeBank(1.15, 2.0, 2.4, 4, 0.5),
      box(0.04, 0.3, 0.9, 1.4, 1.0, -1.6, TEAM),
      box(0.04, 0.6, 0.06, 1.0, 2.55, -3.3, DARK), cyl(0.012, 0.012, 2.2, 4, 1.0, 3.6, -3.3, DARK), // aerials
      box(0.1, 0.16, 0.08, 1.15, 1.2, -3.52, RED), box(0.14, 0.12, 0.1, 0.85, 0.95, -3.55, DARK),
      ...mirrors(1.3, 2.0, 2.3, 0.18).slice(0, 3),
      ...towCable(1.38, 1.98, -2.6, -1.2),
    ]),
    box(0.5, 0.45, 0.06, -0.55, 1.65, 2.95, DARK), ...[0, 1, 2, 3].map((i) => box(0.46, 0.03, 0.06, -0.55, 1.48 + i * 0.1, 2.99, STEEL)), // engine intake (right front)
  ];
  if (o.mhr) p.push(...mhrPanel(1.15, 2.95, 2.75, 0.7), ...mhrPanel(-1.15, 2.95, 2.75, -0.7), ...mhrPanel(1.15, 2.95, -3.2, Math.PI - 0.7), ...mhrPanel(-1.15, 2.95, -3.2, Math.PI + 0.7));
  return p;
}

// ------------------------------------------------------------------ VAMP A4 family (8×8)

/**
 * VAMP A4 cab: tall forward cab with a two-piece screen, the big slatted grille panel under it, square lamps in the
 * bumper behind a brush guard, wide black fenders with steps, marker lamps on the roof.
 */
function vampCab(def, zB, zF, o = {}) {
  const yF = Math.min(...def.seats.filter((s) => s.pos[2] > zB).map((s) => s.pos[1] + def.ride)) - 0.47;
  const c = { zB, zF, yB: yF - 0.3, yF, yBelt: yF + 0.8, yRoof: yF + 1.42, w: 2.42, rake: 0.14, split: true, door: o.door ?? [zB + 0.12, zF - 0.5], quarter: false, rearWin: true, pillar: 0.11, frontWall: 0.14 };
  const cab = fitCab(def, c, { tilt: 0.8, skip: o.skip });
  const hw = c.w / 2, gy = c.yB - 0.05, fz = zF + 0.08;
  cab.hull.push(
    // grille panel under the screen and the hood lip
    box(2.36, c.yBelt - gy, 0.55, 0, (gy + c.yBelt) / 2, zF + 0.27, PAINT), box(2.38, 0.06, 0.6, 0, c.yBelt + 0.02, zF + 0.27, DARK),
    box(1.9, 0.72, 0.04, 0, gy + 0.46, zF + 0.56, BLACK), ...[0, 1, 2, 3, 4, 5, 6].map((i) => box(1.84, 0.035, 0.05, 0, gy + 0.16 + i * 0.1, zF + 0.58, 0x3c4044)),
    ...[-0.6, 0, 0.6].map((x) => box(0.04, 0.7, 0.05, x, gy + 0.46, zF + 0.58, 0x3c4044)),
    box(2.48, 0.32, 0.44, 0, gy - 0.18, fz + 0.3, DARK), box(0.95, 0.24, 0.3, 0, gy - 0.18, fz + 0.62, STEEL), box(0.5, 0.1, 0.05, 0, gy - 0.05, fz + 0.78, 0xc9b16a), // bumper, winch, plate
    ...mirror([
      box(0.36, 0.26, 0.08, hw - 0.3, gy + 0.05, fz + 0.52, DARK), box(0.26, 0.18, 0.02, hw - 0.3, gy + 0.05, fz + 0.565, INT.LAMP), box(0.1, 0.08, 0.03, hw - 0.08, gy + 0.18, fz + 0.55, INT.AMBER),
      box(0.06, 1.0, 0.06, hw - 0.12, gy + 0.35, fz + 0.66, STEEL), box(0.06, 0.06, 0.5, hw - 0.12, gy + 0.85, fz + 0.42, STEEL), box(0.6, 0.06, 0.06, hw - 0.42, gy + 0.85, fz + 0.66, STEEL), // brush guard
      box(0.5, 0.06, 1.5, hw - 0.12, c.yB + 0.05, zF - 0.55, BLACK), box(0.06, 0.4, 1.5, hw + 0.12, c.yB - 0.12, zF - 0.55, BLACK), // wide fender
      box(0.32, 0.05, 0.44, hw - 0.1, c.yB - 0.4, zB + 0.62, STEEL), box(0.32, 0.05, 0.44, hw - 0.1, c.yB - 0.05, zB + 0.62, STEEL), // steps
      box(0.12, 0.06, 0.06, hw - 0.25, c.yRoof + 0.08, zF - 0.2, INT.AMBER), box(0.12, 0.08, 0.06, hw - 0.5, c.yRoof + 0.08, zF - 0.2, INT.LAMP),
    ]),
    box(2.3, 0.05, 0.32, 0, c.yRoof + 0.05, zF - 0.08, PAINT, -0.12), // visor
    ...mirrors(hw, c.yBelt + 0.3, zF - 0.1, 0.32),
  );
  return { c, ...cab };
}

/** Engine compartment behind the cab, the spare lying on top, intake stack, exhaust, air tanks. */
function vampEngine(def, z0, z1, y0, y1) {
  const r = def.wheelRadius, zc = (z0 + z1) / 2;
  return [
    box(2.3, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, zc, PAINT), ...mirror([...[0, 1, 2, 3].map((i) => box(0.04, 0.04, (z1 - z0) * 0.7, 1.16, y0 + 0.4 + i * 0.12, zc, DARK)), box(0.04, 0.5, 0.6, 1.16, y0 + 0.55, zc - 0.3, DARK)]),
    cyl(r, r, 0.42, 18, 0, y1 + 0.22, zc, RUBBER), cyl(r * 0.6, r * 0.6, 0.44, 12, 0, y1 + 0.22, zc, PAINT), cyl(r * 0.2, r * 0.2, 0.46, 8, 0, y1 + 0.22, zc, STEEL), // spare wheel lying flat
    ...[-0.5, 0.5].map((x) => box(0.08, 0.06, 1.2, x, y1 + 0.45, zc, DARK)), // spare clamps
    ...airFilter(-1.0, z0 + 0.3, y0, y1 + 0.6), ...exhaust(1.0, z0 + 0.25, y0 + 0.2, y1 + 0.5),
    box(0.9, 0.3, 0.3, -0.6, y0 + 0.25, z0 - 0.1, DARK), cyl(0.12, 0.12, 0.8, 10, 0.6, y0 + 0.2, z0 - 0.15, STEEL, 0, 0, Math.PI / 2), // air tanks
  ];
}

/** Truck chassis, mudguards, fuel tank and rear end shared by the VAMP A4 trucks. */
function vampChassis(def, zBack, zFront, yRail) {
  return [
    ...chassis(def, zBack, zFront, yRail),
    ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.42 : 1.5, len: 1.38, w: 0.52, color: BLACK })),
    ...fuelTank(0.98, 1.05, 0.95, 1.2, 0.32), ...lockerBox(-0.95, 1.05, 0.95, 0.36, 0.44, 0.8),
    ...rearEnd(zBack - 0.02, 1.2, 1.22),
  ];
}

/** Cargo-bed bows (hoops) without the canvas. */
function bows(z0, z1, yb, yt, w) {
  const p = [];
  for (let z = z0 + 0.3; z < z1 - 0.1; z += (z1 - z0 - 0.4) / 3) {
    for (const s of [-1, 1]) p.push(box(0.06, yt - yb, 0.06, s * (w / 2 - 0.05), (yb + yt) / 2, z, PAINT));
    p.push(box(w - 0.1, 0.06, 0.06, 0, yt, z, PAINT), ...[-1, 1].map((s) => box(0.06, 0.2, 0.06, s * (w / 2 - 0.12), yt - 0.08, z, PAINT, 0, 0, s * 0.8)));
  }
  for (const s of [-1, 1]) p.push(box(0.04, 0.04, z1 - z0 - 0.3, s * (w / 2 - 0.05), yt - 0.35, (z0 + z1) / 2, PAINT));
  return p;
}

// ------------------------------------------------------------------ PiM1087 family (6×6 cab-over)

/** PiM1087 cab: square cab-over over the front axle, single big screen, grille panel, lamps in the bumper. */
function fmtvCab(def, zB, zF, o = {}) {
  const yF = Math.min(...def.seats.filter((s) => s.pos[2] > zB).map((s) => s.pos[1] + def.ride)) - 0.47;
  const c = { zB, zF, yB: yF - 0.38, yF, yBelt: yF + 0.72, yRoof: yF + 1.38, w: 2.44, rake: 0.08, split: false, door: o.door ?? [zB + 0.22, zF - 0.32], quarter: false, rearWin: true, pillar: 0.1, frontWall: 0.14 };
  const cab = fitCab(def, c, { tilt: 0.85 });
  const hw = c.w / 2;
  cab.hull.push(
    box(1.7, 0.5, 0.04, 0, c.yB + 0.3, zF + 0.01, BLACK), ...[0, 1, 2, 3, 4].map((i) => box(1.62, 0.04, 0.04, 0, c.yB + 0.1 + i * 0.1, zF + 0.03, 0x3c4044)),
    box(0.6, 0.08, 0.02, 0, c.yBelt - 0.08, zF + 0.02, INT.GAUGE),
    box(2.52, 0.38, 0.32, 0, c.yB - 0.27, zF + 0.13, DARK), box(0.5, 0.1, 0.03, 0, c.yB - 0.27, zF + 0.3, 0xc9b16a),
    ...mirror([box(0.4, 0.22, 0.04, hw - 0.36, c.yB - 0.25, zF + 0.29, DARK), cyl(0.08, 0.08, 0.02, 12, hw - 0.28, c.yB - 0.25, zF + 0.31, INT.LAMP, Math.PI / 2),
      cyl(0.08, 0.08, 0.02, 12, hw - 0.46, c.yB - 0.25, zF + 0.31, INT.LAMP, Math.PI / 2), box(0.1, 0.06, 0.03, hw - 0.1, c.yB + 0.1, zF + 0.02, INT.AMBER),
      box(0.32, 0.05, 0.4, hw - 0.12, c.yB - 0.45, zB + 0.7, STEEL), box(0.32, 0.05, 0.4, hw - 0.12, c.yB - 0.08, zB + 0.7, STEEL),
      box(0.42, 0.32, 1.45, hw - 0.17, c.yB - 0.28, zF - 0.62, BLACK), // wings over the front wheels
      box(0.12, 0.06, 0.06, hw - 0.3, c.yRoof + 0.07, zF - 0.15, INT.AMBER)]),
    box(c.w - 0.2, 0.06, 0.3, 0, c.yRoof + 0.06, zF - 0.1, PAINT, -0.15), // visor
    ...mirrors(hw, c.yBelt + 0.3, zF - 0.1, 0.3),
  );
  return { c, ...cab };
}

// ------------------------------------------------------------------ PiM202 family (4×4)

/**
 * PiM202 4×4 body: wide, low hood with the louvred centre and a recessed slatted grille between the lamps, flat-topped
 * wings over big tyres, armoured cab with small thick windows (see-through, the furnished cab behind them), rocker
 * panels, bumper with shackles. `fourDoor`: crew cab whose rear doors carry glazed windows; otherwise a two-door cab
 * with a deck behind.
 */
function hmmwv(def, o = {}) {
  const four = o.fourDoor !== false;
  const c = { zB: four ? -1.32 : -0.55, zF: 0.95, yB: 0.6, yF: 0.68, yBelt: 1.34, yRoof: 1.88, w: 2.14, rake: 0.18, split: true, door: four ? [-0.1, 0.84] : [-0.42, 0.84],
    quarter: four, rearWin: !four, pillar: 0.12, frontWall: 0.12, armoured: true };
  const cab = fitCab(def, c, { tilt: 0.55, wheelUp: 0.45, wheelFwd: 0.42, wheelR: 0.2, only: o.only, skip: o.skip });
  const hw = 1.09;
  const p = [
    ...cab.hull,
    // hood: wide, low, sloping; louvred centre panel, raised edges
    side([[0.9, 0.6], [0.9, 1.32], [2.2, 1.2], [2.45, 1.06], [2.48, 0.62]], 2.12, PAINT),
    box(1.0, 0.03, 0.75, 0, 1.29, 1.55, DARK, 0.09), ...[0, 1, 2, 3, 4].map((i) => box(0.9, 0.025, 0.05, 0, 1.31, 1.28 + i * 0.13, STEEL, 0.09)),
    ...mirror([box(0.05, 0.05, 1.4, 0.55, 1.28, 1.6, DARK, 0.09)]),
    // grille: recessed slats, lamp bezels, bumper with shackles and the number plate
    box(1.3, 0.4, 0.05, 0, 0.87, 2.47, BLACK), ...Array.from({ length: 11 }, (_, i) => box(0.045, 0.36, 0.05, -0.55 + i * 0.11, 0.87, 2.5, 0x3a3e40)),
    box(2.12, 0.18, 0.2, 0, 0.56, 2.5, DARK), box(0.46, 0.1, 0.03, 0, 0.56, 2.61, 0xc9b16a),
    ...mirror([
      box(0.3, 0.3, 0.05, 0.82, 0.9, 2.47, DARK), cyl(0.1, 0.1, 0.04, 14, 0.82, 0.9, 2.5, INT.LAMP, Math.PI / 2),
      box(0.09, 0.06, 0.03, 0.97, 1.08, 2.46, INT.AMBER), box(0.12, 0.14, 0.12, 0.52, 0.42, 2.58, STEEL),
      // flat-topped wings over the wheels, mud flaps
      side([[0.95, 0.75], [1.05, 1.18], [2.3, 1.16], [2.45, 0.92]], 0.32, PAINT, 0.95), side([[-2.45, 0.75], [-2.38, 1.12], [-1.1, 1.12], [-0.98, 0.75]], 0.32, PAINT, 0.95),
      box(0.3, 0.28, 0.02, 0.95, 0.42, -2.38, RUBBER), box(0.3, 0.28, 0.02, 0.95, 0.42, 1.0, RUBBER),
      box(0.06, 0.18, 3.0, hw - 0.01, 0.62, -0.25, DARK), // rocker panel
      box(0.04, 0.3, 0.5, hw + 0.02, 1.0, -1.85, TEAM),
      ...mirrors(1.06, 1.55, 0.85, 0.16).slice(0, 4),
      box(0.1, 0.12, 0.05, hw - 0.12, 0.95, -2.46, RED), box(0.08, 0.08, 0.05, hw - 0.12, 1.1, -2.46, INT.AMBER),
    ]),
    box(1.1, 0.12, 4.4, 0, 0.5, 0, DARK), // frame
    ...[1.65, -1.65].flatMap((z) => [tubeX(0.07, 1.7, 0, 0.47, z, 8, DARK), box(0.5, 0.25, 0.3, 0, 0.45, z, DARK)]), // axles, differentials
  ];
  if (four) {
    // rear doors (their windows are the cab's glazed quarter windows), turtle-back deck behind
    p.push(...mirror([box(0.02, 0.62, 0.03, hw + 0.01, 1.0, -0.08, DARK), box(0.02, 0.62, 0.03, hw + 0.01, 1.0, -1.28, DARK), box(0.03, 0.04, 0.12, hw + 0.03, 1.18, -0.4, INT.CHROME)]),
      side([[-2.45, 0.6], [-2.45, 1.34], [-1.32, 1.34], [-1.32, 0.6]], 2.12, PAINT), box(1.9, 0.05, 1.05, 0, 1.37, -1.88, DARK),
      box(2.0, 0.08, 0.1, 0, 1.36, -2.45, DARK));
  }
  return { c, cab, hull: p, glass: [...cab.glass] };
}

// ------------------------------------------------------------------ PiM270 family (tracked launcher)

/** Armoured cab on the PiM270: glazed and furnished (three abreast); `louvres` closes the screen behind slats. */
function m270Cab(def, louvres) {
  const c = { zB: 1.72, zF: 3.3, yB: 1.06, yF: 1.08, yBelt: 1.78, yRoof: 2.62, w: 2.9, rake: 0.5, split: true, door: [1.85, 2.75], quarter: false, rearWin: false,
    pillar: 0.16, frontWall: 0.16, armoured: true };
  const cab = fitCab(def, c, { tilt: 0.7 });
  const hw = c.w / 2;
  cab.hull.push(
    side([[3.28, 1.06], [3.28, 1.8], [3.5, 1.4], [3.5, 1.06]], 2.9, PAINT), // nose under the screen
    box(2.95, 0.08, 0.45, 0, c.yRoof + 0.02, 3.0, PAINT, -0.12), // roof brow
    ...mirror([...lamp(1.15, 1.4, 3.48), box(0.04, 0.3, 0.8, hw + 0.01, 2.0, 2.3, TEAM), box(0.06, 0.2, 0.06, hw - 0.1, c.yRoof + 0.15, 1.9, DARK)]),
    cyl(0.012, 0.012, 2.2, 4, 1.25, 3.7, 1.9, DARK), cyl(0.012, 0.012, 2.0, 4, -1.25, 3.6, 1.9, DARK),
  );
  if (louvres) for (const x of [-0.85, 0, 0.85]) for (let k = 0; k < 5; k++) cab.hull.push(place(box(0.8, 0.025, 0.08, 0, 0, 0, DARK), x, c.yBelt + 0.1 + k * 0.14, c.zF + 0.08 - k * 0.06, -0.4, 0, 0)); // armoured louvres
  return { c, ...cab };
}

function m270Hull() {
  return [
    side([[-3.5, 0.5], [-3.5, 1.25], [1.8, 1.25], [1.8, 1.06], [3.3, 1.06], [3.5, 0.92], [3.3, 0.5]], 2.4, PAINT),
    box(2.95, 0.12, 5.2, 0, 1.3, -0.9, PAINT), box(2.95, 0.04, 0.06, 0, 1.36, -3.48, DARK),
    ...mirror([
      ...tracks({ x: 1.25, w: 0.53, zs: [-2.45, -1.5, -0.55, 0.4, 1.35, 2.3], r: 0.33, zRear: -3.0, zFront: 2.85, top: 0.78, rollers: [-2.0, -0.1, 1.7], hullY: 0.9, front: true }),
      box(0.06, 0.12, 6.6, 1.52, 0.92, -0.2, PAINT), box(0.06, 0.3, 6.6, 1.52, 0.82, -0.2, RUBBER), // track guard + rubber skirt
      ...bin(1.32, 1.5, -0.4, 0.3, 0.3, 1.6), ...bin(1.32, 1.5, -2.3, 0.3, 0.3, 1.4),
      box(0.18, 0.14, 0.06, 1.0, 1.0, -3.52, RED), box(0.2, 0.2, 0.15, 0.7, 0.7, -3.55, STEEL),
    ]),
    box(2.4, 0.5, 0.06, 0, 0.95, -3.5, DARK), ...grilles(-0.55, 1.37, -3.3, -2.0, 1.2),
  ];
}

/** Launcher-loader module: { yaw, pitch } (two six-round pods in their frame, the boom crane folded on top). */
function llm() {
  return {
    yaw: [box(2.6, 0.22, 1.2, 0, -0.08, 0.5, DARK), ...mirror([box(0.22, 0.55, 1.0, 1.15, 0.14, 0.3, PAINT), cyl(0.12, 0.12, 0.3, 10, 1.15, 0.38, 0.3, STEEL, 0, 0, Math.PI / 2)]), cyl(0.55, 0.6, 0.2, 16, 0, -0.12, 0.5, STEEL)],
    pitch: [
      ...mirror([box(1.28, 1.22, 4.55, 0.66, 0.6, 2.3, PAINT), ...[0.9, 2.3, 3.7].map((z) => box(1.3, 0.04, 0.06, 0.66, 1.22, z, DARK)), box(0.03, 1.0, 4.4, 1.31, 0.6, 2.3, DARK),
        ...[0.9, 2.3, 3.7].map((z) => box(0.06, 1.24, 0.08, 1.33, 0.6, z, DARK)), box(0.04, 0.4, 1.2, 1.33, 0.75, 1.6, TEAM)]),
      box(2.62, 0.08, 4.6, 0, -0.02, 2.3, DARK), box(2.7, 0.1, 0.12, 0, 1.24, 4.55, DARK), box(2.7, 0.1, 0.12, 0, -0.02, 4.55, DARK),
      ...[0.95, 0.65, 0.35, -0.35, -0.65, -0.95].flatMap((x) => [0.42, 0.78].flatMap((y) => [tubeZ(0.12, 0.12, 4.56, 4.6, x, y, 12, DARK), tubeZ(0.085, 0.085, 4.58, 4.61, x, y, 10, 0x3a4048)])),
      ...mirror([box(0.12, 0.14, 3.6, 1.05, 1.33, 2.4, STEEL)]), box(2.2, 0.12, 0.14, 0, 1.33, 0.7, STEEL), box(0.4, 0.18, 0.3, 0, 1.36, 4.1, DARK),
    ],
  };
}

// ------------------------------------------------------------------ models

export const PAMPALONA_MODELS = {
  /** PiM1A2 MBT: long low hull and flat angular turret with the bustle rack, CITV, loader's M240, commander's M2. */
  pim1a2: () => ({
    scheme: NATO3,
    hull: abramsHull(),
    mounts: { 0: { yaw: abramsTurret(false), pitch: abramsGun() }, 2: hmg(1.15) },
  }),

  /** PiM1A2 SEPv3 heavy tank: desert tan, data-link housing, APS on the cheeks, reactive tiles on the skirts,
   * auxiliary power unit on the rear deck, remote M2. */
  pim1a2sep3: () => ({
    scheme: DESERT,
    hull: abramsHull({ era: [-0.4, 2.6], apu: true }),
    mounts: { 0: { yaw: abramsTurret(true), pitch: abramsGun() }, 2: crows(1.15) },
  }),

  /** PiM2A4E1 Stanley IFV: slab hull under reactive tiles, two-man turret (25 mm; the TOW box on its left side), APS
   * launchers on the turret, commander's viewer, rear ramp. */
  pim2a4: () => ({
    scheme: SAND,
    doors: [ramp(-3.32, 0.52, 1.85, 1.4)],
    hull: [
      side([[-3.3, 0.5], [-3.3, 1.98], [1.95, 1.98], [3.25, 1.42], [3.25, 1.2], [2.85, 0.5]], 2.95, PAINT),
      ...eraGrid(6, 2, 2.6, 1.2, 0, 1.72, 2.62, 0.42, 0.1),
      box(2.9, 0.06, 0.06, 0, 1.2, 3.27, DARK),
      box(0.6, 0.1, 0.6, 0.68, 2.0, 2.05, PAINT), cyl(0.24, 0.24, 0.05, 12, 0.68, 2.05, 2.05, DARK), ...scope(0.68, 2.1, 2.32), ...scope(0.95, 2.04, 2.28, 0.4), ...scope(0.42, 2.04, 2.28, -0.4),
      ...grilles(0.85, 2.0, 0.9, 1.75, 0.8), box(0.5, 0.36, 0.06, -0.85, 1.8, 2.25, DARK), // exhaust (right front)
      box(1.3, 0.08, 1.0, 0, 2.0, -2.4, PAINT), cyl(0.3, 0.3, 0.05, 12, 0, 2.05, -2.4, DARK), // cargo hatch
      box(1.9, 1.38, 0.03, 0, 1.21, -3.305, DARK),
      ...mirror([
        ...tracks({ x: 1.3, w: 0.53, zs: [-2.45, -1.55, -0.65, 0.25, 1.15, 2.05], r: 0.33, zRear: -2.95, zFront: 2.7, top: 0.78, rollers: [-2.0, -0.3, 1.4], hullY: 0.9, front: true }),
        ...skirt(1.62, -3.2, 2.9, 0.62, 1.1),
        ...panelGrid(1.54, -3.1, 1.9, 1.15, 1.95, 8, 2, PAINT), // reactive tiles
        ...panelGrid(1.67, -3.0, 2.6, 0.66, 1.06, 9, 1, PAINT), // skirt tiles
        ...lamp(1.1, 1.35, 3.2), box(0.12, 0.08, 0.04, 1.3, 1.5, 3.12, INT.AMBER), box(0.04, 0.25, 0.8, 1.6, 0.85, -1.5, TEAM),
        box(0.12, 0.08, 0.05, 1.3, 1.05, -3.32, RED), ...towCable(1.42, 2.0, -1.4, 0.2),
        box(0.06, 0.6, 0.06, 1.2, 2.3, -3.0, DARK), cyl(0.012, 0.012, 2.0, 4, 1.2, 3.4, -3.0, DARK),
      ]),
    ],
    mounts: {
      0: {
        yaw: [
          top([[0.9, 0.95], [1.02, -0.15], [0.96, -1.15], [-0.96, -1.15], [-1.02, -0.15], [-0.9, 0.95], [-0.35, 1.22], [0.35, 1.22]], -0.37, 0.64, PAINT, 0.88),
          box(1.6, 0.03, 0.04, 0, 0.28, -0.4, DARK),
          // TOW launcher box (left side), hinged at its rear, with the two tube mouths
          box(0.38, 0.52, 1.4, 1.2, 0.18, -0.55, PAINT), box(0.34, 0.48, 0.04, 1.2, 0.18, 0.16, DARK), box(0.06, 0.2, 0.14, 1.0, 0.18, -1.2, STEEL),
          ...[0.12, -0.12].map((y) => cyl(0.11, 0.11, 0.02, 12, 1.2, 0.18 + y, 0.18, 0x3a4048, Math.PI / 2)),
          box(0.38, 0.32, 0.42, -0.55, 0.37, 0.7, PAINT), box(0.28, 0.18, 0.03, -0.55, 0.38, 0.92, LENS), // gunner's sight
          box(0.36, 0.44, 0.36, 0.42, 0.48, -0.65, PAINT), box(0.26, 0.18, 0.03, 0.42, 0.52, -0.46, LENS), // commander's viewer
          cyl(0.3, 0.3, 0.05, 12, -0.4, 0.29, -0.55, DARK), cyl(0.28, 0.28, 0.05, 12, 0.35, 0.29, 0.25, DARK), // hatches
          ...mirror([...smokeBank(0.85, 0.15, 0.85, 4, 0.5), box(0.28, 0.32, 0.32, 0.95, 0.14, -0.98, DARK), box(0.2, 0.12, 0.03, 0.95, 0.24, -0.81, LENS)]), // smoke, APS
          box(0.6, 0.3, 0.3, 0, 0.12, -1.3, DARK),
          cyl(0.012, 0.012, 2.2, 4, -0.75, 1.4, -1.0, DARK),
        ],
        pitch: [box(0.52, 0.38, 0.44, 0, 0, 0.0, PAINT), box(0.4, 0.3, 0.08, 0, 0, 0.24, DARK), tubeZ(0.07, 0.07, 0.2, 0.8, 0, 0, 10, PAINT), tubeZ(0.035, 0.03, 0.7, 2.65, 0, 0, 8, STEEL),
          tubeZ(0.05, 0.05, 2.5, 2.66, 0, 0, 8, DARK), tubeZ(0.045, 0.045, 1.2, 1.3, 0, 0, 8, DARK), tubeZ(0.02, 0.02, 0.2, 0.6, 0.28, -0.02, 6, DARK)],
      },
    },
  }),

  /** AICV-30: 8×8 boat hull with the big sloped bow plate, sloping upper sides, low remote turret with the 30 mm
   * and the sensor ball on its mast, water-jet outlets, rear ramp. */
  aicv30: (def) => ({
    scheme: ACV_CAMO,
    doors: [ramp(-4.42, 0.9, 1.8, 1.35)],
    hull: [
      side([[-4.4, 0.8], [-4.4, 1.88], [2.75, 1.88], [4.5, 1.3], [4.45, 1.12], [3.6, 0.78]], 3.08, PAINT),
      front([[-1.54, 1.86], [1.54, 1.86], [1.24, 2.36], [-1.24, 2.36]], -4.4, 2.65, PAINT),
      side([[2.6, 1.86], [2.6, 2.36], [3.1, 2.36], [4.5, 1.3], [4.35, 1.3]], 2.5, PAINT), // bow glacis
      box(2.7, 0.08, 0.8, 0, 1.25, 4.3, PAINT, -0.7), box(2.6, 0.03, 0.05, 0, 1.55, 4.35, DARK), // trim vane
      box(3.1, 0.05, 0.06, 0, 1.88, -0.8, DARK), // hull crease
      box(0.6, 0.1, 0.6, 0.62, 2.38, 2.25, PAINT), cyl(0.24, 0.24, 0.05, 12, 0.62, 2.43, 2.25, DARK), ...scope(0.62, 2.47, 2.52), ...scope(0.36, 2.42, 2.48, 0.4),
      cyl(0.36, 0.36, 0.06, 12, -0.6, 2.4, 1.4, DARK), cyl(0.16, 0.18, 0.42, 10, -0.6, 2.6, 2.35, DARK), cyl(0.2, 0.2, 0.06, 10, -0.6, 2.82, 2.35, STEEL), // hatch, intake
      box(1.5, 0.08, 1.3, 0, 2.38, -2.9, PAINT), box(0.05, 0.08, 1.3, 0, 2.43, -2.9, DARK), // troop hatches
      box(1.85, 1.3, 0.03, 0, 1.55, -4.405, DARK),
      ...mirror([
        box(0.04, 0.6, 1.0, 1.55, 1.55, 2.0, DARK), ...[0, 1, 2, 3, 4, 5].map((i) => box(0.05, 0.03, 0.95, 1.57, 1.3 + i * 0.1, 2.0, STEEL)), // engine grille
        ...[2.75, 1.25, -1.1, -2.6].map((z) => box(0.36, 0.08, 1.45, 1.38, 1.4, z, DARK)),
        ...panelGrid(1.56, -4.2, 1.3, 1.02, 1.82, 7, 1, 0x6e7a5c),
        box(0.36, 0.36, 0.06, 0.65, 1.1, -4.42, DARK), box(0.3, 0.3, 0.03, 0.65, 1.1, -4.45, STEEL), // water-jet outlet
        ...lamp(1.15, 1.5, 3.82), box(0.12, 0.08, 0.04, 1.25, 1.65, 3.7, INT.AMBER), box(0.04, 0.3, 0.8, 1.57, 1.15, -2.0, TEAM),
        box(0.04, 0.5, 0.06, 1.2, 2.6, -4.0, DARK), cyl(0.012, 0.012, 2.2, 4, 1.2, 3.7, -4.0, DARK),
        box(0.12, 0.1, 0.06, 1.3, 1.2, -4.43, RED), ...towCable(1.5, 2.3, -3.5, -1.5),
      ]),
    ],
    mounts: {
      0: {
        yaw: [
          top([[0.78, 0.85], [0.82, -0.95], [-0.82, -0.95], [-0.78, 0.85], [-0.4, 1.05], [0.4, 1.05]], -0.23, 0.5, PAINT, 0.9),
          box(0.36, 0.3, 0.3, -0.62, 0.38, 0.55, PAINT), box(0.26, 0.16, 0.03, -0.62, 0.38, 0.71, LENS),
          cyl(0.05, 0.05, 0.45, 6, 0.5, 0.6, -0.4, DARK), sphere(0.17, 0.5, 0.92, -0.4, PAINT), box(0.15, 0.1, 0.03, 0.5, 0.92, -0.24, LENS), // sensor ball mast
          ...mirror([...smokeBank(0.8, 0.05, 0.7, 4, 0.5), box(0.3, 0.2, 0.5, 0.75, 0.0, -0.5, DARK)]),
        ],
        pitch: [box(0.44, 0.32, 0.46, 0, 0, 0.05, PAINT), tubeZ(0.045, 0.04, 0.3, 2.7, 0, 0, 8, STEEL), tubeZ(0.075, 0.075, 0.25, 0.75, 0, 0, 10, PAINT),
          tubeZ(0.065, 0.065, 2.52, 2.72, 0, 0, 10, DARK), box(0.1, 0.1, 0.25, -0.25, 0, 0.3, DARK)],
      },
    },
    wheel: milWheel(def.wheelRadius, 0.45),
  }),

  /** PiM1126 APC: 8×8 hull under bolted ceramic panels, remote M2 on the roof, rear ramp. */
  pim1126: (def) => ({ scheme: OD, doors: [ramp(-3.52, 0.82, 1.95, 1.35)], hull: strykerHull(), mounts: { 0: crows(1.4) }, wheel: milWheel(def.wheelRadius, 0.42) }),

  /** PiM1127 recon car: the PiM1126 with the long-range sensor head on its mast, extra aerials, pintle M240. */
  pim1127: (def) => ({
    scheme: OD,
    doors: [ramp(-3.52, 0.82, 1.95, 1.35)],
    hull: [
      ...strykerHull(),
      box(0.36, 0.3, 0.36, -0.7, 2.42, -1.0, DARK), box(0.14, 1.7, 0.14, -0.7, 3.25, -1.0, STEEL), box(0.16, 0.08, 0.16, -0.7, 3.0, -1.0, DARK),
      box(0.62, 0.42, 0.46, -0.7, 4.3, -1.0, PAINT), box(0.42, 0.24, 0.03, -0.7, 4.32, -0.76, LENS), box(0.14, 0.14, 0.03, -0.92, 4.2, -0.76, LENS), box(0.66, 0.04, 0.5, -0.7, 4.53, -1.0, DARK), // sensor head
      ...[-0.3, 0.3, 0.7].map((x) => cyl(0.012, 0.012, 2.6, 4, x, 3.6, -3.2, DARK)),
      cyl(0.35, 0.35, 0.06, 12, 0.45, 2.3, -2.2, DARK),
    ],
    mounts: { 0: crows(1.4), 1: pintle(0.9) },
    wheel: milWheel(def.wheelRadius, 0.42),
  }),

  /**
   * PiM1301 jeep: an open light infantry vehicle. Steel tub with a sloping nose and slotted headlamps, flared wings
   * over long-travel suspension (coil-overs, A-arms), side sills with lightening holes, a tubular roll cage (A pillars
   * off the cowl, roof rails, B hoop, the raised rear frame with diagonal braces and the gusset plates with round
   * holes), high-backed bucket seats in three rows, dashboard and steering wheel, a slatted rear deck, a low wind
   * deflector, big off-road tyres on six-spoke wheels.
   */
  pim1301: (def) => {
    const ride = def.ride, F = 0.62, T = 0x3c3d34;
    const S = def.seats.map((s, i) => ({ i, x: s.pos[0], y: s.pos[1] + ride, z: s.pos[2] }));
    const seatsP = [];
    for (const s of S) {
      const floor = s.y > 1.2 ? 0.98 : F;
      seatsP.push(...seat(s.x, s.y, s.z, floor, { w: 0.48, color: SEAT_GREEN, back: s.y > 1.2 ? 0.72 : 0.78 }));
      seatsP.push(box(0.04, 0.5, 0.03, s.x + 0.16, s.y + 0.36, s.z - 0.31, BLACK, -0.14), box(0.04, 0.5, 0.03, s.x - 0.16, s.y + 0.36, s.z - 0.31, BLACK, -0.14)); // harness straps
    }
    const wheel = { x: S[0].x, y: 1.46, z: 1.32, tilt: 0.95, r: 0.19 };
    const cage = [
      ...mirror([
        bar(0.84, 1.08, 1.5, 0.8, 1.98, 1.02), bar(0.8, 1.98, 1.02, 0.8, 1.98, -1.05), bar(0.84, 1.0, 0.28, 0.8, 1.98, 0.28),
        bar(0.86, 1.0, -1.05, 0.8, 1.98, -1.05), bar(0.8, 1.98, -1.05, 0.8, 1.98, -2.0), bar(0.86, 1.05, -2.6, 0.8, 1.98, -2.0),
        bar(0.86, 1.05, -1.05, 0.8, 1.98, -2.0, 0.03), bar(0.84, 1.42, -1.05, 0.84, 1.42, -2.35, 0.03), // diagonal, mid rail
        box(0.05, 0.62, 0.62, 0.86, 1.62, -1.55, PAINT), // gusset plate with lightening holes
        ...[[1.78, -1.4], [1.78, -1.72], [1.46, -1.42], [1.46, -1.74]].map(([y, z]) => cyl(0.1, 0.1, 0.07, 12, 0.86, y, z, T, 0, 0, Math.PI / 2)),
        box(0.05, 0.36, 0.5, 0.86, 1.25, -2.3, PAINT), ...[-2.15, -2.42].map((z) => cyl(0.08, 0.08, 0.07, 12, 0.86, 1.25, z, T, 0, 0, Math.PI / 2)),
      ]),
      bar(0.8, 1.98, 1.02, -0.8, 1.98, 1.02), bar(0.8, 1.98, 0.28, -0.8, 1.98, 0.28), bar(0.8, 1.98, -1.05, -0.8, 1.98, -1.05), bar(0.8, 1.98, -2.0, -0.8, 1.98, -2.0),
      bar(0.8, 1.98, -0.4, -0.8, 1.98, -0.4, 0.025), bar(0.8, 1.98, -1.55, -0.8, 1.98, -1.55, 0.025),
      bar(0.84, 1.08, 1.5, -0.84, 1.08, 1.5, 0.04), // cowl bar
    ];
    const body = [
      box(1.7, 0.06, 4.3, 0, F, -0.05, DARK), // floor
      side([[-2.62, 0.55], [-2.62, 1.0], [1.5, 0.98], [2.55, 0.85], [2.68, 0.62], [2.45, 0.5], [-2.4, 0.5]], 1.86, PAINT), // tub
      side([[1.45, 0.96], [1.45, 1.2], [1.95, 1.12], [2.55, 0.87], [2.4, 0.96]], 1.72, PAINT), // hood
      box(1.72, 0.24, 0.06, 0, 1.08, 1.46, PAINT), // firewall
      box(1.6, 0.05, 1.5, 0, 0.99, -1.83, DARK), ...[-1.4, -1.85, -2.3].map((z) => box(1.6, 0.03, 0.04, 0, 1.02, z, STEEL)), // rear deck slats
      ...mirror([
        place(box(0.32, 0.07, 0.05, 0, 0, 0, INT.LAMP), 0.6, 0.86, 2.6, -0.5, 0, 0), place(box(0.36, 0.11, 0.04, 0, 0, 0, DARK), 0.6, 0.86, 2.58, -0.5, 0, 0), // slotted lamps
        box(0.08, 0.05, 0.03, 0.82, 0.76, 2.6, INT.AMBER), box(0.12, 0.12, 0.14, 0.5, 0.5, 2.62, STEEL),
        side([[1.05, 0.92], [1.2, 1.12], [2.2, 1.06], [2.5, 0.88]], 0.24, PAINT, 0.88), box(0.24, 0.04, 1.1, 0.88, 0.7, 1.72, BLACK), // front wing + liner
        side([[-2.3, 0.9], [-2.15, 1.08], [-1.1, 1.08], [-0.95, 0.9]], 0.24, PAINT, 0.88),
        box(0.06, 0.2, 2.2, 0.93, 0.72, 0.0, PAINT), ...[-0.85, -0.45, -0.05, 0.35, 0.75].map((z) => cyl(0.06, 0.06, 0.08, 10, 0.94, 0.72, z, T, 0, 0, Math.PI / 2)), // sill
        ...[1.72, -1.6].flatMap((z) => [bar(0.35, 0.55, z, 0.72, 0.45, z, 0.04, DARK), bar(0.35, 0.82, z, 0.66, 0.68, z, 0.035, DARK), cyl(0.06, 0.06, 0.48, 8, 0.52, 0.8, z + 0.14, 0xb84a2a, 0, 0, 0.35)]),
        box(0.04, 0.24, 0.5, 0.95, 0.85, -0.9, TEAM),
        box(0.1, 0.1, 0.04, 0.8, 0.85, -2.64, RED),
        box(0.22, 0.4, 0.14, 0.62, 1.2, -2.6, 0x4a5530), // jerrycan in its holder
      ]),
      box(1.8, 0.12, 0.16, 0, 0.56, 2.62, DARK), box(1.7, 0.1, 0.12, 0, 0.56, -2.62, DARK), // bumpers
      box(1.0, 0.04, 1.2, 0, 0.45, 2.0, STEEL), // skid plate
      // dashboard: binnacle with two dials, switch panel, display, radio; steering column
      box(1.55, 0.22, 0.32, 0, 1.2, 1.32, INT.DASH), box(1.55, 0.04, 0.34, 0, 1.31, 1.3, INT.PLASTIC),
      box(0.42, 0.14, 0.04, S[0].x, 1.22, 1.15, INT.PLASTIC), ...[-0.1, 0.1].map((dx) => cyl(0.05, 0.05, 0.02, 10, S[0].x + dx, 1.22, 1.13, INT.GAUGE, Math.PI / 2)),
      box(0.3, 0.12, 0.03, 0, 1.2, 1.15, INT.SCREEN), box(0.3, 0.16, 0.2, -0.45, 1.18, 1.25, 0x2f3330),
      bar(S[0].x, 1.3, 1.5, S[0].x, 1.46, 1.33, 0.03, INT.PLASTIC),
    ];
    return {
      scheme: DESERT,
      cabin: { zB: -2.6, zF: 1.5, seats: S.map((s) => s.i), wheel, doors: [] },
      hull: [...body, ...cage, ...seatsP],
      glass: [box(1.5, 0.3, 0.02, 0, 1.6, 1.48, GLASS, -0.35)], // low wind deflector
      wheel: spokeWheel(def.wheelRadius, 0.36),
    };
  },

  /** VAMP A4 transport: forward cab, engine module carrying the spare, drop-side bed under bare bows. */
  vampa4: (def) => {
    const cab = vampCab(def, 3.6, 5.0);
    const bedY = 1.6;
    cab.cabin.doors.push({ side: 0, x: 0, y: bedY + 0.05, z: -5.0, axis: 'x', open: -1.5, seats: def.seats.map((q, i) => i).filter((i) => def.seats[i].pos[2] < 1.5),
      geo: [box(2.44, 0.55, 0.06, 0, 0.275, 0, PAINT), box(2.3, 0.02, 0.03, 0, 0.3, -0.04, DARK), ...[-0.9, 0, 0.9].map((x) => box(0.08, 0.5, 0.05, x, 0.27, -0.03, STEEL))] });
    return {
      scheme: DESERT, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull, ...vampEngine(def, 2.05, 3.6, 1.35, 2.75),
        ...vampChassis(def, -5.05, 4.9, 1.15),
        ...cargoBed(-5.02, 2.0, bedY, 2.44, 0.6, { noGate: true }),
        ...bows(-5.0, 1.95, bedY + 0.6, 3.15, 2.44),
        ...mirror([box(0.04, 0.4, 1.2, 1.23, bedY + 0.35, -1.5, TEAM)]),
        cyl(0.012, 0.012, 1.8, 4, -1.05, 4.0, 3.75, DARK),
      ],
      wheel: truckTyre(def.wheelRadius, 0.48),
    };
  },

  /** AT-VAMP A4: the VAMP with a bed of crates and a four-tube ATGM pod on a pedestal at the rear. */
  atvampa4: (def) => {
    const cab = vampCab(def, 3.6, 5.0);
    const bedY = 1.6;
    return {
      scheme: DESERT, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull, ...vampEngine(def, 2.05, 3.6, 1.35, 2.75),
        ...vampChassis(def, -5.05, 4.9, 1.15),
        ...cargoBed(-5.02, 2.0, bedY, 2.44, 0.6),
        ...crates(-1.9, 2.0, bedY + 0.06, 2.3, 2, 11),
        box(1.6, 0.18, 1.6, 0, bedY + 0.15, -2.9, DARK), cyl(0.5, 0.55, 0.3, 14, 0, bedY + 0.35, -2.9, STEEL),
        ...mirror([box(0.04, 0.4, 1.2, 1.23, bedY + 0.35, -1.0, TEAM)]),
      ],
      mounts: {
        0: {
          yaw: [cyl(0.3, 0.36, 0.3, 12, 0, -0.35, 0, PAINT), box(0.45, 0.45, 0.5, 0, 0.0, -0.1, PAINT), box(0.3, 0.2, 0.04, 0, 0.1, 0.16, LENS), box(0.5, 0.06, 0.5, 0, 0.25, -0.1, DARK)],
          pitch: [box(1.2, 0.62, 1.4, 0, 0.0, 0.35, PAINT), box(1.22, 0.04, 1.42, 0, 0.33, 0.35, DARK), box(0.04, 0.6, 1.4, 0, 0, 0.35, DARK),
            ...[0.4, -0.4].flatMap((x) => [0.14, -0.12].flatMap((y) => [cyl(0.15, 0.15, 0.02, 12, x, y, 1.06, DARK, Math.PI / 2), cyl(0.12, 0.12, 0.02, 12, x, y, 1.07, 0x3a4048, Math.PI / 2)])),
            box(0.3, 0.24, 0.3, 0.75, 0.05, 0.4, DARK), box(0.2, 0.14, 0.03, 0.75, 0.05, 0.56, LENS)],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.48),
    };
  },

  /** CST-VAMP A4: the VAMP with crates under a half tilt and an armoured HMG pod on the cab roof. */
  cstvampa4: (def) => {
    const cab = vampCab(def, 3.6, 5.0, { skip: [1] });
    const bedY = 1.6;
    return {
      scheme: DESERT, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull, ...vampEngine(def, 2.05, 3.6, 1.35, 2.75),
        cyl(0.46, 0.46, 0.1, 14, -0.45, cab.c.yRoof + 0.07, 3.75, DARK),
        ...vampChassis(def, -5.05, 4.9, 1.15),
        ...cargoBed(-5.02, 2.0, bedY, 2.44, 0.6),
        ...crates(-1.4, 2.0, bedY + 0.06, 2.3, 2, 5),
        ...tilt(-5.0, -1.4, bedY + 0.65, 3.2, 2.44, {}),
        ...mirror([box(0.04, 0.4, 1.0, 1.23, 2.6, -3.0, TEAM)]),
      ],
      mounts: {
        0: {
          yaw: [cyl(0.44, 0.44, 0.1, 14, 0, -0.2, 0, DARK), top([[0.5, 0.45], [0.52, -0.45], [-0.52, -0.45], [-0.5, 0.45], [-0.3, 0.55], [0.3, 0.55]], -0.15, 0.62, PAINT, 0.92),
            box(1.02, 0.05, 0.92, 0, 0.49, 0.0, DARK), box(0.3, 0.2, 0.03, 0.3, 0.25, 0.54, GLASS), box(0.3, 0.2, 0.03, -0.3, 0.25, 0.54, GLASS), ...mirror([box(0.03, 0.2, 0.3, 0.52, 0.25, 0.0, GLASS)])],
          pitch: [box(0.14, 0.17, 0.9, 0, 0, 0.32, DARK), tubeZ(0.028, 0.024, 0.75, 1.35, 0, 0.02, 8, STEEL), tubeZ(0.045, 0.045, 1.24, 1.37, 0, 0.02, 8, DARK)],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.48),
    };
  },

  /** PiM1087 operations supply truck: 6×6 cab-over with a long armoured expansible van (glazed windows, side door,
   * air conditioner on its front wall, ladder, levelling jacks, cable reel) holding the load; double rear doors. */
  pim1087: (def) => {
    const cab = fmtvCab(def, 2.45, 4.3);
    const z0 = -4.3, z1 = 2.25, y0 = 1.55, y1 = 3.55;
    for (const sd of [1, -1]) {
      cab.cabin.doors.push({ side: sd, x: sd * 1.25, y: y0 + 0.02, z: z0, axis: 'y', open: -sd * 1.6, seats: [],
        geo: [box(1.24, 1.9, 0.07, -sd * 0.62, 0.95, 0, PAINT), box(1.15, 1.8, 0.03, -sd * 0.62, 0.95, 0.04, 0x8f8467), box(0.24, 0.24, 0.04, -sd * 0.7, 1.45, -0.04, GLASS),
          box(0.05, 0.08, 0.2, -sd * 1.08, 0.9, -0.06, STEEL), ...[0.3, 1.6].map((y) => box(0.06, 0.12, 0.08, -sd * 0.04, y, -0.05, DARK))] });
    }
    const load = [];
    for (const sd of [1, -1]) {
      for (const y of [1.7, 2.3, 2.9]) load.push(box(0.5, 0.04, 5.0, sd * 0.95, y, -1.3, STEEL));
      for (let z = -3.6; z < 1.1; z += 0.62) for (const y of [1.72, 2.32, 2.92]) load.push(box(0.42, 0.36, 0.52, sd * 0.97, y + 0.2, z, ((z * 10 + y * 7) | 0) % 2 ? CRATE : CRATE2));
    }
    for (let z = -3.2; z < 1.0; z += 0.8) load.push(box(0.6, 0.4, 0.6, 0, 1.78, z, CRATE2));
    load.push(box(0.18, 0.03, 0.12, 0, 3.45, -0.5, INT.LAMP), box(0.18, 0.03, 0.12, 0, 3.45, -2.8, INT.LAMP));
    cab.cabin.parts = load;
    const wins = [-1.9, -0.6, 0.7];
    return {
      scheme: DESERT, cabin: cab.cabin, glass: [...cab.glass, ...mirror(wins.map((z) => box(0.03, 0.36, 0.7, 1.24, 3.0, z, GLASS)))],
      hull: [
        ...cab.hull,
        ...chassis(def, -4.3, 4.2, 1.15),
        ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.35 : 1.45, len: 1.35, w: 0.5, color: BLACK })),
        ...fuelTank(1.0, 1.05, 1.0, 1.1, 0.3), ...lockerBox(-0.98, 1.05, 1.0, 0.34, 0.44, 0.8),
        ...exhaust(-1.05, 2.35, 1.4, 3.6), ...airFilter(1.0, 2.35, 1.5, 3.3),
        // van body: floor, walls (with the window openings), roof, front wall (rear doors are operable parts)
        box(2.5, 0.12, z1 - z0, 0, y0, (z0 + z1) / 2, PAINT), box(2.5, 0.1, z1 - z0, 0, y1, (z0 + z1) / 2, PAINT), box(2.54, 0.05, z1 - z0 + 0.04, 0, y1 + 0.06, (z0 + z1) / 2, DARK),
        ...mirror([
          box(0.08, 1.27, z1 - z0, 1.21, y0 + 0.635, (z0 + z1) / 2, PAINT), box(0.08, 0.37, z1 - z0, 1.21, y1 - 0.185, (z0 + z1) / 2, PAINT),
          ...[[z0, -2.25], [-1.55, -0.95], [-0.25, 0.35], [1.05, z1]].map(([a, b]) => box(0.08, 0.36, b - a, 1.21, 3.0, (a + b) / 2, PAINT)),
          ...wins.map((z) => box(0.04, 0.44, 0.78, 1.255, 3.0, z, DARK).translate(0.006, 0, 0)).flatMap((g) => [g]).map((g) => g),
          box(0.03, y1 - y0 - 0.15, z1 - z0 - 0.1, 1.16, (y0 + y1) / 2, (z0 + z1) / 2, 0x8f8467),
          box(0.04, 0.06, z1 - z0, 1.26, y0 + 0.05, (z0 + z1) / 2, DARK), box(0.04, 0.3, 1.2, 1.26, 2.1, -2.4, TEAM),
          ...[-3.6, 1.6].flatMap((z) => [box(0.18, 0.9, 0.18, 1.0, 1.0, z, DARK), box(0.34, 0.05, 0.34, 1.0, 0.52, z, DARK)]), // levelling jacks
          ...[-3.0, -1.5, 0.0].map((z) => box(0.03, 1.9, 0.04, 1.26, 2.55, z, DARK))]),
        box(2.5, y1 - y0, 0.08, 0, (y0 + y1) / 2, z1, PAINT), box(1.0, 0.6, 0.35, 0.5, y1 - 0.45, z1 + 0.2, PAINT), ...[0, 1, 2].map((i) => box(0.9, 0.04, 0.04, 0.5, y1 - 0.62 + i * 0.15, z1 + 0.38, DARK)), // air conditioner
        box(0.7, 1.9, 0.04, -1.26, 2.5, -3.5, PAINT), box(0.06, 0.1, 0.18, -1.29, 2.4, -3.25, STEEL), // side door (right rear)
        ...[0.3, 0.7, 1.1, 1.5].map((y) => box(0.4, 0.04, 0.04, -0.7, y + 1.5, z0 - 0.06, STEEL)), ...[-0.9, -0.5].map((x) => box(0.04, 1.9, 0.04, x, 2.5, z0 - 0.06, STEEL)), // ladder
        cyl(0.25, 0.25, 0.3, 12, 0.7, 1.15, -3.9, DARK, 0, 0, Math.PI / 2), // cable reel
        ...rearEnd(-4.32, 1.2, 1.22),
      ],
      wheel: truckTyre(def.wheelRadius, 0.46),
    };
  },

  /** PiM202 LTQRFV: armoured four-door 4×4 with a 25 mm M242 turret on the roof ring. */
  pim202: (def) => {
    const h = hmmwv(def, { skip: [1] });
    return {
      scheme: OD, cabin: h.cab.cabin, glass: h.glass,
      hull: [...h.hull, cyl(0.52, 0.52, 0.08, 16, 0, 1.94, -0.45, DARK), cyl(0.012, 0.012, 2.0, 4, -0.95, 2.7, -2.2, DARK), cyl(0.012, 0.012, 1.8, 4, 0.95, 2.6, -2.2, DARK)],
      mounts: {
        0: {
          yaw: [cyl(0.5, 0.52, 0.1, 16, 0, -0.24, 0, DARK),
            top([[0.52, 0.5], [0.56, -0.4], [-0.56, -0.4], [-0.52, 0.5], [-0.3, 0.62], [0.3, 0.62]], -0.2, 0.5, PAINT, 0.9), box(1.06, 0.04, 1.0, 0, 0.3, 0.06, DARK),
            box(0.32, 0.24, 0.32, 0.36, 0.42, 0.2, PAINT), box(0.24, 0.13, 0.03, 0.36, 0.42, 0.37, LENS), box(0.24, 0.13, 0.03, 0.36, 0.42, 0.03, LENS),
            box(0.38, 0.32, 0.42, -0.5, 0.0, -0.12, 0x4a5530), ...smokeBank(0.5, 0.1, 0.4, 3, 0.4), ...smokeBank(-0.5, 0.1, 0.4, 3, 0.4, -1)],
          pitch: [box(0.32, 0.26, 0.62, 0, 0, 0.12, DARK), box(0.36, 0.3, 0.12, 0, 0, 0.42, PAINT), tubeZ(0.06, 0.06, 0.45, 0.75, 0, 0.02, 10, DARK),
            tubeZ(0.04, 0.035, 0.6, 2.1, 0, 0.02, 8, STEEL), tubeZ(0.055, 0.055, 1.94, 2.11, 0, 0.02, 8, DARK)],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.34, { lugs: 14 }),
    };
  },

  /** MRT-53 mobile radar: long 6×6 cab-over with the big phased-array face on a slewing turntable over the rear, the
   * equipment shelter and power unit, levelling jacks, whip aerials, and its generator trailer on the drawbar. */
  mrt53: (def) => {
    const cab = fmtvCab(def, 2.6, 4.45);
    const face = (g) => place(g, 0, 2.7, 0.2, -0.2, 0, 0);
    return {
      scheme: DESERT, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull,
        ...chassis(def, -4.3, 4.3, 1.18),
        ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.38 : 1.5, len: 1.4, w: 0.52, color: BLACK })),
        ...fuelTank(1.0, 1.08, 0.9, 1.0, 0.32), ...exhaust(-1.05, 2.48, 1.45, 3.7), ...airFilter(1.0, 2.48, 1.55, 3.4),
        box(2.45, 0.18, 6.4, 0, 1.6, -1.1, PAINT),
        // equipment shelter behind the cab, power unit, cable reel
        box(2.4, 1.45, 1.6, 0, 2.42, 1.4, PAINT), box(2.44, 0.06, 1.64, 0, 3.16, 1.4, DARK),
        ...mirror([box(0.04, 0.5, 0.7, 1.22, 2.6, 1.4, DARK), ...[0, 1, 2, 3].map((i) => box(0.05, 0.03, 0.66, 1.23, 2.4 + i * 0.1, 1.4, STEEL)), box(0.04, 0.35, 0.9, 1.23, 1.95, 0.2, TEAM)]),
        box(1.4, 0.8, 1.1, -0.45, 2.1, -0.15, PAINT), ...[0, 1, 2].map((i) => box(0.04, 0.6, 0.06, -1.16, 2.1, -0.4 + i * 0.25, DARK)),
        cyl(0.3, 0.3, 0.35, 12, 0.75, 1.95, -0.2, DARK, 0, 0, Math.PI / 2),
        cyl(0.85, 0.9, 0.36, 18, 0, 1.87, -2.45, DARK), box(1.6, 0.3, 1.6, 0, 1.82, -2.45, PAINT),
        ...mirror([box(0.2, 1.0, 0.2, 1.12, 1.0, -3.95, DARK), box(0.38, 0.05, 0.38, 1.12, 0.48, -3.95, DARK), box(0.2, 1.0, 0.2, 1.12, 1.0, 0.65, DARK), box(0.38, 0.05, 0.38, 1.12, 0.48, 0.65, DARK)]),
        ...[0.6, -0.6].map((x) => cyl(0.012, 0.012, 3.4, 4, x, 4.9, 2.9, DARK)),
        box(0.3, 0.25, 0.3, 0, 1.05, -4.45, STEEL), // pintle hook
        ...rearEnd(-4.32, 1.22, 1.22),
      ],
      spinners: [{
        mount: -1, pos: [0, 2.05, -2.45], rate: 0.9,
        geos: [
          box(1.2, 0.5, 1.2, 0, 0.0, 0, PAINT), box(0.4, 1.4, 0.4, 0, 0.9, -0.35, DARK),
          face(box(2.9, 3.7, 0.38, 0, 0, 0, PAINT)), face(box(2.74, 3.54, 0.04, 0, 0, 0.21, 0xc9b896)),
          ...[-0.95, -0.32, 0.32, 0.95].map((x) => face(box(0.03, 3.5, 0.05, x, 0, 0.24, DARK))), ...[-1.2, 0, 1.2].map((y) => face(box(2.7, 0.03, 0.05, 0, y, 0.24, DARK))),
          face(box(2.95, 0.12, 0.42, 0, 1.9, 0, DARK)), face(box(0.5, 0.2, 0.05, 0.9, 1.6, 0.24, TEAM)),
          box(0.14, 2.0, 0.14, 1.1, 1.2, -0.55, STEEL, 0.3), box(0.14, 2.0, 0.14, -1.1, 1.2, -0.55, STEEL, 0.3),
        ],
      }],
      // generator trailer: A-frame drawbar, two axles, generator housing with louvres and doors, jacks
      trailer: [
        bar(0, 0.95, -4.62, 0.45, 0.92, -5.75, 0.06, DARK), bar(0, 0.95, -4.62, -0.45, 0.92, -5.75, 0.06, DARK), box(0.2, 0.15, 0.3, 0, 0.95, -4.68, STEEL),
        box(2.2, 0.16, 3.8, 0, 0.95, -7.6, DARK), box(2.2, 1.25, 3.5, 0, 1.72, -7.6, PAINT), box(2.24, 0.06, 3.54, 0, 2.37, -7.6, DARK),
        ...mirror([...[0, 1, 2, 3, 4, 5].map((i) => box(0.04, 0.04, 1.6, 1.11, 1.4 + i * 0.13, -7.0, DARK)), box(0.04, 0.9, 0.9, 1.11, 1.72, -8.6, PAINT), box(0.05, 0.08, 0.2, 1.13, 1.7, -8.25, STEEL),
          ...[-7.2, -8.0].flatMap((z) => [tubeX(0.5, 0.36, 1.0, 0.5, z, 16, RUBBER), tubeX(0.3, 0.38, 1.0, 0.5, z, 12, PAINT), tubeX(0.12, 0.42, 1.0, 0.5, z, 8, STEEL)]),
          box(0.45, 0.06, 1.8, 1.0, 1.08, -7.6, BLACK), box(0.18, 0.7, 0.18, 0.9, 0.55, -9.3, DARK), box(0.1, 0.1, 0.05, 0.9, 1.1, -9.42, RED)]),
        ...[-7.2, -8.0].map((z) => tubeX(0.08, 1.8, 0, 0.5, z, 8, DARK)),
        box(0.5, 0.4, 0.3, 0, 2.55, -6.5, DARK), cyl(0.1, 0.1, 0.4, 8, 0.5, 2.6, -8.5, DARK),
      ],
      wheel: truckTyre(def.wheelRadius, 0.48),
    };
  },

  /** Hurricane missile system: VAMP 8×8 tractor (fifth wheel) towing the launcher semi-trailer: gooseneck, low deck,
   * the launcher housing with the two canisters on the erector, which stands them vertical at the trailer's rear;
   * tandem axles, outrigger jacks, equipment cabinet. */
  hurricane: (def) => {
    const cab = vampCab(def, 2.1, 3.55, { door: [2.2, 3.05] });
    const TY = 0x5a6448;
    return {
      scheme: OD, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull, ...vampEngine(def, 0.75, 2.1, 1.35, 2.7),
        ...chassis(def, -4.05, 3.45, 1.15),
        ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.42 : 1.5, len: 1.38, w: 0.52, color: BLACK })),
        ...fuelTank(0.98, 1.05, -0.4, 1.0, 0.32), ...lockerBox(-0.95, 1.05, -0.4, 0.36, 0.44, 0.8),
        box(1.6, 0.14, 1.4, 0, 1.42, -2.45, STEEL), cyl(0.5, 0.5, 0.06, 16, 0, 1.5, -2.45, DARK), // fifth wheel
        box(2.2, 0.1, 0.3, 0, 1.3, -4.0, DARK), ...mirror([box(0.12, 0.08, 0.05, 1.0, 1.25, -4.06, RED)]),
      ],
      trailer: [
        // gooseneck over the fifth wheel, then the low deck back to the rear
        side([[-0.9, 1.6], [-0.9, 2.45], [-3.4, 2.45], [-3.8, 2.0], [-3.8, 1.6]], 2.5, PAINT), box(0.5, 0.2, 0.5, 0, 1.52, -2.45, DARK), // kingpin plate
        box(2.5, 0.32, 8.2, 0, 1.45, -7.7, PAINT), box(2.54, 0.05, 8.2, 0, 1.63, -7.7, DARK),
        // launcher housing: side walls with stiffeners, front bulkhead; the canisters ride on the erector (mount)
        ...mirror([box(0.1, 1.15, 7.6, 1.2, 2.2, -7.6, PAINT), ...[-10.6, -9.2, -7.8, -6.4, -5.0].map((z) => box(0.04, 1.1, 0.06, 1.26, 2.2, z, DARK)), box(0.06, 0.06, 7.6, 1.26, 2.78, -7.6, DARK),
          box(0.04, 0.45, 1.4, 1.27, 2.0, -6.2, TEAM),
          ...[-9.55, -10.75].flatMap((z) => [tubeX(0.55, 0.42, 1.02, 0.55, z, 18, RUBBER), tubeX(0.34, 0.44, 1.02, 0.55, z, 12, PAINT), tubeX(0.14, 0.48, 1.02, 0.55, z, 8, STEEL)]),
          box(0.52, 0.06, 2.8, 1.0, 1.25, -10.15, BLACK), box(0.06, 0.4, 2.8, 1.27, 1.06, -10.15, BLACK), // mudguard
          box(0.2, 1.1, 0.2, 1.15, 0.9, -11.45, DARK), box(0.42, 0.05, 0.42, 1.15, 0.36, -11.45, DARK), box(0.2, 1.1, 0.2, 1.15, 0.9, -3.95, DARK), box(0.42, 0.05, 0.42, 1.15, 0.36, -3.95, DARK), // jacks
          box(0.12, 0.1, 0.05, 1.0, 1.4, -11.82, RED)]),
        box(2.5, 1.1, 0.1, 0, 2.2, -3.85, PAINT), tubeX(0.09, 2.0, 0, 0.55, -9.55, 8, DARK), tubeX(0.09, 2.0, 0, 0.55, -10.75, 8, DARK),
        box(1.3, 0.3, 3.0, 0, 1.15, -10.15, DARK), box(2.3, 0.3, 0.25, 0, 1.4, -11.8, DARK),
        box(1.2, 0.9, 1.2, -0.55, 2.9, -2.05, PAINT), box(0.04, 0.7, 0.9, -1.16, 2.9, -2.05, DARK), // equipment cabinet on the gooseneck
      ],
      mounts: {
        0: {
          yaw: [],
          pitch: [box(1.9, 0.18, 7.6, 0, -0.32, 3.8, STEEL), ...[0.8, 3.8, 6.8].map((z) => box(2.3, 0.16, 0.25, 0, -0.15, z, DARK)), box(2.4, 0.6, 0.35, 0, -0.05, 0.15, DARK),
            ...mirror([box(0.12, 0.12, 2.6, 0.5, -0.55, 1.4, STEEL, -0.5)])],
          rounds: [0.6, -0.6].map((x) => [
            tubeZ(0.53, 0.53, 0.0, 7.6, x, 0.55, 18, TY), tubeZ(0.56, 0.56, 7.45, 7.62, x, 0.55, 18, DARK), tubeZ(0.56, 0.56, -0.05, 0.12, x, 0.55, 18, DARK),
            cyl(0.5, 0.5, 0.02, 18, x, 0.55, 7.63, 0x3d4436, Math.PI / 2),
            ...[1.8, 4.0, 6.0].map((z) => tubeZ(0.55, 0.55, z, z + 0.1, x, 0.55, 18, DARK)), box(0.5, 0.06, 0.6, x, 1.09, 3.8, TEAM)]),
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.48),
    };
  },

  /** PiM-SHORAA: the PiM1126 hull with four radar panels on its corners and the unmanned turret: 30 mm, coaxial
   * M240, a four-round Stinger pod on the left, two Hellfires on the right, EO/IR ball, IFF. */
  pimshoraa: (def) => ({
    scheme: OD,
    doors: [ramp(-3.52, 0.82, 1.95, 1.35)],
    hull: strykerHull({ mhr: true }),
    mounts: {
      0: {
        yaw: [
          top([[0.62, 0.7], [0.66, -0.85], [-0.66, -0.85], [-0.62, 0.7], [-0.35, 0.85], [0.35, 0.85]], -0.37, 0.6, PAINT, 0.9), box(1.1, 0.06, 1.3, 0, 0.25, -0.1, DARK),
          box(0.32, 0.32, 0.32, -0.25, 0.42, 0.3, PAINT), sphere(0.16, -0.25, 0.68, 0.3, DARK), box(0.16, 0.1, 0.03, -0.25, 0.68, 0.46, LENS), // EO/IR
          box(0.1, 0.42, 0.1, 0.4, 0.45, -0.6, DARK), ...radarDisc(0.4, 0.75, -0.6, 0, 0.15), // IFF
          cyl(0.012, 0.012, 1.6, 4, 0.5, 1.1, -0.7, DARK),
        ],
        pitch: [
          box(0.38, 0.32, 0.62, 0, 0, 0.0, PAINT), tubeZ(0.045, 0.04, 0.3, 2.1, 0, 0, 8, STEEL), tubeZ(0.06, 0.06, 1.95, 2.11, 0, 0, 8, DARK), tubeZ(0.07, 0.07, 0.3, 0.7, 0, 0, 10, PAINT),
          box(0.14, 0.12, 0.4, -0.3, 0.02, 0.2, DARK),
          box(0.3, 0.1, 0.1, 0.5, 0.05, -0.1, DARK), box(0.44, 0.6, 1.02, 0.82, 0.12, 0.15, PAINT), box(0.46, 0.04, 1.04, 0.82, 0.43, 0.15, DARK),
          ...[0.1, -0.1].flatMap((x) => [0.12, -0.12].map((y) => cyl(0.08, 0.08, 0.02, 10, 0.82 + x, 0.12 + y, 0.67, 0x3a4048, Math.PI / 2))),
          box(0.3, 0.1, 0.1, -0.55, 0.05, -0.1, DARK), box(0.12, 0.52, 0.95, -0.82, 0.1, 0.0, DARK),
          ...[0.14, -0.14].flatMap((y) => [tubeZ(0.09, 0.09, -0.55, 0.55, -0.93, 0.1 + y, 10, 0xb8b8ae), cone(0.09, 0.26, 10, -0.93, 0.1 + y, 0.68, 0xb8b8ae, Math.PI / 2),
            box(0.22, 0.01, 0.1, -0.93, 0.1 + y, -0.45, 0xb8b8ae), box(0.01, 0.22, 0.1, -0.93, 0.1 + y, -0.45, 0xb8b8ae)]),
        ],
      },
    },
    wheel: milWheel(def.wheelRadius, 0.42),
  }),

  /** PAN/PA-1 Vengeance: two-door 4×4 with the gunner's turret on the bed between two four-round Stinger pods (FLIR
   * and laser rangefinder on the left pod), the M2 under the right pod. */
  vengeance: (def) => {
    const h = hmmwv(def, { fourDoor: false, only: [0] });
    return {
      scheme: WOODLAND, cabin: h.cab.cabin, glass: h.glass,
      hull: [
        ...h.hull,
        box(2.1, 0.1, 1.9, 0, 1.0, -1.5, PAINT), ...mirror([box(0.06, 0.38, 1.9, 1.05, 1.2, -1.5, PAINT)]), box(2.1, 0.38, 0.06, 0, 1.2, -2.45, PAINT),
        cyl(0.62, 0.66, 0.32, 18, 0, 1.2, -1.15, DARK), ...mirror([box(0.3, 0.3, 0.5, 0.7, 1.25, -2.1, 0x4a5530)]),
      ],
      mounts: {
        0: {
          yaw: [cyl(0.58, 0.62, 0.22, 18, 0, -0.95, 0, DARK),
            top([[0.48, 0.55], [0.52, -0.5], [-0.52, -0.5], [-0.48, 0.55], [-0.25, 0.62], [0.25, 0.62]], -0.85, 1.08, PAINT, 0.9), box(1.04, 0.05, 1.14, 0, 0.24, 0.0, DARK),
            place(box(0.62, 0.42, 0.03, 0, 0, 0, GLASS), 0, -0.1, 0.6, -0.15, 0, 0), ...mirror([box(0.03, 0.34, 0.52, 0.5, -0.1, 0.1, GLASS)]), box(0.2, 0.15, 0.2, 0.3, 0.32, 0.2, DARK)],
          pitch: [
            ...mirror([box(0.1, 0.22, 0.22, 0.55, 0, 0, DARK), box(0.48, 0.6, 1.55, 0.98, 0, 0.1, PAINT), box(0.5, 0.04, 1.57, 0.98, 0.3, 0.1, DARK),
              ...[0.86, 1.1].flatMap((x) => [0.13, -0.13].map((y) => cyl(0.08, 0.08, 0.02, 10, x, y, 0.88, 0x3a4048, Math.PI / 2)))]),
            box(0.3, 0.26, 0.4, 0.98, 0.45, 0.3, DARK), box(0.12, 0.12, 0.03, 0.92, 0.45, 0.51, LENS), box(0.08, 0.08, 0.03, 1.08, 0.45, 0.51, LENS), // FLIR + rangefinder
            box(0.13, 0.15, 0.75, -0.98, -0.42, 0.2, DARK), tubeZ(0.026, 0.022, 0.55, 1.0, -0.98, -0.4, 8, STEEL),
          ],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.34, { lugs: 14 }),
    };
  },

  /** PiM270 MLRS: tracked carrier, the armoured cab behind louvred shutters (glazed, three seats), the launcher-loader
   * module with twelve rockets and its boom crane. */
  pim270: (def) => { const cab = m270Cab(def, true); return { scheme: WOODLAND, cabin: cab.cabin, glass: cab.glass, hull: [...cab.hull, ...m270Hull()], mounts: { 0: llm() } }; },

  /** PiM270A2 MLRS: the improved armoured cab (armoured glass, no louvres) and guided rockets. */
  pim270a2: (def) => { const cab = m270Cab(def, false); return { scheme: SAND, cabin: cab.cabin, glass: cab.glass, hull: [...cab.hull, ...m270Hull()], mounts: { 0: llm() } }; },

  /** PiM1150 engineer: PiM1A2 hull with the full-width V mine plough (tines, skids, depth arms), a low superstructure
   * in place of the turret, two line-charge launchers, the lane-marking rack and a remote M2. */
  pim1150: () => {
    const plough = [];
    for (const s of [-1, 1]) {
      plough.push(place(box(2.35, 0.9, 0.12, 0, 0, 0, PAINT), s * 1.1, 0.62, 5.0, 0.15, s * 0.32, 0)); // V blade halves
      plough.push(place(box(2.35, 0.08, 0.2, 0, 0, 0, STEEL), s * 1.1, 0.2, 5.05, 0.15, s * 0.32, 0));
      for (let k = 0; k < 8; k++) plough.push(place(box(0.1, 0.6, 0.34, 0, 0, 0, STEEL), s * (0.15 + k * 0.27), 0.28, 5.25 - k * 0.088, -0.55, 0, 0)); // tines
      plough.push(box(0.16, 0.2, 2.1, s * 1.0, 0.75, 4.6, DARK, 0.2), cyl(0.08, 0.08, 1.2, 8, s * 0.8, 1.15, 4.3, STEEL, Math.PI / 2 - 0.45), // arms, rams
        box(0.42, 0.12, 0.8, s * 2.15, 0.12, 5.05, STEEL), box(0.06, 0.4, 0.8, s * 2.15, 0.35, 5.0, DARK)); // skis
    }
    return {
      scheme: DESERT,
      hull: [
        ...abramsHull(), ...plough,
        top([[1.3, 1.7], [1.38, -1.6], [-1.38, -1.6], [-1.3, 1.7], [-0.6, 2.08], [0.6, 2.08]], 1.58, 0.64, PAINT, 0.9),
        box(2.4, 0.03, 0.04, 0, 2.23, 0.5, DARK),
        ...cupola(-0.45, 2.26, 0.1, 0.34), cyl(0.3, 0.3, 0.06, 12, 0.45, 2.24, 0.1, DARK), ...scope(0, 2.25, 1.65), ...scope(0.35, 2.24, 1.55, 0.3),
        ...mirror([place(box(0.88, 0.52, 2.35, 0, 0, 0, PAINT), 0.6, 2.47, -2.4, -0.32, 0, 0), place(box(0.78, 0.42, 0.03, 0, 0, 1.18, DARK), 0.6, 2.47, -2.4, -0.32, 0, 0),
          place(box(0.9, 0.04, 2.37, 0, 0.27, 0, DARK), 0.6, 2.47, -2.4, -0.32, 0, 0), ...smokeBank(1.32, 2.0, 1.3, 6, 0.5), box(0.04, 0.22, 0.9, 1.36, 1.9, 0.0, TEAM),
          box(0.3, 0.4, 1.0, 1.25, 2.0, -0.8, PAINT)]),
        ...[-0.9, -0.3, 0.3, 0.9].flatMap((x) => [cyl(0.025, 0.025, 1.3, 5, x, 2.3, -3.6, 0xc9c26a), box(0.08, 0.08, 0.08, x, 2.98, -3.6, 0xd04030)]), box(2.2, 0.15, 0.3, 0, 1.68, -3.6, DARK), // lane markers
      ],
      mounts: { 0: crows(1.35) },
    };
  },

  /** PiM997A3 ambulance: two-door 4×4 with the tall box body (red crosses on the sides, back and roof), rear doors,
   * step and roof lamps; litter racks, cabinet and oxygen inside. */
  pim997: (def) => {
    const h = hmmwv(def, { fourDoor: false, only: [0, 1] });
    const WHITE = 0xeeeeea, RCROSS = 0xc0262b;
    const cross = (x, y, z, ry) => [place(box(0.62, 0.62, 0.02, 0, 0, 0, WHITE), x, y, z, 0, ry, 0), place(box(0.44, 0.13, 0.025, 0, 0, 0.005, RCROSS), x, y, z, 0, ry, 0), place(box(0.13, 0.44, 0.025, 0, 0, 0.005, RCROSS), x, y, z, 0, ry, 0)];
    const bay = [];
    for (const sd of [1, -1]) for (const y of [1.0, 1.6]) bay.push(box(0.6, 0.05, 1.8, sd * 0.55, y, -1.55, 0x8a8f86), box(0.62, 0.02, 1.82, sd * 0.55, y + 0.04, -1.55, 0x5e6b5c),
      ...[-2.4, -0.7].map((z) => box(0.04, 0.6, 0.04, sd * 0.85, y - 0.25, z, STEEL)));
    bay.push(box(0.5, 0.9, 0.4, 0.6, 1.55, -0.75, 0xd8d8d0), box(0.12, 0.6, 0.12, -0.75, 1.6, -0.75, 0x3a6f4a), box(0.3, 0.03, 0.12, 0, 2.48, -1.5, INT.LAMP));
    return {
      scheme: { base: [0x55603f, 0x3e4530, 0x6a6a48], scale: 1.8 }, cabin: { ...h.cab.cabin, parts: bay, ownBay: true }, glass: h.glass,
      hull: [
        ...h.hull,
        box(2.2, 1.75, 1.95, 0, 1.75, -1.5, PAINT), box(2.24, 0.06, 2.0, 0, 2.65, -1.5, DARK), box(2.24, 0.06, 2.0, 0, 0.88, -1.5, DARK),
        ...cross(1.115, 1.95, -1.5, Math.PI / 2), ...cross(-1.115, 1.95, -1.5, -Math.PI / 2),
        ...[1, -1].map((sd) => box(0.92, 1.35, 0.04, sd * 0.5, 1.6, -2.48, PAINT)), box(0.02, 1.35, 0.05, 0, 1.6, -2.5, DARK), ...cross(0.5, 2.0, -2.5, Math.PI),
        ...[1, -1].map((sd) => box(0.05, 0.1, 0.16, sd * 0.1, 1.55, -2.52, STEEL)),
        place(box(0.62, 0.62, 0.02, 0, 0, 0, WHITE), 0, 2.69, -1.5, -Math.PI / 2, 0, 0), place(box(0.44, 0.13, 0.025, 0, 0, 0, RCROSS), 0, 2.70, -1.5, -Math.PI / 2, 0, 0), place(box(0.13, 0.44, 0.025, 0, 0, 0, RCROSS), 0, 2.70, -1.5, -Math.PI / 2, 0, 0),
        box(0.9, 0.05, 0.4, 0, 0.55, -2.62, STEEL), // step
        box(0.2, 0.1, 0.2, 0.8, 2.72, -0.6, 0xb0322c), box(0.2, 0.1, 0.2, -0.8, 2.72, -0.6, 0x2c50b0), ...mirror([box(0.04, 0.3, 0.6, 1.12, 1.35, -0.9, TEAM), box(0.1, 0.1, 0.05, 1.0, 2.5, -2.5, RED)]),
        ...mirror([box(0.03, 0.3, 0.5, 1.12, 2.2, -0.9, DARK)]), // vents
      ],
      wheel: truckTyre(def.wheelRadius, 0.34, { lugs: 14 }),
    };
  },

  // ------------------------------------------------------------------ roster part 2 (ground)

  /** PiM142 MORAS: PiM1087-family 6×6 with the armoured cab, a flat rear deck carrying the launcher turntable and
   * one six-round GMLRS pod in its frame (no reload crane: the crew swap pods from a supply truck). */
  pim142: (def) => {
    const cab = fmtvCab(def, 1.55, 3.3);
    return {
      scheme: SAND, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull,
        ...chassis(def, -3.5, 3.2, 1.15),
        ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.35 : 1.42, len: 1.3, w: 0.5, color: BLACK })),
        ...fuelTank(1.0, 1.05, 0.45, 1.0, 0.3), ...lockerBox(-0.98, 1.05, 0.45, 0.34, 0.44, 0.8),
        ...exhaust(-1.05, 1.35, 1.4, 3.35), ...airFilter(1.0, 1.35, 1.5, 3.1),
        box(2.4, 0.14, 4.75, 0, 1.47, -1.1, PAINT), box(2.44, 0.05, 4.8, 0, 1.54, -1.1, DARK), // launcher deck
        ...mirror([box(0.06, 0.3, 4.6, 1.2, 1.36, -1.1, PAINT), ...[-3.2, -1.1, 1.0].map((z) => box(0.08, 0.36, 0.08, 1.2, 1.36, z, DARK)),
          box(0.04, 0.25, 0.9, 1.23, 1.38, -0.4, TEAM), ...bin(1.0, 1.72, 0.85, 0.36, 0.3, 0.5)]),
        box(1.4, 0.5, 0.5, 0, 1.8, 1.2, PAINT), ...grilles(0, 2.06, 0.98, 1.42, 1.3), // equipment box behind the cab
        ...rearEnd(-3.52, 1.2, 1.22),
      ],
      mounts: {
        0: {
          yaw: [cyl(0.78, 0.82, 0.16, 18, 0, -0.1, 0, DARK), box(1.6, 0.2, 1.3, 0, 0.02, 0.35, PAINT),
            ...mirror([box(0.16, 0.5, 0.9, 0.72, 0.2, 0.15, PAINT), cyl(0.1, 0.1, 0.24, 10, 0.72, 0.35, 0.0, STEEL, 0, 0, Math.PI / 2)]),
            box(0.3, 0.3, 0.3, 0, 0.25, 0.9, DARK)],
          pitch: [
            box(1.16, 0.98, 4.15, 0, 0.49, 2.07, PAINT), box(1.2, 0.04, 4.2, 0, 1.0, 2.07, DARK), box(1.22, 0.1, 4.2, 0, -0.02, 2.07, DARK),
            ...mirror([...[0.5, 1.55, 2.6, 3.65].map((z) => box(0.05, 1.02, 0.08, 0.6, 0.49, z, DARK)), box(0.03, 0.3, 1.0, 0.6, 0.65, 1.4, TEAM)]),
            ...[0.33, 0, -0.33].flatMap((x) => [0.32, 0.66].flatMap((y) => [cyl(0.145, 0.145, 0.04, 6, x, y, 4.16, DARK, Math.PI / 2), cyl(0.1, 0.1, 0.05, 10, x, y, 4.17, 0x3a4048, Math.PI / 2)])),
          ],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.46),
    };
  },

  /** PiM109A7 Crusader: wide aluminium hull with the driver front left and the engine beside him, big slab turret
   * with side doors and stowage, long 155 mm gun with the muzzle brake and bore evacuator, commander's cupola with a
   * heavy MG, seven road wheels a side. */
  pim109a7: (def) => ({
    scheme: NATO3,
    hull: [
      side([[-3.25, 0.5], [-3.25, 1.62], [2.0, 1.66], [3.3, 1.32], [3.38, 0.88], [3.0, 0.5]], 2.6, PAINT),
      box(3.2, 0.08, 4.9, 0, 1.64, -0.75, PAINT),
      ...mirror([
        ...tracks({ x: 1.33, w: 0.42, zs: [-2.55, -1.7, -0.85, 0, 0.85, 1.7, 2.55], r: 0.33, zRear: -2.95, zFront: 2.95, top: 0.8, rollers: [-1.3, 0.4, 2.0], hullY: 0.9, front: true }),
        box(0.48, 0.06, 6.6, 1.36, 1.14, -0.05, PAINT), box(0.06, 0.28, 6.4, 1.58, 1.0, -0.05, RUBBER), // fender + skirt
        ...bin(1.32, 1.32, -2.4, 0.4, 0.3, 1.0), ...bin(1.32, 1.32, 1.6, 0.4, 0.3, 0.9),
        ...lamp(1.2, 1.32, 3.25), box(0.2, 0.1, 0.06, 1.3, 1.25, -3.27, RED),
        box(0.2, 0.2, 0.15, 0.75, 0.75, -3.3, STEEL),
      ]),
      ...grilles(-0.55, 1.68, 1.95, 2.9, 1.0), box(0.8, 0.1, 0.8, 0.75, 1.68, 2.45, PAINT), cyl(0.3, 0.3, 0.06, 10, 0.75, 1.75, 2.45, DARK), ...scope(0.75, 1.82, 2.85),
      box(1.4, 0.9, 0.06, 0, 1.0, -3.28, PAINT), box(0.06, 0.12, 0.2, 0.55, 1.1, -3.33, STEEL), // rear door
      ...[[0.6, 1.0], [-0.6, -1.0]].map(([x, s]) => box(0.12, 0.12, 0.6, x, 0.55, 3.3, STEEL, 0, 0, s * 0.1)), // tow hooks
      ...towCable(1.45, 1.4, -1.0, 1.0),
    ],
    mounts: {
      0: {
        yaw: [
          side([[-2.3, -0.62], [-2.3, 0.6], [1.15, 0.65], [1.72, 0.3], [1.72, -0.62]], 3.0, PAINT),
          ...[0.95, -0.2, -1.3].map((z) => box(3.02, 0.02, 0.04, 0, 0.665, z, DARK)), box(0.9, 0.06, 0.7, 0, 0.67, -1.7, PAINT), // roof seams, vent
          ...mirror([box(0.04, 0.8, 0.9, 1.51, 0.05, -0.6, DARK), box(0.05, 0.08, 0.2, 1.53, 0.1, -0.85, STEEL), // side door
            ...bin(1.4, 0.1, 0.65, 0.22, 0.5, 0.6), ...smokeBank(1.3, 0.35, 1.55, 4, 0.5, 1),
            box(0.04, 0.35, 0.9, 1.52, -0.25, 0.9, TEAM)]),
          box(3.0, 0.6, 0.6, 0, 0.0, -2.6, DARK), box(3.0, 0.06, 0.62, 0, 0.32, -2.6, STEEL), // bustle rack
          ...cupola(0.7, 0.72, -0.15, 0.36), box(0.6, 0.08, 0.6, -0.65, 0.7, -0.3, PAINT), ...scope(-0.65, 0.8, 0.1), ...scope(-0.35, 0.72, 0.9),
          cyl(0.012, 0.012, 2.0, 4, -1.2, 1.65, -2.0, DARK), cyl(0.012, 0.012, 1.8, 4, 1.2, 1.55, -2.0, DARK),
        ],
        pitch: [
          box(0.9, 0.62, 0.42, 0, 0, 0.0, PAINT), box(0.6, 0.4, 0.3, 0, -0.02, 0.32, DARK),
          ...mirror([tubeZ(0.07, 0.07, 0.2, 1.4, 0.28, -0.12, 8, STEEL)]), tubeZ(0.08, 0.08, 0.2, 1.4, 0, 0.26, 8, STEEL), // recoil cylinders
          ...gun(0.3, 5.7, 0.11, 0.1, { evac: 0.38, bands: [0.12, 0.7], mrs: false }),
          tubeZ(0.19, 0.19, 5.75, 6.05, 0, 0, 12, DARK), ...mirror([box(0.12, 0.2, 0.22, 0.2, 0, 5.9, DARK)]), // muzzle brake
        ],
      },
      1: hmg(1.1),
    },
  }),
};
