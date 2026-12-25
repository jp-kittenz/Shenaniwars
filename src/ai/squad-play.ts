/**
 * Squad plays: three drills a squad commits to as a whole for 10 to 20 seconds.
 *
 *   Bounding overwatch  one element lies still and fires while the other runs past it, then they change over;
 *   Center peel         the same going backwards: one element faces the enemy and fires while the other falls back past it;
 *   Marching fire       the whole squad walks on its objective in line, firing as it goes.
 *
 * Each soldier used to weigh cover, fire, advance and regroup for himself several times a second, so a squad "bounding"
 * was a handful of men each doing something else. While a play runs, a man in it carries out his part (see
 * PerceptionAndUtilityEngine.playPart) instead of weighing again. The squad breaks it off cleanly when it stops making sense:
 * too few men left, casualties, pinned, contact lost, the enemy on top of it, or new orders. A play is only ever begun with
 * men who are together, on their feet and in contact, so nobody is left acting one out alone.
 */
import { settle } from '../core/shape.ts';
import { Action, Order, Posture, SoldierClass } from './types.ts';
import type { AgentStateBuffers } from './agent-state.ts';
import type { SquadBlackboard } from './squad-convoy.ts';

export const Play = { NONE: 0, BOUND: 1, PEEL: 2, MARCH: 3 } as const;
export const PLAY_NAMES = ['none', 'bounding overwatch', 'center peel', 'marching fire'];

export const PLAY = {
  /** Longest run of each play (s), by Play. */
  max: [0, 20, 20, 14],
  /** Fewest men to begin with, and to go on with. */
  start: [0, 4, 3, 3], keep: [0, 3, 3, 3],
  /** Men further than this from the body of the squad are not in it. */
  together: 45,
  /** An element's turn (s): at least, at most. */
  turnMin: 2.5, turnMax: 6,
  /** Pause after a play that was broken off, before the next one (s). */
  cool: 6,
  /** No attack is played out with enemy armour nearer than this (m). */
  armour: 100,
  /** A withdrawal under fire this heavy (mean over the men in it, 0..1) for this long (s) is no withdrawal any more: into cover, for this long (s). */
  pinned: 0.75, pinnedFor: 2, cover: 8,
  /** How much the way to its own side's ground counts in a withdrawal, against the way from the enemy (1). */
  home: 0.8,
} as const;

/** Per soldier: his element in the squad's play (0 or 1; -1 not in it), his lane across the axis (m), his turn's spot and whether he is there. */
export class PlayParts {
  readonly el: Int8Array; readonly lane: Float32Array; readonly x: Float32Array; readonly z: Float32Array; readonly turn: Int16Array; readonly there: Uint8Array;
  /** When his line of fire to the squad's contact was last checked, and the answer. */
  readonly lineT: Float32Array; readonly line: Uint8Array;
  constructor(n: number) {
    this.el = new Int8Array(n).fill(-1); this.lane = new Float32Array(n); this.x = new Float32Array(n); this.z = new Float32Array(n);
    this.turn = new Int16Array(n).fill(-1); this.there = new Uint8Array(n);
    this.lineT = new Float32Array(n).fill(-1e9); this.line = new Uint8Array(n);
  }
}

export class SquadPlays {
  private readonly game: any;
  private readonly st: AgentStateBuffers;
  readonly parts: PlayParts;
  readonly stats = { begun: [0, 0, 0, 0], ended: {} as Record<string, number>, swaps: 0 };
  private readonly fit = new Int32Array(32);
  private fitN = 0; private fx = 0; private fz = 0;
  private ex = 0; private ez = 0; private ed = 1e9; private eAge = 1e9; private mx = 0; private mz = 0;
  /** How many of them it knows of. */
  private en = 0;
  /** The nearest armour it knows of. */
  private ad = 1e9;

