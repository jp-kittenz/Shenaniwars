import { CONFIG } from '../core/config.js';
import { clamp, hypot2 } from '../core/math.js';
import { K, buildingParts, buildingPortals } from '../world/buildings.js';

const MAX_PATH_POINTS = 48;
const SQRT2 = Math.SQRT2;
/** Vehicle route cost added per trench cell (see markTrench). */
const TRENCH_COST_V = 14;
/** Navigation regions: REG×REG cells (32 m) with connectivity between neighbours, for corridor-restricted search. */
const REG = 16, REG_BITS = 4;
/** Components per region tracked by the coarse route (more pieces merge into the last). */
const RCOMP = 16;
/** Bytes kept for each border between two regions: how many pairs of components meet there, then the pairs. */
const JOINT = REG + 1;
/**
 * Long routes are searched a hop at a time: the fine search runs to a point HOP regions (≈ 500 m) along the coarse
 * route and returns that as a partial path; the agent asks for the next hop before reaching its end. On the 8 km²
 * island a single 2–3 km search ran out of its 40 000-cell budget, then a 60 000-cell retry ran out too (10–35 ms
 * a search, every few seconds per moving squad).
 */
const HOP = 18;
/** Cells across one square of the watched layer (setWatched). */
const WATCH_BITS = 3, WATCH_CELL = 1 << WATCH_BITS;
/** The 8 neighbours in search order (dz −1..1 outer, dx −1..1 inner). */
const NDX = [-1, 0, 1, -1, 1, -1, 0, 1], NDZ = [-1, -1, -1, 0, 0, 1, 1, 1];
/** Searches longer than this (cells, Chebyshev) are routed through the region graph first. */
const LONG = 48;
/**
 * The time a frame gives to path searches grows with the wait of the oldest request: by its base (CONFIG.ai.pathBudgetMs)
 * for every PATH_WAIT seconds, up to PATH_RUSH times the base.
 */
const PATH_WAIT = 0.25, PATH_RUSH = 4;
/** Props that infantry cannot walk through (others are stepped around by push-out alone). */
const INFANTRY_BLOCK = new Set(['wall', 'container', 'silo', 'fueltank', 'tankwreck', 'truckwreck', 'crane', 'samsite', 'tractor', 'harvester', 'well', 'carwreck', 'car', 'radar']);
/** Props that block neither layer. */
const NO_NAV = new Set(['bush']);
/**
 * Lamp posts and flood-light poles: solid (an indestructible pole stopped a hull dead, over and over: the largest
 * single cause of stuck vehicles in the bases), so the vehicle layer routes round them with a kerbside margin;
 * infantry walk past them.
 */
const POLES = new Set(['streetlight', 'pole']);
/** Kerbside clutter (parked cars, wrecks, benches): a tighter vehicle margin so streets stay drivable. */
const KERBSIDE = new Set(['car', 'carwreck', 'bench', 'debris']);
/** Props vehicles simply drive through (they are crushed). */
const CRUSHABLE = new Set(['fence', 'crate']);
/**
 * Vehicle path cost added per cell by clearance (cells to the nearest static vehicle obstacle, capped at 3):
 * routes run down the middle of streets, gates and gaps instead of skimming walls, so a hull following the
 * path has room to turn without clipping the corner it is rounding.
 */
const CLR_PEN = [0, 1.6, 0.55, 0];

/**
 * Per-agent navigation scratch state. Paths are written into a preallocated
 * typed array so repathing never allocates.
 */
export class NavState {
  constructor() {
    this.path = new Float32Array(MAX_PATH_POINTS * 2);
    this.len = 0;
    this.idx = 0;
    this.pending = false;
    this.failed = false;
    /** The last search ran out of budget or was cut off: the path ends short of the target (not an arrival). */
    this.partial = false;
    /** The path is one hop of a long route (navigation HOP): the next hop is asked for before its end. */
    this.hop = false;
    this.sx = 0; this.sz = 0; this.tx = 0; this.tz = 0;
    /** When it was asked for (game time). */
    this.asked = 0;
    this.vehicle = false;
    /** Dynamic-obstacle key of the vehicle this path is for (its own parked footprint is ignored), or -1. */
    this.ignore = -1;
    /** Side of the vehicle this path is for (its danger layer: verified enemy AT killzones), or -1. */
    this.team = -1;
    /** Logistics traffic (OST): routes also pay the side's frontline penalty (contested / breach cells). */
    this.logistics = false;
    /** Goes round where the enemy would see him (setWatched). */
    this.quiet = false;
  }
  clear() { this.len = 0; this.idx = 0; this.failed = false; this.partial = false; this.hop = false; }
  get done() { return this.idx >= this.len; }
}

/**
 * Automatically generated navigation grid covering the whole map, with
 * separate walkability layers for infantry and ground vehicles, budgeted A*
 * and string-pulled paths.
 */
export class NavigationSystem {
  /** @param {import('../world/map-generator.js').GameMap} map */
  constructor(map) {
    const { size, navCell, waterLevel } = CONFIG.world;
    this.terrain = map.terrain;
    /** Game time (set each frame by the game; the route cache's clock). */
    this.now = 0;
    this.cell = navCell;
    this.n = Math.round(size / navCell);
    this.half = size / 2;
    const count = this.n * this.n;
    this.terrainI = new Uint8Array(count);
    this.terrainV = new Uint8Array(count);
    this.propI = new Uint8Array(count);
    this.propV = new Uint8Array(count);
    this.cost = new Float32Array(count);
    /** Milestone 5: wadeable littoral cells (surf and shallow shelf, ≤ 1.6 m deep for infantry). */
    this.littoral = new Uint8Array(count);
    /** Milestone 5: trench cells (sub-cell waypoint layer at −1.4 m): cheaper for infantry, who keep inside them. */
    this.trench = new Uint8Array(count);
    this.costV = new Float32Array(count);

    // A* scratch (allocated once).
    // Per cell: g, the step it was reached by (index into NDX/NDZ; 255 = the start) and a search stamp (search × 2,
    // +1 once closed). The open list keeps its f values itself, sized by the search budget (60 000 expansions × 8
    // pushes), not by the map: 33 MB → 4 MB, and the per-cell f / from / closed arrays went too (~70 MB on the 5 km grid).
    this._g = new Float32Array(count);
    this._from = new Uint8Array(count);
    this._stamp = new Uint32Array(count);
    this._search = 0;
    /** Whether the last findPath() returned a partial path. */
    this._partial = false;
    this._heap = new Int32Array(1 << 19);
    this._heapF = new Float32Array(1 << 19);
    this._heapLen = 0;
    this._cells = new Int32Array(4096);
    /** @type {NavState[]} */
    this._queue = [];
    /** The request being searched, over several frames if need be (update). @type {any} */
    this._run = { nav: null, job: null, again: 0, key: 0, own: null, tgt: null };

    const t = this.terrain, n = this.n;
    for (let cz = 0; cz < n; cz++) {
      for (let cx = 0; cx < n; cx++) {
        const i = cz * n + cx;
        const x = this.cx(cx), z = this.cx(cz);
        const h = t.baseHeight(x, z);
        const s = Math.max(
          Math.abs(h - t.baseHeight(x + navCell, z)), Math.abs(h - t.baseHeight(x - navCell, z)),
          Math.abs(h - t.baseHeight(x, z + navCell)), Math.abs(h - t.baseHeight(x, z - navCell))) / navCell;
        const border = cx < 2 || cz < 2 || cx >= n - 2 || cz >= n - 2;
        // Milestone 5 littoral layer: infantry wade the surf and the shallow shelf down to 1.6 m (slow, so routes keep
        // to dry land where they can); vehicles keep to dry ground (amphibious hulls swim where they are driven).
        this.terrainI[i] = border || h < waterLevel - 1.6 || s > 0.9 ? 1 : 0;
        if (h < waterLevel + 0.15) this.littoral[i] = 1;
        // Vehicles: nothing steeper than ~22°, and gentle ground / roads strongly preferred.
        this.terrainV[i] = border || h < waterLevel + 0.5 || s > 0.4 ? 1 : 0;
        const road = t.roadAt(x, z);
        this.cost[i] = 1 + s * 2.5 - road * 0.25 + (h < waterLevel + 0.15 ? 2.5 + (waterLevel - h) * 2 : 0);
        this.costV[i] = 1 + s * 14 - road * 0.6;
      }
    }
    /** Dynamic vehicle obstacles (parked / waiting vehicles, wrecks, recent jam spots): counts per cell. */
    this.dynV = new Uint8Array(count);
    /**
     * Per side: extra route cost for vehicles near verified enemy AT / armour positions (killzones from the side's
     * observations); planning detours round them when there is a reasonable way round.
     */
    this.dangerV = [new Uint8Array(count), new Uint8Array(count)];
    this._danger = [[], []];
    /** Side whose danger layer the current search uses (-1 none). */
    this._team = -1;
    /** Per side: frontline route penalty per frontline cell (logistics traffic), its grid size and cell ratio. */
    /** @type {(Float32Array | null)[]} */
    this._watched = [null, null]; this._watchN = 0; this._quiet = false;
    this.frontPen = [null, null]; this._frontN = 0; this._frontRatio = 50; this._logi = false;
    /** Per side: route cost round its own logged minefields (Milestone 3), for vehicles and infantry alike. */
    this.mineCost = [new Uint8Array(count), new Uint8Array(count)];
    /** Parked vehicles for infantry: their hulls (plus a step), so paths go round them, not into them. */
    this.dynI = new Uint8Array(count);
    /** @type {Map<number, {x:number, z:number, yaw:number, hx:number, hz:number, until:number}>} */
    this.dyn = new Map();
    /** Clearance of each cell from static vehicle obstacles (cells, capped at 3); see CLR_PEN. */
    this.clrV = new Uint8Array(count);
    this._clrReady = false;
    for (const p of map.props) this.stampProp(p, 1);
    /** Decks (bridge, piers, covered passages): cells made walkable over water / trenches. */
    this.deck = new Uint8Array(count);
    /** Doorways (true centre, normal, carve half-width) for threading infantry paths through the opening. */
    this.portals = [];
    /** Optional exact line test against the physical world (set by the game): (ax, az, bx, bz) => clear. */
    this.rayClear = null;
    /** Doorways carved through building walls for infantry. */
    this.carve = new Uint8Array(count);
    for (const b of map.buildings || []) this.stampBuilding(b, 1);
    this._clearance(0, 0, this.n - 1, this.n - 1);
    this._clrReady = true;
    // Region graph (per layer): open flag + 4-neighbour links; recomputed lazily where the world changes.
    this.rn = Math.ceil(this.n / REG);
    const rc = this.rn * this.rn;
    this.regOpen = [new Uint8Array(rc), new Uint8Array(rc)];
    this.regLink = [new Uint8Array(rc), new Uint8Array(rc)]; // bits: 1 +x, 2 -x, 4 +z, 8 -z
    this.regDirty = new Uint8Array(rc).fill(1);
    /**
     * Per layer and cell: its connected component inside its region (1..RCOMP-1, 0 blocked). The coarse route runs
     * over (region, component) nodes, so it never threads a region whose two sides do not connect inside it (a
     * coastline, the river, a wall), which sent the fine search into dead ends and a full-map retry.
     */
    this.regLab = [new Uint8Array(count), new Uint8Array(count)];
    /**
     * Per layer, region and side (east, west, south, north): which component meets which across that border, each pair
     * once in the order of the cells ([count, pairs of 4 + 4 bits]; 255: to be looked up again, a region there changed).
     */
    this._joints = [new Uint8Array(rc * 4 * JOINT).fill(255), new Uint8Array(rc * 4 * JOINT).fill(255)];
    this._labStack = new Int32Array(REG * REG);
    this._labSize = new Int32Array(REG * REG + 1); this._labMap = new Uint8Array(REG * REG + 1);
    this._corr = new Uint32Array(rc);
    const rcn = rc * RCOMP;
    this._rg = new Float32Array(rcn); this._rf = new Float32Array(rcn); this._rfrom = new Int32Array(rcn);
    this._rstamp = new Uint32Array(rcn); this._rclosed = new Uint32Array(rcn); this._rsearch = 0;
    this._rheap = new Int32Array(rcn); this._rheapLen = 0;
    this._route = new Int32Array(4096); this._routeLen = 0; this._hopNode = -1;
    this.stats = { searches: 0, corridor: 0, partial: 0, failed: 0, crossWater: 0 };
    this._labelLandmasses(map, waterLevel);
  }

