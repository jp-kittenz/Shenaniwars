import { clamp, hypot2, hypot3 } from '../core/math.js';
import { CONFIG } from '../core/config.js';

/** Deck lookup bin (m). */
const DECK_BIN = 64, DYN_BIN = 128;
/**
 * What a height query asks and answers: x, z, the highest deck that counts, the height found; and x, z of a slope.
 * Fractional numbers handed from one function to another are boxed, 12 bytes each, and this is asked tens of thousands
 * of times a second: they go through here instead. (vehicle.js, whose wheels ask most, fills it and calls _ground and
 * _normal itself: height(), driveHeight() and normal() are too much for the compiler to take into so long a function.)
 */
export const IO = new Float64Array(6);

/** A deck laid over the ground: a bridge, a pier, a ship's deck, a gangway, the ramp of an aircraft. One shape for all. */
export class Deck {
  /** @param {Record<string, any>} o the fields that differ from a deck laid nowhere */
  constructor(o) {
    this.alive = !!o.alive;
    /** Centre, cosine and sine of its heading, half width, half length, height at its two ends, sideways slope. */
    this.x = o.x || 0; this.z = o.z || 0; this.c = o.c ?? 1; this.s = o.s || 0; this.hw = o.hw || 0; this.hl = o.hl || 0;
    this.y0 = o.y0 || 0; this.y1 = o.y1 || 0; this.crossSlope = 0;
    this.minX = o.minX || 0; this.maxX = o.maxX || 0; this.minZ = o.minZ || 0; this.maxZ = o.maxZ || 0;
    /** What it moves with (undefined: it stands), what it is part of. */
    this.group = o.group; this.ship = o.ship; this.kind = o.kind; this.building = o.building;
    /** Its place in the ship's own frame. */
    this.lx = o.lx || 0; this.lz = o.lz || 0; this.ly0 = o.ly0 || 0; this.ly1 = o.ly1 || 0;
  }
}

/** Height of a standing deck at (x, z), or -Infinity off it. */
export function deckY(d, x, z) {
  if (!d.alive || !(d.hl > 0) || x < d.minX || x > d.maxX || z < d.minZ || z > d.maxZ) return -Infinity;
  const dx = x - d.x, dz = z - d.z;
  const lx = dx * d.c - dz * d.s, lz = dx * d.s + dz * d.c;
  if (Math.abs(lx) > d.hw || Math.abs(lz) > d.hl) return -Infinity;
  return d.y0 + (d.y1 - d.y0) * (lz / d.hl * 0.5 + 0.5) + lx * d.crossSlope;
}

/** Ground cover kinds (Terrain.surf). */
export const SURF = { NONE: 0, CONCRETE: 1, STREET: 2, WHEAT: 3, GREEN: 4, PLOUGHED: 5, GRAVEL: 6, DITCH: 7, FOREST: 8, MUD: 9 };

/**
 * Heightmap terrain. Pure data + sampling; rendering and collision are built
 * from it by the chunk manager and physics system respectively.
 */
export class Terrain {
  /**
   * @param {number} size world edge length in metres (centred on origin)
   * @param {number} res  metres per sample
   */
  constructor(size, res) {
    this.size = size;
    this.half = size / 2;
    /** Half the sea's edge (CONFIG.world.seaSize): beyond the grid (half) the seabed is the grid edge's, flat. */
    this.seaHalf = Math.max(this.half, (CONFIG.world.seaSize || size) / 2);
    this.res = res;
    this.n = Math.round(size / res) + 1;
    this.heights = new Float32Array(this.n * this.n);
    /** 0..255 road blend weight per sample (used for colouring + prop exclusion). */
    this.road = new Uint8Array(this.n * this.n);
    /** 0..255 paved surface (runways). */
    this.paved = new Uint8Array(this.n * this.n);
    /** Ground cover per sample (SURF.*): concrete, streets, crops, gravel, ditches, forest floor. */
    this.surf = new Uint8Array(this.n * this.n);
    /**
     * Bridge decks laid over the heightfield (axis-aligned in their own
     * frame): vehicles and soldiers sample them through height(); rendering,
     * physics and navigation use baseHeight(). `alive` drops with the bridge.
     * @type {{x:number, z:number, c:number, s:number, hw:number, hl:number, y0:number, y1:number, alive:boolean, minX:number, maxX:number, minZ:number, maxZ:number}[]}
     */
    this.decks = [];
    /** @type {any} */
    /** Bumped whenever a moving deck is placed (its grid is rebuilt at the next query). */
    this.deckEpoch = 0; this._dynEpoch = -1;
    this.hitDeck = null;
    this._binnedLen = -1; this._bn = 0; /** @type {any[]} */ this._bins = []; /** @type {any[]} */ this._dynDecks = [];
    /** @type {any[][]|null} */ this._dynBins = null; /** @type {any} */ this._dynN = null; /** @type {any} */ this._dynTouched = null; this._dynT = 0; this._dn = 0;
  }

