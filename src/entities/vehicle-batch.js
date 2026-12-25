import * as THREE from 'three';
import { ownShadowMaterial } from '../systems/shadow-materials.js';
import { BatchSpace, writeAt, forgetRanges, canBatch } from '../systems/batch-space.js';
import { cullBatch, pixelsOf } from '../systems/batch-cull.js';
import { meter, CULL } from '../systems/frame-meter.js';
import { partLevels, loadedLevels, levelAt, VEHICLE_FROM } from './vehicle-lod.js';

/**
 * Shared vehicle batches: every vehicle that is not right by the camera is drawn from a handful of BatchedMeshes
 * (one per material class) instead of one draw call per part per vehicle in every pass.
 *  - Stand-ins (vehicle.js bakeProxy): a parked vehicle's parts baked in its root's frame, one instance; it follows
 *    the root (a vehicle lashed to a deck moves with the ship).
 *  - Live parts: a crewed or moving vehicle beyond the near distance keeps its full scene graph — the rotors spin, the
 *    turret turns, the gear folds — but its plain parts leave the render passes (layer mask) and are drawn from the
 *    batch at their own world matrices. Nothing is simplified: the same geometry at the same pose.
 *  - Glass (one transparent batch, sorted back to front) for both.
 *  - Shadows of a vehicle right by the camera: it draws itself, part by part, but its parts throw their shadow from here
 *    (six parts in three shadow maps were 18 calls for one vehicle). Same geometry, finest version, same pose.
 * An instance's colour is its material's colour (the batch material is white), so a wreck's darkening and tinted parts
 * fold into one material.
 *
 * Memory: a geometry is stored once however many vehicles show it (found by content: every vehicle builds its own copy
 * of its type's model), 16 bytes a vertex and corners that agree sharing one: a batched vertex reads its matrix from a
 * texture, so each one saved counts on a phone. Everything the vehicles of the match can show is written behind the loading
 * screen into buffers of exactly that size, so nothing is uploaded when a vehicle is boarded or spawns. Only what
 * changes later (a thrown track, a stand-in baked in a new pose) needs a new slot; one no longer used is kept until its
 * room is needed, then written over, neighbours together where one is too small (batch-space.js). A full buffer is never
 * grown — that would copy and upload all of it in the middle of a match — a further small one is opened, and closed
 * again when nothing uses it.
 *
 * Needs WEBGL_multi_draw (one call per batch and pass). Without it three.js would draw each instance in turn, so no
 * batches are made and vehicles draw as they always did (createVehicleBatches returns null).
 */

const LAYER_ON = 1, LAYER_OFF = 0;
const PLAIN_OBC = THREE.Material.prototype.onBeforeCompile;
/** Triangle corners of a page opened during the match and of the first one of its kind, the share of them that are vertices of their own, and the room left over in one filled while loading (share of it). */
const PAGE_MORE = 1 << 17, PAGE_FIRST = 1 << 13, OWN = 0.75, SPARE = 0.04;
/** Corners worked on between two yields (some tenths of a millisecond). */
const STEP = 4096;
/** A slot whose content may be written over. */
const UNUSED = (/** @type {any} */ s) => s.refs === 0;
const _m = new THREE.Matrix4(), _s = new THREE.Matrix4(), _white = new THREE.Color(1, 1, 1);

/** Material class: everything but the colour (that goes per instance). */
function sigOf(m, renderOrder, receive) {
  return [m.type, m.side, !!m.flatShading, !!m.vertexColors, m.emissive ? m.emissive.getHex() : -1, m.emissiveIntensity,
    m.transparent, m.opacity, m.depthWrite, m.depthTest, m.roughness, m.metalness, m.toneMapped, m.fog, m.blending,
    m.polygonOffset ? `${m.polygonOffsetFactor},${m.polygonOffsetUnits}` : '', m.onBeforeCompile === PLAIN_OBC ? 0 : 1,
    m.defines && m.defines.RIM_K, renderOrder | 0, !!receive].join('|');
}

/** Parts a batch can draw: plain-material meshes (no textures, custom shaders, skinning or morphs). */
export function batchable(o) {
  if (!o.isMesh || o.isSkinnedMesh || o.isBatchedMesh || o.instanceColor) return false;
  const m = o.material;
  if (!m || Array.isArray(m) || m.isShaderMaterial || m.map || m.alphaMap || m.alphaTest > 0 || m.wireframe) return false;
  if (m.transparent && !o.renderOrder) return false;   // (sorted glass only: other blended parts keep their own order)
  const g = o.geometry;
  if (!g || !g.attributes.position || !g.attributes.normal || (g.morphAttributes && g.morphAttributes.position) || g.groups.length > 1) return false;
  return o.isInstancedMesh ? o.count > 0 && o.count <= 64 : true;
}

/**
 * A geometry in the batches' layout: `n` corners (the index) over `m` vertices; positions as 16-bit steps of its own box (a 20 m aircraft: 0.3 mm; the
 * instance's matrix puts them back to scale: `box` = centre and half size), byte normals and — for materials with vertex colours —
 * byte colours (floats where they go past 1: lamps that bloom). `key` identifies the content. In steps, so that a stand-in
 * baked during a match is spread over frames (vehicle.js stepBake).
 */
