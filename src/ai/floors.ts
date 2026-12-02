/**
 * Upper-floor navigation: a small extension of the 2D infantry grid (not a replacement).
 *
 * The infantry grid knows only the ground floor. For every building with upper levels (every storey above the
 * ground, and a flat roof) this module keeps a stack of fine local grids, one per level, built from the building's
 * actual parts in its current damage state: where a floor (or roof) slab carries a soldier, minus walls, parapets,
 * the stairwell hole and the foot of the next flight up. Levels are joined only by their flights of stairs (ramps
 * that alternate sides storey by storey), so a route to level k is:
 *
 *   ground grid → approach beside flight 0 → up → level 1 grid → approach beside flight 1 → up → … → level k → post
 *
 * and the reverse on the way down — from any level, including a roof a helicopter put a team on. Soldiers walk every metre of it with ordinary movement and physics (no
 * teleporting, no passing through slabs); the agent only steers along the waypoints. The level grid is rebuilt
 * lazily when the building's damage state changes, so a level whose stairs or floor are gone (ruined) is simply
 * not usable any more, and rubble or new holes reshape the routes. A route that makes no progress for 4 s is
 * abandoned (the building's upper level is then avoided by that soldier for a minute).
 */
// @ts-ignore -- plain JS module (no type declarations)
import { K, buildingParts, partSurface } from '../world/buildings.js';
import type { GameLike, SoldierLike } from './types';

const T = 0.25;
const CELL = 0.4;
/** Clearance kept from walls, parapets and holes (body radius plus a margin). */
const CLEAR = 0.35;

interface Level {
  bi: number;
  /** Storey index of the level (1 = first floor above the ground; the top one may be a flat roof). */
  k: number;
  /** The stairs cannot be reached from outside on the ground grid (never usable). */
  cut: boolean;
  /** Damage state the grid was built for (-1: never). */
  state: number;
  usable: boolean;
  /** Height of the level above the building's base. */
  y: number;
  gx0: number; gz0: number; nx: number; nz: number;
  free: Uint8Array;
  /** Stairs arriving from the level below (flight k − 1), local: x of the ramp centre line, foot and top z, and the
   *  approach point beside its foot on the level below (the ground for level 1). */
  xm: number; zf: number; zt: number; ax: number; az: number;
  /** Last point beside the foot of the stairs on the level below (walked to directly from the approach point). */
  bx: number; bz: number;
  /** Fighting posts on the level (local position and outward normal), computed for the intact building. */
  posts: { x: number; z: number; ox: number; oz: number }[];
}

/** Agent fields this module reads and writes (the JS AIAgent carries them). */
export interface FloorAgent {
  s: SoldierLike;
  goalX: number; goalZ: number; hasGoal: boolean;
  /** Building whose upper level the current goal is on (-1: ground). Set by the tactical layer. */
  upB: number;
  /** Which level of upB (1 = first floor; default 1). */
  upK?: number;
  /** Target level of the current route (0: down to the ground). */
  flK?: number;
  flMode: number; flB: number; flPts: Float32Array; flN: number; flI: number;
  flT: number; flBest: number; flFail: number; flGX: number; flGZ: number;
  flBadB: number; flBadUntil: number;
}

const QUEUE = new Int32Array(16384);
const PREV = new Int32Array(16384);
const PATH = new Float32Array(256);

export class FloorRoutes {
  private readonly game: GameLike;
  readonly buildings: any[];
  /** First upper level of each building (null: none) — the stack's level 1. */
  readonly levels: (Level | null)[];
  /** Every upper level of each building, level 1 first (null: none). */
  readonly stack: (Level[] | null)[];
  private _roofs: { bi: number; x: number; z: number; y: number }[] | null = null;
  readonly stats = { routesUp: 0, routesDown: 0, routesFloor: 0, arrived: 0, aborted: 0, stuckUp: 0, rebuilt: 0, levels: 0, posts: 0, invalidated: 0, noApproach: 0, highLevels: 0, routesMulti: 0, roofDescents: 0 };

