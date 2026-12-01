import {
  LogType, LOG_TYPE_NAMES, LogMode, Support, SUPPORT_NAMES, DANGER_ESCALATE, dangerMemory, supportFactors,
} from '../ai/operations.ts';
import { Build } from '../ai/roles.ts';
import { RadioType } from '../ai/types.ts';

const MAX_LOG_OPS = 48;

/**
 * Logistic operations (Milestone 4): every sustainment job on the map — OST flag deliveries, CST / AT-CST combat
 * resupply, MEDEVAC shuttles, field recovery and repair, checkpoint construction, fortification and breach prep,
 * aerial hover resupply, POW transfer — is tracked as a logistic operation, read from what the trucks, ambulances,
 * engineers and escorts are actually doing (no separate scripted runs). It runs as ROUTINE_DUTY (no theater slot)
 * while its corridor's danger memory stays at or below 4. When the corridor gets hot, or the convoy is hit, it
 * becomes an OPERATIONAL_MISSION: it takes one of the commander's operation slots and asks for its supporting
 * factors — an armoured escort, air cover (a CAS ticket), a smoke screen (white smoke at the vehicle), an engineer
 * platoon — with the escort request going out on the ground vehicle net.
 */
export class LogisticOps {
  constructor(game) {
    this.game = game;
    this.ops = [];
    for (let i = 0; i < MAX_LOG_OPS; i++) this.ops.push({ active: false, id: 0, type: 0, mode: 0, team: 0, key: '', x0: 0, z0: 0, x1: 0, z1: 0, danger: 0, support: 0, start: 0, seen: 0, escalated: 0, label: '' });
    this.nextId = 1;
    this.slots = [0, 0];
    this.stats = { opened: new Array(9).fill(0), escalated: new Array(9).fill(0), ambushEscalations: 0, closed: 0, maxDanger: 0, supports: [0, 0, 0, 0] };
    this.log = [];
    this._t = 0;
  }

  note(t) { this.log.push(`t${this.game.time.toFixed(0)} ${t}`); if (this.log.length > 80) this.log.shift(); }

  find(key) { for (const o of this.ops) if (o.active && o.key === key) return o; return null; }

