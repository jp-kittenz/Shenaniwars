/**
 * Emergent battalions (Milestone 4). Squads deploy independently; a battalion is not a roster but something that
 * forms when squads keep fighting together: close in space or on the same road, on the same objective, with
 * complementary arms, and trusting each other. It takes its doctrinal identity from what it is made of right now,
 * absorbs squads that join its fight, cross-attaches specialist sections for an operation, and splinters,
 * amalgamates or dissolves as the battle goes. Capacity is pre-allocated for MM1 (16 slots); M4 runs 4 per side.
 *
 * Pure scoring functions first (unit-tested), then the manager that keeps the typed arrays and reads the squads.
 */

import { Archetype, ARCHETYPE_OF, Logistics, RadioType, hash01 } from './types.ts';
import type { GameLike } from './types.ts';
import { Deliberation, Domain } from './deliberation.ts';

export const MAX_BATTALIONS = 16;
export const ACTIVE_BATTALIONS_PER_SIDE = 8;
export const MAX_BN_SQUADS = 5;
export const MAX_SQUADS = 64;
/** Affinity that, held for 12 s, makes a battalion; operational bubble; splinter distance. */
export const FORM_AFFINITY = 0.62, FORM_HOLD = 12, BUBBLE = 140, SPLINTER_DIST = 350, SPLINTER_HOLD = 30;

export const Doctrine = { MOT_RIF: 0, HVY_ARM: 1, MCN_RCN: 2, AIR_ASLT: 3, ARTY_AD: 4, TAC_AIR: 5, LOG_ENG: 6, SPEC_OPS: 7 } as const;
export const DOCTRINE_NAMES = ['MOT-RIF', 'HVY-ARM', 'MCN-RCN', 'AIR-ASLT', 'ARTY-AD', 'TAC-AIR', 'LOG-ENG', 'SPEC-OPS'];

/**
 * Four-factor affinity of two squads (0..1): spatial / corridor proximity 0.35, shared tactical intent 0.30,
 * combined-arms synergy 0.20, social & command trust 0.15.
 * @param dist metres between the squads; @param sameRoad on the same road / valley flow (corridor)
 * @param sameObjective same flag / operation / defended sector; @param nearObjectives objectives within 200 m
 * @param synergy 0..1 complementary force mix; @param trust 0..1 mean cohesion × shared engagements
 */
export function squadAffinity(dist: number, sameRoad: boolean, staged: boolean, sameObjective: boolean, nearObjectives: boolean, synergy: number, trust: number): number {
  const spatial = staged ? 1 : Math.max(0, 1 - dist / 180) * (sameRoad ? 1 : 0.85) + (sameRoad && dist < 400 ? 0.15 : 0);
  const intent = sameObjective ? 1 : nearObjectives ? 0.5 : 0;
  return 0.35 * Math.min(1, spatial) + 0.3 * intent + 0.2 * Math.max(0, Math.min(1, synergy)) + 0.15 * Math.max(0, Math.min(1, trust));
}

/** Complementary mix of two squads' force bits (infantry / armour / recon / fires / logistics / air / SF). */
export const Arm = { INF: 1, ARMOR: 2, IFV: 4, RECON: 8, FIRES: 16, LOGI: 32, AIRLIFT: 64, AIR: 128, SF: 256, AD: 512, MEDICAL: 1024 } as const;
export function synergy(a: number, b: number): number {
  if (a === b) return 0.3;
  let s = 0.35;
  if ((a & Arm.INF && b & (Arm.ARMOR | Arm.IFV)) || (b & Arm.INF && a & (Arm.ARMOR | Arm.IFV))) s += 0.45;
  if ((a | b) & Arm.RECON) s += 0.15;
  if ((a | b) & Arm.FIRES) s += 0.15;
  if ((a | b) & (Arm.LOGI | Arm.MEDICAL)) s += 0.1;
  return Math.min(1, s);
}

/**
 * Doctrinal archetype from live composition (counts across the battalion's squads and their vehicles).
 * Recomputed continuously: a HVY-ARM battalion that loses its tanks and absorbs rifle squads becomes MOT-RIF.
 */
