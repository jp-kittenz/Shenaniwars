import * as THREE from 'three';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

/**
 * Simpler versions of a model, made from the model itself: triangles are collapsed as long as the shape stays within a
 * given distance (metres) of the original, so an outline moves by less than the picture can show at the distance the
 * version is for. Corners only ever take the place, colour and normal of a corner the original has there, the one that
 * faces most like the new triangle: hard edges stay hard, round parts stay round, and near and far are shaded alike.
 */

/** Resolves when the simplifier can be used. */
export const lodReady = MeshoptSimplifier.supported ? MeshoptSimplifier.ready.then(() => true, () => false) : Promise.resolve(false);
let ready = false;
lodReady.then((ok) => { ready = ok; });
export const lodAvailable = () => ready;

/**
 * @typedef {Object} LodSpec
 * @property {number} error  how far the shape may move (m); 0: the model as it is
 * @property {number} [tris]  stop at this many triangles
 * @property {number} [small]  loose pieces with no side longer than this are left out (m)
 * @property {number} [thin]  loose pieces thinner than this both ways are left out too (rails, wires) unless they stand
 *   taller than `mast`: at the distance this version is for they are a flicker, not a line
 * @property {number} [mast]
 */

const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _r = new THREE.Vector3();

/** Welds rows of three integers: `id` of each row 0.. in order of first appearance, `first` the row of each id. */
function weld(K, n) {
  let size = 1024;
  while (size < n * 1.6) size *= 2;
  const table = new Int32Array(size).fill(-1), id = new Uint32Array(n), first = new Uint32Array(n);
  let m = 0;
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const a = K[o], b = K[o + 1], c = K[o + 2];
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d);
    h = (h ^ (h >>> 15)) & (size - 1);
    for (;;) {
      const t = table[h];
      if (t < 0) { table[h] = m; first[m] = i; id[i] = m++; break; }
      const q = first[t] * 3;
      if (K[q] === a && K[q + 1] === b && K[q + 2] === c) { id[i] = t; break; }
      h = (h + 1) & (size - 1);
    }
  }
  return { id, m, first };
}

/** An attribute as plain numbers, three to a vertex. */
function plain(A) {
  if (!A.isInterleavedBufferAttribute && !A.normalized && A.itemSize === 3) return A.array;
  const a = new Float32Array(A.count * 3);
  if (!A.isInterleavedBufferAttribute && A.array instanceof Uint8Array && A.itemSize === 3) for (let i = 0; i < a.length; i++) a[i] = A.array[i] / 255;
  else for (let i = 0; i < A.count; i++) { a[i * 3] = A.getX(i); a[i * 3 + 1] = A.getY(i); a[i * 3 + 2] = A.getZ(i); }
  return a;
}

/**
 * Versions of a geometry, each a list of its own vertices per corner; bit 31 set: the corner takes the normal of its
 * triangle (no vertex there faces that way).
 * @param {THREE.BufferGeometry} geo @param {LodSpec[]} specs finest first @returns {Uint32Array[]}
 */
