import * as THREE from 'three';
import { canBatch, forgetRanges } from '../systems/batch-space.js';
import { cullBatch, pixelsOf } from '../systems/batch-cull.js';
import { meter, CULL } from '../systems/frame-meter.js';
import { ownShadowMaterial } from '../systems/shadow-materials.js';
import { compact } from '../world/mesh-lod.js';
import { FLEET_ROW, fleetLighting, lampRow } from './ship-lighting.js';

const _m = new THREE.Matrix4(), _none = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * All ships in two draw calls a pass (hulls, turrets, boats, gates, brows and lines in one; bridge glass in the other)
 * and one for their doors, where every part of every ship had its own. The parts stay where they are in the ships' scene
 * graphs — the guns train, the gates lower, a boat is gone once it is launched — but leave the render passes (layer
 * mask) and are drawn here at their own world matrices, the same geometry in the same version for their distance.
 * What each hull kept in uniforms of its own (work lamps, night lighting, how clear the bridge windows are) is read from
 * a table, a row to a ship (ship-lighting.js). Interiors, drawn only for a ship the camera is on, stay meshes.
 */
export class FleetBatch {
  /** @param {any} sys ships.js @param {(m: THREE.Material) => THREE.Material} stylize */
  constructor(sys, stylize) {
    this.sys = sys;
    const list = sys.list, solid = [], glass = [];
    for (const s of list) {
      const V = s.visual, own = [V.ext, ...V.levels.filter((m) => m !== V.ext && !m.material.transparent), ...(V.boats || [])];
      if (V.gate) own.push(...V.gate.children);
      for (const m of own) solid.push({ mesh: m, s });
      for (const m of V.levels) if (m.material.transparent) glass.push({ mesh: m, s });
    }
    for (const gw of sys.gangways || []) solid.push({ mesh: gw.inner, s: null }, { mesh: gw.lines, s: null });
    const width = solid.length + glass.length;
    /** Instance → the ship whose lamps light it. */
    this.data = new THREE.DataTexture(new Float32Array(list.length * FLEET_ROW * 4), FLEET_ROW, list.length, THREE.RGBAFormat, THREE.FloatType);
    list.forEach((s, i) => { lampRow(s, this.data.image.data, i * FLEET_ROW * 4); this.data.image.data[i * FLEET_ROW * 4 + 18] = 0.64; });
    this.data.needsUpdate = true;
    const rows = () => { const t = new THREE.DataTexture(new Float32Array(width).fill(-1), width, 1, THREE.RedFormat, THREE.FloatType); t.needsUpdate = true; return t; };
    const rowS = rows(), rowG = rows();
    this.solid = this._batch(solid, fleetLighting(sys.game.render, stylize, rowS, this.data).hull, rowS, false);
    this.glass = glass.length ? this._batch(glass, fleetLighting(sys.game.render, stylize, rowG, this.data).glass, rowG, true) : null;
    this._frame = -1;
    this._doors();
  }

  _batch(items, material, rows, clear) {
    /** @type {Map<any, any>} */
    const geos = new Map();
    let verts = 0, corners = 0;
    for (const it of items) if (!geos.has(it.mesh.geometry)) {
      const g = packed(it.mesh.geometry);
      geos.set(it.mesh.geometry, { g, gid: -1 });
      verts += g.attributes.position.count; corners += g.index.count;
    }
    const M = new THREE.BatchedMesh(items.length, verts, corners, material), any = /** @type {any} */ (M), fleet = this;
    M.name = 'ships';
    ownShadowMaterial(M);
    M.frustumCulled = false;                     // (the parts are culled one by one, per pass)
    M.boundingSphere = new THREE.Sphere();       // (never measured: only read to order the scene's draws)
    M.sortObjects = clear; M.castShadow = !clear; M.receiveShadow = !clear; M.renderOrder = clear ? 2 : 0;
    M.matrixAutoUpdate = false;
    for (const e of geos.values()) e.gid = M.addGeometry(e.g);
    const cast = new Uint8Array(items.length);
    for (const it of items) {
      const e = geos.get(it.mesh.geometry), start = any._geometryInfo[e.gid].indexStart, R = it.mesh.userData.ranges;
      it.inst = M.addInstance(e.gid);
      it.on = false; M.setVisibleAt(it.inst, false);
      it.at = R ? R.flatMap((r) => [start + r.start, r.count]) : null;
      cast[it.inst] = it.mesh.castShadow ? 1 : 0;
      if (it.s && (clear || it.mesh === it.s.visual.ext)) rows.image.data[it.inst] = this.sys.list.indexOf(it.s);
      it.mesh.layers.mask = 0;
    }
    // (the mooring lines cast no shadow, and a shadow never needs the finest version)
    const level = new Uint8Array(items.length), at = items.map(() => null);
    for (const it of items) at[it.inst] = it.at;
    const seen = { at, level, least: 0, cast: null }, shade = { at, level, least: 1, cast };
    let sent = false;
    const tick = (r) => { if (!sent) { sent = true; forgetRanges(M); } fleet._tick(r); };
    any.onBeforeRender = (r, scene, camera) => { const was = meter.on ? meter.to(CULL) : -1; tick(r); pixelsOf(r, camera); cullBatch(M, camera, clear, seen); if (was >= 0) meter.to(was); };
    // (the outermost shadow map has a dot of some 15 cm: the third version, 5 cm off at most, casts the same shadow)
    any.onBeforeShadow = (r, o, camera, shadowCamera) => { const was = meter.on ? meter.to(CULL) : -1; tick(r); shade.least = shadowCamera.userData.map > 1 ? 2 : 1; cullBatch(M, shadowCamera, false, shade); if (was >= 0) meter.to(was); };
    this.sys.game.render.scene.add(M);
    return { M, items, level };
  }

