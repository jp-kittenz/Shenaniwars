import { settle } from '../core/shape.ts';
import { hypot2 } from '../core/math.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CpFn, CP_FN_NAMES, CP_FN_COUNT, MAX_CHECKPOINTS, Asset, ASSET_NAMES, MAJOR, chooseFunctions, assetsFor, lootAnswers, repurposeOrDemolish,
} from '../ai/checkpoint.ts';
import { Deliberation, Domain } from '../ai/deliberation.ts';
import { RPosture, Comp } from '../ai/intel.ts';
import { fieldWorks } from './level-batch.js';
import { teamName } from '../core/manifests.ts';

const FN = new Int8Array(3), A5 = new Float32Array(5), NEEDS = new Float32Array(CP_FN_COUNT);
const RAYS = 16, R_MIN = 12, R_MAX = 34;

function colored(g, hex) {
  const n = g.attributes.position.count, col = new Float32Array(n * 3), c = new THREE.Color(hex);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}
const box = (w, h, d, x, y, z, hex, ry = 0, rx = 0) => colored(new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateY(ry).translate(x, y, z), hex);
const cyl = (r0, r1, h, x, y, z, hex, seg = 8) => colored(new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y, z), hex);
const prism = (w, h, d, x, y, z, hex, ry = 0) => colored(new THREE.CylinderGeometry(0.01, h, w, 3, 1).rotateZ(Math.PI / 2).scale(1, 1, d / h).rotateY(ry).translate(x, y + h * 0.5, z), hex);

const OLIVE = 0x56603d, TAN = 0x9c8c62, WOOD = 0x6b5034, DARK = 0x2b2c28, STEEL = 0x6d7176, BAG = 0xa8946a, EARTH = 0x6e5a3e, WHITE = 0xe8e6dc, RED = 0xb3242b;

/**
 * Terrain-adaptive procedural checkpoints (Milestone 4). Built by engineer groups (Checkpoint Construction) and,
 * at the start, generated at road junctions in each side's secure rear. Functions come from the five-axis trait
 * evaluator (src/ai/checkpoint.ts) fed by what the site needs; the footprint is an organic polygon from 16 radial
 * terrain probes (12–34 m, stopping at cliffs over 32°, deep water and road lanes); major structures stand on
 * plinths of compacted earth, timber or sandbags down to the lowest corner, so nothing floats on a slope. All of
 * a checkpoint is one draw call. Uncapturable; destructible by heavy blasts; when its defenders are gone the
 * attackers weigh looting it (crates, fuel, intel dossiers) and then repurpose or demolish it.
 */
export class Checkpoints {
  constructor(fo) {
    this.fo = fo;
    this.list = [];
    this.D = new Deliberation(Domain.SQUAD);
    this.stats = { built: 0, seeded: 0, functions: new Array(CP_FN_COUNT).fill(0), assets: new Array(ASSET_NAMES.length).fill(0), looted: 0, lootDeclined: 0, repurposed: 0, demolished: 0, plinths: 0, clampedRays: 0 };
    this.log = [];
    const g = fo.game;
    /** Every checkpoint's model, in one batch with the engineers' other works (null without a picture). @type {any} */
    this.works = (fieldWorks(g) || { works: null }).works;
    g.bus.on('shake', (x, y, z, k) => { if (k >= 6) this.blast(x, z, k); });
    this._t = 0;
    settle(this, [], ['_mt']);
  }

  note(t) { this.log.push(`t${this.fo.game.time.toFixed(0)} ${t}`); if (this.log.length > 80) this.log.shift(); this.fo.note(t); }

  /** Depth of a point for a side: 0 on the front … 1 deep in its rear (distance to the nearest enemy-held cell / 800 m). */
  depth(team, x, z) {
    const F = this.fo.game.ai.frontline;
    if (!F) return 0.5;
    let bd = 1e12;
    for (let i = 0; i < F.count; i++) if (F.owner(i) === 1 - team) { const d = (F.cx(i) - x) ** 2 + (F.cz(i) - z) ** 2; if (d < bd) bd = d; }
    return Math.min(1, Math.sqrt(bd) / 800);
  }

