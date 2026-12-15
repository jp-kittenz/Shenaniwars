import * as THREE from 'three';
import { SHIP_DEFS } from './ship-defs.js';
import { FACTIONS } from '../entities/factions.js';
import { VEHICLE_DEFS } from '../entities/vehicle-defs.js';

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
    this.list = game.vehicles.list.filter((v) => v.spawn.ship);
    /** deck "runways" of the carriers (angled deck, moved with the ship every frame) */
    this.decks = new Map();
    for (const s of sys.list) {
      const fd = s.def.flightDeck;
      if (s.def.cls !== 'carrier' || !fd || !fd.angle) continue;
      const len = (fd.angleZ1 - fd.angleZ0) / Math.cos(fd.angle);
      this.decks.set(s, { carrier: true, ship: s, team: -2, len, width: 26, x0: 0, z0: 0, x1: 0, z1: 0, dx: 0, dz: 1, yaw: 0, craters: [],
        lx0: 6, lz0: fd.angleZ0, lx1: 6 + (fd.angleZ1 - fd.angleZ0) * Math.tan(fd.angle), lz1: fd.angleZ1, y: fd.y });
    }
    for (const s of sys.list) sys._placeDecks(s);
    for (const v of this.list) {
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

  _onOwnDeck(v) {
    return v.navShip && v.grounded > 0 && this.game.ships._deckShip(v) === v.navShip;
  }

  update(dt) {
    void dt;
    this._syncDecks();
    for (const v of this.list) {
      const s = v.navShip;
      if (!s || v.spawn.lost) continue;
      this._home(v);
      const a = v.driver && v.driver.ai;
      if (!a) { this._readyRoom(v, s); continue; }
      // a helicopter over its moving pad matches the deck's speed (flyHeli)
      a.padVel = s.vel;
      if (v.def.kind !== 'jet') {
        if (a.heliLand && a.landed && this._onOwnDeck(v) && !v._padLanded) { v._padLanded = true; this.stats.heliLandings++; }
        else if (!a.landed) v._padLanded = false;
        continue;
      }
      // recovering to the carrier: the taxi target is the spot on the moving deck
      if (a.landRw && a.landRw.carrier) { a.taxiX = v.spawn.x; a.taxiZ = v.spawn.z; }
      // launch: on its own deck, cleared to go (full power, not held, not recovering)
      if (!v.navLaunch && this._onOwnDeck(v) && !a.jetHold && !a.landRw && !a.tug && (v.controls.throttle || 0) > 0.85 && s.modules.aviation >= 0.3) this._beginLaunch(v, s);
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
    if (!man || man.ticket[0] < 0) return;
    const t = orch.tickets[man.ticket[0]], u = t && t.soldierId >= 0 ? g.soldiers[t.soldierId] : null;
    if (!u || !u.alive || u.vehicle || u.downed || u.pinned || u.isPlayer) return;
    if (Math.hypot(u.pos.x - v.pos.x, u.pos.z - v.pos.z) < 30 && Math.abs(u.pos.y - v.pos.y) < 4) return;
    const sp = v.spawn, side = sp.lx > 0 ? -1 : 1;
    s.toWorld(sp.lx + side * 6, 0, sp.lz, _w);
    const y = this.game.map.terrain.height(_w.x, _w.z);
    u.pos.set(_w.x, y, _w.z); u.ship = s;
    if (u.vel) u.vel.set(0, 0, 0);
    if (u.ai && u.ai.reset) u.ai.reset();
    this.stats.pilotsAboard = (this.stats.pilotsAboard || 0) + 1;
  }

  /** Launch line of a carrier: catapults (start, end, local) or the ski-jump run. */
  _launchLine(v, s) {
    const fd = s.def.flightDeck;
    if (fd.cats && fd.cats.length) {
      // the bow catapults first (the waist ones cross the landing area)
      const k = (v.id + this.stats.launches) % Math.min(2, fd.cats.length), c = fd.cats[k];
      return { x0: c[0], z0: c[1], x1: c[0], z1: c[2], ski: 0 };
    }
    if (fd.ski) return { x0: -6, z0: fd.ski.z0 - 95, x1: -6, z1: fd.z1, ski: 0.21 };
    return { x0: 0, z0: 0, x1: 0, z1: fd.z1 - 10, ski: 0 };
  }

  _beginLaunch(v, s) {
    const L = this._launchLine(v, s);
    s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
    v.navLaunch = { s, L, phase: 0, t: 0, lx: _v.x, lz: _v.z, lyaw: v.yaw - s.yaw };
  }

  /** Fixed step: the deck crew's moves, catapult strokes and arresting wires. */
  fixedUpdate(h) {
    for (const v of this.list) {
      if (!v.alive || !v.navShip) { v.navLaunch = null; continue; }
      if (v.navLaunch) { this._launchStep(v, h); continue; }
      const a = v.driver && v.driver.ai;
      // the wire: a jet touching down on the angled deck is stopped in ~70 m
      if (a && a.landRw && a.landRw.carrier && v.grounded > 0 && (a.landPhase === 'roll' || a.landPhase === 'final') && this._onOwnDeck(v)) {
        const lv = v.body.linvel(), sp = Math.hypot(lv.x, lv.z);
        if (!v._trapped) { v._trapped = true; this.stats.traps++; }
        if (sp > 0.5) { const k = Math.max(0, sp - 42 * h) / sp; v.body.setLinvel({ x: lv.x * k, y: Math.min(lv.y, 0), z: lv.z * k }, true); }
      } else if (v._trapped && !(v.grounded > 0)) v._trapped = false;
      // parked (no pilot, or held for the turnaround) on its own deck: the handlers move it onto its spot
      if ((!a || a.jetHold || (a.heliLand && a.landed)) && this._onOwnDeck(v) && !v.navLaunch) this._spot(v, h);
    }
  }

  _spot(v, h) {
    const s = v.navShip, sp = v.spawn;
    // (the body, not v.pos: that is the interpolated pose a step behind, and the ship has moved since)
    const t = v.body.translation();
    s.toLocal(t.x, t.y, t.z, _v);
    const dx = sp.lx - _v.x, dz = sp.lz - _v.z, d = Math.hypot(dx, dz);
    const yawWant = s.yaw + sp.lyaw, r = v.body.rotation(), yaw = Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x));
    let dy = yawWant - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    if (d < 0.05 && Math.abs(dy) < 0.005) return;
    if (d > 40) return; // (not this ship's handlers' job: somewhere else on deck after a bad landing)
    const k = Math.min(1, 1.2 * h / Math.max(d, 1e-3));
    s.toWorld(_v.x + dx * k, _v.y, _v.z + dz * k, _w);
    v.tugTo(_w.x, _w.z, yaw + Math.max(-0.3 * h, Math.min(0.3 * h, dy)));
  }

  _launchStep(v, h) {
    const N = v.navLaunch, s = N.s, L = N.L;
    if (!s.alive) { v.navLaunch = null; return; }
    const ux = L.x1 - L.x0, uz = L.z1 - L.z0, len = Math.hypot(ux, uz), lyaw = Math.atan2(ux, uz);
    const T = this.game.map.terrain, ride = v.def.ride;
    if (N.phase === 0) {
      // the deck crew moves it to the launch position (3 m/s, turning onto the line)
      const dx = L.x0 - N.lx, dz = L.z0 - N.lz, d = Math.hypot(dx, dz), m = 3 * h;
      if (d > m) { N.lx += dx / d * m; N.lz += dz / d * m; } else { N.lx = L.x0; N.lz = L.z0; }
      let dy = lyaw - N.lyaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      N.lyaw += Math.max(-0.5 * h, Math.min(0.5 * h, dy));
      s.toWorld(N.lx, 0, N.lz, _w);
      v.tugTo(_w.x, _w.z, s.yaw + N.lyaw);
      if (d <= m && Math.abs(dy) < 0.01) { N.phase = 1; N.t = 0; }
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
