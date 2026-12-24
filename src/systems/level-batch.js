import * as THREE from 'three';
import { ChunkBatch } from './chunk-batch.js';
import { canBatch } from './batch-space.js';
import { levelAt } from '../world/mesh-lod.js';

/**
 * One of the things in a LevelBatch: `from[k]` metres is where version k + 1 begins; a version not made yet (or with
 * nothing in it, null) shows the finest there is.
 * @typedef {{x: number, z: number, from: number[], made: (any|undefined)[], level: number, shown: any}} Levelled
 */

/**
 * What a battle leaves standing about (broken walls, burnt-out vehicles, field works) in a draw call or two however much
 * of it there is. Each keeps a geometry of its own (vertex-coloured, in world space) in a few versions, and the one for its
 * distance is drawn. Without WEBGL_multi_draw every one is a mesh.
 */
export class LevelBatch {
  /** `room`: the vertices it has room for from the start (more than that opens another page: a hitch, and more calls).
   *  @param {any} render @param {THREE.Material} material @param {string} name @param {number} room @param {boolean} [shadow] it casts shadows
   *  @param {() => boolean} [spare] gives up the least of them when that room is full; false: nothing left to give up
   *  @param {boolean} [still] none of them is ever moved (`place`) */
  constructor(render, material, name, room, shadow = true, spare = undefined, still = true) {
    this.group = new THREE.Group(); this.group.name = name; this.group.matrixAutoUpdate = false;
    render.scene.add(this.group);
    this.draw = canBatch(render) ? new ChunkBatch(this.group, material, name, { verts: room, corners: room * 9 / 4, shadow, more: 1 << 15, spare, still }) : new Meshes(this.group, material, shadow);
    /** @type {Set<Levelled>} */
    this.all = new Set();
  }

  /** @param {number} x @param {number} z @param {number[]} from @returns {Levelled} */
  add(x, z, from) { const it = { x, z, from, made: [], level: 0, shown: null }; this.all.add(it); return it; }

  /** Version `k` of `it` is (now) `geo`; taken over and disposed here. @param {Levelled} it @param {number} k @param {THREE.BufferGeometry} geo */
  set(it, k, geo) {
    const old = it.made[k];
    it.made[k] = geo.attributes.position.count ? this.draw.add(geo) : null;
    if (old) { if (it.shown === old) it.shown = null; this.draw.remove(old); }
    this._show(it);
  }

  /** @param {Levelled|null} it */
  remove(it) {
    if (!it || !this.all.delete(it)) return;
    for (const p of it.made) if (p) this.draw.remove(p);
    it.made.length = 0; it.shown = null;
  }

  _show(it) {
    const p = it.made[it.level] !== undefined ? it.made[it.level] : it.made.find((q) => q);
    if (p === it.shown) return;
    if (it.shown) this.draw.show(it.shown, false);
    if (p) this.draw.show(p, true);
    it.shown = p || null;
  }

  /** Moves it as a whole (it is in world space). @param {Levelled|null} it @param {THREE.Matrix4} M */
  place(it, M) { if (it) for (const p of it.made) if (p) this.draw.place(p, M); }

  /** @param {{x: number, z: number}} cam */
  update(cam) {
    for (const it of this.all) {
      const k = levelAt(Math.hypot(it.x - cam.x, it.z - cam.z), it.from, it.level);
      if (k !== it.level) { it.level = k; this._show(it); }
    }
  }
}

/** The same with a mesh each. */
class Meshes {
  constructor(parent, material, shadow) { this.parent = parent; this.material = material; this.shadow = shadow; }
  add(geo) {
    const m = new THREE.Mesh(geo, this.material);
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    m.receiveShadow = true; m.castShadow = this.shadow; m.matrixAutoUpdate = false; m.visible = false;
    this.parent.add(m);
    return m;
  }
  show(m, on) { m.visible = on; }
  place(m, M) { m.matrix.copy(M); m.matrixWorldNeedsUpdate = true; }
  remove(m) { m.removeFromParent(); m.geometry.dispose(); }
}

/**
 * What engineers put up (sites, checkpoints) and, casting no shadow, the trenches they dig: static models that were a
 * draw call each. Made with the first system that builds any, while the match loads. Null without a picture (tests).
 * @param {any} game @returns {{works: LevelBatch, trenches: LevelBatch}|null}
 */
export function fieldWorks(game) {
  const R = game.render;
  if (!R || !R.scene) return null;
  if (!game._fieldWorks) {
    const mat = () => { const m = new THREE.MeshLambertMaterial({ vertexColors: true }); return R.setupMaterial ? R.setupMaterial(m) : m; };
    game._fieldWorks = { works: new LevelBatch(R, mat(), 'field works', 1 << 16, true, undefined, false), trenches: new LevelBatch(R, mat(), 'trenches', 1 << 14, false) };
  }
  return game._fieldWorks;
}
