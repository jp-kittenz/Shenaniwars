import { settle } from '../core/shape.ts';
import * as THREE from 'three';

/**
 * Rocket and missile exhaust: billowing smoke trails, motor flames, launch backblast and a glow light.
 *
 * Smoke puffs are camera-facing quads (instanced; no point-size cap) shaded with animated fractal noise, so each
 * puff has a ragged, turbulent edge, a lit top and a shaded underside. A puff is born small, dense and warm
 * (lit by the motor), then expands quickly and keeps slowly spreading while it thins out, rises a little and
 * drifts with the wind; it fades over 7–14 s as it disperses rather than vanishing at once. Motor flames are short-
 * lived additive puffs packed along the path flown each frame (no gaps at 150 m/s), and the brightest burning rocket
 * near the camera carries a flickering point light. Fire and smoke share one draw call (premultiplied blending).
 */

const VERT = /* glsl */ `
// (where a puff is and how old is all that changes from frame to frame; its size, strength and colour follow here from its
// age and from what it was given at birth, instead of being worked out and sent for every puff in every frame)
attribute vec4 iPos;    // place, age in seconds
attribute vec4 iSize;   // size at birth and at the end, alpha at birth, life in seconds
attribute vec4 iBase;   // final colour, seed
attribute vec4 iKind;   // speed of growth, warmth, kind (0 smoke, 1 flame, 2 column)
varying vec2 vUv;
varying vec4 vData;
varying vec4 vCol;
varying float vFog;
varying float vViewZ;
uniform float uFogDensity;
uniform float uMinPx;
void main() {
  vUv = position.xy;
  float age = iPos.w, k = min(1.0, age / iSize.w), size, alpha, fire = 0.0;
  vec3 col = iBase.rgb;
  if (iKind.z > 1.5) {
    // A column puff grows steadily, stays dense most of the way up and only thins in its last quarter; it turns
    // from near-black at the base to a lighter grey as it cools and mixes.
    size = mix(iSize.x, iSize.y, sqrt(k));
    alpha = iSize.z * min(1.0, age / 1.2) * min(1.0, (1.0 - k) / 0.28);
    col += vec3(0.16, 0.16, 0.168) * k;
  } else if (iKind.z > 0.5) {
    fire = 1.0;
    size = mix(iSize.x, iSize.y, k);
    alpha = iSize.z * (1.0 - k);
    col *= vec3(1.0, 1.0 - k * 0.4, 1.0 - k * 0.7);
  } else {
    // fast initial expansion, then slow spreading; thins as it spreads and fades out over its life
    float g = 1.0 - exp(-age * iKind.x * 2.2);
    size = mix(iSize.x, iSize.y, g * 0.8 + k * 0.2);
    alpha = iSize.z * min(1.0, age / 0.15) * (1.0 - k) * (1.0 - k) * (1.0 - 0.35 * k) * pow(iSize.x / max(size, 1e-4), 0.35);
    // born glowing from the motor, cooling to grey within half a second
    float warm = max(0.0, 1.0 - age * 2.2) * iKind.y;
    col = vec3(col.r + warm * 0.9, col.g + warm * 0.35, col.b * (1.0 - warm * 0.3));
  }
  vData = vec4(size, alpha, iBase.w, fire); vCol = vec4(col, k);
  vec4 mv = modelViewMatrix * vec4(iPos.xyz, 1.0);
  // Far away a puff never shrinks below a few pixels (the trail still reads at the far side of the map);
  // what it gains in size it loses in density.
  float sz = max(size, -mv.z * uMinPx * (1.0 - fire));
  vData.y *= pow(size / max(sz, 1e-4), 0.3);
  float a = iBase.w * 6.2831 + k * (iBase.w - 0.5) * 2.4;
  float c = cos(a), s = sin(a);
  vec2 q = vec2(c * position.x - s * position.y, s * position.x + c * position.y);
  mv.xy += q * sz;
  float d = -mv.z * uFogDensity;
  vFog = 1.0 - exp(-d * d);
  vViewZ = -mv.z;
  // A puff the camera is inside (nearer than its own radius) fades out: it would otherwise fill the screen as a flat
  // card, many layers deep (the worst overdraw there is). Fully faded, the quad is dropped before rasterising.
  vData.y *= smoothstep(0.25, 0.85, -mv.z / max(sz, 1e-3));
  gl_Position = vData.y < 0.002 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec4 vData;
varying vec4 vCol;
varying float vFog;
varying float vViewZ;
uniform float uTime;
#ifdef SOFT
// Half-resolution pass (renderer.js): no depth buffer here, so the puff tests itself against the scene depth — and
// fades out over the last metre in front of a wall or the ground (soft particles: no hard seam where smoke meets them).
#include <packing>
uniform sampler2D uDepth;
uniform vec2 uInvRes;
uniform float uNear, uFar;
float softDepth() {
  float sz = -perspectiveDepthToViewZ(texture2D(uDepth, gl_FragCoord.xy * uInvRes).r, uNear, uFar);
  return clamp((sz - vViewZ) / 1.2, 0.0, 1.0);
}
#endif
uniform float uLight;
uniform vec3 uFogColor;
// Four-octave fractal noise, baked once into a tileable texture (fbmTexture): one fetch instead of four value-noise
// evaluations (sixteen sin() hashes) per call. R holds the fbm; G a single octave for the flame flicker.
uniform sampler2D uNoise;
float fbm(vec2 p) { return texture2D(uNoise, p * (1.0 / 8.0)).r; }
float noise(vec2 p) { return texture2D(uNoise, p * (1.0 / 8.0)).g; }
void main() {
  vec2 p = vUv * 2.0;
  float r = length(p);
  if (r > 1.0) discard;
  float age = vCol.w, seed = vData.z;
  float soft = 1.0;
  #ifdef SOFT
  soft = softDepth();
  if (soft <= 0.0) discard;
  #endif
  if (vData.w > 0.5) {
    // flame: hot white core, orange rim, flickering
    float core = pow(max(0.0, 1.0 - r), 1.6);
    float fl = 0.75 + 0.25 * noise(p * 3.0 + vec2(seed * 40.0, uTime * 18.0));
    float a = core * vData.y * fl * soft;
    vec3 col = mix(vCol.rgb, vec3(1.0, 0.95, 0.8) * 3.0, smoothstep(0.35, 0.95, core));
    gl_FragColor = vec4(col * a, 0.0);
  } else {
    // smoke: turbulent, billowing edge that gets more ragged as the puff ages and spreads
    vec2 o = vec2(seed * 31.7, seed * 17.3 + uTime * 0.04);
    float n = fbm(p * (1.35 + age * 0.6) + o);
    float n2 = fbm(p * 3.1 - o * 0.7 + vec2(uTime * 0.07, 0.0));
    float edge = r + (n - 0.5) * (0.75 + age * 0.55) + (n2 - 0.5) * 0.25;
    float dens = smoothstep(1.0, 0.25 + age * 0.15, edge);
    dens *= 0.72 + 0.56 * n;
    float a = dens * vData.y * soft;
    if (a < 0.003) discard;
    // lit top, shaded underside, self-shadowed folds
    float lit = clamp(0.5 + p.y * 0.42 + (n2 - 0.5) * 0.5, 0.0, 1.0);
    vec3 col = vCol.rgb * mix(0.52, 1.08, lit) * uLight;
    col = mix(col, uFogColor, vFog * 0.85);
    gl_FragColor = vec4(col * a, a);
  }
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const BURN = { grad: 2.4, mlrs: 3.0, smerch: 3.4, tbm: 6.0 };
const _bp = new THREE.Vector3(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3(), _bm = new THREE.Matrix4(), _bc = new THREE.Color();
const _Z = new THREE.Vector3(0, 0, 1), _bt = new THREE.Vector3(), _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bn = new THREE.Vector3();

/** A puff's outline: the eight-cornered one round the disc it fills (a square's corners are a fifth of its pixels, each looked at only to be left out). */
const PUFF = Float32Array.from({ length: 24 }, (_, i) => { const a = (Math.floor(i / 3) + 0.5) * Math.PI / 4, r = 0.5 / Math.cos(Math.PI / 8); return i % 3 === 0 ? Math.cos(a) * r : i % 3 === 1 ? Math.sin(a) * r : 0; });

/**
 * Tileable fractal-noise texture for the smoke shader (8 × 8 noise units over 256 px, wrapping): R = four octaves
 * of smooth value noise (the fbm the shader used to compute per pixel), G = one octave (flame flicker).
 */
function fbmTexture() {
  const S = 256, P = 8, data = new Uint8Array(S * S * 4);
  const hash = (x, y, o) => { let h = Math.imul((x & 1023) * 374761393 + (y & 1023) * 668265263 + o * 2147483647, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const vnoise = (x, y, per, o) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const w = (a) => ((a % per) + per) % per;
    const a = hash(w(xi), w(yi), o), b = hash(w(xi + 1), w(yi), o), c = hash(w(xi), w(yi + 1), o), d = hash(w(xi + 1), w(yi + 1), o);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = (i / S) * P, y = (j / S) * P;
    let f = 0, amp = 0.5, fr = 1;
    for (let k = 0; k < 4; k++) { f += amp * vnoise(x * fr, y * fr, P * fr, k); amp *= 0.5; fr *= 2; }
    const o = (j * S + i) * 4;
    data[o] = Math.round(Math.min(1, f / 0.9375) * 0.9375 * 255); data[o + 1] = Math.round(vnoise(x, y, P, 7) * 255); data[o + 2] = 0; data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Round glow: hot white centre, soft orange falloff. */
function dotTexture() {
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d'), h = S / 2, gr = x.createRadialGradient(h, h, 0, h, h, h);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.2, 'rgba(255,235,200,0.9)');
  gr.addColorStop(0.5, 'rgba(255,160,80,0.3)'); gr.addColorStop(1, 'rgba(255,120,50,0)');
  x.fillStyle = gr; x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft elongated glow (white centre line fading out to the sides and ends). */
function glowTexture() {
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d'), img = x.createImageData(S, S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const u = (i + 0.5) / S * 2 - 1, v = (j + 0.5) / S * 2 - 1;
    const a = Math.exp(-u * u * 7) * Math.pow(Math.max(0, 1 - v * v), 1.5);
    const k = (j * S + i) * 4;
    img.data[k] = 255; img.data[k + 1] = 255; img.data[k + 2] = 255; img.data[k + 3] = Math.round(a * 255);
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The first `n` numbers of an attribute are new. @param {any} a @param {number} n */
function send(a, n) { a.clearUpdateRanges(); a.addUpdateRange(0, n); a.needsUpdate = true; }
/** Draws the first `n` of an instanced mesh, all of them new. @param {any} m @param {number} n */
function show(m, n) {
  m.count = n; m.visible = n > 0;
  m.instanceMatrix.needsUpdate = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
}

/** Four-point star with a soft core (the long spikes vertical), as a lens flare. */
function starTexture() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d'), h = S / 2;
  const core = x.createRadialGradient(h, h, 0, h, h, h * 0.5);
  core.addColorStop(0, 'rgba(255,255,255,1)'); core.addColorStop(0.18, 'rgba(255,240,210,0.9)');
  core.addColorStop(0.5, 'rgba(255,170,90,0.25)'); core.addColorStop(1, 'rgba(255,140,60,0)');
  x.fillStyle = core; x.fillRect(0, 0, S, S);
  x.globalCompositeOperation = 'lighter';
  const spike = (vertical, reach, width) => {
    const gr = vertical ? x.createLinearGradient(h, h - reach, h, h + reach) : x.createLinearGradient(h - reach, h, h + reach, h);
    gr.addColorStop(0, 'rgba(255,200,140,0)'); gr.addColorStop(0.5, 'rgba(255,250,235,1)'); gr.addColorStop(1, 'rgba(255,200,140,0)');
    x.fillStyle = gr;
    x.beginPath();
    if (vertical) { x.moveTo(h, h - reach); x.lineTo(h + width, h); x.lineTo(h, h + reach); x.lineTo(h - width, h); }
    else { x.moveTo(h - reach, h); x.lineTo(h, h - width); x.lineTo(h + reach, h); x.lineTo(h, h + width); }
    x.closePath(); x.fill();
  };
  spike(true, h * 0.98, S * 0.035);
  spike(false, h * 0.7, S * 0.03);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const half = THREE.DataUtils.toHalfFloat;

/**
 * The age at which a puff of smoke has faded below what the shader still draws (alpha 0.002): from there to the end of its
 * life it was moved about and sent for nothing, and at the pool's limit it kept a slot from smoke that can be seen.
 * (Every factor of its alpha falls with age: what thins it is taken as it was at six tenths of its life, so it never goes early.)
 */
function lastSeen(life, s0, s1, grow, a0) {
  if (!(a0 > 0.004) || life < 1) return life;
  const k = 0.6, size = s0 + (s1 - s0) * ((1 - Math.exp(-k * life * grow * 2.2)) * 0.8 + k * 0.2);
  const c = (1 - 0.35 * k) * (size > s0 ? Math.pow(s0 / size, 0.35) : 1);
  return life * Math.max(k, 1 - Math.sqrt(0.002 / (a0 * c)));
}

export class RocketFX {
  /** @param {import('./renderer.js').RenderSystem} render */
  constructor(render) {
    this.render = render;
    const q = render.quality;
    const n = (this.capacity = q.ssao ? 8000 : q.cascades ? 5200 : 2600);
    this.detail = q.ssao ? 1 : q.cascades ? 0.75 : 0.45;
    /** Of each puff, four numbers: its place and how old it is (the only ones sent every frame). */
    this.pos = new Float32Array(n * 4);
    /** Eight: its speed, the age it goes at, drag, buoyancy, 1 / life, and whether it belongs to a smoke column (Milestone 5: 1 = a sky-reaching plume puff, stays dense until near the top, shears with height). */
    this.mot = new Float32Array(n * 8);
    /** Twelve in half precision, from birth to death the same (see the shader's iSize, iBase, iKind): sent when a puff is born or moves to another slot. */
    this.born = new Uint16Array(n * 12);
    /** Slots of `born` written since the last upload: from, to. */
    this._new0 = n; this._new1 = 0;
    this._next = 0;
    /** Live puffs are packed at the front of the arrays (0 .. _alive − 1): only they are simulated, uploaded and drawn. */
    this._alive = 0;

    const geo = (this.geo = new THREE.InstancedBufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(PUFF, 3));
    geo.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7]);
    this._aPos = new THREE.InstancedBufferAttribute(this.pos, 4).setUsage(THREE.DynamicDrawUsage);
    this._aBorn = new THREE.InstancedInterleavedBuffer(this.born, 12).setUsage(THREE.DynamicDrawUsage);
    /** @type {any} */ (this._aBorn).isFloat16BufferAttribute = true;
    this._aBorn.onUpload(() => { this._new0 = this.capacity; this._new1 = 0; });
    geo.setAttribute('iPos', this._aPos);
    geo.setAttribute('iSize', new THREE.InterleavedBufferAttribute(this._aBorn, 4, 0));
    geo.setAttribute('iBase', new THREE.InterleavedBufferAttribute(this._aBorn, 4, 4));
    geo.setAttribute('iKind', new THREE.InterleavedBufferAttribute(this._aBorn, 4, 8));
    geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { uMinPx: { value: 0.008 }, uTime: { value: 0 }, uLight: { value: 1 }, uFogColor: { value: new THREE.Color(0.7, 0.75, 0.8) }, uFogDensity: { value: 0 }, uNoise: { value: fbmTexture() } },
      transparent: true, depthWrite: false, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    render.scene.add(this.mesh);
    // With post-processing (MEDIUM / HIGH) the puffs go to the half-resolution pass with a soft depth test.
    const post = render.post;
    if (post) {
      render.scene.remove(this.mesh); render.fxScene.add(this.mesh);
      const m = this.material, u = m.uniforms;
      m.defines = { SOFT: '' };
      m.depthTest = false;
      u.uDepth = { value: post.sceneRT.depthTexture };
      u.uInvRes = { value: new THREE.Vector2(1 / post.fxRT.width, 1 / post.fxRT.height) };
      u.uNear = { value: render.camera.near }; u.uFar = { value: render.camera.far };
      render.onFxResize = (w, h) => u.uInvRes.value.set(1 / w, 1 / h);
    }

    // Rocket glow: one light shared by the nearest burning motor (or a launch flash).
    this.light = q.cascades ? new THREE.PointLight(0xffa050, 0, 60, 1.6) : null;
    if (this.light) render.shared.add(this.light);
    this._glow = { d: 1e18, x: 0, y: 0, z: 0, k: 0 };
    this._flash = 0;
    this._flashMax = 0;
    this.wind = new THREE.Vector3(1.4, 0, 0.7);
    this.time = 0;

    // Rocket bodies in flight are drawn as light, not hardware: a glowing rod (the motor-lit rocket, seen up
    // close) with a small star flare at the nozzle that keeps a fixed on-screen size, so a distant rocket reads
    // as a bright twinkle at the head of its smoke. Both scale with the rocket (S-8 small, TBM big and dramatic).
    const N = (this._bodyCap = 128);
    const prof = [[0, 0], [0.62, 0], [0.92, 0.1], [1, 0.3], [1, 0.74], [0.86, 0.87], [0.52, 0.96], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y));
    const rodGeo = new THREE.LatheGeometry(prof, 10).rotateX(Math.PI / 2);
    const rodMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 2.3, 1.15), toneMapped: false, fog: false, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false });
    this._rods = new THREE.InstancedMesh(rodGeo, rodMat, N);
    const flareMat = new THREE.MeshBasicMaterial({ map: starTexture(), color: new THREE.Color(2.6, 2.0, 1.35), toneMapped: false, fog: false,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this._flares = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), flareMat, N);
    const glowMat = new THREE.MeshBasicMaterial({ map: glowTexture(), color: new THREE.Color(2.2, 1.25, 0.55), toneMapped: false, fog: false,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    this._glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMat, N);
    const dotMat = new THREE.MeshBasicMaterial({ map: dotTexture(), color: new THREE.Color(3.0, 2.1, 1.2), toneMapped: false, fog: false,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this._dots = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), dotMat, N);
    this._nDots = 0;
    for (const m of [this._rods, this._flares, this._glows, this._dots]) {
      m.frustumCulled = false; m.count = 0; m.visible = false; m.renderOrder = 6;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      render.scene.add(m);
    }
    this._nBodies = 0;
    this._pxScale = 500;
    settle(this, ['_flashMax', '_flash']);
  }

  /**
   * Cold launch: the gas charge that throws a missile out of its launcher, a white puff ringing the erector top.
   * @param {THREE.Vector3} o erector tip @param {number} groundY
   */
  coldLaunch(o, groundY) {
    for (let k = 0; k < Math.round(16 * this.detail) + 4; k++) {
      const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 5, g = 0.82 + Math.random() * 0.1;
      const y = o.y - Math.random() * 6;
      this._emit(o.x + Math.cos(a) * 0.6, Math.max(groundY + 0.5, y), o.z + Math.sin(a) * 0.6, Math.cos(a) * v, Math.random() * 3, Math.sin(a) * v,
        3 + Math.random() * 3, 1.0, 3.5 + Math.random() * 2, 1.2, 0.45, g, g, g * 0.98, 0, 1.6, 0.25);
    }
  }

  /**
   * Booster ignition: a blinding flash that lights the ground around the launcher for a moment.
   * @param {THREE.Vector3} o @param {number} k strength
   */
  ignitionFlash(o, k, groundY = o.y - 8) {
    // The exhaust slams into the launcher and the ground: a thick white cloud billows out around the base.
    const n = Math.round(26 * this.detail) + 6;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 10, r = Math.random() * 3, g = 0.84 + Math.random() * 0.1;
      const y = groundY + 1 + Math.random() * Math.max(1, o.y - groundY);
      this._emit(o.x + Math.cos(a) * r, y, o.z + Math.sin(a) * r, Math.cos(a) * v, 0.5 + Math.random() * 2, Math.sin(a) * v,
        8 + Math.random() * 7, 2.5 * k * 0.5, (7 + Math.random() * 5) * k * 0.5, 0.7, 0.5, g, g * 0.98, g * 0.95, 0, 1.2, 0.18);
    }
    this._flash = 0.7;
    this._flashMax = 0.7;
    this._glow.d = -1; this._glow.x = o.x; this._glow.y = o.y; this._glow.z = o.z; this._glow.k = k;
  }

  /**
   * Gun-artillery shell in flight: a small glowing dot. Leaving the barrel it is hot and trails dense smoke; within a
   * couple of seconds the glow fades to a faint ember and the smoke thins to a wispy line the wind carries off.
   * @param {any} p projectile @param {number} px @param {number} py @param {number} pz previous position
   */
  shell(p, px, py, pz) {
    const g = p.def.size || 1, age = p.age, cam = this.render.camera;
    const heat = 0.12 + 0.88 * Math.exp(-age / 0.9);
    if (this._nDots < this._bodyCap) {
      const i = this._nDots++;
      const dist = p.pos.distanceTo(cam.position);
      const w = Math.max(0.45 * g * (0.6 + 0.4 * heat), dist * 1.4 / this._pxScale);
      _bm.compose(p.pos, cam.quaternion, _bs.set(w, w, 1));
      this._dots.setMatrixAt(i, _bm);
      _bc.setScalar(heat * (0.9 + Math.random() * 0.2));
      this._dots.setColorAt(i, _bc);
    }
    const dx = p.pos.x - px, dy = p.pos.y - py, dz = p.pos.z - pz, len = Math.hypot(dx, dy, dz) || 1e-3;
    const dense = Math.exp(-age / 1.4); // 1 at the muzzle, → 0
    const spacing = (1.2 + (1 - dense) * 5) / this.detail;
    p.fxAcc = (p.fxAcc || 0) + len;
    let n = 0;
    while (p.fxAcc > spacing && n < 16) {
      p.fxAcc -= spacing; n++;
      const f = p.fxAcc / len, x = p.pos.x - dx * f, y = p.pos.y - dy * f, z = p.pos.z - dz * f;
      const grey = 0.5 + Math.random() * 0.12, sp = 0.6 + Math.random() * 0.8;
      const a0 = 0.05 + 0.4 * dense, s0 = (0.25 + 0.5 * dense) * g * 0.6, s1 = (1.2 + 2.6 * dense) * g * 0.6;
      this._emit(x, y, z, (Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp + 0.2, (Math.random() - 0.5) * sp,
        (3 + 4 * dense) + Math.random() * 3, s0, s1, 0.4 + dense * 0.5, a0, grey, grey * 0.95, grey * 0.88, 0, 1.2, 0.1);
    }
  }

  /**
   * Draws one rocket / missile in flight (call every frame per projectile with a smoke trail).
   * @param {any} p projectile @param {THREE.Vector3} d unit flight direction
   */
  body(p, d) {
    if (this._nBodies >= this._bodyCap) return;
    const def = p.def, art = !!def.artillery, g = def.size || 1;
    const burn = BURN[def.id] ?? (art ? 3 : 1.6);
    // Guided and short-range rockets burn for their whole flight; artillery rockets coast dimmer after burnout.
    const hot = !art || p.age < burn ? 1 : 0.5;
    const flick = 0.85 + Math.random() * 0.3;
    const i = this._nBodies++, cam = this.render.camera;
    const dist = p.pos.distanceTo(cam.position), pxW = dist / this._pxScale;
    // Never thinner than about a pixel; far away it shrinks to a short glint and the flare takes over.
    const r = Math.max(0.045 * Math.pow(g, 1.35), pxW * 0.4), len = Math.max(1.5 * Math.pow(g, 1.6), r * 12);
    // Rod: from the nozzle forward along the flight path.
    _bp.copy(p.pos).addScaledVector(d, -len * 0.5);
    _bm.compose(_bp, _bq.setFromUnitVectors(_Z, d), _bs.set(r, r, len));
    this._rods.setMatrixAt(i, _bm);
    _bc.setScalar(hot * flick);
    this._rods.setColorAt(i, _bc);
    // Flare at the nozzle: a fixed number of pixels across far away (bigger rockets, bigger flare), never
    // smaller than the rocket up close.
    // Glow: a soft streak around the rod, turned to face the camera about the flight axis.
    _bt.subVectors(cam.position, p.pos);
    _bx.crossVectors(d, _bt).normalize();
    _bn.crossVectors(_bx, d);
    _bm.makeBasis(_bx.multiplyScalar(Math.max(r * 2.6, pxW * 0.9)), _by.copy(d).multiplyScalar(len * 1.6), _bn);
    _bm.setPosition(_bt.copy(p.pos).addScaledVector(d, -len * 0.35));
    this._glows.setMatrixAt(i, _bm);
    _bc.setScalar(hot * flick * 0.45);
    this._glows.setColorAt(i, _bc);
    // Physical size first (it shrinks with distance like the rocket); a floor of a couple of pixels, a little
    // larger for bigger rockets, keeps it from vanishing.
    const px = (1.5 + 0.9 * g) * (hot < 1 ? 0.75 : 1);
    const w = Math.max(len * 0.6, dist * px / this._pxScale);
    _bm.compose(_bp, cam.quaternion, _bs.set(w, w * 1.35, 1));
    this._flares.setMatrixAt(i, _bm);
    _bc.setScalar(hot * (0.8 + Math.random() * 0.4));
    this._flares.setColorAt(i, _bc);
  }

  /** One particle: appended after the live ones; when every slot is live, one is overwritten (cycling). */
  _emit(x, y, z, vx, vy, vz, life, s0, s1, grow, a0, r, g, b, fire, drag, buoy, warm = 1, column = 0) {
    let i;
    if (this._alive < this.capacity) i = this._alive++;
    else { i = this._next; this._next = (i + 1) % this.capacity; }
    const p = i * 4, m = i * 8, q = i * 12, P = this.pos, M = this.mot, B = this.born, k0 = Math.random();
    P[p] = x; P[p + 1] = y; P[p + 2] = z; P[p + 3] = 0;
    M[m] = vx; M[m + 1] = vy; M[m + 2] = vz;
    M[m + 3] = fire || column ? life : lastSeen(life, s0, s1, grow, a0);
    M[m + 4] = drag; M[m + 5] = buoy; M[m + 6] = 1 / life; M[m + 7] = column;
    B[q] = half(s0); B[q + 1] = half(s1); B[q + 2] = half(a0); B[q + 3] = half(life);
    B[q + 4] = half(r); B[q + 5] = half(g); B[q + 6] = half(b); B[q + 7] = half(k0);
    B[q + 8] = half(grow); B[q + 9] = half(warm); B[q + 10] = half(fire ? 1 : column ? 2 : 0);
    if (i < this._new0) this._new0 = i;
    if (i >= this._new1) this._new1 = i + 1;
  }

  /** Moves particle j into slot i (packing the live ones after a death). */
  _move(j, i) {
    const { pos, mot, born } = this;
    for (let a = i * 4, b = j * 4, e = a + 4; a < e;) pos[a++] = pos[b++];
    for (let a = i * 8, b = j * 8, e = a + 8; a < e;) mot[a++] = mot[b++];
    for (let a = i * 12, b = j * 12, e = a + 12; a < e;) born[a++] = born[b++];
    if (i < this._new0) this._new0 = i;
    if (i >= this._new1) this._new1 = i + 1;
  }

  /**
   * Exhaust along the path a projectile flew this frame (from (px,py,pz) to its position).
   * @param {any} p projectile @param {number} px @param {number} py @param {number} pz
   */
  trail(p, px, py, pz) {
    const def = p.def, art = !!def.artillery;
    const sc = (def.size || 1) * (art ? 1 : 0.55);
    const burn = BURN[def.id] ?? (art ? 3 : 1.6);
    // Ballistic missiles burn (and afterburn) their whole flight; artillery rockets coast after burnout but keep a
    // faint wisp of a trail for the rest of the flight.
    const tbm = !!def.vls;
    const burning = tbm || p.age < burn;
    const tail = !burning && p.age < burn + (art ? 1.2 : 0.6);
    const wisp = !burning && !tail && art;
    if (!burning && !tail && !wisp) return;
    const dx = p.pos.x - px, dy = p.pos.y - py, dz = p.pos.z - pz, len = Math.hypot(dx, dy, dz) || 1e-3;
    const ux = dx / len, uy = dy / len, uz = dz / len;
    // nozzle sits behind the projectile
    const nx = p.pos.x - ux * 0.6 * sc, ny = p.pos.y - uy * 0.6 * sc, nz = p.pos.z - uz * 0.6 * sc;
    if (burning) {
      // flames packed along the step: a continuous jet
      const nf = Math.min(10, 2 + Math.ceil(len / 3)) * (this.detail > 0.5 ? 1 : 0.5);
      for (let k = 0; k < nf; k++) {
        const f = k / nf, j = (Math.random() - 0.5) * 0.15 * sc;
        this._emit(nx - dx * f + j, ny - dy * f + j, nz - dz * f + j, -ux * 20, -uy * 20, -uz * 20, (0.05 + Math.random() * 0.05) * (tbm ? 2.2 : 1),
          (0.9 + Math.random() * 0.5) * sc * (tbm ? 1.5 : 1), 0.25 * sc, 6, 1, 3.2, 1.7, 0.6, 1, 6, 0);
      }
      const d = this._camD(nx, ny, nz);
      if (d < this._glow.d) { this._glow.d = d; this._glow.x = nx; this._glow.y = ny; this._glow.z = nz; this._glow.k = Math.min(1.6, sc); }
    }
    // smoke puffs spaced along the path (denser near the launcher where the rocket is slow)
    const spacing = (burning ? (tbm ? 1.2 : 1.6) : wisp ? 7 : 4.5) * sc / this.detail;
    p.fxAcc = (p.fxAcc || 0) + len;
    let emitted = 0;
    while (p.fxAcc > spacing && emitted < 24) {
      p.fxAcc -= spacing; emitted++;
      const f = p.fxAcc / len;
      const x = nx - dx * f, y = ny - dy * f, z = nz - dz * f;
      // Same tone as the explosions: a dirty, warm grey, not white.
      const grey = (tbm ? 0.46 : 0.5) + Math.random() * 0.12;
      const life = (art ? 8 : 4.5) + Math.random() * (art ? 6 : 3) + (tbm ? 6 : 0);
      const a0 = wisp ? 0.07 : (burning ? (tbm ? 0.72 : 0.62) : 0.22) * (art ? 1 : 0.8);
      const sp = 1.2 + Math.random() * 1.4;
      this._emit(x, y, z, -ux * 6 + (Math.random() - 0.5) * sp, -uy * 6 + (Math.random() - 0.5) * sp, -uz * 6 + (Math.random() - 0.5) * sp,
        life, (0.7 + Math.random() * 0.4) * sc, (wisp ? 2.5 : 4.2 + Math.random() * 3) * sc * (tbm ? 1.3 : 1), 0.55 + Math.random() * 0.4, a0, grey, grey * 0.95, grey * 0.88, 0, 1.6, 0.18 + Math.random() * 0.12);
    }
  }

  /**
   * Launch backblast: flash, a dense cloud rolling out behind and to the sides of the launcher, ground dust.
   * @param {THREE.Vector3} o launch point @param {THREE.Vector3} d launch direction @param {number} size
   * @param {number} groundY ground height under the launcher
   */
  launch(o, d, size, groundY) {
    const s = Math.max(0.6, size);
    for (let k = 0; k < 4; k++) this._emit(o.x - d.x * k * 0.6, o.y - d.y * k * 0.6, o.z - d.z * k * 0.6, -d.x * 8, -d.y * 8, -d.z * 8, 0.12 + Math.random() * 0.06, 2.2 * s, 3.2 * s, 6, 1, 3.4, 2.0, 0.7, 1, 4, 0);
    const n = Math.round(14 * this.detail * s);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 7;
      const bx = -d.x * (4 + Math.random() * 8), bz = -d.z * (4 + Math.random() * 8);
      const g = 0.66 + Math.random() * 0.14;
      this._emit(o.x - d.x * 1.5, Math.max(groundY + 0.8, o.y - 0.5), o.z - d.z * 1.5, Math.cos(a) * v + bx, 0.5 + Math.random() * 2.5, Math.sin(a) * v + bz,
        7 + Math.random() * 6, 1.6 * s, (6 + Math.random() * 4) * s, 0.7, 0.42, g, g * 0.97, g * 0.92, 0, 1.4, 0.12);
    }
    for (let k = 0; k < Math.round(8 * this.detail); k++) { // ground dust
      const a = Math.random() * Math.PI * 2, v = 5 + Math.random() * 8;
      this._emit(o.x + Math.cos(a) * 1.5, groundY + 0.4, o.z + Math.sin(a) * 1.5, Math.cos(a) * v, 0.6, Math.sin(a) * v,
        4 + Math.random() * 3, 1.2 * s, 5 * s, 0.9, 0.3, 0.55, 0.48, 0.36, 0, 2.2, 0.05);
    }
    this._flash = 0.25;
    this._glow.d = -1; this._glow.x = o.x; this._glow.y = o.y; this._glow.z = o.z; this._glow.k = 2.2 * s;
  }

  /** A blast's light: the shared glow light flares up at (x, y, z) and dies away. */
  flashAt(x, y, z, k) {
    const d = this._camD(x, y, z);
    if (this._flash > 0 && d > this._glow.d) return;
    this._flash = Math.min(0.5, 0.18 + k * 0.05); this._flashMax = this._flash;
    this._glow.d = -1; this._glow.x = x; this._glow.y = y; this._glow.z = z; this._glow.k = Math.min(3, k);
  }

  _camD(x, y, z) { const c = this.render.camera.position; return (x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2; }

  /** Ages and moves every live puff in a wind of `wx`, `wz`; how many still live. @param {number} dt @param {number} wx @param {number} wz */
  _puffs(dt, wx, wz) {
    const { pos, mot } = this;
    let n = this._alive;
    for (let i = 0; i < n;) {
      const p = i * 4, m = i * 8, age = pos[p + 3] + dt;
      // A dead puff takes the last live one's place (the live puffs stay packed at the front).
      if (age >= mot[m + 3]) { n--; if (i < n) this._move(n, i); continue; }
      pos[p + 3] = age;
      const k = age * mot[m + 6];
      let vx = mot[m], vy = mot[m + 1], vz = mot[m + 2];
      if (mot[m + 7] !== 0) {
        // Smoke column: keeps rising; the higher it gets, the harder the wind leans it over (wind shear).
        const shear = 0.3 + 2.2 * k;
        vx += (wx * shear - vx) * dt * 0.4;
        vz += (wz * shear - vz) * dt * 0.4;
      } else {
        // the wind takes over as the puff slows down; it rises a little (warm exhaust) and the rise dies away
        const f = Math.max(0, 1 - mot[m + 4] * dt), w = Math.min(1, age * 0.35) * dt * 0.5;
        vx = vx * f + (wx - vx) * w;
        vy = vy * f + mot[m + 5] * (1 - k) * dt;
        vz = vz * f + (wz - vz) * w;
        mot[m + 1] = vy;
      }
      mot[m] = vx; mot[m + 2] = vz;
      pos[p] += vx * dt; pos[p + 1] += vy * dt; pos[p + 2] += vz * dt;
      i++;
    }
    return n;
  }

  /** @param {number} dt @param {{dark:number, windK?:number}} env */
  update(dt, env) {
    this.time += dt;
    show(this._rods, this._nBodies); show(this._flares, this._nBodies); show(this._glows, this._nBodies); show(this._dots, this._nDots);
    this._nBodies = 0; this._nDots = 0;
    const cam = this.render.camera;
    this._pxScale = this.render.pixelHeight * 0.5 / Math.tan((cam.fov * Math.PI) / 360);
    this.material.uniforms.uMinPx.value = 2.5 / this._pxScale;
    const u = this.material.uniforms;
    u.uTime.value = this.time;
    u.uLight.value = Math.max(0.14, 1 - ((env && env.dark) || 0) * 0.86);
    const fog = this.render.scene.fog;
    if (fog) { u.uFogColor.value.copy(fog.color); u.uFogDensity.value = /** @type {any} */ (fog).density || 0; }
    const wk = env && env.windK !== undefined ? env.windK : 1;
    const wx = this.wind.x * wk, wz = this.wind.z * wk;
    // (a function of its own: with what follows the loop in one, the compiled code was thrown away at the first line after
    // it and gone back to every few frames for the rest of the match)
    const n = this._puffs(dt, wx, wz);
    this._alive = n;
    if (this._next >= n) this._next = 0;
    this.mesh.visible = n > 0;
    // (the half-resolution layer also holds the sprites of particles.js, so it is drawn while either has any)
    this.render.fxVisible = n > 0 || this.render.spritesVisible;
    if (this.render.post) { const u = this.material.uniforms; u.uNear.value = cam.near; u.uFar.value = cam.far; }
    // Only the live range is drawn and uploaded.
    this.geo.instanceCount = n;
    if (n > 0) {
      send(this._aPos, n * 4);
      // (what is new stays noted until it has gone: in a frame that is not drawn nothing is sent)
      const a = this._new0, b = Math.min(n, this._new1);
      if (a < b) { this._aBorn.clearUpdateRanges(); this._aBorn.addUpdateRange(a * 12, (b - a) * 12); this._aBorn.needsUpdate = true; }
    }

    if (this.light) {
      const gl = this._glow;
      this._flash = Math.max(0, this._flash - dt);
      if (gl.d < 260 * 260) {
        this.light.position.set(gl.x, gl.y, gl.z);
        // A big ignition flash reaches far and fades over its length; a normal launch flash is brief.
        const big = this._flash > 0 && this._flashMax > 0.3;
        this.light.distance = big ? 260 : 60;
        this.light.intensity = (this._flash > 0 ? (big ? 600 * (this._flash / this._flashMax) : 260) : 90) * gl.k * (0.8 + Math.random() * 0.4);
        if (this._flash <= 0) this._flashMax = 0;
      } else this.light.intensity = 0;
      gl.d = 1e18;
    }
  }
}
