/**
 * M1 → M2 soldier skeleton contract (data only: no physics runs here).
 *
 * The canonical anatomical joint hierarchy, the 16 ragdoll bodies M2's PD-controller continuous active ragdoll and
 * 70-30 recoil solver will drive, the WEAPON_GRIP_R/L and HELMET_CAM_MOUNT sockets, the goggle-tier gear bits, and
 * the 1,000-slot typed-array pose / impulse buffers. The render rig (soldier-rig.js: 19 render bones in one GPU
 * bone texture, 4 instanced draw calls) maps onto these joints one-to-one, so M2 attaches to the same transforms
 * and buffers: no mesh re-export, no new shader attributes, no keyframed animation clips.
 */
import { BONE, RIG } from './soldier-rig.js';
import { Profile } from '../ai/roles.ts';

/** MM2 headroom: every per-soldier pose buffer is sized for 500v500. */
export const POSE_CAPACITY = 1000;

/** Canonical anatomical joints (pivots), parents first. */
export const Joint = {
  PELVIS: 0, SPINE_LOWER: 1, SPINE_UPPER: 2, NECK: 3, HEAD: 4,
  CLAVICLE_L: 5, UPPER_ARM_L: 6, FOREARM_L: 7, HAND_L: 8,
  CLAVICLE_R: 9, UPPER_ARM_R: 10, FOREARM_R: 11, HAND_R: 12,
  THIGH_L: 13, CALF_L: 14, FOOT_L: 15, THIGH_R: 16, CALF_R: 17, FOOT_R: 18,
} as const;
export const JOINT_COUNT = 19;
export const JOINT_NAMES = ['pelvis', 'spineLower', 'spineUpper', 'neck', 'head', 'clavicleL', 'upperArmL', 'forearmL', 'handL',
  'clavicleR', 'upperArmR', 'forearmR', 'handR', 'thighL', 'calfL', 'footL', 'thighR', 'calfR', 'footR'] as const;
/** Parent joint (-1 root). */
export const JOINT_PARENT = new Int8Array([-1, 0, 1, 2, 3, 2, 5, 6, 7, 2, 9, 10, 11, 0, 13, 14, 0, 16, 17]);

/**
 * Rest pivots in the soldier's local frame (metres; +y up, +z forward, +x the soldier's left), from the render rig's
 * dimensions so the ragdoll bodies line up with the drawn limbs.
 */
export const JOINT_REST = new Float32Array([
  0, RIG.hipY, 0,                                                     // pelvis
  0, RIG.hipY + RIG.waist, 0,                                         // spineLower
  0, RIG.hipY + RIG.waist + 0.22, 0,                                  // spineUpper
  0, RIG.hipY + RIG.waist + RIG.neck, 0,                              // neck
  0, RIG.hipY + RIG.waist + RIG.neck + 0.15, 0.01,                    // head (centre)
  0.1, RIG.hipY + RIG.waist + RIG.shoulderY, 0,                       // clavicleL
  RIG.shoulderX, RIG.hipY + RIG.waist + RIG.shoulderY, 0,             // upperArmL
  RIG.shoulderX, RIG.hipY + RIG.waist + RIG.shoulderY - RIG.upperArm, 0, // forearmL
  RIG.shoulderX, RIG.hipY + RIG.waist + RIG.shoulderY - RIG.upperArm - RIG.foreArm, 0, // handL
  -0.1, RIG.hipY + RIG.waist + RIG.shoulderY, 0,                      // clavicleR
  -RIG.shoulderX, RIG.hipY + RIG.waist + RIG.shoulderY, 0,            // upperArmR
  -RIG.shoulderX, RIG.hipY + RIG.waist + RIG.shoulderY - RIG.upperArm, 0,
  -RIG.shoulderX, RIG.hipY + RIG.waist + RIG.shoulderY - RIG.upperArm - RIG.foreArm, 0,
  RIG.hipX, RIG.hipY - RIG.hipDrop, 0,                                // thighL
  RIG.hipX, RIG.hipY - RIG.hipDrop - RIG.thigh, 0,                    // calfL
  RIG.hipX, RIG.hipY - RIG.hipDrop - RIG.thigh - RIG.shin, 0.04,      // footL
  -RIG.hipX, RIG.hipY - RIG.hipDrop, 0,
  -RIG.hipX, RIG.hipY - RIG.hipDrop - RIG.thigh, 0,
  -RIG.hipX, RIG.hipY - RIG.hipDrop - RIG.thigh - RIG.shin, 0.04,
]);

