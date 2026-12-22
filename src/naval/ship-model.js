import { deckNet } from './deck-net.js';
import * as THREE from 'three';
import { box, cyl, paint, smoothNormals, top as top_, fuselage, sphere, DARK, STEEL } from '../entities/models/kit.js';
import { fitRoom, fitPassage, wtDoorFrame, roomPlan, shipPalette } from './ship-fit.js';
import { SHIP_PAINT, ANTIFOUL, BOOT } from './ship-defs.js';
import { dressBlocks, dressDeck, dressCarrier } from './ship-dress.js';
import { fitCraft } from './craft-model.js';
import { hullLines, curveAt, carrierDeckHalf, skiY, skiZ } from './hull-lines.js';
import { dressPampalonaShip } from './ship-pampalona.js';
import { dressTorsaShip } from './ship-torsa.js';
import { dressLines } from './ship-lines.js';
import { missileCanisters } from './ship-mounts.js';

/**
 * Procedural ship models with walkable layouts.
 *
 * Every ship is generated from its def (ship-defs.js) in the ship-local frame (+z bow, +x port, y = 0 waterline):
 *
 *  - hull: lofted stations (flat-bottomed U sections amidships, V forward, a raked stem, a transom), painted by height
 *    (antifouling below the waterline, a black boot-top, hull grey), the hull number on both bows;
 *  - decks: the main deck (with holes for the companion ladders), railings, the flight deck of carriers and the LHD
 *    (angled deck, ski-jump, markings), helicopter pads;
 *  - superstructure: blocks of 3 m levels with real rooms — walls with doors and windows, floors, internal ladders,
 *    the bridge on top (consoles, helm, chart table), roof railings, masts, radars, funnels;
 *  - interior below deck: decks of rooms either side of a central passageway (berthing, mess, galley, sickbay, CIC,
 *    wardroom, captain's cabin, radio room, magazines, engine room, stores), furnished; watertight doors in the
 *    passageway bulkheads, ladders between the decks;
 *  - boats (lifeboats in davits), boarding ladders, weapon pedestals; turrets are built separately (ship-mounts.js).
 *
 * The layout returned with the geometry is what the game walks on: walk rectangles (floors, decks, stair ramps),
 * wall segments (with gaps for doors), doors (the leaves are animated, a closed door blocks), rooms (with flooding
 * sections), a waypoint graph for crews and raiders, job stations, document spots, boats, mounts, aircraft spots and
 * the hull's collision boxes. Nothing floats: every part stands on a deck, a wall or the hull.
 */

const FH = 3;          // floor-to-floor height (m)
const SLAB = 0.2;      // floor slab thickness
const WT = 0.14;       // wall thickness
const DOOR_W = 0.95, DOOR_H = 2.0;
const INT_WALL = 0xc4c8c3, INT_WALL2 = 0xb3b9b5, FLOOR = 0x5b6a62, FLOOR2 = 0x4f5d66, CORR_FLOOR = 0x6c6f62;
const RED = 0xa8302a, WHITE = 0xe4e2da, YELLOW = 0xd2b13a, SCREEN = 0x3fa27c, SCREEN2 = 0x4a86c4, BUNK = 0x6d7366, MATT = 0x395066;
const WOODISH = 0x6e5136, ORANGE = 0xd86a1f, CANOPY = 0xe07a24, DECKLINE = 0xe8e3d2, PADLINE = 0xe9d14a;

/** Segment-shaped wall for the walker: (ax, az) → (bx, bz), from y0 to y1, half thickness t. */
function seg(L, ax, az, bx, bz, y0, y1, t = WT / 2) { L.walls.push({ ax, az, bx, bz, y0, y1, t }); }
/** Walk rectangle: x0..x1, z0..z1 at height y0 (at z0 or x0) rising to y1 (at z1 or x1); ax 1 = slope along x. */
function walk(L, x0, x1, z0, z1, y0, y1 = y0, ax = 0, tag = 0) { if (x1 - x0 > 0.05 && z1 - z0 > 0.05) L.walk.push({ x0, x1, z0, z1, y0, y1, ax, tag }); }
/** Waypoint node; returns its index. */
function node(L, x, y, z, room = -1) { L.nodes.push({ x, y, z, room }); L.adj.push([]); return L.nodes.length - 1; }
function link(L, a, b, door = -1) { if (a < 0 || b < 0 || a === b) return; L.adj[a].push(b, door); L.adj[b].push(a, door); }

/** A box from two points (thin beams, rails, braces). */
export function beam(P, a, b, t, color) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz);
  // (non-indexed like every other part: merge() reads the position list as triangles)
  const g0 = new THREE.BoxGeometry(t, t, len), g = paint(g0.toNonIndexed(), color);
  g0.dispose(); g.deleteAttribute('uv');
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), new THREE.Vector3(dx, dy, dz), Math.abs(dy) > len * 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0));
  m.setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  g.applyMatrix4(m);
  P.push(g);
}

// =====================================================================================================================
// Hull
// =====================================================================================================================

/** Hull shape functions of a def: waterline / deck half-beam, keel and deck heights, station z, by t (stern 0 → bow 1). */
export function hullShape(def) {
  if (def.profile || def.lines) return hullLines(def);
  const B = def.B / 2, T = def.T, L = def.L, rake = def.rake || 0, fine = def.fine || 2.4, tw = def.transom ?? 0.7, flare = def.flare ?? 1.06;
  const fd = def.flightDeck && !def.flightDeck.aftOnly ? def.flightDeck : null;
  const mid0 = 0.3, mid1 = 0.56;
  const wl = (t) => {
    if (t < mid0) { const v = (mid0 - t) / mid0; return B * (tw + (1 - tw) * (1 - v ** 2.2)); }
    if (t <= mid1) return B;
    const u = (t - mid1) / (1 - mid1);
    // (a landing craft's bow is square: the ramp spans it)
    if (def.squareBow) return B * (1 - 0.1 * u * u);
    return B * Math.max(0, 1 - u ** fine) ** 0.9;
  };
  const deckW = (t) => {
    if (t < mid0) { const v = (mid0 - t) / mid0; return B * flare * (tw + (1 - tw) * (1 - v ** 2.6)); }
    if (t <= mid1) return B * flare;
    const u = (t - mid1) / (1 - mid1);
    if (def.squareBow) return B * flare * (1 - 0.06 * u * u);
    return B * flare * Math.max(0, 1 - u ** fine) ** 0.78;
  };
  const keel = (t) => {
    if (t < 0.16) return -T * (0.32 + 0.68 * smooth(0, 0.16, t));
    if (t > 0.84) return -T * (1 - 0.82 * smooth(0.84, 1, t) ** 1.3);
    return -T;
  };
  const deckY = (t) => (fd ? fd.y - 0.6 : def.D + (def.bowRise || 0) * smooth(0.5, 1, t) ** 1.6);
  const zAt = (t, y) => {
    // stem rake above the waterline, a rounded forefoot below it
    const bow = smooth(0.82, 1, t);
    const top = deckY(t);
    return -L / 2 + t * (L - rake) + (y > 0 ? rake * (y / top) * bow : -rake * 0.25 * (-y / T) ** 2 * bow * bow);
  };
  return { B, T, L, wl, deckW, keel, deckY, zAt, fd };
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Half-beam of the hull at height y and local z (walls and rooms are fitted inside it). */
export function hullWidthAt(S, z, y) {
  // invert z → t on the waterline (good to a few cm away from the stem)
  const t = Math.min(1, Math.max(0, (z + S.L / 2) / (S.L - 0)));
  return sectionWidth(S, t, y);
}

/** Half-beam of the hull's surface at local (z, y): the station t whose (raked) z is z, found by bisection. */
function surfX(S, z, y) {
  let a = 0, b = 1;
  for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (S.zAt(m, y) < z) a = m; else b = m; }
  return sectionWidth(S, (a + b) / 2, y);
}

function sectionWidth(S, t, y) {
  if (S.width) return S.width(t, y);
  const yK = S.keel(t), wW = S.wl(t), wD = S.deckW(t), yD = S.deckY(t);
  if (y <= 0) {
    const r = Math.min(1, Math.max(0, (y - yK) / (0 - yK)));
    const p = 1.25 + 2.2 * (1 - Math.abs(t - 0.45) / 0.55) ** 1.5;
    const wK = wW * 0.5 * (1 - smooth(0.6, 0.95, t)) * (t < 0.1 ? 0.8 + t * 2 : 1);
    return wK + (wW - wK) * (1 - (1 - r) ** p);
  }
  const r = Math.min(1, y / yD);
  return wW + (wD - wW) * r ** 1.3;
}

