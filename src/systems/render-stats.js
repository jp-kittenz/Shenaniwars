/**
 * What one frame costs the GPU, split by pass and by owner (the game system a mesh belongs to). One frame is sampled on
 * request: begin() listens to every draw the renderer submits, end() adds them up. Nothing is hooked in between, so
 * other frames pay nothing. Shared by the debug HUD (ui/hud.js) and tools/render-audit.mjs.
 */

/**
 * `draws`: models drawn (above `calls` where one call draws many: the vehicle and soldier batches). The batches' calls stand in a
 * row of their own; their triangles are counted for the vehicles they belong to.
 * @typedef {{owner: string, calls: number, main: number, shadow: number, other: number, tris: number, shadowTris: number, draws: number}} OwnerRow
 */

/** How deep the scan for owners looks into a game system's fields. */
const SCAN_DEPTH = 2;

/** How long the graphics chip itself works on a frame, where the browser tells (EXT_disjoint_timer_query_webgl2): one frame at a time, read when it is ready. */
export class GpuTimer {
  /** @param {any} gl */
  constructor(gl) {
    this.gl = gl; this.ext = gl.createQuery ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
    this.query = null; this.asked = false; this.wait = 0;
    /** Milliseconds of the last frame measured; -1: none yet. */
    this.ms = -1;
  }

  /** True when this frame is measured (`end` it then). */
  begin() {
    const { gl, ext } = this;
    if (!ext) return false;
    if (this.asked) {
      if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return false;
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.ms = gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
      this.asked = false; this.wait = 8;
    }
    if (this.wait-- > 0) return false;
    this.query = this.query || gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, this.query);
    return true;
  }

  end() { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.asked = true; }
}

