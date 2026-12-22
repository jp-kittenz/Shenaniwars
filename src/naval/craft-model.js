import * as THREE from 'three';
import { box, cyl, sphere, paint, DARK, STEEL, tubeZ, top, tubeX } from '../entities/models/kit.js';

/**
 * Fittings of the respawnable small craft (ship-defs.js CRAFT_SPECS), added to the generic hull / deck / deckhouse
 * build of ship-model.js. Everything is in the ship-local frame (+z bow, +x port, y = 0 waterline).
 *
 *  - RHIB: the inflatable collar round the gunwale, suspension jockey seats in two rows, the steering console under a
 *    T-top (Torsa) or a radar arch (Pampalona), the platform over the waterjets / the twin outboards on the transom.
 *  - Landing craft: the open vehicle well between high wing walls, the bow ramp (a gate leaf hinged at the bow,
 *    lowered by ships.js _gateStep exactly like a dock ship's stern gate: a vehicle ramp when down), benches along the
 *    well for the troops.
 *  - Missile boat: the hydrofoils and struts (PNV Sequite), seats on the open deck for a raiding squad.
 *  - Patrol boat: RHIBs in davits (launched lifeboat-style, crew.js / craft-ops.js) or on the stern ramp, troop
 *    places on the after deck, stacked supply pallets.
 *
 * Adds to the layout: `L.seats` ({x, y, z, yaw}: where a carried soldier sits / stands), `L.craft` (helm spot, the
 * hover / hoist point for a helicopter, the rope point on each side, the vehicle lane of a landing craft).
 */

const COLLAR_R = 0.3;

/** A round tube from a to b (inflatable collars, rails, struts). */
function tube(P, a, b, r, color, seg = 10) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz);
  if (len < 1e-3) return;
  const g0 = new THREE.CylinderGeometry(r, r, len, seg, 1, true), g = paint(g0.toNonIndexed(), color);
  g0.dispose(); g.deleteAttribute('uv');
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), q, new THREE.Vector3(1, 1, 1)));
  P.push(g);
}

/**
 * @param {any} Bd the ship builder (def, ext, glass, L, E, zStern, zBow)
 * @param {any} def
 * @param {any} col paint
 * @param {any} H helpers from ship-model.js
 */
export function fitCraft(Bd, def, col, H) {
  const L = Bd.L;
  L.seats = L.seats || [];
  L.craft = { cls: def.cls, helm: null, hoist: null, rope: [], lane: null, supply: def.supply || 0 };
  if (def.lines === 'rhib') fitAssaultBoat(Bd, def, col, H);
  else if (def.fit === 'rhib') fitRhib(Bd, def, col, H);
  else if (def.fit === 'lcraft') fitLandingCraft(Bd, def, col, H);
  else if (def.fit === 'missileboat') fitPegasus(Bd, def, col, H);
  else if (def.fit === 'patrolboat') fitPatrolBoat(Bd, def, col, H);
  // the rope points: amidships on each side, where a ship's crew drops a line or a boarding ladder comes down
  const zr = (Bd.zStern + Bd.zBow) / 2 - def.L * 0.05;
  for (const s of [1, -1]) L.craft.rope.push({ x: s * (H.edgeAt(Bd.E, zr) - 0.5), y: H.edgeY(Bd.E, zr), z: zr, side: s });
}

// ---------------------------------------------------------------------------------------------------- RHIB

