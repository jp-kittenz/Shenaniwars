import * as THREE from 'three';
import { SharedLights } from './shared-lights.js';
import { ownShadowMaterial } from './shadow-materials.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { isMobileDevice, qualityProfile } from '../core/config.js';
import { clamp } from '../core/math.js';
import { FULLSCREEN_VERT, BRIGHT_FRAG, BLUR_FRAG, COMPOSITE_FRAG, RAYS_FRAG, FXAA_FRAG, SHARPEN_FRAG } from '../shaders/post.js';
import { SKY_VERT, SKY_FRAG, cloudNoiseTexture } from '../shaders/sky.js';

const _cloudC = new THREE.Color();
/** Sharpness the upscale starts with (0..1), and the most canvas pixels per CSS pixel it writes. */
export const SHARP_DEFAULT = 0.35;
/** From SHARP_NEAR to SHARP_GONE metres the sharpening falls to FAR_SHARP of itself, and FXAA takes out more of the lone pixels (0.6 near). */
const SHARP_NEAR = 40, SHARP_GONE = 220, FAR_SHARP = 0.2, FAR_BLEND = 0.95;
/** The sun's shadows follow it in steps of this many degrees. */
const SUN_STEP = 0.6;
/** Seconds of steady frames before the resolution governor goes a step back up. */
const UP_WAIT = 45;
const OUT_MAX = 3;

// Hidden subtrees are not walked by the per-frame world-matrix update (three walks all ~5600 objects every frame,
// hidden ones too: parked vehicles' full models behind their far proxies, pooled effects, stowed parts). A subtree
// skipped while hidden is marked stale and recomputed, children included, the frame it shows again. Nothing reads a
// hidden object's matrixWorld directly; getWorldPosition and friends update their own chain as before.
THREE.Object3D.prototype.updateMatrixWorld = function (force) {
  if (this.matrixAutoUpdate) this.updateMatrix();
  if (this.matrixWorldNeedsUpdate || force || this._mwStale) {
    if (this.matrixWorldAutoUpdate === true) {
      if (this.parent === null) this.matrixWorld.copy(this.matrix);
      else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
    }
    this.matrixWorldNeedsUpdate = false; this._mwStale = false;
    force = true;
  }
  const ch = this.children;
  for (let i = 0, l = ch.length; i < l; i++) { const c = ch[i]; if (c.visible) c.updateMatrixWorld(force); else c._mwStale = true; }
};

const _cc = new THREE.Color();
const _vp = new THREE.Matrix4(), _ivp = new THREE.Matrix4(), _sv = new THREE.Vector3(), _fw = new THREE.Vector3();

// ---------------------------------------------------------------- whole-model culling
// three tests every visible mesh against the view on its own: a vehicle is twenty-odd meshes, a ship hundreds, so
// ~200 vehicles and 12 ships cost ~1500 sphere tests, a world-matrix walk of ~2000 nodes and a render-list walk every
// frame, almost all of them for models nowhere near the view. A model is now skipped whole for the frame when its
// bounding sphere is outside the camera's view and outside every shadow cascade drawn this frame (the same tests three
// makes per mesh, made once per model with a sphere that holds all of it), so nothing that would have been drawn is
// left out, and no shadow either.
const _frus = new THREE.Frustum(), _sfr = [new THREE.Frustum(), new THREE.Frustum(), new THREE.Frustum(), new THREE.Frustum()];
const _cpm = new THREE.Matrix4(), _csph = new THREE.Sphere(), _cm = new THREE.Matrix4(), _ci = new THREE.Matrix4(), _cv = new THREE.Vector3();
const _cstack = [], _ident = new THREE.Matrix4();
/** Radius about the root's origin holding every mesh under it (shown or not), with room for turning parts. */
function cullRadius(root) {
  let R = 0;
  const walk = (o, M) => {
    if (o.matrixAutoUpdate) o.updateMatrix();
    const W = _cstack.length ? _cstack.pop() : new THREE.Matrix4();
    if (M) W.multiplyMatrices(M, o.matrix); else W.identity();
    const g = o.geometry;
    if (g && g.attributes && g.attributes.position) {
      if (!g.boundingSphere) g.computeBoundingSphere();
      const bs = g.boundingSphere;
      if (o.isInstancedMesh) {
        for (let q = 0; q < o.count; q++) {
          o.getMatrixAt(q, _ci); _cm.multiplyMatrices(W, _ci);
          _cv.copy(bs.center).applyMatrix4(_cm);
          R = Math.max(R, _cv.length() + bs.radius * _cm.getMaxScaleOnAxis());
        }
      } else {
        _cv.copy(bs.center).applyMatrix4(W);
        R = Math.max(R, _cv.length() + bs.radius * W.getMaxScaleOnAxis());
      }
    }
    for (let i = 0; i < o.children.length; i++) walk(o.children[i], W);
    _cstack.push(W);
  };
  walk(root, null);
  return R * 1.25 + 2;
}

const SUN_DIR = new THREE.Vector3(0.45, 0.72, 0.53).normalize(); // direction *toward* the sun
const HORIZON = new THREE.Color(0.62, 0.76, 0.88);
const ZENITH = new THREE.Color(0.16, 0.36, 0.72);

/**
 * Owns the WebGL renderer, scene, camera, lighting (cascaded shadow maps),
 * the custom post chain and the dynamic-resolution governor.
 */
