import { cyl, top, box, tubeZ, sphere, tubeX } from '../entities/models/kit.js';

/**
 * Weapon mounts of the ships: the turning and elevating parts of the deck guns, box launchers and close-in guns
 * (ships.js trains them), and the fixed missile canisters (part of the ship's own mesh, ship-model.js).
 */

const GUNMETAL = 0x47535c;
const MUZZLE = 0x20282e;
const RADOME = 0xd9dcd7;

/**
 * Deck launcher of anti-ship or land-attack missiles: a trestle and `m.n` canisters, tilted to fire over the side it
 * faces.
 */
export function missileCanisters(P, m, col, small) {
  const cruise = m.type === 'lacm' && !small, w = small ? 0.74 : 0.96, len = small ? 4.7 : cruise ? 6.8 : 6.2, ang = small ? 0.52 : 0.42, r0 = w * 0.42, z0 = len / 2,
    h = z0 * Math.sin(ang) + r0 + 0.12;
  P.push(cyl(0.97, 1.08, 0.26, 12, m.x, m.y + 0.13, m.z, col.trim));
  for (const s of [-1, 1]) {
    const top2 = top([[-0.11, -0.74], [0.11, -0.74], [0.11, 0.74], [-0.11, 0.74]], 0.18, h - 0.14, col.hull, 0.58);
    P.push(top2.translate(s * w * 0.58, 0, 0).rotateY(m.face).translate(m.x, m.y, m.z));
  }
  const parts = [];
  for (let i = 0; i < (m.n || 4); i++) {
    const x = (i % 2 - 0.5) * w, y = Math.floor(i / 2) * w;
    parts.push(cruise ? box(r0 * 2, r0 * 2, len, x, y, 0, col.super) : tubeZ(r0, r0, -z0, z0, x, y, 12, col.hull));
    for (const s of [-1, 1]) {
      const z = s * (z0 - 0.09);
      parts.push(cruise ? box(w, 0.94 * w, 0.18, x, y, z, GUNMETAL) : tubeZ(r0 * 1.09, r0 * 1.09, z - 0.1, z + 0.1, x, y, 12, GUNMETAL));
      if (!cruise) parts.push(tubeZ(r0 * 0.83, r0 * 0.83, s * z0 - 0.03, s * z0 + 0.03, x, y, 12, col.super));
    }
  }
  for (const s of [-1, 1]) parts.push(box(2 * w, w * Math.ceil((m.n || 4) / 2), 0.15, 0, w * (Math.ceil((m.n || 4) / 2) - 1) / 2, s * len * 0.22, GUNMETAL));
  for (const part of parts) P.push(part.rotateX(-ang).rotateY(m.face).translate(m.x, m.y + h, m.z));
}

/** Naval guns: trunnion height, half length of the house, barrel length (m). */
const GUN_SIZE = { gun57: [1.1, 1.3, 4], gun76: [1.3, 1.6, 4.4], gun100: [1.3, 1.6, 5.2], gun127: [1.6, 2, 6.8], gun130: [1.6, 2, 6.8],
  gun130x2: [1.8, 2.7, 7.6] };

/**
 * A trained mount of a ship (guns, box launchers, close-in guns, machine guns): parts for the turning and the
 * elevating piece.
 */
