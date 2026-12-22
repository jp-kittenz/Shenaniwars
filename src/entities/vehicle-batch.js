import * as THREE from 'three';

/**
 * Shared vehicle batches: every vehicle that is not right by the camera is drawn from a handful of BatchedMeshes
 * (one per material class) instead of one draw call per part per vehicle in every pass.
 *  - Proxies (vehicle.js bakeProxy): a parked vehicle's parts baked in its root's frame, one instance per material
 *    class; the instance follows the root (a vehicle lashed to a deck moves with the ship).
 *  - Live parts: a crewed or moving vehicle beyond LIVE_NEAR keeps its full scene graph — the rotors spin, the turret
 *    turns, the gear folds — but its plain parts leave the render passes (layer mask) and are drawn from the batch at
 *    their own world matrices, copied every frame. Nothing is simplified: the same geometry at the same pose.
 *  - Glass (one transparent batch, sorted back to front) for both.
 * Each instance's colour is its material's colour (the batch material is white), so per-vehicle paint, a wreck's
 * darkening and tinted parts all fold into one material. With WEBGL_multi_draw a batch is one draw call per pass;
 * without it three.js draws each instance in turn, so live parts are not batched there (no gain, only the overhead).
 */

export const LAYER_ON = 1, LAYER_OFF = 0;
/** Live parts are batched beyond this distance (90 m: inside it the treads animate and the cab interior shows). */
export const LIVE_NEAR2 = 90 * 90;
const PLAIN_OBC = THREE.Material.prototype.onBeforeCompile;
const _c = new THREE.Color(), _m = new THREE.Matrix4();

/** Material class: everything but the colour (that goes per instance). */
function sigOf(m, renderOrder) {
  return [m.type, m.side, !!m.flatShading, !!m.vertexColors, m.emissive ? m.emissive.getHex() : -1, m.emissiveIntensity,
    m.transparent, m.opacity, m.depthWrite, m.depthTest, m.roughness, m.metalness, m.toneMapped, m.fog, m.blending,
    m.polygonOffset ? `${m.polygonOffsetFactor},${m.polygonOffsetUnits}` : '', m.onBeforeCompile === PLAIN_OBC ? 0 : 1,
    m.defines && m.defines.RIM_K, renderOrder | 0].join('|');
}

/** Parts the live batch can draw: plain-material meshes (no textures, custom shaders, skinning or morphs). */
export function batchable(o) {
  if (!o.isMesh || o.isSkinnedMesh || o.isBatchedMesh || o.instanceColor) return false;
  const m = o.material;
  if (!m || Array.isArray(m) || m.isShaderMaterial || m.map || m.alphaMap || m.alphaTest > 0 || m.wireframe) return false;
  if (m.transparent && !o.renderOrder) return false;   // (sorted glass only: other blended parts keep their own order)
  const g = o.geometry;
  if (!g || !g.attributes.position || (g.morphAttributes && g.morphAttributes.position) || g.groups.length > 1) return false;
  return o.isInstancedMesh ? o.count > 0 && o.count <= 64 : true;
}