  /** Ground height including standing bridge decks. */
  height(x, z) {
    IO[0] = x; IO[1] = z; IO[2] = Infinity;
    this._ground(false);
    return IO[3];
  }

  /**
   * Ground under a wheel: the drawn surface (craters, trench cuts), held within ±0.3 m of the surface the vehicle
   * physics collides with (the heightfield as built; craters and trenches are not pressed into it). A wheel that
   * read the full 0.9 m crater bowl hung in the air while the hull sat on the original surface: no traction, a dead
   * stop — the largest share of "stuck" vehicles. Bridge decks as height().
   * (yMax: decks higher than this are a deckhead overhead, not ground: a vehicle in a ship's dock under her flight deck)
   */
  driveHeight(x, z, yMax = Infinity) {
    IO[0] = x; IO[1] = z; IO[2] = yMax;
    this._ground(true);
    return IO[3];
  }

  /** Snapshot of the heightfield the physics collider was built from (see driveHeight). */
  freezePhysics() { this.physH = this.heights.slice(); }

  /** height() and driveHeight() (`drive`), asked and answered in IO. */
  _ground(drive) {
    const x = IO[0], z = IO[1], yMax = IO[2], n = this.n;
    // (baseHeight, and the same on the surface the physics collides with)
    const fx = clamp((x + this.half) / this.res, 0, n - 1.001), fz = clamp((z + this.half) / this.res, 0, n - 1.001);
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, k = iz * n + ix;
    const H = this.heights, a = H[k], b = H[k + 1], c = H[k + n], d = H[k + n + 1];
    let best = a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
    if (drive) {
      const P = this.physH;
      if (P) {
        const pa = P[k], pb = P[k + 1], pc = P[k + n], pd = P[k + n + 1];
        const hp = pa + (pb - pa) * tx + (pc - pa) * tz + (pa - pb - pc + pd) * tx * tz;
        best = clamp(best, hp - 0.3, hp + 0.3);
      }
    }
    // (every height query of every soldier, wheel and shell comes through here: the fixed decks — bridges, piers,
    // passages — are looked up in a 64 m bin)
    if (this._binnedLen !== this.decks.length) this._binDecks();
    const bx = ((x + this.half) / DECK_BIN) | 0, bz = ((z + this.half) / DECK_BIN) | 0;
    const L = bx >= 0 && bz >= 0 && bx < this._bn && bz < this._bn ? this._bins[bz * this._bn + bx] : null;
    // (the highest one at or under yMax: a pier under a carrier's overhanging flight deck is not the ground of the
    // aircraft parked on it)
    let hit = null;
    if (L) for (let i = 0; i < L.length; i++) { const y = deckY(L[i], x, z); if (y > best && y <= yMax) { best = y; hit = L[i]; } }
    // moving decks (ships, gangways, aircraft ramps) in a coarse grid rebuilt whenever one of them has been placed
    // (deckEpoch): a hundred of them were tested by every query of every wheel, soldier and shell
    if (this._dynEpoch !== this.deckEpoch) this._binDyn();
    const dx = ((x + this.seaHalf) / DYN_BIN) | 0, dz = ((z + this.seaHalf) / DYN_BIN) | 0;
    if (dx >= 0 && dz >= 0 && dx < this._dn && dz < this._dn) {
      const q = dz * this._dn + dx, m = this._dynN[q];
      if (m > 0) { const D = this._dynBins[q]; for (let i = 0; i < m; i++) { const y = deckY(D[i], x, z); if (y > best && y <= yMax) { best = y; hit = D[i]; } } }
    }
    // (the deck the last query stood on: a wheel on a moving ship's deck grips the deck's own motion)
    this.hitDeck = hit;
    IO[3] = best;
  }

