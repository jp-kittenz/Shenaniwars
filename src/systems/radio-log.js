import { MsgState, RadioType } from '../ai/types.ts';
import { NetType } from '../ai/nets.ts';
import { Comp } from '../ai/intel.ts';
import { Voice, confWord, dirWord, distWords, numWord } from './radio-voice.js';

/** Radio channels shown by the radio panel. */
export const Channel = { INFANTRY: 0, GROUND: 1, AIR: 2, SHARED: 3 };
export const CHANNEL_NAMES = ['INF', 'VEH', 'AIR', 'SHARED'];

const WORDS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike',
  'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey', 'Xray', 'Yankee', 'Zulu'];
const MAX = 160;
const TASK_TEXT = ['lead the attack on', 'flank', 'set up fire support on', 'board the helo for'];
/** OpType → what HQ asks for (SECURE, ASSAULT, PRESSURE, AIR_ASSAULT, SIEGE, STRIKE, HUNT, DEFEND). */
const OP_VERB = ['secure', 'assault', 'keep the pressure on', 'air assault', 'lay siege to', 'put fire on', 'hunt the armour at', 'hold'];
/** Flood control per channel: burst size and seconds per refill (calls of importance ≥ 0.75 always go out). */
const BUCKET = [[3, 3.5], [3, 5], [3, 4], [4, 4]];
/** Near-player radius (m) for infantry-net chatter. */
const NEAR_INF = 420;

/**
 * Radio log for the radio panel. It never invents traffic: every line is a real event, worded by the radio voice
 * (radio-voice.js) from who says it — temperament, stress (suppression, morale, wounds) — and how much it matters.
 *  - INF: contacts and shots heard without a visual, men down, kills, a squad pinned and asking for help, panics and
 *    the leader steadying them, the leader's movement orders and his read on where they will come from — near you
 *    or in your squad;
 *  - VEH: armour sightings, hits, vehicles lost and enemy vehicles knocked out, mine strikes, carriers rolling with
 *    a squad aboard, MEDEVAC / escort / resupply calls and who answered, convoys in trouble;
 *  - AIR: the tower's exchanges, MAYDAY, CSAR, SEAD and armour calls, smoke marks, enemy aircraft;
 *  - SHARED: HQ orders and outcomes, your squad's tasking, flags taken / lost / under attack, recon intel with its
 *    confidence, major kills, kill zones to avoid, expected counter-attacks, garrisons asking for reinforcements,
 *    air strikes, fire missions, resupply and pickups with the provider's answer.
 * Flood control: duplicate calls (same thing, same place) inside their cool-down are dropped, and each channel has
 * a small burst budget refilled every few seconds; urgent calls bypass it. Acknowledgements are only voiced for
 * requests that were.
 */
export class RadioLog {
  constructor(game) {
    this.game = game;
    /** @type {{seq:number, t:number, team:number, ch:number, from:string, text:string, reply:boolean}[]} */
    this.entries = [];
    this.seq = 0;
    this.voice = new Voice();
    this.tokens = new Float32Array(8).fill(3);
    this.cool = new Map();
    this.shown = new Set();
    this.flagOwner = new Map();
    this.flagContest = new Map();
    this.squadState = new Map();
    this.enemyNear = [new Map(), new Map()];
    this.stats = { said: 0, dupes: 0, throttled: 0, byIntent: {} };
    this._t = 0; this._t2 = 0; this._t3 = 0;
    const ai = game.ai, atc = game.atc;
    if (atc && atc.say) {
      const say = atc.say.bind(atc);
      atc.say = (team, from, text) => {
        say(team, from, text);
        const urgent = /mayday|emergency/i.test(text);
        if (this.allow(team, Channel.AIR, `atc:${text}`, 30, urgent ? 1 : 0.45)) this.push(Channel.AIR, team, from, text, from === 'Tower');
      };
    }
    game.bus.on('radio:op', (team, end, type, f, result) => this._op(team, end, type, f, result));
    game.bus.on('radio:task', (team, q, type, f, task) => this._task(team, q, type, f, task));
    game.bus.on('kill', (attacker, victim) => this._kill(attacker, victim));
    game.bus.on('vehicle:destroyed', (v, attacker) => this._vehicleLost(v, attacker));
    game.bus.on('flag:changed', (f, owner) => this._flag(f, owner));
    game.bus.on('noise', (x, z, r, team, shooterId) => this._noise(x, z, r, team, shooterId));
    if (ai && ai.radio) this._wrapRadio(ai.radio);
    if (ai && ai.airNet) this._wrapNet(ai.airNet, Channel.AIR);
    if (ai && ai.groundNet) this._wrapNet(ai.groundNet, Channel.GROUND);
    if (ai && ai.recon) this._wrapRecon(ai.recon);
    for (const f of game.capture.flags) this.flagOwner.set(f.id, f.owner);
  }