function buildHull(def, S, P, col) {
  const NS = Math.round(Math.min(110, 30 + def.L / 4));
  const ts = [];
  for (let i = 0; i < NS; i++) { const u = i / (NS - 1); ts.push(u < 0.5 ? u : u + (Math.sin((u - 0.5) * Math.PI) * 0.0)); }
  if (S.stations) {
    for (const station of S.stations) if (!ts.some((t) => Math.abs(t - station) < 0.001)) ts.push(station);
    if (S.fd?.ski) {
      const ski = S.fd.ski;
      for (ts.sort((a, b) => a - b); ts.length && ts.at(-1) >= 0.5 + ski.z0 / S.L;) ts.pop();
      for (let i = 0; i <= 32; i++) ts.push(0.5 + (ski.z0 + (ski.z1 - ski.z0) * i / 32) / S.L);
    }
    ts.sort((a, b) => a - b);
  }
  // section heights (keel → deck) with the paint band lines on them
  const sec = (t) => {
    const yK = S.keel(t), yD = S.deckY(t);
    const ys = [yK, yK * 0.96, yK * 0.88, yK * 0.76, yK * 0.6, yK * 0.42, yK * 0.24, yK * 0.1];
    ys.push(-0.35, -0.12, 0, def.profile === 'rib' ? def.D * 0.3 : 0.45);
    for (const f of [0.3, 0.55, 0.78, 0.92, 1]) ys.push(0.45 + (yD - 0.45) * f);
    // every section keeps the same point count (a dropped point shifts the rows against each other and the quads
    // between them fold out as fins along the waterline where the keel rises to the bow): crowd instead of drop
    for (let i = 1; i < ys.length; i++) if (ys[i] < ys[i - 1] + 0.02) ys[i] = ys[i - 1] + 0.02;
    const pts = ys.map((y) => [sectionWidth(S, t, y), y, S.zAt(t, y)]);
    pts.unshift([0, yK, S.zAt(t, yK)]);
    return pts;
  };
  const rows = ts.map(sec);
  const m = Math.min(...rows.map((r) => r.length));
  const R = rows.map((r) => r.slice(r.length - m)); // same count per row (the keel end trims)
  const pos = [], cols = [];
  const anti = col.anti ?? ANTIFOUL, boot = col.boot ?? BOOT;
  const colorFor = (y) => (y < -0.2 ? anti : y < Math.min(0.42, def.D * 0.3) ? boot : col.hull);
  const tri = (a, b, c) => {
    pos.push(...a, ...c, ...b);
    const cy = (a[1] + b[1] + c[1]) / 3;
    const k = new THREE.Color(colorFor(cy));
    for (let i = 0; i < 3; i++) cols.push(k.r, k.g, k.b);
  };
  for (let i = 0; i < R.length - 1; i++) {
    for (let j = 0; j < m - 1; j++) {
      const a = R[i][j], b = R[i][j + 1], c = R[i + 1][j + 1], d = R[i + 1][j];
      // port (+x) and starboard (−x) sides, outward winding
      tri(a, d, c); tri(a, c, b);
      const A = [-a[0], a[1], a[2]], Bq = [-b[0], b[1], b[2]], C = [-c[0], c[1], c[2]], Dq = [-d[0], d[1], d[2]];
      tri(A, Bq, C); tri(A, C, Dq);
    }
  }
  // transom: fan over the stern section (with the stern gate's opening cut in it on a dock ship)
  const st = R[0], G = gateOpening(def);
  if (G) {
    const at = (y) => {
      if (y <= st[0][1]) return [st[0][0], st[0][2]];
      for (let j = 0; j < st.length - 1; j++) if (y <= st[j + 1][1]) { const k = (y - st[j][1]) / (st[j + 1][1] - st[j][1] || 1); return [st[j][0] + (st[j + 1][0] - st[j][0]) * k, st[j][2] + (st[j + 1][2] - st[j][2]) * k]; }
      const l = st[st.length - 1]; return [l[0], l[2]];
    };
    const ys = [...new Set(st.map((p) => p[1]).concat([G.y0, G.y1]).filter((y) => y >= st[0][1] && y <= st[st.length - 1][1]))].sort((a, b) => a - b);
    for (let j = 0; j < ys.length - 1; j++) {
      const ya = ys[j], yb = ys[j + 1];
      if (yb - ya < 1e-4) continue;
      const [wa, za] = at(ya), [wb, zb] = at(yb), xi = ya >= G.y0 - 1e-3 && yb <= G.y1 + 1e-3 ? G.gw : 0;
      if (wa <= xi && wb <= xi) continue;
      tri([xi, ya, za], [wa, ya, za], [wb, yb, zb]); tri([xi, ya, za], [wb, yb, zb], [xi, yb, zb]);
      tri([-xi, ya, za], [-wb, yb, zb], [-wa, ya, za]); tri([-xi, ya, za], [-xi, yb, zb], [-wb, yb, zb]);
    }
  } else for (let j = 0; j < m - 1; j++) {
    const a = st[j], b = st[j + 1];
    tri([0, a[1], a[2]], [a[0], a[1], a[2]], [b[0], b[1], b[2]]);
    tri([0, a[1], a[2]], [-b[0], b[1], b[2]], [-a[0], a[1], a[2]]);
    if (b[0] > 0) { tri([0, a[1], a[2]], [b[0], b[1], b[2]], [0, b[1], b[2]]); tri([0, a[1], a[2]], [0, b[1], b[2]], [-b[0], b[1], b[2]]); }
  }
  // a square bow (landing craft): closed by a flat face under the ramp
  if (def.squareBow || S.fd?.ski || def.lines === 'amphib') {
    const bw = R[R.length - 1];
    for (let j = 0; j < m - 1; j++) {
      const a = bw[j], b = bw[j + 1];
      tri([0, a[1], a[2]], [b[0], b[1], b[2]], [a[0], a[1], a[2]]);
      tri([0, a[1], a[2]], [-a[0], a[1], a[2]], [-b[0], b[1], b[2]]);
      if (b[0] > 0) { tri([0, a[1], a[2]], [0, b[1], b[2]], [b[0], b[1], b[2]]); tri([0, a[1], a[2]], [-b[0], b[1], b[2]], [0, b[1], b[2]]); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.computeVertexNormals();
  smoothNormals(g, 0.5);
  g.userData.noInflate = true;
  P.push(g);
  // deck edge outline (for the deck cap, rails, walkway)
  const E = R.map((r) => r[r.length - 1]);
  E.rows = R;
  return E;
}

/**
 * The deckhead of a dock ship's well deck: under the flight deck (or the main deck), and under the hangar deck where
 * the dock runs forward beneath the hangar.
 */
export function wellRoof(def) {
  const wd = def.wellDeck, fd = def.flightDeck, hg = def.hangar;
  let roof = fd ? fd.y - 0.6 : def.D;
  if (wd && hg && wd.z1 > hg.z0 && wd.z0 < hg.z1) roof = Math.min(roof, hg.y0 - 0.4);
  return roof;
}

/** The stern gate's opening in the transom of a dock ship (null without a well deck): half-width, bottom, top. */
function gateOpening(def) {
  const wd = def.wellDeck;
  if (!wd) return null;
  const roof = wellRoof(def);
  return { gw: wd.w / 2 - 0.3, y0: wd.y, y1: Math.min(roof, wd.y + 11) };
}

/** Half-beam of the hull mesh as built (the facets, not the lofted curve) at local (z, y): decals sit on this. */
function meshX(R, z, y) {
  const rowAt = (r) => {
    if (y <= r[0][1]) return [r[0][0], r[0][2]];
    for (let j = 0; j < r.length - 1; j++) if (y <= r[j + 1][1]) { const k = (y - r[j][1]) / (r[j + 1][1] - r[j][1] || 1); return [r[j][0] + (r[j + 1][0] - r[j][0]) * k, r[j][2] + (r[j + 1][2] - r[j][2]) * k]; }
    const l = r[r.length - 1]; return [l[0], l[2]];
  };
  let prev = rowAt(R[0]);
  if (z <= prev[1]) return prev[0];
  for (let i = 1; i < R.length; i++) {
    const cur = rowAt(R[i]);
    if (z <= cur[1]) { const k = (z - prev[1]) / (cur[1] - prev[1] || 1); return prev[0] + (cur[0] - prev[0]) * k; }
    prev = cur;
  }
  return prev[0];
}

/** Deck edge half-width at local z, interpolated along the edge outline. */
function edgeAt(E, z) {
  if (z <= E[0][2]) return E[0][0];
  for (let i = 0; i < E.length - 1; i++) if (z <= E[i + 1][2]) { const k = (z - E[i][2]) / (E[i + 1][2] - E[i][2] || 1); return E[i][0] + (E[i + 1][0] - E[i][0]) * k; }
  return 0;
}
function edgeY(E, z) {
  if (z <= E[0][2]) return E[0][1];
  for (let i = 0; i < E.length - 1; i++) if (z <= E[i + 1][2]) { const k = (z - E[i][2]) / (E[i + 1][2] - E[i][2] || 1); return E[i][1] + (E[i + 1][1] - E[i][1]) * k; }
  return E[E.length - 1][1];
}

/**
 * Main deck cap (non-skid grey) over the hull, leaving out holes (ladder openings), plus its walk strips, rails and
 * deck-edge walls for the walker.
 */
function buildDeck(def, E, P, L, col, holes, noWalk) {
  const zs = new Set(E.map((e) => +e[2].toFixed(3)));
  for (const h of holes) { zs.add(h.z0); zs.add(h.z1); }
  const Z = [...zs].sort((a, b) => a - b).filter((z) => z >= E[0][2] && z <= E[E.length - 1][2]);
  const pos = [], cols = [], k = new THREE.Color(col.deck);
  const quad = (x0, x1, z0, z1, ya, yb, wa0, wa1) => {
    // x0..x1 clipped to each end's half-width
    const a0 = Math.max(x0, -wa0), a1 = Math.min(x1, wa0), b0 = Math.max(x0, -wa1), b1 = Math.min(x1, wa1);
    if (a1 <= a0 && b1 <= b0) return;
    pos.push(a0, ya, z0, b0, yb, z1, b1, yb, z1, a0, ya, z0, b1, yb, z1, a1, ya, z0);
    for (let i = 0; i < 6; i++) cols.push(k.r, k.g, k.b);
  };
  for (let i = 0; i < Z.length - 1; i++) {
    const z0 = Z[i], z1 = Z[i + 1], w0 = edgeAt(E, z0), w1 = edgeAt(E, z1), y0 = edgeY(E, z0), y1 = edgeY(E, z1);
    const zm = (z0 + z1) / 2;
    if (def.profile === 'destroyer') k.set(zm > 39 || zm < -30 && zm > -61 ? 0x624a42 : 0xb25d39);
    if (def.profile === 'corvette') k.set(zm > 35 ? 0x929399 : 0x99423a);
    const cut = holes.filter((h) => h.z0 <= zm && h.z1 >= zm).sort((a, b) => a.x0 - b.x0);
    let x = -Math.max(w0, w1) - 1;
    for (const h of cut) { quad(x, h.x0, z0, z1, y0, y1, w0, w1); x = h.x1; }
    quad(x, Math.max(w0, w1) + 1, z0, z1, y0, y1, w0, w1);
    // walk strips: inside the rails, around the holes
    if (!noWalk) {
      const wm = Math.min(w0, w1) - 0.45;
      if (wm > 0.6) {
        let xa = -wm;
        for (const h of cut) { walk(L, xa, h.x0, z0, z1, y0, y1, 0, 1); xa = h.x1; }
        walk(L, xa, wm, z0, z1, y0, y1, 0, 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.computeVertexNormals();
  g.userData.noInflate = true;
  P.push(g);
}

/** Guard rails along the deck edge (stanchions, two rails) and the matching wall segments; gaps where noted. */
function buildRails(E, P, L, gaps, yOff = 0, inset = 0.25, color = 0x9aa1a6, from = 0, to = 1) {
  const n = E.length;
  const i0 = Math.max(1, Math.floor(from * (n - 1))), i1 = Math.min(n - 1, Math.ceil(to * (n - 1)));
  for (const s of [1, -1]) {
    let last = null;
    for (let i = i0; i <= i1; i++) {
      const e = E[i], w = Math.max(0, e[0] - inset);
      if (w < 0.5) { last = null; continue; }
      const p = [s * w, e[1] + yOff, e[2]];
      const inGap = gaps.some((g) => g.side === s && p[2] > g.z0 && p[2] < g.z1);
      if (last && !inGap) {
        for (const h of [0.55, 1.05]) beam(P, [last[0], last[1] + h, last[2]], [p[0], p[1] + h, p[2]], 0.045, color);
        seg(L, last[0], last[2], p[0], p[2], Math.min(last[1], p[1]) - 0.2, Math.max(last[1], p[1]) + 1.1, 0.06);
      }
      if (!inGap && i % 2 === 0) P.push(box(0.05, 1.08, 0.05, p[0], p[1] + 0.54, p[2], color));
      last = inGap ? null : p;
    }
  }
}

// =====================================================================================================================
// Walls, rooms, doors
// =====================================================================================================================

/**
 * A straight wall from (ax, az) to (bx, bz) (axis-aligned), floor y, height h, with openings [{u, w, y0, y1, door}]
 * (u = distance along the wall to the opening's centre). Builds the wall pieces, glazing, door frames, the walker's
 * wall segments (doors leave a gap, windows do not) and registers door leaves.
 */
function wall(B, L, ax, az, bx, bz, y, h, openings = [], color = INT_WALL, ext = false) {
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 0.05) return;
  const ux = (bx - ax) / len, uz = (bz - az) / len;
  const along = Math.abs(ux) > 0.5; // wall runs along x
  const P = ext ? B.ext : B.int;
  const piece = (u0, u1, y0, y1, c = color) => {
    if (u1 - u0 < 0.02 || y1 - y0 < 0.02) return;
    const cx = ax + ux * (u0 + u1) / 2, cz = az + uz * (u0 + u1) / 2;
    P.push(along ? box(u1 - u0, y1 - y0, WT, cx, y + (y0 + y1) / 2, cz, c) : box(WT, y1 - y0, u1 - u0, cx, y + (y0 + y1) / 2, cz, c));
  };
  const ops = openings.filter((o) => o.u - o.w / 2 > 0.1 && o.u + o.w / 2 < len - 0.1).sort((a, b) => a.u - b.u);
  let u = 0;
  for (const o of ops) {
    const o0 = o.u - o.w / 2, o1 = o.u + o.w / 2;
    piece(u, o0, 0, h);
    piece(o0, o1, o.y1, h);
    if (o.y0 > 0) piece(o0, o1, 0, o.y0);
    if (o.door) {
      // frame (coaming) and the leaf (instanced)
      const fx = ax + ux * o0, fz = az + uz * o0, gx = ax + ux * o1, gz = az + uz * o1;
      for (const [px, pz] of [[fx, fz], [gx, gz]]) P.push(box(along ? 0.06 : WT + 0.06, o.y1, along ? WT + 0.06 : 0.06, px, y + o.y1 / 2, pz, o.frame || 0x5f666b));
      const di = L.doors.length;
      L.doors.push({ x: (fx + gx) / 2, z: (fz + gz) / 2, y, ux, uz, w: o.w, h: o.y1, hx: fx, hz: fz, open: 0, want: 0, ext: !!ext, watertight: !!o.watertight, room: o.room ?? -1, t: 0 });
      o.doorIndex = di;
      seg(L, ax + ux * u, az + uz * u, fx, fz, y - 0.1, y + h);
    } else {
      // glazing in the window opening
      const cx = ax + ux * o.u, cz = az + uz * o.u;
      (B.glass || P).push(along ? box(o.w, o.y1 - o.y0, 0.04, cx, y + (o.y0 + o.y1) / 2, cz, o.tint || 0x2d4552) : box(0.04, o.y1 - o.y0, o.w, cx, y + (o.y0 + o.y1) / 2, cz, o.tint || 0x2d4552));
      seg(L, ax + ux * u, az + uz * u, ax + ux * o1, az + uz * o1, y - 0.1, y + h);
      u = o1; continue;
    }
    u = o1;
  }
  piece(u, len, 0, h);
  // the last solid run (doors split the segment list above)
  const sx = ax + ux * u, sz = az + uz * u;
  seg(L, sx, sz, bx, bz, y - 0.1, y + h);
}

// =====================================================================================================================
// Builder
// =====================================================================================================================

class Builder {
  constructor(def) {
    this.def = def;
    /** exterior / interior / glass geometry */
    this.ext = []; this.int = []; this.glass = [];
    this.L = {
      walk: [], walls: [], doors: [], rooms: [], nodes: [], adj: [], stations: [], docs: [], boats: [], mounts: [], pads: [], spots: [],
      colliders: [], decks: [], ladders: [], holes: [], hatches: [], deckNodes: [], lights: [],
    };
    const key = def.lines && def.model ? def.model + '1' : def.key;
    this.rng = mulberry(hashStr(key));
    // (the fittings draw from their own stream: the ship's layout does not change with them)
    const fr = mulberry(hashStr(key + ':fit'));
    this.fit = { rng: fr, pal: shipPalette(def, fr), plan: roomPlan(def, fr), seg, beam, WT };
  }
}

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
function mulberry(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Stair ramp (along +z from (x, y0, z0) rising to y1 at z1) with treads, stringers and side rails. */
function stair(Bd, x, w, z0, z1, y0, y1, P = Bd.int, color = 0x6f7579) {
  const L = Bd.L;
  walk(L, x - w / 2, x + w / 2, z0, z1, y0, y1, 0, 2);
  const n = Math.max(3, Math.round((y1 - y0) / 0.22)), dz = (z1 - z0) / n, dy = (y1 - y0) / n;
  for (let i = 0; i < n; i++) P.push(box(w, 0.05, dz * 0.9, x, y0 + dy * (i + 1) - 0.03, z0 + dz * (i + 0.5), color));
  for (const s of [-1, 1]) {
    beam(P, [x + s * w / 2, y0 + 0.02, z0], [x + s * w / 2, y1 + 0.02, z1], 0.07, color);
    beam(P, [x + s * (w / 2 + 0.03), y0 + 0.95, z0], [x + s * (w / 2 + 0.03), y1 + 0.95, z1], 0.04, YELLOW);
    P.push(box(0.04, 0.95, 0.04, x + s * (w / 2 + 0.03), y0 + 0.47, z0 + 0.02, YELLOW), box(0.04, 0.95, 0.04, x + s * (w / 2 + 0.03), y1 + 0.47, z1 - 0.02, YELLOW));
    seg(L, x + s * (w / 2 + 0.06), z0 + 0.3, x + s * (w / 2 + 0.06), z1, Math.min(y0, y1), Math.max(y0, y1) + 1.2, 0.05);
  }
  const a = node(L, x, y0, z0 - 0.6), b = node(L, x, y1, z1 + 0.6);
  link(L, a, b);
  L.ladders.push({ x, z0, z1, y0, y1, a, b });
  return [a, b];
}

/**
 * Builds a ship. Returns geometry lists (exterior, interior, glass), turret specs for the mounts and the layout.
 * @param {any} def
 */
export function buildShipModel(def) {
  const Bd = new Builder(def), L = Bd.L, col = def.paint ? { ...SHIP_PAINT[def.faction], ...def.paint } : SHIP_PAINT[def.faction], S = hullShape(def), rng = Bd.rng;
  const fd = def.flightDeck;
  const fullFD = fd && !fd.aftOnly;
  const D = def.D;
  const E = buildHull(def, S, Bd.ext, col);
  const zStern = E[0][2], zBow = E[E.length - 1][2];
  Bd.zStern = zStern; Bd.zBow = zBow; Bd.S = S; Bd.E = E;

  // ------------------------------------------------------------------ interior below the main deck
  const mainY = fullFD ? (def.hangar ? def.hangar.y0 : D) : D;
  const levels = [];
  for (let k = 1; k <= 3; k++) {
    const y = mainY - FH * k;
    if (y < -def.T + 2.0) break;
    levels.push(y);
  }
  if (!levels.length && !def.small) levels.push(mainY - FH);
  // interior extent along the hull: a window of the hull where it is wide enough
  const span = Math.min(def.L * 0.62, fullFD ? 150 : 999);
  const zc = fullFD ? -10 : (zStern + zBow) / 2 - def.L * 0.04;
  // (forward of the well deck where there is one: the dock runs the full height of the hull)
  const zI0 = def.lowerDeck ? def.companionwayZ - 0.8 : Math.max(zStern + 6, zc - span / 2, def.wellDeck ? def.wellDeck.z1 + 1.2 : -1e9), zI1 = Math.min(zBow - def.L * 0.16, zc + span / 2);
  if (def.lowerDeck) levels.splice(1);
  // (small craft: no spaces below deck)
  const intRooms = def.small && !def.lowerDeck ? [] : buildInterior(Bd, levels, zI0, zI1, mainY, col);
  if (def.small && !def.lowerDeck) levels.length = 0;

  // ------------------------------------------------------------------ superstructure blocks (rooms, doors, bridge)
  const access = []; // deck nodes at block doors
  // (deckhouses built end to end would share a wall plane: the after one stops short, leaving a 1.2 m passage across
  // the deck between them, and the forward one has no after door into it)
  const blockDefs = (def.blocks || []).map((b) => ({ ...b }));
  for (const a of blockDefs) for (const c of blockDefs) {
    if (a === c || a.base || c.base || Math.abs(c.z0 - a.z1) > 1.0 || Math.abs((a.x || 0) - (c.x || 0)) > (a.w + c.w) / 2) continue;
    a.z1 = c.z0 - 1.2; c.noAft = true;
  }
  const blocks = blockDefs.map((b, bi) => buildBlock(Bd, b, bi, col, fullFD ? fd.y : D));
  Bd.blocks = blocks;

  // ------------------------------------------------------------------ brow (gangway) landings, one each side
  Bd.brows = def.small ? [] : browSpots(Bd, def);

  // ------------------------------------------------------------------ main deck or carrier decks
  const holes = L.holes;
  if (!fullFD) {
    buildDeck(def, E, Bd.ext, L, col, holes, false);
    const gaps = Bd.brows.map((b) => ({ side: b.side, z0: b.z - 1.3, z1: b.z + 1.3 }));
    // the aft flight deck of the LPD sits above the main deck: no rails under it
    if (def.fit !== 'rhib' && def.fit !== 'lcraft') buildRails(E, Bd.ext, L, gaps, 0, 0.25, 0x9aa1a6, 0.0, 1);
  } else {
    // the hull top under the flight deck is the hangar's ceiling: closed by the slab; the hangar deck is inside
    buildDeck(def, E, Bd.ext, L, { deck: col.deck }, [], true);
  }
  if (fd) buildFlightDeck(Bd, fd, col, S);
  if (def.hangar && fullFD) buildHangar(Bd, def.hangar, col, S);
  if (def.wellDeck) buildWellDeck(Bd, def.wellDeck, col, S, fd);

  // ------------------------------------------------------------------ masts, radars, funnels
  // (each stands on whatever surface is under it — a roof follows the sheer, so the def's heights are only nominal:
  // masts and funnels are seated on the roof, the radars on a mast move with it, domes sit on their roof)
  Bd.masts = (def.masts || []).map((m) => { const b = deckYAt(Bd, m.z, m.x); return { ...m, base: b, dy: b - m.base }; });
  if (!def.profile && !def.lines) for (const m of Bd.masts) buildMast(Bd, m, col);
  shipLights(Bd, def, blocks, fd);
  for (const r0 of def.radars || []) {
    const r = { ...r0 }, m = Bd.masts.find((q) => Math.hypot(q.x - r.x, q.z - r.z) < 6.5);
    if (r.type === 'rot' && m) r.y += m.dy;
    else if (r.type === 'dome') r.y = deckYAt(Bd, r.z, r.x) + 0.9 + r.size * 0.02;
    else if (r.type === 'cyl') r.y = deckYAt(Bd, r.z, r.x);
    buildRadar(Bd, r, col);
  }
  if (!def.profile && !def.lines) for (const f of def.funnels || []) if (!f.skip) buildFunnel(Bd, { ...f, base: deckYAt(Bd, f.z, f.x) - 0.05 }, col);

  // ------------------------------------------------------------------ mounts (pedestals here, turrets separate)
  for (const m of def.mounts) {
    const spon = fullFD && (m.deck || 0) >= 8;
    const base = spon ? m.deck : deckYAt(Bd, m.z, m.x), y = spon ? m.deck : base + (m.deck || 0);
    const mm = { ...m, y, base, spon };
    L.mounts.push(mm);
    pedestal(Bd, mm, col);
  }
  // ------------------------------------------------------------------ helicopter pads and aircraft spots
  for (const p of def.pads || []) {
    const y = deckYAt(Bd, p.z, p.x);
    L.pads.push({ x: p.x, y, z: p.z });
    // (these mark their own decks: ship-pampalona.js, ship-lines.js)
    if (def.profile === 'sanantonio' || def.lines) continue;
    const r = def.profile && !fullFD ? Math.min(def.B * 0.36, 8.6) : 7.5;
    if (def.profile && !fullFD) {
      const w = def.B * 0.79, d = def.profile === 'freedom' ? 24 : def.profile === 'ticonderoga' ? 20 : r * 2 + 1.9;
      Bd.ext.push(box(w, 0.023, d, p.x, y + 0.008, p.z, def.profile === 'destroyer' ? 0xb96338 : 0x4e555f));
      if (!['freedom', 'ticonderoga', 'burke'].includes(def.profile)) for (const s of [-1, 1]) {
        Bd.ext.push(box(0.16, 0.02, d, p.x + s * (w / 2 - 0.18), y + 0.03, p.z, DECKLINE));
      }
    }
    if (['freedom', 'ticonderoga', 'burke'].includes(def.profile)) {
      const d = def.profile === 'freedom' ? 22 : 18;
      for (const s of [-1, 1]) {
        Bd.ext.push(box(0.18, 0.018, d, p.x + s * 6.15, y + 0.053, p.z, DECKLINE), box(12.47, 0.018, 0.18, p.x, y + 0.053, p.z + s * d / 2, DECKLINE));
      }
      Bd.ext.push(box(0.16, 0.016, d, p.x, y + 0.054, p.z, DECKLINE), box(12.3, 0.016, 0.16, p.x, y + 0.054, p.z, DECKLINE));
      padMarks(Bd.ext, p.x, y + 0.016, p.z, 3.69, DECKLINE);
    } else padMarks(Bd.ext, p.x, y, p.z, r);
  }
  for (const s of def.spots || []) L.spots.push({ ...s, y: deckYAt(Bd, s.z, s.x) });

  // ------------------------------------------------------------------ boats, ladders, hull number
  buildBoats(Bd, def, col, S);
  if (!def.small) buildBrows(Bd, def);
  if (def.fit !== 'rhib') hullNumber(Bd, def, S);
  // ------------------------------------------------------------------ dressing (fittings, antennas, galleries)
  const H = { beam, deckYAt, edgeAt, edgeY, meshX, skinRing };
  dressBlocks(Bd, col, H);
  if (def.fit !== 'rhib' && def.fit !== 'lcraft') dressDeck(Bd, col, H);
  dressCarrier(Bd, col, H);
  if (def.stations) dressPampalonaShip(Bd, col, H);
  else if (def.profile) dressTorsaShip(Bd, col, H);
  if (def.lines) dressLines(Bd, col, H);
  // small craft: collar, seats, console, ramp and well, foils, davits (craft-model.js)
  if (def.fit) fitCraft(Bd, def, col, { beam, deckYAt, edgeAt, edgeY, walk, seg, node, link, padMarks, E });

  // ------------------------------------------------------------------ open-deck waypoints and links to doors
  deckGraph(Bd, def, fullFD ? fd.y : D);

  // ------------------------------------------------------------------ collision boxes (thin plates: fights inside work)
  hullColliders(Bd, def, S, levels, mainY);

  // ------------------------------------------------------------------ documents (8) and job stations
  if (!def.small) placeDocs(Bd);
  if (Bd.skin) Bd.ext.push(Bd.skin.geometry());
  liftDeckheads(Bd.int);
  return { ext: Bd.ext, int: Bd.int, glass: Bd.glass, layout: L, shape: S, zStern, zBow, mainY, levels, rooms: intRooms, blocks };
}

/**
 * Inside the hull the light comes from the deckhead lamps, not the sky: the faces looking down (deckheads, the
 * undersides of pipes and trays) are lifted so they read as lit white paint rather than the sky light's dark ground.
 */
function liftDeckheads(list) {
  for (const g of list) {
    const n = g.attributes.normal;
    if (!n) continue;
    const na = n.array;
    // (their normals are turned to face the sky light: they shade as the lamp-lit paint they are)
    for (let i = 0; i < n.count; i++) {
      const o = i * 3, ny = na[o + 1];
      if (ny > -0.6) continue;
      const x = na[o] * 0.4, y = 0.75, z = na[o + 2] * 0.4, l = Math.hypot(x, y, z);
      na[o] = x / l; na[o + 1] = y / l; na[o + 2] = z / l;
    }
  }
}

/**
 * Her lights (ship-local anchors for ship-lights.js): the steaming lights (masthead white, red to port, green to
 * starboard, stern white), the signal lamps on the bridge wings, a searchlight on the bridge roof, deck floodlights
 * on the masts, and the flight deck's edge lights.
 */
function shipLights(Bd, def, blocks, fd) {
  const out = Bd.L.lights;
  const house = blocks.find((b) => b.bridge) || blocks[0];
  const br = house?.skin.at(house.levels.indexOf(house.bridge));
  const m0 = Bd.masts[0];
  if (m0) out.push({ kind: 'mast', x: m0.x, y: m0.base + m0.h + 0.5, z: m0.z });
  for (const m of Bd.masts) out.push({ kind: 'flood', x: m.x, y: m.base + m.h * 0.45, z: m.z - 0.6 });
  if (br) {
    const bx = (br.x0 + br.x1) / 2, zb = br.z1 - br.cf - 0.45, roof = br.yt, hw = (br.x1 - br.x0) / 2 + br.o.p[0] + 0.12;
    out.push({ kind: 'alarm', x: bx, y: roof + 0.24, z: zb });
    // (+x is port)
    out.push({ kind: 'port', x: bx + hw, y: roof - 1.4, z: zb }, { kind: 'stbd', x: bx - hw, y: roof - 1.4, z: zb });
    out.push({ kind: 'signal', x: bx + hw - 0.4, y: roof + 0.9, z: zb - 1.5 }, { kind: 'signal', x: bx - hw + 0.4, y: roof + 0.9, z: zb - 1.5 });
    out.push({ kind: 'search', x: bx, y: roof + 1.2, z: zb - 0.5 });
  }
  if (def.fit !== 'rhib') {
    for (const z of [Bd.zStern + def.L * 0.24, Bd.zStern + def.L * 0.72]) {
      const on = fd && z >= fd.z0 && z <= fd.z1, edge = on && fdOutline(fd, Bd.S);
      for (const s of [-1, 1]) {
        const half = on ? s > 0 ? edge.port(z) : edge.stbd(z) : edgeAt(Bd.E, z), y = on ? fd.y : edgeY(Bd.E, z), x = s * (half - 0.22), h = on ? 0.12 : 0.82;
        Bd.ext.push(box(0.14, h, 0.14, x, y + h / 2, z, 0x45505a), box(0.21, 0.1, 0.21, x, y + h, z, 0xdad1b9));
        out.push({ kind: 'work', x, y: y + h + 0.07, z });
      }
    }
  }
  const zs = Bd.zStern + 1.5;
  out.push({ kind: 'stern', x: 0, y: (fd && fd.z0 < zs + 4 ? fd.y : deckYAt(Bd, zs, 0)) + 1.2, z: zs });
  if (fd) {
    const O = fdOutline(fd, Bd.S);
    for (let z = O.z0 + 5; z < O.z1 - 3; z += 14) {
      out.push({ kind: 'deck', x: O.port(z) - 0.5, y: fd.y + 0.15, z }, { kind: 'deck', x: -O.stbd(z) + 0.5, y: fd.y + 0.15, z });
    }
  }
}

/** Height of the deck surface (the highest walk surface) at local (z, x). */
export function deckYAt(Bd, z, x) {
  let best = -1e9;
  for (const w of Bd.L.walk) {
    if (x < w.x0 - 0.01 || x > w.x1 + 0.01 || z < w.z0 - 0.01 || z > w.z1 + 0.01) continue;
    const y = w.ax ? w.y0 + (w.y1 - w.y0) * ((x - w.x0) / (w.x1 - w.x0 || 1)) : w.y0 + (w.y1 - w.y0) * ((z - w.z0) / (w.z1 - w.z0 || 1));
    if (y > best && w.tag !== 2) best = y;
  }
  if (best < -1e8) best = edgeY(Bd.E, z);
  return best;
}

// ---------------------------------------------------------------------------------------------------- interior

function buildInterior(Bd, levels, zI0, zI1, mainY, col) {
  const L = Bd.L, S = Bd.S, out = [];
  const nSec = Bd.def.sections || 6, secOf = (z) => Math.max(0, Math.min(nSec - 1, Math.floor((z - Bd.zStern) / ((Bd.zBow - Bd.zStern) / nSec))));
  const CW = 0.95; // passageway half width
  // ---- the room slots of every level (fore and aft runs of rooms either side of the passageway)
  const LV = levels.map((y, li) => {
    const top = y + FH - SLAB, segs = [], plan = Bd.fit.plan[Math.min(li, Bd.fit.plan.length - 1)];
    let z = zI0, k = 0;
    while (z < zI1 - 6) {
      const len = Math.min(zI1 - z, 9 + Math.floor(Bd.rng() * 4));
      const z1 = z + len;
      // (the hull as meshed, its flat facets inside the lofted curve, so the room walls never show through the side)
      let wHull = Math.min(hullWidthAt(S, z, y + 0.05), hullWidthAt(S, z1, y + 0.05), hullWidthAt(S, z, top), hullWidthAt(S, z1, top));
      for (let k = 0; k <= 4; k++) for (const yy of [y + 0.05, (y + top) / 2, top]) wHull = Math.min(wHull, meshX(Bd.E.rows, z + (z1 - z) * k / 4, yy));
      wHull -= 0.45;
      if (wHull < (Bd.def.profile === 'cutter' ? 2.9 : 3.4)) { z = z1; continue; }
      const W = Math.min(wHull, 14);
      segs.push({ z0: z, z1, W, kind: plan[(2 * k) % plan.length], kind2: plan[(2 * k + 1) % plan.length] });
      z = z1; k++;
    }
    return { y, top, segs, stairs: [], holes: new Map() };
  });
  // ---- ladders (in starboard room slots): each level's climb to the level above, the top level's to the main
  // deck. A ladder's opening in the deck above has to fall inside one ordinary room there, clear of its door and of
  // that level's own ladders; each ladder sits against the ship's side, at the after or the forward end of its room.
  const STL = 4.6;
  const ladderAt = (s, end) => {
    const x0 = -s.W, x1 = -CW, sx = x1 - x0 > 3.6 ? x0 + 0.95 : (x0 + x1) / 2;
    const sz0 = end ? s.z1 - 1.2 - STL : s.z0 + 0.8;
    return { sx, sz0, sz1: sz0 + STL, hx0: sx - 0.8, hx1: sx + 0.8, hz0: sz0 - 0.2, hz1: sz0 + STL + 0.4, end };
  };
  for (let li = 0; li < LV.length; li++) {
    const lv = LV[li], n = lv.segs.length;
    if (!n) continue;
    const want = Bd.def.lowerDeck ? [0] : [0, Math.floor(n / 2), n - 1].filter((i, j, a) => a.indexOf(i) === j);
    for (const d of want) {
      // (not next to another ladder of this level: a second trunk beside the first is no use)
      const order = lv.segs.map((_, i) => i).filter((i) => !lv.stairs.some((o) => Math.abs(o.si - i) < 2)).sort((a, b) => Math.abs(a - d) - Math.abs(b - d));
      let pick = null;
      for (const si of order) {
        for (const end of [0, 1]) {
          const st = ladderAt(lv.segs[si], end);
          // (clear of the deckhouses above: this ladder comes up through the open deck)
          if (li === 0 && Bd.def.profile === 'burke' && Bd.def.blocks.some((block) => st.hz1 + 0.7 > block.z0 && st.hz0 < block.z1 && st.hx1 + 0.4 > -block.w / 2)) {
            continue;
          }
          if (li === 0) { pick = { si, ...st }; break; }
          // the room above that takes the opening
          const up = LV[li - 1];
          const ri = up.segs.findIndex((r) => r.z0 + 0.15 <= st.hz0 && st.hz1 + 0.3 <= r.z1);
          if (ri < 0 || up.stairs.some((u) => u.si === ri) || up.holes.has(ri)) continue;
          const r = up.segs[ri], zm = (r.z0 + r.z1) / 2;
          if (st.hx0 < -r.W + 0.08) continue;
          if (st.hx1 > -CW - 1.15 && st.hz1 > zm - 0.95 && st.hz0 < zm + 0.95) continue;
          pick = { si, into: ri, ...st };
          break;
        }
        if (pick) break;
      }
      if (!pick) continue;
      lv.stairs.push(pick);
      if (li > 0) LV[li - 1].holes.set(pick.into, pick);
    }
    if (!lv.stairs.length) {
      // (no clean place: the middle slot, opening wherever it falls)
      const si = Math.floor(n / 2), st = ladderAt(lv.segs[si], 0);
      lv.stairs.push({ si, ...st });
    }
  }
  // ---- build, level by level
  for (let li = 0; li < LV.length; li++) {
    const { y, top, segs } = LV[li];
    if (!segs.length) continue;
    const za = segs[0].z0, zb = segs[segs.length - 1].z1;
    // a slab (or a deckhead lining) over x0..x1, z0..z1 at height yc, thickness t, with an opening h cut out of it
    const plate = (x0, x1, z0, z1, yc, t, c, h) => {
      const pc = (a0, a1, b0, b1) => { if (a1 - a0 > 0.02 && b1 - b0 > 0.02) Bd.int.push(box(a1 - a0, t, b1 - b0, (a0 + a1) / 2, yc, (b0 + b1) / 2, c)); };
      if (!h || h.hx1 <= x0 || h.hx0 >= x1 || h.hz1 <= z0 || h.hz0 >= z1) { pc(x0, x1, z0, z1); return; }
      const hx0 = Math.max(x0, h.hx0), hx1 = Math.min(x1, h.hx1), hz0 = Math.max(z0, h.hz0), hz1 = Math.min(z1, h.hz1);
      pc(x0, x1, z0, hz0); pc(x0, x1, hz1, z1); pc(x0, hx0, hz0, hz1); pc(hx1, x1, hz0, hz1);
    };
    const floorPart = (x0, x1, z0, z1, c, h) => {
      plate(x0, x1, z0, z1, y - SLAB / 2, SLAB, c, h);
      if (!h) { walk(L, x0, x1, z0, z1, y); return; }
      walk(L, x0, x1, z0, h.hz0, y); walk(L, x0, x1, h.hz1, z1, y);
      walk(L, x0, h.hx0, h.hz0, h.hz1, y); walk(L, h.hx1, x1, h.hz0, h.hz1, y);
    };
    // passageway: deckhead lining, deck (its margins are the deck colour; the runner is laid on it)
    Bd.int.push(box(2 * CW, 0.1, zb - za, 0, top + 0.03, (za + zb) / 2, 0xd6d8d2));
    floorPart(-CW, CW, za, zb, Bd.fit.pal.edge, null);
    const doorsZ = [];
    // passageway nodes every ~5 m
    const corr = [];
    for (let zz = za + 1; zz <= zb - 1; zz += 5) corr.push(node(L, 0, y, zz));
    for (let i = 0; i < corr.length - 1; i++) link(L, corr[i], corr[i + 1]);
    const corrNear = (zz) => { let best = corr[0], bd = 1e9; for (const c of corr) { const d = Math.abs(L.nodes[c].z - zz); if (d < bd) { bd = d; best = c; } } return best; };
    // end walls of the passageway
    wall(Bd, L, -CW, za, CW, za, y, top - y); wall(Bd, L, -CW, zb, CW, zb, y, top - y);
    for (let si = 0; si < segs.length; si++) {
      const s = segs[si];
      for (const side of [1, -1]) {
        const xIn = side * CW, xOut = side * s.W, x0 = Math.min(xIn, xOut), x1 = Math.max(xIn, xOut);
        const st = side === -1 ? LV[li].stairs.find((o) => o.si === si) : null;
        const [kind, style] = st ? ['stair', ''] : (side === 1 ? s.kind : s.kind2).split(':');
        const zm = (s.z0 + s.z1) / 2;
        // the deck (an opening where a ladder from the level below comes up through it), the deckhead lining (an
        // opening over this room's own ladder)
        const hole = side === -1 ? LV[li].holes.get(si) : null;
        floorPart(x0, x1, s.z0, s.z1, kind === 'engine' || style === 'vls' ? 0x4c524f : Bd.fit.pal.floor, hole);
        plate(x0, x1, s.z0, s.z1, top + 0.03, 0.1, 0xd6d8d2, st);
        if (hole) {
          // guard rails along the opening and across its after end (the ladder comes up facing forward)
          for (const s2 of [-1, 1]) {
            const hx = hole.sx + s2 * 0.75;
            Bd.int.push(box(0.04, 0.04, hole.hz1 - hole.hz0, hx, y + 1.0, (hole.hz0 + hole.hz1) / 2, YELLOW));
            for (const pz of [hole.hz0 + 0.03, (hole.hz0 + hole.hz1) / 2, hole.hz1 - 0.03]) Bd.int.push(box(0.05, 0.98, 0.05, hx, y + 0.49, pz, YELLOW));
            seg(L, hx, hole.hz0, hx, hole.hz1, y - 0.1, y + 1.1, 0.05);
          }
          Bd.int.push(box(1.5, 0.04, 0.04, hole.sx, y + 1.0, hole.hz0 + 0.03, YELLOW));
          seg(L, hole.sx - 0.75, hole.hz0, hole.sx + 0.75, hole.hz0, y - 0.1, y + 1.1, 0.05);
        }
        // outer lining (the hull side) and the passageway wall with the room's door
        wall(Bd, L, xOut, s.z0, xOut, s.z1, y, top - y, [], INT_WALL2);
        const ri = L.rooms.length;
        const doorZ = st ? (st.end ? s.z0 + 1.2 : s.z1 - 1.2) : zm;
        const ops = [{ u: doorZ - s.z0, w: DOOR_W, y0: 0, y1: DOOR_H, door: true, room: ri }];
        wall(Bd, L, xIn, s.z0, xIn, s.z1, y, top - y, ops);
        // transverse walls (one per boundary; the aft end of the first room too)
        if (si === 0) wall(Bd, L, xIn, s.z0, xOut, s.z0, y, top - y);
        const next = segs[si + 1];
        const wNext = next && Math.abs(next.z0 - s.z1) < 0.01 ? next.W : 0;
        wall(Bd, L, xIn, s.z1, side * Math.max(s.W, wNext), s.z1, y, top - y);
        doorsZ.push(doorZ);
        const room = { id: ri, kind, style, level: li, y, h: top - y, x0, x1, z0: s.z0, z1: s.z1, section: secOf(zm), side, door: ops[0].doorIndex, interior: true };
        L.rooms.push(room); out.push(room);
        // room node, door nodes either side of the door
        const dn = node(L, xIn - side * 0.6, y, doorZ), dr = node(L, xIn + side * 0.6, y, doorZ), rn = node(L, (x0 + x1) / 2, y, zm, ri);
        room.node = rn;
        link(L, dn, dr, ops[0].doorIndex); link(L, dr, rn); link(L, dn, corrNear(doorZ));
        if (st) {
          // ladder up to the level above (or to the main deck / the superstructure on the top level)
          const yUp = li ? LV[li - 1].y : ['sanantonio', 'burke'].includes(Bd.def.profile) ? edgeY(Bd.E, st.hz1) : mainY;
          const [a, b] = stair(Bd, st.sx, 1.1, st.sz0, st.sz1, y, yUp);
          link(L, a, rn);
          if (li === 0) L.holes.push({ x0: st.hx0, x1: st.hx1, z0: st.hz0, z1: st.hz1, node: b });
        } else {
          const keep = [{ x0: xIn - 1.0, x1: xIn + 1.0, z0: doorZ - 0.75, z1: doorZ + 0.75 }];
          if (hole) keep.push({ x0: hole.hx0 - 0.05, x1: hole.hx1 + 0.05, z0: hole.hz0 - 0.1, z1: hole.hz1 + 0.7 });
          fitRoom(Bd, L, room, style, { ...Bd.fit, far: xOut, keep });
        }
      }
      // watertight bulkhead with a door across the passageway every third boundary
      if (si % 3 === 2 && si < segs.length - 1) {
        const zz = s.z1;
        const y0 = Bd.def.profile || Bd.def.lines ? 0.075 : 0.25;
        wall(Bd, L, -CW, zz, CW, zz, y, top - y, [{ u: CW, w: DOOR_W, y0, y1: DOOR_H, door: true, watertight: true, frame: 0x8a3a2a }]);
        wtDoorFrame(Bd, 0, zz, y, DOOR_W, DOOR_H, y0, Bd.fit);
        doorsZ.push(zz);
        // (the passageway nodes either side are linked through the door)
        const di = L.doors.length - 1, a = node(L, 0, y, zz - 0.7), b = node(L, 0, y, zz + 0.7);
        link(L, a, b, di); link(L, a, corrNear(zz - 2.5)); link(L, b, corrNear(zz + 2.5));
        // break the plain link across the bulkhead
        cutLink(L, corr, zz);
      }
    }
    fitPassage(Bd, L, -CW, CW, za, zb, y, top - y, doorsZ, Bd.fit);
    // a deck plate collider per level
    L.colliders.push({ x: 0, y: y - SLAB / 2, z: (za + zb) / 2, hx: Math.max(...segs.map((s) => s.W)), hy: SLAB / 2, hz: (zb - za) / 2 });
  }
  // ladder tops: into the room above (the one that took the opening)
  for (let li = 1; li < LV.length; li++) for (const st of LV[li].stairs) {
    const above = L.rooms.find((r) => r.interior && r.level === li - 1 && r.side === -1 && r.z0 <= st.hz1 && r.z1 >= st.hz1);
    const b = L.ladders.find((l) => Math.abs(l.x - st.sx) < 1e-6 && Math.abs(l.z0 - st.sz0) < 1e-6 && Math.abs(l.y0 - LV[li].y) < 1e-6);
    if (above && b) link(L, b.b, above.node);
  }
  return out;
}

/** Removes the passageway link that crosses a bulkhead at z. */
function cutLink(L, corr, zz) {
  for (let i = 0; i < corr.length - 1; i++) {
    const a = corr[i], b = corr[i + 1];
    if ((L.nodes[a].z - zz) * (L.nodes[b].z - zz) < 0) {
      const A = L.adj[a], B = L.adj[b];
      for (let k = 0; k < A.length; k += 2) if (A[k] === b) { A.splice(k, 2); break; }
      for (let k = 0; k < B.length; k += 2) if (B[k] === a) { B.splice(k, 2); break; }
    }
  }
}

// ---------------------------------------------------------------------------------------------------- superstructure skin

/*
 * The rooms of a deckhouse are boxes of walls; what is seen from outside is a skin round them: sides sloping in as
 * they rise (each level's walls step in under it, so the skin runs on unbroken from level to level), corners cut at
 * 45° (the room corners are cut with them), the bridge front raked out, doors and windows recessed (reveals back to
 * the wall), ledges and roofs capped flush with a lip. One geometry for the whole ship, no part sharing a plane.
 */
const SKS = 0.32 / FH;               // the skin's inward slope (m per m of height)
const _skc = new THREE.Color();

class Skin {
  constructor() { this.pos = []; this.col = []; }
  /** A triangle, wound so that its normal points along d. */
  tri(a, b, c, color, d) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-8) return;
    if (nx * d[0] + ny * d[1] + nz * d[2] >= 0) this.pos.push(...a, ...b, ...c); else this.pos.push(...a, ...c, ...b);
    _skc.set(color);
    for (let i = 0; i < 3; i++) this.col.push(_skc.r, _skc.g, _skc.b);
  }
  quad(a, b, c, d, color, dir) { this.tri(a, b, c, color, dir); this.tri(a, c, d, color, dir); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    g.userData.noInflate = true;
    return g;
  }
}

/** Octagon outline ([x, z], counter-clockwise from above) of a rectangle with its corners cut (fore cf, aft ca). */
function octPts(x0, x1, z0, z1, cf, ca) {
  return [[x1, z0 + ca], [x1, z1 - cf], [x1 - cf, z1], [x0 + cf, z1], [x0, z1 - cf], [x0, z0 + ca], [x0 + ca, z0], [x1 - ca, z0]];
}

/** A deck slab with an opening cut out of it (`gap`: x0, x1, z0, z1): where a stair comes up. */
function slabWithGap(P, pts, y0, h, color, gap) {
  if (!gap) return P.push(top_(pts, y0, h, color));
  const [gx0, gx1, z, z2] = gap, [x, x2] = [pts[0][0], pts[4][0]];
  P.push(top_([pts[0], [x, z], [x2, z], ...pts.slice(5)], y0, h, color), top_([[x, z2], ...pts.slice(1, 5), [x2, z2]], y0, h, color));
  for (const [w, y] of [[x2, gx0], [gx1, x]]) P.push(box(y - w, h, z2 - z, (w + y) / 2, y0 + h / 2, (z + z2) / 2, color));
}

/** The skin's outline at a level's floor (k = 0) or head (k = 1). */
function skinRing(lv, k) {
  if (k === 0 && lv.foot) return lv.foot;
  const oP = lv.o.p[k], oS = lv.o.s[k], oF = lv.o.f[k], oA = lv.o.a[k];
  const ch = (cw, o1, o2) => (cw > 0 ? cw + 0.3 * (o1 + o2) : 0);
  const X1 = lv.x1 + oP, X0 = lv.x0 - oS, Z1 = lv.z1 + oF, Z0 = lv.z0 - oA;
  const cPF = ch(lv.cf, oP, oF), cFS = ch(lv.cf, oF, oS), cSA = ch(lv.ca, oS, oA), cAP = ch(lv.ca, oA, oP);
  return [[X1, Z0 + cAP], [X1, Z1 - cPF], [X1 - cPF, Z1], [X0 + cFS, Z1], [X0, Z1 - cFS], [X0, Z0 + cSA], [X0 + cSA, Z0], [X1 - cAP, Z0]];
}

const SK_FACES = [
  { k: 'p', e: 0, z: true, n: [1, 0, 0] }, { k: 'f', e: 2, z: false, n: [0, 0, 1] },
  { k: 's', e: 4, z: true, n: [-1, 0, 0] }, { k: 'a', e: 6, z: false, n: [0, 0, -1] },
];
const SK_CHAMF = [[1, [1, 0, 1]], [3, [-1, 0, 1]], [5, [-1, 0, -1]], [7, [1, 0, -1]]];

/** One level's skin: four faces (with their openings cut and lined) and four chamfers. */
function skinLevel(sk, lv, color, rev) {
  const Rb = skinRing(lv, 0), Rt = skinRing(lv, 1), yb = lv.y, yt = lv.yt;
  for (const F of SK_FACES) {
    const i = F.e, j = i + 1, z = F.z;
    const A = (p) => (z ? p[1] : p[0]), offB = z ? Rb[i][0] : Rb[i][1], offT = z ? Rt[i][0] : Rt[i][1];
    const P = (a, y) => { const off = offB + (offT - offB) * (y - yb) / (yt - yb); return z ? [off, y, a] : [a, y, off]; };
    const wc = lv.wall[F.k], W = (a, y) => (z ? [wc, y, a] : [a, y, wc]);
    const loB = Math.min(A(Rb[i]), A(Rb[j])), hiB = Math.max(A(Rb[i]), A(Rb[j])), loT = Math.min(A(Rt[i]), A(Rt[j])), hiT = Math.max(A(Rt[i]), A(Rt[j]));
    const ops = (lv.ops[F.k] || []).filter((o) => o.a0 > Math.max(loB, loT) + 0.05 && o.a1 < Math.min(hiB, hiT) - 0.05).sort((p, q) => p.a0 - q.a0);
    const n = F.n, dA = z ? [0, 0, 1] : [1, 0, 0], dAn = z ? [0, 0, -1] : [-1, 0, 0];
    let prev = null;
    for (const o of ops) {
      if (!prev) sk.quad(P(loB, yb), P(o.a0, yb), P(o.a0, yt), P(loT, yt), color, n);
      else if (o.a0 > prev.a1 + 0.005) sk.quad(P(prev.a1, yb), P(o.a0, yb), P(o.a0, yt), P(prev.a1, yt), color, n);
      const h0 = Math.max(yb, o.h0), h1 = Math.min(yt, o.h1), hs = o.sill ? h0 + 0.015 : h0;
      if (h0 > yb + 0.01) sk.quad(P(o.a0, yb), P(o.a1, yb), P(o.a1, h0), P(o.a0, h0), color, n);
      if (h1 < yt - 0.01) sk.quad(P(o.a0, h1), P(o.a1, h1), P(o.a1, yt), P(o.a0, yt), color, n);
      if (h0 > yb + 0.01 || o.sill) sk.quad(P(o.a0, hs), P(o.a1, hs), W(o.a1, hs), W(o.a0, hs), rev, [0, 1, 0]);
      sk.quad(P(o.a0, h1), P(o.a1, h1), W(o.a1, h1), W(o.a0, h1), rev, [0, -1, 0]);
      sk.quad(P(o.a0, h0), P(o.a0, h1), W(o.a0, h1), W(o.a0, h0), rev, dA);
      sk.quad(P(o.a1, h0), P(o.a1, h1), W(o.a1, h1), W(o.a1, h0), rev, dAn);
      prev = o;
    }
    if (!prev) sk.quad(P(loB, yb), P(hiB, yb), P(hiT, yt), P(loT, yt), color, n);
    else sk.quad(P(prev.a1, yb), P(hiB, yb), P(hiT, yt), P(prev.a1, yt), color, n);
  }
  for (const [e, d] of SK_CHAMF) {
    const p = Rb[e], q = Rb[(e + 1) % 8], r = Rt[(e + 1) % 8], s = Rt[e];
    sk.quad([p[0], yb, p[1]], [q[0], yb, q[1]], [r[0], yt, r[1]], [s[0], yt, s[1]], color, d);
  }
  return { Rb, Rt };
}

/** A flat cap at y: the ledge between an outline and the next level's (inner), or a roof (inner = null). */
function skinCap(sk, R, y, inner, color) {
  if (!inner) {
    let cx = 0, cz = 0;
    for (const p of R) { cx += p[0] / R.length; cz += p[1] / R.length; }
    for (let k = 0; k < R.length; k++) { const a = R[k], b = R[(k + 1) % R.length]; sk.tri([cx, y, cz], [a[0], y, a[1]], [b[0], y, b[1]], color, [0, 1, 0]); }
    return;
  }
  for (let k = 0; k < R.length; k++) {
    const a = R[k], b = R[(k + 1) % R.length], c = inner[(k + 1) % R.length], d = inner[k];
    sk.quad([a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [d[0], y, d[1]], color, [0, 1, 0]);
  }
}

/** A low coaming round a roof: outer face, top and inner face. */
function skinLip(sk, R, y, h, t, color) {
  let cx = 0, cz = 0;
  for (const p of R) { cx += p[0] / R.length; cz += p[1] / R.length; }
  const I = R.map((p) => { const dx = p[0] - cx, dz = p[1] - cz, d = Math.hypot(dx, dz) || 1; return [p[0] - dx / d * t, p[1] - dz / d * t]; });
  for (let k = 0; k < R.length; k++) {
    const a = R[k], b = R[(k + 1) % R.length], c = I[(k + 1) % R.length], d = I[k];
    const nx = (a[0] + b[0]) / 2 - cx, nz = (a[1] + b[1]) / 2 - cz;
    sk.quad([a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + h, b[1]], [a[0], y + h, a[1]], color, [nx, 0, nz]);
    sk.quad([a[0], y + h, a[1]], [b[0], y + h, b[1]], [c[0], y + h, c[1]], [d[0], y + h, d[1]], color, [0, 1, 0]);
    sk.quad([d[0], y, d[1]], [c[0], y, c[1]], [c[0], y + h, c[1]], [d[0], y + h, d[1]], color, [-nx, 0, -nz]);
  }
}

// ---------------------------------------------------------------------------------------------------- superstructure

function buildBlock(Bd, b, bi, col, deckBase) {
  const L = Bd.L, def = Bd.def, out = { levels: [] };
  const isHangar = b.kind === 'hangar';
  const hLev = isHangar ? 6 : FH;
  // the skin: its slope, its gap to the walls at a level's floor, the walls' step in per level (ledges where the
  // def's inset is wider than the slope's)
  const slope = b.batter ?? (isHangar ? 0.04 : SKS), G = 0.12 + slope * (hLev - SLAB), KL = slope * hLev;
  // (one continuous sloped face from the deck to the roof: the walls step in under it level by level, no ledges)
  const stepX = KL, stepZ = KL;
  const bx = b.x || 0;
  if (!Bd.skin) Bd.skin = new Skin();
  const sk = Bd.skin, rev = new THREE.Color(col.super).multiplyScalar(0.82).getHex();
  // (built before the main deck: its height comes from the deck edge line. Where the sheer rises under a block the
  // block stands level on its highest point, on a plinth that closes the gap down to the deck)
  let base0 = b.base || 0, plinth = null;
  if (!b.base) {
    let lo = 1e9, hi = -1e9;
    for (let z = b.z0; z <= b.z1 + 1e-6; z += Math.max(0.5, (b.z1 - b.z0) / 24)) { const y = edgeY(Bd.E, z); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    base0 = hi;
    if (hi - lo > 0.01) plinth = [lo - 0.3, hi];
  }
  const sloped = ['sanantonio', 'burke', 'pegasus'].includes(def.profile);
  const cwBase = sloped && !isHangar ? Math.min(b.w * 0.17, (b.z1 - b.z0) * 0.14) : Math.max(0.5, Math.min(1.2, b.w * 0.11, (b.z1 - b.z0) * 0.1));
  const skLv = [];
  let cfPrev = 0;
  for (let i = 0; i < b.levels; i++) {
    const [inSide, inAft, inFwd] = b.setbacks?.[i] ?? [0, 0, 0];
    const insX = G + stepX * i + inSide, insZ = G + stepZ * i;
    const x0 = bx - b.w / 2 + insX, x1 = bx + b.w / 2 - insX, z0 = b.z0 + insZ + inAft, z1 = b.z1 - insZ - inFwd;
    const y = base0 + hLev * i, top = y + hLev - SLAB;
    const bridge = b.bridgeLevel === i;
    // corner cuts: wider at the bridge's front corners (and above it), none at a hangar's open end
    const cf = Math.min(Math.max(cfPrev, bridge ? (x1 - x0) * (def.small ? 0.14 : 0.22) : cwBase), (x1 - x0) * 0.3, (z1 - z0) * 0.22);
    const ca = isHangar ? 0 : Math.min(cwBase, (x1 - x0) * 0.25, (z1 - z0) * 0.18);
    cfPrev = cf;
    const ri = L.rooms.length;
    const kind = bridge ? 'bridge' : isHangar ? 'hangar' : i === 0 ? 'ops' : ['radio', 'cic', 'office', 'captain', 'wardroom'][(i + bi) % 5];
    const hole = def.stations ? out.levels[i - 1]?.hole : null;
    let gap;
    if (def.stations && i + 1 < b.levels) {
      const [nextSide, , nextFwd] = b.setbacks?.[i + 1] ?? [0, 0, 0],
        holeX = bx + ((b.levels - i) % 2 ? 1 : -1) * (b.w / 2 - G - stepX * (i + 1) - nextSide - 1.25),
        holeZ = b.z1 - G - stepZ * (i + 1) - nextFwd - (b.bridgeLevel === i + 1 ? 4.6 : 3);
      gap = [holeX - 0.7, holeX + 0.7, holeZ - 4.7, holeZ];
    }
    // floor: the level-0 floor is the deck itself (or the plinth); upper floors are slabs, their underside the
    // ceiling of the level below
    if (i > 0) slabWithGap(Bd.ext, octPts(x0 - 0.1, x1 + 0.1, z0 - 0.1, z1 + 0.1, cf + 0.06, ca ? ca + 0.06 : 0), y - SLAB, SLAB, col.super, hole);
    // the wall runs between the corner cuts; openings are placed along each run (u from its start)
    const lenS = (z1 - cf) - (z0 + ca), lenF = (x1 - cf) - (x0 + cf), lenA = (x1 - ca) - (x0 + ca);
    const ops = (len) => {
      const o = [];
      if (bridge && def.profile === 'lighter') return [{ u: len / 2, w: len * 0.75, y0: 1.13, y1: 2.18, tint: 0x243d49 }];
      if (bridge) { for (let u = 0.9; u < len - 0.9; u += 1.5) o.push({ u, w: 1.1, y0: 1.05, y1: 2.35, tint: 0x24414f }); }
      // (warship superstructures are blind but for the bridge: no rows of portholes)
      return o;
    };
    // side doors on level 0 (to the deck) and on the bridge (to the wings); an aft door on level 0
    let du = (z0 + (z1 - z0) * 0.3) - (z0 + ca);
    const bridgeDoorFraction = bridge ? b.bridgeDoorFraction : b.doorFraction;
    if (bridgeDoorFraction) du = lenS * bridgeDoorFraction;
    if (du < 1.0 || du > lenS - 1.0) du = lenS / 2;
    const sideDoor = () => ((i === 0 || bridge) && !isHangar ? [{ u: du, w: DOOR_W, y0: 0, y1: DOOR_H, door: true, room: ri, sill: i > 0 }] : []);
    // (an island at the flight deck's edge has no door on its outboard face, over the sea; the bridge has wings)
    const fdk = def.flightDeck;
    const sideOk = (xw, sd) => bridge || !b.base || !fdk || Math.abs(xw + sd * 0.8) < (sd > 0 ? fdk.port : fdk.stbd) - 0.3;
    const portOps = ops(lenS).filter((o) => Math.abs(o.u - du) > 1.2).concat(sideOk(x1, 1) ? sideDoor() : []);
    const stbdOps = ops(lenS).filter((o) => Math.abs(o.u - du) > 1.2).concat(sideOk(x0, -1) ? sideDoor() : []);
    const span = Math.max(0.4, lenF - (def.small ? 0.46 : 1)), length = 1 + 2 * Math.floor(span / (def.small ? 2.05 : 2.8));
    const fwdOps = bridge && def.profile !== 'lighter'
      ? Array.from({ length }, (_, j) => ({ u: lenF / 2 + (j - (length - 1) / 2) * span / length, w: span / length - 0.14, y0: 1.02, y1: 2.36, tint: 0x24414f }))
      : ops(lenF);
    const aftOps = isHangar ? [] : ops(lenA).filter((o) => Math.abs(o.u - lenA / 2) > 1.2).concat(i === 0 && !b.noAft ? [{ u: lenA / 2, w: DOOR_W, y0: 0, y1: DOOR_H, door: true, room: ri }] : []);
    // (walls run z0 → z1 on the sides so u measures from the stern end)
    wall(Bd, L, x1, z0 + ca, x1, z1 - cf, y, top - y, portOps, col.super, true);
    wall(Bd, L, x0, z0 + ca, x0, z1 - cf, y, top - y, stbdOps, col.super, true);
    wall(Bd, L, x0 + cf, z1, x1 - cf, z1, y, top - y, fwdOps, col.super, true);
    // the cut corners
    const diag = (ax, az, cx2, cz2) => {
      const dx = cx2 - ax, dz = cz2 - az, len = Math.hypot(dx, dz);
      if (len < 0.05) return;
      Bd.ext.push(box(len + WT * 0.5, top - y, WT, (ax + cx2) / 2, (y + top) / 2, (az + cz2) / 2, INT_WALL, 0, Math.atan2(-dz, dx), 0));
      seg(L, ax, az, cx2, cz2, y - 0.1, top);
    };
    diag(x1, z1 - cf, x1 - cf, z1); diag(x0 + cf, z1, x0, z1 - cf);
    if (ca > 0) { diag(x0, z0 + ca, x0 + ca, z0); diag(x1 - ca, z0, x1, z0 + ca); }
    if (isHangar) {
      // hangar: roller door aft (open), walls inside lined
      Bd.ext.push(box(x1 - x0 - 1.2, 1.0, WT, (x0 + x1) / 2, top - 0.5, z0, col.trim));
      for (const xs of [x0 + 0.3, x1 - 0.3]) Bd.ext.push(box(0.6, top - y, WT, xs, (y + top) / 2, z0, col.super));
      seg(L, x0, z0, x0 + 0.6, z0, y, top); seg(L, x1 - 0.6, z0, x1, z0, y, top);
      for (let k = 0; k < 4; k++) Bd.int.push(box(0.5, 1.8, 1.0, x0 + 0.6, y + 0.9, z0 + 2 + k * 1.6, 0x6b7a5e));
    } else wall(Bd, L, x0 + ca, z0, x1 - ca, z0, y, top - y, aftOps, col.super, true);
    // interior lining (light) just inside the side walls, and the ceiling
    const inner = 0.12, zl02 = z0 + ca + 0.2, zl12 = z1 - cf - 0.2;
    for (const [x, ops2] of [[x1 - WT / 2 - inner, portOps], [x0 + WT / 2 + inner, stbdOps]]) {
      let from = zl02;
      const plate = (zl0, zl1) => { if (zl1 > zl0) Bd.int.push(box(0.04, top - y - 0.1, zl1 - zl0, x, (y + top) / 2, (zl0 + zl1) / 2, INT_WALL)); };
      for (const op of ops2.slice().sort((a, b2) => a.u - b2.u)) {
        const zc = z0 + ca + op.u;
        plate(from, zc - op.w / 2 - 0.03);
        from = zc + op.w / 2 + 0.03;
      }
      plate(from, zl12);
    }
    slabWithGap(Bd.int, octPts(x0 + 0.15, x1 - 0.15, z0 + 0.15, z1 - 0.15, Math.max(0.05, cf - 0.04), ca ? Math.max(0.05, ca - 0.04) : 0), top - 0.07,
      0.06, 0xd6d8d2, gap);
    const midZ = (z0 + z1) / 2;
    walk(L, x0 + WT, x1 - WT, z0 + WT, z1 - WT, y);
    // the skin round this level (openings in absolute coordinates)
    const absZ = (list, a) => list.map((o) => ({ a0: a + o.u - o.w / 2, a1: a + o.u + o.w / 2, h0: y + o.y0, h1: y + o.y1, sill: !!o.sill }));
    const lv = {
      x0, x1, z0, z1, y, yt: y + hLev, cf, ca,
      o: { p: [G, G - KL], s: [G, G - KL], f: bridge ? [G, G + 0.55] : [G, G - KL], a: isHangar ? [0.18, 0.18] : [G, G - KL] },
      wall: { p: x1 + WT / 2, s: x0 - WT / 2, f: z1 + WT / 2, a: z0 - WT / 2 },
      ops: {
        p: absZ(portOps, z0 + ca), s: absZ(stbdOps, z0 + ca), f: absZ(fwdOps, x0 + cf),
        a: isHangar ? [{ a0: x0 + 0.6, a1: x1 - 0.6, h0: y, h1: top - 1.0 }] : absZ(aftOps, x0 + ca),
      },
    };
    if (sloped && i > 0 && b.kind === 'bridge') {
      const lv2 = skLv[i - 1];
      lv.o.f[0] = lv2.z1 + lv2.o.f[1] - z1;
      lv.o.p[0] = lv.o.s[0] = lv2.x1 + lv2.o.p[1] - x1;
      if (def.profile !== 'pegasus') {
        lv.o.a[0] = z0 - lv2.z0 + lv2.o.a[1];
        lv.foot = skinRing(lv2, 1);
      }
    }
    if (i > 0 && !bridge && (def.profile === 'frigate' || def.profile === 'corvette' || def.profile === 'freedom' || def.profile === 'ticonderoga')) {
      const below = skLv[i - 1];
      lv.o.f[0] = Math.max(G, below.z1 + below.o.f[1] - z1 - 0.17);
    }
    if (bridge && ['freedom', 'ticonderoga'].includes(def.profile)) lv.o.f[0] = G + 1.6;
    if ((def.profile || def.lines) && bridge) {
      lv.o.f[1] = G + (def.profile === 'destroyer' ? 1.3 : def.small ? 0.34 : 0.82);
      lv.o.p[1] = lv.o.s[1] = G + 0.34;
    }
    skLv.push(lv);
    if (i === b.levels - 1) {
      walk(L, x0 + 0.3, x1 - 0.3, z0 + 0.3, z1 - 0.3, top + SLAB);
      roofRail(Bd, x0, x1, z0, z1, top + SLAB, sloped ? skinRing(lv, 1) : null);
    } else if (def.profile === 'pegasus') walk(L, x0 + 0.24, x1 - 0.24, z0 + 0.35, z0 + b.setbacks[i + 1][1] - 0.3, top + SLAB);
    const room = { id: ri, kind, level: -1 - i, block: bi, y, h: top - y, x0, x1, z0, z1, section: 0, side: 0, interior: false, door: L.doors.length - 1 };
    L.rooms.push(room);
    room.node = node(L, (x0 + x1) / 2, y, midZ, ri);
    // door nodes: inside / outside each door of this level
    for (const o of [...portOps, ...stbdOps, ...aftOps]) {
      if (!o.door || o.doorIndex === undefined) continue;
      const d = L.doors[o.doorIndex];
      const nx = -d.uz, nz = d.ux; // wall normal
      const a = node(L, d.x + nx * 0.7, y, d.z + nz * 0.7), c = node(L, d.x - nx * 0.7, y, d.z - nz * 0.7);
      // which side is inside: the one nearer the room centre
      const ai = Math.hypot(L.nodes[a].x - (x0 + x1) / 2, L.nodes[a].z - midZ) < Math.hypot(L.nodes[c].x - (x0 + x1) / 2, L.nodes[c].z - midZ);
      const ins2 = ai ? a : c, outs = ai ? c : a;
      link(L, ins2, outs, o.doorIndex); link(L, ins2, room.node);
      if (i === 0 || bridge) L.deckNodes.push(outs);
    }
    // bridge wings: a railed platform outboard of each bridge door, out from the skin of the level below
    if (bridge && i > 0) {
      const p = out.levels[i - 1], dz = z0 + du + ca, wl = sloped && def.small ? 2.5 : 4.2, ww = sloped && def.small ? 1.33 : 2.2;
      for (const sd of [1, -1]) {
        const xw = sd > 0 ? x1 : x0, xa = (sd > 0 ? p.x1 : p.x0) + sd * (G - KL + 0.01), xb = xa + sd * ww, xl = Math.min(xw, xb), xh = Math.max(xw, xb);
        if (sloped) {
          const x = xa - sd * 0.16, x2 = xb - sd * 0.35, z = dz - wl / 2, z2 = dz + wl / 2;
          Bd.ext.push(top_([[x, z], [x2, z], [xb, z + 0.35], [xb, z2 - 0.35], [x2, z2], [x, z2]], y - SLAB, SLAB, col.super));
          const pts = [[x, z], [x2, z], [xb, z + 0.35], [xb, dz], [xb, z2 - 0.35], [x2, z2], [x, z2]];
          for (let k = 0; k < pts.length; k++) {
            const [x3, bz] = pts[k];
            Bd.ext.push(box(0.06, 1, 0.06, x3, y + 0.5, bz, STEEL));
            if (!k) continue;
            const [ax, az] = pts[k - 1];
            for (const below of [0.5, 1]) beam(Bd.ext, [ax, y + below, az], [x3, y + below, bz], 0.05, STEEL);
            seg(L, ax, az, x3, bz, y - 0.1, y + 1, 0.05);
          }
          for (const below of [z + 0.4, z2 - 0.4]) beam(Bd.ext, [x, y - 1.22, below], [x2, y - SLAB, below], 0.16, col.super);
          walk(L, xl, xh, z, z2, y);
          continue;
        }
        Bd.ext.push(box(ww, SLAB, wl, (xa + xb) / 2, y - SLAB / 2, dz, col.super));
        // knee braces under it, back to the skin below
        for (const zz of [dz - wl / 2 + 0.3, dz + wl / 2 - 0.3]) beam(Bd.ext, [xa - sd * 0.25, y - 1.6, zz], [xb - sd * 0.2, y - SLAB, zz], 0.09, col.super);
        walk(L, xl, xh, dz - wl / 2, dz + wl / 2, y);
        const rc = 0x9aa1a6, ry = y + 1.0;
        for (const [ax, az, cx2, cz2] of [[xb, dz - wl / 2, xb, dz + wl / 2], [xa, dz - wl / 2, xb, dz - wl / 2], [xa, dz + wl / 2, xb, dz + wl / 2]]) {
          beam(Bd.ext, [ax, ry, az], [cx2, ry, cz2], 0.045, rc); beam(Bd.ext, [ax, y + 0.5, az], [cx2, y + 0.5, cz2], 0.04, rc);
          seg(L, ax, az, cx2, cz2, y - 0.1, y + 1.1, 0.05);
        }
        for (const zz of [dz - wl / 2, dz + wl / 2]) Bd.ext.push(box(0.05, 1.0, 0.05, xb, y + 0.5, zz, rc));
      }
    }
    // a plinth under a level-0 door (where the sheer rises under the block): steps down to the deck
    if (i === 0 && !b.base) {
      for (const [o, nx, nz] of [...portOps.map((o) => [o, 1, 0]), ...stbdOps.map((o) => [o, -1, 0]), ...aftOps.map((o) => [o, 0, -1])]) {
        if (!o.door || o.doorIndex === undefined) continue;
        const d = L.doors[o.doorIndex], dy = y - edgeY(Bd.E, d.z + nz * 0.8);
        if (dy < 0.25) continue;
        const n = Math.ceil(dy / 0.22), rise = dy / n, run = 0.3, wdt = DOOR_W + 0.4, len = (n - 1) * run + 0.4 + G;
        for (let k = 1; k < n; k++) {
          const tY = y - k * rise, bY = edgeY(Bd.E, d.z + nz * (G + k * run)) - 0.05, mid = G + (k - 0.5) * run + 0.2;
          const cx = d.x + nx * mid, cz = d.z + nz * mid;
          Bd.ext.push(box(nx ? run : wdt, tY - bY, nx ? wdt : run, cx, (tY + bY) / 2, cz, col.super));
        }
        // landing strip at the door, then the ramp walk down the treads
        if (nx) { const xa = d.x, xb = d.x + nx * len; walk(L, Math.min(xa, xb), Math.max(xa, xb), d.z - wdt / 2, d.z + wdt / 2, nx > 0 ? y : y - dy, nx > 0 ? y - dy : y, 1); }
        else { const za = d.z + nz * len; walk(L, d.x - wdt / 2, d.x + wdt / 2, za, d.z, y - dy, y); }
      }
    }
    // stairs between levels (inside, along the starboard wall, clear of the cut corner)
    if (i < b.levels - 1 && !isHangar) {
      const sx = gap ? gap[0] + 0.7 : x0 + 1.1, sz1 = gap ? gap[3] : z1 - Math.max(0.9, cf + 0.2), sz0 = Math.max(z0 + 1, sz1 - 4.6);
      const [a, c] = stair(Bd, sx, 1.0, sz0, sz1, y, y + hLev);
      link(L, a, room.node);
      out.levels.push({ x0, x1, z0, z1, y, top, room: ri, stairTop: c, hole: gap ?? [sx - 0.7, sx + 0.7, sz0 - 0.2, sz1 + 0.3] });
    } else out.levels.push({ x0, x1, z0, z1, y, top, room: ri });
    if (i > 0) { const p = out.levels[i - 1]; if (p.stairTop !== undefined) link(L, p.stairTop, room.node); }
    // fittings
    if (bridge) bridgeFit(Bd, x0, x1, z0, z1, y, cf, hole);
    else if (!isHangar) {
      // (the lining stands 0.14 inside the side walls; the cut corners, doors and stairs are kept clear)
      const keep = [];
      for (const o of [...portOps, ...stbdOps, ...aftOps]) if (o.door && o.doorIndex !== undefined) { const d = L.doors[o.doorIndex]; keep.push({ x0: d.x - 1.0, x1: d.x + 1.0, z0: d.z - 1.0, z1: d.z + 1.0 }); }
      keep.sort((p, q) => Math.abs((p.x0 + p.x1) / 2 - x0) - Math.abs((q.x0 + q.x1) / 2 - x0));
      for (const [cx2, cz2, c] of [[x0, z1, cf], [x1, z1, cf], [x0, z0, ca], [x1, z0, ca]]) if (c > 0) keep.push({ x0: cx2 - c - 0.3, x1: cx2 + c + 0.3, z0: cz2 - c - 0.4, z1: cz2 + c + 0.4 });
      const st = out.levels[i], pv = out.levels[i - 1];
      if (st.hole) keep.push({ x0: st.hole[0], x1: st.hole[1], z0: st.hole[2] - 0.4, z1: st.hole[3] + 0.2 });
      if (pv && pv.hole) keep.push({ x0: pv.hole[0], x1: pv.hole[1], z0: pv.hole[2], z1: pv.hole[3] + 0.6 });
      const style = def.stations && kind === 'ops' ? (b.kind === 'island' ? 'ready' : bi === 0 ? 'cic' : 'damage') : kind === 'ops' ? Bd.fit.rng() < 0.5 ? 'office' : 'cic' : kind;
      room.style = style;
      const rr = { ...room, x0: x0 + 0.14, x1: x1 - 0.14, h: top - y - 0.05 };
      fitRoom(Bd, L, rr, style, { ...Bd.fit, far: rr.x1, keep });
      room.spot = rr.spot; room.docSpots = rr.docSpots;
    }
    // colliders: wall plates (between the cut corners) and the roof
    // (with gaps at the doors, solid again above the lintel)
    const zs0 = z0 + ca, zs1 = z1 - cf;
    const plates = (alongZ, at, u0, u1, ops) => {
      const plate = (a, b, yb = y) => {
        if (b - a < 0.1) return;
        const mid = (a + b) / 2, h = (b - a) / 2;
        L.colliders.push({ x: alongZ ? at : mid, y: (yb + top) / 2, z: alongZ ? mid : at, hx: alongZ ? WT / 2 : h, hy: (top - yb) / 2, hz: alongZ ? h : WT / 2 });
      };
      let from = u0;
      for (const o of ops) {
        if (o.doorIndex === undefined) continue;
        const lo = u0 + o.u - o.w / 2, hi = lo + o.w;
        plate(from, lo);
        plate(lo, hi, y + o.y1);
        from = hi;
      }
      plate(from, u1);
    };
    plates(true, x1 - WT / 2, zs0, zs1, portOps);
    plates(true, x0 + WT / 2, zs0, zs1, stbdOps);
    plates(false, z1 - WT / 2, x0 + cf, x1 - cf, fwdOps);
    if (!isHangar) plates(false, z0 + WT / 2, x0 + ca, x1 - ca, aftOps);
    // (the roof slab, open where the stair comes up)
    if (gap) {
      const [hx0, hx1, hz0, hz1] = gap;
      for (const [x, xb, z, zb] of [[x0, x1, z0, hz0], [x0, x1, hz1, z1], [x0, hx0, hz0, hz1], [hx1, x1, hz0, hz1]]) {
        L.colliders.push({ x: (x + xb) / 2, y: top + SLAB / 2, z: (z + zb) / 2, hx: (xb - x) / 2, hy: SLAB / 2, hz: (zb - z) / 2 });
      }
    } else L.colliders.push({ x: (x0 + x1) / 2, y: top + SLAB / 2, z: midZ, hx: (x1 - x0) / 2, hy: SLAB / 2, hz: (z1 - z0) / 2 });
  }
  // the skin: level by level, the ledges between, the roof with its lip; the plinth under it all
  let prevTop = null;
  for (let i = 0; i < skLv.length; i++) {
    const lv = skLv[i], { Rb, Rt } = skinLevel(sk, lv, col.super, rev);
    if (prevTop && !lv.foot) skinCap(sk, prevTop, lv.y, Rb, col.super);
    prevTop = Rt;
    if (i === skLv.length - 1) { skinCap(sk, Rt, lv.yt, null, col.super); skinLip(sk, Rt, lv.yt, 0.16, 0.07, col.super); }
    if (i === 0 && plinth) Bd.ext.push(top_(Rb, plinth[0], plinth[1] - plinth[0], col.super));
  }
  // the ground floor's ladder down into the hull (escorts: the block stands on the main deck over the interior)
  const g0 = out.levels[0];
  if (!isHangar && !b.base) {
    const hole = Bd.L.holes.find((h) => h.x0 >= g0.x0 - 0.9 && h.x1 <= g0.x1 + 0.9 && h.z0 >= g0.z0 - 0.9 && h.z1 <= g0.z1 + 0.9);
    if (hole) link(L, hole.node, Bd.L.rooms[g0.room].node);
  }
  // spaces for the bridge crew
  if (b.bridgeLevel !== undefined && out.levels[b.bridgeLevel]) {
    const lv = out.levels[b.bridgeLevel], zf = lv.z1 - 1.4;
    Bd.L.stations.push({ kind: 'helm', x: (lv.x0 + lv.x1) / 2, y: lv.y, z: zf - 0.4, yaw: 0, room: lv.room });
    Bd.L.stations.push({ kind: 'captain', x: (lv.x0 + lv.x1) / 2 + 1.6, y: lv.y, z: zf - 1.8, yaw: 0, room: lv.room });
    Bd.L.stations.push({ kind: 'bridge', x: lv.x0 + 1.4, y: lv.y, z: zf - 0.4, yaw: 0.3, room: lv.room });
    Bd.L.stations.push({ kind: 'bridge', x: lv.x1 - 1.4, y: lv.y, z: zf - 0.4, yaw: -0.3, room: lv.room });
    out.bridge = lv;
  }
  out.skin = skLv;
  return out;
}

function roofRail(Bd, x0, x1, z0, z1, y, ring) {
  const P = Bd.ext, c = 0x9aa1a6, L = Bd.L;
  const pts = ring || [[x0 + 0.1, z0 + 0.1], [x1 - 0.1, z0 + 0.1], [x1 - 0.1, z1 - 0.1], [x0 + 0.1, z1 - 0.1]];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], b = pts[(k + 1) % pts.length];
    if (ring) {
      const n = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / 2.6);
      if (!n) continue;
      for (let j = 1; j < n; j++) P.push(box(0.05, 1, 0.05, a[0] + (b[0] - a[0]) * j / n, y + 0.5, a[1] + (b[1] - a[1]) * j / n, c));
    }
    beam(P, [a[0], y + 1.0, a[1]], [b[0], y + 1.0, b[1]], 0.045, c);
    beam(P, [a[0], y + 0.5, a[1]], [b[0], y + 0.5, b[1]], 0.04, c);
    P.push(box(0.05, 1.0, 0.05, a[0], y + 0.5, a[1], c));
    seg(L, a[0], a[1], b[0], b[1], y - 0.1, y + 1.1, 0.05);
  }
}

function bridgeFit(Bd, x0, x1, z0, z1, y, cf = 0, gap = null) {
  const P = Bd.int, cx = (x0 + x1) / 2, zf = z1 - 1.0, m = Math.max(0.5, cf - 0.7), xa = x0 + m, xb = x1 - m;
  if (Bd.def.profile === 'lighter') {
    P.push(box(1.8, 0.97, 0.45, cx, y + 0.485, z1 - 0.42, 0x465260), box(1.5, 0.12, 0.54, cx, y + 1, z1 - 0.42, STEEL),
      cyl(0.22, 0.22, 0.08, 12, cx, y + 1, z1 - 0.75, DARK, 1.18));
    for (const s of [-1, 1]) P.push(box(0.41, 0.28, 0.12, cx + s * 0.5, y + 1.18, z1 - 0.38, SCREEN2));
    return;
  }
  // green deck covering, console row under the windows, helm, captain's chair on its pedestal, chart table
  slabWithGap(P, octPts(x0 + 0.1, x1 - 0.1, z0 + 0.1, z1 - 0.1, Math.max(0.05, cf - 0.02), 0), y, 0.02, Bd.def.stations ? 0x52616a : 0x3f7a5c, gap);
  P.push(box(xb - xa, 1.0, 0.8, cx, y + 0.5, zf, 0x2e3337));
  for (let x = xa + 0.7; x < xb - 0.5; x += 1.6) P.push(box(0.9, 0.5, 0.05, x, y + 1.25, zf - 0.38, SCREEN2, -0.25), box(0.9, 0.02, 0.55, x, y + 1.01, zf - 0.1, 0x3a8f6a));
  P.push(cyl(0.35, 0.4, 1.1, 10, cx, y + 0.55, zf - 1.3, 0x3b4145), cyl(0.3, 0.3, 0.06, 12, cx, y + 1.1, zf - 1.3, 0x222426, Math.PI / 2 - 0.4));
  // pedestal chairs (helm, captain): a column, a seat, a back
  for (const [sx, sz] of [[cx + 1.6, zf - 2.4], [cx - (Bd.def.profile === 'pegasus' ? 1.06 : 1.4), zf - 1.9]]) {
    P.push(cyl(0.09, 0.22, 0.75, 10, sx, y + 0.395, sz, 0xc9ccc8), box(0.62, 0.12, 0.6, sx, y + 0.83, sz, 0x2a2d30), box(0.6, 0.72, 0.1, sx, y + 1.25, sz - 0.3, 0x2a2d30));
    for (const s2 of [-1, 1]) P.push(box(0.07, 0.08, 0.45, sx + s2 * 0.33, y + 1.02, sz - 0.02, 0x2a2d30));
  }
  const x2 = Bd.def.profile === 'pegasus' ? cx + 1.3 : Bd.def.profile === 'cutter' ? cx : Bd.def.lines ? cx - 0.99 : cx - 1.8;
  P.push(box(1.4, 0.06, 1.0, x2, y + 0.95, z0 + 2.0, 0xb7b39f), box(1.3, 0.9, 0.9, x2, y + 0.45, z0 + 2.0, 0x4a4f52));
  if (Bd.def.stations && (z1 - z0 > 15 || Bd.def.profile === 'burke')) {
    const isCarrier = Bd.def.cls === 'carrier', x = isCarrier ? x1 - 1.11 : cx + 1.53, z = z1 - 7.3, w = isCarrier ? 1.02 : 2.45, d = isCarrier ? 4.65 : 1.64;
    P.push(box(w - 0.18, 0.93, d - 0.18, x, y + 0.48, z, 0x303d47), box(w, 0.08, d, x, y + 0.96, z, 0xa8b3b1),
      box(w - 0.22, 0.026, d - 0.23, x, y + 1.012, z, isCarrier ? 0x374348 : 0x4b899a));
    seg(Bd.L, x, z - d / 2, x, z + d / 2, y, y + 1, w / 2);
    if (isCarrier) for (const z2 of [-1.56, 0, 1.56]) {
      P.push(box(0.16, 0.62, 1.26, x + 0.25, y + 1.31, z + z2, 0x222b32), box(0.04, 0.49, 1.11, x + 0.16, y + 1.31, z + z2, SCREEN2),
        cyl(0.11, 0.26, 0.71, 10, x - 1.07, y + 0.36, z + z2, STEEL), box(0.61, 0.13, 0.67, x - 1.07, y + 0.76, z + z2, 0x293642),
        box(0.09, 0.67, 0.67, x - 1.36, y + 1.02, z + z2, 0x293642));
    }
    else {
      for (let i = -4; i <= 4; i++) P.push(box(0.012, 0.012, 1.34, x + i * 0.24, y + 1.029, z, 0x8eadb7));
      for (let i = -2; i <= 2; i++) P.push(box(2.16, 0.012, 0.012, x, y + 1.029, z + i * 0.24, 0x8eadb7));
      for (const x3 of [-0.57, 0.57]) P.push(box(1, 0.6, 0.12, x + x3, y + 1.29, z + 0.76, DARK), box(0.88, 0.49, 0.04, x + x3, y + 1.29, z + 0.69, SCREEN2));
    }
    for (const s of [-1, 1]) P.push(box(0.078, 0.012, z1 - z0 - 5, cx + s * 0.76, y + 0.024, (z0 + z1) / 2 - 0.5, isCarrier ? 0xd5af50 : 0x68b1a7));
  }
  if (Bd.def.lines || Bd.def.profile === 'sanantonio') {
    P.push(box(0.96, 0.015, 0.7, x2, y + 0.99, z0 + 2, 0xb9d5d9));
    for (const s of [-1, 1]) {
      P.push(box(0.62, 0.38, 0.13, cx + s * 0.76, y + 2.25, zf, 0x263745), box(0.53, 0.29, 0.04, cx + s * 0.76, y + 2.25, zf - 0.07, SCREEN2),
        box(0.09, 0.58, 0.1, cx + s * 0.76, y + 2.63, zf, 0x555b61));
      if (Bd.def.lines !== 'amphib' && Bd.def.profile !== 'sanantonio') continue;
      const x = cx + s * 2.45;
      for (const back of Bd.def.profile === 'sanantonio' ? [12, 17, 22] : [8, 13, 18]) {
        const z = z1 - back;
        P.push(box(2.4, 0.92, 0.83, x, y + 0.46, z, 0x444e55), box(2.52, 0.09, 1, x, y + 0.955, z, 0x8f9897),
          cyl(0.1, 0.28, 0.68, 10, x, y + 0.34, z - 1.16, 0x50565a), box(0.69, 0.14, 0.66, x, y + 0.74, z - 1.16, 0x293642),
          box(0.69, 0.76, 0.13, x, y + 1.08, z - 1.48, 0x293642));
        for (const x3 of [-0.54, 0.54]) {
          P.push(box(1, 0.61, 0.11, x + x3, y + 1.3, z, 0x22282e), box(0.88, 0.48, 0.025, x + x3, y + 1.3, z - 0.06, SCREEN2),
            box(0.68, 0.035, 0.22, x + x3, y + 1.02, z - 0.29, 0x282f36));
        }
        seg(Bd.L, x - 1.18, z, x + 1.18, z, y, y + 1, 0.4);
      }
    }
  }
  // overhead: cable trays and pipes along the deckhead, light fittings
  // (the deckhead lining's underside is 0.07 under the level's top)
  const yc = y + FH - SLAB - 0.07, yh = yc - 0.18, zm = (z0 + z1) / 2 - 0.4, zl = z1 - z0 - 2.2;
  for (const xs of [cx - 1.2, cx + 1.2]) {
    P.push(box(0.4, 0.06, zl, xs, yh, zm, 0x8d9396));
    for (let z = zm - zl / 2 + 0.3; z < zm + zl / 2; z += 1.8) P.push(box(0.4, 0.15, 0.04, xs, yh + 0.03 + 0.075, z, 0x5b6166));
  }
  P.push(cyl(0.07, 0.07, zl - 0.2, 8, cx, yc - 0.07, zm, 0x5b6166, Math.PI / 2));
  for (let z = z0 + 1.5; z < z1 - 1.8; z += 2.4) P.push(box(1.0, 0.06, 0.3, cx - 0.4, yc - 0.03, z, 0xf2efe0));
  seg(Bd.L, xa, zf - 0.4, xb, zf - 0.4, y, y + 1.0, 0.05);
}

// ---------------------------------------------------------------------------------------------------- flight deck, hangar, well deck

/** The flight deck's plan: its z span and the half-width to port and to starboard at each z. */
export function fdOutline(fd, S) {
  // half-width per side along z: the slab overhangs to port (angled deck) and starboard (island sponson)
  const pts = [];
  const z0 = fd.z0, z1 = fd.ski ? fd.ski.z0 : fd.z1;
  if (fd.edges) return { z0, z1, port: (z) => curveAt(fd.edges, z, 1, false), stbd: (z) => curveAt(fd.edges, z, 2, false) };
  const ang = fd.angle || 0;
  const port = (z) => {
    let w = fd.port;
    if (fd.bow === 'amphib') return w - Math.max(0, z - 97) * 0.96;
    if (fd.taper) return carrierDeckHalf(z, true);
    if (ang) { const az0 = fd.angleZ0, az1 = fd.angleZ1; if (z > az1) w = Math.max(S.deckW(Math.min(1, (z + S.L / 2) / S.L)) + 1, fd.port - (z - az1) * 0.32); }
    if (z < z0 + 12) w *= 0.92 + 0.08 * (z - z0) / 12;
    if (fd.bow === 'square' && z > z1 - 30) w = Math.min(w, fd.port * 0.6 + (z1 - z) * 0.4);
    if (fd.bow === 'round' && z > z1 - 40) w = Math.min(w, fd.port * Math.sqrt(Math.max(0.05, 1 - ((z - (z1 - 40)) / 44) ** 2)));
    return Math.max(4, w);
  };
  const stbd = (z) => {
    let w = fd.stbd;
    if (fd.bow === 'amphib') return w - Math.max(0, z - 97) * 1.04;
    if (fd.taper) return carrierDeckHalf(z, false);
    if (z < z0 + 12) w *= 0.92 + 0.08 * (z - z0) / 12;
    if (fd.bow === 'square' && z > z1 - 30) w = Math.min(w, fd.stbd * 0.5 + (z1 - z) * 0.5);
    if (fd.bow === 'round' && z > z1 - 40) w = Math.min(w, fd.stbd * Math.sqrt(Math.max(0.05, 1 - ((z - (z1 - 40)) / 44) ** 2)));
    return Math.max(4, w);
  };
  void pts;
  return { z0, z1, port, stbd };
}

function buildFlightDeck(Bd, fd, col, S) {
  const L = Bd.L, O = fdOutline(fd, S), y = fd.y, th = 0.6;
  const n = Math.max(8, Math.round((O.z1 - O.z0) / (fd.taper || fd.edges ? 2 : 6)));
  const pos = [], cols = [], kD = new THREE.Color(col.flight), kS = new THREE.Color(col.hull), fu = new Skin();
  const push = (a, b, c, k) => { pos.push(...a, ...c, ...b); for (let i = 0; i < 3; i++) cols.push(k.r, k.g, k.b); };
  for (let i = 0; i < n; i++) {
    const za = O.z0 + (O.z1 - O.z0) * i / n, zb = O.z0 + (O.z1 - O.z0) * (i + 1) / n;
    const pa = O.port(za), pb = O.port(zb), sa = -O.stbd(za), sb = -O.stbd(zb);
    // top
    push([sa, y, za], [pb, y, zb], [sb, y, zb], kD); push([sa, y, za], [pa, y, za], [pb, y, zb], kD);
    // edges (port, starboard) and the underside
    push([pa, y, za], [pa, y - th, za], [pb, y - th, zb], kS); push([pa, y, za], [pb, y - th, zb], [pb, y, zb], kS);
    push([sa, y, za], [sb, y - th, zb], [sa, y - th, za], kS); push([sa, y, za], [sb, y, zb], [sb, y - th, zb], kS);
    // underside: flat over the hull; outboard of it a faired sponson, sloping in and down from the deck edge to the
    // hull side (no thin slab hanging in the air)
    const ta = Math.min(1, Math.max(0, (za + S.L / 2) / S.L)), tb = Math.min(1, Math.max(0, (zb + S.L / 2) / S.L));
    const ha = S.deckW(ta), hb = S.deckW(tb), yk = y - 2.4;
    const ia = Math.min(ha, Math.abs(sa), pa), ib = Math.min(hb, Math.abs(sb), pb);
    fu.quad([-ia, y - th, za], [ia, y - th, za], [ib, y - th, zb], [-ib, y - th, zb], col.hull, [0, -1, 0]);
    for (const sd of [1, -1]) {
      const ea = sd > 0 ? pa : -sa, eb = sd > 0 ? pb : -sb;
      if (ea - ia < 0.05 && eb - ib < 0.05) continue;
      const ka = ea - (ea - ia) * 0.3, kb = eb - (eb - ib) * 0.3;
      const wa2 = Math.min(ka, sectionWidth(S, ta, yk)), wb2 = Math.min(kb, sectionWidth(S, tb, yk));
      fu.quad([sd * ea, y - th, za], [sd * eb, y - th, zb], [sd * kb, yk, zb], [sd * ka, yk, za], col.hull, [sd, -1.2, 0]);
      fu.quad([sd * ka, yk, za], [sd * kb, yk, zb], [sd * wb2, yk, zb], [sd * wa2, yk, za], col.hull, [0, -1, 0]);
      // the hull side between the fairing and the deck is inside it now; close the strip from the deck to the hull
      fu.quad([sd * ia, y - th, za], [sd * ib, y - th, zb], [sd * ib, yk, zb], [sd * ia, yk, za], col.hull, [-sd, 0, 0]);
    }
    // walk strips and the deck-edge catwalk wall (low lip: soldiers cannot walk off)
    walk(L, sa + 0.4, pa - 0.4, za, zb, y, y, 0, 3);
    seg(L, pa - 0.3, za, pb - 0.3, zb, y - 0.2, y + 1.0, 0.1); seg(L, sa + 0.3, za, sb + 0.3, zb, y - 0.2, y + 1.0, 0.1);
    // sponson bracing under the overhang down to the hull side
    const hw = S.deckW(Math.min(1, Math.max(0, (za + S.L / 2) / S.L)));
    for (const [xe, s] of [[pa, 1], [sa, -1]]) {
      if (Math.abs(xe) - hw > 2.5 && i % 2 === 0) beam(Bd.ext, [s * (sectionWidth(S, Math.min(1, Math.max(0, (za + S.L / 2) / S.L)), y - 6.5) - 0.25), y - 6.5, za], [s * (Math.abs(xe) - (Math.abs(xe) - hw) * 0.3) - s * 0.4, y - 2.45, za], 0.35, col.trim);
    }
  }
  // stern and bow edges
  const pz = O.z0, bz = O.z1;
  push([-O.stbd(pz), y, pz], [-O.stbd(pz), y - th, pz], [O.port(pz), y - th, pz], kS); push([-O.stbd(pz), y, pz], [O.port(pz), y - th, pz], [O.port(pz), y, pz], kS);
  if (!fd.ski) { push([-O.stbd(bz), y, bz], [O.port(bz), y - th, bz], [-O.stbd(bz), y - th, bz], kS); push([-O.stbd(bz), y, bz], [O.port(bz), y, bz], [O.port(bz), y - th, bz], kS); }
  seg(L, -O.stbd(pz) + 0.3, pz + 0.3, O.port(pz) - 0.3, pz + 0.3, y - 0.2, y + 1.0, 0.1);
  if (!fd.ski) seg(L, -O.stbd(bz) + 0.3, bz - 0.3, O.port(bz) - 0.3, bz - 0.3, y - 0.2, y + 1.0, 0.1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.computeVertexNormals(); g.userData.noInflate = true;
  Bd.ext.push(g, fu.geometry());
  // ski-jump: a curved ramp over the bow
  if (fd.ski) {
    const sk = fd.ski, m = fd.taper ? 32 : 10, spos = [], scol = [];
    const yAt = (z) => y + skiY(sk, (z - sk.z0) / (sk.z1 - sk.z0));
    const wAt = (z) => fd.taper
      ? skiZ((z - sk.z0) / (sk.z1 - sk.z0))
      : Math.max(S.deckW(Math.min(1, (z + S.L / 2) / S.L)) + 1.2, Math.min(O.port(sk.z0), O.stbd(sk.z0)) * (1 - 0.6 * ((z - sk.z0) / (sk.z1 - sk.z0)) ** 1.2));
    const sp = (a, b, c, k) => { spos.push(...a, ...c, ...b); for (let i = 0; i < 3; i++) scol.push(k.r, k.g, k.b); };
    for (let i = 0; i < m; i++) {
      const za = sk.z0 + (sk.z1 - sk.z0) * i / m, zb = sk.z0 + (sk.z1 - sk.z0) * (i + 1) / m;
      const ya = yAt(za), yb = yAt(zb), wa = wAt(za), wb = wAt(zb);
      sp([-wa, ya, za], [wb, yb, zb], [-wb, yb, zb], kD); sp([-wa, ya, za], [wa, ya, za], [wb, yb, zb], kD);
      for (const s of [1, -1]) {
        const A = [s * wa, ya, za], Bp = [s * wb, yb, zb], C = [s * wb, (fd.taper ? yb : y) - th, zb], Dp = [s * wa, (fd.taper ? ya : y) - th, za];
        if (s > 0) { sp(A, Dp, C, kS); sp(A, C, Bp, kS); } else { sp(A, C, Dp, kS); sp(A, Bp, C, kS); }
      }
      if (fd.taper) {
        // the run-up lines: yellow along both edges, a broken white one down the middle
        for (const side of [-1, 0, 1]) {
          if (!side && i % 2) continue;
          const xa = side * (wa - 9), xb = side * (wb - 9), k = new THREE.Color(side ? PADLINE : DECKLINE);
          const a = [xa - 0.15, ya + 0.025, za], b = [xa + 0.15, ya + 0.025, za], c = [xb + 0.15, yb + 0.025, zb], d = [xb - 0.15, yb + 0.025, zb];
          sp(a, b, c, k); sp(a, c, d, k);
        }
      }
      walk(L, -wa + 0.4, wa - 0.4, za, zb, ya, yb, 0, 3);
      seg(L, wa - 0.3, za, wb - 0.3, zb, ya - 0.2, yb + 1.0, 0.1); seg(L, -wa + 0.3, za, -wb + 0.3, zb, ya - 0.2, yb + 1.0, 0.1);
    }
    const wz = wAt(sk.z1), yz = yAt(sk.z1);
    const yLip = (fd.taper ? yz : y) - th;
    sp([-wz, yz, sk.z1], [wz, yLip, sk.z1], [-wz, yLip, sk.z1], kS); sp([-wz, yz, sk.z1], [wz, yz, sk.z1], [wz, yLip, sk.z1], kS);
    seg(L, -wz, sk.z1 - 0.3, wz, sk.z1 - 0.3, yz - 0.2, yz + 1.0, 0.1);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3)); sg.setAttribute('color', new THREE.Float32BufferAttribute(scol, 3));
    sg.computeVertexNormals(); sg.userData.noInflate = true; Bd.ext.push(sg);
    L.decks.push({ kind: 'ski', z0: sk.z0, z1: sk.z1, hw: wAt(sk.z1), y0: y, y1: y + sk.h });
  }
  if (!Bd.def.lines && !fd.aftOnly) flightMarks(Bd, fd, O, y);
  // the main dynamic deck for aircraft (one big rectangle; the ski-jump has its own)
  // (in slices along the deck that follow its outline: the deck narrows forward of the angled deck and at the bow,
  // and one rectangle there stood aircraft on nothing, out over the water)
  {
    const za = O.z0 + 2, zb = O.z1 - 2, n = Math.ceil((zb - za) / (fd.taper || fd.edges ? 4 : 10));
    for (let i = 0; i < n; i++) {
      const z0 = za + (zb - za) * i / n, z1 = za + (zb - za) * (i + 1) / n;
      let p = 1e9, sb = 1e9;
      for (let k = 0; k <= 4; k++) { const z = z0 + (z1 - z0) * k / 4; p = Math.min(p, O.port(z)); sb = Math.min(sb, O.stbd(z)); }
      L.decks.push({ kind: 'flight', z0, z1, x0: -sb + 0.6, x1: p - 0.6, y });
      L.colliders.push({ x: (p - sb) / 2, y: y - th / 2, z: (z0 + z1) / 2, hx: (p + sb) / 2, hy: th / 2, hz: (z1 - z0) / 2 });
    }
  }
  // deck nodes on the flight deck
  for (let z = O.z0 + 10; z < O.z1 - 6; z += 18) for (const x of [-O.stbd(z) * 0.45, 0, O.port(z) * 0.45]) L.deckNodes.push(node(L, x, y, z));
  L.fd = { y, O };
}

function buildHangar(Bd, hg, col, S) {
  const L = Bd.L, y = hg.y0, top = y + hg.h, x0 = -hg.w / 2, x1 = hg.w / 2;
  // floor (the hangar deck), side and end walls, overhead lights, the hangar bays' fire curtains
  Bd.int.push(box(hg.w, SLAB, hg.z1 - hg.z0, 0, y - SLAB / 2, (hg.z0 + hg.z1) / 2, 0x55595a));
  walk(L, x0, x1, hg.z0, hg.z1, y);
  for (const s of [-1, 1]) wall(Bd, L, s * hg.w / 2, hg.z0, s * hg.w / 2, hg.z1, y, hg.h, Bd.brows.filter((b) => b.side === s).map((b) => ({ u: b.z - hg.z0, w: 1.6, y0: 0, y1: 2.2, door: true, room: L.rooms.length })), INT_WALL2);
  wall(Bd, L, x0, hg.z0, x1, hg.z0, y, hg.h, [], INT_WALL2); wall(Bd, L, x0, hg.z1, x1, hg.z1, y, hg.h, [], INT_WALL2);
  Bd.int.push(box(hg.w, 0.1, hg.z1 - hg.z0, 0, top - 0.05, (hg.z0 + hg.z1) / 2, 0xbfc3c0));
  for (let z = hg.z0 + 8; z < hg.z1 - 4; z += 10) Bd.int.push(box(hg.w * 0.7, 0.06, 0.3, 0, top - 0.14, z, 0xf2efe0));
  for (let z = hg.z0 + 20; z < hg.z1 - 10; z += 40) Bd.int.push(box(hg.w, 0.5, 0.2, 0, top - 0.35, z, YELLOW));
  // ladder trunks from the flight deck down into the hangar (stbd side, inside the hull)
  const nodes = [];
  for (const zt of [hg.z0 + 14, (hg.z0 + hg.z1) / 2, hg.z1 - 14]) {
    const sx = -hg.w / 2 + 1.6;
    const [a, b] = stair(Bd, sx, 1.1, zt - 4, zt + 3.2, y, top + 1.0 + 0.6 + 0.0 > 0 ? Bd.def.flightDeck.y : top);
    L.holes.push({ x0: sx - 0.8, x1: sx + 0.8, z0: zt - 4.2, z1: zt + 3.6, node: b, fd: true });
    // a hatch coaming on the flight deck around the opening
    const fy = Bd.def.flightDeck.y;
    for (const s of [-1, 1]) Bd.ext.push(box(0.08, 1.0, 7.6, sx + s * 0.85, fy + 0.5, zt - 0.4, 0x9aa1a6));
    Bd.ext.push(box(1.78, 1.0, 0.08, sx, fy + 0.5, zt - 4.2, 0x9aa1a6));
    seg(L, sx - 0.85, zt - 4.2, sx - 0.85, zt + 3.4, fy - 0.2, fy + 1.0); seg(L, sx + 0.85, zt - 4.2, sx + 0.85, zt + 3.4, fy - 0.2, fy + 1.0); seg(L, sx - 0.85, zt - 4.2, sx + 0.85, zt - 4.2, fy - 0.2, fy + 1.0);
    nodes.push(a, b);
    L.deckNodes.push(b);
  }
  // hangar nodes
  const hn = [];
  for (let z = hg.z0 + 6; z < hg.z1 - 4; z += 12) hn.push(node(L, 0, y, z));
  for (let i = 0; i < hn.length - 1; i++) link(L, hn[i], hn[i + 1]);
  for (let k = 0; k < nodes.length; k += 2) { let best = hn[0], bd = 1e9; for (const h of hn) { const d = Math.abs(L.nodes[h].z - L.nodes[nodes[k]].z); if (d < bd) { bd = d; best = h; } } link(L, nodes[k], best); }
  const ri = L.rooms.length;
  L.rooms.push({ id: ri, kind: 'hangar', level: 0, y, h: hg.h, x0, x1, z0: hg.z0, z1: hg.z1, section: 0, side: 0, interior: true, node: hn[Math.floor(hn.length / 2)] });
  // (the flight deck's holes are cut by leaving walk strips: the slab mesh stays whole; the hatch coaming fences it)
  L.colliders.push({ x: 0, y: y - SLAB / 2, z: (hg.z0 + hg.z1) / 2, hx: hg.w / 2, hy: SLAB / 2, hz: (hg.z1 - hg.z0) / 2 });
  // aircraft maintenance spot for Mech, Air.
  L.stations.push({ kind: 'hangar', x: 4, y, z: (hg.z0 + hg.z1) / 2, yaw: 0, room: ri });
  L.stations.push({ kind: 'hangar', x: -4, y, z: hg.z0 + 20, yaw: Math.PI, room: ri });
  // tool cabinets, a tractor, fuel line
  for (let z = hg.z0 + 6; z < hg.z1 - 6; z += 14) {
    if (!Bd.brows.some((brow) => brow.side > 0 && Math.abs(brow.z - z) < 2)) Bd.int.push(box(0.6, 1.8, 1.4, hg.w / 2 - 0.5, y + 0.9, z, 0x8a3a2a));
  }
  Bd.int.push(box(2.0, 1.1, 3.0, 6, y + 0.55, hg.z0 + 30, YELLOW), box(1.2, 0.6, 1.2, 6, y + 1.4, hg.z0 + 29, 0x2a2c2e));
}

function buildWellDeck(Bd, wd, col, S, fd) {
  const L = Bd.L, x0 = -wd.w / 2, x1 = wd.w / 2, y = wd.y;
  // the dock in the stern: flooded at sea (landing craft float in and out), pumped dry alongside with the ship
  // deballasted (ships.js), when the stern gate comes down onto the quay as a ramp and vehicles drive in and out.
  // (its walls, deckhead and floor are part of the outside: they are what is seen through the open gate)
  const roof = wellRoof(Bd.def), zm = (wd.z0 + wd.z1) / 2, len = wd.z1 - wd.z0;
  const P = Bd.ext, G = gateOpening(Bd.def);
  for (const s of [-1, 1]) {
    P.push(box(WT, roof - y, len, s * wd.w / 2, (y + roof) / 2, zm, 0x6f7478));
    // wing-wall walkway (catwalk) 2 m above the floor, with its rail; frames along the walls
    P.push(box(1.4, 0.15, len - 2, s * (wd.w / 2 - 0.7), y + 3.8, zm + 1, 0x5a5f62));
    P.push(box(0.05, 0.05, len - 2, s * (wd.w / 2 - 1.38), y + 4.85, zm + 1, 0xc9c2b0));
    for (let z = wd.z0 + 3; z < wd.z1 - 1; z += 4) {
      P.push(box(0.04, 1.0, 0.04, s * (wd.w / 2 - 1.38), y + 4.35, z, 0x9aa1a6));
      P.push(box(0.22, roof - y - 0.2, 0.3, s * (wd.w / 2 - 0.12), (y + roof) / 2, z, 0x62676b));
    }
    walk(L, s > 0 ? wd.w / 2 - 1.4 : -wd.w / 2, s > 0 ? wd.w / 2 : -wd.w / 2 + 1.4, wd.z0 + 1, wd.z1 - 1, y + 3.88);
    L.colliders.push({ x: s * wd.w / 2, y: (y + roof) / 2, z: zm, hx: 0.2, hy: (roof - y) / 2, hz: len / 2 });
  }
  // deckhead with its lights, the forward end bulkhead, the floor (non-skid, the vehicle lane markings)
  P.push(box(wd.w, 0.1, len, 0, roof - 0.05, zm, 0x9a9f9c));
  for (let z = wd.z0 + 4; z < wd.z1; z += 8) for (const lx of [-3, 3]) P.push(box(1.2, 0.06, 0.25, lx, roof - 0.12, z, 0xf1ecd6));
  P.push(box(wd.w, roof - y, 0.2, 0, (y + roof) / 2, wd.z1 + 0.1, 0x6a6f73));
  L.colliders.push({ x: 0, y: (y + roof) / 2, z: wd.z1 + 0.1, hx: wd.w / 2, hy: (roof - y) / 2, hz: 0.2 });
  P.push(box(wd.w, 0.3, len, 0, y - 0.15, zm, 0x4a4f52));
  for (const lx of [-3.2, 3.2]) P.push(box(0.14, 0.02, len - 2, lx, y + 0.01, zm, 0xd8b23a));
  L.well = { x0, x1, z0: wd.z0, z1: wd.z1, y };
  L.hole = true;
  // the stern gate: one leaf hinged at the dock floor, up in the transom opening at sea, down onto the quay alongside
  const gl = G.y1 - G.y0, gw = G.gw * 2 + 0.4, gp = [box(gw, gl, 0.4, 0, gl / 2, -0.2, col.hull)];
  for (let k = 1.2; k < gl - 0.4; k += 1.6) gp.push(box(gw - 0.6, 0.18, 0.2, 0, k, 0.1, 0x5c6165));
  for (const lx of [-3.2, 3.2]) gp.push(box(0.14, gl - 0.6, 0.02, lx, gl / 2, 0.21, 0xd8b23a));
  for (let k = 0.6; k < gl; k += 0.5) gp.push(box(gw - 0.8, 0.04, 0.03, 0, k, 0.215, 0x55595c));
  for (const sx of [-1, 1]) gp.push(box(0.6, 0.6, 0.8, sx * (gw / 2 - 0.5), 0.3, -0.1, 0x3a3d40));
  L.gate = { y: G.y0, z: wd.z0, len: gl, w: gw, geo: gp };
}

// ---------------------------------------------------------------------------------------------------- masts, radars, funnels

function buildMast(Bd, m, col) {
  const P = Bd.ext, y0 = m.base, h = m.h, x = m.x, z = m.z;
  if (m.type === 'lattice' || m.type === 'tripod') {
    const s = 1.0;
    if (m.type === 'tripod') {
      for (const [a, b] of [[1, 1], [-1, 1], [0, -1]]) beam(P, [x + a * 2.2, y0, z + b * 1.8], [x, y0 + h, z], 0.35, col.trim);
    } else {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(P, [x + sx * s * 1.6, y0, z + sz * s * 1.6], [x + sx * s * 0.4, y0 + h, z + sz * s * 0.4], 0.18, col.trim);
      for (let k = 1; k < 5; k++) { const yy = y0 + h * k / 5, r = s * (1.6 - 1.2 * k / 5); P.push(box(r * 2, 0.1, r * 2, x, yy, z, col.trim)); }
      P.push(box(1.2, 0.12, 1.2, x, y0 + h + 0.06, z, col.trim));
    }
    P.push(box(3.4, 0.12, 1.4, x, y0 + h * 0.72, z, DARK));
    // the topmast on the cap; the yard across the fore legs (tripod: through the legs' meeting)
    const ry = m.type === 'tripod' ? 0 : s * (1.6 - 1.2 * 0.9);
    P.push(cyl(0.08, 0.08, 6, 6, x, y0 + h + (m.type === 'tripod' ? 3 : 3.12), z, STEEL), box(4.0, 0.08, 0.08, x, y0 + h * (m.type === 'tripod' ? 0.97 : 0.9), z + ry, STEEL));
  } else if (m.type === 'pyramid' || m.type === 'stealth') {
    P.push(cyl(0.6, 2.8, h, 4, x, y0 + h / 2, z, col.super, 0, Math.PI / 4));
    P.push(cyl(0.08, 0.08, 6, 6, x, y0 + h + 3, z, STEEL));
  } else if (m.type === 'aem') {
    // enclosed advanced mast: an octagonal tapering tower
    P.push(cyl(2.2, 3.4, h, 8, x, y0 + h / 2, z, col.super));
    P.push(cyl(0.08, 0.08, 4, 6, x, y0 + h + 2, z, STEEL));
  } else {
    P.push(cyl(0.3, 0.45, h, 8, x, y0 + h / 2, z, col.trim), cyl(0.06, 0.06, 4, 6, x, y0 + h + 2, z, STEEL));
  }
}

function buildRadar(Bd, r, col) {
  const P = Bd.ext, s = r.size;
  if (r.type === 'spy' || r.type === 'faces') {
    // fixed array faces on the superstructure's skin (sloped with it): one on the end facing the radar, one each side
    const bl = Bd.blocks || [];
    let bo = null, bd = 1e9;
    for (let k = 0; k < bl.length; k++) { const B = (Bd.def.blocks || [])[k], d = Math.abs((B.z0 + B.z1) / 2 - r.z); if (d < bd && bl[k].skin) { bd = d; bo = bl[k]; } }
    if (!bo) return;
    const lv = bo.skin.find((l) => r.y >= l.y && r.y < l.yt) || bo.skin[bo.skin.length - 1];
    const t = Math.min(1, Math.max(0, (r.y - lv.y) / (lv.yt - lv.y))), at = (o) => o[0] + (o[1] - o[0]) * t, sl = (o) => Math.atan((o[0] - o[1]) / (lv.yt - lv.y));
    const c = r.type === 'spy' ? 0x6b7680 : 0x5e6870, bx = (lv.x0 + lv.x1) / 2, hz = Math.min(s * 1.6, (lv.z1 - lv.z0) - lv.cf - lv.ca - 0.6);
    const hx = Math.min(s * 1.6, (lv.x1 - lv.x0) - 2 * lv.cf - 0.6);
    const yy = Math.min(r.y, lv.yt - s * 0.8);
    if (Math.abs(r.z - lv.z1) < Math.abs(r.z - lv.z0)) P.push(box(hx, s * 1.5, 0.12, bx, yy, lv.z1 + at(lv.o.f) + 0.08, c, -sl(lv.o.f), 0, 0));
    else P.push(box(hx, s * 1.5, 0.12, bx, yy, lv.z0 - at(lv.o.a) - 0.08, c, sl(lv.o.a), 0, 0));
    const zc = Math.min(lv.z1 - lv.cf - hz / 2 - 0.3, Math.max(lv.z0 + lv.ca + hz / 2 + 0.3, r.z));
    P.push(box(0.12, s * 1.5, hz, lv.x1 + at(lv.o.p) + 0.08, yy, zc, c, 0, 0, sl(lv.o.p)));
    P.push(box(0.12, s * 1.5, hz, lv.x0 - at(lv.o.s) - 0.08, yy, zc, c, 0, 0, -sl(lv.o.s)));
  } else if (r.type === 'rot') {
    // on a mast nearby: a railed platform out from the mast (or its cap, above its top) carries the antenna;
    // otherwise a squat housing down to the deck under it
    const m = (Bd.masts || []).find((q) => Math.hypot(q.x - r.x, q.z - r.z) < 6.5);
    let rx = r.x, rz = r.z, ry = r.y;
    if (m) {
      const top = m.base + m.h;
      if (ry > top - 0.6) { rx = m.x; rz = m.z; ry = top + 1.25; P.push(box(2.2, 0.14, 2.2, rx, top + 0.07, rz, DARK)); }
      else {
        const dz = rz - m.z, len = Math.abs(dz) + 1.6, zc = m.z + dz / 2 + Math.sign(dz || 1) * 0.3, py = ry - 1.0;
        rx = m.x;
        P.push(box(2.6, 0.14, len, rx, py - 0.07, zc, DARK));
        for (const sd of [-1, 1]) {
          beam(P, [rx + sd * 1.3, py + 0.9, zc - len / 2], [rx + sd * 1.3, py + 0.9, zc + len / 2], 0.045, 0x9aa1a6);
          for (const e of [-1, 1]) P.push(box(0.05, 0.9, 0.05, rx + sd * 1.3, py + 0.45, zc + e * (len / 2 - 0.03), 0x9aa1a6));
        }
        beam(P, [rx, py - 1.6, m.z], [rx, py - 0.14, rz], 0.14, DARK);
      }
    } else pedestalTo(Bd, rx, rz, ry - 1.0);
    P.push(cyl(0.3, 0.4, 1.0, 8, rx, ry - 0.5, rz, DARK), box(s * 2.2, s * 0.7, 0.35, rx, ry + s * 0.35, rz, 0x5b6268));
    P.push(box(s * 2.2, 0.12, 0.12, rx, ry + 0.06, rz - 0.42, DARK), box(0.12, 0.12, 0.6, rx, ry + 0.06, rz - 0.2, DARK));
  } else if (r.type === 'cyl') {
    // the big cylindrical antenna housing crowning a Torsa island: an octagonal stalk off the roof, the drum with its
    // dark window band, a shallow conical cap, the stub mast on top
    const y0 = r.y, st = 2.2, h = s * 1.25, yc = y0 + st;
    P.push(cyl(s * 0.55, s * 0.7, st + 0.05, 8, r.x, y0 + st / 2, r.z, col.super, 0, Math.PI / 8));
    P.push(cyl(s * 0.72, s * 0.58, 0.4, 16, r.x, yc + 0.2, r.z, col.super));
    P.push(cyl(s, s, h, 20, r.x, yc + 0.4 + h / 2, r.z, 0xa7aeb3));
    P.push(cyl(s + 0.03, s + 0.03, h * 0.28, 20, r.x, yc + 0.4 + h * 0.58, r.z, 0x3a4046));
    P.push(cyl(s * 0.3, s + 0.05, s * 0.35, 20, r.x, yc + 0.4 + h + s * 0.175, r.z, 0x9aa2a8));
    P.push(cyl(0.12, 0.16, 3.2, 6, r.x, yc + 0.4 + h + s * 0.35 + 1.6, r.z, STEEL));
  } else if (r.type === 'dome') {
    if (Bd.def.profile === 'sanantonio') {
      const y = deckYAt(Bd, r.z, r.x);
      P.push(cyl(s * 0.72, s * 0.92, 0.88, 16, r.x, y + 0.43, r.z, col.super), cyl(s, s * 0.9, 0.24, 16, r.x, y + 0.91, r.z, col.trim));
      r.y = y + 1.02;
    } else pedestalTo(Bd, r.x, r.z, r.y - 0.9);
    P.push(cyl(0.4, 0.5, 0.9, 8, r.x, r.y - 0.45, r.z, DARK));
    P.push(sphere(s, r.x, r.y, r.z, 0xe2e0d8, 1, 1, 1, 12, 8, Math.PI / 2));
  }
}

/** A column from the surface under (x, z) up to y, when there is a gap (a radar set above its deck). */
function pedestalTo(Bd, x, z, y) {
  const base = deckYAt(Bd, z, x);
  if (base < y - 0.04 && base > y - 12) Bd.ext.push(cyl(0.32, 0.42, y - base + 0.02, 8, x, (y + base) / 2, z, DARK));
}

function buildFunnel(Bd, f, col) {
  // a raked, tapering casing with cut corners; a black cap; the uptakes standing on it
  const P = Bd.ext, hw = f.w / 2, hd = f.d / 2, c = Math.min(hw, hd) * 0.42, tp = 0.84, sh = -f.d * 0.1;
  P.push(top_(octPts(f.x - hw, f.x + hw, f.z - hd, f.z + hd, c, c), f.base, f.h, col.super, tp, [0, sh]));
  const th = hw * tp, td = hd * tp, zc = f.z + sh, yt = f.base + f.h;
  P.push(top_(octPts(f.x - th + 0.12, f.x + th - 0.12, zc - td + 0.12, zc + td - 0.12, c * tp, c * tp), yt, 0.16, 0x1d1f20));
  for (const s2 of [-1, 1]) P.push(cyl(0.42, 0.45, 0.9, 12, f.x + s2 * th * 0.42, yt + 0.16 + 0.45, zc, 0x3b3d3e), cyl(0.36, 0.36, 0.06, 12, f.x + s2 * th * 0.42, yt + 1.08, zc, 0x111213));
  // a band near the top
  P.push(top_(octPts(f.x - hw * 0.9 - 0.04, f.x + hw * 0.9 + 0.04, f.z + sh * 0.9 - hd * 0.9 - 0.04, f.z + sh * 0.9 + hd * 0.9 + 0.04, c * 0.9, c * 0.9), yt - f.h * 0.14, 0.35, 0x2b2e30, 0.995, [0, sh * 0.03]));
}

// ---------------------------------------------------------------------------------------------------- mounts

function pedestal(Bd, m, col) {
  const P = Bd.ext, L = Bd.L, z = m.z, y0 = m.base, y = m.y;
  let x = m.x;
  const t = m.type;
  if ((Bd.def.lines || Bd.def.stations) && t === 'hmg') {
    const rTop = Bd.def.fit === 'rhib' ? 0.18 : 0.24;
    P.push(cyl(rTop, rTop * 1.6, 0.13, 12, x, y + 0.055, z, col.trim));
    if (y > y0) P.push(cyl(rTop, rTop * 1.4, y - y0 + 0.03, 10, x, (y + y0) / 2, z, col.trim));
    return;
  }
  if (Bd.def.lines === 'lcraft' && t === 'ciws') {
    P.push(cyl(0.43, 0.48, y - y0 + 0.06, 12, x, (y + y0) / 2, z, col.trim));
    return;
  }
  if (t === 'vls') {
    // cell hatches flush on the deck (2 cm proud), a fence round the module
    const n = m.cells, cols2 = Math.ceil(Math.sqrt(n * 2)), rows = Math.ceil(n / cols2), cw = 1.05;
    const w = cols2 * cw, d = rows * cw;
    P.push(box(w + 0.3, 0.06, d + 0.3, x, y0 + 0.03, z, 0x60676c));
    if (m.round) for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; P.push(cyl(0.45, 0.45, 0.06, 10, x + Math.cos(a) * 1.6 * Math.sqrt(n / 8), y0 + 0.09, z + Math.sin(a) * 1.6 * Math.sqrt(n / 8), 0x4c5257)); }
    else for (let i = 0; i < n; i++) P.push(box(cw * 0.86, 0.05, cw * 0.86, x - w / 2 + cw * ((i % cols2) + 0.5), y0 + 0.085, z - d / 2 + cw * (Math.floor(i / cols2) + 0.5), 0x4c5257));
    m.static = true;
    return;
  }
  if (t === 'ashm' || t === 'lacm') {
    if (Bd.def.lines === 'missileboat') {
      m.static = true;
      return;
    }
    // canister launchers on a stand, angled up 30°, facing abeam (land-attack cruise missiles: the bigger, paler
    // square boxes)
    if (m.deck > 0.5) P.push(box(2.4, m.deck, 3.0, x, y0 + m.deck / 2, z, col.super));
    missileCanisters(P, m, col, Bd.def.profile === 'pegasus');
    m.static = true;
    return;
  }
  // sponson (carriers, LHD): a platform out from the hull side under the flight deck, braced to the hull
  if (m.spon) {
    const s = Math.sign(m.x) || 1, hw = hullWidthAt(Bd.S, z, y - 2) - 0.3;
    // (out clear of the hull side: a mount inside the hull's lines moves out onto its sponson)
    if (Math.abs(m.x) < hw + 1.6) m.x = s * (hw + 1.6);
    x = m.x;
    const xa = s * hw, xb = x + s * 2.6, w = Math.abs(xb - xa);
    P.push(box(w, 0.5, 6.4, (xa + xb) / 2, y - 0.25, z, col.trim));
    beam(P, [s * (hullWidthAt(Bd.S, z, y - 5.5) - 0.3), y - 5.5, z], [x + s * 1.6, y - 0.5, z], 0.4, col.trim);
    for (const dz of [-3.1, 3.1]) { beam(P, [x + s * 2.5, y, z + dz], [x + s * 2.5, y + 1.0, z + dz], 0.05, 0x9aa1a6); }
    beam(P, [x + s * 2.5, y + 1.0, z - 3.1], [x + s * 2.5, y + 1.0, z + 3.1], 0.045, 0x9aa1a6);
    walk(L, Math.min(xa, xb), Math.max(xa, xb), z - 3.1, z + 3.1, y);
    seg(L, x + s * 2.5, z - 3.1, x + s * 2.5, z + 3.1, y - 0.1, y + 1.1, 0.06);
  } else if (m.deck > 0.5) {
    // raised platform (tub) for mounts above the deck
    P.push(cyl(1.9, 1.9, m.deck, 12, x, y0 + m.deck / 2, z, col.super));
    // its top is walkable
    walk(L, x - 1.6, x + 1.6, z - 1.6, z + 1.6, y);
  }
  const r = t === 'gun127' || t === 'gun130x2' || t === 'gun130' ? 2.4 : t === 'gun100' || t === 'gun76' ? 1.8 : 1.3;
  P.push(cyl(r, r + 0.15, 0.5, 16, x, y + 0.25, z, col.trim));
}

// ---------------------------------------------------------------------------------------------------- pads, boats, ladders, markings

function padMarks(P, x, y, z, r, color = PADLINE) {
  // painted flat on the deck (3 cm proud): the yellow circle, the white cross
  const sk = new Skin(), n = 28, yy = y + 0.03, w = 0.3, up = [0, 1, 0];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2, b = (i + 1) / n * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    sk.quad([x + ca * (r - w), yy, z + sa * (r - w)], [x + ca * r, yy, z + sa * r], [x + cb * r, yy, z + sb * r], [x + cb * (r - w), yy, z + sb * (r - w)],
      color, up);
  }
  sk.quad([x - 0.2, yy, z - 2], [x + 0.2, yy, z - 2], [x + 0.2, yy, z + 2], [x - 0.2, yy, z + 2], DECKLINE, up);
  sk.quad([x - 1.5, yy, z - 0.2], [x - 0.2, yy, z - 0.2], [x - 0.2, yy, z + 0.2], [x - 1.5, yy, z + 0.2], DECKLINE, up);
  sk.quad([x + 0.2, yy, z - 0.2], [x + 1.5, yy, z - 0.2], [x + 1.5, yy, z + 0.2], [x + 0.2, yy, z + 0.2], DECKLINE, up);
  P.push(sk.geometry());
}

/**
 * Flight deck paint: every line flat on the deck (3.5 cm proud) and clipped to the deck's outline and off the island:
 * the landing area (edge lines, the dashed centreline, the arresting wires across it), the bow and waist catapult
 * tracks with their blast deflector panels, the taxi lines, the elevators' outlines, the hull number on the bow.
 */
function flightMarks(Bd, fd, O, y) {
  const sk = new Skin(), up = [0, 1, 0], yM = y + 0.035, RED_M = 0xb3392e, DARK_M = 0x25282a;
  const isl = (Bd.def.blocks || []).filter((b) => b.base).map((b) => ({ x0: (b.x || 0) - b.w / 2 - 1, x1: (b.x || 0) + b.w / 2 + 1, z0: b.z0 - 1, z1: b.z1 + 1 }));
  const inDeck = (x, z) => z > O.z0 + 0.8 && z < O.z1 - 0.8 && x < O.port(z) - 0.9 && x > -O.stbd(z) + 0.9 && !isl.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
  /** A painted stripe from (x0, z0) to (x1, z1), w wide; dashed when dash > 0. Clipped to the deck in 1 m steps. */
  const stripe = (x0, z0, x1, z1, w, c, dash = 0, gap = 0, lift = 0) => {
    const yS = yM + lift;
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.05) return;
    const ux = (x1 - x0) / len, uz = (z1 - z0) / len, nx = -uz * w / 2, nz = ux * w / 2;
    const P = (t) => [x0 + ux * t, z0 + uz * t];
    const ok = (t) => { const p = P(t); return inDeck(p[0] + nx, p[1] + nz) && inDeck(p[0] - nx, p[1] - nz); };
    const emit = (ta, tb) => {
      if (tb - ta < 0.05) return;
      const a = P(ta), b = P(tb);
      sk.quad([a[0] - nx, yS, a[1] - nz], [a[0] + nx, yS, a[1] + nz], [b[0] + nx, yS, b[1] + nz], [b[0] - nx, yS, b[1] - nz], c, up);
    };
    const period = dash > 0 ? dash + gap : len;
    for (let s0 = 0; s0 < len; s0 += period) {
      const s1 = Math.min(len, s0 + (dash > 0 ? dash : len));
      let run = -1;
      for (let t = s0; t <= s1 + 1e-6; t = t < s1 && t + 1 > s1 ? s1 : t + 1) {
        if (ok(t)) { if (run < 0) run = t; } else if (run >= 0) { emit(run, t - 1 > run ? t - 1 : run); run = -1; }
        if (t >= s1) break;
      }
      if (run >= 0) emit(run, s1);
    }
  };
  const rect = (x0, z0, x1, z1, w, c) => { stripe(x0, z0, x1, z0, w, c); stripe(x1, z0, x1, z1, w, c); stripe(x1, z1, x0, z1, w, c); stripe(x0, z1, x0, z0, w, c); };
  // landing area along the angled deck (or the centreline on a straight deck)
  const a = fd.angle || 0, ta = Math.tan(a), lz0 = fd.angleZ0 ?? O.z0 + 4, lz1 = fd.angleZ1 ?? O.z1 - 30, lx0 = a ? (fd.angleX ?? 6) : 0;
  const LX = (z) => lx0 + (z - lz0) * ta, hw = fd.landW || 12;
  const ca = Math.cos(a);
  for (const s of [-1, 1]) {
    const xa = LX(lz0) + s * hw / ca, xb = LX(lz1) + s * hw / ca;
    if (fd.edges) stripe(xa, lz0, xb, lz1, 3.2, 0x22272b);
    stripe(xa, lz0, xb, lz1, fd.edges ? 0.85 : 0.45, DECKLINE, fd.edges ? 8 : 0, 5, 0.009);
  }
  stripe(LX(lz0), lz0 + 6, LX(lz1), lz1, 0.4, DECKLINE, 7, 5);
  // the "ladder" edge marks either side of the landing area every 9 m (the Nimitz photo's white blocks)
  if (fd.ladder) for (let z = lz0 + 10; z < lz1 - 4; z += 9) for (const sd of [-1, 1]) stripe(LX(z) + sd * (hw + 0.25) / ca, z, LX(z) + sd * (hw + 2.6) / ca, z, 0.9, DECKLINE);
  // arresting wires: four cables across the landing area, aft
  for (let k = 0; k < 4; k++) { const z = lz0 + 42 + k * 12; stripe(LX(z) - hw * 0.95, z + hw * 0.95 * ta, LX(z) + hw * 0.95, z - hw * 0.95 * ta, 0.09, DARK_M, 0, 0, 0.014); }
  // the touchdown aim point and the red stern ramp edge
  stripe(LX(lz0 + 70) - 2.5, lz0 + 70, LX(lz0 + 70) + 2.5, lz0 + 70, 1.6, DECKLINE, 0, 0, 0.008);
  stripe(-O.stbd(O.z0 + 1.5) + 1, O.z0 + 1.5, O.port(O.z0 + 1.5) - 1, O.z0 + 1.5, 0.8, RED_M, 2, 2);
  // catapult tracks (a dark slot), the shuttle's start box, the jet-blast deflector panel behind it (flush, lowered)
  for (const c of fd.cats || []) {
    const ang = c[3] || 0, t = Math.tan(ang), x0 = c[0], x1 = c[0] + (c[2] - c[1]) * t;
    stripe(x0, c[1] - 1, x1, c[2], 2.4, 0x3a3e40);
    stripe(x0, c[1], x1, c[2], 0.35, DARK_M, 0, 0, 0.012);
    rect(x0 - 3.2, c[1] - 9, x0 + 3.2, c[1] - 3, 0.25, PADLINE);
    stripe(x0 - 2.9, c[1] - 6, x0 + 2.9, c[1] - 6, 5.6, 0x55595c);
  }
  // takeoff positions on a ski-jump deck: three lines converging on the ramp
  for (const tp of fd.takeoff || []) stripe(tp[0], tp[1], tp[2] ?? 0, O.z1 - 1, 0.35, PADLINE, 0, 0, 0.005);
  // the deck-edge elevators: outlined in yellow with a black edge
  for (const e of fd.elevators || []) {
    const xo = e.side > 0 ? O.port((e.z0 + e.z1) / 2) : -O.stbd((e.z0 + e.z1) / 2), xi = xo - e.side * e.d;
    rect(Math.min(xi, xo) + 0.3, e.z0, Math.max(xi, xo) - 0.3, e.z1, 0.3, PADLINE);
    stripe(xi, e.z0 + 0.6, xi, e.z1 - 0.6, 0.6, DARK_M, 1.2, 1.2, 0.012);
  }
  // yellow taxi lines: bow to the landing area's end, round the island
  for (const tl of fd.taxi || []) for (let i = 0; i < tl.length - 1; i++) stripe(tl[i][0], tl[i][1], tl[i + 1][0], tl[i + 1][1], 0.3, PADLINE, 0, 0, 0.005);
  // the deck traffic plan's lines (deck-net.js): streets, connectors, the taxi line, the loop into the preps box, the
  // box itself and the parking marks (a short lead-in line and a cross at each spot)
  const net = deckNet(Bd.def);
  if (net) {
    for (const tl of net.lines) for (let i = 0; i < tl.length - 1; i++) stripe(tl[i][0], tl[i][1], tl[i + 1][0], tl[i + 1][1], 0.3, PADLINE, 0, 0, 0.005);
    const [px, pz] = net.prep, ta = Math.tan(fd.angle);
    for (const [a0, b0, a1, b1] of [[-5, -6, 5, -6], [5, -6, 5, 8], [5, 8, -5, 8], [-5, 8, -5, -6]]) stripe(px + a0 + b0 * ta, pz + b0, px + a1 + b1 * ta, pz + b1, 0.35, PADLINE, 0, 0, 0.006);
    for (const sp of Bd.def.spots || []) {
      const fx = Math.sin(sp.yaw), fz = Math.cos(sp.yaw);
      stripe(sp.x, sp.z, sp.x + fx * 9, sp.z + fz * 9, 0.3, PADLINE, 0, 0, 0.005);
      stripe(sp.x - fz * 1.5, sp.z + fx * 1.5, sp.x + fz * 1.5, sp.z - fx * 1.5, 0.3, PADLINE, 0, 0, 0.005);
    }
  }
  // the hull number painted large on the bow end of the deck (read from aft), and on the stern end
  if (fd.deckNo) {
    const txt = String(Bd.def.hullNo), h = 9, w = 5, gapC = 2.5, zc = O.z1 - (fd.ski ? 4 : 16);
    for (let ci = 0; ci < txt.length; ci++) {
      const xc = fd.deckNoX ?? 0, x = xc + ((txt.length - 1) / 2 - ci) * (w + gapC);
      for (const sg of SEG7[txt[ci]] || '') {
        const pts = { a: [[w / 2, h / 2], [-w / 2, h / 2]], g: [[w / 2, 0], [-w / 2, 0]], d: [[w / 2, -h / 2], [-w / 2, -h / 2]], b: [[-w / 2, h / 2], [-w / 2, 0]], c: [[-w / 2, 0], [-w / 2, -h / 2]], e: [[w / 2, 0], [w / 2, -h / 2]], f: [[w / 2, h / 2], [w / 2, 0]] }[sg];
        stripe(x + pts[0][0], zc + pts[0][1], x + pts[1][0], zc + pts[1][1], 0.9, DECKLINE);
      }
    }
  }
  if (sk.pos.length) Bd.ext.push(sk.geometry());
}

