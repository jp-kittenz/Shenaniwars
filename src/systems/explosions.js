/**
 * Explosions in three stages, each shaped by where the round came from, where it went off and what it hit:
 *
 *  1. Impact — the first instant: a white-hot flash that lights the surroundings, sparks, and what the surface
 *     throws out (earth and clods, grit and chips off concrete, splinters and masonry off a wall, metal and burning
 *     fragments off a vehicle, a column of spray off water). Ejecta leave in a cone around the surface normal,
 *     skewed away from the direction the round arrived from.
 *  2. Explosion — a dark, billowing fireball: deep orange flame puffs swallowed within a fraction of a second by
 *     thick, near-black smoke that is lit from inside as it boils up; burning debris arcs out on ballistic paths,
 *     each trailing its own streak of dark smoke (the "spider" of streaks in the references).
 *  3. Plume — the smoke column that is left: it keeps welling up for many seconds, rises, spreads and drifts with
 *     the wind, and thins out slowly (no puff vanishes at once).
 *
 * Every blast is varied: fireball size, how dark the smoke is, how many streaks and how far they fly, the plume's
 * length. Ballistic missiles and the heaviest warheads get a towering fireball, a ground shock ring and a smoke
 * column that stands over the battlefield for most of a minute.
 *
 * The smoke and fire are RocketFX's volumetric puffs (camera-facing quads with turbulent noise, lit tops and
 * shaded undersides); sparks and small chunks are ParticleSystem points.
 */


import { settle } from '../core/shape.ts';
import { hypot2, hypot3 } from '../core/math.js';
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { SURF } from '../world/terrain.js';

/** Q4 — how it went off. */
export const How = { DIRECT_IMPACT_FUZE: 0, PROXIMITY_AIRBURST: 1, PENETRATION_BURST: 2, AMMO_COOKOFF: 3, FUEL_IGNITION: 4, ENGINEER_BREACH: 5 };
export const HOW_NAMES = ['DIRECT_IMPACT_FUZE', 'PROXIMITY_AIRBURST', 'PENETRATION_BURST', 'AMMO_COOKOFF', 'FUEL_IGNITION', 'ENGINEER_BREACH'];
/** Q6 — the surface it went off on (MIDAIR skips this question). */
export const Surface = { DRY_BEACH_SAND: 0, WET_SURF_WATER: 1, DEEP_SEA: 2, GRASS_SOIL: 3, MUD_TRENCH: 4, CONCRETE_ASPHALT: 5, BRICK_BUILDING: 6, TIMBER_FOREST: 7, RHA_VEHICLE_ARMOR: 8 };
export const SURFACE_NAMES = ['DRY_BEACH_SAND', 'WET_SURF_WATER', 'DEEP_SEA', 'GRASS_SOIL', 'MUD_TRENCH', 'CONCRETE_ASPHALT', 'BRICK_BUILDING', 'TIMBER_FOREST', 'RHA_VEHICLE_ARMOR'];
/** Q7 — what kind of charge. */
export const Charge = { HE_FRAG: 0, SHAPED_HEAT: 1, THERMOBARIC: 2, INCENDIARY_WP: 3, SMOKE_SCREEN: 4 };
export const CHARGE_NAMES = ['HE_FRAG', 'SHAPED_HEAT', 'THERMOBARIC', 'INCENDIARY_WP', 'SMOKE_SCREEN'];
/** Unexploded ordnance ring (fixed). */
const MAX_UXO = 64;
const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _s4 = new THREE.Vector3(), _p4 = new THREE.Vector3(), _e4 = new THREE.Euler();

const R = Math.random;
const MAX_STREAKS = 96, MAX_PLUMES = 48;

