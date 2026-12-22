import * as THREE from 'three';

/**
 * The trees of the island: oaks, birches and pines as opaque, vertex-coloured low-poly models, near and far.
 *
 * Bark is faceted (a normal to a face). Leaves are lit as one crown: a normal is mostly the way out from the middle of
 * the whole crown and only partly that of its own clump, so light goes round a tree and not round every ball of it.
 * The dark of the crown's inside and undersides and the lighter tips are baked into the colours.
 * The far model is built by the same code from fewer clumps: outline, shades and light follow the near one.
 */

/**
 * How a species stands up to wind, blasts and bumpers.
 * lean: how far it gives (1 supple, 0 not at all); sway: metres its top moves in the wind; breaks: momentum (kg m/s) of
 * a vehicle that snaps one of scale 1; trunk: radius at the foot; H: height; crown: middle and half sizes of its leaves.
 */
export const SPECIES = {
  tree: { name: 'pine', lean: 0.6, sway: 0.2, breaks: 42000, trunk: 0.24, H: 7.5, crown: [4.5, 2.05, 2.9], stump: [0.105, 0.07, 0.045] },
  oak: { name: 'oak', lean: 0.3, sway: 0.11, breaks: 70000, trunk: 0.33, H: 6.75, crown: [4.55, 2.95, 1.95], stump: [0.115, 0.08, 0.055] },
  birch: { name: 'birch', lean: 1, sway: 0.27, breaks: 9500, trunk: 0.17, H: 7.6, crown: [4.9, 1.7, 2.6], stump: [0.56, 0.52, 0.44] },
};
/** In the order of the shader's tables. */
export const KINDS = ['tree', 'oak', 'birch'];

/** Shares of the crown's and of a clump's own normal. */
const CROWN = 0.7, OWN = 0.3;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color();
const lin = (hex) => { _c.setHex(hex); return [_c.r, _c.g, _c.b]; };
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** A fixed random number for `i`: every start of the game builds the same trees. */
const rnd = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

/** Triangles with a normal, a colour and wind weights (bend, flutter, phase, clump) to each corner. */
class Shape {
  /** @param {number} H the height at which a tree bends fully */
  constructor(H) { this.H = H; this.pos = []; this.nrm = []; this.col = []; this.wind = []; }

  vert(p, n, c, flutter = 0, phase = 0, clump = 0) {
    this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]); this.col.push(c[0], c[1], c[2]);
    this.wind.push(Math.pow(clamp01(p[1] / this.H), 1.7), flutter, phase, clump);
  }

  get tris() { return this.pos.length / 9; }

  /** Corners alike in place, normal, colour and weights are stored once. */
  geometry() {
    const n = this.pos.length / 3, seen = new Map(), index = [], P = [], N = [], C = [], W = [];
    for (let i = 0; i < n; i++) {
      const nn = [0, 1, 2].map((k) => Math.round(this.nrm[i * 3 + k] * 127)), c = [0, 1, 2].map((k) => Math.round(clamp01(this.col[i * 3 + k]) * 65535));
      const w = [0, 1, 2, 3].map((k) => Math.round(clamp01(this.wind[i * 4 + k]) * 255)), p = [0, 1, 2].map((k) => this.pos[i * 3 + k]);
      const key = [...p.map((v) => Math.round(v * 4096)), ...nn, ...c, ...w].join();
      let at = seen.get(key);
      if (at === undefined) { seen.set(key, at = P.length / 3); P.push(...p); N.push(...nn, 0); C.push(...c, 65535); W.push(...w); }
      index.push(at);
    }
    return { P: new Float32Array(P), N: new Int8Array(N), C: new Uint16Array(C), W: new Uint8Array(W), index: new Uint16Array(index) };
  }
}

const faceNormal = (a, b, c) => { _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _b.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]); _n.crossVectors(_a, _b).normalize(); return [_n.x, _n.y, _n.z]; };

