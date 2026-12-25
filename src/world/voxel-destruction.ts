/**
 * Milestone 5: full-distance voxel destruction (src/world/voxel-destruction.ts).
 *
 * Buildings, checkpoint structures and trench parapets stay low-poly boxes and cost nothing until struck. The first
 * real hit on a solid building part (wall, floor, roof, pillar) turns that part into sparse 0.40 m voxels in 16³
 * chunks (`Uint8Array(4096)`: bits 0–3 material, bits 4–7 integrity 0..15). Hits carve craters through it; a bounded
 * breadth-first support check (≤ 512 voxels per frame) drops whatever is no longer connected to its footing (upper
 * floors, watchtower decks); dirty chunks queue in a fixed `Int32Array(256)` ring and are re-meshed within the
 * quality tier's budget (0.20 / 0.30 / 0.35 ms per frame) by greedy meshing with baked corner AO into three LODs
 * (0.4 m / 0.8 m / 1.6 m) shown from the camera to the horizon, so damage never pops back to intact geometry.
 * Rapier colliders of a chunk are rebuilt as greedy boxes; floors.ts levels and the DynamicCoverGrid are told.
 * Chunks untouched for 30 s are compacted (coarser colliders, scratch released) for 45-minute battles.
 *
 * Also here: the three debris tiers (bouncing chunks → settled instanced rubble → cold vehicle wrecks), destructible
 * instanced trees (healthy → scorched → felled), and the WebGL context-loss rebuild of all of it.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { levelAt } from './mesh-lod.js';
import { buildingParts, K, SOLID } from './buildings.js';
// @ts-ignore (plain JS module)
import { bakeHulk, hulkMaterial } from '../entities/wreck-bake.js';
import { tierOf } from '../core/quality.js';
import { breaksAt, trunkGap } from '../systems/tree-motion.js';
// @ts-ignore (plain JS module)
import { LevelBatch } from '../systems/level-batch.js';
import { treeSpecies } from './prop-geometry.js';
import { hypot2 } from '../core/math.js';

/** How many of the newest hulks are drawn from the real model. */
const hulksKept = (game: any): number => { const n = tierOf(game).wrecks; return n >= 72 ? 16 : n >= 54 ? 10 : 6; };

export const VOXEL = 0.4;
export const CHUNK = 16;
const C3 = CHUNK * CHUNK * CHUNK;
const MAX_CHUNKS = 192;
export const DIRTY_RING = 256;
/** Voxel materials (bits 0–3). */
export const VMat = { EMPTY: 0, CONCRETE: 1, BRICK: 2, TIMBER: 3, STEEL: 4, EARTH: 5 } as const;
/** Integrity a full voxel starts with (bits 4–7) and how many damage points one integrity step is. */
const FULL = 15;

const idx = (x: number, y: number, z: number): number => x + CHUNK * (y + CHUNK * z);

export interface VoxChunk {
  id: number;
  b: any; part: any;
  /** Building-local min corner of the chunk and its size in voxels. */
  ox: number; oy: number; oz: number; nx: number; ny: number; nz: number;
  vox: Uint8Array;
  /** Which faces of the chunk rest on something (anchors for the support check): bit 0 bottom, bits 1–4 sides. */
  anchors: number;
  color: number;
  lastTouch: number;
  frozen: boolean;
  dirty: boolean;
  /** Its three versions in the shared batch (systems/level-batch.js). */
  drawn: any;
  colliders: any[];
  removed: number;
  /** Rebake stage (0 colliders, 1 LOD0, 2 LOD1, 3 LOD2). */
  stage: number;
}

/** Material of a building part from its building type and kind. */
function partMaterial(b: any, p: any): number {
  if (p.k === K.FLOOR || p.k === K.ROOF) return b.type === 'hangar' || b.type === 'warehouse' ? VMat.STEEL : VMat.CONCRETE;
  if (b.type === 'hangar' || b.type === 'warehouse' || b.type === 'bays') return VMat.STEEL;
  if (b.type === 'apartment' || b.type === 'office' || b.type === 'hq' || b.type === 'control' || b.type === 'bridge') return VMat.CONCRETE;
  return VMat.BRICK;
}
/** How hard each material is to carve (damage points per integrity step). */
const HARD = new Float32Array([1, 26, 18, 8, 40, 10]);

const _col = new THREE.Color();
/** The renderer's set-up for a material (without it the sun of every shadow cascade is added up). */
const lit = <T extends THREE.Material>(game: any, m: T): T => (game.render && game.render.setupMaterial ? game.render.setupMaterial(m) : m);
/** Mesher scratch (fixed; one chunk at a time). */
const OCC = new Uint8Array(C3);
const DIMS = [0, 0, 0];
const MASK = new Int8Array(CHUNK * CHUNK);
const XS = [0, 0, 0];
const QUAD = new Float32Array(12);
const ORDER_F = [0, 1, 2, 0, 2, 3], ORDER_B = [0, 2, 1, 0, 3, 2];
const MAX_V = 6 * 3 * C3;
const VPOS = new Float32Array(MAX_V * 3), VNRM = new Float32Array(MAX_V * 3), VCOL = new Float32Array(MAX_V * 3);

export class VoxelDestruction {
  game: any;
  readonly chunks: (VoxChunk | null)[] = new Array(MAX_CHUNKS).fill(null);
  private nextId = 0;
  /** Dirty-chunk ring (chunk slot ids). */
  readonly dirtyRing = new Int32Array(DIRTY_RING).fill(-1);
  private dHead = 0; private dTail = 0;
  /** Support BFS scratch (one job at a time, ≤ 512 voxels a frame). */
  private readonly bfsQ = new Int16Array(C3);
  private readonly bfsSeen = new Uint8Array(C3);
  private bfsChunk = -1; private bfsHead = 0; private bfsTail = 0;
  private readonly supportQueue: number[] = [];
  /** Broken walls and hulks, drawn together. */
  readonly batch: any;
  readonly debris: DebrisSystem;
  readonly trees: TreeDestruction;
  readonly wrecks: WreckRing;
  /** Recently collapsed wall voxels per side of the map (breach exposure): world x, z, time. */
  private readonly breachX = new Float32Array(32); private readonly breachZ = new Float32Array(32); private readonly breachT = new Float32Array(32).fill(-1e9);
  private breachHead = 0;
  private compactAcc = 0;
  private cpAcc = 0;
  readonly stats = { activated: 0, impacts: 0, carved: 0, collapsed: 0, rebakes: 0, rebakeMs: 0, maxRebakeMs: 0, colliders: 0, compacted: 0, buildingsRuined: 0, bfsSteps: 0, cpDisabled: 0, cpRestored: 0, contextRebuilds: 0 };

  constructor(game: any) {
    this.game = game;
    const scene = game.render && game.render.scene;
    // (room for the hulks kept in full, some 14 000 vertices each in all their versions, and the broken walls, with a
    // third over for the gaps between them; should a long battle fill it all the same, the oldest hulks become boxes)
    this.batch = scene ? new LevelBatch(game.render, hulkMaterial(game.render), 'voxels: walls and wrecks', (hulksKept(game) * 14000 + 100000) * 4 / 3 & ~255, true, () => !!this.wrecks && this.wrecks.simplify()) : null;
    this.debris = new DebrisSystem(game);
    this.trees = new TreeDestruction(game);
    this.wrecks = new WreckRing(game, this.batch);
    game.bus.on('building:state', (b: any) => this.dropBuilding(b));
    game.bus.on('prop:destroyed', (p: any) => this.onPropDestroyed(p));
    // Android APK / AAB: a lost WebGL context drops every GPU buffer; rebuild from the CPU-side data on restore.
    const canvas = game.render && game.render.renderer && game.render.renderer.domElement;
    if (canvas && canvas.addEventListener) {
      canvas.addEventListener('webglcontextlost', (e: Event) => { e.preventDefault(); this.contextLost = true; }, false);
      canvas.addEventListener('webglcontextrestored', () => this.onContextRestored(), false);
    }
  }
  contextLost = false;

  // ---------------------------------------------------------------- impacts