export function shipMountParts(type, faction, col) {
  const parts = [], pitch = [], color = col.super;
  const add = (y, z, barrel) => ({ yaw: parts, pitch, trunnion: [0, y, z], barrel });
  if (GUN_SIZE[type]) {
    const [y, z, z1] = GUN_SIZE[type], isGun130x2 = type === 'gun130x2', x = z * 0.97, r0 = 0.03 + z1 * 0.018;
    parts.push(cyl(x * 0.85, x * 0.91, 0.27, 20, 0, 0.52, 0, GUNMETAL));
    if (type === 'gun76') parts.push(cyl(x, x, 0.81, 20, 0, 0.99, 0, color), sphere(x, 0, 1.37, 0, color, 1, 0.68, 1));
    else if (type === 'gun100') {
      parts.push(cyl(x * 0.86, x, 0.93, 12, 0, 1.04, 0, color), cyl(x * 0.57, x * 0.86, 0.89, 12, 0, 1.94, 0, color),
        box(0.84, 0.32, 0.96, 0, 2.44, -0.23, GUNMETAL), box(0.67, 0.17, 0.09, 0, 2.45, 0.27, MUZZLE));
    }
    else if (isGun130x2 || type === 'gun130') {
      const h = y * 1.19;
      parts.push(top([[-x, -1.24 * z], [x, -1.24 * z], [x, 0.63 * z], [0.74 * x, z], [-0.74 * x, z], [-x, 0.63 * z]], 0.53, h, color, 0.87),
        box(x * 1.68, 0.12, z * 1.85, 0, h + 0.55, -0.2 * z, col.trim));
      for (const s of [-1, 1]) {
        parts.push(box(0.21, h * 0.71, z * 0.58, s * x * 0.938, y, -0.61 * z, col.trim), box(0.24, 0.16, z * 0.48, s * x * 0.94, y + 0.28, -0.61 * z, GUNMETAL));
      }
      parts.push(cyl(0.52, 0.57, 0.36, 10, 0, h + 0.74, -0.48 * z, GUNMETAL), box(0.88, 0.47, 0.88, 0, h + 1.1, -0.48 * z, color),
        tubeZ(0.15, 0.15, -0.48 * z, -0.48 * z + 0.53, 0, h + 1.1, 10, MUZZLE));
    } else {
      parts.push(top([[-0.75 * x, -1.38 * z], [0.75 * x, -1.38 * z], [x, -z], [x, 0.42 * z], [0.56 * x, z], [-0.56 * x, z], [-x, 0.42 * z], [-x, -z]], 0.58,
        2 * y - 0.98, color, type === 'gun57' ? 0.58 : 0.76, [0, -0.14 * z]));
      if (type === 'gun57') {
        parts.push(box(0.63, 0.42, 0.7, 0, 2 * y - 0.25, -0.52 * z, color), box(0.49, 0.18, 0.07, 0, 2 * y - 0.25, -0.52 * z + 0.36, MUZZLE));
      }
      else parts.push(cyl(0.34 * x, 0.35 * x, 0.09, 12, 0, 2 * y - 0.37, -0.54 * z, col.trim));
    }
    for (const x2 of isGun130x2 ? [-0.92, 0.92] : [0]) {
      parts.push(box(4 * r0, 5 * r0, 0.49 * z, x2, y, 0.74 * z, GUNMETAL));
      pitch.push(tubeX(r0 * 2.25, 3.7 * r0, x2, 0, 0, 14, color), tubeZ(r0 * 1.68, r0 * 1.36, 0, z1 * 0.21, x2, 0, 14, GUNMETAL),
        tubeZ(r0 * 1.2, r0 * 0.78, z1 * 0.2, z1 - 0.14, x2, 0, 12, color), tubeZ(r0, r0, z1 - 0.19, z1 - 0.01, x2, 0, 12, GUNMETAL),
        tubeZ(r0 * 0.65, r0 * 0.65, z1 - 0.02, z1, x2, 0, 12, MUZZLE));
    }
    return add(y, z, z1);
  }
  if (type === 'ram' || type === 'sam') {
    const isRam = type === 'ram', cols = isRam ? 7 : 4, rows = isRam ? 3 : 2, pitchX = isRam ? 0.31 : 0.55;
    parts.push(cyl(0.82, 0.9, 0.75, 14, 0, 0.48, 0, GUNMETAL), box(2.8, 0.32, 0.92, 0, 0.79, 0, color));
    for (const s of [-1, 1]) parts.push(box(0.22, 0.99, 0.76, s * 1.32, 1.27, 0, color));
    pitch.push(tubeX(0.29, 2.97, 0, 0, 0, 12, GUNMETAL), box(2.38, 1.27, 3, 0, 0, 0, color), box(2.29, 1.17, 0.06, 0, 0, 1.52, MUZZLE));
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const x = (i - (cols - 1) / 2) * pitchX, y = (j - (rows - 1) / 2) * pitchX;
        pitch.push(isRam ? tubeZ(0.14, 0.14, 1.54, 1.6, x, y, 10, RADOME) : box(0.5, 0.5, 0.07, x, y, 1.565, GUNMETAL));
      }
    }
    return add(1.7, 0, 1.6);
  }
  if (type === 'ciws') {
    const isPampalona = faction === 'pampalona', z1 = isPampalona ? 1.9 : 2.3;
    parts.push(cyl(0.7, 0.81, 0.77, 16, 0, 0.62, 0, color), box(1.15, 0.94, 1.14, 0, 1.21, -0.36, color));
    if (isPampalona) parts.push(cyl(0.55, 0.56, 1, 16, 0, 2, -0.42, RADOME), sphere(0.55, 0, 2.49, -0.42, RADOME));
    else parts.push(sphere(0.76, 0, 1.53, -0.22, color, 1, 0.72, 1));
    pitch.push(tubeX(0.37, 1.24, 0, 0, 0, 12, GUNMETAL), tubeZ(0.26, 0.23, 0, 0.54, 0, 0, 12, MUZZLE));
    for (let i = 0; i < 6; i++) pitch.push(tubeZ(0.05, 0.05, 0.49, z1, 0.115 * Math.sin(i * Math.PI / 3), 0.115 * Math.cos(i * Math.PI / 3), 6, GUNMETAL));
    for (const z0 of [0.84, z1 - 0.17]) pitch.push(tubeZ(0.18, 0.18, z0, z0 + 0.09, 0, 0, 12, MUZZLE));
    return add(isPampalona ? 1.1 : 1.2, isPampalona ? 0 : 0.5, z1);
  }
  parts.push(cyl(0.09, 0.16, 1.06, 10, 0, 0.59, 0, GUNMETAL), tubeX(0.12, 0.42, 0, 1.15, 0, 10, color));
  pitch.push(box(0.19, 0.22, 0.9, 0, 0, 0.04, MUZZLE), box(0.22, 0.31, 0.39, 0.19, -0.06, 0.11, GUNMETAL), box(0.25, 0.24, 0.07, 0, -0.06, -0.4, GUNMETAL),
    tubeZ(0.067, 0.04, 0.47, 1.6, 0, 0, 8, GUNMETAL));
  return add(1.15, 0, 1.6);
}
