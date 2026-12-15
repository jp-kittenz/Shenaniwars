/**
 * The Organic Anatomy System: there are no hit-points. A soldier lives or dies by his organs, his blood and his bones
 * (SoA over 1,000 slots, no per-frame allocation). `soldier.health` survives only as a read-only *vitality* mirror
 * (0–100, written here) for the AI's weighing and the old telemetry; nothing kills through it.
 *
 * A round (or a fragment, a fall, a wheel, a fire) is resolved to one of 17 body regions from where it struck
 * (soldier-local height and side), then:
 *  - Armour first. A plate carrier / helmet of a class at least the round's stops it as a blunt hit, draining the PAIN
 *    TOLERANCE meter; every stop wears an invisible spot on the vest (ARMOUR DEGRADATION) that lets a later round
 *    through more and more often. A helmet stop knocks the wearer flat (dazed: blur, ringing; slow pain refill).
 *    Repeated stops of rounds just under the plate's limit crack ribs. Pain run dry: knocked down, then a limp
 *    until the meter is full again. Resupply re-issues vest and helmet (refit).
 *  - The vessel it opened: ARTERY (spurts, 1.5 %/s), VEIN (pours, 0.45), CAPILLARY (oozes, 0.12) or TISSUE (0.03),
 *    summed per region; the neck's carotid 2.4. More hits, more flow. Blood volume runs out → down, then arrest.
 *  - The organ behind it (trunk / head): BRAIN (instant death), HEART (a fast-closing vignette, down within seconds,
 *    dead in 45 s without a medic), LUNGS (collapsing airway: needle decompression), LIVER / SPLEEN / KIDNEYS (heavy
 *    internal bleeding), GUT (slow bleed, pain), SPINE (never stands again until a medic). A major organ either drops
 *    him on the spot or leaves him limping, stumbling more and more until he goes down.
 *  - The bone under it: ribs, skull, spine, upper / lower arms, hands, thighs, shins, feet. Legs: trips, limps or
 *    immobilised; arms: shaky handling, a dropped gun, two-handed weapons out of reach; spine: cannot stand; skull:
 *    down, death without a medic; ribs: pain drains faster. Splints heal limbs in tens of seconds; ribs and spine
 *    take a medic and longer.
 *  - Limb hits: a leg makes him stumble / limp / fall; an arm can make him drop his gun.
 *  - DISMEMBERMENT (blast at close range, very heavy rounds): a lost head or torso is death (red mist under
 *    UNRESTRICTED gore); a hand / forearm / upper arm / foot / shin drops him and bleeds fast; both legs or both arms
 *    (or a thigh) is "extreme but alive" — straight to the hospital loop (hospital.js).
 *  - BURNS: standing in fire and burning clothes drain pain; down while burning, he burns to death.
 *  - ADRENALINE: going down near death, once a life, he may get up and run for ~12 s ignoring limps; with a healed
 *    heart wound the heart has to be steadied (the player's timing minigame) or it stops.
 *
 * The outcome of a hit (hit / blast / trauma) is NONE, KNOCK (a temporary ragdoll), DOWN or DEATH; combat.js acts on
 * it. `last*` fields describe the last hit for the blood / gore effects (trauma-fx.js).
 */
import { POSE_CAPACITY } from '../entities/soldier-skeleton.ts';
import { Role, SKIN_SNIPER, SKIN_AIRCREW } from '../ai/roles.ts';

const N = POSE_CAPACITY;

/** Legacy coarse zones (field-ops, telemetry). */
export const Zone = {
  HEAD_BRAIN: 0, THORAX_CARDIOPULMONARY: 1, ABDOMEN: 2, LIMB_ARTERIAL_L: 3, LIMB_ARTERIAL_R: 4, LIMB_SKELETAL_L: 5, LIMB_SKELETAL_R: 6,
} as const;
export const ZONE_NAMES = ['HEAD_BRAIN', 'THORAX_CARDIOPULMONARY', 'ABDOMEN', 'LIMB_ARTERIAL_L', 'LIMB_ARTERIAL_R', 'LIMB_SKELETAL_L', 'LIMB_SKELETAL_R'] as const;

/** Summary wound bits (kept for the bag items and the medics; derived from the regions). */
export const Wound = {
  LEG_L: 1, LEG_R: 2, ARM_L: 4, ARM_R: 8, ART_LEG_L: 16, ART_LEG_R: 32, ART_ARM_L: 64, ART_ARM_R: 128,
  THORAX: 256, ABDOMEN: 512, HEAD: 1024, TQ: 2048, DRESSED: 4096, AIRWAY_MANAGED: 8192, CRITICAL: 16384,
} as const;

/** Body regions. */
export const Reg = {
  HEAD: 0, NECK: 1, CHEST: 2, ABDOMEN: 3, PELVIS: 4, UARM_L: 5, FARM_L: 6, UARM_R: 7, FARM_R: 8,
  THIGH_L: 9, SHIN_L: 10, THIGH_R: 11, SHIN_R: 12, HAND_L: 13, HAND_R: 14, FOOT_L: 15, FOOT_R: 16,
} as const;
export const REGIONS = 17;
export const REG_NAMES = ['HEAD', 'NECK', 'UPPER TORSO', 'LOWER TORSO', 'PELVIS', 'L UPPER ARM', 'L FOREARM', 'R UPPER ARM', 'R FOREARM',
  'L THIGH', 'L SHIN', 'R THIGH', 'R SHIN', 'L HAND', 'R HAND', 'L FOOT', 'R FOOT'];
const LIMB_REGS = (1 << 5) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11) | (1 << 12) | (1 << 13) | (1 << 14) | (1 << 15) | (1 << 16);
const ARM_L_REGS = (1 << Reg.UARM_L) | (1 << Reg.FARM_L) | (1 << Reg.HAND_L), ARM_R_REGS = (1 << Reg.UARM_R) | (1 << Reg.FARM_R) | (1 << Reg.HAND_R);
const LEG_L_REGS = (1 << Reg.THIGH_L) | (1 << Reg.SHIN_L) | (1 << Reg.FOOT_L), LEG_R_REGS = (1 << Reg.THIGH_R) | (1 << Reg.SHIN_R) | (1 << Reg.FOOT_R);
/** Lost with a region (it and everything further out). */
const DISTAL = new Uint32Array(REGIONS);
DISTAL[Reg.UARM_L] = ARM_L_REGS; DISTAL[Reg.FARM_L] = (1 << Reg.FARM_L) | (1 << Reg.HAND_L); DISTAL[Reg.HAND_L] = 1 << Reg.HAND_L;
DISTAL[Reg.UARM_R] = ARM_R_REGS; DISTAL[Reg.FARM_R] = (1 << Reg.FARM_R) | (1 << Reg.HAND_R); DISTAL[Reg.HAND_R] = 1 << Reg.HAND_R;
DISTAL[Reg.THIGH_L] = LEG_L_REGS; DISTAL[Reg.SHIN_L] = (1 << Reg.SHIN_L) | (1 << Reg.FOOT_L); DISTAL[Reg.FOOT_L] = 1 << Reg.FOOT_L;
DISTAL[Reg.THIGH_R] = LEG_R_REGS; DISTAL[Reg.SHIN_R] = (1 << Reg.SHIN_R) | (1 << Reg.FOOT_R); DISTAL[Reg.FOOT_R] = 1 << Reg.FOOT_R;
DISTAL[Reg.HEAD] = 1 << Reg.HEAD; DISTAL[Reg.CHEST] = 0x1ffff; DISTAL[Reg.ABDOMEN] = 0x1ffff;
export { DISTAL };

/** Vessel classes and their bleed (% of blood volume per second). */
export const Vessel = { TISSUE: 0, CAPILLARY: 1, VEIN: 2, ARTERY: 3 } as const;
export const VESSEL_NAMES = ['TISSUE', 'CAPILLARY', 'VEIN', 'ARTERY'];
const VESSEL_BLEED = [0.03, 0.12, 0.45, 1.5];

/** Organs (bits). */
export const Organ = { BRAIN: 1, HEART: 2, LUNG_L: 4, LUNG_R: 8, LIVER: 16, SPLEEN: 32, KIDNEY: 64, GUT: 128, SPINAL_CORD: 256 } as const;
export const ORGAN_NAMES = ['BRAIN', 'HEART', 'LEFT LUNG', 'RIGHT LUNG', 'LIVER', 'SPLEEN', 'KIDNEY', 'GUT', 'SPINAL CORD'];
const ORGAN_BLEED = [0.4, 3.0, 0.35, 0.35, 1.0, 0.8, 0.6, 0.22, 0.1];
const MAJOR = Organ.HEART | Organ.LUNG_L | Organ.LUNG_R | Organ.LIVER | Organ.SPLEEN | Organ.KIDNEY | Organ.SPINAL_CORD;

