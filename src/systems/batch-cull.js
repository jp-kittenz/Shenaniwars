import { meter, CULL } from './frame-meter.js';
import * as THREE from 'three';

const _pv = new THREE.Matrix4(), _frustum = new THREE.Frustum(), _sphere = new THREE.Sphere();
/** The six planes of the view, four numbers each. */
const P = new Float64Array(24);
/**
 * What is smaller across than this many pixels of the picture is not drawn: it lies between the points where pixels are
 * looked at more often than on one, and where it does hit one, it is there one frame and gone the next. A far tank's roof
 * gun and hatches, a far ship's railings: tens of thousands of triangles.
 */
const LEAST_PX = 0.5;
const _size = new THREE.Vector4();
/** Pixels a metre at one metre's distance covers, for the pass at hand (0: draw everything). */
let focal = 0;
/** The height in pixels of what is drawn to now, for `cullBatch`. @param {any} r  the renderer @param {any} camera */
export function pixelsOf(r, camera) {
  const to = r.getRenderTarget();
  focal = camera.isPerspectiveCamera ? (to ? to.height : r.getDrawingBufferSize(_size).y) * 0.5 * camera.projectionMatrix.elements[5] : 0;
}
/** What is in sight, to be sorted. @type {{id: number, z: number, start: number, count: number}[]} */
const list = [], pool = /** @type {typeof list} */ ([]);
// (whole numbers back: a difference is a new object for every comparison)
const nearFirst = (a, b) => (a.z < b.z ? -1 : a.z > b.z ? 1 : 0), farFirst = (a, b) => (b.z < a.z ? -1 : b.z > a.z ? 1 : 0);

/**
 * What a batch holds, laid out to be looked through: its shown instances in order, their bounding spheres in the world and
 * where their models lie in the index. A batch is looked through once for the picture and once for every shadow map, and
 * most hold things that never move: worked out again only when a matrix, or what is shown, has changed. Spheres stand by
 * the instance's own number. A batch that notes which instances it moved (`mesh._moved`, a list of numbers) has only those
 * worked out again.
 * @typedef {{tex: any, version: number, size: number, n: number, cap: number, id: Int32Array, geo: Int32Array, start: Int32Array, count: Int32Array, ball: Float64Array, known: boolean}} Shown
 */

/** @param {any} mesh @returns {Shown} */
function layOut(mesh) {
  const I = mesh._instanceInfo, G = mesh._geometryInfo;
  let C = /** @type {Shown} */ (mesh._shown);
  if (!C || C.cap < I.length) {
    const cap = Math.max(16, I.length, mesh.maxInstanceCount);
    C = mesh._shown = { tex: null, version: -1, size: 0, n: 0, cap, id: new Int32Array(cap), geo: new Int32Array(cap), start: new Int32Array(cap), count: new Int32Array(cap), ball: new Float64Array(cap * 4), known: false };
  }
  let n = 0;
  for (let i = 0; i < I.length; i++) {
    const it = I[i];
    if (!it.visible || !it.active) continue;
    const g = G[it.geometryIndex];
    C.id[n] = i; C.geo[i] = it.geometryIndex; C.start[n] = g.start; C.count[n++] = g.count;
  }
  C.n = n; C.size = I.length; C.known = false;
  return C;
}

/** The sphere of one instance. @param {any} mesh @param {Shown} C @param {Float32Array} M @param {number} i */
function placeBall(mesh, C, M, i) {
  const g = mesh._geometryInfo[C.geo[i]], B = C.ball;
  if (!g.boundingSphere) mesh.getBoundingSphereAt(C.geo[i], _sphere);
  const c = g.boundingSphere.center, cx = c.x, cy = c.y, cz = c.z, o = i * 16, b = i * 4;
  const a0 = M[o], a1 = M[o + 1], a2 = M[o + 2], b0 = M[o + 4], b1 = M[o + 5], b2 = M[o + 6], c0 = M[o + 8], c1 = M[o + 9], c2 = M[o + 10];
  B[b] = a0 * cx + b0 * cy + c0 * cz + M[o + 12]; B[b + 1] = a1 * cx + b1 * cy + c1 * cz + M[o + 13]; B[b + 2] = a2 * cx + b2 * cy + c2 * cz + M[o + 14];
  B[b + 3] = -g.boundingSphere.radius * Math.sqrt(Math.max(a0 * a0 + a1 * a1 + a2 * a2, b0 * b0 + b1 * b1 + b2 * b2, c0 * c0 + c1 * c1 + c2 * c2));
}