  /** What a site needs (0..1 per function), from casualties, prisoners, supply, roads, high ground, operations. */
  needs(team, x, z, depth) {
    const g = this.fo.game, T = g.map.terrain, out = NEEDS;
    out.fill(0);
    let downed = 0;
    for (const s of g.soldiers) if (s.alive && s.downed && s.team === team && (s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < 600 * 600) downed++;
    const tents = this.medicalTents(team).some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 700 * 700);
    out[CpFn.MEDICAL_CENTER] = Math.min(1, (tents ? 0 : 0.45) + downed * 0.15);
    const pows = this.fo.pows.filter((id) => this.fo.capTeam[id] === team).length;
    const camp = this.powCamps(team).length > 0;
    out[CpFn.POW_CAMP] = camp ? 0 : Math.min(1, 0.25 + pows * 0.3);
    const road = T.roadAt(x, z);
    out[CpFn.BLOCKADE] = road > 0.3 ? (1 - depth) * 0.9 : 0.1;
    out[CpFn.QUICK_STOP] = road > 0.3 ? 0.45 : 0.1;
    let roads = 0;
    for (let k = 0; k < 8; k++) if (T.roadAt(x + Math.sin(k * 0.785) * 30, z + Math.cos(k * 0.785) * 30) > 0.3) roads++;
    out[CpFn.ROUTING] = roads >= 4 ? 0.6 : 0.15;
    const L = g.logistics;
    let low = 0;
    if (L) for (const loc of L.locations) if (L.owner(loc) === team && loc.max > 0 && loc.current / loc.max < 0.35 && (loc.x - x) ** 2 + (loc.z - z) ** 2 < 500 * 500) low++;
    out[CpFn.SUPPLY_DEPOT] = Math.min(1, 0.2 + low * 0.25);
    out[CpFn.RELIEF_ZONE] = depth < 0.5 ? 0.45 : 0.1;
    const ops = g.ai.commanders[team].ops.filter((o) => o.active && o.major && hypot2(o.venueX - x, o.venueZ - z) < 400).length;
    out[CpFn.ASSEMBLY_ZONE] = Math.min(1, 0.15 + ops * 0.4);
    let lower = 0;
    const h = T.height(x, z);
    for (let k = 0; k < 8; k++) if (T.height(x + Math.sin(k * 0.785) * 120, z + Math.cos(k * 0.785) * 120) < h - 6) lower++;
    out[CpFn.RECON] = lower >= 5 ? 0.7 : 0.15;
    out[CpFn.COMMUNICATION] = lower >= 4 && depth > 0.4 ? 0.55 : 0.1;
    out[CpFn.INTELLIGENCE_GATHERING] = this.fo.dossiers && this.fo.dossiers.some((d) => d.side !== team) ? 0.5 : 0.1;
    return out;
  }

  /**
   * 16 radial probes (22.5°, 12–34 m): each ray walks out in 2 m steps and stops before a cliff (slope > 32°), deep
   * water (y < −0.5 m), a road lane or a blocked cell. The radii make the polygon.
   */
  footprint(x, z) {
    const g = this.fo.game, T = g.map.terrain, r = new Float32Array(RAYS);
    const tan32 = Math.tan(32 * Math.PI / 180);
    for (let k = 0; k < RAYS; k++) {
      const a = k * (Math.PI * 2 / RAYS), sx = Math.sin(a), sz = Math.cos(a);
      let ok = R_MIN, prev = T.height(x, z);
      for (let d = 2; d <= R_MAX; d += 2) {
        const px = x + sx * d, pz = z + sz * d, h = T.height(px, pz);
        if (Math.abs(h - prev) / 2 > tan32 || h < -0.5 || (d > R_MIN && T.roadAt(px, pz) > 0.55) || g.nav.blocked(px, pz)) { this.stats.clampedRays++; break; }
        ok = Math.max(R_MIN * 0.5, d); prev = h;
      }
      r[k] = ok;
    }
    return r;
  }