  /**
   * A hit on building `b` at world (hx, hy, hz) along (dx, dy, dz) with `dmg` damage points and an optional blast
   * radius (0 = a round). Voxelises the struck part on first contact, then carves.
   */
  impact(b: any, hx: number, hy: number, hz: number, dx: number, dy: number, dz: number, dmg: number, radius: number): void {
    if (!b || b.invulnerable || b.state >= 2 || dmg <= 2) return;
    this.stats.impacts++;
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    const wx = hx - b.x, wz = hz - b.z;
    const lx = wx * c - wz * s, ly = hy - b.y, lz = wx * s + wz * c;
    // Small arms only chip what is already voxelised; heavy rounds and blasts open new parts.
    const heavy = dmg >= 60 || radius >= 2;
    let part = this.partAt(b, lx, ly, lz, radius);
    if (!part) return;
    if (!b.voxParts || !b.voxParts.has(part)) {
      if (!heavy) return;
      if (!this.voxelise(b, part)) return;
    }
    const R = Math.max(VOXEL * 1.2, radius * 0.35 + (heavy ? 0.4 : 0));
    let removed = 0;
    for (const ch of this.chunks) if (ch && ch.b === b && ch.part === part) removed += this.carve(ch, lx, ly, lz, R, dmg);
    // Blasts reach neighbouring parts too.
    if (radius >= 3) for (const ch of this.chunks) if (ch && ch.b === b && ch.part !== part && this.near(ch, lx, ly, lz, R)) removed += this.carve(ch, lx, ly, lz, R * 0.7, dmg * 0.6);
    if (removed > 0) {
      this.stats.carved += removed;
      const mat = partMaterial(b, part);
      this.debris.spawn(hx, hy, hz, -dx * 3, 2 + Math.random() * 3, -dz * 3, Math.min(10, 1 + (removed / 4) | 0), mat);
      if (this.game.coverGrid) this.game.coverGrid.rubble(hx, hz, Math.min(0.7, 0.2 + removed * 0.01));
      this.breach(hx, hz);
      b.voxRev = (b.voxRev | 0) + 1;
    }
  }

  private near(ch: VoxChunk, x: number, y: number, z: number, r: number): boolean {
    const x1 = ch.ox + ch.nx * VOXEL, y1 = ch.oy + ch.ny * VOXEL, z1 = ch.oz + ch.nz * VOXEL;
    const qx = Math.max(ch.ox, Math.min(x, x1)), qy = Math.max(ch.oy, Math.min(y, y1)), qz = Math.max(ch.oz, Math.min(z, z1));
    return (qx - x) ** 2 + (qy - y) ** 2 + (qz - z) ** 2 < r * r;
  }

  /** Solid, upright part of `b` containing (or nearest within reach of) a building-local point. */
  private partAt(b: any, x: number, y: number, z: number, radius: number): any {
    const parts = buildingParts(b);
    let best = null, bd = 0.35 + radius * 0.3;
    for (const p of parts) {
      if (!SOLID.has(p.k) || p.k === K.RAMP || p.k === K.RUBBLE || p.rx || p.rz) continue;
      const qx = Math.max(p.x - p.hx, Math.min(x, p.x + p.hx)), qy = Math.max(p.y - p.hy, Math.min(y, p.y + p.hy)), qz = Math.max(p.z - p.hz, Math.min(z, p.z + p.hz));
      const d = Math.hypot(qx - x, qy - y, qz - z);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  /** Turns a part into voxel chunks (all of it, in 16³ pieces). */
  private voxelise(b: any, p: any): boolean {
    const nxT = Math.max(1, Math.round((p.hx * 2) / VOXEL)), nyT = Math.max(1, Math.round((p.hy * 2) / VOXEL)), nzT = Math.max(1, Math.round((p.hz * 2) / VOXEL));
    const cx = Math.ceil(nxT / CHUNK), cy = Math.ceil(nyT / CHUNK), cz = Math.ceil(nzT / CHUNK);
    let free = 0;
    for (const ch of this.chunks) if (!ch) free++;
    if (cx * cy * cz > free || cx * cy * cz > 24) return false;
    const mat = partMaterial(b, p), time = this.game.time;
    const x0 = p.x - nxT * VOXEL / 2, y0 = p.y - nyT * VOXEL / 2, z0 = p.z - nzT * VOXEL / 2;
    for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
      const slot = this.chunks.indexOf(null);
      const nx = Math.min(CHUNK, nxT - i * CHUNK), ny = Math.min(CHUNK, nyT - j * CHUNK), nz = Math.min(CHUNK, nzT - k * CHUNK);
      const vox = new Uint8Array(C3);
      const full = (FULL << 4) | mat;
      for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) vox[idx(x, y, z)] = full;
      // Anchors: walls and pillars stand on their bottom face; slabs hang from their edges; inner faces of a split
      // part lean on the neighbouring chunk.
      let anchors = 0;
      if (p.k === K.WALL || p.k === K.PILLAR) { if (j === 0) anchors |= 1; }
      else anchors |= (i === 0 ? 2 : 0) | (i === cx - 1 ? 4 : 0) | (k === 0 ? 8 : 0) | (k === cz - 1 ? 16 : 0);
      if (i > 0) anchors |= 2; if (i < cx - 1) anchors |= 4; if (k > 0) anchors |= 8; if (k < cz - 1) anchors |= 16; if (j > 0) anchors |= 1;
      const ch: VoxChunk = { id: this.nextId++, b, part: p, ox: x0 + i * CHUNK * VOXEL, oy: y0 + j * CHUNK * VOXEL, oz: z0 + k * CHUNK * VOXEL, nx, ny, nz,
        vox, anchors, color: p.c, lastTouch: time, frozen: false, dirty: false, drawn: null, colliders: [], removed: 0, stage: 0 };
      this.chunks[slot] = ch;
      this.markDirty(slot);
    }
    (b.voxParts || (b.voxParts = new Set())).add(p);
    b.voxSolid = (x: number, y: number, z: number) => this.solidAtWorld(b, x, y, z);
    this.stats.activated++;
    // The building's batch drops the part (it is drawn by its chunks now); its box collider goes.
    const G = this.game;
    if (G.structures && G.structures.rebuildColliders) G.structures.rebuildColliders(b);
    if (G.chunks) G.chunks.markBuildingDirty(b);
    return true;
  }

  /** Damages the voxels of chunk `ch` within r of a building-local point; returns how many were removed. */
  private carve(ch: VoxChunk, x: number, y: number, z: number, r: number, dmg: number): number {
    const v = ch.vox, inv = 1 / VOXEL;
    const i0 = Math.max(0, Math.floor((x - r - ch.ox) * inv)), i1 = Math.min(ch.nx - 1, Math.floor((x + r - ch.ox) * inv));
    const j0 = Math.max(0, Math.floor((y - r - ch.oy) * inv)), j1 = Math.min(ch.ny - 1, Math.floor((y + r - ch.oy) * inv));
    const k0 = Math.max(0, Math.floor((z - r - ch.oz) * inv)), k1 = Math.min(ch.nz - 1, Math.floor((z + r - ch.oz) * inv));
    let removed = 0, touched = false;
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const a = idx(i, j, k), cell = v[a];
      if (!cell) continue;
      const px = ch.ox + (i + 0.5) * VOXEL, py = ch.oy + (j + 0.5) * VOXEL, pz = ch.oz + (k + 0.5) * VOXEL;
      const d = Math.sqrt((px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2);
      if (d > r) continue;
      const mat = cell & 15, steps = Math.ceil(dmg * (1 - d / r) / HARD[mat]);
      if (steps <= 0) continue;
      touched = true;
      const integ = (cell >> 4) - steps;
      if (integ <= 0) { v[a] = 0; removed++; } else v[a] = (integ << 4) | mat;
    }
    if (touched) {
      ch.lastTouch = this.game.time; ch.frozen = false; ch.removed += removed; ch.stage = 0;
      const slot = this.chunks.indexOf(ch);
      this.markDirty(slot);
      if (removed > 0) this.supportQueue.push(slot);
    }
    return removed;
  }

  private markDirty(slot: number): void {
    const ch = this.chunks[slot];
    if (!ch || ch.dirty) return;
    ch.dirty = true;
    const n = (this.dTail + 1) % DIRTY_RING;
    if (n === this.dHead) return; // ring full: it will be picked up by the next pass over chunks
    this.dirtyRing[this.dTail] = slot; this.dTail = n;
  }

  private breach(x: number, z: number): void {
    const i = this.breachHead; this.breachHead = (i + 1) % 32;
    this.breachX[i] = x; this.breachZ[i] = z; this.breachT[i] = this.game.time;
  }

