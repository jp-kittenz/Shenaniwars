import { box, cyl, sphere, fuselage, tubeZ } from '../entities/models/kit.js';
import { house, underwater } from './ship-torsa.js';

/**
 * Topside fittings of the Pampalona ships (`def.stations` with `def.profile`), one function per class. Everything goes
 * into the ship's one exterior mesh.
 */

const RIG_GREY = 0x717d87;
const RIG_DARK = 0x303b44;
const RIG_WHITE = 0xd6d9d6;
const SAFETY_YELLOW = 0xe1ae49;

/** A railed platform. */
function platform(P, x, y, z, w, d) {
  P.push(box(w, 0.22, d, x, y, z, RIG_GREY));
  for (const s of [-1, 1]) {
    for (const y2 of [0.48, 0.96]) P.push(box(w, 0.055, 0.055, x, y + y2, z + s * d / 2, RIG_GREY), box(0.055, 0.055, d, x + s * w / 2, y + y2, z, RIG_GREY));
    const n = Math.ceil(w / 1.6);
    for (let j = 0; j <= n; j++) P.push(box(0.07, 1, 0.07, x + w * (j / n - 0.5), y + 0.5, z + s * d / 2, RIG_GREY));
  }
}

/** Pole mast with four yards of antennas, on a tower with array panels on the carrier. */
function carrierMast(Bd, col, beam, carrier) {
  const P = Bd.ext, { x, z, base, h } = Bd.masts[0];
  house(P, x, base - 0.1, z, carrier ? 5 : 3.5, 12, 3.6, 0.38, col.super);
  P.push(cyl(0.14, 0.5, h - 11, 10, x, base + 11 + (h - 11) / 2, z, RIG_GREY));
  for (const [y, w, d] of [[3, 11, 3], [7, 9, 2.8], [11, 7, 3], [15, 4, 2]]) {
    platform(P, x, base + y, z, w, d);
    for (const s of [-1, 1]) {
      beam(P, [x, base + y - 2.7, z], [x + s * w * 0.46, base + y, z], 0.17, RIG_GREY);
      const x2 = x + s * (w / 2 - 1);
      if (y === 11 || carrier && y === 3) {
        P.push(cyl(0.76, 0.85, 0.83, 12, x2, base + y + 0.5, z, RIG_WHITE), sphere(0.76, x2, base + y + 0.87, z, RIG_WHITE));
      }
      else P.push(cyl(0.04, 0.082, 2.4, 6, x2, base + y + 1.2, z, RIG_DARK));
    }
  }
  if (carrier) {
    for (const s of [-1, 1]) for (const s2 of [-1, 1]) beam(P, [x + s * 3, base, z + s2 * 2], [x + s * 0.45, base + 15, z + s2 * 0.6], 0.25, RIG_GREY);
    for (const y of [5, 9, 13]) {
      P.push(box(7, 0.15, 0.17, x, base + y, z - 1, RIG_GREY));
      for (let j = -4; j <= 4; j++) P.push(box(0.09, 1.7, 0.1, x + j * 0.81, base + y, z - 1, RIG_DARK));
    }
  }
}

/** Gangways and domes round the carrier's island, roof trusses and lane markings in her hangar. */
function carrierIsland(Bd, beam) {
  const { x, z, base } = Bd.masts[0];
  for (const s of [-1, 1]) {
    platform(Bd.ext, x + s * 5.05, base - 6, z - 2, 2.8, 18);
    platform(Bd.ext, x + s * 4.46, base + 0.06, z - 3, 2.9, 19);
    for (const z2 of [-10, -6, -2, 2, 6]) {
      beam(Bd.ext, [x + s * 4.6, base - 8, z + z2], [x + s * 6.18, base - 6, z + z2], 0.24, RIG_GREY);
      Bd.ext.push(box(0.32, 1.1, 3.71, x + s * 4.8, base - 4.7, z + z2, 0x253441));
    }
    Bd.ext.push(cyl(0.53, 0.61, 1.3, 12, x + s * 3, base + 0.62, z + 4, RIG_GREY), sphere(0.88, x + s * 3, base + 1.78, z + 4, RIG_WHITE));
  }
  const { z0, z1, y0, w, h } = Bd.def.hangar, int = Bd.int;
  for (let z2 = z0 + 5; z2 < z1 - 3; z2 += 10) {
    int.push(box(w - 4, 0.13, 0.2, 0, y0 + h - 0.75, z2, RIG_GREY), box(0.18, 0.015, 4, 0, y0 + 0.006, z2, SAFETY_YELLOW));
    for (let j = -6; j < 6; j++) {
      beam(int, [2.25 * j, y0 + h - (j % 2 ? 0.74 : 0.05), z2], [2.25 * (j + 1), y0 + h - (j % 2 ? 0.05 : 0.74), z2], 0.11, RIG_GREY);
    }
    for (const s of [-1, 1]) int.push(box(0.15, 0.015, 9.96, 11 * s, y0 + 0.006, z2, RIG_WHITE), box(2, 0.014, 0.17, 9.93 * s, y0 + 0.006, z2, SAFETY_YELLOW));
  }
}

