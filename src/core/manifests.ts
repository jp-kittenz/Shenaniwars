/**
 * M1 game-architecture manifests: factions, team slots, maps, the base-complex data contract and the world bundle.
 *
 * Every faction-specific string, palette, kit style and roster pointer the runtime used to branch on
 * (`team === 0 ? 'PAMPALONA' : 'TORSA'`, `factionId === 'torsa'`) is read from a FactionManifest bound into a
 * TeamSlot. Two teams are active in M1–MM2; the slot array is sized for MM3 multi-team scenarios.
 *
 * Quarantine: Maiandros / Maiandrian Demo Group / City of Vierris are stub manifests behind entitlements (MM2);
 * BaseComplexManifest is a schema resolved from the current MM1 bases — the M3 base rework is not built here.
 */
import { PARITY, PMCRegistry, EXCLUSIVE_SLOTS, NAVAL_SLOTS, VehicleRegistry, type PMCManifest } from '../data/naming-registry.ts';
import { SF_TEAMS, PROFILE_COUNT } from '../ai/roles.ts';
import { Entitlement, canSelect, type EntitlementId } from './entitlements.ts';

// ================================================================ factions

/** Kit style families the instanced soldier shader knows (soldier-model.js). */
export type KitStyle = 'western' | 'eastern';

export interface FactionManifest {
  id: string;
  /** Display name (title case) and the team banner (upper case). */
  displayName: string;
  teamName: string;
  colour: number;
  css: string;
  /** Uniform palette selector packed for the instanced shader (bits 0..3 palette, bit 4 balaclava). */
  uniformPaletteBits: number;
  /** Doctrine weights the commander biases with: [armour, air, artillery, infantry, special ops]. */
  doctrineWeights: readonly [number, number, number, number, number];
  /** The 34 parity-table vehicle keys (row order). */
  vehicleRoster: readonly string[];
  /** Faction exclusives (M3 slots; empty keys until then). */
  exclusiveVehicles: readonly string[];
  /** Naval roster (M3): NAVAL_SLOTS entries, all null in M1. */
  navalRoster: readonly (string | null)[];
  /** Primary weapon id per role profile (PROFILE_COUNT entries; '' = the faction rifle). */
  roleLoadouts: readonly string[];
  /** The two contracted PMC detachments (PMCRegistry ids). */
  pmcContracts: readonly [string, string];
  /** Named special-forces teams. */
  sfTeams: readonly [string, string];
  /** Radio callsign stems for infantry formations. */
  callsignPool: readonly string[];
  entitlementId: EntitlementId;
  /** Kit style (helmet / pack / parachute variants) and building palettes. */
  kitStyle: KitStyle;
  buildingStyle: string;
  hangarStyle: string;
  /** Parachute canopy colours [panel A, panel B]. */
  chute: readonly [number, number];
  /** Active in this build (false: stub manifest, quarantined). */
  active: boolean;
}

const rosterOf = (side: 'pampalona' | 'torsa') => PARITY.map((r) => r[side]);
const loadouts = (map: Record<number, string>) => { const a: string[] = []; for (let i = 0; i < PROFILE_COUNT; i++) a.push(map[i] ?? ''); return a; };
const exclusives = (f: string) => EXCLUSIVE_SLOTS.filter((e) => e.faction === f).map((e) => e.key);
const NO_NAVY: readonly (string | null)[] = new Array(NAVAL_SLOTS).fill(null);