function* packSteps(geo, vc, hdr, ranges = null) {
  const P = geo.attributes.position, N = geo.attributes.normal, C = geo.attributes.color, ix = geo.index, n = ix ? ix.count : P.count;
  const flat = (/** @type {any} */ A) => (A && !A.isInterleavedBufferAttribute && !A.normalized && A.itemSize === 3 ? A.array : null);
  const pa = flat(P), na = flat(N), ca = flat(C), ia = ix ? ix.array : null, cn = C && C.normalized && C.array instanceof Uint8Array && C.itemSize === 3 ? C.array : null;
  const full = new Float32Array(n * 3), pos = new Int16Array(n * 4), nor = new Int8Array(n * 4), col = vc ? (hdr ? new Float32Array(n * 4) : new Uint8Array(n * 4)) : null, one = hdr ? 1 : 255;
  const b8 = (/** @type {number} */ c) => (hdr ? c : (c >= 1 ? 255 : c <= 0 ? 0 : c * 255 + 0.5 | 0));
  let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
  const read = (from, to) => { for (let i = from; i < to; i++) {
    const s = ia ? ia[i] : i, s3 = s * 3, w = i * 3, q = i * 4;
    const x = full[w] = pa ? pa[s3] : P.getX(s), y = full[w + 1] = pa ? pa[s3 + 1] : P.getY(s), z = full[w + 2] = pa ? pa[s3 + 2] : P.getZ(s);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    nor[q] = Math.round((na ? na[s3] : N.getX(s)) * 127); nor[q + 1] = Math.round((na ? na[s3 + 1] : N.getY(s)) * 127); nor[q + 2] = Math.round((na ? na[s3 + 2] : N.getZ(s)) * 127);
    if (!col) continue;
    if (cn && !hdr) { col[q] = cn[s3]; col[q + 1] = cn[s3 + 1]; col[q + 2] = cn[s3 + 2]; }
    else if (C) { col[q] = b8(ca ? ca[s3] : C.getX(s)); col[q + 1] = b8(ca ? ca[s3 + 1] : C.getY(s)); col[q + 2] = b8(ca ? ca[s3 + 2] : C.getZ(s)); }
    else col[q] = col[q + 1] = col[q + 2] = one;
    col[q + 3] = one;
  } };
  for (let i = 0; i < n; i += STEP) { read(i, Math.min(n, i + STEP)); yield; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  const h = Math.max(x1 - x0, y1 - y0, z1 - z0) / 2 || 1, k = 32767 / h;
  let r2 = 0;
  const fit = (from, to) => { for (let i = from; i < to; i++) {
    const w = i * 3, q = i * 4, x = pos[q] = Math.round((full[w] - cx) * k), y = pos[q + 1] = Math.round((full[w + 1] - cy) * k), z = pos[q + 2] = Math.round((full[w + 2] - cz) * k);
    const d = x * x + y * y + z * z;
    if (d > r2) r2 = d;
  } };
  for (let i = 0; i < n; i += STEP) { fit(i, Math.min(n, i + STEP)); yield; }
  // (two 32-bit hashes over every word)
  let a = 0x811c9dc5, b = 5381;
  for (const A of col ? [pos, nor, col] : [pos, nor]) {
    const u = new Uint32Array(A.buffer);
    const hash = (from, to) => { for (let i = from; i < to; i++) { a = Math.imul(a ^ u[i], 0x01000193); b = (Math.imul(b, 33) + u[i]) | 0; } };
    for (let i = 0; i < u.length; i += STEP * 4) { hash(i, Math.min(u.length, i + STEP * 4)); yield; }
  }
  const { m, index } = yield* share(n, pos, nor, col);
  return { n, m, index, ranges, pos: pos.subarray(0, m * 4), nor: nor.subarray(0, m * 4), col: col && col.subarray(0, m * 4), box: [cx, cy, cz, h], key: `${n}:${a >>> 0}:${b >>> 0}:${[cx, cy, cz, h].map(Math.fround).join()}`, sphere: new THREE.Sphere(new THREE.Vector3(), Math.sqrt(r2) / 32767) };
}

/** Corners alike in every attribute become one vertex: the arrays are packed in place, `index` leads from corner to vertex. */
function* share(n, pos, nor, col) {
  const p = new Int32Array(pos.buffer), q = new Int32Array(nor.buffer), c = col ? new Int32Array(col.buffer) : null, w = col instanceof Float32Array ? 4 : 1;
  let size = 1024;
  while (size < n * 1.5) size *= 2;
  const table = new Int32Array(size).fill(-1), index = new Uint32Array(n);
  let m = 0;
  const run = (from, to) => { for (let i = from; i < to; i++) {
    const a = p[i * 2], b = p[i * 2 + 1], d = q[i], e = c ? c[i * w] : 0;
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(d, 0xc2b2ae3d) ^ Math.imul(e, 0x27d4eb2f);
    h = (h ^ h >>> 15) & size - 1;
    let k = table[h];
    for (; k >= 0; k = table[h = h + 1 & size - 1]) {
      if (p[k * 2] !== a || p[k * 2 + 1] !== b || q[k] !== d || (c && c[k * w] !== e)) continue;
      if (w === 4 && c && (c[k * 4 + 1] !== c[i * 4 + 1] || c[k * 4 + 2] !== c[i * 4 + 2])) continue;
      break;
    }
    if (k < 0) {
      k = table[h] = m++;
      p[k * 2] = a; p[k * 2 + 1] = b; q[k] = d;
      if (c) for (let j = 0; j < w; j++) c[k * w + j] = c[i * w + j];
    }
    index[i] = k;
  } };
  for (let i = 0; i < n; i += STEP) { run(i, Math.min(n, i + STEP)); yield; }
  return { m, index };
}

/** Runs steps to their end. */
export function finish(steps) { let r = steps.next(); while (!r.done) r = steps.next(); return r.value; }
const pack = (geo, vc, hdr, ranges = null) => finish(packSteps(geo, vc, hdr, ranges));
const sizeOf = (p) => ({ key: p.key, m: p.m, n: p.n });

/**
 * Where a part stands in its vehicle, from the local matrices. The model a stand-in replaces is hidden, and hidden
 * objects keep the world matrix they were hidden with (renderer.js): the glass drawn beside it has to go by the root.
 */
function placeIn(root, o, sub) {
  const M = new THREE.Matrix4();
  if (sub >= 0) o.getMatrixAt(sub, M);
  for (let x = o; x && x !== root; x = x.parent) { if (x.matrixAutoUpdate) x.updateMatrix(); M.premultiply(x.matrix); }
  return M;
}

function toGeometry(p) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p.pos, 4, true));
  g.setAttribute('normal', new THREE.BufferAttribute(p.nor, 4, true));
  if (p.col) g.setAttribute('color', new THREE.BufferAttribute(p.col, 4, p.col instanceof Uint8Array));
  g.setIndex(new THREE.BufferAttribute(p.index, 1));
  g.boundingSphere = p.sphere;
  return g;
}

