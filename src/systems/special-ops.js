import { CONFIG } from '../core/config.js';
import { BASES, BASE } from '../world/layout.js';
import { Deliberation, Domain } from '../ai/deliberation.ts';
import { SfType, SF_TYPE_NAMES } from '../ai/operations.ts';
import {
  SfStage, SF_STAGE_NAMES, SF_STAGE_COUNT, SF_MAIN_STAGES, SF_STATUS_OF, sfNextStage, XStatus, X_STATUS_NAMES, TIME_SLOT_NAMES, WEATHER_NAMES,
  MEDIUM_NAMES, STYLE_NAMES, BEHAVIOR_NAMES, SF_TRANSPORT_NAMES, SfTransport, FALLBACK_NAMES, Fallback, Sup, SF_PRIO_ROLES, SF_PRIO_VEH,
  codename, darkSlot, mediumOf, roleNames, sfBehavior, sfStyle, supportNames, timeSlotOf, weatherOf,
} from '../ai/op-records.ts';
import { ARCHETYPE_NAMES, Order, RadioType } from '../ai/types.ts';
import { Profile } from '../ai/roles.ts';

const HV = { radar: 0.85, tel: 0.95, mlrs: 0.75, smerch: 0.8, grad: 0.7, sam: 0.72, howitzer: 0.68 };
/** Importance bar for a special operation, and the minimum gap between two launches of one side (s). */
const SF_BAR = 0.75, SF_GAP = 150;
/**
 * Watchdog (no operation may stall): the longest a special operation runs before it breaks off (s), the longest it
 * waits for a dark window, the time budget of each stage while nothing changes (s), and how long a moving stage may go
 * without getting closer to its goal.
 */
const SF_MAX_TIME = 900, SF_WAIT_MAX = 120, SF_NO_PROGRESS = 75, SF_REACH = 1100;
/** After leaving cover: seconds before a sighting can send the team back to ground; and how often it may go to ground. */
const SF_REHOLD_COOLDOWN = 40, SF_MAX_HOLDS = 3;
/**
 * Team size each operation type is bundled to (5–9) from the faction's two standby teams: a quiet assassination or
 * vehicle theft goes light, a siege or a raid goes heavy. Same table for both factions.
 */