function buildBoats(Bd, def, col, S) {
  const L = Bd.L, P = Bd.ext, n = def.boats || 0;
  if (!n) return;
  // davits along both sides, amidships (on the hangar-deck sponsons under the flight deck for carriers)
  const fullFD = def.flightDeck && !def.flightDeck.aftOnly;
  const per = Math.ceil(n / 2);
  for (let k = 0; k < n; k++) {
    const side = k % 2 === 0 ? 1 : -1, i = Math.floor(k / 2);
    const z = def.profile === 'freedom' ? [-23, -1][i] : (per === 1 ? 0 : -def.L * 0.12 + i * Math.min(14, def.L * 0.24 / Math.max(1, per - 1))) + (fullFD ? -30 : 0);
    const w = fullFD ? (side > 0 ? def.flightDeck.port : def.flightDeck.stbd) - 2.5 : edgeAt(Bd.E, z) + 1.6;
    const yDeck = fullFD ? def.flightDeck.y - 4.5 : edgeY(Bd.E, z);
    const x = side * w, y = yDeck + 2.0;
    // the boat (enclosed lifeboat: orange hull, white canopy) in its davit arms
    // (the boat itself is drawn on its own, davitBoatGeo: it leaves the davits when it is launched)
    for (const dz of [-3.0, 3.0]) {
      beam(P, [side * (w - 1.8), yDeck, z + dz], [side * (w + 0.1), y + 2.5, z + dz], 0.22, col.trim);
      // the arm head (a sheave block over the boat) and the fall down to her hook
      P.push(box(0.5, 0.26, 0.26, side * (w + 0.05), y + 2.5, z + dz, STEEL));
      beam(P, [x, y + 2.37, z + dz], [x, y + 1.62, z + dz], 0.04, 0x2a2c2e);
    }
    if (!fullFD) P.push(box(0.6, 0.6, 7.0, side * (w - 1.9), yDeck + 0.3, z, col.trim));
    else P.push(box(3.6, 0.3, 9, side * (w - 0.5), yDeck - 0.15, z, col.trim), box(0.6, 4.6, 0.6, side * (w - 1.8), yDeck + 2.0, z, col.trim));
    // boarding station on deck beside it
    const st = { x: side * (w - 2.6), y: yDeck, z, side, boat: { x, y, z } };
    L.boats.push(st);
    if (fullFD) {
      // gallery under the flight deck: a walkway out to the boat station from the hangar side
      walk(L, Math.min(side * (w - 2.3), side * def.hangar.w / 2), Math.max(side * (w - 2.3), side * def.hangar.w / 2), z - 2, z + 2, yDeck);
      P.push(box(Math.abs(w - 2.3 - def.hangar.w / 2), 0.2, 4, side * (w - 2.3 + def.hangar.w / 2) / 2, yDeck - 0.1, z, col.trim));
    }
  }
  // liferaft canisters on the rails
  if (!fullFD) for (let k = 0; k < 6; k++) {
    const s = k % 2 ? 1 : -1, z = -def.L * 0.3 + k * 6, w = edgeAt(Bd.E, z) - 0.7, yd = deckYAt(Bd, z, s * w);
    P.push(cyl(0.35, 0.35, 1.4, 10, s * w, yd + 0.5, z, WHITE, Math.PI / 2));
    // its cradle: two saddles on a foot plate, the strap over it
    for (const dz of [-0.45, 0.45]) P.push(box(0.6, 0.3, 0.12, s * w, yd + 0.15, z + dz, 0x6d7478));
    P.push(box(0.7, 0.04, 1.3, s * w, yd + 0.02, z, 0x6d7478));
  }
}

