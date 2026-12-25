import { settle } from '../core/shape.ts';
/**
 * Air picture: what each side's search radars (MRT-53 / 96L6E, `def.type === 'radar'`, crewed, sensors intact)
 * hold in the sky, refreshed every 0.5 s with no allocation.
 *
 *  - cued(team, x, z): a friendly search radar covers this point, so an air-defence gun there is handed tracks
 *    out to its full air range (SPAAG_CUED_AIR) instead of its own fire-control radar's (SPAAG_OWN_AIR);
 *  - track(team, x, z, range): the nearest enemy aircraft a friendly radar holds within `range` of the point
 *    (the gunner pre-slews onto it before it is in sight; radar horizon: below 22 m AGL behind terrain is clutter).
 * Symmetric for both sides: same ranges, same masking.
 */
export const SPAAG_OWN_AIR = 2600, SPAAG_CUED_AIR = 3500;
const MAX_RADARS = 16, MAX_TRACKS = 48;

class AirPicture {
  constructor(game) {
    this.game = game; this.at = -1;
    /** radar x, z, range² per team (flat: team * MAX_RADARS + k) */
    this.rx = new Float32Array(2 * MAX_RADARS); this.rz = new Float32Array(2 * MAX_RADARS); this.rr = new Float32Array(2 * MAX_RADARS);
    this.nr = new Int32Array(2);
    /** enemy aircraft held by each side's radars (vehicle list indices) */
    this.tr = new Int32Array(2 * MAX_TRACKS); this.nt = new Int32Array(2);
    this.stats = { cues: 0, tracks: 0, masked: 0 };
    settle(this, ['at']);
  }

  update() {
    const g = this.game;
    if (g.time - this.at < 0.5) return;
    this.at = g.time;
    const list = g.vehicles.list;
    this.nr[0] = this.nr[1] = 0; this.nt[0] = this.nt[1] = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r.alive || r.def.type !== 'radar' || !r.occupied || r.opticsDead || (r.team !== 0 && r.team !== 1)) continue;
      const T = r.team, k = this.nr[T];
      if (k >= MAX_RADARS) continue;
      const R = r.def.radarRange || 2400;
      this.rx[T * MAX_RADARS + k] = r.pos.x; this.rz[T * MAX_RADARS + k] = r.pos.z; this.rr[T * MAX_RADARS + k] = R * R;
      this.nr[T] = k + 1;
    }
    if (!(this.nr[0] | this.nr[1])) return;
    const phys = g.physics, terrain = g.map.terrain;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o.alive || !o.isAircraft || o.altitude < 4 || (o.team !== 0 && o.team !== 1)) continue;
      const T = 1 - o.team;
      if (this.nt[T] >= MAX_TRACKS || !this._covers(T, o.pos.x, o.pos.z)) continue;
      // Terrain clutter: nap-of-the-earth below 22 m AGL is lost unless a radar has a clear line to it.
      if (o.pos.y - Math.max(0, terrain.height(o.pos.x, o.pos.z)) < 22 && !this._sees(T, o, phys, terrain)) { this.stats.masked++; continue; }
      this.tr[T * MAX_TRACKS + this.nt[T]++] = i;
      this.stats.tracks++;
    }
  }

  _covers(T, x, z) {
    for (let k = 0, n = this.nr[T]; k < n; k++) {
      const j = T * MAX_RADARS + k, dx = x - this.rx[j], dz = z - this.rz[j];
      if (dx * dx + dz * dz < this.rr[j]) return true;
    }
    return false;
  }

  _sees(T, o, phys, terrain) {
    for (let k = 0, n = this.nr[T]; k < n; k++) {
      const j = T * MAX_RADARS + k, x = this.rx[j], z = this.rz[j];
      if ((o.pos.x - x) ** 2 + (o.pos.z - z) ** 2 > this.rr[j]) continue;
      if (phys.losClear(x, terrain.height(x, z) + 6, z, o.pos.x, o.pos.y, o.pos.z)) return true;
    }
    return false;
  }

  /** Is (x, z) inside a friendly search radar's coverage? */
  cued(team, x, z) {
    if (team !== 0 && team !== 1) return false;
    this.update();
    return this._covers(team, x, z);
  }

  /** Nearest enemy aircraft held by `team`'s radars within `range` of (x, z); null if none. */
  track(team, x, z, range) {
    if (team !== 0 && team !== 1) return null;
    this.update();
    const list = this.game.vehicles.list;
    let best = null, bd = range * range;
    for (let k = 0, n = this.nt[team]; k < n; k++) {
      const o = list[this.tr[team * MAX_TRACKS + k]];
      if (!o || !o.alive) continue;
      const d = (o.pos.x - x) ** 2 + (o.pos.z - z) ** 2;
      if (d < bd) { bd = d; best = o; }
    }
    if (best) this.stats.cues++;
    return best;
  }
}

/** The game's air picture (created on first use). */
export function airPicture(g) {
  return g._airPicture || (g._airPicture = new AirPicture(g));
}