export function classifyDoctrine(c: { infantry: number; tanks: number; ifv: number; recon: number; scouts: number; airlift: number; artillery: number; ad: number; air: number; logi: number; engineers: number; sfTeams: number; squads: number }): number {
  if (c.sfTeams >= 2 && c.sfTeams * 2 >= c.squads) return Doctrine.SPEC_OPS;
  if (c.air >= 2 && c.infantry === 0) return Doctrine.TAC_AIR;
  if (c.airlift > 0 && c.infantry > 0) return Doctrine.AIR_ASLT;
  if (c.tanks >= 2) return Doctrine.HVY_ARM;
  if (c.artillery + c.ad >= 2 && c.artillery + c.ad >= c.tanks + c.ifv) return Doctrine.ARTY_AD;
  if (c.recon + c.scouts >= 3 && c.recon + c.scouts >= c.infantry / 2) return Doctrine.MCN_RCN;
  if (c.logi + c.engineers >= Math.max(3, c.infantry * 0.6)) return Doctrine.LOG_ENG;
  return Doctrine.MOT_RIF;
}

/** Readiness telemetry, 0..100 each. */
export function readiness(aliveNow: number, aliveAtForm: number, moraleMean: number, compactness: number, ammoMean: number, vehHealthMean: number, out: Float32Array): Float32Array {
  out[0] = 100 * Math.min(1, aliveNow / Math.max(1, aliveAtForm));
  out[1] = 100 * Math.max(0, Math.min(1, 0.6 * moraleMean + 0.4 * compactness));
  out[2] = 100 * Math.max(0, Math.min(1, ammoMean));
  out[3] = 100 * Math.max(0, Math.min(1, vehHealthMean));
  return out;
}

/**
 * Strategic reserve importance (0..1): how much rides on the next minutes for a side. Our base exposed, our last
 * objectives threatened, or the decisive window when the enemy is down to its last ones (or its base is exposed).
 */
export function reserveImportance(ownFlags: number, theirFlags: number, ownExposed: boolean, enemyExposed: boolean, threatened: number, hqThreat: number): number {
  let i = 0.2;
  if (ownExposed) i = 1;
  else if (enemyExposed) i = Math.max(i, 0.9);
  // Down to our last objectives while they hold most of the map (not the empty opening, when nobody holds much).
  if (ownFlags <= 2 && theirFlags >= 5) i = Math.max(i, 0.85);
  if (theirFlags <= 1 && ownFlags >= 6) i = Math.max(i, 0.82);
  i = Math.max(i, Math.min(0.95, 0.25 + 0.12 * threatened + 0.5 * (Number.isFinite(hqThreat) ? hqThreat : 0)));
  return Math.min(1, i);
}

// ---------------------------------------------------------------- the manager


const A = Archetype;
/** A battalion whose commander was struck down is without orders for this long, and this much longer for each of its squads (s). */
const REORG_KILLED = 25, REORG_SQUAD = 5;
const RD = new Float32Array(4);

/**
 * Keeps the battalions of both sides (typed arrays, MM1 capacity) and ticks every 2.5 s off the hot loop. It owns
 * no squads: a squad's `battalionId` is a tag the commander and field operations read (mutual support, supply
 * priority, cohesion), and every join or split is a consequence of what the squads are doing.
 */
