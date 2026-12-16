import * as THREE from 'three';
import { SHIP_DEFS } from './ship-defs.js';
import { FACTIONS } from '../entities/factions.js';
import { VEHICLE_DEFS } from '../entities/vehicle-defs.js';
import { clamp, angleDelta } from '../core/math.js';

/**
 * The amphibious ships' docks alongside. Each dock ship carries embarked vehicles in her dock (two lanes, parked nose
 * aft). Berthed stern to the quay she deballasts, her stern gate comes down onto the quay (ships.js _gateStep) and her
 * ground mechanics drive the vehicles out over the ramp onto the quay apron, run them there a while and drive them
 * back aboard to their lane: one at a time, on their own wheels (no towing, no placing). Before she sails the last
 * one is brought in and the gate waits for it.
 *
 * The vehicles are the ship's: the vehicle AI does not crew them (they are locked out of its pool).
 */

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();

/** Vehicle types embarked per dock ship (the first of each the faction fields). */
const EMBARK = ['ifv', 'apc', 'truck'];
// (the first two the faction has: one per lane)

/** Adds the dock ships' embarked vehicles to the map's vehicle spawns (with the air wings, before vehicles are built). */
export function dockSpawns(map) {
  if (map.vehicleSpawns.some((s) => s.embarked)) return;
  for (const def of Object.values(SHIP_DEFS)) {
    const wd = def.wellDeck;
    if (!wd) continue;
    const roster = FACTIONS[def.faction] ? FACTIONS[def.faction].roster : [];
    const types = [];
    for (const want of EMBARK) {
      const e = roster.find((r) => VEHICLE_DEFS[r.type] && VEHICLE_DEFS[r.type].type === want && VEHICLE_DEFS[r.type].kind === 'ground');
      if (e) types.push(e.type);
    }
    // one per lane (3.2 m either side of the centre line), midway along the dock: each has its lane clear astern
    const zm = (wd.z0 + wd.z1) / 2 + 3, slots = [[-3.2, zm], [3.2, zm]];
    types.slice(0, Math.min(types.length, slots.length)).forEach((type, k) => {
      const [lx, lz] = slots[k];
      map.vehicleSpawns.push({ type, team: def.team, x: def.team ? 2100 : -2100, z: 40 + k * 12, yaw: 0, ship: def.key, lx, lz, lyaw: Math.PI, embarked: true });
    });
  }
}

