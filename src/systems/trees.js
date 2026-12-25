import { hypot2 } from '../core/math.js';
import * as THREE from 'three';
import { KINDS, SPECIES, treeShapes } from '../world/tree-models.js';
import { placement, propTint, treeSpecies } from '../world/prop-geometry.js';

/** Trees are drawn in full detail to here (m, to the near edge of their chunk) per tier. */
const NEAR = { low: 60, medium: 80, high: 105 };
/** Slots for trees leaning on a vehicle (0: none), aircraft whose wash is felt, blasts still swinging the trees, fallen trees drawn whole. */
export const LEANS = 16, WASHES = 4, BLASTS = 6, FALLEN = 20;
/** Room (floats) of a tree in the instance buffers: place, then turn, size and shade in two packed numbers. */
const WORDS = 5;

const _pl = { sx: 1, sy: 1, sz: 1, oy: 0 }, _m = new THREE.Matrix4(), _sph = new THREE.Sphere();
/**
 * Leaves are lit by the crown's normals, so a side turned from the sun would still take some of it, and speckle with the
 * shadow it casts on itself: the sun (or moon) fades out as the leaf itself turns away. Called on a fragment shader.
 */
function leafSun(src) {
  const lights = THREE.ShaderChunk.lights_fragment_begin.replace(/getDirectionalLightInfo\( directionalLight, directLight \);/g,
    '$& directLight.color *= mix(1.0, smoothstep(0.02, 0.34, dot(leafFace, directLight.direction)), vLeaf);');
  return src.replace('#include <common>', '#include <common>\nvarying float vLeaf;')
    .replace('#include <lights_fragment_begin>', `vec3 leafFace = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));\n${lights}`);
}
const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));

const DECODE = `
  attribute vec4 aWind; attribute vec3 iTree; attribute vec2 iMore;
  uniform vec4 uAir;                        // time, wind direction, whether anything but the wind is about
  uniform vec4 uLean[${LEANS}];             // how far a leaning tree is pushed over (tangent, x z)
  uniform vec4 uBlast[${BLASTS}];           // place, age (s), reach
  uniform float uBlastK[${BLASTS}];
  uniform vec4 uWashAt[${WASHES}];          // hub, rotor radius (or half span)
  uniform vec4 uWash[${WASHES}];            // hovering, passing, its velocity
  vec3 treeBytes(float v) { return floor(mod(vec3(v, v / 256.0, v / 65536.0), 256.0)); }
  // a bent trunk let go at age 0: 2.6 rad/s, damping 0.8
  float settle(float a) { return exp(-2.08 * a) * (cos(1.56 * a) + 1.333 * sin(1.56 * a)); }
  vec3 treeTurn(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s); }`;