  /** Once per rendered view: the instances follow their parts. */
  _tick(r) {
    const f = r.info.render.frame;
    if (f === this._frame) return;
    this._frame = f;
    const D = this.data.image.data, L = this.sys.list;
    for (let i = 0; i < L.length; i++) {
      const V = L[i].visual, w = V.lighting.now, o = i * FLEET_ROW * 4 + 16;
      if (D[o] !== Math.fround(w.light) || D[o + 1] !== Math.fround(w.alarm) || D[o + 2] !== Math.fround(w.opacity)) {
        D[o] = w.light; D[o + 1] = w.alarm; D[o + 2] = w.opacity;
        this.data.needsUpdate = true;
      }
    }
    for (const B of [this.solid, this.glass]) if (B) this._sync(B);
  }

  _sync({ M, items, level }) {
    const T = /** @type {any} */ (M)._matricesTexture, a = T.image.data;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      let on = true;
      for (let x = it.mesh; x; x = x.parent) if (!x.visible) { on = false; break; }
      if (on !== it.on) { it.on = on; M.setVisibleAt(it.inst, on); }
      if (!on) continue;
      if (it.at) level[it.inst] = it.mesh.userData.level;
      if (it.seen === it.mesh._mwV && it.seen !== undefined) continue;      // (still-walk.js: no new world matrix since)
      it.seen = it.mesh._mwV;
      const e = it.mesh.matrixWorld.elements, o = it.inst * 16;
      for (let k = 0; k < 15; k++) if (a[o + k] !== Math.fround(e[k])) { a.set(e, o); T.needsUpdate = true; break; }
    }
  }

  // ---------------------------------------------------------------- doors

  /** The doors of all ships near enough to show them: one instanced mesh, a ship's doors written again only when she or one of them has moved. */
  _doors() {
    const sys = this.sys, n = sys.list.reduce((k, s) => k + s.L.doors.length, 0);
    const im = this.doors = new THREE.InstancedMesh(sys.doorGeo, sys.doorMat, Math.max(1, n));
    im.name = 'ships'; im.count = 0; im.frustumCulled = false; im.matrixAutoUpdate = false;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (const s of sys.list) { s.visual.doors.layers.mask = 0; s._doorAt = -1; s._doorMat = new THREE.Matrix4().copy(_none); }
    sys.game.render.scene.add(im);
    /** Ships in the mesh, in order. @type {any[]} */
    this.shown = [];
  }

  /** After the ships' own drawing work of the frame (ships.js render). */
  render() {
    const im = this.doors, A = /** @type {Float32Array} */ (im.instanceMatrix.array), was = this.shown;
    let k = 0, n = 0, from = -1, to = 0;
    for (const s of this.sys.list) {
      const V = s.visual, c = V.doors.count;
      if (!c || s.sunk || !V.root.visible || !V.doors.visible) { s._doorAt = -1; continue; }
      if (s._doorAt !== n || was[k] !== s || s._doorMoved || moved(s._doorMat, s.mat, s.radius)) {
        s._doorMat.copy(s.mat); s._doorAt = n; s._doorMoved = false;
        const D = V.doors.instanceMatrix.array;
        for (let i = 0; i < c; i++) _m.fromArray(D, i * 16).premultiply(s.mat).toArray(A, (n + i) * 16);
        if (from < 0) from = n;
        to = n + c;
      }
      was[k++] = s; n += c;
    }
    was.length = k;
    im.count = n; im.visible = n > 0;
    if (from < 0) return;
    // (what was written in frames that were not drawn is still to be sent)
    const I = im.instanceMatrix;
    if (I.updateRanges.length > 7) { I.clearUpdateRanges(); from = 0; to = n; }
    I.addUpdateRange(from * 16, (to - from) * 16); I.needsUpdate = true;
  }
}

/** Whether any point of a ship has moved by a millimetre or so since `a`. */
function moved(a, b, radius) {
  const x = a.elements, y = b.elements;
  for (let k = 0; k < 11; k++) if (Math.abs(x[k] - y[k]) * radius > 0.001) return true;
  return Math.abs(x[12] - y[12]) > 0.001 || Math.abs(x[13] - y[13]) > 0.001 || Math.abs(x[14] - y[14]) > 0.001;
}

/** A geometry in the batch's layout: byte normals, colours in 16 bits, corners alike in place, normal and colour shared. */
function packed(geo) {
  let g = geo;
  if (!(g.attributes.normal.array instanceof Int8Array)) g = compact(new THREE.BufferGeometry().copy(geo));
  const C = g.attributes.color, m = g.attributes.position.count;
  if (!C.isInterleavedBufferAttribute) throw new Error('fleet batch: colours past 1 are not packed');
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.attributes.position);
  out.setAttribute('normal', g.attributes.normal);
  out.setAttribute('color', new THREE.BufferAttribute(C.data.array.subarray(0, m * 4), 4, true));
  out.setIndex(g.index);
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  out.boundingSphere = geo.boundingSphere;
  return out;
}

/** Behind the loading screen, once every part is there: the fleet's batch, or null where one call cannot draw many. */
export function createFleetBatch(sys, stylize) {
  return canBatch(sys.game.render) ? new FleetBatch(sys, stylize) : null;
}
