import * as THREE from 'three';
import { BONE } from '../soldier-rig.js';

/**
 * Shapes shared by the soldiers and crews of both sides: the clothed body, goggles, camouflage patches.
 */

/** A closed solid lofted through elliptical rings [y, half width, half depth], bottom to top, with `n` sides. */
export function loft(rings, n) {
  const verts = [], tris = [];
  for (const [y, rx, rz] of rings) {
    const base = verts.length / 3;
    for (let i = 0; i < n; i++) {
      const a = i * Math.PI * 2 / n, p = base + i, q = base + (i + 1) % n;
      verts.push(rx * Math.sin(a), y, rz * Math.cos(a));
      if (base) tris.push(p - n, q - n, q, p - n, q, p);
    }
  }
  // the caps, with their own vertices (a hard edge)
  for (const top of [false, true]) {
    const base = verts.length / 3, from = top ? (rings.length - 1) * n : 0;
    verts.push(...verts.slice(3 * from, 3 * (from + n)));
    for (let i = 1; i < n - 1; i++) tris.push(base, base + i + (top ? 0 : 1), base + i + (top ? 1 : 0));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(tris);
  g.computeVertexNormals();
  return g;
}

/** Small patches laid just proud of about two in three triangles of a limb: the blotches of a camouflage suit. */
export function camoPatches(geo, seed) {
  const position = geo.attributes.position, index = geo.index.array, a = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3(),
    normal = new THREE.Vector3(), verts = [], tris = [];
  for (let i = 0; i < index.length; i += 3) {
    if ((i / 3 + seed) % 3 == 0 ||
      (a.fromBufferAttribute(position, index[i]), ab.fromBufferAttribute(position, index[i + 1]).sub(a), ac.fromBufferAttribute(position, index[i + 2]).sub(a),
      normal.crossVectors(ab, ac), normal.lengthSq() < 0.000035)) continue;
    a.addScaledVector(normal.normalize(), 0.0013);
    const base = verts.length / 3, jitter = (seed * 13 + i) % 11 * 0.015;
    for (const [u, w] of [[0.11, 0.16], [0.53, 0.08], [0.42, 0.32], [0.12, 0.54]]) {
      verts.push(...a.clone().addScaledVector(ab, u + jitter).addScaledVector(ac, w).toArray());
    }
    tris.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  if (!verts.length) return null;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  out.setIndex(tris);
  out.computeVertexNormals();
  return out;
}

/** Goggles: two side arms, a curved frame, the lens in it and, up close, the glint across it. */
export function goggles(add, hi, frame, lens, glint, halfW = 0.15, height = 0.09) {
  const n = hi ? 16 : 10;
  function band(inset, zFront, i0, i1, slit = false) {
    const verts = [], tris = [];
    for (let i = i0; i <= i1; i++) {
      const u = 2 * i / n - 1, au = Math.abs(u), corner = Math.max(0, (au - 0.72) / 0.28) ** 2, yTop = height * (0.5 - 0.14 * au * au - 0.17 * corner) - inset,
        yBottom = height * (-0.52 + 0.4 * corner + 0.48 * Math.max(0, 1 - au * 3.5)) + inset, x = u * (halfW - inset), z = zFront - 0.063 * u * u;
      verts.push(x, slit ? yTop - 0.006 : yBottom, z - 0.003, x, yTop, z);
      const k = (i - i0) * 2;
      if (k) tris.push(k - 2, k, k + 1, k - 2, k + 1, k - 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(tris);
    g.computeVertexNormals();
    return g;
  }
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.014, height * 0.28, 0.137).rotateY(s * 0.12).translate(s * (halfW - 0.01), 0, -0.127), frame);
  add(band(0, 0, 0, n), frame);
  add(band(height * 0.091, 0.004, 0, n), lens);
  if (hi) add(band(height * 0.16, 0.009, 3, 7, true), glint);
}

/** The clothed body itself: hips, chest, arms and legs, as lofted rings. */
export function bodyShapes(limb, mask, jacket, trousers = jacket) {
  const PELVIS = BONE.PELVIS, TORSO = BONE.TORSO, sides = [-1, 1];
  limb(PELVIS, mask, trousers, [[-0.11, 0.18, 0.132], [0.017, 0.216, 0.15], [0.12, 0.18, 0.14]]);
  limb(TORSO, mask, jacket, [[-0.05, 0.198, 0.145], [0.08, 0.216, 0.153], [0.365, 0.225, 0.148], [0.436, 0.235, 0.145], [0.506, 0.117, 0.105]]);
  for (const s of sides) {
    const upper = s > 0 ? BONE.UARM_L : BONE.UARM_R, thigh = s > 0 ? BONE.THIGH_L : BONE.THIGH_R;
    limb(upper, mask, jacket,
      [[-0.318, 0.058, 0.063], [-0.249, 0.085, 0.087], [-0.189, 0.076, 0.079], [-0.054, 0.099, 0.102], [0.019, 0.09, 0.087], [0.066, 0.047, 0.041]]);
    limb(upper + 1, mask, jacket, [[-0.245, 0.058, 0.058], [-0.21, 0.078, 0.077], [-0.175, 0.071, 0.068], [-0.067, 0.083, 0.082], [0.023, 0.063, 0.064]]);
    limb(thigh, mask, trousers, [[-0.411, 0.078, 0.081], [-0.305, 0.099, 0.104], [-0.245, 0.093, 0.099], [-0.086, 0.109, 0.118], [0.028, 0.09, 0.105]]);
    limb(thigh + 1, mask, trousers, [[-0.281, 0.071, 0.08], [-0.231, 0.091, 0.097], [-0.185, 0.079, 0.089], [-0.127, 0.094, 0.095], [0.017, 0.081, 0.082]]);
  }
}
