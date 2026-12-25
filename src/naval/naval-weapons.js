import { settle } from '../core/shape.ts';
import { hypot2, hypot3 } from '../core/math.js';
import { CONFIG, MAX_SUBSTEPS } from '../core/config.js';
import * as THREE from 'three';
import { WeaponState, ballisticPitch } from '../entities/weapons.js';

/**
 * Warship weapon systems. Every mount fights only while its gunner (an NCU of the ship's company, crew.js) is at his
 * post and the mount itself is not knocked out (ShipSystem._damage wears mount hp down).
 *
 *  - Guns (57–130 mm): gun-artillery shells on a flat ballistic solution with lead, at enemy warships first, then at
 *    enemy armour and craft in range and in sight (an island in the way blocks the shot).
 *  - Anti-ship missiles (canisters, or VLS cells on ships without canisters): sea-skimmers at enemy warships in radar
 *    range, a pair at a time, never more than four in the air at one ship. The ship's own radar spaces must work.
 *  - Layered missile defence against inbound missiles and rockets (anything with a motor heading at the ship):
 *    ECM / chaff first (ships with `ecm`: a radar-guided anti-ship missile may be decoyed; ships with ECM also fire
 *    ECCM-hardened missiles that are harder to decoy), then area SAMs out to 1.5 km (VLS / rotary launchers), then
 *    point-defence missiles (RAM) inside 1 km, then the CIWS inside 650 m.
 *  - Air defence: SAMs at enemy aircraft in range and in sight after a 2 s lock; CIWS and deck MGs at close aircraft
 *    and helicopters; deck MGs also at enemy infantry and boarders close aboard.
 *
 * Turret visuals train and elevate at the mount's slew rate; a gun fires only once laid on the solution.
 */

const WPN = { gun127: 'navgun127', gun130: 'navgun127', gun130x2: 'navgun130x2', gun100: 'navgun100', gun76: 'navgun76', gun57: 'navgun57', ciws: 'navciws', ram: 'navpdm', sam: 'navsam', vls: 'navsam', ashm: 'navashm', lacm: 'navlacm', hmg: 'navhmg' };
const KIND = { gun127: 'gun', gun130: 'gun', gun130x2: 'gun', gun100: 'gun', gun76: 'gun', gun57: 'gun', ciws: 'ciws', ram: 'ram', sam: 'sam', vls: 'vls', ashm: 'ashm', lacm: 'lacm', hmg: 'hmg' };
/** Train / elevation rates (rad/s). */
const SLEW = { gun: 0.55, ciws: 2.4, ram: 1.5, sam: 1.1, hmg: 2.6, vls: 0, ashm: 0, lacm: 0 };
const ASHM_RANGE = 3200, SAM_RANGE = 1500, PD_SAM = [450, 1500], PD_RAM = [180, 1000], CIWS_R = 650, HMG_R = 380, CIWS_AIR = 1300;
const SAM_LOCK = 2, SAM_GAP = 4;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3();

const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