export function reduce(geo, specs) {
  const ix = geo.index ? geo.index.array : null, n = ix ? ix.length : geo.attributes.position.count;
  const src = new Uint32Array(n);
  for (let i = 0; i < n; i++) src[i] = ix ? ix[i] : i;
  if (!ready || n < 36) return specs.map(() => src);
  const P = plain(geo.attributes.position), N = plain(geo.attributes.normal), C = geo.attributes.color ? plain(geo.attributes.color) : null;
  // places (0.2 mm) and places of one colour
  const K = new Int32Array(n * 3);
  for (let i = 0, o = 0; i < n; i++, o += 3) { const v = src[i] * 3; K[o] = Math.round(P[v] * 5000); K[o + 1] = Math.round(P[v + 1] * 5000); K[o + 2] = Math.round(P[v + 2] * 5000); }
  const place = weld(K, n);
  for (let i = 0, o = 0; i < n; i++, o += 3) { const v = src[i] * 3; K[o] = place.id[i]; K[o + 1] = C ? (C[v] * 255 + 0.5 | 0) << 16 ^ (C[v + 1] * 255 + 0.5 | 0) << 8 ^ (C[v + 2] * 255 + 0.5 | 0) : 0; K[o + 2] = 0; }
  const tone = weld(K, n);
  const pos = new Float32Array(tone.m * 3);
  for (let k = 0; k < tone.m; k++) { const v = src[tone.first[k]] * 3; pos[k * 3] = P[v]; pos[k * 3 + 1] = P[v + 1]; pos[k * 3 + 2] = P[v + 2]; }
  // the corners at each welded vertex (their normals to choose from)
  const head = new Int32Array(tone.m).fill(-1), next = new Int32Array(n);
  for (let i = n - 1; i >= 0; i--) { next[i] = head[tone.id[i]]; head[tone.id[i]] = i; }
  let cur = new Uint32Array(n), m = 0;
  for (let i = 0; i < n; i += 3) {
    const a = tone.id[i], b = tone.id[i + 1], c = tone.id[i + 2];
    if (place.id[i] === place.id[i + 1] || place.id[i + 1] === place.id[i + 2] || place.id[i] === place.id[i + 2]) continue;
    cur[m++] = a; cur[m++] = b; cur[m++] = c;
  }
  cur = cur.slice(0, m);
  const pieces = specs.some((s) => s.small || s.thin) ? looseParts(cur, tone, place, pos) : null;
  // (each made from the one before: its error comes on top)
  return specs.map((s) => {
    if (!s.error) return src;
    let idx = cur;
    if (pieces) {
      let k = 0;
      const kept = new Uint32Array(idx.length);
      for (let i = 0; i < idx.length; i += 3) if (keep(pieces.box, pieces.of[idx[i]], s)) { kept[k++] = idx[i]; kept[k++] = idx[i + 1]; kept[k++] = idx[i + 2]; }
      idx = kept.slice(0, k);
    }
    if (idx.length) idx = MeshoptSimplifier.simplify(idx, pos, 3, (s.tris || 0) * 3, s.error, ['ErrorAbsolute', 'Prune'])[0];
    cur = idx;
    const out = new Uint32Array(idx.length);
    for (let i = 0; i < idx.length; i += 3) {
      _p.fromArray(pos, idx[i] * 3); _q.fromArray(pos, idx[i + 1] * 3).sub(_p); _r.fromArray(pos, idx[i + 2] * 3).sub(_p);
      _q.cross(_r).normalize();
      for (let k = 0; k < 3; k++) {
        let best = -2, pick = 0;
        for (let c = head[idx[i + k]]; c >= 0; c = next[c]) {
          const v = src[c], w = v * 3, d = N[w] * _q.x + N[w + 1] * _q.y + N[w + 2] * _q.z;
          if (d > best) { best = d; pick = v; }
        }
        out[i + k] = best < 0.6 ? (pick | 0x80000000) >>> 0 : pick;
      }
    }
    return out;
  });
}

function keep(box, b, s) {
  const o = b * 6, x = box[o + 3] - box[o], y = box[o + 4] - box[o + 1], z = box[o + 5] - box[o + 2];
  const long = Math.max(x, y, z), short = Math.min(x, y, z), mid = x + y + z - long - short;
  if (s.small && long < s.small) return false;
  return !(s.thin && mid < s.thin && !(y === long && y > (s.mast ?? 3)));
}

/** Pieces that touch nothing else, with their boxes. */
function looseParts(idx, tone, place, pos) {
  const up = new Int32Array(tone.m).map((_, i) => i), at = new Int32Array(place.m).fill(-1);
  const root = (a) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  const join = (a, b) => { a = root(a); b = root(b); if (a !== b) up[b] = a; };
  for (let k = 0; k < tone.m; k++) { const p = place.id[tone.first[k]]; if (at[p] < 0) at[p] = k; else join(at[p], k); }
  for (let i = 0; i < idx.length; i += 3) { join(idx[i], idx[i + 1]); join(idx[i], idx[i + 2]); }
  const of = new Int32Array(tone.m), box = new Float32Array(tone.m * 6);
  for (let k = 0; k < tone.m; k++) { box.fill(1e9, k * 6, k * 6 + 3); box.fill(-1e9, k * 6 + 3, k * 6 + 6); }
  for (let k = 0; k < tone.m; k++) {
    const r = of[k] = root(k), o = r * 6;
    for (let a = 0; a < 3; a++) { const x = pos[k * 3 + a]; if (x < box[o + a]) box[o + a] = x; if (x > box[o + 3 + a]) box[o + 3 + a] = x; }
  }
  return { of, box };
}

