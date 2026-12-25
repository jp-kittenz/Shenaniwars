/**
 * M2-4 Infantry optics.
 *
 *  - Goggles: the soldier's goggle tier (MONO_1 / BINO_2 / QUAD_4 / FUSION_COTI) flips down from the helmet mount to
 *    eye level (instance bit NVG_DOWN, drawn by the soldier shader); in first person the composite masks the view to
 *    the 1 / 2 / 4 intensifier tubes; COTI fuses the thermal picture into the intensified one (heat glows amber-white). Bots flip theirs down at night.
 *  - HELMET_CAM: the side-rail camera on the HELMET_CAM_MOUNT socket. Toggled, the view becomes its full-frame NVG
 *    (thermal on a COTI) from the right of the helmet, canted for point-shooting, with the weapon's IR aiming laser
 *    visible (to night-vision only). The replay theatre's HELMET view uses the same feed.
 * The infantry LOW tier (no post chain) falls back to a CSS tube mask. No per-frame allocation.
 */
import * as THREE from 'three';
import { GOGGLE_CIRCLES, GoggleTier, InstanceBit } from '../entities/soldier-skeleton.ts';
import { underHud } from './diegetic-sensors.ts';

export const OpticView = { NONE: 0, GOGGLES: 1, HELMET_CAM: 2 } as const;

export class InfantryOptics {
  /** The player's goggles flipped down, and the helmet camera running. */
  nvgDown = false;
  helmetCam = false;
  /** Composite uniform (kind, circles, thermal, COTI edges); the renderer reads it. */
  readonly optic = new THREE.Vector4();
  view = 0;
  private laser: THREE.Line;
  private laserPos: Float32Array;
  private acc = 0;
  private css: HTMLDivElement | null = null;
  private mask: HTMLCanvasElement | null = null;
  private maskKey = '';
  stats = { botsDown: 0, frames: 0 };