export class NavalWeapons {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.time = 0;
    this._fc = 0; this._pd = 0;
    /** inbound missiles being tracked: {p, def, lastAge, staleT, ship, alive, pd, proxy} */
    this.threats = [];
    this.stats = { shells: 0, ashm: 0, sams: 0, pdm: 0, ciwsKills: 0, decoyed: 0, chaff: 0, threats: 0 };
    const sys = game.ships;
    for (const s of sys.list) this._arm(s);
    // a respawnable craft's new hull comes armed
    game.bus.on('ship:respawn', (s) => this._arm(s));
    settle(this, [], ['_later']);
  }

  /** Builds a ship's mounts (weapon states, ammunition, turret links). */
  _arm(s) {
    {
      // stand-in launcher: rounds never strike their own ship (its kinematic body is excluded from their rays)
      s.fireVeh = { id: 900 + s.id, team: s.team, body: s.body, alive: true, isAircraft: false, pos: s.pos, vel: s.vel, occupied: true, ship: s, def: { type: 'ship', kind: 'ship', role: 'ship', label: s.def.name, health: s.tough, mounts: [] } };
      s.mounts.length = 0;
      const L = s.L, dm = s.def.mounts, hasAshm = dm.some((m) => m.type === 'ashm');
      L.mounts.forEach((mt, i) => {
        const kind = KIND[mt.type] || 'gun', tv = s.visual && s.visual.turrets[i];
        // a mount without its own gunner is worked by the gunner of the first mount of its type
        let ci = i;
        if (mt.skip) { const j = dm.findIndex((x) => x.type === mt.type && !x.skip); if (j >= 0) ci = j; }
        const shooter = { id: -1, team: s.team, name: `${s.def.name}`, isPlayer: false, alive: true, vehicle: s.fireVeh, spotted: 0, muzzleFlash: 0, kills: 0, pos: new THREE.Vector3(), eccm: !!s.def.ecm };
        const m = {
          i, ci, type: mt.type, kind, lx: mt.x, ly: mt.y, lz: mt.z, face: mt.face || 0, arc: mt.arc === undefined ? Math.PI : mt.arc, hp: 100,
          w: new WeaponState(WPN[mt.type] || 'navgun76'), shooter, yaw: 0, pitch: 0, wantYaw: 0, wantPitch: 0, laid: false, next: 0, target: null,
          lockT: 0, burst: 0, bx: 0, bz: 0, tv, trunY: tv ? tv.trunnion[1] : 1.4, trunZ: tv ? tv.trunnion[2] : 0, barrel: tv ? tv.barrel : 0,
          ammo: 0, ashm: 0, pdAmmo: 0, wpd: null, wship: null,
        };
        if (kind === 'gun') m.ammo = 700;
        else if (kind === 'ciws' || kind === 'hmg') m.ammo = Infinity;
        else if (kind === 'ram') { m.pdAmmo = 21; m.wpd = m.w; }
        else if (kind === 'sam') { m.ammo = 24; m.pdAmmo = 16; m.wpd = new WeaponState('navpdm'); }
        else if (kind === 'vls') {
          const n = mt.cells || 32;
          m.ashm = hasAshm ? 0 : Math.round(n * 0.2); m.ammo = Math.round((n - m.ashm) * 0.6); m.pdAmmo = n - m.ashm - m.ammo;
          m.wpd = new WeaponState('navpdm'); m.wship = new WeaponState('navashm');
        } else if (kind === 'ashm') { m.ashm = mt.rounds || mt.n || 4; m.wship = m.w; }
        else if (kind === 'lacm') { m.lacm = mt.rounds || mt.n || 4; m.wland = m.w; }
        s.mounts.push(m);
      });
      s.chaffUntil = 0; s.wpnNext = Math.random() * 0.5; s.ashmNext = 0; s.track = null; s.fireMission = null;
    }
  }

  /** Land-attack cruise missiles left aboard a ship (crewed, intact launchers). */
  lacmLeft(s) { let n = 0; for (const m of s.mounts) if (m.kind === 'lacm' && m.hp > 0) n += m.lacm; return n; }

  /**
   * A LACM barrage at a ground point (the theatre commander's strike, craft-ops.js): up to n missiles out of her
   * canisters a second apart; they climb out, cruise low and dive onto the point (combat.js 'lacm' homing).
   * @returns {number} missiles fired
   */
  fireLacm(s, x, z, n = 2) {
    const g = this.game;
    if (!s.alive || s.modules.radar < 0.2) return 0;
    const y = g.map.terrain.height(x, z);
    let fired = 0;
    for (const m of s.mounts) {
      if (m.kind !== 'lacm' || !this._ok(s, m)) continue;
      while (fired < n && m.lacm > 0) {
        const k = fired;
        // (a salvo leaves the canisters a second apart, each on its own spot round the aim point)
        const ox = (Math.random() - 0.5) * 14, oz = (Math.random() - 0.5) * 14;
        m.lacm--; fired++;
        const go = () => {
          if (!s.alive) return;
          s.toWorld(m.lx, m.ly + 2.4, m.lz, _o);
          _d.set(Math.sin(m.face) * 0.6, 0.8, Math.cos(m.face) * 0.6).transformDirection(s.mat).normalize();
          const w = m.wland;
          w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
          m.shooter.pos.copy(_o);
          if (g.combat.fire(m.shooter, w, _o, _d, 1, { point: { x: x + ox, y, z: z + oz } })) this.stats.lacm = (this.stats.lacm || 0) + 1;
        };
        if (k === 0) go(); else (this._later || (this._later = [])).push({ t: this.time + k * 1.1, f: go });
      }
    }
    if (fired) g.bus.emit('ship:lacm', s, x, z, fired);
    return fired;
  }

  /** Naval gunfire support: her guns on a ground point until `until` (when no enemy ship needs them). */
  fireMission(s, x, z, until) {
    const y = this.game.map.terrain.height(x, z);
    s.fireMission = { until, tgt: { alive: true, kind: 'point', pos: new THREE.Vector3(x, y, z), vel: null } };
  }

  /** Is the mount able to fight (crewed, intact, its ship afloat and fighting)? */
  _ok(s, m) {
    return m.hp > 0 && this.game.shipCrew && this.game.shipCrew.manned(s, m.ci);
  }

  update(dt) {
    const g = this.game, sys = g.ships;
    if (!sys) return;
    this.time += dt;
    if (this._later && this._later.length) for (let i = this._later.length - 1; i >= 0; i--) if (this.time >= this._later[i].t) { const f = this._later[i].f; this._later.splice(i, 1); f(); }
    for (const s of sys.list) {
      if (!s.alive) continue;
      for (const m of s.mounts) this._slew(m, dt);
    }
    if ((this._pd -= dt) <= 0) { this._pd = 0.1; this._scanThreats(); this._defend(0.1); }
    if ((this._fc -= dt) <= 0) { this._fc = 0.25; for (const s of sys.list) if (s.alive && this.time >= s.wpnNext) { s.wpnNext = this.time + 0.5; this._fireControl(s); } }
    // laid guns fire on their own timers between fire-control passes
    for (const s of sys.list) {
      if (!s.alive) continue;
      for (const m of s.mounts) if (m.target && m.laid && this.time >= m.next) this._shoot(s, m);
    }
  }

  // ------------------------------------------------------------------------------------------- turret laying

  _slew(m, dt) {
    const r = SLEW[m.kind] * dt;
    if (!r) return;
    const want = m.target ? m.wantYaw : 0, wp = m.target ? m.wantPitch : 0;
    const dy = wrap(want - m.yaw), dp = wp - m.pitch;
    m.yaw += Math.max(-r, Math.min(r, dy));
    m.pitch += Math.max(-r * 0.7, Math.min(r * 0.7, dp));
    m.laid = !!m.target && Math.abs(wrap(want - m.yaw)) < 0.035 && Math.abs(wp - m.pitch) < 0.035;
  }

  /**
   * Lays mount m on world point (x, y, z): yaw relative to the mount's face, elevation from the gun's ballistics.
   * @returns {boolean} the point is inside the mount's arc and (for guns) its range
   */
  _lay(s, m, x, y, z) {
    s.toWorld(m.lx, m.ly + m.trunY, m.lz, _o);
    const dx = x - _o.x, dz = z - _o.z, dh = hypot2(dx, dz);
    const rel = wrap(Math.atan2(dx, dz) - s.yaw - m.face);
    if (Math.abs(rel) > m.arc) return false;
    let e;
    const def = m.w.def;
    if (def.gravity > 0) {
      e = ballisticPitch(dh, y - _o.y, def.speed, def.gravity, false);
      if (Number.isNaN(e)) return false;
    } else e = Math.atan2(y - _o.y, dh);
    m.wantYaw = rel; m.wantPitch = Math.max(-0.2, Math.min(1.45, e - s.pitch * Math.cos(rel)));
    return true;
  }

  /** World muzzle position and laid direction of a trainable mount. */
  _muzzle(s, m, outO, outD) {
    const a = m.face + m.yaw, ce = Math.cos(m.pitch), se = Math.sin(m.pitch);
    const fwd = m.trunZ + ce * m.barrel;
    s.toWorld(m.lx + Math.sin(a) * fwd, m.ly + m.trunY + se * m.barrel, m.lz + Math.cos(a) * fwd, outO);
    outD.set(Math.sin(a) * ce, se, Math.cos(a) * ce).transformDirection(s.mat);
  }

  /** Islands between two points block a shot (terrain sampled every ~80 m; the sea is open). */
  _clear(x0, y0, z0, x1, y1, z1) {
    const T = this.game.map.terrain, d = hypot2(x1 - x0, z1 - z0), n = Math.min(48, Math.ceil(d / 80));
    for (let k = 1; k < n; k++) {
      const t = k / n, h = T.height(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
      if (h > y0 + (y1 - y0) * t - 1) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------------------------------- fire control

  _fireControl(s) {
    const g = this.game, sys = g.ships, team = s.team;
    const radar = s.modules.radar > 0.3;
    // the nearest enemy warship (radar picture), enemy armour and craft, enemy aircraft
    let ship = null, sd = ASHM_RANGE * ASHM_RANGE;
    for (let i = 0, os = sys.list; i < os.length; i++) { const o = os[i];
      if (!o.alive || o.team === team) continue;
      const d = (o.pos.x - s.pos.x) ** 2 + (o.pos.z - s.pos.z) ** 2;
      if (d < sd) { sd = d; ship = o; }
    }
    s.track = ship;
    const hasHmg = s.mounts.some((m) => m.kind === 'hmg' && m.hp > 0);
    for (let j = 0, ms = s.mounts; j < ms.length; j++) { const m = ms[j];
      if (!this._ok(s, m)) { m.target = null; continue; }
      if (m.kind === 'gun') this._gunTarget(s, m, ship, Math.sqrt(sd));
      else if (m.kind === 'ciws') { if (!m.pdBusy) this._airTarget(s, m, CIWS_AIR, false); }
      else if (m.kind === 'hmg') this._hmgTarget(s, m);
      else if (m.kind === 'sam' || m.kind === 'vls') this._samTarget(s, m, radar);
      if ((m.kind === 'ashm' || (m.kind === 'vls' && m.ashm > 0)) && ship && radar && m.ashm > 0) this._ashm(s, m, ship, Math.sqrt(sd));
    }
    void hasHmg;
  }

  _gunTarget(s, m, ship, sd) {
    const g = this.game, range = m.w.def.range;
    let tg = null;
    if (ship && sd < range && this._clear(s.pos.x, 12, s.pos.z, ship.pos.x, 12, ship.pos.z)) tg = ship;
    if (!tg) {
      // enemy armour and craft within range and in sight of the gun (nearest first)
      let bd = range * range;
      for (const v of g.vehicles.list) {
        if (!v.alive || !v.occupied || v.team === s.team || v.isAircraft) continue;
        const d = (v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2;
        if (d >= bd) continue;
        if (!this._clear(s.pos.x, s.pos.y + m.ly + 2, s.pos.z, v.pos.x, v.pos.y + 1.5, v.pos.z)) continue;
        bd = d; tg = v;
      }
    }
    // naval gunfire support: the ordered ground point (fire mission) when nothing else needs the gun
    const FM = s.fireMission;
    if (!tg && FM && this.time < FM.until && hypot2(FM.tgt.pos.x - s.pos.x, FM.tgt.pos.z - s.pos.z) < range) tg = FM.tgt;
    if (!tg) { m.target = null; return; }
    // a new target: the first rounds fall wide and the spotters walk them on (bracketing), salvo by salvo
    const dist = hypot2(tg.pos.x - s.pos.x, tg.pos.z - s.pos.z);
    if (tg !== m.target) { const e = dist * (0.035 + Math.random() * 0.03), a = Math.random() * Math.PI * 2; m.bx = Math.cos(a) * e; m.bz = Math.sin(a) * e; }
    // lead: time of flight at the shell's horizontal speed
    const tof = dist / (m.w.def.speed * 0.85);
    const ty = tg.kind === 'ship' ? tg.pos.y + tg.def.D * 0.6 : tg.pos.y + 1;
    const vx = tg.vel ? tg.vel.x : 0, vz = tg.vel ? tg.vel.z : 0;
    m.aimX = tg.pos.x + vx * tof + m.bx; m.aimY = ty; m.aimZ = tg.pos.z + vz * tof + m.bz;
    m.target = this._lay(s, m, m.aimX, m.aimY, m.aimZ) ? tg : null;
  }

  _airTarget(s, m, range, sam) {
    const g = this.game;
    let tg = m.target && m.target.alive && m.target.isAircraft ? m.target : null, bd = range * range;
    if (tg && (tg.pos.x - s.pos.x) ** 2 + (tg.pos.z - s.pos.z) ** 2 > bd) tg = null;
    if (!tg) for (let i = 0, vs = g.vehicles.list; i < vs.length; i++) { const v = vs[i];
      if (!v.alive || !v.isAircraft || !v.occupied || v.team === s.team || v.altitude < 8) continue;
      const d = (v.pos.x - s.pos.x) ** 2 + (v.pos.y - s.pos.y) ** 2 + (v.pos.z - s.pos.z) ** 2;
      if (d >= bd) continue;
      if (!this._clear(s.pos.x, 15, s.pos.z, v.pos.x, v.pos.y, v.pos.z)) continue;
      bd = d; tg = v;
    }
    if (tg !== m.target) m.lockT = this.time;
    if (!tg) { m.target = null; return; }
    if (sam) { m.target = tg; return; }
    const dist = Math.sqrt((tg.pos.x - s.pos.x) ** 2 + (tg.pos.y - s.pos.y) ** 2 + (tg.pos.z - s.pos.z) ** 2), tof = dist / (m.w.def.mv || 900);
    m.aimX = tg.pos.x + tg.vel.x * tof; m.aimY = tg.pos.y + tg.vel.y * tof; m.aimZ = tg.pos.z + tg.vel.z * tof;
    m.target = this._lay(s, m, m.aimX, m.aimY, m.aimZ) ? tg : null;
  }

  _hmgTarget(s, m) {
    const g = this.game;
    // aircraft close in, then enemy soldiers in the water, in boats or aboard (boarders)
    this._airTarget(s, m, 600, false);
    if (m.target) return;
    let tg = null, bd = HMG_R * HMG_R;
    s.toWorld(m.lx, m.ly + 1.4, m.lz, _a);
    for (const u of g.soldiers) {
      if (!u.alive || u.team === s.team || u.downed || (u.vehicle && !u.vehicle.alive)) continue;
      const dx = u.pos.x - _a.x, dz = u.pos.z - _a.z;
      if (Math.abs(dx) > HMG_R || Math.abs(dz) > HMG_R) continue;
      const d = dx * dx + dz * dz + (u.pos.y - _a.y) ** 2;
      if (d >= bd || !g.physics.losClear(_a.x, _a.y, _a.z, u.pos.x, u.pos.y + 1.2, u.pos.z)) continue;
      bd = d; tg = u;
    }
    if (!tg) { m.target = null; return; }
    m.aimX = tg.pos.x; m.aimY = tg.pos.y + 1.1; m.aimZ = tg.pos.z;
    m.target = this._lay(s, m, m.aimX, m.aimY, m.aimZ) ? tg : null;
  }

  _samTarget(s, m, radar) {
    if (!radar || m.ammo <= 0) { m.target = null; return; }
    this._airTarget(s, m, SAM_RANGE, true);
    const tg = m.target;
    if (!tg || this.time - m.lockT < SAM_LOCK || this.time < m.next) return;
    if (m.kind === 'sam' && !this._lay(s, m, tg.pos.x, tg.pos.y, tg.pos.z)) return;
    const g = this.game;
    if (m.kind === 'vls') { s.toWorld(m.lx, m.ly + 1, m.lz, _o); _d.set(0, 1, 0); }
    else { s.toWorld(m.lx, m.ly + m.trunY + 0.6, m.lz, _o); _d.set(tg.pos.x - _o.x, tg.pos.y - _o.y + 20, tg.pos.z - _o.z).normalize(); }
    const w = m.w;
    w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
    m.shooter.pos.copy(_o);
    if (g.combat.fire(m.shooter, w, _o, _d, 1, { lock: tg })) {
      m.ammo--; m.next = this.time + SAM_GAP; this.stats.sams++;
      g.bus.emit('sound', 'missile', _o.x, _o.y, _o.z);
    }
  }

  _ashm(s, m, ship, dist) {
    const g = this.game;
    if (this.time < s.ashmNext || dist > ASHM_RANGE || dist < 300) return;
    if (!this._clear(s.pos.x, 8, s.pos.z, ship.pos.x, 8, ship.pos.z)) return;
    // no more than four in the air at one ship from this one
    const P = g.combat.projectiles.items;
    let n = 0;
    for (let i = 0; i < g.combat.projectiles.active; i++) if (P[i].target === ship && P[i].def.homing === 'ship' && P[i].shooter && P[i].shooter.vehicle === s.fireVeh) n++;
    if (n >= 4) return;
    const w = m.wship;
    s.toWorld(m.lx, m.ly + 2.2, m.lz, _o);
    if (m.kind === 'vls') _d.set(0, 1, 0);
    else {
      // canisters point abeam (their face), angled up
      _d.set(Math.sin(m.face) * 0.9, 0.42, Math.cos(m.face) * 0.9).transformDirection(s.mat).normalize();
    }
    for (let k = 0; k < 2 && m.ashm > 0; k++) {
      w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
      m.shooter.pos.copy(_o);
      if (g.combat.fire(m.shooter, w, _o, _d, 1, { lock: ship })) { m.ashm--; this.stats.ashm++; }
    }
    s.ashmNext = this.time + 40;
    g.bus.emit('ship:ashm', s, ship);
  }

  /** A laid gun / CIWS / MG fires at its target. */
  _shoot(s, m) {
    const g = this.game, w = m.w, def = w.def;
    if (m.kind === 'sam' || m.kind === 'vls' || m.kind === 'ram' || m.kind === 'ashm') return;
    if (!m.target.alive || m.ammo <= 0) { m.target = null; return; }
    this._muzzle(s, m, _o, _d);
    // the solution, not the barrel, sets the round's line (the barrel is laid on it within 2°)
    _b.set(m.aimX - _o.x, m.aimY - _o.y, m.aimZ - _o.z);
    if (def.gravity > 0) {
      const dh = hypot2(_b.x, _b.z), e = ballisticPitch(dh, _b.y, def.speed, def.gravity, false);
      if (Number.isNaN(e)) { m.target = null; return; }
      _d.set(_b.x / dh * Math.cos(e), Math.sin(e), _b.z / dh * Math.cos(e));
    } else _d.copy(_b).normalize();
    w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
    m.shooter.pos.copy(_o);
    const air = m.target.isAircraft ? m.target : undefined;
    // a rolling deck spreads the fall of shot
    const spread = 1 + Math.abs(s.roll) * 6 + Math.abs(s.pitch) * 6;
    if (g.combat.fire(m.shooter, w, _o, _d, spread, air ? { air } : undefined)) {
      if (m.kind === 'gun') {
        m.ammo--; this.stats.shells++;
        // spotting corrections (slower from a ship under way or a target that manoeuvres)
        const c = 0.72 + Math.min(0.2, (Math.abs(s.speed) + (m.target.speed ? Math.abs(m.target.speed) : 0)) * 0.012);
        m.bx *= c; m.bz *= c;
      }
    }
    const rpm = def.rpm || 60;
    // (due between two frames: the next one is counted from when it was due, not from the frame it left in)
    const due = this.time - m.next < CONFIG.fixedDt * MAX_SUBSTEPS ? m.next : this.time;
    if (m.kind === 'ciws') {
      // bursts: 1.5 s on, 1 s off (20 rounds a second drawn)
      m.burst += 0.05;
      m.next = due + (m.burst > 1.5 ? (m.burst = 0, 1.0) : 0.05);
    } else if (m.kind === 'hmg') {
      m.burst += 0.1;
      m.next = due + (m.burst > 2 ? (m.burst = 0, 1.2) : 0.1);
    } else m.next = due + 60 / rpm * (0.9 + Math.random() * 0.2);
  }

  // ------------------------------------------------------------------------------------------- missile defence

  /** Finds inbound missiles and rockets heading at a warship. */
  _scanThreats() {
    const g = this.game, sys = g.ships, pool = g.combat.projectiles, P = pool.items;
    // drop stale records (the projectile has gone: its pool slot stopped ageing or was reused)
    for (let i = this.threats.length - 1; i >= 0; i--) {
      const r = this.threats[i], p = r.p;
      if (r.alive && p.def === r.def && p.age > r.lastAge) { r.lastAge = p.age; r.staleT = 0; continue; }
      if (r.alive && p.def === r.def && (r.staleT += 0.1) < 0.35) continue;
      r.alive = false; r.proxy.alive = false;
      if (p._navThr === r) p._navThr = null;
      this.threats[i] = this.threats[this.threats.length - 1]; this.threats.pop();
    }
    for (let i = 0; i < pool.active; i++) {
      const p = P[i], def = p.def;
      if (!def || !(def.trail || def.homing === 'ship') || def.homing === 'pd' || def.homing === 'air' || !p.shooter) continue;
      if (p._navThr && p._navThr.alive) continue;
      const team = p.shooter.team, vx = p.vel.x, vy = p.vel.y, vz = p.vel.z, v2 = vx * vx + vy * vy + vz * vz;
      if (v2 < 400) continue;
      for (let j = 0, ss = sys.list; j < ss.length; j++) { const s = ss[j];
        if (!s.alive || s.team === team) continue;
        const rx = s.pos.x - p.pos.x, rz = s.pos.z - p.pos.z, ry = s.pos.y + 5 - p.pos.y, r2 = rx * rx + ry * ry + rz * rz;
        if (r2 > 1700 * 1700) continue;
        // closest approach of its present course (a homing missile at this ship counts whatever its course)
        const t = (rx * vx + ry * vy + rz * vz) / v2;
        if (t < 0) continue;
        const mx = rx - vx * t, my = ry - vy * t, mz = rz - vz * t;
        if (p.target !== s && mx * mx + my * my + mz * mz > (s.radius + 25) ** 2) continue;
        const rec = { p, def, lastAge: p.age, staleT: 0, ship: s, alive: true, pd: 0, ecm: false, proxy: null };
        rec.proxy = { kind: 'missile', alive: true, pos: p.pos, vel: p.vel, rec, kill: () => this._kill(rec) };
        p._navThr = rec;
        this.threats.push(rec); this.stats.threats++;
        break;
      }
    }
  }

  _kill(rec) {
    if (!rec.alive) return;
    const p = rec.p;
    if (p.def === rec.def) p.life = 0; // it bursts where it is, harmlessly far out
    rec.alive = false; rec.proxy.alive = false;
  }

  /** Each tracked inbound: chaff / jamming, area SAM, point-defence missile, CIWS, outermost layer first. */
  _defend(dt) {
    const g = this.game;
    for (let i = 0, ss = g.ships.list; i < ss.length; i++) { const s = ss[i]; for (let j = 0, ms = s.mounts; j < ms.length; j++) { const m = ms[j]; m.pdBusy = false; } }
    for (let k = 0, rs = this.threats; k < rs.length; k++) { const r = rs[k];
      if (!r.alive) continue;
      const s = r.ship, p = r.p;
      if (!s.alive) continue;
      const dist = hypot3(s.pos.x - p.pos.x, s.pos.y + 5 - p.pos.y, s.pos.z - p.pos.z);
      const radar = s.modules.radar > 0.3;
      // soft kill: chaff rockets and jamming (ECM ships)
      if (!r.ecm && s.def.ecm && radar && dist < 2200) {
        r.ecm = true;
        if (this.time > s.chaffUntil - 3) { s.chaffUntil = this.time + 9; this.stats.chaff++; this._chaff(s); }
      }
      if (r.def.homing === 'ship' && p.target !== s && p.flareChecked && !r.decoy) { r.decoy = true; this.stats.decoyed++; }
      if (!radar) { this._ciws(s, r, dist, dt); continue; }
      // area / point-defence missiles: one at a time per layer
      if (r.pd < 1 && dist > PD_SAM[0] && dist < PD_SAM[1]) this._pdLaunch(s, r, 'vls', 'sam');
      else if (r.pd < 2 && dist > PD_RAM[0] && dist < PD_RAM[1]) this._pdLaunch(s, r, 'ram', 'vls', 'sam');
      this._ciws(s, r, dist, dt);
    }
  }

  _pdLaunch(s, r, ...kinds) {
    const g = this.game;
    for (let i = 0, ks = kinds; i < ks.length; i++) { const k = ks[i]; for (let j = 0, ms = s.mounts; j < ms.length; j++) { const m = ms[j];
      if (m.kind !== k || m.pdAmmo <= 0 || !this._ok(s, m)) continue;
      const w = m.wpd;
      if (k === 'vls') { s.toWorld(m.lx, m.ly + 1, m.lz, _o); _d.set(0, 1, 0); }
      else {
        if (!this._lay(s, m, r.p.pos.x, r.p.pos.y, r.p.pos.z)) continue;
        s.toWorld(m.lx, m.ly + m.trunY + 0.6, m.lz, _o);
        _d.set(r.p.pos.x - _o.x, r.p.pos.y - _o.y + 8, r.p.pos.z - _o.z).normalize();
        m.target = null; m.yaw = m.wantYaw; m.pitch = Math.max(0, m.wantPitch);
      }
      w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
      m.shooter.pos.copy(_o);
      if (g.combat.fire(m.shooter, w, _o, _d, 1, { lock: r.proxy })) {
        m.pdAmmo--; r.pd++; this.stats.pdm++;
        g.bus.emit('sound', 'missile', _o.x, _o.y, _o.z);
        return true;
      }
    } }
    return false;
  }

  _ciws(s, r, dist, dt) {
    if (dist > CIWS_R) return;
    const g = this.game, p = r.p;
    for (const m of s.mounts) {
      if (m.kind !== 'ciws' || !this._ok(s, m)) continue;
      if (!this._lay(s, m, p.pos.x, p.pos.y, p.pos.z)) continue;
      m.pdBusy = true; m.target = null;
      // the radar-laid gun snaps onto an inbound at this range
      m.yaw = m.wantYaw; m.pitch = m.wantPitch;
      this._muzzle(s, m, _o, _d);
      _d.set(p.pos.x - _o.x, p.pos.y - _o.y, p.pos.z - _o.z).normalize();
      const w = m.w;
      w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
      m.shooter.pos.copy(_o);
      g.combat.fire(m.shooter, w, _o, _d, 1);
      g.particles.tracer(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, dist);
      // a burst's chance of a kill: better as it closes, worse against a fast, small rocket
      const pk = dt * 2.4 * (1 - dist / (CIWS_R + 150)) * (r.def.homing === 'ship' ? 1 : 0.7);
      if (Math.random() < pk) { this._kill(r); this.stats.ciwsKills++; return; }
    }
  }

  /** Chaff rockets: grey clouds bursting off both sides. */
  _chaff(s) {
    const g = this.game;
    for (let k = 0; k < 4; k++) {
      const side = k % 2 ? 1 : -1, along = (k < 2 ? 0.15 : -0.15) * s.def.L;
      s.toWorld(side * (s.def.B * 0.5 + 30), 30 + Math.random() * 10, along, _a);
      for (let j = 0; j < 6; j++) g.particles.emit(_a.x, _a.y, _a.z, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6,
        6 + Math.random() * 4, 2, 9 + Math.random() * 4, 0.72, 0.74, 0.75, 0.8, false, -0.2, 0.4);
    }
    g.bus.emit('sound', 'release', s.pos.x, s.pos.y + 15, s.pos.z);
  }

  // ------------------------------------------------------------------------------------------- visuals

  /** Turret train / elevation for ships near the camera. */
  render(cam) {
    const sys = this.game.ships;
    for (const s of sys.list) {
      if (!s.visual || s.sunk) continue;
      if ((s.pos.x - cam.x) ** 2 + (s.pos.z - cam.z) ** 2 > 2500 * 2500) continue;
      for (const m of s.mounts) {
        const tv = m.tv;
        if (!tv) continue;
        tv.yaw.rotation.y = m.face + m.yaw;
        tv.pitch.rotation.x = -m.pitch;
      }
    }
  }

  /** Ship's weapon summary (HUD / tests). */
  summary(s) {
    const out = { guns: 0, ciws: 0, sam: 0, pdm: 0, ashm: 0, manned: 0 };
    for (const m of s.mounts) {
      if (m.kind === 'gun') out.guns += m.ammo;
      if (m.kind === 'ciws') out.ciws++;
      if (m.kind === 'sam' || m.kind === 'vls') out.sam += m.ammo;
      out.pdm += m.pdAmmo; out.ashm += m.ashm;
      if (this._ok(s, m)) out.manned++;
    }
    return out;
  }
}
