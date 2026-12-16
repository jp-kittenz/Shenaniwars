import { CONFIG } from '../core/config.js';
import { SURF } from '../world/terrain.js';

/** Steps per metre walked, by gait (stride lengths). */
const STRIDE = { walk: 0.72, sprint: 0.98, crouch: 0.55, crawl: 0.6 };
const STEP_R = 24, STEP_MAX = 6, ENGINE_SLOTS = 4, ENGINE_R = 1400;
const _cand = new Float32Array(64), _candI = new Int32Array(64);

/**
 * Bridges the game to the procedural audio: footsteps (the player's and nearby soldiers', by surface), rounds
 * cracking past the listener, bullet impacts by material, and the nearest AI vehicles' and ships' engines on the
 * persistent positional engine voices. Runs at 10 Hz on the closest few; nothing here allocates per tick.
 */
export class Soundscape {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this._t = 0;
    /** per soldier id: last x, last z, distance since the last step */
    this._walk = new Map();
    this._flyT = 0;
    /** vehicles (or ships) on each engine slot, so a slot keeps its source between ticks */
    this._slot = new Array(ENGINE_SLOTS + 1).fill(null);
  }

  get audio() { return this.game.audio; }

  update(dt) {
    const a = this.audio;
    if (!a || !a.ctx || a.ctx.state !== 'running') return;
    this._flyT -= dt;
    if ((this._t -= dt) > 0) return;
    this._t = 0.1;
    this._steps();
    this._engines();
  }

  /** What a soldier is standing on, as a footstep sound. */
  _surface(s) {
    if (s.swimming) return 'stepWater';
    if (s.ship) return 'stepMetal';
    const T = this.game.map.terrain, x = s.pos.x, z = s.pos.z, gy = T.baseHeight(x, z), wl = CONFIG.world.waterLevel;
    if (gy < wl && s.pos.y < wl + 0.7) return 'stepWater';
    if (s.pos.y > gy + 0.6) return 'stepHard';   // a floor, a bridge, a deck
    const sf = T.surfAt(x, z);
    if (sf === SURF.CONCRETE || sf === SURF.STREET || T.pavedAt(x, z) > 0.5) return 'stepHard';
    if (sf === SURF.GRAVEL || T.roadAt(x, z) > 0.5) return 'stepGravel';
    if (sf === SURF.MUD || sf === SURF.PLOUGHED || sf === SURF.DITCH) return 'stepMud';
    return 'stepSoft';
  }

  _steps() {
    const g = this.game, a = this.audio, l = a.listener, list = g.soldiers;
    let played = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.alive || s.vehicle) { this._walk.delete(s.id); continue; }
      const dx = s.pos.x - l.x, dz = s.pos.z - l.z;
      if (dx * dx + dz * dz > STEP_R * STEP_R) { if (this._walk.has(s.id)) this._walk.delete(s.id); continue; }
      let w = this._walk.get(s.id);
      if (!w) { this._walk.set(s.id, (w = { x: s.pos.x, z: s.pos.z, acc: 0 })); continue; }
      const m = Math.hypot(s.pos.x - w.x, s.pos.z - w.z);
      w.x = s.pos.x; w.z = s.pos.z;
      if (m > 4 || !s.grounded && !s.swimming) { w.acc = 0; continue; }   // teleports, falls, ropes
      w.acc += m;
      const crawl = s.stance === 2, stride = crawl ? STRIDE.crawl : s.sprinting ? STRIDE.sprint : s.stance === 1 || s.stance === 3 ? STRIDE.crouch : STRIDE.walk;
      if (w.acc < stride) continue;
      w.acc -= stride;
      if (played >= STEP_MAX) continue;
      played++;
      const kind = crawl ? 'crawl' : this._surface(s);
      // (the player's own steps a little softer: they are under the camera, not across the room)
      a.play(kind, s.pos.x, s.pos.y + (s.isPlayer ? 0.8 : 0), s.pos.z);
      if (s.sprinting && !crawl && Math.random() < 0.5) a.play('gear', s.pos.x, s.pos.y + 1, s.pos.z);
    }
  }

  /** Nearest running AI vehicles and ships onto the engine voices (slot 0 is the player's own ride). */
  _engines() {
    const g = this.game, a = this.audio, l = a.listener, mine = g.player && g.player.vehicle;
    let n = 0;
    const vs = g.vehicles.list;
    for (let i = 0; i < vs.length && n < 64; i++) {
      const v = vs[i];
      if (!v.alive || v === mine || v.proxied) continue;
      const running = v.occupied || v.rotorSpeed > 0.05 || Math.abs(v.speed) > 0.6;
      if (!running) continue;
      const d2 = (v.pos.x - l.x) ** 2 + (v.pos.z - l.z) ** 2;
      if (d2 > ENGINE_R * ENGINE_R) continue;
      _cand[n] = d2; _candI[n] = i; n++;
    }
    const ships = g.ships && g.ships.list;
    if (ships) for (let i = 0; i < ships.length && n < 64; i++) {
      const s = ships[i];
      if (s.sunk) continue;
      const d2 = (s.pos.x - l.x) ** 2 + (s.pos.z - l.z) ** 2;
      if (d2 > 700 * 700) continue;
      _cand[n] = d2; _candI[n] = -1 - i; n++;
    }
    // the closest ENGINE_SLOTS (partial selection sort: n is small)
    for (let k = 0; k < ENGINE_SLOTS; k++) {
      let best = -1;
      for (let j = k; j < n; j++) if (best < 0 || _cand[j] < _cand[best]) best = j;
      if (best < 0) { a.engine(k + 1, 'off', 0, 0); continue; }
      const td = _cand[k]; _cand[k] = _cand[best]; _cand[best] = td;
      const ti = _candI[k]; _candI[k] = _candI[best]; _candI[best] = ti;
      const idx = _candI[k];
      if (idx < 0) {
        const s = ships[-1 - idx], sp = Math.abs(s.speed || 0);
        a.engine(k + 1, 'ship', 0.6 + Math.min(0.4, sp / 15), Math.min(1, sp / 14), s.pos.x, s.pos.y + 6, s.pos.z);
        continue;
      }
      const v = vs[idx], kind = engineKind(v);
      const rate = kind === 'heli' ? v.rotorSpeed : kind === 'jet' ? Math.min(1, 0.35 + v.rotorSpeed * 0.4 + v.airspeed / 400) : Math.min(1, Math.abs(v.speed) / 18 + (v.controls && v.controls.throttle ? 0.2 : 0));
      const level = kind === 'heli' ? Math.min(1, v.rotorSpeed * 1.2) : kind === 'jet' ? 0.5 + 0.5 * Math.min(1, v.rotorSpeed) : 0.55 + rate * 0.45;
      // closing speed for the Doppler shift (aircraft carry a velocity vector)
      let vr = 0;
      if (v.vel) {
        const dx = l.x - v.pos.x, dy = l.y - v.pos.y, dz = l.z - v.pos.z, d = Math.hypot(dx, dy, dz) || 1;
        vr = (v.vel.x * dx + v.vel.y * dy + v.vel.z * dz) / d;
      }
      a.engine(k + 1, kind, level, rate, v.pos.x, v.pos.y + 1, v.pos.z, vr);
    }
  }

  /**
   * A round's path from (o) along unit (d) for len metres: a crack (supersonic) or a whizz as it passes the
   * listener, if it does within a few metres. The shooter's own rounds never.
   */
  flyby(ox, oy, oz, dx, dy, dz, len, def) {
    const a = this.audio;
    if (!a || !a.ctx || this._flyT > 0) return;
    const l = a.listener, lx = l.x - ox, ly = l.y - oy, lz = l.z - oz, along = lx * dx + ly * dy + lz * dz;
    if (along < 6 || along > len + 1) return;
    const miss2 = lx * lx + ly * ly + lz * lz - along * along;
    if (miss2 > 36) return;
    this._flyT = 0.05;
    const px = ox + dx * along, py = oy + dy * along, pz = oz + dz * along;
    a.play((def.mv || 900) > 360 && along < 700 ? 'crack' : 'whizz', px, py, pz);
  }

  /** A round landing: the sound of what it hit (water, earth, stone, wood, metal). */
  impact(kind, x, y, z) {
    const a = this.audio;
    if (!a || !a.ctx) return;
    const l = a.listener, dx = x - l.x, dz = z - l.z;
    if (dx * dx + dz * dz > 80 * 80) return;
    a.play(kind, x, y, z);
  }
}

/** @param {any} v */
export function engineKind(v) {
  const k = v.def.kind;
  if (k === 'heli') return 'heli';
  if (k === 'jet') return 'jet';
  if (k === 'boat') return 'ship';
  return v.def.maxSteer === 0 ? 'tank' : 'car';
}
