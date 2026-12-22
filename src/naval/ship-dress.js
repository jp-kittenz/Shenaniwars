import { box, cyl, sphere, DARK, STEEL } from '../entities/models/kit.js';

/**
 * Ship dressing: the small things that make a warship read as one rather than as a stack of boxes. Every part is
 * seated on (or braced to) the surface it belongs to — nothing floats, nothing sticks through a wall:
 *
 *  - superstructure: a strake at each level line, louvred vent panels on the faces (tilted with the skin), raft
 *    canister racks, whip antennas, SATCOM domes and equipment boxes on the roofs; on carrier islands, railed
 *    catwalks braced out from the faces;
 *  - open decks: mooring bollards along the edges, the anchor windlass with its cables to the hawse pipes, the anchors
 *    in their pockets, the jackstaff and the ensign staff, small deck hatches;
 *  - carriers: galleries (catwalks) under the flight deck edge, folding whip masts lowered outboard, the hangar
 *    openings behind the deck-edge elevators, the landing aid on its sponson.
 *
 * Helpers from ship-model.js come in through H (beam, deckYAt, edgeAt, edgeY, meshX, skinRing).
 */

const RAIL = 0x9aa1a6, RAFT = 0xe6e3da, VENT = 0x4f565b;

/** Stable per-ship random stream. */
function rngOf(key) {
  let a = 0;
  for (let i = 0; i < key.length; i++) a = Math.imul(a ^ key.charCodeAt(i), 2654435761);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A point on a skin level's face e (0 port, 2 fore, 4 stbd, 6 aft) at fraction u along it and height y, its tilt. */
function facePt(H, lv, e, u, y) {
  const Rb = H.skinRing(lv, 0), Rt = H.skinRing(lv, 1), k = (y - lv.y) / (lv.yt - lv.y);
  const P = (R) => [R[e][0] + (R[e + 1][0] - R[e][0]) * u, R[e][1] + (R[e + 1][1] - R[e][1]) * u];
  const b = P(Rb), t = P(Rt);
  const [nx, nz] = FACE_N[e], x = b[0] + (t[0] - b[0]) * k, z = b[1] + (t[1] - b[1]) * k;
  // (the lean along the face's own normal: positive inwards)
  const lean = Math.atan(((b[0] - t[0]) * nx + (b[1] - t[1]) * nz) / (lv.yt - lv.y));
  const len = Math.hypot(Rb[e + 1][0] - Rb[e][0], Rb[e + 1][1] - Rb[e][1]);
  return { x, z, lean, len };
}

const FACE_N = { 0: [1, 0], 2: [0, 1], 4: [-1, 0], 6: [0, -1] };
/** A thin panel lying on face e (w along it, h up it, d proud), tilted with the skin. */
function facePanel(P, H, lv, e, u, y, w, h, d, color) {
  const f = facePt(H, lv, e, u, y), n = FACE_N[e], off = d / 2 - 0.01;
  const x = f.x + n[0] * off, z = f.z + n[1] * off;
  if (e === 0) P.push(box(d, h, w, x, y, z, color, 0, 0, f.lean));
  else if (e === 4) P.push(box(d, h, w, x, y, z, color, 0, 0, -f.lean));
  else if (e === 2) P.push(box(w, h, d, x, y, z, color, -f.lean, 0, 0));
  else P.push(box(w, h, d, x, y, z, color, f.lean, 0, 0));
  return f;
}

/** Is the stretch [a0, a1] (absolute along-face coordinate) of a face clear of its openings? */
function faceClear(lv, k, a0, a1) { return !(lv.ops[k] || []).some((o) => o.a1 > a0 - 0.4 && o.a0 < a1 + 0.4); }

/** Is (x, z) clear of masts, radars, funnels and mounts by r? */
function clearOfKit(def, x, z, r) {
  for (const l of [def.masts, def.radars, def.funnels, def.mounts]) for (const m of l || []) {
    const rr = r + (m.size ? m.size * 1.2 : m.w ? Math.max(m.w, m.d) / 2 : m.type ? 2.5 : 1.8);
    if (Math.hypot(m.x - x, m.z - z) < rr) return false;
  }
  return true;
}

// ----------------------------------------------------------------------------------------------- superstructure

export function dressBlocks(Bd, col, H) {
  const def = Bd.def, P = Bd.ext, rng = rngOf(def.key + ':dress');
  const blocks = Bd.blocks || [];
  for (let bi = 0; bi < blocks.length; bi++) {
    const out = blocks[bi], b = (def.blocks || [])[bi], sk = out.skin;
    if (!sk || !b) continue;
    const hangar = b.kind === 'hangar';
    const sloped = ['sanantonio', 'burke', 'pegasus'].includes(def.profile), lv2 = sk[0];
    if (lv2 && def.fit !== 'rhib') {
      const y = lv2.yt - 0.38;
      for (const [e, face] of [[0, 'p'], [4, 's']]) {
        const count = Math.max(1, Math.round(facePt(H, lv2, e, 0.5, y).len / 9));
        for (let k = 0; k < count; k++) {
          const u = (k + 0.5) / count, at = facePt(H, lv2, e, u, y);
          if (!(at.len < 2 || !faceClear(lv2, face, at.z - 0.26, at.z + 0.26))) {
            facePanel(P, H, lv2, e, u, y + 0.1, 0.54, 0.08, 0.24, VENT);
            facePanel(P, H, lv2, e, u, y, 0.44, 0.13, 0.16, 0xf2d6a8);
            Bd.L.lights.push({ kind: 'passage', x: at.x + FACE_N[e][0] * 0.2, y, z: at.z });
          }
        }
      }
    }
    // strakes at the level lines (a shadow line round the block, the deck edges of the levels inside)
    for (let i = 1; !sloped && i < sk.length; i++) {
      const R = H.skinRing(sk[i], 0), y = sk[i].y;
      for (let k = 0; k < R.length; k++) { const a = R[k], c = R[(k + 1) % R.length]; H.beam(P, [a[0], y, a[1]], [c[0], y, c[1]], 0.13, col.trim); }
    }
    if (!hangar) {
      // louvred vent panels sloped the long faces of the lower levels
      for (let i = 0; i < Math.min(2, sk.length - 1); i++) {
        const lv = sk[i], y = lv.y + 1.55;
        for (const [e, k] of [[0, 'p'], [4, 's']]) {
          const f0 = facePt(H, lv, e, 0, y), n = Math.max(1, Math.floor(f0.len / 9));
          for (let j = 0; j < n; j++) {
            const u = (j + 0.5 + (rng() - 0.5) * 0.3) / n, a = e === 0 ? f0.z : f0.z;
            const fp = facePt(H, lv, e, u, y), along = fp.z;
            if (!faceClear(lv, k, along - 1.0, along + 1.0) || rng() < 0.35) continue;
            void a;
            facePanel(P, H, lv, e, u, y, 1.6, 0.95, 0.08, VENT);
            for (const dy of [-0.28, 0, 0.28]) facePanel(P, H, lv, e, u, y + dy, 1.4, 0.06, 0.12, 0x3b4146);
          }
        }
      }
      // a plaque-like bulkhead light and a fire hose station beside each level-0 door
      const lv0 = sk[0];
      for (const [e, k] of [[0, 'p'], [4, 's']]) {
        for (const o of lv0.ops[k] || []) {
          if (o.h0 > lv0.y + 0.05) continue;
          const f0 = facePt(H, lv0, e, 0, lv0.y + 1), f1 = facePt(H, lv0, e, 1, lv0.y + 1);
          const a = o.a1 + 0.55, u = (a - f0.z) / ((f1.z - f0.z) || 1);
          if (u > 0.05 && u < 0.95 && faceClear(lv0, k, a - 0.3, a + 0.3)) {
            facePanel(P, H, lv0, e, u, lv0.y + 1.2, 0.5, 0.7, 0.18, 0xa8302a);
            const at = facePanel(P, H, lv0, e, u, lv0.y + 2.3, 0.22, 0.16, 0.14, 0xe8e2c8);
            Bd.L.lights.push({ kind: 'passage', x: at.x + FACE_N[e][0] * 0.19, y: lv0.y + 2.3, z: at.z });
          }
        }
      }
    }
    if (sloped) {
      if (def.profile === 'sanantonio' && bi !== 1 && !hangar) {
        const lv = sk[sk.length - 2];
        for (const e of [0, 4]) {
          const u = bi === 0 ? 0.28 : 0.48, w = bi === 0 ? 6.1 : 3.4, y = lv.y + 1.58;
          facePanel(P, H, lv, e, u, y, w, 1.7, 0.14, VENT);
          for (let k = -2; k <= 2; k++) facePanel(P, H, lv, e, u, y + k * 0.31, w - 0.14, 0.105, 0.21, col.trim);
        }
      }
      continue;
    }
    // the roof: whip antennas at the corners, SATCOM domes, equipment boxes, raft canister racks
    const top = sk[sk.length - 1], Rt = H.skinRing(top, 1), yR = top.yt;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of Rt) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    const W = x1 - x0, D = z1 - z0;
    if (W < 3 || D < 3) continue;
    const ins = Math.max(top.cf, top.ca, 0.6) + 0.5;
    const spots = [[x0 + ins, z0 + ins], [x1 - ins, z0 + ins], [x0 + ins, z1 - ins], [x1 - ins, z1 - ins]];
    for (const [ax, az] of spots) {
      if (rng() < 0.4 || !clearOfKit(def, ax, az, 1.2)) continue;
      const hh = 5 + rng() * 4;
      P.push(cyl(0.16, 0.2, 0.5, 6, ax, yR + 0.25, az, DARK), cyl(0.035, 0.07, hh, 5, ax, yR + 0.5 + hh / 2, az, STEEL));
    }
    if (!hangar && W > 6) {
      const nd = b.kind === 'island' ? 2 : D > 18 ? 2 : 1;
      for (let k = 0, placed = 0; k < 12 && placed < nd; k++) {
        const x = x0 + ins + 0.6 + rng() * Math.max(0.1, W - 2 * ins - 1.2), z = z0 + ins + 0.6 + rng() * Math.max(0.1, D - 2 * ins - 1.2);
        if (!clearOfKit(def, x, z, 2.2) || Math.abs(x - (x0 + x1) / 2) < 0.6) continue;
        const r = 0.7 + rng() * 0.4;
        P.push(cyl(0.3, 0.38, 0.9, 8, x, yR + 0.45, z, col.trim), sphere(r, x, yR + 0.9 + r * 0.2, z, 0xe8e6de, 1, 1, 1, 12, 8));
        placed++;
      }
      for (let k = 0; k < 2; k++) {
        const x = x0 + ins + rng() * Math.max(0.1, W - 2 * ins), z = z0 + ins + rng() * Math.max(0.1, D - 2 * ins);
        if (!clearOfKit(def, x, z, 2.0)) continue;
        P.push(box(1.3, 0.9, 1.0, x, yR + 0.45, z, col.super), box(1.36, 0.08, 1.06, x, yR + 0.94, z, col.trim));
      }
    }
    // raft canisters racked along the roof edges of escort deckhouses
    if (!b.base && !hangar && W > 7 && D > 10) {
      for (const sd of [1, -1]) {
        const x = sd > 0 ? x1 - 0.9 : x0 + 0.9;
        for (let k = 0; k < 4; k++) {
          const z = z0 + ins + 1.2 + k * 1.7;
          if (z > z1 - ins - 1 || !clearOfKit(def, x, z, 1.4)) continue;
          P.push(cyl(0.34, 0.34, 1.35, 10, x, yR + 0.52, z, RAFT, Math.PI / 2), box(0.12, 0.1, 1.3, x, yR + 0.86, z, 0x2a2c2e));
          for (const dz of [-0.4, 0.4]) P.push(box(0.62, 0.22, 0.1, x, yR + 0.11, z + dz, VENT));
        }
      }
    }
    // carrier islands: railed catwalks out from the outboard and forward faces, knee-braced to the skin
    if (b.base) {
      for (let i = 1; i < sk.length - 1; i++) {
        const lv = sk[i], y = lv.y + 0.02;
        for (const e of [(b.x || 0) < 0 ? 4 : 0, 2]) {
          if (e === 2 && i % 2 === 0) continue;
          const n = FACE_N[e], f0 = facePt(H, lv, e, 0.12, y), f1 = facePt(H, lv, e, 0.88, y), depth = 1.3;
          const ax = f0.x + n[0] * depth / 2, az = f0.z + n[1] * depth / 2, bx = f1.x + n[0] * depth / 2, bz = f1.z + n[1] * depth / 2;
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 2) continue;
          const cx = (ax + bx) / 2, cz = (az + bz) / 2, along = Math.abs(bx - ax) > Math.abs(bz - az);
          P.push(along ? box(len, 0.12, depth + 0.1, cx, y - 0.06, cz, DARK) : box(depth + 0.1, 0.12, len, cx, y - 0.06, cz, DARK));
          const ox = n[0] * depth / 2, oz = n[1] * depth / 2;
          for (const hh of [0.5, 1.0]) H.beam(P, [ax + ox, y + hh, az + oz], [bx + ox, y + hh, bz + oz], 0.045, RAIL);
          const np = Math.max(2, Math.round(len / 2.5));
          for (let q = 0; q <= np; q++) {
            const t = q / np, px = ax + (bx - ax) * t + ox, pz = az + (bz - az) * t + oz;
            P.push(box(0.05, 1.0, 0.05, px, y + 0.5, pz, RAIL));
            if (q % 2 === 0) H.beam(P, [px - n[0] * (depth + 0.05), y - 1.1, pz - n[1] * (depth + 0.05)], [px - n[0] * 0.05, y - 0.1, pz - n[1] * 0.05], 0.09, col.trim);
          }
        }
      }
    }
  }
}

