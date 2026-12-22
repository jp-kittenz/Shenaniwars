import { top, fuselage, tubeZ, box, cyl, sphere, tubeX } from '../entities/models/kit.js';

/**
 * Topside and underwater fittings of the Torsa warships and carrier (`def.profile`): masts, funnels, directors, bridge
 * wings, the carrier's lifts and island, sonar bulb, shafts and rudders. Everything goes into the ship's one exterior
 * mesh.
 */

const DARK_STEEL = 0x35414b;
const PANE = 0x253e4b;
const WHITE_LINE = 0xd6d9d4;
const BRONZE = 0x94784a;
const SIDES = [-1, 1];

/** A deckhouse block with bevelled corners, narrowing upwards by `taper`. */
export function house(P, x, y0, z, w, h, d, taper, color) {
  const x2 = w / 2, z2 = d / 2, x3 = Math.min(x2, z2) * 0.39;
  P.push(top([[x - x2 + x3, z - z2], [x + x2 - x3, z - z2], [x + x2, z - z2 + x3], [x + x2, z + z2 - x3], [x + x2 - x3, z + z2], [x - x2 + x3, z + z2],
      [x - x2, z + z2 - x3], [x - x2, z - z2 + x3]],
    y0, h, color, taper));
}

/** Below the waterline: the sonar bulb, shafts on their struts, screws and rudders. */
export function underwater(Bd, col, beam) {
  const { L, B, T, rake, profile } = Bd.def, ext = Bd.ext, bowZ = L / 2 - rake, sternZ = -L / 2, bulbR = B * 0.165, color = col.anti;
  if (!(['carrier', 'freedom', 'cutter'].includes(profile) || Bd.def.small && !Bd.def.lowerDeck)) {
    ext.push(fuselage([[bowZ + T * 0.39, 0.06, -T * 0.76, -T * 0.69], [bowZ + T * 0.28, bulbR * 0.61, -T * 0.991, -T * 0.384],
        [bowZ, bulbR * 0.94, -T * 1.164, -T * 0.177], [bowZ - T * 1.61, bulbR, -T * 1.149, -T * 0.252], [bowZ - T * 2.59, bulbR * 0.84, -T * 0.997, -T * 0.36],
        [bowZ - T * 3.37, bulbR * 0.5, -T * 0.815, -T * 0.53]],
      color, 0, 18, 2.38));
  }
  for (const s of SIDES) {
    const x = s * B * 0.199, z = sternZ + L * 0.06, y = -T * 0.684, w = T * 0.289;
    beam(ext, [x, y, z], [x * 0.769, -T * 0.473, z + T * 2.79], w * 0.3, DARK_STEEL);
    beam(ext, [x, y, z + 0.38], [x * 1.45, -T * 0.193, z + 1], w * 0.21, color);
    ext.push(tubeZ(w * 0.254, w * 0.21, z - 0.51, z + 0.57, x, y, 12, BRONZE), box(w * 0.267, T * 0.65, T * 0.663, x, -T * 0.559, z - T * 0.708, color, -0.136),
      cyl(0.19, 0.24, T * 0.423, 9, x, -T * 0.303, z - T * 0.708, color));
    for (let j = 0; j < 5; j++) ext.push(box(0.36 * w, 0.986 * w, 0.097 * w, 0, 0.51 * w, 0, BRONZE, 0, 0.55).rotateZ(j * Math.PI * 0.4).translate(x, y, z));
  }
}

