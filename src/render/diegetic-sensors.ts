/**
 * Diegetic sensor veil (local player only, one draw call per occupied vehicle).
 *
 * The vehicle's optics (naming-registry DiegeticSensorRig: opticCapability, veilRadiusScale, opticPanes) are shown as
 * augmented-reality screens around the hull, hard-cornered, each with a crisp frame and a soft glow on its edges.
 * Whatever is seen through a pane is the optic's picture (plain, THERMAL or NIGHT VISION); outside is the normal view.
 *
 * Every pane is fixed to the vehicle and sized from the vehicle alone (never from where the camera is):
 *  - Ground vehicles: the common ring (after the sketch) — up to five tall curved panes on a ring well clear of the
 *    hull, upright from the ground and curving in toward the hull at the top, with a gap behind. The front pane is
 *    the DRIVER's. The GUNNER's big pane sits on the main gun's barrel line and follows the barrel (gunPane).
 *  - Each pane is an optic (vehicle-damage.ts OpticSlot): damaged = cracked glass / stutter / artifacts / dead
 *    columns (pane-damage.js, in the composite and the LOW-tier glass); destroyed = black, white edge glow, NO SIGNAL.
 *  - Aircraft: the HUD ahead of and above the nose (on the chase camera's line to the boresight), SIDE CAMs on a ring
 *    beside the nose, BOTTOM / BOMB CAMs (the recon sensor ball) below the airframe, tilted up. AIM in a jet zooms the
 *    view into the HUD pane (player.js).
 *  - Panes are lifted clear of the ground; an under-pane too low under the airframe folds away.
 *
 * Every pane works: enemies seen through any pane (and not behind a wall: throttled line-of-sight rays) get light
 * corner brackets and are SPOTTED for the team (minimap); the front pane draws the predicted track and carries the gun
 * sight; the HUD the lock zone, ladder and weapons; SIDE cams the RWR warnings and incoming-missile boxes; the BOMB CAM
 * the bomb lead; BOTTOM cams track ground targets.
 *
 * Post path: the panes are drawn with the scene camera into a mask target (MAX blending), tested against the scene
 * depth so the hull in front of a pane stays visible. The pane surfaces are evaluated in the vertex shader from four
 * vec4 uniforms per pane (no geometry upload per frame). LOW tier (no post chain): tinted glass in the scene, and the
 * picture modes are CSS backdrop filters clipped to each pane's outline. No per-frame allocation in the 3D path.
 */
import * as THREE from 'three';
import { elSize } from '../core/el-size.js';
import { sensorRig, type OpticPane } from '../data/naming-registry.ts';
import { OpticSlot } from '../entities/vehicle-damage.ts';
import { PANE_DAMAGE_GLSL, PaneFx } from '../shaders/pane-damage.js';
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

/**
 * Ground ring slots: azimuth from the hull's forward (+ left), the half arc the flat pane spans on the ring (rad), and
 * its height in hull heights. Symmetric; the rear stays open.
 */
interface RingSlot { az: number; half: number; tall: number; kind: string }
const RING: Partial<Record<OpticPane, RingSlot>> = {
  DRIVER: { az: 0, half: 0.45, tall: 1.85, kind: 'DRIVER' },
  OPT1: { az: -0.86, half: 0.32, tall: 1.85, kind: 'OPT' },
  OPT3: { az: 0.86, half: 0.32, tall: 1.85, kind: 'OPT' },
  OPT2: { az: -2.0, half: 0.32, tall: 1.85, kind: 'OPT' },
  OPT4: { az: 2.0, half: 0.32, tall: 1.85, kind: 'OPT' },
};
/** Ring panes lean back toward the hull by this much (rad), top in. */
const RING_TILT = 0.17;
/** Clear air between the hull and its veil panes, metres. */
const RING_GAP = 4.5;
/** The ground ring panes' optic slots (vehicle-damage.ts). */
const RING_OPTIC: Partial<Record<OpticPane, number>> = { DRIVER: OpticSlot.FRONT, OPT1: OpticSlot.OPT1, OPT3: OpticSlot.OPT3, OPT2: OpticSlot.OPT2, OPT4: OpticSlot.OPT4 };
/**
 * The gunner's own pane (GUNNER / TURRET / AA_TURRET): a big sight screen on the main gun's barrel line, square to
 * the barrel, GUN_DIST × the ring radius out along the barrel's line (from abreast of the hull's centre), the barrel crossing it at t = −GUN_T; it follows the barrel in bearing and elevation (lifted
 * clear of the ground when the barrel is low). Half width / half height as shares of the ring radius. An AA gunner's
 * leans a little further back, toward the sky. Where it overlaps a ring pane on screen, it is the one shown.
 */
const GUN_HW = 1.05, GUN_HH = 0.58, GUN_DIST = 1.0, GUN_T = 0.5;
const GUNNER_PANES: Partial<Record<OpticPane, number>> = { GUNNER: 0, TURRET: 0, AA_TURRET: 0.2 };
/** Integrity below which a pane's optic shows its damage (at 0: NO SIGNAL). */
const OPTIC_DAMAGED = 0.75;
/**
 * A pane seen from behind (the camera beyond its outer face) fades out: facing = cos of the angle between the pane's
 * outward normal and the line to the camera; fully shown at ≤ −BACK_FADE, gone at ≥ +BACK_FADE.
 */
const BACK_FADE = 0.08;
/**
 * Aircraft panes. Size: half height as a share of the view height at the pane's distance from the chase camera's
 * resting place (def.camDist, the base FOV) — a constant per vehicle; width / height wf.
 */
interface AirPane { place: number; f: number; wf: number; kind: string; thermal: boolean }
const AirPlace = { HUD: 0, SIDE: 1, UNDER: 2 } as const;
const AIR: Partial<Record<OpticPane, AirPane>> = {
  HUD: { place: AirPlace.HUD, f: 0.2, wf: 1.75, kind: 'HUD', thermal: false },
  SIDE_CAM: { place: AirPlace.SIDE, f: 0.25, wf: 1.4, kind: 'SIDE', thermal: false },
  BOMB_CAM: { place: AirPlace.UNDER, f: 0.15, wf: 1.45, kind: 'BOMB', thermal: true },
  BOTTOM_CAM: { place: AirPlace.UNDER, f: 0.2, wf: 1.55, kind: 'BOTTOM', thermal: true },
  SENSOR_BALL: { place: AirPlace.UNDER, f: 0.22, wf: 1.5, kind: 'BOTTOM', thermal: true },
};
const SIDE_AZ = 1.05;