/** Where a corner of a tree is, in the world. Every bend turns about the tree's own foot. */
const PLACE = `
  vec3 treeAt() {
    vec3 A = treeBytes(iMore.x), B = treeBytes(iMore.y);
    float wide = 0.5 + A.y * (1.6 / 255.0), tall = 0.5 + A.z * (2.0 / 255.0), give = B.z / 160.0, t = uAir.x;
    vec3 p = treeTurn(position, A.x * (6.2831853 / 256.0)) * vec3(wide, tall, wide);
    #ifdef TREE_WIDE
    return p + iTree;
    #else
    float h = max(p.y, 0.0), phase = dot(iTree.xz, vec2(0.137, 0.093));
    // gusts come over the wood as a slow wave; each trunk sways a little in its own time on top
    float gust = 0.5 + 0.5 * sin(dot(iTree.xz, vec2(0.031, 0.019)) - t * 0.62);
    vec2 wind = uAir.yz, top = (0.12 + give) * tall * (wind * (0.07 + 0.34 * gust * gust + 0.1 * sin(t * 1.25 + phase)) + vec2(-wind.y, wind.x) * 0.085 * sin(t * 0.93 + phase * 1.7));
    float thrash = 0.0, press = 0.0;
    #ifndef TREE_SHADOW
    if (uAir.w > 0.5) {
      for (int i = 0; i < ${BLASTS}; i++) {
        vec2 r = iTree.xz - uBlast[i].xy; float d = length(r) + 0.01, a = uBlast[i].z - d * 0.011;
        if (uBlastK[i] > 0.0 && d < uBlast[i].w && a > 0.0) {
          float k = uBlastK[i] * (1.0 - d / uBlast[i].w);
          // flung over at once, then back up slowly like something heavy (damping 0.8: it hardly passes the upright)
          top += r / d * (k * (0.3 + give) * 3.1 * smoothstep(0.0, 0.16, a) * settle(a));
          thrash += 1.5 * k * exp(-1.2 * a);
        }
      }
      for (int i = 0; i < ${WASHES}; i++) {
        float R = uWashAt[i].w;
        if (R <= 0.0) continue;
        vec2 r = iTree.xz - uWashAt[i].xz; float d = length(r) + 0.01;
        // under and beside the rotor: away from the hub, strongest round the disc's edge, pressed down in the middle
        float out_ = uWash[i].x * (1.0 - smoothstep(R, 3.4 * R, d)) * (0.35 + 0.65 * smoothstep(0.0, 0.6 * R, d));
        top += r / d * out_ * (0.28 + give) * 2.3 * (1.0 + 0.1 * sin(t * 3.1 + phase * 5.0));
        press += uWash[i].x * (1.0 - smoothstep(0.0, 0.9 * R, d));
        thrash += out_ * 1.3;
        // the wake of one passing low: along its way and out to the sides, then the tree swings back
        float v = length(uWash[i].zw);
        if (uWash[i].y > 0.0 && v > 1.0) {
          vec2 u = uWash[i].zw / v; float behind = -dot(r, u), age = max(behind, 0.0) / v; vec2 side = r + u * behind; float off = length(side);
          float k = uWash[i].y * smoothstep(-R, 0.5 * R, behind) * exp(-off * off / (5.0 * R * R));
          top += (u * 0.8 + side / (off + 0.5) * 0.6) * k * settle(age) * (0.3 + give) * 2.3;
          thrash += 1.6 * k * exp(-1.2 * age);
        }
      }
    }
    #endif
    vec2 d = top * aWind.x;
    vec2 lean = uLean[int(B.x)].xy;
    d += lean * h * (0.35 + 0.65 * min(h / (6.0 * tall), 1.0));
    // (however much comes together, a crown never swings below its own foot)
    d *= min(1.0, (0.62 * h + 0.01) / max(length(d), 1e-4));
    #ifdef TREE_NEAR
    float q = aWind.z * 6.2831853 + phase;
    p += aWind.w * wide * (0.45 + 0.55 * gust + min(thrash, 1.5)) * vec3(0.075 * sin(t * 1.7 + q), 0.045 * sin(t * 1.9 + q * 1.9), 0.075 * cos(t * 1.45 + q * 1.3));
    float leaf = aWind.y * (0.02 + 0.07 * min(thrash, 1.4)) * (1.0 - smoothstep(80.0, 118.0, distance(cameraPosition, iTree)));
    float f = dot(position, vec3(7.1, 5.3, 6.7)) + q * 3.0;
    p += leaf * vec3(sin(t * 8.7 + f), 0.8 * sin(t * 10.3 + f * 1.3), cos(t * 9.4 + f * 0.9));
    p.y -= aWind.x * press * (0.1 + 0.35 * give);
    #endif
    p.xz += d;
    // as long as it was: what goes over comes down
    p.y -= dot(d, d) / max(h, 0.5) * 0.55;
    return p + iTree;
    #endif
  }`;

/**
 * Every tree of the map, drawn from a handful of instanced meshes: each species near and far, whatever chunk it is in.
 * A tree is a record of five numbers in its chunk's list; the lists of the chunks in view are copied together when that
 * view changes, for the picture and for each shadow cascade. Taking one out (felled) or pushing it over (a vehicle
 * against it) changes its record, never a chunk's geometry. All movement is in the vertex shader.
 */
