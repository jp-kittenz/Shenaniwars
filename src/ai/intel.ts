/**
 * Sensory backbone (Milestone 2, stage 1): what a side can see, what it has seen, what it expects, and how
 * dangerous each thing it knows about is. Everything here is allocation-free after construction.
 *
 *  - concealment(): one detection model for every observer/target pair (light / weather, stance, motion,
 *    foliage, ruins and buildings, light / muzzle signatures). It returns the rate multiplier and the fraction of
 *    the observer's range out to which the target can be picked up at all, so a slow crouched or prone squad in a
 *    forest, in ruins or at night slips past a distant patrol until it is close or fires.
 *  - UrbanField: how built-up / ruined each 10 m cell is (concealment, and the caution bias for un-cleared rooms),
 *    plus, per side, when friendly soldiers last stood in each cell without contact ("cleared").
 *  - ObservationBoard: deduplicated, side-wide enemy sightings (~35 m clusters per unit category): position,
 *    velocity, estimated count (distinct enemies seen in it), observers, confidence, last seen. Twenty soldiers
 *    seeing the same squad make one record, one radio report and one strength estimate.
 *  - threatScore(): lethal capability × aiming at us × proximity × our vulnerability to it.
 */

/** Unit categories of an observation. */
export const ObsCat = { INFANTRY: 0, AT_INFANTRY: 1, LIGHT_VEHICLE: 2, ARMOUR: 3, AIR: 4 } as const;
export const OBS_CAT_NAMES = ['infantry', 'AT team', 'light vehicle', 'armour', 'aircraft'];

// ------------------------------------------------------------------ concealment

/**
 * Detection rate multiplier of a soldier target, and (out[0]) the fraction of the observer's sensor range within
 * which he can be picked up at all.
 * @param stance 0 standing, 1 crouched, 2 prone
 * @param speed  m/s
 * @param foliage 0..1 at the target
 * @param urban 0..1 built-up / ruins at the target
 * @param signature  > 0 while a muzzle flash, a lit flashlight or a searchlight beam gives him away
 * @param thermal observer has thermal sights
 * @param light  ambient light / weather visibility factor (1 = clear day)
 */
export function concealment(stance: number, speed: number, foliage: number, urban: number, signature: number,
  thermal: boolean, light: number, out: Float32Array): number {
  let vis = stance === 2 ? 0.3 : stance === 1 ? 0.55 : 1;
  // Moving draws the eye; creeping slowly low down hardly does.
  vis *= speed < 1.4 && stance > 0 ? 0.85 : 1 + Math.min(7, speed) * 0.1;
  vis *= 1 - foliage * (thermal ? 0.25 : 0.65);
  vis *= 1 - urban * (thermal ? 0.2 : 0.45);
  const lit = signature > 0;
  if (lit) vis *= 2.5;
  else if (!thermal) vis *= light;
  // Out to what share of his range the observer can pick this target up at all: everything that is lit or
  // firing is seen as far as he can see; something low, still and hidden only close in.
  out[0] = lit ? 1 : Math.max(0.16, Math.min(1, 0.12 + 0.88 * Math.sqrt(Math.min(1, vis))));
  return vis;
}

/**
 * Milestone 4: what a role's kit does to being seen and to seeing. `ROLE_CONCEAL` multiplies a target's
 * visibility (ghillie suit, scout veil, SF low-vis kit); `ROLE_OPTICS` multiplies an observer's unaided range
 * (sniper scope, binoculars, DMR optic). Indexed by roles.ts Role (13 main roles).
 */
export const ROLE_CONCEAL = new Float32Array([1, 1, 1, 1, 1, 1, 0.7, 1.05, 1, 0.85, 0.8, 1, 0.4]);
export const ROLE_OPTICS = new Float32Array([1, 1, 1, 1, 1, 1, 1.3, 1, 1, 1.25, 1.1, 1, 1.55]);

