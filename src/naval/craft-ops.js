import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { NCU_ACT } from '../entities/soldier-rig.js';
import { Order, Posture, Insert } from '../ai/types.ts';
import { BASES, BASE, baseToWorld } from '../world/layout.js';
import { clamp, angleDelta } from '../core/math.js';

/**
 * Respawnable naval craft at work (RHIB, landing craft, missile boat, patrol boat): the missions the theatre
 * commander's naval planner (ai/naval-planner.ts) decides on, carried out with the real craft (ships.js hulls: they
 * steer, beach, drop their ramps, are shot at and sink, and come back as new hulls after their respawn interval).
 *
 *  - Embarkation: the squad walks down to her (the slip's water edge, or the pier and up her brow) and each man
 *    climbs in to his place in turn; a roll call on the radio when the last is in (or the boarding window closes).
 *  - Landing (USMC amphibious doctrine, B2V1000): a beach out of the enemy's guns where the shore shelves gently,
 *    approached from seaward; two ways of putting a squad ashore from a boat — WADE (she lies off in a metre and a
 *    half of water and they go over the side and wade in, carefully, bounding) or BEACH (she runs her forefoot up
 *    the sand and they go over the bow dry-shod, straight into the assault). Then she lies off in support (her
 *    machine guns and gun on what threatens them) and goes home.
 *  - Landing craft, combat loading: armour and supply vehicles are driven aboard (no placing): out of the vehicle
 *    park to the slip head, a turn, and backed down the slip and up her ramp into her well, the first to land last
 *    aboard (nearest the ramp); the troops walk up the ramp after them. Roll call. Then either (Way 1) out to the
 *    amphibious ship's rendezvous and into her well deck (waiting off her stern while she is still alongside: no
 *    room in the dock then), launched with the assault; or (Way 2) the craft form up as a flotilla on their own once
 *    every one of them has called its roll, and run in line abreast to the beach together.
 *  - Helicopter and boat: a transport helicopter hovers over her and her squad climbs the rope up into it (hoist),
 *    or fast-ropes down onto her deck; the boat holds her course steady meanwhile.
 *  - Boarding a ship: alongside a friendly ship, a hand on deck drops a line and the squad climbs it.
 *  - Search and rescue: out to where a ship went down, picking up whoever is in the water and the liferafts.
 *  - Missile boat: land-attack cruise missile barrages at a ground target in range — her own, or a mobile radar
 *    truck's circle when one of ours is inside her range (the truck's radar cues the shot) — anti-ship missiles at
 *    enemy ships (naval-weapons.js), squads put ashore and covered by her gun.
 *  - Patrol boat: naval gunfire support, her RHIB tenders launched lifeboat-style (lowered from the davits or slid
 *    down the stern ramp) to ferry a squad or supplies in, troops carried for landings of her own.
 */

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const TICK = 0.5;
/** Craft an amphibious ship's well deck takes (the doctrine's 5–7 landing craft). */
export const BAY_CAP = 6;
const LACM_R = 2600, MRT_R = 1800;

/** Radio name of a craft. */
const callsign = (c) => c.def.name;

