import { settle } from '../core/shape.ts';
import { AirLedger } from './air-ledger.js';
import { Airspace } from '../ai/airspace.js';
import { VehicleDamageSystem, armourOfDef, ERA_KE, ERA_CE } from '../entities/vehicle-damage.ts';
import { setArmourSource, capabilityStats } from '../ai/capability.ts';
import { applyNamingRegistry, PMCRegistry, PMC_SIZE_M1 } from '../data/naming-registry.ts';
import { VEHICLE_DEFS as _VDEFS } from '../entities/vehicle-defs.js';
import { WEAPONS as _WDEFS } from '../entities/weapons.js';
// MM1: display names, HUD labels and callsigns from the user-authored registry (sim ids untouched).
applyNamingRegistry(_VDEFS, _WDEFS);
import { IndirectFire, AmmoPools, GearPickups } from './ballistics.ts';
import { tierKey } from '../core/quality.js';
import { meter, PHYS, VEH, SHIPS, AIR, AI, MEN, NAV, FX, OTHER, S_MOVE, S_CREW, S_GUNS, S_OPS, S_PLACE, S_DRAW } from './frame-meter.js';
import { RenderStats, GpuTimer } from './render-stats.js';
import { VoxelDestruction } from '../world/voxel-destruction.ts';
import { DynamicCoverGrid } from './navigation.js';
import { ProceduralTrenchBuilder } from './trenches.js';
import * as THREE from 'three';
import { CONFIG, MAX_SUBSTEPS, chosenSubsteps, defaultSubsteps } from '../core/config.js';
import { EventBus } from '../core/event-bus.js';
import { StateStore } from '../core/state-store.js';
import { generateMap } from '../world/map-generator.js';
import { PhysicsSystem } from './physics.js';
import { NavigationSystem } from './navigation.js';
import { StructureSystem } from './structures.js';
import { AtmosphereSystem } from './atmosphere.js';
import { FlashlightSystem } from './flashlights.js';
import { FireSystem } from './fires.js';
import { ExplosionSystem } from './explosions.js';
import { AirTraffic } from '../ai/air-traffic.js';
import { EnvironmentState } from './environment-state.js';
import { BaseDefenceSystem } from './base-defence.js';
import { RenderSystem } from './renderer.js';
import { ChunkManager } from './chunk-manager.js';
import { TreeMotion } from './tree-motion.js';
import { RocketFX } from './rocket-fx.js';
import { ParticleSystem } from './particles.js';
import { SoldierRenderer } from './soldier-renderer.js';
import { Water, setSea } from './water.js';
import { goggleTierFor, packInstance, InstanceBit, SoldierPoseBuffers } from '../entities/soldier-skeleton.ts';
import { ActiveRagdoll } from '../physics/active-ragdoll.ts';
import { BipedTier } from '../physics/biped-tier.ts';
import { PoseCtx } from '../entities/soldier-rig.js';
import { groundAt } from '../entities/soldier.js';
import { RecoilSolver } from '../weapons/recoil-solver.ts';
import { Anatomy } from './anatomy.ts';
import { DiegeticSensors } from '../render/diegetic-sensors.ts';
import { Conversation } from '../ai/conversation.ts';
import { RespawnStaging } from './respawn-staging.ts';
import { InfantryOptics } from '../render/infantry-optics.ts';
import { VehicleSystem } from './vehicles.js';
import { ShipSystem } from '../naval/ships.js';
import { lodReady } from '../world/mesh-lod.js';
import { ShipCrew, musterNavalCrews } from '../naval/crew.js';
import { NavalWeapons } from '../naval/naval-weapons.js';
import { NavalAir, shipWingSpawns } from '../naval/naval-air.js';
import { DockOps, dockSpawns } from '../naval/dock-ops.js';
import { ShipRaids } from '../naval/ship-raid.js';
import { CoastalBatteries } from '../naval/coastal.js';
import { NavalTasking } from '../naval/naval-ai.js';
import { CraftOps } from '../naval/craft-ops.js';
import { ShipLights } from '../naval/ship-lights.js';
import { CombatSystem } from './combat.js';
import { CaptureSystem } from './capture.js';
import { Soundscape, engineKind } from './soundscape.js';
import { TurretToss } from './turret-toss.js';
import { VehicleScars } from './vehicle-scars.js';
import { AirCrashes } from './air-crashes.js';
import { VehicleBodies } from './vehicle-bodies.js';
import { AudioSystem } from './audio.js';
import { InputSystem } from './input.js';
import { Soldier } from '../entities/soldier.js';
import { Inventory, defaultKit } from './inventory.js';
import { KitUI } from '../ui/kit-ui.js';
import { Utilities } from './utilities.js';
import { DroneControl } from './drone-control.js';
import { FACTIONS, loadoutFor, classFor, crewCounts, crewPlan, CLASS } from '../entities/factions.js';
import { roleFor, roleWeapon, profileFor, profileSkin, callsign, Role, Profile, STRATEGIC_RESERVE_PER_SIDE, SKIN_AMBULANCE, SKIN_AIRCREW } from '../ai/roles.ts';
import { LogisticsSystem } from './logistics.js';
import { FieldOps } from './field-ops.js';
import { RadioLog } from './radio-log.js';
import { LearningSystem } from './learning.js';
import { LogisticOps } from './logistic-ops.js';
import { VehicleSignals } from './vehicle-signals.js';
import { AIAgent } from '../entities/ai-agent.js';
import { AIDirector } from '../ai/director.ts';
import { PlayerController } from '../entities/player.js';
import { FreeCam } from './freecam.js';
import { ReplaySystem, ReplayTheater } from './replay.ts';
import { Hud } from '../ui/hud.js';
import { WorldBundle, factionOf } from '../core/manifests.ts';
import { RadioDialogue } from '../ai/radio-dialogue.ts';
import { Crowd } from './crowd.js';
import { Hospital, NCU_STAFF } from './hospital.js';
import { TraumaFx } from './trauma-fx.js';
import { ConditionHud } from '../ui/condition-hud.js';
import { Downed } from './downed.js';
import { setPaintDetail } from '../entities/models/kit.js';

const _v = new THREE.Vector3();
const _qi = new THREE.Quaternion();
/** Soldier ids near one vehicle (_roadkill): filled from the AI spatial grid, no allocation. */
const _rk = new Int32Array(1024);
const _tc = new THREE.Vector3(); // a trailer's box centre (_roadkill)
/** Shortest gap between rendered frames (ms): 60 Hz screens draw every refresh, faster ones every other. */
const MIN_FRAME_MS = 1000 / 72;
const IDLE_FRAME_MS = 1000 / 32;
/** The steady 30 FPS lock of a device that cannot hold 60 (Game._pace; a hair under 33.3 ms for rAF jitter). */
const LOCK30_MS = 1000 / 31;
/** What the FPS cap can be set to (0: automatic). */
export const FPS_CAPS = [0, 30, 40, 60];
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));

/**
 * Composition root and frame loop. Systems are constructed in dependency
 * order, talk to each other through the event bus where they can, and are
 * ticked here in one explicit, deterministic sequence.
 */
