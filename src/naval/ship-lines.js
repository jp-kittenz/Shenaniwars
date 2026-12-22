import { house, underwater } from './ship-torsa.js';
import { sphere, box, tubeX, cyl, top, tubeZ } from '../entities/models/kit.js';

/**
 * Masts, funnels and fittings of the amphibious ships and small craft that are drawn from their own hull lines
 * (`def.lines`).
 */

const SIDES = [-1, 1];
const DARK_STEEL = 0x424e57;
const PANE = 0x243944;
const WHITE_LINE = 0xe1e5df;
const SAFETY_YELLOW = 0xe7ad48;

function mastsAndFunnels(Bd, col, H) {
  const P = Bd.ext, lines = Bd.def.lines;
  for (const { x, z, h, base: y } of Bd.masts) {
    if (lines === 'amphib') {
      const w = h > 12 ? 6.4 : 5.2;
      house(P, x, y - 0.1, z, w, h - 0.7, w * 1.24, 0.54, col.super);
      house(P, x, y + h - 0.9, z, w * 0.78, 0.43, w * 0.82, 1, DARK_STEEL);
      P.push(sphere(w * 0.27, x, y + h - 0.13, z, WHITE_LINE), box(w + 3, 0.21, 0.72, x, y + h * 0.72, z, DARK_STEEL));
      for (const s of SIDES) for (const u of [0.28, 0.55]) P.push(tubeX(0.57, 0.67, x + s * w * (0.49 - u * 0.22), y + h * u, z, 12, PANE));
    } else if (lines === 'patrolboat') {
      house(P, x, y - 0.1, z, 2.6, h * 0.62, 2.8, 0.44, col.super);
      P.push(cyl(0.08, 0.24, h * 0.52, 10, x, y + h * 0.74, z, DARK_STEEL));
      for (const u of [0.39, 0.61, 0.84]) P.push(box(3.9, 0.11, 0.32, x, y + h * u, z, DARK_STEEL));
      H.beam(P, [x, y + h * 0.29, z], [x, y + h * 0.66, z - 2.3], 0.14, DARK_STEEL);
      H.beam(P, [x, y + h * 0.66, z - 2.3], [x, y + h * 0.66, z], 0.14, DARK_STEEL);
    } else {
      const half = lines === 'lcraft' ? 0.61 : 0.86;
      for (let j = 0; j < 5; j++) {
        const ya = y + j * h / 5, yb = ya + h / 5, ra = half * (1 - j * 0.15), rb = ra - 0.15 * half;
        for (const s of SIDES) {
          for (const s2 of SIDES) {
            const parts = [x + s * ra, ya, z + s2 * ra];
            H.beam(P, parts, [x + s * rb, yb, z + s2 * rb], 0.092, DARK_STEEL);
            H.beam(P, parts, [x - s * rb, yb, z + s2 * rb], 0.052, col.trim);
            H.beam(P, parts, [x + s * rb, yb, z - s2 * rb], 0.052, col.trim);
          }
        }
      }
      P.push(box(3.4, 0.15, 0.95, x, y + h * 0.59, z, DARK_STEEL));
      if (lines === 'missileboat') {
        house(P, 0, y - 0.06, 3.25, 2.46, 4.35, 2.44, 0.76, col.super);
        P.push(box(3.3, 0.26, 3, 0, y + 4.35, 3.25, DARK_STEEL), box(2.5, 1.1, 0.34, 0, y + 5, 3.25, PANE, 0, 0, 0.29));
      }
    }
    P.push(cyl(0.62, 0.82, 0.68, 12, x, y + h - 0.31, z, col.trim));
  }
  for (const funnel of Bd.def.funnels) {
    const { x, z, w, h, d } = funnel, y0 = H.deckYAt(Bd, z, x);
    house(P, x, y0 - 0.07, z, w, h, d, 0.87, col.super);
    house(P, x, y0 + h - 0.19, z, w * 0.92, 0.25, d * 0.91, 1, DARK_STEEL);
    for (const s of SIDES) P.push(cyl(0.19 * w, 0.21 * w, 0.26, 14, x, y0 + h + 0.08, z + s * d * 0.214, 0x1b2227));
  }
}