function fitAssaultBoat(Bd, def, col, H) {
  const P = Bd.ext, L = Bd.L, y = def.D, z = def.console.z, zStern = Bd.zStern;
  for (const s of [-1, 1]) {
    const collar = Bd.E.slice(0, -1).map(([x2, y2, z2]) => [s * (x2 + 0.083), y2 + 0.07, z2]);
    collar.unshift([collar[0][0], y + 0.07, zStern - 0.39]);
    collar.push([0, def.D + def.bowRise + 0.07, Bd.zBow]);
    for (let j = 1; j < collar.length; j++) {
      const a = collar[j - 1], b = collar[j];
      tube(P, a, b, 0.246, def.collar, 16);
      P.push(sphere(0.247, ...a, def.collar, 1, 1, 1, 14, 10));
      const strake = ([x2, y2, z2]) => [x2 + s * 0.235, y2 + 0.029, z2];
      tube(P, strake(a), strake(b), 0.035, 0x384f67);
      if (j % 3 === 0 && j < collar.length - 1) {
        const [x2, y2, z2] = a;
        tube(P, [x2, y2 + 0.25, z2], [x2, y2 + 0.25, z2 - 0.37], 0.018, DARK);
        for (const z3 of [0, -0.37]) P.push(box(0.125, 0.06, 0.058, x2, y2 + 0.228, z2 + z3, STEEL));
      }
      if (j > 1) H.seg(L, a[0], a[2], b[0], b[2], y - 0.14, b[1] + 0.28, 0.085);
    }
    for (const z2 of [-2.86, -2.08, -1.3, -0.52, 1.92, 2.66]) {
      const x2 = 0.485 * s, edgeY = H.edgeY(Bd.E, z2);
      P.push(box(0.33, 0.063, 0.49, x2, edgeY + 0.024, z2, 0x45515a), cyl(0.065, 0.083, 0.37, 9, x2, edgeY + 0.22, z2, STEEL),
        box(0.38, 0.153, 0.48, x2, edgeY + 0.46, z2, DARK), box(0.36, 0.44, 0.105, x2, edgeY + 0.688, z2 - 0.237, DARK, -0.22),
        box(0.37, 0.055, 0.175, x2, edgeY + 0.115, z2 + 0.25, STEEL));
      for (const s2 of [-1, 1]) tube(P, [x2 + 0.158 * s2, edgeY + 0.04, z2 + 0.03], [x2 + 0.158 * s2, edgeY + 0.8, z2 - 0.292], 0.022, STEEL);
      L.seats.push({ x: x2, y: edgeY, z: z2, yaw: 0, sit: 0.54 });
    }
    const x = s * 0.52;
    for (const dz of [-0.31, 0.27]) tube(P, [x, y + 0.32, z + dz], [0.78 * x, y + 2.27, z - 0.42 + dz * 0.31], 0.044, 0x45515a);
    for (let j = 0; j < 4; j++) tube(P, [x, y + 0.61 + j * 0.35, z - 0.16 - j * 0.058], [x, y + 0.61 + j * 0.35, z + 0.22 - j * 0.093], 0.022, STEEL);
    P.push(box(0.48, 0.28, 1.31, x, y + 0.14, zStern + 0.76, col.hull), tubeZ(0.158, 0.23, zStern - 0.48, zStern + 0.13, x, -0.08, 12, DARK),
      tubeZ(0.125, 0.122, zStern - 0.51, zStern - 0.47, x, -0.08, 12, STEEL));
  }
  P.push(sphere(0.25, 0, y + def.bowRise + 0.07, Bd.zBow, def.collar),
    top([[-0.6, z - 0.4], [0.6, z - 0.4], [0.6, z + 0.18], [0.4, z + 0.45], [-0.4, z + 0.45], [-0.6, z + 0.18]], y, 0.98, col.super, 0.79),
    box(1.15, 0.11, 0.68, 0, y + 0.985, z, DARK), box(0.97, 0.085, 0.5, 0, y + 2.27, z - 0.42, 0x45515a),
    cyl(0.244, 0.266, 0.108, 16, 0, y + 2.36, z - 0.4, 0xe3e6df), cyl(0.027, 0.03, 0.45, 8, -0.38, y + 2.5, z - 0.46, DARK),
    sphere(0.065, -0.38, y + 2.74, z - 0.46, 0xcc4943), box(1.77, 0.135, 1.23, 0, y + 0.064, zStern + 0.6, col.deck));
  Bd.glass.push(box(0.93, 0.41, 0.039, 0, y + 1.21, z + 0.25, 0x85a3b2, -0.38));
  for (const s of [-1, 1]) P.push(box(0.36, 0.24, 0.065, s * 0.22, y + 0.82, z - 0.344, 0x19373d, -0.11));
  P.push(cyl(0.15, 0.15, 0.08, 12, 0, y + 0.7, z - 0.418, DARK, Math.PI / 2));
  L.craft.helm = { x: 0, y, z: z - 0.79, yaw: 0 };
  L.stations.push({ ...L.craft.helm, kind: 'helm', room: -1 });
  L.craft.hoist = { x: 0, y, z: -3.58 };
  let last;
  for (let z2 = -4; z2 < 4; z2 += 0.6) {
    const node = H.node(L, Math.abs(z2 - z) < 0.72 ? 0.94 : 0, H.edgeY(Bd.E, z2), z2);
    if (last !== undefined) H.link(L, last, node);
    L.deckNodes.push(node);
    last = node;
  }
}