// ----------------------------------------------------------------------------------------------- open decks

export function dressDeck(Bd, col, H) {
  const def = Bd.def, P = Bd.ext, L = Bd.L, E = Bd.E, zS = Bd.zStern, zB = Bd.zBow;
  const fullFD = def.flightDeck && !def.flightDeck.aftOnly;
  if (fullFD) return;
  const busy = (x, z, r) => {
    if (!clearOfKit(def, x, z, r)) return true;
    if ((def.blocks || []).some((b) => z > b.z0 - r && z < b.z1 + r && Math.abs(x - (b.x || 0)) < b.w / 2 + r)) return true;
    if ((def.pads || []).some((p) => Math.hypot(p.x - x, p.z - z) < 8 + r)) return true;
    if ((L.brows || []).some((b) => Math.abs(b.z - z) < 3 + r && Math.sign(b.x) === Math.sign(x))) return true;
    if (L.holes.some((h) => x > h.x0 - r && x < h.x1 + r && z > h.z0 - r && z < h.z1 + r)) return true;
    if (L.boats.some((b) => Math.abs(b.z - z) < 5 + r && Math.sign(b.x) === Math.sign(x))) return true;
    return false;
  };
  // mooring bollards (a pair on a foot plate) along the edges, fore and aft
  const zs = [];
  for (let z = zB - def.L * 0.08; z > zB - def.L * 0.3; z -= 12) zs.push(z);
  for (let z = zS + 5; z < zS + def.L * 0.22; z += 12) zs.push(z);
  for (const z of zs) for (const s of [1, -1]) {
    const w = H.edgeAt(E, z) - 1.0;
    if (w < 1.5) continue;
    const x = s * w;
    if (busy(x, z, 1.2)) continue;
    const y = H.deckYAt(Bd, z, x);
    P.push(box(0.7, 0.08, 1.5, x, y + 0.04, z, DARK));
    for (const dz of [-0.42, 0.42]) P.push(cyl(0.17, 0.19, 0.55, 8, x, y + 0.35, z + dz, DARK), cyl(0.24, 0.24, 0.06, 8, x, y + 0.6, z + dz, DARK));
    // the fairlead (a chock in the bulwark line) beside it
    P.push(box(0.25, 0.35, 0.9, s * (w + 0.62), y + 0.2, z, DARK));
  }
  // anchors: the windlass (two gypsies) on the forecastle, the cables to the hawse pipes, the anchors in their pockets
  const zw = zB - def.L * 0.13, zh = zB - def.L * 0.075;
  if (!busy(0, zw, 0.6)) {
    const yw = H.deckYAt(Bd, zw, 0);
    for (const s of [1, -1]) {
      const xg = s * 1.5;
      P.push(cyl(0.55, 0.6, 0.55, 12, xg, yw + 0.28, zw, DARK), cyl(0.3, 0.3, 0.35, 10, xg, yw + 0.72, zw, STEEL));
      const xe = s * (H.edgeAt(E, zh) - 0.6), ye = H.deckYAt(Bd, zh, xe);
      if (Math.abs(xe) > 2) {
        H.beam(P, [xg, yw + 0.06, zw + 0.6], [xe, ye + 0.06, zh], 0.14, 0x2b2d2f);
        P.push(cyl(0.38, 0.42, 0.14, 10, xe, ye + 0.07, zh, DARK));
        // the hawse on the hull side, the anchor in its pocket under it
        const yH = ye - 1.4, xs = H.meshX(E.rows, zh + 0.6, yH);
        P.push(cyl(0.42, 0.42, 0.12, 10, s * (xs + 0.03), yH, zh + 0.6, 0x1e2022, 0, 0, Math.PI / 2));
        P.push(box(0.16, 1.4, 0.75, s * (H.meshX(E.rows, zh + 0.6, yH - 1.1) + 0.06), yH - 1.1, zh + 0.6, 0x2a2c2e));
      }
    }
    P.push(box(3.6, 0.1, 1.6, 0, yw + 0.05, zw, VENT));
  }
  // the jackstaff and the ensign staff
  const yj = H.edgeY(E, zB - 2.2), ye2 = H.edgeY(E, zS + 1.2);
  P.push(cyl(0.05, 0.08, 4.2, 6, 0, yj + 2.1, zB - 2.2, STEEL), box(0.5, 0.06, 0.5, 0, yj + 0.03, zB - 2.2, DARK));
  if (!(def.pads || []).some((p) => Math.abs(p.z - zS) < 12)) P.push(cyl(0.05, 0.09, 5.5, 6, 0, ye2 + 2.75, zS + 1.2, STEEL), box(0.5, 0.06, 0.5, 0, ye2 + 0.03, zS + 1.2, DARK));
  // a few raised deck hatches
  const rng = rngOf(def.key + ':hatch');
  for (let k = 0, n = 0; k < 30 && n < 4; k++) {
    const z = zS + def.L * (0.1 + rng() * 0.75), x = (rng() - 0.5) * H.edgeAt(E, z);
    if (busy(x, z, 1.4) || Math.abs(x) > H.edgeAt(E, z) - 2.2) continue;
    const y = H.deckYAt(Bd, z, x);
    P.push(box(1.1, 0.22, 1.1, x, y + 0.11, z, col.trim), box(0.9, 0.06, 0.12, x, y + 0.25, z - 0.3, DARK));
    n++;
  }
}