/** One BatchedMesh: fixed vertex and index buffers divided into slots, and the instances drawing them. */
class Page {
  constructor(mgr, cls, verts, corners) {
    this.cls = cls; this.cap = verts; this.capN = corners;
    this.space = new BatchSpace(verts, corners);
    /** @type {any[]} slots no instance uses (their content stays findable until written over) */
    this.free = [];
    this.live = 0; this.slots = 0; this.onGpu = false;
    const M = this.mesh = new THREE.BatchedMesh(64, verts, corners, cls.mat);
    M.name = 'vehicles: batches';
    ownShadowMaterial(M, true);
    M.frustumCulled = false;                     // (instances are culled one by one, per pass)
    M.boundingSphere = new THREE.Sphere();       // (never measured: only read to order the scene's draws)
    M.perObjectFrustumCulled = mgr.cull;
    M.sortObjects = cls.mat.transparent || mgr.sort;
    M.castShadow = !cls.mat.transparent; M.receiveShadow = cls.receive;
    M.renderOrder = cls.order;
    M.matrixAutoUpdate = false;
    /** Per instance: the vehicle it belongs to, and whether it casts a shadow. @type {any[]} */
    this.who = [];
    this.cast = new Uint8Array(64);
    /** Per instance: drawn in the picture (0: only its shadow is). */
    this.main = new Uint8Array(64);
    /** Per instance: shown at all. Kept here and not with the batch (setVisibleAt): a vehicle goes in and out of sight all the
     * time, and each time the batch would have to be laid out anew (batch-cull.js). */
    this.on = new Uint8Array(64);
    /** Instances given another matrix since the batch was last looked through. @type {number[]} */
    this.moved = /** @type {any} */ (M)._moved = [];
    /** Per instance: where each version of its model lies in the index (start, count, ...), and which one is drawn. @type {any[]} */
    this.at = [];
    this.level = new Uint8Array(64);
    M.userData.page = this;                      // (render-stats.js: triangles by owner)
    const any = /** @type {any} */ (M), page = this;
    any.onBeforeRender = function (r, scene, camera) { const was = meter.on ? meter.to(CULL) : -1; page.sent(); mgr._tick(r); pixelsOf(r, camera); cullBatch(M, camera, M.sortObjects, page.pick(0, page.main)); if (was >= 0) meter.to(was); };
    // (a shadow never needs the finest version, and parts that cast none are left out)
    any.onBeforeShadow = function (r, o, camera, shadowCamera) { const was = meter.on ? meter.to(CULL) : -1; page.sent(); mgr._tick(r); cullBatch(M, shadowCamera, false, page.pick(shadowCamera.userData.map > 1 ? 2 : 1, page.cast)); if (was >= 0) meter.to(was); };
    // (an unseen instance: the page has its buffers and colour texture, so its shaders compile behind the loading screen)
    const unseen = pack(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3))
      .setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3)), cls.vc, cls.hdr);
    this.put(unseen, /** @type {any} */ (this.space.find(unseen.m, unseen.n)), { refs: 1 });
    M.setVisibleAt(this.instance(0, null), false);
    this.live = 0; M.visible = false;
    mgr.scene.add(M);
  }

  /** Writes a packed geometry into a free piece of the buffers, for slot `s`. */
  put(p, piece, s) {
    s.piece = this.space.take(piece, p.m, p.n, s);
    s.gid = writeAt(this.mesh, toGeometry(p), s.piece);
    return s;
  }

  /** Clears a slot nobody uses: its room is free. */
  clear(s) {
    this.free.splice(this.free.indexOf(s), 1);
    this.mesh.deleteGeometry(s.gid);
    this.space.give(s.piece);
    this.slots--;
  }

  instance(gid, v) {
    const M = this.mesh, any = /** @type {any} */ (M);
    if (any._instanceInfo.length >= M.maxInstanceCount && !any._availableInstanceIds.length) {
      M.setInstanceCount(M.maxInstanceCount * 2);
      const c = new Uint8Array(M.maxInstanceCount); c.set(this.cast); this.cast = c;
      const d = new Uint8Array(M.maxInstanceCount); d.set(this.main); this.main = d;
      const o = new Uint8Array(M.maxInstanceCount); o.set(this.on); this.on = o;
      const l = new Uint8Array(M.maxInstanceCount); l.set(this.level); this.level = l;
    }
    const i = M.addInstance(gid);
    M.setColorAt(i, _white);
    this.who[i] = v; this.cast[i] = 0; this.main[i] = 1; this.on[i] = 0; this.level[i] = 0; this.at[i] = null;
    this.live++; M.visible = true;
    return i;
  }

  drop(i) { this.mesh.deleteInstance(i); this.who[i] = null; if (--this.live === 0) this.mesh.visible = false; }

  /** What cullBatch draws of each instance `cast` marks: the version it is at, no finer than `least`. */
  pick(least, cast) {
    const p = this._pick || (this._pick = { at: this.at, level: this.level, least, cast, on: this.on });
    p.level = this.level; p.on = this.on; p.least = least; p.cast = cast;
    return p;
  }

  /** Where the versions of a model just written lie in the page's index. */
  spans(gid, ranges) {
    if (!ranges) return null;
    const start = /** @type {any} */ (this.mesh)._geometryInfo[gid].indexStart, a = [];
    for (const r of ranges) a.push(start + r.start, r.count);
    return a;
  }

  /** The matrix of a part, its geometry's 16-bit box put back to scale. */
  setMatrix(i, m, box) {
    const T = /** @type {any} */ (this.mesh)._matricesTexture, a = T.image.data, e = _s.elements, f = m.elements, x = box[0], y = box[1], z = box[2], h = box[3];
    for (let k = 0; k < 3; k++) {
      e[k] = f[k] * h; e[k + 4] = f[k + 4] * h; e[k + 8] = f[k + 8] * h;
      e[k + 12] = f[k] * x + f[k + 4] * y + f[k + 8] * z + f[k + 12];
    }
    for (let k = 0, o = i * 16; k < 15; k++) if (a[o + k] !== Math.fround(e[k])) { a.set(e, o); T.needsUpdate = true; this.moved.push(i); return; }
  }

  sent() {
    if (this.onGpu) return;
    this.onGpu = true;
    forgetRanges(this.mesh);
  }

  close() { this.mesh.removeFromParent(); this.mesh.dispose(); }
}

