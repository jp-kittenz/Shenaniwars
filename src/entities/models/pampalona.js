import * as THREE from 'three';
import {
  PAINT, TEAM, DARK, STEEL, RUBBER, GLASS, LENS,
  box, cyl, tubeZ, tubeX, sphere, cone, side, top, front, mirror, place, wheelGeo,
} from './kit.js';
import { INT, fitCab, mirrors, truckTyre } from './cabs.js';
import {
  runningGear as chassis, mudguards, fuelTank, lockerBox, spareWheel, exhaust, airFilter, rearEnd, cargoBed, tilt, crates, axleZs, track, CRATE,
} from './trucks.js';
import { tracks, skirt, eraGrid, gun, smokeBank, cupola, scope, towCable, bin, hmg, grilles, lamp } from './armour.js';

/**
 * Pampalona roster, part 1 (ground forces), hand-built from the reference drawings and photos. Ground coordinates
 * (y = 0 on the ground at rest, +Z forward, +X to the vehicle's left); turret / launcher / gun parts relative to their
 * pivots in vehicle-defs.js. Families share builders: the PiM1A2 hull (MBT, SEPv3, PiM1150 engineer), the PiM1126
 * 8×8 hull (APC, recon car, SHORAA), the VAMP A4 8×8 truck (transport, AT and HMG supply trucks, the Hurricane
 * tractor), the PiM1087 6×6 cab (operations truck, MRT-53), the PiM202 4×4 (LTQRFV, Vengeance, PiM997A3) and the
 * PiM270 tracked launcher (both MLRS).
 */

// ------------------------------------------------------------------ paint

const NATO3 = { base: [0x4a5636, 0x5c4b35, 0x27292a], scale: 2.3 };
const DESERT = { base: [0xb39c72] };
const SAND = { base: [0xa99474] };
const OD = { base: [0x4c5839] };
const ACV_CAMO = { base: [0x74905a, 0xa48a62, 0x5c6158], scale: 1.7 };
const WOODLAND = { base: [0x4b5937, 0x5f4c35, 0x2a2b26, 0x66704a], scale: 2.6 };
const CRATE2 = 0x6e6a45, LAMP = 0xfff0c0, RED = 0x7a1f1a, CERAMIC = 0x5b6448;

// ------------------------------------------------------------------ shared fittings

/** CROWS-type remote weapon station with an M2: { yaw, pitch } (sensor box beside the gun). */
function crows(barrel = 1.35) {
  return {
    yaw: [cyl(0.32, 0.36, 0.14, 12, 0, -0.2, 0, DARK), box(0.2, 0.36, 0.3, 0, -0.04, -0.05, PAINT), box(0.14, 0.14, 0.32, 0.28, 0.02, 0.0, DARK)],
    pitch: [
      box(0.14, 0.17, 0.92, 0, 0, 0.18, DARK), box(0.2, 0.2, 0.3, -0.2, -0.04, 0.0, 0x4a5530), // receiver, ammo can
      box(0.22, 0.2, 0.3, 0.27, 0.06, 0.12, PAINT), box(0.16, 0.12, 0.03, 0.27, 0.06, 0.28, LENS), // day / thermal sight
      tubeZ(0.028, 0.024, 0.6, barrel, 0, 0.02, 8, STEEL), tubeZ(0.045, 0.045, barrel - 0.12, barrel + 0.02, 0, 0.02, 8, DARK),
    ],
  };
}

/** Pintle M240 with a small shield: { yaw, pitch }. */
function pintle(barrel = 0.9) {
  return {
    yaw: [box(0.1, 0.32, 0.1, 0, -0.16, 0, DARK), box(0.5, 0.34, 0.04, 0, 0.06, 0.25, PAINT)],
    pitch: [box(0.11, 0.13, 0.7, 0, 0, 0.12, DARK), box(0.14, 0.12, 0.18, -0.12, -0.05, 0.02, 0x4a5530), tubeZ(0.02, 0.018, 0.45, barrel, 0, 0.02, 6, STEEL)],
  };
}

/** Round radar face (MHR / APS sensor) on a bracket, facing along `yaw`. */
const radarDisc = (x, y, z, yaw, r = 0.26) => [place(cyl(r, r, 0.12, 14, 0, 0, 0, DARK, Math.PI / 2), x, y, z, 0, yaw, 0), place(cyl(r * 0.85, r * 0.85, 0.02, 14, 0, 0, 0.065, 0x5a6058, Math.PI / 2), x, y, z, 0, yaw, 0)];

/** Grid of bolted ceramic add-on panels along a hull side (x = outer face). */
function panelGrid(x, z0, z1, y0, y1, nz, ny, color = CERAMIC) {
  const p = [], dz = (z1 - z0) / nz, dy = (y1 - y0) / ny, s = Math.sign(x);
  for (let i = 0; i < nz; i++) for (let j = 0; j < ny; j++) {
    const zc = z0 + dz * (i + 0.5), yc = y0 + dy * (j + 0.5);
    p.push(box(0.07, dy - 0.04, dz - 0.04, x, yc, zc, color));
    for (const [a, b] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) p.push(box(0.02, 0.04, 0.04, x + s * 0.04, yc + a * dy, zc + b * dz, DARK));
  }
  return p;
}

/** Rear ramp of an armoured carrier, hinged at its bottom edge: an operable door (axis x). */
const ramp = (z, y, w, h, color = PAINT) => ({
  x: 0, y, z, axis: 'x', open: -1.45,
  geo: [box(w, h, 0.1, 0, h / 2, 0, color), box(w - 0.15, 0.04, 0.12, 0, h - 0.1, -0.01, DARK), box(0.7, 0.9, 0.04, 0.35, h * 0.5, -0.06, color),
    box(0.04, 0.9, 0.05, 0.7, h * 0.5, -0.07, DARK), box(0.12, 0.08, 0.05, 0.6, h * 0.5, -0.08, STEEL), box(0.5, 0.1, 0.04, -0.4, h * 0.75, -0.07, TEAM)],
});

// ------------------------------------------------------------------ PiM1A2 family (MBT, SEPv3, engineer)

/** PiM1A2 hull: long shallow glacis, flat deck, turbine grilles, seven road wheels, full-length armoured skirts. */
function abramsHull(o = {}) {
  return [
    side([[-3.85, 0.5], [-3.85, 1.15], [3.55, 1.15], [3.92, 0.78], [3.6, 0.5]], 2.3, PAINT),
    side([[-3.95, 1.08], [-3.95, 1.5], [-3.78, 1.58], [2.35, 1.58], [3.95, 1.16], [3.95, 1.08]], 3.62, PAINT),
    box(0.5, 0.18, 0.5, 0, 1.6, 2.95, PAINT), cyl(0.24, 0.26, 0.07, 12, 0, 1.68, 2.95, DARK), ...scope(0, 1.72, 3.22), ...scope(0.3, 1.66, 3.18, 0.3), ...scope(-0.3, 1.66, 3.18, -0.3),
    ...grilles(0, 1.6, -3.75, -2.0, 2.2), box(2.6, 0.75, 0.08, 0, 1.18, -3.96, DARK), ...[0, 1, 2, 3, 4].map((k) => box(2.5, 0.04, 0.05, 0, 0.9 + k * 0.13, -3.99, STEEL)), // rear exhaust grille
    ...mirror([
      ...tracks({ x: 1.5, w: 0.64, zs: [-2.85, -1.9, -0.95, 0, 0.95, 1.9, 2.85], r: 0.32, zRear: -3.55, zFront: 3.5, top: 0.78, rollers: [-2.35, -0.5, 1.4], hullY: 0.9 }),
      ...skirt(1.86, -3.65, 3.85, 0.62, 1.14, o.era ? { era: o.era } : {}),
      ...[1.4, 2.4, 3.4].map((z) => box(0.1, 0.5, 0.9, 1.9, 0.88, z, PAINT)), // thick front skirt panels
      ...lamp(1.3, 1.3, 3.88), box(0.12, 0.08, 0.04, 1.55, 1.4, 3.85, INT.AMBER),
      box(0.04, 0.22, 0.9, 1.92, 0.9, -1.4, TEAM),
      ...bin(1.4, 1.72, -1.1, 0.55, 0.28, 1.2), ...towCable(1.62, 1.62, -0.2, 1.4),
      box(0.25, 0.12, 0.22, 1.55, 1.55, -3.92, RED), box(0.2, 0.2, 0.18, 0.9, 0.62, 3.95, DARK), // tail light, tow eye
    ]),
    ...(o.apu ? [box(1.0, 0.45, 0.6, -0.9, 1.75, -3.6, PAINT), ...grilles(-0.9, 1.98, -3.85, -3.35, 0.9)] : []),
  ];
}

