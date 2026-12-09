/**
 * The soldier's body: a 14-body active ragdoll (xpbd-rig.ts) and the motor control that keeps it alive.
 *
 * Nothing here poses a bone. The controller only decides what each muscle is trying to do this frame; gravity,
 * contacts, joint limits and the muscles' finite strength decide what actually happens.
 *
 *  - Standing / walking / running: each stance leg is a springy strut (a virtual force at the hip realised as
 *    knee and ankle torques, Jᵀ·F) that carries his weight and, running, launches him; the stance hip holds the
 *    pelvis upright and turned his way (SIMBICON), cancelling what the swing hip and the waist do to it.
 *    Balance and speed come from where he puts his feet (Raibert): each swing foot is placed ahead of where his
 *    centre of mass will be, corrected by how far his speed is off the speed he wants. Standing, he steps whenever
 *    his capture point leaves his feet — so a shove, a turn or a slope makes him step.
 *  - The swing leg reaches for its footstep through hip, knee and ankle muscles (the target from two-bone IK).
 *  - Arms: the weapon is a body held at the grip by the right hand (a joint) and at the handguard by the left (a
 *    soft joint). Shoulder and elbow muscles reach for where the hold wants the hands; the wrist turns the weapon
 *    onto the aim. Gravity is compensated feed-forward, so the arms are loose (low gains) and still hold the gun.
 *  - Spine and neck: the waist leans and twists the chest, the neck turns the head to look.
 *  - Muscle tone scales everything: 1 alive, low when unconscious, 0 dead (a true ragdoll).
 *
 * Rig frame: feet at the origin, +y up, +z forward, +x his left.
 */
import * as THREE from 'three';
import { RigStore, qmul, qconjMul, qmulConj, qrot, qlog, qexp, qbasis, qyaw } from './xpbd-rig.ts';
import type { Skeleton, GroundFn, WallFn } from './xpbd-rig.ts';
import { RIG, holdWeapon } from '../entities/soldier-rig.js';

// ---------------------------------------------------------------- skeleton

export const Bd = {
  PELVIS: 0, TORSO: 1, HEAD: 2, UARM_L: 3, FARM_L: 4, UARM_R: 5, FARM_R: 6,
  THIGH_L: 7, SHIN_L: 8, FOOT_L: 9, THIGH_R: 10, SHIN_R: 11, FOOT_R: 12, GUN: 13,
} as const;
export const NB = 14;
export const Jt = {
  WAIST: 0, NECK: 1, SHO_L: 2, ELB_L: 3, SHO_R: 4, ELB_R: 5, HIP_L: 6, KNEE_L: 7, ANK_L: 8, HIP_R: 9, KNEE_R: 10, ANK_R: 11,
  GRIP: 12, SUPPORT: 13,
} as const;

const HIP_Y = RIG.hipY - RIG.hipDrop;                 // hip joint height standing straight (0.81)
const KNEE_Y = HIP_Y - RIG.thigh, ANKLE_Y = KNEE_Y - RIG.shin; // 0.41, 0.02
const WAIST_Y = RIG.hipY + RIG.waist, NECK_Y = WAIST_Y + RIG.neck, SHO_Y = WAIST_Y + RIG.shoulderY;
const ELB_Y = SHO_Y - RIG.upperArm, HAND_Y = ELB_Y - RIG.foreArm + 0.01;
/** Joint pivots in the rig frame. */
export const JP = {
  pelvis: [0, RIG.hipY, 0], waist: [0, WAIST_Y, 0], neck: [0, NECK_Y, 0],
  shoL: [RIG.shoulderX, SHO_Y, 0], elbL: [RIG.shoulderX, ELB_Y, 0], palmL: [RIG.shoulderX, HAND_Y, 0.03],
  shoR: [-RIG.shoulderX, SHO_Y, 0], elbR: [-RIG.shoulderX, ELB_Y, 0], palmR: [-RIG.shoulderX, HAND_Y, 0.03],
  hipL: [RIG.hipX, HIP_Y, 0], kneeL: [RIG.hipX, KNEE_Y, 0], ankL: [RIG.hipX, ANKLE_Y, 0],
  hipR: [-RIG.hipX, HIP_Y, 0], kneeR: [-RIG.hipX, KNEE_Y, 0], ankR: [-RIG.hipX, ANKLE_Y, 0],
};
const mid = (a: number[], b: number[], k = 0.5) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
/** Body centres of mass in the rig frame. */
const COM: number[][] = [
  [0, 0.9, 0], [0, 1.22, 0.01], [0, NECK_Y + 0.14, 0.01],
  mid(JP.shoL, JP.elbL), mid(JP.elbL, JP.palmL, 0.4), mid(JP.shoR, JP.elbR), mid(JP.elbR, JP.palmR, 0.4),
  mid(JP.hipL, JP.kneeL, 0.45), mid(JP.kneeL, JP.ankL, 0.42), [RIG.hipX, ANKLE_Y, 0.05],
  mid(JP.hipR, JP.kneeR, 0.45), mid(JP.kneeR, JP.ankR, 0.42), [-RIG.hipX, ANKLE_Y, 0.05],
  [-RIG.shoulderX, 1.0, 0.3],
];
const MASS = [12, 30, 5.5, 2.3, 1.9, 2.3, 1.9, 9.5, 4.2, 1.3, 9.5, 4.2, 1.3, 3.5];
// (principal inertia; small limbs regularized to ≥ 0.012 kg·m² about every axis for the solver)
const INERTIA = [
  [0.08, 0.142, 0.142], [0.78, 0.556, 1.025], [0.03, 0.03, 0.03],
  [0.02, 0.012, 0.02], [0.018, 0.012, 0.018], [0.02, 0.012, 0.02], [0.018, 0.012, 0.018],
  [0.138, 0.03, 0.138], [0.056, 0.012, 0.056], [0.012, 0.012, 0.012],
  [0.138, 0.03, 0.138], [0.056, 0.012, 0.056], [0.012, 0.012, 0.012],
  [0.19, 0.19, 0.02],
];
type L6 = [number, number, number, number, number, number];
const FREE: L6 = [-9, 9, -9, 9, -9, 9];
/** Joints: parent, child, pivot, limits [swing x lo/hi, swing z lo/hi, twist lo/hi] (child about its bone axis). */
const JOINTS: [number, number, number[], L6][] = [
  [Bd.PELVIS, Bd.TORSO, JP.waist, [-0.5, 1.3, -0.45, 0.45, -0.8, 0.8]],
  [Bd.TORSO, Bd.HEAD, JP.neck, [-0.8, 0.9, -0.5, 0.5, -1.2, 1.2]],
  [Bd.TORSO, Bd.UARM_L, JP.shoL, [-3.0, 0.9, -0.4, 2.8, -1.4, 1.4]],
  [Bd.UARM_L, Bd.FARM_L, JP.elbL, [-2.6, 0, -0.05, 0.05, -1.3, 1.3]],
  [Bd.TORSO, Bd.UARM_R, JP.shoR, [-3.0, 0.9, -2.8, 0.4, -1.4, 1.4]],
  [Bd.UARM_R, Bd.FARM_R, JP.elbR, [-2.6, 0, -0.05, 0.05, -1.3, 1.3]],
  [Bd.PELVIS, Bd.THIGH_L, JP.hipL, [-2.1, 0.55, -0.35, 0.9, -0.6, 0.6]],
  [Bd.THIGH_L, Bd.SHIN_L, JP.kneeL, [0, 2.5, -0.03, 0.03, -0.1, 0.1]],
  [Bd.SHIN_L, Bd.FOOT_L, JP.ankL, [-0.75, 0.8, -0.35, 0.35, -0.3, 0.3]],
  [Bd.PELVIS, Bd.THIGH_R, JP.hipR, [-2.1, 0.55, -0.9, 0.35, -0.6, 0.6]],
  [Bd.THIGH_R, Bd.SHIN_R, JP.kneeR, [0, 2.5, -0.03, 0.03, -0.1, 0.1]],
  [Bd.SHIN_R, Bd.FOOT_R, JP.ankR, [-0.75, 0.8, -0.35, 0.35, -0.3, 0.3]],
  [Bd.FARM_R, Bd.GUN, JP.palmR, FREE],
  [Bd.FARM_L, Bd.GUN, JP.palmL, FREE],
];
/** Contact spheres: body, offset from its COM (rig rest), radius. Feet: heel and toe corners carry the stance. */
const CONTACTS: [number, number[], number][] = [];
{
  const add = (b: number, p: number[], r: number) => CONTACTS.push([b, [p[0] - COM[b][0], p[1] - COM[b][1], p[2] - COM[b][2]], r]);
  for (const [b, ax] of [[Bd.FOOT_L, RIG.hipX], [Bd.FOOT_R, -RIG.hipX]] as [number, number][]) {
    for (const dx of [-0.045, 0.045]) { add(b, [ax + dx, 0.02, -0.06], 0.02); add(b, [ax + dx, 0.02, 0.17], 0.02); }
  }
  add(Bd.PELVIS, [0.1, 0.86, -0.02], 0.1); add(Bd.PELVIS, [-0.1, 0.86, -0.02], 0.1);
  add(Bd.TORSO, [0, 1.06, 0.02], 0.15); add(Bd.TORSO, [0.13, 1.33, 0], 0.13); add(Bd.TORSO, [-0.13, 1.33, 0], 0.13);
  add(Bd.HEAD, [0, NECK_Y + 0.15, 0.02], 0.12);
  for (const [u, f, sh, el, pa] of [[Bd.UARM_L, Bd.FARM_L, JP.shoL, JP.elbL, JP.palmL], [Bd.UARM_R, Bd.FARM_R, JP.shoR, JP.elbR, JP.palmR]] as [number, number, number[], number[], number[]][]) {
    add(u, mid(sh, el, 0.15), 0.055); add(u, el, 0.05); add(f, mid(el, pa, 0.5), 0.045); add(f, pa, 0.045);
  }
  for (const [t, s, hp, kn, an] of [[Bd.THIGH_L, Bd.SHIN_L, JP.hipL, JP.kneeL, JP.ankL], [Bd.THIGH_R, Bd.SHIN_R, JP.hipR, JP.kneeR, JP.ankR]] as [number, number, number[], number[], number[]][]) {
    add(t, mid(hp, kn, 0.3), 0.08); add(t, kn, 0.065); add(s, mid(kn, an, 0.5), 0.055);
  }
  add(Bd.GUN, [-RIG.shoulderX, 1.0, 0.0], 0.035); add(Bd.GUN, [-RIG.shoulderX, 1.0, 0.6], 0.03);
}
/** First contact sphere of each foot (4 each) — stance detection. */
export const FOOT_C = [0, 4];

export function bipedSkeleton(): Skeleton {
  const nj = JOINTS.length, nc = CONTACTS.length;
  const sk: Skeleton = {
    nb: NB, parent: new Int8Array(nj), child: new Int8Array(nj), anchorP: new Float64Array(nj * 3), anchorC: new Float64Array(nj * 3),
    limits: new Float64Array(nj * 6), mass: new Float64Array(NB), inertia: new Float64Array(NB * 3),
    cBody: new Int8Array(nc), cOff: new Float64Array(nc * 3), cRad: new Float64Array(nc), rest: new Float64Array(NB * 3),
  };
  for (let b = 0; b < NB; b++) {
    sk.mass[b] = MASS[b];
    for (let a = 0; a < 3; a++) { sk.inertia[b * 3 + a] = INERTIA[b][a]; sk.rest[b * 3 + a] = COM[b][a]; }
  }
  JOINTS.forEach(([p, c, pv, lim], j) => {
    sk.parent[j] = p; sk.child[j] = c;
    for (let a = 0; a < 3; a++) { sk.anchorP[j * 3 + a] = pv[a] - COM[p][a]; sk.anchorC[j * 3 + a] = pv[a] - COM[c][a]; }
    for (let a = 0; a < 6; a++) sk.limits[j * 6 + a] = lim[a];
  });
  CONTACTS.forEach(([b, off, r], c) => { sk.cBody[c] = b; sk.cRad[c] = r; for (let a = 0; a < 3; a++) sk.cOff[c * 3 + a] = off[a]; });
  return sk;
}

// ---------------------------------------------------------------- muscles