/** Applies a role's concealment to a concealment() result (lit targets stay lit). */
export function roleConcealment(role: number, vis: number, out: Float32Array, lit: boolean): number {
  const k = ROLE_CONCEAL[role] ?? 1;
  if (lit || k === 1) return vis;
  out[0] = Math.max(0.12, out[0] * Math.sqrt(k));
  return vis * k;
}

// ------------------------------------------------------------------ urban field + cleared rooms

interface BuildingLike { x: number; z: number; w: number; d: number; rot: number; state?: number; floors?: number }

export class UrbanField {
  readonly cell = 10;
  readonly n: number;
  readonly half: number;
  /** 0..1 built-up / ruined. */
  readonly density: Float32Array;
  /** Per side: last time a friendly soldier stood in the cell with no contact (cleared). */
  readonly cleared: Float32Array[];

  constructor(buildings: BuildingLike[], worldSize: number) {
    this.half = worldSize / 2;
    this.n = Math.ceil(worldSize / this.cell);
    this.density = new Float32Array(this.n * this.n);
    this.cleared = [new Float32Array(this.n * this.n).fill(-1e9), new Float32Array(this.n * this.n).fill(-1e9)];
    for (const b of buildings) {
      if (!b || !(b.w > 0)) continue;
      // Ruins (rubble, broken walls) hide more than an intact block's street face; a building's surroundings
      // within a few metres count too (doorways, corners, rubble spill).
      const k = (b.state || 0) >= 1 ? 1 : 0.7, r = Math.hypot(b.w, b.d) / 2 + 4;
      const c = Math.cos(b.rot), s = Math.sin(b.rot);
      for (let x = b.x - r; x <= b.x + r; x += this.cell / 2) for (let z = b.z - r; z <= b.z + r; z += this.cell / 2) {
        const dx = x - b.x, dz = z - b.z, lx = dx * c - dz * s, lz = dx * s + dz * c;
        const ox = Math.max(0, Math.abs(lx) - b.w / 2), oz = Math.max(0, Math.abs(lz) - b.d / 2);
        const e = Math.hypot(ox, oz);
        if (e > 4) continue;
        const i = this.index(x, z);
        this.density[i] = Math.max(this.density[i], k * (1 - e / 6));
      }
    }
  }

  index(x: number, z: number): number {
    const n = this.n;
    const cx = Math.min(n - 1, Math.max(0, Math.floor((x + this.half) / this.cell)));
    const cz = Math.min(n - 1, Math.max(0, Math.floor((z + this.half) / this.cell)));
    return cz * n + cx;
  }

  at(x: number, z: number): number { return this.density[this.index(x, z)]; }

  /** A friendly soldier stands here with nothing in sight: the room / corner counts as cleared for a while. */
  markCleared(team: number, x: number, z: number, time: number): void {
    const i = this.index(x, z);
    if (this.density[i] > 0.05) this.cleared[team][i] = time;
  }

  /**
   * Caution bias at (x, z) for a side: built-up and not cleared by us in the last 90 s (doorways, stairwells,
   * upper floors nobody has looked into) → close to the cell's density; cleared → a fifth of it.
   */
  caution(team: number, x: number, z: number, time: number): number {
    const i = this.index(x, z), d = this.density[i];
    if (d <= 0) return 0;
    return d * (time - this.cleared[team][i] > 90 ? 1 : 0.2);
  }
}

// ------------------------------------------------------------------ observations

const MAX_IDS = 12;
const MAX_OBS = 6;

export class ObservationBoard {
  readonly cap: number;
  readonly mergeR: number;
  readonly team: Int8Array;
  readonly cat: Uint8Array;
  readonly x: Float32Array; readonly z: Float32Array;
  readonly vx: Float32Array; readonly vz: Float32Array;
  readonly first: Float32Array; readonly last: Float32Array; readonly reported: Float32Array;
  readonly idN: Uint8Array; readonly ids: Int32Array;
  readonly obsN: Uint8Array; readonly obs: Int32Array;
  readonly stats = { observations: 0, merged: 0, created: 0, reportsAllowed: 0, reportsSuppressed: 0 };