  /** Point at fraction f of the footprint radius along angle a (local). */
  at(cp, a, f, out) {
    const k = ((a / (Math.PI * 2)) * RAYS + RAYS) % RAYS, i = Math.floor(k), j = (i + 1) % RAYS, t = k - i;
    const r = (cp.radii[i] * (1 - t) + cp.radii[j] * t) * f;
    out[0] = Math.sin(a) * r; out[1] = Math.cos(a) * r;
    return out;
  }

  create(team, x, z, yaw, origin) {
    if (this.list.filter((c) => !c.dead).length >= MAX_CHECKPOINTS) return null;
    const g = this.fo.game, depth = this.depth(team, x, z);
    const F = g.ai.frontline;
    const pocket = F && F.zoneAt(team, x, z) === 4 ? 0.9 : 0;
    chooseFunctions(depth, this.needs(team, x, z, depth), pocket, FN);
    const sec = [FN[1], FN[2]].filter((f) => f >= 0);
    const h = ((x * 13 + z * 7) >>> 0) % 97 / 97;
    const cp = { id: this.list.length, team, x, z, yaw, depth, primaryFn: FN[0], secondaryFn: sec, primary: CP_FN_NAMES[FN[0]], name: `CP-${team ? 'T' : 'P'}${this.list.length + 1}`,
      radii: this.footprint(x, z), assets: assetsFor(FN[0], sec, h), hp: 1, dead: false, looted: false, mesh: null, hmg: -1, loc: null, emptyT: 0, posts: [], origin };
    this.list.push(cp);
    this.stats.functions[FN[0]]++; for (const f of sec) this.stats.functions[f]++;
    for (const a of cp.assets) this.stats.assets[a]++;
    if (origin === 'seed') this.stats.seeded++; else this.stats.built++;
    this.build(cp);
    // Gameplay: a supply zone, a manned HMG, watchtower posts.
    const L = g.logistics;
    if (L && cp.assets.includes(Asset.SUPPLY_ZONE)) { cp.loc = L.addCheckpoint(x - Math.sin(yaw) * 8, z - Math.cos(yaw) * 8, team, cp.name); if (FN[0] === CpFn.SUPPLY_DEPOT) { cp.loc.max = Math.round(cp.loc.max * 1.6); cp.loc.current = Math.round(cp.loc.max * 0.7); } }
    if (cp.assets.includes(Asset.HMG)) { const v = this.fo._pooledMg(team); if (v) { v.spawn.x = x + Math.sin(yaw) * 8; v.spawn.z = z + Math.cos(yaw) * 8; v.spawn.yaw = yaw; v.spawn.team = team; v.pooled = false; v.reset(); cp.hmg = v.id; } }
    this.note(`${cp.name} (${teamName(team)}) ${origin === 'seed' ? 'established' : 'built by engineers'}: ${cp.primary}${sec.length ? ' + ' + sec.map((f) => CP_FN_NAMES[f]).join(' + ') : ''} (depth ${depth.toFixed(2)}, ${cp.assets.length} assets)`);
    return cp;
  }

