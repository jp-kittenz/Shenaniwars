/**
 * Reward-modulated real-time Micro-MLP v6.5 (frozen contract): per-match adaptive utility modulation nested inside
 * the Q1–Q6 deliberation gate. Two scales:
 *
 *  - Soldier  14 → 8 → 6: a frozen first layer (W1_BASE), a per-soldier adaptive second layer (W2) with eligibility
 *    traces (e2) and a persistent personality bias (b_pers). Its six heads multiply action utilities (sign-aware,
 *    0.5×–1.5×; the withdraw head is capped at 1.25×).
 *  - Commander 10 → 6 → 5: a frozen W1_CMD_BASE, per-faction W2_CMD and bias; its five heads scale operation
 *    candidate utilities (0.75×–1.25×), trained by terminal operation outcomes through epoch-guarded traces.
 *
 * Deterministic systems keep sole authority over physical validity (paths, lines of fire, masks, landmasses, seats):
 * the network only re-weighs options the gate already proposes. Everything lives in one contiguous ArrayBuffer of
 * 325,864 bytes with fixed offsets, allocated once, reset to neutral priors every match, never persisted. Factions
 * learn independently. This module is pure (no game references) and unit-tested; the game glue is
 * src/systems/learning.js.
 */

// ---------------------------------------------------------------- deterministic PRNG

