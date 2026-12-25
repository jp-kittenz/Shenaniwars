import { CONFIG } from '../core/config.js';
import {
  MicroMLP, MAX_SLOTS, MA, inp, actionMult, scaleUtility, roleRow, combatRow, SECTORS, SECTOR_N, N_OUT, OpResult, CmdCat, cmdCatMult, eta, ROLE_AXES, N_IN_M5,
} from '../ai/micro-mlp.ts';
import { Action, Archetype, ARCHETYPE_OF } from '../ai/types.ts';
import { Duty } from './field-duty.js';

/** Game action → contract action (the mask row its traces and utility read). */
const ACT = new Int8Array(32).fill(MA.NONE);
ACT[Action.ADVANCE] = MA.ADVANCE; ACT[Action.ENGAGE] = MA.ENGAGE; ACT[Action.SUPPRESS] = MA.SUPPRESS; ACT[Action.TAKE_COVER] = MA.TAKE_COVER;
ACT[Action.BOUND] = MA.BOUND; ACT[Action.FLANK] = MA.FLANK; ACT[Action.RETREAT] = MA.RETREAT; ACT[Action.RESUPPLY] = MA.RESUPPLY;
ACT[Action.BOARD] = MA.REBOARD_TRANSPORT; ACT[Action.INVESTIGATE] = MA.RECON_OBSERVE; ACT[Action.AMBUSH] = MA.ENGAGE; ACT[Action.SCREEN] = MA.BOUND;
ACT[Action.HOLD] = MA.HOLD_POST; ACT[Action.REGROUP] = MA.NONE; ACT[Action.REPAIR] = MA.REPAIR; ACT[Action.HEAL] = MA.HEAL; ACT[Action.CREW_WAIT] = MA.NONE;
ACT[Action.BUILD] = MA.BUILD; ACT[Action.DRAG] = MA.BUDDY_DRAG; ACT[Action.ESCORT] = MA.ESCORT_POW; ACT[Action.MORTAR] = MA.MORTAR_FIRE;
/** Field duty → contract action. */
const DUTY_MA = [MA.OVERWATCH_SNIPE, MA.BUDDY_DRAG, MA.BUDDY_DRAG, MA.TAKE_COVER, MA.FINAL_ASSAULT, MA.TAKE_COVER, MA.BUILD, MA.REPAIR,
  MA.LOOT_CHECKPOINT, MA.HOLD_POST, MA.RESCUE_POW, MA.RETREAT, MA.RECON_OBSERVE, MA.TAKE_COVER, MA.REBOARD_TRANSPORT, MA.ADVANCE,
  MA.FINAL_ASSAULT, MA.REPAIR, MA.RECON_OBSERVE]; // (16 BREACH_WALL, MM1: a breaching charge is the start of an assault; 17 MECH_POST, 18 RECON_OP)
/** Actions the network never re-weighs: deterministic authority (danger-close holds, seat tickets, crew posts). */
const FIXED = new Uint8Array(32); FIXED[Action.HOLD] = 1; FIXED[Action.BOARD] = 1; FIXED[Action.CREW_WAIT] = 1;

/** A soldier's three clocks in `clock`, seconds of the simulation: alive, in his role, since his last checkpoint. */
const ALIVE = 0, TENURE = 1, CHECKPOINT = 2;

const X = new Float32Array(14), XC = new Float32Array(10), IDS = new Int32Array(128), G3 = new Uint32Array(3);

/**
 * Reward-modulated real-time Micro-MLP — the game glue (the network itself is src/ai/micro-mlp.ts). Keeps the
 * per-soldier lifecycle (life generation, time alive / in role, veteran checkpoint, grace after landing or getting
 * out, role-switch blend), feeds the 14 inputs from what the soldier's brain already computed, re-weighs the action
 * utilities inside the Q1–Q6 gate, resolves rewards synchronously when they happen (kills, deaths, wounds, objectives,
 * drags, CPR, prisoners, panic), shares big lessons with squadmates within 25 m, resolves delayed specialist gadgets
 * (mines, mortar volleys, checkpoints), samples sector drift for the commander, keeps the danger / opportunity
 * memory that route costs read, estimates the opponent's style from what is actually seen, and bridges the
 * commander's 10 → 6 → 5 net to its operations. Learning is off (all multipliers exactly 1×) with `?nolearn`, or with
 * `?simseed=` unless `&learn=1`.
 */
