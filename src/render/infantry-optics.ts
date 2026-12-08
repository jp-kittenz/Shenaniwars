/**
 * M2-4 Infantry optics.
 *
 *  - Goggles: the soldier's goggle tier (MONO_1 / BINO_2 / QUAD_4 / FUSION_COTI) flips down from the helmet mount to
 *    eye level (instance bit NVG_DOWN, drawn by the soldier shader); in first person the composite masks the view to
 *    the 1 / 2 / 4 intensifier tubes, COTI adding thermal edge outlines. Bots flip theirs down at night.
 *  - HELMET_CAM: the side-rail camera on the HELMET_CAM_MOUNT socket. Toggled, the view becomes its full-frame NVG
 *    (thermal on a COTI) from the right of the helmet, canted for point-shooting, with the weapon's IR aiming laser
 *    visible (to night-vision only). The replay theatre's HELMET view uses the same feed.
 * The infantry LOW tier (no post chain) falls back to a CSS tube mask. No per-frame allocation.
 */
import * as THREE from 'three';
import { GOGGLE_CIRCLES, GoggleTier, InstanceBit } from '../entities/soldier-skeleton.ts';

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
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:3;display:none;mix-blend-mode:multiply';
      document.body.appendChild(d);
      this.css = d;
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
      for (const s of g.soldiers) {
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
    if (view) this.stats.frames++;
    if (this.css) {
      this.css.style.display = view ? 'block' : 'none';
      if (view) this.css.style.background = view === OpticView.HELMET_CAM ? 'rgb(90,255,120)' : 'radial-gradient(circle at 50% 50%, rgb(90,255,120) 38%, #000 40%)';
    }
    // IR aiming laser: visible only through night vision (goggles / helmet camera).
    const shooter = theater ? g.soldiers[g.theater.helmet] : p;
    const on = view > 0 && shooter && shooter.alive && !shooter.vehicle;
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
}