  /** 0..1 spike when a wall near (x, z) has just been holed (an unguarded line of sight opens): MLP input. */
  breachExposure(_team: number, x: number, z: number, time: number): number {
    let e = 0;
    for (let i = 0; i < 32; i++) {
      const age = time - this.breachT[i];
      if (age > 10) continue;
      const d2 = (this.breachX[i] - x) ** 2 + (this.breachZ[i] - z) ** 2;
      if (d2 < 30 * 30) e = Math.max(e, (1 - age / 10) * (1 - Math.sqrt(d2) / 30));
    }
    return e;
  }

  /** Is the world point inside solid voxels of b (true also for parts not voxelised)? */
  solidAtWorld(b: any, x: number, y: number, z: number): boolean {
    const c = Math.cos(b.rot), s = Math.sin(b.rot), wx = x - b.x, wz = z - b.z;
    const lx = wx * c - wz * s, ly = y - b.y, lz = wx * s + wz * c;
    for (const ch of this.chunks) {
      if (!ch || ch.b !== b) continue;
      const i = Math.floor((lx - ch.ox) / VOXEL), j = Math.floor((ly - ch.oy) / VOXEL), k = Math.floor((lz - ch.oz) / VOXEL);
      if (i < 0 || j < 0 || k < 0 || i >= ch.nx || j >= ch.ny || k >= ch.nz) continue;
      return ch.vox[idx(i, j, k)] !== 0;
    }
    return true;
  }

  // ---------------------------------------------------------------- per frame

  update(dt: number): void {
    const g = this.game, time = g.time;
    this.supportStep(512);
    // Rebake within the tier's budget (at least one chunk per frame so nothing waits for ever).
    const budget = tierOf(g).rebakeMs, t0 = performance.now();
    let n = 0;
    while (this.dHead !== this.dTail) {
      const slot = this.dirtyRing[this.dHead]; this.dHead = (this.dHead + 1) % DIRTY_RING;
      const ch = this.chunks[slot];
      if (!ch) continue;
      this.rebake(ch);
      n++;
      if (performance.now() - t0 > budget) break;
    }
    if (n) {
      const ms = performance.now() - t0;
      this.stats.rebakeMs += ms; this.stats.maxRebakeMs = Math.max(this.stats.maxRebakeMs, ms);
    }
    // 45-minute battles: idle chunks compact.
    this.compactAcc += dt;
    if (this.compactAcc > 2) {
      this.compactAcc = 0;
      for (const ch of this.chunks) if (ch && !ch.frozen && time - ch.lastTouch > 30) this.compact(ch);
    }
    // Engineers and sappers near a knocked-out checkpoint repair it (1 Hz, one engineer-second each).
    this.cpAcc += dt;
    if (this.cpAcc >= 1) {
      this.cpAcc = 0;
      const CP = g.fieldOps && g.fieldOps.cps;
      if (CP && CP.list) for (const cp of CP.list) {
        if (cp.dead || !cp.disabledFn || !cp.disabledFn.size) continue;
        let n = 0;
        for (const s of g.soldiers) if (s.alive && s.team === cp.team && !s.vehicle && (s.role === 3 || s.role === 4) && (s.pos.x - cp.x) ** 2 + (s.pos.z - cp.z) ** 2 < 30 * 30) n++;
        if (n) this.repairCheckpoint(cp, n);
      }
      // Engineers grade runway craters too (with or without the IMR-2): 10 engineer-seconds a crater.
      for (const rw of g.map.runways || []) {
        if (!rw.craters || !rw.craters.length) continue;
        const c = rw.craters[0];
        let n = 0;
        for (const s of g.soldiers) if (s.alive && !s.vehicle && s.role === 4 && (s.pos.x - c.x) ** 2 + (s.pos.z - c.z) ** 2 < 12 * 12) n++;
        if (n) { c.work = (c.work || 0) + n; if (c.work >= 10 && g.combat && g.combat.fillCrater) g.combat.fillCrater(rw, 0); }
      }
    }
    if (this.batch) this.batch.update(g.render.camera.position);
    this.debris.update(dt);
    this.trees.update(dt);
    this.wrecks.update(dt);
  }