/** Gains per joint: Kp (N·m/rad), Kd (N·m·s/rad), strength (N·m). */
const KP = [900, 70, 160, 110, 160, 110, 600, 420, 140, 600, 420, 140, 140, 0];
const KD = [60, 5, 9, 5, 9, 5, 70, 35, 6, 70, 35, 6, 4, 0];
const TMAX = [450, 45, 110, 80, 110, 80, 350, 420, 160, 350, 420, 160, 70, 0];

/** Command modes. */
export const Mode = { LOCO: 0, LIMP: 1, FALLEN: 2, GETUP: 3 } as const;
/** Gait phases: both feet down, or swinging the left / right foot. */
export const Gait = { DOUBLE: 0, SWING_L: 1, SWING_R: 2, FLIGHT: 3 } as const;

const G = 9.81;
const _a = new Float64Array(4), _b = new Float64Array(4), _c = new Float64Array(4), _d = new Float64Array(4);
const _v = new Float64Array(3), _w = new Float64Array(3), _p = new Float64Array(3), _e = new Float64Array(3);
const _att = new Float64Array(3);
const _hip = new Float64Array(3), _knee = new Float64Array(3), _ank = new Float64Array(3), _tgt = new Float64Array(3);
const _sh = new Float64Array(3), _el = new Float64Array(3), _hd = new Float64Array(3), _gq = new Float64Array(4);
const _qT = new Float64Array(NB * 4);
const _gnd = new Float64Array(3);
const _W = new THREE.Matrix4(), _MAG = new THREE.Matrix4(), _RH = new THREE.Vector3(), _LH = new THREE.Vector3();
const _M4 = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _P3 = new THREE.Vector3(), _S3 = new THREE.Vector3();
const _hold = { reloadT: -1, empty: false, loaded: true, sprint: 0, low: 0, kick: 0, ads: 0, fp: false };

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const angWrap = (a: number) => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };

export class Biped {
  readonly S: RigStore;
  readonly cap: number;
  // commands (per rig)
  /** Desired velocity (x, z) m/s, body facing yaw, aim yaw / pitch, crouch 0..1, sprint 0/1, muscle tone 0..1. */
  readonly cmdV: Float64Array; readonly cmdYaw: Float64Array; readonly aimYaw: Float64Array; readonly aimPitch: Float64Array;
  readonly crouch: Float64Array; readonly sprint: Uint8Array; readonly tone: Float64Array; readonly lowReady: Float64Array;
  /** Wounds: per-limb weakness 0..1 (leg L, leg R, arm L, arm R), healing back over seconds; shock 0..1 dips all tone. */
  readonly hurt: Float64Array; readonly shk: Float64Array; readonly stun: Float64Array;
  /** Weapon model per rig (weapon-models entry) and its hold state (reload progress, empty, loaded). */
  readonly model: any[]; readonly reloadT: Float64Array; readonly reloadEmpty: Uint8Array; readonly loaded: Uint8Array;
  /** Support hand on the handguard (0 = off: reloading, signalling, hands busy). */
  readonly support: Uint8Array;
  // state
  readonly mode: Uint8Array; readonly gait: Uint8Array; readonly gt: Float64Array; readonly gT: Float64Array;
  readonly lift: Float64Array; readonly tgt: Float64Array; readonly lastSwing: Uint8Array; readonly modeT: Float64Array;
  /** Measured: COM (3), COM velocity (3), ground height under the COM, feet in contact (bit 0 left, 1 right). */
  readonly com: Float64Array; readonly comV: Float64Array; readonly ground: Float64Array; readonly gSlope: Float64Array; readonly feet: Uint8Array;
  /** Gun COM in the model frame per rig. */
  readonly gunCom: Float64Array;
  /** Per rig: stance share of each leg (weight fraction) this frame. */
  readonly share: Float64Array;
  /** Desired pelvis orientation (world) and height above ground. */
  readonly pelQ: Float64Array; readonly pelH: Float64Array;
  /** Swing ankle: where it should be this frame and how fast it should move (world). */
  readonly swP: Float64Array; readonly swV: Float64Array;
  /** The explicit torque the swing foot servo puts on the pelvis this substep (the stance hip cancels it). */
  readonly swTau: Float64Array; readonly upTau: Float64Array;
  /** The velocity he is actually going for: the command, at the acceleration a body can manage. */
  readonly vC: Float64Array;
  /** Running (flight phases), its contact and flight times. */
  readonly running: Uint8Array; readonly tc: Float64Array; readonly tf: Float64Array;
  /** Double support left before the next swing, and which foot swings then. */
  readonly ds: Float64Array; readonly dsNext: Uint8Array;
  /** Time spent toppled (fall detection); get-up start (pelvis x, height, z, yaw). */
  readonly fallT: Float64Array; readonly gu: Float64Array;
  /** Residual control: the path he means to be on (COM x, z), time off the ground, balance (0 staggered … 1). */
  readonly ref: Float64Array; readonly follow: Uint8Array; readonly air: Float64Array; readonly bal: Float64Array;
  /** Stats. */
  stats = { steps: 0, falls: 0, getups: 0, frames: 0 };
  ground_: GroundFn;
  wall_: WallFn | null = null;
  totalMass = 0; bodyMass = 0;
  /** running: share of the stance height spring kept in the bounce (restores height lost stride by stride) */
  kRunH = 0.604;
  /** fallen if the hips stay this low (m above the ground) */
  lowH = 0.3;
  /** running: where the pushed-off leg trails (behind the hip, below it: a smaller drop folds the knee more) */
  rBack = 0.375; rFold = 0.697;
  /** Wound healing rates (per second): limb weakness, shock. */
  hurtHeal = 0.22; shkHeal = 1.1;
  /** muscle stiffness by group (× the base tables) and extra damping */
  gNeck = 4.28; gWaist = 0.839; gArm = 3.01; gGrip = 0.5; gLeg = 1.34; gAnkle = 0.848; gDamp = 1.05;
  /** Tuning (exposed for the lab). */
  kpStand = 23.7; kdStand = 15; kvMove = 0.922; kStance = 0.6; kSwing = 0.437; swKp = 699; swKd = 67.7; swMax = 438; dsT = 0.1;
  footR = 0.0954; kCounter = 0; assistYaw = 316; thr = 0.309; hDrop = 0; toeOff = 0.0334; hurry = 2.54; getUpT = 1.4; rReach = 0.208; kAx = 0.45; kAxRun = 0; vLead = 1.36;
  /** Residual root control budgets (fractions of body weight; torque N·m) and gains. */
  rH = 0.508; rV = 0.729; rT = 437; rKp = 48.7; rKd = 12.9; rKpV = 109; rKdV = 25; rKpT = 2000; rKdT = 94.6; refMax = 0.3; tf0 = 0.000454; tfk = 0.00555; fallUp = 0.45; kph = 3000; kdh = 2500; fyMax = 2.9;
  gT0 = 0.319; gTk = 0.0316; gTmin = 0.216; W0 = 0.144; clr0 = 0.108; kpa = 2395; kda = 118; attMax = 1113; aMax = 3; runV = 2.27; kvRun = 0.3;
  /** Debug: never start a step. */
  noStep = false;
  /** Debug: step in place forever, feet under the hips. */
  march = false;
  /** Debug probes (rig 0). */
  readonly dbg = new Float64Array(16);

  constructor(cap: number, ground: GroundFn) {
    this.S = new RigStore(bipedSkeleton(), cap);
    this.cap = cap;
    this.ground_ = ground;
    this.cmdV = new Float64Array(cap * 2); this.cmdYaw = new Float64Array(cap); this.aimYaw = new Float64Array(cap); this.aimPitch = new Float64Array(cap);
    this.crouch = new Float64Array(cap); this.sprint = new Uint8Array(cap); this.tone = new Float64Array(cap).fill(1); this.lowReady = new Float64Array(cap);
    this.hurt = new Float64Array(cap * 4); this.shk = new Float64Array(cap); this.stun = new Float64Array(cap);
    this.model = new Array(cap).fill(null); this.reloadT = new Float64Array(cap).fill(-1); this.reloadEmpty = new Uint8Array(cap); this.loaded = new Uint8Array(cap).fill(1);
    this.support = new Uint8Array(cap).fill(1);
    this.mode = new Uint8Array(cap); this.gait = new Uint8Array(cap); this.gt = new Float64Array(cap); this.gT = new Float64Array(cap).fill(0.35);
    this.lift = new Float64Array(cap * 6); this.tgt = new Float64Array(cap * 6); this.lastSwing = new Uint8Array(cap); this.modeT = new Float64Array(cap);
    this.com = new Float64Array(cap * 3); this.comV = new Float64Array(cap * 3); this.ground = new Float64Array(cap); this.gSlope = new Float64Array(cap * 2); this.feet = new Uint8Array(cap);
    this.gunCom = new Float64Array(cap * 3); this.share = new Float64Array(cap * 2);
    this.pelQ = new Float64Array(cap * 4); this.pelH = new Float64Array(cap);
    this.swP = new Float64Array(cap * 3); this.swV = new Float64Array(cap * 3); this.swTau = new Float64Array(cap * 3); this.upTau = new Float64Array(cap * 3);
    this.ds = new Float64Array(cap); this.dsNext = new Uint8Array(cap);
    this.vC = new Float64Array(cap * 2);
    this.fallT = new Float64Array(cap); this.gu = new Float64Array(cap * 4);
    this.ref = new Float64Array(cap * 3); this.follow = new Uint8Array(cap); this.air = new Float64Array(cap); this.bal = new Float64Array(cap).fill(1);
    this.running = new Uint8Array(cap); this.tc = new Float64Array(cap).fill(0.2); this.tf = new Float64Array(cap).fill(0.1);
    for (let b = 0; b < NB; b++) this.totalMass += MASS[b];
    this.bodyMass = this.totalMass - MASS[Bd.GUN];
  }

  /** A fresh body standing at (x, y, z) facing yaw, holding `model`, at rest. */
  spawn(r: number, x: number, y: number, z: number, yaw: number, model: any): void {
    const S = this.S;
    S.place(r, x, y, z, yaw);
    this.cmdV[r * 2] = this.cmdV[r * 2 + 1] = 0; this.vC[r * 2] = this.vC[r * 2 + 1] = 0; this.cmdYaw[r] = yaw; this.aimYaw[r] = yaw; this.aimPitch[r] = 0;
    this.crouch[r] = 0; this.sprint[r] = 0; this.tone[r] = 1; this.lowReady[r] = 0;
    this.shk[r] = 0; this.stun[r] = 0; this.hurt[r * 4] = this.hurt[r * 4 + 1] = this.hurt[r * 4 + 2] = this.hurt[r * 4 + 3] = 0;
    this.mode[r] = Mode.LOCO; this.gait[r] = Gait.DOUBLE; this.gt[r] = 0; this.modeT[r] = 0; this.feet[r] = 3;
    this.reloadT[r] = -1; this.support[r] = 1; this.pelH[r] = HIP_Y - 0.035;
    this.setWeapon(r, model);
    this.measure(r);
    this.targets(r, 1 / 60);
    this.snap(r, x, y, z, yaw, 0, 0, 0);
    this.bal[r] = 1; this.air[r] = 0; this.fallT[r] = 0;
  }

  /** The intended path restarts from where he is now (spawn, teleport, after getting up). */
  resetRef(r: number): void {
    this.measure(r);
    const o = r * 3; this.ref[o] = this.com[o]; this.ref[o + 2] = this.com[o + 2];
  }