/** A trunk or bough along `path` ([x, y, z, radius] …): flat sides, no caps but a point or the leaves over its end. */
function limb(S, path, sides, shade, turn = 0) {
  const rings = path.map((p, i) => {
    const q = path[Math.min(i + 1, path.length - 1)], o = path[Math.max(i - 1, 0)];
    const d = new THREE.Vector3(q[0] - o[0], q[1] - o[1], q[2] - o[2]).normalize(), u = new THREE.Vector3(0, 0, 1).cross(d).normalize(), v = new THREE.Vector3().crossVectors(d, u);
    return Array.from({ length: sides }, (_, k) => {
      const a = turn + k / sides * Math.PI * 2, c = Math.cos(a) * p[3], s = Math.sin(a) * p[3];
      return [p[0] + u.x * c + v.x * s, p[1] + u.y * c + v.y * s, p[2] + u.z * c + v.z * s];
    });
  });
  for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < sides; k++) {
    const a = rings[i][k], b = rings[i][(k + 1) % sides], c = rings[i + 1][(k + 1) % sides], d = rings[i + 1][k];
    let n = faceNormal(a, d, c);
    const out = (a[0] + c[0]) / 2 - (path[i][0] + path[i + 1][0]) / 2, oz = (a[2] + c[2]) / 2 - (path[i][2] + path[i + 1][2]) / 2, oy = (a[1] + c[1]) / 2 - (path[i][1] + path[i + 1][1]) / 2;
    const flip = n[0] * out + n[1] * oy + n[2] * oz < 0;
    if (flip) n = [-n[0], -n[1], -n[2]];
    const put = (p) => S.vert(p, n, shade(p, k, i));
    const T = path[i + 1][3] < 0.012 ? [[a, d, b]] : [[a, d, c], [a, c, b]];
    for (const t of T) for (const p of flip ? [t[0], t[2], t[1]] : t) put(p);
  }
}

/** The normal of a leaf corner at `p`: out of the whole crown (a little upward), with its own clump's `own` in it. */
function leafNormal(p, own, crown) {
  const x = p[0] / crown[1], y = (p[1] - crown[0]) / crown[2] + 0.35, z = p[2] / crown[1], l = 1 / (Math.hypot(x, y, z) || 1);
  const a = [x * l * CROWN + own[0] * OWN, y * l * CROWN + own[1] * OWN, z * l * CROWN + own[2] * OWN], m = 1 / (Math.hypot(...a) || 1);
  return [a[0] * m, a[1] * m, a[2] * m];
}

/** How much sky a leaf corner sees, 0 deep inside or below, 1 at the outer top. */
function open(p, own, crown) {
  const out = Math.hypot(p[0] / crown[1], (p[1] - crown[0]) / crown[2], p[2] / crown[1]), h = clamp01((p[1] - crown[0] + crown[2]) / (2 * crown[2]));
  return clamp01(0.42 * smooth(0.25, 1.02, out) + 0.34 * h + 0.24 * (own[1] * 0.5 + 0.5));
}

/** A clump of the distance: eight sides, leaning over, so that it stands neither on a point nor on a face. */
const OCT = (() => { const g = new THREE.OctahedronGeometry(1, 0).applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.52, 0, 0.34))).attributes.position; return Array.from({ length: g.count }, (_, i) => [g.getX(i), g.getY(i), g.getZ(i)]); })();
const ICO = (() => { const g = new THREE.IcosahedronGeometry(1, 0).attributes.position; return Array.from({ length: g.count }, (_, i) => [g.getX(i), g.getY(i), g.getZ(i)]); })();

/**
 * Clumps of leaves ([x, y, z, half width, half height, turn]): uneven, flattened, each a shade of its own. What lies inside another
 * clump is left out.
 */
function leaves(S, clumps, crown, [deep, mid, tip], seed, ball = ICO) {
  const place = (q, i, p) => {
    const j = rnd(seed + i * 31 + Math.round(p[0] * 3.1 + p[1] * 7.3 + p[2] * 13.7) * 1.7), r = 0.84 + 0.32 * j, c = Math.cos(q[5]), s = Math.sin(q[5]);
    // (flat underneath, like a cushion: the boughs hold the leaves up to the light)
    const y = p[1] < 0 ? p[1] * 0.72 : p[1];
    return [q[0] + (p[0] * c + p[2] * s) * q[3] * r, q[1] + y * q[4] * r, q[2] + (p[2] * c - p[0] * s) * q[3] * r * 0.94];
  };
  const inside = (p, i) => clumps.some((q, k) => k !== i && Math.hypot((p[0] - q[0]) / q[3], (p[1] - q[1]) / q[4] * (p[1] < q[1] ? 1.35 : 1), (p[2] - q[2]) / q[3]) < 0.8);
  clumps.forEach((q, i) => {
    const hue = rnd(seed + i * 7.7), phase = rnd(seed + i * 3.3);
    for (let t = 0; t < ball.length; t += 3) {
      const T = [0, 1, 2].map((k) => place(q, i, ball[t + k]));
      if (T.every((p) => inside(p, i))) continue;
      const f = faceNormal(...T);
      T.forEach((p) => {
        const o = open(p, f, crown), out = Math.hypot(p[0], p[2]) / crown[1];
        let c = o < 0.5 ? mix(deep, mid, o * 2) : mix(mid, tip, o * 2 - 1);
        c = c.map((v) => v * (0.9 + 0.2 * hue));
        S.vert(p, leafNormal(p, f, crown), c, 0.35 + 0.65 * clamp01(out), phase, 0.45 + 0.55 * clamp01(out));
      });
    }
  });
}

