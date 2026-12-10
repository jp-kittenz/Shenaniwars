/**
 * Diegetic sensor veil (local player only, one draw call per occupied vehicle).
 *
 * The vehicle's optics (naming-registry DiegeticSensorRig: opticCapability, veilRadiusScale, opticPanes) are shown as
 * augmented-reality screens: flat, hard-cornered panes floating around the hull at R = R_hull · veilRadiusScale + 0.6,
 * each facing the vehicle. Whatever is seen through a pane is the optic's picture (plain, THERMAL or NIGHT VISION);
 * outside the panes is the normal view. Each pane has a crisp frame with a soft glow on its edges.
 *
 *  - Hull panes (DRIVER, OPT 1–4) are fixed to the hull.
 *  - Sight panes (GUNNER, TURRET, AA turret, HUD) sit where the camera looks along the gun / the nose, so the
 *    reticle is always inside them.
 *  - Airframe panes (SIDE CAMs, BOTTOM CAM, BOMB CAM, sensor ball) are fixed to the nose.
 * Which panes a vehicle has comes from the registry, so a fighter, a bomber, a gunship and a transport differ.
 *
 * Post path: the panes are drawn with the scene camera into a mask target (MAX blending: overlapping panes MERGE into
 * one region with one outer frame), tested against the scene depth so the hull in front of a pane stays visible.
 * LOW tier (no post chain): the panes are drawn in the scene as tinted glass with the same frame and glow.
 * The symbology (reticles, tracked boxes, leads, missiles, warnings, the bomb lead) is a 2D overlay clipped to the
 * panes: augmented reality, no text labels except LOCKING and MSL.
 *
 * The sensor key / VISION button cycles ON → THERMAL → NIGHT VISION (NVG-only optics: ON ↔ NIGHT VISION); a long
 * press (M on a keyboard) turns the veil off and on. No per-frame allocation.
 */
import * as THREE from 'three';
import { sensorRig, type OpticPane } from '../data/naming-registry.ts';
import { Mod } from '../entities/vehicle-damage.ts';
import { mawsThreat } from '../ai/maws.js';

export const MAX_PANES = 6;
/** Picture modes: 1 plain (ON), 2 thermal, 3 night vision. */
export const SensorMode = { OFF: 0, ON: 1, THERMAL: 2, NVG: 3 } as const;
export const SENSOR_MODE_NAMES = ['VISION OFF', 'VISION ON', 'THERMAL', 'NIGHT VISION'];
const BUTTON_NAMES = ['VIS OFF', 'VIS ON', 'THERM', 'NV'];
const Lock = { HULL: 0, SIGHT: 1, NOSE: 2 } as const;
/** Pane layout: direction (azimuth, + left of forward; elevation) about the vehicle centre, half size in units of R. */
interface PaneLayout { az: number; el: number; hw: number; hh: number; lock: number; kind: string; thermal: boolean }
const L = (az: number, el: number, hw: number, hh: number, lock: number, kind: string, thermal = false): PaneLayout => ({ az, el, hw, hh, lock, kind, thermal });
const LAYOUT: Record<OpticPane, PaneLayout> = {
  DRIVER: L(0.55, 0.04, 0.6, 0.32, Lock.HULL, 'DRIVER'),
  OPT1: L(-1.3, 0.06, 0.4, 0.3, Lock.HULL, 'OPT'),
  OPT2: L(1.55, 0.05, 0.32, 0.25, Lock.HULL, 'OPT'),
  OPT3: L(-0.4, 0.6, 0.3, 0.2, Lock.HULL, 'OPT'),
  OPT4: L(2.15, 0.05, 0.26, 0.22, Lock.HULL, 'OPT'),
  GUNNER: L(0, 0.22, 0.5, 0.32, Lock.SIGHT, 'GUNNER'),
  TURRET: L(0, 0.2, 0.4, 0.26, Lock.SIGHT, 'GUNNER'),
  AA_TURRET: L(0, 0.55, 0.55, 0.4, Lock.SIGHT, 'SKY'),
  HUD: L(0, 0.06, 0.62, 0.36, Lock.SIGHT, 'HUD'),
  SIDE_CAM: L(0.95, -0.05, 0.36, 0.32, Lock.NOSE, 'SIDE'),
  BOMB_CAM: L(0, -0.52, 0.42, 0.3, Lock.NOSE, 'BOMB', true),
  BOTTOM_CAM: L(0, -0.72, 0.46, 0.32, Lock.NOSE, 'BOTTOM', true),
  SENSOR_BALL: L(0, -0.62, 0.62, 0.42, Lock.NOSE, 'BOTTOM', true),
};
/** Jets with SIDE CAMs get one on each side; the right one mirrors the registry's entry. */
const SIDE_R = L(-0.95, -0.05, 0.36, 0.32, Lock.NOSE, 'SIDE');