  constructor(game: GameLike, buildings: any[]) {
    this.game = game;
    this.buildings = buildings;
    this.stack = buildings.map((b, bi) => {
      if (!this.hasLevel(b)) return null;
      const K = b.roof === 'flat' ? b.floors : b.floors - 1, out: Level[] = [];
      for (let k = 1; k <= K; k++) { const L = this.makeLevel(b, bi, k); if (!L) break; out.push(L); }
      return out.length ? out : null;
    });
    this.levels = this.stack.map((S) => (S ? S[0] : null));
    // The stairs' approach point must be reachable on the ground grid from outside the building (quayside
    // buildings over water, for instance, are not): otherwise the level is left out.
    const nav = (game as any).nav, P = new Float32Array(512);
    for (const L of this.levels) {
      if (!L || !L.usable || !nav || !nav.findPath) continue;
      const b = this.buildings[L.bi];
      this.world(b, L.ax, L.az, P, 0);
      const ax = P[0], az = P[1];
      let ok = false;
      for (const op of b.openings) {
        if (op.kind !== 'door' || op.floor !== 0 || ok) continue;
        const lx = op.side === 2 ? b.w / 2 + 3 : op.side === 3 ? -b.w / 2 - 3 : op.u, lz = op.side === 0 ? b.d / 2 + 3 : op.side === 1 ? -b.d / 2 - 3 : op.u;
        this.world(b, lx, lz, P, 0);
        if (nav.blocked(P[0], P[1])) continue;
        const n = nav.findPath(P[0], P[1], ax, az, false, P);
        // The path must actually end at the approach point and enter through the building (not stop outside a wall).
        ok = n > 0 && Math.hypot(P[(n - 1) * 2] - ax, P[(n - 1) * 2 + 1] - az) < 0.5 && !nav._partial;
      }
      if (!ok) { L.usable = false; L.cut = true; this.stats.noApproach++; }
    }
    // Higher levels: each needs the one below usable and, on it, a way from the top of the flight arriving there to
    // the approach of the next flight up.
    for (const S of this.stack) {
      if (!S) continue;
      for (let i = 1; i < S.length; i++) {
        const lo = S[i - 1], L = S[i];
        if (!lo.usable || lo.cut) { L.usable = false; L.cut = true; continue; }
        const from = this.cellAt(lo, lo.xm, lo.zt), to = this.nearestFree(lo, L.ax, L.az, 1.2);
        if (to < 0 || !this.flood(lo, from)[to]) { L.usable = false; L.cut = true; this.stats.noApproach++; }
      }
    }
    for (const S of this.stack) if (S) for (const L of S) if (L.usable) { this.stats.levels++; this.stats.posts += L.posts.length; if (L.k >= 2) this.stats.highLevels++; }
  }

  /** A walkable point on building bi's level k (world x, z into out), away from the stairs: its first post, else a
   *  free cell two metres past the top of the flight. False when the level is not usable. */
  levelPoint(bi: number, k: number, out: Float32Array): boolean {
    const L = this.level(bi, k), b = this.buildings[bi];
    if (!L) return false;
    if (L.posts.length) { const p = L.posts[(k * 7 + bi) % L.posts.length]; this.world(b, p.x, p.z, out, 0); return true; }
    const c = this.nearestFree(L, L.xm + (L.xm < 0 ? 2 : -2), L.zt + 2, 2);
    if (c < 0) return false;
    this.world(b, L.gx0 + ((c % L.nx) + 0.5) * CELL, L.gz0 + (Math.floor(c / L.nx) + 0.5) * CELL, out, 0);
    return true;
  }

  /** Number of levels above the ground (0: none). */
  top(bi: number): number { const S = bi >= 0 ? this.stack[bi] : null; return S ? S.length : 0; }

  /** Building has an upper level reachable by stairs (by its layout; see usable() for its current state). */
  private hasLevel(b: any): boolean {
    if (!b || b.deck || b.type === 'custom' || b.type === 'bridge' || b.name === 'tunnel' || b.name === 'pier' || b.roof === 'open') return false;
    return b.floors >= 2 || (b.floors === 1 && b.roof === 'flat');
  }

