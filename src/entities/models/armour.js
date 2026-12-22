import {
  PAINT, TEAM, DARK, STEEL, RUBBER, TRACK, GLASS, LENS, box, cyl, tubeZ, tubeX, sphere, cone, side, top, front, mirror, place, tessellatePaint, loft,
} from './kit.js';
import { fitCab, truckTyre } from './cabs.js';

const GREEN_SCHEME = { base: [0x626941], belly: 0x373b2d, panels: true };
export const SHADE = 0x454c32;
const PALE_OLIVE = 0x747951;

/**
 * Armour (Torsa tracked and wheeled fighting vehicles), ground coordinates (+Z forward, +X left, y = 0 on the
 * ground); turret / gun parts relative to their mount pivots (vehicle-defs). Built from a kit of running gear
 * (track loop with cleats, dual rubber-tyred road wheels on swing arms, toothed sprocket, idler, return rollers,
 * skirts), reactive armour arrays, guns (thermal sleeve, bore evacuator, muzzle reference), sights, smoke
 * dischargers, stowage.
 */

const RU2 = { base: [0x56613b, 0x3f4729, 0x6a6a46], scale: 2.4 }, LAMP = 0xfff0c0, RED = 0x7a1f1a;

// ------------------------------------------------------------------ running gear

/**
 * One side of a tracked running gear (mirror() it): track loop (top run, bottom run, sloped ends) with cleats,
 * dual road wheels with rubber tyres and hubs on swing arms, sprocket (rear) with teeth, idler (front), rollers.
 * @param {{x:number,w:number,zs:number[],r:number,zRear:number,zFront:number,top:number,sprY?:number,idlY?:number,rollers?:number[],hullY?:number,front?:boolean}} o
 */
export function tracks(o) {
  const { x, w, zs, r } = o, yT = o.top, sy = o.sprY ?? yT - 0.3, iy = o.idlY ?? yT - 0.32;
  const zMin = Math.min(...zs), zMax = Math.max(...zs);
  const zS = o.front ? o.zFront : o.zRear, zI = o.front ? o.zRear : o.zFront; // sprocket at the rear unless front drive
  const p = [];
  const loop = [[o.zRear - 0.36, (o.front ? iy : sy)], [o.zRear - 0.02, yT], [o.zFront + 0.02, yT], [o.zFront + 0.36, (o.front ? sy : iy)], [zMax + r * 0.55, 0.03], [zMin - r * 0.55, 0.03]];
  if (o.openLoop) {
    const arc = (zc, yc, dir) => Array.from({ length: 9 }, (_, i) => {
      const ang = Math.PI * i / 10;
      return [zc + dir * Math.sin(ang) * 0.356, yc + Math.cos(ang) * (yT - yc)];
    });
    const parts = [...arc(o.zFront, o.front ? sy : iy, 1), loop[4], loop[5], ...arc(o.zRear, o.front ? iy : sy, -1).reverse()];
    for (let i = 0; i < parts.length; i++) {
      const [z, y] = parts[i], [z2, y2] = parts[(i + 1) % parts.length], rx = -Math.atan2(y2 - y, z2 - z);
      p.push(box(w * 0.92, 0.067, Math.hypot(y2 - y, z2 - z) + 0.018, x, (y + y2) / 2, (z + z2) / 2, TRACK, rx));
    }
  } else p.push(side(loop, w * (o.exposed ? 0.69 : 0.92), TRACK, x));
  // cleats (track shoes) along the top and bottom runs and the ends
  for (let z = zMin - r * 0.5; z <= zMax + r * 0.5; z += 0.17) p.push(box(w * 0.96, 0.035, 0.06, x, 0.015, z, 0x24241f));
  for (let z = o.zRear + 0.05; z <= o.zFront - 0.05; z += 0.17) p.push(box(w * 0.96, 0.035, 0.06, x, yT + 0.015, z, 0x24241f));
  for (const s of [-1, 1]) p.push(box(0.03, 0.05, (o.zFront - o.zRear) + 0.6, x + s * w * 0.47, yT - 0.02, (o.zFront + o.zRear) / 2, 0x33332c)); // guide horns
  // road wheels: two discs per station, rubber rims, hubs, swing arms to the hull
  for (const z of zs) {
    for (const s of [-1, 1]) {
      const xx = x + s * w * 0.24;
      p.push(tubeX(r, w * 0.36, xx, r, z, 14, RUBBER), tubeX(r * 0.86, w * 0.38, xx, r, z, 14, o.wheelColor ?? PAINT));
    }
    p.push(tubeX(r * 0.3, w + 0.06, x, r, z, 8, STEEL), tubeX(r * 0.14, w + 0.12, x, r, z, 6, DARK));
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; p.push(box(w + (o.exposed ? 0.002 : 0.08), 0.04, 0.04, x, r + Math.cos(a) * r * 0.5, z + Math.sin(a) * r * 0.5, DARK)); }
    if (o.exposed) {
      p.push(tubeX(r * 0.704, w * 0.91, x, r, z, 14, 0x414534), tubeX(r * 0.615, w * 0.932, x, r, z, 14, PAINT));
      for (let j = 0; j < 6; j++) {
        const rx = (j + 0.5) * Math.PI / 3;
        p.push(box(w * 0.961, r * 0.49, 0.029, x, r + Math.cos(rx) * r * 0.478, z + Math.sin(rx) * r * 0.478, 0x868765, rx));
      }
    }
    const hy = o.hullY ?? r + 0.35;
    p.push(place(box(0.12, 0.1, 0.62, 0, 0, 0, DARK), x - Math.sign(x) * (w / 2 + 0.06), (r + hy) / 2, z + 0.25, -Math.atan2(hy - r, 0.5), 0, 0)); // swing arm
  }
  // sprocket with teeth, idler
  p.push(tubeX(0.31, w * 0.7, x, sy, zS, 12, DARK), tubeX(0.2, w + 0.04, x, sy, zS, 8, STEEL));
  for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; for (const s of [-1, 1]) p.push(box(0.07, 0.07, 0.07, x + s * w * 0.3, sy + Math.cos(a) * 0.34, zS + Math.sin(a) * 0.34, DARK)); }
  p.push(tubeX(0.28, w * 0.75, x, iy, zI, 12, o.wheelColor ?? PAINT), tubeX(0.12, w + 0.04, x, iy, zI, 6, STEEL));
  for (const z of o.rollers || []) p.push(tubeX(0.1, w * 0.55, x, yT - 0.07, z, 8, o.wheelColor ?? PAINT), tubeX(0.05, w * 0.6, x, yT - 0.07, z, 6, STEEL));
  return p;
}

/** Rubber / armoured side skirt over the track (one side), with the hinged front panels and ERA bricks. */
function skirt(x, z0, z1, y0, y1, o = {}) {
  const p = [box(0.06, y1 - y0, z1 - z0, x, (y0 + y1) / 2, (z0 + z1) / 2, PAINT)];
  for (let z = z0 + 0.6; z < z1 - 0.2; z += 1.0) p.push(box(0.07, y1 - y0 - 0.04, 0.025, x + Math.sign(x) * 0.005, (y0 + y1) / 2, z, DARK));
  p.push(box(0.04, 0.16, z1 - z0, x, y0 - 0.06, (z0 + z1) / 2, RUBBER));
  if (o.era) for (let z = o.era[0]; z < o.era[1]; z += 0.42) p.push(box(0.12, (y1 - y0) * 0.72, 0.38, x + Math.sign(x) * 0.06, (y0 + y1) / 2 + 0.02, z + 0.2, PAINT), box(0.13, 0.02, 0.36, x + Math.sign(x) * 0.065, y1 - 0.06, z + 0.2, DARK));
  return p;
}

// ------------------------------------------------------------------ armour, guns, fittings

/** Grid of reactive armour bricks on a plane tilted by rx about x (glacis) centred at (x, y, z). */
function eraGrid(nx, ny, w, h, x, y, z, rx, d = 0.1, ry = 0) {
  const p = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const u = (i - (nx - 1) / 2) * (w / nx), v = (j - (ny - 1) / 2) * (h / ny);
    p.push(place(box(w / nx - 0.03, d, h / ny - 0.03, u, 0, v, PAINT), x, y, z, rx, ry, 0));
    p.push(place(box(0.03, 0.02, 0.03, u, d / 2 + 0.005, v, DARK), x, y, z, rx, ry, 0));
  }
  return p;
}

/** Tank gun along +Z from the mantlet: tube tapering, thermal sleeve bands, bore evacuator, muzzle reference. */
function gun(z0, len, r0, r1, o = {}) {
  const z1 = z0 + len, p = [tubeZ(r0, r1, z0, z1, 0, 0, 12, PAINT)];
  const ev = o.evac ?? 0.45;
  p.push(tubeZ(r0 * 1.45, r0 * 1.45, z0 + len * ev, z0 + len * ev + 0.75, 0, 0, 14, PAINT), cone(r0 * 1.45, 0.12, 14, 0, 0, z0 + len * ev + 0.81, PAINT, Math.PI / 2));
  for (const f of o.bands ?? [0.18, 0.32, 0.65, 0.82]) p.push(tubeZ(r0 * 1.15, r0 * 1.15, z0 + len * f, z0 + len * f + 0.07, 0, 0, 12, DARK));
  p.push(tubeZ(r1 * 1.1, r1 * 1.1, z1 - 0.06, z1, 0, 0, 12, DARK), tubeZ(r1 * 0.7, r1 * 0.7, z1 - 0.02, z1 + 0.005, 0, 0, 10, 0x111111));
  if (o.mrs !== false) p.push(box(0.1, 0.07, 0.12, 0, r1 + 0.05, z1 - 0.15, DARK));
  return p;
}