export class VehicleBatches {
  /**
   * @param {THREE.Scene} scene
   * @param {(m: THREE.Material) => THREE.Material} setup  the vehicles' material set-up (cascaded shadows, rim)
   */
  constructor(scene, setup) {
    this.scene = scene; this.setup = setup;
    /** Instances outside a pass's view are left out; opaque ones are sorted front to back (glass always is). */
    this.cull = true; this.sort = false;
    /** Material classes: pages, and slots by content. @type {Map<string, any>} */
    this.classes = new Map();
    /** Source geometry → its content key (hashed once per version). @type {WeakMap<object, any>} */
    this._keys = new WeakMap();
    /** @type {Set<any>} vehicles with instances in the batches */
    this.active = new Set();
    this._syncOne = (v) => this._sync(v);
    /** Materials only seen once the match is on: material, receives shadows, in a stand-in (endLoading). @type {[THREE.Material, boolean, boolean][]} */
    this.late = [];
    this._frame = -1;
    /** Stand-ins gathered while loading (endLoading sizes their buffer to fit). @type {any[]|null} */
    this._loading = null;
    /** Frames left in which every page is drawn, used or not (endLoading). */
    this._warm = 0;
    this.stats = { slots: 0, items: 0, pagesOpened: 0, uploads: 0, reclaimed: 0 };
    /** The vehicle whose parts are being taken in: what it holds stays. @type {any} */
    this._taking = null;
  }

  /** @param {{cull?: boolean, sort?: boolean}} o  (tools/fps-bench.mjs compares the settings) */
  configure(o) {
    Object.assign(this, o);
    for (const M of this.meshes()) { M.perObjectFrustumCulled = this.cull; M.sortObjects = M.material.transparent || this.sort; M._visibilityChanged = true; }
  }

