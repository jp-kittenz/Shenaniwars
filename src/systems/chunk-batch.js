import * as THREE from 'three';
import { BatchSpace, writeAt, forgetRanges } from './batch-space.js';
import { quickBatch } from './batch-cull.js';
import { compact } from '../world/mesh-lod.js';

/** Vertices and corners of one page of buffers; a chunk that needs more gets a page of its own size. */
const PAGE_V = 3 << 16, PAGE_I = 3 << 17;

/** Pieces of one page of a batch whose pieces never move. */
const STILL = 1024;
/**
 * What the shader reads the place of a piece from, one pair for all batches whose pieces never move: three gives every batch
 * a texture of matrices and one of the order they are drawn in, but these stand where they were made, and any matrix is as
 * good as another. Sent once: whatever the order was then, it leads to the same matrix.
 * @type {{matrices: THREE.DataTexture, order: THREE.DataTexture}|null}
 */
let still = null;
function stillTextures() {
  if (still) return still;
  const at = new Float32Array(STILL * 16), size = Math.sqrt(STILL);
  for (let i = 0; i < at.length; i++) if (i % 16 % 5 === 0) at[i] = 1;
  const once = (t) => { t.needsUpdate = true; Object.defineProperty(t, 'needsUpdate', { set() {} }); return t; };
  const order = new THREE.DataTexture(new Uint32Array(STILL), size, size, THREE.RedIntegerFormat, THREE.UnsignedIntType);
  still = { matrices: once(new THREE.DataTexture(at, size * 2, size * 2, THREE.RGBAFormat, THREE.FloatType)), order: once(order) };
  return still;
}

/**
 * The far chunks of the map (chunk-manager.js) in one draw call or two instead of one each. Every chunk keeps its own
 * geometry, colours and level: it is written into shared buffers when it is built and its room is free again when it is
 * dropped. Those outside the view are left out one by one, the rest drawn front to back, as separate meshes were.
 */
