import { deliberationStats, deliberationSummary } from './deliberation.ts';
import { AgentStateBuffers, PhysicalActionBuffers, PhysAct, Tether } from './agent-state.ts';
import { WarTactics } from './tactics.ts';
import { TheaterCommander } from './commander.ts';
import { PerceptionAndUtilityEngine } from './perception-utility.ts';
import { TacticalRadioBus } from './radio-bus.ts';
import { SmokeField, SmokeDensityGrid } from './smoke.ts';
import { SpatialGrid } from './spatial-grid.ts';
import { SquadAndConvoyManager, SquadKind } from './squad-convoy.ts';
import { CoverField, FoliageField } from './terrain-analysis.ts';
import { FloorRoutes } from './floors.ts';
import { ObservationBoard, ObsCat, UrbanField, ReconIntelPool, MAX_OBSERVATIONS_PER_SIDE, InvestigationSystem, Stim } from './intel.ts';
import { CalmTiers } from './calm.ts';
import { FRONT_PENALTY } from './logistics.ts';
import { ROLE_NAMES, SQUAD_CLASS_TAGS, SOLDIER_CAPACITY } from './roles.ts';
import { MORALE_NAMES, moraleBand } from './emergent.ts';
import { FrontlineGrid } from './frontline.ts';
import { BattalionManager } from './battalion.ts';
import { TacticalNet, NetType } from './nets.ts';
import { TASK_NAMES, VMODE_NAMES, VehicleOrchestrator } from './vehicle-orchestrator.ts';
import { Action, ACTION_NAMES, AILod, AI_TUNING, CLASS_NAMES, MsgState, ORDER_NAMES, SoldierClass, clamp } from './types.ts';
import type { AgentLike, FlagLike, GameLike, PropLike, SoldierLike, VehicleLike } from './types.ts';
import { teamName } from '../core/manifests.ts';
// @ts-ignore (plain JS)
import { meter, A_GRID, A_SEE, A_THINK, A_RAYS, A_TACTIC, A_COMMAND, A_SQUADS, A_ORDERS, A_ACT } from '../systems/frame-meter.js';

/** Slices of the fixed 60 Hz AI clock: observer o perceives when frame % 12 == o % 12 (5 Hz) … */
const PERCEPTION_SLICES = AI_TUNING.clockHz / AI_TUNING.perceptionHz; // 12
/** … and thinks tactically when frame % 15 == o % 15 (4 Hz). */
/** Ten round-robin buckets: each soldier's full tactical tick every ~166 ms. */
const TACTICAL_SLICES = AI_TUNING.clockHz / AI_TUNING.tacticalHz; // 10
/** At most this many AI clock steps per rendered frame (spiral-of-death guard). */
const MAX_STEPS = 4;
/** Seconds between two updates of a resting soldier's or crewman's controls (index: calm.ts tier). */
const REST = [{ move: 0, watch: 0, still: 0 }, { move: 0.085, watch: 0.14, still: 0.2 }, { move: 0.14, watch: 0.28, still: 0.4 }];
const GRID_CELL = 50;

export interface DirectorOptions { seed: number; waterLevel: number }

/**
 * Composition root and scheduler of the AI:
 *  - rebuilds the flat spatial grid each frame (counting sort, no allocation);
 *  - runs a fixed 60 Hz AI clock; perception and tactics are id-modulo slices
 *    of it (5 Hz / 4 Hz), scaled down by distance LOD (½ rate at REDUCED,
 *    1 Hz at ABSTRACT);
 *  - spends a fixed line-of-sight raycast budget per frame from the global
 *    priority queue;
 *  - ticks squads / convoys and the vehicle orchestrator round-robin;
 *  - routes game events (noise, damage, suppression, deaths, spawns,
 *    vehicle events, missile launches) to the right module;
 *  - runs every bot's actuator each frame.
 */
/**
 * Cover sources for the AI: the map's props plus every building's exterior
 * walls, cut into ≤ 8 m stand-in wall segments (low cover: soldiers inside
 * fight from the windows, soldiers outside use the corners and facades).
 */
function coverProps(game: GameLike): PropLike[] {
  const props = game.map.props.slice();
  const buildings = (game.map as any).buildings || [];
  for (const b of buildings) {
    if (b.type === 'custom' || b.type === 'bridge' || b.roof === 'open') continue;
    const c = Math.cos(b.rot), sn = Math.sin(b.rot);
    // Four sides: centre (local), half length, wall rotation (local x axis along the wall).
    const sides: [number, number, number, number][] = [[0, b.d / 2, b.w / 2, 0], [0, -b.d / 2, b.w / 2, 0], [b.w / 2, 0, b.d / 2, Math.PI / 2], [-b.w / 2, 0, b.d / 2, Math.PI / 2]];
    for (const [lx, lz, half, r] of sides) {
      const n = Math.max(1, Math.ceil((half * 2) / 8));
      for (let k = 0; k < n; k++) {
        const t = -half + (k + 0.5) * (half * 2 / n);
        const px = lx + (r ? 0 : t), pz = lz + (r ? t : 0);
        const x = b.x + px * c + pz * sn, z = b.z - px * sn + pz * c;
        props.push({ id: props.length, type: 'wall', x, y: b.y, z, rot: b.rot + r, hx: half / n, hy: 0.6, hz: 0.15, r: 0, scale: 1, alive: true });
      }
    }
  }
  return props;
}

const INV_IDS = new Int32Array(256), INV_IDS2 = new Int32Array(128);

export class AIDirector {
  readonly st: AgentStateBuffers;
  readonly grid: SpatialGrid;
  readonly teamGrids: SpatialGrid[];
  readonly cover: CoverField;
  readonly floors: FloorRoutes;
  /**
   * Ground vehicle net (1 Hz): an escort request (a logistic convoy ambushed or crossing hot ground) is picked up
   * by the nearest free armour within 900 m (it rides with the convoy for two minutes); only when no armour can go
   * does the nearest free infantry squad within 700 m move to the convoy.
   */
  private answerNets(time: number): void {
    const G = this.groundNet;
    for (let team = 0; team < 2; team++) {
      for (;;) {
        const i = G.best(NetType.ESCORT_REQ, team, 0, 0, 1e9, time, 40);
        if (i < 0) break;
        // Armour first: the nearest free tank / IFV / APC rides with the convoy; riflemen only when none can go.
        const veh = G.subject[i] >= 0 ? (this.orchestrator as any).answerEscort(team, G.subject[i], time) : -1;
        if (veh >= 0) { G.take(i, 100000 + veh); continue; }
        let best: any = null, bd = 700 * 700;
        for (const q of this.squads.squads) {
          if (q.team !== team || q.kind !== SquadKind.INFANTRY || q.alive < 3 || q.opId >= 0 || q.garrison >= 0 || (q as any).held || (q as any).reserveHeld) continue;
          const d = (q.cx - G.x[i]) ** 2 + (q.cz - G.z[i]) ** 2;
          if (d < bd) { bd = d; best = q; }
        }
        G.take(i, best ? best.id : -2);
        if (best) { best.order = 3; best.destX = G.x[i]; best.destZ = G.z[i]; best.destR = 30; best.planTime = -100; best.escortT = time; }
      }
    }
  }

  /** Milestone 4 summary (tools/m4-report.mjs): battalions, operations with phase percentages, reserves. */
  m4Report(): any {
    const ops: string[] = [];
    for (const c of this.commanders) ops.push(c.opsPanel());
    return { battalions: this.battalions.summary(), operations: ops, nets: { air: this.airNet.summary(), ground: this.groundNet.summary() },
      reserves: this.commanders.map((c) => ({ importance: +(c.importance * 100).toFixed(0), committed: c.reservesCommitted })),
      opStats: this.commanders.map((c) => ({ planned: c.stats.planned, succeeded: c.stats.succeeded, failed: c.stats.failed, cancelled: c.stats.cancelled })),
      opLog: this.commanders.map((c) => c.opLog.slice(-12)) };
  }