export class BattalionManager {
  readonly active = new Uint8Array(MAX_BATTALIONS);
  readonly team = new Int8Array(MAX_BATTALIONS).fill(-1);
  readonly doctrine = new Uint8Array(MAX_BATTALIONS);
  readonly squads = new Int16Array(MAX_BATTALIONS * MAX_BN_SQUADS).fill(-1);
  readonly nsq = new Uint8Array(MAX_BATTALIONS);
  /** Battalion commander: his squad and the soldier, and when the radio re-organisation after a succession ends. */
  readonly cmdSquad = new Int16Array(MAX_BATTALIONS).fill(-1);
  readonly cmdSoldier = new Int16Array(MAX_BATTALIONS).fill(-1);
  readonly reorgUntil = new Float32Array(MAX_BATTALIONS);
  readonly formedT = new Float32Array(MAX_BATTALIONS);
  readonly aliveAtForm = new Float32Array(MAX_BATTALIONS);
  readonly strengthPct = new Float32Array(MAX_BATTALIONS);
  readonly cohesionPct = new Float32Array(MAX_BATTALIONS);
  readonly supplyPct = new Float32Array(MAX_BATTALIONS);
  readonly armorReadinessPct = new Float32Array(MAX_BATTALIONS);
  readonly cohesionShock = new Float32Array(MAX_BATTALIONS);
  readonly cx = new Float32Array(MAX_BATTALIONS);
  readonly cz = new Float32Array(MAX_BATTALIONS);
  /** Cross-attached specialist sections (vehicle ids: engineer vehicle, ambulance) and until when. */
  readonly sections = new Int16Array(MAX_BATTALIONS * 3).fill(-1);
  readonly nextSupplyReq = new Float32Array(MAX_BATTALIONS);
  readonly nextRepairReq = new Float32Array(MAX_BATTALIONS);
  /** Per squad: battalion (-1 independent), its arms, position, and how long it has been cut off from its battalion. */
  readonly squadBn = new Int8Array(MAX_SQUADS).fill(-1);
  readonly arms = new Uint16Array(MAX_SQUADS);
  readonly sx = new Float32Array(MAX_SQUADS);
  readonly sz = new Float32Array(MAX_SQUADS);
  readonly salive = new Uint8Array(MAX_SQUADS);
  readonly isolatedT = new Float32Array(MAX_SQUADS);
  /** Seconds each pair of independent squads has kept a formation-grade affinity. */
  readonly pairT = new Float32Array(MAX_SQUADS * MAX_SQUADS);
  readonly names: string[] = new Array(MAX_BATTALIONS).fill('');
  readonly stats = { formed: 0, formedByDraft: 0, joined: 0, joinDeclined: 0, splinters: 0, amalgamated: 0, dissolved: 0, successions: 0, decapitated: 0, reclassified: 0, supplyRequests: 0, repairRequests: 0, sectionsAttached: 0 };
  readonly log: string[] = [];
  private readonly D = new Deliberation(Domain.COMMANDER);
  private readonly game: GameLike;
  private readonly sq: () => any[];
  private readonly moraleOf: (qid: number) => number;
  private readonly shake: (q: any, by: number) => void;
  private seq = [0, 0];

  constructor(game: GameLike, squads: () => any[], morale: (qid: number) => number, shake: (q: any, by: number) => void = () => {}) {
    this.game = game; this.sq = squads; this.moraleOf = morale; this.shake = shake;
  }

  private note(t: string): void { this.log.push(`${this.game.time.toFixed(0)}s ${t}`); if (this.log.length > 80) this.log.shift(); }

  activeOn(team: number): number { let n = 0; for (let b = 0; b < MAX_BATTALIONS; b++) if (this.active[b] && this.team[b] === team) n++; return n; }

  /** Force bits and position of a squad (crews: the vehicles they man). */
  private readSquad(q: any): void {
    const g = this.game, i = q.id;
    let x = 0, z = 0, n = 0, bits = 0, scouts = 0, mortar = 0, eng = 0;
    for (let k = 0; k < q.count; k++) {
      const s: any = g.soldiers[q.members[k]];
      if (!s.alive) continue;
      x += s.pos.x; z += s.pos.z; n++;
      if (s.role === 6 || s.role === 12) scouts++;
      if (s.role === 11) mortar++;
      if (s.role === 3 || s.role === 4 || s.role === 5) eng++;
      const v = s.vehicle;
      if (v) bits |= this.vehicleArm(v.def.type);
    }
    if (q.kind === 0) bits |= Arm.INF;
    if (q.sf >= 0 && q.sfName) bits |= Arm.SF;
    if (scouts >= 2) bits |= Arm.RECON;
    if (mortar >= 1) bits |= Arm.FIRES;
    if (eng >= 3) bits |= Arm.LOGI;
    const vid = q.vehicle >= 0 ? q.vehicle : q.transport;
    if (vid >= 0 && g.vehicles.list[vid]) bits |= this.vehicleArm(g.vehicles.list[vid].def.type);
    this.arms[i] = bits; this.salive[i] = n;
    if (n) { this.sx[i] = x / n; this.sz[i] = z / n; }
  }

  private vehicleArm(type: string): number {
    switch (ARCHETYPE_OF[type]) {
      case A.MBT: case A.HT: return Arm.ARMOR;
      case A.IFV: case A.APC: return type === 'tigr' ? Arm.RECON : Arm.IFV;
      case A.LT: return Arm.RECON;
      case A.TRANSPORT_HELI: case A.TRANSPORT_PLANE: return Arm.AIRLIFT;
      case A.ATTACK_HELI: case A.STRIKE_JET: case A.FIGHTER: return Arm.AIR;
      case A.MLRS: case A.HOWITZER: return Arm.FIRES;
      case A.SAM: case A.SPAAG: return Arm.AD;
      case A.SUPPLY: case A.TRUCK: return Arm.LOGI;
      case A.MEDEVAC: return Arm.MEDICAL;
      default: return 0;
    }
  }

