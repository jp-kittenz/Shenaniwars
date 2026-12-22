import * as THREE from 'three';
import { PAINT, DARK, STEEL, RUBBER, LENS, box, cyl, tubeZ, tubeX, side, top, mirror, merge, PAINT2 } from './kit.js';
import { tracks, gun, cupola, scope, hmg, grilles, lamp, SHADE } from './armour.js';
import { abramsModel, bradleyModel, troopCarrierModel, strykerVariantModel, breacherModel } from './pampalona-armour.js';
import { humveeModel, radarTruckModel, missileTruckModel } from './pampalona-light.js';
import { openCarModel, cargoTruckModel } from './pampalona-trucks.js';
import { rocketLauncherModel, ambulanceModel } from './pampalona-rockets.js';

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

const RED = 0x7a1f1a;

// ------------------------------------------------------------------ small helpers

/** Tube from (x0, y0, z0) to (x1, y1, z1): roll-cage bars, struts, rails. */
export function bar(x0, y0, z0, x1, y1, z1, r = 0.035, color = PAINT, seg = 6) {
  const d = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0), L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return cyl(r, r, L, seg, 0, 0, 0, color).applyQuaternion(q).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** Military wheel with a bead-lock ring, bolt circle and tyre-inflation hub (8×8s). */
export function milWheel(r, w) {
  const p = [tubeX(0.962 * r, w, 0, 0, 0, 28, RUBBER), tubeX(0.68 * r, w + 0.023, 0, 0, 0, 24, SHADE), tubeX(0.594 * r, w + 0.041, 0, 0, 0, 24, PAINT), tubeX(0.27 * r, w + 0.081, 0, 0, 0, 12, PAINT2)];
  for (let i = 0; i < 26; i++) { for (const s of [-1, 1]) {
    const a = (i + s * 0.16) * Math.PI / 13;
    p.push(box(w * 0.51, 0.058, 0.106, s * w * 0.237, Math.cos(a) * (r - 0.031), Math.sin(a) * (r - 0.031), RUBBER, a,
    s * 0.218));
  } }
  for (let k = 0; k < 10; k++) {
    const a = k * Math.PI / 5;
    p.push(tubeX(0.021, w + 0.058, 0, 0.43 * r * Math.cos(a), 0.43 * r * Math.sin(a), 6, STEEL));
  }
  return merge(p);
}