  /** @param cap records per side */
  constructor(cap = 64, mergeR = 35) {
    this.cap = cap * 2; this.mergeR = mergeR;
    const n = this.cap;
    this.team = new Int8Array(n).fill(-1); this.cat = new Uint8Array(n);
    this.x = new Float32Array(n); this.z = new Float32Array(n); this.vx = new Float32Array(n); this.vz = new Float32Array(n);
    this.first = new Float32Array(n); this.last = new Float32Array(n).fill(-1e9); this.reported = new Float32Array(n).fill(-1e9);
    this.idN = new Uint8Array(n); this.ids = new Int32Array(n * MAX_IDS);
    this.obsN = new Uint8Array(n); this.obs = new Int32Array(n * MAX_OBS);
  }

  /**
   * Side `team` sees enemy `entity` (category `cat`) at (x, z) moving (vx, vz), seen by `observer`. Merges into
   * the side's record of that category within the merge radius (fresh in the last 20 s), else opens one (or
   * reuses the stalest). Returns the record index.
   */
  observe(team: number, entity: number, cat: number, x: number, z: number, vx: number, vz: number, observer: number, time: number): number {
    this.stats.observations++;
    let best = -1, bd = this.mergeR * this.mergeR, free = -1, stale = -1, st = 1e9;
    for (let i = 0; i < this.cap; i++) {
      if (this.team[i] < 0 || time - this.last[i] > 45) { if (free < 0) free = i; continue; }
      if (this.team[i] !== team) continue;
      if (this.last[i] < st) { st = this.last[i]; stale = i; }
      if (this.cat[i] !== cat || time - this.last[i] > 20) continue;
      const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    let r = best;
    if (r >= 0) {
      this.stats.merged++;
      // The record follows its members: a running blend toward the newest sighting.
      this.x[r] += (x - this.x[r]) * 0.35; this.z[r] += (z - this.z[r]) * 0.35;
      this.vx[r] += (vx - this.vx[r]) * 0.4; this.vz[r] += (vz - this.vz[r]) * 0.4;
    } else {
      r = free >= 0 ? free : stale;
      if (r < 0) return -1;
      this.stats.created++;
      this.team[r] = team; this.cat[r] = cat; this.x[r] = x; this.z[r] = z; this.vx[r] = vx; this.vz[r] = vz;
      this.first[r] = time; this.reported[r] = -1e9; this.idN[r] = 0; this.obsN[r] = 0;
    }
    this.last[r] = time;
    this.addTo(this.ids, this.idN, r, MAX_IDS, entity);
    this.addTo(this.obs, this.obsN, r, MAX_OBS, observer);
    return r;
  }

  private addTo(arr: Int32Array, n: Uint8Array, r: number, max: number, v: number): void {
    const b = r * max, c = n[r];
    for (let k = 0; k < c; k++) if (arr[b + k] === v) return;
    if (c < max) { arr[b + c] = v; n[r] = c + 1; }
    else arr[b + ((v >>> 0) % max)] = v;
  }

  /** Distinct enemies seen in record r (its estimated strength). */
  estimatedCount(r: number): number { return this.idN[r]; }

  /** 0..1: more independent observers and a fresher sighting, more confidence. */
  confidence(r: number, time: number): number {
    const age = time - this.last[r];
    return Math.max(0, Math.min(1, 0.35 + 0.15 * this.obsN[r]) * (1 - age / 45));
  }

  fresh(r: number, time: number, maxAge = 30): boolean { return this.team[r] >= 0 && time - this.last[r] <= maxAge; }

  /**
   * One radio report per record per `gap` seconds (the first observer to see it reports; the other nineteen
   * do not repeat it).
   */
  shouldReport(r: number, time: number, gap = 20): boolean {
    if (r < 0) return true;
    if (time - this.reported[r] < gap) { this.stats.reportsSuppressed++; return false; }
    this.reported[r] = time; this.stats.reportsAllowed++;
    return true;
  }

  /** Estimated enemy strength side `team` knows of within r of (x, z) (vehicles weigh 3). */
  strengthNear(team: number, x: number, z: number, r: number, time: number, maxAge = 30): number {
    let s = 0;
    for (let i = 0; i < this.cap; i++) {
      if (this.team[i] !== team || time - this.last[i] > maxAge) continue;
      if ((this.x[i] - x) ** 2 + (this.z[i] - z) ** 2 > r * r) continue;
      s += this.idN[i] * (this.cat[i] >= ObsCat.LIGHT_VEHICLE ? 3 : 1);
    }
    return s;
  }

  /** Records side `team` holds (for iteration): calls fn(index) on each fresh one. */
  each(team: number, time: number, maxAge: number, fn: (i: number) => void): void {
    for (let i = 0; i < this.cap; i++) if (this.team[i] === team && time - this.last[i] <= maxAge) fn(i);
  }

  clear(): void { this.team.fill(-1); this.last.fill(-1e9); }
}

// ------------------------------------------------------------------ threat assessment

/**
 * How dangerous enemy `e` is to `me` right now: lethal capability against what I am × aiming at me ×
 * proximity × my vulnerability to it. Infantry weigh an RPG gunner or an IFV turning its gun on them over a
 * distant rifleman; armour weighs ATGM teams and tank guns over everything else.
 * @param lethal 0.5 rifle … 3 ATGM / tank gun against this kind of target
 * @param aiming 0..1 how squarely it points at me
 * @param dist metres
 * @param vulnerable 0.3 (heavy armour against small arms) … 1.4 (infantry in the open against HE)
 */
export function threatScore(lethal: number, aiming: number, dist: number, vulnerable: number): number {
  return lethal * (1 + 0.8 * aiming) * (1 / (1 + dist / 120)) * vulnerable;
}

// ------------------------------------------------------------------ Milestone 4: recon intel reports

/** Composition bits of a report (q2). */
export const Comp = { INFANTRY: 1, ARMOR: 2, AT_THREAT: 4, AA_THREAT: 8, ARTILLERY: 16, LOGISTICS: 32 } as const;
/** Posture of the reported force (q3). */
export const RPosture = { ADVANCING: 0, DEFENDING: 1, AMBUSH_HIDDEN: 2, RETREATING: 3, ROUTED: 4, RESUPPLYING: 5 } as const;
export const RPOSTURE_NAMES = ['advancing', 'defending', 'ambush (hidden)', 'retreating', 'routed', 'resupplying'];
/** Flags (word 15). */
export const RFlag = { HAS_MUZZLE_FLASH: 1, HAS_TRACER_ORIGIN: 2, IS_SNIPER_GLINT: 4, IS_DECEPTION: 8 } as const;

/** Words per report (see ReconIntelPool). */
export const RW = {
  REPORTER: 0, TIME: 1, X: 2, Z: 3, UNC: 4, CONF: 5, DECAY: 6, STRENGTH: 7, COMP: 8, POSTURE: 9, HEADING: 10,
  THREAT: 11, VULN: 12, TARGET: 13, VERIFIED: 14, FLAGS: 15,
} as const;
export const REPORT_WORDS = 16;
/** Pre-allocated reports per side (MM1 capacity). */
export const MAX_OBSERVATIONS_PER_SIDE = 128;

/**
 * Epistemic recon reports (Milestone 4): what scouts, snipers, marksmen and SF recon specialists actually
 * established about an enemy force, answering the six tactical questions (how many, what, doing what, going
 * where, how dangerous, how exposed) with a confidence that decays and a spatial uncertainty radius. Sixteen
 * Float32 words per report, 128 per side, allocated once. Independent observers of the same force corroborate one
 * report (verifiedCount, higher confidence) instead of opening another; the commander and special operations
 * read them (minimum confidence on an objective, intel deep-scan), and the reputation system reads which enemy a
 * report names (targetEntityId, only when visual identification resolved).
 */
export class ReconIntelPool {
  readonly cap: number;
  readonly d: Float32Array;
  readonly stats = { reports: 0, corroborated: 0, created: 0, identified: 0, expired: 0 };