/**
 * The versions as one geometry without index, one after the other, with every attribute of the original.
 * @param {THREE.BufferGeometry} geo @param {Uint32Array[]} lists @returns {{geo: THREE.BufferGeometry, ranges: {start: number, count: number}[]}}
 */
export function build(geo, lists) {
  const n = lists.reduce((s, l) => s + l.length, 0), out = new THREE.BufferGeometry(), ranges = [];
  for (const name of Object.keys(geo.attributes)) {
    const A = /** @type {any} */ (geo.attributes[name]), w = A.itemSize, T = A.isInterleavedBufferAttribute || A.normalized && !(A.array instanceof Uint8Array) ? Float32Array : A.array.constructor;
    const raw = !A.isInterleavedBufferAttribute, a = new T(n * w);
    let o = 0;
    for (const l of lists) for (let i = 0; i < l.length; i++) { const v = l[i] & 0x7fffffff; for (let k = 0; k < w; k++) a[o++] = raw ? A.array[v * w + k] : A.getComponent(v, k); }
    out.setAttribute(name, new THREE.BufferAttribute(a, w, raw ? A.normalized : false));
  }
  const P = out.attributes.position, N = out.attributes.normal;
  let o = 0;
  for (const l of lists) {
    ranges.push({ start: o, count: l.length });
    for (let i = 0; i < l.length; i++) {
      if (!(l[i] & 0x80000000)) continue;
      const t = o + i - i % 3;
      _p.fromBufferAttribute(P, t); _q.fromBufferAttribute(P, t + 1).sub(_p); _r.fromBufferAttribute(P, t + 2).sub(_p); _q.cross(_r).normalize();
      N.setXYZ(o + i, _q.x, _q.y, _q.z);
    }
    o += l.length;
  }
  return { geo: out, ranges };
}

/**
 * A plain wheel in place of a modelled one (its axle along x): the outline of the original across its width, and on
 * each side rings of the colour, depth and slope the original shows there. Tread lugs, bolts and spokes are too fine to
 * be made out from where it is used.
 * @param {THREE.BufferGeometry} geo @param {number} seg sides @param {number[]} rings  outer edge of each ring as a share of the radius, 1 last
 */