/** CROWS-type remote weapon station with an M2: { yaw, pitch } (armoured sensor pod beside the gun). */
export function crows(barrel = 1.35) {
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

// ------------------------------------------------------------------ PiM1A2 family (MBT, SEPv3, engineer)

// ------------------------------------------------------------------ PiM1126 family (8×8)

// ------------------------------------------------------------------ VAMP A4 family (8×8)

// ------------------------------------------------------------------ PiM1087 family (6×6 cab-over)

// ------------------------------------------------------------------ PiM202 family (4×4)

// ------------------------------------------------------------------ PiM270 family (tracked launcher)

/**
 * PiM109A7 Crusader: wide aluminium hull with the driver front left and the engine beside him, big slab turret
 * with side doors and stowage, long 155 mm gun with the muzzle brake and bore evacuator, commander's cupola with a
 * heavy MG, seven road wheels a side.
 */
function pim109a7Model(def) {
  return ({ lamps: def.lamps, scheme: { base: [0xbca38e], belly: 0x9b836d },
    hull: [side([[-3.24, 0.54], [-3.24, 1.69], [1.96, 1.69], [3.39, 1.34], [3.23, 0.92], [2.62, 0.54]], 2.24, PAINT),
      box(1.41, 1.03, 0.061, 0, 1.11, -3.27, DARK), box(1.35, 0.97, 0.066, 0, 1.11, -3.29, PAINT), box(0.19, 0.047, 0.058, -0.46, 1.22, -3.35, STEEL),
      ...mirror([...tracks({ x: 1.33, w: 0.47, zs: [-2.09, -1.28, -0.47, 0.34, 1.15, 1.96], r: 0.338, zRear: -2.96, zFront: 2.88, top: 0.951, front: true,
          openLoop: true, hullY: 0.93, wheelColor: 0xad917b }),
        side([[-3.28, 1.01], [-3.28, 1.7], [1.97, 1.7], [3.4, 1.35], [3.32, 1.01]], 0.55, PAINT, 1.325), box(0.53, 0.07, 6.61, 1.335, 1.019, 0.02, STEEL),
        ...Array.from({ length: 17 }, (_, i) => box(0.032, 0.038, 0.038, 1.602, 1.121, -3.11 + i * 0.38, STEEL)),
        ...[-2.65, -1.58, -0.51, 0.56, 1.63].map((z) => box(0.035, 0.042, 0.21, 1.597, 1.614, z, PAINT)), ...lamp(1.2, 1.32, 3.32),
        box(0.22, 0.11, 0.068, 1.36, 1.31, -3.293, RED), box(0.12, 0.16, 0.09, 0.72, 0.76, -3.29, STEEL)]),
      ...grilles(-0.56, 1.7, 1.02, 1.95, 1.04), cyl(0.38, 0.4, 0.09, 16, 0.75, 1.69, 2.23, PAINT), ...scope(0.75, 1.773, 2.53),
      cyl(1.17, 1.18, 0.1, 32, 0, 1.727, -0.85, DARK)],
    mounts: { 0: { yaw: [top([[-1.38, -1.72], [1.38, -1.72], [1.38, 0.69], [0.92, 1.58], [0.48, 1.78], [-0.48, 1.78], [-0.92, 1.58], [-1.38, 0.69]], -0.553,
            1.033, PAINT, 0.927, [0, -0.074]),
          box(2.42, 0.82, 1.07, 0, 0.105, -2.134, PAINT),
          ...mirror([box(0.063, 0.8, 0.78, 1.32, -0.026, -0.379, STEEL), box(0.074, 0.765, 0.742, 1.337, -0.026, -0.379, PAINT),
            ...[-0.27, 0.23].map((y) => box(0.09, 0.125, 0.081, 1.36, y, -0.742, PAINT)), box(0.092, 0.045, 0.159, 1.365, 0.075, -0.123, DARK),
            ...Array.from({ length: 6 }, (_, i) => box(0.092, 0.044, 0.54, 1.347, -0.302 + i * 0.109, 0.379, PAINT)),
            box(0.077, 0.67, 0.96, 1.215, 0.072, -2.109, PAINT), box(0.78, 0.79, 0.995, 1.034, 0.09, -3.137, 0x64584e),
            box(0.81, 0.32, 1.026, 1.034, 0.345, -3.137, PAINT), bar(1.432, -0.302, -2.66, 1.432, 0.191, -3.626, 0.025),
            box(0.825, 0.048, 1.069, 1.034, -0.305, -3.141, PAINT), cyl(0.014, 0.019, 1.17, 6, 1.067, 1.032, -2.314, DARK),
            cyl(0.057, 0.061, 0.19, 8, 1.067, 0.564, -2.314, PAINT)]),
          ...cupola(0.7, 0.562, -0.15, 0.37), cyl(0.078, 0.115, 0.195, 10, 0.7, 0.761, -0.15, STEEL), box(0.706, 0.158, 0.607, -0.652, 0.551, -0.329, PAINT),
          ...scope(-0.65, 0.677, -0.08), ...[-0.48, -0.25, -0.02].map((x) => cyl(0.076, 0.081, 0.2, 10, x, 0.559, 0.739, DARK)),
          box(0.724, 0.343, 0.54, 0.51, 0.63, -1.78, PAINT)],
        pitch: [box(0.82, 0.65, 0.46, 0, -0.052, -0.079, PAINT), tubeZ(0.198, 0.162, 0.094, 0.695, 0, 0, 16, PAINT),
          ...gun(0.505, 4.684, 0.132, 0.096, { evac: 0.522, bands: [0.064, 0.819], mrs: false }), tubeZ(0.122, 0.192, 5.154, 5.411, 0, 0, 14, PAINT),
          ...[-1, 1].map((s) => box(0.257, 0.052, 0.61, 0, s * 0.146, 5.681, PAINT)), ...[5.638, 5.961].map((z) => box(0.26, 0.307, 0.068, 0, 0, z, PAINT)),
          tubeZ(0.086, 0.086, 5.99, 6, 0, 0, 12, DARK)] },
      1: hmg(1.1) } });
}

export const PAMPALONA_MODELS = {
  pim1a2: () => abramsModel(false), pim1a2sep3: () => abramsModel(true), pim2a4: bradleyModel, aicv30: troopCarrierModel, pim1126: troopCarrierModel,
  pim1127: strykerVariantModel, pim1301: openCarModel, vampa4: cargoTruckModel, atvampa4: cargoTruckModel, cstvampa4: cargoTruckModel,
  pim1087: cargoTruckModel, pim202: humveeModel, mrt53: radarTruckModel, hurricane: missileTruckModel, pimshoraa: strykerVariantModel,
  vengeance: humveeModel, pim270: rocketLauncherModel, pim270a2: rocketLauncherModel, pim1150: breacherModel, pim997: ambulanceModel,
  pim142: rocketLauncherModel, pim109a7: pim109a7Model,
};