function fitRhib(Bd, def, col, H) {
  const P = Bd.ext, L = Bd.L, E = Bd.E, zS = Bd.zStern, zB = Bd.zBow;
  const deck = def.D, cc = def.collar || 0x4c5154;
  // the collar: a tube round the gunwale from the transom (its sponson ends a little past it) to the bow
  for (const s of [1, -1]) {
    let last = null;
    for (let i = 0; i < E.length; i++) {
      const e = E[i], p = [s * (e[0] + COLLAR_R * 0.55), e[1] + 0.05, e[2]];
      if (i === 0) { const q = [p[0], p[1] - 0.02, p[2] - 0.55]; tube(P, q, p, COLLAR_R, cc); P.push(sphere(COLLAR_R, q[0], q[1], q[2], cc, 1, 1, 1, 10, 6)); }
      if (last) tube(P, last, p, COLLAR_R, cc);
      last = p;
    }
    // the walker's gunwale: low (a man can step over it into the water), but it holds the seated
    H.seg(L, s * (E[1][0] - 0.1), E[1][2], s * (E[E.length - 3][0] - 0.1), E[E.length - 3][2], deck - 0.3, deck + 0.55, 0.12);
    // the rubbing strake and grab line along the collar
    for (let i = 2; i < E.length - 2; i += 3) {
      const e = E[i], f = E[Math.min(E.length - 1, i + 3)];
      H.beam(P, [s * (e[0] + COLLAR_R * 0.6), e[1] + 0.33, e[2]], [s * (f[0] + COLLAR_R * 0.6), f[1] + 0.33, f[2]], 0.025, 0x1d1f20);
    }
  }
  P.push(sphere(COLLAR_R * 1.05, 0, E[E.length - 1][1] + 0.05, E[E.length - 1][2], cc, 1, 1, 1, 10, 6));
  // the console (with its windscreen), the coxswain's place behind it
  const cz = def.console ? def.console.z : 0;
  P.push(box(1.05, 1.05, 0.9, 0, deck + 0.52, cz, col.super || 0x6c7275), box(1.1, 0.06, 0.95, 0, deck + 1.07, cz, DARK));
  Bd.glass.push(box(1.0, 0.42, 0.05, 0, deck + 1.3, cz + 0.32, 0x9fb7c4, -0.45));
  P.push(box(0.5, 0.25, 0.08, 0, deck + 1.0, cz - 0.4, 0x22282b), cyl(0.18, 0.18, 0.04, 10, 0, deck + 1.0, cz - 0.48, DARK, Math.PI / 2 - 0.4));
  L.craft.helm = { x: 0, y: deck, z: cz - 0.85, yaw: 0 };
  L.stations.push({ kind: 'helm', x: 0, y: deck, z: cz - 0.85, yaw: 0, room: -1 });
  for (const sx of [-1, 1]) {
    tube(P, [sx * 0.65, deck, cz + 0.42], [sx * 0.55, deck + 2.28, cz - 0.44], 0.055, STEEL);
    tube(P, [sx * 0.65, deck, cz - 0.31], [sx * 0.59, deck + 1.32, cz - 0.09], 0.04, STEEL);
    P.push(box(0.32, 0.19, 0.065, sx * 0.311, deck + 1.02, cz - 0.463, 0x477488), cyl(0.014, 0.021, 0.88, 6, sx * 0.54, deck + 2.77, cz - 0.44, DARK));
    for (let za = -5; za < 3.95; za += 0.72) {
      const x = sx * (H.edgeAt(E, za) + 0.19), y = H.edgeY(E, za);
      P.push(box(0.15, 0.086, 0.24, x, y + 0.352, za, DARK));
    }
  }
  P.push(box(1.36, 0.11, 0.54, 0, deck + 2.29, cz - 0.44, cc), cyl(0.22, 0.25, 0.18, 14, 0, deck + 2.42, cz - 0.44, 0xd3d7d6),
    cyl(0.043, 0.055, 0.35, 8, 0, deck + 2.65, cz - 0.44, STEEL), sphere(0.071, 0, deck + 2.854, cz - 0.44, 0xffffda));
  // jockey seats: two rows either side of the centreline, aft of the console then forward of it
  const n = def.seats, rows = Math.ceil(n / 2);
  for (let i = 0; i < rows; i++) {
    const z = cz - 1.69 - i * 0.928;
    for (const s of [1, -1]) {
      if (L.seats.length >= n) break;
      const x = s * 0.56;
      P.push(cyl(0.05, 0.06, 0.5, 6, x, deck + 0.25, z, STEEL), box(0.34, 0.2, 0.62, x, deck + 0.6, z, 0x1f2224));
      P.push(box(0.36, 0.08, 0.08, x, deck + 0.74, z + 0.27, STEEL), box(0.3, 0.3, 0.06, x, deck + 0.82, z - 0.28, 0x1f2224));
      L.seats.push({ x, y: deck, z, yaw: 0, sit: 0.62 });
    }
  }
  // aft: the platform over the waterjets (Torsa), or the twin outboards on the transom (Pampalona)
  if (def.platform) {
    P.push(box(1.9, 0.22, 1.5, 0, deck + 0.11, zS + 0.75, col.deck));
    H.walk(L, -0.95, 0.95, zS + 0.05, zS + 1.5, deck + 0.22);
    for (let k = 0; k < (def.jets || 2); k++) {
      const x = (k - ((def.jets || 2) - 1) / 2) * 0.9;
      P.push(box(0.5, 0.45, 0.7, x, -0.15, zS - 0.25, DARK), cyl(0.18, 0.2, 0.3, 10, x, -0.15, zS - 0.65, 0x2a2c2e, Math.PI / 2));
    }
  }
  // the walker's way fore and aft, and the hoist point for a helicopter (the clear deck aft of the console)
  const ids = [];
  for (let z = zS + 1; z < zB - 1.2; z += 1.8) ids.push(H.node(L, Math.abs(z - cz) < 0.9 ? 0.95 : 0, deck, z));
  for (let i = 0; i + 1 < ids.length; i++) H.link(L, ids[i], ids[i + 1]);
  L.deckNodes.push(...ids);
  L.craft.hoist = { x: 0, y: deck, z: cz - 2.2 };
}

