/**
 * Milestone 5: the 25 emergent war tactics.
 *
 * Nothing here scripts a tactic. Squads, vehicles, batteries and commanders already choose their actions through the
 * Q1–Q6 gate (deliberation.ts), the battalions and the three operation structures; this module
 *   1. recognises, once a second, which of the 25 tactics the resulting behaviour amounts to (per side), and
 *   2. supplies the few pieces of glue that let the rest emerge: each side's grand strategy is chosen through a
 *      Q1–Q6 utility every 60 s and steers the commander (DOCTRINE below); creeping barrages walk a
 *      fire mission ahead of an assaulting squad; SOSRA breaches suppress, obscure and reduce a known minefield in the
 *      way of an assault (the barrage clears the lane by sympathetic detonation).
 * Bounding overwatch, center peel and marching fire are drills the whole squad commits to (squad-play.ts); reconnaissance
 * by fire lives in the soldier's own utility (perception-utility.ts).
 */
import { Deliberation, Domain } from './deliberation.ts';
import { Play } from './squad-play.ts';
import { Order } from './types.ts';

export const Tactic = {
  // 9 squad / vehicle micro-tactics
  BOUNDING_OVERWATCH: 0, MARCHING_FIRE: 1, CENTER_PEEL: 2, RECON_BY_FIRE: 3, TANK_DESANT: 4, SHOOT_AND_SCOOT: 5,
  TRENCH_RAID: 6, SOSRA_BREACH: 7, CREEPING_BARRAGE: 8,
  // 9 battalion operational geometries
  SINGLE_ENVELOPMENT: 9, PINCER: 10, OBLIQUE_ORDER: 11, INVERTED_WEDGE: 12, DEFEAT_IN_DETAIL: 13, SWARMING: 14,
  SKIRMISHING: 15, DEFENSE_IN_DEPTH: 16, AIR_INTERDICTION: 17,
  // 7 theatre grand strategies
  MANEUVER: 18, ATTRITION: 19, FABIAN: 20, BSIA: 21, INKSPOT: 22, COUNTERMEASURE: 23, GUERRILLA: 24,
} as const;
export const TACTIC_COUNT = 25;
export const TACTIC_NAMES = ['Bounding Overwatch', 'Marching Fire', 'Center Peel', 'Recon by Fire', 'Tank Desant', 'Shoot and Scoot',
  'Modern Trench Raiding', 'SOSRA Breaching', 'Creeping Barrage',
  'Single Envelopment', 'Pincer Movement', 'Oblique Order', 'Inverted Wedge', 'Defeat in Detail', 'Swarming', 'Skirmishing',
  'Defense in Depth', 'Air Interdiction',
  'Maneuver Warfare', 'Attrition Warfare', 'Fabian Strategy', 'BSIA', 'Inkspot Strategy', 'Countermeasure Warfare', 'Guerrilla Warfare'];
export const TACTIC_TIER = (k: number): number => (k < 9 ? 0 : k < 18 ? 1 : 2);

/** Commander operation types (commander.ts OpType). */
const OT = { SECURE: 0, ASSAULT: 1, PRESSURE: 2, AIR_ASSAULT: 3, SIEGE: 4, STRIKE: 5, HUNT: 6, DEFEND: 7 } as const;
/**
 * What each grand strategy means for the theater commander (commander.ts doctrine()).
 *  - lean: worth of an operation by type (×, index by OpType): it moves the utility, its benefit answer and the choice;
 *  - bar: how much more (or less) an attack on the ground must be worth before it is launched;
 *  - mass: force wanted against a defence of a given strength (×); squads: how many squads an attack brings;
 *  - pincer: the second squad comes in from the far side instead of the flank;
 *  - wing: extra worth of the flags on the side the effort is on, taken off those on the refused side (oblique order);
 *  - deep: how little distance from our own lines counts against an objective (1 as usual, below 1 deeper);
 *  - hold / posts: enemies closing on a flag of ours before its defence becomes an operation, and squads given to it;
 *  - air: air assaults under way at the same time (islands not counted).
 */
