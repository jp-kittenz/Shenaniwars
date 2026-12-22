import * as THREE from 'three';

/**
 * Every light in the scene, burning or not, is worked out for every pixel of every lit surface, and one more or one
 * fewer means all their shaders are built again. On phones the lamps, headlights, flares, flashes and the torch
 * therefore share a few real lights, there from the start: each goes to whichever source matters most from where the
 * camera is. Elsewhere every source has a light of its own.
 *
 * A source is a light like any other (position, colour, intensity, reach; a spot's target), only not in the scene.
 */
/** A light keeps its source until another matters this much more (so that two alike do not take turns). */
const HOLD = 1.5;

export class SharedLights {
  /** @param {THREE.Scene} scene @param {boolean} share @param {number} points @param {number} spots */
  constructor(scene, share, points, spots) {
    this.scene = scene; this.share = share;
    /** @type {{light: any, weight: number}[]} */
    this.sources = [];
    /** @type {{light: any, spot: boolean, from: any}[]} */
    this.real = [];
    if (!share) return;
    for (let i = 0; i < points + spots; i++) {
      const spot = i >= points, light = spot ? new THREE.SpotLight(0xffffff, 0) : new THREE.PointLight(0xffffff, 0);
      scene.add(light);
      if (light instanceof THREE.SpotLight) scene.add(light.target);
      this.real.push({ light, spot, from: null });
    }
  }

  /** Takes a light in: into the scene, or among the sources. @param {any} light @param {number} [weight] how much it counts against others */
  add(light, weight = 1) {
    if (this.share) this.sources.push({ light, weight });
    else { this.scene.add(light); if (light.isSpotLight) this.scene.add(light.target); }
  }

  /** What a source matters at a place: its strength, less with distance in terms of its own reach. */
  _worth(s, cam) {
    const l = s.light;
    if (!(l.intensity > 0) || !l.visible) return 0;
    const reach = l.distance || 100;
    return s.weight * l.intensity / (1 + 4 * l.position.distanceToSquared(cam) / (reach * reach));
  }

  /** Once a frame, after the sources are set. @param {THREE.Vector3} cam */
  update(cam) {
    if (!this.share) return;
    for (const r of this.real) if (r.from && this._worth(r.from, cam) === 0) r.from = null;
    for (const s of this.sources) {
      const w = this._worth(s, cam), spot = !!s.light.isSpotLight;
      if (w === 0) continue;
      // the least of the lights of its kind, if it does not have one already
      let least = null, lw = Infinity;
      for (const r of this.real) {
        if (r.spot !== spot) continue;
        if (r.from === s) { least = null; break; }
        const rw = r.from ? this._worth(r.from, cam) * HOLD : 0;
        if (rw < lw) { lw = rw; least = r; }
      }
      if (least && w > lw) least.from = s;
    }
    for (const r of this.real) {
      const l = r.light;
      if (!r.from) { l.intensity = 0; continue; }
      const f = r.from.light;
      l.position.copy(f.position); l.color.copy(f.color); l.intensity = f.intensity; l.distance = f.distance; l.decay = f.decay;
      if (r.spot) { l.angle = f.angle; l.penumbra = f.penumbra; l.target.position.copy(f.target.position); }
    }
  }
}
