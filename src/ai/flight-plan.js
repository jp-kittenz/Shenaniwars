/**
 * A way through the sky for one helicopter that must not be met: round the enemies, the air defence and the flags of the other
 * side its own side KNOWS of (the observation board, the airspace picture, the map), not over them. A coarse grid over the sea and
 * the land, cheapest way from the start to everywhere at once: whoever chooses a landing zone can compare what each costs to
 * reach. Worked out once when a flight is planned, not every frame.
 */
import { ObsCat } from './intel.ts';

const CELL = 125, HALF = 2750, N = Math.ceil((2 * HALF) / CELL);
/** Metres of detour a metre through each is worth: air defence (full cover), each known man (a vehicle 3) up to MEN_TOP, an enemy flag, the target, a warship (she is in plain sight on the water). */
const C_AIR = 9, C_MAN = 1.1, MEN_TOP = 8, C_FLAG = 4, C_TARGET = 6, C_SHIP = 4;
const UNARMED = new Set(['landing', 'lcraft', 'lifeboat', 'rhib']);
const MAN_R = 260, FLAG_R = 330, TARGET_R = 420, SHIP_R = 1000;
/** From here on a stretch of the way counts as no way for a helicopter full of men. */
export const HOT_WAY = 5;

export class FlightPlan {
  constructor(game) {
    this.game = game;
    this.risk = new Float32Array(N * N); this.men = new Float32Array(N * N); this.dist = new Float32Array(N * N); this.prev = new Int16Array(N * N);
    this._heap = []; this._key = new Float32Array(N * N);
  }

  cell(x, z) { const f = (v) => Math.max(0, Math.min(N - 1, Math.floor((v + HALF) / CELL))); return f(z) * N + f(x); }
  cx(k) { return (k % N + 0.5) * CELL - HALF; }
  cz(k) { return (Math.floor(k / N) + 0.5) * CELL - HALF; }

  _disc(F, x, z, r, w) {
    const i0 = Math.max(0, Math.floor((x - r + HALF) / CELL)), i1 = Math.min(N - 1, Math.floor((x + r + HALF) / CELL)), j0 = Math.max(0, Math.floor((z - r + HALF) / CELL)), j1 = Math.min(N - 1, Math.floor((z + r + HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * N + i; if ((this.cx(k) - x) ** 2 + (this.cz(k) - z) ** 2 < r * r) F[k] += w; }
  }

  /** Everything reachable for `team` from (x, z), keeping away from the target at (tx, tz). */
  from(team, x, z, tx, tz) {
    const g = this.game, B = g.ai.board, AS = g.airspace, R = this.risk, M = this.men, D = this.dist, H = this._heap, K = this._key, P = this.prev;
    R.fill(0); M.fill(0); D.fill(1e9); P.fill(-1); H.length = 0;
    B.each(team, g.time, 60, (i) => this._disc(M, B.x[i], B.z[i], MAN_R, B.idN[i] * (B.cat[i] >= ObsCat.LIGHT_VEHICLE ? 3 : 1)));
    for (const f of g.capture.flags) if (f.owner === 1 - team) this._disc(R, f.x, f.z, FLAG_R, C_FLAG);
    if (g.ships) for (const s of g.ships.list) if (s.alive && s.team === 1 - team && !s.abandon && !UNARMED.has(s.def.cls)) this._disc(R, s.pos.x, s.pos.z, SHIP_R, C_SHIP);
    this._disc(R, tx, tz, TARGET_R, C_TARGET);
    for (let k = 0; k < N * N; k++) R[k] += Math.min(MEN_TOP, M[k]) * C_MAN + (AS ? AS.threatAt(team, this.cx(k), this.cz(k)) * C_AIR : 0);
    const put = (k, d) => { let i = H.length; H.push(k); K[k] = d; while (i > 0) { const p = (i - 1) >> 1; if (K[H[p]] <= d) break; H[i] = H[p]; i = p; } H[i] = k; };
    const start = this.cell(x, z); this.start = start; D[start] = 0; put(start, 0);
    const done = this._done || (this._done = new Uint8Array(N * N)); done.fill(0);
    while (H.length) {
      const k = H[0], last = H.pop();
      if (H.length) { let i = 0; const d = K[last]; for (;;) { let c = 2 * i + 1; if (c >= H.length) break; if (c + 1 < H.length && K[H[c + 1]] < K[H[c]]) c++; if (K[H[c]] >= d) break; H[i] = H[c]; i = c; } H[i] = last; }
      if (done[k]) continue; done[k] = 1;
      const i = k % N, j = Math.floor(k / N);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if ((!di && !dj) || i + di < 0 || j + dj < 0 || i + di >= N || j + dj >= N) continue;
        const o = k + dj * N + di; if (done[o]) continue;
        const d = D[k] + CELL * Math.hypot(di, dj) * (1 + (R[k] + R[o]) / 2);
        if (d < D[o]) { D[o] = d; P[o] = k; put(o, d); }
      }
    }
    return this;
  }

  /** What it costs to fly to (x, z): metres, the dangerous ones counted several times. */
  cost(x, z) { return this.dist[this.cell(x, z)]; }

  /** The worst cell on the way to (x, z), the first 300 m (where it starts, it is) left out. */
  worst(x, z) {
    let w = 0; const sx = this.cx(this.start), sz = this.cz(this.start);
    for (let k = this.cell(x, z); k >= 0; k = this.prev[k]) if (Math.hypot(this.cx(k) - sx, this.cz(k) - sz) > 300) w = Math.max(w, this.risk[k]);
    return w;
  }

  /** What the rest of a way planned earlier costs from (x, z) by what is known now. */
  costOf(way, x, z) {
    let c = 0;
    for (let i = way.step || 0; i < way.length / 2; i++) {
      const tx = way[i * 2], tz = way[i * 2 + 1], d = Math.hypot(tx - x, tz - z), n = Math.max(1, Math.ceil(d / CELL));
      for (let k = 1; k <= n; k++) c += d / n * (1 + this.risk[this.cell(x + (tx - x) * k / n, z + (tz - z) * k / n)]);
      x = tx; z = tz;
    }
    return c;
  }

  /** The way to (x, z): [x, z, x, z, …], ending at (x, z) itself. */
  way(x, z) {
    const out = [z, x];
    for (let k = this.prev[this.cell(x, z)]; k >= 0 && k !== this.start; k = this.prev[k]) out.push(this.cz(k), this.cx(k));
    return out.reverse();
  }
}

/** The point on the way to steer for: the furthest one within `ahead` m of the nearest, never back again. `way.step` is kept on it. */
export function along(way, x, z, ahead, out) {
  const n = way.length / 2; let i = way.step || 0;
  while (i < n - 1 && Math.hypot(way[i * 2] - x, way[i * 2 + 1] - z) < ahead) i++;
  way.step = i; out[0] = way[i * 2]; out[1] = way[i * 2 + 1];
  return i >= n - 1;
}
