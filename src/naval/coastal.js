import * as THREE from 'three';
import { ballisticPitch } from '../entities/weapons.js';
import { CONFIG } from '../core/config.js';

/**
 * Coastal batteries: the 152 mm guns at both bases, the harbour objectives (JULIET, KILO) and PAPA. Each gun is a
 * static emplacement (vehicle def `coastgun`) worked by its battery crew: unless a player has taken the layer's seat,
 * the crew finds the nearest enemy warship in range (then enemy landing craft and amphibious vehicles afloat), lays
 * the gun on a ballistic solution with lead, and fires. As with the ships' guns, the first rounds of a new target fall
 * wide and the battery's spotters walk them on salvo by salvo.
 *
 * A base battery belongs to its side; an objective's battery to whoever holds the objective (idle while nobody does).
 * Guns are knocked out like any emplacement (health), and the crew stops firing at a gun below a quarter health.
 */

const FC_DT = 0.5;
const _o = new THREE.Vector3(), _d = new THREE.Vector3();
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

export class CoastalBatteries {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.time = 0;
    this._fc = 0;
    this.stats = { shells: 0 };
    /** @type {{v: any, flag: number, team: number, target: any, bx: number, bz: number, next: number, wantYaw: number, wantPitch: number, aim: THREE.Vector3, shooter: any}[]} */
    this.guns = [];
    const flags = game.map.flags;
    for (const v of game.vehicles.list) {
      if (v.def.type !== 'coastgun') continue;
      let flag = -1, bd = 600 * 600;
      if (v.spawn.team < 0) flags.forEach((f, i) => {
        if (f.base) return;
        const d = (f.x - v.pos.x) ** 2 + (f.z - v.pos.z) ** 2;
        if (d < bd) { bd = d; flag = i; }
      });
      this.guns.push({
        v, flag, team: v.spawn.team, target: null, bx: 0, bz: 0, next: 0, wantYaw: v.mountYaw[0], wantPitch: 0.1, aim: new THREE.Vector3(),
        shooter: { id: -1, team: v.spawn.team, name: 'COASTAL BATTERY', isPlayer: false, alive: true, vehicle: v, spotted: 0, muzzleFlash: 0, kills: 0, pos: new THREE.Vector3() },
      });
    }
  }

  /** Side working a gun now (-1: none). */
  _team(G) {
    const v = G.v;
    if (v.seats[0] && v.seats[0].isPlayer) return -1;
    if (G.flag >= 0) return (this.game.capture ? this.game.capture.flags : this.game.map.flags)[G.flag].owner;
    return v.spawn.team;
  }

  /** @param {number} dt */
  update(dt) {
    this.time += dt;
    if (!this.guns.length) return;
    if ((this._fc += dt) >= FC_DT) { this._fc = 0; for (const G of this.guns) this._control(G); }
    for (const G of this.guns) {
      const v = G.v;
      if (!v.alive || G.team < 0 || (v.seats[0] && v.seats[0].isPlayer)) continue;
      // the crew trains and elevates the gun at the mount's slew rate
      const m = v.def.mounts[0], r = m.turnRate * dt;
      const dy = wrap(G.wantYaw - v.mountYaw[0]);
      v.mountYaw[0] = wrap(v.mountYaw[0] + Math.max(-r, Math.min(r, dy)));
      v.mountPitch[0] += Math.max(-r, Math.min(r, G.wantPitch - v.mountPitch[0]));
      if (!G.target || this.time < G.next) continue;
      if (Math.abs(dy) > 0.02 || Math.abs(G.wantPitch - v.mountPitch[0]) > 0.02) continue;
      this._shoot(G);
    }
  }

  _control(G) {
    const g = this.game, v = G.v;
    G.team = this._team(G);
    G.shooter.team = G.team;
    if (!v.alive || G.team < 0 || v.health < v.def.health * 0.25) { G.target = null; return; }
    const range = v.weapons[0].def.range;
    // enemy warships first (nearest), then landing craft and amphibious vehicles afloat
    let tg = null, bd = range * range;
    for (let i = 0, ss = g.ships ? g.ships.list : []; i < ss.length; i++) { const s = ss[i];
      if (!s.alive || s.team === G.team) continue;
      const d = (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2;
      if (d < bd && this._clear(v.pos.x, v.pos.y + 4, v.pos.z, s.pos.x, 12, s.pos.z)) { bd = d; tg = s; }
    }
    if (!tg) {
      bd = range * range;
      const T = g.map.terrain, wl = CONFIG.world.waterLevel;
      for (let j = 0, us = g.vehicles.list; j < us.length; j++) { const u = us[j];
        if (!u.alive || !u.occupied || u.team === G.team || u.isAircraft || u.def.static) continue;
        const d = (u.pos.x - v.pos.x) ** 2 + (u.pos.z - v.pos.z) ** 2;
        if (d >= bd || T.baseHeight(u.pos.x, u.pos.z) > wl - 0.5) continue;
        if (!this._clear(v.pos.x, v.pos.y + 4, v.pos.z, u.pos.x, u.pos.y + 1.5, u.pos.z)) continue;
        bd = d; tg = u;
      }
    }
    if (!tg) { G.target = null; return; }
    const dist = Math.hypot(tg.pos.x - v.pos.x, tg.pos.z - v.pos.z);
    if (tg !== G.target) { const e = dist * (0.04 + Math.random() * 0.03), a = Math.random() * Math.PI * 2; G.bx = Math.cos(a) * e; G.bz = Math.sin(a) * e; }
    const w = v.weapons[0].def, tof = dist / (w.speed * 0.8);
    const vx = tg.vel ? tg.vel.x : 0, vz = tg.vel ? tg.vel.z : 0;
    const ty = tg.kind === 'ship' ? tg.pos.y + tg.def.D * 0.6 : tg.pos.y + 1;
    G.aim.set(tg.pos.x + vx * tof + G.bx, ty, tg.pos.z + vz * tof + G.bz);
    // the solution: the mount's yaw is relative to the emplacement, the pitch from the trunnions
    const m = v.def.mounts[0], px = v.pos.x, py = v.pos.y + m.pos[1] + m.trunnion[1], pz = v.pos.z;
    const dx = G.aim.x - px, dz = G.aim.z - pz, dh = Math.hypot(dx, dz);
    const e = ballisticPitch(dh, G.aim.y - py, w.speed, w.gravity, false);
    if (Number.isNaN(e) || e > m.pitchMax) { G.target = null; return; }
    G.wantYaw = wrap(Math.atan2(dx, dz) - v.yaw);
    G.wantPitch = Math.max(m.pitchMin, e);
    G.target = tg;
  }

  _shoot(G) {
    const g = this.game, v = G.v, w = v.weapons[0], def = w.def;
    if (!G.target.alive) { G.target = null; return; }
    v.getMuzzle(0, _o, _d);
    // the round goes out on the solution (the barrel is laid on it within ~1°)
    const dx = G.aim.x - _o.x, dz = G.aim.z - _o.z, dh = Math.hypot(dx, dz);
    const e = ballisticPitch(dh, G.aim.y - _o.y, def.speed, def.gravity, false);
    if (Number.isNaN(e)) { G.target = null; return; }
    _d.set(dx / dh * Math.cos(e), Math.sin(e), dz / dh * Math.cos(e));
    w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
    G.shooter.pos.copy(_o);
    if (g.combat.fire(G.shooter, w, _o, _d, 1)) {
      this.stats.shells++;
      // spotting corrections walk the fall of shot onto the target
      const c = 0.7 + Math.min(0.2, (G.target.speed ? Math.abs(G.target.speed) : 0) * 0.015);
      G.bx *= c; G.bz *= c;
    }
    G.next = this.time + 60 / (def.rpm || 8) * (0.9 + Math.random() * 0.25);
  }

  _clear(x0, y0, z0, x1, y1, z1) {
    const T = this.game.map.terrain, d = Math.hypot(x1 - x0, z1 - z0), n = Math.min(48, Math.ceil(d / 80));
    for (let k = 1; k < n; k++) {
      const t = k / n, h = T.height(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
      if (h > y0 + (y1 - y0) * t - 1) return false;
    }
    return true;
  }
}
