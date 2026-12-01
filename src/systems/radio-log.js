import { MsgState, RadioType } from '../ai/types.ts';
import { NetType } from '../ai/nets.ts';

/** Radio channels shown by the radio panel. */
export const Channel = { INFANTRY: 0, GROUND: 1, AIR: 2, SHARED: 3 };
export const CHANNEL_NAMES = ['INF', 'VEH', 'AIR', 'SHARED'];

const WORDS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike',
  'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey', 'Xray', 'Yankee', 'Zulu'];
const MAX = 90;
/** OpType → what HQ says (SECURE, ASSAULT, PRESSURE, AIR_ASSAULT, SIEGE, STRIKE, HUNT, DEFEND). */
const TASK_TEXT = ['lead the attack on', 'flank', 'set up fire support on', 'board the helo for'];
const OP_VERB = ['secure', 'assault', 'keep the pressure on', 'air assault on', 'lay siege to', 'fire strike on', 'hunt the armour at', 'hold'];

/**
 * Conversational radio log for the radio panel. It does not invent traffic: every line is a real event of the
 * side's nets, written as a call and its answers —
 *  - infantry net: contact / spot reports and danger-close calls (near the player or from his squad);
 *  - shared net: requests that cross arms (air strikes, fire missions, resupply, pickups, air threats) with the
 *    provider's acknowledgement, hand-backs and the outcome, plus the commander's operation orders;
 *  - ground vehicle net: MEDEVAC, escort and battalion resupply calls and who answered;
 *  - air net: the tower's exchanges with aircraft, MAYDAY, CSAR, SEAD / recon calls and smoke marks.
 * The sources are wrapped once at start-up (no polling); entries are a bounded ring.
 */
export class RadioLog {
  constructor(game) {
    this.game = game;
    /** @type {{seq:number, t:number, team:number, ch:number, from:string, text:string, reply:boolean}[]} */
    this.entries = [];
    this.seq = 0;
    const ai = game.ai, atc = game.atc;
    if (atc && atc.say) {
      const say = atc.say.bind(atc);
      atc.say = (team, from, text) => { say(team, from, text); this.push(Channel.AIR, team, from, text, from === 'Tower'); };
    }
    game.bus.on('radio:op', (team, end, type, f, result) => this._op(team, end, type, f, result));
    game.bus.on('radio:task', (team, q, type, f, task) => this._task(team, q, type, f, task));
    if (ai && ai.radio) this._wrapRadio(ai.radio);
    if (ai && ai.airNet) this._wrapNet(ai.airNet, Channel.AIR);
    if (ai && ai.groundNet) this._wrapNet(ai.groundNet, Channel.GROUND);
  }

  push(ch, team, from, text, reply) {
    if (team !== 0 && team !== 1) return;
    this.entries.push({ seq: ++this.seq, t: this.game.time, team, ch, from, text, reply: !!reply });
    if (this.entries.length > MAX) this.entries.shift();
  }

  /** Lines of a side on the enabled channels, newest last, at most n and younger than maxAge seconds. */
  recent(team, enabled, n = 8, maxAge = 90) {
    const out = [], t = this.game.time;
    for (let i = this.entries.length - 1; i >= 0 && out.length < n; i--) {
      const e = this.entries[i];
      if (t - e.t > maxAge) break;
      if (e.team === team && enabled[e.ch]) out.push(e);
    }
    return out.reverse();
  }

  // ------------------------------------------------------------------ naming

  grid(x, z) {
    const half = this.game.map.terrain.size / 2, c = Math.max(0, Math.floor((x + half) / 100)), r = Math.max(0, Math.floor((z + half) / 100));
    return `${String(c).padStart(2, '0')}${String(r).padStart(2, '0')}`;
  }

  squadName(q) {
    if (!q) return 'HQ';
    if (q.sfName) return q.sfName;
    return `${WORDS[q.id % 26]}${q.id >= 26 ? ' ' + (((q.id / 26) | 0) + 1) : ''}`;
  }

  soldier(id) {
    const s = id >= 0 ? this.game.soldiers[id] : null;
    if (!s) return 'HQ';
    if (s.isPlayer) return 'You';
    const q = s.squad;
    if (!q) return s.name;
    if (q.leader === s.id) return `${this.squadName(q)} Actual`;
    let k = 0;
    for (let i = 0; i < q.count; i++) if (q.members[i] === s.id) k = i + 1;
    return k ? `${this.squadName(q)}-${k}` : this.squadName(q);
  }

  vehicle(id) {
    const v = id >= 0 ? this.game.vehicles.list[id] : null;
    if (!v) return 'HQ';
    if (v.isAircraft && this.game.atc) return this.game.atc.callsign(v);
    return `${(v.def.label || v.def.type).split(' ')[0]} ${v.id}`;
  }

