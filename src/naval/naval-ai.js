import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { box, merge } from '../entities/models/kit.js';
import { NCU_ACT } from '../entities/soldier-rig.js';
import { Order, Posture, Insert } from '../ai/types.ts';
import { BASES, BASE, baseToWorld } from '../world/layout.js';

/**
 * Naval tasking: what each side's warships do.
 *  - Station keeping and patrols: escorts (cruiser, destroyer, frigate, corvette) work patrol legs off their own coast;
 *    the carrier keeps her station off the base (her aircraft do her fighting).
 *  - Surface action: an enemy warship inside 3.3 km of one of ours draws the nearest escorts in to gun range (they
 *    stand off at ~1.4 km and fight it out with guns and missiles).
 *  - Damage: a ship badly holed, flooding or with her engine room knocked about retires to her station off the base.
 *  - Amphibious assault (the amphibious assault ship, with an escort): she sails to a stand-off point ~600 m off the
 *    target, puts two infantry squads ashore in her landing craft (LCMs from the well deck) and an idle transport
 *    helicopter flies a third in. The target is a coastal objective the side does not hold, PAPA first; a side that
 *    holds PAPA can instead land at the enemy base itself (its harbour, beside the harbour HQ): PAPA is the stepping
 *    stone on the sea lane to the far coast. Her escort and the PAPA battery cover the run in.
 */

const TICK = 4, DETECT = 3300, STANDOFF = 1400, OP_FIRST = 420, OP_GAP = 600;
const _v = new THREE.Vector3();
const ESCORT = new Set(['cruiser', 'destroyer', 'frigate', 'corvette']);