export class LearningSystem {
  constructor(game) {
    this.game = game;
    const qs = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
    const simseed = Number(qs.get('simseed'));
    this.enabled = !(qs.has('nolearn') || (simseed && qs.get('learn') !== '1'));
    this.simSeed = simseed || CONFIG.seed;
    /** Seeded runs are replayable: the wall-clock frame-time skip is off so identical inputs give identical weights. */
    this.deterministic = !!simseed;
    this.mlp = new MicroMLP();
    this.mlp.matchStart(this.simSeed, this.enabled);
    const T = game.map.terrain;
    this.half = T.size / 2; this.cell = T.size / SECTOR_N;
    this.doctrineDecayTimer = 60; this.spatialTickTimer = 1.5; this.opponentWindowTimer = 10;
    this.skipUpdates = false;
    // Opponent observation window counters per observer faction.
    this.win = [0, 1].map(() => ({ shots: 0, elevated: 0, eng: 0, closeUrban: 0, airRuns: 0, impacts: 0, rearContacts: 0, rearAttacks: 0, stealthDet: 0, lowVisDet: 0 }));
    this.seenBy = [new Float32Array(4096).fill(-1e9), new Float32Array(4096).fill(-1e9)];
    this.airRunT = new Float32Array(256).fill(-1e9);
    /** (Flat, by soldier id: as fields of the soldiers each addition was a number object, some 38 KB a frame.) */
    this.clock = new Float64Array(4096 * 3);
    this.flagOwner = new Int8Array(64).fill(-2);
    this.pendingOps = [[], []];
    this.stats = { eligible: 0, modulated: 0, rewardsByKind: {}, peerShares: 0, gadgets: 0, gadgetResolved: [0, 0, 0, 0], roleSwitches: 0, deathWrites: 0, vetWrites: 0, ops: 0, opsResolved: 0, pathMem: 0, maxActionMult: 1, minActionMult: 1 };
    for (const s of game.soldiers) this._initSoldier(s);
    this.slotsOf = [0, 1].map((f) => Int32Array.from(game.soldiers.filter((s) => s.team === f && s.id < MAX_SLOTS).map((s) => s.id)));
    const bus = game.bus;
    bus.on('spawn', (s) => this.onSpawn(s));
    bus.on('kill', (attacker, victim) => this.onKill(attacker, victim));
    bus.on('vehicle:destroyed', (v, attacker) => this.onVehicleKill(v, attacker));
    bus.on('flag:changed', (f, owner) => this.onFlag(f, owner));
    bus.on('noise', (x, z, r, team, shooterId) => this.onNoise(x, z, r, team, shooterId));
    // Visibility gate for the opponent model: wrap the side-wide observation board (only what a side actually saw).
    const B = game.ai.board;
    if (B) { const observe = B.observe.bind(B); B.observe = (team, ent, cat, x, z, vx, vz, observer, time) => { if (team >= 0 && team < 2 && ent >= 0 && ent < 4096) this.seenBy[team][ent] = time; return observe(team, ent, cat, x, z, vx, vz, observer, time); }; }
    // Route costs read the spatial memory (danger / opportunity per sector).
    if (game.nav && game.nav.attachMemory) game.nav.attachMemory(this.mlp.spatialMemoryGrids, SECTOR_N, T.size, SECTORS);
  }

  get active() { return this.enabled; }

  _initSoldier(s) {
    s.lifeGeneration = 0; this.clock.fill(0, s.id * 3, s.id * 3 + 3); s.learningGraceTimer = 0;
    s.hasCompletedSpecialistAction = false; s.roleBlendRemaining = 0;
    s._mlpProfile = s.profile | 0; s._mlpPrevVeh = false; s._mlpPrevChute = false; s._mlpPrevPow = false;
    s._mlpElig = false; s._mlpCover = 0; s._mlpFront = 0; s._mlpMA = MA.NONE; s._mlpTraceT = 0; s._mlpShots = 0; s._mlpWoundT = -1e9;
  }

  sector(x, z) {
    const c = Math.min(SECTOR_N - 1, Math.max(0, Math.floor((x + this.half) / this.cell))), r = Math.min(SECTOR_N - 1, Math.max(0, Math.floor((z + this.half) / this.cell)));
    return r * SECTOR_N + c;
  }

  /** Contract eligibility: alive, on foot on the ground, not surrendering / prisoner, grace elapsed. */
  isEligibleLearningInfantry(s) {
    // (the network's 500 slots are the 500 active soldiers; reserves, indices 500..599, decide at neutral 1×)
    return s.id < MAX_SLOTS && s.alive && !s.isPlayer && !s.vehicle && s.grounded !== false && !s.parachute && !s.pow && !s.downed && s.learningGraceTimer <= 0;
  }

  // ------------------------------------------------------------------ lifecycle

  onSpawn(s) {
    s.lifeGeneration = ((s.lifeGeneration + 1) >>> 0) || 1;
    this.clock.fill(0, s.id * 3, s.id * 3 + 3); s.hasCompletedSpecialistAction = false; s.roleBlendRemaining = 0;
    s.learningGraceTimer = 0; s._mlpProfile = s.profile | 0; s._mlpShots = this._shots(s);
    // Respawn inheritance: the faction's living doctrine for his role.
    if (this.enabled && !s.isPlayer && s.id < MAX_SLOTS) this.mlp.inherit(s.id, s.team, roleRow(s.profile | 0));
  }

  _shots(s) { let n = 0; for (const w of s.weapons) n += w.shot | 0; return n; }