  constructor(capPerSide = MAX_OBSERVATIONS_PER_SIDE) {
    this.cap = capPerSide;
    this.d = new Float32Array(2 * capPerSide * REPORT_WORDS);
    for (let i = 0; i < 2 * capPerSide; i++) this.d[i * REPORT_WORDS + RW.CONF] = 0;
  }

  /** Base word of report i of side `team`. */
  base(team: number, i: number): number { return (team * this.cap + i) * REPORT_WORDS; }

  /**
   * Files (or corroborates) a report. Merges with the side's live report of overlapping composition whose
   * uncertainty circle holds the new position; a different reporter raises verifiedCount and confidence.
   * @returns report index (0..cap-1) or -1
   */
  report(team: number, reporter: number, time: number, x: number, z: number, unc: number, conf: number, decay: number,
    strength: number, comp: number, posture: number, heading: number, threat: number, vuln: number, target: number, flags: number): number {
    this.stats.reports++;
    const d = this.d, W = REPORT_WORDS;
    let free = -1, weakest = -1, wc = 2;
    for (let i = 0; i < this.cap; i++) {
      const b = (team * this.cap + i) * W, c = d[b + RW.CONF];
      if (c <= 0.02) { if (free < 0) free = i; continue; }
      if (c < wc) { wc = c; weakest = i; }
      if ((d[b + RW.COMP] & comp) === 0) continue;
      const r = Math.max(d[b + RW.UNC], unc) + 10;
      if ((d[b + RW.X] - x) ** 2 + (d[b + RW.Z] - z) ** 2 > r * r) continue;
      // Corroboration: a second pair of eyes counts more than the same observer looking again.
      const fresh = d[b + RW.REPORTER] !== reporter;
      if (fresh) d[b + RW.VERIFIED] = Math.min(9, d[b + RW.VERIFIED] + 1);
      const w = conf / (conf + c);
      d[b + RW.X] += (x - d[b + RW.X]) * w; d[b + RW.Z] += (z - d[b + RW.Z]) * w;
      d[b + RW.UNC] = Math.min(d[b + RW.UNC], unc) * (fresh ? 0.85 : 1);
      d[b + RW.CONF] = Math.min(1, Math.max(c, conf) + (fresh ? 0.08 : 0.02));
      d[b + RW.DECAY] = Math.min(d[b + RW.DECAY], decay);
      d[b + RW.STRENGTH] = Math.max(d[b + RW.STRENGTH] * 0.8, strength);
      d[b + RW.COMP] = (d[b + RW.COMP] as number) | comp;
      d[b + RW.POSTURE] = posture; d[b + RW.HEADING] = heading;
      d[b + RW.THREAT] = Math.max(d[b + RW.THREAT] * 0.9, threat); d[b + RW.VULN] = vuln;
      if (target >= 0) { d[b + RW.TARGET] = target; this.stats.identified++; }
      d[b + RW.FLAGS] = (d[b + RW.FLAGS] as number) | flags;
      d[b + RW.TIME] = time; d[b + RW.REPORTER] = reporter;
      this.stats.corroborated++;
      return i;
    }
    const i = free >= 0 ? free : weakest;
    if (i < 0) return -1;
    const b = (team * this.cap + i) * W;
    d[b + RW.REPORTER] = reporter; d[b + RW.TIME] = time; d[b + RW.X] = x; d[b + RW.Z] = z; d[b + RW.UNC] = unc;
    d[b + RW.CONF] = conf; d[b + RW.DECAY] = decay; d[b + RW.STRENGTH] = strength; d[b + RW.COMP] = comp; d[b + RW.POSTURE] = posture;
    d[b + RW.HEADING] = heading; d[b + RW.THREAT] = threat; d[b + RW.VULN] = vuln; d[b + RW.TARGET] = target; d[b + RW.VERIFIED] = 1; d[b + RW.FLAGS] = flags;
    if (target >= 0) this.stats.identified++;
    this.stats.created++;
    return i;
  }

