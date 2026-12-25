import { hypot2 } from '../core/math.js';
/**
 * Airspace control: who owns the sky where, for both sides alike (updated once a second).
 *
 * The map is split into a grid of cells. Each side's score in a cell comes from:
 *   - its fighters in the air (each one covers ~700 m around it, falling off with distance);
 *   - its ground-based air defence (base SAM sites, SAM launchers, SPAAGs), over their engagement range.
 * Control of a cell for a side = its score minus the enemy's. A cell is held (air superiority) above +0.35,
 * denied below -0.35, contested between.
 *
 * Each side only knows the enemy air defence it has seen: base SAM sites are known from the start; SAM and
 * SPAAG vehicles once a friendly has observed them (the observation board, last 120 s).
 *
 * What it drives:
 *   - capPoint(team): fighter combat air patrol station. The contested cell that matters most (enemy air seen there
 *     recently, friendly strike work under way, near the front), outside known enemy SAM cover. Both sides' CAPs
 *     push into the same contested sky, which is where the dogfights happen.
 *   - threatAt / coverBy: known enemy air defence over a point (strike tasking, SEAD, routing).
 *   - steer(): a flight direction bent round known SAM / SPAAG cover the aircraft does not need to enter.
 *   - superiority[team]: share of the contested front the side holds (telemetry, the air ledger).
 */
const N = 12;
const FIGHTER_R = 700;

export class Airspace {
  constructor(game) {
    this.game = game;
    const half = game.map.terrain.half;
    this.half = half; this.cell = (half * 2) / N;
    this.control = [new Float32Array(N * N), new Float32Array(N * N)];
    /** Recent enemy air activity per cell for each side (decays): where hostile aircraft have been. */
    this.hostile = [new Float32Array(N * N), new Float32Array(N * N)];
    /** Friendly strike work per cell (CAS targets being worked). */
    this.work = [new Float32Array(N * N), new Float32Array(N * N)];
    /** Known enemy air defence for each side: { x, z, r, v (vehicle or null), kind }. */
    this.threats = [[], []];
    this.superiority = [0, 0];
    this.stats = { samples: 0, held: [0, 0], denied: [0, 0], contested: 0, capMoves: 0, sead: 0, reroutes: 0, casHeld: 0 };
    this._t = 0;
    this._rev = [new Map(), new Map()];
    this._bases = [];
    for (const b of game.map.bases || []) for (const s of b.sams || []) this._bases.push({ x: s.x, z: s.z, team: s.team });
  }

  idx(x, z) {
    const i = Math.min(N - 1, Math.max(0, Math.floor((x + this.half) / this.cell)));
    const j = Math.min(N - 1, Math.max(0, Math.floor((z + this.half) / this.cell)));
    return j * N + i;
  }
  cx(k) { return -this.half + ((k % N) + 0.5) * this.cell; }
  cz(k) { return -this.half + (Math.floor(k / N) + 0.5) * this.cell; }