/** The 16 ragdoll bodies (neck and clavicles are fixed joints inside the spine / chest bodies). */
export const RAGDOLL_BONES = 16;
export const RagdollBody = {
  PELVIS: 0, SPINE_LOWER: 1, SPINE_UPPER: 2, HEAD: 3, UPPER_ARM_L: 4, FOREARM_L: 5, HAND_L: 6, UPPER_ARM_R: 7, FOREARM_R: 8, HAND_R: 9,
  THIGH_L: 10, CALF_L: 11, FOOT_L: 12, THIGH_R: 13, CALF_R: 14, FOOT_R: 15,
} as const;
/** Ragdoll body → the joint it pivots on. */
export const BODY_JOINT = new Uint8Array([0, 1, 2, 4, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
/** Ragdoll body → its parent body (-1 root). */
export const BODY_PARENT = new Int8Array([-1, 0, 1, 2, 2, 4, 5, 2, 7, 8, 0, 10, 11, 0, 13, 14]);
/** Ragdoll body → the render bone (soldier-rig BONE) whose matrix it drives (hands ride the forearm, feet the shin). */
export const BODY_RENDER_BONE = new Uint8Array([
  BONE.PELVIS, BONE.TORSO, BONE.TORSO, BONE.HEAD, BONE.UARM_L, BONE.FARM_L, BONE.FARM_L, BONE.UARM_R, BONE.FARM_R, BONE.FARM_R,
  BONE.THIGH_L, BONE.SHIN_L, BONE.SHIN_L, BONE.THIGH_R, BONE.SHIN_R, BONE.SHIN_R,
]);
/** Recoil split the M2 solver applies (70 % into the weapon / shoulder chain, 30 % into the spine). */
export const RECOIL_SPLIT = [0.7, 0.3] as const;

/** Sockets: a joint and an offset in that joint's frame (render-bone local space). */
export const Socket = { WEAPON_GRIP_R: 0, WEAPON_GRIP_L: 1, HELMET_CAM_MOUNT: 2 } as const;
export const SOCKET_NAMES = ['WEAPON_GRIP_R', 'WEAPON_GRIP_L', 'HELMET_CAM_MOUNT'] as const;
export const SOCKET_BONE = new Uint8Array([BONE.FARM_R, BONE.FARM_L, BONE.HEAD]);
/** Offsets (x, y, z) in the render bone's local frame: grips at the palms, the camera on the right helmet rail. */
export const SOCKET_OFFSET = new Float32Array([
  0, -RIG.foreArm + 0.01, 0.03,
  0, -RIG.foreArm + 0.01, 0.03,
  -0.17, 0.15 + 0.12, 0.03,
]);

/**
 * World position of a socket from a soldier's render-bone matrices (column-major 4×4 per bone, as the
 * SoldierRenderer writes them into its bone texture row). `out` receives x, y, z.
 */
export function socketWorld(boneData: Float32Array, rowOffset: number, socket: number, out: Float32Array | number[]): void {
  const o = rowOffset + SOCKET_BONE[socket] * 16, x = SOCKET_OFFSET[socket * 3], y = SOCKET_OFFSET[socket * 3 + 1], z = SOCKET_OFFSET[socket * 3 + 2];
  const m = boneData;
  out[0] = m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12];
  out[1] = m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13];
  out[2] = m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14];
}

// ---------------------------------------------------------------- gear bits

/** Night-vision gear on the helmet (instance bits 5..7; M2's circular goggle viewport reads it). */
export const GoggleTier = { NONE: 0, MONO_1: 1, BINO_2: 2, QUAD_4: 3, FUSION_COTI: 4 } as const;
export const GOGGLE_NAMES = ['NONE', 'MONO_1', 'BINO_2', 'QUAD_4', 'FUSION_COTI'] as const;
/** Viewport circles per tier (1 / 2 / 4 + the COTI thermal overlay). */
export const GOGGLE_CIRCLES = new Uint8Array([0, 1, 2, 4, 2]);

