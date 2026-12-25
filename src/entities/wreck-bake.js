import * as THREE from 'three';
import { partLevels } from './vehicle-lod.js';

const _m = new THREE.Matrix4(), _b = new THREE.Matrix4(), _mi = new THREE.Matrix4(), _c = new THREE.Color();

/**
 * Bakes a vehicle's shown model into one vertex-coloured geometry, for a hulk that stays on the battlefield after the
 * vehicle itself has gone back to its pad (or for a turret thrown off by a cook-off). Positions are in world space,
 * or relative to `pivot` (a Vector3) when given. `only` bakes just that subtree, `skip` leaves one out.
 * `burnt` (0..1) chars it: soot-black with rust and grey ash in patches; otherwise it is only dulled and dirtied.
 * `level` takes the parts' simpler versions (vehicle-lod.js: 0 from 30 m, 1 from 120 m, 2 from 350 m) in place of the model.
 * `at` is the world matrix the subtree (`only`, else the shown model) stood at, for a version baked some frames later.
 * Glass, custom shaders, sprites and lines are left out.
 * @param {any} v vehicle @param {{only?: THREE.Object3D, skip?: THREE.Object3D, burnt?: number, pivot?: THREE.Vector3, level?: number, at?: THREE.Matrix4}} [o]
 * @returns {THREE.BufferGeometry|null}
 */
export function bakeHulk(v, o = {}) {
  const vis = v.visual;
  if (!vis || !vis.root) return null;
  vis.root.updateMatrixWorld(true);
  const parts = [], simple = o.level === undefined ? null : new Map();
  let nv = 0, ni = 0;
  const walk = (n, top) => {
    if (n !== top && !n.visible) return;
    if (o.skip && n === o.skip) return;
    if (n.isMesh && !n.isSkinnedMesh) {
      const m = n.material, g = n.geometry;
      if (m && !Array.isArray(m) && !m.isShaderMaterial && !m.transparent && g && g.attributes.position && g.attributes.normal && !(g.morphAttributes && g.morphAttributes.position)) {
        const inst = n.isInstancedMesh ? n.count : 1;
        parts.push(n);
        if (simple) {
          // (only the corners this version uses)
          const L = partLevels(n, vis), r = L.ranges[Math.min(/** @type {number} */ (o.level), L.ranges.length - 1)], used = new Map(), list = [];
          for (let k = r.start; k < r.start + r.count; k++) { const c = L.geo.index ? L.geo.index.getX(k) : k; let id = used.get(c); if (id === undefined) used.set(c, id = used.size); list.push(id); }
          simple.set(n, { geo: L.geo, from: [...used.keys()], list });
          nv += used.size * inst; ni += list.length * inst;
        } else { const pc = g.attributes.position.count; nv += pc * inst; ni += (g.index ? g.index.count : pc) * inst; }
      }
    }
    for (const c of n.children) walk(c, top);
  };
  const top = o.only || vis.full || vis.root;
  walk(top, top);
  // (the proxy group holds a duplicate of the model; never bake it)
  if (!nv) return null;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Uint8Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const burnt = o.burnt || 0, px = o.pivot ? o.pivot.x : 0, py = o.pivot ? o.pivot.y : 0, pz = o.pivot ? o.pivot.z : 0;
  // (from where it stands now back to where it stood)
  const back = o.at && !o.at.equals(top.matrixWorld) ? new THREE.Matrix4().copy(top.matrixWorld).invert().premultiply(o.at) : null;
  let vo = 0, io = 0;
  const put = (n, M) => {
    if (back) M = _b.multiplyMatrices(back, M);
    const S = simple && simple.get(n), g = S ? S.geo : n.geometry, count = S ? S.from.length : g.attributes.position.count, e = M.elements, ps = g.attributes.position, ns = g.attributes.normal, cs = n.material.vertexColors ? g.attributes.color : null;
    const mc = n.material.color || _c.setRGB(1, 1, 1);
    _mi.copy(M).invert().transpose();
    const q = _mi.elements;
    for (let c = 0; c < count; c++) {
      const k = S ? S.from[c] : c, x = ps.getX(k), y = ps.getY(k), z = ps.getZ(k), w = (vo + c) * 3;
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      pos[w] = wx - px; pos[w + 1] = wy - py; pos[w + 2] = wz - pz;
      const nx = ns.getX(k), ny = ns.getY(k), nz = ns.getZ(k);
      const ox = q[0] * nx + q[4] * ny + q[8] * nz, oy = q[1] * nx + q[5] * ny + q[9] * nz, oz = q[2] * nx + q[6] * ny + q[10] * nz;
      const l = 1 / (Math.hypot(ox, oy, oz) || 1);
      nor[w] = ox * l; nor[w + 1] = oy * l; nor[w + 2] = oz * l;
      let r = mc.r, gg = mc.g, b = mc.b;
      if (cs) { r *= cs.getX(k); gg *= cs.getY(k); b *= cs.getZ(k); }
      // patches by world position: soot, rust, ash (burnt); grime and scorch (just wrecked)
      const h = Math.sin(wx * 2.1 + wz * 1.7) * Math.sin(wy * 2.9 - wx * 0.7) * 0.5 + 0.5;
      const lum = 0.3 * r + 0.55 * gg + 0.15 * b;
      if (burnt > 0) {
        const soot = 0.04 + lum * 0.1, rust = h > 0.82 ? 1 : 0, ash = h < 0.1 ? 1 : 0;
        r = soot + rust * 0.11 + ash * 0.12; gg = soot * 0.9 + rust * 0.07 + ash * 0.115; b = soot * 0.85 + rust * 0.03 + ash * 0.11;
      } else {
        const k2 = 0.55 + 0.25 * h, dirt = 1 - h;
        r = r * k2 + 0.05 * dirt; gg = gg * k2 + 0.04 * dirt; b = b * k2 + 0.02 * dirt;
      }
      col[w] = Math.min(255, r * 255 + 0.5); col[w + 1] = Math.min(255, gg * 255 + 0.5); col[w + 2] = Math.min(255, b * 255 + 0.5);
    }
    const ix = g.index;
    if (S) for (const c of S.list) idx[io++] = c + vo;
    else if (ix) for (let k = 0; k < ix.count; k++) idx[io++] = ix.getX(k) + vo;
    else for (let k = 0; k < ps.count; k++) idx[io++] = k + vo;
    vo += count;
  };
  for (const n of parts) {
    if (n.isInstancedMesh) for (let q = 0; q < n.count; q++) { n.getMatrixAt(q, _m); _m.premultiply(n.matrixWorld); put(n, _m); }
    else put(n, n.matrixWorld);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  return geo;
}

let _mat = null;
/** The one material every hulk shares (vertex colours; shadows through the renderer's setup). */
export function hulkMaterial(render) {
  if (_mat) return _mat;
  _mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  if (render && render.setupMaterial) render.setupMaterial(_mat);
  return _mat;
}