  update(dt) {
    if ((this._t -= dt) > 0) return;
    this._t = 1;
    const g = this.game, list = g.vehicles.list, time = g.time;
    // Known enemy air defence for each side.
    for (let s = 0; s < 2; s++) {
      const T = this.threats[s]; T.length = 0;
      for (let i = 0, bs = this._bases; i < bs.length; i++) { const b = bs[i]; if (b.team !== s) T.push({ x: b.x, z: b.z, r: 460, v: null, kind: 'base' }); }
      for (let j = 0, vs = list; j < vs.length; j++) { const v = vs[j];
        if (!v.alive || v.team === s || v.team < 0) continue;
        const ty = v.def.type;
        if (ty !== 'sam' && ty !== 'spaag') continue;
        if (!v.occupied && ty === 'sam') continue;
        if (!this._seen(s, v, time)) continue;
        T.push({ x: v.pos.x, z: v.pos.z, r: ty === 'sam' ? 950 : 650, v, kind: ty });
      }
    }
    // Scores.
    const C0 = this.control[0], C1 = this.control[1];
    C0.fill(0);
    for (let n = 0, vList = list; n < vList.length; n++) { const v = vList[n];
      if (!v.alive || !v.isAircraft || !v.occupied || v.grounded > 0 || v.altitude < 15) continue;
      const fighter = v.weapons && v.weapons.some((w) => w.def.homing === 'air');
      const sg = v.team === 0 ? 1 : -1;
      if (fighter) this._splat(C0, v.pos.x, v.pos.z, FIGHTER_R, sg * (v.def.kind === 'jet' ? 1 : 0.4));
      // Hostile air activity, seen by the other side.
      const H = this.hostile[1 - v.team];
      H[this.idx(v.pos.x, v.pos.z)] = Math.min(4, H[this.idx(v.pos.x, v.pos.z)] + (fighter ? 1 : 0.6));
    }
    for (let s = 0; s < 2; s++) {
      // Ground-based air defence (true positions: it covers its sky whether the enemy knows it or not).
      for (let bI = 0, bList = this._bases; bI < bList.length; bI++) { const b = bList[bI]; if (b.team === s) this._splat(C0, b.x, b.z, 460, s === 0 ? 0.9 : -0.9); }
      for (let vI = 0, vAll = list; vI < vAll.length; vI++) { const v = vAll[vI];
        if (!v.alive || v.team !== s || !v.occupied) continue;
        const ty = v.def.type;
        if (ty === 'sam') this._splat(C0, v.pos.x, v.pos.z, 950, s === 0 ? 0.8 : -0.8);
        else if (ty === 'spaag') this._splat(C0, v.pos.x, v.pos.z, 650, s === 0 ? 0.5 : -0.5);
      }
      const H = this.hostile[s], W = this.work[s];
      for (let k = 0; k < N * N; k++) { H[k] *= 0.97; W[k] *= 0.9; }
    }
    for (let k = 0; k < N * N; k++) C1[k] = -C0[k];
    // Superiority: share of cells held, among the cells that are not deep in either side's base cover.
    let held0 = 0, held1 = 0, cont = 0, tot = 0;
    for (let k = 0; k < N * N; k++) {
      const c = C0[k];
      if (Math.abs(c) > 2.2) continue; // (a base's own sky)
      tot++;
      if (c > 0.35) held0++; else if (c < -0.35) held1++; else cont++;
    }
    this.superiority[0] = tot ? held0 / tot : 0; this.superiority[1] = tot ? held1 / tot : 0;
    this.stats.samples++; this.stats.held[0] += held0; this.stats.held[1] += held1; this.stats.contested += cont;
  }

  _splat(F, x, z, r, w) {
    const c = this.cell, n = Math.ceil(r / c);
    const ci = Math.floor((x + this.half) / c), cj = Math.floor((z + this.half) / c);
    for (let j = cj - n; j <= cj + n; j++) {
      if (j < 0 || j >= N) continue;
      for (let i = ci - n; i <= ci + n; i++) {
        if (i < 0 || i >= N) continue;
        const k = j * N + i, d = hypot2(this.cx(k) - x, this.cz(k) - z);
        if (d < r) F[k] += w * (1 - (d / r) * 0.6);
      }
    }
  }

  /** Side s heard vehicle v's radar (a lock on one of its aircraft). */
  reveal(s, v, time) { this._rev[s].set(v, time); }

  /** Has side s observed vehicle v recently (the observation board, or its radar emissions)? */
  _seen(s, v, time) {
    const rv = this._rev[s].get(v);
    if (rv !== undefined && time - rv < 120) return true;
    const B = this.game.ai && this.game.ai.board;
    if (!B) return true;
    for (let i = 0; i < B.cap; i++) if (B.team[i] === s && time - B.last[i] < 120 && (B.x[i] - v.pos.x) ** 2 + (B.z[i] - v.pos.z) ** 2 < 80 * 80) return true;
    return false;
  }

  /** Air control at (x, z) for team (-ve: the enemy owns it). */
  controlAt(team, x, z) { return this.control[team][this.idx(x, z)]; }

  /** Known enemy air defence over (x, z): 0 none, ~1 inside one launcher's cover, more for overlapping cover. */
  threatAt(team, x, z, kinds) {
    let s = 0;
    for (const t of this.threats[team]) {
      if (kinds && !kinds.includes(t.kind)) continue;
      const d = hypot2(t.x - x, t.z - z);
      if (d < t.r) s += 1 - (d / t.r) * 0.5;
    }
    return s;
  }