export class RenderStats {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** The last sampled frame (null until the first). @type {ReturnType<RenderStats['_sum']>|null} */
    this.last = null;
    this.armed = false;
    /** @type {{o: any, pass: string, models: number, calls: number, tris: number, parts: Map<any, number[]>|null}[]} */
    this._draws = [];
    this._draw = null;
    /** Object3D → the game system field holding it. @type {WeakMap<object, string>} */
    this._held = new WeakMap();
    /** Root of a vehicle or ship → the vehicle or 'ships'. @type {Map<object, any>} */
    this._roots = new Map();
    const rr = game.render.renderer, gl = rr.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.device = {
      multiDraw: rr.extensions.has('WEBGL_multi_draw'),
      webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      gpu: String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
      canvasAA: !!(gl.getContextAttributes() || {}).antialias,
    };
  }

  /** Listens to the draws of the next frame. */
  begin() {
    this._draws.length = 0;
    if (this.armed) return;
    const R = this.game.render, rr = R.renderer, info = rr.info.render, draws = this._draws, draw = rr.renderBufferDirect;
    this.armed = true;
    this._draw = draw;
    // (the shadow maps pass no scene; the full-screen passes draw a bare quad)
    rr.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      const calls = info.calls, tris = info.triangles;
      draw(camera, scene, geometry, material, object, group);
      if (info.calls === calls) return;
      const pass = scene === null ? 'shadow' : scene === R.scene ? 'main' : scene === R.fxScene ? 'smoke' : scene === R.vmScene ? 'viewmodel'
        : R.post && object === R.post.quad ? 'post' : 'other';
      // (one instanced call draws many: the men of a soldier batch, the crates of a pile)
      const n = object.isBatchedMesh ? object._multiDrawCount : object.isInstancedMesh ? object.count : geometry.isInstancedBufferGeometry && geometry.instanceCount < 1e6 ? geometry.instanceCount : 1;
      draws.push({ o: object, pass, models: n * (info.calls - calls), calls: info.calls - calls, tris: info.triangles - tris, parts: object.isBatchedMesh && object.userData.page ? batchParts(object) : null });
    };
  }

  /** After the frame: sums it up in `last`. Does nothing when no frame was asked for. */
  end() {
    if (!this.armed) return null;
    this.game.render.renderer.renderBufferDirect = this._draw;
    this.armed = false;
    this.last = this._sum();
    this._draws.length = 0;
    return this.last;
  }

  _sum() {
    const g = this.game, R = g.render, info = R.renderer.info;
    this._roots.clear();
    for (const v of g.vehicles.list) if (v.visual && v.visual.root) this._roots.set(v.visual.root, v);
    for (const s of g.ships.list) if (s.visual && s.visual.root) this._roots.set(s.visual.root, 'ships');
    /** @type {Map<string, OwnerRow>} */
    const owners = new Map();
    /** @type {Record<string, number>} */
    const passes = { main: 0, shadow: 0, viewmodel: 0, smoke: 0, post: 0, other: 0 };
    let shadowTris = 0, scanned = false;
    const rowOf = (/** @type {string} */ owner) => {
      let row = owners.get(owner);
      if (!row) owners.set(owner, row = { owner, calls: 0, main: 0, shadow: 0, other: 0, tris: 0, shadowTris: 0, draws: 0 });
      return row;
    };
    const add = (/** @type {OwnerRow} */ row, /** @type {string} */ pass, /** @type {number} */ tris, /** @type {number} */ n) => {
      row.tris += tris; row.draws += n;
      if (pass === 'shadow') row.shadowTris += tris;
    };
    for (const d of this._draws) {
      passes[d.pass] += d.calls;
      if (d.pass === 'shadow') shadowTris += d.tris;
      let owner = d.pass === 'post' ? 'post-processing' : this._ownerOf(d.o);
      if (!owner && !scanned) { this._scan(); scanned = true; owner = this._ownerOf(d.o); }
      // (nobody's, and remembered as such: looked for again at every count, one full-screen triangle cost 20-50 ms each time)
      if (!owner) this._held.set(d.o, owner = `? ${d.o.type} ${d.o.geometry?.attributes?.position?.count || 0}v`);
      const row = rowOf(owner);
      row.calls += d.calls;
      row[d.pass === 'main' || d.pass === 'shadow' ? d.pass : 'other'] += d.calls;
      if (d.parts) for (const [v, [n, tris]] of d.parts) add(rowOf(vehicleOwner(v)), d.pass, tris, n);
      else add(row, d.pass, d.tris, d.models);
    }
    // Lights compiled into every lit material (a visible light counts even while its intensity is zero)
    const lights = { dir: 0, hemi: 0, point: 0, spot: 0, total: 0 };
    R.scene.traverseVisible((/** @type {any} */ o) => {
      if (!o.isLight) return;
      lights.total++;
      if (o.isDirectionalLight) lights.dir++; else if (o.isHemisphereLight) lights.hemi++; else if (o.isPointLight) lights.point++; else if (o.isSpotLight) lights.spot++;
    });
    const el = R.renderer.domElement;
    return {
      calls: info.render.calls, tris: info.render.triangles, shadowTris, passes,
      geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs ? info.programs.length : 0,
      lights, dpr: R.devicePixelRatio * R.resScale, dprMin: R.devicePixelRatio * R.minScale, dprMax: R.devicePixelRatio,
      width: R.pixelWidth, height: R.pixelHeight, outWidth: el.width, outHeight: el.height, fxaa: R.picture.fxaa, sharp: R.picture.sharp, msaa: R.post ? R.post.sceneRT.samples : 0, ssao: !!R.quality.ssao, mobile: R.mobile,
      owners: [...owners.values()].sort((a, b) => b.tris - a.tris),
    };
  }

  /** @param {any} o @returns {string} '' when nothing claims it */
  _ownerOf(o) {
    for (let x = o; x; x = x.parent) {
      const r = this._roots.get(x);
      if (r) return typeof r === 'string' ? r : vehicleOwner(r);
    }
    for (let x = o; x; x = x.parent) {
      if (x.name) return x.name;
      const h = this._held.get(x);
      if (h) return h;
    }
    return '';
  }

  /** Finds which system holds each object: the fields of every game system, a couple of levels deep. */
  _scan() {
    const g = this.game, held = this._held, systems = new Set([g, g.render, ...Object.values(g)]);
    const visit = (/** @type {any} */ v, /** @type {string} */ label, /** @type {number} */ depth) => {
      if (!v || typeof v !== 'object') return;
      if (v.isObject3D) { if (!v.isScene && !held.has(v)) held.set(v, label); return; }
      if (depth > SCAN_DEPTH || (depth && systems.has(v))) return;
      if (v.isMaterial || v.isBufferGeometry || v.isTexture || ArrayBuffer.isView(v)) return;
      if (Array.isArray(v)) { if (v.length < 5000) for (const e of v) visit(e, label, depth + 1); return; }
      if (v instanceof Map) { for (const e of v.values()) visit(e, label, depth + 1); return; }
      for (const f of Object.keys(v)) { const x = v[f]; if (x && typeof x === 'object') visit(x, depth ? label : `${label}.${f}`, depth + 1); }
    };
    if (g.render.sky) held.set(g.render.sky, 'sky');
    for (const k of Object.keys(g)) if (k !== 'soldiers' && k !== 'map' && k !== 'render' && k !== 'renderStats') visit(g[k], k, 0);
  }
}

/** What a vehicle batch has just drawn: vehicle → [models, triangles]. @param {any} o */
function batchParts(o) {
  const out = new Map(), ids = o._indirectTexture.image.data, who = o.userData.page.who;
  for (let i = 0; i < o._multiDrawCount; i++) {
    const v = who[ids[i]];
    if (!v) continue;
    const e = out.get(v) || [0, 0];
    e[0]++; e[1] += o._multiDrawCounts[i] / 3;
    out.set(v, e);
  }
  return out;
}

/** @param {any} v */
function vehicleOwner(v) {
  return v.def.static ? 'vehicles: emplacements' : !v.alive ? 'vehicles: wrecks' : v._proxyOn ? 'vehicles: parked stand-ins' : v.occupied ? 'vehicles: crewed' : 'vehicles: empty';
}
