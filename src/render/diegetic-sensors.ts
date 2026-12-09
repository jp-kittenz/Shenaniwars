/**
 * M2-4 Diegetic sensor veil (local player only, one draw call per occupied vehicle).
 *
 * The vehicle's optics (naming-registry DiegeticSensorRig: opticCapability, veilRadiusScale, opticPanes) become
 * panes on ONE concentric sphere shell around the hull, R_veil = R_hull · veilRadiusScale + clearance, so they never
 * clip it. Each pane is a rounded rectangle in (azimuth, elevation) about the vehicle centre, locked to the hull
 * (DRIVER, OPT 1–4), the turret (GUNNER / TURRET / AA_TURRET) or the airframe's nose (HUD, SIDE / BOTTOM / BOMB CAM).
 *
 * The shell's far side is drawn (BackSide) into a mask target with a manual test against the scene depth: whatever is
 * seen through a pane's direction — beyond the shell — is graded NVG (phosphor) or THERMAL (WHOT / BHOT, heat from the
 * scene alpha) by the composite pass; the gaps between panes keep the normal view. The shader takes the SDF UNION of
 * the panes, so overlapping panes (a turret pane swinging over a hull periscope) MERGE into one region with a single
 * clean outer border. Vehicles whose capability is NONE have no panes.
 *
 * Class symbology (a 2D overlay clipped to the panes, after the user's sketches):
 *  - ground armour: hull DRIVER + OPT panes, turret GUNNER pane with the gun cross and TRACKED boxes;
 *  - SPAAG / SAM: hull DRIVER pane + an upward turret sky pane — LOCK ZONE ring, ballistic +, TRACKED JET, LEAD pipper;
 *  - helicopters: nose HUD (LOCKED / TRACKED boxes, MISSILE POD AIM rings, POD RELOAD, +) and a BOTTOM CAM thermal cone;
 *  - jets: HUD (LOCK ZONE, TRACKED JET, LEAD, pitch ladder, MISSILES), SIDE CAMs (⚠ WARNING (RWR) boxes and edge
 *    pointers, TRACKED JET + LEAD, TRACKED ground boxes) and a BOMB CAM (BOMB LEAD CCIP ellipse).
 * Toggling eases the chase camera over 0.25 s (+10° pitch, 15 % pull-back; player.js reads camK). Damage: OPTICS_RADAR
 * integrity narrows the panes and an ENGINE (power) loss flickers them; a dead optics block shuts them until a
 * mechanic repairs it. No per-frame allocation: uniforms are preallocated vectors.
 */
import * as THREE from 'three';
import { sensorRig, type OpticPane } from '../data/naming-registry.ts';
import { Mod } from '../entities/vehicle-damage.ts';

export const MAX_PANES = 6;
export const SensorMode = { OFF: 0, NVG: 1, WHOT: 2, BHOT: 3 } as const;
export const SENSOR_MODE_NAMES = ['OFF', 'NVG', 'THERMAL WHOT', 'THERMAL BHOT'];
const Lock = { HULL: 0, TURRET: 1, NOSE: 2 } as const;
/** Pane layout: centre azimuth (+ left of the hull's / nose's forward), elevation, half extents (rad), frame. */
interface PaneLayout { az: number; el: number; hAz: number; hEl: number; lock: number; label: string; thermal?: boolean }
const L = (az: number, el: number, hAz: number, hEl: number, lock: number, label: string, thermal = false): PaneLayout => ({ az, el, hAz, hEl, lock, label, thermal });
const LAYOUT: Record<OpticPane, PaneLayout> = {
  DRIVER: L(0, -0.06, 0.42, 0.3, Lock.HULL, 'DRIVER'),
  OPT3: L(1.05, -0.06, 0.3, 0.28, Lock.HULL, 'OPT 3'),
  OPT4: L(-1.05, -0.06, 0.3, 0.28, Lock.HULL, 'OPT 4'),
  OPT1: L(2.15, -0.06, 0.32, 0.28, Lock.HULL, 'OPT 1'),
  OPT2: L(Math.PI, -0.06, 0.44, 0.28, Lock.HULL, 'OPT 2'),
  GUNNER: L(0, -0.02, 0.3, 0.26, Lock.TURRET, 'GUNNER'),
  TURRET: L(0, -0.02, 0.5, 0.28, Lock.TURRET, 'TURRET'),
  AA_TURRET: L(0, 0.62, 0.5, 0.42, Lock.TURRET, 'TURRET'),
  HUD: L(0, 0.02, 0.48, 0.3, Lock.NOSE, 'HUD'),
  BOTTOM_CAM: L(0, -0.95, 0.45, 0.34, Lock.NOSE, 'BOTTOM CAM', true),
  SIDE_CAM: L(0.8, -0.46, 0.3, 0.2, Lock.NOSE, 'SIDE CAM'),
  BOMB_CAM: L(0, -0.72, 0.3, 0.26, Lock.NOSE, 'BOMB CAM', true),
};
/** Jets get a SIDE CAM on each side, below the HUD and clear of the BOMB CAM (the rig's one SIDE_CAM entry); the right one mirrors it. */
const SIDE_R = L(-0.8, -0.46, 0.3, 0.2, Lock.NOSE, 'SIDE CAM');