/**
 * Where the brows (the gangways from the pier) land: one each side, a clear stretch of the deck edge just aft of
 * amidships (no deckhouse, mount, boat or ladder opening there); on a carrier the hangar deck's side opening.
 */
function browSpots(Bd, def) {
  const fd = def.flightDeck, fullFD = fd && !fd.aftOnly, out = [];
  for (const s of [1, -1]) {
    if (fullFD) {
      const hg = def.hangar, z = hg.z1 - 22, y = hg.y0;
      out.push({ side: s, z, y, x: s * (edgeAt(Bd.E, z) - 0.3), inner: s * hg.w / 2 });
      continue;
    }
    const zc = (Bd.zStern + Bd.zBow) / 2 - def.L * 0.06;
    let best = null;
    for (let k = 0; k < 80 && !best; k++) {
      const z = zc + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 2.0;
      const xe = edgeAt(Bd.E, z);
      if (xe < 2.5 || Math.abs(edgeY(Bd.E, z + 1.5) - edgeY(Bd.E, z - 1.5)) > 0.05) continue;
      const hitBlock = (def.blocks || []).some((b) => z > b.z0 - 2.5 && z < b.z1 + 2.5 && s * ((b.x || 0) + s * b.w / 2) > xe - 3.2);
      const hitMount = (def.mounts || []).some((m) => Math.hypot(m.x - s * xe, m.z - z) < 6);
      const hitHole = Bd.L.holes.some((h) => z > h.z0 - 2 && z < h.z1 + 2 && s * (s > 0 ? h.x1 : h.x0) > xe - 3);
      const boatZ = (def.boats || 0) ? Array.from({ length: def.boats }, (_, i) => -def.L * 0.12 + Math.floor(i / 2) * Math.min(14, def.L * 0.24 / Math.max(1, Math.ceil(def.boats / 2) - 1))) : [];
      const hitBoat = boatZ.some((bz) => Math.abs(bz - z) < 6.5);
      if (Math.abs(z - zc) > def.L * 0.3) break;
      if (!hitBlock && !hitMount && !hitHole && !hitBoat) best = { side: s, z, y: edgeY(Bd.E, z), x: s * (xe - 0.3) };
    }
    if (!best) { const z = zc; best = { side: s, z, y: edgeY(Bd.E, z), x: s * (edgeAt(Bd.E, z) - 0.3) }; }
    out.push(best);
  }
  return out;
}