  private makeLevel(b: any, bi: number, k: number): Level | null {
    // Flight k − 1 arrives on level k; flights alternate sides (buildings.js stairwell()).
    const run = Math.min(b.d - 2 * T - 1.6, b.fh * 1.75), left = (k - 1) % 2 === 0;
    const x0 = left ? -b.w / 2 + T : b.w / 2 - T - 1.3, x1 = x0 + 1.3, z0 = -b.d / 2 + T + 0.6, z1 = z0 + run;
    const nx = Math.ceil((b.w - 2 * T) / CELL), nz = Math.ceil((b.d - 2 * T) / CELL);
    if (nx * nz > QUEUE.length) return null;
    const L: Level = {
      bi, k, cut: false, state: -1, usable: false, y: k * b.fh, gx0: -b.w / 2 + T, gz0: -b.d / 2 + T, nx, nz, free: new Uint8Array(nx * nz),
      xm: (x0 + x1) / 2, zf: z0 + 0.3, zt: z1 + 0.7, ax: left ? x1 + 0.8 : x0 - 0.8, az: Math.min(z0 + 2.5, (z0 + z1) / 2), bx: left ? x1 + 0.7 : x0 - 0.7, bz: z0 + 0.35, posts: [],
    };
    this.rebuild(L);
    if (!L.usable) return L;
    // Posts: inside every window of the level (or along the parapet of a flat roof), reachable from the stairs.
    const top = this.cellAt(L, L.xm, L.zt);
    const reach = this.flood(L, top);
    const add = (x: number, z: number, ox: number, oz: number): void => {
      const c = this.nearestFree(L, x, z, 0.6);
      if (c < 0 || !reach[c]) return;
      const cx = L.gx0 + ((c % L.nx) + 0.5) * CELL, cz = L.gz0 + (Math.floor(c / L.nx) + 0.5) * CELL;
      // Not on the stairs' landing.
      if (Math.abs(cx - L.xm) < 1.2 && Math.abs(cz - L.zt) < 1.2) return;
      for (const p of L.posts) if ((p.x - cx) ** 2 + (p.z - cz) ** 2 < 2.2 * 2.2) return;
      L.posts.push({ x: cx, z: cz, ox, oz });
    };
    const inset = 0.95;
    if (k < b.floors) {
      for (const op of b.openings) {
        if (op.kind !== 'window' || op.floor !== k) continue;
        if (op.side === 0) add(op.u, b.d / 2 - inset, 0, 1);
        else if (op.side === 1) add(op.u, -b.d / 2 + inset, 0, -1);
        else if (op.side === 2) add(b.w / 2 - inset, op.u, 1, 0);
        else add(-b.w / 2 + inset, op.u, -1, 0);
      }
    } else {
      for (const f of [-0.3, 0.3]) {
        add(f * b.w, b.d / 2 - inset, 0, 1); add(f * b.w, -b.d / 2 + inset, 0, -1);
        add(b.w / 2 - inset, f * b.d, 1, 0); add(-b.w / 2 + inset, f * b.d, -1, 0);
      }
    }
    return L;
  }

  /** Rebuilds a level's grid from the building's parts in its current damage state. */
  private rebuild(L: Level): void {
    const b = this.buildings[L.bi];
    L.state = b.state;
    (L as any).voxRev = (b as any).voxRev | 0;
    L.free.fill(0);
    L.usable = false;
    if (b.state >= 2 || L.cut) return;
    const parts = buildingParts(b);
    const y = L.y;
    const slabs: any[] = [], walls: any[] = [], ramps: any[] = [];
    let flight0 = false;
    for (const p of parts) {
      if ((p.k === K.FLOOR || p.k === K.ROOF) && !p.rx && !p.rz && Math.abs(p.y + p.hy - y) < 0.3) slabs.push(p);
      else if ((p.k === K.WALL || p.k === K.PILLAR) && !p.rx && !p.rz && p.y + p.hy > y + 0.45 && p.y - p.hy < y + 1.7) walls.push(p);
      else if (p.k === K.RAMP && p.rx) {
        // The flight arriving here (centred half a storey below) and the next flight up (above the slab).
        if (Math.abs(p.y - (y - b.fh / 2)) < 0.4) flight0 = flight0 || Math.abs(p.x - L.xm) < 0.3; else if (p.y > y) ramps.push(p);
      }
    }
    if (!flight0 || !slabs.length) return;
    // Milestone 5: a slab holed by voxel destruction no longer carries anyone where the hole is.
    const vs = (b as any).voxSolid as ((x: number, y: number, z: number) => boolean) | undefined;
    const c0 = Math.cos(b.rot), s0 = Math.sin(b.rot);
    const supported = (x: number, z: number): boolean => {
      for (const p of slabs) if (partSurface(p, x, z) !== -Infinity) {
        if (vs && b.voxParts && b.voxParts.has(p) && !vs(b.x + x * c0 + z * s0, b.y + y - 0.15, b.z - x * s0 + z * c0)) continue;
        return true;
      }
      return false;
    };
    for (let j = 0; j < L.nz; j++) for (let i = 0; i < L.nx; i++) {
      const x = L.gx0 + (i + 0.5) * CELL, z = L.gz0 + (j + 0.5) * CELL;
      if (!supported(x, z) || !supported(x + CLEAR, z) || !supported(x - CLEAR, z) || !supported(x, z + CLEAR) || !supported(x, z - CLEAR)) continue;
      let ok = true;
      for (const p of walls) if (Math.abs(x - p.x) < p.hx + CLEAR && Math.abs(z - p.z) < p.hz + CLEAR) { ok = false; break; }
      // The foot of the next flight up (stepping onto it would take the soldier further up).
      if (ok) for (const p of ramps) { const run = Math.abs(p.hz * Math.cos(p.rx)); if (Math.abs(x - p.x) < p.hx + CLEAR && Math.abs(z - p.z) < run + CLEAR) { ok = false; break; } }
      if (ok) L.free[j * L.nx + i] = 1;
    }
    // The top of the stairs must open onto the level.
    const top = this.cellAt(L, L.xm, L.zt);
    L.usable = top >= 0 && L.free[top] === 1;
    if (!L.usable) {
      const alt = this.cellAt(L, L.xm, L.zt + 0.4);
      if (alt >= 0 && L.free[alt]) { L.zt += 0.4; L.usable = true; }
    }
  }