  /** Confidence decays every tick (fast for mobile armour / helicopters, slow for bunkers and checkpoints). */
  decay(dt: number): void {
    const d = this.d, W = REPORT_WORDS;
    for (let i = 0; i < 2 * this.cap; i++) {
      const b = i * W;
      if (d[b + RW.CONF] <= 0) continue;
      d[b + RW.CONF] -= d[b + RW.DECAY] * dt;
      // The force moves on: the circle of where it could be grows while nobody looks.
      d[b + RW.UNC] = Math.min(160, d[b + RW.UNC] + dt * (d[b + RW.POSTURE] === RPosture.DEFENDING ? 0.1 : 0.8));
      if (d[b + RW.CONF] <= 0.02) { d[b + RW.CONF] = 0; this.stats.expired++; }
    }
  }

  /** Highest confidence side `team` holds on any force within r of (x, z) (0 when nothing is known). */
  confidenceAt(team: number, x: number, z: number, r: number): number {
    const d = this.d, W = REPORT_WORDS;
    let best = 0;
    for (let i = 0; i < this.cap; i++) {
      const b = (team * this.cap + i) * W, c = d[b + RW.CONF];
      if (c <= best) continue;
      const rr = r + d[b + RW.UNC];
      if ((d[b + RW.X] - x) ** 2 + (d[b + RW.Z] - z) ** 2 < rr * rr) best = c;
    }
    return best;
  }