  constructor(game: any, st: AgentStateBuffers) { this.game = game; this.st = st; this.parts = new PlayParts(st.n);
    settle(this, ['ex', 'ez', 'mx', 'mz', 'ed', 'eAge', 'ad']);
  }

  /** Called with each squad tick (4 Hz), after its posture is settled. */
  tick(q: SquadBlackboard, time: number): void {
    if (q.play === Play.NONE && (time < q.playCool || q.alive < PLAY.start[Play.PEEL])) return;
    this.muster(q);
    this.nearest(q, time);
    if (q.play !== Play.NONE) {
      this.drop(q);
      const why = this.over(q, time);
      if (!why) { this.changeOver(q, time); return; }
      this.end(q, time, why);
      // (broken off under pressure: straight into the withdrawal if the men want out, else back to each for himself)
      if (time < q.playCool && !this.wantsOut(q, time)) return;
    }
    const p = this.choose(q, time);
    if (p !== Play.NONE) this.begin(q, p, time);
  }

  /** Drops the play at once (the squad is reset, or mounts up). */
  end(q: SquadBlackboard, time: number, why: string): void {
    if (q.play === Play.NONE) return;
    this.stats.ended[why] = (this.stats.ended[why] || 0) + 1;
    for (let i = 0; i < q.count; i++) { const o = q.members[i]; this.parts.el[o] = -1; this.parts.turn[o] = -1; }
    // (a withdrawal that came to a stop, or that is down to a man or two: each into the nearest cover at once, behind smoke)
    if (q.play === Play.PEEL) { q.playPeelT = time; if (why === 'pinned' || why === 'too few men') q.coverUntil = time + PLAY.cover; }
    q.playWhy = why; q.play = Play.NONE;
    q.playCool = why === 'done' || why === 'on the objective' ? time : time + PLAY.cool;
  }

  /** The men who are together, on their feet and able: the largest group within reach of one man, and its middle. */
  private muster(q: SquadBlackboard): void {
    const S = this.game.soldiers, R2 = PLAY.together * PLAY.together, m = q.members;
    const T = this.game.map.terrain, able = (s: any) => s.alive && !s.vehicle && !s.downed && !s.pow && !s.isPlayer && s.ai && s.pos.y - T.height(s.pos.x, s.pos.z) < 2.2;
    let best = -1, bn = 0;
    for (let i = 0; i < q.count; i++) {
      const a = S[m[i]]; if (!able(a)) continue;
      let n = 0; for (let j = 0; j < q.count; j++) { const b = S[m[j]]; if (able(b) && (a.pos.x - b.pos.x) ** 2 + (a.pos.z - b.pos.z) ** 2 < R2) n++; }
      if (n > bn) { bn = n; best = i; }
    }
    this.fitN = 0; this.fx = 0; this.fz = 0;
    if (best < 0) return;
    const c = S[m[best]];
    for (let j = 0; j < q.count && this.fitN < 32; j++) {
      const b = S[m[j]]; if (!able(b) || (c.pos.x - b.pos.x) ** 2 + (c.pos.z - b.pos.z) ** 2 >= R2) continue;
      this.fit[this.fitN++] = m[j]; this.fx += b.pos.x; this.fz += b.pos.z;
    }
    this.fx /= this.fitN; this.fz /= this.fitN;
  }