  /** Level of building bi, rebuilt if its damage state changed; null when it has none or it is unusable. */
  level(bi: number, k = 1): Level | null {
    const S = bi >= 0 ? this.stack[bi] : null, L = S && k >= 1 && k <= S.length ? S[k - 1] : null;
    if (!L) return null;
    const bb = this.buildings[bi] as any;
    if (L.state !== bb.state || (L as any).voxRev !== (bb.voxRev | 0)) {
      const was = L.usable;
      this.rebuild(L); this.stats.rebuilt++;
      if (was && !L.usable) this.stats.invalidated++;
    }
    return L.usable ? L : null;
  }

  /** Whether building bi's upper level can be used now (by this agent, if given). */
  ok(bi: number, a?: FloorAgent, k = 1): boolean {
    if (a && a.flBadB === bi && this.game.time < a.flBadUntil) return false;
    // Every level on the way up must be usable now.
    for (let j = 1; j <= k; j++) if (this.level(bi, j) === null) return false;
    return true;
  }

  /** World height of building bi's level k (default the first upper level). */
  levelY(bi: number, k = 1): number { const b = this.buildings[bi], S = this.stack[bi]; return (b.y || 0) + (S && S[k - 1] ? S[k - 1].y : k * b.fh); }

  /** Level the soldier is on in building bi (0: the ground or outside its footprint; mid-flight counts as above from 60 % up). */
  currentLevel(bi: number, s: SoldierLike): number {
    const b = this.buildings[bi], S = bi >= 0 ? this.stack[bi] : null;
    if (!b || !S) return 0;
    this.local(b, s.pos.x, s.pos.z, LO);
    if (Math.abs(LO[0]) >= b.w / 2 || Math.abs(LO[1]) >= b.d / 2) return 0;
    const h = s.pos.y - (b.y || 0);
    let k = 0;
    for (const L of S) if (h >= L.y - 0.4 * b.fh) k = L.k;
    return k;
  }

  /** Is the soldier on one of building bi's upper levels (above the stairs' midpoint, within the footprint)? */
  isUp(bi: number, s: SoldierLike): boolean { return this.currentLevel(bi, s) >= 1; }

  /** A soldier with no route who stands high inside a building (dropped on its roof, say): which building. */
  private detectUp(a: FloorAgent): void {
    const s = a.s, g: any = this.game;
    if (!g.structures || !g.map || s.pos.y - g.map.terrain.height(s.pos.x, s.pos.z) < 2) return;
    for (const id of g.structures.near(s.pos.x, s.pos.z)) if (this.stack[id] && this.currentLevel(id, s) >= 1) { a.flB = id; return; }
  }

  private local(b: any, x: number, z: number, out: Float32Array): void {
    const dx = x - b.x, dz = z - b.z, c = Math.cos(b.rot), s = Math.sin(b.rot);
    out[0] = dx * c - dz * s; out[1] = dx * s + dz * c;
  }

