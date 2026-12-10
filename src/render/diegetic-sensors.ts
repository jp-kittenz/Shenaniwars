/**
 * Diegetic sensor veil (local player only, one draw call per occupied vehicle).
 *
 * The vehicle's optics (naming-registry DiegeticSensorRig: opticCapability, veilRadiusScale, opticPanes) are shown as
 * augmented-reality screens: flat, hard-cornered panes around the hull, each with a crisp frame and a soft glow on its
 * edges. Whatever is seen through a pane is the optic's picture (plain, THERMAL or NIGHT VISION); outside the panes is
 * the normal view.
 *
 * Layout (tidy, after the sketches):
 *  - Hull panes (DRIVER, side and commander optics) stand on one ring around the hull, upright, facing it, all on the
 *    same band; aircraft side cameras flank the HUD on the nose's ring.
 *  - The sight pane (GUNNER, TURRET, the AA sky pane, the HUD) sits on the camera's line to the reticle, so the
 *    reticle is always inside it.
 *  - Under-panes (BOTTOM / BOMB CAM, the recon sensor ball) hang below the airframe, tilted toward the camera.
 *  - Panes are sized from the camera's distance (a set share of the screen height), so every vehicle's panes are big
 *    enough to use; they are lifted clear of the ground (under-panes fold away when too low); a pane between the
 *    camera and the hull folds away.
 *
 * Every pane works: enemies seen through any pane are boxed and SPOTTED for the team (minimap); the DRIVER pane draws
 * the predicted track; the GUNNER pane the tank sight; the sky pane / HUD the LOCK ZONE (it appears when an enemy
 * aircraft enters the frontal cone and closes onto it over LOCK_TIME, then the missile can go); SIDE cams the RWR
 * warnings and incoming-missile boxes; the BOMB CAM the bomb lead; BOTTOM cams track ground targets.
 *
 * Post path: the panes are drawn with the scene camera into a mask target (MAX blending: overlapping panes MERGE into
 * one region with one frame), tested against the scene depth so the hull in front of a pane stays visible.
 * LOW tier (no post chain): the panes are tinted glass in the scene, and the picture modes are CSS backdrop filters
 * clipped to each pane. No per-frame allocation in the 3D path.
 */
import * as THREE from 'three';
import { sensorRig, type OpticPane } from '../data/naming-registry.ts';
import { Mod } from '../entities/vehicle-damage.ts';
import { mawsThreat } from '../ai/maws.js';
import { LOCK_CONE, lockProgress } from '../weapons/lock-on.ts';

/** Puts an overlay over the 3D view but under the HUD and the touch controls (before #hud in #app). */
export function underHud(el: HTMLElement): void {
  const hud = document.getElementById('hud');
  if (hud && hud.parentNode) hud.parentNode.insertBefore(el, hud); else document.body.appendChild(el);
}

export const MAX_PANES = 6;
/** Picture modes: 1 plain (ON), 2 thermal, 3 night vision. */
export const SensorMode = { OFF: 0, ON: 1, THERMAL: 2, NVG: 3 } as const;
export const SENSOR_MODE_NAMES = ['VISION OFF', 'VISION ON', 'THERMAL', 'NIGHT VISION'];
const BUTTON_NAMES = ['VIS OFF', 'VIS ON', 'THERM', 'NV'];
const Place = { RING: 0, SIGHT: 1, UNDER: 2 } as const;
/**
 * Pane layout. RING: azimuth (+ left of the hull's / nose's forward) and a band row (0 on the band, 1 raised a row);
 * SIGHT: on the reticle line; UNDER: below the airframe. Size: half height as a share of the screen height (f) and
 * width / height (wf).
 */
