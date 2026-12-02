import { LogMode, Support, SUPPORT_NAMES, DANGER_ESCALATE, dangerMemory, supportFactors, LogType } from '../ai/operations.ts';
import {
  LogKind, LOG_KIND_NAMES, LogStage, LOG_STAGE_NAMES, LOG_STAGE_COUNT, LOG_MAIN_STAGES, LOG_STATUS_OF, LOG_PRIO_ROLES, LOG_PRIO_VEH, LogTransport,
  LOG_TRANSPORT_NAMES, XStatus, X_STATUS_NAMES, TIME_SLOT_NAMES, WEATHER_NAMES, MEDIUM_NAMES, STYLE_NAMES, FALLBACK_NAMES, Fallback, Sup,
  codename, logStyle, mediumOf, roleNames, supportNames, timeSlotOf, weatherOf,
} from '../ai/op-records.ts';
import { ARCHETYPE_NAMES, MsgState, RadioType } from '../ai/types.ts';

const MAX_LOG_OPS = 48;
/** Supporting-factor escalation uses the Milestone-4 logistic types; map each kind onto the nearest one. */
const SUPPORT_TYPE = [LogType.FLAG_DELIVERY, LogType.COMBAT_RESUPPLY, LogType.POW_TRANSFER, LogType.POW_TRANSFER, LogType.MEDEVAC, LogType.MEDEVAC];
const MED = ['standing by', 'outbound', 'loading', 'inbound'];

/**
 * Logistic operations: six types, read from what the trucks, ambulances, transport helicopters and prisoner escorts
 * are actually doing (no separate scripted runs):
 *  - Flag Supply Delivery: an OST run from the HQ to a flag / checkpoint location's Bay 2;
 *  - Critical Squad Resupply: a CST / AT-CST answering a squad's resupply call, a helicopter sling-dropping crates
 *    to it, or a helicopter restocking a supply truck in the field from a level hover (Air Drop);
 *  - POW Extraction: a prisoner walked from where he was taken to the nearest holding point (interrogation);
 *  - POW Relocation: from a forward holding point on to a rear POW camp / the HQ;
 *  - MEDEVAC: a Linza run to casualties and back to an aid station;
 *  - Medical Relocation: casualties diverted from a threatened forward aid station to the rear HQ hospital.
 * Stages (planning, assembling, locating, executing, finishing) and fallbacks (holding, retreating, extracting,
 * replanning) come from the ground: loading, distance covered, offloading, stopped under fire, turning back, the
 * vehicle lost with its crew walking out, the destination changing. A corridor whose danger memory rises above 4
 * (or a convoy hit) makes it an OPERATIONAL_MISSION: a theater slot and its supporting factors (armoured escort on
 * the ground net, an air-strike ticket, a smoke screen).
 */
/** A logistic vehicle run with no progress toward its destination for this long is handed back (s). */
const LOG_STALL = 150;

export class LogisticOps {
  constructor(game) {
    this.game = game;
    this.ops = [];
    for (let i = 0; i < MAX_LOG_OPS; i++) this.ops.push({ active: false, pct: new Float32Array(LOG_STAGE_COUNT) });
    this.nextId = 1;
    this.slots = [0, 0];
    this.stats = { opened: new Array(6).fill(0), escalated: new Array(6).fill(0), ambushEscalations: 0, closed: 0, finished: 0, failed: 0, maxDanger: 0,
      supports: [0, 0, 0, 0], fallbacks: { holding: 0, retreating: 0, extracting: 0, replanning: 0 } };
    this.history = [];
    this.log = [];
    this._t = 0;
  }

  note(t) { this.log.push(`t${this.game.time.toFixed(0)} ${t}`); if (this.log.length > 80) this.log.shift(); }

  find(key) { for (const o of this.ops) if (o.active && o.key === key) return o; return null; }