  private world(b: any, lx: number, lz: number, out: Float32Array, k: number): void {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    out[k] = b.x + lx * c + lz * s; out[k + 1] = b.z - lx * s + lz * c;
  }

  private cellAt(L: Level, x: number, z: number): number {
    const i = Math.floor((x - L.gx0) / CELL), j = Math.floor((z - L.gz0) / CELL);
    return i < 0 || j < 0 || i >= L.nx || j >= L.nz ? -1 : j * L.nx + i;
  }

  private nearestFree(L: Level, x: number, z: number, r: number): number {
    let best = -1, bd = r * r;
    const c = this.cellAt(L, x, z);
    if (c >= 0 && L.free[c]) return c;
    const k = Math.ceil(r / CELL);
    const i0 = Math.floor((x - L.gx0) / CELL), j0 = Math.floor((z - L.gz0) / CELL);
    for (let j = j0 - k; j <= j0 + k; j++) for (let i = i0 - k; i <= i0 + k; i++) {
      if (i < 0 || j < 0 || i >= L.nx || j >= L.nz || !L.free[j * L.nx + i]) continue;
      const d = (L.gx0 + (i + 0.5) * CELL - x) ** 2 + (L.gz0 + (j + 0.5) * CELL - z) ** 2;
      if (d < bd) { bd = d; best = j * L.nx + i; }
    }
    return best;
  }