/** @param {any} mesh @param {Shown} C @param {any} tex  the batch's matrices */
function placeBalls(mesh, C, tex) {
  const M = tex.image.data, moved = /** @type {number[]|undefined} */ (mesh._moved);
  if (moved && C.known && C.tex === tex) for (let k = 0; k < moved.length; k++) placeBall(mesh, C, M, moved[k]);
  else for (let k = 0; k < C.n; k++) placeBall(mesh, C, M, C.id[k]);
  if (moved) moved.length = 0;
  C.tex = tex; C.version = tex.version; C.known = true;
}

/**
 * Which instances of a BatchedMesh a pass draws: those shown and in sight of its camera. Does what three's own
 * `_updateDrawParameters` does, for batches that stand at the origin, at a fraction of the cost: spheres are kept from
 * pass to pass, and the list goes to the GPU only when it is not the one already there (three sends it with every
 * pass of every batch: some sixty small uploads a frame).
 * @param {any} mesh @param {THREE.Camera} camera @param {boolean} sort  the picture (a shadow does not care for the order)
 * @param {{at: (number[]|null)[], level: Uint8Array, least: number, cast: Uint8Array|null, on?: Uint8Array}} [pick]  per instance the versions
 *   of its model (first corner, corners, ...) and the one it is at, no finer than `least`; `cast`, `on`: only those both mark
 */
export function cullBatch(mesh, camera, sort, pick) {
  let C = /** @type {Shown} */ (mesh._shown);
  if (!C || mesh._visibilityChanged || C.size !== mesh._instanceInfo.length) C = layOut(mesh);
  const tex = mesh._indirectTexture, ids = tex.image.data, S = mesh._multiDrawStarts, N = mesh._multiDrawCounts, bytes = mesh.geometry.index.array.BYTES_PER_ELEMENT;
  const cast = pick ? pick.cast : null, on = pick && pick.on ? pick.on : null, cull = mesh.perObjectFrustumCulled, clear = mesh.material.transparent, e = camera.matrixWorld.elements;
  if (cull) planes(camera);
  if (cull || sort) { const T = mesh._matricesTexture; if (!C.known || C.version !== T.version || C.tex !== T) placeBalls(mesh, C, T); }
  const id = C.id, B = C.ball, f = focal / (LEAST_PX * 0.5), tiny = f * f;
  focal = 0;
  let changed = false, n = 0;
  list.length = 0;
  for (let k = 0; k < C.n; k++) {
    const i = id[k];
    if ((on !== null && on[i] === 0) || (cast !== null && cast[i] === 0)) continue;
    let z = 0;
    if (cull || sort) {
      const b = i * 4, x = B[b], y = B[b + 1], w = B[b + 2];
      if (cull) {
        const r = B[b + 3];
        if (P[0] * x + P[1] * y + P[2] * w + P[3] < r || P[4] * x + P[5] * y + P[6] * w + P[7] < r || P[8] * x + P[9] * y + P[10] * w + P[11] < r
          || P[12] * x + P[13] * y + P[14] * w + P[15] < r || P[16] * x + P[17] * y + P[18] * w + P[19] < r || P[20] * x + P[21] * y + P[22] * w + P[23] < r) continue;
      }
      if (tiny > 0) { const dx = x - e[12], dy = y - e[13], dz = w - e[14], r = B[b + 3]; if (r * r * tiny < dx * dx + dy * dy + dz * dz) continue; }
      if (sort) z = -(e[8] * (x - e[12]) + e[9] * (y - e[13]) + e[10] * (w - e[14]));
    }
    let start = C.start[k], count = C.count[k];
    const a = pick ? pick.at[i] : null;
    if (pick && a) { const q = Math.min(Math.max(pick.level[i], pick.least), a.length / 2 - 1) * 2; start = a[q]; count = a[q + 1]; }
    if (sort) {
      const q = pool[list.length] || (pool[list.length] = { id: 0, z: 0, start: 0, count: 0 });
      q.id = i; q.z = z; q.start = start; q.count = count;
      list.push(q);
      continue;
    }
    if (ids[n] !== i) { ids[n] = i; changed = true; }
    S[n] = start * bytes; N[n++] = count;
  }
  if (sort) {
    if (list.length > 1) list.sort(clear ? farFirst : nearFirst);
    for (; n < list.length; n++) {
      const q = list[n];
      if (ids[n] !== q.id) { ids[n] = q.id; changed = true; }
      S[n] = q.start * bytes; N[n] = q.count;
    }
  }
  // (a batch grown to hold more has a new list: version 0, never sent)
  if (changed || tex.version === 0) tex.needsUpdate = true;
  mesh._multiDrawCount = n; mesh._mergedDrawCount = 0; mesh._multiDrawBytesPerElement = bytes; mesh._visibilityChanged = false;
}

