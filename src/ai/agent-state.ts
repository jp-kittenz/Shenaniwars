import { AI_TUNING, Action } from './types.ts';

/**
 * Structure-of-arrays state for every soldier (indexed by soldier id), shared
 * by perception, utility, squads and the vehicle orchestrator. Allocated once.
 */
export class AgentStateBuffers {
  readonly n: number;
  readonly action: Uint8Array;
  readonly actionStart: Float32Array;
  readonly commitUntil: Float32Array;
  readonly actionScore: Float32Array;
  /** 0..1, rises with near misses / hits / nearby blasts, decays over time. */
  readonly suppression: Float32Array;
  /** Bearing of a recent noise this soldier heard (NaN none): posted soldiers turn to watch it. */
  readonly heardYaw: Float32Array;
  /** 0..1, falls with casualties and suppression, recovers near the leader and in cover. */
  readonly morale: Float32Array;
  /** Decaying directional threat vector (where incoming fire comes from). */
  readonly threatX: Float32Array;
  readonly threatZ: Float32Array;
  readonly lastTactical: Float32Array;
  readonly lastPerception: Float32Array;
  readonly lod: Uint8Array;
  readonly fireteam: Uint8Array;
  readonly coverNode: Int32Array;
  readonly arrived: Uint8Array;
  readonly smokeReadyAt: Float32Array;
  readonly lastHitAt: Float32Array;
  readonly nextShareAt: Float32Array;
  readonly nextRadioAt: Float32Array;
  /** Seat ticket id held (-1 none). */
  readonly ticket: Int32Array;
  /** Vehicle id a support soldier is repairing / soldier id being healed. */
  readonly repairTarget: Int32Array;
  readonly healTarget: Int32Array;
  /** 1 while in the final assault on a flag (marching fire). */
  readonly rushing: Uint8Array;
  /** Until when he wants out of the fight (badly hurt or broken): several of them make the squad withdraw as one (squad-play.ts). */
  readonly wantOut: Float32Array;
  /** Formation slot within the squad. */
  readonly slot: Uint8Array;
  readonly rng: Uint32Array;

  constructor(n: number, seed: number) {
    this.n = n;
    this.action = new Uint8Array(n).fill(Action.PATROL);
    this.actionStart = new Float32Array(n);
    this.commitUntil = new Float32Array(n);
    this.actionScore = new Float32Array(n);
    this.suppression = new Float32Array(n);
    this.heardYaw = new Float32Array(n).fill(NaN);
    this.morale = new Float32Array(n).fill(1);
    this.threatX = new Float32Array(n);
    this.threatZ = new Float32Array(n);
    this.lastTactical = new Float32Array(n);
    this.lastPerception = new Float32Array(n);
    this.lod = new Uint8Array(n);
    this.fireteam = new Uint8Array(n);
    this.coverNode = new Int32Array(n).fill(-1);
    this.arrived = new Uint8Array(n);
    this.smokeReadyAt = new Float32Array(n);
    this.lastHitAt = new Float32Array(n).fill(-100);
    this.nextShareAt = new Float32Array(n);
    this.nextRadioAt = new Float32Array(n);
    this.ticket = new Int32Array(n).fill(-1);
    this.repairTarget = new Int32Array(n).fill(-1);
    this.healTarget = new Int32Array(n).fill(-1);
    this.slot = new Uint8Array(n);
    this.rushing = new Uint8Array(n);
    this.wantOut = new Float32Array(n);
    this.rng = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.rng[i] = (seed * 2654435761 + i * 40503) >>> 0;
  }

  /** Clears transient state for a (re)spawned soldier. */
  resetSoldier(i: number, time: number): void {
    this.action[i] = Action.PATROL; this.actionStart[i] = time; this.commitUntil[i] = 0; this.actionScore[i] = 0;
    this.suppression[i] = 0; this.morale[i] = 1; this.threatX[i] = 0; this.threatZ[i] = 0;
    this.coverNode[i] = -1; this.arrived[i] = 0; this.lastHitAt[i] = -100; this.smokeReadyAt[i] = 0;
    this.repairTarget[i] = -1; this.healTarget[i] = -1;
    // Stagger perception/tactics deterministically by id.
    this.lastTactical[i] = time - ((i * 0.618034) % 1) / AI_TUNING.tacticalHz;
    this.lastPerception[i] = time - ((i * 0.381966) % 1) / AI_TUNING.perceptionHz;
  }
}