  /**
   * Adds a line. `meta` (MM1 radio cards, src/ui/radio-ui.ts): where it is about (x, z), the speaker / intent, and
   * the outcome; missing fields come from the current say() context or the speaker's position.
   */
  push(ch, team, from, text, reply, meta = null) {
    if (team !== 0 && team !== 1 || !text) return;
    const c = this._ctx, g = this.game;
    let x = meta && meta.x !== undefined ? meta.x : c && c.x !== undefined ? c.x : NaN;
    let z = meta && meta.z !== undefined ? meta.z : c && c.z !== undefined ? c.z : NaN;
    const sp = meta && meta.speaker !== undefined ? meta.speaker : c ? c.speaker : -1;
    if (Number.isNaN(x) && sp >= 0 && g.soldiers[sp]) { x = g.soldiers[sp].pos.x; z = g.soldiers[sp].pos.z; }
    const intent = (meta && meta.intent) || (c && c.intent) || '';
    const e = { seq: ++this.seq, t: g.time, team, ch, from, text, reply: !!reply, x, z, intent, speaker: sp,
      net: netOf(ch, intent, text), outcome: (meta && meta.outcome) || outcomeOf(intent, text, !!reply), mine: !!(meta && meta.mine) };
    this.entries.push(e);
    if (this.entries.length > MAX) this.entries.shift();
    return e;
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

  // ------------------------------------------------------------------ flood control and speaking

  /** Whether a call may go out: not a duplicate inside its cool-down, and the channel has budget (or it is urgent). */
  allow(team, ch, key, cd, imp) {
    const t = this.game.time;
    if (key) {
      const k = `${team}|${key}`, last = this.cool.get(k);
      if (last !== undefined && t - last < cd) { this.stats.dupes++; return false; }
      this.cool.set(k, t);
      if (this.cool.size > 600) { for (const [kk, v] of this.cool) if (t - v > 300) this.cool.delete(kk); }
    }
    if (imp >= 0.75) return true;
    const b = team * 4 + ch, [cap, per] = BUCKET[ch];
    const last = this._bt || (this._bt = new Float32Array(8));
    this.tokens[b] = Math.min(cap, this.tokens[b] + (t - last[b]) / per); last[b] = t;
    if (this.tokens[b] < 1) { this.stats.throttled++; if (key) this.cool.delete(`${team}|${key}`); return false; }
    this.tokens[b] -= 1;
    return true;
  }

  /** Stress of a soldier 0..1 (suppression, morale, wounds). */
  stress(id) {
    const g = this.game, s = id >= 0 ? g.soldiers[id] : null, st = g.ai && g.ai.st;
    if (!s || !st) return 0;
    return Math.min(1, st.suppression[id] * 0.8 + (1 - st.morale[id]) * 0.45 + (s.health < 40 ? 0.3 : 0));
  }

  /**
   * Speaks: `speaker` a soldier id (or -1 with `name`), the intent's words from the voice.
   * @returns true when it went out
   */
  say(ch, team, intent, speaker, slots, imp = 0.4, key = '', cd = 0, opts = {}) {
    if (team !== 0 && team !== 1) return false;
    if (speaker >= 0 && speaker === this._mute) return false;
    if (!this.allow(team, ch, key, cd, imp)) return false;
    const name = opts.name || (speaker >= 0 ? this.soldier(speaker) : 'HQ');
    const text = this.voice.say(intent, slots, speaker >= 0 ? speaker : opts.voiceId ?? -1, opts.stress ?? this.stress(speaker), imp, team);
    if (!text) return false;
    this._ctx = { intent, speaker, x: opts.x, z: opts.z };
    this.push(ch, team, name, text, !!opts.reply);
    this._ctx = null;
    this.stats.said++; this.stats.byIntent[intent] = (this.stats.byIntent[intent] || 0) + 1;
    return true;
  }

  // ------------------------------------------------------------------ naming and relevance

  grid(x, z) {
    const half = this.game.map.terrain.size / 2, c = Math.max(0, Math.floor((x + half) / 100)), r = Math.max(0, Math.floor((z + half) / 100));
    return `${String(c).padStart(2, '0')}${String(r).padStart(2, '0')}`;
  }

  cell(x, z) { return `${Math.floor(x / 200)}:${Math.floor(z / 200)}`; }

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

  _short(text) {
    const t = String(text).replace(/\s+/g, ' ').trim();
    return t.length > 96 ? t.slice(0, 94) + '…' : t;
  }

  /** The player when he is on the field with a side. */
  me() { const p = this.game.player; return p && this.game.mode === 'playing' ? p : null; }

  nearMe(team, x, z, r) { const p = this.me(); return !!p && p.team === team && (p.pos.x - x) ** 2 + (p.pos.z - z) ** 2 < r * r; }

  mySquad(s) { const p = this.me(); return !!p && !!s && !!p.squad && s.squad === p.squad; }

  _near(id, r) { const s = id >= 0 ? this.game.soldiers[id] : null; return !!s && (this.mySquad(s) || this.nearMe(s.team, s.pos.x, s.pos.z, r)); }

  /** A living squadmate of s to speak for the squad (the leader first). */
  buddy(s) {
    const q = s && s.squad, g = this.game;
    if (!q) return -1;
    if (q.leader >= 0 && q.leader !== s.id && g.soldiers[q.leader].alive && !g.soldiers[q.leader].isPlayer) return q.leader;
    for (let i = 0; i < q.count; i++) { const m = g.soldiers[q.members[i]]; if (m.alive && m !== s && !m.isPlayer) return m.id; }
    return -1;
  }

  // ------------------------------------------------------------------ HQ orders (shared net)

  _op(team, end, type, f, result) {
    const fl = this.game.capture.flags[f], name = fl ? fl.name : 'the objective';
    if (!end) { this.say(Channel.SHARED, team, 'hq_order', -1, { what: OP_VERB[type] || 'move on', flag: name }, 0.55, `op:${f}:${type}`, 60); return; }
    const intent = result === 1 ? 'hq_failed' : result === 2 ? 'hq_cancel' : type === 7 ? 'hq_held' : type === 5 || type === 6 || type === 2 ? 'hq_effect' : 'hq_won';
    this.say(Channel.SHARED, team, intent, -1, { flag: name }, result === 1 ? 0.6 : 0.5, `ope:${f}:${intent}`, 45, { reply: true });
  }

  /** The player's own squad tasked into an operation: HQ calls it, the squad leader acknowledges. */
  _task(team, q, type, f, task) {
    const p = this.me();
    if (!p || p.squad !== q) return;
    const fl = this.game.capture.flags[f], name = fl ? fl.name : 'the objective', sq = this.squadName(q);
    if (this.say(Channel.SHARED, team, 'task', -1, { to: sq, what: TASK_TEXT[task] || 'join the push on', flag: name }, 0.8))
      this.say(Channel.SHARED, team, 'wilco', q.leader >= 0 && q.leader !== p.id ? q.leader : -1, { to: 'HQ', flag: name }, 0.8, '', 0, { reply: true, name: q.leader >= 0 && q.leader !== p.id ? undefined : sq });
  }

  // ------------------------------------------------------------------ events

  _kill(attacker, victim) {
    const g = this.game;
    if (!victim || victim.kind !== 'soldier') return;
    // Man down near you / in your squad: a squadmate calls it.
    if (!victim.isPlayer && this._near(victim.id, 300)) {
      const b = this.buddy(victim);
      if (b >= 0) this.say(Channel.INFANTRY, victim.team, 'man_down', b, { who: this.soldier(victim.id) }, this.mySquad(victim) ? 0.75 : 0.5, `md:${victim.id}`, 30);
    }
    if (attacker && attacker.kind === 'soldier' && attacker.team !== victim.team && !attacker.isPlayer && attacker.alive && !attacker.vehicle && this._near(attacker.id, 150))
      this.say(Channel.INFANTRY, attacker.team, 'kill', attacker.id, { dir: dirWord(attacker.pos.x, attacker.pos.z, victim.pos.x, victim.pos.z) }, 0.3, `k:${attacker.squad ? attacker.squad.id : attacker.id}`, 14);
    // A battalion commander killed: a major kill for the side that did it.
    const bm = g.ai && g.ai.battalions;
    if (bm && attacker && attacker.team !== victim.team) for (let b = 0; b < bm.active.length; b++) {
      if (bm.active[b] && bm.cmdSoldier[b] === victim.id) { this.say(Channel.SHARED, attacker.team, 'major_kill', -1, { what: `${bm.names[b]}'s commander`, g: this.grid(victim.pos.x, victim.pos.z) }, 0.8, `bk:${victim.id}`, 60); break; }
    }
  }

  _vehicleLost(v, attacker) {
    const team = v.occupied ? v.team : v.spawn.team, G = this.grid(v.pos.x, v.pos.z), label = (v.def.label || v.def.type).split(' ')[0];
    if (v.def.static) return;
    this.say(Channel.GROUND, team, 'veh_lost', -1, { who: this.vehicle(v.id), g: G }, v.isAircraft ? 0.6 : 0.55, `vl:${v.id}`, 60, { name: v.isAircraft ? 'Tower' : 'Armour net' });
    if (attacker && attacker.team !== team) {
      const heavy = v.isAircraft || /tank|t-|mbt|abrams|bmp|ifv|sam|mlrs|grad|smerch|tel|howitzer/i.test(`${v.def.type} ${label}`);
      if (attacker.vehicle && !attacker.vehicle.isAircraft) this.say(Channel.GROUND, attacker.team, 'veh_kill', attacker.id, { what: label, g: G }, 0.45, `vk:${v.id}`, 60, { name: this.vehicle(attacker.vehicle.id) });
      if (heavy) this.say(Channel.SHARED, attacker.team, 'major_kill', -1, { what: label, g: G }, 0.65, `mk:${v.id}`, 60);
    }
  }

  _flag(f, owner) {
    if (f.base) return;
    const prev = this.flagOwner.get(f.id) ?? -1;
    this.flagOwner.set(f.id, owner);
    if (owner >= 0) this.say(Channel.SHARED, owner, 'flag_taken', -1, { flag: f.name }, 0.85, `ft:${f.id}`, 20);
    if (prev >= 0 && prev !== owner) this.say(Channel.SHARED, prev, 'flag_lost', -1, { flag: f.name }, 0.85, `fl:${f.id}`, 20);
  }

  /** Gunfire heard near you from someone your side has not seen: an uncertain call from a squadmate. */
  _noise(x, z, r, team, shooterId) {
    const p = this.me(), L = this.game.learning;
    if (!p || team < 0 || team === p.team || r === 160 || shooterId < 0) return;
    if ((p.pos.x - x) ** 2 + (p.pos.z - z) ** 2 > 260 * 260) return;
    if (L && L.seenBy && L.seenBy[p.team] && this.game.time - L.seenBy[p.team][shooterId] < 6) return;
    const sp = this.buddy(p);
    if (sp < 0) return;
    const s = this.game.soldiers[sp];
    this.say(Channel.INFANTRY, p.team, 'heard', sp, { dir: dirWord(s.pos.x, s.pos.z, x, z), dist: distWords(Math.hypot(x - s.pos.x, z - s.pos.z)) }, 0.35, 'heard', 35);
  }

  /** A soldier near you panicked (field-ops): his line, and the leader steadying him. */
  panic(s) {
    if (s.isPlayer || !this._near(s.id, 300)) return;
    if (this.say(Channel.INFANTRY, s.team, 'panic', s.id, {}, 0.5, `pn:${s.squad ? s.squad.id : s.id}`, 90, { stress: 1 })) {
      const b = this.buddy(s);
      if (b >= 0) this.say(Channel.INFANTRY, s.team, 'rally', b, { who: this.soldier(s.id) }, 0.6, '', 0, { reply: true });
    }
  }

  /** A vehicle took a big hit (orchestrator). */
  vehHit(v) {
    const d = v.driver;
    if (!d || d.isPlayer || v.def.static) return;
    const bad = v.health < v.def.health * 0.35;
    this.say(Channel.GROUND, v.team, 'veh_hit', d.id, { me: this.vehicle(v.id) }, bad ? 0.65 : 0.4, `vh:${v.id}`, 25, { name: this.vehicle(v.id), stress: bad ? 0.9 : 0.5 });
  }

  /** A vehicle drove onto a mine (field-ops). */
  mineHit(v, x, z) {
    const team = v.occupied ? v.team : v.spawn.team;
    this.say(Channel.GROUND, team, 'mine_hit', -1, { who: this.vehicle(v.id), g: this.grid(x, z) }, 0.6, `mh:${v.id}`, 60, { name: v.driver ? this.vehicle(v.id) : 'Armour net' });
  }

  /** A carrier set off with a squad aboard (orchestrator). */
  rolling(v, q, f) {
    if (!q || !f) return;
    this.say(Channel.GROUND, v.team, 'rolling', v.driver ? v.driver.id : -1, { me: this.vehicle(v.id), to: this.squadName(q), flag: f.name || 'the objective' }, this.mySquad(this.game.soldiers[q.members[0]]) ? 0.6 : 0.25, `rl:${v.id}`, 90, { name: this.vehicle(v.id) });
  }

  // ------------------------------------------------------------------ polled events (cheap, a few times a second at most)

  update(dt) {
    const g = this.game, time = g.time;
    if ((this._t -= dt) <= 0) { this._t = 2; this._flagsUnderAttack(); this._squads(time); }
    if ((this._t2 -= dt) <= 0) { this._t2 = 8; this._predictions(); }
    if ((this._t3 -= dt) <= 0) { this._t3 = 12; this._dangerSpots(); }
  }

  _flagsUnderAttack() {
    for (const f of this.game.capture.flags) {
      if (f.base) continue;
      const was = this.flagContest.get(f.id) ?? -1;
      this.flagContest.set(f.id, f.contestedBy);
      if (f.contestedBy >= 0 && was < 0 && f.owner >= 0 && f.owner !== f.contestedBy) this.say(Channel.SHARED, f.owner, 'flag_contested', -1, { flag: f.name }, 0.75, `fc:${f.id}`, 90);
    }
  }

  /** Squads: pinned calls and backup requests; your squad's leader on movement and on where the enemy will come from. */
  _squads(time) {
    const g = this.game, me = this.me(), flags = g.capture.flags;
    for (const q of g.ai.squads.squads) {
      if (q.alive < 2 || q.team < 0 || q.sfName) continue;
      const L = q.leader >= 0 ? g.soldiers[q.leader] : null;
      if (!L || !L.alive || L.isPlayer) continue;
      const mine = !!me && me.squad === q, near = mine || this.nearMe(q.team, q.cx, q.cz, NEAR_INF);
      const hot = q.contactCentroid ? q.contactCentroid(time, 8, _c) : 0;
      if (q.suppressionAvg > 0.55 && hot > 0) {
        if (near) this.say(Channel.INFANTRY, q.team, 'pinned', L.id, { me: this.squadName(q), g: this.grid(q.cx, q.cz) }, mine ? 0.7 : 0.5, `pin:${q.id}`, 75);
        else if (q.suppressionAvg > 0.7 && q.garrison >= 0) this.say(Channel.SHARED, q.team, 'backup', L.id, { me: this.squadName(q), flag: flags[q.garrison] ? flags[q.garrison].name : 'our position' }, 0.6, `bk:${q.garrison}`, 120);
      }
      if (!mine) continue;
      // Your squad's leader: orders as they change, and his read on the flank they will come from.
      const state = `${q.order}:${q.posture}:${q.objective ? q.objective.name : ''}`, prev = this.squadState.get(q.id);
      this.squadState.set(q.id, state);
      if (prev !== undefined && prev !== state) {
        const intent = q.posture === 4 ? 'regroup' : q.posture === 1 || q.posture === 6 || q.order === 2 ? 'hold' : 'moving';
        this.say(Channel.INFANTRY, q.team, intent, L.id, { flag: q.objective ? q.objective.name : 'the next cover' }, 0.45, `tw:${q.id}`, 20);
      }
      if (hot >= 3) {
        const hx = Math.sin(q.heading), hz = Math.cos(q.heading), dx = _c[0] - q.cx, dz = _c[1] - q.cz, d = Math.hypot(dx, dz) || 1;
        const along = (dx * hx + dz * hz) / d, lat = (dx * hz - dz * hx) / d;
        const side = along < -0.5 ? 'rear' : Math.abs(lat) > 0.6 ? (lat > 0 ? 'right' : 'left') : '';
        if (side) this.say(Channel.INFANTRY, q.team, 'predict', L.id, { side }, 0.45, `pr:${q.id}`, 60);
      }
    }
  }

  /** HQ: enemies building up near a flag we hold → a counter-attack is expected there. */
  _predictions() {
    const g = this.game, flags = g.capture.flags;
    for (let team = 0; team < 2; team++) {
      const cmd = g.ai.commanders[team], prev = this.enemyNear[team];
      if (!cmd || !cmd.enemyNear) continue;
      for (let f = 0; f < flags.length; f++) {
        const fl = flags[f];
        if (fl.base || fl.owner !== team) continue;
        const n = cmd.enemyNear[f], was = prev.get(f) ?? n;
        prev.set(f, n);
        if (n >= 4 && n - was >= 1.5) this.say(Channel.SHARED, team, 'predict_hq', -1, { flag: fl.name }, 0.6, `ph:${f}`, 150);
      }
    }
  }

  /** HQ: a sector where the side keeps losing people (learned danger memory) → a kill zone to avoid. */
  _dangerSpots() {
    const L = this.game.learning;
    if (!L || !L.enabled || !L.mlp) return;
    const n = L.mlp.spatialMemoryGrids.length / 4, half = this.game.map.terrain.size / 2, cell = L.cell;
    for (let team = 0; team < 2; team++) {
      let best = -1, bv = 2.5;
      for (let c = 0; c < n; c++) { const d = L.mlp.danger(team, c); if (d > bv) { bv = d; best = c; } }
      if (best < 0) continue;
      const x = -half + ((best % 23) + 0.5) * cell, z = -half + (Math.floor(best / 23) + 0.5) * cell;
      this.say(Channel.SHARED, team, 'danger_spot', -1, { g: this.grid(x, z) }, 0.5, `dz:${best}`, 180);
    }
  }

  // ------------------------------------------------------------------ recon intel

  _wrapRecon(R) {
    const log = this, report = R.report.bind(R);
    R.report = (team, reporter, time, x, z, unc, conf, decay, strength, comp, posture, heading, threat, vuln, target, flags) => {
      const i = report(team, reporter, time, x, z, unc, conf, decay, strength, comp, posture, heading, threat, vuln, target, flags);
      const big = comp & (Comp.ARMOR | Comp.ARTILLERY | Comp.AA_THREAT);
      if (i >= 0 && conf >= 0.5 && (strength >= 4 || big) && reporter >= 0 && reporter < log.game.soldiers.length) {
        const parts = [];
        const sq = Math.round(strength);
        if (comp & Comp.INFANTRY) parts.push(sq <= 3 ? 'a fire team' : sq <= 8 ? 'a squad' : `${numWord(Math.round(sq / 7))} squads`);
        if (comp & Comp.ARMOR) parts.push('armour');
        if (comp & Comp.ARTILLERY) parts.push('artillery');
        if (comp & Comp.AA_THREAT) parts.push('air defence');
        if (comp & Comp.AT_THREAT && !(comp & Comp.ARMOR)) parts.push('anti-tank teams');
        log.say(Channel.SHARED, team, 'recon', reporter, { what: parts.join(' and ') || 'enemy', g: log.grid(x, z), conf: confWord(conf) }, big ? 0.65 : 0.5, `rc:${Math.floor(x / 300)}:${Math.floor(z / 300)}`, 120);
      }
      return i;
    };
  }

  // ------------------------------------------------------------------ tactical radio (requests and contacts)

  _wrapRadio(R) {
    const log = this, g = this.game;
    const call = (m) => {
      const G = log.grid(m.x, m.z), sp = m.senderId, s = sp >= 0 ? g.soldiers[sp] : null;
      const opts = sp < 0 ? { name: m.senderSquad >= 0 ? log.squadName(g.ai.squads.squads[m.senderSquad]) : 'HQ', x: m.x, z: m.z } : { x: m.x, z: m.z };
      const dir = s ? dirWord(s.pos.x, s.pos.z, m.x, m.z) : '', dist = s ? distWords(Math.hypot(m.x - s.pos.x, m.z - s.pos.z)) : '';
      let ok = false;
      switch (m.type) {
        case RadioType.CONTACT: if (log._near(sp, NEAR_INF)) ok = log.say(Channel.INFANTRY, m.team, 'contact', sp, { dir, dist }, log.mySquad(s) ? 0.55 : 0.4, `c:${m.senderSquad}`, 12, opts); break;
        case RadioType.SPOT: {
          const veh = m.targetIdx >= g.soldiers.length;
          if (veh && (log._near(sp, 600) || (s && s.vehicle))) ok = log.say(Channel.GROUND, m.team, 'veh_contact', sp, { dir, dist }, 0.5, `vc:${log.cell(m.x, m.z)}`, 45, s && s.vehicle ? { name: log.vehicle(s.vehicle.id) } : opts);
          else if (!veh && log._near(sp, NEAR_INF)) ok = log.say(Channel.INFANTRY, m.team, 'contact', sp, { dir, dist }, 0.4, `c:${m.senderSquad}`, 12, opts);
          break;
        }
        case RadioType.DANGER_CLOSE: if (log._near(sp, 600)) ok = log.say(Channel.INFANTRY, m.team, 'danger_close', sp, { g: G }, 0.8, `dc:${log.cell(m.x, m.z)}`, 20, opts); break;
        case RadioType.CAS_REQUEST: ok = log.say(Channel.SHARED, m.team, 'cas_req', sp, { g: G, me: opts.name || log.soldier(sp) }, 0.5, `cas:${log.cell(m.x, m.z)}`, 75, opts); break;
        case RadioType.FIRE_MISSION: ok = log.say(Channel.SHARED, m.team, 'fire_mission', sp, { g: G }, 0.5, `fm:${log.cell(m.x, m.z)}`, 60, opts); break;
        case RadioType.LOGISTICS_REQUEST: ok = log.say(Channel.SHARED, m.team, 'resupply_req', sp, { g: G, me: opts.name || log.soldier(sp) }, 0.45, `rs:${m.senderSquad}`, 120, opts); break;
        case RadioType.EXTRACT_REQUEST: ok = log.say(Channel.SHARED, m.team, 'pickup_req', sp, { g: G, me: opts.name || log.soldier(sp) }, 0.7, `pk:${m.senderSquad}:${log.cell(m.x, m.z)}`, 60, opts); break;
        case RadioType.AIR_THREAT: ok = log.say(Channel.AIR, m.team, 'air_threat', sp, { g: G }, 0.5, 'air', 40, opts); break;
        case RadioType.LOGISTICS_RESUPPLY_NEEDED: ok = log.say(Channel.SHARED, m.team, 'stock_low', -1, { g: G }, 0.3, `st:${log.cell(m.x, m.z)}`, 240); break;
      }
      if (ok) { log.shown.add(m.id); if (log.shown.size > 400) log.shown.clear(); }
    };
    const ACK = { [RadioType.CAS_REQUEST]: 'inbound', [RadioType.FIRE_MISSION]: 'shot, over', [RadioType.LOGISTICS_REQUEST]: 'on the way',
      [RadioType.EXTRACT_REQUEST]: 'en route to pick you up', [RadioType.LOGISTICS_RESUPPLY_NEEDED]: 'supply run on its way' };
    const answered = (m) => ACK[m.type] !== undefined && log.shown.has(m.id);
    const publish = R.publish.bind(R);
    R.publish = (type, team, senderId, senderSquad, x, y, z, targetIdx, priority, time, subtype = 0, lased = false) => {
      const before = R.stats.published, m = publish(type, team, senderId, senderSquad, x, y, z, targetIdx, priority, time, subtype, lased);
      if (m && R.stats.published > before) call(m);
      return m;
    };
    const claim = R.claim.bind(R);
    R.claim = (type, team, claimerId, x, z, maxRange, time, minRange = 0) => {
      const m = claim(type, team, claimerId, x, z, maxRange, time, minRange);
      if (m && answered(m)) log.say(Channel.SHARED, m.team, 'ack', -1, { to: m.senderId >= 0 ? log.soldier(m.senderId) : 'HQ', what: ACK[m.type] }, 0.55, `ack:${m.id}`, 600, { reply: true, name: log.vehicle(m.claimedBy), voiceId: 1000 + m.claimedBy, x: m.x, z: m.z });
      return m;
    };
    const complete = R.complete.bind(R);
    R.complete = (m, outcome = 'done') => {
      const was = m.state;
      complete(m, outcome);
      if (was !== MsgState.DONE && answered(m)) {
        if (outcome === 'done') log.say(Channel.SHARED, m.team, 'done', -1, {}, 0.45, `dn:${m.id}`, 600, { reply: true, name: m.claimedBy >= 0 ? log.vehicle(m.claimedBy) : 'HQ', voiceId: 1000 + m.claimedBy, x: m.x, z: m.z });
        else if (log.allow(m.team, Channel.SHARED, `dn:${m.id}`, 600, 0.45)) log.push(Channel.SHARED, m.team, m.claimedBy >= 0 ? log.vehicle(m.claimedBy) : 'HQ', `${log._short(outcome).replace(/^./, (c) => c.toUpperCase())}. Out.`, true, { x: m.x, z: m.z, outcome: 'ABORTED' });
      }
    };
    const release = R.release.bind(R);
    R.release = (m, why = '') => {
      const was = m.state, who = m.claimedBy;
      release(m, why);
      if (was === MsgState.CLAIMED && why && answered(m) && log.allow(m.team, Channel.SHARED, `hb:${m.id}`, 120, 0.5)) log.push(Channel.SHARED, m.team, log.vehicle(who), `Handing back — ${why}.`, true, { x: m.x, z: m.z, outcome: 'ABORTED' });
    };
    const callOff = R.callOff.bind(R);
    R.callOff = (m, why, time) => {
      const was = m.state;
      callOff(m, why, time);
      if (was !== MsgState.FREE && was !== MsgState.DONE && answered(m) && log.allow(m.team, Channel.SHARED, `co:${m.id}`, 120, 0.5)) log.push(Channel.SHARED, m.team, 'HQ', `Negative on ${log.grid(m.x, m.z)} — ${why}.`, true, { x: m.x, z: m.z, outcome: 'DENIED' });
    };
  }

  // ------------------------------------------------------------------ air net and ground vehicle net

  _wrapNet(net, ch) {
    const log = this, g = this.game;
    const LINES = {
      [NetType.MAYDAY]: ['Mayday, mayday, mayday — going down near {g}!', 'Mayday! Lost control, going in near {g}!', 'We\'re hit bad — mayday, {g}!'],
      [NetType.RECON]: ['Enemy armour, grid {g}.', 'Armour moving near {g}.', 'Tracks at {g} — heavy stuff.'],
      [NetType.SEAD]: ['Air defence at {g}, request SEAD.', 'SAM site near {g} — need it suppressed.', 'AA active at {g}, keep the birds away.'],
      [NetType.MEDEVAC]: ['Casualties loading at {g}, moving to the aid station.', 'Picking up wounded at {g}.', 'Litters full at {g}, heading back.'],
      [NetType.SMOKE_MARK]: ['Red smoke on the target, {g}.', 'Target marked with red smoke, {g}.', 'Red smoke out — hit the smoke, {g}.'],
      [NetType.RESUPPLY_REQ]: ['Battalion running low at {g}, request resupply.', 'We need a supply truck at {g}.', 'Ammunition critical at {g}.'],
      [NetType.ESCORT_REQ]: ['Convoy needs escort at {g}. Over.', 'Supply run at {g} under threat — escort?', 'Need armour with us at {g}.'],
      [NetType.CSAR]: ['Crew on the ground at {g}, request CSAR.', 'We\'re down at {g}, need a pickup.', 'Downed crew at {g}, alive, waiting.'],
    };
    /** A medic's own evacuation call (ground net MEDEVAC with no vehicle subject). */
const MEDIC_CALL = ['MEDEVAC, MEDEVAC: casualty at {g}, tourniquet on.', 'Need a litter at {g}, man down.', 'Medic at {g}: urgent surgical, request evac.'];
const GREEN = ['Green smoke, friendly position {g}.', 'Friendlies marked green, {g}.'];
    const IMP = { [NetType.MAYDAY]: 1, [NetType.CSAR]: 0.85, [NetType.MEDEVAC]: 0.55, [NetType.ESCORT_REQ]: 0.55, [NetType.SEAD]: 0.5, [NetType.RECON]: 0.45, [NetType.SMOKE_MARK]: 0.4, [NetType.RESUPPLY_REQ]: 0.35 };
    const CD = { [NetType.MAYDAY]: 30, [NetType.CSAR]: 60, [NetType.MEDEVAC]: 45, [NetType.ESCORT_REQ]: 60, [NetType.SEAD]: 90, [NetType.RECON]: 60, [NetType.SMOKE_MARK]: 25, [NetType.RESUPPLY_REQ]: 150 };
    const shownNet = new Set();
    const send = net.send.bind(net);
    net.send = (type, team, sender, subject, x, z, priority, time) => {
      const before = net.stats.sent[type], i = send(type, team, sender, subject, x, z, priority, time);
      if (net.stats.sent[type] > before) {
        const veh = subject >= 0 && (type === NetType.MEDEVAC || type === NetType.MAYDAY);
        const from = veh ? log.vehicle(subject) : sender >= 0 ? log.soldier(sender) : 'HQ';
        const pool = type === NetType.SMOKE_MARK && priority >= 4 ? GREEN : type === NetType.MEDEVAC && subject < 0 ? MEDIC_CALL : LINES[type] || ['{g}.'];
        const cht = type === NetType.CSAR || type === NetType.MAYDAY ? Channel.AIR : type === NetType.RECON ? Channel.GROUND : ch;
        const key = `net:${type}:${(type === NetType.RESUPPLY_REQ || type === NetType.MEDEVAC || type === NetType.ESCORT_REQ) && subject >= 0 ? subject : log.cell(x, z)}`;
        if (log.allow(team, cht, key, CD[type] || 30, IMP[type] || 0.4)) {
          log.push(cht, team, from, pool[Math.floor(log.voice.rnd() * pool.length)].replace('{g}', log.grid(x, z)), false,
            { x, z, intent: `net:${type}`, outcome: type === NetType.MAYDAY ? 'MAYDAY' : '' });
          shownNet.add(i * 1000 + (net.stats.sent[type] % 1000));
          net._shown = net._shown || new Set(); net._shown.add(i);
        }
      }
      return i;
    };
    const take = net.take.bind(net);
    net.take = (i, who) => {
      const open = i >= 0 && net.claim[i] === -1, type = net.type[i], team = net.team[i];
      take(i, who);
      if (!open || type < 0 || !net._shown || !net._shown.has(i)) return;
      net._shown.delete(i);
      const caller = log.soldier(net.sender[i]);
      if (who < 0) { if (log.allow(team, ch, `nt:${i}`, 30, 0.4)) log.push(ch, team, 'HQ', `${caller}, negative — nobody free to answer.`, true, { x: net.x ? net.x[i] : undefined, z: net.z ? net.z[i] : undefined, outcome: 'DENIED' }); return; }
      if (type === NetType.ESCORT_REQ) {
        const q = g.ai.squads.squads.find((s) => s.id === who), v = who >= 1e5 ? g.vehicles.list[who - 1e5] : null;
        log.say(Channel.GROUND, team, 'ack', -1, { to: caller, what: v ? 'rolling to escort' : 'moving to escort' }, 0.5, `nt:${i}`, 30, { reply: true, name: v ? log.vehicle(v.id) : log.squadName(q), voiceId: who });
      } else if (type === NetType.CSAR) log.say(Channel.AIR, team, 'ack', who, { to: caller, what: 'rescue team moving' }, 0.7, `nt:${i}`, 30, { reply: true });
      else log.say(ch, team, 'ack', -1, { to: caller, what: 'understood' }, 0.4, `nt:${i}`, 30, { reply: true });
    };
    void shownNet;
  }
}

const _c = new Float32Array(2);

// ------------------------------------------------------------------ MM1 radio cards: net and outcome of a line

/** Radio UI nets (src/ui/radio-ui.ts): command / ops, air, ground, logistics / engineers, squad. */
export const Net = { CMD: 0, AIR: 1, GROUND: 2, LOG: 3, SQUAD: 4 };
export const NET_NAMES = ['COMMAND / OPS', 'AIR NET', 'GROUND NET', 'LOGISTICS / ENG', 'SQUAD'];
const LOG_RE = /resupply|supply|stock|pickup|pick you up|medevac|casualt|litter|engineer|trench|checkpoint|build|ammunition|escort|convoy|extract/i;
const LOG_INTENT = /resupply|stock|pickup|net:3|net:5|net:6|medevac|build|engineer/;
function netOf(ch, intent, text) {
  if (ch === Channel.INFANTRY) return Net.SQUAD;
  if (ch === Channel.AIR) return Net.AIR;
  if (ch === Channel.GROUND) return LOG_INTENT.test(intent) || LOG_RE.test(text) ? Net.LOG : Net.GROUND;
  return LOG_INTENT.test(intent) || LOG_RE.test(text) ? Net.LOG : Net.CMD;
}
/** ACCEPTED / ENROUTE / DENIED / COMPLETED / ABORTED / MAYDAY, or '' for ordinary traffic. */
function outcomeOf(intent, text, reply) {
  if (/mayday/i.test(text) || intent === 'net:0') return 'MAYDAY';
  if (/^negative|negative —|nobody free|declined/i.test(text)) return 'DENIED';
  if (/handing back|abort|called off/i.test(text)) return 'ABORTED';
  if (intent === 'done' || /mission complete|complete\.|done\. out/i.test(text)) return 'COMPLETED';
  if (!reply) return '';
  if (/inbound|on the way|en route|rolling|moving|shot, over|airborne|wheels up/i.test(text)) return 'ENROUTE';
  return 'ACCEPTED';
}
