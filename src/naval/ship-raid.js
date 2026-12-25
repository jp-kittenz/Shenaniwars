import { settle } from '../core/shape.ts';
import * as THREE from 'three';
import { NCU_ACT } from '../entities/soldier-rig.js';
import { Insert, Order, RadioType } from '../ai/types.ts';

/**
 * Classified documents and ship raids.
 *
 * Every warship carries eight folders (ship-model.js places them: the captain's cabin, the bridge, the CIC, the radio
 * room, the wardroom...). A folder taken by the enemy exposes one part of its side's war: what each folder holds is
 * fixed (DOC_INTEL). The taking side's commanders get firm reports on every asset of that kind, the player's side
 * is told what was taken, and the loss is announced to the side that lost it.
 *
 * Ship raids: a side's special-forces team on standby, with a transport helicopter free, may be sent to fast-rope
 * onto an enemy warship's deck, fight through her passageways to the folders (the ship's layout graph), take them,
 * and call for extraction from the deck. Deck machine guns and the crew make it a very risky job.
 */

export const DOC_INTEL = [
  { key: 'fleet', name: 'FLEET ORDERS', what: 'positions and orders of every warship' },
  { key: 'airdef', name: 'AIR DEFENCE PLAN', what: 'SAM and anti-aircraft sites' },
  { key: 'armour', name: 'ARMOUR STATE', what: 'tank and armoured vehicle parks' },
  { key: 'air', name: 'AIR WING ROSTER', what: 'aircraft and helicopters' },
  { key: 'sf', name: 'SPECIAL FORCES ROSTER', what: 'special-forces teams' },
  { key: 'orbat', name: 'ORDER OF BATTLE', what: 'every squad in the field' },
  { key: 'arty', name: 'FIRE PLAN', what: 'artillery and missile launchers' },
  { key: 'codes', name: 'CODEBOOK', what: 'radio traffic (all contacts for ten minutes)' },
];

const RAID_GAP = 360, RAID_FIRST = 240, RAID_ABOARD_MAX = 300, RAID_EXFIL_MAX = 200;
const WALK = 1.6, RUN = 3.4;
const _v = new THREE.Vector3();