// Pane SDF union over (azimuth, elevation) about the vehicle centre (shared by both shader variants).
const SDF = /* glsl */ `
uniform vec3 uCenter;
uniform vec4 uPA[${MAX_PANES}];
uniform vec4 uPB[${MAX_PANES}];
uniform float uN;
const float PI = 3.14159265;
// Returns the signed distance (rad) to the union of the panes; mode / damage of the pane it is most inside.
float paneSdf(vec3 d, out float mode, out float dmg) {
  float az = atan(d.x, d.z), el = asin(clamp(d.y, -1.0, 1.0)), ce = cos(el);
  float best = 1e3; mode = 0.0; dmg = 0.0;
  for (int i = 0; i < ${MAX_PANES}; i++) {
    if (float(i) >= uN) break;
    vec4 A = uPA[i];
    float da = mod(az - A.x + PI, 2.0 * PI) - PI;
    float r = min(A.z, A.w) * 0.3;
    vec2 q = abs(vec2(da * ce, el - A.y)) - vec2(A.z * ce, A.w) + r;
    float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    if (sd < best) { best = sd; mode = uPB[i].x; dmg = uPB[i].z; }
  }
  return best;
}`;
/**
 * Post path (one full-screen draw): every scene point beyond the shell is classified by its direction from the
 * vehicle centre (world position from the scene depth; the sky by the view ray), so each pane looks out as a wedge of
 * vision from the hull, with normal-view gaps between — and nothing inside the shell (the hull itself) is touched.
 */