  /** Opens (or refreshes) the operation for `key`; returns it. */
  touch(key, kind, team, x1, z1, label, dest) {
    let o = this.find(key);
    if (o && o.kind !== kind) { this.finish(o, 'became a different operation'); o = null; }
    if (!o) {
      o = this.ops.find((k) => !k.active);
      if (!o) return null;
      const g = this.game, env = g.environment;
      Object.assign(o, { active: true, id: this.nextId++, kind, mode: LogMode.ROUTINE_DUTY, team, key, x0: x1, z0: z1, danger: 0, support: 0, start: g.time, escalated: 0,
        stage: LogStage.PLANNING, prevStage: -1, d0: 0, x1, z1, label, dest, vehicle: -1, people: [], reason: '', imp: 0.5, urgent: false, air: false,
        slot: env ? timeSlotOf(env.timeOfDay) : 2, weather: env ? weatherOf(env.weather) : 2, stillT: 0, awayT: 0, lastD: 1e9, outcome: '', lostT: -1, bestD: 1e9, bestT: g.time });
      o.pct.fill(0);
      o.name = codename(team, 2, o.id);
      this.stats.opened[kind]++;
    }
    if (Math.hypot(x1 - o.x1, z1 - o.z1) > 80 && o.stage >= LogStage.LOCATING) { o.replanT = this.game.time; this.stats.fallbacks.replanning++; o.pct[LogStage.REPLANNING] = 1; }
    o.x1 = x1; o.z1 = z1; o.seen = this.game.time; o.label = label; o.dest = dest;
    return o;
  }

  /** Sets the operation's stage and its completion. */
  stageOf(o, stage, pct) {
    if (o.stage !== stage) { if (o.stage < LOG_MAIN_STAGES && stage < LOG_MAIN_STAGES && stage > o.stage) for (let k = 0; k < stage; k++) o.pct[k] = 1; o.prevStage = o.stage; o.stage = stage; }
    o.pct[stage] = Math.max(0, Math.min(1, pct));
  }

  /** Danger memory along a corridor (max of 6 samples): what our side knows of the enemy plus frontline zones. */
  corridor(team, ax, az, bx, bz) {
    const g = this.game, B = g.ai.board, F = g.ai.frontline;
    let m = 0;
    for (let k = 0; k <= 5; k++) {
      const x = ax + (bx - ax) * (k / 5), z = az + (bz - az) * (k / 5);
      const d = dangerMemory(B ? B.strengthNear(team, x, z, 120, g.time, 30) : 0, F ? F.zoneAt(team, x, z) : 0);
      if (d > m) m = d;
    }
    return m;
  }

  /** Progress 0..1 from the start distance to the destination. */
  progress(o, x, z) {
    const d = Math.hypot(o.x1 - x, o.z1 - z);
    if (!(o.d0 > 0)) o.d0 = Math.max(1, d);
    return 1 - Math.min(1, d / o.d0);
  }