/** Bones (bits). */
export const Bone = {
  RIBS: 1, SKULL: 2, SPINE: 4, UARM_L: 8, UARM_R: 16, FARM_L: 32, FARM_R: 64, HAND_L: 128, HAND_R: 256,
  THIGH_L: 512, THIGH_R: 1024, SHIN_L: 2048, SHIN_R: 4096, FOOT_L: 8192, FOOT_R: 16384,
} as const;
export const BONE_NAMES = ['RIBS', 'SKULL', 'SPINE', 'L HUMERUS', 'R HUMERUS', 'L FOREARM', 'R FOREARM', 'L HAND', 'R HAND', 'L FEMUR', 'R FEMUR', 'L TIBIA', 'R TIBIA', 'L FOOT', 'R FOOT'];
export const BONES = 15;
/** Seconds a splinted / treated bone takes to knit (fast, to keep it fun; ribs and spine longer). */
export const BONE_HEAL = [90, 120, 150, 35, 35, 30, 30, 25, 25, 45, 45, 40, 40, 25, 25];
/** The bone under each region (0 none). */
const REG_BONE = [Bone.SKULL, Bone.SPINE, Bone.RIBS, Bone.SPINE, 0, Bone.UARM_L, Bone.FARM_L, Bone.UARM_R, Bone.FARM_R,
  Bone.THIGH_L, Bone.SHIN_L, Bone.THIGH_R, Bone.SHIN_R, Bone.HAND_L, Bone.HAND_R, Bone.FOOT_L, Bone.FOOT_R];
const ARM_BONES_L = Bone.UARM_L | Bone.FARM_L | Bone.HAND_L, ARM_BONES_R = Bone.UARM_R | Bone.FARM_R | Bone.HAND_R;
const LEG_BONES_L = Bone.THIGH_L | Bone.SHIN_L | Bone.FOOT_L, LEG_BONES_R = Bone.THIGH_R | Bone.SHIN_R | Bone.FOOT_R;

/** Hit outcomes. */
export const Out = { NONE: 0, KNOCK: 1, DOWN: 2, DEATH: 3 } as const;

/** Volume (%) below which the soldier is critical, goes unconscious, and arrests. */
export const CRITICAL_BLOOD = 45, UNCONSCIOUS_BLOOD = 30, ARREST_BLOOD = 18;
/** Seconds after a heart wound before the vignette closes (down), and until death without a medic. */
export const HEART_DOWN = 3.2, HEART_DEATH = 45;
/** Armour wear spots per soldier (vest), each (u, v, wear). */
const SPOTS = 8;

/** Ballistic class of a round from its damage (1 pistol / SMG … 4 full-power rifle / MG, 5 heavy). */
export function roundClass(damage: number): number { return damage < 22 ? 1 : damage < 30 ? 2 : damage < 45 ? 3 : damage < 80 ? 4 : 5; }

