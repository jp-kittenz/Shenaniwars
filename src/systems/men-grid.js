/** Side of a cell (m), and how many lists the cells share. */
const CELL = 16, LISTS = 2048, MASK = LISTS - 1;
const listOf = (cx, cz) => (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & MASK;

/**
 * Where the men stand, in cells of 16 m (plain number arrays, nothing made per use): who a flying shell could touch on its
 * way this step, without asking every man in the battle. Filled only when asked, and again after `stale()`.
 */
export class MenGrid {
  constructor() {
    this._head = new Int32Array(LISTS).fill(-1);
    this._next = new Int32Array(0);
    this._cell = new Int32Array(0);
    this._fresh = false;
    /** The last `near`: indices into the list of soldiers, lowest first. */
    this.found = new Int32Array(64);
  }

  /** Someone may have moved, or come into the open. */
  stale() { this._fresh = false; }

  /** @param {any[]} men @param {(s: any) => boolean} counts */
  _fill(men, counts) {
    const n = men.length;
    if (this._next.length < n) { this._next = new Int32Array(n + 256); this._cell = new Int32Array((n + 256) * 2); }
    this._head.fill(-1);
    for (let i = 0; i < n; i++) {
      const s = men[i];
      if (!counts(s)) continue;
      const cx = Math.floor(s.pos.x / CELL), cz = Math.floor(s.pos.z / CELL), h = listOf(cx, cz);
      this._cell[i * 2] = cx; this._cell[i * 2 + 1] = cz;
      this._next[i] = this._head[h]; this._head[h] = i;
    }
    this._fresh = true;
  }

  /**
   * Everyone who counts in the cells that the box round a stretch of flight touches. @returns how many, in `found`
   * @param {any[]} men @param {(s: any) => boolean} counts
   */
  near(men, counts, x0, z0, x1, z1, r) {
    if (!this._fresh) this._fill(men, counts);
    const ax = Math.floor((Math.min(x0, x1) - r) / CELL), bx = Math.floor((Math.max(x0, x1) + r) / CELL), az = Math.floor((Math.min(z0, z1) - r) / CELL), bz = Math.floor((Math.max(z0, z1) + r) / CELL);
    let n = 0;
    for (let cx = ax; cx <= bx; cx++) for (let cz = az; cz <= bz; cz++) {
      for (let i = this._head[listOf(cx, cz)]; i >= 0; i = this._next[i]) {
        if (this._cell[i * 2] !== cx || this._cell[i * 2 + 1] !== cz) continue;
        if (n === this.found.length) { const f = new Int32Array(n * 2); f.set(this.found); this.found = f; }
        // (kept in the soldiers' own order: of two men struck at the same distance the first counts)
        let k = n++;
        while (k > 0 && this.found[k - 1] > i) { this.found[k] = this.found[k - 1]; k--; }
        this.found[k] = i;
      }
    }
    return n;
  }
}