interface PaneLayout { place: number; az: number; row: number; f: number; wf: number; nose: boolean; kind: string; thermal: boolean }
const P = (place: number, az: number, row: number, f: number, wf: number, nose: boolean, kind: string, thermal = false): PaneLayout => ({ place, az, row, f, wf, nose, kind, thermal });
const LAYOUT: Record<OpticPane, PaneLayout> = {
  DRIVER: P(Place.RING, 0.62, 0, 0.17, 1.75, false, 'DRIVER'),
  OPT1: P(Place.RING, -1.4, 0, 0.15, 1.35, false, 'OPT'),
  OPT2: P(Place.RING, 1.95, 0, 0.14, 1.3, false, 'OPT'),
  OPT3: P(Place.RING, -0.62, 1, 0.13, 1.3, false, 'OPT'),
  OPT4: P(Place.RING, -2.1, 0, 0.13, 1.3, false, 'OPT'),
  GUNNER: P(Place.SIGHT, 0, 0, 0.2, 1.6, false, 'GUNNER'),
  TURRET: P(Place.SIGHT, 0, 0, 0.18, 1.55, false, 'GUNNER'),
  AA_TURRET: P(Place.SIGHT, 0, 0, 0.21, 1.4, false, 'SKY'),
  HUD: P(Place.SIGHT, 0, 0, 0.17, 1.75, true, 'HUD'),
  SIDE_CAM: P(Place.RING, 1.0, 0, 0.13, 1.2, true, 'SIDE'),
  BOMB_CAM: P(Place.UNDER, 0, 0, 0.12, 1.45, true, 'BOMB', true),
  BOTTOM_CAM: P(Place.UNDER, 0, 0, 0.13, 1.55, true, 'BOTTOM', true),
  SENSOR_BALL: P(Place.UNDER, 0, 0, 0.16, 1.5, true, 'BOTTOM', true),
};
/** Jets with SIDE CAMs get one on each side; the right one mirrors the registry's entry. */
const SIDE_R = P(Place.RING, -1.0, 0, 0.13, 1.2, true, 'SIDE');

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
    gl_FragColor = vec4(ar * mix(1.0, 1.1, edge), max(0.06, edge * 0.95) + exp(px / 3.0) * 0.2);
  } else {
    float gl = exp(-px / uGlowPx) * 0.45;
    if (gl < 0.01) discard;
    gl_FragColor = vec4(ar, gl);
  }
}`;
/** LOW tier picture modes (CSS backdrop filters clipped to the panes). */
const CSS_FILTER = ['', 'contrast(1.08) saturate(0.85)', 'grayscale(1) contrast(1.9) brightness(1.25)', 'grayscale(1) brightness(2.4) contrast(1.2) sepia(1) hue-rotate(60deg) saturate(3.5)'];

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _n = new THREE.Vector3(), _cc = new THREE.Color();
const AR = '#62ff9a', RED = '#ff3b30', WHITE = '#eafff0';
const MAWS = { skill: 1.25 };

export class DiegeticSensors {
  /** Picture mode (0 off); the last chosen one is kept for the next vehicle. */
  mode = 0;
  pref: number = SensorMode.ON;
  /** Turned off by a long press (kept for the next vehicle too). */
  off = false;
  /** Chase-camera blend 0..1 (0.25 s ease; player.js: +10° pitch, 15 % pull-back). */
  camK = 0;
  active = false;
  /** Pane i: centre p (world), right r, up u, outward normal n (unit), half width / height (m), kind, mode, damage. */
  readonly px = new Float32Array(MAX_PANES); readonly py = new Float32Array(MAX_PANES); readonly pz = new Float32Array(MAX_PANES);
  readonly rx = new Float32Array(MAX_PANES); readonly ry = new Float32Array(MAX_PANES); readonly rz = new Float32Array(MAX_PANES);
  readonly ux = new Float32Array(MAX_PANES); readonly uy = new Float32Array(MAX_PANES); readonly uz = new Float32Array(MAX_PANES);
  readonly nx = new Float32Array(MAX_PANES); readonly ny = new Float32Array(MAX_PANES); readonly nz = new Float32Array(MAX_PANES);
  readonly hw = new Float32Array(MAX_PANES); readonly hh = new Float32Array(MAX_PANES);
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
  stats = { frames: 0, panes: 0, merged: 0, boxes: 0, spotted: 0, lifted: 0 };
  private uC = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uRt = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uUp = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uI = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private mesh: THREE.Mesh;
  private scene = new THREE.Scene();
  private direct: boolean;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private cssPanes: HTMLDivElement[] = [];
  private cssKey: string[] = [];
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
      c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
      underHud(c);
      this.canvas = c; this.ctx = c.getContext('2d');
      if (this.direct) for (let i = 0; i < MAX_PANES; i++) {
        const d = document.createElement('div');
        d.style.cssText = 'position:fixed;inset:0;pointer-events:none;display:none';
        underHud(d);
        this.cssPanes.push(d); this.cssKey.push('');
      }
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
    this.cssUpdate(on);
  }

  /** Builds the panes of v into the arrays and uniforms; true when any is up. */
  build(v: any, rig: any): boolean {
    const def = v.def, h = def.half;
    this.center.copy(v.pos);
    const C = this.center;
    this.kind = def.kind === 'jet' ? 'jet' : def.kind === 'heli' ? 'heli' : def.role === 'aa' ? 'aa' : 'ground';
    const air = this.kind === 'jet' || this.kind === 'heli';
    // Ring radius: just outside the hull (aircraft: around the nose).
    const Rr = this.radius = air ? h[2] * 0.95 + 2.5 : Math.hypot(h[0], h[2]) * Math.max(0.9, rig.veilRadiusScale * 0.8) + 0.9;
    // Size unit: the view's half height at the vehicle's distance from the camera.
    const cam = this.game.render && this.game.render.camera;
    const hasCam = !!(cam && cam.position && cam.fov);
    const tanF = hasCam ? Math.tan(cam.fov * Math.PI / 360) : 0.6;
    const dC = hasCam ? Math.max(Rr * 1.3, cam.position.distanceTo(C)) : Rr * 2.4;
    const unit = dC * tanF;
    v.forward(_f);
    const noseAz = Math.atan2(_f.x, _f.z);
    // Damage: OPTICS_RADAR integrity shrinks the panes; power (ENGINE) loss flickers them.
    const S = v.dmgState;
    const integ = S ? S.worst(Mod.OPTICS_RADAR) : 1, power = S ? S.worst(Mod.ENGINE) : 1;
    const shrink = 0.55 + 0.45 * Math.max(0, Math.min(1, integ));
    const dmg = Math.min(1, (1 - Math.min(1, integ)) * 0.8 + (power <= 0 ? 0.6 : 0));
    const thermalCap = rig.opticCapability === 'NVG_THERMAL';
    const panes = rig.opticPanes;
    // The band: every ring pane shares one height (the largest band pane's), its bottom at the hull's middle.
    let bandH = 0;
    for (let k = 0; k < panes.length; k++) { const L = LAYOUT[panes[k] as OpticPane]; if (L && L.place === Place.RING && L.row === 0) bandH = Math.max(bandH, L.f); }
    const bandHH = bandH * unit * shrink;
    let n = 0;
    for (let k = 0; k < panes.length && n < MAX_PANES; k++) {
      const name = panes[k] as OpticPane, L = LAYOUT[name];
      if (!L) continue;
      n = this.pane(n, L, v, Rr, unit, bandHH, noseAz, shrink, dmg, thermalCap);
      if (name === 'SIDE_CAM' && this.kind === 'jet' && n < MAX_PANES) n = this.pane(n, SIDE_R, v, Rr, unit, bandHH, noseAz, shrink, dmg, thermalCap);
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

  private pane(n: number, L: PaneLayout, v: any, Rr: number, unit: number, bandHH: number, noseAz: number, shrink: number, dmg: number, thermalCap: boolean): number {
    const C = this.center, h = v.def.half;
    const cam = this.game.render && this.game.render.camera;
    let hh = (L.place === Place.RING && L.row === 0 ? bandHH : L.f * unit * shrink), hw = hh * L.wf;
    let cx: number, cy: number, cz: number;
    if (L.place === Place.SIGHT) {
      // On the camera's line to the sight's far point, where it leaves the sphere around the hull.
      this.sightPoint(v);
      const Rs = Rr * 1.15;
      let ok = false;
      cx = C.x; cy = C.y; cz = C.z;
      if (cam && cam.position) {
        const o = cam.position, dx = _v.x - o.x, dy = _v.y - o.y, dz = _v.z - o.z, l = Math.hypot(dx, dy, dz) || 1;
        const ux = dx / l, uy = dy / l, uz = dz / l, ox = o.x - C.x, oy = o.y - C.y, oz = o.z - C.z;
        const b = ox * ux + oy * uy + oz * uz, c = ox * ox + oy * oy + oz * oz - Rs * Rs, disc = b * b - c;
        if (disc > 0) { const t = -b + Math.sqrt(disc); if (t > 0) { cx = o.x + ux * t; cy = o.y + uy * t; cz = o.z + uz * t; ok = true; } }
      }
      if (!ok) { _n.copy(_v).sub(C).normalize(); cx = C.x + _n.x * Rs; cy = C.y + _n.y * Rs + hh * 0.6; cz = C.z + _n.z * Rs; }
      // The sight stands beyond the hull: grow it by its extra distance so it keeps its share of the screen.
      if (cam && cam.position) {
        const o = cam.position, dc = Math.max(Rr * 1.3, Math.hypot(o.x - C.x, o.y - C.y, o.z - C.z));
        const k = Math.min(2.2, Math.max(1, Math.hypot(cx - o.x, cy - o.y, cz - o.z) / dc));
        hh *= k; hw *= k;
      }
      // Facing the hull: normal from the centre, right horizontal, up from the two.
      let nx = cx - C.x, ny = cy - C.y, nz = cz - C.z; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const az = Math.atan2(nx, nz);
      this.setBasis(n, -Math.cos(az), 0, Math.sin(az), nx, ny, nz);
    } else if (L.place === Place.UNDER) {
      // Below the airframe, a little forward, tilted up toward the chase camera.
      const fx = Math.sin(noseAz), fz = Math.cos(noseAz);
      const drop = h[1] + hh * 0.75 + 1.2;
      cx = C.x + fx * Rr * 0.3; cy = C.y - drop; cz = C.z + fz * Rr * 0.3;
      const t = 0.75; // tilt (rad) from horizontal
      const ux = fx * Math.cos(t), uy = Math.sin(t), uz = fz * Math.cos(t);
      const rx = -fz, rz = fx;
      // normal = r × u, pointing away from the centre (downward-ish)
      let nx = 0 * uz - rz * uy, ny = rz * ux - rx * uz, nz = rx * uy - 0 * ux;
      if (nx * (cx - C.x) + ny * (cy - C.y) + nz * (cz - C.z) < 0) { nx = -nx; ny = -ny; nz = -nz; }
      this.rx[n] = rx; this.ry[n] = 0; this.rz[n] = rz; this.ux[n] = ux; this.uy[n] = uy; this.uz[n] = uz; this.nx[n] = nx; this.ny[n] = ny; this.nz[n] = nz;
    } else {
      // On the ring, upright, facing the hull; the band's bottom at the hull's middle (a raised row sits on top of it).
      const base = L.nose ? noseAz : v.yaw, az = base + L.az;
      const sa = Math.sin(az), ca = Math.cos(az);
      cx = C.x + sa * Rr; cz = C.z + ca * Rr;
      cy = C.y + (L.nose ? hh * 0.15 : hh * 0.8) + L.row * (bandHH * 2 + hh * 0.1);
      this.setBasis(n, -ca, 0, sa, sa, 0, ca);
    }
    this.hw[n] = hw; this.hh[n] = hh;
    let show = 1;
    // Clear of the ground: lift until every corner stands 0.35 m above the terrain (or the water); under-panes too
    // low under the airframe fold away instead.
    const T = this.game.map && this.game.map.terrain;
    if (T) {
      let need = 0;
      for (let k = 0; k < 4; k++) {
        const sxk = k === 0 || k === 3 ? -1 : 1, syk = k < 2 ? 1 : -1;
        const x = cx + this.rx[n] * hw * sxk + this.ux[n] * hh * syk, y = cy + this.ry[n] * hw * sxk + this.uy[n] * hh * syk, z = cz + this.rz[n] * hw * sxk + this.uz[n] * hh * syk;
        const gy = Math.max(T.height(x, z), 0) + 0.35;
        if (gy - y > need) need = gy - y;
      }
      if (need > 0) {
        if (L.place === Place.UNDER && need > hh * 0.6) show = 0;
        else { cy += need; this.stats.lifted++; }
      }
    }
    this.px[n] = cx; this.py[n] = cy; this.pz[n] = cz;
    let mode = this.mode;
    if (L.thermal && thermalCap && mode !== SensorMode.NVG) mode = SensorMode.THERMAL;
    if (!thermalCap && mode === SensorMode.THERMAL) mode = SensorMode.ON;
    this.pmode[n] = mode; this.pdmg[n] = dmg;
    this.kinds[n] = L.kind;
    // A pane between the camera and the hull would hide the vehicle: it folds away.
    if (cam && cam.position && L.place === Place.RING) {
      _w.copy(cam.position).sub(C);
      const dc = _w.length() || 1;
      const ox = cx - C.x, oz = cz - C.z, ol = Math.hypot(ox, oz) || 1;
      if ((ox * _w.x + oz * _w.z) / (ol * dc) > 0.6 && dc > Rr * 0.8) show = 0;
    }
    this.shown[n] = show;
    return n + 1;
  }

  private setBasis(i: number, rx: number, ry: number, rz: number, nx: number, ny: number, nz: number): void {
    this.rx[i] = rx; this.ry[i] = ry; this.rz[i] = rz; this.nx[i] = nx; this.ny[i] = ny; this.nz[i] = nz;
    // up = n × r (points up for a pane facing the centre)
    let ux = ny * rz - nz * ry, uy = nz * rx - nx * rz, uz = nx * ry - ny * rx;
    if (uy < 0) { ux = -ux; uy = -uy; uz = -uz; }
    const l = Math.hypot(ux, uy, uz) || 1;
    this.ux[i] = ux / l; this.uy[i] = uy / l; this.uz[i] = uz / l;
  }

  private uploadAndProject(n: number): void {
    const g = this.game, cam = g.render && g.render.camera;
    const H = this.canvas ? this.canvas.clientHeight || 720 : 720, W = this.canvas ? this.canvas.clientWidth || 1280 : 1280;
    const post = g.render && g.render.post;
    const ph = post && post.maskRT ? post.maskRT.height : H;
    this.glowPx = Math.max(4, ph / 110);
    const tanF = cam && cam.fov ? Math.tan(cam.fov * Math.PI / 360) : 0.6;
    if (cam && cam.updateMatrixWorld) { cam.updateMatrixWorld(); if (cam.matrixWorldInverse) cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); }
    for (let i = 0; i < MAX_PANES; i++) {
      if (i >= n) { this.uI[i].w = 0; this.onScreen[i] = 0; continue; }
      const cx = this.px[i], cy = this.py[i], cz = this.pz[i];
      // Margin for the glow: ~4 glow widths in world metres at the pane's distance from the camera.
      const dc = cam && cam.position ? Math.hypot(cx - cam.position.x, cy - cam.position.y, cz - cam.position.z) : 20;
      const m = this.glowPx * 4 * (2 * dc * tanF / Math.max(1, ph));
      this.uC[i].set(cx, cy, cz, m);
      this.uRt[i].set(this.rx[i], this.ry[i], this.rz[i], this.hw[i]);
      this.uUp[i].set(this.ux[i], this.uy[i], this.uz[i], this.hh[i]);
      this.uI[i].set(this.pmode[i], this.pdmg[i], 0, this.shown[i]);
      // Screen quad (symbology clip, hit tests, the LOW tier's CSS panes).
      this.onScreen[i] = 0;
      if (!this.shown[i] || !cam || !cam.projectionMatrix) continue;
      let ok = 1;
      for (let k = 0; k < 4; k++) {
        const sxk = k === 0 || k === 3 ? -1 : 1, syk = k < 2 ? 1 : -1;
        _w.set(cx + this.rx[i] * this.hw[i] * sxk + this.ux[i] * this.hh[i] * syk, cy + this.ry[i] * this.hw[i] * sxk + this.uy[i] * this.hh[i] * syk, cz + this.rz[i] * this.hw[i] * sxk + this.uz[i] * this.hh[i] * syk);
        _w.project(cam);
        if (_w.z > 1 || _w.z < -1) { ok = 0; break; }
        this.sx[i * 4 + k] = (_w.x * 0.5 + 0.5) * W; this.sy[i * 4 + k] = (0.5 - _w.y * 0.5) * H;
      }
      this.onScreen[i] = ok;
    }
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    u.uGlowPx.value = this.glowPx;
  }

  /** LOW tier: each pane's picture mode as a CSS backdrop filter clipped to its screen quad. */
  private cssUpdate(on: boolean): void {
    for (let i = 0; i < this.cssPanes.length; i++) {
      const d = this.cssPanes[i];
      const use = on && i < this.n && this.onScreen[i] && this.pmode[i] > 1;
      if (!use) { if (this.cssKey[i] !== '') { d.style.display = 'none'; this.cssKey[i] = ''; } continue; }
      const b = i * 4;
      // (rounded to whole pixels; rewritten only when it moved)
      const key = `${this.pmode[i]}|${this.sx[b] | 0},${this.sy[b] | 0},${this.sx[b + 1] | 0},${this.sy[b + 1] | 0},${this.sx[b + 2] | 0},${this.sy[b + 2] | 0},${this.sx[b + 3] | 0},${this.sy[b + 3] | 0}`;
      if (key === this.cssKey[i]) continue;
      this.cssKey[i] = key;
      const f = CSS_FILTER[this.pmode[i]];
      d.style.display = 'block';
      (d.style as any).backdropFilter = f; (d.style as any).webkitBackdropFilter = f;
      d.style.clipPath = `polygon(${this.sx[b] | 0}px ${this.sy[b] | 0}px, ${this.sx[b + 1] | 0}px ${this.sy[b + 1] | 0}px, ${this.sx[b + 2] | 0}px ${this.sy[b + 2] | 0}px, ${this.sx[b + 3] | 0}px ${this.sy[b + 3] | 0}px)`;
    }
  }

  /** Which pane a ray from the vehicle centre along (dx, dy, dz) passes through (as seen from inside), or -1. */
  paneAt(dx: number, dy: number, dz: number): number {
    let best = -1, bd = 1e9;
    for (let i = 0; i < this.n; i++) { const t = this.rayT(i, dx, dy, dz); if (t > 0 && t < bd) { bd = t; best = i; } }
    return best;
  }

  /** Whether a ray from the centre along (dx, dy, dz) passes through pane i. */
  paneAtOnly(i: number, dx: number, dy: number, dz: number): boolean { return this.rayT(i, dx, dy, dz) > 0; }

  private rayT(i: number, dx: number, dy: number, dz: number): number {
    const C = this.center, l = Math.hypot(dx, dy, dz) || 1, x = dx / l, y = dy / l, z = dz / l;
    // plane normal (r × u), oriented away from the centre
    let nx = this.ry[i] * this.uz[i] - this.rz[i] * this.uy[i], ny = this.rz[i] * this.ux[i] - this.rx[i] * this.uz[i], nz = this.rx[i] * this.uy[i] - this.ry[i] * this.ux[i];
    const ox = this.px[i] - C.x, oy = this.py[i] - C.y, oz = this.pz[i] - C.z;
    let dist = ox * nx + oy * ny + oz * nz;
    if (dist < 0) { nx = -nx; ny = -ny; nz = -nz; dist = -dist; }
    const dn = x * nx + y * ny + z * nz;
    if (dn <= 0.05) return -1;
    const t = dist / dn;
    const hx = x * t - ox, hy = y * t - oy, hz = z * t - oz;
    const lx = hx * this.rx[i] + hy * this.ry[i] + hz * this.rz[i], ly = hx * this.ux[i] + hy * this.uy[i] + hz * this.uz[i];
    return Math.abs(lx) <= this.hw[i] && Math.abs(ly) <= this.hh[i] ? t : -1;
  }

  /** Corner (or centre) of pane a relative to the vehicle centre, scaled f, into _n. */
  corner(a: number, sxk: number, syk: number): THREE.Vector3 {
    const C = this.center;
    return _n.set(this.px[a] - C.x + this.rx[a] * this.hw[a] * sxk + this.ux[a] * this.hh[a] * syk,
      this.py[a] - C.y + this.ry[a] * this.hw[a] * sxk + this.uy[a] * this.hh[a] * syk,
      this.pz[a] - C.z + this.rz[a] * this.hw[a] * sxk + this.uz[a] * this.hh[a] * syk);
  }

  /** Number of pane pairs that overlap (MERGE): a corner of one seen through the other from the centre. */
  overlaps(): number {
    let m = 0;
    for (let i = 0; i < this.n; i++) for (let j = i + 1; j < this.n; j++) {
      let hit = false;
      for (let s = 0; s < 2 && !hit; s++) {
        const a = s ? j : i, b = s ? i : j;
        for (let k = 0; k < 5 && !hit; k++) {
          const c = this.corner(a, k === 4 ? 0 : k === 0 || k === 3 ? -0.98 : 0.98, k === 4 ? 0 : k < 2 ? 0.98 : -0.98);
          hit = this.paneAtOnly(b, c.x, c.y, c.z);
        }
      }
      if (hit) m++;
    }
    return (this.stats.merged = m);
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
    const ctl = g.playerCtl, lock = ctl && ctl.lock && ctl.lock.alive ? ctl.lock : null;
    const lk = lock ? lockProgress(ctl.lockTime) : 0;
    x.save();
    x.lineWidth = 1.6; x.font = '700 10px monospace'; x.textAlign = 'center'; x.shadowBlur = 5;
    // Boresight: the gun (ground) or the nose (aircraft), on screen.
    this.sightPoint(v);
    const hasSight = this.screen(_v.x, _v.y, _v.z, W, H), cx = _w.x, cy = _w.y;
    const sight = kind === 'jet' || kind === 'heli' ? 'HUD' : kind === 'aa' ? 'SKY' : 'GUNNER';
    // Symbology scales with the sight pane on screen (its height hp, width wp).
    let hp = 120, wp = 200;
    for (let i = 0; i < this.n; i++) if (this.onScreen[i] && this.kinds[i] === sight) {
      hp = Math.hypot(this.sx[i * 4 + 3] - this.sx[i * 4], this.sy[i * 4 + 3] - this.sy[i * 4]);
      wp = Math.hypot(this.sx[i * 4 + 1] - this.sx[i * 4], this.sy[i * 4 + 1] - this.sy[i * 4]);
      break;
    }
    const ppr = H / (2 * Math.tan(((cam as any).fov || 60) * Math.PI / 360));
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
          x.strokeStyle = WHITE; x.shadowColor = AR;
          x.beginPath(); x.moveTo(cx - 8, cy); x.lineTo(cx + 8, cy); x.moveTo(cx, cy - 8); x.lineTo(cx, cy + 8); x.stroke();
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
            // The air-to-air missiles: two rings each side (dim once fired).
            let aam = 0;
            for (const w of v.weapons) if (w.def.homing === 'air') aam += w.ammo;
            for (let k = 0; k < 4; k++) {
              const side = k < 2 ? -1 : 1, px = cx + side * (Math.max(48, wp * 0.22) + (k & 1) * 15);
              x.globalAlpha = k < Math.min(4, aam) ? 1 : 0.25;
              x.beginPath(); x.arc(px, cy + 8, 6, 0, Math.PI * 2); x.stroke();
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
    // ---- DRIVER pane: the predicted track (where the hull goes in the next ~15 m at this steering).
    if (kind === 'ground' || kind === 'aa') {
      x.save();
      if (this.clip(x, 'DRIVER')) {
        const st = v.controls ? v.controls.steer || 0 : 0, rev = (v.speed || 0) < -0.5 ? -1 : 1, half = v.def.half;
        x.strokeStyle = AR; x.shadowColor = AR; x.globalAlpha = 0.85;
        for (let side = -1; side <= 1; side += 2) {
          let hx = v.pos.x, hz = v.pos.z, yaw = v.yaw, first = true;
          const off = half[0] * 0.85 * side;
          x.beginPath();
          for (let k = 0; k <= 10; k++) {
            const px = hx - Math.cos(yaw) * off + Math.sin(yaw) * half[2] * rev, pz = hz + Math.sin(yaw) * off + Math.cos(yaw) * half[2] * rev;
            const gy = g.map ? Math.max(g.map.terrain.height(px, pz), 0) + 0.1 : v.pos.y;
            if (this.screen(px, gy, pz, W, H)) { if (first) x.moveTo(_w.x, _w.y); else x.lineTo(_w.x, _w.y); first = false; }
            hx += Math.sin(yaw) * 1.5 * rev; hz += Math.cos(yaw) * 1.5 * rev; yaw += st * 0.06 * rev;
          }
          x.stroke();
        }
        x.globalAlpha = 1;
      }
      x.restore();
    }
    // ---- targets (clipped to every pane): boxes, leads, the lock zone, warnings. Everything boxed is SPOTTED.
    x.save();
    const anyPane = this.clip(x, '');
    let boxes = 0, spotted = 0, threatSide = 0;
    const air = kind === 'jet' || kind === 'aa' || kind === 'heli';
    if (anyPane) {
      for (const t of g.vehicles.list) {
        if (!t.alive || t === v || t.team === me || t.team < 0) continue;
        const dx = t.pos.x - C.x, dy = t.pos.y - C.y, dz = t.pos.z - C.z, d = Math.hypot(dx, dy, dz);
        if (d > (t.isAircraft ? 6000 : 2500)) continue;
        const threat = t.isAircraft && kind === 'jet' && this.rwr(t, v);
        if (threat) threatSide = Math.sign(this.sideOf(v, t.pos)) || 1;
        if (!this.screen(t.pos.x, t.pos.y, t.pos.z, W, H)) continue;
        const tx = _w.x, ty = _w.y, k = this.paneAtScreen(tx, ty);
        if (k < 0) continue;
        if (t.isAircraft && this.kinds[k] === 'BOMB') continue;
        const s = Math.max(9, Math.min(46, 700 / d * (t.def.half ? t.def.half[2] : 3)));
        const isLock = t === lock;
        this.box(x, tx, ty, s, (isLock && lk >= 1) || threat ? RED : AR);
        boxes++;
        if (t.seats) for (const o of t.seats) if (o && o.spotted !== undefined) { o.spotted = Math.max(o.spotted, 1.5); spotted++; }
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
      // Soldiers in the open, in any pane but the HUD.
      const R2 = air ? 900 * 900 : 700 * 700;
      for (const s of g.soldiers) {
        if (!s.alive || s.team === me || s.vehicle || boxes > 48) continue;
        const dx = s.pos.x - C.x, dz = s.pos.z - C.z;
        if (dx * dx + dz * dz > R2) continue;
        if (!this.screen(s.pos.x, s.pos.y + 1, s.pos.z, W, H)) continue;
        const k = this.paneAtScreen(_w.x, _w.y);
        if (k < 0 || this.kinds[k] === 'HUD') continue;
        const sz = Math.max(4, Math.min(14, 260 / Math.sqrt(dx * dx + dz * dz)));
        x.strokeStyle = AR; x.shadowColor = AR; x.strokeRect(_w.x - sz * 0.75, _w.y - sz, sz * 1.5, sz * 2); boxes++;
        s.spotted = Math.max(s.spotted || 0, 1.5); spotted++;
      }
      // Incoming missile: a red MSL box with an arrow along its flight path.
      if (v.isAircraft) {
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
      // BOMB CAM: where a bomb released now would land (fall time from height and sink rate), an ellipse with a cross.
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
    // LOCK ZONE (jets and AA): appears when an enemy aircraft enters the frontal cone, then the ring closes from the
    // whole cone onto the target over LOCK_TIME; closed = LOCKED (missile ready).
    if ((kind === 'jet' || kind === 'aa') && lock && hasSight && this.screen(lock.pos.x, lock.pos.y, lock.pos.z, W, H)) {
      const tx = _w.x, ty = _w.y, d = Math.max(30, lock.pos.distanceTo(C));
      const e = 1 - (1 - lk) * (1 - lk);
      const r0 = Math.min(ppr * Math.tan(LOCK_CONE), H * 0.42), r1 = Math.max(12, Math.min(46, 700 / d * (lock.def.half ? lock.def.half[2] : 3)) + 7);
      const rx = cx + (tx - cx) * e, ry = cy + (ty - cy) * e, rr = r0 + (r1 - r0) * e;
      x.restore(); x.save(); // (the ring is never clipped: it shows the whole cone)
      x.lineWidth = lk >= 1 ? 2.4 : 1.8;
      x.strokeStyle = RED; x.shadowColor = RED;
      if (lk < 1) x.setLineDash([10, 6]);
      x.beginPath(); x.arc(rx, ry, rr, 0, Math.PI * 2); x.stroke();
      x.setLineDash([]);
      if (lk < 1) { x.fillStyle = RED; x.fillText('LOCKING', rx, ry + rr + 13); }
      else { this.box(x, tx, ty, r1 - 7, RED); }
    }
    x.restore();
    this.stats.boxes = boxes; this.stats.spotted = spotted;
    // ---- warning triangle in the top corner of the pane on the threat's side (or the HUD).
    if (threatSide) {
      let best = -1;
      for (let i = 0; i < this.n; i++) if (this.onScreen[i] && this.kinds[i] === 'SIDE' && Math.sign(this.sideOfPane(i, v)) === threatSide) best = i;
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
    return _n.z * (this.px[i] - v.pos.x) - _n.x * (this.pz[i] - v.pos.z);
  }

  /** RWR: an enemy aircraft within 3 km pointing its nose at us (±15°). */
  private rwr(t: any, v: any): boolean {
    const dx = v.pos.x - t.pos.x, dy = v.pos.y - t.pos.y, dz = v.pos.z - t.pos.z, d = Math.hypot(dx, dy, dz);
    if (d > 3000) return false;
    t.forward(_f);
    return (_f.x * dx + _f.y * dy + _f.z * dz) / d > 0.966;
  }
}