  *meshes() { for (const c of this.classes.values()) for (const p of c.pages) yield p.mesh; }

  _class(mat, order, receive, baked = false) {
    const k = sigOf(mat, order, receive) + (baked ? '|baked' : '');
    let c = this.classes.get(k);
    if (!c) {
      const m = mat.clone();
      if (m.color) m.color.setRGB(1, 1, 1);
      // (the same shader set-up as the vehicles' own: cascaded shadows and the stylised rim)
      if (mat.onBeforeCompile !== PLAIN_OBC && this.setup) this.setup(m);
      const vc = !!mat.vertexColors;
      this.classes.set(k, c = { mat: m, order: order | 0, receive: !!receive, vc, hdr: vc && mat.toneMapped === false, baked, pages: [], slots: new Map() });
    }
    return c;
  }

  // ---------------------------------------------------------------- slots

  /** What identifies a geometry's content, and its vertices and corners (worked out once per version of it). */
  _key(c, geo) {
    const ver = geo.attributes.position.version, fmt = (c.vc ? 1 : 0) + (c.hdr ? 2 : 0);
    let K = this._keys.get(geo);
    if (!K || K.ver !== ver || K.fmt !== fmt) this._keys.set(geo, K = { ver, fmt, ...sizeOf(pack(geo, c.vc, c.hdr)) });
    return K;
  }

  /** The slot holding a geometry's content, written if it is not there yet. */
  _slot(c, geo, ranges) {
    const K = this._keys.get(geo), known = K && K.ver === geo.attributes.position.version && K.fmt === (c.vc ? 1 : 0) + (c.hdr ? 2 : 0);
    if (known) return this._take(c, K.key) || this._place(c, pack(geo, c.vc, c.hdr, ranges));
    const p = pack(geo, c.vc, c.hdr, ranges);
    this._keys.set(geo, { ver: geo.attributes.position.version, fmt: (c.vc ? 1 : 0) + (c.hdr ? 2 : 0), ...sizeOf(p) });
    return this._take(c, p.key) || this._place(c, p);
  }

  _take(c, key) {
    const s = c.slots.get(key);
    if (!s) return null;
    if (s.refs++ === 0) s.page.free.splice(s.page.free.indexOf(s), 1);
    return s;
  }

  _place(c, p) {
    this.stats.uploads++;
    let page = null, piece = null;
    for (const q of c.pages) if ((piece = q.space.find(p.m, p.n))) { page = q; break; }
    if (!piece) {
      const over = this._over(c, p) || this._reclaim(c, p);
      if (over) {
        page = over.page;
        for (const g of over.pieces) if (g.s !== null) { c.slots.delete(g.s.key); page.clear(g.s); this.stats.slots--; }
      } else {
        // (the first page of a kind that shows up during the match is small: a pennant, a lamp lens)
        const n = c.pages.length ? PAGE_MORE : Math.max(PAGE_FIRST, p.n * 2);
        page = this._open(c, Math.max(p.m + 1, n * OWN), Math.max(p.n + 3, n));
      }
      piece = page.space.find(p.m, p.n);
    }
    const s = page.put(p, piece, { page, box: p.box, key: p.key, refs: 1, at: null, gid: -1, piece: null });
    s.at = page.spans(s.gid, p.ranges);
    page.slots++;
    this.stats.slots++;
    c.slots.set(p.key, s);
    return s;
  }

  /** Neighbouring slots nobody uses that make the room together, the least content lost. */
  _over(c, p) {
    let best = null;
    for (const page of c.pages) { const r = page.space.run(p.m, p.n, UNUSED); if (r && (!best || r.lost < best.lost)) best = { page, ...r }; }
    return best;
  }

  /**
   * Before another page is opened: the stand-ins of vehicles that are not drawn as one now (crewed since, or moved) let
   * go of their room, one after the other until there is enough. Such a vehicle is baked again when it has parked — in
   * most cases in another pose, for which it would have been anyway. Without this every pose a vehicle was ever left in
   * stayed until its next one, and a match went on opening pages.
   */
  _reclaim(c, p) {
    for (const v of this.active) {
      const R = v._vb;
      if (R.proxyOn || v === this._taking || !R.items.some((it) => it.proxy && it.c === c)) continue;
      this._drop(v, true);
      v._proxyDirty = true;
      this.stats.reclaimed++;
      const over = this._over(c, p);
      if (over) return over;
    }
    return null;
  }

  /** Makes the page of a material a match will need later, so that its shader is compiled while loading. */
  prepare(mat, order, receive, baked = false) {
    const c = this._class(mat, order, receive, baked);
    if (!c.pages.length) this._open(c, PAGE_FIRST * OWN, PAGE_FIRST);
  }

  _open(c, verts, corners) {
    const page = new Page(this, c, verts, corners);
    c.pages.push(page);
    this.stats.pagesOpened++;
    return page;
  }