const SF_SIZE = [7, 8, 9, 5, 6, 8, 5, 8];
const SF_STAGE_BUDGET = [15, 40, 15, 300, 120, 15, 15, 180, 180, 40, 300, 90, 300, 300, 150];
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
  }

  /** Our side was shelled in the last two minutes (artillery / rocket impacts near our troops). */
  recentShelling(team, time) {
    const IF = this.fo.game.indirect;
    return !!(IF && IF.lastLaunchAt && time - IF.lastLaunchAt[1 - team] < 120);
  }

  note(t) { this.log.push(`t${this.fo.game.time.toFixed(0)} ${t}`); if (this.log.length > 80) this.log.shift(); this.fo.note(t); }

  tick(time) {
    const g = this.fo.game;
    for (const q of this.fo.squads) {
      if (q.sf === undefined || q.sf < 0 || q.team < 0 || !q.sfName || q.navalRaid) continue;
      if (q.sfOp) { this.run(q, time); continue; }
      q.sfStatus = XStatus.STANDBY;
      if (q.alive < 3 || time < (q.sfT || 0)) continue;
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
  contemplate(q, time, cmd) {
    const g = this.fo.game, B = g.ai.board, team = q.team, cand = this._c || (this._c = []);
    cand.length = 0;
    const known = (x, z, r = 60) => { let seen = false; B.each(team, time, 60, (i) => { if (!seen && (B.x[i] - x) ** 2 + (B.z[i] - z) ** 2 < r * r) seen = true; }); return seen; };
    const push = (type, imp, label, x, z, extra) => cand.push({ type, imp, label, x, z, t: time, ...extra });
    const dist = (x, z) => Math.hypot(x - q.cx, z - q.cz);
    let ourAir = 0;
    for (const v of g.vehicles.list) if (v.alive && v.occupied && v.team === team && v.isAircraft) ourAir++;
    // Out of reach: inside the enemy's walled base while it still stands (its gates and garrison make it a fortress
    // until its siege phase), or so far away that the team would spend the operation walking there.
    const foe = 1 - team, B0 = BASES[foe];
    const fortress = (x, z) => g.capture.phase[foe] !== 'siege' && B0 && (x - B0.x) * B0.inland < BASE.wall + 25 && Math.abs(z - B0.z) < BASE.halfLength + 25;
    const tooFar = (x, z) => dist(x, z) > SF_REACH;
    for (const v of g.vehicles.list) {
      if (!v.alive || v.isAircraft && v.altitude > 3) continue;
      const enemyOwned = v.occupied ? v.team !== team : v.spawn.team !== team;
      if (!enemyOwned || !known(v.pos.x, v.pos.z) || fortress(v.pos.x, v.pos.z) || tooFar(v.pos.x, v.pos.z)) continue;
      const hv = HV[v.def.type];
      if (hv) {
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
        const yaw = v.yaw, x = v.pos.x + Math.sin(yaw) * 180, z = v.pos.z + Math.cos(yaw) * 180;
        push(SfType.AMBUSH, v.def.type === 'ost' || column >= 1 ? 0.76 : 0.6, `${v.def.label} route`, x, z, { vehicle: v.id, ambush: true, why: column ? `${column + 1}-truck column` : '' });
      }
    }
    // POW rescue: a group of our prisoners in one place, or a valuable one (leader, SF, pilot, specialist).
    const groups = this._pg || (this._pg = new Map());
    groups.clear();
    for (const id of this.fo.pows) {
      const p = g.soldiers[id];
      if (!p || p.team !== team || p.pow !== 1) continue;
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
        if (s.alive && !recent(s.id) && known(s.pos.x, s.pos.z, 40)) push(SfType.ASSASSINATION, Math.min(0.82, 0.7 + 0.02 * (bm.nsq[b] - 4)), `${bm.names[b]} commander`, s.pos.x, s.pos.z, { victim: s.id, why: `commands ${bm.names[b]} (${bm.nsq[b]} squads)` });
      }
      const seen = new Set();
      for (const o of this.fo.squads) {
        if (o.team !== team || o.nemesis === undefined || o.nemesis < 0 || o.nemesis >= g.soldiers.length || seen.has(o.nemesis)) continue;
        seen.add(o.nemesis);
        const s = g.soldiers[o.nemesis], note = SO ? SO.notoriety(team, s.id) : 0;
        if (!s.alive || recent(s.id) || (s.kills || 0) < 5 || note < 60 || !known(s.pos.x, s.pos.z, 40)) continue;
        push(SfType.ASSASSINATION, Math.min(0.8, 0.66 + 0.02 * ((s.kills || 0) - 5)), `Nemesis ${s.callsign} ${s.id}`, s.pos.x, s.pos.z, { victim: s.id, why: `${s.kills} kills, notoriety ${note.toFixed(0)}` });
      }
    }
    // Capture: an enemy-held, empty objective deep in their rear.
    const F = g.ai.frontline;
    for (const f of g.capture.flags) {
      if (f.base || f.owner === team || f.owner < 0) continue;
      if (F && F.zoneAt(1 - team, f.x, f.z) !== 1) continue;
      if (cmd && cmd.enemyEst[g.capture.flags.indexOf(f)] > 1.5) continue;
      // Worth it when it flips the ticket bleed (we hold fewer flags) or the flag is an airfield / supply hub.
      const behind = g.capture.owned(team) < g.capture.owned(1 - team);
      const hub = /airfield|harbor|depot|supply/.test(f.kind || '');
      push(SfType.CAPTURE, behind ? 0.78 : hub ? 0.74 : 0.6, f.name, f.x, f.z, { flag: f.id, why: behind ? 'ends their ticket bleed on us' : hub ? 'a hub their front leans on' : '' });
    }
    // Raids and sieges on enemy checkpoints (relief / quick-stop sites raided; depots and relays besieged).
    if (this.fo.checkpoints) for (const c of this.fo.checkpoints) {
      if (c.dead || c.team === team || !known(c.x, c.z, 80)) continue;
      const raid = c.primary === 'QUICK_STOP' || c.primary === 'RELIEF_ZONE';
      // Only a checkpoint that keeps their front going: medical centre, supply depot or communications relay.
      const vital = /MEDICAL|SUPPLY|COMMUN/.test(String(c.primary || ''));
      push(raid ? SfType.RAID : SfType.SIEGE, vital ? 0.76 : 0.6, `${c.name}`, c.x, c.z, { checkpoint: c.id, why: vital ? `their ${String(c.primary).toLowerCase().replace(/_/g, ' ')}` : '' });
    }
    cand.sort((a, b) => b.imp - a.imp);
    const D = this.D.begin(q.id + 3100, time, 0.7, 0);
    for (let k = 0; k < cand.length && k < 24; k++) D.propose(k, cand[k].imp);
    for (let k = D.next(); k >= 0; k = D.next()) {
      const c = cand[k];
      // One team per target.
      if (this.fo.squads.some((o) => o !== q && o.team === team && o.sfOp && Math.hypot(o.sfOp.x - c.x, o.sfOp.z - c.z) < 60)) { D.check(true, false, 0, 0, 0); continue; }
      // Q1 a target · Q2 importance ≥ 75 % (never routine tasking) · Q3 benefit · Q4 reachable on its landmass · Q5 team
      // fit. One launch per side every 150 s, and a second team only for a target worth ≥ 85 %.
      const busy = this.fo.squads.some((o) => o !== q && o.team === team && o.sfOp);
      const gap = time - (this.lastLaunch[team] ?? -1e9) < SF_GAP;
      if (D.check(true, c.imp >= SF_BAR && !gap && (!busy || c.imp >= 0.85), c.imp, g.nav.sameLandmass ? g.nav.sameLandmass(q.cx, q.cz, c.x, c.z) : true, q.alive >= 3) !== 0) { this.stats.declined++; continue; }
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
      if (cur && cur !== home) this._transfer(s, cur, home);
    }
    op.bundled.length = 0;
  }

  launch(q, c, time, cmd) {
    const g = this.fo.game;
    this.bundle(q, c);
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
    if (!urgentNow && !darkSlot(c.slot) && c.weather === 2) for (let k = 1; k <= 2; k++) { const s2 = (c.slot + k) % 7; if (darkSlot(s2)) { c.waitSlot = s2; c.slot = s2; this.stats.standbyWindows++; break; } }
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
    if (q.alive === 0) { this.end(q, time, 'team lost', true); return; }
    // Standing by for its window (dark periods suit a stealth operation): nothing moves yet.
    if (op.waitSlot >= 0) {
      const env = g.environment, slot = env ? timeSlotOf(env.timeOfDay) : op.waitSlot, w = env ? weatherOf(env.weather) : 2;
      // (waiting for the dark is worth two minutes at most: then the operation goes in daylight)
      if (slot === op.waitSlot || darkSlot(slot) || w !== 2 || time - op.since > SF_WAIT_MAX) { op.waitSlot = -1; op.slot = slot; op.weather = w; op.stageT = time; this.note(`${q.sfName}: ${op.name} ${time - op.since > SF_WAIT_MAX ? 'stopped waiting for the dark' : `window reached (${TIME_SLOT_NAMES[slot]})`}`); }
      else { op.status = XStatus.STANDBY; q.sfStatus = XStatus.STANDBY; q.held = `${q.sfName}: ${op.name} standing by for ${TIME_SLOT_NAMES[op.waitSlot]}`; return; }
    }
    this.situation(q, time, S2);
    const odds = S2[0], detected = S2[1] > 0;
    if (detected && op.stage >= SfStage.LOCATING && op.stage <= SfStage.IDENTIFYING_PARAMETERS) this.stats.compromised = (this.stats.compromised || 0) + 1;
    // Target state.
    const tgtV = op.vehicle !== undefined ? g.vehicles.list[op.vehicle] : null;
    const victim = op.victim !== undefined ? g.soldiers[op.victim] : null;
    if (tgtV && tgtV.alive && !op.steal && !op.ambush) { op.x = tgtV.pos.x; op.z = tgtV.pos.z; }
    if (victim && victim.alive) { op.x = victim.pos.x; op.z = victim.pos.z; }
    const dist = Math.hypot(q.cx - op.x, q.cz - op.z);
    let done = op.done, valid = true;
    const cpOf = () => this.fo.checkpoints && this.fo.checkpoints.find((k) => k.id === op.checkpoint);
    if (op.type === SfType.DESTRUCTION) { done = !tgtV || !tgtV.alive; valid = true; }
    else if (op.type === SfType.POW_RESCUE) { const p = g.soldiers[op.pow]; done = !p.alive || p.pow !== 1; valid = p.alive && (p.pow === 1 || done); }
    else if (op.type === SfType.ASSASSINATION) { done = !victim || !victim.alive; valid = true; }
    else if (op.type === SfType.CAPTURE) { const f = g.capture.flags.find((k) => k.id === op.flag); done = f && f.owner === q.team; valid = !!f && !f.base; }
    else if (op.type === SfType.VEHICLE_CAPTURE) { done = !tgtV || !tgtV.alive || (tgtV.occupied && tgtV.team === q.team && this.home(q, tgtV.pos.x, tgtV.pos.z)); valid = !!tgtV && tgtV.alive && (!tgtV.occupied || tgtV.team === q.team); }
    else if (op.type === SfType.AMBUSH) { done = !tgtV || !tgtV.alive || (op.sprung && time - op.sprung > 20); valid = !!tgtV && tgtV.alive; }
    else if (op.type === SfType.RAID || op.type === SfType.SIEGE) { const c = cpOf(); done = !c || c.dead || c.team === q.team || (op.type === SfType.SIEGE && op.siegeT && time - op.siegeT > 90); valid = !!c && !c.dead; }
    op.done = done;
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
    const eyesOn = atObs && (staticTarget || B.strengthNear(q.team, op.x, op.z, 45, time, 6) > 0);
    if (atObs && !eyesOn) { if (op.blindT === undefined) op.blindT = time; } else op.blindT = undefined;
    // Nothing seen from 250 m: close to 140 m on the same bearing for a second look before calling the target lost
    // (mobile launchers move between fire missions; the first observation point is often just out of sight of them).
    if (op.blindT !== undefined && time - op.blindT > 25 && !op.obsMoved && op.stage === SfStage.REQUEST_INTEL) {
      const yaw = Math.atan2(op.obsX - op.x, op.obsZ - op.z);
      op.obsX = op.x + Math.sin(yaw) * 140; op.obsZ = op.z + Math.cos(yaw) * 140; op.obsMoved = true; op.blindT = undefined;
      op.stageT = time; op.bestD = 1e9; op.bestT = time;
      this.note(`${q.sfName}: nothing in sight of ${op.label}, closing to 140 m for a second look`);
    }
    const sit = this._sit || (this._sit = {});
    Object.assign(sit, {
      routeReady: !!op.routeX || this.route(q, op), gathered: near / Math.max(1, q.alive), intel, eyesOn, urgent, inserted: dist < 70 || !!op.inserted,
      atObservation: atObs, watchedBlind: op.blindT !== undefined ? time - op.blindT : 0, entryReady: !!op.entryX, atTarget: dist < strikeR,
      // Spotted far out (still 300 m+ from the target) the team breaks contact and carries on: it only goes to ground
      // when outnumbered, and only goes loud once it is close enough to finish the job.
      // Just back out of hiding (40 s): a glimpse of the team does not send it straight back to ground unless the
      // odds are plainly bad — otherwise odds hovering near 3:1 flip it between hiding and moving every few seconds.
      targetValid: valid, done, detected: detected && op.stage >= SfStage.LOCATING && op.stage <= SfStage.IDENTIFYING_PARAMETERS && (dist < 300 || odds > 3)
        && !(op.holdEndT !== undefined && time - op.holdEndT < SF_REHOLD_COOLDOWN && odds < 5), odds, casualties: lost, clear: odds < 0.5,
      home: this.home(q, q.cx, q.cz),
    });
    const prev = op.stage;
    op.stage = sfNextStage(op.stage, sit);
    if (prev === SfStage.REQUEST_INTEL && op.stage === SfStage.REPLANNING) op.lost = true; // the target was not where we thought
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
    if ((op.stage === SfStage.FINISHING || op.stage === SfStage.RETREATING || op.stage === SfStage.EXTRACTING) && (sit.home || op.release)) {
      this.end(q, time, done ? `objective achieved${op.release ? ' (released on the way home)' : ''}` : op.stalled ? `${op.stalled}${sit.home ? ', came home' : ', released in the field'}` : op.lost ? 'target not found, came home' : 'came home', !done);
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
    if (st === SfStage.LOCATING) goal = op.heli >= 0 ? -1 : Math.hypot(q.cx - (op.routeX ?? op.x), q.cz - (op.routeZ ?? op.z));
    else if (st === SfStage.REQUEST_INTEL && op.obsX !== undefined) goal = Math.hypot(q.cx - op.obsX, q.cz - op.obsZ);
    else if (st === SfStage.IDENTIFYING_PARAMETERS || st === SfStage.REPLANNING) goal = Math.max(0, dist - strikeR);
    else if (st === SfStage.FINISHING || st === SfStage.RETREATING || st === SfStage.EXTRACTING) goal = this.homeDist(q);
    if (goal >= 0 && goal < (op.bestD ?? 1e9) - 8) { op.bestD = goal; op.bestT = time; }
    const noProgress = goal >= 0 && time - (op.bestT ?? op.stageT) > SF_NO_PROGRESS;
    // A helicopter insertion that has not happened in two minutes: release the helicopter and walk.
    if (st === SfStage.LOCATING && op.heli >= 0 && time - op.heliT > 120 && !this.aboard(q)) {
      this.releaseLift(q, op);
      op.stageT = time; op.bestD = 1e9; op.bestT = time; op.locD0 = undefined;
      this.note(`${q.sfName}: no lift after ${(time - op.heliT).toFixed(0)} s — going in on foot`);
      return;
    }
    // The walk in on foot gets time for its length (about 2.8 m/s for a team moving tactically, plus a minute),
    // not a flat five minutes that a 1.4 km infiltration can never meet.
    if (st === SfStage.LOCATING && op.heli < 0 && goal >= 0 && op.locD0 === undefined) op.locD0 = goal;
    const budget = st === SfStage.LOCATING && op.locD0 !== undefined ? Math.max(SF_STAGE_BUDGET[st], op.locD0 / 2.8 + 60) : SF_STAGE_BUDGET[st];
    if (!noProgress && inStage < budget) return;
    let next = -1, why = '';
    switch (st) {
      case SfStage.PLANNING: next = SfStage.ASSEMBLING; break;
      case SfStage.ASSEMBLING: next = SfStage.RESEARCH; why = 'went with the men gathered'; break;
      case SfStage.RESEARCH: next = SfStage.LOCATING; break;
      case SfStage.REQUEST_INTEL: next = SfStage.LOCATING; why = 'acting on the intel it had'; break;
      case SfStage.LOCATING: next = op.done ? SfStage.FINISHING : SfStage.REPLANNING; why = 'infiltration stalled, going in direct'; break;
      case SfStage.ONSITE_CONTEMPLATING: next = SfStage.INDEPTH_PLANNING; break;
      case SfStage.INDEPTH_PLANNING: op.entryX = op.entryX ?? op.x; op.entryZ = op.entryZ ?? op.z; next = SfStage.IDENTIFYING_PARAMETERS; break;
      case SfStage.IDENTIFYING_PARAMETERS: next = SfStage.REPLANNING; why = 'stalk stalled, going loud'; break;
      case SfStage.EXECUTING: next = SfStage.CONSIDERING; op.stalled = op.done ? '' : 'execution stalled'; break;
      case SfStage.CONSIDERING: next = SfStage.FINISHING; break;
      case SfStage.HOLDING: next = SfStage.EXTRACTING; op.stalled = 'pinned down'; break;
      case SfStage.REPLANNING: next = SfStage.FINISHING; op.stalled = op.stalled || 'could not reach the target'; break;
      default: // FINISHING / RETREATING / EXTRACTING: the walk home is stuck — release the team where it is
        op.release = true; op.stalled = op.stalled || 'exfil stalled'; break;
    }
    this.stats.watchdog = (this.stats.watchdog || 0) + 1;
    if (next >= 0) {
      if (op.heli >= 0 && !this.aboard(q)) this.releaseLift(q, op);
      this.note(`${q.sfName}: ${SF_STAGE_NAMES[st]} stalled after ${inStage.toFixed(0)} s${why ? ` — ${why}` : ''}`);
      op.stage = next;
    }
  }

  /** Anyone of the team inside a vehicle. */
  aboard(q) {
    const g = this.fo.game;
    for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && s.alive && s.vehicle) return true; }
    return false;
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

  /** Most concealed approach: 8 bearings around the target at 150 m, by foliage / buildings and known enemies. */
  route(q, op) {
    const g = this.fo.game, fol = g.ai.foliage, urb = g.ai.urban, B = g.ai.board;
    let best = -1, bx = 0, bz = 0;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, x = op.x + Math.sin(a) * 150, z = op.z + Math.cos(a) * 150;
      if (!g.map.terrain.inBounds(x, z, 10) || g.nav.blocked(x, z)) continue;
      const u = (fol ? fol.at(x, z) : 0) + (urb ? urb.at(x, z) * 0.8 : 0) - B.strengthNear(q.team, x, z, 100, g.time, 30) * 0.3 - Math.hypot(x - q.cx, z - q.cz) / 3000;
      if (u > best) { best = u; bx = x; bz = z; }
    }
    if (best === -1) { bx = op.x; bz = op.z; }
    op.routeX = bx; op.routeZ = bz;
    return true;
  }

  home(q, x, z) {
    const g = this.fo.game;
    for (const f of g.capture.flags) if (f.owner === q.team && (f.x - x) ** 2 + (f.z - z) ** 2 < 90 * 90) return true;
    return false;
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
        if (L && L.alive) { sig.smoke(L, L.pos.x, L.pos.z, 'green'); g.ai.radio.publish(RadioType.EXTRACT_REQUEST, q.team, L.id, q.id, L.pos.x, L.pos.y, L.pos.z, -1, 4, time); }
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
    q.holdFireUntil = 0;
    switch (op.stage) {
      case SfStage.PLANNING: case SfStage.RESEARCH: case SfStage.ONSITE_CONTEMPLATING: case SfStage.INDEPTH_PLANNING: q.holdFireUntil = time + 3; break;
      case SfStage.ASSEMBLING: { const L = q.leader >= 0 ? g.soldiers[q.leader] : null; if (L) go(L.pos.x, L.pos.z, 12); break; }
      case SfStage.REQUEST_INTEL: go(op.obsX, op.obsZ, 25); q.holdFireUntil = time + 3; break;
      case SfStage.LOCATING: {
        // Far from the infiltration point and a helicopter free: an advanced air insertion (mode by terrain and
        // threat, rooftop drops allowed for SF); otherwise on foot.
        if (op.heli === undefined) {
          op.heli = -1;
          const orch = g.ai.orchestrator, cmd = g.ai.commanders[q.team];
          const heli = Math.hypot(q.cx - op.routeX, q.cz - op.routeZ) > 900 && orch.idleTransport ? orch.idleTransport(q.team) : -1;
          if (heli >= 0 && cmd.insertionFor) {
            const P = this._p || (this._p = new Float32Array(2)); P[0] = op.routeX; P[1] = op.routeZ;
            const m = cmd.insertionFor(op.routeX, op.routeZ, false, true, P);
            if (orch.requestInsertion(heli, q, P[0], P[1], m, time)) { op.heli = heli; op.heliT = time; this.stats.airInsertions = (this.stats.airInsertions || 0) + 1; }
          }
        }
        if (op.heli >= 0) { if (q.vehicle < 0 && q.order !== Order.AIRLIFT && time - op.heliT > 8) op.inserted = true; break; }
        go(op.routeX, op.routeZ, 25); q.holdFireUntil = time + 3; if (Math.hypot(q.cx - op.routeX, q.cz - op.routeZ) < 40) op.inserted = true; break;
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
        let best = null, bd = 1e12;
        for (const f of g.capture.flags) if (f.owner === q.team) { const d = (f.x - q.cx) ** 2 + (f.z - q.cz) ** 2; if (d < bd) { bd = d; best = f; } }
        if (best) go(best.x, best.z, 30);
        if (op.stage === SfStage.FINISHING) q.holdFireUntil = time + 3;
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
        const s = tgtV && near(tgtV.pos.x, tgtV.pos.z, 9);
        if (s && tgtV.alive) { if (g.vdmg) g.vdmg.demolish(tgtV, s); else tgtV.damage(tgtV.def.health * 0.6, s); g.combat.blast(tgtV.pos.x, tgtV.pos.y, tgtV.pos.z, 5, 60, s, 'DEMOLITION', true); this.fo.stats.sfStrikes++; }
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
        const close = tgtV && tgtV.alive && Math.hypot(tgtV.pos.x - op.x, tgtV.pos.z - op.z) < 45;
        if (close && !op.sprung) op.sprung = time;
        if (!op.sprung) q.holdFireUntil = time + 3;
        if (!tgtV || !tgtV.alive || time - op.since > 240) op.done = true;
        break;
      }
      case SfType.RAID: {
        const c = this.fo.checkpoints && this.fo.checkpoints.find((k) => k.id === op.checkpoint);
        q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 10;
        if (c && !c.dead && near(c.x, c.z, 12) && this.fo.demolishCheckpoint) { this.fo.demolishCheckpoint(c, 'SF raid'); op.done = true; }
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
    if (aborted) this.stats.aborted++; else this.stats.completed++;
    if (g.learning && op) g.learning.opClosed(q.team, op, aborted ? 1 : 0); // FAILED / SUCCEEDED
    for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.vengeTarget >= 0) s.vengeTarget = -1; }
    if (op && op.vehicle !== undefined) { const v = g.vehicles.list[op.vehicle]; if (v) v.sfDrive = null; }
    this.note(`${q.sfName}: ${op ? SF_TYPE_NAMES[op.type] : 'operation'} finished — ${why}; ${X_STATUS_NAMES[XStatus.FINISHED]}, back on HQ standby`);
    if (op) {
      op.status = XStatus.FINISHED;
      const r = this.recordOf(q, op);
      r.outcome = `${aborted ? 'ABORTED' : 'DONE'}: ${why}`; r.endedAt = time;
      this.history.push(r); if (this.history.length > 16) this.history.shift();
    }
    this.unbundle(q, op);
    q.sfOp = null; q.sfStatus = XStatus.STANDBY; q.held = `${q.sfName} on HQ standby`; q.holdFireUntil = 0;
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