  /** Rate limit for routine calls: true at most once per `s` seconds per (side, key). */
  _quiet(team, key, s) {
    const k = `${team}:${key}`, t = this.game.time, m = this._last || (this._last = new Map());
    if (t - (m.get(k) ?? -1e9) < s) return false;
    m.set(k, t);
    return true;
  }

  _short(text) {
    const t = String(text).replace(/\s+/g, ' ').trim();
    return t.length > 96 ? t.slice(0, 94) + '…' : t;
  }

  _near(id, r) {
    const p = this.game.player, s = id >= 0 ? this.game.soldiers[id] : null;
    if (!p || !s) return false;
    return (p.squad && s.squad === p.squad) || (s.pos.x - p.pos.x) ** 2 + (s.pos.z - p.pos.z) ** 2 < r * r;
  }

  // ------------------------------------------------------------------ HQ orders (shared net)

  _op(team, end, type, f, result) {
    const fl = this.game.capture.flags[f], name = fl ? fl.name : 'the objective';
    if (!end) { this.push(Channel.SHARED, team, 'HQ', `All units: ${OP_VERB[type] || 'move on'} ${name}. Out.`, false); return; }
    const text = result === 1 ? `Pull back from ${name} and regroup.` : result === 2 ? `Cancel the push on ${name}, stand by.`
      : type === 7 ? `${name} held. Good work.` : type === 5 || type === 6 || type === 2 ? `Good effect on ${name}.` : `${name} is ours. Good work.`;
    this.push(Channel.SHARED, team, 'HQ', text, true);
  }

  /** The player's own squad tasked into an operation: HQ calls it, the squad leader acknowledges. */
  _task(team, q, type, f, task) {
    const p = this.game.player;
    if (!p || p.squad !== q) return;
    const fl = this.game.capture.flags[f], name = fl ? fl.name : 'the objective', sq = this.squadName(q);
    this.push(Channel.SHARED, team, 'HQ', `${sq}, ${TASK_TEXT[task] || 'join the push on'} ${name}. Over.`, false);
    this.push(Channel.SHARED, team, q.leader >= 0 && q.leader !== p.id ? this.soldier(q.leader) : sq, `${sq}, wilco. Out.`, true);
  }

  // ------------------------------------------------------------------ tactical radio (requests and contacts)

  _wrapRadio(R) {
    const log = this;
    const call = (m) => {
      const G = log.grid(m.x, m.z), from = m.senderId >= 0 ? log.soldier(m.senderId) : m.senderSquad >= 0 ? log.squadName(log.game.ai.squads.squads[m.senderSquad]) : 'HQ';
      switch (m.type) {
        case RadioType.CONTACT: return log._near(m.senderId, 350) && log._quiet(m.team, `c${m.senderSquad}`, 8) && log.push(Channel.INFANTRY, m.team, from, `Contact! Grid ${G}.`, false);
        case RadioType.SPOT: return log._near(m.senderId, 350) && log.push(Channel.INFANTRY, m.team, from, `Eyes on enemy${m.targetIdx >= log.game.soldiers.length ? ' vehicle' : ''}, grid ${G}.`, false);
        case RadioType.DANGER_CLOSE: return log.push(Channel.INFANTRY, m.team, from, `Danger close at ${G} — check fire, check fire!`, false);
        case RadioType.CAS_REQUEST: return log.push(Channel.SHARED, m.team, from, `Request air strike, grid ${G}${m.lased ? ', target lased' : ''}. Over.`, false);
        case RadioType.FIRE_MISSION: return log.push(Channel.SHARED, m.team, from, `Fire mission, grid ${G}${m.lased ? ', lased' : ''}. Over.`, false);
        case RadioType.LOGISTICS_REQUEST: return log.push(Channel.SHARED, m.team, from, `Need resupply at ${G}. Over.`, false);
        case RadioType.EXTRACT_REQUEST: return log.push(Channel.SHARED, m.team, from, `Request pickup at ${G}. Over.`, false);
        case RadioType.AIR_THREAT: return log._quiet(m.team, 'air', 25) && log.push(Channel.AIR, m.team, from, `Enemy aircraft over ${G} — heads up.`, false);
        case RadioType.LOGISTICS_RESUPPLY_NEEDED: return log.push(Channel.SHARED, m.team, from, `Stocks low at ${G}, request a supply run.`, false);
      }
      return false;
    };
    const ACK = { [RadioType.CAS_REQUEST]: 'Copy, inbound', [RadioType.FIRE_MISSION]: 'Copy, shot over', [RadioType.LOGISTICS_REQUEST]: 'Copy, on the way',
      [RadioType.EXTRACT_REQUEST]: 'Copy, en route to pickup', [RadioType.LOGISTICS_RESUPPLY_NEEDED]: 'Copy, supply run' };
    const answered = (m) => ACK[m.type] !== undefined;
    const publish = R.publish.bind(R);
    R.publish = (type, team, senderId, senderSquad, x, y, z, targetIdx, priority, time, subtype = 0, lased = false) => {
      const before = R.stats.published, m = publish(type, team, senderId, senderSquad, x, y, z, targetIdx, priority, time, subtype, lased);
      if (m && R.stats.published > before) call(m);
      return m;
    };
    const claim = R.claim.bind(R);
    R.claim = (type, team, claimerId, x, z, maxRange, time, minRange = 0) => {
      const m = claim(type, team, claimerId, x, z, maxRange, time, minRange);
      if (m && answered(m)) log.push(Channel.SHARED, m.team, log.vehicle(m.claimedBy), m.senderId >= 0 ? `${log.soldier(m.senderId)}, ${ACK[m.type].toLowerCase()}.` : `${ACK[m.type]}.`, true);
      return m;
    };
    const complete = R.complete.bind(R);
    R.complete = (m, outcome = 'done') => {
      const was = m.state;
      complete(m, outcome);
      if (was !== MsgState.DONE && answered(m)) log.push(Channel.SHARED, m.team, m.claimedBy >= 0 ? log.vehicle(m.claimedBy) : 'HQ', outcome === 'done' ? 'Complete. Out.' : `${log._short(outcome)}. Out.`, true);
    };
    const release = R.release.bind(R);
    R.release = (m, why = '') => {
      const was = m.state, who = m.claimedBy;
      release(m, why);
      if (was === MsgState.CLAIMED && why && answered(m)) log.push(Channel.SHARED, m.team, log.vehicle(who), `Handing back — ${why}.`, true);
    };
    const callOff = R.callOff.bind(R);
    R.callOff = (m, why, time) => {
      const was = m.state;
      callOff(m, why, time);
      if (was !== MsgState.FREE && was !== MsgState.DONE && answered(m)) log.push(Channel.SHARED, m.team, 'HQ', `Negative on ${log.grid(m.x, m.z)} — ${why}.`, true);
    };
  }