export function plainWheel(geo, seg, rings) {
  const P = geo.attributes.position, C = geo.attributes.color, ix = geo.index, n = ix ? ix.count : P.count, at = (i) => (ix ? ix.getX(i) : i), F = plain(P);
  let R = 0, x0 = 1e9, x1 = -1e9;
  for (let i = 0; i < P.count; i++) { const x = P.getX(i); R = Math.max(R, Math.hypot(P.getY(i), P.getZ(i))); x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
  // what is seen looking along the axle from side s at (y, z): how far out, and its colour
  const see = (s, y, z) => {
    let best = -1e9, tri = -1;
    for (let i = 0; i < n; i += 3) {
      const a = at(i), b = at(i + 1), c = at(i + 2), ay = F[a * 3 + 1] - y, az = F[a * 3 + 2] - z, by = F[b * 3 + 1] - y, bz = F[b * 3 + 2] - z, cy = F[c * 3 + 1] - y, cz = F[c * 3 + 2] - z;
      if (ay > 0 && by > 0 && cy > 0 || ay < 0 && by < 0 && cy < 0) continue;
      const u = by * cz - bz * cy, v = cy * az - cz * ay, w = ay * bz - az * by, d = u + v + w;
      if (!d || !((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0))) continue;
      const x = s * (P.getX(a) * u + P.getX(b) * v + P.getX(c) * w) / d;
      if (x > best) { best = x; tri = a; }
    }
    return tri < 0 ? null : { x: best, tri };
  };
  const pos = [], nor = [], col = [], TURNS = 9;
  // (the tyre's own radius: the corners of its sides stand out past the tread of a wheel with few sides)
  const corner = (x, r, k, c, nx, nr) => {
    const a = (k / seg) * Math.PI * 2, cy = Math.cos(a), cz = Math.sin(a);
    pos.push(x, r * cy, r * cz); nor.push(nx, nr * cy, nr * cz); col.push(c[0], c[1], c[2]);
  };
  const shoulder = [];
  for (const s of [1, -1]) {
    let last = null, r0 = 0;
    for (const [q, e] of rings.entries()) {
      const r1 = R * e, c = [0, 0, 0];
      let x = 0, hits = 0;
      for (let k = 0; k < TURNS; k++) {
        const a = (k + 0.37) / TURNS * Math.PI * 2, mid = r0 + (r1 - r0) * (0.2 + (k % 3) * 0.3), h = see(s, Math.cos(a) * mid, Math.sin(a) * mid);
        if (!h) continue;
        hits++; x += h.x;
        if (C) { c[0] += C.getX(h.tri); c[1] += C.getY(h.tri); c[2] += C.getZ(h.tri); } else c[0]++, c[1]++, c[2]++;
      }
      if (hits) { x /= hits; for (let k = 0; k < 3; k++) c[k] /= hits; } else x = last ? last.x : s > 0 ? x1 : -x0;
      const xi = last ? last.x : x, len = Math.hypot(x - xi, r1 - r0) || 1, nx = s * (r1 - r0) / len, nr = (xi - x) / len;
      for (let k = 0; k < seg; k++) {
        const quad = q === 0 ? [[x, 0, k], [x, r1, k], [x, r1, k + 1]] : [[xi, r0, k], [x, r1, k], [x, r1, k + 1], [xi, r0, k], [x, r1, k + 1], [xi, r0, k + 1]];
        for (let i = 0; i < quad.length; i += 3) for (const j of s > 0 ? [0, 1, 2] : [0, 2, 1]) { const [X, r, K] = quad[i + j]; corner(s * X, r, K, c, nx, nr); }
      }
      last = { x, c }; r0 = r1;
    }
    shoulder.push(/** @type {any} */ (last));
  }
  const [o, i] = shoulder, c = o.c;
  for (let k = 0; k < seg; k++) for (const [x, K] of [[o.x, k], [-i.x, k], [-i.x, k + 1], [o.x, k], [-i.x, k + 1], [o.x, k + 1]]) corner(x, R, K, c, 0, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  if (C) g.setAttribute('color', new THREE.BufferAttribute(C.array instanceof Uint8Array ? Uint8Array.from(col, (x) => Math.round(x * 255)) : new Float32Array(col), 3, C.normalized));
  return g;
}

/**
 * The same geometry with equal corners shared; `small`: normals in bytes and colours in 16 bits as well (about a third of
 * the memory in all).
 * @param {THREE.BufferGeometry} geo @param {boolean} [small]
 */
export function compact(geo, small = true) {
  const ix = geo.index ? geo.index.array : null, n = ix ? ix.length : geo.attributes.position.count;
  const P = plain(geo.attributes.position), N = plain(geo.attributes.normal), C = geo.attributes.color ? plain(geo.attributes.color) : null;
  if (Object.keys(geo.attributes).length > (C ? 3 : 2) || !n) return geo;
  let top = 0;
  if (C) for (let i = 0; i < C.length; i++) if (C[i] > top) top = C[i];
  if (top > 1 && small) return geo;              // (colours past 1 glow: left as they are)
  const f = new Float32Array(3), bits = new Int32Array(f.buffer), K = new Int32Array(n * 3);
  for (let i = 0, o = 0; i < n; i++, o += 3) { const v = (ix ? ix[i] : i) * 3; f[0] = P[v]; f[1] = P[v + 1]; f[2] = P[v + 2]; K[o] = bits[0]; K[o + 1] = bits[1]; K[o + 2] = bits[2]; }
  const place = weld(K, n), nor = (x) => Math.round(Math.max(-1, Math.min(1, x)) * 127);
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const v = (ix ? ix[i] : i) * 3;
    K[o] = place.id[i];
    K[o + 1] = (nor(N[v]) & 255) << 24 | (nor(N[v + 1]) & 255) << 16 | (nor(N[v + 2]) & 255) << 8 | (C ? Math.round(C[v] * 65535) & 255 : 0);
    K[o + 2] = C ? (Math.round(C[v] * 65535) >> 8) << 24 ^ Math.round(C[v + 1] * 65535) << 12 ^ Math.round(C[v + 2] * 65535) : 0;
  }
  const { id, m, first } = weld(K, n);
  if (!small) {
    const g = new THREE.BufferGeometry();
    for (const name of Object.keys(geo.attributes)) {
      const A = geo.attributes[name], a = new Float32Array(m * 3), from = name === 'position' ? P : name === 'normal' ? N : /** @type {any} */ (C);
      for (let k = 0; k < m; k++) { const v = (ix ? ix[first[k]] : first[k]) * 3; a[k * 3] = from[v]; a[k * 3 + 1] = from[v + 1]; a[k * 3 + 2] = from[v + 2]; }
      g.setAttribute(name, new THREE.BufferAttribute(a, 3));
    }
    g.setIndex(new THREE.BufferAttribute(m > 65535 ? id : new Uint16Array(id), 1));
    return g;
  }
  const pos = new Float32Array(m * 3), no = new Int8Array(m * 4), co = C ? new Uint16Array(m * 4) : null;
  for (let k = 0; k < m; k++) {
    const v = (ix ? ix[first[k]] : first[k]) * 3;
    for (let a = 0; a < 3; a++) { pos[k * 3 + a] = P[v + a]; no[k * 4 + a] = nor(N[v + a]); if (co && C) co[k * 4 + a] = Math.round(C[v + a] * 65535); }
    if (co) co[k * 4 + 3] = 65535;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(no, 4, true));
  // (three to a vertex with a gap: a colour of four parts would switch the material to vertex alpha)
  if (co) g.setAttribute('color', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(co, 4), 3, 0, true));
  g.setIndex(new THREE.BufferAttribute(m > 65535 ? id : new Uint16Array(id), 1));
  return g;
}