// ---------------------------------------------------------------------------------------------------- landing craft

function fitLandingCraft(Bd, def, col, H) {
  const P = Bd.ext, L = Bd.L, E = Bd.E, zB = Bd.zBow;
  const deck = def.D, cg = def.cargo, hw = cg.w / 2, wallH = def.stations ? 0.42 : def.lines ? 1.03 : 2.1;
  const zh = zB - 0.35;                 // the ramp's hinge, at the bow
  const z0 = cg.z0, len = zh - z0, zm = (z0 + zh) / 2;
  // wing walls: from the well's side out to the hull side, full length of the well, their tops a walkway
  for (const s of [1, -1]) {
    const xo = H.edgeAt(E, zm), wW = Math.max(0.6, xo - hw);
    if (def.lines || def.stations) {
      const gunwale = (z) => [s * Math.max(hw + 0.12, H.edgeAt(E, z)), deck + wallH + 0.84 * Math.max(0, z - 5) / (zh - 5), z];
      for (let j = 0; j < 20; j++) {
        const z = z0 + len * j / 20, hz = z0 + len * (j + 1) / 20, [x, y] = gunwale(z), [x2, y2] = gunwale(hz), x3 = s * hw, width = Math.abs((x + x2) / 2 - x3),
          x4 = (x + x2 + 2 * x3) / 4, h = (y + y2) / 2;
        P.push(top([[x3, z], [x, z], [x2, hz], [x3, hz]], deck - 0.02, h - deck + 0.02, col.hull));
        H.beam(P, [x, y, z], [x2, y2, hz], 0.116, col.trim);
        H.beam(P, [x3, y + 0.61, z], [x3, y2 + 0.61, hz], 0.046, STEEL);
        P.push(cyl(0.035, 0.035, 0.74, 7, x3, y + 0.247, z, STEEL));
        if (j % 3 === 0) P.push(box(0.17, 0.18, 0.34, x4, h + 0.065, (z + hz) / 2, STEEL));
        H.walk(L, x4 - width / 2, x4 + width / 2, z, hz, y, y2);
        L.colliders.push({ x: x4, y: (h + deck) / 2, z: (z + hz) / 2, hx: width / 2, hy: (h - deck) / 2, hz: (hz - z) / 2 });
      }
      H.seg(L, s * hw, z0, s * hw, zh, deck - 0.3, deck + wallH, 0.1);
    } else {
      P.push(box(wW, wallH, len, s * (hw + wW / 2), deck + wallH / 2, zm, col.hull));
      P.push(box(wW + 0.05, 0.08, len, s * (hw + wW / 2), deck + wallH + 0.04, zm, col.deck));
      P.push(box(0.05, 0.05, len, s * (hw + 0.06), deck + wallH + 0.9, zm, 0xc9c2b0));
      for (let z = z0 + 1; z < zh; z += 2.4) {
        // the gussets along the inside of the coaming, the stanchions of the wing rail
        P.push(box(0.12, wallH - 0.2, 0.18, s * (hw + 0.06), deck + wallH / 2, z, 0x5f676b));
        P.push(box(0.04, 0.9, 0.04, s * (hw + 0.06), deck + wallH + 0.45, z, 0x9aa1a6));
      }
      H.seg(L, s * hw, z0, s * hw, zh, deck - 0.3, deck + wallH, 0.1);
      L.colliders.push({ x: s * (hw + wW / 2), y: deck + wallH / 2, z: zm, hx: wW / 2, hy: wallH / 2, hz: len / 2 });
      // the well's side walkway on the wing wall's top (a man there can step down the ladders at the well's after end)
      H.walk(L, s > 0 ? hw : hw - wW - hw * 2, s > 0 ? hw + wW : -hw, z0 + 0.6, zh - 0.6, deck + wallH + 0.08);
    }
    // the benches along the well's sides for the troops (seated facing in)
    const nb = Math.ceil((def.seats || 20) / 2), step = (len - 2.2) / nb;
    P.push(box(0.42, 0.08, len - 2, s * (hw - 0.3), deck + 0.48, zm, 0x6a5a46));
    for (let z = z0 + 1.2; z < zh - 0.8; z += 2.4) P.push(box(0.36, 0.46, 0.08, s * (hw - 0.3), deck + 0.22, z, 0x5f676b));
    for (let k = 0; k < nb; k++) L.seats.push({ x: s * (hw - 0.55), y: deck, z: z0 + 1.2 + (k + 0.5) * step, yaw: s > 0 ? -Math.PI / 2 : Math.PI / 2, sit: 0.5 });
  }
  // the well floor: non-skid with the tie-down rings and lane lines
  P.push(box(cg.w, 0.05, len, 0, deck + 0.025, zm, col.deck));
  if (def.stations) {
    for (let z = z0 + 0.14; z < zh; z += 0.235) for (const s of [-1, 1]) P.push(box(1.77, 0.029, 0.084, s * 1.18, deck + 0.061, z, 0x303a3e));
    for (let z = z0 + 1; z < zh; z += 3.7) P.push(cyl(0.116, 0.116, 0.024, 10, 0, deck + 0.058, z, STEEL));
  } else for (const x of [-0.9, 0.9]) P.push(box(0.1, 0.01, len - 1, x, deck + 0.055, zm, 0xd8b23a));
  for (let z = z0 + 1.5; z < zh - 1; z += 2.2) for (const lx of [-hw + 0.5, hw - 0.5]) P.push(cyl(0.09, 0.09, 0.04, 8, lx, deck + 0.06, z, STEEL));
  // the bow ramp: one leaf hinged on the bow sill, up at sea (it is the bow), down onto the beach or the slip
  const rl = def.ramp.len, rw = Math.min(def.ramp.w, cg.w + 0.4);
  const gp = [box(rw, rl, 0.3, 0, rl / 2, 0.15, col.hull)];
  for (let k = 0.5; k < rl - 0.2; k += 0.45) gp.push(box(rw - 0.3, 0.05, 0.06, 0, k, -0.03, 0x55595c));
  for (const sx of [-1, 1]) gp.push(box(0.16, rl, 0.36, sx * (rw / 2 - 0.08), rl / 2, 0.15, 0x5f676b), box(0.3, 0.3, 0.5, sx * (rw / 2 - 0.3), 0.15, 0.1, 0x3a3d40));
  // the ramp's winch wires, from the leaf's top to the wing walls' forward ends
  gp.push(box(rw, 0.12, 0.12, 0, rl - 0.06, 0.32, DARK));
  L.gate = { y: deck, z: zh, len: rl, w: rw, geo: gp, dir: 1 };
  L.well = { x0: -hw, x1: hw, z0, z1: zh, y: deck };
  // the vehicle lane: down the middle of the well, vehicles parked nose to the ramp from the after end forward
  L.craft.lane = { x: 0, z0: z0 + 0.6, z1: zh - 0.4, w: cg.w - 0.4, y: deck };
  L.craft.hoist = { x: 0, y: deck, z: zm };
  // the walker's well: a line of waypoints down it, to the ramp
  const ids = [];
  for (let z = z0 + 1; z < zh - 0.5; z += 2.5) ids.push(H.node(L, 0, deck, z));
  for (let i = 0; i + 1 < ids.length; i++) H.link(L, ids[i], ids[i + 1]);
  L.deckNodes.push(...ids);
  L.craft.rampNode = ids[ids.length - 1];
  // the helm is in the wheelhouse (its bridge station); the coxswain's spot is in front of it if it has none
  if (def.lines || def.stations) helmFromBridge(Bd, def);
  else L.craft.helm = { x: 0, y: deck, z: z0 - 1.6, yaw: 0 };
}