  /** One merged mesh: plinths, tents, fences along the polygon, functionals and decor. */
  build(cp) {
    const g = this.fo.game, scene = g.render && g.render.scene;
    if (!scene) return;
    const T = g.map.terrain, y0 = T.height(cp.x, cp.z), parts = [], P = new Float32Array(2);
    const c = Math.cos(cp.yaw), s = Math.sin(cp.yaw);
    const wx = (lx, lz) => cp.x + lx * c + lz * s, wz = (lx, lz) => cp.z - lx * s + lz * c;
    const ground = (lx, lz) => T.height(wx(lx, lz), wz(lx, lz)) - y0;
    /** Plinth under a major structure (half extents hx, hz): down to the lowest corner − 0.6 m; returns its top. */
    const plinth = (lx, lz, hx, hz, hex) => {
      let lo = 1e9, hi = -1e9;
      for (const [dx, dz] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) { const y = ground(lx + dx, lz + dz); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      const bottom = lo - 0.6, top = hi + 0.05;
      parts.push(box(hx * 2 + 0.3, top - bottom, hz * 2 + 0.3, lx, (top + bottom) / 2, lz, hex));
      this.stats.plinths++;
      return top;
    };
    // Fence along the polygon.
    const fence = cp.assets.find((a) => a >= Asset.ANTI_CLIMB_FENCE && a <= Asset.NO_FENCE);
    if (fence !== Asset.NO_FENCE) for (let k = 0; k < RAYS; k++) {
      if (k === 0 && cp.assets.includes(Asset.GATES)) continue; // the gate gap
      const a0 = k * Math.PI * 2 / RAYS, a1 = (k + 1) * Math.PI * 2 / RAYS;
      this.at(cp, a0, 1, P); const x0 = P[0], z0 = P[1]; this.at(cp, a1, 1, P); const x1 = P[0], z1 = P[1];
      const len = hypot2(x1 - x0, z1 - z0), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, ry = Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2, gy = ground(mx, mz);
      if (fence === Asset.SANDBAGS) parts.push(box(len, 0.7, 0.5, mx, gy + 0.35, mz, BAG, ry));
      else if (fence === Asset.HVM_FENCE) { parts.push(box(len, 0.9, 0.9, mx, gy + 0.45, mz, 0x8a8f7a, ry)); parts.push(box(len, 0.08, 0.95, mx, gy + 0.92, mz, DARK, ry)); }
      else { parts.push(box(len, 2.4, 0.06, mx, gy + 1.2, mz, 0x7c8184, ry)); parts.push(cyl(0.05, 0.05, 2.6, x0, ground(x0, z0) + 1.3, z0, STEEL, 5)); }
    }
    // Functional assets on a ring inside the polygon.
    let slot = 0;
    for (const a of cp.assets) {
      if (a >= Asset.ANTI_CLIMB_FENCE && a <= Asset.NO_FENCE) continue;
      let ang = slot * 2.39996 + 0.4, f = MAJOR.has(a) ? 0.45 : 0.68;
      this.at(cp, ang, f, P);
      // Never on a building or other obstacle: walk round the ring to free ground.
      for (let t = 0; t < 8 && g.nav.blocked(wx(P[0], P[1]), wz(P[0], P[1])); t++) { ang += 0.785; this.at(cp, ang, f, P); }
      const lx = P[0], lz = P[1], ry = Math.atan2(-lx, -lz);
      const gy = ground(lx, lz);
      slot++;
      switch (a) {
        case Asset.MEDICAL_TENT: { const t = plinth(lx, lz, 3, 2.2, WOOD); parts.push(prism(6, 2.6, 4.4, lx, t, lz, WHITE, ry)); parts.push(box(1.2, 0.3, 0.05, lx, t + 1.7, lz + 0.01, RED, ry)); parts.push(box(0.3, 1.2, 0.05, lx, t + 1.7, lz + 0.02, RED, ry)); cp.tent = { x: wx(lx, lz), z: wz(lx, lz) }; break; }
        case Asset.MILITARY_TENT: { const t = plinth(lx, lz, 2.6, 2, EARTH); parts.push(prism(5.2, 2.4, 4, lx, t, lz, OLIVE, ry)); break; }
        case Asset.VEHICLE_TENT: { const t = plinth(lx, lz, 3.5, 3, EARTH); parts.push(box(7, 3.2, 0.1, lx, t + 1.6, lz - 3, TAN, ry)); parts.push(prism(7, 3.4, 6, lx, t, lz, TAN, ry)); break; }
        case Asset.COMMAND_TENT: { const t = plinth(lx, lz, 2.4, 2.4, WOOD); parts.push(box(4.6, 2.2, 4.6, lx, t + 1.1, lz, OLIVE, ry)); parts.push(prism(4.8, 1.2, 4.8, lx, t + 2.2, lz, 0x4b5434, ry)); break; }
        case Asset.WATCHTOWER: { const t = plinth(lx, lz, 1.4, 1.4, BAG); for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) parts.push(cyl(0.1, 0.12, 5.5, lx + dx, t + 2.75, lz + dz, WOOD, 5)); parts.push(box(2.8, 0.15, 2.8, lx, t + 5.5, lz, WOOD)); parts.push(box(2.8, 1, 0.1, lx, t + 6, lz + 1.4, BAG)); parts.push(prism(3.2, 0.9, 3.2, lx, t + 6.6, lz, DARK)); 
          // Ladder up the back (local −z): two rails and rungs on a steep strip; the deck and ladder are walkable.
          const L0 = lz - 1.4, L1 = lz - 4.0, gyL = ground(lx, L1), rise = t + 5.55 - gyL, run = L0 - L1, tilt = Math.atan2(run, rise);
          for (const sx of [-0.35, 0.35]) parts.push(box(0.07, hypot2(rise, run), 0.07, lx + sx, gyL + rise / 2, (L0 + L1) / 2, WOOD, 0, tilt));
          for (let k = 1; k < 10; k++) { const f = k / 10; parts.push(box(0.7, 0.05, 0.05, lx, gyL + rise * f, L1 + run * f, WOOD)); }
          const pl = g.structures && g.structures.addPlatform ? g.structures.addPlatform(wx(lx, lz), wz(lx, lz), cp.yaw, 1.4, y0 + t + 5.58) : null;
          cp.posts.push({ x: wx(lx, lz), z: wz(lx, lz), y: y0 + t + 5.6, platform: pl }); break; }
        case Asset.HELIPAD: { const t = plinth(lx, lz, 5, 5, EARTH); parts.push(cyl(5, 5, 0.06, lx, t + 0.03, lz, 0x6a6a64, 20)); parts.push(box(0.6, 0.02, 3.2, lx - 0.8, t + 0.08, lz, WHITE)); parts.push(box(0.6, 0.02, 3.2, lx + 0.8, t + 0.08, lz, WHITE)); parts.push(box(1.6, 0.02, 0.6, lx, t + 0.08, lz, WHITE)); cp.pad = { x: wx(lx, lz), z: wz(lx, lz) }; break; }
        case Asset.RADAR: { const t = plinth(lx, lz, 1, 1, EARTH); parts.push(box(1.4, 1, 1.4, lx, t + 0.5, lz, OLIVE)); parts.push(cyl(0.06, 0.06, 1.6, lx, t + 1.8, lz, STEEL, 5)); parts.push(box(1.8, 0.7, 0.08, lx, t + 2.7, lz, 0x6b7044, ry)); break; }
        case Asset.SUPPLY_ZONE: for (let k = 0; k < 4; k++) parts.push(box(1.1, 0.12, 1.1, lx + (k % 2) * 1.3, gy + 0.06, lz + (k >> 1) * 1.3, WOOD)); break;
        case Asset.EXTRACTION_AREA: case Asset.DROP_OFF_ZONE: case Asset.ASSEMBLY_AREA:
          for (let k = 0; k < 4; k++) { const q = k * Math.PI / 2; parts.push(cyl(0.12, 0.12, 0.6, lx + Math.sin(q) * 3.5, gy + 0.3, lz + Math.cos(q) * 3.5, a === Asset.EXTRACTION_AREA ? 0x3f9a46 : 0xd2a32a, 5)); } break;
        case Asset.HMG: for (let k = -2; k <= 2; k++) parts.push(box(0.75, 0.45, 0.42, lx + Math.sin(k * 0.45) * 1.8, gy + 0.22, lz + Math.cos(k * 0.45) * 1.8, BAG, k * 0.45)); break;
        case Asset.GATES: { this.at(cp, 0, 1, P); const gx = P[0], gz = P[1], gg = ground(gx, gz); parts.push(cyl(0.15, 0.15, 1.2, gx - 3, gg + 0.6, gz, DARK, 5)); for (let k = 0; k < 6; k++) parts.push(box(1, 0.12, 0.12, gx - 2.5 + k, gg + 1.05, gz, k % 2 ? WHITE : RED)); parts.push(box(1.8, 2.3, 1.8, gx - 4.6, gg + 1.15, gz, 0x8a8f7a)); break; }
        case Asset.VEHICLE_PARKING: for (let k = 0; k < 3; k++) parts.push(box(0.12, 0.02, 5, lx + k * 3.2, gy + 0.02, lz, WHITE)); break;
        case Asset.LIGHTS: case Asset.SPOTLIGHT: parts.push(cyl(0.06, 0.08, 4, lx, gy + 2, lz, STEEL, 5)); parts.push(box(0.5, 0.35, 0.4, lx, gy + 4.1, lz, a === Asset.SPOTLIGHT ? DARK : 0xe8dca0)); break;
        case Asset.ATGM_POD: parts.push(box(0.7, 0.5, 0.7, lx, gy + 0.25, lz, OLIVE)); parts.push(box(0.3, 0.3, 1.4, lx, gy + 0.75, lz, 0x3e4a2b, ry)); break;
        case Asset.CARVED_PATHWAYS: for (let k = 0; k < 4; k++) parts.push(box(1.2, 0.04, 2.4, lx * (1 - k * 0.25), gy * (1 - k * 0.25) + 0.02, lz * (1 - k * 0.25), 0x8a7a5a, ry)); break;
        case Asset.FLAGPOLE: parts.push(cyl(0.05, 0.06, 7, lx, gy + 3.5, lz, STEEL, 5)); parts.push(box(1.4, 0.9, 0.03, lx + 0.72, gy + 6.4, lz, cp.team ? 0xd2691e : 0x2a9d8f)); break;
        case Asset.BARBED_WIRE: for (let k = 0; k < 5; k++) parts.push(colored(new THREE.TorusGeometry(0.4, 0.02, 3, 8).translate(lx + k * 0.75, gy + 0.4, lz), 0x6f6f6a)); break;
        case Asset.DRYING_STAND: parts.push(cyl(0.03, 0.03, 1.6, lx - 1, gy + 0.8, lz, WOOD, 4)); parts.push(cyl(0.03, 0.03, 1.6, lx + 1, gy + 0.8, lz, WOOD, 4)); parts.push(box(2, 0.03, 0.03, lx, gy + 1.55, lz, WOOD)); for (let k = 0; k < 3; k++) parts.push(box(0.4, 0.6, 0.02, lx - 0.6 + k * 0.6, gy + 1.2, lz, k ? OLIVE : TAN)); break;
        case Asset.DINING_TABLE: parts.push(box(1.8, 0.06, 0.8, lx, gy + 0.75, lz, WOOD)); for (const d of [-0.8, 0.8]) parts.push(box(1.8, 0.05, 0.3, lx, gy + 0.45, lz + d, WOOD)); break;
        case Asset.ANTENNA: parts.push(cyl(0.03, 0.05, 8, lx, gy + 4, lz, STEEL, 4)); break;
        case Asset.WIRES: parts.push(box(6, 0.02, 0.02, lx, gy + 2.6, lz, DARK, ry)); parts.push(cyl(0.04, 0.04, 2.6, lx + Math.cos(ry) * 3, gy + 1.3, lz - Math.sin(ry) * 3, WOOD, 4)); break;
        case Asset.PLANKS: for (let k = 0; k < 4; k++) parts.push(box(2.4, 0.05, 0.22, lx, gy + 0.03 + k * 0.05, lz + k * 0.05, WOOD, 0.1 * k)); break;
        case Asset.CLOTHS: parts.push(box(1.6, 0.04, 1.2, lx, gy + 0.03, lz, 0x7a7356)); break;
        case Asset.BOXES: for (let k = 0; k < 3; k++) parts.push(box(0.6, 0.45, 0.45, lx + k * 0.65, gy + 0.23, lz, 0x5c6a3e)); parts.push(box(0.6, 0.45, 0.45, lx + 0.3, gy + 0.68, lz, 0x5c6a3e)); break;
      }
    }
    const geo = mergeGeometries(parts.filter(Boolean));
    if (!geo) return;
    geo.rotateY(cp.yaw).translate(cp.x, y0, cp.z);
    if (!cp.mesh) cp.mesh = this.works.add(cp.x, cp.z, []);
    this.works.set(cp.mesh, 0, geo);
    cp.meshY = y0;
  }