function frigateTopside(Bd, col, H) {
  const P = Bd.ext, y = H.deckYAt(Bd, -18, 0);
  for (const s of [-1, 1]) {
    platform(P, s * 5.5, y, -18, 1.8, 13);
    platform(P, s * 6, 19, 21, 1.95, 11);
    for (const z of [-23, -21, -19, -17, -15, -13]) P.push(box(0.35, 0.4, 1.42, s * 5.97, y + 0.21, z, RIG_GREY));
  }
  house(P, 0, y - 0.12, -18, 10, 4.2, 12, 0.76, col.super);
  house(P, 0, y + 4, -18, 7.7, 0.5, 9.2, 0.96, RIG_DARK);
  for (const s of [-1, 1]) {
    P.push(cyl(1.13, 1.32, 1.3, 12, s * 1.8, y + 4.75, -18, RIG_GREY), cyl(0.99, 0.99, 0.1, 12, s * 1.8, y + 5.42, -18, RIG_DARK));
    const x = s * 7.55;
    P.push(fuselage([[5, 0.1, 10.5, 10.7], [4, 0.94, 9.85, 10.58], [2, 1.12, 9.6, 10.46], [-3.4, 1.1, 9.6, 10.4], [-4, 0.9, 9.8, 10.4]], RIG_DARK, x, 12, 3),
      box(1.68, 0.15, 6.5, x, 10.39, 0, RIG_GREY), box(0.95, 0.75, 1, x, 10.83, 0.5, col.super), box(0.88, 0.34, 0.08, x, 11.34, 0.96, RIG_DARK));
    for (const z of [-3, 3]) {
      H.beam(P, [s * 4, 12.7, z], [x, 14.1, z], 0.33, RIG_GREY);
      H.beam(P, [x, 14.1, z], [x, 10.2, z], 0.065, RIG_DARK);
    }
    for (const z of [60, 63, 66]) {
      const deckY = H.deckYAt(Bd, z, s * 2);
      P.push(cyl(0.32, 0.36, 0.96, 10, s * 2, deckY + 0.35, z, RIG_GREY), cyl(0.45, 0.45, 0.1, 10, s * 2, deckY + 0.83, z, col.super));
    }
    H.beam(P, [0, 7.4, 49], [s * 6, 7.4, 47], 0.84, col.super);
  }
  for (const s of [-1, 1]) {
    Bd.int.push(box(0.14, 0.017, 15, s * 4.8, 7.006, -37, SAFETY_YELLOW));
    for (let z = -43; z < -29; z += 3) Bd.int.push(box(0.36, 0.18, 2, s * 4, H.deckYAt(Bd, -36, 0) - 0.25, z, RIG_WHITE));
  }
}