export interface Doctrine { lean: readonly number[]; bar: number; mass: number; squads: number; pincer: boolean; wing: number; deep: number; hold: number; posts: number; air: number }
export const DOCTRINE: readonly Doctrine[] = [
  //                          SECURE ASLT PRESS AIR  SIEGE STRIK HUNT DEF
  /* MANEUVER       */{ lean: [1.2, 1.15, 0.7, 1.25, 0.9, 1.0, 0.9, 0.8], bar: -0.15, mass: 0.9, squads: 3, pincer: true, wing: 0.35, deep: 0.8, hold: 5, posts: 2, air: 3 },
  /* ATTRITION      */{ lean: [0.9, 1.1, 1.35, 0.75, 1.25, 1.15, 1.1, 1.0], bar: 0, mass: 1.35, squads: 4, pincer: false, wing: 0, deep: 1, hold: 4, posts: 3, air: 1 },
  /* FABIAN         */{ lean: [0.85, 0.65, 1.15, 0.7, 0.7, 1.25, 1.2, 1.5], bar: 0.3, mass: 1.15, squads: 2, pincer: false, wing: 0, deep: 1.25, hold: 2, posts: 4, air: 1 },
  /* BSIA           */{ lean: [1.25, 0.9, 0.8, 1.1, 0.9, 1.05, 0.9, 0.9], bar: -0.1, mass: 0.85, squads: 2, pincer: true, wing: 0.2, deep: 0.65, hold: 5, posts: 2, air: 2 },
  /* INKSPOT        */{ lean: [1.2, 1.0, 0.9, 0.6, 0.9, 0.9, 0.9, 1.3], bar: 0, mass: 1.15, squads: 3, pincer: false, wing: 0, deep: 1.8, hold: 2.5, posts: 3, air: 1 },
  /* COUNTERMEASURE */{ lean: [0.95, 0.9, 1.1, 0.7, 0.9, 1.5, 1.35, 1.1], bar: 0.1, mass: 1.0, squads: 2, pincer: false, wing: 0, deep: 1, hold: 4, posts: 3, air: 1 },
  /* GUERRILLA      */{ lean: [1.0, 0.6, 1.2, 1.15, 0.6, 1.4, 1.4, 0.8], bar: 0.1, mass: 0.7, squads: 2, pincer: true, wing: 0, deep: 0.6, hold: 6, posts: 2, air: 3 },
];

const IDS = new Int32Array(64), C2 = new Float32Array(2);
const ANS = new Float32Array(5);

export class WarTactics {
  game: any;
  /** Detected this second (per side × tactic), seconds active, rising edges. */
  readonly active = new Uint8Array(2 * TACTIC_COUNT);
  readonly seconds = new Float32Array(2 * TACTIC_COUNT);
  readonly episodes = new Uint32Array(2 * TACTIC_COUNT);
  /** Selected grand strategy per side (index 0..6 = Tactic.MANEUVER.. − 18). */
  readonly strategy = new Int8Array([1, 1]);
  readonly strategyUtil = new Float32Array(2 * 7);
  private acc = 0;
  private stratAt = new Float32Array([-1e9, -1e9]);
  private readonly barrageAt = new Float32Array(64).fill(-1e9);
  private readonly sosraAt = new Float32Array(64).fill(-1e9);
  private readonly delib = new Deliberation(Domain.COMMANDER);
  readonly stats = { ticks: 0, strategySwitches: 0, barrages: 0, sosra: 0, opBiased: 0 };

  constructor(game: any) { this.game = game; }

  /** The side's grand strategy as orders for its commander. */
  doctrine(team: number): Doctrine { return DOCTRINE[this.strategy[team]] || DOCTRINE[1]; }

