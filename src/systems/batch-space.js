/**
 * Room in the buffers of a BatchedMesh: pieces in buffer order, each a run of vertices with the run of corners (index)
 * that belongs to them. Free neighbours become one piece again, and a piece larger than what goes into it is split, so
 * buffers of a fixed size can be written over for as long as a match lasts. (BatchedMesh by itself only appends, or
 * copies and uploads all of it to close the gaps.)
 * @typedef {{v: number, m: number, i: number, n: number, s: any}} Piece  first vertex, vertices, first corner, corners,
 *   and what lies there (null: free)
 */
export class BatchSpace {
  /** @param {number} m vertices @param {number} n corners */
  constructor(m, n) { /** @type {Piece[]} */ this.pieces = [{ v: 0, m, i: 0, n, s: null }]; }

  /** The free piece that fits closest, or null. */
  find(m, n) {
    let best = null;
    for (const g of this.pieces) if (g.s === null && g.m >= m && g.n >= n && (!best || g.m < best.m)) best = g;
    return best;
  }

  /** Puts `s` into a free piece; what is left over stays free. @param {Piece} g */
  take(g, m, n, s) {
    g.s = s;
    if (g.m > m || g.n > n) {
      this.pieces.splice(this.pieces.indexOf(g) + 1, 0, { v: g.v + m, m: g.m - m, i: g.i + n, n: g.n - n, s: null });
      g.m = m; g.n = n;
    }
    return g;
  }

  /** @param {Piece} g */
  give(g) {
    const P = this.pieces, k = P.indexOf(g), next = P[k + 1], last = P[k - 1];
    g.s = null;
    if (next && next.s === null) { g.m += next.m; g.n += next.n; P.splice(k + 1, 1); }
    if (last && last.s === null) { last.m += g.m; last.n += g.n; P.splice(k, 1); }
  }

  /**
   * Neighbouring pieces, free or holding what `idle` says may go, that make room together: those whose content is the
   * least to lose. Null when there is none.
   * @param {number} m @param {number} n @param {(s: any) => boolean} idle
   */
  run(m, n, idle) {
    const P = this.pieces;
    let best = null, a = 0, sm = 0, sn = 0, lost = 0;
    for (let b = 0; b < P.length; b++) {
      const g = P[b];
      if (g.s !== null && !idle(g.s)) { a = b + 1; sm = sn = lost = 0; continue; }
      sm += g.m; sn += g.n; if (g.s !== null) lost += g.m;
      while (a < b && sm - P[a].m >= m && sn - P[a].n >= n) { sm -= P[a].m; sn -= P[a].n; if (P[a].s !== null) lost -= P[a].m; a++; }
      if (sm >= m && sn >= n && (!best || lost < best.lost)) best = { a, b, lost };
    }
    return best && { lost: best.lost, pieces: P.slice(best.a, best.b + 1) };
  }

  /** Vertices in use. */
  get used() { let k = 0; for (const g of this.pieces) if (g.s !== null) k += g.m; return k; }
}

/** Writes a geometry into a piece of the mesh's buffers; returns its id. @param {any} mesh @param {any} geo @param {Piece} g */
export function writeAt(mesh, geo, g) {
  const v = mesh._nextVertexStart, i = mesh._nextIndexStart;
  mesh._nextVertexStart = g.v; mesh._nextIndexStart = g.i;
  try { return mesh.addGeometry(geo); } finally { mesh._nextVertexStart = v; mesh._nextIndexStart = i; }
}

/**
 * Once a mesh's buffers have been made on the GPU, whole: the ranges written until then are still noted as changes to
 * send. Dropped here, or the first piece written later would send all of them again (megabytes in one frame).
 * @param {any} mesh
 */
export function forgetRanges(mesh) {
  const G = mesh.geometry;
  for (const k in G.attributes) G.attributes[k].clearUpdateRanges();
  G.index.clearUpdateRanges();
}

/**
 * Whether one call can draw many models: WEBGL_multi_draw, and a renderer at all (headless tests have none).
 * `?batch=0` in the address turns the batches off (to see the plain path on a device that has the extension).
 * @param {any} render
 */
export function canBatch(render) {
  const r = render && render.renderer;
  if (!r || !r.extensions || !r.extensions.has('WEBGL_multi_draw')) return false;
  return !(typeof location !== 'undefined' && new URLSearchParams(location.search).get('batch') === '0');
}