  _give(c, s) {
    if (--s.refs > 0) return;
    const page = s.page;
    page.free.push(s);
    // A further page nothing uses any more is emptied and kept for the next need; a second such page is closed. (The
    // first one, filled while loading, keeps its content.)
    if (page.free.length < page.slots || c.pages.indexOf(page) < 1) return;
    this.stats.slots -= page.free.length;
    for (const f of page.free.slice()) { c.slots.delete(f.key); page.clear(f); }
    if (c.pages.some((q, i) => i > 0 && q !== page && q.slots === 0)) { c.pages.splice(c.pages.indexOf(page), 1); page.close(); }
  }

  // ---------------------------------------------------------------- per frame

  /** Once per rendered view (the first batch drawn, shadow pass or scene): instances follow their vehicles. */
  _tick(r) {
    const f = r.info.render.frame;
    if (f === this._frame) return;
    this._frame = f;
    if (this._warm > 0 && --this._warm === 0) for (const c of this.classes.values()) for (const p of c.pages) p.mesh.visible = p.live > 0;
    // (a set gone through with for-of makes an object at every step)
    this.active.forEach(this._syncOne);
  }

  _sync(v) {
    const R = v._vb, root = v.visual.root, full = v.visual.full;
    const shown = root.visible;
    if (!shown && !R.shown) return;
    // A stand-in that has not moved, is as far, lit and coloured as it was, needs nothing (looked at in full four times
    // a second all the same, for what is not listed here).
    if (R.proxyOn && !R.live) {
      const vis = v.visual, c = vis.material.color, L = R.last || (R.last = new Float64Array(9).fill(NaN)), still = (++R.tick & 15) !== 0;
      const inside = (vis.interior && vis.interior.visible ? 1 : 0) + (vis.glass && vis.glass.visible ? 2 : 0) + (v._shadowOn ? 4 : 0) + (shown ? 8 : 0) + (full.visible ? 16 : 0);
      if (still && L[0] === root._mwV && L[1] === R.level && L[2] === inside && L[3] === c.r && L[4] === c.g && L[5] === c.b && L[6] === R.items.length && L[7] === R.gen) return;
      L[0] = root._mwV; L[1] = R.level; L[2] = inside; L[3] = c.r; L[4] = c.g; L[5] = c.b; L[6] = R.items.length; L[7] = R.gen;
    } else if (R.last) R.last[0] = NaN;
    R.shown = shown;
    for (const it of R.items) {
      const M = it.page.mesh, o = it.part;
      let on = shown && !it.self && (it.proxy ? R.proxyOn : true);
      // (a stand-in's glass and cabin stand for themselves while the model they belong to is out of the scene)
      if (on && o) for (let x = o; x !== root; x = x.parent) {
        if (!x) { R.stale = true; on = false; break; }
        if (!x.visible && !(it.proxy && x === full)) { on = false; break; }
      }
      if (on !== it.on) { it.on = on; it.page.on[it.inst] = on ? 1 : 0; }
      if (!on) continue;
      if (it.sub >= 0 && !it.rel) { o.getMatrixAt(it.sub, _m); it.page.setMatrix(it.inst, _m.premultiply(o.matrixWorld), it.box); }
      else {
        // (still-walk.js counts a node's new world matrices: none since the last look, nothing to compare)
        const src = !o || it.rel ? root : o;
        if (it.seen !== src._mwV || src._mwV === undefined) {
          it.seen = src._mwV;
          it.page.setMatrix(it.inst, it.rel && o ? _m.multiplyMatrices(root.matrixWorld, it.rel) : src.matrixWorld, it.box);
        }
      }
      it.page.level[it.inst] = R.level;
      it.page.cast[it.inst] = (o && !it.shade ? o.castShadow : v._shadowOn) ? 1 : 0;
      const c = it.mat.color;
      if (c && (c.r !== it.cr || c.g !== it.cg || c.b !== it.cb)) { it.cr = c.r; it.cg = c.g; it.cb = c.b; M.setColorAt(it.inst, c); }
      if (o && o.material !== it.mat) R.stale = true;     // (a lamp switched on: another material class)
    }
  }

  _rec(v) {
    if (!v._vb) v._vb = { live: false, shade: false, proxyOn: false, stale: false, shown: true, hull: null, items: [], level: 0, gen: 0, tick: v.id | 0, last: null };
    return v._vb;
  }

  /** One instance: a baked model (part null), or a part at its own matrix (sub: its place in an InstancedMesh). */
  _item(v, c, slot, part, sub, mat, proxy) {
    const page = slot.page, inst = page.instance(slot.gid, v);
    page.at[inst] = slot.at;
    const it = { c, slot, page, box: slot.box, inst, part, sub, mat, proxy, shade: false, self: false, /** shown (by _sync, once it has its matrix) */ on: false, /** @type {THREE.Matrix4|null} */ rel: null, seen: -1, cr: NaN, cg: NaN, cb: NaN };
    v._vb.items.push(it); v._vb.gen++;
    this.stats.items++;
    return it;
  }