function assaultShipIsland(Bd, col, H) {
  const parts = Bd.ext, y = Bd.def.flightDeck.y;
  for (const z of [45.8, -16.8]) {
    house(parts, -15, y + 8.68, z, 10.3, 0.31, 3.8, 1.07, col.super);
    parts.push(box(10.9, 0.21, 3.92, -15, y + 11.89, z, DARK_STEEL));
  }
  for (const { x, z } of Bd.L.pads) {
    for (let j = 0; j < 40; j++) {
      const ry = j * Math.PI / 20;
      parts.push(box(0.27, 0.022, 1, x + 6 * Math.cos(ry), y + 0.023, z + 6 * Math.sin(ry), WHITE_LINE, 0, -ry));
    }
    for (const s of SIDES) {
      parts.push(box(3, 0.025, 0.24, x - 6, y + 0.026, z + s * 1.1, WHITE_LINE), box(3, 0.025, 0.23, x, y + 0.026, z + s * 1.1, WHITE_LINE));
    }
    parts.push(box(0.26, 0.025, 2.2, x, y + 0.026, z, WHITE_LINE));
  }
  for (const z of [-5, 62]) {
    parts.push(box(7, 0.013, 20, -3, y + 0.008, z, 0x505c66));
    for (const s of SIDES) {
      parts.push(box(0.2, 0.02, 20, -3 + s * 3.5, y + 0.026, z, SAFETY_YELLOW), box(7, 0.02, 0.2, -3, y + 0.026, z + s * 10, SAFETY_YELLOW));
    }
  }
  for (let z = -43; z < 83; z += 4) parts.push(box(0.36, 0.023, 2.7, 0.7, y + 0.022, z, SAFETY_YELLOW));
  for (const s of SIDES) {
    for (const z of [-30, -26, -22, -18, 14, 18, 22]) {
      const x = s * H.meshX(Bd.E.rows, z, 7);
      parts.push(box(0.28, 2.7, 3.75, x, 7, z, DARK_STEEL));
      for (let k = 0; k < 4; k++) parts.push(box(0.34, 0.19, 3.6, x, 6 + k * 0.65, z, col.super));
    }
    H.beam(parts, [s * 18.7, 4.5, -79], [s * 19.1, 4.5, 48], 0.78, col.trim);
    for (let z = -76; z < 49; z += 8) H.beam(parts, [s * 18, 3.1, z], [s * 19.3, 4.6, z], 0.45, col.hull);
  }
  parts.push(cyl(0.87, 1.2, 2.8, 10, -15, y + 1.35, 78, col.trim), box(1.32, 0.72, 15, -15, y + 3, 72, col.super));
  H.beam(parts, [-15, y + 1, 78], [-15, y + 3, 70], 0.35, DARK_STEEL);
  for (const s of SIDES) Bd.int.push(box(0.15, 0.018, 142, s * 8, 10.022, -4, SAFETY_YELLOW));
}

function missileBoatDeck(Bd, col, H) {
  const parts = Bd.ext, D = Bd.def.D, pts = [[-4.8, -30], [4.8, -30], [4.8, -23], [2.3, -19], [-2.3, -19], [-4.8, -23]];
  parts.push(top(pts, D, 0.045, 0x424c53));
  pts.forEach(([x, z], i) => { const [xn, zn] = pts[(i + 1) % pts.length]; H.beam(parts, [x, D + 0.054, z], [xn, D + 0.054, zn], 0.064, WHITE_LINE); });
  for (const s of SIDES) {
    parts.push(cyl(0.036, 0.084, 7, 8, 4.3 * s, D + 3.48, -11.9, DARK_STEEL));
    for (let j = 0; j < 4; j++) {
      const z = -29 + j * 2.6;
      parts.push(box(0.11, 0.92, 2.44, s * 4.98, D + 0.5, z, col.trim));
      for (let k = 0; k < 5; k++) parts.push(box(0.14, 0.045, 2.43, s * 4.98, D + 0.2 + 0.15 * k, z, DARK_STEEL));
    }
  }
}

function landingCraftSides(Bd, col, H) {
  const ext = Bd.ext;
  for (const s of SIDES) {
    for (const z of [-6.7, 0.1]) {
      const x = s * 4.12, y = H.edgeY(Bd.E, z);
      ext.push(box(1.72, 0.39, 2.34, x, y + 0.19, z, col.trim));
      for (const z2 of [-0.54, 0.54]) ext.push(box(1.46, 1.52, 0.22, x, y + 0.98, z + z2, DARK_STEEL));
      for (const dx of [-0.41, 0.41]) {
        const parts = [tubeZ(0.407, 0.407, -2.13, 2.13, 0, 0, 12, 0x879da8)];
        for (const z0 of SIDES) {
          parts.push(tubeZ(0.437, 0.437, 1.93 * z0 - 0.095, 1.93 * z0 + 0.095, 0, 0, 12, DARK_STEEL),
            tubeZ(0.447, 0.447, z0 * 0.74 - 0.062, z0 * 0.74 + 0.062, 0, 0, 12, col.trim));
        }
        for (const part of parts) ext.push(part.rotateX(-0.62).translate(x + dx, y + 1.81, z));
      }
    }
  }
  for (const s of SIDES) house(ext, s * 2.2, Bd.def.D - 0.04, -18.6, 2.8, 0.86, 4.2, 0.9, col.super);
}

/** Topside of the amphibious ships and small craft (`def.lines`). */
export function dressLines(Bd, col, H) {
  const L = Bd.def;
  if (L.lines === 'rhib') return;
  mastsAndFunnels(Bd, col, H);
  underwater(Bd, col, H.beam);
  if (L.lines === 'amphib') assaultShipIsland(Bd, col, H);
  if (L.lines === 'patrolboat') missileBoatDeck(Bd, col, H);
  if (L.lines === 'missileboat') landingCraftSides(Bd, col, H);
  const skin = Bd.blocks[0].skin[L.blocks[0].bridgeLevel], pts = H.skinRing(skin, 1);
  Bd.ext.push(top(pts, skin.yt - 0.14, 0.17, col.trim, 1.065));
  if (L.lowerDeck) {
    const z1 = L.blocks[1].z1, z0 = L.blocks[0].z0, z = (z1 + z0) / 2, w = L.blocks[1].w - 0.46;
    house(Bd.ext, 0, L.D + 2.54, z, w, 0.48, z0 - z1 + 1.18, 0.94, col.super);
    Bd.ext.push(box(w + 0.1, 0.085, z0 - z1 + 0.84, 0, L.D + 3.04, z, col.trim));
    for (const s of SIDES) {
      for (let z2 = -12; z2 < 14; z2 += 2.75) {
        const y = L.D - 0.74, x = H.meshX(Bd.E.rows, z2, y);
        Bd.ext.push(tubeX(0.228, 0.146, s * x, y, z2, 12, DARK_STEEL), tubeX(0.165, 0.16, s * x, y, z2, 12, PANE));
      }
    }
  }
}
