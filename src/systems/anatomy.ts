/**
 * M2-3 Anatomy: per-soldier physiology behind the hit-points (SoA, 1,000 slots, no per-frame allocation).
 *
 * Every hit is resolved to an anatomical zone from where the round struck the body (soldier-local height and side):
 *   HEAD_BRAIN, THORAX_CARDIOPULMONARY, ABDOMEN, LIMB_ARTERIAL_L/R, LIMB_SKELETAL_L/R
 * against the soldier's armour (helmet class on the head, plate class on the thorax: role kit, PMC carriers,
 * stripped prisoners have none). It tracks bloodVolume (0–100 %), bleedRate (%/s), shockLevel (0–1), airwayPatency
 * (0–1) and mobilityPenalty (0–1):
 *  - leg wounds: a limp (skeletal / arterial, one leg) or a crawl (both, or a shattered femur) — movement speed;
 *  - arm wounds: more recoil sway (recoil-solver armSway) and slower handling;
 *  - thorax: plate stops it (class ≥ the round's) or it is organ trauma (airway falls: tension pneumothorax);
 *  - arterial limbs bleed fast until a tourniquet goes on; thorax / abdomen bleed until a haemostatic dressing.
 * The existing two-tier medical system (medical.js) is the treatment side: its Tier-1 field care calls treat() —
 * tourniquets, haemostatic dressings, airway management — and Tier-2 (ambulance / Medical Tent / SF medic) adds a
 * transfusion; its 12 s CPR window covers cardiac arrest. Critical patients (bloodVolume < 45 % or organ trauma)
 * are flagged for the ambulance (ZSA-T Linza / PiM997A3) or the Medical Tent through medical.medicCall, and
 * reported as LOG / COM telemetry.
 */
import { POSE_CAPACITY } from '../entities/soldier-skeleton.ts';
import { Role, SKIN_SNIPER, SKIN_AIRCREW } from '../ai/roles.ts';

const N = POSE_CAPACITY;
export const Zone = {
  HEAD_BRAIN: 0, THORAX_CARDIOPULMONARY: 1, ABDOMEN: 2, LIMB_ARTERIAL_L: 3, LIMB_ARTERIAL_R: 4, LIMB_SKELETAL_L: 5, LIMB_SKELETAL_R: 6,
} as const;
export const ZONE_NAMES = ['HEAD_BRAIN', 'THORAX_CARDIOPULMONARY', 'ABDOMEN', 'LIMB_ARTERIAL_L', 'LIMB_ARTERIAL_R', 'LIMB_SKELETAL_L', 'LIMB_SKELETAL_R'] as const;
/** Wound bits per soldier. */
export const Wound = {
  LEG_L: 1, LEG_R: 2, ARM_L: 4, ARM_R: 8, ART_LEG_L: 16, ART_LEG_R: 32, ART_ARM_L: 64, ART_ARM_R: 128,
  THORAX: 256, ABDOMEN: 512, HEAD: 1024, TQ: 2048, DRESSED: 4096, AIRWAY_MANAGED: 8192, CRITICAL: 16384,
} as const;
/** Bleed rates (% blood volume per second). */
const BLEED = { ARTERIAL: 1.6, THORAX: 0.7, ABDOMEN: 0.5, SKELETAL: 0.12, HEAD: 0.25 } as const;
/** Volume (%) below which the soldier is critical, goes unconscious, and arrests. */
export const CRITICAL_BLOOD = 45, UNCONSCIOUS_BLOOD = 30, ARREST_BLOOD = 18;

/** Ballistic class of a round from its damage (1 pistol / SMG … 4 full-power rifle / MG, 5 heavy). */
export function roundClass(damage: number): number { return damage < 22 ? 1 : damage < 30 ? 2 : damage < 45 ? 3 : damage < 80 ? 4 : 5; }