  /** The weapon in hand: its mass, inertia and where the hands hold it. */
  setWeapon(r: number, model: any): void {
    const S = this.S, nj = S.nj;
    this.model[r] = model;
    const wasHeld = S.jOn[r * nj + Jt.GRIP] === 1;
    if (!model) { S.jOn[r * nj + Jt.GRIP] = 0; S.jOn[r * nj + Jt.SUPPORT] = 0; return; }
    const launcher = model.kind === 'launcher';
    const m = launcher ? 6.5 : 3.6, len = launcher ? 1.0 : 0.85;
    S.setMass(r, Bd.GUN, m, m * len * len / 12, m * len * len / 12, 0.015);
    const gc = this.gunCom, o = r * 3;
    // the new weapon's centre of mass sits elsewhere in its frame: move the body so the grip stays in the hand
    // (or the hand joints would snap it across in one step)
    const ny = (model.grip[1] + model.muzzle[1]) * 0.5, nz = (model.grip[2] + model.muzzle[2]) * 0.45;
    const kg = r * S.nb + Bd.GUN;
    qrot(S.q, kg * 4, gc[o] - 0, gc[o + 1] - ny, gc[o + 2] - nz, _e, 0);
    S.x[kg * 3] -= _e[0]; S.x[kg * 3 + 1] -= _e[1]; S.x[kg * 3 + 2] -= _e[2];
    gc[o] = 0; gc[o + 1] = ny; gc[o + 2] = nz;
    const jg = (r * nj + Jt.GRIP) * 3, js = (r * nj + Jt.SUPPORT) * 3, sk = S.sk;
    for (let a = 0; a < 3; a++) {
      S.aC[jg + a] = model.grip[a] - gc[o + a];
      S.aC[js + a] = model.support[a] - gc[o + a];
      S.aP[jg + a] = sk.anchorP[Jt.GRIP * 3 + a]; S.aP[js + a] = sk.anchorP[Jt.SUPPORT * 3 + a];
    }
    if (!wasHeld) {
      // drawn from empty hands: the weapon appears in the right hand, pointing his way, moving with the forearm
      // (the dropped body is wherever it fell; joining it there would yank the arm across)
      const kg = r * S.nb + Bd.GUN, kf = r * S.nb + Bd.FARM_R;
      qyaw(this.cmdYaw[r], S.q, kg * 4);
      S.point(r, Bd.FARM_R, S.aP[jg], S.aP[jg + 1], S.aP[jg + 2], _hd, 0);
      qrot(S.q, kg * 4, S.aC[jg], S.aC[jg + 1], S.aC[jg + 2], _e, 0);
      for (let a = 0; a < 3; a++) { S.x[kg * 3 + a] = _hd[a] - _e[a]; S.v[kg * 3 + a] = S.v[kf * 3 + a]; S.w[kg * 3 + a] = 0; }
    }
    S.jOn[r * nj + Jt.GRIP] = 1; S.jOn[r * nj + Jt.SUPPORT] = this.support[r];
    S.jComp[r * nj + Jt.SUPPORT] = 4e-4;
    S.jComp[r * nj + Jt.GRIP] = 2e-5;
    S.refreshI(r);
  }

  /** Whole-body centre of mass and its velocity; feet contact; ground under the COM. */
  /** What his legs carry: the body, and the weapon while it is in his hands. */
  mass(r: number): number {
    const S = this.S;
    return this.bodyMass + (S.jOn[r * S.nj + Jt.GRIP] ? 1 / S.im[r * S.nb + Bd.GUN] : 0);
  }

  measure(r: number): void {
    const S = this.S, nb = S.nb, held = S.jOn[r * S.nj + Jt.GRIP];
    let mx = 0, my = 0, mz = 0, vx = 0, vy = 0, vz = 0, M = 0;
    for (let b = 0; b < nb; b++) {
      if (b === Bd.GUN && !held) continue; // a dropped weapon is not part of him
      const k = r * nb + b, m = S.im[k] > 0 ? 1 / S.im[k] : 0;
      mx += S.x[k * 3] * m; my += S.x[k * 3 + 1] * m; mz += S.x[k * 3 + 2] * m;
      vx += S.v[k * 3] * m; vy += S.v[k * 3 + 1] * m; vz += S.v[k * 3 + 2] * m; M += m;
    }
    const o = r * 3;
    this.com[o] = mx / M; this.com[o + 1] = my / M; this.com[o + 2] = mz / M;
    this.comV[o] = vx / M; this.comV[o + 1] = vy / M; this.comV[o + 2] = vz / M;
    this.ground_(this.com[o], this.com[o + 2], this.com[o + 1], _gnd);
    this.ground[r] = _gnd[0]; this.gSlope[r * 2] = _gnd[1]; this.gSlope[r * 2 + 1] = _gnd[2];
    let f = 0;
    for (let side = 0; side < 2; side++) {
      const c0 = r * S.nc + FOOT_C[side];
      if (S.cLam[c0] > 0 || S.cLam[c0 + 1] > 0 || S.cLam[c0 + 2] > 0 || S.cLam[c0 + 3] > 0 || S.touch[r * nb + (side ? Bd.FOOT_R : Bd.FOOT_L)]) f |= 1 << side;
    }
    this.feet[r] = f;
  }

  /** Ankle (world) of foot side (0 left, 1 right). */
  ankle(r: number, side: number, out: Float64Array): void {
    const S = this.S, j = side ? Jt.ANK_R : Jt.ANK_L, o = (r * S.nj + j) * 3;
    S.point(r, side ? Bd.FOOT_R : Bd.FOOT_L, S.aC[o], S.aC[o + 1], S.aC[o + 2], out);
  }
  /** World pivot of joint j (from its parent). */
  pivot(r: number, j: number, out: Float64Array): void {
    const S = this.S, o = (r * S.nj + j) * 3;
    S.point(r, S.sk.parent[j], S.aP[o], S.aP[o + 1], S.aP[o + 2], out);
  }

  // ---------------------------------------------------------------- per frame

  /**
   * Advances rig r by dt (fixed-step substeps): sense the world, decide the gait, set the muscles, integrate.
   */
  step(r: number, dt: number, sub: number): void {
    const S = this.S, nb = S.nb;
    for (let b = 0; b < nb; b++) S.touch[r * nb + b] = 0;
    S.sense(r, this.ground_, this.wall_);
    this.measure(r);
    this.targets(r, dt);
    const h = dt / sub;
    for (let i = 0; i < sub; i++) { this.forces(r, h); S.substep(r, h); }
    this.stats.frames++;
  }

  /** Decides the gait and writes every muscle's target for this frame. */
  targets(r: number, dt: number): void {
    const S = this.S, nj = S.nj;
    // wounds heal (a limb's weakness over ~4 s, shock over ~1 s)
    if (this.stun[r] > 0) this.stun[r] -= dt;
    else if (this.shk[r] > 0) this.shk[r] = Math.max(0, this.shk[r] - dt * this.shkHeal);
    for (let i = r * 4; i < r * 4 + 4; i++) if (this.hurt[i] > 0) this.hurt[i] = Math.max(0, this.hurt[i] - dt * this.hurtHeal);
    const tone = this.tn(r);
    // Dead: no muscle at all, only a little joint friction.
    if (tone <= 0 || this.mode[r] === Mode.LIMP) {
      for (let j = 0; j < nj; j++) { const d = r * nj + j; S.dKp[d] = 0; S.dKd[d] = j === Jt.GRIP ? 0 : 0.6; S.dMax[d] = 6; }
      return;
    }
    this.modeT[r] += dt;
    // speeding up takes ground contact and time; slowing down a little less
    {
      const o = r * 2, ex = this.cmdV[o] - this.vC[o], ez = this.cmdV[o + 1] - this.vC[o + 1], el = Math.hypot(ex, ez);
      const speeding = this.cmdV[o] * this.vC[o] + this.cmdV[o + 1] * this.vC[o + 1] >= this.vC[o] * this.vC[o] + this.vC[o + 1] * this.vC[o + 1];
      const step = (speeding ? this.aMax : this.aMax * 1.4) * dt;
      if (el > step) { this.vC[o] += ex * step / el; this.vC[o + 1] += ez * step / el; } else { this.vC[o] = this.cmdV[o]; this.vC[o + 1] = this.cmdV[o + 1]; }
      // and never runs ahead of what the body is actually doing by more than vLead
      const cv = this.comV, c3 = r * 3, rx = this.vC[o] - cv[c3], rz = this.vC[o + 1] - cv[c3 + 2], rl = Math.hypot(rx, rz);
      if (rl > this.vLead) { this.vC[o] = cv[c3] + rx * this.vLead / rl; this.vC[o + 1] = cv[c3 + 2] + rz * this.vLead / rl; }
      // the intended path advances at the commanded velocity, held within refMax of where he actually is
      const f3 = r * 3, c = this.com;
      if (!this.follow[r]) { this.ref[f3] += this.vC[o] * dt; this.ref[f3 + 2] += this.vC[o + 1] * dt; }
      const dx = this.ref[f3] - c[f3], dz = this.ref[f3 + 2] - c[f3 + 2], dl = Math.hypot(dx, dz);
      if (dl > this.refMax) { this.ref[f3] = c[f3] + dx * this.refMax / dl; this.ref[f3 + 2] = c[f3 + 2] + dz * this.refMax / dl; }
      this.air[r] = this.feet[r] ? 0 : this.air[r] + dt;
      this.bal[r] = Math.min(1, this.bal[r] + dt * 0.8);
    }
    const mode = this.mode[r];
    if (mode === Mode.LOCO) {
      // Fall detection: the torso tipped past ~60° or the hips down near the ground, for a moment
      const up = this.torsoUp(r), low = S.x[r * S.nb * 3 + 1] - this.ground[r] < this.lowH;
      this.fallT[r] = up < this.fallUp || low ? this.fallT[r] + dt : 0;
      if (this.fallT[r] > 0.12) { this.mode[r] = Mode.FALLEN; this.modeT[r] = 0; this.stats.falls++; }
    }
    if (this.mode[r] === Mode.FALLEN) { this.fallen(r); this.scaleTone(r, tone); return; }
    if (this.mode[r] === Mode.GETUP) {
      if (this.modeT[r] >= this.getUpT) {
        this.mode[r] = Mode.LOCO; this.modeT[r] = 0; this.gait[r] = Gait.DOUBLE; this.ds[r] = 0; this.gt[r] = 0; this.fallT[r] = 0;
        this.pelH[r] = HIP_Y - 0.035 - this.crouch[r] * 0.3; this.stats.getups++; this.resetRef(r);
      } else { this.getUp(r); this.scaleTone(r, tone); return; }
    }
    if (this.mode[r] === Mode.LOCO) this.gaitUpdate(r, dt);
    this.upperBody(r);
    this.legs(r);
    this.scaleTone(r, tone);
  }

  /** Effective muscle tone: tone less shock. */
  tn(r: number): number { return this.tone[r] * (1 - this.shk[r]); }

  /** Which wound slot weakens joint j (−1: none). */
  private static readonly PART = [-1, -1, 2, 2, 3, 3, 0, 0, 0, 1, 1, 1, 3, -1];

  /** Scales every muscle by tone and by the wound of its limb. */
  private scaleTone(r: number, tone: number): void {
    const S = this.S, nj = S.nj, P = Biped.PART, H = this.hurt, o = r * 4;
    for (let j = 0; j < nj; j++) {
      const d = r * nj + j, p = P[j], t = p < 0 ? tone : tone * (1 - H[o + p]);
      S.dKp[d] *= t; S.dKd[d] *= Math.max(0.2, t); S.dMax[d] *= t;
    }
  }

  /**
   * A wound where a round struck: `part` 0/1 leg L/R, 2/3 arm L/R, −1 trunk; `w` its weakness 0..1 (stacking),
   * `shock` a brief loss of tone everywhere (held for `hold` s: a stun). A leg hit buckles the knee under his weight, an arm drops the rifle,
   * a trunk or head hit staggers or drops him — all through his own muscles, nothing scripted.
   */
  wound(r: number, part: number, w: number, shock: number, hold = 0): void {
    this.stun[r] = Math.max(this.stun[r], hold);
    if (part >= 0) { const i = r * 4 + part; this.hurt[i] = Math.min(0.95, this.hurt[i] + w); }
    this.shk[r] = Math.min(0.95, Math.max(this.shk[r], shock));
    // and his balance goes with it (the stabiliser lets go: what holds him up is his own legs)
    this.bal[r] = Math.max(0, this.bal[r] - 0.6 * w - shock);
  }

  /** World-up component of the torso's own up axis (1 upright, 0 lying flat). */
  torsoUp(r: number): number {
    const q = this.S.q, k = (r * this.S.nb + Bd.TORSO) * 4;
    return 1 - 2 * (q[k] * q[k] + q[k + 2] * q[k + 2]);
  }

