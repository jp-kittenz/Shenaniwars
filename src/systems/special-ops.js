import { settle } from '../core/shape.ts';
import { CONFIG } from '../core/config.js';
import { BASES, BASE } from '../world/layout.js';
import { Deliberation, Domain } from '../ai/deliberation.ts';
import { SfType, SF_TYPE_NAMES } from '../ai/operations.ts';
import { OpPhase, OpType } from '../ai/commander.ts';
import {
  SfStage, SF_STAGE_NAMES, SF_STAGE_COUNT, SF_MAIN_STAGES, SF_STATUS_OF, sfNextStage, XStatus, X_STATUS_NAMES, TIME_SLOT_NAMES, WEATHER_NAMES,
  MEDIUM_NAMES, STYLE_NAMES, BEHAVIOR_NAMES, SF_TRANSPORT_NAMES, SfTransport, FALLBACK_NAMES, Fallback, Sup, SF_PRIO_ROLES, SF_PRIO_VEH,
  codename, darkSlot, mediumOf, roleNames, sfBehavior, sfStyle, supportNames, timeSlotOf, weatherOf,
} from '../ai/op-records.ts';
import { ARCHETYPE_NAMES, MsgState, Order, RadioType } from '../ai/types.ts';
import { Profile } from '../ai/roles.ts';
import { ObsCat } from '../ai/intel.ts';
import { VMode } from '../ai/vehicle-orchestrator.ts';
import { FlightPlan, HOT_WAY } from '../ai/flight-plan.js';

/** A vehicle that has stood within PARK_R m for PARK_T s counts as parked: one on the move is gone when the team gets there. */
const PARK_R = 40, PARK_T = 40;
/** How far a target may move from where the way was planned to before it is planned anew (m). */
const SF_REPLAN = 120;
/** A target further than FAR_FROM m is worth FAR_COST less per km, and AA_COST less for each air defence known near it if it takes a flight: few come through. */
const FAR_FROM = 1000, FAR_COST = 0.07, AA_COST = 0.03;
/** From this near (m) a rocket does the job on a target without armour, with a clear line to it. */
const SF_STANDOFF = 260;
/**
 * Who stands round the target decides whether it is one for six men. Known enemies within SF_GUARD_R m, the target itself not
 * counted (a man 1, a vehicle 3, a held flag SF_FLAG): each costs it SF_GUARD worth, and from SF_GUARD_TOP on it is left alone
 * altogether. SF_ALONE: worth more with next to nobody there.
 */
const SF_GUARD = 0.012, SF_GUARD_R = 250, SF_GUARD_TOP = 7, SF_FLAG = 4, SF_ALONE = 0.08;
/** Worth more in the dark, and while the enemy near by has his hands full: an attack of ours going in 300 to 1500 m from it, or our guns firing. */
const SF_DARK = 0.04, SF_BUSY = 0.05;
/**
 * On the way in it does not fight. Under fire, a man lost, or seen with enemies within SF_MET m: smoke, and home. Within SF_COMMIT m
 * of the target it finishes the job instead (the way out is no safer than the last steps in).
 */
const SF_COMMIT = 80, SF_MET = 200;
const HV = { radar: 0.85, tel: 0.95, mlrs: 0.75, smerch: 0.8, grad: 0.7, sam: 0.72, howitzer: 0.68 };
/** Importance bar for a special operation, and the minimum gap between two launches of one side (s). */
const SF_BAR = 0.75, SF_GAP = 150;
/**
 * Watchdog (no operation may stall): the longest a special operation runs before it breaks off (s), the longest it
 * waits for a dark window (not worth more: the target is where it was seen now), the time budget of each stage while nothing changes (s), and how long a moving stage may go
 * without getting closer to its goal.
 */
/** Longest a team waits for the helicopter that has said it is coming, the flight home included (s). */
const SF_FETCH_MAX = 540;
const SF_MAX_TIME = 900, SF_WAIT_MAX = 30, SF_NO_PROGRESS = 75, SF_REACH = 1100;
/** After leaving cover: seconds before a sighting can send the team back to ground; and how often it may go to ground. */
const SF_REHOLD_COOLDOWN = 40, SF_MAX_HOLDS = 3;
/**
 * Team size each operation type is bundled to (5–9) from the faction's two standby teams: a quiet assassination or
 * vehicle theft goes light, a siege or a raid goes heavy. Same table for both factions.
 */
const SF_SIZE = [7, 8, 9, 5, 6, 8, 5, 8];
const SF_STAGE_BUDGET = [15, 20, 15, 300, 120, 15, 15, 180, 180, 40, 300, 90, 300, 300, 150];
/** How far a team goes with a helicopter free to take it (m); on foot SF_REACH. */
const SF_REACH_LIFT = 3500, SF_WALK = 900;
/** Longest time on the target by operation type (s): a raid that takes longer is over, done or not. */
const SF_ON_TARGET = [90, 150, 120, 90, 75, 60, 60, 260];
/** Seconds beside the hull to set a charge, and its fuse; how near a man has to be. */
const SF_PLANT = 5, SF_FUSE = 15, SF_BURN = 10, SF_PLANT_R = 7;
/** Where the ride ends (m from the target), and where the last approach begins. */
const SF_LEFT = 700;   // m behind the front men of his team on its way: he has been left behind
const SF_DROP = 480, SF_DROP_FAR = 800, SF_NEAR = 150;
/** Known enemies within SF_LZ_R m of a landing zone: from SF_LZ_HOT on (a vehicle counts 3) it is none. Air defence known over it, and on the flight there, costs it too. */
const SF_LZ_R = 220, SF_LZ_HOT = 3;
/** How often the way is planned anew in the air (s). */
const SF_REWAY = 12, SF_WAY_KEEP = 0.7;
/** How often a team on its way home tries another way before it asks to be fetched. */
const SF_EXFIL_TRIES = 3;
/** Stages in which it must not be seen: weapons tight, and round everything the enemy watches (navigation setWatched). */
const SF_QUIET = [SfStage.ASSEMBLING, SfStage.RESEARCH, SfStage.LOCATING, SfStage.REQUEST_INTEL, SfStage.ONSITE_CONTEMPLATING, SfStage.INDEPTH_PLANNING,
  SfStage.IDENTIFYING_PARAMETERS, SfStage.CONSIDERING, SfStage.FINISHING, SfStage.HOLDING, SfStage.RETREATING, SfStage.EXTRACTING];
/** What an operation knows of its target and its way there: forgotten when it gets another one. */
const TARGET_OF = ['vehicle', 'victim', 'pow', 'checkpoint', 'flag', 'steal', 'ambush', 'why', 'sprung', 'siegeT', 'gone', 'routeX', 'routeZ', 'dropX', 'dropZ', 'entryX', 'entryZ',
  'obsX', 'obsZ', 'obsMoved', 'blindT', 'inserted', 'entered', 'down', 'locD0', 'd0', 'stalled', 'onT', 'rocketT', 'wayTries', 'hotLz'];
const STEAL = { mbt: 0.8, ht: 0.78, sam: 0.72, ost: 0.7, transportheli: 0.7, spaag: 0.68, ifv: 0.66 };
/** Why each operating type is worth doing (the record's REASON, with the target and its importance). */
const SF_REASON = ['a prisoner of ours held where we can reach him', 'an empty enemy objective deep in their rear', 'an enemy checkpoint that feeds their front',
  'a high-value enemy leader under observation', 'a high-value enemy asset under observation', 'an enemy relief / quick-stop site', 'an unguarded enemy vehicle worth taking',
  'an enemy convoy route under observation'];

/**
 * Special operations (Milestone 4): the named SF teams (Spetkrill, TSB Omega Group / Alpha Force, Viper Team-8)
 * stand by at their HQ and launch only on an operation worth ≥ 75 % (one launch per side every 150 s) — eight operating types (POW rescue, capture,
 * siege, squad assassination, destruction, raids, vehicle capture, advanced ambush) built from what their side has
 * observed. Each runs through eleven condition-driven phases (target selection → intel deep-scan (SF recon
 * confidence ≥ 0.70 unless urgent) → infiltration route (most concealed approach) → kit & transport prep →
 * insertion → stalk (fire held) → strike → objective execution → break contact (white smoke) → exfil → debrief)
 * (time on the target is limited, SF_ON_TARGET; a charge is set by hand and goes off by itself; the way home is part of the
 * operation and only a team that did its job counts as successful)
 * and four fallbacks (go loud with a red-smoke CAS mark if compromised but viable; evasion & hide when
 * outnumbered 3:1; emergency extraction under green smoke; abort & scatter past 60 % casualties). Standard
 * operations never draft these teams.
 */
export class SpecialOps {
  constructor(fo) {
    this.fo = fo;
    this.D = new Deliberation(Domain.SQUAD);
    this.stats = { launched: 0, byType: new Array(8).fill(0), completed: 0, aborted: 0, fallbacks: { holding: 0, retreating: 0, extracting: 0, replanning: 0 }, stages: new Array(SF_STAGE_COUNT).fill(0), eyesRequested: 0, standbyWindows: 0, declined: 0 };
    this.log = [];
    this.nextId = 1;
    this.lastAssassination = [-1e9, -1e9];
    /** Last special-operation launch per side (SF_GAP). */
    this.lastLaunch = [-1e9, -1e9];
    /** Finished operations (records). */
    this.history = [];
    /** Charges set and not yet gone off. @type {{v: any, by: any, at: number}[]} */
    this.charges = [];
    /** Where each likely target has been standing, and since when (vehicle id → {x, z, t}). @type {Map<number, {x: number, z: number, t: number}>} */
    this.parked = new Map();
    this._watchT = 0; this._spots = new Float32Array(64 * 4);
    Object.assign(this.stats, { struck: 0, charges: 0, homeAfter: 0, exfilReroutes: 0, noRide: 0, retasked: 0, overtaken: 0, followed: 0, brokeOff: 0, blocked: 0, hotLz: 0, noLz: 0, noWay: 0, watched: 0, pickupCalls: 0, guarded: 0, standoffs: 0, fallen: 0, putOut: 0 });
    const bus = fo.game.bus;
    bus.on('kill', (by, v) => { const op = by && by.squad && by.squad.sfOp; if (op && v && op.victim === v.id) this.struck(by.squad, op); });
    bus.on('spawn', (s) => { const q = s.squad; if (q && q.sfOp && q.sfName && !s.isPlayer) this.fallen(s, q); });
    bus.on('vehicle:destroyed', (v, by) => { const op = by && by.squad && by.squad.sfOp; if (op && !op.steal && op.vehicle === v.id) this.struck(by.squad, op); });
    settle(this, [], ['_s2', '_c', '_pg', 'tried', 'flight', '_p', '_sit', '_d']);
  }

  /**
   * One of the team fell and is back at the base: he is out of this operation. (Still counted in, he pulled the middle of the
   * team kilometres back: it measured its way from there, and the men at the target turned round to form up on him.) Until it
   * is over he stands by with the other team, or by himself when that one is out or full.
   */
  fallen(s, q) {
    const op = q.sfOp, L = op.bundled, k = L.findIndex((b) => b.id === s.id && !b.lent), O = this.fo.squads;
    const own = k >= 0 ? O.find((o) => o.id === L[k].home) : null;
    const to = own && !own.sfOp ? own : O.find((o) => o !== q && o.team === q.team && o.sf !== undefined && o.sf >= 0 && o.sfName && !o.sfOp && !o.navalRaid);
    this.stats.fallen++;
    if (to && this._transfer(s, q, to)) { if (to === own) L.splice(k, 1); else if (k < 0) L.push({ id: s.id, home: q.id, lent: true }); return; }
    q.removeMember(s.id); if (q.leader === s.id) q.leader = -1;
    q.planTime = -100; s.squad = null;
    if (k < 0) L.push({ id: s.id, home: q.id, lent: true });
  }

  /**
   * While it is on its way (every 5 s): who was left far behind the others is out of it, as one who fell is; and nobody stays in a
   * carrier that stands about, or that has come as near as the team may be driven: from there on foot, without looking for another.
   */
  tidy(q, op, time) {
    const g = this.fo.game, S = g.soldiers, D = this._d || (this._d = []), d = (s) => Math.hypot((s.vehicle || s).pos.x - op.x, (s.vehicle || s).pos.z - op.z);
    if (op.stage < SfStage.CONSIDERING || op.stage === SfStage.REPLANNING) {
      const v = this.aboard(q);
      if (v && op.heli < 0 && v.id !== op.vehicle && !v.isAircraft) {
        if (op.rideV !== v.id || Math.hypot(v.pos.x - op.rideX, v.pos.z - op.rideZ) > 15) { op.rideV = v.id; op.rideX = v.pos.x; op.rideZ = v.pos.z; op.rideT = time; }
        const there = d({ vehicle: v }) < SF_DROP, stuck = time - op.rideT > 25;
        if ((there || stuck) && Math.abs(v.speed) < 3) {
          g.ai.orchestrator.dismountPassengers(v, q);
          q.noRideV = v.id; q.noRideUntil = q.noLiftUntil = time + (there ? 240 : 60);
          this.stats.putOut++;
          this.note(`${q.sfName}: out of the ${v.def.type}, ${d({ vehicle: v }).toFixed(0)} m to go`);
        }
      } else op.rideV = -1;
    }
    if (op.heli >= 0) return;   // (not down yet)
    // (one who has stayed in the helicopter it came with, or took its controls: he too)
    if (op.stage >= SfStage.LOCATING) for (let i = 0; i < q.count; i++) { const s = S[q.members[i]], v = s.alive && s.vehicle; if (v && v.isAircraft && v.id !== op.vehicle && v.altitude < 1.5 && !this.carried(q)) { v.exit(s); this.stats.putOut++; } }
    D.length = 0;
    for (let i = 0; i < q.count; i++) { const s = S[q.members[i]]; if (s.alive) D.push(d(s)); }
    if (D.length < 3) return;
    D.sort((a, b) => a - b);
    // (measured from the men in front: half the team may have been left at the pad)
    const front = D[1];
    for (let i = q.count - 1; i >= 0; i--) { const s = S[q.members[i]]; if (s.alive && !s.isPlayer && !s.downed && d(s) > front + SF_LEFT) { this.fallen(s, q); op.alive0 = Math.max(1, op.alive0 - 1); } }   // (no loss: he is alive and well)
  }