/** Bank of smoke grenade dischargers on an arc (n tubes). */
function smokeBank(x, y, z, n, spread, side0 = 1) {
  const p = [];
  for (let i = 0; i < n; i++) { const a = side0 * (0.25 + (i / (n - 1)) * spread); p.push(place(tubeZ(0.045, 0.045, 0, 0.26, 0, 0, 8, DARK), x + Math.sin(a) * 0.05 * i * side0, y + (i % 2) * 0.09, z - i * 0.06, -0.35, a, 0)); }
  return p;
}

/** Commander's cupola with vision blocks and hatch ring. */
function cupola(x, y, z, r = 0.38) {
  const p = [cyl(r, r + 0.03, 0.2, 14, x, y, z, PAINT), cyl(r - 0.06, r - 0.06, 0.06, 14, x, y + 0.12, z, DARK)];
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; p.push(box(0.1, 0.07, 0.04, x + Math.sin(a) * r, y + 0.05, z + Math.cos(a) * r, LENS, 0, a)); }
  return p;
}

/** Periscope head. */
const scope = (x, y, z, a = 0) => [box(0.14, 0.1, 0.1, x, y, z, DARK, 0, a), box(0.1, 0.05, 0.02, x, y + 0.01, z + 0.05, LENS, 0, a)];

/** Stowage bin with a hinged lid and straps. */
const bin = (x, y, z, w, h, d, c = PAINT) => [box(w, h, d, x, y, z, c), box(w + 0.02, 0.03, d + 0.02, x, y + h / 2, z, DARK), box(0.04, h + 0.02, 0.02, x, y, z - d * 0.25, DARK), box(0.04, h + 0.02, 0.02, x, y, z + d * 0.25, DARK)];

/** Pintle / remote heavy MG for a commander: { yaw, pitch }. */
function hmg(barrel = 1.05) {
  return {
    yaw: [box(0.12, 0.3, 0.12, 0, -0.15, 0, DARK), box(0.22, 0.06, 0.22, 0, -0.02, 0, STEEL)],
    pitch: [box(0.13, 0.15, 0.78, 0, 0, 0.18, DARK), box(0.18, 0.2, 0.24, 0.15, -0.05, 0.05, 0x4a5530), tubeZ(0.025, 0.022, 0.55, 0.55 + barrel, 0, 0.03, 8, STEEL), tubeZ(0.04, 0.04, 0.45 + barrel, 0.6 + barrel, 0, 0.03, 8, DARK)],
  };
}

/** Engine deck grilles. */
function grilles(x, y, z0, z1, w) {
  const p = [box(w, 0.04, z1 - z0, x, y, (z0 + z1) / 2, DARK)];
  for (let z = z0 + 0.1; z < z1 - 0.05; z += 0.12) p.push(box(w - 0.06, 0.03, 0.04, x, y + 0.025, z, STEEL));
  return p;
}

/** Headlight cluster with a guard (front of the hull). */
const lamp = (x, y, z) => [box(0.2, 0.14, 0.12, x, y, z, DARK), box(0.14, 0.1, 0.02, x, y, z + 0.065, LAMP), box(0.24, 0.03, 0.18, x, y + 0.1, z + 0.02, STEEL)];

/**
 * 2S25 Sprut-SD: long low airborne hull (BMD-3 based) with seven small road wheels, boat bow and trim vane, large
 * turret with the 125 mm gun, sights and smoke dischargers.
 */
function ltModel() {
  return ({ scheme: RU2,
    hull: [side([[-3.5, 0.5], [-3.5, 1.2], [2.7, 1.25], [3.55, 0.75], [3.3, 0.5]], 2.5, PAINT),
      side([[-3.45, 1.15], [-3.45, 1.5], [1.9, 1.52], [3.45, 0.95]], 3.05, PAINT), box(2.4, 0.06, 0.6, 0, 1, 3.42, PAINT, -0.9),
      box(2.3, 0.04, 0.5, 0, 0.95, 3.45, DARK, -0.9), box(0.4, 0.15, 0.45, 0, 1.55, 2.3, PAINT), ...scope(0, 1.62, 2.55), ...scope(0.25, 1.6, 2.5, 0.3),
      ...scope(-0.25, 1.6, 2.5, -0.3), ...grilles(0, 1.53, -3.3, -1.9, 2.2),
      ...mirror([...tracks({ x: 1.3, w: 0.42, zs: [-2.5, -1.68, -0.85, 0, 0.85, 1.68, 2.5], r: 0.3, zRear: -3.05, zFront: 3.1, top: 0.72,
          rollers: [-1.25, 0.4, 2], hullY: 0.8 }),
        ...skirt(1.55, -3.2, 3.2, 0.62, 0.95), ...lamp(1.05, 1.2, 3.3), box(0.04, 0.2, 0.8, 1.53, 0.85, -0.8, TEAM),
        tubeZ(0.08, 0.08, -3.6, -3.45, 0.55, 1, 8, DARK), ...bin(1.2, 1.62, -0.8, 0.4, 0.22, 1.2)])],
    mounts: { 0: { yaw: [top([[1.05, 0.95], [1.15, -0.3], [0.95, -1.25], [-0.95, -1.25], [-1.15, -0.3], [-1.05, 0.95], [-0.5, 1.2], [0.5, 1.2]], -0.57, 0.83,
            PAINT, 0.84),
          box(0.34, 0.3, 0.4, 0.55, 0.36, 0.55, PAINT), box(0.24, 0.15, 0.04, 0.55, 0.38, 0.76, LENS), box(0.3, 0.32, 0.3, -0.6, 0.38, 0.1, PAINT),
          sphere(0.13, -0.6, 0.58, 0.12, LENS), ...mirror([...smokeBank(0.98, 0.08, 0.6, 4, 0.5), box(0.04, 0.2, 0.7, 1.12, 0, -0.25, TEAM)]),
          ...bin(0, 0, -1.38, 1.6, 0.4, 0.32), cyl(0.012, 0.012, 2, 4, 0.8, 1.2, -1, DARK)],
        pitch: [box(0.66, 0.5, 0.5, 0, 0, 0.1, PAINT), ...gun(0.3, 5.8, 0.095, 0.085)] } } });
}

/**
 * IMR-2M combat engineer vehicle: tank hull with the dozer blade on its push arms, an armoured operator cab and the
 * folding crane arm over the hull.
 */