  /** The known enemy SAM / SPAAG vehicle covering (x, z) (a SEAD target), or null. */
  coverBy(team, x, z) {
    let best = null, bd = 1e9;
    for (const t of this.threats[team]) {
      if (!t.v || !t.v.alive) continue;
      const d = hypot2(t.x - x, t.z - z);
      if (d < t.r && d < bd) { bd = d; best = t.v; }
    }
    return best;
  }

  /** A friendly strike aircraft is working a target at (x, z) (the CAP covers it). */
  noteWork(team, x, z) { const k = this.idx(x, z); this.work[team][k] = Math.min(3, this.work[team][k] + 1); }

  /**
   * Fighter CAP station for team: the cell scoring highest on recent hostile air, friendly strike work and
   * contested control, away from known enemy SAM cover and not over its own base. Writes [x, z] into out.
   */
  capPoint(team, out, fromX, fromZ) {
    const C = this.control[team], H = this.hostile[team], W = this.work[team];
    let best = -1, bs = -1e9;
    const flags = this.game.capture && this.game.capture.flags;
    for (let k = 0; k < N * N; k++) {
      const x = this.cx(k), z = this.cz(k);
      if (Math.max(Math.abs(x), Math.abs(z)) > this.half - 160) continue;
      if (this.threatAt(team, x, z) > 0.6) continue;
      let front = 0;
      if (flags) for (let i = 0, fs = flags; i < fs.length; i++) { const f = fs[i]; if (!f.base && hypot2(f.x - x, f.z - z) < 500) front += f.owner === team ? 0.15 : 0.35; }
      const c = C[k];
      const s = H[k] * 1.2 + W[k] * 1.5 + front + (c > 1.2 ? -1 : c < -0.35 ? 0.2 : 0.6 - Math.abs(c) * 0.5) - (fromX !== undefined ? hypot2(fromX - x, fromZ - z) / 3000 : 0);
      if (s > bs) { bs = s; best = k; }
    }
    if (best < 0) return false;
    out[0] = this.cx(best); out[1] = this.cz(best);
    return true;
  }

  /**
   * Bend a wanted flight direction D (THREE.Vector3, horizontal part used) round known enemy air defence ahead of
   * aircraft v, unless the destination (dx, dz) is itself inside that cover (then it goes in low instead: D.y is
   * lowered toward ~60 m above the ground). Returns true when it changed D.
   */
  steer(v, D, dx, dz, agl) {
    const T = this.threats[v.team];
    if (!T.length) return false;
    const vx = v.vel.x, vz = v.vel.z, ax = v.pos.x + vx * 6, az = v.pos.z + vz * 6;
    let px = 0, pz = 0, inside = false;
    for (const t of T) {
      const dDest = dx === null ? 1e9 : hypot2(t.x - dx, t.z - dz);
      const d = Math.min(hypot2(t.x - ax, t.z - az), hypot2(t.x - v.pos.x, t.z - v.pos.z));
      if (d > t.r + 250) continue;
      if (dDest < t.r) { inside = true; continue; }
      const w = Math.min(2, 1 - (d - t.r) / 250) * 1.6;
      const ox = v.pos.x - t.x, oz = v.pos.z - t.z, ol = hypot2(ox, oz) || 1;
      px += (ox / ol) * w; pz += (oz / ol) * w;
    }
    if (!px && !pz && !inside) return false;
    const hl = hypot2(D.x, D.z) || 1;
    if (px || pz) {
      D.x = D.x / hl + px; D.z = D.z / hl + pz;
      const l2 = hypot2(D.x, D.z) || 1; D.x = (D.x / l2) * hl; D.z = (D.z / l2) * hl;
      this.stats.reroutes++;
    }
    // Going in under the radar cover: low.
    if (inside && agl > 90) D.y = Math.min(D.y, -0.15 * hl);
    return true;
  }

  report() {
    const S = this.stats, n = S.samples || 1;
    return { heldPct: [Math.round((S.held[0] / n) / (N * N) * 100), Math.round((S.held[1] / n) / (N * N) * 100)], superiorityNow: this.superiority.map((x) => +x.toFixed(2)),
      capMoves: S.capMoves, sead: S.sead, bugOuts: S.bugOuts || 0, reroutes: S.reroutes, casHeld: S.casHeld, knownThreats: [this.threats[0].length, this.threats[1].length] };
  }
}
