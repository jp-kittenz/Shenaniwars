/**
 * Utilities (G10): throwables, mines, FPV drones, anti-drone tools, flares, glow sticks and the bag's tools.
 *
 *  - Throwables (frag, flashbang, incendiary, smoke, blast) bounce and go off on their fuse. THROW (F on foot) throws
 *    the selected one; a long press (or Shift+F) picks the next. Mines are "thrown" at your feet: the sapper kneels
 *    and lays it; it arms after 3 s and goes off under an enemy (AP: a man, AT: a vehicle).
 *  - FPV drones (need the drone carrier): THROW with a drone selected launches it from the hand and the view goes to
 *    its camera. Each is a real quadcopter (drone-flight.ts: thrust, tilt, drag, battery, link), flown with its own
 *    controls and OSD (drone-control.js, ui/drone-osd.js): the stick tilts it (ANGLE) or rotates it (ACRO), the right
 *    thumb yaws, UP / DOWN set the throttle. Suicide drones go off on impact (or FIRE), bombers release a grenade
 *    and can pan their camera straight down, recon drones have a gimbal camera (REC: look, zoom, lock, thermal,
 *    night vision) and mark what they see, interceptors ram enemy drones. The video link fades with distance and
 *    obstacles (lower frame rate, static, then no image and the failsafe). INTERACT hands control back.
 *    Bots (special forces and scouts) fly suicide and recon drones on the same physics (an autopilot).
 *  - Anti-drone: the net gun's net brings down a drone it passes near; the jammer, held up, jams enemy drones in a
 *    30° cone out to 400 m (their link drops, the failsafe brings them down); the radar tracker shows drones within
 *    600 m; the metal detector shows mines within 4 m.
 *  - Bag tools: binoculars (zoom view), map (large minimap), knife (melee), paracord (drag a downed friendly),
 *    flare gun (a parachute flare that lights the area), glow sticks (a marker on the ground).
 */
import * as THREE from 'three';
import { ITEMS } from '../weapons/arsenal-data.js';
import { DroneFlight } from './drone-flight.ts';
import { buildDrone } from '../entities/models/drone-models.js';
import { MASK_LOS, MASK_SHOT } from './physics.js';

const MINES = 128, GLOWS = 32, DRONES = 24;
const THROW = {
  grenade: { radius: 7, damage: 120, fuse: 3.2, kind: 'frag' },
  blast: { radius: 5, damage: 170, fuse: 2.6, kind: 'blast' },
  flashbang: { radius: 14, damage: 0, fuse: 1.6, kind: 'flash' },
  incendiary: { radius: 4, damage: 25, fuse: 2.2, kind: 'fire' },
  smoke: { radius: 0, damage: 0, fuse: 1.8, kind: 'smoke' },
};
const THROW_ORDER = ['grenade', 'blast', 'flashbang', 'incendiary', 'smoke', 'landmine', 'atMine', 'fpvSuicide', 'fpvBomber', 'fpvRecon', 'fpvInterceptor'];
/** Payloads (warhead: blast radius, damage) and bot cruise speeds; the airframes are in drone-flight.ts. */
const DRONE = {
  suicide: { speed: 22, warhead: [5, 220] },
  bomber: { speed: 14, bombs: 2 },
  recon: { speed: 15 },
  interceptor: { speed: 30, warhead: [2, 40] },
};
const DRONE_KINDS = ['suicide', 'bomber', 'recon', 'interceptor'];
const def = (d) => DRONE[d.kind];
const _m = new THREE.Matrix4();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _rm = new THREE.Matrix4();

