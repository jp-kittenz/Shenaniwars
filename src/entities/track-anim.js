import * as THREE from 'three';

/**
 * Running tracks on tracked vehicles. The track shoes (cleats) on the top and bottom runs of each track loop are
 * tagged per vertex at build time (aTrack: ±1 left / ±2 right, + on the top run, − on the bottom run); the vertex
 * shader slides them along the run by the distance that side's track has travelled, modulo the shoe pitch, so the
 * tread runs with the ground speed: the bottom run stays put on the ground while the top run goes forward, and in
 * a pivot turn the two sides run in opposite directions. Only near the camera and only when it moves (two uniforms).
 */

const PITCH = 0.17;
/** Cleat colour (kit.js 0x24241f, linear) as hue ratios: per-face jitter and baked occlusion keep them. */
const isCleat = (r, g, b) => r > 0.004 && r < 0.03 && Math.abs(g / r - 1) < 0.012 && b / r > 0.745 && b / r < 0.81;

/** Tags the cleats of a tracked hull and patches its material. Returns the animation record or null. */
export function setupTrackAnim(v) {
  const def = v.def, vis = v.visual;
  if (def.kind !== 'ground' || def.maxSteer !== 0 || !vis || !vis.hull || !def.wheels || !def.wheels.length) return null;
  const geo = vis.hull.geometry, P = geo.attributes.position, C = geo.attributes.color;
  if (!C || geo.index) return null;
  let tx = 0;
  for (const w of def.wheels) tx = Math.max(tx, Math.abs(w.pos[0]));
  const pa = /** @type {Float32Array} */ (P.array), ca = /** @type {Float32Array} */ (C.array);
  // the vertical middle of the loop (top run above, bottom run below): from the cleats themselves
  let y0 = 1e9, y1 = -1e9;
  const nt = P.count / 3, pick = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    if (!isCleat(ca[o], ca[o + 1], ca[o + 2])) continue;
    const ax = Math.abs(pa[o]);
    if (ax < tx - 0.5 || ax > tx + 0.5) continue;
    const zs = [pa[o + 2], pa[o + 5], pa[o + 8]];
    if (Math.max(...zs) - Math.min(...zs) > 0.1) continue; // (a cleat is 6 cm long; the guide horns run the loop)
    pick[t] = 1;
    for (let k = 0; k < 3; k++) { const y = pa[o + k * 3 + 1]; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const mid = (y0 + y1) / 2;
  const tag = new Float32Array(P.count);
  let n = 0;
  for (let t = 0; t < nt; t++) {
    if (!pick[t]) continue;
    const o = t * 9, cy = (pa[o + 1] + pa[o + 4] + pa[o + 7]) / 3, side = pa[o] > 0 ? 1 : 2, run = cy > mid ? 1 : -1;
    tag[t * 3] = tag[t * 3 + 1] = tag[t * 3 + 2] = side * run;
    n++;
  }
  if (n < 20) return null;
  geo.setAttribute('aTrack', new THREE.BufferAttribute(tag, 1));
  const uTrk = { value: new THREE.Vector2() };
  const mat = vis.material, prev = mat.onBeforeCompile;
  mat.defines = { ...(mat.defines || {}), TRACK_ANIM: 1 };
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev.call(mat, shader, renderer);
    shader.uniforms.uTrk = uTrk;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTrack;\nuniform vec2 uTrk;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (aTrack != 0.0) transformed.z += sign(aTrack) * (abs(aTrack) < 1.5 ? uTrk.x : uTrk.y);');
  };
  mat.needsUpdate = true;
  return (vis.track = { u: uTrk.value, dL: 0, dR: 0, tx, yaw: NaN });
}

/** Advances the treads by this frame's motion (near the camera only). */
export function stepTrackAnim(v, dt) {
  const T = v.visual.track;
  if (!T || dt <= 0) return;
  const yaw = v.yaw;
  let yr = Number.isNaN(T.yaw) ? 0 : yaw - T.yaw;
  if (yr > Math.PI) yr -= 2 * Math.PI; else if (yr < -Math.PI) yr += 2 * Math.PI;
  T.yaw = yaw;
  yr /= dt;
  // each side's track speed: the hull's forward speed, plus / minus the turn (left track is +X)
  const s = v.alive ? v.speed : 0;
  T.dL = (T.dL + (s - yr * T.tx) * dt) % PITCH;
  T.dR = (T.dR + (s + yr * T.tx) * dt) % PITCH;
  // top run forward (+), bottom run back (−) by the distance run: the shader adds sign(run) · offset
  T.u.set(T.dL < 0 ? T.dL + PITCH : T.dL, T.dR < 0 ? T.dR + PITCH : T.dR);
}