/** Masts (lattice or solid by ship) with their platforms, and the funnels. */
function torsaMasts(Bd, col, H) {
  const P = Bd.ext, profile = Bd.def.profile, beam = H.beam;
  for (const { x, z, base: y0, h } of Bd.masts) {
    const tier = (y, w, d) => {
      house(P, x, y0 + y - 0.21, z, w, 0.25, d, 1, col.trim);
      for (const s of SIDES) {
        beam(P, [x, y0 + y - 1.52, z], [x + s * w * 0.42, y0 + y - 0.17, z], 0.16, col.trim);
        for (const u of [-0.38, 0, 0.38]) P.push(cyl(0.035, 0.06, 1.46, 6, x + s * w * 0.41, y0 + y + 0.72, z + u * d, col.trim));
      }
    };
    if (profile === 'destroyer' || profile === 'carrier') {
      const half = profile === 'carrier' ? 2.69 : 1.86;
      for (let j = 0; j < 5; j++) {
        const ya = y0 + h * j / 5, yb = y0 + h * (j + 1) / 5, ra = half * (1 - j * 0.158), rb = half * (1 - (j + 1) * 0.158);
        for (const s of SIDES) {
          for (const s2 of SIDES) {
            beam(P, [x + s * ra, ya - 0.06, z + s2 * ra], [x + s * rb, yb, z + s2 * rb], 0.212, col.super);
            beam(P, [x + s * ra, ya, z + s2 * ra], [x - s * rb, yb, z + s2 * rb], 0.104, col.trim);
            beam(P, [x + s * ra, ya, z + s2 * ra], [x + s * rb, yb, z - s2 * rb], 0.104, col.trim);
          }
        }
        if (j === 1 || j === 3) tier(yb - y0, 2 * rb + 3.5, 2 * rb + 1.14);
      }
    } else if (profile === 'frigate') {
      house(P, x, y0 - 0.1, z, 7.34, h * 0.34, 8.1, 0.77, col.super);
      house(P, x, y0 + h * 0.32, z, 5.84, h * 0.46, 6.33, 0.53, col.trim);
      for (const s of SIDES) {
        P.push(box(0.2, 3.5, 3.4, x + s * 2.25, y0 + h * 0.535, z, PANE, 0, 0, s * 0.293));
        P.push(box(3.4, 3.48, 0.19, x, y0 + h * 0.535, z + s * 2.47, PANE, -s * 0.306));
      }
      tier(h * 0.78, 5.56, 4.3);
      house(P, x, y0 + h * 0.77, z, 2.86, h * 0.23, 3.16, 0.54, col.super);
    } else if (profile === 'corvette') {
      house(P, x, y0 - 0.12, z, 5.8, h * 0.45, 6.15, 0.68, col.super);
      house(P, x, y0 + h * 0.42, z, 4.1, h * 0.19, 4.32, 0.94, col.trim);
      tier(h * 0.61, 7.92, 3.57);
      P.push(sphere(1.49, x, y0 + h * 0.675, z, col.super), cyl(0.19, 0.36, h * 0.39, 10, x, y0 + h * 0.805, z, DARK_STEEL));
      for (const y of [0.79, 0.91]) P.push(box(4.6, 0.13, 0.22, x, y0 + h * y, z, col.trim));
    } else {
      const w = z < -30 ? 3.3 : 4.8;
      house(P, x, y0 - 0.1, z, 2 * w, h * 0.71, 2 * w, 0.49, col.super);
      for (const dz of [0.22, 0.46, 0.69]) tier(h * dz, w * (3 - dz), w * (2.35 - dz));
      for (const s of SIDES) {
        P.push(box(0.29, h * 0.265, w * 0.83, x + s * w * 0.66, y0 + h * 0.46, z, PANE, 0, 0, s * 0.2));
        P.push(cyl(0.22, 0.32, h * 0.51, 8, x + s * w * 0.43, y0 + h * 0.743, z, DARK_STEEL));
      }
      house(P, x, y0 + h * 0.67, z, w * 0.92, 0.33 * h, w * 0.83, 0.54, col.trim);
    }
    tier(h, 3.24, 2.8);
  }
  for (const funnel of Bd.def.funnels) {
    const { x, z, w, d, h } = funnel, y0 = H.deckYAt(Bd, z, x);
    house(P, x, y0 - 0.1, z, w, h * 0.83, d, 0.86, col.super);
    house(P, x, y0 + h * 0.71, z, w * 0.91, h * 0.29, d * 0.9, 0.9, DARK_STEEL);
    for (const s of SIDES) {
      P.push(cyl(w * 0.144, w * 0.16, 0.58, 12, x + s * w * 0.19, y0 + h + 0.26, z, 0x222831));
      for (let k = 0; k < 4; k++) P.push(box(0.144, 0.134, d * 0.45, x + s * w * (0.49 - k * 0.009), y0 + h * (0.24 + k * 0.096), z, col.trim));
    }
  }
}