function cevModel(def) {
  const color = 0x373c39, darkGrey = 0x535852;
  const spec = fitCab(def, { zB: -1.747, zF: 1.321, w: 2.142, yF: 1.263, yBelt: 2.111, yRoof: 2.481, rake: 0.239 },
    { noWheel: true,
      shell: { hull: [box(2.296, 0.183, 3.13, 0, 1.172, -0.249, PAINT), box(2.184, 1.298, 0.113, 0, 1.87, -1.755, PAINT),
          top([[-1.109, -1.835], [1.109, -1.835], [1.287, -1.482], [1.287, 0.558], [0.937, 1.204], [-0.937, 1.204], [-1.287, 0.558], [-1.287, -1.482]], 2.442,
            0.106, PAINT, 0.965),
          side([[1.126, 1.24], [1.493, 1.24], [1.349, 2.125], [1.126, 2.125]], 1.892, PAINT), box(1.879, 0.167, 0.233, 0, 2.389, 1.204, PAINT),
          box(0.824, 0.23, 0.179, 0, 2.216, 1.215, PAINT),
          ...mirror([box(0.131, 1.233, 2.396, 1.16, 1.861, -0.547, PAINT), box(0.315, 1.226, 0.411, 1.085, 1.849, -1.58, PAINT, 0, 0.399),
            box(0.197, 1.261, 0.892, 1.045, 1.851, 0.923, PAINT, 0, -0.47), box(0.153, 0.241, 0.177, 0.916, 2.206, 1.217, color),
            box(0.545, 0.068, 0.302, 0.629, 2.315, 1.244, color), box(0.561, 0.057, 0.299, 0.629, 2.121, 1.261, color),
            side([[0.457, 1.479], [1.362, 1.479], [1.117, 2.179], [0.457, 2.387]], 0.341, PAINT, 1.192),
            box(0.329, 0.204, 0.483, 1.084, 2.306, 0.84, color, 0, -0.468), ...smokeBank(1.064, 2.305, 0.997, 4, 0.556)])],
        inner: [], doors: [], glass: mirror([box(0.478, 0.181, 0.038, 0.627, 2.216, 1.252, GLASS)]) } });
  const parts = [...spec.hull, box(0.21, 0.077, 0.157, 0, 2.435, -0.213, color),
    side([[-2.584, 0.477], [2.613, 0.477], [3.378, 1.156], [-3.209, 1.156]], 2.25, PAINT),
    side([[-3.23, 1.034], [-1.722, 1.034], [-1.722, 1.743], [-2.944, 1.743], [-3.23, 1.494]], 3.173, PAINT),
    side([[1.297, 1.008], [3.224, 1.008], [3.394, 1.245], [2.907, 1.453], [1.297, 1.713]], 3.18, PAINT),
    ...mirror([box(0.483, 0.661, 3.147, 1.354, 1.312, -0.164, PAINT)]), ...cupola(0.75, 2.63, 0.4, 0.31),
    cyl(0.348, 0.354, 0.084, 14, 0.189, 2.589, -0.791, DARK), ...grilles(0, 1.751, -2.941, -1.84, 1.621), box(2.98, 0.181, 0.186, 0, 1.177, -3.226, color),
    tubeX(0.315, 1.09, 0, 1.551, -3.295, 16, color), box(1.453, 0.179, 0.579, 0, 1.277, -3.249, darkGrey), box(0.598, 0.219, 0.12, 0, 1.365, -3.534, STEEL),
    box(0.404, 0.087, 0.07, 0, 1.374, -3.61, DARK), cyl(0.347, 0.395, 0.167, 12, -0.654, 2.593, 0.261, color),
    box(0.475, 0.305, 0.625, -0.654, 2.759, 0.261, PAINT), tubeX(0.133, 0.601, -0.654, 2.794, 0.251, 12, darkGrey),
    box(0.286, 0.182, 1.813, -0.654, 2.706, -0.725, color, -0.079), box(0.197, 0.124, 1.172, -0.654, 2.821, -0.466, darkGrey, -0.091),
    tubeZ(0.066, 0.066, -1.716, -0.831, -0.654, 2.764, 10, STEEL), tubeX(0.148, 0.379, -0.654, 2.715, -1.675, 12, color),
    tubeX(0.062, 0.407, -0.654, 2.715, -1.675, 10, STEEL), box(0.153, 0.327, 0.164, -0.654, 2.455, -1.688, darkGrey),
    ...mirror([...tracks({ x: 1.32, w: 0.54, zs: [-2.124, -1.271, -0.414, 0.441, 1.289, 2.133], r: 0.399, zRear: -2.796, zFront: 2.816, top: 1.041,
        exposed: true }),
      box(0.556, 0.217, 1.24, 1.235, 1.819, -2.352, PAINT), tubeX(0.352, 0.081, 0.541, 1.551, -3.295, 16, darkGrey),
      tubeX(0.127, 0.169, 0.564, 1.551, -3.295, 12, STEEL), box(0.074, 0.325, 0.11, 1.294, 2.042, -2.81, color),
      box(0.074, 0.325, 0.11, 1.294, 2.042, -1.851, color), tubeZ(0.047, 0.047, -3.087, -1.491, 1.294, 2.196, 10, darkGrey),
      box(0.154, 0.131, 0.142, 1.411, 1.282, -3.187, RED), ...lamp(1.239, 1.554, 2.603), box(0.432, 0.181, 0.436, 1.241, 1.487, 2.585, color, 0.153),
      ...scope(0.638, 2.555, 1.039), box(0.144, 0.139, 1.318, 1.497, 1.652, 1.998, PAINT, 0.152), box(0.422, 0.327, 0.738, 0.751, 1.019, 3.116, color),
      tubeX(0.189, 0.592, 0.748, 1.037, 3.351, 12, darkGrey), box(0.241, 0.251, 1.813, 0.873, 0.913, 4.042, color, 0.171, 0.206),
      box(0.181, 0.153, 1.584, 1.437, 0.722, 4.916, color, 0.06), box(0.181, 0.153, 1.584, 0.591, 0.722, 4.916, color, 0.06),
      box(1.067, 0.184, 0.157, 1.021, 0.786, 4.209, darkGrey), box(1.031, 0.164, 0.153, 1.016, 0.673, 5.637, color),
      tubeX(0.143, 1.106, 1.016, 0.43, 4.981, 14, STEEL), box(0.121, 0.441, 0.177, 1.439, 0.59, 4.983, color),
      box(0.121, 0.441, 0.177, 0.59, 0.59, 4.983, color), box(0.92, 0.139, 0.165, 1.015, 1.339, 5.982, darkGrey, -0.542),
      box(0.995, 0.122, 0.126, 1.014, 0.951, 5.745, color, -0.542), tubeX(0.24, 0.077, 1.468, 0.43, 4.981, 14, darkGrey),
      tubeX(0.101, 0.139, 1.466, 0.43, 4.981, 12, DARK), box(0.125, 0.218, 1.331, 1.199, 0.912, 3.734, color, 0.24, 0.35),
      tubeX(0.11, 1.032, 0.978, 0.837, 4.142, 12, STEEL), box(0.104, 0.532, 0.122, 0.655, 0.402, 4.191, darkGrey, -0.22),
      box(0.162, 0.118, 0.278, 0.655, 0.177, 4.242, color), box(0.088, 0.443, 0.098, 0.915, 0.581, 3.99, STEEL, 0.326)])];
  for (let i = 0; i < 8; i++) parts.push(tubeX(0.329, 0.042, -0.424 + i * 0.121, 1.551, -3.295, 16, STEEL));
  for (const s of [-1, 1]) {
    for (let j = 0; j < 4; j++) parts.push(tubeX(0.429, 0.166, s * (0.734 + 0.188 * j), 0.431, 4.981, 18, color));
    for (let j = 0; j < 5; j++) parts.push(box(0.13, 0.133, 0.38, s * (0.593 + j * 0.19), 0.968, 3.564, STEEL, 0.475));
    for (let j = 0; j < 8; j++) {
      const z = -1.678 + j * 0.566;
      for (let k = 0; k < 3; k++) parts.push(box(0.108, 0.154, 0.542, s * 1.595, 1.005 + k * 0.167, z, PAINT));
      parts.push(box(0.067, 0.129, 0.048, s * 1.639, 1.33, z - 0.244, STEEL));
    }
    for (let j = 0; j < 5; j++) {
      const x = s * (0.632 + 0.192 * j);
      parts.push(box(0.106, 0.88, 0.084, x, 1.035, 5.799, color, 0.544));
    }
    for (const x of [0.648, 1.391]) parts.push(box(0.064, 0.079, 1.073, s * x, 1.022, 5.545, darkGrey, -0.674));
    for (let j = 0; j < 5; j++) {
      const z = -1.391 + j * 0.47;
      for (let k = 0; k < 4; k++) parts.push(box(0.208, 0.181, 0.449, s * (1.306 - k * 0.015), 1.753 + k * 0.194, z, PAINT));
      parts.push(box(0.065, 0.746, 0.041, s * 1.405, 2.035, z - 0.191, darkGrey));
    }
    for (let j = 0; j < 3; j++) parts.push(box(0.711, 0.126, 0.271, s * 0.397, 1.727 - j * 0.057, 1.638 + j * 0.337, PAINT, 0.158));
  }
  const mount = hmg(def.mounts[0].barrel - 0.6);
  mount.yaw.push(box(0.193, 0.391, 0.353, -0.212, -0.076, 0.052, PAINT), box(0.449, 0.111, 0.239, 0, -0.122, 0.045, color));
  return { scheme: { base: [0x303739, 0x414b43, 0xb6ae87, 0xc8bf98], scale: 1.06, panels: true }, hull: tessellatePaint(parts, 0.45), cabin: spec.cabin,
    glass: [...spec.glass, ...spec.doorGlass],
    doors: [{ x: 0.189, y: 2.593, z: -1.134, axis: 'x', open: -1.48,
        geo: [cyl(0.308, 0.31, 0.08, 14, 0, 0.06, 0.343, PAINT), box(0.224, 0.103, 0.087, 0, 0.103, 0.473, color)] }],
    lamps: [1.239, 1.554, 2.684], mounts: { 0: mount } };
}

/**
 * Kurganets-25: tall slab-sided hull with spaced armour screens, long glacis, seven road wheels, Bumerang-BM
 * unmanned module (30 mm, twin Kornet pairs), rear ramp.
 */
