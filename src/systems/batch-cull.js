import * as THREE from 'three';

const _pv = new THREE.Matrix4(), _frustum = new THREE.Frustum(), _sphere = new THREE.Sphere();
/** The six planes of the view, four numbers each. */
const P = new Float64Array(24);
/** What is in sight, to be sorted. @type {{id: number, z: number, start: number, count: number}[]} */
const list = [], pool = /** @type {typeof list} */ ([]);
// (whole numbers back: a difference is a new object for every comparison)
const nearFirst = (a, b) => (a.z < b.z ? -1 : a.z > b.z ? 1 : 0), farFirst = (a, b) => (b.z < a.z ? -1 : b.z > a.z ? 1 : 0);

/**
 * Which instances of a BatchedMesh a pass draws: those shown and in sight of its camera. Does what three's own
 * `_updateDrawParameters` does, for batches that stand at the origin, at a third of the cost: matrices and spheres are
 * read where they lie, and the list goes to the GPU only when it is not the one already there (three sends it with every
 * pass of every batch: some sixty small uploads a frame).
 * @param {any} mesh @param {THREE.Camera} camera @param {boolean} sort  the picture (a shadow does not care for the order)
 * @param {{at: (number[]|null)[], level: Uint8Array, least: number, cast: Uint8Array|null}} [pick]  per instance the versions
 *   of its model (first corner, corners, ...) and the one it is at, no finer than `least`; `cast`: only those it marks
 */
export function cullBatch(mesh, camera, sort, pick) {
  const I = mesh._instanceInfo, G = mesh._geometryInfo, tex = mesh._indirectTexture, ids = tex.image.data, M = mesh._matricesTexture.image.data;
  const S = mesh._multiDrawStarts, N = mesh._multiDrawCounts, bytes = mesh.geometry.index.array.BYTES_PER_ELEMENT;
  const cast = pick ? pick.cast : null, cull = mesh.perObjectFrustumCulled, clear = mesh.material.transparent, e = camera.matrixWorld.elements;
  let ready = false, changed = false, n = 0;
  list.length = 0;
  for (let i = 0; i < I.length; i++) {
    const it = I[i];
    if (!it.visible || !it.active || (cast && !cast[i])) continue;
    const g = G[it.geometryIndex];
    let z = 0;
    if (cull || sort) {
      if (!ready) { ready = true; if (cull) planes(camera); }
      if (!g.boundingSphere) mesh.getBoundingSphereAt(it.geometryIndex, _sphere);
      const c = g.boundingSphere.center, o = i * 16, a0 = M[o], a1 = M[o + 1], a2 = M[o + 2], b0 = M[o + 4], b1 = M[o + 5], b2 = M[o + 6], c0 = M[o + 8], c1 = M[o + 9], c2 = M[o + 10];
      const x = a0 * c.x + b0 * c.y + c0 * c.z + M[o + 12], y = a1 * c.x + b1 * c.y + c1 * c.z + M[o + 13], w = a2 * c.x + b2 * c.y + c2 * c.z + M[o + 14];
      if (cull) {
        const r = -g.boundingSphere.radius * Math.sqrt(Math.max(a0 * a0 + a1 * a1 + a2 * a2, b0 * b0 + b1 * b1 + b2 * b2, c0 * c0 + c1 * c1 + c2 * c2));
        if (P[0] * x + P[1] * y + P[2] * w + P[3] < r || P[4] * x + P[5] * y + P[6] * w + P[7] < r || P[8] * x + P[9] * y + P[10] * w + P[11] < r
          || P[12] * x + P[13] * y + P[14] * w + P[15] < r || P[16] * x + P[17] * y + P[18] * w + P[19] < r || P[20] * x + P[21] * y + P[22] * w + P[23] < r) continue;
      }
      if (sort) z = -(e[8] * (x - e[12]) + e[9] * (y - e[13]) + e[10] * (w - e[14]));
    }
    let start = g.start, count = g.count;
    const a = pick ? pick.at[i] : null;
    if (pick && a) { const k = Math.min(Math.max(pick.level[i], pick.least), a.length / 2 - 1) * 2; start = a[k]; count = a[k + 1]; }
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
  mesh.onBeforeRender = (r, _s, camera) => { if (before) before(r); cullBatch(mesh, camera, mesh.sortObjects); };
  mesh.onBeforeShadow = (r, _o, _c, shadowCamera) => { if (before) before(r); cullBatch(mesh, shadowCamera, false); };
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
