import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { clamp, hypot2 } from '../core/math.js';

/**
 * Lightweight sea: four travelling swells summed the same way on the GPU (the drawn surface) and on the CPU
 * (waveHeight: ships, boats and swimmers ride it), a camera-centred radial mesh (one draw call), colour by depth
 * from a 4 m depth map of the terrain (turquoise and clear over sand, dark and opaque over the deep), surf foam
 * along every shore, and a world-anchored foam map (wakes, rotor wash, splashes) that fades over a few seconds.
 * The waterline itself stays CONFIG.world.waterLevel for wading, buoyancy thresholds and hits.
 *
 * Swells: [direction (rad), wavelength (m), amplitude (m)] — a moderate sea, ±0.6 m at most; damped in water under
 * 8 m deep (no waves breaking over the beaches), and small swells fade out of the mesh far from the camera (their
 * ripples stay in the per-pixel normal).
 */
export const SWELLS = [[0.62, 58, 0.3], [1.31, 31, 0.17], [-0.21, 15, 0.08], [2.12, 8.5, 0.04]];
const G = 9.81;
const W = SWELLS.map(([a, l, amp], i) => {
  const k = (2 * Math.PI) / l;
  return { dx: Math.cos(a), dz: Math.sin(a), k, w: Math.sqrt(G * k), amp, ph: i * 1.7, fade: l * 14 };
});

/** The game's sea (set by the game): seaHeight() for code without a handle on it (soldier movement). */
let SEA = null;
export function setSea(w) { SEA = w; }
/** Surface height above the waterline at (x, z) now (0 before the sea exists). */
export function seaHeight(x, z) { return SEA ? SEA.height(x, z) : 0; }

/** Height of the sea surface above the waterline at (x, z), time t (open water: no shallow damping). */
export function swell(x, z, t) {
  let h = 0;
  for (let i = 0; i < W.length; i++) { const s = W[i]; h += s.amp * Math.sin((s.dx * x + s.dz * z) * s.k - s.w * t + s.ph); }
  return h;
}
/** Slope of the open-sea surface (dh/dx, dh/dz) into out[0..1]. */
export function swellSlope(x, z, t, out) {
  let gx = 0, gz = 0;
  for (let i = 0; i < W.length; i++) { const s = W[i], c = s.amp * s.k * Math.cos((s.dx * x + s.dz * z) * s.k - s.w * t + s.ph); gx += c * s.dx; gz += c * s.dz; }
  out[0] = gx; out[1] = gz;
  return out;
}

const FOAM_N = 256, FOAM_SPAN = 1024; // foam map: 4 m texels, wrapping every 1024 m (only ±500 m round the camera is shown)
const DEPTH_RES = 4;