/** Topside fittings of the Pampalona ships, by class. */
export function dressPampalonaShip(Bd, col, H) {
  const isCarrier = Bd.def.cls === 'carrier';
  if (Bd.def.profile !== 'rib') {
    if (Bd.def.profile === 'pegasus') return hydrofoilTopside(Bd, col, H);
    underwater(Bd, col, H.beam);
    if (Bd.def.profile === 'sanantonio') return dockShipTopside(Bd, col, H);
    if (Bd.def.profile === 'burke') return destroyerTopside(Bd, col, H);
    if (Bd.def.profile === 'lighter') {
      for (const s of [-1, 1]) {
        const h = s === 1 ? 4 : 2.8;
        Bd.ext.push(cyl(0.026, 0.052, h, 8, s * 0.75, 4.24 + h / 2, -10.2, RIG_GREY));
        for (const z of [-11.8, -6.76]) Bd.ext.push(cyl(0.16, 0.23, 0.42, 8, s * 2, 1.51, z, RIG_GREY), cyl(0.25, 0.25, 0.07, 8, s * 2, 1.74, z, RIG_DARK));
      }
    } else {
      if (Bd.def.profile === 'cutter') return cutterTopside(Bd, col, H);
      if (Bd.def.profile === 'freedom') return littoralTopside(Bd, col, H);
      if (Bd.def.profile === 'ticonderoga') return cruiserTopside(Bd, col, H);
      carrierMast(Bd, col, H.beam, isCarrier);
      if (isCarrier) carrierIsland(Bd, H.beam);
      else frigateTopside(Bd, col, H);
    }
  }
}

/** A raked four-legged lattice mast. */
function latticeMast(P, beam, { x, z, base, h }, w) {
  const n = Math.ceil(h / 5);
  const leg = (i, sx, sz) => { const u = i / n, step = w * (1 - 0.86 * u); return [x + sx * step, base + h * u * 0.76, z + sz * step * 0.8 - u * w]; };
  for (let i = 0; i < n; i++) {
    for (const s of [-1, 1]) {
      for (const s2 of [-1, 1]) {
        const dz = leg(i, s, s2);
        beam(P, dz, leg(i + 1, s, s2), 0.13, RIG_GREY);
        beam(P, dz, leg(i + 1, s === s2 ? -s : s, s === s2 ? s2 : -s2), 0.085, RIG_GREY);
      }
    }
    const [, y, z2] = leg(i + 1, 0, 0);
    P.push(box(w * (i === n - 2 ? 5 : 2.3), 0.14, w * 1.7, x, y, z2, RIG_GREY));
  }
  beam(P, [x, base + h * 0.76, z - w], [x, base + h * 0.76, z], 0.24, RIG_GREY);
  P.push(cyl(0.065, 0.21, h * 0.25, 8, x, base + h * 0.875, z, RIG_GREY));
}

function cruiserTopside(Bd, col, H) {
  const P = Bd.ext;
  for (const mast of Bd.masts) latticeMast(P, H.beam, mast, 1.68);
  platform(P, 0, Bd.masts[0].base, 20, 13.9, 8.8);
  const bridge = Bd.blocks[0].bridge;
  for (const x of [1.76, 3.12]) {
    const y = bridge.y, z = bridge.z0 + 2.2;
    Bd.int.push(box(1.28, 0.96, 0.86, x, y + 0.48, z, RIG_GREY), box(1.28, 0.11, 0.94, x, y + 0.99, z, RIG_WHITE),
      box(1.12, 0.58, 0.116, x, y + 1.32, z + 0.32, RIG_DARK), box(0.96, 0.47, 0.025, x, y + 1.32, z + 0.26, 0x4d9a97),
      cyl(0.09, 0.21, 0.64, 10, x, y + 0.32, z - 0.91, RIG_GREY), box(0.54, 0.15, 0.55, x, y + 0.72, z - 0.91, RIG_DARK));
  }
  house(P, 0, 12.4, -21, 13.4, 5.94, 10.9, 0.92, col.super);
  for (const s of [-1, 1]) {
    const x = 3.17 * s, z = s > 0 ? 8 : -13;
    house(P, x, 12.41, z, 5.2, 6.9, 6.4, 0.95, col.super);
    for (const z2 of [-1.36, 1.36]) P.push(cyl(1.16, 1.32, 1.6, 14, x, 20, z + z2, RIG_GREY), cyl(1.04, 1.04, 0.09, 14, x, 20.81, z + z2, RIG_DARK));
    for (let j = 0; j < 10; j++) P.push(box(0.25, 0.16, 5.44, x + s * 2.44, 15.7 + j * 0.29, z, RIG_DARK));
    P.push(box(0.48, 4.25, 4.36, 6.43 * s, 15.62, -21, RIG_GREY, 0, 0, s * 0.084));
    platform(P, s * 5.73, 12.53, 0.4, 2.45, 6);
    for (const z2 of [-23, 23]) {
      const y = H.deckYAt(Bd, z2, s * 3);
      P.push(cyl(0.51, 0.74, 1.42, 10, s * 3, y + 0.67, z2, RIG_GREY), sphere(0.91, s * 3, y + 1.82, z2, RIG_WHITE, 1, 0.91, 1));
    }
    for (let z2 = -51; z2 <= -33; z2 += 3) P.push(box(0.12, 0.16, 1.9, s * 7.67, 6.56, z2, RIG_WHITE));
  }
}

