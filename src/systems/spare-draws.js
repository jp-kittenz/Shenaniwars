// Work three.js does for the picture that changes nothing in it.
//
// three hands a program the whole set of lights again whenever it is taken up, and three dozen programs take turns through
// one picture: a hundred calls of settings the program already holds, each compared or flattened number by number first.
// Within one render nothing about the lights, their shadow matrices or the cascades changes, so what a program was given
// once in it is not given again.

/** What is the same for every material of a render, beside the lights three marks itself (`needsUpdate`). */
const SAME = new Set(['directionalShadowMatrix', 'spotLightMatrix', 'pointShadowMatrix', 'CSM_cascades']);

/** Numbers in a uniform of each type of plain floats (gl.FLOAT, FLOAT_VEC2 ... FLOAT_MAT4). */
const WIDE = /** @type {Record<number, number>} */ ({ 0x1406: 1, 0x8b50: 2, 0x8b51: 3, 0x8b52: 4, 0x8b5b: 9, 0x8b5c: 16 });

const _one = new Float32Array(1), _three = new Float32Array(3), _all = new Float32Array(16);
/**
 * three's own setters of the three commonest types, for one kind of memory each. (Fractions go to the GPU in a list: handed
 * over one by one each is an object.) @type {Record<number, (this: any, gl: any, v: any) => void>}
 */
const SET = {
  0x1406(gl, v) {
    if (this.cache[0] === v) return;
    _one[0] = this.cache[0] = v; gl.uniform1fv(this.addr, _one);
  },
  0x8b51(gl, v) {
    const c = this.cache; let x, y, z;
    if (v.x !== undefined) { x = v.x; y = v.y; z = v.z; } else if (v.r !== undefined) { x = v.r; y = v.g; z = v.b; } else { x = v[0]; y = v[1]; z = v[2]; }
    if (c[0] === x && c[1] === y && c[2] === z) return;
    _three[0] = c[0] = x; _three[1] = c[1] = y; _three[2] = c[2] = z;
    gl.uniform3fv(this.addr, _three);
  },
  0x8b5c(gl, v) {
    const c = this.cache, e = v.elements || v; let same = true;
    for (let i = 0; i < 16; i++) { const x = e[i]; if (c[i] !== x) { c[i] = x; same = false; } }
    if (same) return;
    _all.set(c); gl.uniformMatrix4fv(this.addr, false, _all);
  },
};

/**
 * three remembers what each uniform was set to in a list that takes anything, where every fraction is an object of its own:
 * some 30 KB of them a frame. Lists of plain numbers instead; they start at 0, as the uniforms themselves do.
 * @param {any[]} seq
 */
function plainCaches(seq) {
  for (let i = 0; i < seq.length; i++) {
    const u = seq[i], n = WIDE[u.type];
    if (u.seq) plainCaches(u.seq);
    else if (n && u.size === undefined && Array.isArray(u.cache)) {
      const c = new Float64Array(n);
      // (one set already keeps what it was set to)
      for (let k = 0; k < n && k < u.cache.length; k++) c[k] = u.cache[k];
      u.cache = c;
      if (SET[u.type]) u.setValue = SET[u.type];
    }
  }
}

/**
 * Takes the place of three's own upload loop. The class is not exported: it is reached through a program once there is one.
 * @param {any} renderer  @returns {boolean} whether it is in place
 */
export function spareUniforms(renderer) {
  const list = renderer.info.programs, first = list && list[0];
  if (!first) return false;
  const Uniforms = first.getUniforms().constructor;
  if (Uniforms._spare) { Uniforms._spare = renderer; return true; }
  if (typeof Uniforms.upload !== 'function') return true;
  Uniforms._spare = renderer;
  const set = Uniforms.prototype.setValue;
  Uniforms.prototype.setValue = function (/** @type {any} */ gl, /** @type {string} */ name, /** @type {any} */ value, /** @type {any} */ textures) {
    if (this._plain === undefined) { this._plain = true; plainCaches(this.seq); }
    set.call(this, gl, name, value, textures);
  };
  Uniforms.upload = (/** @type {any} */ gl, /** @type {any[]} */ seq, /** @type {any} */ values, /** @type {any} */ textures) => {
    const frame = Uniforms._spare.info.render.frame;
    for (let i = 0, n = seq.length; i !== n; ++i) {
      const u = seq[i], v = values[u.id], state = v.needsUpdate;
      if (state === false) continue;
      if (u._same === undefined) u._same = SAME.has(u.id);
      if (state === true || u._same) {
        // (the frame counts every render call, so a second scene or camera starts afresh)
        // (each material has a list of cascades of its own, all with the same numbers in it)
        if (u._at === frame && (u._of === v.value || u.id === 'CSM_cascades')) continue;
        u._at = frame; u._of = v.value;
      }
      u.setValue(gl, v.value, textures);
    }
  };
  return true;
}

/** Whether a model has nothing to draw in this pass: a batch with none of its instances in sight, an instanced mesh of none. @param {any} o @param {any} geometry */
function empty(o, geometry) {
  if (o.isBatchedMesh) return o._multiDrawCount === 0;
  return (o.isInstancedMesh && o.count === 0) || geometry.drawRange.count === 0 || (geometry.isInstancedBufferGeometry && geometry.instanceCount === 0);
}

/**
 * three sets everything up for such a model (program, lights, textures, buffers) and then draws nothing: some fifty times a
 * frame, as many as there are real draws, since what a batch shows is only known in its onBeforeRender.
 * @param {any} renderer
 */
export function skipEmpty(renderer) {
  const draw = renderer.renderBufferDirect;
  renderer.renderBufferDirect = (/** @type {any} */ camera, /** @type {any} */ scene, /** @type {any} */ geometry, /** @type {any} */ material, /** @type {any} */ object, /** @type {any} */ group) => {
    if (!empty(object, geometry)) draw(camera, scene, geometry, material, object, group);
  };
}
