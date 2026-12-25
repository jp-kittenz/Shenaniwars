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
import { Comp, RPosture, RW } from '../ai/intel.ts';
import { Archetype, ARCHETYPE_OF } from '../ai/types.ts';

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
/**
 * The FPV's warhead as a weapon: a rocket grenade's shaped charge (ballistics.ts AMMO.fpvSuicide). What it does to a vehicle is
 * worked out like any other hit: armour where it strikes, reactive armour, a cope cage, modules, crew.
 */
const FPV_ROUND = { id: 'fpvSuicide', name: 'FPV SUICIDE', damage: DRONE.suicide.warhead[1], radius: DRONE.suicide.warhead[0], vsVehicle: { soft: 3.4, light: 2.8, heavy: 1.7, heli: 4.2, jet: 3.4 } };
const DRONE_KINDS = ['suicide', 'bomber', 'recon', 'interceptor'];
const def = (d) => DRONE[d.kind];
const _m = new THREE.Matrix4();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _rm = new THREE.Matrix4();
const _q = new THREE.Quaternion(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();
/** Where a drone's path met a hull (see _sweepHulls). */
const SWEPT = { t: 1, v: null, nx: 0, ny: 1, nz: 0 };
/** A bot's drone goes off when it passes a man this near (m); half the airframe's width, added to hulls. */
const FUSE_MAN = 1.6, FRAME = 0.25;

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
    this.stats = { thrown: 0, mines: 0, mineHits: 0, drones: 0, droneKills: 0, jammed: 0, netted: 0, botThrows: 0, botDrones: 0, droneReports: 0 };
    /** Enemies the recon drone being worked on sees, by squad (scratch, see _see). */
    this._seen = []; this._seenN = 0;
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
    // (and where they stand east to west beside them: nearly every man is told from nearly every mine by that alone, some hundred
    // thousand pairs, without going to look the man up. A mine that goes off moves nobody before the next frame.)
    const F = this._foot || (this._foot = []);
    let nF = 0;
    if (this.mines.some((m) => m.on && m.kind === 'ap')) {
      if (!this._footX || this._footX.length < g.soldiers.length) this._footX = new Float64Array(g.soldiers.length);
      for (const s of g.soldiers) if (s.alive && !s.vehicle) { this._footX[nF] = s.pos.x; F[nF++] = s; }
    }
    const FX = this._footX;
    for (const m of this.mines) {
      if (!m.on || time < m.armAt) continue;
      let boom = false;
      if (m.kind === 'ap') {
        const x = m.x;
        for (let i = 0; i < nF; i++) {
          if (Math.abs(FX[i] - x) > 1) continue;
          const s = F[i];
          if (!s.alive || s.vehicle || s.team === m.team) continue;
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
      // The drone is wider than its middle, and the vehicle moves too: its path of this step against the hulls near it.
      if (d.on && f.armed && def(d).warhead && this._sweepHulls(d, ox, oy, oz, dt) && (!hit || SWEPT.t * ml <= Math.hypot(hx - ox, hy - oy, hz - oz) + FRAME)) {
        hit = true; veh = SWEPT.v; hx = ox + mx * SWEPT.t; hy = oy + my * SWEPT.t; hz = oz + mz * SWEPT.t; nx = SWEPT.nx; ny = SWEPT.ny; nz = SWEPT.nz;
      }
      // ... and against the man it is after: it goes off where it passes him closest.
      if (!hit && d.on && d !== this.piloting && d.kind === 'suicide' && d.target && d.target.alive && d.target.kind !== 'vehicle') {
        const t = d.target, ax = t.pos.x - ox, ay = t.pos.y + 0.9 - oy, az = t.pos.z - oz, k = ml > 1e-4 ? Math.max(0, Math.min(1, (ax * mx + ay * my + az * mz) / (ml * ml))) : 0;
        if ((ax - mx * k) ** 2 + (ay - my * k) ** 2 + (az - mz * k) ** 2 < FUSE_MAN * FUSE_MAN && k < 1) {
          f.p[0] = ox + mx * k; f.p[1] = oy + my * k; f.p[2] = oz + mz * k; this._sync(d); this._droneAction(d); this.drones.splice(i, 1); continue;
        }
      }
      const gy = T.height(f.p[0], f.p[2]) + 0.12;
      if (!hit && f.p[1] < gy) { hit = true; hx = f.p[0]; hy = gy; hz = f.p[2]; nx = 0; ny = 1; nz = 0; }
      if (hit) {
        const vn = f.v[0] * nx + f.v[1] * ny + f.v[2] * nz;
        // impact fuse (suicide / interceptor), or a crash too hard for the airframe
        if (d.on && def(d).warhead && sp > 4) { f.p[0] = hx; f.p[1] = hy; f.p[2] = hz; this._sync(d); this._droneAction(d, veh, nx, ny, nz); this.drones.splice(i, 1); continue; }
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

  /**
   * The path of drone d in this step, from (ox, oy, oz) to where it is, against the hulls near it: seen from each vehicle (whose
   * own motion counts), as boxes half an airframe wider. The first one struck goes into SWEPT (t: 0..1 along the path).
   */
  _sweepHulls(d, ox, oy, oz, dt) {
    const p = d.f.p;
    SWEPT.t = 2; SWEPT.v = null;
    for (const v of this.game.vehicles.list) {
      if (!v.alive || v.pooled || (v.occupied ? v.team : v.spawn.team) === d.team) continue;   // (its own side's: only a real collision)
      const h = v.def.half, R = h[2] + h[0] + 4;
      if (Math.abs(v.pos.x - p[0]) > R || Math.abs(v.pos.z - p[2]) > R || Math.abs(v.pos.y - p[1]) > R) continue;
      _q.copy(v.quat).invert();
      _a.set(ox - v.pos.x + v.vel.x * dt, oy - v.pos.y + v.vel.y * dt, oz - v.pos.z + v.vel.z * dt).applyQuaternion(_q);
      _b.set(p[0] - v.pos.x, p[1] - v.pos.y, p[2] - v.pos.z).applyQuaternion(_q).sub(_a);
      let t0 = 0, t1 = 1, ax = -1, sg = 0;
      for (let k = 0; k < 3 && t0 <= t1; k++) {
        const o = k === 0 ? _a.x : k === 1 ? _a.y : _a.z, u = k === 0 ? _b.x : k === 1 ? _b.y : _b.z, w = h[k] + FRAME;
        if (Math.abs(u) < 1e-7) { if (Math.abs(o) > w) t0 = 2; continue; }
        const e = (u > 0 ? -w - o : w - o) / u, x = (u > 0 ? w - o : -w - o) / u;
        if (e > t0) { t0 = e; ax = k; sg = u > 0 ? -1 : 1; }
        if (x < t1) t1 = x;
      }
      // (from outside only: one launched from beside or on top of a vehicle is not a hit on it)
      if (t0 > t1 || ax < 0 || t0 >= SWEPT.t) continue;
      SWEPT.t = t0; SWEPT.v = v;
      _n.set(ax === 0 ? sg : 0, ax === 1 ? sg : 0, ax === 2 ? sg : 0).applyQuaternion(v.quat);
      SWEPT.nx = _n.x; SWEPT.ny = _n.y; SWEPT.nz = _n.z;
    }
    return SWEPT.v !== null;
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
   * A bot's drone on the autopilot: out at 25 m above the ground toward its target, then (suicide) down a slope onto it
   * (DroneFlight.strike); a recon drone holds off at ~80 m and marks. False when it has nothing left to do.
   */
  _botFly(d) {
    const f = d.f, T = this.game.map.terrain;
    // Its target is dead: another one, if there is anything else worth it.
    if (d.kind === 'suicide' && (!d.target || !d.target.alive || d.target.downed) && this.game.time >= (d.nextLook || 0)) { d.nextLook = this.game.time + 2; d.target = this._droneTarget(d.owner, d.kind); }
    const t = d.target;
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
      if (h < 120) {
        if (this.game.time >= (d.markT || 0)) { d.markT = this.game.time + 1; this._mark(d); }
        if (this.game.time - d.t0 > 60) d.target = null;
      }
      return true;
    }
    // how it moves: a vehicle's own velocity, a man's from where he was
    let vx = 0, vz = 0;
    if (t.vel) { vx = t.vel.x; vz = t.vel.z; }
    else {
      const dt = this.game.time - (d.aimT || 0);
      if (dt > 0.2) {
        if (dt < 1) { d.aimVX = Math.max(-7, Math.min(7, (t.pos.x - d.aimX) / dt)); d.aimVZ = Math.max(-7, Math.min(7, (t.pos.z - d.aimZ) / dt)); } else { d.aimVX = 0; d.aimVZ = 0; }
        d.aimT = this.game.time; d.aimX = t.pos.x; d.aimZ = t.pos.z;
      }
      vx = d.aimVX || 0; vz = d.aimVZ || 0;
    }
    // (a vehicle: onto its upper deck; a man: his chest)
    const ty = t.pos.y + (t.kind === 'vehicle' ? t.def.half[1] * 0.85 : 0.9);
    f.strike(t.pos.x, ty, t.pos.z, vx, vz, D.speed, Math.max(ground + 25, ty + 10));
    return true;
  }

  /** The drone's payload: detonate (suicide / interceptor; into a vehicle, a shaped charge), release a grenade (bomber), mark (recon). */
  _droneAction(d, veh = null, nx = 0, ny = 1, nz = 0) {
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
      if (d.kind === 'suicide') {
        // The one way every warhead goes off (Combat.explode): the shaped charge into the hull it struck, blast and fragments
        // for everything around.
        const C = g.combat, L = Math.hypot(d.vx, d.vy, d.vz);
        C._lastDir = L > 0.5 ? { x: d.vx / L, y: d.vy / L, z: d.vz / L } : { x: 0, y: -1, z: 0 };
        C._hasN = !!veh; C._nx = nx; C._ny = ny; C._nz = nz; C._flown = 0;
        C.explode(d.x, d.y, d.z, FPV_ROUND, d.owner, veh);
      } else g.combat.blast(d.x, d.y, d.z, D.warhead[0], D.warhead[1], d.owner, `FPV ${d.kind.toUpperCase()}`, true);
      // (taken out of the list by the flight loop)
      d.on = false; d.f.armed = false; d.gone = true;
      if (this.piloting === d) this._lose(d, 'IMPACT');
    }
  }

  /**
   * Recon: the enemies the drone can see are spotted for its side. The player's: those in its camera's view (the
   * zoom reaches further); a bot's: everyone within 90 m it has a line of sight to. What it sees also goes to its side's
   * staff as recon reports (_report), like a scout's sightings.
   */
  _mark(d) {
    let n = 0;
    const g = this.game, C = g.droneCtl, mine = d === this.piloting && C;
    for (const s of g.soldiers) {
      if (!s.alive || s.team === d.team) continue;
      const dx = s.pos.x - d.x, dy = s.pos.y + 1 - d.y, dz = s.pos.z - d.z;
      if (mine) { if (!C.inView(dx, dy, dz)) continue; }
      else if (dx * dx + dz * dz > 8100 || !g.physics.losClear(d.x, d.y, d.z, s.pos.x, s.pos.y + 1.2, s.pos.z)) continue;
      s.spotted = 12; n++;
      if (!s.vehicle && !s.pow) this._see(s);
    }
    this._report(d, mine ? C : null);
    if (mine) g.bus.emit('notice', n ? `${n} MARKED` : 'NOTHING MARKED');
  }

  /** One man the drone sees, counted to his squad (or by himself). */
  _see(s) {
    const L = this._seen, id = s.squad ? s.squad.id : -2 - s.id;
    let r = null; for (let i = 0; i < this._seenN; i++) if (L[i].id === id) { r = L[i]; break; }
    if (!r) { r = L[this._seenN] || (L[this._seenN] = { id: 0, n: 0, x: 0, z: 0, at: 0, vx: 0, vz: 0, who: -1 }); this._seenN++; r.id = id; r.n = r.x = r.z = r.at = r.vx = r.vz = 0; r.who = s.id; }
    r.n++; r.x += s.pos.x; r.z += s.pos.z; if (s.launcher) { r.at = 1; r.who = s.id; }
    r.vx += Math.sin(s.yaw) * (s.speed || 0); r.vz += Math.cos(s.yaw) * (s.speed || 0);
  }

  /**
   * Files what the drone sees as recon reports (ReconIntelPool, ai/intel.ts), signed by its pilot: one for each squad in
   * view, one for each crewed vehicle. Seen from above by a camera, so placed to within 8 m, and named.
   */
  _report(d, cam) {
    const g = this.game, R = g.ai && g.ai.recon, n = this._seenN, L = this._seen;
    this._seenN = 0;
    if (!R) return;
    const file = (x, z, k, comp, vx, vz, threat, decay, id) => {
      const sp = Math.hypot(vx, vz), base = g.map.bases && g.map.bases[d.team], bf = base && g.capture.flags[base.flag];
      let post = RPosture.DEFENDING;
      if (sp > 0.8 && bf) { const tx = bf.x - x, tz = bf.z - z, c = (vx * tx + vz * tz) / (sp * (Math.hypot(tx, tz) || 1)); post = c > 0.3 ? RPosture.ADVANCING : c < -0.3 ? RPosture.RETREATING : post; }
      R.report(d.team, d.owner.id, g.time, x, z, 8, 0.85, decay, k, comp, post, Math.atan2(vx, vz), threat, 0.5, id, 0);
      this.stats.droneReports++;
    };
    for (let i = 0; i < n; i++) { const r = L[i]; file(r.x / r.n, r.z / r.n, r.n, Comp.INFANTRY | (r.at ? Comp.AT_THREAT : 0), r.vx / r.n, r.vz / r.n, r.at ? 0.55 : 0.3, 0.012, r.who); }
    for (const v of g.vehicles.list) {
      if (!v.alive || !v.occupied || v.team === d.team || v.isAircraft) continue;
      const dx = v.pos.x - d.x, dz = v.pos.z - d.z;
      if (cam ? !cam.inView(dx, v.pos.y - d.y, dz) : dx * dx + dz * dz > 8100 || !g.physics.losClear(d.x, d.y, d.z, v.pos.x, v.pos.y + v.def.half[1] + 0.3, v.pos.z)) continue;
      const A = ARCHETYPE_OF[v.def.type], aa = A === Archetype.SAM || A === Archetype.SPAAG, gun = A === Archetype.MLRS || A === Archetype.HOWITZER;
      file(v.pos.x, v.pos.z, 1, A === Archetype.SUPPLY || A === Archetype.MEDEVAC ? Comp.LOGISTICS : Comp.ARMOR | (aa ? Comp.AA_THREAT : 0) | (gun ? Comp.ARTILLERY : 0),
        v.vel.x, v.vel.z, v.def.armor === 'heavy' ? 0.9 : v.def.armor === 'light' ? 0.7 : 0.45, 0.03, g.soldiers.length + v.id);
    }
  }

  /**
   * What a bot sends his drone at: his own target, else one his squad has in contact (seen in the last 8 s), else one a
   * recon report names (up to 25 s old). For the FPV armour comes first; nothing another drone is already after, nothing
   * with his own side right beside it. A recon drone also goes to look at the squad's objective before anybody is seen.
   * @returns {any} a man, a vehicle, a point ({ pos, alive }) or null
   */
  _droneTarget(s, kind) {
    const g = this.game, S = g.soldiers, V = g.vehicles.list, time = g.time, ag = s.ai, q = s.squad, recon = kind === 'recon', far = recon ? 700 : 600;
    let best = null, bs = 0;
    const weigh = (t, k) => {
      if (!t) return;
      if (t.kind !== 'vehicle' && t.vehicle) t = t.vehicle;
      if (!t.alive || t.downed || t.pow || (t.kind === 'vehicle' ? !t.occupied || (t.isAircraft && t.altitude > 3) : false) || t.team === s.team) return;
      const d = Math.hypot(t.pos.x - s.pos.x, t.pos.z - s.pos.z);
      if (d < 60 || d > far) return;
      const w = (t.kind === 'vehicle' ? (t.def.armor === 'heavy' ? 3 : t.def.armor === 'light' ? 2.5 : 1.6) : t.launcher ? 1.2 : 1) * k * (1.3 - d / (far * 1.5));
      if (w <= bs) return;
      for (const o of this.drones) if (o.on && o.team === s.team && o.kind === kind && o.target && o.target.pos && (o.target === t || (recon && (o.target.pos.x - t.pos.x) ** 2 + (o.target.pos.z - t.pos.z) ** 2 < 150 * 150))) return;
      if (!recon) for (const m of S) if (m.alive && m.team === s.team && (m.pos.x - t.pos.x) ** 2 + (m.pos.z - t.pos.z) ** 2 < 64) return;
      best = t; bs = w;
    };
    const at = (i) => (i < 0 ? null : i < S.length ? S[i] : V[i - S.length]);
    if (ag.target && time - ag.lastSeenTime < 4) weigh(ag.target, 1.15);
    if (q && q.cTarget) for (let i = 0; i < q.cTarget.length; i++) if (q.cTarget[i] >= 0 && time - q.cT[i] < 8) weigh(at(q.cTarget[i]), 1);
    const R = g.ai.recon;
    if (R) for (let i = 0; i < R.cap; i++) { const b = R.base(s.team, i), D = R.d; if (D[b + RW.CONF] > 0.5 && D[b + RW.TARGET] >= 0 && time - D[b + RW.TIME] < 25) weigh(at(D[b + RW.TARGET]), 0.9); }
    if (!best && recon && q && q.objective && q.objective.owner !== s.team) {
      const f = q.objective, d = Math.hypot(f.x - s.pos.x, f.z - s.pos.z);
      if (d > 120 && d < far && !this.drones.some((o) => o.on && o.team === s.team && o.kind === kind && o.target && (o.target.pos.x - f.x) ** 2 + (o.target.pos.z - f.z) ** 2 < 150 * 150)) best = { pos: { x: f.x, y: g.map.terrain.height(f.x, f.z), z: f.z }, alive: true, point: true };
    }
    return best;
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
      }
      const fresh = t && t.alive && time - ag.lastSeenTime < 4;
      // A drone: at what he, his squad or the side's recon knows of, unless he is under fire or somebody is right on top of him.
      const drone = k.fpvSuicide > 0 ? 'fpvSuicide' : k.fpvRecon > 0 ? 'fpvRecon' : '';
      if (drone && !(fresh && Math.hypot(t.pos.x - s.pos.x, t.pos.z - s.pos.z) < 45) && !(g.ai.st && g.ai.st.suppression[s.id] > 0.5) && Math.random() < 0.3) {
        const at = this._droneTarget(s, ITEMS[drone].drone);
        if (at && !this._openSky(s, at)) { s.nextUtil = time + 4; continue; }
        if (at) {
          s.nextUtil = time + 40;
          k[drone]--; if (k[drone] <= 0) delete k[drone];
          this.launch(s, ITEMS[drone].drone, at);
          this.stats.botDrones++;
          continue;
        }
      }
      if (fresh) s.nextUtil = time + 3;
      else if ((k.landmine > 0 || k.atMine > 0) && g.ai.st && (g.ai.st.action[s.id] === 13 || g.ai.st.action[s.id] === 0) && s.speed < 0.3 && Math.random() < 0.15) {
        s.nextUtil = time + 60;
        this.use(s, k.atMine > 0 && Math.random() < 0.5 ? 'atMine' : k.landmine > 0 ? 'landmine' : 'atMine', 0, 0, 0);
      } else s.nextUtil = time + 4;
    }
  }

  /** Nothing over soldier s that a drone would climb into on its way to `at` (a roof, a tree, a wall before him). */
  _openSky(s, at) {
    const P = this.game.physics, x = s.pos.x + Math.sin(s.yaw) * 0.7, y = s.pos.y + 1.5, z = s.pos.z + Math.cos(s.yaw) * 0.7, dx = at.pos.x - x, dz = at.pos.z - z, h = Math.hypot(dx, dz) || 1;
    return !P.castRay(x, y, z, 0, 1, 0, 26, MASK_SHOT, null).hit && !P.castRay(x, y, z, dx / h * 0.6, 0.8, dz / h * 0.6, 30, MASK_SHOT, null).hit;
  }

  _draw() {
    if (!this.mineMesh) return;
    const g = this.game, p = g.player, detector = p.alive && p.weapon && p.weapon.id === 'metaldet';
    let n = 0;
    for (let i = 0, ms = this.mines; i < ms.length; i++) { const m = ms[i];
      if (!m.on) continue;
      // own side's mines are known; enemy mines show only to a metal detector within 4 m
      const seen = m.team === p.team || (detector && (m.x - p.pos.x) ** 2 + (m.z - p.pos.z) ** 2 < 16);
      if (!seen) continue;
      _m.makeTranslation(m.x, m.y, m.z);
      this.mineMesh.setMatrixAt(n++, _m);
    }
    this.mineMesh.count = n; this.mineMesh.instanceMatrix.needsUpdate = true;
    n = 0;
    for (let j = 0, os = this.glows; j < os.length; j++) { const o = os[j]; _m.makeRotationZ(1.57).setPosition(o.x, o.y, o.z); this.glowMesh.setMatrixAt(n++, _m); }
    this.glowMesh.count = n; this.glowMesh.instanceMatrix.needsUpdate = true;
    for (let kI = 0, ks = DRONE_KINDS; kI < ks.length; kI++) { const k = ks[kI]; this.droneMesh[k].count = 0; this.propMesh[k].count = 0; }
    for (let dI = 0, ds = this.drones; dI < ds.length; dI++) { const d = ds[dI];
      if (d === this.piloting || d.gone) continue;
      const R = d.f.R, dm = this.droneMesh[d.kind], pm = this.propMesh[d.kind];
      _rm.set(R[0], R[1], R[2], d.x, R[3], R[4], R[5], d.y, R[6], R[7], R[8], d.z, 0, 0, 0, 1);
      dm.setMatrixAt(dm.count++, _rm);
      // (stopped props are not a blur)
      if (d.f.thrust > 1) pm.setMatrixAt(pm.count++, _rm);
    }
    for (let kI2 = 0, kList = DRONE_KINDS; kI2 < kList.length; kI2++) { const k = kList[kI2]; this.droneMesh[k].instanceMatrix.needsUpdate = true; this.propMesh[k].instanceMatrix.needsUpdate = true; }
    n = 0;
    for (let oI = 0, oList = this.thrown; oI < oList.length; oI++) { const o = oList[oI]; if (n >= 64) break; _m.makeTranslation(o.x, o.y, o.z); this.thrownMesh.setMatrixAt(n++, _m); }
    this.thrownMesh.count = n; this.thrownMesh.instanceMatrix.needsUpdate = true;
    void _zero;
  }
}