// ---------------------------------------------------------------------------------------------------- missile boat

function fitPegasus(Bd, def, col, H) {
  const ext = Bd.ext, foils = def.foils;
  if (foils) {
    const y = -foils.depth;
    for (const on of [0, -1, 1]) {
      const x = on * foils.span / 2, z = on ? foils.az : foils.fz, x2 = on ? 2.64 : 2.1, h = (on ? 1.6 : -0.45) - y;
      if (on) ext.push(tubeX(0.54, 1.6, x - on * 0.36, 1.55, z, 12, col.trim), tubeX(0.4, 0.14, x + on * 0.44, 1.55, z, 12, col.super));
      ext.push(top([[x - 0.17, z - 0.9], [x + 0.17, z - 0.9], [x + 0.21, z + 0.74], [x, z + 1], [x - 0.21, z + 0.74]], y, h, col.hull, 0.84, [0, 0.28]),
        tubeZ(0.33, 0.27, z - 1.6, z + 1, x, y, 12, col.trim), sphere(0.28, x, y, z + 1, col.trim, 1, 1, 2),
        top([[x - x2, z - 0.95], [x, z - 0.62], [x + x2, z - 0.95], [x + x2, z - 0.16], [x, z + 0.7], [x - x2, z - 0.16]], y - 0.09, 0.18, col.hull, 0.96));
    }
  }
  deckSeats(Bd, def, H, def.seats || 8);
  helmFromBridge(Bd, def);
}