/** The brow landings: a gap in the rails (escorts) or a platform out through the hangar's side opening (carriers). */
function buildBrows(Bd, def) {
  const L = Bd.L, P = Bd.ext;
  L.brows = [];
  for (const b of Bd.brows) {
    if (b.inner !== undefined) {
      const xa = Math.min(b.inner, b.x), xb = Math.max(b.inner, b.x);
      walk(L, xa, xb, b.z - 1.2, b.z + 1.2, b.y);
      P.push(box(xb - xa, 0.2, 2.4, (xa + xb) / 2, b.y - 0.1, b.z, 0x6d7478));
      for (const dz of [-1.2, 1.2]) { beam(P, [xa, b.y + 1.0, b.z + dz], [xb, b.y + 1.0, b.z + dz], 0.045, 0x9aa1a6); seg(L, xa, b.z + dz, xb, b.z + dz, b.y - 0.1, b.y + 1.1, 0.05); }
    } else {
      // stanchions either side of the gap, a chain across it at sea (drawn as a bar)
      for (const dz of [-1.3, 1.3]) { const x = b.side * (edgeAt(Bd.E, b.z + dz) - 0.25), y = edgeY(Bd.E, b.z + dz); P.push(box(0.07, 1.1, 0.07, x, y + 0.55, b.z + dz, 0x9aa1a6)); }
    }
    const n = node(L, b.x - b.side * 1.0, b.y, b.z);
    L.deckNodes.push(n);
    L.brows.push({ side: b.side, x: b.x, y: b.y, z: b.z, node: n });
  }
}