  // ------------------------------------------------------------------ air net and ground vehicle net

  _wrapNet(net, ch) {
    const log = this;
    const text = (type, x, z, priority, subject) => {
      const G = log.grid(x, z);
      switch (type) {
        case NetType.MAYDAY: return `Mayday, mayday, mayday — going down near ${G}!`;
        case NetType.RECON: return `Enemy armour, grid ${G}.`;
        case NetType.SEAD: return `Air defence at ${G}, request SEAD.`;
        case NetType.MEDEVAC: return `Casualties loading at ${G}, moving to the aid station.`;
        case NetType.SMOKE_MARK: return priority >= 4 ? `Green smoke, friendly position ${G}.` : `Red smoke on the target, ${G}.`;
        case NetType.RESUPPLY_REQ: return `Battalion running low at ${G}, request resupply.`;
        case NetType.ESCORT_REQ: return `Convoy needs escort at ${G}. Over.`;
        case NetType.CSAR: return `Crew on the ground at ${G}, request CSAR.`;
      }
      return `${G}.`;
    };
    const send = net.send.bind(net);
    net.send = (type, team, sender, subject, x, z, priority, time) => {
      const before = net.stats.sent[type], i = send(type, team, sender, subject, x, z, priority, time);
      if (net.stats.sent[type] > before) {
        const from = subject >= 0 && (type === NetType.MEDEVAC || type === NetType.MAYDAY) ? log.vehicle(subject) : sender >= 0 ? log.soldier(sender) : 'HQ';
        log.push(type === NetType.CSAR || type === NetType.MAYDAY ? Channel.AIR : ch, team, from, text(type, x, z, priority, subject), false);
      }
      return i;
    };
    const take = net.take.bind(net);
    net.take = (i, who) => {
      const open = i >= 0 && net.claim[i] === -1, type = net.type[i], team = net.team[i];
      take(i, who);
      if (!open || type < 0) return;
      const caller = log.soldier(net.sender[i]);
      if (who < 0) { log.push(ch, team, 'HQ', `${caller}, negative — nobody free to answer.`, true); return; }
      if (type === NetType.ESCORT_REQ) {
        const q = log.game.ai.squads.squads.find((s) => s.id === who), v = who >= 1e5 ? log.game.vehicles.list[who - 1e5] : null;
        log.push(ch, team, v ? log.vehicle(v.id) : log.squadName(q), `${caller}, copy — moving to escort.`, true);
      } else if (type === NetType.CSAR) log.push(Channel.AIR, team, log.soldier(who), 'Copy, rescue team moving.', true);
      else log.push(ch, team, 'HQ', `${caller}, copy.`, true);
    };
  }
}