// One quad per pane slot: position = (corner x, corner y, pane index). The vertex shader places it from the uniforms.
const VERT = /* glsl */ `
uniform vec4 uC[${MAX_PANES}];
uniform vec4 uRt[${MAX_PANES}];
uniform vec4 uUp[${MAX_PANES}];
uniform vec4 uI[${MAX_PANES}];
varying vec2 vL;
varying vec2 vH;
varying vec3 vI;
void main() {
  int i = int(position.z + 0.5);
  vec4 C = uC[i], R = uRt[i], U = uUp[i], I = uI[i];
  vec2 l = position.xy * vec2(R.w + C.w, U.w + C.w);
  vL = l; vH = vec2(R.w, U.w); vI = I.xyz;
  vec3 w = C.xyz + R.xyz * l.x + U.xyz * l.y;
  gl_Position = I.w > 0.5 ? projectionMatrix * viewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
// Hard-cornered box distance in screen pixels (negative inside).
const PX = /* glsl */ `
float panePx() {
  float sd = max(abs(vL.x) - vH.x, abs(vL.y) - vH.y);
  return sd / max(length(fwidth(vL)) * 0.7071, 1e-5);
}`;
/** Mask: r mode/3, g pixels inside the edge / 10 (0 outside), b damage, a outer glow. MAX-blended. */
const MASK_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDepth;
uniform vec2 uInvRes;
uniform float uGlowPx;
varying vec2 vL;
varying vec2 vH;
varying vec3 vI;
${PX}
void main() {
  // The hull (or anything else) in front of the pane stays the normal view.
  if (texture2D(tDepth, gl_FragCoord.xy * uInvRes).x < gl_FragCoord.z - 2e-6) discard;
  float px = panePx();
  if (px < 0.0) gl_FragColor = vec4(vI.x / 3.0, clamp(-px / 10.0, 0.004, 1.0), vI.y, 0.0);
  else {
    float gl = exp(-px / uGlowPx);
    if (gl < 0.02) discard;
    gl_FragColor = vec4(0.0, 0.0, 0.0, gl);
  }
}`;
/** LOW tier: tinted glass, the frame and the glow, drawn in the scene. */
const GLASS_FRAG = /* glsl */ `
precision highp float;
uniform float uGlowPx;
varying vec2 vL;
varying vec2 vH;
varying vec3 vI;
${PX}
void main() {
  float px = panePx();
  vec3 ar = vec3(0.42, 1.0, 0.62);
  if (px < 0.0) {
    float edge = 1.0 - smoothstep(1.2, 2.2, -px);
    float tint = vI.x > 2.5 ? 0.3 : vI.x > 1.5 ? 0.22 : 0.08;
    vec3 c = vI.x > 1.5 && vI.x < 2.5 ? vec3(0.85) : ar;
    gl_FragColor = vec4(mix(c, ar * 1.1, edge), max(tint, edge * 0.95) + exp(px / 3.0) * 0.2);
  } else {
    float gl = exp(-px / uGlowPx) * 0.45;
    if (gl < 0.01) discard;
    gl_FragColor = vec4(ar, gl);
  }
}`;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _n = new THREE.Vector3(), _cc = new THREE.Color();
const AR = '#62ff9a', RED = '#ff3b30', WHITE = '#eafff0';

export class DiegeticSensors {
  /** Picture mode (0 off); the last chosen one is kept for the next vehicle. */
  mode = 0;
  pref: number = SensorMode.ON;
  /** Turned off by a long press (kept for the next vehicle too). */
  off = false;
  /** Chase-camera blend 0..1 (0.25 s ease; player.js: +10° pitch, 15 % pull-back). */
  camK = 0;
  active = false;
  /** Pane i: centre direction n, right r, up u (unit), distance d, half width / height (m), kind, mode, damage. */
  readonly nx = new Float32Array(MAX_PANES); readonly ny = new Float32Array(MAX_PANES); readonly nz = new Float32Array(MAX_PANES);
  readonly rx = new Float32Array(MAX_PANES); readonly rz = new Float32Array(MAX_PANES);
  readonly ux = new Float32Array(MAX_PANES); readonly uy = new Float32Array(MAX_PANES); readonly uz = new Float32Array(MAX_PANES);
  readonly dist = new Float32Array(MAX_PANES); readonly hw = new Float32Array(MAX_PANES); readonly hh = new Float32Array(MAX_PANES);
  readonly pmode = new Float32Array(MAX_PANES); readonly pdmg = new Float32Array(MAX_PANES);
  readonly shown = new Uint8Array(MAX_PANES);
  readonly kinds: string[] = ['', '', '', '', '', ''];
  /** Screen quad of each shown pane (pixels; corners TL, TR, BR, BL) and whether it is wholly in front of the camera. */
  private sx = new Float32Array(MAX_PANES * 4);
  private sy = new Float32Array(MAX_PANES * 4);
  private onScreen = new Uint8Array(MAX_PANES);
  n = 0;
  radius = 1;
  readonly center = new THREE.Vector3();
  stats = { frames: 0, panes: 0, merged: 0, boxes: 0 };
  private uC = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uRt = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uUp = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uI = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private mesh: THREE.Mesh;
  private scene = new THREE.Scene();
  private direct: boolean;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private drawn = false;
  private vehicle: any = null;
  private kind = '';
  private glowPx = 7;