/** Seven-segment hull number on both bows (thin plates proud of the hull). */
const SEG7 = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function hullNumber(Bd, def, S) {
  const txt = String(def.hullNo || ''), P = Bd.ext, dec = new Skin();
  const fullFD = def.flightDeck && !def.flightDeck.aftOnly;
  const h = def.lines === 'lcraft' ? 0.74 : Math.min(4.5, Math.max(1.6, def.D * 0.42)), w = h * 0.55, st = h * 0.12;
  const zC = fullFD ? def.L * 0.36 : def.L * 0.33, yC = fullFD ? def.flightDeck.y - h * 0.9 : Math.min(def.D * 0.62 + (def.bowRise || 0) * 0.3, edgeY(Bd.E, zC) - h * 0.7);
  for (const s of [1, -1]) {
    for (let ci = 0; ci < txt.length; ci++) {
      const segs = SEG7[txt[ci]] || '';
      // characters read bow → stern on the port side (left → right seen from outside) and stern → bow on starboard
      const off = (ci - (txt.length - 1) / 2) * (w + h * 0.3) * (s > 0 ? -1 : 1);
      const zc = zC + off;
      for (const sgc of segs) {
        let dz = 0, dy = 0, lz = w, ly = st;
        switch (sgc) { case 'a': dy = h / 2; break; case 'g': dy = 0; break; case 'd': dy = -h / 2; break;
          case 'b': dz = w / 2; dy = h / 4; lz = st; ly = h / 2; break; case 'c': dz = w / 2; dy = -h / 4; lz = st; ly = h / 2; break;
          case 'e': dz = -w / 2; dy = -h / 4; lz = st; ly = h / 2; break; case 'f': dz = -w / 2; dy = h / 4; lz = st; ly = h / 2; break; }
        const z = zc + dz * (s > 0 ? -1 : 1), y = yC + dy;
        // a decal laid on the hull's surface (a strip of small quads following its curve, 2 cm proud)
        const nz = Math.max(1, Math.ceil(lz / 0.4)), ny = Math.max(1, Math.ceil(ly / 0.4));
        // (on the facets as built: a decal on the smooth curve dips under the flat facets and shows as shards)
        const V = (zz, yy) => [s * (meshX(Bd.E.rows, zz, yy) + 0.05), yy, zz];
        for (let a = 0; a < nz; a++) for (let b2 = 0; b2 < ny; b2++) {
          const za = z - lz / 2 + lz * a / nz, zb = z - lz / 2 + lz * (a + 1) / nz, ya = y - ly / 2 + ly * b2 / ny, yb = y - ly / 2 + ly * (b2 + 1) / ny;
          dec.quad(V(za, ya), V(zb, ya), V(zb, yb), V(za, yb), WHITE, [s, 0, 0]);
        }
      }
    }
  }
  if (dec.pos.length) P.push(dec.geometry());
}