function littoralTopside(Bd, col, H) {
  const parts = Bd.ext, { base, z, h } = Bd.masts[0];
  house(parts, 0, base - 0.1, z, 4.3, 4.3, 5.7, 0.48, col.super);
  parts.push(cyl(0.07, 0.45, h - 4, 10, 0, base + 4 + (h - 4) / 2, z, RIG_GREY));
  for (const z2 of [-6.65, -18.65]) {
    parts.push(box(13.55, 2.85, 3.65, 0, 11.02, z2, col.super));
    if (z2 > -10) parts.push(box(12.83, 3.06, 3.86, 0, 13.99, z2, col.super));
  }
  for (const y of [5, 8, 12]) parts.push(box(8 - y * 0.43, 0.135, 0.45, 0, base + y, z, RIG_GREY));
  for (const s of [-1, 1]) {
    for (const z2 of [-14.3, -11.6]) parts.push(cyl(1, 1.24, 0.78, 12, s * 1.57, 15.83, z2, RIG_GREY), cyl(0.89, 0.89, 0.1, 12, s * 1.57, 16.24, z2, RIG_DARK));
    for (let j = 0; j < 10; j++) parts.push(box(0.18, 1.33, 2.62, s * 8.54, 7.12, -57.39 + j * 2.71, RIG_DARK));
    for (const [x, y] of [[-16, 8], [-14, 10.2], [-12.3, 10.2], [-12.3, 12.45], [-10.6, 12.45], [-9, 8]]) {
      parts.push(box(0.25, 1.23, 1.04, s * (7.7 - (y - 6.5) * 0.105), y, x, 0x202c34, 0, 0, s * 0.105));
    }
    platform(parts, s * 5.91, base, 8, 2.1, 10);
    for (let j = 0; j < 6; j++) parts.push(box(0.13, 0.02, 1.54, s * 6.48, 6.51, -54 + j * 3.8, RIG_WHITE));
  }
  for (let i = 0; i < 32; i++) {
    const ry = i * Math.PI / 16, x = Math.cos(ry) * 5.48, z2 = 34 + Math.sin(ry) * 5.48;
    parts.push(box(0.19, 0.06, 1.1, x, H.edgeY(Bd.E, z2) + 0.022, z2, 0xa64136, 0, -ry));
  }
}

function cutterTopside(Bd, col, H) {
  const parts = Bd.ext;
  latticeMast(parts, H.beam, Bd.masts[0], 0.99);
  for (const s of [-1, 1]) {
    platform(parts, s * 2.57, H.deckYAt(Bd, 4, 0), 3, 1.62, 5.8);
    parts.push(cyl(0.29, 0.32, 1.1, 10, s * 0.87, 6.5, -6, RIG_GREY), cyl(0.26, 0.26, 0.09, 10, s * 0.87, 7.07, -6, RIG_DARK));
    for (const z of [-5.6, -4.6, -3.6]) parts.push(box(0.19, 0.58, 0.68, s * 2.04, 4.85, z, RIG_DARK));
  }
  platform(parts, 0, 6, -11.8, 5.6, 4);
  for (const s of [-1, 1]) {
    for (const z of [-13.55, -10.4]) parts.push(box(0.18, 3.04, 0.18, s * 2.4, 4.51, z, RIG_GREY));
    for (const z of [-15.8, -14.53]) parts.push(box(1.04, 0.84, 1.18, s > 0 ? 1.66 : 0.41, 3.42, z, RIG_GREY));
  }
  parts.push(cyl(0.09, 0.18, 2.52, 10, -2.17, 4.24, -21, RIG_GREY));
  H.beam(parts, [-2.17, 5.46, -21], [0.22, 5.46, -21], 0.15, RIG_GREY);
  H.beam(parts, [-2.17, 4.39, -21], [-1, 5.45, -21], 0.1, RIG_GREY);
  parts.push(cyl(0.018, 0.018, 0.71, 6, 0.2, 5.12, -21, RIG_DARK));
}