  update(dt) {
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 1;
    const g = this.game, time = g.time, FO = g.fieldOps, orch = g.ai && g.ai.orchestrator, L = g.logistics;
    if (!FO || !orch) return;
    const list = g.vehicles.list, M = FO.medical;
    // 1) Read what is happening.
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || !v.occupied || !v.driver || !v.driver.ai) continue;
      const man = orch.manifests[i], a = v.driver.ai;
      // Flag Supply Delivery: an OST run (orchestrator: 1 loading at the HQ, 2 to the location, 3 offloading, 4 home).
      if (v.def.type === 'ost' && man.logi > 0) {
        const loc = man.logiLoc, ex = this.find(`o${v.id}`);
        if (ex && ex.stage === LogStage.FINISHING && man.logi !== 4) this.finish(ex, 'delivered, back at the HQ', false);
        if (man.logi === 1 && !loc) continue; // (topping up at the HQ between runs)
        const o = this.touch(`o${v.id}`, LogKind.FLAG_SUPPLY, v.team, loc ? loc.bay2.x : v.spawn.x, loc ? loc.bay2.z : v.spawn.z, v.def.label, loc ? loc.name : 'HQ');
        if (!o) continue;
        o.vehicle = v.id; o.esc = man.escorts;
        if (loc) o.reason = `${loc.name} stock ${loc.current}/${loc.max} (${Math.round(100 * loc.current / Math.max(1, loc.max))} %), below 35 % — OST resupply from the HQ`;
        o.imp = 0.45 + 0.35 * (loc ? 1 - loc.current / Math.max(1, loc.max) : 0);
        if (man.logi === 1) this.stageOf(o, LogStage.ASSEMBLING, L ? L.crates(v) / Math.max(1, v.cratesMax) : 0.5);
        else if (man.logi === 2) this.stageOf(o, LogStage.LOCATING, this.progress(o, v.pos.x, v.pos.z));
        else if (man.logi === 3) this.stageOf(o, LogStage.EXECUTING, 1 - (L ? L.crates(v) / Math.max(1, v.cratesMax) : 0.5));
        else { if (o.stage !== LogStage.FINISHING) { o.hx = v.pos.x; o.hz = v.pos.z; } const h = Math.hypot(v.spawn.x - v.pos.x, v.spawn.z - v.pos.z), h0 = Math.max(1, Math.hypot(v.spawn.x - o.hx, v.spawn.z - o.hz)); this.stageOf(o, LogStage.FINISHING, 1 - h / h0); }
        this.fallback(o, v, a, time);
        continue;
      }
      // Critical Squad Resupply by truck: a CST / AT-CST holding a squad's resupply ticket.
      if ((v.def.type === 'supply' || v.def.type === 'atcst') && man.msg && man.msg.state === MsgState.CLAIMED && man.msg.claimedBy === v.id && (man.msg.type === RadioType.LOGISTICS_REQUEST)) {
        const m = man.msg, q = m.senderSquad >= 0 ? g.ai.squads.squads[m.senderSquad] : null;
        const o = this.touch(`c${v.id}:${m.id}`, LogKind.SQUAD_RESUPPLY, v.team, m.x, m.z, v.def.label, q && g.radioLog ? g.radioLog.squadName(q) : `grid ${this.grid(m.x, m.z)}`);
        if (!o) continue;
        o.vehicle = v.id; o.esc = man.escorts; o.urgent = !!(q && q.ammoAvg < 0.25);
        o.reason = `${q && g.radioLog ? g.radioLog.squadName(q) : 'a squad'} called for resupply${q ? ` (ammunition ${Math.round(100 * q.ammoAvg)} %)` : ''}`;
        o.imp = o.urgent ? 0.8 : 0.6;
        const d = Math.hypot(m.x - v.pos.x, m.z - v.pos.z);
        if (d > 30) this.stageOf(o, Math.abs(v.speed) < 1 && time - o.start < 10 ? LogStage.ASSEMBLING : LogStage.LOCATING, this.progress(o, v.pos.x, v.pos.z));
        else this.stageOf(o, LogStage.EXECUTING, Math.min(1, (time - (o.atT || (o.atT = time))) / 12));
        this.fallback(o, v, a, time);
        continue;
      }
      // Critical Squad Resupply by air: a sling-load drop, or a supply truck restocked from a level hover.
      if (v.isAircraft && v.supplyHover) {
        const hm = man.hoverMsg, truck = man.hoverTruck >= 0 ? list[man.hoverTruck] : null;
        const x = truck ? truck.pos.x : hm ? hm.x : v.pos.x, z = truck ? truck.pos.z : hm ? hm.z : v.pos.z;
        const o = this.touch(`h${v.id}`, LogKind.SQUAD_RESUPPLY, v.team, x, z, v.def.label, truck ? `${truck.def.label} ${truck.id}` : `grid ${this.grid(x, z)}`);
        if (!o) continue;
        o.vehicle = v.id; o.air = true; o.esc = null;
        o.reason = truck ? `${truck.def.label} ${truck.id} down to ${truck.crates}/${truck.cratesMax} crates far from home — restock from a level hover` : 'a squad far from any supply truck asked for ammunition — sling-load drop';
        o.imp = 0.6;
        const d = Math.hypot(x - v.pos.x, z - v.pos.z);
        if (d > 60) this.stageOf(o, LogStage.LOCATING, this.progress(o, v.pos.x, v.pos.z));
        else this.stageOf(o, LogStage.EXECUTING, truck ? truck.crates / Math.max(1, truck.cratesMax) : 0.5);
        continue;
      }
      // MEDEVAC / Medical Relocation: a Linza run.
      if (v.def.medical && v.medevac && v.medevac.state > 0) {
        const MV = v.medevac, reloc = !!MV.reloc;
        const o = this.touch(`${reloc ? 'mr' : 'm'}${v.id}`, reloc ? LogKind.MEDICAL_RELOCATION : LogKind.MEDEVAC, v.team, MV.x, MV.z, v.def.label,
          reloc ? MV.reloc.to : MV.state === 3 ? (MV.hName || 'aid station') : `casualties at ${this.grid(MV.x, MV.z)}`);
        if (!o) continue;
        o.vehicle = v.id; o.urgent = true; o.esc = null;
        o.reason = reloc ? `${MV.reloc.from} came under threat (${MV.reloc.why}) — casualties moved to ${MV.reloc.to}` : MV.why || 'casualties waiting';
        o.imp = reloc ? 0.78 : 0.82;
        const aboard = M ? M.litterSeats(v, false) : 0, free = M ? M.litterSeats(v, true) : 0;
        if (reloc) this.stageOf(o, Math.hypot(MV.x - v.pos.x, MV.z - v.pos.z) < 25 ? LogStage.EXECUTING : LogStage.LOCATING, this.progress(o, v.pos.x, v.pos.z));
        else if (MV.state === 1) this.stageOf(o, Math.abs(v.speed) < 1 && time - (MV.since || 0) < 6 ? LogStage.ASSEMBLING : LogStage.LOCATING, this.progress(o, v.pos.x, v.pos.z));
        else if (MV.state === 2) this.stageOf(o, LogStage.EXECUTING, aboard / Math.max(1, aboard + free));
        else { if (o.stage !== LogStage.FINISHING) { o.d0 = 0; } this.stageOf(o, LogStage.FINISHING, this.progress(o, v.pos.x, v.pos.z)); }
        this.fallback(o, v, a, time);
        continue;
      }
    }
    // POW Extraction / Relocation, in groups: prisoners being walked to the same holding point (same leg) form one
    // operation. One or two prisoners are routine escort duty, not an operation.
    const groups = this._pg || (this._pg = new Map());
    groups.clear();
    for (let s = 0; s < FO.escortOf.length; s++) {
      const p = FO.escortOf[s];
      if (p < 0) continue;
      const pw = g.soldiers[p], es = g.soldiers[s], dst = FO._delivery(pw);
      if (!dst || !es.alive) continue;
      const reloc = !!pw._leg2, k = `${es.team}:${reloc ? 'r' : 'e'}:${dst.name}`;
      let G = groups.get(k);
      if (!G) groups.set(k, (G = { team: es.team, reloc, dst, people: [], prisoners: [], near: 0, d: 0, cap: 0 }));
      G.people.push(s, p); G.prisoners.push(p);
      if (Math.hypot(es.pos.x - pw.pos.x, es.pos.z - pw.pos.z) < 6) G.near++;
      G.d += Math.hypot(dst.x - pw.pos.x, dst.z - pw.pos.z);
      G.cap += Math.hypot(FO.capX[p] - dst.x, FO.capZ[p] - dst.z);
    }
    for (const [k, G] of groups) {
      const n = G.prisoners.length;
      if (n < 3) continue; // routine escort duty
      const o = this.touch(`pg${k}`, G.reloc ? LogKind.POW_RELOCATION : LogKind.POW_EXTRACTION, G.team, G.dst.x, G.dst.z, `${n} prisoners`, G.dst.name);
      if (!o) continue;
      o.people = G.people; o.vehicle = -1; o.esc = null;
      o.reason = G.reloc ? `${n} prisoners interrogated at forward holding points — moved on to ${G.dst.name}`
        : `${n} prisoners taken on average ${Math.round(G.cap / n)} m from ${G.dst.name}, the nearest holding point`;
      o.imp = Math.min(0.7, (G.reloc ? 0.35 : 0.45) + 0.03 * n);
      const d = G.d / n;
      if (G.near < n * 0.6 && o.stage <= LogStage.ASSEMBLING) this.stageOf(o, LogStage.ASSEMBLING, G.near / n);
      else if (d > 30) { if (!(o.d0 > 0)) o.d0 = d; this.stageOf(o, LogStage.LOCATING, 1 - Math.min(1, d / o.d0)); }
      else this.stageOf(o, LogStage.EXECUTING, 1 - d / 30);
    }
    // 2) Escalate / close.
    this.slots[0] = 0; this.slots[1] = 0;
    for (const o of this.ops) {
      if (!o.active) continue;
      if (time - o.seen > 3) {
        // Gone: delivered and done, or lost (the vehicle destroyed: its crew walk out — extracting — and it failed).
        const v = o.vehicle >= 0 ? list[o.vehicle] : null;
        if (v && !v.alive) {
          if (o.lostT < 0) { o.lostT = time; this.stats.fallbacks.extracting++; o.stage = LogStage.EXTRACTING; o.pct[LogStage.EXTRACTING] = 0.5; }
          if (time - o.lostT < 20) { this.slots[o.team] += o.mode; continue; }
          this.finish(o, `${v.def.label} lost on the way`, true);
        } else this.finish(o, o.stage >= LogStage.EXECUTING ? 'delivered' : 'stood down', false);
        continue;
      }
      const v = o.vehicle >= 0 ? list[o.vehicle] : null;
      const ax = v ? v.pos.x : o.x0, az = v ? v.pos.z : o.z0;
      if (v && this.watchdog(o, v, orch, time)) continue;
      o.danger = this.corridor(o.team, ax, az, o.x1, o.z1);
      this.stats.maxDanger = Math.max(this.stats.maxDanger, o.danger);
      const man = v ? orch.manifests[v.id] : null;
      const ambushed = !!man && time - man.hitT < 3;
      // (prisoner transfers stay routine: a walking escort takes no theater slot and calls no armour)
      const walking = o.kind === LogKind.POW_EXTRACTION || o.kind === LogKind.POW_RELOCATION;
      if (o.mode === LogMode.ROUTINE_DUTY && !walking && (o.danger > DANGER_ESCALATE || ambushed)) {
        o.mode = LogMode.OPERATIONAL_MISSION; o.escalated = time; this.stats.escalated[o.kind]++;
        if (v) v.hazard = time + 20; // hazard flashers on: the convoy is in trouble
        if (ambushed) { this.stats.ambushEscalations++; o.danger = Math.max(o.danger, DANGER_ESCALATE + 0.5); }
        o.support = supportFactors(SUPPORT_TYPE[o.kind], o.danger, false);
        if (g.learning) g.learning.opLaunched(o.team, o, 6); // CmdCat.LOGISTICS_OP
        this.support(o, v, time, ambushed);
        this.note(`${LOG_KIND_NAMES[o.kind]} (${o.label}) → OPERATIONAL_MISSION: ${ambushed ? 'ambushed' : `corridor danger ${o.danger.toFixed(1)}`}; support ${SUPPORT_NAMES.filter((_, i) => o.support & (1 << i)).join(', ') || 'none'}`);
      } else if (o.mode === LogMode.OPERATIONAL_MISSION && o.danger <= DANGER_ESCALATE * 0.5 && time - o.escalated > 20) {
        o.mode = LogMode.ROUTINE_DUTY;
        if (g.learning) g.learning.opClosed(o.team, o, 0); // de-escalated: the mission got through
      }
      if (o.mode === LogMode.OPERATIONAL_MISSION) this.slots[o.team]++;
    }
  }

  /**
   * Fallbacks from the ground: stopped for 6 s on the way with danger about (holding), moving away from the
   * destination for 10 s on a hot corridor (retreating). Returns to the stage it was in when they clear.
   */
  fallback(o, v, a, time) {
    if (o.stage !== LogStage.LOCATING && o.stage !== LogStage.HOLDING && o.stage !== LogStage.RETREATING) return;
    const d = Math.hypot(o.x1 - v.pos.x, o.z1 - v.pos.z);
    const still = Math.abs(v.speed) < 0.5 && (o.danger > 3 || (a && a.holdVehicle));
    o.stillT = still ? o.stillT + 1 : 0;
    o.awayT = d > o.lastD + 2 && o.danger > DANGER_ESCALATE ? o.awayT + 1 : d < o.lastD - 2 ? 0 : o.awayT;
    o.lastD = d;
    if (o.awayT >= 10) { if (o.stage !== LogStage.RETREATING) this.stats.fallbacks.retreating++; o.stage = LogStage.RETREATING; o.pct[LogStage.RETREATING] = Math.min(1, o.awayT / 30); }
    else if (o.stillT >= 6) { if (o.stage !== LogStage.HOLDING) this.stats.fallbacks.holding++; o.stage = LogStage.HOLDING; o.pct[LogStage.HOLDING] = Math.min(1, o.stillT / 30); }
    else if (o.stage === LogStage.HOLDING || o.stage === LogStage.RETREATING) o.stage = LogStage.LOCATING;
  }

  /**
   * Watchdog: a vehicle run that has not got closer to its destination for 150 s (stuck on the way, holding or
   * retreating) is not left hanging. The job goes back: a resupply ticket is released for another truck to take, a
   * supply run turns for home, an air resupply gives up the hover; the operation closes as stalled.
   */
  watchdog(o, v, orch, time) {
    if (o.stage === LogStage.EXECUTING || o.stage === LogStage.FINISHING || o.kind === LogKind.MEDEVAC || o.kind === LogKind.MEDICAL_RELOCATION) { o.bestT = time; return false; }
    const d = Math.hypot(o.x1 - v.pos.x, o.z1 - v.pos.z);
    if (!(o.bestD < 1e9) || d < o.bestD - 10) { o.bestD = d; o.bestT = time; }
    if (time - (o.bestT ?? time) < LOG_STALL) return false;
    const man = orch.manifests[v.id];
    if (man && man.msg && man.msg.claimedBy === v.id && this.game.ai.radio && this.game.ai.radio.release) { this.game.ai.radio.release(man.msg, 'the truck is stuck on the way'); man.msg = null; }
    if (man && o.kind === LogKind.FLAG_SUPPLY && man.logi === 2) man.logi = 4;
    if (v.supplyHover) v.supplyHover = false;
    this.stats.watchdog = (this.stats.watchdog || 0) + 1;
    this.finish(o, `stalled: no progress for ${(time - o.bestT).toFixed(0)} s, job handed back`, true);
    return true;
  }

  finish(o, why, failed) {
    o.active = false; this.stats.closed++;
    if (failed) this.stats.failed++; else this.stats.finished++;
    if (!failed && o.stage >= LogStage.EXECUTING) { for (let k = 0; k < LOG_MAIN_STAGES; k++) o.pct[k] = 1; o.stage = LogStage.FINISHING; }
    const g = this.game;
    if (g.learning && o.mode === LogMode.OPERATIONAL_MISSION) g.learning.opClosed(o.team, o, failed ? 1 : 0);
    o.status = XStatus.FINISHED;
    const r = this.recordOf(o);
    r.outcome = `${failed ? 'FAILED' : 'DONE'}: ${why}`; r.endedAt = g.time;
    this.history.push(r); if (this.history.length > 16) this.history.shift();
  }

  grid(x, z) { const RL = this.game.radioLog; return RL ? RL.grid(x, z) : `${Math.round(x)},${Math.round(z)}`; }

  /** Supporting factors the mission can trigger itself; the escort request goes out on the ground vehicle net. */
  support(o, v, time, ambushed) {
    const g = this.game, FO = g.fieldOps, d = v && v.driver;
    if (o.support & Support.SMOKE_SCREEN && v) { FO.signals.smoke(d, v.pos.x, v.pos.z, 'white'); this.stats.supports[2]++; }
    if (o.support & Support.AIR_COVER) { if (g.ai.radio.publish(RadioType.CAS_REQUEST, o.team, d ? d.id : -1, -1, o.x1, 0, o.z1, -1, 2, time)) this.stats.supports[1]++; }
    if (o.support & Support.ARMORED_ESCORT) {
      this.stats.supports[0]++;
      const bus = g.ai.groundNet;
      if (bus) bus.send(bus.T.ESCORT_REQ, o.team, d ? d.id : -1, v ? v.id : -1, v ? v.pos.x : o.x0, v ? v.pos.z : o.z0, ambushed ? 3 : 2, time);
    }
    if (o.support & Support.ENGINEER_PLATOON) this.stats.supports[3]++;
  }

  /** Theater operation slots taken by operational logistic missions (the commander counts them in its load). */
  slotsFor(team) { return this.slots[team]; }

  /** The logistic operation as the operations panel shows it (op-records.ts structure). */
  recordOf(o) {
    const g = this.game, list = g.vehicles.list, roles = new Set(), vtypes = [];
    let people = 0, nveh = 0;
    const addV = (v) => {
      if (!v || !v.alive) return;
      nveh++;
      const l = v.def.label || v.def.type; if (vtypes.indexOf(l) < 0) vtypes.push(l);
      for (const s of v.seats) if (s && s.alive) { people++; roles.add(s.role); }
    };
    if (o.vehicle >= 0) addV(list[o.vehicle]);
    if (o.esc) for (const i of o.esc) addV(list[i]);
    for (const id of o.people || []) { const s = g.soldiers[id]; if (s && s.alive && !s.vehicle) { people++; if (s.team === o.team) roles.add(s.role); } }
    let joint = 'none';
    const cmd = g.ai.commanders[o.team];
    if (cmd) for (const op of cmd.ops) if (op.active && Math.hypot(op.tx - o.x1, op.tz - o.z1) < 300) { joint = `OPERATION ${op.name}`; break; }
    let sup = 0;
    if (o.support & Support.AIR_COVER) sup |= Sup.AIR;
    if (o.danger > DANGER_ESCALATE && cmd && cmd.fireSupportAvailable && cmd.fireSupportAvailable()) sup |= Sup.ARTILLERY;
    if (g.ai.orchestrator.idleTransport && g.ai.orchestrator.idleTransport(o.team) >= 0 && o.mode === LogMode.OPERATIONAL_MISSION) sup |= Sup.EXTRACTION;
    const stages = [], fallbacks = [];
    for (let k = 0; k < LOG_MAIN_STAGES; k++) stages.push({ name: LOG_STAGE_NAMES[k], pct: o.pct[k] });
    for (let k = LOG_MAIN_STAGES; k < LOG_STAGE_COUNT; k++) fallbacks.push({ name: LOG_STAGE_NAMES[k], pct: o.pct[k] });
    const medium = mediumOf(o.d0 || Math.hypot(o.x1 - o.x0, o.z1 - o.z0));
    const fb = o.stage === LogStage.EXTRACTING ? Fallback.EXTRACTION : o.stage === LogStage.RETREATING ? Fallback.RETREAT : o.stage === LogStage.HOLDING ? Fallback.ADAPT
      : o.stage === LogStage.REPLANNING || (o.replanT && g.time - o.replanT < 10) ? Fallback.CHANGE : o.air ? Fallback.CHANGE : o.danger > DANGER_ESCALATE ? Fallback.RETREAT : Fallback.ADAPT;
    return {
      family: 'logistic', key: `l${o.team}:${o.id}`, id: o.id, name: `OPERATION ${o.name}`, team: o.team,
      importance: Math.min(1, o.imp + (o.mode === LogMode.OPERATIONAL_MISSION ? 0.15 : 0)),
      status: X_STATUS_NAMES[o.status === XStatus.FINISHED ? XStatus.FINISHED : LOG_STATUS_OF[o.stage]], stage: LOG_STAGE_NAMES[o.stage] + (o.mode === LogMode.OPERATIONAL_MISSION ? ' · operational mission' : ''),
      stages, fallbacks, squads: 0, vehicles: nveh, vehicleTypes: vtypes, roles: roleNames(roles), participants: people, joint,
      reason: o.reason, prioRoles: roleNames(LOG_PRIO_ROLES[o.kind]), prioVehicles: LOG_PRIO_VEH[o.kind].map((a) => ARCHETYPE_NAMES[a]),
      time: TIME_SLOT_NAMES[o.slot], weather: WEATHER_NAMES[o.weather], medium: MEDIUM_NAMES[Math.min(1, medium)],
      style: STYLE_NAMES[logStyle(o.danger, o.urgent)], transport: LOG_TRANSPORT_NAMES[o.air ? LogTransport.AIR_DROP : LogTransport.CONVOY],
      type: LOG_KIND_NAMES[o.kind], supports: supportNames(sup), area: o.dest || 'specific spot', fallback: FALLBACK_NAMES[fb],
      age: g.time - o.start,
    };
  }

  /** Logistic needs waiting for a vehicle (an unclaimed stock alarm or resupply call): standby records. */
  pending(team, out) {
    const g = this.game, R = g.ai.radio, time = g.time;
    if (!R) return out;
    for (const m of R.messages) {
      if (m.state !== MsgState.OPEN || m.team !== team || m.expires < time) continue;
      if (m.type !== RadioType.LOGISTICS_RESUPPLY_NEEDED && m.type !== RadioType.LOGISTICS_REQUEST) continue;
      const flag = m.type === RadioType.LOGISTICS_RESUPPLY_NEEDED, env = g.environment;
      out.push({
        family: 'logistic', key: `lp${team}:${m.id}`, id: m.id, name: `REQUEST ${flag ? 'FLAG SUPPLY' : 'SQUAD RESUPPLY'} ${m.id}`, team, importance: Math.min(0.6, 0.25 + m.priority * 0.07),
        status: X_STATUS_NAMES[XStatus.STANDBY], stage: 'waiting for a vehicle', stages: LOG_STAGE_NAMES.slice(0, LOG_MAIN_STAGES).map((name) => ({ name, pct: 0 })),
        fallbacks: [], squads: 0, vehicles: 0, vehicleTypes: [], roles: [], participants: 0, joint: 'none',
        reason: `${flag ? 'stock alarm' : 'resupply call'} at ${this.grid(m.x, m.z)}, open ${Math.round(time - m.time)} s, no crewed supply vehicle has taken it yet`,
        prioRoles: roleNames(LOG_PRIO_ROLES[flag ? 0 : 1]), prioVehicles: LOG_PRIO_VEH[flag ? 0 : 1].map((a) => ARCHETYPE_NAMES[a]),
        time: TIME_SLOT_NAMES[env ? timeSlotOf(env.timeOfDay) : 2], weather: WEATHER_NAMES[env ? weatherOf(env.weather) : 2], medium: '—', style: '—', transport: LOG_TRANSPORT_NAMES[0],
        type: LOG_KIND_NAMES[flag ? 0 : 1], supports: ['None'], area: `grid ${this.grid(m.x, m.z)}`, fallback: FALLBACK_NAMES[Fallback.NONE], age: time - m.time,
      });
    }
    return out;
  }

  /** Every logistic operation of a side for the panel: running (and waiting), then the last finished. */
  records(team, out) {
    const time = this.game.time;
    for (const o of this.ops) if (o.active && o.team === team) out.push(this.recordOf(o));
    this.pending(team, out);
    for (let i = this.history.length - 1; i >= 0; i--) { const r = this.history[i]; if (r.team !== team) continue; r.endedAgo = time - r.endedAt; out.push(r); }
    return out;
  }

  report() {
    const live = this.ops.filter((o) => o.active).map((o) => `${LOG_KIND_NAMES[o.kind]} (${o.label}) ${LOG_STAGE_NAMES[o.stage]} ${o.mode ? 'OPERATIONAL_MISSION' : 'ROUTINE_DUTY'} danger ${o.danger.toFixed(1)}`);
    return { opened: Object.fromEntries(LOG_KIND_NAMES.map((n, i) => [n, this.stats.opened[i]])), escalated: Object.fromEntries(LOG_KIND_NAMES.map((n, i) => [n, this.stats.escalated[i]]).filter((e) => e[1])),
      finished: this.stats.finished, failed: this.stats.failed, fallbacks: this.stats.fallbacks,
      ambushEscalations: this.stats.ambushEscalations, maxDanger: +this.stats.maxDanger.toFixed(1), supports: Object.fromEntries(SUPPORT_NAMES.map((n, i) => [n, this.stats.supports[i]])), live, log: this.log.slice(-8) };
  }
}
void MED;