function ifv2Model(def) {
  const tan = 0xbba07d, color = 0x685747, darkGrey = 0x36332e;
  const parts = [side([[-1.232, 0.456], [3.016, 0.456], [3.635, 1.87], [1.348, 2.176], [-1.232, 2.176]], 2.275, PAINT),
    box(2.264, 0.127, 2.274, 0, 0.523, -2.36, darkGrey), box(2.287, 0.115, 2.288, 0, 2.108, -2.364, PAINT),
    ...mirror([box(0.319, 1.534, 2.256, 0.97, 1.319, -2.349, PAINT)]), box(2.911, 0.113, 5.043, 0, 2.169, -0.973, PAINT),
    side([[1.218, 2.214], [3.659, 1.919], [3.588, 1.756], [1.209, 2.01]], 3.114, PAINT), ...grilles(-0.888, 2.228, 0.202, 1.431, 0.806),
    cyl(0.345, 0.367, 0.109, 12, 0.529, 2.104, 2.19, PAINT), ...scope(0.532, 2.176, 2.45), box(1.582, 0.086, 0.901, 0, 2.245, -2.819, PAINT),
    box(1.709, 0.094, 0.108, 0, 2.275, -3.306, darkGrey), box(1.686, 0.109, 0.183, 0, 0.525, -3.531, STEEL),
    ...mirror([...tracks({ x: 1.32, w: 0.481, zs: [-2.454, -1.727, -1.001, -0.275, 0.451, 1.177, 1.903], r: 0.333, zRear: -3.116, zFront: 2.876, top: 0.971,
        front: true, exposed: true }),
      side([[-3.494, 0.698], [3.153, 0.698], [3.579, 1.887], [1.477, 2.117], [-3.494, 2.117]], 0.597, darkGrey, 1.348),
      box(0.478, 1.563, 0.241, 1.067, 1.353, -3.481, PAINT), box(0.469, 0.538, 0.105, 1.076, 1.629, -3.612, DARK),
      box(0.246, 0.106, 0.071, 1.188, 2.006, -3.633, RED), ...lamp(1.309, 1.943, 3.435), box(0.381, 0.244, 0.323, 1.311, 1.863, 3.327, darkGrey),
      tubeZ(0.071, 0.071, 3.249, 3.513, 0.744, 1.384, 10, STEEL)])];
  for (const s of [-1, 1]) {
    for (let j = 0; j < 6; j++) parts.push(box(0.444, 0.033, 0.064, s * 1.081, 1.406 + j * 0.088, -3.674, STEEL));
    for (let j = 0; j < 8; j++) {
      const z = -3.502 + j * 0.844, y = 2.145 - Math.max(0, z - 0.53) * 0.112;
      parts.push(side([[z, 0.725], [z + 0.833, 0.725], [z + 0.833, y - 0.043], [z, y]], 0.187, PAINT, s * 1.697));
      for (const y2 of [0.804, 1.582, y - 0.122]) parts.push(tubeX(0.031, 0.043, s * 1.796, y2, z + 0.077, 7, darkGrey));
    }
    parts.push(side([[3.252, 0.741], [3.609, 1.843], [3.246, 1.856]], 0.172, tan, s * 1.693), box(0.114, 0.197, 0.419, s * 1.724, 1.648, 2.731, color),
      box(0.116, 0.061, 0.238, s * 1.738, 1.661, 2.738, DARK));
  }
  const geo = [box(1.621, 1.586, 0.12, 0, 0.798, 0, PAINT), box(1.442, 1.342, 0.046, 0, 0.799, -0.072, color), box(1.371, 1.279, 0.051, 0, 0.799, -0.095, tan),
    box(0.483, 0.084, 0.093, 0.299, 0.924, -0.13, darkGrey)];
  for (const s of [-1, 1]) geo.push(tubeX(0.087, 0.287, s * 0.587, 0.078, -0.072, 12, STEEL), box(0.058, 1.318, 0.064, s * 0.611, 0.786, 0.072, darkGrey));
  const geos = [cyl(0.902, 1.033, 0.198, 20, 0, 0.084, 0, darkGrey),
    top([[-1.03, -1.641], [-1.091, 0.574], [-0.589, 1.132], [0.589, 1.132], [1.091, 0.574], [1.03, -1.641]], 0.134, 0.474, PAINT, 0.847),
    box(0.428, 0.334, 0.481, -0.468, 0.731, 0.247, color), box(0.314, 0.222, 0.051, -0.468, 0.753, 0.498, LENS),
    box(0.346, 0.231, 0.433, 0.484, 0.671, 0.261, PAINT), box(0.269, 0.117, 0.047, 0.484, 0.691, 0.482, LENS),
    box(0.732, 0.066, 0.514, 0, 0.612, -0.659, color), box(0.71, 0.383, 0.571, 0, 0.312, 0.974, color),
    ...mirror([box(0.374, 0.329, 1.494, 1.148, 0.371, -0.445, PAINT), cyl(0.015, 0.033, 1.129, 6, 0.724, 1.093, -1.278, STEEL),
      cyl(0.057, 0.071, 0.19, 8, 0.724, 0.642, -1.278, darkGrey), box(0.362, 0.231, 0.439, 0.843, 0.341, 0.587, color),
      ...smokeBank(0.862, 0.337, 0.741, 4, 0.447)])];
  for (const s of [-1, 1]) for (const x of [1.071, 1.29]) {
    geos.push(tubeZ(0.102, 0.102, -1.255, 0.316, s * x, 0.354, 12, tan), tubeZ(0.084, 0.084, 0.31, 0.34, s * x, 0.354, 10, DARK),
      tubeZ(0.077, 0.077, -1.279, -1.249, s * x, 0.354, 10, darkGrey));
  }
  const barrel = def.mounts[0].barrel;
  const pitch = [tubeX(0.191, 0.688, 0, 0, 0, 12, darkGrey), box(0.548, 0.279, 0.594, 0, 0, 0.129, PAINT), tubeZ(0.114, 0.081, 0.374, 0.812, 0, 0, 12, color),
    tubeZ(0.052, 0.042, 0.774, barrel, 0, 0, 12, STEEL), tubeZ(0.061, 0.06, barrel - 0.171, barrel - 0.005, 0, 0, 10, darkGrey),
    tubeZ(0.033, 0.03, 0.31, 0.7, -0.24, -0.04, 8, DARK)];
  return { scheme: { base: [0x191716, color, color, tan, tan], scale: 1.38, seed: 226, panels: true }, hull: tessellatePaint(parts, 0.331),
    doors: [{ x: 0, y: 0.531, z: -3.565, ramp: true, axis: 'x', open: -1.81, geo }], lamps: [1.309, 1.943, 3.516],
    mounts: { 0: { yaw: tessellatePaint(geos, 0.331), pitch } } };
}

/**
 * BRDM-2: boat hull with a sharp bow, armoured flaps over the windscreens, BPU-1 cone turret (KPVT + PKT), side
 * belly wheels between the axles, side hatches, aerial.
 */
function brdmModel(def) {
  const color = 0x424936, olive = 0x616940;
  const spec = fitCab(def,
    { zB: -1.693, zF: 2.172, w: 1.668, yB: 0.538, yF: 0.669, yBelt: 1.563, yRoof: 1.994, split: true, rake: 0.349, door: [-0.74, 0.75], pillar: 0.112,
      armoured: true, windowBorder: 0.363, windowSill: 0.169, windowCap: 0.157 },
    { noDoors: true, wheelR: 0.157, tilt: 0.495 });
  const hull = [...spec.hull, ...spec.doorsAsHull,
    side([[-2.853, 0.617], [-2.561, 0.493], [2.201, 0.493], [2.975, 1.289], [2.197, 1.442], [2.129, 0.65], [-1.628, 0.65], [-1.776, 1.349], [-2.851, 1.349]],
      1.528, PAINT),
    side([[2.127, 1.009], [2.945, 1.293], [2.951, 1.377], [2.128, 1.569]], 2.086, PAINT), box(1.799, 0.535, 0.078, 0, 0.989, 2.663, olive, 0.755),
    side([[-2.863, 0.666], [-2.86, 1.591], [-1.655, 1.869], [-1.655, 0.675]], 1.629, PAINT), tubeZ(0.318, 0.318, -2.933, -2.806, 0, 0.887, 16, color),
    tubeZ(0.266, 0.266, -2.946, -2.893, 0, 0.887, 16, olive), box(0.062, 0.513, 0.062, 0, 0.9, -2.946, STEEL),
    cyl(0.706, 0.735, 0.088, 20, 0, 2.065, -0.05, color),
    ...mirror([side([[-2.84, 0.669], [-2.38, 0.527], [-2.17, 1.013], [-1.937, 1.162], [-1.477, 1.162], [-1.215, 1.018], [-1.008, 0.529], [0.722, 0.529],
          [0.912, 1.013], [1.167, 1.162], [1.644, 1.162], [1.896, 1.014], [2.086, 0.555], [2.232, 0.564], [2.965, 1.317], [2.241, 1.484], [-2.843, 1.469]],
        0.412, PAINT, 0.937),
      front([[0.788, 1.381], [1.151, 1.462], [0.827, 1.988], [0.778, 1.988]], -1.634, 1.775, PAINT),
      side([[-2.84, 1.41], [-2.84, 1.572], [-1.576, 1.789], [-1.576, 1.392]], 0.266, olive, 0.943),
      side([[1.741, 1.412], [1.741, 1.951], [2.229, 1.454]], 0.27, PAINT, 0.942), box(0.711, 0.058, 0.143, 0.391, 1.943, 1.887, color, -0.42),
      box(0.308, 0.259, 0.232, 0.924, 1.501, 2.214, color), ...lamp(0.921, 1.538, 2.324), box(0.129, 0.112, 0.065, 0.911, 1.419, -2.862, RED),
      ...[-0.58, 0.291].flatMap((z) => [tubeX(0.336, 0.184, 0.643, 0.44, z, 16, RUBBER), tubeX(0.207, 0.224, 0.643, 0.44, z, 14, olive),
        tubeX(0.097, 0.245, 0.643, 0.44, z, 10, STEEL), box(0.159, 0.265, 0.153, 0.642, 0.511, z, color)]),
      ...[-1.071, 0.675].map((z) => box(0.055, 0.118, 0.207, 1.007, 1.706, z, color)), box(0.057, 0.073, 1.319, 1.137, 0.742, -0.133, color),
      box(0.029, 0.041, 4.986, 1.14, 1.445, -0.237, color), ...[-0.881, 0.594].map((z) => box(0.068, 0.135, 0.203, 1.136, 0.843, z, olive)),
      ...[-0.361, 0.023, 0.419].map((z) => box(0.114, 0.061, 0.173, 0.949, 1.858, z, color)),
      ...[-2.304, -2.031, -1.743].map((z) => box(0.055, 0.07, 0.184, 1.056, 1.592, z, color)), tubeX(0.114, 0.124, 1.011, 1.651, 1.134, 12, color),
      tubeX(0.088, 0.138, 1.014, 1.651, 1.134, 12, olive), box(0.092, 0.076, 0.146, 1.081, 1.47, 2.047, STEEL),
      box(0.048, 0.241, 0.064, 0.813, 1.485, -2.848, color), box(0.197, 0.111, 0.098, 0.604, 1.519, -2.848, STEEL),
      cyl(0.337, 0.35, 0.065, 16, 0.397, 2.043, 1.251, color), ...scope(0.398, 2.067, 1.623),
      ...[0, 1, 2, 3, 4, 5].map((y) => box(0.473, 0.047, 0.054, 0.404, 1.651 + y * 0.032, -2.688 + y * 0.139, color, -0.22))])];
  const yaw = [cyl(0.379, 0.683, 0.371, 16, 0, 0.248, 0, PAINT), cyl(0.39, 0.394, 0.043, 16, 0, 0.45, 0, olive),
    box(0.374, 0.286, 0.231, 0, 0.196, 0.468, color), tubeZ(0.113, 0.113, 0.363, 0.579, -0.253, 0.177, 12, olive),
    tubeZ(0.083, 0.083, 0.574, 0.591, -0.253, 0.177, 12, LENS), ...mirror([box(0.12, 0.064, 0.154, 0.291, 0.356, 0.288, LENS)])];
  const pitch = [tubeX(0.123, 0.516, 0, 0, 0, 12, STEEL), tubeZ(0.067, 0.049, 0.019, 1.378, 0, 0, 12, STEEL),
    tubeZ(0.111, 0.091, 0.032, 0.369, 0, 0, 14, olive), tubeZ(0.067, 0.067, 1.291, 1.42, 0, 0, 10, DARK), tubeZ(0.027, 0.023, 0, 0.75, 0.2, -0.02, 10, DARK)];
  const doors = [-1, 1].map((s) => ({ x: s * 0.397, y: 2.072, z: 0.944, axis: 'x', open: -1.47, seats: s > 0 ? [0, 3] : [1, 2],
    geo: [cyl(0.309, 0.31, 0.051, 16, 0, 0.021, 0.307, PAINT), box(0.19, 0.043, 0.061, 0, 0.067, 0.398, STEEL)] }));
  return { scheme: { base: [olive], panels: true }, hull, glass: [...spec.glass, ...spec.doorGlass], cabin: spec.cabin, doors, lamps: [0.921, 1.538, 2.404],
    mounts: { 0: { yaw, pitch } }, wheel: truckTyre(0.55, 0.351, { hub: olive, lugs: 24 }) };
}