export const FactionManifests: Record<string, FactionManifest> = {
  pampalona: {
    id: 'pampalona', displayName: 'Pampalona', teamName: 'PAMPALONA', colour: 0x1fb8a8, css: '#1fb8a8', uniformPaletteBits: 0,
    doctrineWeights: [0.9, 1.1, 1.0, 1.0, 1.0], vehicleRoster: rosterOf('pampalona'), exclusiveVehicles: exclusives('pampalona'), navalRoster: NO_NAVY,
    roleLoadouts: loadouts({ 1: 'rpk16', 18: 'svd', 23: 'sv98', 24: 'sv98' }), pmcContracts: ['halberd', 'kestrel'], sfTeams: SF_TEAMS.pampalona,
    callsignPool: ['ANVIL', 'BANSHEE', 'COBRA', 'DAGGER', 'EMBER', 'FALCON', 'GRIZZLY', 'HAMMER'],
    entitlementId: Entitlement.FREE_BASE, kitStyle: 'western', buildingStyle: 'pampalona', hangarStyle: 'pampalona', chute: [0xb5a27a, 0x9c8a62], active: true,
  },
  torsa: {
    id: 'torsa', displayName: 'Torsa', teamName: 'TORSA', colour: 0xf2762e, css: '#f2762e', uniformPaletteBits: 1 | 16,
    doctrineWeights: [1.1, 0.9, 1.15, 1.0, 1.0], vehicleRoster: rosterOf('torsa'), exclusiveVehicles: exclusives('torsa'), navalRoster: NO_NAVY,
    roleLoadouts: loadouts({ 1: 'rpk16', 18: 'svd', 23: 'sv98', 24: 'sv98' }), pmcContracts: ['kremen', 'buran'], sfTeams: SF_TEAMS.torsa,
    callsignPool: ['BERKUT', 'VOLGA', 'GROM', 'DOZOR', 'YENISEI', 'ZARYA', 'IRTYSH', 'KAMA'],
    entitlementId: Entitlement.FREE_BASE, kitStyle: 'eastern', buildingStyle: 'torsa', hangarStyle: 'metal', chute: [0x6b7348, 0x59603c], active: true,
  },
  // ---- MM2 closed-test stubs (quarantined: never bound into a TeamSlot in M1)
  maiandros: {
    id: 'maiandros', displayName: 'Maiandros', teamName: 'MAIANDROS', colour: 0x8a6fd1, css: '#8a6fd1', uniformPaletteBits: 2,
    doctrineWeights: [1, 1, 1, 1, 1], vehicleRoster: [], exclusiveVehicles: [], navalRoster: NO_NAVY, roleLoadouts: loadouts({}),
    pmcContracts: ['', ''], sfTeams: ['', ''], callsignPool: [], entitlementId: Entitlement.PACK_MAIANDROS,
    kitStyle: 'western', buildingStyle: 'pampalona', hangarStyle: 'metal', chute: [0x777777, 0x555555], active: false,
  },
  maiandrian_demo_group: {
    id: 'maiandrian_demo_group', displayName: 'Maiandrian Demo Group', teamName: 'MAIANDRIAN DG', colour: 0xc9b33f, css: '#c9b33f', uniformPaletteBits: 3,
    doctrineWeights: [1, 1, 1, 1, 1], vehicleRoster: [], exclusiveVehicles: [], navalRoster: NO_NAVY, roleLoadouts: loadouts({}),
    pmcContracts: ['', ''], sfTeams: ['', ''], callsignPool: [], entitlementId: Entitlement.PACK_MAIANDROS,
    kitStyle: 'eastern', buildingStyle: 'torsa', hangarStyle: 'metal', chute: [0x777777, 0x555555], active: false,
  },
};

/** Factions the player may select (active and entitled). */
export function selectableFactions(): FactionManifest[] {
  return Object.values(FactionManifests).filter((f) => f.active && canSelect(f.entitlementId));
}

/** PMC manifests of a faction. */
export function pmcOf(f: FactionManifest): PMCManifest[] { return f.pmcContracts.map((id) => PMCRegistry[id]).filter(Boolean); }

// ================================================================ team slots

/** Teams a match may hold (MM3 multi-team scenarios); M1–MM2 bind two. */
export const MAX_TEAMS = 4;

export interface TeamSlot { index: number; faction: FactionManifest; active: boolean }

/** Bound team slots (index = team id). Default binding: CONFIG.teams order (Pampalona 0, Torsa 1). */
export const TeamSlots: TeamSlot[] = [];
for (let i = 0; i < MAX_TEAMS; i++) TeamSlots.push({ index: i, faction: FactionManifests.pampalona, active: false });
bindTeams(['pampalona', 'torsa']);

/** Binds faction ids into the team slots; inactive or unknown factions fall back to the base pair (quarantine). */
export function bindTeams(ids: readonly string[]): void {
  const base = ['pampalona', 'torsa'];
  for (let i = 0; i < MAX_TEAMS; i++) {
    const id = ids[i];
    const f = id && FactionManifests[id] && FactionManifests[id].active ? FactionManifests[id] : FactionManifests[base[i & 1]];
    TeamSlots[i].faction = f; TeamSlots[i].active = i < Math.min(ids.length, 2);
  }
}

/** Faction manifest of team `team` (clamped into the bound slots). */
export function factionOf(team: number): FactionManifest { return TeamSlots[team >= 0 && team < MAX_TEAMS ? team : 0].faction; }
/** Upper-case banner name of a team ('PAMPALONA'). */
export function teamName(team: number): string { return factionOf(team).teamName; }
/** Title-case display name of a team ('Pampalona'). */
export function teamDisplayName(team: number): string { return factionOf(team).displayName; }
/** Faction manifest by faction id (soldier models, buildings). */
export function factionById(id: string): FactionManifest { return FactionManifests[id] || FactionManifests.pampalona; }

