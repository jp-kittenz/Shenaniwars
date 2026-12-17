/**
 * Uniform-grid ray caster for a static triangle mesh (a vehicle hull, a turret): built once per model part, then a
 * ray costs a walk through the few cells it crosses instead of a test against every triangle. Allocation-free queries.
 */
export class MeshGrid {
  /** @param {import('three').BufferGeometry} geo */
  constructor(geo) {
    const P = /** @type {Float32Array} */ (geo.attributes.position.array), ix = geo.index ? geo.index.array : null;
    const nt = ((ix ? ix.length : P.length / 3) / 3) | 0;
    // triangles copied flat (9 floats each)
    const T = this.tri = new Float32Array(nt * 9);
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
      const v = ix ? ix[t * 3 + k] : t * 3 + k;
      T[t * 9 + k * 3] = P[v * 3]; T[t * 9 + k * 3 + 1] = P[v * 3 + 1]; T[t * 9 + k * 3 + 2] = P[v * 3 + 2];
    }
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < T.length; i += 3) {
      const x = T[i], y = T[i + 1], z = T[i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const pad = 0.01;
    x0 -= pad; y0 -= pad; z0 -= pad; x1 += pad; y1 += pad; z1 += pad;
    const c = Math.max(x1 - x0, y1 - y0, z1 - z0) / 22;
    const nx = Math.max(1, Math.min(32, Math.ceil((x1 - x0) / c))), ny = Math.max(1, Math.min(32, Math.ceil((y1 - y0) / c))), nz = Math.max(1, Math.min(32, Math.ceil((z1 - z0) / c)));
    this.b = [x0, y0, z0, x1, y1, z1];
    this.n = [nx, ny, nz];
    this.cs = [(x1 - x0) / nx, (y1 - y0) / ny, (z1 - z0) / nz];
    const nc = nx * ny * nz, cnt = new Uint32Array(nc + 1);
    const span = (t, f) => {
      let a0 = 1e9, b0 = 1e9, c0 = 1e9, a1 = -1e9, b1 = -1e9, c1 = -1e9;
      for (let k = 0; k < 3; k++) {
        const x = T[t * 9 + k * 3], y = T[t * 9 + k * 3 + 1], z = T[t * 9 + k * 3 + 2];
        if (x < a0) a0 = x; if (x > a1) a1 = x; if (y < b0) b0 = y; if (y > b1) b1 = y; if (z < c0) c0 = z; if (z > c1) c1 = z;
      }
      const i0 = this._cell(0, a0), i1 = this._cell(0, a1), j0 = this._cell(1, b0), j1 = this._cell(1, b1), k0 = this._cell(2, c0), k1 = this._cell(2, c1);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) f((k * ny + j) * nx + i);
    };
    for (let t = 0; t < nt; t++) span(t, (q) => { cnt[q + 1]++; });
    for (let q = 0; q < nc; q++) cnt[q + 1] += cnt[q];
    const fill = cnt.slice(0, nc), list = new Uint32Array(cnt[nc]);
    for (let t = 0; t < nt; t++) span(t, (q) => { list[fill[q]++] = t; });
    this.start = cnt; this.list = list;
    /** Last hit: distance, triangle normal (facing the ray). */
    this.t = 0; this.nx = 0; this.ny = 0; this.nz = 0;
  }

  _cell(a, v) { const i = Math.floor((v - this.b[a]) / this.cs[a]); return i < 0 ? 0 : i >= this.n[a] ? this.n[a] - 1 : i; }

  /**
   * Nearest hit along the ray (d unit length) within tMax: true and this.t / this.n*, or false.
   * @param {number} ox @param {number} oy @param {number} oz @param {number} dx @param {number} dy @param {number} dz @param {number} tMax
   */
  ray(ox, oy, oz, dx, dy, dz, tMax) {
    const b = this.b;
    // clip to the bounds
    let t0 = 0, t1 = tMax;
    for (let a = 0; a < 3; a++) {
      const o = a === 0 ? ox : a === 1 ? oy : oz, d = a === 0 ? dx : a === 1 ? dy : dz;
      if (Math.abs(d) < 1e-9) { if (o < b[a] || o > b[a + 3]) return false; continue; }
      let ta = (b[a] - o) / d, tb = (b[a + 3] - o) / d;
      if (ta > tb) { const s = ta; ta = tb; tb = s; }
      if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
      if (t0 > t1) return false;
    }
    const [nx, ny, nz] = this.n, cs = this.cs;
    const px = ox + dx * t0, py = oy + dy * t0, pz = oz + dz * t0;
    let i = this._cell(0, px), j = this._cell(1, py), k = this._cell(2, pz);
    const si = dx > 0 ? 1 : -1, sj = dy > 0 ? 1 : -1, sk = dz > 0 ? 1 : -1;
    const dtx = Math.abs(dx) > 1e-9 ? cs[0] / Math.abs(dx) : 1e9, dty = Math.abs(dy) > 1e-9 ? cs[1] / Math.abs(dy) : 1e9, dtz = Math.abs(dz) > 1e-9 ? cs[2] / Math.abs(dz) : 1e9;
    let tx = Math.abs(dx) > 1e-9 ? (b[0] + (i + (si > 0 ? 1 : 0)) * cs[0] - ox) / dx : 1e9;
    let ty = Math.abs(dy) > 1e-9 ? (b[1] + (j + (sj > 0 ? 1 : 0)) * cs[1] - oy) / dy : 1e9;
    let tz = Math.abs(dz) > 1e-9 ? (b[2] + (k + (sk > 0 ? 1 : 0)) * cs[2] - oz) / dz : 1e9;
    const T = this.tri, L = this.list, S = this.start;
    let best = t1 + 1e-6, bt = -1;
    for (let guard = 0; guard < 128; guard++) {
      const q = (k * ny + j) * nx + i;
      for (let e = S[q], e1 = S[q + 1]; e < e1; e++) {
        const t = L[e], o = t * 9;
        // Möller–Trumbore
        const ax = T[o], ay = T[o + 1], az = T[o + 2];
        const e1x = T[o + 3] - ax, e1y = T[o + 4] - ay, e1z = T[o + 5] - az, e2x = T[o + 6] - ax, e2y = T[o + 7] - ay, e2z = T[o + 8] - az;
        const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (det > -1e-10 && det < 1e-10) continue;
        const inv = 1 / det, sx = ox - ax, sy = oy - ay, sz = oz - az;
        const u = (sx * hx + sy * hy + sz * hz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const w = (dx * qx + dy * qy + dz * qz) * inv;
        if (w < 0 || u + w > 1) continue;
        const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (tt > 0 && tt < best) { best = tt; bt = t; }
      }
      const tn = Math.min(tx, ty, tz);
      if (bt >= 0 && best <= tn) break;
      if (tn > t1) break;
      if (tx === tn) { i += si; tx += dtx; if (i < 0 || i >= nx) break; }
      else if (ty === tn) { j += sj; ty += dty; if (j < 0 || j >= ny) break; }
      else { k += sk; tz += dtz; if (k < 0 || k >= nz) break; }
    }
    if (bt < 0) return false;
    const o = bt * 9;
    const e1x = T[o + 3] - T[o], e1y = T[o + 4] - T[o + 1], e1z = T[o + 5] - T[o + 2], e2x = T[o + 6] - T[o], e2y = T[o + 7] - T[o + 1], e2z = T[o + 8] - T[o + 2];
    let nnx = e1y * e2z - e1z * e2y, nny = e1z * e2x - e1x * e2z, nnz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nnx, nny, nnz) || 1;
    nnx /= l; nny /= l; nnz /= l;
    if (nnx * dx + nny * dy + nnz * dz > 0) { nnx = -nnx; nny = -nny; nnz = -nnz; }
    this.t = best; this.nx = nnx; this.ny = nny; this.nz = nnz;
    return true;
  }
}
