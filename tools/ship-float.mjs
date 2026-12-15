// Floating-part audit for the warship models: every part of a ship (exterior, interior, glass) must touch another
// part (a triangle of another part within 5 cm of its bounds). Exports floatingParts(model); run alone it prints them.
import { SHIP_DEFS } from '../src/naval/ship-defs.js';
import { buildShipModel } from '../src/naval/ship-model.js';

const TOL = 0.05, CELL = 2;

function triBox(t, c, h) {
  // triangle / AABB overlap (separating axes), box centre c, half extents h (already expanded)
  const v = [0, 1, 2].map((i) => [t[i * 3] - c[0], t[i * 3 + 1] - c[1], t[i * 3 + 2] - c[2]]);
  for (let a = 0; a < 3; a++) {
    const mn = Math.min(v[0][a], v[1][a], v[2][a]), mx = Math.max(v[0][a], v[1][a], v[2][a]);
    if (mn > h[a] || mx < -h[a]) return false;
  }
  const e = [0, 1, 2].map((i) => { const p = v[i], q = v[(i + 1) % 3]; return [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; });
  const n = [e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]];
  const axes = [n];
  for (const ed of e) { axes.push([0, -ed[2], ed[1]], [ed[2], 0, -ed[0]], [-ed[1], ed[0], 0]); }
  for (const ax of axes) {
    const l = Math.abs(ax[0]) + Math.abs(ax[1]) + Math.abs(ax[2]);
    if (l < 1e-9) continue;
    const p = v.map((q) => q[0] * ax[0] + q[1] * ax[1] + q[2] * ax[2]);
    const r = h[0] * Math.abs(ax[0]) + h[1] * Math.abs(ax[1]) + h[2] * Math.abs(ax[2]);
    if (Math.min(...p) > r || Math.max(...p) < -r) return false;
  }
  return true;
}

export function floatingParts(m) {
  const parts = [...m.ext, ...m.int, ...m.glass].map((g) => { const a = g.attributes.position.array; return { a, n: a.length / 9 }; });
  const grid = new Map(), key = (i, j, k) => `${i},${j},${k}`;
  parts.forEach((p, pi) => {
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let t = 0; t < p.n; t++) {
      let tx0 = 1e9, ty0 = 1e9, tz0 = 1e9, tx1 = -1e9, ty1 = -1e9, tz1 = -1e9;
      for (let v = 0; v < 3; v++) { const o = t * 9 + v * 3, x = p.a[o], y = p.a[o + 1], z = p.a[o + 2]; tx0 = Math.min(tx0, x); tx1 = Math.max(tx1, x); ty0 = Math.min(ty0, y); ty1 = Math.max(ty1, y); tz0 = Math.min(tz0, z); tz1 = Math.max(tz1, z); }
      x0 = Math.min(x0, tx0); x1 = Math.max(x1, tx1); y0 = Math.min(y0, ty0); y1 = Math.max(y1, ty1); z0 = Math.min(z0, tz0); z1 = Math.max(z1, tz1);
      for (let i = Math.floor(tx0 / CELL); i <= Math.floor(tx1 / CELL); i++) for (let j = Math.floor(ty0 / CELL); j <= Math.floor(ty1 / CELL); j++) for (let k = Math.floor(tz0 / CELL); k <= Math.floor(tz1 / CELL); k++) {
        const kk = key(i, j, k); let l = grid.get(kk); if (!l) grid.set(kk, (l = [])); l.push(pi, t);
      }
    }
    p.b = [x0, y0, z0, x1, y1, z1];
  });
  const out = [];
  parts.forEach((p, pi) => {
    const b = p.b, c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2], h = [(b[3] - b[0]) / 2 + TOL, (b[4] - b[1]) / 2 + TOL, (b[5] - b[2]) / 2 + TOL];
    const seen = new Set();
    for (let i = Math.floor((b[0] - TOL) / CELL); i <= Math.floor((b[3] + TOL) / CELL); i++) for (let j = Math.floor((b[1] - TOL) / CELL); j <= Math.floor((b[4] + TOL) / CELL); j++) for (let k = Math.floor((b[2] - TOL) / CELL); k <= Math.floor((b[5] + TOL) / CELL); k++) {
      const l = grid.get(key(i, j, k)); if (!l) continue;
      for (let q = 0; q < l.length; q += 2) {
        const oi = l[q], t = l[q + 1];
        if (oi === pi || seen.has(oi * 1e6 + t)) continue;
        seen.add(oi * 1e6 + t);
        if (triBox(parts[oi].a.subarray(t * 9, t * 9 + 9), c, h)) return;
      }
    }
    out.push({ i: pi, b: b.map((v) => +v.toFixed(2)) });
  });
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('ship-float.mjs')) {
  for (const k of Object.keys(SHIP_DEFS)) {
    const def = SHIP_DEFS[k]; if (!def.ncu) continue;
    const f = floatingParts(buildShipModel(def));
    console.log(k, f.length, f.slice(0, 8).map((x) => x.b.join(',')).join(' | '));
  }
}