// Each pane slot is a quad of (s, t) in [-EXT, EXT]² (the part outside ±1 carries the glow); the vertex shader places
// it from the pane's centre, right·hw and up·hh. Flat panes, hard corners.
const GS = 1, GT = 1, EXT = 1.3, OUT = 4;
const VERT = /* glsl */ `
uniform vec4 uA[${MAX_PANES}];
uniform vec4 uB[${MAX_PANES}];
uniform vec4 uQ[${MAX_PANES}];
uniform vec4 uI[${MAX_PANES}];
varying vec2 vS;
varying vec3 vI;
varying float vV;
varying vec3 vW;
varying float vG;
uniform float uGI;
void main() {
  int i = int(position.z + 0.5);
  vec4 I = uI[i];
  vec3 w = uA[i].xyz + uB[i].xyz * position.x + uQ[i].xyz * position.y;
  vS = position.xy; vI = I.xyz; vV = uA[i].w; vW = w; vG = abs(float(i) - uGI) < 0.5 ? 1.0 : 0.0;
  // (uA.w: how much of the pane shows, 0 when it is seen from behind)
  gl_Position = I.w > 0.5 && uA[i].w > 0.01 ? projectionMatrix * viewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
// Hard-cornered distance to the pane's edge in screen pixels (negative inside); whether a ring pane's fragment lies
// behind the gunner's pane on screen (the gunner's pane is the one shown there).
const PX = /* glsl */ `
uniform float uGI;
uniform vec4 uGA;
uniform vec4 uGB;
uniform vec4 uGQ;
varying vec3 vW;
varying float vG;
bool underGun() {
  if (uGA.w < 0.5 || vG > 0.5) return false;
  vec3 d = vW - cameraPosition, n = cross(uGB.xyz, uGQ.xyz);
  float dn = dot(d, n);
  if (abs(dn) < 1e-6) return false;
  float t = dot(uGA.xyz - cameraPosition, n) / dn;
  if (t <= 0.0) return false;
  vec3 h = cameraPosition + d * t - uGA.xyz;
  return abs(dot(h, uGB.xyz) / dot(uGB.xyz, uGB.xyz)) <= 1.0 && abs(dot(h, uGQ.xyz) / dot(uGQ.xyz, uGQ.xyz)) <= 1.0;
}
// Whether a gunner's-pane fragment lies over a ring pane on screen: there the two merge (no frame, no glow between).
uniform vec4 uA[${MAX_PANES}];
uniform vec4 uB[${MAX_PANES}];
uniform vec4 uQ[${MAX_PANES}];
uniform vec4 uI[${MAX_PANES}];
bool overRing() {
  if (vG < 0.5) return false;
  vec3 d = vW - cameraPosition;
  for (int i = 0; i < ${MAX_PANES}; i++) {
    if (abs(float(i) - uGI) < 0.5 || uI[i].w < 0.5 || uA[i].w < 0.5) continue;
    vec3 r = uB[i].xyz, u = uQ[i].xyz, n = cross(r, u);
    float dn = dot(d, n);
    if (abs(dn) < 1e-6) continue;
    float t = dot(uA[i].xyz - cameraPosition, n) / dn;
    if (t <= 0.0) continue;
    vec3 h = cameraPosition + d * t - uA[i].xyz;
    if (abs(dot(h, r) / dot(r, r)) <= 1.0 && abs(dot(h, u) / dot(u, u)) <= 1.0) return true;
  }
  return false;
}
float panePx() {
  vec2 d = (abs(vS) - 1.0) / max(fwidth(vS), vec2(1e-6));
  return max(d.x, d.y);
}`;
/** Mask: r mode + 4·fx + 24·pane (/255), g pixels inside the edge / 10 (0 outside), inside b / a the pane (s, t), outside a the outer glow. MAX-blended. */
const MASK_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDepth;
uniform vec2 uInvRes;
uniform float uGlowPx;
varying vec2 vS;
varying vec3 vI;
varying float vV;
${PX}
void main() {
  // The hull (or anything else) in front of the pane stays the normal view.
  if (texture2D(tDepth, gl_FragCoord.xy * uInvRes).x < gl_FragCoord.z - 2e-6) discard;
  if (underGun()) discard;
  float px = panePx();
  // (the gunner's pane merges with a ring pane it overlaps: no frame or glow inside the union)
  if (overRing()) { if (px >= 0.0) discard; px = -100.0; }
  // r: mode + 4·fx + 24·pane (exact in 8 bits), g: pixels inside the edge, b / a: the pane's own (s, t)
  if (px < 0.0) gl_FragColor = vec4((vI.x + 4.0 * vI.y + 24.0 * vI.z) / 255.0, clamp(-px / 10.0, 0.004, 1.0), vS * 0.5 + 0.5);
  else {
    float gl = exp(-px / uGlowPx) * vV;
    if (gl < 0.02) discard;
    gl_FragColor = vec4(0.0, 0.0, 0.0, gl);
  }
}`;
/** LOW tier: tinted glass, the frame and the glow, drawn in the scene. */
const GLASS_FRAG = /* glsl */ `
precision highp float;
uniform float uGlowPx;
uniform float uTime;
uniform vec4 uPane[${MAX_PANES}];
varying vec2 vS;
varying vec3 vI;
varying float vV;
${PX}
${PANE_DAMAGE_GLSL}
void main() {
  if (underGun()) discard;
  float px = panePx();
  if (overRing()) { if (px >= 0.0) discard; px = -100.0; }
  vec3 ar = vec3(0.42, 1.0, 0.62);
  if (px < 0.0) {
    vec4 P = vec4(0.0);
    for (int i = 0; i < ${MAX_PANES}; i++) if (abs(float(i) - vI.z) < 0.5) P = uPane[i];
    vec3 fr = vI.y > 0.5 && vI.y < 1.5 ? vec3(1.0) : ar;
    float edge = 1.0 - smoothstep(1.2, 2.2, -px);
    vec4 gl = vec4(fr * mix(1.0, 1.1, edge), max(0.05, edge * 0.95) + exp(px / 3.0) * 0.2);
    // the optic's damage over the glass (a destroyed one: black, white edge)
    vec4 ov = paneDamage(vS * 0.5 + 0.5, vI.y, P, uTime);
    gl_FragColor = vec4(mix(gl.rgb, ov.rgb, ov.a), gl.a + ov.a * (1.0 - gl.a));
    if (edge > 0.01) gl_FragColor = mix(gl_FragColor, gl, edge);
    gl_FragColor.a *= vV;
  } else {
    float gl = exp(-px / uGlowPx) * 0.45 * vV;
    if (gl < 0.01) discard;
    gl_FragColor = vec4(ar, gl);
  }
}`;
/** LOW tier picture modes (CSS backdrop filters clipped to the panes). */
const CSS_FILTER = ['', 'contrast(1.08) saturate(0.85)', 'grayscale(1) contrast(1.9) brightness(1.25)', 'grayscale(1) brightness(2.4) contrast(1.2) sepia(1) hue-rotate(60deg) saturate(3.5)'];

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _n = new THREE.Vector3(), _p = new THREE.Vector3(), _cc = new THREE.Color();
const AR = '#62ff9a', RED = '#ff3b30', WHITE = '#eafff0', WHITE_TXT = '#f4f4f4';
const MAWS = { skill: 1.25 };
/** Line-of-sight rays for the brackets: at most this many per frame, each target re-checked this often (s). */
const LOS_RAYS = 10, LOS_EVERY = 0.35;

export class DiegeticSensors {
  /** Picture mode (0 off); the last chosen one is kept for the next vehicle. */
  mode = 0;
  pref: number = SensorMode.ON;
  /** Turned off by a long press (kept for the next vehicle too). */
  off = false;
  active = false;
  /** Pane i: centre (world), flat basis r / u / outward n, half width / height (m), mode, damage, kind. */
  readonly px = new Float32Array(MAX_PANES); readonly py = new Float32Array(MAX_PANES); readonly pz = new Float32Array(MAX_PANES);
  readonly rx = new Float32Array(MAX_PANES); readonly ry = new Float32Array(MAX_PANES); readonly rz = new Float32Array(MAX_PANES);
  readonly ux = new Float32Array(MAX_PANES); readonly uy = new Float32Array(MAX_PANES); readonly uz = new Float32Array(MAX_PANES);
  readonly nx = new Float32Array(MAX_PANES); readonly ny = new Float32Array(MAX_PANES); readonly nz = new Float32Array(MAX_PANES);
  readonly hw = new Float32Array(MAX_PANES); readonly hh = new Float32Array(MAX_PANES);
  readonly pmode = new Float32Array(MAX_PANES); readonly pdmg = new Float32Array(MAX_PANES);
  /** Pane i's optic: slot (vehicle-damage OpticSlot), integrity, effect (PaneFx) and severity. */
  readonly pslot = new Int8Array(MAX_PANES); readonly pint = new Float32Array(MAX_PANES).fill(1);
  readonly pfx = new Uint8Array(MAX_PANES); readonly psev = new Float32Array(MAX_PANES);
  /** Per pane (severity, seed a, seed b, width / height): the composite's and the LOW glass's uPane. */
  readonly paneFx = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  /** How much of pane i shows (1, fading to 0 as the camera goes round behind it): the composite's uPaneVis. */
  readonly vis = new Float32Array(MAX_PANES);
  readonly shown = new Uint8Array(MAX_PANES);
  readonly kinds: string[] = ['', '', '', '', '', ''];
  /** Sections of the front pane: 'GUNNER' / 'SKY' (or ''). */
  section = '';
  /** Screen outline of each shown pane (pixels, OUT points: bottom, right, top, left edges) and whether it is in front of the camera. */
  private sx = new Float32Array(MAX_PANES * OUT);
  private sy = new Float32Array(MAX_PANES * OUT);
  private onScreen = new Uint8Array(MAX_PANES);
  n = 0;
  radius = 1;
  readonly center = new THREE.Vector3();
  stats = { frames: 0, panes: 0, merged: 0, boxes: 0, spotted: 0, lifted: 0, rays: 0, hidden: 0, warn: -1 };
  private uA = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uB = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  private uQ = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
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
  /** Line of sight per target: +time of the check when clear, −time when blocked. */
  private los = new Map<any, number>();
  /** LOW tier: the hull's outline on screen (a hole in every CSS pane, so the picture never covers the vehicle). */
  private holeX = new Float32Array(8); private holeY = new Float32Array(8); private holeN = 0;
  private cx8 = new Float32Array(8); private cy8 = new Float32Array(8);
  /** The hull outline clipped to one pane (Sutherland–Hodgman scratch, ping-pong). */
  private clipX = [new Float32Array(16), new Float32Array(16)]; private clipY = [new Float32Array(16), new Float32Array(16)];
  private rays = 0;