export class RenderSystem {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {'low'|'medium'|'high'} qualityName
   */
  constructor(canvas, qualityName) {
    this.qualityName = qualityName;
    /** @type {import('../core/config.js').QualityTier} */
    this.mobile = isMobileDevice();
    this.quality = qualityProfile(qualityName, this.mobile);
    const q = this.quality;

    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: q.antialias, powerPreference: 'high-performance', stencil: false, alpha: false,
    });
    const r = this.renderer;
    r.shadowMap.enabled = q.cascades > 0;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = q.post ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.info.autoReset = false;

    this.scene = new THREE.Scene();
    /** Lamps, headlights, flares, flashes and the torch: on phones they take turns with a few real lights. */
    this.shared = new SharedLights(this.scene, this.mobile, this.quality.cascades ? 2 : 1, 1);
    this.scene.fog = new THREE.Fog(HORIZON.getHex(), q.viewDist * 0.3, q.viewDist * 0.98);
    this.camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.2, q.viewDist);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.baseFov = 72;
    /** The camera is at an occupant's eyes inside a vehicle this frame (player.js; reset each frame by game.js). */
    this.seatCamera = false;

    this.hemi = new THREE.HemisphereLight(0xcfe4ff, 0x6b6248, 1.15);
    /** Rim colour shared by every stylised material (stylize); follows the sky in setLighting. */
    this.rimColor = { value: new THREE.Color(0.75, 0.85, 1.0) };
    this.scene.add(this.hemi);
    /** @type {THREE.DirectionalLight|null} sun without cascaded shadows (low tier) */
    this.sun = null;
    /** @type {CSM|null} */
    this.csm = null;
    /** Shadow maps that hold a fast mover this frame (fastCaster). */
    this._rush = new Uint8Array(8);
    this._shadowFov = 0;
    /** Frames until the zoom counts as at rest (_fitShadows). */
    this._zoomRest = 0;
    if (q.cascades > 0) {
      this.csm = new CSM({
        camera: this.camera, parent: this.scene, cascades: q.cascades, maxFar: q.shadowFar, mode: 'practical',
        shadowMapSize: q.shadowMapSize, lightDirection: SUN_DIR.clone().negate(), lightIntensity: 2.6,
        lightNear: 1, lightFar: 600, lightMargin: 120, shadowBias: -0.00025,
      });
      this.csm.fade = true;
      // (bias and softness grow with each cascade's texel size: tight contact shadows up close, no acne far off)
      this.csm.lights.forEach((l, i) => {
        l.shadow.camera.userData.map = i;   // (batch-cull.js nearShadowOnly)
        l.color.set(0xfff1d6);
        l.shadow.normalBias = 0.023 + 0.022 * i;
        l.shadow.bias = -0.000065 * (i + 1);
        l.shadow.radius = 0.78 + 0.18 * i;
      });
    } else {
      const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
      sun.position.copy(SUN_DIR).multiplyScalar(100);
      this.scene.add(sun);
      this.sun = sun;
    }

    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 12),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
        // (clouds: a second, sunward noise sample shades them on MEDIUM / HIGH)
        defines: q.post ? { CLOUD_SHADE: '' } : {},
        uniforms: {
          sunDir: { value: SUN_DIR }, zenith: { value: ZENITH }, horizon: { value: HORIZON },
          sunColor: { value: new THREE.Color(1.0, 0.86, 0.62) },
          uCloud: { value: 0.35 }, uCloudLit: { value: new THREE.Color(1.1, 1.1, 1.08) }, uCloudShade: { value: new THREE.Color(0.62, 0.68, 0.76) }, uTime: { value: 0 },
          tCloud: { value: cloudNoiseTexture(THREE) }, uNight: { value: 0 },
        },
      }));
    this.sky.frustumCulled = false;
    // Last of the opaque pass: where terrain, ships or soldiers already cover the screen the depth test rejects the
    // sky before its shader runs, so only the visible sky is shaded (it sits on the far plane and writes no depth).
    this.sky.renderOrder = 1e6;
    this.sky.scale.setScalar(q.viewDist * 0.9);
    this.scene.add(this.sky);

    // Dynamic resolution state.
    // Native resolution, capped at 2x: the resolution governor may shed a little under load but never below 1x.
    this.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2, q.maxPixelRatio);
    this.resScale = 1;
    this._frameAvg = 16.7;
    /** Main-thread milliseconds per frame (Game._frame), and whether that, not the GPU, is what holds the rate down. */
    this.cpuAvg = 8; this.cpuBound = false;
    /** Model lists culled whole (_cullHide); the game sets them. */
    this.cullLists = null; this._culled = [];
    /** @type {THREE.Mesh | null} */
    this._plain = null;
    /** Shadow materials compiled already (warmShaders). */
    this._warmDepth = new WeakMap();
    this._resTimer = 0;
    /** The governor's step on the way down from the full resolution, how long it has held it, and how long it waits to go back up (_govern). */
    this._rung = 0; this._held = 0; this._calm = 0; this._upWait = UP_WAIT; this._wentUp = false;
    /** Off in menus and pauses, which run at half rate on purpose (Game._frame). */
    this.governs = true;
    this.width = 1; this.height = 1;
    this.damage = 0;
    /** Organic Anatomy System screen effects (condition-hud.js): heart vignette, daze, adrenaline, pain; blood on the lens. */
    this.trauma = new THREE.Vector4(); this.lens = new THREE.Vector3();
    /** M2-4: the diegetic sensor veil (renderMask hook) and the infantry optic state (composite uOptic), or null. */
    this.veil = null;
    /** @type {THREE.Vector4|null} */
    this.optic = null;
    /**
     * FPV video link (drone-control.js) or null: static 0..1, no image 0..1, and the video frame rate. Below 60 the
     * picture is held between video frames (only the composite runs, so the static keeps moving over it).
     * @type {{stat:number, noImage:number, fps:number}|null}
     */
    this.link = null;
    this._vAcc = 0;

    // First-person view model (the gun and arms in hand): its own little scene and camera, near plane 1 cm, far 4 m,
    // drawn over the world in the front tenth of the depth range (the world's near plane is 20 cm, so nothing of it
    // gets a depth below 0.1 short of 22 cm). That slice holds millions of depth steps, so the gun's own parts never
    // fight each other for depth. Nothing in hand is ever cut open by the near plane (the stock
    // at the cheek, the gun hugged to the chest looking down, tucked at a wall), and the world's depth (fog, smoke,
    // thermal sky, ambient occlusion) is left as it was. Lit by copies of the sky and the sun.
    this.vmScene = new THREE.Scene();
    this.vmCamera = new THREE.PerspectiveCamera(72, 16 / 9, 0.01, 4);
    this.vmScene.add(this.vmCamera);
    this.vmHemi = new THREE.HemisphereLight(0xcfe4ff, 0x6b6248, 1.15);
    this.vmSun = new THREE.DirectionalLight(0xfff1d6, 2.6);
    this.vmSunDir = SUN_DIR.clone();
    this.vmScene.add(this.vmHemi, this.vmSun, this.vmSun.target);
    /** Set by the player controller each frame: whether anything is in hand to draw. */
    this.vmVisible = false;

    /**
     * Edge smoothing and the sharpened upscale to the screen (setPicture): on by default where nothing multisamples
     * (phones), the upscale not on LOW. @type {{fxaa: boolean, sharp: number}}
     */
    this.picture = { fxaa: this.mobile, sharp: this.mobile && q.post ? SHARP_DEFAULT : 0 };
    /** Size in pixels the scene is drawn at (the canvas is larger while the upscale is on). */
    this.pixelWidth = 1; this.pixelHeight = 1;
    /** Drawn scale over canvas scale: for sizes three works out from the canvas (PointsMaterial). */
    this.pointScale = 1;
    this.finish = null;
    this._initPost();
    this.resize();
  }

  /** Puts the view-model camera where the world camera is (call after the camera is placed, before posing). */
  syncViewModelCamera() {
    const c = this.camera, v = this.vmCamera;
    c.updateMatrixWorld(true);
    v.position.copy(c.position); v.quaternion.copy(c.quaternion);
    if (v.fov !== c.fov || v.aspect !== c.aspect) { v.fov = c.fov; v.aspect = c.aspect; v.updateProjectionMatrix(); }
    v.updateMatrixWorld(true);
    this.vmSun.position.copy(c.position).addScaledVector(this.vmSunDir, 10);
    this.vmSun.target.position.copy(c.position);
    this.vmSun.target.updateMatrixWorld();
  }

  /** Draws the view model over what is in the current target (no clear; its depth in [0, 0.1]). */
  _drawViewModel() {
    if (!this.vmVisible) return;
    const r = this.renderer, gl = r.getContext(), ac = r.autoClear;
    r.autoClear = false;
    gl.depthRange(0, 0.1);
    r.render(this.vmScene, this.vmCamera);
    gl.depthRange(0, 1);
    r.autoClear = ac;
  }

  /**
   * Registers a lit material with the cascaded shadow system. Must be called
   * before the material is first rendered.
   * @template {THREE.Material} T
   * @param {T} material
   * @returns {T}
   */
  setupMaterial = (material) => {
    if (this.csm) this.csm.setupMaterial(material);
    return material;
  };

  /**
   * MM1 stylised look (TABS-inspired): a soft silhouette rim — a sky-tinted fresnel edge, strength k — on top of the
   * hemisphere sky / ground bounce, so soldiers and vehicles read against terrain at range. Not for terrain. The rim
   * colour follows the time of day (setLighting). `k` goes in as a define so materials with different strengths do
   * not share a program.
   */
  stylize = (material, k = 0.3, heat = 0.92) => {
    const prev = material.onBeforeCompile, rim = this.rimColor;
    const skyU = /** @type {THREE.ShaderMaterial} */ (this.sky.material).uniforms;
    // (painted metal — vehicles and ships, heat 0.55 — also gets a highlight from the sun or moon)
    const keyShine = heat === 0.55 && this.quality.post;
    // (M2-4: `heat` goes out in the scene target's alpha — the thermal sights' source: 1 cold … 0 hot. Without the post
    // chain nothing reads it and the canvas keeps an opaque alpha.)
    material.defines = { ...(material.defines || {}), RIM_K: k.toFixed(2), HEAT_A: this.quality.post ? heat.toFixed(2) : '1.0' };
    material.onBeforeCompile = (shader, renderer) => {
      prev.call(material, shader, renderer);
      shader.uniforms.uRim = rim;
      shader.uniforms.uKeyDir = skyU.sunDir;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uRim, uKeyDir;')
        .replace('#include <opaque_fragment>', `{
  vec3 rimN = normalize(normal), rimV = normalize(vViewPosition);
  float rimF = pow(1.0 - clamp(dot(rimN, rimV), 0.0, 1.0), 3.0);
  // Upward-facing edges catch more sky. Direct diffuse already carries
  // the cascade visibility, so painted highlights disappear in shadow.
  vec3 worldN = transformDirectionByInverseViewMatrix(rimN, viewMatrix);
  outgoingLight += uRim * rimF * RIM_K * (.32 + .26*worldN.y);
  ${keyShine ? `
  vec3 key = mat3(viewMatrix)*uKeyDir;
  float shine = max(dot(reflect(-rimV,rimN),key),0.);
  outgoingLight += reflectedLight.directDiffuse * (.38*pow(shine,22.) + .65*pow(shine,110.));
  ` : ''}
}
#include <opaque_fragment>
gl_FragColor.a = HEAT_A;`);
    };
    return material;
  };

  _initPost() {
    const q = this.quality;
    this.post = null;
    if (!q.post) return;
    const gl = this.renderer;
    const hdr = gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float');
    const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const sceneRT = new THREE.WebGLRenderTarget(4, 4, { type, samples: q.msaa, depthBuffer: true });
    // Scene depth as a texture: SSAO (HIGH), and the half-resolution smoke pass's soft depth test (MEDIUM and HIGH).
    sceneRT.depthTexture = new THREE.DepthTexture(4, 4);
    sceneRT.depthTexture.type = THREE.UnsignedIntType;
    const small = () => new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });
    const mat = (frag, uniforms, defines = {}) => new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT, fragmentShader: frag, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false,
    });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    const quad = new THREE.Mesh(tri, undefined);
    quad.frustumCulled = false;
    // Smoke at half resolution (rocket-fx.js puffs: trails, columns, explosion clouds): drawn into fxRT with a soft
    // depth test against the scene depth; the bright pass and the composite lay it over the scene (premultiplied).
    // A quarter of the pixels to fill — smoke is most of the fill cost when columns or screens are near the camera,
    // and soft enough not to show the change. (Not drawn back into sceneRT: it is multisampled, and its sample
    // buffer is discarded once resolved.)
    const fxRT = new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });
    /** Scene of the half-resolution layer: its own, so the main scene's light state is never touched by the pass. */
    this.fxScene = new THREE.Scene();
    this.post = {
      sceneRT, bright: small(), blurA: small(), blurB: small(), blurC: small(), blurD: small(), rays: small(), quad, fxRT, fxDirty: true,
      prevVP: new THREE.Matrix4(), prevCam: new THREE.Vector3(), hasPrev: false, frame: 0,
      raysMat: mat(RAYS_FRAG, { tDepth: { value: sceneRT.depthTexture }, tScene: { value: sceneRT.texture }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 }, uFrame: { value: 0 } }),
      camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
      brightMat: mat(BRIGHT_FRAG, { tScene: { value: null }, tFx: { value: fxRT.texture }, texel: { value: new THREE.Vector2() }, threshold: { value: 1.05 } }),
      blurMat: mat(BLUR_FRAG, { tInput: { value: null }, dir: { value: new THREE.Vector2() } }),
      compositeMat: mat(COMPOSITE_FRAG, {
        tScene: { value: sceneRT.texture }, tBloom: { value: null }, tDepth: { value: sceneRT.depthTexture || null }, tFx: { value: fxRT.texture },
        texel: { value: new THREE.Vector2() }, near: { value: 0.1 }, far: { value: 100 },
        bloomStrength: { value: 0.42 }, aoStrength: { value: 0.85 }, uRange: { value: new THREE.Vector2() }, damage: { value: 0 }, exposure: { value: 0.92 }, uTrauma: { value: new THREE.Vector4() }, uLens: { value: new THREE.Vector3() },
        tMask: { value: null }, uVeil: { value: 0 }, uOptic: { value: new THREE.Vector4() }, uAspect: { value: 1 }, uTime: { value: 0 },
        uLink: { value: new THREE.Vector3() },
        uPane: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
        uPaneVis: { value: new Float32Array(6) },
        tRays: { value: null }, uRayColor: { value: new THREE.Color(0, 0, 0) }, tBloom2: { value: null },
        uReproj: { value: new THREE.Matrix4() }, uMotion: { value: 0 }, uNight: { value: 0 }, uFlare: { value: new THREE.Vector3() },
      }, q.ssao ? { USE_SSAO: '' } : {}),
      /** M2-4 sensor-veil mask (same size as the scene, no depth: the veil tests the scene depth itself). */
      maskRT: new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }),
    };
  }

  /**
   * Anti-aliasing (FXAA) and sharpness (0 off .. 1) of the finished picture; live, from the menu. With both off the
   * picture goes straight to a canvas of the drawn size and the browser stretches it over the screen.
   * @param {{fxaa?: boolean, sharp?: number}} o
   */
  setPicture(o) {
    Object.assign(this.picture, o);
    this.resize();
  }

  /**
   * The passes after the composite. Order: the composite (LOW: the materials themselves) tone maps and encodes to sRGB
   * → `ldr`, 8 bits a channel holding display values → FXAA → `smooth` → sharpened upscale → canvas. A pass that is
   * switched off is left out, its target with it.
   */
  _initFinish() {
    const { fxaa, sharp } = this.picture, on = fxaa || sharp > 0;
    if (!on) { if (this.finish) { this.finish.ldr.dispose(); this.finish.smooth.dispose(); this.finish = null; } return; }
    if (this.finish) return;
    const target = (depthBuffer) => {
      const t = new THREE.WebGLRenderTarget(4, 4, { depthBuffer });
      // (plain bytes: the shaders' own encoding is stored and read back untouched, never decoded by the sampler)
      t.texture.internalFormat = 'RGBA8';
      return t;
    };
    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    const ldr = target(!this.post), smooth = target(false);
    // LOW draws the scene itself into it: three then tone maps and encodes exactly as it does for the canvas, with the
    // same shader programs (it treats a target marked so as a screen).
    if (!this.post) { /** @type {any} */ (ldr).isXRRenderTarget = true; ldr.texture.colorSpace = this.renderer.outputColorSpace; }
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    const quad = new THREE.Mesh(tri, undefined);
    quad.frustumCulled = false;
    this.finish = {
      ldr, smooth, quad, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
      fxaaMat: mat(FXAA_FRAG, { tInput: { value: ldr.texture }, texel: { value: new THREE.Vector2() }, uFar: { value: FAR_BLEND }, uKeep: { value: 0 } }),
      sharpMat: mat(SHARPEN_FRAG, { tInput: { value: null }, uSize: { value: new THREE.Vector2() }, uSharp: { value: 0 }, uFar: { value: FAR_SHARP } }),
    };
  }

  /** From `ldr` to the canvas. @param {boolean} noisy  static, scan lines or tube noise in the picture: sharpened less */
  _finish(noisy) {
    const F = this.finish, r = this.renderer, { fxaa, sharp } = this.picture;
    if (!F) return;
    const pass = (material, to) => { F.quad.material = material; r.setRenderTarget(to); r.render(F.quad, F.camera); };
    if (fxaa) { F.fxaaMat.uniforms.uKeep.value = sharp > 0 ? 1 : 0; pass(F.fxaaMat, sharp > 0 ? F.smooth : null); }
    if (sharp > 0) {
      const u = F.sharpMat.uniforms;
      u.tInput.value = fxaa ? F.smooth.texture : F.ldr.texture;
      u.uSharp.value = noisy ? sharp * 0.3 : sharp;
      pass(F.sharpMat, null);
    }
  }

  /**
   * Applies a lighting setup (time of day + weather; see AtmosphereSystem):
   * sun / moon direction, colour and strength, sky gradient, ambient
   * hemisphere, fog and exposure.
   * @param {{sunDir: THREE.Vector3, sunColor: THREE.Color, sunIntensity: number, skySun: THREE.Color, zenith: THREE.Color,
   *   horizon: THREE.Color, hemiSky: THREE.Color, hemiGround: THREE.Color, hemiIntensity: number, fog: THREE.Color,
   *   fogNear: number, fogFar: number, exposure: number, cloud?: number}} L  fogNear / fogFar in metres
   */
  setLighting(L) {
    const u = /** @type {THREE.ShaderMaterial} */ (this.sky.material).uniforms;
    u.sunDir.value.copy(L.sunDir); u.zenith.value.copy(L.zenith); u.horizon.value.copy(L.horizon); u.sunColor.value.copy(L.skySun);
    // clouds lit by the sun and the sky (dark at night), their bases in the sky's own light
    if (L.cloud !== undefined) u.uCloud.value = L.cloud;
    u.uNight.value = L.night || 0;
    this.night = L.night || 0; this.haze = L.haze || 0;
    u.uCloudLit.value.copy(L.sunColor).multiplyScalar(L.sunIntensity * 0.3).add(_cloudC.copy(L.hemiSky).multiplyScalar(L.hemiIntensity * 0.55));
    u.uCloudShade.value.copy(L.hemiSky).multiplyScalar(L.hemiIntensity * 0.62).lerp(L.horizon, 0.25);
    const fog = /** @type {THREE.Fog} */ (this.scene.fog);
    fog.color.copy(L.fog); fog.near = Math.min(L.fogNear, 0.085 * L.fogFar); fog.far = L.fogFar;
    this.hemi.color.copy(L.hemiSky); this.hemi.groundColor.copy(L.hemiGround); this.hemi.intensity = L.hemiIntensity;
    this.vmHemi.color.copy(L.hemiSky); this.vmHemi.groundColor.copy(L.hemiGround); this.vmHemi.intensity = L.hemiIntensity;
    this.vmSun.color.copy(L.sunColor); this.vmSun.intensity = L.sunIntensity; this.vmSunDir.copy(L.sunDir);
    // (rim: the sky's colour at the hemisphere's strength — bright edges by day, faint by night)
    this.rimColor.value.copy(L.hemiSky).multiplyScalar(Math.min(1, L.hemiIntensity / 1.15) * 0.9);
    if (this.csm) {
      // (in small steps: turned a little four times a second, as the hours pass, every shadow edge on the map crawls)
      if (Math.PI - this.csm.lightDirection.angleTo(L.sunDir) > SUN_STEP * Math.PI / 180) this.csm.lightDirection.copy(L.sunDir).negate();
      for (const l of this.csm.lights) { l.color.copy(L.sunColor); l.intensity = L.sunIntensity; }
    } else if (this.sun) {
      this.sun.position.copy(L.sunDir).multiplyScalar(100);
      this.sun.color.copy(L.sunColor); this.sun.intensity = L.sunIntensity;
    }
    // (the light shafts take the sun's / moon's colour; clouds and murk thin them, haze makes more of them)
    this._rayCol = (this._rayCol || new THREE.Color()).copy(L.sunColor).multiplyScalar(L.sunIntensity * (L.night > 0.5 ? 0.52 : 0.19 + 0.11 * (1 - L.sunDir.y))
      * Math.max(0.15, 1 - (L.cloud || 0) * 0.7) * (1 + (L.haze || 0)));
    if (this.post) {
      this.post.compositeMat.uniforms.exposure.value = L.exposure;
      // (at night the lamps are what glows: a lower threshold, a stronger bloom)
      this.post.brightMat.uniforms.threshold.value = 1.12 - 0.78 * this.night;
      this.post.compositeMat.uniforms.bloomStrength.value = 0.33 + 0.12 * this.night;
    } else this.renderer.toneMappingExposure = L.exposure * 1.08;
  }

  /** Re-reads the canvas size and reallocates targets at the current resolution scale. */
  resize() {
    const canvas = this.renderer.domElement;
    const w = Math.max(1, canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    const pr = this.devicePixelRatio * this.resScale;
    this.width = w; this.height = h;
    this._initFinish();
    // The canvas: the drawn size, or the screen's own pixels while the upscale writes them (else the browser would
    // stretch the picture once more). It is then left alone when the governor changes the drawn size.
    const native = window.devicePixelRatio || 1, up = this.picture.sharp > 0 && native > pr, box = up ? canvas.getBoundingClientRect() : null;
    const out = up ? Math.min(native, OUT_MAX) : pr, cw = box && box.width > 1 ? box.width + 1e-3 : w, chh = box && box.height > 1 ? box.height + 1e-3 : h;
    if (canvas.width !== Math.floor(cw * out) || canvas.height !== Math.floor(chh * out) || this.renderer.getPixelRatio() !== out) this.renderer.setDrawingBufferSize(cw, chh, out);
    this.pixelWidth = up ? Math.max(2, Math.round(w * pr)) : canvas.width; this.pixelHeight = up ? Math.max(2, Math.round(h * pr)) : canvas.height;
    this.pointScale = pr / out;
    if (this.finish) {
      const F = this.finish, fw = this.pixelWidth, fh = this.pixelHeight, both = this.picture.fxaa && this.picture.sharp > 0;
      F.ldr.setSize(fw, fh); F.smooth.setSize(both ? fw : 4, both ? fh : 4);
      F.fxaaMat.uniforms.texel.value.set(1 / fw, 1 / fh); F.sharpMat.uniforms.uSize.value.set(fw, fh);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._fitShadows(true);
    if (this.post) {
      const pw = this.finish ? this.pixelWidth : Math.max(2, Math.round(w * pr)), ph = this.finish ? this.pixelHeight : Math.max(2, Math.round(h * pr));
      const p = this.post;
      p.sceneRT.setSize(pw, ph);
      p.maskRT.setSize(pw, ph);
      p.fxRT.setSize(Math.max(1, pw >> 1), Math.max(1, ph >> 1));
      if (this.onFxResize) this.onFxResize(p.fxRT.width, p.fxRT.height);
      p.bright.setSize(pw >> 1, ph >> 1);
      p.blurA.setSize(pw >> 2, ph >> 2);
      p.blurB.setSize(pw >> 2, ph >> 2);
      p.blurC.setSize(Math.max(1, pw >> 3), Math.max(1, ph >> 3));
      p.blurD.setSize(Math.max(1, pw >> 3), Math.max(1, ph >> 3));
      p.rays.setSize(Math.max(1, pw >> 2), Math.max(1, ph >> 2));
      p.brightMat.uniforms.texel.value.set(1 / pw, 1 / ph);
      p.compositeMat.uniforms.texel.value.set(1 / pw, 1 / ph);
    }
  }

  /**
   * Fits the shadow maps to the view. Fitted to every angle a zoom passes through, their texels changed size from frame
   * to frame and every shadow edge on the map crawled while aiming. They go in steps instead, each a quarter narrower
   * than the last, that cover at least the view: wider at once, narrower only when the zoom has come to rest (render
   * counts it down, _zoomTick), so raising a gun changes them once.
   */
  _fitShadows(force = false) {
    const M = this.csm, C = this.camera;
    if (!M) return;
    let fit = Math.max(this.baseFov, 1);
    if (C.fov > fit) fit = Math.ceil(C.fov / 10) * 10;
    else while (fit * 0.75 >= C.fov) fit *= 0.75;
    if (!force && (fit === this._shadowFov || (fit < this._shadowFov && this._zoomRest > 0))) return;
    this._shadowFov = fit;
    const fov = C.fov;
    C.fov = fit; C.updateProjectionMatrix();
    M.updateFrustums();
    C.fov = fov; C.updateProjectionMatrix();
    this._shadowFrame = -1; // (every map drawn anew this frame)
  }

  _zoomTick() { if (this._zoomRest > 0 && --this._zoomRest === 0) this._fitShadows(); }

  /**
   * Whether things between `from` and `to` metres ahead, standing on the ground or no more than three floors above it, can
   * throw a shadow on what shadow map `i` is for. @param {number|undefined} i @param {number} from @param {number} to
   */
  casts(i, from, to) {
    const M = this.csm;
    if (!M || i === undefined) return true;
    const B = M.breaks, far = M.maxFar, L = M.lightDirection, reach = 12 * Math.hypot(L.x, L.z) / Math.max(0.05, Math.abs(L.y)) + 1 + 12 * Math.abs(this.camera.matrixWorld.elements[9]);
    // (neighbouring maps blend into one another over the last part of each)
    return to + reach > (i ? B[i - 1] * far * 0.8 : 0) && from - reach < (B[i] + 0.125 * B[i] * B[i]) * far;
  }

  /** Something that casts a shadow and moves fast, `d` metres away: the shadow map it is in may not skip frames. */
  fastCaster(d) {
    const M = this.csm;
    if (!M) return;
    const B = M.breaks, far = M.maxFar, R = this._rush;
    for (let i = 1; i < B.length; i++) if (d + 12 > B[i - 1] * far && d - 12 < B[i] * far) R[i] = 1;
  }

  /** @param {number} fov vertical FOV in degrees */
  setFov(fov) {
    if (Math.abs(this.camera.fov - fov) < 0.05) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this._zoomRest = 4;
    this._fitShadows();
  }

  /** The lowest resolution scale: the tier's floor (minPixelRatio, in CSS pixels) as a part of the ceiling. */
  get minScale() { return Math.min(1, this.quality.minPixelRatio / this.devicePixelRatio); }

  /**
   * Frame-time driven resolution governor: sheds pixels when the device cannot hold the frame rate it runs at and takes
   * them back when there is headroom. Every change reallocates a dozen targets, so there are few and large steps
   * (about a third of the pixels each, two or three from the ceiling to the floor), each held for a while; a step up
   * that has to be taken back makes the next one wait three times as long (a warm phone does not go up and down).
   */
  _govern(dt) {
    const min = this._resMin = this.minScale;
    if (!this.governs) { this._frameAvg = this.frameTarget || 16.7; return; }
    this._frameAvg += (dt * 1000 - this._frameAvg) * 0.05;
    this._held += dt;
    this._resTimer += dt;
    if (this._resTimer < 2) return;
    this._resTimer = 0;
    const steps = min < 0.99 ? Math.max(1, Math.round(Math.log(min) / Math.log(0.8))) : 0, was = this._rung;
    // The frame rate is capped, so the average can never drop far below its target: "headroom" is holding the cap
    // steadily rather than beating it.
    const ft = this.frameTarget || 16.7, avg = this._frameAvg;
    // (a frame the main thread alone fills is not sped up by fewer pixels: keep the picture sharp then)
    this.cpuBound = this.cpuAvg > ft * 0.85;
    if (avg > ft * 1.17 && !this.cpuBound) {
      this._calm = 0;
      if (this._rung < steps && this._held >= (avg > ft * 1.6 ? 4 : 8)) {
        if (this._wentUp && this._held < 60) this._upWait = Math.min(600, this._upWait * 3);
        this._rung++;
      }
    } else if (avg < ft * 1.055) {
      this._calm += 2;
      if (this._wentUp && this._held > 120) this._upWait = UP_WAIT;
      if (this._rung > 0 && this._calm >= this._upWait && this._held >= this._upWait) this._rung--;
    } else this._calm = 0;
    if (this._rung > steps) this._rung = steps;
    const scale = steps ? Math.pow(min, this._rung / steps) : 1;
    if (this._rung !== was) { this._wentUp = this._rung < was; this._held = 0; this._calm = 0; }
    if (Math.abs(scale - this.resScale) > 1e-4) { this.resScale = scale; this.resize(); }
  }

  /** A material that first shows during a match (a thrown crate, a broken wall): never drawn from here, but its shader is compiled with the others. @param {THREE.BufferGeometry} geo @param {THREE.Material|THREE.Material[]} mat @param {boolean} [receive] it takes shadows */
  sample(geo, mat, receive = false) {
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = receive;
    this.sampleMesh(m);
  }

  /** The same for a mesh of a special kind (instanced, with colours). @param {THREE.Mesh} m */
  sampleMesh(m) {
    if (!this._samples) { this._samples = new THREE.Group(); this._samples.name = 'shader samples'; this._samples.visible = false; this.scene.add(this._samples); }
    this._samples.add(m);
  }

  /** Sends every texture in a scene to the GPU that is not there yet: pictures of effects not seen so far, and what batches read their matrices, colours and order from. */
  _warmTextures(scene) {
    const r = this.renderer, send = (t) => { if (t && t.isTexture && !t.isRenderTargetTexture && t.image && r.properties.get(t).__webglTexture === undefined) { if (t.version === 0) t.needsUpdate = true; r.initTexture(t); } };
    scene.traverse((o) => {
      if (o.isBatchedMesh) { send(o._matricesTexture); send(o._indirectTexture); send(o._colorsTexture); }
      for (const m of [].concat(o.material || [])) {
        send(m.map);
        if (m.uniforms) for (const k in m.uniforms) send(m.uniforms[k].value);
      }
    });
  }

  /**
   * Compiles the shader of every material in the world, hidden objects included (pooled effects, stowed parts, far
   * proxies, vehicles' interiors): a shader first compiled mid-match stalls that frame by tens of milliseconds on a
   * phone. With KHR_parallel_shader_compile the driver links them off the main thread.
   */
  warmShaders() {
    const hid = [], r = this.renderer;
    if (this.scene) this.scene.traverse((o) => ownShadowMaterial(o));
    const show = (root) => { if (root) root.traverse((o) => { if (!o.visible) { hid.push(o); o.visible = true; } }); };
    show(this.scene); show(this.fxScene); show(this.vmScene);
    try {
      // (into the targets they are drawn to: colour space and tone mapping are part of a shader's variant)
      const par = r.extensions.has('KHR_parallel_shader_compile');
      const go = (sc, cam, rt) => { r.setRenderTarget(rt); return par ? r.compileAsync(sc, cam).catch(() => {}) : r.compile(sc, cam); };
      const p = this.post;
      go(this.scene, this.camera, p ? p.sceneRT : null);
      if (this.vmScene) go(this.vmScene, this.vmCamera, p ? p.sceneRT : null);
      if (p && this.fxScene) go(this.fxScene, this.camera, p.fxRT);
      // (the pane mask of a vehicle's optics: first drawn when the player gets into one)
      const veil = p && this.veil && this.veil.scene;
      if (veil) { show(veil); go(veil, this.camera, p.maskRT); }
      // (sun shafts are drawn only with the sun in sight, which may first be mid-match)
      if (p) { p.quad.material = p.raysMat; r.setRenderTarget(p.rays); r.render(p.quad, p.camera); }
      // (what casts its shadow with a material of its own: soldiers, instanced and batched models)
      const sun = r.shadowMap.enabled ? (this.csm ? this.csm.lights[0] : this.sun) : null;
      // (these shaders are compiled for the shadow map, which the first frame drawn would make: made here, with nothing in
      // it, or the first soldiers and ships to cast a shadow would stall a frame of the match)
      if (sun && sun.shadow && !sun.shadow.map) {
        const lights = this.csm ? this.csm.lights : [sun];
        for (const l of lights) l.shadow.needsUpdate = true;
        r.shadowMap.needsUpdate = true;
        r.shadowMap.render(lights, new THREE.Scene(), this.camera);
        for (const l of lights) l.shadow.needsUpdate = true;
        r.shadowMap.needsUpdate = true;
      }
      const map = sun && sun.shadow && sun.shadow.map;
      const cast = (o) => {
        const D = o.customDepthMaterial, M = o.material;
        if (!D || !o.castShadow) return;
        // (as the shadow pass sets it: one shadow material may serve models seen from one side and from both)
        const side = M.shadowSide ?? (M.side === THREE.FrontSide ? THREE.BackSide : M.side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide), done = this._warmDepth.get(D) || 0;
        if (done & (1 << side)) return;
        this._warmDepth.set(D, done | (1 << side));
        D.side = side;
        o.material = D;
        r.setRenderTarget(map);
        // (the shadow pass knows no fog, and fog is part of a shader's variant)
        const fog = this.scene.fog; this.scene.fog = null;
        try { r.compile(o, this.camera, this.scene); } finally { o.material = M; this.scene.fog = fog; }
      };
      if (map) {
        // (and one plain model, for whatever is drawn neither in batches nor many at once: with the map's props in batches
        // there may be none about until the match is under way. Kept: a shader nobody holds is thrown away)
        if (!this._plain) {
          this._plain = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01), new THREE.MeshLambertMaterial());
          this._plain.customDepthMaterial = new THREE.MeshDepthMaterial(); this._plain.castShadow = true;
          cast(this._plain);
        }
        this.scene.traverse(cast);
      }
      for (const sc of [this.scene, this.fxScene, this.vmScene]) if (sc) this._warmTextures(sc);
    } catch (e) { console.warn('shader warm-up skipped', e); } finally { for (const o of hid) o.visible = false; r.setRenderTarget(null); }
  }

  /**
   * Hides, for the main view's render, every listed model (`cullLists`: arrays of things with a `visual.root`) whose
   * bounding sphere neither the camera nor a shadow cascade drawn this frame can see. _cullShow puts them back.
   */
  _cullHide(cam) {
    const H = this._culled, lists = this.cullLists;
    H.length = 0;
    if (!lists || !lists.length) return;
    cam.updateMatrixWorld();
    _cpm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _frus.setFromProjectionMatrix(_cpm);
    let ns = 0;
    if (this.renderer.shadowMap.enabled) {
      const lights = this.csm ? this.csm.lights : this.sun ? [this.sun] : [];
      for (let i = 0; i < lights.length && ns < _sfr.length; i++) {
        const l = lights[i], sh = l.shadow;
        if (!l.castShadow || !sh || !(sh.autoUpdate || sh.needsUpdate)) continue;
        l.updateMatrixWorld(); l.target.updateMatrixWorld();
        sh.updateMatrices(l);
        _sfr[ns++].copy(sh.getFrustum());
      }
    }
    const f = this._cullFrame = (this._cullFrame || 0) + 1;
    const sc = this.scene;
    if (sc.matrixAutoUpdate) sc.updateMatrix();
    const sceneId = sc.parent === null && sc.matrix.equals(_ident);
    let k = 0;
    for (let a = 0; a < lists.length; a++) {
      const L = lists[a];
      for (let i = 0; i < L.length; i++, k++) {
        const vis = L[i].visual, o = vis && vis.root;
        if (!o || !o.visible || o.parent === null) continue;
        // (a model straight under the untransformed scene is where its own matrix says: its world matrix is left to
        // the render, or set below when it is hidden)
        const top = o.parent === this.scene && sceneId;
        if (!top) o.updateWorldMatrix(true, false);
        // (re-measured every few seconds: parts open, fold, get added)
        if (o._cullR === undefined || (f + k) % 180 === 0) o._cullR = cullRadius(o);
        // (from its matrix, not its position: ships set their matrix directly and leave the position at the origin)
        if (top && o.matrixAutoUpdate) o.updateMatrix();
        const e = top ? o.matrix.elements : o.matrixWorld.elements;
        _csph.center.set(e[12], e[13], e[14]);
        _csph.radius = o._cullR * Math.max(o.scale.x, o.scale.y, o.scale.z);
        if (_frus.intersectsSphere(_csph)) continue;
        let seen = false;
        for (let j = 0; j < ns; j++) if (_sfr[j].intersectsSphere(_csph)) { seen = true; break; }
        if (seen) continue;
        // (its root's world matrix stays current while hidden: the aircraft lights read it)
        if (top) o.matrixWorld.copy(o.matrix);
        o.visible = false; H.push(o);
      }
    }
  }

  _cullShow() {
    const H = this._culled;
    for (let i = 0; i < H.length; i++) H[i].visible = true;
    H.length = 0;
  }

  /**
   * Shadow maps without their colour. three.js gives every shadow map an RGBA8 picture beside its depth; the materials
   * compare against the depth alone (PCFShadowMap: sampler2DShadow), so nothing ever read it, yet at 2048 x 2048 it cost
   * 16.8 MB of memory and as much written for each map drawn. It is taken off the framebuffer and its storage given back
   * (three keeps the 1 x 1 stub it holds a name for). A driver that will not draw to depth alone gets it back.
   */
  _depthOnly() {
    const r = this.renderer, L = this.csm.lights;
    for (let i = 0; i < L.length; i++) {
      const map = L[i].shadow.map;
      if (!map) continue;
      const fb = r.properties.get(map).__webglFramebuffer;
      if (!fb || fb === map.userData?.bare) continue;
      map.userData = { bare: fb };
      const gl = r.getContext(), was = r.getRenderTarget(), tex = r.properties.get(map.texture).__webglTexture;
      r.setRenderTarget(map);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.drawBuffers([gl.NONE]);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        r.state.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        r.state.unbindTexture();
      } else {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      }
      r.setRenderTarget(was);
    }
  }

  /** @param {number} dt */
  render(dt) {
    this.shared.update(this.camera.position);
    this._govern(dt);
    const r = this.renderer, cam = this.camera;
    r.info.reset();
    this.sky.position.copy(cam.position);
    /** @type {THREE.ShaderMaterial} */ (this.sky.material).uniforms.uTime.value += dt;
    if (this.csm) {
      this._depthOnly();
      this._zoomTick();
      this.csm.update();
      // Staggered shadow cascades: the near cascade (where moving shadows are seen) renders every frame, the
      // outer ones every second / third frame. Each map keeps the light matrix it was drawn with, so it stays
      // aligned; this saves about a third of the shadow work.
      const f = this._shadowFrame = (this._shadowFrame || 0) + 1;
      // (but a fast vehicle's shadow, left where it was for a frame or two and then caught up, jumped to and fro behind
      // it: with one about, the second map is drawn every frame and the third every other)
      // (the second and the third take turns, so that no frame pays for all of them: 1st | 1st + 2nd | 1st + 3rd ...)
      const Q = this._rush, L = this.csm.lights;
      for (let i = 0; i < L.length; i++) { const every = Q[i] ? Math.max(1, i) : 1 << i; L[i].shadow.autoUpdate = false; L[i].shadow.needsUpdate = f % every === (i === 1 ? every - 1 : 0); Q[i] = 0; }
    }
    if (this.trees) this.trees.prepare(cam);
    // FPV video below 60 frames a second: hold the picture between its frames
    const L = this.link;
    let hold = false;
    if (L && L.fps < 59) {
      this._vAcc += dt;
      if (this._vAcc < 1 / L.fps) hold = true; else this._vAcc %= 1 / L.fps;
    } else this._vAcc = 0;
    if (!this.post) {
      if (hold) return;
      r.setRenderTarget(this.finish ? this.finish.ldr : null);
      this._cullHide(cam);
      try { r.render(this.scene, cam); } finally { this._cullShow(); }
      this._drawViewModel();
      this._finish(false);
      return;
    }
    const p = this.post;
    if (hold) {
      const cu = p.compositeMat.uniforms;
      cu.uTime.value = (cu.uTime.value + dt) % 1000;
      cu.uLink.value.set(L.stat, L.noImage, L.analog || 0);
      p.quad.material = p.compositeMat;
      r.setRenderTarget(this.finish ? this.finish.ldr : null);
      r.render(p.quad, p.camera);
      this._finish(true);
      return;
    }
    r.setRenderTarget(p.sceneRT);
    this._cullHide(cam);
    try { r.render(this.scene, cam); } finally { this._cullShow(); }
    this._drawViewModel();
    // M2-4: the diegetic sensor veil writes its pane mask (one draw call) against the scene's depth.
    const cu0 = p.compositeMat.uniforms;
    cu0.uVeil.value = this.veil && this.veil.renderMask(r, p, cam) ? 1 : 0;
    cu0.tMask.value = p.maskRT.texture;
    cu0.uAspect.value = p.sceneRT.width / Math.max(1, p.sceneRT.height);
    cu0.uTime.value = (cu0.uTime.value + dt) % 1000;
    if (this.optic) cu0.uOptic.value.copy(this.optic); else cu0.uOptic.value.set(0, 0, 0, 0);
    // Half-resolution smoke (fxScene); with none alive the layer is cleared once and left empty.
    if (this.fxVisible || p.fxDirty) {
      r.getClearColor(_cc); const ca = r.getClearAlpha();
      r.setRenderTarget(p.fxRT); r.setClearColor(0x000000, 0); r.clear(true, false, false);
      if (this.fxVisible) r.render(this.fxScene, cam);
      r.setClearColor(_cc, ca);
      p.fxDirty = !!this.fxVisible;
    }

    const pass = (material, target) => {
      p.quad.material = material;
      r.setRenderTarget(target);
      r.render(p.quad, p.camera);
    };
    p.brightMat.uniforms.tScene.value = p.sceneRT.texture;
    pass(p.brightMat, p.bright);
    const bu = p.blurMat.uniforms;
    bu.tInput.value = p.bright.texture; bu.dir.value.set(1 / p.blurA.width, 0);
    pass(p.blurMat, p.blurA);
    bu.tInput.value = p.blurA.texture; bu.dir.value.set(0, 1 / p.blurB.height);
    pass(p.blurMat, p.blurB);
    // wide bloom: the blurred quarter-res bloom blurred again at an eighth (a soft halo round bright lights and the sun)
    bu.tInput.value = p.blurB.texture; bu.dir.value.set(1.5 / p.blurC.width, 0);
    pass(p.blurMat, p.blurC);
    bu.tInput.value = p.blurC.texture; bu.dir.value.set(0, 1.5 / p.blurD.height);
    pass(p.blurMat, p.blurD);
    const cu = p.compositeMat.uniforms;
    cu.tBloom.value = p.blurB.texture; cu.tBloom2.value = p.blurD.texture;
    // Light shafts: the sun (or moon) on or near the screen and above the horizon.
    const sd = /** @type {THREE.ShaderMaterial} */ (this.sky.material).uniforms.sunDir.value;
    cam.getWorldDirection(_fw);
    const facing = _fw.dot(sd), rc = this._rayCol;
    let rays = 0;
    if (rc && facing > 0.05 && sd.y > -0.02 && !this.link && !this.optic) {
      _sv.copy(sd).multiplyScalar(1000).add(cam.position).project(cam);
      const sx = _sv.x * 0.5 + 0.5, sy = _sv.y * 0.5 + 0.5;
      // (fades in as the disc comes within half a screen of the view, and as it clears the horizon)
      rays = Math.min(1, (facing - 0.05) * 3) * clamp(1.6 - Math.max(Math.abs(sx - 0.5), Math.abs(sy - 0.5)) * 1.6, 0, 1) * clamp((sd.y + 0.02) * 12, 0, 1);
      if (rays > 0.01) {
        const ru = p.raysMat.uniforms;
        ru.uSun.value.set(sx, sy); ru.uAspect.value = p.sceneRT.width / Math.max(1, p.sceneRT.height); ru.uFrame.value = p.frame % 64;
        pass(p.raysMat, p.rays);
        cu.tRays.value = p.rays.texture;
        // lens ghosts only for the sun itself on screen
        cu.uFlare.value.set(sx, sy, this.night < 0.5 && sx > 0 && sx < 1 && sy > 0 && sy < 1 ? 0.05 * rays : 0);
      }
    }
    if (!(rays > 0.01)) { cu.tRays.value = p.blurD.texture; cu.uRayColor.value.setRGB(0, 0, 0); cu.uFlare.value.set(0, 0, 0); }
    else cu.uRayColor.value.copy(rc).multiplyScalar(rays);
    cu.uNight.value = this.night || 0;
    // Camera motion blur: this frame's clip space back into the last frame's (no blur across a cut or a teleport).
    // None from a seat inside a vehicle: the cockpit moves with the camera, and reprojecting the whole frame by the
    // camera's motion smears the instruments and the frame of the canopy, which are still on screen. (Nor on the
    // first frame after leaving the seat: the last seat-view frame is not reprojected from.)
    _vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const jump = p.prevCam.distanceToSquared(cam.position) > 25;
    if (!this.seatCamera && p.hasPrev && !jump && !this.link && this.motionBlur !== false) {
      cu.uReproj.value.multiplyMatrices(p.prevVP, _ivp.copy(_vp).invert());
      cu.uMotion.value = 0.5;
    } else cu.uMotion.value = 0;
    p.prevVP.copy(_vp); p.prevCam.copy(cam.position); p.hasPrev = !this.seatCamera; p.frame++;
    cu.near.value = cam.near; cu.far.value = cam.far;
    // (through a scope what is far is seen as near)
    if (this.finish) cu.uRange.value.set(SHARP_NEAR, SHARP_GONE).multiplyScalar(this.baseFov / cam.fov); else cu.uRange.value.set(0, 0);
    cu.damage.value = this.damage;
    cu.uTrauma.value.copy(this.trauma); cu.uLens.value.copy(this.lens);
    if (L) cu.uLink.value.set(L.stat, L.noImage, L.analog || 0); else cu.uLink.value.set(0, 0, 0);
    pass(p.compositeMat, this.finish ? this.finish.ldr : null);
    this._finish(!!(L || this.optic));
  }

  dispose() {
    if (this.csm) { this.csm.remove(); this.csm.dispose(); }
    if (this.post) for (const k of ['sceneRT', 'bright', 'blurA', 'blurB', 'blurC', 'blurD', 'rays', 'fxRT', 'maskRT']) this.post[k].dispose();
    if (this.finish) { this.finish.ldr.dispose(); this.finish.smooth.dispose(); }
    this.renderer.dispose();
  }
}