  /** Opens (or refreshes) the operation for `key`. */
  touch(key, type, team, x0, z0, x1, z1, label) {
    let o = this.find(key);
    if (!o) {
      o = this.ops.find((k) => !k.active);
      if (!o) return null;
      Object.assign(o, { active: true, id: this.nextId++, type, mode: LogMode.ROUTINE_DUTY, team, key, x0, z0, danger: 0, support: 0, start: this.game.time, escalated: 0, label });
      this.stats.opened[type]++;
    }
    o.x1 = x1; o.z1 = z1; o.seen = this.game.time; o.label = label;
    return o;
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

  update(dt) {
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 1;
    const g = this.game, time = g.time, FO = g.fieldOps, orch = g.ai && g.ai.orchestrator;
    if (!FO || !orch) return;
    // 1) Read what is happening.
    for (const v of g.vehicles.list) {
      if (!v.alive || !v.occupied || !v.driver || !v.driver.ai) continue;
      const a = v.driver.ai;
      let type = -1;
      if (v.def.type === 'ost') type = LogType.FLAG_DELIVERY;
      else if (v.def.type === 'supply') type = LogType.COMBAT_RESUPPLY;
      else if (v.def.type === 'atcst') type = LogType.AT_RESUPPLY;
      else if (v.def.medical && v.medevac && v.medevac.state > 0) type = LogType.MEDEVAC;
      else if (v.isAircraft && v.supplyHover) type = LogType.AERIAL_HOVER_RESUPPLY;
      if (type < 0) continue;
      const tx = type === LogType.MEDEVAC ? v.medevac.x : a.driveX, tz = type === LogType.MEDEVAC ? v.medevac.z : a.driveZ;
      if (type !== LogType.MEDEVAC && type !== LogType.AERIAL_HOVER_RESUPPLY && Math.hypot(tx - v.pos.x, tz - v.pos.z) < 40) continue;
      this.touch(`v${v.id}`, type, v.team, v.pos.x, v.pos.z, tx, tz, v.def.label);
    }
    for (const s of FO.sites) {
      if (s.done || s.dead) continue;
      // (minefields and sandbags are minutes of a sapper's work, not an operation)
      if (s.kind === Build.MINEFIELD || s.kind === Build.SANDBAGS) continue;
      const type = s.kind === Build.CHECKPOINT || s.kind === Build.BARRACKS ? LogType.CHECKPOINT_CONSTRUCTION : LogType.FORTIFICATION;
      this.touch(`s${s.id}`, type, s.team, s.x, s.z, s.x, s.z, s.name || 'site');
    }
    for (let o = 0; o < FO.escortOf.length; o++) {
      const p = FO.escortOf[o];
      if (p < 0) continue;
      const pw = g.soldiers[p], es = g.soldiers[o], dst = FO._delivery(pw);
      if (dst) this.touch(`p${p}`, LogType.POW_TRANSFER, es.team, es.pos.x, es.pos.z, dst.x, dst.z, `prisoner #${p}`);
    }
    for (const v of g.vehicles.list) {
      if (!v.alive || v.isAircraft || v.health > v.def.health * 0.5 || v.def.static) continue;
      // A mechanic at work on it.
      let mech = null;
      for (const s of g.soldiers) if (s.alive && s.role === 5 && !s.vehicle && (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2 < 15 * 15) { mech = s; break; }
      if (mech) this.touch(`r${v.id}`, LogType.FIELD_RECOVERY, mech.team, mech.pos.x, mech.pos.z, v.pos.x, v.pos.z, v.def.label);
    }
    // 2) Escalate / close.
    this.slots[0] = 0; this.slots[1] = 0;
    for (const o of this.ops) {
      if (!o.active) continue;
      if (time - o.seen > 6) {
        o.active = false; this.stats.closed++;
        // Micro-MLP: an operational mission that ends with its vehicle gone failed; otherwise it got through.
        if (g.learning && o.mode === LogMode.OPERATIONAL_MISSION) { const vv = o.key[0] === 'v' ? g.vehicles.list[+o.key.slice(1)] : null; g.learning.opClosed(o.team, o, vv && !vv.alive ? 1 : 0); }
        continue;
      }
      const vid = o.key[0] === 'v' ? +o.key.slice(1) : -1, v = vid >= 0 ? g.vehicles.list[vid] : null;
      const ax = v ? v.pos.x : o.x0, az = v ? v.pos.z : o.z0;
      o.danger = this.corridor(o.team, ax, az, o.x1, o.z1);
      this.stats.maxDanger = Math.max(this.stats.maxDanger, o.danger);
      const man = v ? orch.manifests[v.id] : null;
      const ambushed = !!man && time - man.hitT < 3;
      if (o.mode === LogMode.ROUTINE_DUTY && (o.danger > DANGER_ESCALATE || ambushed)) {
        o.mode = LogMode.OPERATIONAL_MISSION; o.escalated = time; this.stats.escalated[o.type]++;
        if (g.learning) g.learning.opLaunched(o.team, o, 6); // CmdCat.LOGISTICS_OP
        if (v) v.hazard = time + 20; // hazard flashers on: the convoy is in trouble
        if (ambushed) { this.stats.ambushEscalations++; o.danger = Math.max(o.danger, DANGER_ESCALATE + 0.5); }
        o.support = supportFactors(o.type, o.danger, false);
        this.support(o, v, time, ambushed);
        this.note(`${LOG_TYPE_NAMES[o.type]} (${o.label}) → OPERATIONAL_MISSION: ${ambushed ? 'ambushed' : `corridor danger ${o.danger.toFixed(1)}`}; support ${SUPPORT_NAMES.filter((_, i) => o.support & (1 << i)).join(', ') || 'none'}`);
      } else if (o.mode === LogMode.OPERATIONAL_MISSION && o.danger <= DANGER_ESCALATE * 0.5 && time - o.escalated > 20) {
        o.mode = LogMode.ROUTINE_DUTY;
        if (g.learning) g.learning.opClosed(o.team, o, 0); // de-escalated: the mission got through
      }
      if (o.mode === LogMode.OPERATIONAL_MISSION) this.slots[o.team]++;
    }
  }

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

  report() {
    const live = this.ops.filter((o) => o.active).map((o) => `${LOG_TYPE_NAMES[o.type]} (${o.label}) ${o.mode ? 'OPERATIONAL_MISSION' : 'ROUTINE_DUTY'} danger ${o.danger.toFixed(1)}`);
    return { opened: Object.fromEntries(LOG_TYPE_NAMES.map((n, i) => [n, this.stats.opened[i]])), escalated: Object.fromEntries(LOG_TYPE_NAMES.map((n, i) => [n, this.stats.escalated[i]]).filter((e) => e[1])),
      ambushEscalations: this.stats.ambushEscalations, maxDanger: +this.stats.maxDanger.toFixed(1), supports: Object.fromEntries(SUPPORT_NAMES.map((n, i) => [n, this.stats.supports[i]])), live, log: this.log.slice(-8) };
  }
}
