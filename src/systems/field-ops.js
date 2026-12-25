import { settle } from '../core/shape.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG, GROUP } from '../core/config.js';
import { groups } from './physics.js';
import { Deliberation, Domain } from '../ai/deliberation.ts';
import {
  Role, Cap, can, Build, BUILD_NAMES, BUILD_WORK, BUILD_STAGES, BUILD_CREW, TRENCH_STAGE_NAMES, SF_TEAMS,
  SQUAD_CLASS_NAMES, SQUAD_CLASS_TAGS, classifySquad, ALPINE_ELEVATION,
} from '../ai/roles.ts';
import {
  moraleBand, moraleRate, panicDuration, PANIC_RECOVER, PANIC_IMMUNE, POW_MORALE_CAPTOR, POW_MORALE_LOSER, MORALE_NAMES,
  surrenderAnswers, dragAnswers, feintAnswers, flagBaitAnswers, etaTo, rearguardScores, REARGUARD_NAMES, Rearguard,
  cqbFactor, scorchedAnswers, deceptionChance, revoltAnswers,
} from '../ai/emergent.ts';
import { Comp, RPosture, RFlag, ObsCat } from '../ai/intel.ts';
import { Order, Posture } from '../ai/types.ts';

const SquadKindInfantry = 0;
import { WeaponState, ballisticPitch } from '../entities/weapons.js';
import { SiteTier } from '../ai/logistics.ts';
import { DutyBoard, Duty, DUTY_NAMES, Overwatch } from './field-duty.js';
import { Social } from './social.js';
import { Signals } from './signals.js';
import { Medical } from './medical.js';
import { SpecialOps } from './special-ops.js';
import { Checkpoints } from './checkpoints.js';
import { fieldWorks } from './level-batch.js';
import { SOLDIER_CAPACITY, SKIN_MORTAR_B } from '../ai/roles.ts';
import { breachChargeKg, canBreach, capabilityStats } from '../ai/capability.ts';
import { buildingArmour, Mat } from './ballistics.ts';
import { teamDisplayName } from '../core/manifests.ts';
import { hypot2 } from '../core/math.js';

/**
 * Field operations (Milestone 3, stages 2–4): what infantry does beyond shooting, all of it decided through the
 * Q1–Q6 deliberation gate (src/ai/deliberation.ts) from live observations, predictions and geometry — no
 * behaviour scripts. This runtime keeps the state those decisions act on and executes them:
 *
 *  - Engineering triad: sappers lay logged AT / AP minefields on predicted enemy approach corridors (friendly
 *    routes pay to avoid them), raise small MG emplacements and hasty sandbag cover, patch wheels; combat-engineer
 *    groups build three-stage modular trenches, forward barracks (a reinforcement spawn point) and checkpoints
 *    (guard booth, barrier, HMG post and a scaled two-bay supply zone); combat mechanics do full vehicle repairs
 *    (gated in the soldier brain, src/ai/perception-utility.ts).
 *  - Mortar teams: gunner and ammunition bearer emplace and fire on observed enemy clusters, masked off friendly
 *    trenches, crates and occupied buildings.
 *  - Special forces: each faction's two named teams stand by at the HQ and deploy only on a special operation
 *    worth ≥ 65 % (high-value asset strike, deep raid, POW rescue).
 *  - Squad classification: event-driven (roster change, boarding / leaving a vehicle, airborne staging,
 *    elevation band) into nine classes.
 *  - Squad-anchored morale with bounded panic, downed casualties, buddy-drag to cover, emergent surrender, POW
 *    escort and delivery with a field-intel harvest.
 *  - Baiting (peek & feint, flag ambush), post-capture rearguards, CQB stacking, scorched-earth withdrawals and
 *    fortification masks.
 */

/** Morale drain per second per enemy shock trooper pressing within 80 m (at most two count). */
const SHOCK_DRAIN = 0.006;
const MAX_MINES = 320;
const PERIOD_SQUAD = 1.0;
const _v = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3();
const SCORES = new Float32Array(6);

function colored(g, hex) {
  const n = g.attributes.position.count, col = new Float32Array(n * 3), c = new THREE.Color(hex);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
const box = (w, h, d, x, y, z, hex, ry = 0) => colored(new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y, z), hex);
const cylY = (r, h, x, y, z, hex) => colored(new THREE.CylinderGeometry(r, r, h, 8).translate(x, y, z), hex);

/** Mortar target candidates (floor(score·100)·1024 + board index), reused every tick. */
const MORTAR_CAND = [];

export class FieldOps {
  constructor(game) {
    this.game = game;
    const S = game.soldiers.length;
    /** MM1 deliberate breaches in progress (charges on their fuze, vehicle breaches waiting for the wall to hole). */
    this.breaches = [];
    this.D = new Deliberation(Domain.SQUAD);
    this.Ds = new Deliberation(Domain.SOLDIER);
    this.A5 = new Float32Array(5); this.A2 = new Float32Array(2);
    // Per soldier.
    this.job = new Int16Array(S).fill(-1);
    this.dragOf = new Int16Array(S).fill(-1);
    this.dragBy = new Int16Array(S).fill(-1);
    this.escortOf = new Int16Array(S).fill(-1);
    this.escortBy = new Int16Array(S).fill(-1);
    this.panicUntil = new Float32Array(S);
    this.immuneUntil = new Float32Array(S);
    this.downT = new Float32Array(S);
    this.powT = new Float32Array(S);
    this.capX = new Float32Array(S); this.capZ = new Float32Array(S); this.capTeam = new Int8Array(S).fill(-1);
    /** @type {Map<number, {ws: WeaponState, set: number, t: number}>} mortar gunners */
    this.mortars = new Map();
    // Per squad (lazily sized).
    this.morale = new Float32Array(256).fill(0.85);
    this.lossT = Array.from({ length: 256 }, () => []);
    this.sqClass = new Int8Array(256).fill(-1);
    this.sqKey = new Int32Array(256).fill(-1);
    this.sqT = new Float32Array(256);
    this.cqb = new Float32Array(256);
    this.bait = Array.from({ length: 256 }, () => null);
    this.rear = new Int8Array(256).fill(-1);
    this.rearUntil = new Float32Array(256);
    this.prevOwner = new Int8Array(64).fill(-2);
    // Build sites.
    /** @type {any[]} */
    this.sites = [];
    // Mines (typed arrays).
    this.mx = new Float32Array(MAX_MINES); this.mz = new Float32Array(MAX_MINES); this.mteam = new Int8Array(MAX_MINES).fill(-1);
    this.mtype = new Uint8Array(MAX_MINES); this.mknown = new Uint8Array(MAX_MINES); this.mineN = 0;
    // Recent heavy blasts (artillery pressure on morale).
    this.blastX = new Float32Array(32); this.blastZ = new Float32Array(32); this.blastT = new Float32Array(32).fill(-1e9); this.blastK = 0;
    this.pows = [];
    this.stats = {
      moraleBands: [0, 0, 0], panics: 0, panicRecovered: 0, downed: 0, revived: 0, bledOut: 0, drags: 0, dragsDone: 0, dragDeclined: 0,
      surrenders: 0, surrenderDeclined: 0, powDelivered: 0, intelHarvests: 0, intelRevealed: 0, powMorale: 0,
      builds: {}, buildsDone: {}, minesLaid: 0, mineHits: 0, mgNests: 0, checkpoints: 0, barracks: 0, trenchStages: 0, barracksSpawns: 0,
      mortarRounds: 0, mortarMasked: 0, mortarNoTarget: 0, mortarNotSet: 0, mortarDry: 0, sfStandby: 0, sfOps: 0, sfStrikes: 0,
      classes: new Array(9).fill(0), reclass: 0, feints: 0, feintDeclined: 0, baits: 0, baitSprung: 0, baitDeclined: 0,
      rearguards: {}, cqbSquads: 0, cqbEntries: 0, fragPrep: 0, scorched: 0, masked: 0, wheelPatches: 0,
    };
    this.log = [];
    this._t = 0; this._mineT = 0; this._sqI = 0;
    this._buildVisualBases();
    this._initSquads();
    // Milestone 4: field duties (one slot per soldier, MM1 capacity) and their providers.
    this.duty = new DutyBoard(Math.max(SOLDIER_CAPACITY, S));
    /** Per duty kind: what doing it for dt seconds does (set by the providers). */
    this.dutyHandlers = new Array(DUTY_NAMES.length).fill(null);

    this.overwatch = new Overwatch(this);
    this.signals = new Signals(game);
    this.social = new Social(this);
    this.medical = new Medical(this);
    this.special = new SpecialOps(this);
    this.cps = new Checkpoints(this);
    this._cpSeeded = false;
    this._socT = 0;
    this._m4T = 0;
    const bus = game.bus;
    bus.on('kill', (attacker, victim) => this._onKill(attacker, victim));
    bus.on('shake', (x, y, z, k) => { if (k >= 6) { const i = this.blastK++ % 32; this.blastX[i] = x; this.blastZ[i] = z; this.blastT[i] = game.time; } });
    settle(this, ['_hhYaw'], ['_cids', '_sids', '_hhYaw', 'mineGadget', '_laneP', 'dossiers']);
  }

  note(line) { this.log.push(`t${this.game.time.toFixed(0)} ${line}`); if (this.log.length > 300) this.log.shift(); }

  get squads() { return this.game.ai.squads.squads; }
  get st() { return this.game.ai.st; }

  // ================================================================= set-up