export class ChunkBatch {
  /** `room`: the size of a page, and whether it casts shadows. Its first page is there from the start then, with its shaders.
   *  `spare` gives something up when it is full (false: nothing left to give), before another page is opened.
   *  `still`: its pieces are never moved (no `place`).
   *  `glow`: colours past 1 are lamps, kept as colour - 1 with alpha 0 (the material's shader tells them by that).
   *  @param {THREE.Object3D} parent @param {THREE.Material} material @param {string} name @param {{verts: number, corners: number, shadow: boolean, more?: number, spare?: () => boolean, glow?: boolean, still?: boolean}} [room] */
  constructor(parent, material, name, room) {
    this.parent = parent; this.material = material; this.name = name; this.room = room || { verts: PAGE_V, corners: PAGE_I, shadow: false, still: true };
    /** @type {{mesh: any, space: BatchSpace, live: number}[]} */
    this.pages = [];
    if (room) {
      // (a point of a triangle, never shown, makes its buffers)
      const g = new THREE.BufferGeometry(), page = this._open(room.verts, room.corners), piece = /** @type {any} */ (page.space.find(3, 3));
      for (const k of ['position', 'normal', 'color']) g.setAttribute(k, new THREE.Float32BufferAttribute(k === 'normal' ? [0, 1, 0, 0, 1, 0, 1, 0, 0] : k === 'color' ? [0, 0, 0, 0, 0, 1, 1, 0, 0] : [0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      page.space.take(piece, 3, 3, {});
      writeAt(page.mesh, small(g), piece);
    }
  }

  /** Takes a chunk's geometry in (disposed here), not shown yet. @param {THREE.BufferGeometry} geo */
  add(geo) {
    const g = small(geo, this.room.glow), m = g.attributes.position.count, n = /** @type {any} */ (g.index).count;
    let page = null, piece = null;
    do { for (const p of this.pages) if ((piece = p.space.find(m, n))) { page = p; break; } } while (!piece && this.pages.length && this.room.spare && this.room.spare());
    if (!page || !piece) { const v = this.room.more || this.room.verts; page = this._open(Math.max(m, v), Math.max(n, this.room.more ? v * 3 : this.room.corners)); piece = /** @type {any} */ (page.space.find(m, n)); }
    const patch = { owner: this, page, piece, gid: -1, inst: -1, visible: false };
    page.space.take(piece, m, n, patch);
    patch.gid = writeAt(page.mesh, g, piece);
    if (page.live >= page.mesh.maxInstanceCount) page.mesh.setInstanceCount(page.mesh.maxInstanceCount * 2);
    patch.inst = page.mesh.addInstance(patch.gid);
    page.mesh.setVisibleAt(patch.inst, false);
    page.live++;
    return patch;
  }

  show(patch, on) {
    if (patch.visible === on) return;
    patch.visible = on;
    patch.page.mesh.setVisibleAt(patch.inst, on);
  }

  /** @param {any} patch @param {THREE.Matrix4} M */
  place(patch, M) { patch.page.mesh.setMatrixAt(patch.inst, M); }

  remove(patch) {
    const p = patch.page;
    p.mesh.deleteInstance(patch.inst);
    p.mesh.deleteGeometry(patch.gid);
    p.space.give(patch.piece);
    if (--p.live > 0 || this.pages.length < 2 || (this.room.more && p === this.pages[0])) return;
    this.pages.splice(this.pages.indexOf(p), 1);
    p.mesh.removeFromParent(); p.mesh.dispose();
  }

  _open(verts, corners) {
    const mesh = new THREE.BatchedMesh(this.room.still ? STILL : 256, verts, corners, this.material);
    if (this.room.still) { const T = stillTextures(), m = /** @type {any} */ (mesh); m._matricesTexture = T.matrices; m._indirectTexture = T.order; }
    mesh.name = this.name;
    mesh.frustumCulled = false;                  // (the chunks are, one by one)
    mesh.boundingSphere = new THREE.Sphere();    // (never measured: only read to order the scene's draws)
    mesh.sortObjects = true;
    mesh.receiveShadow = true; mesh.castShadow = this.room.shadow;
    mesh.matrixAutoUpdate = false;
    let sent = false;
    quickBatch(mesh, () => { if (!sent) { sent = true; forgetRanges(mesh); } });
    this.parent.add(mesh);
    const page = { mesh, space: new BatchSpace(verts, corners), live: 0 };
    this.pages.push(page);
    return page;
  }
}

/** Corners alike in position, normal and colour share a vertex; normals and colours in 16 bits (no step to be seen). */
export function small(geo, glow = false) {
  const s = compact(geo, false), m = s.attributes.position.count, g = new THREE.BufferGeometry();
  const N = s.attributes.normal, C = s.attributes.color, no = new Int16Array(m * 4), co = new Uint16Array(m * 4);
  for (let k = 0; k < m; k++) {
    const o = k * 4;
    no[o] = Math.round(N.getX(k) * 32767); no[o + 1] = Math.round(N.getY(k) * 32767); no[o + 2] = Math.round(N.getZ(k) * 32767);
    co[o] = Math.round(Math.min(1, C.getX(k)) * 65535); co[o + 1] = Math.round(Math.min(1, C.getY(k)) * 65535); co[o + 2] = Math.round(Math.min(1, C.getZ(k)) * 65535); co[o + 3] = 65535;
    if (glow && C.getX(k) + C.getY(k) + C.getZ(k) > 3) { co[o] = Math.round((C.getX(k) - 1) * 65535); co[o + 1] = Math.round((C.getY(k) - 1) * 65535); co[o + 2] = Math.round((C.getZ(k) - 1) * 65535); co[o + 3] = 0; }
  }
  g.setAttribute('position', s.attributes.position);
  g.setAttribute('normal', new THREE.BufferAttribute(no, 4, true));
  g.setAttribute('color', new THREE.BufferAttribute(co, 4, true));
  g.setIndex(s.index);
  g.computeBoundingSphere();
  geo.dispose();
  return g;
}