  /** Milestone 4: the air net and the ground vehicle net. */
  readonly airNet: TacticalNet;
  readonly groundNet: TacticalNet;
  private netT = 1;
  /** Milestone 4: emergent battalions. */
  readonly battalions: BattalionManager;
  private bnTimer = 2.5;
  /** Milestone 4: recon intel reports (128 per side). */
  readonly recon: ReconIntelPool;
  private reconTimer = 1;
  readonly foliage: FoliageField;
  readonly smoke: SmokeField;
  /** Milestone 5: 8 m smoke density grid (screens, plumes, fires) for O(1) optical occlusion. */
  readonly smokeGrid: SmokeDensityGrid;
  readonly radio: TacticalRadioBus;
  readonly squads: SquadAndConvoyManager;
  readonly engine: PerceptionAndUtilityEngine;
  /** Who thinks less often for now. */
  readonly calm: CalmTiers;
  readonly orchestrator: VehicleOrchestrator;
  /** One theater commander per side (strategy, operations, force allocation). */
  readonly commanders: TheaterCommander[];
  private commanderTimer = 0;
  /** Sensory backbone and territory (Milestone 2): built-up field, side-wide observations, 100 m frontline grid. */
  readonly urban: UrbanField;
  readonly board: ObservationBoard;
  /** Milestone 5 NPC investigation: stimulus rings, suspicion, acoustic masking, bodies (intel.ts). */
  readonly investigation: InvestigationSystem;
  /** Milestone 5: semantic physical actions, tethers and impulses for the future active ragdoll (agent-state.ts). */
  readonly physical: PhysicalActionBuffers;
  /** Milestone 5: recognition of the 25 war tactics and each side's grand strategy (tactics.ts). */
  readonly tactics: WarTactics;
  readonly frontline: FrontlineGrid;
  private frontTimer = 0;
  private frontPen: Uint8Array[] | null = null;
  private dangerTimer = 0;
  private readonly circles = new Float32Array(48);
  private siegeTimer = 0;
  private commanderTurn = 0;
  /** Actuator per soldier id (null for the human). */
  readonly agents: (AgentLike | null)[];
  readonly stats = { ms: 0, perceptionHz: 0, tacticalHz: 0, raysHz: 0, losQueue: 0, tickets: 0, radioOpen: 0, convoys: 0 };
  private readonly game: GameLike;
  private readonly makeAgent: (s: SoldierLike) => AgentLike;
  private readonly S: number;
  private readonly V: number;
  private frame = 0;
  private acc = 0;
  private statT = 0;
  private statP = 0; private statT2 = 0; private statR = 0;
  private msAvg = 0;

  constructor(game: GameLike, makeAgent: (s: SoldierLike) => AgentLike, opts: DirectorOptions) {
    this.game = game;
    this.makeAgent = makeAgent;
    const S = (this.S = game.soldiers.length), V = (this.V = game.vehicles.list.length);
    const terrain = game.map.terrain;
    // Pre-allocated at MM1 capacity (500 soldiers): moving to 250 v 250 flips head counts, not buffer sizes.
    this.st = new AgentStateBuffers(Math.max(S, SOLDIER_CAPACITY), opts.seed);
    this.grid = new SpatialGrid(terrain.size, GRID_CELL, S + V);
    // MM1: one grid per side (soldiers + its crewed vehicles), so a perception tick scans only the enemy.
    this.teamGrids = [new SpatialGrid(terrain.size, GRID_CELL, S + V), new SpatialGrid(terrain.size, GRID_CELL, S + V)];
    // Upper floors: stair routes and posts on the upper level of buildings (read by the agents' movement).
    this.floors = new FloorRoutes(game, (game.map as any).buildings || []);
    (game as any).floors = this.floors;
    this.cover = new CoverField(coverProps(game), terrain, (x, z) => game.nav.blocked(x, z), opts.waterLevel, (game.map as any).buildings || [], this.floors);
    this.foliage = new FoliageField(game.map.props, terrain.size);
    this.smoke = new SmokeField();
    this.smokeGrid = new SmokeDensityGrid(terrain.size);
    this.radio = new TacticalRadioBus(64, S);
    this.squads = new SquadAndConvoyManager(game, this.st, this.radio, this.cover, this.foliage);
    this.engine = new PerceptionAndUtilityEngine(game, this.st, this.grid, this.cover, this.foliage, this.smoke, this.radio);
    this.engine.enemyGrids = this.teamGrids; this.engine.plays = this.squads.plays;
    this.calm = new CalmTiers(game, this.S, this.engine);
    this.engine.calm = this.calm;
    // (his next move is due now, not when a resting one would have been)
    this.engine.onWake = (o) => { if (this.calm.wake(o, game.time)) this.actNext[o] = this.actFrame; };
    this.urban = new UrbanField((game.map as any).buildings || [], terrain.size);
    // Milestone 4: observation records at MM1 capacity (128 per side) and the epistemic recon reports.
    this.board = new ObservationBoard(MAX_OBSERVATIONS_PER_SIDE, 35);
    this.investigation = new InvestigationSystem(terrain.size, Math.max(S, SOLDIER_CAPACITY));
    this.physical = new PhysicalActionBuffers(Math.max(S, SOLDIER_CAPACITY));
    this.tactics = new WarTactics(game);
    this.recon = new ReconIntelPool(MAX_OBSERVATIONS_PER_SIDE);
    this.engine.urban = this.urban; this.engine.board = this.board; this.engine.recon = this.recon;
    const T = terrain as any, nav = game.nav as any, fol = this.foliage;
    this.frontline = new FrontlineGrid({
      size: terrain.size,
      landmassAt: (x, z) => (nav.landmassAt ? nav.landmassAt(x, z) : 1),
      forest: (x, z) => fol.at(x, z),
      road: (x, z) => Math.max(T.roadAt ? T.roadAt(x, z) : 0, T.pavedAt ? T.pavedAt(x, z) : 0),
      slope: (x, z) => Math.min(1, (T.slope ? T.slope(x, z) : 0) * 1.5),
    }, 100);
    this.orchestrator = new VehicleOrchestrator(game, this.st, this.radio, this.squads, this.engine, this.smoke, this.cover, this.foliage, this.grid);
    this.agents = [];
    for (let i = 0; i < S; i++) {
      const s = game.soldiers[i];
      // (NCUs: no combat brain — their job's state machine drives them, hospital.js)
      const a = s.isPlayer || (s as any).ncu || (s as any).naval ? null : makeAgent(s);
      s.ai = a;
      this.agents.push(a);
      this.st.resetSoldier(i, 0);
    }
    // Milestone 4: strategic reserve squads are held at the HQ (not tasked) until a commander commits them.
    for (const q of this.squads.squads) {
      let all = q.count > 0;
      for (let i = 0; i < q.count; i++) if (!(game.soldiers[q.members[i]] as any).reserve) all = false;
      if (all) { const d = (game.soldiers[q.members[0]] as any).pmc ?? -1; (q as any).reserveHeld = true; (q as any).pmcIndex = d + 1; (q as any).held = 'PMC on retainer'; }
    }
    // Diegetic nets (Milestone 4): typed packets heard as squelch, no text on screen.
    this.airNet = new TacticalNet('air'); this.groundNet = new TacticalNet('ground');
    const squelch = (x: number, z: number) => game.bus.emit('sound', 'squelch', x, game.map.terrain.height(x, z) + 2, z);
    this.airNet.squelch = squelch; this.groundNet.squelch = squelch;
    // Emergent battalions (both sides; 16 slots, 4 active per side).
    this.battalions = new BattalionManager(game, () => this.squads.squads, (qid) => { const F = (game as any).fieldOps; return F && F.morale ? F.morale[qid] : 0.7; },
      (q, by) => { const F = (game as any).fieldOps; if (F && F.morale) F.morale[q.id] = Math.max(0, F.morale[q.id] - by); for (let i = 0; i < q.count; i++) { const m = q.members[i]; this.st.morale[m] = Math.max(0, this.st.morale[m] - by); } });
    this.commanders = [0, 1].map((team) =>
      new TheaterCommander(game, team, this.st, this.squads, this.orchestrator, this.radio, this.cover, this.foliage, this.smoke));
    for (const c of this.commanders) c.emit = (team, text) => game.bus.emit('ai:op', team, text);
    this.orchestrator.tasking[0] = this.commanders[0];
    this.orchestrator.tasking[1] = this.commanders[1];
    this.engine.agents = this.agents;
    this.engine.hooks = this.orchestrator;
    this.engine.squads = this.squads.squads;
    this.squads.hooks = this.orchestrator;
    this.orchestrator.agents = this.agents;
    this.rebuildGrid();

    // --- Event routing (registered once) ------------------------------------------
    const bus = game.bus;
    bus.on('noise', (x: number, z: number, r: number, team: number, shooterId: number) => this.onNoise(x, z, r, team, shooterId === undefined ? -1 : shooterId));
    bus.on('kill', (attacker: SoldierLike | null, victim: SoldierLike) => {
      this.engine.onDeath(victim.id);
      this.investigation.addBody(victim.team, victim.pos.x, victim.pos.z, victim.id, attacker ? attacker.id : -1, game.time);
      this.orchestrator.onSoldierDeath(victim);
      this.commanders[0].onKill(victim, attacker); this.commanders[1].onKill(victim, attacker);
    });
    bus.on('spawn', (s: SoldierLike) => { if (!s.isPlayer) this.engine.onSpawn(s.id); });
    // Milestone 4: blasts on an objective register an operation's preparatory fire (Fight Planning %).
    bus.on('shake', (x: number, _y: number, z: number, k: number) => { this.commanders[0].onBlast(x, z, k); this.commanders[1].onBlast(x, z, k); });
    bus.on('vehicle:destroyed', (v: VehicleLike) => this.orchestrator.onVehicleDestroyed(v));
    bus.on('vehicle:enter', (v: VehicleLike, s: SoldierLike, seat: number) => this.orchestrator.onEnter(v, s, seat));
    // Milestone 5 damage reactions (vehicle-damage.ts / combat.js).
    bus.on('vehicle:mkill', (v: VehicleLike) => this.orchestrator.onMobilityKill(v));
    bus.on('vehicle:holdCritical', (v: VehicleLike) => this.orchestrator.onHoldCritical(v));
    bus.on('vehicle:painted', (v: VehicleLike, x: number, z: number) => this.orchestrator.onPainted(v, x, z));
    bus.on('runway:cratered', (rw: any) => this.orchestrator.onRunwayCratered(rw));
    bus.on('missile:launch', (target: SoldierLike | VehicleLike, shooter?: SoldierLike) => {
      if (target && target.kind === 'vehicle') this.orchestrator.onMissileLaunch(target, shooter);
    });
  }