  /**
   * The nearest enemy the squad knows of (seen in the last 8 s), and the middle of all of them, the near ones counting most.
   * Only what rifles can keep down: men on foot and soft vehicles. Nobody covers anybody by firing at a tank; from armour
   * each man gets himself out of sight, as before.
   */
  private nearest(q: SquadBlackboard, time: number): void {
    this.ed = 1e9; this.eAge = 1e9; this.en = 0; this.ad = 1e9; let sx = 0, sz = 0, sw = 0;
    const S = this.game.soldiers, V = this.game.vehicles.list;
    for (let i = 0; i < q.cTarget.length; i++) {
      const t = q.cTarget[i]; if (t < 0) continue;
      const age = time - q.cT[i]; if (age > 8) continue;
      if (t < S.length ? !S[t].alive : !V[t - S.length].alive) continue;     // (nobody falls back from a dead man)
      const v = t < S.length ? S[t].vehicle : V[t - S.length];
      if (v && v.isAircraft) continue;
      if (v && v.def.armor !== 'soft') { if (v.alive && age < 5) this.ad = Math.min(this.ad, Math.hypot(q.cX[i] - this.fx, q.cZ[i] - this.fz)); continue; }
      const d = Math.hypot(q.cX[i] - this.fx, q.cZ[i] - this.fz), w = 1 / (20 + d);
      sx += q.cX[i] * w; sz += q.cZ[i] * w; sw += w;
      this.en++;
      if (age < this.eAge) this.eAge = age;
      if (d < this.ed) { this.ed = d; this.ex = q.cX[i]; this.ez = q.cZ[i]; }
    }
    if (sw > 0) { this.mx = sx / sw; this.mz = sz / sw; }
  }

  /** Why the running play is over, or ''. */
  private over(q: SquadBlackboard, time: number): string {
    const p = q.play, ran = time - q.playT0, lost = q.playMen - this.standing(q);
    if (q.vehicle >= 0 && q.dismounted < q.alive) return 'mounted up';
    if (this.standing(q) < PLAY.keep[p]) return 'too few men';
    if (q.posture === Posture.HOLD) return 'danger zone';
    if (p !== Play.PEEL) {
      if (lost >= Math.max(2, Math.ceil(q.playMen * 0.4))) return 'casualties';
      if (q.suppressionAvg > 0.8) return 'pinned';
      if (q.order === Order.HOLD || q.order === Order.DEFEND || q.order === Order.SUPPORT) return 'ordered to hold';
      if (this.ed > 1e8) return 'contact lost';
      if (this.ad < PLAY.armour) return 'armour close';
      if (this.ed < 16) return 'enemy on top of us';
      if (q.objective && q.objective.owner !== q.team && (q.objective.x - this.fx) ** 2 + (q.objective.z - this.fz) ** 2 < 11 * 11) return 'on the objective';
    } else if (this.pinnedDown(q, time)) return 'pinned';
    else if (ran > 14 && this.eAge > 6) return 'done';       // (two turns each at least: ten steps back is no withdrawal)
    return ran > PLAY.max[p] ? 'done' : '';
  }

  /** Whoever fell, mounted up or got lost is out of it for good (a man who comes back at the base is not part of it). */
  private drop(q: SquadBlackboard): void {
    const S = this.game.soldiers;
    for (let i = 0; i < q.count; i++) {
      const s = S[q.members[i]]; if (this.parts.el[s.id] < 0) continue;
      if (!s.alive || s.vehicle || s.downed || s.pow || (s.pos.x - q.playCX) ** 2 + (s.pos.z - q.playCZ) ** 2 > 90 * 90) this.parts.el[s.id] = -1;
    }
  }

  /** Men still in the play. */
  private standing(q: SquadBlackboard): number {
    let n = 0; for (let i = 0; i < q.count; i++) if (this.parts.el[q.members[i]] >= 0) n++;
    return n;
  }

  /** The men of the play have been under very heavy fire for a while: they are lying in the open, not falling back. */
  private pinnedDown(q: SquadBlackboard, time: number): boolean {
    let n = 0, sum = 0;
    for (let i = 0; i < q.count; i++) { const o = q.members[i]; if (this.parts.el[o] >= 0) { n++; sum += this.st.suppression[o]; } }
    if (!n || sum / n < PLAY.pinned) { q.playPinT = time; return false; }
    return time - Math.max(q.playPinT, q.playT0) > PLAY.pinnedFor;
  }