  private objectiveKey(q: any): number {
    if (q.opId >= 0) return 1000 + q.opId;
    if (q.garrison >= 0) return 100 + q.garrison;
    const flags = this.game.capture.flags;
    return q.objective ? flags.indexOf(q.objective) : -1;
  }

  private eligibleSquad(q: any): boolean {
    // Strategic reserves are not battalion material until committed; prisoners' squads, empty squads neither.
    return q && q.id < MAX_SQUADS && q.alive > 0 && !q.reserveHeld && this.salive[q.id] > 0;
  }

  affinityOf(a: any, b: any): number {
    const d = Math.hypot(this.sx[a.id] - this.sx[b.id], this.sz[a.id] - this.sz[b.id]);
    const ka = this.objectiveKey(a), kb = this.objectiveKey(b);
    const sameObj = ka >= 0 && ka === kb;
    let near = false;
    if (!sameObj && a.objective && b.objective) near = Math.hypot(a.objective.x - b.objective.x, a.objective.z - b.objective.z) < 200;
    const T = this.game.map.terrain;
    const road = T.roadAt(this.sx[a.id], this.sz[a.id]) > 0.3 && T.roadAt(this.sx[b.id], this.sz[b.id]) > 0.3 && Math.abs((a.heading || 0) - (b.heading || 0)) < 0.6;
    const staged = a.stagedFor >= 0 && a.stagedFor === b.stagedFor;
    const trust = 0.5 * (this.moraleOf(a.id) + this.moraleOf(b.id)) * (a.cT && b.cT ? 1 : 0.8);
    return squadAffinity(d, road, staged, sameObj, near, synergy(this.arms[a.id], this.arms[b.id]), trust);
  }

  /** Commander drafted squads into one multi-squad operation at an assembly zone: they form a battalion at once. */
  draft(team: number, ids: number[], why: string): number {
    const sqs = this.sq();
    const free = ids.filter((id) => sqs[id] && this.squadBn[id] < 0 && this.eligibleSquad(sqs[id]));
    if (free.length < 2) return -1;
    const b = this.form(team, free.slice(0, MAX_BN_SQUADS), `drafted for ${why}`);
    if (b >= 0) this.stats.formedByDraft++;
    return b;
  }

  private form(team: number, ids: number[], why: string): number {
    if (this.activeOn(team) >= ACTIVE_BATTALIONS_PER_SIDE) return -1;
    let b = -1;
    for (let i = 0; i < MAX_BATTALIONS; i++) if (!this.active[i]) { b = i; break; }
    if (b < 0) return -1;
    this.active[b] = 1; this.team[b] = team; this.nsq[b] = 0; this.formedT[b] = this.game.time; this.cohesionShock[b] = 0;
    for (let k = 0; k < MAX_BN_SQUADS; k++) this.squads[b * MAX_BN_SQUADS + k] = -1;
    for (let k = 0; k < 3; k++) this.sections[b * 3 + k] = -1;
    let alive = 0;
    for (const id of ids) { this.add(b, id); alive += this.salive[id]; }
    this.aliveAtForm[b] = Math.max(1, alive);
    this.seq[team]++;
    this.elect(b, false);
    this.reclassify(b);
    this.names[b] = `${team ? 'T' : 'P'}-${this.seq[team]} ${DOCTRINE_NAMES[this.doctrine[b]]}`;
    this.stats.formed++;
    this.note(`${this.names[b]} battalion formed from squads ${ids.join(', ')} (${why}); commander ${this.cmdName(b)}`);
    return b;
  }

  private add(b: number, id: number): boolean {
    const n = this.nsq[b];
    if (n >= MAX_BN_SQUADS) return false;
    this.squads[b * MAX_BN_SQUADS + n] = id; this.nsq[b] = n + 1;
    this.squadBn[id] = b; this.isolatedT[id] = 0;
    const q = this.sq()[id]; if (q) q.battalionId = b;
    return true;
  }

  private remove(b: number, id: number): void {
    const base = b * MAX_BN_SQUADS, n = this.nsq[b];
    for (let k = 0; k < n; k++) if (this.squads[base + k] === id) {
      this.squads[base + k] = this.squads[base + n - 1]; this.squads[base + n - 1] = -1; this.nsq[b] = n - 1; break;
    }
    if (this.squadBn[id] === b) this.squadBn[id] = -1;
    const q = this.sq()[id]; if (q) q.battalionId = -1;
  }