// ================================================================ maps

export interface MapCapabilities { hasDeepOceanNavy: boolean; hasCoastalLittoral: boolean; hasHeavyRunways: boolean; urbanDensity: number }
export interface MapSite { id: string; x: number; z: number }

/** Base-complex zones (M3 rework). */
export type BaseZone = 'PT1_GROUND_DEPOT' | 'PT2_FIXED_WING_AIRFIELD' | 'PT3_HELO_ARTY_RADAR' | 'PT4_NAVAL_HARBOR';
export interface AnchorTransform { x: number; y: number; z: number; yaw: number }
export interface BaseSlot { x: number; z: number; yaw: number; tag: string }

/**
 * Terrain-snapped modular base complex (DATA CONTRACT ONLY). M1 resolves it from the MM1 base geometry so systems
 * can read one shape; the reworked M3 bases will author it directly. No geometry is built from it in M1.
 */
export interface BaseComplexManifest {
  id: string;
  team: number;
  zones: { zone: BaseZone; anchorTransform: AnchorTransform; present: boolean }[];
  anchorTransform: AnchorTransform;
  spawnLanes: BaseSlot[];
  hangarSlots: BaseSlot[];
  repairBays: BaseSlot[];
  dockBerths: BaseSlot[];
}

export interface MapManifest {
  id: string;
  displayName: string;
  sizeMetres: number;
  capabilities: MapCapabilities;
  flags: MapSite[];
  airfields: MapSite[];
  harbors: MapSite[];
  /** Resolved at world build (resolveBaseComplexes); empty in the static manifest. */
  baseComplexes: BaseComplexManifest[];
  entitlementId: EntitlementId;
  active: boolean;
}

export const MapManifests: Record<string, MapManifest> = {
  island_prime: {
    id: 'island_prime', displayName: 'Island Prime', sizeMetres: 2280,
    capabilities: { hasDeepOceanNavy: false, hasCoastalLittoral: true, hasHeavyRunways: true, urbanDensity: 0.35 },
    flags: [], airfields: [], harbors: [], baseComplexes: [], entitlementId: Entitlement.FREE_BASE, active: true,
  },
  city_of_vierris: {
    id: 'city_of_vierris', displayName: 'City of Vierris', sizeMetres: 0,
    capabilities: { hasDeepOceanNavy: false, hasCoastalLittoral: false, hasHeavyRunways: false, urbanDensity: 0.85 },
    flags: [], airfields: [], harbors: [], baseComplexes: [], entitlementId: Entitlement.PACK_VIERRIS, active: false,
  },
};

export function selectableMaps(): MapManifest[] { return Object.values(MapManifests).filter((m) => m.active && canSelect(m.entitlementId)); }

/**
 * Fills a map manifest's sites and base complexes from a generated map (MM1 geometry; nothing is built).
 * @param map the GameMap (flags, runways, bases)
 */
export function resolveMapManifest(id: string, map: any): MapManifest {
  const m = MapManifests[id] || MapManifests.island_prime;
  m.flags = (map.flags || []).map((f: any) => ({ id: f.name ?? String(f.id), x: f.x, z: f.z }));
  m.airfields = (map.runways || []).map((r: any, i: number) => ({ id: `RWY${i}${r.team != null ? `-T${r.team}` : ''}`, x: r.x ?? r.cx ?? 0, z: r.z ?? r.cz ?? 0 }));
  m.harbors = (map.flags || []).filter((f: any) => String(f.kind || '').startsWith('harbor')).map((f: any) => ({ id: f.name, x: f.x, z: f.z }));
  m.baseComplexes = resolveBaseComplexes(map);
  return m;
}

const slot = (p: any, tag: string): BaseSlot => ({ x: p.x ?? p[0] ?? 0, z: p.z ?? p[1] ?? 0, yaw: p.yaw ?? 0, tag });