export class Anatomy {
  readonly bloodVolume = new Float32Array(N).fill(100);
  readonly bleedRate = new Float32Array(N);
  readonly shockLevel = new Float32Array(N);
  readonly airwayPatency = new Float32Array(N).fill(1);
  readonly mobilityPenalty = new Float32Array(N);
  readonly wounds = new Uint16Array(N);
  /** Armour: helmet class (0–3) and plate class (0–4). */
  readonly helmet = new Uint8Array(N);
  readonly plate = new Uint8Array(N);
  /** Last zone hit (-1 none) and when the critical telemetry was last sent. */
  readonly lastZone = new Int8Array(N).fill(-1);
  readonly reportAt = new Float32Array(N);
  stats = { hits: [0, 0, 0, 0, 0, 0, 0], helmetStops: 0, plateStops: 0, tourniquets: 0, dressings: 0, airways: 0, transfusions: 0, criticals: 0, bledOut: 0, crawlers: 0, limpers: 0, selfAid: 0 };
  private acc = 0;

  private readonly game: any;
  constructor(game: any) { this.game = game; }

  reset(): void {
    this.bloodVolume.fill(100); this.bleedRate.fill(0); this.shockLevel.fill(0); this.airwayPatency.fill(1);
    this.mobilityPenalty.fill(0); this.wounds.fill(0); this.lastZone.fill(-1); this.reportAt.fill(0);
  }

  /** Fresh body on (re)spawn: full blood, armour from the kit. */
  spawn(s: any): void {
    const i = s.id;
    if (i < 0 || i >= N) return;
    this.bloodVolume[i] = 100; this.bleedRate[i] = 0; this.shockLevel[i] = 0; this.airwayPatency[i] = 1;
    this.mobilityPenalty[i] = 0; this.wounds[i] = 0; this.lastZone[i] = -1;
    this.armour(s);
    s.mobility = 1; s.crawl = false;
    const R = this.game.recoil;
    if (R) R.armSway[i] = 1;
  }

  /** Armour classes from the soldier's kit (helmeted roles, plate carriers; prisoners stripped of both). */
  armour(s: any): void {
    const i = s.id;
    if (s.stripped) { this.helmet[i] = 0; this.plate[i] = 0; return; }
    const heavy = s.role === Role.SHOCK || s.role === Role.BREACHER || s.role === Role.ENGINEER;
    const pmc = s.pmc >= 0 && (s.pmcKit & 1);
    // Soft caps, boonies, ghillie hoods, tanker / flight helmets: no ballistic helmet.
    const soft = s.role === Role.SAPPER || s.role === Role.MECHANIC || s.role === Role.SCOUT || s.role === Role.MARKSMAN || s.role === Role.OPERATOR || s.skin === SKIN_SNIPER || s.skin === SKIN_AIRCREW || s.skin === 16;
    this.helmet[i] = soft ? 0 : heavy ? 3 : 2;
    this.plate[i] = heavy || pmc ? 4 : s.role === Role.OPERATOR || s.skin === SKIN_AIRCREW ? 1 : 3;
  }

  /**
   * Resolves the anatomical zone of a hit on soldier s at world point (hx, hy, hz). `head` is the combat hit-sphere
   * verdict (kept authoritative for the head). Returns the zone.
   */
  /** Whether the last zoneOf limb verdict was an arm (above the hip) rather than a leg. */
  armHit = false;

  zoneOf(s: any, hx: number, hy: number, hz: number, head: boolean): number {
    this.armHit = false;
    if (head) return Zone.HEAD_BRAIN;
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    const dx = hx - s.pos.x, dz = hz - s.pos.z;
    const lx = dx * c - dz * sn; // + the soldier's left
    const prone = s.stance === 2 || s.downed;
    const h = prone ? 0.9 + (dx * sn + dz * c) * 0.6 : hy - s.pos.y; // prone: along the body instead of up it
    const left = lx > 0, k = (this.game.time * 7.13 + s.id) % 1; // deterministic-per-moment artery roll
    if (h < 0.85) return k < 0.3 ? (left ? Zone.LIMB_ARTERIAL_L : Zone.LIMB_ARTERIAL_R) : left ? Zone.LIMB_SKELETAL_L : Zone.LIMB_SKELETAL_R;
    if (Math.abs(lx) > 0.21 && h > 1.0) this.armHit = true;
    if (this.armHit) return k < 0.25 ? (left ? Zone.LIMB_ARTERIAL_L : Zone.LIMB_ARTERIAL_R) : left ? Zone.LIMB_SKELETAL_L : Zone.LIMB_SKELETAL_R;
    return h < 1.12 ? Zone.ABDOMEN : Zone.THORAX_CARDIOPULMONARY;
  }