/**
 * Housings that join the superstructure blocks, hawse bosses on the bows and, along the hull, the window strips of
 * each class.
 */
function torsaHullSides(Bd, col, H) {
  const { profile, L, D } = Bd.def, ext = Bd.ext;
  for (const [fore, aft, h] of { cruiser: [[0, 1, 7.4], [1, 2, 10.8], [2, 3, 5.4]], destroyer: [[0, 1, 5.3]], frigate: [[0, 1, 6.3], [1, 2, 3.4]],
    corvette: [[0, 1, 5.6]] }[profile] ||
    []) {
    const a = Bd.blocks[fore].skin[0], b = Bd.blocks[aft].skin[0], w = Math.min(a.x1 - a.x0, b.x1 - b.x0) * 0.91, y0 = Math.max(a.y, b.y) + 2.58,
      z = (a.z0 + b.z1) / 2, d = a.z0 - b.z1 + 3;
    house(ext, 0, y0, z, w, h - 2.58, d, 0.86, col.super);
    house(ext, 0, y0 + h - 2.68, z, w * 0.95, 0.17, d, 1, col.trim);
    for (const s of SIDES) for (let k = 0; k < 4; k++) ext.push(box(0.17, 0.078, 1.33, s * w * (0.486 - k * 0.004), y0 + 0.16 + k * 0.108, z, DARK_STEEL));
  }
  for (const s of SIDES) {
    const z = L * 0.428, y = H.edgeY(Bd.E, z) - 1.42, hullX = H.meshX(Bd.E.rows, z, y);
    ext.push(sphere(0.69, s * hullX, y, z, DARK_STEEL, 0.54, 1, 1.46));
    const windows = profile === 'carrier' ? [[-0.475, -0.3], [-0.205, -0.041], [0.066, 0.219]] : [[-0.47, -0.32], [0.17, 0.354]];
    for (const [u0, u1] of windows) {
      let last;
      for (let k = 0; k <= 13; k++) {
        const z2 = L * (u0 + (u1 - u0) * k / 13), yStrip = profile === 'carrier' ? 14.42 : D * 0.71, at = [s * H.meshX(Bd.E.rows, z2, yStrip), yStrip, z2];
        if (last) H.beam(ext, last, at, profile === 'carrier' ? 0.48 : 0.144, col.trim);
        last = at;
        if (profile === 'carrier') {
          const meshX = H.meshX(Bd.E.rows, z2, yStrip + 1);
          ext.push(box(0.42, 1.25, (u1 - u0) * L / 17, s * meshX, yStrip + 1, z2, DARK_STEEL));
        }
      }
    }
  }
}

/**
 * Topside fittings that tell the Torsa ships apart: fire-control directors, bridge wings, carrier lifts and islands,
 * scuttles.
 */