  /**
   * Down: the muscles go slack (a fifth of their strength) toward a loose neutral pose, the arms reach out to break the
   * fall, the rifle stays in the firing hand. Once he has come to rest he gets up (if he is able to).
   */
  private fallen(r: number): void {
    const S = this.S, nj = S.nj, nb = S.nb;
    for (let j = 0; j < nj; j++) {
      const d = r * nj + j;
      S.dT[d * 4] = 0; S.dT[d * 4 + 1] = 0; S.dT[d * 4 + 2] = 0; S.dT[d * 4 + 3] = 1;
      S.dKp[d] = KP[j] * 0.12; S.dKd[d] = KD[j] * 0.5; S.dMax[d] = TMAX[j] * 0.25;
    }
    // knees and hips a little bent (a curled, protective sprawl rather than a plank)
    qexp(0.5, 0, 0, _a, 0);
    S.dT.set(_a, (r * nj + Jt.KNEE_L) * 4); S.dT.set(_a, (r * nj + Jt.KNEE_R) * 4);
    qexp(-0.35, 0, 0, _a, 0);
    S.dT.set(_a, (r * nj + Jt.HIP_L) * 4); S.dT.set(_a, (r * nj + Jt.HIP_R) * 4);
    // the hands reach toward the ground ahead of the shoulders (breaking the fall)
    if (this.modeT[r] < 0.8) {
      const kt = r * nb + Bd.TORSO;
      for (let side = 0; side < 2; side++) {
        qrot(S.q, kt * 4, side ? -0.3 : 0.3, 0.25, 0.45, _p, 0);
        _hd[0] = S.x[kt * 3] + _p[0]; _hd[1] = Math.max(this.ground[r] + 0.05, S.x[kt * 3 + 1] + _p[1] - 0.5); _hd[2] = S.x[kt * 3 + 2] + _p[2];
        this.arm(r, side, _hd);
        const ds = r * nj + (side ? Jt.SHO_R : Jt.SHO_L), de = r * nj + (side ? Jt.ELB_R : Jt.ELB_L);
        S.dKp[ds] *= 0.5; S.dKp[de] *= 0.5;
      }
    }
    S.jOn[r * nj + Jt.SUPPORT] = 0;
    const o = r * 3, sp = Math.hypot(this.comV[o], this.comV[o + 1], this.comV[o + 2]);
    if (this.modeT[r] > 1.2 && sp < 0.35 && this.tn(r) >= 0.5) {
      // get up where he lies, facing where he wants to go
      this.mode[r] = Mode.GETUP; this.modeT[r] = 0;
      const k = r * nb * 3, g = r * 4;
      this.gu[g] = S.x[k]; this.gu[g + 1] = S.x[k + 1] - this.ground[r]; this.gu[g + 2] = S.x[k + 2]; this.gu[g + 3] = this.cmdYaw[r];
      this.vC[r * 2] = this.vC[r * 2 + 1] = 0;
    }
  }