  private readonly game: any;
  constructor(game: any) {
    this.game = game;
    const post = game.render.post;
    this.direct = !post;
    const uniforms = {
      uC: { value: this.uC }, uRt: { value: this.uRt }, uUp: { value: this.uUp }, uI: { value: this.uI },
      tDepth: { value: post ? post.sceneRT.depthTexture : null }, uInvRes: { value: new THREE.Vector2(1, 1) }, uGlowPx: { value: 7 },
    };
    const mat = this.direct
      ? new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: GLASS_FRAG, side: THREE.DoubleSide, depthWrite: false, transparent: true, uniforms })
      : new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: MASK_FRAG, side: THREE.DoubleSide, depthTest: false, depthWrite: false, uniforms,
        blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      });
    const pos = new Float32Array(MAX_PANES * 4 * 3), idx: number[] = [];
    for (let i = 0; i < MAX_PANES; i++) {
      const c = [-1, 1, 1, 1, 1, -1, -1, -1];
      for (let k = 0; k < 4; k++) { pos[(i * 4 + k) * 3] = c[k * 2]; pos[(i * 4 + k) * 3 + 1] = c[k * 2 + 1]; pos[(i * 4 + k) * 3 + 2] = i; }
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    if (this.direct) game.render.scene.add(this.mesh); else this.scene.add(this.mesh);
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.id = 'sensor-hud';
      c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:4';
      document.body.appendChild(c);
      this.canvas = c; this.ctx = c.getContext('2d');
    }
    game.render.veil = this;
  }

  private cap(): string {
    const v = this.game.player && this.game.player.vehicle;
    return v ? sensorRig(v.def).opticCapability : 'NONE';
  }

  /** Sensor key / VISION button: ON → THERMAL → NIGHT VISION (NVG-only optics: ON ↔ NIGHT VISION). Returns the mode name. */
  cycle(): string {
    const cap = this.cap();
    if (cap === 'NONE') { this.mode = 0; return 'NO OPTICS'; }
    const m = this.mode;
    this.mode = m === SensorMode.ON ? (cap === 'NVG_THERMAL' ? SensorMode.THERMAL : SensorMode.NVG) : m === SensorMode.THERMAL ? SensorMode.NVG : SensorMode.ON;
    this.pref = this.mode; this.off = false;
    return SENSOR_MODE_NAMES[this.mode];
  }

  /** Long press / M: the veil off, or back on in the last picture mode. */
  toggle(): string {
    const cap = this.cap();
    if (cap === 'NONE') { this.mode = 0; return 'NO OPTICS'; }
    this.off = this.mode > 0;
    this.mode = this.off ? 0 : this.entryMode(cap);
    return SENSOR_MODE_NAMES[this.mode];
  }

  private entryMode(cap: string): number {
    if (this.off) return 0;
    const p = this.pref || SensorMode.ON;
    return p === SensorMode.THERMAL && cap !== 'NVG_THERMAL' ? SensorMode.ON : p;
  }

  /** Short label for the VISION button, or '' when the vehicle has no optics. */
  buttonLabel(): string {
    const cap = this.cap();
    return cap === 'NONE' ? '' : BUTTON_NAMES[this.mode];
  }

  reset(): void { this.mode = 0; this.camK = 0; this.active = false; this.n = 0; this.clearOverlay(); }

  /** Per frame (presentation, after the camera has moved): builds the panes of the player's vehicle. */
  update(dt: number): void {
    const g = this.game, p = g.player, v = p && p.alive ? p.vehicle : null;
    if (v !== this.vehicle) { this.vehicle = v; this.mode = v ? this.entryMode(sensorRig(v.def).opticCapability) : 0; }
    let on = false;
    this.n = 0;
    if (v && this.mode > 0 && !v.opticsDead) {
      const rig = sensorRig(v.def);
      if (rig.opticCapability !== 'NONE' && rig.opticPanes.length) on = this.build(v, rig);
    }
    this.active = on;
    this.camK += ((on ? 1 : 0) - this.camK) * Math.min(1, dt / 0.25 * 2.2);
    if (Math.abs(this.camK - (on ? 1 : 0)) < 0.01) this.camK = on ? 1 : 0;
    this.mesh.visible = on && this.direct;
    if (on) { this.stats.frames++; this.stats.panes = this.n; this.symbology(v); } else this.clearOverlay();
  }

  /** Builds the panes of v into the arrays and uniforms; true when any is up. */
  build(v: any, rig: any): boolean {
    const def = v.def, h = def.half;
    const R = this.radius = Math.hypot(h[0], h[1], h[2]) * rig.veilRadiusScale + 0.6;
    this.center.copy(v.pos);
    this.kind = def.kind === 'jet' ? 'jet' : def.kind === 'heli' ? 'heli' : def.role === 'aa' ? 'aa' : 'ground';
    v.forward(_f);
    const noseAz = Math.atan2(_f.x, _f.z), noseEl = Math.asin(Math.max(-1, Math.min(1, _f.y)));
    // Damage: OPTICS_RADAR integrity shrinks the panes; power (ENGINE) loss flickers them.
    const S = v.dmgState;
    const integ = S ? S.worst(Mod.OPTICS_RADAR) : 1, power = S ? S.worst(Mod.ENGINE) : 1;
    const shrink = 0.55 + 0.45 * Math.max(0, Math.min(1, integ));
    const dmg = Math.min(1, (1 - Math.min(1, integ)) * 0.8 + (power <= 0 ? 0.6 : 0));
    const thermalCap = rig.opticCapability === 'NVG_THERMAL';
    const panes = rig.opticPanes;
    let n = 0;
    for (let k = 0; k < panes.length && n < MAX_PANES; k++) {
      const name = panes[k] as OpticPane, P = LAYOUT[name];
      if (!P) continue;
      n = this.pane(n, P, v, R, noseAz, noseEl, shrink, dmg, thermalCap);
      if (name === 'SIDE_CAM' && this.kind === 'jet' && n < MAX_PANES) n = this.pane(n, SIDE_R, v, R, noseAz, noseEl, shrink, dmg, thermalCap);
    }
    this.n = n;
    this.uploadAndProject(n);
    return n > 0;
  }

  /** The sight's far point (the gun's aim or the nose) into _v. */
  private sightPoint(v: any): THREE.Vector3 {
    if (this.kind === 'jet' || this.kind === 'heli') { v.forward(_v); }
    else {
      const st = v.def.mounts && v.def.mounts.length ? v.operatorSeat(0) : 0;
      let ay = v.aimYaw ? v.aimYaw[st] : v.yaw;
      const o = v.seats && v.seats[st];
      if (o && o.isPlayer) ay = o.yaw;
      const ap = v.aimPitch ? v.aimPitch[st] || 0 : 0, cp = Math.cos(ap);
      _v.set(Math.sin(ay) * cp, Math.sin(ap), Math.cos(ay) * cp);
    }
    return _v.multiplyScalar(600).add(this.center);
  }

  private pane(n: number, P: PaneLayout, v: any, R: number, noseAz: number, noseEl: number, shrink: number, dmg: number, thermalCap: boolean): number {
    let az: number, el: number;
    const cam = this.game.render && this.game.render.camera;
    if (P.lock === Lock.SIGHT) {
      // Where the camera's line to the sight's far point leaves the sphere R: the reticle sits inside the pane.
      this.sightPoint(v);
      let ok = false;
      if (cam && cam.position) {
        const o = cam.position, dx = _v.x - o.x, dy = _v.y - o.y, dz = _v.z - o.z, l = Math.hypot(dx, dy, dz) || 1;
        const ux = dx / l, uy = dy / l, uz = dz / l, ox = o.x - this.center.x, oy = o.y - this.center.y, oz = o.z - this.center.z;
        const b = ox * ux + oy * uy + oz * uz, c = ox * ox + oy * oy + oz * oz - R * R, disc = b * b - c;
        if (disc > 0) {
          const t = -b + Math.sqrt(disc);
          if (t > 0) { const px = ox + ux * t, py = oy + uy * t, pz = oz + uz * t; az = Math.atan2(px, pz); el = Math.asin(Math.max(-1, Math.min(1, py / R))) + P.el * 0.25; ok = true; }
        }
      }
      if (!ok) {
        _n.copy(_v).sub(this.center).normalize();
        az = Math.atan2(_n.x, _n.z); el = Math.asin(Math.max(-1, Math.min(1, _n.y))) + P.el;
      }
    } else if (P.lock === Lock.NOSE) { az = noseAz + P.az; el = Math.max(-1.4, Math.min(1.4, noseEl + P.el)); }
    else { az = v.yaw + P.az; el = P.el; }
    el = Math.max(-1.45, Math.min(1.45, el!));
    const ce = Math.cos(el!), se = Math.sin(el!), sa = Math.sin(az!), ca = Math.cos(az!);
    this.nx[n] = sa * ce; this.ny[n] = se; this.nz[n] = ca * ce;
    this.rx[n] = -ca; this.rz[n] = sa;
    this.ux[n] = -se * sa; this.uy[n] = ce; this.uz[n] = -se * ca;
    this.dist[n] = R;
    this.hw[n] = P.hw * R * shrink; this.hh[n] = P.hh * R * shrink;
    let mode = this.mode;
    if (P.thermal && thermalCap && mode !== SensorMode.NVG) mode = SensorMode.THERMAL;
    if (!thermalCap && mode === SensorMode.THERMAL) mode = SensorMode.ON;
    this.pmode[n] = mode; this.pdmg[n] = dmg;
    this.kinds[n] = P.kind;
    // A pane between the camera and the hull would hide the vehicle: it folds away.
    let show = 1;
    if (cam && cam.position) {
      _w.copy(cam.position).sub(this.center);
      const dc = _w.length() || 1;
      if ((this.nx[n] * _w.x + this.ny[n] * _w.y + this.nz[n] * _w.z) / dc > 0.62 && dc > R * 0.8) show = 0;
    }
    this.shown[n] = show;
    return n + 1;
  }

  private uploadAndProject(n: number): void {
    const g = this.game, cam = g.render && g.render.camera, C = this.center;
    const H = this.canvas ? this.canvas.clientHeight || 720 : 720, W = this.canvas ? this.canvas.clientWidth || 1280 : 1280;
    const post = g.render && g.render.post;
    const ph = post && post.maskRT ? post.maskRT.height : H;
    this.glowPx = Math.max(4, ph / 110);
    const tanF = cam && cam.fov ? Math.tan(cam.fov * Math.PI / 360) : 0.6;
    if (cam && cam.updateMatrixWorld) { cam.updateMatrixWorld(); if (cam.matrixWorldInverse) cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); }
    for (let i = 0; i < MAX_PANES; i++) {
      if (i >= n) { this.uI[i].w = 0; this.onScreen[i] = 0; continue; }
      const d = this.dist[i];
      const cx = C.x + this.nx[i] * d, cy = C.y + this.ny[i] * d, cz = C.z + this.nz[i] * d;
      // Margin for the glow: ~4 glow widths in world metres at the pane's distance from the camera.
      const dc = cam && cam.position ? Math.hypot(cx - cam.position.x, cy - cam.position.y, cz - cam.position.z) : 20;
      const m = this.glowPx * 4 * (2 * dc * tanF / Math.max(1, ph));
      this.uC[i].set(cx, cy, cz, m);
      this.uRt[i].set(this.rx[i], 0, this.rz[i], this.hw[i]);
      this.uUp[i].set(this.ux[i], this.uy[i], this.uz[i], this.hh[i]);
      this.uI[i].set(this.pmode[i], this.pdmg[i], 0, this.shown[i]);
      // Screen quad (for the symbology clip and hit tests).
      this.onScreen[i] = 0;
      if (!this.shown[i] || !cam || !cam.projectionMatrix) continue;
      let ok = 1;
      for (let k = 0; k < 4; k++) {
        const sxk = k === 0 || k === 3 ? -1 : 1, syk = k < 2 ? 1 : -1;
        _w.set(cx + this.rx[i] * this.hw[i] * sxk + this.ux[i] * this.hh[i] * syk, cy + this.uy[i] * this.hh[i] * syk, cz + this.rz[i] * this.hw[i] * sxk + this.uz[i] * this.hh[i] * syk);
        _w.project(cam);
        if (_w.z > 1 || _w.z < -1) { ok = 0; break; }
        this.sx[i * 4 + k] = (_w.x * 0.5 + 0.5) * W; this.sy[i * 4 + k] = (0.5 - _w.y * 0.5) * H;
      }
      this.onScreen[i] = ok;
    }
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    u.uGlowPx.value = this.glowPx;
  }

  /** Which pane a ray from the vehicle centre along (dx, dy, dz) passes through (as seen from inside), or -1. */
  paneAt(dx: number, dy: number, dz: number): number {
    const l = Math.hypot(dx, dy, dz) || 1, x = dx / l, y = dy / l, z = dz / l;
    let best = -1, bd = 1e9;
    for (let i = 0; i < this.n; i++) {
      const dn = x * this.nx[i] + y * this.ny[i] + z * this.nz[i];
      if (dn <= 0.05) continue;
      const t = this.dist[i] / dn;
      const hx = x * t - this.nx[i] * this.dist[i], hy = y * t - this.ny[i] * this.dist[i], hz = z * t - this.nz[i] * this.dist[i];
      const lx = hx * this.rx[i] + hz * this.rz[i], ly = hx * this.ux[i] + hy * this.uy[i] + hz * this.uz[i];
      if (Math.abs(lx) <= this.hw[i] && Math.abs(ly) <= this.hh[i] && t < bd) { bd = t; best = i; }
    }
    return best;
  }

  /** Which shown pane screen point (x, y) (pixels) falls in, or -1. */
  paneAtScreen(x: number, y: number): number {
    for (let i = 0; i < this.n; i++) {
      if (!this.onScreen[i]) continue;
      let pos = 0, neg = 0;
      for (let k = 0; k < 4; k++) {
        const a = i * 4 + k, b = i * 4 + ((k + 1) & 3);
        const c = (this.sx[b] - this.sx[a]) * (y - this.sy[a]) - (this.sy[b] - this.sy[a]) * (x - this.sx[a]);
        if (c > 0) pos++; else if (c < 0) neg++;
      }
      if (!pos || !neg) return i;
    }
    return -1;
  }

  /** Number of pane pairs that overlap (MERGE): a corner of one seen through the other from the centre. */
  overlaps(): number {
    let m = 0;
    for (let i = 0; i < this.n; i++) for (let j = i + 1; j < this.n; j++) {
      let hit = false;
      for (let s = 0; s < 2 && !hit; s++) {
        const a = s ? j : i, b = s ? i : j, d = this.dist[a];
        for (let k = 0; k < 5 && !hit; k++) {
          const sxk = k === 4 ? 0 : k === 0 || k === 3 ? -0.98 : 0.98, syk = k === 4 ? 0 : k < 2 ? 0.98 : -0.98;
          const px = this.nx[a] * d + this.rx[a] * this.hw[a] * sxk + this.ux[a] * this.hh[a] * syk;
          const py = this.ny[a] * d + this.uy[a] * this.hh[a] * syk;
          const pz = this.nz[a] * d + this.rz[a] * this.hw[a] * sxk + this.uz[a] * this.hh[a] * syk;
          hit = this.paneAtOnly(b, px, py, pz);
        }
      }
      if (hit) m++;
    }
    return (this.stats.merged = m);
  }

  private paneAtOnly(i: number, dx: number, dy: number, dz: number): boolean {
    const l = Math.hypot(dx, dy, dz) || 1, x = dx / l, y = dy / l, z = dz / l;
    const dn = x * this.nx[i] + y * this.ny[i] + z * this.nz[i];
    if (dn <= 0.05) return false;
    const t = this.dist[i] / dn;
    const hx = x * t - this.nx[i] * this.dist[i], hy = y * t - this.ny[i] * this.dist[i], hz = z * t - this.nz[i] * this.dist[i];
    return Math.abs(hx * this.rx[i] + hz * this.rz[i]) <= this.hw[i] && Math.abs(hx * this.ux[i] + hy * this.uy[i] + hz * this.uz[i]) <= this.hh[i];
  }

  /** Renderer hook (post chain): the pane mask, one draw call. Returns whether the veil is on this frame. */
  renderMask(r: THREE.WebGLRenderer, post: any, cam: THREE.Camera): boolean {
    if (!this.active || this.direct) return false;
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    u.tDepth.value = post.sceneRT.depthTexture;
    u.uInvRes.value.set(1 / post.maskRT.width, 1 / post.maskRT.height);
    this.mesh.visible = true;
    r.getClearColor(_cc); const ca = r.getClearAlpha();
    r.setRenderTarget(post.maskRT); r.setClearColor(0x000000, 0); r.clear(true, false, false);
    r.render(this.scene, cam);
    r.setClearColor(_cc, ca);
    this.mesh.visible = false;
    return true;
  }

  // ------------------------------------------------------------------ symbology overlay

  private clearOverlay(): void {
    if (!this.drawn || !this.ctx || !this.canvas) return;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawn = false;
  }

  /** Screen position of world point (x, y, z) into _w (pixels); false when behind the camera. */
  private screen(x: number, y: number, z: number, W: number, H: number): boolean {
    _w.set(x, y, z).project(this.game.render.camera);
    if (_w.z > 1 || _w.z < -1) return false;
    _w.x = (_w.x * 0.5 + 0.5) * W; _w.y = (0.5 - _w.y * 0.5) * H;
    return true;
  }

  /** Clip path: the shown panes (kind '' = all) on screen. Returns whether any was added. */
  private clip(x: CanvasRenderingContext2D, kind: string): boolean {
    x.beginPath();
    let any = false;
    for (let i = 0; i < this.n; i++) {
      if (!this.onScreen[i] || (kind && this.kinds[i] !== kind)) continue;
      x.moveTo(this.sx[i * 4], this.sy[i * 4]);
      for (let k = 1; k < 4; k++) x.lineTo(this.sx[i * 4 + k], this.sy[i * 4 + k]);
      x.closePath(); any = true;
    }
    if (any) x.clip();
    return any;
  }

  private box(x: CanvasRenderingContext2D, cx: number, cy: number, s: number, col: string): void {
    x.strokeStyle = col; x.shadowColor = col; x.strokeRect(cx - s, cy - s * 0.7, 2 * s, 1.4 * s);
  }

  private symbology(v: any): void {
    const c = this.canvas, x = this.ctx;
    if (!c || !x) return;
    const W = c.clientWidth || 1, H = c.clientHeight || 1;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    x.clearRect(0, 0, W, H);
    this.drawn = true;
    this.overlaps();
    const g = this.game, cam = g.render.camera, me = v.team, C = this.center, kind = this.kind;
    const ctl = g.playerCtl, lock = ctl ? ctl.lock : null, locked = !!lock && ctl.lockTime > 0.8;
    x.save();
    x.lineWidth = 1.6; x.font = '700 10px monospace'; x.textAlign = 'center'; x.shadowBlur = 5;
    // Boresight: the gun (ground) or the nose (aircraft), on screen.
    this.sightPoint(v);
    const hasSight = this.screen(_v.x, _v.y, _v.z, W, H), cx = _w.x, cy = _w.y;
    const sight = kind === 'jet' || kind === 'heli' ? 'HUD' : kind === 'aa' ? 'SKY' : 'GUNNER';
    // Symbology scales with the sight pane on screen (its height hp, width wp); the LOCK ZONE is the 0.12 rad seeker
    // cone, kept inside the pane.
    let hp = 120, wp = 200;
    for (let i = 0; i < this.n; i++) if (this.onScreen[i] && this.kinds[i] === sight) {
      hp = Math.hypot(this.sx[i * 4 + 3] - this.sx[i * 4], this.sy[i * 4 + 3] - this.sy[i * 4]);
      wp = Math.hypot(this.sx[i * 4 + 1] - this.sx[i * 4], this.sy[i * 4 + 1] - this.sy[i * 4]);
      break;
    }
    const ppr = H / (2 * Math.tan(((cam as any).fov || 60) * Math.PI / 360)), zr = Math.min(0.12 * ppr, hp * 0.36);
    // ---- sight pane symbology (clipped to the sight pane)
    if (hasSight) {
      x.save();
      if (this.clip(x, sight)) {
        if (kind === 'ground') {
          // Tank sight: a small square, two dashes each side, ticks above and below.
          x.strokeStyle = WHITE; x.shadowColor = AR;
          x.strokeRect(cx - 3.5, cy - 3.5, 7, 7);
          x.beginPath();
          for (let s = -1; s <= 1; s += 2) {
            x.moveTo(cx + s * 9, cy); x.lineTo(cx + s * 15, cy); x.moveTo(cx + s * 20, cy); x.lineTo(cx + s * 30, cy);
            x.moveTo(cx, cy + s * 8); x.lineTo(cx, cy + s * 13);
          }
          x.stroke();
        } else if (kind === 'aa') {
          // LOCK ZONE ring with a centre cross and four ticks.
          x.strokeStyle = RED; x.shadowColor = RED;
          x.beginPath(); x.arc(cx, cy, zr, 0, Math.PI * 2);
          x.moveTo(cx - 7, cy); x.lineTo(cx + 7, cy); x.moveTo(cx, cy - 7); x.lineTo(cx, cy + 7);
          for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; x.moveTo(cx + Math.cos(a) * zr, cy + Math.sin(a) * zr); x.lineTo(cx + Math.cos(a) * (zr - 8), cy + Math.sin(a) * (zr - 8)); }
          x.stroke();
        } else {
          // HUD: the cross (red on a helicopter), the pitch ladder, and the weapons.
          x.strokeStyle = kind === 'heli' ? RED : AR; x.shadowColor = x.strokeStyle;
          x.beginPath(); x.moveTo(cx - 9, cy); x.lineTo(cx + 9, cy); x.moveTo(cx, cy - 9); x.lineTo(cx, cy + 9); x.stroke();
          x.strokeStyle = AR; x.shadowColor = AR;
          const step = Math.max(6, hp * 0.09);
          x.beginPath();
          for (let k = -2; k <= 2; k++) {
            if (!k) { x.moveTo(cx - 34, cy); x.lineTo(cx - 15, cy); x.moveTo(cx + 15, cy); x.lineTo(cx + 34, cy); continue; }
            const yy = cy - k * step, w = Math.abs(k) === 1 ? 22 : 15;
            x.moveTo(cx - w, yy); x.lineTo(cx + w, yy);
          }
          x.stroke();
          if (kind === 'jet') {
            // LOCK ZONE and the air-to-air missiles: two rings each side (dim once fired).
            x.strokeStyle = RED; x.shadowColor = RED; x.beginPath(); x.arc(cx, cy, zr, 0, Math.PI * 2); x.stroke();
            let aam = 0;
            for (const w of v.weapons) if (w.def.homing === 'air') aam += w.ammo;
            for (let k = 0; k < 4; k++) {
              const side = k < 2 ? -1 : 1, px = cx + side * (zr + 12 + (k & 1) * 15);
              x.globalAlpha = k < Math.min(4, aam) ? 1 : 0.25;
              x.strokeStyle = AR; x.shadowColor = AR; x.beginPath(); x.arc(px, cy + 8, 6, 0, Math.PI * 2); x.stroke();
            }
            x.globalAlpha = 1;
          } else {
            // Rocket / missile pods: rings beside the cross, red while that pod reloads or is empty.
            let k = 0, np = 0;
            for (const w of v.weapons) if (w.def.type === 'projectile') np++;
            const left = Math.ceil(np / 2);
            for (const w of v.weapons) {
              if (w.def.type !== 'projectile' || k >= 6) continue;
              const side = k < left ? -1 : 1, j = k < left ? left - 1 - k : k - left;
              const col = w.reloading || w.ammo <= 0 ? RED : AR;
              x.strokeStyle = col; x.shadowColor = col;
              x.beginPath(); x.arc(cx + side * (Math.max(30, wp * 0.16) + j * 18), cy, 6.5, 0, Math.PI * 2); x.stroke();
              k++;
            }
          }
        }
      }
      x.restore();
    }
    // ---- targets (clipped to every pane): tracked / locking / locked boxes, leads, warnings.
    x.save();
    const anyPane = this.clip(x, '');
    let boxes = 0, threatSide = 0;
    const air = kind === 'jet' || kind === 'aa' || kind === 'heli';
    if (anyPane) {
      for (const t of g.vehicles.list) {
        if (!t.alive || t === v || t.team === me || t.team < 0) continue;
        const dx = t.pos.x - C.x, dy = t.pos.y - C.y, dz = t.pos.z - C.z, d = Math.hypot(dx, dy, dz);
        if (d > (t.isAircraft ? 6000 : 2500)) continue;
        if (t.isAircraft && !air && kind !== 'ground') continue;
        const threat = t.isAircraft && kind === 'jet' && this.rwr(t, v);
        if (threat) threatSide = Math.sign(this.sideOf(v, t.pos)) || 1;
        if (!this.screen(t.pos.x, t.pos.y, t.pos.z, W, H)) continue;
        const tx = _w.x, ty = _w.y, k = this.paneAtScreen(tx, ty);
        if (k < 0) continue;
        if (t.isAircraft && this.kinds[k] === 'BOMB') continue;
        const s = Math.max(9, Math.min(46, 700 / d * (t.def.half ? t.def.half[2] : 3)));
        const isLock = t === lock;
        this.box(x, tx, ty, s, isLock || threat ? RED : AR);
        if (isLock && !locked) { x.fillStyle = RED; x.fillText('LOCKING', tx, ty + s * 0.7 + 12); }
        boxes++;
        // LEAD: where a 1,000 m/s round meets it, joined to the box.
        if (t.isAircraft && air && t.vel) {
          const tof = d / 1000, lx = t.pos.x + t.vel.x * tof, ly = t.pos.y + t.vel.y * tof, lz = t.pos.z + t.vel.z * tof;
          if (this.screen(lx, ly, lz, W, H) && Math.hypot(_w.x - tx, _w.y - ty) > s + 6) {
            const ex = _w.x, ey = _w.y, a = Math.atan2(ey - ty, ex - tx);
            x.strokeStyle = AR; x.shadowColor = AR;
            x.beginPath(); x.moveTo(tx + Math.cos(a) * s, ty + Math.sin(a) * s * 0.7); x.lineTo(ex - Math.cos(a) * 5, ey - Math.sin(a) * 5); x.stroke();
            x.strokeRect(ex - 5, ey - 5, 10, 10);
          }
        }
      }
      // Ground targets in the cameras (BOTTOM / SIDE / BOMB): soldiers in the open.
      if (kind === 'heli' || kind === 'jet') {
        for (const s of g.soldiers) {
          if (!s.alive || s.team === me || s.vehicle || boxes > 40) continue;
          const dx = s.pos.x - C.x, dz = s.pos.z - C.z;
          if (dx * dx + dz * dz > 900 * 900) continue;
          if (!this.screen(s.pos.x, s.pos.y + 1, s.pos.z, W, H)) continue;
          const k = this.paneAtScreen(_w.x, _w.y);
          if (k < 0 || this.kinds[k] === 'HUD') continue;
          x.strokeStyle = AR; x.shadowColor = AR; x.strokeRect(_w.x - 6, _w.y - 8, 12, 16); boxes++;
        }
      }
      // Incoming missile: a red MSL box with an arrow along its flight path.
      if (v.isAircraft && kind !== 'aa') {
        const T = mawsThreat(MAWS, v, g);
        if (T) {
          const p = T.p;
          threatSide = Math.sign(this.sideOf(v, p.pos)) || 1;
          if (this.screen(p.pos.x, p.pos.y, p.pos.z, W, H) && this.paneAtScreen(_w.x, _w.y) >= 0) {
            const mx = _w.x, my = _w.y;
            x.strokeStyle = RED; x.shadowColor = RED; x.strokeRect(mx - 18, my - 9, 36, 18);
            x.fillStyle = RED; x.fillText('MSL', mx, my + 4);
            if (this.screen(p.pos.x + p.vel.x * 0.4, p.pos.y + p.vel.y * 0.4, p.pos.z + p.vel.z * 0.4, W, H)) {
              const a = Math.atan2(_w.y - my, _w.x - mx), ax = mx + Math.cos(a) * 40, ay = my + Math.sin(a) * 40;
              x.beginPath(); x.moveTo(mx + Math.cos(a) * 20, my + Math.sin(a) * 12); x.lineTo(ax, ay);
              x.moveTo(ax, ay); x.lineTo(ax - Math.cos(a - 0.5) * 8, ay - Math.sin(a - 0.5) * 8);
              x.moveTo(ax, ay); x.lineTo(ax - Math.cos(a + 0.5) * 8, ay - Math.sin(a + 0.5) * 8); x.stroke();
            }
          }
        }
      }
      // BOMB CAM: where a bomb released now would land (fall time from height and sink rate), as an ellipse with a cross.
      if (kind === 'jet') {
        const vel = v.vel || _f.set(0, 0, 0), hgt = Math.max(1, v.altitude || 1), gr = 9.81;
        const t = (vel.y + Math.sqrt(vel.y * vel.y + 2 * gr * hgt)) / gr;
        const ix = C.x + vel.x * t * 0.92, iz = C.z + vel.z * t * 0.92, iy = Math.max(g.map.terrain.height(ix, iz), 0);
        if (this.screen(ix, iy, iz, W, H)) {
          const k = this.paneAtScreen(_w.x, _w.y);
          if (k >= 0 && this.kinds[k] === 'BOMB') {
            x.strokeStyle = AR; x.shadowColor = AR;
            x.beginPath(); x.ellipse(_w.x, _w.y, 24, 12, 0, 0, Math.PI * 2);
            x.moveTo(_w.x - 24, _w.y); x.lineTo(_w.x + 24, _w.y); x.moveTo(_w.x, _w.y - 12); x.lineTo(_w.x, _w.y + 12); x.stroke();
          }
        }
      }
    }
    x.restore();
    this.stats.boxes = boxes;
    // ---- warning triangle in the top corner of the pane on the threat's side (or the HUD).
    if (threatSide) {
      let best = -1;
      for (let i = 0; i < this.n; i++) {
        if (!this.onScreen[i]) continue;
        if (this.kinds[i] === 'SIDE' && Math.sign(this.sideOfPane(i, v)) === threatSide) best = i;
      }
      if (best < 0) for (let i = 0; i < this.n; i++) if (this.onScreen[i] && this.kinds[i] === 'HUD') best = i;
      if (best >= 0 && ((g.time * 3) | 0) % 2 === 0) {
        // (the outer top corner: the right one for a pane on the right of the screen)
        const right = this.sx[best * 4] + this.sx[best * 4 + 1] > W;
        const px = (right ? this.sx[best * 4 + 1] : this.sx[best * 4]) + (right ? -22 : 22), py = (right ? this.sy[best * 4 + 1] : this.sy[best * 4]) + 22;
        x.strokeStyle = RED; x.shadowColor = RED; x.fillStyle = RED;
        x.beginPath(); x.moveTo(px, py - 10); x.lineTo(px + 10, py + 8); x.lineTo(px - 10, py + 8); x.closePath(); x.stroke();
        x.fillRect(px - 1, py - 4, 2, 7); x.fillRect(px - 1, py + 4.5, 2, 2);
      }
    }
    x.restore();
  }

  /** + when world point p is left of the vehicle's nose, − right (yaw grows to the left). */
  private sideOf(v: any, p: any): number {
    v.forward(_n);
    const dx = p.x - v.pos.x, dz = p.z - v.pos.z;
    return _n.z * dx - _n.x * dz;
  }

  private sideOfPane(i: number, v: any): number {
    v.forward(_n);
    return _n.z * this.nx[i] - _n.x * this.nz[i];
  }

  /** RWR: an enemy aircraft within 3 km pointing its nose at us (±15°). */
  private rwr(t: any, v: any): boolean {
    const dx = v.pos.x - t.pos.x, dy = v.pos.y - t.pos.y, dz = v.pos.z - t.pos.z, d = Math.hypot(dx, dy, dz);
    if (d > 3000) return false;
    t.forward(_f);
    return (_f.x * dx + _f.y * dy + _f.z * dz) / d > 0.966;
  }
}
const MAWS = { skill: 1.25 };