  /** Confidence of the freshest report naming enemy `target` (0: nobody has identified him). */
  naming(team: number, target: number, time: number, maxAge = 10): number {
    const d = this.d, W = REPORT_WORDS;
    let best = 0;
    for (let i = 0; i < this.cap; i++) {
      const b = (team * this.cap + i) * W;
      if (d[b + RW.CONF] > best && d[b + RW.TARGET] === target && time - d[b + RW.TIME] <= maxAge) best = d[b + RW.CONF];
    }
    return best;
  }

  /** Live reports of a side (count). */
  live(team: number): number {
    let n = 0;
    for (let i = 0; i < this.cap; i++) if (this.d[(team * this.cap + i) * REPORT_WORDS + RW.CONF] > 0) n++;
    return n;
  }

  clear(): void { this.d.fill(0); }
}

/**
 * Report quality by reporter: [base confidence, optics] — scouts 0.6, snipers 0.72, SF recon 0.85 (deep
 * infiltration, 0.85–1.0), marksmen 0.55; everyone else does not file recon reports.
 */
export function reporterQuality(role: number, profile: number, out: Float32Array): boolean {
  if (profile === 21) { out[0] = 0.85; out[1] = 1; return true; }
  if (role === 12) { out[0] = 0.72; out[1] = 0.9; return true; }
  if (role === 6) { out[0] = 0.6; out[1] = 0.7; return true; }
  if (role === 9) { out[0] = 0.55; out[1] = 0.6; return true; }
  return false;
}

/** Spatial uncertainty of a sighting: 4 m close in, up to 45 m far away or half hidden. */
export function sightingUncertainty(dist: number, obscured: number, optics: number): number {
  return Math.min(45, 4 + 41 * Math.min(1, dist / 600) * (1 + obscured) * (1 - 0.35 * optics));
}

// ================================================================= Milestone 5: NPC investigation

/** Stimulus channels. */
export const Stim = { AUDIO: 0, VISUAL_CUE: 1, FORENSIC: 2, SOCIAL_CUE: 3 } as const;
export const STIM_NAMES = ['AUDIO', 'VISUAL_CUE', 'FORENSIC', 'SOCIAL_CUE'];
/** Events per side in the fixed ring. */
export const STIMULUS_RING = 256;
/** Suspicion decays this much per second; LKP cones widen at this speed (m/s, a man walking away) up to 60 m. */
export const SUSPICION_DECAY = 0.05, LKP_CONE_SPEED = 1.6, LKP_CONE_MAX = 60;
/** Acoustic masking: suppressor 0.28×, indoors 0.65×, ambient battle noise up to 0.45× more. */
export const SUPPRESSOR_MUL = 0.28, INDOOR_MUL = 0.65;

/**
 * Investigation system: every side keeps a fixed 256-event ring of stimuli (gunfire and blasts heard, muzzle flashes
 * and tracers seen, bodies found, a friend found dead). Each event raises `suspicion` (0..1) in the soldiers of that
 * side who perceive it (falling off with distance), and remembers where; suspicion decays. Soldiers with high
 * suspicion and nothing in sight investigate the last-known-position cone (it widens with age) or, if the cone is
 * tight and they are steady, reconnoitre it by fire. Sound is masked by suppressors, walls and the local din.
 */
export class InvestigationSystem {
  readonly type: Uint8Array;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly t: Float32Array;
  readonly strength: Float32Array;
  readonly source: Int32Array;
  readonly head = new Int32Array(2);
  /** Per soldier (MM1 capacity). */
  readonly suspicion: Float32Array;
  readonly susX: Float32Array;
  readonly susZ: Float32Array;
  readonly susT: Float32Array;
  readonly susType: Uint8Array;
  /** Coarse ambient-noise grid (64 m cells, 0..1). */
  readonly ambient: Float32Array;
  readonly an: number;
  readonly half: number;
  /** Bodies (fixed ring): position, side, victim id, killer id, time, who has already found them (bitset by side). */
  readonly bodyX = new Float32Array(64); readonly bodyZ = new Float32Array(64); readonly bodyT = new Float32Array(64).fill(-1e9);
  readonly bodyTeam = new Int8Array(64); readonly bodyVictim = new Int32Array(64); readonly bodyKiller = new Int32Array(64); readonly bodyFound = new Uint8Array(64);
  private bodyHead = 0;
  private acc = 0;
  readonly stats = { events: [0, 0, 0, 0], perceived: 0, masked: 0, suppressed: 0, indoor: 0, bodiesFound: 0, socialCues: 0, investigations: 0, reconByFire: 0 };