  /** Per frame: timers, transitions, blends, checkpoints, doctrine decay, spatial commits, opponent windows. */
  update(dt) {
    const g = this.game, M = this.mlp, C = this.clock;
    this.skipUpdates = this.enabled && !this.deterministic && g._simT0 !== undefined && performance.now() - g._simT0 > 14.5;
    // Doctrine decay first, before any coinciding veteran write-backs.
    if ((this.doctrineDecayTimer -= dt) <= 0) { this.doctrineDecayTimer += 60; if (this.enabled) M.decayDoctrine(); }
    for (const s of g.soldiers) {
      if (!s.alive || s.isPlayer) continue;
      // Grace after a parachute touchdown, getting out of a vehicle, or a prisoner's release.
      if ((s._mlpPrevChute && !s.parachute) || (s._mlpPrevVeh && !s.vehicle) || (s._mlpPrevPow && !s.pow)) s.learningGraceTimer = 2.0;
      s._mlpPrevChute = !!s.parachute; s._mlpPrevVeh = !!s.vehicle; s._mlpPrevPow = !!s.pow;
      if (s.learningGraceTimer !== 0) s.learningGraceTimer = Math.max(0, s.learningGraceTimer - dt);
      const k = s.id * 3;
      C[k + ALIVE] += dt; C[k + TENURE] += dt; C[k + CHECKPOINT] += dt;
      if (!this.enabled || s.id >= MAX_SLOTS) continue;
      // Mid-life role switch: outgoing role's write-back, then a 5 s target-tracking blend toward the new doctrine.
      const prof = s.profile | 0;
      if (prof !== s._mlpProfile) {
        M.writeBack(s.id, s.team, roleRow(s._mlpProfile), MicroMLP.alpha(C[k + TENURE], s.hasCompletedSpecialistAction));
        M.startRoleBlend(s.id, s.team, roleRow(prof));
        s.roleBlendRemaining = 5; C[k + TENURE] = 0; C[k + CHECKPOINT] = 0; s._mlpProfile = prof; this.stats.roleSwitches++;
      }
      if (s.roleBlendRemaining > 0) s.roleBlendRemaining = M.blendStep(s.id, dt, s.roleBlendRemaining);
      // Living veteran checkpoint every 60 s.
      if (C[k + CHECKPOINT] >= 60) {
        C[k + CHECKPOINT] = 0;
        const a = 0.5 * MicroMLP.alpha(C[k + ALIVE], s.hasCompletedSpecialistAction);
        if (a > 0) { M.writeBack(s.id, s.team, roleRow(prof), a); this.stats.vetWrites++; }
      }
    }
    if ((this.spatialTickTimer -= dt) <= 0) { this.spatialTickTimer += 1.5; M.commitSpatial(); }
    if ((this.opponentWindowTimer -= dt) <= 0) { this.opponentWindowTimer += 10; this._opponentWindow(); }
    this._gadgetTimers();
  }

  // ------------------------------------------------------------------ soldier modulation (inside the Q1–Q6 gate)

  /**
   * Called by the soldier's brain right before it proposes its options: builds the 14 inputs, runs the forward
   * pass, steps the eligibility traces for what he has been doing, samples his sector, and re-weighs every action's
   * utility (sign-aware) except the ones deterministic systems own.
   */
  modulate(o, s, sc, hp, morale, ammo, threatSum, cover, nearest, sup, action, actionCount) {
    if (!this.enabled) return;
    const elig = this.isEligibleLearningInfantry(s);
    s._mlpElig = elig;
    if (!elig) return;
    this.stats.eligible++;
    const g = this.game, M = this.mlp;
    const FO = g.fieldOps, dk = FO && FO.duty ? FO.duty.kind[o] : -1;
    s._mlpMA = (action === Action.DUTY && dk >= 0 ? DUTY_MA[dk] : ACT[action]) ?? MA.NONE;
    // The forward pass (and the trace step over the elapsed time) runs at most once a second per soldier (MM1: 500
    // soldiers; 0.5 s before): the inputs move slowly, and decisions in between reuse the slot's cached multipliers.
    const mult = g.time - s._mlpTraceT >= 1 ? this._forward(o, s, hp, morale, ammo, threatSum, cover, nearest, sup) : M.multView[o];
    for (let i = 0; i < actionCount; i++) {
      if (sc[i] === 0 || FIXED[i]) continue;
      const mi = (i === Action.DUTY && dk >= 0 ? DUTY_MA[dk] : ACT[i]) ?? MA.NONE; // (an unmapped action or duty is never re-weighed)
      const m = actionMult(mult, mi);
      if (m > this.stats.maxActionMult) this.stats.maxActionMult = m;
      if (m < this.stats.minActionMult) this.stats.minActionMult = m;
      sc[i] = scaleUtility(sc[i], m);
    }
    this.stats.modulated++;
  }