  /** The team itself did what it was sent for. */
  struck(q, op) {
    if (op.struck) return;
    op.struck = true; this.stats.struck++;
    this.note(`${q.sfName}: ${op.label} — done by the team`);
  }

  /** Charges go off by their fuse, wherever the men who set them are by then. */
  _burn(time) {
    const g = this.fo.game;
    for (let i = this.charges.length - 1; i >= 0; i--) {
      const c = this.charges[i];
      if (time < c.at) continue;
      if (!c.off && c.v.alive) {
        c.off = true;
        if (g.vdmg) g.vdmg.demolish(c.v, c.by); else c.v.damage(c.v.def.health * 0.6, c.by);
        g.combat.blast(c.v.pos.x, c.v.pos.y, c.v.pos.z, 5, 60, c.by, 'DEMOLITION', true); this.fo.stats.sfStrikes++;
      }
      // (its tanks and rack burn for a moment before it goes: what the charge did shows only then)
      if (c.v.alive && time < c.at + SF_BURN) continue;
      this.charges.splice(i, 1);
      // (the man who set it may have fallen since and belong to nobody's operation any more: it is still the team's work)
      if (c.off && !c.v.alive && c.q.sfOp === c.op) this.struck(c.q, c.op);
    }
  }

  /** A charge of this operation is set and what it does is not decided yet: its fuse burns, or the target does. */
  burning(op) { return this.charges.some((c) => c.op === op); }

  /** Enemies the side knows of round a target, itself (`own`: what it counts for) left out. */
  guard(team, x, z, time, own, flags = true) {
    let n = Math.max(0, this.fo.game.ai.board.strengthNear(team, x, z, SF_GUARD_R, time, 90) - own);
    if (flags) for (const f of this.fo.game.capture.flags) if (f.owner === 1 - team && (f.x - x) ** 2 + (f.z - z) ** 2 < SF_GUARD_R * SF_GUARD_R) n += SF_FLAG;
    return n;
  }

  /** The enemy round (x, z) has something else to look at: an attack of ours going in near by, but not on it, or our guns at work. */
  distracted(team, x, z, time, cmd) {
    if (cmd) for (const o of cmd.ops) if (o.active && o.phase >= OpPhase.PREP && o.phase <= OpPhase.EXECUTE && (o.type !== OpType.DEFEND)) { const d = Math.hypot(o.tx - x, o.tz - z); if (d > 300 && d < 1500) return true; }
    const IF = this.fo.game.indirect;
    return !!(IF && IF.lastLaunchAt && time - IF.lastLaunchAt[team] < 45);
  }