  _part(v, o, proxy) {
    const c = this._class(o.material, o.renderOrder, o.receiveShadow), L = partLevels(o, v.visual);
    let it = null;
    for (let q = o.isInstancedMesh ? 0 : -1, n = o.isInstancedMesh ? o.count : 0; q < n; q++) {
      it = this._item(v, c, this._slot(c, L.geo, L.ranges), o, q, o.material, proxy);
      if (proxy) it.rel = placeIn(v.visual.root, o, q);
    }
    return it;
  }

  _drop(v, proxy) {
    const R = v._vb, keep = [];
    for (const it of R.items) {
      if (it.proxy !== proxy) { keep.push(it); continue; }
      it.page.drop(it.inst);
      this._give(it.c, it.slot);
      if (it.part) it.part.layers.mask = LAYER_ON;
      this.stats.items--;
    }
    R.items = keep;
    // (a part drawn beside the stand-in is, for a live vehicle, one of its own as well)
    if (proxy && R.live) for (const it of keep) if (it.part && !it.self) it.part.layers.mask = LAYER_OFF;
    if (keep.length) this.active.add(v); else this.active.delete(v);
  }

  // ---------------------------------------------------------------- stand-ins

  /**
   * Replaces a vehicle's stand-in: `groups` are geometries baked in the root's frame, each with the material it stands
   * for; `parts` are drawn at their own matrices with it (glass, the cabin behind it).
   * @param {any} v @param {{geo: THREE.BufferGeometry, ranges: {start: number, count: number}[], mat: THREE.Material}[]} groups @param {any[]} parts
   */
  *setProxy(v, groups, parts) {
    const R = this._rec(v);
    if (this._loading) {
      this._loading.push({ v, parts, groups: groups.map((G) => { const c = this._class(G.mat, 0, true, true); return { c, mat: G.mat, key: this._gather(c, pack(G.geo, c.vc, c.hdr, G.ranges)).key }; }) });
      return;
    }
    const packed = [];
    for (const G of groups) { const c = this._class(G.mat, 0, true, true); packed.push({ c, mat: G.mat, p: yield* packSteps(G.geo, c.vc, c.hdr, G.ranges) }); }
    // (from here in one go: the old stand-in out, the new one in; drawn from its parts it takes them back at once)
    this.detachShade(v);
    this.detachLive(v);
    this._drop(v, true);
    this._taking = v;
    for (const { c, mat, p } of packed) this._item(v, c, this._take(c, p.key) || this._place(c, p), null, -1, mat, true);
    for (const o of parts) this._part(v, o, true);
    this._taking = null;
    if (R.items.length) this.active.add(v);
  }

  /** How finely a vehicle is drawn (vehicle-lod.js). @param {any} v @param {number} dist to the camera, a scope's magnification taken off (m) */
  setDistance(v, dist) { const R = v._vb; if (R) R.level = levelAt(dist, VEHICLE_FROM, R.level); }

  /** Shows the stand-in (or hides it); the parts drawn with it leave their own passes. */
  showProxy(v, on) {
    if (on) this.detachShade(v);
    const R = this._rec(v);
    R.proxyOn = on;
    for (const it of R.items) if (it.proxy && it.part) it.part.layers.mask = on ? LAYER_OFF : LAYER_ON;
  }

  beginLoading() { this._loading = []; }

  _gather(c, p) {
    const G = c.gather || (c.gather = new Map());
    if (!G.has(p.key)) G.set(p.key, p);
    return G.get(p.key);
  }

  /** Behind the loading screen: buffers of the size of all the stand-ins and all the parts of these vehicles, filled. */
  endLoading(list) {
    const L = this._loading || [];
    this._loading = null;
    /** @type {Map<any, {geos: Map<string, import('./vehicle-lod.js').Levels>, m: number, n: number}>} the parts of each class by content (the keys are kept, the copies made again) */
    const parts = new Map();
    for (const v of list) v.visual.root.traverse((/** @type {any} */ o) => {
      if (!batchable(o)) return;
      const c = this._class(o.material, o.renderOrder, o.receiveShadow);
      let P = parts.get(c);
      if (!P) parts.set(c, P = { geos: new Map(), m: 0, n: 0 });
      const L = partLevels(o, v.visual), K = this._key(c, L.geo);
      if (!P.geos.has(K.key)) { P.geos.set(K.key, L); P.m += K.m; P.n += K.n; }
    });
    for (const [c, P] of parts) {
      this._open(c, Math.ceil(P.m * (1 + SPARE)) + 1, Math.ceil(P.n * (1 + SPARE)) + 3);
      for (const L of P.geos.values()) this._give(c, this._slot(c, L.geo, L.ranges));
    }
    for (const c of this.classes.values()) if (c.gather) {
      let m = 0, n = 0;
      for (const p of c.gather.values()) { m += p.m; n += p.n; }
      this._open(c, Math.ceil(m * (1 + SPARE)) + 1, Math.ceil(n * (1 + SPARE)) + 3);
      for (const p of c.gather.values()) this._give(c, this._place(c, p));
      // (stand-ins baked again over a long battle fill a second page: made now, not in the frame that first needs it)
      if (!c.mat.transparent) this._open(c, PAGE_MORE * OWN, PAGE_MORE);
      c.gather = null;
    }
    for (const { v, parts: beside, groups } of L) {
      for (const G of groups) this._item(v, G.c, this._take(G.c, G.key), null, -1, G.mat, true);
      for (const o of beside) this._part(v, o, true);
      this.active.add(v);
    }
    // (every page is taken through a few frames behind the menu, used or not: its buffers go to the GPU then, not in
    // the frame of the match that first needs them)
    this._warm = 4;
    loadedLevels();
    for (const [mat, receive, baked] of this.late) this.prepare(mat, 0, receive, baked);
    for (const M of this.meshes()) M.visible = true;
  }