  /** At least three men, or two and nearly half of those there, are breaking off by themselves. */
  private wantsOut(q: SquadBlackboard, time: number): boolean {
    let n = 0; for (let i = 0; i < this.fitN; i++) if (this.st.action[this.fit[i]] === Action.RETREAT || this.st.wantOut[this.fit[i]] > time) n++;
    void q; return n >= 3 || (n >= 2 && n >= this.fitN * 0.45);
  }

  /** Somebody can fire on the enemy while the others go: without that it is no withdrawal by turns, they simply run. */
  private canCover(time: number): boolean {
    for (let i = 0; i < this.fitN; i++) { const a = this.game.soldiers[this.fit[i]].ai; if (a.target && (a.targetVisible || time - a.lastSeenTime < 3)) return true; }
    return false;
  }

  private choose(q: SquadBlackboard, time: number): number {
    const n = this.fitN;
    if (n < PLAY.start[Play.PEEL] || this.ed > 220 || (q.vehicle >= 0 && q.dismounted < q.alive) || q.posture === Posture.HOLD || time - q.dropT < 8) return Play.NONE;
    // (from further off than 150 m they simply go; and one withdrawal is not followed straight away by another)
    if (this.eAge < 4 && this.ed < 150 && time > q.playPeelT + 25 && this.wantsOut(q, time) && this.canCover(time)) return Play.PEEL;
    if (time < q.playCool || q.order === Order.HOLD || q.order === Order.DEFEND || q.order === Order.SUPPORT) return Play.NONE;
    if (this.ad < PLAY.armour + 20 || this.ed < 20 || this.eAge > 5 || q.suppressionAvg > 0.6 || q.ammoAvg < 0.15) return Play.NONE;
    // Marching fire: the enemy is close and stands between them and the flag, not off to a side, and the squad is not under much fire;
    // most of them are going for it already, or they have the numbers (more men than the enemies they know of).
    const f = q.objective;
    if (f && f.owner !== q.team && this.ed < 130 && q.suppressionAvg < 0.45) {
      let rush = 0; for (let i = 0; i < n; i++) if (this.st.rushing[this.fit[i]]) rush++;
      const dx = f.x - this.fx, dz = f.z - this.fz, d = Math.hypot(dx, dz) || 1, dot = (dx * (this.ex - this.fx) + dz * (this.ez - this.fz)) / (d * (this.ed || 1));
      if (d > 18 && dot > 0.6 && (rush >= Math.max(2, n * 0.5) || (this.ed < 100 && q.suppressionAvg < 0.35 && n > this.en))) return Play.MARCH;
    }
    return n >= PLAY.start[Play.BOUND] && q.posture === Posture.BOUND && this.ed > 28 ? Play.BOUND : Play.NONE;
  }

  private begin(q: SquadBlackboard, p: number, time: number): void {
    q.play = p; q.playT0 = time; q.playMen = this.fitN; q.playTurn = 0; q.playTurnT = time; q.playWhy = '';
    this.stats.begun[p]++;
    this.aim(q);
    // Two elements side by side, left and right of the axis, each man in a lane of his own: whoever moves does not run
    // through the others' line of fire. The half with more eyes on the enemy (and the machine gun) covers first.
    const P = this.parts, S = this.game.soldiers, L = this.fit, n = this.fitN, across = (o: number) => (S[o].pos.x - this.fx) * q.playAZ - (S[o].pos.z - this.fz) * q.playAX;
    for (let i = 0; i < q.count; i++) P.el[q.members[i]] = -1;
    for (let i = 1; i < n; i++) { const o = L[i], e = across(o); let j = i - 1; while (j >= 0 && across(L[j]) > e) { L[j + 1] = L[j]; j--; } L[j + 1] = o; }
    const half = n >> 1, eyes = [0, 0];
    for (let i = 0; i < n; i++) { const a = S[L[i]].ai; eyes[i < half ? 0 : 1] += (a.target && a.targetVisible ? 2 : a.target && time - a.lastSeenTime < 5 ? 1 : 0) + (S[L[i]].cls === SoldierClass.SUPPORT ? 1 : 0); }
    const first = eyes[0] / half > eyes[1] / (n - half) ? 0 : 1;           // (covers first: element 1)
    for (let i = 0; i < n; i++) {
      const o = L[i], w = (i - (n - 1) / 2) * 4.5, x = across(o);
      P.el[o] = (i < half ? 0 : 1) === first ? 1 : 0; P.turn[o] = -1; P.there[o] = 0;
      P.lane[o] = Math.max(w - 6, Math.min(w + 6, x));                     // (near where he is, spread out where they are bunched)
      this.st.commitUntil[o] = time + 1;
    }
  }