const bark = (a, b, H) => (p, k, i) => mix(a, b, rnd(k * 5.1 + i * 2.3 + 0.7)).map((v) => v * (0.72 + 0.28 * smooth(0, 0.7, p[1])) * (1 - 0.5 * smooth(H * 0.42, H * 0.72, p[1])));

const OAK = [lin(0x24391d), lin(0x47682c), lin(0x7d9440)], BIRCH = [lin(0x3a5526), lin(0x6b8c37), lin(0xaebd5c)];

function oak(far) {
  const K = SPECIES.oak, S = new Shape(K.H), shade = bark(lin(0x5b4634), lin(0x6e5642), K.H);
  if (far) {
    limb(S, [[0.02, -0.25, 0, 0.38], [0.06, 3.9, 0, 0.17]], 3, shade, 0.3);
    leaves(S, [[0.1, 5.32, -0.1, 1.82, 1.42, 0.4], [1.5, 4.6, 0.35, 1.62, 1.26, 1.9], [-1.4, 4.62, 0.35, 1.68, 1.28, 3.1], [0.3, 4.45, -1.35, 1.62, 1.2, 5.2], [0.35, 4.3, 1.4, 1.46, 1.05, 2.6]], K.crown, OAK, 11, OCT);
    return S;
  }
  limb(S, [[0, -0.25, 0, 0.42], [0.04, 0.55, 0.02, 0.29], [0.13, 1.75, -0.05, 0.225], [0.05, 2.75, 0.03, 0.19]], 5, shade, 0.3);
  // three boughs from the fork, out and up into the leaves
  limb(S, [[0.05, 2.62, 0.03, 0.16], [0.95, 3.65, 0.42, 0.105], [1.55, 4.5, 0.7, 0.01]], 4, shade);
  limb(S, [[0.05, 2.55, 0.03, 0.155], [-0.85, 3.45, 0.62, 0.1], [-1.45, 4.35, 0.98, 0.01]], 4, shade);
  limb(S, [[0.05, 2.68, 0.03, 0.17], [-0.05, 3.7, -0.72, 0.115], [0.12, 4.9, -0.95, 0.01]], 4, shade);
  leaves(S, [[0.1, 5.4, -0.1, 1.62, 1.12, 0.4], [1.58, 4.7, 0.6, 1.34, 0.98, 1.9], [-1.46, 4.55, 0.92, 1.4, 1.0, 3.1], [0.35, 4.5, -1.56, 1.38, 0.96, 5.2],
    [-1.4, 4.9, -0.82, 1.16, 0.86, 0.9], [0.4, 4.25, 1.62, 1.14, 0.8, 2.6], [1.6, 4.08, -0.8, 0.96, 0.68, 4.3]], K.crown, OAK, 11);
  return S;
}