  /** Anyone of the team has a clear line to vehicle v from no further than r m. */
  sees(q, v, r) {
    const g = this.fo.game, y = v.pos.y + 0.4;
    for (let i = 0; i < q.count; i++) {
      const s = g.soldiers[q.members[i]], d = s && s.alive && !s.downed && !s.vehicle ? Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) : 1e9;
      if (d > r) continue;
      const k = Math.max(0, 1 - (v.def.half[2] + 1) / Math.max(1, d));
      if (g.physics.losClear(s.pos.x, s.pos.y + 1.5, s.pos.z, s.pos.x + (v.pos.x - s.pos.x) * k, s.pos.y + 1.5 + (y - s.pos.y - 1.5) * k, s.pos.z + (v.pos.z - s.pos.z) * k)) return true;
    }
    return false;
  }

  /** Met on the way in: smoke between them and whoever is nearest, from two men, and home by a quiet way. No fight for a target it has not reached. */
  breakOff(q, op, time, why) {
    const g = this.fo.game, B = g.ai.board, S = g.soldiers, sig = this.fo.signals;
    let bx = op.x, bz = op.z, bd = 1e12, n = 0;
    B.each(q.team, time, 20, (i) => { const d = (B.x[i] - q.cx) ** 2 + (B.z[i] - q.cz) ** 2; if (d < bd) { bd = d; bx = B.x[i]; bz = B.z[i]; } });
    for (let i = 0; i < q.count && n < 2; i++) {
      const s = S[q.members[i]];
      if (!s.alive || s.downed || s.vehicle) continue;
      const a = Math.atan2(bx - s.pos.x, bz - s.pos.z) + (n ? 0.5 : -0.2);
      sig.smoke(s, s.pos.x + Math.sin(a) * 14, s.pos.z + Math.cos(a) * 14, 'white'); n++;
    }
    op.stage = SfStage.FINISHING; op.stalled = why; op.exX = undefined; op.exSkip = undefined; q.planTime = -100;
    this.exfil(q, op);
    this.note(`${q.sfName}: ${why}, ${Math.hypot(op.x - q.cx, op.z - q.cz).toFixed(0)} m short of ${op.label} — smoke, and home`);
  }

  /** What the enemy watches, as far as the side knows: around his men and vehicles seen in the last minute and a half, and his flags. */
  watch(team, time) {
    const g = this.fo.game, B = g.ai.board, S = this._spots, cap = S.length / 4;
    let n = 0;
    const add = (x, z, r, w) => {
      for (let k = 0; k < n; k++) if ((S[k * 4] - x) ** 2 + (S[k * 4 + 1] - z) ** 2 < 40 * 40) { S[k * 4 + 2] = Math.max(S[k * 4 + 2], r); S[k * 4 + 3] = Math.min(12, S[k * 4 + 3] + w * 0.25); return; }
      if (n < cap) { S[n * 4] = x; S[n * 4 + 1] = z; S[n * 4 + 2] = r; S[n * 4 + 3] = w; n++; }
    };
    for (const f of g.capture.flags) if (f.owner === 1 - team) add(f.x, f.z, f.base ? 220 : 130, 5);
    B.each(team, time, 90, (i) => { const car = B.cat[i] >= ObsCat.LIGHT_VEHICLE; add(B.x[i], B.z[i], car ? 160 : 110, car ? 7 : 5); });
    g.nav.setWatched(team, S, n);
  }

  /** A helicopter of their own takes the team to the drop point; false when there is none or it cannot. */
  book(q, op, time, cmd) {
    const g = this.fo.game, orch = g.ai.orchestrator, heli = this.lift(q.team);
    if (heli < 0 || !cmd || !cmd.insertionFor) return false;
    const P = this._p || (this._p = new Float32Array(2)); P[0] = op.dropX; P[1] = op.dropZ;
    const m = cmd.insertionFor(op.dropX, op.dropZ, false, true, P);
    if (!orch.requestInsertion(heli, q, P[0], P[1], m, time)) return false;
    op.heli = heli; op.heliT = time; op.flown = false; op.outT = undefined; op.rides = (op.rides || 0) + 1;
    { const v = g.vehicles.list[heli]; op.liftWait = 100 + Math.hypot(v.pos.x - q.cx, v.pos.z - q.cz) / 15; } this.stats.airInsertions = (this.stats.airInsertions || 0) + 1;
    return true;
  }

  /** A transport helicopter of the side that is free now. */
  lift(team) { const O = this.fo.game.ai.orchestrator; return O && O.idleTransport ? O.idleTransport(team) : -1; }

  /**
   * On standby: at the flag of ours nearest to the enemy's that is quiet (nobody of his known within 350 m), not at the base
   * kilometres behind: from there most targets can be reached on foot. Looked at again every minute.
   */
  standBy(q, time) {
    const g = this.fo.game, B = g.ai.board, F = g.capture.flags;
    if (time < (q.sfWaitT || 0) || this.aboard(q)) return;
    q.sfWaitT = time + 60;
    let best = null, bs = 1e12;
    for (const f of F) {
      if (f.owner !== q.team || (g.nav.sameLandmass && !g.nav.sameLandmass(q.cx, q.cz, f.x, f.z)) || B.strengthNear(q.team, f.x, f.z, 350, time, 60) > 0) continue;
      let d = 1e9;
      for (const o of F) if (o.owner === 1 - q.team) d = Math.min(d, Math.hypot(o.x - f.x, o.z - f.z));
      if (d + (f === q.sfWaitAt ? -200 : 0) < bs) { bs = d; best = f; }
    }
    q.sfWaitAt = best;
    if (best) { if (q.order === Order.NONE || (q.destX - best.x) ** 2 + (q.destZ - best.z) ** 2 > 1) q.planTime = -100; q.order = Order.MOVE; q.destX = best.x; q.destZ = best.z; q.destR = 30; }
  }

  /** Two thirds of the team within 60 m of its middle: scattered over kilometres (just back, some of them) it goes nowhere yet. */
  together(q) {
    const S = this.fo.game.soldiers;
    let n = 0, near = 0;
    for (let i = 0; i < q.count; i++) { const s = S[q.members[i]]; if (!s.alive) continue; n++; if ((s.pos.x - q.cx) ** 2 + (s.pos.z - q.cz) ** 2 < 60 * 60) near++; }
    return near * 3 >= n * 2;
  }

  /** Our side was shelled in the last two minutes (artillery / rocket impacts near our troops). */
  recentShelling(team, time) {
    const IF = this.fo.game.indirect;
    return !!(IF && IF.lastLaunchAt && time - IF.lastLaunchAt[1 - team] < 120);
  }

  note(t) { this.log.push(`t${this.fo.game.time.toFixed(0)} ${t}`); if (this.log.length > 80) this.log.shift(); this.fo.note(t); }

  tick(time) {
    const g = this.fo.game;
    this._burn(time);
    if (time >= this._watchT) { this._watchT = time + 4;
      for (const v of g.vehicles.list) if (HV[v.def.type]) {
        const s = this.parked.get(v.id);
        if (!s || !v.alive) this.parked.set(v.id, { x: v.pos.x, z: v.pos.z, t: time });
        else if ((s.x - v.pos.x) ** 2 + (s.z - v.pos.z) ** 2 > PARK_R * PARK_R) { s.x = v.pos.x; s.z = v.pos.z; s.t = time; }
      }
      for (let t = 0; t < 2; t++) if (this.fo.squads.some((q) => q.team === t && q.sfOp)) this.watch(t, time); }
    for (const q of this.fo.squads) {
      if (q.sf === undefined || q.sf < 0 || q.team < 0 || !q.sfName) continue;
      if (q.navalRaid) { q.quiet = false; continue; }
      if (q.sfOp) { this.run(q, time); q.quiet = !!q.sfOp && SF_QUIET.includes(q.sfOp.stage); continue; }
      q.sfStatus = XStatus.STANDBY; q.quiet = false;
      if (!q.held) q.held = `${q.sfName} on standby`;
      if (time >= (q.sfT || 0)) this.standBy(q, time);
      if (q.alive < 3 || time < (q.sfT || 0) || this.aboard(q) || !this.together(q)) continue;
      q.sfT = time + 10;
      q.sfStatus = XStatus.CONTEMPLATING;
      this.contemplate(q, time, g.ai.commanders[q.team]);
      if (!q.sfOp) q.sfStatus = XStatus.STANDBY;
    }
  }

  /**
   * Candidates of the eight types from what the side knows (observations, battalions, nemeses, prisoners, convoys).
   * Importance is the operation's real worth to the war, not its mere possibility: a special operation is a scarce,
   * risky asset, so only targets that change something pass the 75 % bar (see SF_BAR) — a battery that is firing or
   * a strategic launcher, a radar while our aircraft fly, a group of our prisoners or a valuable one, an objective
   * the enemy front depends on, a checkpoint that heals / supplies / relays for their front line.
   */
  candidates(q, time, cmd, ox, oz, reach) {
    const g = this.fo.game, B = g.ai.board, team = q.team, cand = this._c || (this._c = []);
    cand.length = 0;
    const known = (x, z, r = 60) => { let seen = false; B.each(team, time, 60, (i) => { if (!seen && (B.x[i] - x) ** 2 + (B.z[i] - z) ** 2 < r * r) seen = true; }); return seen; };
    const push = (type, imp, label, x, z, extra) => cand.push({ type, imp, label, x, z, t: time, ...extra });
    const dist = (x, z) => Math.hypot(x - ox, z - oz);
    let ourAir = 0;
    for (const v of g.vehicles.list) if (v.alive && v.occupied && v.team === team && v.isAircraft) ourAir++;
    // Out of reach: inside the enemy's walled base while it still stands (its gates and garrison make it a fortress
    // until its siege phase), or so far away that the team would spend the operation walking there.
    const foe = 1 - team, B0 = BASES[foe];
    const fortress = (x, z) => g.capture.phase[foe] !== 'siege' && B0 && (x - B0.x) * B0.inland < BASE.wall + 25 && Math.abs(z - B0.z) < BASE.halfLength + 25;
    const off = (x, z) => dist(x, z) > reach || fortress(x, z);
    const T = g.map.terrain;
    for (const v of g.vehicles.list) {
      if (!v.alive || v.isAircraft && v.altitude > 3) continue;
      const enemyOwned = v.occupied ? v.team !== team : v.spawn.team !== team;
      if (!enemyOwned || !known(v.pos.x, v.pos.z) || off(v.pos.x, v.pos.z)) continue;
      const hv = HV[v.def.type], since = this.parked.get(v.id);
      if (hv && since && time - since.t > PARK_T && Math.abs(v.speed) < 1) {
        // Worth it when it is hurting us now: a battery that fired in the last two minutes, a TEL, a radar or SAM
        // while our aircraft are flying. A parked, silent battery is a job for counter-battery fire, not SF.
        const firing = v.weapons && v.weapons[0] && g.time - (v.lastShotT || v._lastFireT || -1e9) < 120;
        let imp = hv * 0.82;
        if (v.def.type === 'tel') imp = hv;
        else if ((v.def.type === 'radar' || v.def.type === 'sam') && ourAir >= 2) imp = hv + 0.05;
        else if (firing || (v.def.role === 'artillery' && this.recentShelling(team, time))) imp = hv + 0.08;
        push(SfType.DESTRUCTION, Math.min(0.95, imp), v.def.label, v.pos.x, v.pos.z, { vehicle: v.id, why: firing ? 'firing on us' : '' });
      }
      // Stealing: only a prize (heavy armour / an air-defence system), parked, intact and close.
      const st = STEAL[v.def.type];
      if (st && !v.occupied && v.health > v.def.health * 0.8 && dist(v.pos.x, v.pos.z) < 500) push(SfType.VEHICLE_CAPTURE, st - 0.04, v.def.label, v.pos.x, v.pos.z, { vehicle: v.id, steal: true });
      // A supply column on the move toward a front the enemy is losing supply at: an ambush ahead of it.
      if (v.occupied && (v.def.type === 'ost' || v.def.role === 'supply') && v.speed > 3) {
        let column = 0;
        for (const o of g.vehicles.list) if (o !== v && o.alive && o.occupied && o.team === v.team && (o.def.role === 'supply' || o.def.type === 'ost') && Math.hypot(o.pos.x - v.pos.x, o.pos.z - v.pos.z) < 80) column++;
        // (a road they use is used again: the ambush is laid where one was seen on it, not ahead of a truck nobody can outrun)
        if (T.roadAt(v.pos.x, v.pos.z) > 0.3 && dist(v.pos.x, v.pos.z) > 80) push(SfType.AMBUSH, v.def.type === 'ost' || column >= 1 ? 0.76 : 0.6, `${v.def.label} route`, v.pos.x, v.pos.z, { vehicle: v.id, ambush: true, why: column ? `${column + 1}-truck column` : '' });
      }
    }
    // POW rescue: a group of our prisoners in one place, or a valuable one (leader, SF, pilot, specialist).
    const groups = this._pg || (this._pg = new Map());
    groups.clear();
    for (const id of this.fo.pows) {
      const p = g.soldiers[id];
      if (!p || p.team !== team || p.pow !== 1 || off(p.pos.x, p.pos.z)) continue;
      const key = `${Math.round(p.pos.x / 60)},${Math.round(p.pos.z / 60)}`;
      const e = groups.get(key) || { n: 0, x: p.pos.x, z: p.pos.z, id, vip: false };
      e.n++; if (p.cls === 0 || p.role === 10 || p.role === 12 || p.pilot) e.vip = true;
      groups.set(key, e);
    }
    for (const e of groups.values()) {
      const imp = e.n >= 3 ? 0.8 : e.vip ? 0.77 : e.n === 2 ? 0.68 : 0.55;
      push(SfType.POW_RESCUE, imp, `${e.n} prisoner${e.n > 1 ? 's' : ''}`, e.x, e.z, { pow: e.id, why: e.vip ? 'a leader / specialist among them' : '' });
    }
    // Squad assassination — only a genuinely high-profile target: the commander of a large enemy battalion (4+
    // squads, still half strength), or a notorious killer (5+ kills and a heavy reputation across our squads).
    // One attempt per target in 5 minutes, and one assassination launched per side in 3 minutes.
    const bm = g.ai.battalions, SO = this.fo.social, tried = this.tried || (this.tried = new Map());
    const recent = (id) => time - (tried.get(id) ?? -1e9) < 300;
    if (time - (this.lastAssassination[team] ?? -1e9) > 180) {
      if (bm) for (let b = 0; b < bm.active.length; b++) {
        if (!bm.active[b] || bm.team[b] === team || bm.cmdSoldier[b] < 0 || bm.nsq[b] < 4 || bm.strengthPct[b] < 0.5) continue;
        const s = g.soldiers[bm.cmdSoldier[b]];
        if (s.alive && !recent(s.id) && known(s.pos.x, s.pos.z, 40) && !off(s.pos.x, s.pos.z)) push(SfType.ASSASSINATION, Math.min(0.82, 0.7 + 0.02 * (bm.nsq[b] - 4)), `${bm.names[b]} commander`, s.pos.x, s.pos.z, { victim: s.id, why: `commands ${bm.names[b]} (${bm.nsq[b]} squads)` });
      }
      const seen = new Set();
      for (const o of this.fo.squads) {
        if (o.team !== team || o.nemesis === undefined || o.nemesis < 0 || o.nemesis >= g.soldiers.length || seen.has(o.nemesis)) continue;
        seen.add(o.nemesis);
        const s = g.soldiers[o.nemesis], note = SO ? SO.notoriety(team, s.id) : 0;
        if (!s.alive || recent(s.id) || (s.kills || 0) < 5 || note < 60 || !known(s.pos.x, s.pos.z, 40) || off(s.pos.x, s.pos.z)) continue;
        push(SfType.ASSASSINATION, Math.min(0.8, 0.66 + 0.02 * ((s.kills || 0) - 5)), `Nemesis ${s.callsign} ${s.id}`, s.pos.x, s.pos.z, { victim: s.id, why: `${s.kills} kills, notoriety ${note.toFixed(0)}` });
      }
    }
    // Capture: an enemy-held, empty objective deep in their rear.
    const F = g.ai.frontline;
    for (const f of g.capture.flags) {
      if (f.base || f.owner === team || f.owner < 0 || off(f.x, f.z)) continue;
      if (F && F.zoneAt(1 - team, f.x, f.z) !== 1) continue;
      if (cmd && cmd.enemyEst[g.capture.flags.indexOf(f)] > 1.5) continue;
      // Worth it when it flips the ticket bleed (we hold fewer flags) or the flag is an airfield / supply hub.
      const behind = g.capture.owned(team) < g.capture.owned(1 - team);
      const hub = /airfield|harbor|depot|supply/.test(f.kind || '');
      push(SfType.CAPTURE, behind ? 0.78 : hub ? 0.74 : 0.6, f.name, f.x, f.z, { flag: f.id, why: behind ? 'ends their ticket bleed on us' : hub ? 'a hub their front leans on' : '' });
    }
    // Raids and sieges on enemy checkpoints (relief / quick-stop sites raided; depots and relays besieged).
    if (this.fo.checkpoints) for (const c of this.fo.checkpoints) {
      if (c.dead || c.team === team || !known(c.x, c.z, 80) || off(c.x, c.z)) continue;
      const raid = c.primary === 'QUICK_STOP' || c.primary === 'RELIEF_ZONE';
      // Only a checkpoint that keeps their front going: medical centre, supply depot or communications relay.
      const vital = /MEDICAL|SUPPLY|COMMUN/.test(String(c.primary || ''));
      push(raid ? SfType.RAID : SfType.SIEGE, vital ? 0.76 : 0.6, `${c.name}`, c.x, c.z, { checkpoint: c.id, why: vital ? `their ${String(c.primary).toLowerCase().replace(/_/g, ' ')}` : '' });
    }
    const env = g.environment, dark = !!env && darkSlot(timeSlotOf(env.timeOfDay));
    for (const c of cand) {
      // (an empty flag is itself the target of a capture, and its garrison was asked about above)
      const d = dist(c.x, c.z), n = this.guard(team, c.x, c.z, time, c.type === SfType.ASSASSINATION ? 1 : c.vehicle !== undefined ? 3 : 0, c.type !== SfType.CAPTURE);
      c.guard = n; c.worth = c.imp - Math.max(0, d - FAR_FROM) / 1000 * FAR_COST - n * SF_GUARD + (n <= 1 ? SF_ALONE : 0) + (dark ? SF_DARK : 0) + (this.distracted(team, c.x, c.z, time, cmd) ? SF_BUSY : 0);
      if (n >= SF_GUARD_TOP) { c.worth = 0; this.stats.guarded++; }
      if (d > SF_WALK) for (const v of g.vehicles.list) if ((v.def.type === 'sam' || v.def.type === 'spaag') && v.alive && v.occupied && v.team !== team && v.id !== c.vehicle && (v.pos.x - c.x) ** 2 + (v.pos.z - c.z) ** 2 < 700 * 700 && known(v.pos.x, v.pos.z)) c.worth -= AA_COST;
    }
    return cand.sort((a, b) => b.worth - a.worth);
  }

  /** A team on standby looks for something worth it. */
  contemplate(q, time, cmd) {
    // (watched where it stands by, or shot at: it does not set out under the enemy's eyes, to be called back at the first step)
    if (this.situation(q, time, this._s2 || (this._s2 = new Float32Array(2)))[1] > 0) { this.stats.watched++; return; }
    const g = this.fo.game, team = q.team, cand = this.candidates(q, time, cmd, q.cx, q.cz, this.lift(team) >= 0 ? SF_REACH_LIFT : SF_REACH);
    const D = this.D.begin(q.id + 3100, time, 0.7, 0);
    for (let k = 0; k < cand.length && k < 24; k++) D.propose(k, cand[k].worth);
    for (let k = D.next(); k >= 0; k = D.next()) {
      const c = cand[k];
      // One team per target.
      if (this.fo.squads.some((o) => o !== q && o.team === team && o.sfOp && Math.hypot(o.sfOp.x - c.x, o.sfOp.z - c.z) < 60)) { D.check(true, false, 0, 0, 0); continue; }
      // Q1 a target · Q2 importance ≥ 75 % (never routine tasking) · Q3 benefit · Q4 reachable on its landmass · Q5 team
      // fit. One launch per side every 150 s, and a second team only for a target worth ≥ 85 %.
      const busy = this.fo.squads.some((o) => o !== q && o.team === team && o.sfOp);
      const gap = time - (this.lastLaunch[team] ?? -1e9) < SF_GAP;
      if (D.check(true, c.worth >= SF_BAR && !gap && (!busy || c.imp >= 0.85), c.imp, g.nav.sameLandmass ? g.nav.sameLandmass(q.cx, q.cz, c.x, c.z) : true, q.alive >= 3) !== 0) { this.stats.declined++; continue; }
      // The ride is booked before anything else: without one, nothing further off than a walk.
      c.t = time; c.heli = -1;
      this.route(q, c);
      if (c.lzHeat >= SF_LZ_HOT) { this.stats.noLz++; continue; }
      if (c.wayHeat >= HOT_WAY) { this.stats.noWay++; continue; }
      // (near enough to walk it walks: booked for a drop beyond the target, the helicopter flew straight over that)
      if (c.fly && Math.hypot(q.cx - c.dropX, q.cz - c.dropZ) > SF_WALK && !this.book(q, c, time, cmd)) { this.stats.noRide++; continue; }
      D.choose(k);
      this.launch(q, c, time, cmd);
      return;
    }
    D.none();
  }

  /** Moves soldier s from squad `from` into squad `to` (both of his side's SF teams). */
  _transfer(s, from, to) {
    if (to.count >= to.members.length) return false;
    from.removeMember(s.id);
    if (!to.addMember(s.id)) { from.addMember(s.id); return false; }
    s.squad = to;
    const st = this.fo.st;
    if (st) { st.slot[s.id] = to.count - 1; st.fireteam[s.id] = (to.count - 1) % 2; }
    from.planTime = -100; to.planTime = -100;
    if (from.leader === s.id) from.leader = -1;
    return true;
  }

  /**
   * Bundles the launching team to the size its operation calls for (SF_SIZE) from the sister team on HQ standby:
   * borrows its fit, dismounted operators within 400 m when short, lends its own spare operators (never the leader,
   * medic, recon or sniper) when heavy. Borrowed men go back to their team when the operation ends.
   */
  bundle(q, c) {
    const g = this.fo.game, want = SF_SIZE[c.type] ?? 6;
    const sis = this.fo.squads.find((o) => o !== q && o.team === q.team && o.sf !== undefined && o.sf >= 0 && o.sfName && !o.sfOp);
    let have = 0;
    for (let i = 0; i < q.count; i++) if (g.soldiers[q.members[i]].alive) have++;
    c.bundled = [];
    if (!sis) return;
    const fit = (s) => s && s.alive && !s.vehicle && !s.downed && !s.pow && s.health > 60;
    if (have < want) {
      // Specialists first when the team has lost its own (by profile), then operators.
      const pick = [];
      for (let i = 0; i < sis.count; i++) { const s = g.soldiers[sis.members[i]]; if (fit(s) && Math.hypot(s.pos.x - q.cx, s.pos.z - q.cz) < 400) pick.push(s); }
      const mine = new Set(); for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive) mine.add(s.profile); }
      pick.sort((a, b) => (mine.has(a.profile) ? 1 : 0) - (mine.has(b.profile) ? 1 : 0) || (a.id === sis.leader ? 1 : 0) - (b.id === sis.leader ? 1 : 0));
      for (const s of pick) { if (have >= want) break; if (this._transfer(s, sis, q)) { c.bundled.push({ id: s.id, home: sis.id, lent: false }); have++; mine.add(s.profile); } }
    } else if (have > want) {
      for (let i = q.count - 1; i >= 0 && have > want; i--) {
        const s = g.soldiers[q.members[i]];
        if (!s.alive || s.id === q.leader || s.profile !== Profile.SF_OPERATOR) continue;
        if (this._transfer(s, q, sis)) { c.bundled.push({ id: s.id, home: q.id, lent: true }); have--; }
      }
    }
    c.size = have;
    this.stats.bundled = (this.stats.bundled || 0) + c.bundled.length;
    (this.stats.sizes || (this.stats.sizes = {}))[have] = (this.stats.sizes[have] || 0) + 1;
    if (c.bundled.length) this.note(`${q.sfName} bundled to ${have} for ${SF_TYPE_NAMES[c.type]} (${c.bundled.filter((b) => !b.lent).length} from ${sis.sfName}, ${c.bundled.filter((b) => b.lent).length} left on standby)`);
  }

  /** Borrowed and lent operators go back to their own team once the operation is over. */
  unbundle(q, op) {
    if (!op || !op.bundled || !op.bundled.length) return;
    const g = this.fo.game;
    for (const b of op.bundled) {
      const s = g.soldiers[b.id], home = this.fo.squads[b.home];
      if (!s || !home) continue;
      const cur = s.squad;
      if (cur && cur !== home) {
        // (the other team has taken him along on its own operation: he comes back after that one)
        if (cur.sfOp && cur.sfOp !== op) { cur.sfOp.bundled.push({ id: s.id, home: home.id, lent: false }); continue; }
        this._transfer(s, cur, home);
      } else if (!cur && home.addMember(s.id)) {
        s.squad = home; home.planTime = -100;
        const st = this.fo.st;
        if (st) { st.slot[s.id] = home.count - 1; st.fireteam[s.id] = (home.count - 1) % 2; }
      }
    }
    op.bundled.length = 0;
  }

  launch(q, c, time, cmd) {
    const g = this.fo.game;
    if (c.heli < 0) this.bundle(q, c); else { c.bundled = []; c.size = q.alive; }   // (the seats are booked: nobody changes teams now)
    q.sfOp = c; c.stage = SfStage.PLANNING; c.pct = new Float32Array(SF_STAGE_COUNT); c.since = time; c.stageT = time; c.bestD = 1e9; c.bestT = time; c.alive0 = q.alive; c.detected = false; c.done = false;
    c.id = this.nextId++; c.name = codename(q.team, 1, c.id); c.support = -1; c.lost = false;
    if (c.type === SfType.ASSASSINATION) { this.lastAssassination[q.team] = time; (this.tried || (this.tried = new Map())).set(c.victim, time); }
    c.dist0 = Math.hypot(q.cx - c.x, q.cz - c.z);
    c.reason = `${c.label}: ${SF_REASON[c.type]}${c.why ? ` — ${c.why}` : ''} (importance ${(c.imp * 100).toFixed(0)} %, ${c.dist0.toFixed(0)} m from the team)`;
    c.fallbackPlan = c.dist0 > 900 ? Fallback.EXTRACTION : c.type === SfType.SIEGE ? Fallback.ADAPT : Fallback.RETREAT;
    // Time window: a stealth operation not in a hurry waits for the dark if it is close.
    const env = g.environment;
    c.slot = env ? timeSlotOf(env.timeOfDay) : 2; c.weather = env ? weatherOf(env.weather) : 2; c.waitSlot = -1;
    const urgentNow = c.type === SfType.POW_RESCUE || c.type === SfType.AMBUSH;
    if (!urgentNow && c.heli < 0 && !darkSlot(c.slot) && c.weather === 2) for (let k = 1; k <= 2; k++) { const s2 = (c.slot + k) % 7; if (darkSlot(s2)) { c.waitSlot = s2; c.slot = s2; this.stats.standbyWindows++; break; } }
    c.status = c.waitSlot >= 0 ? XStatus.STANDBY : XStatus.INDEPTH_PLANNING;
    q.sfStatus = c.status;
    q.held = `${q.sfName}: ${SF_TYPE_NAMES[c.type]}`;
    // Back-compat fields read elsewhere (POW rescue in field-ops, one team per target).
    c.kind = SF_TYPE_NAMES[c.type];
    this.stats.launched++; this.stats.byType[c.type]++; this.fo.stats.sfOps++;
    this.lastLaunch[q.team] = time;
    if (g.learning) g.learning.opLaunched(q.team, c, 5); // CmdCat.SPECIAL_OP
    if (cmd && cmd.note) cmd.note(`special operation: ${q.sfName} — ${SF_TYPE_NAMES[c.type]} on ${c.label}`);
    this.note(`${q.sfName} (${CONFIG.teams[q.team].name} SF) launched: ${SF_TYPE_NAMES[c.type]} → ${c.label} (importance ${(c.imp * 100).toFixed(0)} %)`);
    void g;
  }

  /** Enemy : team strength within 80 m of the team (what we know), and whether the enemy has the team spotted. */
  situation(q, time, out) {
    const g = this.fo.game, B = g.ai.board;
    const enemy = B.strengthNear(q.team, q.cx, q.cz, 80, time, 8);
    out[0] = enemy / Math.max(1, q.alive);
    // Compromised: the enemy holds a fresh observation of the team, or the team is taking fire.
    out[1] = B.strengthNear(1 - q.team, q.cx, q.cz, 35, time, 5) > 0 || q.suppressionAvg > 0.25 ? 1 : 0;
    return out;
  }

  run(q, time) {
    const g = this.fo.game, op = q.sfOp, S2 = this._s2 || (this._s2 = new Float32Array(2));
    const recon = g.ai.recon, B = g.ai.board;
    // (their charge still burns: it is not over until that has gone off, whoever is left)
    if (q.alive === 0) { if (!this.burning(op)) this.end(q, time, op.struck ? 'objective achieved, nobody came back' : 'team lost', true); return; }
    // Standing by for its window (dark periods suit a stealth operation): nothing moves yet.
    if (op.waitSlot >= 0) {
      const env = g.environment, slot = env ? timeSlotOf(env.timeOfDay) : op.waitSlot, w = env ? weatherOf(env.weather) : 2;
      // (waiting for the dark is worth two minutes at most: then the operation goes in daylight)
      if (slot === op.waitSlot || darkSlot(slot) || w !== 2 || time - op.since > SF_WAIT_MAX) { op.waitSlot = -1; op.slot = slot; op.weather = w; op.stageT = time; this.note(`${q.sfName}: ${op.name} ${time - op.since > SF_WAIT_MAX ? 'stopped waiting for the dark' : `window reached (${TIME_SLOT_NAMES[slot]})`}`); }
      else { op.status = XStatus.STANDBY; q.sfStatus = XStatus.STANDBY; q.held = `${q.sfName}: ${op.name} standing by for ${TIME_SLOT_NAMES[op.waitSlot]}`; return; }
    }
    if (op.stage >= SfStage.LOCATING && time >= (op.tidyT || 0)) { op.tidyT = time + 5; this.tidy(q, op, time); if (q.alive === 0) return; }
    this.situation(q, time, S2);
    const odds = S2[0], detected = S2[1] > 0;
    if (detected && op.stage >= SfStage.LOCATING && op.stage <= SfStage.IDENTIFYING_PARAMETERS) this.stats.compromised = (this.stats.compromised || 0) + 1;
    // Target state.
    const tgtV = op.vehicle !== undefined ? g.vehicles.list[op.vehicle] : null;
    const victim = op.victim !== undefined ? g.soldiers[op.victim] : null;
    if (tgtV && tgtV.alive && !op.steal && !op.ambush && !op.charge) { op.x = tgtV.pos.x; op.z = tgtV.pos.z; }
    if (victim && victim.alive) { op.x = victim.pos.x; op.z = victim.pos.z; }
    // (the squad's own centre stays where it got in)
    const ride = op.heli >= 0 ? this.aboard(q) : this.carried(q), dist = Math.hypot((ride ? ride.pos.x : q.cx) - op.x, (ride ? ride.pos.z : q.cz) - op.z);
    if (tgtV && !tgtV.alive && !op.charge) op.gone = true;   // (a new one off the ramp is not the same target)
    let done = op.done, valid = true;
    const cpOf = () => this.fo.checkpoints && this.fo.checkpoints.find((k) => k.id === op.checkpoint);
    if (op.type === SfType.DESTRUCTION) { done = !tgtV || !!op.gone || !!op.charge; valid = true; }
    else if (op.type === SfType.POW_RESCUE) { const p = g.soldiers[op.pow]; done = !p.alive || p.pow !== 1; valid = p.alive && (p.pow === 1 || done); }
    else if (op.type === SfType.ASSASSINATION) { done = !victim || !victim.alive; valid = true; }
    else if (op.type === SfType.CAPTURE) { const f = g.capture.flags.find((k) => k.id === op.flag); done = f && f.owner === q.team; valid = !!f && !f.base; if (done && dist < 60) this.struck(q, op); }
    else if (op.type === SfType.VEHICLE_CAPTURE) { done = !tgtV || !tgtV.alive || (tgtV.occupied && tgtV.team === q.team && this.home(q, tgtV.pos.x, tgtV.pos.z)); if (tgtV && tgtV.alive && tgtV.occupied && tgtV.team === q.team && done) this.struck(q, op); valid = !!tgtV && tgtV.alive && (!tgtV.occupied || tgtV.team === q.team); }
    else if (op.type === SfType.AMBUSH) { done = !!op.struck || (op.sprung && time - op.sprung > 40); valid = true; }
    else if (op.type === SfType.RAID || op.type === SfType.SIEGE) { const c = cpOf(); done = !c || c.dead || c.team === q.team || (op.type === SfType.SIEGE && op.siegeT && time - op.siegeT > 90); if (op.type === SfType.SIEGE && op.siegeT && time - op.siegeT > 90) this.struck(q, op); valid = !!c && !c.dead; }
    op.done = done;
    // Driven off while the team was on its way on foot: a new approach while it is still within a walk, else it is out of reach.
    if (tgtV && !op.ambush && !op.steal && !ride && op.heli < 0 && op.stage >= SfStage.LOCATING && (op.stage < SfStage.EXECUTING || op.stage === SfStage.REPLANNING) && Math.hypot(op.x - op.planX, op.z - op.planZ) > SF_REPLAN) {
      if (dist > SF_WALK) done = true;
      else { this.route(q, op); op.down = true; op.entryX = op.obsX = undefined; op.inserted = op.entered = false; op.stage = SfStage.LOCATING; op.stageT = time; op.bestD = 1e9; op.bestT = time; op.locD0 = undefined; this.stats.followed++; }
    }
    // Done by somebody else before the team got to work, or out of its reach: another target, or home.
    if (done && !op.struck && !op.charge && (op.stage < SfStage.EXECUTING || op.stage === SfStage.REPLANNING || op.stage === SfStage.HOLDING)) {
      if (this.retask(q, op, time)) return;
      this.stats.overtaken++;
      op.stage = SfStage.FINISHING; op.stageT = time; op.bestD = 1e9; op.bestT = time; op.exD0 = undefined;
      this.exfil(q, op);
      if (op.heli >= 0) {
        const man = g.ai.orchestrator.manifests[op.heli];
        if (!op.flown) this.releaseLift(q, op);
        else if (op.exX !== undefined) { man.dropX = man.dismountX = op.exX; man.dropZ = man.dismountZ = op.exZ; }   // (the helicopter takes them home)
      }
      this.note(`${q.sfName}: target gone before it got there and none other in reach — home`);
    }
    if (op.lost) valid = false;
    const urgent = op.type === SfType.POW_RESCUE || op.type === SfType.AMBUSH || (tgtV && tgtV.speed > 3);
    const intel = recon ? recon.confidenceAt(q.team, op.x, op.z, 40) : 0;
    const strikeR = op.type === SfType.ASSASSINATION ? 60 : op.type === SfType.AMBUSH ? 30 : op.type === SfType.SIEGE ? 220 : 25;
    const lost = 1 - q.alive / Math.max(1, op.alive0);
    // Gathered round the leader, observation point, eyes on the target.
    const L = q.leader >= 0 ? g.soldiers[q.leader] : null;
    let near = 0;
    if (L) for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive && Math.hypot(s.pos.x - L.pos.x, s.pos.z - L.pos.z) < 25) near++; }
    const atObs = op.obsX !== undefined && Math.hypot(q.cx - op.obsX, q.cz - op.obsZ) < 45;
    const staticTarget = op.type === SfType.CAPTURE || op.type === SfType.RAID || op.type === SfType.SIEGE || (op.type === SfType.VEHICLE_CAPTURE && tgtV && !tgtV.occupied);
    // (a launcher that stands there without a soul in it is in no report of men seen: they look for themselves)
    const eyesOn = atObs && (staticTarget || B.strengthNear(q.team, op.x, op.z, 45, time, 6) > 0 || (!!tgtV && tgtV.alive && this.sees(q, tgtV, 300)));
    if (atObs && !eyesOn) { if (op.blindT === undefined) op.blindT = time; } else op.blindT = undefined;
    // Nothing seen from 250 m: close to 140 m on the same bearing for a second look before calling the target lost
    // (mobile launchers move between fire missions; the first observation point is often just out of sight of them).
    if (op.blindT !== undefined && time - op.blindT > 25 && !op.obsMoved && op.stage === SfStage.REQUEST_INTEL) {
      const yaw = Math.atan2(op.obsX - op.x, op.obsZ - op.z);
      op.obsX = op.x + Math.sin(yaw) * 140; op.obsZ = op.z + Math.cos(yaw) * 140; op.obsMoved = true; op.blindT = undefined;
      op.stageT = time; op.bestD = 1e9; op.bestT = time;
      this.note(`${q.sfName}: nothing in sight of ${op.label}, closing to 140 m for a second look`);
    }
    const reach = this.nearest(q, op.x, op.z);
    const sit = this._sit || (this._sit = {});
    Object.assign(sit, {
      routeReady: !!op.routeX || this.route(q, op), gathered: op.heli >= 0 ? 1 : near / Math.max(1, q.alive), intel, eyesOn,
      // (what cannot be seen from here is looked at from the last cover, not from kilometres away first)
      urgent: urgent || (op.stage === SfStage.RESEARCH && (dist > 450 || op.heli >= 0)), inserted: !ride && dist < 70 || !!op.inserted,
      atObservation: atObs, watchedBlind: op.blindT !== undefined ? time - op.blindT : 0, entryReady: !!op.entryX, atTarget: dist < strikeR || !ride && this.nearest(q, op.x, op.z) < strikeR,
      // Spotted on the way in the team breaks off (breakOff, below); it goes loud only once it is close enough to finish the job.
      // Just back out of hiding (40 s): a glimpse of the team does not send it straight back to ground unless the
      // odds are plainly bad — otherwise odds hovering near 3:1 flip it between hiding and moving every few seconds.
      targetValid: valid, done, detected: detected && !ride && op.stage >= SfStage.LOCATING && op.stage <= SfStage.IDENTIFYING_PARAMETERS && reach < SF_COMMIT
        && !(op.holdEndT !== undefined && time - op.holdEndT < SF_REHOLD_COOLDOWN && odds < 5), odds, casualties: lost, clear: odds < 0.5,
      home: this.home(q, q.cx, q.cz),
    });
    const prev = op.stage;
    op.stage = sfNextStage(op.stage, sit);
    // Nothing there to be seen: the target was not where we thought. (A vehicle that has not moved is there, behind something: on to the last cover.)
    if (prev === SfStage.REQUEST_INTEL && op.stage === SfStage.REPLANNING) { if (tgtV && tgtV.alive) op.stage = SfStage.LOCATING; else op.lost = true; }
    // Met on the way in, on foot and not yet at the target.
    if (!ride && op.heli < 0 && !sit.home && !op.charge && !op.struck && !(time - op.rocketT < 5) && reach > SF_COMMIT && ((prev >= SfStage.LOCATING && prev <= SfStage.IDENTIFYING_PARAMETERS) || prev === SfStage.REPLANNING || prev === SfStage.HOLDING)) {
      const hit = q.suppressionAvg > 0.25 || q.alive < (op.aliveWas ?? q.alive);
      if (hit || (detected && B.strengthNear(q.team, q.cx, q.cz, SF_MET, time, 8) >= 2)) { this.stats.brokeOff++; this.breakOff(q, op, time, hit ? 'under fire on the way in' : 'seen on the way in'); }
    }
    op.aliveWas = q.alive;
    if (prev === SfStage.HOLDING && op.stage !== SfStage.HOLDING) op.holdEndT = time;
    // Driven to ground a third time on the way in: the approach is blown, break off and come home.
    if (op.stage === SfStage.HOLDING && prev !== SfStage.HOLDING) {
      op.holds = (op.holds || 0) + 1;
      if (op.holds > SF_MAX_HOLDS) { op.stage = SfStage.FINISHING; op.stalled = 'compromised on every approach'; this.stats.blown = (this.stats.blown || 0) + 1; }
    }
    // Whole operation out of time: break off and come home (a team that is already on its way home is released).
    if (time - op.since > SF_MAX_TIME && !op.overtime) {
      op.overtime = true; this.stats.watchdog = (this.stats.watchdog || 0) + 1;
      if (op.stage < SfStage.FINISHING) { op.stage = SfStage.FINISHING; op.stalled = 'ran out of time'; }
    }
    if (op.stage === prev) this.watchdog(q, op, time, dist, strikeR);
    // Stage completion, from the ground.
    const P = op.pct, d0 = op.d0 || (op.d0 = Math.max(1, dist));
    switch (op.stage) {
      case SfStage.PLANNING: P[0] = sit.routeReady ? 1 : 0.5; break;
      case SfStage.ASSEMBLING: P[1] = sit.gathered; break;
      case SfStage.RESEARCH: P[2] = Math.min(1, intel / 0.7); break;
      case SfStage.LOCATING: P[3] = Math.max(P[3], Math.min(1, 1 - (Math.hypot(q.cx - (op.routeX ?? op.x), q.cz - (op.routeZ ?? op.z)) - 40) / d0)); break;
      case SfStage.REQUEST_INTEL: P[4] = Math.max(Math.min(1, intel / 0.7), atObs ? 0.5 : 0.2); break;
      case SfStage.INDEPTH_PLANNING: P[6] = op.entryX ? 1 : 0.5; break;
      case SfStage.IDENTIFYING_PARAMETERS: P[7] = Math.max(P[7], Math.min(1, 1 - (dist - strikeR) / 150)); break;
      case SfStage.EXECUTING: P[8] = done ? 1 : Math.max(P[8], op.sprung ? 0.6 : 0.3); break;
      case SfStage.CONSIDERING: P[9] = Math.min(1, 1 - Math.min(1, odds)); break;
      case SfStage.HOLDING: P[11] = Math.min(1, 1 - Math.min(1, odds / 3)); break;
      case SfStage.REPLANNING: P[14] = Math.max(P[14], Math.min(1, 1 - (dist - strikeR) / 200)); break;
      default: { const hx = this.homeDist(q); if (op.h0 === undefined) op.h0 = Math.max(1, hx); P[op.stage] = Math.min(1, 1 - hx / op.h0); }
    }
    if (op.stage !== prev) {
      op.stageT = time; op.bestD = 1e9; op.bestT = time;
      if (prev < SF_MAIN_STAGES && op.stage !== prev) { P[prev] = 1; op.lastMain = Math.max(op.lastMain ?? 0, prev + 1); }
      if (op.stage >= SfStage.FINISHING) op.h0 = undefined;
      if (op.stage === SfStage.EXECUTING) op.onT = time;
      this.stats.stages[op.stage]++;
      if (op.stage === SfStage.HOLDING) this.stats.fallbacks.holding++;
      if (op.stage === SfStage.RETREATING) this.stats.fallbacks.retreating++;
      if (op.stage === SfStage.EXTRACTING) this.stats.fallbacks.extracting++;
      if (op.stage === SfStage.REPLANNING) this.stats.fallbacks.replanning++;
      this.note(`${q.sfName}: ${SF_STAGE_NAMES[prev]} → ${SF_STAGE_NAMES[op.stage]} (${SF_TYPE_NAMES[op.type]}, ${dist.toFixed(0)} m, odds ${odds.toFixed(1)}${detected ? ', compromised' : ''})`);
      this.enter(q, op, time);
    }
    op.status = SF_STATUS_OF[op.stage];
    q.sfStatus = op.status;
    q.held = `${q.sfName}: ${SF_TYPE_NAMES[op.type]} · ${SF_STAGE_NAMES[op.stage]}`;
    this.act(q, op, time, dist, tgtV, victim);
    if ((op.stage === SfStage.FINISHING || op.stage === SfStage.RETREATING || op.stage === SfStage.EXTRACTING) && (sit.home || op.release)
      // (its charge still burns: it is not over until that has gone off)
      && !this.burning(op)) {
      this.end(q, time, op.struck ? `objective achieved${sit.home ? ', home again' : ' (released on the way home)'}` : done ? `target gone, not by the team${sit.home ? ', came home' : ''}` : op.stalled ? `${op.stalled}${sit.home ? ', came home' : ', released in the field'}` : op.lost ? 'target not found, came home' : 'came home', !done);
    }
  }

  /**
   * Stage watchdog: every stage has a time budget, and the moving stages (to the infiltration point, the observation
   * point, the target, home) must keep getting closer. A stalled stage moves on to the next sensible one instead of
   * waiting for a condition that will not come: the team goes with whoever has gathered, acts on the intel it has,
   * walks when the helicopter has not come, goes loud when the stalk stalls, breaks off an execution that is going
   * nowhere, and is released where it stands when even the walk home is stuck.
   */
  watchdog(q, op, time, dist, strikeR) {
    const st = op.stage, inStage = time - (op.stageT ?? op.since);
    // Distance to the goal of a moving stage (-1: not a moving stage).
    let goal = -1;
    if (st === SfStage.LOCATING) goal = op.heli >= 0 || q.vehicle >= 0 ? -1 : Math.hypot(q.cx - (op.routeX ?? op.x), q.cz - (op.routeZ ?? op.z));
    else if (st === SfStage.REQUEST_INTEL && op.obsX !== undefined) goal = Math.hypot(q.cx - op.obsX, q.cz - op.obsZ);
    else if (st === SfStage.IDENTIFYING_PARAMETERS || st === SfStage.REPLANNING) goal = Math.max(0, dist - strikeR);
    else if (st === SfStage.FINISHING || st === SfStage.RETREATING || st === SfStage.EXTRACTING) goal = op.exX !== undefined ? Math.hypot(q.cx - op.exX, q.cz - op.exZ) : this.homeDist(q);
    if (goal >= 0 && goal < (op.bestD ?? 1e9) - 8) { op.bestD = goal; op.bestT = time; }
    // (waiting to be fetched it goes nowhere: it has the whole budget of the stage, a helicopter needs 100 s and more to get there)
    if (st === SfStage.EXTRACTING && inStage < SF_FETCH_MAX && (this.carried(q) || (op.exMsg && op.exMsg.id === op.exMsgId && op.exMsg.state === MsgState.CLAIMED))) return;
    const noProgress = st !== SfStage.EXTRACTING && goal >= 0 && time - (op.bestT ?? op.stageT) > SF_NO_PROGRESS;
    if (st === SfStage.LOCATING && op.heli >= 0) return;   // (riding() looks after that)
    // The walk in on foot gets time for its length (about 2.8 m/s for a team moving tactically, plus a minute),
    // not a flat five minutes that a 1.4 km infiltration can never meet.
    if (st === SfStage.LOCATING && op.heli < 0 && goal >= 0 && op.locD0 === undefined) op.locD0 = goal;
    if (st === SfStage.FINISHING && goal >= 0 && op.exD0 === undefined) op.exD0 = goal;
    if (st === SfStage.REPLANNING && op.dirT !== op.stageT) { op.dirT = op.stageT; op.dirD0 = goal * 1.5; }   // (slower: this last part is under fire)
    const walk = st === SfStage.LOCATING ? op.locD0 : st === SfStage.FINISHING ? op.exD0 : st === SfStage.REPLANNING ? op.dirD0 : undefined;
    const budget = st === SfStage.EXECUTING ? SF_ON_TARGET[op.type] : walk !== undefined ? Math.max(SF_STAGE_BUDGET[st], walk / 2.8 + 60) : SF_STAGE_BUDGET[st];
    if (!noProgress && inStage < budget) return;
    let next = -1, why = '';
    switch (st) {
      case SfStage.PLANNING: next = SfStage.ASSEMBLING; break;
      case SfStage.ASSEMBLING: next = SfStage.RESEARCH; why = 'went with the men gathered'; break;
      case SfStage.RESEARCH: next = SfStage.LOCATING; break;
      case SfStage.REQUEST_INTEL: next = SfStage.LOCATING; why = 'acting on the intel it had'; break;
      case SfStage.LOCATING:
        // The way in is blocked: from another side once; after that it is called off, unless they are as good as there.
        if (!op.done && this.nearest(q, op.x, op.z) < 130) { next = SfStage.REPLANNING; why = 'the last stretch direct'; break; }
        if (!op.done && !op.wayTries) { op.wayTries = 1; this.route(q, op, Math.atan2(op.routeX - op.x, op.routeZ - op.z)); op.down = true; op.stageT = time; op.bestD = 1e9; op.bestT = time; op.locD0 = undefined; this.note(`${q.sfName}: way in blocked, from another side`); return; }
        next = SfStage.FINISHING; op.stalled = op.stalled || 'the way in was blocked'; this.stats.blocked++; break;
      case SfStage.ONSITE_CONTEMPLATING: next = SfStage.INDEPTH_PLANNING; break;
      case SfStage.INDEPTH_PLANNING: op.entryX = op.entryX ?? op.x; op.entryZ = op.entryZ ?? op.z; next = SfStage.IDENTIFYING_PARAMETERS; break;
      case SfStage.IDENTIFYING_PARAMETERS: next = SfStage.REPLANNING; why = 'stalk stalled, going loud'; break;
      case SfStage.EXECUTING: next = SfStage.CONSIDERING; op.stalled = op.done ? '' : 'time on the target ran out'; why = op.stalled; break;
      case SfStage.CONSIDERING: next = SfStage.FINISHING; break;
      case SfStage.HOLDING: next = SfStage.EXTRACTING; op.stalled = 'pinned down'; break;
      case SfStage.REPLANNING:
        // (held up within sight of it: it is attacked from where they are)
        if (!op.done && !op.lost && this.nearest(q, op.x, op.z) < 130) { next = SfStage.EXECUTING; break; }
        next = SfStage.FINISHING; op.stalled = op.stalled || 'could not reach the target'; break;
      case SfStage.FINISHING:
        // The way home is blocked: another way, to another flag; after the third the team asks to be fetched.
        if ((op.exTries = (op.exTries || 0) + 1) < SF_EXFIL_TRIES) { op.exSkip = op.exFlag; op.exX = undefined; op.exD0 = undefined; op.stageT = time; op.bestD = 1e9; op.bestT = time; this.stats.exfilReroutes++; this.note(`${q.sfName}: way home blocked, another one`); return; }
        next = SfStage.EXTRACTING; break;
      default: // RETREATING / EXTRACTING: the walk home is stuck — release the team where it is
        op.release = true; op.stalled = op.stalled || 'exfil stalled'; break;
    }
    this.stats.watchdog = (this.stats.watchdog || 0) + 1;
    if (next >= 0) {
      if (op.heli >= 0 && !this.aboard(q)) this.releaseLift(q, op);
      this.note(`${q.sfName}: ${SF_STAGE_NAMES[st]} stalled after ${inStage.toFixed(0)} s${why ? ` — ${why}` : ''}`);
      op.stage = next;
    }
  }

  /** Distance of the team's nearest man to a point. */
  nearest(q, x, z) {
    const S = this.fo.game.soldiers; let d = 1e9;
    for (let i = 0; i < q.count; i++) { const s = S[q.members[i]]; if (s && s.alive && !s.downed) d = Math.min(d, Math.hypot(s.pos.x - x, s.pos.z - z)); }
    return d;
  }

  /**
   * Seen before it got to the target, a team with a rocket left and a clear line to a target without armour uses it from
   * where it is, instead of walking the last hundred metres into the open.
   */
  standoff(q, op, time, v) {
    const g = this.fo.game, y = v.pos.y + 0.4;
    for (let i = 0; i < q.count; i++) {
      const s = g.soldiers[q.members[i]], L = s && s.launcher;
      if (!s || !s.alive || s.downed || s.vehicle || !s.ai || !L || L.ammo + L.reserve <= 0) continue;
      const d = Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z);
      if (d > SF_STANDOFF || d < 18 || d > L.def.range) continue;
      const k = 1 - (v.def.half[2] + 1) / d;
      if (!g.physics.losClear(s.pos.x, s.pos.y + 1.5, s.pos.z, s.pos.x + (v.pos.x - s.pos.x) * k, s.pos.y + 1.5 + (y - s.pos.y - 1.5) * k, s.pos.z + (v.pos.z - s.pos.z) * k)) continue;
      s.ai.siegeUntil = s.ai.siegeFirst = time + 1.5; s.ai.siegeX = v.pos.x; s.ai.siegeY = y; s.ai.siegeZ = v.pos.z;
      s.ai.hasGoal = false;
      if (!op.rocketT) { op.rocketT = time; this.stats.standoffs++; this.note(`${q.sfName}: rocket at ${op.label} from ${d.toFixed(0)} m`); }
    }
  }

  /** The vehicle most of the team is in, or null: where the team is, is where most of it is, not where one man was left sitting. */
  carried(q) {
    const S = this.fo.game.soldiers; let n = 0, best = null, bn = 0;
    for (let i = 0; i < q.count; i++) { const s = S[q.members[i]]; if (!s || !s.alive) continue; n++; if (!s.vehicle) continue; let k = 0; for (let j = 0; j < q.count; j++) { const o = S[q.members[j]]; if (o && o.alive && o.vehicle === s.vehicle) k++; } if (k > bn) { bn = k; best = s.vehicle; } }
    return bn * 2 > n ? best : null;
  }

  /** The vehicle anyone of the team is in, or null. */
  aboard(q) {
    const g = this.fo.game;
    for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && s.alive && s.vehicle) return s.vehicle; }
    return null;
  }

  /**
   * The helicopter booked for the team: true while it is still on the job. Once the last man is out (or it is lost before it
   * came) the team goes on from where it stands; far off still (forced down on the way, or never fetched) it gets one more, and
   * without one it is over.
   */
  riding(q, op, time, dist) {
    if (op.heli < 0) return false;
    const ride = this.aboard(q);
    this.steer(q, op, ride, time);
    // The target has moved on: the drop follows it (until the helicopter is nearly there).
    if (Math.hypot(op.x - op.planX, op.z - op.planZ) > SF_REPLAN && !(op.flown && ride && Math.hypot(ride.pos.x - op.dropX, ride.pos.z - op.dropZ) < 200)) { this.route(q, op); this.redirect(q, op); }
    // Enemies where they are to get out: another side of the target once, else straight home with the helicopter.
    const pilot = this.fo.game.ai.orchestrator.manifests[op.heli];
    if (op.flown && ride && ride.id === op.heli && ride.altitude > 5 && (pilot.waved || this.fo.game.ai.board.strengthNear(q.team, op.dropX, op.dropZ, 160, time, 30) >= 3)) {
      if (!op.hotLz) { op.hotLz = 1; pilot.waved = false; this.stats.hotLz++; this.route(q, op, Math.atan2(op.dropX - op.x, op.dropZ - op.z)); this.redirect(q, op); this.note(`${q.sfName}: enemies at the landing zone, another one`); }
      else if (op.hotLz === 1 && Math.hypot(ride.pos.x - op.dropX, ride.pos.z - op.dropZ) < 500) {
        op.hotLz = 2; op.stage = SfStage.FINISHING; op.stageT = time; op.bestD = 1e9; op.bestT = time; op.stalled = 'every landing zone was watched'; this.stats.blocked++; this.exfil(q, op);
        const man = this.fo.game.ai.orchestrator.manifests[op.heli];
        if (op.exX !== undefined) { man.dropX = man.dismountX = op.exX; man.dropZ = man.dismountZ = op.exZ; }
        this.note(`${q.sfName}: no quiet landing zone at ${op.label} — home`); return true;
      }
    }
    if (ride && ride.id === op.heli) {
      // (forced down on the way: everybody out, not the last two sitting in a wreck)
      const M = this.fo.game.ai.orchestrator.manifests[op.heli];
      // (nor those who were in when it gave the job up and went home without the rest)
      if (ride.altitude < 1.5 && ((op.flown && (M.mode === VMode.PARKED || M.mode === VMode.SERVICE)) || (M.insertSquad !== q.id && M.mode !== VMode.BOARDING))) {
        for (let i = 0; i < q.count; i++) { const s = this.fo.game.soldiers[q.members[i]]; if (s.alive && s.vehicle === ride) ride.exit(s); }
      } else { if (ride.altitude > 5) op.flown = true; op.outT = undefined; return true; }
    }
    if (op.outT === undefined) op.outT = time;
    // (it has to fly out to them first, at some 20 m/s, and they have to get in)
    const V = this.fo.game.vehicles.list[op.heli], out = time - op.outT;
    if (op.flown ? out < 3 : V.alive && time - op.heliT < op.liftWait && ((this.fo.game.ai.orchestrator.manifests[op.heli].insertSquad === q.id && (q.vehicle === op.heli || q.order === Order.AIRLIFT)) || time - op.heliT < 8)) return true;
    this.releaseLift(q, op);
    op.stageT = time; op.bestD = 1e9; op.bestT = time; op.locD0 = undefined; op.outT = undefined; op.flown = false;
    const far = dist > SF_WALK * 1.5;
    // (from here on foot: it used to walk back half a kilometre to a carrier that had room)
    if (!far) { op.down = true; q.noLiftUntil = time + 300; }
    if (far && !(op.rides > 1) && this.book(q, op, time, this.fo.game.ai.commanders[q.team])) { this.note(`${q.sfName}: down ${dist.toFixed(0)} m short, another helicopter is coming`); return true; }
    if (far) { op.stage = SfStage.FINISHING; op.stalled = 'no lift to the target'; }
    this.note(`${q.sfName}: on the ground, ${dist.toFixed(0)} m to go${far ? ' — called off' : ''}`);
    return false;
  }

  /** Asks to be fetched, as far off as a helicopter brought them, and again when a call has lapsed. True: one is on its way. */
  callPickup(q, op, time) {
    const g = this.fo.game, m = op.exMsg, L = q.leader >= 0 ? g.soldiers[q.leader] : null;
    if (m && m.id === op.exMsgId && m.state === MsgState.CLAIMED) return true;
    if ((m && m.id === op.exMsgId && m.state === MsgState.OPEN && m.expires > time) || time - (op.exAskT ?? -1e3) < 15 || !L || !L.alive || L.vehicle) return false;
    op.exAskT = time;
    op.exMsg = g.ai.radio.publish(RadioType.EXTRACT_REQUEST, q.team, L.id, q.id, L.pos.x, L.pos.y, L.pos.z, -1, 4, time);
    op.exMsgId = op.exMsg ? op.exMsg.id : -1;
    if (op.exMsg) { op.exMsg.reach = SF_REACH_LIFT; this.stats.pickupCalls++; }
    return false;
  }

  /** In the air, there or home, or the landing zone changed: the way is planned from where it is, by what is known now. */
  steer(q, op, ride, time) {
    if (!ride || ride.id !== op.heli || ride.altitude <= 5) return;
    const man = this.fo.game.ai.orchestrator.manifests[op.heli];
    if (man.insertSquad === q.id && man.mode === VMode.TRANSIT && (!man.way || man.wayX !== man.dismountX || man.wayZ !== man.dismountZ || time - man.wayT > SF_REWAY)) this.planWay(q, op, ride, man, time);
  }

  /** Round the enemies and the air defence known of, not over them. */
  planWay(q, op, ride, man, time) {
    const F = (this.flight || (this.flight = new FlightPlan(this.fo.game))).from(q.team, ride.pos.x, ride.pos.z, op.x, op.z);
    // (the way it is on is kept unless the new one is plainly better: every new sighting turned it round, for minutes over the enemy)
    man.wayT = time;
    if (man.way && man.wayX === man.dismountX && man.wayZ === man.dismountZ && F.cost(man.dismountX, man.dismountZ) > F.costOf(man.way, ride.pos.x, ride.pos.z) * SF_WAY_KEEP) return;
    man.way = F.way(man.dismountX, man.dismountZ); man.wayX = man.dismountX; man.wayZ = man.dismountZ; man.wayT = time;
  }

  /** The helicopter is told the drop point there is now. */
  redirect(q, op) {
    const man = this.fo.game.ai.orchestrator.manifests[op.heli], P = this._p;
    if (man.insertSquad !== q.id) return;
    P[0] = op.dropX; P[1] = op.dropZ;
    man.insertMethod = this.fo.game.ai.commanders[q.team].insertionFor(op.dropX, op.dropZ, false, true, P);
    man.dropX = op.dropX = P[0]; man.dropZ = op.dropZ = P[1];
    if (op.flown) { man.dismountX = man.dropX; man.dismountZ = man.dropZ; }   // (before that it is where it fetches them)
  }

  /**
   * Somebody else has dealt with the target before the team got there: the most important other one in reach (by air from where the
   * helicopter is, on foot from where the team is). False: there is none.
   */
  retask(q, op, time) {
    const g = this.fo.game, cmd = g.ai.commanders[q.team], air = op.heli >= 0, at = air && op.flown ? g.vehicles.list[op.heli].pos : null;
    const c = this.candidates(q, time, cmd, at ? at.x : q.cx, at ? at.z : q.cz, air ? SF_REACH_LIFT : SF_WALK)
      .find((k) => k.worth >= SF_BAR - 0.03 && !(k.vehicle !== undefined && k.vehicle === op.vehicle) && !(k.pow !== undefined && k.pow === op.pow)
        && !this.fo.squads.some((o) => o !== q && o.team === q.team && o.sfOp && Math.hypot(o.sfOp.x - k.x, o.sfOp.z - k.z) < 60)
        && (!g.nav.sameLandmass || g.nav.sameLandmass(air ? k.x : q.cx, air ? k.z : q.cz, k.x, k.z)));
    if (!c) return false;
    for (const k of TARGET_OF) op[k] = undefined;
    op.done = op.lost = false;
    Object.assign(op, c);
    op.kind = SF_TYPE_NAMES[c.type]; op.t = time;
    op.reason = `${c.label}: ${SF_REASON[c.type]}${c.why ? ` — ${c.why}` : ''} (importance ${(c.imp * 100).toFixed(0)} %, a new target on the way)`;
    if (c.type === SfType.ASSASSINATION) { this.lastAssassination[q.team] = time; this.tried.set(c.victim, time); }
    this.route(q, op);
    if (air) this.redirect(q, op);
    op.stage = SfStage.LOCATING; op.stageT = time; op.bestD = 1e9; op.bestT = time; this.stats.retasked++;
    this.note(`${q.sfName}: target gone before it got there, new one: ${op.kind} → ${op.label} (importance ${(op.imp * 100).toFixed(0)} %)`);
    return true;
  }

  /** Gives up a helicopter insertion that has not come: the seats and the aircraft are freed, the team walks. */
  releaseLift(q, op) {
    const orch = this.fo.game.ai.orchestrator;
    if (op.heli >= 0 && orch) {
      orch.cancelInsertion(op.heli, q.id);
      const man = orch.manifests[op.heli];
      if (man && man.insertSquad === q.id) { man.insertSquad = -1; man.squadId = -1; man.fieldPickup = false; }
    }
    if (q.vehicle === op.heli) q.vehicle = -1;
    if (q.order === Order.AIRLIFT) q.order = Order.MOVE;
    op.heli = -1;
  }

  /** Distance from the team to our nearest held flag. */
  homeDist(q) {
    let bd = 1e9;
    for (const f of this.fo.game.capture.flags) if (f.owner === q.team) bd = Math.min(bd, Math.hypot(f.x - q.cx, f.z - q.cz));
    return bd;
  }

  /**
   * Most concealed approach: of sixteen bearings round the target the one with the best cover (woods, buildings) and the fewest
   * eyes on it, at the last cover SF_NEAR m out and where the ride ends SF_DROP m out. `not`: a bearing (rad) already tried, a quarter
   * turn to either side of it left out.
   */
  route(q, op, not) {
    const g = this.fo.game, fol = g.ai.foliage, urb = g.ai.urban;
    this.watch(q.team, g.time);
    const cover = (x, z) => (fol ? fol.at(x, z) : 0) + (urb ? urb.at(x, z) * 0.8 : 0) - g.nav.watchedAt(q.team, x, z) * 0.12;
    const ok = (x, z) => g.map.terrain.inBounds(x, z, 10) && !g.nav.blocked(x, z) && (!g.nav.sameLandmass || g.nav.sameLandmass(op.x, op.z, x, z));
    const B = g.ai.board, up = op.flown && op.heli >= 0 ? g.vehicles.list[op.heli].pos : null, fly = !!up || Math.hypot(q.cx - op.x, q.cz - op.z) > SF_WALK;
    // By air: every landing zone by who is known near it and by what the flight there costs, round what is known on the way.
    const F = fly ? (this.flight || (this.flight = new FlightPlan(g))).from(q.team, up ? up.x : q.cx, up ? up.z : q.cz, op.x, op.z) : null;
    const heat = (x, z) => B.strengthNear(q.team, x, z, SF_LZ_R, g.time, 60) / SF_LZ_HOT * 1.5 + F.cost(x, z) / 1500;
    let best = -1e9;
    op.lzHeat = 0;
    op.routeX = op.planX = op.x; op.routeZ = op.planZ = op.z; op.dropX = undefined;
    for (let k = 0; k < 32; k++) {
      const r = k < 16 ? SF_DROP : SF_DROP_FAR; if (r === SF_DROP_FAR && !fly) break;
      const a = k * Math.PI / 8, x = op.x + Math.sin(a) * SF_NEAR, z = op.z + Math.cos(a) * SF_NEAR, dx = op.x + Math.sin(a) * r, dz = op.z + Math.cos(a) * r;
      if (!ok(x, z) || (not !== undefined && Math.cos(a - not) > 0.7)) continue;
      const out = ok(dx, dz); if (!out && r === SF_DROP_FAR) continue;
      const h = fly ? heat(out ? dx : x, out ? dz : z) : 0;
      const u = cover(x, z) + (out ? cover(dx, dz) : -0.5) - (fly ? h : Math.hypot(x - q.cx, z - q.cz) / 1500) - (r === SF_DROP_FAR ? 0.3 : 0);
      if (u > best) { best = u; op.routeX = x; op.routeZ = z; op.dropX = out ? dx : x; op.dropZ = out ? dz : z; op.lzHeat = fly ? B.strengthNear(q.team, op.dropX, op.dropZ, SF_LZ_R, g.time, 60) : 0; }
    }
    if (op.dropX === undefined) { op.dropX = op.routeX; op.dropZ = op.routeZ; }
    op.fly = fly; op.wayHeat = fly ? F.worst(op.dropX, op.dropZ) : 0;
    return true;
  }

  /** Where the team goes home to: the nearest flag of ours nobody of the enemy is known to be at, not the one the way was blocked to. */
  exfil(q, op) {
    const g = this.fo.game, B = g.ai.board;
    let best = null, bs = 1e12;
    // (still in the helicopter: the flag it can fly to with least danger; the nearest lay beyond the target, and it flew home over that)
    const ride = this.aboard(q), F = ride && ride.id === op.heli && ride.altitude > 5
      ? (this.flight || (this.flight = new FlightPlan(g))).from(q.team, ride.pos.x, ride.pos.z, op.x, op.z) : null;
    for (const f of g.capture.flags) {
      if (f.owner !== q.team) continue;
      const d = (F ? F.cost(f.x, f.z) : Math.hypot(f.x - q.cx, f.z - q.cz)) + 80 * B.strengthNear(q.team, f.x, f.z, 150, g.time, 45) + (f.id === op.exSkip ? 600 : 0);
      if (d < bs) { bs = d; best = f; }
    }
    if (best) { op.exX = best.x; op.exZ = best.z; op.exFlag = best.id; }
  }

  home(q, x, z) {
    const g = this.fo.game;
    for (const f of g.capture.flags) if (f.owner === q.team && (f.x - x) ** 2 + (f.z - z) ** 2 < 90 * 90) return true;
    // (anywhere inside the walls of their own base, or right outside them: set down on its pads they were still "in the field", and called the next helicopter)
    const b = BASES.find((k) => k.team === q.team), u = b ? (x - b.x) * b.inland : 1e9;
    return u > BASE.coast && u < BASE.wall + 100 && Math.abs(z - b.z) < BASE.halfLength;
  }

  /** On entering a stage. */
  enter(q, op, time) {
    const g = this.fo.game, L = q.leader >= 0 ? g.soldiers[q.leader] : null, sig = this.fo.signals, RL = g.radioLog;
    switch (op.stage) {
      case SfStage.ASSEMBLING:
        // Kit check at the HQ: magazines topped up before going out.
        for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive && this.home(q, s.pos.x, s.pos.z)) for (const w of s.weapons) if (w.reserve !== Infinity) w.reserve = Math.max(w.reserve, w.def.reserve); }
        break;
      case SfStage.REQUEST_INTEL: {
        // Eyes needed: an observation point 250 m short of the target, and a request to the side's recon — the
        // nearest free sniper / scout within 900 m is offered an overwatch post on the target area.
        const yaw = Math.atan2(q.cx - op.x, q.cz - op.z);
        op.obsX = op.x + Math.sin(yaw) * 250; op.obsZ = op.z + Math.cos(yaw) * 250;
        this.requestEyes(q, op, time);
        if (RL && L) RL.push(3, q.team, q.sfName, `HQ, need eyes on ${op.label}. Over.`, false);
        break;
      }
      case SfStage.INDEPTH_PLANNING: {
        // Entry: of three bearings around the approach (±40°), the most concealed one at 45 m from the target.
        const fol = g.ai.foliage, urb = g.ai.urban, base = Math.atan2((op.routeX ?? q.cx) - op.x, (op.routeZ ?? q.cz) - op.z);
        let bu = -1e9;
        for (const da of [0, 0.7, -0.7]) {
          const a = base + da, x = op.x + Math.sin(a) * 45, z = op.z + Math.cos(a) * 45;
          if (g.nav.blocked(x, z)) continue;
          const u = (fol ? fol.at(x, z) : 0) + (urb ? urb.at(x, z) : 0) - g.ai.board.strengthNear(q.team, x, z, 30, time, 20) * 0.4;
          if (u > bu) { bu = u; op.entryX = x; op.entryZ = z; }
        }
        if (op.entryX === undefined) { op.entryX = op.x; op.entryZ = op.z; }
        break;
      }
      case SfStage.CONSIDERING:
        if (L && L.alive) sig.smoke(L, L.pos.x + Math.sin(Math.atan2(op.x - L.pos.x, op.z - L.pos.z)) * 12, L.pos.z + Math.cos(Math.atan2(op.x - L.pos.x, op.z - L.pos.z)) * 12, 'white');
        break;
      case SfStage.REPLANNING:
        // Compromised but viable: go loud — a red-smoke mark and an air strike request on the target.
        if (!op.lost && L && L.alive) { sig.smoke(L, op.x, op.z, 'red'); g.ai.radio.publish(RadioType.CAS_REQUEST, q.team, L.id, q.id, op.x, g.map.terrain.height(op.x, op.z), op.z, -1, 3, time); }
        break;
      case SfStage.EXTRACTING:
        if (L && L.alive) sig.smoke(L, L.pos.x, L.pos.z, 'green');
        this.callPickup(q, op, time);
        break;
    }
  }

  /** Prioritized subrole support: the nearest free sniper (else scout / marksman) watches the target area. */
  requestEyes(q, op, time) {
    const g = this.fo.game, D = this.fo.duty;
    let best = null, bd = 900 * 900;
    for (const s of g.soldiers) {
      if (!s.alive || s.isPlayer || s.vehicle || s.team !== q.team || s.squad === q || !(s.role === 12 || s.role === 6 || s.role === 9) || D.active(s.id, time)) continue;
      const d = (s.pos.x - op.x) ** 2 + (s.pos.z - op.z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    if (!best) return;
    const yaw = Math.atan2(best.pos.x - op.x, best.pos.z - op.z), x = op.x + Math.sin(yaw) * 300, z = op.z + Math.cos(yaw) * 300;
    D.offer(best.id, 0, x, z, 0.8, time + 90, 1, 1, 0.9, 1, best.rifle.ammo + best.rifle.reserve > 0 ? 1 : 0);
    D.look[best.id] = Math.atan2(op.x - x, op.z - z); D.stance[best.id] = 2; D.fire[best.id] = 1; D.r[best.id] = 4;
    op.support = best.id; this.stats.eyesRequested++;
  }

  /** Each tick: orders for the stage. */
  act(q, op, time, dist, tgtV, victim) {
    const g = this.fo.game;
    const go = (x, z, r, order = Order.MOVE) => { q.order = order; q.destX = x; q.destZ = z; q.destR = r; q.axisDone = true; };
    // Weapons tight wherever it must not be seen (a man fired at, or face to face with one, still shoots back).
    q.holdFireUntil = SF_QUIET.includes(op.stage) && op.stage !== SfStage.CONSIDERING ? time + 3 : 0;
    if (op.type === SfType.DESTRUCTION && tgtV && tgtV.alive && !op.charge && tgtV.def.armor !== 'heavy' && op.heli < 0
      && (op.stage === SfStage.REPLANNING || op.stage === SfStage.EXECUTING || op.stage === SfStage.LOCATING || op.stage === SfStage.IDENTIFYING_PARAMETERS)) this.standoff(q, op, time, tgtV);
    switch (op.stage) {
      case SfStage.PLANNING: case SfStage.RESEARCH: case SfStage.ONSITE_CONTEMPLATING: case SfStage.INDEPTH_PLANNING: q.holdFireUntil = time + 3; break;
      case SfStage.ASSEMBLING: { const L = q.leader >= 0 && op.heli < 0 ? g.soldiers[q.leader] : null; if (L) go(L.pos.x, L.pos.z, 12); break; }
      case SfStage.REQUEST_INTEL: go(op.obsX, op.obsZ, 25); q.holdFireUntil = time + 3; break;
      case SfStage.LOCATING: {
        if (this.riding(q, op, time, dist) || op.stage !== SfStage.LOCATING) break;
        // To where a ride has to stop first (a carrier of ours may take the team that far, alone), the rest on foot.
        if (!op.down && (q.vehicle >= 0 || dist > SF_DROP + 250) && Math.hypot(q.cx - op.dropX, q.cz - op.dropZ) > 60) { go(op.dropX, op.dropZ, 25); break; }
        op.down = true;
        go(op.routeX, op.routeZ, 25); if (Math.hypot(q.cx - op.routeX, q.cz - op.routeZ) < 40) op.inserted = true; break;
      }
      case SfStage.IDENTIFYING_PARAMETERS: {
        // Stalk in through the chosen entry, fire held, confirming the target.
        const atEntry = Math.hypot(q.cx - op.entryX, q.cz - op.entryZ) < 15;
        if (atEntry) op.entered = true;
        if (op.entered) go(op.x, op.z, 15); else go(op.entryX, op.entryZ, 10);
        q.holdFireUntil = time + 3;
        break;
      }
      // Going loud: straight at the target, weapons free (a MOVE to the point — the squad attack planner would stop at
      // an assembly area short of it).
      case SfStage.REPLANNING: if (!op.lost) go(op.x, op.z, 10); break;
      case SfStage.EXECUTING: this.execute(q, op, time, dist, tgtV, victim); break;
      case SfStage.CONSIDERING: case SfStage.FINISHING: case SfStage.RETREATING: case SfStage.EXTRACTING: {
        const F = op.exX !== undefined && g.capture.flags.find((f) => f.id === op.exFlag);
        if (!F || F.owner !== q.team) this.exfil(q, op);
        if (op.heli >= 0) { const ride = this.aboard(q); if (ride) { this.steer(q, op, ride, time); break; } this.releaseLift(q, op); }
        // (a helicopter has said it is coming: they stay where it was called to)
        if (op.stage === SfStage.EXTRACTING && this.carried(q)) break;
        if (op.stage === SfStage.EXTRACTING && this.callPickup(q, op, time)) go(op.exMsg.x, op.exMsg.z, 20, Order.HOLD);
        else if (op.exX !== undefined) go(op.exX, op.exZ, 30);
        break;
      }
      case SfStage.HOLDING: {
        // Break line of sight into the densest cover within 90 m and lie low until the sweep passes.
        const fol = g.ai.foliage, urb = g.ai.urban;
        let bx = q.cx, bz = q.cz, bu = -1;
        for (let k = 0; k < 12; k++) {
          const a = k * Math.PI / 6, x = q.cx + Math.sin(a) * 90, z = q.cz + Math.cos(a) * 90;
          if (g.nav.blocked(x, z)) continue;
          const u = (fol ? fol.at(x, z) : 0) + (urb ? urb.at(x, z) : 0) - g.ai.board.strengthNear(q.team, x, z, 60, time, 10) * 0.3;
          if (u > bu) { bu = u; bx = x; bz = z; }
        }
        go(bx, bz, 10); q.holdFireUntil = time + 3;
        break;
      }
    }
  }

  execute(q, op, time, dist, tgtV, victim) {
    const g = this.fo.game;
    const near = (x, z, r) => { for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && s.alive && Math.hypot(s.pos.x - x, s.pos.z - z) < r) return s; } return null; };
    switch (op.type) {
      case SfType.DESTRUCTION: {
        q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 10;
        // One man sets the charge by hand, beside the hull for SF_PLANT s; then everybody leaves and the fuse does the rest.
        const s = tgtV && tgtV.alive && !op.charge ? near(tgtV.pos.x, tgtV.pos.z, SF_PLANT_R + tgtV.def.half[2] * 0.5) : null;
        if (!s || s.downed) { op.plantT = undefined; break; }
        if (op.plantT === undefined) op.plantT = time;
        if (time - op.plantT < SF_PLANT) break;
        op.charge = true; this.stats.charges++;
        this.charges.push({ v: tgtV, by: s, at: time + SF_FUSE, q, op });
        this.note(`${q.sfName}: charge set on ${op.label}, ${SF_FUSE} s`);
        break;
      }
      case SfType.POW_RESCUE: q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 8; break; // freed in field-ops _powFreedom
      case SfType.ASSASSINATION:
        q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 25;
        if (victim) for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive) s.vengeTarget = victim.id; }
        break;
      case SfType.CAPTURE: q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 8; break;
      case SfType.VEHICLE_CAPTURE: {
        if (tgtV && tgtV.alive && (!tgtV.occupied || tgtV.team === q.team)) {
          const s = near(tgtV.pos.x, tgtV.pos.z, 8);
          if (s && !tgtV.seats[0] && !s.vehicle) tgtV.enter(s, 0);
          if (tgtV.seats[0] && tgtV.seats[0].team === q.team) {
            // Stolen: the crew drives it back to friendly lines.
            let best = null, bd = 1e12;
            for (const f of g.capture.flags) if (f.owner === q.team) { const d = (f.x - tgtV.pos.x) ** 2 + (f.z - tgtV.pos.z) ** 2; if (d < bd) { bd = d; best = f; } }
            if (best) tgtV.sfDrive = { x: best.x, z: best.z };
          }
        }
        q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 8;
        break;
      }
      case SfType.AMBUSH: {
        // Mines on the road ahead, then a crossfire with fire held until the vehicle is in the kill zone.
        if (!op.mined) { op.mined = true; for (let k = -1; k <= 1; k++) this.fo._layMine(q.team, op.x + k * 3, op.z + k * 2, 1); }
        q.order = Order.HOLD; q.destX = op.x; q.destZ = op.z; q.destR = 25;
        // Whichever of their unarmoured vehicles comes along first is the one.
        if (!op.sprung) for (const v of g.vehicles.list) {
          if (!v.alive || !v.occupied || v.team === q.team || v.isAircraft || v.def.static || v.def.armor === 'heavy' || Math.hypot(v.pos.x - op.x, v.pos.z - op.z) > 45) continue;
          op.sprung = time; op.vehicle = v.id; this.note(`${q.sfName}: ambush sprung on a ${v.def.label}`); break;
        }
        if (!op.sprung) q.holdFireUntil = time + 3;
        break;
      }
      case SfType.RAID: {
        const c = this.fo.checkpoints && this.fo.checkpoints.find((k) => k.id === op.checkpoint);
        q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 10;
        if (c && !c.dead && near(c.x, c.z, 12) && this.fo.demolishCheckpoint) { this.fo.demolishCheckpoint(c, 'SF raid'); op.done = true; this.struck(q, op); }
        break;
      }
      case SfType.SIEGE:
        // Interdiction from 200 m: cut the site off from relief, harass whatever comes and goes.
        q.order = Order.HOLD; q.destX = op.x + Math.sin(op.t) * 200; q.destZ = op.z + Math.cos(op.t) * 200; q.destR = 25;
        if (!op.siegeT) op.siegeT = time;
        break;
    }
  }

  end(q, time, why, aborted) {
    const g = this.fo.game, op = q.sfOp;
    // Success is the target dealt with by the team itself and somebody back to tell of it; anything else has failed, however tidily it ended.
    const won = !!op && !!op.struck && q.alive > 0;
    if (won) { this.stats.completed++; if (this.home(q, q.cx, q.cz)) this.stats.homeAfter++; } else this.stats.aborted++;
    if (g.learning && op) g.learning.opClosed(q.team, op, won ? 0 : 1); // SUCCEEDED / FAILED
    for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.vengeTarget >= 0) s.vengeTarget = -1; }
    if (op && op.vehicle !== undefined) { const v = g.vehicles.list[op.vehicle]; if (v) v.sfDrive = null; }
    this.note(`${q.sfName}: ${op ? SF_TYPE_NAMES[op.type] : 'operation'} finished — ${why}; ${X_STATUS_NAMES[XStatus.FINISHED]}, back on HQ standby`);
    if (op) {
      op.status = XStatus.FINISHED;
      const r = this.recordOf(q, op);
      r.outcome = `${won ? 'DONE' : 'FAILED'}: ${why}`; void aborted; r.endedAt = time;
      this.history.push(r); if (this.history.length > 16) this.history.shift();
    }
    this.unbundle(q, op);
    q.sfOp = null; q.sfStatus = XStatus.STANDBY; q.held = `${q.sfName} on HQ standby`; q.holdFireUntil = 0; q.quiet = false; q.sfWaitT = 0;
    // Back to HQ to rest and refit before the next one (two minutes).
    q.sfT = this.fo.game.time + 120;
    const bf = g.capture.flags.find((f) => f.base && f.owner === q.team) || null;
    if (bf) { q.order = Order.MOVE; q.destX = bf.x; q.destZ = bf.z; q.destR = 30; q.planTime = -100; }
    void time;
  }

  /** The special operation as the operations panel shows it (op-records.ts structure). */
  recordOf(q, op) {
    const g = this.fo.game, list = g.vehicles.list, roles = new Set(), vtypes = [];
    let people = 0, nveh = 0;
    for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive) { people++; roles.add(s.role); } }
    const addV = (v) => { if (!v || !v.alive) return; nveh++; const l = v.def.label || v.def.type; if (vtypes.indexOf(l) < 0) vtypes.push(l); };
    if (op.heli >= 0) addV(list[op.heli]);
    if (q.vehicle >= 0) addV(list[q.vehicle]);
    if (op.type === SfType.VEHICLE_CAPTURE && op.vehicle !== undefined && list[op.vehicle] && list[op.vehicle].occupied && list[op.vehicle].team === q.team) addV(list[op.vehicle]);
    if (op.support >= 0 && g.soldiers[op.support] && g.soldiers[op.support].alive) { people++; roles.add(g.soldiers[op.support].role); }
    // JOINT: a standard operation of ours on the same area.
    const cmd = g.ai.commanders[q.team];
    let joint = 'none';
    if (cmd) for (const o of cmd.ops) if (o.active && Math.hypot(o.tx - op.x, o.tz - op.z) < 300) { joint = `OPERATION ${o.name}`; break; }
    const stages = [], fallbacks = [];
    // Stages before the current one are done (or were not needed: no intel request when the picture is clear).
    const top = op.stage < SF_MAIN_STAGES ? op.stage : op.lastMain ?? 0;
    for (let k = 0; k < SF_MAIN_STAGES; k++) stages.push({ name: SF_STAGE_NAMES[k], pct: k < top ? 1 : op.pct[k] });
    for (let k = SF_MAIN_STAGES; k < SF_STAGE_COUNT; k++) fallbacks.push({ name: SF_STAGE_NAMES[k], pct: op.pct[k] });
    let sup = 0;
    if (cmd && cmd.fireSupportAvailable && cmd.fireSupportAvailable()) sup |= Sup.ARTILLERY;
    if (list.some((v) => v.alive && v.occupied && v.team === q.team && (v.def.type === 'attackheli' || v.def.type === 'gunship' || v.def.type === 'strikejet' || v.def.type === 'lightattack'))) sup |= Sup.AIR;
    if (g.ai.orchestrator.idleTransport && g.ai.orchestrator.idleTransport(q.team) >= 0) sup |= Sup.EXTRACTION;
    const urgent = op.type === SfType.POW_RESCUE || op.type === SfType.AMBUSH;
    const transport = op.heli >= 0 ? SfTransport.ADV_AIR : q.vehicle >= 0 ? SfTransport.ADV_GROUND : SfTransport.FOOT;
    return {
      family: 'special', key: `x${q.team}:${op.id}`, id: op.id, name: `OPERATION ${op.name}`, team: q.team, importance: op.imp,
      status: X_STATUS_NAMES[op.status ?? XStatus.INDEPTH_PLANNING], stage: op.waitSlot >= 0 ? `planning (standing by for ${TIME_SLOT_NAMES[op.waitSlot]})` : SF_STAGE_NAMES[op.stage],
      stages, fallbacks, team_name: q.sfName, squads: 1, vehicles: nveh, vehicleTypes: vtypes, roles: roleNames(roles), participants: people, joint,
      reason: op.reason, prioRoles: roleNames(SF_PRIO_ROLES[op.type]), prioVehicles: SF_PRIO_VEH[op.type].map((a) => ARCHETYPE_NAMES[a]),
      time: TIME_SLOT_NAMES[op.slot], weather: WEATHER_NAMES[op.weather], medium: MEDIUM_NAMES[mediumOf(op.dist0 || 0)],
      style: STYLE_NAMES[sfStyle(op.type, op.stage, urgent)], behavior: BEHAVIOR_NAMES[sfBehavior(op.type)], transport: SF_TRANSPORT_NAMES[transport],
      type: SF_TYPE_NAMES[op.type], supports: supportNames(sup), area: op.label,
      fallback: FALLBACK_NAMES[op.stage === SfStage.EXTRACTING ? Fallback.EXTRACTION : op.stage === SfStage.RETREATING ? Fallback.RETREAT : op.stage === SfStage.REPLANNING ? Fallback.CHANGE : op.stage === SfStage.HOLDING ? Fallback.ADAPT : op.fallbackPlan],
      age: g.time - op.since,
    };
  }

  /** Every special operation of a side for the panel: running, then the last finished. */
  records(team, out) {
    const time = this.fo.game.time;
    for (const q of this.fo.squads) if (q.team === team && q.sfOp) out.push(this.recordOf(q, q.sfOp));
    for (let i = this.history.length - 1; i >= 0; i--) { const r = this.history[i]; if (r.team !== team) continue; r.endedAgo = time - r.endedAt; out.push(r); }
    return out;
  }

  report() {
    return { ...this.stats, byType: Object.fromEntries(SF_TYPE_NAMES.map((n, i) => [n, this.stats.byType[i]])),
      phases: Object.fromEntries(SF_STAGE_NAMES.map((n, i) => [n, this.stats.stages[i]]).filter((e) => e[1])),
      teams: this.fo.squads.filter((q) => q.sfName).map((q) => q.held), log: this.log.slice(-10) };
  }
}