  /** Breadth-first search over the level grid from cell `from`; fills PREV; returns reached flags. */
  private flood(L: Level, from: number, to = -1): Uint8Array {
    const seen = new Uint8Array(L.nx * L.nz);
    if (from < 0 || !L.free[from]) return seen;
    let h = 0, t = 0;
    QUEUE[t++] = from; seen[from] = 1; PREV[from] = -1;
    while (h < t) {
      const c = QUEUE[h++];
      if (c === to) break;
      const i = c % L.nx, j = (c - i) / L.nx;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= L.nx || jj >= L.nz) continue;
        const n = jj * L.nx + ii;
        if (seen[n] || !L.free[n]) continue;
        // No corner cutting.
        if (di && dj && (!L.free[j * L.nx + ii] || !L.free[jj * L.nx + i])) continue;
        seen[n] = 1; PREV[n] = c; QUEUE[t++] = n;
      }
    }
    return seen;
  }

  /** Straight walk between two local points stays on free cells. */
  private clear(L: Level, ax: number, az: number, bx: number, bz: number): boolean {
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.2));
    for (let k = 0; k <= n; k++) {
      const c = this.cellAt(L, ax + (bx - ax) * (k / n), az + (bz - az) * (k / n));
      if (c < 0 || !L.free[c]) return false;
    }
    return true;
  }

  /**
   * Path on the level between two local points (string-pulled), appended to PATH as local x, z pairs starting at
   * index `k`. Returns the new length, or -1 when there is no way.
   */
  private levelPath(L: Level, ax: number, az: number, bx: number, bz: number, k: number): number {
    const from = this.nearestFree(L, ax, az, 1.2), to = this.nearestFree(L, bx, bz, 1.2);
    if (from < 0 || to < 0) return -1;
    const seen = this.flood(L, from, to);
    if (!seen[to]) return -1;
    let n = 0;
    const cells = QUEUE; // reuse as scratch (flood is done)
    for (let c = to; c >= 0; c = PREV[c]) cells[n++] = c;
    // Reverse into points, string-pulling: keep a point only when the straight line from the last kept point
    // to the next one leaves the free cells.
    const cx = (c: number) => L.gx0 + ((c % L.nx) + 0.5) * CELL, cz = (c: number) => L.gz0 + (Math.floor(c / L.nx) + 0.5) * CELL;
    let lx = ax, lz = az;
    for (let m = n - 2; m >= 0; m--) {
      const nxt = cells[m];
      const px = cx(cells[m + 1]), pz = cz(cells[m + 1]);
      if (!this.clear(L, lx, lz, cx(nxt), cz(nxt)) && k < PATH.length - 4) { PATH[k++] = px; PATH[k++] = pz; lx = px; lz = pz; }
    }
    PATH[k++] = cx(to); PATH[k++] = cz(to);
    return k;
  }

  /**
   * Steering for an agent with a goal. Returns 0: not involved (ordinary ground navigation to the goal);
   * 1: walk straight to out[0], out[1] (on the stairs / the upper level); 2: navigate on the ground to
   * out[0], out[1] (the stairs' approach point) instead of the goal.
   */
  steer(a: FloorAgent, out: Float32Array): number {
    const s = a.s, time = this.game.time;
    // Fast path: a ground goal with no route — only a once-a-second look whether he is up a building (roof drop).
    if (a.upB < 0 && a.flB < 0 && a.flMode === 0) {
      const A = a as any;
      if (time >= (A.duT || 0)) { A.duT = time + 1; this.detectUp(a); }
      if (a.flB < 0) return 0;
    } else if (a.flB < 0 && a.flMode === 0) this.detectUp(a);
    const tk = Math.max(1, Math.min(a.upK && a.upK > 0 ? a.upK : 1, this.top(a.upB)));
    const want = a.upB >= 0 && this.ok(a.upB, a, tk) ? a.upB : -1;
    const by = a.flB >= 0 ? (this.buildings[a.flB].y || 0) : 0;
    const high = a.flB >= 0 && (this.isUp(a.flB, s) || s.pos.y - by > 0.5);
    const routing = a.flMode === 2 || a.flMode === 3;
    if (!high && !routing) a.flB = -1;
    if (routing) {
      const target = want >= 0 && want === a.flB ? tk : 0;
      const moved = (a.goalX - a.flGX) ** 2 + (a.goalZ - a.flGZ) ** 2 > 0.8 * 0.8;
      // Re-plan when the goal changed under way (another level, another post, or not up here any more).
      const changed = a.flMode === 2 ? want !== a.flB || moved || (a.flK ?? 1) !== target : want >= 0 && want === a.flB;
      if (!changed) return this.follow(a, out, time);
      a.flMode = 0;
      if (!high) a.flB = -1;
    }
    if (a.flB >= 0 && high) {
      // In this building above the ground: route from the level he is on to the wanted level, or down and out.
      const bi = a.flB, b = this.buildings[bi], cur = Math.max(1, this.currentLevel(bi, s));
      let toK = 0;
      if (want === bi) toK = tk;
      else if (want < 0) {
        this.local(b, a.goalX, a.goalZ, LO);
        if (Math.abs(LO[0]) < b.w / 2 - T && Math.abs(LO[1]) < b.d / 2 - T) toK = cur; // a goal inside, on this level
      }
      const k = this.plan(a, bi, cur, toK);
      if (k > 0) { this.setRoute(a, b, k, toK > 0 ? 2 : 3, time); a.flK = toK; if (toK > 0) this.stats.routesFloor++; else this.stats.routesDown++; return this.follow(a, out, time); }
      if (toK > 0) { a.flBadB = bi; a.flBadUntil = time + 60; this.stats.aborted++; }
      // No way to the wanted level from here: down and out (or, if even that fails, stay put).
      const kd = toK > 0 ? this.plan(a, bi, cur, 0) : -1;
      if (kd > 0) { this.setRoute(a, b, kd, 3, time); a.flK = 0; this.stats.routesDown++; return this.follow(a, out, time); }
      a.flMode = 0; out[0] = s.pos.x; out[1] = s.pos.z; return 1;
    }
    if (want < 0) { a.flMode = 0; return 0; }
    // On the ground, the goal is upstairs: to the foot of the first flight on the ground grid, then up.
    const b = this.buildings[want], L = this.level(want, 1)!;
    this.world(b, L.ax, L.az, out, 0);
    const dA = Math.hypot(out[0] - s.pos.x, out[1] - s.pos.z);
    if (dA > 0.8) {
      // Walking to the stairs on the ground grid; no progress for 10 s: the way in is blocked, give it up.
      if (a.flMode !== 1) { a.flMode = 1; a.flT = time; a.flBest = dA; }
      else if (dA < a.flBest - 0.5) { a.flBest = dA; a.flT = time; }
      else if (time - a.flT > 10) { a.flBadB = want; a.flBadUntil = time + 60; this.stats.aborted++; a.flMode = 0; return 0; }
      return 2;
    }
    a.flB = want;
    const k = this.plan(a, want, 0, tk);
    if (k < 0) { a.flBadB = want; a.flBadUntil = time + 60; this.stats.aborted++; a.flMode = 0; a.flB = -1; return 0; }
    this.setRoute(a, b, k, 2, time); a.flK = tk;
    this.stats.routesUp++;
    if (tk >= 2) this.stats.routesMulti++;
    return this.follow(a, out, time);
  }

  /**
   * Route (local x, z pairs into PATH) through building bi from level `from` (0: standing at the ground approach
   * of the first flight) to level `to` (0: out at the ground approach; else the agent's goal on that level), flight
   * by flight. Returns the PATH length, or -1 when some level on the way has no way through.
   */
  private plan(a: FloorAgent, bi: number, from: number, to: number): number {
    const b = this.buildings[bi], s = a.s;
    let k = 0, lvl = from, first = true;
    this.local(b, s.pos.x, s.pos.z, LS);
    let cx = LS[0], cz = LS[1];
    while (lvl < to) {
      const up = this.level(bi, lvl + 1);
      if (!up) return -1;
      if (lvl === 0) { PATH[k++] = up.bx; PATH[k++] = up.bz; }
      else {
        const here = this.level(bi, lvl);
        if (!here) return -1;
        k = this.levelPath(here, cx, cz, up.ax, up.az, k);
        if (k < 0) return -1;
        PATH[k++] = up.bx; PATH[k++] = up.bz;
      }
      PATH[k++] = up.xm; PATH[k++] = up.zf; PATH[k++] = up.xm; PATH[k++] = up.zt;
      cx = up.xm; cz = up.zt; lvl++; first = false;
      if (k > PATH.length - 16) return -1;
    }
    while (lvl > to) {
      const here = this.levels[bi] ? this.stack[bi]![lvl - 1] : null;
      if (!here) return -1;
      // Already on this level's arriving flight (the stairs down): straight down it.
      const onStairs = first && Math.abs(cx - here.xm) < 0.9 && cz < here.zt - 0.3 && cz > here.zf - 0.5;
      if (!onStairs) {
        const kk = here.usable && here.state === b.state ? this.levelPath(here, cx, cz, here.xm, here.zt, k) : -1;
        if (kk >= 0) k = kk;
        PATH[k++] = here.xm; PATH[k++] = here.zt;
      }
      PATH[k++] = here.xm; PATH[k++] = here.zf; PATH[k++] = here.bx; PATH[k++] = here.bz; PATH[k++] = here.ax; PATH[k++] = here.az;
      cx = here.ax; cz = here.az; lvl--; first = false;
      if (k > PATH.length - 16) return -1;
    }
    if (from >= 2 && to < from) this.stats.roofDescents++;
    if (to > 0) {
      const L = this.level(bi, to);
      if (!L) return -1;
      this.local(b, a.goalX, a.goalZ, LO);
      k = this.levelPath(L, cx, cz, LO[0], LO[1], k);
    }
    return k;
  }

  /** Down the stairs, flight by flight, from wherever the soldier is in building flB to the ground approach. */
  private startDown(a: FloorAgent, out: Float32Array, time: number): number {
    const bi = a.flB, b = this.buildings[bi];
    const k = this.plan(a, bi, Math.max(1, this.currentLevel(bi, a.s)), 0);
    if (k <= 0) { a.flMode = 0; out[0] = a.s.pos.x; out[1] = a.s.pos.z; return 1; }
    this.setRoute(a, b, k, 3, time); a.flK = 0;
    this.stats.routesDown++;
    return this.follow(a, out, time);
  }

  private setRoute(a: FloorAgent, b: any, k: number, mode: number, time: number): void {
    const n = Math.min(k, a.flPts.length) >> 1;
    for (let i = 0; i < n; i++) this.world(b, PATH[i * 2], PATH[i * 2 + 1], a.flPts, i * 2);
    a.flN = n; a.flI = 0; a.flMode = mode; a.flT = time; a.flBest = 1e9; a.flGX = a.goalX; a.flGZ = a.goalZ;
  }

  private follow(a: FloorAgent, out: Float32Array, time: number): number {
    const s = a.s;
    // Arrived, then jostled off the spot: step back onto it.
    if (a.flI >= a.flN && a.flMode === 2 && a.flN > 0) {
      const x = a.flPts[(a.flN - 1) * 2], z = a.flPts[(a.flN - 1) * 2 + 1];
      if ((x - s.pos.x) ** 2 + (z - s.pos.z) ** 2 > 0.8 * 0.8) { a.flI = a.flN - 1; a.flT = time; a.flBest = 1e9; }
    }
    while (a.flI < a.flN) {
      const x = a.flPts[a.flI * 2], z = a.flPts[a.flI * 2 + 1];
      const d = Math.hypot(x - s.pos.x, z - s.pos.z), last = a.flI === a.flN - 1;
      if (d < (last ? 0.3 : 0.45)) {
        a.flI++; a.flBest = 1e9; a.flT = time;
        if (last && a.flMode === 2) { this.stats.arrived++; a.flFail = 0; }
        continue;
      }
      if (d < a.flBest - 0.25) { a.flBest = d; a.flT = time; }
      else if (time - a.flT > 4) return this.stuck(a, out, time);
      out[0] = x; out[1] = z;
      return 1;
    }
    // Down: back on the ground grid.
    if (a.flMode === 3) { a.flMode = 0; a.flB = -1; a.flFail = 0; return 0; }
    // At the post: stand there.
    out[0] = a.flPts[(a.flN - 1) * 2]; out[1] = a.flPts[(a.flN - 1) * 2 + 1];
    return 1;
  }

  /** No progress for 4 s on a route (blocked by people, rubble, a changed building). */
  private stuck(a: FloorAgent, out: Float32Array, time: number): number {
    const s = a.s;
    a.flFail++;
    const b = a.flB >= 0 ? this.buildings[a.flB] : null;
    const high = b !== null && s.pos.y - (b.y || 0) > 0.5;
    if (!high) {
      // Never got onto the stairs: avoid this building's upper level for a minute; ground navigation resumes.
      this.stats.aborted++;
      if (a.flB >= 0) { a.flBadB = a.flB; a.flBadUntil = time + 60; }
      a.flMode = 0; a.flB = -1; a.flFail = 0;
      return 0;
    }
    if (a.flFail >= 3) {
      // Up there and cannot get anywhere: stay put (the tactical layer sees the post as unreachable).
      this.stats.stuckUp++;
      a.flBadB = a.flB; a.flBadUntil = time + 60;
      a.flMode = 0; a.flFail = 0;
      out[0] = s.pos.x; out[1] = s.pos.z;
      return 1;
    }
    // Re-plan from here (a comrade in the way moves on; a new hole is routed around).
    a.flT = time; a.flBest = 1e9;
    if (a.flMode === 3 || this.level(a.flB!) === null) return this.startDown(a, out, time);
    a.flMode = 0;
    return this.steer(a, out);
  }

  /**
   * ROOFTOP_DROP nodes (Milestone 4): flat roofs of buildings of three storeys or more (intact or lightly
   * damaged) where a helicopter can hover 1.5–2.5 m above the deck and put a sniper, SF or breacher team on the
   * roof. Computed once (layout), filtered by damage state when asked. Each: building, centre, roof height.
   */
  rooftopNodes(): { bi: number; x: number; z: number; y: number }[] {
    if (!this._roofs) {
      this._roofs = [];
      for (let bi = 0; bi < this.buildings.length; bi++) {
        const b = this.buildings[bi];
        if (!b || b.deck || b.type === 'custom' || b.type === 'bridge' || b.roof !== 'flat' || (b.floors || 0) < 3 || b.w < 8 || b.d < 8) continue;
        this._roofs.push({ bi, x: b.x, z: b.z, y: (b.y || 0) + b.floors * b.fh });
      }
    }
    return this._roofs.filter((n) => (this.buildings[n.bi].state || 0) < 2);
  }

  /** The rooftop node within r of (x, z), or null. */
  rooftopAt(x: number, z: number, r: number): { bi: number; x: number; z: number; y: number } | null {
    for (const n of this.rooftopNodes()) if ((n.x - x) ** 2 + (n.z - z) ** 2 < r * r) return n;
    return null;
  }

  /** Post of building bi's level k in world coordinates (x, z, outward normal x, z). */
  postWorld(bi: number, k: number, out: Float32Array, lvl = 1): void {
    const b = this.buildings[bi], p = this.stack[bi]![lvl - 1].posts[k], c = Math.cos(b.rot), s = Math.sin(b.rot);
    out[0] = b.x + p.x * c + p.z * s; out[1] = b.z - p.x * s + p.z * c;
    out[2] = p.ox * c + p.oz * s; out[3] = -p.ox * s + p.oz * c;
  }
}

const LO = new Float32Array(2);
const LS = new Float32Array(2);