// ----------------------------------------------------------------------------------------------- carriers

export function dressCarrier(Bd, col, H) {
  const def = Bd.def, fd = def.flightDeck, P = Bd.ext, L = Bd.L;
  if (!fd || fd.aftOnly || !L.fd) return;
  const O = L.fd.O, y = fd.y, zEnd = fd.ski ? fd.ski.z0 : O.z1;
  const nearMount = (s, z) => L.mounts.some((m) => Math.sign(m.x) === s && Math.abs(m.z - z) < 6);
  const onElev = (s, z) => (fd.elevators || []).some((e) => e.side === s && z > e.z0 - 3 && z < e.z1 + 3);
  // galleries under the deck edge: grated catwalks 1.4 m wide, 1.3 m down, railed, in 6 m pieces on the outline
  for (const s of [1, -1]) {
    for (let z = O.z0 + 4; z < zEnd - 6; z += 6) {
      const zc = z + 3;
      if (nearMount(s, zc) || onElev(s, zc) || (s < 0 && (def.blocks || []).some((b) => b.base && zc > b.z0 - 4 && zc < b.z1 + 4))) continue;
      const xe = s > 0 ? O.port(zc) : O.stbd(zc), x = s * (xe + 0.7), yc = y - 1.3;
      P.push(box(1.4, 0.1, 6.0, x, yc, zc, DARK));
      H.beam(P, [s * (xe + 1.38), yc + 0.95, z], [s * (xe + 1.38), yc + 0.95, z + 6], 0.045, RAIL);
      P.push(box(0.05, 1.0, 0.05, s * (xe + 1.38), yc + 0.5, z, RAIL));
      H.beam(P, [s * (xe + 1.3), yc - 0.05, zc], [s * (xe + 0.02), yc - 1.0, zc], 0.08, col.trim);
      // (the gallery hangs off the deck edge's face: its inner edge meets the edge plate)
      P.push(box(0.06, 0.9, 6.0, s * (xe + 0.03), y - 0.9, zc, col.hull));
    }
  }
  // folding whip masts along the deck edges, lowered outboard (flight operations)
  for (const s of [1, -1]) for (const z of [O.z0 + 30, O.z0 + 110, zEnd - 60]) {
    if (nearMount(s, z) || onElev(s, z)) continue;
    const xe = s > 0 ? O.port(z) : O.stbd(z);
    P.push(box(0.4, 0.6, 0.4, s * (xe + 0.2), y - 0.9, z, DARK));
    H.beam(P, [s * (xe + 0.3), y - 0.9, z], [s * (xe + 7.5), y + 0.8, z], 0.12, STEEL);
  }
  // the hangar openings behind the deck-edge elevators (dark, on the hull side under the deck)
  for (const e of fd.elevators || []) {
    const zc = (e.z0 + e.z1) / 2, yc = (def.hangar ? def.hangar.y0 : 10) + 3.4;
    const xs = H.meshX(Bd.E.rows, zc, yc);
    P.push(box(0.1, 6.4, e.z1 - e.z0 - 2, e.side * (xs + 0.04), yc, zc, 0x1a1c1e));
    // the platform's underside (its lifting machinery) under the deck edge
    const xe = e.side > 0 ? O.port(zc) : O.stbd(zc);
    P.push(box(Math.max(0.3, xe - xs - 0.4), 0.5, e.z1 - e.z0 - 1, e.side * (xs + (xe - xs) / 2), y - 0.85, zc, col.trim));
  }
  // the landing aid (lens box) on a sponson off the port edge abreast of the touchdown point
  const zl = (fd.angleZ0 ?? O.z0) + 80, xl = O.port(zl);
  P.push(box(2.6, 0.3, 5, xl + 1.2, y - 0.75, zl, col.trim), box(1.2, 1.8, 3.2, xl + 1.5, y + 0.3, zl, DARK));
  for (let k = 0; k < 5; k++) P.push(box(0.06, 0.18, 2.6, xl + 0.88, y + 0.0 + k * 0.28, zl, k === 2 ? 0xe8b43a : k < 2 ? 0x2f8a4a : 0xb3392e));
  H.beam(P, [xl + 0.2, y - 2.4, zl], [xl + 2.3, y - 0.9, zl], 0.3, col.trim);
}