export class Water {
  /**
   * @param {any} render  renderer.js
   * @param {any} terrain world/terrain.js
   */
  constructor(render, terrain) {
    this.render = render;
    this.terrain = terrain;
    this.t = 0;
    const T = terrain, half = T.half;
    // Depth map (metres below the waterline, -2..23.5 in 0.1 m steps; 0 on land): colour, clarity, surf, wave damping.
    const dn = Math.round(T.size / DEPTH_RES) + 1, dep = new Uint8Array(dn * dn);
    for (let j = 0; j < dn; j++) for (let i = 0; i < dn; i++) {
      const h = T.baseHeight(-half + i * DEPTH_RES, -half + j * DEPTH_RES);
      dep[j * dn + i] = clamp(Math.round((CONFIG.world.waterLevel - h + 2) * 10), 0, 255);
    }
    const depthTex = new THREE.DataTexture(dep, dn, dn, THREE.RedFormat, THREE.UnsignedByteType);
    depthTex.unpackAlignment = 1; depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter;
    depthTex.wrapS = depthTex.wrapT = THREE.ClampToEdgeWrapping; depthTex.needsUpdate = true;
    // Foam map (wakes, rotor wash, splashes): world-anchored and wrapping, so it never has to be scrolled.
    this.foam = new Uint8Array(FOAM_N * FOAM_N);
    const foamTex = new THREE.DataTexture(this.foam, FOAM_N, FOAM_N, THREE.RedFormat, THREE.UnsignedByteType);
    foamTex.unpackAlignment = 1; foamTex.magFilter = foamTex.minFilter = THREE.LinearFilter;
    foamTex.wrapS = foamTex.wrapT = THREE.RepeatWrapping; foamTex.needsUpdate = true;
    this.foamTex = foamTex;
    this._foamLive = 0; this._foamT = 0;

    const sky = render.sky && render.sky.material ? render.sky.material.uniforms : null;
    const U = this.uniforms = {
      // (the nearest ship's four working lamps, world xyz + strength: ship-lights.js)
      uShipLamps: { value: render.quality?.post ? Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) : null },
      uTime: { value: 0 }, uDepth: { value: depthTex }, uFoam: { value: foamTex }, uHalf: { value: half },
      uW: { value: W.map((s) => new THREE.Vector4(s.dx, s.dz, s.k, s.amp)) },
      uW2: { value: W.map((s) => new THREE.Vector4(s.w, s.ph, s.fade, 0)) },
      uHorizon: sky ? sky.horizon : { value: new THREE.Color(0xbcd0dc) }, uZenith: sky ? sky.zenith : { value: new THREE.Color(0x5d8fc0) },
    };
    const mat = new THREE.MeshPhongMaterial({ color: 0x1d5f7c, specular: 0xababab, shininess: 145, transparent: true, opacity: 1 });
    if (render.quality?.post) mat.defines = { SHIP_REFLECTIONS: 1 };
    render.setupMaterial(mat);
    const base = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, gl) => {
      if (base) base.call(mat, sh, gl);
      Object.assign(sh.uniforms, U);
      const common = `
uniform float uTime; uniform sampler2D uDepth; uniform sampler2D uFoam; uniform float uHalf;
uniform vec4 uW[4]; uniform vec4 uW2[4]; uniform vec3 uHorizon; uniform vec3 uZenith;
varying vec3 vWPos; varying float vDepth;`;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>${common}`)
        .replace('#include <begin_vertex>', `
vec4 wp0 = modelMatrix * vec4(position, 1.0);
float depth = texture2D(uDepth, (wp0.xz + uHalf) / (2.0 * uHalf)).r * 25.5 - 2.0;
float att = smoothstep(0.3, 8.0, depth);
float dist = length(wp0.xz - cameraPosition.xz);
float hW = 0.0;
for (int i = 0; i < 4; i++) {
  float fade = 1.0 - smoothstep(uW2[i].z * 0.6, uW2[i].z, dist);
  hW += uW[i].w * fade * sin(dot(uW[i].xy, wp0.xz) * uW[i].z - uW2[i].x * uTime + uW2[i].y);
}
hW *= att;
vec3 transformed = position; transformed.y += hW;
vWPos = vec3(wp0.x, hW, wp0.z); vDepth = depth;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>${common}
#ifdef SHIP_REFLECTIONS
uniform vec4 uShipLamps[4];
#endif
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), u.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), u.x), u.y); }`)
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `
float dCam = length(vWPos.xz - cameraPosition.xz);
float att = smoothstep(0.3, 8.0, vDepth);
// slope of every swell (the small ones as ripples on the pixel), two fine ripple sets on top
vec2 gW = vec2(0.0);
// (each swell's slope fades out where its wavelength shrinks to a few pixels: no moire far off)
for (int i = 0; i < 4; i++) {
  float lam = 6.2832 / uW[i].z, nf = 1.0 - smoothstep(lam * 5.0, lam * 16.0, dCam);
  gW += nf * uW[i].xy * (uW[i].w * uW[i].z * cos(dot(uW[i].xy, vWPos.xz) * uW[i].z - uW2[i].x * uTime + uW2[i].y));
}
gW *= att;
float n1 = wNoise(vWPos.xz * 0.35 + vec2(uTime * 0.12, uTime * 0.07)), n2 = wNoise(vWPos.xz * 1.3 - vec2(uTime * 0.2));
// Break up parallel wave crests with the existing whitecap and surf fields.
// Fade high frequencies when a pixel covers several wavelets.
float footprint = length(fwidth(vWPos.xz));
vec2 chop = (vec2(n1,n2) - .5) * (1.0 - smoothstep(vec2(.5,.16), vec2(3.,1.), vec2(footprint)));
gW += chop * .13;
float rf = 1.0 - smoothstep(12.0, 85.0, dCam);
gW += rf * 0.035 * vec2(cos(dot(vWPos.xz, vec2(0.83, 0.55)) * 1.9 + 5.*chop.x - uTime * 4.3), cos(dot(vWPos.xz, vec2(-0.47, 0.88)) * 2.6 + 4.*chop.y - uTime * 5.1));
vec3 nW = normalize(vec3(-gW.x, 1.0, -gW.y));
float d = max(vDepth - vWPos.y, 0.0);
vec3 shallow = vec3(0.1, 0.6, 0.58), deep = vec3(0.025, 0.2, 0.27);
vec3 wCol = mix(shallow, deep, 1.0 - exp(-d / 6.0));
float wA = mix(0.4, 0.97, smoothstep(0.0, 7.0, d));
// surf: bands rolling in over the last metre of depth, broken up by noise; whitecaps on the swell tops
float surf = (1.0 - smoothstep(0.05, 2.2, d)) * smoothstep(0.35, 0.7, 0.55 + 0.45 * sin(d * 4.5 - uTime * 1.6 + n1 * 3.0)) * (0.55 + 0.45 * n2);
surf = max(surf, (1.0 - smoothstep(0.0, 0.35, d)) * 0.85);
float cap = smoothstep(0.42, 0.6, vWPos.y) * smoothstep(0.55, 0.8, n2) * 0.5;
float wake = texture2D(uFoam, vWPos.xz / ${FOAM_SPAN.toFixed(1)}).r * (1.0 - smoothstep(380.0, 500.0, dCam));
float foam = clamp(max(max(surf, cap), wake * (0.55 + 0.6 * n2)), 0.0, 1.0);
vec4 diffuseColor = vec4(mix(wCol, vec3(0.92, 0.95, 0.96), foam), max(wA, foam * 0.95));`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);`)
        .replace('#include <opaque_fragment>', `{
  // sky in the water: the horizon's colour at grazing angles, the zenith's looking down
  vec3 vDir = normalize(vWPos - cameraPosition);
  vec3 reflected = reflect(vDir, nW);
  float fr = .025 + .92 * pow(1.0 - clamp(dot(-vDir, nW), 0.0, 1.0), 5.0);
  vec3 sky = mix(uHorizon, uZenith, smoothstep(0.0, .75, reflected.y));
  // Retain the shadowed sun glint when the sky dominates at grazing angles.
  outgoingLight = mix(outgoingLight, sky * .69 + reflectedLight.directSpecular, fr * (1.0 - foam));
  #ifdef SHIP_REFLECTIONS
  // Virtual images of the nearest ship's lamps. Slope and foam break the
  // reflections into moving streaks without a second render of the fleet.
  if (uShipLamps[0].w > 0.0 && cameraPosition.y > 0.0 && dCam < 480.0) {
    float streak = 0.0;
    for (int i=0; i<4; ++i) {
      vec3 l = uShipLamps[i].xyz - vWPos;
      float along = dot(l.xz, vDir.xz);
      float side = l.x * vDir.z - l.z * vDir.x;
      float width = 1.0 + .036 * abs(along);
      float error = (side + (n2-.5)*width*2.0)/width;
      float elev = (l.y + along*vDir.y + 2.0*along*dot(nW.xz,vDir.xz)) / (2.0 + .17*abs(along));
      streak += uShipLamps[i].w * smoothstep(-.5,1.0,along) /
        ((1.0 + error*error*3.0 + elev*elev) * (1.0 + .002*along*along));
    }
    outgoingLight += vec3(1.0,.62,.26)*streak*(.08+.6*n1*n2)*(1.0-foam);
  }
  #endif
}
#include <opaque_fragment>`);
    };
    this.material = mat;
    const mesh = new THREE.Mesh(this._radialGrid(), mat);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.position.y = CONFIG.world.waterLevel;
    render.scene.add(mesh);
    this.mesh = mesh;
  }

  /** Camera-centred disc: rings 1.2 m apart at the centre, each 7.5 % wider than the last, out to ~5 km. */
  _radialGrid() {
    const seg = 128, rings = 80, pos = [0, 0, 0], idx = [];
    let r = 0, step = 1.2;
    for (let i = 1; i <= rings; i++) {
      r += step; step *= 1.075;
      for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
    }
    for (let j = 0; j < seg; j++) idx.push(0, 1 + ((j + 1) % seg), 1 + j);
    for (let i = 0; i < rings - 1; i++) {
      const a0 = 1 + i * seg, b0 = 1 + (i + 1) * seg;
      for (let j = 0; j < seg; j++) {
        const j1 = (j + 1) % seg;
        idx.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(idx);
    return g;
  }

  /**
   * Sea surface height above the waterline at (x, z) now, damped over shallow water as drawn (ships, boats,
   * swimmers ride it).
   */
  height(x, z) {
    const depth = CONFIG.world.waterLevel - this.terrain.baseHeight(x, z);
    if (depth <= 0.3) return 0;
    const att = depth >= 8 ? 1 : ((depth - 0.3) / 7.7) ** 2 * (3 - 2 * (depth - 0.3) / 7.7);
    return swell(x, z, this.t) * att;
  }

  /**
   * Adds foam in a disc (or a ring from r0 to r) at (x, z): wakes, rotor wash, splashes. `k` 0..1 how white.
   * Only near the camera is foam kept (the map wraps every 1024 m).
   */
  splat(x, z, r, k = 1, r0 = 0) {
    const F = this.foam, s = FOAM_SPAN / FOAM_N, rr = Math.max(r, s * 0.7);
    const i0 = Math.floor((x - rr) / s), i1 = Math.ceil((x + rr) / s), j0 = Math.floor((z - rr) / s), j1 = Math.ceil((z + rr) / s);
    const v = clamp(k, 0, 1) * 255;
    for (let j = j0; j <= j1; j++) {
      const row = ((j % FOAM_N) + FOAM_N) % FOAM_N;
      for (let i = i0; i <= i1; i++) {
        const d = hypot2(i * s - x, j * s - z);
        if (d > rr || (r0 > 0 && d < r0 - s)) continue;
        const e = v * (1 - (d / rr) * (r0 > 0 ? 0.3 : 0.6));
        const c = row * FOAM_N + (((i % FOAM_N) + FOAM_N) % FOAM_N);
        if (F[c] < e) F[c] = e;
      }
    }
    this._foamLive = 1;
  }

  /**
   * What disturbs the sea near the camera (per rendered frame): helicopter downwash (a ring of foam blown out under
   * the rotor, spray thrown off its edge), hulls moving through the water (bow wave and wake), swimmers.
   */
  interact(g, dt, cam) {
    const P = g.particles, wl = CONFIG.world.waterLevel;
    this._spray = (this._spray || 0) + dt;
    const puff = this._spray > 0.05;
    if (puff) this._spray = 0;
    for (const v of g.vehicles.list) {
      if (!v.alive) continue;
      const p = v.pos, dx = p.x - cam.x, dz = p.z - cam.z;
      if (dx * dx + dz * dz > 480 * 480) continue;
      const depth = wl - this.terrain.baseHeight(p.x, p.z);
      if (depth < 0.4) continue;
      if (v.def.kind === 'heli') {
        const agl = p.y - wl, spin = v.rotorSpeed !== undefined ? v.rotorSpeed : 1;
        if (agl > 32 || spin < 0.3) continue;
        const k = (1 - agl / 32) * Math.min(1, spin), r = 6 + agl * 0.55;
        this.splat(p.x, p.z, r, 0.55 * k, r * 0.45);
        if (puff && P) for (let i = 0; i < 3; i++) {
          const a = Math.random() * Math.PI * 2, rr = r * (0.8 + Math.random() * 0.4), sp = 6 + 8 * k;
          P.emit(p.x + Math.cos(a) * rr, wl + 0.3, p.z + Math.sin(a) * rr, Math.cos(a) * sp, 1.2 + Math.random() * 1.5, Math.sin(a) * sp, 1.4, 1.2, 4.5, 0.9, 0.93, 0.95, 0.32 * k, false, 0.6, 1.4);
        }
      } else if (v.def.kind === 'ground' && Math.abs(v.speed || 0) > 1.2 && p.y - v.def.ride < wl + 0.8) {
        // a hull swimming or fording: bow wave and a widening wake behind
        const yaw = v.yaw || 0, sx = Math.sin(yaw), cz = Math.cos(yaw), L = v.def.half ? v.def.half[2] : 3;
        this.splat(p.x + sx * L, p.z + cz * L, 2.5, 0.7);
        this.splat(p.x - sx * L, p.z - cz * L, 3.5, 0.55);
      }
    }
    for (const s of g.soldiers) if (s.alive && s.swimming && s.speed > 0.4 && (s.pos.x - cam.x) ** 2 + (s.pos.z - cam.z) ** 2 < 200 * 200) this.splat(s.pos.x, s.pos.z, 1.6, 0.35);
  }

  /** Per rendered frame: follow the camera, advance the swells, fade and send the foam map (10 Hz). */
  update(dt, camPos, time) {
    this.t = time;
    this.uniforms.uTime.value = time;
    this.mesh.position.x = camPos.x; this.mesh.position.z = camPos.z;
    this._foamT += dt;
    if (this._foamLive && this._foamT >= 0.1) {
      const F = this.foam, m = 252; // (×0.984 a tick: ~4.5 s half-life)
      this._foamT = 0;
      let live = 0;
      for (let i = 0; i < F.length; i++) { const v = F[i]; if (v) { const n = (v * m) >> 8; F[i] = n; live |= n; } }
      this._foamLive = live ? 1 : 0;
      this.foamTex.needsUpdate = true;
    }
  }
}