/** PiM1A2 turret (yaw parts about its pivot): flat angular turret, wide wedge cheeks, long bustle rack. */
function abramsTurret(sep) {
  const T = [
    top([[0.5, 2.05], [1.12, 1.72], [1.3, 0.6], [1.3, -1.05], [1.18, -2.6], [-1.18, -2.6], [-1.3, -1.05], [-1.3, 0.6], [-1.12, 1.72], [-0.5, 2.05]], -0.4, 0.78, PAINT, 0.95),
    // bustle rack with stowage
    box(2.5, 0.05, 0.75, 0, -0.05, -3.0, DARK), ...mirror([box(0.05, 0.45, 0.75, 1.24, 0.17, -3.0, DARK)]), box(2.5, 0.45, 0.05, 0, 0.17, -3.36, DARK),
    box(2.1, 0.36, 0.6, 0, 0.13, -3.0, 0x4c4f3a), box(0.9, 0.3, 0.5, 0.5, 0.45, -2.95, 0x575a42),
    // gunner's primary sight doghouse (right front), loader's hatch (left), commander's cupola (right rear)
    box(0.5, 0.36, 0.7, -0.62, 0.52, 1.25, PAINT), box(0.36, 0.22, 0.04, -0.62, 0.52, 1.61, LENS),
    cyl(0.32, 0.32, 0.06, 12, 0.55, 0.41, -0.35, DARK), ...cupola(-0.55, 0.42, -0.35, 0.36),
    ...mirror([...smokeBank(1.2, 0.18, 1.25, 6, 0.5), box(0.04, 0.22, 1.0, 1.31, 0.05, -0.6, TEAM), box(0.06, 0.06, 1.8, 1.27, 0.33, -0.7, DARK)]),
    box(0.1, 0.62, 0.1, -0.35, 0.68, -2.35, DARK), box(0.22, 0.1, 0.22, -0.35, 1.0, -2.35, DARK), // wind sensor mast
    cyl(0.012, 0.012, 2.2, 4, 1.05, 1.45, -2.4, DARK), cyl(0.012, 0.012, 2.0, 4, -1.05, 1.35, -2.4, DARK),
  ];
  if (!sep) T.push(cyl(0.24, 0.26, 0.4, 10, 0.55, 0.58, 0.55, PAINT), box(0.3, 0.2, 0.3, 0.55, 0.86, 0.55, PAINT), box(0.22, 0.12, 0.03, 0.55, 0.86, 0.71, LENS)); // CITV
  else T.push(
    box(0.42, 0.5, 0.5, 0.55, 0.62, 0.6, PAINT), box(0.3, 0.2, 0.03, 0.55, 0.7, 0.86, LENS), // CITV, taller on the SEPv3
    box(0.7, 0.22, 0.55, -0.15, 0.48, 1.55, PAINT), // ammunition data link housing
    ...mirror([box(0.3, 0.5, 0.75, 1.42, 0.1, -0.6, PAINT), ...radarDisc(1.55, 0.2, 0.2, Math.PI / 2 - 0.5, 0.18)]), // APS boxes and sensors on the cheeks
  );
  return T;
}

const abramsGun = (len = 5.1) => [box(0.85, 0.58, 0.42, 0, 0, 0.0, PAINT), box(0.6, 0.36, 0.1, 0, 0.02, 0.24, DARK), ...gun(0.2, len, 0.088, 0.075, { evac: 0.42, bands: [0.12, 0.3, 0.55, 0.78] })];

// ------------------------------------------------------------------ PiM1126 family (8×8)

/** PiM1126 8×8 hull: sloped nose, slab sides under bolted ceramic panels, roof hatches, rear ramp. */
function strykerHull(def, o = {}) {
  const p = [
    side([[-3.5, 0.82], [-3.5, 2.25], [1.95, 2.25], [3.45, 1.62], [3.45, 1.3], [3.05, 0.82]], 2.55, PAINT),
    box(2.3, 0.06, 0.6, 0, 1.0, 3.25, PAINT, -0.9), // lower nose plate
    box(0.6, 0.1, 0.6, 0.6, 2.28, 2.35, PAINT), cyl(0.24, 0.24, 0.06, 10, 0.6, 2.33, 2.35, DARK), ...scope(0.6, 2.38, 2.62), ...scope(0.35, 2.3, 2.6, 0.4),
    box(0.6, 0.1, 0.6, -0.55, 2.28, 1.75, PAINT), cyl(0.24, 0.24, 0.06, 10, -0.55, 2.33, 1.75, DARK),
    box(1.6, 0.08, 1.2, 0, 2.28, -2.6, PAINT), box(0.06, 0.08, 1.2, 0, 2.33, -2.6, DARK), // troop hatches
    ...grilles(-0.65, 2.29, 0.3, 1.2, 0.8),
    box(2.0, 1.35, 0.04, 0, 1.5, -3.5, DARK), // ramp opening
    ...mirror([
      ...panelGrid(1.31, -3.3, 1.8, 1.2, 2.18, 6, 2),
      ...[2.35, 1.12, -0.88, -2.1].map((z) => box(0.34, 0.08, 1.3, 1.18, 1.28, z, DARK)), // wheel arches
      ...lamp(1.0, 1.75, 3.0), box(0.12, 0.08, 0.04, 1.15, 1.95, 2.0, INT.AMBER),
      box(0.04, 0.3, 0.9, 1.36, 1.0, -1.6, TEAM),
      box(0.04, 0.6, 0.06, 1.0, 2.55, -3.3, DARK), cyl(0.012, 0.012, 2.2, 4, 1.0, 3.6, -3.3, DARK), // aerials
      box(0.1, 0.16, 0.08, 1.15, 1.2, -3.52, RED),
      ...mirrors(1.3, 2.0, 2.3, 0.18).slice(0, 3),
    ]),
  ];
  if (o.mhr) p.push(...mirror([...radarDisc(1.15, 2.45, 2.95, 0.6), ...radarDisc(1.15, 2.45, -3.2, Math.PI - 0.6)]));
  return p;
}

// ------------------------------------------------------------------ VAMP A4 family (8×8 truck)

/**
 * VAMP A4 cab: forward cab with a two-piece screen, tall flat grille box in front under it, brush guard with square
 * lamps, engine compartment behind the cab (air intake stack on the right, exhaust on the left) carrying the spare.
 */
function vampCab(def, zB, zF, o = {}) {
  const yF = Math.min(...def.seats.filter((s) => s.pos[2] > zB).map((s) => s.pos[1] + def.ride)) - 0.47;
  const c = { zB, zF, yB: yF - 0.3, yF, yBelt: yF + 0.78, yRoof: yF + 1.38, w: 2.44, rake: 0.12, split: true, door: o.door ?? [zB + 0.12, zF - 0.5], quarter: false, rearWin: true, pillar: 0.1, frontWall: 0.14 };
  const cab = fitCab(def, c, { tilt: 0.8, skip: o.skip });
  const hw = c.w / 2, gy = c.yB - 0.05;
  cab.hull.push(
    // grille box under the screen, slatted, with the hood line
    box(2.3, c.yBelt - gy, 0.5, 0, (gy + c.yBelt) / 2, zF + 0.25, PAINT), box(1.5, 0.65, 0.04, 0, gy + 0.45, zF + 0.51, DARK),
    ...[0, 1, 2, 3, 4, 5].map((i) => box(1.42, 0.04, 0.05, 0, gy + 0.18 + i * 0.1, zF + 0.53, STEEL)),
    box(2.4, 0.3, 0.42, 0, gy - 0.18, zF + 0.32, DARK), box(0.9, 0.22, 0.3, 0, gy - 0.18, zF + 0.6, STEEL), // bumper + winch
    ...mirror([
      box(0.32, 0.22, 0.06, hw - 0.3, gy + 0.2, zF + 0.53, DARK), box(0.24, 0.16, 0.02, hw - 0.3, gy + 0.2, zF + 0.565, INT.LAMP), box(0.1, 0.08, 0.03, hw - 0.08, gy + 0.2, zF + 0.56, INT.AMBER),
      box(0.06, 0.95, 0.06, hw - 0.1, gy + 0.4, zF + 0.62, STEEL), box(0.06, 0.06, 0.4, hw - 0.1, gy + 0.85, zF + 0.42, STEEL), // brush guard
      box(0.3, 0.05, 0.42, hw - 0.12, c.yB - 0.32, zB + 0.6, STEEL), box(0.3, 0.05, 0.42, hw - 0.12, c.yB + 0.02, zB + 0.6, STEEL), // steps
      box(0.12, 0.06, 0.06, hw - 0.25, c.yRoof + 0.08, zF - 0.2, INT.AMBER),
    ]),
    ...mirrors(hw, c.yBelt + 0.3, zF - 0.1, 0.3),
  );
  return { c, ...cab };
}

