import * as THREE from 'three';
import { SHIP_DEFS } from './ship-defs.js';
import { FACTIONS } from '../entities/factions.js';
import { VEHICLE_DEFS } from '../entities/vehicle-defs.js';
import { clamp, angleDelta as angleD } from '../core/math.js';
import { deckNet } from './deck-net.js';

/**
 * Shipborne aviation. Each warship's air wing (ship-defs `wing`) starts on its deck: helicopters on the pads, jets on
 * the carrier's parking spots. Their home (`spawn`) moves with the ship, so a helicopter returning to rearm lands
 * back on its pad and a destroyed one respawns there while the ship is afloat.
 *
 *  - Helicopters lift off and land on the pads; on a ship under way the approach matches the deck's speed.
 *  - Carrier jets launch from the catapults (Pampalona) or the ski-jump (Torsa): the deck crew moves the aircraft to
 *    the launch position, the stroke throws it off the bow at flying speed. They recover onto the angled deck,
 *    flying the normal runway approach to a "runway" that moves with the ship; the wire stops them in ~70 m, then
 *    they taxi and are moved to their spot for the turnaround.
 *  - A ship that is lost takes its parked aircraft with it; aircraft in the air divert to their base, and the wing
 *    does not respawn. With the hangar knocked out (aviation module) the deck cannot launch or recover jets.
 */

const _v = new THREE.Vector3(), _w = new THREE.Vector3();

/** Picks the faction's aircraft type for a wing class (the smallest helicopter for a frigate's 'heli'). */
function pickType(faction, cls) {
  const roster = FACTIONS[faction] ? FACTIONS[faction].roster : [];
  const want = cls === 'heli' ? ['transportheli', 'reconheli', 'heli'] : [cls];
  for (const w of want) {
    const c = roster.filter((e) => VEHICLE_DEFS[e.type] && VEHICLE_DEFS[e.type].type === w).map((e) => e.type);
    if (!c.length) continue;
    if (cls === 'heli') c.sort((a, b) => VEHICLE_DEFS[a].padRadius - VEHICLE_DEFS[b].padRadius);
    return c[0];
  }
  return null;
}

/** Adds the ships' air wings to the map's vehicle spawns (before the vehicle system is built). */
export function shipWingSpawns(map) {
  if (map.vehicleSpawns.some((s) => s.ship)) return;
  for (const def of Object.values(SHIP_DEFS)) {
    let jet = 0, pad = 0;
    const jetSpots = (def.spots || []).filter((s) => s.kind === 'jet');
    for (const cls of def.wing || []) {
      const type = pickType(def.faction, cls);
      if (!type) continue;
      const isJet = VEHICLE_DEFS[type].kind === 'jet';
      const at = isJet ? jetSpots[jet++] : (def.pads || [])[pad++];
      if (!at) continue;
      map.vehicleSpawns.push({ type, team: def.team, x: def.team ? 2100 : -2100, z: 0, yaw: 0, ship: def.key, lx: at.x, lz: at.z, lyaw: at.yaw || 0 });
    }
  }
}