  /**
   * Getting up: his legs gather under him and push while the arms bring the rifle back up. The rise itself is helped by
   * a bounded lift and righting torque on the pelvis and chest (a get-up assist, see GAME.md §8.17): a body on the
   * ground has no feet under it to balance with yet.
   */
  private getUp(r: number): void {
    const S = this.S, nb = S.nb, g = r * 4;
    const t = clamp(this.modeT[r] / this.getUpT, 0, 1);
    const yaw = this.gu[g + 3];
    qyaw(yaw, this.pelQ, r * 4);
    this.pelH[r] = HIP_Y - 0.035;
    this.upperBody(r);
    // feet under the hips, on the ground, a little apart
    const lx = Math.cos(yaw), lz = -Math.sin(yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (let side = 0; side < 2; side++) {
      const w = side ? -0.13 : 0.13;
      this.pivot(r, side ? Jt.HIP_R : Jt.HIP_L, _hip);
      _tgt[0] = this.gu[g] + lx * w + fx * 0.02; _tgt[2] = this.gu[g + 2] + lz * w + fz * 0.02;
      this.ground_(_tgt[0], _tgt[2], _hip[1], _gnd); _tgt[1] = _gnd[0] + ANKLE_Y;
      this.leg(r, side, _tgt, 0.8);
      qyaw(yaw, _a, 0); this.setDrive(r, side ? Jt.ANK_R : Jt.ANK_L, side ? Bd.SHIN_R : Bd.SHIN_L, _a, 0.6);
    }
    this.feet[r] = 3;
    void nb; void t;
  }

  /** Get-up assist forces (per substep): the pelvis rises over his feet, pelvis and chest are righted. */
  private getUpForces(r: number): void {
    const S = this.S, nb = S.nb, g = r * 4, M = this.mass(r), tone = this.tn(r);
    const t = clamp(this.modeT[r] / this.getUpT, 0, 1), sm = t * t * (3 - 2 * t);
    const kp = (r * nb + Bd.PELVIS) * 3;
    const hy = this.ground[r] + this.gu[g + 1] + (0.87 - this.gu[g + 1]) * sm;
    const lim = 1.4 * M * G * tone;
    let fx = M * (40 * (this.gu[g] - S.x[kp]) - 10 * S.v[kp]);
    let fy = M * (60 * (hy - S.x[kp + 1]) - 12 * S.v[kp + 1]) + M * G * Math.min(1, t * 3) * 0.8;
    let fz = M * (40 * (this.gu[g + 2] - S.x[kp + 2]) - 10 * S.v[kp + 2]);
    const fl = Math.hypot(fx, fy, fz);
    if (fl > lim) { fx *= lim / fl; fy *= lim / fl; fz *= lim / fl; }
    S.fo[kp] += fx; S.fo[kp + 1] += fy; S.fo[kp + 2] += fz;
    // righting: pelvis and torso turned upright toward his heading, the righting growing as he rises
    qyaw(this.gu[g + 3], _c, 0);
    for (let i = 0; i < 2; i++) {
      const k = r * nb + (i ? Bd.TORSO : Bd.PELVIS);
      qmulConj(_c, 0, S.q, k * 4, _a, 0); qlog(_a, 0, _e, 0);
      const kk = 700 * (0.3 + 0.7 * sm), kd = 90;
      let tx = kk * _e[0] - kd * S.w[k * 3], ty = kk * _e[1] - kd * S.w[k * 3 + 1], tz = kk * _e[2] - kd * S.w[k * 3 + 2];
      const tl = Math.hypot(tx, ty, tz), tm = 450 * tone;
      if (tl > tm) { tx *= tm / tl; ty *= tm / tl; tz *= tm / tl; }
      S.tq[k * 3] += tx; S.tq[k * 3 + 1] += ty; S.tq[k * 3 + 2] += tz;
    }
  }

  /** The stepping state machine (Raibert foot placement on a capture-point trigger). */
  private gaitUpdate(r: number, dt: number): void {
    const o = r * 3, c = this.com, cv = this.comV;
    const vdx = this.vC[r * 2], vdz = this.vC[r * 2 + 1], vd = Math.hypot(vdx, vdz);
    const sp = Math.hypot(cv[o], cv[o + 2]);
    this.ankle(r, 0, _hip); this.ankle(r, 1, _knee);
    const mx = (_hip[0] + _knee[0]) * 0.5, mz = (_hip[2] + _knee[2]) * 0.5;
    const z0 = Math.max(0.45, c[o + 1] - this.ground[r]), w0 = Math.sqrt(G / z0);
    const xi = c[o] + cv[o] / w0, zi = c[o + 2] + cv[o + 2] / w0;
    // Step duration: slower, longer steps walking; quick ones running.
    const speed = Math.max(vd, sp);
    // Running (a flight between steps) above runV: contact time shrinks with speed, flight time grows.
    const running = vd > this.runV || (this.running[r] && vd > this.runV * 0.8);
    this.running[r] = running ? 1 : 0;
    if (running) {
      // contact lasts while the stance leg sweeps through its reach (±rReach about the hip); flight grows with speed
      const Tc = clamp(2 * this.rReach / Math.max(speed, 1), 0.1, 0.26), Tf = clamp(this.tf0 + this.tfk * speed, 0.04, 0.16);
      this.tc[r] = Tc; this.tf[r] = Tf;
      this.gT[r] = Tc + 2 * Tf;
    } else this.gT[r] = clamp(this.gT0 - this.gTk * speed, this.gTmin, this.gT0);
    const g = this.gait[r];
    if (g === Gait.DOUBLE) {
      // a walking step's double support: the weight passes to the front foot, then the back foot swings
      if (this.ds[r] > 0) { this.ds[r] -= dt; if (this.ds[r] <= 0) this.startSwing(r, this.dsNext[r]); return; }
      if (this.noStep) return;
      if (this.march) { this.startSwing(r, this.lastSwing[r] ? 0 : 1); return; }
      // Must he step? Moving, his capture point off his feet, or his feet turned from where he faces.
      const fy = this.cmdYaw[r];
      const dxl = _hip[0] - _knee[0], dzl = _hip[2] - _knee[2];
      // feet line should run left-right across his facing
      const across = Math.abs(dxl * Math.sin(fy) + dzl * Math.cos(fy)) / (Math.hypot(dxl, dzl) || 1);
      const off = Math.hypot(xi - mx, zi - mz);
      if (vd > 0.2 || off > 0.13 || across > 0.5 || Math.hypot(dxl, dzl) > 0.55 || Math.hypot(dxl, dzl) < 0.12) {
        // swing the foot that is behind the way he must go (or on the side he is falling to)
        let dx = vd > 0.2 ? vdx : xi - mx, dz = vd > 0.2 ? vdz : zi - mz;
        if (Math.hypot(dx, dz) < 0.05) { dx = Math.sin(fy); dz = Math.cos(fy); }
        const dl = (_hip[0] - mx) * dx + (_hip[2] - mz) * dz, dr = (_knee[0] - mx) * dx + (_knee[2] - mz) * dz;
        // lateral fall: step with the foot on that side
        const lx = Math.cos(fy), lz = -Math.sin(fy);
        const lat = (xi - mx) * lx + (zi - mz) * lz;
        let sw = dl < dr ? 0 : 1;
        if (vd <= 0.2 && Math.abs(lat) > 0.08) sw = lat > 0 ? 0 : 1;
        if (vd <= 0.2 && across > 0.5 && off <= 0.13) sw = this.lastSwing[r] ? 0 : 1;
        this.startSwing(r, sw);
      }
      return;
    }
    // Swinging.
    const sw = g === Gait.SWING_L ? 0 : 1;
    // the stance foot has let go (walking): the swing foot must come down now
    this.gt[r] += dt * (!this.running[r] && !(this.feet[r] & (2 >> sw)) && this.gt[r] > this.gT[r] * 0.3 ? 1 + this.hurry : 1);
    const t = this.gt[r], T = this.gT[r];
    // Footstep (Raibert): ahead of where the COM will be by half a stance, corrected by the speed error.
    const fs = this.feet[r] & (1 << sw);
    if (t < T * 0.75) this.footstep(r, sw);
    if ((t > T * 0.5 && fs) || t > T * 1.5) {
      // Touchdown: keep stepping while moving or still falling; else settle on both feet.
      this.ankle(r, sw, _ank); this.ankle(r, 1 - sw, _p);
      const smx = (_ank[0] + _p[0]) * 0.5, smz = (_ank[2] + _p[2]) * 0.5;
      const off = Math.hypot(xi - smx, zi - smz);
      const sep = Math.hypot(_ank[0] - _p[0], _ank[2] - _p[2]);
      if (this.march || vd > 0.2 || off > 0.16 || sp > 0.6 || sep > 0.6) {
        const dsT = this.running[r] ? 0 : clamp(this.dsT - 0.02 * speed, 0, this.dsT);
        if (dsT > 0.015) { this.gait[r] = Gait.DOUBLE; this.gt[r] = 0; this.ds[r] = dsT; this.dsNext[r] = 1 - sw; }
        else this.startSwing(r, 1 - sw);
      } else { this.gait[r] = Gait.DOUBLE; this.gt[r] = 0; this.ds[r] = 0; }
    }
  }

  private startSwing(r: number, sw: number): void {
    this.gait[r] = sw ? Gait.SWING_R : Gait.SWING_L; this.gt[r] = 0; this.lastSwing[r] = sw;
    this.ankle(r, sw, _p);
    const o = r * 6 + sw * 3;
    this.lift[o] = _p[0]; this.lift[o + 1] = _p[1]; this.lift[o + 2] = _p[2];
    this.footstep(r, sw);
    this.stats.steps++;
  }

  /** Where swing foot `sw` should land. */
  private footstep(r: number, sw: number): void {
    const o = r * 3, c = this.com, cv = this.comV, T = this.gT[r];
    const vdx = this.vC[r * 2], vdz = this.vC[r * 2 + 1];
    const yaw = this.cmdYaw[r];
    const lx = Math.cos(yaw), lz = -Math.sin(yaw);   // his left
    const fx = -lz, fz = lx;                          // his front
    if (this.running[r]) {
      // Raibert: land ahead of where the COM will be by half a contact time, corrected by the speed error
      const rem = Math.max(0, T - this.gt[r]), Tc = this.tc[r];
      let ex = this.kvRun * (cv[o] - vdx), ez = this.kvRun * (cv[o + 2] - vdz);
      const el = Math.hypot(ex, ez);
      if (el > 0.12) { ex *= 0.12 / el; ez *= 0.12 / el; }
      let px = c[o] + cv[o] * (rem + Tc * 0.5) + ex;
      let pz = c[o + 2] + cv[o + 2] * (rem + Tc * 0.5) + ez;
      const wr = (sw ? -1 : 1) * 0.05;
      px += lx * wr - fx * 0.05; pz += lz * wr - fz * 0.05;
      this.ground_(px, pz, c[o + 1], _gnd);
      const t = r * 6 + sw * 3;
      this.tgt[t] = px; this.tgt[t + 1] = _gnd[0] + 0.02; this.tgt[t + 2] = pz;
      return;
    }
    // Capture point (divergent component of motion): ξ = c + v/ω. Over the rest of this swing it runs away from
    // the stance foot's centre of pressure p: ξ(td) = p + (ξ − p)·e^{ω·rem}.
    const z0 = clamp(c[o + 1] - this.ground[r], 0.5, 1.1), w0 = Math.sqrt(G / z0);
    const rem = Math.max(0, T - this.gt[r]);
    this.ankle(r, 1 - sw, _e);
    const px0 = _e[0] + fx * 0.05, pz0 = _e[2] + fz * 0.05;
    const er = Math.exp(w0 * rem), eT = Math.exp(w0 * T);
    let xi = px0 + (c[o] + cv[o] / w0 - px0) * er, zi = pz0 + (c[o + 2] + cv[o + 2] / w0 - pz0) * er;
    const single = this.gait[r] === Gait.SWING_L || this.gait[r] === Gait.SWING_R;
    if (!single) { xi = c[o] + cv[o] / w0; zi = c[o + 2] + cv[o + 2] / w0; }
    // Steady gait at the commanded velocity (step time T, stride vd·T, width W): the new foot goes behind the
    // capture point by vd·T/(e^{ωT} − 1) and outside it by W/(1 + e^{ωT}) (Englsberger's DCM stepping).
    const sp = Math.hypot(cv[o], cv[o + 2]);
    const W = clamp(this.W0 - sp * 0.015, this.W0 * 0.55, this.W0);
    const kb = T / (eT - 1), kw = (sw ? -1 : 1) * W / (1 + eT);
    let px = xi - vdx * kb + lx * kw, pz = zi - vdz * kb + lz * kw;
    // never cross the stance foot
    const latS = (_e[0] - c[o]) * lx + (_e[2] - c[o + 2]) * lz, latP = (px - c[o]) * lx + (pz - c[o + 2]) * lz;
    const minLat = sw ? latS - 0.12 : latS + 0.12;
    if (sw ? latP > minLat : latP < minLat) { const d = minLat - latP; px += lx * d; pz += lz * d; }
    // within reach of the hip
    const reach = 0.8;
    const dx = px - c[o], dz = pz - c[o + 2], dl = Math.hypot(dx, dz);
    if (dl > reach) { px = c[o] + dx * reach / dl; pz = c[o + 2] + dz * reach / dl; }
    // (the ankle goes where the centre of the foot should be)
    px -= fx * 0.05; pz -= fz * 0.05;
    this.ground_(px, pz, c[o + 1], _gnd);
    const t = r * 6 + sw * 3;
    this.tgt[t] = px; this.tgt[t + 1] = _gnd[0] + 0.02; this.tgt[t + 2] = pz;
  }


  // ---------------------------------------------------------------- upper body

  private upperBody(r: number): void {
    const S = this.S, nj = S.nj, nb = S.nb, q = S.q;
    const yaw = this.cmdYaw[r], ay = this.aimYaw[r], ap = this.aimPitch[r];
    // crouched: low, but a crouched run cannot be as deep as a crouched walk (the legs need their stroke)
    const cr = this.crouch[r] * clamp(1 - (Math.hypot(this.vC[r * 2], this.vC[r * 2 + 1]) - 1.5) / 2.5, 0.35, 1);
    const sp = Math.hypot(this.comV[r * 3], this.comV[r * 3 + 2]);
    // Pelvis attitude (held by the stance hip): facing, a little forward lean with speed and crouch.
    const lean = clamp(sp * 0.025, 0, 0.18) + cr * 0.25;
    qyaw(yaw, _a, 0); qexp(lean, 0, 0, _b, 0); qmul(_a, 0, _b, 0, this.pelQ, r * 4);
    // hip joints above the ground: lowered and raised at a human pace (the legs give, they do not fold)
    const hT = (HIP_Y - 0.035) - cr * 0.3 - Math.min(this.hDrop * Math.min(sp, Math.hypot(this.vC[r * 2], this.vC[r * 2 + 1]) + 0.5), 0.1), hd = hT - this.pelH[r], hs = 0.9 / 60;
    this.pelH[r] += hd > hs ? hs : hd < -hs ? -hs : hd;
    // Waist: chest to the aim (bladed a little for the rifle), leaning with the pelvis and a share of the aim pitch.
    // (flat out, anyone carries the weapon at port arms, flagged a sprint or not)
    const run = this.sprint[r] || Math.hypot(this.vC[r * 2], this.vC[r * 2 + 1]) > 5.4 ? 1 : 0;
    // the chest turns relative to the pelvis as it actually is (only the stance hip holds yaw in the world: a waist
    // holding it too would wind the pelvis up against a foot that can barely resist twisting)
    const kpq = (r * nb + Bd.PELVIS) * 4;
    const pelYaw = Math.atan2(2 * (q[kpq + 3] * q[kpq + 1] + q[kpq] * q[kpq + 2]), 1 - 2 * (q[kpq + 1] * q[kpq + 1] + q[kpq] * q[kpq]));
    let twist = (run ? 0 : (this.model[r] ? -0.3 : 0)) + angWrap(ay - yaw);
    // and counter-rotates against the legs' swing, like an arm swing: the upper body takes up the yaw momentum the
    // swinging leg puts into the pelvis, instead of a stance foot that can hardly resist twisting
    twist += clamp(-this.kCounter * this.legL(r), -0.35, 0.35);
    twist = clamp(twist, -0.9, 0.9);
    const chestYaw = pelYaw + twist;
    qyaw(chestYaw, _a, 0); qexp(lean * 0.6 - ap * 0.15 + cr * 0.15, 0, 0, _b, 0); qmul(_a, 0, _b, 0, _c, 0);
    this.setDrive(r, Jt.WAIST, Bd.PELVIS, _c, 1);
    // Neck: the head looks where he aims.
    qyaw(ay, _a, 0); qexp(-ap * 0.8, 0, 0, _b, 0); qmul(_a, 0, _b, 0, _c, 0);
    this.setDrive(r, Jt.NECK, Bd.TORSO, _c, 1);
    // Weapon: where the hold puts it in the aim frame (sprint: port arms; reload: the hand goes to the magazine).
    const model = this.model[r];
    if (!model) { this.armsDown(r); return; }
    _hold.reloadT = this.reloadT[r]; _hold.empty = !!this.reloadEmpty[r]; _hold.loaded = !!this.loaded[r];
    _hold.sprint = run; _hold.low = this.lowReady[r]; _hold.kick = 0; _hold.ads = 0;
    holdWeapon(model, _hold, _W, _MAG, _RH, _LH);
    // aim frame: origin on the chest at shoulder height, turned to the aim
    const kt = r * nb + Bd.TORSO;
    qrot(q, kt * 4, 0, RIG.aimY - 1.22, 0, _p, 0);
    const ox = S.x[kt * 3] + _p[0], oy = S.x[kt * 3 + 1] + _p[1], oz = S.x[kt * 3 + 2] + _p[2];
    qyaw(run ? yaw : ay, _a, 0); qexp(run ? 0 : -ap, 0, 0, _b, 0); qmul(_a, 0, _b, 0, _gq, 0); // aim frame
    // gun orientation: aim ⊗ hold rotation
    _W.decompose(_P3, _Q, _S3);
    _c[0] = _Q.x; _c[1] = _Q.y; _c[2] = _Q.z; _c[3] = _Q.w;
    qmul(_gq, 0, _c, 0, _d, 0); // desired gun orientation (world)
    this.setDrive(r, Jt.GRIP, Bd.FARM_R, _d, 1);
    // hand targets (world)
    qrot(_gq, 0, _RH.x, _RH.y, _RH.z, _hd, 0); _hd[0] += ox; _hd[1] += oy; _hd[2] += oz;
    this.arm(r, 1, _hd);
    qrot(_gq, 0, _LH.x, _LH.y, _LH.z, _hd, 0); _hd[0] += ox; _hd[1] += oy; _hd[2] += oz;
    this.arm(r, 0, _hd);
    // the support hand lets go while reloading
    const sup = this.reloadT[r] >= 0 ? 0 : this.support[r];
    S.jOn[r * nj + Jt.SUPPORT] = sup;
  }

  /** Yaw angular momentum (about the vertical through the COM) of the pelvis and legs. */
  legL(r: number): number {
    const S = this.S, nb = S.nb, o = r * 3;
    let L = 0;
    for (const b of LOWER) {
      const k = r * nb + b, m = 1 / S.im[k];
      const rx = S.x[k * 3] - this.com[o], rz = S.x[k * 3 + 2] - this.com[o + 2];
      const vx = S.v[k * 3] - this.comV[o], vz = S.v[k * 3 + 2] - this.comV[o + 2];
      L += m * (rz * vx - rx * vz);
      qrot(S.q, k * 4, S.w[k * 3], S.w[k * 3 + 1], S.w[k * 3 + 2], _w, 0, true);
      _w[0] /= S.ii[k * 3]; _w[1] /= S.ii[k * 3 + 1]; _w[2] /= S.ii[k * 3 + 2];
      qrot(S.q, k * 4, _w[0], _w[1], _w[2], _v, 0);
      L += _v[1];
    }
    return L;
  }

  private armsDown(r: number): void {
    for (let side = 0; side < 2; side++) {
      this.pivot(r, side ? Jt.SHO_R : Jt.SHO_L, _sh);
      _hd[0] = _sh[0]; _hd[1] = _sh[1] - 0.6; _hd[2] = _sh[2];
      this.arm(r, side, _hd);
    }
  }

  /** Shoulder and elbow muscles reaching hand `side` (0 left) for world point `hand` (two-bone IK target). */
  arm(r: number, side: number, hand: Float64Array): void {
    const S = this.S, nb = S.nb, q = S.q;
    const js = side ? Jt.SHO_R : Jt.SHO_L, je = side ? Jt.ELB_R : Jt.ELB_L;
    this.pivot(r, js, _sh);
    const kt = (r * nb + Bd.TORSO) * 4;
    // pole: down, out to his side, a little back
    qrot(q, kt, (side ? -1 : 1) * 0.45, -0.7, -0.15, _p, 0);
    _p[0] += _sh[0]; _p[1] += _sh[1]; _p[2] += _sh[2];
    const a = RIG.upperArm, b = RIG.foreArm - 0.01;
    this.ik(_sh, hand, a, b, _p, _el, _hd);
    // hinge: the normal of the plane through shoulder, hand and elbow pole
    this.hinge(_p, _sh, _hd, _el, -1);
    const xx = _v[0], xy = _v[1], xz = _v[2];
    // upper arm: y from elbow to shoulder
    let yx = _sh[0] - _el[0], yy = _sh[1] - _el[1], yz = _sh[2] - _el[2];
    let l = Math.hypot(yx, yy, yz) || 1; yx /= l; yy /= l; yz /= l;
    let zx = xy * yz - xz * yy, zy = xz * yx - xx * yz, zz = xx * yy - xy * yx;
    qbasis(xx, xy, xz, yx, yy, yz, zx, zy, zz, _a, 0);
    this.setDrive(r, js, Bd.TORSO, _a, 1);
    // forearm: y from hand to elbow
    let gx = _el[0] - _hd[0], gy = _el[1] - _hd[1], gz = _el[2] - _hd[2];
    l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l;
    zx = xy * gz - xz * gy; zy = xz * gx - xx * gz; zz = xx * gy - xy * gx;
    qbasis(xx, xy, xz, gx, gy, gz, zx, zy, zz, _b, 0);
    this.setDriveRel(r, je, _a, _b);
  }

  // ---------------------------------------------------------------- legs

  private legs(r: number): void {
    const S = this.S, nj = S.nj, g = this.gait[r];
    const fy = this.cmdYaw[r];
    for (let side = 0; side < 2; side++) {
      const jh = side ? Jt.HIP_R : Jt.HIP_L, jk = side ? Jt.KNEE_R : Jt.KNEE_L, ja = side ? Jt.ANK_R : Jt.ANK_L;
      const swing = this.mode[r] === Mode.LOCO && ((g === Gait.SWING_L && side === 0) || (g === Gait.SWING_R && side === 1));
      this.pivot(r, jh, _hip);
      if (swing) {
        // the swing foot's path (and its velocity, for the foot servo)
        const T = this.gT[r], t = this.gt[r] / T, o3 = r * 3;
        this.swingPoint(r, side, t + 1 / (60 * T), _e);
        this.swingPoint(r, side, t, _tgt);
        for (let a = 0; a < 3; a++) { this.swP[o3 + a] = _tgt[a]; this.swV[o3 + a] = (_e[a] - _tgt[a]) * 60; }
        this.leg(r, side, _tgt, this.kSwing);
        // the swing foot is held level, turned his way
        qyaw(fy, _a, 0); this.setDrive(r, ja, side ? Bd.SHIN_R : Bd.SHIN_L, _a, 1);
      } else {
        // stance (or both feet down): the knee and ankle hold a posture; the work is done by the virtual force
        const loaded = this.feet[r] & (1 << side);
        if (loaded) {
          this.ankle(r, side, _ank);
          _tgt[0] = _ank[0]; _tgt[1] = _ank[1]; _tgt[2] = _ank[2];
          // posture: the knee bent for the hip at its target height above this foot
          _hip[1] = _ank[1] + clamp(this.pelH[r] + this.ground[r] - _ank[1], 0.3, HIP_Y - ANKLE_Y - 0.005);
          this.leg(r, side, _tgt, this.kStance);
          const d = r * nj + jh; S.dKp[d] = 0; S.dKd[d] = 4; S.dMax[d] = 0; // the stance hip: attitude torque only
        } else {
          const o = r * 3, lx = Math.cos(fy), lz = -Math.sin(fy), w = side ? -RIG.hipX : RIG.hipX;
          if (this.running[r] && this.mode[r] === Mode.LOCO) {
            // pushed off, running: the leg trails and folds, heel up behind him
            _tgt[0] = _hip[0] - Math.sin(fy) * this.rBack; _tgt[2] = _hip[2] - Math.cos(fy) * this.rBack;
            _tgt[1] = _hip[1] - this.rFold;
            this.leg(r, side, _tgt, 0.6);
          } else {
            // a stance foot off the ground (toe-off, a stumble): the leg reaches for the ground under the hip
            _tgt[0] = this.com[o] + this.comV[o] * 0.12 + lx * w; _tgt[2] = this.com[o + 2] + this.comV[o + 2] * 0.12 + lz * w;
            this.ground_(_tgt[0], _tgt[2], this.com[o + 1], _gnd);
            _tgt[1] = _gnd[0] + 0.02;
            this.leg(r, side, _tgt, 0.6);
          }
        }
        // a planted foot stays as it landed in yaw (its muscles only keep it flat); a foot in the air turns his way
        const kf = (r * S.nb + (side ? Bd.FOOT_R : Bd.FOOT_L)) * 4;
        let ka = 0.5;
        if (loaded) {
          qyaw(Math.atan2(2 * (S.q[kf + 3] * S.q[kf + 1] + S.q[kf] * S.q[kf + 2]), 1 - 2 * (S.q[kf + 1] * S.q[kf + 1] + S.q[kf] * S.q[kf])), _a, 0);
          // toe-off: a foot trailing behind the hip (walking on) lets its heel rise and rolls onto the toe
          const o = r * 3, vx = this.comV[o], vz = this.comV[o + 2], vl = Math.hypot(vx, vz);
          if (this.mode[r] === Mode.LOCO && g !== Gait.DOUBLE && vl > 0.4) {
            this.ankle(r, side, _ank);
            const behind = ((this.com[o] - _ank[0]) * vx + (this.com[o + 2] - _ank[2]) * vz) / vl;
            if (behind > this.toeOff) ka = 0.06;
          }
        } else qyaw(fy, _a, 0);
        this.setDrive(r, ja, side ? Bd.SHIN_R : Bd.SHIN_L, _a, ka);
      }
    }
  }

  /** Where the swing ankle of foot `side` should be at swing fraction t: lift, carry, set down. */
  private swingPoint(r: number, side: number, t: number, out: Float64Array): void {
    const o = r * 6 + side * 3;
    const s = clamp((t - 0.05) / 0.8, 0, 1), k = s * s * (3 - 2 * s);
    const sp = Math.hypot(this.comV[r * 3], this.comV[r * 3 + 2]);
    const clr = this.clr0 + Math.min(0.1, sp * 0.018);
    const base = Math.max(this.lift[o + 1], this.tgt[o + 1]);
    const yBase = this.lift[o + 1] + (this.tgt[o + 1] - this.lift[o + 1]) * k;
    // lift by mid-swing, then set it down by the end — reaching a little into the ground so it lands on time
    let py = t < 0.45 ? yBase + clr * Math.sin(Math.PI * t / 0.9) : yBase - 0.03 + (clr + 0.03) * Math.max(0, (0.95 - t) / 0.5);
    // (step up: clear the higher of the two grounds mid-swing)
    if (t > 0.2 && t < 0.8) py = Math.max(py, base + clr * 0.6);
    out[0] = this.lift[o] + (this.tgt[o] - this.lift[o]) * k; out[1] = py; out[2] = this.lift[o + 2] + (this.tgt[o + 2] - this.lift[o + 2]) * k;
  }

  /** Hip and knee muscles reaching ankle `side` for world point `ank` from the hip at _hip (gain scale k). */
  private leg(r: number, side: number, ank: Float64Array, k: number): void {
    const S = this.S, q = S.q, nb = S.nb;
    const kp = (r * nb + Bd.PELVIS) * 4;
    qrot(q, kp, 0, 0, 1, _p, 0); // knee pole: forward of the hips
    _p[0] = _hip[0] + _p[0] * 0.6; _p[1] = _hip[1] - 0.4; _p[2] = _hip[2] + _p[2] * 0.6;
    this.ik(_hip, ank, RIG.thigh, RIG.shin, _p, _knee, _ank);
    // hinge: the normal of the plane through hip, foot and knee pole (well defined with the leg straight)
    this.hinge(_p, _hip, _ank, _knee, 1);
    // thigh: y from knee to hip
    const xx = _v[0], xy = _v[1], xz = _v[2];
    let yx = _hip[0] - _knee[0], yy = _hip[1] - _knee[1], yz = _hip[2] - _knee[2];
    let l = Math.hypot(yx, yy, yz) || 1; yx /= l; yy /= l; yz /= l;
    let zx = xy * yz - xz * yy, zy = xz * yx - xx * yz, zz = xx * yy - xy * yx;
    qbasis(xx, xy, xz, yx, yy, yz, zx, zy, zz, _a, 0);
    const jh = side ? Jt.HIP_R : Jt.HIP_L, jk = side ? Jt.KNEE_R : Jt.KNEE_L;
    this.setDrive(r, jh, Bd.PELVIS, _a, k);
    // shin: y from foot to knee
    let gx = _knee[0] - _ank[0], gy = _knee[1] - _ank[1], gz = _knee[2] - _ank[2];
    l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l;
    zx = xy * gz - xz * gy; zy = xz * gx - xx * gz; zz = xx * gy - xy * gx;
    qbasis(xx, xy, xz, gx, gy, gz, zx, zy, zz, _b, 0);
    this.setDriveRel(r, jk, _a, _b, k);
  }

  /**
   * Hinge axis of a two-bone limb → _v: the unit normal of the plane through root s, end e and the middle joint m
   * (sign +1: (pole − s) × (e − s), knees; −1: (e − s) × (pole − s), elbows), made perpendicular to the upper bone.
   */
  private hinge(pole: Float64Array, s: Float64Array, e: Float64Array, m: Float64Array, sign: number): void {
    const ax = pole[0] - s[0], ay = pole[1] - s[1], az = pole[2] - s[2];
    const bx = e[0] - s[0], by = e[1] - s[1], bz = e[2] - s[2];
    let x = (ay * bz - az * by) * sign, y = (az * bx - ax * bz) * sign, z = (ax * by - ay * bx) * sign;
    // perpendicular to the upper bone
    let ux = s[0] - m[0], uy = s[1] - m[1], uz = s[2] - m[2];
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const d = x * ux + y * uy + z * uz;
    x -= ux * d; y -= uy * d; z -= uz * d;
    const l = Math.hypot(x, y, z) || 1;
    _v[0] = x / l; _v[1] = y / l; _v[2] = z / l;
  }

  /** Two-bone IK (shoulder/hip s, target t, bone lengths a, b, pole p) → elbow/knee e, reachable end h. */
  private ik(s: Float64Array, t: Float64Array, a: number, b: number, p: Float64Array, e: Float64Array, h: Float64Array): void {
    let dx = t[0] - s[0], dy = t[1] - s[1], dz = t[2] - s[2];
    let len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) { dx = 0; dy = -1; dz = 0; len = 1e-5; } else { dx /= len; dy /= len; dz /= len; }
    len = clamp(len, Math.abs(a - b) + 0.02, a + b - 0.003);
    h[0] = s[0] + dx * len; h[1] = s[1] + dy * len; h[2] = s[2] + dz * len;
    const cosA = clamp((a * a + len * len - b * b) / (2 * a * len), -1, 1);
    let nx = p[0] - s[0], ny = p[1] - s[1], nz = p[2] - s[2];
    const dp = nx * dx + ny * dy + nz * dz;
    nx -= dx * dp; ny -= dy * dp; nz -= dz * dp;
    let nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) { nx = 0; ny = -1; nz = 0; nl = 1; }
    nx /= nl; ny /= nl; nz /= nl;
    const sinA = Math.sqrt(1 - cosA * cosA);
    e[0] = s[0] + dx * a * cosA + nx * a * sinA; e[1] = s[1] + dy * a * cosA + ny * a * sinA; e[2] = s[2] + dz * a * cosA + nz * a * sinA;
  }

  /** Drive of joint j: target = conj(q_parent_actual) ⊗ desiredWorld; gains scaled by k. */
  private setDrive(r: number, j: number, parent: number, desired: Float64Array, k: number): void {
    const S = this.S, d = r * S.nj + j;
    qconjMul(S.q, (r * S.nb + parent) * 4, desired, 0, S.dT, d * 4);
    this.gains(d, j, k);
  }
  /** Muscle gains of joint j (scaled by k): the base tables times the joint group's stiffness, damped near critical. */
  private gains(d: number, j: number, k: number): void {
    const S = this.S, g = this.stiff(j);
    S.dKp[d] = KP[j] * g * k; S.dKd[d] = KD[j] * Math.sqrt(g) * this.gDamp * Math.max(0.3, k); S.dMax[d] = TMAX[j] * g;
  }
  /** Stiffness multiplier of joint j's group. */
  stiff(j: number): number {
    return j === Jt.NECK ? this.gNeck : j === Jt.WAIST ? this.gWaist : j <= Jt.ELB_R ? this.gArm : j === Jt.GRIP ? this.gGrip
      : j === Jt.ANK_L || j === Jt.ANK_R ? this.gAnkle : j <= Jt.ANK_R ? this.gLeg : 1;
  }
  /** Drive of joint j: target = conj(parentDesired) ⊗ childDesired. */
  private setDriveRel(r: number, j: number, parentDesired: Float64Array, childDesired: Float64Array, k = 1): void {
    const S = this.S, d = r * S.nj + j;
    qconjMul(parentDesired, 0, childDesired, 0, S.dT, d * 4);
    this.gains(d, j, k);
  }

  // ---------------------------------------------------------------- per substep: virtual forces

  /**
   * The stance legs' virtual force (weight support, height, speed) as knee and ankle torques, and the stance hips'
   * attitude torque; gravity compensation of the arms, the head and the swing leg.
   */
  forces(r: number, h: number): void {
    const S = this.S, nb = S.nb, nj = S.nj, tone = this.tn(r);
    if (tone <= 0 || this.mode[r] === Mode.LIMP || this.mode[r] === Mode.FALLEN) return;
    this.measure(r);
    const o = r * 3, M = this.mass(r);
    // gravity compensation (feed-forward muscle effort): arms with their share of the weapon, head
    this.gravComp(r, Jt.ELB_L, Bd.FARM_L, Bd.GUN, 0.35, tone);
    this.gravComp(r, Jt.ELB_R, Bd.FARM_R, Bd.GUN, 0.65, tone);
    this.gravComp(r, Jt.NECK, Bd.HEAD, -1, 0, tone);
    this.upperGravComp(r, tone);
    if (this.mode[r] === Mode.GETUP) { this.getUpForces(r); return; }
    if (this.mode[r] !== Mode.LOCO) return;
    this.residual(r);
    const g = this.gait[r], feet = this.feet[r];
    // stance legs: in contact and not swinging
    const stL = (g !== Gait.SWING_L) && (feet & 1) ? 1 : 0, stR = (g !== Gait.SWING_R) && (feet & 2) ? 1 : 0;
    // swing leg: gravity compensation and the foot servo
    this.swTau[o] = this.swTau[o + 1] = this.swTau[o + 2] = 0;
    if (g === Gait.SWING_L || g === Gait.SWING_R) {
      const sw = g === Gait.SWING_L ? 0 : 1;
      this.legGravComp(r, sw, tone);
      this.footServo(r, sw, tone);
    }
    if (!stL && !stR) {
      // Both feet off the ground (a hop, a stumble, a running flight): no support and no traction, but the hips still
      // hold the pelvis's attitude against the legs — an internal torque that keeps him upright as his limbs land.
      if (g !== Gait.SWING_L && g !== Gait.SWING_R) return;
      const aL = g === Gait.SWING_L ? 0 : 1, aR = 1 - aL;
      this.attitude(r, g, tone);
      _att[1] = 0; // (yaw: nothing to twist against)
      const tl = Math.hypot(_att[0], _att[1], _att[2]), tmax = this.attMax * tone * 0.6;
      const k = tl > tmax ? tmax / tl : 1;
      if (aL > 0) S.torque(r, Bd.THIGH_L, Bd.PELVIS, _att[0] * k * aL, _att[1] * k * aL, _att[2] * k * aL);
      if (aR > 0) S.torque(r, Bd.THIGH_R, Bd.PELVIS, _att[0] * k * aR, _att[1] * k * aR, _att[2] * k * aR);
      return;
    }
    // load split by how close each foot is under the COM
    let sL = stL, sR = stR;
    if (stL && stR) {
      this.ankle(r, 0, _hip); this.ankle(r, 1, _knee);
      const dl = Math.hypot(_hip[0] - this.com[o], _hip[2] - this.com[o + 2]), dr = Math.hypot(_knee[0] - this.com[o], _knee[2] - this.com[o + 2]);
      sL = (dr + 0.05) / (dl + dr + 0.1); sR = 1 - sL;
    }
    this.share[r * 2] = sL; this.share[r * 2 + 1] = sR;
    // virtual force on the hips: weight, height PD, speed tracking (bounded by friction)
    const kt = r * nb + Bd.PELVIS;
    this.pivot(r, Jt.HIP_L, _hip);
    const hNow = (_hip[1] + this.S.x[kt * 3 + 1] - 0.09) * 0.5 - this.ground[r]; // hip joints above the ground
    const kph = this.kph * tone, kdh = this.kdh * tone;
    // (vertical speed is damped relative to the ground under him: walking down a slope is not falling)
    const vyRel = this.comV[o + 1] - this.gSlope[r * 2] * this.comV[o] - this.gSlope[r * 2 + 1] * this.comV[o + 2];
    let fy = M * G + kph * (this.pelH[r] - hNow) - kdh * vyRel;
    fy = clamp(fy, M * G * 0.3, M * G * this.fyMax);
    if (this.running[r] && (g === Gait.SWING_L || g === Gait.SWING_R)) {
      // a running stance: a bounce whose impulse carries him through the coming flight (SLIP)
      const Tc = this.tc[r], Tf = this.tf[r], sT = clamp(this.gt[r] / Tc, 0, 1);
      fy = sT < 1 ? this.thr * M * G * (Tc + Tf) / Tc * 1.5708 * Math.sin(Math.PI * sT) + this.kRunH * kph * (this.pelH[r] - hNow) - 0.25 * kdh * vyRel : M * G * 0.3;
      fy = clamp(fy, 0, M * G * 4);
    }
    fy *= tone; // a stunned or dying man's legs carry only what his muscles still give
    if (r === 0) { this.dbg[5] = fy; this.dbg[6] = hNow; }
    const vdx = this.vC[r * 2], vdz = this.vC[r * 2 + 1];
    let fx: number, fz: number;
    if (stL && stR && Math.hypot(vdx, vdz) < 0.2) {
      // standing: the ankles hold the COM over the middle of the feet (ankle strategy)
      this.ankle(r, 0, _hip); this.ankle(r, 1, _knee);
      const fwx = Math.sin(this.cmdYaw[r]) * 0.05, fwz = Math.cos(this.cmdYaw[r]) * 0.05;
      const mx = (_hip[0] + _knee[0]) * 0.5 + fwx, mz = (_hip[2] + _knee[2]) * 0.5 + fwz;
      fx = M * (this.kpStand * (mx - this.com[o]) - this.kdStand * this.comV[o]);
      fz = M * (this.kpStand * (mz - this.com[o + 2]) - this.kdStand * this.comV[o + 2]);
    } else {
      const kv = M * this.kvMove;
      fx = kv * (vdx - this.comV[o]); fz = kv * (vdz - this.comV[o + 2]);
    }
    const fh = Math.hypot(fx, fz), fmax = 0.35 * fy;
    if (fh > fmax) { fx *= fmax / fh; fz *= fmax / fh; }
    // attitude: the pelvis to its desired orientation
    this.attitude(r, g, tone);
    let tx = _att[0], ty = _att[1], tz = _att[2];
    // a foot can only twist the body as hard as its friction allows (≈ μ·load·6 cm); beyond that it would spin
    const tyMax = 0.9 * fy * this.footR * (stL + stR);
    const tyC = clamp(ty, -tyMax, tyMax);
    // Foot authority: what the planted feet cannot twist (their small contact patches), a bounded external yaw torque
    // supplies — only while a foot is planted, so a body in the air or knocked down gets no help.
    const ex = clamp(ty - tyC, -this.assistYaw * tone, this.assistYaw * tone);
    S.tq[kt * 3 + 1] += ex;
    ty = tyC;
    const tl = Math.hypot(tx, ty, tz), tmax = this.attMax * tone;
    if (tl > tmax) { tx *= tmax / tl; ty *= tmax / tl; tz *= tmax / tl; }
    for (let side = 0; side < 2; side++) {
      const sh = side ? sR : sL;
      if (sh <= 0) continue;
      const th = side ? Bd.THIGH_R : Bd.THIGH_L, sn = side ? Bd.SHIN_R : Bd.SHIN_L, ft = side ? Bd.FOOT_R : Bd.FOOT_L;
      this.pivot(r, side ? Jt.HIP_R : Jt.HIP_L, _hip);
      this.pivot(r, side ? Jt.KNEE_R : Jt.KNEE_L, _knee);
      this.ankle(r, side, _ank);
      // a wounded leg gives under him: it carries only what its muscles still can
      const lw = 1 - this.hurt[r * 4 + side];
      let Fx = fx * sh * lw, Fz = fz * sh * lw;
      const Fy = fy * sh * lw;
      {
        // the leg pushes along itself (a spring leg): braking while the foot is ahead, driving once it is behind
        const dy = _hip[1] - _ank[1], ka = this.running[r] ? this.kAxRun : this.kAx;
        if (dy > 0.2 && ka > 0) {
          let ax = Fy * (_hip[0] - _ank[0]) / dy * ka, az = Fy * (_hip[2] - _ank[2]) / dy * ka;
          const al = Math.hypot(ax, az), am = 0.8 * Fy;
          if (al > am) { ax *= am / al; az *= am / al; }
          Fx += ax; Fz += az;
        }
      }
      // knee: (hip − knee) × F on the thigh (and back on the shin)
      let ax = _hip[0] - _knee[0], ay = _hip[1] - _knee[1], az = _hip[2] - _knee[2];
      S.torque(r, sn, th, ay * Fz - az * Fy, az * Fx - ax * Fz, ax * Fy - ay * Fx);
      // ankle: (hip − ankle) × F on the shin (and back on the foot) — but only as much as the foot can push
      // against the ground without tipping: its centre of pressure stays between heel and toe, edge and edge.
      ax = _hip[0] - _ank[0]; ay = _hip[1] - _ank[1]; az = _hip[2] - _ank[2];
      this.footClamp(r, ft, ay * Fz - az * Fy, az * Fx - ax * Fz, ax * Fy - ay * Fx, Fy);
      S.torque(r, ft, sn, _e[0], _e[1], _e[2]);
      // hip: the attitude torque on the pelvis, reacted by the stance thigh
      S.torque(r, th, Bd.PELVIS, tx * sh, ty * sh, tz * sh);
    }
  }

  /** The stance hip's torque on the pelvis → _att: PD to its desired attitude, plus what the waist, the swing hip and
   *  the swing foot's servo do to the pelvis (cancelled, SIMBICON). */
  private attitude(r: number, g: number, tone: number): void {
    const S = this.S, nj = S.nj, o = r * 3, kt = r * S.nb + Bd.PELVIS;
    qmulConj(this.pelQ, r * 4, S.q, kt * 4, _a, 0); qlog(_a, 0, _e, 0);
    const kpa = this.kpa * tone, kda = this.kda * tone;
    let tx = kpa * _e[0] - kda * S.w[kt * 3], ty = kpa * _e[1] - kda * S.w[kt * 3 + 1], tz = kpa * _e[2] - kda * S.w[kt * 3 + 2];
    let dd = (r * nj + Jt.WAIST) * 3;
    tx += S.dTau[dd]; ty += S.dTau[dd + 1]; tz += S.dTau[dd + 2];
    if (g === Gait.SWING_L || g === Gait.SWING_R) {
      dd = (r * nj + (g === Gait.SWING_L ? Jt.HIP_L : Jt.HIP_R)) * 3;
      tx += S.dTau[dd]; ty += S.dTau[dd + 1]; tz += S.dTau[dd + 2];
    }
    _att[0] = tx + this.swTau[o] + this.upTau[o]; _att[1] = ty + this.swTau[o + 1]; _att[2] = tz + this.swTau[o + 2] + this.upTau[o + 2];
  }

  /**
   * Residual root control: a bounded force and torque on the pelvis (and the chest's tilt) that make up what his legs
   * and feet fall short of in keeping him on his intended path, at his height and upright — the standard stabiliser of
   * an active ragdoll. Bounded (rH, rV body weights; rT N·m), only while his feet are on the ground (fading out over a
   * short time in the air), scaled by muscle tone and by his balance, which a hit or a blast takes away: shoved hard
   * enough, the budget is not enough and he stumbles or goes down. Documented in GAME.md §8.17.
   */
  private residual(r: number): void {
    const S = this.S, nb = S.nb, o = r * 3, M = this.mass(r), kt = r * nb + Bd.PELVIS;
    const k = this.tn(r) * this.bal[r] * clamp(1 - (this.air[r] - 0.25) / 0.3, 0, 1);
    if (k <= 0) return;
    const c = this.com, v = this.comV;
    // horizontal: onto the intended path at the commanded velocity
    let fx = M * (this.rKp * (this.ref[o] - c[o]) + this.rKd * (this.vC[r * 2] - v[o]));
    let fz = M * (this.rKp * (this.ref[o + 2] - c[o + 2]) + this.rKd * (this.vC[r * 2 + 1] - v[o + 2]));
    const fl = Math.hypot(fx, fz), fm = this.rH * M * G * k;
    if (fl > fm) { fx *= fm / fl; fz *= fm / fl; }
    // vertical: the hips at their height (the running bounce is the legs' own)
    this.pivot(r, Jt.HIP_L, _hip);
    const hNow = (_hip[1] + S.x[kt * 3 + 1] - 0.09) * 0.5 - this.ground[r];
    const kv = this.running[r] ? 0.25 : 1;
    const vyRel = v[o + 1] - this.gSlope[r * 2] * v[o] - this.gSlope[r * 2 + 1] * v[o + 2];
    const fy = clamp(M * (this.rKpV * kv * (this.pelH[r] - hNow) - this.rKdV * kv * vyRel), -this.rV * M * G * k, this.rV * M * G * k);
    S.fo[kt * 3] += fx; S.fo[kt * 3 + 1] += fy; S.fo[kt * 3 + 2] += fz;
    if (r === 0) { this.dbg[8] = fx; this.dbg[9] = fy; this.dbg[10] = fz; }
    // upright: pelvis to its attitude, chest to its lean (pitch and roll; yaw is the feet's, see assistYaw)
    const tm = this.rT * k;
    qmulConj(this.pelQ, r * 4, S.q, kt * 4, _a, 0); qlog(_a, 0, _e, 0);
    S.tq[kt * 3] += clamp(this.rKpT * _e[0] - this.rKdT * S.w[kt * 3], -tm, tm);
    S.tq[kt * 3 + 2] += clamp(this.rKpT * _e[2] - this.rKdT * S.w[kt * 3 + 2], -tm, tm);
    const kc = r * nb + Bd.TORSO;
    qmul(S.q, kt * 4, S.dT, (r * S.nj + Jt.WAIST) * 4, _b, 0); // the chest where the waist muscle wants it
    qmulConj(_b, 0, S.q, kc * 4, _a, 0); qlog(_a, 0, _e, 0);
    S.tq[kc * 3] += clamp(this.rKpT * 0.5 * _e[0] - this.rKdT * 0.5 * S.w[kc * 3], -tm * 0.5, tm * 0.5);
    S.tq[kc * 3 + 2] += clamp(this.rKpT * 0.5 * _e[2] - this.rKdT * 0.5 * S.w[kc * 3 + 2], -tm * 0.5, tm * 0.5);
  }

  /** Ankle torque (world) limited to what foot body ft can bear under load fy (foot frame: pitch heel/toe, roll) → _e. */
  private footClamp(r: number, ft: number, tx: number, ty: number, tz: number, fy: number): void {
    const S = this.S, k = (r * S.nb + ft) * 4;
    qrot(S.q, k, tx, ty, tz, _v, 0, true);
    const L = Math.max(0, fy) * 0.9;
    _v[0] = clamp(_v[0], -L * 0.16, L * 0.06);
    _v[2] = clamp(_v[2], -L * 0.05, L * 0.05);
    qrot(S.q, k, _v[0], _v[1], _v[2], _e, 0);
  }

  /** Feed-forward torque holding up everything distal of joint j (body b and its forearm/gun chain). */
  private gravComp(r: number, j: number, b: number, extra: number, share: number, tone: number): void {
    const S = this.S, nb = S.nb;
    this.pivot(r, j, _p);
    let tx = 0, tz = 0;
    const acc = (k: number, m: number) => { const dx = S.x[k * 3] - _p[0], dz = S.x[k * 3 + 2] - _p[2]; tx -= dz * m * G; tz += dx * m * G; };
    acc(r * nb + b, 1 / S.im[r * nb + b]);
    if (extra >= 0 && S.jOn[r * S.nj + Jt.GRIP]) acc(r * nb + extra, share / S.im[r * nb + extra]);
    // gravity's torque about the pivot is (c − p) × (0, −mg, 0) = (dz·mg, 0, −dx·mg); the muscle exerts the opposite
    S.torque(r, S.sk.parent[j], b, tx * tone, 0, tz * tone);
    if (j === Jt.ELB_L || j === Jt.ELB_R) {
      // and the shoulder carries the upper arm as well as the forearm and weapon share
      const js = j === Jt.ELB_L ? Jt.SHO_L : Jt.SHO_R, ub = j === Jt.ELB_L ? Bd.UARM_L : Bd.UARM_R;
      this.pivot(r, js, _p);
      tx = 0; tz = 0;
      acc(r * nb + ub, 1 / S.im[r * nb + ub]); acc(r * nb + b, 1 / S.im[r * nb + b]);
      if (extra >= 0 && S.jOn[r * S.nj + Jt.GRIP]) acc(r * nb + extra, share / S.im[r * nb + extra]);
      S.torque(r, Bd.TORSO, ub, tx * tone, 0, tz * tone);
    }
  }

  /** Cartesian servo of swing ankle `sw` onto its path: F = m(kp·e + kd·ė), realised as hip and knee torques (Jᵀ). */
  private footServo(r: number, sw: number, tone: number): void {
    const S = this.S, nb = S.nb, o = r * 3;
    const th = sw ? Bd.THIGH_R : Bd.THIGH_L, sn = sw ? Bd.SHIN_R : Bd.SHIN_L, ft = sw ? Bd.FOOT_R : Bd.FOOT_L;
    this.ankle(r, sw, _ank);
    S.pointVel(r * nb + sn, _ank[0], _ank[1], _ank[2], _w);
    const m = 15 * tone, kp = this.swKp, kd = this.swKd;
    let fx = m * (kp * (this.swP[o] - _ank[0]) + kd * (this.swV[o] - _w[0]));
    let fy = m * (kp * (this.swP[o + 1] - _ank[1]) + kd * (this.swV[o + 1] - _w[1]));
    let fz = m * (kp * (this.swP[o + 2] - _ank[2]) + kd * (this.swV[o + 2] - _w[2]));
    const fl = Math.hypot(fx, fy, fz), fm = this.swMax * tone;
    if (fl > fm) { fx *= fm / fl; fy *= fm / fl; fz *= fm / fl; }
    this.pivot(r, sw ? Jt.HIP_R : Jt.HIP_L, _hip);
    this.pivot(r, sw ? Jt.KNEE_R : Jt.KNEE_L, _knee);
    // knee: (ankle − knee) × F, shin against thigh; hip: (ankle − hip) × F, thigh against pelvis
    let ax = _ank[0] - _knee[0], ay = _ank[1] - _knee[1], az = _ank[2] - _knee[2];
    S.torque(r, th, sn, ay * fz - az * fy, az * fx - ax * fz, ax * fy - ay * fx);
    ax = _ank[0] - _hip[0]; ay = _ank[1] - _hip[1]; az = _ank[2] - _hip[2];
    const tx = ay * fz - az * fy, ty = az * fx - ax * fz, tz = ax * fy - ay * fx;
    S.torque(r, Bd.PELVIS, th, tx, ty, tz);
    this.swTau[o] += tx; this.swTau[o + 1] += ty; this.swTau[o + 2] += tz;
    void ft;
  }

  /** The waist carries everything above it: torso, head, arms and the weapon. */
  private upperGravComp(r: number, tone: number): void {
    const S = this.S, nb = S.nb;
    this.pivot(r, Jt.WAIST, _p);
    let tx = 0, tz = 0;
    for (let b = Bd.TORSO; b <= Bd.FARM_R; b++) { const k = r * nb + b, m = 1 / S.im[k]; tx -= (S.x[k * 3 + 2] - _p[2]) * m * G; tz += (S.x[k * 3] - _p[0]) * m * G; }
    if (S.jOn[r * S.nj + Jt.GRIP]) { const k = r * nb + Bd.GUN, m = 1 / S.im[k]; tx -= (S.x[k * 3 + 2] - _p[2]) * m * G; tz += (S.x[k * 3] - _p[0]) * m * G; }
    S.torque(r, Bd.PELVIS, Bd.TORSO, tx * tone, 0, tz * tone);
    // (the stance hip cancels this on the pelvis along with the waist muscle)
    this.upTau[r * 3] = tx * tone; this.upTau[r * 3 + 2] = tz * tone;
  }

  private legGravComp(r: number, side: number, tone: number): void {
    const S = this.S, nb = S.nb;
    const th = side ? Bd.THIGH_R : Bd.THIGH_L, sn = side ? Bd.SHIN_R : Bd.SHIN_L, ft = side ? Bd.FOOT_R : Bd.FOOT_L;
    for (const [j, first, parent] of side ? LEG_R : LEG_L) {
      this.pivot(r, j, _p);
      let tx = 0, tz = 0;
      for (let b = first; b <= ft; b++) { const k = r * nb + b, m = 1 / S.im[k]; tx -= (S.x[k * 3 + 2] - _p[2]) * m * G; tz += (S.x[k * 3] - _p[0]) * m * G; }
      S.torque(r, parent, first, tx * tone, 0, tz * tone);
    }
    void th; void sn;
  }

  // ---------------------------------------------------------------- pose snapping (spawn, promotion)

  /**
   * Puts rig r into the pose its muscles are aiming for, with the pelvis at (px, py?, pz) facing yaw, moving at
   * (vx, vy, vz): forward kinematics from the pelvis through every drive target. py = ground height under him.
   */
  snap(r: number, px: number, gy: number, pz: number, yaw: number, vx: number, vy: number, vz: number): void {
    const S = this.S, nb = S.nb, nj = S.nj, sk = S.sk;
    // pelvis
    const kp = r * nb + Bd.PELVIS;
    qyaw(yaw, _a, 0);
    for (let a = 0; a < 4; a++) S.q[kp * 4 + a] = _a[a];
    S.x[kp * 3] = px; S.x[kp * 3 + 1] = gy + COM[0][1] - 0.03 - this.crouch[r] * 0.3; S.x[kp * 3 + 2] = pz;
    // targets were set relative to the current (possibly stale) parents: re-run them against the snapped chain
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < nj; j++) {
        if (j === Jt.SUPPORT) continue;
        const p = r * nb + sk.parent[j], c = r * nb + sk.child[j], d = r * nj + j;
        qmul(S.q, p * 4, S.dT, d * 4, _b, 0);
        for (let a = 0; a < 4; a++) S.q[c * 4 + a] = _b[a];
        qrot(S.q, p * 4, S.aP[d * 3], S.aP[d * 3 + 1], S.aP[d * 3 + 2], _v, 0);
        qrot(S.q, c * 4, S.aC[d * 3], S.aC[d * 3 + 1], S.aC[d * 3 + 2], _w, 0);
        for (let a = 0; a < 3; a++) S.x[c * 3 + a] = S.x[p * 3 + a] + _v[a] - _w[a];
      }
      if (pass === 0) { this.measure(r); this.targets(r, 0); }
    }
    // feet on the ground: lift the whole body so the lowest foot sphere rests on it
    let lift = -1e9;
    for (let c = 0; c < S.nc; c++) {
      const b = sk.cBody[c];
      if (b !== Bd.FOOT_L && b !== Bd.FOOT_R) continue;
      S.point(r, b, sk.cOff[c * 3], sk.cOff[c * 3 + 1], sk.cOff[c * 3 + 2], _v);
      this.ground_(_v[0], _v[2], _v[1], _gnd);
      lift = Math.max(lift, _gnd[0] + sk.cRad[c] - _v[1]);
    }
    for (let b = 0; b < nb; b++) {
      const k = r * nb + b;
      S.x[k * 3 + 1] += lift;
      for (let a = 0; a < 3; a++) S.xp[k * 3 + a] = S.x[k * 3 + a];
      for (let a = 0; a < 4; a++) S.qp[k * 4 + a] = S.q[k * 4 + a];
      S.v[k * 3] = vx; S.v[k * 3 + 1] = vy; S.v[k * 3 + 2] = vz;
      S.w[k * 3] = S.w[k * 3 + 1] = S.w[k * 3 + 2] = 0;
    }
    S.refreshI(r);
    this.gait[r] = Gait.DOUBLE; this.gt[r] = 0; this.ds[r] = 0;
    // (the intended velocity starts as the one he was placed with, not whatever the old body was doing)
    this.vC[r * 2] = vx; this.vC[r * 2 + 1] = vz;
    this.resetRef(r);
  }
}

const LOWER = [Bd.PELVIS, Bd.THIGH_L, Bd.SHIN_L, Bd.FOOT_L, Bd.THIGH_R, Bd.SHIN_R, Bd.FOOT_R];
const LEG_L: [number, number, number][] = [[Jt.HIP_L, Bd.THIGH_L, Bd.PELVIS], [Jt.KNEE_L, Bd.SHIN_L, Bd.THIGH_L], [Jt.ANK_L, Bd.FOOT_L, Bd.SHIN_L]];
const LEG_R: [number, number, number][] = [[Jt.HIP_R, Bd.THIGH_R, Bd.PELVIS], [Jt.KNEE_R, Bd.SHIN_R, Bd.THIGH_R], [Jt.ANK_R, Bd.FOOT_R, Bd.SHIN_R]];
void _qT; void _M4; void qlog; void _c; void _d;