  _initSquads() {
    const g = this.game;
    // Special forces: each faction's last two infantry squads; staged at the HQ on standby.
    for (const q of this.squads) {
      if (q.kind !== SquadKindInfantry) continue;
      let sf = -1;
      for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && s.sfTeam >= 0) { sf = s.sfTeam; break; } }
      if (sf < 0) continue;
      q.sf = sf;
      q.sfName = SF_TEAMS[CONFIG.teams[q.team].faction][sf];
      q.held = `${q.sfName} on HQ standby`;
      this.stats.sfStandby++;
    }
  }

  _buildVisualBases() {
    const scene = this.game.render && this.game.render.scene;
    this.scene = scene || null;
    if (!scene) return;
    /** Every site's model, in one batch. @type {any} */
    this.works = /** @type {any} */ (fieldWorks(this.game)).works;
    // Mines: small instanced discs (visible to the side that laid them; the enemy sees them once revealed).
    const mineGeo = mergeGeometries([cylY(0.16, 0.06, 0, 0.03, 0, 0x3c4229), cylY(0.05, 0.04, 0, 0.08, 0, 0x6b6d55)]);
    const mineMat = this.game.render.setupMaterial ? this.game.render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })) : new THREE.MeshLambertMaterial({ vertexColors: true });
    this.mineMesh = new THREE.InstancedMesh(mineGeo, mineMat, MAX_MINES);
    this.mineMesh.count = 0; this.mineMesh.frustumCulled = false; this.mineMesh.receiveShadow = true;
    scene.add(this.mineMesh);
  }

  // ================================================================= per-frame

  update(dt) {
    const g = this.game, time = g.time;
    if (!g.ai || !g.ai.squads) return;
    this._downed(time);
    this._drags(dt, time);
    this._powsTick(dt, time);
    if (this.breaches.length) this._breachTick(time);
    this._mineT -= dt;
    if (this._mineT <= 0) { this._mineT = 0.25; this._minesTick(time); }
    // Squads round-robin: a share every frame, each squad about once per second.
    const sq = this.squads, n = sq.length;
    const per = Math.max(1, Math.ceil(n * dt / PERIOD_SQUAD));
    for (let k = 0; k < per; k++) { const q = sq[this._sqI++ % n]; if (q) this._squadTick(q, time); }
    this._t -= dt;
    if (this._t <= 0) { this._t = 1; this._siteTick(time); this._flagsTick(time); this._sfTick(time); this._mortarTick(time); }
    if (!this._cpSeeded && time > 1) { this._cpSeeded = true; this.cps.seed(); }
    this.cps.update(dt);
    this._m4T -= dt;
    if (this._m4T <= 0) { this._m4T = 0.5; this.overwatch.tick(time); this.medical.update(time); this._airDuties(time); this._copeCages(time); this._mechanicPosts(time); this._reconPosts(time); }
    // Freed prisoners recover their pace on friendly ground (or after two minutes).
    if ((this._freeT = (this._freeT || 0) - dt) <= 0) {
      this._freeT = 2;
      for (let i = 0, ss = g.soldiers; i < ss.length; i++) { const s = ss[i]; if (s.paceMul && s.paceMul < 1 && !s.pow && s.freedT && (time - s.freedT > 120 || g.capture.flags.some((f) => f.owner === s.team && (f.x - s.pos.x) ** 2 + (f.z - s.pos.z) ** 2 < 60 * 60))) { s.paceMul = 1; s.freedT = 0; } }
    }
    this._socT -= dt;
    if (this._socT <= 0) {
      this._socT = 1; this.social.tick(time);
      // A vengeance push ends with its duty.
      for (let j = 0, sList = g.soldiers; j < sList.length; j++) { const s = sList[j]; if (s.vengeTarget >= 0 && this.duty.kind[s.id] !== Duty.VENGEANCE) s.vengeTarget = -1; }
    }
  }

  // ================================================================= Milestone 4: field duties (Action.DUTY)

  /** Duty kind offered to soldier o (-1 none); fills out = [x, z, building, stance, may fire, sprint, arrive r, look yaw]. */
  dutyOf(o, out) {
    const D = this.duty;
    if (!D.active(o, this.game.time)) { if (D.kind[o] >= 0) D.clear(o); return -1; }
    if (out) { out[0] = D.x[o]; out[1] = D.z[o]; out[2] = D.b[o]; out[3] = D.stance[o]; out[4] = D.fire[o]; out[5] = D.sprint[o]; out[6] = D.r[o]; out[7] = D.look[o]; if (out.length > 8) out[8] = D.k[o]; }
    return D.kind[o];
  }

  dutyScore(o) { return this.duty.util[o]; }

  /** Milestone 4 checkpoints (src/systems/checkpoints.js). */
  get checkpoints() { return this.cps.list; }
  demolishCheckpoint(c, why) { this.cps.demolish(c, why); }
  medicalTents(team) { return this.cps ? this.cps.medicalTents(team) : []; }

  /**
   * Health a treatment can bring a soldier up to: Tier-1 field care (bandages, tourniquets) stops at 45 %;
   * Tier-2 surgery (a medic's or SF medic's kit, the ZSA-T Linza, a Medical Tent) restores up to 90 %.
   */
  healCap(patient, medic) { return this.medical ? this.medical.healCap(patient, medic) : 100; }

  /** Q1–Q5 answers the duty's provider gave for this soldier. */
  dutyAnswers(o, out) {
    const D = this.duty;
    if (!D.active(o, this.game.time)) return false;
    const k = o * 5;
    for (let i = 0; i < 5; i++) out[i] = D.ans[k + i];
    return true;
  }

  /** The soldier is at his duty's position: he does it for dt seconds. */
  dutyWork(o, dt) {
    const D = this.duty, kind = D.kind[o];
    if (kind < 0) return;
    D.work[o] += dt; D.stats.worked[kind]++;
    const h = this.dutyHandlers[kind];
    if (h) h(o, dt);
  }

  /** Milestone 4 summary for tools/m4-report.mjs and the battle report. */
  m4Report() {
    const g = this.game, R = g.ai.recon;
    const out = { social: this.social.report(), signals: { ...this.signals.stats, handSignals: this.stats.handSignals || 0, lamps: g.vehicleSignals ? g.vehicleSignals.stats : null }, checkpoints: this.cps.report(),
      recon: R ? { ...R.stats, liveP: R.live(0), liveT: R.live(1) } : null };
    if (this.medical) out.medical = this.medical.report();
    out.special = this.special.report();
    if (g.logisticOps) out.logistic = g.logisticOps.report();
    const O = g.ai.orchestrator.stats;
    out.air = { noe: O.noe, mayday: O.mayday, maydayLanded: O.maydayLanded, heliConvoys: O.heliConvoys, heliEscorts: O.heliEscorts, hoverSupply: O.hoverSupply, hoverCrates: O.hoverCrates,
      quickLandings: O.quickLandings, hoverJumps: O.hoverJumps, rooftopDrops: O.rooftopDrops, idleStandby: O.idleStandby, forwardRefits: O.forwardRefits, preflightWaits: O.preflightWaits,
      preflights: this.stats.preflights || 0, csar: this.stats.csar || 0, cargoLinks: O.cargoLinks, cargoLinked: O.cargoLinked, batchedTakeoffs: g.atc.stats.batched || 0,
      insertModes: Array.from(g.ai.commanders[0].insertStats).map((n, i) => n + g.ai.commanders[1].insertStats[i]) };
    return out;
  }

  /**
   * Air duties (Milestone 4): PRE_FLIGHT_PREP — the nearest free aviation mechanic (Mech, Air.) within 400 m of a
   * helicopter asking for its check walks out and works 6 s at the airframe; CSAR — after a MAYDAY landing the
   * crew lies low near the wreck and the nearest free squad within 700 m goes to secure the site.
   */
  _airDuties(time) {
    const g = this.game, D = this.duty;
    if (!this.dutyHandlers[Duty.PREFLIGHT]) this.dutyHandlers[Duty.PREFLIGHT] = (o) => { if (D.work[o] >= 6) { const v = g.vehicles.list[D.ref[o]]; if (v) v.prepDone = g.time; this.stats.preflights = (this.stats.preflights || 0) + 1; D.clear(o); } };
    for (const v of g.vehicles.list) {
      // A destroyed aircraft still carries its crew's CSAR beacon (fixed-wing ejection: the wreck is elsewhere).
      if (!v.isAircraft || (!v.alive && !v.csar)) continue;
      if (v.alive && v.prepWanted && time - v.prepWanted < 25 && !(v.prepDone >= v.prepWanted)) {
        let busy = false;
        for (const s of g.soldiers) if (D.kind[s.id] === Duty.PREFLIGHT && D.ref[s.id] === v.id) { busy = true; break; }
        if (!busy) {
          let best = null, bd = 400 * 400;
          for (const s of g.soldiers) {
            if (!s.alive || s.profile !== 13 || s.vehicle || s.isPlayer || s.team !== (v.occupied ? v.team : v.spawn.team) || D.active(s.id, time)) continue;
            const d = (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2;
            if (d < bd) { bd = d; best = s; }
          }
          if (best) { D.offer(best.id, Duty.PREFLIGHT, v.pos.x + 3, v.pos.z + 3, 0.8, time + 30, 1, 1, 0.9, 1, 1, v.id); D.sprint[best.id] = 1; D.stance[best.id] = 1; D.fire[best.id] = 0; D.r[best.id] = 3; }
        }
      }
      const c = v.csar;
      if (c && time - c.t < 240) {
        // Crew: lie low within 25 m of the wreck until picked up.
        for (const s of g.soldiers) if (s.alive && !s.vehicle && !s.isPlayer && (s.cls === 6 || s.cls === 5) && s.team === c.team && (s.pos.x - c.x) ** 2 + (s.pos.z - c.z) ** 2 < 40 * 40 && !D.active(s.id, time)) {
          const cp = s.squad ? this._coverPoint(c.x, c.z, s.squad) : null;
          D.offer(s.id, Duty.MAYDAY_WAIT, cp ? cp.x : c.x + 6, cp ? cp.z : c.z, 0.85, time + 60, 1, 1, 1, 1, 1, v.id); D.stance[s.id] = 2; D.fire[s.id] = 1; D.r[s.id] = 3;
        }
        if (!c.squad) {
          let best = null, bd = 700 * 700;
          for (const q of this.squads) { if (q.team !== c.team || q.kind !== 0 || q.alive < 3 || q.opId >= 0 || q.held || q.reserveHeld) continue; const d = (q.cx - c.x) ** 2 + (q.cz - c.z) ** 2; if (d < bd) { bd = d; best = q; } }
          if (best) { c.squad = best.id; best.order = Order.ATTACK; best.destX = c.x; best.destZ = c.z; best.destR = 25; best.planTime = -100; this.stats.csar = (this.stats.csar || 0) + 1; this.note(`CSAR: squad ${best.id} sent to secure the crash site of a downed ${v.def.label}`); }
        }
      } else if (c) v.csar = null;
    }
  }

  /** Squad has a fresh known enemy within r of its centre. */
  /**
   * Cope cages (sappers): a friendly armoured vehicle halted within 120 m of a free sapper, with no cage yet, gets one
   * welded on (10 s of work beside the hull). Offered as a duty; the sapper's own brain weighs it against the fight.
   */
  _copeCages(time) {
    const g = this.game, D = this.duty;
    if (time < (this._cageT || 0)) return;
    this._cageT = time + 2;
    if (!this.dutyHandlers[Duty.COPE_CAGE]) this.dutyHandlers[Duty.COPE_CAGE] = (o) => {
      const v = g.vehicles.list[D.ref[o]], s = g.soldiers[o];
      if (!v || !v.alive || g.vdmg.state(v).cage > 0) { D.clear(o); return; }
      // The hull moved off: follow it (the duty point is re-offered beside it), the welds so far stay.
      if ((s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2 > 9 * 9 || v.speed > 2) { D.work[o] = Math.max(0, D.work[o] - 0.2); this._cagePoint(v, s, o); return; }
      if (D.work[o] >= 8) {
        g.vdmg.state(v).cage = 1; this.stats.copeCages = (this.stats.copeCages || 0) + 1; D.clear(o);
        if (this.stats.copeCages <= 12) this.note(`${this._who(s)} welds a cope cage onto ${v.def.label} ${v.id}`);
      }
    };
    for (let i = 0, vs = g.vehicles.list; i < vs.length; i++) { const v = vs[i];
      if (!v.alive || v.isAircraft || v.speed > 1.5 || v.pooled || (v.dmgState && v.dmgState.cage > 0)) continue;
      if (v.def.armor !== 'heavy' && v.def.armor !== 'medium') continue;
      if (v.def.static) continue;                              // (a coastal gun in its emplacement is no vehicle to weld a cage on)
      const team = v.occupied ? v.team : v.spawn.team;
      let busy = false;
      for (let j = 0, ss = g.soldiers; j < ss.length; j++) { const s = ss[j]; if (D.kind[s.id] === Duty.COPE_CAGE && D.ref[s.id] === v.id) { busy = true; break; } }
      if (busy) continue;
      let best = null, bd = 120 * 120;
      for (let k = 0, sList = g.soldiers; k < sList.length; k++) { const s = sList[k];
        if (!s.alive || s.role !== Role.SAPPER || s.team !== team || s.vehicle || s.downed || s.pow || s.isPlayer || D.active(s.id, time) || this.job[s.id] >= 0) continue;
        if (this.st.suppression[s.id] > 0.4) continue;
        const d = (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2;
        if (d < bd) { bd = d; best = s; }
      }
      if (!best) continue;
      // Q1 why (armour without a cage), Q2 need (no enemy close to the hull), Q3 benefit, Q4 outcome (it is halted), Q5 kit.
      D.offer(best.id, Duty.COPE_CAGE, v.pos.x, v.pos.z, 0.64, time + 45, 1, 1, 0.9, 1, 1, v.id);
      this._cagePoint(v, best, best.id);
      D.stance[best.id] = 1; D.fire[best.id] = 1; D.r[best.id] = 3.5;
    }
  }

  /** A walkable spot beside the hull (nearest free side to the sapper) for the cope-cage duty. */
  _cagePoint(v, s, o) {
    const D = this.duty, nav = this.game.nav, R = Math.max(v.def.half[0], v.def.half[2]) + 1.6;
    let bx = v.pos.x, bz = v.pos.z, bd = 1e12;
    for (let k = 0; k < 8; k++) {
      const a = k * 0.785, x = v.pos.x + Math.sin(a) * R, z = v.pos.z + Math.cos(a) * R;
      if (nav.blocked(x, z)) continue;
      const d = (x - s.pos.x) ** 2 + (z - s.pos.z) ** 2;
      if (d < bd) { bd = d; bx = x; bz = z; }
    }
    D.x[o] = bx; D.z[o] = bz;
  }

  /**
   * Combat mechanics' stations (repair points). Ground mechanics hold the owned supply zone or checkpoint nearest the
   * front (not one under attack), at most three to a post; aviation mechanics stay with our landed aircraft (airfields,
   * helipads, forward strips). A mechanic with a damaged vehicle in reach repairs it (Action.REPAIR outranks the post);
   * damaged vehicles look for these posts first (vehicle-orchestrator repairPoint via mechPosts()).
   */
  _mechanicPosts(time) {
    const g = this.game, D = this.duty;
    if (time < (this._mechT || 0)) return;
    this._mechT = time + 4;
    if (!this.mechPost) { this.mechPost = new Map(); this.stats.mechPosted = 0; }
    const flags = g.capture.flags, supplies = g.map.supplies || [];
    const front = (team, x, z) => { let d = 1e9; for (let i = 0, fs = flags; i < fs.length; i++) { const f = fs[i]; if (f.owner === 1 - team) d = Math.min(d, Math.hypot(f.x - x, f.z - z)); } return d; };
    const posts = [[], []];
    for (const team of [0, 1]) {
      for (let j = 0, ps = supplies; j < ps.length; j++) { const p = ps[j];
        const owner = p.team >= 0 ? p.team : p.flag !== undefined && p.flag >= 0 ? flags[p.flag].owner : -1;
        if (owner !== team) continue;
        posts[team].push({ x: p.x, z: p.z });
      }
      for (let k = 0, cs = this.cps.list; k < cs.length; k++) { const c = cs[k]; if (!c.dead && c.team === team) posts[team].push({ x: c.x, z: c.z }); }
      for (let pI = 0, pList = posts[team]; pI < pList.length; pI++) { const p = pList[pI];
        p.front = front(team, p.x, p.z);
        // Under attack: a contested flag or fresh enemy contact within 120 m is no workshop.
        p.hot = flags.some((f) => f.contestedBy === 1 - team && Math.hypot(f.x - p.x, f.z - p.z) < 120) || (g.ai.board && g.ai.board.strengthNear(team, p.x, p.z, 120, time, 30) > 2);
        p.n = 0;
      }
    }
    // Landed friendly aircraft (where aviation mechanics belong).
    const air = [[], []];
    for (let vI = 0, vs = g.vehicles.list; vI < vs.length; vI++) { const v = vs[vI]; if (v.alive && v.isAircraft && v.altitude < 1.5 && Math.abs(v.speed) < 2) air[v.occupied ? v.team : v.spawn.team].push({ x: v.pos.x, z: v.pos.z, n: 0 }); }
    for (const [, p] of this.mechPost) { const L = p.air ? air[p.team] : posts[p.team]; for (const q of L) if (Math.hypot(q.x - p.x, q.z - p.z) < 25) q.n++; }
    for (let sI = 0, ss = g.soldiers; sI < ss.length; sI++) { const s = ss[sI];
      if (!s.alive || s.role !== Role.MECHANIC || s.vehicle || s.downed || s.pow || s.isPlayer || (s.reserve && !s.committed)) { this.mechPost.delete(s.id); continue; }
      if (this.st.action[s.id] === 15) continue; // repairing
      if (s.desantV >= 0) { this.mechPost.delete(s.id); if (D.kind[s.id] === Duty.MECH_POST) D.clear(s.id); continue; } // riding his tank
      if (D.active(s.id, time) && D.kind[s.id] !== Duty.MECH_POST) continue;
      const aviation = s.profile === 13;
      const cur = this.mechPost.get(s.id);
      let best = null, bs = 1e12;
      for (let pI2 = 0, pAll = aviation ? air[s.team] : posts[s.team]; pI2 < pAll.length; pI2++) { const p = pAll[pI2];
        if (p.hot) continue;
        const mine = cur && Math.hypot(cur.x - p.x, cur.z - p.z) < 25;
        if (p.n >= (aviation ? 2 : 3) && !mine) continue;
        const walk = Math.hypot(p.x - s.pos.x, p.z - s.pos.z);
        // Ground: close behind the front (a workshop the fighting vehicles can reach), then near him.
        const sc = (aviation ? 0 : Math.abs((p.front ?? 400) - 350)) + walk * 0.5 + p.n * 60 - (mine ? 80 : 0);
        if (sc < bs) { bs = sc; best = p; }
      }
      if (!best) { this.mechPost.delete(s.id); continue; }
      if (!cur || Math.hypot(cur.x - best.x, cur.z - best.z) > 25) { best.n++; this.stats.mechPosted++; if (this.stats.mechPosted <= 10) this.note(`${this._who(s)} takes post as ${aviation ? 'aviation' : 'field'} mechanic at (${best.x.toFixed(0)}, ${best.z.toFixed(0)})`); }
      this.mechPost.set(s.id, { x: best.x, z: best.z, team: s.team, air: aviation });
      const a = (s.id * 2.399963) % 6.2832;
      // Q1 why (a repair point needs hands), Q2 need, Q3 benefit, Q4 outcome (the post is not under attack), Q5 kit.
      D.offer(s.id, Duty.MECH_POST, best.x + Math.cos(a) * 6, best.z + Math.sin(a) * 6, 0.72, time + 10, 1, 1, 0.9, 1, 1, -1);
      D.stance[s.id] = 1; D.fire[s.id] = 1; D.r[s.id] = 4;
    }
  }

  /**
   * Scouts' own reconnaissance: every ~12 s each scout on foot weighs an observation post 80–200 m out from his squad
   * toward what his side does not know yet — the squad's objective, the nearest enemy-held flag, or the freshest
   * enemy observation — scoring height (overlook), concealment (foliage), standoff from known enemies and his
   * walk. He moves there crouched with weapons tight (fires only to defend himself), lies up and watches; what he
   * sees goes out as recon reports with his confidence (perception-utility fileRecon). Scouts of one squad spread
   * to different bearings, so a pair covers two lanes.
   */
  _reconPosts(time) {
    const g = this.game, D = this.duty, T = g.map.terrain, B = g.ai.board, F = g.ai.foliage, flags = g.capture.flags;
    if (time < (this._reconT || 0)) return;
    this._reconT = time + 2;
    if (!this._reconNext) {
      this._reconNext = new Float32Array(g.soldiers.length); this.stats.reconPosts = 0; this.stats.reconDeclined = 0; this.stats.reconOnPost = 0;
      // On the post: lie up (prone, concealed) and watch.
      this.dutyHandlers[Duty.RECON_OP] = (o, dt) => { if (D.stance[o] !== 2) { D.stance[o] = 2; this.stats.reconOnPost++; } void dt; };
    }
    for (const s of g.soldiers) {
      if (!s.alive || s.role !== Role.SCOUT || s.vehicle || s.downed || s.pow || s.isPlayer || !s.squad) continue;
      if (time < this._reconNext[s.id]) continue;
      this._reconNext[s.id] = time + 10 + (s.id % 5);
      if (D.active(s.id, time) && D.kind[s.id] !== Duty.RECON_OP) continue;
      const q = s.squad;
      // Not while the squad is mounted / boarding, in a close fight, or he is pinned.
      if (q.vehicle >= 0 || this.st.suppression[s.id] > 0.45 || (s.ai && s.ai.target && s.ai.targetVisible && Math.hypot(s.ai.target.pos.x - s.pos.x, s.ai.target.pos.z - s.pos.z) < 70)) { this.stats.reconDeclined++; continue; }
      // What we want to know about: the objective, the nearest enemy flag, or the freshest observation near the squad.
      let ax = q.objective ? q.objective.x : NaN, az = q.objective ? q.objective.z : NaN;
      let bf = 1e12;
      if (Number.isNaN(ax)) for (const f of flags) if (f.owner !== s.team) { const d = (f.x - q.cx) ** 2 + (f.z - q.cz) ** 2; if (d < bf) { bf = d; ax = f.x; az = f.z; } }
      if (B) {
        let best = -1, bt = 40;
        for (let i = 0; i < B.cap; i++) {
          if (B.team[i] !== s.team || time - B.last[i] > bt || (B.x[i] - q.cx) ** 2 + (B.z[i] - q.cz) ** 2 > 400 * 400) continue;
          bt = time - B.last[i]; best = i;
        }
        if (best >= 0) { ax = Number.isNaN(ax) ? B.x[best] : (ax + B.x[best]) / 2; az = Number.isNaN(az) ? B.z[best] : (az + B.z[best]) / 2; }
      }
      if (Number.isNaN(ax)) continue;
      const yaw0 = Math.atan2(ax - q.cx, az - q.cz);
      // Each scout of the squad takes his own lane (−25° / +25° / straight).
      let k = 0;
      for (let i = 0; i < q.count; i++) { const m = g.soldiers[q.members[i]]; if (m === s) break; if (m && m.role === Role.SCOUT) k++; }
      const lane = [0.42, -0.42, 0][k % 3] * (s.id & 1 ? 1 : -1);
      const toA = Math.hypot(ax - q.cx, az - q.cz);
      let bx = 0, bz = 0, bs = -1e9;
      const h0 = T.height(q.cx, q.cz);
      for (let d = 80; d <= 200; d += 30) for (const off of [-0.3, 0, 0.3]) {
        if (d > toA - 40) continue; // not past the thing he is watching
        const yaw = yaw0 + lane + off, x = q.cx + Math.sin(yaw) * d, z = q.cz + Math.cos(yaw) * d;
        if (g.nav.blocked(x, z)) continue;
        const h = T.height(x, z), fol = F ? F.at(x, z) : 0;
        const enemy = B ? B.strengthNear(s.team, x, z, 70, time, 30) : 0;
        const sc = (h - h0) * 0.12 + fol * 1.2 - enemy * 0.8 - Math.hypot(x - s.pos.x, z - s.pos.z) / 250 + (d >= 110 ? 0.2 : 0);
        if (sc > bs) { bs = sc; bx = x; bz = z; }
      }
      if (bs === -1e9) continue;
      // Q1 why (unknowns ahead), Q2 need, Q3 benefit (concealment / overlook),
      // Q4 outcome (not walking into known enemies), Q5 resources (binoculars).
      D.offer(s.id, Duty.RECON_OP, bx, bz, 0.66, time + 40, 1, 1, Math.max(0.5, Math.min(1, 0.6 + bs)), bs > -1.5 ? 1 : 0.3, 1, -1);
      D.stance[s.id] = 1; D.fire[s.id] = 0; D.sprint[s.id] = 0; D.r[s.id] = 4;
      D.look[s.id] = Math.atan2(ax - bx, az - bz);
      this.stats.reconPosts++;
      if (this.stats.reconPosts <= 10) this.note(`${this._who(s)} moves out alone to an observation post ${Math.hypot(bx - q.cx, bz - q.cz).toFixed(0)} m ahead of his squad`);
    }
  }

  /** Ground repair points with a combat mechanic on station (for vehicles going for repairs). */
  mechPosts(team, out) {
    out.length = 0;
    if (!this.mechPost) return out;
    for (const [id, p] of this.mechPost) if (p.team === team && !p.air) { const s = this.game.soldiers[id]; if (s && s.alive && Math.hypot(s.pos.x - p.x, s.pos.z - p.z) < 20) out.push(p); }
    return out;
  }

  _closeContactQ(q, r) {
    const t = this.game.time;
    for (let i = 0; i < q.cTarget.length; i++) if (q.cTarget[i] >= 0 && t - q.cT[i] < 8 && (q.cX[i] - q.cx) ** 2 + (q.cZ[i] - q.cz) ** 2 < r * r) return true;
    return false;
  }

  /** Squad has a known enemy within r of soldier s (fresh contact). */
  _closeContact(q, s, r) {
    const t = this.game.time;
    for (let i = 0; i < q.cTarget.length; i++) if (q.cTarget[i] >= 0 && t - q.cT[i] < 8 && (q.cX[i] - s.pos.x) ** 2 + (q.cZ[i] - s.pos.z) ** 2 < r * r) return true;
    return false;
  }

  // ================================================================= morale, panic, classification (per squad)

  _squadTick(q, time) {
    // Hand signal (Milestone 4): the leader shows a posture change with his arm toward the new direction.
    if (q.posture !== q._sigPosture) {
      q._sigPosture = q.posture;
      const L = q.leader >= 0 ? this.game.soldiers[q.leader] : null;
      if (L && L.alive && !L.vehicle && !L.isPlayer) { L.signalUntil = time + 1.4; L.signalYaw = Math.atan2(q.destX - L.pos.x, q.destZ - L.pos.z) || q.threatYaw || 0; this.stats.handSignals = (this.stats.handSignals || 0) + 1; }
    }
    const g = this.game, st = this.st, id = q.id;
    if (id >= 256 || q.kind !== SquadKindInfantry || q.alive === 0) return;
    const dt = Math.min(3, time - (this.sqT[id] || time - 1)); this.sqT[id] = time;
    // --- Squad-anchored morale.
    const L = this.lossT[id];
    while (L.length && time - L[0] > 30) L.shift();
    let art = 0;
    for (let k = 0; k < 32; k++) if (time - this.blastT[k] < 12 && (this.blastX[k] - q.cx) ** 2 + (this.blastZ[k] - q.cz) ** 2 < 70 * 70) art += 0.35;
    let flank = 0, armour = 0, heli = 0, at = 0, medic = false, leader = false, cover = 0, dis = 0, shock = 0;
    for (let i = 0; i < q.cTarget.length; i++) {
      if (q.cTarget[i] < 0 || time - q.cT[i] > 10) continue;
      // Shock troopers seen pressing in close (assault kit, grenades, marching fire) weigh on the squad's nerve.
      if (q.cTarget[i] < g.soldiers.length) { const e = g.soldiers[q.cTarget[i]]; if (e && e.alive && e.role === Role.SHOCK && Math.hypot(e.pos.x - q.cx, e.pos.z - q.cz) < 80) shock++; }
      const yaw = Math.atan2(q.cX[i] - q.cx, q.cZ[i] - q.cz);
      let d = Math.abs(((yaw - q.threatYaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
      if (d > 1.8) flank = 1;
      const e = g.ai.engine.entity(q.cTarget[i]);
      if (e && e.kind === 'vehicle' && e.alive) {
        const dd = Math.hypot(e.pos.x - q.cx, e.pos.z - q.cz);
        if (e.isAircraft && e.def.kind === 'heli' && e.altitude < 70 && dd < 200) heli = 1;
        else if (!e.isAircraft && e.def.armor !== 'soft' && dd < 140) armour = 1;
      }
    }
    for (let i = 0; i < q.count; i++) {
      const s = g.soldiers[q.members[i]];
      if (!s || !s.alive || s.vehicle) continue;
      dis++;
      if (s.role === Role.MEDIC) medic = true;
      if (q.leader === s.id) leader = true;
      if (s.launcher && s.launcher.ammo + s.launcher.reserve > 0) at++;
      if (st.coverNode[s.id] >= 0) cover++;
    }
    const F = g.ai.frontline;
    // A special-operations team behind the lines is there by plan, not cut off: no encirclement dread while the
    // operation is live (either side's teams alike); it still feels fire, losses, flanking and armour like anyone.
    const pocket = F && !q.sfOp ? F.zoneAt(q.team, q.cx, q.cz) === 4 : false;
    const rate = moraleRate({ suppression: q.suppressionAvg || 0, casualties: L.length, artillery: Math.min(1, art), flanked: flank, armour: at > 0 ? armour * 0.3 : armour, helicopter: heli, pocket, leader, cover: cover * 2 > dis, medic });
    let m = Math.max(0, Math.min(1, this.morale[id] + rate * dt - SHOCK_DRAIN * Math.min(2, shock) * dt));
    if (shock) this.stats.shockPressure = (this.stats.shockPressure || 0) + dt;
    this.morale[id] = m;
    // Members are pulled toward the squad's morale; each one panics on his own (bounded, never looping).
    for (let i = 0; i < q.count; i++) {
      const o = q.members[i], s = g.soldiers[o];
      if (!s || !s.alive || s.isPlayer) continue;
      st.morale[o] = st.morale[o] * 0.6 + m * 0.4;
      if (st.morale[o] < 0.25 && time > this.immuneUntil[o] && this.panicUntil[o] < time && !s.pow && !s.downed) {
        const temper = ((o * 2654435761) >>> 0) / 4294967296;
        this.panicUntil[o] = time + panicDuration(temper);
        this.stats.panics++;
        if (g.learning) g.learning.panic(s);
        if (g.radioLog) g.radioLog.panic(s);
        if (this.stats.panics <= 40) this.note(`${this._who(s)} panics (morale ${st.morale[o].toFixed(2)}): smoke and a dash for hard cover, ${(this.panicUntil[o] - time).toFixed(1)} s`);
      } else if (this.panicUntil[o] > 0 && this.panicUntil[o] <= time) {
        // Sheltered (or rallied by the leader / a medic): back to SHAKEN, and not again for a while.
        this.panicUntil[o] = 0; st.morale[o] = Math.max(st.morale[o], PANIC_RECOVER); this.immuneUntil[o] = time + PANIC_IMMUNE;
        this.morale[id] = Math.max(this.morale[id], PANIC_RECOVER);
        this.stats.panicRecovered++;
      }
      this.stats.moraleBands[moraleBand(st.morale[o])]++;
      // Emergent surrender (Q1–Q6 per soldier): broken morale and no way out.
      if (st.morale[o] < 0.25 && !s.pow && !s.downed && !s.vehicle) this._weighSurrender(s, q, time);
    }
    // --- Event-driven classification: recompute only when the squad's key facts changed.
    this._classify(q, time);
    // --- CQB geometry, feint (tier 1) and flag baiting (tier 3).
    this._cqb(q, time);
    this._feint(q, time);
    this._flagBait(q, time);
    this._builds(q, time);
  }

  _who(s) { return `${CONFIG.teams[s.team].name} ${s.role !== undefined ? ['soldier', 'operator', 'medic', 'sapper', 'engineer', 'mechanic', 'scout', 'shock trooper', 'breacher', 'marksman', 'SF operator', 'mortarman'][s.role] : 'soldier'} #${s.id}`; }

  /** True while soldier o is in a panic reaction (the brain weighs smoke and hard cover above everything). */
  panicking(o) { return this.panicUntil[o] > this.game.time; }

  _classify(q, time) {
    const g = this.game, id = q.id;
    let veh = '', vid = -1, para = false, scouts = 0, ops = 0, n = 0;
    for (let i = 0; i < q.count; i++) {
      const s = g.soldiers[q.members[i]];
      if (!s || !s.alive) continue;
      n++;
      if (s.role === Role.SCOUT || s.role === Role.MARKSMAN) scouts++;
      if (s.role === Role.OPERATOR) ops++;
      if (s.vehicle && !s.vehicle.def.static) { veh = s.vehicle.def.type; vid = s.vehicle.id; if (s.vehicle.def.type === 'transportplane') para = true; }
    }
    if (!veh && q.transport >= 0 && (q.transportState === 'escort' || q.transportState === 'standby' || q.transportState === 'riding')) {
      const v = g.vehicles.list[q.transport];
      if (v && v.alive) { veh = v.def.type; vid = v.id; }
    }
    const T = g.map.terrain;
    const h = T.height(q.cx, q.cz) - CONFIG.world.waterLevel;
    const band = h >= ALPINE_ELEVATION ? 2 : h >= ALPINE_ELEVATION * 0.75 ? 1 : 0;
    const water = h < 0.5 ? 1 : 0;
    const key = ((vid + 1) * 31 + n) * 7 + band * 2 + water + (para ? 5000 : 0);
    if (key === this.sqKey[id]) return;
    this.sqKey[id] = key;
    const slope = T.slope ? T.slope(q.cx, q.cz) : 0;
    const c = classifySquad({ vehicle: veh, paradrop: para, scouts, operators: ops, members: n, water: !!water, elevation: h, slope });
    if (c !== this.sqClass[id]) {
      if (this.sqClass[id] >= 0) { this.stats.reclass++; if (this.stats.reclass <= 60) this.note(`squad ${id} ${SQUAD_CLASS_TAGS[this.sqClass[id]]} → ${SQUAD_CLASS_TAGS[c]} (${veh || 'on foot'}${band === 2 ? ', high ground' : ''})`); }
      this.sqClass[id] = c;
      q.squadClass = c; q.classTag = SQUAD_CLASS_TAGS[c];
      this.stats.classes[c]++;
    }
    void time;
  }

  // ================================================================= CQB, baiting, rearguards

  _cqb(q, time) {
    const g = this.game, U = g.ai.urban;
    if (!U || q.alive < 2) return;
    const dens = U.caution(q.team, q.cx, q.cz, -1e9);
    let storeys = 0, ruins = false;
    for (const b of g.structures.near(q.cx, q.cz)) {
      const bd = g.map.buildings[b];
      if (!bd) continue;
      storeys = Math.max(storeys, bd.floors || 1);
      if (bd.state >= 2) ruins = true;
    }
    // Wall clearance: distance between building footprints across the squad's heading (sampled).
    const fx = Math.cos(q.heading), fz = -Math.sin(q.heading);
    let clear = 40;
    for (const side of [-1, 1]) for (let r = 2; r <= 20; r += 3) { if (g.nav.blocked(q.cx + fx * r * side, q.cz + fz * r * side)) { clear = Math.min(clear, r * 2); break; } }
    const k = cqbFactor(dens, storeys, ruins, clear);
    const was = this.cqb[q.id] > 0.5;
    this.cqb[q.id] = k;
    q.cqb = k;
    // Breachers work buildings in CQB geometry, and at the objective itself (a flag among buildings) whatever the
    // street layout: that is where an enemy holed up indoors holds the capture.
    const atObj = q.objective && Math.hypot(q.objective.x - q.cx, q.objective.z - q.cz) < 90;
    if (k > 0.5 || atObj) this._breachLane(q, time);
    if (k > 0.5 && !was) { this.stats.cqbSquads++; if (this.stats.cqbSquads <= 30) this.note(`squad ${q.id} enters CQB geometry (density ${dens.toFixed(2)}, ${storeys} storeys${ruins ? ', ruins' : ''}, clearance ${clear.toFixed(0)} m): stacked entry pairs, breachers lead`); }
    void time;
  }

  /**
   * Multi-storey breacher lane: in CQB geometry, a building of two or more upper levels with enemies seen at it in
   * the last 20 s (or hosting the squad's objective) is cleared floor by floor — the squad's breacher (or a shock
   * trooper) takes level 1, holds it 4 s, then the next flight up, to the roof. The soldier's own Q1–Q6 weighs the
   * duty like any other (a firefight on the way comes first).
   */
  _breachLane(q, time) {
    const g = this.game, fl = g.floors, D = this.duty;
    if (!fl || (q.laneT || 0) > time) return;
    q.laneT = time + 5;
    let bi = -1;
    const obj = q.objective, host = obj && obj.hostIndex >= 0 ? obj.hostIndex : -1;
    const B = g.ai.board;
    for (const id of g.structures.near(q.cx, q.cz)) {
      if (fl.top(id) < 1 || !fl.ok(id, null, 1)) continue;
      const b = g.map.buildings[id];
      if ((b.x - q.cx) ** 2 + (b.z - q.cz) ** 2 > 70 * 70) continue;
      const rr = (Math.max(b.w, b.d) / 2 + 6) ** 2;
      let hot = id === host;
      for (let i = 0; i < q.cTarget.length && !hot; i++) if (q.cTarget[i] >= 0 && time - q.cT[i] < 20 && (q.cX[i] - b.x) ** 2 + (q.cZ[i] - b.z) ** 2 < rr) hot = true;
      // Or our side saw enemies at it in the last 30 s (any observer), or it overlooks the squad's objective.
      if (!hot && B) B.each(q.team, time, 30, (i) => { if (!hot && (B.x[i] - b.x) ** 2 + (B.z[i] - b.z) ** 2 < rr) hot = true; });
      if (!hot && obj && (b.x - obj.x) ** 2 + (b.z - obj.z) ** 2 < 35 * 35 && obj.owner !== q.team) hot = true;
      if (hot) { bi = id; break; }
    }
    if (bi < 0) return;
    let lead = null;
    for (let i = 0; i < q.count; i++) {
      const s = g.soldiers[q.members[i]];
      if (!s.alive || s.isPlayer || s.vehicle || s.pow || s.downed) continue;
      if (D.kind[s.id] === Duty.CLEAR_FLOOR) return; // a lane is already running
      if (D.active(s.id, time)) continue;
      if (s.role === Role.BREACHER || (!lead && s.role === Role.SHOCK)) lead = s;
    }
    if (!lead) return;
    // MM1 deliberate voxel breach: a defended brick / concrete building is opened through a wall of our own choosing
    // (charge or a supporting IFV / MBT's cannon) instead of the stack queueing in its doorway.
    if (this._breachWall(q, bi, time)) return;
    this._laneStep(lead, bi, 1, time);
    this.stats.breachLanes = (this.stats.breachLanes || 0) + 1;
    if (this.stats.breachLanes <= 20) this.note(`${this._who(lead)} leads a floor-by-floor clearance of a ${fl.top(bi)}-level building`);
    if (!this.dutyHandlers[Duty.CLEAR_FLOOR]) this.dutyHandlers[Duty.CLEAR_FLOOR] = (o) => {
      if (D.work[o] < 4) return;
      const s = g.soldiers[o], b = D.ref[o], k = D.k[o];
      this.stats.floorsCleared = (this.stats.floorsCleared || 0) + 1;
      if (k < fl.top(b) && fl.ok(b, s.ai, k + 1)) this._laneStep(s, b, k + 1, g.time); else D.clear(o);
    };
  }

  /**
   * MM1 structural hardness & voxel breach (ai/capability.ts): a hot building of brick, concrete or HVM fence gets a
   * new entry blown through the wall facing the squad, away from its doors. A friendly IFV / MBT within 350 m with a
   * breaching gun and a line to the wall fires on it (the endgame siege mechanism); otherwise the squad's breacher,
   * sapper or engineer plants a charge (3 s), steps back and fires it 5 s later. Either way the hole becomes a nav
   * entry (buildings.js breaches) once the wall is holed. Returns true while the breach is being made.
   */
  _breachWall(q, bi, time) {
    const g = this.game, b = g.map.buildings[bi], D = this.duty;
    if (!b || b.invulnerable || b.state >= 2 || (b.breachSide && b.breachSide[q.team] > time)) return false;
    const packed = buildingArmour(b.type), kg = breachChargeKg(packed), mat = packed >>> 16;
    // (brick and concrete walls voxelise; sheet-steel sheds and timber are gone through otherwise)
    if (kg <= 0 || (mat !== Mat.BRICK && mat !== Mat.CONCRETE)) return false;
    // Wall facing the squad: the face of the footprint its centroid is on, at the point nearest it, kept 2.5 m clear
    // of the corners and of any door on that face.
    const c = Math.cos(b.rot), sn = Math.sin(b.rot), dx = q.cx - b.x, dz = q.cz - b.z;
    const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
    let nx = 0, nz = 0, px, pz;
    if (Math.abs(lx) / b.w > Math.abs(lz) / b.d) { nx = Math.sign(lx) || 1; px = nx * b.w / 2; pz = Math.max(-b.d / 2 + 2.5, Math.min(b.d / 2 - 2.5, lz)); }
    else { nz = Math.sign(lz) || 1; pz = nz * b.d / 2; px = Math.max(-b.w / 2 + 2.5, Math.min(b.w / 2 - 2.5, lx)); }
    for (const op of b.openings || []) {
      if (op.kind !== 'door' || op.floor !== 0) continue;
      const onFace = (op.side === 0 && nz > 0) || (op.side === 1 && nz < 0) || (op.side === 2 && nx > 0) || (op.side === 3 && nx < 0);
      if (!onFace) continue;
      const u = nz !== 0 ? px : pz;
      if (Math.abs(u - op.u) < op.w / 2 + 2.5) return false; // the door is where we are anyway: use it
    }
    const wx = b.x + px * c + pz * sn, wz = b.z - px * sn + pz * c, wy = (b.y || 0) + 1.1;
    const ox = wx + (nx * c + nz * sn) * 1.1, oz = wz + (-nx * sn + nz * c) * 1.1;
    (b.breachSide || (b.breachSide = [0, 0]))[q.team] = time + 90;
    const pend = { b, bi, team: q.team, x: wx, y: wy, z: wz, lx: px, lz: pz, nx, nz, ox, oz, rev: b.voxRev | 0, until: time + 25, fireAt: -1, s: null };
    // A supporting hull with a breaching gun and a line to the wall.
    const S0 = g.soldiers.length;
    for (const v of g.vehicles.list) {
      if (!v.alive || v.team !== q.team || v.isAircraft || v.def.static || (v.pos.x - wx) ** 2 + (v.pos.z - wz) ** 2 > 350 * 350) continue;
      let gunner = null;
      for (let k = 1; k < v.seats.length && !gunner; k++) { const o = v.seats[k]; if (o && o.ai && !o.isPlayer) { const list = v.mountList(k); for (let j = 0; j < list.length; j++) if (canBreach(v.weapons[list[j]].def.id, packed)) { gunner = o; break; } } }
      if (!gunner || !g.physics.losClear(v.pos.x, v.pos.y + 2, v.pos.z, ox, wy, oz)) continue;
      gunner.ai.siegeUntil = time + 12; gunner.ai.siegeX = wx; gunner.ai.siegeY = wy; gunner.ai.siegeZ = wz;
      capabilityStats.breachVehicle++;
      this.breaches.push(pend);
      if (capabilityStats.breachVehicle <= 15) this.note(`${v.def.label} fires a breach into a defended ${b.type} for squad ${q.id} (${(packed & 0xffff)} cm wall)`);
      void S0;
      return true;
    }
    // Otherwise the breacher (or sapper / engineer) with a charge.
    let who = null;
    for (let i = 0; i < q.count; i++) {
      const s = g.soldiers[q.members[i]];
      if (!s.alive || s.isPlayer || s.vehicle || s.pow || s.downed || D.active(s.id, time)) continue;
      if (s.role === Role.BREACHER) { who = s; break; }
      if (!who && (s.role === Role.SAPPER || s.role === Role.ENGINEER)) who = s;
    }
    if (!who) return false;
    pend.s = who;
    this.breaches.push(pend);
    // Q1 a defended building to enter · Q2 the squad is in CQB · Q3 a new entry beats the defended door · Q4 he
    // leads the stack · Q5 he carries a charge.
    D.offer(who.id, Duty.BREACH_WALL, ox, oz, 0.78, time + 30, 1, 1, 0.85, 0.8, 1, bi);
    D.r[who.id] = 0.9; D.stance[who.id] = 1; D.fire[who.id] = 0; D.sprint[who.id] = 1;
    capabilityStats.breachCharges++;
    if (capabilityStats.breachCharges <= 15) this.note(`${this._who(who)} plants a ${kg.toFixed(1)} kg breaching charge on a defended ${b.type}`);
    if (!this.dutyHandlers[Duty.BREACH_WALL]) this.dutyHandlers[Duty.BREACH_WALL] = (o) => {
      if (D.work[o] < 3) return;
      for (const p of this.breaches) if (p.s && p.s.id === o && p.fireAt < 0) { p.fireAt = g.time + 5; if (g.radioDialogue && g.radioDialogue.talk) g.radioDialogue.talk.breach(p.s); }
      D.clear(o);
    };
    return true;
  }

  /** Timed charges and vehicle breaches: fire, then open the hole as a nav entry once the wall is holed. */
  _breachTick(time) {
    const g = this.game, VX = g.voxels, nav = g.nav;
    for (let i = this.breaches.length - 1; i >= 0; i--) {
      const p = this.breaches[i], b = p.b;
      if (p.fireAt > 0 && time >= p.fireAt) {
        p.fireAt = 0;
        const dx = -(p.nx * Math.cos(b.rot) + p.nz * Math.sin(b.rot)), dz = -(-p.nx * Math.sin(b.rot) + p.nz * Math.cos(b.rot));
        g.combat.blast(p.ox, p.y, p.oz, 2.2, 60, p.s, 'BREACHING CHARGE', true);
        if (VX) VX.impact(b, p.x, p.y, p.z, dx, 0, dz, 420, 2.4);
      }
      const holed = (b.voxRev | 0) > p.rev || b.state >= 1;
      if (holed && b.state < 2) {
        if (nav) nav.stampBuilding(b, -1);
        (b.breaches || (b.breaches = [])).push({ x: p.lx, z: p.lz, nx: p.nx, nz: p.nz, w: 1.6 });
        if (nav) nav.stampBuilding(b, 1);
        capabilityStats.breachesOpened++;
        if (capabilityStats.breachesOpened <= 15) this.note(`breach opened in a ${b.type}: a new entry away from its doors`);
        this.breaches.splice(i, 1);
      } else if (time > p.until + 10) this.breaches.splice(i, 1);
    }
  }

  _laneStep(s, bi, k, time) {
    const D = this.duty, P = this._laneP || (this._laneP = new Float32Array(2));
    if (!this.game.floors.levelPoint(bi, k, P)) { D.clear(s.id); return; }
    // Q1 enemy at / objective in the building · Q2 his squad is in CQB · Q3 a level cleared · Q4 he leads the stack · Q5 rifle loaded.
    D.offer(s.id, Duty.CLEAR_FLOOR, P[0], P[1], 0.72, time + 45, 1, 1, 0.9, 1, s.rifle.ammo + s.rifle.reserve > 0 ? 1 : 0, bi);
    D.b[s.id] = bi; D.k[s.id] = k; D.stance[s.id] = 1; D.fire[s.id] = 1; D.r[s.id] = 1.2; D.sprint[s.id] = 0;
  }

  /** Tier 1 peek & feint: frontal push vs flank on an enemy holding an angle (posture through Q1–Q6). */
  _feint(q, time) {
    const g = this.game;
    if (q.alive < 4 || q.posture === Posture.FLANK || time < (q.feintT || 0)) return;
    // An enemy we know of, holding still in cover within 30–160 m.
    let best = -1, bd = 160;
    for (let i = 0; i < q.cTarget.length; i++) {
      if (q.cTarget[i] < 0 || time - q.cT[i] > 6) continue;
      const d = Math.hypot(q.cX[i] - q.cx, q.cZ[i] - q.cz);
      if (d > 30 && d < bd) { bd = d; best = i; }
    }
    if (best < 0) return;
    q.feintT = time + 8;
    const e = g.ai.engine.entity(q.cTarget[best]);
    if (!e || e.kind !== 'soldier' || !e.alive || e.speed > 1) return;
    const prot = g.ai.urban ? Math.min(1, g.ai.urban.caution(e.team, e.pos.x, e.pos.z, -1e9) + (e.stance > 0 ? 0.35 : 0)) : 0.4;
    const ours = q.alive, theirs = Math.max(1, g.ai.board.strengthNear(q.team, e.pos.x, e.pos.z, 40, time));
    // Flank route: a point 60° off the line to the enemy that is walkable.
    const yaw = Math.atan2(e.pos.x - q.cx, e.pos.z - q.cz), side = (q.id & 1) ? 1 : -1;
    const fx = e.pos.x - Math.sin(yaw + side * 1.1) * 45, fz = e.pos.z - Math.cos(yaw + side * 1.1) * 45;
    const route = !g.nav.blocked(fx, fz);
    let suppressing = 0;
    for (let i = 0; i < q.count; i++) if (this.st.action[q.members[i]] === 3) suppressing++;
    const A = feintAnswers(prot, q.suppressionAvg > 0.3 ? 0.8 : 0.4, ours / theirs, route, Math.min(1, suppressing / 2), this.A2);
    const D = this.D.begin(q.id, time, 0.5, q.suppressionAvg);
    D.propose(0, A[0]); D.propose(1, A[1] + 0.05);
    for (let op = D.next(); op >= 0; op = D.next()) {
      if (op === 0 && D.check(true, true, A[0], true, true) === 0) { D.choose(0); this.stats.feintDeclined++; return; }
      if (op === 1 && D.check(true, A[0] < 0.55, A[1] > 0.5 ? 1 : A[1], route, q.alive >= 4) === 0) {
        D.choose(1);
        // Element A (the team without the shock troops / breachers) suppresses to draw the enemy's aim; element B
        // flanks the blind side.
        let shock0 = 0, shock1 = 0;
        for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && (s.role === Role.SHOCK || s.role === Role.BREACHER)) { if (this.st.fireteam[s.id]) shock1++; else shock0++; } }
        q.posture = Posture.FLANK; q.postureTime = time; q.flankTeam = shock0 > shock1 ? 0 : 1; q.flankX = fx; q.flankZ = fz; q.flankUntil = time + 25;
        q.decisionWhy = `feint: frontal ✗benefit (${A[0].toFixed(2)}) → flank ✓ (outcome ${A[1].toFixed(2)})`;
        this.stats.feints++;
        if (this.stats.feints <= 40) this.note(`squad ${q.id} peek & feint: element A suppresses ${teamDisplayName(e.team)} rifleman holding an angle at ${bd.toFixed(0)} m, element B (team ${q.flankTeam}) flanks — frontal Q3 ${A[0].toFixed(2)}, flank Q4 ${A[1].toFixed(2)}`);
        return;
      }
    }
    D.none();
  }

  /** Tier 3 strategic flag baiting: CAPTURE_RING vs AMBUSH_PERIMETER against a predicted QRF. */
  _flagBait(q, time) {
    const g = this.game, f = q.objective;
    const b = this.bait[q.id];
    if (b) {
      // Sprung: the QRF walked into the crossfire (enemy at the flag or close to us) or timed out → take the flag.
      let near = 0;
      const B = g.ai.board, enemy = q.team;
      B.each(enemy, time, 8, (i) => { if (Math.hypot(B.x[i] - b.fx, B.z[i] - b.fz) < 45) near += B.estimatedCount(i); });
      if (near > 0 && !b.sprung) { b.sprung = true; this.stats.baitSprung++; this.note(`squad ${q.id} springs the ambush at ${b.name}: ${near} enemies walked into the crossfire`); q.holdFireUntil = 0; }
      if (time > b.until || (b.sprung && near === 0 && time > b.sprungT + 6) || !f || f.owner === q.team) {
        this.bait[q.id] = null; q.held = ''; q.holdFireUntil = 0;
        if (f && f.owner !== q.team) { q.order = Order.ATTACK; q.destX = f.x; q.destZ = f.z; q.destR = 12; q.planTime = -100; }
        this.note(`squad ${q.id} ends the ambush at ${b.name} → ${f && f.owner !== q.team ? 'captures the flag' : 'flag already ours'}`);
      } else if (b.sprung && !b.sprungT) b.sprungT = time;
      return;
    }
    if (!f || f.owner === q.team || f.base || q.alive < 3 || q.held || time < (q.baitT || 0)) return;
    const d = Math.hypot(f.x - q.cx, f.z - q.cz);
    if (d > 110) return;
    q.baitT = time + 6;
    // Light hold: few enemies known at the flag.
    const B = g.ai.board;
    // Lightly held: few defenders known at the flag (stationary records; a group on the move is a QRF, not a garrison).
    let held = 0;
    B.each(q.team, time, 20, (i) => { if (Math.hypot(B.vx[i], B.vz[i]) < 0.6 && Math.hypot(B.x[i] - f.x, B.z[i] - f.z) < 50) held += B.estimatedCount(i); });
    if (held > 2) return;
    // Predicted QRF: observed enemy groups heading for the flag; ETA from their velocity.
    let eta = Infinity, str = 0;
    B.each(q.team, time, 15, (i) => {
      const e = etaTo(B.x[i], B.z[i], B.vx[i], B.vz[i], f.x, f.z);
      if (e < 60) { eta = Math.min(eta, e); str += B.estimatedCount(i) * (B.cat[i] >= 2 ? 3 : 1); }
    });
    const rate = Math.max(0.2, f.capRate || 0.9), captureT = (1 + Math.abs(f.v)) / ((2.2 / CONFIG.match.captureTime) * rate);
    const open = g.ai.urban ? 1 - Math.min(1, g.ai.urban.caution(q.team, f.x, f.z, -1e9)) : 0.6;
    // Cover outside the ring, on our side of the flag, off the QRF's approach.
    const yaw = Math.atan2(q.cx - f.x, q.cz - f.z);
    const ax = f.x + Math.sin(yaw) * 38, az = f.z + Math.cos(yaw) * 38;
    const coverNear = g.ai.cover.grid.query(ax, az, 18, new Int32Array(64)) > 0;
    const A = flagBaitAnswers(eta, captureT, open, str / Math.max(1, q.alive), coverNear, this.A2);
    if (eta === Infinity) return;
    const D = this.D.begin(q.id + 700, time, 0.5, q.suppressionAvg);
    D.propose(0, A[0]); D.propose(1, A[1]);
    for (let op = D.next(); op >= 0; op = D.next()) {
      if (op === 0 && D.check(true, true, A[0], true, true) === 0) { D.choose(0); this.stats.baitDeclined++; return; }
      if (op === 1 && D.check(eta < Infinity, A[0] < 0.5, A[1], coverNear, q.alive >= 3) === 0) {
        D.choose(1);
        this.bait[q.id] = { fx: f.x, fz: f.z, name: f.name, until: time + Math.max(25, eta + 25), sprung: false, sprungT: 0 };
        q.held = `ambush perimeter at ${f.name}`;
        q.order = Order.HOLD; q.destX = ax; q.destZ = az; q.destR = 10; q.threatYaw = Math.atan2(f.x - ax, f.z - az); q.planTime = -100;
        q.holdFireUntil = time + Math.max(25, eta + 25);
        q.decisionWhy = `flag bait: ring ✗benefit (${A[0].toFixed(2)}, QRF ETA ${eta.toFixed(0)} s < capture ${captureT.toFixed(0)} s) → ambush ✓`;
        this.stats.baits++;
        this.note(`squad ${q.id} leaves ${f.name} uncaptured: predicted QRF (${str.toFixed(0)} strength) ETA ${eta.toFixed(0)} s vs ${captureT.toFixed(0)} s capture in the open → silent ambush perimeter 38 m out`);
        return;
      }
    }
    D.none();
  }

  /** Flags changing hands: post-capture rearguards for the captors, scorched earth for withdrawing garrisons. */
  _flagsTick(time) {
    const g = this.game, flags = g.capture.flags;
    for (const f of flags) {
      const prev = this.prevOwner[f.id];
      this.prevOwner[f.id] = f.owner;
      if (prev === -2 || prev === f.owner || f.owner < 0 || f.base) continue;
      // Captured by f.owner: every captor squad at the flag weighs its rearguard.
      for (const q of this.squads) {
        if (q.team !== f.owner || q.kind !== SquadKindInfantry || q.alive < 2 || Math.hypot(q.cx - f.x, q.cz - f.z) > 70) continue;
        this._rearguard(q, f, time);
      }
    }
    // Scorched earth: garrisons outnumbered 3:1 at a flag with stock weigh denying it before they go.
    for (const f of flags) {
      if (f.owner < 0 || f.base || f.capPhase !== 4 || f.capTeam === f.owner) continue;
      const L = g.logistics ? g.logistics.locations.find((l) => l.flag === f.id) : null;
      let assets = 0;
      if (L) for (const sl of L.slots) if (sl.crate >= 0) assets++;
      for (const s of this.sites) if (s.team === f.owner && s.done && Math.hypot(s.x - f.x, s.z - f.z) < 60) assets++;
      let dem = 0;
      for (const s of g.soldiers) if (s.alive && !s.pow && !s.downed && s.team === f.owner && !s.vehicle && Math.hypot(s.pos.x - f.x, s.pos.z - f.z) < 35) dem++;
      const A = scorchedAnswers(true, 3, assets, dem, this.A5);
      const D = this.D.begin(900 + f.id, time, 0.5, 0.5);
      D.propose(0, 1); D.next();
      if (D.check(A[0], A[1], A[2], A[3], A[4]) !== 0) { D.none(); continue; }
      D.choose(0);
      let n = 0;
      if (L) for (const sl of L.slots) if (sl.crate >= 0) { g.logistics._empty(sl.crate); n++; }
      if (L && L.max !== Infinity) { L.current = Math.max(0, L.current - Math.ceil(L.current * 0.6)); }
      for (const s of this.sites) if (s.team === f.owner && s.done && Math.hypot(s.x - f.x, s.z - f.z) < 60) { this._demolish(s); n++; }
      if (n) {
        g.combat.blast(f.x + 6, g.map.terrain.height(f.x + 6, f.z) + 0.5, f.z, 6, 40, null, 'DEMOLITION', true);
        this.stats.scorched++;
        this.note(`${CONFIG.teams[f.owner].name} garrison at ${f.name} overrun 3:1: scorched earth — ${n} crates / structures demolished before withdrawing`);
      }
    }
  }

  _rearguard(q, f, time) {
    const g = this.game, F = g.ai.frontline;
    if (time < this.rearUntil[q.id]) return;
    let exposure = 0;
    if (F) { const c = F.index(f.x, f.z); exposure = F.zone[q.team][c] === 2 ? 1 : F.zone[q.team][c] === 3 ? 0.8 : 0.3; }
    // Dedicated garrison: another squad of ours heading here.
    let eta = Infinity;
    for (const o of this.squads) if (o !== q && o.team === q.team && o.alive >= 2 && o.objective === f) eta = Math.min(eta, Math.hypot(o.cx - f.x, o.cz - f.z) / 3);
    const lost = this.lossT[q.id].length, burden = Math.max(0, Math.min(1, (lost + Math.max(0, 6 - q.alive) * 0.5) / 6 + this._powBurden(q) * 0.2));
    let retreat = 0;
    g.ai.board.each(q.team, time, 30, (i) => { if (Math.hypot(g.ai.board.x[i] - f.x, g.ai.board.z[i] - f.z) < 250) retreat = Math.min(1, retreat + g.ai.board.estimatedCount(i) * 0.15); });
    const env = g.environment, visibility = env && env.visibility !== undefined ? Math.max(0, Math.min(1, env.visibility)) : 1;
    let tall = false;
    for (const b of g.structures.near(f.x, f.z)) { const bd = g.map.buildings[b]; if (bd && (bd.floors || 1) >= 2) tall = true; }
    const vehicle = q.transport >= 0 && g.vehicles.list[q.transport] && g.vehicles.list[q.transport].alive;
    let assets = false;
    if (g.logistics) for (const L of g.logistics.locations) if (g.logistics.owner(L) === 1 - q.team && Math.hypot(L.x - f.x, L.z - f.z) < 400) assets = true;
    const sc = rearguardScores({ exposure, garrisonEta: eta, burden, retreat, visibility, vehicle: !!vehicle, tall, enemyAssets: assets }, SCORES);
    const D = this.D.begin(q.id + 1500, time, 0.5, burden);
    for (let i = 0; i < 6; i++) if (sc[i] > 0) D.propose(i, sc[i]);
    let pick = -1;
    for (let op = D.next(); op >= 0; op = D.next()) {
      const need = op === Rearguard.GARRISON ? (eta === Infinity || eta > 60 ? 1 : 0.3) : op === Rearguard.BLITZ ? (burden < 0.6 ? 1 : 0.3) : 1;
      if (D.check(true, need, sc[op], true, op === Rearguard.ARMOR_SPLIT ? !!vehicle : true) === 0) { pick = D.choose(op); break; }
    }
    if (pick < 0) { D.none(); return; }
    this.rear[q.id] = pick; this.rearUntil[q.id] = time + 45;
    this.stats.rearguards[REARGUARD_NAMES[pick]] = (this.stats.rearguards[REARGUARD_NAMES[pick]] || 0) + 1;
    q.decisionWhy = `rearguard at ${f.name}: ${REARGUARD_NAMES[pick]} (exposure ${exposure.toFixed(1)}, garrison ETA ${eta === Infinity ? '—' : eta.toFixed(0) + ' s'}, burden ${burden.toFixed(2)}, retreat ${retreat.toFixed(2)}, visibility ${visibility.toFixed(2)})`;
    this.note(`squad ${q.id} took ${f.name} → ${REARGUARD_NAMES[pick]} [${q.decisionWhy.split(': ')[1].split(' (')[1].replace(')', '')}]`);
    // Apply as an order (the commander does not re-task a squad that holds its rearguard for 45 s).
    const yaw = q.threatYaw;
    if (pick === Rearguard.GARRISON || pick === Rearguard.ROOFTOP) { q.order = Order.DEFEND; q.destX = f.x; q.destZ = f.z; q.destR = 25; q.garrison = f.id; }
    else if (pick === Rearguard.EMPTY_AMBUSH) { q.order = Order.HOLD; q.destX = f.x + Math.sin(yaw) * -40; q.destZ = f.z + Math.cos(yaw) * -40; q.destR = 10; q.holdFireUntil = time + 30; }
    else if (pick === Rearguard.ARMOR_SPLIT) { q.order = Order.SUPPORT; q.destX = f.x; q.destZ = f.z; q.destR = 30; }
    q.planTime = -100;
  }

  _powBurden(q) { let n = 0; for (let i = 0; i < q.count; i++) if (this.escortOf[q.members[i]] >= 0) n++; return n; }

  // ================================================================= engineering: builds

  /**
   * Squads with builders weigh one build each tick through Q1–Q6: engineers raise trenches facing the frontline's
   * threat vector at a held position, checkpoints on secure-rear roads near the front, forward barracks; sappers lay
   * minefields on predicted enemy approach corridors and raise MG nests at held flags.
   */
  _builds(q, time) {
    const g = this.game;
    if (time < (q.buildT || 0) || q.alive < 1 || q.vehicle >= 0) return;
    q.buildT = time + 6;
    let eng = 0, sap = 0;
    for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (!s || !s.alive || s.vehicle || s.pow || s.downed) continue; if (s.role === Role.ENGINEER) eng++; if (s.role === Role.SAPPER) sap++; }
    if (!eng && !sap) return;
    // Already working on a site.
    for (const s of this.sites) if (s.squad === q.id && !s.done && !s.dead) return;
    // Stalemate (the commander has a main effort to feed): free squads do not dig in, and at most one squad of the
    // side builds at a time — fortifying a frozen front is how it stays frozen.
    const cmd = g.ai.commanders && g.ai.commanders[q.team];
    if (cmd && cmd.focus >= 0) {
      if (q.garrison < 0) return;
      for (const s of this.sites) if (s.team === q.team && !s.done && !s.dead) return;
    }
    const F = g.ai.frontline;
    if (!F) return;
    const team = q.team, c = F.index(q.cx, q.cz), zone = F.zone[team][c];
    // Threat vector: toward the nearest enemy-owned frontline cell.
    let tx = 0, tz = 0, bd = 1e12;
    for (let i = 0; i < F.count; i++) if (F.owner(i) === 1 - team) { const d = (F.cx(i) - q.cx) ** 2 + (F.cz(i) - q.cz) ** 2; if (d < bd) { bd = d; tx = F.cx(i); tz = F.cz(i); } }
    if (bd === 1e12) return;
    const frontD = Math.sqrt(bd), yaw = Math.atan2(tx - q.cx, tz - q.cz);
    const holding = q.order === Order.DEFEND || q.order === Order.HOLD || q.garrison >= 0 || (q.objective && q.objective.owner === team && Math.hypot(q.objective.x - q.cx, q.objective.z - q.cz) < 60);
    const D = this.D.begin(q.id + 2300, time, 0.5, q.suppressionAvg);
    const opts = [];
    if (eng >= 2) { opts.push(Build.TRENCH); if (eng >= 3) { opts.push(Build.CHECKPOINT); opts.push(Build.BARRACKS); } }
    if (sap) { opts.push(Build.MINEFIELD); opts.push(Build.MG_NEST); opts.push(Build.HEDGEHOGS); }
    opts.push(Build.SANDBAGS);
    for (const k of opts) D.propose(k, k === Build.TRENCH ? 0.6 : k === Build.MINEFIELD ? 0.55 : k === Build.SANDBAGS ? 0.52 : k === Build.HEDGEHOGS ? 0.51 : k === Build.MG_NEST ? 0.5 : k === Build.CHECKPOINT ? 0.45 : 0.4);
    const near = (kind, r) => this.sites.some((s) => s.team === team && !s.dead && s.kind === kind && Math.hypot(s.x - q.cx, s.z - q.cz) < r);
    for (let k = D.next(); k >= 0; k = D.next()) {
      let why = false, need = 0, benefit = 0, outcome = false, res = false, x = q.cx, z = q.cz;
      if (k === Build.TRENCH) {
        why = holding && frontD < 450; need = near(Build.TRENCH, 60) ? 0 : 1; benefit = q.suppressionAvg < 0.5 ? 1 : 0.3;
        x = q.cx + Math.sin(yaw) * 12; z = q.cz + Math.cos(yaw) * 12; outcome = !g.nav.blocked(x, z); res = eng >= 2;
      } else if (k === Build.CHECKPOINT) {
        why = zone === 1 && frontD < 500 && frontD > 150; need = near(Build.CHECKPOINT, 400) ? 0 : 1; benefit = 1;
        const p = this._roadPoint(q.cx, q.cz, 60); outcome = !!p; if (p) { x = p.x; z = p.z; } res = eng >= 3 && this._pooledMg(team) !== null;
      } else if (k === Build.BARRACKS) {
        why = zone === 1 && frontD < 600 && frontD > 200; need = near(Build.BARRACKS, 700) || this.sites.filter((s) => s.team === team && s.kind === Build.BARRACKS && !s.dead).length >= 2 ? 0 : 1; benefit = 1;
        x = q.cx - Math.sin(yaw) * 20; z = q.cz - Math.cos(yaw) * 20; outcome = !g.nav.blocked(x, z); res = eng >= 3;
      } else if (k === Build.MINEFIELD) {
        // Predicted enemy approach corridor: road / open ground between us and their nearest ground, 40–110 m out.
        why = frontD < 400; need = this.mineN < MAX_MINES - 6 && !this._minesNear(team, q.cx + Math.sin(yaw) * 70, q.cz + Math.cos(yaw) * 70, 60) ? 1 : 0;
        const p = this._corridor(q.cx, q.cz, yaw, 40, 110); outcome = !!p; if (p) { x = p.x; z = p.z; }
        benefit = q.suppressionAvg < 0.6 ? 1 : 0.3; res = sap > 0;
      } else if (k === Build.SANDBAGS) {
        // Hasty cover where the squad holds ground (a flag it owns, a garrison) and nothing better is dug in yet.
        why = holding && frontD < 450; need = near(Build.SANDBAGS, 30) || near(Build.TRENCH, 35) ? 0 : 1; benefit = q.suppressionAvg < 0.6 ? 1 : 0.3;
        x = q.cx + Math.sin(yaw) * 6; z = q.cz + Math.cos(yaw) * 6; outcome = !g.nav.blocked(x, z, true); res = sap + eng > 0;
      } else if (k === Build.HEDGEHOGS) {
        // Anti-tank obstacles across the armour approach: only where enemy armour or vehicles have actually been
        // observed toward us (the board, with its uncertainty — no peeking), on open, vehicle-passable ground.
        const ap = this._armourApproach(team, q.cx, q.cz, time);
        why = holding && frontD < 500 && ap >= 0; need = near(Build.HEDGEHOGS, 120) ? 0 : 1; benefit = 1;
        if (ap >= 0) {
          const B = g.ai.board, ay = Math.atan2(B.x[ap] - q.cx, B.z[ap] - q.cz);
          const p = this._corridor(q.cx, q.cz, ay, 30, 80); outcome = !!p && !g.nav.blocked(p.x, p.z, true); if (p) { x = p.x; z = p.z; }
          this._hhYaw = ay;
        }
        res = sap > 0;
      } else if (k === Build.MG_NEST) {
        why = holding && frontD < 350; need = near(Build.MG_NEST, 80) ? 0 : 1; benefit = 1;
        x = q.cx + Math.sin(yaw) * 8; z = q.cz + Math.cos(yaw) * 8; outcome = !g.nav.blocked(x, z, true); res = this._pooledMg(team) !== null;
      }
      if (D.check(why, need, benefit, outcome, res) === 0) { D.choose(k); this._startSite(k, q, x, z, k === Build.HEDGEHOGS ? this._hhYaw : yaw, time); return; }
    }
    D.none();
  }

  _roadPoint(x, z, r) {
    const T = this.game.map.terrain;
    let best = null, bs = 0.35;
    for (let k = 0; k < 24; k++) {
      const a = k * 0.785, d = 12 + (k >> 3) * (r / 3), px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d;
      const v = T.roadAt ? T.roadAt(px, pz) : 0;
      if (v > bs && !this.game.nav.blocked(px, pz, true)) { bs = v; best = { x: px, z: pz }; }
    }
    return best;
  }

  _corridor(x, z, yaw, d0, d1) {
    const T = this.game.map.terrain;
    let best = null, bs = -1;
    for (let d = d0; d <= d1; d += 14) for (const off of [-12, 0, 12]) {
      const px = x + Math.sin(yaw) * d + Math.cos(yaw) * off, pz = z + Math.cos(yaw) * d - Math.sin(yaw) * off;
      if (this.game.nav.blocked(px, pz)) continue;
      const s = (T.roadAt ? T.roadAt(px, pz) : 0) * 2 + 0.2;
      if (s > bs) { bs = s; best = { x: px, z: pz }; }
    }
    return best;
  }

  _minesNear(team, x, z, r) { for (let i = 0; i < this.mineN; i++) if (this.mteam[i] === team && (this.mx[i] - x) ** 2 + (this.mz[i] - z) ** 2 < r * r) return true; return false; }

  _pooledMg(team) {
    for (const v of this.game.vehicles.list) if (v.pooled && v.spawn.team === team) return v;
    return null;
  }

  _startSite(kind, q, x, z, yaw, time) {
    const site = { id: this.sites.length, kind, team: q.team, squad: q.id, x, z, yaw, stage: 0, stages: BUILD_STAGES[kind], work: 0, done: false, dead: false, born: time, mesh: null, name: BUILD_NAMES[kind] };
    this.sites.push(site);
    this.stats.builds[BUILD_NAMES[kind]] = (this.stats.builds[BUILD_NAMES[kind]] || 0) + 1;
    const fo = q.objective ? ` near ${q.objective.name}` : '';
    let hasSapper = false;
    for (let i = 0; i < q.count; i++) { const s = this.game.soldiers[q.members[i]]; if (s && s.alive && s.role === Role.SAPPER) hasSapper = true; }
    const cap = kind === Build.MINEFIELD || kind === Build.MG_NEST || kind === Build.HEDGEHOGS || (kind === Build.SANDBAGS && hasSapper) ? Role.SAPPER : Role.ENGINEER;
    this.note(`squad ${q.id} (${cap === Role.SAPPER ? 'sappers' : 'combat engineers'}) starts a ${site.name}${fo} facing the threat vector`);
    // Earthworks: the side's IMR-2 is asked to come and blade with the engineers.
    if (cap === Role.ENGINEER && (kind === Build.TRENCH || kind === Build.CHECKPOINT || kind === Build.BARRACKS)) {
      const orch = this.game.ai.orchestrator;
      if (orch && orch.requestDig && orch.requestDig(site, time)) this.note(`${CONFIG.teams[q.team].name} engineering vehicle tasked to clear the ${site.name}`);
    }
    // Assign the builders.
    for (let i = 0; i < q.count; i++) { const s = this.game.soldiers[q.members[i]]; if (s && s.alive && s.role === cap) this.job[s.id] = site.id; }
    // The squad holds at the site while it works (the commander leaves it be).
    q.held = `building ${site.name}`;
    q.order = Order.HOLD; q.destX = x; q.destZ = z; q.destR = 14; q.planTime = -100;
  }

  /** The build site soldier o is working on (-1 none), with its position in out. */
  jobOf(o, out) {
    const j = this.job[o];
    if (j < 0) return -1;
    const s = this.sites[j];
    if (!s || s.done || s.dead) { this.job[o] = -1; return -1; }
    if (out) { out[0] = s.x; out[1] = s.z; }
    return j;
  }

  /** A soldier at the site puts in dt seconds of work. */
  work(o, dt) {
    const j = this.job[o], s = this.sites[j];
    if (!s || s.done) return;
    const sol = this.game.soldiers[o];
    if (!sol || (sol.pos.x - s.x) ** 2 + (sol.pos.z - s.z) ** 2 > 7 * 7) return;
    // Milestone 5: an IMR-2 engineering vehicle working the site halves the build time.
    let rate = 1;
    if (s.kind === Build.TRENCH || s.kind === Build.CHECKPOINT || s.kind === Build.BARRACKS) for (const v of this.game.vehicles.list) if (v.alive && v.def.type === 'cev' && v.team === s.team && (v.pos.x - s.x) ** 2 + (v.pos.z - s.z) ** 2 < 25 * 25) { rate = 2; if (this.game.trenches) this.game.trenches.stats.imrAssists++; (this.stats.imrByTeam || (this.stats.imrByTeam = [0, 0]))[s.team]++; break; }
    s.work += dt * rate;
    const per = BUILD_WORK[s.kind] / Math.max(1, BUILD_CREW[s.kind]);
    if (s.work >= per * (s.stage + 1) * (s.kind === Build.TRENCH ? 1 : 1)) this._advance(s);
  }

  _advance(s) {
    const g = this.game;
    s.stage++;
    if (s.kind === Build.TRENCH) {
      this.stats.trenchStages++; this.note(`${CONFIG.teams[s.team].name} trench stage ${s.stage}/3: ${TRENCH_STAGE_NAMES[s.stage - 1]}`);
      // Milestone 5: the first stage lays out a whole trench network (ProceduralTrenchBuilder); later stages add to it.
      const TB = g.trenches;
      if (TB) { if (s.stage === 1) { const net = TB.dig(s); if (net) this.note(`${CONFIG.teams[s.team].name} engineers cut a ${['reverse-slope fire trench', 'beach anti-landing belt', 'checkpoint outwork ring', 'siege sap', 'hull-down redoubt'][net.kind]} (${net.segs.length} legs)`); } else TB.stage(s); }
    }
    this._visual(s);
    if (s.stage < s.stages) return;
    s.done = true;
    this.stats.buildsDone[s.name] = (this.stats.buildsDone[s.name] || 0) + 1;
    const builder = g.learning ? g.learning.builderOf(s) : null;
    if (builder) g.learning.tactical(builder, 'build', 0.4);
    const q = this.squads[s.squad];
    if (q && q.held && q.held.startsWith('building')) q.held = '';
    for (let i = 0; i < this.job.length; i++) if (this.job[i] === s.id) this.job[i] = -1;
    if (s.kind === Build.HEDGEHOGS) this._placeHedgehogs(s);
    if (s.kind === Build.MINEFIELD) {
      const sx = Math.cos(s.yaw), sz = -Math.sin(s.yaw);
      const n = 4, at = g.map.terrain.roadAt && g.map.terrain.roadAt(s.x, s.z) > 0.3;
      for (let k = 0; k < n; k++) {
        const off = (k - (n - 1) / 2) * 4;
        const mi = this._layMine(s.team, s.x + sx * off, s.z + sz * off, at || k % 2 === 0 ? 1 : 0);
        if (mi >= 0 && builder) { const ent = this.mineGadget[mi] = {}; g.learning.registerGadget(ent, builder, 'mine'); }
      }
      this.note(`${CONFIG.teams[s.team].name} sappers log ${at ? 'a mixed AT/AP' : 'an AP/AT'} minefield (${n} mines) on the predicted approach corridor — friendly routes now avoid it`);
    } else if (s.kind === Build.MG_NEST || s.kind === Build.CHECKPOINT) {
      const v = s.kind === Build.MG_NEST ? this._pooledMg(s.team) : null;
      if (v) {
        const off = s.kind === Build.CHECKPOINT ? 6 : 0;
        v.spawn.x = s.x + Math.sin(s.yaw) * off; v.spawn.z = s.z + Math.cos(s.yaw) * off; v.spawn.yaw = s.yaw; v.spawn.team = s.team;
        v.pooled = false; v.reset();
        s.vehicle = v.id;
        this.stats.mgNests++;
        this.note(`${CONFIG.teams[s.team].name} ${s.kind === Build.CHECKPOINT ? 'checkpoint HMG post' : 'sappers raise an MG emplacement'} manned at (${s.x.toFixed(0)}, ${s.z.toFixed(0)})`);
      }
      if (s.kind === Build.CHECKPOINT) {
        this.stats.checkpoints++;
        // Milestone 4: the finished site becomes a terrain-adaptive procedural checkpoint (functions from the trait
        // evaluator; its own supply zone / HMG / tents replace the construction booth).
        if (s.mesh) { this.works.remove(s.mesh); s.mesh = null; }
        const cp = this.cps.create(s.team, s.x, s.z, s.yaw, 'engineers');
        if (cp && builder) g.learning.registerGadget(cp, builder, 'checkpoint');
      }
    } else if (s.kind === Build.BARRACKS) {
      this.stats.barracks++;
      this.note(`${CONFIG.teams[s.team].name} engineers raise forward barracks: squads reinforce from here`);
    }
  }

  /**
   * Board index of the freshest observed enemy vehicle / armour contact within 700 m of (x, z), or -1. The sappers
   * only know what the side has observed (with its positional uncertainty).
   */
  _armourApproach(team, x, z, time) {
    const B = this.game.ai.board;
    let best = -1, bt = -1e9;
    B.each(team, time, 90, (i) => {
      if (B.cat[i] !== ObsCat.ARMOUR && B.cat[i] !== ObsCat.LIGHT_VEHICLE) return;
      const d = Math.hypot(B.x[i] - x, B.z[i] - z);
      if (d < 60 || d > 700) return;
      if (B.last[i] > bt) { bt = B.last[i]; best = i; }
    });
    return best;
  }

  /**
   * The finished line: five steel hedgehogs 4 m apart across the approach. Each is a solid collider (vehicles hit it,
   * shots and men pass the gaps) and a vehicle-only planning obstacle, so tracked and wheeled routes of BOTH sides
   * bend round the line where a way round exists. Infantry walk through.
   */
  _placeHedgehogs(s) {
    const g = this.game, ph = g.physics, nav = g.nav, T = g.map.terrain;
    const sx = Math.cos(s.yaw), sz = -Math.sin(s.yaw);
    s.hh = [];
    for (let k = -2; k <= 2; k++) {
      const x = s.x + sx * k * 4, z = s.z + sz * k * 4, y = T.height(x, z);
      if (ph && ph.world) {
        const R = ph.R, desc = R.ColliderDesc.cuboid(0.75, 0.55, 0.75).setTranslation(x, y + 0.55, z)
          .setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }).setCollisionGroups(groups(GROUP.WORLD, 0xffff));
        const col = ph.world.createCollider(desc);
        ph.userData.set(col.handle, { kind: 'prop', ref: { type: 'hedgehog', destructible: false, x, z } });
        s.hh.push(col);
      }
    }
    // One planning obstacle over the whole line (the 2.5 m gaps are too narrow for any hull).
    if (nav && nav.setDyn) nav.setDyn(300000 + s.id, s.x, s.z, s.yaw, 9.5, 1.5);
    this.stats.hedgehogs = (this.stats.hedgehogs || 0) + 1;
    this.note(`${CONFIG.teams[s.team].name} sappers set a hedgehog line across the armour approach at (${s.x.toFixed(0)}, ${s.z.toFixed(0)})`);
  }

  _clearHedgehogs(s) {
    const g = this.game, ph = g.physics;
    for (const col of s.hh) { if (ph) { ph.userData.delete(col.handle); ph.world.removeCollider(col, false); } }
    s.hh = null;
    if (g.nav && g.nav.clearDyn) g.nav.clearDyn(300000 + s.id);
  }

  _demolish(s) {
    s.dead = true;
    if (s.hh) this._clearHedgehogs(s);
    if (s.mesh) { this.works.remove(s.mesh); s.mesh = null; }
    if (s.vehicle !== undefined) { const v = this.game.vehicles.list[s.vehicle]; if (v && v.alive) v.damage(v.def.health * 2, null); }
  }

  _visual(s) {
    if (!this.scene) return;
    const T = this.game.map.terrain, y = T.height(s.x, s.z);
    const parts = [];
    const earth = 0x6e5a3e, bag = 0xa8946a, wood = 0x6b5034, dark = 0x2b2c28;
    if (s.kind === Build.TRENCH) {
      for (let k = -3; k <= 3; k++) parts.push(box(1.6, 0.55, 1.1, k * 1.5, 0.27, 0.9 + Math.abs(k) * 0.12, earth, k * 0.06));
      if (s.stage >= 2) for (let k = -3; k <= 3; k++) for (let r = 0; r < 2; r++) parts.push(box(0.7, 0.22, 0.42, k * 1.5 + (r ? 0.35 : 0), 0.66 + r * 0.22, 0.85 + Math.abs(k) * 0.12, bag, k * 0.06));
      if (s.stage >= 3) {
        for (const x of [-4.2, -1.4, 1.4, 4.2]) parts.push(box(0.16, 1.5, 0.16, x, 0.75, -0.6, wood));
        parts.push(box(10, 0.18, 2.4, 0, 1.55, 0.2, wood)); parts.push(box(9.6, 0.28, 2.2, 0, 1.78, 0.2, bag));
      }
    } else if (s.kind === Build.CHECKPOINT) {
      parts.push(box(2, 2.4, 2, -4, 1.2, 0, 0x8a8f7a)); parts.push(box(2.4, 0.15, 2.4, -4, 2.47, 0, dark)); parts.push(box(1.2, 0.6, 0.05, -4, 1.6, 1.01, 0x9ab6c0));
      parts.push(box(0.25, 1.1, 0.25, -2.6, 0.55, 3, dark));
      for (let k = 0; k < 6; k++) parts.push(box(1, 0.12, 0.12, -2 + k, 1.0, 3, k % 2 ? 0xe8e6dc : 0xb3242b));
      for (let k = -2; k <= 2; k++) parts.push(box(0.7, 0.4, 0.42, 5 + k * 0.72, 0.2, -1.6, bag));
    } else if (s.kind === Build.BARRACKS) {
      const tent = new THREE.CylinderGeometry(0.01, 3.2, 2.8, 3, 1).rotateZ(Math.PI / 2).scale(2.2, 1, 1).translate(0, 1.4, 0);
      parts.push(colored(tent.toNonIndexed(), 0x56603d));
      for (let k = -3; k <= 3; k++) parts.push(box(0.7, 0.5, 0.42, k * 0.75, 0.25, 4, bag));
    } else if (s.kind === Build.HEDGEHOGS) {
      // Five steel hedgehogs (three crossed girders each) across the approach, 4 m apart.
      const steel = 0x3a3b37;
      for (let k = -2; k <= 2; k++) for (let a = 0; a < 3; a++) {
        const gdr = new THREE.BoxGeometry(0.16, 0.16, 1.9).rotateX(a === 2 ? Math.PI / 2 : 0.62).rotateY(a * 2.1).translate(k * 4, 0.55, 0);
        parts.push(colored(gdr.toNonIndexed(), steel));
      }
    } else if (s.kind === Build.MG_NEST || s.kind === Build.SANDBAGS) {
      for (let a = -2; a <= 2; a++) parts.push(box(0.75, 0.45, 0.42, Math.sin(a * 0.45) * 2.2, 0.22, Math.cos(a * 0.45) * 2.2, bag, a * 0.45));
    } else return;
    for (const p of parts) if (!p.index) { const n = p.attributes.position.count; const idx = []; for (let i = 0; i < n; i++) idx.push(i); p.setIndex(idx); }
    const geo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
    // (in world space, drawn with all the others)
    geo.rotateY(s.yaw).translate(s.x, y, s.z);
    if (!s.mesh) s.mesh = this.works.add(s.x, s.z, []);
    this.works.set(s.mesh, 0, geo);
  }

  _siteTick(time) {
    // Abandoned sites (builders gone for 90 s) are dropped.
    for (const s of this.sites) {
      if (s.done || s.dead) continue;
      let any = false;
      for (let i = 0; i < this.job.length; i++) if (this.job[i] === s.id && this.game.soldiers[i].alive) { any = true; break; }
      if (!any && time - s.born > 90) { s.dead = true; const q = this.squads[s.squad]; if (q && q.held && q.held.startsWith('building')) q.held = ''; }
    }
    // Pooled MG emplacements destroyed at a site go back to the pool.
    for (const v of this.game.vehicles.list) if (v.poolable && !v.alive && !v.pooled && v.wreckTimer !== undefined && v.respawnTimer <= 1) { v.pooled = true; }
  }

  /** Damage taken in a finished trench (by stage): parapet 0.75, sandbags 0.55, overhead cover 0.4. */
  protection(s) {
    // Milestone 5: inside a dug trench network (or under its overhead bunker).
    const TB = this.game.trenches;
    if (TB && TB.n) { const p = TB.protection(s); if (p < 1) return p; }
    for (const t of this.sites) {
      if (t.kind !== Build.TRENCH || t.dead || t.stage === 0 || t.team !== s.team) continue;
      if ((s.pos.x - t.x) ** 2 + (s.pos.z - t.z) ** 2 < 6 * 6) return t.stage >= 3 ? 0.4 : t.stage >= 2 ? 0.55 : 0.75;
    }
    // Sandbag ring (sappers' hasty cover): behind it, crouched or prone.
    for (const t of this.sites) {
      if (t.kind !== Build.SANDBAGS || !t.done || t.dead || t.team !== s.team) continue;
      if ((s.pos.x - t.x) ** 2 + (s.pos.z - t.z) ** 2 < 3.2 * 3.2) return s.stance >= 1 ? 0.6 : 0.8;
    }
    return 1;
  }

  /**
   * Fortification mask: friendly fire (artillery, mortars, grenades) may not land on coordinates overlapping our
   * trenches / build sites, supply crates or buildings our soldiers occupy. @returns true when masked
   */
  masked(team, x, z, r) {
    const g = this.game, rr = (r + 6) * (r + 6);
    for (let i = 0, ss = this.sites; i < ss.length; i++) { const s = ss[i]; if (s.team === team && !s.dead && (s.x - x) ** 2 + (s.z - z) ** 2 < rr) return true; }
    if (g.logistics && g.logistics.nearestCrate(team, x, z, r + 3, null) >= 0) return true;
    for (let j = 0, bs = g.structures.near(x, z); j < bs.length; j++) { const b = bs[j];
      const bd = g.map.buildings[b];
      if (!bd || (bd.x - x) ** 2 + (bd.z - z) ** 2 > (r + 12) ** 2) continue;
      for (const sol of g.soldiers) if (sol.alive && sol.team === team && !sol.vehicle && (sol.pos.x - bd.x) ** 2 + (sol.pos.z - bd.z) ** 2 < 100) return true;
    }
    return false;
  }

  /** Forward barracks of the soldier's side nearer its squad's objective than `score` (spawn point), or null. */
  barracksFor(s, objective, score) {
    let best = null;
    for (const b of this.sites) {
      if (b.kind !== Build.BARRACKS || !b.done || b.dead || b.team !== s.team) continue;
      const d = objective ? Math.hypot(b.x - objective.x, b.z - objective.z) : 400;
      if (d < score) { score = d; best = b; }
    }
    if (best) this.stats.barracksSpawns++;
    return best;
  }

  // ================================================================= mines

  _layMine(team, x, z, type) {
    if (this.mineN >= MAX_MINES) return -1;
    const i = this.mineN++;
    (this.mineGadget || (this.mineGadget = []))[i] = null;
    this.mx[i] = x; this.mz[i] = z; this.mteam[i] = team; this.mtype[i] = type; this.mknown[i] = 1 << team;
    this.stats.minesLaid++;
    const nav = this.game.nav;
    if (nav.stampMine) nav.stampMine(team, x, z, type ? 4 : 2, 1);
    this._mineVisual();
    return i;
  }

  _mineVisual() {
    const m = this.mineMesh;
    if (!m) return;
    const T = this.game.map.terrain, M = new THREE.Matrix4();
    let n = 0;
    for (let i = 0; i < this.mineN; i++) {
      if (this.mteam[i] < 0) continue;
      M.makeTranslation(this.mx[i], T.height(this.mx[i], this.mz[i]), this.mz[i]);
      if (this.mtype[i]) M.scale(_v.set(1.6, 1, 1.6));
      m.setMatrixAt(n++, M);
    }
    m.count = n; m.instanceMatrix.needsUpdate = true;
  }

  _minesTick(time) {
    const g = this.game, ai = g.ai, grid = ai.grid, S = g.soldiers.length;
    const ids = this._ids || (this._ids = new Int32Array(64));
    for (let i = 0; i < this.mineN; i++) {
      const team = this.mteam[i];
      if (team < 0) continue;
      const at = this.mtype[i] === 1;
      const n = grid.queryRadius(this.mx[i], this.mz[i], at ? 3 : 1.6, ids);
      for (let k = 0; k < n; k++) {
        const e = ids[k] < S ? g.soldiers[ids[k]] : g.vehicles.list[ids[k] - S];
        if (!e || !e.alive || e.team === team) continue;
        if (ids[k] < S) { if (e.vehicle || e.pow) continue; }
        else if (!at || e.isAircraft || e.def.static) continue;
        // Detonation.
        const y = g.map.terrain.height(this.mx[i], this.mz[i]);
        g.combat.blast(this.mx[i], y + 0.3, this.mz[i], at ? 5 : 3.5, at ? 160 : 120, null, at ? 'AT MINE' : 'AP MINE', true);
        if (ids[k] >= S) { if (g.vdmg) g.vdmg.mine(e, at); else e.damage(e.def.health * 0.75, null, 'mine'); if (g.radioLog) g.radioLog.mineHit(e, this.mx[i], this.mz[i]); }
        if (g.nav.stampMine) g.nav.stampMine(team, this.mx[i], this.mz[i], at ? 4 : 2, -1);
        this.mteam[i] = -1;
        this.stats.mineHits++;
        if (g.learning && this.mineGadget && this.mineGadget[i]) g.learning.resolveGadget(this.mineGadget[i], 0.9);
        this.note(`${at ? 'AT' : 'AP'} mine of ${CONFIG.teams[team].name} detonates under ${ids[k] >= S ? e.def.label : 'an enemy soldier'}`);
        this._mineVisual();
        break;
      }
    }
    void time;
  }

  // ================================================================= mortars

  _mortarTick(time) {
    const g = this.game, B = g.ai.board;
    for (let j = 0, ss = g.soldiers; j < ss.length; j++) { const s = ss[j];
      if (s.role !== Role.MORTAR || s.skin !== Role.MORTAR || !s.alive || s.vehicle || s.pow || s.downed) continue;
      let m = this.mortars.get(s.id);
      if (!m) { m = { ws: new WeaponState('mortar82'), set: 0, t: 0, tx: 0, tz: 0 }; this.mortars.set(s.id, m); }
      // Target: the biggest fresh enemy cluster 120–600 m out that is clear of friendly danger-close and masks.
      // Rank every candidate and walk down the list: a masked top cluster no longer silences the tube while a
      // smaller, clear one sits next to it (that single-candidate pick was most of the seed-to-seed spread).
      const cand = MORTAR_CAND; cand.length = 0;
      B.each(s.team, time, 20, (i) => {
        const d = Math.hypot(B.x[i] - s.pos.x, B.z[i] - s.pos.z);
        if (d < 120 || d > 600) return;
        const sc = B.estimatedCount(i) * B.confidence(i, time);
        if (sc >= 1.2) cand.push(Math.floor(sc * 100) * 1024 + i); // board cap per side is far below 1024
      });
      cand.sort((a, b) => b - a);
      let best = -1, maskedAny = false;
      for (let k = 0; k < cand.length && k < 6; k++) {
        const i = cand[k] % 1024, tx = B.x[i], tz = B.z[i];
        let close = false;
        for (const o of g.soldiers) if (o.alive && o.team === s.team && (o.pos.x - tx) ** 2 + (o.pos.z - tz) ** 2 < 45 * 45) { close = true; break; }
        if (close || this.masked(s.team, tx, tz, 9)) { maskedAny = true; continue; }
        best = i; break;
      }
      s.mortarTarget = best;
      if (best < 0) { m.set = 0; if (maskedAny) this.stats.mortarMasked++; else this.stats.mortarNoTarget++; continue; }
      const tx = B.x[best], tz = B.z[best];
      if (this.st.action[s.id] !== 21) { this.stats.mortarNotSet++; continue; }
      m.set += 1;
      if (m.set < 3) continue; // emplacing the tube
      // Rounds: the bearer close by carries the rack.
      // Two bearers / loaders: one feeds rounds (4.5 s a round), both keep the tube at 3.5 s; alone, 7 s.
      let bearers = 0;
      const q = s.squad;
      if (q) for (let i = 0; i < q.count; i++) { const b = g.soldiers[q.members[i]]; if (b && b.alive && !b.downed && b.skin === SKIN_MORTAR_B && Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z) < 15) bearers++; }
      const bearer = bearers > 0, ws = m.ws;
      if (ws.reserve <= 0 && bearer) ws.reserve = 6;
      if (time - m.t < (bearers >= 2 ? 3.5 : bearer ? 4.5 : 7)) continue;
      ws.cooldown = 0; ws.reloadTimer = 0; if (ws.ammo <= 0 && ws.reserve > 0) { ws.ammo = 1; ws.reserve--; }
      if (ws.ammo <= 0) { this.stats.mortarDry++; continue; }
      const T = g.map.terrain, ox = s.pos.x, oz = s.pos.z, oy = T.height(ox, oz) + 0.9;
      const dx = Math.hypot(tx - ox, tz - oz), dy = T.height(tx, tz) - oy;
      const pitch = ballisticPitch(dx, dy, ws.def.speed, ws.def.gravity, true);
      if (!Number.isFinite(pitch)) continue;
      const yaw = Math.atan2(tx - ox, tz - oz), cp = Math.cos(pitch);
      _o.set(ox, oy, oz); _d.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
      if (g.combat.fire(s, ws, _o, _d, 1)) {
        m.t = time; this.stats.mortarRounds++;
        if (g.learning) g.learning.mortarFired(s);
        if (this.stats.mortarRounds <= 12 || this.stats.mortarRounds % 25 === 0) this.note(`${this._who(s)} fires 82 mm at an observed cluster (${B.estimatedCount(best)}) ${dx.toFixed(0)} m out${bearer ? ', bearer feeding rounds' : ''}`);
      }
    }
  }

  // ================================================================= special forces

  /** Special operations (Milestone 4): src/systems/special-ops.js. */
  _sfTick(time) { this.special.tick(time); }

  // ================================================================= casualties: downed, drag, medic

  /**
   * A soldier who would die from small-arms / fragment wounds may instead go down (incapacitated, bleeding out over
   * 40 s): squadmates can drag him to cover, a medic can bring him back. @returns true when downed instead of killed
   */
  down(s, cause, force = false) {
    // (the Organic Anatomy System puts the player down too: downed.js gives him the downed controls)
    if (s.vehicle || s.downed || s.pow || (!s.ai && !s.isPlayer)) return false;
    if (!force && /MINE|BLAST|DEMOLITION|CANNON|ROCKET|MISSILE|BOMB|MM/.test(cause || '')) return false;
    // M2-3: a torso / limb wound that is still bleeding (anatomy) leaves a casualty far more often than a clean kill
    // to the head; blood loss (force) always does.
    const A = this.game.anatomy, z = A && s.id < A.lastZone.length ? A.lastZone[s.id] : -1;
    const odds = z === 0 ? 1 : z > 0 ? 6 : 4;
    if (!force && ((s.id * 7 + Math.floor(this.game.time)) % 10) >= odds) return false;
    s.downed = true; this.downT[s.id] = this.game.time; s.treatedT = 0; s.downCause = cause || '';
    // A serious wound: it will not heal past Tier-1 (45 %) on its own (src/systems/medical.js).
    s.woundCap = 45;
    if (this.game.ai.cover && this.st.coverNode[s.id] >= 0) { this.game.ai.cover.release(this.st.coverNode[s.id], s.id); this.st.coverNode[s.id] = -1; }
    s.moveX = s.moveZ = 0; s.stance = 2;
    if (s.ai) { s.ai.target = null; s.ai.hasGoal = false; }
    this.stats.downed++;
    return true;
  }

  _downed(time) {
    const g = this.game;
    for (const s of g.soldiers) {
      if (!s.downed) continue;
      if (!s.alive) { s.downed = false; continue; }
      s.stance = 2;
      // (the downed may crawl, scoot or roll — downed.js moves them; the bots here lie still unless dragged)
      if (!s.isPlayer) s.moveX = s.moveZ = 0;
      const A = g.anatomy;
      // Up again once treated and the body allows it (anatomy.canRise: blood back, no spine / skull / both legs,
      // the organs stabilised); without the anatomy, the old 30 % rule.
      if (A ? (s.treatedT > this.downT[s.id] && A.canRise(s.id)) : s.health >= 30) { this.rise(s); this.stats.revived++; if (this.stats.revived <= 20) this.note(`${this._who(s)} revived by a medic under cover`); continue; }
      // The clock is the body's (anatomy.update: blood → arrest at 18 %, the heart, the skull). Left untreated for five
      // minutes, he dies of his wounds.
      if (time - this.downT[s.id] > 300 && !(s.treatedT > this.downT[s.id]) && this.medical.arrestT[s.id] < 0) { s.downed = false; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'DIED OF WOUNDS'); this.stats.bledOut++; }
    }
  }

  /** Back on his feet (treated, or the adrenaline): the drag ends. */
  rise(s) {
    s.downed = false; s.stance = 1; s.feign = false;
    if (this.dragBy[s.id] >= 0) { this.dragOf[this.dragBy[s.id]] = -1; this.dragBy[s.id] = -1; }
    if (s.ai) s.ai.hasGoal = false;
  }

  /** Who (if anyone) soldier o should drag now: Q1–Q6 for each downed squadmate in an exposed fire lane. */
  dragJob(o, out) {
    const g = this.game, time = g.time, s = g.soldiers[o];
    const c = this.dragOf[o];
    if (c >= 0) {
      const v = g.soldiers[c];
      if (!v || !v.alive || !v.downed) { this.dragOf[o] = -1; if (c >= 0) this.dragBy[c] = -1; return -1; }
      if (out) { out[0] = v.pos.x; out[1] = v.pos.z; }
      return c;
    }
    const q = s.squad;
    if (!q || s.downed || s.pow || s.role === Role.OPERATOR || time < (s.dragT || 0)) return -1;
    s.dragT = time + 2;
    for (let i = 0; i < q.count; i++) {
      const v = g.soldiers[q.members[i]];
      if (!v || v === s || !v.alive || !v.downed || this.dragBy[v.id] >= 0) continue;
      const dist = Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z);
      if (dist > 45) continue;
      // Exposed: enemy contacts with a line onto him (not inside cover), and how much of the way crosses fire.
      let exposed = false, crossing = 0;
      for (let k = 0; k < q.cTarget.length; k++) {
        if (q.cTarget[k] < 0 || time - q.cT[k] > 8) continue;
        const de = Math.hypot(q.cX[k] - v.pos.x, q.cZ[k] - v.pos.z);
        if (de < 300) { exposed = true; crossing = Math.max(crossing, Math.min(1, 80 / Math.max(20, de))); }
      }
      // He fell where he stood: exposed unless he lies right at hard cover.
      const coverD = this._coverDist(v.pos.x, v.pos.z);
      if (coverD < 2.5) exposed = false;
      const smoke = time >= this.st.smokeReadyAt[o];
      const A = dragAnswers({ exposed, dist, suppression: this.st.suppression[o], crossing, smoke, coverDist: coverD, hp: s.health / 100, taken: false }, this.A5);
      const D = this.Ds.begin(o + 4000, time, 0.5 + (((o * 97) % 50) / 100), this.st.suppression[o]);
      D.propose(0, 1); D.next();
      if (D.check(A[0], A[1], A[2], A[3], A[4]) !== 0) { D.none(); this.stats.dragDeclined++; continue; }
      D.choose(0);
      this.dragOf[o] = v.id; this.dragBy[v.id] = o;
      v.dragCover = this._coverPoint(v.pos.x, v.pos.z, q);
      this.stats.drags++;
      if (this.stats.drags <= 30) this.note(`${this._who(s)} goes for downed ${this._who(v)} in an exposed fire lane (benefit ${A[2].toFixed(2)}${smoke ? ', popping smoke' : ''}) → drags him ${coverD.toFixed(0)} m behind cover`);
      if (smoke && g.ai.smoke) { g.ai.smoke.deploy(v.pos.x, g.map.terrain.height(v.pos.x, v.pos.z) + 1, v.pos.z, 7, 16, time); this.st.smokeReadyAt[o] = time + 40; }
      if (out) { out[0] = v.pos.x; out[1] = v.pos.z; }
      return v.id;
    }
    return -1;
  }

  _coverDist(x, z) {
    const C = this.game.ai.cover, ids = this._cids || (this._cids = new Int32Array(64));
    const n = C.grid.query(x, z, 30, ids);
    let bd = 99;
    for (let i = 0; i < n; i++) bd = Math.min(bd, Math.hypot(C.x[ids[i]] - x, C.z[ids[i]] - z));
    return bd;
  }

  _coverPoint(x, z, q) {
    const C = this.game.ai.cover, ids = this._cids || (this._cids = new Int32Array(64));
    const n = C.grid.query(x, z, 30, ids);
    let best = null, bs = 1e9;
    for (let i = 0; i < n; i++) {
      const cx = C.x[ids[i]], cz = C.z[ids[i]];
      // Behind it as seen from the enemy (away from the squad's threat direction), and near.
      const away = Math.sin(q.threatYaw) * (cx - x) + Math.cos(q.threatYaw) * (cz - z);
      const sc = Math.hypot(cx - x, cz - z) + away * 1.5;
      if (sc < bs) { bs = sc; best = { x: cx - Math.sin(q.threatYaw) * 1.2, z: cz - Math.cos(q.threatYaw) * 1.2 }; }
    }
    return best || { x: x - Math.sin(q.threatYaw) * 12, z: z - Math.cos(q.threatYaw) * 12 };
  }

  _drags(dt, time) {
    const g = this.game;
    for (let o = 0; o < this.dragOf.length; o++) {
      const c = this.dragOf[o];
      if (c < 0) continue;
      const r = g.soldiers[o], v = g.soldiers[c];
      if (!r.alive || r.downed || !v || !v.alive || !v.downed) { this.dragOf[o] = -1; if (v) this.dragBy[c] = -1; continue; }
      const d = Math.hypot(v.pos.x - r.pos.x, v.pos.z - r.pos.z);
      if (d < 1.6) {
        // Dragging: the casualty follows a step behind the rescuer.
        const yaw = Math.atan2(r.pos.x - v.pos.x, r.pos.z - v.pos.z);
        v.pos.x = r.pos.x - Math.sin(yaw) * 0.9; v.pos.z = r.pos.z - Math.cos(yaw) * 0.9;
        v.pos.y = g.map.terrain.height(v.pos.x, v.pos.z);
        const cp = v.dragCover;
        if (cp && Math.hypot(cp.x - v.pos.x, cp.z - v.pos.z) < 2.5) {
          this.dragOf[o] = -1; this.dragBy[c] = -1; this.stats.dragsDone++;
          if (g.learning) g.learning.tactical(r, 'drag', 0.6);
          this.social.event(c, o, 3, 1); // DRAGGED_ME: a life debt to the man who pulled him out
          this.downT[c] = Math.min(this.downT[c] + 15, time); // pressure on the wound: more time for the medic
        }
      }
    }
  }

  /** The drag's destination for the rescuer (cover point), written to out. */
  dragGoal(o, out) {
    const c = this.dragOf[o];
    if (c < 0) return false;
    const v = this.game.soldiers[c], r = this.game.soldiers[o];
    if (Math.hypot(v.pos.x - r.pos.x, v.pos.z - r.pos.z) > 1.6) { out[0] = v.pos.x; out[1] = v.pos.z; return true; }
    const cp = v.dragCover;
    out[0] = cp ? cp.x : v.pos.x; out[1] = cp ? cp.z : v.pos.z;
    return true;
  }

  _onKill(attacker, victim) {
    if (!victim) return;
    const q = victim.squad;
    if (q && q.id < 256) this.lossT[q.id].push(this.game.time);
    victim.downed = false;
    if (victim.pow) this._releasePow(victim, 'killed');
    if (this.dragBy[victim.id] >= 0) { this.dragOf[this.dragBy[victim.id]] = -1; this.dragBy[victim.id] = -1; }
    if (this.dragOf[victim.id] >= 0) { this.dragBy[this.dragOf[victim.id]] = -1; this.dragOf[victim.id] = -1; }
    if (this.escortOf[victim.id] >= 0) { this.escortBy[this.escortOf[victim.id]] = -1; this.escortOf[victim.id] = -1; }
    this.job[victim.id] = -1;
    this.duty.clear(victim.id); victim.vengeTarget = -1;
    this.social.onKill(attacker, victim);
  }

  // ================================================================= POWs

  _weighSurrender(s, q, time) {
    if (time < (s.surrT || 0)) return;
    s.surrT = time + 3;
    // Sworn brothers within 20 m are each other's morale anchor: neither gives up while the other fights on.
    if (this.social.anchored(s)) return;
    const g = this.game, grid = g.ai.grid, ids = this._sids || (this._sids = new Int32Array(96));
    const n = grid.queryRadius(s.pos.x, s.pos.z, 60, ids, 0, g.soldiers.length);
    let mine = 0, theirs = 0, near = 1e9;
    for (let k = 0; k < n; k++) {
      const o = g.soldiers[ids[k]];
      if (!o.alive || o.pow || o.downed) continue;
      // An enemy shock trooper close in counts double: he is the one who comes to take prisoners.
      if (o.team === s.team) mine += 1; else { const d = Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z); theirs += o.role === Role.SHOCK && d < 40 ? 2 : 1; near = Math.min(near, d); }
    }
    for (const v of g.vehicles.list) if (v.alive && v.occupied && v.team !== s.team && !v.isAircraft && Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 60) theirs += v.def.armor === 'heavy' ? 3 : 2;
    const F = g.ai.frontline, pocket = F ? F.zoneAt(s.team, s.pos.x, s.pos.z) === 4 : false;
    const escape = pocket ? 0.05 : Math.max(0, Math.min(1, (mine - theirs * 0.5) / 4 + (this.st.coverNode[s.id] >= 0 ? 0.2 : 0)));
    const A = surrenderAnswers({ morale: this.st.morale[s.id], pocket, ratio: theirs / Math.max(1, mine), hp: s.health / 100, escape, bailed: time - (s.bailT || -1e9) < 20, enemyDist: near }, this.A5);
    const D = this.Ds.begin(s.id + 6000, time, 0.3, 1 - s.health / 100);
    D.propose(0, 1); D.next();
    if (D.check(A[0], A[1], A[2], A[3], A[4]) !== 0) { D.none(); this.stats.surrenderDeclined++; return; }
    D.choose(0);
    this.surrender(s, time, `morale ${this.st.morale[s.id].toFixed(2)}, ${theirs}:${mine} local odds${pocket ? ', encircled' : ''}`);
  }

  surrender(s, time, why) {
    const g = this.game;
    s.pow = 1; this.powT[s.id] = time; this.capX[s.id] = s.pos.x; this.capZ[s.id] = s.pos.z; this.capTeam[s.id] = 1 - s.team;
    s.weaponIdx = 0;
    // Milestone 4: stripped of weapons, ammunition, vest and helmet (no protection left) by his captors.
    for (const w of s.weapons) { w.ammo = 0; w.reserve = 0; }
    s.armor = 0; s.stripped = true;
    if (s.ai) { s.ai.target = null; s.ai.hasGoal = false; s.ai.state = 'surrendered'; }
    // Hands up: nobody keeps him as a target.
    for (const o of g.soldiers) if (o.ai && o.ai.target === s) { o.ai.target = null; o.ai.targetVisible = false; }
    this.pows.push(s.id);
    this.stats.surrenders++;
    this.note(`${this._who(s)} drops his weapon and surrenders (${why})`);
    // Morale: captors near gain, his side near loses.
    for (const q of this.squads) {
      if (q.id >= 256 || Math.hypot(q.cx - s.pos.x, q.cz - s.pos.z) > 150) continue;
      this.morale[q.id] = Math.max(0, Math.min(1, this.morale[q.id] + (q.team === s.team ? POW_MORALE_LOSER : POW_MORALE_CAPTOR)));
      this.stats.powMorale++;
    }
    // Overrun: prisoners taken in a capture volume count for the captors for a minute.
    for (const f of g.capture.flags) if (Math.hypot(f.x - s.pos.x, f.z - s.pos.z) < 40) { f.powBonus = f.powBonus || [0, 0]; f.powBonusT = time; f.powBonus[1 - s.team] += 0.5; }
  }

  _releasePow(s, why) {
    const i = this.pows.indexOf(s.id);
    if (i >= 0) this.pows.splice(i, 1);
    const e = this.escortBy[s.id];
    if (e >= 0) { this.escortOf[e] = -1; this.escortBy[s.id] = -1; }
    s.pow = 0; s.paceMul = 1;
    // Freed (rescued / broke out): he picks up what he can — one magazine — and makes for his own lines (0.65×).
    if (why === 'rescued' || why === 'revolt') { s.rifle.ammo = Math.min(s.rifle.def.mag, 12); s.rifle.reserve = 0; s.weaponIdx = 0; s.paceMul = 0.65; s.freedT = this.game.time; s.stripped = false; }
  }

  /**
   * Prisoner breakouts and rescues (Milestone 4): an unguarded prisoner near his own side's gunfire weighs a
   * break-out (Q1–Q6); a special-forces POW rescue team reaching him frees him. Freed men move at 0.65× until
   * they are back on friendly ground.
   */
  _powFreedom(s, time) {
    const g = this.game, e = this.escortBy[s.id];
    const guard = e >= 0 ? g.soldiers[e] : null;
    const guardDist = guard && guard.alive ? hypot2(guard.pos.x - s.pos.x, guard.pos.z - s.pos.z) : 1e9;
    // A rescue team of his side within 15 m.
    for (const q of this.squads) {
      if (q.team !== s.team || !q.sfOp || q.sfOp.pow !== s.id || q.alive === 0) continue;
      // (one of them at his side is enough: the middle of a spread-out team may never come near)
      let there = false;
      for (let i = 0; i < q.count && !there; i++) { const m = this.game.soldiers[q.members[i]]; there = m.alive && !m.downed && !m.vehicle && (m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2 < 5 * 5; }
      if (there || (q.cx - s.pos.x) ** 2 + (q.cz - s.pos.z) ** 2 < 15 * 15) {
        this._releasePow(s, 'rescued'); this.stats.powRescued = (this.stats.powRescued || 0) + 1;
        this.note(`${q.sfName} rescued ${this._who(s)} (RESCUE_POW, exfil at 0.65×)`);
        this.special.struck(q, q.sfOp);
        q.sfOp.done = true; // (special-ops moves the team on to break contact and exfil)
        return;
      }
    }
    if (time < (s.revoltT || 0)) return;
    s.revoltT = time + 3;
    let fire = 0, friends = 1e9;
    for (const o of g.soldiers) {
      if (o === s || !o.alive || o.team !== s.team || o.pow) continue;
      const d = hypot2(o.pos.x - s.pos.x, o.pos.z - s.pos.z);
      friends = Math.min(friends, d);
      if (d < 80 && time - (o.lastShotT || -9) < 3) fire++;
    }
    // Shelling or a breach on the camp (Milestone 5): the guards duck too — a chance to run.
    if (time - (s.shelledT || -9) < 4) { fire += 2; this.stats.powShelled = (this.stats.powShelled || 0) + 1; }
    const A = revoltAnswers(guardDist, fire, s.health / 100, friends, this.A5);
    const D = this.Ds.begin(s.id + 9600, time, 0.6, 0);
    D.propose(0, 1); D.next();
    if (D.check(A[0], A[1], A[2], A[3], A[4]) !== 0) { D.none(); return; }
    D.choose(0);
    this.stats.powRevolts = (this.stats.powRevolts || 0) + 1;
    this.note(`${this._who(s)} breaks out (REVOLTING): guard ${guardDist > 1e8 ? 'gone' : guardDist.toFixed(0) + ' m away'}, his side firing ${fire > 0 ? 'close by' : 'nearby'}`);
    this._releasePow(s, 'revolt');
  }

  /** Escort duty for soldier o: the prisoner he takes back (Q1–Q6 at the moment of capture), or -1. */
  escortJob(o, out) {
    const g = this.game, p = this.escortOf[o];
    if (p >= 0) {
      const v = g.soldiers[p];
      if (!v || !v.alive || v.pow !== 1) { this.escortOf[o] = -1; return -1; }
      // (his team has been sent on a special operation since: somebody else takes the prisoner)
      const q = g.soldiers[o].squad;
      if (q && q.sfOp) { this.escortOf[o] = -1; this.escortBy[p] = -1; return -1; }
      const dst = this._delivery(v);
      if (out && dst) { out[0] = dst.x; out[1] = dst.z; }
      return p;
    }
    const s = g.soldiers[o];
    // (nor a team on a special operation: one man stayed at the wreck with its crew for minutes while the others were on the way home)
    if (!this.pows.length || s.pow || s.downed || s.role === Role.OPERATOR || (s.squad && s.squad.sfOp)) return -1;
    for (const id of this.pows) {
      const v = g.soldiers[id];
      if (!v || v.team === s.team || v.pow !== 1 || this.escortBy[id] >= 0) continue;
      if (hypot2(v.pos.x - s.pos.x, v.pos.z - s.pos.z) > 40) continue;
      // One riflemen per prisoner, not in a close fight.
      const D = this.Ds.begin(o + 7000, g.time, 0.5, this.st.suppression[o]);
      D.propose(0, 1); D.next();
      if (D.check(true, true, this.st.suppression[o] < 0.4 ? 1 : 0.2, !!this._delivery(v), s.health > 30) !== 0) { D.none(); continue; }
      D.choose(0);
      this.escortOf[o] = id; this.escortBy[id] = o;
      this.note(`${this._who(s)} takes ${this._who(v)} prisoner and escorts him toward ${this._delivery(v)?.name || 'the rear'}`);
      const dst = this._delivery(v);
      if (out && dst) { out[0] = dst.x; out[1] = dst.z; }
      return id;
    }
    return -1;
  }

  /** Where a prisoner is taken: the captors' nearest checkpoint, HQ supply zone or rear flag. */
  _delivery(p) {
    const g = this.game, team = this.capTeam[p.id];
    if (p._leg2) return p._leg2; // POW Relocation: on to the rear camp
    if (p._dst && g.time - p._dstT < 10) return p._dst;
    let best = null, bd = 1e12;
    // Milestone 4: a POW camp of the captors comes first (within reach).
    for (const c of this.cps.powCamps(team)) { const d = (c.x - p.pos.x) ** 2 + (c.z - p.pos.z) ** 2 - 400 * 400; if (d < bd) { bd = d; best = { x: c.x, z: c.z, name: `${c.name} POW camp` }; } }
    if (g.logistics) for (const L of g.logistics.locations) {
      if (g.logistics.owner(L) !== team || (L.tier !== SiteTier.CHECKPOINT && L.tier !== SiteTier.HQ)) continue;
      const d = (L.x - p.pos.x) ** 2 + (L.z - p.pos.z) ** 2;
      if (d < bd) { bd = d; best = { x: L.x, z: L.z, name: L.name }; }
    }
    for (const f of g.capture.flags) {
      // Any flag the captors hold that is not being fought over right now.
      if (f.owner !== team || f.contestedBy >= 0) continue;
      const d = (f.x - p.pos.x) ** 2 + (f.z - p.pos.z) ** 2;
      if (d < bd) { bd = d; best = { x: f.x, z: f.z, name: f.name }; }
    }
    p._dst = best; p._dstT = g.time;
    return best;
  }

  _powsTick(dt, time) {
    const g = this.game;
    for (let k = this.pows.length - 1; k >= 0; k--) {
      const s = g.soldiers[this.pows[k]];
      if (!s || !s.alive) { this.pows.splice(k, 1); continue; }
      const a = s.ai;
      if (a) { a.target = null; a.fireMode = 0; }
      // Escorted prisoners walk at 0.55× (hands on the head, a muzzle at the back).
      s.paceMul = 0.55;
      if (s.pow === 1) this._powFreedom(s, time);
      if (!s.pow) continue;
      const e = this.escortBy[s.id];
      if (e >= 0) {
        const es = g.soldiers[e];
        // Walks ahead of his escort toward the delivery point.
        const dst = this._delivery(s);
        if (dst && a) {
          a.hasGoal = true;
          const yaw = Math.atan2(dst.x - es.pos.x, dst.z - es.pos.z);
          a.goalX = es.pos.x + Math.sin(yaw) * 3; a.goalZ = es.pos.z + Math.cos(yaw) * 3;
          if (Math.hypot(dst.x - s.pos.x, dst.z - s.pos.z) < 22) this._deliver(s, dst, time);
        }
      } else if (a) a.hasGoal = false;
      // Abandoned for 3 minutes (nobody took him back): he walks off and rejoins his side.
      if (time - this.powT[s.id] > 180 && e < 0) { this._releasePow(s, 'released'); s.weaponIdx = 0; }
    }
  }

  /**
   * POW Relocation: a prisoner handed over at a forward holding point (a flag or checkpoint that is not a POW camp
   * or the HQ) is, after interrogation, walked on to the captors' rear POW camp or HQ. @returns true when the
   * relocation leg starts (he stays with his escort)
   */
  _relocate(s, dst) {
    const g = this.game, team = this.capTeam[s.id];
    if (s._leg2 || /POW camp/.test(dst.name || '') || dst.hq) return false;
    let best = null, bd = 1e12;
    for (const c of this.cps.powCamps(team)) { const d = (c.x - s.pos.x) ** 2 + (c.z - s.pos.z) ** 2; if (d < bd) { bd = d; best = { x: c.x, z: c.z, name: `${c.name} POW camp` }; } }
    if (!best && g.logistics) for (const L of g.logistics.locations) { if (L.tier !== SiteTier.HQ || g.logistics.owner(L) !== team) continue; const d = (L.x - s.pos.x) ** 2 + (L.z - s.pos.z) ** 2; if (d < bd) { bd = d; best = { x: L.x, z: L.z, name: L.name, hq: true }; } }
    if (!best || bd < 150 * 150 || bd > 1600 * 1600) return false;
    s._leg2 = best; s._dst = best;
    this.stats.powRelocations = (this.stats.powRelocations || 0) + 1;
    this.note(`prisoner ${this._who(s)} interrogated at ${dst.name}; relocated on to ${best.name}`);
    return true;
  }

  _deliver(s, dst, time) {
    const g = this.game, captor = this.capTeam[s.id], B = g.ai.board;
    if (s._leg2) {
      // End of the relocation leg: handed over at the rear camp (interrogated already).
      this.stats.powRelocated = (this.stats.powRelocated || 0) + 1;
      s._leg2 = null; this._releasePow(s, 'delivered'); s.pow = 2; g.combat.kill(s, null, 0, 0, 0, 'CAPTURED'); s.pow = 0;
      return;
    }
    this.stats.powDelivered++;
    if (g.learning && this.escortBy[s.id] >= 0) g.learning.tactical(g.soldiers[this.escortBy[s.id]], 'POW delivered', 0.6);
    // Interrogation (PowIdentityDossier): who he is, and whether he lies. Veterans lie 30 % of the time, special
    // forces 45 %: a lying prisoner's harvest is a deception — plausible reports in the wrong places.
    const veteran = (s.kills || 0) >= 3, sf = s.role === Role.SF;
    const lies = ((s.id * 2654435761 + Math.floor(time)) >>> 0) / 4294967296 < deceptionChance(sf, veteran);
    const dossier = { id: s.id, side: s.team, callsign: s.callsign, profile: s.profile, squadClass: s.squad ? this.sqClass[s.squad.id] : -1, sfTeam: s.sfTeam, veteran, deceptive: lies, t: time };
    (this.dossiers || (this.dossiers = [])).push(dossier);
    if (this.dossiers.length > 64) this.dossiers.shift();
    if (lies) {
      const R = g.ai.recon;
      if (R) for (let k = 0; k < 3; k++) {
        const a = (s.id + k * 2.1), x = this.capX[s.id] + Math.cos(a) * (120 + k * 60), z = this.capZ[s.id] + Math.sin(a) * (120 + k * 60);
        R.report(captor, -1, time, x, z, 30, 0.6, 0.01, 6, Comp.INFANTRY | Comp.AT_THREAT, RPosture.DEFENDING, 0, 0.5, 0.3, -1, RFlag.IS_DECEPTION);
      }
      this.stats.powDeceptions = (this.stats.powDeceptions || 0) + 1;
      this.note(`prisoner ${this._who(s)} (${sf ? 'special forces' : 'veteran'}) fed his interrogators false positions`);
      if (this._relocate(s, dst)) return;
      this._releasePow(s, 'delivered'); s.pow = 2; g.combat.kill(s, null, 0, 0, 0, 'CAPTURED'); s.pow = 0;
      return;
    }
    // Field intel harvest: his side's hidden minefields, fortifications and mortar teams near where he was taken
    // become verified observations of the captors (and the mines are revealed to them).
    let revealed = 0;
    const cx = this.capX[s.id], cz = this.capZ[s.id];
    for (let i = 0; i < this.mineN; i++) {
      if (this.mteam[i] !== s.team || Math.hypot(this.mx[i] - cx, this.mz[i] - cz) > 500) continue;
      if (!(this.mknown[i] & (1 << captor))) { this.mknown[i] |= 1 << captor; revealed++; if (g.nav.stampMine) g.nav.stampMine(captor, this.mx[i], this.mz[i], 4, 1); }
    }
    for (const t of this.sites) if (t.team === s.team && !t.dead && Math.hypot(t.x - cx, t.z - cz) < 500) { B.observe(captor, 90000 + t.id, 0, t.x, t.z, 0, 0, -2, time); B.observe(captor, 90000 + t.id, 0, t.x, t.z, 0, 0, -3, time); revealed++; }
    for (const m of g.soldiers) if (m.alive && m.team === s.team && m.role === Role.MORTAR && Math.hypot(m.pos.x - cx, m.pos.z - cz) < 600) { B.observe(captor, m.id, 0, m.pos.x, m.pos.z, 0, 0, -2, time); B.observe(captor, m.id, 0, m.pos.x, m.pos.z, 0, 0, -3, time); revealed++; }
    this.stats.intelHarvests++; this.stats.intelRevealed += revealed;
    this.note(`prisoner ${this._who(s)} delivered to ${dst.name}: field intel harvest — ${revealed} minefields / fortifications / mortar teams now verified observations`);
    if (this._relocate(s, dst)) return;
    this._releasePow(s, 'delivered');
    // Off the battlefield (back to his side's reinforcement pool).
    s.pow = 2;
    g.combat.kill(s, null, 0, 0, 0, 'CAPTURED');
    s.pow = 0;
  }
}