/**
 * 2S19 Msta-S: T-80 based hull, very large boxy turret with the 152 mm gun (muzzle brake, evacuator), loader's
 * cupola with a Kord, ammunition conveyor door at the rear, stowage boxes.
 */
function howitzerModel(def) {
  const parts = [side([[-3.31, 0.413], [2.834, 0.413], [3.378, 1.063], [1.404, 1.659], [-3.269, 1.659]], 2.237, PAINT),
    side([[-3.344, 1.027], [3.393, 1.029], [3.173, 1.298], [1.357, 1.673], [-3.24, 1.673]], 3.292, PAINT), cyl(0.313, 0.337, 0.256, 14, 0, 1.606, 2.3, SHADE),
    ...scope(0, 1.726, 2.544), ...grilles(0, 1.676, -3.161, -2.491, 1.836), box(2.107, 0.176, 0.092, 0, 0.808, -3.311, SHADE),
    ...mirror([...tracks({ x: 1.38, w: 0.536, zs: [-2.025, -1.364, -0.704, 0.009, 0.869, 1.835], r: 0.326, zRear: -2.831, zFront: 2.846, top: 1.102,
        exposed: true, rollers: [-1.617, -0.293, 1.321] }),
      ...lamp(1.276, 1.368, 2.887), box(0.469, 0.142, 0.622, 1.293, 1.349, 2.682, PAINT, 0.194), box(0.378, 0.074, 0.776, 1.416, 1.683, -2.668, SHADE),
      box(0.143, 0.117, 0.115, 1.413, 1.349, -3.321, RED), box(0.104, 0.157, 0.204, 0.759, 0.677, -3.303, STEEL),
      box(0.071, 0.091, 2.944, 1.594, 1.663, -0.551, SHADE)])];
  for (const s of [-1, 1]) {
    for (let j = 0; j < 4; j++) {
      const z = -2.832 + j * 1.433;
      parts.push(box(0.087, 0.431, 1.407, s * 1.665, 1.125, z + 0.703, PAINT), box(0.104, 0.053, 1.417, s * 1.668, 1.362, z + 0.703, PALE_OLIVE));
      for (const y of [0.99, 1.282]) parts.push(tubeX(0.049, 0.082, s * 1.724, y, z + 0.048, 7, SHADE));
    }
  }
  const yaw = [cyl(1.279, 1.31, 0.205, 24, 0, -0.613, 0, DARK),
    loft([[-1.491, -1.985], [-1.478, 1.48], [-1.188, 1.819], [1.188, 1.819], [1.478, 1.48], [1.491, -1.985]],
      [[-1.443, -1.967], [-1.428, 1.116], [-1.151, 1.435], [1.151, 1.435], [1.428, 1.116], [1.443, -1.967]], 'top', -0.542, 0.329, PAINT),
    loft([[-1.443, -1.967], [-1.428, 1.116], [-1.151, 1.435], [1.151, 1.435], [1.428, 1.116], [1.443, -1.967]],
      [[-1.168, -1.913], [-1.156, 0.918], [-0.967, 1.122], [0.967, 1.122], [1.156, 0.918], [1.168, -1.913]], 'top', 0.329, 0.888, PAINT),
    box(0.662, 0.751, 0.376, 0, 0.111, 1.531, SHADE), box(2.255, 0.06, 2.912, 0, 0.891, -0.367, SHADE), ...grilles(0, 0.934, -1.661, -0.293, 1.124),
    ...cupola(-0.8, 0.972, -0.751, 0.32), ...cupola(0.575, 0.936, -0.166, 0.284), box(0.523, 0.731, 0.173, 0, -0.037, -2.029, SHADE),
    box(0.336, 0.806, 0.217, 0, 0.366, -2.185, PAINT), box(0.45, 0.248, 1.644, 0, 0.658, -2.337, SHADE, -0.493)];
  for (let i = 0; i < 9; i++) yaw.push(box(0.471, 0.071, 0.083, 0, 1.092 - i * 0.083, -1.736 - i * 0.153, PALE_OLIVE, -0.493));
  for (const s of [-1, 1]) {
    yaw.push(box(0.065, 0.509, 0.554, s * 1.479, -0.084, -0.145, SHADE), box(0.05, 0.454, 0.501, s * 1.516, -0.084, -0.145, PAINT),
      box(0.068, 0.049, 0.142, s * 1.543, -0.046, -0.274, STEEL), box(0.069, 0.431, 0.672, s * 1.477, -0.144, 1.035, PAINT),
      box(0.058, 0.372, 0.338, s * 1.472, -0.087, -1.431, SHADE), box(0.123, 0.312, 0.321, s * 1.214, 0.479, 0.761, PAINT),
      box(0.079, 0.087, 0.209, s * 1.281, 0.558, 0.761, LENS), box(0.784, 0.509, 0.104, s * 0.817, -0.147, -2.004, PAINT),
      box(0.641, 0.078, 0.086, s * 0.817, 0.094, -2.074, STEEL));
    yaw.push(box(0.064, 0.068, 1.642, s * 1.12, 0.914, -0.758, PALE_OLIVE), box(0.646, 0.052, 0.251, s * 0.736, 0.896, 0.683, PALE_OLIVE),
      box(0.341, 0.062, 0.093, s * 0.736, 0.929, 0.733, STEEL), box(0.078, 0.153, 0.119, s * 1.49, -0.251, 0.841, SHADE),
      box(0.078, 0.153, 0.119, s * 1.49, -0.251, 1.192, SHADE));
    for (let j = 0; j < 4; j++) yaw.push(box(0.072, 0.091, 0.107, s * 1.495, 0.156, 1.289 - j * 0.834, STEEL));
    for (let j = 0; j < 3; j++) yaw.push(tubeZ(0.064, 0.067, 1.481, 1.853, s * (0.713 + 0.156 * j), -0.164, 8, SHADE));
  }
  const barrel = def.mounts[0].barrel;
  const pitch = [tubeX(0.314, 0.659, 0, 0, 0, 14, SHADE), box(0.441, 0.356, 0.931, 0, 0, 0.355, PAINT),
    tubeZ(0.153, 0.109, 0.713, barrel - 0.513, 0, 0, 16, PAINT), tubeZ(0.179, 0.169, barrel * 0.515, barrel * 0.64, 0, 0, 14, PALE_OLIVE),
    tubeZ(0.143, 0.204, barrel - 0.645, barrel - 0.451, 0, 0, 12, SHADE), tubeZ(0.208, 0.199, barrel - 0.455, barrel - 0.009, 0, 0, 12, PAINT),
    tubeZ(0.13, 0.134, barrel - 0.021, barrel, 0, 0, 12, RUBBER)];
  for (let i = 0; i < 3; i++) pitch.push(box(0.406, 0.134, 0.077, 0, 0, barrel - 0.101 - i * 0.13, DARK));
  const hmg2 = hmg(def.mounts[1].barrel - 0.6);
  return { scheme: GREEN_SCHEME, hull: parts, lamps: [1.276, 1.368, 2.97], mounts: { 0: { yaw, pitch }, 1: hmg2 } };
}

/**
 * ZSU-23-4 Shilka: light tracked hull with six road wheels, large flat-sided turret with four 23 mm guns in a
 * mantlet, Tobol radar dish on its mast at the turret rear, ammunition boxes and sight.
 */