/** Engine compartment behind the cab, spare wheel on top, intake stack and exhaust. */
function vampEngine(def, z0, z1, y0, y1) {
  const r = def.wheelRadius;
  return [
    box(2.3, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, (z0 + z1) / 2, PAINT), ...mirror([...[0, 1, 2, 3].map((i) => box(0.04, 0.04, (z1 - z0) * 0.7, 1.16, y0 + 0.4 + i * 0.12, (z0 + z1) / 2, DARK))]),
    cyl(r, r, 0.42, 16, 0, y1 + 0.22, (z0 + z1) / 2, RUBBER), cyl(r * 0.6, r * 0.6, 0.44, 12, 0, y1 + 0.22, (z0 + z1) / 2, PAINT), // spare wheel lying flat
    ...airFilter(-1.0, z0 + 0.3, y0, y1 + 0.55), ...exhaust(1.0, z0 + 0.25, y0 + 0.2, y1 + 0.45),
  ];
}

/** Truck chassis, mudguards, fuel tank and rear end shared by the VAMP A4 trucks. */
function vampChassis(def, zBack, zFront, yRail) {
  const hw = 1.22;
  return [
    ...chassis(def, zBack, zFront, yRail),
    ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.4 : 1.48, len: 1.38, w: 0.5 })),
    ...fuelTank(0.98, 1.05, 0.95, 1.2, 0.32), ...lockerBox(-0.95, 1.05, 0.95, 0.36, 0.44, 0.8),
    ...rearEnd(zBack - 0.02, 1.2, hw),
  ];
}

/** Cargo-bed bows (hoops) without the canvas. */
function bows(z0, z1, yb, yt, w) {
  const p = [];
  for (let z = z0 + 0.3; z < z1 - 0.1; z += (z1 - z0 - 0.4) / 3) {
    for (const s of [-1, 1]) p.push(box(0.06, yt - yb, 0.06, s * (w / 2 - 0.05), (yb + yt) / 2, z, PAINT));
    p.push(box(w - 0.1, 0.06, 0.06, 0, yt, z, PAINT), ...[-1, 1].map((s) => box(0.06, 0.18, 0.06, s * (w / 2 - 0.12), yt - 0.08, z, PAINT, 0, 0, s * 0.8)));
  }
  for (const s of [-1, 1]) p.push(box(0.04, 0.04, z1 - z0 - 0.3, s * (w / 2 - 0.05), yt - 0.35, (z0 + z1) / 2, PAINT));
  return p;
}

// ------------------------------------------------------------------ PiM1087 family (6×6 cab-over)

/** PiM1087 cab: square cab-over, flat front with a horizontal grille panel and lamps set in the bumper. */
function fmtvCab(def, zB, zF, o = {}) {
  const yF = Math.min(...def.seats.filter((s) => s.pos[2] > zB).map((s) => s.pos[1] + def.ride)) - 0.47;
  const c = { zB, zF, yB: yF - 0.35, yF, yBelt: yF + 0.72, yRoof: yF + 1.35, w: 2.44, rake: 0.08, split: false, door: o.door ?? [zB + 0.25, zF - 0.35], quarter: false, rearWin: true, pillar: 0.1, frontWall: 0.14 };
  const cab = fitCab(def, c, { tilt: 0.85 });
  const hw = c.w / 2;
  cab.hull.push(
    box(1.6, 0.42, 0.04, 0, c.yB + 0.3, zF + 0.01, DARK), ...[0, 1, 2, 3].map((i) => box(1.5, 0.04, 0.04, 0, c.yB + 0.14 + i * 0.1, zF + 0.03, STEEL)),
    box(2.5, 0.36, 0.3, 0, c.yB - 0.25, zF + 0.12, DARK),
    ...mirror([box(0.36, 0.2, 0.04, hw - 0.36, c.yB - 0.24, zF + 0.28, DARK), cyl(0.08, 0.08, 0.02, 12, hw - 0.28, c.yB - 0.24, zF + 0.3, INT.LAMP, Math.PI / 2),
      cyl(0.08, 0.08, 0.02, 12, hw - 0.46, c.yB - 0.24, zF + 0.3, INT.LAMP, Math.PI / 2), box(0.1, 0.06, 0.03, hw - 0.1, c.yB + 0.1, zF + 0.02, INT.AMBER),
      box(0.32, 0.05, 0.4, hw - 0.12, c.yB - 0.4, zB + 0.75, STEEL), box(0.32, 0.05, 0.4, hw - 0.12, c.yB - 0.05, zB + 0.75, STEEL),
      box(0.4, 0.3, 1.4, hw - 0.15, c.yB - 0.25, zF - 0.6, PAINT)]), // wings over the front wheels
    box(w2(c), 0.06, 0.3, 0, c.yRoof + 0.06, zF - 0.1, PAINT, -0.15), // visor
    ...mirrors(hw, c.yBelt + 0.3, zF - 0.1, 0.28),
  );
  return { c, ...cab };
}
const w2 = (c) => c.w - 0.2;

// ------------------------------------------------------------------ PiM202 family (4×4)

/**
 * PiM202 4×4 body: wide low hood with a slatted grille between round lamps, flared wings over big tyres, armoured
 * cab with small thick windows. `rearCab`: a four-door crew cab; otherwise a two-door cab with a rear deck.
 */
function hmmwv(def, o = {}) {
  const four = o.fourDoor !== false;
  const c = { zB: four ? -1.32 : -0.55, zF: 0.95, yB: 0.58, yF: 0.68, yBelt: 1.32, yRoof: 1.86, w: 2.12, rake: 0.18, split: true, door: four ? [-0.1, 0.85] : [-0.42, 0.85],
    quarter: false, rearWin: !four, pillar: 0.12, frontWall: 0.12, armoured: true };
  const cab = fitCab(def, c, { tilt: 0.55, wheelUp: 0.45, wheelFwd: 0.42, wheelR: 0.2, only: o.only, skip: o.skip });
  const hw = 1.09;
  const p = [
    ...cab.hull,
    // hood: wide, low, gently sloping; louvred centre; grille slats between the lamps
    side([[0.9, 0.6], [0.9, 1.3], [2.3, 1.18], [2.45, 1.05], [2.45, 0.6]], 2.12, PAINT),
    box(0.9, 0.03, 0.6, 0, 1.27, 1.6, DARK, 0.08), ...[0, 1, 2, 3].map((i) => box(0.8, 0.02, 0.04, 0, 1.29, 1.4 + i * 0.13, STEEL, 0.08)),
    box(1.2, 0.36, 0.04, 0, 0.86, 2.46, DARK), ...Array.from({ length: 9 }, (_, i) => box(0.05, 0.32, 0.04, -0.48 + i * 0.12, 0.86, 2.48, STEEL)),
    box(2.1, 0.16, 0.18, 0, 0.55, 2.48, DARK),
    ...mirror([
      cyl(0.09, 0.09, 0.04, 12, 0.78, 0.88, 2.46, INT.LAMP, Math.PI / 2), cyl(0.11, 0.11, 0.03, 12, 0.78, 0.88, 2.45, DARK, Math.PI / 2),
      box(0.08, 0.06, 0.03, 0.95, 1.05, 2.45, INT.AMBER),
      side([[0.95, 0.75], [1.05, 1.18], [2.3, 1.15], [2.45, 0.9]], 0.3, PAINT, 0.98), side([[-2.45, 0.75], [-2.35, 1.12], [-1.1, 1.12], [-0.95, 0.75]], 0.3, PAINT, 0.98), // wing flares
      box(0.04, 0.3, 0.5, hw + 0.02, 1.0, -1.65, TEAM),
      ...mirrors(1.06, 1.55, 0.85, 0.16).slice(0, 4),
      box(0.1, 0.12, 0.05, hw - 0.12, 0.95, -2.46, RED),
    ]),
    box(1.1, 0.12, 4.4, 0, 0.5, 0, DARK), // frame
  ];
  if (four) p.push(
    // rear doors (fixed panels with their small windows) and the turtle-back deck
    ...mirror([box(0.06, 0.66, 1.05, hw, 1.0, -0.72, PAINT), box(0.02, 0.38, 0.5, hw + 0.01, 1.58, -0.72, GLASS), box(0.03, 0.04, 0.12, hw + 0.03, 1.15, -0.4, INT.CHROME)]),
    side([[-2.45, 0.6], [-2.45, 1.32], [-1.32, 1.32], [-1.32, 0.6]], 2.12, PAINT),
    box(1.9, 0.05, 1.05, 0, 1.36, -1.88, DARK),
  );
  return { c, cab, hull: p };
}