/** Small deterministic hash → [0, 1) (no Math.random in the rules: replays and tests stay repeatable). */
export function hash01(a: number, b: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class Anatomy {
  readonly bloodVolume = new Float32Array(N).fill(100);
  readonly bleedRate = new Float32Array(N);
  readonly shockLevel = new Float32Array(N);
  readonly airwayPatency = new Float32Array(N).fill(1);
  readonly mobilityPenalty = new Float32Array(N);
  readonly wounds = new Uint16Array(N);
  /** Per region bleed (%/s) and, per soldier, region masks: tourniquet, dressed, lost (dismembered), wounded. */
  readonly regBleed = new Float32Array(N * REGIONS);
  readonly tqMask = new Uint32Array(N);
  readonly dressMask = new Uint32Array(N);
  readonly lostMask = new Uint32Array(N);
  readonly hurtMask = new Uint32Array(N);
  /** Organs damaged / treated (stabilised by a medic), bones broken / splinted, and when each bone knits. */
  readonly organs = new Uint16Array(N);
  readonly organsFixed = new Uint16Array(N);
  readonly bones = new Uint16Array(N);
  readonly splinted = new Uint16Array(N);
  readonly boneHealAt = new Float32Array(N * BONES);
  /** Pain tolerance 0..1 (1 full), knocked out of it (limp until full), slow refill until (a helmet hit). */
  readonly pain = new Float32Array(N).fill(1);
  readonly painOut = new Uint8Array(N);
  readonly painSlowUntil = new Float32Array(N);
  /** Armour: helmet class (0–3), plate class (0–4), vest wear spots (u, v, wear) and helmet wear. */
  readonly helmet = new Uint8Array(N);
  readonly plate = new Uint8Array(N);
  readonly spots = new Float32Array(N * SPOTS * 3);
  readonly helmetWear = new Float32Array(N);
  readonly ribStops = new Uint8Array(N);
  /** Timers (game time; 0 none): knocked flat until, dazed until, heart wound since, major-organ collapse at, adrenaline until, burning. */
  readonly knockUntil = new Float32Array(N);
  readonly dazeUntil = new Float32Array(N);
  readonly heartAt = new Float32Array(N);
  readonly collapseAt = new Float32Array(N);
  readonly adrenUntil = new Float32Array(N);
  readonly adrenUsed = new Uint8Array(N);
  readonly heartHealed = new Uint8Array(N);
  readonly burn = new Float32Array(N);
  readonly burnDeath = new Float32Array(N);
  readonly skullAt = new Float32Array(N);
  /** Last zone hit (-1 none) and when the critical telemetry was last sent. */
  readonly lastZone = new Int8Array(N).fill(-1);
  readonly reportAt = new Float32Array(N);
  /** The last hit, for the effects: region, vessel, organ bit, penetrated, dismembered regions, red mist, blunt. */
  lastReg = -1; lastVessel = 0; lastOrgan = 0; lastPen = false; lastLost = 0; lastMist = false; lastBlunt = false; lastBone = 0;
  /** Whether the last zoneOf limb verdict was an arm (above the hip) rather than a leg. */
  armHit = false;
  stats = {
    hits: [0, 0, 0, 0, 0, 0, 0], helmetStops: 0, plateStops: 0, wornThrough: 0, tourniquets: 0, dressings: 0, airways: 0, transfusions: 0,
    criticals: 0, bledOut: 0, crawlers: 0, limpers: 0, selfAid: 0, organHits: [0, 0, 0, 0, 0, 0, 0, 0, 0], boneBreaks: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    vessels: [0, 0, 0, 0], dismembered: 0, mist: 0, knocks: 0, painOuts: 0, gunDrops: 0, adrenaline: 0, heartAttacks: 0, burnDeaths: 0,
    deaths: { brain: 0, heart: 0, blood: 0, skull: 0, dismember: 0, burn: 0, arrest: 0 }, downs: 0, splints: 0,
  };
  private acc = 0;
  private readonly game: any;
  constructor(game: any) { this.game = game; }

  reset(): void {
    this.bloodVolume.fill(100); this.bleedRate.fill(0); this.shockLevel.fill(0); this.airwayPatency.fill(1);
    this.mobilityPenalty.fill(0); this.wounds.fill(0); this.lastZone.fill(-1); this.reportAt.fill(0);
    this.regBleed.fill(0); this.tqMask.fill(0); this.dressMask.fill(0); this.lostMask.fill(0); this.hurtMask.fill(0);
    this.organs.fill(0); this.organsFixed.fill(0); this.bones.fill(0); this.splinted.fill(0); this.boneHealAt.fill(0);
    this.pain.fill(1); this.painOut.fill(0); this.painSlowUntil.fill(0); this.spots.fill(0); this.helmetWear.fill(0); this.ribStops.fill(0);
    this.knockUntil.fill(0); this.dazeUntil.fill(0); this.heartAt.fill(0); this.collapseAt.fill(0); this.adrenUntil.fill(0);
    this.adrenUsed.fill(0); this.heartHealed.fill(0); this.burn.fill(0); this.burnDeath.fill(0); this.skullAt.fill(0);
  }

  /** Fresh body on (re)spawn: full blood, whole, armour from the kit. */
  spawn(s: any): void {
    const i = s.id;
    if (i < 0 || i >= N) return;
    this.bloodVolume[i] = 100; this.bleedRate[i] = 0; this.shockLevel[i] = 0; this.airwayPatency[i] = 1;
    this.mobilityPenalty[i] = 0; this.wounds[i] = 0; this.lastZone[i] = -1;
    this.regBleed.fill(0, i * REGIONS, i * REGIONS + REGIONS);
    this.tqMask[i] = 0; this.dressMask[i] = 0; this.lostMask[i] = 0; this.hurtMask[i] = 0;
    this.organs[i] = 0; this.organsFixed[i] = 0; this.bones[i] = 0; this.splinted[i] = 0; this.boneHealAt.fill(0, i * BONES, i * BONES + BONES);
    this.pain[i] = 1; this.painOut[i] = 0; this.painSlowUntil[i] = 0; this.ribStops[i] = 0;
    this.knockUntil[i] = 0; this.dazeUntil[i] = 0; this.heartAt[i] = 0; this.collapseAt[i] = 0; this.adrenUntil[i] = 0; this.adrenUsed[i] = 0;
    this.heartHealed[i] = 0; this.burn[i] = 0; this.burnDeath[i] = 0; this.skullAt[i] = 0;
    this.refit(s);
    s.mobility = 1; s.crawl = false; s.oneArm = false; s.noArms = false; s.health = 100; s.vital = 100;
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

  /** A fresh vest and helmet (spawn, resupply): the wear spots are gone. */
  refit(s: any): void {
    const i = s.id;
    if (i < 0 || i >= N) return;
    this.armour(s);
    this.spots.fill(0, i * SPOTS * 3, (i + 1) * SPOTS * 3);
    this.helmetWear[i] = 0; this.ribStops[i] = 0;
  }

  /** Legacy zone of a hit (kept for callers that want the coarse verdict). */
  zoneOf(s: any, hx: number, hy: number, hz: number, head: boolean): number {
    const r = this.regionOf(s, hx, hy, hz, head);
    this.armHit = (ARM_L_REGS | ARM_R_REGS) & (1 << r) ? true : false;
    if (r === Reg.HEAD || r === Reg.NECK) return Zone.HEAD_BRAIN;
    if (r === Reg.CHEST) return Zone.THORAX_CARDIOPULMONARY;
    if (r === Reg.ABDOMEN || r === Reg.PELVIS) return Zone.ABDOMEN;
    return ((ARM_L_REGS | LEG_L_REGS) & (1 << r)) ? Zone.LIMB_SKELETAL_L : Zone.LIMB_SKELETAL_R;
  }

  /** Lateral offset of the last regionOf (soldier's left +) and whether it came from behind. */
  private lx = 0; private fromBack = false; private hh = 0;

  /** The body region a round struck at (hx, hy, hz); `head` (the combat hit-sphere verdict) is authoritative. */
  regionOf(s: any, hx: number, hy: number, hz: number, head: boolean, dx = 0, dz = 0): number {
    const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    const ox = hx - s.pos.x, oz = hz - s.pos.z;
    const lx = ox * c - oz * sn; // + the soldier's left
    const fwd = ox * sn + oz * c;
    // from behind: the round travels along the soldier's facing
    this.fromBack = (dx * sn + dz * c) > 0.2;
    const prone = s.stance === 2 || s.downed;
    // prone / down: height along the body instead of up it (head forward)
    const h = prone ? 0.9 + fwd * 0.6 : hy - s.pos.y;
    this.lx = lx; this.hh = h;
    const L = lx > 0;
    if (head) return h > 1.47 || prone ? Reg.HEAD : Reg.NECK;
    if (h > 1.5) return Reg.HEAD;
    if (h > 1.42 && Math.abs(lx) < 0.12) return Reg.NECK;
    if (Math.abs(lx) > 0.21 && h > 0.8) return h > 1.15 ? (L ? Reg.UARM_L : Reg.UARM_R) : h > 0.93 ? (L ? Reg.FARM_L : Reg.FARM_R) : (L ? Reg.HAND_L : Reg.HAND_R);
    if (h > 1.12) return Reg.CHEST;
    if (h > 0.95) return Reg.ABDOMEN;
    if (h > 0.84) return Reg.PELVIS;
    if (h > 0.46) return L ? Reg.THIGH_L : Reg.THIGH_R;
    if (h > 0.1) return L ? Reg.SHIN_L : Reg.SHIN_R;
    return L ? Reg.FOOT_L : Reg.FOOT_R;
  }

  // ------------------------------------------------------------------------------------------ hits

  /**
   * A round of `damage` from direction (dx, dz) struck soldier s at (hx, hy, hz). Resolves armour, vessel, organ,
   * bone and dismemberment. Returns an Out code.
   */
  bullet(s: any, hx: number, hy: number, hz: number, dx: number, dz: number, damage: number, head: boolean): number {
    const i = s.id;
    if (i < 0 || i >= N) return Out.NONE;
    const time = this.game.time, seed = Math.floor(time * 977) + i * 31;
    let reg = this.regionOf(s, hx, hy, hz, head, dx, dz);
    // a region already gone: the round goes through where it was (the next one in)
    if (this.lostMask[i] & (1 << reg)) reg = (ARM_L_REGS | ARM_R_REGS) & (1 << reg) ? Reg.CHEST : Reg.PELVIS;
    const rc = roundClass(damage);
    this.lastReg = reg; this.lastVessel = 0; this.lastOrgan = 0; this.lastPen = true; this.lastLost = 0; this.lastMist = false; this.lastBlunt = false; this.lastBone = 0;
    this.lastZone[i] = this.zoneOf(s, hx, hy, hz, head);
    this.stats.hits[this.lastZone[i]]++;
    // ---- armour
    if (reg === Reg.HEAD && this.helmet[i] > 0 && (this.hh > 1.6 || head)) {
      const eff = this.helmet[i] - this.helmetWear[i];
      const pen = rc > eff ? hash01(seed, 1) < 0.85 : hash01(seed, 2) < Math.max(0, this.helmetWear[i] * 0.35 - (eff - rc) * 0.1);
      if (!pen) {
        this.stats.helmetStops++; this.lastPen = false; this.lastBlunt = true;
        this.helmetWear[i] = Math.min(3, this.helmetWear[i] + 0.2 * rc);
        this.drainPain(s, 0.28 + 0.08 * rc);
        this.painSlowUntil[i] = time + 25;
        this.dazeUntil[i] = time + 2.5 + rc * 0.5;
        // a heavy round on the helmet can still crack the skull
        if (rc >= 4 && hash01(seed, 3) < 0.15) this.breakBone(s, Bone.SKULL);
        this.knock(s, 2.2);
        return this.outcome(s, Out.KNOCK);
      }
    }
    if ((reg === Reg.CHEST || reg === Reg.ABDOMEN) && this.plate[i] > 0 && (reg === Reg.CHEST || this.hh > 1.02)) {
      const u = this.lx, v = this.hh + (this.fromBack ? 10 : 0);
      const wear = this.wearAt(i, u, v), plate = this.plate[i] - (reg === Reg.ABDOMEN ? 1 : 0);
      const pen = rc > plate ? hash01(seed, 4) < 0.9 : hash01(seed, 5) < Math.min(0.95, Math.max(0, wear * 0.45 - (plate - rc) * 0.12));
      if (!pen) {
        this.stats.plateStops++; this.lastPen = false; this.lastBlunt = true;
        this.addWear(i, u, v, 0.12 + 0.1 * rc);
        this.drainPain(s, 0.1 + 0.06 * rc);
        // repeated hits just under the plate's limit crack ribs
        if (rc >= plate - 1 && rc >= 3) { this.ribStops[i]++; if (hash01(seed, 6) < 0.12 * this.ribStops[i]) this.breakBone(s, Bone.RIBS); }
        this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.05);
        return this.outcome(s, this.painOut[i] && this.knockUntil[i] > time ? Out.KNOCK : Out.NONE);
      }
      if (wear > 0.2) this.stats.wornThrough++;
    }
    // ---- very heavy rounds take a limb (or the head) off
    if (rc >= 5 && damage >= 90 && (LIMB_REGS & (1 << reg)) && hash01(seed, 7) < 0.55) return this.dismember(s, reg, false);
    if (rc >= 5 && damage >= 120 && reg === Reg.HEAD) return this.dismember(s, Reg.HEAD, false);
    // ---- the wound: vessel, organ, bone
    const out = this.wound(s, reg, rc, seed);
    this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.06 * rc);
    this.drainPain(s, 0.06 * rc + ((this.bones[i] & Bone.RIBS) ? 0.06 : 0));
    return this.outcome(s, out);
  }

  /** Opens a wound in region reg (vessel, organ, bone and their effects). Returns an Out code. */
  private wound(s: any, reg: number, rc: number, seed: number): number {
    const i = s.id, time = this.game.time, b = i * REGIONS;
    let out: number = Out.NONE;
    // vessel: the neck's carotid / jugular, the thigh's femoral and the arm's brachial run close under the skin
    const r = hash01(seed, 11);
    const art = reg === Reg.NECK ? 0.45 : reg === Reg.THIGH_L || reg === Reg.THIGH_R ? 0.24 : reg === Reg.UARM_L || reg === Reg.UARM_R ? 0.16 : reg === Reg.HEAD ? 0.1 : 0.1;
    const vessel = r < art ? Vessel.ARTERY : r < art + 0.25 ? Vessel.VEIN : r < art + 0.62 ? Vessel.CAPILLARY : Vessel.TISSUE;
    this.lastVessel = vessel; this.stats.vessels[vessel]++;
    this.regBleed[b + reg] += reg === Reg.NECK && vessel === Vessel.ARTERY ? 2.4 : VESSEL_BLEED[vessel] * (0.7 + 0.15 * rc);
    this.hurtMask[i] |= 1 << reg;
    // a fresh wound under an old tourniquet / dressing opens it again
    if (vessel >= Vessel.VEIN) { this.tqMask[i] &= ~(1 << reg); this.dressMask[i] &= ~(1 << reg); }
    // organ
    let organ = 0;
    const lx = this.lx, back = this.fromBack, o = hash01(seed, 12);
    switch (reg) {
      case Reg.HEAD: organ = Organ.BRAIN; break;
      case Reg.NECK: if (o < 0.18 + (back ? 0.25 : 0)) organ = Organ.SPINAL_CORD; break;
      case Reg.CHEST:
        if (Math.abs(lx) < 0.06 && back && o < 0.5) organ = Organ.SPINAL_CORD;
        else if (lx > -0.04 && lx < 0.11 && o < 0.62) organ = Organ.HEART;
        else organ = lx > 0 ? Organ.LUNG_L : Organ.LUNG_R;
        break;
      case Reg.ABDOMEN:
        if (Math.abs(lx) < 0.05 && back && o < 0.45) organ = Organ.SPINAL_CORD;
        else if (back && o < 0.6) organ = Organ.KIDNEY;
        else organ = lx < -0.05 ? Organ.LIVER : lx > 0.05 ? Organ.SPLEEN : Organ.GUT;
        break;
      case Reg.PELVIS: if (o < 0.5) organ = Organ.GUT; break;
    }
    if (organ) out = this.organHit(s, organ, rc, seed);
    // bone: likelier the heavier the round; hands and feet nearly always
    const bone = REG_BONE[reg];
    if (bone && bone !== Bone.SPINE && bone !== Bone.SKULL) {
      const p = bone & (Bone.HAND_L | Bone.HAND_R | Bone.FOOT_L | Bone.FOOT_R) ? 0.55 : bone === Bone.RIBS ? 0.25 + 0.08 * rc : 0.1 + 0.1 * rc;
      if (hash01(seed, 13) < p) { this.breakBone(s, bone); this.lastBone = bone; }
    }
    // limbs: legs stumble / limp / fall, arms may drop the gun
    if ((LEG_L_REGS | LEG_R_REGS) & (1 << reg)) {
      const broken = (this.bones[i] & (LEG_BONES_L | LEG_BONES_R)) !== 0;
      s.stumbleT = time + 0.6;
      if (hash01(seed, 14) < (broken ? 0.6 : 0.22) + 0.05 * rc) { this.knock(s, broken ? 3 : 1.6); out = Math.max(out, Out.KNOCK); }
    } else if ((ARM_L_REGS | ARM_R_REGS) & (1 << reg)) {
      const broken = (this.bones[i] & (ARM_BONES_L | ARM_BONES_R)) !== 0;
      if (hash01(seed, 15) < (broken ? 0.8 : 0.3)) { s.dropGun = true; this.stats.gunDrops++; }
    }
    this.recomputeBleed(i);
    this.derive(s);
    return out;
  }

  /** An organ is struck. */
  private organHit(s: any, organ: number, rc: number, seed: number): number {
    const i = s.id, time = this.game.time;
    this.organs[i] |= organ; this.organsFixed[i] &= ~organ; this.lastOrgan = organ;
    const k = 31 - Math.clz32(organ);
    this.stats.organHits[k]++;
    this.regBleed[i * REGIONS + (organ === Organ.BRAIN ? Reg.HEAD : organ & (Organ.HEART | Organ.LUNG_L | Organ.LUNG_R) ? Reg.CHEST : organ === Organ.SPINAL_CORD ? Reg.NECK : Reg.ABDOMEN)] += ORGAN_BLEED[k];
    switch (organ) {
      case Organ.BRAIN: this.stats.deaths.brain++; return Out.DEATH;
      case Organ.HEART: if (!this.heartAt[i]) this.heartAt[i] = time; this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.5); break;
      case Organ.LUNG_L: case Organ.LUNG_R: this.airwayPatency[i] = Math.max(0, this.airwayPatency[i] - 0.4); break;
      case Organ.SPINAL_CORD: this.breakBone(s, Bone.SPINE); return Out.DOWN;
      default: break;
    }
    if (organ & MAJOR) {
      // a major organ: down on the spot, or a limp that gets worse until he goes down
      if (hash01(seed, 21) < 0.5 || organ === Organ.HEART) { this.knock(s, 2.5); return organ === Organ.HEART ? Out.KNOCK : Out.DOWN; }
      if (!this.collapseAt[i]) this.collapseAt[i] = time + 6 + hash01(seed, 22) * 14;
    }
    return Out.NONE;
  }

  breakBone(s: any, bone: number): void {
    const i = s.id;
    if (this.bones[i] & bone) return;
    this.bones[i] |= bone; this.splinted[i] &= ~bone;
    this.stats.boneBreaks[31 - Math.clz32(bone)]++;
    if (bone === Bone.SKULL && !this.skullAt[i]) this.skullAt[i] = this.game.time;
    this.derive(s);
  }

  /**
   * A blast at fraction k (1 at the centre … 0 at the edge) of its radius, of `damage`: fragments into the open
   * regions, pain, broken bones, propulsion (knock), dismemberment and red mist at the closest. Returns an Out code.
   */
  blast(s: any, k: number, damage: number): number {
    const i = s.id;
    if (i < 0 || i >= N) return Out.NONE;
    const time = this.game.time, seed = Math.floor(time * 977) + i * 31, e = damage * k;
    this.lastReg = Reg.CHEST; this.lastVessel = 0; this.lastOrgan = 0; this.lastPen = true; this.lastLost = 0; this.lastMist = false; this.lastBlunt = false; this.lastBone = 0;
    // closest of all: nothing left (red mist)
    if (k > 0.86 && e > 210) { this.lastMist = true; this.stats.mist++; this.lastLost = 0x1ffff; this.lostMask[i] = 0x1ffff; this.stats.dismembered++; this.stats.deaths.dismember++; return Out.DEATH; }
    if (k > 0.72 && e > 150 && hash01(seed, 30) < 0.5) return this.dismember(s, hash01(seed, 31) < 0.5 ? Reg.CHEST : Reg.ABDOMEN, true);
    let out: number = Out.NONE;
    // limbs torn off
    if (k > 0.55 && e > 85) {
      const n = e > 140 ? 2 : 1;
      for (let m = 0; m < n; m++) {
        const lim = [Reg.FARM_L, Reg.FARM_R, Reg.SHIN_L, Reg.SHIN_R, Reg.HAND_L, Reg.HAND_R, Reg.FOOT_L, Reg.FOOT_R, Reg.THIGH_L, Reg.THIGH_R, Reg.UARM_L, Reg.UARM_R][Math.floor(hash01(seed, 32 + m) * (e > 130 ? 12 : 8))];
        out = Math.max(out, this.dismember(s, lim, true));
        if (out === Out.DEATH) return out;
      }
    }
    // fragments: one to five wounds, the vest covers the chest from the front
    const frags = 1 + Math.min(4, Math.floor(k * 3 + e / 60));
    for (let f = 0; f < frags; f++) {
      const reg = Math.floor(hash01(seed, 40 + f) * REGIONS);
      if (this.lostMask[i] & (1 << reg)) continue;
      if ((reg === Reg.CHEST || reg === Reg.ABDOMEN) && this.plate[i] > 0 && hash01(seed, 50 + f) < 0.7) { this.drainPain(s, 0.08); continue; }
      if (reg === Reg.HEAD && this.helmet[i] > 0 && hash01(seed, 60 + f) < 0.75) { this.drainPain(s, 0.1); continue; }
      this.lx = (hash01(seed, 70 + f) - 0.5) * 0.4; this.fromBack = hash01(seed, 80 + f) < 0.5;
      // (a fragment into the head is not always into the brain)
      if (reg === Reg.HEAD && hash01(seed, 90 + f) < 0.6) { this.regBleed[i * REGIONS] += 0.3; this.hurtMask[i] |= 1; continue; }
      out = Math.max(out, this.wound(s, reg, e > 60 ? 4 : 2, seed + f * 7));
      if (out === Out.DEATH) return out;
    }
    // overpressure and the throw: ribs, legs, the head against the ground
    if (k > 0.5 && hash01(seed, 100) < k * 0.5) this.breakBone(s, Bone.RIBS);
    if (k > 0.6 && e > 70 && hash01(seed, 101) < 0.3) this.breakBone(s, hash01(seed, 102) < 0.5 ? Bone.SHIN_L : Bone.SHIN_R);
    this.drainPain(s, 0.15 + 0.5 * k);
    this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.4 * k);
    if (k > 0.3) { this.dazeUntil[i] = time + 2 + 4 * k; this.knock(s, 1.5 + 2.5 * k); out = Math.max(out, Out.KNOCK); }
    this.recomputeBleed(i); this.derive(s);
    return this.outcome(s, out);
  }

  /** Blunt trauma: a fall from height h_speed (m/s past the safe speed) or a vehicle that ran him over. */
  trauma(s: any, kind: 'fall' | 'runover' | 'crush', energy: number): number {
    const i = s.id;
    if (i < 0 || i >= N) return Out.NONE;
    const seed = Math.floor(this.game.time * 977) + i * 31;
    this.lastReg = kind === 'fall' ? Reg.SHIN_L : Reg.CHEST; this.lastVessel = Vessel.CAPILLARY; this.lastOrgan = 0; this.lastPen = false; this.lastLost = 0; this.lastMist = false; this.lastBlunt = true; this.lastBone = 0;
    let out: number = Out.KNOCK;
    if (kind === 'fall') {
      if (energy > 8 && hash01(seed, 1) < 0.5 + energy * 0.03) this.breakBone(s, hash01(seed, 2) < 0.5 ? Bone.FOOT_L | 0 : Bone.FOOT_R);
      if (energy > 14) this.breakBone(s, hash01(seed, 3) < 0.5 ? Bone.SHIN_L : Bone.SHIN_R);
      if (energy > 22) { this.breakBone(s, hash01(seed, 4) < 0.5 ? Bone.THIGH_L : Bone.THIGH_R); this.breakBone(s, Bone.RIBS); }
      if (energy > 30 && hash01(seed, 5) < 0.4) { this.breakBone(s, Bone.SPINE); out = Out.DOWN; }
      if (energy > 42) { this.breakBone(s, Bone.SKULL); this.stats.deaths.skull++; return Out.DEATH; }
    } else {
      // under the wheels / tracks: ribs, pelvis-level bleeding, legs; a heavy hull is death
      this.breakBone(s, Bone.RIBS);
      if (hash01(seed, 6) < 0.6) this.breakBone(s, hash01(seed, 7) < 0.5 ? Bone.THIGH_L : Bone.THIGH_R);
      this.regBleed[i * REGIONS + Reg.ABDOMEN] += 0.4 + energy * 0.02; this.hurtMask[i] |= 1 << Reg.ABDOMEN;
      if (energy > 30) { this.organs[i] |= Organ.LIVER; this.regBleed[i * REGIONS + Reg.ABDOMEN] += 1; out = Out.DOWN; }
      if (energy > 60) { this.stats.deaths.dismember++; return Out.DEATH; }
    }
    this.drainPain(s, 0.2 + energy * 0.02);
    this.knock(s, 2);
    this.recomputeBleed(i); this.derive(s);
    return this.outcome(s, out);
  }

  /** Region reg (and everything further out) is torn off. Head / torso: death. */
  dismember(s: any, reg: number, blast: boolean): number {
    const i = s.id, time = this.game.time;
    const lose = DISTAL[reg] & ~this.lostMask[i];
    this.lastReg = reg; this.lastLost = lose; this.lastVessel = Vessel.ARTERY; this.lastPen = true;
    if (!lose) return Out.NONE;
    this.lostMask[i] |= lose; this.stats.dismembered++;
    if (reg === Reg.HEAD || reg === Reg.CHEST || reg === Reg.ABDOMEN) { this.stats.deaths.dismember++; if (blast) this.lastMist = reg !== Reg.HEAD; return Out.DEATH; }
    // the stump: arterial, fast, until a tourniquet
    this.regBleed[i * REGIONS + reg] += reg === Reg.THIGH_L || reg === Reg.THIGH_R || reg === Reg.UARM_L || reg === Reg.UARM_R ? 3.2 : 2.2;
    this.hurtMask[i] |= 1 << reg; this.tqMask[i] &= ~(1 << reg);
    this.shockLevel[i] = Math.min(1, this.shockLevel[i] + 0.5);
    this.pain[i] = 0; this.painOut[i] = 1;
    // the regions torn away do not bleed on their own any more
    for (let r = 0; r < REGIONS; r++) if ((lose & (1 << r)) && r !== reg) this.regBleed[i * REGIONS + r] = 0;
    this.knock(s, 3);
    s.dropGun = s.dropGun || !!((ARM_L_REGS | ARM_R_REGS) & lose);
    this.recomputeBleed(i); this.derive(s);
    void time;
    return Out.DOWN;
  }

  /** What is gone: 'none', 'minor' (one arm part, or a foot / shin), 'extreme' (both legs, both arms, a thigh). */
  lossClass(i: number): 'none' | 'minor' | 'extreme' {
    const L = this.lostMask[i];
    if (!L) return 'none';
    const armL = (L & ARM_L_REGS) !== 0, armR = (L & ARM_R_REGS) !== 0, legL = (L & LEG_L_REGS) !== 0, legR = (L & LEG_R_REGS) !== 0;
    if ((armL && armR) || (legL && legR) || (L & ((1 << Reg.THIGH_L) | (1 << Reg.THIGH_R))) || ((armL || armR) && (legL || legR))) return 'extreme';
    if (legL || legR) return 'extreme';
    return 'minor';
  }

  /** Burning (fires.js): standing in fire (`ground` 0..1) and clothes alight drain pain; he can burn to death. */
  burnTick(s: any, ground: number, dt: number): number {
    const i = s.id;
    if (i < 0 || i >= N) return Out.NONE;
    if (ground > 0) {
      this.drainPain(s, ground * 0.18 * dt);
      // clothes catch
      if (this.burn[i] <= 0 && hash01(Math.floor(this.game.time * 10), i) < ground * dt * 0.9) { this.burn[i] = 0.15; s.burning = true; }
    }
    if (this.burn[i] > 0) {
      // it spreads fast if nobody puts it out; small, it does not count
      this.burn[i] = Math.min(1, this.burn[i] + dt * 0.12);
      if (this.burn[i] > 0.3) this.drainPain(s, this.burn[i] * 0.16 * dt);
      if (s.downed && this.burn[i] > 0.3) { this.burnDeath[i] += dt * this.burn[i]; if (this.burnDeath[i] > 6) { this.stats.deaths.burn++; this.stats.burnDeaths++; return Out.DEATH; } }
      if (this.painOut[i] && this.burn[i] > 0.3) return Out.DOWN;
    }
    return Out.NONE;
  }

  /** Patting the flames (PAT): each pat knocks the fire back; returns true when it is out. */
  patOut(s: any, amount = 0.3): boolean {
    const i = s.id;
    if (this.burn[i] <= 0) return true;
    this.burn[i] = Math.max(0, this.burn[i] - amount);
    if (this.burn[i] <= 0.02) { this.burn[i] = 0; s.burning = false; return true; }
    return false;
  }

  // ------------------------------------------------------------------------------------------ pain, knock

  drainPain(s: any, a: number): void {
    const i = s.id;
    const k = (this.bones[i] & Bone.RIBS) ? 1.45 : 1;
    const morph = s.painT > this.game.time ? 0.55 : 1;
    this.pain[i] = Math.max(0, this.pain[i] - a * k * morph);
    if (this.pain[i] <= 0 && !this.painOut[i]) { this.painOut[i] = 1; this.stats.painOuts++; this.knock(s, 2.8); this.derive(s); }
  }

  /** Knocked flat for `t` seconds (a temporary ragdoll; up again unless down for other reasons). */
  knock(s: any, t: number): void {
    const i = s.id, time = this.game.time;
    if (this.knockUntil[i] < time + t) this.knockUntil[i] = time + t;
    this.stats.knocks++;
    s.knockT = this.knockUntil[i];
  }

  knocked(i: number): boolean { return i >= 0 && i < N && this.knockUntil[i] > this.game.time; }

  // ------------------------------------------------------------------------------------------ armour wear

  private wearAt(i: number, u: number, v: number): number {
    const b = i * SPOTS * 3;
    let w = 0;
    for (let k = 0; k < SPOTS; k++) {
      const o = b + k * 3, we = this.spots[o + 2];
      if (we <= 0) continue;
      const d = Math.hypot(this.spots[o] - u, this.spots[o + 1] - v);
      if (d < 0.11) w += we * (1 - d / 0.11);
    }
    return w;
  }

  private addWear(i: number, u: number, v: number, a: number): void {
    const b = i * SPOTS * 3;
    let free = -1, weakest = 0, wmin = 1e9;
    for (let k = 0; k < SPOTS; k++) {
      const o = b + k * 3;
      if (this.spots[o + 2] > 0 && Math.hypot(this.spots[o] - u, this.spots[o + 1] - v) < 0.06) { this.spots[o + 2] += a; return; }
      if (this.spots[o + 2] <= 0 && free < 0) free = k;
      if (this.spots[o + 2] < wmin) { wmin = this.spots[o + 2]; weakest = k; }
    }
    const o = b + (free >= 0 ? free : weakest) * 3;
    this.spots[o] = u; this.spots[o + 1] = v; this.spots[o + 2] = a;
  }

  /** The vest's worst worn spot (0 none … >1 shot through), for the HUD. */
  vestWear(i: number): number { let w = 0; for (let k = 0; k < SPOTS; k++) w = Math.max(w, this.spots[i * SPOTS * 3 + k * 3 + 2]); return w; }

  // ------------------------------------------------------------------------------------------ state

  /** A hit's outcome raised by the standing state (blood, heart, spine). */
  private outcome(s: any, out: number): number {
    const i = s.id;
    if (out === Out.DEATH) return out;
    if (this.mustBeDown(i)) return Math.max(out, Out.DOWN);
    return out;
  }

  /** Conditions that keep a soldier down whatever else (unconscious, spine, both legs, a lost leg, a skull fracture, the heart's vignette closed). */
  mustBeDown(i: number): boolean {
    const time = this.game.time;
    if (this.adrenUntil[i] > time) return false;
    if (this.bloodVolume[i] < UNCONSCIOUS_BLOOD || this.airwayPatency[i] < 0.15) return true;
    const bo = this.bones[i] & ~this.splinted[i];
    if (bo & (Bone.SPINE | Bone.SKULL)) return true;
    if ((bo & LEG_BONES_L) && (bo & LEG_BONES_R)) return true;
    if (this.lostMask[i] & (LEG_L_REGS | LEG_R_REGS)) return true;
    if (this.heartAt[i] && !(this.organsFixed[i] & Organ.HEART) && time - this.heartAt[i] > HEART_DOWN) return true;
    if (this.collapseAt[i] && time > this.collapseAt[i] && (this.organs[i] & ~this.organsFixed[i] & MAJOR)) return true;
    return false;
  }

  /** Able to get up (downed → revived) once treated. */
  canRise(i: number): boolean { return i >= 0 && i < N && !this.mustBeDown(i) && this.bloodVolume[i] >= 32; }

  /** Vitality 0–100 (the read-only `health` mirror). */
  vitality(i: number): number {
    const blood = Math.max(0, Math.min(1, (this.bloodVolume[i] - ARREST_BLOOD) / (100 - ARREST_BLOOD)));
    const open = this.organs[i] & ~this.organsFixed[i];
    const organ = open & Organ.HEART ? 0.35 : open & MAJOR ? 0.6 : open ? 0.85 : 1;
    const bones = this.bones[i] & ~this.splinted[i];
    const bone = bones & (Bone.SPINE | Bone.SKULL) ? 0.5 : bones ? 0.85 : 1;
    const lost = this.lostMask[i] ? 0.6 : 1;
    return Math.max(1, 100 * blood * organ * bone * lost * (1 - 0.35 * this.shockLevel[i]) * (0.75 + 0.25 * this.airwayPatency[i]));
  }

  /** Mobility, handling and the summary wound bits from the state. */
  derive(s: any): void {
    const i = s.id, time = this.game.time;
    const bo = this.bones[i] & ~this.splinted[i], lost = this.lostMask[i], hurt = this.hurtMask[i];
    // summary bits (bag items, medics)
    let w = this.wounds[i] & (Wound.TQ | Wound.DRESSED | Wound.AIRWAY_MANAGED | Wound.CRITICAL);
    const rb = i * REGIONS;
    const art = (r: number) => this.regBleed[rb + r] >= 1.2 && !(this.tqMask[i] & (1 << r));
    if (hurt & LEG_L_REGS || bo & LEG_BONES_L) w |= Wound.LEG_L;
    if (hurt & LEG_R_REGS || bo & LEG_BONES_R) w |= Wound.LEG_R;
    if (hurt & ARM_L_REGS || bo & ARM_BONES_L) w |= Wound.ARM_L;
    if (hurt & ARM_R_REGS || bo & ARM_BONES_R) w |= Wound.ARM_R;
    if (art(Reg.THIGH_L) || art(Reg.SHIN_L) || art(Reg.FOOT_L)) w |= Wound.ART_LEG_L;
    if (art(Reg.THIGH_R) || art(Reg.SHIN_R) || art(Reg.FOOT_R)) w |= Wound.ART_LEG_R;
    if (art(Reg.UARM_L) || art(Reg.FARM_L) || art(Reg.HAND_L)) w |= Wound.ART_ARM_L;
    if (art(Reg.UARM_R) || art(Reg.FARM_R) || art(Reg.HAND_R)) w |= Wound.ART_ARM_R;
    if (hurt & (1 << Reg.CHEST)) w |= Wound.THORAX;
    if (hurt & ((1 << Reg.ABDOMEN) | (1 << Reg.PELVIS))) w |= Wound.ABDOMEN;
    if (hurt & ((1 << Reg.HEAD) | (1 << Reg.NECK))) w |= Wound.HEAD;
    this.wounds[i] = w;
    // legs: a wound limps, a broken bone limps hard (and trips), both / spine: crawl
    const legHurt = ((hurt & LEG_L_REGS) ? 1 : 0) + ((hurt & LEG_R_REGS) ? 1 : 0);
    const legBroken = ((bo & LEG_BONES_L) ? 1 : 0) + ((bo & LEG_BONES_R) ? 1 : 0);
    let mob = legBroken >= 2 || (lost & (LEG_L_REGS | LEG_R_REGS)) || (bo & Bone.SPINE) ? 1 : legBroken ? 0.7 : legHurt >= 2 ? 0.6 : legHurt ? 0.4 : 0;
    const shock = this.shockLevel[i], blood = this.bloodVolume[i];
    mob = Math.max(mob, (1 - blood / 100) * 0.6, shock * 0.3, this.painOut[i] ? 0.5 : 0);
    // a major organ (not yet down): worse the closer the collapse
    if (this.collapseAt[i] && !(this.organsFixed[i] & MAJOR & this.organs[i])) mob = Math.max(mob, 0.45 + 0.4 * Math.max(0, 1 - (this.collapseAt[i] - time) / 15));
    if (this.adrenUntil[i] > time) mob = Math.min(mob, 0.15);
    this.mobilityPenalty[i] = Math.min(1, mob);
    // arms: shaky aim, one arm (pistol / single hand only), none
    const armL = (lost & ARM_L_REGS) !== 0 || (bo & ARM_BONES_L) !== 0, armR = (lost & ARM_R_REGS) !== 0 || (bo & ARM_BONES_R) !== 0;
    s.oneArm = armL !== armR || (armL && armR);
    s.noArms = (lost & (1 << Reg.HAND_L) || lost & (1 << Reg.FARM_L) || lost & (1 << Reg.UARM_L)) !== 0 && (lost & ARM_R_REGS) !== 0;
    const arms = ((hurt & ARM_L_REGS) ? 1 : 0) + ((hurt & ARM_R_REGS) ? 1 : 0) + (armL ? 1 : 0) + (armR ? 1 : 0);
    const R = this.game.recoil;
    if (R) R.armSway[i] = 1 + arms * 0.6 + shock * 0.4 + (this.dazeUntil[i] > time ? 0.8 : 0);
    s.mobility = 1 - this.mobilityPenalty[i] * 0.9;
    s.crawl = this.mobilityPenalty[i] >= 0.8;
    s.tripRisk = legBroken ? 0.35 : legHurt ? 0.08 : 0;
  }

  /** Movement speed multiplier (soldier controllers). */
  speedMul(i: number): number { return i >= 0 && i < N ? 1 - this.mobilityPenalty[i] * 0.9 : 1; }
  /** Both legs out: the soldier can only crawl. */
  crawling(i: number): boolean { return i >= 0 && i < N && this.mobilityPenalty[i] >= 0.8; }
  critical(i: number): boolean {
    return i >= 0 && i < N && (this.bloodVolume[i] < CRITICAL_BLOOD || ((this.organs[i] & ~this.organsFixed[i]) !== 0 && this.bleedRate[i] > 0) || (this.bones[i] & ~this.splinted[i] & (Bone.SPINE | Bone.SKULL)) !== 0);
  }

  // ------------------------------------------------------------------------------------------ treatment

  /**
   * The care a condition needs: 1 self (bleeds on reachable limbs, burns, pain), 2 a friend (trunk dressings, chest
   * seal, splints on arms / legs, a casualty who cannot use his hands), 3 a medic (heart, lungs, abdominal organs,
   * spine, skull, ribs, a lost limb, a transfusion).
   */
  tierNeeded(i: number): number {
    const open = this.organs[i] & ~this.organsFixed[i], bo = this.bones[i] & ~this.splinted[i];
    if (open & (Organ.HEART | Organ.LIVER | Organ.SPLEEN | Organ.KIDNEY | Organ.SPINAL_CORD | Organ.LUNG_L | Organ.LUNG_R) || bo & (Bone.SPINE | Bone.SKULL | Bone.RIBS) || (this.lostMask[i] & ~this.tqMask[i] & this.hurtMask[i]) || this.bloodVolume[i] < CRITICAL_BLOOD) return 3;
    const untreatedTrunk = (this.hurtMask[i] & ((1 << Reg.CHEST) | (1 << Reg.ABDOMEN) | (1 << Reg.NECK))) & ~this.dressMask[i];
    if (untreatedTrunk || bo & (Bone.THIGH_L | Bone.THIGH_R | Bone.UARM_L | Bone.UARM_R | Bone.SHIN_L | Bone.SHIN_R) || this.game.soldiers[i]?.noArms || this.game.soldiers[i]?.downed) return 2;
    return 1;
  }

  /** Splints / sets a broken bone (healed fast: BONE_HEAL seconds). */
  splint(i: number, bone: number): boolean {
    if (!(this.bones[i] & bone) || (this.splinted[i] & bone)) return false;
    this.splinted[i] |= bone; this.stats.splints++;
    const k = 31 - Math.clz32(bone);
    this.boneHealAt[i * BONES + k] = this.game.time + BONE_HEAL[k];
    return true;
  }

  /** Tourniquets on every arterial limb / stump. */
  tourniquet(i: number): boolean {
    let did = false;
    const b = i * REGIONS;
    for (let r = 5; r < REGIONS; r++) if (this.regBleed[b + r] >= 1.0 && !(this.tqMask[i] & (1 << r))) { this.tqMask[i] |= 1 << r; did = true; }
    if (did) { this.wounds[i] |= Wound.TQ; this.stats.tourniquets++; this.recomputeBleed(i); }
    return did;
  }

  /** Dressings on the open wounds (`trunk`: the chest, belly and neck too — a friend's job). */
  dress(i: number, trunk: boolean): boolean {
    const b = i * REGIONS;
    let did = false;
    for (let r = 0; r < REGIONS; r++) {
      if (this.regBleed[b + r] <= 0 || (this.dressMask[i] & (1 << r))) continue;
      if (!trunk && (r === Reg.CHEST || r === Reg.ABDOMEN || r === Reg.NECK || r === Reg.PELVIS)) continue;
      this.dressMask[i] |= 1 << r; did = true;
    }
    if (did) { this.wounds[i] |= Wound.DRESSED; this.stats.dressings++; this.recomputeBleed(i); }
    return did;
  }

  /**
   * Medic treatment (medical.healCap): tier 1–2 — tourniquets, dressings, splints, airway; tier 3 (a medic, or a
   * Tier-2 facility) — the organs stabilised (heart, lungs decompressed, abdominal packing), spine / skull / ribs set,
   * the stumps closed, a transfusion. Returns true if anything was done.
   */
  treat(patient: any, tier2: boolean, tier = tier2 ? 3 : 2): boolean {
    const i = patient.id;
    if (i < 0 || i >= N) return false;
    let did = this.tourniquet(i);
    did = this.dress(i, tier >= 2) || did;
    if (this.airwayPatency[i] < 0.8 && !(this.wounds[i] & Wound.AIRWAY_MANAGED) && tier >= 2) { this.wounds[i] |= Wound.AIRWAY_MANAGED; this.airwayPatency[i] = 0.9; this.stats.airways++; did = true; }
    const limbBones = Bone.UARM_L | Bone.UARM_R | Bone.FARM_L | Bone.FARM_R | Bone.HAND_L | Bone.HAND_R | Bone.THIGH_L | Bone.THIGH_R | Bone.SHIN_L | Bone.SHIN_R | Bone.FOOT_L | Bone.FOOT_R;
    for (let k = 0; k < BONES; k++) {
      const bit = 1 << k;
      if (!(this.bones[i] & bit) || (this.splinted[i] & bit)) continue;
      if ((bit & limbBones && tier >= 2) || tier >= 3) did = this.splint(i, bit) || did;
    }
    if (tier >= 3) {
      const open = this.organs[i] & ~this.organsFixed[i];
      if (open) {
        this.organsFixed[i] |= open; did = true;
        if (open & Organ.HEART) this.heartHealed[i] = 1;
        this.collapseAt[i] = 0;
      }
      // the stumps closed
      const stumps = this.lostMask[i] & this.hurtMask[i];
      if (stumps) { this.tqMask[i] |= stumps; this.dressMask[i] |= stumps; did = true; }
      if (this.heartAt[i]) this.heartAt[i] = 0;
      this.skullAt[i] = 0;
      this.recomputeBleed(i);
      if (this.bloodVolume[i] < 80) { this.bloodVolume[i] = Math.min(90, this.bloodVolume[i] + 35); this.stats.transfusions++; did = true; }
      this.shockLevel[i] *= 0.3; this.wounds[i] &= ~Wound.CRITICAL;
    }
    this.derive(patient);
    return did;
  }

  /**
   * Bleed rate from the open wounds. A tourniquet stops a limb's bleeding below it; a dressing cuts a region to 20 %
   * (the bag items' summary bits TQ / DRESSED put them on wherever they reach).
   */
  recomputeBleed(i: number): void {
    const w = this.wounds[i], b = i * REGIONS;
    if (w & Wound.TQ) for (let r = 5; r < REGIONS; r++) if (this.regBleed[b + r] >= 1.0) this.tqMask[i] |= 1 << r;
    if (w & Wound.DRESSED) for (let r = 0; r < REGIONS; r++) if (this.regBleed[b + r] > 0 && this.regBleed[b + r] < 1.0) this.dressMask[i] |= 1 << r;
    const fixed = this.organsFixed[i];
    let rate = 0;
    for (let r = 0; r < REGIONS; r++) {
      const v = this.regBleed[b + r];
      if (v <= 0) continue;
      if (this.tqMask[i] & (1 << r)) continue;
      rate += this.dressMask[i] & (1 << r) ? v * 0.2 : v;
    }
    // stabilised organs bleed little
    if (fixed) rate *= 0.6;
    this.bleedRate[i] = rate;
  }

  // ------------------------------------------------------------------------------------------ physiology tick

  /**
   * 2 Hz physiology: bleeding, shock, airway decay, pain refill, the heart's clock, the skull's, major organs'
   * collapse, bones knitting, adrenaline; down / arrest / death decisions (through field-ops and combat).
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
      // pain refills (slowly after a helmet hit, not while burning); out of it until full again
      if (this.burn[i] <= 0.3) this.pain[i] = Math.min(1, this.pain[i] + h * (this.painSlowUntil[i] > time ? 0.025 : 0.06) * (s.painT > time ? 1.6 : 1));
      if (this.painOut[i] && this.pain[i] >= 1) this.painOut[i] = 0;
      // bones knit
      const sp = this.splinted[i];
      if (sp) for (let k = 0; k < BONES; k++) if ((sp & (1 << k)) && time >= this.boneHealAt[i * BONES + k]) { this.bones[i] &= ~(1 << k); this.splinted[i] &= ~(1 << k); }
      const rate = this.bleedRate[i];
      // Self-aid (IFAK): a conscious soldier with a working arm gets his own tourniquet on an arterial limb wound
      // a few seconds after the hit.
      if (!s.isPlayer && !s.downed && !s.noArms && time - (s.lastDamageTime || 0) > 4 && this.tourniquet(i)) this.stats.selfAid++;
      const stable = M && (M.stableUntil[i] > time || (s.vehicle && s.vehicle.def.medical));
      if (!stable && rate > 0) this.bloodVolume[i] = Math.max(0, this.bloodVolume[i] - rate * h);
      // A compromised airway worsens unmanaged (a sucking chest wound) and feeds shock.
      if (!(this.wounds[i] & Wound.AIRWAY_MANAGED) && this.airwayPatency[i] < 1 && (this.organs[i] & (Organ.LUNG_L | Organ.LUNG_R) & ~this.organsFixed[i])) this.airwayPatency[i] = Math.max(0, this.airwayPatency[i] - 0.006 * h);
      const loss = 1 - this.bloodVolume[i] / 100;
      this.shockLevel[i] = Math.min(1, Math.max(this.shockLevel[i] * Math.exp(-0.02 * h), loss * 1.4 + (1 - this.airwayPatency[i]) * 0.5));
      this.derive(s);
      s.vital = s.health = this.vitality(i);
      // deaths the clock decides
      const heartOpen = this.heartAt[i] && !(this.organsFixed[i] & Organ.HEART);
      if (heartOpen && time - this.heartAt[i] > HEART_DEATH && !stable) { this.stats.deaths.heart++; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'CARDIAC TAMPONADE'); continue; }
      if (this.skullAt[i] && (this.bones[i] & ~this.splinted[i] & Bone.SKULL) && time - this.skullAt[i] > 40 && !stable) { this.stats.deaths.skull++; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'SKULL FRACTURE'); continue; }
      if (this.bloodVolume[i] <= 4) { this.stats.bledOut++; this.stats.deaths.blood++; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'BLED OUT'); continue; }
      // adrenaline wears off: back down if the body says so
      if (this.adrenUntil[i] && time > this.adrenUntil[i]) { this.adrenUntil[i] = 0; if (this.mustBeDown(i) && FO) FO.down(s, 'COLLAPSED', true); }
      // down: unconscious, a heart's vignette closed, a collapse, a spine — bots and the player alike
      if (!s.downed && FO && this.mustBeDown(i)) this.goDown(s, this.bloodVolume[i] < UNCONSCIOUS_BLOOD ? 'BLOOD LOSS' : 'COLLAPSED');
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

  /** Down (field-ops' casualty path), and maybe the adrenaline to get back up for a while. */
  goDown(s: any, why: string): boolean {
    const g = this.game, FO = g.fieldOps, i = s.id, time = g.time;
    if (!FO || !FO.down(s, why, true)) return false;
    this.stats.downs++;
    // ADRENALINE: near death, once a life — up and running for ~12 s, the limps ignored (not with a broken spine,
    // no legs, or unconscious from blood)
    const bo = this.bones[i] & ~this.splinted[i];
    const able = !(bo & (Bone.SPINE | Bone.SKULL)) && !(this.lostMask[i] & (LEG_L_REGS | LEG_R_REGS)) && this.bloodVolume[i] > 22 && !((bo & LEG_BONES_L) && (bo & LEG_BONES_R));
    if (able && !this.adrenUsed[i] && hash01(Math.floor(time * 31), i) < 0.4) {
      this.adrenUsed[i] = 1; this.adrenUntil[i] = time + 12; this.stats.adrenaline++;
      // a healed heart wound: the heart has to be steadied (the player: the timing minigame; a bot: a coin)
      if (this.heartHealed[i]) {
        if (s.isPlayer) { s.heartGame = time; }
        else if (hash01(i, Math.floor(time)) < 0.3) { this.stats.heartAttacks++; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'HEART ATTACK'); return true; }
      }
      FO.rise(s);
      s.adrenT = this.adrenUntil[i];
      this.derive(s);
    }
    return true;
  }

  /** Copies soldier a's whole body state onto soldier b (the player's body handed to an NPC: hospital.js). */
  copyState(a: any, b: any): void {
    const i = a.id, j = b.id;
    if (i < 0 || j < 0 || i >= N || j >= N) return;
    const self = this as any;
    for (const k of Object.keys(self)) {
      const arr = self[k];
      if (!ArrayBuffer.isView(arr) || k === 'stats') continue;
      const per = (arr as any).length / N;
      if (per !== Math.floor(per) || per < 1) continue;
      for (let q = 0; q < per; q++) (arr as any)[j * per + q] = (arr as any)[i * per + q];
    }
    this.derive(b);
  }

  /** The player's heartbeat minigame result. */
  heartResult(s: any, ok: boolean): void {
    s.heartGame = 0;
    if (!ok) { this.stats.heartAttacks++; this.game.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'HEART ATTACK'); }
  }

  /** CPR success (medical.cprTick): compressions restored circulation; a little volume back from the fluids. */
  revived(i: number): void { if (i >= 0 && i < N) { this.bloodVolume[i] = Math.max(this.bloodVolume[i], ARREST_BLOOD + 8); this.airwayPatency[i] = Math.max(this.airwayPatency[i], 0.7); } }

  /** Ambulance / Medical Tent / hospital delivery: surgery and transfusion (a lost limb stays lost). */
  hospital(s: any): void {
    const i = s.id;
    this.treat(s, true, 3);
    this.bloodVolume[i] = Math.max(this.bloodVolume[i], 85);
    for (let r = 0; r < REGIONS; r++) if (!(this.lostMask[i] & (1 << r))) this.regBleed[i * REGIONS + r] = 0;
    this.hurtMask[i] &= this.lostMask[i];
    this.organs[i] = 0; this.organsFixed[i] = 0; this.heartAt[i] = 0; this.collapseAt[i] = 0;
    this.recomputeBleed(i);
    this.derive(s);
  }

  /** A short readout of what is wrong (HUD, medic prompts). Allocates (UI rate only). */
  conditions(i: number): string[] {
    const out: string[] = [];
    const open = this.organs[i] & ~this.organsFixed[i], bo = this.bones[i];
    for (let k = 0; k < 9; k++) if (open & (1 << k)) out.push(`${ORGAN_NAMES[k]} INJURY`);
    for (let k = 0; k < BONES; k++) if (bo & (1 << k)) out.push(`${BONE_NAMES[k]} ${(this.splinted[i] & (1 << k)) ? 'SPLINTED' : 'BROKEN'}`);
    const L = this.lostMask[i];
    for (let r = 0; r < REGIONS; r++) if (L & (1 << r) && !(L & (1 << (r === Reg.HAND_L || r === Reg.FARM_L ? Reg.UARM_L : r === Reg.HAND_R || r === Reg.FARM_R ? Reg.UARM_R : r === Reg.FOOT_L || r === Reg.SHIN_L ? Reg.THIGH_L : r === Reg.FOOT_R || r === Reg.SHIN_R ? Reg.THIGH_R : 31)) & ~(1 << r))) out.push(`${REG_NAMES[r]} LOST`);
    const b = i * REGIONS;
    let art = 0, vein = 0;
    for (let r = 0; r < REGIONS; r++) { const v = this.regBleed[b + r]; if (v <= 0 || (this.tqMask[i] & (1 << r))) continue; if (v >= 1.2) art++; else if (v >= 0.35) vein++; }
    if (art) out.push(`ARTERIAL BLEEDING ×${art}`);
    if (vein) out.push(`HEAVY BLEEDING ×${vein}`);
    if (this.airwayPatency[i] < 0.6) out.push('CAN\'T BREATHE');
    if (this.painOut[i]) out.push('IN SHOCK (PAIN)');
    if (this.burn[i] > 0) out.push('ON FIRE');
    return out;
  }

  /** LOG / COM telemetry for a critical casualty, and the MEDEVAC flag through medical.medicCall. */
  private telemetry(s: any): void {
    const g = this.game, R = g.radioDialogue, M = g.fieldOps && g.fieldOps.medical, i = s.id;
    const open = this.organs[i] & ~this.organsFixed[i];
    const what = open ? ORGAN_NAMES[31 - Math.clz32(open & -open)] : this.lostMask[i] ? 'TRAUMATIC AMPUTATION' : this.bones[i] ? 'FRACTURES' : 'HAEMORRHAGE';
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

  /** Legacy entry (zone-based) for callers without a hit point: a wound in the coarse zone. */
  hit(s: any, zone: number, damage: number, arm: boolean): number {
    const reg = zone === Zone.HEAD_BRAIN ? Reg.HEAD : zone === Zone.THORAX_CARDIOPULMONARY ? Reg.CHEST : zone === Zone.ABDOMEN ? Reg.ABDOMEN
      : zone === Zone.LIMB_ARTERIAL_L || zone === Zone.LIMB_SKELETAL_L ? (arm ? Reg.FARM_L : Reg.THIGH_L) : (arm ? Reg.FARM_R : Reg.THIGH_R);
    const out = this.wound(s, reg, roundClass(damage), Math.floor(this.game.time * 977) + s.id * 31);
    return this.outcome(s, out);
  }
}