/** The bridge deck between two deckhouses, over the passage. */
function joinHouses(Bd, col, a, b, w) {
  const skin = Bd.blocks[a].skin, skin2 = Bd.blocks[b].skin, y0 = Math.max(skin[0].y, skin2[0].y) + 2.66, h = Math.min(skin.at(-1).yt, skin2.at(-1).yt),
    z = skin[0].z1 - 0.62, z2 = skin2[0].z0 + 0.62;
  house(Bd.ext, 0, y0, (z + z2) / 2, w, h - y0, z2 - z, 0.92, col.super);
  for (const s of [-1, 1]) Bd.ext.push(box(0.68, 0.08, 1.1, s * w * 0.33, y0 - 0.03, (z + z2) / 2, RIG_WHITE));
}

function enclosedMast(P, mast, col, beam) {
  const { x, z, base, h } = mast, y0 = h - 2.6;
  house(P, x, base - 0.06, z, 10.4, 1.42, 10, 0.87, col.super);
  house(P, x, base + 1.3, z, 9.1, y0 - 1.3, 8.74, 0.61, col.super);
  for (const s of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      beam(P, [x + s * 4.53, base + 1.3, z + s2 * 2.55], [x + s * 2.77, base + y0, z + s2 * 1.56], 0.15, RIG_GREY);
      beam(P, [x + s * 2.62, base + 1.3, z + s2 * 4.36], [x + s * 1.6, base + y0, z + s2 * 2.66], 0.15, RIG_GREY);
    }
    P.push(box(0.22, 0.99, 2.2, x + s * 4.9, base + 0.5, z, RIG_DARK, 0, 0, s * 0.43));
  }
  house(P, x, base + y0 - 0.1, z, 5.86, 0.33, 5.65, 0.97, RIG_GREY);
  house(P, x, base + y0 + 0.2, z, 5.6, 0.45, 5.4, 0.65, col.super);
  P.push(cyl(0.38, 0.84, 0.88, 12, x, base + y0 + 1, z, RIG_GREY), cyl(0.12, 0.2, 1.25, 10, x, base + h - 0.6, z, RIG_DARK));
}

function deckCrane(Bd, col, H, s) {
  const ext = Bd.ext, z = s * 4 + 6, x = s * 7.7, y = H.deckYAt(Bd, z, x), x2 = s * 16.7;
  house(ext, x, y - 0.05, z, 3.6, 1.24, 3.6, 0.69, col.super);
  ext.push(cyl(0.68, 1.09, 5.1, 12, x, y + 3.66, z, col.super), cyl(0.99, 0.99, 0.34, 16, x, y + 6.24, z, RIG_GREY),
    box(1.9, 1.67, 1.46, x, y + 7, z, col.super));
  for (const s2 of [-1, 1]) {
    const zArm = z + s2 * 0.46;
    H.beam(ext, [x, y + 7.4, zArm], [x2, y + 8.36, zArm], 0.39, col.super);
    H.beam(ext, [x, y + 4.65, zArm], [s * 12.9, y + 7.96, zArm], 0.24, RIG_GREY);
    H.beam(ext, [x, y + 6.52, zArm], [x2, y + 8.2, zArm], 0.18, RIG_GREY);
    H.beam(ext, [x2, y + 8.23, zArm], [x2, y + 5.54, z], 0.052, RIG_DARK);
  }
  ext.push(tubeZ(0.39, 0.39, z - 0.68, z + 0.68, x2, y + 8.24, 12, RIG_GREY), tubeZ(0.28, 0.28, z - 0.2, z + 0.2, x2, y + 5.52, 10, RIG_DARK));
}