// ---------------------------------------------------------------------------------------------------- patrol boat

function fitPatrolBoat(Bd, def, col, H) {
  const P = Bd.ext, L = Bd.L, E = Bd.E;
  // the RHIBs in their davits (amidships, either side) — launched like the lifeboats, with a squad aboard
  const n = def.davits || 0;
  for (let k = 0; k < n; k++) {
    const side = def.sternRamp ? 0 : k % 2 === 0 ? 1 : -1;
    if (def.sternRamp) {
      // on the stern ramp: the RHIB sits in a cradle on the after deck, nose forward, and slides out over the transom
      const z = Bd.zStern + 4.2, y = H.deckYAt(Bd, z, 0);
      const x2 = def.stations ? -1.64 : 0;
      P.push(box(2.4, 0.12, 6.8, x2, y + 0.06, z, 0x3a3d40));
      for (const sx of [-0.8, 0.8]) P.push(box(0.2, 0.2, 6.4, sx + x2, y + 0.2, z, DARK));
      L.boats.push({ x: 0, y, z: z + 4.2, side: 1, boat: { x: x2, y: y + 0.35, z }, geo: 'rhib', ramp: true });
      continue;
    }
    const z = def.lines ? -5.6 : -def.L * 0.06 + Math.floor(k / 2) * 9, w = def.lines ? 3.76 : H.edgeAt(E, z) + 1.5, yD = H.edgeY(E, z), x = side * w, y = yD + 1.6;
    for (const dz of [-2.4, 2.4]) {
      H.beam(P, [side * (w - 1.6), yD, z + dz], [side * (w + 0.1), y + 2.4, z + dz], 0.2, col.trim || 0x8d9396);
      P.push(box(0.45, 0.24, 0.24, side * (w + 0.05), y + 2.4, z + dz, STEEL));
      H.beam(P, [x, y + 2.3, z + dz], [x, y + 1.2, z + dz], 0.04, 0x2a2c2e);
    }
    P.push(box(0.6, 0.6, 5.6, side * (w - 1.7), yD + 0.3, z, col.trim || 0x8d9396));
    L.boats.push({ x: side * (w - 2.6), y: yD, z, side, boat: { x, y, z }, geo: 'rhib' });
  }
  // supply pallets lashed on the after deck (a resupply run hands them over at the beach)
  if (def.supply && !def.stations) {
    const z = def.lines ? -17.8 : Bd.zStern + (def.sternRamp ? 10.5 : 8), y = H.deckYAt(Bd, z, 0);
    for (let k = 0; k < Math.min(def.supply, 6); k++) {
      const x = (k % 2 ? 1 : -1) * 1.0, zz = z + Math.floor(k / 2) * 1.4;
      P.push(box(1.1, 0.12, 1.1, x, y + 0.06, zz, 0x7a5a36), box(1.0, 0.8, 1.0, x, y + 0.52, zz, k % 3 ? 0x5f6a3a : 0x6b5a3a));
    }
  }
  deckSeats(Bd, def, H, def.seats || 12);
  helmFromBridge(Bd, def);
}