export class NavalAir {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.stats = { launches: 0, traps: 0, heliLandings: 0, diverted: 0, lostWithShip: 0, bolters: 0 };
    const sys = game.ships;
    /** @type {any[]} */
    this.list = game.vehicles.list.filter((v) => v.spawn.ship && !v.spawn.embarked);
    /** deck "runways" of the carriers (angled deck, moved with the ship every frame) */
    this.decks = new Map();
    for (const s of sys.list) {
      const fd = s.def.flightDeck;
      if (s.def.cls !== 'carrier' || !fd || !fd.angle) continue;
      const len = (fd.angleZ1 - fd.angleZ0) / Math.cos(fd.angle);
      this.decks.set(s, { carrier: true, ship: s, team: -2, len, width: 26, x0: 0, z0: 0, x1: 0, z1: 0, dx: 0, dz: 1, yaw: 0, craters: [],
        lx0: 6, lz0: fd.angleZ0, lx1: 6 + (fd.angleZ1 - fd.angleZ0) * Math.tan(fd.angle), lz1: fd.angleZ1, y: fd.y });
    }
    for (const s of sys.list) { sys._placeDecks(s); s.net = deckNet(s.def); }
    for (const v of game.vehicles.list) {
      if (!v.spawn.ship) continue;
      v.navShip = sys.list.find((s) => s.def.key === v.spawn.ship) || null;
      if (!v.navShip) continue;
      this._home(v);
      v.reset();
      if (v.teleported) v.teleported();
    }
    this._syncDecks();
    for (const s of sys.list) { s.wing = this.list.filter((v) => v.navShip === s); }
    game.bus.on('ship:lost', (s) => this._shipLost(s));
  }

  /** The vehicle's spot on its ship, in world coordinates, as its spawn / home. */
  _home(v) {
    const s = v.navShip, sp = v.spawn;
    s.toWorld(sp.lx, 0, sp.lz, _v);
    sp.x = _v.x; sp.z = _v.z; sp.yaw = s.yaw + sp.lyaw;
  }

  _syncDecks() {
    for (const [s, rw] of this.decks) {
      s.toWorld(rw.lx0, rw.y, rw.lz0, _v); s.toWorld(rw.lx1, rw.y, rw.lz1, _w);
      rw.x0 = _v.x; rw.z0 = _v.z; rw.x1 = _w.x; rw.z1 = _w.z;
      const L = Math.hypot(_w.x - _v.x, _w.z - _v.z) || 1;
      rw.dx = (_w.x - _v.x) / L; rw.dz = (_w.z - _v.z) / L; rw.yaw = Math.atan2(rw.dx, rw.dz);
      rw.vx = s.vel.x; rw.vz = s.vel.z;
    }
  }

  /** The carrier deck a jet recovers to, or null (not carrier-based, ship lost, or flight deck knocked out). */
  deckRunway(v) {
    const s = v.navShip;
    if (!s || !s.alive || v.spawn.lost || s.modules.aviation < 0.3) return null;
    return this.decks.get(s) || null;
  }

  /** Speed over the deck (the carrier's own way taken off): what the deck crew and the pilot judge by. */
  deckSpeed(v) {
    const s = v.navShip;
    if (!s || !v.body) return Math.abs(v.speed);
    // (one carried along by the deck moves over it at its body's velocity; one the deck drags by contact, at its
    // velocity less the ship's)
    const lv = v.body.linvel(), fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), k = v._carried ? 0 : 1;
    return Math.abs((lv.x - s.vel.x * k) * fx + (lv.z - s.vel.z * k) * fz);
  }

  onOwnDeck(v) { return this._onOwnDeck(v); }

  _onOwnDeck(v) {
    // (a parked aircraft's body sleeps, and its wheel contacts are not counted then: on the deck by its height too)
    return v.navShip && (v.grounded > 0 || v.altitude < 1.2) && this.game.ships._deckShip(v) === v.navShip;
  }

  update(dt) {
    void dt;
    this._syncDecks();
    for (let i = 0, ss = this.game.ships.list; i < ss.length; i++) { const s = ss[i]; if (s.alive && !s.sunk && s.wing && s.wing.length) this._aircrewStep(s); }
    for (let j = 0, vs = this.list; j < vs.length; j++) { const v = vs[j];
      const s = v.navShip;
      if (!s || v.spawn.lost) continue;
      this._home(v);
      const a = v.driver && v.driver.ai;
      if (!a) { this._readyRoom(v, s); continue; }
      // a helicopter over its moving pad matches the deck's speed (flyHeli)
      a.padVel = s.vel;
      if (v.def.kind !== 'jet') {
        // (a landing is counted once per flight: down on her deck after having been up)
        if (v.altitude > 6) v._padUp = true;
        else if (v._padUp && a.landed && this._onOwnDeck(v)) { v._padUp = false; this.stats.heliLandings++; }
        continue;
      }
      // recovering to the carrier: the taxi target is the spot on the moving deck; once the wire has stopped it,
      // the aircraft taxis itself to a free slot along the lines
      if (a.landRw && a.landRw.carrier) {
        a.taxiX = v.spawn.x; a.taxiZ = v.spawn.z;
        if (a.landPhase === 'taxi' && !v.deckTaxi && !v._deckParked && this.deckSpeed(v) < 3 && this._onOwnDeck(v)) this._beginPark(v, s);
      }
      if (v.altitude > 6) v._deckParked = false;
      // at the hold point: into the preps box once the angled deck is clear of landing traffic and launches
      const N = v.navLaunch;
      if (N && N.atHold && !v.deckTaxi && this.laneClear(s, v)) { N.atHold = false; this._taxiTo(v, s, [...s.net.loop, s.net.prep], s.net.yaw, 'line', -1); }
      // launch: on its own deck, cleared to go (full power, not held, not recovering)
      // (a pilot aboard with a sortie to fly: not held for the turnaround, not recovering; the deck crew sends it off —
      // the pilot never rolls on his own on a carrier deck: vehicle-pilot flyJet)
      if (!v.navLaunch && !v.deckTaxi && this._onOwnDeck(v) && !a.jetHold && !a.landRw && !a.tug && s.modules.aviation >= 0.3 && this.deckSpeed(v) < 1.5) this._beginLaunch(v, s);
    }
  }

  /**
   * The ship's ready room: a pilot detailed to one of her aircraft is aboard already (the air group lives on the ship).
   * A pilot ticketed from ashore is brought out to the deck beside the aircraft, and walks the last metres to it.
   */
  _readyRoom(v, s) {
    const g = this.game, orch = g.ai && g.ai.orchestrator;
    if (!orch || !s.alive || s.abandon || s.modules.aviation < 0.3 || v.seats[0]) return;
    const man = orch.manifests[v.id];
    if (!man) return;
    if (man.ticket[0] < 0) { this._aviator(v, s); return; }
    const t = orch.tickets[man.ticket[0]], u = t && t.soldierId >= 0 ? g.soldiers[t.soldierId] : null;
    if (!u || !u.alive || u.vehicle || u.downed || u.pinned || u.isPlayer) return;
    const d = Math.hypot(u.pos.x - v.pos.x, u.pos.z - v.pos.z);
    if (d < 30 && Math.abs(u.pos.y - v.pos.y) < 4) {
      // at the aircraft: up the ladder (a pilot who has walked over to it on the crowded deck and stopped short of
      // the boarding reach — wings, the next aircraft — climbs in from where he is)
      if (d < 11 && !(Math.hypot(u.vel ? u.vel.x : 0, u.vel ? u.vel.z : 0) > 0.6)) orch.tryBoard(u);
      return;
    }
    // (only to an aircraft standing on her deck, and once a while per pilot: one that is away taxiing, aloft or
    // diverted is boarded where it is when it gets back)
    if (!this._onOwnDeck(v) || this.deckSpeed(v) > 1 || g.time - (u._readyT || -1e9) < 25) return;
    u._readyT = g.time;
    s.toLocal(v.pos.x, v.pos.y, v.pos.z, _w);
    const side = _w.x > 0 ? -1 : 1;
    s.toWorld(_w.x + side * 5, 0, _w.z, _w);
    const y = this.game.map.terrain.driveHeight(_w.x, _w.z, v.pos.y + 2);
    u.pos.set(_w.x, y, _w.z); u.ship = s;
    if (u.vel) u.vel.set(0, 0, 0);
    if (u.ai && u.ai.reset) u.ai.reset();
    this.stats.pilotsAboard = (this.stats.pilotsAboard || 0) + 1;
  }

  /**
   * The embarked aircrew: an aviator of her own air group, at his rounds aboard, is detailed to an unmanned aircraft
   * on her deck, walks out to it along the ship's ways and climbs in (one every ~20 s per ship).
   */
  _aviator(v, s) {
    const g = this.game, crew = g.shipCrew;
    if (!crew || !this._onOwnDeck(v) || this.deckSpeed(v) > 1 || v.health < v.def.health * 0.5) return;
    // (a jet only once she is at sea: nothing to launch it from at a berth; a helicopter flies from her deck anywhere)
    if ((s.task === 'port' && v.def.kind === 'jet') || g.time - (s._avT || -1e9) < 20 || g.time < 30) return;
    const av = this._aviators(s);
    for (const u of av) if (u._avFor === v) return; // (already on his way to it)
    let best = null, bd = 1e9;
    for (const u of av) {
      if (!u.alive || u.vehicle || u._avFor || !u.pinned || u.downed || !u.crewJob || (u.crewJob.state !== 'post' && u.crewJob.state !== 'task')) continue;
      const d = Math.hypot(u.pos.x - v.pos.x, u.pos.z - v.pos.z);
      if (d < bd) { bd = d; best = u; }
    }
    if (!best) return;
    s._avT = g.time;
    best._avFor = v; best._avT = g.time;
    // out to the aircraft: a few metres off its side, on the deck
    s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
    const side = _v.x > 0 ? -1 : 1, lx = _v.x + side * (v.def.half[0] + 2.5), lz = _v.z;
    const ly = g.ships.localGround(s, lx, lz, _v.y + 2);
    const j = best.crewJob;
    j.wait = 1e9;
    if (ly > -1e8) crew._goTo(s, best, j, { x: lx, y: ly, z: lz, yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2, act: 0 }, 'task', 3.2);
    this.stats.aviatorsOut = (this.stats.aviatorsOut || 0) + 1;
  }

  _aviators(s) {
    if (!s._aviators) s._aviators = (s.crew || []).filter((u) => u.naval && u.naval.role === 'AVIATOR');
    return s._aviators;
  }

  /** The aircrew's comings and goings: boarding at the aircraft; back to their rounds after a sortie. */
  _aircrewStep(s) {
    const g = this.game, orch = g.ai && g.ai.orchestrator;
    for (const u of this._aviators(s)) {
      if (!u.alive) { u._avFor = null; continue; }
      const v = u._avFor;
      if (v) {
        const late = g.time - u._avT > 75;
        if (!v.alive || v.seats[0] || !this._onOwnDeck(v) || u.vehicle || u.downed || !u.pinned || (late && Math.hypot(u.pos.x - v.pos.x, u.pos.z - v.pos.z) > 14)) {
          u._avFor = null; if (u.crewJob) { u.crewJob.wait = 10; u.crewJob.t = 0; }
          continue;
        }
        if (Math.hypot(u.pos.x - v.pos.x, u.pos.z - v.pos.z) < v.def.half[0] + 4.5 && Math.abs(u.pos.y - v.pos.y) < 4 && orch && g.ai.adoptAgent) {
          // up the ladder: the aviator takes the aircraft over (a flying brain only while he is at the controls)
          u._avFor = null;
          g.ai.adoptAgent(u);
          if (v.enter(u, 0) >= 0) { u._flew = true; orch.manifests[v.id].idleSince = g.time; this.stats.aviatorsUp = (this.stats.aviatorsUp || 0) + 1; }
          else g.ai.releaseAgent(u);
        }
        continue;
      }
      if (u._flew && !u.vehicle) {
        // climbed down after the sortie: no more flying brain; aboard his own ship he picks his rounds up from
        // where he stands, anywhere else he makes his own way (swimming, ashore after a diversion)
        u._flew = false;
        if (u.ai && g.ai.releaseAgent) g.ai.releaseAgent(u);
        const j = u.crewJob;
        if (u.ship === s && j) {
          s.toLocal(u.pos.x, u.pos.y, u.pos.z, _v);
          j.lx = _v.x; j.ly = g.ships.localGround(s, _v.x, _v.z, _v.y + 1.5); j.lz = _v.z;
          if (j.ly < -1e8) j.ly = _v.y;
          j.state = 'task'; j.goal = { x: j.lx, y: j.ly, z: j.lz, yaw: 0, act: 0 }; j.path = null; j.t = 0; j.wait = 8;
          u.pinned = true;
        } else u.pinned = false;
      }
    }
  }

  /** Launch line of a carrier: catapults (start, end, local) or the ski-jump run. */
  _launchLine(v, s) {
    const fd = s.def.flightDeck, net = s.net;
    // the angled deck from the preps box, off over the port bow (the waist catapult's stroke along it)
    if (net) return { x0: net.prep[0], z0: net.prep[1], x1: net.end[0], z1: net.end[1], ski: 0 };
    if (fd.cats && fd.cats.length) {
      // the bow catapults first (the waist ones cross the landing area)
      const k = (v.id + this.stats.launches) % Math.min(2, fd.cats.length), c = fd.cats[k];
      return { x0: c[0], z0: c[1], x1: c[0], z1: c[2], ski: 0 };
    }
    if (fd.ski && fd.takeoff) {
      const k = (v.id + this.stats.launches) % Math.min(2, fd.takeoff.length), t = fd.takeoff[k];
      return { x0: t[0], z0: t[1], x1: t[0] * 0.3, z1: fd.z1, ski: 0.21 };
    }
    if (fd.ski) return { x0: -6, z0: fd.ski.z0 - 95, x1: -6, z1: fd.z1, ski: 0.21 };
    return { x0: 0, z0: 0, x1: 0, z1: fd.z1 - 10, ski: 0 };
  }

  _beginLaunch(v, s) {
    const net = s.net;
    if (net) {
      const L = this._launchLine(v, s), sp = this._spotOf(v, s);
      // (the port-quarter spots stand by the preps box: straight in, when the deck is clear)
      if (sp && sp.via === 'P') {
        if (!this.laneClear(s, v)) return;
        v.navLaunch = { s, L, phase: -1, t: 0, lx: 0, lz: 0, lyaw: 0 };
        this._taxiTo(v, s, [this._pullOut(v, s, 8), net.prep], net.yaw, 'line', -1);
        return;
      }
      v.navLaunch = { s, L, phase: -1, t: 0, lx: 0, lz: 0, lyaw: 0, atHold: false };
      this._taxiTo(v, s, this._departure(v, s, L), net.yaw + Math.PI, 'hold', -1);
      return;
    }
    // (a catapult another aircraft is already taxiing to or waiting on: the other one)
    let L = this._launchLine(v, s);
    for (const o of s.wing || []) if (o !== v && o.navLaunch && o.navLaunch.L.x0 === L.x0 && o.navLaunch.L.z0 === L.z0) { this.stats.launches++; L = this._launchLine(v, s); this.stats.launches--; break; }
    v.navLaunch = { s, L, phase: -1, t: 0, lx: 0, lz: 0, lyaw: 0 };
    this._taxiTo(v, s, this._departure(v, s, L), Math.atan2(L.x1 - L.x0, L.z1 - L.z0), 'launch', -1);
  }

  /**
   * The angled deck is clear for a line-up or a launch: nobody else lining up or launching, nobody on final or
   * rolling out on it.
   */
  laneClear(s, v) {
    for (const o of s.wing || []) {
      if (o === v || !o.alive) continue;
      const N = o.navLaunch;
      if (N && (N.phase >= 0 || (o.deckTaxi && o.deckTaxi.mode === 'line'))) return false;
      const a = o.driver && o.driver.ai;
      if (a && a.landRw && a.landRw.carrier && a.landRw.ship === s && (a.landPhase === 'final' || a.landPhase === 'roll' || (a.landPhase && a.landPhase !== 'taxi' && Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z) < 2500))) return false;
    }
    return true;
  }

  /** The aircraft's parking spot record (ship-defs spots) by its home. */
  _spotOf(v, s) {
    for (const p of s.def.spots || []) if (p.kind === 'jet' && p.x === v.spawn.lx && p.z === v.spawn.lz) return p;
    return null;
  }

  /** A point d metres ahead of the aircraft's nose (ship-local [x, z]). */
  _pullOut(v, s, d) {
    s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
    const ly = v.yaw - s.yaw;
    return [_v.x + Math.sin(ly) * d, _v.z + Math.cos(ly) * d];
  }

  // ------------------------------------------------------------------------------------------------ deck taxi
  //
  // Aircraft move about the flight deck on their own power, following the painted lines: the streets along the deck
  // edges, the turn-offs from the landing area and the leads onto the catapults / take-off positions. Steering is the
  // nose wheel, with the slow-speed pivot on the brakes for the tight turns into and out of the herringbone slots.
  // Nothing is moved by hand: no tug, no snapping. Two aircraft meeting on a street: the one with the higher id waits.

  /** The way from where the aircraft stands to its launch position (ship-local [x, z] points). */
  _departure(v, s, L) {
    const net = s.net;
    if (net) {
      // out of the spot nose first; a street row along its street and down the connector to the junction; then aft
      // along the taxi line beside the angled deck to the hold point at the stern
      const sp = this._spotOf(v, s), pts = [this._pullOut(v, s, 9)], N = net.N;
      s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
      const via = sp ? sp.via : 'T';
      if (via === 'S' || via === 'M') {
        const x = via === 'S' ? N.S : N.M, ze = via === 'S' ? N.sEnd : (N.mEnd ?? N.sEnd + 20);
        pts.push([x, _v.z - 6]);
        if (_v.z - 6 > ze + 4) pts.push([x, ze]);
        pts.push(net.J);
      } else pts.push([net.taxiX(_v.z - 6), _v.z - 6]);
      pts.push([net.taxiX(N.prep + 22), N.prep + 22], net.hold);
      return pts;
    }
    const D = s.def.deckTaxi, pts = [];
    s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
    const lyaw = v.yaw - s.yaw, fx = Math.sin(lyaw), fz = Math.cos(lyaw);
    if (!D) { pts.push([L.x0, L.z0 - 20], [L.x0, L.z0]); return pts; }
    const st = _v.x < 0 ? D.stbd : D.port, az = L.z0 - 24;
    // out of the slot nose first, onto the street, along it to abeam the lead, the lead, the launch position
    if (Math.abs(_v.x - st) > 4) pts.push([_v.x + fx * 12, _v.z + fz * 12]);
    pts.push([st, az - 4], [L.x0 + (st - L.x0) * 0.15, az], [L.x0, L.z0]);
    return pts;
  }

  /** The way from the landing area to a parking slot, and the slot's heading. */
  _arrival(v, s, slot) {
    const net = s.net;
    if (net) {
      // rolled out on the angled deck: on along it to the turn-off, up the connector to the street, along the street
      // to abeam the spot, and in (the rows by the taxi line: straight across to the spot)
      const pts = [], N = net.N;
      s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
      const via = slot.via || 'T';
      if (via === 'S' || via === 'M') {
        const x = via === 'S' ? N.S : N.M, ze = via === 'S' ? N.sEnd : (N.mEnd ?? N.sEnd + 20);
        if (_v.z < N.jz - 6) pts.push([net.laneX(N.jz - 4), N.jz - 4]);
        pts.push(net.J, [x, ze]);
        if (slot.z - 6 > ze) pts.push([x, slot.z - 6]);
      } else if (via === 'T') pts.push([net.taxiX(slot.z), slot.z]);
      else pts.push([net.laneX(slot.z) + 6, slot.z]);
      pts.push([slot.x, slot.z]);
      return pts;
    }
    const D = s.def.deckTaxi, pts = [];
    s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
    const fx = Math.sin(slot.yaw), fz = Math.cos(slot.yaw), p1x = slot.x - fx * 7, p1z = slot.z - fz * 7;
    if (D) {
      const st = slot.x < 0 ? D.stbd : D.port, ex = slot.x < 0 ? D.exitS : D.exitP;
      // (the turn-off only if the slot lies ahead: the slot aft of the island is reached straight across)
      if (p1z > _v.z + 10 && _v.z < ex[1] - 4) pts.push(ex);
      const zA = p1z > _v.z ? p1z - 10 : p1z + 10;
      pts.push([st, zA]);
    }
    pts.push([p1x, p1z], [slot.x, slot.z]);
    return pts;
  }

  /** Free parking slot for a recovered jet: its own if free, else the nearest free one. */
  _freeSlot(v, s) {
    const spots = (s.def.spots || []).filter((p) => p.kind === 'jet');
    let best = null, bd = 1e9;
    for (let k = 0; k < spots.length; k++) {
      const p = spots[k];
      s.toWorld(p.x, 0, p.z, _w);
      let taken = false;
      for (const o of s.wing || []) {
        if (o === v || !o.alive) continue;
        if (o.deckTaxi && o.deckTaxi.slot === k) { taken = true; break; }
        if (Math.hypot(o.pos.x - _w.x, o.pos.z - _w.z) < 9 && o.altitude < 3) { taken = true; break; }
      }
      if (taken) continue;
      const own = p.x === v.spawn.lx && p.z === v.spawn.lz;
      const d = own ? -1 : Math.hypot(_w.x - v.pos.x, _w.z - v.pos.z);
      if (d < bd) { bd = d; best = k; }
    }
    return best === null ? -1 : best;
  }

  _beginPark(v, s) {
    const spots = (s.def.spots || []).filter((p) => p.kind === 'jet');
    const k = this._freeSlot(v, s);
    if (k < 0) { v._deckParked = true; return; }
    const slot = spots[k];
    v.spawn.lx = slot.x; v.spawn.lz = slot.z; v.spawn.lyaw = slot.yaw;
    this._home(v);
    this._taxiTo(v, s, this._arrival(v, s, slot), slot.yaw, 'park', k);
  }

  _taxiTo(v, s, pts, yaw, mode, slot) {
    v.deckTaxi = { s, pts, i: 0, yaw, mode, slot, t: 0, hold: 0 };
    this.stats.deckTaxis = (this.stats.deckTaxis || 0) + 1;
  }

  /**
   * Drives a taxiing aircraft (called from the jet pilot in place of its own ground handling).
   * @returns {boolean} true while the deck taxi has the controls
   */
  taxiDrive(v, a, c, dt) {
    const T = v.deckTaxi, s = T && T.s;
    // (off its wheels for a moment — a bump on the moving deck — is not the end of the taxi: off the deck is)
    if (T) T.off = v.grounded > 0 && this._onOwnDeck(v) ? 0 : (T.off || 0) + dt;
    if (!T || !s || !s.alive || T.off > 1.5 || v.altitude > 6 || T.t - T.hold > 300) {
      v.deckTaxi = null;
      if (v.navLaunch && v.navLaunch.phase < 0) v.navLaunch = null;
      return false;
    }
    T.t += dt;
    c.pitch = 0; c.roll = 0;
    const last = T.i >= T.pts.length - 1, P = T.pts[Math.min(T.i, T.pts.length - 1)];
    s.toWorld(P[0], 0, P[1], _w);
    const dx = _w.x - v.pos.x, dz = _w.z - v.pos.z, d = Math.hypot(dx, dz), sp = this.deckSpeed(v);
    const wantYaw = s.yaw + T.yaw;
    // on the mark: stop, then pivot onto the heading
    if (last && (d < 0.9 || T.done)) {
      T.done = true;
      const herr = angleD(v.yaw, wantYaw);
      if (Math.abs(herr) > 0.05 && T.t < 240) {
        c.brake = sp > 0.6; c.throttle = sp < 0.5 ? 0.07 : 0; c.yaw = Math.sign(herr) * Math.min(1, 0.35 + Math.abs(herr) * 1.5);
        return true;
      }
      c.throttle = 0; c.brake = true; c.yaw = 0;
      if (sp > 0.3) return true;
      this._taxiDone(v, a, T);
      return true;
    }
    if (!last && d < 3.5) { T.i++; return true; }
    // someone in the way: wait (the higher id gives way when two meet)
    if (this._blocked(v, s)) {
      c.throttle = 0; c.brake = true; c.yaw = 0; T.hold += dt;
      // (in the queue for the preps box: as long as it takes)
      if (T.hold < 90 || T.mode === 'hold') return true;
    } else T.hold = 0;
    const err = angleD(v.yaw, Math.atan2(dx, dz));
    if (Math.abs(err) > 0.9) {
      // too sharp for the nose wheel: slow right down and pivot on the brakes
      c.brake = sp > 1; c.throttle = sp < 0.8 ? 0.07 : 0; c.yaw = Math.sign(err);
      return true;
    }
    c.yaw = clamp(err * 2.4, -1, 1);
    const vmax = last ? Math.min(3.5, 0.6 + d * 0.3) : Math.abs(err) > 0.35 ? 2 : 4.5;
    c.throttle = sp < vmax - 0.4 ? (sp < 1 ? 0.3 : 0.18) : 0.05;
    c.brake = sp > vmax + 0.8;
    return true;
  }

  /** Another aircraft (or a vehicle) close ahead on the deck. */
  _blocked(v, s) {
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    for (const o of s.wing || []) {
      if (o === v || !o.alive || o.altitude > 4) continue;
      const ox = o.pos.x - v.pos.x, oz = o.pos.z - v.pos.z, ahead = ox * fx + oz * fz;
      if (ahead < 3 || ahead > 26) continue;
      const lat = Math.abs(ox * fz - oz * fx);
      if (lat > 9) continue;
      // (a parked aircraft beside the street is not in the way; one moving, or taxiing itself, is)
      const busy = o.deckTaxi || o.navLaunch || this.deckSpeed(o) > 0.5;
      if (!busy && lat > 5) continue;
      if (o.deckTaxi && o.id < v.id) return true;
      if (!o.deckTaxi || ahead < 14) return true;
    }
    return false;
  }

  _taxiDone(v, a, T) {
    v.deckTaxi = null;
    if (T.mode === 'park') { v._deckParked = true; a.landed = true; this.stats.parked = (this.stats.parked || 0) + 1; return; }
    const N = v.navLaunch;
    // at the hold point: waits there for the deck (update)
    if (T.mode === 'hold') { if (N) N.atHold = true; return; }
    // at the launch position: hooked up / chocks out, then the run
    if (N) { N.phase = 0; N.t = 0; }
  }

  /** Fixed step: the deck crew's moves, catapult strokes and arresting wires. */
  fixedUpdate(h) {
    for (let i = 0, vs = this.list; i < vs.length; i++) { const v = vs[i];
      if (!v.alive || !v.navShip) { v.navLaunch = null; continue; }
      if (v.navLaunch) { this._launchStep(v, h); continue; }
      const a = v.driver && v.driver.ai;
      // the wire: a jet touching down on the angled deck is stopped in ~70 m
      if (a && a.landRw && a.landRw.carrier && v.grounded > 0 && (a.landPhase === 'roll' || a.landPhase === 'final') && this._onOwnDeck(v)) {
        // (over the deck: the ship's own way is not taken off)
        const lv = v.body.linvel(), s = v.navShip, rx = lv.x - s.vel.x, rz = lv.z - s.vel.z, sp = Math.hypot(rx, rz);
        if (!v._trapped) { v._trapped = true; this.stats.traps++; }
        if (sp > 0.5) { const k = Math.max(0, sp - 42 * h) / sp; v.body.setLinvel({ x: s.vel.x + rx * k, y: Math.min(lv.y, 0), z: s.vel.z + rz * k }, true); }
      } else if (v._trapped && !(v.grounded > 0)) v._trapped = false;
    }
  }

  _launchStep(v, h) {
    const N = v.navLaunch, s = N.s, L = N.L;
    if (!s.alive) { v.navLaunch = null; return; }
    let ux = L.x1 - L.x0, uz = L.z1 - L.z0, len = Math.hypot(ux, uz);
    const lyaw = Math.atan2(ux, uz);
    const T = this.game.map.terrain, ride = v.def.ride;
    if (N.phase < 0) return; // (taxiing to the launch position: taxiDrive)
    if (N.phase === 0) {
      // hooked up to the shuttle (or at the take-off mark, brakes on, run up): a few seconds, then the run from
      // where it actually stands, along the launch line
      N.t += h;
      if (N.t < 3) return;
      const t = v.body.translation();
      s.toLocal(t.x, t.y, t.z, _v);
      const along = (_v.x - L.x0) * ux / len + (_v.z - L.z0) * uz / len;
      L.x0 = _v.x; L.z0 = _v.z; L.x1 = _v.x + ux / len * (len - along); L.z1 = _v.z + uz / len * (len - along);
      N.phase = 1; N.t = 0;
      return;
    }
    // the stroke: constant acceleration to flying speed over the run
    const vEnd = v.def.flight.stall * 1.3, acc = vEnd * vEnd / (2 * len);
    N.t += h;
    const along = Math.min(len, 0.5 * acc * N.t * N.t), sp = Math.min(vEnd, acc * N.t);
    const lx = L.x0 + ux / len * along, lz = L.z0 + uz / len * along;
    s.toWorld(lx, 0, lz, _w);
    const fx = Math.sin(s.yaw + lyaw), fz = Math.cos(s.yaw + lyaw);
    if (along < len) {
      const y = T.height(_w.x, _w.z) + ride + 0.05;
      v.body.setTranslation({ x: _w.x, y, z: _w.z }, true);
      const yw = s.yaw + lyaw;
      v.body.setRotation({ x: 0, y: Math.sin(yw / 2), z: 0, w: Math.cos(yw / 2) }, true);
      v.body.setLinvel({ x: fx * sp + s.vel.x, y: 0, z: fz * sp + s.vel.z }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      v._lastVel.set(fx * sp + s.vel.x, 0, fz * sp + s.vel.z);
      return;
    }
    // off the bow (a ski-jump throws it up): flying, nose a little up
    const up = L.ski ? vEnd * Math.sin(L.ski) : 2;
    v.body.setLinvel({ x: fx * vEnd + s.vel.x, y: up, z: fz * vEnd + s.vel.z }, true);
    v._lastVel.set(fx * vEnd + s.vel.x, up, fz * vEnd + s.vel.z);
    const a = v.driver && v.driver.ai;
    if (a) { a._onGear = true; a.rotateT = this.game.time - 2; }
    v.navLaunch = null;
    this.stats.launches++;
    this.game.bus.emit('sound', 'cannon', _w.x, _w.y, _w.z);
  }

  /** The ship is lost: aircraft aboard go down with her; those in the air divert to their base for good. */
  _shipLost(s) {
    const g = this.game, team = s.team;
    const base = (g.map.bases || []).find((b) => b.team === team);
    for (const v of this.list) {
      if (v.navShip !== s) continue;
      v.spawn.lost = true; v.navLaunch = null;
      if (!v.alive) { v.respawnTimer = Infinity; continue; }
      if (this._onOwnDeck(v)) { this.stats.lostWithShip++; continue; }
      this.stats.diverted++;
      const a = v.driver && v.driver.ai;
      if (a && a.landRw && a.landRw.carrier) { a.landRw = null; a.landPhase = ''; }
      if (v.def.kind === 'jet') {
        const rw = (g.map.runways || []).find((r) => r.team === team);
        if (rw) { v.spawn.x = rw.x0 + rw.dx * rw.len * 0.5 - rw.dz * 45; v.spawn.z = rw.z0 + rw.dz * rw.len * 0.5 + rw.dx * 45; v.spawn.yaw = rw.yaw + Math.PI / 2; }
      } else if (base && base.pads && base.pads.length) {
        // a free pad at the base
        let best = base.pads[0], bd = -1;
        for (const p of base.pads) {
          let near = 1e9;
          for (const o of g.vehicles.list) if (o !== v && o.alive) near = Math.min(near, Math.hypot(o.pos.x - p.x, o.pos.z - p.z));
          if (near > bd) { bd = near; best = p; }
        }
        v.spawn.x = best.x; v.spawn.z = best.z;
      }
    }
  }
}