  constructor(worldSize: number, capacity = 500) {
    const n = STIMULUS_RING * 2;
    this.type = new Uint8Array(n); this.x = new Float32Array(n); this.z = new Float32Array(n); this.t = new Float32Array(n).fill(-1e9);
    this.strength = new Float32Array(n); this.source = new Int32Array(n).fill(-1);
    this.suspicion = new Float32Array(capacity); this.susX = new Float32Array(capacity); this.susZ = new Float32Array(capacity);
    this.susT = new Float32Array(capacity).fill(-1e9); this.susType = new Uint8Array(capacity);
    this.an = Math.ceil(worldSize / 64); this.half = worldSize / 2;
    this.ambient = new Float32Array(this.an * this.an);
  }

  private cellOf(x: number, z: number): number {
    const cx = Math.max(0, Math.min(this.an - 1, Math.floor((x + this.half) / 64))), cz = Math.max(0, Math.min(this.an - 1, Math.floor((z + this.half) / 64)));
    return cz * this.an + cx;
  }

  /** Local din 0..1 (blasts, engines, sustained fire). */
  ambientAt(x: number, z: number): number { return this.ambient[this.cellOf(x, z)]; }
  /** Raises the local din (a blast: +0.5, a burst of fire: +0.04, an engine: +0.02). */
  addAmbient(x: number, z: number, k: number): void { const c = this.cellOf(x, z); this.ambient[c] = Math.min(1, this.ambient[c] + k); }