function dockShipTopside(Bd, col, H) {
  const P = Bd.ext;
  for (const mast of Bd.masts) enclosedMast(P, mast, col, H.beam);
  joinHouses(Bd, col, 3, 2, 21);
  joinHouses(Bd, col, 2, 1, 20);
  joinHouses(Bd, col, 1, 0, 20);
  for (const s of [-1, 1]) {
    deckCrane(Bd, col, H, s);
    for (const z of [-20, 35]) {
      const x = s * (z < 0 ? 8 : 4.9), deckY = H.deckYAt(Bd, z, x);
      house(P, x, deckY - 0.08, z, 4.3, 4.36, 5.7, 0.68, col.super);
      house(P, x, deckY + 4.25, z, 3.03, 0.23, 4, 0.98, RIG_GREY);
      for (const s2 of [-1, 1]) {
        P.push(cyl(0.67, 0.78, 0.58, 12, x, deckY + 4.66, z + s2 * 0.9, RIG_GREY), cyl(0.57, 0.57, 0.06, 12, x, deckY + 4.95, z + s2 * 0.9, RIG_DARK));
      }
      for (let k = 0; k < 5; k++) P.push(box(1.9, 0.19, 0.26, x, deckY + 1.66 + k * 0.4, z - 2.49 + k * 0.084, RIG_DARK));
    }
    const y0 = Bd.blocks[1].skin.at(-1).yt;
    house(P, s * 4.5, y0 - 0.04, 5, 2.1, 1.07, 24, 0.83, col.super);
    const yt2 = Bd.blocks[3].skin.at(-1).yt;
    H.beam(P, [s * 10.9, yt2, -35.7], [s * 10.9, yt2, -28], 0.31, RIG_GREY);
    const yt3 = Bd.blocks[0].skin.at(-1).yt;
    P.push(cyl(0.053, 0.15, 6.7, 8, s * 7, yt3 + 3.32, 53, RIG_GREY));
  }
  const yt = Bd.blocks[3].skin.at(-1).yt;
  house(P, 3.8, yt - 0.06, -31.4, 10, 1.6, 5.6, 0.87, col.super);
  house(P, 3.8, yt + 1.51, -31.4, 8.7, 1.32, 4.88, 1.11, RIG_DARK);
  house(P, 3.8, yt + 2.78, -31.4, 10.2, 0.33, 5.85, 0.92, col.super);
  for (let i = -2; i <= 2; i++) H.beam(P, [3.8 + i, yt + 1.5, -33.86], [3.8 + i * 1.11, yt + 2.82, -34.12], 0.105, col.super);
  const y = Bd.def.D;
  P.push(box(29, 0.04, 65, 0, y + 0.014, -70.5, 0x424f58));
  for (const s of [-1, 1]) {
    P.push(box(0.24, 0.03, 64, s * 14, y + 0.046, -70.5, RIG_WHITE), box(28, 0.03, 0.24, 0, y + 0.046, -70.5 + s * 32, RIG_WHITE));
    for (let z = -101; z < -39; z += 4) P.push(box(0.19, 0.03, 2, s * 6, y + 0.046, z, RIG_WHITE));
  }
  for (const pad of Bd.L.pads) {
    const line = (xa, za, xb, zb) => H.beam(P, [xa, y + 0.05, pad.z + za], [xb, y + 0.05, pad.z + zb], 0.16, RIG_WHITE);
    for (const s of [-1, 1]) line(-13, -13 * s, 13, 13 * s);
    const rim = (ang) => [3.3 * Math.sin(ang), 3.3 * Math.cos(ang)];
    for (let j = 0; j < 32; j++) line(...rim(j * Math.PI / 16), ...rim((j + 1) * Math.PI / 16));
  }
}