export class DockOps {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.stats = { out: 0, in: 0 };
    this.docks = [];
    for (const s of game.ships.list) {
      if (!s.L.gate || !s.L.well) continue;
      const list = game.vehicles.list.filter((v) => v.spawn.embarked && v.spawn.ship === s.def.key);
      for (const v of list) { v.navShip = s; v.dockShip = s; this._stow(v, s); }
      this.docks.push({ s, list, state: 'idle', t: 10 + s.id % 7 * 4, v: null, drv: null, path: null, i: 0, k: 0 });
    }
    this._locked = false;
  }

  /** Into her dock lane (the start of the game, a respawn while she is away). */
  _stow(v, s) {
    const sp = v.spawn, W = s.L.well;
    s.toWorld(sp.lx, W.y + v.def.ride + 0.1, sp.lz, _v);
    v.reset();
    v.body.setTranslation({ x: _v.x, y: _v.y, z: _v.z }, true);
    const yw = s.yaw + sp.lyaw;
    v.body.setRotation({ x: 0, y: Math.sin(yw / 2), z: 0, w: Math.cos(yw / 2) }, true);
    v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    if (v.teleported) v.teleported();
  }

  update(dt) {
    const g = this.game, orch = g.ai && g.ai.orchestrator;
    // their home is their lane aboard, wherever she is (a respawn, and the idle-vehicle reset, put them back there)
    for (const D of this.docks) for (const v of D.list) {
      const sp = v.spawn;
      D.s.toWorld(sp.lx, 0, sp.lz, _v);
      sp.x = _v.x; sp.z = _v.z; sp.yaw = D.s.yaw + sp.lyaw;
    }
    if (!this._locked && orch) { this._locked = true; for (const D of this.docks) for (const v of D.list) orch.lock(v, true); }
    for (const D of this.docks) this._dock(D, dt);
  }

  _dock(D, dt) {
    const s = D.s, open = (s.gateT || 0) >= 1, alongside = s.atBerth && s.moored && s.alive;
    s.dockBusy = D.state === 'out' || D.state === 'in' || D.state === 'ashore';
    if (!s.alive || s.sunk) { if (D.v) this._release(D); return; }
    // a lost embarked vehicle respawned: back into her lane if she is alongside or at sea (not mid-shuttle)
    for (const v of D.list) {
      if (!v.alive) v._dockDead = true;
      else if (v._dockDead && D.v !== v) { v._dockDead = false; this._stow(v, s); }
    }
    if (D.state === 'idle') {
      if (!open || !alongside) return;
      if ((D.t -= dt) > 0) return;
      // the next vehicle out: one in its lane, a mechanic free to drive it
      const v = D.list.filter((x) => x.alive && !x.seats[0] && this._inDock(x, s))[D.k++ % Math.max(1, D.list.length)];
      const drv = this._mechanic(s);
      if (!v || !drv) { D.t = 15; return; }
      if (v.enter(drv, 0) < 0) { D.t = 15; return; }
      drv.pinned = false; v.dockDrive = true;
      D.v = v; D.drv = drv; D.state = 'out'; D.i = 0; D.t = 0;
      const Gt = s.L.gate, lane = v.spawn.lx;
      // out: along the lane, over the gate, onto the quay and off to the side along the apron (ship-local points;
      // a vehicle parked nose forward from last time backs out)
      const side = Math.sign(lane) || 1;
      D.path = [[lane, Gt.z + 4], [lane, Gt.z - 6], [lane, Gt.z - 13], [side * 9, Gt.z - 17], [side * 20, Gt.z - 17]];
      return;
    }
    const v = D.v;
    if (!v || !v.alive || !D.drv || !D.drv.alive || D.drv.vehicle !== v) { this._release(D); return; }
    if (D.state === 'ashore') {
      v.controls.throttle = 0; v.controls.steer = 0; v.controls.brake = true;
      // engine run, checks; brought back in early when she is getting ready to sail
      if ((D.t -= dt) > 0 && alongside) return;
      const Gt = s.L.gate, lane = v.spawn.lx;
      // in: round in a loop on the apron, back to abeam the ramp, down it and along the lane to its slot, nose forward
      // (it backs out the next time)
      const side = Math.sign(lane) || 1;
      // (a K-turn on the apron, then she backs in down the ramp: stowed facing aft, ready to drive out again;
      // [x, z, 1] is a leg driven in reverse)
      D.path = [[side * 24, Gt.z - 21], [side * 11, Gt.z - 15, 1], [lane, Gt.z - 10, 1], [lane, Gt.z - 2, 1], [lane, Gt.z + 4, 1], [lane, v.spawn.lz, 1]];
      D.state = 'in'; D.i = 0; D.t = 0;
      return;
    }
    // driving (out / in)
    D.t += dt;
    if (!open && D.state === 'out') { this._park(D); return; }
    const P = D.path[D.i], last = D.i === D.path.length - 1;
    s.toWorld(P[0], 0, P[1], _v);
    const dx = _v.x - v.pos.x, dz = _v.z - v.pos.z, d = Math.hypot(dx, dz), c = v.controls;
    // (a waypoint is passed once she is within 3 m of it, or level with it along the leg: past it, short of the
    // next)
    let passed = false;
    if (!last && D.i > 0) {
      const Q = D.path[D.i - 1];
      s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v2);
      passed = (_v2.x - P[0]) * (P[0] - Q[0]) + (_v2.z - P[1]) * (P[1] - Q[1]) > 0;
    }
    if (d < (last ? 2.5 : 3) || passed) {
      if (!last) { D.i++; return; }
      c.throttle = 0; c.steer = 0; c.brake = true;
      if (Math.abs(v.speed) > 0.3) return;
      if (D.state === 'out') { D.state = 'ashore'; D.t = 40 + Math.random() * 50; this.stats.out++; return; }
      this._park(D); this.stats.in++;
      return;
    }
    const err = angleDelta(v.yaw, Math.atan2(dx, dz));
    // (a vehicle facing the wrong way backs round)
    // (on a reversing leg a point that has come to lie ahead, overshot, is driven to forwards)
    const back = P[2] === 1 ? Math.abs(err) > Math.PI / 2 : Math.abs(err) > 2.2 && d < 25;
    const vmax = last ? Math.min(back ? 2 : 3, 0.8 + d * 0.25) : back ? 2 : Math.abs(err) > 0.5 ? 2 : 4;
    c.steer = clamp((back ? -angleDelta(v.yaw + Math.PI, Math.atan2(dx, dz)) : err) * 1.7, -1, 1);
    const sp = back ? -v.speed : v.speed;
    // (more power as the speed falls short: up the ramp at a crawl)
    c.throttle = (back ? -1 : 1) * (sp < vmax ? clamp(0.45 + (vmax - sp) * 0.35, 0, 1) : 0);
    c.brake = sp > vmax + 1.2;
    if (D.t > 240) {
      // (stuck: out, she stays where she is; coming back, she is stowed rather than left on the quay as the ship sails)
      const v0 = D.v, back = D.state === 'in'; this._park(D);
      if (back && v0 && v0.alive) this._stow(v0, s);
    }
  }

  /** In her dock (ship-local floor rect, at floor height). */
  _inDock(v, s) {
    const W = s.L.well;
    s.toLocal(v.pos.x, v.pos.y, v.pos.z, _v);
    return _v.x > W.x0 && _v.x < W.x1 && _v.z > W.z0 && _v.z < W.z1 && _v.y < W.y + 4;
  }

  /** A ground mechanic of hers at his post (not on a job elsewhere). */
  _mechanic(s) {
    for (const u of s.crew || []) {
      if (!u.alive || !u.naval || u.naval.role !== 'MECH_GND' || u.vehicle || !u.pinned || u.downed) continue;
      if (u.crewJob && u.crewJob.state !== 'post' && u.crewJob.state !== 'task') continue;
      return u;
    }
    return null;
  }

  /** Engine off, brakes on, the mechanic climbs out and goes back to his rounds. */
  _park(D) {
    const v = D.v;
    if (v) { v.controls.throttle = 0; v.controls.steer = 0; v.controls.brake = true; v.dockDrive = false; }
    this._release(D);
  }

  _release(D) {
    const v = D.v, u = D.drv;
    if (v) v.dockDrive = false;
    if (u && u.alive && u.vehicle) {
      u.vehicle.exit(u, { quiet: true });
      // (back aboard: his post; the job walks him on from there)
      const j = u.crewJob, s = D.s;
      if (j && s.alive) { u.pinned = true; j.state = 'post'; j.path = null; if (u.post) { j.lx = u.post.x; j.ly = u.post.y; j.lz = u.post.z; } }
    }
    D.v = null; D.drv = null; D.state = 'idle'; D.t = 30 + Math.random() * 40; D.path = null;
  }
}