// ================================================================= Milestone 5: semantic physical actions

/**
 * What a soldier is physically doing, as semantic enums and impulse vectors (no keyframed clips): today the
 * instanced pose system reads `stanceTarget`; the PD-controlled active ragdoll of a later milestone will read the
 * rest (actions, tethers, impulses) without touching gameplay or AI code. Allocated at MM1 capacity (500).
 */
export const PhysAct = {
  IDLE: 0, MOVE: 1, FIRE: 2, COVER: 3, BUDDY_DRAG: 4, CPR: 5, PLAY_DEAD: 6, SURRENDER: 7, GEAR_STRIP: 8, FAST_ROPE: 9,
  PARACHUTE: 10, TRENCH_DIG: 11, COPE_CAGE: 12, MECH_REPAIR: 13, TANK_DESANT: 14, SUPPRESSION_FLINCH: 15, CRATER_DIVE: 16,
  DOWNED: 17, HEAL: 18, BUILD: 19, SEATED: 20, ESCORTED: 21, RECON_FIRE: 22,
} as const;
export const PHYS_ACT_NAMES = ['IDLE', 'MOVE', 'FIRE', 'COVER', 'BUDDY_DRAG', 'CPR', 'PLAY_DEAD', 'SURRENDER', 'GEAR_STRIP', 'FAST_ROPE', 'PARACHUTE',
  'TRENCH_DIG', 'COPE_CAGE', 'MECH_REPAIR', 'TANK_DESANT', 'SUPPRESSION_FLINCH', 'CRATER_DIVE', 'DOWNED', 'HEAL', 'BUILD', 'SEATED', 'ESCORTED', 'RECON_FIRE'];
export const Tether = { NONE: 0, DRAG: 1, CARRY: 2, ESCORT: 3, ROPE: 4, SEAT: 5 } as const;
export const HitZone = { NONE: 0, HEAD: 1, TORSO: 2, LEGS: 3, BLAST: 4, SPALL: 5 } as const;

export class PhysicalActionBuffers {
  readonly n: number;
  /** 0 stand, 1 crouch, 2 prone, 3 seated, 4 downed. */
  readonly stanceTarget: Uint8Array;
  readonly physicalAction: Uint8Array;
  readonly tetherTargetId: Int32Array;
  readonly tetherMode: Uint8Array;
  /** Last ballistic / blast / recoil impulse (world, N·s scale) and where it struck; decays over 0.5 s. */
  readonly impulseX: Float32Array;
  readonly impulseY: Float32Array;
  readonly impulseZ: Float32Array;
  readonly hitZoneHint: Uint8Array;
  readonly impulseT: Float32Array;
  readonly counts = new Uint32Array(23);

  constructor(n = 500) {
    this.n = n;
    this.stanceTarget = new Uint8Array(n); this.physicalAction = new Uint8Array(n);
    this.tetherTargetId = new Int32Array(n).fill(-1); this.tetherMode = new Uint8Array(n);
    this.impulseX = new Float32Array(n); this.impulseY = new Float32Array(n); this.impulseZ = new Float32Array(n);
    this.hitZoneHint = new Uint8Array(n); this.impulseT = new Float32Array(n).fill(-1e9);
  }

  /** A hit (combat.js): impulse along the round / blast direction and the zone struck. */
  impulse(id: number, x: number, y: number, z: number, zone: number, time: number): void {
    if (id < 0 || id >= this.n) return;
    this.impulseX[id] = x; this.impulseY[id] = y; this.impulseZ[id] = z; this.hitZoneHint[id] = zone; this.impulseT[id] = time;
  }

  /** Writes one soldier's semantic state (director, at the perception rate). */
  set(id: number, stance: number, act: number, tether: number, mode: number): void {
    if (id < 0 || id >= this.n) return;
    this.stanceTarget[id] = stance; this.physicalAction[id] = act; this.tetherTargetId[id] = tether; this.tetherMode[id] = mode;
    this.counts[act]++;
  }
}