/**
 * A geometry holding itself and its versions one after the other, and where each lies in the index.
 * @param {THREE.BufferGeometry} geo @param {LodSpec[]} specs
 */
export function stack(geo, specs) {
  const n = geo.index ? geo.index.count : geo.attributes.position.count, all = new Uint32Array(n);
  for (let i = 0; i < n; i++) all[i] = geo.index ? geo.index.getX(i) : i;
  const S = build(geo, [all, ...reduce(geo, specs)]);
  return { geo: compact(S.geo), ranges: S.ranges };
}

/**
 * A mesh drawing one of the versions stacked in its geometry (which other meshes may share): `mesh.userData.level`,
 * in shadow maps no finer than the first simpler one.
 * @param {THREE.Mesh} mesh @param {{start: number, count: number}[]} ranges
 */
export function drawLevel(mesh, ranges) {
  const U = mesh.userData, last = ranges.length - 1;
  U.level = 0; U.ranges = ranges;
  const use = (geometry, level) => { const r = ranges[Math.min(level, last)]; geometry.drawRange.start = r.start; geometry.drawRange.count = r.count; };
  mesh.onBeforeRender = (_r, _s, _c, geometry) => use(geometry, U.level);
  mesh.onBeforeShadow = (_r, _o, _c, _sc, geometry) => use(geometry, Math.max(1, U.level));
  return mesh;
}

/** The level for a distance: `from[k]` is where level k + 1 begins; it holds until the distance is a tenth inside again. */
export function levelAt(dist, from, was) {
  let k = 0;
  while (k < from.length && dist > from[k] * (k < was ? 0.9 : 1)) k++;
  return k;
}