/** The batch layout of a geometry: position, normal, and colour (normalised bytes) when the material uses it; indexed. */
function canon(geo, vc) {
  const P = geo.attributes.position, N = geo.attributes.normal, C = geo.attributes.color, n = P.count;
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { pos[k * 3] = P.getX(k); pos[k * 3 + 1] = P.getY(k); pos[k * 3 + 2] = P.getZ(k); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const ix = geo.index;
  const idx = n > 65535 ? new Uint32Array(ix ? ix.count : n) : new Uint16Array(ix ? ix.count : n);
  if (ix) for (let k = 0; k < ix.count; k++) idx[k] = ix.getX(k); else for (let k = 0; k < n; k++) idx[k] = k;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  if (N) {
    const nor = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { nor[k * 3] = N.getX(k); nor[k * 3 + 1] = N.getY(k); nor[k * 3 + 2] = N.getZ(k); }
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  } else g.computeVertexNormals();
  if (vc) {
    const col = new Uint8Array(n * 3);
    if (C) for (let k = 0; k < n; k++) {
      col[k * 3] = Math.min(1, C.getX(k)) * 255 + 0.5 | 0; col[k * 3 + 1] = Math.min(1, C.getY(k)) * 255 + 0.5 | 0; col[k * 3 + 2] = Math.min(1, C.getZ(k)) * 255 + 0.5 | 0;
    } else col.fill(255);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  }
  return g;
}

class Batch {
  constructor(mgr, src, renderOrder) {
    const mat = src.clone();
    if (mat.color) mat.color.setRGB(1, 1, 1);
    // (the same shader set-up as the vehicles' own: cascaded shadows and the stylised rim)
    if (src.onBeforeCompile !== PLAIN_OBC && mgr.setup) mgr.setup(mat);
    this.vc = !!src.vertexColors;
    this.mesh = new THREE.BatchedMesh(256, 1 << 16, 1 << 17, mat);
    const M = this.mesh;
    M.name = 'vehicleBatch';
    M.frustumCulled = false;                     // (instances are culled one by one, per pass)
    M.perObjectFrustumCulled = true;
    M.sortObjects = !!src.transparent;
    M.castShadow = !src.transparent; M.receiveShadow = true;
    M.renderOrder = renderOrder | 0;
    M.visible = false;
    const obr = M.onBeforeRender, obs = M.onBeforeShadow;
    M.onBeforeRender = function (r, ...a) { mgr._tick(r); return obr.call(this, r, ...a); };
    M.onBeforeShadow = function (r, ...a) { mgr._tick(r); return obs.call(this, r, ...a); };
    this.verts = 0; this.inds = 0; this.instances = 0;
    mgr.scene.add(M);
  }

  /** Adds a geometry already in the batch layout; makes room (compacts, then grows) when full. */
  add(geo) {
    const M = this.mesh, nv = geo.attributes.position.count, ni = geo.index.count;
    const fits = () => M._nextVertexStart + nv <= M.maxVertexCount && M._nextIndexStart + ni <= M.maxIndexCount;
    if (!fits()) M.optimize();
    if (!fits()) {
      let V = M.maxVertexCount, I = M.maxIndexCount;
      while (M._nextVertexStart + nv > V) V = Math.ceil(V * 1.5);
      while (M._nextIndexStart + ni > I) I = Math.ceil(I * 1.5);
      M.setGeometrySize(V, I);
    }
    return M.addGeometry(geo);
  }

  instance(gid) {
    const M = this.mesh;
    if (M._instanceInfo.length >= M.maxInstanceCount && M._availableInstanceIds.length === 0) M.setInstanceCount(M.maxInstanceCount * 2);
    this.instances++;
    M.visible = true;
    return M.addInstance(gid);
  }

  drop(inst) { this.mesh.deleteInstance(inst); if (--this.instances === 0) this.mesh.visible = false; }
}

export class VehicleBatches {
  /**
   * @param {THREE.Scene} scene
   * @param {(m: THREE.Material) => THREE.Material} setup  the vehicles' material set-up (cascaded shadows, rim)
   * @param {THREE.WebGLRenderer|null} renderer
   */
  constructor(scene, setup, renderer) {
    this.scene = scene; this.setup = setup;
    /** WEBGL_multi_draw: a batch is one call; without it live parts stay as they are. */
    this.multiDraw = !!(renderer && renderer.extensions && renderer.extensions.has('WEBGL_multi_draw'));
    /** @type {Map<string, Batch>} */
    this.batches = new Map();
    /** live-batched geometry per batch: source geometry → {gid, refs, ver} */
    this._geo = new Map();
    /** @type {Set<any>} vehicles with instances in the batches */
    this.active = new Set();
    this._frame = -1;
    this.stats = { proxies: 0, live: 0, items: 0 };
  }

  _batch(mat, renderOrder) {
    const k = sigOf(mat, renderOrder);
    let b = this.batches.get(k);
    if (!b) this.batches.set(k, b = new Batch(this, mat, renderOrder));
    return b;
  }

  /** Once per rendered frame (the first batch drawn, shadow pass or scene): instances follow their vehicles. */
  _tick(r) {
    const f = r.info.render.frame;
    if (f === this._frame) return;
    this._frame = f;
    for (const v of this.active) this._sync(v);
  }

  _sync(v) {
    const R = v._vb, root = v.visual.root;
    let shown = true;
    for (let o = root; o; o = o.parent) if (!o.visible) { shown = false; break; }
    let lost = false;
    for (const it of R.items) {
      const M = it.b.mesh;
      let on = shown && (it.part && !it.pg ? R.mode === 'live' : R.proxyOn);
      if (on && it.part) {
        let o = it.part;
        for (; o && o !== root; o = o.parent) if (!o.visible) { on = false; break; }
        // (a part taken off the vehicle — a turret thrown clear — goes back to drawing itself)
        if (!o) { it.lost = lost = true; on = false; }
      }
      if (on !== it.on) { it.on = on; M.setVisibleAt(it.inst, on); }
      if (!on) continue;
      if (!it.part) M.setMatrixAt(it.inst, root.matrixWorld);
      else if (it.sub >= 0) { it.part.getMatrixAt(it.sub, _m); M.setMatrixAt(it.inst, _m.premultiply(it.part.matrixWorld)); }
      else M.setMatrixAt(it.inst, it.part.matrixWorld);
      const c = it.mat.color;
      if (c && (c.r !== it.cr || c.g !== it.cg || c.b !== it.cb)) { it.cr = c.r; it.cg = c.g; it.cb = c.b; M.setColorAt(it.inst, c); }
      if (it.src && it.src.attributes.position.version !== it.ver) this._refresh(it);
    }
    if (lost) { this._dropItems(R, (it) => !!it.lost); this._touch(v); }
  }

  _rec(v) {
    if (!v._vb) v._vb = { mode: null, proxyOn: false, items: [] };
    return v._vb;
  }

  /** Registers a part's geometry in a batch (shared by every vehicle using the same geometry). */
  _geoOf(b, src) {
    let G = this._geo.get(b);
    if (!G) this._geo.set(b, G = new Map());
    let e = G.get(src);
    if (!e) { const cg = canon(src, b.vc); e = { gid: b.add(cg), refs: 0, ver: src.attributes.position.version }; G.set(src, e); cg.dispose(); }
    e.refs++;
    return e;
  }

  _unGeo(b, src) {
    const G = this._geo.get(b), e = G && G.get(src);
    if (!e || --e.refs > 0) return;
    G.delete(src);
    b.mesh.deleteGeometry(e.gid);
  }

  /** A part's geometry was edited in place (a track thrown): the batch copy is rewritten. */
  _refresh(it) {
    const G = this._geo.get(it.b), e = G && G.get(it.src);
    it.ver = it.src.attributes.position.version;
    if (!e || e.ver === it.ver) return;
    e.ver = it.ver;
    const cg = canon(it.src, it.b.vc);
    try { it.b.mesh.setGeometryAt(e.gid, cg); } catch { /* (grown past its reserved space: left as it was) */ }
    cg.dispose();
  }

  /** One instance: a proxy group (part null), a live part (sub: its instance in an InstancedMesh), or the glass shown
   *  with the proxy (pg). */
  _item(R, b, inst, part, sub, mat, src, pg) {
    const it = { b, inst, part, sub, mat, src, pg, on: true, lost: false, cr: NaN, cg: NaN, cb: NaN, gid: -1, ver: src ? src.attributes.position.version : 0 };
    R.items.push(it);
    this.stats.items++;
    return it;
  }

  _dropItems(R, pred) {
    const keep = [];
    for (const it of R.items) {
      if (!pred(it)) { keep.push(it); continue; }
      it.b.drop(it.inst);
      if (it.src) this._unGeo(it.b, it.src);
      if (it.part) it.part.layers.mask = LAYER_ON;
      if (!it.part && it.gid >= 0) it.b.mesh.deleteGeometry(it.gid);
      this.stats.items--;
    }
    R.items = keep;
  }

  _touch(v) { const R = v._vb; if (R && R.items.length) this.active.add(v); else this.active.delete(v); }

  // ---------------------------------------------------------------- proxies

  /**
   * Replaces a vehicle's baked proxy: `groups` are geometries in the root's frame (batch layout), each with the
   * material it stands for. The vehicle's glass joins the transparent batch while the proxy shows.
   * @param {any} v @param {{geo: THREE.BufferGeometry, mat: THREE.Material}[]} groups
   */
  setProxy(v, groups) {
    const R = this._rec(v);
    this._dropItems(R, (it) => !it.part || it.pg);
    for (const G of groups) {
      const b = this._batch(G.mat, 0), gid = b.add(G.geo);
      const it = this._item(R, b, b.instance(gid), null, -1, G.mat, null, false);
      it.gid = gid;
      b.mesh.setVisibleAt(it.inst, false); it.on = false;
      G.geo.dispose();
    }
    // (glass is outside the baked model: drawn from the glass batch at its own matrix while proxied)
    const gl = v.visual.glass;
    if (gl && batchable(gl)) {
      const b = this._batch(gl.material, gl.renderOrder), e = this._geoOf(b, gl.geometry);
      const it = this._item(R, b, b.instance(e.gid), gl, -1, gl.material, gl.geometry, true);
      b.mesh.setVisibleAt(it.inst, false); it.on = false;
    }
    this.stats.proxies++;
    this._touch(v);
  }

  /** Proxy items' geometries are their own: freed with their instances. */
  clearProxy(v) {
    const R = v._vb;
    if (!R) return;
    this._dropItems(R, (it) => !it.part || it.pg);
    R.proxyOn = false;
    this._touch(v);
  }

  /** Shows the batched proxy (or hides it); the glass leaves its own pass with it. */
  showProxy(v, on) {
    const R = this._rec(v);
    R.proxyOn = on;
    for (const it of R.items) if (it.pg) it.part.layers.mask = on ? LAYER_OFF : LAYER_ON;
    this._touch(v);
  }

  // ---------------------------------------------------------------- live parts

  /** The vehicle's plain parts (and glass) leave the render passes and are drawn from the batches. */
  attachLive(v) {
    if (!this.multiDraw) return false;
    const R = this._rec(v);
    if (R.mode === 'live') return true;
    const vis = v.visual, parts = [];
    vis.root.traverse((o) => { if (o !== vis.proxy && batchable(o) && !isUnder(o, vis.proxy)) parts.push(o); });
    for (const o of parts) {
      const b = this._batch(o.material, o.renderOrder), e = this._geoOf(b, o.geometry);
      if (o.isInstancedMesh) for (let q = 0; q < o.count; q++) { this._item(R, b, b.instance(e.gid), o, q, o.material, o.geometry, false); if (q) e.refs++; }
      else this._item(R, b, b.instance(e.gid), o, -1, o.material, o.geometry, false);
      o.layers.mask = LAYER_OFF;
    }
    R.mode = 'live';
    this.stats.live++;
    this._touch(v);
    return true;
  }

  /** Back to the full scene graph (near the camera, boarded, or about to show its proxy). */
  detachLive(v) {
    const R = v._vb;
    if (!R || R.mode !== 'live') return;
    this._dropItems(R, (it) => !!it.part && !it.pg);
    R.mode = null;
    this.stats.live--;
    this._touch(v);
  }

  /** Every instance of a vehicle gone (vehicle removed for good). */
  release(v) { this.detachLive(v); this.clearProxy(v); }

  /** Draw calls the batches can cost per pass (one each with multi-draw). */
  get count() { return this.batches.size; }
}

function isUnder(o, anc) { if (!anc) return false; for (let x = o.parent; x; x = x.parent) if (x === anc) return true; return false; }
