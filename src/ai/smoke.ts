import { settle } from '../core/shape.ts';
import type { GameLike } from './types.ts';

/** Smoke colours (Milestone 4 diegetic signals): white screens, green marks an LZ / MEDEVAC, red marks a CAS / artillery target. */
export const SmokeColor = { WHITE: 0, GREEN: 1, RED: 2 } as const;
const SMOKE_RGB = new Float32Array([0.8, 0.8, 0.78, 0.35, 0.78, 0.32, 0.86, 0.22, 0.2]);

/**
 * Smoke screens: a fixed pool of spheres that block AI line of sight and
 * emit visual smoke particles while active.
 */
export class SmokeField {
  readonly capacity = 24;
  readonly x = new Float32Array(24);
  readonly y = new Float32Array(24);
  readonly z = new Float32Array(24);
  readonly r = new Float32Array(24);
  readonly until = new Float32Array(24);
  readonly color = new Uint8Array(24);
  private next = 0;
  private emitTimer = 0;
  private puff = 0;

  constructor() {
    settle(this, ['puff']);
  }

  /** Deploys a cloud; returns its slot. */
  deploy(x: number, y: number, z: number, radius: number, duration: number, time: number, color = 0): number {
    // Reuse an expired slot first, else the oldest.
    let slot = -1;
    for (let i = 0; i < this.capacity; i++) if (this.until[i] < time) { slot = i; break; }
    if (slot < 0) { slot = this.next; this.next = (this.next + 1) % this.capacity; }
    this.x[slot] = x; this.y[slot] = y; this.z[slot] = z; this.r[slot] = radius; this.until[slot] = time + duration; this.color[slot] = color;
    return slot;
  }

  /** True when the segment a→b passes through an active cloud. */
  blocks(ax: number, ay: number, az: number, bx: number, by: number, bz: number, time: number): boolean {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len2 = dx * dx + dy * dy + dz * dz || 1e-6;
    for (let i = 0; i < this.capacity; i++) {
      if (this.until[i] < time) continue;
      // Clouds take a second to bloom and thin out in their last two seconds.
      const r = this.r[i] * Math.min(1, (this.until[i] - time) / 2);
      const px = this.x[i] - ax, py = this.y[i] - ay, pz = this.z[i] - az;
      let t = (px * dx + py * dy + pz * dz) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = ax + dx * t - this.x[i], cy = ay + dy * t - this.y[i], cz = az + dz * t - this.z[i];
      if (cx * cx + cy * cy + cz * cz < r * r) return true;
    }
    return false;
  }

  /** Emits particles for active clouds near the camera (fixed budget). */
  update(dt: number, time: number, game: GameLike): void {
    this.emitTimer -= dt;
    if (this.emitTimer > 0) return;
    this.emitTimer = 0.2;
    const cam = game.render.camera.position;
    for (let i = 0; i < this.capacity; i++) {
      if (this.until[i] < time) continue;
      const dx = this.x[i] - cam.x, dz = this.z[i] - cam.z;
      if (dx * dx + dz * dz > 400 * 400) continue;
      const r = this.r[i];
      for (let k = 0; k < 3; k++) {
        this.puff = (this.puff + 0.618034) % 1;
        const a = this.puff * Math.PI * 2, rr = r * (0.2 + 0.7 * ((this.puff * 7.13) % 1));
        const c = this.color[i] * 3, p = game.particles as any;
        if (p.smokeRGB) p.smokeRGB(this.x[i] + Math.cos(a) * rr, this.y[i] + 0.4, this.z[i] + Math.sin(a) * rr, r * 0.45, 0.7, SMOKE_RGB[c], SMOKE_RGB[c + 1], SMOKE_RGB[c + 2]);
        else p.smoke(this.x[i] + Math.cos(a) * rr, this.y[i] + 0.4, this.z[i] + Math.sin(a) * rr, r * 0.45, 0.7);
      }
    }
  }

  reset(): void { this.until.fill(0); }
}