/** The view that P holds: its two matrices. */
const seen = new Float64Array(32).fill(NaN);

/** @param {THREE.Camera} camera */
function planes(camera) {
  const c = /** @type {any} */ (camera), A = c.projectionMatrix.elements, B = c.matrixWorldInverse.elements;
  // (every batch of a pass asks for the same view)
  let same = true;
  for (let i = 0; i < 16; i++) if (seen[i] !== A[i] || seen[i + 16] !== B[i]) { same = false; seen[i] = A[i]; seen[i + 16] = B[i]; }
  if (same) return;
  const F = _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse), c.coordinateSystem, c.reversedDepth).planes;
  for (let k = 0; k < 6; k++) { const p = F[k], o = k * 4; P[o] = p.normal.x; P[o + 1] = p.normal.y; P[o + 2] = p.normal.z; P[o + 3] = p.constant; }
}

/**
 * A batch at the origin whose passes are culled by cullBatch, sorted by `mesh.sortObjects`. @param {any} mesh
 * @param {(r: any) => void} [before]  called ahead of each pass
 */
export function quickBatch(mesh, before) {
  mesh.onBeforeRender = (r, _s, camera) => { const was = meter.on ? meter.to(CULL) : -1; if (before) before(r); pixelsOf(r, camera); cullBatch(mesh, camera, mesh.sortObjects); if (was >= 0) meter.to(was); };
  mesh.onBeforeShadow = (r, _o, _c, shadowCamera) => { const was = meter.on ? meter.to(CULL) : -1; if (before) before(r); cullBatch(mesh, shadowCamera, false); if (was >= 0) meter.to(was); };
}

/**
 * Small things (crates, barriers, lamp posts) cast a shadow only into the first shadow map, the one round the viewer: further
 * out theirs is a few pixels, for the price of a call and thousands of triangles in every map.
 * @param {any} mesh  a BatchedMesh or an InstancedMesh
 */
export function nearShadowOnly(mesh) {
  const before = mesh.onBeforeShadow, batch = !!mesh.isBatchedMesh; let whole = 0;
  mesh.onBeforeShadow = function (r, o, c, shadowCamera, ...rest) {
    const far = shadowCamera.userData.map > 0;
    if (batch) { if (far) { mesh._multiDrawCount = 0; mesh._mergedDrawCount = 0; } else before.call(this, r, o, c, shadowCamera, ...rest); return; }
    whole = mesh.count; if (far) mesh.count = 0;
  };
  if (!batch) mesh.onAfterShadow = () => { mesh.count = whole; };
}