function birch(far) {
  const K = SPECIES.birch, S = new Shape(K.H), pale = lin(0xd9d1bf), dark = lin(0x4a443c);
  const shade = (p, k, i) => { const c = (k * 3 + i * 5) % 7 === 0 ? mix(pale, dark, 0.65) : mix(pale, dark, 0.1 * rnd(k + i * 9)); return c.map((v) => v * (0.62 + 0.38 * smooth(0, 0.6, p[1])) * (1 - 0.35 * smooth(3, 5.5, p[1]))); };
  if (far) {
    limb(S, [[0.04, -0.25, 0.02, 0.19], [0.12, 5, 0, 0.08]], 3, shade, 0.2);
    leaves(S, [[0.02, 6.5, 0.02, 1.0, 1.36, 0.2], [0.5, 5.4, 0.1, 1.12, 1.26, 1.2], [-0.5, 5.12, 0.1, 1.12, 1.28, 2.2], [0.45, 4.2, 0.3, 0.98, 1.02, 4.1], [-0.5, 4.1, -0.3, 0.92, 0.98, 5.5]], K.crown, BIRCH, 47, OCT);
    return S;
  }
  limb(S, [[0, -0.25, 0, 0.2], [0.05, 0.6, 0.03, 0.15], [0.2, 2.1, 0.06, 0.12], [0.16, 3.7, -0.04, 0.09], [-0.03, 5.5, -0.02, 0.05], [0, 6.6, 0, 0.01]], 5, shade, 0.2);
  limb(S, [[0.19, 2.55, 0.04, 0.065], [0.85, 3.75, 0.3, 0.01]], 3, shade);
  limb(S, [[0.17, 3.1, 0.01, 0.06], [-0.62, 4.3, 0.4, 0.01]], 3, shade);
  limb(S, [[0.14, 3.6, -0.03, 0.05], [0.25, 4.9, -0.75, 0.01]], 3, shade);
  leaves(S, [[0.02, 6.6, 0.02, 0.86, 1.08, 0.2], [0.6, 5.5, 0.3, 0.95, 1.0, 1.2], [-0.6, 5.2, 0.38, 0.93, 1.04, 2.2], [0.2, 4.95, -0.72, 0.95, 0.98, 3.4],
    [0.84, 4.08, 0.42, 0.78, 0.8, 4.1], [-0.7, 4.05, -0.3, 0.74, 0.78, 5.5]], K.crown, BIRCH, 47);
  return S;
}

function pine(far) {
  const K = SPECIES.tree, S = new Shape(K.H), shade = bark(lin(0x4d3a2a), lin(0x604936), K.H);
  if (far) limb(S, [[0.02, -0.25, 0, 0.29], [0.06, 2.3, 0, 0.15]], 3, shade, 0.4);
  else limb(S, [[0, -0.25, 0, 0.3], [0.03, 0.7, 0.02, 0.21], [0.1, 2.6, -0.04, 0.165], [0.02, 5, 0.03, 0.09], [0, 7.1, 0, 0.012]], 5, shade, 0.4);
  const deep = lin(0x16291f), mid = lin(0x33573a), tip = lin(0x6c8c4a), N = far ? 4 : 7;
  // whorls of boughs: drooping points with gaps between them, each ring crooked in its own way
  const whorls = far ? [[1.5, 2.02, 2.3, 0.6], [3.15, 1.62, 2.3, 0.55], [4.85, 1.12, 2.65, 0.45]] : [[1.55, 1.95, 1.75, 0.72], [2.7, 1.72, 1.7, 0.62], [3.85, 1.4, 1.6, 0.54], [4.95, 1.05, 1.45, 0.42], [6.0, 0.68, 1.5, 0.3]];
  whorls.forEach(([y, r, h, droop], w) => {
    const phase = rnd(w * 9.1 + 3), tx = (rnd(w * 3.7) - 0.5) * 0.24, tz = (rnd(w * 5.9) - 0.5) * 0.24, ox = tx * 0.5, oz = tz * 0.5;
    const apex = [ox * 0.4, y + h, oz * 0.4], pit = [ox, y + droop * 0.95, oz];
    const rim = Array.from({ length: N * 2 }, (_, k) => {
      const point = k % 2 === 0, a = (k + (rnd(w * 17 + k) - 0.5) * 0.5) / (N * 2) * Math.PI * 2 + w * 0.7, R = r * (point ? 0.9 + 0.22 * rnd(w * 7 + k * 3.1) : 0.6 + 0.1 * rnd(k + w));
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      return [ox + x, y + (point ? 0 : droop * 0.55) + x * tx + z * tz - (point ? 0.12 * rnd(k * 1.3 + w) : 0), oz + z];
    });
    const lit = (p, own, under) => { const o = under ? 0.05 : open(p, own, K.crown) * 0.8 + 0.25 * smooth(0.4, 1.05, Math.hypot(p[0], p[2]) / r) * (p === apex ? 0 : 1); return o < 0.5 ? mix(deep, mid, o * 2) : mix(mid, tip, clamp01(o * 2 - 1)); };
    for (let k = 0; k < rim.length; k++) {
      const a = rim[k], b = rim[(k + 1) % rim.length];
      const T = [apex, b, a], f = faceNormal(...T);
      T.forEach((p) => { const e = p === apex ? 0 : clamp01(Math.hypot(p[0], p[2]) / 2); S.vert(p, leafNormal(p, f, K.crown), lit(p, f, false), p === apex ? 0.15 : 0.5 + 0.5 * e, phase, 0.3 + 0.7 * e); });
      // the shaded underside
      if (k % 2 === 0) { const c = rim[(k + rim.length - 1) % rim.length], U = [pit, c, b], g = faceNormal(...U); if (w < whorls.length - 1 && (!far || w === 0)) U.forEach((p) => S.vert(p, leafNormal(p, g, K.crown), lit(p, g, true), 0.3, phase, 0.4)); }
    }
  });
  return S;
}