export class Utilities {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** Thrown objects in flight: {x,y,z,vx,vy,vz,t,item,team,owner}. */
    this.thrown = [];
    /** Mines: {x,y,z,team,kind,armAt,on}. */
    this.mines = [];
    /** Glow sticks: {x,y,z,until}. */
    this.glows = [];
    /** Drones in the air: {x,y,z,vx,vy,vz,yaw,pitch,kind,team,owner,bat,on,target,bombs,link}. */
    this.drones = [];
    /** The player's drone (view and controls) or null. */
    this.piloting = null;
    /** Binocular view and large map, toggled from the bag. */
    this.binocular = false; this.bigMap = false;
    /** Paracord: the downed friendly the player drags. */
    this.dragging = null;
    this.stats = { thrown: 0, mines: 0, mineHits: 0, drones: 0, droneKills: 0, jammed: 0, netted: 0, botThrows: 0, botDrones: 0 };
    this._acc = 0; this._bot = 0;
    this._build();
  }

  _build() {
    const g = this.game, scene = g.render && g.render.scene;
    if (!scene) return;
    const mk = (geo, color, n, emissive) => {
      const mat = new THREE.MeshLambertMaterial({ color, emissive: emissive || 0x000000 });
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.frustumCulled = false; m.count = 0;
      scene.add(m);
      return m;
    };
    this.mineMesh = mk(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 10), 0x3a4030, MINES);
    this.glowMesh = mk(new THREE.CylinderGeometry(0.015, 0.015, 0.16, 6), 0x55ff77, GLOWS, 0x33ff55);
    // drones: one airframe mesh and one translucent prop-disc mesh per kind
    this.droneMesh = {}; this.propMesh = {};
    for (const k of DRONE_KINDS) {
      const geo = buildDrone(k);
      const m = new THREE.InstancedMesh(geo.body, new THREE.MeshLambertMaterial({ vertexColors: true }), DRONES);
      m.frustumCulled = false; m.count = 0; scene.add(m);
      const pm = new THREE.InstancedMesh(geo.props, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.35, depthWrite: false }), DRONES);
      pm.frustumCulled = false; pm.count = 0; scene.add(pm);
      this.droneMesh[k] = m; this.propMesh[k] = pm;
    }
    this.thrownMesh = mk(new THREE.SphereGeometry(0.05, 6, 5), 0x3c4232, 64);
    // one parachute flare at a time: a light and a bright dot
    this.flareLight = new THREE.PointLight(0xffe7b0, 0, 140, 1.4);
    this.game.render.shared.add(this.flareLight);
    this.flareDot = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff2c0 }));
    this.flareDot.visible = false;
    scene.add(this.flareDot);
    this.flare = null;
  }

  // ------------------------------------------------------------------ throwing / laying / launching

  /** Utility items of a kit that THROW can use, in a fixed order. */
  throwables(kit, out = []) {
    out.length = 0;
    if (!kit) return out;
    for (const id of THROW_ORDER) if (kit.util[id] > 0) out.push(id);
    return out;
  }

  /** Whether the kit has anything THROW can use (no allocation: per frame). */
  canThrow(kit) {
    if (!kit) return false;
    for (let i = 0; i < THROW_ORDER.length; i++) if (kit.util[THROW_ORDER[i]] > 0) return true;
    return false;
  }

  /** Throws / lays / launches item `id` from soldier s toward (dx, dy, dz) with `power` (0..1). Returns a notice. */
  use(s, id, dx, dy, dz, power = 1) {
    const kit = s.kit, it = ITEMS[id], g = this.game;
    if (!kit || !(kit.util[id] > 0) || !it) return '';
    kit.util[id]--;
    if (kit.util[id] <= 0) delete kit.util[id];
    if (it.mine) {
      const x = s.pos.x + Math.sin(s.yaw) * 0.9, z = s.pos.z + Math.cos(s.yaw) * 0.9;
      this.mines.push({ x, y: g.map.terrain.height(x, z) + 0.03, z, team: s.team, kind: it.mine, armAt: g.time + 3, on: true });
      if (this.mines.length > MINES) this.mines.shift();
      this.stats.mines++;
      s.lootT = g.time + 1.4;
      return it.mine === 'at' ? 'AT MINE LAID' : 'MINE LAID';
    }
    if (it.drone) return this.launch(s, it.drone);
    const T = THROW[id];
    if (!T) return '';
    const v = 8 + 10 * power;
    const ox = s.pos.x + Math.sin(s.yaw) * 0.3, oz = s.pos.z + Math.cos(s.yaw) * 0.3, oy = s.pos.y + (s.stance === 2 ? 0.4 : s.stance ? 1.0 : 1.6);
    this.thrown.push({ x: ox, y: oy, z: oz, vx: dx * v, vy: dy * v + 2.5, vz: dz * v, t: T.fuse, item: id, team: s.team, owner: s });
    this.stats.thrown++;
    g.bus.emit('sound', 'reload');
    return '';
  }

  /** Launches a drone of `kind` from soldier s: tossed up from the hand, motors at hover. */
  launch(s, kind, target = null) {
    const g = this.game;
    const f = new DroneFlight(kind);
    const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    f.place(s.pos.x + sy * 0.7, s.pos.y + (s.stance === 2 ? 0.5 : 1.5), s.pos.z + cy * 0.7, s.yaw);
    f.v[0] = sy * 1.2; f.v[1] = 1.3; f.v[2] = cy * 1.2;
    f.throttle = f.hoverThrottle; f.thrust = f.hoverThrottle * f.spec.tw * f.spec.kg * 9.81;
    const d = {
      x: f.p[0], y: f.p[1], z: f.p[2], vx: 0, vy: 0, vz: 0, yaw: s.yaw, pitch: 0, kind, team: s.team, owner: s, on: true, target,
      bombs: DRONE[kind].bombs || 0, link: 1, t0: g.time, f, alt0: f.p[1],
      // camera: mount pitch (the bomber pans to straight down), recon gimbal, zoom, lock, vision 0 TV / 1 thermal / 2 NVG
      cam: f.spec.camTilt, camDown: false, rec: false, gy: 0, gp: -0.25, fov: f.spec.fov, zoom: 1, lock: null, vision: 0,
      jamUntil: 0, blocked: false, losT: 0, sn: String(600000000 + Math.floor(Math.random() * 99999999)), crashed: false,
    };
    this.drones.push(d);
    if (this.drones.length > DRONES) { const old = this.drones.shift(); if (old === this.piloting) this.piloting = null; }
    this.stats.drones++;
    if (s.isPlayer) { this.piloting = d; if (g.droneCtl) g.droneCtl.begin(d); return `${kind.toUpperCase()} DRONE UP · UP / DOWN THROTTLE · INTERACT TO RETURN`; }
    return '';
  }

  // ------------------------------------------------------------------ bag tools

  /** A bag tool used from the bag / quick bar. */
  useTool(s, id) {
    const g = this.game;
    switch (id) {
      case 'binoculars': this.binocular = !this.binocular; return this.binocular ? 'BINOCULARS' : '';
      case 'map': this.bigMap = !this.bigMap; document.body.classList.toggle('bigmap', this.bigMap); return '';
      case 'knife': return this.melee(s, 80, 1.9) ? 'KNIFE' : 'NOTHING IN REACH';
      case 'paracord': {
        if (this.dragging) { this.dragging = null; return 'LET GO'; }
        let best = null, bd = 2.6;
        for (const o of g.soldiers) {
          if (o === s || !o.alive || !o.downed || o.team !== s.team) continue;
          const d = Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z);
          if (d < bd) { bd = d; best = o; }
        }
        this.dragging = best;
        return best ? 'DRAGGING · USE AGAIN TO LET GO' : 'NO DOWNED FRIENDLY IN REACH';
      }
      default: return '';
    }
  }

  /** Melee (knife, shovel): the nearest enemy in front within `reach`. */
  melee(s, dmg, reach) {
    const g = this.game, sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    let best = null, bd = reach;
    for (const o of g.soldiers) {
      if (!o.alive || o.team === s.team || o.vehicle) continue;
      const dx = o.pos.x - s.pos.x, dz = o.pos.z - s.pos.z, d = Math.hypot(dx, dz);
      if (d > bd || (dx * sy + dz * cy) / (d || 1) < 0.6 || Math.abs(o.pos.y - s.pos.y) > 1.5) continue;
      bd = d; best = o;
    }
    if (!best) return false;
    g.combat.damageSoldier(best, dmg, s, sy, 0, cy, false, 'MELEE');
    return true;
  }

  /** A held heavy tool's trigger: the shovel strikes; the jammer / radar / detector work while held (update). */
  toolFire(s, w) {
    const t = ITEMS[w.id] ? null : w.def;
    if (w.id === 'shovel' && w.cooldown <= 0) { w.cooldown = 0.7; this.melee(s, 55, 2); }
    return t;
  }

  /** A flare fired straight up from s: it climbs, then hangs under its parachute lighting the ground for 25 s. */
  fireFlare(s) {
    this.flare = { x: s.pos.x, y: s.pos.y + 2, z: s.pos.z, vy: 55, t: 28 };
  }

  glow(x, y, z) {
    this.glows.push({ x, y, z, until: this.game.time + 600 });
    if (this.glows.length > GLOWS) this.glows.shift();
  }

  // ------------------------------------------------------------------ per frame

  update(dt) {
    const g = this.game, time = g.time;
    this._thrownStep(dt);
    this._mineStep(dt);
    this._droneStep(dt);
    this._antiDrone();
    // flare
    const f = this.flare;
    if (f) {
      if (f.vy > 0) { f.y += f.vy * dt; f.vy -= 30 * dt; } else f.y -= 1.6 * dt;
      f.t -= dt;
      const burn = f.vy <= 0 && f.t > 0;
      this.flareLight.intensity = burn ? 900 * Math.min(1, f.t / 3) : 0;
      this.flareLight.position.set(f.x, f.y, f.z);
      this.flareDot.visible = burn; this.flareDot.position.set(f.x, f.y, f.z);
      if (f.t <= 0 || f.y < g.map.terrain.height(f.x, f.z)) { this.flare = null; this.flareLight.intensity = 0; this.flareDot.visible = false; }
    }
    // paracord drag
    const d = this.dragging, p = g.player;
    if (d) {
      if (!d.alive || !d.downed || !p.alive || p.vehicle) this.dragging = null;
      else {
        const dx = d.pos.x - p.pos.x, dz = d.pos.z - p.pos.z, dd = Math.hypot(dx, dz) || 1;
        if (dd > 1.5) { const k = (dd - 1.5) / dd; d.pos.x -= dx * k; d.pos.z -= dz * k; d.pos.y = g.map.terrain.height(d.pos.x, d.pos.z); }
        if (dd > 9) this.dragging = null;
      }
    }
    for (let i = this.glows.length - 1; i >= 0; i--) if (this.glows[i].until < time) this.glows.splice(i, 1);
    // radar tracker held: the drones about, every 2 s
    if (p.alive && p.weapon && p.weapon.id === 'radartrk' && (this._radarT = (this._radarT || 0) - dt) <= 0) {
      this._radarT = 2;
      const near = this.dronesNear(p.pos.x, p.pos.z, 600, p.team, this._near || (this._near = []));
      let nd = 1e9;
      for (const o of near) nd = Math.min(nd, Math.hypot(o.x - p.pos.x, o.z - p.pos.z));
      g.bus.emit('notice', near.length ? `RADAR: ${near.length} DRONE${near.length > 1 ? 'S' : ''} · NEAREST ${nd | 0} M` : 'RADAR: CLEAR');
    }
    this._bots(dt);
    this._draw();
  }

  _thrownStep(dt) {
    const g = this.game, T = g.map.terrain;
    for (let i = this.thrown.length - 1; i >= 0; i--) {
      const o = this.thrown[i];
      o.vy -= 9.8 * dt;
      const nx = o.x + o.vx * dt, ny = o.y + o.vy * dt, nz = o.z + o.vz * dt;
      const sp = Math.hypot(o.vx, o.vy, o.vz);
      if (sp > 0.3) {
        const r = g.physics.castRay(o.x, o.y, o.z, o.vx / sp, o.vy / sp, o.vz / sp, sp * dt + 0.05, 0xffff, null);
        if (r.hit) {
          // bounce off what it struck, losing most of its speed
          const nxv = r.nx || 0, nyv = r.ny || 1, nzv = r.nz || 0, dot = o.vx * nxv + o.vy * nyv + o.vz * nzv;
          o.vx = (o.vx - 2 * dot * nxv) * 0.35; o.vy = (o.vy - 2 * dot * nyv) * 0.35; o.vz = (o.vz - 2 * dot * nzv) * 0.35;
        } else { o.x = nx; o.y = ny; o.z = nz; }
      }
      const gy = T.height(o.x, o.z) + 0.05;
      if (o.y < gy) { o.y = gy; o.vy = Math.abs(o.vy) * 0.3; o.vx *= 0.6; o.vz *= 0.6; }
      o.t -= dt;
      if (o.t <= 0) { this._detonate(o); this.thrown.splice(i, 1); }
    }
  }

  _detonate(o) {
    const g = this.game, T = THROW[o.item], C = g.combat;
    switch (T.kind) {
      case 'smoke':
        if (g.ai && g.ai.smoke) g.ai.smoke.deploy(o.x, o.y + 1, o.z, 7, 20, g.time);
        for (let k = 0; k < 6; k++) g.particles.smoke(o.x + (Math.random() - 0.5) * 3, o.y + 1, o.z + (Math.random() - 0.5) * 3, 3, 0.6);
        break;
      case 'fire':
        if (g.fires) g.fires.ignite(o.x, o.y, o.z, 3, 25, 1);
        C.blast(o.x, o.y, o.z, T.radius, T.damage, o.owner, 'INCENDIARY', false);
        break;
      case 'flash':
        g.particles.explosion(o.x, o.y, o.z, 1.5);
        for (const s of g.soldiers) {
          if (!s.alive || s.vehicle) continue;
          const d = Math.hypot(s.pos.x - o.x, s.pos.z - o.z);
          if (d > T.radius) continue;
          if (g.ai && s.ai) g.ai.onSuppress(s.id, 2.5 * (1 - d / T.radius) + 0.5, o.x, o.z);
          if (s.ai) { s.ai.stunUntil = g.time + 3.5 * (1 - d / T.radius) + 1; }
          if (s.isPlayer) g.bus.emit('flashbang', 1 - d / T.radius);
        }
        g.bus.emit('sound', 'explosion');
        break;
      default:
        C.blast(o.x, o.y, o.z, T.radius, T.damage, o.owner, o.item.toUpperCase(), true);
    }
  }

  _mineStep() {
    const g = this.game, time = g.time;
    if ((this._mineT = (this._mineT || 0) + 1) % 3) return; // (every third frame)
    // (those on foot, gathered once for all the mines)
    const F = this._foot || (this._foot = []);
    F.length = 0;
    if (this.mines.some((m) => m.on && m.kind === 'ap')) for (const s of g.soldiers) if (s.alive && !s.vehicle) F.push(s);
    for (const m of this.mines) {
      if (!m.on || time < m.armAt) continue;
      let boom = false;
      if (m.kind === 'ap') {
        for (const s of F) {
          if (Math.abs(s.pos.x - m.x) > 1 || !s.alive || s.vehicle || s.team === m.team) continue;
          if ((s.pos.x - m.x) ** 2 + (s.pos.z - m.z) ** 2 < 0.8 && Math.abs(s.pos.y - m.y) < 1.2) { boom = true; break; }
        }
      } else {
        for (const v of g.vehicles.list) {
          if (!v.alive || v.def.kind !== 'ground' || (v.occupied && v.team === m.team)) continue;
          if ((v.pos.x - m.x) ** 2 + (v.pos.z - m.z) ** 2 < 6.5) { boom = true; v.damage(900, null); break; }
        }
      }
      if (boom) {
        m.on = false; this.stats.mineHits++;
        g.combat.blast(m.x, m.y, m.z, m.kind === 'ap' ? 4 : 6, m.kind === 'ap' ? 150 : 200, null, m.kind === 'ap' ? 'MINE' : 'AT MINE', true);
      }
    }
    if (this.mines.length && !this.mines[0].on) this.mines.shift();
  }

  _droneStep(dt) {
    const g = this.game, T = g.map.terrain, P = g.physics, time = g.time;
    for (let i = this.drones.length - 1; i >= 0; i--) {
      const d = this.drones[i], f = d.f, owner = d.owner;
      if (d.gone) { this.drones.splice(i, 1); continue; }
      // ---- controls: the player's (drone-control.js sets the sticks), or the autopilot
      if (d.on && f.armed) {
        if (d === this.piloting) { if (g.droneCtl) g.droneCtl.fly(d, dt); }
        else if (!this._botFly(d)) { f.armed = false; }
        if (d.gone) { this.drones.splice(i, 1); continue; }
      }
      if (!owner.alive && f.armed) f.armed = false;
      // ---- the link: distance to the pilot's antenna, what is in between, jamming
      d.losT -= dt;
      if (d.losT <= 0) {
        d.losT = 0.25;
        const ax = owner.pos.x, ay = owner.pos.y + 1.6, az = owner.pos.z, dx = f.p[0] - ax, dy = f.p[1] - ay, dz = f.p[2] - az, L = Math.hypot(dx, dy, dz) || 1;
        d.blocked = L > 3 && P.castRay(ax, ay, az, dx / L, dy / L, dz / L, L - 1, MASK_LOS, null).hit;
      }
      f.updateLink(dt, Math.hypot(f.p[0] - owner.pos.x, f.p[1] - owner.pos.y, f.p[2] - owner.pos.z), d.blocked, time < d.jamUntil ? 1 : 0);
      d.link = f.link;
      // ---- physics, and what it runs into
      const ox = f.p[0], oy = f.p[1], oz = f.p[2];
      f.step(dt);
      const mx = f.p[0] - ox, my = f.p[1] - oy, mz = f.p[2] - oz, ml = Math.hypot(mx, my, mz);
      const sp = Math.hypot(f.v[0], f.v[1], f.v[2]);
      let hit = false, hx = 0, hy = 0, hz = 0, nx = 0, ny = 1, nz = 0, veh = null;
      if (ml > 1e-4) {
        const r = P.castRay(ox, oy, oz, mx / ml, my / ml, mz / ml, ml + 0.2, MASK_SHOT, null);
        if (r.hit) {
          hit = true; const t = Math.max(0, r.toi - 0.2);
          hx = ox + mx / ml * t; hy = oy + my / ml * t; hz = oz + mz / ml * t; nx = r.nx; ny = r.ny; nz = r.nz;
          if (r.target && r.target.kind === 'vehicle') veh = r.target.ref;
        }
      }
      const gy = T.height(f.p[0], f.p[2]) + 0.12;
      if (!hit && f.p[1] < gy) { hit = true; hx = f.p[0]; hy = gy; hz = f.p[2]; nx = 0; ny = 1; nz = 0; }
      if (hit) {
        const vn = f.v[0] * nx + f.v[1] * ny + f.v[2] * nz;
        // impact fuse (suicide / interceptor), or a crash too hard for the airframe
        if (d.on && def(d).warhead && sp > 4) { f.p[0] = hx; f.p[1] = hy; f.p[2] = hz; this._sync(d); this._droneAction(d, veh); this.drones.splice(i, 1); continue; }
        if (sp > 9 || !d.on || !f.armed) {
          if (sp > 9 && d.on) { d.on = false; d.crashed = true; f.armed = false; g.particles.explosion(hx, hy, hz, 0.25); if (d === this.piloting) this._lose(d, 'CRASHED'); }
          if (!d.on || !f.armed) { if (sp < 2 || !d.on) { this._remove(i, d); continue; } }
        }
        // a touch: slide along it, a little bounce
        f.p[0] = hx + nx * 0.03; f.p[1] = hy + ny * 0.03; f.p[2] = hz + nz * 0.03;
        if (vn < 0) { f.v[0] -= nx * vn * 1.3; f.v[1] -= ny * vn * 1.3; f.v[2] -= nz * vn * 1.3; }
        f.v[0] *= 0.7; f.v[2] *= 0.7; f.w[0] *= 0.5; f.w[2] *= 0.5;
      }
      // failsafe / empty battery: it falls; the pilot loses the picture
      if (d.on && (!f.armed || f.soc <= 0)) { d.on = false; if (d === this.piloting) this._lose(d, f.soc <= 0 ? 'BATTERY' : 'SIGNAL LOST'); }
      if (f.p[1] < T.height(f.p[0], f.p[2]) - 2 || time - d.t0 > 1800) { this._remove(i, d); continue; }
      this._sync(d);
      if (d.kind === 'interceptor' && d.on) {
        for (const e of this.drones) if (e !== d && e.on && e.team !== d.team && (e.x - d.x) ** 2 + (e.y - d.y) ** 2 + (e.z - d.z) ** 2 < 4) { e.on = false; e.f.armed = false; if (e === this.piloting) this._lose(e, 'HIT'); this.stats.droneKills++; this._droneAction(d); break; }
        if (d.gone) this.drones.splice(i, 1);
      }
    }
  }

  /** Mirrors the flight state onto the drone record (other systems read x / y / z, velocity and yaw). */
  _sync(d) {
    const f = d.f;
    d.x = f.p[0]; d.y = f.p[1]; d.z = f.p[2]; d.vx = f.v[0]; d.vy = f.v[1]; d.vz = f.v[2];
    d.yaw = f.heading; d.pitch = f.pitchAngle;
  }

  _remove(i, d) {
    this.drones.splice(i, 1);
    d.on = false;
    if (this.piloting === d) this._lose(d, d.crashed ? 'CRASHED' : 'SIGNAL LOST');
  }

  /**
   * A bot's drone on the autopilot: out at 25 m above the ground toward its target, then (suicide) a dive onto him;
   * a recon drone holds off at ~80 m and marks. False when it has nothing left to do.
   */
  _botFly(d) {
    const f = d.f, t = d.target, T = this.game.map.terrain;
    if (!t || !t.alive) {
      // back toward the pilot and down
      const o = d.owner, dx = o.pos.x - f.p[0], dz = o.pos.z - f.p[2], h = Math.hypot(dx, dz) || 1;
      if (h < 6) return false;
      f.autopilot(dx / h * 10, (T.height(f.p[0], f.p[2]) + 15 - f.p[1]) * 0.8, dz / h * 10, Math.atan2(dx, dz));
      return true;
    }
    const D = DRONE[d.kind], dx = t.pos.x - f.p[0], dz = t.pos.z - f.p[2], h = Math.hypot(dx, dz) || 1;
    const ground = T.height(f.p[0], f.p[2]);
    if (d.kind === 'recon') {
      const want = h - 80, sp = Math.max(-6, Math.min(D.speed, want * 0.4));
      f.autopilot(dx / h * sp, (ground + 45 - f.p[1]) * 0.8, dz / h * sp, Math.atan2(dx, dz));
      if (h < 120) { this._mark(d); if (this.game.time - d.t0 > 60) d.target = null; }
      return true;
    }
    // cruise high, then dive straight at him (the last 40 m)
    const ty = t.pos.y + 0.9;
    if (h > 40) f.autopilot(dx / h * D.speed, (Math.max(ground + 25, ty + 10) - f.p[1]) * 0.8, dz / h * D.speed, Math.atan2(dx, dz));
    else {
      const dy = ty - f.p[1], L = Math.hypot(dx, dy, dz) || 1;
      f.autopilot(dx / L * D.speed, dy / L * D.speed, dz / L * D.speed, Math.atan2(dx, dz));
      if (L < 2.2) this._droneAction(d);
    }
    return true;
  }

  /** The drone's payload: detonate (suicide / interceptor; into a vehicle, a shaped charge), release a grenade (bomber), mark (recon). */
  _droneAction(d, veh = null) {
    const g = this.game, D = def(d);
    if (!d.on) return;
    if (d.kind === 'bomber') {
      if (d.bombs > 0) {
        d.bombs--;
        this.thrown.push({ x: d.x, y: d.y - 0.12, z: d.z, vx: d.vx, vy: d.vy, vz: d.vz, t: 2.5, item: 'grenade', team: d.team, owner: d.owner });
        if (d === this.piloting) g.bus.emit('notice', d.bombs ? `RELEASED · ${d.bombs} LEFT` : 'RELEASED · EMPTY');
      }
      return;
    }
    if (d.kind === 'recon') { this._mark(d); return; }
    if (D.warhead) {
      g.combat.blast(d.x, d.y, d.z, D.warhead[0], D.warhead[1], d.owner, `FPV ${d.kind.toUpperCase()}`, true);
      if (d.kind === 'suicide') {
        const v = veh || g.vehicles.list.find((o) => o.alive && (o.pos.x - d.x) ** 2 + (o.pos.z - d.z) ** 2 < 16);
        if (v && v.alive) v.damage(450, d.owner);
      }
      // (taken out of the list by the flight loop)
      d.on = false; d.f.armed = false; d.gone = true;
      if (this.piloting === d) this._lose(d, 'IMPACT');
    }
  }

  /**
   * Recon: the enemies the drone can see are spotted for its side. The player's: those in its camera's view (the
   * zoom reaches further); a bot's: everyone within 90 m.
   */
  _mark(d) {
    let n = 0;
    const g = this.game, C = g.droneCtl, mine = d === this.piloting && C;
    for (const s of g.soldiers) {
      if (!s.alive || s.team === d.team) continue;
      const dx = s.pos.x - d.x, dy = s.pos.y + 1 - d.y, dz = s.pos.z - d.z;
      if (mine) { if (!C.inView(dx, dy, dz)) continue; }
      else if (dx * dx + dz * dz > 8100) continue;
      s.spotted = 12; n++;
    }
    if (mine) g.bus.emit('notice', n ? `${n} MARKED` : 'NOTHING MARKED');
  }

  /** The player loses the drone (or hands it back): the picture goes, control returns after a moment. */
  _lose(d, why = '') {
    if (this.piloting !== d) return;
    this.piloting = null;
    const g = this.game;
    if (g.droneCtl) g.droneCtl.end(d, why);
    g.bus.emit('notice', why === 'RELEASED' ? 'DRONE RELEASED' : `DRONE LOST${why ? ' · ' + why : ''}`);
  }

  /** Jammer (held, aimed): drops enemy drones in a 30° cone to 400 m. Net hits come from combat (net gun). */
  _antiDrone() {
    const g = this.game;
    if (!this.drones.some((d) => d.on)) return;
    for (const s of g.soldiers) {
      if (!s.alive || s.vehicle || !s.weapon || s.weapon.id !== 'jammer') continue;
      if (!s.isPlayer && !(s.ai && s.ai.fireMode)) continue;
      const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
      for (const d of this.drones) {
        if (!d.on || d.team === s.team) continue;
        const dx = d.x - s.pos.x, dz = d.z - s.pos.z, h = Math.hypot(dx, dz);
        if (h < 400 && (dx * sy + dz * cy) / (h || 1) > 0.966) { if (g.time >= d.jamUntil) this.stats.jammed++; d.jamUntil = g.time + 0.3; }
      }
    }
  }

  /** A net (net gun) passing (x,y,z): any enemy drone within 2.5 m is caught and falls. */
  net(x, y, z, team) {
    for (const d of this.drones) if (d.on && d.team !== team && (d.x - x) ** 2 + (d.y - y) ** 2 + (d.z - z) ** 2 < 6.25) {
      // wrapped up: props stop
      d.on = false; d.f.armed = false; d.f.v[0] *= 0.2; d.f.v[2] *= 0.2; this.stats.netted++;
      if (d === this.piloting) this._lose(d, 'NETTED');
    }
  }

  /** Drones within `r` of (x, z) (radar tracker / HUD). */
  dronesNear(x, z, r, team, out) {
    out.length = 0;
    for (const d of this.drones) if (d.on && d.team !== team && (d.x - x) ** 2 + (d.z - z) ** 2 < r * r) out.push(d);
    return out;
  }

  /**
   * Bots: frag throws at a target 12–35 m off, special forces / scouts launching drones, sappers laying mines while
   * holding ground (a slice of the soldiers per frame).
   */
  _bots(dt) {
    const g = this.game, S = g.soldiers, n = S.length;
    if (!n) return;
    const per = Math.max(1, Math.ceil(n * dt / 3));
    for (let c = 0; c < per; c++) {
      const s = S[this._bot = (this._bot + 1) % n];
      if (!s.alive || s.isPlayer || s.vehicle || s.downed || !s.kit || !s.ai) continue;
      const ag = s.ai, t = ag.target, k = s.kit.util, time = g.time;
      if (ag.stunUntil > time || (s.nextUtil || 0) > time) continue;
      if (t && t.alive && time - ag.lastSeenTime < 4) {
        const dx = t.pos.x - s.pos.x, dz = t.pos.z - s.pos.z, d = Math.hypot(dx, dz);
        const frag = k.grenade > 0 ? 'grenade' : k.blast > 0 ? 'blast' : k.flashbang > 0 && d < 20 ? 'flashbang' : k.incendiary > 0 ? 'incendiary' : '';
        if (frag && d > 10 && d < 32 && Math.random() < 0.35) {
          // a lobbed throw: 45° and enough speed to land on him
          const v = Math.min(18, Math.sqrt(d * 9.8)), h = v / Math.SQRT2;
          s.nextUtil = time + 12 + Math.random() * 10;
          this.use(s, frag, dx / d * (h / 18), (h - 2.5) / 18, dz / d * (h / 18), 1);
          this.stats.botThrows++;
          continue;
        }
        const drone = k.fpvSuicide > 0 ? 'fpvSuicide' : k.fpvRecon > 0 ? 'fpvRecon' : '';
        if (drone && d > 60 && d < 400 && Math.random() < 0.3) {
          s.nextUtil = time + 40;
          k[drone]--; if (k[drone] <= 0) delete k[drone];
          this.launch(s, ITEMS[drone].drone, t);
          this.stats.botDrones++;
          continue;
        }
        s.nextUtil = time + 3;
      } else if ((k.landmine > 0 || k.atMine > 0) && g.ai.st && (g.ai.st.action[s.id] === 13 || g.ai.st.action[s.id] === 0) && s.speed < 0.3 && Math.random() < 0.15) {
        s.nextUtil = time + 60;
        this.use(s, k.atMine > 0 && Math.random() < 0.5 ? 'atMine' : k.landmine > 0 ? 'landmine' : 'atMine', 0, 0, 0);
      } else s.nextUtil = time + 4;
    }
  }

  _draw() {
    if (!this.mineMesh) return;
    const g = this.game, p = g.player, detector = p.alive && p.weapon && p.weapon.id === 'metaldet';
    let n = 0;
    for (const m of this.mines) {
      if (!m.on) continue;
      // own side's mines are known; enemy mines show only to a metal detector within 4 m
      const seen = m.team === p.team || (detector && (m.x - p.pos.x) ** 2 + (m.z - p.pos.z) ** 2 < 16);
      if (!seen) continue;
      _m.makeTranslation(m.x, m.y, m.z);
      this.mineMesh.setMatrixAt(n++, _m);
    }
    this.mineMesh.count = n; this.mineMesh.instanceMatrix.needsUpdate = true;
    n = 0;
    for (const o of this.glows) { _m.makeRotationZ(1.57).setPosition(o.x, o.y, o.z); this.glowMesh.setMatrixAt(n++, _m); }
    this.glowMesh.count = n; this.glowMesh.instanceMatrix.needsUpdate = true;
    for (const k of DRONE_KINDS) { this.droneMesh[k].count = 0; this.propMesh[k].count = 0; }
    for (const d of this.drones) {
      if (d === this.piloting || d.gone) continue;
      const R = d.f.R, dm = this.droneMesh[d.kind], pm = this.propMesh[d.kind];
      _rm.set(R[0], R[1], R[2], d.x, R[3], R[4], R[5], d.y, R[6], R[7], R[8], d.z, 0, 0, 0, 1);
      dm.setMatrixAt(dm.count++, _rm);
      // (stopped props are not a blur)
      if (d.f.thrust > 1) pm.setMatrixAt(pm.count++, _rm);
    }
    for (const k of DRONE_KINDS) { this.droneMesh[k].instanceMatrix.needsUpdate = true; this.propMesh[k].instanceMatrix.needsUpdate = true; }
    n = 0;
    for (const o of this.thrown) { if (n >= 64) break; _m.makeTranslation(o.x, o.y, o.z); this.thrownMesh.setMatrixAt(n++, _m); }
    this.thrownMesh.count = n; this.thrownMesh.instanceMatrix.needsUpdate = true;
    void _zero;
  }
}