/** Goggle tier a soldier is issued from his profile (PMC contractors: binoculars; squad leaders: a monocular). */
export function goggleTierFor(profile: number, leader: boolean, pmc: boolean): number {
  switch (profile) {
    case Profile.SF_LEADER: case Profile.SF_OPERATOR: return GoggleTier.QUAD_4;
    case Profile.SF_RECON: case Profile.SF_SNIPER: return GoggleTier.FUSION_COTI;
    case Profile.SF_MEDIC: return GoggleTier.BINO_2;
    case Profile.SCOUT: case Profile.SNIPER: case Profile.MARKSMAN: return GoggleTier.MONO_1;
  }
  if (pmc) return GoggleTier.BINO_2;
  return leader ? GoggleTier.MONO_1 : GoggleTier.NONE;
}

/** Instance attribute packing: skin (bits 0..4), goggle tier (5..7), PMC kit (8..13). */
export function packInstance(skin: number, goggle: number, pmcKit: number, bits = 0): number { return (skin & 31) | ((goggle & 7) << 5) | ((pmcKit & 63) << 8) | bits; }
/**
 * M2 instance bits above the PMC kit (all below 2^24, exact in the float attribute): the leader / officer kit
 * (bit 14, drawn as kit piece 7), goggles flipped down to eye level (15) and the helmet camera running (16).
 */
export const InstanceBit = { LEADER: 1 << 14, NVG_DOWN: 1 << 15, HELMET_CAM: 1 << 16 } as const;

/** Semantic pose flags (one byte per soldier; M2 picks its controller targets from them). */
export const PoseFlag = { STAND: 1, CROUCH: 2, PRONE: 4, SEATED: 8, DOWNED: 16, AIRBORNE: 32, AIMING: 64, DEAD: 128 } as const;

/**
 * The M2 pose / impulse buffers (1,000 slots, allocated once). M1 writes the semantic flags and records impulses
 * and recoil kicks as they happen; nothing integrates them until M2.
 */
export class SoldierPoseBuffers {
  /** Per soldier × 16 bodies × quaternion (x, y, z, w); identity at rest. */
  readonly ragdollBoneQuats = new Float32Array(POSE_CAPACITY * RAGDOLL_BONES * 4);
  /** Per soldier: last impulse (x, y, z, magnitude). */
  readonly ragdollImpulseVec = new Float32Array(POSE_CAPACITY * 4);
  /** Per soldier: recoil kick (pitch, yaw, spine share, time). */
  readonly recoilKickState = new Float32Array(POSE_CAPACITY * 4);
  /** Per soldier: PoseFlag bits. */
  readonly semanticPoseFlags = new Uint8Array(POSE_CAPACITY);
  /** Per soldier: GoggleTier. */
  readonly goggleTier = new Uint8Array(POSE_CAPACITY);
  constructor() { for (let i = 3; i < this.ragdollBoneQuats.length; i += 4) this.ragdollBoneQuats[i] = 1; }

  /** Records an impulse (hit / blast) for soldier `i`. */
  impulse(i: number, x: number, y: number, z: number): void {
    if (i < 0 || i >= POSE_CAPACITY) return;
    const o = i * 4, m = Math.hypot(x, y, z);
    this.ragdollImpulseVec[o] = x; this.ragdollImpulseVec[o + 1] = y; this.ragdollImpulseVec[o + 2] = z; this.ragdollImpulseVec[o + 3] = m;
  }

  /** Records a recoil kick (70-30 split stored for the M2 solver). */
  recoil(i: number, pitch: number, yaw: number, time: number): void {
    if (i < 0 || i >= POSE_CAPACITY) return;
    const o = i * 4;
    this.recoilKickState[o] = pitch; this.recoilKickState[o + 1] = yaw; this.recoilKickState[o + 2] = RECOIL_SPLIT[1]; this.recoilKickState[o + 3] = time;
  }

  reset(): void {
    this.ragdollImpulseVec.fill(0); this.recoilKickState.fill(0); this.semanticPoseFlags.fill(0);
  }
}
