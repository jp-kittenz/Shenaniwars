import * as THREE from 'three';

// World matrices, only of what moved. three composes the matrix of every node of every model each frame and multiplies
// it with its parent's, still or not: some 1,600 of them a frame. Here a node whose position, turn and scale are what
// they were at the last walk (for one whose matrix is written directly: whose matrix is) keeps its matrices, unless the
// node above it moved, or it hangs under another node than last time. There is no flag for the game to set, so none to
// forget: what it was is kept beside the node. (Not read off its matrices: getWorldPosition and friends refresh those for
// one chain, and the nodes hanging off that chain would be missed.)
//
// Hidden subtrees are not walked (parked vehicles' full models behind their far proxies, pooled effects, stowed parts). A
// subtree skipped while hidden is marked stale and recomputed, children included, the frame it shows again. Nothing reads
// a hidden object's matrixWorld directly; getWorldPosition and friends update their own chain as three's do.

/** What the walk keeps of a node. `_mwV` counts its new world matrices. @param {any} o */
function first(o) {
  o._was = [NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN];
  o._under = null; o._underV = -1; o._mwV = 0; o._mwStale = true;
}

/** Whether a node stands otherwise than `w` says; `w` is set to how it does. @param {any} o @param {number[]} w */
function moved(o, w) {
  const p = o.position, q = o.quaternion, s = o.scale;
  if (w[0] === p.x && w[1] === p.y && w[2] === p.z && w[3] === q.x && w[4] === q.y && w[5] === q.z && w[6] === q.w && w[7] === s.x && w[8] === s.y && w[9] === s.z) return false;
  w[0] = p.x; w[1] = p.y; w[2] = p.z; w[3] = q.x; w[4] = q.y; w[5] = q.z; w[6] = q.w; w[7] = s.x; w[8] = s.y; w[9] = s.z;
  // (a matrix once written directly and now composed, or the other way round, never looks like the other kind)
  w[15] = NaN;
  return true;
}

/** The same for a node whose matrix is written directly. @param {number[]} e @param {number[]} w */
function rewritten(e, w) {
  let k = 0;
  while (k < 16 && w[k] === e[k]) k++;
  if (k === 16) return false;
  for (; k < 16; k++) w[k] = e[k];
  return true;
}

/** @this {any} @param {boolean} [force] */
function walk(force) {
  if (this._was === undefined) first(this);
  const P = this.parent;
  // (under another node than last time, or away while that one moved: from the start)
  let anew = !!force || this._mwStale || this._under !== P || (P !== null && this._underV !== P._mwV);
  if (this.matrixAutoUpdate) { if (moved(this, this._was)) { this.updateMatrix(); anew = true; } }
  else if (rewritten(this.matrix.elements, this._was) || this.matrixWorldNeedsUpdate) anew = true;
  if (anew) {
    if (this.matrixWorldAutoUpdate === true) {
      if (P === null) this.matrixWorld.copy(this.matrix);
      else this.matrixWorld.multiplyMatrices(P.matrixWorld, this.matrix);
    }
    this._under = P; if (P !== null) { if (P._was === undefined) first(P); this._underV = P._mwV; }
    this._mwV++;
  }
  this.matrixWorldNeedsUpdate = false; this._mwStale = false;
  const ch = this.children;
  for (let i = 0, l = ch.length; i < l; i++) {
    const c = ch[i];
    if (c.visible) c.updateMatrixWorld(anew);
    else { if (c._was === undefined) first(c); c._mwStale = true; }
  }
}
THREE.Object3D.prototype.updateMatrixWorld = /** @type {any} */ (walk);

/**
 * The world matrix of a hidden node right under the untransformed scene (the walk passes it by): composed when it has
 * moved since the last call, or when a walk or anyone else has written it in between.
 * @param {any} o
 */
export function hiddenRoot(o) {
  if (o.matrixAutoUpdate) {
    const w = o._hid || (o._hid = [NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN]);
    const again = moved(o, w), e = o.matrixWorld.elements;
    if (!again && o._hidV === o._mwV && e[12] === o.position.x && e[13] === o.position.y && e[14] === o.position.z) return;
    o._hidV = o._mwV;
    o.updateMatrix();
  }
  o.matrixWorld.copy(o.matrix);
}