function spaagModel(def) {
  const parts = [side([[-3.171, 0.441], [2.673, 0.441], [3.282, 0.929], [2.449, 1.53], [-3.087, 1.53]], 2.146, PAINT),
    side([[-3.18, 0.986], [3.182, 0.992], [2.384, 1.541], [-2.779, 1.541]], 2.928, PAINT), ...grilles(0, 1.547, -2.735, -1.618, 1.427),
    cyl(0.302, 0.335, 0.115, 12, 0.5, 1.528, 2.3, SHADE), ...scope(0.5, 1.619, 2.496),
    ...mirror([...tracks({ x: 1.22, w: 0.389, zs: [-2.198, -1.312, -0.57, 0.196, 0.938, 1.687], r: 0.337, zRear: -2.829, zFront: 2.757, top: 0.985,
        exposed: true }),
      box(0.388, 0.08, 6.154, 1.294, 1.018, 0.01, SHADE), box(0.32, 0.119, 0.824, 1.162, 1.474, 1.944, PAINT), ...lamp(1.059, 1.179, 2.944),
      box(0.216, 0.163, 0.224, 1.059, 1.123, 2.899, SHADE), tubeX(0.189, 0.424, 1.205, 0.981, -3.167, 12, SHADE),
      box(0.094, 0.235, 0.641, 1.447, 1.257, -1.431, PALE_OLIVE), box(0.083, 0.166, 0.519, 1.49, 1.258, -1.431, SHADE),
      box(0.044, 0.066, 0.311, 1.53, 1.269, -1.431, STEEL)])];
  const yaw = [cyl(1.332, 1.369, 0.129, 24, 0, -0.411, 0, SHADE),
    top([[-1.35, -1.534], [-1.376, 0.309], [-0.811, 1.242], [-0.491, 1.242], [-0.491, 0.306], [0.491, 0.306], [0.491, 1.242], [0.811, 1.242], [1.376, 0.309],
        [1.35, -1.534]],
      -0.364, 0.625, PAINT, 0.926),
    box(1.011, 0.083, 1.245, 0, -0.316, 0.817, DARK), box(2.086, 0.106, 1.553, 0, 0.263, -0.589, PAINT), ...cupola(-0.483, 0.351, -0.302, 0.331),
    box(0.55, 0.245, 0.68, 0.466, 0.333, -0.327, SHADE), box(0.397, 0.114, 0.121, 0.466, 0.362, 0.032, LENS), box(0.459, 0.309, 0.414, 0, 0.359, -1.289, SHADE),
    cyl(0.142, 0.201, 0.368, 10, 0, 0.639, -1.289, STEEL), cyl(0.012, 0.021, 1.464, 6, 0.772, 1.001, -1.003, DARK)];
  for (const s of [-1, 1]) {
    parts.push(box(0.067, 0.323, 0.906, s * 1.469, 1.273, 0.861, SHADE), box(0.064, 0.278, 0.794, s * 1.493, 1.276, 0.861, PAINT),
      box(0.036, 0.047, 0.217, s * 1.537, 1.33, 0.861, STEEL), box(0.051, 0.269, 0.452, s * 1.47, 1.291, 1.886, PALE_OLIVE),
      box(0.073, 0.037, 3.395, s * 1.451, 1.482, -0.627, SHADE));
    for (let j = 0; j < 5; j++) parts.push(box(0.069, 0.116, 0.053, s * 1.501, 1.452, -2.244 + j * 0.796, STEEL));
    yaw.push(side([[0.051, -0.258], [1.742, -0.241], [1.391, 0.221], [0.041, 0.273]], 0.709, PAINT, s * 0.804),
      tubeX(0.246, 0.169, s * 0.498, 0.04, 0.72, 14, SHADE), box(0.108, 0.416, 1.644, s * 1.329, -0.018, -0.531, SHADE),
      box(0.071, 0.332, 0.521, s * 1.399, -0.01, -0.674, PAINT), box(0.524, 0.311, 0.113, s * 0.855, -0.033, -1.494, PALE_OLIVE));
    for (let j = 0; j < 4; j++) yaw.push(box(0.063, 0.121, 0.073, s * 1.405, 0.051, 0.137 - j * 0.463, STEEL));
  }
  const pitch = [tubeX(0.272, 1.032, 0, 0, 0, 16, STEEL),
    side([[-0.224, -0.203], [0.674, -0.196], [0.817, 0.149], [0.571, 0.291], [-0.182, 0.29]], 0.877, SHADE)];
  for (const [x, y] of def.mounts[0].muzzles) {
    const barrel = def.mounts[0].barrel;
    pitch.push(tubeZ(0.099, 0.093, 0.504, 0.869, x, y, 12, DARK), tubeZ(0.086, 0.071, 0.787, 1.097, x, y, 10, PAINT),
      tubeZ(0.042, 0.035, 1.061, barrel, x, y, 9, STEEL), tubeZ(0.051, 0.054, barrel - 0.126, barrel - 0.002, x, y, 9, DARK),
      tubeZ(0.056, 0.056, 1.524, 1.592, x, y, 9, SHADE));
  }
  const geos = [box(0.211, 0.667, 0.183, 0, -0.286, 0, STEEL), tubeX(0.088, 1.076, 0, -0.26, 0, 10, SHADE), tubeZ(0.389, 0.582, -0.228, 0.081, 0, 0, 20, PAINT),
    tubeZ(0.593, 0.593, 0.062, 0.135, 0, 0, 20, SHADE), tubeZ(0.539, 0.539, 0.123, 0.149, 0, 0, 20, 0x767960), tubeZ(0.034, 0.025, 0.12, 0.443, 0, 0, 8, DARK),
    tubeZ(0.088, 0.069, 0.419, 0.511, 0, 0, 10, STEEL)];
  for (const s of [-1, 1]) geos.push(box(0.073, 0.607, 0.106, s * 0.31, -0.417, -0.025, SHADE, 0, 0, -s * 0.575));
  return { scheme: GREEN_SCHEME, hull: parts, lamps: [1.059, 1.179, 3.025], mounts: { 0: { yaw, pitch } },
    spinners: [{ mount: 0, pos: [0, 1.384, -1.289], rate: 1.45, geos }] };
}

/** A tank gun or a 30 mm cannon, length from the mount. */
function cannon(def, tank) {
  const barrel = def.mounts[0].barrel, r0 = tank ? 0.103 : 0.037;
  const parts = [tubeX(tank ? 0.209 : 0.138, tank ? 0.574 : 0.374, 0, 0, 0, 12, SHADE), tubeZ(r0 * 1.49, r0, 0.048, 0.681, 0, 0, 12, PAINT),
    tubeZ(r0, r0 * 0.865, 0.65, barrel - 0.045, 0, 0, 12, SHADE), tubeZ(r0 * 1.11, r0 * 1.11, barrel - 0.128, barrel - 0.006, 0, 0, 12, STEEL),
    tubeZ(r0 * 0.75, r0 * 0.75, barrel - 0.01, barrel, 0, 0, 10, 0x121414)];
  if (tank) {
    parts.push(tubeZ(0.132, 0.129, barrel * 0.54, barrel * 0.71, 0, 0, 12, PAINT), box(0.092, 0.084, 0.175, 0, 0.099, barrel - 0.135, SHADE));
    for (const z0 of [0.22, 0.38, 0.53, 0.714, 0.857]) parts.push(tubeZ(0.111, 0.111, barrel * z0 - 0.029, barrel * z0 + 0.023, 0, 0, 12, STEEL));
  }
  return parts;
}

/**
 * The two main battle tanks: `ht` with explosive reactive armour blocks, `mbt` with the wedge turret and slat
 * sides.
 */