export class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement} touchLayer
   * @param {'low'|'medium'|'high'} quality
   * @param {(fraction: number, label: string) => void} onProgress
   * @returns {Promise<Game>}
   */
  static async create(canvas, touchLayer, quality, onProgress) {
    const game = new Game();
    await game._init(canvas, touchLayer, quality, onProgress);
    // every parked vehicle's baked model and every shader of the world, behind the loading screen: neither
    // stalls a frame of the match
    game.vehicles.prebakeProxies();
    game.ships.batchParts();
    game.render.warmShaders();
    return game;
  }

  constructor() {
    /** @type {'menu'|'playing'|'paused'|'over'} */
    this.mode = 'menu';
    this.time = 0;
    this._acc = 0;
    /** `?substeps=N` (core/config.js); 0: the usual limit. */
    this.substeps = chosenSubsteps() || defaultSubsteps();
    /** For the debug readout: seconds of play by the clock on the wall and by the game's, physics steps, frames. */
    this.clock = { real: 0, sim: 0, steps: 0, frames: 0 };
    this._last = 0;
    this._raf = 0;
    this._menuAngle = 0;
    this._frame = this._frame.bind(this);
    /** Frames presented a second (FPS readout), measured over half-second windows. */
    this.fps = 0;
    /** The frame rate chosen in the menu (FPS_CAPS; 0 automatic), and when the next frame of it is due. */
    this.fpsCap = 0; this._due = 0;
    settle(this, [], ['_airPicture', 'fireStats']);
  }

  async _init(canvas, touchLayer, quality, onProgress) {
    this.bus = new EventBus();
    this.state = new StateStore(this.bus);
    /** Milestone 5 visual tier ('LOW' | 'MEDIUM' | 'HIGH', src/core/quality.js): never changes ballistics or AI. */
    this.qualityTier = tierKey(quality);

    onProgress(0.05, 'Generating terrain…');
    await nextFrame();
    this.map = generateMap(CONFIG.seed);
    await lodReady;                              // (the mesh simplifier: ships and vehicles build their distant versions with it)

    onProgress(0.25, 'Building physics world…');
    await nextFrame();
    this.physics = await PhysicsSystem.create(this.map);

    onProgress(0.45, 'Generating navigation grid…');
    await nextFrame();
    this.nav = new NavigationSystem(this.map);
    /** Buildings, bridge, piers: colliders, floors, damage states. */
    this.structures = new StructureSystem(this);
    // Start / goal snapping in path searches checks the real walls (see NavigationSystem.nearestFree).
    this.nav.rayClear = (ax, az, bx, bz, h = 1) => {
      const t = this.map.terrain, ay = Math.max(t.height(ax, az), 0) + h, by = Math.max(t.height(bx, bz), 0) + h;
      return this.physics.losClear(ax, ay, az, bx, by, bz);
    };
    this.physics.structures = this.structures;
    this.physics.step(); // rebuild the query structure with the building colliders

    onProgress(0.55, 'Starting renderer…');
    await nextFrame();
    this.render = new RenderSystem(canvas, quality);
    setPaintDetail(!!this.render.quality.ssao); // (the finer camouflage costs vertices: high tier only, never on phones' tiers)
    this.chunks = new ChunkManager(this.render, this.map);
    /** The sea: swells, depth colour, surf and foam (water.js). */
    this.water = new Water(this.render, this.map.terrain);
    setSea(this.water);
    this.particles = new ParticleSystem(this.render);
    this.rocketFX = new RocketFX(this.render);

    onProgress(0.7, 'Mustering forces…');
    await nextFrame();
    /** @type {Soldier[]} */
    this.soldiers = [];
    const override = parseInt(new URLSearchParams(location.search).get('bots') || '', 10);
    const perTeam = Number.isFinite(override) && override > 1 ? override : CONFIG.match.soldiersPerTeam;
    for (let team = 0; team < 2; team++) {
      const faction = FACTIONS[CONFIG.teams[team].faction];
      const cc = crewCounts(faction, perTeam), plan = crewPlan(faction, perTeam);
      const infantry = perTeam - cc.crew - cc.pilots;
      let linzaCrew = 0, mechN = 0;
      for (let i = 0; i < perTeam; i++) {
        // The human takes the second slot of the first fire team (a rifleman, never squad leader).
        const isPlayer = team === 0 && i === 1;
        const cls = classFor(faction, i, perTeam);
        // Role (Milestone 3): the job and the skin on top of the class; role weapons replace the faction rifle.
        let [role, skin0, sfTeam, squadKind] = isPlayer ? [0, 0, -1, 0] : roleFor(i, cls, infantry);
        // Profile (Milestone 4): the sub-role, from the class, the vehicle an operator is mustered for, the SF slot.
        const veh = cls === CLASS.PILOT ? plan.pilots[i - infantry - cc.crew] || '' : cls === CLASS.CREWMAN ? plan.crew[i - infantry] || '' : '';
        // Each ambulance musters a driver (VeOp, M.) and an attendant medic.
        if (veh === 'linza' && (linzaCrew++ & 1)) { role = Role.MEDIC; skin0 = Role.MEDIC; }
        // Combat mechanics, in turn: field (a repair post), tank desant (riding a tank), aviation (with the aircraft).
        const mechK = role === Role.MECHANIC ? mechN++ % 3 : -1;
        const profile = profileFor(role, cls, veh, role === Role.SF ? i % 6 : -1, mechK === 2);
        const skin = isPlayer ? 0 : profileSkin(profile, role, sfTeam, skin0 !== role && role === Role.MORTAR);
        const added = this._addSoldier(team, isPlayer, faction, i, cls, role, skin, sfTeam, squadKind, profile, veh, false);
        const sol = added || this.soldiers[this.soldiers.length - 1];
        if (mechK === 1 && sol) { sol.desant = true; sol.desantV = -1; }
      }
    }
    // M1 contracted PMC detachments (replace the anonymous permadeath reserve): two per side, PMC_SIZE_M1 contractors
    // each, held off-map on retainer until the commander activates the contract (IMPORTANCE >= 80 % or an HQ crisis).
    // Each detachment is five fire teams of five whose roles follow the contract's role mix; contractors are
    // permadeath (a compromised detachment is never replaced).
    const pmcSize = new URLSearchParams(location.search).has('noreserves') ? 0 : Math.min(PMC_SIZE_M1, STRATEGIC_RESERVE_PER_SIDE >> 1);
    const FT = [CLASS.LEADER, CLASS.RIFLEMAN, CLASS.AT, CLASS.SUPPORT, CLASS.SPOTTER];
    const MIX = {
      HEAVY_ASSAULT: [Role.SOLDIER, Role.SHOCK, Role.SOLDIER, Role.BREACHER, Role.MEDIC],
      ANTI_ARMOR: [Role.SOLDIER, Role.SOLDIER, Role.SOLDIER, Role.MEDIC, Role.SCOUT],
      RECON_SNIPER: [Role.SCOUT, Role.SNIPER, Role.SOLDIER, Role.MEDIC, Role.MARKSMAN],
      AIRBORNE_QRF: [Role.SOLDIER, Role.SHOCK, Role.SOLDIER, Role.MEDIC, Role.MARKSMAN],
    };
    for (let team = 0; team < 2; team++) {
      const faction = FACTIONS[CONFIG.teams[team].faction], fm = factionOf(team);
      for (let d = 0; d < 2; d++) {
        const pm = PMCRegistry[fm.pmcContracts[d]], mix = MIX[pm ? pm.roleMix : 'HEAVY_ASSAULT'];
        for (let i = 0; i < pmcSize; i++) {
          const k = i % 5, cls = FT[k], role = mix[k];
          const profile = profileFor(role, cls);
          const skin = profileSkin(profile, role, -1, false);
          const s = this._addSoldier(team, false, faction, i + 6, cls, role, skin, -1, 1, profile, '', true);
          s.pmc = d; s.pmcKit = pm ? pm.contractorKitBits : 0; s.squadBreak = k === 0;
          s.goggle = goggleTierFor(profile, k === 0, true); s.gear = packInstance(0, s.goggle, s.pmcKit, k === 0 ? InstanceBit.LEADER : 0);
          s.callsign = `${pm ? pm.callsign : 'PMC'} ${s.callsign}`;
        }
      }
    }
    // Non-combat units (NCUs): soldiers on the battlefield (they can be shot, wounded, captured) whose behaviour is cut
    // down to one job — per side, the field hospital's staff and the medevac pilot (hospital.js drives them; no combat
    // AI, no squad).
    for (let team = 0; team < 2; team++) {
      const faction = FACTIONS[CONFIG.teams[team].faction];
      for (let k = 0; k < NCU_STAFF.length; k++) {
        const st = NCU_STAFF[k], pilot = st.kind === 'PILOT';
        const s = this._addSoldier(team, false, faction, 1, pilot ? CLASS.PILOT : CLASS.RIFLEMAN, Role.MEDIC, pilot ? SKIN_AIRCREW : SKIN_AMBULANCE, -1, 0, pilot ? Profile.VEOP_PILOT : Profile.VEOP_MEDICAL, '', false);
        s.ncu = k + 1; s.ncuKind = st.kind; s.callsign = st.callsign; s.goggle = 0; s.gear = packInstance(0, 0, st.kit || 0, 0);
      }
      // VeOp, Amb.: the five ambulance drivers of the field hospital. Their one job is the wheel of an ambulance
      // (the MEDEVAC runs: vehicle-orchestrator ctlMedevac, medical.js); they drive nothing else and redeploy at the
      // hospital's ambulance stands.
      for (let k = 0; k < 5; k++) {
        const s = this._addSoldier(team, false, faction, 1, CLASS.CREWMAN, Role.OPERATOR, SKIN_AMBULANCE, -1, 0, Profile.VEOP_MEDICAL, faction.code === 'T' ? 'linza' : 'pim997', false);
        s.ncuAmb = true; s.callsign = 'VeOp, Amb.'; s.goggle = 0; s.gear = packInstance(0, 0, 0, 0);
      }
    }
    // Ships' companies: the NCUs and a bot per weapon system of every warship (naval/crew.js; no combat AI).
    musterNavalCrews((team, cls, role, skin, profile) => this._addSoldier(team, false, FACTIONS[CONFIG.teams[team].faction], 1, cls, role, skin, -1, 0, profile, '', false));
    this.player = /** @type {Soldier} */ (this.soldiers.find((s) => s.isPlayer));
    /** M2 pose / impulse buffers (1,000 slots; written in M1, integrated from M2). */
    this.pose = new SoldierPoseBuffers();
    for (const s of this.soldiers) if (s.id < this.pose.goggleTier.length) this.pose.goggleTier[s.id] = s.goggle;
    /** M2-2 PD active ragdoll (16 bodies per soldier), 70-30 recoil solver; M2-3 anatomy. */
    this.ragdoll = new ActiveRagdoll(this);
    /** Injury tier: whole rigid-body ragdolls for the badly hurt, the downed and the dying near the camera (biped.ts, biped-tier.ts). */
    this.bipeds = new BipedTier(this, 1024);
    // (weak devices simulate fewer whole bodies; the rest keep the balance layer over the procedural rig)
    this.bipeds.maxLive = this.bipeds.liveCap = this.qualityTier === 'LOW' ? 8 : this.qualityTier === 'MEDIUM' ? 14 : 24;
    this.bipeds.budgetMs = this.qualityTier === 'LOW' ? 1.5 : this.qualityTier === 'MEDIUM' ? 2 : 3;
    this.recoil = new RecoilSolver(this);
    this.anatomy = new Anatomy(this);
    for (const s of this.soldiers) if (s.id < this.anatomy.helmet.length) this.anatomy.armour(s);
    this.bus.on('spawn', (s) => { if (s && s.id !== undefined && s.id < this.anatomy.helmet.length) { this.anatomy.spawn(s); this.ragdoll.clear(s.id); } });
    /** The downed state: crawl / scoot / roll, firing back, paracord, drag styles, playing dead, body checks (downed.js). */
    this.downed = new Downed(this);
    this.soldierRenderer = new SoldierRenderer(this.render, this.soldiers, this.map.terrain);
    this.soldierRenderer.pose = this.pose;
    this.soldierRenderer.ragdoll = this.ragdoll;
    this.soldierRenderer.bipeds = this.bipeds;
    this.soldierRenderer.anatomy = this.anatomy;
    /** Blood and gore (combat.damageSoldier → onHit); gore level from the menu. */
    this.traumaFx = new TraumaFx(this);
    this.soldierRenderer.recoil = this.recoil;
    // (the warships' air wings start on their decks: naval-air.js)
    shipWingSpawns(this.map);
    dockSpawns(this.map);
    this.vehicles = new VehicleSystem(this);
    /** Time of day and weather (lighting, lamps, rain, sight for the AI). */
    this.atmosphere = new AtmosphereSystem(this);
    this.flashlights = new FlashlightSystem(this);
    this.fires = new FireSystem(this);
    this.explosions = new ExplosionSystem(this);
    this.atc = new AirTraffic(this);
    this.environment = new EnvironmentState(this);
    this.bus.on('atmosphere', () => this.environment.syncFromAtmosphere());
    this.combat = new CombatSystem(this);
    /** Naval vessels: six warships per side (never respawned) and the respawnable craft (RHIBs, landing craft, missile and patrol boats); module damage, flooding, sinking (naval/ships.js). */
    this.ships = new ShipSystem(this);
    // (vehicles and ships skipped whole by the renderer while out of the view and every shadow cascade drawn)
    this.render.cullLists = [this.vehicles.list, this.ships.list];
    this.shipCrew = new ShipCrew(this);
    this.shipLights = new ShipLights(this);
    this.navalWeapons = new NavalWeapons(this);
    this.navalAir = new NavalAir(this);
    /** Dock ships alongside: embarked vehicles driven out and back over the stern ramp (naval/dock-ops.js). */
    this.dockOps = new DockOps(this);
    this.shipRaids = new ShipRaids(this);
    /** Coastal batteries at the bases, the harbour objectives and PAPA (naval/coastal.js). */
    this.coastal = new CoastalBatteries(this);
    /** Naval tasking: patrols, surface actions, retiring, amphibious assaults (naval/naval-ai.js). */
    this.navalAI = new NavalTasking(this);
    /** Respawnable craft at work: landings, lifts, helicopter transfers, rescue, missile strikes (naval/craft-ops.js). */
    this.craftOps = new CraftOps(this);
    /** Milestone 5: module damage, crew seats, cook-offs, fires, flooding, smoke launchers, tows (vehicle-damage.ts). */
    this.vdmg = new VehicleDamageSystem(this);
    this.turretTosser = new TurretToss(this);
    this.vehicleScars = new VehicleScars(this);
    this.airCrashes = new AirCrashes(this);
    this.vehicleBodies = new VehicleBodies(this);
    /** Air operations ledger: whether air activity worked (air-ledger.js). */
    this.airLedger = new AirLedger(this);
    this.airspace = new Airspace(this);
    setArmourSource(armourOfDef, ERA_KE, ERA_CE); // MM1 destructive capability assessment (ai/capability.ts)
    this.capability = capabilityStats;
    /** Milestone 5 indirect fire: CEP, forward-observer correction, 96L6E counter-battery (ballistics.ts). */
    this.indirect = new IndirectFire(this);
    /** Milestone 5 tracked ammunition per soldier (MM1 capacity, mirrored at the MLP's 2 Hz). */
    this.ammoPools = new AmmoPools();
    /** Ground gear of the fallen (fixed 128-slot ring): battlefield scavenging. */
    this.gear = new GearPickups();
    this.bus.on('kill', (_a, v) => { if (v && v.kind === 'soldier' && v.rifle) this.gear.drop(v.pos.x, v.pos.z, Math.max(0, (v.rifle.ammo | 0) + Math.min(400, v.rifle.reserve === Infinity ? 0 : v.rifle.reserve | 0)), v.launcher ? Math.max(0, (v.launcher.ammo | 0) + (v.launcher.reserve | 0)) : 0, v.team, this.time); });
    /** Milestone 5: 4 m dynamic cover (craters, rubble, felled trees, wrecks) and voxel destruction. */
    this.coverGrid = new DynamicCoverGrid(this);
    this.voxels = new VoxelDestruction(this);
    /** Wash, blasts, bumpers and falling: what moves the trees (tree-motion.js). */
    this.chunks.treeMotion = new TreeMotion(this, this.chunks.trees);
    /** Milestone 5: procedural trench networks dug from engineers' trench sites. */
    this.trenches = new ProceduralTrenchBuilder(this);
    this.vehicles.ctx.vdmg = this.vdmg;
    this.capture = new CaptureSystem(this);
    /** Autonomous base SAM sites, bridge repairs by engineers. */
    this.baseDefence = new BaseDefenceSystem(this);
    /** Combined-arms AI: perception, utility brains, squads, convoys, crews and the tactical radio. */
    /** Finite supply economy: location stocks, two-bay supply zones, crates, truck drops, vehicle resupply. */
    this.logistics = new LogisticsSystem(this);
    this.ai = new AIDirector(/** @type {any} */ (this), (s) => /** @type {any} */ (new AIAgent(this, /** @type {Soldier} */ (s))),
      { seed: CONFIG.seed, waterLevel: CONFIG.world.waterLevel });
    // M2-2: what poseSoldier reads (active ragdoll offsets, muzzle climb, physical actions, terrain slope).
    Object.assign(PoseCtx, { theta: this.ragdoll.theta, awake: this.ragdoll.awake, muzzle: this.recoil.muzzle, act: this.ai.physical ? this.ai.physical.physicalAction : null, terrain: this.map.terrain,
      // procedural gait: the ground under each foot (terrain, decks, floors, stairs) and leg wounds (a limp)
      ground: (x, z, y) => groundAt(this.map.terrain, this.physics ? this.physics.structures : null, x, z, y + 0.5),
      wounds: this.anatomy.wounds, mobility: this.anatomy.mobilityPenalty });
    /** Field operations: engineering, mines, mortars, special forces, morale, casualties, POWs, emergent tactics. */
    this.fieldOps = new FieldOps(this);
    /** Organic Anatomy: base hospitals, the 5-casualty evacuation flights, hospital workers (hospital.js). */
    this.hospital = new Hospital(this);
    /** Milestone 4: logistic operations (routine duty vs operational mission) read from what logistics is doing. */
    this.logisticOps = new LogisticOps(this);
    /** Reward-modulated real-time Micro-MLP (soldier 14→8→6 nets, faction doctrine, commander 10→6→5 net). */
    this.learning = new LearningSystem(this);
    /** Conversational radio log (calls, acknowledgements, outcomes) read by the HUD's radio panel. */
    /** M1 radio rework: 14 channels, 512-slot rings per side, orders / COM / CREW / commissions (radio-dialogue.ts). */
    this.radioDialogue = new RadioDialogue(this);
    this.radioDialogue.talk = new Conversation(this, this.radioDialogue);
    this.radioLog = new RadioLog(this);
    /** Milestone 4: brake / turn / hazard lamps on ground vehicles (one instanced draw). */
    this.vehicleSignals = new VehicleSignals(this);
    this.audio = new AudioSystem(this.bus);
    this.soundscape = new Soundscape(this);
    this.input = new InputSystem(touchLayer);
    this.playerCtl = new PlayerController(this, this.player);
    /** Free camera (CAM button / B). */
    this.freecam = new FreeCam(this);
    /** M1-7 replay: 5 Hz binary delta recording (always on) and the theater viewer. */
    this.replay = new ReplaySystem(this);
    this.theater = new ReplayTheater(this, this.replay);
    /** M2-4: the diegetic sensor veil (vehicle optics) and infantry optics (goggles, helmet camera, IR laser). */
    this.sensors = new DiegeticSensors(this);
    this.optics = new InfantryOptics(this);
    this.staging = new RespawnStaging(this);
    /** One frame's draw calls and triangles by owner, sampled on request (debug HUD, tools/render-audit.mjs). */
    this.renderStats = new RenderStats(this);
    this.gpuTimer = new GpuTimer(this.render.renderer.getContext());
    this.hud = new Hud(this);
    this.conditionHud = new ConditionHud(this);
    /** G2 / G3: kits, the bag and looting; the loadout / bag / loot panels. */
    this.inventory = new Inventory(this);
    this.kitUI = new KitUI(this);
    /** G10: throwables, mines, FPV drones, anti-drone tools, flares, glow sticks. */
    this.utilities = new Utilities(this);
    /** The player's FPV drone: controls, camera, OSD, video link. */
    this.droneCtl = new DroneControl(this);
    this.bus.on('flashbang', (k) => this.hud.flash(k));
    {
      const kits = new Map();
      const kitOf = (s) => { const k = `${s.cls}|${s.role}`; if (!kits.has(k)) kits.set(k, defaultKit(s.cls, s.role)); return kits.get(k); };
      this.bus.on('spawn', (s) => {
        if (!s || !s.weapons) return;
        if (s.isPlayer) {
          // the player's own loadout (menu), on every spawn
          const L = this.kitUI.loadoutFor(s.team), ids = [L.primary, L.secondary, L.heavy].filter(Boolean);
          if (ids.join() !== s.weapons.map((w) => w.id).join()) { s.setLoadout(ids); for (const w of s.weapons) w.refill(); }
          s.attach = L.att;
          this.inventory.equip(s, L.kit);
        } else this.inventory.equip(s, kitOf(s));
      });
      for (const s of this.soldiers) if (!s.isPlayer) this.inventory.equip(s, kitOf(s));
      this.bus.on('kill', (a, v) => this.inventory.onKill(v));
    }
    for (const f of this.capture.flags) this.chunks.setFlagOwner(f.id, f.owner);
    this.bus.on('match:over', (winner) => this._onMatchOver(winner));

    /** M1: the match's world resources (map manifest, base-complex view, deterministic dispose). */
    this.world = new WorldBundle(this, 'island_prime');

    this._registerState();
    this._muster();
    this._initial = this.state.snapshot();

    onProgress(0.85, 'Streaming world…');
    await nextFrame();
    const centre = this._centreFlag();
    this.render.camera.position.set(centre.x, centre.y + 50, centre.z - 100);
    this.chunks.update(0, this.render.camera.position, true);
    // MM1 startup geometry sync: every building's colliders, nav doorways and floor grids agree with its parts.
    this.syncReport = this.geometrySync();
    // Compile shaders up-front so the first combat frames do not hitch.
    this.render.renderer.compile(this.render.scene, this.render.camera);
    onProgress(1, 'Ready');
  }

  /** Creates one soldier with his class, role, profile and loadout (muster). */
  _addSoldier(team, isPlayer, faction, i, cls, role, skin, sfTeam, squadKind, profile, veh, reserve) {
    const loadout = loadoutFor(faction, i, isPlayer, cls, isPlayer ? 0 : role, !isPlayer && profile === Profile.SF_SNIPER);
    const s = new Soldier(this.soldiers.length, team, isPlayer, loadout);
    s.cls = cls;
    s.role = role; s.skin = skin; s.sfTeam = sfTeam; s.squadKind = squadKind;
    s.profile = profile; s.musterVeh = veh; s.callsign = callsign(profile, role, cls === CLASS.LEADER);
    s.goggle = goggleTierFor(profile, cls === CLASS.LEADER, false); s.gear = packInstance(0, s.goggle, 0, cls === CLASS.LEADER ? InstanceBit.LEADER : 0);
    s.reserve = reserve; s.permadeath = reserve; s.committed = !reserve;
    this.soldiers.push(s);
    return s;
  }

  /** Wires every stateful system into the state store. */
  _registerState() {
    const st = this.state;
    st.register('match', {
      serialize: () => ({ time: this.time }),
      deserialize: (d) => { this.time = d.time; },
    });
    st.register('props', {
      serialize: () => this.map.props.filter((p) => p.destructible && !p.alive).map((p) => p.id),
      deserialize: (dead) => {
        const set = new Set(dead);
        for (const p of this.map.props) {
          if (!p.destructible) continue;
          const alive = !set.has(p.id);
          if (alive && !p.alive) { this.physics.createPropCollider(p); this.nav.stampProp(p, 1); p.hp = p.maxHp; }
          else if (!alive && p.alive) { this.physics.removeProp(p); this.nav.stampProp(p, -1); }
          p.alive = alive;
        }
        this.chunks.refreshDestructibles();
      },
    });
    st.register('structures', this.structures);
    // (ships before vehicles: the aircraft saved on a deck come back onto that deck where the ship lies)
    st.register('ships', this.ships);
    st.register('vehicles', this.vehicles);
    st.register('capture', this.capture);
    st.register('logistics', this.logistics);
    st.register('soldiers', {
      serialize: () => this.soldiers.map((s) => s.serialize()),
      deserialize: (list) => {
        list.forEach((d, i) => {
          const s = this.soldiers[i];
          if (!s) return;
          s.deserialize(d);
          if (s.ai) s.ai.reset();
          // back in his seat (vehicles are restored first, with their seats empty)
          const veh = d.v && s.alive ? this.vehicles.list[d.v[0]] : null;
          if (veh && veh.alive && !veh.seats[d.v[1]]) veh.enter(s, d.v[1]);
        });
        this.ai.reset();
        this.combat.projectiles.releaseAll();
      },
    });
  }

  /** Initial deployment: bots trickle in at their flags, the player waits for DEPLOY. */
  _muster() {
    for (const s of this.soldiers) {
      s.alive = false;
      s.respawnTimer = s.isPlayer ? 0 : Math.random() * 2.5;
    }
  }

  /**
   * Picks a spawn point and places the soldier: the owned objective closest
   * to his squad's objective, or his side's military base (always available;
   * everyone's first deployment is at the base). At the base, infantry
   * muster between the barracks, crews at the vehicle park and pilots on the
   * flight line.
   */
  spawnSoldier(s) {
    // NCUs come back to their job (the hospital staff at the hospital; the pilot when his next flight leaves)
    if (s.naval) { this.shipCrew.spawn(s); return; }
    if (s.ncu) { if (this.hospital) this.hospital.respawnNcu(s); else s.respawnTimer = 5; return; }
    if (s.ncuAmb && this.hospital && this.hospital.spawnAmb(s)) return;
    const flags = this.capture.flags, objective = s.squad ? s.squad.objective : null;
    let best = null, bestScore = 1e9;
    // Without an objective: the frontline flag (ours, closest to a flag we do not hold) rather than the far HQ.
    const front = (f) => { let d = 1e9; for (const o of flags) if (o.owner !== s.team && !o.base) d = Math.min(d, Math.hypot(o.x - f.x, o.z - f.z)); return d; };
    for (const f of flags) {
      if (f.owner !== s.team) continue;
      let score = objective ? Math.hypot(f.x - objective.x, f.z - objective.z) : (f.base ? 260 : 0) + front(f) * 0.5 + Math.random() * 60;
      // Not into a flag under attack, nor one so close to the enemy that it is the front line itself.
      if (front(f) < 140 && !f.base) score += 220;
      if (f.contestedBy >= 0) score += 150; // avoid spawning into a firefight when possible
      if (f === objective) score += 60;
      if (score < bestScore) { bestScore = score; best = f; }
    }
    // Crewmen and pilots deploy beside a vehicle of their side that still needs a crew.
    const crewFlag = s.ai ? this.ai.crewSpawnFlag(s) : null;
    if (crewFlag) best = crewFlag;
    const base = this.map.bases[s.team];
    if (!best) best = flags[base.flag];
    // Forward barracks (engineer-built) nearer the squad's objective: reinforce from there.
    const fb = !crewFlag && this.fieldOps ? this.fieldOps.barracksFor(s, objective, objective ? Math.hypot(best.x - objective.x, best.z - objective.z) - 80 : 0) : null;
    // M1 PMC insertion: paradrop (250 m, canopy) or fast-rope (25 m, rope) onto the contract's drop point.
    if (s.reserve && s.pmcInsert) {
      const a = Math.random() * Math.PI * 2, r = 6 + Math.random() * (s.pmcInsert === 1 ? 40 : 10);
      const x = s.pmcX + Math.cos(a) * r, z = s.pmcZ + Math.sin(a) * r, gy = this.map.terrain.baseHeight(x, z);
      s.spawn(x, gy + (s.pmcInsert === 1 ? 250 : 25), z, Math.atan2(-x, -z));
      s.grounded = false; s.velY = 0; if (s.pmcInsert === 1) s.parachute = true; else s.rappel = true;
      s.downed = false; s.pow = 0; s.everSpawned = true; if (s.ai) s.ai.reset(); this.bus.emit('spawn', s); return;
    }
    if (fb && !s.reserve) { s.everSpawned = true; const x = fb.x + (Math.random() - 0.5) * 8, z = fb.z + (Math.random() - 0.5) * 8; s.spawn(x, this.map.terrain.baseHeight(x, z), z, fb.yaw); s.downed = false; s.pow = 0; if (s.ai) s.ai.reset(); this.bus.emit('spawn', s); return; }
    let cx = best.x, cz = best.z, spread = 13;
    if (best.base) {
      const crew = s.cls === 5, pilot = s.cls === 6;
      const area = pilot ? base.aircraft : crew ? base.vehicles : base.infantry;
      cx = area.x; cz = area.z; spread = pilot ? 10 : 16;
      // M2-5: bot infantry reinforce in waves (staging formation, loadout check, ground / paratroop / helo).
      if (!crew && !pilot && this.staging && this.staging.intercept(s, base)) return;
      // Infantry deploy inside the barracks (a spawn point on a ground floor, a step from it).
      if (!crew && !pilot && base.spawnPoints && base.spawnPoints.length) {
        const sp = base.spawnPoints[Math.floor(Math.random() * base.spawnPoints.length)];
        cx = sp.x; cz = sp.z; spread = 0.6;
      }
    }
    let x = cx, z = cz;
    for (let tries = 0; tries < 16; tries++) {
      const a = Math.random() * Math.PI * 2, r = (spread < 2 ? 0 : 4) + Math.random() * spread;
      x = cx + Math.cos(a) * r; z = cz + Math.sin(a) * r;
      if (!this.nav.blocked(x, z)) break;
    }
    const face = objective && objective !== best ? Math.atan2(objective.x - x, objective.z - z) : Math.atan2(-x, -z);
    s.spawn(x, this.map.terrain.baseHeight(x, z), z, face);
    s.downed = false; s.pow = 0; s.everSpawned = true;
    if (s.ai) s.ai.reset();
    this.bus.emit('spawn', s);
  }

  /** The central objective (LIMA): menu camera and loading view. */
  _centreFlag() {
    const f = this.capture.flags;
    return f.find((x) => x.name === 'LIMA') || f[Math.floor(f.length / 2)];
  }

  /**
   * Puts the human on `team` by swapping places with one of that team's bots
   * (allowed before deploying, or while dead).
   * @returns {boolean} whether the side changed
   */
  setPlayerTeam(team) {
    const old = this.player;
    if (old.team === team || old.alive) return false;
    const members = this.soldiers.filter((s) => s.team === team && !s.isPlayer);
    const bot = members[1] || members[0];
    if (!bot) return false;
    if (bot.vehicle) bot.vehicle.exit(bot);
    bot.alive = false;
    // The bot's brain moves to the old player soldier, the human takes over the bot.
    this.ai.releaseAgent(bot);
    bot.isPlayer = true; bot.name = 'YOU';
    old.isPlayer = false; old.name = `${CONFIG.teams[old.team].name[0]}-${String(old.id).padStart(3, '0')}`;
    const fOld = FACTIONS[CONFIG.teams[old.team].faction], fNew = FACTIONS[CONFIG.teams[team].faction];
    old.setLoadout(loadoutFor(fOld, old.id, false, old.cls, old.role, old.profile === Profile.SF_SNIPER));
    bot.setLoadout(loadoutFor(fNew, 0, true, bot.cls));
    this.ai.adoptAgent(old);
    old.respawnTimer = Math.random() * 2;
    bot.respawnTimer = 0;
    this.player = bot;
    this.playerCtl.setSoldier(bot);
    this.bus.emit('player:team', team);
    return true;
  }

  // --- Mode transitions -------------------------------------------------------

  deploy() {
    this.audio.unlock();
    this.input.reset();
    this.input.enabled = true;
    if (!this.player.alive) this.player.respawnTimer = 0;
    this.mode = 'playing';
    this.bus.emit('mode', this.mode);
    // (again once the first spawns, sorties and effects have appeared; the loading screen compiled the rest)
    if (!this._warmed) { this._warmed = true; setTimeout(() => this.render.warmShaders(), 6000); setTimeout(() => this.render.warmShaders(), 60000); }
  }

  /**
   * MM1 startup rebake sync: checks every standing building against what was generated from its parts — Rapier
   * colliders (re-created if missing), navigation doorways (re-stamped if a door has no portal), the floor / stair
   * grids of multi-storey buildings, voxel destruction and the 4 m dynamic cover grid — and returns a report (debug
   * overlay, tools/mm1-report.mjs).
   */
  geometrySync() {
    const R = { buildings: 0, colliders: 0, collidersFixed: 0, doors: 0, navFixed: 0, multiStorey: 0, floorGrids: 0, voxelReady: 0, coverCells: 0 };
    const nav = this.nav, fl = this.ai && this.ai.floors, B = this.map.buildings || [];
    const portals = new Map();
    if (nav && nav.portals) for (const p of nav.portals) portals.set(p.b, (portals.get(p.b) || 0) + 1);
    B.forEach((b, bi) => {
      if (!b || b.state >= 2 || b.nonav) return;
      R.buildings++;
      if (b.colliders) {
        if (!b.colliders.length && this.structures && this.structures.rebuildColliders) { this.structures.rebuildColliders(b); if (b.colliders.length) R.collidersFixed++; }
        R.colliders += b.colliders.length;
      }
      const doors = (b.openings || []).filter((o) => o.kind === 'door' && o.floor === 0).length;
      if (doors && !b.deck) {
        R.doors += doors;
        if (nav && !portals.get(b.id)) { nav.stampBuilding(b, -1); nav.stampBuilding(b, 1); R.navFixed++; }
      }
      if ((b.floors || 1) >= 2) { R.multiStorey++; if (fl && fl.top(bi) >= 1) R.floorGrids++; }
      if (this.voxels) R.voxelReady++;
    });
    if (this.coverGrid && this.coverGrid.n) R.coverCells = this.coverGrid.n * this.coverGrid.n;
    return R;
  }

  pause() {
    if (this.mode !== 'playing') return;
    this.mode = 'paused';
    this.input.enabled = false;
    this.input.reset();
    this.audio.setEngine(0, 0);
    if (document.pointerLockElement) document.exitPointerLock();
    this.bus.emit('mode', this.mode);
  }

  resume() {
    if (this.mode !== 'paused') return;
    this.input.reset();
    this.input.enabled = true;
    this.mode = 'playing';
    this._last = performance.now();
    this.bus.emit('mode', this.mode);
  }

  restart() {
    for (const v of this.vehicles.list) for (let i = 0; i < v.seats.length; i++) if (v.seats[i]) v.exit(/** @type {Soldier} */ (v.seats[i]));
    this.state.restore(this._initial);
    for (const s of this.soldiers) { s.kills = 0; s.deaths = 0; }
    this.world.resetTransient();
    this._muster();
    this.time = 0;
    this.mode = 'paused';
    this.resume();
  }

  /** Match exit / map change: stops the loop and releases every world resource (WorldBundle.dispose). */
  disposeWorld() {
    this.stop();
    this.mode = 'menu';
    if (this.world) this.world.dispose();
  }

  /** Restores a quick-save; returns false when there is none or it is incompatible. */
  loadSave() {
    for (const v of this.vehicles.list) for (let i = 0; i < v.seats.length; i++) if (v.seats[i]) v.exit(/** @type {Soldier} */ (v.seats[i]));
    return this.state.load();
  }

  _onMatchOver(winner) {
    this.mode = 'over';
    this.input.enabled = false;
    this.input.reset();
    this.audio.setEngine(0, 0);
    if (document.pointerLockElement) document.exitPointerLock();
    this.bus.emit('mode', this.mode, winner);
  }

  // --- Frame loop ---------------------------------------------------------------

  start() {
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._frame);
  }

  stop() { cancelAnimationFrame(this._raf); }

  /** @param {number} now */
  _frame(now) {
    this._raf = requestAnimationFrame(this._frame);
    // Frame cap (about 60 FPS): on 90-144 Hz screens rendering every refresh doubles the GPU/CPU load for little
    // gain and drives phones and laptops into thermal throttling, which then costs far more frame rate than it won.
    // Menus and pause screens need far less: 30 FPS there keeps the device cool for the match itself.
    const live = this.mode === 'playing' || this.mode === 'over' || this.mode === 'replay';
    const minMs = live ? (this._lock30 ? LOCK30_MS : MIN_FRAME_MS) : IDLE_FRAME_MS;
    this.render.governs = live;
    if (live && this.fpsCap) {
      // The chosen cap, by due times rather than a least gap: 40 on a 60 Hz screen is then one and two refreshes in turn
      // (a least gap of 25 ms would make it 30), and every third refresh on a 120 Hz one.
      const P = 1000 / this.fpsCap, late = now - this._due;
      if (late < -2) return;
      this._due = late < 1.5 ? now + P : Math.max(this._due + P, now + P * 0.3);
    } else if (now - this._last < minMs) return;
    if (live) this._pace(now - this._last, now);
    const passed = (now - this._last) / 1000;
    // (one clock for everything: what the physics may not catch up with, no other part of the game plays either)
    const dt = Math.min(CONFIG.fixedDt * (this.substeps || MAX_SUBSTEPS), Math.max(0.0005, passed));
    // (a longer gap is the game put aside, not a slow frame)
    this.render.frameMs = passed * 1000; this.render.gameMs = this._simMs || 0;
    if (this.mode === 'playing' && passed < 1.5) { this.clock.real += passed; this.clock.sim += dt; this.clock.frames++; }
    this._last = now;
    // FPS readout (hud.js): frames presented over the last half second
    this._fpsN = (this._fpsN || 0) + 1;
    if (!(now - this._fpsT < 500)) { if (this._fpsT) this.fps = Math.round(this._fpsN * 1000 / (now - this._fpsT)); this._fpsN = 0; this._fpsT = now; }
    // (from here, not from `now`: the callback often runs late — the browser waits for the screen or the GPU — and that
    // wait is no work of the main thread)
    const t0 = performance.now();
    if (meter.on) { meter.book(t0, t0 - (this._t0 || t0), this._simMs || 0, this._drawMs || 0, this._meterMs || 0, this.render, this.mode === 'playing'); meter.begin(t0); }
    this._t0 = t0;
    try {
      // (set again by the player's camera when it is at a vehicle seat this frame)
      this.render.seatCamera = false;
      if (this.mode === 'replay') this.theater.view(dt);
      else if (this.mode === 'playing' || this.mode === 'menu') this._simulate(dt);
      else if (this.mode === 'over') this._simulate(dt * 0.25); // slow-motion epilogue
      const t1 = performance.now(), G = this.gpuTimer, timed = meter.on && G.begin();
      this.render.render(dt);
      if (meter.on) meter.end();
      if (timed) G.end();
      this._simMs = t1 - t0; this._drawMs = performance.now() - t1;
      // (main-thread work of the frame: the resolution governor sheds pixels only when the GPU is what is slow)
      const R = this.render, w = performance.now() - t0;
      // (the debug readout's own count, once in two seconds, is no part of the drawing: kept out of both)
      this._meterMs = 0;
      if (this.renderStats.end()) { this._meterMs = performance.now() - t0 - w; meter.sampling = true; }
      R.cpuAvg += (Math.min(w, 250) - R.cpuAvg) * 0.05;
    } catch (err) {
      this.stop();
      this.bus.emit('fatal', err);
      throw err;
    }
  }

  /**
   * Frame pacing for devices that cannot hold the 60 FPS cap: once the render resolution is already down to its
   * floor and frames still come slower than ~38 FPS for 10 s, the loop locks to an even 30 FPS — steady pacing in
   * place of a 30-38 FPS judder (a device that holds 40+ keeps the higher rate), and half the work (heat, battery) for the same picture. Every 45 s it tries 60
   * again for a few seconds and keeps it if the device now copes (cooled down, lighter scene).
   * @param {number} ms time since the last presented frame @param {number} now
   */
  _pace(ms, now) {
    const a = this._paceAvg = (this._paceAvg || 16.7) + (Math.min(ms, 100) - (this._paceAvg || 16.7)) * 0.05;
    if (this.fpsCap) { this._lock30 = false; this._slowT = this._probing = 0; this.render.frameTarget = 1000 / this.fpsCap; return; }
    const r = this.render, atFloor = r.resScale <= r._resMin + 1e-3 || r.cpuBound;
    if (!this._lock30) {
      if (a > 26.3 && atFloor) { if (!this._slowT) this._slowT = now; else if (now - this._slowT > 10000) { this._lock30 = true; this._slowT = 0; this._probeT = now + 45000; } }
      else this._slowT = 0;
      if (this._probing && now - this._probing > 4000) { this._probing = 0; if (a > 24) { this._lock30 = true; this._probeT = now + 45000; } }
    } else if (now > this._probeT) { this._lock30 = false; this._probing = now; this._paceAvg = 16.7; }
    // (the resolution governor aims at the frame time of the rate the loop runs at)
    r.frameTarget = this._lock30 ? 33.3 : 16.7;
  }

  /** One simulation frame. Order matters and is the single source of truth for it. */
  _simulate(dt) {
    this._simT0 = performance.now();
    const playing = this.mode === 'playing';
    this.time += dt;
    const input = this.input, player = this.player;
    // (the debug readout's clock: which part the time from here on goes to)
    const M = meter.on ? meter : null;

    // 1) Intent: human input, then bot brains.
    input.update();
    if (playing) {
      if (input.take('pause')) { if (this.kitUI.open) this.kitUI.close(); else { this.pause(); return; } }
      if (input.take('bag')) { if (this.kitUI.open) this.kitUI.close(); else this.kitUI.openBag(); }
      for (let q = 0; q < 4; q++) if (input.take(`q${q}`)) this.kitUI.useQuick(q);
      if (input.take('freecam')) this.freecam.toggle();
      if (this.freecam.on) this.freecam.update(dt); else this.playerCtl.update(dt);
    }
    if (M) M.to(AI);
    this.ai.update(dt);
    if (M) M.to(AIR);
    this.atc.update(dt);
    this.nav.now = this.time;
    if (M) M.to(NAV);
    this.nav.update();
    if (M) M.to(SHIPS);

    // 2) Fixed-step rigid-body simulation, interpolated for rendering.
    const h = CONFIG.fixedDt;
    // (what is left of a step waits for the next frame. Cut off at the limit instead, a frame of 1.8 steps after one of
    // 1.8 lost 0.6 of a step, and vehicles and ships fell behind the soldiers. `dt` is held to the limit, _frame.)
    this._acc += dt;
    if (M) M.sub(S_MOVE);
    this.ships.update(dt);
    if (M) M.sub(S_CREW);
    this.shipCrew.update(dt);
    if (M) M.sub(S_GUNS);
    this.navalWeapons.update(dt);
    if (M) { M.to(AIR); M.sub(-1); }
    this.navalAir.update(dt);
    if (M) { M.to(SHIPS); M.sub(S_OPS); }
    this.dockOps.update(dt);
    this.shipRaids.update(dt);
    this.coastal.update(dt);
    this.navalAI.update(dt);
    this.craftOps.update(dt);
    let stepped = 0;
    if (M) { M.to(SHIPS); M.sub(-1); }
    const from = M ? M.t : 0;
    while (this._acc >= h) {
      if (M) { M.to(SHIPS); M.steps++; M.sub(S_MOVE); }
      this.ships.fixedUpdate(h);
      if (M) { M.to(AIR); M.sub(-1); }
      this.navalAir.fixedUpdate(h);
      if (M) M.to(VEH);
      this.vehicles.fixedUpdate(h);
      if (M) M.to(PHYS);
      this.physics.step();
      if (M) M.to(VEH);
      this.vehicles.capture();
      this._acc -= h; this.clock.steps++; stepped += h;
    }
    if (M) { M.to(VEH); M.step = M.t - from; }
    if (stepped) this.vehicles.aim(stepped);
    this.vehicles.interpolate(this._acc / h);
    if (M) { M.to(SHIPS); M.sub(S_PLACE); }
    this.ships.carry();
    this.shipCrew.place();
    this.shipRaids.place(); this.navalAI.place(); this.craftOps.place();

    // 3) Kinematic soldiers (seated ones follow their interpolated vehicle).
    if (M) { M.to(MEN); M.sub(-1); }
    this._stepSoldiers(dt, this.time, this.map.terrain, playing);
    if (M) M.to(NAV);
    // soldiers do not overlap (separation pass)
    if (!this.crowd || this.crowd.next.length < this.soldiers.length) this.crowd = new Crowd(Math.max(1024, this.soldiers.length));
    this.crowd.update(this.soldiers);
    if (M) M.to(MEN);
    {
      const cp = this.render.camera.position;
      this.bipeds.update(dt, cp.x, cp.z);
    }
    if (M) M.to(VEH);
    this._roadkill();

    // 4) Combat resolution and match rules.
    if (M) M.to(FX);
    this.combat.update(dt);
    if (M) M.to(MEN);
    this.anatomy.update(dt);
    this.downed.update(dt);
    this.hospital.update(dt);
    this.inventory.update(dt);
    if (M) M.to(OTHER);
    this.utilities.update(dt);
    this.staging.update(dt);
    if (M) M.to(MEN);
    this.recoil.update(dt, this.soldiers.length);
    {
      const cp = this.render.camera.position;
      this.ragdoll.step(dt, cp.x, cp.z, this.player ? this.player.squad : null);
    }
    if (M) M.to(VEH);
    this.vdmg.update(dt);
    this.turretTosser.update(dt);
    this.vehicleScars.update();
    if (M) M.to(AIR);
    this.airCrashes.update(dt);
    this.airspace.update(dt);
    this.airLedger.update(dt);
    if (M) M.to(OTHER);
    this.voxels.update(dt);
    this.baseDefence.update(dt);
    this.capture.update(dt);
    this.logistics.update(dt);
    this.fieldOps.update(dt);
    this.logisticOps.update(dt);
    if (M) M.to(AI);
    this.learning.update(dt);
    if (M) M.to(OTHER);
    this.radioLog.update(dt);
    this.radioDialogue.update(dt);
    this.bus.flush();
    if (playing) this.replay.update(this.time);

    // 5) Presentation.
    const cam = this.render.camera;
    if (this.freecam.on && playing) { /* the free camera placed itself in step 1 */ }
    else if (playing || this.mode === 'over') {
      // M2-4 sensor key: in a vehicle cycles its optics (veil), on foot flips the goggles; J the helmet camera.
      // (VISION button: a tap cycles ON → THERMAL → NIGHT VISION, a long press / M turns the veil off and on)
      if (playing && this.input.take('sensor')) this.bus.emit('notice', this.utilities.piloting ? this.droneCtl.cycleVision() : player.vehicle ? this.sensors.cycle() : this.optics.toggleGoggles());
      // (on foot the same button flips the goggles; its long press runs the helmet camera)
      if (playing && this.input.take('sensorLong')) this.bus.emit('notice', player.vehicle ? this.sensors.toggle() : this.optics.toggleHelmetCam());
      if (playing && this.input.take('helmetcam')) this.bus.emit('notice', this.optics.toggleHelmetCam());
      this.playerCtl.updateCamera(dt);
      // (after the camera: the sight panes sit on the camera's line to the reticle)
      this.sensors.update(dt);
    }
    else this._menuCamera(dt);
    if (M) M.to(VEH);
    this.vehicles.update(dt, cam.position);
    if (M) M.to(VEH);
    this.vehicleSignals.update(dt, cam.position);
    if (M) M.to(OTHER);
    this.environment.update(dt);
    this.flashlights.update(dt, cam);
    if (M) M.to(FX);
    this.fires.update(dt, cam.position);
    this.atmosphere.update(dt, cam.position);
    this.particles.update(dt);
    this.explosions.update(dt);
    this.rocketFX.update(dt, this.atmosphere);
    if (M) M.to(OTHER);
    this.chunks.update(dt, cam.position);
    this.water.update(dt, cam.position, this.time);
    if (M) { M.to(SHIPS); M.sub(S_DRAW); }
    this.ships.render(dt, cam.position);
    this.shipCrew.render(dt, cam.position);
    this.navalWeapons.render(cam.position);
    this.shipLights.render(dt, cam.position);
    if (M) { M.to(OTHER); M.sub(-1); }
    this.water.interact(this, dt, cam.position);
    this.optics.update(dt);
    this.traumaFx.update(dt);
    if (M) M.to(MEN);
    this.soldierRenderer.update(dt, cam, this.playerCtl.firstPerson && playing ? player : null);
    if (M) M.to(OTHER);
    this.audio.setListener(cam.position.x, cam.position.y, cam.position.z, player.yaw);
    this.audio.ambient(dt, this.map.zones, this.atmosphere);
    this.soundscape.update(dt);
    if (playing) {
      const v = player.vehicle;
      if (v && player.alive) {
        const kind = v.def.kind;
        const ek = engineKind(v);
        if (kind === 'heli') this.audio.setEngine(0.5 + v.rotorSpeed * 0.5, v.rotorSpeed, 'heli');
        else if (kind === 'jet') this.audio.setEngine(0.45 + v.rotorSpeed * 0.55, Math.min(1, 0.3 + v.rotorSpeed * 0.5 + v.airspeed / 500), 'jet');
        else this.audio.setEngine(0.55 + Math.min(0.45, Math.abs(v.speed) / 30), Math.min(1, Math.abs(v.speed) / 18 + Math.abs(v.controls.throttle || 0) * 0.25), ek);
      } else if (this.utilities.piloting) {
        // the drone's motors, heard through the pilot's goggles' feed
        const f = this.utilities.piloting.f, k = f.thrust / (f.spec.tw * f.spec.kg * 9.81);
        this.audio.setEngine(0.25 + 0.3 * k, k, 'drone');
      } else this.audio.setEngine(0, 0);
      this.vehicleBodies.update(dt, input);
      const seatMounts = v ? v.mountList(player.seat) : null;
      const aimable = v ? this.playerCtl.mount >= 0 && v.def.mounts[this.playerCtl.mount].turnRate > 0 : true;
      input.setContext({
        jetPilot: !!v && v.def.kind === 'jet' && player.seat === 0 && player.alive, jetThrottle: v ? v.controls.throttle : 0,
        body: this.vehicleBodies.ctx(),
        freecam: this.freecam.on, inVehicle: !!v, canEnter: this.playerCtl.nearVehicle !== null, canSupply: this.playerCtl.nearCrate >= 0, canSwitchSeat: !!v && v.hasFreeSeat(),
        hasWeapon: player.alive && (!v || this.playerCtl.mount >= 0), onFoot: player.alive && !v,
        canAim: player.alive && ((!!v && v.def.kind === 'jet' && player.seat === 0) || (aimable && (!v || this.playerCtl.mount >= 0))),
        canSwap: player.alive && (v ? !!seatMounts && seatMounts.length > 1 : player.weapons.length > 1),
        canGrip: this.playerCtl.gripList.length > 1, canCant: this.playerCtl.canCant, canLoot: !!this.playerCtl.lootTarget, shipAct: this.playerCtl.shipAct ? this.playerCtl.shipAct.label : '', canThrow: this.utilities.canThrow(player.kit),
        optic: !player.alive ? '' : v ? this.sensors.buttonLabel() : this.optics.buttonLabel(),
        drone: this.utilities.piloting ? this._droneCtx(this.utilities.piloting) : null,
        cond: this.conditionHud.ctx,
      });
      this.hud.update(dt);
      this.conditionHud.update(dt);
      this.kitUI.update();
    }
  }

  /** Touch-control context of the drone flown (reused object). */
  _droneCtx(d) {
    const c = this._dc || (this._dc = { kind: '', acro: false, cursor: false, rec: false, camDown: false, lock: false, vision: '' });
    c.kind = d.kind; c.acro = d.f.acro; c.cursor = d.mode === 2; c.rec = d.rec; c.camDown = d.camDown; c.lock = !!d.lock; c.vision = ['TV', 'THERMAL', 'NIGHT'][d.vision];
    return c;
  }

  /** Slow orbit over the central flag while the menu is up (the battle already rages). */
  _menuCamera(dt) {
    this._menuAngle += dt * 0.06;
    const f = this._centreFlag(), cam = this.render.camera;
    const x = f.x + Math.cos(this._menuAngle) * 95, z = f.z + Math.sin(this._menuAngle) * 95;
    cam.position.set(x, Math.max(f.y, this.map.terrain.height(x, z)) + 38, z);
    cam.lookAt(f.x, f.y + 6, f.z);
    this.render.setFov(this.render.baseFov - 14);
    this.playerCtl.viewRoot.visible = false;
  }

  /** Moving ground vehicles flatten fences, crates, barriers and lamp posts they drive into. */
  _crush(v) {
    if (!v.alive || v.def.kind !== 'ground' || v.def.static || Math.abs(v.speed) < 2.5) return;
    const list = this.physics.propsNear(v.pos.x, v.pos.z), reach = v.def.half[2] + 1.2;
    for (let k = 0; k < list.length; k++) {
      const p = list[k];
      if (!p.alive || !p.destructible) continue;
      const dx = p.x - v.pos.x, dz = p.z - v.pos.z;
      if (dx * dx + dz * dz > reach * reach) continue;
      // In front of (or under) the hull, not beside it.
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      if (side > v.def.half[0] + Math.max(p.hx, p.hz) * 0.6 || along * Math.sign(v.speed) < -v.def.half[2] * 0.3) continue;
      const heavy = v.mass > 5000 || p.type === 'fence' || p.type === 'streetlight' || p.type === 'crate';
      if (heavy) this.combat.damageProp(p, 1e4);
    }
  }

  /** Vehicle-vs-infantry contact: fast hulls run enemies over, otherwise soldiers are pushed clear. */
  /** Soldiers ahead of a moving vehicle (in its corridor, a couple of seconds out) move off its line. */
  _dodge(v, ids, n) {
    const fx = Math.sin(v.yaw) * Math.sign(v.speed || 1), fz = Math.cos(v.yaw) * Math.sign(v.speed || 1);
    // An aircraft rolling on the ground sweeps its wingspan (people on the strip clear the whole wing line).
    const wing = v.isAircraft ? Math.max(v.def.wingHalf || 0, v.def.half[0], v.def.half[2] * 0.75) : v.def.half[0];
    const reach = v.def.half[2] + 3 + Math.abs(v.speed) * (v.isAircraft ? 4.5 : 2) + (v.isAircraft ? 20 : 0), half = wing + 1.3, dt = 1 / 60;
    for (let j = 0; j < n; j++) {
      const s = this.soldiers[ids[j]];
      if (!s.alive || s.vehicle || s.isPlayer || s.transT > 0) continue;
      const dx = s.pos.x - v.pos.x, dz = s.pos.z - v.pos.z;
      if (dx * dx + dz * dz > reach * reach) continue;
      const al = dx * fx + dz * fz, lat = dx * fz - dz * fx;
      if (al < 0 || Math.abs(lat) > half) continue;
      // Step out to the nearer side at a brisk pace (stepping into a wall or building is not an option).
      const side = lat >= 0 ? 1 : -1, sp = 3.2 * dt;
      const nx = s.pos.x + fz * side * sp, nz = s.pos.z - fx * side * sp;
      if (!this.nav.blocked(nx, nz)) { s.pos.x = nx; s.pos.z = nz; }
      else { const ox = s.pos.x - fz * side * sp, oz = s.pos.z + fx * side * sp; if (!this.nav.blocked(ox, oz)) { s.pos.x = ox; s.pos.z = oz; } }
      if (s.ai) {
        s.ai.dodgedAt = this.time;
        // A rolling aircraft is seen well out: he walks clear of the whole wing line on his own feet (the shove above
        // alone is too slow against a take-off roll).
        if (v.isAircraft && !(s.ai.dodgeUntil > this.time)) {
          const off = half + 2.5 - Math.abs(lat), x = s.pos.x + fz * side * off, z = s.pos.z - fx * side * off;
          // (no wall between, either: men pushed against a barracks wall for minutes while aircraft taxied past)
          const N = this.nav, ok = !N.blocked(x, z) && N.lineClear(s.pos.x, s.pos.z, x, z), x2 = s.pos.x - fz * side * (half * 2 + 2.5 - off), z2 = s.pos.z + fx * side * (half * 2 + 2.5 - off);
          // (time enough to walk out from under a transport's wing — 4 s flat left men walking back in halfway out,
          // and the transport held for them indefinitely — plus the wait for it to pass)
          if (ok || (!N.blocked(x2, z2) && N.lineClear(s.pos.x, s.pos.z, x2, z2))) { s.ai.dodgeX = ok ? x : x2; s.ai.dodgeZ = ok ? z : z2; s.ai.dodgeUntil = this.time + 4 + Math.hypot(s.ai.dodgeX - s.pos.x, s.ai.dodgeZ - s.pos.z) / 1.6; s.ai.dodgeHold = true; s.ai.dodges++; }
        }
      }
    }
  }

  /** (a function of its own: a fraction passed on as it came in is not boxed anew for each of 1,100 men) */
  _stepSoldiers(dt, time, terrain, playing) {
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (s.alive) {
        if (s.stageHold > time) s.moveX = s.moveZ = 0;
        // Injured whole body: knocked down (or getting up), he stays where his body lies.
        if (s.bodyDown) s.moveX = s.moveZ = 0;
        const fall = s.update(dt, time, terrain, this.physics);
        if (fall > 0) this.combat.damageSoldier(s, fall, null, 0, -1, 0, false, 'FALL');
        continue;
      }
      if (s.isPlayer && !playing) continue;
      // Strategic reserves stay in the HQ's rear staging (off the map) until committed, and are permadeath: a
      // reservist who has fallen is gone for good.
      if (s.reserve && !s.committed) continue;
      if (s.permadeath && s.everSpawned) continue;
      s.respawnTimer -= dt;
      if (s.respawnTimer <= 0 && this.capture.tickets[s.team] > 0 && !this.capture.over) this.spawnSoldier(s);
    }
  }

  _roadkill() {
    const vehicles = this.vehicles.list, S = this.soldiers.length, grid = this.ai && this.ai.grid;
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v.cargoOf || (v.wreckTimer <= 0 && !v.alive)) continue; // stowed in a carrier, or a removed wreck awaiting respawn
      this._crush(v);
      const lethal = v.alive && v.driver !== null && v.def.kind === 'ground' && Math.abs(v.speed) > 5;
      // Soldiers near the hull, from the AI's spatial grid (rebuilt every frame) instead of all 600 (MM1: this loop
      // ran vehicles × soldiers three times a step). The 2 m margin covers a frame of movement.
      // (an aircraft held up on the ground by someone in its wing line counts as moving: it wants to roll, and a man
      // idling in front of a stopped transport otherwise held it — and the tower's runway — indefinitely)
      const held = v.isAircraft && v.driver && v.driver.ai && v.driver.ai.gBlockT > 1.5;
      const moving = v.alive && (Math.abs(v.speed) > 1.5 || held) && (v.def.kind === 'ground' || (v.isAircraft && v.grounded > 0 && v.altitude < 1.5));
      const hx = v.def.half[0] + 0.4, hz = v.def.half[2] + 0.4, hy = v.def.half[1] + 0.9;
      const reach2 = hx * hx + hz * hz + hy * hy;   // (the hull's own size: a fixed 8 m missed the ends of a transport)
      const T = v.trailer, D = v.def.trailer;
      if (T) _tc.fromArray(D.c).applyQuaternion(T.q).add(T.h);
      const r = Math.max(Math.sqrt(reach2), T ? _tc.distanceTo(v.pos) + D.half[2] + D.half[0] + 1 : 0,
        moving ? v.def.half[2] + 3 + Math.abs(v.speed) * (v.isAircraft ? 4.5 : 2) + (v.isAircraft ? 32 : 0) : 0) + 2;
      let n = 0;
      if (grid) { const Q = grid.at; Q[0] = v.pos.x; Q[1] = v.pos.z; Q[2] = r; n = grid.queryAt(_rk, 0, S); }
      else { for (let k = 0; k < S && n < _rk.length; k++) _rk[n++] = k; }
      // Soldiers in the path of a moving vehicle step aside (they hear and see it coming), sideways away from the
      // hull's line, unless they are pinned in place by something else (seated, climbing, ragdoll).
      if (moving) this._dodge(v, _rk, n);
      if (T) {
        // The trailer is solid too: out through the nearest face of its box.
        _qi.copy(T.q).invert();
        for (let j = 0; j < n; j++) {
          const s = this.soldiers[_rk[j]];
          if (!s.alive || s.vehicle || s.transT > 0) continue;
          _v.copy(s.pos).sub(_tc); _v.y += 0.9;
          _v.applyQuaternion(_qi);
          const ox = D.half[0] + 0.4 - Math.abs(_v.x), oz = D.half[2] + 0.4 - Math.abs(_v.z);
          if (ox <= 0 || oz <= 0 || Math.abs(_v.y) > D.half[1] + 0.9) continue;
          if (ox < oz) _v.set(Math.sign(_v.x || 1) * ox, 0, 0); else _v.set(0, 0, Math.sign(_v.z || 1) * oz);
          _v.applyQuaternion(T.q);
          s.pos.x += _v.x; s.pos.z += _v.z;
        }
      }
      _qi.copy(v.quat).invert();
      for (let j = 0; j < n; j++) {
        const s = this.soldiers[_rk[j]];
        if (!s.alive || s.vehicle) continue;
        _v.set(s.pos.x - v.pos.x, s.pos.y + 0.9 - v.pos.y, s.pos.z - v.pos.z);
        if (s.transT > 0 || _v.lengthSq() > reach2) continue;   // (climbing in or out)
        _v.applyQuaternion(_qi);
        const ox = hx - Math.abs(_v.x), oz = hz - Math.abs(_v.z);
        if (ox <= 0 || oz <= 0 || Math.abs(_v.y) > hy) continue;
        // A parked cargo aircraft's hold is open: with the ramp down, the corridor up the ramp and along the hold
        // floor is walkable (anyone standing on its decks is inside it, not in the way of the hull).
        const R = v.def.rampDeck;
        if (R && Math.abs(_v.x) < R.hw + 0.35 && _v.z < R.front + 0.5 && (v.rampDown || this.map.terrain.deckAt(s.pos.x, s.pos.z)?.group === v.id)) continue;
        if (lethal && s.team !== v.team && !(s._rkT > this.time)) {
          // run over (anatomy.trauma): ribs, a femur, crushed organs — a heavy hull at speed kills outright
          const f = v.body.linvel(), sp = Math.hypot(f.x, f.z), heavy = (v.def.mass || 10000) > 20000 ? 1.6 : 1;
          s._rkT = this.time + 1.5;
          this.combat.damageSoldier(s, (18 + sp * 6) * heavy, v.driver, f.x * 0.05, 0.3, f.z * 0.05, false, 'RUN OVER');
          if (!s.alive) continue;
        }
        // Push out through the nearest face of the hull's footprint.
        if (ox < oz) _v.set(Math.sign(_v.x || 1) * ox, 0, 0); else _v.set(0, 0, Math.sign(_v.z || 1) * oz);
        _v.applyQuaternion(v.quat);
        s.pos.x += _v.x; s.pos.z += _v.z;
      }
    }
  }
}
