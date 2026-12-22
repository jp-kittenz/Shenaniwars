import * as THREE from 'three';
import { box, top, star, tubeX, RUBBER, STEEL, DARK, cyl, PAINT, mirror, paint, GLASS, sphere, tubeZ } from './kit.js';
import { halfWidthAt, airfoil, smallRotor, rotor, FLOOR, COCKPIT } from './aerokit.js';

/**
 * Parts shared by several aircraft: undercarriage legs, rotor heads, noses, side numbers and wing markings.
 */

/** Painted side number following the skin, both sides (seven-segment digits). */
export function sideNumber(st, sq, digits, y, z, h, color) {
  // the seven strokes: centre z, centre y, length, height (in stroke heights)
  const strokes = [[0, 2, 2, 0.36], [-0.85, 1, 0.36, 2], [-0.85, -1, 0.36, 2], [0, -2, 2, 0.36], [0.85, -1, 0.36, 2], [0.85, 1, 0.36, 2], [0, 0, 2, 0.36]];
  const lit = { 0: '012345', 1: '12', 2: '01643', 3: '01623' }, parts = [];
  for (const s of [-1, 1]) for (let j = 0; j < digits.length; j++) for (const k of lit[digits[j]]) {
    const [dz, dy, len, tall] = strokes[k];
    const bar = box(0.016, tall * h, len * h, 0, y + dy * h, z + s * ((0.5 - j) * 2.83 + dz) * h, color), position = bar.attributes.position;
    for (let m = 0; m < position.count; m++) position.setX(m, position.getX(m) + s * (halfWidthAt(st, position.getZ(m), position.getY(m), sq) + 0.003));
    bar.computeVertexNormals();
    parts.push(bar);
  }
  return parts;
}

/** A star painted on the wing, wrapped over its section. */
export function wingStar(w, x, r, color) {
  const span = (x - w.x0) / (w.x1 - w.x0);
  const zStar = w.le0 + span * (w.le1 - w.le0) - 0.39 * (w.c0 + span * (w.c1 - w.c0));
  const section = airfoil(0, 1, 0, 1), mark = top(star(r, x, zStar), -0.02, 0.03, color), position = mark.attributes.position;
  for (let i = 0; i < position.count; i++) {
    // height of the skin under this vertex: along the span, then along the chord
    const t = (position.getX(i) - w.x0) / (w.x1 - w.x0), chord = w.c0 + t * (w.c1 - w.c0), c = (w.le0 + t * (w.le1 - w.le0) - position.getZ(i)) / chord,
      k = section.findIndex(([zc]) => -zc >= c), [za, ya] = section[k - 1], [zb, yb] = section[k], skin = ya + (yb - ya) * (-c - za) / (zb - za);
    position.setY(i, position.getY(i) + w.y0 + t * (w.y1 - w.y0) + skin * (w.t0 * w.c0 * (1 - t) + w.t1 * w.c1 * t));
  }
  mark.computeVertexNormals();
  return mark;
}

/** Main and nose undercarriage legs with their doors, one per wheel of the definition. */
export function gearLegs(def, yNose, yMain) {
  const parts = [];
  for (const { x, z, steer } of def.wheels) {
    const y = steer ? yNose : yMain, wr = def.wheelRadius, x2 = Math.sign(x) || 1, h = y - wr;
    parts.push(tubeX(wr, 0.226, x, wr, z, 16, RUBBER), tubeX(0.57 * wr, 0.251, x, wr, z, 14, STEEL), tubeX(0.26 * wr, 0.275, x, wr, z, 10, DARK),
      cyl(0.064, 0.049, h, 10, x, wr + h / 2, z, STEEL), cyl(0.098, 0.084, h * 0.53, 10, x, y - h * 0.255, z, DARK),
      box(0.29, 0.103, 0.57, x, y - 0.032, z, STEEL), box(0.052, h * 0.41, 0.526, x + x2 * 0.126, y - h * 0.229, z, PAINT),
      box(0.07, h * 0.658, 0.069, x, y - h * 0.272, z - 0.225, STEEL, -0.46));
  }
  return parts;
}

