import { startCrash } from '../entities/air-crash.js';

/**
 * Aircraft coming down (entities/air-crash.js has the flight of the fall): smoke and fire trailing behind, and the
 * impact. A pilot killed in the air sends it down; a wreck destroyed in the air blows apart where it was hit and
 * falls burning, then goes up again where it hits the ground (in the sea: a great splash, no fire). An aircraft
 * whose dead pilot's hand set it down gently enough simply settles where it lands.
 */
export class AirCrashes {
  constructor(game) {
    this.game = game;
    game.airCrash = this;
    /** @type {any[]} */
    this.list = [];
    this.stats = { pilot: 0, midair: 0, impacts: 0, settled: 0, water: 0 };
    game.bus.on('vehicle:destroyed', (v) => { if (v.crashing && v.crashing.kind === 'dead') { this._track(v); this.stats.midair++; } });
  }

  /** The pilot of v was killed (call while he is still in the seat). */
  pilotDead(v) {
    if (!v.isAircraft || !v.alive || v.altitude < 4 || (v.def.kind !== 'heli' && v.def.kind !== 'jet')) return false;
    if (!startCrash(v, 'pilot')) return false;
    this._track(v);
    this.stats.pilot++;
    return true;
  }

  _track(v) { if (!this.list.includes(v)) { this.list.push(v); v._trailT = 0; } }

  update(dt) {
    const g = this.game, P = g.particles;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const v = this.list[i], C = v.crashing;
      if (!C) { this.list[i] = this.list[this.list.length - 1]; this.list.pop(); continue; }
      const x = v.pos.x, y = v.pos.y, z = v.pos.z, dead = C.kind === 'dead';
      // the trail: black smoke (and flame from a burning wreck)
      v._trailT -= dt;
      if (v._trailT <= 0 && P) {
        v._trailT = dead ? 0.06 : 0.12;
        P.smokeRGB(x, y, z, dead ? 2.2 : 1.4, dead ? 0.55 : 0.4, 0.08, 0.08, 0.08);
        if (dead) P.fire(x, y, z, 1.4);
      }
      const alt = v.altitude, sp = v.vel.length();
      if (dead) {
        if (alt < 1.2 || (C.t > 0.5 && sp < 2)) this._impact(v);
      } else if (!v.alive || (alt < 1.2 && sp < 4)) {
        // (a hard landing destroyed it — the explosion was the ordinary one — or it settled)
        if (v.alive) this.stats.settled++;
        v.crashing = null;
      }
    }
  }

  _impact(v) {
    const g = this.game, x = v.pos.x, y = v.pos.y, z = v.pos.z;
    v.crashing = null;
    v.wreckTimer = 14;
    this.stats.impacts++;
    const water = g.map && g.map.terrain && g.map.terrain.height(x, z) < 0.2 && y < 2.5;
    if (water) {
      this.stats.water++;
      g.bus.emit('sound', 'splash', x, y, z);
      if (g.particles) for (let k = 0; k < 6; k++) g.particles.smokeRGB(x + (Math.random() - 0.5) * 6, y + 1, z + (Math.random() - 0.5) * 6, 3, 0.5, 0.85, 0.9, 0.95);
    } else {
      if (g.explosions) g.explosions.blast(x, y, z, 7, 'vehicle', null); else if (g.particles) g.particles.explosionCtx(x, y, z, 7, 'vehicle');
      if (g.fires) g.fires.ignite(x, y, z, Math.min(3, v.def.half[0] + 0.6), 50 + Math.random() * 40);
      g.bus.emit('sound', 'explosion', x, y, z);
      g.bus.emit('shake', x, y, z, 12);
      if (g.voxels) g.voxels.trees.blast(x, z, 9, 0.8, 500, y);
    }
    // the wreck stops where it struck (no bouncing back into the air)
    const lv = v.body.linvel(), av = v.body.angvel();
    v.body.setLinvel({ x: lv.x * 0.15, y: Math.min(0, lv.y) * 0.1, z: lv.z * 0.15 }, true);
    v.body.setAngvel({ x: av.x * 0.1, y: av.y * 0.1, z: av.z * 0.1 }, true);
  }
}