  private cmdName(b: number): string {
    const s: any = this.cmdSoldier[b] >= 0 ? this.game.soldiers[this.cmdSoldier[b]] : null;
    return s ? `${this.nsq[b] >= 3 ? 'Lt. Col.' : 'Maj.'} (${s.callsign} ${s.id})` : 'none';
  }

  /**
   * Its commander was killed, or lies wounded (most are hit that way first and die of it). Until his successor has the squads on the net again (the longer the more of them there are)
   * they start no attack and go on with none (commander.ts setOrder), join no operation and call for no fires; and the men who
   * were near him are shaken.
   */
  private decapitate(b: number, time: number): void {
    const g = this.game, sqs = this.sq(), until = time + REORG_KILLED + REORG_SQUAD * this.nsq[b], dead: any = g.soldiers[this.cmdSoldier[b]];
    this.reorgUntil[b] = until;
    this.cohesionShock[b] = Math.min(40, this.cohesionShock[b] + 25);
    for (let k = 0; k < this.nsq[b]; k++) {
      const q = sqs[this.squads[b * MAX_BN_SQUADS + k]];
      if (!q) continue;
      q.reorgUntil = until;
      const near = Math.hypot(this.sx[q.id] - dead.pos.x, this.sz[q.id] - dead.pos.z);
      if (near < 250) this.shake(q, 0.25 * (1 - near / 500));
    }
    this.stats.decapitated++;
    this.note(`${this.names[b]}: commander ${dead.callsign} ${dead.id} struck down; ${this.nsq[b]} squads without orders for ${(until - time).toFixed(0)} s`);
  }

  /** Highest-ranking surviving squad leader: kills, survival and seniority; succession costs a radio re-org. */
  private elect(b: number, succession: boolean): void {
    const g = this.game, sqs = this.sq();
    let best = -1, bq = -1, bs = -1;
    for (let k = 0; k < this.nsq[b]; k++) {
      const q = sqs[this.squads[b * MAX_BN_SQUADS + k]];
      if (!q || q.leader < 0) continue;
      const s: any = g.soldiers[q.leader];
      if (!s.alive || s.pow || s.downed || s.vehicle && s.vehicle.def.medical) continue;
      const score = (s.kills || 0) * 2 + (q.kind === 0 ? 3 : 0) + hash01(s.id, 77);
      if (score > bs) { bs = score; best = s.id; bq = q.id; }
    }
    const was = this.cmdSoldier[b];
    this.cmdSoldier[b] = best; this.cmdSquad[b] = bq;
    if (succession && best >= 0 && best !== was) {
      this.stats.successions++;
      this.reorgUntil[b] = Math.max(this.reorgUntil[b], g.time + 4 + 4 * hash01(b, Math.floor(g.time)));
      this.cohesionShock[b] = Math.min(30, this.cohesionShock[b] + 10);
      this.note(`${this.names[b]}: commander lost; ${this.cmdName(b)} takes command after a radio re-org`);
    }
  }

  private reclassify(b: number): void {
    const g = this.game, sqs = this.sq(), list = g.vehicles.list;
    const c = { infantry: 0, tanks: 0, ifv: 0, recon: 0, scouts: 0, airlift: 0, artillery: 0, ad: 0, air: 0, logi: 0, engineers: 0, sfTeams: 0, squads: this.nsq[b] };
    for (let k = 0; k < this.nsq[b]; k++) {
      const q = sqs[this.squads[b * MAX_BN_SQUADS + k]];
      if (!q) continue;
      const a = this.arms[q.id];
      if (a & Arm.INF) c.infantry++;
      if (a & Arm.SF) c.sfTeams++;
      if (a & Arm.RECON) c.scouts += 2;
      if (a & Arm.LOGI) c.engineers++;
      for (let m = 0; m < q.count; m++) {
        const s: any = g.soldiers[q.members[m]];
        if (!s.alive || !s.vehicle || s.seat !== 0) continue;
        const arch = ARCHETYPE_OF[s.vehicle.def.type];
        if (arch === A.MBT || arch === A.HT) c.tanks++; else if (arch === A.IFV || arch === A.APC) c.ifv++; else if (arch === A.LT) c.recon++;
        else if (arch === A.TRANSPORT_HELI || arch === A.TRANSPORT_PLANE) c.airlift++; else if (arch === A.MLRS || arch === A.HOWITZER) c.artillery++;
        else if (arch === A.SAM || arch === A.SPAAG) c.ad++; else if (arch === A.ATTACK_HELI || arch === A.STRIKE_JET || arch === A.FIGHTER) c.air++;
        else if (arch === A.SUPPLY || arch === A.TRUCK || arch === A.MEDEVAC) c.logi++;
      }
      const vid = q.vehicle >= 0 ? q.vehicle : q.transport;
      if (q.kind === 0 && vid >= 0 && list[vid]) { const arch = ARCHETYPE_OF[list[vid].def.type]; if (arch === A.TRANSPORT_HELI || arch === A.TRANSPORT_PLANE) c.airlift++; }
    }
    const d = classifyDoctrine(c);
    if (this.active[b] && this.names[b] && d !== this.doctrine[b]) {
      this.stats.reclassified++;
      this.note(`${this.names[b]} now fights as ${DOCTRINE_NAMES[d]} (${c.tanks} tanks, ${c.ifv} IFV/APC, ${c.infantry} rifle squads, ${c.airlift} airlift)`);
      this.names[b] = this.names[b].replace(/ [A-Z-]+$/, ` ${DOCTRINE_NAMES[d]}`);
    }
    this.doctrine[b] = d;
  }