  /** Bounded breadth-first support check: voxels no longer connected to an anchor collapse. */
  private supportStep(budget: number): void {
    while (budget > 0) {
      if (this.bfsChunk < 0) {
        if (!this.supportQueue.length) return;
        const slot = this.supportQueue.shift() as number;
        const ch = this.chunks[slot];
        if (!ch) continue;
        this.bfsChunk = slot; this.bfsHead = 0; this.bfsTail = 0; this.bfsSeen.fill(0);
        // Seed with every solid voxel on an anchored face.
        const a = ch.anchors;
        for (let k = 0; k < ch.nz; k++) for (let j = 0; j < ch.ny; j++) for (let i = 0; i < ch.nx; i++) {
          const on = ((a & 1) && j === 0) || ((a & 2) && i === 0) || ((a & 4) && i === ch.nx - 1) || ((a & 8) && k === 0) || ((a & 16) && k === ch.nz - 1);
          const id = idx(i, j, k);
          if (on && ch.vox[id]) { this.bfsSeen[id] = 1; this.bfsQ[this.bfsTail++] = id; }
        }
      }
      const ch = this.chunks[this.bfsChunk];
      if (!ch) { this.bfsChunk = -1; continue; }
      while (this.bfsHead < this.bfsTail && budget > 0) {
        const id = this.bfsQ[this.bfsHead++];
        budget--; this.stats.bfsSteps++;
        const x = id % CHUNK, y = ((id / CHUNK) | 0) % CHUNK, z = (id / (CHUNK * CHUNK)) | 0;
        if (x > 0) this.visit(ch, idx(x - 1, y, z)); if (x < ch.nx - 1) this.visit(ch, idx(x + 1, y, z));
        if (y > 0) this.visit(ch, idx(x, y - 1, z)); if (y < ch.ny - 1) this.visit(ch, idx(x, y + 1, z));
        if (z > 0) this.visit(ch, idx(x, y, z - 1)); if (z < ch.nz - 1) this.visit(ch, idx(x, y, z + 1));
      }
      if (this.bfsHead >= this.bfsTail) {
        // Done: everything solid and unseen falls.
        let fell = 0, sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < ch.nz; k++) for (let j = 0; j < ch.ny; j++) for (let i = 0; i < ch.nx; i++) {
          const id = idx(i, j, k);
          if (ch.vox[id] && !this.bfsSeen[id]) { ch.vox[id] = 0; fell++; sx += i; sy += j; sz += k; }
        }
        if (fell) {
          this.stats.collapsed += fell;
          const b = ch.b, c = Math.cos(b.rot), s = Math.sin(b.rot);
          const lx = ch.ox + (sx / fell + 0.5) * VOXEL, ly = ch.oy + (sy / fell + 0.5) * VOXEL, lz = ch.oz + (sz / fell + 0.5) * VOXEL;
          const wx = b.x + lx * c + lz * s, wz = b.z - lx * s + lz * c;
          this.debris.spawn(wx, b.y + ly, wz, 0, 0.5, 0, Math.min(16, 2 + (fell / 6) | 0), partMaterial(b, ch.part));
          if (this.game.coverGrid) this.game.coverGrid.rubble(wx, wz, 0.7);
          this.game.bus.emit('sound', 'explosion', wx, b.y + ly, wz);
          this.markDirty(this.bfsChunk);
          b.voxRev = (b.voxRev | 0) + 1;
          this.checkBuilding(b);
        }
        this.bfsChunk = -1;
      }
    }
  }
  private visit(ch: VoxChunk, id: number): void {
    if (this.bfsSeen[id] || !ch.vox[id]) return;
    this.bfsSeen[id] = 1; this.bfsQ[this.bfsTail++] = id;
  }

  /** A building whose voxelised walls have lost most of their mass collapses to its ruined state. */
  private checkBuilding(b: any): void {
    let tot = 0, gone = 0;
    for (const ch of this.chunks) if (ch && ch.b === b && (ch.part.k === K.WALL || ch.part.k === K.PILLAR)) { tot += ch.nx * ch.ny * ch.nz; gone += ch.removed; }
    let walls = 0;
    for (const p of buildingParts(b)) if (p.k === K.WALL || p.k === K.PILLAR) walls += (p.hx * p.hy * p.hz * 8) / (VOXEL ** 3);
    if (walls > 0 && gone > walls * 0.35 && this.game.structures) { this.stats.buildingsRuined++; this.game.structures.damage(b, b.maxHp * 2); }
  }

  /** The building changed damage state (predefined damaged / ruined geometry takes over): its voxels go. */
  dropBuilding(b: any): void {
    for (let i = 0; i < MAX_CHUNKS; i++) { const ch = this.chunks[i]; if (ch && ch.b === b) this.free(i); }
    if (b.voxParts) b.voxParts.clear();
    b.voxRev = (b.voxRev | 0) + 1;
  }

  private free(slot: number): void {
    const ch = this.chunks[slot];
    if (!ch) return;
    if (this.batch) this.batch.remove(ch.drawn);
    this.removeColliders(ch);
    this.chunks[slot] = null;
  }

  private compact(ch: VoxChunk): void {
    ch.frozen = true;
    this.stats.compacted++;
    // Coarser physics (0.8 m boxes) for a chunk nobody is shooting at any more.
    this.removeColliders(ch);
    this.buildColliders(ch, 2);
  }

  // ---------------------------------------------------------------- meshing

  /**
   * Re-meshes a chunk in stages (one per call, so a single rebake never blows the frame budget): colliders and
   * LOD0 first — what is close is right at once — then LOD1, then LOD2.
   */
  private rebake(ch: VoxChunk): void {
    this.stats.rebakes++;
    const stage = ch.stage | 0;
    ch.dirty = false;
    if (stage === 0) {
      // Physics first: what you can shoot through and hide behind is right at once.
      this.removeColliders(ch);
      this.buildColliders(ch, ch.frozen ? 2 : 1);
      if (!this.batch) { ch.stage = 0; return; }
      ch.stage = 1; this.markDirtyStage(ch); return;
    }
    if (!this.batch) { ch.stage = 0; return; }
    const L = stage - 1;
    if (!ch.drawn) ch.drawn = this.batch.add(ch.b.x, ch.b.z, tierOf(this.game).lod);
    this.batch.set(ch.drawn, L, this.greedy(ch, 1 << L));
    ch.stage = stage + 1;
    if (ch.stage >= 4) { ch.stage = 0; return; }
    this.markDirtyStage(ch);
  }

  private markDirtyStage(ch: VoxChunk): void {
    const slot = this.chunks.indexOf(ch);
    if (slot < 0) return;
    ch.dirty = true;
    const n = (this.dTail + 1) % DIRTY_RING;
    if (n === this.dHead) return;
    this.dirtyRing[this.dTail] = slot; this.dTail = n;
  }

  /** Solid at a (possibly coarse) cell: majority of the step³ block. */
  private solidS(ch: VoxChunk, x: number, y: number, z: number, step: number): boolean {
    if (step === 1) return x >= 0 && y >= 0 && z >= 0 && x < ch.nx && y < ch.ny && z < ch.nz && ch.vox[idx(x, y, z)] !== 0;
    let n = 0, tot = 0;
    for (let k = 0; k < step; k++) for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) {
      const X = x * step + i, Y = y * step + j, Z = z * step + k;
      if (X < 0 || Y < 0 || Z < 0 || X >= ch.nx || Y >= ch.ny || Z >= ch.nz) continue;
      tot++; if (ch.vox[idx(X, Y, Z)]) n++;
    }
    return tot > 0 && n * 2 >= tot;
  }

  /** Occupancy of a chunk at cell size `step` (majority of each step³ block) into OCC; returns [nx, ny, nz]. */
  private occupancy(ch: VoxChunk, step: number): void {
    const nx = Math.ceil(ch.nx / step), ny = Math.ceil(ch.ny / step), nz = Math.ceil(ch.nz / step);
    DIMS[0] = nx; DIMS[1] = ny; DIMS[2] = nz;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) OCC[i + nx * (j + ny * k)] = this.solidS(ch, i, j, k, step) ? 1 : 0;
  }

  /**
   * Greedy mesh of a chunk at cell size `step` voxels, with per-corner ambient occlusion baked into the vertex
   * colours (a corner hemmed in by solid neighbours is darker). Non-indexed BufferGeometry in world space.
   * Works on a precomputed occupancy grid and fixed scratch (no per-quad allocation).
   */
  private greedy(ch: VoxChunk, step: number): THREE.BufferGeometry {
    this.occupancy(ch, step);
    const nx = DIMS[0], ny = DIMS[1], nz = DIMS[2], size = VOXEL * step;
    const occ = (a: number, b: number, c: number): number => (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz ? 0 : OCC[a + nx * (b + ny * c)]);
    let nv = 0;
    _col.setHex(ch.color);
    const br = _col.r, bg = _col.g, bb = _col.b, B = ch.b, cs = Math.cos(B.rot), sn = Math.sin(B.rot);
    const X = XS;
    const push = (px: number, py: number, pz: number, d: number, c: number, u: number, v: number) => {
      if (nv >= MAX_V) return;
      const o = nv * 3;
      const lx = ch.ox + px * size, lz = ch.oz + pz * size, mx = d === 0 ? c : 0, mz = d === 2 ? c : 0;
      VPOS[o] = B.x + lx * cs + lz * sn; VPOS[o + 1] = B.y + ch.oy + py * size; VPOS[o + 2] = B.z - lx * sn + lz * cs;
      VNRM[o] = mx * cs + mz * sn; VNRM[o + 1] = d === 1 ? c : 0; VNRM[o + 2] = mz * cs - mx * sn;
      // Corner AO: solid cells around the corner on the open side darken it.
      X[0] = px; X[1] = py; X[2] = pz; if (c < 0) X[d] -= 1;
      let n = 0;
      for (let a = -1; a <= 0; a++) for (let b = -1; b <= 0; b++) { const s0 = X[u], s1 = X[v]; X[u] += a; X[v] += b; n += occ(X[0], X[1], X[2]); X[u] = s0; X[v] = s1; }
      const ao = 1 - 0.12 * Math.max(0, n - 1), shade = d === 1 ? (c > 0 ? 1 : 0.6) : d === 0 ? 0.85 : 0.75, k = ao * shade;
      VCOL[o] = br * k; VCOL[o + 1] = bg * k; VCOL[o + 2] = bb * k;
      nv++;
    };
    const dims = DIMS;
    for (let d = 0; d < 3; d++) {
      const u = (d + 1) % 3, v = (d + 2) % 3, du = dims[u], dv = dims[v], dd = dims[d];
      for (let s = -1; s < dd; s++) {
        let n = 0;
        for (let j = 0; j < dv; j++) for (let i = 0; i < du; i++, n++) {
          X[d] = s; X[u] = i; X[v] = j;
          const a = s >= 0 ? occ(X[0], X[1], X[2]) : 0;
          X[d] = s + 1;
          const b = s < dd - 1 ? occ(X[0], X[1], X[2]) : 0;
          MASK[n] = a === b ? 0 : a ? 1 : -1;
        }
        const sl = s + 1;
        n = 0;
        for (let j = 0; j < dv; j++) for (let i = 0; i < du;) {
          const c = MASK[n];
          if (!c) { i++; n++; continue; }
          let w = 1;
          while (i + w < du && MASK[n + w] === c) w++;
          let h = 1, done = false;
          while (j + h < dv && !done) { for (let k = 0; k < w; k++) if (MASK[n + k + h * du] !== c) { done = true; break; } if (!done) h++; }
          // Quad corners (d, u, v) → (x, y, z).
          const cx = (dD: number, uU: number, vV: number, idxA: number) => { X[d] = dD; X[u] = uU; X[v] = vV; return X[idxA]; };
          const P = QUAD;
          const set = (k: number, uU: number, vV: number) => { P[k * 3] = cx(sl, uU, vV, 0); P[k * 3 + 1] = cx(sl, uU, vV, 1); P[k * 3 + 2] = cx(sl, uU, vV, 2); };
          set(0, i, j); set(1, i + w, j); set(2, i + w, j + h); set(3, i, j + h);
          const order = c > 0 ? ORDER_F : ORDER_B;
          for (let t = 0; t < 6; t++) { const q = order[t] * 3; push(P[q], P[q + 1], P[q + 2], d, c, u, v); }
          for (let l = 0; l < h; l++) for (let k = 0; k < w; k++) MASK[n + k + l * du] = 0;
          i += w; n += w;
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(VPOS.slice(0, nv * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(VNRM.slice(0, nv * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(VCOL.slice(0, nv * 3), 3));
    geo.computeBoundingSphere();
    return geo;
  }

  // ---------------------------------------------------------------- colliders

  /** Greedy box decomposition of the solid voxels (cell size `step`), as fixed cuboid colliders tagged 'building'. */
  private buildColliders(ch: VoxChunk, step: number): void {
    const ph = this.game.physics;
    if (!ph || !ph.R) return;
    const R = ph.R, b = ch.b;
    const nx = Math.ceil(ch.nx / step), ny = Math.ceil(ch.ny / step), nz = Math.ceil(ch.nz / step);
    const used = new Uint8Array(nx * ny * nz);
    const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
    const c = Math.cos(b.rot), s = Math.sin(b.rot), qy = Math.sin(b.rot / 2), qw = Math.cos(b.rot / 2), size = VOXEL * step;
    let boxes = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (used[at(i, j, k)] || !this.solidS(ch, i, j, k, step)) continue;
      let w = 1; while (i + w < nx && !used[at(i + w, j, k)] && this.solidS(ch, i + w, j, k, step)) w++;
      let d = 1, ok = true;
      while (k + d < nz && ok) { for (let a = 0; a < w; a++) if (used[at(i + a, j, k + d)] || !this.solidS(ch, i + a, j, k + d, step)) { ok = false; break; } if (ok) d++; }
      let h = 1; ok = true;
      while (j + h < ny && ok) { for (let e = 0; e < d && ok; e++) for (let a = 0; a < w; a++) if (used[at(i + a, j + h, k + e)] || !this.solidS(ch, i + a, j + h, k + e, step)) { ok = false; break; } if (ok) h++; }
      for (let e = 0; e < d; e++) for (let f = 0; f < h; f++) for (let a = 0; a < w; a++) used[at(i + a, j + f, k + e)] = 1;
      const lx = ch.ox + (i + w / 2) * size, ly = ch.oy + (j + h / 2) * size, lz = ch.oz + (k + d / 2) * size;
      const desc = R.ColliderDesc.cuboid(w * size / 2, h * size / 2, d * size / 2)
        .setTranslation(b.x + lx * c + lz * s, b.y + ly, b.z - lx * s + lz * c)
        .setRotation({ x: 0, y: qy, z: 0, w: qw })
        .setCollisionGroups(ph.worldGroups !== undefined ? ph.worldGroups : 0xffff0001);
      const col = ph.world.createCollider(desc);
      ph.userData.set(col.handle, { kind: 'building', ref: b });
      ch.colliders.push(col);
      boxes++;
      if (boxes > 160) return; // pathological: keep it bounded
    }
    this.stats.colliders += boxes;
  }

  private removeColliders(ch: VoxChunk): void {
    const ph = this.game.physics;
    if (!ph) { ch.colliders.length = 0; return; }
    for (const col of ch.colliders) { ph.userData.delete(col.handle); ph.world.removeCollider(col, false); }
    ch.colliders.length = 0;
  }

  // ---------------------------------------------------------------- checkpoints

  /**
   * A destroyed checkpoint asset switches its function off (MEDICAL_CENTER, SUPPLY_DEPOT, COMMUNICATION, defensive
   * fire) until engineers / sappers repair it (checkpoints.js reads `cp.disabled`).
   */
  onPropDestroyed(p: any): void {
    if (!p) return;
    this.trees.onPropGone(p);
    const CP = this.game.fieldOps && this.game.fieldOps.cps;
    if (!CP || !CP.list) return;
    for (const cp of CP.list) {
      if (cp.dead || (cp.x - p.x) ** 2 + (cp.z - p.z) ** 2 > 40 * 40) continue;
      cp.disabled = (cp.disabled || 0) + 1;
      this.stats.cpDisabled++;
    }
  }

  /** Checkpoint asset struck by a blast at (x, z) within r: the nearest functional asset is knocked out. */
  checkpointBlast(x: number, z: number, r: number, dmg: number): void {
    const CP = this.game.fieldOps && this.game.fieldOps.cps;
    if (!CP || !CP.list || dmg < 150) return;
    for (const cp of CP.list) {
      if (cp.dead) continue;
      const tx = cp.tent ? cp.tent.x : cp.x, tz = cp.tent ? cp.tent.z : cp.z;
      if ((tx - x) ** 2 + (tz - z) ** 2 > (r + 4) ** 2) continue;
      if (!cp.disabledFn) cp.disabledFn = new Set();
      const fn = cp.primaryFn;
      if (!cp.disabledFn.has(fn)) {
        cp.disabledFn.add(fn); this.stats.cpDisabled++; this.game.bus.emit('checkpoint:disabled', cp, fn);
        // SUPPLY_DEPOT: its supply zone goes offline (nobody can draw from it) until repaired.
        if (cp.loc) cp.loc.offline = true;
      }
    }
  }

  /** Engineers / sappers restore a checkpoint's knocked-out function (engineer-seconds of work). */
  repairCheckpoint(cp: any, amount: number): boolean {
    if (!cp.disabledFn || !cp.disabledFn.size) return false;
    cp.cpRepair = (cp.cpRepair || 0) + amount;
    if (cp.cpRepair < 30) return false;
    cp.cpRepair = 0; cp.disabledFn.clear(); cp.disabled = 0; this.stats.cpRestored++;
    if (cp.loc) cp.loc.offline = false;
    return true;
  }

  // ---------------------------------------------------------------- WebGL context

  onContextRestored(): void {
    this.contextLost = false;
    this.stats.contextRebuilds++;
    for (let i = 0; i < MAX_CHUNKS; i++) if (this.chunks[i]) { const ch = this.chunks[i] as VoxChunk; ch.dirty = false; ch.stage = 0; this.markDirty(i); }
    this.debris.rebuild();
    this.trees.rebuild();
    this.wrecks.rebuild();
    const F = this.game.fires;
    if (F && F.rebuild) F.rebuild();
    const C = this.game.chunks;
    if (C && C._dirty && C.chunks) for (let i = 0; i < C.chunks.length; i++) if (C.chunks[i]) C._dirty.add(C.chunks[i]);
  }

  activeChunks(): number { let n = 0; for (const c of this.chunks) if (c) n++; return n; }
}

// ================================================================= debris (three tiers)

/**
 * Tier 1: dynamic chunks (40 / 80 / 120 by tier) flying on parabolic arcs with a bounce for 0.8–3.5 s.
 * Tier 2: settled chunks become static instances in four shared ring buffers (concrete / brick, timber, steel,
 * sandbags / earth), 1,000 / 2,000 / 3,000 in all; off-screen impacts write straight into tier 2.
 */
/** Puts instance `i` of a pool in place: only its own 64 bytes are sent, and the pool draws no further than its last one. */
function show(im: THREE.InstancedMesh, i: number, m: THREE.Matrix4): void {
  im.setMatrixAt(i, m);
  im.instanceMatrix.addUpdateRange(i * 16, 16); im.instanceMatrix.needsUpdate = true;
  if (i >= im.count) im.count = i + 1;
  im.visible = true;
}

export class DebrisSystem {
  game: any;
  readonly cap: number;
  readonly px: Float32Array; readonly py: Float32Array; readonly pz: Float32Array;
  readonly vx: Float32Array; readonly vy: Float32Array; readonly vz: Float32Array;
  readonly life: Float32Array; readonly mat: Uint8Array; readonly scale: Float32Array;
  private next = 0;
  readonly dyn: THREE.InstancedMesh | null;
  readonly settled: THREE.InstancedMesh[] = [];
  private readonly settledNext = new Int32Array(4);
  readonly settledCap: number;
  readonly stats = { spawned: 0, settled: 0, direct: 0 };
  private readonly m = new THREE.Matrix4(); private readonly q = new THREE.Quaternion(); private readonly e = new THREE.Euler(); private readonly s = new THREE.Vector3(); private readonly p = new THREE.Vector3();

  constructor(game: any) {
    this.game = game;
    const T = tierOf(game);
    this.cap = T.debrisDynamic;
    this.settledCap = Math.floor(T.debrisStatic / 4);
    this.px = new Float32Array(this.cap); this.py = new Float32Array(this.cap); this.pz = new Float32Array(this.cap);
    this.vx = new Float32Array(this.cap); this.vy = new Float32Array(this.cap); this.vz = new Float32Array(this.cap);
    this.life = new Float32Array(this.cap); this.mat = new Uint8Array(this.cap); this.scale = new Float32Array(this.cap);
    const scene = game.render && game.render.scene;
    if (scene) {
      const geo = new THREE.BoxGeometry(1, 0.7, 0.85);
      this.dyn = new THREE.InstancedMesh(geo, lit(game, new THREE.MeshLambertMaterial({ color: 0x8a8378 })), this.cap);
      this.dyn.count = 0; this.dyn.visible = false; this.dyn.frustumCulled = false;
      for (let i = 0; i < this.cap; i++) this.dyn.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      scene.add(this.dyn);
      const colors = [0x8d877c, 0x6b5136, 0x5c6066, 0x7a6a4a];
      for (let k = 0; k < 4; k++) {
        const im = new THREE.InstancedMesh(geo, lit(game, new THREE.MeshLambertMaterial({ color: colors[k] })), this.settledCap);
        im.count = 0; im.visible = false; im.frustumCulled = false;
        for (let i = 0; i < this.settledCap; i++) im.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        scene.add(im);
        this.settled.push(im);
      }
    } else this.dyn = null;
  }

  private slotOf(mat: number): number { return mat === 3 ? 1 : mat === 4 ? 2 : mat === 5 ? 3 : 0; }

  /** Throws `n` chunks of `mat` from (x, y, z) with a base velocity. Far from the camera they settle at once. */
  spawn(x: number, y: number, z: number, bvx: number, bvy: number, bvz: number, n: number, mat: number): void {
    const cam = this.game.render && this.game.render.camera ? this.game.render.camera.position : null;
    const far = cam ? (cam.x - x) ** 2 + (cam.z - z) ** 2 > 250 * 250 : true;
    for (let k = 0; k < n; k++) {
      const sc = 0.15 + Math.random() * 0.35;
      if (far) { this.settle(x + (Math.random() - 0.5) * 3, z + (Math.random() - 0.5) * 3, sc, mat); this.stats.direct++; continue; }
      const i = this.next; this.next = (i + 1) % this.cap;
      if (this.life[i] > 0) this.settle(this.px[i], this.pz[i], this.scale[i], this.mat[i]);
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.vx[i] = bvx + (Math.random() - 0.5) * 6; this.vy[i] = bvy + Math.random() * 5; this.vz[i] = bvz + (Math.random() - 0.5) * 6;
      this.life[i] = 0.8 + Math.random() * 2.7; this.mat[i] = mat; this.scale[i] = sc;
      this.stats.spawned++;
    }
  }

  private settle(x: number, z: number, sc: number, mat: number): void {
    const k = this.slotOf(mat), im = this.settled[k];
    this.stats.settled++;
    if (!im) return;
    const i = this.settledNext[k]; this.settledNext[k] = (i + 1) % this.settledCap;
    const y = this.game.map.terrain.height(x, z);
    this.e.set(Math.random() * 0.6, Math.random() * 6.28, Math.random() * 0.6);
    this.m.compose(this.p.set(x, y + sc * 0.25, z), this.q.setFromEuler(this.e), this.s.set(sc, sc, sc));
    show(im, i, this.m);
  }

  update(dt: number): void {
    if (!this.dyn) return;
    const T = this.game.map.terrain;
    let any = false, n = 0;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      any = true; n = i + 1;
      this.life[i] -= dt;
      this.vy[i] -= 9.8 * dt;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      const gy = T.height(this.px[i], this.pz[i]);
      if (this.py[i] < gy + 0.1) { this.py[i] = gy + 0.1; this.vy[i] = Math.abs(this.vy[i]) * 0.35; this.vx[i] *= 0.6; this.vz[i] *= 0.6; }
      if (this.life[i] <= 0) { this.settle(this.px[i], this.pz[i], this.scale[i], this.mat[i]); this.dyn.setMatrixAt(i, this.m.makeScale(0, 0, 0)); continue; }
      const sc = this.scale[i];
      this.e.set(this.life[i] * 5, this.life[i] * 3, 0);
      this.m.compose(this.p.set(this.px[i], this.py[i], this.pz[i]), this.q.setFromEuler(this.e), this.s.set(sc, sc, sc));
      this.dyn.setMatrixAt(i, this.m);
    }
    if (any) this.dyn.instanceMatrix.needsUpdate = true;
    if (this.dyn.count !== n) { this.dyn.count = n; this.dyn.visible = n > 0; }
  }

  rebuild(): void {
    if (this.dyn) this.dyn.instanceMatrix.needsUpdate = true;
    for (const im of this.settled) im.instanceMatrix.needsUpdate = true;
  }
}

// ================================================================= destructible trees

/**
 * Trees and brush as a lightweight state array (HEALTHY → SCORCHED / FELLED), zero octree cost. Heavy HE,
 * thermobaric blasts, tank hulls driving through and IMR-2 blades knock trees down: the trunk's collider goes, the
 * crown no longer conceals (foliage field), and a fallen log (prone cover 0.55) lies in the DynamicCoverGrid.
 */
const LOG_COLORS = [0x4f3d2c, 0x5a4634, 0xb4ab99].map((h) => new THREE.Color(h));
const KIND_OF: Record<string, number> = { tree: 0, oak: 1, birch: 2 };
type Fall = { kind: string; momentum: number; power: number };
const _how: Fall = { kind: 'edge', momentum: 0, power: 1 }, _over: Fall = { kind: 'edge', momentum: 0, power: 1 };
/** Damage under which a charge is a small one; the strength (kg m/s) of a trunk thin enough for it. */
const SMALL_CHARGE = 235, THIN = 30000;
/** Less momentum (kg m/s) than this snaps no tree at all. */
const SNAP_MIN = 6000;
/** The vehicle is moving off from the tree it stood against (that one springs back; it is not run over). */
const leaves = (v: any, p: any): boolean => v.vel.x * (p.x - v.pos.x) + v.vel.z * (p.z - v.pos.z) < -Math.hypot(p.x - v.pos.x, p.z - v.pos.z);
/** The way vehicle `v` pushes tree `p` over: on along its own way, a little off to the side it was struck on. */
function away(v: any, p: any): number {
  const dx = p.x - v.pos.x, dz = p.z - v.pos.z, d = Math.hypot(dx, dz) || 1, s = dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw) < 0 ? -1 : 1;
  return Math.atan2(Math.sin(v.yaw) * s + dx / d * 0.45, Math.cos(v.yaw) * s + dz / d * 0.45);
}
export const TreeState = { HEALTHY: 0, SCORCHED: 1, FELLED: 2 } as const;
export class TreeDestruction {
  game: any;
  readonly logs: THREE.InstancedMesh | null;
  private logNext = 0;
  readonly cap = 512;
  readonly stats = { felled: 0, scorched: 0, byVehicle: 0 };
  private acc = 0;
  private readonly m = new THREE.Matrix4(); private readonly q = new THREE.Quaternion(); private readonly e = new THREE.Euler(); private readonly s = new THREE.Vector3(); private readonly p = new THREE.Vector3();
  private readonly felledList: any[] = [];
  private _near: Set<any> | null = null;

  constructor(game: any) {
    this.game = game;
    const scene = game.render && game.render.scene;
    if (scene) {
      const geo = new THREE.CylinderGeometry(0.62, 1, 1, 6);
      this.logs = new THREE.InstancedMesh(geo, lit(game, new THREE.MeshLambertMaterial()), this.cap);
      this.logs.setColorAt(0, LOG_COLORS[0] as THREE.Color);
      this.logs.count = 0; this.logs.visible = false; this.logs.frustumCulled = false;
      for (let i = 0; i < this.cap; i++) this.logs.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      scene.add(this.logs);
    } else this.logs = null;
  }

  /**
   * Blast at (x, z): heavy HE / thermobaric (radius ≥ 6) fells trees within 0.5 R and scorches out to R. A small charge
   * (a grenade, a mine) snaps only a thin trunk it lies right beside. `y`: how high up it went off.
   */
  blast(x: number, z: number, radius: number, incendiary: number, damage = 400, y = -1e9): void {
    const small = damage < SMALL_CHARGE;
    if (radius < (small ? 4 : 6) || y - this.game.map.terrain.height(x, z) > radius * 0.5 + 4) return;
    const P = this.game.physics;
    if (!P || !P.propsNear) return;
    // (the hash is asked a little way off too: a trunk just over a cell's edge stands as close as any)
    const list = this._near || (this._near = new Set());
    list.clear();
    for (let i = 0; i < 9; i++) for (const p of P.propsNear(x + (i % 3 - 1) * radius * 0.5, z + ((i / 3 | 0) - 1) * radius * 0.5)) list.add(p);
    for (const p of list) {
      if (p.type !== 'tree' || p.felled) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (small ? d < 1 + radius * 0.2 && breaksAt(p) < THIN : d < radius * 0.5) {
        // (close: shorn off and thrown; further out it only cracks at the foot and goes over)
        _how.kind = d < Math.max(radius * 0.3, 2.2) ? 'blast' : 'edge'; _how.power = radius / 9; _how.momentum = 0;
        this.fell(p, Math.atan2(p.x - x, p.z - z), _how);
      }
      else if (d < radius && !p.scorched && incendiary > 0.3) { p.scorched = true; this.stats.scorched++; this.dirty(p); }
    }
  }

  /** Tree `p` falls towards `yaw`; `how` it was brought down shapes the fall (systems/tree-motion.js). */
  fell(p: any, yaw: number, how: Fall | null = null): void {
    if (p.felled) return;
    p.felled = true;
    this.stats.felled++;
    const G = this.game;
    if (G.physics && G.physics.removeProp) G.physics.removeProp(p);
    const sc = p.scale || 1, len = 7 * sc;
    const M = G.chunks && G.chunks.treeMotion;
    if (!M || !M.fall(p, yaw, how || _over)) {
      // nobody near enough to see it go: the log lies there at once, along the slope
      const T = G.map.terrain, y = T.height(p.x, p.z), y1 = T.height(p.x + Math.sin(yaw) * len, p.z + Math.cos(yaw) * len);
      this.log(p.x, y + 0.28 * sc, p.z, yaw, Math.PI / 2 - Math.atan2(y1 - y, len), len, 0.3 * sc, KIND_OF[treeSpecies(p.id)] || 0);
    }
    this.felledList.push(p);
    // No crown overhead any more; a log to lie behind.
    const ai = G.ai;
    if (ai && ai.foliage && ai.foliage.clearAt) ai.foliage.clearAt(p.x, p.z, 3 * sc);
    if (G.coverGrid) G.coverGrid.felled(p.x + Math.sin(yaw) * len * 0.5, p.z + Math.cos(yaw) * len * 0.5);
  }

  /** A bare log from (x, y, z), `th` from the upright towards `yaw`. */
  log(x: number, y: number, z: number, yaw: number, th: number, len: number, r: number, kind: number): void {
    if (!this.logs) return;
    const i = this.logNext; this.logNext = (i + 1) % this.cap;
    const s = Math.sin(th) * len * 0.5, c = Math.cos(th) * len * 0.5;
    this.q.setFromAxisAngle(this.p.set(Math.cos(yaw), 0, -Math.sin(yaw)), th);
    this.m.compose(this.p.set(x + Math.sin(yaw) * s, y + c, z + Math.cos(yaw) * s), this.q, this.s.set(r, len, r));
    this.logs.setColorAt(i, LOG_COLORS[kind] as THREE.Color);
    const col = this.logs.instanceColor as THREE.InstancedBufferAttribute;
    col.addUpdateRange(i * 3, 3); col.needsUpdate = true;
    show(this.logs, i, this.m);
  }

  /** A burnt tree's leaves turn black where it stands. */
  private dirty(p: any): void { const C = this.game.chunks; if (C && C.trees) C.trees.touch(p); }

  onPropGone(p: any): void { if (p && p.type === 'tree' && !p.felled) this.fell(p, Math.random() * 6.28); }

  /** Tank hulls and IMR-2 blades push trees over, lighter vehicles only what their speed can snap (4 Hz). */
  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.25) return;
    this.acc = 0;
    const G = this.game, P = G.physics;
    if (!P || !P.propsNear) return;
    for (let i = 0, vs = G.vehicles.list; i < vs.length; i++) { const v = vs[i];
      if (!v.alive) continue;
      // Aircraft low over the trees (landing, hovering, taxiing): any trunk under the airframe's footprint goes
      // down, so a helicopter settling into a clearing is never hung up on a tree collider.
      if (v.isAircraft) {
        if (!(v.altitude < 14)) continue;
        const h = v.def.half, sy = Math.sin(v.yaw), cy = Math.cos(v.yaw), reach = hypot2(h[0], h[2]) + 1.5;
        // (the airframe can span several hash cells: sample its corners and centre)
        const seen = this._near || (this._near = new Set());
        seen.clear();
        for (let c = 0; c < 5; c++) for (let j = 0, ps = P.propsNear(v.pos.x + (c === 0 ? 0 : c < 3 ? reach : -reach), v.pos.z + (c === 0 ? 0 : c & 1 ? reach : -reach)); j < ps.length; j++) { const p = ps[j]; seen.add(p); }
        for (const p of seen) {
          if (p.type !== 'tree' || p.felled) continue;
          const dx = p.x - v.pos.x, dz = p.z - v.pos.z, lx = dx * cy - dz * sy, lz = dx * sy + dz * cy;
          if (Math.abs(lx) < h[0] + 1.5 && Math.abs(lz) < h[2] + 1.0) { _how.kind = v.rotorSpeed > 0.3 ? 'rotor' : 'edge'; _how.momentum = 0; this.fell(p, Math.atan2(dx, dz), _how); this.stats.byVehicle++; }
        }
        continue;
      }
      // (the speed it came with: a trunk has stopped it by the time it is looked at)
      const was = Math.max(Math.abs(v.speed), (v._treeSpeed || 0) * 0.55); v._treeSpeed = was;
      if (was < 2) continue;
      const heavy = v.def.armor === 'heavy' || v.def.type === 'cev';
      if (!heavy) {
        const push = was * v.def.mass;
        if (push < SNAP_MIN) continue;
        for (let k = 0, pList = P.propsNear(v.pos.x, v.pos.z); k < pList.length; k++) { const p = pList[k];
          if (p.type !== 'tree' || p.felled || push < breaksAt(p) || leaves(v, p) || trunkGap(v, p) > 0.4) continue;
          _how.kind = 'vehicle'; _how.momentum = push; this.fell(p, away(v, p), _how); this.stats.byVehicle++;
        }
        continue;
      }
      const list = P.propsNear(v.pos.x, v.pos.z);
      for (let n = 0, pAll = list; n < pAll.length; n++) { const p = pAll[n];
        if (p.type !== 'tree' || p.felled || leaves(v, p)) continue;
        if ((p.x - v.pos.x) ** 2 + (p.z - v.pos.z) ** 2 < (v.def.half[2] + 0.6) ** 2) { _how.kind = 'vehicle'; _how.momentum = was * v.def.mass; this.fell(p, away(v, p), _how); this.stats.byVehicle++; }
      }
    }
  }

  rebuild(): void { if (this.logs) this.logs.instanceMatrix.needsUpdate = true; }
}