export class ExplosionSystem {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** Burning / smoking debris in flight. */
    this.streaks = [];
    /** Smoke columns still welling up. */
    this.plumes = [];
    this.stats = { blasts: 0, evaluated: 0, midair: 0, interior: 0, trench: 0, sympathetic: 0, minesCleared: 0, supplyCookoffs: 0, ostCookoffs: 0, uxo: 0, uxoDisarmed: 0, uxoTriggered: 0, wilson: 0 };
    /**
     * The seven causal answers of the last evaluated detonation (one shared record, no allocation):
     * Q1 where (point, slope normal, interior / trench channelling), Q2 origin (incoming vector), Q3 mass (TNT kg →
     * R_blast, crater), Q4 how, Q5 surface or midair, Q6 surface material, Q7 charge properties.
     */
    this.facts = {
      x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, slope: 0, interior: false, trench: false, channel: 1,
      dx: 0, dy: -1, dz: 0, plunging: false, shallow: false,
      tnt: 1, rBlast: 2.4, rCrater: 0.65, shake: 1,
      how: How.DIRECT_IMPACT_FUZE, midair: false, surface: Surface.GRASS_SOIL,
      charge: Charge.HE_FRAG, incendiary: 0.1, smoke: 0.5,
    };
    /** Live unexploded shells: position, the weapon, laid time, sapper working on it. */
    this.uxoX = new Float32Array(MAX_UXO); this.uxoZ = new Float32Array(MAX_UXO); this.uxoY = new Float32Array(MAX_UXO);
    this.uxoDef = new Array(MAX_UXO).fill(null); this.uxoT = new Float32Array(MAX_UXO); this.uxoWork = new Float32Array(MAX_UXO);
    this.uxoN = 0;
    this._uxoAcc = 0;
    this.uxoMesh = null;
    const scene = game.render && game.render.scene;
    if (scene) {
      // A half-buried shell body: dull olive cylinder with a darker nose.
      const geo = new THREE.CylinderGeometry(0.09, 0.09, 0.62, 8);
      geo.translate(0, 0.15, 0);
      this.uxoMesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0x4f5536 }), MAX_UXO);
      this.uxoMesh.count = 0; this.uxoMesh.frustumCulled = false;
      scene.add(this.uxoMesh);
    }
    settle(this, [], ['_uxoIds']);
  }

  /**
   * The 7-question causal evaluator. Fills and returns `this.facts`.
   * @param {number} x @param {number} y @param {number} z
   * @param {{x:number,y:number,z:number}|null} dir  incoming direction (unit) or null
   * @param {number} tnt  explosive mass (kg TNT equivalent)
   * @param {number} how  How.* @param {number} charge  Charge.* @param {any} [direct] struck vehicle
   */
  evaluate(x, y, z, dir, tnt, how, charge, direct = null) {
    const g = this.game, F = this.facts, T = g.map.terrain, wl = CONFIG.world.waterLevel;
    this.stats.evaluated++;
    // Q1 — where: slope normal, enclosed rooms, trenches.
    const gy = T.height(x, z), e = 1.5;
    const hx = T.height(x + e, z) - T.height(x - e, z), hz = T.height(x, z + e) - T.height(x, z - e);
    let nx = -hx / (2 * e), ny = 1, nz = -hz / (2 * e);
    const nl = hypot3(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
    F.x = x; F.y = y; F.z = z; F.nx = nx; F.ny = ny; F.nz = nz; F.slope = Math.acos(Math.min(1, ny));
    F.interior = this._inside(x, y, z);
    F.trench = !F.interior && this._inTrench(x, z);
    F.channel = F.interior ? 1.6 : F.trench ? 1.4 : 1;
    if (F.interior) this.stats.interior++; else if (F.trench) this.stats.trench++;
    // Q2 — where it came from.
    if (dir) { F.dx = dir.x; F.dy = dir.y; F.dz = dir.z; } else { F.dx = 0; F.dy = -1; F.dz = 0; }
    F.plunging = F.dy < -0.7; F.shallow = F.dy > -0.3;
    // Q3 — mass.
    F.tnt = Math.max(0.01, tnt);
    F.rBlast = 2.4 * Math.pow(F.tnt, 0.38);
    F.rCrater = 0.65 * Math.pow(F.tnt, 0.33);
    F.shake = F.rBlast;
    // Q4 — how.
    F.how = how;
    // Q5 — surface or midair (an airburst, or well clear of ground, water and buildings).
    F.midair = how === How.PROXIMITY_AIRBURST || (!direct && !F.interior && y - Math.max(gy, wl) > 3.5);
    if (F.midair) this.stats.midair++;
    // Q6 — surface material (skipped midair).
    if (F.midair) F.surface = -1;
    else if (direct) F.surface = Surface.RHA_VEHICLE_ARMOR;
    else if (gy < wl - 0.3 && y < wl + 1.5) F.surface = wl - gy < 3.5 ? Surface.WET_SURF_WATER : Surface.DEEP_SEA;
    else if (F.interior || y - gy > 1.2) F.surface = Surface.BRICK_BUILDING;
    else if (F.trench) F.surface = Surface.MUD_TRENCH;
    else {
      const sf = T.surfAt(x, z);
      if (sf === SURF.CONCRETE || sf === SURF.STREET || sf === SURF.GRAVEL || T.pavedAt(x, z) > 0) F.surface = Surface.CONCRETE_ASPHALT;
      else if (sf === SURF.FOREST) F.surface = Surface.TIMBER_FOREST;
      else if (sf === SURF.MUD || sf === SURF.DITCH) F.surface = Surface.MUD_TRENCH;
      else if (gy < wl + 2.5 && sf === SURF.NONE) F.surface = Surface.DRY_BEACH_SAND;
      else F.surface = Surface.GRASS_SOIL;
    }
    // Q7 — properties.
    F.charge = charge;
    F.incendiary = charge === Charge.INCENDIARY_WP ? 1 : charge === Charge.THERMOBARIC ? 0.8 : how === How.FUEL_IGNITION ? 0.9 : how === How.AMMO_COOKOFF ? 0.7 : charge === Charge.SHAPED_HEAT ? 0.25 : 0.12;
    F.smoke = charge === Charge.SMOKE_SCREEN ? 1 : charge === Charge.INCENDIARY_WP ? 0.9 : Math.min(1, 0.3 + 0.05 * F.tnt);
    return F;
  }

  /** Inside a standing building, below its roof? */
  _inside(x, y, z) {
    const g = this.game;
    if (!g.structures || !g.map.buildings) return false;
    const near = g.structures.near(x, z);
    for (let i = 0; i < near.length; i++) {
      const b = g.map.buildings[near[i]];
      if (!b || b.state === 2 || b.roof === 'open') continue;
      const dx = x - b.x, dz = z - b.z, c = Math.cos(b.rot), s = Math.sin(b.rot);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) < b.w / 2 - 0.2 && Math.abs(lz) < b.d / 2 - 0.2 && y > b.y - 0.5 && y < b.y + b.floors * b.fh) return true;
    }
    return false;
  }

  _inTrench(x, z) {
    const F = this.game.fieldOps;
    if (!F || !F.sites) return false;
    for (const t of F.sites) if (t.kind === 0 && !t.dead && t.stage > 0 && (t.x - x) ** 2 + (t.z - z) ** 2 < 36) return true;
    if (this.game.trenches && this.game.trenches.n && this.game.trenches.at(x, z)) return true;
    return false;
  }

  /**
   * Sympathetic detonation: overpressure inside R reaches Sapper mines (clearing mine lanes), stocked checkpoint /
   * field supply zones and loaded OST trucks. @param {any} [source] vehicle that went up (not re-triggered)
   */
  sympathetic(x, z, R, source = null) {
    const g = this.game, FO = g.fieldOps, t = g.time;
    // Mines.
    if (FO && FO.mineN) {
      for (let i = 0; i < FO.mineN; i++) {
        if (FO.mteam[i] < 0) continue;
        const d2 = (FO.mx[i] - x) ** 2 + (FO.mz[i] - z) ** 2, r = R * (FO.mtype[i] ? 0.8 : 1);
        if (d2 > r * r) continue;
        const at = FO.mtype[i] === 1;
        if (g.nav.stampMine) g.nav.stampMine(FO.mteam[i], FO.mx[i], FO.mz[i], at ? 4 : 2, -1);
        FO.mteam[i] = -1;
        this.stats.minesCleared++; this.stats.sympathetic++;
        const y = g.map.terrain.height(FO.mx[i], FO.mz[i]);
        g.combat.blast(FO.mx[i], y + 0.2, FO.mz[i], at ? 4 : 2.5, 60, null, at ? 'AT MINE' : 'AP MINE', true);
      }
      if (FO._mineVisual) FO._mineVisual();
    }
    // Supply zones (not the HQ aprons): a stocked dump goes up once in a while.
    const L = g.logistics;
    if (L && L.locations && R > 6) {
      for (const loc of L.locations) {
        if (loc.hq >= 0 || !loc.current || !loc.bay1) continue;
        if ((loc.bay1.x - x) ** 2 + (loc.bay1.z - z) ** 2 > (R * 0.7) ** 2 || t - (loc._boomAt || -1e9) < 45) continue;
        loc._boomAt = t;
        const frac = loc.current / Math.max(1, loc.max), lost = Math.ceil(loc.current * 0.6);
        loc.current -= lost;
        this.stats.supplyCookoffs++; this.stats.sympathetic++;
        const y = g.map.terrain.height(loc.bay1.x, loc.bay1.z);
        g.combat.blast(loc.bay1.x, y + 0.5, loc.bay1.z, 6 + 10 * frac, 120 + 200 * frac, null, 'SUPPLY DUMP', true);
        if (g.fires) g.fires.ignite(loc.bay1.x, y, loc.bay1.z, 2 + frac, 40 + 40 * frac, 0.9);
        if (L.note) L.note(`supply zone ${loc.name} goes up in a sympathetic detonation (${lost} lost)`);
      }
    }
    // Loaded OST vaults.
    if (g.vdmg) {
      const list = g.vehicles.list;
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (v === source || !v.alive || v.def.type !== 'ost' || (v.pos.x - x) ** 2 + (v.pos.z - z) ** 2 > R * R) continue;
        const S = g.vdmg.state(v);
        if (S.cookAt > 0) continue;
        for (let k = 0; k < S.table.n; k++) if (S.table.type[k] === 5) g.vdmg.damageModule(v, S, k, 160, null);
        this.stats.ostCookoffs++; this.stats.sympathetic++;
      }
    }
  }

  /** ~3–5 % of grazing or wet / muddy shell impacts are duds: they lie live until a sapper deals with them. */
  maybeDud(x, y, z, def, F) {
    if (!def || !def.artillery || def.vls) return false;
    const wet = F.surface === Surface.MUD_TRENCH || F.surface === Surface.WET_SURF_WATER;
    const grazing = F.shallow && !F.plunging;
    if (!wet && !grazing) return false;
    if (R() > (wet ? 0.05 : 0.03)) return false;
    let i = this.uxoN < MAX_UXO ? this.uxoN++ : -1;
    if (i < 0) { let o = 0; for (let k = 1; k < MAX_UXO; k++) if (this.uxoT[k] < this.uxoT[o]) o = k; i = o; }
    this.uxoX[i] = x; this.uxoY[i] = this.game.map.terrain.height(x, z); this.uxoZ[i] = z; this.uxoDef[i] = def; this.uxoT[i] = this.game.time; this.uxoWork[i] = 0;
    this.stats.uxo++;
    this._uxoVisual();
    return true;
  }

  _uxoVisual() {
    const m = this.uxoMesh;
    if (!m) return;
    let n = 0;
    for (let i = 0; i < this.uxoN; i++) {
      if (!this.uxoDef[i]) continue;
      _e4.set(1.1 + (i % 3) * 0.2, i * 1.7, 0.2);
      _m4.compose(_p4.set(this.uxoX[i], this.uxoY[i], this.uxoZ[i]), _q4.setFromEuler(_e4), _s4.set(1, 1, 1));
      m.setMatrixAt(n++, _m4);
    }
    m.count = n; m.instanceMatrix.needsUpdate = true;
  }

  /**
   * UXO at 2 Hz: a sapper (role 3) within 2.5 m for 8 s disarms it; anyone else stepping on it, or a vehicle rolling
   * over it, may set it off.
   */
  _uxoTick(dt) {
    this._uxoAcc += dt;
    if (this._uxoAcc < 0.5 || this.uxoN === 0) return;
    const step = this._uxoAcc; this._uxoAcc = 0;
    const g = this.game, ai = g.ai;
    if (!ai || !ai.grid) return;
    const ids = this._uxoIds || (this._uxoIds = new Int32Array(32)), S = g.soldiers.length;
    let changed = false;
    for (let i = 0; i < this.uxoN; i++) {
      const def = this.uxoDef[i];
      if (!def) continue;
      const n = ai.grid.queryRadius(this.uxoX[i], this.uxoZ[i], 3, ids);
      let sapper = false, trigger = false;
      for (let k = 0; k < n; k++) {
        const id = ids[k];
        if (id < S) {
          const s = g.soldiers[id];
          if (!s.alive || s.vehicle) continue;
          const d2 = (s.pos.x - this.uxoX[i]) ** 2 + (s.pos.z - this.uxoZ[i]) ** 2;
          if (s.role === 3 && d2 < 2.5 * 2.5) sapper = true;
          else if (d2 < 0.8 * 0.8 && R() < 0.15 * step) trigger = true;
        } else {
          const v = g.vehicles.list[id - S];
          if (v && v.alive && !v.isAircraft && Math.abs(v.speed) > 1 && R() < 0.5 * step) trigger = true;
        }
      }
      if (trigger) {
        this.uxoDef[i] = null; changed = true; this.stats.uxoTriggered++;
        g.combat.explode(this.uxoX[i], this.uxoY[i] + 0.2, this.uxoZ[i], def, null, null);
      } else if (sapper) {
        this.uxoWork[i] += step;
        if (this.uxoWork[i] >= 8) { this.uxoDef[i] = null; changed = true; this.stats.uxoDisarmed++; }
      }
    }
    if (changed) {
      let w = 0;
      for (let i = 0; i < this.uxoN; i++) if (this.uxoDef[i]) { this.uxoX[w] = this.uxoX[i]; this.uxoY[w] = this.uxoY[i]; this.uxoZ[w] = this.uxoZ[i]; this.uxoDef[w] = this.uxoDef[i]; this.uxoT[w] = this.uxoT[i]; this.uxoWork[w] = this.uxoWork[i]; w++; }
      for (let i = w; i < this.uxoN; i++) this.uxoDef[i] = null;
      this.uxoN = w;
      this._uxoVisual();
    }
  }

  /** Nearest live UXO within r of (x, z) for the sappers' clearing duty (index or -1). */
  nearestUxo(x, z, r) {
    let best = -1, bd = r * r;
    for (let i = 0; i < this.uxoN; i++) { if (!this.uxoDef[i]) continue; const d = (this.uxoX[i] - x) ** 2 + (this.uxoZ[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    return best;
  }

  /**
   * Midair burst (Q5 MIDAIR): a spherical fireball that is gone in a fraction of a second, a hot core flash, a ball of
   * black smoke that hangs and drifts off with the wind, and fragments flying out in every direction — no ground
   * ejecta, no dust, no crater, no column.
   */
  airburst(x, y, z, radius, dir) {
    const g = this.game, fx = g.rocketFX, P = g.particles, det = fx.detail;
    this.stats.airbursts = (this.stats.airbursts || 0) + 1;
    const s = Math.max(0.5, radius / 7);
    fx.flashAt(x, y, z, s * 1.4);
    const sph = (out) => { let ax, ay, az, l; do { ax = R() * 2 - 1; ay = R() * 2 - 1; az = R() * 2 - 1; l = ax * ax + ay * ay + az * az; } while (l > 1 || l < 0.05); l = Math.sqrt(l); out[0] = ax / l; out[1] = ay / l; out[2] = az / l; return out; };
    const c = [0, 0, 0];
    // Fireball.
    const nF = Math.round(10 * Math.min(1.6, det + 0.4)) + 5;
    for (let i = 0; i < nF; i++) {
      sph(c);
      const v = (2 + R() * 5) * s;
      fx._emit(x + c[0] * s * 0.5, y + c[1] * s * 0.5, z + c[2] * s * 0.5, c[0] * v + (dir ? dir.x * 6 : 0), c[1] * v + (dir ? dir.y * 6 : 0), c[2] * v + (dir ? dir.z * 6 : 0),
        0.25 + R() * 0.35, radius * 0.35, radius * (0.8 + R() * 0.4), 5, 1, 2.8, 1.0 + R() * 0.3, 0.2, 1, 3.5, 0);
    }
    fx._emit(x, y, z, 0, 0, 0, 0.12, radius * 0.5, radius * 1.1, 6, 1, 3.6, 3.0, 1.8, 1, 2, 0);
    // Black smoke ball that hangs and drifts.
    const nS = Math.round(16 * det) + 8;
    for (let i = 0; i < nS; i++) {
      sph(c);
      const r0 = (0.3 + R() * 0.9) * s * 2, v = (1.5 + R() * 3) * s, d = 0.06 + R() * 0.09;
      fx._emit(x + c[0] * r0, y + c[1] * r0 * 0.7, z + c[2] * r0, c[0] * v, c[1] * v * 0.6 + 0.4, c[2] * v, 8 + R() * 9, radius * (0.3 + R() * 0.3), radius * (1.2 + R() * 0.9), 1.2, 0.6 + R() * 0.2,
        d * 1.08, d, d * 0.92, 0, 1.4, 0.3, 0.6);
    }
    // Fragments radiating out (short hot streaks, no smoke trail).
    P.sparks(x, y, z, Math.round(12 + 10 * s));
    for (let i = 0; i < Math.round(10 * s) + 4; i++) {
      sph(c);
      const v = 25 + R() * 35;
      P.emit(x, y, z, c[0] * v, c[1] * v, c[2] * v, 0.25 + R() * 0.3, 0.06 + R() * 0.05, 0.1, 5, 2.6, 0.7, 1, 1, 4, 0.05);
    }
    if (radius >= 12) this.wilsonRing(x, y, z, radius);
  }

  /** Midair burst of a heavy warhead: a faint Wilson condensation ring. */
  wilsonRing(x, y, z, radius) {
    const fx = this.game.rocketFX;
    if (!fx) return;
    this.stats.wilson++;
    const n = Math.round(24 * Math.min(1.5, fx.detail + 0.3));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, v = 10 + radius * 1.4;
      fx._emit(x, y, z, Math.cos(a) * v, (R() - 0.5) * 1.5, Math.sin(a) * v, 0.6 + R() * 0.4, radius * 0.2, radius * 0.7, 0.6, 0.16, 0.92, 0.94, 0.96, 0, 2.6, 0, 0);
    }
  }

  /**
   * @param {number} x @param {number} y @param {number} z
   * @param {number} radius blast radius (m)
   * @param {string} kind 'huge' | 'water' | 'vehicle' | 'building' | 'hard' | 'vegetation' | 'dirt'
   * @param {{x:number, y:number, z:number}|null} [dir] direction the round was travelling (unit), if known
   */
  blast(x, y, z, radius, kind, dir = null) {
    const g = this.game, fx = g.rocketFX, P = g.particles, trees = g.chunks && g.chunks.treeMotion;
    if (trees && kind !== 'water') trees.blast(x, y, z, radius);
    if (!fx) { P.explosionCtx(x, y, z, radius, kind); return; }
    this.stats.blasts++;
    if (kind === 'air') { this.airburst(x, y, z, radius, dir); return; }
    const huge = kind === 'huge';
    const s = Math.max(0.45, radius / 7) * (huge ? 2.2 : 1);
    const det = fx.detail;
    // Bigger calibres leave smoke that hangs for much longer (artillery, rockets, missiles).
    const linger = Math.min(4, Math.max(1, radius / 6)) * (huge ? 1.5 : 1);
    // Variation per blast.
    const vFire = 0.75 + R() * 0.55, vDark = 0.8 + R() * 0.45, vSmoke = 0.75 + R() * 0.6;
    // Surface normal and the ejecta axis: up off the ground; off a wall / vehicle, back toward where it came from.
    let nx = 0, ny = 1, nz = 0;
    if ((kind === 'building' || kind === 'vehicle') && dir) {
      const h = hypot2(dir.x, dir.z) || 1;
      nx = -dir.x / h * 0.8; nz = -dir.z / h * 0.8; ny = 0.6;
    }
    let ex = nx, ey = ny, ez = nz;
    if (dir) {
      // reflect the incoming direction about the normal and blend it in (a shallow hit throws its spray forward)
      const dn = dir.x * nx + dir.y * ny + dir.z * nz;
      const rx = dir.x - 2 * dn * nx, ry = dir.y - 2 * dn * ny, rz = dir.z - 2 * dn * nz;
      ex = nx * 0.75 + rx * 0.45; ey = ny * 0.75 + Math.max(0.2, ry) * 0.45; ez = nz * 0.75 + rz * 0.45;
      const l = hypot3(ex, ey, ez) || 1; ex /= l; ey /= l; ez /= l;
    }
    const cone = (spread, out) => {
      // a random direction within `spread` of the ejecta axis
      let ax = ex + (R() - 0.5) * 2 * spread, ay = ey + (R() - 0.3) * spread, az = ez + (R() - 0.5) * 2 * spread;
      const l = hypot3(ax, ay, az) || 1; out[0] = ax / l; out[1] = ay / l; out[2] = az / l; return out;
    };
    const c3 = [0, 0, 0];

    // ---- 1. Impact -----------------------------------------------------------------------------------------
    fx.flashAt(x, y + 1, z, s * (huge ? 3 : 1.2));
    if (kind === 'water') {
      // A column of white spray and a ring of mist; no fireball on the water. Shallow surf throws a 2.2× column.
      const surf = this.facts.surface === Surface.WET_SURF_WATER ? 2.2 : 1, sk = Math.sqrt(surf);
      const n = Math.round(22 * det * s * sk) + 6;
      for (let i = 0; i < n; i++) {
        const a = R() * Math.PI * 2, h = R(), w = (0.8 + R() * 1.6) * s;
        fx._emit(x + Math.cos(a) * R() * s, y + 0.3, z + Math.sin(a) * R() * s, Math.cos(a) * w, (7 + h * 15) * s * sk, Math.sin(a) * w,
          1.8 + R() * 1.4, 0.8 * s, (2.5 + R() * 2) * s, 1.3, 0.75, 0.82, 0.86, 0.9, 0, 1.1, -7, 0);
      }
      for (let i = 0; i < Math.round(14 * det) + 4; i++) {
        const a = (i / 14) * Math.PI * 2 + R() * 0.3;
        fx._emit(x, y + 0.5, z, Math.cos(a) * 8 * s, 0.6, Math.sin(a) * 8 * s, 4 + R() * 3, 1.5 * s, 6 * s, 0.8, 0.35, 0.86, 0.9, 0.94, 0, 1.6, 0.2, 0);
      }
      P.sparks(x, y + 0.5, z, 4);
      return;
    }
    P.sparks(x, y + 0.4, z, Math.round(10 + 10 * s));
    // what the surface throws out (in the ejecta cone)
    const tint = kind === 'hard' ? [0.33, 0.32, 0.3] : kind === 'vegetation' ? [0.2, 0.21, 0.12] : kind === 'building' ? [0.42, 0.4, 0.37]
      : kind === 'vehicle' ? [0.07, 0.065, 0.06] : [0.24, 0.18, 0.12];
    const nE = Math.round((kind === 'hard' ? 10 : 18) * det * Math.min(2.5, s)) + 4;
    for (let i = 0; i < nE; i++) {
      cone(0.55, c3);
      const v = (6 + R() * 12) * Math.sqrt(s), c = 0.8 + R() * 0.35;
      fx._emit(x, y + 0.3, z, c3[0] * v, c3[1] * v, c3[2] * v, 2.5 + R() * 2.5, 0.5 * s, (2.2 + R() * 2) * s, 1.4, 0.7,
        tint[0] * c, tint[1] * c, tint[2] * c, 0, 2.2, -2.5, 0);
    }
    // chunks: clods, chips, splinters, fragments (hard points that fall)
    const nC = Math.round(14 + 12 * s);
    for (let i = 0; i < nC; i++) {
      cone(0.7, c3);
      const v = (5 + R() * 14) * Math.sqrt(s), c = 0.7 + R() * 0.4;
      P.emit(x, y + 0.3, z, c3[0] * v, c3[1] * v + 2, c3[2] * v, 1.4 + R() * 1.2, 0.12 + R() * 0.22, 0.1, tint[0] * c * 0.8, tint[1] * c * 0.8, tint[2] * c * 0.8, 1, 0, 13, 0.25);
    }

    // ---- 2. Explosion: fireball swallowed by dark, fire-lit smoke ---------------------------------------
    const nF = Math.round((huge ? 28 : 14) * Math.min(1.6, det + 0.4) * vFire) + 4;
    for (let i = 0; i < nF; i++) {
      cone(0.9, c3);
      const v = (1.5 + R() * 5) * s, up = huge ? i * 0.9 : 0;
      fx._emit(x + c3[0] * R() * s, y + 0.5 + up + R() * s, z + c3[2] * R() * s, c3[0] * v, c3[1] * v + 2 + (huge ? 6 : 0), c3[2] * v,
        (0.45 + R() * 0.6) * (huge ? 2 : 1), (0.7 + R() * 0.6) * radius * 0.75 * vFire, (1.3 + R() * 0.7) * radius * 0.8 * vFire * (huge ? 1.6 : 1), 5, 1,
        2.6 + R() * 0.9, 0.85 + R() * 0.4, 0.18, 1, 3, 0);
    }
    // a white-hot core in the first instant
    for (let i = 0; i < 3; i++) {
      fx._emit(x + (R() - 0.5) * s, y + 0.8 + R() * s, z + (R() - 0.5) * s, 0, 2, 0, 0.12 + R() * 0.08, radius * 0.6, radius * 1.1 * vFire, 5, 1, 3.6, 2.8, 1.6, 1, 2, 0);
    }
    const nS = Math.round((huge ? 40 : 14) * det * vSmoke) + 5;
    for (let i = 0; i < nS; i++) {
      cone(1.0, c3);
      const v = (1 + R() * 4) * s, d = (0.05 + R() * 0.07) * vDark;
      fx._emit(x + (R() - 0.5) * s, y + 0.8 + R() * 1.5 * s + (huge ? R() * 20 : 0), z + (R() - 0.5) * s, c3[0] * v, c3[1] * v + 1.5, c3[2] * v,
        (7 + R() * 7) * linger + (huge ? 10 : 0), (0.7 + R() * 0.6) * radius * 0.45, (2.2 + R() * 1.5) * radius * 0.6 * vSmoke * (huge ? 1.5 : 1), 1.0, 0.82 + R() * 0.15,
        d * 1.15, d, d * 0.85, 0, 1.3, 1.2 + R() * 0.8, 1);
    }
    if (kind === 'building') {
      // masonry dust rolling out low
      for (let i = 0; i < Math.round(12 * det) + 4; i++) {
        const a = R() * Math.PI * 2, v = (2 + R() * 4) * s, c = 0.38 + R() * 0.1;
        fx._emit(x, y - 1 + R(), z, Math.cos(a) * v, 0.3 + R(), Math.sin(a) * v, 8 + R() * 6, 1.5 * s, (5 + R() * 3) * s, 0.9, 0.5, c, c * 0.95, c * 0.88, 0, 1.4, 0.15, 0);
      }
    }
    if (huge) {
      // ground shock ring of dust racing outward, then a rising cap
      for (let i = 0; i < Math.round(36 * det) + 10; i++) {
        const a = (i / 36) * Math.PI * 2 + R() * 0.2, v = 22 + R() * 14, c = 0.3 + R() * 0.08;
        fx._emit(x, y + 1, z, Math.cos(a) * v, 0.5 + R(), Math.sin(a) * v, 6 + R() * 4, 3, 10 + R() * 5, 1, 0.45, c, c * 0.92, c * 0.82, 0, 1.5, 0.1, 0);
      }
      for (let i = 0; i < Math.round(18 * det) + 6; i++) {
        const a = R() * Math.PI * 2, r = R() * 12, d = 0.07 + R() * 0.05;
        fx._emit(x + Math.cos(a) * r, y + 26 + R() * 12, z + Math.sin(a) * r, Math.cos(a) * 3, 4 + R() * 3, Math.sin(a) * 3, 25 + R() * 15, 8, 26 + R() * 10, 0.5, 0.7,
          d, d * 0.9, d * 0.82, 0, 0.6, 0.9, 1);
      }
    }
    // burning debris arcing out, each with a streak of smoke behind it
    const nK = Math.round((huge ? 14 : kind === 'vehicle' ? 8 : kind === 'hard' ? 4 : 6) * (0.5 + R() * 0.9) * Math.min(1.8, s));
    for (let i = 0; i < nK && this.streaks.length < MAX_STREAKS; i++) {
      cone(0.85, c3);
      const v = (12 + R() * 18) * Math.sqrt(s) * (huge ? 1.6 : 1);
      this.streaks.push({ x, y: y + 0.6, z, vx: c3[0] * v, vy: Math.abs(c3[1]) * v + 3, vz: c3[2] * v, t: 0, life: 0.8 + R() * 1.4, acc: 0,
        hot: kind === 'vehicle' || R() < 0.6, size: (0.45 + R() * 0.45) * Math.min(2, s), dark: (0.06 + R() * 0.07) * vDark });
    }

    // ---- 3. Plume -----------------------------------------------------------------------------------------
    if (this.plumes.length >= MAX_PLUMES) this.plumes.shift();
    const dur = (huge ? 60 : kind === 'vehicle' ? 22 : (10 + 8 * s) * linger) * (0.75 + R() * 0.5);
    // Q1: the plume leans down the slope it sits on.
    const F = this.facts, tilt = F && !F.midair ? 3 : 0;
    this.plumes.push({ x, y: y + 0.5, z, t: 0, dur, rate: (huge ? 3 : 1.4) * vSmoke, acc: 0, s, linger, tx: F ? F.nx * tilt : 0, tz: F ? F.nz * tilt : 0,
      dark: (kind === 'vehicle' ? 0.05 : kind === 'building' ? 0.15 : 0.11) * vDark, dust: kind === 'dirt' || kind === 'vegetation' || kind === 'hard',
      // Heavy warheads, vehicles and big blasts leave a tall column (rocket-fx column puffs): 60–250 m.
      tall: huge || kind === 'vehicle' || radius >= 12 ? (huge ? 250 : kind === 'vehicle' ? 140 : 70 + radius * 2) : 0 });
  }

  /** Smoke streaks and plumes. @param {number} dt */
  update(dt) {
    this._uxoTick(dt);
    const fx = this.game.rocketFX, P = this.game.particles;
    if (!fx) return;
    const det = fx.detail;
    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const k = this.streaks[i];
      k.t += dt;
      const ox = k.x, oy = k.y, oz = k.z;
      k.vy -= 9.8 * dt; k.vx *= 1 - 0.25 * dt; k.vz *= 1 - 0.25 * dt;
      k.x += k.vx * dt; k.y += k.vy * dt; k.z += k.vz * dt;
      const gy = this.game.map.terrain.height(k.x, k.z);
      if (k.t > k.life || k.y < gy) { this.streaks.splice(i, 1); continue; }
      // smoke along the path, thinning as the fragment slows and cools
      const len = hypot3(k.x - ox, k.y - oy, k.z - oz);
      k.acc += len;
      const sp = 0.5 / det, fade = 1 - k.t / k.life;
      while (k.acc > sp) {
        k.acc -= sp;
        const f = k.acc / Math.max(len, 1e-3), x = k.x - (k.x - ox) * f, y = k.y - (k.y - oy) * f, z = k.z - (k.z - oz) * f;
        fx._emit(x, y, z, (R() - 0.5) * 0.6, 0.3 + R() * 0.4, (R() - 0.5) * 0.6, 3 + R() * 3, k.size * 0.9, k.size * (3.4 + R() * 2.2), 1.2, 0.62 * fade + 0.2,
          k.dark * 1.1, k.dark, k.dark * 0.88, 0, 1.4, 0.25, k.hot ? 1 : 0.3);
      }
      if (k.hot) P.emit(k.x, k.y, k.z, 0, 0, 0, 0.08, 0.35 * k.size + 0.15, 0.1, 5, 2.4, 0.6, 1, 1, 0, 0);
    }
    for (let i = this.plumes.length - 1; i >= 0; i--) {
      const p = this.plumes[i];
      p.t += dt;
      if (p.t > p.dur) { this.plumes.splice(i, 1); continue; }
      // wells up strongly at first, then ever more weakly (the column thins and drifts off)
      const k = 1 - p.t / p.dur;
      p.acc += dt * p.rate * (0.3 + 0.7 * k) * det * 4;
      while (p.acc > 1) {
        p.acc -= 1;
        const s = p.s, d = p.dark * (0.85 + R() * 0.3), dusty = p.dust && R() < 0.35;
        const c = dusty ? 0.26 + R() * 0.06 : d;
        if (p.tall && !dusty && R() < 0.6) {
          const vy = 4 + R() * 2;
          fx._emit(p.x + (R() - 0.5) * 2 * s, p.y + R() * s, p.z + (R() - 0.5) * 2 * s, (p.tx || 0) * 0.5, vy, (p.tz || 0) * 0.5, p.tall / vy,
            (1.5 + R()) * s, (3 + R() * 2) * s + p.tall * 0.12, 0.3, (0.45 + 0.35 * k), c * 1.1, c, c * 0.9, 0, 0, 0, k > 0.7 ? 0.6 : 0, 1);
          continue;
        }
        fx._emit(p.x + (R() - 0.5) * 2 * s, p.y + R() * s, p.z + (R() - 0.5) * 2 * s, (R() - 0.5) * 1.2 + (p.tx || 0), 1.2 + R() * 1.4, (R() - 0.5) * 1.2 + (p.tz || 0),
          (12 + R() * 10) * Math.sqrt(p.linger || 1), (1.2 + R()) * s, (6 + R() * 5) * s * Math.sqrt(p.linger || 1), 0.45, (0.28 + 0.3 * k) * (dusty ? 0.7 : 1),
          c * 1.12, c * (dusty ? 0.95 : 1), c * (dusty ? 0.8 : 0.85), 0, 0.8, 0.9 + R() * 0.6, k > 0.7 ? 0.6 : 0);
      }
    }
  }
}