function tankModel(def) {
  const isHt = def.key === 'ht', [hw, , z] = def.half, y = def.ride + def.half[1], x = Math.abs(def.wheels[0].pos[0]), size = isHt ? 2.16 : 1.99,
    zs = Array.from({ length: 6 }, (_, i) => (i / 2.5 - 1) * size);
  const parts = [side([[-z + 0.16, 0.45], [z - 0.56, 0.45], [z, 1.01], [z - 1.15, y - 0.06], [-z + 0.04, y - 0.06]], 2.33, PAINT),
    side([[-z, 0.98], [z, 1.015], [z - 0.29, 1.29], [z - 1.48, y - 0.015], [-z + 0.09, y - 0.015]], hw * 2, PAINT),
    box(2.21, 0.26, 0.162, 0, 0.812, z - 0.209, SHADE, 0.68), ...grilles(0, y, -z + 0.17, -z + 1.27, 1.94),
    ...mirror([...tracks({ x, w: 0.565, exposed: true, zs, r: isHt ? 0.382 : 0.357, zRear: 0.58 - z, zFront: z - 0.59, top: 1.037, rollers: [-1.65, 0, 1.65] }),
      ...lamp(0.831, 1.203, z - 0.145), box(0.196, 0.166, 0.152, 0.831, 1.118, z - 0.193, SHADE), box(0.533, 0.125, 2.64, x, y - 0.059, -z + 1.47, SHADE),
      ...[0, 1, 2].map((z3) => box(0.479, 0.04, 0.769, x, y + 0.014, -z + 0.625 + z3 * 0.831, PAINT)), box(0.546, 0.214, 0.704, x, 1.209, z - 0.501, PAINT),
      box(0.555, 0.046, 0.633, x, 1.328, z - 0.493, PALE_OLIVE), box(0.19, 0.102, 0.094, x, 1.223, -z, RED)])];
  for (const s of [-1, 1]) {
    const z3 = isHt ? -z + 0.31 : -1.38, size2 = isHt ? 7 : 6, step = (z - 0.357 - z3) / size2;
    for (let j = 0; j < size2; j++) {
      const z4 = z3 + j * step, z5 = z4 + step - 0.019, z6 = (z4 + z5) / 2;
      const pts = isHt ? [[z4, 0.849], [z5, 0.849], [z5, 1.356], [z4, 1.356]] : [[z4, 0.7], [z6, 0.586], [z5, 0.701], [z5, 1.354], [z4, 1.354]];
      parts.push(side(pts, 0.091, PAINT, s * (hw + 0.045)), box(0.067, 0.176, 0.053, s * (hw + 0.096), 1.182, z4 + 0.027, STEEL),
        box(0.067, 0.048, 0.138, s * (hw + 0.108), 1.302, z4 + 0.053, SHADE));
      if (!isHt) parts.push(box(0.052, 0.289, step - 0.045, s * (hw + 0.096), 1.146, z6, PALE_OLIVE));
      else for (let k = -1; k <= 1; k++) parts.push(tubeX(0.017, 0.039, s * (hw + 0.095), 1.278, z6 + k * 0.225, 5, DARK));
    }
    if (!isHt) {
      for (let j = 0; j < 8; j++) parts.push(box(0.054, 0.033, z - 1.32, s * (hw + 0.115), 0.826 + 0.073 * j, (-z - 1.38) / 2, STEEL));
      for (const z4 of [-1.41, -2.319, -3.23]) parts.push(box(0.183, 0.592, 0.064, s * (hw + 0.053), 1.091, z4, SHADE));
    }
    parts.push(tubeX(0.27, 0.876, s * 0.566, y - 0.039, -z - 0.068, 16, PAINT), box(0.748, 0.235, 0.381, s * 0.566, y - 0.249, -z + 0.013, SHADE));
    for (const x2 of [0.298, 0.859]) parts.push(tubeX(0.281, 0.045, s * x2, y - 0.039, -z - 0.068, 16, STEEL));
    parts.push(...eraGrid(3, 3, 0.938, 0.866, s * 0.5, 1.436, z - 0.706, 0.297, 0.083), box(0.085, 0.125, 0.195, s * 0.965, 1.016, z - 0.076, STEEL),
      box(0.089, 0.134, 0.217, s * 0.984, 0.772, -z + 0.037, STEEL));
    for (let j = 0; j < 6; j++) parts.push(box(0.889, 0.039, 0.084, s * 0.612, 0.778 + j * 0.063, -z + 0.023, SHADE));
    for (let j = 0; j < 3; j++) {
      const z4 = z - 0.796 - j * 0.796;
      parts.push(box(0.475, 0.052, 0.604, s * x, y - 0.036, z4 - 0.665, SHADE), box(0.396, 0.028, 0.557, s * x, y - 0.002, z4 - 0.665, PAINT));
    }
  }
  parts.push(cyl(0.317, 0.338, 0.095, 14, 0, y - 0.04, def.seats[0].pos[2], SHADE));
  const y0 = y - def.ride - def.mounts[0].pos[1], yaw = [cyl(1.14, 1.23, 0.13, 24, 0, y0 + 0.023, 0, DARK)];
  if (isHt) {
    yaw.push(cyl(1.14, 1.323, 0.51, 18, 0, y0 + 0.313, -0.139, PAINT), cyl(0.936, 1.14, 0.119, 18, 0, y0 + 0.612, -0.139, SHADE),
      tubeX(0.231, 2.003, 0, 0.143, -1.417, 14, PAINT));
    for (const s of [-1, 1]) {
      yaw.push(...bin(s * 0.722, 0.026, -1.041, 0.584, 0.436, 0.534), tubeX(0.247, 0.069, s * 0.987, 0.143, -1.417, 14, SHADE),
        tubeX(0.119, 0.077, s * 1.009, 0.143, -1.417, 8, STEEL));
      for (let j = 0; j < 6; j++) {
        const ry = s * (0.247 + j * 0.243);
        for (let k = 0; k < 2; k++) {
          yaw.push(box(0.332, 0.186, 0.351, 1.33 * Math.sin(ry), -0.143 + k * 0.203, 1.33 * Math.cos(ry) - 0.096, k ? PALE_OLIVE : PAINT, 0, ry));
        }
      }
    }
    for (let i = -1; i <= 1; i++) for (let j = 0; j < 4; j++) yaw.push(box(0.206, 0.105, 0.234, i * 0.216, 0.263 - j * 0.02, 0.293 + j * 0.243, PAINT, 0.093));
  } else {
    yaw.push(top([[-0.398, 1.452], [-1.546, 0.426], [-1.169, -0.762], [-0.903, -1.918], [0.903, -1.918], [1.169, -0.762], [1.546, 0.426], [0.398, 1.452]],
        y0 + 0.057, 0.6, PAINT, 0.823, [0, -0.032]),
      ...bin(0, 0.004, -1.924, 1.902, 0.494, 0.543));
    for (const s of [-1, 1]) {
      for (let j = 0; j < 5; j++) {
        const xb = s * (0.442 + j * 0.239), zb = 1.396 - j * 0.213;
        for (const s2 of [-1, 1]) {
          const box2 = box(0.31, 0.304, 0.353, 0, 0, 0, s2 > 0 ? PALE_OLIVE : SHADE);
          yaw.push(box2.rotateX(s2 * -0.519).rotateY(s * 0.727).translate(xb, s2 * 0.119 - 0.032, zb));
        }
      }
      yaw.push(box(0.235, 0.257, 0.258, s * 0.791, 0.246, 0.797, SHADE), box(0.185, 0.093, 0.049, s * 0.791, 0.304, 0.934, LENS));
      for (let j = 0; j < 4; j++) {
        const x2 = s * (1.322 - j * 0.109), z3 = -0.173 - j * 0.419;
        yaw.push(box(0.419, 0.492, 0.399, x2, -0.029, z3, PAINT, 0, s * 0.234), box(0.429, 0.041, 0.412, x2, 0.227, z3, SHADE, 0, s * 0.234));
      }
    }
  }
  const y2 = isHt ? y0 + 0.67 : y0 + 0.657, mount = def.mounts[2], z2 = mount.pos[2] - def.mounts[0].pos[2];
  yaw.push(...cupola(mount.pos[0], y2 + 0.039, z2, 0.339), ...cupola(0.486, y2 + 0.027, -0.193, 0.306),
    box(0.326, 0.314, 0.347, 0.539, y2 + 0.091, 0.421, SHADE), box(0.239, 0.121, 0.039, 0.539, y2 + 0.131, 0.601, 0x354c52),
    cyl(0.056, 0.076, 0.246, 7, 0.709, y2 + 0.073, -0.779, STEEL), cyl(0.009, 0.016, 1.297, 5, 0.709, y2 + 0.807, -0.779, DARK));
  for (const s of [-1, 1]) {
    yaw.push(box(0.102, 0.138, 0.121, s * 0.843, y2 + 0.021, -0.443, SHADE), box(0.101, 0.063, 0.083, s * 0.843, y2 + 0.076, -0.372, LENS));
  }
  if (!isHt) for (let i = 0; i < 5; i++) yaw.push(box(1.78, 0.028, 0.058, 0, -0.181 + i * 0.084, -2.196, STEEL));
  const mount2 = { yaw: [box(0.12, 0.3, 0.12, 0, -0.15, 0, DARK), box(0.22, 0.06, 0.22, 0, -0.02, 0, STEEL)],
    pitch: [box(0.134, 0.147, 0.549, 0, 0, 0.054, DARK), box(0.221, 0.235, 0.28, 0.149, -0.043, 0.056, SHADE),
      tubeZ(0.028, 0.022, 0.294, mount.barrel, 0, 0, 8, STEEL)] };
  if (!isHt) {
    mount2.yaw.push(box(0.392, 0.414, 0.36, 0, 0.012, -0.134, PAINT), box(0.31, 0.113, 0.036, 0, 0.096, 0.055, LENS),
      cyl(0.112, 0.144, 0.139, 8, 0, 0.257, -0.134, SHADE));
  }
  return { scheme: GREEN_SCHEME, hull: parts, lamps: [0.831, 1.203, z - 0.05], mounts: { 0: { yaw, pitch: cannon(def, true) }, 2: mount2 } };
}

/** Two-man autocannon turret with the missile tube on its roof; `wedge` adds the angled cheek plates. */
function autocannonTurret(def, wedge) {
  const parts = [cyl(0.957, 1.017, 0.158, 20, 0, -0.38, 0, SHADE), cyl(0.786, 0.982, 0.514, 20, 0, -0.128, 0, PAINT),
    cyl(0.797, 0.797, 0.038, 20, 0, 0.139, 0, PALE_OLIVE), ...cupola(-0.404, 0.185, -0.136, 0.282), cyl(0.266, 0.288, 0.055, 12, 0.383, 0.171, -0.154, SHADE),
    box(0.217, 0.185, 0.242, 0.43, 0.214, 0.234, PAINT), box(0.166, 0.083, 0.029, 0.43, 0.257, 0.359, LENS), box(0.164, 0.277, 0.24, 0, 0.257, 0.019, SHADE),
    tubeX(0.088, 0.267, 0, 0.379, 0.042, 10, DARK), box(0.193, 0.125, 0.523, 0, 0.412, 0.055, STEEL), tubeZ(0.091, 0.091, -0.66, 0.706, 0, 0.528, 12, PAINT)];
  for (const z0 of [-0.63, -0.17, 0.253, 0.655]) parts.push(tubeZ(0.103, 0.103, z0, z0 + 0.062, 0, 0.528, 12, SHADE));
  if (wedge) {
    parts.push(top([[-0.214, 0.989], [-0.77, 0.263], [-0.851, -0.595], [-0.539, -1.139], [0.539, -1.139], [0.851, -0.595], [0.77, 0.263], [0.214, 0.989]],
      -0.314, 0.419, PAINT, 0.825, [0, -0.156]));
  }
  for (const s of [-1, 1]) {
    parts.push(box(0.191, 0.208, 0.514, s * 0.832, -0.126, -0.242, SHADE));
    for (let j = 0; j < 3; j++) parts.push(cyl(0.054, 0.054, 0.315, 7, s * 0.879, -0.046, 0.096 - j * 0.154, STEEL, 0.581, 0, -s * 0.322));
  }
  return { yaw: parts, pitch: cannon(def, false) };
}

