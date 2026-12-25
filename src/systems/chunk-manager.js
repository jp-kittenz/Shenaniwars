import { flagBaseY } from '../world/flag-volume.js';
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { noise2, smoothstep, clamp } from '../core/math.js';
import { buildPropGeometry, destructibleGeometry, placement, treeSpecies } from '../world/prop-geometry.js';
import { buildingParts, emitParts } from '../world/buildings.js';
import { SURF } from '../world/terrain.js';
import { Grass } from '../world/grass.js';
import { TreeField } from './trees.js';
import { groundMaterial } from '../world/ground-material.js';
import { cyl, box, merge } from '../world/geo.js';
import { canBatch } from './batch-space.js';
import { quickBatch, nearShadowOnly } from './batch-cull.js';
import { meter } from './frame-meter.js';
import { ChunkBatch, small } from './chunk-batch.js';

/** Destructible prop types (hidden one by one when destroyed). */
export const DESTRUCTIBLE_TYPES = ['barrier', 'crate', 'fence', 'streetlight'];
/** Ground-cover colours (linear RGB) per Terrain.surf code. */
const SURF_COL = {
  [SURF.CONCRETE]: [0.2, 0.198, 0.19], [SURF.STREET]: [0.13, 0.128, 0.13], [SURF.WHEAT]: [0.42, 0.33, 0.1], [SURF.GREEN]: [0.12, 0.26, 0.06],
  [SURF.PLOUGHED]: [0.17, 0.1, 0.05], [SURF.GRAVEL]: [0.3, 0.27, 0.22], [SURF.DITCH]: [0.06, 0.1, 0.11], [SURF.MUD]: [0.13, 0.09, 0.05],
};
const _pl = { sx: 1, sy: 1, sz: 1, oy: 0 };

const SEGS = [32, 8];
const _gc = [0, 0, 0]; // grid resolution per LOD (hi, lo)
/** How much brighter than its paint a flag's cloth is at most (never so bright that its colour turns). */
const CLOTH = 2.4;
const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _n = { x: 0, y: 1, z: 0 };
const UP = new THREE.Vector3(0, 1, 0);

/**
 * @typedef {Object} Chunk
 * @property {number} x @property {number} z   centre
 * @property {import('../world/map-generator.js').Prop[]} props  static props owned by this chunk
 * @property {any[]} terrain  per LOD: a mesh, or the far one's place in the shared buffers (chunk-batch.js)
 * @property {(THREE.Mesh|null)[]} propMesh per LOD
 * @property {boolean[]} built
 * @property {number} lod  -1 hidden, 0 hi, 1 lo
 * @property {number} want
 */

/** Where the buildings of a chunk are written, one chunk after another. */
const _written = { pos: new Float32Array(3 << 15), nrm: new Float32Array(3 << 15), col: new Float32Array(3 << 15), n: 0 };

/**
 * Spatial streaming of the world's render data. The map is cut into square
 * chunks; each chunk lazily builds a high and a low detail terrain patch plus
 * one batched prop mesh per LOD, shows whichever suits its distance from the
 * camera, and frees GPU memory again once it falls well outside view range.
 * Builds are amortised (one per frame) so streaming never causes a hitch.
 */
