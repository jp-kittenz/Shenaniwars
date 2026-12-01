import { CONFIG } from '../core/config.js';
import { Deliberation, Domain } from '../ai/deliberation.ts';
import { SfStatus, SF_STATUS_NAMES, SfType, SF_TYPE_NAMES, SfPhase, SF_PHASE_NAMES, sfNextPhase } from '../ai/operations.ts';
import { Order, RadioType } from '../ai/types.ts';

const HV = { radar: 0.85, tel: 0.95, mlrs: 0.75, smerch: 0.8, grad: 0.7, sam: 0.7, howitzer: 0.65 };
const STEAL = { mbt: 0.8, ht: 0.78, sam: 0.72, ost: 0.7, transportheli: 0.7, spaag: 0.68, ifv: 0.66 };
const STATUS_OF = [2, 2, 2, 3, 3, 4, 4, 4, 4, 4, 5, 4, 4, 4, 4];

/**
 * Special operations (Milestone 4): the named SF teams (Spetkrill, TSB Omega Group / Alpha Force, Viper Team-8)
 * stand by at their HQ and launch only on an operation worth ≥ 65 % — eight operating types (POW rescue, capture,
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
    this.stats = { launched: 0, byType: new Array(8).fill(0), completed: 0, aborted: 0, fallbacks: { goLoud: 0, evasion: 0, extraction: 0, scatter: 0 }, phases: new Array(15).fill(0) };
    this.log = [];
  }

  note(t) { this.log.push(`t${this.fo.game.time.toFixed(0)} ${t}`); if (this.log.length > 80) this.log.shift(); this.fo.note(t); }

  tick(time) {
    const g = this.fo.game;
    for (const q of this.fo.squads) {
      if (q.sf === undefined || q.sf < 0 || q.team < 0 || !q.sfName) continue;
      if (q.sfOp) { this.run(q, time); continue; }
      q.sfStatus = SfStatus.STANDBY;
      if (q.alive < 3 || time < (q.sfT || 0)) continue;
      q.sfT = time + 10;
      q.sfStatus = SfStatus.CONTEMPLATING;
      this.contemplate(q, time, g.ai.commanders[q.team]);
      if (!q.sfOp) q.sfStatus = SfStatus.STANDBY;
    }
  }

  /** Candidates of the eight types from what the side knows (observations, battalions, nemeses, prisoners, convoys). */
  contemplate(q, time, cmd) {
    const g = this.fo.game, B = g.ai.board, team = q.team, cand = this._c || (this._c = []);
    cand.length = 0;
    const known = (x, z, r = 60) => { let seen = false; B.each(team, time, 60, (i) => { if (!seen && (B.x[i] - x) ** 2 + (B.z[i] - z) ** 2 < r * r) seen = true; }); return seen; };
    const push = (type, imp, label, x, z, extra) => cand.push({ type, imp, label, x, z, t: time, ...extra });
    for (const v of g.vehicles.list) {
      if (!v.alive || v.isAircraft && v.altitude > 3) continue;
      const enemyOwned = v.occupied ? v.team !== team : v.spawn.team !== team;
      if (!enemyOwned || !known(v.pos.x, v.pos.z)) continue;
      const hv = HV[v.def.type];
      if (hv) push(SfType.DESTRUCTION, hv, v.def.label, v.pos.x, v.pos.z, { vehicle: v.id });
      const st = STEAL[v.def.type];
      if (st && !v.occupied && v.health > v.def.health * 0.6) push(SfType.VEHICLE_CAPTURE, st, v.def.label, v.pos.x, v.pos.z, { vehicle: v.id, steal: true });
      // A supply run on the move: an ambush ahead of it on its road.
      if (v.occupied && (v.def.role === 'supply' || v.def.medical === undefined && v.def.type === 'ost') && v.speed > 3) {
        const yaw = v.yaw, x = v.pos.x + Math.sin(yaw) * 180, z = v.pos.z + Math.cos(yaw) * 180;
        push(SfType.AMBUSH, 0.66, `${v.def.label} route`, x, z, { vehicle: v.id, ambush: true });
      }
    }
    for (const id of this.fo.pows) {
      const p = g.soldiers[id];
      if (p && p.team === team && p.pow === 1) push(SfType.POW_RESCUE, 0.7, `prisoner #${id}`, p.pos.x, p.pos.z, { pow: id });
    }
    // Squad assassination: an enemy battalion commander or an observed Nemesis.
    const bm = g.ai.battalions;
    if (bm) for (let b = 0; b < bm.active.length; b++) {
      if (!bm.active[b] || bm.team[b] === team || bm.cmdSoldier[b] < 0) continue;
      const s = g.soldiers[bm.cmdSoldier[b]];
      if (s.alive && known(s.pos.x, s.pos.z, 40)) push(SfType.ASSASSINATION, 0.72, `${bm.names[b]} commander`, s.pos.x, s.pos.z, { victim: s.id });
    }
    for (const o of this.fo.squads) {
      if (o.team !== team || o.nemesis === undefined || o.nemesis < 0 || o.nemesis >= g.soldiers.length) continue;
      const s = g.soldiers[o.nemesis];
      if (s.alive && known(s.pos.x, s.pos.z, 40)) push(SfType.ASSASSINATION, 0.68, `Nemesis ${s.callsign} ${s.id}`, s.pos.x, s.pos.z, { victim: s.id });
    }
    // Capture: an enemy-held, empty objective deep in their rear.
    const F = g.ai.frontline;
    for (const f of g.capture.flags) {
      if (f.base || f.owner === team || f.owner < 0) continue;
      if (F && F.zoneAt(1 - team, f.x, f.z) !== 1) continue;
      if (cmd && cmd.enemyEst[g.capture.flags.indexOf(f)] > 1.5) continue;
      push(SfType.CAPTURE, 0.66, f.name, f.x, f.z, { flag: f.id });
    }
    // Raids and sieges on enemy checkpoints (relief / quick-stop sites raided; depots and relays besieged).
    if (this.fo.checkpoints) for (const c of this.fo.checkpoints) {
      if (c.dead || c.team === team || !known(c.x, c.z, 80)) continue;
      const raid = c.primary === 'QUICK_STOP' || c.primary === 'RELIEF_ZONE';
      push(raid ? SfType.RAID : SfType.SIEGE, raid ? 0.68 : 0.66, `${c.name}`, c.x, c.z, { checkpoint: c.id });
    }
    cand.sort((a, b) => b.imp - a.imp);
    const D = this.D.begin(q.id + 3100, time, 0.7, 0);
    for (let k = 0; k < cand.length && k < 24; k++) D.propose(k, cand[k].imp);
    for (let k = D.next(); k >= 0; k = D.next()) {
      const c = cand[k];
      // One team per target.
      if (this.fo.squads.some((o) => o !== q && o.team === team && o.sfOp && Math.hypot(o.sfOp.x - c.x, o.sfOp.z - c.z) < 60)) { D.check(true, false, 0, 0, 0); continue; }
      // Q1 a target · Q2 importance ≥ 65 % (never routine tasking) · Q3 benefit · Q4 reachable on its landmass · Q5 team fit.
      if (D.check(true, c.imp >= 0.65, c.imp, g.nav.sameLandmass ? g.nav.sameLandmass(q.cx, q.cz, c.x, c.z) : true, q.alive >= 3) !== 0) continue;
      D.choose(k);
      this.launch(q, c, time, cmd);
      return;
    }
    D.none();
  }

  launch(q, c, time, cmd) {
    const g = this.fo.game;
    q.sfOp = c; c.phase = SfPhase.TARGET_SELECTION; c.since = time; c.alive0 = q.alive; c.detected = false; c.done = false;
    q.sfStatus = SfStatus.PLANNING;
    q.held = `${q.sfName}: ${SF_TYPE_NAMES[c.type]}`;
    // Back-compat fields read elsewhere (POW rescue in field-ops, one team per target).
    c.kind = SF_TYPE_NAMES[c.type];
    this.stats.launched++; this.stats.byType[c.type]++; this.fo.stats.sfOps++;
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
    const recon = g.ai.recon;
    if (q.alive === 0) { this.end(q, time, 'team lost', true); return; }
    this.situation(q, time, S2);
    const odds = S2[0], detected = S2[1] > 0;
    if (detected && op.phase >= SfPhase.INSERTION && op.phase <= SfPhase.STALK) op.detected = true;
    // Target state.
    const tgtV = op.vehicle !== undefined ? g.vehicles.list[op.vehicle] : null;
    const victim = op.victim !== undefined ? g.soldiers[op.victim] : null;
    if (tgtV && tgtV.alive && !op.steal && !op.ambush) { op.x = tgtV.pos.x; op.z = tgtV.pos.z; }
    if (victim && victim.alive) { op.x = victim.pos.x; op.z = victim.pos.z; }
    const dist = Math.hypot(q.cx - op.x, q.cz - op.z);
    let done = op.done;
    if (op.type === SfType.DESTRUCTION) done = !tgtV || !tgtV.alive;
    else if (op.type === SfType.POW_RESCUE) done = !g.soldiers[op.pow].alive || g.soldiers[op.pow].pow !== 1;
    else if (op.type === SfType.ASSASSINATION) done = !victim || !victim.alive;
    else if (op.type === SfType.CAPTURE) done = g.capture.flags.find((f) => f.id === op.flag)?.owner === q.team;
    else if (op.type === SfType.VEHICLE_CAPTURE) done = !tgtV || !tgtV.alive || (tgtV.occupied && tgtV.team === q.team && this.home(q, tgtV.pos.x, tgtV.pos.z));
    else if (op.type === SfType.AMBUSH) done = !tgtV || !tgtV.alive || (op.sprung && time - op.sprung > 20);
    else if (op.type === SfType.RAID || op.type === SfType.SIEGE) { const c = this.fo.checkpoints && this.fo.checkpoints.find((k) => k.id === op.checkpoint); done = !c || c.dead || c.team === q.team || (op.type === SfType.SIEGE && op.siegeT && time - op.siegeT > 90); }
    op.done = done;
    const urgent = op.type === SfType.POW_RESCUE || op.type === SfType.AMBUSH || (tgtV && tgtV.speed > 3);
    const intel = recon ? recon.confidenceAt(q.team, op.x, op.z, 40) : 0;
    const strikeR = op.type === SfType.ASSASSINATION ? 60 : op.type === SfType.AMBUSH ? 30 : op.type === SfType.SIEGE ? 220 : 25;
    const lost = 1 - q.alive / Math.max(1, op.alive0);
    const prev = op.phase;
    op.phase = sfNextPhase(op.phase, Math.max(intel, op.phase >= SfPhase.INFILTRATION_ROUTE ? 1 : 0), urgent, !!op.routeX || this.route(q, op),
      q.ammoAvg > 0.5, dist < 70 || op.inserted, dist < strikeR, done, op.detected, odds, lost, odds < 0.5, this.home(q, q.cx, q.cz));
    if (op.phase !== prev) {
      this.stats.phases[op.phase]++;
      if (op.phase === SfPhase.GO_LOUD) this.stats.fallbacks.goLoud++;
      if (op.phase === SfPhase.EVASION) this.stats.fallbacks.evasion++;
      if (op.phase === SfPhase.EMERGENCY_EXTRACTION) this.stats.fallbacks.extraction++;
      if (op.phase === SfPhase.ABORT_SCATTER) this.stats.fallbacks.scatter++;
      this.note(`${q.sfName}: ${SF_PHASE_NAMES[prev]} → ${SF_PHASE_NAMES[op.phase]} (${SF_TYPE_NAMES[op.type]}, ${dist.toFixed(0)} m, odds ${odds.toFixed(1)}${op.detected ? ', compromised' : ''})`);
      this.enter(q, op, time);
    }
    q.sfStatus = STATUS_OF[op.phase];
    q.held = `${q.sfName}: ${SF_TYPE_NAMES[op.type]} · ${SF_PHASE_NAMES[op.phase]}`;
    this.act(q, op, time, dist, tgtV, victim);
    if (op.phase === SfPhase.DEBRIEF) this.end(q, time, done ? 'objective achieved' : 'came home', !done);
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

  /** On entering a phase. */
  enter(q, op, time) {
    const g = this.fo.game, L = q.leader >= 0 ? g.soldiers[q.leader] : null, sig = this.fo.signals;
    switch (op.phase) {
      case SfPhase.KIT_PREP:
        // Kit check at the HQ: magazines topped up before going out.
        for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive && this.home(q, s.pos.x, s.pos.z)) for (const w of s.weapons) if (w.reserve !== Infinity) w.reserve = Math.max(w.reserve, w.def.reserve); }
        break;
      case SfPhase.BREAK_CONTACT:
        if (L && L.alive) sig.smoke(L, L.pos.x + Math.sin(Math.atan2(op.x - L.pos.x, op.z - L.pos.z)) * 12, L.pos.z + Math.cos(Math.atan2(op.x - L.pos.x, op.z - L.pos.z)) * 12, 'white');
        break;
      case SfPhase.GO_LOUD:
        if (L && L.alive) { sig.smoke(L, op.x, op.z, 'red'); g.ai.radio.publish(RadioType.CAS_REQUEST, q.team, L.id, q.id, op.x, g.map.terrain.height(op.x, op.z), op.z, -1, 3, time); }
        break;
      case SfPhase.EMERGENCY_EXTRACTION:
        if (L && L.alive) { sig.smoke(L, L.pos.x, L.pos.z, 'green'); g.ai.radio.publish(RadioType.EXTRACT_REQUEST, q.team, L.id, q.id, L.pos.x, L.pos.y, L.pos.z, -1, 4, time); }
        break;
    }
  }

  /** Each tick: orders for the phase. */
  act(q, op, time, dist, tgtV, victim) {
    const g = this.fo.game;
    const go = (x, z, r, order = Order.MOVE) => { q.order = order; q.destX = x; q.destZ = z; q.destR = r; q.axisDone = true; };
    q.holdFireUntil = 0;
    switch (op.phase) {
      case SfPhase.TARGET_SELECTION: case SfPhase.INTEL_DEEP_SCAN: {
        // Eyes on: the recon specialist works to an observation point 250 m short of the target.
        const yaw = Math.atan2(q.cx - op.x, q.cz - op.z);
        go(op.x + Math.sin(yaw) * 250, op.z + Math.cos(yaw) * 250, 25);
        q.holdFireUntil = time + 3;
        break;
      }
      case SfPhase.INFILTRATION_ROUTE: case SfPhase.KIT_PREP: break;
      case SfPhase.INSERTION: {
        // Far from the infiltration point and a helicopter free: an air insertion (mode by terrain and threat,
        // rooftop drops allowed for SF); otherwise on foot.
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
      case SfPhase.STALK: go(op.x, op.z, 15); q.holdFireUntil = time + 3; break;
      case SfPhase.GO_LOUD: case SfPhase.STRIKE: go(op.x, op.z, 12, Order.ATTACK); break;
      case SfPhase.EXECUTION: this.execute(q, op, time, dist, tgtV, victim); break;
      case SfPhase.BREAK_CONTACT: case SfPhase.EXFIL: case SfPhase.ABORT_SCATTER: case SfPhase.EMERGENCY_EXTRACTION: {
        let best = null, bd = 1e12;
        for (const f of g.capture.flags) if (f.owner === q.team) { const d = (f.x - q.cx) ** 2 + (f.z - q.cz) ** 2; if (d < bd) { bd = d; best = f; } }
        if (best) go(best.x, best.z, 30);
        if (op.phase === SfPhase.EXFIL) q.holdFireUntil = time + 3;
        break;
      }
      case SfPhase.EVASION: {
        // Break line of sight into the densest cover within 120 m and lie low until the sweep passes.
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
        if (s && tgtV.alive) { tgtV.damage(tgtV.def.health * 0.6, s); g.combat.blast(tgtV.pos.x, tgtV.pos.y, tgtV.pos.z, 5, 60, s, 'DEMOLITION', true); this.fo.stats.sfStrikes++; }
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
    this.note(`${q.sfName}: ${op ? SF_TYPE_NAMES[op.type] : 'operation'} finished — ${why}; ${SF_STATUS_NAMES[SfStatus.FINISHED]}, back on HQ standby`);
    q.sfOp = null; q.sfStatus = SfStatus.STANDBY; q.held = `${q.sfName} on HQ standby`; q.holdFireUntil = 0;
    const base = g.map.bases[q.team], bf = base ? g.capture.flags[base.flag] : null;
    if (bf) { q.order = Order.MOVE; q.destX = bf.x; q.destZ = bf.z; q.destR = 30; q.planTime = -100; }
    void time;
  }

  report() {
    return { ...this.stats, byType: Object.fromEntries(SF_TYPE_NAMES.map((n, i) => [n, this.stats.byType[i]])),
      phases: Object.fromEntries(SF_PHASE_NAMES.map((n, i) => [n, this.stats.phases[i]]).filter((e) => e[1])),
      teams: this.fo.squads.filter((q) => q.sfName).map((q) => q.held), log: this.log.slice(-10) };
  }
}