/** Mulberry32 (the contract's exact form). */
export function mulberry32(seed: number): () => number {
  return () => {
    let t = (seed = (seed + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
/** Input sanitiser: finite values clamped to their range, anything else 0. */
export const inp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? clamp(v, lo, hi) : 0);

// ---------------------------------------------------------------- dimensions and layout

export const N_IN = 14, N_HID = 8, N_OUT = 6, W2_N = N_HID * N_OUT; // 48
export const SLOT_STRIDE = 102; // 48 W2 + 48 e2 + 6 b_pers
export const MAX_SLOTS = 500, ROLE_ROWS = 23, SECTORS = 529, SECTOR_N = 23, GADGET_SLOTS = 96, CMD_SLOTS = 16;
export const C_IN = 10, C_HID = 6, C_OUT = 5, CW2_N = C_HID * C_OUT; // 30
export const BUFFER_BYTES = 325864;

/** Byte offsets (the frozen contract). */
export const OFF = {
  W1_BASE: 0, H_CANON: 448, SOLDIER: 1184, RECENT: 205184, GADGET_TR: 221184, GADGET_LIFE: 239616, GADGET_EPOCH: 240000,
  DOCTRINE: 240384, SECTOR_ACC: 249216, SECTOR_PUB: 274608, SPATIAL: 300000, IMPULSE: 308464, OPP_EMA: 316928, OPP_OBS: 316992,
  W1_CMD: 317056, CMD_W: 317296, CMD_BIAS: 317536, CMD_TR: 317576, CMD_EPOCH: 321416, SECTOR_CNT: 321672, LAST_WIN: 323788,
  SECTOR_VALID: 324788, OPP_VALID: 325846,
} as const;

export const HEAD_NAMES = ['ASSAULT', 'COVER', 'MANEUVER', 'FIREPOWER', 'SUPPORT', 'WITHDRAW'];

/**
 * Milestone 5 physical inputs (0..1), an extension beside the frozen 14-input contract: they live in their own
 * pre-allocated MicroMLPInputBuffer (MAX_SLOTS × 9) and their own frozen first-layer rows (W1_M5, seeded), and add
 * to the same eight hidden pre-activations. All-zero inputs reproduce the v6.5 contract exactly.
 */
export const N_IN_M5 = 9;
export const M5_INPUT_NAMES = ['localCoverIntegrity', 'breachFlankExposure', 'suppressionPct', 'investigationSuspicion', 'lkpConeAge',
  'smokeConcealmentFactor', 'vehicleCriticalDanger', 'waterDepthPenalty', 'ammoScarcity'];

// ---------------------------------------------------------------- actions, masks, tau

/** Contract action vocabulary (the game's actions and field duties map onto these). */
export const MA = {
  NONE: 0, ADVANCE: 1, FINAL_ASSAULT: 2, TAKE_COVER: 3, HOLD_POST: 4, FLANK: 5, BOUND: 6, ENGAGE: 7, OVERWATCH_SNIPE: 8,
  RECON_OBSERVE: 9, SUPPRESS: 10, FRAG_PREP: 11, LOOT_CHECKPOINT: 12, RETREAT: 13, REBOARD_TRANSPORT: 14,
  BUDDY_DRAG: 15, SMOKE: 16, HEAL: 17, REPAIR: 18, BUILD: 19, MINE: 20, MORTAR_FIRE: 21, RESUPPLY: 22,
  CAPTURE_POW: 23, ESCORT_POW: 24, RESCUE_POW: 25,
} as const;
export const MA_COUNT = 26;
const C6 = [0, 0, 0, 0, 0, 0];
/** ACTION_HEAD_MASK[action][6]. */
export const ACTION_HEAD_MASK: readonly (readonly number[])[] = [
  C6, [1, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0], [0, 1, 0, 0, 0, 0], [0, 1, 0, 0, 0, 0], [0.4, 0, 1, 0, 0, 0], [0.4, 0, 1, 0, 0, 0],
  [0.4, 0, 0, -0.5, 0, 0], [0, 0.6, 0.4, -0.6, 0.3, 0], [0, 0.6, 0.4, -0.6, 0.3, 0], [0, 0.3, 0, 1, 0, 0], [0, 0.4, 0, 0, 1, 0],
  [0.4, 0.4, 0.3, 0, 0.7, 0], [0, 0.4, 0, 0, 0, 1], [0.3, 0.2, 0, 0, 0, 0.8],
  [0, 0.4, 0, 0, 1, 0], [0, 0.4, 0, 0, 1, 0],
  [0, 0.7, 0, 0, 0.6, 0], [0, 0.7, 0, 0, 0.6, 0], [0, 0.7, 0, 0, 0.6, 0], [0, 0.7, 0, 0, 0.6, 0], [0, 0.7, 0, 0, 0.6, 0], [0, 0.7, 0, 0, 0.6, 0],
  [0.3, 0.6, 0, -0.3, 0.5, 0], [0.3, 0.6, 0, -0.3, 0.5, 0], [0.3, 0.6, 0, -0.3, 0.5, 0],
];
/** Trace time constant: combat / precision / movement 4.5 s, support / medical / engineering / POW 10 s. */
export function tau(ma: number): number { return ma >= MA.BUDDY_DRAG ? 10 : 4.5; }

/**
 * Utility multiplier of one action from the six head multipliers: the head deviations weighted by the action's
 * mask row (normalised by its total weight), so an action reads the heads that describe it; masks of zero (idle)
 * stay at exactly 1.0×.
 */
export function actionMult(mult: ArrayLike<number>, ma: number): number {
  const m = ACTION_HEAD_MASK[ma];
  let s = 0, w = 0;
  for (let o = 0; o < N_OUT; o++) { s += m[o] * (mult[o] - 1); w += Math.abs(m[o]); }
  return w === 0 ? 1 : clamp(1 + s / Math.max(1, w), 0.5, 1.5);
}

/** Sign-aware utility scaling: a positive utility is multiplied, a negative one divided. */
export function scaleUtility(u: number, m: number): number { return u >= 0 ? u * m : u / m; }

// ---------------------------------------------------------------- roles (23 doctrine rows)

/**
 * Profile (roles.ts, 25) → doctrine row (23): the naval-mechanic stub folds into the ground mechanic and the SF team
 * sniper into the sniper row. Clamped, so a profile added later never indexes past the table.
 */
export function roleRow(profile: number): number { return profile < 14 ? profile : profile === 14 ? 12 : profile >= 24 ? 22 : profile - 1; }
/** Engagement and sustain / stealth axes per doctrine row. */
export const ROLE_AXES: readonly (readonly number[])[] = [
  [0, 0], [-0.2, -0.6], [0.2, -0.3], [-0.6, -0.2], [-0.6, 0.5], [-1, 0], [-1, -0.5], [-0.3, 0.7], [-1, 0],
  [-1, 0], [0, -1], [-0.6, -1], [-1, -0.8], [-1, -0.8],
  [-0.3, 1], [1, -1], [1, -1], [-0.3, 0.7], [1, 1], [0.6, 1], [0.3, 1], [1, 1], [-0.3, 1],
];
/** Prior head pattern of each row's gadgets (mines, checkpoints, mortar rounds) for the rank-1 fallback. */
export const ROLE_GADGET_PRIOR: readonly (readonly number[])[] = Array.from({ length: ROLE_ROWS }, (_, r) =>
  r === 10 ? [0, 0.6, 0.3, 0, 1, 0] : r === 11 ? [0, 0.7, 0, 0, 1, 0] : r === 0 ? [0, 0.4, 0, 0.3, 0.8, 0] : [0, 0.5, 0, 0, 0.6, 0]);
/** Combat roles that share peer lessons on the movement heads (riflemen, AT, shock, breacher, marksman, SF, sniper). */
export function combatRow(r: number): boolean { return r <= 2 || (r >= 15 && r <= 22); }

// ---------------------------------------------------------------- commander

export const CmdCat = {
  DIRECT_CAPTURE: 0, DELIBERATE_ASSAULT: 1, SIEGE: 2, AIR_ASSAULT: 3, PRESSURE: 4, SPECIAL_OP: 5, LOGISTICS_OP: 6, BUILD_CHECKPOINT: 7, DEFENSIVE: 8,
} as const;
export const CMD_CAT_NAMES = ['DIRECT_CAPTURE', 'DELIBERATE_ASSAULT', 'SIEGE', 'AIR_ASSAULT', 'PRESSURE/HUNT/STRIKE', 'SPECIAL_OP/CSAR', 'LOGISTICS_OP', 'BUILD_CHECKPOINT', 'DEFENSIVE'];
export const CMD_OP_MASK: readonly (readonly number[])[] = [
  [1, -0.3, 0, 0, 0], [0.2, 1, 0, 0, 0], [-0.2, 0.8, 0, 0, 0.5], [0.2, 0, 1, 0, 0], [-0.4, 0.4, 0.9, 0, 0], [0, 0, 1, 0, 0],
  [0, 0, 0, 1, 0.2], [0, 0, 0, 0.9, 0.5], [-0.3, 0, 0, 0, 1],
];
export const CMD_HEAD_NAMES = ['TEMPO', 'DELIBERATE', 'DEEP', 'SUSTAIN', 'HOLD'];
/** Terminal operation rewards. */
export const OpResult = { SUCCEEDED: 0, FAILED: 1, CANCELLED: 2, REPLACED: 3 } as const;
export function opReward(result: number, cat: number): number {
  if (result === OpResult.SUCCEEDED) return cat >= CmdCat.LOGISTICS_OP ? 1.0 : 1.2;
  return result === OpResult.FAILED ? -0.8 : result === OpResult.CANCELLED ? -0.5 : 0;
}
export function cmdCatMult(multCmd: ArrayLike<number>, cat: number): number {
  const m = CMD_OP_MASK[cat];
  let s = 0, w = 0;
  for (let o = 0; o < C_OUT; o++) { s += m[o] * (multCmd[o] - 1); w += Math.abs(m[o]); }
  return w === 0 ? 1 : clamp(1 + s / Math.max(1, w), 0.75, 1.25);
}

/** Soldier learning rate: rewards 0.16; penalties 0.056 (× 0.6 deep in enemy territory). */
export function eta(R: number, frontlineBalance: number): number { return R > 0 ? 0.16 : 0.056 * (frontlineBalance < -0.5 ? 0.6 : 1); }

// ---------------------------------------------------------------- the network state

const IN = new Float32Array(N_IN);

export class MicroMLP {
  readonly buffer = new ArrayBuffer(BUFFER_BYTES);
  readonly W1_BASE = new Float32Array(this.buffer, OFF.W1_BASE, 112);
  readonly h_canonical = new Float32Array(this.buffer, OFF.H_CANON, 184);
  readonly soldierMLP = new Float32Array(this.buffer, OFF.SOLDIER, MAX_SLOTS * SLOT_STRIDE);
  readonly recentEventIds = new Uint32Array(this.buffer, OFF.RECENT, MAX_SLOTS * 8);
  readonly specialistGadgetTraces = new Float32Array(this.buffer, OFF.GADGET_TR, GADGET_SLOTS * W2_N);
  readonly gadgetSlotLifeGen = new Uint32Array(this.buffer, OFF.GADGET_LIFE, GADGET_SLOTS);
  readonly gadgetSlotEventEpoch = new Uint32Array(this.buffer, OFF.GADGET_EPOCH, GADGET_SLOTS);
  readonly liveDoctrineRAM = new Float32Array(this.buffer, OFF.DOCTRINE, 2 * ROLE_ROWS * W2_N);
  readonly sectorDeltaAccum = new Float32Array(this.buffer, OFF.SECTOR_ACC, 2 * SECTORS * N_OUT);
  readonly sectorDriftPublished = new Float32Array(this.buffer, OFF.SECTOR_PUB, 2 * SECTORS * N_OUT);
  readonly spatialMemoryGrids = new Float32Array(this.buffer, OFF.SPATIAL, 2 * 2 * SECTORS);
  readonly spatialImpulseAccum = new Float32Array(this.buffer, OFF.IMPULSE, 2 * 2 * SECTORS);
  readonly opponentStyleEMA = new Float32Array(this.buffer, OFF.OPP_EMA, 16);
  readonly opponentStyleObs = new Float32Array(this.buffer, OFF.OPP_OBS, 16);
  readonly W1_CMD_BASE = new Float32Array(this.buffer, OFF.W1_CMD, 60);
  readonly cmdWeights = new Float32Array(this.buffer, OFF.CMD_W, 60);
  readonly cmdPersBias = new Float32Array(this.buffer, OFF.CMD_BIAS, 10);
  readonly commanderOpTraces = new Float32Array(this.buffer, OFF.CMD_TR, 2 * CMD_SLOTS * CW2_N);
  readonly cmdOpEpochs = new Uint32Array(this.buffer, OFF.CMD_EPOCH, 64);
  readonly sectorSampleCount = new Uint16Array(this.buffer, OFF.SECTOR_CNT, 2 * SECTORS);
  readonly lastSampledWindow = new Uint16Array(this.buffer, OFF.LAST_WIN, MAX_SLOTS);
  readonly sectorValidMask = new Uint8Array(this.buffer, OFF.SECTOR_VALID, 2 * SECTORS);
  readonly opponentObsValidMask = new Uint8Array(this.buffer, OFF.OPP_VALID, 16);

  // --- external state (outside the payload) ---
  globalRewardEventId = 0; globalGadgetEventEpoch = 0; globalCmdEventEpoch = 0; nextGadgetSlot = 0; gadgetOverflowCount = 0;
  readonly currentSampleWindowId = new Uint16Array(2);
  readonly windowTargetDenominator = new Uint16Array(2);
  readonly sampledSoldiersInWindow = new Uint16Array(2);
  readonly nextCmdSlot = new Uint8Array(2);
  readonly slotLifeCounter = new Uint32Array(2 * CMD_SLOTS);
  /** Per slot: blend target for role switches (allocated once, outside the payload) and the last hidden layer. */
  readonly w2BlendTarget: Float32Array[];
  readonly hidden = new Float32Array(MAX_SLOTS * N_HID);
  /** Milestone 5: MicroMLPInputBuffer (9 physical channels per slot) and their frozen first-layer rows. */
  readonly inputM5 = new Float32Array(MAX_SLOTS * N_IN_M5);
  readonly W1_M5 = new Float32Array(N_IN_M5 * N_HID);
  readonly mult = new Float32Array(MAX_SLOTS * N_OUT).fill(1);
  /** Per-slot views of `mult`, built once (MM1 zero per-frame allocation: no subarray per decision). */
  readonly multView: Float32Array[] = Array.from({ length: MAX_SLOTS }, (_, o) => this.mult.subarray(o * N_OUT, o * N_OUT + N_OUT));
  readonly cmdHidden = new Float32Array(2 * C_HID);
  readonly multCmd = new Float32Array(2 * C_OUT).fill(1);
  learningEnabled = true;
  readonly stats = { forwards: 0, traceSteps: 0, rewards: 0, rewardsPos: 0, rewardsNeg: 0, dupSkipped: 0, peerUpdates: 0, gadgetPaths: [0, 0, 0], gadgetLocked: 0,
    cmdForwards: 0, cmdResolved: 0, cmdStale: 0, windowsPublished: [0, 0], windowsHeld: [0, 0], doctrineWrites: 0, roleBlends: 0 };

  constructor() {
    this.w2BlendTarget = [];
    for (let i = 0; i < MAX_SLOTS; i++) this.w2BlendTarget.push(new Float32Array(W2_N));
    // Boot step 1: W1_BASE from rngSol, ascending; then h_canonical (no draws).
    const rngSol = mulberry32(0x5eed1408);
    for (let i = 0; i < 112; i++) this.W1_BASE[i] = -0.45 + 0.9 * rngSol();
    for (let r = 0; r < ROLE_ROWS; r++) {
      this.canonicalInputs(r, IN);
      for (let h = 0; h < N_HID; h++) {
        let a = 0;
        for (let k = 0; k < N_IN; k++) a += IN[k] * this.W1_BASE[k * N_HID + h];
        this.h_canonical[r * N_HID + h] = Math.tanh(a);
      }
    }
    // Boot step 1b (Milestone 5, outside the contract buffer): W1_M5 from its own seed.
    const rngM5 = mulberry32(0x5eed1505);
    for (let i = 0; i < N_IN_M5 * N_HID; i++) this.W1_M5[i] = -0.35 + 0.7 * rngM5();
    // Boot step 2: W1_CMD_BASE from rngCmd, ascending.
    const rngCmd = mulberry32(0xc0de1065);
    for (let i = 0; i < 60; i++) this.W1_CMD_BASE[i] = -0.45 + 0.9 * rngCmd();
  }

  /** Canonical inputs of a doctrine row (a healthy soldier of that role in an ordinary moment). */
  canonicalInputs(r: number, out: Float32Array): Float32Array {
    out[0] = 1; out[1] = 0.85; out[2] = 1; out[3] = 0.2; out[4] = 0.5; out[5] = 0.5; out[6] = 0; out[7] = 0; out[8] = 0; out[9] = 0; out[10] = 0.1;
    out[11] = ROLE_AXES[r][0]; out[12] = ROLE_AXES[r][1]; out[13] = 1;
    return out;
  }

  /**
   * Match start (step 3): neutral priors — W2, traces, doctrine, sectors, memories, commander weights to zero — then
   * the personality biases from rngMatch. With learning disabled every bias stays 0, so every multiplier is exactly 1.
   */
  matchStart(simSeed: number, learningEnabled: boolean): void {
    this.learningEnabled = learningEnabled;
    // Everything after the boot-time bases is per-match state; W1_CMD_BASE (boot step 2) sits inside it and survives.
    new Uint8Array(this.buffer, OFF.SOLDIER, OFF.W1_CMD - OFF.SOLDIER).fill(0);
    new Uint8Array(this.buffer, OFF.CMD_W).fill(0);
    this.globalRewardEventId = 0; this.globalGadgetEventEpoch = 0; this.globalCmdEventEpoch = 0; this.nextGadgetSlot = 0; this.gadgetOverflowCount = 0;
    this.currentSampleWindowId.fill(1); this.windowTargetDenominator.fill(1); this.sampledSoldiersInWindow.fill(0); this.nextCmdSlot.fill(0); this.slotLifeCounter.fill(0);
    for (const b of this.w2BlendTarget) b.fill(0);
    this.mult.fill(1); this.multCmd.fill(1); this.inputM5.fill(0);
    const rngMatch = mulberry32((simSeed ^ 0x9e3779b9) >>> 0);
    for (let slot = 0; slot < MAX_SLOTS; slot++) for (let o = 0; o < N_OUT; o++) {
      const v = -0.1 + 0.2 * rngMatch();
      this.soldierMLP[slot * SLOT_STRIDE + 96 + o] = learningEnabled ? v : 0;
    }
    for (let f = 0; f < 2; f++) for (let o = 0; o < C_OUT; o++) { const v = -0.08 + 0.16 * rngMatch(); this.cmdPersBias[f * C_OUT + o] = learningEnabled ? v : 0; }
  }

  // ------------------------------------------------------------ soldier forward / traces / rewards

  /** Forward pass for slot `s` on the 14 sanitised inputs; writes hidden[] and mult[] for the slot. */
  forward(s: number, x: ArrayLike<number>): Float32Array {
    this.stats.forwards++;
    const W1 = this.W1_BASE, H = this.hidden, base = s * SLOT_STRIDE, M = this.soldierMLP, hb = s * N_HID, mb = s * N_OUT;
    const X5 = this.inputM5, xb = s * N_IN_M5, W5 = this.W1_M5;
    for (let h = 0; h < N_HID; h++) {
      let a = 0;
      for (let k = 0; k < N_IN; k++) a += x[k] * W1[k * N_HID + h];
      for (let k = 0; k < N_IN_M5; k++) a += X5[xb + k] * W5[k * N_HID + h];
      H[hb + h] = Math.tanh(a);
    }
    for (let o = 0; o < N_OUT; o++) {
      let a = M[base + 96 + o];
      for (let h = 0; h < N_HID; h++) a += H[hb + h] * M[base + h * N_OUT + o];
      const m = 1 + 0.5 * Math.tanh(a);
      this.mult[mb + o] = o === 5 ? Math.min(1.25, m) : m;
    }
    return this.multView[s];
  }

  /** Eligibility trace step: e2 ← clamp(decay·e2 + (1 − decay)·hidden·mask[action], ±1.5). */
  traceStep(s: number, ma: number, rawDt: number): void {
    const dt = Math.min(Math.max(rawDt, 0), 0.5);
    if (dt <= 0) return;
    this.stats.traceSteps++;
    const decay = Math.exp(-dt / tau(ma)), mask = ACTION_HEAD_MASK[ma], M = this.soldierMLP, e = s * SLOT_STRIDE + W2_N, hb = s * N_HID;
    for (let h = 0; h < N_HID; h++) {
      const hv = this.hidden[hb + h] * (1 - decay);
      for (let o = 0; o < N_OUT; o++) { const i = e + h * N_OUT + o; M[i] = clamp(decay * M[i] + hv * mask[o], -1.5, 1.5); }
    }
  }

  /** Next reward event id (never 0; a wrap clears every slot's recent ring). */
  nextEventId(): number {
    this.globalRewardEventId = (this.globalRewardEventId + 1) >>> 0;
    if (this.globalRewardEventId === 0) { this.recentEventIds.fill(0); this.globalRewardEventId = 1; }
    return this.globalRewardEventId;
  }

  /** Records eventId in slot's ring; false when it was already there (duplicate). */
  markEvent(s: number, id: number): boolean {
    const b = s * 8;
    for (let k = 0; k < 8; k++) if (this.recentEventIds[b + k] === id) { this.stats.dupSkipped++; return false; }
    for (let k = 7; k > 0; k--) this.recentEventIds[b + k] = this.recentEventIds[b + k - 1];
    this.recentEventIds[b] = id;
    return true;
  }

  /**
   * Synchronous reward on slot `s`: ΔW2 = η(R)·R·headGain·e2, clamped to ±1.2 (and the role-blend target too while a
   * blend runs). headGain[3] = 0 for ENGAGE with negative efficiency (do not unlearn firing for a missed burst).
   * @returns R_total applied (0 when nothing happened)
   */
  reward(s: number, ma: number, outcome: number, efficiency: number, exposure: number, tactical: number, objective: number,
    frontlineBalance: number, blending: boolean, eventId: number, skip = false): number {
    if (!this.learningEnabled || skip) return 0;
    if (!this.markEvent(s, eventId)) return 0;
    const R = clamp(outcome + efficiency + exposure + tactical + objective, -1.5, 1.8);
    if (R === 0) return 0;
    const g3 = ma === MA.ENGAGE && efficiency < 0 ? 0 : 1;
    this.applyDelta(s, eta(R, frontlineBalance) * R, -1, g3, blending);
    this.stats.rewards++; if (R > 0) this.stats.rewardsPos++; else this.stats.rewardsNeg++;
    return R;
  }

  /** W2[s] += k · e2[s] on heads lo..hi (all when lo < 0), head 3 scaled by g3. */
  applyDelta(s: number, k: number, lo: number, g3: number, blending: boolean, hi = N_OUT - 1): void {
    const M = this.soldierMLP, w = s * SLOT_STRIDE, e = w + W2_N, B = this.w2BlendTarget[s];
    const o0 = lo < 0 ? 0 : lo, o1 = lo < 0 ? N_OUT - 1 : hi;
    for (let h = 0; h < N_HID; h++) for (let o = o0; o <= o1; o++) {
      const i = h * N_OUT + o, d = k * (o === 3 ? g3 : 1) * M[e + i];
      M[w + i] = clamp(M[w + i] + d, -1.2, 1.2);
      if (blending) B[i] = clamp(B[i] + d, -1.2, 1.2);
    }
  }

  // ------------------------------------------------------------ doctrine (within-match)

  /** Respawn inheritance: W2 ← doctrine of the faction's role row; traces cleared. */
  inherit(s: number, f: number, row: number): void {
    const M = this.soldierMLP, w = s * SLOT_STRIDE, D = (f * ROLE_ROWS + row) * W2_N;
    for (let i = 0; i < W2_N; i++) { M[w + i] = this.liveDoctrineRAM[D + i]; M[w + W2_N + i] = 0; }
  }

  /** α by time alive / in role (0.20 · clamp((t − 5) / 115, 0.15, 1)); 0 below the 10 s / 5 s + specialist gate. */
  static alpha(t: number, specialist: boolean): number {
    if (!(t >= 10 || (t >= 5 && specialist))) return 0;
    return 0.2 * clamp((t - 5) / 115, 0.15, 1);
  }

  /** D ← clamp((1 − α)·D + α·W2, ±1.2). */
  writeBack(s: number, f: number, row: number, a: number): void {
    if (a <= 0 || !this.learningEnabled) return;
    const M = this.soldierMLP, w = s * SLOT_STRIDE, D = (f * ROLE_ROWS + row) * W2_N, L = this.liveDoctrineRAM;
    for (let i = 0; i < W2_N; i++) L[D + i] = clamp((1 - a) * L[D + i] + a * M[w + i], -1.2, 1.2);
    this.stats.doctrineWrites++;
  }

  /** Every 60 s: doctrine decays first (× 0.98). */
  decayDoctrine(): void { const L = this.liveDoctrineRAM; for (let i = 0; i < L.length; i++) L[i] *= 0.98; }

  /** Mid-life role switch: blend target = 0.75·W2 + 0.25·D_new (5 s target-tracking lerp, see blendStep). */
  startRoleBlend(s: number, f: number, newRow: number): void {
    const M = this.soldierMLP, w = s * SLOT_STRIDE, D = (f * ROLE_ROWS + newRow) * W2_N, B = this.w2BlendTarget[s];
    for (let i = 0; i < W2_N; i++) B[i] = 0.75 * M[w + i] + 0.25 * this.liveDoctrineRAM[D + i];
    this.stats.roleBlends++;
  }

  /** One blend step; returns the remaining blend time. */
  blendStep(s: number, dt: number, remaining: number): number {
    if (remaining <= 0) return 0;
    const a = Math.min(1, dt / remaining), M = this.soldierMLP, w = s * SLOT_STRIDE, B = this.w2BlendTarget[s];
    for (let i = 0; i < W2_N; i++) M[w + i] = clamp(M[w + i] + a * (B[i] - M[w + i]), -1.2, 1.2);
    return Math.max(0, remaining - dt);
  }

  // ------------------------------------------------------------ delayed specialist gadgets (96 slots)

  /** Snapshot of slot s's traces for a gadget (mine, mortar volley, checkpoint). @returns [gadgetSlot, lifeGen, epoch] */
  snapshotGadget(s: number, lifeGen: number, out: Uint32Array): Uint32Array {
    let g = this.nextGadgetSlot;
    this.nextGadgetSlot = (g + 1) % GADGET_SLOTS;
    if (this.gadgetSlotLifeGen[g] !== 0) this.gadgetOverflowCount++;
    this.globalGadgetEventEpoch = ((this.globalGadgetEventEpoch + 1) >>> 0) || 1;
    this.gadgetSlotLifeGen[g] = lifeGen >>> 0; this.gadgetSlotEventEpoch[g] = this.globalGadgetEventEpoch;
    const M = this.soldierMLP, e = s * SLOT_STRIDE + W2_N, T = g * W2_N;
    for (let i = 0; i < W2_N; i++) this.specialistGadgetTraces[T + i] = M[e + i];
    out[0] = g; out[1] = lifeGen >>> 0; out[2] = this.globalGadgetEventEpoch;
    return out;
  }

  /**
   * Resolves a gadget (single use). Path 1: same soldier life, same role, valid slot → his W2. Path 2: alive but
   * role changed → the original role's doctrine with 0.75 R. Path 3: dead / respawned / slot reused → the original
   * role's doctrine, 0.50 R, rank-1 (h_canonical ⊗ ROLE_GADGET_PRIOR). @returns the path taken (1–3), 0 if locked
   */
  resolveGadget(ent: { gadgetSlot: number; savedLifeGen: number; savedEventEpoch: number; savedFaction: number; savedRoleProfile: number; gadgetResolved?: boolean },
    R: number, soldierSlot: number, soldierLifeGen: number, soldierProfile: number, alive: boolean, blending: boolean, frontline: number): number {
    if (ent.gadgetResolved) { this.stats.gadgetLocked++; return 0; }
    ent.gadgetResolved = true;
    if (!this.learningEnabled || R === 0) return 0;
    const g = ent.gadgetSlot, valid = this.gadgetSlotLifeGen[g] === ent.savedLifeGen && this.gadgetSlotEventEpoch[g] === ent.savedEventEpoch;
    const k = eta(R, frontline), row = roleRow(ent.savedRoleProfile), D = (ent.savedFaction * ROLE_ROWS + row) * W2_N, L = this.liveDoctrineRAM, T = g * W2_N;
    if (valid && alive && soldierLifeGen === ent.savedLifeGen && soldierProfile === ent.savedRoleProfile) {
      const M = this.soldierMLP, w = soldierSlot * SLOT_STRIDE, B = this.w2BlendTarget[soldierSlot];
      for (let i = 0; i < W2_N; i++) { const d = k * R * this.specialistGadgetTraces[T + i]; M[w + i] = clamp(M[w + i] + d, -1.2, 1.2); if (blending) B[i] = clamp(B[i] + d, -1.2, 1.2); }
      this.stats.gadgetPaths[0]++; return 1;
    }
    if (valid && alive && soldierLifeGen === ent.savedLifeGen) {
      for (let i = 0; i < W2_N; i++) L[D + i] = clamp(L[D + i] + k * 0.75 * R * this.specialistGadgetTraces[T + i], -1.2, 1.2);
      this.stats.gadgetPaths[1]++; return 2;
    }
    const hc = row * N_HID, P = ROLE_GADGET_PRIOR[row];
    for (let h = 0; h < N_HID; h++) for (let o = 0; o < N_OUT; o++) L[D + h * N_OUT + o] = clamp(L[D + h * N_OUT + o] + k * 0.5 * R * this.h_canonical[hc + h] * P[o], -1.2, 1.2);
    this.stats.gadgetPaths[2]++; return 3;
  }

  // ------------------------------------------------------------ sector windows

  /** Samples slot s (faction f, sector c) once per window. */
  sample(s: number, f: number, c: number): void {
    if (this.lastSampledWindow[s] === this.currentSampleWindowId[f]) return;
    this.lastSampledWindow[s] = this.currentSampleWindowId[f];
    this.sectorSampleCount[f * SECTORS + c]++;
    this.sampledSoldiersInWindow[f]++;
    const A = this.sectorDeltaAccum, b = (f * SECTORS + c) * N_OUT, mb = s * N_OUT;
    for (let o = 0; o < N_OUT; o++) A[b + o] += this.mult[mb + o] - 1;
  }

  /** Publishes when ≥ 70 % of the window's eligible infantry were sampled; otherwise keeps accumulating. */
  publish(f: number, eligibleNow: number, slotsOfFaction: ArrayLike<number> | null): boolean {
    const coverage = clamp(this.sampledSoldiersInWindow[f] / Math.max(1, this.windowTargetDenominator[f]), 0, 1);
    if (coverage < 0.7) { this.stats.windowsHeld[f]++; return false; }
    for (let c = 0; c < SECTORS; c++) {
      const n = this.sectorSampleCount[f * SECTORS + c], b = (f * SECTORS + c) * N_OUT;
      for (let o = 0; o < N_OUT; o++) this.sectorDriftPublished[b + o] = n > 0 ? this.sectorDeltaAccum[b + o] / n : 0;
      this.sectorValidMask[f * SECTORS + c] = n > 0 ? 1 : 0;
      this.sectorSampleCount[f * SECTORS + c] = 0;
      for (let o = 0; o < N_OUT; o++) this.sectorDeltaAccum[b + o] = 0;
    }
    const next = ((this.currentSampleWindowId[f] + 1) & 0xffff) || 1;
    if (next === 1 && slotsOfFaction) for (let i = 0; i < slotsOfFaction.length; i++) this.lastSampledWindow[slotsOfFaction[i]] = 0;
    this.currentSampleWindowId[f] = next;
    this.sampledSoldiersInWindow[f] = 0;
    this.windowTargetDenominator[f] = Math.max(1, eligibleNow);
    this.stats.windowsPublished[f]++;
    return true;
  }

  // ------------------------------------------------------------ spatial memory

  /** Adds an impulse (kind 0 danger, 1 opportunity) for faction f in sector c. */
  impulse(f: number, kind: number, c: number, v: number): void { this.spatialImpulseAccum[(f * 2 + kind) * SECTORS + c] += v; }

  /** Every 1.5 s: memory ← clamp(0.96·memory + impulse, 0, 10); impulses cleared. */
  commitSpatial(): void {
    const M = this.spatialMemoryGrids, I = this.spatialImpulseAccum;
    for (let i = 0; i < M.length; i++) { M[i] = clamp(0.96 * M[i] + I[i], 0, 10); I[i] = 0; }
  }

  danger(f: number, c: number): number { return this.spatialMemoryGrids[(f * 2) * SECTORS + c]; }
  opportunity(f: number, c: number): number { return this.spatialMemoryGrids[(f * 2 + 1) * SECTORS + c]; }

  // ------------------------------------------------------------ opponent style EMA

  /** EMA update for observer faction f (zero decay where nothing was observed), then the window is cleared. */
  updateOpponentEMA(f: number): void {
    for (let i = 0; i < 8; i++) {
      const k = f * 8 + i;
      if (this.opponentObsValidMask[k] === 1) this.opponentStyleEMA[k] = 0.92 * this.opponentStyleEMA[k] + 0.08 * this.opponentStyleObs[k];
      this.opponentStyleObs[k] = 0; this.opponentObsValidMask[k] = 0;
    }
  }

  // ------------------------------------------------------------ commander

  /** Commander forward for faction f; writes cmdHidden and multCmd. */
  cmdForward(f: number, x: ArrayLike<number>): Float32Array {
    this.stats.cmdForwards++;
    const H = this.cmdHidden, hb = f * C_HID;
    for (let h = 0; h < C_HID; h++) {
      let a = 0;
      for (let k = 0; k < C_IN; k++) a += x[k] * this.W1_CMD_BASE[k * C_HID + h];
      H[hb + h] = Math.tanh(a);
    }
    for (let o = 0; o < C_OUT; o++) {
      let a = this.cmdPersBias[f * C_OUT + o];
      for (let h = 0; h < C_HID; h++) a += H[hb + h] * this.cmdWeights[f * CW2_N + h * C_OUT + o];
      this.multCmd[f * C_OUT + o] = 1 + 0.25 * Math.tanh(a);
    }
    return this.multCmd.subarray(f * C_OUT, f * C_OUT + C_OUT);
  }

  /**
   * An operation of category `cat` launches: claim the faction's next slot, advance its life counter and the global
   * epoch (wrap → every pending op of the faction is invalidated through `invalidate`), and snapshot the trace
   * h_cmd ⊗ CMD_OP_MASK[cat]. @returns the op's {cmdSlot, opLifeEpoch, opEventEpoch}
   */
  launchOp(f: number, cat: number, op: { cmdSlot: number; opLifeEpoch: number; opEventEpoch: number; resolved: boolean; cmdCat?: number }, invalidate: () => void): void {
    const slot = this.nextCmdSlot[f]; this.nextCmdSlot[f] = (slot + 1) % CMD_SLOTS;
    const li = f * CMD_SLOTS + slot;
    // Wraparound: a counter passing 0xFFFFFFFF restarts at 1, and every pending operation of the faction is
    // invalidated at once so a wrapped counter can never validate a stale operation.
    const lifeWrap = this.slotLifeCounter[li] === 0xffffffff, evWrap = this.globalCmdEventEpoch === 0xffffffff;
    const life = ((this.slotLifeCounter[li] + 1) >>> 0) || 1;
    this.slotLifeCounter[li] = life;
    const ev = ((this.globalCmdEventEpoch + 1) >>> 0) || 1;
    this.globalCmdEventEpoch = ev;
    if (lifeWrap || evWrap) invalidate();
    const lifeIdx = f * 32 + slot * 2;
    this.cmdOpEpochs[lifeIdx] = life; this.cmdOpEpochs[lifeIdx + 1] = ev;
    op.cmdSlot = slot; op.opLifeEpoch = life; op.opEventEpoch = ev; op.resolved = false; op.cmdCat = cat;
    const T = (f * CMD_SLOTS + slot) * CW2_N, H = this.cmdHidden, hb = f * C_HID, m = CMD_OP_MASK[cat];
    for (let h = 0; h < C_HID; h++) for (let o = 0; o < C_OUT; o++) this.commanderOpTraces[T + h * C_OUT + o] = H[hb + h] * m[o];
  }

  /** Terminal resolution with the epoch guard; REPLACED clears the event epoch. @returns the reward applied */
  resolveOp(f: number, op: { cmdSlot: number; opLifeEpoch: number; opEventEpoch: number; resolved: boolean; cmdCat?: number }, result: number): number {
    const lifeIdx = f * 32 + op.cmdSlot * 2, eventIdx = lifeIdx + 1;
    if (op.resolved || this.cmdOpEpochs[lifeIdx] !== op.opLifeEpoch || this.cmdOpEpochs[eventIdx] !== op.opEventEpoch) { this.stats.cmdStale++; op.resolved = true; return 0; }
    op.resolved = true;
    if (result === OpResult.REPLACED) { this.cmdOpEpochs[eventIdx] = 0; return 0; }
    const R = opReward(result, op.cmdCat ?? 0);
    if (!this.learningEnabled) return 0;
    const k = R > 0 ? 0.22 : R < 0 ? 0.11 : 0;
    if (k === 0) return 0;
    const T = (f * CMD_SLOTS + op.cmdSlot) * CW2_N, W = this.cmdWeights;
    for (let i = 0; i < CW2_N; i++) W[f * CW2_N + i] = clamp(W[f * CW2_N + i] + k * R * this.commanderOpTraces[T + i], -1.2, 1.2);
    this.stats.cmdResolved++;
    return R;
  }

  /** Telemetry: the two heads furthest from 1× for slot s ("CONSERVE" is the firepower head below 1×). */
  telemetry(s: number): string {
    const mb = s * N_OUT, d: [string, number][] = [];
    for (let o = 0; o < N_OUT; o++) {
      const v = this.mult[mb + o] - 1;
      d.push([o === 3 && v < 0 ? 'CONSERVE' : v < 0 ? `-${HEAD_NAMES[o]}` : HEAD_NAMES[o], v]);
    }
    d.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    return `[NN: ${d.slice(0, 2).map(([n, v]) => `${n} +${Math.abs(v).toFixed(2)}`).join(', ')}]`;
  }
}