  /** Which way the enemy is. */
  private aim(q: SquadBlackboard): void {
    if (this.ed > 1e8) return;
    let dx = this.ex - this.fx, dz = this.ez - this.fz;
    if (q.play === Play.PEEL) { this.backward(q); this.mark(q); return; }
    if (q.play === Play.MARCH && q.objective) {               // (onto the flag, or through the enemy when he is well short of it)
      const x = q.objective.x - this.fx, z = q.objective.z - this.fz; if (Math.hypot(x, z) < this.ed + 25) { dx = x; dz = z; }
    }
    const d = Math.hypot(dx, dz) || 1;
    q.playAX = dx / d; q.playAZ = dz / d; this.mark(q);
  }

  /**
   * Which way to fall back: away from the enemies it knows of, turned toward the ground its own side holds (on the island there
   * is an enemy on more than one side as a rule, and straight away from one was often straight at the next), but never so far
   * round that it no longer leads away from the nearest one. The play's axis is the opposite way, as for the other plays.
   */
  private backward(q: SquadBlackboard): void {
    let dx = this.fx - this.mx, dz = this.fz - this.mz; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    const F = this.game.ai && this.game.ai.frontline;
    if (F) {
      const at = (x: number, z: number) => F.field[F.index(x, z)] * (q.team === 1 ? 1 : -1), c = F.cell;
      const gx = at(this.fx + c, this.fz) - at(this.fx - c, this.fz), gz = at(this.fx, this.fz + c) - at(this.fx, this.fz - c), g = Math.hypot(gx, gz);
      if (g > 0.05) { dx += (gx / g) * PLAY.home; dz += (gz / g) * PLAY.home; }
    }
    const nx = (this.fx - this.ex) / (this.ed || 1), nz = (this.fz - this.ez) / (this.ed || 1), L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    const k = dx * nx + dz * nz;
    if (k < 0.5) { dx += nx * (0.7 - k); dz += nz * (0.7 - k); const m = Math.hypot(dx, dz) || 1; dx /= m; dz /= m; }
    q.playAX = -dx; q.playAZ = -dz;
  }

  /** Where the squad and the enemy are now. */
  private mark(q: SquadBlackboard): void {
    if (this.fitN) { q.playCX = this.fx; q.playCZ = this.fz; }
    if (this.ed < 1e8) { q.playEX = this.ex; q.playEZ = this.ez; }
  }

  /** The moving element is up (or has had its time): the other one goes. */
  private changeOver(q: SquadBlackboard, time: number): void {
    this.mark(q);
    if (q.play === Play.MARCH) return;
    const ran = time - q.playTurnT;
    if (ran < PLAY.turnMin) return;
    let movers = 0, up = 0;
    for (let i = 0; i < q.count; i++) { const o = q.members[i]; if (this.parts.el[o] !== (q.playTurn & 1)) continue; const s = this.game.soldiers[o]; if (!s.alive || s.downed) continue; movers++; if (this.parts.there[o] && this.parts.turn[o] === q.playTurn) up++; }
    if (movers > 0 && up < movers && ran < PLAY.turnMax) return;
    q.playTurn++; q.playTurnT = time; this.stats.swaps++;
    this.aim(q);
  }
}
