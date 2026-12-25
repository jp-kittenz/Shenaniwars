import { overwatchScore } from '../ai/emergent.ts';
import { Role, Profile } from '../ai/roles.ts';
import { SfStage } from '../ai/op-records.ts';
import { hypot2 } from '../core/math.js';

/**
 * Field duties (Milestone 4): one slot per soldier for a job that field operations offers him — a sniper's
 * overwatch post, CPR on a buddy, carrying a casualty to the ambulance, playing dead, a vengeance push, grief,
 * welding a cope cage, pre-flight prep on the apron, looting a checkpoint... Whoever offers the duty has already
 * answered Q1–Q5 for that soldier (`ans`); the soldier's own brain (perception-utility.ts, Action.DUTY) weighs it
 * against everything else he could do, so a duty never overrides a firefight by script. Typed arrays sized for
 * the MM1 soldier capacity, allocated once.
 */
export const Duty = {
  OVERWATCH: 0, CPR: 1, LITTER: 2, PLAY_DEAD: 3, VENGEANCE: 4, GRIEF: 5, COPE_CAGE: 6, PREFLIGHT: 7, LOOT: 8, GUARD: 9,
  CSAR: 10, REVOLT: 11, BODY_CHECK: 12, MAYDAY_WAIT: 13, LINK_UP: 14, CLEAR_FLOOR: 15, BREACH_WALL: 16,
  /** A combat mechanic's station at a repair point (supply zone, checkpoint, airfield / helipads). */
  MECH_POST: 17, /** A scout's own observation post ahead of his squad. */ RECON_OP: 18,
};
export const DUTY_NAMES = ['overwatch post', 'CPR', 'litter carry', 'playing dead', 'vengeance', 'grief', 'cope cage', 'pre-flight prep',
  'looting', 'guard post', 'CSAR', 'revolt', 'body check', 'awaiting CSAR', 'link-up with dropped vehicle', 'clearing floor',
  'breaching charge', 'mechanic post', 'recon observation post'];

export class DutyBoard {
  /** @param {number} cap soldier capacity */
  constructor(cap) {
    this.cap = cap;
    this.kind = new Int8Array(cap).fill(-1);
    this.x = new Float32Array(cap); this.z = new Float32Array(cap);
    this.b = new Int16Array(cap).fill(-1);
    /** Level of building b the duty is on (1 = first floor). */
    this.k = new Int8Array(cap).fill(1);
    this.stance = new Uint8Array(cap); this.fire = new Uint8Array(cap); this.sprint = new Uint8Array(cap);
    this.r = new Float32Array(cap).fill(2.5);
    this.look = new Float32Array(cap).fill(NaN);
    this.util = new Float32Array(cap);
    this.ans = new Float32Array(cap * 5);
    this.until = new Float32Array(cap);
    this.ref = new Int32Array(cap).fill(-1);
    this.work = new Float32Array(cap);
    this.stats = { offered: new Array(DUTY_NAMES.length).fill(0), worked: new Array(DUTY_NAMES.length).fill(0) };
  }

  /**
   * Offers duty `kind` to soldier o at (x, z) with utility `util` until `until`, and its Q1–Q5 answers.
   * Re-offering the same duty only refreshes it (the work done so far is kept).
   */
  offer(o, kind, x, z, util, until, why, need, benefit, outcome, resources, ref = -1) {
    if (this.kind[o] !== kind || this.ref[o] !== ref) { this.work[o] = 0; this.stats.offered[kind]++; this.b[o] = -1; this.k[o] = 1; this.look[o] = NaN; this.r[o] = 2.5; this.stance[o] = 1; this.fire[o] = 1; this.sprint[o] = 0; }
    this.kind[o] = kind; this.x[o] = x; this.z[o] = z; this.util[o] = util; this.until[o] = until; this.ref[o] = ref;
    const k = o * 5; this.ans[k] = +why; this.ans[k + 1] = +need; this.ans[k + 2] = +benefit; this.ans[k + 3] = +outcome; this.ans[k + 4] = +resources;
  }

  clear(o) { this.kind[o] = -1; this.ref[o] = -1; this.work[o] = 0; }

  active(o, time) { return this.kind[o] >= 0 && time <= this.until[o]; }
}

const P4 = new Float32Array(4);

/**
 * Sniper overwatch (Milestone 4): every few seconds each sniper weighs where to shoot from — the post he holds,
 * upper-floor / roof posts (floors.ts), and ridge samples around the area his squad cares about (its objective,
 * or the freshest enemy observation near it) — on height, distance band, concealment, known exposure and the
 * walk (emergent.ts overwatchScore). The best is offered as a duty; his brain still decides whether to go.
 */