  // ---------------------------------------------------------------- live parts

  isLive(v) { return !!v._vb && v._vb.live; }

  /** The vehicle's plain parts (and glass) leave the render passes and are drawn from the batches. */
  attachLive(v) {
    const R = this._rec(v), parts = [];
    if (R.live) return;
    this.detachShade(v);
    v.visual.root.traverse((/** @type {any} */ o) => { if (batchable(o)) parts.push(o); });
    this._taking = v;
    for (const o of parts) {
      const it = this._part(v, o, false);
      if (o === v.visual.hull) R.hull = it;
      o.layers.mask = LAYER_OFF;
    }
    this._taking = null;
    R.live = true; R.stale = false; R.shown = true;
    R.ver = v.visual.hull.geometry.attributes.position.version;
    this.active.add(v);
  }

  /** Back to the full scene graph (near the camera, or about to show its stand-in). */
  detachLive(v) {
    const R = v._vb;
    if (!R || !R.live) return;
    this._drop(v, false);
    R.live = false; R.hull = null;
  }

  hasShade(v) { return !!v._vb && v._vb.shade; }

  /** A vehicle drawn part by part: the shadows of its parts are thrown from the batches. */
  attachShade(v) {
    const R = this._rec(v), parts = [];
    if (R.shade || R.live || R.proxyOn) return;
    v.visual.root.traverse((/** @type {any} */ o) => { if (o.castShadow && batchable(o) && !o.material.transparent) parts.push(o); });
    this._taking = v;
    for (const o of parts) {
      const n = R.items.length;
      this._part(v, o, false);
      for (let i = n; i < R.items.length; i++) {
        const it = R.items[i], at = it.slot.at;
        it.shade = true; it.page.main[it.inst] = 0;
        if (at) it.page.at[it.inst] = [at[0], at[1]];     // (this near always the finest version)
      }
      o.castShadow = false;
    }
    this._taking = null;
    R.shade = true; R.stale = false; R.shown = true;
    R.ver = v.visual.hull.geometry.attributes.position.version;
    if (R.items.length) this.active.add(v);
  }

  /** The parts throw their own shadows again. */
  detachShade(v) {
    const R = v._vb;
    if (!R || !R.shade) return;
    const keep = [];
    for (const it of R.items) {
      if (!it.shade) { keep.push(it); continue; }
      it.page.drop(it.inst);
      this._give(it.c, it.slot);
      it.part.castShadow = v.visual.casters.includes(it.part) ? !!v._shadowOn : true;
      this.stats.items--;
    }
    R.items = keep; R.shade = false; R.gen++;
    if (!keep.length) this.active.delete(v);
  }

  /** Before rendering: a vehicle whose parts changed since is taken in again. */
  updateShade(v) {
    const R = v._vb;
    if (R.stale || v.visual.hull.geometry.attributes.position.version !== R.ver) { this.detachShade(v); this.attachShade(v); }
  }

  /** Before rendering: a vehicle whose parts changed is taken in again; treads that run are drawn by the hull itself. */
  updateLive(v, treads) {
    const R = v._vb;
    if (R.stale || v.visual.hull.geometry.attributes.position.version !== R.ver) { this.detachLive(v); this.attachLive(v); }
    const H = R.hull;
    if (H && H.self !== treads) { H.self = treads; H.part.layers.mask = treads ? LAYER_ON : LAYER_OFF; }
  }

  /** What the batches hold (debugging, tools). */
  report() {
    let verts = 0, corners = 0, used = 0, idle = 0, bytes = 0, pages = 0;
    for (const c of this.classes.values()) for (const p of c.pages) {
      pages++; verts += p.cap; corners += p.capN; used += p.space.used;
      for (const f of p.free) idle += f.piece.m;
      const A = p.mesh.geometry.attributes;
      for (const k of Object.keys(A)) bytes += A[k].array.byteLength;
      bytes += p.mesh.geometry.index.array.byteLength;
    }
    let live = 0, proxies = 0;
    for (const v of this.active) { if (v._vb.live) live++; if (v._vb.proxyOn) proxies++; }
    return { classes: this.classes.size, pages, verts, corners, used, idle, mb: +(bytes / 1048576).toFixed(1), live, proxies, ...this.stats };
  }
}

/**
 * The vehicles' batches, or null where they would not help (batch-space.js canBatch).
 */
export function createVehicleBatches(render, setup) {
  if (!canBatch(render)) return null;
  return new VehicleBatches(render.scene, setup);
}