export class ChunkManager {
  /**
   * @param {import('./renderer.js').RenderSystem} render
   * @param {import('../world/map-generator.js').GameMap} map
   */
  constructor(render, map) {
    this.render = render;
    this.map = map;
    this.terrain = map.terrain;
    this.size = CONFIG.world.chunkSize;
    this.n = Math.ceil(this.terrain.size / this.size);
    this.group = new THREE.Group();
    render.scene.add(this.group);

    this.terrainMat = render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.nearTerrainMat = render.quality?.post ? groundMaterial(render) : this.terrainMat;
    this.propMat = render.stylize ? render.stylize(render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })), 0.14) : render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    // Light fixtures (building LAMP parts) carry colour + 1: decode that into an emissive glow.
    {
      const m = this.propMat, base = m.onBeforeCompile, key = m.customProgramCacheKey;
      m.onBeforeCompile = (sh, gl) => {
        if (base) base.call(m, sh, gl);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <color_fragment>', '#if defined( USE_COLOR_ALPHA )\n  vec3 vEmit = vColor.a < 0.5 ? vColor.rgb : vec3(0.0);\n  diffuseColor.rgb *= vColor.a < 0.5 ? vec3(1.0) : vColor.rgb;\n#elif defined( USE_COLOR )\n  vec3 vEmit = max(vColor.rgb - 1.0, 0.0);\n  diffuseColor.rgb *= min(vColor.rgb, vec3(1.0));\n#endif')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\n  totalEmissiveRadiance += vEmit * 2.4;\n#endif');
      };
      m.customProgramCacheKey = () => (key ? key.call(m) : '') + '|lampEmit';
    }

    /** The far chunks in shared buffers (null: a mesh each, where one call cannot draw many). */
    this.farBatch = canBatch(render) ? new ChunkBatch(this.group, render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), 'chunks: far') : null;
    /** The near ones likewise: their ground, and what stands on it (which casts shadows). One draw each, and one a shadow map, instead of one a chunk. */
    this.groundBatch = canBatch(render) ? new ChunkBatch(this.group, this.nearTerrainMat, 'chunks: near ground', { verts: 1 << 17, corners: 3 << 18, shadow: false, still: true, more: 1 << 16 }) : null;
    this.propBatch = canBatch(render) ? new ChunkBatch(this.group, this.propMat, 'chunks: props and buildings', { verts: 1 << 18, corners: 1 << 19, shadow: true, still: true, more: 1 << 17, glow: true }) : null;

    /** @type {Chunk[]} */
    this.chunks = [];
    const half = this.terrain.half;
    for (let cz = 0; cz < this.n; cz++) {
      for (let cx = 0; cx < this.n; cx++) {
        this.chunks.push({
          x: -half + (cx + 0.5) * this.size, z: -half + (cz + 0.5) * this.size,
          props: [], buildings: [], terrain: [null, null], propMesh: [null, null], bldMesh: [null, null], built: [false, false], lod: -1, want: -1,
        });
      }
    }
    for (const p of map.props) {
      if (p.destructible) continue;
      const cx = clamp(Math.floor((p.x + half) / this.size), 0, this.n - 1);
      const cz = clamp(Math.floor((p.z + half) / this.size), 0, this.n - 1);
      this.chunks[cz * this.n + cx].props.push(p);
    }
    for (const b of map.buildings || []) this._chunkOf(b.x, b.z).buildings.push(b);
    /** @type {Set<Chunk>} chunks whose building batches must be rebuilt (damage, glass) */
    this._dirty = new Set();
    /** @type {Set<Chunk>} the dirty chunks whose ground changed too (craters) */
    this._terrainDirty = new Set();
    /** @type {Chunk[]} */
    this._queue = [];
    this._timer = 0;
    this.stats = { built: 0, visible: 0 };
    this.grass = new Grass(render, map, this.size / SEGS[0]);
    this.group.add(this.grass.mesh);

    /** Every tree of the map, near and far. */
    this.trees = new TreeField(render, map, this);
    render.trees = this.trees;
    this._buildDestructibles();
    this._buildFar();
    this._buildFlags();
  }

  _chunkOf(x, z) {
    const half = this.terrain.half;
    const cx = clamp(Math.floor((x + half) / this.size), 0, this.n - 1), cz = clamp(Math.floor((z + half) / this.size), 0, this.n - 1);
    return this.chunks[cz * this.n + cx];
  }

  /** Rebuilds the chunk batches holding `b` after a damage-state or glass change (amortised). */
  markBuildingDirty(b) { this._dirty.add(this._chunkOf(b.x, b.z)); }
  /** Terrain changed at (x, z) (a crater): rebuild that chunk's mesh. */
  markDirtyAt(x, z) {
    this.grass.invalidate(x, z);
    const c = this._chunkOf(x, z);
    this._terrainDirty.add(c);
    this._dirty.add(c);
  }

  /** Building geometry of a chunk at a LOD (interiors, furniture and glass only at high detail). */
  _buildingGeometry(c, lod) {
    if (!c.buildings.length) return null;
    meter.boxes++;
    const out = _written; out.n = 0;
    for (const b of c.buildings) emitParts(b, buildingParts(b), lod, out);
    if (!out.n) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(out.pos.slice(0, out.n), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(out.nrm.slice(0, out.n), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(out.col.slice(0, out.n), 3));
    geo.computeBoundingSphere();
    return geo;
  }


  /** Ground colour at (x, z) (biome, slope rock, shore sand, roads, surface cover, runway markings). */
  _groundColor(x, z, h, _n) {
    const t = this.terrain, seed = CONFIG.seed;
    // Biome colouring: sand at the shore, grass, exposed rock on slopes, dirt roads.
    const v = 0.5 + 0.5 * noise2(x / 23, z / 23, seed + 900);
    const v2 = 0.5 + 0.5 * noise2(x / 5.1, z / 5.1, seed + 901);
    // (a natural, slightly olive grass: real turf is far less saturated than a pure green; dry tufts in the mix)
    const tuft = smoothstep(0.62, 0.9, v2) * 0.35;
    let r = 0.112 + 0.05 * v + 0.05 * tuft, g = 0.148 + 0.06 * v + 0.022 * v2 + 0.015 * tuft, b = 0.056 + 0.016 * v + 0.01 * tuft;
    if (t.surfAt(x, z) === SURF.FOREST) { r *= 0.78; g *= 0.74; b *= 0.73; }
    const dry = smoothstep(26, 44, h + v * 6);
    r += (0.21 - r) * dry * 0.6; g += (0.2 - g) * dry * 0.6; b += (0.1 - b) * dry * 0.6;
    const rock = smoothstep(0.55, 0.85, 1 - _n.y + (1 - _n.y) * 1.4);
    r += (0.19 - r) * rock; g += (0.175 - g) * rock; b += (0.16 - b) * rock;
    const sand = smoothstep(2.4, 0.6, h);
    r += (0.5 - r) * sand; g += (0.43 - g) * sand; b += (0.25 - b) * sand;
    const road = t.roadAt(x, z) * (0.75 + 0.25 * v2);
    r += (0.22 - r) * road; g += (0.17 - g) * road; b += (0.11 - b) * road;
    // Ground cover: concrete aprons, asphalt streets, crop rows, gravel fords, ditches, forest trails.
    const sf = t.surfAt(x, z);
    if (sf) {
      const sc = SURF_COL[sf];
      if (sc) {
        let k = 0.92 + 0.12 * v2;
        if (sf >= SURF.WHEAT && sf <= SURF.PLOUGHED) k *= (Math.abs(((x * 0.7 + z * 0.3) % 3.2 + 3.2) % 3.2 - 1.6) < 0.5 ? 0.72 : 1);
        if (sf === SURF.CONCRETE) k *= (Math.abs(((x % 8) + 8) % 8 - 4) > 3.85 || Math.abs(((z % 8) + 8) % 8 - 4) > 3.85) ? 0.8 : 1;
        r = sc[0] * k; g = sc[1] * k; b = sc[2] * k;
      }
    }
    // Runway: concrete slabs with expansion joints, a dashed centreline and threshold bars.
    const paved = t.pavedAt(x, z);
    if (paved > 0) {
      let stripe = 0, joint = 1;
      for (const w of this.map.runways) {
        const u = (x - w.x0) * w.dx + (z - w.z0) * w.dz, v = (x - w.x0) * -w.dz + (z - w.z0) * w.dx;
        if (u < -2 || u > w.len + 2 || Math.abs(v) > w.width / 2 + 1) continue;
        if (Math.abs(v) < 0.6 && (u % 16) < 9) stripe = 1;
        if ((u < 14 || u > w.len - 14) && (Math.abs(v) % 3) < 1.4 && Math.abs(v) < w.width / 2 - 2) stripe = 1;
        if (Math.abs(Math.abs(v) - (w.width / 2 - 1)) < 0.25) stripe = 1;
        joint = (Math.abs(((u % 12) + 12) % 12 - 6) > 5.7 ? 0.82 : 1) * (0.92 + 0.08 * v2);
      }
      const c = stripe ? 0.6 : 0.23 * joint;
      r += (c - r) * paved; g += (c - g) * paved; b += ((stripe ? 0.55 : 0.235 * joint) - b) * paved;
    }
    _gc[0] = r; _gc[1] = g; _gc[2] = b;
    return _gc;
  }


  // --- Far landscape -------------------------------------------------------------

  /**
   * The whole island at low resolution (terrain, building blocks) in two meshes. A per-chunk texture
   * says which chunks are drawn in detail: far buildings give way to every detailed chunk, the far terrain
   * (2 m low) only to the high-detail ones near the camera and lies under the coarse ring, so the seam never opens
   * while chunks stream in. Full-map view distance for two draw calls.
   */
  _buildFar() {
    const t = this.terrain, half = t.half, q = this.render.quality, n = this.n;
    this._shown = new Uint8Array(n * n);
    this.shownTex = new THREE.DataTexture(this._shown, n, n, THREE.RedFormat, THREE.UnsignedByteType);
    this.shownTex.magFilter = THREE.NearestFilter; this.shownTex.minFilter = THREE.NearestFilter; this.shownTex.needsUpdate = true;
    // (one byte a texel, rows not a multiple of 4: with the default 4-byte row alignment every upload was refused and
    // the far landscape never learnt which chunks were drawn in detail)
    this.shownTex.unpackAlignment = 1;
    const uniforms = { uShown: { value: this.shownTex }, uHalf: { value: half }, uN: { value: n }, uChunkSize: { value: this.size } };
    const mat = (perVertexChunk) => {
      const m = this.render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true }));
      const base = m.onBeforeCompile;
      m.onBeforeCompile = (sh, gl) => {
        if (base) base.call(m, sh, gl);
        Object.assign(sh.uniforms, uniforms);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
          uniform sampler2D uShown; uniform float uHalf; uniform float uN; uniform float uChunkSize;
          ${perVertexChunk ? 'attribute vec2 aChunk;' : ''} varying vec2 vFarXZ; varying float vHide;`)
          .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 farW = modelMatrix * vec4(transformed, 1.0);
          vFarXZ = farW.xz;
          ${perVertexChunk ? 'vHide = texture2D(uShown, (aChunk + 0.5) / uN).r; if (vHide > .25) gl_Position = vec4(2.,2.,2.,1.);' : 'vHide = 0.0;'}`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
          uniform sampler2D uShown; uniform float uHalf; uniform float uN; uniform float uChunkSize; varying vec2 vFarXZ; varying float vHide;`)
          .replace('void main() {', `void main() {
          ${perVertexChunk ? '' : 'vec2 fc = floor((vFarXZ + uHalf) / uChunkSize); if (texture2D(uShown, (fc + 0.5) / uN).r > 0.25) discard;'}`);
      };
      m.customProgramCacheKey = () => 'far' + (perVertexChunk ? 1 : 0);
      return m;
    };
    // terrain grid
    const N = q.ssao ? 200 : q.cascades ? 160 : 120, step = (2 * half) / N, side = N + 1;
    const pos = new Float32Array(side * side * 3), nrm = new Float32Array(side * side * 3), col = new Float32Array(side * side * 3);
    let o = 0;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++, o += 3) {
      const x = -half + i * step, z = -half + j * step, h = t.baseHeight(x, z);
      t.normal(x, z, _n, true);
      pos[o] = x; pos[o + 1] = h - 2.0; pos[o + 2] = z;
      nrm[o] = _n.x; nrm[o + 1] = _n.y; nrm[o + 2] = _n.z;
      const c = this._groundColor(x, z, h, _n);
      col[o] = c[0]; col[o + 1] = c[1]; col[o + 2] = c[2];
    }
    const idx = new Uint32Array(N * N * 6);
    let k = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * side + i, b = a + 1, d = a + side, e = d + 1;
      idx[k++] = a; idx[k++] = d; idx[k++] = b; idx[k++] = b; idx[k++] = d; idx[k++] = e;
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    tg.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    tg.setIndex(new THREE.BufferAttribute(idx, 1));
    tg.computeBoundingSphere();
    this.farTerrain = new THREE.Mesh(tg, mat(false));
    this.farTerrain.matrixAutoUpdate = false;
    this.farTerrain.renderOrder = 1;
    this.render.scene.add(this.farTerrain);
    // building blocks, tagged with the chunk that draws them up close (the trees out there: trees.js)
    const P = [], C = [], K = [], col3 = new THREE.Color();
    const chunkOf = (x, z) => [clamp(Math.floor((x + half) / this.size), 0, n - 1), clamp(Math.floor((z + half) / this.size), 0, n - 1)];
    const quad = (a, b, c2, d, rgb, ck) => { for (const v of [a, b, c2, a, c2, d]) { P.push(v[0], v[1], v[2]); C.push(rgb[0], rgb[1], rgb[2]); K.push(ck[0], ck[1]); } };
    for (const bd of this.map.buildings || []) {
      const gable = bd.roof === 'gable', hgt = Math.max(2.5, (bd.floors || 1) * (bd.fh || 3) + (gable ? 0 : 0.3));
      const ck = chunkOf(bd.x, bd.z), c0 = Math.cos(bd.rot || 0), s0 = Math.sin(bd.rot || 0);
      const hw = (bd.w || 6) / 2, hd = (bd.d || 6) / 2, y0 = (bd.y ?? t.height(bd.x, bd.z)) - 0.5, y1 = y0 + 0.5 + hgt;
      const P4 = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [bd.x + u * c0 + v * s0, bd.z - u * s0 + v * c0]);
      // (the colours as buildings.js makes them for the near ones: a building keeps its shade as it comes closer)
      const tone = (/** @type {number} */ hex) => [16, 8, 0].map((q) => ((hex >> q & 255) / 255) ** 2);
      const wc = tone(bd.pal ? bd.pal.wall : 0x9a9488), rc = tone(bd.pal ? bd.pal.roof : 0x6a5040);
      for (let e = 0; e < 4; e++) {
        const A = P4[e], B = P4[(e + 1) % 4];
        quad([A[0], y0, A[1]], [A[0], y1, A[1]], [B[0], y1, B[1]], [B[0], y0, B[1]], wc, ck);
      }
      if (gable) {
        // the pitched roof and its two gable ends (the ridge runs along the depth, eaves 0.4 m over the walls)
        const w = hw + 0.4, l = hd + 0.4, y2 = y1 + Math.min(3, hw * 0.64);
        const at = (/** @type {number} */ u, /** @type {number} */ y, /** @type {number} */ v) => [bd.x + u * c0 + v * s0, y, bd.z - u * s0 + v * c0];
        quad(at(-w, y1, -l), at(-w, y1, l), at(0, y2, l), at(0, y2, -l), rc, ck);
        quad(at(w, y1, l), at(w, y1, -l), at(0, y2, -l), at(0, y2, l), rc, ck);
        for (const s of [1, -1]) for (const v of [at(-w * s, y1, hd * s), at(w * s, y1, hd * s), at(0, y2, hd * s)]) { P.push(v[0], v[1], v[2]); C.push(wc[0], wc[1], wc[2]); K.push(ck[0], ck[1]); }
        continue;
      }
      quad([P4[0][0], y1, P4[0][1]], [P4[3][0], y1, P4[3][1]], [P4[2][0], y1, P4[2][1]], [P4[1][0], y1, P4[1][1]], rc, ck);
    }
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    og.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    og.setAttribute('aChunk', new THREE.Float32BufferAttribute(K, 2));
    og.computeVertexNormals();
    this.farObjects = new THREE.Mesh(og, mat(true));
    this.farObjects.matrixAutoUpdate = false;
    this.render.scene.add(this.farObjects);
    this.chunks.forEach((c, k) => { c._far = chunkOf(c.x, c.z); c.i = k; });
  }

  /** Marks a chunk as shown / hidden for the far landscape. @param {Chunk} c */
  _markShown(c) {
    if (!this._shown) return;
    const [i, j] = c._far, v = c.lod >= 0 && c.built[c.lod] ? (c.lod === 0 ? 255 : 128) : 0;
    this.trees.show(c.i, v > 0);
    if (this._shown[j * this.n + i] !== v) { this._shown[j * this.n + i] = v; this.shownTex.needsUpdate = true; }
  }

  // --- Terrain patches --------------------------------------------------------

  /** @param {Chunk} c @param {0|1} lod */
  _buildTerrain(c, lod) {
    const segs = SEGS[lod], t = this.terrain, size = this.size;
    const side = segs + 3; // +1 for fence posts, +2 for the skirt ring that hides LOD cracks
    const count = side * side;
    const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), col = new Float32Array(count * 3);
    const x0 = c.x - size / 2, z0 = c.z - size / 2, step = size / segs;
    const seed = CONFIG.seed;
    let o = 0;
    for (let j = -1; j <= segs + 1; j++) {
      for (let i = -1; i <= segs + 1; i++, o += 3) {
        const skirt = i < 0 || j < 0 || i > segs || j > segs;
        const x = x0 + clamp(i, 0, segs) * step, z = z0 + clamp(j, 0, segs) * step;
        const h = t.baseHeight(x, z);
        pos[o] = x; pos[o + 1] = skirt ? h - (lod ? 9 : 3) : h; pos[o + 2] = z;
        t.normal(x, z, _n, true);
        nrm[o] = _n.x; nrm[o + 1] = _n.y; nrm[o + 2] = _n.z;
        const gc = this._groundColor(x, z, h, _n);
        const r = gc[0], g = gc[1], b = gc[2];
        col[o] = r; col[o + 1] = g; col[o + 2] = b;
      }
    }
    // darker ground under the trees (those of the neighbouring chunks reach in too)
    for (let cj = -1; cj <= 1 && !lod; cj++) for (let ci = -1; ci <= 1; ci++) {
      const nx = c.x + size * ci, nz = c.z + size * cj;
      if (Math.max(Math.abs(nx), Math.abs(nz)) >= t.half) continue;
      for (const p of this._chunkOf(nx, nz).props) {
        if (p.type !== 'tree' || p.felled) continue;
        // (in grid steps from the chunk's corner)
        const r = p.scale * (treeSpecies(p.id) === 'oak' ? 3.9 : 2.9) / step, u = (p.x - x0) / step, v = (p.z - z0) / step;
        for (let j = Math.max(0, Math.ceil(v - r)); j <= Math.min(segs, v + r); j++) {
          for (let i = Math.max(0, Math.ceil(u - r)); i <= Math.min(segs, u + r); i++) {
            const shade = Math.max(0, 1 - ((u - i) ** 2 + (v - j) ** 2) / (r * r)), o = ((j + 1) * side + i + 1) * 3;
            col[o] *= 1 - 0.38 * shade; col[o + 1] *= 1 - 0.32 * shade; col[o + 2] *= 1 - 0.25 * shade;
          }
        }
      }
    }
    const idx = new Uint16Array((side - 1) * (side - 1) * 6);
    let k = 0;
    for (let j = 0; j < side - 1; j++) {
      for (let i = 0; i < side - 1; i++) {
        const a = j * side + i, b2 = a + 1, d = a + side, e = d + 1;
        idx[k++] = a; idx[k++] = d; idx[k++] = b2; idx[k++] = b2; idx[k++] = d; idx[k++] = e;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, lod ? this.terrainMat : this.nearTerrainMat);
    mesh.name = lod ? 'chunks: far' : 'chunks: near ground';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  /** @param {Chunk} c @param {0|1} lod */
  _build(c, lod) {
    const batch = lod === 1 ? this.farBatch : this.groundBatch;
    if (!c.terrain[lod]) {
      c.terrain[lod] = this._buildTerrain(c, lod);
      if (!batch) this.group.add(c.terrain[lod]);
    }
    let geo = buildPropGeometry(c.props, lod);
    const bgeo = this._buildingGeometry(c, lod);
    if (lod === 1) {
      // Far LOD: fold the simplified props and building shells into the terrain patch (one draw call per distant chunk).
      const mesh = /** @type {THREE.Mesh} */ (c.terrain[1]);
      if (geo) mesh.geometry = this._fold(mesh.geometry, geo);
      if (bgeo) mesh.geometry = this._fold(mesh.geometry, bgeo);
      if (batch) c.terrain[1] = batch.add(mesh.geometry);
      geo = null;
    } else {
      const mesh = /** @type {any} */ (c.terrain[0]);
      if (batch && mesh.isMesh) c.terrain[0] = batch.add(mesh.geometry);
    }
    if (lod === 0 && bgeo) {
      // Near LOD: buildings share the prop batch (one draw call, one shadow caster per chunk).
      geo = geo ? this._concat(geo, bgeo) : bgeo;
    }
    if (geo && this.propBatch) c.propMesh[lod] = /** @type {any} */ (this.propBatch.add(geo));
    else if (geo) {
      const mesh = new THREE.Mesh(geo, this.propMat);
      mesh.name = 'chunks: props and buildings';
      mesh.castShadow = lod === 0;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      c.propMesh[lod] = mesh;
      this.group.add(mesh);
    }
    c.built[lod] = true;
    this.stats.built++;
  }

  /** Concatenates two non-indexed geometries (both are disposed). */
  _concat(a, b) {
    const n = a.attributes.position.count, m = b.attributes.position.count;
    const out = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      const arr = new Float32Array((n + m) * 3);
      arr.set(/** @type {Float32Array} */ (a.attributes[name].array), 0);
      arr.set(/** @type {Float32Array} */ (b.attributes[name].array), n * 3);
      out.setAttribute(name, new THREE.BufferAttribute(arr, 3));
    }
    out.computeBoundingSphere();
    a.dispose(); b.dispose();
    return out;
  }

  /**
   * Appends a non-indexed geometry to an indexed one (both are disposed).
   * @param {THREE.BufferGeometry} base @param {THREE.BufferGeometry} extra
   */
  _fold(base, extra) {
    const n = base.attributes.position.count, m = extra.attributes.position.count;
    const out = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      const arr = new Float32Array((n + m) * 3);
      arr.set(/** @type {Float32Array} */ (base.attributes[name].array), 0);
      arr.set(/** @type {Float32Array} */ (extra.attributes[name].array), n * 3);
      out.setAttribute(name, new THREE.BufferAttribute(arr, 3));
    }
    const bi = /** @type {THREE.BufferAttribute} */ (base.index).array;
    const idx = n + m > 65535 ? new Uint32Array(bi.length + m) : new Uint16Array(bi.length + m);
    idx.set(bi, 0);
    for (let i = 0; i < m; i++) idx[bi.length + i] = n + i;
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    out.computeBoundingSphere();
    base.dispose(); extra.dispose();
    return out;
  }

  /** @param {Chunk} c @param {0|1} lod */
  _dispose(c, lod, keepTerrain = false) {
    for (const mesh of [keepTerrain ? null : c.terrain[lod], c.propMesh[lod], c.bldMesh[lod]]) {
      if (!mesh) continue;
      if (mesh.page) { mesh.owner.remove(mesh); continue; }
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    if (!keepTerrain) c.terrain[lod] = null;
    c.propMesh[lod] = null; c.bldMesh[lod] = null; c.built[lod] = false;
    this.stats.built--;
    this._markShown(c);
  }

  _apply(c) {
    this._markShown(c);
    for (let lod = 0; lod < 2; lod++) {
      const on = c.lod === lod;
      for (const t of [c.terrain[lod], c.propMesh[lod], c.bldMesh[lod]]) if (t) { if (t.page) t.owner.show(t, on); else t.visible = on; }
    }
  }

  /**
   * Re-evaluates chunk LODs around the camera and advances the build queue.
   * @param {THREE.Vector3} cam
   * @param {boolean} [sync] build everything needed immediately (loading screen)
   */
  update(dt, cam, sync = false) {
    if (this.flags) this.syncHostedFlags();
    if (this.treeMotion) this.treeMotion.update(dt, cam);
    this.grass.update(dt, cam);
    this._timer -= dt;
    if (this._timer <= 0 || sync) {
      this._timer = 0.25;
      const q = this.render.quality, halfDiag = this.size * 0.71;
      this._queue.length = 0;
      let visible = 0;
      for (let i = 0, cs = this.chunks; i < cs.length; i++) {
        const c = cs[i], dx = c.x - cam.x, dz = c.z - cam.z;
        // Most of the map lies far out of range with nothing built: such a chunk stays as it is (an axis test is
        // enough to tell, before the distance itself).
        const far = q.chunkDist + halfDiag;
        if (c.want < 0 && c.lod < 0 && !c.built[0] && !c.built[1] && (Math.abs(dx) > far || Math.abs(dz) > far)) continue;
        const d = Math.sqrt(dx * dx + dz * dz) - halfDiag;
        // Hysteresis on the hi->lo boundary avoids LOD flicker when strafing along it.
        const hi = d < q.hiLodDist + (c.lod === 0 ? 16 : 0);
        c.want = d > q.chunkDist + (c.lod >= 0 ? 16 : 0) ? -1 : hi ? 0 : 1;
        if (c.want >= 0) {
          visible++;
          if (!c.built[c.want]) { c._d = d; this._queue.push(c); }
          else if (c.lod !== c.want) { c.lod = c.want; this._apply(c); }
        } else if (c.lod !== -1) { c.lod = -1; this._apply(c); }
        // Unload: hi-detail data well beyond its switch distance, everything beyond view range.
        if (c.built[0] && d > q.hiLodDist + 140) this._dispose(c, 0);
        if (c.built[1] && d > q.chunkDist + 160) this._dispose(c, 1);
      }
      this.stats.visible = visible;
      this._queue.sort((a, b) => b._d - a._d);
    }
    // Damaged buildings / broken glass: rebuild one dirty chunk per frame, at the LODs it has built.
    if (this._dirty.size) {
      const c = /** @type {Chunk} */ (this._dirty.values().next().value);
      this._dirty.delete(c);
      const ground = this._terrainDirty.delete(c);
      for (let lod = 0; lod < 2; lod++) {
        if (!c.built[lod]) continue;
        // (the drawn level is rebuilt at once, keeping its ground mesh if that did not change; the other one in its turn)
        this._dispose(c, lod, !ground && lod === 0 && c.lod === 0);
        if (lod === c.lod) this._build(c, /** @type {0|1} */ (lod));
        else if (lod === c.want) this._queue.push(c);
      }
      this._apply(c);
    }
    let budget = sync ? 1e9 : 1;
    while (budget-- > 0 && this._queue.length) {
      const c = /** @type {Chunk} */ (this._queue.pop());
      if (c.want < 0 || c.built[c.want]) continue;
      this._build(c, /** @type {0|1} */ (c.want));
      c.lod = c.want;
      this._apply(c);
    }
  }

  // --- Global world dressing --------------------------------------------------

  _buildDestructibles() {
    const mat = this.render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), props = this.map.props.filter((p) => DESTRUCTIBLE_TYPES.includes(p.type));
    /** @type {Record<string, THREE.InstancedMesh>} without batches: one mesh a type, drawn whole */
    this.destructibles = {};
    /** @type {any} with them: all of them in one draw, only those in sight */
    this.clutter = null;
    if (canBatch(this.render)) {
      const shapes = DESTRUCTIBLE_TYPES.map((t) => small(destructibleGeometry(t))), size = (k) => shapes.reduce((n, g) => n + (k ? /** @type {any} */ (g.index).count : g.attributes.position.count), 0);
      const M = this.clutter = new THREE.BatchedMesh(props.length + 1, size(0), size(1), mat);
      const ids = shapes.map((g) => M.addGeometry(g));
      for (const p of props) { p.instance = M.addInstance(ids[DESTRUCTIBLE_TYPES.indexOf(p.type)]); this._placeInstance(M, p); }
      M.name = 'barriers, crates, fences, lamps'; M.frustumCulled = false; M.boundingSphere = new THREE.Sphere(); M.sortObjects = false; M.matrixAutoUpdate = false;
      M.castShadow = M.receiveShadow = true;
      quickBatch(M); nearShadowOnly(M);
      this.render.scene.add(M);
      return;
    }
    for (const type of DESTRUCTIBLE_TYPES) {
      const list = props.filter((p) => p.type === type);
      const mesh = new THREE.InstancedMesh(destructibleGeometry(type), mat, Math.max(1, list.length));
      mesh.count = list.length;
      list.forEach((p, i) => { p.instance = i; this._placeInstance(mesh, p); });
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
      nearShadowOnly(mesh);
      this.render.scene.add(mesh);
      this.destructibles[type] = mesh;
    }
  }

  _placeInstance(mesh, p) {
    const { sx, sy, sz, oy } = placement(p, _pl);
    _m.compose(_p.set(p.x, p.y + oy, p.z), _q.setFromAxisAngle(UP, p.rot), _s.set(sx, sy, sz));
    mesh.setMatrixAt(p.instance, _m);
  }

  /** Hides a destroyed destructible's instance. @param {import('../world/map-generator.js').Prop} p */
  removeDestructible(p) {
    if (this.clutter) { if (p.instance >= 0) this.clutter.setVisibleAt(p.instance, false); return; }
    const mesh = this.destructibles[p.type];
    if (!mesh || p.instance < 0) return;
    _m.makeScale(0, 0, 0);
    mesh.setMatrixAt(p.instance, _m);
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Restores every destructible to match `alive` flags (after a state restore). */
  refreshDestructibles() {
    for (const p of this.map.props) {
      if (!p.destructible) continue;
      if (this.clutter) { if (p.instance >= 0) this.clutter.setVisibleAt(p.instance, p.alive); continue; }
      const mesh = this.destructibles[p.type];
      if (!mesh || p.instance < 0) continue;
      if (p.alive) this._placeInstance(mesh, p);
      else { _m.makeScale(0, 0, 0); mesh.setMatrixAt(p.instance, _m); }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Something small that stands by itself anywhere on the map and always shows (a flag, the marks of a supply point), in
   * world space with coloured corners: drawn in one call with what stands on the near chunks. `remove` it to change it.
   * @param {THREE.BufferGeometry} geo @param {string} name
   */
  addFixed(geo, name) {
    const B = this.propBatch;
    geo.deleteAttribute('uv');
    if (B) { const p = B.add(geo); B.show(p, true); return { remove: () => B.remove(p) }; }
    const mesh = new THREE.Mesh(geo, this.propMat);
    mesh.name = name; mesh.castShadow = mesh.receiveShadow = true;
    this.render.scene.add(mesh);
    return { remove: () => { mesh.removeFromParent(); geo.dispose(); } };
  }

  _buildFlags() {
    const poles = [];
    /** The flags' cloths, and the poles of those on a roof (MIKE), which come down to the rubble when their building falls. @type {any[]} */
    this.flags = [];
    for (const f of this.map.flags) {
      const k = f.base ? 1.6 : 1, own = { f, k, y: flagBaseY(f), color: f.base ? CONFIG.teams[f.owner].color : 0xdddddd, cloth: null, pole: null };
      if (!f.host) poles.push(cyl(0.09 * k, 0.12 * k, 11 * k, 6, f.x, f.y + 5.5 * k, f.z, 0xcfd2d4), box(1.4 * k, 0.3, 1.4 * k, f.x, f.y + 0.15, f.z, 0x5a5d60));
      this.flags.push(own);
      this._raise(own);
    }
    this.addFixed(merge(poles), 'flag poles');
  }

  _raise(own) {
    const { f, k, y } = own;
    if (own.cloth) own.cloth.remove();
    // (bright cloth, to be told from afar)
    const c = _c.set(own.color); c.multiplyScalar(Math.min(CLOTH, 1 / Math.max(c.r, c.g, c.b, 0.01)));
    own.cloth = this.addFixed(merge([box(3.2 * k, 1.9 * k, 0.06, f.x + 1.7 * k, y + 9.8 * k, f.z, c.getHex())]), 'flag banners');
    if (!f.host) return;
    if (own.pole) own.pole.remove();
    own.pole = this.addFixed(merge([cyl(0.09, 0.12, 11, 6, f.x, y + 5.5, f.z, 0xcfd2d4), box(1.4, 0.3, 1.4, f.x, y + 0.15, f.z, 0x5a5d60)]), 'flag poles');
  }

  /** Rooftop flags follow their host building: on the roof while it stands, on the rubble once it falls. */
  syncHostedFlags() {
    for (const own of this.flags) {
      if (!own.f.host) continue;
      const y = flagBaseY(own.f);
      if (y !== own.y) { own.y = y; this._raise(own); }
    }
  }

  /** @param {number} flagId @param {number} owner -1 neutral */
  setFlagOwner(flagId, owner) {
    const own = this.flags[flagId], color = owner < 0 ? 0xdddddd : CONFIG.teams[owner].color;
    if (own.color !== color) { own.color = color; this._raise(own); }
  }
}
