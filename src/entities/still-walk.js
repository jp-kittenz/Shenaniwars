import * as THREE from 'three';

const _plain = THREE.Object3D.prototype;

/**
 * World matrices of a vehicle's nodes, only of those that moved. The plain walk (renderer.js) composes and multiplies
 * every node of every model every frame, parked ones too; here a node whose position, turn, scale and parent are what
 * they were at the last walk keeps its matrices, unless the node above it moved. What it was is kept beside the node
 * (not read off its matrices: getWorldPosition and friends refresh those for one chain, and the nodes hanging off that
 * chain would be missed).
 * @this {any} @param {boolean} [force]
 */
function walk(force) {
  const P = this.parent;
  // (under another node than last time, or away while that one moved: from the start)
  let anew = !!force || this._mwStale !== false || this._under !== P || (P !== null && this._underV !== P._mwV);
  if (this.matrixAutoUpdate) {
    const p = this.position, q = this.quaternion, s = this.scale, w = this._was || (this._was = new Float64Array(10).fill(NaN));
    if (w[0] !== p.x || w[1] !== p.y || w[2] !== p.z || w[3] !== q.x || w[4] !== q.y || w[5] !== q.z || w[6] !== q.w || w[7] !== s.x || w[8] !== s.y || w[9] !== s.z) {
      w[0] = p.x; w[1] = p.y; w[2] = p.z; w[3] = q.x; w[4] = q.y; w[5] = q.z; w[6] = q.w; w[7] = s.x; w[8] = s.y; w[9] = s.z;
      anew = true;
    }
    if (anew) this.updateMatrix();
  } else if (this.matrixWorldNeedsUpdate) anew = true;
  if (anew) {
    if (this.matrixWorldAutoUpdate === true) {
      if (P === null) this.matrixWorld.copy(this.matrix);
      else this.matrixWorld.multiplyMatrices(P.matrixWorld, this.matrix);
    }
    this._under = P; if (P !== null) this._underV = P._mwV;
    this._mwV = (this._mwV || 0) + 1;
  }
  this.matrixWorldNeedsUpdate = false; this._mwStale = false;
  const ch = this.children;
  for (let i = 0, l = ch.length; i < l; i++) {
    const c = ch[i];
    if (!c.visible) c._mwStale = true;
    else if (c.updateMatrixWorld === _plain.updateMatrixWorld) walk.call(c, anew);
    else c.updateMatrixWorld(anew);
  }
}

/** This model's matrices follow what moved; `_mwV` of a node counts its new ones. @param {THREE.Object3D} root */
export function stillWalk(root) { root.updateMatrixWorld = /** @type {any} */ (walk); }