  /**
   * Landmasses: connected land (terrain above the waterline, plus decks: piers, the bridge), labelled once at
   * load. A path between different landmasses (the mainland and the island NOVEMBER) is refused at once
   * instead of searching the whole map; the planners send aircraft there instead. Ids: 0 water, 1.. land;
   * names: the largest is 'mainland', the one under the NOVEMBER objective 'island_november'.
   */
  _labelLandmasses(map, waterLevel) {
    const n = this.n, count = n * n, lab = (this.land = new Uint16Array(count));
    const q = new Int32Array(count), sizes = [0];
    for (let s = 0; s < count; s++) {
      if (lab[s] || (this.terrainI[s] && !this.deck[s] && this.terrain.baseHeight(this.cx(s % n), this.cx((s / n) | 0)) < waterLevel + 0.15)) continue;
      const id = sizes.length;
      let h = 0, t = 0, size = 0;
      q[t++] = s; lab[s] = id;
      while (h < t) {
        const c = q[h++]; size++;
        const x = c % n, z = (c / n) | 0;
        for (let k = 0; k < 4; k++) {
          const x2 = x + (k === 0 ? 1 : k === 1 ? -1 : 0), z2 = z + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (x2 < 0 || z2 < 0 || x2 >= n || z2 >= n) continue;
          const ni = z2 * n + x2;
          if (lab[ni]) continue;
          if (!this.deck[ni] && this.terrain.baseHeight(this.cx(x2), this.cx(z2)) < waterLevel + 0.15) continue;
          lab[ni] = id; q[t++] = ni;
        }
      }
      sizes.push(size);
      if (sizes.length > 60000) break;
    }
    let main = 1; for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[main]) main = i;
    /** @type {Record<number, string>} */
    this.landNames = { 0: 'water', [main]: 'mainland' };
    for (const f of map.flags || []) {
      const id = this.landmassAt(f.x, f.z);
      if (f.kind === 'island-november' && id !== main) this.landNames[id] = 'island_november';
      if (f.kind === 'island-papa' && id !== main) this.landNames[id] = 'island_papa';
      f.landmassId = this.landNames[id] || `landmass_${id}`;
    }
  }

  /** Landmass label at a point (0: water), from the nearest land cell within a few metres. */
  landmassAt(x, z) {
    const n = this.n, cx = this.toCell(x), cz = this.toCell(z);
    for (let r = 0; r <= 3; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const x2 = cx + dx, z2 = cz + dz;
      if (x2 < 0 || z2 < 0 || x2 >= n || z2 >= n) continue;
      const id = this.land[z2 * n + x2];
      if (id) return id;
    }
    return 0;
  }

  /** Can one walk / drive between the two points without crossing open water? */
  sameLandmass(ax, az, bx, bz) {
    const a = this.landmassAt(ax, az), b = this.landmassAt(bx, bz);
    return a === 0 || b === 0 || a === b;
  }

  /** Marks the regions touched by a change around (x, z) within r metres for recomputation. */
  _dirty(x, z, r) {
    if (!this.regDirty) return;
    const c0x = this.toCell(x - r), c1x = this.toCell(x + r), c0z = this.toCell(z - r), c1z = this.toCell(z + r);
    for (let rz = Math.floor(c0z / REG); rz <= Math.floor(c1z / REG); rz++) {
      for (let rx = Math.floor(c0x / REG); rx <= Math.floor(c1x / REG); rx++) {
        for (let k = 0; k < 5; k++) {
          const x2 = rx + (k === 1 ? 1 : k === 2 ? -1 : 0), z2 = rz + (k === 3 ? 1 : k === 4 ? -1 : 0);
          if (x2 >= 0 && z2 >= 0 && x2 < this.rn && z2 < this.rn) this.regDirty[z2 * this.rn + x2] = 1;
        }
      }
    }
  }

  /** Recomputes open flags and links of a region for both layers. */
  _region(ri) {
    this.regDirty[ri] = 0;
    const rn = this.rn, n = this.n, rx = ri % rn, rz = (ri / rn) | 0;
    const x0 = rx * REG, z0 = rz * REG, x1 = Math.min(n, x0 + REG), z1 = Math.min(n, z0 + REG);
    for (let layer = 0; layer < 2; layer++) {
      const veh = layer === 1;
      let free = 0, link = 0;
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) if (!this.blockedCell(z * n + x, veh)) free++;
      // A link exists when some border cell pair is walkable on both sides.
      if (x1 < n) for (let z = z0; z < z1; z++) if (!this.blockedCell(z * n + x1 - 1, veh) && !this.blockedCell(z * n + x1, veh)) { link |= 1; break; }
      if (x0 > 0) for (let z = z0; z < z1; z++) if (!this.blockedCell(z * n + x0, veh) && !this.blockedCell(z * n + x0 - 1, veh)) { link |= 2; break; }
      if (z1 < n) for (let x = x0; x < x1; x++) if (!this.blockedCell((z1 - 1) * n + x, veh) && !this.blockedCell(z1 * n + x, veh)) { link |= 4; break; }
      if (z0 > 0) for (let x = x0; x < x1; x++) if (!this.blockedCell(z0 * n + x, veh) && !this.blockedCell((z0 - 1) * n + x, veh)) { link |= 8; break; }
      this.regOpen[layer][ri] = free > 0 ? 1 : 0;
      this.regLink[layer][ri] = link;
      // (what meets across its borders, seen from either side, is no longer known)
      const J = this._joints[layer];
      for (let d = 0; d < 4; d++) J[(ri * 4 + d) * JOINT] = 255;
      if (rx + 1 < rn) J[((ri + 1) * 4 + 1) * JOINT] = 255;
      if (rx > 0) J[(ri - 1) * 4 * JOINT] = 255;
      if (rz + 1 < rn) J[((ri + rn) * 4 + 3) * JOINT] = 255;
      if (rz > 0) J[((ri - rn) * 4 + 2) * JOINT] = 255;
      // components (4-connected: the fine search's diagonal moves need both side cells free, so they join nothing more)
      const lab = this.regLab[layer], st = this._labStack, size = this._labSize, map = this._labMap;
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) lab[z * n + x] = 0;
      let comp = 0;
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
        const i0 = z * n + x;
        if (lab[i0] !== 0 || this.blockedCell(i0, veh)) continue;
        comp++; // (≤ 128 in a 16 × 16 region)
        let sp = 0, cnt = 1; st[sp++] = i0; lab[i0] = comp;
        while (sp > 0) {
          const i = st[--sp], cz = (i / n) | 0, cx = i - cz * n;
          if (cx + 1 < x1 && lab[i + 1] === 0 && !this.blockedCell(i + 1, veh)) { lab[i + 1] = comp; st[sp++] = i + 1; cnt++; }
          if (cx - 1 >= x0 && lab[i - 1] === 0 && !this.blockedCell(i - 1, veh)) { lab[i - 1] = comp; st[sp++] = i - 1; cnt++; }
          if (cz + 1 < z1 && lab[i + n] === 0 && !this.blockedCell(i + n, veh)) { lab[i + n] = comp; st[sp++] = i + n; cnt++; }
          if (cz - 1 >= z0 && lab[i - n] === 0 && !this.blockedCell(i - n, veh)) { lab[i - n] = comp; st[sp++] = i - n; cnt++; }
        }
        size[comp] = cnt;
      }
      // More pieces than the coarse graph tracks (a block of closed rooms): the largest keep a node, the smallest
      // pockets get none (routes into them are searched without a corridor) — never merged, which would join them.
      if (comp >= RCOMP) {
        for (let c = 1; c <= comp; c++) map[c] = 0;
        for (let k = 1; k < RCOMP; k++) {
          let best = 0, bs = 0;
          for (let c = 1; c <= comp; c++) if (map[c] === 0 && size[c] > bs) { bs = size[c]; best = c; }
          if (!best) break;
          map[best] = k;
        }
        for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) { const i = z * n + x; if (lab[i]) lab[i] = map[lab[i]]; }
      }
    }
  }

  /** Looks up which components meet across side `d` of region `ri` (_joints). @param {number} ri @param {number} d @param {number} layer */
  _joint(ri, d, layer) {
    const n = this.n, rn = this.rn, lab = this.regLab[layer], J = this._joints[layer], at = (ri * 4 + d) * JOINT;
    const x0 = (ri % rn) * REG, z0 = ((ri / rn) | 0) * REG, x1 = Math.min(n, x0 + REG), z1 = Math.min(n, z0 + REG);
    const along = d < 2 ? z1 - z0 : x1 - x0;
    let m = 0;
    for (let k = 0; k < along; k++) {
      const a = d === 0 ? (z0 + k) * n + x1 - 1 : d === 1 ? (z0 + k) * n + x0 : d === 2 ? (z1 - 1) * n + x0 + k : z0 * n + x0 + k;
      const c1 = lab[a], c2 = c1 === 0 ? 0 : lab[d === 0 ? a + 1 : d === 1 ? a - 1 : d === 2 ? a + n : a - n];
      if (c2 === 0) continue;
      const pair = c1 << 4 | c2;
      let j = 1;
      while (j <= m && J[at + j] !== pair) j++;
      if (j > m) J[at + ++m] = pair;
    }
    J[at] = m;
  }

  /**
   * Coarse A* over regions; marks the corridor (route regions and their
   * neighbours) with the current search stamp. Returns false if unreachable.
   */
  _corridor(sc, gc, vehicle) {
    const rn = this.rn, n = this.n, layer = vehicle ? 1 : 0, lab = this.regLab[layer];
    const rs = Math.floor((sc % n) / REG) + Math.floor(((sc / n) | 0) / REG) * rn;
    const rg = Math.floor((gc % n) / REG) + Math.floor(((gc / n) | 0) / REG) * rn;
    if (this.regDirty[rs]) this._region(rs);
    if (this.regDirty[rg]) this._region(rg);
    const cs = lab[sc], cg = lab[gc];
    if (cs === 0 || cg === 0) return false;
    const ns = rs * RCOMP + cs, ng0 = rg * RCOMP + cg;
    const search = ++this._rsearch, seenBy = this._quiet && this._team >= 0 ? this._watched[this._team] : null, wn = this._watchN;
    const g = this._rg, f = this._rf, from = this._rfrom, stamp = this._rstamp, closed = this._rclosed, heap = this._rheap, J = this._joints[layer];
    const gx = rg % rn, gz = (rg / rn) | 0;
    let len = 0;
    const push = (i) => {
      let k = len++; heap[k] = i;
      while (k > 0) { const p = (k - 1) >> 1; if (f[heap[p]] <= f[heap[k]]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; }
    };
    const pop = () => {
      const top = heap[0]; heap[0] = heap[--len];
      let k = 0;
      for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < len && f[heap[l]] < f[heap[m]]) m = l; if (r < len && f[heap[r]] < f[heap[m]]) m = r; if (m === k) break; const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m; }
      return top;
    };
    g[ns] = 0; f[ns] = 0; from[ns] = -1; stamp[ns] = search; push(ns);
    let found = false;
    while (len > 0 && len < heap.length - 64) {
      const cur = pop();
      if (cur === ng0) { found = true; break; }
      if (closed[cur] === search) continue;
      closed[cur] = search;
      const ri = (cur / RCOMP) | 0, comp = cur - ri * RCOMP, cx = ri % rn, cz = (ri / rn) | 0;
      for (let d = 0; d < 4; d++) {
        const x2 = cx + (d === 0 ? 1 : d === 1 ? -1 : 0), z2 = cz + (d === 2 ? 1 : d === 3 ? -1 : 0);
        if (x2 < 0 || z2 < 0 || x2 >= rn || z2 >= rn) continue;
        const r2 = z2 * rn + x2;
        if (this.regDirty[r2]) this._region(r2);
        // the components across the border that ours touches
        let at = (ri * 4 + d) * JOINT;
        if (J[at] === 255) this._joint(ri, d, layer);
        for (const end = at + J[at]; at < end;) {
          const pair = J[++at], c2 = pair & 15;
          if (pair >> 4 !== comp) continue;
          const ni = r2 * RCOMP + c2;
          if (closed[ni] === search) continue;
          const ng = g[cur] + 1 + (seenBy ? seenBy[(((z2 << REG_BITS) + (REG >> 1)) >> WATCH_BITS) * wn + (((x2 << REG_BITS) + (REG >> 1)) >> WATCH_BITS)] : 0);
          if (stamp[ni] === search && ng >= g[ni]) continue;
          stamp[ni] = search; g[ni] = ng; from[ni] = cur;
          f[ni] = ng + Math.abs(x2 - gx) + Math.abs(z2 - gz);
          push(ni);
        }
      }
    }
    if (!found) return false;
    // The route, start first; a long one is searched one hop at a time (the first HOP regions of it).
    const route = this._route;
    let rl = 0;
    for (let c = ng0; c !== -1 && rl < route.length; c = from[c]) route[rl++] = c;
    route.subarray(0, rl).reverse();
    const upto = rl > HOP + 2 ? HOP + 1 : rl;
    this._routeLen = rl; this._hopNode = rl > HOP + 2 ? route[HOP] : -1;
    // Corridor: route regions plus one ring around them.
    const corr = this._corr, mark = ++this._search; // shares the fine search stamp space
    for (let k = 0; k < upto; k++) {
      const ri = (route[k] / RCOMP) | 0, cx = ri % rn, cz = (ri / rn) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x2 = cx + dx, z2 = cz + dz;
        if (x2 >= 0 && z2 >= 0 && x2 < rn && z2 < rn) corr[z2 * rn + x2] = mark;
      }
    }
    this._corrMark = mark;
    return true;
  }

  /**
   * Whether a free cell lies in a pocket sealed inside its region (a closed room, a walled-in corner): its component
   * touches no free cell across the region's border. Small pockets ranked out of the coarse graph (label 0) count as
   * unknown (false).
   */
  _pocket(cell, vehicle) {
    const n = this.n, rn = this.rn, cz = (cell / n) | 0, cx = cell - cz * n, rx = (cx / REG) | 0, rz = (cz / REG) | 0, ri = rz * rn + rx;
    if (this.regDirty[ri]) this._region(ri);
    const lab = this.regLab[vehicle ? 1 : 0], c = lab[cell];
    if (c === 0) return false;
    const x0 = rx * REG, z0 = rz * REG, x1 = Math.min(n, x0 + REG), z1 = Math.min(n, z0 + REG);
    for (let z = z0; z < z1; z++) {
      if (x0 > 0 && lab[z * n + x0] === c && !this.blockedCell(z * n + x0 - 1, vehicle)) return false;
      if (x1 < n && lab[z * n + x1 - 1] === c && !this.blockedCell(z * n + x1, vehicle)) return false;
    }
    for (let x = x0; x < x1; x++) {
      if (z0 > 0 && lab[z0 * n + x] === c && !this.blockedCell((z0 - 1) * n + x, vehicle)) return false;
      if (z1 < n && lab[(z1 - 1) * n + x] === c && !this.blockedCell(z1 * n + x, vehicle)) return false;
    }
    return true;
  }

  /** The nearest free cell to `cell` (rings up to maxRing) outside its sealed pocket; -1 if none. */
  _outsidePocket(cell, vehicle, maxRing) {
    const n = this.n, lab = this.regLab[vehicle ? 1 : 0], c = lab[cell], cz = (cell / n) | 0, cx = cell - cz * n;
    const ri = ((cz / REG) | 0) * this.rn + ((cx / REG) | 0);
    for (let r = 1; r <= maxRing; r++) {
      let best = -1, bd = 1e9;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x2 = cx + dx, z2 = cz + dz;
        if (x2 < 0 || z2 < 0 || x2 >= n || z2 >= n) continue;
        const i = z2 * n + x2;
        if (this.blockedCell(i, vehicle)) continue;
        if (((z2 / REG) | 0) * this.rn + ((x2 / REG) | 0) === ri && lab[i] === c) continue;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** A free cell of a coarse route node (region, component), the nearest to the region's centre; -1 if none. */
  _nodeCell(node, vehicle) {
    const n = this.n, rn = this.rn, ri = (node / RCOMP) | 0, comp = node - ri * RCOMP, lab = this.regLab[vehicle ? 1 : 0];
    const x0 = (ri % rn) * REG, z0 = ((ri / rn) | 0) * REG, x1 = Math.min(n, x0 + REG), z1 = Math.min(n, z0 + REG);
    const mx = (x0 + x1 - 1) / 2, mz = (z0 + z1 - 1) / 2;
    let best = -1, bd = 1e9;
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
      const i = z * n + x;
      if (lab[i] !== comp) continue;
      const d = (x - mx) ** 2 + (z - mz) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /**
   * Building footprint in the navigation layers. Vehicles: the whole
   * footprint plus a margin. Infantry: the ground-floor walls and pillars of
   * the building's current damage state, with its doorways (exterior doors,
   * interior partition gaps) carved open, so agents can path inside. Decks
   * (bridge, piers, the covered part of a passage) open their cells over
   * water or trenches while they stand.
   * @param {import('../world/buildings.js').Building} b
   */
  stampBuilding(b, sign) {
    const n = this.n, c = Math.cos(b.rot), sn = Math.sin(b.rot);
    const r = hypot2(b.w, b.d) / 2 + 4;
    const c0x = this.toCell(b.x - r), c1x = this.toCell(b.x + r), c0z = this.toCell(b.z - r), c1z = this.toCell(b.z + r);
    const local = (cx, cz, out) => { const dx = this.cx(cx) - b.x, dz = this.cx(cz) - b.z; out.x = dx * c - dz * sn; out.z = dx * sn + dz * c; return out; };
    const L = { x: 0, z: 0 };
    if (b.deck || b.name === 'tunnel') {
      // Decks open their cells (both layers) while they stand; a tunnel's open stair wells are infantry-only.
      const on = b.state === 0;
      const ramp = b.name === 'tunnel' ? 10 : 0;
      for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
        local(cx, cz, L);
        if (Math.abs(L.x) > b.w / 2 - 0.4 || Math.abs(L.z) > b.d / 2 + (b.deck ? 1 : 0)) continue;
        const i = cz * n + cx;
        if (Math.abs(L.z) <= b.d / 2 - ramp) this.deck[i] = sign > 0 && on ? 1 : 0;
        else if (ramp > 0) this.propV[i] += sign;
      }
      this._dirty(b.x, b.z, r);
      if (this._clrReady) this._clearance(c0x, c0z, c1x, c1z);
      return;
    }
    // Ground markings and other flat structures: nothing to stamp.
    if (b.nonav) return;
    // Vehicles: the whole footprint plus a margin (watchtowers: their ladder sticks out at the back). Drive-in
    // garages: only their walls (with a margin), so vehicles can drive into the bays.
    const mz = b.roof === 'open' ? 4.6 : 2.4;
    if (!b.drive) for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
      local(cx, cz, L);
      if (Math.abs(L.x) - b.w / 2 < 2.4 && Math.abs(L.z) - b.d / 2 < mz) this.propV[cz * n + cx] += sign;
    }
    if (b.drive) {
      for (const p of buildingParts(b)) {
        if ((p.k !== K.WALL && p.k !== K.PILLAR) || p.y - p.hy > 1.5) continue;
        const reach = Math.max(p.hx, p.hz) + 2;
        const wx = b.x + p.x * c + p.z * sn, wz = b.z - p.x * sn + p.z * c;
        for (let cz = this.toCell(wz - reach); cz <= this.toCell(wz + reach); cz++) for (let cx = this.toCell(wx - reach); cx <= this.toCell(wx + reach); cx++) {
          local(cx, cz, L);
          const ex = Math.max(0, Math.abs(L.x - p.x) - p.hx), ez = Math.max(0, Math.abs(L.z - p.z) - p.hz);
          if (ex * ex + ez * ez < 1.3 * 1.3) this.propV[cz * n + cx] += sign;
        }
      }
    }
    // Infantry: the actual ground-floor walls and pillars of the current state, doorways carved open.
    // A cell is blocked when its centre lies within half a cell (projected on the wall's dominant axis) of the
    // wall: every column of cells along the wall then gets one, so the barrier has no gaps however a thin wall
    // falls between cell centres (at 0.6 m, whole walls lying ~1 m from the nearest centres went missing).
    const reachN = (this.cell / 2) * Math.max(Math.abs(c), Math.abs(sn)) + 0.05;
    const parts = buildingParts(b);
    for (const p of parts) {
      if ((p.k !== K.WALL && p.k !== K.PILLAR) || p.rx || p.rz) continue;
      if (p.y - p.hy > 1.2 || p.y + p.hy < 0.45) continue;
      const reach = Math.max(p.hx, p.hz) + 1.5;
      const wx = b.x + p.x * c + p.z * sn, wz = b.z - p.x * sn + p.z * c;
      for (let cz = this.toCell(wz - reach); cz <= this.toCell(wz + reach); cz++) for (let cx = this.toCell(wx - reach); cx <= this.toCell(wx + reach); cx++) {
        local(cx, cz, L);
        const ex = Math.max(0, Math.abs(L.x - p.x) - p.hx), ez = Math.max(0, Math.abs(L.z - p.z) - p.hz);
        if (ex * ex + ez * ez < reachN * reachN) this.propI[cz * n + cx] += sign;
      }
    }
    // Doorways: carve a passage at least two cells wide through the wall (a one-cell line would be
    // impassable on rotated buildings, where it runs diagonally and corner cutting is not allowed).
    if (sign < 0) this.portals = this.portals.filter((p) => p.b !== b.id);
    for (const pt of buildingPortals(b)) {
      // (a wide opening, a garage bay's door, is carved only within its own jambs: carved wider, it cut through the
      // front ends of the walls between the bays and paths ran bay-to-bay through them)
      const tx = -pt.nz, tz = pt.nx, halfT = Math.max(1.7, pt.w >= 5 ? pt.w / 2 - 1.1 : pt.w / 2 + 0.8), halfN = 2.2;
      const px = b.x + pt.x * c + pt.z * sn, pz = b.z - pt.x * sn + pt.z * c;
      // The true opening (world centre and normal): paths are threaded through it (see _threadDoors).
      if (sign > 0) this.portals.push({ b: b.id, x: px, z: pz, nx: pt.nx * c + pt.nz * sn, nz: -pt.nx * sn + pt.nz * c, hw: halfT });
      const reach = halfT + halfN;
      // Exterior doors open through their own wall only; partition doorways stay inside the outer walls
      // (a passage beside a side wall used to cut straight through that wall).
      const exterior = Math.abs(pt.z) > b.d / 2 - 0.5 || Math.abs(pt.x) > b.w / 2 - 0.5;
      for (let cz = this.toCell(pz - reach); cz <= this.toCell(pz + reach); cz++) for (let cx = this.toCell(px - reach); cx <= this.toCell(px + reach); cx++) {
        local(cx, cz, L);
        const dx = L.x - pt.x, dz = L.z - pt.z;
        if (Math.abs(dx * tx + dz * tz) >= halfT || Math.abs(dx * pt.nx + dz * pt.nz) >= halfN) continue;
        // Never through a perpendicular outer wall: along the door's own wall, stay within the footprint.
        // (keep clear of the whole band of cells that represents an outer wall: half a cell plus a margin)
        const inX = Math.abs(L.x) < b.w / 2 - 1.1, inZ = Math.abs(L.z) < b.d / 2 - 1.1;
        if (!exterior ? !(inX && inZ) : pt.nx === 0 ? !inX : !inZ) continue;
        this.carve[cz * n + cx] += sign;
      }
    }
    this._dirty(b.x, b.z, r);
    if (this._clrReady) this._clearance(c0x, c0z, c1x, c1z);
  }

  /** Cell index -> world coordinate of its centre. */
  cx(c) { return -this.half + (c + 0.5) * this.cell; }
  /**
   * Micro-MLP spatial memory (per side: danger, opportunity on a 23 × 23 sector grid). Infantry searches flagged by
   * the requester add +2.5 × danger and / or subtract up to 1.5 for opportunity (floored at a quarter of the base).
   */
  attachMemory(grids, sn) {
    this._mem = grids; this._memN = sn; this._memSec = sn * sn;
    this._memCol = new Uint8Array(this.n);
    for (let i = 0; i < this.n; i++) this._memCol[i] = Math.min(sn - 1, Math.floor((i * sn) / this.n));
    this._memD = false; this._memO = false;
  }

  _memCost(ni, n, c, base, mem, dOff, oOff, mcol, msn) {
    const sc = mcol[(ni / n) | 0] * msn + mcol[ni % n];
    if (dOff >= 0) c += 2.5 * Math.min(4, mem[dOff + sc]);
    if (oOff >= 0) c = Math.max(0.25 * base, c - Math.min(1.5, 0.35 * mem[oOff + sc]));
    return c;
  }

  toCell(v) { return clamp(Math.floor((v + this.half) / this.cell), 0, this.n - 1); }

  /**
   * Adds (+1) or removes (-1) a prop's footprint from the walkability layers.
   * @param {import('../world/map-generator.js').Prop} p
   */
  stampProp(p, sign) {
    if (NO_NAV.has(p.type)) return;
    const infantry = INFANTRY_BLOCK.has(p.type) || (p.type === 'rock' && p.r > 1.3);
    const reach = (p.r || Math.max(p.hx, p.hz)) + 3.5;
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    const c0x = this.toCell(p.x - reach), c1x = this.toCell(p.x + reach);
    const c0z = this.toCell(p.z - reach), c1z = this.toCell(p.z + reach);
    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        const dx = this.cx(cx) - p.x, dz = this.cx(cz) - p.z;
        let d;
        if (p.r > 0) d = hypot2(dx, dz) - p.r;
        else {
          const lx = Math.abs(dx * c - dz * s) - p.hx, lz = Math.abs(dx * s + dz * c) - p.hz;
          d = hypot2(Math.max(lx, 0), Math.max(lz, 0));
        }
        const i = cz * this.n + cx;
        if (infantry && d < 1.3) this.propI[i] += sign;
        if (d < (KERBSIDE.has(p.type) || POLES.has(p.type) ? 1.9 : 2.6) && !CRUSHABLE.has(p.type)) this.propV[i] += sign;
      }
    }
    this._dirty(p.x, p.z, reach);
    if (this._clrReady) this._clearance(c0x, c0z, c1x, c1z);
  }

  /** Static vehicle obstacle (terrain, water, props, buildings; not the dynamic layer). */
  _staticV(i) { return (this.terrainV[i] !== 0 && !this.deck[i]) || this.propV[i] !== 0; }

  /**
   * Recomputes vehicle clearance (Chebyshev distance in cells to a static obstacle, capped at 3) for a
   * window of cells and a 4-cell margin around it. Three in-place relaxation passes are exact up to the cap.
   */
  _clearance(c0x, c0z, c1x, c1z) {
    const n = this.n, clr = this.clrV;
    c0x = Math.max(0, c0x - 4); c0z = Math.max(0, c0z - 4); c1x = Math.min(n - 1, c1x + 4); c1z = Math.min(n - 1, c1z + 4);
    for (let z = c0z; z <= c1z; z++) for (let x = c0x; x <= c1x; x++) { const i = z * n + x; clr[i] = this._staticV(i) ? 0 : 3; }
    for (let pass = 0; pass < 3; pass++) {
      for (let z = c0z; z <= c1z; z++) {
        const z0 = Math.max(0, z - 1), z1 = Math.min(n - 1, z + 1);
        for (let x = c0x; x <= c1x; x++) {
          const i = z * n + x;
          let c = clr[i];
          if (c <= 1) continue;
          const x0 = Math.max(0, x - 1), x1 = Math.min(n - 1, x + 1);
          for (let zz = z0; zz <= z1; zz++) for (let xx = x0; xx <= x1; xx++) { const m = clr[zz * n + xx] + 1; if (m < c) c = m; }
          clr[i] = c;
        }
      }
    }
  }

  /**
   * Adds (sign +1) or removes (-1) an oriented rectangle (half extents hx × hz, obstacle margin included)
   * in the dynamic vehicle layer.
   */
  _stampDyn(x, z, yaw, hx, hz, sign, arr = this.dynV, quiet = false) {
    const n = this.n, c = Math.cos(yaw), s = Math.sin(yaw), r = hypot2(hx, hz);
    for (let cz = this.toCell(z - r); cz <= this.toCell(z + r); cz++) for (let cx = this.toCell(x - r); cx <= this.toCell(x + r); cx++) {
      const dx = this.cx(cx) - x, dz = this.cx(cz) - z;
      // Local frame: +z along the heading (sin yaw, cos yaw).
      if (Math.abs(dx * c - dz * s) > hx || Math.abs(dx * s + dz * c) > hz) continue;
      const i = cz * n + cx;
      arr[i] = Math.max(0, arr[i] + sign);
    }
    if (!quiet) this._dirty(x, z, r);
  }
  _stampDynI(o, sign, quiet = false) { if (o.ihx > 0) this._stampDyn(o.x, o.z, o.yaw, o.ihx, o.ihz, sign, this.dynI, quiet); }

  /** The parked vehicle whose infantry hull covers (x, z), or null. */
  _dynIAt(x, z) {
    for (const o of this.dyn.values()) {
      // (hx 0: canvas, not a hull somebody walks up to)
      if (!(o.ihx > 0) || o.hx === 0) continue;
      const dx = x - o.x, dz = z - o.z, c = Math.cos(o.yaw), s = Math.sin(o.yaw);
      if (Math.abs(dx * c - dz * s) <= o.ihx + this.cell && Math.abs(dx * s + dz * c) <= o.ihz + this.cell) return o;
    }
    return null;
  }

  /**
   * Places (or moves) a keyed dynamic obstacle for ground-vehicle planning: a parked or waiting vehicle, a
   * wreck, or a spot where a vehicle just jammed (with an expiry time). Re-stamps only when it moved.
   */
  setDyn(key, x, z, yaw, hx, hz, until = Infinity, ihx = 0, ihz = 0) {
    const o = this.dyn.get(key);
    if (o) {
      o.until = until;
      if (Math.abs(o.x - x) < 0.6 && Math.abs(o.z - z) < 0.6 && Math.abs(o.yaw - yaw) < 0.08 && o.hx === hx && o.hz === hz && o.ihx === ihx) return;
      this._stampDyn(o.x, o.z, o.yaw, o.hx, o.hz, -1); this._stampDynI(o, -1);
      o.x = x; o.z = z; o.yaw = yaw; o.hx = hx; o.hz = hz; o.ihx = ihx; o.ihz = ihz;
      this._stampDyn(x, z, yaw, hx, hz, 1); this._stampDynI(o, 1);
      return;
    }
    const n = { x, z, yaw, hx, hz, until, ihx, ihz };
    this.dyn.set(key, n);
    this._stampDyn(x, z, yaw, hx, hz, 1); this._stampDynI(n, 1);
  }
  clearDyn(key) {
    const o = this.dyn.get(key);
    if (!o) return;
    this._stampDyn(o.x, o.z, o.yaw, o.hx, o.hz, -1); this._stampDynI(o, -1);
    this.dyn.delete(key);
  }
  /**
   * Replaces side `team`'s danger layer with circles [x, z, r, x, z, r, ...] (verified AT / armour killzones):
   * +4 route cost per cell inside, so vehicle routes bend round them where a way round exists.
   */
  setDanger(team, circles, count) {
    const old = this._danger[team];
    // Most zones are where they were two seconds ago: those stay as they are, matched one for one. (Sixteen at most, 4
    // each: a cell never reaches 255, so taking one off and laying it again would leave what is there.)
    let kept = 0, same = 0;
    for (let k = 0; k < count; k++) for (let j = 0; j * 3 < old.length; j++) {
      if ((kept & (1 << j)) !== 0 || old[j * 3] !== circles[k * 3] || old[j * 3 + 1] !== circles[k * 3 + 1] || old[j * 3 + 2] !== circles[k * 3 + 2]) continue;
      kept |= 1 << j; same |= 1 << k; break;
    }
    for (let j = 0; j * 3 < old.length; j++) if ((kept & (1 << j)) === 0) this._stampDanger(team, old[j * 3], old[j * 3 + 1], old[j * 3 + 2], -4);
    for (let k = 0; k < count; k++) if ((same & (1 << k)) === 0) this._stampDanger(team, circles[k * 3], circles[k * 3 + 1], circles[k * 3 + 2], 4);
    old.length = 0;
    for (let k = 0; k < count * 3; k++) old.push(circles[k]);
  }

  /** @param {number} team @param {number} x @param {number} z @param {number} r @param {number} add */
  _stampDanger(team, x, z, r, add) {
    const L = this.dangerV[team], n = this.n, c0 = this.toCell(x - r), c1 = this.toCell(x + r), z1 = this.toCell(z + r), rr = r * r;
    for (let cz = this.toCell(z - r); cz <= z1; cz++) {
      const dz = this.cx(cz) - z, zz = dz * dz, row = cz * n;
      for (let cx = c0; cx <= c1; cx++) {
        const dx = this.cx(cx) - x;
        if (dx * dx + zz <= rr) L[row + cx] += add;
      }
    }
  }

  /**
   * Frontline penalty for logistics routes: one value per frontline cell (n × n cells of `ratio` nav cells each),
   * per side; the arrays are owned by the caller and refreshed in place.
   */
  setFrontPenalty(team, pen, n, ratio) { this.frontPen[team] = pen; this._frontN = n; this._frontRatio = ratio; }

  /**
   * Where the enemy would see men pass, per side: circles [x, z, r, weight, ...]. Only routes that ask for it (NavState.quiet,
   * a team that must not be seen) pay for it: up to `weight` more a cell in the middle, nothing at the rim.
   */
  setWatched(team, circles, count) {
    const c = WATCH_CELL, n = this._watchN || (this._watchN = Math.ceil(this.n / c)), size = this.cell * c, L = this._watched[team] || (this._watched[team] = new Float32Array(n * n));
    L.fill(0);
    for (let k = 0; k < count * 4; k += 4) {
      const x = circles[k], z = circles[k + 1], rad = circles[k + 2], w = circles[k + 3], at = (v) => clamp(Math.floor((v + this.half) / size), 0, n - 1);
      for (let cz = at(z - rad); cz <= at(z + rad); cz++) for (let cx = at(x - rad); cx <= at(x + rad); cx++) {
        const d = hypot2(-this.half + (cx + 0.5) * size - x, -this.half + (cz + 0.5) * size - z);
        if (d < rad) { const i = cz * n + cx; L[i] = Math.min(24, L[i] + w * (1 - d / rad)); }
      }
    }
  }

  /** What setWatched says of a place (0: nobody looks there). */
  watchedAt(team, x, z) {
    const L = this._watched[team];
    return L ? L[(this.toCell(z) >> WATCH_BITS) * this._watchN + (this.toCell(x) >> WATCH_BITS)] : 0;
  }

  /** Logs (sign 1) or clears (sign -1) a mine of `team` at (x, z): friendly routes pay +30 per cell within r. */
  stampMine(team, x, z, r, sign) {
    const L = this.mineCost[team];
    for (let cz = this.toCell(z - r); cz <= this.toCell(z + r); cz++) for (let cx = this.toCell(x - r); cx <= this.toCell(x + r); cx++) {
      const dx = this.cx(cx) - x, dz = this.cx(cz) - z;
      if (dx * dx + dz * dz > r * r) continue;
      const i = cz * this.n + cx;
      L[i] = Math.max(0, Math.min(255, L[i] + sign * 30));
    }
  }

  /** Drops expired dynamic obstacles (jam marks). */
  expireDyn(time) {
    for (const [k, o] of this.dyn) if (o.until < time) this.clearDyn(k);
  }

  /**
   * A trench passes through (x, z): infantry route cost there drops (they move inside the trench). Vehicles pay a
   * steep crossing cost (a 1.1 m-wide, 1.4 m-deep cut bellies wheels and drops tracks), so routes cross a belt only
   * where there is no reasonable way round, and string-pulled vehicle shortcuts never cut across one (lineClear).
   */
  markTrench(x, z) {
    const i = this.toCell(z) * this.n + this.toCell(x);
    if (i < 0 || i >= this.trench.length || this.trench[i]) return;
    this.trench[i] = 1;
    this.cost[i] = Math.max(0.55, this.cost[i] - 0.45);
    this.costV[i] += TRENCH_COST_V;
    this.stats.trenchCellsV = (this.stats.trenchCellsV || 0) + 1;
  }

  blockedCell(i, vehicle) {
    const water = vehicle ? this.terrainV[i] : this.terrainI[i];
    return vehicle ? ((water && !this.deck[i]) || this.propV[i] !== 0 || this.dynV[i] !== 0) : ((water && !this.deck[i]) || (this.propI[i] !== 0 && this.carve[i] === 0) || this.dynI[i] !== 0);
  }
  blocked(x, z, vehicle = false) {
    return this.blockedCell(this.toCell(z) * this.n + this.toCell(x), vehicle);
  }

  /** Straight-line walkability test, sampled every half cell. */
  lineClear(ax, az, bx, bz, vehicle, minClr = 0) {
    // Exact traversal of every cell the segment crosses (Amanatides-Woo). Passing through a cell corner
    // needs both side cells free: the same no-corner-cutting rule as the path search. Sampling the line every
    // metre let string-pulled paths slip between two diagonally touching wall cells, i.e. through the walls of
    // rotated buildings.
    const n = this.n, inv = 1 / this.cell;
    const x = (ax + this.half) * inv, z = (az + this.half) * inv;
    const ex = (bx + this.half) * inv, ez = (bz + this.half) * inv;
    let cx = clamp(Math.floor(x), 0, n - 1), cz = clamp(Math.floor(z), 0, n - 1);
    const tx = clamp(Math.floor(ex), 0, n - 1), tz = clamp(Math.floor(ez), 0, n - 1);
    const dx = ex - x, dz = ez - z, sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity, tdz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
    let tmx = dx > 0 ? (cx + 1 - x) * tdx : dx < 0 ? (x - cx) * tdx : Infinity;
    let tmz = dz > 0 ? (cz + 1 - z) * tdz : dz < 0 ? (z - cz) * tdz : Infinity;
    for (let guard = 0; (cx !== tx || cz !== tz) && guard < 4 * n; guard++) {
      if (Math.abs(tmx - tmz) < 1e-9) {
        if (this.blockedCell(cz * n + cx + sx, vehicle) || this.blockedCell((cz + sz) * n + cx, vehicle)) return false;
        if (minClr && (this.clrV[cz * n + cx + sx] < minClr || this.clrV[(cz + sz) * n + cx] < minClr)) return false;
        cx += sx; cz += sz; tmx += tdx; tmz += tdz;
      } else if (tmx < tmz) { cx += sx; tmx += tdx; } else { cz += sz; tmz += tdz; }
      if (cx < 0 || cz < 0 || cx >= n || cz >= n) return false;
      if (this.blockedCell(cz * n + cx, vehicle)) return false;
      if (vehicle && this.trench[cz * n + cx]) return false;
      if (minClr && this.clrV[cz * n + cx] < minClr) return false;
    }
    return true;
  }

  /** The free cell at the nearest doorway within 16 m in plain view of (x, z), on his side of it; -1 if none. */
  _visibleDoor(x, z, clear) {
    const n = this.n, near = [];
    for (const p of this.portals) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < 16 * 16) near.push([d, p]);
    }
    near.sort((a, b) => a[0] - b[0]);
    for (let k = 0; k < near.length && k < 5; k++) {
      const p = near[k][1], sd = (x - p.x) * p.nx + (z - p.z) * p.nz > 0 ? 1 : -1;
      if (!clear(x, z, p.x + p.nx * sd * 0.9, p.z + p.nz * sd * 0.9)) continue;
      for (const f of [1.2, 0.4, -0.4, -1.2, -2.2]) {
        const i = this.toCell(p.z + p.nz * sd * f) * n + this.toCell(p.x + p.nx * sd * f);
        if (!this.blockedCell(i, false)) return i;
      }
    }
    return -1;
  }

  /** Nearest free cell index by expanding rings, or -1. */
  nearestFree(x, z, vehicle, maxRing = 12) {
    const n = this.n, cx = this.toCell(x), cz = this.toCell(z);
    if (!this.blockedCell(cz * n + cx, vehicle)) return cz * n + cx;
    // Standing in a wall's band of cells (right beside a wall, inside or out): take the nearest free cell on the
    // same side of the real wall (physics ray), not one through it. (A man on foot also needs the way clear at knee
    // height: a ray through a window is no way out over its sill.)
    const clear = this.rayClear && ((ax, az, bx, bz) => this.rayClear(ax, az, bx, bz) && (vehicle || this.rayClear(ax, az, bx, bz, 0.72)));
    if (this.rayClear) {
      let rays = 0;
      for (let r = 1; r <= 2 && rays < 10; r++) {
        let best = -1, bestD = 1e9;
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x2 = cx + dx, z2 = cz + dz;
          if (x2 < 0 || z2 < 0 || x2 >= n || z2 >= n) continue;
          const i = z2 * n + x2, d = dx * dx + dz * dz;
          if (d >= bestD || this.blockedCell(i, vehicle) || rays >= 10) continue;
          rays++;
          if (!clear(x, z, this.cx(x2), this.cx(z2))) continue;
          bestD = d; best = i;
        }
        if (best >= 0) return best;
      }
      // In a narrow room every cell belongs to a wall's band: the way out is the doorway he can see, not the free
      // cell behind the wall he stands at.
      if (!vehicle) {
        const door = this._visibleDoor(x, z, clear);
        if (door >= 0) return door;
      }
    }
    for (let r = 1; r <= maxRing; r++) {
      let best = -1, bestD = 1e9;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x2 = cx + dx, z2 = cz + dz;
          if (x2 < 0 || z2 < 0 || x2 >= n || z2 >= n) continue;
          const i = z2 * n + x2;
          if (this.blockedCell(i, vehicle)) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) { bestD = d; best = i; }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /**
   * Queues an asynchronous path request; results land in `nav` within a few frames.
   * @param {NavState} nav
   */
  request(nav, sx, sz, tx, tz, vehicle = false) {
    nav.sx = sx; nav.sz = sz; nav.tx = tx; nav.tz = tz; nav.vehicle = vehicle;
    if (!nav.pending) {
      nav.pending = true;
      nav.asked = this.now;
      this._queue.push(nav);
    }
  }

  /**
   * Works on the queued requests, a slice of time a frame. A long search stops when the slice is used up and goes on in
   * the next frame where it left off (it used to run to its end: up to some tens of milliseconds in one frame); the
   * route is the one it would have found, a few frames later. When requests have to wait the slice grows, so that the
   * queue never falls behind the match.
   */
  update() {
    let budget = CONFIG.ai.pathsPerFrame;
    const t0 = performance.now(), ms = CONFIG.ai.pathBudgetMs, head = this._run.nav || this._queue[0];
    const wait = head ? this.now - head.asked : 0;
    const deadline = t0 + ms * Math.min(PATH_RUSH, 1 + Math.max(0, wait) / PATH_WAIT);
    let first = true;
    while (budget-- > 0 && (this._run.nav || this._queue.length) && (first || performance.now() < deadline)) {
      first = false;
      const W = this._run, fresh = !W.nav;
      if (fresh) this._open(/** @type {NavState} */ (this._queue.shift()));
      const nav = /** @type {NavState} */ (W.nav);
      this._enter(W, fresh);
      let len = -1;
      // MM1 path cache: squadmates and convoys asking for the same route within 4 s share one search.
      if (fresh) {
        W.key = this._cacheKey(W);
        len = this._cacheGet(W.key, nav.path);
        if (len >= 0) { this.stats.cacheHits = (this.stats.cacheHits || 0) + 1; budget++; }
      }
      const hit = len >= 0;
      if (!hit) len = this._slice(W, nav.path, deadline);
      this._leave(W, fresh);
      if (len < 0) { this.stats.paused = (this.stats.paused || 0) + 1; return; }
      if (!hit) this._cachePut(W.key, nav.path, len, this._partial ? (this._hop ? 2 : 1) : 0);
      W.nav = null;
      nav.len = len;
      nav.idx = 0;
      nav.failed = nav.len === 0;
      nav.partial = this._partial && nav.len > 0;
      nav.hop = this._hop && nav.len > 0;
      nav.pending = false;
      // (asked to go elsewhere while this one was being searched: that comes next)
      if (Math.abs(nav.tx - W.tx) + Math.abs(nav.tz - W.tz) > this.cell || nav.vehicle !== W.vehicle) { nav.pending = true; nav.asked = this.now; this._queue.push(nav); }
    }
  }

  /** A request becomes the search under way: what it asks for is noted, whatever its owner writes into it meanwhile. @param {NavState} nav */
  _open(nav) {
    const W = this._run;
    W.nav = nav; W.job = null; W.again = 0;
    W.sx = nav.sx; W.sz = nav.sz; W.tx = nav.tx; W.tz = nav.tz; W.vehicle = nav.vehicle;
    W.ignore = nav.ignore; W.team = nav.team ?? -1; W.logi = !!nav.logistics;
    W.memD = !!(/** @type {any} */ (nav).memDanger); W.memO = !!(/** @type {any} */ (nav).memOpp);
    W.quiet = !!(/** @type {any} */ (nav).quiet);
  }

  /** The grid as this search sees it, and whose it is. */
  _enter(W, fresh) {
    // A vehicle's own parked footprint is not an obstacle to its own route out.
    const own = W.own = W.vehicle && W.ignore >= 0 ? this.dyn.get(W.ignore) || null : null;
    if (own) this._stampDyn(own.x, own.z, own.yaw, own.hx, own.hz, -1, this.dynV, !fresh);
    // Walking up to a parked vehicle (boarding, crewing, loading): its own hull is the goal, not an obstacle. Snapping
    // the goal to the nearest free cell instead put it beside the hull — in a garage bay, through the side wall in
    // the next bay — and the search flooded 40 000 cells for a route that does not exist (10–35 ms each time).
    const tgt = W.tgt = !W.vehicle && this.dynI[this.toCell(W.tz) * this.n + this.toCell(W.tx)] > 0 ? this._dynIAt(W.tx, W.tz) : null;
    if (tgt) this._stampDynI(tgt, -1, true);
    this._team = W.team; this._logi = W.logi; this._memD = W.memD; this._memO = W.memO; this._quiet = W.quiet && !!this._watched[W.team];
  }

  _leave(W, fresh) {
    const own = W.own, tgt = W.tgt;
    this._team = -1; this._logi = false; this._memD = false; this._memO = false; this._quiet = false;
    if (own) this._stampDyn(own.x, own.z, own.yaw, own.hx, own.hz, 1, this.dynV, !fresh);
    if (tgt) this._stampDynI(tgt, 1, true);
  }

  /** Goes on with the search under way until the deadline: the path's length, or -1 (not done yet). */
  _slice(W, out, deadline) {
    // (a search asked for at once by someone else has written over this one's work: from the start again; the second
    // time in one go)
    if (W.job && W.job.id !== this._search) { W.job = null; W.again++; this.stats.restarts = (this.stats.restarts || 0) + 1; }
    if (!W.job) {
      const J = this._begin(W.sx, W.sz, W.tx, W.tz, W.vehicle, out, false);
      if (typeof J === 'number') return J;
      W.job = J;
    }
    for (;;) {
      if (!this._expand(W.job, W.again > 1 ? Infinity : deadline)) return -1;
      const len = this._finish(W.job, out);
      if (len >= 0) return len;
      const J = this._begin(W.sx, W.sz, W.tx, W.tz, W.vehicle, out, true);
      if (typeof J === 'number') return J;
      W.job = J;
    }
  }

  /** Route cache key: 4 m start cell, 2 m goal cell, vehicle / team / logistics / memory flags. */
  /** @param {{sx: number, sz: number, tx: number, tz: number, vehicle: boolean}} nav */
  _cacheKey(nav) {
    const n = this.n, inv = 1 / this.cell;
    const sx = Math.floor((nav.sx + this.half) * inv) >> 1, sz = Math.floor((nav.sz + this.half) * inv) >> 1;
    const tx = Math.floor((nav.tx + this.half) * inv), tz = Math.floor((nav.tz + this.half) * inv);
    const flags = (nav.vehicle ? 1 : 0) | ((this._team + 1) << 1) | (this._logi ? 8 : 0) | (this._memD ? 16 : 0) | (this._memO ? 32 : 0) | (this._quiet ? 64 : 0);
    return ((((sz * (n >> 1) + sx) * 2654435761) ^ ((tz * n + tx) * 40503) ^ (flags * 97)) >>> 0);
  }

  /** Copies a cached route into out; returns its length, or -1 when there is no fresh entry. */
  _cacheGet(key, out) {
    const C = this._pc || this._initCache(), i = key & (C.slots - 1);
    if (C.key[i] !== key || this.now - C.t[i] > 4 || C.len[i] * 2 > out.length) return -1;
    const L = C.len[i], o = i * C.stride;
    for (let k = 0; k < L * 2; k++) out[k] = C.pts[o + k];
    this._partial = C.partial[i] !== 0; this._hop = C.partial[i] === 2;
    return L;
  }

  _cachePut(key, path, len, partial) {
    const C = this._pc || this._initCache(), i = key & (C.slots - 1);
    if (len * 2 > C.stride) return;
    C.key[i] = key; C.t[i] = this.now; C.len[i] = len; C.partial[i] = partial;
    const o = i * C.stride;
    for (let k = 0; k < len * 2; k++) C.pts[o + k] = path[k];
  }

  /** Fixed pool (no per-frame allocation): 512 direct-mapped slots of up to 96 waypoints. */
  _initCache() {
    const slots = 512, stride = 192;
    this._pc = { slots, stride, key: new Uint32Array(slots), t: new Float32Array(slots).fill(-1e9), len: new Uint16Array(slots), partial: new Uint8Array(slots), pts: new Float32Array(slots * stride) };
    return this._pc;
  }

  _push(i, fi) {
    const heap = this._heap, hf = this._heapF;
    let k = this._heapLen++;
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (hf[parent] <= fi) break;
      heap[k] = heap[parent]; hf[k] = hf[parent];
      k = parent;
    }
    heap[k] = i; hf[k] = fi;
  }
  _pop() {
    const heap = this._heap, hf = this._heapF;
    const top = heap[0];
    const len = --this._heapLen;
    const last = heap[len], lf = hf[len];
    let k = 0;
    for (;;) {
      const l = 2 * k + 1, r = l + 1;
      if (l >= len) break;
      const m = r < len && hf[r] < hf[l] ? r : l;
      if (hf[m] >= lf) break;
      heap[k] = heap[m]; hf[k] = hf[m];
      k = m;
    }
    heap[k] = last; hf[k] = lf;
    return top;
  }

  /**
   * Synchronous A* + string pulling.
   * @param {Float32Array} out  receives x,z pairs
   * @returns {number} number of points written (0 = no path)
   */
  findPath(sx, sz, tx, tz, vehicle, out) {
    let J = this._begin(sx, sz, tx, tz, vehicle, out, false);
    while (typeof J !== 'number') {
      this._expand(J, Infinity);
      const len = this._finish(J, out);
      if (len >= 0) return len;
      J = this._begin(sx, sz, tx, tz, vehicle, out, true);
    }
    return J;
  }

  /**
   * First part of a search: where from and where to, the corridor of a long one. Returns the path's length when there
   * is nothing to search, else the search's state for _expand and _finish (`noCorr`: without the corridor).
   */
  _begin(sx, sz, tx, tz, vehicle, out, noCorr) {
    const n = this.n;
    this._partial = false; this._hop = false;
    const start = this.nearestFree(sx, sz, vehicle);
    let goal = this.nearestFree(tx, tz, vehicle, 18);
    if (start < 0 || goal < 0) return 0;
    // Across open water (another landmass): no ground route, refused without a search.
    const ls = this.land[start], lg = this.land[goal];
    if (ls && lg && ls !== lg) { this.stats.crossWater++; return 0; }
    // A goal in a room sealed off from the start (a closed garage bay, a walled-in corner): the search could only
    // flood everything it can reach and end at the nearest point to it. Go straight for that point outside instead.
    let sealed = false;
    if (start !== goal && this._pocket(goal, vehicle)) {
      const lab = this.regLab[vehicle ? 1 : 0], rn = this.rn, reg = (c) => (((c / n) | 0) / REG | 0) * rn + (((c % n) / REG) | 0);
      if (!(reg(start) === reg(goal) && lab[start] === lab[goal])) {
        const alt = this._outsidePocket(goal, vehicle, 18);
        if (alt >= 0 && alt !== start) { goal = alt; sealed = true; this.stats.sealed = (this.stats.sealed || 0) + 1; }
      }
    }
    const maxPts = out.length >> 1;
    if (start === goal) { out[0] = tx; out[1] = tz; return 1; }
    // Short, unobstructed trips need no search at all.
    if (!sealed && (sx - tx) ** 2 + (sz - tz) ** 2 < 70 * 70 && !this.blocked(tx, tz, vehicle) && this.lineClear(sx, sz, tx, tz, vehicle)) {
      out[0] = tx; out[1] = tz; return 1;
    }

    this.stats.searches++;
    // Long trips: route through the region graph first and keep the fine search inside that corridor.
    const sgx = start % n, sgz = (start / n) | 0;
    const long = Math.max(Math.abs(sgx - (goal % n)), Math.abs(sgz - ((goal / n) | 0))) > LONG;
    const useCorr = long && !noCorr && this._corridor(start, goal, vehicle);
    if (useCorr) this.stats.corridor++;
    const realGoal = goal;
    if (useCorr && this._hopNode >= 0) { const hc = this._nodeCell(this._hopNode, vehicle); if (hc >= 0) { goal = hc; this.stats.hops = (this.stats.hops || 0) + 1; } }
    this._hop = goal !== realGoal && !sealed;
    const hop = goal !== realGoal || sealed; // (either way the path's end is not the target)
    const id = ++this._search, s2 = (id << 1) >>> 0;
    this._heapLen = 0;
    this._g[start] = 0; this._from[start] = 255; this._stamp[start] = s2;
    this._push(start, 0);
    return {
      id, sx, sz, tx, tz, vehicle, start, goal, hop, useCorr, corrMark: this._corrMark, hopped: this._hop,
      // Slightly greedy heuristic on long searches: near-optimal paths at a fraction of the expansions.
      hw: long ? 1.15 : 0.75,
      // (the corridor-free retry used to allow 140 000 expansions: 80+ ms spikes at 250 v 250)
      budget: noCorr ? 60000 : 40000, expansions: 0, found: false, bestNode: start, bestH: 1e9,
    };
  }

  /** Searches on from where it stopped; false when the deadline came first. */
  _expand(J, deadline) {
    const n = this.n, { vehicle, goal, useCorr, hw, budget } = J;
    const corr = this._corr, corrMark = J.corrMark, rn = this.rn, s2 = (J.id << 1) >>> 0, sc = s2 + 1;
    const g = this._g, from = this._from, stamp = this._stamp;
    const cost = vehicle ? this.costV : this.cost, clr = this.clrV;
    const danger = vehicle && this._team >= 0 ? this.dangerV[this._team] : null;
    const front = vehicle && this._logi && this._team >= 0 ? this.frontPen[this._team] : null, fn = this._frontN, fr = this._frontRatio;
    const mines = this._team >= 0 ? this.mineCost[this._team] : null;
    const mem = !vehicle && this._mem && this._team >= 0 && (this._memD || this._memO) ? this._mem : null;
    const dOff = mem && this._memD ? this._team * 2 * this._memSec : -1, oOff = mem && this._memO ? (this._team * 2 + 1) * this._memSec : -1;
    const mcol = this._memCol, msn = this._memN, seen = this._quiet && this._team >= 0 ? this._watched[this._team] : null, wn = this._watchN;
    const gx = goal % n, gz = (goal / n) | 0;
    let { expansions, bestNode, bestH } = J, found = false, over = true;
    const heapCap = this._heap.length - 9;
    // (blockedCell inlined: this loop is most of the AI's path-planning time)
    const wA = vehicle ? this.terrainV : this.terrainI, deck = this.deck, pA = vehicle ? this.propV : this.propI, dA = vehicle ? this.dynV : this.dynI, carve = this.carve;
    const blk = (i) => (wA[i] !== 0 && deck[i] === 0) || (pA[i] !== 0 && (vehicle || carve[i] === 0)) || dA[i] !== 0;
    while (this._heapLen > 0 && expansions++ < budget && this._heapLen < heapCap) {
      if ((expansions & 255) === 0 && performance.now() >= deadline) { over = false; break; }
      const cur = this._pop();
      if (cur === goal) { found = true; break; }
      if (stamp[cur] === sc) continue;
      stamp[cur] = sc;
      const cz = (cur / n) | 0, cx = cur - cz * n, gc = g[cur];
      const hcur = Math.abs(cx - gx) + Math.abs(cz - gz);
      if (hcur < bestH) { bestH = hcur; bestNode = cur; }
      for (let k = 0; k < 8; k++) {
        const dx = NDX[k], dz = NDZ[k], x2 = cx + dx, z2 = cz + dz;
        if (x2 < 0 || z2 < 0 || x2 >= n || z2 >= n) continue;
        const ni = cur + dz * n + dx;
        if (stamp[ni] === sc || (useCorr && corr[(z2 >> REG_BITS) * rn + (x2 >> REG_BITS)] !== corrMark) || blk(ni)) continue;
        const diag = dx !== 0 && dz !== 0;
        if (diag && (blk(cur + dx) || blk(cur + dz * n))) continue;
        let c;
        if (vehicle) c = cost[ni] + CLR_PEN[clr[ni]] + (danger ? danger[ni] : 0) + (front ? front[Math.min(fn - 1, (z2 / fr) | 0) * fn + Math.min(fn - 1, (x2 / fr) | 0)] : 0) + (mines ? mines[ni] : 0);
        else if (mem) c = this._memCost(ni, n, cost[ni] + (mines ? mines[ni] : 0), cost[ni], mem, dOff, oOff, mcol, msn);
        else c = cost[ni] + (mines ? mines[ni] : 0);
        if (seen !== null) c += seen[(z2 >> WATCH_BITS) * wn + (x2 >> WATCH_BITS)];
        const ng = gc + (diag ? SQRT2 : 1) * c;
        if (stamp[ni] === s2 && ng >= g[ni]) continue;
        stamp[ni] = s2;
        g[ni] = ng;
        from[ni] = k;
        const hx = Math.abs(x2 - gx), hz = Math.abs(z2 - gz);
        this._push(ni, ng + (Math.max(hx, hz) + (SQRT2 - 1) * Math.min(hx, hz)) * hw);
      }
    }
    J.expansions = expansions; J.bestNode = bestNode; J.bestH = bestH; J.found = found;
    return over;
  }

  /** The path of a search that is over; -1: none inside its corridor, to be tried again without. */
  _finish(J, out) {
    const n = this.n, { sx, sz, tx, tz, vehicle, hop, found, bestNode } = J, from = this._from, clr = this.clrV, maxPts = out.length >> 1;
    this._partial = false; this._hop = J.hopped;
    // Out of budget or cut off: walk as far as we got toward the goal; the agent re-plans from there.
    let endCell = J.goal;
    if (!found && J.expansions > J.budget) this.stats.exhausted = (this.stats.exhausted || 0) + 1;
    // The region graph can be wrong next to thin walls (a region straddling the base wall made the corridor go
    // through it, and vehicles parked behind the garages drove into the wall): retry once without the corridor.
    if (!found && J.useCorr) { this.stats.corridorRetries = (this.stats.corridorRetries || 0) + 1; return -1; }
    if (!found) {
      if (bestNode === J.start) { this.stats.failed++; return 0; }
      endCell = bestNode; this.stats.partial++; this._partial = true;
    } else if (hop) this._partial = true; // (the end of this hop is not the destination)

    // Reconstruct (reversed) then greedily string-pull.
    const cells = this._cells;
    let count = 0;
    for (let c = endCell; count < cells.length;) { cells[count++] = c; const k = from[c]; if (k === 255) break; c -= NDZ[k] * n + NDX[k]; }
    let written = 0;
    let i = count - 1;
    while (i > 0 && written < maxPts - 1) {
      const ax = this.cx(cells[i] % n), az = this.cx((cells[i] / n) | 0);
      let j = Math.max(0, i - 14);
      for (; j < i - 1; j++) {
        // Vehicles: a shortcut may not pass closer to obstacles than the searched route it replaces.
        let need = 0;
        if (vehicle) { need = 3; for (let k = j; k <= i && need > 0; k++) need = Math.min(need, clr[cells[k]]); }
        if (this.lineClear(ax, az, this.cx(cells[j] % n), this.cx((cells[j] / n) | 0), vehicle, need)) break;
      }
      out[written * 2] = this.cx(cells[j] % n);
      out[written * 2 + 1] = this.cx((cells[j] / n) | 0);
      written++;
      i = j;
    }
    // The search began at a free cell some way from where he stands (beside a wall, in the corner of a room): if the
    // first point is not in a straight line from here, that cell comes first. Left out, the path began through the wall.
    if (!vehicle && written > 0 && written < maxPts - 1) {
      const c0 = cells[count - 1], x0 = this.cx(c0 % n), z0 = this.cx((c0 / n) | 0);
      if (c0 !== this.toCell(sz) * n + this.toCell(sx) && !this.lineClear(sx, sz, out[0], out[1], false)) {
        for (let k = written; k > 0; k--) { out[k * 2] = out[k * 2 - 2]; out[k * 2 + 1] = out[k * 2 - 1]; }
        out[0] = x0; out[1] = z0; written++;
      }
    }
    // Snap the final point to the exact target when it is reachable.
    if (found && !hop && written > 0 && !this.blocked(tx, tz, vehicle)) {
      out[(written - 1) * 2] = tx;
      out[(written - 1) * 2 + 1] = tz;
    }
    if (!vehicle && written > 0) written = this._threadDoors(sx, sz, out, written, maxPts);
    return written;
  }

  /**
   * The grid's doorway passage is two cells wide, the real door 1.2 m: a path that just goes to a cell
   * centre in the doorway meets the door frame at an angle and the soldier jams there. Every segment that
   * crosses a doorway's wall inside its carved passage gets two points inserted, 1.2 m either side of the
   * true opening on its axis, so the soldier walks straight through the middle.
   */
  _threadDoors(sx, sz, out, written, maxPts) {
    const P = this.portals;
    let ax = sx, az = sz;
    for (let i = 0; i < written; i++) {
      const bx = out[i * 2], bz = out[i * 2 + 1];
      const minX = Math.min(ax, bx) - 3, maxX = Math.max(ax, bx) + 3, minZ = Math.min(az, bz) - 3, maxZ = Math.max(az, bz) + 3;
      for (let k = 0; k < P.length; k++) {
        const p = P[k];
        if (p.x < minX || p.x > maxX || p.z < minZ || p.z > maxZ) continue;
        const s0 = (ax - p.x) * p.nx + (az - p.z) * p.nz, s1 = (bx - p.x) * p.nx + (bz - p.z) * p.nz;
        if (s0 * s1 >= 0) continue;
        const t = s0 / (s0 - s1), ix = ax + (bx - ax) * t, iz = az + (bz - az) * t;
        if (Math.abs((ix - p.x) * -p.nz + (iz - p.z) * p.nx) > p.hw + 0.3) continue;
        if (written + 2 > maxPts) return written;
        for (let j = written - 1; j >= i; j--) { out[(j + 2) * 2] = out[j * 2]; out[(j + 2) * 2 + 1] = out[j * 2 + 1]; }
        const sd = s0 > 0 ? 1 : -1;
        out[i * 2] = p.x + p.nx * sd * 1.2; out[i * 2 + 1] = p.z + p.nz * sd * 1.2;
        out[i * 2 + 2] = p.x - p.nx * sd * 1.2; out[i * 2 + 3] = p.z - p.nz * sd * 1.2;
        written += 2;
        i += 2;
        break;
      }
      ax = out[i * 2]; az = out[i * 2 + 1];
    }
    return written;
  }
}