export class TreeField {
  /** @param {any} render @param {any} map @param {any} manager chunk-manager.js */
  constructor(render, map, manager) {
    this.render = render; this.manager = manager;
    this.near = render.quality.ssao || render.quality.cascades > 2 ? NEAR.high : render.quality.cascades ? NEAR.medium : NEAR.low;
    this.air = { value: new THREE.Vector4(0, 0.86, 0.51, 0) };
    this.leans = { value: Array.from({ length: LEANS }, () => new THREE.Vector4()) };
    this.blastAt = { value: Array.from({ length: BLASTS }, () => new THREE.Vector4()) };
    this.blastK = { value: new Float32Array(BLASTS) };
    this.washAt = { value: Array.from({ length: WASHES }, () => new THREE.Vector4()) };
    this.wash = { value: Array.from({ length: WASHES }, () => new THREE.Vector4()) };
    this.uniforms = { uAir: this.air, uLean: this.leans, uBlast: this.blastAt, uBlastK: this.blastK, uWashAt: this.washAt, uWash: this.wash };
    this.stats = { near: 0, far: 0, wide: 0, trees: 0, uploads: 0 };
    /** @type {{x: number, z: number, y: number, r: number, near: boolean, casts: boolean, shown: boolean, lists: {n: number, data: Float32Array, props: any[]}[]}[]} */
    this.blocks = manager.chunks.map((c, i) => this._block(c, i));
    /** Blocks of the chunks drawn in detail. @type {Set<any>} */
    this.shown = new Set();
    this.shapes = {};
    for (const k of KINDS) { const s = treeShapes(k); this.shapes[k] = { near: s.near.geometry(), far: s.far.geometry(), wide: s.wide.geometry() }; }
    this._materials();
    this.sets = KINDS.map((k) => this._set(k));
    /** What the picture was filled with: block numbers, twice, plus one if near. @type {number[]} */ this._was = []; /** @type {string[]} */ this._casts = []; this.dirty = true;
    /** The view the horizon's trees were last picked for. */
    this._wide = { yaw: 9, half: 0, dirty: true };
    this._frustum = new THREE.Frustum(); this._vp = new THREE.Matrix4();
  }