  /**
   * Hearing radius after masking: suppressor (0.28×), shooter indoors (0.65×), and the local din (up to −45 %).
   */
  maskedRadius(radius: number, x: number, z: number, suppressed: boolean, indoor: boolean): number {
    let r = radius;
    if (suppressed) { r *= SUPPRESSOR_MUL; this.stats.suppressed++; }
    if (indoor) { r *= INDOOR_MUL; this.stats.indoor++; }
    const a = this.ambientAt(x, z);
    if (a > 0.05) { r *= 1 - 0.45 * a; this.stats.masked++; }
    return r;
  }

  /**
   * Files a stimulus for side `team` (the side that perceives it) and raises the suspicion of that side's soldiers
   * within `radius` (ids from the AI grid in `ids[0..n)`, positions through `pos`).
   */
  push(team: number, type: number, x: number, z: number, strength: number, source: number, time: number,
    ids: Int32Array, n: number, pos: (i: number) => { x: number; z: number } | null, teamOf: (i: number) => number, radius: number): number {
    const k = team * STIMULUS_RING + this.head[team];
    this.head[team] = (this.head[team] + 1) % STIMULUS_RING;
    this.type[k] = type; this.x[k] = x; this.z[k] = z; this.t[k] = time; this.strength[k] = strength; this.source[k] = source;
    this.stats.events[type]++;
    const r2 = radius * radius;
    for (let i = 0; i < n; i++) {
      const o = ids[i];
      if (teamOf(o) !== team) continue;
      const p = pos(o);
      if (!p) continue;
      const d2 = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d2 > r2) continue;
      const add = strength * (1 - Math.sqrt(d2) / Math.max(1, radius) * 0.7);
      const before = this.suspicion[o];
      this.suspicion[o] = Math.min(1, before + add);
      // The strongest recent cue is the one investigated.
      if (add >= before * 0.5 || time - this.susT[o] > 10) { this.susX[o] = x; this.susZ[o] = z; this.susT[o] = time; this.susType[o] = type; }
      this.stats.perceived++;
    }
    return k;
  }

  /** Radius (m) of the last-known-position cone `age` seconds after the cue. */
  coneRadius(age: number): number { return Math.min(LKP_CONE_MAX, 4 + LKP_CONE_SPEED * Math.max(0, age)); }

  /** 0..1 recency of a soldier's cue (1 = just now, 0 = 30 s or older): the MLP `lkpConeAge` input. */
  recency(o: number, time: number): number { return Math.max(0, 1 - (time - this.susT[o]) / 30); }

  /** A body on the ground (kill event). */
  addBody(team: number, x: number, z: number, victim: number, killer: number, time: number): void {
    const i = this.bodyHead; this.bodyHead = (i + 1) % 64;
    this.bodyX[i] = x; this.bodyZ[i] = z; this.bodyT[i] = time; this.bodyTeam[i] = team; this.bodyVictim[i] = victim; this.bodyKiller[i] = killer; this.bodyFound[i] = 0;
  }

  /** Suspicion and din decay (call every frame; cheap: two linear passes at 2 Hz). */
  decay(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.5) return;
    const k = this.acc; this.acc = 0;
    const s = this.suspicion, d = SUSPICION_DECAY * k;
    for (let i = 0; i < s.length; i++) if (s[i] > 0) s[i] = Math.max(0, s[i] - d);
    const a = this.ambient, ad = 0.12 * k;
    for (let i = 0; i < a.length; i++) if (a[i] > 0) a[i] = Math.max(0, a[i] - ad);
  }

  reset(): void {
    this.t.fill(-1e9); this.suspicion.fill(0); this.susT.fill(-1e9); this.ambient.fill(0); this.bodyT.fill(-1e9); this.head.fill(0);
  }
}