// ------------------------------------------------------------------ PiM270 family (tracked launcher)

function m270Chassis(armouredCab) {
  const glassC = armouredCab ? GLASS : 0x3b4850;
  const p = [
    side([[-3.5, 0.5], [-3.5, 1.25], [3.3, 1.25], [3.5, 0.92], [3.3, 0.5]], 2.4, PAINT),
    box(2.95, 0.12, 5.2, 0, 1.3, -0.9, PAINT), // deck
    // armoured cab at the front
    side([[1.72, 1.2], [1.72, 2.6], [2.95, 2.6], [3.42, 2.0], [3.5, 1.2]], 2.95, PAINT),
    ...[-0.85, 0, 0.85].map((x) => place(box(0.72, 0.42, 0.03, 0, 0, 0, glassC), x, 2.3, 3.2, -0.88, 0, 0)), // three front windows
    ...mirror([box(0.03, 0.4, 0.6, 1.48, 2.2, 2.4, glassC)]),
    ...mirror([
      ...tracks({ x: 1.25, w: 0.53, zs: [-2.45, -1.5, -0.55, 0.4, 1.35, 2.3], r: 0.33, zRear: -3.0, zFront: 2.85, top: 0.78, rollers: [-2.0, -0.1, 1.7], hullY: 0.9, front: true }),
      box(0.06, 0.12, 6.6, 1.52, 0.92, -0.2, PAINT), // track guard
      ...lamp(1.15, 1.32, 3.45), box(0.04, 0.3, 0.8, 1.49, 1.95, 2.3, TEAM),
      ...bin(1.32, 1.5, -0.4, 0.3, 0.3, 1.6), ...bin(1.32, 1.5, -2.3, 0.3, 0.3, 1.4),
      box(0.18, 0.14, 0.06, 1.0, 1.0, -3.52, RED),
      cyl(0.012, 0.012, 2.2, 4, 1.25, 3.7, 1.9, DARK),
    ]),
    box(2.4, 0.5, 0.06, 0, 0.95, -3.5, DARK), // rear plate
  ];
  if (!armouredCab) for (const x of [-0.85, 0, 0.85]) for (let k = 0; k < 4; k++) p.push(place(box(0.74, 0.03, 0.05, 0, 0, 0, DARK), x, 2.15 + k * 0.1, 3.3 - k * 0.06, -0.88 + 0.5, 0, 0)); // louvred shutters
  else p.push(box(2.6, 0.08, 0.4, 0, 2.62, 3.05, PAINT, -0.1), ...mirror([box(0.08, 0.5, 0.06, 1.3, 2.32, 3.22, PAINT, -0.88)]));
  return p;
}

/** Launcher-loader module: { yaw, pitch } (two six-round pods, pivot at the rear of the deck). */
function llm() {
  return {
    yaw: [box(2.6, 0.22, 1.2, 0, -0.08, 0.5, DARK), ...mirror([box(0.2, 0.5, 0.9, 1.15, 0.12, 0.3, PAINT)]), cyl(0.5, 0.55, 0.18, 14, 0, -0.12, 0.5, STEEL)],
    pitch: [
      ...mirror([box(1.28, 1.22, 4.55, 0.66, 0.6, 2.3, PAINT), ...[0.9, 2.3, 3.7].map((z) => box(1.3, 0.04, 0.06, 0.66, 1.22, z, DARK)), box(0.03, 1.0, 4.4, 1.31, 0.6, 2.3, DARK)]),
      box(2.62, 0.08, 4.6, 0, -0.02, 2.3, DARK),
      ...[0.95, 0.65, 0.35, -0.35, -0.65, -0.95].flatMap((x) => [0.42, 0.78].flatMap((y) => [tubeZ(0.12, 0.12, 4.56, 4.6, x, y, 10, DARK), tubeZ(0.08, 0.08, 4.58, 4.61, x, y, 8, 0x3a4048)])),
      box(0.8, 0.2, 0.04, 0.66, 1.0, 4.59, TEAM),
    ],
  };
}

// ------------------------------------------------------------------ models

