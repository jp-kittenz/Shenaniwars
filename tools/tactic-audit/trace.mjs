// Reads a trace written by run.mjs. Positions in metres, x east, z south; a man facing `yaw` looks along (sin yaw, cos yaw).
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const i16 = (s) => { const b = Buffer.from(s, 'base64'); return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

export class Trace {
  constructor(file) {
    const d = this.d = JSON.parse(gunzipSync(readFileSync(file)));
    this.name = d.name || `${d.arena}-${d.seed}`; this.A = i16(d.men16); this.B = i16(d.veh16); this.NM = d.men.length; this.NV = d.vehicles.length;
    this.team = d.men.map((m) => m[1]); this.mines = [...d.start.mines, ...d.works.mines]; this.trench = d.works.trench; this.end = (d.frames - 1) * d.every;
    // Who belongs to which squad (taken from the last frame he was in one).
    this.squads = new Map(); const seen = new Int32Array(this.NM).fill(-1);
    for (let f = 0; f < d.frames; f += 25) for (let i = 0; i < this.NM; i++) { const q = this.A[(f * this.NM + i) * d.sf + 7]; if (q >= 0 && seen[i] !== q >> 1) { seen[i] = q >> 1; if (!this.squads.has(q >> 1)) this.squads.set(q >> 1, new Set()); this.squads.get(q >> 1).add(i); } }
    this.bySlot = new Map(d.men.map((m, i) => [m[0], i])); this.vSlot = new Map(d.vehicles.map((v, i) => [v[0], i]));
    this._cache = new Map();
  }
  frame(t) { return Math.max(0, Math.min(this.d.frames - 1, Math.round(t / this.d.every))); }
  /** Man i at frame f, or null when dead. */
  man(f, i) {
    const o = (f * this.NM + i) * this.d.sf, A = this.A, w = A[o + 3]; if (!(w & 1)) return null;
    return { i, x: A[o] / 10, z: A[o + 1] / 10, yaw: A[o + 2] / 10000, seated: !!(w & 2), fire: !!(w & 4), rush: !!(w & 8), sees: !!(w & 16), out: !!(w & 32), goal: !!(w & 64), leader: !!(w & 128), action: w >> 8, gx: A[o + 4] / 10, gz: A[o + 5] / 10, supp: (A[o + 6] & 255) / 100, shots: A[o + 6] >> 8, squad: A[o + 7] >> 1, ft: A[o + 7] & 1, veh: A[o + 8] };
  }
  veh(f, i) {
    const o = (f * this.NV + i) * this.d.vf, B = this.B, w = B[o + 4]; if (!(w & 1)) return null;
    return { i, x: B[o] / 10, z: B[o + 1] / 10, yaw: B[o + 2] / 10000, gun: B[o + 3] / 10000, manned: !!(w & 2), air: !!(w & 4), team: (w >> 3) & 1, mode: B[o + 5], heavy: B[o + 6] & 255, light: (B[o + 6] >> 8) & 255, riders: B[o + 7], gx: B[o + 8] / 10, gz: B[o + 9] / 10 };
  }
  /** Everyone fit and on foot at second t: position, speed over the second round it, rounds fired in that second. */
  foot(t) {
    let L = this._cache.get(t); if (L) return L;
    L = []; const f = this.frame(t), a = Math.max(0, f - 2), b = Math.min(this.d.frames - 1, f + 3), dt = (b - a) * this.d.every || 1;
    for (let i = 0; i < this.NM; i++) {
      const m = this.man(f, i); if (!m || m.seated || m.out) continue;
      const p = this.man(a, i), q = this.man(b, i); m.vx = m.vz = 0; m.t = this.team[i];
      if (p && q && !p.seated && !q.seated) { const dx = q.x - p.x, dz = q.z - p.z; if (Math.hypot(dx, dz) < 15) { m.vx = dx / dt; m.vz = dz / dt; } }
      m.v = Math.hypot(m.vx, m.vz); m.n = 0; m.blind = 0;
      for (let k = a; k < b; k++) { const o = (k * this.NM + i) * this.d.sf, n = this.A[o + 6] >> 8; m.n += n; if (!(this.A[o + 3] & 16)) m.blind += n; }
      L.push(m);
    }
    if (this._cache.size > 700) this._cache.clear();
    this._cache.set(t, L); return L;
  }
  ev(kind, a, b) { return this.d.ev[kind].filter((e) => e[0] >= a && e[0] <= b); }
}