  _block(c, id) {
    const lists = KINDS.map(() => /** @type {any[]} */ ([]));
    let y0 = 1e9, y1 = -1e9;
    for (const p of c.props) if (p.type === 'tree') { lists[KINDS.indexOf(treeSpecies(p.id))].push(p); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y + 17); }
    const b = { id, x: c.x, z: c.z, y: (y0 + y1) / 2, r: hypot2(this.manager.size * 0.71 + 6, (y1 - y0) / 2 + 2), near: false, casts: false, shown: false, lists: lists.map((props, k) => {
      const data = new Float32Array(props.length * WORDS);
      const out = { n: props.length, data, props };
      props.forEach((p, i) => { p._tree = { list: out, i, kind: k, slot: 0 }; this._write(p); });
      return out;
    }) };
    this.stats.trees += lists.reduce((n, l) => n + l.length, 0);
    return y1 < y0 ? null : b;
  }

  /** How easily tree `p` gives way: its species, and a small one more than a big one. */
  static give(p) { return SPECIES[treeSpecies(p.id)].lean * Math.min(1.5, Math.pow(1.25 / p.scale, 0.8)); }

  _write(p) {
    const T = p._tree, o = T.i * WORDS, a = T.list.data, s = placement(p, _pl);
    a[o] = p.x; a[o + 1] = p.y; a[o + 2] = p.z;
    const turn = byte(((p.rot / (Math.PI * 2)) % 1 + 1) % 1 * 255);
    a[o + 3] = turn + 256 * byte((s.sx - 0.5) / 1.6 * 255) + 65536 * byte((s.sy - 0.5) / 2 * 255);
    a[o + 4] = T.slot + 256 * byte(propTint(p) / 1.25 * 255) + 65536 * byte(TreeField.give(p) * 160);
  }

  /** The record of `p` again after a change: its lean slot, or scorched by a fire. */
  touch(p) { if (p._tree && !p._tree.gone) { this._write(p); this.dirty = true; if (p.scorched) this._wide.dirty = true; } }

  /** Tree `p` is no longer standing. */
  remove(p) {
    const T = p._tree;
    if (!T || T.gone) return;
    T.gone = true;
    const L = T.list, last = --L.n;
    if (T.i !== last) { const q = L.props[last]; L.props[T.i] = q; q._tree.i = T.i; this._write(q); }
    L.props[last] = p; T.i = last;
    this.dirty = this._wide.dirty = true;
  }

  // ---------------------------------------------------------------- drawing

  _materials() {
    const R = this.render, U = this.uniforms;
    const lit = () => { const m = R.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })); return R.stylize ? R.stylize(m, 0.14) : m; };
    const colour = (tint) => `#include <color_vertex>
      { float hue = fract(iMore.x * 0.0113) - 0.5; vColor.rgb *= ${tint}; vColor.rgb *= vec3(1.0 + 0.16 * hue, 1.0, 1.0 - 0.14 * hue); }`;
    const standing = (define) => {
      const m = lit(), base = m.onBeforeCompile, key = m.customProgramCacheKey;
      m.defines = { ...m.defines, ...(define ? { [define]: 1 } : {}), TREE: 1 };
      m.onBeforeCompile = (sh, gl) => {
        base.call(m, sh, gl);
        Object.assign(sh.uniforms, U);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${DECODE}\n${PLACE}`)
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = treeTurn(normal, treeBytes(iMore.x).x * (6.2831853 / 256.0));')
          .replace('#include <begin_vertex>', 'vec3 transformed = treeAt();')
          .replace('#include <color_vertex>', colour('treeBytes(iMore.y).y * (1.25 / 255.0)') + '\nvLeaf = aWind.w > 0.0 ? 1.0 : 0.0;')
          .replace('#include <common>', '#include <common>\nvarying float vLeaf;');
        sh.fragmentShader = leafSun(sh.fragmentShader);
      };
      m.customProgramCacheKey = () => `${key ? key.call(m) : ''}|tree ${define}`;
      return m;
    };
    this.nearMat = standing('TREE_NEAR');
    this.farMat = standing('');
    this.wideMat = standing('TREE_WIDE');
    this.depth = new THREE.MeshDepthMaterial();
    this.depth.defines = { TREE_SHADOW: 1 };
    this.depth.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${DECODE}\n${PLACE}`).replace('#include <begin_vertex>', 'vec3 transformed = treeAt();');
    };
    this.depth.customProgramCacheKey = () => 'tree depth';
    // what lies on the ground: a whole tree from where it broke, its stump
    const down = (depth) => {
      const m = depth ? new THREE.MeshDepthMaterial() : lit(), base = m.onBeforeCompile, key = m.customProgramCacheKey;
      m.onBeforeCompile = (sh, gl) => {
        base.call(m, sh, gl);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aWind;')
          .replace('#include <batching_pars_vertex>', '#include <batching_pars_vertex>\nvec4 treeCut() { return getBatchingColor(getIndirectIndex(gl_DrawID)); }')
          // (its "colour" in the batch: the height it broke at, how far its leaves have shrunk away to make room, its shade;
          // below the break there is no trunk)
          .replace('#include <begin_vertex>', `vec4 iCut = treeCut();
            vec3 transformed = vec3(position.x, max(position.y, iCut.x), position.z);
            if (aWind.w > 0.0) transformed = mix(transformed, vec3(0.0, transformed.y, 0.0), iCut.y);`)
          .replace('#include <color_vertex>', 'vColor = vec4(color.rgb * treeCut().z, 1.0); vLeaf = aWind.w > 0.0 ? 1.0 : 0.0;');
        if (!depth) { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vLeaf;'); sh.fragmentShader = leafSun(sh.fragmentShader); }
      };
      m.customProgramCacheKey = () => `${key ? key.call(m) : ''}|tree down${depth ? ' depth' : ''}`;
      return m;
    };
    this.downMat = down(false); this.downDepth = down(true);
  }

  _geometry(parts, instanced = true) {
    const g = instanced ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
    let nv = 0, ni = 0;
    for (const s of parts) { nv += s.P.length / 3; ni += s.index.length; }
    const P = new Float32Array(nv * 3), N = new Int8Array(nv * 4), C = new Uint16Array(nv * 4), W = new Uint8Array(nv * 4), I = new Uint16Array(ni);
    let v = 0, i = 0;
    const ranges = parts.map((s) => {
      P.set(s.P, v * 3); N.set(s.N, v * 4); C.set(s.C, v * 4); W.set(s.W, v * 4);
      for (let k = 0; k < s.index.length; k++) I[i + k] = s.index[k] + v;
      const r = [i, s.index.length]; v += s.P.length / 3; i += s.index.length; return r;
    });
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(C, 4, true)); g.setAttribute('aWind', new THREE.BufferAttribute(W, 4, true));
    g.setIndex(new THREE.BufferAttribute(I, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), 6);
    return { g, ranges };
  }

  /** The two meshes of a species. The near one also casts the shadows of both: a list of its own to each cascade. */
  _set(kind) {
    const S = this.shapes[kind], { g, ranges } = this._geometry([S.near, S.far]), f = this._geometry([S.far]).g, cascades = this.render.csm ? this.render.csm.lights.length : 0;
    const near = new THREE.Mesh(g, this.nearMat), far = new THREE.Mesh(f, this.farMat), any = /** @type {any} */ (near);
    const w = this._geometry([S.wide]).g, wide = new THREE.Mesh(w, this.wideMat);
    for (const m of [near, far, wide]) { m.name = 'trees'; m.frustumCulled = false; m.matrixAutoUpdate = false; m.receiveShadow = m !== wide; this.manager.group.add(m); }
    near.castShadow = cascades > 0;
    any.customDepthMaterial = this.depth;
    const N = this._lists(g, 1 + cascades), F = this._lists(f, 1), H = this._lists(w, 1);
    const use = (L, r) => { g.setAttribute('iTree', L.at); g.setAttribute('iMore', L.more); g.instanceCount = L.n; g.setDrawRange(r[0], r[1]); };
    any.onBeforeRender = () => use(N.lists[0], ranges[0]);
    if (cascades) any.onBeforeShadow = (r, o, cam, shadowCam) => {
      const c = this.render.csm.lights.findIndex((l) => l.shadow.camera === shadowCam);
      // (only the nearest cascade shows a tree's shadow leaf by leaf)
      use(N.lists[c + 1], ranges[c > 0 ? 1 : 0]);
    };
    const plain = (G, L) => { G.setAttribute('iTree', L.at); G.setAttribute('iMore', L.more); G.instanceCount = L.n; };
    return { near, far, wide, N, F, H, use: () => { use(N.lists[0], ranges[0]); plain(f, F.lists[0]); plain(w, H.lists[0]); } };
  }

  /** Lists of trees to draw, one after the other in one buffer (what is sent once serves the picture and the shadows). */
  _lists(g, n) {
    const B = { g, buf: /** @type {any} */ (null), lists: Array.from({ length: n }, () => ({ n: 0, cap: 0, from: 0, at: /** @type {any} */ (null), more: /** @type {any} */ (null), dirty: false })) };
    this._grow(B, 0, 256);
    return B;
  }

  /** Room for `n` trees in list `k` (what the buffer held is written again). */
  _grow(B, k, n) {
    const old = B.buf && B.buf.array, was = B.lists.map((L) => L.from);
    let cap = Math.max(256, B.lists[k].cap); while (cap < n) cap *= 2;
    B.lists[k].cap = cap;
    let from = 0;
    for (const L of B.lists) { L.cap = Math.max(L.cap, 256); L.from = from; from += L.cap; }
    const b = B.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(from * WORDS), WORDS, 1);
    b.setUsage(THREE.DynamicDrawUsage);
    B.g._maxInstanceCount = undefined;   // (three.js keeps the old buffer's)
    B.lists.forEach((L, i) => {
      if (old) b.array.set(old.subarray(was[i] * WORDS, (was[i] + L.n) * WORDS), L.from * WORDS);
      L.at = new THREE.InterleavedBufferAttribute(b, 3, L.from * WORDS); L.more = new THREE.InterleavedBufferAttribute(b, 2, L.from * WORDS + 3);
    });
  }

  /** The chunk's trees come into (or leave) the detailed view; the far landscape draws them otherwise. */
  show(k, on) {
    const b = this.blocks[k];
    if (!b || b.shown === on) return;
    b.shown = on; if (on) this.shown.add(b); else this.shown.delete(b);
    this.dirty = this._wide.dirty = true;
  }

  /** Before a view is drawn (renderer.js, once the cascades are placed): which trees it and its shadows show. */
  prepare(cam) {
    cam.updateMatrixWorld();
    this._vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._vp);
    const picture = [];
    const was = this._was; let n = 0, other = this.dirty;
    this.shown.forEach((b) => {
      const d = hypot2(b.x - cam.position.x, b.z - cam.position.z) - this.manager.size * 0.71;
      b.near = d < this.near + (b.near ? 14 : 0);
      b.casts = d < this.render.quality.shadowFar;
      _sph.center.set(b.x, b.y, b.z); _sph.radius = b.r;
      if (this._frustum.intersectsSphere(_sph)) { const q = b.id * 2 + (b.near ? 1 : 0); picture.push(b); if (was[n] !== q) { was[n] = q; other = true; } n++; }
    });
    if (other || was.length !== n) {
      was.length = n;
      let near = 0, far = 0;
      this.sets.forEach((S, k) => { near += this._fill(S.N, 0, picture, k, true); far += this._fill(S.F, 0, picture, k, false); });
      this.stats.near = near; this.stats.far = far;
    }
    this._horizon(cam);
    const csm = this.render.csm;
    if (csm) csm.lights.forEach((l, c) => {
      const sh = l.shadow;
      if (!this.dirty && !sh.needsUpdate && !sh.autoUpdate) return;
      l.updateMatrixWorld(); l.target.updateMatrixWorld(); sh.updateMatrices(l);
      const fr = sh.getFrustum(), casts = [];
      let k2 = '';
      for (const b of this.shown) { if (!b.casts) continue; _sph.center.set(b.x, b.y, b.z); _sph.radius = b.r; if (fr.intersectsSphere(_sph)) { casts.push(b); k2 += b.id + ' '; } }
      // (the nearest cascade is a few metres wide: its trees are picked one by one)
      if (c === 0) this.sets.forEach((S, k) => this._pick(S.N, 1, casts, k, fr));
      else if (this.dirty || this._casts[c] !== k2) { this._casts[c] = k2; this.sets.forEach((S, k) => this._fill(S.N, c + 1, casts, k, null)); }
    });
    this.dirty = false;
    for (let i = 0, Ss = this.sets; i < Ss.length; i++) { const S = Ss[i]; S.use(); }
    for (let j = 0, SList = this.sets; j < SList.length; j++) { const S = SList[j]; S.near.visible = S.N.lists.some((L) => L.n > 0); S.far.visible = S.F.lists[0].n > 0; S.wide.visible = S.H.lists[0].n > 0; }
  }

  /**
   * The trees beyond the detailed view, picked for a view a good deal wider than the camera's: turning a little shows
   * the same list, turning far picks it again.
   */
  _horizon(cam) {
    const W = this._wide, e = cam.matrixWorld.elements, flat = hypot2(e[8], e[10]), yaw = Math.atan2(-e[8], -e[10]);
    const half = flat < 0.75 ? 9 : Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect) * 1.15, turn = Math.abs(Math.atan2(Math.sin(yaw - W.yaw), Math.cos(yaw - W.yaw)));
    if (!W.dirty && turn + half < W.half && !(W.half > 6 && half < 6)) return;
    W.dirty = false; W.yaw = yaw; W.half = half > 6 ? 9 : half + 0.42;
    const out = [], x = cam.position.x, z = cam.position.z, r = this.manager.size;
    for (const b of this.blocks) {
      if (!b || b.shown) continue;
      const dx = b.x - x, dz = b.z - z, d = hypot2(dx, dz), a = Math.atan2(dx, dz) - yaw;
      if (d < r * 2 || Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < W.half + r / d) out.push(b);
    }
    let n = 0;
    this.sets.forEach((S, k) => { n += this._fill(S.H, 0, out, k, null); });
    this.stats.wide = n;
  }

  /** The trees of `blocks` (all, or those near / far) into list `i`. */
  _fill(B, i, blocks, kind, near) {
    let n = 0;
    for (const b of blocks) if (near === null || b.near === near) n += b.lists[kind].n;
    if (n > B.lists[i].cap) this._grow(B, i, n);
    const L = B.lists[i], a = B.buf.array;
    let o = L.from * WORDS;
    for (const b of blocks) if (near === null || b.near === near) { const T = b.lists[kind], m = T.n * WORDS; a.set(m === T.data.length ? T.data : T.data.subarray(0, m), o); o += m; }
    L.n = n;
    if (n) { B.buf.addUpdateRange(L.from * WORDS, n * WORDS); B.buf.needsUpdate = true; this.stats.uploads += n; }
    return n;
  }

  _pick(B, i, blocks, kind, frustum) {
    let n = 0, max = 0;
    for (const b of blocks) max += b.lists[kind].n;
    if (max > B.lists[i].cap) this._grow(B, i, max);
    const L = B.lists[i], a = B.buf.array, H = SPECIES[KINDS[kind]].H;
    for (const b of blocks) {
      const T = b.lists[kind], d = T.data;
      for (let t = 0; t < T.n; t++) {
        const s = t * WORDS, tall = 0.5 + Math.floor(d[s + 3] / 65536) * (2 / 255);
        _sph.center.set(d[s], d[s + 1] + H * tall * 0.5, d[s + 2]); _sph.radius = H * tall * 0.62;
        if (!frustum.intersectsSphere(_sph)) continue;
        const o = (L.from + n++) * WORDS;
        a[o] = d[s]; a[o + 1] = d[s + 1]; a[o + 2] = d[s + 2]; a[o + 3] = d[s + 3]; a[o + 4] = d[s + 4];
      }
    }
    L.n = n;
    if (n) { B.buf.addUpdateRange(L.from * WORDS, n * WORDS); B.buf.needsUpdate = true; }
  }
}