  /** Two checkpoints per side at road junctions in the secure rear, 250–650 m out from the HQ (match start). */
  seed() {
    const g = this.fo.game, T = g.map.terrain;
    for (let team = 0; team < 2; team++) {
      const base = g.map.bases[team], bf = g.capture.flags[base.flag];
      const toward = Math.atan2(-bf.x, -bf.z);
      let made = 0;
      for (let k = 0; k < 72 && made < 2; k++) {
        const a = toward + (k % 8 - 3.5) * 0.35, r = 250 + (Math.floor(k / 8) * 100);
        const x = bf.x + Math.sin(a) * r, z = bf.z + Math.cos(a) * r;
        if (!T.inBounds(x, z, 60) || g.nav.blocked(x, z) || T.height(x, z) < 1 || T.roadAt(x, z) > 0.4) continue;
        let road = false;
        for (let j = 0; j < 8 && !road; j++) if (T.roadAt(x + Math.sin(j * 0.785) * 25, z + Math.cos(j * 0.785) * 25) > 0.4) road = true;
        if (!road || this.list.some((c) => hypot2(c.x - x, c.z - z) < 200) || !this.clearGround(x, z, 16)) continue;
        if (this.create(team, x, z, a, 'seed')) made++;
      }
    }
  }

  /** No building / blocked cell within r of (x, z) (sampled). */
  clearGround(x, z, r) {
    const nav = this.fo.game.nav;
    for (let k = 0; k < 12; k++) for (const f of [0.5, 1]) if (nav.blocked(x + Math.sin(k * 0.5236) * r * f, z + Math.cos(k * 0.5236) * r * f)) return false;
    return !nav.blocked(x, z);
  }