export class CraftOps {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.sys = game.ships;
    this.time = 0;
    this._t = 0;
    this.craft = this.sys.list.filter((s) => s.def.small);
    for (const c of this.craft) this._reset(c);
    /** flotillas of landing craft (Way 2) */
    this.fleets = [];
    /** rope climbers: {u, from: () => Vector3, to: () => Vector3, t, dur, done: () => void} */
    this.climbers = [];
    /** launched tenders (patrol boat RHIBs): kinematic boats */
    this.tenders = [];
    /** where ships went down: {x, z, team, rafts, t} */
    this.sar = [];
    this.stats = { tasks: 0, inserted: 0, extracted: 0, rescued: 0, rafts: 0, lacm: 0, lacmMrt: 0, vehLoaded: 0, vehLanded: 0, bayStowed: 0, hoisted: 0, roped: 0, shipBoarded: 0, rollCalls: 0, fleets: 0, tenders: 0, supplies: 0, respawns: 0 };
    this.recent = [];
    game.bus.on('ship:sunk', (s) => this._sunk(s));
    game.bus.on('ship:respawn', (s) => { if (s.def.small) { this._reset(s); this.stats.respawns++; } });
  }

  _reset(c) {
    c.task = null; c.cargo = []; c.vcargo = []; c.stowedIn = null; c.rampWant = false; c.beached = false; c.lane = 0;
  }

  // ------------------------------------------------------------------------------------------------ queries

  /** Craft of a class free for a task (alive, alongside or idle at sea, not carrying out one). */
  free(team, cls) {
    return this.craft.filter((c) => c.team === team && c.def.cls === cls && c.alive && !c.abandon && !c.task && !c.stowedIn && this.sys.condition(c) > 0.5);
  }

  /** Craft stowed in an amphibious ship's well deck. */
  stowed(ship) { return this.craft.filter((c) => c.stowedIn === ship); }

  /** Craft of a side out on a task of a kind. */
  busy(team, kind) { return this.craft.filter((c) => c.team === team && c.task && c.task.kind === kind); }

  /**
   * Land-attack cruise missile reach of a missile boat over (x, z): her own range, or through one of our mobile
   * radar trucks (crewed, alive) inside her range whose radar circle holds the target. null when out of reach.
   * @returns {{mrt: any}|null}
   */
  lacmReach(c, x, z) {
    const d = Math.hypot(x - c.pos.x, z - c.pos.z);
    if (d <= LACM_R) return { mrt: null };
    for (const v of this.game.vehicles.list) {
      if (!v.alive || !v.def || v.def.type !== 'radar' || (v.occupied ? v.team : v.spawn && v.spawn.team) !== c.team) continue;
      if (Math.hypot(v.pos.x - c.pos.x, v.pos.z - c.pos.z) <= LACM_R && Math.hypot(x - v.pos.x, z - v.pos.z) <= MRT_R) return { mrt: v };
    }
    return null;
  }

  // ------------------------------------------------------------------------------------------------ orders (planner)

  /**
   * A squad put ashore at a beach for an objective: mode 'wade' | 'beach'; then she lies off in support.
   * @param {any} c craft @param {any} q squad @param {{x:number,z:number,ax:number,az:number,wx:number,wz:number}} beach
   * @param {{x:number,z:number,flag?:any,name:string}} obj
   */
  insert(c, q, beach, obj, mode = 'beach', why = '', hold = '') {
    if (!this._take(c, 'insert', why)) return false;
    c.task = { kind: 'insert', phase: 'embark', t0: this.time, q, beach, obj, mode, why, hold, team: c.team };
    this._callSquad(c, q, `${mode === 'wade' ? 'wade ashore' : 'beach landing'} from ${c.def.name}: ${obj.name}`);
    return true;
  }

  /** A squad on a beach taken off (withdrawal / extraction by sea), then home (or to `to`: a ship to climb aboard). */
  extract(c, q, beach, why = '') {
    if (!this._take(c, 'extract', why)) return false;
    c.task = { kind: 'extract', phase: 'transit', t0: this.time, q, beach, why, team: c.team };
    q.held = `extraction by sea: ${c.def.name}`; q.navalLanding = c.task;
    q.order = Order.MOVE; q.destX = beach.x; q.destZ = beach.z; q.destR = 8; q.planTime = -100; q.posture = Posture.REGROUP;
    this.sys.goTo(c, beach.ax, beach.az, 1);
    return true;
  }

  /** Search and rescue where a ship went down. */
  rescue(c, site, why = '') {
    if (!this._take(c, 'sar', why)) return false;
    c.task = { kind: 'sar', phase: 'transit', t0: this.time, site, why, team: c.team };
    this.sys.goTo(c, site.x, site.z, 1);
    return true;
  }

  /**
   * Helicopter transfer with a boat: 'up' — her squad climbs the rope into a hovering helicopter, which flies them on
   * to (x, z) by `method` (or home); 'down' — a squad fast-ropes from a helicopter onto her.
   */
  heloTransfer(c, q, heli, dir, x = NaN, z = NaN, method = Insert.LAND, why = '') {
    if (!this._take(c, 'helo', why)) return false;
    c.task = { kind: 'helo', phase: dir === 'up' ? 'embark' : 'station', t0: this.time, q, heli, dir, x, z, method, why, team: c.team, next: 0 };
    if (dir === 'up') this._callSquad(c, q, `helicopter transfer from ${c.def.name}`);
    else {
      // she runs out to a clear patch of sea off the harbour and holds there for the helicopter
      const p = this._offHarbour(c, 380);
      this.sys.goTo(c, p.x, p.z, 1);
      c.task.sx = p.x; c.task.sz = p.z;
    }
    return true;
  }

  /** A squad carried out to a friendly ship and up a line onto her deck. */
  boardShip(c, q, ship, why = '') {
    if (!this._take(c, 'board', why)) return false;
    c.task = { kind: 'board', phase: 'embark', t0: this.time, q, ship, why, team: c.team, next: 0, side: 1 };
    this._callSquad(c, q, `boarding ${ship.def.name} by rope`);
    return true;
  }

  /**
   * Landing craft lift (combat loaded): vehicles driven aboard, then troops; roll call; then Way 1 (`amph`: into the
   * amphibious ship's well deck, landed with her assault) or Way 2 (a flotilla `fleet`: run in to `beach` together).
   */
  lift(c, vehicles, squads, opt) {
    if (!this._take(c, 'lift', opt.why || '')) return false;
    const orch = this.game.ai && this.game.ai.orchestrator;
    // combat loading: what must land first boards last (nearest the ramp)
    const order = vehicles.slice().sort((a, b) => (b.def.armor === 'heavy' ? 1 : 0) - (a.def.armor === 'heavy' ? 1 : 0));
    for (const v of order) { if (orch) orch.lock(v, true); v.craftLift = c; }
    c.task = { kind: 'lift', phase: 'park', t0: this.time, veh: order, vi: 0, squads, amph: opt.amph || null, fleet: opt.fleet || null, beach: opt.beach || null, obj: opt.obj || null, why: opt.why || '', team: c.team, drv: null, path: null, pi: 0, dt: 0 };
    c.lane = 0;
    for (const q of squads) this._callSquad(c, q, `landing craft ${c.def.name}${opt.amph ? ` (to ${opt.amph.def.name})` : ''}`, true);
    return true;
  }

  /** A flotilla (Way 2): the landing craft given, a beach and an objective. */
  flotilla(team, list, beach, obj, why) {
    const F = { team, list, beach, obj, why, phase: 'loading', t0: this.time, id: this.fleets.length };
    this.fleets.push(F);
    this.stats.fleets++;
    return F;
  }

  /** Missile boat: a land-attack barrage at (x, z) (moves into reach first: hers, or through an MRT's circle). */
  lacmStrike(c, x, z, n, why = '', name = '') {
    if (!this._take(c, 'lacm', why)) return false;
    c.task = { kind: 'lacm', phase: 'transit', t0: this.time, x, z, n, why, name, team: c.team };
    const p = this._firingPoint(c, x, z, LACM_R * 0.85);
    if (p) this.sys.goTo(c, p.x, p.z, 1);
    return true;
  }

  /** Missile / patrol boat: out to a firing position off (x, z) to fight an enemy ship or support a landing. */
  fireSupport(c, x, z, dur, why = '', anti = false) {
    if (!this._take(c, anti ? 'ashm' : 'support', why)) return false;
    c.task = { kind: anti ? 'ashm' : 'support', phase: 'transit', t0: this.time, x, z, dur, why, team: c.team };
    const p = anti ? this._firingPoint(c, x, z, 2600) : this._firingPoint(c, x, z, 650);
    if (p) this.sys.goTo(c, p.x, p.z, 1);
    return true;
  }

  /** Patrol boat: her davit RHIB away with a squad (or supply crates) to a beach. */
  tender(c, q, beach, obj, crates, why = '') {
    if (!this._take(c, 'tender', why)) return false;
    c.task = { kind: 'tender', phase: q ? 'embark' : 'transit', t0: this.time, q, beach, obj, crates, why, team: c.team };
    if (q) this._callSquad(c, q, `${c.def.name}'s RHIB to ${obj.name}`);
    else this.sys.goTo(c, beach.ax2 ?? beach.ax, beach.az2 ?? beach.az, 1);
    return true;
  }

  /** Into an amphibious ship's well deck (requested by the craft: she waits while the ship has no room). */
  toBay(c, amph, why = '') {
    if (c.task && c.task.kind !== 'lift') return false;
    // (a landing craft still loading goes on loading: she heads for the ship once her roll is called)
    if (!c.task) { this._take(c, 'bay', why); c.task = { kind: 'bay', phase: 'bay', t0: this.time, amph, why, team: c.team }; }
    else c.task.amph = amph;
    return true;
  }

  /** The amphibious ship at her launch point: everything in her well deck goes, each craft on its run to the beach. */
  launchBay(amph, beach, obj) {
    const list = this.stowed(amph);
    list.forEach((c, k) => {
      const W = amph.L.well, lz = W ? W.z0 - c.def.L / 2 - 8 - k * 6 : -amph.def.L / 2 - c.def.L / 2 - 8;
      amph.toWorld((k % 2 ? 1 : -1) * Math.min(6, k * 3), 0, lz, _v);
      this._unstow(c, _v.x, _v.z, amph.yaw + Math.PI);
      const b = this._spread(beach, k, list.length);
      if (!c.task) c.task = { kind: 'lift', phase: 'run', t0: this.time, veh: [], squads: [], team: c.team, why: 'assault wave' };
      c.task.phase = 'run'; c.task.beach = b; c.task.obj = obj; c.task.t0 = this.time; c.task.amph = null;
      this.sys.beachAt(c, b.x, b.z, 1);
    });
    // troops who came up her side by the rope (ship boarding) go down to the well deck and into the craft
    if (list.length && amph.embarkedTroops) {
      const qs = new Set();
      amph.embarkedTroops.forEach((u, i) => {
        if (!u.alive || u.ship !== amph || !u.pinned) return;
        const c = list[i % list.length];
        u.navalShip = null;
        this._board(c, u, u.pos, 2.5);
        for (const q of this.game.ai.squads.squads) if (q.embarkedIn === amph && q.members.includes(this.game.soldiers.indexOf(u))) { qs.add(q); if (!c.task.squads.includes(q)) c.task.squads.push(q); }
      });
      for (const q of qs) { q.embarkedIn = null; q.held = `landing craft to ${obj.name}`; }
      amph.embarkedTroops.length = 0;
    }
    if (list.length) this._radio(amph.team, amph.def.name, `Away all boats: ${list.length} craft from the well deck for ${obj.name}.`);
    return list.length;
  }

  /** Called back to the berth, whatever she was doing. */
  recall(c, why = '') {
    if (c.task) this._end(c, why || 'recalled');
  }

  // ------------------------------------------------------------------------------------------------ per frame

  update(dt) {
    this.time += dt;
    this._climbStep(dt);
    this._tenderStep(dt);
    if ((this._t += dt) < TICK) { this._driveStep(dt); return; }
    const T = this._t; this._t = 0;
    for (const c of this.craft) {
      if (!c.alive || c.sunk) { if (c.task) this._lost(c); continue; }
      if (c.task) this._step(c, T);
      else if (!c.atBerth && !c.stowedIn && c.order.kind === 'hold' && c.berth && !c._homing) { c._homing = true; this.sys.returnToBerth(c, 0.9); }
      if (c.atBerth) c._homing = false;
    }
    for (const F of this.fleets) this._fleetStep(F);
    this.fleets = this.fleets.filter((F) => F.phase !== 'done');
    this._driveStep(dt);
  }

  /** After the ships moved: the people aboard in their places, the stowed craft in the well deck. */
  place() {
    for (const c of this.craft) {
      if (!c.cargo.length || c.sunk) continue;
      const S = c.L.seats || [];
      c.cargo.forEach((u, i) => {
        if (!u.alive || !u.pinned || u.vehicle || u.craft !== c) return;
        const st = S[i % Math.max(1, S.length)] || { x: 0, y: c.def.D, z: 0, yaw: 0, sit: 0 };
        // (more aboard than places: standing in the gaps)
        const extra = S.length ? Math.floor(i / S.length) : 0;
        c.toWorld(st.x + extra * 0.4, st.y, st.z - extra * 0.5, _v);
        if (u.climbIn) {
          const k = Math.min(1, (this.time - u.climbIn.t0) / u.climbIn.dur), e = k * k * (3 - 2 * k);
          u.pos.set(u.climbIn.x + (_v.x - u.climbIn.x) * e, u.climbIn.y + (_v.y - u.climbIn.y) * e + Math.sin(Math.PI * k) * 0.8, u.climbIn.z + (_v.z - u.climbIn.z) * e);
          if (k >= 1) u.climbIn = null;
        } else u.pos.copy(_v);
        u.yaw = c.yaw + (st.yaw || 0); u.vx = u.vz = 0; u.speed = 0;
        u.ncuAct = !u.climbIn && st.sit ? NCU_ACT.SIT : 0;
        u.ship = c;
      });
    }
    for (const C of this.climbers) {
      const u = C.u;
      if (!u.alive) continue;
      C.from(_v); C.to(_w);
      const k = Math.min(1, C.t / C.dur);
      u.pos.set(_v.x + (_w.x - _v.x) * k, _v.y + (_w.y - _v.y) * k, _v.z + (_w.z - _v.z) * k);
      u.vx = u.vz = 0; u.rappel = true; u.grounded = false;
    }
  }

  // ------------------------------------------------------------------------------------------------ the tasks

  _step(c, T) {
    const t = c.task;
    switch (t.kind) {
      case 'insert': this._insertStep(c, t); break;
      case 'extract': this._extractStep(c, t); break;
      case 'sar': this._sarStep(c, t); break;
      case 'helo': this._heloStep(c, t); break;
      case 'board': this._boardStep(c, t); break;
      case 'lift': this._liftStep(c, t, T); break;
      case 'bay': this._bayStep(c, t); break;
      case 'lacm': this._lacmStep(c, t); break;
      case 'ashm': case 'support': this._supportStep(c, t); break;
      case 'tender': this._tenderTask(c, t); break;
      case 'home': this._homeStep(c, t); break;
      default: this._end(c, 'unknown task');
    }
  }

  /** Squad ashore from a boat. */
  _insertStep(c, t) {
    const g = this.game, el = this.time - t.t0;
    if (t.phase === 'embark') {
      if (this._embark(c, t.q, el, 200)) {
        if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
        this._rollCall(c, t.q);
        t.phase = 'transit'; t.t0 = this.time;
        this.sys.goTo(c, t.beach.ax, t.beach.az, 1);
      }
      return;
    }
    if (t.phase === 'transit') {
      if (!c.cargo.some((u) => u.alive)) { this._end(c, 'everyone aboard lost'); return; }
      if (Math.hypot(t.beach.ax - c.pos.x, t.beach.az - c.pos.z) < Math.max(30, c.def.L) || c.order.kind === 'hold') {
        t.phase = 'runin'; t.t0 = this.time;
        if (t.mode === 'wade') this.sys.goTo(c, t.beach.wx, t.beach.wz, 0.4);
        else this.sys.beachAt(c, t.beach.x, t.beach.z, 0.55);
      }
      if (el > 700) this._end(c, 'transit too long');
      return;
    }
    if (t.phase === 'runin') {
      const there = t.mode === 'wade' ? (c.order.kind === 'hold' || Math.hypot(t.beach.wx - c.pos.x, t.beach.wz - c.pos.z) < c.def.L * 0.7) : c.beached;
      if (there || el > 120) { t.phase = 'drop'; t.t0 = this.time; t.next = 0; if (t.mode === 'wade') this.sys.hold(c); }
      return;
    }
    if (t.phase === 'drop') {
      // one by one over the side (wading) or over the bow (beached); the landing craft's ramp first
      if (c.L.gate) { c.rampWant = true; if ((c.gateT || 0) < 0.98) return; }
      if (this.time < t.next) return;
      const u = c.cargo.find((x) => x.alive && x.craft === c);
      if (u) {
        this._dropOff(c, u, t.mode === 'wade' ? 'side' : 'bow', t.obj, t.mode === 'wade' ? Posture.BOUND : Posture.ASSAULT);
        t.next = this.time + (t.mode === 'wade' ? 0.9 : 0.5);
        return;
      }
      this.stats.inserted++;
      this._squadAshore(t.q, t.obj, t.mode === 'wade' ? Posture.BOUND : Posture.ASSAULT, t.hold);
      this._radio(c.team, callsign(c), `${t.q ? 'Squad' : 'Troops'} ashore at ${t.obj.name}${t.mode === 'wade' ? ', wading in' : ''}. Lying off in support.`);
      c.rampWant = false;
      t.phase = 'support'; t.t0 = this.time;
      if (c.beached) this.sys.unbeach(c);
      const p = this._firingPoint(c, t.obj.x, t.obj.z, 500) || { x: t.beach.ax, z: t.beach.az };
      this.sys.goTo(c, p.x, p.z, 0.6);
      if (this.game.navalWeapons && c.mounts.some((m) => m.kind === 'gun')) this.game.navalWeapons.fireMission(c, t.obj.x, t.obj.z, this.time + 90);
      return;
    }
    if (t.phase === 'support') {
      // (the squad on its objective, or a while gone by: home)
      const q = t.q, near = q && q.alive > 0 && Math.hypot(q.cx - t.obj.x, q.cz - t.obj.z) < 40;
      if (el > 150 || near || (q && q.alive === 0)) this._end(c, near ? 'squad on its objective' : 'support over');
    }
    void g;
  }

  _extractStep(c, t) {
    const el = this.time - t.t0, q = t.q;
    if (!q || q.alive === 0) { this._end(c, 'nobody left to take off'); return; }
    if (t.phase === 'transit') {
      if (Math.hypot(t.beach.ax - c.pos.x, t.beach.az - c.pos.z) < Math.max(30, c.def.L) || c.order.kind === 'hold') {
        t.phase = 'runin'; t.t0 = this.time; this.sys.beachAt(c, t.beach.x, t.beach.z, 0.5);
      }
      if (el > 700) this._end(c, 'transit too long');
      return;
    }
    if (t.phase === 'runin') { if (c.beached || el > 120) { t.phase = 'load'; t.t0 = this.time; } return; }
    if (t.phase === 'load') {
      if (c.L.gate) c.rampWant = true;
      // over the bow: whoever of the squad reaches her bow climbs in
      const bow = c.L.craft && c.L.gate ? c.L.gate.z + 3 : c.model.zBow;
      c.toWorld(0, 0, bow, _w);
      q.order = Order.MOVE; q.destX = _w.x; q.destZ = _w.z; q.destR = 4;
      this._climbAboard(c, q, _w, 7);
      const left = this._members(q).filter((u) => !u.craft).length;
      if (!left || el > 120) {
        if (!c.cargo.length) { this._end(c, 'nobody reached her'); return; }
        this._rollCall(c, q);
        this.stats.extracted++;
        c.rampWant = false; this.sys.unbeach(c);
        t.phase = 'home'; t.t0 = this.time;
        q.held = `withdrawn by sea: ${c.def.name}`;
        setTimeout0(() => this.sys.returnToBerth(c, 1), 0);
      }
      return;
    }
    if (t.phase === 'home') this._homeStep(c, t);
  }

  _sarStep(c, t) {
    const el = this.time - t.t0, site = t.site;
    const seats = Math.max(4, (c.L.seats || []).length);
    // swimmers of our side round the wreck: the nearest first; pick up whoever comes within reach of her
    const reach = c.def.L * 0.5 + 6;
    let near = null, nd = 1e9;
    for (const u of this.game.soldiers) {
      if (!u.alive || u.team !== c.team || !u.swimming || u.vehicle || u.craft) continue;
      if (Math.hypot(u.pos.x - site.x, u.pos.z - site.z) > 420) continue;
      const d = Math.hypot(u.pos.x - c.pos.x, u.pos.z - c.pos.z);
      if (d < reach && c.cargo.length < seats + 6) {
        _w.copy(u.pos); this._board(c, u, _w, 1.6);
        this.stats.rescued++;
        continue;
      }
      if (d < nd) { nd = d; near = u; }
    }
    if (!site.done && Math.hypot(site.x - c.pos.x, site.z - c.pos.z) < 45) {
      site.done = true;
      if (site.rafts > 0) {
        this.stats.rafts += site.rafts;
        const crew = this.game.shipCrew;
        if (crew) crew.saved[c.team] += 0; // (the raft count was already credited as saved: they are fished out now)
        this._radio(c.team, callsign(c), `${site.rafts} survivors out of the liferafts of ${site.name}. Searching the water.`);
      }
    }
    if (near && c.cargo.length < seats + 6 && el < 360) {
      if (this.time > (t.retarget || 0)) { t.retarget = this.time + 6; this.sys.goTo(c, near.pos.x, near.pos.z, 0.45); }
      return;
    }
    if (!site.done && el < 360) return;
    // nobody more in the water: home with them
    if (t.phase !== 'home') {
      t.phase = 'home'; t.t0 = this.time; site.cleared = true;
      if (c.cargo.length) this._radio(c.team, callsign(c), `Search complete: ${c.cargo.length} picked up from the water. Returning to base.`);
      this.sys.returnToBerth(c, 1);
    }
    this._homeStep(c, t);
  }

  _heloStep(c, t) {
    const g = this.game, orch = g.ai && g.ai.orchestrator, el = this.time - t.t0, q = t.q;
    if (!orch) { this._end(c, 'no helicopters'); return; }
    if (t.dir === 'up') {
      if (t.phase === 'embark') {
        if (this._embark(c, q, el, 200)) {
          if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
          this._rollCall(c, q);
          const p = this._offHarbour(c, 420);
          this.sys.goTo(c, p.x, p.z, 0.8);
          t.phase = 'out'; t.t0 = this.time;
        }
        return;
      }
      if (t.phase === 'out') {
        // under way on a steady course: the helicopter comes to her
        if (c.order.kind === 'hold' || el > 120) {
          // (the helicopter named may have been taken meanwhile: any free transport will do, for a while)
          if (!orch.requestHoist(t.heli, q, c, t.x, t.z, t.method, g.time)) {
            const h2 = orch.idleTransport ? orch.idleTransport(c.team) : -1;
            if (h2 >= 0 && orch.requestHoist(h2, q, c, t.x, t.z, t.method, g.time)) t.heli = h2;
            else { if (el > 240) this._end(c, 'no helicopter free'); return; }
          }
          t.phase = 'hoist'; t.t0 = this.time; t.next = 0;
          this._radio(c.team, callsign(c), `Holding course for the hoist, ${c.cargo.length} to come up.`);
        }
        return;
      }
      if (t.phase === 'hoist') {
        // one man up the rope at a time while the helicopter is steady over her
        if (orch.hoistReady(t.heli) && this.time > t.next && !this.climbers.some((C) => C.craft === c)) {
          const u = c.cargo.find((x) => x.alive && x.craft === c);
          if (u) {
            const v = g.vehicles.list[t.heli];
            this._unseat(c, u);
            u.pinned = true;
            const seat = new THREE.Vector3().copy(u.pos);
            this.climbers.push({ u, craft: c, t: 0, dur: 4.5,
              from: (o) => o.copy(seat).add(_tmp.set(c.vel.x * 0, 0, 0)),
              to: (o) => o.set(v.pos.x, v.pos.y - 1.2, v.pos.z),
              done: () => { if (!orch.hoistBoard(t.heli, u)) { u.pinned = false; u.rappel = false; } else this.stats.hoisted++; } });
            t.next = this.time + 1.2;
          }
        }
        if (!c.cargo.some((x) => x.alive && x.craft === c) && !this.climbers.some((C) => C.craft === c)) {
          orch.hoistFinish(t.heli);
          this._radio(c.team, callsign(c), 'All up the rope. Helicopter away.');
          q.held = ''; q.navalLanding = null;
          this._end(c, 'hoist complete');
        } else if (el > 260) { orch.hoistFinish(t.heli); this._end(c, 'hoist abandoned'); }
      }
      return;
    }
    // down: a squad fast-ropes from a helicopter onto her deck
    if (t.phase === 'station') {
      if (c.order.kind === 'hold' || el > 150) {
        this.sys.hold(c);
        c.toWorld(0, 0, 0, _w);
        const hp = c.L.craft.hoist; c.toWorld(hp.x, hp.y, hp.z, _w);
        if (!orch.requestInsertion(t.heli, q, _w.x, _w.z, Insert.ROPE, g.time)) { this._end(c, 'helicopter not free'); return; }
        t.phase = 'rope'; t.t0 = this.time;
        q.held = `fast-rope onto ${c.def.name}`; q.navalLanding = t;
      }
      return;
    }
    if (t.phase === 'rope') {
      // the men on the ropes come down onto her deck: guided onto it in the last metres, then to their places
      const hp = c.L.craft.hoist;
      c.toWorld(hp.x, hp.y, hp.z, _w);
      for (const u of this._members(q)) {
        if (u.craft === c || u.vehicle) continue;
        const dh = Math.hypot(u.pos.x - _w.x, u.pos.z - _w.z);
        if (u.rappel && dh < 9) { u.pos.x += (_w.x - u.pos.x) * 0.25; u.pos.z += (_w.z - u.pos.z) * 0.25; }
        if (dh < 3.5 && u.pos.y < _w.y + 2.5) { this._board(c, u, u.pos, 0.6); this.stats.roped++; }
        else if (u.swimming && dh < c.def.L) { this._board(c, u, u.pos, 1.5); }
      }
      const pending = orch.insertionPending(t.heli, q.id);
      if ((!pending && el > 20) || el > 420) {
        this._rollCall(c, q);
        q.held = ''; q.navalLanding = null;
        t.phase = 'home'; t.t0 = this.time; this.sys.returnToBerth(c, 1);
      }
      return;
    }
    if (t.phase === 'home') this._homeStep(c, t);
  }

  _boardStep(c, t) {
    const el = this.time - t.t0, s2 = t.ship, q = t.q;
    if (!s2.alive || s2.abandon) { this._end(c, `${s2.def.name} lost`); return; }
    if (t.phase === 'embark') {
      if (this._embark(c, q, el, 200)) {
        if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
        this._rollCall(c, q);
        t.phase = 'transit'; t.t0 = this.time;
      }
      return;
    }
    // alongside: on her lee side amidships, a few metres off her hull
    t.side = t.side || 1;
    const off = s2.def.B / 2 + c.def.B / 2 + 3;
    s2.toWorld(t.side * off, 0, -s2.def.L * 0.05, _w);
    const d = Math.hypot(_w.x - c.pos.x, _w.z - c.pos.z);
    if (t.phase === 'transit') {
      if (this.time > (t.re || 0)) { t.re = this.time + 5; this.sys.goTo(c, _w.x, _w.z, d > 200 ? 1 : 0.5); }
      if (d < 25 && Math.abs(s2.speed) < 4) { t.phase = 'alongside'; t.t0 = this.time; this.sys.hold(c); t.next = this.time + 3; this._radio(s2.team, s2.def.name, `Line over the side for ${c.def.name}.`); }
      if (el > 600) this._end(c, 'could not get alongside');
      return;
    }
    if (t.phase === 'alongside') {
      // station-keeping alongside: she is held there (fenders on, her coxswain matching the ship's way)
      c.pos.x += (_w.x - c.pos.x) * 0.3; c.pos.z += (_w.z - c.pos.z) * 0.3;
      c.yaw += angleDelta(c.yaw, s2.yaw) * 0.3; c.speed = s2.speed;
      if (this.time > t.next && !this.climbers.some((C) => C.craft === c)) {
        const u = c.cargo.find((x) => x.alive && x.craft === c);
        if (u) {
          this._unseat(c, u); u.pinned = true;
          // (up the line from her deck to the ship's deck edge above)
          const lz = -s2.def.L * 0.05, ex = t.side * (s2.def.B / 2 - 0.8), deckY = s2.model.mainY;
          const top = () => { s2.toWorld(ex, deckY + 0.2, lz, _t2); return _t2; };
          const start = new THREE.Vector3().copy(u.pos);
          this.climbers.push({ u, craft: c, t: 0, dur: 5.5, from: (o) => o.copy(start), to: (o) => o.copy(top()),
            done: () => {
              s2.toWorld(ex - t.side * 2.2, deckY, lz + (Math.random() - 0.5) * 6, _t2);
              u.pos.copy(_t2); u.rappel = false; u.pinned = true; u.ship = s2; u.navalShip = s2; u.ncuAct = 0;
              (s2.embarkedTroops || (s2.embarkedTroops = [])).push(u);
              this.stats.shipBoarded++;
            } });
          t.next = this.time + 2.0;
        } else if (!this.climbers.some((C) => C.craft === c)) {
          this._radio(c.team, callsign(c), `Squad aboard ${s2.def.name} by the rope.`);
          q.held = `embarked in ${s2.def.name}`; q.embarkedIn = s2;
          t.phase = 'home'; t.t0 = this.time; this.sys.returnToBerth(c, 1);
        }
      }
      if (el > 200) { t.phase = 'home'; this.sys.returnToBerth(c, 1); }
      return;
    }
    if (t.phase === 'home') this._homeStep(c, t);
  }

  /** Into the amphibious ship's well deck (she waits off the stern while the ship is alongside: no room). */
  _bayStep(c, t) {
    const a = t.amph, el = this.time - t.t0;
    if (!a || !a.alive || a.abandon) { this._end(c, 'amphibious ship lost'); return; }
    const W = a.L.well, lz = W ? W.z0 - c.def.L / 2 - 30 : -a.def.L / 2 - 40;
    const room = this.stowed(a).length < BAY_CAP;
    const alongside = a.atBerth || a.moored || (a.gateT || 0) > 0.2 || (a.ballast || 0) > 0.1;
    a.toWorld(0, 0, lz - (alongside || !room ? 60 : 0), _w);
    const d = Math.hypot(_w.x - c.pos.x, _w.z - c.pos.z);
    if (this.time > (t.re || 0)) { t.re = this.time + 6; this.sys.goTo(c, _w.x, _w.z, d > 150 ? 1 : 0.5); }
    if (alongside || !room) {
      if (!t.waitSaid && d < 120) { t.waitSaid = true; this._radio(c.team, callsign(c), alongside ? `Standing off ${a.def.name}'s stern: she is still alongside, no room in the dock. Waiting for her to get under way.` : `${a.def.name}'s well deck is full. Holding off.`); }
      if (el > 900) this._end(c, 'no room in the well deck');
      return;
    }
    if (d < Math.max(30, c.def.L) && Math.abs(a.speed) < 4) this._stow(c, a);
  }

  _stow(c, a) {
    const k = this.stowed(a).length, W = a.L.well;
    // in single file up the dock from the stern gate; those beyond its forward end are in her vehicle deck (hidden)
    const z = W ? W.z0 + c.def.L / 2 + 1.5 + this.stowed(a).reduce((n, o) => n + o.def.L + 1.5, 0) : 0;
    c.stowedIn = a; c.stowSlot = { x: 0, z, y: W ? W.y : 0 };
    c.speed = 0; c.order = { kind: 'hold', x: c.pos.x, z: c.pos.z, t: this.sys.time }; c.route = null;
    c.visual.root.visible = !W || z + c.def.L / 2 < W.z1 + 2;
    // (her colliders off while in the dock: the ship's own vehicles stow there too; lashed cargo rides her pose)
    for (const col of c.colliders || []) col.setEnabled(false);
    if (c.task) { c.task.phase = 'stowed'; c.task.t0 = this.time; }
    this.stats.bayStowed++;
    this._radio(c.team, callsign(c), `In ${a.def.name}'s well deck (${k + 1} of ${BAY_CAP}).`);
  }

  _unstow(c, x, z, yaw) {
    c.stowedIn = null; c.stowSlot = null;
    c.pos.x = x; c.pos.z = z; c.yaw = yaw; c.pitch = c.roll = 0; c.speed = 1.5; c.heave = 0;
    c._updateMatrix(); c.prev.copy(c.mat); c.frame0.copy(c.mat);
    c.visual.root.visible = true;
    for (const col of c.colliders || []) col.setEnabled(true);
    this.sys._placeDecks(c);
  }

  /**
   * Beach geometry for a coastal point: the water's edge nearest (x, z) on the way out to sea, the wading point
   * (a metre and a half of water), the approach point offshore with sea room for her, and the along-shore unit vector.
   * The gradient (metres of depth per metre out) is how gently the shore shelves. null when there is no sea near.
   */
  beach(x, z, T = 1.5) {
    const ter = this.game.map.terrain, wl = CONFIG.world.waterLevel;
    let best = null;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
      let edge = -1;
      for (let r = 0; r < 900; r += 6) {
        if (ter.baseHeight(x + dx * r, z + dz * r) < wl - 0.3) { edge = r; break; }
      }
      if (edge < 0) continue;
      // depth out from the edge: wading point at ~1.5 m, slope over the first 60 m
      let wade = edge + 6;
      for (let r = edge; r < edge + 200; r += 2) { if (ter.baseHeight(x + dx * r, z + dz * r) < wl - 1.5) { wade = r; break; } }
      const d60 = wl - ter.baseHeight(x + dx * (edge + 60), z + dz * (edge + 60));
      if (d60 < 2) continue; // (a lagoon or a puddle: not the open sea)
      const score = edge + Math.max(0, d60 - 6) * 8;
      if (!best || score < best.score) best = { score, dx, dz, edge, wade, grad: d60 / 60 };
    }
    if (!best) return null;
    const { dx, dz, edge, wade } = best;
    const ap = this.sys.seaRoomNear(T, x + dx * (edge + 170), z + dz * (edge + 170), 30) || { x: x + dx * (edge + 170), z: z + dz * (edge + 170) };
    const ap2 = this.sys.seaRoomNear(3.6, x + dx * (edge + 380), z + dz * (edge + 380), 60) || ap;
    return { x: x + dx * (edge + 2), z: z + dz * (edge + 2), wx: x + dx * (wade + 4), wz: z + dz * (wade + 4), ax: ap.x, az: ap.z, ax2: ap2.x, az2: ap2.z, ux: dz, uz: -dx, sx: dx, sz: dz, grad: best.grad, inland: edge };
  }

  /** Landing craft lift: park, vehicles aboard, troops aboard, roll call, then Way 1 / Way 2. */
  _liftStep(c, t, T) {
    const el = this.time - t.t0, g = this.game;
    if (t.phase === 'park') {
      // at her slip with the ramp down on the concrete (from wherever she was: home first)
      if (!c.atBerth) { if (c.order.kind !== 'berth') this.sys.returnToBerth(c, 1); if (el > 400) this._end(c, 'could not reach her slip'); return; }
      c.rampWant = true;
      if ((c.gateT || 0) >= 0.98) { t.phase = 'vehicles'; t.t0 = this.time; this._radio(c.team, callsign(c), 'Ramp down at the slip. Loading.'); }
      return;
    }
    if (t.phase === 'vehicles') {
      c.rampWant = true;
      // one at a time, backed down the slip and up the ramp into the well (driveStep moves them)
      if (!t.drv) {
        const v = t.veh[t.vi];
        if (!v) { t.phase = 'troops'; t.t0 = this.time; for (const q of t.squads) this._callSquad(c, q, `landing craft ${c.def.name}`, true); return; }
        if (!v.alive || v.occupied && !(v.seats[0] && v.seats[0].ai)) { t.vi++; return; }
        const len = (v.def.half ? v.def.half[2] * 2 : 6) + 0.8, lane = c.L.craft.lane;
        if (c.lane + len > lane.z1 - lane.z0) { this._unlock(v); t.veh.splice(t.vi, 1); return; }
        const drv = this._driverFor(v, t.squads);
        if (!drv) { if (el > 90) { this._unlock(v); t.veh.splice(t.vi, 1); } return; }
        // its slot: from the after end of the lane forward (stowed nose to the ramp)
        const slotZ = lane.z0 + c.lane + len / 2;
        v.craftSlot = slotZ; c.lane += len;
        t.drv = { v, u: drv, path: this._loadPath(c, v, slotZ), i: 0, t: 0 };
        v.dockDrive = true;
      }
      if (el > 600) { t.phase = 'troops'; t.t0 = this.time; }
      return;
    }
    if (t.phase === 'troops') {
      c.rampWant = true;
      let done = true;
      for (const q of t.squads) if (!this._embark(c, q, el, 160)) done = false;
      if (done) {
        t.phase = 'rollcall'; t.t0 = this.time;
        const nv = c.vcargo.filter((v) => v.alive).length;
        this._radio(c.team, callsign(c), `Roll call: ${nv} vehicle${nv === 1 ? '' : 's'} lashed, ${c.cargo.length} troops aboard${t.squads.length ? ` of ${t.squads.reduce((n, q) => n + q.alive, 0)}` : ''}. Raising the ramp.`);
        this.stats.rollCalls++;
        c.rampWant = false;
      }
      return;
    }
    if (t.phase === 'rollcall') {
      if (!c.cargo.length && !c.vcargo.length) { this._end(c, 'nothing loaded'); return; }
      // (the ramp comes up as she backs off the slip: alongside it stays on the concrete)
      if (this.time - t.t0 < 5) return;
      if (t.amph) { t.phase = 'bay'; t.t0 = this.time; this.sys.goTo(c, c.berth.ax, c.berth.az, 1); return; }
      // Way 2: the flotilla sails when every craft of it has called its roll
      t.phase = 'ready'; t.t0 = this.time;
      if (!t.fleet) { t.phase = 'run'; this.sys.beachAt(c, t.beach.x, t.beach.z, 0.8); }
      return;
    }
    if (t.phase === 'bay') { this._bayStep(c, t); return; }
    if (t.phase === 'stowed') return;
    if (t.phase === 'ready' || t.phase === 'formup' || t.phase === 'transit') return; // (the flotilla moves her)
    if (t.phase === 'run') {
      if (c.beached || (el > 240 && Math.abs(c.speed) < 0.3)) {
        t.phase = 'unload'; t.t0 = this.time; t.next = 0;
        this._radio(c.team, callsign(c), `Beached at ${t.obj ? t.obj.name : 'the beach'}. Ramp down.`);
      }
      if (el > 900) this._end(c, 'run in failed');
      return;
    }
    if (t.phase === 'unload') {
      c.rampWant = true;
      if ((c.gateT || 0) < 0.98) return;
      // the troops first down the ramp (they cover the vehicles' exit), then the vehicles drive off, nearest first
      if (this.time < t.next) return;
      const u = c.cargo.find((x) => x.alive && x.craft === c);
      if (u) { this._dropOff(c, u, 'ramp', t.obj, Posture.ASSAULT); t.next = this.time + 0.35; return; }
      if (!t.drv) {
        const v = c.vcargo.filter((x) => x.alive).sort((a, b) => (b.craftSlot || 0) - (a.craftSlot || 0))[0];
        if (v) {
          const drv = this._driverFor(v, t.squads, true);
          if (!drv) { this._release(v, t.obj); c.vcargo.splice(c.vcargo.indexOf(v), 1); return; }
          t.drv = { v, u: drv, path: this._unloadPath(c, v), i: 0, t: 0, out: true };
          v.dockDrive = true; v._lash = null;
          return;
        }
        for (const q of t.squads) this._squadAshore(q, t.obj, Posture.ASSAULT);
        this._radio(c.team, callsign(c), `Landing force ashore at ${t.obj ? t.obj.name : 'the beach'}. Retracting.`);
        c.rampWant = false; t.phase = 'retract'; t.t0 = this.time;
      }
      if (el > 300) { for (const v of c.vcargo) this._release(v, t.obj); c.vcargo.length = 0; c.rampWant = false; t.phase = 'retract'; t.t0 = this.time; }
      return;
    }
    if (t.phase === 'retract') {
      if ((c.gateT || 0) > 0.02) return;
      this.sys.unbeach(c);
      t.phase = 'home'; t.t0 = this.time;
      return;
    }
    if (t.phase === 'home') { if (this.time - t.t0 > 7 && c.order.kind !== 'berth' && !c.atBerth) this.sys.returnToBerth(c, 1); this._homeStep(c, t); }
    void T; void g;
  }

  /** Way 2: the flotilla waits for every roll call, forms up off the harbour, runs in line abreast and beaches. */
  _fleetStep(F) {
    const live = F.list.filter((c) => c.alive && c.task && c.task.kind === 'lift' && c.task.fleet === F);
    if (!live.length) { F.phase = 'done'; return; }
    const el = this.time - F.t0;
    if (F.phase === 'loading') {
      if (live.every((c) => c.task.phase === 'ready') || (el > 600 && live.some((c) => c.task.phase === 'ready'))) {
        F.phase = 'formup'; F.t0 = this.time;
        const ready = live.filter((c) => c.task.phase === 'ready');
        // the rendezvous: off her own harbour on the way to the beach
        const p = this._offHarbour(ready[0], 300);
        F.rx = p.x; F.rz = p.z;
        ready.forEach((c, k) => { c.task.phase = 'formup'; this.sys.goTo(c, p.x + (k - (ready.length - 1) / 2) * 45, p.z, 1); });
        this._radio(F.team, 'Landing flotilla', `All ${ready.length} craft report roll call complete. Forming up off the harbour for ${F.obj.name}.`);
      }
      return;
    }
    if (F.phase === 'formup') {
      const ready = live.filter((c) => c.task.phase === 'formup');
      const formed = ready.every((c) => c.order.kind === 'hold' || Math.hypot(c.order.x - c.pos.x, c.order.z - c.pos.z) < 60);
      if (formed || el > 240) {
        F.phase = 'transit'; F.t0 = this.time;
        ready.forEach((c, k) => {
          const b = this._spread(F.beach, k, ready.length);
          c.task.phase = 'transit'; c.task.beach = b; c.task.obj = F.obj;
          this.sys.goTo(c, b.ax, b.az, 0.9);
        });
        this._radio(F.team, 'Landing flotilla', `Flotilla under way, line abreast, for ${F.beach.name || F.obj.name}.`);
      }
      return;
    }
    if (F.phase === 'transit') {
      // (the line keeps station on the slowest: the run-in goes in together)
      const tr = live.filter((c) => c.task.phase === 'transit');
      const there = tr.filter((c) => Math.hypot(c.task.beach.ax - c.pos.x, c.task.beach.az - c.pos.z) < 80 || c.order.kind === 'hold');
      if (there.length === tr.length || el > 700) {
        F.phase = 'landing'; F.t0 = this.time;
        tr.forEach((c) => { c.task.phase = 'run'; c.task.t0 = this.time; this.sys.beachAt(c, c.task.beach.x, c.task.beach.z, 0.8); });
        this._radio(F.team, 'Landing flotilla', `Line of departure. All craft run in to ${F.obj.name}.`);
      }
      return;
    }
    if (F.phase === 'landing' && live.every((c) => c.task.phase === 'home' || c.task.phase === 'retract')) F.phase = 'done';
  }

  _lacmStep(c, t) {
    const el = this.time - t.t0, NW = this.game.navalWeapons;
    if (!NW || NW.lacmLeft(c) <= 0) { this._end(c, 'no missiles left'); return; }
    const reach = this.lacmReach(c, t.x, t.z);
    if (t.phase === 'transit') {
      if (reach && (Math.abs(c.speed) < 6 || el > 30)) {
        const n = NW.fireLacm(c, t.x, t.z, t.n);
        if (n) {
          this.stats.lacm += n; if (reach.mrt) this.stats.lacmMrt += n;
          this._radio(c.team, callsign(c), `${n} land-attack missile${n > 1 ? 's' : ''} away at ${t.name || 'the target'}${reach.mrt ? `, cued by the mobile radar ${reach.mrt.def.label || ''}` : ''}.`);
          t.phase = 'fired'; t.t0 = this.time;
        }
      }
      if (c.order.kind === 'hold' && !reach) { const p = this._firingPoint(c, t.x, t.z, LACM_R * 0.7); if (p && this.time > (t.re || 0)) { t.re = this.time + 20; this.sys.goTo(c, p.x, p.z, 1); } }
      if (el > 500) this._end(c, 'never in reach');
      return;
    }
    if (el > 20) this._end(c, 'barrage fired');
  }

  _supportStep(c, t) {
    const el = this.time - t.t0, NW = this.game.navalWeapons;
    if (t.kind === 'support' && NW && c.mounts.some((m) => m.kind === 'gun') && this.time > (t.fm || 0) && Math.hypot(t.x - c.pos.x, t.z - c.pos.z) < 1200) {
      t.fm = this.time + 30; NW.fireMission(c, t.x, t.z, this.time + 35);
    }
    if (el > t.dur) this._end(c, 'support over');
  }

  /** Patrol boat: out to the beach approach, then her RHIB away (lowered, or down the stern ramp) to the beach. */
  _tenderTask(c, t) {
    const el = this.time - t.t0;
    if (t.phase === 'embark') {
      if (this._embark(c, t.q, el, 200)) {
        if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
        this._rollCall(c, t.q);
        t.phase = 'transit'; t.t0 = this.time;
        this.sys.goTo(c, t.beach.ax2 ?? t.beach.ax, t.beach.az2 ?? t.beach.az, 1);
      }
      return;
    }
    if (t.phase === 'transit') {
      const ax = t.beach.ax2 ?? t.beach.ax, az = t.beach.az2 ?? t.beach.az;
      if (c.order.kind === 'hold' || Math.hypot(ax - c.pos.x, az - c.pos.z) < c.def.L) {
        const bi = c.boatsLeft ? c.boatsLeft.findIndex((x) => x) : -1;
        if (bi < 0) { this._end(c, 'no RHIB in the davits'); return; }
        this._lowerTender(c, bi, t);
        t.phase = 'away'; t.t0 = this.time;
        if (NWok(this.game, c)) this.game.navalWeapons.fireMission(c, t.obj.x, t.obj.z, this.time + 120);
      }
      if (el > 700) this._end(c, 'transit too long');
      return;
    }
    if (t.phase === 'away') {
      if (!this.tenders.some((b) => b.parent === c)) { this._end(c, 'tender recovered'); return; }
      if (el > 600) this._end(c, 'tender lost');
    }
  }

  _homeStep(c, t) {
    if (c.atBerth) {
      // ashore at her berth: whoever she brought back walks off (the slip's water edge, or the pier)
      const p = this._boardPoint(c);
      for (const u of c.cargo.slice()) if (u.alive) this._dropAt(c, u, p.x + (Math.random() - 0.5) * 4, p.z + (Math.random() - 0.5) * 4);
      c.cargo.length = 0;
      this._end(c, 'home');
      return;
    }
    if (c.order.kind === 'hold' && !c._homing && this.time - t.t0 > 8) { c._homing = true; this.sys.returnToBerth(c, 1); }
    if (this.time - t.t0 > 900) this._end(c, 'never made it home');
  }

  // ------------------------------------------------------------------------------------------------ embarkation

  /** Squad members to her: the boarding point, then climbing in. @returns the boarding is over */
  _embark(c, q, el, window) {
    if (!q || q.alive === 0) return true;
    const p = this._boardPoint(c);
    q.order = Order.MOVE; q.destX = p.x; q.destZ = p.z; q.destR = 4;
    this._climbAboard(c, q, p, 7.5);
    const left = this._members(q).filter((u) => !u.craft && !u.vehicle);
    return !left.length || el > window;
  }

  /** Whoever of squad q has reached the point (or her deck) climbs in. */
  _climbAboard(c, q, p, r) {
    const S = c.L.seats || [];
    for (const u of this._members(q)) {
      if (u.craft || u.vehicle || u.downed) continue;
      // at the boarding point, or alongside her hull (in the water beside her too: pulled in over the side)
      const dh = Math.hypot(u.pos.x - c.pos.x, u.pos.z - c.pos.z);
      const near = Math.hypot(u.pos.x - p.x, u.pos.z - p.z) < r || u.ship === c || dh < c.def.L / 2 + (u.swimming ? 6 : 3);
      if (!near) continue;
      if (c.cargo.length >= S.length + 4) break;
      this._board(c, u, u.pos, 1.1);
    }
  }

  _board(c, u, from, dur) {
    if (u.craft === c) return;
    u.craft = c; u.pinned = true; u.lcm = true; u.rappel = false; u.swimming = false;
    u.climbIn = { x: from.x, y: from.y, z: from.z, t0: this.time, dur };
    c.cargo.push(u);
  }

  _unseat(c, u) {
    const i = c.cargo.indexOf(u);
    if (i >= 0) c.cargo.splice(i, 1);
    u.craft = null; u.lcm = false; u.climbIn = null;
  }

  /** Off the boat: over the side (wading), the bow (beached), down the ramp (landing craft). */
  _dropOff(c, u, how, obj, posture) {
    const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
    this._unseat(c, u);
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
    let x, z;
    if (how === 'side') { const s = Math.random() < 0.5 ? 1 : -1, a = (Math.random() - 0.5) * c.def.L * 0.4; x = c.pos.x + rx * s * (c.def.B / 2 + 0.9) + fx * a; z = c.pos.z + rz * s * (c.def.B / 2 + 0.9) + fz * a; }
    else if (how === 'bow') { const a = (Math.random() - 0.5) * 2; x = c.pos.x + fx * (c.def.L / 2 + 1.5) + rx * a; z = c.pos.z + fz * (c.def.L / 2 + 1.5) + rz * a; }
    else {
      // down the ramp: from the well's forward end (they walk off it on their own)
      const Gt = c.L.gate; c.toWorld((Math.random() - 0.5) * 2.5, Gt ? Gt.y + 0.1 : c.def.D, (Gt ? Gt.z : c.model.zBow) - 1.5, _w);
      x = _w.x; z = _w.z;
      u.pos.set(x, _w.y + 0.05, z);
      u.pinned = false; u.ncuAct = 0; u.ship = c;
      return;
    }
    u.pos.set(x, Math.max(T.height(x, z), wl - 0.2), z);
    u.pinned = false; u.ncuAct = 0; u.ship = null;
    void obj; void posture;
  }

  _dropAt(c, u, x, z) {
    this._unseat(c, u);
    const T = this.game.map.terrain;
    u.pos.set(x, Math.max(T.height(x, z), CONFIG.world.waterLevel) + 0.05, z);
    u.pinned = false; u.ncuAct = 0; u.ship = null;
    if (u.navalShip === c) u.navalShip = null;
  }

  /** The squad, ashore: on to its objective. */
  _squadAshore(q, obj, posture, hold = '') {
    if (!q) return;
    q.landedAt = this.time;
    q.held = hold; q.navalLanding = null;
    q.order = Order.ATTACK; q.destX = obj.x; q.destZ = obj.z; q.destR = 12; q.planTime = -100; q.posture = posture;
    if (obj.flag) { q.objective = obj.flag; q.capFlag = obj.flag.id; }
  }

  _callSquad(c, q, why, keep = false) {
    if (!q) return;
    q.held = why; q.navalLanding = c.task || { kind: 'lift' };
    if (!keep) { q.order = Order.MOVE; q.planTime = -100; }
    const p = this._boardPoint(c);
    q.destX = p.x; q.destZ = p.z; q.destR = 5;
  }

  _members(q) {
    const out = [];
    if (!q) return out;
    for (let i = 0; i < q.count; i++) { const u = this.game.soldiers[q.members[i]]; if (u && u.alive && !u.isPlayer) out.push(u); }
    return out;
  }

  /**
   * Where troops get aboard her: at her slip, the walkable concrete just up the ramp from the water's edge by her
   * bow; alongside a pier, the pier edge abreast of her; anywhere else (at sea), her own deck.
   */
  _boardPoint(c) {
    const B = c.berth;
    if (c.atBerth && B) {
      if (c._bp && c._bp.B === B) return c._bp;
      const nav = this.game.nav;
      let x, z;
      if (B.slip) {
        // (the edge itself is wet: up the slip to the first dry, walkable cell; the RHIBs' points abreast of their bows)
        x = B.edge.x; z = B.edge.z;
        const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
        for (let k = 0; k < 20 && (nav.blocked(x, z) || T.height(x, z) < wl + 1.2); k++) { x -= B.sx * 2; z -= B.sz * 2; }
      } else {
        // the pier abreast of her, 4.5 m in from its edge (the pier is 16 m wide)
        const P = baseToWorld(B.base, B.u, B.pierV + B.side * 3.5);
        x = P.x; z = P.z;
      }
      return (c._bp = { x, z, B });
    }
    c.toWorld(0, 0, 0, _w);
    return { x: _w.x, z: _w.z };
  }

  _rollCall(c, q) {
    const n = c.cargo.filter((u) => u.alive).length, of = q ? q.alive : n;
    this.stats.rollCalls++;
    this._radio(c.team, callsign(c), `Roll call: ${n} of ${of} aboard${n < of ? `, ${of - n} missing` : ', all present'}. Casting off.`);
  }

  // ------------------------------------------------------------------------------------------------ vehicles

  /**
   * A driver for vehicle v from the squads lifted: loading, the nearest man not yet aboard (if he is far from it he
   * is put beside it: the walk over is skipped); unloading, a man still in the well. null when nobody can.
   */
  _driverFor(v, squads, unloading = false) {
    if (v.occupied) return null;
    let best = null, bd = 1e9;
    for (const q of squads || []) for (const u of this._members(q)) {
      if (u.vehicle || u.downed || u.craftDriver) continue;
      if (unloading ? u.craft !== v.craftLift : u.craft) continue;
      const d = Math.hypot(u.pos.x - v.pos.x, u.pos.z - v.pos.z);
      if (d < bd) { bd = d; best = u; }
    }
    if (!best) return null;
    const c = v.craftLift;
    if (unloading) this._unseat(c, best);
    else if (bd > 25) { const T = this.game.map.terrain, a = v.yaw + Math.PI / 2; best.pos.set(v.pos.x + Math.sin(a) * 2.5, T.height(v.pos.x, v.pos.z) + 0.05, v.pos.z + Math.cos(a) * 2.5); }
    best.pinned = false; best.ncuAct = 0;
    if (v.enter(best, 0) !== 0) return null;
    best.craftDriver = v;
    return best;
  }

  /**
   * The path aboard (craft-local x, z; [x, z, 1] driven in reverse): from the slip head inland, a turn, then backed
   * down the slip, over the ramp and along the lane to her slot. The first leg is a ground route to the slip head.
   */
  _loadPath(c, v, slotZ) {
    const Gt = c.L.gate, nav = this.game.nav, out = [];
    // to the slip head (ground route), the point 30 m up the slip line from her bow
    c.toWorld(0, 0, Gt.z + 34, _w);
    const buf = new Float32Array(256), n = nav && nav.findPath ? nav.findPath(v.pos.x, v.pos.z, _w.x, _w.z, true, buf) : 0;
    for (let k = 1; k < n - 1 && k < 40; k += 2) { c.toLocal(buf[k * 2], 0, buf[k * 2 + 1], _v); out.push([_v.x, _v.z]); }
    out.push([0, Gt.z + 34], [9, Gt.z + 44], [0, Gt.z + 22, 1], [0, Gt.z + 10, 1], [0, Gt.z + 2, 1], [0, slotZ, 1]);
    return out;
  }

  /** Off at the beach: forward along the lane, over the ramp and up the beach. */
  _unloadPath(c, v) {
    const Gt = c.L.gate;
    return [[0, Gt.z - 1], [0, Gt.z + 6], [0, Gt.z + 18], [(Math.random() - 0.5) * 16, Gt.z + 40]];
  }

  /** Per frame: the vehicle being driven aboard / off a landing craft follows its path (DockOps' way). */
  _driveStep(dt) {
    for (const c of this.craft) {
      const t = c.task, D = t && t.drv;
      if (!D) continue;
      const v = D.v, u = D.u;
      if (!v.alive || !u.alive || u.vehicle !== v || !c.alive) { this._driveEnd(c, t, false); continue; }
      D.t += dt;
      const P = D.path[D.i], last = D.i === D.path.length - 1;
      c.toWorld(P[0], 0, P[1], _v);
      const dx = _v.x - v.pos.x, dz = _v.z - v.pos.z, d = Math.hypot(dx, dz), ctl = v.controls;
      let passed = false;
      if (D.i > 0) { const Q = D.path[D.i - 1]; c.toLocal(v.pos.x, v.pos.y, v.pos.z, _w); passed = (_w.x - P[0]) * (P[0] - Q[0]) + (_w.z - P[1]) * (P[1] - Q[1]) > 0 && (!last || d < 4); }
      if (d < (last ? 1.8 : 3.5) || passed) {
        if (!last) { D.i++; continue; }
        ctl.throttle = 0; ctl.steer = 0; ctl.brake = true;
        if (Math.abs(v.speed) > 0.3) continue;
        this._driveEnd(c, t, true);
        continue;
      }
      const err = angleDelta(v.yaw, Math.atan2(dx, dz));
      const back = P[2] === 1 || (Math.abs(err) > 2.2 && d < 25);
      const vmax = last ? Math.min(back ? 1.6 : 3, 0.6 + d * 0.25) : back ? 2 : Math.abs(err) > 0.5 ? 2.5 : 6;
      ctl.steer = clamp((back ? -angleDelta(v.yaw + Math.PI, Math.atan2(dx, dz)) : err) * 1.7, -1, 1);
      const sp = back ? -v.speed : v.speed;
      ctl.throttle = (back ? -1 : 1) * (sp < vmax ? clamp(0.5 + (vmax - sp) * 0.35, 0, 1) : 0);
      ctl.brake = sp > vmax + 1.2;
      if (D.t > 180) {
        // stuck: loading, it is put in its slot (it got there in the end); unloading, it is left where it is
        if (!D.out) this._place(c, v);
        this._driveEnd(c, t, true);
      }
    }
  }

  _driveEnd(c, t, ok) {
    const D = t.drv, v = D.v, u = D.u;
    t.drv = null;
    v.controls.throttle = 0; v.controls.steer = 0; v.controls.brake = true; v.dockDrive = false;
    if (D.out) {
      // off and up the beach: it is the landing force's again
      c.vcargo.splice(c.vcargo.indexOf(v), 1);
      this._release(v, t.obj);
      if (ok) this.stats.vehLanded++;
      if (u) u.craftDriver = null;
      return;
    }
    if (ok && v.alive) {
      c.vcargo.push(v); t.vi++;
      this.stats.vehLoaded++;
      // the driver climbs out and takes a place in the well (unless it is the vehicle's own crew: they stay with it)
      if (u && u.alive && u.vehicle === v && u.craftDriver) { v.exit(u, { quiet: true }); u.craftDriver = null; this._board(c, u, u.pos, 0.8); }
    } else { if (v.alive) this._unlock(v); t.veh.splice(t.vi, 1); if (u) u.craftDriver = null; }
  }

  /** Put a vehicle in its slot in the well (lashed by ships.js once at rest). */
  _place(c, v) {
    const lane = c.L.craft.lane;
    c.toWorld(lane.x, lane.y + (v.def.ride || 0) + 0.15, v.craftSlot || (lane.z0 + lane.z1) / 2, _w);
    v.body.setTranslation({ x: _w.x, y: _w.y, z: _w.z }, true);
    const yw = c.yaw;
    v.body.setRotation({ x: 0, y: Math.sin(yw / 2), z: 0, w: Math.cos(yw / 2) }, true);
    v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  }

  _unlock(v) {
    const orch = this.game.ai && this.game.ai.orchestrator;
    v.craftLift = null; v.dockDrive = false;
    if (orch) orch.lock(v, false);
  }

  /** A landed vehicle handed back to the AI (its crew drives on to the objective). */
  _release(v, obj) {
    this._unlock(v);
    v.craftSlot = undefined;
    void obj;
  }

  // ------------------------------------------------------------------------------------------------ tenders

  /** Her RHIB lowered from the davits (or slid down the stern ramp) with the squad / crates. */
  _lowerTender(c, bi, t) {
    const b = c.L.boats[bi];
    c.boatsLeft[bi] = false;
    if (c.visual.boats && c.visual.boats[bi]) c.visual.boats[bi].visible = false;
    c.toWorld(b.boat.x, b.boat.y, b.boat.z, _v);
    const geo = this.game.shipCrew.tenderGeo;
    const mesh = new THREE.Mesh(geo[c.team], this.sys.material);
    mesh.castShadow = true;
    this.game.render.scene.add(mesh);
    const crew = c.cargo.slice();
    for (const u of crew) { this._unseat(c, u); u.pinned = true; u.lcm = true; }
    const boat = { parent: c, bi, pos: _v.clone(), yaw: c.yaw, speed: 0, lower: b.ramp ? 0 : Math.max(0, _v.y - 0.1), crew, crates: t.crates || 0, mesh, beach: t.beach, obj: t.obj, q: t.q, phase: 'out', t: 0 };
    if (b.ramp) { boat.slide = 6; boat.yaw = c.yaw + Math.PI; }
    this.tenders.push(boat);
    this.stats.tenders++;
    this._radio(c.team, callsign(c), `RHIB away${crew.length ? ` with ${crew.length}` : ''}${boat.crates ? ` and ${boat.crates} crates` : ''} for ${t.obj.name}.`);
  }

  _tenderStep(dt) {
    const g = this.game, T = g.map.terrain, wl = CONFIG.world.waterLevel;
    for (let k = this.tenders.length - 1; k >= 0; k--) {
      const b = this.tenders[k];
      b.t += dt;
      const p = b.parent;
      if (b.lower > 0) { const d = Math.min(b.lower, dt * 1.4); b.lower -= d; b.pos.y -= d; if (b.lower <= 0) b.pos.y = wl; }
      else if (b.slide > 0) { const d = Math.min(b.slide, dt * 3); b.slide -= d; b.pos.x -= Math.sin(p.yaw) * d; b.pos.z -= Math.cos(p.yaw) * d; b.pos.y += (wl - b.pos.y) * Math.min(1, dt * 2); }
      else {
        const goal = b.phase === 'out' ? { x: b.beach.x, z: b.beach.z } : p.alive ? (() => { p.toWorld(p.L.boats[b.bi].boat.x, 0, p.L.boats[b.bi].boat.z, _w); return { x: _w.x, z: _w.z }; })() : null;
        if (!goal) { this._tenderGone(b, k); continue; }
        if (b.phase === 'ashore') {
          b.speed = 0;
          if ((b.out -= dt) <= 0) {
            b.out = 0.5;
            const u = b.crew.find((x) => x.alive && x.lcm);
            if (u) {
              const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), x = b.pos.x + fx * 4.5 + (Math.random() - 0.5) * 2, z = b.pos.z + fz * 4.5;
              u.pos.set(x, Math.max(T.height(x, z), wl - 0.2), z); u.pinned = false; u.lcm = false; u.ncuAct = 0;
            } else if (b.crates > 0) {
              const L = g.logistics, fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
              if (L) L.dropCrate(p.team, b.pos.x, b.pos.y + 1, b.pos.z, b.pos.x + fx * (7 + b.crates), b.pos.z + fz * (7 + b.crates) + (Math.random() - 0.5) * 3);
              b.crates--; this.stats.supplies++;
            } else {
              this._squadAshore(b.q, b.obj, Posture.ASSAULT);
              if (b.q) this.stats.inserted++;
              this._radio(p.team, `${callsign(p)} RHIB`, `Ashore at ${b.obj.name}. Coming back.`);
              b.phase = 'back'; b.speed = -2;
            }
          }
        } else {
          const want = Math.atan2(goal.x - b.pos.x, goal.z - b.pos.z);
          if (b.phase === 'back' && b.speed < 0) { b.speed = Math.min(0, b.speed + dt * 0.8); }
          else {
            b.yaw += clamp(angleDelta(b.yaw, want), -0.5 * dt, 0.5 * dt);
            b.speed = Math.min(9, b.speed + dt * 1.5);
          }
          b.pos.x += Math.sin(b.yaw) * b.speed * dt; b.pos.z += Math.cos(b.yaw) * b.speed * dt;
          b.pos.y = wl + (g.water ? g.water.height(b.pos.x, b.pos.z) : 0) * 0.8 - 0.05;
          if (g.water && Math.abs(b.speed) > 1) g.water.splat(b.pos.x - Math.sin(b.yaw) * 3.5, b.pos.z - Math.cos(b.yaw) * 3.5, 1.6, 0.5);
          const dg = Math.hypot(goal.x - b.pos.x, goal.z - b.pos.z);
          if (b.phase === 'out' && (T.baseHeight(b.pos.x + Math.sin(b.yaw) * 3.5, b.pos.z + Math.cos(b.yaw) * 3.5) > wl - 0.5 || b.t > 300)) { b.phase = 'ashore'; b.out = 1; b.speed = 0; }
          if (b.phase === 'back' && dg < 9) { this._tenderHome(b, k); continue; }
          if (b.t > 700) { this._tenderGone(b, k); continue; }
        }
      }
      b.mesh.position.set(b.pos.x, b.pos.y + 0.55, b.pos.z);
      b.mesh.rotation.set(0, b.yaw, 0);
      const cs = Math.cos(b.yaw), sn = Math.sin(b.yaw);
      b.crew.forEach((u, i) => {
        if (!u.alive || !u.lcm) return;
        const side = i % 2 ? 0.45 : -0.45, lz = -0.8 - Math.floor(i / 2) * 0.8;
        u.pos.set(b.pos.x + side * cs + lz * sn, b.pos.y + 0.7, b.pos.z - side * sn + lz * cs);
        u.yaw = b.yaw; u.ncuAct = NCU_ACT.SIT; u.vx = u.vz = 0;
      });
    }
  }

  _tenderHome(b, k) {
    const p = b.parent;
    if (p.alive && p.boatsLeft) { p.boatsLeft[b.bi] = true; if (p.visual.boats && p.visual.boats[b.bi]) p.visual.boats[b.bi].visible = true; }
    this._tenderGone(b, k);
  }

  _tenderGone(b, k) {
    for (const u of b.crew) if (u.lcm) { u.lcm = false; u.pinned = false; u.ncuAct = 0; }
    this.game.render.scene.remove(b.mesh);
    this.tenders.splice(k, 1);
  }

  // ------------------------------------------------------------------------------------------------ climbing

  _climbStep(dt) {
    for (let i = this.climbers.length - 1; i >= 0; i--) {
      const C = this.climbers[i];
      C.t += dt;
      if (!C.u.alive) { this.climbers.splice(i, 1); continue; }
      if (C.t >= C.dur) { this.climbers.splice(i, 1); C.u.rappel = false; C.done(); }
    }
  }

  // ------------------------------------------------------------------------------------------------ geometry

  /** A point off her own harbour, `r` metres out to sea (the rendezvous / a clear stretch for a helicopter). */
  _offHarbour(c, r) {
    const b = BASES.find((q) => q.team === c.team) || BASES[c.team];
    const p = baseToWorld(b, BASE.coast - r - 120, -300);
    const s = this.sys.seaRoomNear(c.def.T, p.x, p.z, 40);
    return s || p;
  }

  /** A firing position for her: at sea within `range` of (x, z), on the near side, with sea room. */
  _firingPoint(c, x, z, range) {
    const dx = c.pos.x - x, dz = c.pos.z - z, d = Math.hypot(dx, dz) || 1;
    const r = Math.min(d, range * 0.9);
    for (let k = 0; k < 16; k++) {
      const a = Math.atan2(dx, dz) + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.25;
      const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      const s = this.sys.seaRoomNear(c.def.T, px, pz, this.sys._need(c.def));
      if (s && Math.hypot(s.x - x, s.z - z) < range) return s;
    }
    return null;
  }

  /** The k-th of n landing points spread along the coast round a beach (line abreast, 40 m apart). */
  _spread(B, k, n) {
    const off = (k - (n - 1) / 2) * 40, ux = B.ux ?? 1, uz = B.uz ?? 0;
    return { ...B, x: B.x + ux * off, z: B.z + uz * off, ax: B.ax + ux * off, az: B.az + uz * off, wx: (B.wx ?? B.x) + ux * off, wz: (B.wz ?? B.z) + uz * off };
  }

  // ------------------------------------------------------------------------------------------------ bookkeeping

  _take(c, kind, why) {
    if (!c || !c.alive || c.task) return false;
    this.stats.tasks++;
    this.recent.push(`${this.time.toFixed(0)}s ${c.def.name}: ${kind}${why ? ` — ${why}` : ''}`);
    if (this.recent.length > 30) this.recent.shift();
    c._homing = false;
    return true;
  }

  _end(c, why) {
    const t = c.task;
    if (!t) return;
    if (t.drv) this._driveEnd(c, t, false);
    // whoever is still aboard: ashore at the berth when she gets there (home task); a squad still held is released
    for (const q of [t.q, ...(t.squads || [])]) if (q && q.navalLanding === t) { q.navalLanding = null; if (q.held && !q.embarkedIn) q.held = ''; }
    for (const v of t.veh || []) if (v.craftLift === c && !c.vcargo.includes(v)) this._unlock(v);
    c.rampWant = false;
    this.recent.push(`${this.time.toFixed(0)}s ${c.def.name}: ${t.kind} over (${why})`);
    if (this.recent.length > 30) this.recent.shift();
    if (c.cargo.length || c.vcargo.length) {
      c.task = { kind: 'home', phase: 'home', t0: this.time, team: c.team, squads: t.squads || [], veh: [] };
      if (c.beached) this.sys.unbeach(c);
      if (!c.atBerth) setTimeout0(() => this.sys.returnToBerth(c, 1), 0);
      if (t.kind === 'home') { for (const u of c.cargo.slice()) this._dropAt(c, u, c.pos.x, c.pos.z); for (const v of c.vcargo) this._unlock(v); c.vcargo.length = 0; c.task = null; }
      return;
    }
    c.task = null;
    if (!c.atBerth && !c.stowedIn) { if (c.beached) this.sys.unbeach(c); this.sys.returnToBerth(c, 1); }
  }

  /** She sank with people aboard: they are in the water now. */
  _lost(c) {
    const t = c.task;
    for (const u of c.cargo.slice()) { this._unseat(c, u); u.pinned = false; u.ncuAct = 0; }
    for (const v of c.vcargo) this._unlock(v);
    c.vcargo.length = 0;
    if (t) {
      for (const q of [t.q, ...(t.squads || [])]) if (q && q.navalLanding === t) { q.navalLanding = null; q.held = ''; }
      for (const v of t.veh || []) this._unlock(v);
      if (t.drv) { t.drv.v.dockDrive = false; t.drv = null; }
      this.recent.push(`${this.time.toFixed(0)}s ${c.def.name}: lost on ${t.kind}`);
    }
    c.task = null; c.stowedIn = null;
  }

  _sunk(s) {
    // the people who missed the boats: liferafts and swimmers, where she went down
    const C = s.crewmen;
    let rafts = 0;
    if (C) for (let i = 0; i < C.n; i++) if (C.alive[i] && C.muster[i] === -2) rafts++;
    this.sar.push({ x: s.pos.x, z: s.pos.z, team: s.team, rafts, t: this.time, name: s.def.name, cls: s.def.cls });
    if (this.sar.length > 8) this.sar.shift();
    if (s.def.small) this._lost(s);
    // craft stowed in a ship that went down go with her
    for (const c of this.craft) if (c.stowedIn === s) { c.stowedIn = null; if (c.alive) { this.sys._founder(c, 'LOST WITH HER SHIP'); c.sinking = 0.99; } }
  }

  _radio(team, from, text) {
    const g = this.game;
    if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, from, text, false);
    g.bus.emit('craft:radio', team, from, text);
  }

  report() {
    const busy = this.craft.filter((c) => c.task).map((c) => `${c.def.key}:${c.task.kind}/${c.task.phase}`);
    return { ...this.stats, busy: busy.join(' '), fleets: this.fleets.length, tenders: this.tenders.length, sar: this.sar.filter((s) => !s.cleared).length };
  }
}

const _tmp = new THREE.Vector3(), _t2 = new THREE.Vector3();
const NWok = (g, c) => !!(g.navalWeapons && c.mounts && c.mounts.some((m) => m.kind === 'gun'));
/** (deferred one call: an order given from inside a step that is about to be overwritten) */
const setTimeout0 = (f) => Promise.resolve().then(f);