// ---------------------------------------------------------------------------------------------------- shared

/** Places for carried troops on the open deck: two files abreast, clear of mounts, deckhouses, pads and boats. */
function deckSeats(Bd, def, H, n) {
  const L = Bd.L, E = Bd.E;
  const busy = (x, z) => (def.blocks || []).some((b) => z > b.z0 - 1.2 && z < b.z1 + 1.2 && Math.abs(x - (b.x || 0)) < b.w / 2 + 0.8) ||
    def.profile === 'pegasus' && Math.hypot(x, z + 12) < 1.25 ||
    L.holes.some((hole) => x >= hole.x0 - 0.4 && x <= hole.x1 + 0.4 && z >= hole.z0 - 0.4 && z <= hole.z1 + 1)
    || def.mounts.some((m) => Math.hypot(m.x - x, m.z - z) < (m.type === 'ashm' || m.type === 'lacm' ? 3.6 : 2.4))
    || L.boats.some((b) => Math.abs(b.boat.z - z) < 4 && (b.ramp || Math.sign(b.x) === Math.sign(x)))
    || (def.pads || []).some((p) => Math.hypot(p.x - x, p.z - z) < 7);
  const zs = [];
  for (let z = Bd.zStern + 2.5; z < Bd.zBow - def.L * 0.12; z += 1.0) zs.push(z);
  // after deck first (the troops muster aft, the bridge watches them), then the forecastle
  for (const z of zs) {
    if (L.seats.length >= n) break;
    const w = H.edgeAt(E, z) - 1.4;
    if (w < 0.9) continue;
    for (const x of w > 2.2 ? [w * 0.55, 0, -w * 0.55] : [w * 0.45, -w * 0.45]) {
      if (L.seats.length >= n || busy(x, z)) continue;
      L.seats.push({ x, y: H.deckYAt(Bd, z, x), z, yaw: 0, sit: 0 });
    }
  }
  // the hoist point: the pad if she has one, else the clearest open deck aft
  const p = (def.pads || [])[0];
  L.craft.hoist = p ? { x: p.x, y: H.deckYAt(Bd, p.z, p.x), z: p.z } : (L.seats[0] ? { x: 0, y: L.seats[0].y, z: L.seats[0].z } : { x: 0, y: def.D, z: Bd.zStern + 3 });
}