/** BaseComplexManifest per MM1 base: its garages, pads and lanes as slots (schema view over existing geometry). */
export function resolveBaseComplexes(map: any): BaseComplexManifest[] {
  const out: BaseComplexManifest[] = [];
  for (const b of map.bases || []) {
    const a: AnchorTransform = { x: b.x, y: 0, z: b.z, yaw: Math.atan2(b.inland || 1, 0) };
    const g = b.garages || {};
    const repair: BaseSlot[] = [];
    for (const k of ['tanks', 'armoured', 'transport', 'supply', 'artillery', 'missile']) for (const p of g[k] || []) repair.push(slot(p, k));
    const rw = (map.runways || []).find((r: any) => r.team === b.team);
    out.push({
      id: `base-${b.team}`, team: b.team, anchorTransform: a,
      zones: [
        { zone: 'PT1_GROUND_DEPOT', anchorTransform: a, present: true },
        { zone: 'PT2_FIXED_WING_AIRFIELD', anchorTransform: rw ? { x: rw.x ?? a.x, y: 0, z: rw.z ?? a.z, yaw: rw.yaw ?? 0 } : a, present: !!rw },
        { zone: 'PT3_HELO_ARTY_RADAR', anchorTransform: a, present: (b.pads || []).length > 0 },
        { zone: 'PT4_NAVAL_HARBOR', anchorTransform: a, present: false },
      ],
      spawnLanes: (b.lanes || []).map((p: any) => slot(p, 'lane')),
      hangarSlots: (b.stands || []).map((p: any) => slot(p, 'stand')).concat((b.pads || []).map((p: any) => slot(p, 'pad'))),
      repairBays: repair,
      dockBerths: [],
    });
  }
  return out;
}

// ================================================================ world bundle

/** Anything the bundle can release. */
interface Releasable { dispose?: () => void; free?: () => void; clear?: () => void; reset?: () => void }

/**
 * Owns a match's world resources and releases them deterministically on match exit / map change: Rapier world
 * (static colliders), voxel volumes, instanced debris, smoke / cover grids, radio and observation rings, and every
 * GPU geometry / material / texture in the scene. `resetTransient()` is the restart path (same map): rings and
 * pools are cleared in place, the static world kept.
 */
export class WorldBundle {
  readonly map: MapManifest;
  disposed = false;
  /** Resource counts released by the last dispose (tests read it). */
  released = { geometries: 0, materials: 0, textures: 0, colliders: 0, rings: 0 };
  private readonly game: any;
  private readonly onDispose: (() => void)[] = [];

  constructor(game: any, mapId = 'island_prime') {
    this.game = game;
    this.map = resolveMapManifest(mapId, game.map);
  }

  /** Registers extra teardown (systems that own their own GPU resources). */
  own(fn: () => void): void { this.onDispose.push(fn); }

  /** Restart on the same map: clears transient rings and pools in place (no reallocation). */
  resetTransient(): number {
    const g = this.game; let n = 0;
    const tryReset = (o: Releasable | undefined | null) => { if (!o) return; if (o.reset) { o.reset(); n++; } else if (o.clear) { o.clear(); n++; } };
    tryReset(g.replay); tryReset(g.radioLog); tryReset(g.radioDialogue); tryReset(g.pose); tryReset(g.ragdoll); tryReset(g.recoil); tryReset(g.anatomy); tryReset(g.downed); tryReset(g.conditionHud); tryReset(g.traumaFx); tryReset(g.hospital); tryReset(g.sensors); tryReset(g.optics); tryReset(g.staging);
    if (g.ai) tryReset(g.ai.board);
    return n;
  }

  /** Releases everything (match exit / map change). Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const g = this.game, R = this.released;
    for (const fn of this.onDispose.splice(0)) { try { fn(); } catch { /* keep going */ } }
    R.rings = this.resetTransient();
    // GPU: every geometry / material / texture reachable from the scene, once each.
    const scene = g.render && g.render.scene;
    if (scene) {
      const seen = new Set<any>();
      const freeMat = (m: any) => {
        if (!m || seen.has(m)) return; seen.add(m);
        for (const k in m) { const t = m[k]; if (t && t.isTexture && !seen.has(t)) { seen.add(t); t.dispose(); R.textures++; } }
        m.dispose(); R.materials++;
      };
      scene.traverse((o: any) => {
        if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); R.geometries++; }
        if (o.material) { if (Array.isArray(o.material)) o.material.forEach(freeMat); else freeMat(o.material); }
      });
      scene.clear();
    }
    // Physics: the Rapier world owns every static collider.
    const w = g.physics && g.physics.world;
    if (w) { try { R.colliders = w.colliders ? w.colliders.len() : 0; } catch { /* old API */ } w.free(); g.physics.world = null; }
    for (const k of ['voxels', 'coverGrid', 'smoke', 'gear', 'particles']) { const o = g[k] as Releasable | undefined; if (o && o.dispose) o.dispose(); }
    if (g.render && g.render.renderer) g.render.renderer.renderLists.dispose();
  }
}

/** Vehicle display name helper for manifests (registry-backed). */
export function vehicleName(key: string): string { return VehicleRegistry[key]?.name ?? key; }