  /** (over the whole sea, not just the map: ships' decks out there are stood on too) */
  _binDyn() {
    this._dynEpoch = this.deckEpoch;
    const nb = this._dn = Math.ceil(2 * this.seaHalf / DYN_BIN);
    // (how many are in each bin is counted apart: emptying a list by its length throws its memory away, every frame)
    if (!this._dynBins) { this._dynBins = []; for (let i = 0; i < nb * nb; i++) this._dynBins.push([]); this._dynN = new Int32Array(nb * nb); this._dynTouched = new Int32Array(nb * nb); }
    const B = this._dynBins, N = this._dynN, T = this._dynTouched;
    for (let i = 0; i < this._dynT; i++) N[T[i]] = 0;
    let touched = 0;
    const D = this._dynDecks;
    for (let i = 0; i < D.length; i++) {
      const d = D[i];
      if (!(d.hl > 0) || !(d.maxX >= d.minX) || !(d.maxZ >= d.minZ)) continue;
      const x0 = Math.max(0, ((d.minX + this.seaHalf) / DYN_BIN) | 0), x1 = Math.min(nb - 1, ((d.maxX + this.seaHalf) / DYN_BIN) | 0);
      const z0 = Math.max(0, ((d.minZ + this.seaHalf) / DYN_BIN) | 0), z1 = Math.min(nb - 1, ((d.maxZ + this.seaHalf) / DYN_BIN) | 0);
      for (let bz = z0; bz <= z1; bz++) for (let bx = x0; bx <= x1; bx++) { const k = bz * nb + bx; if (N[k] === 0) T[touched++] = k; B[k][N[k]++] = d; }
    }
    this._dynT = touched;
  }

  _binDecks() {
    this._dynEpoch = -1;
    this._binnedLen = this.decks.length;
    const nb = this._bn = Math.ceil(this.size / DECK_BIN);
    this._bins = new Array(nb * nb).fill(null);
    this._dynDecks = [];
    for (const d of this.decks) {
      // aircraft ramps and holds move with their aircraft (vehicles.js _updateDecks): not binned
      if (d.group !== undefined) { this._dynDecks.push(d); continue; }
      const x0 = Math.max(0, ((d.minX + this.half) / DECK_BIN) | 0), x1 = Math.min(nb - 1, ((d.maxX + this.half) / DECK_BIN) | 0);
      const z0 = Math.max(0, ((d.minZ + this.half) / DECK_BIN) | 0), z1 = Math.min(nb - 1, ((d.maxZ + this.half) / DECK_BIN) | 0);
      for (let bz = z0; bz <= z1; bz++) for (let bx = x0; bx <= x1; bx++) { const k = bz * nb + bx; (this._bins[k] || (this._bins[k] = [])).push(d); }
    }
  }

  /** The standing deck under (x, z) (bridge, a parked aircraft's ramp or hold floor), or null. */
  deckAt(x, z, yMax = Infinity) {
    IO[0] = x; IO[1] = z; IO[2] = yMax;
    return this._deckAt();
  }

  _deckAt() {
    const x = IO[0], z = IO[1], yMax = IO[2];
    // (every soldier asks this each step: the same bins as _decked, not a walk over every deck on the map)
    if (this._binnedLen !== this.decks.length) this._binDecks();
    if (this._dynEpoch !== this.deckEpoch) this._binDyn();
    let best = null, by = -1e9;
    const bx = ((x + this.half) / DECK_BIN) | 0, bz = ((z + this.half) / DECK_BIN) | 0;
    const L = bx >= 0 && bz >= 0 && bx < this._bn && bz < this._bn ? this._bins[bz * this._bn + bx] : null;
    if (L) for (let i = 0; i < L.length; i++) { const y = deckY(L[i], x, z); if (y > by && y <= yMax) { by = y; best = L[i]; } }
    const dx = ((x + this.seaHalf) / DYN_BIN) | 0, dz = ((z + this.seaHalf) / DYN_BIN) | 0;
    if (dx >= 0 && dz >= 0 && dx < this._dn && dz < this._dn) {
      const q = dz * this._dn + dx, m = this._dynN[q], D = this._dynBins[q];
      for (let i = 0; i < m; i++) { const y = deckY(D[i], x, z); if (y > by && y <= yMax) { by = y; best = D[i]; } }
    }
    return best;
  }