export class NavalTasking {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.sys = game.ships;
    this.time = 0;
    this._t = 0;
    // in harbour at the start; the escorts' first sorties staggered (not all at once), the carrier out to her flying box
    let k = 0;
    for (const s of this.sys.list) {
      s.home = { x: s.pos.x, z: s.pos.z }; s.task = 'port'; s.leg = 0; s.op = null;
      s.taskUntil = s.def.cls === 'carrier' ? 90 : s.def.cls === 'amphib' ? 1e9 : 45 + (k++ % 4) * 70 + Math.random() * 40;
    }
    /** amphibious operation per side */
    this.ops = [null, null];
    this.lastOp = [-1e9, -1e9];
    /** landing craft under way: {team, op, pos, yaw, speed, crew: Soldier[], q, mesh, tx, tz, t} */
    this.craft = [];
    this.papa = game.map.flags.findIndex((f) => f.kind === 'island-papa');
    this.stats = { patrols: 0, actions: 0, retired: 0, ops: 0, opsOnBase: 0, landed: 0, ashore: 0, airInserts: 0, airEmbarks: 0, airEmbarked: 0, shipHeliInserts: 0 };
    this._geo = null;
  }

  flags() { return this.game.capture ? this.game.capture.flags : this.game.map.flags; }

  /** Whether a side holds PAPA. */
  holdsPapa(team) { const f = this.flags()[this.papa]; return !!f && f.owner === team; }

  update(dt) {
    this.time += dt;
    this._craftStep(dt);
    if ((this._t += dt) < TICK) return;
    this._t = 0;
    for (const s of this.sys.list) this._ship(s);
    for (let t = 0; t < 2; t++) {
      if (this.ops[t]) { if (this._opStep(this.ops[t])) this._opEnd(this.ops[t]); }
      // (the theatre commander's naval planner decides amphibious operations when there is one: ai/naval-planner.ts)
      else if (!this._planned(t) && this.game.time > OP_FIRST && this.time - this.lastOp[t] > OP_GAP) this._considerOp(t);
    }
  }

  // ------------------------------------------------------------------------------------------------ ships

  _ship(s) {
    const sys = this.sys;
    // (the respawnable craft are tasked by the theatre commander through craft-ops.js)
    if (s.def.small || !s.alive || s.abandon || s.op) return;
    const flooded = s.flood.reduce((a, b) => a + b, 0) / s.flood.length;
    // badly hurt: back to her station and stay there
    if (sys.condition(s) < 0.4 || flooded > 0.2 || s.modules.engine < 0.35) {
      if (s.task !== 'retire') { s.task = 'retire'; this.stats.retired++; this._home(s, 0.7); }
      return;
    }
    const carrier = s.def.cls === 'carrier';
    if (!ESCORT.has(s.def.cls) && !carrier) return;
    // an enemy warship close: in to gun range (escorts; the carrier keeps clear and lets her aircraft fight)
    let foe = null, fd = DETECT;
    for (const o of sys.list) {
      if (!o.alive || o.team === s.team) continue;
      const d = Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z);
      if (d < fd) { fd = d; foe = o; }
    }
    if (foe && !carrier && !(s.atBerth && fd > DETECT * 0.8)) {
      if (s.task !== 'action' || s.foe !== foe || this.time > s.taskUntil) {
        if (s.task !== 'action') this.stats.actions++;
        s.task = 'action'; s.foe = foe; s.taskUntil = this.time + 40;
        const k = STANDOFF / Math.max(1, fd);
        // (a firing position with sea room: the standoff point moved off any shoal)
        const p = sys.seaRoomNear(s.def.T, foe.pos.x + (s.pos.x - foe.pos.x) * k, foe.pos.z + (s.pos.z - foe.pos.z) * k, s.def.L * 0.3 + 60);
        if (p) sys.goTo(s, p.x, p.z, fd > STANDOFF + 300 ? 1 : 0.4);
      }
      return;
    }
    if (s.task === 'action') { s.task = 'patrol'; s.taskUntil = this.time + 120; s.station = s.station || this._station(s); s.leg = 0; }
    // the sortie cycle: in port (alongside, brow down) → out to a station → a racetrack on it → home again
    if (s.task === 'port') {
      if (this.time < s.taskUntil || !s.atBerth) return;
      // (no more than two escorts of a side at sea on routine patrol at once)
      const out = sys.list.filter((o) => o.team === s.team && o.alive && ESCORT.has(o.def.cls) && (o.task === 'patrol' || o.task === 'transit')).length;
      if (!carrier && out >= 2) { s.taskUntil = this.time + 40; return; }
      s.station = this._station(s); s.leg = 0;
      sys.goTo(s, s.station.ax, s.station.az, carrier ? 0.55 : 0.75);
      s.task = 'transit'; s.taskUntil = this.time + (carrier ? 900 + Math.random() * 300 : 420 + Math.random() * 240);
      this.stats.patrols++;
      return;
    }
    if (s.task === 'transit' || s.task === 'patrol') {
      if (this.time > s.taskUntil) { s.task = 'home'; this._home(s, 0.7); return; }
      // on station: steam between its two ends, slow (the carrier into the wind for her aircraft)
      if (s.order.kind === 'hold' || (s.order.kind === 'goto' && Math.hypot(s.order.x - s.pos.x, s.order.z - s.pos.z) < Math.max(120, s.def.L * 0.7))) {
        s.task = 'patrol';
        const st = s.station, a = s.leg++ % 2;
        sys.goTo(s, a ? st.ax : st.bx, a ? st.az : st.bz, carrier ? 0.4 : 0.5);
      }
      return;
    }
    if (s.task === 'home' && s.atBerth) { s.task = 'port'; s.taskUntil = this.time + 180 + Math.random() * 200; }
  }

  /** Back alongside her berth (tugs, astern up the line); or to her anchorage if she has no berth. */
  _home(s, speed) {
    if (s.berth) this.sys.returnToBerth(s, speed);
    else this.sys.goTo(s, s.home.x, s.home.z, speed);
  }

  /**
   * A patrol station for her: two ends ~1 km apart across the threat axis. The carrier's is her flying box well out
   * off the base; escorts take the harbour approaches picket or the screen toward PAPA (alternately by hull).
   */
  _station(s) {
    const B = s.berth, sys = this.sys, def = s.def, carrier = def.cls === 'carrier';
    const b = BASES.find((q) => q.team === s.team) || BASES[s.team];
    const ox = B ? B.ax : s.home.x, oz = B ? B.az : s.home.z;
    const lane = baseToWorld(b, 0, 1), lx = lane.x - b.x, lz = lane.z - b.z;
    const papa = this.flags()[this.papa];
    let cx, cz;
    const pick = s.id + (s.leg2 = (s.leg2 || 0) + 1);
    if (carrier && papa) { cx = ox + (papa.x - ox) * 0.45; cz = oz + (papa.z - oz) * 0.45; }
    else if (papa && pick % 3 === 0) { cx = ox + (papa.x - ox) * 0.4; cz = oz + (papa.z - oz) * 0.4; }
    else { const k = pick % 3 === 1 ? 1 : -1; cx = ox + lx * k * 1100; cz = oz + lz * k * 1100; }
    // sea room for her racetrack: the centre where there is plenty, the two ends along the roomiest bearing
    const need = def.L / 2 + def.turnR * 0.6, h = carrier ? 650 : 480;
    const c = sys.seaRoomNear(def.T, cx, cz, need) || sys.seaRoomNear(def.T, cx, cz, need * 0.5) || { x: ox, z: oz };
    let best = null, bs = -1;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 8, dx = Math.sin(a), dz = Math.cos(a);
      const r = Math.min(sys.clearAt(def.T, c.x + dx * h, c.z + dz * h), sys.clearAt(def.T, c.x - dx * h, c.z - dz * h));
      if (r > bs) { bs = r; best = [dx, dz]; }
    }
    const [dx, dz] = best;
    return { ax: c.x + dx * h, az: c.z + dz * h, bx: c.x - dx * h, bz: c.z - dz * h };
  }

  // ------------------------------------------------------------------------------------------------ amphibious ops

  _considerOp(team) {
    const g = this.game, sys = this.sys;
    const amph = sys.list.find((s) => s.team === team && s.def.cls === 'amphib' && s.alive && !s.abandon && sys.condition(s) > 0.6);
    if (!amph || amph.task === 'retire') return;
    const squads = this._landingSquads(team, 2);
    if (squads.length < 2) return;
    // the target: the enemy base (PAPA held) or the coastal objective we do not hold (PAPA first, then nearest home)
    const flags = this.flags(), base = BASES.find((b) => b.team === team) || BASES[team];
    let tgt = null;
    if (this.holdsPapa(team) && Math.random() < 0.7) {
      const eb = BASES.find((b) => b.team !== team) || BASES[1 - team];
      const beach = baseToWorld(eb, BASE.coast - 4, -300), hq = baseToWorld(eb, -12, -252), sea = baseToWorld(eb, BASE.coast - 620, -300);
      tgt = { name: 'ENEMY BASE', flag: null, bx: beach.x, bz: beach.z, ax: hq.x, az: hq.z, sx: sea.x, sz: sea.z, base: true };
    } else {
      let best = null, bs = 1e18;
      for (const f of flags) {
        if (f.base || f.owner === team || !/harbor|island/.test(f.kind)) continue;
        const score = Math.hypot(f.x - base.x, f.z - base.z) - (f.kind === 'island-papa' ? 2500 : 0);
        if (score < bs) { bs = score; best = f; }
      }
      if (!best) return;
      const st = this._standoff(best.x, best.z, amph);
      if (!st) return;
      tgt = { name: best.name, flag: best, bx: best.x, bz: best.z, ax: best.x, az: best.z, sx: st.x, sz: st.z, base: false };
    }
    const escort = sys.list.filter((s) => s.team === team && s.alive && !s.abandon && !s.op && (s.def.cls === 'frigate' || s.def.cls === 'corvette' || s.def.cls === 'destroyer') && s.task !== 'retire')
      .sort((a, b) => (a.def.cls === 'frigate' ? 0 : 1) - (b.def.cls === 'frigate' ? 0 : 1))[0] || null;
    // (alongside with her vehicles out on the quay: she takes them back aboard first, then sails)
    const op = { team, ship: amph, escort, tgt, phase: amph.dockBusy ? 'embark' : 'transit', t0: this.time, squads, launched: false, why: '' };
    amph.op = op; amph.task = 'op';
    for (const q of squads) q.navalLanding = op;
    // alongside: a transport helicopter from ashore flies a third squad out onto her flight deck before she sails
    // (none free yet: she waits a while for one before sailing without)
    if (Math.abs(amph.speed) < 0.6) { op.tryAir = true; op.phase = 'embark'; this._airEmbark(op); }
    if (op.phase === 'transit') sys.goTo(amph, tgt.sx, tgt.sz, 0.9);
    if (escort) {
      escort.op = op; escort.task = 'op';
      const dx = tgt.sx - amph.pos.x, dz = tgt.sz - amph.pos.z, d = Math.hypot(dx, dz) || 1;
      sys.goTo(escort, tgt.sx + dz / d * 260, tgt.sz - dx / d * 260, 0.95);
    }
    this.ops[team] = op; this.lastOp[team] = this.time; this.stats.ops++;
    if (tgt.base) this.stats.opsOnBase++;
    const cmd = g.ai && g.ai.commanders && g.ai.commanders[team];
    if (cmd && cmd.note) cmd.note(`amphibious assault: ${amph.def.name} → ${tgt.name}${tgt.base ? ' (via PAPA)' : ''}`);
    if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, amph.def.name, `Amphibious group under way. Objective ${tgt.name}. Landing force embarked.`, false);
    if (g.player && g.player.team !== team && tgt.base) g.bus.emit('notice', 'ENEMY AMPHIBIOUS GROUP AT SEA');
  }

  _planned(team) { const c = this.game.ai && this.game.ai.commanders && this.game.ai.commanders[team]; return !!(c && c.naval); }
  _milestone(team, step, text) { const c = this.game.ai && this.game.ai.commanders && this.game.ai.commanders[team]; if (c && c.naval) c.naval.milestone(step, text); }

  /**
   * An amphibious assault decided by the theatre commander (ai/naval-planner.ts): the target, squads to land by the
   * old ship-borne LCMs (if any), and the landing craft lifting the landing force from the slips into her well deck.
   * She waits at a rendezvous off her harbour until they are all aboard (or given up), then sails for the objective.
   */
  startOp(team, tgt, squads, lcs, why) {
    const g = this.game, sys = this.sys;
    if (this.ops[team]) return false;
    const amph = sys.list.find((s) => s.team === team && s.def.cls === 'amphib' && s.alive && !s.abandon);
    if (!amph || amph.op) return false;
    const op = { team, ship: amph, escort: null, tgt, phase: 'rendezvous', t0: this.time, squads, launched: false, why: '', lcs, planned: true };
    amph.op = op; amph.task = 'op';
    for (const q of squads) q.navalLanding = op;
    const C = g.craftOps;
    const p = C ? C._offHarbour(amph, 520) : { x: tgt.sx, z: tgt.sz };
    op.rx = p.x; op.rz = p.z;
    sys.goTo(amph, p.x, p.z, 0.7);
    for (const c of lcs) if (C) C.toBay(c, amph, why);
    const escort = sys.list.filter((s) => s.team === team && s.alive && !s.abandon && !s.op && (s.def.cls === 'frigate' || s.def.cls === 'corvette' || s.def.cls === 'destroyer') && s.task !== 'retire')
      .sort((a, b) => (a.def.cls === 'frigate' ? 0 : 1) - (b.def.cls === 'frigate' ? 0 : 1))[0] || null;
    if (escort) { op.escort = escort; escort.op = op; escort.task = 'op'; sys.goTo(escort, p.x + 200, p.z, 0.8); }
    this.ops[team] = op; this.lastOp[team] = this.time; this.stats.ops++;
    if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, amph.def.name, `Proceeding to the rendezvous. Landing craft to come alongside and into the well deck.`, false);
    return true;
  }

  /** Stand-off point for the amphibious ship: deep water ~600 m off an objective (the shortest way out to sea). */
  _standoff(x, z, ship) {
    const T = this.game.map.terrain, need = -(ship.def.T + 6);
    let best = null, bd = 1e9;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2, c = Math.sin(a), s = Math.cos(a);
      for (let r = 300; r < 1400; r += 50) {
        const px = x + c * r, pz = z + s * r;
        if (T.baseHeight(px, pz) > need) continue;
        // deep water from here out: stand off a little further
        const d = r + 260;
        if (d < bd && T.baseHeight(x + c * d, z + s * d) < need) { bd = d; best = { x: x + c * d, z: z + s * d }; }
        break;
      }
    }
    return best;
  }

  /** Infantry squads to embark: fresh ones near home first; never special forces, garrisons, or the player's. */
  _landingSquads(team, n) {
    const g = this.game, base = BASES.find((b) => b.team === team) || BASES[team];
    const out = [];
    for (const q of (g.fieldOps && g.fieldOps.squads) || []) {
      if (q.team !== team || q.alive < 3 || q.vehicle >= 0 || (q.sf !== undefined && q.sf >= 0) || q.navalRaid || q.navalLanding || q.garrison >= 0) continue;
      if (q.kind !== undefined && q.kind !== 0) continue;
      let player = false;
      for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.isPlayer) player = true; }
      if (player) continue;
      out.push({ q, d: Math.hypot(q.cx - base.x, q.cz - base.z) });
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, n).map((o) => o.q);
  }

  /** @returns {boolean} the operation is over */
  _opStep(op) {
    const g = this.game, s = op.ship, sys = this.sys;
    if (!s.alive || s.abandon) { op.why = 'ship lost'; return true; }
    if (op.phase === 'rendezvous') {
      // Movement by way of the rendezvous: she holds off her harbour (out of the berth: room in her dock) until the
      // landing craft are in her well deck, the rest given up after a while
      const C = g.craftOps;
      const coming = (op.lcs || []).filter((c) => c.alive && c.task && (c.task.amph === s) && c.task.phase !== 'stowed');
      const stowed = C ? C.stowed(s).length : 0;
      if (!coming.length || this.time - op.t0 > 1100) {
        if (!stowed && !op.squads.length) { op.why = 'no landing craft reached her'; return true; }
        this._milestone(op.team, 'Rehearsal', `${stowed} landing craft in ${s.def.name}'s well deck, roll calls in, comms checked`);
        this._milestone(op.team, 'Movement', `${s.def.name} leaves the rendezvous for the objective area off ${op.tgt.name}`);
        op.phase = 'transit'; op.t0 = this.time; sys.goTo(s, op.tgt.sx, op.tgt.sz, 0.9);
        if (op.escort) { const dx = op.tgt.sx - s.pos.x, dz = op.tgt.sz - s.pos.z, d = Math.hypot(dx, dz) || 1; sys.goTo(op.escort, op.tgt.sx + dz / d * 260, op.tgt.sz - dx / d * 260, 0.95); }
      }
      return false;
    }
    if (op.phase === 'embark') {
      if (!op.air && op.tryAir) { if (this.time - op.t0 < 150) this._airEmbark(op); if (!op.air && this.time - op.t0 < 150) return false; }
      const air = op.air && this._airAboard(op);
      if ((s.dockBusy || air === false) && this.time - op.t0 < 420) return false;
      op.phase = 'transit'; op.t0 = this.time; sys.goTo(s, op.tgt.sx, op.tgt.sz, 0.9);
      return false;
    }
    if (op.phase === 'transit') {
      const d = Math.hypot(op.tgt.sx - s.pos.x, op.tgt.sz - s.pos.z);
      if (d < Math.max(160, s.def.L * 0.8) && Math.abs(s.speed) < 2.5) { op.phase = 'launch'; op.tl = this.time; sys.hold(s); }
      else {
        // (out of harbour first, often away from the target: given up only once she stops closing it)
        if (!(d > (op.bestD ?? 1e9) - 40)) { op.bestD = d; op.tp = this.time; }
        if (this.time - (op.tp ?? op.t0) > 600 || this.time - op.t0 > 2400) { op.why = 'transit too long'; return true; }
      }
      // the target was taken meanwhile
      if (op.tgt.flag && op.tgt.flag.owner === op.team) { op.why = 'objective already ours'; return true; }
      return false;
    }
    if (op.phase === 'launch') {
      if (!op.launched) {
        op.launched = true;
        op.squads.forEach((q, k) => this._launchCraft(op, q, k));
        // the real landing craft in her well deck: away all boats, each on its run to the beach
        const C = g.craftOps;
        if (C && C.stowed(s).length) {
          const B = op.tgt.beach || C.beach(op.tgt.ax, op.tgt.az);
          const obj = op.tgt.obj || { x: op.tgt.ax, z: op.tgt.az, flag: op.tgt.flag, name: op.tgt.name };
          if (B) { const n = C.launchBay(s, B, obj); this._milestone(op.team, 'Action', `${n} landing craft away from ${s.def.name} for ${op.tgt.name}`); }
        }
        // and a helicopter-borne wave: the squad flown out to her deck goes in by her own transport helicopter (it
        // walks over to it on the deck), or in a third landing craft if she has none crewed; without one embarked,
        // a free transport from ashore flies a squad in
        const orch = g.ai && g.ai.orchestrator;
        const third = op.air ? null : this._landingSquads(op.team, 1)[0];
        if (op.air) {
          const q = op.air.q, own = orch && orch.idleTransport ? orch.idleTransport(op.team, false, s) : -1;
          for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.pinned && !u.lcm) { u.pinned = false; u.ncuAct = 0; } }
          if (own >= 0 && orch.requestInsertion(own, q, op.tgt.ax, op.tgt.az, Insert.LAND, g.time)) { this.stats.airInserts++; this.stats.shipHeliInserts++; }
          else this._launchCraft(op, q, 2);
        } else if (orch && orch.idleTransport && third) {
          const heli = orch.idleTransport(op.team);
          if (heli >= 0 && orch.requestInsertion(heli, third, op.tgt.ax, op.tgt.az, Insert.LAND, g.time)) this.stats.airInserts++;
        }
        g.bus.emit('ship:landing', s, op.tgt);
        if (g.player && g.player.team === op.team) g.bus.emit('notice', `${s.def.name.toUpperCase()}: LANDING CRAFT AWAY — ${op.tgt.name}`);
      }
      const C = g.craftOps, real = C ? C.busy(op.team, 'lift').some((c) => c.task.phase === 'run' || c.task.phase === 'unload') : false;
      if ((!this.craft.some((c) => c.op === op) && !real) || this.time - op.tl > 360) { op.phase = 'support'; op.ts = this.time; }
      return false;
    }
    if (op.phase === 'support') return this.time - op.ts > 120;
    return true;
  }

  /** Sends a transport helicopter with a squad to the amphibious ship's spare helicopter spot. */
  _airEmbark(op) {
    const g = this.game, s = op.ship, orch = g.ai && g.ai.orchestrator;
    const pads = s.def.pads || [];
    if (!orch || !orch.idleTransport || !pads.length) return false;
    const q = this._landingSquads(op.team, 1)[0];
    // her own transport helicopter first (it lifts off her deck, picks the squad up ashore and brings it back to her
    // other spot), else a free one from ashore
    let heli = q ? orch.idleTransport(op.team, false, s) : -1;
    if (heli < 0 && q) heli = orch.idleTransport(op.team, true);
    if (heli < 0) return false;
    const pad = pads[pads.length > 1 ? 1 : 0];
    s.toWorld(pad.x, 0, pad.z, _v);
    if (!orch.requestInsertion(heli, q, _v.x, _v.z, Insert.LAND, g.time)) return false;
    q.navalLanding = op;
    op.air = { q, heli, t0: this.time };
    this.stats.airEmbarks++;
    return true;
  }

  /**
   * The air-embarked squad: those set down on her deck stay there (stood by on the flight deck, carried with her).
   * @returns {boolean} the squad is aboard (or the lift is over: nobody more is coming)
   */
  _airAboard(op) {
    const g = this.game, s = op.ship, A = op.air, q = A.q, orch = g.ai && g.ai.orchestrator;
    let alive = 0, aboard = 0;
    for (let i = 0; i < q.count; i++) {
      const u = g.soldiers[q.members[i]];
      if (!u || !u.alive) continue;
      alive++;
      if (u.vehicle || u.ship !== s) continue;
      aboard++;
      if (!u.pinned) { u.pinned = true; u.ncuAct = 0; u.navalShip = s; }
    }
    if (aboard && !A.landed) { A.landed = true; this.stats.airEmbarked++; }
    const flying = orch && orch.insertionPending && orch.insertionPending(A.heli, q.id);
    return alive > 0 && aboard >= alive * 0.7 || (!flying && this.time - A.t0 > 60);
  }

  _opEnd(op) {
    const sys = this.sys, g = this.game;
    for (const sh of [op.ship, op.escort]) {
      if (!sh) continue;
      sh.op = null; sh.task = 'home';
      if (sh.alive) this._home(sh, 0.7);
    }
    for (const q of op.squads) if (q.navalLanding === op) q.navalLanding = null;
    if (op.air) {
      const q = op.air.q;
      if (q.navalLanding === op) q.navalLanding = null;
      for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.pinned && !u.lcm) { u.pinned = false; u.ncuAct = 0; } }
    }
    this.ops[op.team] = null;
    const cmd = g.ai && g.ai.commanders && g.ai.commanders[op.team];
    if (cmd && cmd.note) cmd.note(`amphibious assault on ${op.tgt.name} over: ${op.why || 'landing force ashore'}`);
  }

  // ------------------------------------------------------------------------------------------------ landing craft

  _launchCraft(op, q, k) {
    const g = this.game, s = op.ship, wd = s.def.wellDeck;
    const lz = wd ? wd.z0 - 6 : -s.def.L / 2 - 8;
    s.toWorld((k ? 1 : -1) * 4, 0, lz - k * 4, _v);
    const crew = [];
    for (let i = 0; i < q.count && crew.length < 14; i++) {
      const u = g.soldiers[q.members[i]];
      if (!u || !u.alive || u.downed || u.vehicle || u.isPlayer) continue;
      u.pinned = true; u.lcm = true; u.ncuAct = NCU_ACT.SIT;
      crew.push(u);
    }
    if (!crew.length) return;
    const c = { team: op.team, op, q, pos: _v.clone(), yaw: s.yaw + Math.PI, speed: 0, crew, mesh: null, tx: op.tgt.bx + (k ? 1 : -1) * 18, tz: op.tgt.bz, t: 0, beached: false };
    c.pos.y = CONFIG.world.waterLevel;
    if (!this._geo) this._geo = lcmGeo();
    c.mesh = new THREE.Mesh(this._geo, this.sys.material);
    c.mesh.castShadow = true;
    g.render.scene.add(c.mesh);
    this.craft.push(c);
    this.stats.landed++;
    q.held = `amphibious landing: ${op.tgt.name}`;
    q.order = Order.HOLD; q.destX = op.tgt.ax; q.destZ = op.tgt.az; q.destR = 12;
  }

  _craftStep(dt) {
    const g = this.game, T = g.map.terrain, wl = CONFIG.world.waterLevel;
    for (let k = this.craft.length - 1; k >= 0; k--) {
      const c = this.craft[k];
      c.t += dt;
      if (c.beached) { if (this._craftHome(c, dt)) this._removeCraft(c, k); continue; }
      if (!c.crew.some((u) => u.alive)) { this._removeCraft(c, k); continue; }
      // clear of the ship's stern first, then straight for the beach; she grounds and drops her ramp
      const away = c.t < 12;
      const want = away ? c.yaw : Math.atan2(c.tx - c.pos.x, c.tz - c.pos.z);
      let err = want - c.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
      c.yaw += Math.max(-0.22 * dt, Math.min(0.22 * dt, err));
      c.speed = Math.min(7, c.speed + dt * 0.5);
      c.pos.x += Math.sin(c.yaw) * c.speed * dt; c.pos.z += Math.cos(c.yaw) * c.speed * dt;
      c.pos.y = wl + (g.water ? g.water.height(c.pos.x, c.pos.z) : 0) * 0.8 - 0.2;
      if (g.water && c.speed > 1) g.water.splat(c.pos.x - Math.sin(c.yaw) * 10, c.pos.z - Math.cos(c.yaw) * 10, 3, 0.7);
      const ahead = T.baseHeight(c.pos.x + Math.sin(c.yaw) * 12, c.pos.z + Math.cos(c.yaw) * 12);
      if (!away && (ahead > wl - 0.7 || c.t > 400)) { this._beach(c); c.beached = true; c.bt = 0; c.speed = 0; continue; }
      c.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
      c.mesh.rotation.set(0, c.yaw, 0);
    }
  }

  /** Ramp down on the sand a while, then back off, come about and run home into her well deck. True when recovered. */
  _craftHome(c, dt) {
    const g = this.game, wl = CONFIG.world.waterLevel, s = c.op && c.op.ship;
    c.bt += dt;
    if (c.bt < 22) c.speed = 0;
    else if (c.bt < 36) c.speed = Math.max(-2.5, c.speed - dt * 0.6);
    else {
      if (!s || !s.alive || c.bt > 420) return true;
      const sx = s.pos.x - Math.sin(s.yaw) * (s.def.L * 0.5), sz = s.pos.z - Math.cos(s.yaw) * (s.def.L * 0.5);
      const d = Math.hypot(sx - c.pos.x, sz - c.pos.z);
      if (d < 25) return true;
      let err = Math.atan2(sx - c.pos.x, sz - c.pos.z) - c.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
      c.yaw += Math.max(-0.2 * dt, Math.min(0.2 * dt, err));
      c.speed = Math.min(Math.abs(err) > 1 ? 3 : 7, c.speed + dt * 0.5);
    }
    c.pos.x += Math.sin(c.yaw) * c.speed * dt; c.pos.z += Math.cos(c.yaw) * c.speed * dt;
    c.pos.y = wl + (g.water ? g.water.height(c.pos.x, c.pos.z) : 0) * 0.8 - 0.2;
    if (g.water && Math.abs(c.speed) > 1) g.water.splat(c.pos.x - Math.sin(c.yaw) * 10, c.pos.z - Math.cos(c.yaw) * 10, 3, 0.7);
    c.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
    c.mesh.rotation.set(0, c.yaw, 0);
    return false;
  }

  /** Per frame after the ships moved: the troops aboard the landing craft, in rows. */
  place() {
    for (const c of this.craft) {
      const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
      c.crew.forEach((u, i) => {
        if (!u.alive || !u.pinned) return;
        const row = Math.floor(i / 3), side = (i % 3 - 1) * 1.6, lz = 5 - row * 1.5;
        u.pos.set(c.pos.x + side * cs + lz * sn, c.pos.y + 1.0, c.pos.z - side * sn + lz * cs);
        u.yaw = c.yaw; u.ncuAct = NCU_ACT.SIT;
      });
    }
  }

  /** Ramp down: the squad storms ashore at its objective. */
  _beach(c) {
    const g = this.game, T = g.map.terrain, q = c.q;
    let n = 0;
    for (const u of c.crew) {
      u.lcm = false;
      if (!u.alive) continue;
      const x = c.pos.x + Math.sin(c.yaw) * (14 + (n % 4) * 1.5) + Math.cos(c.yaw) * ((n % 4) - 1.5) * 1.4;
      const z = c.pos.z + Math.cos(c.yaw) * (14 + Math.floor(n / 4) * 1.5) - Math.sin(c.yaw) * ((n % 4) - 1.5) * 1.4;
      u.pos.set(x, Math.max(T.height(x, z), CONFIG.world.waterLevel), z);
      u.pinned = false; u.ncuAct = 0; n++;
    }
    this.stats.ashore += n;
    const tg = c.op.tgt;
    q.held = ''; q.navalLanding = null;
    q.order = Order.ATTACK; q.destX = tg.ax; q.destZ = tg.az; q.destR = 12; q.planTime = -100; q.posture = Posture.ASSAULT;
    if (tg.flag) { q.objective = tg.flag; q.capFlag = tg.flag.id; }
    if (g.player && g.player.team !== c.team) {
      const pd = Math.hypot(g.player.pos.x - c.pos.x, g.player.pos.z - c.pos.z);
      if (pd < 900 || tg.base) g.bus.emit('notice', `ENEMY LANDING AT ${tg.name}`);
    }
    if (g.radioLog && g.radioLog.push) g.radioLog.push(3, c.team, 'Landing force', `Ashore at ${tg.name}. Moving on the objective.`, false);
  }

  _removeCraft(c, k) {
    for (const u of c.crew) if (u.lcm) { u.lcm = false; if (u.pinned) { u.pinned = false; u.ncuAct = 0; } }
    this.game.render.scene.remove(c.mesh);
    this.craft.splice(k, 1);
  }

  summary() {
    return { ...this.stats, ops: this.ops.map((o) => o && { ship: o.ship.def.name, tgt: o.tgt.name, phase: o.phase }), craft: this.craft.length, tasks: this.sys.list.map((s) => `${s.def.key}:${s.task}`) };
  }
}

/** LCM: an open well with high sides, a bow ramp and a wheelhouse aft (local +z bow). */
function lcmGeo() {
  const hull = 0x5d6660, deck = 0x4a4f4b, dark = 0x2b2f30;
  const parts = [
    box(6.4, 1.2, 21, 0, 0.1, 0, hull),
    box(0.35, 1.6, 17.5, 3.0, 1.5, -1.0, hull), box(0.35, 1.6, 17.5, -3.0, 1.5, -1.0, hull),
    box(5.65, 0.08, 16.5, 0, 0.74, -0.6, deck),
    box(5.6, 1.9, 0.3, 0, 1.6, 7.95, dark, -0.12),
    box(6.4, 1.6, 3.2, 0, 1.5, -9.0, hull), box(2.4, 1.6, 2.2, 1.2, 3.1, -9.1, hull), box(2.2, 0.5, 0.06, 1.2, 3.4, -7.98, 0x8fb0c0),
  ];
  return merge(parts.map((x) => { x.computeVertexNormals(); return x; }), 0, false);
}