export class Overwatch {
  constructor(fo) {
    this.fo = fo;
    this.stats = { evaluated: 0, posts: 0, ridges: 0, roofs: 0, towers: 0, moves: 0 };
    this._next = new Float32Array(fo.game.soldiers.length);
  }

  /** Another living soldier already holds (or is heading for) this watchtower deck. */
  _towerTaken(p, s) {
    const g = this.fo.game, D = this.fo.duty;
    for (const m of g.soldiers) {
      if (m === s || !m.alive || m.team !== s.team) continue;
      if ((D.kind[m.id] === 0 && Math.abs(D.x[m.id] - p.x) < 1 && Math.abs(D.z[m.id] - p.z) < 1) || ((m.pos.x - p.x) ** 2 + (m.pos.z - p.z) ** 2 < 4 && m.pos.y > p.y - 1)) return true;
    }
    return false;
  }

  tick(time) {
    const g = this.fo.game, D = this.fo.duty;
    for (let i = 0, ss = g.soldiers; i < ss.length; i++) { const s = ss[i];
      if ((s.role !== Role.SNIPER && s.role !== Role.MARKSMAN && !this.sfOverwatch(s)) || !s.alive || s.isPlayer || s.vehicle || s.pow || s.downed || !s.squad) continue;
      if (time < this._next[s.id]) continue;
      this._next[s.id] = time + 5 + (s.id % 5);
      const kind = D.kind[s.id];
      if (kind >= 0 && kind !== 0 && D.active(s.id, time)) continue; // busier duty (CPR, grief...)
      this.evaluate(s, time);
    }
  }

  /**
   * The SF team's sniper covers the team's target once the team is on site (contemplating → executing): his post
   * is chosen like any sniper's, around the operation's target instead of a squad objective.
   */
  sfOverwatch(s) {
    if (s.role !== Role.SF || s.profile !== Profile.SF_SNIPER || !s.squad) return false;
    const op = s.squad.sfOp;
    return !!op && op.stage >= SfStage.ONSITE_CONTEMPLATING && op.stage <= SfStage.CONSIDERING;
  }

  /** Area the sniper watches: his squad's objective (an SF sniper: the operation's target), nudged toward the freshest known enemy near it. */
  area(s, out) {
    const q = s.squad, op = s.role === Role.SF ? q.sfOp : null, o = q.objective;
    let x = op ? op.x : o ? o.x : q.cx, z = op ? op.z : o ? o.z : q.cz;
    const B = this.fo.game.ai && this.fo.game.ai.board;
    if (B) {
      let best = -1, bt = 25;
      for (let i = 0; i < B.cap; i++) {
        if (B.team[i] !== s.team || this.fo.game.time - B.last[i] > bt) continue;
        if ((B.x[i] - x) ** 2 + (B.z[i] - z) ** 2 > 260 * 260) continue;
        bt = this.fo.game.time - B.last[i]; best = i;
      }
      if (best >= 0) { x = x * 0.4 + B.x[best] * 0.6; z = z * 0.4 + B.z[best] * 0.6; }
    }
    out[0] = x; out[1] = z;
  }