  /** Builds the 14 inputs, runs the forward pass, steps the traces and samples his sector. */
  _forward(o, s, hp, morale, ammo, threatSum, cover, nearest, sup) {
    const g = this.game, ai = g.ai, F = ai.frontline, env = g.environment;
    // Friendly (his squad within 50 m) vs perceived enemy power.
    let friendly = 1;
    const q = s.squad;
    if (q) for (let k = 0; k < q.count; k++) { const m = g.soldiers[q.members[k]]; if (m !== s && m.alive && !m.downed && !m.vehicle && (m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2 < 2500) friendly++; }
    const fc = F ? F.index(s.pos.x, s.pos.z) : -1;
    const field = F && fc >= 0 ? F.field[fc] : 0, zone = F && fc >= 0 ? F.zone[s.team][fc] : 0;
    const front = s.team === 1 ? field : -field;
    let cpNear = false;
    const CL = g.fieldOps && g.fieldOps.cps ? g.fieldOps.cps.list : null;
    if (CL) for (let k = 0; k < CL.length; k++) { const c = CL[k]; if (!c.dead && (c.x - s.pos.x) ** 2 + (c.z - s.pos.z) ** 2 < 1600) { cpNear = true; break; } }
    const urban = ai.urban ? ai.urban.at(s.pos.x, s.pos.z) : 0;
    const elevated = s.pos.y - g.map.terrain.height(s.pos.x, s.pos.z) > 3;
    const row = roleRow(s.profile | 0);
    X[0] = inp(hp, 0, 1); X[1] = inp(morale, 0, 1); X[2] = inp(ammo, 0, 1); X[3] = inp(threatSum / 10, 0, 1); X[4] = inp(cover, 0, 1);
    X[5] = inp(nearest / Math.max(1, env ? env.visibilityRangeMeters : 600), 0, 1);
    X[6] = inp((friendly - threatSum) / Math.max(1, friendly + threatSum), -1, 1);
    X[7] = inp(front, -1, 1);
    X[8] = zone === 3 || zone === 4 || cpNear ? 1 : 0;
    X[9] = urban > 0.5 ? 1 : elevated ? 0.6 : 0;
    X[10] = inp(sup, 0, 1); X[11] = ROLE_AXES[row][0]; X[12] = ROLE_AXES[row][1]; X[13] = 1;
    s._mlpCover = X[4]; s._mlpFront = X[7];
    const M = this.mlp;
    this._m5Inputs(o, s, X[4], sup);
    const mult = M.forward(o, X);
    // Traces for what he has been doing since the last pass.
    M.traceStep(o, s._mlpMA, g.time - s._mlpTraceT);
    s._mlpTraceT = g.time;
    M.sample(o, s.team, this.sector(s.pos.x, s.pos.z));
    return mult;
  }

  /**
   * Milestone 5 physical channels into the MicroMLPInputBuffer: live cover integrity (DynamicCoverGrid), breach /
   * flank exposure (voxel collapses), ballistic suppression, investigation suspicion and LKP recency, smoke
   * concealment (8 m grid), critical danger of a nearby vehicle (cook-off / fire / flooding), water depth, ammo
   * scarcity (tracked pools).
   */
  _m5Inputs(o, s, cover, sup) {
    const g = this.game, ai = g.ai, X5 = this.mlp.inputM5, b = o * N_IN_M5, x = s.pos.x, z = s.pos.z, time = g.time;
    const CG = g.coverGrid, VX = g.voxels, INV = ai.investigation, SG = ai.smokeGrid, V = g.vdmg;
    X5[b] = inp(CG && CG.integrityAt ? CG.integrityAt(x, z, cover) : cover, 0, 1);
    X5[b + 1] = inp(VX && VX.breachExposure ? VX.breachExposure(s.team, x, z, time) : 0, 0, 1);
    X5[b + 2] = inp(sup, 0, 1);
    X5[b + 3] = INV ? inp(INV.suspicion[o], 0, 1) : 0;
    X5[b + 4] = INV ? inp(INV.recency(o, time), 0, 1) : 0;
    X5[b + 5] = SG ? inp(SG.sample(x, z), 0, 1) : 0;
    let crit = s.vehicle && V ? V.criticalDanger(s.vehicle, time) : 0;
    if (!crit && V && this._critNear) crit = this._critNear(s, time);
    X5[b + 6] = inp(crit, 0, 1);
    const depth = CONFIG.world.waterLevel - g.map.terrain.height(x, z);
    X5[b + 7] = inp(depth / 3.5, 0, 1);
    const P = g.ammoPools;
    X5[b + 8] = P ? inp(P.sync(o, s.rifle, s.launcher, s.frags | 0, s.smokes | 0), 0, 1) : 0;
  }

  /** A cooking-off / burning vehicle within 15 m counts as critical danger for a soldier on foot. */
  _critNear(s, time) {
    const V = this.game.vdmg, list = this.game.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.alive || !v.dmgState || (v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2 > 225) continue;
      const c = V.criticalDanger(v, time);
      if (c > 0.7) return c;
    }
    return 0;
  }

  // ------------------------------------------------------------------ rewards

  /** Synchronous reward on soldier s (only while he is eligible), with 25 m peer sharing for big lessons. */
  reward(s, kind, outcome, efficiency, exposure, tactical, objective, wasEligible = s._mlpElig) {
    if (!this.enabled || !s || s.isPlayer || !wasEligible || s.id >= MAX_SLOTS) return 0;
    const M = this.mlp, id = M.nextEventId();
    const R = M.reward(s.id, s._mlpMA, outcome, efficiency, exposure, tactical, objective, s._mlpFront, s.roleBlendRemaining > 0, id, this.skipUpdates);
    if (R !== 0) this.stats.rewardsByKind[kind] = (this.stats.rewardsByKind[kind] || 0) + 1;
    if (Math.abs(R) >= 0.9 && !this.skipUpdates) this._peers(s, R, id);
    return R;
  }