  medicalTents(team) {
    const out = this._mt || (this._mt = []); out.length = 0;
    // Milestone 5: a medical tent knocked out by a blast is out of action until engineers repair it.
    for (const c of this.list) if (!c.dead && c.team === team && !(c.disabledFn && c.disabledFn.has(CpFn.MEDICAL_CENTER)) && (c.primaryFn === CpFn.MEDICAL_CENTER || c.secondaryFn.includes(CpFn.MEDICAL_CENTER))) out.push({ x: (c.tent || c).x, z: (c.tent || c).z, name: `${c.name} Medical Tent` });
    return out;
  }

  powCamps(team) { return this.list.filter((c) => !c.dead && c.team === team && (c.primaryFn === CpFn.POW_CAMP || c.secondaryFn.includes(CpFn.POW_CAMP))); }

  blast(x, z, k) {
    for (const c of this.list) {
      if (c.dead || (c.x - x) ** 2 + (c.z - z) ** 2 > 25 * 25) continue;
      c.hp -= k * 0.02;
      if (c.hp <= 0) this.demolish(c, 'destroyed by fire');
    }
  }

  demolish(c, why) {
    const g = this.fo.game;
    c.dead = true; this.stats.demolished++;
    if (g.learning) g.learning.resolveGadget(c, -0.4);
    // flattened wreckage
    if (c.mesh) this.works.place(c.mesh, new THREE.Matrix4().makeScale(1, 0.15, 1).setPosition(0, c.meshY * 0.85 - 0.2, 0));
    if (c.loc) { c.loc.current = 0; c.loc.cpTeam = -1; }
    if (c.hmg >= 0) { const v = g.vehicles.list[c.hmg]; if (v && v.alive) v.damage(v.def.health * 2, null); }
    this.note(`${c.name} (${c.primary}) demolished: ${why}`);
  }