  /** Every 2.5 s. */
  tick(time: number, radio: any): void {
    const g = this.game, sqs = this.sq();
    for (let qI = 0, qs = sqs; qI < qs.length; qI++) { const q = qs[qI]; if (q && q.id < MAX_SQUADS) this.readSquad(q); }
    // Existing battalions: membership, splinters, telemetry, succession, absorption, amalgamation.
    for (let b = 0; b < MAX_BATTALIONS; b++) {
      if (!this.active[b]) continue;
      const base = b * MAX_BN_SQUADS;
      for (let k = this.nsq[b] - 1; k >= 0; k--) { const id = this.squads[base + k], q = sqs[id]; if (!q || !this.eligibleSquad(q)) this.remove(b, id); }
      if (this.nsq[b] === 0) { this.dissolve(b, 'no squads left'); continue; }
      let x = 0, z = 0, w = 0, alive = 0, morale = 0, ammo = 0, spread = 0;
      for (let k = 0; k < this.nsq[b]; k++) { const id = this.squads[base + k], n = this.salive[id]; x += this.sx[id] * n; z += this.sz[id] * n; w += n; }
      this.cx[b] = x / Math.max(1, w); this.cz[b] = z / Math.max(1, w);
      // Splinter: cut off > 350 m from the rest with the enemy between, for 30 s.
      for (let k = this.nsq[b] - 1; k >= 0; k--) {
        const id = this.squads[base + k], d = Math.hypot(this.sx[id] - this.cx[b], this.sz[id] - this.cz[b]);
        const B = (g as any).ai && (g as any).ai.board;
        const between = B ? B.strengthNear(this.team[b], (this.sx[id] + this.cx[b]) / 2, (this.sz[id] + this.cz[b]) / 2, 150, time, 30) : 0;
        if (d > SPLINTER_DIST && between >= 2) this.isolatedT[id] += 2.5; else this.isolatedT[id] = 0;
        if (this.isolatedT[id] > SPLINTER_HOLD && this.nsq[b] > 1) { this.remove(b, id); this.stats.splinters++; this.note(`${this.names[b]}: squad ${id} cut off ${d.toFixed(0)} m away behind enemy ground — fights on independently`); }
      }
      for (let k = 0; k < this.nsq[b]; k++) {
        const id = this.squads[base + k], q = sqs[id];
        alive += this.salive[id]; morale += this.moraleOf(id) * this.salive[id]; ammo += (q.ammoAvg ?? 1) * this.salive[id];
        spread += Math.hypot(this.sx[id] - this.cx[b], this.sz[id] - this.cz[b]);
      }
      let vh = 0, vn = 0;
      for (let vI = 0, vs = g.vehicles.list; vI < vs.length; vI++) { const v = vs[vI];
        if (!v.alive || !v.occupied || v.team !== this.team[b] || v.isAircraft) continue;
        const d0 = v.driver as any;
        if (!d0 || !d0.squad || this.squadBn[d0.squad.id] !== b) continue;
        vh += v.health / v.def.health; vn++;
      }
      readiness(alive, this.aliveAtForm[b], morale / Math.max(1, alive), Math.max(0, 1 - spread / Math.max(1, this.nsq[b]) / 250), ammo / Math.max(1, alive), vn ? vh / vn : 1, RD);
      this.cohesionShock[b] = Math.max(0, this.cohesionShock[b] - 0.5);
      this.strengthPct[b] = RD[0]; this.cohesionPct[b] = Math.max(0, RD[1] - this.cohesionShock[b]); this.supplyPct[b] = RD[2]; this.armorReadinessPct[b] = vn ? RD[3] : 100;
      // Command succession.
      const c: any = this.cmdSoldier[b] >= 0 ? g.soldiers[this.cmdSoldier[b]] : null;
      if (!c || !c.alive || c.pow || c.downed || (c.vehicle && c.vehicle.def.medical)) { if (c && (!c.alive || c.downed)) this.decapitate(b, time); this.elect(b, true); }
      this.reclassify(b);
      // Telemetry thresholds file routine duties with logistics (radio tickets, no theater slot).
      if (radio && this.supplyPct[b] < 45 && time > this.nextSupplyReq[b]) {
        this.nextSupplyReq[b] = time + 60;
        if (radio.publish(RadioType.LOGISTICS_REQUEST, this.team[b], this.cmdSoldier[b], this.cmdSquad[b], this.cx[b], 0, this.cz[b], -1, 2, time, Logistics.AMMO)) this.stats.supplyRequests++;
        const net = (g as any).ai && (g as any).ai.groundNet; if (net) net.send(net.T.RESUPPLY_REQ, this.team[b], this.cmdSoldier[b], b, this.cx[b], this.cz[b], 2, time);
      }
      if (radio && this.armorReadinessPct[b] < 50 && time > this.nextRepairReq[b]) {
        this.nextRepairReq[b] = time + 75;
        if (radio.publish(RadioType.LOGISTICS_REQUEST, this.team[b], this.cmdSoldier[b], this.cmdSquad[b], this.cx[b], 0, this.cz[b], -1, 2, time, Logistics.REPAIR)) this.stats.repairRequests++;
      }
      // Amalgamation / dissolution below 25 % strength or down to one depleted squad.
      if (this.strengthPct[b] < 25 || (this.nsq[b] <= 1 && this.salive[this.squads[base]] <= 3)) this.amalgamate(b);
    }
    // Absorption: independent squads in a battalion's 140 m bubble weigh joining (Q1–Q6).
    for (let qI2 = 0, qList = sqs; qI2 < qList.length; qI2++) { const q = qList[qI2];
      if (!q || q.id >= MAX_SQUADS || this.squadBn[q.id] >= 0 || !this.eligibleSquad(q) || (this.arms[q.id] & Arm.SF)) continue;
      for (let b = 0; b < MAX_BATTALIONS; b++) {
        if (!this.active[b] || this.team[b] !== q.team || this.nsq[b] >= MAX_BN_SQUADS) continue;
        const d = Math.hypot(this.sx[q.id] - this.cx[b], this.sz[q.id] - this.cz[b]);
        if (d > BUBBLE) continue;
        // Q1 a shared fight · Q2 not already on its own operation elsewhere · Q3 mutual fire support worth more than
        // independent flanking · Q4 the battalion still has fight in it · Q5 room in it.
        let aff = 0;
        for (let k = 0; k < this.nsq[b]; k++) aff = Math.max(aff, this.affinityOf(q, sqs[this.squads[b * MAX_BN_SQUADS + k]]));
        const D = this.D.begin(q.id + 11000, time, 0.5, q.suppressionAvg || 0);
        D.propose(0, aff); D.next();
        if (D.check(aff > 0.45, q.opId < 0 || this.anyInOp(b, q.opId), 0.4 + aff * 0.6, this.strengthPct[b] > 30, true) !== 0) { D.none(); this.stats.joinDeclined++; continue; }
        D.choose(0);
        this.add(b, q.id); this.stats.joined++;
        this.note(`${this.names[b]}: squad ${q.id} joins its fight (affinity ${aff.toFixed(2)}, ${d.toFixed(0)} m)`);
        break;
      }
    }
    // Coalescence: independent pairs holding a formation-grade affinity for 12 s.
    const list: number[] = [];
    for (let qI3 = 0, qAll = sqs; qI3 < qAll.length; qI3++) { const q = qAll[qI3]; if (q && q.id < MAX_SQUADS && this.squadBn[q.id] < 0 && this.eligibleSquad(q) && !(this.arms[q.id] & Arm.SF)) list.push(q.id); }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = sqs[list[i]], b2 = sqs[list[j]], k = list[i] * MAX_SQUADS + list[j];
      if (a.team !== b2.team || this.squadBn[a.id] >= 0 || this.squadBn[b2.id] >= 0) { this.pairT[k] = 0; continue; }
      const aff = this.affinityOf(a, b2);
      this.pairT[k] = aff >= FORM_AFFINITY ? this.pairT[k] + 2.5 : 0;
      if (this.pairT[k] >= FORM_HOLD && this.activeOn(a.team) < ACTIVE_BATTALIONS_PER_SIDE) {
        const ids = [a.id, b2.id];
        for (let idI = 0, idList = list; idI < idList.length; idI++) { const id = idList[idI]; if (ids.length < MAX_BN_SQUADS && id !== a.id && id !== b2.id && sqs[id].team === a.team && this.squadBn[id] < 0 && this.affinityOf(a, sqs[id]) >= FORM_AFFINITY) ids.push(id); }
        this.form(a.team, ids, `fought together for ${this.pairT[k].toFixed(0)} s (affinity ${aff.toFixed(2)})`);
        this.pairT[k] = 0;
      }
    }
  }

  private anyInOp(b: number, opId: number): boolean {
    const sqs = this.sq();
    for (let k = 0; k < this.nsq[b]; k++) if (sqs[this.squads[b * MAX_BN_SQUADS + k]].opId === opId) return true;
    return false;
  }

  /** Survivors merge into the nearest friendly battalion with room (within 400 m), else the battalion dissolves. */
  private amalgamate(b: number): void {
    let best = -1, bd = 400;
    for (let o = 0; o < MAX_BATTALIONS; o++) {
      if (o === b || !this.active[o] || this.team[o] !== this.team[b] || this.nsq[o] + this.nsq[b] > MAX_BN_SQUADS) continue;
      const d = Math.hypot(this.cx[o] - this.cx[b], this.cz[o] - this.cz[b]);
      if (d < bd) { bd = d; best = o; }
    }
    if (best >= 0) {
      const ids: number[] = [];
      for (let k = 0; k < this.nsq[b]; k++) ids.push(this.squads[b * MAX_BN_SQUADS + k]);
      for (const id of ids) { this.remove(b, id); this.add(best, id); }
      this.aliveAtForm[best] += 0;
      this.stats.amalgamated++;
      this.note(`${this.names[b]} (strength ${this.strengthPct[b].toFixed(0)} %) amalgamated into ${this.names[best]}`);
      this.active[b] = 0; this.team[b] = -1;
      return;
    }
    this.dissolve(b, `strength ${this.strengthPct[b].toFixed(0)} %`);
  }

  private dissolve(b: number, why: string): void {
    for (let k = this.nsq[b] - 1; k >= 0; k--) this.remove(b, this.squads[b * MAX_BN_SQUADS + k]);
    this.stats.dissolved++;
    this.note(`${this.names[b]} dissolved (${why}); its slot is free`);
    this.active[b] = 0; this.team[b] = -1;
  }

  /** Cross-attaches a specialist section (vehicle id) to a battalion for an operation. */
  attach(b: number, vehicle: number): boolean {
    for (let k = 0; k < 3; k++) if (this.sections[b * 3 + k] === vehicle) return true;
    for (let k = 0; k < 3; k++) if (this.sections[b * 3 + k] < 0) { this.sections[b * 3 + k] = vehicle; this.stats.sectionsAttached++; return true; }
    return false;
  }
  detachAll(b: number): void { for (let k = 0; k < 3; k++) this.sections[b * 3 + k] = -1; }
  /** Battalion a vehicle is attached to (-1). */
  sectionOf(vehicle: number): number { for (let i = 0; i < MAX_BATTALIONS * 3; i++) if (this.sections[i] === vehicle && this.active[(i / 3) | 0]) return (i / 3) | 0; return -1; }

  summary(): any {
    const out: any[] = [];
    for (let b = 0; b < MAX_BATTALIONS; b++) {
      if (!this.active[b]) continue;
      const ids: number[] = [];
      for (let k = 0; k < this.nsq[b]; k++) ids.push(this.squads[b * MAX_BN_SQUADS + k]);
      out.push({ name: this.names[b], squads: ids, cmd: this.cmdName(b), strength: +this.strengthPct[b].toFixed(0), cohesion: +this.cohesionPct[b].toFixed(0), supply: +this.supplyPct[b].toFixed(0), armor: +this.armorReadinessPct[b].toFixed(0) });
    }
    return { active: out, stats: this.stats, log: this.log.slice(-10) };
  }
}