  /** Commander hook: leans an operation's utility toward the side's grand strategy (DOCTRINE lean). */
  opBias(team: number, type: number, u: number): number {
    const k = this.strategy[team];
    if (k < 0 || type < 0 || type > 7) return u;
    this.stats.opBiased++;
    const m = DOCTRINE[k].lean[type];
    return u >= 0 ? u * m : u / m;
  }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 1) return;
    const step = this.acc; this.acc = 0;
    this.stats.ticks++;
    const g = this.game, time = g.time;
    for (let i = 0; i < this.active.length; i++) this.active[i] = 0;
    this.squadTactics();
    this.vehicleTactics();
    for (let team = 0; team < 2; team++) {
      this.geometry(team, time);
      if (time - this.stratAt[team] > 60) { this.stratAt[team] = time; this.chooseStrategy(team, time); }
      this.active[team * TACTIC_COUNT + 18 + this.strategy[team]] = 1;
    }
    for (let i = 0; i < this.active.length; i++) if (this.active[i]) { if (this.seconds[i] === 0 || !this._was[i]) this.episodes[i]++; this.seconds[i] += step; }
    this._was.set(this.active);
  }
  private readonly _was = new Uint8Array(2 * TACTIC_COUNT);
  private readonly byFlag = new Int8Array(64);
  private readonly yaws = new Float32Array(32);
  /** Squad positions every 5 s over the last 45 s (id × 9 samples × x, z; NaN: not on foot), and scratch per attacking squad. */
  private readonly track = new Float32Array(256 * 9 * 2).fill(NaN);
  private readonly going = new Uint8Array(32);
  /** Each commander's leaning toward each strategy (× 0.88–1.12, drawn per match); when he took the present one up and with how many flags; the one he has given up on for now, and until when. */
  private readonly temper = Float32Array.from({ length: 14 }, () => 0.88 + 0.24 * Math.random());
  private readonly since = [0, 0]; private readonly ownAt = [0, 0]; private readonly stale = [-1, -1]; private readonly staleTo = [-1, -1];
  private readonly lat = new Float32Array(64); private readonly fwd = new Float32Array(64); private readonly men = new Float32Array(64);

  private mark(team: number, k: number): void { if (team === 0 || team === 1) this.active[team * TACTIC_COUNT + k] = 1; }

  // ---------------------------------------------------------------- squads and vehicles

  private squadTactics(): void {
    const g = this.game, ai = g.ai, st = ai.st, squads = ai.squads.squads, time = g.time, FO = g.fieldOps;
    for (const q of squads) {
      if (!q.alive || q.kind !== 0) continue;
      const parts = ai.squads.plays.parts;
      let rush = 0, recon = 0, alive = 0;
      for (let i = 0; i < q.count; i++) {
        const s = g.soldiers[q.members[i]];
        if (!s.alive || s.vehicle) continue;
        alive++;
        if (st.rushing[s.id]) rush++;
        // (fire at the squad's known contact as part of a play is no reconnaissance)
        if (s.ai && s.ai.reconUntil > time && !(q.play && parts.el[s.id] >= 0)) recon++;
      }
      if (alive === 0) continue;
      // These three are what the squad is doing, not a guess at it: the drill it is committed to (squad-play.ts).
      if (q.play === Play.BOUND) this.mark(q.team, Tactic.BOUNDING_OVERWATCH);
      if (q.play === Play.MARCH) this.mark(q.team, Tactic.MARCHING_FIRE);
      if (q.play === Play.PEEL) this.mark(q.team, Tactic.CENTER_PEEL);
      if (recon > 0) this.mark(q.team, Tactic.RECON_BY_FIRE);
      // Trench raid: an attacking squad inside 35 m of an enemy trench line.
      if (FO && FO.sites && (q.order === Order.ATTACK || rush > 0)) {
        for (const t of FO.sites) if (t.kind === 0 && !t.dead && t.stage > 0 && t.team !== q.team && (t.x - q.cx) ** 2 + (t.z - q.cz) ** 2 < 35 * 35) { this.mark(q.team, Tactic.TRENCH_RAID); break; }
        const tr = g.trenches;
        if (tr && tr.enemyNear && tr.enemyNear(q.team, q.cx, q.cz, 35)) this.mark(q.team, Tactic.TRENCH_RAID);
      }
    }
  }

  private vehicleTactics(): void {
    const g = this.game, O = g.ai.orchestrator, list = g.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || !v.occupied) continue;
      // Tank desant: infantry riding on the deck.
      for (let k = 0; k < v.seats.length; k++) if (v.seats[k] && v.def.seats[k].role === 'rider') { this.mark(v.team, Tactic.TANK_DESANT); break; }
      const man = O.manifests[v.id];
      if (man && man.mode === 8 /* SCOOT */) this.mark(v.team, Tactic.SHOOT_AND_SCOOT);
      // Air interdiction: strike aircraft attacking ground targets away from the front line.
      if (v.isAircraft && man && man.mode === 10 /* ATTACK */ && v.def.role === 'jet' && this.behindFront(v.team, man)) this.mark(v.team, Tactic.AIR_INTERDICTION);
    }
  }

  /** The strike is on something behind the enemy's front (not on a flag being fought over): interdiction. */
  private behindFront(team: number, man: any): boolean {
    const g = this.game, F = g.ai.frontline;
    const t = man.objective;
    if (!F || !t) return true;
    const c = F.index(t.x, t.z);
    if (c < 0) return true;
    const field = F.field[c];
    return team === 1 ? field < -0.35 : field > 0.35;
  }

  // ---------------------------------------------------------------- battalion geometries

  private geometry(team: number, time: number): void {
    const g = this.game, C = g.ai.commanders[team], flags = g.capture.flags, squads = g.ai.squads.squads;
    if (!C) return;
    const byFlag = this.byFlag; byFlag.fill(0);
    let defend = 0, pressure = 0, attackLeft = 0, attackRight = 0;
    const base = flags.find((f: any) => f.base && f.owner === team);
    const enemyBase = flags.find((f: any) => f.base && f.owner === 1 - team);
    const ax = base && enemyBase ? enemyBase.x - base.x : 0, az = base && enemyBase ? enemyBase.z - base.z : 1, al = Math.hypot(ax, az) || 1;
    for (let n = 0, opList = C.ops; n < opList.length; n++) { const op = opList[n];
      if (!op.active || op.flag < 0) continue;
      if (op.type === OT.DEFEND) {
        defend++;
        // Defence in depth: one flag held by a forward post and a second line behind it, both manned.
        let fwd = 0, line = 0;
        for (let i = 0; i < op.nsq; i++) {
          const q = squads[op.squads[i]], k = op.task[i];
          if (!q || !q.alive || q.opId !== op.id || (q.cx - q.destX) ** 2 + (q.cz - q.destZ) ** 2 > 35 * 35) continue;
          if (k === 1) fwd++; else line++;
        }
        if (fwd > 0 && line > 0) this.mark(team, Tactic.DEFENSE_IN_DEPTH);
        continue;
      }
      if (op.type === OT.PRESSURE || op.type === OT.SIEGE) pressure++;
      byFlag[op.flag]++;
      const f = flags[op.flag];
      if (base) { const side = ((f.x - base.x) * az - (f.z - base.z) * ax) / al; if (side > 0) attackLeft++; else attackRight++; }
      // Creeping barrage / SOSRA from an executing assault.
      if (op.phase === 3 && (op.type === OT.ASSAULT || op.type === OT.SECURE)) { this.creeping(team, op, time); this.sosra(team, op, time); }
    }
    // Where every squad was 40 s ago (one sample every 5 s).
    const slot = Math.floor(time / 5) % 9, old = (slot + 1) % 9, T = this.track;
    for (let qI = 0, qs = squads; qI < qs.length; qI++) { const q = qs[qI]; if (q.team === team && q.id < 256) { const k = (q.id * 9 + slot) * 2; T[k] = q.dismounted >= 2 ? q.cx : NaN; T[k + 1] = q.cz; } }
    // What is really happening at each flag that is not ours: who closes on it (15 m in that time) or fights close to it,
    // from which sides, and who is stronger there. An operation on paper is no envelopment.
    for (let f = 0; f < flags.length; f++) {
      const fl = flags[f];
      if (byFlag[f] === 0 || fl.owner === team) continue;
      const yaws = this.yaws, going = this.going; let ny = 0, bins = 0, bearings = 0;
      for (let qI2 = 0, qList = squads; qI2 < qList.length; qI2++) { const q = qList[qI2];
        if (!q.alive || q.team !== team || q.kind !== 0 || q.dismounted < 2 || q.id >= 256) continue;
        const d = Math.hypot(q.cx - fl.x, q.cz - fl.z), k = (q.id * 9 + old) * 2;
        if (d > 260 || ny >= yaws.length || Number.isNaN(T[k])) continue;
        const x0 = T[k] - fl.x, z0 = T[k + 1] - fl.z, d0 = Math.hypot(x0, z0), closing = d0 - d >= 15 && d0 < 600;
        if (d0 < 25 || !(closing || (d < 150 && q.contactCentroid(time, 10, C2) > 0))) continue;
        going[ny] = closing ? 1 : 0; yaws[ny++] = Math.atan2(x0, z0);
        bins |= 1 << (((yaws[ny - 1] + Math.PI) / (Math.PI / 3)) | 0);
      }
      if (ny > 0) {
        let us = 0, them = 0;
        for (let mI = 0, ms = g.soldiers; mI < ms.length; mI++) { const m = ms[mI]; if (m.alive && !m.vehicle && (m.pos.x - fl.x) ** 2 + (m.pos.z - fl.z) ** 2 < 150 * 150) { if (m.team === team) us++; else them++; } }
        if (them >= 2 && us >= 2.5 * them) this.mark(team, Tactic.DEFEAT_IN_DETAIL);
      }
      let wide = 0, side = 0, moving = 0;
      for (let i = 0; i < ny; i++) {
        moving += going[i];
        for (let j = i + 1; j < ny; j++) {
          let d = Math.abs(yaws[i] - yaws[j]); if (d > Math.PI) d = 2 * Math.PI - d;
          d *= 57.3; side = Math.max(side, d); if (going[i] && going[j]) wide = Math.max(wide, d);
        }
      }
      for (let b = bins; b; b &= b - 1) bearings++;
      if (ny >= 4 && bearings >= 3) this.mark(team, Tactic.SWARMING);
      else if (wide >= 110) this.mark(team, Tactic.PINCER);
      else if (side >= 45 && side < 110 && moving > 0) this.mark(team, Tactic.SINGLE_ENVELOPMENT);
    }
    // Oblique order: most of the attackers are on one wing and well ahead, the few on the other are held back.
    let ln = 0, l0 = 1e9, l1 = -1e9;
    const lat = this.lat, fwd = this.fwd, men = this.men;
    for (let qI3 = 0, qAll = squads; qI3 < qAll.length; qI3++) { const q = qAll[qI3];
      if (!q.alive || q.team !== team || q.kind !== 0 || q.dismounted < 2 || q.id >= 256 || ln >= lat.length) continue;
      const k = (q.id * 9 + old) * 2; if (Number.isNaN(T[k])) continue;
      if (((q.cx - T[k]) * ax + (q.cz - T[k + 1]) * az) / al < 15 && q.contactCentroid(time, 10, C2) === 0) continue;
      lat[ln] = (q.cx * az - q.cz * ax) / al; fwd[ln] = (q.cx * ax + q.cz * az) / al; men[ln] = q.dismounted;
      l0 = Math.min(l0, lat[ln]); l1 = Math.max(l1, lat[ln]); ln++;
    }
    if (ln >= 3) {
      const m = (l0 + l1) / 2, w = [0, 0], a = [0, 0];
      for (let i = 0; i < ln; i++) { const k = lat[i] < m ? 0 : 1; w[k] += men[i]; a[k] += men[i] * fwd[i]; }
      const h = w[0] > w[1] ? 0 : 1, o = 1 - h;
      if (w[o] > 0 && w[h] >= 0.7 * (w[0] + w[1]) && a[h] / w[h] - a[o] / w[o] >= 40) this.mark(team, Tactic.OBLIQUE_ORDER);
    }
    if (pressure > 0) this.mark(team, Tactic.SKIRMISHING);
    // Inverted wedge: both wings attacking while the centre holds.
    if (attackLeft >= 1 && attackRight >= 1 && defend >= 1) this.mark(team, Tactic.INVERTED_WEDGE);
  }

  /** Creeping barrage: a fire mission walked 60 m ahead of the leading assault squad every 20 s. */
  private creeping(team: number, op: any, time: number): void {
    const g = this.game, ai = g.ai, slot = op.id & 63;
    if (time - this.barrageAt[slot] < 20) return;
    const fl = g.capture.flags[op.flag];
    let lead = null, ld = 1e9;
    for (let i = 0; i < op.nsq; i++) {
      const q = ai.squads.squads.find((s: any) => s.id === op.squads[i]);
      if (!q || !q.alive || q.opId !== op.id) continue;
      const d = Math.hypot(q.cx - fl.x, q.cz - fl.z);
      if (d < ld) { ld = d; lead = q; }
    }
    if (!lead || ld < 80 || ld > 400) return;
    const ux = (fl.x - lead.cx) / ld, uz = (fl.z - lead.cz) / ld, x = lead.cx + ux * 60, z = lead.cz + uz * 60;
    const fires = this.fireSupport(team);
    if (!fires) return;
    this.barrageAt[slot] = time;
    if (ai.radio.publish(2, team, -1, lead.id, x, g.map.terrain.height(x, z), z, -1, 2, time, 0, false)) { this.stats.barrages++; this.mark(team, Tactic.CREEPING_BARRAGE); }
  }

  /**
   * SOSRA: a known enemy minefield within 120 m of the assault axis — Suppress and Reduce it with a barrage (the
   * overpressure sets the mines off), Obscure with smoke between it and the flag, then the assault goes on.
   */
  private sosra(team: number, op: any, time: number): void {
    const g = this.game, FO = g.fieldOps, ai = g.ai, slot = op.id & 63;
    if (!FO || !FO.mineN || time - this.sosraAt[slot] < 45) return;
    const fl = g.capture.flags[op.flag];
    for (let i = 0; i < FO.mineN; i++) {
      const mt = FO.mteam[i];
      if (mt < 0 || mt === team || !(FO.mknown[i] & (1 << team))) continue;
      if ((FO.mx[i] - fl.x) ** 2 + (FO.mz[i] - fl.z) ** 2 > 220 * 220) continue;
      this.sosraAt[slot] = time;
      const y = g.map.terrain.height(FO.mx[i], FO.mz[i]);
      ai.radio.publish(2, team, -1, -1, FO.mx[i], y, FO.mz[i], -1, 3, time, 0, false);
      const sx = (FO.mx[i] + fl.x) / 2, sz = (FO.mz[i] + fl.z) / 2;
      ai.smoke.deploy(sx, g.map.terrain.height(sx, sz) + 2, sz, 14, 30, time, 0);
      this.stats.sosra++;
      this.mark(team, Tactic.SOSRA_BREACH);
      return;
    }
  }

  private fireSupport(team: number): boolean {
    const list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) { const v = list[i]; if (v.alive && v.occupied && v.team === team && v.def.role === 'artillery') return true; }
    return false;
  }

  // ---------------------------------------------------------------- grand strategy (Q1–Q6)

  /**
   * Each of the seven strategies is weighed through the same Q1–Q6 gate as everything else: why (the situation that
   * calls for it), necessary (no better-placed alternative), benefit, outcome (can it work with what the side has),
   * resources. The highest passing utility is the side's strategy for the next minute.
   */
  private chooseStrategy(team: number, time: number): void {
    const g = this.game, cap = g.capture, ai = g.ai;
    const alive = [0, 0];
    for (const s of g.soldiers) if (s.alive) alive[s.team]++;
    const strength = alive[team] / Math.max(1, alive[1 - team]);
    const tickets = cap.tickets[team] / Math.max(1, cap.tickets[1 - team]);
    const flags = cap.owned(team), enemyFlags = cap.owned(1 - team);
    let air = 0, arty = 0, sf = 0, radar = 0, enemyAir = 0, enemyArty = 0;
    for (const v of g.vehicles.list) {
      if (!v.alive || !v.occupied) continue;
      const mine = v.team === team;
      if (v.isAircraft) { if (mine) air++; else enemyAir++; }
      if (v.def.role === 'artillery') { if (mine) arty++; else enemyArty++; }
      if (mine && (v.def.type === 'radar' || v.def.role === 'aa')) radar++;
    }
    for (const q of ai.squads.squads) if (q.alive && q.team === team && q.sfName) sf++;
    const L = g.logistics;
    let stock = 0.5;
    if (L && L.locations) { let c = 0, m = 0; for (const loc of L.locations) { if (loc.hq >= 0 || L.owner(loc) !== team) continue; c += loc.current; m += loc.max; } stock = m > 0 ? c / m : 0.5; }
    const D = this.delib;
    D.begin(team, time, 0.6, 0);
    const U = this.strategyUtil, o = team * 7;
    const prop = (k: number, why: number, nec: number, ben: number, out: number, res: number, u: number) => {
      ANS[0] = why; ANS[1] = nec; ANS[2] = ben; ANS[3] = out; ANS[4] = res;
      U[o + k] = D.check(why, nec, ben, out, res) === 0 ? u * (0.5 + 0.5 * ben) : 0;
    };
    // (each is worth most in the situation it is meant for, and none by the mere number of things in the match: an island
    // full of aircraft made countermeasure the answer to everything, 54 minutes of 60)
    const lead = flags - enemyFlags, worse = Math.min(strength, tickets), outgunned = (enemyAir + enemyArty) / Math.max(1, air + arty);
    prop(0, strength > 0.95 ? 1 : 0.4, enemyFlags > 0 ? 1 : 0.3, Math.min(1, 0.4 + (air + arty) * 0.08), strength > 0.9 ? 1 : 0.2, 1, 0.65 + 0.35 * Math.min(1.5, strength));
    prop(1, arty + air > 2 ? 1 : 0.4, 1, Math.min(1, 0.3 + arty * 0.15), 1, arty > 0 ? 1 : 0.4, 0.7 + 0.05 * Math.min(5, arty));
    prop(2, worse < 0.9 ? 1 : 0.2, strength < 1.05 ? 1 : 0.3, 0.8, 1, 1, 1 + 0.8 * Math.max(0, 1 - worse));
    prop(3, stock < 0.4 ? 1 : 0.35, 1, 0.75, 1, 1, 0.7 + 0.7 * (1 - stock));
    prop(4, flags >= enemyFlags ? 1 : 0.5, 1, 0.7, flags > 0 ? 1 : 0, 1, 0.9 + 0.02 * flags + 0.06 * Math.max(0, lead));
    prop(5, enemyAir + enemyArty > 2 ? 1 : 0.3, radar > 0 ? 1 : 0.4, 0.75, radar > 0 ? 1 : 0.3, 1, 0.7 + 0.6 * Math.max(0, Math.min(1.2, outgunned - 0.7)));
    prop(6, strength < 0.8 ? 1 : 0.35, sf > 0 ? 1 : 0.3, 0.7, sf > 0 ? 1 : 0.2, sf > 0 ? 1 : 0.3, 0.8 + 0.1 * Math.min(5, sf));
    // Two commanders do not judge the same situation alike; and one who has got nowhere with a plan for four minutes
    // (no more flags than when he took it up) tries another.
    for (let k = 0; k < 7; k++) U[o + k] *= this.temper[o + k];
    const cur = this.strategy[team];
    if (time - this.since[team] > 240) { if (flags <= this.ownAt[team]) this.staleTo[team] = time + 240; else { this.since[team] = time; this.ownAt[team] = flags; } }
    if (time < this.staleTo[team]) U[o + (this.stale[team] < 0 ? (this.stale[team] = cur) : this.stale[team])] *= 0.75; else this.stale[team] = -1;
    let best = this.strategy[team], bu = U[o + best] * 1.08; // hysteresis: keep the current one unless clearly beaten
    for (let k = 0; k < 7; k++) if (U[o + k] > bu) { bu = U[o + k]; best = k; }
    if (best !== this.strategy[team]) { this.strategy[team] = best; this.stats.strategySwitches++; this.since[team] = time; this.ownAt[team] = flags; }
  }

  /** Summary for probes / UI: per side, the tactics seen and for how long. */
  summary(team: number): { name: string; seconds: number; episodes: number }[] {
    const out: { name: string; seconds: number; episodes: number }[] = [];
    for (let k = 0; k < TACTIC_COUNT; k++) { const i = team * TACTIC_COUNT + k; if (this.seconds[i] > 0) out.push({ name: TACTIC_NAMES[k], seconds: Math.round(this.seconds[i]), episodes: this.episodes[i] }); }
    return out;
  }
  distinct(team: number): number { let n = 0; for (let k = 0; k < TACTIC_COUNT; k++) if (this.seconds[team * TACTIC_COUNT + k] > 0) n++; return n; }

  reset(): void { this.active.fill(0); this.seconds.fill(0); this.episodes.fill(0); this.strategy.fill(1); this.stratAt.fill(-1e9); this._was.fill(0); }
}
void IDS;