export class ShipRaids {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.time = 0;
    this._t = 0;
    /** @type {any[]} active raids, one per side at most */
    this.raids = [];
    this.last = [-1e9, -1e9];
    /** codebook: until when the side reads the other side's radio */
    this.codes = [0, 0];
    this.stats = { launched: 0, docs: [0, 0], boarded: 0, extracted: 0, lostAboard: 0, aborted: 0, byPlayer: 0 };
    game.bus.on('ship:doc', (sol, s, i) => this._taken(sol, s, i));
    settle(this, [], ['_c']);
  }

  // ------------------------------------------------------------------------------------------- intelligence

  _taken(sol, s, i) {
    const g = this.game, team = sol.team, kind = DOC_INTEL[i % DOC_INTEL.length];
    this.stats.docs[team]++;
    if (sol.isPlayer) this.stats.byPlayer++;
    const n = this.reveal(team, kind.key);
    const pl = g.player ? g.player.team : -1;
    if (pl === team) g.bus.emit('notice', `CLASSIFIED: ${kind.name} — ${kind.what} exposed (${n})`);
    else if (pl === s.team) g.bus.emit('notice', `${s.def.name.toUpperCase()}: ${kind.name} COMPROMISED`);
    if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, 'HQ', `Documents from ${s.def.name}: ${kind.name.toLowerCase()}. Disseminating.`, false);
  }

  /**
   * Files firm reports with the side's intelligence picture on every enemy asset the folder covers.
   * @returns {number} assets exposed
   */
  reveal(team, key) {
    const g = this.game, ai = g.ai, R = ai && ai.recon, time = g.time, foe = 1 - team;
    let n = 0;
    const rep = (x, z, comp, threat, target) => { n++; if (R) R.report(team, -1, time, x, z, 15, 0.95, 0.004, 1, comp, 1, 0, threat, 0.5, target, 0); };
    const veh = (test) => { for (const v of g.vehicles.list) if (v.alive && (v.occupied ? v.team : v.spawn.team) === foe && test(v)) { rep(v.pos.x, v.pos.z, 16, 0.8, v.id); v.exposedUntil = time + 600; } };
    switch (key) {
      case 'fleet':
        for (const s of g.ships.list) if (s.team === foe && !s.sunk) { rep(s.pos.x, s.pos.z, 16, 1, -1); s.exposedUntil = time + 900; }
        break;
      case 'airdef': veh((v) => /sam|spaag|aa/.test(v.def.type)); if (g.baseDefence) for (const s of g.baseDefence.sams) if (s.team === foe) rep(s.x, s.z, 16, 0.9, -1); break;
      case 'armour': veh((v) => v.def.kind === 'ground' && /mbt|tank|ifv|apc|ht|lt|brdm/.test(v.def.type)); break;
      case 'air': veh((v) => v.isAircraft); break;
      case 'arty': veh((v) => /mlrs|grad|smerch|howitzer|tel/.test(v.def.type)); break;
      case 'sf': for (const q of (g.fieldOps && g.fieldOps.squads) || []) if (q.team === foe && q.sf >= 0 && q.alive > 0) rep(q.cx, q.cz, 1, 0.9, -1); break;
      case 'orbat': for (const q of (g.fieldOps && g.fieldOps.squads) || []) if (q.team === foe && q.alive > 0) rep(q.cx, q.cz, 1, 0.6, -1); break;
      case 'codes': this.codes[team] = time + 600; for (const s of g.soldiers) if (s.alive && s.team === foe && !s.vehicle && (n < 200)) { s.spotted = Math.max(s.spotted || 0, 30); n++; } break;
    }
    return n;
  }

  // ------------------------------------------------------------------------------------------- raids

  update(dt) {
    const g = this.game;
    this.time += dt;
    for (const r of this.raids) if (r.phase === 'aboard' || r.phase === 'out') this._aboard(r, dt);
    if ((this._t -= dt) > 0) return;
    this._t = 2;
    for (let i = this.raids.length - 1; i >= 0; i--) {
      const r = this.raids[i];
      if (this._step(r)) { this._end(r); this.raids.splice(i, 1); }
    }
    // the codebook: the other side's soldiers stay spotted while it is read
    for (let t = 0; t < 2; t++) if (this.codes[t] > g.time) for (const s of g.soldiers) if (s.alive && s.team === 1 - t && !s.vehicle) s.spotted = Math.max(s.spotted || 0, 2.5);
    if (g.time > RAID_FIRST && (this._c = (this._c || 0) + 1) % 5 === 0) for (let t = 0; t < 2; t++) this._consider(t);
  }

  _sfTeams(team) {
    const g = this.game, out = [];
    for (const q of (g.fieldOps && g.fieldOps.squads) || []) {
      if (q.team !== team || q.sf === undefined || q.sf < 0 || !q.sfName || q.sfOp || q.navalRaid || q.alive < 3 || q.vehicle >= 0) continue;
      out.push(q);
    }
    return out;
  }

  /** A raid when a team, a helicopter and a worthwhile ship are all there (and not too often). */
  _consider(team) {
    const g = this.game, time = g.time;
    if (this.raids.some((r) => r.team === team) || time - this.last[team] < RAID_GAP) return;
    const orch = g.ai && g.ai.orchestrator, cmd = g.ai && g.ai.commanders && g.ai.commanders[team];
    if (!orch || !orch.idleTransport || !orch.requestInsertion) return;
    const teams = this._sfTeams(team);
    if (!teams.length) return;
    // the target: an enemy warship afloat with folders still aboard and a deck to rope onto
    let best = null, bs = 0;
    for (const s of g.ships.list) {
      if (s.team === team || !s.alive || s.abandon) continue;
      const left = s.docs.filter((d) => d.taken < 0).length;
      if (!left || !(s.L.pads.length || s.def.flightDeck)) continue;
      const score = left / 8 * (s.def.cls === 'carrier' || s.def.cls === 'amphib' ? 1.2 : 1) * (1 - Math.min(0.6, Math.abs(s.speed) / 20));
      if (score > bs) { bs = score; best = s; }
    }
    if (!best || Math.random() > 0.35) return;
    const heli = orch.idleTransport(team);
    if (heli < 0) return;
    const q = teams[0], drop = this._dropPoint(best);
    best.toWorld(drop.x, drop.y, drop.z, _v);
    if (!orch.requestInsertion(heli, q, _v.x, _v.z, Insert.ROPE, time)) return;
    const r = { team, q, ship: best, heli, phase: 'lift', t0: time, drop, raiders: [], dropX: _v.x, dropZ: _v.z };
    q.navalRaid = r; q.held = `${q.sfName}: ship raid on ${best.def.name}`;
    this.raids.push(r); this.last[team] = time; this.stats.launched++;
    if (cmd && cmd.note) cmd.note(`special operation: ${q.sfName} — ship raid on ${best.def.name}`);
    if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, q.sfName, `HQ, ${q.sfName} moving. Target ${best.def.name}, deck insertion. Out.`, false);
  }

  /** Ship-local fast-rope point: a helicopter pad, else the middle of the flight deck. */
  _dropPoint(s) {
    const L = s.L;
    if (L.pads.length) { const p = L.pads[L.pads.length - 1]; return { x: p.x, y: p.y, z: p.z }; }
    const fd = s.def.flightDeck;
    return { x: 0, y: fd.y, z: (fd.z0 + fd.z1) / 2 - 20 };
  }

  /** @returns {boolean} the raid is over */
  _step(r) {
    const g = this.game, time = g.time, q = r.q, s = r.ship, sys = g.ships;
    if (q.alive <= 0) { this.stats.lostAboard += r.phase === 'aboard' ? 1 : 0; r.why = 'team lost'; return true; }
    if (r.phase === 'lift') {
      // the ship moved off (or went down) before the team got there
      s.toWorld(r.drop.x, r.drop.y, r.drop.z, _v);
      if (!s.alive || Math.hypot(_v.x - r.dropX, _v.z - r.dropZ) > 80) { r.why = 'target moved'; this.stats.aborted++; return true; }
      if (q.vehicle < 0 && q.order !== Order.AIRLIFT && time - r.t0 > 15) {
        // down the ropes: whoever is on the deck goes in
        for (let i = 0; i < q.count; i++) {
          const u = g.soldiers[q.members[i]];
          if (!u.alive || u.vehicle || u.downed) continue;
          if (sys.shipAt && sys.shipAt(u.pos.x, u.pos.z) !== s) continue;
          s.toLocal(u.pos.x, u.pos.y, u.pos.z, _v);
          u.raidJob = { lx: _v.x, ly: _v.y, lz: _v.z, lyaw: 0, path: null, pi: 0, speed: RUN, goal: null, doc: -1, search: 0 };
          u.pinned = true; u.ship = s;
          r.raiders.push(u);
        }
        if (!r.raiders.length) { if (time - r.t0 > 240) { r.why = 'insertion failed'; this.stats.aborted++; return true; } return false; }
        r.phase = 'aboard'; r.tAboard = time; this.stats.boarded++;
        g.bus.emit('ship:boarded', s, r.team);
        if (g.player && g.player.team === s.team) g.bus.emit('notice', `${s.def.name.toUpperCase()}: BOARDERS ON DECK`);
      } else if (time - r.t0 > 420) { r.why = 'no lift'; this.stats.aborted++; return true; }
      return false;
    }
    if (r.phase === 'aboard') {
      const left = s.docs.some((d) => d.taken < 0);
      if (!s.alive || !left || time - r.tAboard > RAID_ABOARD_MAX || !r.raiders.some((u) => u.alive && u.pinned)) {
        // out: back to the drop point on deck, then call the helicopter
        r.phase = 'out'; r.tOut = time;
        for (const u of r.raiders) if (u.alive && u.pinned) this._goTo(s, u, u.raidJob, r.drop, RUN);
      }
      return false;
    }
    if (r.phase === 'out') {
      const home = r.raiders.every((u) => !u.alive || !u.pinned || !u.raidJob.path);
      if (home || time - r.tOut > 90) {
        for (const u of r.raiders) if (u.pinned) { u.pinned = false; u.ncuAct = 0; }
        const L = q.leader >= 0 ? g.soldiers[q.leader] : null;
        if (L && L.alive && g.ai && g.ai.radio) g.ai.radio.publish(RadioType.EXTRACT_REQUEST, r.team, L.id, q.id, L.pos.x, L.pos.y, L.pos.z, -1, 4, time);
        q.order = Order.HOLD; q.destX = L ? L.pos.x : q.cx; q.destZ = L ? L.pos.z : q.cz; q.destR = 8;
        r.phase = 'exfil'; r.tEx = time;
      }
      return false;
    }
    if (r.phase === 'exfil') {
      if (q.vehicle >= 0) { this.stats.extracted++; r.why = 'extracted'; return true; }
      if (time - r.tEx > RAID_EXFIL_MAX) { r.why = 'no extraction'; return true; }
    }
    return false;
  }

  _end(r) {
    const q = r.q, g = this.game;
    for (const u of r.raiders) { if (u.pinned && u.raidJob) { u.pinned = false; u.ncuAct = 0; } u.raidJob = null; }
    q.navalRaid = null;
    const taken = r.ship.docs.filter((d) => d.taken === r.team).length;
    if (g.ai && g.ai.commanders && g.ai.commanders[r.team] && g.ai.commanders[r.team].note) g.ai.commanders[r.team].note(`ship raid on ${r.ship.def.name} over: ${r.why || 'done'}, ${taken} folders taken`);
  }

  _goTo(s, u, j, to, speed) {
    const C = this.game.shipCrew;
    C._goTo(s, u, j, to, 'raid', speed);
  }

  /** Per frame: raiders move through the ship to the folders, search, take them. */
  _aboard(r, dt) {
    const s = r.ship, C = this.game.shipCrew, sys = this.game.ships;
    for (const u of r.raiders) {
      const j = u.raidJob;
      if (!j || !u.pinned) continue;
      if (!u.alive || u.downed || u.knocked || u.bodyDown || s.sunk) { u.pinned = false; u.ncuAct = 0; continue; }
      if (j.path) { C._walk(s, u, j, dt); continue; }
      if (r.phase !== 'aboard') { u.ncuAct = 0; continue; }
      // at a folder: a few seconds' search, then take it
      if (j.doc >= 0) {
        const d = s.docs[j.doc];
        if (d.taken < 0) {
          u.ncuAct = NCU_ACT.DOCS;
          if ((j.search += dt) < 4) continue;
          sys.collectDoc(u, s, j.doc);
        }
        j.doc = -1; j.search = 0;
      }
      // the nearest folder nobody else is going for
      let best = -1, bd = 1e9;
      for (const d of s.docs) {
        if (d.taken >= 0 || r.raiders.some((o) => o !== u && o.raidJob && o.raidJob.doc === d.i && o.alive)) continue;
        const dd = Math.hypot(d.x - j.lx, d.z - j.lz) + Math.abs(d.y - j.ly) * 4;
        if (dd < bd) { bd = dd; best = d.i; }
      }
      if (best < 0) { u.ncuAct = 0; continue; }
      const d = s.docs[best];
      j.doc = best;
      this._goTo(s, u, j, { x: d.x, y: d.y, z: d.z }, RUN);
    }
  }

  /** After the ships moved: pinned raiders placed from their ship-local positions. */
  place() {
    for (const r of this.raids) {
      if (r.phase !== 'aboard' && r.phase !== 'out') continue;
      for (const u of r.raiders) {
        const j = u.raidJob;
        if (!j || !u.pinned || !u.alive) continue;
        r.ship.toWorld(j.lx, j.ly, j.lz, _v);
        u.pos.copy(_v); u.yaw = r.ship.yaw + j.lyaw; u.ship = r.ship;
      }
    }
  }
}