/** Masts, hubs and gearboxes of the main and tail rotor. */
export function rotorHeads(P, main, tail) {
  const [z, h, blades, r, chord, rate, y] = main, [x, y2, z2, blades2, w, chord2] = tail, hub = r * 0.031;
  P.push(cyl(hub * 0.302, hub * 0.411, h - y, 12, 0, (h + y) / 2, z, STEEL), cyl(hub * 0.882, hub * 1.36, hub * 0.558, 16, 0, y + 0.083, z, PAINT),
    tubeX(chord2 * 0.626, Math.abs(x) + 0.088, x / 2, y2, z2, 14, STEEL));
  const parts = smallRotor(blades2, w, chord2, 0x444747);
  for (let i = 0; i < blades2; i++) parts.push(box(w * 0.107, 0.029, chord2 * 0.813, w * 0.944, 0, 0, 0xb94335).rotateY(i * 2 * Math.PI / blades2));
  return [{ pos: [0, h, z], axis: 'y', dir: 1, rate, geos: rotor(blades, r, chord, { hub, droop: 0.048, color: 0x414644 }) },
    { pos: [x, y2, z2], axis: 'x', dir: 1, rate: rate * 2.77, geos: parts.map((g) => g.rotateZ(-Math.sign(x) * Math.PI / 2)) }];
}

/** Twin-wheel nose leg. */
export function noseLeg(z, r, y1) {
  const w = r * 0.448;
  return [cyl(0.059, 0.047, y1 - r, 10, 0, (y1 + r) / 2, z, STEEL), cyl(0.092, 0.073, (y1 - r) * 0.52, 12, 0, y1 - (y1 - r) * 0.231, z, DARK),
    tubeX(r * 0.251, w * 2.98, 0, r, z, 12, STEEL),
    ...mirror([tubeX(r, w, w * 0.878, r, z, 16, RUBBER), tubeX(0.559 * r, w + 0.027, w * 0.878, r, z, 12, STEEL)])];
}

/** A window opening on each side of the skin. */
export function bothSides(z0, z1, v0, v1) {
  return [{ z0, z1, v0, v1, glass: true }, { z0, z1, v0: 1 - v1, v1: 1 - v0, glass: true }];
}

/** Frame bar of a glazed nose from a to b. */
function frameBar(a, b, w, color, extra) {
  const mid = a.clone().lerp(b, 0.5), dir = b.clone().sub(a);
  return box(w, w, dir.length() + extra, 0, 0, 0, color).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1),
    dir.normalize())).translate(mid.x, mid.y, mid.z);
}

/** Mi-24 style front: rows of points round the nose (height, half width, side z, tip z), the pane rows glazed and framed. */
export function hindNose(st, bay, sq, hull, glass) {
  const parts = [], geos = [];
  const rows = [[1.09, 0, 9.4, 9.4], [1.19, 0.638, 10.17, 10.56], [1.39, 0.927, 10.73, 11.51], [1.69, 1.302, 10.79, 12.36], [2.012, 1.494, 10.61, 12.61],
    [2.257, 1.598, 10.54, 12.54], [2.74, 1.688, 10.37, 12.11], [3.212, 1.657, 10.17, 11.516], [3.934, 1.239, 9.883, 10.568], [4.246, 0.922, 9.723, 10.15],
    [4.428, 0.48, 9.57, 9.814], [4.49, 0, 9.4, 9.4]].map(([y, hw, zSide, zTip]) => [[halfWidthAt(st, bay.z0, y, sq), bay.z0], [hw, zSide],
    [0.8 * hw, zSide + 0.65 * (zTip - zSide)], [0.426 * hw, zSide + 0.955 * (zTip - zSide)], [0, zTip]].map(([x, z]) => new THREE.Vector3(x, y, z)));
  const add = (a, b) => parts.push(frameBar(a, b, 0.056, 0x344451, 0.02));
  for (let i = 1; i < rows.length; i++) {
    for (let j = 1; j < 5; j++) {
      const [a, b] = rows[i - 1].slice(j - 1, j + 1), [d, c] = rows[i].slice(j - 1, j + 1), pane = i === 8 && j >= 2,
        geo = new THREE.BufferGeometry().setFromPoints([a, d, c, a, c, b]);
      geo.computeVertexNormals();
      (pane ? geos : parts).push(paint(geo, pane ? GLASS : PAINT));
      if (pane) {
        add(a, b);
        add(d, c);
        add(a, d);
        if (j === 4) add(c, b);
      }
    }
  }
  hull.push(...mirror(parts));
  glass.push(...mirror(geos));
}