// ================================================================= tier 3: cold vehicle wrecks

/**
 * Destroyed vehicles leave a charred hulk (standing cover 0.90, a nav obstacle) in a ring capped by tier (36 / 54 /
 * 72) so a 45-minute battle does not pile up colliders; IMR-2 dozers push them away.
 */
/** Where a hulk's simpler versions begin (m), as the vehicles' own do (entities/vehicle-lod.js). */
const HULK_FROM = [30, 120, 350];
export class WreckRing {
  game: any;
  readonly cap: number;
  readonly x: Float32Array; readonly z: Float32Array; readonly yaw: Float32Array; readonly hx: Float32Array; readonly hz: Float32Array; readonly hy: Float32Array;
  readonly alive: Uint8Array;
  readonly colliders: any[];
  private next = 0;
  readonly mesh: THREE.InstancedMesh | null;
  /** Where the hulks are drawn, broken walls with them. */
  readonly batch: any;
  readonly stats = { wrecks: 0, recycled: 0, dozed: 0 };
  private acc = 0;
  private readonly m = new THREE.Matrix4(); private readonly q = new THREE.Quaternion(); private readonly e = new THREE.Euler(); private readonly s = new THREE.Vector3(); private readonly p = new THREE.Vector3();

  constructor(game: any, batch: any = null) {
    this.game = game; this.batch = batch;
    this.cap = tierOf(game).wrecks;
    this.x = new Float32Array(this.cap); this.z = new Float32Array(this.cap); this.yaw = new Float32Array(this.cap);
    this.hx = new Float32Array(this.cap); this.hz = new Float32Array(this.cap); this.hy = new Float32Array(this.cap);
    this.alive = new Uint8Array(this.cap);
    this.colliders = new Array(this.cap).fill(null);
    const scene = game.render && game.render.scene;
    if (scene) {
      this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), lit(game, new THREE.MeshLambertMaterial({ color: 0x1d1b19 })), this.cap);
      this.mesh.count = 0; this.mesh.visible = false; this.mesh.frustumCulled = false;
      for (let i = 0; i < this.cap; i++) this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      scene.add(this.mesh);
    } else this.mesh = null;
    // (when the vehicle itself leaves the field for its pad, its hulk takes its place)
    game.bus.on('vehicle:hulk', (v: any) => this.add(v));
  }

  /** Newest hulks drawn from the real model (the rest fall back to the plain box). */
  readonly hulk: any[] = [];
  private hulkOrder: number[] = [];
  /** Versions of hulks still to be baked, one a frame. */
  private readonly later: { i: number, it: any, v: any, k: number, bake: () => any, geo: any }[] = [];

  add(v: any): void {
    if (!v || v.isAircraft || v.def.static || v.def.kind !== 'ground') return;
    const i = this.next; this.next = (i + 1) % this.cap;
    if (this.alive[i]) { this.remove(i); this.stats.recycled++; }
    // The real model, burnt (cook-off, fuel fire, a blast) or only wrecked (beyond repair): whole if it is looked at from
    // close by, and as the simpler versions the vehicle itself was drawn with further off.
    const R = this.game.render, burnt = v.deathKind === 'wreck' ? 0 : 1;
    if (this.batch && v.visual) {
      const c = R.camera.position, far = Math.hypot(v.pos.x - c.x, v.pos.z - c.z), near = far < 60;
      const kinds: any[] = near ? [{}, { level: 0 }, { level: 1 }, { level: 2 }] : [{ level: 0 }, null, { level: 1 }, { level: 2 }];
      v.visual.root.updateMatrixWorld(true);
      const at = (v.visual.full || v.visual.root).matrixWorld.clone(), it = this.batch.add(v.pos.x, v.pos.z, HULK_FROM);
      // (a turret lifted off by the cook-off has come down by now: it lies there with the hull)
      const T = v._tossMesh;
      if (T) { while (T.userData.bake()); T.updateMatrixWorld(true); }
      const turret: any[] = T ? [T.geometry, ...T.userData.simple] : [];
      const bake = (k: number): any => {
        const g = bakeHulk(v, { burnt, at, ...kinds[k] }), t = turret[near || k ? k : 1];
        if (t) t.applyMatrix4(T.matrixWorld);
        return g && t ? mergeGeometries([g, t], false) : g;
      };
      // The version for where it is looked at from now, the others after it, each baked in one frame and taken into the
      // batch in the next: all in one was a hitch of its own.
      let first = levelAt(far, HULK_FROM, 0);
      if (!kinds[first]) first = 0;
      const now = bake(first);
      if (now) {
        this.batch.set(it, first, now);
        for (let k = 0; k < kinds.length; k++) if (k !== first && kinds[k]) this.later.push({ i, it, v, k, bake: () => bake(k), geo: null });
        this.hulk[i] = it;
        this.hulkOrder.push(i);
        const keep = hulksKept(this.game);
        while (this.hulkOrder.length > keep) this.simplify();
      } else this.batch.remove(it);
    }
    if (v._tossMesh) { v._tossMesh.removeFromParent(); v._tossMesh.geometry.dispose(); v._tossMesh = null; }
    const h = v.def.half;
    this.x[i] = v.pos.x; this.z[i] = v.pos.z; this.yaw[i] = v.yaw; this.hx[i] = h[0]; this.hz[i] = h[2]; this.hy[i] = Math.min(1.1, h[1]);
    this.alive[i] = 1;
    this.stats.wrecks++;
    this.place(i);
    const ph = this.game.physics;
    if (ph && ph.R) {
      const y = this.game.map.terrain.height(v.pos.x, v.pos.z);
      const desc = ph.R.ColliderDesc.cuboid(h[0] * 0.9, this.hy[i], h[2] * 0.9).setTranslation(v.pos.x, y + this.hy[i], v.pos.z)
        .setRotation({ x: 0, y: Math.sin(v.yaw / 2), z: 0, w: Math.cos(v.yaw / 2) });
      const col = ph.world.createCollider(desc);
      ph.userData.set(col.handle, { kind: 'prop', ref: { type: 'tankwreck', alive: true, destructible: false, x: v.pos.x, z: v.pos.z } });
      this.colliders[i] = col;
    }
    if (this.game.coverGrid) this.game.coverGrid.wreck(v.pos.x, v.pos.z, Math.max(h[0], h[2]), 1);
  }

  /** The oldest hulk drawn in full becomes a plain box; false when there is none. */
  simplify(): boolean {
    const j = this.hulkOrder[0];
    if (j === undefined) return false;
    this.dropHulk(j);
    if (this.alive[j]) this.place(j);
    return true;
  }

  private dropHulk(i: number): void {
    if (this.hulk[i]) { this.batch.remove(this.hulk[i]); this.hulk[i] = null; }
    const k = this.hulkOrder.indexOf(i); if (k >= 0) this.hulkOrder.splice(k, 1);
  }

  private place(i: number): void {
    if (!this.mesh) return;
    if (this.hulk[i]) { this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)); this.mesh.instanceMatrix.needsUpdate = true; this.trim(); return; }
    const y = this.game.map.terrain.height(this.x[i], this.z[i]);
    this.e.set(0, this.yaw[i], 0);
    this.m.compose(this.p.set(this.x[i], y + this.hy[i], this.z[i]), this.q.setFromEuler(this.e), this.s.set(this.hx[i] * 0.9, this.hy[i], this.hz[i] * 0.9));
    this.mesh.setMatrixAt(i, this.m); this.mesh.instanceMatrix.needsUpdate = true;
    this.trim();
  }

  /** Draws up to the last plain box, and nothing when every hulk has its real model. */
  private trim(): void {
    if (!this.mesh) return;
    let n = this.cap;
    while (n > 0 && !(this.alive[n - 1] && !this.hulk[n - 1])) n--;
    this.mesh.count = n; this.mesh.visible = n > 0;
  }

  remove(i: number): void {
    if (!this.alive[i]) return;
    this.alive[i] = 0;
    this.dropHulk(i);
    const ph = this.game.physics, col = this.colliders[i];
    if (ph && col) { ph.userData.delete(col.handle); ph.world.removeCollider(col, false); }
    this.colliders[i] = null;
    if (this.mesh) { this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)); this.mesh.instanceMatrix.needsUpdate = true; this.trim(); }
    if (this.game.coverGrid) this.game.coverGrid.wreck(this.x[i], this.z[i], Math.max(this.hx[i], this.hz[i]), -1);
  }

  /** IMR-2 dozers clear hulks they drive into (1 Hz). */
  update(dt: number): void {
    // (unless the hulk has gone since, or its vehicle is back in use)
    const L = this.later[0];
    if (L) {
      if (this.hulk[L.i] !== L.it || (!L.geo && L.v.alive)) this.later.shift();
      else if (!L.geo) { L.geo = L.bake(); if (!L.geo) this.later.shift(); }
      else {
        this.later.shift();
        this.batch.set(L.it, L.k, L.geo);
        // (making room for it may have cost this very hulk its place: what was just taken in goes with it)
        if (this.hulk[L.i] !== L.it) { this.batch.all.add(L.it); this.batch.remove(L.it); }
      }
    }
    this.acc += dt;
    if (this.acc < 1) return;
    this.acc = 0;
    for (const v of this.game.vehicles.list) {
      if (!v.alive || v.def.type !== 'cev' || Math.abs(v.speed) < 1) continue;
      for (let i = 0; i < this.cap; i++) if (this.alive[i] && (this.x[i] - v.pos.x) ** 2 + (this.z[i] - v.pos.z) ** 2 < (v.def.half[2] + this.hz[i] + 1) ** 2) { this.remove(i); this.stats.dozed++; }
    }
  }

  live(): number { let n = 0; for (let i = 0; i < this.cap; i++) n += this.alive[i]; return n; }
  rebuild(): void { if (this.mesh) this.mesh.instanceMatrix.needsUpdate = true; }
}