  // ================================================================= Milestone 5: semantic physical actions

  /** Maps what each soldier is doing (brain action, field duty, medical / POW / vehicle state) onto PhysAct (2 Hz). */
  private physicalTick(): void {
    const g: any = this.game, P = this.physical, st = this.st, FO = g.fieldOps, time = g.time;
    P.counts.fill(0);
    for (let i = 0; i < this.S; i++) {
      const s = g.soldiers[i];
      if (!s.alive) continue;
      let act: number = PhysAct.IDLE, teth = -1, mode: number = Tether.NONE, stance = s.stance | 0;
      const v = s.vehicle;
      if (s.downed) { act = PhysAct.DOWNED; stance = 4; if (s.dragBy >= 0) { teth = s.dragBy; mode = Tether.DRAG; } }
      else if (s.pow && s.pow !== 3) { act = s.stripped ? PhysAct.ESCORTED : PhysAct.SURRENDER; if (s.escortBy >= 0) { teth = s.escortBy; mode = Tether.ESCORT; } }
      else if (s.parachute) act = PhysAct.PARACHUTE;
      else if (v) {
        const sd = v.def.seats[s.seat];
        act = sd && sd.role === 'rider' ? PhysAct.TANK_DESANT : PhysAct.SEATED; teth = 1000 + v.id; mode = Tether.SEAT; stance = 3;
        if (v.ropes) { act = PhysAct.FAST_ROPE; mode = Tether.ROPE; }
      } else {
        const dk = FO && FO.duty ? FO.duty.kind[i] : -1, a = st.action[i];
        if (dk === 1) act = PhysAct.CPR;
        else if (dk === 3) act = PhysAct.PLAY_DEAD;
        else if (dk === 6) act = PhysAct.COPE_CAGE;
        else if (a === Action.DRAG) { act = PhysAct.BUDDY_DRAG; teth = st.healTarget[i]; mode = Tether.DRAG; }
        else if (a === Action.REPAIR) act = PhysAct.MECH_REPAIR;
        else if (a === Action.HEAL) act = PhysAct.HEAL;
        else if (a === Action.BUILD) act = PhysAct.TRENCH_DIG;
        else if (s.ai && s.ai.reconUntil > time) act = PhysAct.RECON_FIRE;
        else if (st.suppression[i] > 0.55 && time - st.lastHitAt[i] < 1.5) act = PhysAct.SUPPRESSION_FLINCH;
        else if (s.inCrater) act = PhysAct.CRATER_DIVE;
        else if (a === Action.TAKE_COVER) act = PhysAct.COVER;
        else if (s.ai && s.ai.fireMode) act = PhysAct.FIRE;
        else if (s.speed > 0.5) act = PhysAct.MOVE;
      }
      P.set(i, stance, act, teth, mode);
    }
  }

  // ================================================================= Milestone 5: investigation

  /**
   * A noise: masked by walls around the shooter and the local din (suppressors are already folded into the radius
   * by combat.js), routed to perception as before, and filed as an AUDIO stimulus (plus a VISUAL_CUE at night: the
   * muzzle flash) for the other side.
   */
  private onNoise(x: number, z: number, r: number, team: number, shooterId: number): void {
    const g: any = this.game, INV = this.investigation, time = g.time;
    const blast = r >= 150;
    const shooter = shooterId >= 0 && shooterId < this.S ? g.soldiers[shooterId] : null;
    const indoor = !!(shooter && !shooter.vehicle && g.explosions && g.explosions._inside && g.explosions._inside(shooter.pos.x, shooter.pos.y + 1, shooter.pos.z));
    const rm = INV.maskedRadius(r, x, z, false, indoor);
    INV.addAmbient(x, z, blast ? 0.5 : 0.03);
    this.engine.onNoise(x, z, rm, team, shooterId);
    if (team < 0) return;
    // One stimulus per shooter per 0.6 s (a burst is one cue), like perception's own noise throttle.
    if (shooterId >= 0 && shooterId < this.S) { if (this.stimAt[shooterId] > time) return; this.stimAt[shooterId] = time + 0.6; }
    const other = 1 - team, n = this.grid.queryRadius(x, z, rm, INV_IDS, 0, this.S);
    INV.push(other, Stim.AUDIO, x, z, blast ? 0.5 : 0.22, shooterId, time, INV_IDS, n, g.soldiers, rm);
    const env = g.environment;
    if (shooter && env && env.ambientLightFactor < 0.45) {
      const rv = Math.min(700, (env.visibilityRangeMeters || 300) * 2.5), nv = this.grid.queryRadius(x, z, rv, INV_IDS, 0, this.S);
      INV.push(other, Stim.VISUAL_CUE, x, z, 0.3, shooterId, time, INV_IDS, nv, g.soldiers, rv);
    }
  }