  private readonly game: any;
  constructor(game: any) {
    this.game = game;
    const post = game.render.post;
    this.direct = !post;
    const uniforms = {
      uA: { value: this.uA }, uB: { value: this.uB }, uQ: { value: this.uQ }, uI: { value: this.uI },
      tDepth: { value: post ? post.sceneRT.depthTexture : null }, uInvRes: { value: new THREE.Vector2(1, 1) }, uGlowPx: { value: 7 },
      uTime: { value: 0 }, uPane: { value: this.paneFx },
      uGA: { value: new THREE.Vector4() }, uGB: { value: new THREE.Vector4() }, uGQ: { value: new THREE.Vector4() }, uGI: { value: -1 },
    };
    const mat = this.direct
      ? new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: GLASS_FRAG, side: THREE.DoubleSide, depthWrite: false, transparent: true, uniforms })
      : new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: MASK_FRAG, side: THREE.DoubleSide, depthTest: false, depthWrite: false, uniforms,
        blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      });
    const per = (GS + 1) * (GT + 1);
    const pos = new Float32Array(MAX_PANES * per * 3), idx: number[] = [];
    for (let i = 0; i < MAX_PANES; i++) {
      for (let b = 0; b <= GT; b++) for (let a = 0; a <= GS; a++) {
        const k = (i * per + b * (GS + 1) + a) * 3;
        pos[k] = -EXT + 2 * EXT * a / GS; pos[k + 1] = -EXT + 2 * EXT * b / GT; pos[k + 2] = i;
      }
      for (let b = 0; b < GT; b++) for (let a = 0; a < GS; a++) {
        const o = i * per + b * (GS + 1) + a;
        idx.push(o, o + 1, o + GS + 2, o, o + GS + 2, o + GS + 1);
      }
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

  reset(): void { this.mode = 0; this.active = false; this.n = 0; this.los.clear(); this.clearOverlay(); }

  /** Per frame (presentation, after the camera has moved): builds the panes of the player's vehicle. */
  update(dt: number): void {
    const g = this.game, p = g.player, v = p && p.alive ? p.vehicle : null;
    if (v !== this.vehicle) { this.vehicle = v; this.mode = v ? this.entryMode(sensorRig(v.def).opticCapability) : 0; this.los.clear(); }
    let on = false;
    this.n = 0;
    if (v && this.mode > 0) {
      const rig = sensorRig(v.def);
      if (rig.opticCapability !== 'NONE' && rig.opticPanes.length) on = this.build(v, rig);
    }
    this.active = on;
    this.mesh.visible = on && this.direct;
    if (on) { this.stats.frames++; this.stats.panes = this.n; this.uploadAndProject(this.n); this.symbology(v); } else this.clearOverlay();
    this.cssUpdate(on);
  }

  /** tan(half the base vertical FOV): pane sizes use the base view, never the live camera. */
  private tanBase(): number {
    const r = this.game.render;
    return Math.tan(((r && r.baseFov) || 72) * Math.PI / 360);
  }

  /** Builds the panes of v into the arrays and uniforms; true when any is up. */
  build(v: any, rig: any): boolean {
    const def = v.def;
    this.center.copy(v.pos);
    this.kind = def.kind === 'jet' ? 'jet' : def.kind === 'heli' ? 'heli' : def.role === 'aa' ? 'aa' : 'ground';
    const air = this.kind === 'jet' || this.kind === 'heli';
    // Damage: each pane shows its own optic's state (opticFx); no power (ENGINE dead) makes every picture stutter.
    const shrink = 1, dmg = 0;
    const thermalCap = rig.opticCapability === 'NVG_THERMAL';
    const panes = rig.opticPanes;
    this.stats.lifted = 0;
    let n = 0;
    this.section = '';
    if (!air) {
      let gunner = -1;
      for (let k = 0; k < panes.length && n < MAX_PANES; k++) {
        const name = panes[k] as OpticPane, slot = RING[name];
        if (GUNNER_PANES[name] !== undefined) { gunner = GUNNER_PANES[name] as number; continue; }
        if (!slot) continue;
        n = this.ringPane(n, slot, v, rig, shrink, dmg, thermalCap, slot.az, 0, 0);
        this.opticFx(n - 1, v, RING_OPTIC[name] as number);
      }
      if (gunner >= 0 && n < MAX_PANES) {
        // the gunner's sight: on the barrel's line
        n = this.gunPane(n, v, rig, thermalCap, gunner);
        this.opticFx(n - 1, v, OpticSlot.GUNNER);
      }
    } else {
      for (let k = 0; k < panes.length && n < MAX_PANES; k++) {
        const name = panes[k] as OpticPane, L = AIR[name];
        if (!L) continue;
        n = this.airPane(n, L, v, 1, shrink, dmg, thermalCap);
        this.opticFx(n - 1, v, L.place === AirPlace.HUD ? OpticSlot.FRONT : L.place === AirPlace.UNDER ? OpticSlot.UNDER : OpticSlot.SIDE_L);
        if (name === 'SIDE_CAM' && this.kind === 'jet' && n < MAX_PANES) { n = this.airPane(n, L, v, -1, shrink, dmg, thermalCap); this.opticFx(n - 1, v, OpticSlot.SIDE_R); }
      }
    }
    this.n = n;
    for (let i = n; i < MAX_PANES; i++) this.uI[i].w = 0;
    return n > 0;
  }

  /** Ground ring radius (m) of vehicle v: well clear of the hull. */
  private ringRadius(v: any, rig: any): number {
    const h = v.def.half;
    // the front pane's middle stands RING_GAP clear of the hull's widest half-extent (the sides stand further off)
    return (Math.max(h[0], h[2]) + RING_GAP) / Math.cos(RING.DRIVER.half);
  }

  /**
   * Pane i shows optic `slot` of vehicle v: whole, damaged (one look per optic, fixed for the vehicle: cracked glass,
   * stutter, artifacts or a smashed panel's dead columns; worse with the damage) or destroyed (black, NO SIGNAL).
   */
  private opticFx(i: number, v: any, slot: number): void {
    const S = v.dmgState;
    const integ = S && S.opticInteg ? S.opticInteg(slot) : 1;
    const power = S && S.worst ? S.worst(0) > 0 : true; // (Mod.ENGINE)
    const hsh = Math.imul(((v.id | 0) + 1) * 73856093 ^ (slot + 1) * 19349663, 0x9e3779b1) >>> 0;
    let fx: number = PaneFx.NONE, sev = 0;
    if (integ <= 0) { fx = PaneFx.DEAD; sev = 1; }
    else if (integ < OPTIC_DAMAGED) { fx = PaneFx.GLASS + (hsh % 4); sev = 0.2 + 0.8 * (OPTIC_DAMAGED - integ) / OPTIC_DAMAGED; }
    else if (!power) { fx = PaneFx.STUTTER; sev = 0.55; }
    this.pslot[i] = slot; this.pint[i] = integ; this.pfx[i] = fx; this.psev[i] = sev; this.pdmg[i] = integ < 1 ? 1 - integ : 0;
    this.uI[i].y = fx; this.uI[i].z = i;
    this.paneFx[i].set(sev, ((hsh >>> 8) & 1023) / 1024, ((hsh >>> 18) & 1023) / 1024, this.hw[i] / Math.max(0.01, this.hh[i]));
  }

  /**
   * A flat ring pane: its corners on the ring, upright but leaning back a little, its bottom just above the ground
   * (`base` m further up its own lean: the gunner's stands on top of the ring); azimuth `azRel` from the hull's nose.
   */
  private ringPane(n: number, slot: RingSlot, v: any, rig: any, shrink: number, dmg: number, thermalCap: boolean, azRel: number, base: number, lean: number): number {
    const C = this.center, h = v.def.half;
    const R = this.radius = this.ringRadius(v, rig);
    const az = v.yaw + azRel, sa = Math.sin(az), ca = Math.cos(az);
    const Hv = 2 * h[1] + 1;
    const hw = R * Math.sin(slot.half) * shrink;
    const hh = slot.tall * Hv * 0.5 * shrink;
    const Rm = R * Math.cos(slot.half);
    // basis: right along the ring, up leaning in by RING_TILT, normal outward
    const st = Math.sin(RING_TILT + lean), ct = Math.cos(RING_TILT + lean);
    this.rx[n] = -ca; this.ry[n] = 0; this.rz[n] = sa;
    this.ux[n] = -sa * st; this.uy[n] = ct; this.uz[n] = -ca * st;
    this.nx[n] = sa * ct; this.ny[n] = st; this.nz[n] = ca * ct;
    // Bottom at the hull's floor, lifted so the whole bottom edge stands 0.3 m above the ground (or the water).
    const bx = C.x + sa * Rm, bz = C.z + ca * Rm;
    let y0 = C.y - h[1] - 0.2;
    const T = this.game.map && this.game.map.terrain;
    if (T) {
      let top = -1e9;
      for (let k = -2; k <= 2; k++) { const f = k / 2; top = Math.max(top, Math.max(T.height(bx - ca * hw * f, bz + sa * hw * f), 0) + 0.3); }
      if (top > y0) { y0 = top; this.stats.lifted++; }
    }
    const cx = bx + this.ux[n] * (base + hh), cy = y0 + this.uy[n] * (base + hh), cz = bz + this.uz[n] * (base + hh);
    this.px[n] = cx; this.py[n] = cy; this.pz[n] = cz; this.hw[n] = hw; this.hh[n] = hh;
    this.uA[n].set(cx, cy, cz, 0);
    this.uB[n].set(this.rx[n] * hw, 0, this.rz[n] * hw, 0);
    this.uQ[n].set(this.ux[n] * hh, this.uy[n] * hh, this.uz[n] * hh, 0);
    let mode = this.mode;
    if (!thermalCap && mode === SensorMode.THERMAL) mode = SensorMode.ON;
    this.pmode[n] = mode; this.pdmg[n] = dmg;
    this.kinds[n] = slot.kind;
    this.shown[n] = 1;
    this.uI[n].set(mode, dmg, 0, 1);
    return n + 1;
  }

  /**
   * The gunner's pane: square to the main gun's barrel, its centre on the barrel's line out past the ring, so it
   * follows the barrel in bearing and elevation; lifted straight up when its bottom edge would dip into the ground.
   */
  private gunPane(n: number, v: any, rig: any, thermalCap: boolean, lean: number): number {
    const C = this.center, R = this.radius = this.ringRadius(v, rig);
    // the barrel: muzzle and direction (world), else the mount's bearing and elevation from the hull
    let ox = C.x, oy = C.y + v.def.half[1], oz = C.z, dx: number, dy: number, dz: number;
    if (typeof v.getMuzzle === 'function' && v.def.mounts && v.def.mounts.length) {
      v.getMuzzle(0, _p, _f); dx = _f.x; dy = _f.y; dz = _f.z;
      // (the barrel line's point abreast of the hull's centre)
      const back = (_p.x - C.x) * dx + (_p.y - C.y) * dy + (_p.z - C.z) * dz;
      ox = _p.x - dx * back; oy = _p.y - dy * back; oz = _p.z - dz * back;
    } else {
      const a = v.yaw + (v.mountYaw && v.mountYaw.length ? v.mountYaw[0] : 0), e = v.mountPitch && v.mountPitch.length ? v.mountPitch[0] : 0;
      dx = Math.sin(a) * Math.cos(e); dy = Math.sin(e); dz = Math.cos(a) * Math.cos(e);
    }
    const az = Math.atan2(dx, dz), el = Math.asin(Math.max(-1, Math.min(1, dy)));
    const sa = Math.sin(az), ca = Math.cos(az), tilt = el + lean, st = Math.sin(tilt), ct = Math.cos(tilt);
    const hw = GUN_HW * R, hh = GUN_HH * R, D = GUN_DIST * R;
    this.rx[n] = -ca; this.ry[n] = 0; this.rz[n] = sa;
    this.ux[n] = -sa * st; this.uy[n] = ct; this.uz[n] = -ca * st;
    this.nx[n] = sa * ct; this.ny[n] = st; this.nz[n] = ca * ct;
    // the barrel crosses the pane halfway down its lower half (t = −GUN_T), so the pane clears the ground at rest
    const cx = ox + dx * D + this.ux[n] * hh * GUN_T, cz = oz + dz * D + this.uz[n] * hh * GUN_T;
    let cy = oy + dy * D + this.uy[n] * hh * GUN_T;
    // Bottom edge 0.3 m above the ground (or the water) at least.
    const T = this.game.map && this.game.map.terrain;
    const bx = cx - this.ux[n] * hh, bz = cz - this.uz[n] * hh, drop = this.uy[n] * hh;
    let need = C.y - v.def.half[1] - 0.2;
    if (T) for (let k = -2; k <= 2; k++) { const f = k / 2; need = Math.max(need, Math.max(T.height(bx - ca * hw * f, bz + sa * hw * f), 0) + 0.3); }
    if (cy - drop < need) { cy = need + drop; this.stats.lifted++; }
    this.px[n] = cx; this.py[n] = cy; this.pz[n] = cz; this.hw[n] = hw; this.hh[n] = hh;
    this.uA[n].set(cx, cy, cz, 0);
    this.uB[n].set(this.rx[n] * hw, 0, this.rz[n] * hw, 0);
    this.uQ[n].set(this.ux[n] * hh, this.uy[n] * hh, this.uz[n] * hh, 0);
    let mode = this.mode;
    if (!thermalCap && mode === SensorMode.THERMAL) mode = SensorMode.ON;
    this.pmode[n] = mode; this.pdmg[n] = 0;
    this.kinds[n] = 'GUNNER';
    this.shown[n] = 1;
    this.uI[n].set(mode, 0, 0, 1);
    return n + 1;
  }

  /** The HUD of aircraft v: centre into out; returns its half height (m). Fixed to the airframe (yaw and pitch). */
  hudCenter(v: any, out: THREE.Vector3): number {
    const def = v.def, h = def.half, cd = def.camDist || 15, ch = def.camHeight || 4;
    v.forward(_f);
    const Dh = h[2] + Math.max(8, h[2] * 1.2);
    // (raised onto the chase camera's resting line to the boresight, so the boresight sits in the HUD)
    const rise = ch * (1 - (Dh + cd) / (600 + cd));
    out.set(v.pos.x + _f.x * Dh, v.pos.y + _f.y * Dh + rise, v.pos.z + _f.z * Dh);
    return (AIR.HUD as AirPane).f * (cd + Dh) * this.tanBase();
  }

  /**
   * AIM in a jet: a gentle zoom onto the HUD from the chase camera at camPos (not a cockpit view). Writes the HUD's
   * centre (the new look point) into look; returns the vertical FOV (degrees) at which the HUD fills ~40 % of the view
   * height, or 0 without a HUD.
   */
  hudZoom(v: any, camPos: THREE.Vector3, look: THREE.Vector3): number {
    if (!v || v.def.kind !== 'jet') return 0;
    const hh = this.hudCenter(v, look);
    const d = Math.max(1, camPos.distanceTo(look));
    return Math.max(30, 2 * Math.atan(hh / (0.4 * d)) * 180 / Math.PI);
  }

  private airPane(n: number, L: AirPane, v: any, side: number, shrink: number, dmg: number, thermalCap: boolean): number {
    const C = this.center, def = v.def, h = def.half, cd = def.camDist || 15, tan = this.tanBase();
    v.forward(_f);
    const noseAz = Math.atan2(_f.x, _f.z);
    let hh: number, cx: number, cy: number, cz: number;
    if (L.place === AirPlace.HUD) {
      hh = this.hudCenter(v, _p) * shrink;
      cx = _p.x; cy = _p.y; cz = _p.z;
      v.forward(_f);
      this.setBasis(n, -Math.cos(noseAz), 0, Math.sin(noseAz), _f.x, _f.y, _f.z);
    } else if (L.place === AirPlace.SIDE) {
      // On a ring beside the nose, upright, facing the airframe.
      const Rs = Math.max(h[0], h[2]) + RING_GAP, az = noseAz + SIDE_AZ * side;
      hh = L.f * Math.hypot(cd + Rs * 0.5, Rs * 0.87) * tan * shrink;
      const sa = Math.sin(az), ca = Math.cos(az);
      cx = C.x + sa * Rs; cy = C.y + hh * 0.1; cz = C.z + ca * Rs;
      this.setBasis(n, -ca, 0, sa, sa, 0, ca);
    } else {
      // Below the airframe, a little forward, tilted up toward the chase camera.
      hh = L.f * (cd + h[2] * 0.3) * tan * shrink;
      const fx = Math.sin(noseAz), fz = Math.cos(noseAz);
      const drop = h[1] + hh * 0.85 + 4;
      cx = C.x + fx * h[2] * 0.3; cy = C.y - drop; cz = C.z + fz * h[2] * 0.3;
      const t = 0.75; // tilt (rad) from horizontal
      const ux = fx * Math.cos(t), uy = Math.sin(t), uz = fz * Math.cos(t);
      const rx = -fz, rz = fx;
      let nx = -rz * uy, ny = rz * ux - rx * uz, nz = rx * uy;
      if (nx * (cx - C.x) + ny * (cy - C.y) + nz * (cz - C.z) < 0) { nx = -nx; ny = -ny; nz = -nz; }
      this.rx[n] = rx; this.ry[n] = 0; this.rz[n] = rz; this.ux[n] = ux; this.uy[n] = uy; this.uz[n] = uz; this.nx[n] = nx; this.ny[n] = ny; this.nz[n] = nz;
    }
    const hw = hh * L.wf;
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
        if (L.place === AirPlace.UNDER && need > hh * 0.6) show = 0;
        else { cy += need; this.stats.lifted++; }
      }
    }
    this.px[n] = cx; this.py[n] = cy; this.pz[n] = cz; this.hw[n] = hw; this.hh[n] = hh;
    this.uA[n].set(cx, cy, cz, 0);
    this.uB[n].set(this.rx[n] * hw, this.ry[n] * hw, this.rz[n] * hw, 0);
    this.uQ[n].set(this.ux[n] * hh, this.uy[n] * hh, this.uz[n] * hh, 0);
    let mode = this.mode;
    if (L.thermal && thermalCap && mode !== SensorMode.NVG) mode = SensorMode.THERMAL;
    if (!thermalCap && mode === SensorMode.THERMAL) mode = SensorMode.ON;
    this.pmode[n] = mode; this.pdmg[n] = dmg;
    this.kinds[n] = L.kind;
    this.shown[n] = show;
    this.uI[n].set(mode, dmg, 0, show);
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

  /** World point at (s, t) on pane i (corners at ±1) into out. */
  surf(i: number, s: number, t: number, out: THREE.Vector3): THREE.Vector3 {
    const A = this.uA[i], B = this.uB[i], Q = this.uQ[i];
    return out.set(A.x + B.x * s + Q.x * t, A.y + B.y * s + Q.y * t, A.z + B.z * s + Q.z * t);
  }

  /** (s, t) of outline corner k: bottom-left, bottom-right, top-right, top-left. */
  private static outlineST(k: number): [number, number] {
    return k === 0 ? [-1, -1] : k === 1 ? [1, -1] : k === 2 ? [1, 1] : [-1, 1];
  }

  private uploadAndProject(n: number): void {
    const g = this.game, cam = g.render && g.render.camera;
    const H = this.canvas ? elSize(this.canvas).h || 720 : 720, W = this.canvas ? elSize(this.canvas).w || 1280 : 1280;
    const post = g.render && g.render.post;
    const ph = post && post.maskRT ? post.maskRT.height : H;
    this.glowPx = Math.max(4, ph / 110);
    if (cam && cam.updateMatrixWorld) { cam.updateMatrixWorld(); if (cam.matrixWorldInverse) cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); }
    for (let i = 0; i < MAX_PANES; i++) {
      this.onScreen[i] = 0; this.vis[i] = 0;
      if (i >= n || !this.shown[i] || !cam || !cam.projectionMatrix) continue;
      // The back of a pane is invisible: fade it as the camera goes round beyond its outer face.
      let nx = this.ry[i] * this.uz[i] - this.rz[i] * this.uy[i], ny = this.rz[i] * this.ux[i] - this.rx[i] * this.uz[i], nz = this.rx[i] * this.uy[i] - this.ry[i] * this.ux[i];
      if (nx * (this.px[i] - this.center.x) + ny * (this.py[i] - this.center.y) + nz * (this.pz[i] - this.center.z) < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const cx = cam.position.x - this.px[i], cy = cam.position.y - this.py[i], cz = cam.position.z - this.pz[i];
      const facing = (cx * nx + cy * ny + cz * nz) / (Math.hypot(cx, cy, cz) * Math.hypot(nx, ny, nz) || 1);
      const vis = this.vis[i] = Math.min(1, Math.max(0, (BACK_FADE - facing) / (2 * BACK_FADE)));
      this.uA[i].w = vis;
      if (vis < 0.5) continue;
      // Screen outline (symbology clip, hit tests, the LOW tier's CSS panes).
      let ok = 1;
      for (let k = 0; k < OUT; k++) {
        const st = DiegeticSensors.outlineST(k);
        this.surf(i, st[0], st[1], _w).project(cam);
        if (_w.z > 1 || _w.z < -1) { ok = 0; break; }
        this.sx[i * OUT + k] = (_w.x * 0.5 + 0.5) * W; this.sy[i * OUT + k] = (0.5 - _w.y * 0.5) * H;
      }
      this.onScreen[i] = ok;
    }
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    // The gunner's pane (where it overlaps a ring pane on screen, it is the one shown).
    let gi = -1;
    for (let i = 0; i < n; i++) if (this.kinds[i] === 'GUNNER' && this.vis[i] > 0.5) gi = i;
    u.uGI.value = gi;
    if (gi >= 0) { u.uGA.value.copy(this.uA[gi]).setW(1); u.uGB.value.copy(this.uB[gi]); u.uGQ.value.copy(this.uQ[gi]); } else u.uGA.value.w = 0;
    u.uGlowPx.value = this.glowPx;
    u.uTime.value = (g.time || 0) % 1000;
  }

  /** The hull box (turret included) projected, its convex outline into holeX / holeY (gift wrapping, no allocation). */
  private hullOutline(v: any): void {
    this.holeN = 0;
    const g = this.game, cam = g.render && g.render.camera, c = this.canvas;
    if (!v || !v.quat || !cam || !c) return;
    const W = elSize(c).w || 1, H = elSize(c).h || 1, h = v.def.half;
    let m = 0;
    for (let k = 0; k < 8; k++) {
      _p.set(k & 1 ? h[0] : -h[0], k & 2 ? h[1] + 1.0 : -h[1], k & 4 ? h[2] : -h[2]).applyQuaternion(v.quat).add(v.pos).project(cam);
      if (_p.z > 1 || _p.z < -1) return;
      this.cx8[m] = (_p.x * 0.5 + 0.5) * W; this.cy8[m] = (0.5 - _p.y * 0.5) * H; m++;
    }
    let start = 0;
    for (let k = 1; k < m; k++) if (this.cx8[k] < this.cx8[start]) start = k;
    let p = start;
    do {
      this.holeX[this.holeN] = this.cx8[p]; this.holeY[this.holeN] = this.cy8[p]; this.holeN++;
      let q = (p + 1) % m;
      for (let r = 0; r < m; r++) {
        const cr = (this.cx8[q] - this.cx8[p]) * (this.cy8[r] - this.cy8[p]) - (this.cy8[q] - this.cy8[p]) * (this.cx8[r] - this.cx8[p]);
        if (cr < 0) q = r;
      }
      p = q;
    } while (p !== start && this.holeN < 8);
  }

  /**
   * The hull outline clipped to pane i's screen quad (both convex) into clipX[r] / clipY[r]; returns [r, count].
   * Even-odd with the pane then cuts exactly pane − hull.
   */
  private holeIn(i: number): number {
    let src = 0, n = this.holeN;
    for (let k = 0; k < n; k++) { this.clipX[0][k] = this.holeX[k]; this.clipY[0][k] = this.holeY[k]; }
    const b = i * OUT;
    // (quad winding: the sign of its area decides which side of each edge is inside)
    let area = 0;
    for (let k = 0; k < OUT; k++) { const j = (k + 1) % OUT; area += this.sx[b + k] * this.sy[b + j] - this.sx[b + j] * this.sy[b + k]; }
    const sg = area > 0 ? 1 : -1;
    for (let e = 0; e < OUT && n > 0; e++) {
      const ax = this.sx[b + e], ay = this.sy[b + e], bx = this.sx[b + (e + 1) % OUT], by = this.sy[b + (e + 1) % OUT];
      const X = this.clipX[src], Y = this.clipY[src], dX = this.clipX[1 - src], dY = this.clipY[1 - src];
      let m = 0;
      for (let k = 0; k < n; k++) {
        const px = X[k], py = Y[k], qx = X[(k + 1) % n], qy = Y[(k + 1) % n];
        const sp = sg * ((bx - ax) * (py - ay) - (by - ay) * (px - ax)), sq = sg * ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax));
        if (sp >= 0 && m < 16) { dX[m] = px; dY[m] = py; m++; }
        if ((sp >= 0) !== (sq >= 0) && m < 16) { const t = sp / (sp - sq); dX[m] = px + (qx - px) * t; dY[m] = py + (qy - py) * t; m++; }
      }
      src = 1 - src; n = m;
    }
    this.holeSrc = src;
    return n;
  }

  private holeSrc = 0;

  /** LOW tier: each pane's picture mode as a CSS backdrop filter clipped to its screen outline, minus the hull. */
  private cssUpdate(on: boolean): void {
    if (on && this.cssPanes.length) this.hullOutline(this.vehicle);
    for (let i = 0; i < this.cssPanes.length; i++) {
      const d = this.cssPanes[i];
      const use = on && i < this.n && this.onScreen[i] && this.pmode[i] > 1 && this.pfx[i] !== PaneFx.DEAD;
      if (!use) { if (this.cssKey[i] !== '') { d.style.display = 'none'; this.cssKey[i] = ''; } continue; }
      // (whole pixels; rewritten only when it moved)
      const hn = this.holeN > 2 ? this.holeIn(i) : 0, HX = this.clipX[this.holeSrc], HY = this.clipY[this.holeSrc];
      let key = `${this.pmode[i]}|`;
      for (let k = 0; k < OUT; k++) key += `${this.sx[i * OUT + k] | 0},${this.sy[i * OUT + k] | 0} `;
      for (let k = 0; k < hn; k++) key += `${HX[k] | 0},${HY[k] | 0} `;
      if (key === this.cssKey[i]) continue;
      this.cssKey[i] = key;
      const f = CSS_FILTER[this.pmode[i]];
      d.style.display = 'block';
      (d.style as any).backdropFilter = f; (d.style as any).webkitBackdropFilter = f;
      // (even-odd: the pane, back to its first corner, then the hull outline as a hole)
      let poly = 'polygon(evenodd';
      for (let k = 0; k <= OUT; k++) poly += `,${this.sx[i * OUT + (k % OUT)] | 0}px ${this.sy[i * OUT + (k % OUT)] | 0}px`;
      for (let k = 0; k <= hn && hn > 2; k++) poly += `,${HX[k % hn] | 0}px ${HY[k % hn] | 0}px`;
      d.style.clipPath = poly + ')';
    }
  }

  /** Which pane a ray from the vehicle centre along (dx, dy, dz) passes through, or -1. */
  paneAt(dx: number, dy: number, dz: number): number {
    let best = -1, bd = 1e9;
    for (let i = 0; i < this.n; i++) { if (this.pfx[i] === PaneFx.DEAD) continue; const t = this.rayT(i, dx, dy, dz); if (t > 0 && t < bd) { bd = t; best = i; } }
    return best;
  }

  /** Whether a ray from the centre along (dx, dy, dz) passes through pane i. */
  paneAtOnly(i: number, dx: number, dy: number, dz: number): boolean { return this.pfx[i] !== PaneFx.DEAD && this.rayT(i, dx, dy, dz) > 0; }

  private rayT(i: number, dx: number, dy: number, dz: number): number {
    const C = this.center, l = Math.hypot(dx, dy, dz) || 1, x = dx / l, y = dy / l, z = dz / l;
    // Flat: plane normal (r × u), oriented away from the centre.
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

  /** Point (s, t) of pane a relative to the vehicle centre, into _n (a corner at ±1). */
  corner(a: number, sxk: number, syk: number): THREE.Vector3 {
    this.surf(a, sxk, syk, _n);
    return _n.sub(this.center);
  }

  /** Which shown pane screen point (x, y) (pixels) falls in, or -1. */
  paneAtScreen(x: number, y: number): number {
    // (the gunner's pane is the last one and covers the ring where they overlap)
    for (let i = this.n - 1; i >= 0; i--) {
      if (!this.onScreen[i] || this.pfx[i] === PaneFx.DEAD) continue;
      // even-odd crossings of the outline polygon
      let inside = false;
      for (let k = 0, j = OUT - 1; k < OUT; j = k++) {
        const ax = this.sx[i * OUT + k], ay = this.sy[i * OUT + k], bx = this.sx[i * OUT + j], by = this.sy[i * OUT + j];
        if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      }
      if (inside) return i;
    }
    return -1;
  }

  /** Renderer hook (post chain): the pane mask, one draw call. Returns whether the veil is on this frame. */
  renderMask(r: THREE.WebGLRenderer, post: any, cam: THREE.Camera): boolean {
    if (!this.active || this.direct) return false;
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    const cu = post.compositeMat && post.compositeMat.uniforms;
    if (cu && cu.uPane) cu.uPane.value = this.paneFx;
    if (cu && cu.uPaneVis) cu.uPaneVis.value = this.vis;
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
      if (!this.onScreen[i] || this.pfx[i] === PaneFx.DEAD || (kind && this.kinds[i] !== kind)) continue;
      x.moveTo(this.sx[i * OUT], this.sy[i * OUT]);
      for (let k = 1; k < OUT; k++) x.lineTo(this.sx[i * OUT + k], this.sy[i * OUT + k]);
      x.closePath(); any = true;
    }
    if (any) x.clip();
    return any;
  }

  /** Light corner brackets around (cx, cy), half size s. */
  private bracket(x: CanvasRenderingContext2D, cx: number, cy: number, s: number, col: string): void {
    const w = s, h = s * 0.75, c = Math.max(2.5, s * 0.4);
    x.strokeStyle = col; x.shadowColor = col;
    x.beginPath();
    x.moveTo(cx - w, cy - h + c); x.lineTo(cx - w, cy - h); x.lineTo(cx - w + c, cy - h);
    x.moveTo(cx + w - c, cy - h); x.lineTo(cx + w, cy - h); x.lineTo(cx + w, cy - h + c);
    x.moveTo(cx + w, cy + h - c); x.lineTo(cx + w, cy + h); x.lineTo(cx + w - c, cy + h);
    x.moveTo(cx - w + c, cy + h); x.lineTo(cx - w, cy + h); x.lineTo(cx - w, cy + h - c);
    x.stroke();
  }

  /**
   * Whether target t (at world point tx, ty, tz) is in the optics' line of sight: nothing static (walls, buildings,
   * terrain) in between. Cached per target; at most LOS_RAYS new rays a frame, unchecked targets count as hidden.
   */
  private visible(t: any, tx: number, ty: number, tz: number, ox: number, oy: number, oz: number): boolean {
    const g = this.game, ph = g.physics;
    if (!ph || !ph.obstacleAlong) return true;
    const now = (g.time || 0) + 1, e = this.los.get(t);
    if (e !== undefined && now - Math.abs(e) < LOS_EVERY) return e > 0;
    if (this.rays >= LOS_RAYS) return e !== undefined && e > 0;
    this.rays++; this.stats.rays++;
    // (static world and terrain only: other vehicles and soldiers never hide a target)
    const dx = tx - ox, dy = ty - oy, dz = tz - oz, len = Math.hypot(dx, dy, dz) || 1;
    const clear = ph.obstacleAlong(ox, oy, oz, dx / len, dy / len, dz / len, len, this.vehicle && this.vehicle.body) >= len - 0.6;
    if (this.los.size > 600) this.los.clear();
    this.los.set(t, clear ? now : -now);
    return clear;
  }

  private symbology(v: any): void {
    const c = this.canvas, x = this.ctx;
    if (!c || !x) return;
    const W = elSize(c).w || 1, H = elSize(c).h || 1;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    x.clearRect(0, 0, W, H);
    this.drawn = true;
    this.rays = 0;
    const g = this.game, cam = g.render.camera, me = v.team, C = this.center, kind = this.kind;
    const ctl = g.playerCtl, lock = ctl && ctl.lock && ctl.lock.alive ? ctl.lock : null;
    const lk = lock ? lockProgress(ctl.lockTime) : 0;
    const aircraft = kind === 'jet' || kind === 'heli';
    x.save();
    x.lineWidth = 1.3; x.font = '700 10px monospace'; x.textAlign = 'center'; x.shadowBlur = 4;
    // Boresight: the gun (ground) or the nose (aircraft), on screen.
    this.sightPoint(v);
    const hasSight = this.screen(_v.x, _v.y, _v.z, W, H), cx = _w.x, cy = _w.y;
    // HUD size on screen (aircraft symbology scales with it: small in the chase view, large when zoomed in).
    let hp = 160, wp = 280;
    for (let i = 0; i < this.n; i++) if (this.onScreen[i] && this.kinds[i] === 'HUD') {
      const b = i * OUT; // corners BL, BR, TR, TL: bottom-middle to top-middle, left-middle to right-middle
      hp = Math.hypot((this.sx[b + 2] + this.sx[b + 3] - this.sx[b] - this.sx[b + 1]) / 2, (this.sy[b + 2] + this.sy[b + 3] - this.sy[b] - this.sy[b + 1]) / 2);
      wp = Math.hypot((this.sx[b + 1] + this.sx[b + 2] - this.sx[b] - this.sx[b + 3]) / 2, (this.sy[b + 1] + this.sy[b + 2] - this.sy[b] - this.sy[b + 3]) / 2);
      break;
    }
    const sc = Math.max(0.45, Math.min(1.8, hp / 320));
    const ppr = H / (2 * Math.tan(((cam as any).fov || 60) * Math.PI / 360));
    // ---- the sight (inside a pane only)
    if (hasSight) {
      x.save();
      if (this.clip(x, aircraft ? 'HUD' : '')) {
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
          // HUD: a small cross (red on a helicopter), a short pitch ladder, the weapons — sized to the HUD.
          const q = 6 * sc;
          x.strokeStyle = kind === 'heli' ? RED : AR; x.shadowColor = x.strokeStyle;
          x.beginPath(); x.moveTo(cx - q, cy); x.lineTo(cx + q, cy); x.moveTo(cx, cy - q); x.lineTo(cx, cy + q); x.stroke();
          x.strokeStyle = AR; x.shadowColor = AR; x.globalAlpha = 0.8;
          const step = hp * 0.12;
          x.beginPath();
          for (let k = -2; k <= 2; k++) {
            if (!k) { x.moveTo(cx - 24 * sc, cy); x.lineTo(cx - 11 * sc, cy); x.moveTo(cx + 11 * sc, cy); x.lineTo(cx + 24 * sc, cy); continue; }
            const yy = cy - k * step, w = (Math.abs(k) === 1 ? 14 : 9) * sc;
            x.moveTo(cx - w, yy); x.lineTo(cx - w * 0.35, yy); x.moveTo(cx + w * 0.35, yy); x.lineTo(cx + w, yy);
          }
          x.stroke();
          x.globalAlpha = 1;
          const rr = 3.5 * sc;
          if (kind === 'jet') {
            // The air-to-air missiles: two small rings each side, low in the HUD (dim once fired).
            let aam = 0;
            for (const w of v.weapons) if (w.def.homing === 'air') aam += w.ammo;
            for (let k = 0; k < 4; k++) {
              const side = k < 2 ? -1 : 1, px = cx + side * (wp * 0.3 + (k & 1) * rr * 2.8);
              x.globalAlpha = k < Math.min(4, aam) ? 0.9 : 0.25;
              x.beginPath(); x.arc(px, cy + hp * 0.3, rr, 0, Math.PI * 2); x.stroke();
            }
            x.globalAlpha = 1;
          } else {
            // Rocket / missile pods: small rings low in the HUD, red while that pod reloads or is empty.
            let k = 0, np = 0;
            for (const w of v.weapons) if (w.def.type === 'projectile') np++;
            const left = Math.ceil(np / 2);
            for (const w of v.weapons) {
              if (w.def.type !== 'projectile' || k >= 6) continue;
              const side = k < left ? -1 : 1, j = k < left ? left - 1 - k : k - left;
              const col = w.reloading || w.ammo <= 0 ? RED : AR;
              x.strokeStyle = col; x.shadowColor = col;
              x.beginPath(); x.arc(cx + side * (wp * 0.22 + j * rr * 3), cy + hp * 0.3, rr, 0, Math.PI * 2); x.stroke();
              k++;
            }
          }
        }
      }
      x.restore();
    }
    // ---- front pane: section ticks on both edges (DRIVER below, GUNNER / SKY above) and the predicted track.
    if (!aircraft) {
      x.save();
      x.strokeStyle = AR; x.shadowColor = AR;
      for (let i = 0; i < this.n; i++) {
        if (!this.onScreen[i] || this.kinds[i] !== 'DRIVER') continue;
        // (driver: the lower 40 %; gunner / sky above it, its top fifth the commander's sky band)
        const marks = this.section ? 2 : 0;
        x.beginPath();
        for (let m = 0; m < marks; m++) {
          const t = m === 0 ? -0.2 : 0.6;
          for (let s = -1; s <= 1; s += 2) {
            if (!this.screen(this.surf(i, s, t, _p).x, _p.y, _p.z, W, H)) continue;
            const ax = _w.x, ay = _w.y;
            if (!this.screen(this.surf(i, s * 0.9, t, _p).x, _p.y, _p.z, W, H)) continue;
            x.moveTo(ax, ay); x.lineTo(_w.x, _w.y);
          }
        }
        x.stroke();
      }
      if (this.clip(x, 'DRIVER')) {
        // The predicted track: where the hull goes in the next ~30 m at this steering.
        const st = v.controls ? v.controls.steer || 0 : 0, rev = (v.speed || 0) < -0.5 ? -1 : 1, half = v.def.half;
        x.globalAlpha = 0.8;
        for (let side = -1; side <= 1; side += 2) {
          let hx = v.pos.x, hz = v.pos.z, yaw = v.yaw, first = true;
          const off = half[0] * 0.85 * side;
          x.beginPath();
          for (let k = 0; k <= 20; k++) {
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
    // ---- targets (clipped to every pane, in line of sight only): brackets, leads, warnings. Bracketed = SPOTTED.
    x.save();
    const anyPane = this.clip(x, '');
    let boxes = 0, spotted = 0, threatSide = 0, hidden = 0;
    const air = kind === 'jet' || kind === 'aa' || kind === 'heli';
    const ox = C.x, oy = C.y + v.def.half[1] + 0.6, oz = C.z;
    x.globalAlpha = 0.85;
    if (anyPane) {
      let vb = 0;
      for (const t of g.vehicles.list) {
        if (!t.alive || t === v || t.team === me || t.team < 0) continue;
        const dx = t.pos.x - C.x, dy = t.pos.y - C.y, dz = t.pos.z - C.z, d = Math.hypot(dx, dy, dz);
        const threat = t.isAircraft && kind === 'jet' && this.rwr(t, v);
        if (vb >= 12 || d > (t.isAircraft ? 6000 : kind === 'jet' ? 3500 : 1800)) continue;
        // a jet's panes: aircraft in any pane but the BOMB CAM, ground vehicles only in the BOMB CAM
        if (!this.screen(t.pos.x, t.pos.y, t.pos.z, W, H)) continue;
        const tx = _w.x, ty = _w.y, k = this.paneAtScreen(tx, ty);
        if (k < 0) continue;
        if (kind === 'jet' && (t.isAircraft ? this.kinds[k] === 'BOMB' : this.kinds[k] !== 'BOMB')) continue;
        const hy = t.def.half ? t.def.half[1] * 0.5 : 0.5;
        if (!this.visible(t, t.pos.x, t.pos.y + hy, t.pos.z, ox, oy, oz)) { hidden++; continue; }
        const s = Math.max(6, Math.min(26, 520 / d * (t.def.half ? t.def.half[2] : 3)));
        const isLock = t === lock;
        this.bracket(x, tx, ty, s, (isLock && lk >= 1) || threat ? RED : AR);
        boxes++; vb++;
        if (t.seats) for (const o of t.seats) if (o && o.spotted !== undefined) { o.spotted = Math.max(o.spotted, 1.5); spotted++; }
        // LEAD (aircraft): where a 1,000 m/s round meets it, a small square joined to the bracket.
        if (t.isAircraft && air && t.vel) {
          const tof = d / 1000, lx = t.pos.x + t.vel.x * tof, ly = t.pos.y + t.vel.y * tof, lz = t.pos.z + t.vel.z * tof;
          if (this.screen(lx, ly, lz, W, H) && Math.hypot(_w.x - tx, _w.y - ty) > s + 5) {
            const ex = _w.x, ey = _w.y, a = Math.atan2(ey - ty, ex - tx);
            x.strokeStyle = AR; x.shadowColor = AR;
            x.beginPath(); x.moveTo(tx + Math.cos(a) * s, ty + Math.sin(a) * s * 0.75); x.lineTo(ex - Math.cos(a) * 3.5, ey - Math.sin(a) * 3.5); x.stroke();
            x.strokeRect(ex - 3.5, ey - 3.5, 7, 7);
          }
        }
      }
      // Soldiers in the open: ground vehicles (front and side panes) and helicopters (BOTTOM CAM); never on a jet.
      if (kind !== 'jet') {
        const R2 = kind === 'heli' ? 450 * 450 : 380 * 380;
        let sb = 0;
        for (const s of g.soldiers) {
          if (sb >= 10) break;
          if (!s.alive || s.team === me || s.vehicle) continue;
          const dx = s.pos.x - C.x, dz = s.pos.z - C.z, d2 = dx * dx + dz * dz;
          if (d2 > R2) continue;
          if (!this.screen(s.pos.x, s.pos.y + 1, s.pos.z, W, H)) continue;
          const sx = _w.x, sy = _w.y, k = this.paneAtScreen(sx, sy);
          if (k < 0 || this.kinds[k] === 'HUD') continue;
          if (!this.visible(s, s.pos.x, s.pos.y + 1.2, s.pos.z, ox, oy, oz)) { hidden++; continue; }
          const sz = Math.max(3, Math.min(9, 170 / Math.sqrt(d2)));
          this.bracket(x, sx, sy, sz, AR); boxes++; sb++;
          s.spotted = Math.max(s.spotted || 0, 1.5); spotted++;
        }
      }
      x.globalAlpha = 1;
      // Incoming missile: a red MSL box with an arrow along its flight path.
      if (v.isAircraft) {
        const T = mawsThreat(MAWS, v, g);
        if (T) {
          const p = T.p;
          // which pane faces it: the HUD for the frontal ±35°, else the SIDE pane on its side
          v.forward(_n);
          const mx0 = p.pos.x - C.x, mz0 = p.pos.z - C.z, fwd = (_n.x * mx0 + _n.z * mz0) / (Math.hypot(mx0, mz0) * Math.hypot(_n.x, _n.z) || 1);
          threatSide = fwd > 0.82 ? 2 : (Math.sign(this.sideOf(v, p.pos)) || 1);
          if (this.screen(p.pos.x, p.pos.y, p.pos.z, W, H) && this.paneAtScreen(_w.x, _w.y) >= 0) {
            const mx = _w.x, my = _w.y;
            x.strokeStyle = RED; x.shadowColor = RED; x.strokeRect(mx - 14, my - 7, 28, 14);
            x.fillStyle = RED; x.font = '700 8px monospace'; x.fillText('MSL', mx, my + 3);
            if (this.screen(p.pos.x + p.vel.x * 0.4, p.pos.y + p.vel.y * 0.4, p.pos.z + p.vel.z * 0.4, W, H)) {
              const a = Math.atan2(_w.y - my, _w.x - mx), ax = mx + Math.cos(a) * 32, ay = my + Math.sin(a) * 32;
              x.beginPath(); x.moveTo(mx + Math.cos(a) * 16, my + Math.sin(a) * 9); x.lineTo(ax, ay);
              x.moveTo(ax, ay); x.lineTo(ax - Math.cos(a - 0.5) * 6, ay - Math.sin(a - 0.5) * 6);
              x.moveTo(ax, ay); x.lineTo(ax - Math.cos(a + 0.5) * 6, ay - Math.sin(a + 0.5) * 6); x.stroke();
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
            x.beginPath(); x.ellipse(_w.x, _w.y, 16, 8, 0, 0, Math.PI * 2);
            x.moveTo(_w.x - 16, _w.y); x.lineTo(_w.x + 16, _w.y); x.moveTo(_w.x, _w.y - 8); x.lineTo(_w.x, _w.y + 8); x.stroke();
          }
        }
      }
    }
    // LOCK ZONE (jets and AA): appears when an enemy aircraft enters the frontal cone, then the ring closes from the
    // whole cone onto the target over LOCK_TIME; closed = LOCKED (missile ready).
    if ((kind === 'jet' || kind === 'aa') && lock && hasSight && this.screen(lock.pos.x, lock.pos.y, lock.pos.z, W, H)) {
      const tx = _w.x, ty = _w.y, d = Math.max(30, lock.pos.distanceTo(C));
      const e = 1 - (1 - lk) * (1 - lk);
      const r0 = Math.min(ppr * Math.tan(LOCK_CONE), H * 0.42), r1 = Math.max(10, Math.min(30, 520 / d * (lock.def.half ? lock.def.half[2] : 3)) + 6);
      const rx = cx + (tx - cx) * e, ry = cy + (ty - cy) * e, rr = r0 + (r1 - r0) * e;
      x.shadowBlur = 4; x.font = '700 10px monospace'; x.textAlign = 'center';
      x.lineWidth = lk >= 1 ? 2 : 1.5;
      x.strokeStyle = RED; x.shadowColor = RED;
      if (lk < 1) x.setLineDash([10, 6]);
      x.beginPath(); x.arc(rx, ry, rr, 0, Math.PI * 2); x.stroke();
      x.setLineDash([]);
      if (lk < 1) { x.fillStyle = RED; x.fillText('LOCKING', rx, ry + rr + 13); }
      else { this.bracket(x, tx, ty, r1 - 6, RED); }
    }
    x.restore();
    this.stats.boxes = boxes; this.stats.spotted = spotted; this.stats.hidden = hidden;
    // ---- warning triangle, only while a missile is inbound, in the top outer corner of the pane facing it
    // (the HUD for a frontal shot, else the SIDE pane on its side; the HUD when there is no such pane).
    this.stats.warn = -1;
    if (threatSide) {
      let best = -1;
      if (threatSide !== 2) for (let i = 0; i < this.n; i++) if (this.onScreen[i] && this.kinds[i] === 'SIDE' && Math.sign(this.sideOfPane(i, v)) === threatSide) best = i;
      if (best < 0) for (let i = 0; i < this.n; i++) if (this.onScreen[i] && this.kinds[i] === 'HUD') best = i;
      this.stats.warn = best;
      if (best >= 0 && ((g.time * 3) | 0) % 2 === 0) {
        const b = best * OUT, tr = b + 2, tl = b + 3;
        const right = this.sx[tl] + this.sx[tr] > W;
        const k = right ? (this.sx[tr] > this.sx[tl] ? tr : tl) : (this.sx[tr] < this.sx[tl] ? tr : tl);
        const px = this.sx[k] + (right ? -16 : 16), py = Math.min(this.sy[tr], this.sy[tl]) + 16;
        x.save();
        x.lineWidth = 1.4; x.shadowBlur = 4;
        x.strokeStyle = RED; x.shadowColor = RED; x.fillStyle = RED;
        x.beginPath(); x.moveTo(px, py - 8); x.lineTo(px + 8, py + 6); x.lineTo(px - 8, py + 6); x.closePath(); x.stroke();
        x.fillRect(px - 0.8, py - 3, 1.6, 5.5); x.fillRect(px - 0.8, py + 3.5, 1.6, 1.6);
        x.restore();
      }
    }
    // ---- a destroyed optic: its pane stays, black with a white edge, NO SIGNAL across it
    for (let i = 0; i < this.n; i++) {
      if (!this.onScreen[i] || this.pfx[i] !== PaneFx.DEAD) continue;
      const b = i * OUT;
      const ph = Math.hypot((this.sx[b + 2] + this.sx[b + 3] - this.sx[b] - this.sx[b + 1]) / 2, (this.sy[b + 2] + this.sy[b + 3] - this.sy[b] - this.sy[b + 1]) / 2);
      const pw = Math.hypot((this.sx[b + 1] + this.sx[b + 2] - this.sx[b] - this.sx[b + 3]) / 2, (this.sy[b + 1] + this.sy[b + 2] - this.sy[b] - this.sy[b + 3]) / 2);
      const fs = Math.max(9, Math.min(44, Math.min(ph * 0.12, pw * 0.13)));
      if (!this.screen(this.surf(i, 0, 0, _p).x, _p.y, _p.z, W, H)) continue;
      // (its centre inside the pane's outline on screen)
      if (this.paneAtScreenAny(_w.x, _w.y) !== i) continue;
      x.save();
      x.font = `700 ${fs.toFixed(0)}px monospace`; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = WHITE_TXT; x.shadowColor = '#ffffff'; x.shadowBlur = fs * 0.5;
      x.globalAlpha = 0.82 + 0.18 * Math.sin((g.time || 0) * 2.1 + i);
      x.fillText('NO SIGNAL', _w.x, _w.y);
      x.restore();
    }
    x.restore();
  }

  /** Which on-screen pane (dead or not) screen point (x, y) falls in, or −1. */
  private paneAtScreenAny(x: number, y: number): number {
    for (let i = 0; i < this.n; i++) {
      if (!this.onScreen[i]) continue;
      let inside = false;
      for (let k = 0, j = OUT - 1; k < OUT; j = k++) {
        const ax = this.sx[i * OUT + k], ay = this.sy[i * OUT + k], bx = this.sx[i * OUT + j], by = this.sy[i * OUT + j];
        if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      }
      if (inside) return i;
    }
    return -1;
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