  /** Vicarious learning: squadmates within 25 m (eligible, not the primary, event not yet seen). */
  _peers(s, R, id) {
    const q = s.squad, g = this.game, M = this.mlp;
    if (!q) return;
    for (let i = 0; i < q.count; i++) {
      const m = g.soldiers[q.members[i]];
      if (m.id === s.id || !this.isEligibleLearningInfantry(m) || (m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2 > 25 * 25) continue;
      if (!M.markEvent(m.id, id)) continue;
      const k = eta(R, m._mlpFront), blending = m.roleBlendRemaining > 0;
      if (combatRow(roleRow(m.profile | 0))) M.applyDelta(m.id, k * 0.25 * R, 0, 1, blending, 2);
      M.applyDelta(m.id, k * 0.30 * R, 1, 1, blending, 4);
      M.stats.peerUpdates++; this.stats.peerShares++;
    }
  }

  onKill(attacker, victim) {
    const g = this.game, M = this.mlp;
    if (victim && victim.kind === 'soldier') {
      const f = victim.team, c = this.sector(victim.pos.x, victim.pos.z);
      M.impulse(f, 0, c, 1.0);
      if (attacker && attacker.team !== f) M.impulse(1 - f, 1, c, 0.6);
      if (!victim.isPlayer && this.enabled && victim.id < MAX_SLOTS) {
        this.reward(victim, 'death', -1.0, 0, -0.3 * (1 - victim._mlpCover), 0, 0);
        // Death write-back into the faction's doctrine for his role.
        const a = MicroMLP.alpha(this.clock[victim.id * 3 + ALIVE], victim.hasCompletedSpecialistAction);
        if (a > 0) { M.writeBack(victim.id, victim.team, roleRow(victim.profile | 0), a); this.stats.deathWrites++; }
      }
    }
    if (attacker && attacker.kind === 'soldier' && victim && attacker.team !== victim.team && !attacker.isPlayer) {
      const shots = this._shots(attacker), n = shots - attacker._mlpShots;
      attacker._mlpShots = shots;
      const eff = n <= 8 ? 0.25 : n > 40 ? -0.25 : 0;
      this.reward(attacker, 'kill', 0.6, eff, 0, 0, 0);
      // Mortar rounds: a volley gadget of this gunner resolves on its kills.
      this._mortarKill(attacker);
    }
    void g;
  }

  onVehicleKill(v, attacker) {
    if (!attacker || attacker.kind !== 'soldier' || attacker.team === v.team) return;
    this.mlp.impulse(1 - attacker.team, 0, this.sector(v.pos.x, v.pos.z), 1.5);
    this.mlp.impulse(attacker.team, 1, this.sector(v.pos.x, v.pos.z), 0.8);
    const a = ARCHETYPE_OF[v.def.type];
    this.reward(attacker, 'vehicle kill', a === Archetype.MBT || a === Archetype.HT ? 1.0 : 0.8, 0, 0, 0, 0);
  }

  /** A wound (≥ 15 hp, at most every 2 s): exposure penalty scaled by how exposed he was; a danger impulse. */
  onHit(victim, attacker, amount) {
    if (!victim || victim.isPlayer) return;
    const t = this.game.time;
    this.mlp.impulse(victim.team, 0, this.sector(victim.pos.x, victim.pos.z), 0.2);
    if (amount < 15 || t - victim._mlpWoundT < 2) return;
    victim._mlpWoundT = t;
    this.reward(victim, 'wound', 0, 0, -0.2 * (1 - victim._mlpCover), 0, 0);
    void attacker;
  }

  /** Objective: taken with him inside the circle (+0.8); lost with him defending it (−0.5). */
  onFlag(f, owner) {
    const prev = this.flagOwner[f.id];
    this.flagOwner[f.id] = owner;
    const r = (f.radius || CONFIG.match.captureRadius || 16) + 10;
    for (let i = 0, ss = this.game.soldiers; i < ss.length; i++) { const s = ss[i];
      if (!s.alive || s.isPlayer || (s.pos.x - f.x) ** 2 + (s.pos.z - f.z) ** 2 > r * r) continue;
      if (s.team === owner) this.reward(s, 'objective', 0, 0, 0, 0, 0.8);
      else if (s.team === prev) this.reward(s, 'objective lost', 0, 0, 0, 0, -0.5);
    }
  }

  /** Tactical success (drag, CPR, prisoner delivered, build finished, revive): also marks a specialist action. */
  tactical(s, kind, amount) {
    if (!s) return;
    s.hasCompletedSpecialistAction = true;
    this.reward(s, kind, 0, 0, 0, amount, 0, s._mlpElig || this.isEligibleLearningInfantry(s));
  }

  /** Who finished a build site: the nearest living engineer / sapper of its squad, else its nearest member. */
  builderOf(site) {
    const g = this.game, q = g.ai.squads && site.squad !== undefined ? this._squad(site) : null;
    let best = null, bd = 40 * 40, bestRole = false;
    const scan = (m) => {
      if (!m || !m.alive || m.isPlayer || m.team !== site.team) return;
      const d = (m.pos.x - site.x) ** 2 + (m.pos.z - site.z) ** 2, eng = m.role === 4 || m.role === 3;
      if (d > 40 * 40) return;
      if ((eng && !bestRole) || ((eng === bestRole) && d < bd)) { best = m; bd = d; bestRole = eng; }
    };
    if (q) for (let i = 0; i < q.count; i++) scan(g.soldiers[q.members[i]]);
    else for (const m of g.soldiers) scan(m);
    return best;
  }

  _squad(site) { const FO = this.game.fieldOps; return FO && FO.squads ? FO.squads[site.squad] || null : null; }

  /** A mortar gunner fired: opens (or keeps) his volley gadget for the next 20 s. */
  mortarFired(s) {
    if (!this.enabled || s.isPlayer) return;
    const L = this._gadgets;
    if (L) for (const e of L) if (e.gadgetKind === 'mortar' && e.gadgetOwner === s.id && !e.gadgetResolved && this.game.time - e.gadgetT <= 20) return;
    this.registerGadget({}, s, 'mortar');
  }

  /** Morale broke: a small outcome penalty. */
  panic(s) { this.reward(s, 'panic', -0.3, 0, 0, 0, 0); }

  // ------------------------------------------------------------------ delayed specialist gadgets

  /** Snapshot the placer's traces onto a gadget entity (mine, mortar volley, checkpoint). */
  registerGadget(ent, s, kind) {
    if (!this.enabled || !s || s.isPlayer || s.id >= MAX_SLOTS) return;
    this.mlp.snapshotGadget(s.id, s.lifeGeneration, G3);
    ent.gadgetSlot = G3[0]; ent.savedLifeGen = G3[1]; ent.savedEventEpoch = G3[2]; ent.savedFaction = s.team; ent.savedRoleProfile = s.profile | 0;
    ent.gadgetResolved = false; ent.gadgetOwner = s.id; ent.gadgetKind = kind; ent.gadgetT = this.game.time;
    s.hasCompletedSpecialistAction = true;
    (this._gadgets || (this._gadgets = [])).push(ent);
    this.stats.gadgets++;
    if (kind === 'checkpoint') this.opLaunched(s.team, ent, CmdCat.BUILD_CHECKPOINT);
  }

  /** Resolve a gadget with reward R through the contract's three paths. */
  resolveGadget(ent, R) {
    if (!this.enabled || ent.gadgetSlot === undefined || ent.gadgetResolved) return 0;
    const s = this.game.soldiers[ent.gadgetOwner];
    if (ent.gadgetKind === 'checkpoint') this.opClosed(ent.savedFaction, ent, R > 0 ? OpResult.SUCCEEDED : OpResult.FAILED);
    const path = this.mlp.resolveGadget(ent, this.skipUpdates ? 0 : R, s.id, s.lifeGeneration, s.profile | 0, s.alive, s.roleBlendRemaining > 0, s._mlpFront);
    this.stats.gadgetResolved[path]++;
    return path;
  }

  /** Mortar volleys resolve 20 s after firing (no kill: nothing learned); checkpoints standing 5 minutes earn +0.5. */
  _gadgetTimers() {
    const L = this._gadgets;
    if (!L || !L.length || (this._gt = (this._gt || 0) + 1) % 30) return;
    const t = this.game.time;
    for (let i = L.length - 1; i >= 0; i--) {
      const e = L[i];
      if (e.gadgetResolved) { L.splice(i, 1); continue; }
      if (e.gadgetKind === 'mortar' && t - e.gadgetT > 20) { e.gadgetResolved = true; L.splice(i, 1); }
      else if (e.gadgetKind === 'checkpoint' && !e.dead && t - e.gadgetT > 300) this.resolveGadget(e, 0.5);
      else if (e.gadgetKind === 'mine' && t - e.gadgetT > 900) { e.gadgetResolved = true; L.splice(i, 1); }
    }
  }

  _mortarKill(gunner) {
    const L = this._gadgets;
    if (!L || gunner.role !== 11) return;
    for (const e of L) if (e.gadgetKind === 'mortar' && e.gadgetOwner === gunner.id && !e.gadgetResolved && this.game.time - e.gadgetT <= 20) { this.resolveGadget(e, 0.6); break; }
  }

  // ------------------------------------------------------------------ routes

  /** Path flags before an infantry path request: danger memory (off near the target flag / in a final assault), opportunity for scouts etc. */
  pathFlags(s, gx, gz, nav) {
    nav.memDanger = false; nav.memOpp = false;
    if (!this.enabled) return;
    const q = s.squad, fl = q && q.objective;
    const assault = this.game.ai.st.rushing[s.id] === 1 || (fl && (fl.x - gx) ** 2 + (fl.z - gz) ** 2 < 65 * 65);
    nav.memDanger = !assault;
    const r = s.role;
    nav.memOpp = r === 6 || r === 12 || r === 10 || (q && q.posture === 3);
    if (nav.memDanger || nav.memOpp) this.stats.pathMem++;
  }

  /** Q3 benefit bonus for deep operations from opportunity memory at the target. */
  opportunityBonus(team, x, z) { return this.enabled ? Math.min(0.25, 0.04 * this.mlp.opportunity(team, this.sector(x, z))) : 0; }

  // ------------------------------------------------------------------ opponent style (visibility-gated)

  /** Side `team` saw entity t (soldier / vehicle index) now. */
  seen(team, t, time) { if (t < this.seenBy[team].length) this.seenBy[team][t] = time; }

  _observedBy(f, id, t) { return id >= 0 && id < this.seenBy[f].length && t - this.seenBy[f][id] < 4; }

  onNoise(x, z, r, team, shooterId) {
    if (team < 0 || team > 1 || shooterId < 0) return;
    const g = this.game, f = 1 - team, W = this.win[f], t = g.time, s = g.soldiers[shooterId];
    if (!s) return;
    if (r === 160) {
      // Explosion: indirect fire landing on our ground (observed by the impact itself).
      const indirect = (s.vehicle && s.vehicle.def.role === 'artillery') || s.role === 11;
      const F = g.ai.frontline, c = F ? F.index(x, z) : -1;
      if (indirect && c >= 0 && (f === 1 ? F.field[c] : -F.field[c]) > 0) W.impacts++;
      return;
    }
    if (!this._observedBy(f, s.id, t)) return;
    if (s.vehicle && s.vehicle.isAircraft) {
      if (s.vehicle.id < this.airRunT.length && t - this.airRunT[s.vehicle.id] > 15) { this.airRunT[s.vehicle.id] = t; W.airRuns++; }
      return;
    }
    if (s.vehicle) return;
    W.shots++; W.eng++;
    if (s.pos.y - g.map.terrain.height(s.pos.x, s.pos.z) > 4) W.elevated++;
    const urban = g.ai.urban ? g.ai.urban.at(s.pos.x, s.pos.z) : 0;
    if (urban > 0.3) {
      const n = g.ai.grid.queryRadius(s.pos.x, s.pos.z, 30, IDS, 0, g.soldiers.length);
      for (let k = 0; k < n; k++) if (g.soldiers[IDS[k]].team === f && g.soldiers[IDS[k]].alive) { W.closeUrban++; break; }
    }
    const F = g.ai.frontline, c = F ? F.index(s.pos.x, s.pos.z) : -1;
    if (c >= 0 && F.zone[f][c] === 1) W.rearAttacks++;
  }

  /** Every 10 s: the eight style observations per observer faction, EMA update, window cleared. */
  _opponentWindow() {
    const g = this.game, M = this.mlp, t = g.time, F = g.ai.frontline, env = g.environment, list = g.vehicles.list, S = g.soldiers.length;
    for (let f = 0; f < 2; f++) {
      const e = 1 - f, W = this.win[f];
      let veh = 0, offAxis = 0, heavy = 0, air = 0, rear = 0, stealth = 0, lowVis = 0;
      const bf = g.capture.flags.find((fl) => fl.base && fl.owner === e) || null;
      for (let vi = 0; vi < list.length; vi++) {
        const v = list[vi];
        if (!v.alive || !v.occupied || v.team !== e || !this._observedBy(f, S + vi, t - 6)) continue;
        if (v.isAircraft) { air++; continue; }
        veh++;
        const a = ARCHETYPE_OF[v.def.type];
        if (a === Archetype.MBT || a === Archetype.HT || a === Archetype.IFV) heavy++;
        // Off-axis: well away from the straight line between their base and our nearest objective.
        if (bf) {
          let best = null, bd = 1e12;
          for (const fl of g.capture.flags) if (fl.owner === f) { const d = (fl.x - v.pos.x) ** 2 + (fl.z - v.pos.z) ** 2; if (d < bd) { bd = d; best = fl; } }
          if (best) {
            const dx = best.x - bf.x, dz = best.z - bf.z, L = Math.hypot(dx, dz) || 1;
            if (Math.abs(((v.pos.x - bf.x) * dz - (v.pos.z - bf.z) * dx) / L) > 250) offAxis++;
          }
        }
      }
      const lowVisNow = env && env.visibilityRangeMeters < 350;
      for (const s of g.soldiers) {
        if (!s.alive || s.team !== e || s.vehicle || !this._observedBy(f, s.id, t - 6)) continue;
        const c = F ? F.index(s.pos.x, s.pos.z) : -1, inRear = c >= 0 && F.zone[f][c] === 1;
        if (inRear) rear++;
        if ((s.role === 6 || s.role === 12 || s.role === 10) && (inRear || lowVisNow)) { stealth++; lowVis++; }
      }
      const O = M.opponentStyleObs, V = M.opponentObsValidMask, k = f * 8;
      const set = (i, has, v) => { V[k + i] = has ? 1 : 0; O[k + i] = has ? Math.max(0, Math.min(1, v)) : 0; };
      set(0, W.shots > 0, W.shots ? W.elevated / W.shots : 0);
      set(1, veh > 0, veh ? offAxis / veh : 0);
      set(2, veh > 0, heavy / 12);
      set(3, air > 0 || W.airRuns > 0, W.airRuns / 4);
      set(4, W.eng > 0, W.eng ? W.closeUrban / W.eng : 0);
      set(5, W.impacts > 0, W.impacts / 20);
      set(6, rear + W.rearAttacks > 0, W.rearAttacks / 4);
      set(7, stealth + lowVis > 0, stealth / 4);
      M.updateOpponentEMA(f);
      for (const key in W) W[key] = 0;
    }
  }

  // ------------------------------------------------------------------ commander bridge

  /** Assessment (commander think): sector window publish, x_cmd, forward pass. */
  commanderAssess(team, cmd) {
    const g = this.game, M = this.mlp;
    let elig = 0;
    for (let j = 0, ss = g.soldiers; j < ss.length; j++) { const s = ss[j]; if (s.team === team && this.isEligibleLearningInfantry(s)) elig++; }
    M.publish(team, elig, this.slotsOf[team]);
    if (!this.enabled) return;
    const flags = g.capture.flags, F = g.ai.frontline, L = g.logistics, B = g.ai.board, t = g.time;
    let own = 0, theirs = 0, total = 0;
    for (const f of flags) { if (f.base) continue; total++; if (f.owner === team) own++; else if (f.owner === 1 - team) theirs++; }
    const C = F ? F.counts : null;
    let owned = 0;
    if (F) for (let i = 0; i < F.count; i++) if (F.owner(i) === team) owned++;
    const contested = C ? C.contested[team] : 0, breach = C ? C.breach[team] : 0, pocket = C ? C.pocket[team] : 0;
    let reserves = 0;
    for (const s of g.soldiers) if (s.team === team && s.reserve && (!s.committed || s.alive)) reserves++;
    let cur = 0, max = 0;
    if (L) for (const loc of L.locations) if (L.owner(loc) === team && loc.max > 0 && isFinite(loc.max)) { cur += loc.current; max += loc.max; }
    let mine = 0, theirArmor = 0, air = 0;
    for (const v of g.vehicles.list) {
      if (!v.alive || !v.occupied || v.isAircraft) continue;
      const a = ARCHETYPE_OF[v.def.type], w = a === Archetype.MBT || a === Archetype.HT ? 6 : a === Archetype.IFV || a === Archetype.LT ? 4 : a === Archetype.APC ? 3 : 0;
      if (v.team === team) mine += w;
    }
    if (B) for (let i = 0; i < B.cap; i++) {
      if (B.team[i] !== team || t - B.last[i] > 30) continue;
      if (B.cat[i] === 3) theirArmor += 6 * B.idN[i];
      else if (B.cat[i] === 4) air += B.idN[i];
    }
    const pub = M.sectorDriftPublished, valid = M.sectorValidMask;
    let drift = 0, dn = 0;
    for (let c = 0; c < SECTORS; c++) if (valid[team * SECTORS + c]) { const b = (team * SECTORS + c) * N_OUT; drift += pub[b + 1] - pub[b]; dn++; }
    drift = dn ? drift / dn / 2 : 0;
    const E = M.opponentStyleEMA, k = team * 8;
    const cl = (v, a, b) => Math.max(a, Math.min(b, Number.isFinite(v) ? v : 0));
    XC[0] = cl((own - theirs) / Math.max(1, total), -1, 1);
    XC[1] = cl((cmd.sit ? cmd.sit.trend : 0) / 50, -1, 1);
    XC[2] = cl(contested / Math.max(1, owned + contested), 0, 1);
    XC[3] = cl(cl((breach + pocket) / Math.max(1, owned), 0, 1) + 0.3 * E[k + 6] + 0.25 * E[k + 7], 0, 1);
    XC[4] = cl(reserves / 100, 0, 1);
    XC[5] = cl(cur / Math.max(1, max), 0, 1);
    XC[6] = cl(cl((mine - theirArmor) / Math.max(1, mine + theirArmor), -1, 1) - 0.25 * E[k + 2] - 0.15 * E[k + 1], -1, 1);
    XC[7] = cl(Math.max(cl(air / 5, 0, 1), 0.85 * E[k + 3] + 0.4 * E[k + 5]), 0, 1);
    XC[8] = cl(drift + 0.2 * E[k] + 0.2 * E[k + 4], -0.5, 0.5);
    XC[9] = 1;
    M.cmdForward(team, XC);
  }

  /** Commander category multiplier applied to a candidate utility (sign-aware). */
  cmdScale(team, cat, u) {
    if (!this.enabled) return u;
    return scaleUtility(u, cmdCatMult(this.mlp.multCmd.subarray(team * 5, team * 5 + 5), cat));
  }

  /** An operation launched: slot, epochs and the h_cmd ⊗ mask trace snapshot. */
  opLaunched(team, op, cat) {
    if (!this.enabled) return;
    const P = this.pendingOps[team];
    this.mlp.launchOp(team, cat, op, () => { for (const p of P) p.resolved = true; P.length = 0; });
    P.push(op);
    if (P.length > 64) P.shift();
    this.stats.ops++;
  }

  /** Terminal outcome (SUCCEEDED / FAILED / CANCELLED / REPLACED) through the epoch guard. */
  opClosed(team, op, result) {
    if (!this.enabled || op.cmdSlot === undefined || op.resolved) return;
    const R = this.mlp.resolveOp(team, op, this.skipUpdates ? OpResult.REPLACED : result);
    const P = this.pendingOps[team], i = P.indexOf(op);
    if (i >= 0) P.splice(i, 1);
    if (R !== 0) this.stats.opsResolved++;
  }

  /** ?debug readout for a soldier. */
  telemetry(id) { return !this.enabled ? '[NN: off]' : id >= MAX_SLOTS ? '[NN: reserve, neutral 1×]' : this.mlp.telemetry(id); }

  /** FNV-1a hash of the whole learning buffer (determinism checks). */
  hash() {
    const b = new Uint8Array(this.mlp.buffer);
    let h = 0x811c9dc5;
    for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16);
  }

  report() {
    const M = this.mlp, cmd = [0, 1].map((f) => Array.from(M.multCmd.subarray(f * 5, f * 5 + 5)).map((v) => +v.toFixed(3)));
    let w2 = 0, n = 0;
    for (let s = 0; s < this.game.soldiers.length; s++) for (let i = 0; i < 48; i++) { w2 += Math.abs(M.soldierMLP[s * 102 + i]); n++; }
    let doc = 0;
    for (let i = 0; i < M.liveDoctrineRAM.length; i++) doc += Math.abs(M.liveDoctrineRAM[i]);
    return { enabled: this.enabled, ...this.stats, mlp: M.stats, meanAbsW2: +(w2 / Math.max(1, n)).toFixed(4), meanAbsDoctrine: +(doc / M.liveDoctrineRAM.length).toFixed(4),
      multCmd: cmd, opponentEMA: [0, 1].map((f) => Array.from(M.opponentStyleEMA.subarray(f * 8, f * 8 + 8)).map((v) => +v.toFixed(3))),
      cmdW2Abs: +(M.cmdWeights.reduce((a, b) => a + Math.abs(b), 0) / 60).toFixed(4) };
  }
}