  /**
   * 1 Hz: bodies are found. A soldier of the dead man's side within 5 m files a FORENSIC stimulus (someone was killed
   * here: look around); a BATTLE_BUDDY / SAVIOR / SWORN_BROTHER who finds his friend gets a SOCIAL_CUE and the
   * bereavement it brings (vengeance — and reconnaissance by fire on where the killer was).
   */
  private bodiesTick(time: number): void {
    const g: any = this.game, INV = this.investigation, social = g.fieldOps && g.fieldOps.social;
    for (let b = 0; b < 64; b++) {
      const age = time - INV.bodyT[b];
      if (age > 180 || age < 2) continue;
      const team = INV.bodyTeam[b];
      if (INV.bodyFound[b] & (1 << team)) continue;
      const n = this.grid.queryRadius(INV.bodyX[b], INV.bodyZ[b], 5, INV_IDS, 0, this.S);
      for (let k = 0; k < n; k++) {
        const m = g.soldiers[INV_IDS[k]];
        if (!m.alive || m.team !== team || m.isPlayer || m.vehicle || m.pow || m.downed || m.id === INV.bodyVictim[b]) continue;
        INV.bodyFound[b] |= 1 << team;
        INV.stats.bodiesFound++;
        const nn = this.grid.queryRadius(INV.bodyX[b], INV.bodyZ[b], 40, INV_IDS2, 0, this.S);
        INV.push(team, Stim.FORENSIC, INV.bodyX[b], INV.bodyZ[b], 0.55, INV.bodyVictim[b], time, INV_IDS2, nn, g.soldiers, 40);
        if (social && social.tier) {
          const tier = social.tier(m.id, INV.bodyVictim[b]);
          // BATTLE_BUDDY and SWORN_BROTHER tiers (a saviour's bond is built by the SAVED_ME event into these).
          if (tier === 2 || tier === 3) {
            INV.stats.socialCues++;
            INV.suspicion[m.id] = 1; INV.susX[m.id] = INV.bodyX[b]; INV.susZ[m.id] = INV.bodyZ[b]; INV.susT[m.id] = time; INV.susType[m.id] = Stim.SOCIAL_CUE;
            INV.stats.events[Stim.SOCIAL_CUE]++;
            const killer = INV.bodyKiller[b];
            if (social.bereave) social.bereave(m, tier, killer, time);
            // Point the investigation at where the killer was last seen from here.
            if (killer >= 0 && killer < this.S) { const kk = g.soldiers[killer]; INV.susX[m.id] = kk.pos.x; INV.susZ[m.id] = kk.pos.z; }
          }
        }
        break;
      }
    }
  }

  // ================================================================= direct event entry points (combat.js)

  onDamaged(victim: SoldierLike, attacker: SoldierLike | null): void { this.engine.onDamaged(victim.id, attacker); }

  /** Near misses and nearby blasts. */
  onSuppress(id: number, amount: number, fromX: number, fromZ: number): void {
    if (this.agents[id]) this.engine.onSuppress(id, amount, fromX, fromZ);
  }

  // ================================================================= agents (player swap)

  releaseAgent(s: SoldierLike): void {
    this.orchestrator.onSoldierDeath(s);
    this.agents[s.id] = null;
    s.ai = null;
  }

  adoptAgent(s: SoldierLike): AgentLike {
    const a = this.makeAgent(s);
    this.agents[s.id] = a;
    s.ai = a;
    this.st.resetSoldier(s.id, this.game.time);
    this.engine.onSpawn(s.id);
    return a;
  }