/**
 * Milestone 5: coarse 8 m × 8 m smoke density grid (Uint8, 0..255) over the whole map, rasterised at 5 Hz from the
 * smoke screens (SmokeField, incl. 81 mm vehicle smoke), the explosion plumes still welling up and every burning
 * fire. Line-of-sight occlusion is three array lookups (¼, ½, ¾ of the way) instead of a 3D particle raycast.
 * Thermal sights see through it.
 */
export class SmokeDensityGrid {
  readonly cell = 8;
  readonly n: number;
  readonly half: number;
  /** Current (read) and staging (write) layers, swapped at each rasterisation. */
  private cur: Uint8Array;
  private next: Uint8Array;
  private acc = 0;
  readonly stats = { rasters: 0, stamps: 0, samples: 0, occluded: 0 };

  constructor(worldSize: number) {
    this.n = Math.ceil(worldSize / this.cell);
    this.half = worldSize / 2;
    this.cur = new Uint8Array(this.n * this.n);
    this.next = new Uint8Array(this.n * this.n);
  }

  /** Stamps a disc of density 0..1 into the staging layer (max-blend). */
  mark(x: number, z: number, r: number, density: number): void {
    const n = this.n, inv = 1 / this.cell, v = Math.max(0, Math.min(255, Math.round(density * 255)));
    if (v === 0) return;
    const c0x = Math.max(0, Math.floor((x - r + this.half) * inv)), c1x = Math.min(n - 1, Math.floor((x + r + this.half) * inv));
    const c0z = Math.max(0, Math.floor((z - r + this.half) * inv)), c1z = Math.min(n - 1, Math.floor((z + r + this.half) * inv));
    const r2 = (r + this.cell * 0.5) * (r + this.cell * 0.5);
    for (let cz = c0z; cz <= c1z; cz++) {
      const wz = -this.half + (cz + 0.5) * this.cell - z;
      for (let cx = c0x; cx <= c1x; cx++) {
        const wx = -this.half + (cx + 0.5) * this.cell - x;
        if (wx * wx + wz * wz > r2) continue;
        const i = cz * n + cx;
        if (this.next[i] < v) this.next[i] = v;
      }
    }
    this.stats.stamps++;
  }

  /** 5 Hz: stamps the screens and plumes, then publishes the staging layer. */
  update(dt: number, time: number, field: SmokeField, game: any): void {
    this.acc += dt;
    if (this.acc < 0.2) return;
    this.acc = 0;
    for (let i = 0; i < field.capacity; i++) {
      if (field.until[i] < time) continue;
      const k = Math.min(1, (field.until[i] - time) / 2);
      this.mark(field.x[i], field.z[i], field.r[i] * k, 0.95);
    }
    const ex = game && game.explosions;
    if (ex && ex.plumes) for (const p of ex.plumes) { const k = 1 - p.t / p.dur; if (k > 0.15) this.mark(p.x, p.z, 3 + p.s * 4, 0.6 * k); }
    const t = this.cur; this.cur = this.next; this.next = t; this.next.fill(0);
    this.stats.rasters++;
  }

  /** Density 0..1 at (x, z): one lookup. */
  sample(x: number, z: number): number {
    let cx = Math.floor((x + this.half) / this.cell), cz = Math.floor((z + this.half) / this.cell);
    if (cx < 0 || cz < 0 || cx >= this.n || cz >= this.n) return 0;
    this.stats.samples++;
    return this.cur[cz * this.n + cx] / 255;
  }

  /** Optical occlusion 0..1 between two ground points: the densest of three samples along the line. */
  lineOcclusion(ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax, dz = bz - az;
    const a = this.sample(ax + dx * 0.25, az + dz * 0.25), b = this.sample(ax + dx * 0.5, az + dz * 0.5), c = this.sample(ax + dx * 0.75, az + dz * 0.75);
    const m = a > b ? (a > c ? a : c) : (b > c ? b : c);
    if (m > 0.55) this.stats.occluded++;
    return m;
  }

  reset(): void { this.cur.fill(0); this.next.fill(0); }
}

/** Vehicle types whose sights see through smoke and darkness (thermal), until their OPTICS_RADAR is destroyed. */
export const THERMAL_TYPES = new Set(['mbt', 'ht', 'tank', 'ifv2', 'attackheli', 'gunship', 'heli', 'strikejet']);