  /** 1 Hz: defenders, looting, repurposing. */
  update(dt) {
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 1;
    const g = this.fo.game, time = g.time;
    for (const c of this.list) {
      if (c.dead || c.looted) continue;
      let def = 0, att = 0, attTeam = -1, nearest = null, nd = 1e9;
      for (const s of g.soldiers) {
        if (!s.alive || s.pow || s.downed) continue;
        const d = hypot2(s.pos.x - c.x, s.pos.z - c.z);
        if (d > 45) continue;
        if (s.team === c.team) def++; else { att++; attTeam = s.team; if (d < nd && s.squad) { nd = d; nearest = s; } }
      }
      if (def > 0 || att < 2) { c.emptyT = 0; continue; }
      c.emptyT += 1;
      if (c.emptyT < 8 || !nearest) continue;
      // LOOT_CHECKPOINT: the attackers weigh it (Q1–Q6).
      const q = nearest.squad, B = g.ai.board;
      const counter = B ? B.strengthNear(attTeam, c.x, c.z, 250, time, 20) : 0;
      lootAnswers(def, (c.loc ? c.loc.current : 0) + 1, 1 - (q.ammoAvg ?? 1), counter > 4 ? 30 : 120, att, A5);
      const D = this.D.begin(q.id + 12000, time, 0.6, q.suppressionAvg);
      D.propose(0, 1); D.next();
      if (D.check(A5[0], A5[1], A5[2], A5[3], A5[4]) !== 0) { D.none(); this.stats.lootDeclined++; c.emptyT = 0; continue; }
      D.choose(0);
      this.loot(c, attTeam, q, time);
    }
  }