/** A broken trunk: bark with a ragged rim and the pale wood inside, of a metre's size (scaled to its tree). */
export function stumpShape(bark) {
  const S = new Shape(1), n = 7, wood = lin(0xc7a877), core = lin(0x9a7a50);
  const rim = Array.from({ length: n }, (_, k) => { const a = k / n * Math.PI * 2; return [Math.cos(a) * 0.42, 0.62 + 0.38 * rnd(k * 2.9 + 1) * (k % 2 ? 1 : 0.35), Math.sin(a) * 0.42]; });
  const foot = Array.from({ length: n }, (_, k) => { const a = k / n * Math.PI * 2; return [Math.cos(a) * 0.62, -0.25, Math.sin(a) * 0.62]; });
  const mid = [0.05, 0.5, -0.04];
  for (let k = 0; k < n; k++) {
    const a = foot[k], b = foot[(k + 1) % n], c = rim[(k + 1) % n], d = rim[k], f = faceNormal(a, d, c), g = 0.8 + 0.4 * rnd(k * 4.4);
    for (const p of [a, d, c, a, c, b]) S.vert(p, f, bark.map((v) => v * g * (p[1] < 0 ? 0.6 : 1)), 0, 0, 0);
    const h = faceNormal(d, mid, c);
    for (const p of [d, mid, c]) S.vert(p, h, p === mid ? core : wood);
  }
  return S;
}

/** A tree on the horizon: a three-sided spire, or a crown pointed above and below, in the mean shades of the far model. */
function wide(far, K) {
  const S = new Shape(K.H), P = far.pos, C = far.col, W = far.wind, [mid, r, half] = K.crown;
  const mean = (y0, y1) => { const c = [0, 0, 0]; let n = 0; for (let i = 0; i < P.length / 3; i++) if (W[i * 4 + 1] > 0 && P[i * 3 + 1] >= y0 && P[i * 3 + 1] <= y1) { for (let k = 0; k < 3; k++) c[k] += C[i * 3 + k]; n++; } return c.map((v) => v / Math.max(1, n)); };
  const spire = K === SPECIES.tree, top = mid + half * 1.02, low = mid - half, ring = spire ? low * 0.95 : mid - half * 0.12;
  // (a triangle is seen narrower than the circle round it)
  const R = r * (spire ? 1.02 : 1.16), A = [0, top, 0], B = [0, low, 0], ca = mean(mid + half * 0.25, 99), cb = mean(-1, mid - half * 0.35), cr = mean(mid - half * 0.7, mid + half * 0.5);
  const Q = [0, 1, 2].map((k) => { const a = k / 3 * Math.PI * 2; return [Math.cos(a) * R, ring, Math.sin(a) * R]; });
  const put = (p, c, f) => S.vert(p, leafNormal(p, f, K.crown), c);
  for (let k = 0; k < 3; k++) {
    const a = Q[k], b = Q[(k + 1) % 3], f = faceNormal(b, a, A);
    put(b, cr, f); put(a, cr, f); put(A, ca, f);
    if (!spire) { const g = faceNormal(a, b, B); put(a, cr, g); put(b, cr, g); put(B, cb, g); }
  }
  return S;
}

/** Near, far and horizon shapes of a species: the far one is made of the same clumps and shades, fewer and plainer. */
export function treeShapes(kind) {
  const make = kind === 'oak' ? oak : kind === 'birch' ? birch : pine;
  const far = make(true);
  return { near: make(false), far, wide: wide(far, SPECIES[kind]) };
}