const MASK_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const MASK_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDepth;
uniform mat4 uInvVP;
uniform vec3 uCam;
uniform float uR;
varying vec2 vUv;
${SDF}
void main() {
  float z = texture2D(tDepth, vUv).x;
  vec4 w = uInvVP * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); w.xyz /= w.w;
  vec3 d;
  if (z >= 0.99999) d = normalize(w.xyz - uCam);
  else { d = w.xyz - uCenter; float l = length(d); if (l < uR) discard; d /= l; }
  float mode, dmg;
  float best = paneSdf(d, mode, dmg);
  if (best > 0.0) discard;
  // SDF union: one border, on the outer edge of the merged region only.
  float border = 1.0 - smoothstep(0.004, 0.011, -best);
  gl_FragColor = vec4(mode / 3.0, border, dmg, 1.0);
}`;
/** LOW tier (no post chain): the shell itself, tinted, drawn in the scene. */
const SHELL_VERT = /* glsl */ `
varying vec3 vWorld;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const SHELL_FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorld;
${SDF}
void main() {
  float mode, dmg;
  float best = paneSdf(normalize(vWorld - uCenter), mode, dmg);
  if (best > 0.0) discard;
  float border = 1.0 - smoothstep(0.006, 0.014, -best);
  gl_FragColor = vec4(mix(vec3(0.1, 0.9, 0.3), vec3(0.95), border), 0.22 + border * 0.6);
}`;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _cc = new THREE.Color();

export class DiegeticSensors {
  /** Selected mode (cycled by the sensor key); 0 = off. */
  mode = 0;
  /** Chase-camera blend 0..1 (0.25 s ease; player.js: +10° pitch, 15 % pull-back). */
  camK = 0;
  active = false;
  /** Pane uniforms (world azimuth, elevation, half az, half el) and (mode, -, damage, frame). */
  readonly pa = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  readonly pb = Array.from({ length: MAX_PANES }, () => new THREE.Vector4());
  readonly labels: string[] = ['', '', '', '', '', ''];
  n = 0;
  radius = 1;
  readonly center = new THREE.Vector3();
  stats = { frames: 0, panes: 0, merged: 0, boxes: 0 };
  private mesh: THREE.Mesh;
  private scene = new THREE.Scene();
  private orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private direct: boolean;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private drawn = false;
  private vehicle: any = null;
  private lx = new Float32Array(MAX_PANES);
  private ly = new Float32Array(MAX_PANES);
  private kind = '';

  private readonly game: any;
  constructor(game: any) {
    this.game = game;
    const post = game.render.post;
    this.direct = !post;
    const uniforms = {
      uCenter: { value: this.center }, uPA: { value: this.pa }, uPB: { value: this.pb }, uN: { value: 0 },
      tDepth: { value: post ? post.sceneRT.depthTexture : null }, uInvVP: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() }, uR: { value: 1 },
    };
    const mat = this.direct
      ? new THREE.ShaderMaterial({ vertexShader: SHELL_VERT, fragmentShader: SHELL_FRAG, side: THREE.BackSide, depthWrite: false, transparent: true, uniforms })
      : new THREE.ShaderMaterial({ vertexShader: MASK_VERT, fragmentShader: MASK_FRAG, depthTest: false, depthWrite: false, uniforms });
    this.mesh = new THREE.Mesh(this.direct ? new THREE.SphereGeometry(1, 64, 40) : new THREE.PlaneGeometry(2, 2), mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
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

  /** Sensor key: cycles OFF → NVG → THERMAL WHOT → BHOT (NVG-only optics: OFF ↔ NVG). Returns the mode name. */
  cycle(): string {
    const v = this.game.player && this.game.player.vehicle;
    const cap = v ? sensorRig(v.def).opticCapability : 'NONE';
    if (cap === 'NONE') { this.mode = 0; return 'NO OPTICS'; }
    const max = cap === 'NVG_THERMAL' ? 3 : 1;
    this.mode = this.mode >= max ? 0 : this.mode + 1;
    return SENSOR_MODE_NAMES[this.mode];
  }

  reset(): void { this.mode = 0; this.camK = 0; this.active = false; this.n = 0; this.clearOverlay(); }

  /** Per frame (presentation): builds the panes of the player's vehicle and eases the camera. */
  update(dt: number): void {
    const g = this.game, p = g.player, v = p && p.alive ? p.vehicle : null;
    if (v !== this.vehicle) { this.vehicle = v; if (!v) this.mode = 0; }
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

  private build(v: any, rig: any): boolean {
    const def = v.def, h = def.half;
    this.radius = Math.hypot(h[0], h[1], h[2]) * rig.veilRadiusScale + 0.6;
    this.center.copy(v.pos);
    this.kind = def.kind === 'jet' ? 'jet' : def.kind === 'heli' ? 'heli' : def.role === 'aa' ? 'aa' : 'ground';
    // Frames: hull yaw; turret (the gunner's aim) yaw; nose azimuth / pitch.
    const hullYaw = v.yaw;
    let turYaw = hullYaw;
    if (def.mounts && def.mounts.length) { const st = v.operatorSeat(0); turYaw = v.aimYaw[st] || hullYaw; const o = v.seats[st]; if (o && o.isPlayer) turYaw = o.yaw; }
    v.forward(_f);
    const noseAz = Math.atan2(_f.x, _f.z), noseEl = Math.asin(Math.max(-1, Math.min(1, _f.y)));
    // Damage: OPTICS_RADAR integrity narrows the panes; power (ENGINE) loss flickers them.
    const S = v.dmgState;
    const integ = S ? S.worst(Mod.OPTICS_RADAR) : 1, power = S ? S.worst(Mod.ENGINE) : 1;
    const narrow = 0.55 + 0.45 * Math.max(0, Math.min(1, integ));
    const dmg = Math.min(1, (1 - Math.min(1, integ)) * 0.8 + (power <= 0 ? 0.6 : 0));
    const thermalCap = rig.opticCapability === 'NVG_THERMAL';
    const panes = rig.opticPanes;
    let n = 0;
    for (let k = 0; k < panes.length && n < MAX_PANES; k++) {
      const name = panes[k] as OpticPane;
      n = this.pane(n, LAYOUT[name], hullYaw, turYaw, noseAz, noseEl, narrow, dmg, thermalCap);
      if (name === 'SIDE_CAM' && this.kind === 'jet' && n < MAX_PANES) n = this.pane(n, SIDE_R, hullYaw, turYaw, noseAz, noseEl, narrow, dmg, thermalCap);
    }
    this.n = n;
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uN.value = n;
    this.mesh.position.copy(this.center);
    this.mesh.scale.setScalar(this.radius);
    this.mesh.updateMatrixWorld();
    return n > 0;
  }

  private pane(n: number, P: PaneLayout, hullYaw: number, turYaw: number, noseAz: number, noseEl: number, narrow: number, dmg: number, thermalCap: boolean): number {
    const base = P.lock === Lock.HULL ? hullYaw : P.lock === Lock.TURRET ? turYaw : noseAz;
    const el = P.lock === Lock.NOSE ? Math.max(-1.45, Math.min(1.45, noseEl + P.el)) : P.el;
    let mode = this.mode;
    if (P.thermal && thermalCap) mode = this.mode === SensorMode.BHOT ? SensorMode.BHOT : SensorMode.WHOT;
    if (!thermalCap) mode = SensorMode.NVG;
    this.pa[n].set(base + P.az, el, P.hAz * narrow, P.hEl * narrow);
    this.pb[n].set(mode, 0, dmg, P.lock);
    this.labels[n] = P.label;
    return n + 1;
  }

  /** Which pane (index) direction (dx, dy, dz) from the centre falls in, or -1 (the shader's SDF, on the CPU). */
  paneAt(dx: number, dy: number, dz: number): number {
    const l = Math.hypot(dx, dy, dz) || 1, az = Math.atan2(dx, dz), el = Math.asin(Math.max(-1, Math.min(1, dy / l))), ce = Math.cos(el);
    let best = 1e3, bi = -1;
    for (let i = 0; i < this.n; i++) {
      const A = this.pa[i];
      let da = az - A.x; da -= Math.floor((da + Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
      const r = Math.min(A.z, A.w) * 0.3;
      const qx = Math.abs(da * ce) - A.z * ce + r, qy = Math.abs(el - A.y) - A.w + r;
      const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
      if (sd < best) { best = sd; bi = i; }
    }
    return best <= 0 ? bi : -1;
  }

  /** Number of pane pairs whose regions overlap (merged). */
  overlaps(): number {
    let m = 0;
    for (let i = 0; i < this.n; i++) for (let j = i + 1; j < this.n; j++) {
      const a = this.pa[i], b = this.pa[j];
      let da = a.x - b.x; da -= Math.floor((da + Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
      if (Math.abs(da) * Math.cos((a.y + b.y) / 2) < a.z + b.z && Math.abs(a.y - b.y) < a.w + b.w) m++;
    }
    return (this.stats.merged = m);
  }

  /** Renderer hook (post chain): the pane mask, one draw call. Returns whether the veil is on this frame. */
  renderMask(r: THREE.WebGLRenderer, post: any, cam: THREE.Camera): boolean {
    if (!this.active || this.direct) return false;
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    u.tDepth.value = post.sceneRT.depthTexture; u.uR.value = this.radius;
    const c = cam as THREE.PerspectiveCamera;
    u.uInvVP.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).invert();
    u.uCam.value.setFromMatrixPosition(c.matrixWorld);
    this.mesh.visible = true;
    r.getClearColor(_cc); const ca = r.getClearAlpha();
    r.setRenderTarget(post.maskRT); r.setClearColor(0x000000, 0); r.clear(true, false, false);
    r.render(this.scene, this.orthoCam);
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

  /** Screen position of world point (x, y, z) into _w (pixels; z > 1 behind). */
  private screen(x: number, y: number, z: number, W: number, H: number): boolean {
    _w.set(x, y, z).project(this.game.render.camera);
    if (_w.z > 1 || _w.z < -1) return false;
    _w.x = (_w.x * 0.5 + 0.5) * W; _w.y = (0.5 - _w.y * 0.5) * H;
    return true;
  }

  private symbology(v: any): void {
    const c = this.canvas, x = this.ctx;
    if (!c || !x) return;
    const W = c.clientWidth || 1, H = c.clientHeight || 1;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    x.clearRect(0, 0, W, H);
    this.drawn = true;
    const g = this.game, cam = g.render.camera, me = v.team, C = this.center, R = this.radius;
    x.lineWidth = 2; x.font = '600 11px monospace'; x.textAlign = 'center';
    // Pane labels just outside the shell, at each pane's centre (a merged pane keeps the first label).
    x.fillStyle = 'rgba(235,245,230,0.9)';
    let nl = 0;
    for (let i = 0; i < this.n; i++) {
      const A = this.pa[i], ce = Math.cos(A.y), rr = R * 1.25;
      if (!this.screen(C.x + Math.sin(A.x) * ce * rr, C.y + Math.sin(A.y) * rr + 0.6, C.z + Math.cos(A.x) * ce * rr, W, H)) continue;
      let clash = false;
      for (let k = 0; k < nl; k++) if (Math.abs(this.lx[k] - _w.x) < 56 && Math.abs(this.ly[k] - _w.y) < 14) clash = true;
      if (clash) continue;
      this.lx[nl] = _w.x; this.ly[nl] = _w.y; nl++;
      x.fillText(this.labels[i], _w.x, _w.y);
    }
    this.overlaps();
    let boxes = 0;
    const air = this.kind === 'jet' || this.kind === 'aa';
    const lock = g.playerCtl ? g.playerCtl.lock : null;
    // TRACKED / LOCKED boxes, TRACKED JET + LEAD, and RWR warnings.
    for (const t of g.vehicles.list) {
      if (!t.alive || t === v || t.team === me || t.team < 0) continue;
      const dx = t.pos.x - C.x, dy = t.pos.y - C.y, dz = t.pos.z - C.z, d = Math.hypot(dx, dy, dz);
      if (d > (t.isAircraft ? 6000 : 2500)) continue;
      const inPane = this.paneAt(dx, dy, dz) >= 0;
      const threat = t.isAircraft && this.kind === 'jet' && this.rwr(t, v);
      if (!inPane) { if (threat) this.edgeArrow(x, t, W, H); continue; }
      if (!this.screen(t.pos.x, t.pos.y, t.pos.z, W, H)) continue;
      const s = Math.max(10, Math.min(60, 900 / d * (t.def.half ? t.def.half[2] : 3)));
      if (t === lock) { x.strokeStyle = '#ff3b30'; x.strokeRect(_w.x - s, _w.y - s, 2 * s, 2 * s); x.fillStyle = '#ff3b30'; x.fillText('LOCKED', _w.x, _w.y - s - 4); }
      else if (threat) { x.strokeStyle = '#ff3b30'; x.strokeRect(_w.x - s, _w.y - s, 2 * s, 2 * s); x.fillStyle = '#ff3b30'; x.fillText('⚠ WARNING', _w.x, _w.y - s - 4); }
      else { x.strokeStyle = '#38e07b'; x.strokeRect(_w.x - s, _w.y - s, 2 * s, 2 * s); x.fillStyle = '#38e07b'; x.fillText(t.isAircraft ? 'TRACKED JET' : 'TRACKED', _w.x, _w.y - s - 4); }
      boxes++;
      // LEAD: where a 1,000 m/s round (or the AAM) meets it.
      if (t.isAircraft && (air || this.kind === 'heli') && t.vel) {
        const tof = d / 1000, lx = t.pos.x + t.vel.x * tof, ly = t.pos.y + t.vel.y * tof, lz = t.pos.z + t.vel.z * tof;
        if (this.paneAt(lx - C.x, ly - C.y, lz - C.z) >= 0 && this.screen(lx, ly, lz, W, H)) {
          x.strokeStyle = '#38e07b'; x.strokeRect(_w.x - 6, _w.y - 6, 12, 12); x.fillStyle = '#38e07b'; x.fillText('LEAD', _w.x, _w.y + 18);
        }
      }
    }
    // Ground targets for the BOTTOM / SIDE cams: enemy soldiers in the open.
    if (this.kind === 'heli' || this.kind === 'jet') {
      for (const s of g.soldiers) {
        if (!s.alive || s.team === me || s.vehicle || boxes > 40) continue;
        const dx = s.pos.x - C.x, dy = s.pos.y + 1 - C.y, dz = s.pos.z - C.z;
        if (dx * dx + dz * dz > 900 * 900) continue;
        const k = this.paneAt(dx, dy, dz);
        if (k < 0 || this.labels[k] === 'HUD') continue;
        if (!this.screen(s.pos.x, s.pos.y + 1, s.pos.z, W, H)) continue;
        x.strokeStyle = '#38e07b'; x.strokeRect(_w.x - 7, _w.y - 9, 14, 18); boxes++;
      }
    }
    this.stats.boxes = boxes;
    // Class reticles.
    const st = v.def.mounts && v.def.mounts.length ? v.operatorSeat(0) : 0;
    const ay = v.aimYaw ? v.aimYaw[st] : v.yaw, ap = v.aimPitch ? v.aimPitch[st] : 0;
    if (this.kind === 'jet' || this.kind === 'heli') v.forward(_f); else { const cp = Math.cos(ap); _f.set(Math.sin(ay) * cp, Math.sin(ap), Math.cos(ay) * cp); }
    const ax = C.x + _f.x * 600, ayy = C.y + _f.y * 600, az = C.z + _f.z * 600;
    if (this.screen(ax, ayy, az, W, H)) {
      const cx = _w.x, cy = _w.y, ppr = H / (((cam as any).fov || 60) * Math.PI / 180), zr = 0.12 * ppr;
      // The crosshair (red on the helicopter HUD, as sketched).
      x.strokeStyle = this.kind === 'heli' ? '#ff3b30' : '#e8f4e8';
      x.beginPath(); x.moveTo(cx - 12, cy); x.lineTo(cx + 12, cy); x.moveTo(cx, cy - 12); x.lineTo(cx, cy + 12); x.stroke();
      if (this.kind === 'aa' || this.kind === 'jet') {
        // LOCK ZONE: the seeker / fire-control cone (0.12 rad).
        x.strokeStyle = '#ff3b30'; x.beginPath(); x.arc(cx, cy, zr, 0, Math.PI * 2); x.stroke();
        x.fillStyle = '#ff3b30'; x.fillText('LOCK ZONE', cx, cy - zr - 6);
      }
      if (this.kind === 'jet') {
        // Pitch ladder and the MISSILES remaining.
        x.strokeStyle = 'rgba(56,224,123,0.8)';
        for (let k = -2; k <= 2; k++) if (k) { const yy = cy - k * ppr * 0.087; x.beginPath(); x.moveTo(cx - 70, yy); x.lineTo(cx - 30, yy); x.moveTo(cx + 30, yy); x.lineTo(cx + 70, yy); x.stroke(); }
        let aam = 0;
        for (const w of v.weapons) if (w.def.homing === 'air') aam += w.ammo;
        x.fillStyle = '#38e07b'; x.fillText('MISSILES', cx, cy + 92);
        for (let k = 0; k < Math.min(8, aam); k++) { x.beginPath(); x.arc(cx - (Math.min(8, aam) - 1) * 9 + k * 18, cy + 108, 6, 0, Math.PI * 2); x.stroke(); }
      }
      if (this.kind === 'heli') {
        // MISSILE POD AIM rings (one per pod), POD RELOAD while the pods reload.
        let reloading = false;
        for (const w of v.weapons) if (w.def.type === 'projectile' && !w.def.homing && w.reloading) reloading = true;
        for (let k = -1; k <= 1; k += 2) {
          x.strokeStyle = reloading ? '#ff3b30' : '#38e07b';
          x.beginPath(); x.arc(cx + k * 46, cy + 26, 14, 0, Math.PI * 2); x.stroke();
        }
        x.fillStyle = reloading ? '#ff3b30' : '#38e07b'; x.fillText(reloading ? 'POD RELOAD' : 'MISSILE POD AIM', cx, cy + 58);
      }
    }
    // BOMB CAM: CCIP — where a bomb released now would land (fall time from height and sink rate), as an ellipse.
    if (this.kind === 'jet') {
      const vel = v.vel || _v.set(0, 0, 0), hgt = Math.max(1, v.altitude || 1), gr = 9.81;
      const t = (vel.y + Math.sqrt(vel.y * vel.y + 2 * gr * hgt)) / gr;
      const ix = C.x + vel.x * t * 0.92, iz = C.z + vel.z * t * 0.92, iy = Math.max(g.map.terrain.height(ix, iz), 0);
      if (this.paneAt(ix - C.x, iy - C.y, iz - C.z) >= 0 && this.screen(ix, iy, iz, W, H)) {
        x.strokeStyle = '#ff9f0a'; x.beginPath(); x.ellipse(_w.x, _w.y, 26, 14, 0, 0, Math.PI * 2); x.stroke();
        x.beginPath(); x.moveTo(_w.x - 8, _w.y); x.lineTo(_w.x + 8, _w.y); x.moveTo(_w.x, _w.y - 8); x.lineTo(_w.x, _w.y + 8); x.stroke();
        x.fillStyle = '#ff9f0a'; x.fillText('BOMB LEAD', _w.x, _w.y - 20);
      }
    }
    x.textAlign = 'left'; x.fillStyle = 'rgba(235,245,230,0.9)';
    x.fillText(`SENSORS ${SENSOR_MODE_NAMES[this.mode]}${this.stats.merged ? '  MERGE' : ''}`, 14, H - 16);
  }

  /** RWR: an enemy aircraft within 3 km pointing its nose at us (±15°), or a missile homing on us. */
  private rwr(t: any, v: any): boolean {
    const dx = v.pos.x - t.pos.x, dy = v.pos.y - t.pos.y, dz = v.pos.z - t.pos.z, d = Math.hypot(dx, dy, dz);
    if (d > 3000) return false;
    t.forward(_v);
    return (_v.x * dx + _v.y * dy + _v.z * dz) / d > 0.966;
  }

  /** A threat outside every pane: a red pointer at the screen edge toward it. */
  private edgeArrow(x: CanvasRenderingContext2D, t: any, W: number, H: number): void {
    _w.copy(t.pos).project(this.game.render.camera);
    let sx = _w.x, sy = _w.y;
    if (_w.z > 1) { sx = -sx; sy = -sy; }
    const a = Math.atan2(-sy, sx), r = Math.min(W, H) * 0.42, px = W / 2 + Math.cos(a) * r, py = H / 2 + Math.sin(a) * r;
    x.fillStyle = '#ff3b30';
    x.beginPath(); x.moveTo(px + Math.cos(a) * 14, py + Math.sin(a) * 14); x.lineTo(px + Math.cos(a + 2.5) * 10, py + Math.sin(a + 2.5) * 10); x.lineTo(px + Math.cos(a - 2.5) * 10, py + Math.sin(a - 2.5) * 10); x.fill();
    x.fillText('⚠', px, py - 14);
  }
}