/** CAV-90: 8×8 boat hull with side doors, the autocannon turret and a roof missile. */
function ifvModel(def) {
  const parts = [side([[-3.728, 0.727], [-3.69, 1.528], [-0.374, 1.528], [-0.374, 0.597], [-2.973, 0.597]], 2.036, SHADE),
    side([[0.408, 0.597], [0.408, 1.528], [3.78, 1.528], [2.73, 0.597]], 2.036, SHADE), box(2.071, 0.137, 0.882, 0, 0.663, 0.014, SHADE),
    side([[1.849, 1.425], [3.78, 1.517], [1.849, 2.149]], 2.374, PAINT), box(2.413, 0.144, 5.506, 0, 2.077, -0.889, PAINT),
    box(2.51, 0.716, 0.162, 0, 1.74, -3.606, PAINT), side([[1.812, 2.033], [1.812, 2.143], [2.703, 2.14], [3.106, 1.769], [2.791, 1.789]], 1.872, PAINT),
    cyl(0.308, 0.341, 0.109, 12, 0.55, 2.107, 2.6, SHADE), box(2.101, 0.07, 0.344, 0, 1.585, 3.514, SHADE, 0.315), ...grilles(0, 2.154, -3.309, -2.021, 1.805)];
  const doors = [];
  for (const x of [-1, 1]) {
    for (const [z0, z1] of [[-3.656, -0.372], [0.402, 1.891]]) {
      parts.push(front([[x * 0.914, 1.303], [x * 1.438, 1.403], [x * 1.437, 1.533], [x * 1.172, 2.149], [x * 0.924, 2.149]], z0, z1, PAINT));
    }
    parts.push(side([[-0.493, 0.703], [-0.208, 0.703], [-0.393, 1.419], [-0.493, 1.419]], 0.417, SHADE, x * 1.163),
      side([[0.218, 0.703], [0.493, 0.703], [0.493, 1.419], [0.383, 1.419]], 0.417, SHADE, x * 1.163), box(0.424, 0.124, 0.857, x * 1.173, 0.676, 0.013, SHADE),
      box(0.229, 0.143, 0.872, x * 1.111, 2.061, 0, PAINT), side([[1.824, 1.331], [2.964, 1.342], [3.758, 1.512], [1.824, 1.583]], 0.386, PAINT, x * 1.221),
      ...lamp(x * 1.074, 1.669, 3.329), box(0.127, 0.127, 0.131, x * 1.074, 1.609, 3.329, SHADE),
      tubeZ(0.173, 0.173, -3.786, -3.505, x * 0.861, 0.931, 12, STEEL), tubeZ(0.12, 0.12, -3.801, -3.755, x * 0.861, 0.931, 12, DARK),
      box(0.466, 0.077, 0.511, x * 0.548, 2.128, 2.445, SHADE), ...scope(x * 0.548, 2.169, 2.763));
    parts.push(box(0.125, 0.128, 0.256, x * 1.259, 1.794, -3.175, SHADE), box(0.284, 0.137, 0.092, x * 0.923, 1.496, -3.716, SHADE),
      box(0.205, 0.079, 0.032, x * 0.923, 1.502, -3.777, RED), box(0.364, 0.215, 0.416, x * 0.692, 1.174, -3.596, PAINT),
      box(0.057, 0.055, 1.587, x * 1.295, 1.883, -2.598, STEEL));
    for (const z of [-0.846, -1.618]) parts.push(box(0.584, 0.062, 0.632, x * 0.562, 2.17, z, PAINT), box(0.153, 0.058, 0.042, x * 0.562, 2.209, z, STEEL));
    for (const z of [-0.72, -1.358, 1.432]) parts.push(box(0.073, 0.077, 0.174, x * 1.268, 1.967, z, LENS));
    for (const z of [-3.372, -1.7, 1.696]) {
      parts.push(side([[z - 0.31, 1.414], [z - 0.099, 1.081], [z + 0.102, 1.081], [z + 0.3, 1.414]], 0.406, PAINT, x * 1.213));
    }
    doors.push({ x: x * 1.391, y: 0.723, z: 0.398, axis: 'y', open: -x * 1.32,
      geo: [side([[-0.815, 0.701], [-0.634, 0], [-0.152, 0], [0, 0.701]], 0.099, PAINT), box(0.114, 0.058, 0.396, 0, 0.109, -0.392, STEEL),
        box(0.081, 0.667, 0.805, -x * 0.103, 0.986, -0.401, PAINT, 0, 0, x * 0.363), box(0.052, 0.084, 0.163, -x * 0.139, 1.202, -0.407, LENS),
        box(0.065, 0.045, 0.16, -x * 0.053, 0.919, -0.639, STEEL)] });
  }
  for (const z of new Set(def.wheels.map((wheel) => wheel.pos[2]))) {
    parts.push(tubeX(0.112, 2.62, 0, 0.64, z, 10, DARK), tubeX(0.203, 0.5, 0, 0.646, z, 10, STEEL));
  }
  return { scheme: GREEN_SCHEME, hull: parts, doors, lamps: [1.074, 1.669, 3.411], wheel: truckTyre(def.wheelRadius, 0.419, { lugs: 24 }),
    mounts: { 0: autocannonTurret(def, true) } };
}

/** TCM-2: low tracked hull with a ribbed upper glacis, two-man autocannon turret and rear troop doors. */
function heavyIfvModel(def) {
  const parts = [side([[1.552, 0.446], [2.521, 0.446], [3.417, 1.335], [1.552, 1.642]], 2.631, PAINT), box(2.726, 0.104, 5.003, 0, 1.596, -0.843, PAINT),
    box(2.173, 0.194, 5.127, 0, 0.493, -0.738, SHADE), box(2.672, 0.061, 0.393, 0, 1.358, 3.212, SHADE, 0.165),
    cyl(0.316, 0.346, 0.143, 12, 0.55, 1.587, 2.3, PAINT), cyl(0.271, 0.297, 0.062, 12, 0.55, 1.661, 1.468, SHADE),
    ...grilles(-0.611, 1.657, 0.788, 1.541, 1.034)];
  const doors = [];
  for (let i = 0; i < 5; i++) parts.push(box(2.256, 0.044, 0.051, 0, 1.432 + i * 0.041, 2.944 - i * 0.249, PALE_OLIVE, 0.163));
  for (const x of [-1, 1]) {
    parts.push(...tracks({ x: x * 1.27, w: 0.431, zs: [-2.144, -1.385, -0.602, 0.057, 0.709, 1.363], r: 0.304, zRear: -2.903, zFront: 2.228, top: 1.019,
        front: true, rollers: [-1.824, -0.896, 0.396], exposed: true }),
      box(0.144, 1.13, 4.971, x * 1.021, 1.006, -0.861, PAINT), box(0.514, 0.378, 5.003, x * 1.239, 1.399, -0.844, PAINT), ...lamp(x * 1.209, 1.435, 3.132),
      box(0.164, 0.134, 0.199, x * 1.209, 1.39, 3.115, SHADE), box(0.157, 0.138, 0.083, x * 1.156, 1.38, -3.352, RED),
      box(0.505, 0.076, 0.615, x * 1.231, 1.57, 1.892, PAINT), box(0.308, 0.058, 0.153, x * 1.231, 1.614, 1.86, SHADE),
      box(0.638, 0.046, 0.813, x * 0.429, 1.657, -2.737, PAINT), box(0.146, 0.05, 0.071, x * 0.429, 1.693, -2.833, STEEL));
    for (let j = 0; j < 4; j++) {
      const z = -3.316 + j * 1.497;
      parts.push(side([[z, 0.928], [z + 1.283, 0.928], [z + 1.476, 1.127], [z + 1.31, 1.331], [z, 1.331]], 0.098, PAINT, x * 1.478));
      for (const y of [1.036, 1.167, 1.265]) parts.push(box(0.041, 0.034, 1.348, x * 1.528, y, z + 0.688, PALE_OLIVE));
      parts.push(box(0.079, 0.103, 0.088, x * 1.521, 1.317, z + 0.064, STEEL));
    }
    for (const z of [-2.764, -1.898, -1.084]) parts.push(box(0.092, 0.114, 0.203, x * 1.469, 1.475, z, SHADE));
    doors.push({ x: x * 0.98, y: 0.537, z: -3.342, axis: 'y', open: -x * 1.55,
      geo: [box(0.952, 1.011, 0.121, -x * 0.485, 0.503, -0.041, PAINT), box(0.82, 0.859, 0.117, -x * 0.484, 0.507, -0.119, SHADE),
        box(0.752, 0.791, 0.069, -x * 0.482, 0.512, -0.163, PAINT), box(0.183, 0.076, 0.059, -x * 0.486, 0.783, -0.201, LENS),
        box(0.065, 0.157, 0.072, -x * 0.809, 0.432, -0.209, STEEL), ...[0.18, 0.747].map((y) => box(0.133, 0.098, 0.176, 0, y, -0.041, STEEL))] });
  }
  return { scheme: GREEN_SCHEME, hull: parts, doors, lamps: [1.209, 1.435, 3.218], mounts: { 0: autocannonTurret(def, false) } };
}

export const ARMOUR_MODELS = {
  mbt: tankModel, ht: tankModel, lt: ltModel, apc: ifvModel, ifv: heavyIfvModel, cev: cevModel, ifv2: ifv2Model, brdm: brdmModel,
  howitzer: howitzerModel, spaag: spaagModel,
};

export { gun, smokeBank, cupola, scope, hmg, grilles, lamp };