  loot(c, team, q, time) {
    const g = this.fo.game, R = g.ai.recon;
    c.looted = true; this.stats.looted++;
    if (g.learning && c.team !== team) g.learning.resolveGadget(c, -0.4);
    // Crates and fuel: every looter near it rearms.
    let n = 0;
    for (const s of g.soldiers) if (s.alive && s.team === team && hypot2(s.pos.x - c.x, s.pos.z - c.z) < 45) { for (const w of s.weapons) if (w.reserve !== Infinity) w.reserve = Math.max(w.reserve, w.def.reserve); n++; }
    if (c.loc) c.loc.current = 0;
    // Intel dossiers: the checkpoint side's other checkpoints and build sites become verified reports.
    let intel = 0;
    if (R) {
      for (const o of this.list) if (o !== c && !o.dead && o.team === c.team) { R.report(team, -1, time, o.x, o.z, 15, 0.85, 0.004, 4, Comp.INFANTRY, RPosture.DEFENDING, 0, 0.4, 0.5, -1, 0); intel++; }
      for (const s of this.fo.sites) if (s.team === c.team && !s.dead && s.done) { R.report(team, -1, time, s.x, s.z, 15, 0.8, 0.004, 2, Comp.INFANTRY, RPosture.DEFENDING, 0, 0.3, 0.5, -1, 0); intel++; }
    }
    const depth = this.depth(team, c.x, c.z);
    const hold = repurposeOrDemolish(depth, q.alive);
    this.note(`${c.name} (${c.primary}) looted by ${teamName(team)} squad ${q.id}: ${n} rearmed, ${intel} intel dossiers → reports; ${hold ? 'repurposed as theirs' : 'demolished'}`);
    if (hold) {
      this.stats.repurposed++;
      c.team = team; c.looted = false; c.emptyT = 0; c.name = `CP-${team ? 'T' : 'P'}${c.id + 1}*`;
      if (c.loc) c.loc.cpTeam = team;
      this.build(c);
    } else this.demolish(c, 'scorched by the attackers after looting');
  }

  report() {
    return { built: this.stats.built, seeded: this.stats.seeded, live: this.list.filter((c) => !c.dead).map((c) => `${c.name}: ${c.primary}${c.secondaryFn.length ? '+' + c.secondaryFn.map((f) => CP_FN_NAMES[f]).join('+') : ''} [${c.assets.length} assets, radius ${Math.min(...c.radii).toFixed(0)}–${Math.max(...c.radii).toFixed(0)} m]`),
      functions: Object.fromEntries(CP_FN_NAMES.map((n, i) => [n, this.stats.functions[i]]).filter((e) => e[1])),
      assetKinds: this.stats.assets.filter((n) => n > 0).length, plinths: this.stats.plinths, clampedRays: this.stats.clampedRays,
      looted: this.stats.looted, lootDeclined: this.stats.lootDeclined, repurposed: this.stats.repurposed, demolished: this.stats.demolished, log: this.log.slice(-6) };
  }
}