  /**
   * Spawn point for vehicle crews: the owned flag nearest to a vehicle of
   * their side that still lacks a driver (pilots: aircraft only).
   */
  crewSpawnFlag(s: SoldierLike): FlagLike | null {
    if (s.cls !== SoldierClass.CREWMAN && s.cls !== SoldierClass.PILOT) return null;
    const list = this.game.vehicles.list, flags = this.game.capture.flags;
    let best: FlagLike | null = null, bd = 1e12;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || v.def.static || v.spawn.team !== s.team || v.seats[0] || v.isAircraft !== (s.cls === SoldierClass.PILOT) || v.health < v.def.health * 0.4) continue;
      if (!!(v.spawn as any).hospital !== !!(s as any).ncuAmb) continue;
      if (this.orchestrator.manifests[i].ticket[0] >= 0) continue;
      for (let k = 0; k < flags.length; k++) {
        const f = flags[k];
        if (f.owner !== s.team) continue;
        const d = (f.x - v.pos.x) ** 2 + (f.z - v.pos.z) ** 2;
        if (d < bd) { bd = d; best = f; }
      }
    }
    return best;
  }

  reset(): void {
    for (const c of this.commanders) c.reset();
    this.engine.reset();
    this.squads.reset();
    this.orchestrator.reset();
    this.radio.reset();
    this.smoke.reset(); this.smokeGrid.reset();
    const time = this.game.time;
    for (let i = 0; i < this.S; i++) {
      this.st.resetSoldier(i, time);
      this.st.ticket[i] = -1;
      const a = this.agents[i];
      if (a) a.reset();
    }
  }

  // ================================================================= frame

  private rebuildGrid(): void {
    const g = this.game, grid = this.grid, T0 = this.teamGrids[0], T1 = this.teamGrids[1];
    grid.begin(); T0.begin(); T1.begin();
    for (let i = 0; i < this.S; i++) {
      const s = g.soldiers[i];
      if (!s.alive) continue;
      grid.insert(i, s.pos.x, s.pos.z);
      if (s.team === 0) T0.insert(i, s.pos.x, s.pos.z); else if (s.team === 1) T1.insert(i, s.pos.x, s.pos.z);
    }
    for (let i = 0; i < this.V; i++) {
      const v = g.vehicles.list[i] as any;
      // (wrecks still standing stay in the main grid: drivers steer round them)
      if (!v.alive) { if (v.wreckTimer > 0) grid.insert(this.S + i, v.pos.x, v.pos.z); continue; }
      grid.insert(this.S + i, v.pos.x, v.pos.z);
      if (v.occupied) { if (v.team === 0) T0.insert(this.S + i, v.pos.x, v.pos.z); else if (v.team === 1) T1.insert(this.S + i, v.pos.x, v.pos.z); }
    }
    grid.finish(); T0.finish(); T1.finish();
  }

  /**
   * One brain for all: every soldier runs the same perception and tactics wherever he is. Only how often depends on the
   * player: ground soldiers and crews far from his soldier (not from the camera) with nothing to react to look about and
   * decide a half or a quarter as often (calm.ts). True if it is this one's turn, `turn` counting the looks of his slice.
   */
  private updateLod(o: number, turn: number): boolean {
    const was = this.calm.tier[o], k = this.calm.judge(o, this.game.time);
    this.st.lod[o] = k === 0 ? AILod.FULL : k === 1 ? AILod.REDUCED : AILod.ABSTRACT;
    if (k < was) { this.actNext[o] = this.actFrame; return true; }
    return k === 0 || (turn & (k === 1 ? 1 : 3)) === 0;
  }

  /**
   * Endgame: while a side's base is exposed, attackers with explosives (AT
   * gunners, tank / IFV / helicopter gunners) that see one of its standing HQ
   * buildings and have nothing better to shoot get that wall as a target.
   */
  private siegeTargets(time: number): void {
    const g = this.game as any, cap = g.capture, map = g.map;
    if (!cap.phase || !map.bases) return;
    for (let def = 0; def < 2; def++) {
      if (cap.phase[def] !== 'siege') continue;
      const atk = 1 - def;
      const hqs: any[] = [];
      for (const id of map.bases[def].hq) if (map.buildings[id].state < 2) hqs.push(map.buildings[id]);
      if (!hqs.length) continue;
      for (let i = 0; i < this.S; i++) {
        const s = g.soldiers[i], a = this.agents[i];
        if (!a || !s.alive || s.team !== atk) continue;
        const v = s.vehicle;
        if (!v && !(s.launcher && s.launcher.ammo + s.launcher.reserve > 0)) continue;
        if (v && (v.def.kind === 'jet' || !v.def.mounts.some((m: any) => m.seat === s.seat))) continue;
        const range = v ? 650 : 260;
        const ex = s.pos.x, ez = s.pos.z, ey = v ? v.pos.y + 2.5 : s.pos.y + 1.5;
        let best: any = null, bd = range * range, bx = 0, by = 0, bz = 0;
        for (const b of hqs) {
          // Closest point of the HQ's footprint, two metres up its wall.
          const c = Math.cos(b.rot), sn = Math.sin(b.rot), dx = ex - b.x, dz = ez - b.z;
          const lx = clamp(dx * c - dz * sn, -b.w / 2, b.w / 2), lz = clamp(dx * sn + dz * c, -b.d / 2, b.d / 2);
          const px = b.x + lx * c + lz * sn, pz = b.z - lx * sn + lz * c;
          const d2 = (px - ex) ** 2 + (pz - ez) ** 2;
          if (d2 >= bd) continue;
          bd = d2; best = b; bx = px; bz = pz; by = b.y + Math.min(3, b.floors * b.fh * 0.5);
        }
        if (!best) continue;
        const d = Math.sqrt(bd) || 1;
        // Line of sight to the wall (stop just short of it).
        const k = Math.max(0, (d - 1.2) / d);
        if (!g.physics.losClear(ex, ey, ez, ex + (bx - ex) * k, ey + (by - ey) * k, ez + (bz - ez) * k)) continue;
        a.siegeX = bx; a.siegeY = by; a.siegeZ = bz; a.siegeUntil = time + 1.5;
      }
    }
  }

  /** Emitters (HQs, owned flags, soldiers by ammunition, crewed combat vehicles) and observations into the grid. */
  private updateFrontline(time: number): void {
    const g = this.game as any, F = this.frontline, cap = g.capture;
    F.begin();
    const bases = (g.map.bases || []) as any[];
    for (const b of bases) {
      const left = cap && cap.hqLeft ? cap.hqLeft(b.team) : 4;
      F.emit(b.team, b.x, b.z, 8 * Math.max(0.25, left / 4));
      F.setHq(b.team, b.x, b.z);
    }
    if (cap) for (const f of cap.flags) if (f.owner === 0 || f.owner === 1) F.emit(f.owner, f.x, f.z, f.base ? 4 : 3);
    for (const s of g.soldiers as SoldierLike[]) {
      if (!s.alive || (s.vehicle && s.vehicle.isAircraft)) continue;
      const r = s.rifle, full = r ? (r.ammo + Math.min(r.reserve, 300)) / Math.max(1, (r.def.mag || 30) * 4) : 1;
      F.emit(s.team, s.pos.x, s.pos.z, 0.3 * Math.max(0.4, Math.min(1, full)), s.launcher ? 1.3 : 1);
    }
    for (const v of g.vehicles.list as VehicleLike[]) {
      if (!v.alive || !v.occupied || v.isAircraft || !v.weapons || !v.weapons.length || (v.def as any).static) continue;
      const a = v.def.armor;
      F.emit(v.team, v.pos.x, v.pos.z, a === 'heavy' ? 2 : a === 'medium' ? 1.6 : 1, a === 'heavy' ? 3 : a === 'medium' ? 2 : 1);
    }
    const B = this.board;
    for (let i = 0; i < B.cap; i++) {
      const team = B.team[i];
      if (team < 0 || time - B.last[i] > 20 || B.cat[i] === ObsCat.AIR) continue;
      F.observed(team, B.x[i], B.z[i], B.idN[i], B.cat[i] >= ObsCat.LIGHT_VEHICLE);
    }
    F.end();
    // Logistics routes (OST) pay each side's frontline penalty: contested / breach / pocket cells.
    const nav = this.game.nav as any;
    if (nav.setFrontPenalty) {
      if (!this.frontPen) {
        this.frontPen = [new Uint8Array(F.count), new Uint8Array(F.count)];
        for (let t = 0; t < 2; t++) nav.setFrontPenalty(t, this.frontPen[t], F.n, Math.max(1, Math.round(F.cell / (nav.cell || 2))));
      }
      for (let t = 0; t < 2; t++) { const P = this.frontPen[t], Z = F.zone[t]; for (let i = 0; i < F.count; i++) P[i] = FRONT_PENALTY[Z[i]]; }
    }
  }

  /** Verified enemy AT teams and armour (two or more observers, confident) become killzones on our vehicles' routes. */
  private updateDanger(time: number): void {
    const B = this.board, nav = this.game.nav as any, C = this.circles;
    if (!nav.setDanger) return;
    for (let team = 0; team < 2; team++) {
      let k = 0;
      for (let i = 0; i < B.cap && k < 16; i++) {
        if (B.team[i] !== team || time - B.last[i] > 40) continue;
        const cat = B.cat[i];
        if (cat !== ObsCat.AT_INFANTRY && cat !== ObsCat.ARMOUR) continue;
        if (B.obsN[i] < 2 || B.confidence(i, time) < 0.5) continue;
        C[k * 3] = B.x[i]; C[k * 3 + 1] = B.z[i]; C[k * 3 + 2] = cat === ObsCat.ARMOUR ? 90 : 70;
        k++;
      }
      nav.setDanger(team, C, k);
      this.dangerZones[team] = k;
    }
  }

  /** Killzones on each side's route planning (telemetry). */
  readonly dangerZones = [0, 0];
  private invAcc = 0;
  private readonly stimAt = new Float32Array(SOLDIER_CAPACITY);
  /** Actuator cadence: frame counter, the time each one has accumulated since its last update, its next frame. */
  private actFrame = 0;
  private gridFrame = 0;
  private readonly actDt = new Float32Array(SOLDIER_CAPACITY);
  private readonly actNext = new Int32Array(SOLDIER_CAPACITY);
  /** Smoothed AI step time (ms) for the adaptive ray budget. */
  private stepMsAvg = 0;
  maxRaysPerFrame(): number {
    const base = Math.min(48, Math.max(AI_TUNING.raysPerFrame, Math.round(AI_TUNING.raysPerFrame * this.game.soldiers.length / 240)));
    return this.stepMsAvg > 1.75 ? Math.max(AI_TUNING.raysPerFrame, base >> 1) : base;
  }
  private physAcc = 0;

  update(dt: number): void {
    const t0 = performance.now();
    const g = this.game, time = g.time, S = this.S, M = meter.on ? meter : null;
    // Spatial grids every other frame (MM1): 8 cm of infantry / 0.7 m of fast vehicle movement between rebuilds is
    // inside every query's margin (grid cells are 16 m; queries add 2 m and more).
    if (M) M.sub(A_GRID);
    if ((this.gridFrame++ & 1) === 0) this.rebuildGrid();
    if (M) M.sub(A_SEE);
    this.radio.update(time);
    this.smoke.update(dt, time, g);
    this.smokeGrid.update(dt, time, this.smoke, g);
    this.investigation.decay(dt);
    if ((this.invAcc += dt) >= 1) { this.invAcc = 0; this.bodiesTick(time); }
    if ((this.physAcc += dt) >= 0.5) { this.physAcc = 0; this.physicalTick(); }
    if (M) M.sub(A_TACTIC);
    this.tactics.update(dt);
    if (M) M.sub(A_SEE);
    this.calm.refresh(time);

    // Fixed AI clock: perception and tactics as id-modulo slices.
    this.acc = Math.min(this.acc + dt * AI_TUNING.clockHz, MAX_STEPS);
    while (this.acc >= 1) {
      this.acc -= 1;
      const f = ++this.frame;
      if (M) M.sub(A_SEE);
      const pSlice = f % PERCEPTION_SLICES;
      for (let o = pSlice; o < S; o += PERCEPTION_SLICES) {
        const ps = g.soldiers[o];
        if (!this.agents[o] || !ps.alive) continue;
        // Passengers shut inside a hull (no gun, no open hatch or exterior seat) see nothing outside: no sweep.
        const pv = ps.vehicle;
        if (pv && ps.seat > 0 && !pv.seatExposed(ps.seat) && pv.mountList(ps.seat).length === 0) continue;
        // (neighbours in a slice are a multiple of its length apart: by their place in it, they take turns)
        if (!this.updateLod(o, (f / PERCEPTION_SLICES | 0) + (o / PERCEPTION_SLICES | 0))) continue;
        this.engine.perceive(o);
        if (this.calm.tier[o] && this.agents[o]!.target) this.engine.onWake(o);
      }
      if (M) M.sub(A_THINK);
      const tSlice = f % TACTICAL_SLICES;
      for (let o = tSlice; o < S; o += TACTICAL_SLICES) {
        if (!this.agents[o] || !g.soldiers[o].alive) continue;
        const k = this.calm.tier[o];
        if (k && (((f / TACTICAL_SLICES | 0) + (o / TACTICAL_SLICES | 0)) & (k === 1 ? 1 : 3))) continue;
        this.engine.tactical(o);
      }
    }
    // Global line-of-sight budget for this rendered frame (maxRaysPerFrame): 20 rays per 200 soldiers, 20..48, halved
    // while the AI step is running over its 1.75 ms budget (the queue is prioritised, so the cut drops the least urgent).
    if (M) M.sub(A_RAYS);
    this.engine.processLos(this.maxRaysPerFrame());
    if (M) M.sub(A_COMMAND);

    // The sides' commanders (each thinks once a second, half a second apart) and the other big jobs (the frontline grid
    // every 1.5 s, the vehicles' danger layers every 2 s) take turns: one of them a frame, whatever else is due waits.
    let free = true;
    const turn = (left: number, every: number, job: () => void): number => {
      if (left > 0 || !free) return left;
      free = false; job();
      return Math.max(every / 2, left + every);
    };
    this.commanderTimer = turn(this.commanderTimer - dt, 0.5, () => { this.commanders[this.commanderTurn].think(time); this.commanderTurn = 1 - this.commanderTurn; });
    this.frontTimer = turn(this.frontTimer - dt, 1.5, () => this.updateFrontline(time));
    this.dangerTimer = turn(this.dangerTimer - dt, 2, () => this.updateDanger(time));
    this.bnTimer = turn(this.bnTimer - dt, 2.5, () => this.battalions.tick(time, this.radio));
    this.netT = turn(this.netT - dt, 1, () => this.answerNets(time));
    this.siegeTimer = turn(this.siegeTimer - dt, 0.5, () => this.siegeTargets(time));
    if ((this.reconTimer -= dt) <= 0) { this.reconTimer = 1; this.recon.decay(1); }

    if (M) M.sub(A_SQUADS);
    this.squads.update(dt, this.agents);
    if (M) M.sub(A_ORDERS);
    this.orchestrator.update(dt);
    if (M) M.sub(A_ACT);

    // Actuators: intent → motion / aim / fire / vehicle controls, on a cadence set by what each one is doing (MM1: 500
    // actuators inside the 1.75 ms AI budget):
    //   every frame  aircraft pilots below 25 m (take-off, landing, NOE)
    //   30 Hz        pilots above that; soldiers firing; engaged gunners; drivers manoeuvring or near obstacles
    //   20 Hz        soldiers aiming or on the move; idle gunners; drivers on open road
    //   15 Hz        idle soldiers; parked or holding drivers
    // and, for those at rest far from the player (calm.ts), no more often than REST: a walk or a drive on open road
    // still steered 7 to 12 times a second whatever the frame rate, standing about or watching 2.5 to 7.
    // Each update gets the time elapsed since its last; physics integrates every frame with the last controls.
    const fr = ++this.actFrame, AN = this.actNext;
    for (let o = 0; o < S; o++) {
      const a = this.agents[o];
      if (!a) continue;
      const s = g.soldiers[o];
      if (!s.alive) { this.actDt[o] = 0; continue; }
      if (fr < AN[o] && !s.isPlayer) { this.actDt[o] += dt; continue; }
      const sv = s.vehicle, engaged = a.target !== null && a.targetVisible, k0 = this.calm.tier[o];
      let period: number, rest = 0;
      if (sv) {
        const k = sv.def.kind;
        if (s.seat === 0 && (k === 'heli' || k === 'jet')) period = sv.altitude < 25 ? 1 : 2; // flight control: every frame near the ground
        else if (s.seat === 0) {
          // parked / holding 15 Hz; open road (20 m+ clear ahead, no manoeuvre under way) 20 Hz; otherwise 30 Hz
          const d = a as any;
          period = a.holdVehicle || a.speedCap < 0.5 ? 4 : d.clearAhead > 20 && !(d.reverseTimer > 0) && !(d.turnRev > 0) ? 3 : 2;
          if (k0 && period > 2) rest = period === 4 ? REST[k0].still : REST[k0].move;
        }
        else { period = engaged ? 2 : 3; if (k0) rest = REST[k0].watch; }
        a.state = s.seat === 0 ? VMODE_NAMES[this.orchestrator.manifests[sv.id].mode] : 'crew';
      } else {
        // Firing 30 Hz; aiming or on the move 20 Hz; standing with nowhere to go 15 Hz.
        period = a.fireMode !== 0 ? 2 : engaged || a.hasGoal || (a as any).walkTo || (a as any).dodgeUntil > time ? 3 : 4;
        if (k0 && period > 2) rest = period === 4 ? REST[k0].still : REST[k0].move;
        a.state = ACTION_NAMES[this.st.action[o]];
      }
      if (rest) period = Math.max(period, Math.floor(rest / dt));
      // (staggered by id so each cadence spreads evenly over the frames)
      AN[o] = fr + period - (AN[o] === 0 ? o % period : 0);
      a.update(dt + this.actDt[o]); this.actDt[o] = 0;
    }

    if (M) M.sub(-1);
    const ms = performance.now() - t0;
    this.msAvg = this.msAvg * 0.95 + ms * 0.05;
    this.stepMsAvg = this.msAvg;
    this.statT += dt;
    if (this.statT >= 1) {
      const es = this.engine.stats;
      this.stats.ms = this.msAvg;
      this.stats.perceptionHz = (es.perceptions - this.statP) / this.statT;
      this.stats.tacticalHz = (es.tactical - this.statT2) / this.statT;
      this.stats.raysHz = (es.rays - this.statR) / this.statT;
      this.statP = es.perceptions; this.statT2 = es.tactical; this.statR = es.rays;
      this.stats.losQueue = es.raysQueued;
      this.stats.tickets = this.orchestrator.activeTickets();
      let open = 0;
      for (let i = 0; i < this.radio.messages.length; i++) {
        const st = this.radio.messages[i].state;
        if (st === MsgState.OPEN || st === MsgState.CLAIMED) open++;
      }
      this.stats.radioOpen = open;
      let c = 0;
      for (let i = 0; i < this.squads.convoys.length; i++) if (this.squads.convoys[i].active) c++;
      this.stats.convoys = c;
      this.statT = 0;
    }
  }

  /**
   * What the AI knows and is doing about one soldier, read from the data its decisions use
   * (assignment and why, action, target, movement goal and navigation status, recent failures).
   */
  explainSoldier(s: SoldierLike): string {
    const g = this.game, a = s.ai as any, q = s.squad as any;
    if (!s.alive) return `${s.name}: dead`;
    const sa = s as any, FO = (g as any).fieldOps;
    const mo = this.st.morale[s.id];
    const L: string[] = [`${s.name} ${CLASS_NAMES[s.cls]} · ${ROLE_NAMES[sa.role ?? 0]}${sa.sfTeam >= 0 && q && q.sfName ? ` (${q.sfName})` : ''} ${teamName(s.team)}` +
      ` · morale ${MORALE_NAMES[moraleBand(mo)]} ${mo.toFixed(2)}${FO && FO.panicking(s.id) ? ' (PANIC)' : ''}${sa.downed ? ' · DOWNED' : ''}${sa.pow ? ' · POW' : ''}`];
    if (q) {
      L.push(` squad ${q.id} [${q.classTag || 'LIGHT'}]${q.cqb > 0.5 ? ' [CQB]' : ''}${q.held ? ` [${q.held}]` : ''} (${q.alive} alive): order ${ORDER_NAMES[q.order]}, posture ${['assault', 'defend', 'bound', 'flank', 'regroup', 'mounted', 'hold'][q.posture]}`);
      if (q.objective) {
        const f = q.objective, d = Math.hypot(f.x - q.cx, f.z - q.cz);
        L.push(` objective ${f.name} (${f.owner === q.team ? 'ours' : f.owner < 0 ? 'neutral' : 'enemy'}), ${d < 25 ? 'arrived' : `${d.toFixed(0)} m away`}, for ${(g.time - q.objSince).toFixed(0)} s${q.assignWhy ? ` — ${q.assignWhy}` : ''}`);
      }
      L.push(` why: ${this.commanders[s.team].squadWhy(q)}`);
      if (q.decisionWhy) L.push(` squad Q1–Q6: ${q.decisionWhy}`);
      // The squad as a group: what it is doing, its leader, how together it is.
      const ld = q.leader >= 0 ? g.soldiers[q.leader] : null;
      let far = 0, maxD = 0, foot = 0;
      for (let i = 0; i < q.count; i++) {
        const m = g.soldiers[q.members[i]];
        if (!m.alive || m.vehicle) continue;
        foot++;
        const d = ld && ld.alive && !ld.vehicle ? Math.hypot(m.pos.x - ld.pos.x, m.pos.z - ld.pos.z) : Math.hypot(m.pos.x - q.cx, m.pos.z - q.cz);
        if (d > maxD) maxD = d; if (d > 45) far++;
      }
      L.push(` squad state: ${q.intent} for ${(g.time - q.intentT).toFixed(0)} s; ${q.opId >= 0 ? `operation ${q.opId}` : 'no operation'}; leader ${ld ? (ld === s ? 'this soldier' : ld.alive ? ld.name : 'dead') : 'none'}; ${foot} on foot, furthest ${maxD.toFixed(0)} m from the leader${far ? `, ${far} straggling` : ''}`);
      if (q.changes.length) L.push(` recent objective changes: ${q.changes.slice(-3).join('; ')}`);
      if (q.navFails) L.push(` squad route failures: ${q.navFails} (last ${(g.time - q.navFailT).toFixed(0)} s ago)`);
      if (q.transportState !== 'none') L.push(` transport: ${q.transport >= 0 ? g.vehicles.list[q.transport].def.label + ' ' : ''}${q.transportState} (${q.transportWhy}, ${(g.time - q.transportT).toFixed(0)} s ago)`);
      if (q.extractState !== 'none') L.push(` extraction: ${q.extractState} (${(g.time - q.extractT).toFixed(0)} s ago)`);
      if (q.waitSince > 0) L.push(` squad leader waiting for stragglers (${(g.time - q.waitSince).toFixed(0)} s)`);
      for (let k = 0; k < 3; k++) {
        const r = q.req[k];
        if (r.state !== 'none') L.push(` ${['fire mission', 'air support', 'resupply'][k]}: ${r.state}${r.why ? ` — ${r.why}` : ''} (${(g.time - r.t).toFixed(0)} s ago)`);
      }
    } else L.push(' no squad');
    if (s.vehicle) { L.push(` in ${s.vehicle.def.label}, seat ${s.vehicle.def.seats[s.seat].role}`); return L.join('\n'); }
    if (!a) return L.join('\n');
    const t = a.target;
    const KNOW = ['nothing', 'suspected (heard)', 'reported by a comrade', 'own last sighting', 'in sight'];
    L.push(` action ${ACTION_NAMES[this.st.action[s.id]]}, fire ${['hold', 'aimed', 'suppressive'][a.fireMode]}; ${t ? `target ${t.kind === 'vehicle' ? t.def.label : t.name} ~${Math.hypot(a.lastSeenX - s.pos.x, a.lastSeenZ - s.pos.z).toFixed(0)} m: ${KNOW[a.know]}, ${(g.time - a.lastSeenTime).toFixed(1)} s old` : 'no target'}`);
    L.push(` Q1–Q6: ${this.engine.traceOf(s.id)}`);
    const LS = (this.game as any).learning;
    if (LS) L.push(` ${LS.telemetry(s.id)}`);
    if (g.time < a.noLineUntil) L.push(` no line of fire from here (blocked bursts): moving for ${(a.noLineUntil - g.time).toFixed(0)} s more`);
    // Where it stands and why: its post in the squad's position plan (window / cover / open), or the order's area.
    if (q && q.planMode >= 0) {
      let k = -1; for (let i = 0; i < q.count; i++) if (q.members[i] === s.id) k = i;
      if (k >= 0 && k < q.plan.count) {
        const n = q.plan.node[k], kind = n < 0 ? 'open ground' : this.cover.inside[n] ? 'inside a building, at a window' : this.cover.bld[n] >= 0 ? 'at a building corner' : 'behind cover';
        const dP = Math.hypot(q.plan.x[k] - s.pos.x, q.plan.z[k] - s.pos.z);
        L.push(` post: ${['holding area', 'support-by-fire', 'flag defence'][q.planMode]} position ${dP < 2 ? 'taken' : `${dP.toFixed(0)} m away`} (${kind}); plan ${(g.time - q.planTime).toFixed(0)} s old`);
      }
    }
    if (t && a.targetVisible && q && q.order !== 0) {
      const dT = Math.hypot(a.lastSeenX - q.destX, a.lastSeenZ - q.destZ);
      if (dT > 90) L.push(` enemy in sight ${dT.toFixed(0)} m outside the squad's task area: fighting from here, not chasing (order ${ORDER_NAMES[q.order]})`);
    }
    if (a.dodgeUntil > g.time) L.push(' stepping out of a friendly vehicle\'s way');
    if (a.hasGoal) {
      const d = Math.hypot(a.goalX - s.pos.x, a.goalZ - s.pos.z);
      L.push(` moving to ${a.goalX.toFixed(0)},${a.goalZ.toFixed(0)} (${d.toFixed(0)} m): ${a.navStatus}; path ${a.nav.pending ? 'searching' : a.nav.failed ? 'none found' : `${a.nav.idx}/${a.nav.len}${a.nav.partial ? ' partial' : ''}`}; best ${a.progBest < 1e8 ? a.progBest.toFixed(0) : '-'} m ${(g.time - a.progT).toFixed(0)} s ago`);
    } else L.push(' holding position (no movement goal)');
    if (g.time - a.giveUpT < 30) L.push(` gave up on ${a.giveUpX.toFixed(0)},${a.giveUpZ.toFixed(0)} ${(g.time - a.giveUpT).toFixed(0)} s ago (unreachable from here)`);
    const tk = this.st.ticket[s.id];
    if (tk >= 0) { const v = this.orchestrator.ticketVehicle(s.id); if (v) L.push(` seat reserved in ${v.def.label}`); }
    return L.join('\n');
  }

  /** Role, assignment, crew, trip and the reason it is moving / stopped / unused, for one vehicle. */
  explainVehicle(v: VehicleLike): string {
    const m = this.orchestrator.manifests[v.id], a = v.driver && v.driver.ai ? v.driver.ai : null;
    const L: string[] = [`${v.def.label} ${teamName(v.team)} ${v.alive ? `${Math.round((100 * v.health) / v.def.health)}%` : 'destroyed'}`];
    if (!v.alive) return L[0];
    let crew = 0, pax = 0;
    for (let i = 0; i < v.seats.length; i++) if (v.seats[i]) { if (m.seatRole[i] >= 4) pax++; else crew++; }
    L.push(` crew ${crew}, passengers/riders ${pax}; mode ${VMODE_NAMES[m.mode]}`);
    if (!v.seats[0]) { L.push(` unused: ${this.orchestrator.unusedReason(v)}`); return L.join('\n'); }
    if (m.supports >= 0 || m.supportState !== 'none') L.push(` squad link: ${m.supports >= 0 ? `squad ${m.supports} ` : ''}${m.supportState} (${m.supportWhy}, ${(this.game.time - m.supportT).toFixed(0)} s ago)`);
    const role = this.commanders[v.team].vehicleRole(v.id);
    L.push(` task: ${role || (m.objective ? `own tasking toward ${m.objective.name}` : 'none')}`);
    L.push(` assignment: ${TASK_NAMES[m.taskKind]} for ${(this.game.time - m.taskT).toFixed(0)} s — ${m.taskWhy || '—'}`);
    if (m.servicing) L.push(' going for repairs (below half health)');
    if (m.squadId >= 0) {
      const q = this.squads.squads[m.squadId];
      L.push(` carrying squad ${q.id} to ${m.destX.toFixed(0)},${m.destZ.toFixed(0)} (drop ${Math.hypot(m.dismountX - v.pos.x, m.dismountZ - v.pos.z).toFixed(0)} m away)`);
    }
    if (m.lastTrip) L.push(` last trip: ${m.lastTrip}`);
    if (m.fireWhy) L.push(` fires: ${m.fireWhy}`);
    if (m.msg && m.msg.status) L.push(` request in hand: ${m.msg.status}`);
    const sl = this.orchestrator.park.slotOf(v);
    if (sl) L.push(` parking slot ${sl.row ? 'back row' : 'front row'} ${sl.occ === v.id ? '(parked in it)' : '(reserved)'}`);
    if (a) {
      const d = Math.hypot(a.driveX - v.pos.x, a.driveZ - v.pos.z);
      const conv = this.squads.convoyOf[v.id];
      const why = a.holdVehicle ? (m.mode === 1 ? 'waiting for passengers to board' : m.supportState === 'standby' ? 'parked on standby for its squad' : m.mode === 0 ? 'parked, no mission' : m.mode === 7 ? 'firing a mission' : 'holding its assigned position') : a.speedCap < 0.5 ? 'waiting for its convoy' : a.stuckRepeat >= 3 ? 'stuck here repeatedly (treated as arrived)' : (a as any).detourUntil > this.game.time ? 'detouring around an obstacle' : Math.abs(v.speed) < 1 && d > 15 ? 'stopped (path search / obstacle)' : 'driving';
      L.push(` ${why}; destination ${d.toFixed(0)} m; stuck events ${a.stuckTotal.toFixed(0)}`);
      if (conv >= 0) {
        const c = this.squads.convoys[conv];
        let idx = 0; for (let i = 0; i < c.count; i++) if (c.vehicles[i] === v.id) idx = i;
        L.push(` convoy ${c.id}: ${idx === 0 ? 'leading' : `${idx + 1}. of ${c.count}`}, ${c.state === 'assembling' ? 'forming up' : 'on the move'} — ${c.purpose} → ${c.destName}`);
      }
    }
    let seen = '';
    for (let i = 0; i < v.seats.length; i++) { const o = v.seats[i]; if (o && o.ai && o.ai.target && o.ai.targetVisible) { const t = o.ai.target; seen = `${t.kind === 'vehicle' ? t.def.label : 'infantry'} at ${Math.hypot(t.pos.x - v.pos.x, t.pos.z - v.pos.z).toFixed(0)} m`; break; } }
    L.push(` engaging: ${seen || 'nothing in sight'}`);
    return L.join('\n');
  }

  /** Explanation for whatever is nearest the camera's line of sight within 120 m (debug overlay). */
  explainAt(px: number, py: number, pz: number, dx: number, dy: number, dz: number): string {
    const g = this.game;
    let best: any = null, bs = 0.06;
    const consider = (e: any, x: number, y: number, z: number) => {
      const ex = x - px, ey = y - py, ez = z - pz, d = Math.hypot(ex, ey, ez);
      if (d < 2 || d > 120) return;
      const off = 1 - (ex * dx + ey * dy + ez * dz) / d;
      if (off < bs) { bs = off; best = e; }
    };
    for (const s of g.soldiers) if (s.alive && !s.isPlayer && !s.vehicle) consider(s, s.pos.x, s.pos.y + 1.2, s.pos.z);
    for (const v of g.vehicles.list) if (v.alive && !v.def.static) consider(v, v.pos.x, v.pos.y, v.pos.z);
    if (!best) return '';
    return best.kind === 'vehicle' ? this.explainVehicle(best) : this.explainSoldier(best);
  }

  /** Commander and orchestrator counters for tools/ai-eval.mjs. */
  evalStats(): object {
    const c = this.commanders.map((k) => ({ ...k.stats, byPurpose: k.stats.byPurpose.slice(), priorities: k.priorities.slice(), decision: k.lastDecision }));
    return { commanders: c, orchestrator: { ...this.orchestrator.stats }, convoys: { ...this.squads.stats }, blockedAt: this.orchestrator.blockedAt.slice(), deliberation: JSON.parse(JSON.stringify(deliberationStats)) };
  }

  /** Milestone 3 summary: squad classes, morale bands, POWs, location supply. */
  private m3Line(): string {
    const g = this.game as any, FO = g.fieldOps, LG = g.logistics;
    if (!FO) return '';
    const cls = new Array(SQUAD_CLASS_TAGS.length).fill(0), band = [0, 0, 0];
    for (const q of this.squads.squads as any[]) { if (q.kind !== SquadKind.INFANTRY || !q.alive) continue; cls[q.squadClass ?? 0]++; band[moraleBand(FO.morale[q.id] ?? 1)]++; }
    const tags = cls.map((n, i) => (n ? `[${SQUAD_CLASS_TAGS[i]}]${n}` : '')).filter(Boolean).join(' ');
    return `classes ${tags}\nsquad morale STEADY ${band[0]} SHAKEN ${band[1]} PANIC ${band[2]}  POWs ${FO.pows.length} (delivered ${FO.stats.powDelivered})\n` +
      `supply ${LG ? LG.summary() : ''}\nfield: mines ${FO.stats.minesLaid} builds ${Object.entries(FO.stats.buildsDone).map(([k, v]) => `${k} ${v}`).join(', ') || '—'} baits ${FO.stats.baits} feints ${FO.stats.feints}\n`;
  }

  /** Summary for the debug overlay. */
  statsLine(): string {
    const s = this.stats;
    let inf = 0, crew = 0;
    for (let i = 0; i < this.squads.squads.length; i++) if (this.squads.squads[i].kind === SquadKind.INFANTRY) inf++; else crew++;
    return `ai ${s.ms.toFixed(2)}ms  perc ${s.perceptionHz | 0}/s  tac ${s.tacticalHz | 0}/s  los ${s.raysHz | 0}/s\n` +
      `squads ${inf}+${crew}  convoys ${s.convoys}  seats ${s.tickets}  radio ${s.radioOpen}\n` + this.m3Line() +
      `${this.commanders[0].debugText()}\n${this.commanders[1].debugText()}\n${deliberationSummary()}`;
  }
}
