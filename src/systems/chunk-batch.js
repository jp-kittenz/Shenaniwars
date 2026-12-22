import * as THREE from 'three';
import { BatchSpace, writeAt, forgetRanges } from './batch-space.js';
import { compact } from '../world/mesh-lod.js';

/** Vertices and corners of one page of buffers; a chunk that needs more gets a page of its own size. */
const PAGE_V = 3 << 16, PAGE_I = 3 << 17;

/**
 * The far chunks of the map (chunk-manager.js) in one draw call or two instead of one each. Every chunk keeps its own
 * geometry, colours and level: it is written into shared buffers when it is built and its room is free again when it is
 * dropped. Those outside the view are left out one by one, the rest drawn front to back, as separate meshes were.
 */
export class ChunkBatch {
  /** @param {THREE.Object3D} parent @param {THREE.Material} material @param {string} name */
  constructor(parent, material, name) {
    this.parent = parent; this.material = material; this.name = name;
    /** @type {{mesh: any, space: BatchSpace, live: number}[]} */
    this.pages = [];
  }

  /** Takes a chunk's geometry in (disposed here), not shown yet. @param {THREE.BufferGeometry} geo */
  add(geo) {
    const g = small(geo), m = g.attributes.position.count, n = /** @type {any} */ (g.index).count;
    let page = null, piece = null;
    for (const p of this.pages) if ((piece = p.space.find(m, n))) { page = p; break; }
    if (!page || !piece) { page = this._open(Math.max(m, PAGE_V), Math.max(n, PAGE_I)); piece = /** @type {any} */ (page.space.find(m, n)); }
    const patch = { page, piece, gid: -1, inst: -1, visible: false };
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

  remove(patch) {
    const p = patch.page;
    p.mesh.deleteInstance(patch.inst);
    p.mesh.deleteGeometry(patch.gid);
    p.space.give(patch.piece);
    if (--p.live > 0 || this.pages.length < 2) return;
    this.pages.splice(this.pages.indexOf(p), 1);
    p.mesh.removeFromParent(); p.mesh.dispose();
  }

  _open(verts, corners) {
    const mesh = new THREE.BatchedMesh(256, verts, corners, this.material);
    mesh.name = this.name;
    mesh.frustumCulled = false;                  // (the chunks are, one by one)
    mesh.boundingSphere = new THREE.Sphere();    // (never measured: only read to order the scene's draws)
    mesh.sortObjects = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    const draw = mesh.onBeforeRender;
    let sent = false;
    mesh.onBeforeRender = function (...a) { if (!sent) { sent = true; forgetRanges(mesh); } draw.apply(mesh, a); };
    this.parent.add(mesh);
    const page = { mesh, space: new BatchSpace(verts, corners), live: 0 };
    this.pages.push(page);
    return page;
  }
}

/** Corners alike in position, normal and colour share a vertex; normals and colours in 16 bits (no step to be seen). */
function small(geo) {
  const s = compact(geo, false), m = s.attributes.position.count, g = new THREE.BufferGeometry();
  const N = s.attributes.normal, C = s.attributes.color, no = new Int16Array(m * 4), co = new Uint16Array(m * 4);
  for (let k = 0; k < m; k++) {
    const o = k * 4;
    no[o] = Math.round(N.getX(k) * 32767); no[o + 1] = Math.round(N.getY(k) * 32767); no[o + 2] = Math.round(N.getZ(k) * 32767);
    co[o] = Math.round(Math.min(1, C.getX(k)) * 65535); co[o + 1] = Math.round(Math.min(1, C.getY(k)) * 65535); co[o + 2] = Math.round(Math.min(1, C.getZ(k)) * 65535); co[o + 3] = 65535;
  }
  g.setAttribute('position', s.attributes.position);
  g.setAttribute('normal', new THREE.BufferAttribute(no, 4, true));
  g.setAttribute('color', new THREE.BufferAttribute(co, 4, true));
  g.setIndex(s.index);
  g.computeBoundingSphere();
  geo.dispose();
  return g;
}