/** Rounded glazed nose of the Mi-8 family: rows of points round the nose, two rows glazed and framed. */
export function glazedNose(st, o, sq, hull, glass) {
  const parts = [], geos = [];
  const rows = (o.sections ??
    [[0.746, 0, 4.58, 4.01], [0.801, 0.67, 5.226, 4.22], [0.966, 0.989, 5.843, 4.46], [1.242, 1.124, 6.127, 4.674], [1.442, 1.177, 6.069, 4.71],
      [1.924, 1.236, 5.56, 4.59], [2.91, 1.124, 4.94, 4.223], [3.142, 0.982, 4.718, 4.129], [3.341, 0.649, 4.483, 4.021], [3.41, 0, 4.193, 3.91]]).map(([y, hw, zTip,
    zSide]) => [[halfWidthAt(st, o.z0, y, sq), o.z0 - 0.012], [hw, 3.696], [hw, zSide], [hw * 0.815, zSide + 0.694 * (zTip - zSide)],
    [hw * 0.581, zTip - 0.074], [0, zTip]].map(([x, z]) => new THREE.Vector3(x, y, z)));
  const add = (a, b, w) => parts.push(frameBar(a, b, w, 0x30372f, 0.012));
  for (let i = 1; i < rows.length; i++) {
    for (let j = 1; j < rows[i].length; j++) {
      const a = rows[i - 1][j - 1], d = rows[i][j - 1], c = rows[i][j], b = rows[i - 1][j], pane = i === 6 && j >= 2 || i === 7 && j >= 4,
        geo = new THREE.BufferGeometry().setFromPoints([a, d, c, a, c, b]);
      geo.computeVertexNormals();
      (pane ? geos : parts).push(paint(geo, pane ? GLASS : PAINT));
      if (pane) {
        add(d, c, 0.058);
        if (i === 6) add(a, b, 0.066);
        if (j === 2 || j === 3 || j === 5 || i === 7) add(a, d, 0.057);
        if (j === 5) {
          if (i === 6) {
            add(a.clone().lerp(b, 0.86).add(new THREE.Vector3(0, 0, 0.027)), d.clone().lerp(c, 0.22).add(new THREE.Vector3(0, 0, 0.027)), 0.021);
          }
          hull.push(box(0.065, c.distanceTo(b) + 0.041, 0.063, 0, (c.y + b.y) / 2, (c.z + b.z) / 2, 0x30372f, Math.atan2(c.z - b.z, c.y - b.y)));
        }
      }
    }
  }
  parts.push(sphere(0.112, 0.385, 1.176, 5.969, 0x4f563d, 1, 1, 0.953, 10, 6), tubeZ(0.078, 0.078, 5.978, 6.058, 0.385, 1.176, 10, 0xffedbe));
  hull.push(...mirror(parts), box(1.211, 0.099, 0.172, 0, 1.633, 5.147, FLOOR), box(1.159, 0.421, 0.161, 0, 1.853, 4.741, COCKPIT));
  glass.push(...mirror(geos));
}