  /**
   * A round of `damage` hit soldier s in `zone`. Applies armour, wounds, bleeding, airway and mobility; returns the
   * damage multiplier for the hit-points (armour stops reduce it; a femoral / organ hit raises it a little).
   * `arm` tells limb hits above the hip (arms) from legs.
   */
  hit(s: any, zone: number, damage: number, arm: boolean): number {
    const i = s.id;
    if (i < 0 || i >= N) return 1;
    this.lastZone[i] = zone; this.stats.hits[zone]++;
    const rc = roundClass(damage);
    let mul = 1, w = this.wounds[i];
    switch (zone) {
      case Zone.HEAD_BRAIN:
        if (this.helmet[i] >= rc || (this.helmet[i] > 0 && rc <= 3 && ((i + this.game.time * 13) % 1) < 0.35)) { this.stats.helmetStops++; return 0.25; }
        w |= Wound.HEAD; this.bleedRate[i] += BLEED.HEAD; this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.5);
        break;
      case Zone.THORAX_CARDIOPULMONARY:
        if (this.plate[i] >= rc) { this.stats.plateStops++; this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.1); return 0.3; }
        w |= Wound.THORAX; this.bleedRate[i] += BLEED.THORAX; mul = 1.15;
        this.airwayPatency[i] = Math.max(0, this.airwayPatency[i] - 0.45);
        this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.3);
        break;
      case Zone.ABDOMEN:
        if (this.plate[i] >= rc + 1) { this.stats.plateStops++; return 0.45; } // the plate's lower edge covers less
        w |= Wound.ABDOMEN; this.bleedRate[i] += BLEED.ABDOMEN; this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.25);
        break;
      case Zone.LIMB_ARTERIAL_L: case Zone.LIMB_ARTERIAL_R: {
        const L = zone === Zone.LIMB_ARTERIAL_L;
        w |= arm ? (L ? Wound.ART_ARM_L | Wound.ARM_L : Wound.ART_ARM_R | Wound.ARM_R) : (L ? Wound.ART_LEG_L | Wound.LEG_L : Wound.ART_LEG_R | Wound.LEG_R);
        w &= ~Wound.TQ;
        this.bleedRate[i] += BLEED.ARTERIAL; mul = 0.8; this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.2);
        break;
      }
      default: {
        const L = zone === Zone.LIMB_SKELETAL_L;
        w |= arm ? (L ? Wound.ARM_L : Wound.ARM_R) : (L ? Wound.LEG_L : Wound.LEG_R);
        this.bleedRate[i] += BLEED.SKELETAL; mul = 0.7;
      }
    }
    this.wounds[i] = w;
    this.derive(s);
    return mul;
  }

  /** Mobility and recoil sway from the wound bits. */
  derive(s: any): void {
    const i = s.id, w = this.wounds[i];
    const legs = ((w & Wound.LEG_L) ? 1 : 0) + ((w & Wound.LEG_R) ? 1 : 0);
    const shock = this.shockLevel[i], blood = this.bloodVolume[i];
    // One leg: a limp (×0.55 speed); both legs: a crawl. Blood loss and shock slow everyone.
    let mob = legs >= 2 ? 0.85 : legs === 1 ? 0.45 : 0;
    mob = Math.max(mob, (1 - blood / 100) * 0.6, shock * 0.3);
    this.mobilityPenalty[i] = Math.min(1, mob);
    const arms = ((w & Wound.ARM_L) ? 1 : 0) + ((w & Wound.ARM_R) ? 1 : 0);
    const R = this.game.recoil;
    if (R) R.armSway[i] = 1 + arms * 0.9 + shock * 0.4;
    s.mobility = 1 - this.mobilityPenalty[i] * 0.9;
    s.crawl = this.mobilityPenalty[i] >= 0.8;
  }

  /** Movement speed multiplier (soldier controllers). */
  speedMul(i: number): number { return i >= 0 && i < N ? 1 - this.mobilityPenalty[i] * 0.9 : 1; }
  /** Both legs out: the soldier can only crawl. */
  crawling(i: number): boolean { return i >= 0 && i < N && this.mobilityPenalty[i] >= 0.8; }
  critical(i: number): boolean { return i >= 0 && i < N && (this.bloodVolume[i] < CRITICAL_BLOOD || (this.wounds[i] & (Wound.THORAX | Wound.ABDOMEN | Wound.HEAD)) !== 0 && this.bleedRate[i] > 0); }

  /**
   * Medic treatment (medical.healCap): Tier 1 — tourniquets on arterial limbs, haemostatic dressings on the trunk,
   * airway management (needle decompression / NPA); Tier 2 adds a transfusion. Returns true if anything was done.
   */
  treat(patient: any, tier2: boolean): boolean {
    const i = patient.id;
    if (i < 0 || i >= N) return false;
    let w = this.wounds[i], did = false;
    const art = Wound.ART_LEG_L | Wound.ART_LEG_R | Wound.ART_ARM_L | Wound.ART_ARM_R;
    if ((w & art) && !(w & Wound.TQ)) { w |= Wound.TQ; did = true; this.stats.tourniquets++; }
    if ((w & (Wound.THORAX | Wound.ABDOMEN | Wound.HEAD)) && !(w & Wound.DRESSED)) { w |= Wound.DRESSED; did = true; this.stats.dressings++; }
    if (this.airwayPatency[i] < 0.8 && !(w & Wound.AIRWAY_MANAGED)) { w |= Wound.AIRWAY_MANAGED; this.airwayPatency[i] = 0.9; did = true; this.stats.airways++; }
    this.wounds[i] = w;
    this.recomputeBleed(i);
    if (tier2 && this.bloodVolume[i] < 80) { this.bloodVolume[i] = Math.min(90, this.bloodVolume[i] + 35); this.stats.transfusions++; did = true; }
    if (tier2) { this.shockLevel[i] *= 0.3; this.wounds[i] &= ~Wound.CRITICAL; }
    this.derive(patient);
    return did;
  }

  /** Bleed rate from the open wounds (tourniquet stops the limbs, dressings cut the trunk to 25 %). */
  recomputeBleed(i: number): void {
    const w = this.wounds[i];
    let r = 0;
    const tq = (w & Wound.TQ) !== 0, dr = (w & Wound.DRESSED) !== 0;
    for (let k = 0; k < ART_BITS.length; k++) if (w & ART_BITS[k]) r += tq ? 0 : BLEED.ARTERIAL;
    if (w & Wound.THORAX) r += BLEED.THORAX * (dr ? 0.25 : 1);
    if (w & Wound.ABDOMEN) r += BLEED.ABDOMEN * (dr ? 0.25 : 1);
    if (w & Wound.HEAD) r += BLEED.HEAD * (dr ? 0.25 : 1);
    if (w & (Wound.LEG_L | Wound.LEG_R | Wound.ARM_L | Wound.ARM_R)) r += BLEED.SKELETAL * (tq || dr ? 0.3 : 1);
    this.bleedRate[i] = r;
  }

  /**
   * 2 Hz physiology: bleeding (halted while stabilised by medical.js or aboard an ambulance), shock, airway decay,
   * unconsciousness (goes down) and arrest (medical.arrest's 12 s CPR window); critical patients are flagged for
   * evacuation with LOG / COM telemetry.
   */
  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.5) return;
    const h = this.acc; this.acc = 0;
    const g = this.game, FO = g.fieldOps, M = FO && FO.medical, time = g.time, soldiers = g.soldiers, n = Math.min(soldiers.length, N);
    let crawl = 0, limp = 0;
    for (let i = 0; i < n; i++) {
      const s = soldiers[i];
      if (!s.alive) continue;
      if (this.mobilityPenalty[i] >= 0.8) crawl++; else if (this.mobilityPenalty[i] > 0.3) limp++;
      const rate = this.bleedRate[i];
      if (rate <= 0 && this.airwayPatency[i] >= 1) continue;
      // Self-aid (IFAK): a conscious soldier with a working arm gets his own tourniquet on an arterial limb wound
      // a few seconds after the hit.
      const w = this.wounds[i];
      if ((w & ART_ALL) && !(w & Wound.TQ) && !s.downed && (w & (Wound.ARM_L | Wound.ARM_R)) !== (Wound.ARM_L | Wound.ARM_R) && time - s.lastDamageTime > 4) {
        this.wounds[i] = w | Wound.TQ; this.recomputeBleed(i); this.stats.selfAid++;
      }
      const stable = M && (M.stableUntil[i] > time || (s.vehicle && s.vehicle.def.medical));
      if (!stable) this.bloodVolume[i] = Math.max(0, this.bloodVolume[i] - rate * h);
      // A compromised airway worsens unmanaged (a sucking chest wound) and feeds shock.
      if (!(this.wounds[i] & Wound.AIRWAY_MANAGED) && this.airwayPatency[i] < 1) this.airwayPatency[i] = Math.max(0, this.airwayPatency[i] - 0.004 * h);
      const loss = 1 - this.bloodVolume[i] / 100;
      this.shockLevel[i] = Math.min(1, Math.max(this.shockLevel[i] * Math.exp(-0.02 * h), loss * 1.4 + (1 - this.airwayPatency[i]) * 0.5));
      this.derive(s);
      // Unconscious: down (bleeding out; drag / medic / CPR) — bots through field-ops' downed casualty path.
      if (!s.downed && FO && (this.bloodVolume[i] < UNCONSCIOUS_BLOOD || this.airwayPatency[i] < 0.15)) FO.down(s, 'BLOOD LOSS', true);
      // The player cannot go down (no bot casualty path): exsanguination kills him.
      if (s.isPlayer && this.bloodVolume[i] < ARREST_BLOOD * 0.5) { this.stats.bledOut++; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'BLED OUT'); continue; }
      // Arrest: medical.js's 12 s CPR window.
      if (s.downed && this.bloodVolume[i] < ARREST_BLOOD && M && M.arrestT[i] < 0) M.arrest(s, time);
      // Critical: flag for the ambulance / Medical Tent, with telemetry (once a minute per patient).
      if (this.critical(i) && time >= this.reportAt[i]) {
        this.reportAt[i] = time + 60;
        if (!(this.wounds[i] & Wound.CRITICAL)) { this.wounds[i] |= Wound.CRITICAL; this.stats.criticals++; }
        this.telemetry(s);
      }
    }
    this.stats.crawlers = crawl; this.stats.limpers = limp;
  }

  /** CPR success (medical.cprTick): compressions restored circulation; a little volume back from the fluids. */
  revived(i: number): void { if (i >= 0 && i < N) { this.bloodVolume[i] = Math.max(this.bloodVolume[i], ARREST_BLOOD + 8); this.airwayPatency[i] = Math.max(this.airwayPatency[i], 0.7); } }

  /** Ambulance / Medical Tent delivery: surgery and transfusion. */
  hospital(s: any): void { this.treat(s, true); const i = s.id; this.bloodVolume[i] = Math.max(this.bloodVolume[i], 85); this.bleedRate[i] = 0; this.wounds[i] = 0; this.derive(s); }

  /** LOG / COM telemetry for a critical casualty, and the MEDEVAC flag through medical.medicCall. */
  private telemetry(s: any): void {
    const g = this.game, R = g.radioDialogue, M = g.fieldOps && g.fieldOps.medical, i = s.id;
    const z = this.lastZone[i], what = z >= 0 ? ZONE_NAMES[z].replace(/_/g, ' ') : 'TRAUMA';
    if (R) {
      const txt = `CASUALTY ${s.callsign || 'UNIT'} ${i}: ${what}, BLOOD ${Math.round(this.bloodVolume[i])}%, AIRWAY ${Math.round(this.airwayPatency[i] * 100)}% — URGENT SURGICAL`;
      R.line(s.team, 5 /* LOG */, 2, 0, 'TRIAGE', s.pos.x, s.pos.z, txt);
      R.line(s.team, 10 /* COM */, 1, 0, 'TRIAGE', s.pos.x, s.pos.z, `MEDEVAC flagged: ${s.callsign || 'UNIT'} ${i} critical (${what})`);
    }
    if (M) {
      // The nearest medic of his squad (or himself) raises the MEDEVAC.
      const q = s.squad; let medic = s;
      if (q) for (let k = 0; k < q.count; k++) { const m = g.soldiers[q.members[k]]; if (m && m.alive && m.role === Role.MEDIC) { medic = m; break; } }
      M.medicCall(medic, s, g.time);
    }
  }
}

const ART_BITS = [Wound.ART_LEG_L, Wound.ART_LEG_R, Wound.ART_ARM_L, Wound.ART_ARM_R];
const ART_ALL = Wound.ART_LEG_L | Wound.ART_LEG_R | Wound.ART_ARM_L | Wound.ART_ARM_R;