// ---------------------------------------------------------------------------------------------------- graph, colliders, docs

function deckGraph(Bd, def, deckY) {
  const L = Bd.L, fullFD = def.flightDeck && !def.flightDeck.aftOnly;
  // open main deck nodes (escorts): a centreline path plus side paths, linked to block doors, holes and ladders
  const deckN = [];
  if (!fullFD) {
    for (let z = Bd.zStern + 5; z < Bd.zBow - 6; z += 7) {
      const w = edgeAt(Bd.E, z) - 1.6, y = deckYAt(Bd, z, 0);
      if (w < 1) continue;
      const row = [node(L, w, deckYAt(Bd, z, w), z), node(L, -w, deckYAt(Bd, z, -w), z)];
      if (!insideBlock(def, 0, z)) row.push(node(L, 0, y, z));
      deckN.push(row);
    }
    for (let i = 0; i < deckN.length; i++) {
      const r = deckN[i];
      for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++) if (!blocked(Bd, def, L.nodes[r[a]], L.nodes[r[b]])) link(L, r[a], r[b]);
      if (i + 1 < deckN.length) for (const a of r) for (const b of deckN[i + 1]) if (Math.abs(L.nodes[a].x - L.nodes[b].x) < 1.5 && !blocked(Bd, def, L.nodes[a], L.nodes[b])) link(L, a, b);
    }
  }
  const all = deckN.flat().concat(L.deckNodes.filter((n) => fullFD || true));
  // join each door / hole / ladder top to its nearest open-deck nodes
  const attach = (n) => {
    const p = L.nodes[n];
    let best = -1, bd = 1e9;
    for (const m of all) { if (m === n) continue; const q = L.nodes[m]; if (Math.abs(q.y - p.y) > 1.2) continue; const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < bd && !blocked(Bd, def, p, q)) { bd = d; best = m; } }
    if (best >= 0 && bd < 26) link(L, n, best);
  };
  for (const n of L.deckNodes) attach(n);
  for (const h of L.holes) if (!h.fd) attach(h.node);
  L.openDeck = all;
}