function helmFromBridge(Bd, def) {
  const st = Bd.L.stations.find((s) => s.kind === 'helm');
  Bd.L.craft.helm = st ? { x: st.x, y: st.y, z: st.z, yaw: st.yaw || 0 } : { x: 0, y: def.D, z: 0, yaw: 0 };
}

/**
 * A davit RHIB / tender (patrol boats): a grey collar round a dark deep-V hull, the console amidships, seats aft of
 * it. Centred on its keel line like davitBoatGeo, gunwale about 0.5 m up, 7 m long.
 */
export function tenderBoatGeo(team) {
  const P = [], cc = team === 0 ? 0x3e4441 : 0x4c5154, hull = team === 0 ? 0x2f3331 : 0x34383a;
  // the hull: a tapered box, a V under it
  P.push(box(2.0, 0.55, 6.4, 0, 0.15, -0.2, hull), box(1.1, 0.35, 5.6, 0, -0.25, -0.1, hull));
  // the collar: two tubes meeting at the bow
  for (const s of [1, -1]) { tube(P, [s * 1.05, 0.48, -3.5], [s * 1.05, 0.48, 1.6], 0.28, cc); tube(P, [s * 1.05, 0.48, 1.6], [s * 0.15, 0.6, 3.4], 0.28, cc); }
  P.push(sphere(0.29, 0, 0.62, 3.45, cc, 1, 1, 1, 10, 6));
  P.push(box(0.8, 0.8, 0.7, 0, 0.8, 0.4, 0x6c7275), box(0.8, 0.3, 0.05, 0, 1.3, 0.72, 0x9fb7c4));
  for (let k = 0; k < 3; k++) for (const sx of [-0.45, 0.45]) P.push(box(0.3, 0.5, 0.5, sx, 0.65, -0.8 - k * 0.8, 0x1f2224));
  P.push(box(0.5, 0.7, 0.55, 0, 0.75, -3.6, 0x1b1d1f));
  return P;
}