/**
 * Milestone 5: 4 m DynamicCoverGrid. Cover that the battle itself creates: craters (prone cover 0.75), collapsed
 * rubble (crouch cover 0.70), felled trunks (prone 0.55) and vehicle wrecks (standing cover 0.90, plus a navigation
 * obstacle) — until IMR-2 dozers clear them. Uint8 layers 0..255; reads are one lookup.
 */
export class DynamicCoverGrid {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    const T = game.map.terrain;
    this.cell = 4;
    this.n = Math.ceil(T.size / 4);
    this.half = T.size / 2;
    const N = this.n * this.n;
    this.prone = new Uint8Array(N);
    this.crouch = new Uint8Array(N);
    this.standing = new Uint8Array(N);
    this.obstacle = new Uint8Array(N);
    this.stats = { craters: 0, rubble: 0, felled: 0, wrecks: 0, cleared: 0, reads: 0 };
  }

  /** @param {number} x @param {number} z */
  index(x, z) {
    const cx = Math.floor((x + this.half) / 4), cz = Math.floor((z + this.half) / 4);
    if (cx < 0 || cz < 0 || cx >= this.n || cz >= this.n) return -1;
    return cz * this.n + cx;
  }

  /** Max-blends `v` (0..1) into `layer` over a disc. */
  _stamp(layer, x, z, r, v) {
    const k = Math.round(v * 255), c = Math.ceil(r / 4);
    const cx = Math.floor((x + this.half) / 4), cz = Math.floor((z + this.half) / 4);
    for (let j = -c; j <= c; j++) for (let i = -c; i <= c; i++) {
      const X = cx + i, Z = cz + j;
      if (X < 0 || Z < 0 || X >= this.n || Z >= this.n) continue;
      if ((i * 4) ** 2 + (j * 4) ** 2 > (r + 2) ** 2) continue;
      const id = Z * this.n + X;
      if (layer[id] < k) layer[id] = k;
    }
  }

  crater(x, z, r) { this._stamp(this.prone, x, z, Math.max(2, r), 0.75); this.stats.craters++; }
  rubble(x, z, v = 0.7) { this._stamp(this.crouch, x, z, 3, Math.min(0.7, v)); this._stamp(this.prone, x, z, 3, Math.min(0.6, v)); this.stats.rubble++; }
  felled(x, z) { this._stamp(this.prone, x, z, 3, 0.55); this.stats.felled++; }

  /** A wreck appears (sign +1) or is dozed away (−1): standing cover and a navigation obstacle. */
  wreck(x, z, r, sign) {
    const id = this.index(x, z);
    if (sign > 0) {
      this._stamp(this.standing, x, z, r + 1, 0.9); this._stamp(this.crouch, x, z, r + 2, 0.9); this._stamp(this.obstacle, x, z, r, 1);
      this.stats.wrecks++;
    } else {
      const c = Math.ceil((r + 2) / 4), n = this.n;
      if (id >= 0) for (let j = -c; j <= c; j++) for (let i = -c; i <= c; i++) {
        const k = id + j * n + i;
        if (k >= 0 && k < this.standing.length) { this.standing[k] = 0; this.obstacle[k] = 0; this.crouch[k] = Math.min(this.crouch[k], 100); }
      }
      this.stats.cleared++;
    }
    const nav = this.game.nav;
    if (nav && nav.stampProp) nav.stampProp({ type: 'tankwreck', x, z, hx: r * 0.8, hz: r * 0.8, rot: 0, r: 0 }, sign);
  }

  /** Cover (0..1) a soldier at (x, z) gets in stance 0 stand / 1 crouch / 2 prone. */
  coverAt(x, z, stance) {
    const id = this.index(x, z);
    this.stats.reads++;
    if (id < 0) return 0;
    const s = this.standing[id] / 255, c = this.crouch[id] / 255, p = this.prone[id] / 255;
    return stance === 2 ? Math.max(p, c, s) : stance === 1 || stance === 3 ? Math.max(c, s) : s;
  }

  /** `localCoverIntegrity` for the Micro-MLP: the best of the dynamic cover here and the static cover estimate. */
  integrityAt(x, z, fallback = 0) {
    const id = this.index(x, z);
    if (id < 0) return fallback;
    return Math.max(fallback, this.standing[id] / 255, this.crouch[id] / 255 * 0.9, this.prone[id] / 255 * 0.8);
  }
}