  evaluate(s, time) {
    const g = this.fo.game, T = g.map.terrain, floors = g.floors, ai = g.ai;
    this.area(s, P4);
    const ax = P4[0], az = P4[1], ay = T.height(ax, az);
    const fol = ai && ai.foliage;
    // A squad designated marksman works closer in and stays with his squad (a post within 150 m of it); the
    // independent sniper ranges out to 800 m from what he watches.
    const dm = s.role === Role.MARKSMAN, sf = s.role === Role.SF, q0 = s.squad, maxD = dm ? 420 : sf ? 600 : 800, maxT = dm ? 260 : sf ? 400 : 600;
    let bestU = -1, bx = 0, bz = 0, bb = -1, by = 0, bk = 1;
    const consider = (x, z, y, b, conceal, lvl = 1) => {
      this.stats.evaluated++;
      const dist = hypot2(x - ax, z - az), travel = hypot2(x - s.pos.x, z - s.pos.z);
      if (dist < 60 || dist > maxD || travel > maxT) return;
      if (dm && (x - q0.cx) ** 2 + (z - q0.cz) ** 2 > 150 * 150) return;
      if (sf && (x - q0.cx) ** 2 + (z - q0.cz) ** 2 > 350 * 350) return; // close enough to cover his team's withdrawal
      const exposure = Math.min(1, (ai && ai.board ? ai.board.strengthNear(s.team, x, z, 120, time, 30) : 0) / 6);
      const u = overwatchScore(y - ay, dist, conceal, exposure, travel);
      if (u > bestU) { bestU = u; bx = x; bz = z; bb = b; by = y; bk = lvl; }
    };
    // Where he is now (staying costs nothing).
    consider(s.pos.x, s.pos.z, s.pos.y, -1, fol ? fol.at(s.pos.x, s.pos.z) : 0);
    // Upper-floor windows and roof parapets near the area.
    if (floors) {
      for (let bi = 0; bi < floors.levels.length; bi++) {
        const S = floors.stack[bi];
        if (!S || !S[0].usable) continue;
        const b = floors.buildings[bi];
        const d2 = (b.x - ax) ** 2 + (b.z - az) ** 2;
        if (d2 < 60 * 60 || d2 > (dm ? 420 * 420 : 650 * 650)) continue;
        // Every storey and the roof: the higher the post, the better the view (overwatchScore weighs the height).
        for (const L of S) {
          if (!L.usable || !L.posts.length || !floors.ok(bi, s.ai, L.k)) continue;
          // The post facing the area best.
          let pk = -1, bd = -2;
          for (let k = 0; k < L.posts.length; k++) {
            floors.postWorld(bi, k, P4, L.k);
            const dx = ax - P4[0], dz = az - P4[1], d = hypot2(dx, dz) || 1;
            const dot = (dx * P4[2] + dz * P4[3]) / d;
            if (dot > bd) { bd = dot; pk = k; }
          }
          if (pk < 0 || bd < 0.3) continue;
          floors.postWorld(bi, pk, P4, L.k);
          consider(P4[0], P4[1], floors.levelY(bi, L.k) + 1.5, bi, 0.75, L.k);
        }
      }
    }
    // Checkpoint watchtowers of his side (climbed by the ladder; the deck stands ~5.6 m above the ground).
    const CL = this.fo.cps ? this.fo.cps.list : null;
    if (CL) for (const cp of CL) {
      if (cp.dead || cp.team !== s.team || !cp.posts.length) continue;
      for (const p of cp.posts) if (p.platform && !this._towerTaken(p, s)) consider(p.x, p.z, p.y + 1.5, -2, 0.45);
    }
    // Ridge samples: a ring around the area at 180–450 m, the highest ground wins on its own merits.
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + (s.id % 7) * 0.2, r = dm ? 110 + ((k * 37 + s.id * 13) % 200) : 180 + ((k * 37 + s.id * 13) % 270);
      const x = ax + Math.cos(a) * r, z = az + Math.sin(a) * r;
      if (!T.inBounds(x, z, 20) || g.nav.blocked(x, z)) continue;
      const y = T.height(x, z);
      if (y < 0.5) continue;
      consider(x, z, y + 1.2, -1, fol ? fol.at(x, z) : 0);
    }
    if (bestU <= 0) return;
    const D = this.fo.duty, o = s.id;
    if (sf) this.stats.sfPosts = (this.stats.sfPosts || 0) + 1;
    const moving = hypot2(bx - s.pos.x, bz - s.pos.z) > 6;
    if (moving) { this.stats.moves++; if (bb >= 0) this.stats.roofs++; else if (bb === -2) this.stats.towers = (this.stats.towers || 0) + 1; else this.stats.ridges++; }
    this.stats.posts++;
    // Q1 a squad area to watch · Q2 his squad is not in a close fight he should join · Q3 the post's value ·
    // Q4 height or distance actually gained · Q5 ammunition for the rifle.
    const q = s.squad, close = q && q.cTarget ? this.fo._closeContact(q, s, 60) : false;
    D.offer(o, 0, bx, bz, 0.4 + 0.35 * bestU, time + 30, 1, close ? 0.2 : 1, Math.min(1, 0.35 + bestU), by - ay > 4 || moving ? 1 : 0.6, s.rifle.ammo + s.rifle.reserve > 0 ? 1 : 0);
    D.b[o] = bb; D.k[o] = bb >= 0 ? bk : 1; D.stance[o] = bb >= 0 || bb === -2 ? 1 : 2; D.fire[o] = 1; D.r[o] = bb >= 0 || bb === -2 ? 1.0 : 3;
    D.look[o] = Math.atan2(ax - bx, az - bz);
  }
}