function insideBlock(def, x, z) { return (def.blocks || []).some((b) => !b.base && z > b.z0 - 1 && z < b.z1 + 1 && Math.abs(x - (b.x || 0)) < b.w / 2 + 1); }
function blocked(Bd, def, a, b) {
  const n = 6;
  for (let i = 1; i < n; i++) { const t = i / n; if (insideBlock(def, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return true; }
  return false;
}

function hullColliders(Bd, def, S, levels, mainY) {
  const L = Bd.L, n = 12, z0 = Bd.zStern, z1 = Bd.zBow;
  const fullFD = def.flightDeck && !def.flightDeck.aftOnly;
  for (let i = 0; i < n; i++) {
    const za = z0 + (z1 - z0) * i / n, zb = z0 + (z1 - z0) * (i + 1) / n, zm = (za + zb) / 2;
    const t = Math.min(1, Math.max(0, (zm + S.L / 2) / S.L));
    const yD = fullFD ? def.flightDeck.y - 0.6 : S.deckY(t), yK = S.keel(t);
    const w = Math.max(0.8, (sectionWidth(S, t, 0) + sectionWidth(S, t, yD)) / 2 - 0.2);
    const hy = (yD - yK) / 2, yc = (yD + yK) / 2;
    for (const s of [1, -1]) L.colliders.push({ x: s * (w - 0.2), y: yc, z: zm, hx: 0.25, hy, hz: (zb - za) / 2, hull: true });
    L.colliders.push({ x: 0, y: yK + 0.3, z: zm, hx: Math.max(0.5, w * 0.6), hy: 0.3, hz: (zb - za) / 2, hull: true });
    if (i === 11 || i === 0 && !L.gate) L.colliders.push({ x: 0, y: yc, z: i ? zb - 0.15 : za + 0.15, hx: w, hy, hz: 0.15, hull: true });
    if (!fullFD) L.colliders.push({ x: 0, y: yD - 0.1, z: zm, hx: w, hy: 0.12, hz: (zb - za) / 2, hull: true, deck: true });
  }
}

const DOC_ROOMS = ['captain', 'bridge', 'cic', 'radio', 'wardroom', 'office', 'ops', 'damage', 'sickbay', 'mess'];
function placeDocs(Bd) {
  const L = Bd.L, out = [];
  const rooms = L.rooms.filter((r) => r.kind !== 'stair' && r.kind !== 'hangar');
  const pri = (r) => { const k = DOC_ROOMS.indexOf(r.kind); return k < 0 ? 50 : k; };
  rooms.sort((a, b) => pri(a) - pri(b));
  const used = new Set();
  for (const r of rooms) {
    if (out.length >= 8) break;
    if (used.has(r.id) && out.length < rooms.length) continue;
    used.add(r.id);
    // (on a table, a desk, a bunk or a counter where the room has one; else on the deck by the room's work spot)
    const sp = r.docSpots && r.docSpots.length ? r.docSpots[Math.floor(Bd.rng() * r.docSpots.length)] : null;
    if (sp) out.push({ x: sp.x, y: sp.y, z: sp.z, room: r.id, kind: r.kind, on: true });
    else { const c = r.spot || { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 }; out.push({ x: c.x, y: r.y, z: c.z, room: r.id, kind: r.kind, on: false }); }
  }
  // (a ship with few rooms puts several folders in one)
  while (out.length < 8 && rooms.length) { const r = rooms[out.length % rooms.length], c = r.spot || { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 }; out.push({ x: c.x + 0.3 * (out.length % 3 - 1), y: r.y, z: c.z, room: r.id, kind: r.kind, on: false }); }
  L.docs = out;
  // job stations in rooms
  for (const r of L.rooms) {
    const kind = r.kind === 'engine' ? 'engine' : r.kind === 'sickbay' ? 'sickbay' : r.kind === 'damage' ? 'fire' : r.kind === 'cic' ? 'cic' : r.kind === 'berth' ? 'berth' : r.kind === 'mess' ? 'mess' : r.kind === 'radio' ? 'radio' : null;
    if (kind) { const c = r.spot || { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 }; L.stations.push({ kind, x: c.x, y: r.y, z: c.z, yaw: 0, room: r.id }); }
  }
}

/**
 * A davit lifeboat: the enclosed type — a round-bilged orange hull with a rubbing strake and grab lines in swags
 * along its sides, a full canopy over it with a raised steering position aft (windows all round), roof hatches, the
 * lifting hooks fore and aft, a skeg and rudder. Centred on its keel line, gunwale about 0.5 m up.
 */
export function davitBoatGeo() {
  const P = [], strake = 0x5a3a22, line = 0x2b2420, win = 0x23343c;
  P.push(fuselage([[-3.9, 0.75, -0.25, 0.45], [-3.6, 1.1, -0.5, 0.47], [-2.8, 1.28, -0.62, 0.48], [-1.0, 1.32, -0.66, 0.48],
    [1.2, 1.3, -0.65, 0.5], [2.6, 1.12, -0.58, 0.54], [3.4, 0.72, -0.42, 0.6], [3.82, 0.26, -0.15, 0.63], [3.97, 0.05, 0.12, 0.6]], ORANGE, 0, 14, 2.4));
  // the canopy: widest at the gunwale, a near-flat roof, rounded ends
  P.push(fuselage([[-3.72, 0.66, -0.2, 0.95], [-3.3, 1.08, -0.35, 1.25], [-2.4, 1.24, -0.4, 1.38], [1.6, 1.22, -0.4, 1.38],
    [2.6, 1.03, -0.36, 1.28], [3.3, 0.62, -0.2, 1.05], [3.68, 0.24, 0.1, 0.82]], CANOPY, 0, 14, 3.2));
  // rubbing strake round the gunwale
  P.push(fuselage([[-3.86, 0.8, 0.34, 0.5], [-3.6, 1.15, 0.35, 0.51], [-2.8, 1.33, 0.36, 0.52], [-1.0, 1.37, 0.36, 0.52],
    [1.2, 1.35, 0.38, 0.54], [2.6, 1.17, 0.42, 0.58], [3.4, 0.77, 0.48, 0.64], [3.78, 0.32, 0.52, 0.67]], strake, 0, 14, 4));
  // steering position: a tapered cabin over the canopy aft, its window band, a hatch on top
  P.push(top_(octPts(-0.78, 0.78, -2.35, -0.45, 0.35, 0.35), 1.2, 0.78, CANOPY, 0.86));
  P.push(top_(octPts(-0.72, 0.72, -2.27, -0.53, 0.32, 0.32), 1.62, 0.2, win, 0.99));
  P.push(box(0.6, 0.08, 0.6, 0, 2.0, -1.4, ORANGE), box(0.3, 0.06, 0.3, 0, 2.06, -1.4, WHITE));
  // roof hatches and the lifting hooks
  for (const z of [1.9, -3.0]) P.push(box(0.62, 0.12, 0.62, 0, 1.36, z, ORANGE));
  for (const z of [3.0, -3.0]) P.push(box(0.22, 0.32, 0.22, 0, 1.3, z, 0x8a8d90), box(0.08, 0.2, 0.08, 0, 1.55, z, 0x8a8d90));
  // grab lines in swags below the strake
  const HW = [[-3.6, 1.1], [-2.8, 1.28], [-1.0, 1.32], [1.2, 1.3], [2.6, 1.12], [3.4, 0.72]];
  const hwAt = (z) => { for (let i = 0; i < HW.length - 1; i++) if (z <= HW[i + 1][0]) return HW[i][1] + (HW[i + 1][1] - HW[i][1]) * (z - HW[i][0]) / (HW[i + 1][0] - HW[i][0]); return 0.72; };
  for (const sd of [1, -1]) for (let k = 0; k < 6; k++) {
    const z0 = -2.9 + k * 0.95, z1 = z0 + 0.95, zm = (z0 + z1) / 2;
    beam(P, [sd * (hwAt(z0) + 0.03), 0.38, z0], [sd * (hwAt(zm) - 0.01), 0.12, zm], 0.035, line);
    beam(P, [sd * (hwAt(zm) - 0.01), 0.12, zm], [sd * (hwAt(z1) + 0.03), 0.38, z1], 0.035, line);
  }
  // skeg and rudder
  P.push(box(0.14, 0.26, 6.4, 0, -0.72, -0.2, ORANGE), box(0.08, 0.7, 0.55, 0, -0.38, -4.05, 0x3a3d40), box(0.1, 0.1, 0.25, 0, -0.12, -3.85, 0x3a3d40));
  return P;
}

/** Small craft (lifeboat, landing craft): an open boat with thwarts / a well, walk surfaces and seats. */
export function buildCraftModel(cd, team) {
  const P = [], L = { walk: [], walls: [], doors: [], rooms: [], nodes: [], adj: [], stations: [], seats: [] };
  const hw = cd.B / 2, hl = cd.L / 2, h = cd.D;
  const c = cd.cls === 'lifeboat' ? ORANGE : 0x6a7466;
  // hull: a box-ish boat with a pointed bow (lifeboat) or a bow ramp (landing craft)
  if (cd.cls === 'lifeboat') {
    for (const g of davitBoatGeo()) P.push(g.translate(0, 0.66 - cd.T, 0));
  } else {
    P.push(box(cd.B, h, cd.L * 0.82, 0, h / 2 - cd.T, -cd.L * 0.09, c));
    // ramp at the bow (hinged; down when beached), well walls
    P.push(box(cd.B, h, 0.25, 0, h / 2 - cd.T, hl - 0.2, 0x5d665a));
    P.push(box(cd.B * 0.5, 2.2, 3, 0, h - cd.T + 1.1, -hl + 2.2, 0x5d665a));
  }
  const floor = -cd.T + 0.5;
  L.walk.push({ x0: -hw + 0.3, x1: hw - 0.3, z0: -hl + 0.5, z1: hl - 0.6, y0: floor, y1: floor, ax: 0, tag: 0 });
  // gunwales
  for (const s of [-1, 1]) L.walls.push({ ax: s * (hw - 0.1), az: -hl, bx: s * (hw - 0.1), bz: hl, y0: floor - 0.2, y1: floor + 1.1, t: 0.1 });
  L.walls.push({ ax: -hw, az: -hl + 0.1, bx: hw, bz: -hl + 0.1, y0: floor - 0.2, y1: floor + 1.1, t: 0.1 });
  L.bowWall = { ax: -hw, az: hl - 0.3, bx: hw, bz: hl - 0.3, y0: floor - 0.2, y1: floor + 1.1, t: 0.1 };
  L.walls.push(L.bowWall);
  // seats (rows across)
  const n = cd.seats || 20, rows = Math.ceil(n / 4);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / 4), k = i % 4;
    L.seats.push({ x: (k - 1.5) * (cd.B - 0.8) / 3.2, y: floor, z: -hl + 1.4 + r * (cd.L - 3) / Math.max(1, rows) });
  }
  L.colliders = [{ x: 0, y: h / 2 - cd.T, z: 0, hx: hw, hy: h / 2, hz: hl }];
  return { ext: P, layout: L };
}
