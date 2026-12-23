import { Archetype, ARCHETYPE_OF, PF } from './types.ts';

/** Metres from the player's soldier beyond which a calm one thinks at half rate, and at a quarter. */
const HALF = 400, QUARTER = 800;
/** Edge of a threat cell (m); how far an enemy on the ground, or in the air, keeps those around him wide awake. */
const CELL = 64, GROUND_R = 400, AIR_R = 800;
/** Seconds between two looks at where the enemy is (a cell is off by some 25 m by then: the radii allow for it). */
const EVERY = 0.5;

/**
 * Who may think less often without anybody noticing: ground soldiers and vehicle crews far from the player who have
 * nothing to react to. Rate only: the same perception, tactics and orders, a half or a quarter as often.
 *
 * Calm is: no target, no enemy in sight, not firing, not hit or shot at. A quarter takes more: nothing seen, heard or
 * passed on by the squad lately either, and no enemy near enough to be seen at all (further than any ground observer's
 * range, so the sweeps he leaves out would have found nothing); short of that it is a half, and a first sighting comes
 * a tenth of a second later at most. Whatever ends it, a noise, a hit, a near miss, a cue, a target, brings him back to
 * full rate at once. Pilots, air defence crews (they see for kilometres) and the player's own squad are always awake.
 */
export class CalmTiers {
  /** Per soldier: 0 full rate, 1 half, 2 a quarter. */
  readonly tier: Uint8Array;
  /** Awake whatever else until then (s). */
  private readonly until: Float32Array;
  private readonly n: number;
  private readonly half: number;
  /** Per side: cells with its enemies near. */
  private readonly near: [Uint8Array, Uint8Array];
  private readonly tmp: Uint8Array;
  private next = 0;
  readonly stats = { full: 0, half: 0, quarter: 0, woken: 0 };
  /** Off: everybody at full rate (`?aitiers=0`, to compare). */
  enabled = !(typeof location !== 'undefined' && new URLSearchParams(location.search).get('aitiers') === '0');

  private readonly game: any;
  private readonly engine: any;

  constructor(game: any, soldiers: number, engine: any) {
    this.game = game; this.engine = engine;
    this.tier = new Uint8Array(soldiers); this.until = new Float32Array(soldiers);
    this.half = game.map.terrain.seaHalf || game.map.terrain.half;
    this.n = Math.ceil(2 * this.half / CELL);
    this.near = [new Uint8Array(this.n * this.n), new Uint8Array(this.n * this.n)];
    this.tmp = new Uint8Array(this.n * this.n);
  }

  /** Where each side's enemies are near. */
  refresh(time: number): void {
    if (time < this.next && time > this.next - 10) return;
    this.next = time + EVERY;
    const g = this.game;
    for (let side = 0; side < 2; side++) {
      const N = this.near[side];
      N.fill(0);
      for (const air of [false, true]) {
        const T = this.tmp;
        T.fill(0);
        let any = false;
        if (!air) for (const s of g.soldiers) if (s.alive && s.team === 1 - side && !(s.vehicle && s.vehicle.isAircraft)) { T[this.cell(s.pos.x, s.pos.z)] = 1; any = true; }
        if (air) for (const v of g.vehicles.list) if (v.alive && v.isAircraft && v.team === 1 - side && v.occupied) { T[this.cell(v.pos.x, v.pos.z)] = 1; any = true; }
        if (any) this.spread(T, N, Math.ceil((air ? AIR_R : GROUND_R) / CELL));
      }
    }
    const S = this.stats;
    S.full = S.half = S.quarter = 0;
    for (let i = 0; i < this.tier.length; i++) { const q = g.soldiers[i]; if (q && q.alive && q.ai) { if (this.tier[i] === 0) S.full++; else if (this.tier[i] === 1) S.half++; else S.quarter++; } }
  }

  private at(x: number): number { return Math.max(0, Math.min(this.n - 1, ((x + this.half) / CELL) | 0)); }
  private cell(x: number, z: number): number { return this.at(z) * this.n + this.at(x); }

  /** Marks in `out` every cell within `r` cells of a marked one: along the rows, then the columns. */
  private spread(T: Uint8Array, out: Uint8Array, r: number): void {
    const n = this.n;
    for (let z = 0; z < n; z++) {
      // (`last`: how far to the right the marks already reach; from the right for those to the left)
      const o = z * n;
      let left = -1e9, right = 1e9;
      for (let x = 0; x < n; x++) { if (T[o + x] === 1) left = x; if (x - left <= r) T[o + x] |= 2; }
      for (let x = n - 1; x >= 0; x--) { if (T[o + x] & 1) right = x; if (right - x <= r) T[o + x] |= 2; }
    }
    for (let x = 0; x < n; x++) {
      let up = -1e9, down = 1e9;
      for (let z = 0; z < n; z++) { if (T[z * n + x] & 2) up = z; if (z - up <= r) out[z * n + x] = 1; }
      for (let z = n - 1; z >= 0; z--) { if (T[z * n + x] & 2) down = z; if (down - z <= r) out[z * n + x] = 1; }
    }
  }

  /** Works out his rate anew (before each look around him). */
  judge(o: number, time: number): number {
    return (this.tier[o] = this.enabled ? this.rate(o, time) : 0);
  }

  private rate(o: number, time: number): number {
    if (time < this.until[o]) return 0;
    const g = this.game, s = g.soldiers[o], a = s.ai, me = g.player, st = this.engine.st;
    const d2 = me ? (s.pos.x - me.pos.x) ** 2 + (s.pos.z - me.pos.z) ** 2 : 0;
    if (d2 < HALF * HALF || !a || a.target || a.fireMode !== 0 || st.suppression[o] > 0.02 || time - st.lastHitAt[o] < 15) return 0;
    if (s.squad && me.squad === s.squad) return 0;
    const v = s.vehicle;
    if (v) {
      const k = ARCHETYPE_OF[v.def.type as keyof typeof ARCHETYPE_OF];
      if (v.isAircraft || k === Archetype.SAM || k === Archetype.SPAAG) return 0;
    }
    const M = this.engine.memory, b = o * M.k;
    let most = d2 < QUARTER * QUARTER || s.team > 1 || this.near[s.team as 0 | 1][this.cell(s.pos.x, s.pos.z)] ? 1 : 2;
    for (let i = b; i < b + M.k; i++) {
      if (M.target[i] < 0) continue;
      if (M.flags[i] & PF.VISIBLE) return 0;
      if (time - M.lkpT[i] < 15) most = 1;
    }
    if (most === 1) return 1;
    const I = g.ai.investigation;
    if (I && I.suspicion[o] > 0.35 && time - I.susT[o] < 30) return 1;
    const q = s.squad;
    if (q) for (let i = 0; i < q.cTarget.length; i++) if (q.cTarget[i] >= 0 && time - q.cT[i] < 10) return 1;
    return 2;
  }

  /** Something happened to him: full rate from this moment. True if he was resting. */
  wake(o: number, time: number): boolean {
    this.until[o] = time + 5;
    if (this.tier[o] === 0) return false;
    this.tier[o] = 0; this.stats.woken++;
    return true;
  }
}