export const PAMPALONA_MODELS = {
  /** PiM1A2 MBT: long low hull and flat angular turret with the bustle rack, CITV, commander's M2. */
  pim1a2: () => ({
    scheme: NATO3,
    hull: abramsHull(),
    mounts: { 0: { yaw: abramsTurret(false), pitch: abramsGun() }, 2: hmg(1.15) },
  }),

  /** PiM1A2 SEPv3 heavy tank: desert tan, ammunition-data-link housing, APS on the cheeks, armoured side skirts
   * with reactive tiles, auxiliary power unit on the rear deck, remote M2. */
  pim1a2sep3: () => ({
    scheme: DESERT,
    hull: abramsHull({ era: [-0.4, 2.6], apu: true }),
    mounts: { 0: { yaw: abramsTurret(true), pitch: abramsGun() }, 2: crows(1.15) },
  }),

  /** PiM2A4E1 Stanley IFV: tall slab hull under reactive tiles, two-man turret (25 mm, TOW box on its left), APS
   * launchers, rear ramp. */
  pim2a4: () => ({
    scheme: SAND,
    doors: [ramp(-3.32, 0.52, 1.85, 1.4)],
    hull: [
      side([[-3.3, 0.5], [-3.3, 1.98], [1.95, 1.98], [3.25, 1.4], [3.25, 1.18], [2.85, 0.5]], 2.95, PAINT),
      ...eraGrid(6, 2, 2.6, 1.2, 0, 1.7, 2.62, 0.42, 0.1),
      box(0.55, 0.1, 0.55, 0.65, 2.0, 2.1, PAINT), cyl(0.22, 0.22, 0.05, 10, 0.65, 2.05, 2.1, DARK), ...scope(0.65, 2.1, 2.35), ...scope(0.95, 2.04, 2.3, 0.4),
      ...grilles(0.85, 2.0, 0.9, 1.75, 0.8),
      box(1.3, 0.08, 1.0, 0, 2.0, -2.4, PAINT), cyl(0.3, 0.3, 0.05, 10, 0, 2.05, -2.4, DARK), // cargo hatch
      box(1.9, 1.38, 0.03, 0, 1.21, -3.305, DARK),
      ...mirror([
        ...tracks({ x: 1.3, w: 0.53, zs: [-2.45, -1.55, -0.65, 0.25, 1.15, 2.05], r: 0.33, zRear: -2.95, zFront: 2.7, top: 0.78, rollers: [-2.0, -0.3, 1.4], hullY: 0.9, front: true }),
        ...skirt(1.62, -3.2, 2.9, 0.62, 1.1),
        ...panelGrid(1.52, -3.1, 1.9, 1.15, 1.95, 8, 2, PAINT), // reactive tiles
        ...lamp(1.1, 1.35, 3.18), box(0.04, 0.25, 0.8, 1.6, 0.85, -1.5, TEAM),
        box(0.12, 0.08, 0.05, 1.3, 1.05, -3.32, RED), ...towCable(1.42, 2.0, -1.4, 0.2),
      ]),
    ],
    mounts: {
      0: {
        yaw: [
          top([[0.9, 0.95], [1.0, -0.2], [0.95, -1.15], [-0.95, -1.15], [-1.0, -0.2], [-0.9, 0.95], [-0.35, 1.2], [0.35, 1.2]], -0.37, 0.62, PAINT, 0.9),
          box(0.36, 0.5, 1.35, 1.17, 0.18, -0.5, PAINT), box(0.32, 0.46, 0.03, 1.17, 0.18, 0.18, DARK), // TOW launcher box (left)
          ...[0.12, -0.12].map((y) => cyl(0.1, 0.1, 0.02, 10, 1.17, 0.18 + y, 0.2, 0x3a4048, Math.PI / 2)),
          box(0.36, 0.3, 0.4, -0.55, 0.36, 0.7, PAINT), box(0.26, 0.16, 0.03, -0.55, 0.37, 0.91, LENS), // gunner's sight
          box(0.34, 0.42, 0.34, 0.45, 0.46, -0.6, PAINT), box(0.24, 0.16, 0.03, 0.45, 0.5, -0.42, LENS), // commander's independent viewer
          ...mirror([...smokeBank(0.85, 0.15, 0.85, 4, 0.5), box(0.26, 0.3, 0.3, 0.95, 0.12, -0.95, DARK)]), // smoke, APS launchers
          cyl(0.012, 0.012, 2.2, 4, -0.75, 1.4, -1.0, DARK),
        ],
        pitch: [box(0.5, 0.36, 0.42, 0, 0, 0.0, PAINT), tubeZ(0.065, 0.065, 0.2, 0.75, 0, 0, 10, PAINT), tubeZ(0.035, 0.03, 0.7, 2.65, 0, 0, 8, STEEL),
          tubeZ(0.05, 0.05, 2.5, 2.66, 0, 0, 8, DARK), tubeZ(0.02, 0.02, 0.2, 0.6, 0.28, -0.02, 6, DARK)],
      },
    },
  }),

  /** AICV-30: 8×8 boat hull with a sharp bow, sloping roof edges, low remote turret with the 30 mm and a sensor
   * ball on its mast, water-jet outlets, rear ramp. */
  aicv30: (def) => ({
    scheme: ACV_CAMO,
    doors: [ramp(-4.42, 0.9, 1.8, 1.35)],
    hull: [
      side([[-4.4, 0.8], [-4.4, 1.92], [2.9, 1.92], [4.45, 1.38], [4.45, 1.18], [3.6, 0.78]], 3.05, PAINT),
      front([[-1.52, 1.9], [1.52, 1.9], [1.25, 2.36], [-1.25, 2.36]], -4.4, 2.95, PAINT),
      side([[2.9, 1.9], [2.9, 2.36], [3.35, 2.36], [4.45, 1.38], [4.3, 1.38]], 2.5, PAINT), // bow glacis
      box(2.7, 0.08, 0.75, 0, 1.3, 4.25, PAINT, -0.7), // trim vane
      box(0.55, 0.1, 0.55, 0.6, 2.38, 2.95, PAINT), cyl(0.22, 0.22, 0.05, 10, 0.6, 2.43, 2.95, DARK), ...scope(0.6, 2.47, 3.2),
      cyl(0.35, 0.35, 0.06, 12, -0.6, 2.4, 1.6, DARK), cyl(0.15, 0.17, 0.4, 10, -0.6, 2.6, 2.5, DARK), // commander's hatch, intake
      box(1.4, 0.08, 1.2, 0, 2.38, -2.9, PAINT), // troop hatch
      box(1.85, 1.3, 0.03, 0, 1.55, -4.405, DARK),
      ...mirror([
        box(0.04, 0.55, 0.9, 1.53, 1.6, 2.2, DARK), ...[0, 1, 2, 3, 4].map((i) => box(0.05, 0.03, 0.85, 1.55, 1.38 + i * 0.1, 2.2, STEEL)), // engine grille
        ...[2.75, 1.25, -1.1, -2.6].map((z) => box(0.35, 0.08, 1.45, 1.38, 1.4, z, DARK)),
        ...[-3.5, -2.0, -0.5, 1.0].map((z) => box(0.06, 0.32, 0.5, 1.54, 1.65, z, 0x6a7058)), // stowage plates
        box(0.36, 0.36, 0.06, 0.65, 1.1, -4.42, DARK), // water-jet outlet
        ...lamp(1.1, 1.55, 3.85), box(0.04, 0.3, 0.8, 1.54, 1.15, -2.0, TEAM),
        box(0.04, 0.5, 0.06, 1.2, 2.6, -4.0, DARK), cyl(0.012, 0.012, 2.2, 4, 1.2, 3.7, -4.0, DARK),
        box(0.12, 0.1, 0.06, 1.3, 1.2, -4.43, RED),
      ]),
    ],
    mounts: {
      0: {
        yaw: [
          box(1.55, 0.5, 1.7, 0, 0.0, -0.1, PAINT), box(1.3, 0.12, 1.4, 0, 0.3, -0.15, PAINT),
          box(0.36, 0.3, 0.3, -0.62, 0.38, 0.55, PAINT), box(0.26, 0.16, 0.03, -0.62, 0.38, 0.71, LENS),
          cyl(0.05, 0.05, 0.45, 6, 0.5, 0.6, -0.4, DARK), sphere(0.16, 0.5, 0.9, -0.4, PAINT), box(0.14, 0.1, 0.03, 0.5, 0.9, -0.25, LENS), // sensor ball mast
          ...mirror([...smokeBank(0.8, 0.05, 0.7, 4, 0.5)]),
        ],
        pitch: [box(0.42, 0.3, 0.45, 0, 0, 0.05, PAINT), tubeZ(0.045, 0.04, 0.3, 2.7, 0, 0, 8, STEEL), tubeZ(0.07, 0.07, 0.25, 0.7, 0, 0, 8, PAINT),
          tubeZ(0.06, 0.06, 2.55, 2.71, 0, 0, 8, DARK), box(0.1, 0.1, 0.25, -0.25, 0, 0.3, DARK)],
      },
    },
    wheel: wheelGeo(def.wheelRadius, 0.45, 16, RUBBER, PAINT, 0.55),
  }),

  /** PiM1126 APC: 8×8 hull under bolted ceramic panels, remote M2 on the roof, rear ramp. */
  pim1126: (def) => ({
    scheme: OD,
    doors: [ramp(-3.52, 0.82, 1.95, 1.35)],
    hull: strykerHull(def),
    mounts: { 0: crows(1.4) },
    wheel: wheelGeo(def.wheelRadius, 0.42, 16, RUBBER, PAINT, 0.55),
  }),

  /** PiM1127 recon car: the PiM1126 with a mast-mounted sensor head, extra aerials and a pintle M240 at the rear. */
  pim1127: (def) => ({
    scheme: OD,
    doors: [ramp(-3.52, 0.82, 1.95, 1.35)],
    hull: [
      ...strykerHull(def),
      box(0.3, 0.3, 0.3, -0.7, 2.4, -1.0, DARK), box(0.12, 1.6, 0.12, -0.7, 3.2, -1.0, STEEL), box(0.5, 0.36, 0.4, -0.7, 4.1, -1.0, PAINT),
      box(0.36, 0.2, 0.03, -0.7, 4.12, -0.79, LENS), box(0.14, 0.14, 0.03, -0.55, 4.0, -0.79, LENS), // mast sensor head
      ...[-0.3, 0.3].map((x) => cyl(0.012, 0.012, 2.6, 4, x, 3.6, -3.2, DARK)),
      cyl(0.35, 0.35, 0.06, 12, 0.45, 2.3, -2.2, DARK),
    ],
    mounts: { 0: crows(1.4), 1: pintle(0.9) },
    wheel: wheelGeo(def.wheelRadius, 0.42, 16, RUBBER, PAINT, 0.55),
  }),

  /** PiM1301: open light infantry vehicle: steel tub, sloping nose, tubular roll cage, rear frame with lightening
   * holes, big off-road tyres. */
  pim1301: (def) => {
    const T = 0x4a4a3c;
    /** Tube of the roll cage from (x0, y0, z0) to (x1, y1, z1). */
    const bar = (x0, y0, z0, x1, y1, z1, r = 0.035) => {
      const d = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0), L = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      return cyl(r, r, L, 6, 0, 0, 0, PAINT).applyQuaternion(q).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    };
    return {
      scheme: DESERT,
      hull: [
        side([[-2.6, 0.55], [-2.6, 0.98], [1.5, 0.98], [2.55, 0.85], [2.65, 0.6], [2.4, 0.5]], 1.85, PAINT),
        side([[1.45, 0.98], [1.45, 1.22], [2.4, 1.0], [2.55, 0.86]], 1.7, PAINT), // nose cowl
        box(1.6, 0.04, 0.04, 0, 1.0, -2.62, DARK),
        ...mirror([
          box(0.06, 0.12, 0.08, 0.7, 0.75, 2.62, INT.LAMP), box(0.08, 0.06, 0.04, 0.82, 0.92, 2.5, INT.AMBER),
          ...[-1.9, -1.3, -0.7, 0.0, 0.6].map((z) => cyl(0.07, 0.07, 0.03, 10, 0.93, 0.72, z, DARK, 0, 0, Math.PI / 2)), // sill holes
          // roll cage: A pillar, B pillar, roof rail, rear hoop
          bar(0.85, 1.0, 1.5, 0.82, 1.92, 1.05), bar(0.82, 1.0, 0.3, 0.82, 1.92, 0.3), bar(0.82, 1.92, 1.05, 0.82, 1.92, -1.95),
          bar(0.86, 0.98, -1.95, 0.84, 1.95, -1.95), bar(0.86, 0.98, -2.55, 0.84, 1.9, -1.95), bar(0.84, 1.45, -1.95, 0.85, 1.4, -0.85),
          box(0.05, 0.75, 0.7, 0.86, 1.35, -2.25, PAINT), ...[[1.55, -2.0], [1.55, -2.35], [1.2, -2.3]].map(([y, z]) => cyl(0.1, 0.1, 0.06, 10, 0.87, y, z, T, 0, 0, Math.PI / 2)),
          box(0.04, 0.26, 0.5, 0.94, 0.8, -1.0, TEAM),
          box(0.12, 0.08, 0.04, 0.75, 0.8, -2.63, RED),
        ]),
        bar(0.82, 1.92, 1.05, -0.82, 1.92, 1.05), bar(0.82, 1.92, -1.95, -0.82, 1.92, -1.95), bar(0.82, 1.92, 0.3, -0.82, 1.92, 0.3),
        box(1.55, 0.45, 0.08, 0, 1.28, 1.45, GLASS, -0.25), box(1.6, 0.05, 0.08, 0, 1.52, 1.4, DARK, -0.25), // low screen
        box(1.2, 0.12, 4.6, 0, 0.42, 0, DARK),
      ],
      wheel: truckTyre(def.wheelRadius, 0.34, { lugs: 14 }),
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
        cyl(0.012, 0.012, 1.8, 4, -1.05, 3.9, 3.7, DARK),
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
        box(1.6, 0.18, 1.6, 0, bedY + 0.15, -2.9, DARK), cyl(0.5, 0.55, 0.3, 12, 0, bedY + 0.35, -2.9, STEEL),
        ...mirror([box(0.04, 0.4, 1.2, 1.23, bedY + 0.35, -1.0, TEAM)]),
      ],
      mounts: {
        0: {
          yaw: [cyl(0.3, 0.36, 0.3, 12, 0, -0.35, 0, PAINT), box(0.45, 0.45, 0.5, 0, 0.0, -0.1, PAINT), box(0.3, 0.2, 0.04, 0, 0.1, 0.16, LENS)],
          pitch: [box(1.2, 0.62, 1.4, 0, 0.0, 0.35, PAINT), box(1.22, 0.04, 1.42, 0, 0.33, 0.35, DARK),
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
          yaw: [cyl(0.44, 0.44, 0.1, 14, 0, -0.2, 0, DARK), box(1.0, 0.62, 0.9, 0, 0.12, 0.0, PAINT), box(1.02, 0.05, 0.92, 0, 0.44, 0.0, DARK),
            box(0.3, 0.2, 0.03, 0.3, 0.2, 0.46, GLASS), box(0.3, 0.2, 0.03, -0.3, 0.2, 0.46, GLASS), ...mirror([box(0.03, 0.2, 0.3, 0.51, 0.2, 0.0, GLASS)])],
          pitch: [box(0.14, 0.17, 0.9, 0, 0, 0.32, DARK), tubeZ(0.028, 0.024, 0.75, 1.35, 0, 0.02, 8, STEEL), tubeZ(0.045, 0.045, 1.24, 1.37, 0, 0.02, 8, DARK)],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.48),
    };
  },

  /** PiM1087 operations supply truck: 6×6 cab-over with a long armoured expansible van (windows, side door, air
   * conditioner on its front wall, ladder) holding the load; double rear doors. */
  pim1087: (def) => {
    const cab = fmtvCab(def, 2.45, 4.3);
    const z0 = -4.3, z1 = 2.25, y0 = 1.55, y1 = 3.55;
    for (const sd of [1, -1]) {
      cab.cabin.doors.push({ side: sd, x: sd * 1.25, y: y0 + 0.02, z: z0, axis: 'y', open: -sd * 1.6, seats: [],
        geo: [box(1.24, 1.9, 0.07, -sd * 0.62, 0.95, 0, PAINT), box(1.15, 1.8, 0.03, -sd * 0.62, 0.95, 0.04, 0x8f8467), box(0.24, 0.24, 0.04, -sd * 0.7, 1.45, -0.04, GLASS),
          box(0.05, 0.08, 0.2, -sd * 1.08, 0.9, -0.06, STEEL)] });
    }
    const load = [];
    for (const sd of [1, -1]) {
      for (const y of [1.7, 2.3, 2.9]) load.push(box(0.5, 0.04, 5.0, sd * 0.95, y, -1.3, STEEL));
      for (let z = -3.6; z < 1.1; z += 0.62) for (const y of [1.72, 2.32, 2.92]) load.push(box(0.42, 0.36, 0.52, sd * 0.97, y + 0.2, z, ((z * 10 + y * 7) | 0) % 2 ? CRATE : CRATE2));
    }
    for (let z = -3.2; z < 1.0; z += 0.8) load.push(box(0.6, 0.4, 0.6, 0, 1.78, z, CRATE2));
    load.push(box(0.18, 0.03, 0.12, 0, 3.45, -0.5, INT.LAMP), box(0.18, 0.03, 0.12, 0, 3.45, -2.8, INT.LAMP));
    cab.cabin.parts = load;
    return {
      scheme: DESERT, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull,
        ...chassis(def, -4.3, 4.2, 1.15),
        ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.35 : 1.45, len: 1.35, w: 0.5 })),
        ...fuelTank(1.0, 1.05, 1.0, 1.1, 0.3), ...lockerBox(-0.98, 1.05, 1.0, 0.34, 0.44, 0.8),
        ...exhaust(-1.05, 2.35, 1.4, 3.6), ...airFilter(1.0, 2.35, 1.5, 3.3),
        // van body: floor, walls, roof, front wall (rear doors are operable parts)
        box(2.5, 0.12, z1 - z0, 0, y0, (z0 + z1) / 2, PAINT), box(2.5, 0.1, z1 - z0, 0, y1, (z0 + z1) / 2, PAINT),
        ...mirror([box(0.08, y1 - y0, z1 - z0, 1.21, (y0 + y1) / 2, (z0 + z1) / 2, PAINT), box(0.03, y1 - y0 - 0.15, z1 - z0 - 0.1, 1.16, (y0 + y1) / 2, (z0 + z1) / 2, 0x8f8467),
          ...[-1.9, -0.6, 0.7].map((z) => box(0.03, 0.36, 0.7, 1.26, 3.0, z, GLASS)), ...[-1.9, -0.6, 0.7].map((z) => box(0.04, 0.44, 0.78, 1.255, 3.0, z, DARK)),
          box(0.04, 0.06, z1 - z0, 1.26, y0 + 0.05, (z0 + z1) / 2, DARK), box(0.04, 0.3, 1.2, 1.26, 2.1, -2.4, TEAM)]),
        box(2.5, y1 - y0, 0.08, 0, (y0 + y1) / 2, z1, PAINT), box(1.0, 0.6, 0.35, 0.5, y1 - 0.45, z1 + 0.2, PAINT), ...[0, 1, 2].map((i) => box(0.9, 0.04, 0.04, 0.5, y1 - 0.62 + i * 0.15, z1 + 0.38, DARK)), // air conditioner
        box(0.7, 1.9, 0.04, -1.26, 2.5, -3.5, PAINT), // side door (right rear)
        ...[0.3, 0.7, 1.1, 1.5].map((y) => box(0.4, 0.04, 0.04, -0.7, y + 1.5, z0 - 0.06, STEEL)), ...[-0.9, -0.5].map((x) => box(0.04, 1.9, 0.04, x, 2.5, z0 - 0.06, STEEL)), // ladder
        ...rearEnd(-4.32, 1.2, 1.22),
      ],
      wheel: truckTyre(def.wheelRadius, 0.46),
    };
  },

  /** PiM202 LTQRFV: armoured four-door 4×4 with a 25 mm M242 turret on the roof ring. */
  pim202: (def) => {
    const h = hmmwv(def, { skip: [1] });
    return {
      scheme: OD, cabin: h.cab.cabin, glass: h.cab.glass,
      hull: [...h.hull, cyl(0.5, 0.5, 0.08, 14, 0, 1.92, -0.45, DARK), cyl(0.012, 0.012, 2.0, 4, -0.95, 2.7, -2.2, DARK)],
      mounts: {
        0: {
          yaw: [cyl(0.48, 0.5, 0.1, 14, 0, -0.24, 0, DARK), box(1.0, 0.5, 0.75, 0, 0.0, 0.05, PAINT), box(1.02, 0.05, 0.77, 0, 0.27, 0.05, DARK),
            box(0.3, 0.22, 0.3, 0.38, 0.33, 0.25, PAINT), box(0.22, 0.12, 0.03, 0.38, 0.33, 0.41, LENS), box(0.36, 0.3, 0.4, -0.45, 0.0, -0.1, 0x4a5530)],
          pitch: [box(0.32, 0.26, 0.6, 0, 0, 0.1, DARK), tubeZ(0.04, 0.035, 0.4, 2.1, 0, 0.02, 8, STEEL), tubeZ(0.055, 0.055, 1.95, 2.11, 0, 0.02, 8, DARK), tubeZ(0.06, 0.06, 0.38, 0.6, 0, 0.02, 8, DARK)],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.34, { lugs: 14 }),
    };
  },

  /** MRT-53 mobile radar: 6×6 cab-over carrying the big phased-array face on a slewing turntable, equipment boxes,
   * levelling jacks, whip aerials on the cab. */
  mrt53: (def) => {
    const cab = fmtvCab(def, 1.75, 3.6);
    return {
      scheme: DESERT, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull,
        ...chassis(def, -3.6, 3.5, 1.15),
        ...axleZs(def).flatMap((z) => mudguards(def, z, { y: z > 0 ? 1.35 : 1.45, len: 1.35, w: 0.5 })),
        ...fuelTank(1.0, 1.05, 0.6, 0.9, 0.3), ...exhaust(-1.05, 1.62, 1.4, 3.4),
        box(2.4, 0.16, 5.2, 0, 1.52, -1.0, PAINT),
        box(1.6, 0.8, 1.2, 0.35, 2.0, 0.9, PAINT), ...[0, 1, 2].map((i) => box(0.04, 0.6, 0.06, 1.16, 2.0, 0.6 + i * 0.3, DARK)), // power unit
        cyl(0.75, 0.8, 0.35, 16, 0, 1.78, -1.8, DARK),
        ...mirror([box(0.2, 0.9, 0.2, 1.1, 1.0, -3.3, DARK), box(0.36, 0.05, 0.36, 1.1, 0.52, -3.3, DARK), box(0.04, 0.35, 0.9, 1.23, 1.85, -0.6, TEAM)]),
        ...[0.6, -0.6].map((x) => cyl(0.012, 0.012, 3.2, 4, x, 4.6, 2.0, DARK)),
        ...rearEnd(-3.62, 1.2, 1.22),
      ],
      spinners: [{
        mount: -1, pos: [0, 2.05, -1.8], rate: 0.9,
        geos: [box(0.9, 0.5, 0.9, 0, 0.0, 0, PAINT), box(0.3, 1.1, 0.3, 0, 0.75, -0.3, DARK),
          place(box(2.4, 2.9, 0.32, 0, 0, 0, PAINT), 0, 2.05, 0.15, -0.22, 0, 0), place(box(2.25, 2.75, 0.04, 0, 0, 0.18, 0xc9b896), 0, 2.05, 0.15, -0.22, 0, 0),
          ...[-0.75, 0, 0.75].map((x) => place(box(0.03, 2.7, 0.05, x, 0, 0.21, DARK), 0, 2.05, 0.15, -0.22, 0, 0)),
          box(0.12, 1.6, 0.12, 0.9, 1.0, -0.35, STEEL, 0.25), box(0.12, 1.6, 0.12, -0.9, 1.0, -0.35, STEEL, 0.25)],
      }],
      wheel: truckTyre(def.wheelRadius, 0.46),
    };
  },

  /** Hurricane missile system: VAMP 8×8 tractor with a long launcher trailer; two canisters on the erector, which
   * rises to vertical at the trailer's rear for a launch. */
  hurricane: (def) => {
    const cab = vampCab(def, 5.6, 7.0, { door: [5.72, 6.5] });
    return {
      scheme: OD, cabin: cab.cabin, glass: cab.glass,
      hull: [
        ...cab.hull, ...vampEngine(def, 4.05, 5.6, 1.35, 2.75),
        ...chassis(def, 0.4, 6.9, 1.15),
        ...axleZs(def).filter((z) => z > 0).flatMap((z) => mudguards(def, z, { y: 1.42, len: 1.38, w: 0.5 })),
        ...fuelTank(0.98, 1.05, 3.3, 1.0, 0.32), box(1.6, 0.15, 1.4, 0, 1.4, 1.9, STEEL), // fifth wheel
        // trailer: gooseneck over the tractor, long deck with low side walls, axles and jacks at the rear
        side([[1.0, 1.55], [1.0, 2.2], [3.2, 2.2], [3.2, 1.6]], 2.4, PAINT),
        box(2.5, 0.35, 8.6, 0, 1.55, -3.3, PAINT), ...mirror([box(0.08, 0.7, 8.6, 1.24, 1.95, -3.3, PAINT), ...[-6.5, -4.5, -2.5, -0.5].map((z) => box(0.03, 0.66, 0.05, 1.29, 1.95, z, DARK)),
          box(0.04, 0.4, 1.2, 1.29, 1.95, -1.6, TEAM),
          ...[-4.95, -6.25].flatMap((z) => [box(0.45, 0.08, 1.38, 1.05, 1.42, z, DARK)]),
          box(0.2, 1.0, 0.2, 1.2, 1.0, -7.25, DARK), box(0.4, 0.05, 0.4, 1.2, 0.46, -7.25, DARK)]),
        box(1.4, 0.2, 2.6, 0, 1.0, -5.6, DARK), ...[-4.95, -6.25].map((z) => tubeX(0.08, 2.0, 0, def.wheelRadius, z, 8, DARK)),
        box(2.4, 0.25, 0.3, 0, 1.4, -7.5, DARK), ...mirror([box(0.12, 0.1, 0.05, 1.0, 1.4, -7.66, RED)]),
        box(1.2, 0.8, 1.3, -0.45, 2.3, 0.0, PAINT), // equipment cabinet at the front of the trailer
      ],
      mounts: {
        0: {
          yaw: [],
          pitch: [box(1.9, 0.18, 9.0, 0, -0.32, 4.5, STEEL), ...[1.0, 4.5, 8.0].map((z) => box(2.3, 0.16, 0.25, 0, -0.15, z, DARK)), box(2.4, 0.5, 0.3, 0, -0.1, 0.1, DARK)],
          rounds: [0.58, -0.58].map((x) => [
            tubeZ(0.52, 0.52, 0.0, 9.0, x, 0.45, 16, 0x5a6448), tubeZ(0.55, 0.55, 8.85, 9.05, x, 0.45, 16, DARK), tubeZ(0.55, 0.55, -0.05, 0.12, x, 0.45, 16, DARK),
            ...[2.0, 5.0, 7.5].map((z) => tubeZ(0.54, 0.54, z, z + 0.1, x, 0.45, 16, DARK)), box(0.5, 0.06, 0.6, x, 0.98, 4.5, TEAM)]),
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.48),
    };
  },

  /** PiM-SHORAA: the PiM1126 hull with radar faces on its corners and an unmanned turret: 30 mm, coaxial M240, a
   * four-round Stinger pod on the left, two Hellfires on the right. */
  pimshoraa: (def) => ({
    scheme: OD,
    doors: [ramp(-3.52, 0.82, 1.95, 1.35)],
    hull: strykerHull(def, { mhr: true }),
    mounts: {
      0: {
        yaw: [
          box(1.25, 0.55, 1.5, 0, 0.0, -0.1, PAINT), box(1.1, 0.08, 1.3, 0, 0.3, -0.1, DARK),
          box(0.3, 0.3, 0.3, -0.2, 0.48, 0.35, PAINT), sphere(0.15, -0.2, 0.7, 0.35, DARK), box(0.16, 0.1, 0.03, -0.2, 0.7, 0.5, LENS), // EO/IR
          box(0.1, 0.4, 0.1, 0.4, 0.45, -0.6, DARK), ...radarDisc(0.4, 0.75, -0.6, 0, 0.15), // IFF
        ],
        pitch: [
          box(0.36, 0.3, 0.6, 0, 0, 0.0, PAINT), tubeZ(0.045, 0.04, 0.3, 2.1, 0, 0, 8, STEEL), tubeZ(0.06, 0.06, 1.95, 2.11, 0, 0, 8, DARK),
          // Stinger pod (left), Hellfire rails (right)
          box(0.42, 0.58, 1.0, 0.82, 0.12, 0.15, PAINT), ...[0.1, -0.1].flatMap((x) => [0.12, -0.12].map((y) => cyl(0.08, 0.08, 0.02, 10, 0.82 + x, 0.12 + y, 0.66, 0x3a4048, Math.PI / 2))),
          box(0.12, 0.5, 0.9, -0.82, 0.1, 0.0, DARK),
          ...[0.14, -0.14].flatMap((y) => [tubeZ(0.09, 0.09, -0.55, 0.55, -0.92, 0.1 + y, 10, 0xb8b8ae), cone(0.09, 0.25, 10, -0.92, 0.1 + y, 0.67, 0xb8b8ae, Math.PI / 2)]),
        ],
      },
    },
    wheel: wheelGeo(def.wheelRadius, 0.42, 16, RUBBER, PAINT, 0.55),
  }),

  /** PAN/PA-1 Vengeance: two-door 4×4 with the gunner's turret on the bed between two four-round Stinger pods,
   * the M2 under the right pod. */
  vengeance: (def) => {
    const h = hmmwv(def, { fourDoor: false, only: [0] });
    return {
      scheme: WOODLAND, cabin: h.cab.cabin, glass: h.cab.glass,
      hull: [
        ...h.hull,
        box(2.1, 0.1, 1.9, 0, 1.0, -1.5, PAINT), ...mirror([box(0.06, 0.38, 1.9, 1.05, 1.2, -1.5, PAINT)]), box(2.1, 0.38, 0.06, 0, 1.2, -2.45, PAINT),
        cyl(0.6, 0.65, 0.3, 16, 0, 1.2, -1.15, DARK),
      ],
      mounts: {
        0: {
          yaw: [cyl(0.55, 0.6, 0.2, 16, 0, -0.95, 0, DARK), box(1.0, 1.05, 1.1, 0, -0.3, 0.0, PAINT), box(1.02, 0.05, 1.12, 0, 0.23, 0.0, DARK),
            box(0.5, 0.35, 0.03, 0, -0.1, 0.56, GLASS), ...mirror([box(0.03, 0.3, 0.5, 0.51, -0.1, 0.1, GLASS)]), box(0.2, 0.15, 0.2, 0.3, 0.32, 0.2, DARK)],
          pitch: [
            ...mirror([box(0.08, 0.2, 0.2, 0.55, 0, 0, DARK), box(0.48, 0.6, 1.55, 0.98, 0, 0.1, PAINT), box(0.5, 0.04, 1.57, 0.98, 0.3, 0.1, DARK),
              ...[0.86, 1.1].flatMap((x) => [0.13, -0.13].map((y) => cyl(0.08, 0.08, 0.02, 10, x, y, 0.88, 0x3a4048, Math.PI / 2)))]),
            box(0.13, 0.15, 0.75, -0.98, -0.42, 0.2, DARK), tubeZ(0.026, 0.022, 0.55, 1.0, -0.98, -0.4, 8, STEEL),
          ],
        },
      },
      wheel: truckTyre(def.wheelRadius, 0.34, { lugs: 14 }),
    };
  },

  /** PiM270 MLRS: tracked carrier with the louvred armoured cab and the launcher-loader module (12 rockets). */
  pim270: () => ({ scheme: WOODLAND, hull: m270Chassis(false), mounts: { 0: llm() } }),

  /** PiM270A2 MLRS: the improved armoured cab (armoured glass, no louvres) and guided rockets. */
  pim270a2: () => ({ scheme: SAND, hull: m270Chassis(true), mounts: { 0: llm() } }),

  /** PiM1150 engineer: PiM1A2 hull with the full-width mine plough, low superstructure in place of the turret, two
   * line-charge launchers, lane-marking rack and a remote M2. */
  pim1150: () => {
    const plough = [];
    for (const s of [-1, 1]) {
      plough.push(place(box(2.3, 0.85, 0.12, 0, 0, 0, PAINT), s * 1.1, 0.62, 5.0, 0.15, s * 0.32, 0)); // V blade halves
      for (let k = 0; k < 7; k++) plough.push(place(box(0.1, 0.55, 0.32, 0, 0, 0, STEEL), s * (0.2 + k * 0.3), 0.3, 5.2 - k * 0.095, -0.5, 0, 0)); // tines
      plough.push(box(0.15, 0.2, 2.1, s * 1.0, 0.75, 4.6, DARK, 0.2), cyl(0.08, 0.08, 1.2, 8, s * 0.8, 1.15, 4.3, STEEL, Math.PI / 2 - 0.45), box(0.4, 0.12, 0.8, s * 2.1, 0.12, 5.1, STEEL)); // arms, rams, skis
    }
    return {
      scheme: DESERT,
      hull: [
        ...abramsHull(), ...plough,
        top([[1.3, 1.7], [1.35, -1.6], [-1.35, -1.6], [-1.3, 1.7], [-0.6, 2.05], [0.6, 2.05]], 1.58, 0.62, PAINT, 0.9),
        ...cupola(-0.45, 2.25, 0.1, 0.34), cyl(0.3, 0.3, 0.06, 12, 0.45, 2.23, 0.1, DARK), ...scope(0, 2.24, 1.6),
        ...mirror([place(box(0.85, 0.5, 2.3, 0, 0, 0, PAINT), 0.6, 2.45, -2.4, -0.32, 0, 0), place(box(0.75, 0.4, 0.03, 0, 0, 1.16, DARK), 0.6, 2.45, -2.4, -0.32, 0, 0),
          ...smokeBank(1.32, 2.0, 1.3, 6, 0.5), box(0.04, 0.22, 0.9, 1.36, 1.9, 0.0, TEAM)]),
        ...[-0.9, -0.3, 0.3, 0.9].map((x) => cyl(0.025, 0.025, 1.3, 5, x, 2.3, -3.6, 0xc9c26a)), box(2.2, 0.15, 0.3, 0, 1.68, -3.6, DARK), // lane-marking poles
      ],
      mounts: { 0: crows(1.35) },
    };
  },

  /** PiM997A3 ambulance: two-door 4×4 with the tall box body (red crosses on the sides, back and roof), rear door,
   * step and roof lamp. */
  pim997: (def) => {
    const h = hmmwv(def, { fourDoor: false, only: [0, 1] });
    const WHITE = 0xeeeeea, RCROSS = 0xc0262b;
    const cross = (x, y, z, ry) => [place(box(0.62, 0.62, 0.02, 0, 0, 0, WHITE), x, y, z, 0, ry, 0), place(box(0.44, 0.13, 0.025, 0, 0, 0.005, RCROSS), x, y, z, 0, ry, 0), place(box(0.13, 0.44, 0.025, 0, 0, 0.005, RCROSS), x, y, z, 0, ry, 0)];
    return {
      scheme: { base: [0x55603f, 0x3e4530, 0x6a6a48], scale: 1.8 }, cabin: h.cab.cabin, glass: h.cab.glass,
      hull: [
        ...h.hull,
        box(2.2, 1.75, 1.95, 0, 1.75, -1.5, PAINT), box(2.24, 0.06, 2.0, 0, 2.65, -1.5, DARK),
        ...cross(1.115, 1.95, -1.5, Math.PI / 2), ...cross(-1.115, 1.95, -1.5, -Math.PI / 2), ...cross(0, 2.0, -2.49, Math.PI),
        place(box(0.62, 0.62, 0.02, 0, 0, 0, WHITE), 0, 2.69, -1.5, -Math.PI / 2, 0, 0), place(box(0.44, 0.13, 0.025, 0, 0, 0, RCROSS), 0, 2.70, -1.5, -Math.PI / 2, 0, 0), place(box(0.13, 0.44, 0.025, 0, 0, 0, RCROSS), 0, 2.70, -1.5, -Math.PI / 2, 0, 0),
        box(0.9, 1.3, 0.04, -0.45, 1.55, -2.48, PAINT), box(0.3, 0.05, 0.4, -0.45, 0.55, -2.6, STEEL), // rear door, step
        box(0.2, 0.1, 0.2, 0.8, 2.7, -0.6, 0xb0322c), ...mirror([box(0.04, 0.3, 0.6, 1.12, 1.35, -0.9, TEAM)]),
      ],
      wheel: truckTyre(def.wheelRadius, 0.34, { lugs: 14 }),
    };
  },
};

void TEAM; void tubeX; void track; void spareWheel; void front;