  /** Is (x, z) under a fixed deck (a bridge, a pier: not a ship's or an aircraft's)? */
  bridgedAt(x, z) {
    if (this._binnedLen !== this.decks.length) this._binDecks();
    const bx = ((x + this.half) / DECK_BIN) | 0, bz = ((z + this.half) / DECK_BIN) | 0;
    const L = bx >= 0 && bz >= 0 && bx < this._bn && bz < this._bn ? this._bins[bz * this._bn + bx] : null;
    if (L) for (let i = 0; i < L.length; i++) if (deckY(L[i], x, z) > -1e8) return true;
    return false;
  }

  /** Bilinear heightfield sample (no bridges). */
  baseHeight(x, z) {
    const n = this.n;
    const fx = clamp((x + this.half) / this.res, 0, n - 1.001);
    const fz = clamp((z + this.half) / this.res, 0, n - 1.001);
    const ix = fx | 0, iz = fz | 0;
    const tx = fx - ix, tz = fz - iz;
    const i = iz * n + ix;
    const h = this.heights;
    const a = h[i], b = h[i + 1], c = h[i + n], d = h[i + n + 1];
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }

  /**
   * Surface normal via central differences.
   * @param {{x:number,y:number,z:number}} out
   * @param {boolean} [base] ignore bridge decks
   */
  normal(x, z, out, base = false, drive = false) {
    IO[4] = x; IO[5] = z;
    this._normal(out, base, drive);
    return out;
  }

  _normal(out, base, drive) {
    const e = this.res, x = IO[4], z = IO[5];
    let dx = 0, dz = 0;
    if (base) {
      dx = this.baseHeight(x + e, z) - this.baseHeight(x - e, z);
      dz = this.baseHeight(x, z + e) - this.baseHeight(x, z - e);
    } else {
      IO[2] = Infinity;
      IO[0] = x + e; IO[1] = z; this._ground(drive); dx = IO[3];
      IO[0] = x - e; this._ground(drive); dx -= IO[3];
      IO[0] = x; IO[1] = z + e; this._ground(drive); dz = IO[3];
      IO[1] = z - e; this._ground(drive); dz -= IO[3];
    }
    const inv = 1 / hypot3(dx, 2 * e, dz);
    out.x = -dx * inv; out.y = 2 * e * inv; out.z = -dz * inv;
  }

  /** Slope as rise/run (0 = flat, 1 = 45°). */
  slope(x, z) {
    const e = this.res;
    const dx = this.height(x + e, z) - this.height(x - e, z);
    const dz = this.height(x, z + e) - this.height(x, z - e);
    return hypot2(dx, dz) / (2 * e);
  }

  surfAt(x, z) {
    const ix = clamp(Math.round((x + this.half) / this.res), 0, this.n - 1);
    const iz = clamp(Math.round((z + this.half) / this.res), 0, this.n - 1);
    return this.surf[iz * this.n + ix];
  }

  pavedAt(x, z) {
    const ix = clamp(Math.round((x + this.half) / this.res), 0, this.n - 1);
    const iz = clamp(Math.round((z + this.half) / this.res), 0, this.n - 1);
    return this.paved[iz * this.n + ix] / 255;
  }

  roadAt(x, z) {
    const ix = clamp(Math.round((x + this.half) / this.res), 0, this.n - 1);
    const iz = clamp(Math.round((z + this.half) / this.res), 0, this.n - 1);
    return this.road[iz * this.n + ix] / 255;
  }

  inBounds(x, z, margin = 0) {
    const m = this.half - margin;
    return x > -m && x < m && z > -m && z < m;
  }

  /** Inside the sea (the world's edge: ships, swimmers and boats may go anywhere in it). */
  inSea(x, z, margin = 0) {
    const m = this.seaHalf - margin;
    return x > -m && x < m && z > -m && z < m;
  }
}