function destroyerTopside(Bd, col, H) {
  joinHouses(Bd, col, 1, 0, 9);
  const P = Bd.ext, { z, base, h } = Bd.masts[0];
  for (const s of [-1, 1]) {
    H.beam(P, [s * 3.4, base, z + 3], [0, base + 17, z], 0.41, col.super);
    H.beam(P, [s * 2.4, base, z - 1], [0, base + 17, z], 0.32, RIG_GREY);
    for (const up of [0, 4, 8, 12]) {
      const k0 = 1 - up / 17, k1 = 1 - (up + 4) / 17;
      H.beam(P, [s * 2.4 * k0, base + up, z - k0], [-s * 2.4 * k1, base + up + 4, z - k1], 0.105, RIG_GREY);
      H.beam(P, [s * 2.4 * k0, base + up, z - k0], [s * 3.4 * k1, base + up + 4, z + 3 * k1], 0.105, RIG_GREY);
    }
    for (const y of [8, 14]) {
      const reach = y === 8 ? 6 : 4.6;
      if (s === 1) platform(P, 0, base + y, z, 2 * reach, 1.9);
      H.beam(P, [0, base + y - 4, z], [s * reach, base + y, z], 0.23, RIG_GREY);
      P.push(cyl(0.06, 0.12, 2, 8, s * (reach - 0.5), base + y + 1, z, RIG_GREY));
    }
  }
  P.push(cyl(0.12, 0.43, h, 10, 0, base + h / 2, z, RIG_GREY));
  for (const z2 of [5, -17]) {
    const y0 = H.deckYAt(Bd, z2, 0);
    house(P, 0, y0 - 0.1, z2, 10.1, 1.5, 9.1, 0.89, col.super);
    house(P, 0, y0 + 1.35, z2, 9, 5.05, 8.1, 0.72, col.super);
    house(P, 0, y0 + 6.25, z2, 6.7, 0.41, 6, 1, RIG_GREY);
    for (const s of [-1, 1]) {
      P.push(cyl(1.29, 1.5, 1.9, 14, s * 1.56, y0 + 7, z2, RIG_DARK), cyl(1.08, 1.08, 0.1, 14, s * 1.56, y0 + 7.93, z2, 0x161e23));
      for (let k = 0; k < 6; k++) P.push(box(0.44, 0.18, 4, s * (4.45 - k * 0.086), y0 + 1.6 + k * 0.34, z2, RIG_GREY));
    }
  }
  for (const s of [-1, 1]) {
    const y = H.deckYAt(Bd, -24, 3 * s);
    house(P, 3 * s, y - 0.05, -24, 3.6, 1.3, 4, 0.73, col.super);
    P.push(cyl(0.55, 0.73, 1.3, 12, 3 * s, y + 1.84, -24, RIG_GREY), cyl(1.17, 1.02, 0.46, 16, 3 * s, y + 2.64, -24.12, col.super, -1.14),
      cyl(1.03, 0.92, 0.1, 16, 3 * s, y + 2.75, -24.36, RIG_GREY, -1.14));
  }
  H.beam(P, [-6, 6.06, -74], [6, 6.06, -56], 0.14, RIG_WHITE);
}

function hydrofoilTopside(Bd, col, H) {
  const parts = Bd.ext, mast = Bd.masts[0];
  latticeMast(parts, H.beam, mast, 0.92);
  const y = H.deckYAt(Bd, 0, 0);
  for (const s of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      H.beam(parts, [s * 0.81, y, s2 * 0.81], [s * 0.46, y + 2.2, s2 * 0.46], 0.09, RIG_GREY);
      H.beam(parts, [s * 0.81, y, s2 * 0.81], [-s * 0.46, y + 2.2, s2 * 0.46], 0.075, RIG_GREY);
    }
  }
  parts.push(cyl(0.74, 0.74, 0.21, 12, 0, y + 2.2, 0, RIG_GREY), sphere(1.22, 0, y + 3.34, 0, RIG_WHITE), cyl(1.24, 1.24, 0.065, 16, 0, y + 3.34, 0, RIG_GREY));
  const deckY = H.deckYAt(Bd, -12, 0);
  parts.push(cyl(0.88, 0.91, 3.5, 16, 0, deckY + 1.74, -12, RIG_DARK));
  for (let i = 0; i < 10; i++) parts.push(cyl(0.97, 0.97, 0.17, 16, 0, deckY + 0.44 + i * 0.33, -12, col.super));
  for (const s of [-1, 1]) {
    parts.push(box(0.24, 1.8, 2, s * 3, mast.base - 1.57, -7.5, RIG_DARK));
    for (let j = 0; j < 6; j++) parts.push(box(0.29, 1.83, 0.07, s * 3, mast.base - 1.57, -8.4 + j * 0.36, RIG_GREY));
  }
}