export function dressTorsaShip(Bd, col, H) {
  const P = Bd.ext, def = Bd.def, profile = def.profile, beam = H.beam;
  const deckAt = (z, x = 0) => H.deckYAt(Bd, z, x);
  underwater(Bd, col, beam);
  torsaMasts(Bd, col, H);
  torsaHullSides(Bd, col, H);
  const radome = (x, z, r, lift = 0) => {
    const y = deckAt(z, x) + lift;
    P.push(cyl(r * 0.69, r * 0.82, r * 1.143, 10, x, y + r * 0.559, z, col.trim), cyl(r * 0.966, r * 0.966, 0.192, 14, x, y + r * 1.16, z, DARK_STEEL),
      sphere(r, x, y + r * 1.406, z, col.super, 1, 0.816, 1, 14, 9), tubeZ(r * 0.647, r * 0.61, z + 0.22 * r, z + 0.956 * r, x, y + r * 1.52, 14, DARK_STEEL));
  };
  for (const [x, at] of def.blocks.entries()) {
    if (at.bridgeLevel === undefined) continue;
    const skin = Bd.blocks[x].skin[at.bridgeLevel], w = skin.x1 - skin.x0, y = skin.y + 2.576, z = skin.z1 + 0.944;
    P.push(box(w - skin.cf * 1.77, 0.137, 1.324, at.x, y, z, col.trim));
    for (const s of SIDES) {
      beam(P, [at.x + s * (w / 2 - skin.cf), y, z + 0.449], [at.x + s * (w / 2 + 0.594), y, skin.z1 - skin.cf], 0.287, col.super);
      P.push(box(0.828, 0.152, (skin.z1 - skin.z0) * 0.31, at.x + s * (w / 2 + 0.381), y, skin.z1 - skin.cf - (skin.z1 - skin.z0) * 0.15, col.trim));
    }
  }
  if (profile === 'carrier') {
    for (const elevator of def.flightDeck.elevators) {
      const z = (elevator.z0 + elevator.z1) / 2, y2 = def.flightDeck.y, d = elevator.z1 - elevator.z0;
      P.push(box(2.59, 0.49, d, -35.181, y2 - 0.251, z, col.trim), box(3.741, 1.065, d - 0.46, -34.49, y2 - 1.01, z, col.hull));
      for (const s of SIDES) {
        const z2 = z + s * (d / 2 - 0.66);
        beam(P, [-35, y2 - 1.15, z2], [-18.18, 10.434, z2], 0.531, col.trim);
        P.push(box(2.52, 0.04, 0.317, -35.188, y2 + 0.016, z2, WHITE_LINE));
      }
      for (let j = -6; j <= 6; j++) P.push(box(0.194, 0.521, 0.299, -36.442, y2 - 0.326, z + j * 1.209, DARK_STEEL));
    }
    for (const z of [-59, -12]) {
      const y0 = deckAt(z, -29);
      house(P, -29, y0 - 0.15, z, 8.2, 1.34, 6, 0.89, col.super);
      house(P, -29, y0 + 1.13, z, 7.32, 1.4, 5.4, 1.14, PANE);
      house(P, -29, y0 + 2.49, z, 9, 0.28, 6.69, 1, col.super);
      for (const s of SIDES) P.push(cyl(0.05, 0.13, 5, 8, -29 + s * 3, y0 + 5.2, z, DARK_STEEL));
    }
    const y = deckAt(-54, -29);
    house(P, -29, y - 0.08, -54, 4.7, 7.58, 3.9, 0.38, col.super);
    P.push(cyl(0.097, 0.263, 7, 8, -29, y + 10.92, -54, DARK_STEEL));
    for (const y2 of [7.44, 10, 12]) P.push(box(6.73, 0.23, 0.6, -29, y + y2, -54, col.trim));
    for (const y0 of [23.4, 26.3]) {
      house(P, -33, y0, -29, 6.3, 1.42, 26, 0.92, col.super);
      house(P, -33, y0 + 1.39, -29, 6, 1.12, 24.4, 1.09, PANE);
      house(P, -33, y0 + 2.46, -29, 7, 0.2, 27, 1, col.trim);
    }
    radome(-29, -32, 1.48);
    for (const s of SIDES) {
      for (let j = 0; j < 10; j++) {
        const z = -121 + j * 21, x = s * (s > 0 ? Bd.L.fd.O.port(z) : Bd.L.fd.O.stbd(z));
        beam(P, [x - s * 0.7, 18.52, z], [x + s * 1.4, 18.86, z], 0.32, col.trim);
        P.push(cyl(0.053, 0.121, 5.66, 7, x + s * 1.4, 21.62, z, DARK_STEEL));
      }
    }
    for (const z of [-109, -98, -87, -76, -54, -32, -10, 12, 34]) {
      const x = z < -103 ? 17 : 22 + 0.09 * (z + 70);
      for (let j = 0; j < 32; j++) {
        const ry = j * Math.PI / 16;
        P.push(box(0.218, 0.024, 0.836, x + 4.23 * Math.cos(ry), 19.017, z + 4.23 * Math.sin(ry), WHITE_LINE, 0, -ry));
      }
    }
  } else {
    for (const s of SIDES) {
      for (let j = -9; j < 14; j++) {
        const z = j * def.L * 0.027, y = def.D * 0.797, x = H.meshX(Bd.E.rows, z, y);
        P.push(tubeX(0.193, 0.112, s * x, y, z, 10, col.trim), tubeX(0.138, 0.089, s * (x + 0.041), y, z, 10, PANE));
      }
    }
    if (profile === 'cruiser') {
      for (const s of SIDES) {
        for (const z of [-21, 0]) {
          const y0 = deckAt(z) - 5.7;
          house(P, s * 7, y0, z, 5.2, 2.46, 13.6, 0.88, col.super);
          house(P, s * 7, y0 + 2.4, z, 5.4, 0.24, 14, 1, col.trim);
          for (let k = -3; k <= 3; k++) P.push(box(0.44, 0.68, 0.91, s * 9.37, y0 + 1.61, z + k * 1.38, PANE));
          for (const dz of [-4, 4]) beam(P, [s * 6, y0 - 2.4, z + dz], [s * 9, y0 + 0.1, z + dz], 0.47, col.trim);
        }
      }
      for (const z of [1, -54]) {
        const y0 = deckAt(z);
        house(P, 0, y0 - 0.07, z, 10, 2.2, 9, 0.87, col.super);
        house(P, 0, y0 + 2.1, z, 9, 0.87, 7.9, 1, PANE);
        house(P, 0, y0 + 2.93, z, 10.8, 0.32, 9.5, 1, col.trim);
        radome(0, z, 2.12, 3.2);
      }
      for (const s of SIDES) for (const z of [24, -63]) radome(s * 4, z, 1.65);
      beam(P, [0, 39.8, -15], [0, 28.67, -43], 0.093, DARK_STEEL);
    } else if (profile === 'destroyer') {
      const y0 = deckAt(18);
      house(P, 0, y0 - 0.1, 18, 4.7, 6.1, 5.22, 0.41, col.super);
      P.push(box(6.42, 0.52, 1.5, 0, y0 + 6.1, 18, DARK_STEEL));
      const y = deckAt(-49);
      for (const s of SIDES) {
        house(P, s * 4, y - 0.08, -49, 4.7, 1.12, 15.5, 0.79, col.super);
        for (let j = 0; j < 6; j++) P.push(box(2.8, 0.12, 0.27, s * 4, y + 1.06, -47 + j * 0.55, DARK_STEEL));
      }
      radome(0, -49, 1.63);
      for (const s of SIDES) radome(s * 4.46, -8, 1.09);
    } else if (profile === 'frigate') {
      const y = deckAt(-38);
      radome(0, -34, 1.38);
      P.push(cyl(0.083, 0.23, 7.5, 8, 0, y + 3.71, -38, col.trim));
      beam(P, [0, y + 7.3, -38], [0, 23.1, 11], 0.073, DARK_STEEL);
    } else {
      const y = deckAt(-19);
      house(P, 0, y - 0.1, -19, 2.6, 3.94, 3, 0.43, col.trim);
      P.push(cyl(0.06, 0.16, 5.4, 8, 0, y + 6.5, -19, DARK_STEEL), box(3, 0.14, 0.21, 0, y + 6.5, -19, DARK_STEEL));
    }
  }
}