  private readonly game: any;
  constructor(game: any) {
    this.game = game;
    this.laserPos = new Float32Array(6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.laserPos, 3));
    this.laser = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xc8ffc8, transparent: true, opacity: 0.85, depthWrite: false }));
    this.laser.frustumCulled = false; this.laser.visible = false;
    game.render.scene.add(this.laser);
    if (!game.render.post && typeof document !== 'undefined') {
      // LOW tier (no post chain): the intensified picture as a CSS backdrop filter, the tubes as a black mask.
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;pointer-events:none;display:none';
      const m = document.createElement('canvas');
      m.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
      d.appendChild(m);
      underHud(d);
      this.css = d; this.mask = m;
    }
  }

  reset(): void { this.nvgDown = false; this.helmetCam = false; this.view = 0; this.laser.visible = false; }

  /** Goggles key. */
  toggleGoggles(): string {
    const p = this.game.player;
    if (!p || !p.goggle) return 'NO GOGGLES ISSUED';
    this.nvgDown = !this.nvgDown;
    if (!this.nvgDown) this.helmetCam = false;
    return this.nvgDown ? 'GOGGLES DOWN' : 'GOGGLES UP';
  }

  /** VISION button label on foot ('' without goggles). */
  buttonLabel(): string {
    const p = this.game.player;
    if (!p || !p.goggle) return '';
    return this.helmetCam ? 'CAM' : this.nvgDown ? 'NVG ON' : 'NVG';
  }

  /** Helmet camera key (needs the helmet mount: any goggle tier). */
  toggleHelmetCam(): string {
    const p = this.game.player;
    if (!p || !p.goggle) return 'NO HELMET MOUNT';
    this.helmetCam = !this.helmetCam;
    return this.helmetCam ? 'HELMET CAM ON' : 'HELMET CAM OFF';
  }

  update(dt: number): void {
    const g = this.game, p = g.player, A = g.atmosphere;
    // Bots: goggles down at night (twice a second).
    this.acc += dt;
    if (this.acc >= 0.5) {
      this.acc = 0;
      const night = A ? A.dark > 0.45 : false;
      let n = 0;
      for (let i = 0, ss = g.soldiers; i < ss.length; i++) { const s = ss[i];
        if (s.isPlayer) continue;
        const down = night && s.alive && s.goggle > 0 && !s.vehicle;
        s.opticBits = down ? InstanceBit.NVG_DOWN : 0;
        if (down) n++;
      }
      this.stats.botsDown = n;
    }
    // Player.
    let view = 0;
    const theater = g.mode === 'replay' && g.theater && g.theater.helmet >= 0;
    if (p) {
      p.opticBits = (this.nvgDown ? InstanceBit.NVG_DOWN : 0) | (this.helmetCam ? InstanceBit.HELMET_CAM : 0);
      const onFoot = p.alive && !p.vehicle && g.mode === 'playing';
      if (onFoot && this.helmetCam) view = OpticView.HELMET_CAM;
      else if (onFoot && this.nvgDown && g.playerCtl && g.playerCtl.firstPerson !== false) view = OpticView.GOGGLES;
    }
    if (theater) view = OpticView.HELMET_CAM;
    this.view = view;
    const tier = theater ? g.soldiers[g.theater.helmet].goggle : p ? p.goggle : 0;
    const coti = tier === GoggleTier.FUSION_COTI;
    this.optic.set(view, GOGGLE_CIRCLES[tier] || 2, view === OpticView.HELMET_CAM && coti ? 1 : 0, coti && view === OpticView.GOGGLES ? 1 : 0);
    g.render.optic = view ? this.optic : null;
    // a recon drone's camera in thermal (white hot) or night vision: full frame (kind 3)
    const dr = g.droneCtl && g.droneCtl.active ? g.droneCtl.d : null;
    if (dr && dr.vision) { this.optic.set(3, 0, dr.vision === 1 ? 1 : 0, 0); g.render.optic = this.optic; view = 3; }
    else if (dr) { g.render.optic = null; view = 0; }
    if (view) this.stats.frames++;
    if (this.css) {
      this.css.style.display = view ? 'block' : 'none';
      if (view === 3) this.lowTier(OpticView.HELMET_CAM, tier, dr.vision === 1, A ? A.dark : 1);
      else if (view) this.lowTier(view, tier, theater ? !!g.soldiers[g.theater.helmet].thermal : !!(p && p.thermal), A ? A.dark : 1);
    }
    // IR aiming laser: visible only through night vision (goggles / helmet camera).
    const shooter = theater ? g.soldiers[g.theater.helmet] : p;
    const on = view > 0 && view < 3 && shooter && shooter.alive && !shooter.vehicle;
    this.laser.visible = !!on;
    if (on) {
      const cam = g.render.camera, L = this.laserPos;
      const cp = Math.cos(shooter.pitch), fx = Math.sin(shooter.yaw) * cp, fy = Math.sin(shooter.pitch), fz = Math.cos(shooter.yaw) * cp;
      // From the rail under the muzzle (first person: just below and right of the eye).
      const ox = theater ? shooter.pos.x : cam.position.x, oy = theater ? shooter.pos.y + 1.4 : cam.position.y - 0.12, oz = theater ? shooter.pos.z : cam.position.z;
      L[0] = ox + fx * 0.6 - fz * 0.05; L[1] = oy + fy * 0.6; L[2] = oz + fz * 0.6 + fx * 0.05;
      L[3] = ox + fx * 250; L[4] = oy + fy * 250; L[5] = oz + fz * 250;
      (this.laser.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  /** LOW tier picture: thermal or intensified backdrop filter; goggles masked to their 1 / 2 / 4 tubes. */
  private lowTier(view: number, tier: number, thermal: boolean, dark: number): void {
    const d = this.css!, m = this.mask!;
    const W = window.innerWidth, H = window.innerHeight, circles = GOGGLE_CIRCLES[tier] || 2;
    // (intensifier gain follows the darkness, so daylight is not blown out; stepped so the filter is rarely rewritten)
    const gain = Math.round((0.85 + 1.75 * Math.min(1, Math.max(0, dark))) * 10) / 10;
    const key = `${view}|${circles}|${thermal ? 1 : 0}|${W}x${H}|${gain}`;
    if (key === this.maskKey) return;
    this.maskKey = key;
    const f = thermal && view === OpticView.HELMET_CAM ? 'grayscale(1) contrast(1.9) brightness(1.25)'
      : `grayscale(1) brightness(${gain}) contrast(1.2) sepia(1) hue-rotate(60deg) saturate(3.5)`;
    (d.style as any).backdropFilter = f; (d.style as any).webkitBackdropFilter = f;
    m.width = W; m.height = H;
    const x = m.getContext('2d');
    if (!x) return;
    x.clearRect(0, 0, W, H);
    if (view !== OpticView.GOGGLES) return;
    // (the same tube layout as the composite shader: radii and centres in units of the screen height)
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    x.globalCompositeOperation = 'destination-out';
    const cx = W / 2, cy = H / 2;
    const tube = (ox: number, oy: number, r: number) => { x.beginPath(); x.arc(cx + ox * H, cy - oy * H, r * H, 0, Math.PI * 2); x.fill(); };
    if (circles < 1.5) tube(0, 0, 0.42);
    else if (circles < 2.5) { tube(-0.2, 0, 0.38); tube(0.2, 0, 0.38); }
    else { tube(-0.17, 0, 0.34); tube(0.17, 0, 0.34); tube(-0.55, 0.02, 0.34); tube(0.55, 0.02, 0.34); }
    x.globalCompositeOperation = 'source-over';
  }
}
