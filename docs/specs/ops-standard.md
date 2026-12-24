# Standard Operations — full code extraction

Source state: branch `port-v14-features`, commit `3868a14` (`src/` is the same as at `7d4c723`). Read from the source only: no test, simulation or build was run for this file, and nothing in `src/` was changed.

Line references are to that commit. Numbered blocks are copied from the source by a script. Where a block and the text around it overlap, the block is the authority. Distances are metres and times are game seconds unless stated.

Flags used inline:

- **[DEAD]** never read, never called, or its effect is undone before anything can use it.
- **[STUB]** the text or name promises something that the code does not do.
- **[UNREACHABLE]** the code exists, but its conditions cannot be met with the current constants.
- **[LABEL]** recognised or shown, but nothing acts on it.
- **[GAP]** the code runs, but does something other than its comment says or a reader would expect.

Covered elsewhere: special forces, ship document raid, `NavOpt.RAID`, CSAR and PMC are in `ops-special.md`. Left for the logistics file: `NavOpt.SEA_RESUPPLY`, `LogType`, supply and repair jobs.

## Contents

1. Shared machine: the commander's think, the question gate, all constants
2. Shared machine: the battlefield estimate
3. Shared machine: choosing what to launch
4. Shared machine: opening, geometry, venue, squads, vehicles
5. Shared machine: phases and transitions
6. Shared machine: orders to squads and vehicles
7. Shared machine: abort, learning, closing, exploitation
8. The 8 methods (`OpType`)
9. The 10 classifications (`OpKind`)
10. The 7 grand strategies and `DOCTRINE`
11. Battalions and their `Doctrine`
12. Commanded drills: bounding overwatch, marching fire, center peel
13. `CREEPING_BARRAGE` and `SOSRA_BREACH`
14. Recognised-only tactics
15. `Rearguard`: after a capture
16. Naval planner: every `NavOpt` except `RAID` and `SEA_RESUPPLY`
17. Craft execution (`craft-ops.js`)
18. Warship tasks (`naval-ai.js`)
19. Enum-less jobs: infantry
20. Enum-less jobs: fires and helicopters
21. Enum-less jobs: jets
22. Enum-less jobs: vehicle lure
23. All flagged items
24. Not finished or not determined

---

# 1. The commander's think

One `Commander` per side. All operations of sections 8 and 9 are run by it.

## 1.1 Enums and constants

`src/ai/commander.ts:70-106`

```ts
  70  /** Method: how an operation is carried out. */
  71  export const OpType = { SECURE: 0, ASSAULT: 1, PRESSURE: 2, AIR_ASSAULT: 3, SIEGE: 4, STRIKE: 5, HUNT: 6, DEFEND: 7 } as const;
  72  /** Micro-MLP commander category of an operation type (src/ai/micro-mlp.ts CmdCat). */
  73  export function opCategory(type: number): number {
  74    return type === OpType.SECURE ? CmdCat.DIRECT_CAPTURE : type === OpType.ASSAULT ? CmdCat.DELIBERATE_ASSAULT : type === OpType.SIEGE ? CmdCat.SIEGE
  75      : type === OpType.AIR_ASSAULT ? CmdCat.AIR_ASSAULT : type === OpType.DEFEND ? CmdCat.DEFENSIVE : CmdCat.PRESSURE;
  76  }
  77  export const OP_NAMES = ['DIRECT CAPTURE', 'ASSAULT', 'PRESSURE', 'AIR ASSAULT', 'SIEGE', 'STRIKE', 'HUNT', 'DEFENSE'] as const;
  78  /** Purpose: the outcome an operation is for. */
  79  export const Purpose = { ATTACK: 0, WEAKEN: 1, CAPTURE: 2 } as const;
  80  export const PURPOSE_NAMES = ['ATTACK', 'WEAKEN', 'CAPTURE'] as const;
  81  /** Medium: how the effect reaches the target. */
  82  export const Medium = { REMOTE: 0, ON_SITE: 1, MIXED: 2 } as const;
  83  export const MEDIUM_NAMES = ['remote', 'on-site', 'mixed'] as const;
  84  const METHOD_PURPOSE = [Purpose.CAPTURE, Purpose.CAPTURE, Purpose.ATTACK, Purpose.CAPTURE, Purpose.ATTACK, Purpose.WEAKEN, Purpose.WEAKEN, Purpose.CAPTURE];
  85  export const OpPhase = { ASSEMBLE: 0, MOVE_UP: 1, PREP: 2, EXECUTE: 3, CONSOLIDATE: 4, DONE: 5, FAILED: 6, CANCELLED: 7 } as const;
  86  export const PHASE_NAMES = ['assembling', 'moving up', 'prep fires', 'executing', 'consolidating', 'done', 'failed', 'cancelled'] as const;
  87  /** Role of a squad inside an operation. */
  88  export const Task = { MAIN: 0, FLANK: 1, SUPPORT: 2, AIR: 3 } as const;
  89  /** Role of a vehicle inside an operation. */
  90  export const VRole = { ARMOUR: 0, AIR_DEFENCE: 1, SUPPLY: 2 } as const;
  91  const VROLE_NAMES = ['armour', 'air defence', 'supply'];
  92
  93  /** Operation slots, and how many of them ground operations may take (air assaults and defences have their own). */
  94  const MAX_OPS = 14, MAX_GROUND_OPS = 7, MAX_DEFENDS = 3;
  95  const MAX_OP_SQUADS = 8;
  96  /** Recovery after a failed / cancelled operation (regroup and resupply at the venue). */
  97  const RECOVER_S = 18;
  98  /** Combat weight of vehicles by archetype (infantry = 1). */
  99  const VEH_W = new Float32Array([6, 7, 4, 3, 4, 0.5, 0.5, 1, 1, 1, 2, 5, 1, 3, 1, 1.5, 0.5, 0]);
 100  const ARMOUR = new Uint8Array(18);
 101  ARMOUR[Archetype.MBT] = 1; ARMOUR[Archetype.HT] = 1; ARMOUR[Archetype.LT] = 1; ARMOUR[Archetype.IFV] = 1;
 102  /** Staging capacity of a facility by site kind (how many troops and vehicles it can organise). */
 103  const VENUE_CAPACITY: Record<string, number> = {
 104    base: 3, 'depot-large': 2.6, 'depot-forest': 2, 'outpost-turrets': 2, 'outpost-river': 1.6, 'outpost-helipad': 2, 'outpost-runway': 2.2,
 105    'town-ruined': 1.6, 'town-intact': 1.8, 'town-farm': 1.4, village: 1.2, harbor: 1.6, 'harbor-cranes': 1.8,
 106  };
```

`src/ai/operations.ts:9-20`

```ts
   9  export const StdPhase = {
  10    PLANNING: 0, ASSEMBLING: 1, LOCATING: 2, FIGHT_PLANNING: 3, EXECUTING: 4, CONSOLIDATING: 5, CONTEMPLATING: 6, FINISHING: 7,
  11    RETREATING: 8, EXTRACTING: 9, REPLANNING: 10,
  12  } as const;
  13  export const STD_PHASE_NAMES = ['Planning', 'Assembling', 'Locating', 'Fight Planning', 'Executing', 'Consolidating', 'Contemplating', 'Finishing',
  14    'Retreating', 'Extracting', 'Replanning'];
  15
  16  export const OpKind = {
  17    CAPTURE: 0, SIEGE: 1, ASSAULT: 2, FLANKING: 3, SURPRISE_ATTACK: 4, DEFENSE: 5, PRESSURE: 6, WEAKEN: 7, BLOCKADE: 8, RESCUE: 9,
  18  } as const;
  19  export const OP_KIND_NAMES = ['CAPTURE', 'SIEGE', 'ASSAULT', 'FLANKING', 'SURPRISE ATTACK', 'DEFENSE', 'PRESSURE', 'WEAKEN', 'BLOCKADE', 'RESCUE'];
  20  export const MAX_OPERATIONS_PER_SIDE = 12;
```

- **[DEAD]** `MAX_OPERATIONS_PER_SIDE` = 12 is never read; the commander's own limit is `MAX_OPS` = 14.
- `OpType` is how it is done, `OpKind` is what it is called, `Purpose` is what it is for. The purpose decides how a stall ends: `CAPTURE` fails, the others end as done (§5.1).

## 1.2 The operation record

There are 14 of these objects per side. They are created once and used again and again.

`src/ai/commander.ts:118-190`

```ts
 118  export class Operation {
 119    id = 0; active = false; type = 0; phase = 0; flag = -1;
 120    purpose = 0; medium = 0; major = false;
 121    start = 0; phaseTime = 0;
 122    /** Staging venue (flag index of a friendly facility; -1 = field assembly area) and why it was chosen. */
 123    venue = -1; venueX = 0; venueZ = 0; venueWhy = '';
 124    /** Line of departure (assembly area in defilade) and the main axis (yaw from the objective toward it). */
 125    stageX = 0; stageZ = 0; mainYaw = 0;
 126    /** Attack positions: [0] main axis, [1] flanking axis. */
 127    readonly axisX = new Float32Array(2);
 128    readonly axisZ = new Float32Array(2);
 129    sbfX = 0; sbfZ = 0; hasSbf = false;
 130    /** Squads wanted for the attack; second axis from the far side (pincer) and by which way round (+1 / −1). */
 131    want = 1; pincer = false; side = 1;
 132    /** Squads go to their attack positions first and go in together: when (−1 not yet), and when the first one got there. */
 133    goT = -1; inPosT = -1;
 134    /** Mean distance still to go to the attack positions (least so far). */
 135    remain = 1e9;
 136    readonly squads = new Int32Array(MAX_OP_SQUADS);
 137    readonly task = new Uint8Array(MAX_OP_SQUADS);
 138    nsq = 0;
 139    readonly vehicles = new Int32Array(6);
 140    readonly vrole = new Uint8Array(6);
 141    nveh = 0;
 142    required = 0; enemyAtStart = 0; strengthAtStart = 0; lossMark = 0;
 143    /** Enemy losses around the objective when the operation opened (PRESSURE: what our fires achieved). */
 144    killMark = 0;
 145    progressAt = 0; bestV = 0; minDist = 1e9;
 146    /** Mid-assault review done (once per stall). */
 147    midReviewed = false;
 148    prepUntil = 0; nextFireCall = 0; smoked = false;
 149    /** Seconds the assembly may take (grows while squads are still marching in, capped). */
 150    marchLimit = 0;
 151    heli = -1; airSquad = -1; dropX = 0; dropZ = 0; method = 0; airStart = -1; airDone = false;
 152    /** Target point (SIEGE: beside the targeted HQ; WEAKEN: the asset's last known position). */
 153    tx = 0; tz = 0; hq = -1;
 154    /** WEAKEN: target index (soldier / vehicle index space) and when it was last reported. */
 155    target = -1; targetSeen = 0;
 156    /** Readiness (present / required while assembling) and progress (0..1) for reporting. */
 157    readiness = 0; progressPct = 0;
 158    /** Squads that physically reached the staging venue. */
 159    staged = 0;
 160    /** Vehicle needs were evaluated (for reporting once). */
 161    vehNoted = false;
 162    /** Last time a free squad joined on its own. */
 163    volunteerAt = -1e3;
 164    /** Diagnosed cause when it failed ('' otherwise); age of the enemy estimate when it was planned (s). */
 165    cause = ''; intelAge = 0;
 166    /** Hard stop and the next re-justification check. */
 167    deadline = 0; reviewAt = 0;
 168    /** Enemy losses at the objective last seen by the progress check (kills count as progress for fires and hunts). */
 169    lossSeen = 0;
 170    reason = '';
 171    // --- Milestone 4: StandardOperation (condition-driven phase percentages, ten operation types) ---
 172    /** Standard operation type (operations.ts OpKind) and the current standard phase. */
 173    kind = 0; std = 0;
 174    /** Phase completion 0..1 (StdPhase order). */
 175    readonly pct = new Float32Array(11);
 176    /** Preparatory rounds landed on the objective, prep calls made, JOINT partner id (-1), chained exploitations. */
 177    prepHits = 0; prepCalls = 0; joint = -1; chain = 0;
 178    /** Axes swapped after an ambush on the main axis; pivoted (ASSAULT → BLOCKADE); battalion formed for it. */
 179    replanned = 0; pivoted = false; battalion = -1;
 180    /** Fallback in progress (Retreating / Extracting) and the player's squad enrolled. */
 181    fallback = 0; playerJoined = false;
 182    /** Logistic requests filed at consolidation. */
 183    consolidationRequested = false;
 184    // --- Operation record (op-records.ts): what the operations panel shows, every field read from live state ---
 185    name = ''; opStatus = 0; importance = 0;
 186    /** Time slot it is carried out in (TIME_SLOT_NAMES), the window it stands by for (-1 none), weather (WEATHER_NAMES). */
 187    slot = 2; waitSlot = -1; weather = 2;
 188    /** Distance medium, execution style, planned fallback, planned participant population, area label. */
 189    dist = 0; style = 1; fallbackPlan = 0; plannedPop = 0; area = '';
 190  }
```

- **[DEAD]** `prepUntil` is written (22 s ahead, §5.4) and never read. Preparation ends on readiness only.

## 1.3 Order of work

About once a second:

`src/ai/commander.ts:371-387`

```ts
 371    think(time: number): void {
 372      const dt = Math.min(5, Math.max(0.1, time - this.lastThink));
 373      this.lastThink = time;
 374      this.readBattlefield(time, dt);
 375      this.assess(time, dt);
 376      // Micro-MLP: sector-drift window publish, x_cmd and the commander's 10 → 6 → 5 forward pass.
 377      const LS = (this.game as any).learning;
 378      if (LS) LS.commanderAssess(this.team, this);
 379      this.updateOps(time);
 380      this.reinforce(time);
 381      this.sealBreach(time);
 382      this.decide(time);
 383      this.planAir(time);
 384      this.naval.think(time);
 385      this.standingFires(time);
 386      this.issueOrders(time);
 387    }
```

## 1.4 The question gate

Every choice in this file goes through the same five questions. An option fails at the first answer below its threshold; the next best option is then tried (Q6).

`src/ai/deliberation.ts:44-129`

```ts
  44  const MAX = 48;
  45
  46  export class Deliberation {
  47    private ids = new Int32Array(MAX);
  48    private util = new Float32Array(MAX);
  49    private tried = new Uint8Array(MAX);
  50    private n = 0;
  51    private steps = 0;
  52    private th = new Float32Array(6);
  53    /** Option ids and the question each rejected one failed on, for the debug trace of the last decision. */
  54    readonly lastFail = new Uint8Array(MAX);
  55    readonly lastIds = new Int32Array(MAX);
  56    lastN = 0;
  57    lastChosen = -1;
  58    /** The question that rejected the last checked option (0 when it passed). */
  59    lastQ = 0;
  60
  61    readonly domain: number;
  62    constructor(domain: number) { this.domain = domain; }
  63
  64    /**
  65     * Starts a decision.
  66     * @param actor  stable id of who decides (soldier index, squad id, vehicle id, team)
  67     * @param time   game time (for the slow mood term)
  68     * @param temper 0 cautious … 1 bold
  69     * @param stress 0 calm … 1 under heavy fire / losing badly
  70     */
  71    begin(actor: number, time: number, temper = 0.5, stress = 0): this {
  72      this.n = 0; this.steps = 0; this.lastChosen = -1; this.lastN = 0;
  73      const mood = (hash01(actor * 31 + this.domain, Math.floor(time / 20)) - 0.5) * 0.12;
  74      const t = this.th;
  75      t[1] = 0.5; t[4] = 0.5; t[5] = 0.5;
  76      t[2] = 0.5 - (temper - 0.5) * 0.2 + mood * 0.5;
  77      t[3] = 0.5 - (temper - 0.5) * 0.3 + stress * 0.15 + mood;
  78      deliberationStats.decisions[this.domain]++;
  79      return this;
  80    }
  81
  82    /** Proposes an option (ids are the caller's own codes). */
  83    propose(id: number, utility: number): void {
  84      if (this.n >= MAX || !(utility > -1e8)) return;
  85      this.ids[this.n] = id; this.util[this.n] = utility; this.tried[this.n] = 0; this.n++;
  86    }
  87
  88    /** Q6: the best option not yet tried, or -1 when there is nothing else to do. */
  89    next(): number {
  90      let bi = -1, bu = -1e9;
  91      for (let i = 0; i < this.n; i++) if (!this.tried[i] && this.util[i] > bu) { bu = this.util[i]; bi = i; }
  92      if (bi < 0) return -1;
  93      this.tried[bi] = 1;
  94      this.steps++;
  95      this.lastIds[this.lastN] = this.ids[bi];
  96      return this.ids[bi];
  97    }
  98
  99    /**
 100     * Answers Q1–Q5 for the option last returned by next(). Each answer is a confidence (0..1) or a boolean.
 101     * @returns 0 when it holds, else the question (1–5) that failed.
 102     */
 103    check(why: number | boolean, need: number | boolean, benefit: number | boolean, outcome: number | boolean, resources: number | boolean): number {
 104      const d = this.domain, t = this.th;
 105      deliberationStats.checked[d]++;
 106      let q = 0;
 107      if (+why < t[1]) q = 1;
 108      else if (+need < t[2]) q = 2;
 109      else if (+benefit < t[3]) q = 3;
 110      else if (+outcome < t[4]) q = 4;
 111      else if (+resources < t[5]) q = 5;
 112      this.lastQ = q;
 113      if (this.lastN < MAX) this.lastFail[this.lastN++] = q;
 114      if (q) deliberationStats.rejected[d][q]++;
 115      return q;
 116    }
 117
 118    /** Marks the option last returned by next() as the decision. */
 119    choose(id: number): number {
 120      this.lastChosen = id;
 121      if (this.steps > 1) deliberationStats.fallback[this.domain]++;
 122      return id;
 123    }
 124
 125    /** Nothing passed: the caller keeps its default. */
 126    none(): number {
 127      deliberationStats.none[this.domain]++;
 128      return -1;
 129    }
```

| Question | Threshold |
|---|---|
| Q1 why, Q4 outcome, Q5 resources | 0.5 |
| Q2 necessary | 0.5 − (temper − 0.5) × 0.2 ± 0.03 |
| Q3 benefit | 0.5 − (temper − 0.5) × 0.3 + stress × 0.15 ± 0.06 |

The ± part is a mood drawn again every 20 s for each decider. More than 48 options: the rest are dropped without a trace.

---

# 2. The battlefield estimate

`src/ai/commander.ts:449-524`

```ts
 449    /** Intel picture from contact reports (not omniscient), public flag state and attrition. */
 450    private readBattlefield(time: number, dt: number): void {
 451      const g = this.game, flags = g.capture.flags, F = this.F, S = this.S;
 452      // Estimates fade when nobody is looking, slowly for flags the enemy holds (garrisons rarely vanish).
 453      const dEst = Math.exp(-dt / 90), dEstHeld = Math.exp(-dt / 300), dLoss = Math.exp(-dt / 150);
 454      const seen = this.seen, seenNear = this.seenNear;
 455      seen.fill(0); seenNear.fill(0);
 456      this.friendly.fill(0);
 457      // Own strength: exact.
 458      for (let i = 0; i < S; i++) {
 459        const s = g.soldiers[i];
 460        if (!s.alive || s.team !== this.team || (s.vehicle && s.vehicle.isAircraft)) continue;
 461        for (let f = 0; f < F; f++) if ((flags[f].x - s.pos.x) ** 2 + (flags[f].z - s.pos.z) ** 2 < 60 * 60) this.friendly[f] += 1;
 462      }
 463      const list = g.vehicles.list;
 464      for (let i = 0; i < list.length; i++) {
 465        const v = list[i];
 466        if (!v.alive || !v.occupied || v.team !== this.team || v.isAircraft) continue;
 467        const w = VEH_W[this.orch.manifests[i].archetype];
 468        for (let f = 0; f < F; f++) if ((flags[f].x - v.pos.x) ** 2 + (flags[f].z - v.pos.z) ** 2 < 80 * 80) this.friendly[f] += w;
 469      }
 470      // Enemy: only what our squads have reported recently (each contact counted once).
 471      this.stampId++;
 472      const sq = this.squads.squads;
 473      for (let qi = 0; qi < sq.length; qi++) {
 474        const q = sq[qi];
 475        if (q.team !== this.team) continue;
 476        for (let k = 0; k < q.cTarget.length; k++) {
 477          const t = q.cTarget[k];
 478          if (t < 0 || time - q.cT[k] > 15 || this.stamp[t] === this.stampId) continue;
 479          this.stamp[t] = this.stampId;
 480          let w = 1;
 481          if (t >= S) {
 482            const v = list[t - S];
 483            if (!v.alive || !v.occupied) continue;
 484            w = VEH_W[this.orch.manifests[t - S].archetype];
 485            if (v.isAircraft) this.lastAirSeen = time;
 486          }
 487          else if (!g.soldiers[t].alive) continue;
 488          const x = q.cX[k], z = q.cZ[k];
 489          for (let f = 0; f < F; f++) {
 490            const d2 = (flags[f].x - x) ** 2 + (flags[f].z - z) ** 2;
 491            if (d2 < 75 * 75) { seen[f] += w; this.lastSeen[f] = time; }
 492            if (d2 < 140 * 140) seenNear[f] += w;
 493          }
 494        }
 495      }
 496      for (let f = 0; f < F; f++) {
 497        const fl = flags[f];
 498        this.enemyEst[f] = Math.max(this.enemyEst[f] * (fl.owner === this.enemy ? dEstHeld : dEst), seen[f]);
 499        this.enemyNear[f] = Math.max(this.enemyNear[f] * Math.exp(-dt / 40), seenNear[f]);
 500        this.squads.flagEst[this.team][f] = this.enemyEst[f];
 501        // Public information: a contested flag means more of them than of us inside the circle.
 502        if (fl.contestedBy === this.enemy) {
 503          const floor = fl.count[this.team] + 1;
 504          if (this.enemyEst[f] < floor) this.enemyEst[f] = floor;
 505          if (this.enemyNear[f] < floor) this.enemyNear[f] = floor;
 506        }
 507        // We are inside their circle and the flag does not move our way: at least as many of them as of us in there.
 508        if (fl.owner !== this.team && fl.count[this.team] > 0 && fl.contestedBy !== this.team) {
 509          const floor = fl.count[this.team] + 1;
 510          if (this.enemyEst[f] < floor) this.enemyEst[f] = floor;
 511        }
 512        // Enemy flag we have not looked at for a while: assume a token garrison.
 513        if (fl.owner === this.enemy && time - this.lastSeen[f] > 45 && this.enemyEst[f] < 2.5) this.enemyEst[f] = 2.5;
 514        this.myLoss[f] *= dLoss; this.enemyLoss[f] *= dLoss;
 515        this.hardness[f] = clamp((this.myLoss[f] + 2) / (this.enemyLoss[f] + 2), 0.6, 3.5);
 516        // Value: every flag counts for the ticket bleed; links and front-line position add to it.
 517        let v = 1 + 0.12 * this.degree[f];
 518        let front = false;
 519        for (let o = 0; o < F; o++) if (this.adj[f * F + o] && flags[o].owner !== fl.owner) { front = true; break; }
 520        if (front) v += 0.3;
 521        if (fl.base) v *= fl.owner === this.team ? 1.6 : 0.55;
 522        this.value[f] = v;
 523      }
 524    }
```

- An enemy flag nobody has looked at for 45 s counts as held by at least 2.5.
- `hardness` starts at 1, lies between 0.6 and 3.5, and follows losses within 110 of the flag.

`src/ai/commander.ts:1686-1750`

```ts
1686    /**
1687     * What is happening and what matters: flag balance and the ticket trend,
1688     * threatened flags, flags changing hands, enemy assets that keep killing
1689     * us. Produces the priorities the decisions below are weighed against.
1690     */
1691    private assess(time: number, dt: number): void {
1692      const flags = this.game.capture.flags, tk = this.game.capture.tickets, sit = this.sit, list = this.game.vehicles.list;
1693      const k = Math.exp(-dt / 120);
1694      for (let i = 0; i < this.killsBy.length; i++) this.killsBy[i] *= k;
1695      if (this.ticketHist.length === 0 || time - this.ticketT >= 30) {
1696        this.ticketT = time;
1697        this.ticketHist.push([tk[this.team], tk[this.enemy]]);
1698        if (this.ticketHist.length > 5) this.ticketHist.shift();
1699      }
1700      const h0 = this.ticketHist[0];
1701      // Tickets they lost minus tickets we lost over the last two minutes (positive: the bleed favours us).
1702      sit.trend = (h0[1] - tk[this.enemy]) - (h0[0] - tk[this.team]);
1703      let own = 0, theirs = 0, neutral = 0, threatened = 0;
1704      for (let f = 0; f < this.F; f++) {
1705        const fl = flags[f];
1706        if (fl.owner !== this.ownerSnap[f]) { this.ownerSnap[f] = fl.owner; sit.lastFlip = time; }
1707        if (fl.base) continue;
1708        if (fl.owner === this.team) { own++; if (this.threatened(f)) threatened++; }
1709        else if (fl.owner === this.enemy) theirs++;
1710        else neutral++;
1711      }
1712      sit.own = own; sit.theirs = theirs; sit.neutral = neutral; sit.threatened = threatened;
1713      sit.free = this.freeStrength();
1714      sit.behind = own < theirs || sit.trend < -15;
1715      sit.stalemate = time > 240 && time - sit.lastFlip > 180;
1716      if (this.focus >= 0 && flags[this.focus].owner === this.team) { this.stalemateStats.focusFell++; this.note(`main effort ${flags[this.focus].name} taken`); this.focus = -1; }
1717      if (!sit.stalemate) { if (this.focus >= 0 && time > this.focusUntil) this.focus = -1; }
1718      else if (this.focus < 0 || time > this.focusUntil) this.pickFocus(time);
1719      // Strategic reserves (Milestone 4): committed once, when what is at stake reaches 80 % importance.
1720      const bf = this.baseFlag(this.team);
1721      const hqThreat = bf >= 0 ? Math.min(1, this.enemyNear[bf] / 8) : 0;
1722      // (an "exposed" base in the opening, before anyone holds anything, is not a crisis: count it once we have held
1723      // ground and lost it)
1724      this.maxOwn = Math.max(this.maxOwn, own);
1725      const held = this.maxOwn >= 3;
1726      this.importance = reserveImportance(held ? own : 3, held ? theirs : 3, held && this.ownExposed(), this.enemyExposed() && this.enemyHeldGround(), threatened, hqThreat);
1727      this.pmcUpdate(time, hqThreat);
1728      if (time - this.prioT < 5) return;
1729      this.prioT = time;
1730      const p: string[] = [];
1731      if (this.ownExposed()) p.push('SURVIVE: we trail by three or more flags and our base is exposed; close the gap');
1732      if (this.enemyExposed()) p.push('FINISH: their base is exposed; destroy its HQ');
1733      if (threatened) p.push(`HOLD: ${threatened} flag${threatened > 1 ? 's' : ''} threatened`);
1734      if (sit.behind) p.push(`CATCH UP: ${own} vs ${theirs} flags, ticket trend ${sit.trend >= 0 ? '+' : ''}${sit.trend.toFixed(0)}`);
1735      if (neutral) p.push(`EXPAND: ${neutral} neutral flag${neutral > 1 ? 's' : ''}`);
1736      let worst = -1, wk = 2.5;
1737      for (let i = 0; i < this.killsBy.length; i++) if (this.killsBy[i] > wk && list[i].alive) { wk = this.killsBy[i]; worst = i; }
1738      if (worst >= 0) p.push(`DEGRADE: their ${list[worst].def.label} has killed ~${wk.toFixed(0)} of ours`);
1739      if (sit.stalemate) p.push(`BREAK STALEMATE: no flag changed hands for ${(time - sit.lastFlip).toFixed(0)} s${this.focus >= 0 ? `; main effort ${flags[this.focus].name}` : ''}`);
1740      if (!sit.behind && own > theirs) p.push(`CONSOLIDATE: ahead ${own} vs ${theirs}`);
1741      // Territory (frontline grid): the length of the front, enemy loose in our rear, our forces cut off.
1742      const F = (this.game as any).ai && (this.game as any).ai.frontline;
1743      if (F) {
1744        const C = F.counts, t = this.team;
1745        this.frontSnap.contested = C.contested[t]; this.frontSnap.breach = C.breach[t]; this.frontSnap.pocket = C.pocket[t];
1746        if (C.breach[t]) p.push(`SEAL BREACH: enemy seen in ${C.breach[t]} rear cell${C.breach[t] > 1 ? 's' : ''} (~${F.worstBreach.strength[t].toFixed(0)}${F.worstBreach.vehicles[t] ? ' with vehicles' : ''})`);
1747        if (C.pocket[t]) p.push(`RELIEVE POCKET: ${C.pocket[t]} cell${C.pocket[t] > 1 ? 's' : ''} of ours cut off`);
1748      }
1749      this.priorities = p;
1750    }
```

- The priority strings (`SURVIVE`, `FINISH`, `HOLD`, `CATCH UP`, `EXPAND`, `DEGRADE`, `BREAK STALEMATE`, `CONSOLIDATE`, `SEAL BREACH`, `RELIEVE POCKET`) are display only. **[LABEL]** No decision reads the commander's priority list; the real pull comes from `urgency`, `threshold`, `focus` and the doctrine.

## 2.1 Main effort

`src/ai/commander.ts:1921-1925`

```ts
1921    /** Own flag under threat: the enemy on it, or massing nearby and outnumbering what we have there. */
1922    private threatened(f: number): boolean {
1923      const fl = this.game.capture.flags[f];
1924      return fl.owner === this.team && (fl.contestedBy === this.enemy || this.enemyNear[f] > this.friendly[f] + 2);
1925    }
```

`src/ai/commander.ts:1927-1946`

```ts
1927    /**
1928     * Main effort for breaking a stalemate: of the enemy-held or neutral flags on our front (reachable over land), the
1929     * one where the most value is bought with the fewest defenders, nearest our lines; a flag just tried as the main
1930     * effort is not picked again straight away.
1931     */
1932    private pickFocus(time: number): void {
1933      const flags = this.game.capture.flags, prev = this.focus;
1934      let best = -1, bu = -1e9;
1935      for (let f = 0; f < this.F; f++) {
1936        const fl = flags[f];
1937        if (fl.owner === this.team || fl.base || !this.onOurLandmass(f) || !this.bordersUs(f)) continue;
1938        let near = 1e9;
1939        for (let o = 0; o < this.F; o++) if (flags[o].owner === this.team) near = Math.min(near, Math.hypot(flags[o].x - fl.x, flags[o].z - fl.z));
1940        const u = this.value[f] * (fl.owner === this.enemy ? 1.3 : 1) / (1 + this.enemyEst[f] * Math.max(0.6, this.hardness[f])) - Math.min(near, 1500) / 900 - (f === prev ? 1 : 0);
1941        if (u > bu) { bu = u; best = f; }
1942      }
1943      this.focus = best;
1944      this.focusUntil = time + 300; this.focusSince = time;
1945      if (best >= 0) { this.stalemateStats.focuses++; this.note(`stalemate: main effort on ${flags[best].name} (~${this.enemyEst[best].toFixed(0)} defenders)`); }
1946    }
```

`src/ai/commander.ts:1948-1967`

```ts
1948    /**
1949     * Concentration of force: when the main effort has had no operation for 40 s (nothing to spare for it), the
1950     * least valuable other attack is called off (at most one every 30 s) so its squads can mass there. Defences,
1951     * sieges, air assaults and attacks whose troops are already in their capture circle are never cancelled.
1952     */
1953    private massForMainEffort(time: number): void {
1954      if (this.focus < 0 || time < this.massAt || time - this.focusSince < 40 || this.opOnFlag(this.focus)) return;
1955      const flags = this.game.capture.flags;
1956      let worst: Operation | null = null, wv = 1e9;
1957      for (const op of this.ops) {
1958        if (!op.active || op.flag < 0 || op.flag === this.focus || op.type === OpType.DEFEND || op.type === OpType.SIEGE || op.type === OpType.AIR_ASSAULT) continue;
1959        if (flags[op.flag].count[this.team] > 0) continue;
1960        const v = this.value[op.flag];
1961        if (v < wv) { wv = v; worst = op; }
1962      }
1963      this.massAt = time + 30;
1964      if (!worst) return;
1965      this.stalemateStats.massed = (this.stalemateStats.massed || 0) + 1;
1966      this.close(worst, OpPhase.CANCELLED, `forces massed for the main effort on ${flags[this.focus].name}`);
1967    }
```

`src/ai/commander.ts:1969-1973`

```ts
1969    /** Urgency multiplier of gaining a flag, from the priorities (behind, own base exposed, stalemate). */
1970    private urgency(): number {
1971      const sit = this.sit;
1972      return 1 + (sit.behind ? 0.5 : 0) + (this.ownExposed() ? 2 : 0) + (sit.stalemate ? 0.4 : 0);
1973    }
```

---

# 3. Choosing what to launch

Every candidate of `SECURE`, `ASSAULT`, `PRESSURE`, `STRIKE` and `HUNT` is scored in one call. `SIEGE` (§8.5), `AIR_ASSAULT` (§8.4) and `DEFEND` (§8.8) have their own.

`src/ai/commander.ts:1975-2134`

```ts
1975    /**
1976     * Is a formal operation worth it right now? Candidates (capture a flag,
1977     * pressure a hard one, weaken an enemy asset) are scored as benefit minus
1978     * cost; the best must beat a threshold that rises with every operation
1979     * already running (major ones count double). Anything routine behaviour
1980     * achieves anyway (free squads taking an empty flag, garrisons reinforcing
1981     * a threatened one) is not an operation. Doing nothing is the usual answer.
1982     */
1983    private decide(time: number): void {
1984      if (this.planSiege(time)) return;
1985      this.massForMainEffort(time);
1986      let load = 0, n = 0;
1987      // (one helicopter and a squad or two, or squads holding ground of ours: little of what a ground attack needs)
1988      for (const op of this.ops) if (op.active) { if (op.type === OpType.AIR_ASSAULT || op.type === OpType.DEFEND) load += 0.25; else { load += op.major ? 1.5 : 1; n++; } }
1989      const doc = this.doctrine(), wing = doc.wing > 0 ? this.pickWing(time) : 0;
1990      // Operational logistic missions (Milestone 4) take theater slots too.
1991      const LO = (this.game as any).logisticOps;
1992      if (LO) load += LO.slotsFor(this.team);
1993      // Two or three pushes at once keep the front busy on the big map: a low bar until three are running.
1994      this.threshold = 0.8 + 0.2 * load + doc.bar;
1995      // (the main effort of a stalemate always gets a slot)
1996      if (n >= MAX_GROUND_OPS && !(this.focus >= 0 && !this.opOnFlag(this.focus))) return;
1997      const flags = this.game.capture.flags, F = this.F, sit = this.sit;
1998      const ceiling = this.armyStrength() * 0.55;
1999      let eligibleAll = 0, releasable = 0;
2000      for (const q of this.squads.squads) if (this.eligibleFor(q, -1, false, time)) eligibleAll += q.alive;
2001      for (const q of this.squads.squads) if (q.team === this.team && q.garrison >= 0 && q.opId < 0 && this.enemyNear[q.garrison] < 1 && this.garrisonSurplus(q)) releasable += q.alive;
2002      // What a major operation could actually gather: free squads now, plus spare garrisons (released two at a time).
2003      const avail = eligibleAll < 4 ? 0 : eligibleAll + releasable * 0.5;
2004      // The main effort may draw on every spare squad, rear garrisons included (released for it once it opens).
2005      let mainAvail = eligibleAll;
2006      if (this.focus >= 0) for (const q of this.squads.squads) if (this.releasableMain(q)) mainAvail += q.alive;
2007      const urg = this.urgency();
2008      let anyFront = false;
2009      for (let f = 0; f < F; f++) if (flags[f].owner !== this.team && !flags[f].base && this.bordersUs(f)) { anyFront = true; break; }
2010      // Every candidate operation is proposed with its utility and its five answers; the best one whose answers all
2011      // hold is launched (Q6: when the first choice fails, e.g. an assault without the troops for it, the next one
2012      // is weighed: wearing the flag down with fires instead, another flag, a strike on a killer vehicle...).
2013      const fires = this.fireSupport();
2014      // Urgency makes the commander bolder, not more cautious (stress 0; temper rises when behind or stuck).
2015      const D = this.delib.begin(this.team, time, Math.min(0.85, (sit.behind ? 0.7 : sit.stalemate ? 0.65 : 0.55) + Math.max(0, urg - 1) * 0.3), 0);
2016      const C = this.cand, LS = (this.game as any).learning;
2017      C.n = 0;
2018      const add = (type: number, f: number, req: number, target: number, u: number, why: string, a1: number, a2: number, a3: number, a4: number, a5: number): void => {
2019        const k = C.n++, u0 = u;
2020        C.type[k] = type; C.f[k] = f; C.req[k] = req; C.target[k] = target; C.why[k] = why;
2021        C.ans[k * 5] = a1; C.ans[k * 5 + 1] = a2; C.ans[k * 5 + 2] = a3; C.ans[k * 5 + 3] = a4; C.ans[k * 5 + 4] = a5;
2022        // Time / weather window (Milestone 4): an attack under fog, rain or dusk is a surprise attack and worth more.
2023        const kind = classifyOperation(type, vis, f >= 0 ? this.approach[f] : 0, false, false);
2024        // Micro-MLP: learned category multiplier (sign-aware, ×0.75–1.25); deep operations read opportunity memory (Q3).
2025        if (LS && LS.enabled) {
2026          u = LS.cmdScale(this.team, opCategory(type), u);
2027          if (f >= 0 && (type === OpType.STRIKE || type === OpType.HUNT || type === OpType.AIR_ASSAULT)) C.ans[k * 5 + 2] = Math.min(1, a3 + LS.opportunityBonus(this.team, this.game.capture.flags[f].x, this.game.capture.flags[f].z));
2028        }
2029        // Milestone 5: the side's grand strategy (tactics.ts, chosen through Q1–Q6) leans the operation's worth.
2030        const WT = (this.game as any).ai && (this.game as any).ai.tactics;
2031        if (WT) {
2032          // Its benefit answer (Q3) is judged on the leaned worth too: what the strategy does not want is declined.
2033          C.ans[k * 5 + 2] = clamp(C.ans[k * 5 + 2] + (WT.opBias(this.team, type, u0) - u0) * 1.5, 0, 1);
2034          u = WT.opBias(this.team, type, u);
2035        }
2036        D.propose(k, u + windowBonus(kind, vis));
2037      };
2038      const benefitOf = (u: number): number => clamp(0.62 + (u - this.threshold) * 1.5, -1, 1.6); // at the bar: worth it
2039      const vis = this.visibility();
2040      // --- CAPTURE (direct capture or deliberate assault) and ATTACK by pressure.
2041      for (let f = 0; f < F && C.n < 40; f++) {
2042        const fl = flags[f];
2043        const main = f === this.focus;
2044        if (fl.owner === this.team || fl.base || this.opOnFlag(f) || time < this.noForceUntil[f]) continue;
2045        // Ground operations only where troops can walk / drive from our base; another landmass is taken by air.
2046        if (!this.onOurLandmass(f)) continue;
2047        if (anyFront && !this.bordersUs(f)) continue;
2048        const est = this.enemyEst[f];
2049        const swing = fl.owner === this.enemy ? 1.6 : 1;
2050        let near = 1e9;
2051        for (let o = 0; o < F; o++) if (flags[o].owner === this.team) near = Math.min(near, Math.hypot(flags[o].x - fl.x, flags[o].z - fl.z));
2052        if (near === 1e9) near = 300;
2053        // Routine covers it: an empty neutral flag our free squads are already heading for or standing on (Q2).
2054        const routine = fl.owner < 0 && est < 1.5 && (fl.count[this.team] > 0 || this.routineOn(f));
2055        const light = est <= 3.2 && (fl.owner !== this.enemy || this.hardness[f] < 1.2) && fl.contestedBy !== this.enemy;
2056        const type = light ? OpType.SECURE : OpType.ASSAULT;
2057        // Doctrine: ~3:1 against a prepared defence, more after each failed attempt.
2058        const hard = Math.min(2.6, Math.max(this.hardness[f], this.attempts[f] > 0 ? 1 : 0.6) * (1 + 0.4 * this.attempts[f]));
2059        // (the main effort concentrates rather than economises: a full 3:1 from everything that can be spared, past
2060        // failures forgiven; up to 70 % of the army instead of 55 %)
2061        // (held or defended, however lightly: more than one squad goes, on more than one axis)
2062        const held = fl.owner === this.enemy || est >= 1.5;
2063        const required = type === OpType.SECURE ? (held ? Math.max(8, (est * 2 + 3) * doc.mass) : Math.max(4, est * 1.6 + 2)) : main ? Math.max(10, est * 3 + 4) : Math.max(10, est * 2.6 * hard * doc.mass + 4);
2064        const value = this.value[f] * swing * urg;
2065        // After failed assemblies here, only go when clearly more troops are free than the plan needs.
2066        const margin = main ? 0.75 : 0.8 + 0.3 * Math.min(2, this.assemblyFails[f]);
2067        const feasible = main ? required <= ceiling * 1.27 && (mainAvail >= required * margin || (type === OpType.SECURE && mainAvail >= 4 && this.freeArmour(fl.x, fl.z) >= 0))
2068          : required <= ceiling && (type === OpType.SECURE ? this.availableFor(f, held ? 600 : 450, time) >= required * 0.7 : avail + this.boundFor(f, time) >= required * margin);
2069        const cooling = !main && time < this.cooldown[f] && avail < required * 1.4;
2070        const u = value + (wing && doc.wing ? doc.wing * this.wingOf(fl.x, fl.z) * wing : 0) - required / 24 - near * doc.deep / 1100 - (main ? 0 : this.attempts[f] * 0.3) + (main ? 0.9 : 0);
2071        add(type, f, required, -1, u,
2072          (main ? 'MAIN EFFORT to break the stalemate; ' : '') + (type === OpType.SECURE
2073            ? `${fl.owner < 0 ? 'neutral (~' + est.toFixed(0) + ' seen) and no squad of ours is taking it' : 'lightly held (~' + est.toFixed(0) + ')'}; worth ${this.value[f].toFixed(1)}`
2074            : `held by ~${est.toFixed(0)}${this.attempts[f] ? `, attempt ${this.attempts[f] + 1} (hardness ${this.hardness[f].toFixed(1)})` : ''}; ${required.toFixed(0)} for ${(required / Math.max(1, est)).toFixed(1)}:1`),
2075          1, main ? 1 : routine ? 0 : cooling ? 0.3 : 1, benefitOf(u), clamp(this.value[f] * swing, 0, 1), feasible ? 1 : 0);
2076        // Too hard to take now: wear it down from range so a later capture faces fewer defenders.
2077        if (fl.owner === this.enemy && est >= 3) {
2078          const pu = 0.5 * value * (1 + 0.3 * this.attempts[f]) + (sit.stalemate ? 0.4 : 0) - 0.25;
2079          add(OpType.PRESSURE, f, 0, -1, pu,
2080            `held by ~${est.toFixed(0)}: ${required > ceiling ? `needs ${required.toFixed(0)}, more than we can concentrate` : cooling ? 'recent attack failed' : `only ${avail.toFixed(0)} available`}; wear it down with fires${this.freeArmour(fl.x, fl.z) >= 0 ? ' and armour' : ''}`,
2081            1, time > this.pressuredAt[f] + 150 ? 1 : 0, benefitOf(pu), 1, fires ? 1 : 0);
2082        }
2083      }
2084      // --- WEAKEN: an enemy vehicle that keeps killing us and is currently known.
2085      const list = this.game.vehicles.list;
2086      for (let i = 0; i < list.length && C.n < 46; i++) {
2087        const kills = this.killsBy[i];
2088        if (kills < 3) continue;
2089        const v = list[i];
2090        if (!v.alive || !v.occupied || v.team !== this.enemy || v.isAircraft) continue;
2091        const fresh = this.lastReport(this.S + i, _p2) <= 20;
2092        const armour = ARMOUR[this.orch.manifests[i].archetype] === 1;
2093        const hunter = armour ? this.freeArmour(_p2[0], _p2[1]) : -1;
2094        const type = fires ? OpType.STRIKE : OpType.HUNT;
2095        const u = 0.45 * kills * (sit.behind ? 1.2 : 1) - (type === OpType.STRIKE ? 0.3 : 0.6);
2096        add(type, this.flagNear(_p2[0], _p2[1]), type === OpType.HUNT ? 6 : 0, this.S + i, u,
2097          `their ${v.def.label} has killed ~${kills.toFixed(0)} of ours; ${type === OpType.STRIKE ? 'fire missions and CAS on its last position' : 'armour and an AT team go after it'}`,
2098          1, this.opOnTarget(this.S + i) ? 0 : 1, benefitOf(u), fresh ? 1 : 0, fires || hunter >= 0 ? 1 : 0);
2099      }
2100      let pick = -1;
2101      for (let k = D.next(); k >= 0; k = D.next()) {
2102        const b = k * 5;
2103        if (D.check(C.ans[b], C.ans[b + 1], C.ans[b + 2], C.ans[b + 3], C.ans[b + 4]) === 0) { pick = D.choose(k); break; }
2104      }
2105      if (pick < 0) {
2106        D.none();
2107        this.lastDecision = C.n === 0 ? 'nothing worth an operation' : `declined all ${C.n} candidates (${D.trace(this.candNames())}) with ${n} running`;
2108        if (C.n && time - this.declineT > 20) { this.declineT = time; this.stats.declined++; this.log(this.lastDecision); }
2109        return;
2110      }
2111      const bestType = C.type[pick], bestF = C.f[pick], bestReq = C.req[pick], bestTarget = C.target[pick], bestWhy = C.why[pick];
2112      this.lastTrace = D.trace(this.candNames());
2113      this.lastDecision = `launched ${OP_NAMES[bestType]} ${this.flagName(bestF)} (${this.lastTrace})`;
2114      const op = this.open(bestType, bestF, bestReq, bestWhy, time, bestType === OpType.PRESSURE && this.freeArmour(flags[bestF].x, flags[bestF].z) < 0 ? Medium.REMOTE : -1);
2115      if (!op) return;
2116      if (bestTarget >= 0) { this.lastReport(bestTarget, _p2); op.target = bestTarget; op.tx = _p2[0]; op.tz = _p2[1]; op.targetSeen = time; }
2117      if (bestType === OpType.PRESSURE) { op.mainYaw = Math.atan2(this.homeX(op), this.homeZ(op)); }
2118      // How many squads (2–4), so that it can come in on more than one axis.
2119      if (bestType === OpType.ASSAULT || (bestType === OpType.SECURE && bestReq >= 8)) {
2120        op.want = clamp(Math.max(doc.squads, Math.ceil(bestReq / 7)), 2, 4);
2121        // (three or more: enough to come from both sides at once, whatever the strategy, if nobody holds them down from a flank)
2122        if (op.want >= 3 && !op.hasSbf) this.tryPincer(op);
2123      }
2124      if (op.major || bestF === this.focus) this.releaseGarrisons(op, bestF === this.focus ? 3 : 1);
2125      // (an operation standing by for its time window takes no squads until the window opens: they stay on their own
2126      // initiative meanwhile, and the assembly allocates when it starts)
2127      if (bestReq > 0 && op.waitSlot < 0) this.allocate(op, bestReq, time);
2128      else this.commitVehicles(op, time);
2129      if (bestType === OpType.SECURE && op.nsq === 0 && op.waitSlot < 0) this.commitVehicles(op, time);
2130      if (bestReq > 0 && op.nsq === 0 && op.nveh === 0) {
2131        this.noForceUntil[bestF] = time + 45;
2132        this.close(op, OpPhase.CANCELLED, 'nobody available without pulling units out of a fight');
2133      }
2134    }
```

What the numbers mean:

| Quantity | Value |
|---|---|
| Load | 0.25 per `AIR_ASSAULT` or `DEFEND`, 1.5 per major operation, 1 per other, plus logistic slots |
| Bar (`threshold`) | 0.8 + 0.2 × load + strategy `bar` |
| Ground operations at once | 7; more only for a main effort that has none |
| Ceiling for one operation | 0.55 of the army |
| Temper | 0.7 behind, 0.65 stalemate, else 0.55, + 0.3 × (urgency − 1), at most 0.85 |
| `benefitOf(u)` | 0.62 + 1.5 × (u − bar), held between −1 and 1.6 |
| `SECURE` or `ASSAULT` | `SECURE` when the estimate is ≤ 3.2, not contested by them, and neutral or hardness < 1.2 |

- **[GAP]** `classifyOperation` gets `pivoted` = false here and in `open`, so its `BLOCKADE` branch never runs. `BLOCKADE` is only set by hand in the mid-assault pivot (§5.5).
- The `relievesPocket` answer is also passed as false here; it only affects the window bonus.

---

# 4. Opening an operation

## 4.1 Open

`src/ai/commander.ts:573-576`

```ts
 573    private allocOp(): Operation | null {
 574      for (const op of this.ops) if (!op.active) return op;
 575      return null;
 576    }
```

`src/ai/commander.ts:615-661`

```ts
 615    private open(type: number, f: number, required: number, reason: string, time: number, medium = -1): Operation | null {
 616      const op = this.allocOp();
 617      if (!op) return null;
 618      op.active = true; op.id = this.nextOpId++; op.type = type; op.flag = f; op.start = time; op.phaseTime = time;
 619      op.nsq = 0; op.nveh = 0; op.required = required; op.enemyAtStart = this.enemyEst[f];
 620      op.lossMark = this.myLoss[f]; op.killMark = this.enemyLoss[f]; op.progressAt = time; op.bestV = this.progress(f); op.minDist = 1e9; op.lossSeen = 0;
 621      op.prepUntil = 0; op.nextFireCall = 0; op.smoked = false; op.marchLimit = 0;
 622      op.heli = -1; op.airSquad = -1; op.airStart = -1; op.airDone = false; op.hasSbf = false; op.hq = -1;
 623      op.target = -1; op.targetSeen = time; op.readiness = 0; op.progressPct = 0; op.staged = 0;
 624      op.venue = -1; op.venueWhy = ''; op.vehNoted = false; op.volunteerAt = -1e3; op.cause = ''; op.intelAge = time - this.lastSeen[f];
 625      op.reason = reason; op.want = 1; op.pincer = false; op.goT = -1; op.inPosT = -1; op.remain = 1e9;
 626      op.purpose = METHOD_PURPOSE[type];
 627      // Milestone 4: standard operation type and phase model.
 628      op.pct.fill(0); op.std = StdPhase.PLANNING; op.prepHits = 0; op.prepCalls = 0; op.joint = -1; op.chain = 0; op.replanned = 0; op.pivoted = false;
 629      op.battalion = -1; op.fallback = 0; op.playerJoined = false; op.consolidationRequested = false;
 630      op.kind = classifyOperation(type, this.visibility(), this.approach[f], this.relievesPocket(f), false);
 631      // JOINT: another major push on a neighbouring objective planned within the last minute synchronises with this one.
 632      if (type === OpType.ASSAULT || type === OpType.SIEGE) for (const o of this.ops) {
 633        if (!o.active || o === op || o.joint >= 0 || !(o.type === OpType.ASSAULT || o.type === OpType.SIEGE) || time - o.start > 60) continue;
 634        const fo = this.game.capture.flags[o.flag], fn = this.game.capture.flags[f];
 635        if (Math.hypot(fo.x - fn.x, fo.z - fn.z) < 550) { op.joint = o.id; o.joint = op.id; break; }
 636      }
 637      op.medium = medium >= 0 ? medium : type === OpType.STRIKE ? Medium.REMOTE : type === OpType.PRESSURE ? Medium.MIXED
 638        : type === OpType.ASSAULT || type === OpType.SIEGE ? (this.fireSupport() ? Medium.MIXED : Medium.ON_SITE) : Medium.ON_SITE;
 639      op.major = type === OpType.ASSAULT || type === OpType.SIEGE;
 640      // First progress check 90 s in (then every minute; 75 s without progress ends it): a doomed attack no longer
 641      // holds its squads for six to ten minutes before anyone asks whether it is getting anywhere.
 642      op.deadline = time + 90;
 643      op.reviewAt = time + 30;
 644      op.phase = op.major ? OpPhase.ASSEMBLE : OpPhase.EXECUTE;
 645      const fl = this.game.capture.flags[f];
 646      op.tx = fl.x; op.tz = fl.z;
 647      if (type === OpType.ASSAULT || type === OpType.SECURE || type === OpType.SIEGE) this.planGeometry(op);
 648      if (type === OpType.SIEGE) this.siegeTarget(op);
 649      if (op.major) this.pickVenue(op, time);
 650      this.stats.planned++;
 651      this.initRecord(op, type, f, time);
 652      const LS = (this.game as any).learning;
 653      if (LS) LS.opLaunched(this.team, op, opCategory(type));
 654      // Radio panel: the order as HQ says it on the shared net (src/systems/radio-log.js).
 655      const bus = (this.game as any).bus;
 656      if (bus) bus.emit('radio:op', this.team, 0, type, f, 0);
 657      this.stats.byPurpose[op.purpose]++;
 658      this.note(`${PURPOSE_NAMES[op.purpose]} ${this.flagName(f)} — ${OP_KIND_NAMES[op.kind]}${op.joint >= 0 ? ' (JOINT)' : ''} by ${OP_NAMES[type]} (${MEDIUM_NAMES[op.medium]}, ${op.major ? 'major' : 'local'}): ${reason}` +
 659        (op.major ? `; staging at ${op.venueWhy}` : ''));
 660      return op;
 661    }
```

- **[GAP]** `open` does not reset `strengthAtStart`, and the 14 records are reused, lowest free one first. Only `ASSEMBLE`, `beginAttack` and `execute` write it. `SECURE` and `AIR_ASSAULT` start in `EXECUTE` and pass none of the three. In a fresh record it is 0 and the retreat rule is skipped; in a record that held an `ASSAULT` of 20 it is still 20, so a `SECURE` squad of 6 reads as 70 % casualties and is told to retreat at once (§7.1).
- **[GAP]** The `reinforced` mark (§5.1) is not reset either: each record can reinforce a main effort once in the whole match.

## 4.2 Geometry: approach, attack positions, support by fire

Used by `ASSAULT`, `SECURE` and `SIEGE`.

`src/ai/commander.ts:723-782`

```ts
 723    /** Assembly area in defilade on our side, the main / flanking attack positions and a support-by-fire position. */
 724    private planGeometry(op: Operation): void {
 725      const g = this.game, t = g.map.terrain, flags = g.capture.flags, fl = flags[op.flag];
 726      // Our side: toward our nearest owned flag (else our base).
 727      let home: FlagLike | null = null, hd = 1e12;
 728      for (const f of flags) {
 729        if (f.owner !== this.team || f === fl) continue;
 730        const d = (f.x - fl.x) ** 2 + (f.z - fl.z) ** 2;
 731        if (d < hd) { hd = d; home = f; }
 732      }
 733      // After a failure to get through, the next plan swings the approach round (±0.8 rad, then the far side).
 734      const shift = [0, 0.8, -0.8, 1.6][this.approach[op.flag]];
 735      const baseYaw = (home ? Math.atan2(home.x - fl.x, home.z - fl.z) : Math.atan2(-fl.x, -fl.z) + (this.team === 0 ? 0 : Math.PI)) + shift;
 736      const oy = t.height(fl.x, fl.z) + 1.6;
 737      let best = -1e9;
 738      const dist = op.type === OpType.SECURE ? 120 : 165;
 739      for (let a = -2; a <= 2; a++) {
 740        for (let r = 0; r < 2; r++) {
 741          const yaw = baseYaw + a * 0.42, d = dist + r * 35;
 742          const x = fl.x + Math.sin(yaw) * d, z = fl.z + Math.cos(yaw) * d;
 743          if (!t.inBounds(x, z, 30) || g.nav.blocked(x, z)) continue;
 744          let s = -Math.abs(a) * 0.15;
 745          if (!terrainLos(t, this.foliage, fl.x, oy, fl.z, x, t.height(x, z) + 1.6, z)) s += 1.5;    // defilade
 746          s += this.foliage.at(x, z) * 0.6;
 747          s += Math.min(5, this.cover.grid.query(x, z, 25, IDS_SCRATCH)) * 0.06;
 748          if (home) s -= Math.hypot(home.x - x, home.z - z) * 0.002;
 749          if (s > best) { best = s; op.stageX = x; op.stageZ = z; op.mainYaw = yaw; }
 750        }
 751      }
 752      if (best === -1e9) { op.stageX = fl.x + Math.sin(baseYaw) * dist; op.stageZ = fl.z + Math.cos(baseYaw) * dist; op.mainYaw = baseYaw; }
 753      // Main attack position on the axis; flank on the side with more concealment and fewer known enemies.
 754      // Main attack position: on the axis, nudged until it is walkable ground.
 755      // (95 m out: squads wait there for each other before going in, toAxis)
 756      const R = op.type === OpType.SIEGE ? 60 : 95;
 757      op.axisX[0] = fl.x + Math.sin(op.mainYaw) * R; op.axisZ[0] = fl.z + Math.cos(op.mainYaw) * R;
 758      for (let k = 0; k < 8 && (g.nav.blocked(op.axisX[0], op.axisZ[0]) || !t.inBounds(op.axisX[0], op.axisZ[0], 20)); k++) {
 759        const yaw = op.mainYaw + ((k & 1) ? 1 : -1) * 0.2 * ((k >> 1) + 1), d = R - (k >> 1) * 5;
 760        op.axisX[0] = fl.x + Math.sin(yaw) * d; op.axisZ[0] = fl.z + Math.cos(yaw) * d;
 761      }
 762      let bestSide = 1, bs = -1e9;
 763      for (let side = -1; side <= 1; side += 2) {
 764        const yaw = op.mainYaw + side * 1.15;
 765        const x = fl.x + Math.sin(yaw) * 65, z = fl.z + Math.cos(yaw) * 65;
 766        if (g.nav.blocked(x, z) || !t.inBounds(x, z, 30)) continue;
 767        const s = this.foliage.at(x, z) + Math.min(5, this.cover.grid.query(x, z, 20, IDS_SCRATCH)) * 0.08 + hash01(op.id, side + 2) * 0.1;
 768        if (s > bs) { bs = s; bestSide = side; }
 769      }
 770      const fy = op.mainYaw + bestSide * 1.15;
 771      op.axisX[1] = fl.x + Math.sin(fy) * (R + 5); op.axisZ[1] = fl.z + Math.cos(fy) * (R + 5);
 772      op.side = bestSide;
 773      if (this.doctrine().pincer) this.tryPincer(op);
 774      // Support by fire: 100–140 m out, line of sight onto the flag, on the far side of the main axis from the flank.
 775      op.hasSbf = false;
 776      for (let a = 0; a < 6 && !op.hasSbf; a++) {
 777        const yaw = op.mainYaw - bestSide * (0.35 + a * 0.12), d = 115 + (a % 2) * 20;
 778        const x = fl.x + Math.sin(yaw) * d, z = fl.z + Math.cos(yaw) * d;
 779        if (g.nav.blocked(x, z) || !t.inBounds(x, z, 30)) continue;
 780        if (terrainLos(t, this.foliage, x, t.height(x, z) + 1.2, z, fl.x, oy, fl.z)) { op.sbfX = x; op.sbfZ = z; op.hasSbf = true; }
 781      }
 782    }
```

- **[GAP]** `planGeometry`: the comment says the fourth approach is "the far side". It is 1.6 rad, which is sideways (92°).

`src/ai/commander.ts:1637-1649`

```ts
1637    /** Pincer: the second attack position on the far side, where troops can get round to it. */
1638    private tryPincer(op: Operation): void {
1639      if (op.type === OpType.SIEGE || op.pincer) return;
1640      const g = this.game, t = g.map.terrain, nav = g.nav as any, fl = g.capture.flags[op.flag];
1641      const ok = (x: number, z: number) => t.inBounds(x, z, 30) && !nav.blocked(x, z) && nav.sameLandmass(x, z, op.stageX, op.stageZ);
1642      for (let k = 0; k < 6; k++) {
1643        const side = k & 1 ? -op.side : op.side, yaw = op.mainYaw + side * (2.5 - (k >> 1) * 0.2), via = op.mainYaw + side * 1.25;
1644        const x = fl.x + Math.sin(yaw) * 95, z = fl.z + Math.cos(yaw) * 95;
1645        if (!ok(x, z) || !ok(fl.x + Math.sin(via) * 150, fl.z + Math.cos(via) * 150)) continue;
1646        op.pincer = true; op.side = side; op.axisX[1] = x; op.axisZ[1] = z;
1647        return;
1648      }
1649    }
```

## 4.3 Staging venue (major operations only)

`src/ai/commander.ts:2277-2312`

```ts
2277    /**
2278     * Staging venue for a major operation: one of our own uncontested
2279     * facilities 150–700 m from the target on our side of it, scored by its
2280     * capacity (bases and large depots organise a force best), the free troops
2281     * already near it, a sensible approach distance, safety, and how many other
2282     * operations already stage there. No such facility: the field assembly area.
2283     */
2284    private pickVenue(op: Operation, time: number): void {
2285      const flags = this.game.capture.flags;
2286      let best = -1, bs = -1e9, bNear = 0, bD = 0;
2287      for (let f = 0; f < this.F; f++) {
2288        const v = flags[f];
2289        if (v.owner !== this.team || f === op.flag || v.contestedBy >= 0 || this.enemyNear[f] > 1) continue;
2290        const d = Math.hypot(v.x - op.tx, v.z - op.tz);
2291        if (d < 150 || d > 700) continue;
2292        const cap = VENUE_CAPACITY[(v as any).kind] || 1.2;
2293        let near = 0;
2294        for (const q of this.squads.squads) if (this.isFree(q) && (q.cx - v.x) ** 2 + (q.cz - v.z) ** 2 < 350 * 350) near += q.alive;
2295        let others = 0;
2296        for (const o of this.ops) if (o.active && o !== op && o.venue === f) others++;
2297        // On our side of the target: the venue should lie roughly along the planned approach.
2298        const yaw = Math.atan2(v.x - op.tx, v.z - op.tz);
2299        const along = Math.cos(yaw - op.mainYaw);
2300        const s = cap * 0.8 + Math.min(12, near) * 0.12 - Math.abs(d - 340) / 200 + along * 0.8 - others * 0.8;
2301        if (s > bs) { bs = s; best = f; bNear = near; bD = d; }
2302      }
2303      if (best < 0) {
2304        op.venue = -1; op.venueX = op.stageX; op.venueZ = op.stageZ;
2305        op.venueWhy = 'the field assembly area (no safe friendly facility within reach)';
2306        return;
2307      }
2308      const v = flags[best];
2309      op.venue = best; op.venueX = v.x; op.venueZ = v.z;
2310      op.venueWhy = `${v.name} (${(v as any).kind || 'site'}, ${bD.toFixed(0)} m from the target, ${bNear} free troops nearby)`;
2311      void time;
2312    }
```

## 4.4 Squads

`src/ai/commander.ts:1575-1627`

```ts
1575    /**
1576     * Assigns eligible squads (see eligible()) nearest to where the operation
1577     * forms up (its venue, else the line of departure; HUNT: the target, AT
1578     * teams first) until `required` strength is reached, then the vehicles it
1579     * needs.
1580     */
1581    private allocate(op: Operation, required: number, time: number): void {
1582      const sq = this.squads.squads;
1583      let have = this.opStrength(op);
1584      const ax = op.major ? (op.venue >= 0 ? op.venueX : op.stageX) : op.tx;
1585      const az = op.major ? (op.venue >= 0 ? op.venueZ : op.stageZ) : op.tz;
1586      // Local operations draw on squads within reach; major ones on squads that can march to the venue in a few minutes.
1587      const reach = op.major ? 900 * 900 : op.type === OpType.HUNT || op.want > 1 ? 600 * 600 : 450 * 450;
1588      while ((have < required || op.nsq < op.want) && op.nsq < MAX_OP_SQUADS) {
1589        // Each eligible squad, nearest first, through Q1–Q5; Q6 moves on to the next squad.
1590        const D = this.delib.begin(this.team + 20, time, 0.5, 0);
1591        for (let i = 0; i < sq.length; i++) {
1592          const q = sq[i];
1593          if (!this.eligible(q, op, time)) continue;
1594          let d = (q.cx - ax) ** 2 + (q.cz - az) ** 2;
1595          if (op.type === OpType.HUNT && !this.hasLauncher(q)) d *= 4;
1596          // Prioritized roles: a squad that brings them counts as up to 35 % closer.
1597          d *= 1 - 0.35 * this.prioFitOf(q, op.kind);
1598          // (already on its way to this flag on its own, on foot or riding: it joins from wherever it is)
1599          if (op.type !== OpType.HUNT && q.objective === this.game.capture.flags[op.flag]) d = Math.min(d, reach * 0.8);
1600          if (d < reach) D.propose(i, -d);
1601        }
1602        let best: SquadBlackboard | null = null;
1603        for (let i = D.next(); i >= 0; i = D.next()) {
1604          const q = sq[i];
1605          const march = Math.hypot(q.cx - ax, q.cz - az) / (q.vehicle >= 0 ? 9 : 3.2);
1606          // Q2: not the last defenders of a flag under threat; Q3: fit to fight (not broken, not pinned down);
1607          // Q4: there in time to matter; Q5: rifles and ammunition (and a launcher to hunt armour).
1608          const r = D.check(true, !(q.garrison >= 0 && this.threatened(q.garrison) && this.garrisonShort(q.garrison, q)),
1609            q.alive >= 2 && q.suppressionAvg < 0.6, march < (op.major ? 420 : 240),
1610            q.ammoAvg > 0.2 && (op.type !== OpType.HUNT || this.hasLauncher(q) || q.alive >= 4));
1611          if (r === 0) { D.choose(i); best = q; break; }
1612        }
1613        if (!best) { D.none(); break; }
1614        // Roles: first squad main effort, second flanks, third supports by fire, the rest reinforce the main effort.
1615        const n = op.nsq;
1616        const task = !op.major && op.want < 2 ? Task.MAIN : n === 1 ? Task.FLANK : n === 2 && op.hasSbf ? Task.SUPPORT : Task.MAIN;
1617        this.addSquad(op, best, task);
1618        have += best.alive;
1619      }
1620      // Main effort and flank go to whichever of the two is nearer to that side.
1621      if (op.nsq > 1 && op.goT < 0 && op.task[0] === Task.MAIN && op.task[1] === Task.FLANK) {
1622        const p = this.squadById(op.squads[0]), q = this.squadById(op.squads[1]);
1623        const d = (s: SquadBlackboard, k: number) => Math.hypot(s.cx - op.axisX[k], s.cz - op.axisZ[k]);
1624        if (d(p, 1) + d(q, 0) + 30 < d(p, 0) + d(q, 1)) { op.squads[0] = q.id; op.squads[1] = p.id; }
1625      }
1626      if (op.nveh === 0 || op.phase <= OpPhase.MOVE_UP) this.commitVehicles(op, time);
1627    }
```

`src/ai/commander.ts:2314-2322`

```ts
2314    /**
2315     * Organic participation: a squad joins an operation only if it is free,
2316     * not fighting, not regrouping after a failed operation, not about to
2317     * finish taking a flag on its own, and not being sent straight back at the
2318     * target it just failed on.
2319     */
2320    private eligible(q: SquadBlackboard, op: Operation, time: number): boolean {
2321      return this.eligibleFor(q, op.flag, op.type === OpType.SIEGE, time);
2322    }
```

`src/ai/commander.ts:2324-2343`

```ts
2324    private eligibleFor(q: SquadBlackboard, f: number, siege: boolean, time: number): boolean {
2325      if (!this.isFree(q) || time < q.recoverUntil || this.inContact(q, time)) return false;
2326      // Purpose gate: a free squad inside the assault ring of the flag it is taking is not pulled off it.
2327      if (!this.squads.mayRetask(q, false, f >= 0 ? this.game.capture.flags[f] : null)) return false;
2328      if (q.lastOpTarget === f && time - q.lastOpEnd < 150 && !siege) return false;
2329      // Riding somewhere already: its transport keeps its destination (which can be this very flag: it joins on the way).
2330      const bound = f >= 0 && q.objective === this.game.capture.flags[f];
2331      if (q.vehicle >= 0 && !bound) return false;
2332      if (bound) return true;
2333      // Finishing its own capture.
2334      const o = q.objective;
2335      if (o && o.owner !== this.team && o !== this.game.capture.flags[f] && (o.x - q.cx) ** 2 + (o.z - q.cz) ** 2 < 60 * 60) return false;
2336      // Closing on another objective of its own (on its way for a while, and getting there): let it finish the
2337      // attempt rather than turn it round, unless that objective lies on the way to this operation's.
2338      if (o && f >= 0 && o.owner !== this.team && o !== this.game.capture.flags[f] && q.order === Order.NONE && time - q.objSince > 20) {
2339        const of = this.game.capture.flags[f], dO = Math.hypot(o.x - q.cx, o.z - q.cz);
2340        if (of && dO < 300 && Math.hypot(of.x - o.x, of.z - o.z) > 150) return false;
2341      }
2342      return true;
2343    }
```

`src/ai/commander.ts:604-607`

```ts
 604    /** Free infantry squads: not in an operation and not garrisoning. */
 605    private isFree(q: SquadBlackboard): boolean {
 606      return q.team === this.team && q.kind === SquadKind.INFANTRY && q.opId < 0 && q.garrison < 0 && q.alive >= 2 && q.order !== Order.AIRLIFT && !(q as any).held && !(q as any).sfName && !(q.reorgUntil > this.game.time);
 607    }
```

`src/ai/commander.ts:2345-2351`

```ts
2345    /** Strength of squads that could join an operation on flag f without breaking the participation rules (within r). */
2346    private availableFor(f: number, r: number, time: number): number {
2347      const fl = this.game.capture.flags[f];
2348      let n = 0;
2349      for (const q of this.squads.squads) if (this.eligibleFor(q, f, false, time) && (q.objective === fl || (q.cx - fl.x) ** 2 + (q.cz - fl.z) ** 2 < r * r)) n += q.alive;
2350      return n;
2351    }
```

`src/ai/commander.ts:1629-1635`

```ts
1629    /** Men of free squads already heading for flag f on their own that `avail` leaves out (they are riding). */
1630    private boundFor(f: number, time: number): number {
1631      const fl = this.game.capture.flags[f];
1632      let n = 0;
1633      for (const q of this.squads.squads) if (q.vehicle >= 0 && q.objective === fl && this.eligibleFor(q, f, false, time)) n += q.alive;
1634      return n;
1635    }
```

`src/ai/commander.ts:2353-2355`

```ts
2353    private inContact(q: SquadBlackboard, time: number): boolean {
2354      return q.contactCentroid(time, 8, _p3) > 0 && (_p3[0] - q.cx) ** 2 + (_p3[1] - q.cz) ** 2 < 220 * 220;
2355    }
```

`src/ai/commander.ts:2474-2482`

```ts
2474    private releasable(q: SquadBlackboard, op: Operation): boolean {
2475      if (q.team !== this.team || q.kind !== SquadKind.INFANTRY || q.opId >= 0 || q.garrison < 0 || q.alive < 2) return false;
2476      const f = q.garrison;
2477      if (this.enemyNear[f] >= 1 || this.adj[f * this.F + op.flag]) return false;
2478      // Keep one squad on every flag: release only where another squad also garrisons.
2479      let others = 0;
2480      for (const o of this.squads.squads) if (o !== q && o.team === this.team && o.garrison === f && o.alive > 0) others++;
2481      return others > 0 || this.ownedCount(this.team) > 6;
2482    }
```

`src/ai/commander.ts:2484-2497`

```ts
2484    /**
2485     * Main effort of a stalemate: garrisons may also be taken from quiet rear flags (no enemy near, no enemy-held flag
2486     * next to them), even a flag's only squad — the rear is safe, the front is where the deadlock has to break.
2487     */
2488    private releasableMain(q: SquadBlackboard): boolean {
2489      if (q.team !== this.team || q.kind !== SquadKind.INFANTRY || q.opId >= 0 || q.garrison < 0 || q.alive < 2) return false;
2490      const f = q.garrison, flags = this.game.capture.flags;
2491      if (flags[f].base) return false;
2492      // A second squad on a flag only lightly watched by the enemy can go; a flag's only squad only from the quiet rear.
2493      if (this.garrisonSurplus(q)) return this.enemyNear[f] < 3;
2494      if (this.enemyNear[f] >= 1) return false;
2495      for (let o = 0; o < this.F; o++) if (this.adj[f * this.F + o] && flags[o].owner === this.enemy) return false;
2496      return true;
2497    }
```

`src/ai/commander.ts:2499-2512`

```ts
2499    /** Frees up to `n` releasable garrison squads nearest to the operation's assembly area. */
2500    private releaseGarrisons(op: Operation, n: number): void {
2501      const main = op.flag === this.focus;
2502      for (let k = 0; k < n; k++) {
2503        let best: SquadBlackboard | null = null, bd = 1e12;
2504        for (const q of this.squads.squads) {
2505          if (!(this.releasable(q, op) || (main && this.releasableMain(q)))) continue;
2506          const d = (q.cx - op.stageX) ** 2 + (q.cz - op.stageZ) ** 2;
2507          if (d < bd) { bd = d; best = q; }
2508        }
2509        if (!best) return;
2510        best.garrison = -1;
2511      }
2512    }
```

A squad with the roles an operation prefers counts as up to 35 % closer:

`src/ai/op-records.ts:104-137`

```ts
 104  /** Prioritized roles per standard type (never special forces — standard operations do not draft them). */
 105  export const STD_PRIO_ROLES: readonly (readonly number[])[] = [
 106    /* CAPTURE   */ [Role.SOLDIER, Role.SHOCK, Role.MEDIC],
 107    /* SIEGE     */ [Role.ENGINEER, Role.SAPPER, Role.MORTAR, Role.SHOCK],
 108    /* ASSAULT   */ [Role.SHOCK, Role.BREACHER, Role.MARKSMAN, Role.MEDIC],
 109    /* FLANKING  */ [Role.SCOUT, Role.SHOCK, Role.MARKSMAN],
 110    /* SURPRISE  */ [Role.SCOUT, Role.SNIPER, Role.SHOCK],
 111    /* DEFENSE   */ [Role.SAPPER, Role.ENGINEER, Role.MARKSMAN, Role.MEDIC],
 112    /* PRESSURE  */ [Role.MARKSMAN, Role.MORTAR, Role.SNIPER],
 113    /* WEAKEN    */ [Role.MORTAR, Role.SCOUT, Role.OPERATOR],
 114    /* BLOCKADE  */ [Role.SAPPER, Role.MARKSMAN, Role.ENGINEER],
 115    /* RESCUE    */ [Role.MEDIC, Role.SHOCK, Role.OPERATOR],
 116  ];
 117  /** Prioritized vehicle archetypes per standard type (types.ts Archetype indices). */
 118  export const STD_PRIO_VEH: readonly (readonly number[])[] = [
 119    /* CAPTURE   */ [4, 3],
 120    /* SIEGE     */ [0, 1, 8, 7],
 121    /* ASSAULT   */ [0, 4, 3],
 122    /* FLANKING  */ [2, 4],
 123    /* SURPRISE  */ [12, 2],
 124    /* DEFENSE   */ [0, 10, 15],
 125    /* PRESSURE  */ [4, 2, 8],
 126    /* WEAKEN    */ [7, 8, 13, 11],
 127    /* BLOCKADE  */ [0, 4],
 128    /* RESCUE    */ [12, 17, 4],
 129  ];
 130
 131  /** Allocation bonus (0..1) of a squad whose members fill the operation's prioritized roles. */
 132  export function prioFit(roles: ArrayLike<number>, n: number, prio: readonly number[]): number {
 133    if (!n || !prio.length) return 0;
 134    let hit = 0;
 135    for (let i = 0; i < n; i++) if (prio.indexOf(roles[i]) >= 0) hit++;
 136    return Math.min(1, hit / Math.max(2, n * 0.5));
 137  }
```

- **[LABEL]** `STD_PRIO_VEH` (preferred vehicles) is only shown in the panel. Vehicles are picked by §4.5 without it.

A free squad may also join by itself:

`src/ai/commander.ts:2985-3004`

```ts
2985    /**
2986     * A free squad that knows of an operation close by which is short of force joins it on its own, as long
2987     * as it is eligible (not fighting, not regrouping, not mounted, not finishing its own capture) and the
2988     * operation has not started its final assault from the far side. One volunteer per operation every 20 s.
2989     */
2990    private volunteer(q: SquadBlackboard, time: number): boolean {
2991      for (const op of this.ops) {
2992        if (!op.active || op.nsq >= MAX_OP_SQUADS || op.phase > OpPhase.EXECUTE || op.purpose !== Purpose.CAPTURE || op.type === OpType.AIR_ASSAULT) continue;
2993        if (time - op.volunteerAt < 20 || this.opStrength(op) >= op.required) continue;
2994        const x = op.phase === OpPhase.ASSEMBLE && op.venue >= 0 ? op.venueX : op.phase <= OpPhase.PREP ? op.stageX : op.tx;
2995        const z = op.phase === OpPhase.ASSEMBLE && op.venue >= 0 ? op.venueZ : op.phase <= OpPhase.PREP ? op.stageZ : op.tz;
2996        if ((q.cx - x) ** 2 + (q.cz - z) ** 2 > 350 * 350 || !this.eligible(q, op, time)) continue;
2997        this.addSquad(op, q, Task.MAIN);
2998        op.volunteerAt = time;
2999        this.stats.volunteers++;
3000        this.log(`${this.flagName(op.flag)} (${OP_NAMES[op.type]}): a squad nearby joined on its own (${this.opStrength(op).toFixed(0)}/${op.required.toFixed(0)})`);
3001        return true;
3002      }
3003      return false;
3004    }
```

## 4.5 Vehicles

`src/ai/commander.ts:2379-2422`

```ts
2379    /**
2380     * Vehicles by need: armour against a real defence or enemy armour, air
2381     * defence when enemy aircraft have been about lately, a supply truck for a
2382     * big deliberate operation. Nothing is committed just because it exists.
2383     */
2384    private commitVehicles(op: Operation, time: number): void {
2385      const est = this.enemyEst[op.flag];
2386      const enemyArmour = this.enemyArmourNear(op.tx, op.tz, 250);
2387      let armour = 0, aa = 0, supply = 0;
2388      const why: string[] = [];
2389      switch (op.type) {
2390        case OpType.ASSAULT: case OpType.SIEGE:
2391          // Every assault gets armour (it suppresses, shields and counts in the circle); more against a real defence.
2392          armour = enemyArmour > 0 ? 2 : est >= 4 ? Math.min(3, Math.ceil(est / 4) + 1) : 1;
2393          if (op.flag === this.focus) armour = Math.max(armour, 2); // the main effort goes in with armour
2394          aa = time - this.lastAirSeen < 120 ? 1 : 0;
2395          supply = op.required >= 14 ? 1 : 0;
2396          break;
2397        // (a secure with no infantry to spare goes with a vehicle: a crewed vehicle takes an empty flag on its own)
2398        case OpType.SECURE: armour = enemyArmour > 0 || est >= 1.5 || this.game.capture.flags[op.flag].owner === this.enemy || op.nsq === 0 ? 1 : 0; break;
2399        case OpType.PRESSURE: armour = op.medium === Medium.REMOTE ? 0 : est >= 6 ? 2 : 1; break;
2400        case OpType.HUNT: armour = enemyArmour > 1 ? 2 : 1; break;
2401      }
2402      const x = op.venue >= 0 ? op.venueX : op.tx, z = op.venue >= 0 ? op.venueZ : op.tz;
2403      const want = [armour, aa, supply];
2404      for (let role = 0; role < 3; role++) {
2405        let have = 0, added = 0;
2406        for (let i = 0; i < op.nveh; i++) if (op.vrole[i] === role) have++;
2407        while (have < want[role] && op.nveh < op.vehicles.length) {
2408          const v = this.freeVehicle(x, z, role, role === VRole.ARMOUR ? 900 : 1200);
2409          if (v < 0) break;
2410          op.vehicles[op.nveh] = v; op.vrole[op.nveh] = role; op.nveh++;
2411          this.vehOp[v] = op.id; this.fireAt[v] = -1e3;
2412          this.stats.vehiclesCommitted++; have++; added++;
2413        }
2414        if (added) why.push(`${added} ${VROLE_NAMES[role]} (${this.game.vehicles.list[op.vehicles[op.nveh - 1]].def.label})`);
2415      }
2416      if (!op.vehNoted && !armour && (op.type === OpType.ASSAULT || op.type === OpType.SECURE) && this.freeArmour(x, z) >= 0) {
2417        this.stats.vehiclesNotNeeded++;
2418        why.push('armour available but not needed (defence too light)');
2419      }
2420      op.vehNoted = true;
2421      if (why.length) this.log(`${this.flagName(op.flag)} (${OP_NAMES[op.type]}) vehicles: ${why.join(', ')}`);
2422    }
```

`src/ai/commander.ts:2366-2377`

```ts
2366    private freeVehicle(x: number, z: number, role: number, r: number): number {
2367      const list = this.game.vehicles.list;
2368      let best = -1, bd = r * r;
2369      for (let i = 0; i < list.length; i++) {
2370        const v = list[i];
2371        if (!v.alive || !v.occupied || v.team !== this.team || this.vehOp[i] >= 0 || !this.fitsRole(this.orch.manifests[i].archetype, role)) continue;
2372        if (!v.driver || v.driver.isPlayer || !v.driver.ai || this.squads.convoyOf[i] >= 0 || this.orch.manifests[i].servicing) continue;
2373        const d = (v.pos.x - x) ** 2 + (v.pos.z - z) ** 2;
2374        if (d < bd) { bd = d; best = i; }
2375      }
2376      return best;
2377    }
```

## 4.6 Fire support

`src/ai/commander.ts:788-796`

```ts
 788    private fireSupport(): boolean {
 789      const list = this.game.vehicles.list;
 790      for (let i = 0; i < list.length; i++) {
 791        const v = list[i], a = this.orch.manifests[i].archetype;
 792        if (!v.alive || !v.occupied || v.team !== this.team) continue;
 793        if (a === Archetype.MLRS || a === Archetype.HOWITZER || a === Archetype.ATTACK_HELI || a === Archetype.STRIKE_JET) return true;
 794      }
 795      return false;
 796    }
```

`src/ai/commander.ts:1557-1573`

```ts
1557    /** Prep fires: artillery fire missions and a CAS request on the objective, attack run along the main axis. */
1558    private callFires(op: Operation, time: number): void {
1559      if (time < op.nextFireCall) return;
1560      op.nextFireCall = time + 7;
1561      const fl = this.game.capture.flags[op.flag];
1562      let x = fl.x, y = fl.y, z = fl.z;
1563      if (op.type === OpType.SIEGE && op.hq >= 0) {
1564        // Shell the targeted HQ itself; danger close is checked against our squads near it.
1565        const b = (this.game.map as any).buildings[op.hq];
1566        x = b.x; z = b.z; y = b.y + 2;
1567        for (const q of this.squads.squads) if (q.team === this.team && q.alive > 0 && (q.cx - x) ** 2 + (q.cz - z) ** 2 < 45 * 45) return;
1568      } else if (fl.count[this.team] > 0) return; // never on our own people: skip if friendlies are already on the flag
1569      op.prepCalls++;
1570      this.radio.publish(RadioType.FIRE_MISSION, this.team, -1, -1, x, y, z, -1, 3, time, 0, false);
1571      const m = this.radio.publish(RadioType.CAS_REQUEST, this.team, -1, -1, x, y, z, -1, 3, time, 0, false);
1572      if (m) { m.vx = -Math.sin(op.mainYaw); m.vz = -Math.cos(op.mainYaw); }
1573    }
```

## 4.7 Record, time window, style

`src/ai/commander.ts:3539-3562`

```ts
3539    /** The record fields an operation is planned with (name, importance, window, medium, style, fallback, population). */
3540    private initRecord(op: Operation, type: number, f: number, time: number): void {
3541      const flags = this.game.capture.flags as any[], fl = flags[f], env = (this.game as any).environment;
3542      op.name = codename(this.team, 0, op.id);
3543      let maxV = 1e-3;
3544      for (let i = 0; i < this.F; i++) maxV = Math.max(maxV, this.value[i]);
3545      op.importance = clamp(0.3 + 0.45 * this.value[f] / maxV + (this.threatened(f) ? 0.15 : 0) + (op.kind === OpKind.RESCUE ? 0.15 : 0) + (op.major ? 0.08 : 0), 0, 1);
3546      op.slot = env ? timeSlotOf(env.timeOfDay) : 2; op.weather = env ? weatherOf(env.weather) : 2;
3547      op.waitSlot = -1; op.opStatus = OpStatus.STARTING;
3548      // A strongly held objective with nothing urgent: wait for the dark if it is close (a surprise attack).
3549      if (type === OpType.SECURE || type === OpType.ASSAULT || type === OpType.AIR_ASSAULT) {
3550        const w = stealthWindow(op.slot, op.weather, this.enemyEst[f], this.urgency(), op.kind);
3551        if (w >= 0) { op.waitSlot = w; op.slot = w; op.kind = OpKind.SURPRISE_ATTACK; op.opStatus = OpStatus.STANDBY; this.stats.standbyWindows++; }
3552      }
3553      // Distance the force travels: from its staging point (or our nearest flag) to the objective.
3554      let sx = op.venue >= 0 ? op.venueX : op.stageX, sz = op.venue >= 0 ? op.venueZ : op.stageZ;
3555      if (!op.major) { let bd = 1e12; for (const g of flags) if (g.owner === this.team) { const d = (g.x - fl.x) ** 2 + (g.z - fl.z) ** 2; if (d < bd && d > 1) { bd = d; sx = g.x; sz = g.z; } } }
3556      op.dist = Math.hypot(sx - op.tx, sz - op.tz);
3557      op.style = stdStyle(type, op.kind, this.urgency());
3558      op.fallbackPlan = stdFallback(type, op.kind);
3559      op.plannedPop = Math.max(1, Math.round(op.required));
3560      op.area = fl ? (fl.base ? `${fl.name} (base)` : type === OpType.SIEGE ? `${fl.name} HQ sector` : fl.name) : 'specific spot';
3561      void time;
3562    }
```

`src/ai/op-records.ts:22-102`

```ts
  22  /** Dark periods (stealth windows): DUSK, NIGHT, MIDNIGHT. */
  23  export function darkSlot(slot: number): boolean { return slot >= 4; }
  24  /** EnvironmentState.timeOfDay key → slot index. */
  25  export function timeSlotOf(key: string): number { const i = TIME_SLOT_NAMES.indexOf(key); return i < 0 ? 2 : i; }
  26  /** EnvironmentState.weather key → RAIN / FOGGY / CLEAR (overcast counts as clear). */
  27  export function weatherOf(key: string): number { return key === 'LIGHT_RAIN' || key === 'HEAVY_STORM' ? 0 : key === 'COASTAL_FOG' ? 1 : 2; }
  28
  29  export const Medium = { LONG: 0, MODERATE: 1, SHORT: 2 } as const;
  30  export const MEDIUM_NAMES = ['long-distance', 'moderate-distance', 'short-distance'];
  31  /** Operating medium from the distance the force travels to the area (staging / home → objective). */
  32  export function mediumOf(dist: number): number { return dist > 1100 ? Medium.LONG : dist > 450 ? Medium.MODERATE : Medium.SHORT; }
  33
  34  export const Style = { STEALTH: 0, DIRECT: 1, RUSH: 2, INDIRECT: 3, CAREFUL: 4 } as const;
  35  export const STYLE_NAMES = ['STEALTH', 'DIRECT', 'RUSH', 'INDIRECT', 'CAREFUL'];
  36
  37  export const Behavior = { MULTI_ANGLE: 0, SINGLE_ANGLE: 1, WAVES: 2, NONE: 3 } as const;
  38  export const BEHAVIOR_NAMES = ['Multi-angle', 'Single angle', 'Waves', 'None'];
  39
  40  /** Standard transportation. */
  41  export const Transport = { CONVOY: 0, AIR: 1, HYBRID: 2, FOOT: 3, NAVAL: 4, NONE: 5 } as const;
  42  export const TRANSPORT_NAMES = ['Convoy', 'Air', 'Hybrid', 'Foot', 'Naval', 'None'];
  43  /** Special-operation transportation. */
  44  export const SfTransport = { ADV_GROUND: 0, ADV_AIR: 1, NAVAL: 2, FOOT: 3, NONE: 4 } as const;
  45  export const SF_TRANSPORT_NAMES = ['Advanced Ground Insertion', 'Advanced Air Insertion', 'Naval', 'Foot', 'None'];
  46  /** Logistic transportation. */
  47  export const LogTransport = { CONVOY: 0, AIR_DROP: 1, NAVAL: 2 } as const;
  48  export const LOG_TRANSPORT_NAMES = ['Convoy', 'Air Drop', 'Naval'];
  49
  50  /** Supporting factors (bit mask; 0 = None). */
  51  export const Sup = { ARTILLERY: 1, AIR: 2, RESERVES: 4, EXTRACTION: 8, ANTI_AIR: 16 } as const;
  52  export const SUP_NAMES = ['Artillery', 'Air Support', 'Reinforcement Reserves', "Extraction Standby's", 'Anti-Air'];
  53  export function supportNames(mask: number): string[] {
  54    const out: string[] = [];
  55    for (let i = 0; i < SUP_NAMES.length; i++) if (mask & (1 << i)) out.push(SUP_NAMES[i]);
  56    return out.length ? out : ['None'];
  57  }
  58
  59  export const Fallback = { RETREAT: 0, EXTRACTION: 1, CHANGE: 2, ADAPT: 3, NONE: 4 } as const;
  60  export const FALLBACK_NAMES = ['Retreat', 'Extraction', 'Change', 'Adapt', 'None'];
  61
  62  // ---------------------------------------------------------------- standard operations
  63
  64  /** Standard operation type names (operations.ts OpKind order). */
  65  export const STD_TYPE_NAMES = ['CAPTURE', 'SIEGE', 'ASSAULT', 'FLANKING', 'SURPRISE ATTACK', 'DEFENSE', 'PRESSURE', 'WEAKEN', 'BLOCKADE', 'RESCUE'];
  66
  67  /**
  68   * Execution style of a standard operation. @param method commander OpType (0 SECURE … 7 DEFEND)
  69   * @param kind OpKind @param urgency the commander's urgency (> 1.4: behind and losing ground)
  70   */
  71  export function stdStyle(method: number, kind: number, urgency: number): number {
  72    if (kind === OpKind.SURPRISE_ATTACK) return Style.STEALTH;
  73    if (method === 5 || method === 6 || kind === OpKind.WEAKEN || (method === 2 && kind === OpKind.PRESSURE)) return Style.INDIRECT;
  74    if (urgency > 1.4 || kind === OpKind.RESCUE) return Style.RUSH;
  75    return Style.DIRECT;
  76  }
  77
  78  /** Behaviour of execution: flanking positions → multi-angle; sieges and reinforced pushes → waves; fires → none. */
  79  export function stdBehavior(method: number, kind: number, hasFlankAxis: boolean, squads: number): number {
  80    if (method === 5 || method === 6 || method === 7) return Behavior.NONE;
  81    if (kind === OpKind.SIEGE || kind === OpKind.BLOCKADE) return Behavior.WAVES;
  82    if (hasFlankAxis && squads >= 2) return Behavior.MULTI_ANGLE;
  83    return squads >= 4 ? Behavior.WAVES : Behavior.SINGLE_ANGLE;
  84  }
  85
  86  /** Transportation from what is actually carrying the force (air assault helicopter, squads riding vehicles). */
  87  export function stdTransport(method: number, air: boolean, riding: number, squads: number): number {
  88    if (method === 5) return Transport.NONE;
  89    if (air && riding > 0) return Transport.HYBRID;
  90    if (air || method === 3) return Transport.AIR;
  91    if (riding > 0) return riding >= Math.max(1, squads) ? Transport.CONVOY : Transport.HYBRID;
  92    return Transport.FOOT;
  93  }
  94
  95  /** Planned fallback: Extraction for air assaults and pocket reliefs, Adapt for sieges, Change for fires, else Retreat. */
  96  export function stdFallback(method: number, kind: number): number {
  97    if (method === 3 || kind === OpKind.RESCUE) return Fallback.EXTRACTION;
  98    if (kind === OpKind.SIEGE || kind === OpKind.BLOCKADE) return Fallback.ADAPT;
  99    if (method === 5 || method === 6 || kind === OpKind.WEAKEN) return Fallback.CHANGE;
 100    if (kind === OpKind.DEFENSE) return Fallback.NONE;
 101    return Fallback.RETREAT;
 102  }
```

`src/ai/op-records.ts:139-150`

```ts
 139  /**
 140   * Stealth window: a strongly held objective, nothing urgent, daylight now and a dark period (DUSK / NIGHT /
 141   * MIDNIGHT) within two periods → the operation stands by for it. @returns the slot to wait for, or -1
 142   */
 143  export function stealthWindow(slot: number, weather: number, enemyEst: number, urgency: number, kind: number): number {
 144    if (kind === OpKind.DEFENSE || kind === OpKind.RESCUE || kind === OpKind.WEAKEN || kind === OpKind.PRESSURE) return -1;
 145    if (urgency > 1.05 || enemyEst < 4 || darkSlot(slot) || weather !== 2) return -1;
 146    for (let k = 1; k <= 2; k++) { const s = (slot + k) % 7; if (darkSlot(s)) return s; }
 147    return -1;
 148  }
 149
 150  // ---------------------------------------------------------------- special operations
```

- **[LABEL]** Style, behaviour, transport, fallback plan and importance are display only. `prioFit` (§4.4) and `stealthWindow` are the only parts of the record that change what happens.
- **[DEAD]** `Transport.NAVAL` is never set for a standard operation.
- An operation waiting for its window (`waitSlot`) takes no squads. It starts at the window, at any dark slot, in any weather but clear, or after 150 s.


---

# 5. Phases

| `OpPhase` | Who starts there |
|---|---|
| ASSEMBLE | `ASSAULT`, `SIEGE` |
| MOVE_UP | after assembly |
| PREP | after moving up, if there is fire support and the medium is not on-site |
| EXECUTE | `SECURE`, `AIR_ASSAULT`, `DEFEND`, `PRESSURE`, `STRIKE`, `HUNT` start here |
| CONSOLIDATE | the flag is ours |
| DONE, FAILED, CANCELLED | closed |

The whole step, from the stall rule to consolidation:

`src/ai/commander.ts:798-1026`

```ts
 798    /**
 799     * Monitors every operation: assembly at the venue (readiness), moving up to
 800     * the line of departure, prep fires, execution, consolidation; periodic
 801     * re-justification; completion, adaptation, cancellation or failure.
 802     */
 803    private updateOps(time: number): void {
 804      const flags = this.game.capture.flags;
 805      for (const op of this.ops) {
 806        if (!op.active) continue;
 807        // Standing by for its window (a stealth attack waiting for dusk / night / fog): nothing moves yet.
 808        if (op.waitSlot >= 0) {
 809          const env = (this.game as any).environment, slot = env ? timeSlotOf(env.timeOfDay) : op.waitSlot, w = env ? weatherOf(env.weather) : 2;
 810          // (a window is worth waiting for two and a half minutes at most; then it goes as it is)
 811          const late = time - op.start > 150;
 812          if (slot === op.waitSlot || darkSlot(slot) || w !== 2 || late) {
 813            op.waitSlot = -1; op.slot = slot; op.weather = w; op.opStatus = OpStatus.STARTING; op.progressAt = time; op.deadline = time + 60; op.reviewAt = time + 30;
 814            this.note(`${op.name}: ${late ? 'stopped waiting for its window' : `window reached (${TIME_SLOT_NAMES[slot]}, ${WEATHER_NAMES[w]})`} — starting`);
 815          } else {
 816            op.opStatus = OpStatus.STANDBY; op.progressAt = time; op.deadline = time + 60; op.reviewAt = time + 30;
 817            op.pct[StdPhase.PLANNING] = Math.max(op.pct[StdPhase.PLANNING], 0.5);
 818            continue;
 819          }
 820        }
 821        op.opStatus = op.std <= StdPhase.LOCATING ? OpStatus.STARTING : OpStatus.ONGOING;
 822        // Conditions, not a clock: the "deadline" is only when the operation is next asked whether it is still
 823        // getting anywhere. Ground gained, squads closing in, forming up or the enemy losing men at the objective
 824        // keep it going another minute; an operation that has stalled for 75 s ends.
 825        if (time > op.deadline) {
 826          const lost = this.enemyLoss[op.flag] - op.killMark;
 827          if (lost > op.lossSeen) { op.lossSeen = lost; op.progressAt = time; }
 828          // Taken and being dug in: that is a success however slowly the last men get into cover (it used to be written
 829          // off as a stalled attack a minute and a half after the flag had fallen, with the cooldown of a failure).
 830          if (op.phase === OpPhase.CONSOLIDATE && op.type !== OpType.SIEGE && flags[op.flag].owner === this.team) { this.close(op, OpPhase.DONE, `${flags[op.flag].name} taken and held`); continue; }
 831          const stalled = time - op.progressAt;
 832          if (stalled < (op.flag === this.focus ? 120 : 75)) { op.deadline = time + 60; this.stats.extended++; }
 833          else if (op.flag === this.focus && !(op as any).reinforced && op.purpose === Purpose.CAPTURE) {
 834            // The main effort is held up: reinforce it once (spare garrisons and free squads) instead of giving up.
 835            (op as any).reinforced = true; op.required += 6; this.releaseGarrisons(op, 3); this.allocate(op, op.required, time); this.commitVehicles(op, time);
 836            op.progressAt = time; op.deadline = time + 60; this.stats.reinforcements++;
 837            this.note(`${op.name}: main effort held up at ${flags[op.flag].name} — reinforcing`);
 838          }
 839          else {
 840            const why = `stalled: no progress for ${stalled.toFixed(0)} s (${(time - op.start).toFixed(0)} s in)`;
 841            if (op.purpose === Purpose.CAPTURE) this.close(op, OpPhase.FAILED, this.learn(op, time, why));
 842            else this.close(op, OpPhase.DONE, why);
 843            continue;
 844          }
 845        }
 846        if (op.type === OpType.STRIKE || op.type === OpType.HUNT) { this.updateWeaken(op, time); continue; }
 847        if (op.type === OpType.PRESSURE) { op.std = StdPhase.EXECUTING; this.updatePressure(op, time); continue; }
 848        if (op.type === OpType.DEFEND) { this.updateDefend(op, time); continue; }
 849        const fl = flags[op.flag];
 850        // Milestone 4 fallbacks, from the ground truth: encircled → Extracting; broken → Retreating.
 851        if (op.phase >= OpPhase.MOVE_UP && op.phase <= OpPhase.EXECUTE && this.checkFallback(op, time)) continue;
 852        if (op.phase <= OpPhase.MOVE_UP) this.enrollPlayer(op, time);
 853        if (time > op.reviewAt) { op.reviewAt = time + 30; if (this.review(op, time)) continue; }
 854        // Fill a deficit while forming up: free squads nearby, and (major operations) garrisons from safe rear flags.
 855        if ((op.phase <= OpPhase.MOVE_UP || (op.want > 1 && op.goT < 0 && op.phase === OpPhase.EXECUTE)) && (this.opStrength(op) < op.required || op.nsq < op.want)) {
 856          if (op.major || op.flag === this.focus) this.releaseGarrisons(op, op.type === OpType.SIEGE || op.flag === this.focus ? 2 : 1);
 857          this.allocate(op, op.required, time);
 858        }
 859        const strength = this.opStrength(op);
 860        switch (op.phase) {
 861          case OpPhase.ASSEMBLE: {
 862            if (fl.owner === this.team && op.type !== OpType.SIEGE) { this.close(op, OpPhase.DONE, `${fl.name} already ours`); break; }
 863            if (op.type === OpType.SIEGE && (!this.enemyExposed() || !this.siegeTarget(op))) { this.siegeLifted(op, time); break; }
 864            // Physical assembly at the staging venue (or, with no friendly facility in reach, the field assembly area).
 865            const atVenue = op.venue >= 0;
 866            const gx = atVenue ? op.venueX : op.stageX, gz = atVenue ? op.venueZ : op.stageZ;
 867            const present = this.presentAt(op, gx, gz, atVenue ? 70 : 45);
 868            const ready = Math.min(1, present / Math.max(1, op.required));
 869            if (ready > op.readiness + 0.05) op.progressAt = time; // forming up is progress
 870            this.closingIn(op, gx, gz, time); // and so is the march there (a kilometre takes longer than the 90 s to the first check)
 871            op.readiness = ready;
 872            op.progressPct = 0.2 * op.readiness;
 873            op.std = StdPhase.ASSEMBLING;
 874            op.pct[StdPhase.PLANNING] = Math.min(1, strength / Math.max(1, op.required * 0.8));
 875            op.pct[StdPhase.ASSEMBLING] = assemblingPct(present, Math.max(strength, 1));
 876            const waited = time - op.phaseTime;
 877            // Allow for the march (≈ 4 m/s for the furthest squad, which can be a kilometre away on this island),
 878            // extended while reinforcements are still on their way, never beyond seven minutes.
 879            op.marchLimit = Math.max(op.marchLimit || 120 + this.marchTime(op, gx, gz), Math.min(waited + this.marchTime(op, gx, gz) + 40, 420));
 880            const limit = op.marchLimit;
 881            if (strength > 0 && (assembled(op.pct[StdPhase.ASSEMBLING], this.urgency() - 1, this.threatened(op.venue >= 0 ? op.venue : op.flag)) && strength >= op.required * 0.8 ||
 882              (waited > limit * 0.6 && present >= strength * 0.45 && present >= op.required * 0.6))) {
 883              op.strengthAtStart = strength;
 884              if (atVenue) {
 885                let n = 0;
 886                for (let i = 0; i < op.nsq; i++) {
 887                  const q = this.squadById(op.squads[i]);
 888                  if (q.dismounted > 0 && (q.cx - gx) ** 2 + (q.cz - gz) ** 2 < 70 * 70) { q.stagedFor = op.id; n++; }
 889                }
 890                op.staged = n; this.stats.staged += n; this.stats.formed++; this.stats.formTime += waited;
 891                // The squads that formed up together for it coalesce into a battalion (if they have not already).
 892                const bm = (this.game as any).ai && (this.game as any).ai.battalions;
 893                if (bm && op.nsq >= 2) { const ids: number[] = []; for (let i = 0; i < op.nsq; i++) ids.push(op.squads[i]); op.battalion = bm.draft(this.team, ids, `${OP_KIND_NAMES[op.kind]} on ${fl.name}`); }
 894                op.phase = OpPhase.MOVE_UP; op.phaseTime = time; op.remain = 1e9;
 895                this.note(`${fl.name}: force formed at ${this.flagName(op.venue)} (${strength.toFixed(0)} vs ~${this.enemyEst[op.flag].toFixed(0)}, ${n} squads staged), moving up to the line of departure`);
 896              } else this.beginAttack(op, time, strength);
 897            } else if (waited > limit) {
 898              const why = this.learn(op, time, `could not concentrate (${strength.toFixed(0)}/${op.required.toFixed(0)}, ${present.toFixed(0)} at the venue after ${waited.toFixed(0)} s)`);
 899              this.close(op, OpPhase.CANCELLED, why);
 900            }
 901            break;
 902          }
 903          case OpPhase.MOVE_UP: {
 904            if (fl.owner === this.team && op.type !== OpType.SIEGE) { this.close(op, OpPhase.DONE, `${fl.name} already ours`); break; }
 905            if (op.type === OpType.SIEGE && (!this.enemyExposed() || !this.siegeTarget(op))) { this.siegeLifted(op, time); break; }
 906            const present = this.presentAt(op, op.stageX, op.stageZ, 50);
 907            op.progressPct = 0.3;
 908            op.std = StdPhase.LOCATING;
 909            this.closingIn(op, op.stageX, op.stageZ, time);
 910            const total = Math.hypot(op.venueX - op.stageX, op.venueZ - op.stageZ), near = this.closestTo(op, op.stageX, op.stageZ);
 911            op.pct[StdPhase.ASSEMBLING] = 1;
 912            op.pct[StdPhase.LOCATING] = locatingPct(Math.max(0, total - near), total, this.objectiveConfidence(op));
 913            // Replanning: ambushed on the main axis while moving up (a quarter of the force lost) → switch to the flank axis.
 914            const lostUp = this.myLoss[op.flag] - op.lossMark;
 915            if (op.replanned < 2 && op.strengthAtStart > 0 && lostUp > op.strengthAtStart * 0.25 && op.axisX[1] !== 0) { this.replan(op, time, 'ambushed on the main axis'); break; }
 916            const limit = 90 + total / 3;
 917            if ((present >= strength * 0.6 && op.pct[StdPhase.LOCATING] >= 0.9) || time - op.phaseTime > limit) this.beginAttack(op, time, strength);
 918            break;
 919          }
 920          case OpPhase.PREP:
 921            if (op.type === OpType.SIEGE && (!this.enemyExposed() || !this.siegeTarget(op))) { this.siegeLifted(op, time); break; }
 922            op.progressPct = 0.4;
 923            op.std = StdPhase.FIGHT_PLANNING;
 924            this.callFires(op, time);
 925            {
 926              // Fight Planning %: sub-positions occupied, preparatory fire registered on the objective (or none to wait
 927              // for), recon confidence; a JOINT partner holds us at 95 % until it is ready too.
 928              const partner = op.joint >= 0 ? this.ops.find((o) => o.active && o.id === op.joint) : undefined;
 929              const hold = !!partner && partner.pct[StdPhase.FIGHT_PLANNING] < 0.95 && partner.phase <= OpPhase.PREP;
 930              const registered = op.prepHits >= 3 || !this.fireSupport() || op.prepCalls >= 4;
 931              op.pct[StdPhase.FIGHT_PLANNING] = fightPlanningPct(this.inPosition(op), registered, this.objectiveConfidence(op), hold);
 932              if (op.pct[StdPhase.FIGHT_PLANNING] >= 0.95 && !hold) this.execute(op, time);
 933              else if (op.pct[StdPhase.FIGHT_PLANNING] >= 0.95 && hold && time - op.phaseTime > 120) { this.log(`${fl.name}: JOINT partner still not ready — going alone`); op.joint = -1; this.execute(op, time); }
 934            }
 935            break;
 936          case OpPhase.EXECUTE: {
 937            if (op.type === OpType.SIEGE) { this.updateSiege(op, time, strength); break; }
 938            if (fl.owner === this.team) {
 939              op.phase = OpPhase.CONSOLIDATE; op.phaseTime = time;
 940              this.note(`${fl.name} taken; consolidating and digging in`);
 941              break;
 942            }
 943            // Keep the defenders under fire until our assault troops are close (danger-close checks protect them too).
 944            if (op.type === OpType.ASSAULT && this.closestSquad(op) > 75) this.callFires(op, time);
 945            // Progress: capture moving our way, owning the circle, or the assault force closing in.
 946            const p = this.progress(op.flag);
 947            op.progressPct = 0.5 + 0.45 * Math.max(0, p);
 948            op.std = StdPhase.EXECUTING; op.pct[StdPhase.FIGHT_PLANNING] = 1;
 949            op.pct[StdPhase.EXECUTING] = Math.max(op.pct[StdPhase.EXECUTING], Math.max(0, p) * 0.7 + Math.min(0.3, 0.3 * (this.enemyLoss[op.flag] - op.killMark) / Math.max(1, op.enemyAtStart)));
 950            if (p > op.bestV + 0.04 || fl.count[this.team] > fl.count[this.enemy]) { op.progressAt = time; op.bestV = Math.max(op.bestV, p); }
 951            // An air assault is judged from the moment its troops are on the ground.
 952            if (op.type === OpType.AIR_ASSAULT && !op.airDone) {
 953              // The lift fell through (the aircraft gave the job up, was lost, or the squad never got aboard): the
 954              // operation ends instead of holding the squad.
 955              const hv = op.heli >= 0 ? this.game.vehicles.list[op.heli] : null;
 956              const aq = op.airSquad >= 0 ? this.squadById(op.airSquad) : null;
 957              const pending = op.heli >= 0 && aq ? this.orch.insertionPending(op.heli, aq.id) : false;
 958              // Counted man by man over every squad of the lift: those left behind at the pad drag a squad's centre far
 959              // from the drop zone, and an assault with men on the ground there was closed a second after landing.
 960              let up = false, down = 0;
 961              for (let i = 0; i < op.nsq; i++) if (op.task[i] === Task.AIR) { const q = this.squadById(op.squads[i]); up = up || this.squadAboard(q); down += this.menNear(q, op.dropX, op.dropZ, 300); }
 962              if (!aq || ((!hv || !hv.alive || !pending) && !up && down === 0)) { this.close(op, OpPhase.CANCELLED, 'the air lift fell through'); break; }
 963              if (pending) this.fillLift(op, time);
 964              op.progressAt = time; op.phaseTime = time; break;
 965            }
 966            const near = this.closestSquad(op);
 967            if (near < op.minDist - 8) { op.minDist = near; op.progressAt = time; op.midReviewed = false; }
 968            const lost = this.myLoss[op.flag] - op.lossMark;
 969            const stalled = time - op.progressAt;
 970            const inf = this.infantryStrength(op);
 971            // Mid-assault review after 40 s without progress: with enough force on hand it is not the plan that fails
 972            // but the push, so more fire and the nearest free squad go in; clearly outnumbered, pull back now
 973            // rather than wait out the stall and lose more.
 974            if (stalled > 40 && !op.midReviewed && op.type !== OpType.AIR_ASSAULT) {
 975              op.midReviewed = true;
 976              const est = this.enemyEst[op.flag];
 977              if (inf >= est * 1.3) {
 978                this.callFires(op, time);
 979                let best: SquadBlackboard | null = null, bd = 450 * 450;
 980                for (const q of this.squads.squads) {
 981                  if (!this.isFree(q) || q.defensive || time < q.recoverUntil) continue;
 982                  const d = (q.cx - op.tx) ** 2 + (q.cz - op.tz) ** 2;
 983                  if (d < bd) { bd = d; best = q; }
 984                }
 985                if (best && this.addSquad(op, best, Task.MAIN)) { best.assignWhy = `sent to reinforce the stalled attack on ${fl.name}`; this.stats.midReinforced++; }
 986                this.stats.midReviews++;
 987                this.log(`${fl.name} (${OP_NAMES[op.type]}): no progress for ${stalled.toFixed(0)} s with ${inf.toFixed(0)} vs ~${est.toFixed(0)}: kept, more fire${best ? ' and another squad' : ''}`);
 988              } else if (inf < est * 0.8 && lost > 2 && op.type === OpType.ASSAULT && !op.pivoted && this.fireSupport()) {
 989                // Replanning by pivot: too hard to take by storm — isolate and shell it (BLOCKADE) instead of walking away.
 990                op.pivoted = true; op.type = OpType.PRESSURE; op.kind = OpKind.BLOCKADE; op.std = StdPhase.REPLANNING; op.pct[StdPhase.REPLANNING] = 1;
 991                op.enemyAtStart = est; op.killMark = this.enemyLoss[op.flag]; op.deadline = Math.max(op.deadline, time + 150);
 992                for (let i = 0; i < op.nsq; i++) { const q = this.squadById(op.squads[i]); if (q.opId === op.id) this.setOrder(q, Order.SUPPORT, op.sbfX || q.cx, op.sbfZ || q.cz, 25, op.mainYaw); }
 993                this.note(`${fl.name}: assault stalled (${inf.toFixed(0)} vs ~${est.toFixed(0)}) — REPLANNING: pivot to BLOCKADE (isolate and shell)`);
 994                break;
 995              } else if (inf < est * 0.8 && lost > 2) {
 996                this.stats.cancelledEarly++;
 997                const why = this.learn(op, time, `outnumbered after ${stalled.toFixed(0)} s without progress (${inf.toFixed(0)} vs ~${est.toFixed(0)}, lost ~${lost.toFixed(0)}): pulled back early`);
 998                this.close(op, OpPhase.CANCELLED, why);
 999                break;
1000              } else this.stats.midReviews++;
1001            }
1002            const engagedLong = near < 130 ? 80 : 150;
1003            if ((lost > Math.max(6, op.strengthAtStart * 0.7) && stalled > 40) || stalled > engagedLong ||
1004              (inf < 3 && time - op.phaseTime > 45)) {
1005              const why = this.learn(op, time, `stalled ${stalled.toFixed(0)} s, lost ~${lost.toFixed(0)}, closest squad ${near < 1e8 ? near.toFixed(0) + ' m' : 'none'} from the flag, defenders ~${this.enemyEst[op.flag].toFixed(0)} (planned for ~${op.enemyAtStart.toFixed(0)})`);
1006              this.close(op, OpPhase.FAILED, why);
1007            }
1008            break;
1009          }
1010          case OpPhase.CONSOLIDATE: {
1011            op.progressPct = 0.95;
1012            op.std = StdPhase.CONSOLIDATING; op.pct[StdPhase.EXECUTING] = 1;
1013            if (fl.owner !== this.team && fl.contestedBy === this.enemy) { op.phase = OpPhase.EXECUTE; op.phaseTime = time; op.progressAt = time; break; }
1014            // Consolidation: survivors in cover / in the circle facing the threat, nobody of theirs close; then
1015            // LOG-ENG is asked for combat resupply and the MEDEVAC shuttle, and the commander contemplates.
1016            op.pct[StdPhase.CONSOLIDATING] = consolidatingPct(this.inCoverAt(op), this.enemyNear[op.flag]);
1017            if (!op.consolidationRequested && op.pct[StdPhase.CONSOLIDATING] > 0.5) {
1018              op.consolidationRequested = true;
1019              this.radio.publish(RadioType.LOGISTICS_REQUEST, this.team, -1, -1, fl.x, fl.y, fl.z, -1, 2, time, 0, false);
1020            }
1021            if (op.pct[StdPhase.CONSOLIDATING] >= 0.95) this.contemplate(op, time);
1022            break;
1023          }
1024        }
1025      }
1026    }
```

## 5.1 Stall rule

- First check 90 s after opening, then every 60 s.
- Less than 75 s without progress (120 on the main effort): another 60 s.
- The main effort of a capture is reinforced once instead: required + 6, up to 3 garrisons released, squads and vehicles allocated again.
- Else: `CAPTURE` purpose fails with an analysis (§7.2); the others close as done.

## 5.2 Assembly

`src/ai/operations.ts:46-50`

```ts
  46  /** Assembling %: the fraction of assigned combat power physically inside the staging perimeter. */
  47  export function assemblingPct(present: number, assigned: number): number { return assigned <= 0 ? 0 : Math.min(1, present / assigned); }
  48
  49  /** Ready to leave the assembly area: everyone (95 %), or 80 % when urgency is high or a counter-attack threatens. */
  50  export function assembled(pct: number, urgency: number, counterAttack: boolean): boolean { return pct >= 0.95 || (pct >= 0.8 && (urgency > 0.75 || counterAttack)); }
```

| Rule | Value |
|---|---|
| Present | within 70 of a venue, 45 of a field area |
| Go | assembled (95 %, or 80 % if urgency > 0.75) with 0.8 of the required strength; or after 0.6 of the limit with 45 % present and 0.6 of required |
| Limit | 120 s plus the march (walking or riding), at most 420 s |
| Not enough at the limit | cancelled |

`src/ai/commander.ts:1478-1487`

```ts
1478    /** Seconds the furthest squad of an operation needs to walk to the assembly area (capped). */
1479    private marchTime(op: Operation, x = op.stageX, z = op.stageZ): number {
1480      let far = 0;
1481      for (let i = 0; i < op.nsq; i++) {
1482        if (op.task[i] === Task.AIR) continue;
1483        const q = this.squadById(op.squads[i]);
1484        far = Math.max(far, Math.hypot(q.cx - x, q.cz - z));
1485      }
1486      return Math.min(280, far / 4);
1487    }
```

`src/ai/commander.ts:1514-1527`

```ts
1514    private presentAt(op: Operation, x: number, z: number, r: number): number {
1515      let n = 0;
1516      for (let i = 0; i < op.nsq; i++) {
1517        const q = this.squadById(op.squads[i]);
1518        if (op.task[i] === Task.AIR) { n += q.alive; continue; }
1519        if (q.dismounted > 0 && (q.cx - x) ** 2 + (q.cz - z) ** 2 < r * r) n += q.alive;
1520      }
1521      for (let i = 0; i < op.nveh; i++) {
1522        const v = this.game.vehicles.list[op.vehicles[i]];
1523        // Armour counts once it is actually in its firing position near the assembly area.
1524        if (v.alive && v.occupied && (v.pos.x - x) ** 2 + (v.pos.z - z) ** 2 < 180 * 180) n += VEH_W[this.orch.manifests[op.vehicles[i]].archetype];
1525      }
1526      return n;
1527    }
```

`src/ai/commander.ts:1529-1534`

```ts
1529    /** Its squads are on average 10 m nearer to (x, z) than they have been: that is progress. */
1530    private closingIn(op: Operation, x: number, z: number, time: number): void {
1531      let n = 0, rem = 0;
1532      for (let i = 0; i < op.nsq; i++) { const q = this.squadById(op.squads[i]); if (q.opId === op.id && q.alive > 0 && op.task[i] !== Task.AIR) { n++; rem += Math.hypot(q.cx - x, q.cz - z); } }
1533      if (n && rem / n < op.remain - 10) { op.remain = rem / n; op.progressAt = time; }
1534    }
```

## 5.3 Moving up, locating

`src/ai/operations.ts:52-56`

```ts
  52  /** Locating %: distance covered toward the line of departure, and recon confidence on the objective (≥ 0.55). */
  53  export function locatingPct(covered: number, total: number, reconConf: number): number {
  54    const d = total <= 0 ? 1 : Math.min(1, covered / total);
  55    return 0.7 * d + 0.3 * Math.min(1, reconConf / 0.55);
  56  }
```

`src/ai/commander.ts:1046-1052`

```ts
1046    /** Recon confidence on the objective: reports, or our own eyes on it (a squad of ours within 220 m sees it). */
1047    private objectiveConfidence(op: Operation): number {
1048      const R = (this.game as any).ai && (this.game as any).ai.recon;
1049      let c = R ? R.confidenceAt(this.team, op.tx, op.tz, 60) : 0;
1050      for (const q of this.squads.squads) if (q.team === this.team && q.alive > 0 && (q.cx - op.tx) ** 2 + (q.cz - op.tz) ** 2 < 220 * 220) { c = Math.max(c, 0.6); break; }
1051      return c;
1052    }
```

`src/ai/commander.ts:1095-1105`

```ts
1095    /** Replanning: the main axis was ambushed — the flank axis becomes the main one; Locating starts over. */
1096    private replan(op: Operation, time: number, why: string): void {
1097      op.replanned++; op.std = StdPhase.REPLANNING; op.pct[StdPhase.REPLANNING] = 1; op.pct[StdPhase.LOCATING] = 0;
1098      const x = op.axisX[0], z = op.axisZ[0];
1099      op.axisX[0] = op.axisX[1]; op.axisZ[0] = op.axisZ[1]; op.axisX[1] = x; op.axisZ[1] = z;
1100      op.mainYaw = Math.atan2(op.axisX[0] - op.tx, op.axisZ[0] - op.tz);
1101      op.lossMark = this.myLoss[op.flag]; op.phaseTime = time;
1102      for (let i = 0; i < op.nsq; i++) { const q = this.squadById(op.squads[i]); if (q.opId === op.id && op.task[i] === Task.MAIN) { q.axisX = op.axisX[0]; q.axisZ = op.axisZ[0]; q.axisDone = false; } }
1103      if (op.kind === OpKind.ASSAULT) op.kind = OpKind.FLANKING;
1104      this.note(`${this.flagName(op.flag)}: REPLANNING — ${why}; the flank axis becomes the main effort`);
1105    }
```

- An ambush on the way (more than 25 % of the starting strength lost) swaps the axes, at most twice.

## 5.4 Preparation

`src/ai/operations.ts:58-66`

```ts
  58  /**
  59   * Fight Planning %: squads in their assault / support-by-fire sub-positions, preparatory fire registered (rounds
  60   * landed on the objective, or no fire support to wait for), recon confidence. A JOINT operation holds at 95 %
  61   * until its partner gets there too (or the partner aborts).
  62   */
  63  export function fightPlanningPct(inPosition: number, fireRegistered: boolean, reconConf: number, jointHold: boolean): number {
  64    const p = 0.45 * Math.min(1, inPosition) + 0.35 * (fireRegistered ? 1 : 0) + 0.2 * Math.min(1, reconConf / 0.55);
  65    return jointHold ? Math.min(0.95, p) : p;
  66  }
```

`src/ai/commander.ts:1061-1071`

```ts
1061    /** Fraction of the operation's squads at their assigned sub-position (axis, support-by-fire, line of departure). */
1062    private inPosition(op: Operation): number {
1063      let n = 0, k = 0;
1064      for (let i = 0; i < op.nsq; i++) {
1065        const q = this.squadById(op.squads[i]);
1066        if (q.opId !== op.id || q.alive === 0) continue;
1067        k++;
1068        if ((q.cx - q.destX) ** 2 + (q.cz - q.destZ) ** 2 < (q.destR + 25) ** 2) n++;
1069      }
1070      return k ? n / k : 1;
1071    }
```

`src/ai/commander.ts:1089-1093`

```ts
1089    /** A blast landed: preparatory fire registered on an objective in Fight Planning. */
1090    onBlast(x: number, z: number, k: number): void {
1091      if (k < 6) return;
1092      for (const op of this.ops) if (op.active && op.phase === OpPhase.PREP && (op.tx - x) ** 2 + (op.tz - z) ** 2 < 70 * 70) op.prepHits++;
1093    }
```

`src/ai/commander.ts:1308-1315`

```ts
1308    /** Into the attack from the line of departure: preparatory fires first when there is fire support. */
1309    private beginAttack(op: Operation, time: number, strength: number): void {
1310      op.strengthAtStart = Math.max(op.strengthAtStart, strength);
1311      if (op.medium !== Medium.ON_SITE && this.fireSupport()) {
1312        op.phase = OpPhase.PREP; op.phaseTime = time; op.prepUntil = time + 22;
1313        this.note(`${this.flagName(op.flag)}: in position (${strength.toFixed(0)} vs ~${this.enemyEst[op.flag].toFixed(0)}), preparing with fires`);
1314      } else this.execute(op, time);
1315    }
```

- Registered: 3 blasts of strength 6 or more within 70 of the target, or no fire support, or 4 calls made.
- Ready at 0.95. A joint partner holds it for at most 120 s, then it goes alone.
- No other time limit: a `PREP` that never becomes ready ends by the stall rule.

## 5.5 Execution

`src/ai/commander.ts:1536-1555`

```ts
1536    private execute(op: Operation, time: number): void {
1537      op.remain = 1e9;
1538      op.phase = OpPhase.EXECUTE; op.phaseTime = time; op.progressAt = time;
1539      op.strengthAtStart = Math.max(op.strengthAtStart, this.opStrength(op));
1540      op.lossMark = this.myLoss[op.flag];
1541      for (let i = 0; i < op.nsq; i++) { const q = this.squadById(op.squads[i]); q.axisDone = op.task[i] === Task.SUPPORT || op.task[i] === Task.AIR; }
1542      const fl = this.game.capture.flags[op.flag];
1543      // Smoke the line of departure (mortar smoke) so the assault crosses the open ground screened.
1544      if ((op.type === OpType.ASSAULT || op.type === OpType.SIEGE) && !op.smoked) {
1545        op.smoked = true;
1546        const t = this.game.map.terrain;
1547        for (let k = 0; k < 2; k++) {
1548          const yaw = op.mainYaw + (k === 0 ? 0.25 : -0.25), d = 95;
1549          const x = fl.x + Math.sin(yaw) * d, z = fl.z + Math.cos(yaw) * d;
1550          this.smoke.deploy(x, t.height(x, z) + 2, z, 13, 32, time);
1551        }
1552      }
1553      if (op.type === OpType.SIEGE) this.note(`SIEGE of the ${fl.name} base: going in on ${op.nsq > 1 ? 'two axes' : 'one axis'} toward its HQ`);
1554      if (op.type === OpType.ASSAULT) this.note(`${fl.name}: assault in ${op.nsq > 1 ? 'two axes' : 'one axis'}${op.hasSbf ? ' with support by fire' : ''}${op.heli >= 0 ? `, air element ${INSERT_NAMES[op.method]}` : ''}`);
1555    }
```

Mid-assault review, after 40 s without the nearest squad getting 8 closer:

| State | Result |
|---|---|
| ours ≥ 1.3 × theirs | more fires, and the nearest free squad within 450 |
| ours < 0.8 × theirs, more than 2 lost, `ASSAULT`, fire support | pivot: type `PRESSURE`, kind `BLOCKADE` |
| ours < 0.8 × theirs, more than 2 lost, otherwise | cancelled early |
| otherwise | carries on |

Fails when: more than 6 (or 0.7 of the start) lost and stalled over 40 s; or stalled over 80 s within 130 of the flag, 150 s further out; or fewer than 3 infantry after 45 s.

- **[GAP]** `ASSAULT`: the pivot to `BLOCKADE` means "isolate and shell", but only a squad with the support task and a support position stops. Main and flank squads fall through to the last branch of `issueOrders` (§6.1), which orders ATTACK on the flag. The `SUPPORT` order given at `commander.ts:992` is overwritten in the same think.

## 5.6 Consolidation

`src/ai/operations.ts:68-71`

```ts
  68  /** Consolidating %: survivors in cover / on the objective facing the threat axis, and no enemy left close. */
  69  export function consolidatingPct(inCover: number, enemyClose: number): number {
  70    return 0.65 * Math.min(1, inCover) + 0.35 * (enemyClose < 1 ? 1 : enemyClose < 3 ? 0.4 : 0);
  71  }
```

`src/ai/commander.ts:1073-1087`

```ts
1073    /** Fraction of the operation's soldiers in cover or inside the capture circle. */
1074    private inCoverAt(op: Operation): number {
1075      const g = this.game, st = (g as any).ai ? (g as any).ai.st : null;
1076      let n = 0, k = 0;
1077      for (let i = 0; i < op.nsq; i++) {
1078        const q = this.squadById(op.squads[i]);
1079        for (let m = 0; m < q.count; m++) {
1080          const s = g.soldiers[q.members[m]];
1081          if (!s.alive) continue;
1082          k++;
1083          if ((st && st.coverNode[s.id] >= 0) || (s.pos.x - op.tx) ** 2 + (s.pos.z - op.tz) ** 2 < 22 * 22) n++;
1084        }
1085      }
1086      return k ? n / k : 0;
1087    }
```

- Over 0.5: one supply request, priority 2. At 0.95: contemplation (§7.4).
- Contested again and no longer ours: back to `EXECUTE`.

---

# 6. Orders

## 6.1 Squads

`src/ai/commander.ts:2827-2983`

```ts
2827    /**
2828     * Turns operations, garrisons, recovery and initiative into concrete squad
2829     * orders. Squads outside operations act on their own initiative within the
2830     * commander's priorities (objectiveBias); garrisons hold where they are
2831     * needed; squads coming out of a failed operation regroup first.
2832     */
2833    private issueOrders(time: number): void {
2834      const g = this.game, flags = g.capture.flags;
2835      for (const op of this.ops) {
2836        if (!op.active) continue;
2837        const fl = flags[op.flag];
2838        const toYaw = Math.atan2(op.tx - op.stageX, op.tz - op.stageZ);
2839        for (let i = 0; i < op.nsq; i++) {
2840          const q = this.squadById(op.squads[i]);
2841          if (q.opId !== op.id) continue;
2842          // On the march (forming up / moving up): an undefended flag on the way is taken in passing.
2843          if (op.phase <= OpPhase.PREP && op.type !== OpType.HUNT && this.opportunity(q, time, op.flag)) continue;
2844          q.objective = fl; q.objectiveTime = time;
2845          const task = op.task[i];
2846          if (task === Task.AIR && !op.airDone) {
2847            // Riding / boarding the helicopter; once everyone is out, fight for the flag from the drop zone.
2848            const out = op.airStart >= 0 && time - op.airStart > 12 && !this.squadAboard(q) && !this.orch.insertionPending(op.heli, q.id);
2849            // Out only when every squad of the lift is: one that never got a seat is let go, the others fly on.
2850            let others = false;
2851            if (out) for (let k = 0; k < op.nsq && !others; k++) {
2852              const o = this.squadById(op.squads[k]);
2853              others = o !== q && op.task[k] === Task.AIR && o.opId === op.id && (this.squadAboard(o) || this.orch.insertionPending(op.heli, o.id));
2854            }
2855            if (others) {
2856              if (op.type === OpType.AIR_ASSAULT && this.menNear(q, op.dropX, op.dropZ, 400) === 0) { q.opId = -1; q.order = Order.NONE; continue; }
2857            } else if (out) {
2858              op.airDone = true; this.note(`${fl.name}: air element on the ground`);
2859              // A squad of the lift with nobody at the drop zone never flew: it is free for something else.
2860              if (op.type === OpType.AIR_ASSAULT) for (let k = 0; k < op.nsq; k++) {
2861                const o = this.squadById(op.squads[k]);
2862                if (op.task[k] === Task.AIR && o.opId === op.id && !this.squadAboard(o) && this.menNear(o, op.dropX, op.dropZ, 400) === 0) { o.opId = -1; o.order = Order.NONE; }
2863              }
2864              if (q.opId !== op.id) continue;
2865            }
2866            if (!out) { q.order = Order.AIRLIFT; continue; }
2867          }
2868          // Extraction: a transport is on its way, stay put and wait for it; nobody could come, so break off on foot.
2869          if (q.extractState === 'coming' && q.vehicle < 0) { this.setOrder(q, Order.HOLD, q.cx, q.cz, 12, q.threatYaw); continue; }
2870          if (q.extractState === 'denied' && time - q.extractT < 5) {
2871            this.withdraw(op, q, time, 'combat ineffective and no transport could pull it out');
2872            continue;
2873          }
2874          if (op.type === OpType.DEFEND) {
2875            this.defencePost(op, i, _p2);
2876            this.setOrder(q, Order.DEFEND, _p2[0], _p2[1], 14, op.mainYaw);
2877          } else if (op.type === OpType.HUNT) {
2878            // After the asset: fire and movement toward where it was last reported.
2879            q.axisDone = true;
2880            this.setOrder(q, Order.ATTACK, op.tx, op.tz, 25, Math.atan2(op.tx - q.cx, op.tz - q.cz));
2881          } else if (op.phase === OpPhase.CONSOLIDATE) {
2882            this.setOrder(q, Order.DEFEND, fl.x, fl.z, 14, this.threatYawAt(op.flag, q));
2883          } else if (op.phase === OpPhase.ASSEMBLE) {
2884            // Form up physically at the staging venue (or the field assembly area).
2885            if (op.venue >= 0) this.setOrder(q, Order.HOLD, op.venueX, op.venueZ, 35, Math.atan2(op.tx - op.venueX, op.tz - op.venueZ));
2886            else this.setOrder(q, Order.HOLD, op.stageX, op.stageZ, 30, toYaw);
2887          } else if (op.phase === OpPhase.MOVE_UP || op.phase === OpPhase.PREP) {
2888            this.setOrder(q, Order.HOLD, op.stageX, op.stageZ, 30, toYaw);
2889          } else if (task === Task.SUPPORT && op.hasSbf && !(op.phase === OpPhase.EXECUTE && fl.count[this.team] > 0 && op.type !== OpType.PRESSURE)) {
2890            this.setOrder(q, Order.SUPPORT, op.sbfX, op.sbfZ, 22, Math.atan2(fl.x - op.sbfX, fl.z - op.sbfZ));
2891          } else if (task === Task.SUPPORT && op.hasSbf) {
2892            // The assault is in the circle: the support-by-fire squad moves in too, a capture needs bodies on the flag.
2893            if (q.order !== Order.ATTACK) { q.axisDone = true; q.assignWhy = `assault is on ${fl.name}: support squad moving in to help take it`; }
2894            this.setOrder(q, Order.ATTACK, fl.x, fl.z, 12, Math.atan2(fl.x - q.cx, fl.z - q.cz));
2895          } else if (op.type === OpType.SIEGE) {
2896            // Close on the targeted HQ: main effort straight in, the flank around the side.
2897            const ax = task === Task.FLANK ? 1 : 0;
2898            if (q.order !== Order.ATTACK) q.axisDone = task !== Task.FLANK;
2899            q.axisX = op.axisX[ax]; q.axisZ = op.axisZ[ax];
2900            this.setOrder(q, Order.ATTACK, op.tx, op.tz, 18, Math.atan2(op.tx - q.cx, op.tz - q.cz));
2901          } else if (op.want > 1 && op.goT < 0 && task !== Task.AIR && (op.type === OpType.ASSAULT || op.type === OpType.SECURE)) {
2902            this.toAxis(op, q, task === Task.FLANK ? 1 : 0, time);
2903          } else {
2904            const ax = task === Task.FLANK ? 1 : 0;
2905            if (q.order !== Order.ATTACK) q.axisDone = op.type !== OpType.ASSAULT || task === Task.AIR || op.want > 1;
2906            q.axisX = op.axisX[ax]; q.axisZ = op.axisZ[ax];
2907            this.setOrder(q, Order.ATTACK, fl.x, fl.z, 12, Math.atan2(fl.x - q.cx, fl.z - q.cz));
2908          }
2909        }
2910      }
2911      const open = this.setBias(time);
2912      const bias = this.squads.objectiveBias[this.team];
2913      for (const q of this.squads.squads) {
2914        if (q.team !== this.team || q.kind !== SquadKind.INFANTRY || q.opId >= 0) continue;
2915        // Hunting a rear-area breach (sealBreach): its order stands.
2916        if (this.breachSquads.includes(q.id)) continue;
2917        // Held out of routine tasking (special forces on standby / on a special operation; a squad baiting a flag,
2918        // escorting prisoners or building): field-ops drives it (src/systems/field-ops.js).
2919        if ((q as any).held || (q as any).sfName) continue;
2920        // Mid-insertion (boarding, flying, on the rope / canopy): leave it alone until everyone is down.
2921        if (q.order === Order.AIRLIFT) {
2922          if (q.vehicle >= 0 || this.squadAboard(q)) continue;
2923          q.order = Order.NONE;
2924        }
2925        if (q.garrison >= 0 && flags[q.garrison].owner !== this.team) q.garrison = -1;
2926        // Opportunist: an undefended flag close by is taken in passing (a garrison only while its own flag is quiet).
2927        if ((q.garrison < 0 || (this.enemyNear[q.garrison] < 1 && !this.threatened(q.garrison))) && this.opportunity(q, time, -1)) continue;
2928        if (q.garrison < 0 && time < q.recoverUntil) {
2929          // Regroup after a failed or cancelled operation before taking on anything new.
2930          const t = flags[Math.max(0, q.lastOpTarget)];
2931          this.setOrder(q, Order.HOLD, q.recoverX, q.recoverZ, 30, Math.atan2(t.x - q.recoverX, t.z - q.recoverZ));
2932          continue;
2933        }
2934        if (q.defensive) {
2935          // Re-read where the garrison is needed (front lines move); switch only for a clearly better post.
2936          // Defensive squads go where a garrison is short first; where every flag is covered, the most exposed one.
2937          const short = this.garrisonFlag(q, true), best = short >= 0 ? short : this.garrisonFlag(q);
2938          const stay = q.garrison >= 0 && (this.garrisonShort(q.garrison, q) || short < 0);
2939          if (q.garrison < 0 || (best >= 0 && best !== q.garrison && (!stay || this.garrisonScore(best, q) > this.garrisonScore(q.garrison, q) + 1.2) && time - q.garrisonT > 45)) { q.garrison = best; q.garrisonT = time; }
2940        } else if (q.garrison >= 0 && time - q.garrisonT > 90 && !this.threatened(q.garrison) && ((this.garrisonSurplus(q) && !this.garrisonShort(q.garrison, q)) || this.rearFlagQuiet(q.garrison))) {
2941          // The threat has passed and someone else holds the flag, or the front has moved on and the flag is deep in
2942          // our territory with nobody about: holding it is no longer a job, back to the squad's own initiative.
2943          q.garrison = -1; q.objectiveTime = -100;
2944          this.stats.garrisonsReleased++;
2945        }
2946        if (q.garrison < 0) {
2947          // A front-line flag nobody holds gets this squad if it is the obvious choice (not one already closing on its own objective).
2948          const f = this.garrisonFlag(q);
2949          const o = q.objective;
2950          // Committed: a free squad on its way to take an objective (still open to it, within reach). Only a flag that is
2951          // actually threatened pulls it off that attempt; a quiet garrison post waits for an uncommitted squad.
2952          const committed = q.order === Order.NONE && o !== null && o.owner !== this.team && bias[o.id] < 1e5 && (o.x - q.cx) ** 2 + (o.z - q.cz) ** 2 < 600 * 600;
2953          // Only where a garrison is actually short: a quiet front flag needs one squad, not everyone with nothing
2954          // better to do (parking every free squad there used to lock most of the infantry out of operations).
2955          if (f >= 0 && this.garrisonShort(f, q) && (committed ? this.threatened(f) : open === 0 || this.garrisonScore(f, q) > 0.9) &&
2956            this.squads.mayRetask(q, false, flags[f])) {
2957            q.garrison = f; q.garrisonT = time; q.assignWhy = committed ? `pulled off its attack to defend ${this.flagName(f)} (threatened)` : `garrison for ${this.flagName(f)}`;
2958          }
2959          else if (this.volunteer(q, time)) continue;
2960          else if ((open === 0 || (q.order === Order.HOLD && time - q.reserveT < 25)) && this.squads.mayRetask(q, false, null)) {
2961            // Reserve: nothing open to take and no garrison short of men. Wait at the nearest own flag, free for operations
2962            // (at least 25 s once there: an objective opening up for a moment is no reason to set off and turn back).
2963            if (q.order !== Order.HOLD) { q.reserveT = time; q.assignWhy = 'reserve: nothing open to attack'; }
2964            const h = q.order === Order.HOLD && q.objective && q.objective.owner === this.team ? q.objective.id : this.nearestOwned(q.cx, q.cz);
2965            if (h >= 0) { const hf = flags[h]; q.objective = hf; q.objectiveTime = time; this.setOrder(q, Order.HOLD, hf.x, hf.z, 40, this.threatYawAt(h, q)); }
2966            else q.order = Order.NONE;
2967            continue;
2968          } else if (open > 0) {
2969            if (q.order !== Order.NONE) q.assignWhy = 'initiative: an objective is open';
2970            // Initiative within the commander's priorities: the squad picks its own objective (squad-convoy chooseObjective).
2971            if (q.order !== Order.NONE) { q.order = Order.NONE; q.planTime = -100; q.objectiveTime = -100; }
2972            // Its objective was taken over by an operation or turned into a stronghold: choose again (unless already fighting there).
2973            if (o && bias[o.id] >= 1e5 && (o.x - q.cx) ** 2 + (o.z - q.cz) ** 2 > 150 * 150) q.objectiveTime = -100;
2974            continue;
2975          } else { q.order = Order.NONE; continue; }
2976        }
2977        const fl = flags[q.garrison];
2978        q.objective = fl; q.objectiveTime = time;
2979        // A fallen bridge next to this flag: its first garrison squad holds the bridgehead (its engineer rebuilds it).
2980        if (this.bridgeCrew(q, _p2)) { this.setOrder(q, Order.DEFEND, _p2[0], _p2[1], 10, this.threatYawAt(q.garrison, q)); continue; }
2981        this.setOrder(q, Order.DEFEND, fl.x, fl.z, 14, this.threatYawAt(q.garrison, q));
2982      }
2983    }
```

- **[GAP]** `issueOrders`: the first loop (squads on an operation) does not look at `held`; the second does. A squad on an operation that is baiting a flag (§19.2) gets its operation order back at the next think.

`src/ai/commander.ts:3165-3202`

```ts
3165    /**
3166     * To its attack position, and in together: every squad closes on its own side of the objective out of the way of the
3167     * others (the far one round the outside), waits there for them (45 s at most), and they go in at the same time; first
3168     * contact near the objective sets everyone going.
3169     */
3170    private toAxis(op: Operation, q: SquadBlackboard, k: number, time: number): void {
3171      const fl = this.game.capture.flags[op.flag], d = Math.hypot(q.cx - fl.x, q.cz - fl.z);
3172      let x = op.axisX[k], z = op.axisZ[k], final = true;
3173      if (k === 1 && op.pincer) {
3174        let rel = (Math.atan2(q.cx - fl.x, q.cz - fl.z) - op.mainYaw) * op.side;
3175        rel = Math.atan2(Math.sin(rel), Math.cos(rel));
3176        if (rel > -1.9 && rel < 1.0) { const yaw = op.mainYaw + op.side * 1.25; x = fl.x + Math.sin(yaw) * 150; z = fl.z + Math.cos(yaw) * 150; final = false; }
3177      }
3178      const yaw = Math.atan2(fl.x - x, fl.z - z), left = Math.hypot(q.cx - x, q.cz - z);
3179      // On the way it attacks (bounds, returns fire, rides); there it holds. A squad that gave the attack position up on
3180      // its own (cannot be reached, contact, already at the flag: squad-convoy.ts) goes straight for the flag.
3181      if (final && left < 32) {
3182        this.setOrder(q, Order.HOLD, x, z, 16, yaw);
3183        if (op.inPosT < 0) op.inPosT = time;
3184      } else if (q.order !== Order.ATTACK || !q.axisDone || (!final && left < 40) || Math.hypot(q.axisX - x, q.axisZ - z) > 40) {
3185        this.setOrder(q, Order.ATTACK, fl.x, fl.z, 12, yaw);
3186        q.axisX = x; q.axisZ = z; q.axisDone = false;
3187      }
3188      // Everyone nearer to where they go in from: that is getting somewhere, even when it is not nearer to the flag.
3189      let ready = 0, all = 0, rem = 0;
3190      for (let i = 0; i < op.nsq; i++) {
3191        const o = this.squadById(op.squads[i]);
3192        if (o.opId !== op.id || o.alive === 0 || op.task[i] === Task.AIR || op.task[i] === Task.SUPPORT) continue;
3193        const a = op.task[i] === Task.FLANK ? 1 : 0, h = Math.hypot(o.cx - op.axisX[a], o.cz - op.axisZ[a]);
3194        all++; rem += h;
3195        if (h < 35 || (o.order === Order.ATTACK && o.axisDone && Math.hypot(o.cx - fl.x, o.cz - fl.z) < 150)) ready++;
3196      }
3197      if (rem / Math.max(1, all) < op.remain - 10) { op.remain = rem / Math.max(1, all); op.progressAt = time; }
3198      if (ready >= all || (op.inPosT >= 0 && time - op.inPosT > 45) || (d < 170 && this.inContact(q, time)) || fl.count[this.team] > 0) {
3199        op.goT = time; op.progressAt = time;
3200        this.note(`${fl.name}: ${ready} of ${all} squads in position, going in${op.pincer ? ' from both sides' : ''}`);
3201      }
3202    }
```

`src/ai/commander.ts:3204-3212`

```ts
3204    private setOrder(q: SquadBlackboard, order: number, x: number, z: number, r: number, yaw: number): void {
3205      // Its battalion's commander is dead and nobody has taken over yet: no going forward, it stands where the word reached it.
3206      if (q.reorgUntil > this.game.time && (order === Order.ATTACK || order === Order.MOVE)) {
3207        if (Number.isNaN(q.reorgX)) { q.reorgX = q.cx; q.reorgZ = q.cz; this.stats.leaderless++; }
3208        order = Order.HOLD; x = q.reorgX; z = q.reorgZ; r = 25;
3209      } else if (!Number.isNaN(q.reorgX)) q.reorgX = q.reorgZ = NaN;
3210      if (q.order !== order || (q.destX - x) ** 2 + (q.destZ - z) ** 2 > 16) q.planTime = -100;
3211      q.order = order; q.destX = x; q.destZ = z; q.destR = r; q.threatYaw = yaw;
3212    }
```

A battalion whose commander was killed (`reorgUntil`) halts here for a while: see `ops-special.md` §11.

## 6.2 Taking an empty flag in passing

`src/ai/commander.ts:3073-3116`

```ts
3073    /**
3074     * Opportunism: a squad passing within 160 m of a flag that is not ours and that it can clearly take (with ours
3075     * already in the circle, at least twice the believed defence and twice who is in the circle) goes and takes it, then
3076     * returns to its task. It gives the chance up when the flag is ours, when it comes under heavy fire, when the
3077     * flag turns out to be held, or after 75 s. Returns true while the squad is on it.
3078     */
3079    private opportunity(q: SquadBlackboard, time: number, skip: number): boolean {
3080      const flags = this.game.capture.flags, Q = q as any;
3081      const cur: number = Q.oppFlag ?? -1;
3082      if (cur >= 0) {
3083        const fl = flags[cur];
3084        const held = this.enemyEst[cur] > Math.max(2, q.alive * 0.5) || fl.count[this.enemy] > fl.count[this.team] + 1;
3085        if (fl.owner !== this.team && time < Q.oppUntil && q.suppressionAvg < 0.6 && !held && q.alive >= 2) {
3086          q.objective = fl; q.objectiveTime = time; q.axisDone = true;
3087          this.setOrder(q, Order.ATTACK, fl.x, fl.z, 8, Math.atan2(fl.x - q.cx, fl.z - q.cz));
3088          return true;
3089        }
3090        if (fl.owner === this.team) { this.stats.opportunityTaken++; this.log(`squad ${q.id} took ${fl.name} in passing`); }
3091        Q.oppFlag = -1; Q.oppNext = time + 20; q.planTime = -100; q.objectiveTime = -100;
3092        return false;
3093      }
3094      if (time < (Q.oppNext ?? 0) || q.alive < 2 || q.vehicle >= 0 || Q.held || q.order === Order.AIRLIFT || q.suppressionAvg > 0.4) return false;
3095      Q.oppNext = time + 3;
3096      let best = -1, bd = 160 * 160;
3097      for (let f = 0; f < this.F; f++) {
3098        const fl = flags[f];
3099        if (f === skip || fl.owner === this.team || fl.base) continue;
3100        const d = (fl.x - q.cx) ** 2 + (fl.z - q.cz) ** 2;
3101        if (d >= bd) continue;
3102        // Clearly winnable: we (this squad plus ours already in the circle) at least twice the believed defence.
3103        const ours = q.alive + fl.count[this.team];
3104        if (this.enemyEst[f] > Math.max(1, ours * 0.5) || fl.count[this.enemy] * 2 > ours) continue;
3105        if (!(this.game.nav as any).sameLandmass(q.cx, q.cz, fl.x, fl.z)) continue;
3106        bd = d; best = f;
3107      }
3108      if (best < 0) return false;
3109      const fl = flags[best];
3110      Q.oppFlag = best; Q.oppUntil = time + 75;
3111      this.stats.opportunities++;
3112      q.assignWhy = `taking ${fl.name} in passing (~${this.enemyEst[best].toFixed(0)} defenders)`;
3113      q.objective = fl; q.objectiveTime = time; q.axisDone = true;
3114      this.setOrder(q, Order.ATTACK, fl.x, fl.z, 8, Math.atan2(fl.x - q.cx, fl.z - q.cz));
3115      return true;
3116    }
```

## 6.3 Garrisons and reserve

`src/ai/commander.ts:3024-3036`

```ts
3024    /**
3025     * Soldiers flag f needs holding it: a threatened flag, a match for what is massing there; a quiet rear flag
3026     * none; a quiet front flag by how close the nearest hostile objective is (a full fire team when the enemy is
3027     * a few hundred metres off, a few men to keep watch when the front is far).
3028     */
3029    garrisonNeed(f: number): number {
3030      if (this.threatened(f)) return this.enemyNear[f] * 1.2 + 1;
3031      if (this.rearFlagQuiet(f)) return 0;
3032      const flags = this.game.capture.flags, fl = flags[f];
3033      let d = 1e9;
3034      for (const o of flags) if (o.owner !== this.team) d = Math.min(d, Math.hypot(o.x - fl.x, o.z - fl.z));
3035      return d < 300 ? 5 : d < 480 ? 4 : 3;
3036    }
```

`src/ai/commander.ts:3014-3022`

```ts
3014    /**
3015     * Does flag f still need another garrison squad (q excluded)? A threatened flag needs to match what is
3016     * massing there (reinforce() handles that); a quiet front flag one squad; a quiet rear flag none.
3017     */
3018    private garrisonShort(f: number, q: SquadBlackboard): boolean {
3019      let have = 0;
3020      for (const o of this.squads.squads) if (o !== q && o.team === this.team && o.garrison === f && o.alive > 0) have += o.alive;
3021      return have < this.garrisonNeed(f);
3022    }
```

`src/ai/commander.ts:3038-3042`

```ts
3038    /** Another squad of ours also garrisons q's flag. */
3039    private garrisonSurplus(q: SquadBlackboard): boolean {
3040      for (const o of this.squads.squads) if (o !== q && o.team === this.team && o.garrison === q.garrison && o.alive >= 2) return true;
3041      return false;
3042    }
```

`src/ai/commander.ts:3220-3231`

```ts
3220    /** Own flag needing a garrison most (front line, threat, base), spreading squads out. */
3221    private garrisonFlag(q: SquadBlackboard, onlyShort = false): number {
3222      const flags = this.game.capture.flags;
3223      let best = -1, bs = -1e9;
3224      for (let f = 0; f < this.F; f++) {
3225        if (flags[f].owner !== this.team || (onlyShort && !this.garrisonShort(f, q))) continue;
3226        if (!(this.game.nav as any).sameLandmass(q.cx, q.cz, flags[f].x, flags[f].z)) continue;
3227        const s = this.garrisonScore(f, q);
3228        if (s > bs) { bs = s; best = f; }
3229      }
3230      return best;
3231    }
```

`src/ai/commander.ts:3233-3241`

```ts
3233    /** How much flag f needs squad q as a garrison: exposure (non-friendly neighbours), threat, base, minus squads already there. */
3234    private garrisonScore(f: number, q: SquadBlackboard): number {
3235      const flags = this.game.capture.flags, F = this.F, fl = flags[f];
3236      let front = 0;
3237      for (let o = 0; o < F; o++) if (this.adj[f * F + o] && flags[o].owner !== this.team) front++;
3238      let held = 0;
3239      for (const o of this.squads.squads) if (o !== q && o.team === this.team && (o.garrison === f || (o.order === Order.DEFEND && o.objective === fl))) held++;
3240      return front * 1.2 + this.enemyNear[f] * 0.4 + (fl.base ? (this.ownExposed() ? 2.5 : 0.5) : 0) - held * 1.6 - Math.hypot(fl.x - q.cx, fl.z - q.cz) / 400;
3241    }
```

`src/ai/commander.ts:3006-3012`

```ts
3006    /** Own flag with no enemy-held or neutral neighbour and no enemy reported near it. */
3007    private rearFlagQuiet(f: number): boolean {
3008      const flags = this.game.capture.flags, F = this.F;
3009      if (flags[f].base || this.enemyNear[f] >= 1 || flags[f].contestedBy >= 0) return false;
3010      for (let o = 0; o < F; o++) if (this.adj[f * F + o] && flags[o].owner !== this.team) return false;
3011      return true;
3012    }
```

`src/ai/commander.ts:3044-3071`

```ts
3044    /**
3045     * Priorities for squads on their own initiative, as metres added to a
3046     * flag's distance in their objective choice (≥ 1e5: leave it alone). Flags
3047     * an operation is dealing with, strongholds that need a deliberate attack,
3048     * recently failed targets and enemy flags deep behind their line are left
3049     * alone (no piecemeal attacks); neutral and weakly held front flags are
3050     * favoured, more so when we are behind; threatened own flags draw help.
3051     * @returns how many flags are open to initiative
3052     */
3053    private setBias(time: number): number {
3054      const bias = this.squads.objectiveBias[this.team], flags = this.game.capture.flags, F = this.F;
3055      let anyFront = false;
3056      for (let f = 0; f < F; f++) if (flags[f].owner !== this.team && !flags[f].base && this.bordersUs(f)) { anyFront = true; break; }
3057      const k = this.sit.behind ? 1.5 : 1;
3058      let open = 0;
3059      for (let f = 0; f < F; f++) {
3060        const fl = flags[f];
3061        if (fl.owner === this.team) { bias[f] = this.threatened(f) ? -200 : 0; continue; }
3062        let b: number;
3063        if (fl.base || this.opOnFlag(f)) b = 1e5;
3064        else if (this.enemyEst[f] > 4 || time < this.cooldown[f]) b = 1e5;
3065        else if (fl.owner === this.enemy && anyFront && !this.bordersUs(f)) b = 1e5;
3066        else b = (fl.owner < 0 ? -150 : -60) * k + this.enemyEst[f] * 60;
3067        bias[f] = b;
3068        if (b < 1e5) open++;
3069      }
3070      return open;
3071    }
```

`src/ai/commander.ts:3155-3163`

```ts
3155    /** Is q the garrison squad that should hold the bridgehead of a destroyed bridge by its flag? Writes the spot. */
3156    private bridgeCrew(q: SquadBlackboard, out: Float32Array): boolean {
3157      const g = this.game as any, br = g.map.bridge;
3158      if (!br || !g.baseDefence || g.map.buildings[br.building].state === 0) return false;
3159      const fl = this.game.capture.flags[q.garrison];
3160      if (Math.hypot(fl.x - br.x, fl.z - br.z) > 200) return false;
3161      for (const o of this.squads.squads) if (o.team === this.team && o.garrison === q.garrison && o.alive > 0 && o.id < q.id) return false;
3162      return g.baseDefence.bridgeEnd(fl.x, fl.z, out);
3163    }
```

## 6.4 Vehicles on and off operations

`src/ai/commander.ts:3296-3409`

```ts
3296    vehicleOrder(v: VehicleLike, man: VehicleManifest, time: number): boolean {
3297      const flags = this.game.capture.flags;
3298      const opId = this.vehOp[v.id];
3299      let op: Operation | null = null, role: number = VRole.ARMOUR;
3300      if (opId >= 0) for (const o of this.ops) if (o.active && o.id === opId) { op = o; break; }
3301      if (opId >= 0 && !op) this.vehOp[v.id] = -1;
3302      // Gone for repairs: released from the operation (it can be committed again once patched up).
3303      if (op && man.servicing) { this.dropVehicle(op, v.id); return false; }
3304      if (op) for (let i = 0; i < op.nveh; i++) if (op.vehicles[i] === v.id) { role = op.vrole[i]; break; }
3305      if (op && role !== VRole.ARMOUR) {
3306        const f = op.phase === OpPhase.ASSEMBLE && op.venue >= 0 ? op.venue : this.rearFlag(op);
3307        if (f < 0) return false;
3308        man.objective = flags[f]; man.objectiveTime = time; man.opPhase = op.phase;
3309        return true;
3310      }
3311      // Armour not in the thick of an assault: an empty flag close by is taken in passing.
3312      if (ARMOUR[man.archetype] && (!op || (op.phase < OpPhase.EXECUTE && op.type !== OpType.HUNT)) && this.vehicleOpportunity(v, man, time)) return true;
3313      let f: number, fromYaw: number, minD: number, maxD: number, tgtX: number, tgtZ: number, key: number;
3314      if (op) {
3315        man.opPhase = op.phase;
3316        key = op.id * 8 + Math.min(op.phase, 4);
3317        if (op.type === OpType.HUNT) {
3318          f = op.flag; tgtX = op.tx; tgtZ = op.tz;
3319          fromYaw = Math.atan2(v.pos.x - op.tx, v.pos.z - op.tz); minD = 60; maxD = 120;
3320        } else if (op.type === OpType.PRESSURE) {
3321          f = op.flag; tgtX = flags[f].x; tgtZ = flags[f].z; fromYaw = op.mainYaw; minD = 95; maxD = 165;
3322        } else if (op.phase === OpPhase.ASSEMBLE && op.venue >= 0) {
3323          // Form up with the infantry at the venue, on the side facing the target.
3324          f = op.venue; tgtX = op.venueX; tgtZ = op.venueZ;
3325          fromYaw = Math.atan2(op.tx - op.venueX, op.tz - op.venueZ); minD = 25; maxD = 60;
3326        } else {
3327          f = op.flag;
3328          fromYaw = op.mainYaw;
3329          const close = op.phase === OpPhase.EXECUTE && time - op.phaseTime > 15;
3330          minD = close ? 45 : 85; maxD = close ? 75 : 150;
3331          // Captures need bodies inside the circle; a crew counts. Once the defence is light (or our infantry is
3332          // already in) and nobody has seen an enemy AT weapon near the flag, the armour drives onto the objective.
3333          if ((op.phase === OpPhase.EXECUTE || op.phase === OpPhase.CONSOLIDATE) && op.type !== OpType.SIEGE &&
3334            (this.enemyEst[f] <= 2 || flags[f].count[this.team] > 0) && !this.atNear(flags[f].x, flags[f].z, 130, time)) {
3335            man.objective = flags[f]; man.objectiveTime = time; man.opPhase = op.phase;
3336            man.fireX = flags[f].x + Math.sin(fromYaw) * 7; man.fireZ = flags[f].z + Math.cos(fromYaw) * 7; man.hasFire = true;
3337            this.fireAt[v.id] = time; this.fireFlag[v.id] = -9;
3338            return true;
3339          }
3340          // Siege: firing positions on the targeted HQ rather than the flagpole.
3341          tgtX = op.type === OpType.SIEGE && op.hq >= 0 ? op.tx : flags[f].x; tgtZ = op.type === OpType.SIEGE && op.hq >= 0 ? op.tz : flags[f].z;
3342        }
3343      } else if (ARMOUR[man.archetype] && this.supportByFire(v, time)) {
3344        // Quiet front: support by fire on the enemy's nearest flag (the main effort in a stalemate), from our side of it.
3345        f = this.sbfFlag[v.id]; tgtX = flags[f].x; tgtZ = flags[f].z;
3346        const own = this.nearestOwnFlag(tgtX, tgtZ);
3347        fromYaw = own >= 0 ? Math.atan2(flags[own].x - tgtX, flags[own].z - tgtZ) : Math.atan2(v.pos.x - tgtX, v.pos.z - tgtZ);
3348        minD = 110; maxD = 190;
3349        man.opPhase = OpPhase.EXECUTE;
3350        key = -100 - f;
3351      } else {
3352        if (!ARMOUR[man.archetype]) return false;
3353        // Overwatch the most threatened own flag from behind it. Commitment: the flag it is already watching keeps
3354        // it unless another needs it clearly more (a fluctuating enemy estimate is no reason to drive across the map).
3355        let best = -1, bs = -1e9;
3356        const cur = this.watchFlag[v.id];
3357        for (let i = 0; i < this.F; i++) {
3358          // Own base: only when the enemy is actually there (armour parked in the base aisle watching nothing blocked the park).
3359          if (flags[i].owner !== this.team || (flags[i].base && this.enemyNear[i] < 1)) continue;
3360          const s = this.enemyNear[i] + this.value[i] - Math.hypot(flags[i].x - v.pos.x, flags[i].z - v.pos.z) / 300 + (i === cur ? 1.5 : 0);
3361          if (s > bs) { bs = s; best = i; }
3362        }
3363        if (best < 0) return false;
3364        if (best !== cur) { if (cur >= 0) this.stats.watchChanges++; this.watchFlag[v.id] = best; this.vehWhy[v.id] = cur >= 0 && flags[cur].owner !== this.team ? 'watched flag lost' : cur >= 0 ? `${this.flagName(best)} more threatened` : 'overwatch'; }
3365        f = best; tgtX = flags[f].x; tgtZ = flags[f].z;
3366        fromYaw = this.threatYawAt(f, this.squads.squads[0]) + Math.PI;
3367        minD = 50; maxD = 95;
3368        man.opPhase = OpPhase.CONSOLIDATE;
3369        key = -2 - f;
3370      }
3371      const fl = flags[f];
3372      man.objective = fl; man.objectiveTime = time;
3373      const busy = op && (op.phase === OpPhase.EXECUTE || op.type === OpType.HUNT);
3374      // A firing position is kept while it works: a new one is picked for a new task, when the crew has seen nothing
3375      // to shoot for a while from it (busy: 15 s, else 60 s), or when it is taking hits; not on a fixed timer.
3376      const crewSaw = this.crewSawRecently(v, time, busy ? 15 : 60);
3377      const hit = v.health < this.fireHp[v.id] - v.def.health * 0.08;
3378      const stale = time - this.fireAt[v.id] > (busy ? 15 : 60) && !crewSaw;
3379      if (this.fireFlag[v.id] !== key || stale || hit) {
3380        if (this.fireFlag[v.id] === key) { this.stats.firePosMoves++; this.vehWhy[v.id] = hit ? 'firing position under fire: moving' : 'nothing to shoot from there: moving'; }
3381        this.fireHp[v.id] = v.health;
3382        // Known enemy anti-tank positions to keep away from.
3383        let n = 0;
3384        for (const q of this.squads.squads) {
3385          if (q.team !== this.team) continue;
3386          for (let k = 0; k < q.cTarget.length && n < AT_X.length; k++) {
3387            const t = q.cTarget[k];
3388            if (t < 0 || t >= this.S || time - q.cT[k] > 30) continue;
3389            const s = this.game.soldiers[t];
3390            if (s.alive && s.launcher) { AT_X[n] = q.cX[k]; AT_Z[n] = q.cZ[k]; n++; }
3391          }
3392        }
3393        // Firing positions already handed to other vehicles of this side.
3394        let tn = 0;
3395        for (let i = 0; i < this.fireX.length && tn < TAKEN_X.length; i++) {
3396          if (i === v.id || this.fireFlag[i] === -1 || this.game.time - this.fireAt[i] > 40) continue;
3397          TAKEN_X[tn] = this.fireX[i]; TAKEN_Z[tn] = this.fireZ[i]; tn++;
3398        }
3399        if (pickFiringPosition(this.game, this.foliage, tgtX, tgtZ, fromYaw, minD, maxD, v.pos.x, v.pos.z, AT_X, AT_Z, n, v.id, _p2, TAKEN_X, TAKEN_Z, tn)) {
3400          this.fireX[v.id] = _p2[0]; this.fireZ[v.id] = _p2[1];
3401        } else {
3402          this.fireX[v.id] = tgtX + Math.sin(fromYaw) * minD; this.fireZ[v.id] = tgtZ + Math.cos(fromYaw) * minD;
3403        }
3404        this.fireAt[v.id] = time; this.fireFlag[v.id] = key;
3405      }
3406      man.fireX = this.fireX[v.id]; man.fireZ = this.fireZ[v.id];
3407      man.hasFire = true;
3408      return true;
3409    }
```

`src/ai/commander.ts:3118-3153`

```ts
3118    /**
3119     * The same instinct for armour not committed to an assault: an empty flag (not ours) within 150 m, or an empty
3120     * neutral one within 500 m, with no enemy anti-tank team seen near it, is driven onto (a crewed vehicle counts
3121     * toward the capture).
3122     */
3123    private vehicleOpportunity(v: VehicleLike, man: VehicleManifest, time: number): boolean {
3124      const flags = this.game.capture.flags, V = v as any;
3125      if (V.oppFlag >= 0) {
3126        const fl = flags[V.oppFlag];
3127        if (fl.owner !== this.team && time < V.oppUntil && this.enemyEst[V.oppFlag] <= 2 && !this.atNear(fl.x, fl.z, 130, time)) {
3128          man.objective = fl; man.objectiveTime = time; man.fireX = fl.x; man.fireZ = fl.z; man.hasFire = true; man.opPhase = OpPhase.EXECUTE;
3129          return true;
3130        }
3131        if (fl.owner === this.team) this.log(`${v.def.label} took ${fl.name} in passing`);
3132        V.oppFlag = -1; V.oppNext = time + 30; this.fireFlag[v.id] = -9;
3133        return false;
3134      }
3135      if (time < (V.oppNext ?? 0)) return false;
3136      V.oppNext = time + 4;
3137      let best = -1, bd = 1e12;
3138      for (let f = 0; f < this.F; f++) {
3139        const fl = flags[f];
3140        if (fl.owner === this.team || fl.base || this.enemyEst[f] > 1 || fl.count[this.enemy] > 0) continue;
3141        // An empty neutral flag is worth a drive of 500 m; an enemy one (likely watched) only when it is right there.
3142        const reach = fl.owner < 0 && this.enemyEst[f] < 0.5 ? 500 : 150;
3143        const d = (fl.x - v.pos.x) ** 2 + (fl.z - v.pos.z) ** 2;
3144        if (d < reach * reach && d < bd && !this.atNear(fl.x, fl.z, 130, time) && (this.game.nav as any).sameLandmass(v.pos.x, v.pos.z, fl.x, fl.z)) { bd = d; best = f; }
3145      }
3146      if (best < 0) return false;
3147      V.oppFlag = best; V.oppUntil = time + 60;
3148      this.stats.vehOpportunities++;
3149      this.vehWhy[v.id] = `taking ${flags[best].name} in passing`;
3150      man.objective = flags[best]; man.objectiveTime = time; man.fireX = flags[best].x; man.fireZ = flags[best].z; man.hasFire = true; man.opPhase = OpPhase.EXECUTE;
3151      this.fireAt[v.id] = time; this.fireFlag[v.id] = -9;
3152      return true;
3153    }
```

`src/ai/commander.ts:3258-3287`

```ts
3258    /**
3259     * Tasking of a vehicle committed to an operation, by its role there:
3260     * armour forms up at the venue with the infantry, supports by fire from the
3261     * line of departure and closes in behind the assault (PRESSURE: stays at
3262     * range; HUNT: goes after the asset); air defence and supply trucks stay
3263     * with the force on our side of the line. Armour outside operations
3264     * overwatches the most threatened own flag.
3265     */
3266    /**
3267     * Idle armour on a quiet front (none of our flags threatened by more than a squad) does not sit behind its own
3268     * flags: every other vehicle (all of them in a stalemate) takes a support-by-fire position on the enemy's nearest
3269     * front flag — the main effort when there is one — and engages what it sees there. Re-chosen every 60 s.
3270     */
3271    private supportByFire(v: VehicleLike, time: number): boolean {
3272      const flags = this.game.capture.flags;
3273      let threat = 0;
3274      for (let i = 0; i < this.F; i++) if (flags[i].owner === this.team && !flags[i].base) threat = Math.max(threat, this.enemyNear[i]);
3275      if (threat >= 4 || (!this.sit.stalemate && (v.id & 1))) { this.sbfFlag[v.id] = -1; return false; }
3276      if (this.sbfFlag[v.id] >= 0 && time - this.sbfT[v.id] < 60 && flags[this.sbfFlag[v.id]].owner !== this.team) return true;
3277      let best = this.focus, bs = -1e9;
3278      if (best < 0) for (let f = 0; f < this.F; f++) {
3279        const fl = flags[f];
3280        if (fl.owner === this.team || fl.base || !this.onOurLandmass(f) || !this.bordersUs(f)) continue;
3281        const s = this.value[f] - Math.hypot(fl.x - v.pos.x, fl.z - v.pos.z) / 400 - this.enemyEst[f] * 0.05;
3282        if (s > bs) { bs = s; best = f; }
3283      }
3284      this.sbfFlag[v.id] = best; this.sbfT[v.id] = time;
3285      if (best >= 0) this.vehWhy[v.id] = `support by fire on ${flags[best].name}${best === this.focus ? ' (main effort)' : ''}`;
3286      return best >= 0;
3287    }
```

---

# 7. Endings

## 7.1 Retreat and extraction

`src/ai/operations.ts:86-94`

```ts
  86  /** Abort thresholds: fall back (Retreating) below this combat-power ratio or at this casualty shock / supply. */
  87  export const ABORT = { minCombatPowerRatio: 0.45, maxCasualtyShockPct: 40, criticalSupplyFloor: 20 } as const;
  88
  89  /** Which fallback, if any: 0 none, RETREATING, EXTRACTING (encircled, no friendly corridor). */
  90  export function fallbackPhase(combatPowerRatio: number, casualtyShockPct: number, supplyPct: number, encircled: boolean): number {
  91    if (encircled) return StdPhase.EXTRACTING;
  92    if (combatPowerRatio < ABORT.minCombatPowerRatio || casualtyShockPct >= ABORT.maxCasualtyShockPct || supplyPct < ABORT.criticalSupplyFloor) return StdPhase.RETREATING;
  93    return 0;
  94  }
```

`src/ai/commander.ts:1107-1148`

```ts
1107    /**
1108     * Fallbacks from the ground truth (no timers): encircled (our squads in a pocket) → Extracting (green smoke,
1109     * extraction request); broken (combat-power ratio below 0.45, 40 % casualty shock, supply below 20 %) →
1110     * Retreating (bounding withdrawal behind white smoke). @returns true when the operation was ended
1111     */
1112    private checkFallback(op: Operation, time: number): boolean {
1113      const F = (this.game as any).ai && (this.game as any).ai.frontline;
1114      let alive = 0, encircled = 0, ammo = 0;
1115      for (let i = 0; i < op.nsq; i++) {
1116        const q = this.squadById(op.squads[i]);
1117        if (q.opId !== op.id || q.alive === 0) continue;
1118        alive += q.alive; ammo += q.ammoAvg * q.alive;
1119        if (F && F.zoneAt(this.team, q.cx, q.cz) === 4) encircled += q.alive;
1120      }
1121      if (op.strengthAtStart <= 0 || alive === 0) return false;
1122      const est = Math.max(0.5, this.enemyEst[op.flag]);
1123      const ratio = op.phase === OpPhase.EXECUTE ? alive / est : 9;
1124      const shock = 100 * Math.max(0, 1 - alive / op.strengthAtStart);
1125      const fb = fallbackPhase(ratio, op.phase === OpPhase.EXECUTE ? shock : 0, 100 * ammo / alive, encircled * 2 > alive);
1126      if (!fb) return false;
1127      const FO = (this.game as any).fieldOps;
1128      op.std = fb; op.pct[fb] = 1; op.fallback = fb;
1129      for (let i = 0; i < op.nsq; i++) {
1130        const q = this.squadById(op.squads[i]);
1131        if (q.opId !== op.id || q.alive === 0 || q.leader < 0) continue;
1132        const L = this.game.soldiers[q.leader];
1133        if (!L.alive || L.vehicle) continue;
1134        if (fb === StdPhase.EXTRACTING) {
1135          if (FO) FO.signals.smoke(L, L.pos.x, L.pos.z, 'green');
1136          this.radio.publish(RadioType.EXTRACT_REQUEST, this.team, L.id, q.id, L.pos.x, L.pos.y, L.pos.z, -1, 4, time);
1137        } else {
1138          // Bounding withdrawal: smoke toward the enemy, fire teams alternate back to the recovery point.
1139          const yaw = Math.atan2(op.tx - L.pos.x, op.tz - L.pos.z);
1140          if (FO) FO.signals.smoke(L, L.pos.x + Math.sin(yaw) * 10, L.pos.z + Math.cos(yaw) * 10, 'white');
1141          q.posture = Posture.BOUND; q.postureTime = time;
1142        }
1143      }
1144      const why = fb === StdPhase.EXTRACTING ? `${encircled} of ${alive} encircled: EXTRACTING (green smoke, extraction requested)`
1145        : `RETREATING: combat power ${ratio.toFixed(2)}, casualty shock ${shock.toFixed(0)} %, supply ${(100 * ammo / alive).toFixed(0)} % — bounding withdrawal behind smoke`;
1146      this.close(op, op.phase === OpPhase.EXECUTE ? OpPhase.FAILED : OpPhase.CANCELLED, op.phase === OpPhase.EXECUTE ? this.learn(op, time, why) : why);
1147      return true;
1148    }
```

- Runs from `MOVE_UP` to `EXECUTE`. `PRESSURE`, `STRIKE`, `HUNT` and `DEFEND` are stepped before it and never use it.
- The ratio and the shock count only in `EXECUTE`; before that only low supply (< 20 %) or encirclement can trigger.
- See the stale `strengthAtStart` flag in §4.1.

## 7.2 What went wrong

`src/ai/commander.ts:1238-1296`

```ts
1238    /**
1239     * Failure analysis: what went wrong, from what the operation itself recorded, and what to change.
1240     * Execution failures (the plan was reasonable, carrying it out failed) change how we go about it next
1241     * time; decision failures (the objective was stronger than we judged) change whether and with what we
1242     * go. Uncertain cases say so and change little. One failure never escalates more than one step.
1243     *  - route: squads could not reach the venue / attack positions (navigation failures)  → new approach axis
1244     *  - transport: carriers were stuck or lost their passengers on the way                  → walk next time
1245     *  - assembly: too few units arrived in time, nothing was blocking them                   → plan nearer, wait for more free troops
1246     *  - reinforced: the defence grew well beyond the estimate during the operation          → short cooldown, no blame on the objective
1247     *  - force: losses heavy against a defence about as estimated (we underestimated it)     → more force next time (attempts)
1248     *  - held up: attackers never closed in, without nav failures or heavy losses            → uncertain; short cooldown only
1249     * @returns the outcome text with the diagnosis
1250     */
1251    private learn(op: Operation, time: number, facts: string): string {
1252      const f = op.flag, est = this.enemyEst[f], lost = this.myLoss[f] - op.lossMark;
1253      let navFails = 0, transportFails = 0;
1254      for (let i = 0; i < op.nsq; i++) {
1255        const q = this.squadById(op.squads[i]);
1256        if (q.navFailT > op.start) navFails++;
1257        if (q.transportFailT > op.start) transportFails++;
1258      }
1259      let cause: string, exec = true, adapt = '';
1260      if (navFails > 0 && navFails * 2 >= op.nsq) {
1261        cause = 'route'; this.approach[f] = (this.approach[f] + 1) % 4;
1262        adapt = 'next attempt comes from another direction';
1263        this.cooldown[f] = time + 45;
1264      } else if (transportFails > 0 && transportFails * 2 >= op.nsq) {
1265        cause = 'transport'; this.noLift[f] = time + 300;
1266        adapt = 'troops march next time';
1267        this.cooldown[f] = time + 45;
1268      } else if (op.phase === OpPhase.ASSEMBLE) {
1269        cause = 'assembly'; this.assemblyFails[f]++;
1270        adapt = this.assemblyFails[f] > 1 ? 'needs more free troops before trying again' : 'will wait for a better moment';
1271        this.cooldown[f] = time + 60;
1272      } else if (est > op.enemyAtStart * 1.5 + 2 && op.intelAge < 30) {
1273        cause = 'reinforced';
1274        adapt = 'the defence (seen when we planned) was reinforced during the attack; objective not marked harder';
1275        this.cooldown[f] = time + 60;
1276      } else if (est > op.enemyAtStart * 1.5 + 2) {
1277        // The estimate was a guess (nobody had looked at the flag for a while) and the defence turned out bigger.
1278        cause = 'underestimated'; exec = false;
1279        this.attempts[f]++;
1280        adapt = `planned on ${op.intelAge > 1e3 ? 'no' : (op.intelAge | 0) + ' s old'} intel; the estimate now stands at ~${est.toFixed(0)} and the next plan sizes for it`;
1281        this.cooldown[f] = time + 60;
1282      } else if (lost > Math.max(6, op.strengthAtStart * 0.6)) {
1283        cause = 'force'; exec = false;
1284        this.attempts[f]++;
1285        adapt = `objective rated harder (attempt ${this.attempts[f] + 1} needs more force)`;
1286        this.cooldown[f] = time + 50 + 35 * this.attempts[f];
1287      } else {
1288        cause = 'held up';
1289        adapt = 'cause unclear (no route failures, light losses): short pause, plan unchanged';
1290        this.cooldown[f] = time + 40;
1291      }
1292      this.stats.failCauses[cause] = (this.stats.failCauses[cause] || 0) + 1;
1293      if (exec) this.stats.executionFailures++; else this.stats.decisionFailures++;
1294      op.cause = cause;
1295      return `${facts}. Diagnosis: ${exec ? 'execution' : 'decision'} failure (${cause}): ${adapt}`;
1296    }
```

## 7.3 Close, withdraw, review

`src/ai/commander.ts:663-705`

```ts
 663    /**
 664     * Ends an operation. Squads of a failed or cancelled one regroup at the
 665     * venue (or the nearest friendly flag) for a while and are not sent straight
 666     * back at the same target; vehicles return to routine duties.
 667     */
 668    private close(op: Operation, phase: number, why: string): void {
 669      op.phase = phase;
 670      const time = this.game.time, flags = this.game.capture.flags;
 671      const recover = phase === OpPhase.FAILED || phase === OpPhase.CANCELLED;
 672      if (op.heli >= 0 && !op.airDone && op.airSquad >= 0) this.orch.cancelInsertion(op.heli, op.airSquad);
 673      for (let i = 0; i < op.nsq; i++) {
 674        const q = this.squadById(op.squads[i]);
 675        if (q.opId !== op.id) continue;
 676        q.opId = -1; q.order = Order.NONE; q.stagedFor = -1;
 677        if (!recover || q.alive === 0) continue;
 678        q.recoverUntil = time + RECOVER_S; q.lastOpTarget = op.flag; q.lastOpEnd = time;
 679        if (op.venue >= 0 && flags[op.venue].owner === this.team) { q.recoverX = op.venueX; q.recoverZ = op.venueZ; }
 680        else {
 681          let bd = 1e12; q.recoverX = q.cx; q.recoverZ = q.cz;
 682          for (const fl of flags) { if (fl.owner !== this.team) continue; const d = (fl.x - q.cx) ** 2 + (fl.z - q.cz) ** 2; if (d < bd) { bd = d; q.recoverX = fl.x; q.recoverZ = fl.z; } }
 683        }
 684      }
 685      for (let i = 0; i < op.nveh; i++) if (this.vehOp[op.vehicles[i]] === op.id) this.vehOp[op.vehicles[i]] = -1;
 686      op.active = false;
 687      // Micro-MLP: terminal outcome through the commander's epoch guard (a silent close is a replacement: no reward).
 688      const LS = (this.game as any).learning;
 689      if (LS) LS.opClosed(this.team, op, phase === OpPhase.FAILED ? OpResult.FAILED : phase === OpPhase.CANCELLED ? OpResult.CANCELLED : why ? OpResult.SUCCEEDED : OpResult.REPLACED);
 690      const bus = (this.game as any).bus;
 691      if (bus && why) bus.emit('radio:op', this.team, 1, op.type, op.flag, phase === OpPhase.FAILED ? 1 : phase === OpPhase.CANCELLED ? 2 : 0);
 692      if (why) {
 693        op.opStatus = OpStatus.FINISHED;
 694        if (phase !== OpPhase.FAILED && phase !== OpPhase.CANCELLED) { op.std = StdPhase.FINISHING; op.pct[StdPhase.FINISHING] = 1; }
 695        const r = this.recordOf(op);
 696        r.outcome = `${phase === OpPhase.FAILED ? 'FAILED' : phase === OpPhase.CANCELLED ? 'CANCELLED' : 'DONE'}: ${why}`;
 697        (r as any).endedAt = time;
 698        this.history.push(r);
 699        if (this.history.length > 12) this.history.shift();
 700      }
 701      if (phase === OpPhase.FAILED) this.stats.failed++;
 702      else if (phase === OpPhase.CANCELLED) this.stats.cancelled++;
 703      else if (why) this.stats.succeeded++;
 704      if (why) this.note(`${PURPOSE_NAMES[op.purpose]} ${this.flagName(op.flag)} (${OP_NAMES[op.type]}) ${PHASE_NAMES[phase].toUpperCase()}: ${why}`);
 705    }
```

`src/ai/commander.ts:1298-1306`

```ts
1298    /** A squad leaves an operation on its own initiative (reported, so the operation sees its strength drop). */
1299    private withdraw(op: Operation, q: SquadBlackboard, time: number, why: string): void {
1300      q.opId = -1; q.order = Order.NONE;
1301      const home = this.refuge(q, time);
1302      q.recoverUntil = time + RECOVER_S; q.lastOpTarget = op.flag; q.lastOpEnd = time;
1303      if (home >= 0) { q.recoverX = this.game.capture.flags[home].x; q.recoverZ = this.game.capture.flags[home].z; } else { q.recoverX = q.cx; q.recoverZ = q.cz; }
1304      this.stats.withdrawals++;
1305      this.log(`${this.flagName(op.flag)} (${OP_NAMES[op.type]}): squad ${q.id} withdrew: ${why}`);
1306    }
```

`src/ai/commander.ts:1317-1340`

```ts
1317    /**
1318     * Re-justification (every 30 s): is the operation still worth what it ties
1319     * down? Returns true when it was closed.
1320     */
1321    private review(op: Operation, time: number): boolean {
1322      if (op.phase > OpPhase.MOVE_UP || op.type === OpType.SIEGE) return false;
1323      const est = this.enemyEst[op.flag];
1324      if (op.type === OpType.SECURE && est > 6 && op.phase === OpPhase.EXECUTE && this.closestSquad(op) > 120) {
1325        this.cooldown[op.flag] = time + 40;
1326        this.close(op, OpPhase.CANCELLED, `target reinforced (~${est.toFixed(0)}): needs a deliberate assault, not a detachment`);
1327        return true;
1328      }
1329      if (op.type === OpType.ASSAULT && op.required < est * 1.8 && this.opStrength(op) < est * 1.8 && time - op.start > 90) {
1330        const army = this.armyStrength();
1331        if (est * 2.4 > army * 0.6) {
1332          this.cooldown[op.flag] = time + 90;
1333          this.close(op, OpPhase.CANCELLED, `defence grew to ~${est.toFixed(0)}, more than we can concentrate (${army.toFixed(0)} in the field)`);
1334          return true;
1335        }
1336        op.required = Math.max(op.required, est * 2.4);
1337        this.log(`${this.flagName(op.flag)}: defence grew to ~${est.toFixed(0)}, raising the force to ${op.required.toFixed(0)}`);
1338      }
1339      return false;
1340    }
```

- **[UNREACHABLE]** The `SECURE` branch of `review` ("target reinforced, needs a deliberate assault") needs `phase === EXECUTE`, but the first line returns for every phase after `MOVE_UP`, and `SECURE` always opens in `EXECUTE`.

## 7.4 Exploitation

`src/ai/operations.ts:73-84`

```ts
  73  /**
  74   * Contemplating: chain into an exploitation (PRESSURE / CAPTURE of a weak neighbour) without going home, or
  75   * finish and ask for relief. @returns Q1–Q5 for the exploitation
  76   */
  77  export function exploitationAnswers(strengthPct: number, supplyPct: number, neighbourEnemy: number, neighbourDist: number, out: Float32Array): Float32Array {
  78    out[0] = neighbourDist < 700 ? 1 : 0;
  79    out[1] = neighbourEnemy <= 4 ? 1 : 0.3;
  80    out[2] = strengthPct >= 60 ? 1 : 0.2;
  81    out[3] = neighbourEnemy <= strengthPct / 20 ? 1 : 0.3;
  82    out[4] = supplyPct >= 45 ? 1 : 0;
  83    return out;
  84  }
```

`src/ai/commander.ts:1164-1206`

```ts
1164    /**
1165     * Contemplating: with strength and supply left and a weak objective next door, chain into an exploitation
1166     * (CAPTURE / PRESSURE) without returning to base; otherwise finish — leave a garrison and hand the rest back.
1167     */
1168    private contemplate(op: Operation, time: number): void {
1169      op.std = StdPhase.CONTEMPLATING; op.pct[StdPhase.CONSOLIDATING] = 1;
1170      const flags = this.game.capture.flags, fl = flags[op.flag];
1171      let alive = 0, ammo = 0;
1172      for (let i = 0; i < op.nsq; i++) { const q = this.squadById(op.squads[i]); if (q.opId === op.id) { alive += q.alive; ammo += q.ammoAvg * q.alive; } }
1173      const strengthPct = 100 * alive / Math.max(1, op.strengthAtStart), supplyPct = 100 * ammo / Math.max(1, alive);
1174      let best = -1, bd = 1e9;
1175      for (let f = 0; f < this.F; f++) {
1176        const o = flags[f];
1177        if (f === op.flag || o.base || o.owner === this.team || this.opOnFlag(f) || this.cooldown[f] > time) continue;
1178        const d = Math.hypot(o.x - fl.x, o.z - fl.z);
1179        if (d < bd) { bd = d; best = f; }
1180      }
1181      op.pct[StdPhase.CONTEMPLATING] = 1;
1182      if (best >= 0 && op.chain < 2) {
1183        exploitationAnswers(strengthPct, supplyPct, this.enemyEst[best], bd, A5C);
1184        const D = this.delib.begin(this.team + 900 + op.id, time, 0.55, 0);
1185        D.propose(0, 1); D.next();
1186        if (D.check(A5C[0], A5C[1], A5C[2], A5C[3], A5C[4]) === 0) {
1187          D.choose(0);
1188          // Leave the first squad as the garrison; the rest exploit straight on.
1189          const keep: number[] = [];
1190          for (let i = 0; i < op.nsq; i++) { const q = this.squadById(op.squads[i]); if (q.opId === op.id && q.alive >= 2) keep.push(q.id); }
1191          const garrison = keep.shift();
1192          if (garrison !== undefined) { const q = this.squadById(garrison); q.opId = -1; q.garrison = op.flag; q.garrisonT = time; q.order = Order.NONE; }
1193          for (const id of keep) { const q = this.squadById(id); q.opId = -1; }
1194          op.pct[StdPhase.FINISHING] = 1; op.std = StdPhase.FINISHING;
1195          this.close(op, OpPhase.DONE, `objective secured; exploiting on to ${flags[best].name} (${strengthPct.toFixed(0)} % strength, ${supplyPct.toFixed(0)} % supply)`);
1196          const nx = this.open(this.enemyEst[best] > 2 ? OpType.PRESSURE : OpType.SECURE, best, Math.max(4, this.enemyEst[best] * 2), `exploitation from ${fl.name}`, time);
1197          if (nx) { nx.chain = op.chain + 1; for (const id of keep) this.addSquad(nx, this.squadById(id), Task.MAIN); }
1198          return;
1199        }
1200        D.none();
1201      }
1202      op.std = StdPhase.FINISHING; op.pct[StdPhase.FINISHING] = 1;
1203      if (op.battalion >= 0) { const bm = (this.game as any).ai && (this.game as any).ai.battalions; if (bm) bm.detachAll(op.battalion); }
1204      if (op.nsq > 0) { const q = this.squadById(op.squads[0]); q.opId = -1; q.garrison = op.flag; q.garrisonT = time; q.order = Order.NONE; }
1205      this.close(op, OpPhase.DONE, `objective secured, garrison left${supplyPct < 45 ? ', relief requested (low supply)' : ''}`);
1206    }
```

- **[GAP]** An unseen enemy flag is estimated at 2.5 or more, so exploitation onto one always opens as `PRESSURE`, with the squads as `MAIN`. They are ordered to ATTACK the flag on foot, without geometry, retreat rule or assembly.
- **[GAP]** The limit of two chained exploitations is not firm. `close` frees the record and `open` takes the lowest free one. If that is the same record, its `chain` is set to 0 before the next line reads it, and the new chain is 1 again.

## 7.5 The player

`src/ai/commander.ts:1150-1162`

```ts
1150    /** Player enrolment: standing in the assembly area (≤ 18 m) for 2 s, or within 120 m of the force moving up. */
1151    private enrollPlayer(op: Operation, time: number): void {
1152      const p: any = this.game.player;
1153      if (op.playerJoined || !p || !p.alive || p.team !== this.team || !p.squad) return;
1154      const q = p.squad as SquadBlackboard;
1155      if (q.opId >= 0) return;
1156      let ok = false;
1157      if (op.phase === OpPhase.ASSEMBLE) {
1158        const gx = op.venue >= 0 ? op.venueX : op.stageX, gz = op.venue >= 0 ? op.venueZ : op.stageZ;
1159        if ((p.pos.x - gx) ** 2 + (p.pos.z - gz) ** 2 < 18 * 18) { p.enrollT = p.enrollT || time; ok = time - p.enrollT >= 2; } else p.enrollT = 0;
1160      } else ok = this.closestTo(op, p.pos.x, p.pos.z) < 120;
1161      if (ok && this.addSquad(op, q, Task.MAIN)) { op.playerJoined = true; this.log(`${this.flagName(op.flag)}: the player's squad joined ${OP_KIND_NAMES[op.kind]}`); }
1162    }
```


---

# 8. The 8 methods

Sections 1 to 7 apply to all of them. Each section below gives what is particular.

## 8.1 `SECURE` (0), shown as DIRECT CAPTURE

| Item | Value |
|---|---|
| Purpose, medium | CAPTURE, on-site |
| Trigger | not ours, no base, no ground operation on it; estimate ≤ 3.2, not contested by them, neutral or hardness < 1.2 |
| Required | held (enemy flag or estimate ≥ 1.5): max(8, (2 × estimate + 3) × mass); else max(4, 1.6 × estimate + 2) |
| Feasible | free strength within 450 (600 if held) ≥ 0.7 × required; as main effort ≥ 4 plus a free tank or IFV |
| Skipped | neutral, estimate < 1.5 and a squad of ours already on it or bound for it |
| Squads wanted | 1; from 8 required: max(strategy `squads`, required / 7), 2 to 4 |
| Vehicles | 1 armour if enemy armour, estimate ≥ 1.5, enemy flag, or no squad; else 0 |
| Start | EXECUTE at once, no venue, no preparation |
| Geometry | line of departure 120, attack position 95 |
| Squads in | ATTACK, radius 12; two or more squads go to their axes first and in together (§6.1 `toAxis`) |
| Fires | none called while it runs; only in the mid-assault review |
| Success | flag ours → CONSOLIDATE → garrison or exploitation |
| Failure | §5.5, §7.2. Cooldown by cause |

Also opened by exploitation (§7.4). The record flag of §4.1 hits this method.

## 8.2 `ASSAULT` (1)

| Item | Value |
|---|---|
| Purpose, medium | CAPTURE, mixed with fire support, else on-site |
| Trigger | the same flags as `SECURE`, when it is not light |
| Required | max(10, 2.6 × estimate × hardness × mass + 4); main effort max(10, 3 × estimate + 4) |
| Feasible | required ≤ 0.55 of the army and free + bound strength ≥ required × (0.8 + 0.3 × min(2, failed assemblies)); main effort 0.75 and 1.27 × the ceiling |
| Squads wanted | max(strategy `squads`, required / 7), 2 to 4 |
| Vehicles | armour 2 against armour; from estimate 4: up to 3; else 1; main effort at least 2. Air defence 1 if aircraft were seen in the last 120 s. Supply 1 from 14 required |
| Phases | all: ASSEMBLE, MOVE_UP, PREP, EXECUTE, CONSOLIDATE |
| Geometry | line of departure 165, attack position 95, flank ± 1.15 rad, support by fire 115 or 135 |
| Pincer | by strategy, or 3 or more squads without a support position |
| JOINT | another `ASSAULT` or `SIEGE` opened within 60 s on a flag within 550 |
| Fires | every 7 s in PREP, and in EXECUTE while the nearest squad is over 75 away |
| Smoke | two at 95, ± 0.25 rad, radius 13, 32 s, on EXECUTE |
| Escalation | §7.3: raises the required strength, or cancels when over 0.6 of the army is needed |

Also opened when a `SIEGE` is lifted (§8.5). An air element can join it (§8.4).

## 8.3 `PRESSURE` (2)

| Item | Value |
|---|---|
| Purpose, medium | ATTACK, mixed; remote when no armour is free |
| Trigger | enemy flag, estimate ≥ 3 |
| Worth | 0.5 × value × (1 + 0.3 × attempts) + 0.4 in a stalemate − 0.25 |
| Gate | 150 s since it was last under pressure; fire support must exist |
| Force | no infantry; armour 0 when remote, 2 from estimate 6, else 1 |
| Armour | stands 95 to 165 off (§6.4) |
| Ends | ours, or neutral (no cooldown), or estimate ≤ 0.6 of the start after 40 s, or 4 killed |
| Payoff | attempts − 1, hardness × 0.8 (not under 0.6), no cooldown: the capture that follows is cheaper |

`src/ai/commander.ts:1342-1367`

```ts
1342    /**
1343     * ATTACK by pressure: artillery / CAS and armour wear a hard objective down
1344     * from range for a while, so a later capture faces fewer defenders.
1345     */
1346    private updatePressure(op: Operation, time: number): void {
1347      const fl = this.game.capture.flags[op.flag], est = this.enemyEst[op.flag];
1348      this.pressuredAt[op.flag] = time;
1349      if (fl.owner === this.team) { this.close(op, OpPhase.DONE, `${fl.name} fell to us`); return; }
1350      if (fl.owner < 0) { this.cooldown[op.flag] = 0; this.close(op, OpPhase.DONE, `defence broken: ${fl.name} is neutral, open for capture`); return; }
1351      if (time > op.nextFireCall && fl.count[this.team] === 0) {
1352        op.nextFireCall = time + 12;
1353        this.radio.publish(RadioType.FIRE_MISSION, this.team, -1, -1, fl.x, fl.y, fl.z, -1, 3, time, 0, false);
1354        if (op.medium !== Medium.ON_SITE) {
1355          const m = this.radio.publish(RadioType.CAS_REQUEST, this.team, -1, -1, fl.x, fl.y, fl.z, -1, 3, time, 0, false);
1356          if (m) { m.vx = -Math.sin(op.mainYaw); m.vz = -Math.cos(op.mainYaw); }
1357        }
1358      }
1359      const killed = this.enemyLoss[op.flag] - op.killMark;
1360      op.progressPct = Math.min(1, Math.max(0, 1 - est / Math.max(1, op.enemyAtStart)) + killed * 0.08);
1361      if ((est <= op.enemyAtStart * 0.6 && time - op.start > 40) || killed >= 4) {
1362        this.attempts[op.flag] = Math.max(0, this.attempts[op.flag] - 1);
1363        this.hardness[op.flag] = Math.max(0.6, this.hardness[op.flag] * 0.8);
1364        this.cooldown[op.flag] = 0;
1365        this.close(op, OpPhase.DONE, `garrison worn down (~${op.enemyAtStart.toFixed(0)} → ~${est.toFixed(0)}, ~${killed.toFixed(0)} killed): ready for capture`);
1366      }
1367    }
```

- **[GAP]** `PRESSURE`: its reason text can say "wear it down with fires and armour", but Q5 asks for fire support only. A side with tanks and no artillery, attack helicopter or strike jet never opens it.
- It can also carry infantry in two cases, and then they attack the flag: after a pivot (§5.5) and by exploitation (§7.4).
- A pivoted operation keeps the purpose CAPTURE, so a stall ends it as a failure; an ordinary `PRESSURE` ends as done.

## 8.4 `AIR_ASSAULT` (3)

| Item | Value |
|---|---|
| Purpose, medium | CAPTURE, on-site |
| Number at once | strategy `air` (1 to 3) on our own landmass; offshore flags do not count |
| Lift | the helicopter whose load fits best, else a transport plane with its minimum load of men within 420 |
| Squad | nearest free within 420 of the aircraft, else 1600 (picked up in the field) |
| Worth of a flag | value × (enemy 1.6) × urgency − 0.5 − 0.25 × estimate, + 0.9 offshore, × strategy lean on our own landmass |
| Gate | no operation on it; over 200 from our nearest flag, or offshore; estimate ≤ 3.5 (offshore 6); not within 650 of the enemy base |
| Required | 4 |
| Plane instead of helicopter | none free, offshore, or over 1000 away |
| Landing | roof objective standing: fast rope; island: 45, 65 or 90 from the flag, slope ≤ 0.27; else 115 or 160 out, out of sight |
| Start | EXECUTE; squads are on AIRLIFT until everyone of the lift is out |
| Fails | "the air lift fell through": aircraft lost or gone, nobody aboard, nobody within 300 of the drop zone |
| After landing | as `SECURE`, without the mid-assault review |

An `ASSAULT` still forming up can get an air element instead (attempts > 0, hardness > 1.3 or estimate > 5): dropped behind the defenders.

`src/ai/commander.ts:2521-2631`

```ts
2521    /**
2522     * Air assault: a transport helicopter inserts a squad. Either onto the far
2523     * side of an assault objective that has already resisted (vertical
2524     * envelopment), or onto a weakly held flag deep behind the enemy line.
2525     */
2526    private planAir(time: number): void {
2527      // Measured with the lift-cancel rule put right: 33 of 40 operations were still air assaults of one squad, each tying
2528      // up men a ground attack needs. So many at a time and no more (tactics.ts DOCTRINE); islands only aircraft can
2529      // reach do not count.
2530      let airOps = 0;
2531      for (const op of this.ops) if (op.active && op.type === OpType.AIR_ASSAULT && this.onOurLandmass(op.flag)) airOps++;
2532      const airFull = airOps >= this.doctrine().air;
2533      let heli = this.pickLift(time), plane = this.orch.idlePlane(this.team);
2534      // (an aircraft for seventeen does not take off for two: it needs its minimum load within walking distance)
2535      if (plane >= 0) { const pv = this.game.vehicles.list[plane]; if (this.freeMenNear(pv.pos.x, pv.pos.z, 420, time) < this.orch.minLoad(pv)) plane = -1; }
2536      if (heli < 0 && plane < 0) return;
2537      let hv = this.game.vehicles.list[heli >= 0 ? heli : plane];
2538      const flags = this.game.capture.flags;
2539      // 1) Envelopment for an assault that is assembling or preparing.
2540      let target: Operation | null = null;
2541      for (const op of this.ops) {
2542        if (!op.active || op.type !== OpType.ASSAULT || op.heli >= 0 || op.phase > OpPhase.PREP) continue;
2543        if (this.nearEnemyBase(flags[op.flag].x, flags[op.flag].z, 650)) continue;
2544        if (this.attempts[op.flag] > 0 || this.hardness[op.flag] > 1.3 || this.enemyEst[op.flag] > 5) { target = op; break; }
2545      }
2546      // A squad near the aircraft walks to the pad; otherwise (later in the match everyone is forward) a free squad
2547      // out in the field, not in contact, is picked up where it stands.
2548      let squad = this.nearestFree(hv.pos.x, hv.pos.z, 420) || (heli >= 0 ? this.nearestFree(hv.pos.x, hv.pos.z, 1600) : null);
2549      if (!squad) return;
2550      // Envelopments are helicopter work (rear-area LZs close to the fight).
2551      if (target && heli >= 0) {
2552        const fl = flags[target.flag];
2553        // Drop zone in the defenders' rear (far side from the main axis), out of their sight and away from known enemies.
2554        if (!this.pickDropZone(fl, target.mainYaw + Math.PI, _p2)) return;
2555        target.dropX = _p2[0]; target.dropZ = _p2[1];
2556        const method = this.chooseInsert(target.dropX, target.dropZ, true);
2557        target.method = method;
2558        if (!this.orch.requestInsertion(heli, squad, target.dropX, target.dropZ, method, time)) return;
2559        target.heli = heli; target.airSquad = squad.id; target.airStart = time;
2560        this.addSquad(target, squad, Task.AIR);
2561        this.fillLift(target, time);
2562        this.stats.airInsertions++;
2563        this.note(`${fl.name}: air element (${INSERT_NAMES[method]}) into the defenders' rear to split the defence`);
2564        return;
2565      }
2566      // 2) Deep, weakly held flag — or one across the water (NOVEMBER), which only aircraft can reach. Each candidate
2567      // flag goes through Q1–Q5, most valuable first; Q6 moves on to the next one.
2568      const D = this.delib.begin(this.team + 10, time, 0.55, 0);
2569      for (let f = 0; f < this.F; f++) {
2570        const fl = flags[f];
2571        if (fl.owner === this.team || fl.base) continue;
2572        const offshore = !this.onOurLandmass(f);
2573        if (airFull && !offshore) continue;
2574        let near = 1e9;
2575        for (let o = 0; o < this.F; o++) if (flags[o].owner === this.team) near = Math.min(near, Math.hypot(flags[o].x - fl.x, flags[o].z - fl.z));
2576        // An objective only aircraft can reach comes first: nothing else will ever take it.
2577        D.propose(f, offshore ? 1000 + this.value[f] / (1 + this.enemyEst[f]) : this.value[f] * Math.min(near, 2000) / 200 / (1 + this.enemyEst[f]));
2578      }
2579      let best = -1, u = 0;
2580      for (let f = D.next(); f >= 0; f = D.next()) {
2581        const fl = flags[f], offshore = !this.onOurLandmass(f);
2582        let near = 1e9;
2583        for (let o = 0; o < this.F; o++) if (flags[o].owner === this.team) near = Math.min(near, Math.hypot(flags[o].x - fl.x, flags[o].z - fl.z));
2584        u = this.value[f] * (fl.owner === this.enemy ? 1.6 : 1) * this.urgency() - 0.5 - this.enemyEst[f] * 0.25 + (offshore ? 0.9 : 0);
2585        if (!offshore) { const WT = (this.game as any).ai && (this.game as any).ai.tactics; if (WT) u = WT.opBias(this.team, OpType.AIR_ASSAULT, u); }
2586        const bar = offshore ? 1 : this.threshold;
2587        // Q1 a flag to take that ground forces are not already taking; Q2 not a flag next to ours (walk there) nor
2588        // one with an operation on it; Q3 weakly held and worth the risk (judged against the base bar: it ties up one
2589        // helicopter and one squad, nothing a ground operation needs); Q4 not under the enemy base's air-defence
2590        // umbrella (helicopters were shot down roping in next to it); Q5 a lift and a squad for it.
2591        const r = D.check(true, !this.anyOpOn(f) && (near >= 200 || offshore),
2592          this.enemyEst[f] <= (offshore ? 6 : 3.5) ? clamp(0.5 + (u - bar), 0, 1) : 0,
2593          !this.nearEnemyBase(fl.x, fl.z, 650), heli >= 0 || plane >= 0);
2594        if (r === 0) { best = D.choose(f); break; }
2595      }
2596      if (best < 0) { D.none(); return; }
2597      const fl = flags[best];
2598      const offshoreBest = !this.onOurLandmass(best);
2599      const op = this.open(OpType.AIR_ASSAULT, best, 4, `deep and weakly held (~${this.enemyEst[best].toFixed(0)}), out of reach on foot: vertical envelopment (utility ${u.toFixed(2)})`, time);
2600      if (!op) return;
2601      // Landing zone: on the island, its helipad / the nearest clear ground within 90 m of the flag (so the
2602      // squad is inside the 180 m ring the moment it is down); a standing rooftop objective (MIKE): fast-rope
2603      // straight onto the roof; elsewhere the usual defilade LZ 115–160 m out.
2604      // Which aircraft: the transport plane for far or offshore objectives (or when no helicopter is free) —
2605      // paradrop, or an air-landed lift when an airstrip we can use is beside the objective.
2606      const usePlane = plane >= 0 && (heli < 0 || offshoreBest || Math.hypot(fl.x - hv.pos.x, fl.z - hv.pos.z) > 1000);
2607      if (usePlane) {
2608        heli = plane; hv = this.game.vehicles.list[plane];
2609        squad = this.nearestFree(hv.pos.x, hv.pos.z, 450);
2610        if (!squad) { this.close(op, OpPhase.DONE, ''); return; }
2611      }
2612      let method: number;
2613      if (usePlane) {
2614        if (!(this.onOurLandmass(best) ? this.pickDropZone(fl, Math.atan2(hv.pos.x - fl.x, hv.pos.z - fl.z), _p2) : this.pickIslandLz(fl, _p2))) { op.dropX = fl.x; op.dropZ = fl.z; }
2615        else { op.dropX = _p2[0]; op.dropZ = _p2[1]; }
2616        method = this.orch.planeMethod(this.team, fl.x, fl.z);
2617        this.stats.planeOps++;
2618      } else if ((fl as any).host && (fl as any).host.state < 2) { op.dropX = fl.x; op.dropZ = fl.z; method = Insert.ROPE; }
2619      else {
2620        if (!(this.onOurLandmass(best) ? this.pickDropZone(fl, Math.atan2(hv.pos.x - fl.x, hv.pos.z - fl.z), _p2) : this.pickIslandLz(fl, _p2))) { this.close(op, OpPhase.DONE, ''); return; }
2621        op.dropX = _p2[0]; op.dropZ = _p2[1];
2622        method = this.chooseInsert(op.dropX, op.dropZ, false);
2623      }
2624      op.method = method;
2625      if (!this.orch.requestInsertion(heli, squad, op.dropX, op.dropZ, method, time)) { this.close(op, OpPhase.DONE, ''); return; }
2626      op.heli = heli; op.airSquad = squad.id; op.airStart = time;
2627      this.addSquad(op, squad, Task.AIR);
2628      this.fillLift(op, time);
2629      this.stats.airInsertions++;
2630      squad = null;
2631    }
```

- **[GAP]** If an `ASSAULT` qualifies for an air element and no drop zone or insertion is found, the function returns. No separate air assault is weighed in that think.
- **[GAP]** The comment on the island landing zone says the squad is "inside the 180 m ring the moment it is down". A flag is captured from within 16 (`src/core/config.js:59`), so a squad landed 45 to 90 out still has to walk in.
- The stale record flag of §4.1 also applies.

`src/ai/commander.ts:2648-2666`

```ts
2648    /** The idle helicopter whose seats fit the men to hand best; a heavy one only when its minimum load is there. */
2649    private pickLift(time: number): number {
2650      let best = -1, bs = -1e9;
2651      for (const h of this.orch.idleTransports(this.team)) {
2652        const v = this.game.vehicles.list[h], seats = this.orch.seatsOf(v), min = this.orch.minLoad(v);
2653        const men = this.freeMenNear(v.pos.x, v.pos.z, 420, time);
2654        let load = Math.min(men, seats);
2655        if (load < Math.max(2, min)) {
2656          // Nobody at the pad: it goes out to a squad in the field.
2657          const q = this.nearestFree(v.pos.x, v.pos.z, 1600);
2658          if (!q) continue;
2659          load = Math.min(this.freeMenNear(q.cx, q.cz, 150, time), seats);
2660          if (load < Math.max(2, min)) continue;
2661        }
2662        const s = load / seats + load * 0.03;
2663        if (s > bs) { bs = s; best = h; }
2664      }
2665      return best;
2666    }
```

`src/ai/commander.ts:2668-2685`

```ts
2668    /** Spare seats on a lift that is still loading go to other free squads beside it (or at its landing zone). */
2669    private fillLift(op: Operation, time: number): void {
2670      if (op.heli < 0) return;
2671      const v = this.game.vehicles.list[op.heli], man = this.orch.manifests[op.heli];
2672      for (let room = this.orch.liftRoom(op.heli); room >= 2 && op.nsq < MAX_OP_SQUADS; room = this.orch.liftRoom(op.heli)) {
2673        const x = man.fieldPickup ? man.dismountX : v.pos.x, z = man.fieldPickup ? man.dismountZ : v.pos.z;
2674        let best: SquadBlackboard | null = null, bd = man.fieldPickup ? 150 : 300;
2675        for (const q of this.squads.squads) {
2676          if (!this.isFree(q) || q.dismounted < 1 || q.vehicle >= 0 || time < q.recoverUntil || this.inContact(q, time) || q.dismounted > room + 1) continue;
2677          const d = Math.hypot(q.cx - x, q.cz - z);
2678          if (d < bd) { bd = d; best = q; }
2679        }
2680        if (!best || !this.orch.joinInsertion(op.heli, best, time)) return;
2681        if (!this.addSquad(op, best, Task.AIR)) return;
2682        best.assignWhy = `shares the lift to ${this.flagName(op.flag)}`;
2683        this.stats.sharedLifts++;
2684      }
2685    }
```

`src/ai/commander.ts:2687-2707`

```ts
2687    /**
2688     * Drop zone 110–170 m from an objective: in defilade from the flag, clear of
2689     * reported enemies, preferably toward `prefYaw` (e.g. the defenders' rear),
2690     * on walkable ground. Never on top of the defenders.
2691     */
2692    private pickDropZone(fl: FlagLike, prefYaw: number, out: Float32Array): boolean {
2693      const t = this.game.map.terrain, oy = t.height(fl.x, fl.z) + 1.6;
2694      let best = -1e9;
2695      for (let a = 0; a < 12; a++) {
2696        const yaw = prefYaw + (a - 5.5) * 0.35;
2697        for (let r = 0; r < 2; r++) {
2698          const d = 115 + r * 45, x = fl.x + Math.sin(yaw) * d, z = fl.z + Math.cos(yaw) * d;
2699          if (!t.inBounds(x, z, 30) || this.game.nav.blocked(x, z)) continue;
2700          let s = Math.cos(yaw - prefYaw) * 0.6 + this.foliage.at(x, z) * 0.3;
2701          if (!terrainLos(t, this.foliage, fl.x, oy, fl.z, x, t.height(x, z) + 2, z)) s += 1.5;
2702          s -= this.enemiesNearPoint(x, z, 100) * 0.6;
2703          if (s > best) { best = s; out[0] = x; out[1] = z; }
2704        }
2705      }
2706      return best > -1e9;
2707    }
```

`src/ai/commander.ts:2723-2734`

```ts
2723    /** Landing zone close to an offshore objective: clear, walkable ground 40–90 m from the flag on its landmass. */
2724    private pickIslandLz(fl: FlagLike, out: Float32Array): boolean {
2725      const nav = this.game.nav as any, t = this.game.map.terrain;
2726      let best = -1e9;
2727      for (let a = 0; a < 16; a++) for (const d of [45, 65, 90]) {
2728        const yaw = (a / 16) * Math.PI * 2, x = fl.x + Math.sin(yaw) * d, z = fl.z + Math.cos(yaw) * d;
2729        if (nav.blocked(x, z) || !nav.sameLandmass(x, z, fl.x, fl.z) || (t as any).slope(x, z) > 0.27) continue;
2730        const s = -this.enemiesNearPoint(x, z, 80) - d / 100;
2731        if (s > best) { best = s; out[0] = x; out[1] = z; }
2732      }
2733      return best > -1e9;
2734    }
```

`src/ai/commander.ts:2709-2713`

```ts
2709    /** Within r of the enemy's base flag (its SAM / AA umbrella)? */
2710    private nearEnemyBase(x: number, z: number, r: number): boolean {
2711      for (const o of this.game.capture.flags) if (o.base && o.owner === this.enemy && (o.x - x) ** 2 + (o.z - z) ** 2 < r * r) return true;
2712      return false;
2713    }
```

The insertion method (`chooseInsert`) and the flight itself are in `ops-special.md` §4.3.

## 8.5 `SIEGE` (4)

| Item | Value |
|---|---|
| Purpose, medium | ATTACK, mixed with fire support, else on-site |
| Trigger | the enemy base is exposed; one at a time; not cooling down |
| Required | the smaller of max(8, 0.55 × army) and max(12, 2.2 × estimate + 6) |
| Squads | garrisons released two at a time while it forms |
| Target | an HQ building, chosen by `siegeTarget` |
| Phases | all but CONSOLIDATE |
| Orders | ATTACK, radius 18; attack position 60; fires on the HQ unless a squad of ours is within 45 |
| Success | every HQ destroyed |
| Failure | lost more than max(10, 1.1 × start), under 0.4 of the start left, after 60 s: cooldown 45 |
| Base no longer exposed | becomes an `ASSAULT` on the nearest flag not ours if strength ≥ 6, else done |

`src/ai/commander.ts:532-536`

```ts
 532    /** Endgame: the enemy trails by three or more objectives and its base buildings can be destroyed. */
 533    private enemyExposed(): boolean {
 534      const ph = this.game.capture.phase;
 535      return !!ph && ph[this.enemy] === 'siege';
 536    }
```

`src/ai/commander.ts:549-569`

```ts
 549    /** Picks the standing enemy HQ nearest to the operation's assembly area; false when none is left. */
 550    private siegeTarget(op: Operation): boolean {
 551      const map = this.game.map as any, base = map.bases ? map.bases[this.enemy] : null;
 552      if (!base) return false;
 553      let best = -1, bd = 1e12;
 554      for (const id of base.hq) {
 555        const b = map.buildings[id];
 556        if (b.state >= 2) continue;
 557        // Stay with the current target until it falls (no target hopping).
 558        if (id === op.hq) { best = id; break; }
 559        const d = (b.x - op.stageX) ** 2 + (b.z - op.stageZ) ** 2;
 560        if (d < bd) { bd = d; best = id; }
 561      }
 562      if (best < 0) return false;
 563      const b = map.buildings[best];
 564      op.hq = best;
 565      // Aim point: in front of the HQ wall facing the assembly area.
 566      const yaw = Math.atan2(op.stageX - b.x, op.stageZ - b.z), off = Math.max(b.w, b.d) / 2 + 4;
 567      op.tx = b.x + Math.sin(yaw) * off; op.tz = b.z + Math.cos(yaw) * off;
 568      return true;
 569    }
```

`src/ai/commander.ts:2442-2465`

```ts
2442    /**
2443     * Endgame: the enemy holds nothing and its base is exposed. One SIEGE
2444     * operation at a time, formed from free squads plus garrisons released from
2445     * safe rear flags at most two per think (flags next to the enemy base keep
2446     * theirs: that is where the defenders will try to break out). Ongoing
2447     * operations are never stripped, so the switch to the endgame is gradual.
2448     * @returns true when a siege was opened this think
2449     */
2450    private planSiege(time: number): boolean {
2451      if (!this.enemyExposed() || this.activeOps() >= MAX_OPS) return false;
2452      const bf = this.baseFlag(this.enemy);
2453      if (bf < 0 || time < this.cooldown[bf]) return false;
2454      for (const op of this.ops) if (op.active && op.type === OpType.SIEGE) return false;
2455      let army = 0;
2456      for (const q of this.squads.squads) if (q.team === this.team && q.kind === SquadKind.INFANTRY) army += q.alive;
2457      const est = this.enemyEst[bf];
2458      const required = Math.min(Math.max(8, army * 0.55), Math.max(12, est * 2.2 + 6));
2459      const op = this.open(OpType.SIEGE, bf, required, `they trail by three or more flags: base exposed, ~${est.toFixed(0)} defending; concentrating ${required.toFixed(0)} to destroy its HQ`, time);
2460      if (!op) return false;
2461      this.releaseGarrisons(op, 2);
2462      this.allocate(op, required, time);
2463      if (op.nsq === 0 && this.squadsReleasable(op) === 0) { this.close(op, OpPhase.DONE, ''); return false; }
2464      return true;
2465    }
```

`src/ai/commander.ts:1406-1432`

```ts
1406    /**
1407     * The enemy retook an objective, so its base is protected again: the siege
1408     * force does not disband, it turns on the objective they retook (or, if
1409     * there is nothing sensible to turn on, stands down).
1410     */
1411    private siegeLifted(op: Operation, time: number): void {
1412      const flags = this.game.capture.flags;
1413      let best = -1, bd = 1e12;
1414      for (let f = 0; f < this.F; f++) {
1415        const fl = flags[f];
1416        if (fl.base || fl.owner === this.team) continue;
1417        const d = (fl.x - op.stageX) ** 2 + (fl.z - op.stageZ) ** 2;
1418        if (d < bd) { bd = d; best = f; }
1419      }
1420      if (best < 0 || this.opStrength(op) < 6) { this.close(op, OpPhase.DONE, 'siege lifted: they retook an objective, base protected again'); return; }
1421      const est = this.enemyEst[best];
1422      op.type = OpType.ASSAULT; op.purpose = Purpose.CAPTURE; op.flag = best; op.hq = -1;
1423      op.required = Math.min(Math.max(10, est * 2.6 + 4), this.armyStrength() * 0.6);
1424      op.enemyAtStart = est; op.lossMark = this.myLoss[best]; op.bestV = this.progress(best); op.minDist = 1e9;
1425      op.venue = -1; op.venueWhy = 'field assembly area (re-tasked siege force)';
1426      this.planGeometry(op);
1427      op.phase = OpPhase.ASSEMBLE; op.phaseTime = time; op.marchLimit = 0; op.smoked = false; op.reviewAt = time + 30;
1428      op.deadline = time + 480;
1429      op.reason = `siege lifted when they retook ${flags[best].name}: same force turns on it`;
1430      this.stats.retargeted++;
1431      this.note(`SIEGE → CAPTURE ${flags[best].name}: they retook it and their base is protected again; the siege force (${this.opStrength(op).toFixed(0)}) turns on it`);
1432    }
```

`src/ai/commander.ts:1434-1456`

```ts
1434    /**
1435     * SIEGE in execution: keep the current HQ under fire until our troops close
1436     * on it, switch to the next HQ when it falls, turn on the objective they
1437     * retake if the base becomes protected again, fall back after ruinous losses.
1438     */
1439    private updateSiege(op: Operation, time: number, strength: number): void {
1440      if (!this.enemyExposed()) { this.siegeLifted(op, time); return; }
1441      const prev = op.hq;
1442      if (!this.siegeTarget(op)) { this.close(op, OpPhase.DONE, 'every HQ destroyed'); return; }
1443      if (op.hq !== prev) { op.progressAt = time; this.note(`SIEGE: HQ down, moving on to the next one`); }
1444      op.progressPct = 0.5 + 0.12 * (4 - this.hqStanding(this.enemy));
1445      let near = 1e9;
1446      for (let i = 0; i < op.nsq; i++) {
1447        const q = this.squadById(op.squads[i]);
1448        if (q.alive > 0 && q.dismounted > 0) near = Math.min(near, Math.hypot(q.cx - op.tx, q.cz - op.tz));
1449      }
1450      if (near > 55) this.callFires(op, time);
1451      const lost = this.myLoss[op.flag] - op.lossMark;
1452      if (lost > Math.max(10, op.strengthAtStart * 1.1) && strength < op.strengthAtStart * 0.4 && time - op.phaseTime > 60) {
1453        this.cooldown[op.flag] = time + 45;
1454        this.close(op, OpPhase.FAILED, `siege broken: lost ~${lost.toFixed(0)}, ${strength.toFixed(0)} left; regrouping`);
1455      }
1456    }
```

## 8.6 `STRIKE` (5)

| Item | Value |
|---|---|
| Purpose, medium | WEAKEN, remote |
| Trigger | an enemy vehicle (not an aircraft), crewed, with about 3 kills of ours (`killsBy`, fading), reported within 20 s |
| Worth | 0.45 × kills × (1.2 when behind) − 0.3 |
| Gate | the side has fire support; no operation on that target yet |
| Force | none: fire mission and CAS request, priority 3, every 10 s, unless a squad of ours is within 50 |
| Ends | destroyed: done. Not seen for 60 s: cancelled |

`src/ai/commander.ts:1369-1389`

```ts
1369    /**
1370     * WEAKEN an enemy asset (the battery, armour or air defence that keeps
1371     * killing us): STRIKE calls fire missions and CAS on its last known
1372     * position; HUNT sends armour and an AT team after it. Ends when it is
1373     * destroyed or nobody has seen it for a minute.
1374     */
1375    private updateWeaken(op: Operation, time: number): void {
1376      const list = this.game.vehicles.list, v = list[op.target - this.S];
1377      if (!v || !v.alive) { this.killsBy[op.target - this.S] = 0; this.close(op, OpPhase.DONE, `${v ? v.def.label : 'target'} destroyed`); return; }
1378      if (this.lastReport(op.target, _p2) < 20) { op.tx = _p2[0]; op.tz = _p2[1]; op.targetSeen = time; }
1379      if (time - op.targetSeen > 60) { this.close(op, OpPhase.CANCELLED, `lost track of the ${v.def.label}`); return; }
1380      op.progressPct = Math.min(0.9, 1 - v.health / v.def.health);
1381      if (op.type === OpType.STRIKE && time > op.nextFireCall) {
1382        op.nextFireCall = time + 10;
1383        // Not on our own people.
1384        for (const q of this.squads.squads) if (q.team === this.team && q.alive > 0 && (q.cx - op.tx) ** 2 + (q.cz - op.tz) ** 2 < 50 * 50) return;
1385        const y = this.game.map.terrain.height(op.tx, op.tz);
1386        this.radio.publish(RadioType.FIRE_MISSION, this.team, -1, -1, op.tx, y, op.tz, op.target, 3, time, 0, false);
1387        this.radio.publish(RadioType.CAS_REQUEST, this.team, -1, -1, op.tx, y, op.tz, op.target, 3, time, 0, false);
1388      }
1389    }
```

`src/ai/commander.ts:1391-1404`

```ts
1391    /** Age (s) of the latest contact report on target index t; writes its position. */
1392    private lastReport(t: number, out: Float32Array): number {
1393      let best = 1e9;
1394      const time = this.game.time;
1395      for (const q of this.squads.squads) {
1396        if (q.team !== this.team) continue;
1397        for (let k = 0; k < q.cTarget.length; k++) {
1398          if (q.cTarget[k] !== t) continue;
1399          const age = time - q.cT[k];
1400          if (age < best) { best = age; out[0] = q.cX[k]; out[1] = q.cZ[k]; }
1401        }
1402      }
1403      return best;
1404    }
```

## 8.7 `HUNT` (6)

| Item | Value |
|---|---|
| Purpose, medium | WEAKEN, on-site |
| Trigger | as `STRIKE`, worth −0.6 instead of −0.3 |
| Gate | the target is armour and one of our tanks or IFVs is free |
| Required | 6; squads within 600; one without a launcher counts as twice as far away; needs ammunition > 0.2 and a launcher or 4 men |
| Vehicles | 2 against two or more enemy armour, else 1; they work at 60 to 120 |
| Orders | ATTACK, radius 25, on the last reported place |
| Fires | none of its own |
| Ends | as `STRIKE` |

- **[GAP]** `HUNT`: the method is `fires ? STRIKE : HUNT`. While a side has any crewed artillery, attack helicopter or strike jet, no `HUNT` is ever a candidate.

## 8.8 `DEFEND` (7), shown as DEFENSE

| Item | Value |
|---|---|
| Purpose, medium | CAPTURE, on-site |
| Trigger | our flag threatened, enemies near ≥ strategy `hold`, no operation on it, fewer than 3 defences |
| Squads | strategy `posts` (2 to 4), within 600: the garrison first, then free ones |
| Start | EXECUTE at once; own limit 600 s, then the stall rule |
| Posts | 1st on the flag; 2nd 75 toward the threat; 3rd 55 to the side; 4th and on 65 behind |
| Orders | DEFEND, radius 14 |
| Refill | every 8 s, by whoever is free |
| Success | not threatened, no enemy near, for 20 s: the first squad stays as garrison |
| Failure | the flag falls |

A smaller threat does not open an operation; up to two squads are sent as reinforcements.

`src/ai/commander.ts:2185-2234`

```ts
2185    /**
2186     * Routine defence, no operation: a threatened flag draws the nearest
2187     * uncommitted squads (not in a fight elsewhere) as its garrison until we
2188     * roughly match what is massing there. Squads in operations are never
2189     * pulled.
2190     */
2191    private reinforce(time: number): void {
2192      const flags = this.game.capture.flags;
2193      for (let f = 0; f < this.F; f++) {
2194        if (!this.threatened(f)) continue;
2195        const fl = flags[f];
2196        let have = this.friendly[f];
2197        for (const q of this.squads.squads) {
2198          if (q.team === this.team && q.garrison === f && q.opId < 0 && (q.cx - fl.x) ** 2 + (q.cz - fl.z) ** 2 > 60 * 60) have += q.alive;
2199        }
2200        const need = this.enemyNear[f] * 1.2 + 1;
2201        let added = 0;
2202        while (have < need && added < 2) {
2203          const sq = this.squads.squads;
2204          const D = this.delib.begin(this.team + 30, time, 0.5, 0);
2205          for (let i = 0; i < sq.length; i++) {
2206            const q = sq[i];
2207            if (!this.isFree(q) || this.inContact(q, time) || !(this.game.nav as any).sameLandmass(q.cx, q.cz, fl.x, fl.z)) continue;
2208            const d = (q.cx - fl.x) ** 2 + (q.cz - fl.z) ** 2;
2209            if (d < 450 * 450) D.propose(i, -d);
2210          }
2211          let best: SquadBlackboard | null = null;
2212          for (let i = D.next(); i >= 0; i = D.next()) {
2213            const q = sq[i];
2214            // Q3: feeding one squad into a flag that is already lost to overwhelming numbers gains nothing; Q4: it
2215            // gets there before the flag falls; Q5: it can fight when it does.
2216            const r = D.check(true, have < need, clamp((have + q.alive) / Math.max(1, this.enemyNear[f] * 0.6), 0, 1),
2217              Math.hypot(q.cx - fl.x, q.cz - fl.z) / 3.5 < 150, q.alive >= 2 && q.ammoAvg > 0.15);
2218            if (r === 0) { D.choose(i); best = q; break; }
2219          }
2220          if (!best) { D.none(); break; }
2221          best.garrison = f; best.garrisonT = time; best.recoverUntil = 0;
2222          have += best.alive; added++;
2223        }
2224        // A serious threat (how many closing: the grand strategy's call) becomes a DEFENSE operation with squads of its own.
2225        if (this.enemyNear[f] >= this.doctrine().hold && !this.opOnFlag(f)) this.openDefence(f, need, time);
2226        if (added) {
2227          this.stats.reinforcements += added;
2228          if (time - this.reinfT[f] > 30) {
2229            this.reinfT[f] = time;
2230            this.log(`${fl.name} threatened (~${this.enemyNear[f].toFixed(0)} vs ${this.friendly[f].toFixed(0)}): ${added} squad${added > 1 ? 's' : ''} reinforce it (routine, no operation)`);
2231          }
2232        }
2233      }
2234    }
```

`src/ai/commander.ts:2236-2252`

```ts
2236    /**
2237     * Defence in depth of a threatened flag: a squad on the flag, a forward post 75 m out toward the enemy, a third on
2238     * the side they are not coming from, a reserve behind. Manned by its garrison first, then by free squads near.
2239     */
2240    private openDefence(f: number, need: number, time: number): void {
2241      let n = 0;
2242      for (const op of this.ops) if (op.active && op.type === OpType.DEFEND) n++;
2243      const fl = this.game.capture.flags[f];
2244      const pool = this.defenders(f, time);
2245      if (n >= MAX_DEFENDS || !pool.length) return;
2246      const op = this.open(OpType.DEFEND, f, need, `~${this.enemyNear[f].toFixed(0)} enemy closing on ${fl.name}`, time);
2247      if (!op) return;
2248      op.phase = OpPhase.EXECUTE; op.deadline = time + 600; op.want = this.doctrine().posts;
2249      op.mainYaw = this.threatYawAt(f, pool[0]);
2250      for (const q of pool) if (op.nsq < op.want) this.addSquad(op, q, this.postTask(op.nsq));
2251      this.stats.defences++;
2252    }
```

`src/ai/commander.ts:2257-2263`

```ts
2257    /** Squads that can man flag f: its garrison, whoever is there already (in contact or not), then free ones near, nearest first. */
2258    private defenders(f: number, time: number): SquadBlackboard[] {
2259      const fl = this.game.capture.flags[f], near = (q: SquadBlackboard) => (q.cx - fl.x) ** 2 + (q.cz - fl.z) ** 2;
2260      return this.squads.squads.filter((q) => q.team === this.team && q.kind === SquadKind.INFANTRY && q.opId < 0 && q.alive >= 2 && q.vehicle < 0 && !(q as any).held && !(q as any).sfName && q.order !== Order.AIRLIFT &&
2261        near(q) < 600 * 600 && (q.garrison === f || (this.isFree(q) && (near(q) < 150 * 150 || (!this.inContact(q, time) && time >= q.recoverUntil)) && (this.game.nav as any).sameLandmass(q.cx, q.cz, fl.x, fl.z))))
2262        .sort((a, b) => (b.garrison === f ? 1 : 0) - (a.garrison === f ? 1 : 0) || near(a) - near(b));
2263    }
```

`src/ai/commander.ts:2265-2275`

```ts
2265    /** Post of the i-th squad of a defence. */
2266    private defencePost(op: Operation, i: number, out: Float32Array | number[]): void {
2267      const fl = this.game.capture.flags[op.flag], T = this.game.map.terrain;
2268      out[0] = fl.x; out[1] = fl.z;
2269      if (i === 0) return;
2270      const yaw = op.mainYaw + (i === 1 ? 0 : i === 2 ? op.side * 1.6 : Math.PI), d = i === 1 ? 75 : i === 2 ? 55 : 65;
2271      for (let k = 0; k < 7; k++) {
2272        const a = yaw + ((k & 1) ? 1 : -1) * 0.22 * ((k + 1) >> 1), x = fl.x + Math.sin(a) * d, z = fl.z + Math.cos(a) * d;
2273        if (T.inBounds(x, z, 20) && !this.game.nav.blocked(x, z)) { out[0] = x; out[1] = z; return; }
2274      }
2275    }
```

`src/ai/commander.ts:1208-1236`

```ts
1208    /**
1209     * DEFENSE operation: a major threat to one of our flags (an estimated six or more closing) gets a formal
1210     * defence: the reinforcing squads hold it; Executing while it is contested, Consolidating once the threat has
1211     * gone, failed if the flag falls.
1212     */
1213    private updateDefend(op: Operation, time: number): void {
1214      const fl = this.game.capture.flags[op.flag];
1215      let alive = 0, near = 0;
1216      for (const q of this.squads.squads) if (q.team === this.team && (q.garrison === op.flag || q.opId === op.id) && q.alive > 0) { alive += q.alive; if ((q.cx - fl.x) ** 2 + (q.cz - fl.z) ** 2 < 100 * 100) near += q.alive; }
1217      op.pct[StdPhase.PLANNING] = 1; op.pct[StdPhase.ASSEMBLING] = 1;
1218      op.pct[StdPhase.LOCATING] = alive ? near / alive : 0;
1219      if (fl.owner !== this.team) { this.close(op, OpPhase.FAILED, `${fl.name} fell`); return; }
1220      // Posts still empty, or emptied: whoever has come free near by takes them (the squad on the flag first, then the forward post).
1221      if (time > op.volunteerAt + 8) {
1222        op.volunteerAt = time;
1223        let k = 0;
1224        for (let i = 0; i < op.nsq; i++) { const q = this.squadById(op.squads[i]); if (q.opId === op.id && q.alive > 0) { op.squads[k] = op.squads[i]; op.task[k] = this.postTask(k); k++; } }
1225        op.nsq = k;
1226        if (k < op.want) for (const q of this.defenders(op.flag, time)) { if (op.nsq >= op.want) break; this.addSquad(op, q, this.postTask(op.nsq)); }
1227      }
1228      if (this.threatened(op.flag)) { op.std = StdPhase.EXECUTING; op.pct[StdPhase.EXECUTING] = Math.min(1, this.friendly[op.flag] / Math.max(1, this.enemyNear[op.flag] * 1.2)); op.progressAt = time; return; }
1229      op.std = StdPhase.CONSOLIDATING;
1230      op.pct[StdPhase.CONSOLIDATING] = consolidatingPct(1, this.enemyNear[op.flag]);
1231      if (op.pct[StdPhase.CONSOLIDATING] >= 0.95 && time - op.progressAt > 20) {
1232        const stay = op.nsq ? this.squadById(op.squads[0]) : null, ours = !!stay && stay.opId === op.id && stay.alive > 0;
1233        this.close(op, OpPhase.DONE, `${fl.name} held; the threat has gone`);
1234        if (stay && ours) { stay.garrison = op.flag; stay.garrisonT = time; }
1235      }
1236    }
```

- No vehicle is committed to a defence, and no fires are called by it.

---

# 9. The 10 classifications

`src/ai/operations.ts:22-44`

```ts
  22  /**
  23   * Standard operation type from the commander's method and the situation it was planned in.
  24   * @param method commander OpType: 0 SECURE, 1 ASSAULT, 2 PRESSURE, 3 AIR_ASSAULT, 4 SIEGE, 5 STRIKE, 6 HUNT, 7 DEFEND
  25   * @param visibility 0..1 (fog / rain / dusk lower it) @param approachLessons failed approaches on this objective
  26   * @param relievesPocket the objective opens a corridor to a pocket of ours
  27   */
  28  export function classifyOperation(method: number, visibility: number, approachLessons: number, relievesPocket: boolean, pivoted: boolean): number {
  29    if (pivoted) return OpKind.BLOCKADE;
  30    switch (method) {
  31      case 0: return relievesPocket ? OpKind.RESCUE : visibility < 0.6 ? OpKind.SURPRISE_ATTACK : OpKind.CAPTURE;
  32      case 1: case 3: return relievesPocket ? OpKind.RESCUE : visibility < 0.6 ? OpKind.SURPRISE_ATTACK : approachLessons > 0 ? OpKind.FLANKING : OpKind.ASSAULT;
  33      case 2: return OpKind.PRESSURE;
  34      case 4: return OpKind.SIEGE;
  35      case 5: case 6: return OpKind.WEAKEN;
  36      case 7: return OpKind.DEFENSE;
  37      default: return OpKind.ASSAULT;
  38    }
  39  }
  40
  41  /** Utility bonus a candidate gets from the time / weather window (surprise attacks like fog, rain and dusk). */
  42  export function windowBonus(kind: number, visibility: number): number {
  43    return kind === OpKind.SURPRISE_ATTACK ? 0.35 * (1 - visibility) : 0;
  44  }
```

`src/ai/commander.ts:1030-1035`

```ts
1030    /** Visibility 0..1 now (EnvironmentState / atmosphere): fog, rain and dusk favour surprise attacks. */
1031    private visibility(): number {
1032      const env = (this.game as any).environment, atm = this.game.atmosphere;
1033      if (env && env.visibilityRangeMeters) return Math.min(1, env.visibilityRangeMeters / 600);
1034      return atm ? Math.min(1, atm.range) : 1;
1035    }
```

`src/ai/commander.ts:1037-1044`

```ts
1037    /** Taking flag f opens a corridor to a pocket of ours (frontline grid). */
1038    private relievesPocket(f: number): boolean {
1039      const F = (this.game as any).ai && (this.game as any).ai.frontline;
1040      if (!F || !F.counts || !F.counts.pocket[this.team]) return false;
1041      const fl = this.game.capture.flags[f];
1042      for (const q of this.squads.squads) if (q.team === this.team && q.alive > 0 && F.zoneAt(this.team, q.cx, q.cz) === 4 && Math.hypot(q.cx - fl.x, q.cz - fl.z) < 450) return true;
1043      return false;
1044    }
```

The classification changes four things only: the preferred roles (§4.4), the window bonus (§3), the wait for the dark (§4.7), and + 0.15 importance for `RESCUE` (display). Orders, force and phases follow the method.

| Kind | Set when | What it changes |
|---|---|---|
| `CAPTURE` (0) | `SECURE`, visibility ≥ 0.6, no pocket | roles: see `STD_PRIO_ROLES` |
| `SIEGE` (1) | method `SIEGE` | roles |
| `ASSAULT` (2) | `ASSAULT` or `AIR_ASSAULT` with none of the cases below | roles |
| `FLANKING` (3) | as above, after a failure to get through on this flag (`approach` > 0), or after a replan | roles; the approach itself is swung by §4.2, not by this kind |
| `SURPRISE_ATTACK` (4) | visibility < 0.6, or a stealth window is waited for | + 0.35 × (1 − visibility) worth; roles |
| `DEFENSE` (5) | method `DEFEND` | roles are not used: `openDefence` does not call `allocate` |
| `PRESSURE` (6) | method `PRESSURE` | no infantry, so no roles |
| `WEAKEN` (7) | `STRIKE`, `HUNT` | roles for `HUNT` |
| `BLOCKADE` (8) | the mid-assault pivot | §5.5 |
| `RESCUE` (9) | squads of ours are in a pocket by the flag | roles; no wait for the dark |

- **[LABEL]** `FLANKING` and `SURPRISE_ATTACK` give no order of their own: no route, silence or hold-fire comes with the name.
- **[STUB]** `RESCUE` gives no order to the squads in the pocket, no corridor and no link-up test. It is an ordinary attack on the flag.
- **[DEAD]** The `STD_PRIO_ROLES` rows for `DEFENSE` and `PRESSURE` are never used to pick a squad. The one for `BLOCKADE` can be: a pivoted main effort that stalls is reinforced once by `allocate`.


---

# 10. The 7 grand strategies

`src/ai/tactics.ts:18-59`

```ts
  18  export const Tactic = {
  19    // 9 squad / vehicle micro-tactics
  20    BOUNDING_OVERWATCH: 0, MARCHING_FIRE: 1, CENTER_PEEL: 2, RECON_BY_FIRE: 3, TANK_DESANT: 4, SHOOT_AND_SCOOT: 5,
  21    TRENCH_RAID: 6, SOSRA_BREACH: 7, CREEPING_BARRAGE: 8,
  22    // 9 battalion operational geometries
  23    SINGLE_ENVELOPMENT: 9, PINCER: 10, OBLIQUE_ORDER: 11, INVERTED_WEDGE: 12, DEFEAT_IN_DETAIL: 13, SWARMING: 14,
  24    SKIRMISHING: 15, DEFENSE_IN_DEPTH: 16, AIR_INTERDICTION: 17,
  25    // 7 theatre grand strategies
  26    MANEUVER: 18, ATTRITION: 19, FABIAN: 20, BSIA: 21, INKSPOT: 22, COUNTERMEASURE: 23, GUERRILLA: 24,
  27  } as const;
  28  export const TACTIC_COUNT = 25;
  29  export const TACTIC_NAMES = ['Bounding Overwatch', 'Marching Fire', 'Center Peel', 'Recon by Fire', 'Tank Desant', 'Shoot and Scoot',
  30    'Modern Trench Raiding', 'SOSRA Breaching', 'Creeping Barrage',
  31    'Single Envelopment', 'Pincer Movement', 'Oblique Order', 'Inverted Wedge', 'Defeat in Detail', 'Swarming', 'Skirmishing',
  32    'Defense in Depth', 'Air Interdiction',
  33    'Maneuver Warfare', 'Attrition Warfare', 'Fabian Strategy', 'BSIA', 'Inkspot Strategy', 'Countermeasure Warfare', 'Guerrilla Warfare'];
  34  export const TACTIC_TIER = (k: number): number => (k < 9 ? 0 : k < 18 ? 1 : 2);
  35
  36  /** Commander operation types (commander.ts OpType). */
  37  const OT = { SECURE: 0, ASSAULT: 1, PRESSURE: 2, AIR_ASSAULT: 3, SIEGE: 4, STRIKE: 5, HUNT: 6, DEFEND: 7 } as const;
  38  /**
  39   * What each grand strategy means for the theater commander (commander.ts doctrine()).
  40   *  - lean: worth of an operation by type (×, index by OpType): it moves the utility, its benefit answer and the choice;
  41   *  - bar: how much more (or less) an attack on the ground must be worth before it is launched;
  42   *  - mass: force wanted against a defence of a given strength (×); squads: how many squads an attack brings;
  43   *  - pincer: the second squad comes in from the far side instead of the flank;
  44   *  - wing: extra worth of the flags on the side the effort is on, taken off those on the refused side (oblique order);
  45   *  - deep: how little distance from our own lines counts against an objective (1 as usual, below 1 deeper);
  46   *  - hold / posts: enemies closing on a flag of ours before its defence becomes an operation, and squads given to it;
  47   *  - air: air assaults under way at the same time (islands not counted).
  48   */
  49  export interface Doctrine { lean: readonly number[]; bar: number; mass: number; squads: number; pincer: boolean; wing: number; deep: number; hold: number; posts: number; air: number }
  50  export const DOCTRINE: readonly Doctrine[] = [
  51    //                          SECURE ASLT PRESS AIR  SIEGE STRIK HUNT DEF
  52    /* MANEUVER       */{ lean: [1.2, 1.15, 0.7, 1.25, 0.9, 1.0, 0.9, 0.8], bar: -0.15, mass: 0.9, squads: 3, pincer: true, wing: 0.35, deep: 0.8, hold: 5, posts: 2, air: 3 },
  53    /* ATTRITION      */{ lean: [0.9, 1.1, 1.35, 0.75, 1.25, 1.15, 1.1, 1.0], bar: 0, mass: 1.35, squads: 4, pincer: false, wing: 0, deep: 1, hold: 4, posts: 3, air: 1 },
  54    /* FABIAN         */{ lean: [0.85, 0.65, 1.15, 0.7, 0.7, 1.25, 1.2, 1.5], bar: 0.3, mass: 1.15, squads: 2, pincer: false, wing: 0, deep: 1.25, hold: 2, posts: 4, air: 1 },
  55    /* BSIA           */{ lean: [1.25, 0.9, 0.8, 1.1, 0.9, 1.05, 0.9, 0.9], bar: -0.1, mass: 0.85, squads: 2, pincer: true, wing: 0.2, deep: 0.65, hold: 5, posts: 2, air: 2 },
  56    /* INKSPOT        */{ lean: [1.2, 1.0, 0.9, 0.6, 0.9, 0.9, 0.9, 1.3], bar: 0, mass: 1.15, squads: 3, pincer: false, wing: 0, deep: 1.8, hold: 2.5, posts: 3, air: 1 },
  57    /* COUNTERMEASURE */{ lean: [0.95, 0.9, 1.1, 0.7, 0.9, 1.5, 1.35, 1.1], bar: 0.1, mass: 1.0, squads: 2, pincer: false, wing: 0, deep: 1, hold: 4, posts: 3, air: 1 },
  58    /* GUERRILLA      */{ lean: [1.0, 0.6, 1.2, 1.15, 0.6, 1.4, 1.4, 0.8], bar: 0.1, mass: 0.7, squads: 2, pincer: true, wing: 0, deep: 0.6, hold: 6, posts: 2, air: 3 },
  59  ];
```

`src/ai/commander.ts:1652-1655`

```ts
1652    private doctrine(): Doctrine {
1653      const WT = (this.game as any).ai && (this.game as any).ai.tactics;
1654      return WT ? WT.doctrine(this.team) : DOCTRINE[1];
1655    }
```

## 10.1 What each number does

| Field | Effect |
|---|---|
| `lean` | multiplies the worth of a candidate by method (divides it when the worth is negative), and moves its benefit answer by 1.5 × the change |
| `bar` | added to the launch bar |
| `mass` | multiplies the required strength of `SECURE` (held) and `ASSAULT` |
| `squads` | least number of squads for an attack |
| `pincer` | plans the second axis from the far side |
| `wing` | extra worth for flags on the chosen wing |
| `deep` | how far a flag's distance counts against it |
| `hold` | enemies near our flag that open a `DEFEND` |
| `posts` | squads in a `DEFEND` |
| `air` | air assaults at once |

`src/ai/tactics.ts:85-92`

```ts
  85    /** Commander hook: leans an operation's utility toward the side's grand strategy (DOCTRINE lean). */
  86    opBias(team: number, type: number, u: number): number {
  87      const k = this.strategy[team];
  88      if (k < 0 || type < 0 || type > 7) return u;
  89      this.stats.opBiased++;
  90      const m = DOCTRINE[k].lean[type];
  91      return u >= 0 ? u * m : u / m;
  92    }
```

`src/ai/commander.ts:1657-1663`

```ts
1657    /** −1 / +1: the side of the line between the two bases a point lies on (0 near the middle). */
1658    private wingOf(x: number, z: number): number {
1659      const B = (this.game.map as any).bases, a = B[this.team], b = B[this.enemy];
1660      if (!a || !b) return 0;
1661      const ax = b.x - a.x, az = b.z - a.z, l = Math.hypot(ax, az) || 1, side = ((x - a.x) * az - (z - a.z) * ax) / l;
1662      return Math.abs(side) < 80 ? 0 : Math.sign(side);
1663    }
```

`src/ai/commander.ts:1665-1676`

```ts
1665    /** Oblique order: the wing the effort is on, the one with more to win against fewer defenders; kept for 4 minutes. */
1666    private pickWing(time: number): number {
1667      if (time < this.wingUntil) return this.wing;
1668      const flags = this.game.capture.flags, s = [0, 0];
1669      for (let f = 0; f < this.F; f++) {
1670        if (flags[f].owner === this.team || flags[f].base || !this.onOurLandmass(f)) continue;
1671        const w = this.wingOf(flags[f].x, flags[f].z);
1672        if (w) s[w > 0 ? 1 : 0] += this.value[f] / (1 + this.enemyEst[f] * 0.3);
1673      }
1674      this.wing = s[1] >= s[0] ? 1 : -1; this.wingUntil = time + 240;
1675      return this.wing;
1676    }
```

## 10.2 The seven

| Strategy | Asked for when | Worth before the benefit and temper factors |
|---|---|---|
| `MANEUVER` (18) | strength > 0.9 (Q1 0.95), they hold a flag | 0.65 + 0.35 × min(1.5, strength) |
| `ATTRITION` (19) | artillery + aircraft > 2, some artillery | 0.7 + 0.05 × min(5, artillery) |
| `FABIAN` (20) | strength or tickets < 0.9, strength < 1.05 | 1 + 0.8 × max(0, 1 − worse) |
| `BSIA` (21) | stock < 0.4 | 0.7 + 0.7 × (1 − stock) |
| `INKSPOT` (22) | flags ≥ theirs | 0.9 + 0.02 × flags + 0.06 × lead |
| `COUNTERMEASURE` (23) | their artillery + aircraft > 2, and we have radar or air defence | 0.7 + 0.6 × (outgunned − 0.7), 0 to 1.2 |
| `GUERRILLA` (24) | strength < 0.8, special forces alive | 0.8 + 0.1 × min(5, teams) |

`src/ai/tactics.ts:319-369`

```ts
 319    /**
 320     * Each of the seven strategies is weighed through the same Q1–Q6 gate as everything else: why (the situation that
 321     * calls for it), necessary (no better-placed alternative), benefit, outcome (can it work with what the side has),
 322     * resources. The highest passing utility is the side's strategy for the next minute.
 323     */
 324    private chooseStrategy(team: number, time: number): void {
 325      const g = this.game, cap = g.capture, ai = g.ai;
 326      const alive = [0, 0];
 327      for (const s of g.soldiers) if (s.alive) alive[s.team]++;
 328      const strength = alive[team] / Math.max(1, alive[1 - team]);
 329      const tickets = cap.tickets[team] / Math.max(1, cap.tickets[1 - team]);
 330      const flags = cap.owned(team), enemyFlags = cap.owned(1 - team);
 331      let air = 0, arty = 0, sf = 0, radar = 0, enemyAir = 0, enemyArty = 0;
 332      for (const v of g.vehicles.list) {
 333        if (!v.alive || !v.occupied) continue;
 334        const mine = v.team === team;
 335        if (v.isAircraft) { if (mine) air++; else enemyAir++; }
 336        if (v.def.role === 'artillery') { if (mine) arty++; else enemyArty++; }
 337        if (mine && (v.def.type === 'radar' || v.def.role === 'aa')) radar++;
 338      }
 339      for (const q of ai.squads.squads) if (q.alive && q.team === team && q.sfName) sf++;
 340      const L = g.logistics;
 341      let stock = 0.5;
 342      if (L && L.locations) { let c = 0, m = 0; for (const loc of L.locations) { if (loc.hq >= 0 || L.owner(loc) !== team) continue; c += loc.current; m += loc.max; } stock = m > 0 ? c / m : 0.5; }
 343      const D = this.delib;
 344      D.begin(team, time, 0.6, 0);
 345      const U = this.strategyUtil, o = team * 7;
 346      const prop = (k: number, why: number, nec: number, ben: number, out: number, res: number, u: number) => {
 347        ANS[0] = why; ANS[1] = nec; ANS[2] = ben; ANS[3] = out; ANS[4] = res;
 348        U[o + k] = D.check(why, nec, ben, out, res) === 0 ? u * (0.5 + 0.5 * ben) : 0;
 349      };
 350      // (each is worth most in the situation it is meant for, and none by the mere number of things in the match: an island
 351      // full of aircraft made countermeasure the answer to everything, 54 minutes of 60)
 352      const lead = flags - enemyFlags, worse = Math.min(strength, tickets), outgunned = (enemyAir + enemyArty) / Math.max(1, air + arty);
 353      prop(0, strength > 0.95 ? 1 : 0.4, enemyFlags > 0 ? 1 : 0.3, Math.min(1, 0.4 + (air + arty) * 0.08), strength > 0.9 ? 1 : 0.2, 1, 0.65 + 0.35 * Math.min(1.5, strength));
 354      prop(1, arty + air > 2 ? 1 : 0.4, 1, Math.min(1, 0.3 + arty * 0.15), 1, arty > 0 ? 1 : 0.4, 0.7 + 0.05 * Math.min(5, arty));
 355      prop(2, worse < 0.9 ? 1 : 0.2, strength < 1.05 ? 1 : 0.3, 0.8, 1, 1, 1 + 0.8 * Math.max(0, 1 - worse));
 356      prop(3, stock < 0.4 ? 1 : 0.35, 1, 0.75, 1, 1, 0.7 + 0.7 * (1 - stock));
 357      prop(4, flags >= enemyFlags ? 1 : 0.5, 1, 0.7, flags > 0 ? 1 : 0, 1, 0.9 + 0.02 * flags + 0.06 * Math.max(0, lead));
 358      prop(5, enemyAir + enemyArty > 2 ? 1 : 0.3, radar > 0 ? 1 : 0.4, 0.75, radar > 0 ? 1 : 0.3, 1, 0.7 + 0.6 * Math.max(0, Math.min(1.2, outgunned - 0.7)));
 359      prop(6, strength < 0.8 ? 1 : 0.35, sf > 0 ? 1 : 0.3, 0.7, sf > 0 ? 1 : 0.2, sf > 0 ? 1 : 0.3, 0.8 + 0.1 * Math.min(5, sf));
 360      // Two commanders do not judge the same situation alike; and one who has got nowhere with a plan for four minutes
 361      // (no more flags than when he took it up) tries another.
 362      for (let k = 0; k < 7; k++) U[o + k] *= this.temper[o + k];
 363      const cur = this.strategy[team];
 364      if (time - this.since[team] > 240) { if (flags <= this.ownAt[team]) this.staleTo[team] = time + 240; else { this.since[team] = time; this.ownAt[team] = flags; } }
 365      if (time < this.staleTo[team]) U[o + (this.stale[team] < 0 ? (this.stale[team] = cur) : this.stale[team])] *= 0.75; else this.stale[team] = -1;
 366      let best = this.strategy[team], bu = U[o + best] * 1.08; // hysteresis: keep the current one unless clearly beaten
 367      for (let k = 0; k < 7; k++) if (U[o + k] > bu) { bu = U[o + k]; best = k; }
 368      if (best !== this.strategy[team]) { this.strategy[team] = best; this.stats.strategySwitches++; this.since[team] = time; this.ownAt[team] = flags; }
 369    }
```

- Each side starts on `ATTRITION`. The first choice is made at the first tick, then every 60 s.
- The one in force gets × 1.08. After 240 s without more flags than at its start it gets × 0.75.
- **[GAP]** `tactics.ts` `reset` leaves the strategy clocks (`since`, `ownAt`, `stale`, `staleTo`), the tempers and the barrage and breach timers as they were: a second match in the same session starts with old ones.
- **[GAP]** The strategy tempers are drawn with `Math.random`, not with the seeded generator (`st.rng`) of the rest of the AI. A run repeats only when `Math.random` itself is replaced, which `src/main.js:24` and the test tools do for a fixed seed.
- **[LABEL]** A strategy changes scores, force and numbers of posts only. "Fabian", "Guerrilla" and "BSIA" bring no withdrawal rule, no raids on supply and no rationing of their own.
- `GUERRILLA`: there are two special forces teams a side, so its worth is at most 1.0.

`src/ai/tactics.ts:94-110`

```ts
  94    update(dt: number): void {
  95      this.acc += dt;
  96      if (this.acc < 1) return;
  97      const step = this.acc; this.acc = 0;
  98      this.stats.ticks++;
  99      const g = this.game, time = g.time;
 100      for (let i = 0; i < this.active.length; i++) this.active[i] = 0;
 101      this.squadTactics();
 102      this.vehicleTactics();
 103      for (let team = 0; team < 2; team++) {
 104        this.geometry(team, time);
 105        if (time - this.stratAt[team] > 60) { this.stratAt[team] = time; this.chooseStrategy(team, time); }
 106        this.active[team * TACTIC_COUNT + 18 + this.strategy[team]] = 1;
 107      }
 108      for (let i = 0; i < this.active.length; i++) if (this.active[i]) { if (this.seconds[i] === 0 || !this._was[i]) this.episodes[i]++; this.seconds[i] += step; }
 109      this._was.set(this.active);
 110    }
```

---

# 11. Battalions and their `Doctrine`

This `Doctrine` (`battalion.ts`) is another thing than the `DOCTRINE` table of §10.

`src/ai/battalion.ts:1-89`

```ts
   1  /**
   2   * Emergent battalions (Milestone 4). Squads deploy independently; a battalion is not a roster but something that
   3   * forms when squads keep fighting together: close in space or on the same road, on the same objective, with
   4   * complementary arms, and trusting each other. It takes its doctrinal identity from what it is made of right now,
   5   * absorbs squads that join its fight, cross-attaches specialist sections for an operation, and splinters,
   6   * amalgamates or dissolves as the battle goes. Capacity is pre-allocated for MM1 (16 slots); M4 runs 4 per side.
   7   *
   8   * Pure scoring functions first (unit-tested), then the manager that keeps the typed arrays and reads the squads.
   9   */
  10
  11  import { Archetype, ARCHETYPE_OF, Logistics, RadioType, hash01 } from './types.ts';
  12  import type { GameLike } from './types.ts';
  13  import { Deliberation, Domain } from './deliberation.ts';
  14
  15  export const MAX_BATTALIONS = 16;
  16  export const ACTIVE_BATTALIONS_PER_SIDE = 8;
  17  export const MAX_BN_SQUADS = 5;
  18  export const MAX_SQUADS = 64;
  19  /** Affinity that, held for 12 s, makes a battalion; operational bubble; splinter distance. */
  20  export const FORM_AFFINITY = 0.62, FORM_HOLD = 12, BUBBLE = 140, SPLINTER_DIST = 350, SPLINTER_HOLD = 30;
  21
  22  export const Doctrine = { MOT_RIF: 0, HVY_ARM: 1, MCN_RCN: 2, AIR_ASLT: 3, ARTY_AD: 4, TAC_AIR: 5, LOG_ENG: 6, SPEC_OPS: 7 } as const;
  23  export const DOCTRINE_NAMES = ['MOT-RIF', 'HVY-ARM', 'MCN-RCN', 'AIR-ASLT', 'ARTY-AD', 'TAC-AIR', 'LOG-ENG', 'SPEC-OPS'];
  24
  25  /**
  26   * Four-factor affinity of two squads (0..1): spatial / corridor proximity 0.35, shared tactical intent 0.30,
  27   * combined-arms synergy 0.20, social & command trust 0.15.
  28   * @param dist metres between the squads; @param sameRoad on the same road / valley flow (corridor)
  29   * @param sameObjective same flag / operation / defended sector; @param nearObjectives objectives within 200 m
  30   * @param synergy 0..1 complementary force mix; @param trust 0..1 mean cohesion × shared engagements
  31   */
  32  export function squadAffinity(dist: number, sameRoad: boolean, staged: boolean, sameObjective: boolean, nearObjectives: boolean, synergy: number, trust: number): number {
  33    const spatial = staged ? 1 : Math.max(0, 1 - dist / 180) * (sameRoad ? 1 : 0.85) + (sameRoad && dist < 400 ? 0.15 : 0);
  34    const intent = sameObjective ? 1 : nearObjectives ? 0.5 : 0;
  35    return 0.35 * Math.min(1, spatial) + 0.3 * intent + 0.2 * Math.max(0, Math.min(1, synergy)) + 0.15 * Math.max(0, Math.min(1, trust));
  36  }
  37
  38  /** Complementary mix of two squads' force bits (infantry / armour / recon / fires / logistics / air / SF). */
  39  export const Arm = { INF: 1, ARMOR: 2, IFV: 4, RECON: 8, FIRES: 16, LOGI: 32, AIRLIFT: 64, AIR: 128, SF: 256, AD: 512, MEDICAL: 1024 } as const;
  40  export function synergy(a: number, b: number): number {
  41    if (a === b) return 0.3;
  42    let s = 0.35;
  43    if ((a & Arm.INF && b & (Arm.ARMOR | Arm.IFV)) || (b & Arm.INF && a & (Arm.ARMOR | Arm.IFV))) s += 0.45;
  44    if ((a | b) & Arm.RECON) s += 0.15;
  45    if ((a | b) & Arm.FIRES) s += 0.15;
  46    if ((a | b) & (Arm.LOGI | Arm.MEDICAL)) s += 0.1;
  47    return Math.min(1, s);
  48  }
  49
  50  /**
  51   * Doctrinal archetype from live composition (counts across the battalion's squads and their vehicles).
  52   * Recomputed continuously: a HVY-ARM battalion that loses its tanks and absorbs rifle squads becomes MOT-RIF.
  53   */
  54  export function classifyDoctrine(c: { infantry: number; tanks: number; ifv: number; recon: number; scouts: number; airlift: number; artillery: number; ad: number; air: number; logi: number; engineers: number; sfTeams: number; squads: number }): number {
  55    if (c.sfTeams >= 2 && c.sfTeams * 2 >= c.squads) return Doctrine.SPEC_OPS;
  56    if (c.air >= 2 && c.infantry === 0) return Doctrine.TAC_AIR;
  57    if (c.airlift > 0 && c.infantry > 0) return Doctrine.AIR_ASLT;
  58    if (c.tanks >= 2) return Doctrine.HVY_ARM;
  59    if (c.artillery + c.ad >= 2 && c.artillery + c.ad >= c.tanks + c.ifv) return Doctrine.ARTY_AD;
  60    if (c.recon + c.scouts >= 3 && c.recon + c.scouts >= c.infantry / 2) return Doctrine.MCN_RCN;
  61    if (c.logi + c.engineers >= Math.max(3, c.infantry * 0.6)) return Doctrine.LOG_ENG;
  62    return Doctrine.MOT_RIF;
  63  }
  64
  65  /** Readiness telemetry, 0..100 each. */
  66  export function readiness(aliveNow: number, aliveAtForm: number, moraleMean: number, compactness: number, ammoMean: number, vehHealthMean: number, out: Float32Array): Float32Array {
  67    out[0] = 100 * Math.min(1, aliveNow / Math.max(1, aliveAtForm));
  68    out[1] = 100 * Math.max(0, Math.min(1, 0.6 * moraleMean + 0.4 * compactness));
  69    out[2] = 100 * Math.max(0, Math.min(1, ammoMean));
  70    out[3] = 100 * Math.max(0, Math.min(1, vehHealthMean));
  71    return out;
  72  }
  73
  74  /**
  75   * Strategic reserve importance (0..1): how much rides on the next minutes for a side. Our base exposed, our last
  76   * objectives threatened, or the decisive window when the enemy is down to its last ones (or its base is exposed).
  77   */
  78  export function reserveImportance(ownFlags: number, theirFlags: number, ownExposed: boolean, enemyExposed: boolean, threatened: number, hqThreat: number): number {
  79    let i = 0.2;
  80    if (ownExposed) i = 1;
  81    else if (enemyExposed) i = Math.max(i, 0.9);
  82    // Down to our last objectives while they hold most of the map (not the empty opening, when nobody holds much).
  83    if (ownFlags <= 2 && theirFlags >= 5) i = Math.max(i, 0.85);
  84    if (theirFlags <= 1 && ownFlags >= 6) i = Math.max(i, 0.82);
  85    i = Math.max(i, Math.min(0.95, 0.25 + 0.12 * threatened + 0.5 * (Number.isFinite(hqThreat) ? hqThreat : 0)));
  86    return Math.min(1, i);
  87  }
  88
  89  // ---------------------------------------------------------------- the manager
```

| Doctrine | Rule, first that holds |
|---|---|
| `SPEC_OPS` | 2 or more special forces teams, at least half of its squads |
| `TAC_AIR` | 2 or more combat aircraft, no infantry |
| `AIR_ASLT` | an airlift and infantry |
| `HVY_ARM` | 2 or more tanks |
| `ARTY_AD` | 2 or more fires, at least as many as tanks and IFVs |
| `MCN_RCN` | IFVs and scouts, 3 or more, at least half the infantry |
| `LOG_ENG` | supply and engineers, at least max(3, 0.6 × infantry) |
| `MOT_RIF` | everything else |

- **[LABEL]** No code outside `battalion.ts` reads a battalion's doctrine. It goes into notes and the panel. It changes no order, force or target.
- **[UNREACHABLE]** `SPEC_OPS`: joining and forming both skip special forces squads (`Arm.SF`), and the commander's `isFree` keeps them off standard operations, so a drafted battalion never holds two. By reading; no run was made.
- **[GAP]** `battalion.ts`: the header comment says four battalions a side are active; the constant is 8.

What a battalion does do:

`src/ai/battalion.ts:140-342`

```ts
 140    private readonly moraleOf: (qid: number) => number;
 141    private readonly shake: (q: any, by: number) => void;
 142    private seq = [0, 0];
 143
 144    constructor(game: GameLike, squads: () => any[], morale: (qid: number) => number, shake: (q: any, by: number) => void = () => {}) {
 145      this.game = game; this.sq = squads; this.moraleOf = morale; this.shake = shake;
 146    }
 147
 148    private note(t: string): void { this.log.push(`${this.game.time.toFixed(0)}s ${t}`); if (this.log.length > 80) this.log.shift(); }
 149
 150    activeOn(team: number): number { let n = 0; for (let b = 0; b < MAX_BATTALIONS; b++) if (this.active[b] && this.team[b] === team) n++; return n; }
 151
 152    /** Force bits and position of a squad (crews: the vehicles they man). */
 153    private readSquad(q: any): void {
 154      const g = this.game, i = q.id;
 155      let x = 0, z = 0, n = 0, bits = 0, scouts = 0, mortar = 0, eng = 0;
 156      for (let k = 0; k < q.count; k++) {
 157        const s: any = g.soldiers[q.members[k]];
 158        if (!s.alive) continue;
 159        x += s.pos.x; z += s.pos.z; n++;
 160        if (s.role === 6 || s.role === 12) scouts++;
 161        if (s.role === 11) mortar++;
 162        if (s.role === 3 || s.role === 4 || s.role === 5) eng++;
 163        const v = s.vehicle;
 164        if (v) bits |= this.vehicleArm(v.def.type);
 165      }
 166      if (q.kind === 0) bits |= Arm.INF;
 167      if (q.sf >= 0 && q.sfName) bits |= Arm.SF;
 168      if (scouts >= 2) bits |= Arm.RECON;
 169      if (mortar >= 1) bits |= Arm.FIRES;
 170      if (eng >= 3) bits |= Arm.LOGI;
 171      const vid = q.vehicle >= 0 ? q.vehicle : q.transport;
 172      if (vid >= 0 && g.vehicles.list[vid]) bits |= this.vehicleArm(g.vehicles.list[vid].def.type);
 173      this.arms[i] = bits; this.salive[i] = n;
 174      if (n) { this.sx[i] = x / n; this.sz[i] = z / n; }
 175    }
 176
 177    private vehicleArm(type: string): number {
 178      switch (ARCHETYPE_OF[type]) {
 179        case A.MBT: case A.HT: return Arm.ARMOR;
 180        case A.IFV: case A.APC: return type === 'tigr' ? Arm.RECON : Arm.IFV;
 181        case A.LT: return Arm.RECON;
 182        case A.TRANSPORT_HELI: case A.TRANSPORT_PLANE: return Arm.AIRLIFT;
 183        case A.ATTACK_HELI: case A.STRIKE_JET: case A.FIGHTER: return Arm.AIR;
 184        case A.MLRS: case A.HOWITZER: return Arm.FIRES;
 185        case A.SAM: case A.SPAAG: return Arm.AD;
 186        case A.SUPPLY: case A.TRUCK: return Arm.LOGI;
 187        case A.MEDEVAC: return Arm.MEDICAL;
 188        default: return 0;
 189      }
 190    }
 191
 192    private objectiveKey(q: any): number {
 193      if (q.opId >= 0) return 1000 + q.opId;
 194      if (q.garrison >= 0) return 100 + q.garrison;
 195      const flags = this.game.capture.flags;
 196      return q.objective ? flags.indexOf(q.objective) : -1;
 197    }
 198
 199    private eligibleSquad(q: any): boolean {
 200      // Strategic reserves are not battalion material until committed; prisoners' squads, empty squads neither.
 201      return q && q.id < MAX_SQUADS && q.alive > 0 && !q.reserveHeld && this.salive[q.id] > 0;
 202    }
 203
 204    affinityOf(a: any, b: any): number {
 205      const d = Math.hypot(this.sx[a.id] - this.sx[b.id], this.sz[a.id] - this.sz[b.id]);
 206      const ka = this.objectiveKey(a), kb = this.objectiveKey(b);
 207      const sameObj = ka >= 0 && ka === kb;
 208      let near = false;
 209      if (!sameObj && a.objective && b.objective) near = Math.hypot(a.objective.x - b.objective.x, a.objective.z - b.objective.z) < 200;
 210      const T = this.game.map.terrain;
 211      const road = T.roadAt(this.sx[a.id], this.sz[a.id]) > 0.3 && T.roadAt(this.sx[b.id], this.sz[b.id]) > 0.3 && Math.abs((a.heading || 0) - (b.heading || 0)) < 0.6;
 212      const staged = a.stagedFor >= 0 && a.stagedFor === b.stagedFor;
 213      const trust = 0.5 * (this.moraleOf(a.id) + this.moraleOf(b.id)) * (a.cT && b.cT ? 1 : 0.8);
 214      return squadAffinity(d, road, staged, sameObj, near, synergy(this.arms[a.id], this.arms[b.id]), trust);
 215    }
 216
 217    /** Commander drafted squads into one multi-squad operation at an assembly zone: they form a battalion at once. */
 218    draft(team: number, ids: number[], why: string): number {
 219      const sqs = this.sq();
 220      const free = ids.filter((id) => sqs[id] && this.squadBn[id] < 0 && this.eligibleSquad(sqs[id]));
 221      if (free.length < 2) return -1;
 222      const b = this.form(team, free.slice(0, MAX_BN_SQUADS), `drafted for ${why}`);
 223      if (b >= 0) this.stats.formedByDraft++;
 224      return b;
 225    }
 226
 227    private form(team: number, ids: number[], why: string): number {
 228      if (this.activeOn(team) >= ACTIVE_BATTALIONS_PER_SIDE) return -1;
 229      let b = -1;
 230      for (let i = 0; i < MAX_BATTALIONS; i++) if (!this.active[i]) { b = i; break; }
 231      if (b < 0) return -1;
 232      this.active[b] = 1; this.team[b] = team; this.nsq[b] = 0; this.formedT[b] = this.game.time; this.cohesionShock[b] = 0;
 233      for (let k = 0; k < MAX_BN_SQUADS; k++) this.squads[b * MAX_BN_SQUADS + k] = -1;
 234      for (let k = 0; k < 3; k++) this.sections[b * 3 + k] = -1;
 235      let alive = 0;
 236      for (const id of ids) { this.add(b, id); alive += this.salive[id]; }
 237      this.aliveAtForm[b] = Math.max(1, alive);
 238      this.seq[team]++;
 239      this.elect(b, false);
 240      this.reclassify(b);
 241      this.names[b] = `${team ? 'T' : 'P'}-${this.seq[team]} ${DOCTRINE_NAMES[this.doctrine[b]]}`;
 242      this.stats.formed++;
 243      this.note(`${this.names[b]} battalion formed from squads ${ids.join(', ')} (${why}); commander ${this.cmdName(b)}`);
 244      return b;
 245    }
 246
 247    private add(b: number, id: number): boolean {
 248      const n = this.nsq[b];
 249      if (n >= MAX_BN_SQUADS) return false;
 250      this.squads[b * MAX_BN_SQUADS + n] = id; this.nsq[b] = n + 1;
 251      this.squadBn[id] = b; this.isolatedT[id] = 0;
 252      const q = this.sq()[id]; if (q) q.battalionId = b;
 253      return true;
 254    }
 255
 256    private remove(b: number, id: number): void {
 257      const base = b * MAX_BN_SQUADS, n = this.nsq[b];
 258      for (let k = 0; k < n; k++) if (this.squads[base + k] === id) {
 259        this.squads[base + k] = this.squads[base + n - 1]; this.squads[base + n - 1] = -1; this.nsq[b] = n - 1; break;
 260      }
 261      if (this.squadBn[id] === b) this.squadBn[id] = -1;
 262      const q = this.sq()[id]; if (q) q.battalionId = -1;
 263    }
 264
 265    private cmdName(b: number): string {
 266      const s: any = this.cmdSoldier[b] >= 0 ? this.game.soldiers[this.cmdSoldier[b]] : null;
 267      return s ? `${this.nsq[b] >= 3 ? 'Lt. Col.' : 'Maj.'} (${s.callsign} ${s.id})` : 'none';
 268    }
 269
 270    /**
 271     * Its commander was killed, or lies wounded (most are hit that way first and die of it). Until his successor has the squads on the net again (the longer the more of them there are)
 272     * they start no attack and go on with none (commander.ts setOrder), join no operation and call for no fires; and the men who
 273     * were near him are shaken.
 274     */
 275    private decapitate(b: number, time: number): void {
 276      const g = this.game, sqs = this.sq(), until = time + REORG_KILLED + REORG_SQUAD * this.nsq[b], dead: any = g.soldiers[this.cmdSoldier[b]];
 277      this.reorgUntil[b] = until;
 278      this.cohesionShock[b] = Math.min(40, this.cohesionShock[b] + 25);
 279      for (let k = 0; k < this.nsq[b]; k++) {
 280        const q = sqs[this.squads[b * MAX_BN_SQUADS + k]];
 281        if (!q) continue;
 282        q.reorgUntil = until;
 283        const near = Math.hypot(this.sx[q.id] - dead.pos.x, this.sz[q.id] - dead.pos.z);
 284        if (near < 250) this.shake(q, 0.25 * (1 - near / 500));
 285      }
 286      this.stats.decapitated++;
 287      this.note(`${this.names[b]}: commander ${dead.callsign} ${dead.id} struck down; ${this.nsq[b]} squads without orders for ${(until - time).toFixed(0)} s`);
 288    }
 289
 290    /** Highest-ranking surviving squad leader: kills, survival and seniority; succession costs a radio re-org. */
 291    private elect(b: number, succession: boolean): void {
 292      const g = this.game, sqs = this.sq();
 293      let best = -1, bq = -1, bs = -1;
 294      for (let k = 0; k < this.nsq[b]; k++) {
 295        const q = sqs[this.squads[b * MAX_BN_SQUADS + k]];
 296        if (!q || q.leader < 0) continue;
 297        const s: any = g.soldiers[q.leader];
 298        if (!s.alive || s.pow || s.downed || s.vehicle && s.vehicle.def.medical) continue;
 299        const score = (s.kills || 0) * 2 + (q.kind === 0 ? 3 : 0) + hash01(s.id, 77);
 300        if (score > bs) { bs = score; best = s.id; bq = q.id; }
 301      }
 302      const was = this.cmdSoldier[b];
 303      this.cmdSoldier[b] = best; this.cmdSquad[b] = bq;
 304      if (succession && best >= 0 && best !== was) {
 305        this.stats.successions++;
 306        this.reorgUntil[b] = Math.max(this.reorgUntil[b], g.time + 4 + 4 * hash01(b, Math.floor(g.time)));
 307        this.cohesionShock[b] = Math.min(30, this.cohesionShock[b] + 10);
 308        this.note(`${this.names[b]}: commander lost; ${this.cmdName(b)} takes command after a radio re-org`);
 309      }
 310    }
 311
 312    private reclassify(b: number): void {
 313      const g = this.game, sqs = this.sq(), list = g.vehicles.list;
 314      const c = { infantry: 0, tanks: 0, ifv: 0, recon: 0, scouts: 0, airlift: 0, artillery: 0, ad: 0, air: 0, logi: 0, engineers: 0, sfTeams: 0, squads: this.nsq[b] };
 315      for (let k = 0; k < this.nsq[b]; k++) {
 316        const q = sqs[this.squads[b * MAX_BN_SQUADS + k]];
 317        if (!q) continue;
 318        const a = this.arms[q.id];
 319        if (a & Arm.INF) c.infantry++;
 320        if (a & Arm.SF) c.sfTeams++;
 321        if (a & Arm.RECON) c.scouts += 2;
 322        if (a & Arm.LOGI) c.engineers++;
 323        for (let m = 0; m < q.count; m++) {
 324          const s: any = g.soldiers[q.members[m]];
 325          if (!s.alive || !s.vehicle || s.seat !== 0) continue;
 326          const arch = ARCHETYPE_OF[s.vehicle.def.type];
 327          if (arch === A.MBT || arch === A.HT) c.tanks++; else if (arch === A.IFV || arch === A.APC) c.ifv++; else if (arch === A.LT) c.recon++;
 328          else if (arch === A.TRANSPORT_HELI || arch === A.TRANSPORT_PLANE) c.airlift++; else if (arch === A.MLRS || arch === A.HOWITZER) c.artillery++;
 329          else if (arch === A.SAM || arch === A.SPAAG) c.ad++; else if (arch === A.ATTACK_HELI || arch === A.STRIKE_JET || arch === A.FIGHTER) c.air++;
 330          else if (arch === A.SUPPLY || arch === A.TRUCK || arch === A.MEDEVAC) c.logi++;
 331        }
 332        const vid = q.vehicle >= 0 ? q.vehicle : q.transport;
 333        if (q.kind === 0 && vid >= 0 && list[vid]) { const arch = ARCHETYPE_OF[list[vid].def.type]; if (arch === A.TRANSPORT_HELI || arch === A.TRANSPORT_PLANE) c.airlift++; }
 334      }
 335      const d = classifyDoctrine(c);
 336      if (this.active[b] && this.names[b] && d !== this.doctrine[b]) {
 337        this.stats.reclassified++;
 338        this.note(`${this.names[b]} now fights as ${DOCTRINE_NAMES[d]} (${c.tanks} tanks, ${c.ifv} IFV/APC, ${c.infantry} rifle squads, ${c.airlift} airlift)`);
 339        this.names[b] = this.names[b].replace(/ [A-Z-]+$/, ` ${DOCTRINE_NAMES[d]}`);
 340      }
 341      this.doctrine[b] = d;
 342    }
```

`src/ai/battalion.ts:344-488`

```ts
 344    /** Every 2.5 s. */
 345    tick(time: number, radio: any): void {
 346      const g = this.game, sqs = this.sq();
 347      for (const q of sqs) if (q && q.id < MAX_SQUADS) this.readSquad(q);
 348      // Existing battalions: membership, splinters, telemetry, succession, absorption, amalgamation.
 349      for (let b = 0; b < MAX_BATTALIONS; b++) {
 350        if (!this.active[b]) continue;
 351        const base = b * MAX_BN_SQUADS;
 352        for (let k = this.nsq[b] - 1; k >= 0; k--) { const id = this.squads[base + k], q = sqs[id]; if (!q || !this.eligibleSquad(q)) this.remove(b, id); }
 353        if (this.nsq[b] === 0) { this.dissolve(b, 'no squads left'); continue; }
 354        let x = 0, z = 0, w = 0, alive = 0, morale = 0, ammo = 0, spread = 0;
 355        for (let k = 0; k < this.nsq[b]; k++) { const id = this.squads[base + k], n = this.salive[id]; x += this.sx[id] * n; z += this.sz[id] * n; w += n; }
 356        this.cx[b] = x / Math.max(1, w); this.cz[b] = z / Math.max(1, w);
 357        // Splinter: cut off > 350 m from the rest with the enemy between, for 30 s.
 358        for (let k = this.nsq[b] - 1; k >= 0; k--) {
 359          const id = this.squads[base + k], d = Math.hypot(this.sx[id] - this.cx[b], this.sz[id] - this.cz[b]);
 360          const B = (g as any).ai && (g as any).ai.board;
 361          const between = B ? B.strengthNear(this.team[b], (this.sx[id] + this.cx[b]) / 2, (this.sz[id] + this.cz[b]) / 2, 150, time, 30) : 0;
 362          if (d > SPLINTER_DIST && between >= 2) this.isolatedT[id] += 2.5; else this.isolatedT[id] = 0;
 363          if (this.isolatedT[id] > SPLINTER_HOLD && this.nsq[b] > 1) { this.remove(b, id); this.stats.splinters++; this.note(`${this.names[b]}: squad ${id} cut off ${d.toFixed(0)} m away behind enemy ground — fights on independently`); }
 364        }
 365        for (let k = 0; k < this.nsq[b]; k++) {
 366          const id = this.squads[base + k], q = sqs[id];
 367          alive += this.salive[id]; morale += this.moraleOf(id) * this.salive[id]; ammo += (q.ammoAvg ?? 1) * this.salive[id];
 368          spread += Math.hypot(this.sx[id] - this.cx[b], this.sz[id] - this.cz[b]);
 369        }
 370        let vh = 0, vn = 0;
 371        for (const v of g.vehicles.list) {
 372          if (!v.alive || !v.occupied || v.team !== this.team[b] || v.isAircraft) continue;
 373          const d0 = v.driver as any;
 374          if (!d0 || !d0.squad || this.squadBn[d0.squad.id] !== b) continue;
 375          vh += v.health / v.def.health; vn++;
 376        }
 377        readiness(alive, this.aliveAtForm[b], morale / Math.max(1, alive), Math.max(0, 1 - spread / Math.max(1, this.nsq[b]) / 250), ammo / Math.max(1, alive), vn ? vh / vn : 1, RD);
 378        this.cohesionShock[b] = Math.max(0, this.cohesionShock[b] - 0.5);
 379        this.strengthPct[b] = RD[0]; this.cohesionPct[b] = Math.max(0, RD[1] - this.cohesionShock[b]); this.supplyPct[b] = RD[2]; this.armorReadinessPct[b] = vn ? RD[3] : 100;
 380        // Command succession.
 381        const c: any = this.cmdSoldier[b] >= 0 ? g.soldiers[this.cmdSoldier[b]] : null;
 382        if (!c || !c.alive || c.pow || c.downed || (c.vehicle && c.vehicle.def.medical)) { if (c && (!c.alive || c.downed)) this.decapitate(b, time); this.elect(b, true); }
 383        this.reclassify(b);
 384        // Telemetry thresholds file routine duties with logistics (radio tickets, no theater slot).
 385        if (radio && this.supplyPct[b] < 45 && time > this.nextSupplyReq[b]) {
 386          this.nextSupplyReq[b] = time + 60;
 387          if (radio.publish(RadioType.LOGISTICS_REQUEST, this.team[b], this.cmdSoldier[b], this.cmdSquad[b], this.cx[b], 0, this.cz[b], -1, 2, time, Logistics.AMMO)) this.stats.supplyRequests++;
 388          const net = (g as any).ai && (g as any).ai.groundNet; if (net) net.send(net.T.RESUPPLY_REQ, this.team[b], this.cmdSoldier[b], b, this.cx[b], this.cz[b], 2, time);
 389        }
 390        if (radio && this.armorReadinessPct[b] < 50 && time > this.nextRepairReq[b]) {
 391          this.nextRepairReq[b] = time + 75;
 392          if (radio.publish(RadioType.LOGISTICS_REQUEST, this.team[b], this.cmdSoldier[b], this.cmdSquad[b], this.cx[b], 0, this.cz[b], -1, 2, time, Logistics.REPAIR)) this.stats.repairRequests++;
 393        }
 394        // Amalgamation / dissolution below 25 % strength or down to one depleted squad.
 395        if (this.strengthPct[b] < 25 || (this.nsq[b] <= 1 && this.salive[this.squads[base]] <= 3)) this.amalgamate(b);
 396      }
 397      // Absorption: independent squads in a battalion's 140 m bubble weigh joining (Q1–Q6).
 398      for (const q of sqs) {
 399        if (!q || q.id >= MAX_SQUADS || this.squadBn[q.id] >= 0 || !this.eligibleSquad(q) || (this.arms[q.id] & Arm.SF)) continue;
 400        for (let b = 0; b < MAX_BATTALIONS; b++) {
 401          if (!this.active[b] || this.team[b] !== q.team || this.nsq[b] >= MAX_BN_SQUADS) continue;
 402          const d = Math.hypot(this.sx[q.id] - this.cx[b], this.sz[q.id] - this.cz[b]);
 403          if (d > BUBBLE) continue;
 404          // Q1 a shared fight · Q2 not already on its own operation elsewhere · Q3 mutual fire support worth more than
 405          // independent flanking · Q4 the battalion still has fight in it · Q5 room in it.
 406          let aff = 0;
 407          for (let k = 0; k < this.nsq[b]; k++) aff = Math.max(aff, this.affinityOf(q, sqs[this.squads[b * MAX_BN_SQUADS + k]]));
 408          const D = this.D.begin(q.id + 11000, time, 0.5, q.suppressionAvg || 0);
 409          D.propose(0, aff); D.next();
 410          if (D.check(aff > 0.45, q.opId < 0 || this.anyInOp(b, q.opId), 0.4 + aff * 0.6, this.strengthPct[b] > 30, true) !== 0) { D.none(); this.stats.joinDeclined++; continue; }
 411          D.choose(0);
 412          this.add(b, q.id); this.stats.joined++;
 413          this.note(`${this.names[b]}: squad ${q.id} joins its fight (affinity ${aff.toFixed(2)}, ${d.toFixed(0)} m)`);
 414          break;
 415        }
 416      }
 417      // Coalescence: independent pairs holding a formation-grade affinity for 12 s.
 418      const list: number[] = [];
 419      for (const q of sqs) if (q && q.id < MAX_SQUADS && this.squadBn[q.id] < 0 && this.eligibleSquad(q) && !(this.arms[q.id] & Arm.SF)) list.push(q.id);
 420      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
 421        const a = sqs[list[i]], b2 = sqs[list[j]], k = list[i] * MAX_SQUADS + list[j];
 422        if (a.team !== b2.team || this.squadBn[a.id] >= 0 || this.squadBn[b2.id] >= 0) { this.pairT[k] = 0; continue; }
 423        const aff = this.affinityOf(a, b2);
 424        this.pairT[k] = aff >= FORM_AFFINITY ? this.pairT[k] + 2.5 : 0;
 425        if (this.pairT[k] >= FORM_HOLD && this.activeOn(a.team) < ACTIVE_BATTALIONS_PER_SIDE) {
 426          const ids = [a.id, b2.id];
 427          for (const id of list) if (ids.length < MAX_BN_SQUADS && id !== a.id && id !== b2.id && sqs[id].team === a.team && this.squadBn[id] < 0 && this.affinityOf(a, sqs[id]) >= FORM_AFFINITY) ids.push(id);
 428          this.form(a.team, ids, `fought together for ${this.pairT[k].toFixed(0)} s (affinity ${aff.toFixed(2)})`);
 429          this.pairT[k] = 0;
 430        }
 431      }
 432    }
 433
 434    private anyInOp(b: number, opId: number): boolean {
 435      const sqs = this.sq();
 436      for (let k = 0; k < this.nsq[b]; k++) if (sqs[this.squads[b * MAX_BN_SQUADS + k]].opId === opId) return true;
 437      return false;
 438    }
 439
 440    /** Survivors merge into the nearest friendly battalion with room (within 400 m), else the battalion dissolves. */
 441    private amalgamate(b: number): void {
 442      let best = -1, bd = 400;
 443      for (let o = 0; o < MAX_BATTALIONS; o++) {
 444        if (o === b || !this.active[o] || this.team[o] !== this.team[b] || this.nsq[o] + this.nsq[b] > MAX_BN_SQUADS) continue;
 445        const d = Math.hypot(this.cx[o] - this.cx[b], this.cz[o] - this.cz[b]);
 446        if (d < bd) { bd = d; best = o; }
 447      }
 448      if (best >= 0) {
 449        const ids: number[] = [];
 450        for (let k = 0; k < this.nsq[b]; k++) ids.push(this.squads[b * MAX_BN_SQUADS + k]);
 451        for (const id of ids) { this.remove(b, id); this.add(best, id); }
 452        this.aliveAtForm[best] += 0;
 453        this.stats.amalgamated++;
 454        this.note(`${this.names[b]} (strength ${this.strengthPct[b].toFixed(0)} %) amalgamated into ${this.names[best]}`);
 455        this.active[b] = 0; this.team[b] = -1;
 456        return;
 457      }
 458      this.dissolve(b, `strength ${this.strengthPct[b].toFixed(0)} %`);
 459    }
 460
 461    private dissolve(b: number, why: string): void {
 462      for (let k = this.nsq[b] - 1; k >= 0; k--) this.remove(b, this.squads[b * MAX_BN_SQUADS + k]);
 463      this.stats.dissolved++;
 464      this.note(`${this.names[b]} dissolved (${why}); its slot is free`);
 465      this.active[b] = 0; this.team[b] = -1;
 466    }
 467
 468    /** Cross-attaches a specialist section (vehicle id) to a battalion for an operation. */
 469    attach(b: number, vehicle: number): boolean {
 470      for (let k = 0; k < 3; k++) if (this.sections[b * 3 + k] === vehicle) return true;
 471      for (let k = 0; k < 3; k++) if (this.sections[b * 3 + k] < 0) { this.sections[b * 3 + k] = vehicle; this.stats.sectionsAttached++; return true; }
 472      return false;
 473    }
 474    detachAll(b: number): void { for (let k = 0; k < 3; k++) this.sections[b * 3 + k] = -1; }
 475    /** Battalion a vehicle is attached to (-1). */
 476    sectionOf(vehicle: number): number { for (let i = 0; i < MAX_BATTALIONS * 3; i++) if (this.sections[i] === vehicle && this.active[(i / 3) | 0]) return (i / 3) | 0; return -1; }
 477
 478    summary(): any {
 479      const out: any[] = [];
 480      for (let b = 0; b < MAX_BATTALIONS; b++) {
 481        if (!this.active[b]) continue;
 482        const ids: number[] = [];
 483        for (let k = 0; k < this.nsq[b]; k++) ids.push(this.squads[b * MAX_BN_SQUADS + k]);
 484        out.push({ name: this.names[b], squads: ids, cmd: this.cmdName(b), strength: +this.strengthPct[b].toFixed(0), cohesion: +this.cohesionPct[b].toFixed(0), supply: +this.supplyPct[b].toFixed(0), armor: +this.armorReadinessPct[b].toFixed(0) });
 485      }
 486      return { active: out, stats: this.stats, log: this.log.slice(-10) };
 487    }
 488  }
```

- Drafted by the commander when an operation of two or more squads leaves assembly (`src/ai/commander.ts:893`).
- Effects on the game: a supply request under 45 % every 60 s, a repair request under 50 % armour every 75 s, and a halt when its commander is killed or downed: 25 s, + 5 s for each squad in it.
- **[DEAD]** `attach` and `sectionOf` have no caller. The three vehicle sections are only cleared by `detachAll`.

---

# 12. Commanded drills

## 12.1 Constants

`src/ai/squad-play.ts:1-65`

```ts
   1  /**
   2   * Squad plays: three drills a squad commits to as a whole for 10 to 20 seconds.
   3   *
   4   *   Bounding overwatch  one element lies still and fires while the other runs past it, then they change over;
   5   *   Center peel         the same going backwards: one element faces the enemy and fires while the other falls back past it;
   6   *   Marching fire       the whole squad walks on its objective in line, firing as it goes.
   7   *
   8   * Each soldier used to weigh cover, fire, advance and regroup for himself several times a second, so a squad "bounding"
   9   * was a handful of men each doing something else. While a play runs, a man in it carries out his part (see
  10   * PerceptionAndUtilityEngine.playPart) instead of weighing again. The squad breaks it off cleanly when it stops making sense:
  11   * too few men left, casualties, pinned, contact lost, the enemy on top of it, or new orders. A play is only ever begun with
  12   * men who are together, on their feet and in contact, so nobody is left acting one out alone.
  13   */
  14  import { Action, Order, Posture, SoldierClass } from './types.ts';
  15  import type { AgentStateBuffers } from './agent-state.ts';
  16  import type { SquadBlackboard } from './squad-convoy.ts';
  17
  18  export const Play = { NONE: 0, BOUND: 1, PEEL: 2, MARCH: 3 } as const;
  19  export const PLAY_NAMES = ['none', 'bounding overwatch', 'center peel', 'marching fire'];
  20
  21  export const PLAY = {
  22    /** Longest run of each play (s), by Play. */
  23    max: [0, 20, 20, 14],
  24    /** Fewest men to begin with, and to go on with. */
  25    start: [0, 4, 3, 3], keep: [0, 3, 3, 3],
  26    /** Men further than this from the body of the squad are not in it. */
  27    together: 45,
  28    /** An element's turn (s): at least, at most. */
  29    turnMin: 2.5, turnMax: 6,
  30    /** Pause after a play that was broken off, before the next one (s). */
  31    cool: 6,
  32    /** No attack is played out with enemy armour nearer than this (m). */
  33    armour: 100,
  34    /** A withdrawal under fire this heavy (mean over the men in it, 0..1) for this long (s) is no withdrawal any more: into cover, for this long (s). */
  35    pinned: 0.75, pinnedFor: 2, cover: 8,
  36    /** How much the way to its own side's ground counts in a withdrawal, against the way from the enemy (1). */
  37    home: 0.8,
  38  } as const;
  39
  40  /** Per soldier: his element in the squad's play (0 or 1; -1 not in it), his lane across the axis (m), his turn's spot and whether he is there. */
  41  export class PlayParts {
  42    readonly el: Int8Array; readonly lane: Float32Array; readonly x: Float32Array; readonly z: Float32Array; readonly turn: Int16Array; readonly there: Uint8Array;
  43    /** When his line of fire to the squad's contact was last checked, and the answer. */
  44    readonly lineT: Float32Array; readonly line: Uint8Array;
  45    constructor(n: number) {
  46      this.el = new Int8Array(n).fill(-1); this.lane = new Float32Array(n); this.x = new Float32Array(n); this.z = new Float32Array(n);
  47      this.turn = new Int16Array(n).fill(-1); this.there = new Uint8Array(n);
  48      this.lineT = new Float32Array(n).fill(-1e9); this.line = new Uint8Array(n);
  49    }
  50  }
  51
  52  export class SquadPlays {
  53    private readonly game: any;
  54    private readonly st: AgentStateBuffers;
  55    readonly parts: PlayParts;
  56    readonly stats = { begun: [0, 0, 0, 0], ended: {} as Record<string, number>, swaps: 0 };
  57    private readonly fit = new Int32Array(32);
  58    private fitN = 0; private fx = 0; private fz = 0;
  59    private ex = 0; private ez = 0; private ed = 1e9; private eAge = 1e9; private mx = 0; private mz = 0;
  60    /** How many of them it knows of. */
  61    private en = 0;
  62    /** The nearest armour it knows of. */
  63    private ad = 1e9;
  64
  65    constructor(game: any, st: AgentStateBuffers) { this.game = game; this.st = st; this.parts = new PlayParts(st.n); }
```

| | `BOUNDING_OVERWATCH` | `CENTER_PEEL` | `MARCHING_FIRE` |
|---|---|---|---|
| `Play` | BOUND (1) | PEEL (2) | MARCH (3) |
| Longest | 20 s | 20 s | 14 s |
| Men to start | 4 | 3 | 3 |
| Men to keep on | 3 | 3 | 3 |
| Enemy | 28 to 220 | under 150, seen within 4 s | under 130, between them and a flag that is not ours and over 18 away |
| Squad | posture BOUND | wants out, and somebody can cover | half of them already going for the flag, or under 100 with more men than known enemies |
| Suppression | ≤ 0.6 | any | < 0.45 (0.35 for the second case) |
| Moves | one element, 9 to 19 at a time | one element back, 12 to 22 | everyone, up to 22 at a time |
| Fires | the other element | the other element | everyone, on the move |

## 12.2 Life of a drill

`src/ai/squad-play.ts:67-280`

```ts
  67    /** Called with each squad tick (4 Hz), after its posture is settled. */
  68    tick(q: SquadBlackboard, time: number): void {
  69      if (q.play === Play.NONE && (time < q.playCool || q.alive < PLAY.start[Play.PEEL])) return;
  70      this.muster(q);
  71      this.nearest(q, time);
  72      if (q.play !== Play.NONE) {
  73        this.drop(q);
  74        const why = this.over(q, time);
  75        if (!why) { this.changeOver(q, time); return; }
  76        this.end(q, time, why);
  77        // (broken off under pressure: straight into the withdrawal if the men want out, else back to each for himself)
  78        if (time < q.playCool && !this.wantsOut(q, time)) return;
  79      }
  80      const p = this.choose(q, time);
  81      if (p !== Play.NONE) this.begin(q, p, time);
  82    }
  83
  84    /** Drops the play at once (the squad is reset, or mounts up). */
  85    end(q: SquadBlackboard, time: number, why: string): void {
  86      if (q.play === Play.NONE) return;
  87      this.stats.ended[why] = (this.stats.ended[why] || 0) + 1;
  88      for (let i = 0; i < q.count; i++) { const o = q.members[i]; this.parts.el[o] = -1; this.parts.turn[o] = -1; }
  89      // (a withdrawal that came to a stop, or that is down to a man or two: each into the nearest cover at once, behind smoke)
  90      if (q.play === Play.PEEL) { q.playPeelT = time; if (why === 'pinned' || why === 'too few men') q.coverUntil = time + PLAY.cover; }
  91      q.playWhy = why; q.play = Play.NONE;
  92      q.playCool = why === 'done' || why === 'on the objective' ? time : time + PLAY.cool;
  93    }
  94
  95    /** The men who are together, on their feet and able: the largest group within reach of one man, and its middle. */
  96    private muster(q: SquadBlackboard): void {
  97      const S = this.game.soldiers, R2 = PLAY.together * PLAY.together, m = q.members;
  98      const T = this.game.map.terrain, able = (s: any) => s.alive && !s.vehicle && !s.downed && !s.pow && !s.isPlayer && s.ai && s.pos.y - T.height(s.pos.x, s.pos.z) < 2.2;
  99      let best = -1, bn = 0;
 100      for (let i = 0; i < q.count; i++) {
 101        const a = S[m[i]]; if (!able(a)) continue;
 102        let n = 0; for (let j = 0; j < q.count; j++) { const b = S[m[j]]; if (able(b) && (a.pos.x - b.pos.x) ** 2 + (a.pos.z - b.pos.z) ** 2 < R2) n++; }
 103        if (n > bn) { bn = n; best = i; }
 104      }
 105      this.fitN = 0; this.fx = 0; this.fz = 0;
 106      if (best < 0) return;
 107      const c = S[m[best]];
 108      for (let j = 0; j < q.count && this.fitN < 32; j++) {
 109        const b = S[m[j]]; if (!able(b) || (c.pos.x - b.pos.x) ** 2 + (c.pos.z - b.pos.z) ** 2 >= R2) continue;
 110        this.fit[this.fitN++] = m[j]; this.fx += b.pos.x; this.fz += b.pos.z;
 111      }
 112      this.fx /= this.fitN; this.fz /= this.fitN;
 113    }
 114
 115    /**
 116     * The nearest enemy the squad knows of (seen in the last 8 s), and the middle of all of them, the near ones counting most.
 117     * Only what rifles can keep down: men on foot and soft vehicles. Nobody covers anybody by firing at a tank; from armour
 118     * each man gets himself out of sight, as before.
 119     */
 120    private nearest(q: SquadBlackboard, time: number): void {
 121      this.ed = 1e9; this.eAge = 1e9; this.en = 0; this.ad = 1e9; let sx = 0, sz = 0, sw = 0;
 122      const S = this.game.soldiers, V = this.game.vehicles.list;
 123      for (let i = 0; i < q.cTarget.length; i++) {
 124        const t = q.cTarget[i]; if (t < 0) continue;
 125        const age = time - q.cT[i]; if (age > 8) continue;
 126        if (t < S.length ? !S[t].alive : !V[t - S.length].alive) continue;     // (nobody falls back from a dead man)
 127        const v = t < S.length ? S[t].vehicle : V[t - S.length];
 128        if (v && v.isAircraft) continue;
 129        if (v && v.def.armor !== 'soft') { if (v.alive && age < 5) this.ad = Math.min(this.ad, Math.hypot(q.cX[i] - this.fx, q.cZ[i] - this.fz)); continue; }
 130        const d = Math.hypot(q.cX[i] - this.fx, q.cZ[i] - this.fz), w = 1 / (20 + d);
 131        sx += q.cX[i] * w; sz += q.cZ[i] * w; sw += w;
 132        this.en++;
 133        if (age < this.eAge) this.eAge = age;
 134        if (d < this.ed) { this.ed = d; this.ex = q.cX[i]; this.ez = q.cZ[i]; }
 135      }
 136      if (sw > 0) { this.mx = sx / sw; this.mz = sz / sw; }
 137    }
 138
 139    /** Why the running play is over, or ''. */
 140    private over(q: SquadBlackboard, time: number): string {
 141      const p = q.play, ran = time - q.playT0, lost = q.playMen - this.standing(q);
 142      if (q.vehicle >= 0 && q.dismounted < q.alive) return 'mounted up';
 143      if (this.standing(q) < PLAY.keep[p]) return 'too few men';
 144      if (q.posture === Posture.HOLD) return 'danger zone';
 145      if (p !== Play.PEEL) {
 146        if (lost >= Math.max(2, Math.ceil(q.playMen * 0.4))) return 'casualties';
 147        if (q.suppressionAvg > 0.8) return 'pinned';
 148        if (q.order === Order.HOLD || q.order === Order.DEFEND || q.order === Order.SUPPORT) return 'ordered to hold';
 149        if (this.ed > 1e8) return 'contact lost';
 150        if (this.ad < PLAY.armour) return 'armour close';
 151        if (this.ed < 16) return 'enemy on top of us';
 152        if (q.objective && q.objective.owner !== q.team && (q.objective.x - this.fx) ** 2 + (q.objective.z - this.fz) ** 2 < 11 * 11) return 'on the objective';
 153      } else if (this.pinnedDown(q, time)) return 'pinned';
 154      else if (ran > 14 && this.eAge > 6) return 'done';       // (two turns each at least: ten steps back is no withdrawal)
 155      return ran > PLAY.max[p] ? 'done' : '';
 156    }
 157
 158    /** Whoever fell, mounted up or got lost is out of it for good (a man who comes back at the base is not part of it). */
 159    private drop(q: SquadBlackboard): void {
 160      const S = this.game.soldiers;
 161      for (let i = 0; i < q.count; i++) {
 162        const s = S[q.members[i]]; if (this.parts.el[s.id] < 0) continue;
 163        if (!s.alive || s.vehicle || s.downed || s.pow || (s.pos.x - q.playCX) ** 2 + (s.pos.z - q.playCZ) ** 2 > 90 * 90) this.parts.el[s.id] = -1;
 164      }
 165    }
 166
 167    /** Men still in the play. */
 168    private standing(q: SquadBlackboard): number {
 169      let n = 0; for (let i = 0; i < q.count; i++) if (this.parts.el[q.members[i]] >= 0) n++;
 170      return n;
 171    }
 172
 173    /** The men of the play have been under very heavy fire for a while: they are lying in the open, not falling back. */
 174    private pinnedDown(q: SquadBlackboard, time: number): boolean {
 175      let n = 0, sum = 0;
 176      for (let i = 0; i < q.count; i++) { const o = q.members[i]; if (this.parts.el[o] >= 0) { n++; sum += this.st.suppression[o]; } }
 177      if (!n || sum / n < PLAY.pinned) { q.playPinT = time; return false; }
 178      return time - Math.max(q.playPinT, q.playT0) > PLAY.pinnedFor;
 179    }
 180
 181    /** At least three men, or two and nearly half of those there, are breaking off by themselves. */
 182    private wantsOut(q: SquadBlackboard, time: number): boolean {
 183      let n = 0; for (let i = 0; i < this.fitN; i++) if (this.st.action[this.fit[i]] === Action.RETREAT || this.st.wantOut[this.fit[i]] > time) n++;
 184      void q; return n >= 3 || (n >= 2 && n >= this.fitN * 0.45);
 185    }
 186
 187    /** Somebody can fire on the enemy while the others go: without that it is no withdrawal by turns, they simply run. */
 188    private canCover(time: number): boolean {
 189      for (let i = 0; i < this.fitN; i++) { const a = this.game.soldiers[this.fit[i]].ai; if (a.target && (a.targetVisible || time - a.lastSeenTime < 3)) return true; }
 190      return false;
 191    }
 192
 193    private choose(q: SquadBlackboard, time: number): number {
 194      const n = this.fitN;
 195      if (n < PLAY.start[Play.PEEL] || this.ed > 220 || (q.vehicle >= 0 && q.dismounted < q.alive) || q.posture === Posture.HOLD || time - q.dropT < 8) return Play.NONE;
 196      // (from further off than 150 m they simply go; and one withdrawal is not followed straight away by another)
 197      if (this.eAge < 4 && this.ed < 150 && time > q.playPeelT + 25 && this.wantsOut(q, time) && this.canCover(time)) return Play.PEEL;
 198      if (time < q.playCool || q.order === Order.HOLD || q.order === Order.DEFEND || q.order === Order.SUPPORT) return Play.NONE;
 199      if (this.ad < PLAY.armour + 20 || this.ed < 20 || this.eAge > 5 || q.suppressionAvg > 0.6 || q.ammoAvg < 0.15) return Play.NONE;
 200      // Marching fire: the enemy is close and stands between them and the flag, not off to a side, and the squad is not under much fire;
 201      // most of them are going for it already, or they have the numbers (more men than the enemies they know of).
 202      const f = q.objective;
 203      if (f && f.owner !== q.team && this.ed < 130 && q.suppressionAvg < 0.45) {
 204        let rush = 0; for (let i = 0; i < n; i++) if (this.st.rushing[this.fit[i]]) rush++;
 205        const dx = f.x - this.fx, dz = f.z - this.fz, d = Math.hypot(dx, dz) || 1, dot = (dx * (this.ex - this.fx) + dz * (this.ez - this.fz)) / (d * (this.ed || 1));
 206        if (d > 18 && dot > 0.6 && (rush >= Math.max(2, n * 0.5) || (this.ed < 100 && q.suppressionAvg < 0.35 && n > this.en))) return Play.MARCH;
 207      }
 208      return n >= PLAY.start[Play.BOUND] && q.posture === Posture.BOUND && this.ed > 28 ? Play.BOUND : Play.NONE;
 209    }
 210
 211    private begin(q: SquadBlackboard, p: number, time: number): void {
 212      q.play = p; q.playT0 = time; q.playMen = this.fitN; q.playTurn = 0; q.playTurnT = time; q.playWhy = '';
 213      this.stats.begun[p]++;
 214      this.aim(q);
 215      // Two elements side by side, left and right of the axis, each man in a lane of his own: whoever moves does not run
 216      // through the others' line of fire. The half with more eyes on the enemy (and the machine gun) covers first.
 217      const P = this.parts, S = this.game.soldiers, L = this.fit, n = this.fitN, across = (o: number) => (S[o].pos.x - this.fx) * q.playAZ - (S[o].pos.z - this.fz) * q.playAX;
 218      for (let i = 0; i < q.count; i++) P.el[q.members[i]] = -1;
 219      for (let i = 1; i < n; i++) { const o = L[i], e = across(o); let j = i - 1; while (j >= 0 && across(L[j]) > e) { L[j + 1] = L[j]; j--; } L[j + 1] = o; }
 220      const half = n >> 1, eyes = [0, 0];
 221      for (let i = 0; i < n; i++) { const a = S[L[i]].ai; eyes[i < half ? 0 : 1] += (a.target && a.targetVisible ? 2 : a.target && time - a.lastSeenTime < 5 ? 1 : 0) + (S[L[i]].cls === SoldierClass.SUPPORT ? 1 : 0); }
 222      const first = eyes[0] / half > eyes[1] / (n - half) ? 0 : 1;           // (covers first: element 1)
 223      for (let i = 0; i < n; i++) {
 224        const o = L[i], w = (i - (n - 1) / 2) * 4.5, x = across(o);
 225        P.el[o] = (i < half ? 0 : 1) === first ? 1 : 0; P.turn[o] = -1; P.there[o] = 0;
 226        P.lane[o] = Math.max(w - 6, Math.min(w + 6, x));                     // (near where he is, spread out where they are bunched)
 227        this.st.commitUntil[o] = time + 1;
 228      }
 229    }
 230
 231    /** Which way the enemy is. */
 232    private aim(q: SquadBlackboard): void {
 233      if (this.ed > 1e8) return;
 234      let dx = this.ex - this.fx, dz = this.ez - this.fz;
 235      if (q.play === Play.PEEL) { this.backward(q); this.mark(q); return; }
 236      if (q.play === Play.MARCH && q.objective) {               // (onto the flag, or through the enemy when he is well short of it)
 237        const x = q.objective.x - this.fx, z = q.objective.z - this.fz; if (Math.hypot(x, z) < this.ed + 25) { dx = x; dz = z; }
 238      }
 239      const d = Math.hypot(dx, dz) || 1;
 240      q.playAX = dx / d; q.playAZ = dz / d; this.mark(q);
 241    }
 242
 243    /**
 244     * Which way to fall back: away from the enemies it knows of, turned toward the ground its own side holds (on the island there
 245     * is an enemy on more than one side as a rule, and straight away from one was often straight at the next), but never so far
 246     * round that it no longer leads away from the nearest one. The play's axis is the opposite way, as for the other plays.
 247     */
 248    private backward(q: SquadBlackboard): void {
 249      let dx = this.fx - this.mx, dz = this.fz - this.mz; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
 250      const F = this.game.ai && this.game.ai.frontline;
 251      if (F) {
 252        const at = (x: number, z: number) => F.field[F.index(x, z)] * (q.team === 1 ? 1 : -1), c = F.cell;
 253        const gx = at(this.fx + c, this.fz) - at(this.fx - c, this.fz), gz = at(this.fx, this.fz + c) - at(this.fx, this.fz - c), g = Math.hypot(gx, gz);
 254        if (g > 0.05) { dx += (gx / g) * PLAY.home; dz += (gz / g) * PLAY.home; }
 255      }
 256      const nx = (this.fx - this.ex) / (this.ed || 1), nz = (this.fz - this.ez) / (this.ed || 1), L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
 257      const k = dx * nx + dz * nz;
 258      if (k < 0.5) { dx += nx * (0.7 - k); dz += nz * (0.7 - k); const m = Math.hypot(dx, dz) || 1; dx /= m; dz /= m; }
 259      q.playAX = -dx; q.playAZ = -dz;
 260    }
 261
 262    /** Where the squad and the enemy are now. */
 263    private mark(q: SquadBlackboard): void {
 264      if (this.fitN) { q.playCX = this.fx; q.playCZ = this.fz; }
 265      if (this.ed < 1e8) { q.playEX = this.ex; q.playEZ = this.ez; }
 266    }
 267
 268    /** The moving element is up (or has had its time): the other one goes. */
 269    private changeOver(q: SquadBlackboard, time: number): void {
 270      this.mark(q);
 271      if (q.play === Play.MARCH) return;
 272      const ran = time - q.playTurnT;
 273      if (ran < PLAY.turnMin) return;
 274      let movers = 0, up = 0;
 275      for (let i = 0; i < q.count; i++) { const o = q.members[i]; if (this.parts.el[o] !== (q.playTurn & 1)) continue; const s = this.game.soldiers[o]; if (!s.alive || s.downed) continue; movers++; if (this.parts.there[o] && this.parts.turn[o] === q.playTurn) up++; }
 276      if (movers > 0 && up < movers && ran < PLAY.turnMax) return;
 277      q.playTurn++; q.playTurnT = time; this.stats.swaps++;
 278      this.aim(q);
 279    }
 280  }
```

- Ticked four times a second, after the squad's posture.
- 6 s between two drills of a squad; a peel at most every 25 s.
- A peel that breaks down (pinned, too few) gives 8 s of "nearest cover" instead.

## 12.3 A man's part

He drops out of it for a seat, a strike coming in, a casualty, a tank, an enemy within 14, or no ammunition:

`src/ai/perception-utility.ts:1062-1094`

```ts
1062        // (with the rocket on his shoulder and the tank before him he does not lie down first: the shot is his cover)
1063        if (s.cls === SoldierClass.AT && loaded && hp > 0.3 && (sc[Action.AMBUSH] > 0 || sc[Action.ENGAGE] > 0.9)) { sc[Action.TAKE_COVER] = Math.min(sc[Action.TAKE_COVER], 0.4); sc[Action.RETREAT] = Math.min(sc[Action.RETREAT], 0.5); }
1064      }
1065      // The squad's withdrawal broke down (pinned, or down to a man or two): the nearest cover, nothing else.
1066      if (q !== null && time < q.coverUntil && !crew && !ticket && danger < 0 && threatened) {
1067        sc[Action.TAKE_COVER] = 0.95; sc[Action.ADVANCE] = 0; sc[Action.BOUND] = 0; sc[Action.FLANK] = 0; sc[Action.PATROL] = 0; sc[Action.REGROUP] = 0;
1068        this.maybeSmoke(o, hasThreat, tcx, tcz);
1069      }
1070      // Committed to a drill with his squad (squad-play.ts): he does his part of it instead of weighing again, unless
1071      // something will not wait: a seat, a strike coming in, a casualty in his hands, a shot for his launcher, no ammunition,
1072      // an enemy right on top of him, or a tank: one coming at him, or one he has a rocket for. Panic takes a man out of an attack, not out of a withdrawal: falling back by turns
1073      // with somebody covering him is what the frightened need.
1074      const PL = this.plays;
1075      if (PL !== null && q !== null && q.play !== Play.NONE && PL.parts.el[o] >= 0 && !tank && !ticket && danger < 0 && !crew && !(visible && tdist < 14) && ammo > 0.04 &&
1076        !(q.play !== Play.PEEL && FO && FO.panicking(o)) && sc[Action.AMBUSH] === 0 && sc[Action.DRAG] === 0 && sc[Action.HEAL] < 0.8 && sc[Action.DUTY] < 0.7 && sc[Action.MORTAR] === 0 &&
1077        !(q.play !== Play.PEEL && hp < 0.22)) {
1078        this.playPart(o, q, a, s, PL.parts, visible, time);
1079        if (FUTILE_UNTIL[o] > time && a.weaponPref === 0) a.fireMode = 0;
1080        return;
1081      }
1082      // His squad is falling back by turns and he has no turn in it (he was off to a side, or joined late): back with them,
1083      // not on at the enemy, round his flank or home by another way while they leave.
1084      // (And for ten seconds after it: the squad gathers behind its middle and covers, before anyone runs for home alone.)
1085      if (PL !== null && q !== null && (q.play === Play.PEEL ? PL.parts.el[o] < 0 : q.play === Play.NONE && time - q.playPeelT < 10 && q.playWhy === 'done') && !tank && !ticket && danger < 0 && !crew && !(visible && tdist < 14) && sc[Action.AMBUSH] === 0 && sc[Action.DRAG] === 0 &&
1086        sc[Action.HEAL] < 0.8 && sc[Action.DUTY] < 0.7 && sc[Action.MORTAR] === 0 && (s.pos.x - q.playCX) ** 2 + (s.pos.z - q.playCZ) ** 2 < 150 * 150) {
1087        this.fallIn(o, q, a, s, PL.parts, visible, time);
1088        return;
1089      }
1090      // Contact just broken: the squad sorts itself out where it has fallen back to, instead of walking straight into the same fire.
1091      if (q !== null && q.play === Play.NONE && time - q.playPeelT < 12) { sc[Action.ADVANCE] *= 0.2; sc[Action.PATROL] *= 0.2; sc[Action.FLANK] = 0; sc[Action.BOUND] = 0; }
1092      // Screening armour is for squads on the move or attacking, never for a garrison holding its positions.
1093      const mobile = !q || q.order === Order.NONE || q.order === Order.ATTACK || q.order === Order.MOVE;
1094      if (!visible && !crew && mobile && this.findScreenTank(s) !== null) sc[Action.SCREEN] = 0.5;
```

`src/ai/perception-utility.ts:1735-1765`

```ts
1735    /** One man's part in his squad's play: his turn to move, or to lie still and fire so that the others can. */
1736    private playPart(o: number, q: SquadBlackboard, a: AgentLike, s: SoldierLike, P: PlayParts, visible: boolean, time: number): void {
1737      const st = this.st, sup = st.suppression[o], march = q.play === Play.MARCH, back = q.play === Play.PEEL, moves = march || P.el[o] === (q.playTurn & 1);
1738      (a as any).walkTo = null; a.weaponPref = 0; a.lookYaw = Math.atan2(q.playEX - s.pos.x, q.playEZ - s.pos.z);
1739      let act: number, stance: number = Stance.STAND;
1740      if (moves && P.turn[o] !== q.playTurn) { P.turn[o] = q.playTurn; P.there[o] = this.playSpot(o, q, s, P, march, back, time) ? 0 : 1; }
1741      if (march && !P.there[o] && this.arrivedAt(s, P.x[o], P.z[o], 9) && !this.playSpot(o, q, s, P, march, back, time)) P.there[o] = 1;
1742      // (a mover the fire has caught in the open goes to ground where he is)
1743      if (moves && !march && !P.there[o] && (this.arrivedAt(s, P.x[o], P.z[o], 1.5) || sup > 0.85)) P.there[o] = 1;
1744      if (moves && !P.there[o]) {
1745        act = march ? Action.ADVANCE : back ? Action.RETREAT : Action.BOUND;
1746        this.go(a, P.x[o], P.z[o], !march);
1747        a.fireMode = 0;
1748        if (march) this.playFire(o, q, a, s, P, visible, time);
1749        else if (back && sup > 0.5) this.maybeSmoke(o, true, q.playEX, q.playEZ);
1750      } else {
1751        act = visible ? Action.ENGAGE : Action.SUPPRESS;
1752        a.hasGoal = false; a.sprint = false;
1753        stance = sup > 0.7 ? Stance.PRONE : (o % 3) !== 0 ? Stance.KNEEL : Stance.CROUCH;
1754        this.playFire(o, q, a, s, P, visible, time);
1755        // Nothing to be hit from here (a wall or a bank in the way): a few steps to the side of his lane.
1756        if (time < a.noLineUntil && sup < 0.7) {
1757          const k = (o & 1 ? 1 : -1) * 4, x = s.pos.x + q.playAZ * k + q.playAX * 2, z = s.pos.z - q.playAX * k + q.playAZ * 2;
1758          if (!this.game.nav.blocked(x, z)) { this.go(a, x, z, false); stance = Stance.STAND; a.noLineUntil = time; }
1759        }
1760      }
1761      if (st.action[o] !== act) { st.action[o] = act; st.actionStart[o] = time; }
1762      st.commitUntil[o] = time + 0.8; st.actionScore[o] = 0.9;
1763      a.state = ACTION_NAMES[act];
1764      s.stance = stance;
1765    }
```

`src/ai/perception-utility.ts:1767-1783`

```ts
1767    /** Outside the withdrawal his squad is making: he gets behind its middle, then faces the enemy and covers like the rest. */
1768    private fallIn(o: number, q: SquadBlackboard, a: AgentLike, s: SoldierLike, P: PlayParts, visible: boolean, time: number): void {
1769      const st = this.st, ax = q.playAX, az = q.playAZ, dx = s.pos.x - q.playCX, dz = s.pos.z - q.playCZ, along = dx * ax + dz * az, side = clamp(dx * az - dz * ax, -25, 25);
1770      (a as any).walkTo = null; a.weaponPref = 0; a.lookYaw = Math.atan2(q.playEX - s.pos.x, q.playEZ - s.pos.z);
1771      let act: number = Action.RETREAT, stance: number = Stance.STAND;
1772      const x = q.playCX - ax * 16 + az * side, z = q.playCZ - az * 16 - ax * side;
1773      if (along > -9 && !this.game.nav.blocked(x, z)) { this.go(a, x, z, true); a.fireMode = 0; }
1774      else {
1775        act = visible ? Action.ENGAGE : Action.SUPPRESS;
1776        a.hasGoal = false; a.sprint = false; stance = st.suppression[o] > 0.7 ? Stance.PRONE : Stance.CROUCH;
1777        this.playFire(o, q, a, s, P, visible, time);
1778      }
1779      if (st.action[o] !== act) { st.action[o] = act; st.actionStart[o] = time; }
1780      st.commitUntil[o] = time + 0.8; st.actionScore[o] = 0.9;
1781      a.state = ACTION_NAMES[act];
1782      s.stance = stance;
1783    }
```

`src/ai/perception-utility.ts:1785-1799`

```ts
1785    /** Fire as part of a play: at whoever he sees, at where he last saw them, else at the squad's known contact if his line there is open. */
1786    private playFire(o: number, q: SquadBlackboard, a: AgentLike, s: SoldierLike, P: PlayParts, visible: boolean, time: number): void {
1787      if (visible) { a.fireMode = 1; return; }
1788      if (a.target && a.know >= 3 && time - a.lastSeenTime < 8 && time >= a.noLineUntil) { a.fireMode = 2; return; }
1789      a.fireMode = 0;
1790      const dx = q.playEX - s.pos.x, dz = q.playEZ - s.pos.z, d = Math.hypot(dx, dz);
1791      if (d > 200 || d < 8) return;
1792      const y = this.game.map.terrain.height(q.playEX, q.playEZ) + 1;
1793      if (time - P.lineT[o] > 1) {
1794        // (as for any suppressive fire: the first stretch must be clear, or the rounds go into the bank in front of him)
1795        const e = s.pos.y + (s.stance === Stance.STAND ? 1.55 : 1.05), k = Math.min(1, 14 / d);
1796        P.lineT[o] = time; P.line[o] = (this.game as any).physics.losClear(s.pos.x, e, s.pos.z, s.pos.x + dx * k, e + (y - e) * k, s.pos.z + dz * k) ? 1 : 0;
1797      }
1798      if (P.line[o]) { a.reconX = q.playEX; a.reconY = y; a.reconZ = q.playEZ; a.reconUntil = time + 0.4; }
1799    }
```

`src/ai/perception-utility.ts:1801-1833`

```ts
1801    /** Where this turn takes him: past the men who cover him, in his own lane, behind something if there is anything. False: nowhere to go. */
1802    private playSpot(o: number, q: SquadBlackboard, s: SoldierLike, P: PlayParts, march: boolean, back: boolean, time: number): boolean {
1803      const ax = q.playAX, az = q.playAZ, S = this.game.soldiers, nav = this.game.nav, along = (x: number, z: number) => (x - q.playCX) * ax + (z - q.playCZ) * az;
1804      const me = along(s.pos.x, s.pos.z), side = (s.pos.x - q.playCX) * az - (s.pos.z - q.playCZ) * ax;
1805      let far: number;
1806      if (march) {
1807        const f = q.objective; far = f ? Math.min(22, Math.max(0, along(f.x, f.z) - me)) : 22;
1808        if (far < 4) return false;
1809      } else {
1810        let front = back ? 1e9 : -1e9;
1811        for (let i = 0; i < q.count; i++) { const m = q.members[i]; if (P.el[m] < 0 || P.el[m] === P.el[o]) continue; const k = along(S[m].pos.x, S[m].pos.z); front = back ? Math.min(front, k) : Math.max(front, k); }
1812        if (Math.abs(front) > 1e8) front = me;
1813        far = back ? -clamp(me - front + 9, 12, 22) : Math.min(clamp(front + 9 - me, 9, 19), Math.hypot(q.playEX - s.pos.x, q.playEZ - s.pos.z) - 22);
1814        if (!back && far < 5) return false;
1815      }
1816      const lane = clamp(P.lane[o] - side, -6, 6);
1817      for (let i = 0; i < 6; i++) {
1818        const k = far * (i < 3 ? 1 : 0.6), w = i % 3 === 0 ? lane : lane + (i % 3 === 1 ? 5 : -5), x = s.pos.x + ax * k + az * w, z = s.pos.z + az * k - ax * w;
1819        if (nav.blocked(x, z)) continue;
1820        P.x[o] = x; P.z[o] = z;
1821        if (!march) {
1822          let best = -1, bs = 0.15; const n = Math.min(24, this.cover.grid.query(x, z, 6, IDS));
1823          for (let j = 0; j < n; j++) {
1824            const c = IDS[j]; if (this.cover.floor[c] || !this.cover.valid(c) || !this.cover.available(c, o, time)) continue;
1825            const v = this.cover.protection(c, this.threats) - Math.hypot(this.cover.x[c] - x, this.cover.z[c] - z) / 15; if (v > bs) { bs = v; best = c; }
1826          }
1827          this.cover.release(this.st.coverNode[o], o); this.st.coverNode[o] = best;
1828          if (best >= 0) { this.cover.reserve(best, o, time + 10); P.x[o] = this.cover.x[best]; P.z[o] = this.cover.z[best]; }
1829        }
1830        return true;
1831      }
1832      return false;
1833    }
```

---

# 13. Barrage and breach

Both run from the shape check of §14, on operations in EXECUTE.

## 13.1 `CREEPING_BARRAGE`

`src/ai/tactics.ts:268-286`

```ts
 268    /** Creeping barrage: a fire mission walked 60 m ahead of the leading assault squad every 20 s. */
 269    private creeping(team: number, op: any, time: number): void {
 270      const g = this.game, ai = g.ai, slot = op.id & 63;
 271      if (time - this.barrageAt[slot] < 20) return;
 272      const fl = g.capture.flags[op.flag];
 273      let lead = null, ld = 1e9;
 274      for (let i = 0; i < op.nsq; i++) {
 275        const q = ai.squads.squads.find((s: any) => s.id === op.squads[i]);
 276        if (!q || !q.alive || q.opId !== op.id) continue;
 277        const d = Math.hypot(q.cx - fl.x, q.cz - fl.z);
 278        if (d < ld) { ld = d; lead = q; }
 279      }
 280      if (!lead || ld < 80 || ld > 400) return;
 281      const ux = (fl.x - lead.cx) / ld, uz = (fl.z - lead.cz) / ld, x = lead.cx + ux * 60, z = lead.cz + uz * 60;
 282      const fires = this.fireSupport(team);
 283      if (!fires) return;
 284      this.barrageAt[slot] = time;
 285      if (ai.radio.publish(2, team, -1, lead.id, x, g.map.terrain.height(x, z), z, -1, 2, time, 0, false)) { this.stats.barrages++; this.mark(team, Tactic.CREEPING_BARRAGE); }
 286    }
```

| Item | Value |
|---|---|
| Operation | `ASSAULT` or `SECURE` in EXECUTE |
| Needs | a crewed vehicle of role artillery |
| Nearest squad | 80 to 400 from the flag |
| Call | one fire mission 60 ahead of the lead squad, priority 2, every 20 s per operation |

- **[GAP]** `CREEPING_BARRAGE`: nothing ties the infantry to the shells. No squad waits for a lift or keeps a distance; the point is simply 60 ahead of where the lead squad is at the call. The battery's own safety rule (§20.2) then moves the aim up to 40 further, or refuses the mission.
- **[GAP]** `CREEPING_BARRAGE`: the side's fire missions share one radio cooldown of 5 s, and a request within 40 of an open one only refreshes it. So calls can merge with the operation's own fires (§4.6).

## 13.2 `SOSRA_BREACH`

`src/ai/tactics.ts:288-309`

```ts
 288    /**
 289     * SOSRA: a known enemy minefield within 120 m of the assault axis — Suppress and Reduce it with a barrage (the
 290     * overpressure sets the mines off), Obscure with smoke between it and the flag, then the assault goes on.
 291     */
 292    private sosra(team: number, op: any, time: number): void {
 293      const g = this.game, FO = g.fieldOps, ai = g.ai, slot = op.id & 63;
 294      if (!FO || !FO.mineN || time - this.sosraAt[slot] < 45) return;
 295      const fl = g.capture.flags[op.flag];
 296      for (let i = 0; i < FO.mineN; i++) {
 297        const mt = FO.mteam[i];
 298        if (mt < 0 || mt === team || !(FO.mknown[i] & (1 << team))) continue;
 299        if ((FO.mx[i] - fl.x) ** 2 + (FO.mz[i] - fl.z) ** 2 > 220 * 220) continue;
 300        this.sosraAt[slot] = time;
 301        const y = g.map.terrain.height(FO.mx[i], FO.mz[i]);
 302        ai.radio.publish(2, team, -1, -1, FO.mx[i], y, FO.mz[i], -1, 3, time, 0, false);
 303        const sx = (FO.mx[i] + fl.x) / 2, sz = (FO.mz[i] + fl.z) / 2;
 304        ai.smoke.deploy(sx, g.map.terrain.height(sx, sz) + 2, sz, 14, 30, time, 0);
 305        this.stats.sosra++;
 306        this.mark(team, Tactic.SOSRA_BREACH);
 307        return;
 308      }
 309    }
```

| Letter | In the code |
|---|---|
| Suppress | one fire mission on the mine, priority 3 |
| Obscure | one smoke, radius 14, 30 s, half way between mine and flag |
| Secure | nothing |
| Reduce | nothing here; sappers clear mines by their own duty |
| Assault | nothing; the operation goes on as before |

- **[STUB]** `SOSRA_BREACH`: only the first two of the five steps exist. No squad gets an order from a breach.
- **[GAP]** `SOSRA_BREACH`: the comment says a mine within 120 of the assault axis; the code takes any known enemy mine within 220 of the flag, on any side of it.
- **[GAP]** `SOSRA_BREACH` does not ask whether the side has artillery, unlike the barrage. Without any, the radio refuses the call and only the smoke is left.
- Once per operation record every 45 s.

---

# 14. Recognised-only tactics

`src/ai/tactics.ts:126-153`

```ts
 126    private squadTactics(): void {
 127      const g = this.game, ai = g.ai, st = ai.st, squads = ai.squads.squads, time = g.time, FO = g.fieldOps;
 128      for (const q of squads) {
 129        if (!q.alive || q.kind !== 0) continue;
 130        const parts = ai.squads.plays.parts;
 131        let rush = 0, recon = 0, alive = 0;
 132        for (let i = 0; i < q.count; i++) {
 133          const s = g.soldiers[q.members[i]];
 134          if (!s.alive || s.vehicle) continue;
 135          alive++;
 136          if (st.rushing[s.id]) rush++;
 137          // (fire at the squad's known contact as part of a play is no reconnaissance)
 138          if (s.ai && s.ai.reconUntil > time && !(q.play && parts.el[s.id] >= 0)) recon++;
 139        }
 140        if (alive === 0) continue;
 141        // These three are what the squad is doing, not a guess at it: the drill it is committed to (squad-play.ts).
 142        if (q.play === Play.BOUND) this.mark(q.team, Tactic.BOUNDING_OVERWATCH);
 143        if (q.play === Play.MARCH) this.mark(q.team, Tactic.MARCHING_FIRE);
 144        if (q.play === Play.PEEL) this.mark(q.team, Tactic.CENTER_PEEL);
 145        if (recon > 0) this.mark(q.team, Tactic.RECON_BY_FIRE);
 146        // Trench raid: an attacking squad inside 35 m of an enemy trench line.
 147        if (FO && FO.sites && (q.order === Order.ATTACK || rush > 0)) {
 148          for (const t of FO.sites) if (t.kind === 0 && !t.dead && t.stage > 0 && t.team !== q.team && (t.x - q.cx) ** 2 + (t.z - q.cz) ** 2 < 35 * 35) { this.mark(q.team, Tactic.TRENCH_RAID); break; }
 149          const tr = g.trenches;
 150          if (tr && tr.enemyNear && tr.enemyNear(q.team, q.cx, q.cz, 35)) this.mark(q.team, Tactic.TRENCH_RAID);
 151        }
 152      }
 153    }
```

`src/ai/tactics.ts:155-167`

```ts
 155    private vehicleTactics(): void {
 156      const g = this.game, O = g.ai.orchestrator, list = g.vehicles.list;
 157      for (let i = 0; i < list.length; i++) {
 158        const v = list[i];
 159        if (!v.alive || !v.occupied) continue;
 160        // Tank desant: infantry riding on the deck.
 161        for (let k = 0; k < v.seats.length; k++) if (v.seats[k] && v.def.seats[k].role === 'rider') { this.mark(v.team, Tactic.TANK_DESANT); break; }
 162        const man = O.manifests[v.id];
 163        if (man && man.mode === 8 /* SCOOT */) this.mark(v.team, Tactic.SHOOT_AND_SCOOT);
 164        // Air interdiction: strike aircraft attacking ground targets away from the front line.
 165        if (v.isAircraft && man && man.mode === 10 /* ATTACK */ && v.def.role === 'jet' && this.behindFront(v.team, man)) this.mark(v.team, Tactic.AIR_INTERDICTION);
 166      }
 167    }
```

`src/ai/tactics.ts:169-178`

```ts
 169    /** The strike is on something behind the enemy's front (not on a flag being fought over): interdiction. */
 170    private behindFront(team: number, man: any): boolean {
 171      const g = this.game, F = g.ai.frontline;
 172      const t = man.objective;
 173      if (!F || !t) return true;
 174      const c = F.index(t.x, t.z);
 175      if (c < 0) return true;
 176      const field = F.field[c];
 177      return team === 1 ? field < -0.35 : field > 0.35;
 178    }
```

`src/ai/tactics.ts:182-266`

```ts
 182    private geometry(team: number, time: number): void {
 183      const g = this.game, C = g.ai.commanders[team], flags = g.capture.flags, squads = g.ai.squads.squads;
 184      if (!C) return;
 185      const byFlag = this.byFlag; byFlag.fill(0);
 186      let defend = 0, pressure = 0, attackLeft = 0, attackRight = 0;
 187      const base = flags.find((f: any) => f.base && f.owner === team);
 188      const enemyBase = flags.find((f: any) => f.base && f.owner === 1 - team);
 189      const ax = base && enemyBase ? enemyBase.x - base.x : 0, az = base && enemyBase ? enemyBase.z - base.z : 1, al = Math.hypot(ax, az) || 1;
 190      for (const op of C.ops) {
 191        if (!op.active || op.flag < 0) continue;
 192        if (op.type === OT.DEFEND) {
 193          defend++;
 194          // Defence in depth: one flag held by a forward post and a second line behind it, both manned.
 195          let fwd = 0, line = 0;
 196          for (let i = 0; i < op.nsq; i++) {
 197            const q = squads[op.squads[i]], k = op.task[i];
 198            if (!q || !q.alive || q.opId !== op.id || (q.cx - q.destX) ** 2 + (q.cz - q.destZ) ** 2 > 35 * 35) continue;
 199            if (k === 1) fwd++; else line++;
 200          }
 201          if (fwd > 0 && line > 0) this.mark(team, Tactic.DEFENSE_IN_DEPTH);
 202          continue;
 203        }
 204        if (op.type === OT.PRESSURE || op.type === OT.SIEGE) pressure++;
 205        byFlag[op.flag]++;
 206        const f = flags[op.flag];
 207        if (base) { const side = ((f.x - base.x) * az - (f.z - base.z) * ax) / al; if (side > 0) attackLeft++; else attackRight++; }
 208        // Creeping barrage / SOSRA from an executing assault.
 209        if (op.phase === 3 && (op.type === OT.ASSAULT || op.type === OT.SECURE)) { this.creeping(team, op, time); this.sosra(team, op, time); }
 210      }
 211      // Where every squad was 40 s ago (one sample every 5 s).
 212      const slot = Math.floor(time / 5) % 9, old = (slot + 1) % 9, T = this.track;
 213      for (const q of squads) if (q.team === team && q.id < 256) { const k = (q.id * 9 + slot) * 2; T[k] = q.dismounted >= 2 ? q.cx : NaN; T[k + 1] = q.cz; }
 214      // What is really happening at each flag that is not ours: who closes on it (15 m in that time) or fights close to it,
 215      // from which sides, and who is stronger there. An operation on paper is no envelopment.
 216      for (let f = 0; f < flags.length; f++) {
 217        const fl = flags[f];
 218        if (byFlag[f] === 0 || fl.owner === team) continue;
 219        const yaws = this.yaws, going = this.going; let ny = 0, bins = 0, bearings = 0;
 220        for (const q of squads) {
 221          if (!q.alive || q.team !== team || q.kind !== 0 || q.dismounted < 2 || q.id >= 256) continue;
 222          const d = Math.hypot(q.cx - fl.x, q.cz - fl.z), k = (q.id * 9 + old) * 2;
 223          if (d > 260 || ny >= yaws.length || Number.isNaN(T[k])) continue;
 224          const x0 = T[k] - fl.x, z0 = T[k + 1] - fl.z, d0 = Math.hypot(x0, z0), closing = d0 - d >= 15 && d0 < 600;
 225          if (d0 < 25 || !(closing || (d < 150 && q.contactCentroid(time, 10, C2) > 0))) continue;
 226          going[ny] = closing ? 1 : 0; yaws[ny++] = Math.atan2(x0, z0);
 227          bins |= 1 << (((yaws[ny - 1] + Math.PI) / (Math.PI / 3)) | 0);
 228        }
 229        if (ny > 0) {
 230          let us = 0, them = 0;
 231          for (const m of g.soldiers) if (m.alive && !m.vehicle && (m.pos.x - fl.x) ** 2 + (m.pos.z - fl.z) ** 2 < 150 * 150) { if (m.team === team) us++; else them++; }
 232          if (them >= 2 && us >= 2.5 * them) this.mark(team, Tactic.DEFEAT_IN_DETAIL);
 233        }
 234        let wide = 0, side = 0, moving = 0;
 235        for (let i = 0; i < ny; i++) {
 236          moving += going[i];
 237          for (let j = i + 1; j < ny; j++) {
 238            let d = Math.abs(yaws[i] - yaws[j]); if (d > Math.PI) d = 2 * Math.PI - d;
 239            d *= 57.3; side = Math.max(side, d); if (going[i] && going[j]) wide = Math.max(wide, d);
 240          }
 241        }
 242        for (let b = bins; b; b &= b - 1) bearings++;
 243        if (ny >= 4 && bearings >= 3) this.mark(team, Tactic.SWARMING);
 244        else if (wide >= 110) this.mark(team, Tactic.PINCER);
 245        else if (side >= 45 && side < 110 && moving > 0) this.mark(team, Tactic.SINGLE_ENVELOPMENT);
 246      }
 247      // Oblique order: most of the attackers are on one wing and well ahead, the few on the other are held back.
 248      let ln = 0, l0 = 1e9, l1 = -1e9;
 249      const lat = this.lat, fwd = this.fwd, men = this.men;
 250      for (const q of squads) {
 251        if (!q.alive || q.team !== team || q.kind !== 0 || q.dismounted < 2 || q.id >= 256 || ln >= lat.length) continue;
 252        const k = (q.id * 9 + old) * 2; if (Number.isNaN(T[k])) continue;
 253        if (((q.cx - T[k]) * ax + (q.cz - T[k + 1]) * az) / al < 15 && q.contactCentroid(time, 10, C2) === 0) continue;
 254        lat[ln] = (q.cx * az - q.cz * ax) / al; fwd[ln] = (q.cx * ax + q.cz * az) / al; men[ln] = q.dismounted;
 255        l0 = Math.min(l0, lat[ln]); l1 = Math.max(l1, lat[ln]); ln++;
 256      }
 257      if (ln >= 3) {
 258        const m = (l0 + l1) / 2, w = [0, 0], a = [0, 0];
 259        for (let i = 0; i < ln; i++) { const k = lat[i] < m ? 0 : 1; w[k] += men[i]; a[k] += men[i] * fwd[i]; }
 260        const h = w[0] > w[1] ? 0 : 1, o = 1 - h;
 261        if (w[o] > 0 && w[h] >= 0.7 * (w[0] + w[1]) && a[h] / w[h] - a[o] / w[o] >= 40) this.mark(team, Tactic.OBLIQUE_ORDER);
 262      }
 263      if (pressure > 0) this.mark(team, Tactic.SKIRMISHING);
 264      // Inverted wedge: both wings attacking while the centre holds.
 265      if (attackLeft >= 1 && attackRight >= 1 && defend >= 1) this.mark(team, Tactic.INVERTED_WEDGE);
 266    }
```

Each `mark` only counts time for the panel and the audit tools. The behaviour behind it, where there is one:

## 14.1 `RECON_BY_FIRE`

A label on real behaviour. A steady leader, gunner or marksman with a strong suspicion (> 0.7) and a tight cone (< 22) within 250 fires into it for 2.5 s:

`src/ai/perception-utility.ts:950-967`

```ts
 950      // Milestone 5 investigation (intel.ts): suspicion from heard / seen / found stimuli. With nothing in sight the
 951      // soldier works the last-known-position cone (each investigator takes his own point on it — no conga line through
 952      // one doorway); a steady gunner with a tight cone reconnoitres it by fire instead.
 953      INV_ON[o] = 0;
 954      const INV = (g as any).ai && (g as any).ai.investigation;
 955      if (INV && !visible && !t && heardSlot < 0) {
 956        const susp = INV.suspicion[o], age = time - INV.susT[o];
 957        if (susp > 0.4 && age < 30 && this.leash(q, INV.susX[o], INV.susZ[o]) && !(holdingPost && (INV.susX[o] - s.pos.x) ** 2 + (INV.susZ[o] - s.pos.z) ** 2 > 40 * 40)) {
 958          const cr = INV.coneRadius(age), ang = (st.slot[o] * 2.399963 + (o & 3)) % 6.2832;
 959          INV_X[o] = INV.susX[o] + Math.cos(ang) * cr * 0.6; INV_Z[o] = INV.susZ[o] + Math.sin(ang) * cr * 0.6; INV_ON[o] = 1;
 960          sc[Action.INVESTIGATE] = Math.max(sc[Action.INVESTIGATE], 0.34 + 0.3 * susp);
 961          const steady = sup < 0.3 && ammo > 0.4 && (s.cls === SoldierClass.SUPPORT || s.cls === SoldierClass.LEADER || (s as any).role === Role.MARKSMAN);
 962          if (steady && susp > 0.7 && cr < 22 && a.reconUntil < time && (INV.susX[o] - s.pos.x) ** 2 + (INV.susZ[o] - s.pos.z) ** 2 < 250 * 250) {
 963            a.reconUntil = time + 2.5; a.reconX = INV.susX[o]; a.reconZ = INV.susZ[o]; a.reconY = g.map.terrain.height(INV.susX[o], INV.susZ[o]) + 1;
 964            INV.stats.reconByFire++;
 965          }
 966        }
 967      }
```

`src/entities/ai-agent.js:766-782`

```js
 766      } else if (this.reconUntil > g.time && !s.vehicle && s.rifle && s.rifle.ammo + s.rifle.reserve > 0) {
 767        // Reconnaissance by fire: short bursts into the suspected position to make whoever is there move or fire back.
 768        s.weaponIdx = 0;
 769        const def = s.weapon.def;
 770        s.eye(_eye);
 771        const dx = this.reconX - _eye.x, dy = this.reconY - _eye.y, dz = this.reconZ - _eye.z, flat = Math.hypot(dx, dz), dist = Math.hypot(flat, dy);
 772        wantYaw = Math.atan2(dx, dz); wantPitch = Math.atan2(dy, flat);
 773        if (dist < def.range && Math.abs(angleDelta(s.yaw, wantYaw)) < 0.1) {
 774          if (this.burstPause > 0) this.burstPause -= dt;
 775          else {
 776            const inv = 1 / Math.max(1e-3, dist);
 777            _dir.set(dx * inv, dy * inv, dz * inv);
 778            if (!this._allyInLine(_dir, dist) && g.combat.fire(s, s.weapon, _eye, _dir, 6) && (this.burstLeft -= s.weapon.volley) <= 0) { this.burstPause = 0.6; this.burstLeft = 3; }
 779          }
 780        }
 781      } else if (this.siegeUntil > g.time && s.launcher && s.launcher.ammo + s.launcher.reserve > 0 && !s.vehicle) {
 782        // Endgame: put rockets into an exposed enemy HQ while no enemy is in sight.
```

## 14.2 `TANK_DESANT`

Counted when a rider seat of an armoured vehicle is taken. The riding itself belongs to transport:

`src/ai/vehicle-orchestrator.ts:1869-1922`

```ts
1869    /**
1870     * Tank riders: a squad with a long way to go climbs onto the deck of
1871     * armour near it that is driving toward the same place anyway (its drive
1872     * target close to the squad's goal), if the whole squad fits. The tank
1873     * waits for them briefly; they get off when they arrive, when the tank
1874     * turns away, under fire, when it stops for long, or when it is hit hard.
1875     */
1876    private riderBoarding(time: number): void {
1877      const list = this.game.vehicles.list, soldiers = this.game.soldiers;
1878      for (let qi = 0; qi < this.squads.squads.length; qi++) {
1879        const q = this.squads.squads[qi];
1880        if (q.kind !== SquadKind.INFANTRY || q.vehicle >= 0 || q.dismounted < 2 || q.dismounted < q.alive || q.order === Order.AIRLIFT) continue;
1881        if (q.contactCentroid(time, 10, P2) > 0) continue;
1882        if (q.posture === Posture.BOUND || q.posture === Posture.FLANK || q.posture === Posture.HOLD) continue;
1883        if (squadGoal(q, P2) < 0) continue;
1884        const gx = P2[0], gz = P2[1], dq = Math.hypot(gx - q.cx, gz - q.cz);
1885        if (dq < 260) continue;
1886        let best = -1, bd = 70 * 70;
1887        for (let vi = 0; vi < list.length; vi++) {
1888          const v = list[vi], man = this.manifests[vi];
1889          if (!RIDE_ON[man.archetype] || !v.alive || v.team !== q.team || !v.occupied || this.locked[vi]) continue;
1890          // (a second squad climbs on only while the tank still stands for the first)
1891          if (man.riderSquad >= 0 && (time > man.riderWaitUntil || Math.abs(v.speed) > 1)) continue;
1892          const d = v.driver;
1893          if (!d || d.isPlayer || !d.ai || man.servicing || this.squads.convoyOf[vi] >= 0 || v.health < v.def.health * 0.5) continue;
1894          if (vi === q.noRideV && time < q.noRideUntil) continue;
1895          const dd = (v.pos.x - q.cx) ** 2 + (v.pos.z - q.cz) ** 2;
1896          if (dd > bd) continue;
1897          // Going the same way: still far from its own destination, and that destination is near where the squad is going.
1898          const a = d.ai, tx = a.driveX, tz = a.driveZ;
1899          if (Math.hypot(tx - v.pos.x, tz - v.pos.z) < 180) continue;
1900          if (Math.hypot(tx - gx, tz - gz) > dq * 0.35 + 80) continue;
1901          if (this.freeRiderSeats(v, man) < q.alive) continue;
1902          bd = dd; best = vi;
1903        }
1904        if (best < 0) continue;
1905        const v = list[best], man = this.manifests[best];
1906        let n = 0;
1907        for (let i = 0; i < q.count; i++) {
1908          const s = soldiers[q.members[i]];
1909          if (!s.alive || s.vehicle || s.isPlayer || !s.ai || this.st.ticket[s.id] >= 0) continue;
1910          for (let k = 0; k < v.seats.length; k++) {
1911            if (man.seatRole[k] !== SeatRole.RIDER || v.seats[k] || man.ticket[k] >= 0) continue;
1912            if (this.reserve(s, v, k, q.id, time) >= 0) n++;
1913            break;
1914          }
1915        }
1916        if (n === 0) continue;
1917        if (man.riderSquad >= 0) { man.riderSquads.push(q.id); this.stats.pooled++; } else man.riderSquad = q.id;
1918        man.riderWaitUntil = time + 14; man.riderStill = 0; man.riderT = time;
1919        q.vehicle = best; q.posture = Posture.MOUNTED;
1920        this.stats.riderTrips++;
1921      }
1922    }
```

`src/ai/vehicle-orchestrator.ts:1924-1980`

```ts
1924    /**
1925     * Tank desant mechanics: a third of the ground combat mechanics (mustered with `desant`) ride on the deck of a
1926     * crewed MBT / heavy / light tank of their side (one per tank, the nearest without one). Riding, they get off when
1927     * their tank is damaged (below 90 % or a module knocked out) and halted with no enemy on it, repair it (their own
1928     * REPAIR action; the tank waits up to 30 s at a time), and climb back on. Their tank lost, they pick another or
1929     * take a mechanic's post (field-ops).
1930     */
1931    private mechanicDesant(time: number): void {
1932      const list = this.game.vehicles.list, soldiers = this.game.soldiers;
1933      for (const s of soldiers) {
1934        const x = s as any;
1935        if (!x.desant) continue;
1936        if (!s.alive || s.isPlayer || x.downed || x.pow || !s.ai) { if (x.desantV >= 0) { const m = this.manifests[x.desantV]; if (m.mech === s.id) m.mech = -1; } x.desantV = -1; continue; }
1937        let vi: number = x.desantV ?? -1;
1938        let v = vi >= 0 ? list[vi] : null;
1939        if (v && this.manifests[vi].mech !== s.id) { if (s.vehicle === v) v.exit(s); vi = -1; v = null; x.desantV = -1; }
1940        if (v && (!v.alive || v.team !== s.team || !v.occupied || !v.driver || v.driver.isPlayer)) {
1941          const m = this.manifests[vi]; if (m.mech === s.id) m.mech = -1;
1942          if (s.vehicle === v) v.exit(s);
1943          vi = -1; v = null; x.desantV = -1;
1944        }
1945        if (!v) {
1946          if (s.vehicle) continue;
1947          let bd = 450 * 450;
1948          for (let i = 0; i < list.length; i++) {
1949            const c = list[i], m = this.manifests[i];
1950            if (!RIDE_ON[m.archetype] || !c.alive || c.team !== s.team || !c.occupied || m.mech >= 0 || !c.driver || c.driver.isPlayer) continue;
1951            if (this.freeRiderSeats(c, m) < 1) continue;
1952            const d = (c.pos.x - s.pos.x) ** 2 + (c.pos.z - s.pos.z) ** 2;
1953            if (d < bd) { bd = d; vi = i; }
1954          }
1955          if (vi < 0) continue;
1956          v = list[vi]; x.desantV = vi; this.manifests[vi].mech = s.id; this.stats.desantAssigned++;
1957        }
1958        const man = this.manifests[vi];
1959        const damaged = v.health < v.def.health * 0.9 || modulesDamaged(v);
1960        if (s.vehicle === v) {
1961          if (damaged && Math.abs(v.speed) < 1.2 && this.crewThreat(v, P3) === 0) {
1962            v.exit(s); man.mechHoldUntil = time + 30; this.stats.desantRepairs++;
1963          }
1964          continue;
1965        }
1966        if (s.vehicle) continue;
1967        // On foot by his tank: repairing it (the tank waits), else back on the deck.
1968        if (damaged && Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 12 && this.st.action[s.id] === Action.REPAIR) { man.mechHoldUntil = Math.max(man.mechHoldUntil, time + 3); continue; }
1969        if (this.st.ticket[s.id] >= 0) continue;
1970        for (let k = 0; k < v.seats.length; k++) {
1971          if (man.seatRole[k] !== SeatRole.RIDER || v.seats[k] || man.ticket[k] >= 0) continue;
1972          if (this.reserve(s, v, k, s.squad ? (s.squad as any).id : -1, time) >= 0) {
1973            this.stats.desantBoardings++;
1974            // The tank waits for him if he is close; a long walk, it carries on and he catches it at its next halt.
1975            if (Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 60 && this.crewThreat(v, P3) === 0) man.mechHoldUntil = Math.max(man.mechHoldUntil, time + 12);
1976          }
1977          break;
1978        }
1979      }
1980    }
```

## 14.3 `SHOOT_AND_SCOOT`

Counted while a vehicle is in mode SCOOT. Who does it:

| Who | When | Move |
|---|---|---|
| light tank | after each shot, from HOLD | 30, any direction, 6 s |
| artillery | after every 2nd mission (rockets) or 3rd (howitzer) | 90 to 130, away from the target ± 0.8 rad, at most 30 s |
| artillery | launch path blocked for 1.2 s | 25, 42 or 59, to a clear spot, then fires on |
| SAM | after 2 missiles | 80, any direction, 25 s, radar off |
| SAM | anti-radiation missile inbound: 50 % of crews, 65 % if the radar was off | 90, any direction, radar off for 14 s |

- **[GAP]** `SHOOT_AND_SCOOT`: a battery that only moves to clear its launch path also counts as shoot and scoot.

## 14.4 `TRENCH_RAID`

- **[LABEL]** `TRENCH_RAID`: no squad is ordered to raid a trench. The mark appears when a squad attacking or rushing for other reasons is within 35 of an enemy trench.

## 14.5 `AIR_INTERDICTION`

Marked when a jet attacks well behind the front. **[LABEL]** `AIR_INTERDICTION`: no job sends a jet behind the front for that purpose; the target comes from a CAS request (§21.3).

## 14.6 Battalion shapes

| Label | Test |
|---|---|
| `SINGLE_ENVELOPMENT` | squads on one flag, widest bearing gap 45° to 110°, some moving |
| `PINCER` | widest gap ≥ 110°, both closing in |
| `OBLIQUE_ORDER` | 3 or more, 70 % of the men on one wing, that wing 40 further on |
| `INVERTED_WEDGE` | an attack on each wing and a defence in the middle, over the whole front |
| `DEFEAT_IN_DETAIL` | 2.5 times their number, at least 2 of them within 150 |
| `SWARMING` | 4 or more squads from 3 or more 60° sectors |
| `SKIRMISHING` | any `PRESSURE` or `SIEGE` running |
| `DEFENSE_IN_DEPTH` | a `DEFEND` with its forward squad and another both within 35 of their posts |

- **[LABEL]** The eight shapes are read off where squads happen to be. Three of them have a planned cause: the pincer axis (§4.2), the wing worth (§10.1) and the depth of the posts (§8.8). The other five have none.
- **[GAP]** `SKIRMISHING` has no shape test at all: a remote `PRESSURE` with no unit near counts.


---

# 15. `Rearguard`: after a capture

## 15.1 When and who

Once a second `_flagsTick` looks for flags that changed hands. Every infantry squad of the new owner with two or more men and its middle within 70 of the flag chooses one mode, at most once in 45 s. Bases are left out.

`src/systems/field-ops.js:917-954`

```js
 917    /** Flags changing hands: post-capture rearguards for the captors, scorched earth for withdrawing garrisons. */
 918    _flagsTick(time) {
 919      const g = this.game, flags = g.capture.flags;
 920      for (const f of flags) {
 921        const prev = this.prevOwner[f.id];
 922        this.prevOwner[f.id] = f.owner;
 923        if (prev === -2 || prev === f.owner || f.owner < 0 || f.base) continue;
 924        // Captured by f.owner: every captor squad at the flag weighs its rearguard.
 925        for (const q of this.squads) {
 926          if (q.team !== f.owner || q.kind !== SquadKindInfantry || q.alive < 2 || Math.hypot(q.cx - f.x, q.cz - f.z) > 70) continue;
 927          this._rearguard(q, f, time);
 928        }
 929      }
 930      // Scorched earth: garrisons outnumbered 3:1 at a flag with stock weigh denying it before they go.
 931      for (const f of flags) {
 932        if (f.owner < 0 || f.base || f.capPhase !== 4 || f.capTeam === f.owner) continue;
 933        const L = g.logistics ? g.logistics.locations.find((l) => l.flag === f.id) : null;
 934        let assets = 0;
 935        if (L) for (const sl of L.slots) if (sl.crate >= 0) assets++;
 936        for (const s of this.sites) if (s.team === f.owner && s.done && Math.hypot(s.x - f.x, s.z - f.z) < 60) assets++;
 937        let dem = 0;
 938        for (const s of g.soldiers) if (s.alive && !s.pow && !s.downed && s.team === f.owner && !s.vehicle && Math.hypot(s.pos.x - f.x, s.pos.z - f.z) < 35) dem++;
 939        const A = scorchedAnswers(true, 3, assets, dem, this.A5);
 940        const D = this.D.begin(900 + f.id, time, 0.5, 0.5);
 941        D.propose(0, 1); D.next();
 942        if (D.check(A[0], A[1], A[2], A[3], A[4]) !== 0) { D.none(); continue; }
 943        D.choose(0);
 944        let n = 0;
 945        if (L) for (const sl of L.slots) if (sl.crate >= 0) { g.logistics._empty(sl.crate); n++; }
 946        if (L && L.max !== Infinity) { L.current = Math.max(0, L.current - Math.ceil(L.current * 0.6)); }
 947        for (const s of this.sites) if (s.team === f.owner && s.done && Math.hypot(s.x - f.x, s.z - f.z) < 60) { this._demolish(s); n++; }
 948        if (n) {
 949          g.combat.blast(f.x + 6, g.map.terrain.height(f.x + 6, f.z) + 0.5, f.z, 6, 40, null, 'DEMOLITION', true);
 950          this.stats.scorched++;
 951          this.note(`${CONFIG.teams[f.owner].name} garrison at ${f.name} overrun 3:1: scorched earth — ${n} crates / structures demolished before withdrawing`);
 952        }
 953      }
 954    }
```

`src/systems/field-ops.js:956-992`

```js
 956    _rearguard(q, f, time) {
 957      const g = this.game, F = g.ai.frontline;
 958      if (time < this.rearUntil[q.id]) return;
 959      let exposure = 0;
 960      if (F) { const c = F.index(f.x, f.z); exposure = F.zone[q.team][c] === 2 ? 1 : F.zone[q.team][c] === 3 ? 0.8 : 0.3; }
 961      // Dedicated garrison: another squad of ours heading here.
 962      let eta = Infinity;
 963      for (const o of this.squads) if (o !== q && o.team === q.team && o.alive >= 2 && o.objective === f) eta = Math.min(eta, Math.hypot(o.cx - f.x, o.cz - f.z) / 3);
 964      const lost = this.lossT[q.id].length, burden = Math.max(0, Math.min(1, (lost + Math.max(0, 6 - q.alive) * 0.5) / 6 + this._powBurden(q) * 0.2));
 965      let retreat = 0;
 966      g.ai.board.each(q.team, time, 30, (i) => { if (Math.hypot(g.ai.board.x[i] - f.x, g.ai.board.z[i] - f.z) < 250) retreat = Math.min(1, retreat + g.ai.board.estimatedCount(i) * 0.15); });
 967      const env = g.environment, visibility = env && env.visibility !== undefined ? Math.max(0, Math.min(1, env.visibility)) : 1;
 968      let tall = false;
 969      for (const b of g.structures.near(f.x, f.z)) { const bd = g.map.buildings[b]; if (bd && (bd.floors || 1) >= 2) tall = true; }
 970      const vehicle = q.transport >= 0 && g.vehicles.list[q.transport] && g.vehicles.list[q.transport].alive;
 971      let assets = false;
 972      if (g.logistics) for (const L of g.logistics.locations) if (g.logistics.owner(L) === 1 - q.team && Math.hypot(L.x - f.x, L.z - f.z) < 400) assets = true;
 973      const sc = rearguardScores({ exposure, garrisonEta: eta, burden, retreat, visibility, vehicle: !!vehicle, tall, enemyAssets: assets }, SCORES);
 974      const D = this.D.begin(q.id + 1500, time, 0.5, burden);
 975      for (let i = 0; i < 6; i++) if (sc[i] > 0) D.propose(i, sc[i]);
 976      let pick = -1;
 977      for (let op = D.next(); op >= 0; op = D.next()) {
 978        const need = op === Rearguard.GARRISON ? (eta === Infinity || eta > 60 ? 1 : 0.3) : op === Rearguard.BLITZ ? (burden < 0.6 ? 1 : 0.3) : 1;
 979        if (D.check(true, need, sc[op], true, op === Rearguard.ARMOR_SPLIT ? !!vehicle : true) === 0) { pick = D.choose(op); break; }
 980      }
 981      if (pick < 0) { D.none(); return; }
 982      this.rear[q.id] = pick; this.rearUntil[q.id] = time + 45;
 983      this.stats.rearguards[REARGUARD_NAMES[pick]] = (this.stats.rearguards[REARGUARD_NAMES[pick]] || 0) + 1;
 984      q.decisionWhy = `rearguard at ${f.name}: ${REARGUARD_NAMES[pick]} (exposure ${exposure.toFixed(1)}, garrison ETA ${eta === Infinity ? '—' : eta.toFixed(0) + ' s'}, burden ${burden.toFixed(2)}, retreat ${retreat.toFixed(2)}, visibility ${visibility.toFixed(2)})`;
 985      this.note(`squad ${q.id} took ${f.name} → ${REARGUARD_NAMES[pick]} [${q.decisionWhy.split(': ')[1].split(' (')[1].replace(')', '')}]`);
 986      // Apply as an order (the commander does not re-task a squad that holds its rearguard for 45 s).
 987      const yaw = q.threatYaw;
 988      if (pick === Rearguard.GARRISON || pick === Rearguard.ROOFTOP) { q.order = Order.DEFEND; q.destX = f.x; q.destZ = f.z; q.destR = 25; q.garrison = f.id; }
 989      else if (pick === Rearguard.EMPTY_AMBUSH) { q.order = Order.HOLD; q.destX = f.x + Math.sin(yaw) * -40; q.destZ = f.z + Math.cos(yaw) * -40; q.destR = 10; q.holdFireUntil = time + 30; }
 990      else if (pick === Rearguard.ARMOR_SPLIT) { q.order = Order.SUPPORT; q.destX = f.x; q.destZ = f.z; q.destR = 30; }
 991      q.planTime = -100;
 992    }
```

`src/systems/field-ops.js:994-994`

```js
 994    _powBurden(q) { let n = 0; for (let i = 0; i < q.count; i++) if (this.escortOf[q.members[i]] >= 0) n++; return n; }
```

(The scorched earth rule in the same function is a squad's own demolition, not a rearguard mode.)

## 15.2 Scores

`src/ai/emergent.ts:163-193`

```ts
 163  // ---------------------------------------------------------------- post-capture rearguard
 164
 165  export const Rearguard = { BLITZ: 0, ROOFTOP: 1, GARRISON: 2, EMPTY_AMBUSH: 3, ARMOR_SPLIT: 4, SABOTAGE: 5 } as const;
 166  export const REARGUARD_NAMES = ['momentum blitz', 'rooftop overwatch rearguard', 'battered improvised garrison', 'empty flag ambush', 'armor overwatch split', 'hit-and-run sabotage'];
 167
 168  export interface RearguardVars {
 169    /** 0..1 how exposed the flag is on the frontline (contested neighbours / enemy near). */
 170    exposure: number;
 171    /** Seconds until a dedicated garrison arrives (Infinity: none coming). */
 172    garrisonEta: number;
 173    /** 0..1 squad casualties + POW burden (escorting prisoners ties riflemen down). */
 174    burden: number;
 175    /** 0..1 enemy retreat memory: how many beaten defenders fled and may come back. */
 176    retreat: number;
 177    /** 0..1 visibility (EnvironmentState: night / fog / rain lower it). */
 178    visibility: number;
 179    /** Squad has its own combat vehicle with it, tall buildings at the flag, enemy supply / static nodes near. */
 180    vehicle: boolean; tall: boolean; enemyAssets: boolean;
 181  }
 182
 183  /** Utility of each rearguard option from the five continuous variables (the Q1–Q6 gate then walks them). */
 184  export function rearguardScores(v: RearguardVars, out: Float32Array): Float32Array {
 185    const gar = v.garrisonEta === Infinity ? 1 : Math.min(1, v.garrisonEta / 120);
 186    out[Rearguard.BLITZ] = 0.55 * (1 - v.burden) + 0.25 * (1 - v.exposure) + 0.2 * (1 - gar) * 0.5 + 0.15 * v.retreat;
 187    out[Rearguard.ROOFTOP] = v.tall ? 0.35 + 0.3 * v.exposure + 0.25 * v.visibility + 0.1 * gar : 0;
 188    out[Rearguard.GARRISON] = 0.3 + 0.4 * v.burden + 0.3 * gar * v.exposure;
 189    out[Rearguard.EMPTY_AMBUSH] = 0.2 + 0.45 * v.retreat * v.exposure + 0.25 * (1 - v.visibility);
 190    out[Rearguard.ARMOR_SPLIT] = v.vehicle ? 0.35 + 0.35 * v.exposure + 0.2 * v.visibility : 0;
 191    out[Rearguard.SABOTAGE] = v.enemyAssets ? 0.3 + 0.3 * (1 - v.visibility) + 0.25 * (1 - v.burden) : 0;
 192    return out;
 193  }
```

| Input | Value |
|---|---|
| exposure | 1 in a contested front cell, 0.8 in a breached rear area, 0.3 elsewhere |
| garrison ETA | nearest other squad of ours with the same objective, distance / 3 |
| burden | (recent losses + half of the men missing below 6) / 6 + 0.2 per prisoner escorted |
| retreat | enemies seen in the last 30 s within 250, 0.15 each |
| Gate | temper 0.5, stress = burden: Q3 bar 0.5 + 0.15 × burden ± 0.06 |

- **[GAP]** All rearguard modes: the comment says "the commander does not re-task a squad that holds its rearguard for 45 s". The commander never reads the rearguard state and `held` is not set. At its next think (about a second) `issueOrders` gives the squad its own order again. `rearUntil` only stops the squad from choosing again.
- **[DEAD]** `rear[]`, the chosen mode, is written and never read.
- The choice remains in `decisionWhy`, the notes and the counters.

## 15.3 `BLITZ` (0), momentum blitz

| Item | Value |
|---|---|
| Score | 0.55 × (1 − burden) + 0.25 × (1 − exposure) + 0.1 × (1 − garrison) + 0.15 × retreat |
| Q2 | 1 with burden < 0.6, else 0.3 (fails) |
| Order | none |

- **[STUB]** `BLITZ`: nothing is ordered. No next flag is chosen, no speed or posture is set; the squad gets a fresh plan (`planTime`) and whatever the commander gives it.

## 15.4 `ROOFTOP` (1), rooftop overwatch

| Item | Value |
|---|---|
| Needs | a building of two or more floors near the flag |
| Score | 0.35 + 0.3 × exposure + 0.25 × visibility + 0.1 × garrison |
| Order | DEFEND the flag, radius 25, and it becomes the flag's garrison |

- **[STUB]** `ROOFTOP` runs exactly the `GARRISON` code. Nobody is sent to a roof or an upper floor by it.

## 15.5 `GARRISON` (2), battered improvised garrison

| Item | Value |
|---|---|
| Score | 0.3 + 0.4 × burden + 0.3 × garrison × exposure |
| Q2 | 1 if no other squad is coming within 60 s, else 0.3 (fails) |
| Order | DEFEND the flag, radius 25, and it becomes the flag's garrison |

- The garrison entry lasts: the commander reads it and keeps the squad there with DEFEND, radius 14 (§6.1). It is the only mode with a lasting effect, together with `ROOFTOP`. A squad still on an operation follows the operation instead.

## 15.6 `EMPTY_AMBUSH` (3), empty flag ambush

| Item | Value |
|---|---|
| Score | 0.2 + 0.45 × retreat × exposure + 0.25 × (1 − visibility) |
| Order | HOLD 40 behind the flag, away from the threat, radius 10; fire held for 30 s |

- **[GAP]** `EMPTY_AMBUSH`: the HOLD is replaced at the commander's next think. The 30 s of held fire stays on the squad all the same, wherever it is sent. It is lifted for a man with an enemy in sight within 35, or under fire above 0.45.

## 15.7 `ARMOR_SPLIT` (4), armor overwatch split

| Item | Value |
|---|---|
| Needs | the squad's transport is alive |
| Score | 0.35 + 0.35 × exposure + 0.2 × visibility |
| Order | SUPPORT at the flag, radius 30 |

- **[STUB]** `ARMOR_SPLIT`: the vehicle gets no order and the squad is not split.
- **[GAP]** `ARMOR_SPLIT`: "its own combat vehicle" is any living transport, a truck or a helicopter too, at any distance. The SUPPORT order is replaced at the next think.

## 15.8 `SABOTAGE` (5), hit-and-run sabotage

| Item | Value |
|---|---|
| Needs | an enemy logistics location within 400 |
| Score | 0.3 + 0.3 × (1 − visibility) + 0.25 × (1 − burden) |
| Order | none |

- **[STUB]** `SABOTAGE`: nothing is ordered. No target is stored, nobody moves and nothing is blown up. In clear weather by day it scores 0.55 at most.

---

# 16. Naval planner

Each commander has one. Its operations are separate from the 14 records of §1.

## 16.1 Frame

`src/ai/naval-planner.ts:23-162`

```ts
  23  import { Deliberation } from './deliberation.ts';
  24  import { Order, Insert } from './types.ts';
  25
  26  export const NavOpt = {
  27    AMPH_ASSAULT: 0, AMPH_DIRECT: 1, RAID: 2, DEMONSTRATION: 3, WITHDRAWAL: 4, LACM_STRIKE: 5, ASHM_STRIKE: 6,
  28    FIRE_SUPPORT: 7, SAR: 8, SEA_RESUPPLY: 9, HELO_TRANSFER: 10, SHIP_BOARD: 11, BOAT_LANDING: 12,
  29  } as const;
  30  export const NAV_OPT_NAMES = ['AMPHIBIOUS ASSAULT', 'SHORE-TO-SHORE LANDING', 'RAID', 'DEMONSTRATION', 'WITHDRAWAL BY SEA',
  31    'LAND-ATTACK STRIKE', 'ANTI-SHIP STRIKE', 'NAVAL GUNFIRE SUPPORT', 'SEARCH AND RESCUE', 'RESUPPLY BY SEA',
  32    'HELICOPTER TRANSFER', 'SHIP BOARDING', 'BOAT LANDING'];
  33
  34  const THINK = 6;
  35  const FIRST = 75;
  36  /** Coastal: the water's edge within this of a flag. */
  37  const COASTAL = 320;
  38
  39  interface Cand { id: number; name: string; util: number; q: [number | boolean, number | boolean, number | boolean, number | boolean, number | boolean]; why: string; run: () => boolean }
  40  interface NavOp { kind: string; t0: number; f: number; q?: any; craft?: any; beach?: any; obj?: any; done?: boolean; heli?: number; next?: string; amph?: any; lcs?: any[] }
  41
  42  export class NavalPlanner {
  43    private next = 0;
  44    private beaches: (any | null | undefined)[] = [];
  45    private cool: Float32Array;
  46    readonly ops: NavOp[] = [];
  47    readonly stats = { decisions: 0, none: 0, byKind: {} as Record<string, number> };
  48    lastTrace = '—';
  49
  50    private readonly game: any;
  51    private readonly host: any;
  52    private readonly delib: Deliberation;
  53    private readonly note: (t: string) => void;
  54    /** Operation log (kept longer than the journal). */
  55    readonly log: (t: string) => void;
  56
  57    constructor(game: any, host: any, delib: Deliberation, note: (t: string) => void, log: (t: string) => void) {
  58      this.game = game; this.host = host; this.delib = delib; this.note = note; this.log = log;
  59      this.cool = new Float32Array(64 * 16);
  60      this.next = FIRST + host.team * 3;
  61    }
  62
  63    reset(): void { this.ops.length = 0; this.cool.fill(0); this.next = FIRST + this.host.team * 3; }
  64
  65    private get C(): any { return this.game.craftOps; }
  66    private flags(): any[] { return this.game.capture.flags; }
  67    private team(): number { return this.host.team; }
  68
  69    private radio(from: string, text: string): void {
  70      const g = this.game;
  71      if (g.radioLog && g.radioLog.push) g.radioLog.push(3, this.team(), from, text, false);
  72    }
  73
  74    /** The beach for flag f (cached): null when it is not on the coast. */
  75    beachOf(f: number): any | null {
  76      if (this.beaches[f] !== undefined) return this.beaches[f];
  77      const fl = this.flags()[f], b = this.C ? this.C.beach(fl.x, fl.z) : null;
  78      return (this.beaches[f] = b && b.inland <= COASTAL ? b : null);
  79    }
  80
  81    private cooled(kind: number, f: number, time: number): boolean { return time >= this.cool[kind * 64 + (f & 63)]; }
  82    private coolFor(kind: number, f: number, until: number): void { this.cool[kind * 64 + (f & 63)] = until; }
  83
  84    /** Enemy-worked coastal guns covering a point (the beach approach). */
  85    private gunsOn(x: number, z: number, r = 1600): number {
  86      const co = this.game.coastal;
  87      if (!co || !co.guns) return 0;
  88      let n = 0;
  89      for (const G of co.guns) if (G.v.alive && co._team(G) === this.host.enemy && Math.hypot(G.v.pos.x - x, G.v.pos.z - z) < r) n++;
  90      return n;
  91    }
  92
  93    private nearEnemyBase(x: number, z: number, r: number): boolean {
  94      for (const o of this.flags()) if (o.base && o.owner === this.host.enemy && Math.hypot(o.x - x, o.z - z) < r) return true;
  95      return false;
  96    }
  97
  98    private ourBase(): { x: number; z: number } {
  99      for (const o of this.flags()) if (o.base && o.owner === this.team()) return o;
 100      return this.flags()[0];
 101    }
 102
 103    /** Free infantry squads (not on an operation, not held), nearest (x, z) first, within r. */
 104    private freeSquads(x: number, z: number, r: number, n: number): any[] {
 105      const g = this.game, out: { q: any; d: number }[] = [];
 106      for (const q of g.ai.squads.squads) {
 107        if (q.team !== this.team() || q.kind !== 0 || q.opId >= 0 || q.garrison >= 0 || q.alive < 3 || q.held || q.reserveHeld || q.navalLanding || q.navalRaid || q.vehicle >= 0 || q.order === Order.AIRLIFT) continue;
 108        if (q.sf !== undefined && q.sf >= 0) continue;
 109        let player = false;
 110        for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.isPlayer) player = true; }
 111        if (player) continue;
 112        const d = Math.hypot(q.cx - x, q.cz - z);
 113        if (d < r) out.push({ q, d });
 114      }
 115      out.sort((a, b) => a.d - b.d);
 116      return out.slice(0, n).map((o) => o.q);
 117    }
 118
 119    /**
 120     * Our armour and supply vehicles, crewed and not on any task, within reach of a landing craft's slip: their own
 121     * crews drive them to the slip and aboard. The nearest first.
 122     */
 123    private liftVehicles(c: any, n: number, taken: Set<any>): any[] {
 124      const g = this.game, orch = g.ai.orchestrator, B = c.berth, H = this.host;
 125      if (!B || !B.edge || !c.L.craft || !c.L.craft.lane) return [];
 126      const laneLen = c.L.craft.lane.z1 - c.L.craft.lane.z0, laneW = c.L.craft.lane.w;
 127      const out: { v: any; d: number }[] = [];
 128      for (const v of g.vehicles.list) {
 129        if (!v.alive || v.team !== this.team() || !v.def || v.def.kind !== 'ground' || v.def.static || taken.has(v)) continue;
 130        if (v.def.role !== 'armor' && v.def.role !== 'supply') continue;
 131        const d0 = v.seats && v.seats[0];
 132        if (!d0 || !d0.alive || !d0.ai || d0.isPlayer) continue;
 133        let player = false;
 134        for (const s of v.seats) if (s && s.isPlayer) player = true;
 135        if (player) continue;
 136        if (v.craftLift || v._towed || v.cargoOf || (orch && orch.locked[v.id])) continue;
 137        const man = orch && orch.manifests[v.id];
 138        // (idle: parked, holding, on overwatch or coming back — not with a squad, not in one of the commander's operations)
 139        if (man && (man.squadId >= 0 || man.riderSquad >= 0 || ![0, 4, 5, 6].includes(man.mode))) continue;
 140        if (H.vehOp && H.vehOp[v.id] >= 0) continue;
 141        if (g.ships._deckShip && g.ships._deckShip(v)) continue;
 142        const half = v.def.half || [1.5, 1, 3];
 143        if (half[2] * 2 + 0.8 > laneLen || half[0] * 2 + 0.6 > laneW) continue;
 144        const d = Math.hypot(v.pos.x - B.edge.x, v.pos.z - B.edge.z);
 145        if (d < 1100) out.push({ v, d });
 146      }
 147      out.sort((a, b) => a.d - b.d);
 148      return out.slice(0, n).map((o) => o.v);
 149    }
 150
 151    /** Our soldiers in the water round a wreck. */
 152    private swimmers(x: number, z: number): number {
 153      let n = 0;
 154      for (const u of this.game.soldiers) if (u.alive && u.team === this.team() && u.swimming && Math.hypot(u.pos.x - x, u.pos.z - z) < 420) n++;
 155      return n;
 156    }
 157
 158    private nearestFree(list: any[], x: number, z: number): any | null {
 159      let best = null, bd = 1e18;
 160      for (const c of list) { const d = (c.pos.x - x) ** 2 + (c.pos.z - z) ** 2; if (d < bd) { bd = d; best = c; } }
 161      return best;
 162    }
```

`src/ai/naval-planner.ts:164-178`

```ts
 164    // ================================================================= deliberation
 165
 166    think(time: number): void {
 167      const C = this.C, g = this.game;
 168      if (!C || time < this.next) return;
 169      this.next = time + THINK;
 170      this.tend(time);
 171      const team = this.team(), H = this.host, flags = this.flags(), F = flags.length;
 172      const base = this.ourBase();
 173      const cands: Cand[] = [];
 174      const add = (c: Cand) => cands.push(c);
 175      const NAI = g.navalAI;
 176      const amph = g.ships.list.find((s: any) => s.team === team && s.def.cls === 'amphib' && s.alive && !s.abandon && g.ships.condition(s) > 0.6) || null;
 177      const ampOp = NAI && NAI.ops[team];
 178      const running = (k: string) => this.ops.filter((o) => !o.done && o.kind === k).length;
```

Choice, one option per think:

`src/ai/naval-planner.ts:367-386`

```ts
 367      if (!cands.length) return;
 368      const D = this.delib.begin(team + 4400, time, 0.55, 0);
 369      cands.forEach((c, i) => D.propose(i, c.util));
 370      const names = cands.map((c) => c.name);
 371      let chosen = -1;
 372      for (let i = D.next(); i >= 0; i = D.next()) {
 373        const c = cands[i];
 374        if (D.check(c.q[0], c.q[1], c.q[2], c.q[3], c.q[4]) !== 0) continue;
 375        if (!c.run()) continue;
 376        chosen = D.choose(i);
 377        break;
 378      }
 379      if (chosen < 0) { D.none(); this.stats.none++; return; }
 380      const c = cands[chosen];
 381      this.stats.decisions++;
 382      this.stats.byKind[NAV_OPT_NAMES[c.id]] = (this.stats.byKind[NAV_OPT_NAMES[c.id]] || 0) + 1;
 383      // (the trace stops at the option chosen: options further down were never weighed)
 384      this.lastTrace = D.trace(names);
 385      this.note(`naval: ${c.name} — ${c.why} [${this.lastTrace.length > 160 ? '…' + this.lastTrace.slice(-160) : this.lastTrace}]`);
 386    }
```

| Rule | Value |
|---|---|
| Think | every 6 s, first at 75 s (+ 3 s for the second team) |
| Temper | 0.55, no stress: Q2 bar 0.495 ± 0.03, Q3 bar 0.485 ± 0.06 |
| Coastal flag | water's edge within 320 |
| Beach guns | enemy-manned coastal guns within 1600 of the approach |
| Squads | infantry, 3 or more alive, no operation, garrison, hold, vehicle, player or special forces |
| Vehicles to lift | armour or supply, crewed by bots, idle, within 1100 of the slip, that fit the lane; 2 per craft |

`RAID` (2) is in `ops-special.md` §16. `SEA_RESUPPLY` (9) is left for the logistics file.

## 16.2 `AMPH_ASSAULT` (0)

`src/ai/naval-planner.ts:309-325`

```ts
 309        // --- the amphibious assault (Way 1: the landing craft into the amphibious ship's well deck) and the
 310        // shore-to-shore landing (Way 2: the landing craft as a flotilla on their own)
 311        if (fl.owner !== team && !fl.base && time > 200 && this.cooled(NavOpt.AMPH_ASSAULT, f, time)) {
 312          const lcs = C.free(team, 'lcraft').filter((c: any) => c.atBerth);
 313          const est = H.enemyEst[f];
 314          // the enemy's weakest point: value over the strength holding it, the beach guns and the shore's hazards
 315          const weak = H.value[f] * (fl.owner === H.enemy ? 1.3 : 1) / (1 + est * 0.5);
 316          const hazard = B.grad < 0.015 ? 0.4 : 0;
 317          const sq = lcs.length ? this.freeSquads(lcs[0].pos.x, lcs[0].pos.z, 600, Math.min(3, lcs.length)) : [];
 318          const amphOk = !!(amph && NAI && !ampOp && !amph.op && amph.task !== 'retire');
 319          add({ id: NavOpt.AMPH_ASSAULT, name: `AMPHIBIOUS ASSAULT ${fl.name}`, util: 1.2 + weak - hazard - guns * 0.4, why: `${fl.name} on the shore: the landing force where he is weakest (~${est.toFixed(0)})`,
 320            q: [true, amphOk && running('amph') + running('flotilla') === 0, Math.min(1, 0.45 + weak * 0.3), guns > 1 || enemyBase ? 0.2 : 0.75 - hazard * 0.5, lcs.length >= 1 && sq.length >= 1],
 321            run: () => this.amphibious(f, B, amph, lcs.slice(0, 3), sq, time) });
 322          add({ id: NavOpt.AMPH_DIRECT, name: `SHORE-TO-SHORE ${fl.name}`, util: 1.0 + weak - hazard - guns * 0.4, why: `${fl.name} on the shore, the landing craft able to make it on their own`,
 323            q: [true, running('amph') + running('flotilla') === 0, Math.min(1, 0.4 + weak * 0.3), guns > 1 || enemyBase ? 0.2 : 0.7 - hazard * 0.5, lcs.length >= 2 && sq.length >= 2],
 324            run: () => this.flotilla(f, B, lcs.slice(0, 3), sq, time) });
 325        }
```

`src/ai/naval-planner.ts:404-407`

```ts
 404    private perma(step: string, text: string, from = 'Amphibious task force'): void {
 405      this.note(`${step}: ${text}`);
 406      this.radio(from, `${step.toUpperCase()} — ${text}`);
 407    }
```

`src/ai/naval-planner.ts:409-432`

```ts
 409    /** Way 1: the landing craft lifted at the slips, into the amphibious ship's well deck, launched with her assault. */
 410    private amphibious(f: number, B: any, amph: any, lcs: any[], squads: any[], time: number): boolean {
 411      const C = this.C, g = this.game, fl = this.flags()[f];
 412      const NAI = g.navalAI, st = NAI._standoff(fl.x, fl.z, amph);
 413      if (!st) return false;
 414      const taken = new Set<any>();
 415      const used: any[] = [];
 416      lcs.forEach((c, k) => {
 417        const q = squads[k] || null, veh = this.liftVehicles(c, 2, taken);
 418        for (const v of veh) taken.add(v);
 419        if (!q && !veh.length) return;
 420        if (C.lift(c, veh, q ? [q] : [], { amph, why: `amphibious assault on ${fl.name}` })) used.push(c);
 421      });
 422      if (!used.length) return false;
 423      const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
 424      const tgt = { name: fl.name, flag: fl, bx: B.x, bz: B.z, ax: fl.x, az: fl.z, sx: st.x, sz: st.z, base: false, beach: B, obj };
 425      if (!NAI.startOp(this.team(), tgt, [], used, `amphibious assault on ${fl.name}`)) { for (const c of used) C.recall(c, 'operation not started'); return false; }
 426      this.coolFor(NavOpt.AMPH_ASSAULT, f, time + 900);
 427      this.ops.push({ kind: 'amph', t0: time, f, amph, lcs: used, obj, beach: B });
 428      const nv = used.reduce((n, c) => n + c.task.veh.length, 0);
 429      this.perma('Planning', `initiating directive: amphibious assault on ${fl.name}. CATF ${amph.def.name}, CLF the embarked landing force (${squads.length} squad${squads.length === 1 ? '' : 's'}, ${nv} vehicle${nv === 1 ? '' : 's'}). Objective area off ${fl.name}; beach ${Math.round(B.inland)} m from the objective.`);
 430      this.perma('Embarkation', `combat loading at the slips: ${used.map((c) => c.def.name).join(', ')} — what lands first loads last.`);
 431      return true;
 432    }
```

| Item | Value |
|---|---|
| Trigger | coastal flag not ours, after 200 s, not cooling down |
| Force | up to 3 landing craft at their slips, one squad each (within 600), 2 vehicles each |
| Needs | the amphibious ship above 0.6 condition, free, not retired; no other landing running |
| Refused | more than one gun on the beach, or within 650 of the enemy base |
| Cooldown | 900 s, shared with `AMPH_DIRECT` |
| Ship's part | §18.3: rendezvous, transit, launch, support, home |
| Craft's part | §17.6: loading, into the well deck, run-in |
| Ends | when the ship's operation ends |

## 16.3 `AMPH_DIRECT` (1), shore-to-shore landing

Proposed in the block above, without the ship.

`src/ai/naval-planner.ts:434-452`

```ts
 434    /** Way 2: the landing craft as a flotilla, every roll call in, run in line abreast to the beach. */
 435    private flotilla(f: number, B: any, lcs: any[], squads: any[], time: number): boolean {
 436      const C = this.C, fl = this.flags()[f];
 437      const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
 438      const F = C.flotilla(this.team(), [], B, obj, `shore-to-shore landing at ${fl.name}`);
 439      const taken = new Set<any>();
 440      lcs.forEach((c, k) => {
 441        const q = squads[k] || null, veh = this.liftVehicles(c, 2, taken);
 442        for (const v of veh) taken.add(v);
 443        if (!q && !veh.length) return;
 444        if (C.lift(c, veh, q ? [q] : [], { fleet: F, beach: B, obj, why: F.why })) F.list.push(c);
 445      });
 446      if (F.list.length < 2) { for (const c of F.list) C.recall(c, 'flotilla too small'); F.phase = 'done'; return false; }
 447      this.coolFor(NavOpt.AMPH_ASSAULT, f, time + 900);
 448      this.ops.push({ kind: 'flotilla', t0: time, f, lcs: F.list, obj, beach: B });
 449      this.perma('Planning', `initiating directive: shore-to-shore landing at ${fl.name} by ${F.list.length} landing craft, no amphibious ship.`, 'Landing flotilla');
 450      this.perma('Embarkation', `combat loading at the slips; the flotilla sails when every craft has called its roll.`, 'Landing flotilla');
 451      return true;
 452    }
```

| Item | Value |
|---|---|
| Force | 2 or 3 craft, at least 2 squads |
| Refused | as above; or fewer than 2 craft took their load: recalled |
| Course | loading, form up 300 out in line, 45 apart, 240 s; run in together (§17.6) |

- **[UNREACHABLE]** `AMPH_DIRECT` on a gentle beach (gradient under 0.015): Q4 is `0.7 - 0.4 * 0.5`, which is 0.49999999999999994 in floating point, under the bar of 0.5. It always fails there. `AMPH_ASSAULT` on the same beach gives 0.55 and passes.

## 16.4 `DEMONSTRATION` (3)

`src/ai/naval-planner.ts:328-341`

```ts
 328      // --- demonstration: our amphibious group is at sea — a boat shells another stretch of coast to draw his reserves
 329      if (ampOp && !ampOp.demo && ampOp.tgt && ampOp.tgt.flag) {
 330        let df = -1, bd = 0;
 331        for (let f = 0; f < F; f++) {
 332          const fl = flags[f];
 333          if (fl.owner !== H.enemy || fl.base || !this.beachOf(f)) continue;
 334          const d = Math.hypot(fl.x - ampOp.tgt.flag.x, fl.z - ampOp.tgt.flag.z);
 335          if (d > 900 && d < 3500 && d > bd) { bd = d; df = f; }
 336        }
 337        const boat = df >= 0 ? this.nearestFree([...C.free(team, 'patrolboat'), ...C.free(team, 'missileboat')], flags[df].x, flags[df].z) : null;
 338        add({ id: NavOpt.DEMONSTRATION, name: `DEMONSTRATION ${df >= 0 ? flags[df].name : '—'}`, util: 1.1, why: `deceive him about where the landing comes: a show of force off ${df >= 0 ? flags[df].name : 'another beach'}`,
 339          q: [true, df >= 0, 0.6, 0.7, !!boat],
 340          run: () => { const fl = flags[df]; if (!C.fireSupport(boat, fl.x, fl.z, 180, `demonstration off ${fl.name}`)) return false; ampOp.demo = true; this.ops.push({ kind: 'demo', t0: time, f: df, craft: boat }); return true; } });
 341      }
```

- One boat shells an enemy coastal flag 900 to 3500 from the real target for 180 s, once per amphibious operation.
- **[GAP]** `DEMONSTRATION`: nothing on the enemy side reacts to it as a deception. It works only as far as its shells and the sight of a boat change the ordinary estimates.

## 16.5 `WITHDRAWAL` (4)

`src/ai/naval-planner.ts:343-356`

```ts
 343      // --- withdrawal: a squad of ours worn down by the water's edge, far from friends: taken off by sea
 344      for (const q of g.ai.squads.squads) {
 345        if (q.team !== team || q.kind !== 0 || q.alive === 0 || q.alive > 3 || q.navalLanding || q.held) continue;
 346        if ((q.suppressionAvg || 0) < 0.35) continue;
 347        let friend = 1e9;
 348        for (const o of flags) if (o.owner === team) friend = Math.min(friend, Math.hypot(o.x - q.cx, o.z - q.cz));
 349        if (friend < 700) continue;
 350        const B = C.beach(q.cx, q.cz);
 351        if (!B || B.inland > 160) continue;
 352        const boat = this.nearestFree([...C.free(team, 'rhib'), ...C.free(team, 'patrolboat')], B.x, B.z);
 353        add({ id: NavOpt.WITHDRAWAL, name: `WITHDRAWAL sq${q.id}`, util: 1.3, why: `squad ${q.id} cut off by the shore (${q.alive} left, pinned)`,
 354          q: [true, !this.ops.some((o) => !o.done && o.q === q), 0.7, this.gunsOn(B.ax, B.az) ? 0.3 : 0.75, !!boat],
 355          run: () => { if (!C.extract(boat, q, B, 'withdrawal by sea')) return false; this.ops.push({ kind: 'withdraw', t0: time, f: -1, q, craft: boat }); return true; } });
 356      }
```

- 1 to 3 men left, suppression ≥ 0.35, no flag of ours within 700, a beach within 160.
- **[GAP]** `WITHDRAWAL` does not ask whether the squad is on a commander's operation.

## 16.6 `LACM_STRIKE` (5)

`src/ai/naval-planner.ts:207-225`

```ts
 207        // --- land-attack strike: an enemy-held flag in strength, ours not in the blast, a missile boat able to reach it
 208        if (fl.owner === H.enemy && H.enemyEst[f] >= 2.5 && this.cooled(NavOpt.LACM_STRIKE, f, time)) {
 209          const mbs = C.free(team, 'missileboat').filter((c: any) => g.navalWeapons && g.navalWeapons.lacmLeft(c) > 0);
 210          const mb = this.nearestFree(mbs, fl.x, fl.z);
 211          let ours = 0;
 212          for (const u of g.soldiers) if (u.alive && u.team === team && Math.hypot(u.pos.x - fl.x, u.pos.z - fl.z) < 70) ours++;
 213          // (in reach from the sea: her own range from a firing point off the coast, or a mobile radar truck's circle)
 214          const reach = mb ? this.lacmFeasible(mb, fl.x, fl.z) : null;
 215          const n = Math.min(4, Math.max(2, Math.round(H.enemyEst[f] / 2)));
 216          add({ id: NavOpt.LACM_STRIKE, name: `LACM ${fl.name}`, util: 1 + H.value[f] * 0.6 + H.enemyEst[f] * 0.12, why: `${fl.name} held in strength (~${H.enemyEst[f].toFixed(0)})`,
 217            q: [true, ours === 0, Math.min(1, 0.4 + H.enemyEst[f] * 0.08 + H.value[f] * 0.2), reach ? 0.85 : 0, !!mb],
 218            run: () => {
 219              if (!C.lacmStrike(mb, fl.x, fl.z, n, `land-attack barrage on ${fl.name}`, fl.name)) return false;
 220              this.coolFor(NavOpt.LACM_STRIKE, f, time + 150);
 221              this.ops.push({ kind: 'lacm', t0: time, f, craft: mb });
 222              if (reach && reach.mrt) this.note(`${fl.name}: beyond ${mb.def.name}'s own reach — the mobile radar truck's circle extends it`);
 223              return true;
 224            } });
 225        }
```

`src/ai/naval-planner.ts:388-400`

```ts
 388    /** In land-attack missile reach from the sea: her own range from the nearest firing point off the coast, or an MRT. */
 389    private lacmFeasible(mb: any, x: number, z: number): { mrt: any } | null {
 390      const C = this.C, B = C.beach(x, z);
 391      if (B && B.inland < 2200) return { mrt: null };
 392      for (const v of this.game.vehicles.list) {
 393        if (!v.alive || !v.def || v.def.type !== 'radar' || v.team !== this.team()) continue;
 394        if (Math.hypot(x - v.pos.x, z - v.pos.z) > 1800) continue;
 395        const Bm = C.beach(v.pos.x, v.pos.z);
 396        if (Bm && Bm.inland < 2200) return { mrt: v };
 397      }
 398      void mb;
 399      return null;
 400    }
```

- Enemy flag with an estimate ≥ 2.5; none of ours within 70; 2 to 4 missiles; cooldown 150 s.
- Reach: a beach within 2200, or a radar truck of ours within 1800 of the target and 2200 of the sea.
- **[DEAD]** The boat passed to `lacmFeasible` is not used.

## 16.7 `ASHM_STRIKE` (6)

`src/ai/naval-planner.ts:193-203`

```ts
 193      // --- anti-ship strike: an enemy warship within reach of a missile boat with missiles left
 194      for (const o of g.ships.list) {
 195        if (!o.alive || o.team === team || o.abandon || o.atBerth || o.stowedIn || (o.def.small && o.def.cls !== 'missileboat' && o.def.cls !== 'patrolboat')) continue;
 196        const mbs = C.free(team, 'missileboat').filter((c: any) => c.mounts.some((m: any) => m.kind === 'ashm' && m.ashm > 0));
 197        const mb = this.nearestFree(mbs, o.pos.x, o.pos.z);
 198        const d = mb ? Math.hypot(o.pos.x - mb.pos.x, o.pos.z - mb.pos.z) : 1e9;
 199        const worth = o.def.small ? 0.45 : o.def.cls === 'carrier' || o.def.cls === 'amphib' ? 1 : 0.8;
 200        add({ id: NavOpt.ASHM_STRIKE, name: `ASHM ${o.def.name}`, util: 1.4 + worth, why: `${o.def.name} at sea within ${Math.round(d)} m`,
 201          q: [d < 7000, running('ashm') === 0, worth, d < 6000 ? 0.8 : 0.2, !!mb],
 202          run: () => { if (!C.fireSupport(mb, o.pos.x, o.pos.z, 240, `anti-ship strike on ${o.def.name}`, true)) return false; this.ops.push({ kind: 'ashm', t0: time, f: -1, craft: mb }); return true; } });
 203      }
```

- One at a time, 240 s, at up to 7000 (Q4 wants under 6000). The boat closes to 2600; the missile itself flies 300 to 3200 (§17.9).
- **[GAP]** `ASHM_STRIKE`: against missile and patrol boats the worth is 0.45. The Q3 bar is 0.485 ± 0.06, so the strike is only possible in the 20 s spells when the mood lowers the bar.

## 16.8 `FIRE_SUPPORT` (7), naval gunfire support

`src/ai/naval-planner.ts:228-236`

```ts
 228        // --- naval gunfire support: ours attacking a coastal flag
 229        if (fl.owner !== team && this.cooled(NavOpt.FIRE_SUPPORT, f, time)) {
 230          let att = 0;
 231          for (const q of g.ai.squads.squads) if (q.team === team && q.alive > 0 && Math.hypot(q.cx - fl.x, q.cz - fl.z) < 260) att++;
 232          const boat = this.nearestFree([...C.free(team, 'patrolboat'), ...C.free(team, 'missileboat')], fl.x, fl.z);
 233          add({ id: NavOpt.FIRE_SUPPORT, name: `NGFS ${fl.name}`, util: 0.8 + att * 0.3 + H.enemyEst[f] * 0.05, why: `${att} squad${att === 1 ? '' : 's'} of ours fighting for ${fl.name} by the shore`,
 234            q: [att > 0, H.enemyEst[f] > 0.5, Math.min(1, 0.35 + att * 0.15), guns ? 0.3 : 0.85, !!boat],
 235            run: () => { if (!C.fireSupport(boat, fl.x, fl.z, 150, `gunfire support at ${fl.name}`)) return false; this.coolFor(NavOpt.FIRE_SUPPORT, f, time + 180); this.ops.push({ kind: 'support', t0: time, f, craft: boat }); return true; } });
 236        }
```

- At least one squad of ours within 260 of a coastal flag not ours; 150 s; cooldown 180 s. Refused with any enemy gun on the beach.
- With one squad Q3 is 0.5, close to the bar: it depends on the mood. With two it is sure.

## 16.9 `SAR` (8)

`src/ai/naval-planner.ts:180-191`

```ts
 180      // --- search and rescue: where one of our ships went down (survivors in the water and in the liferafts)
 181      for (const site of C.sar) {
 182        // (people in the rafts last: the search goes on while any are out there)
 183        if (site.team !== team || site.cleared || site.taken || time - site.t > (site.rafts > 0 ? 1800 : 420)) continue;
 184        const sw = this.swimmers(site.x, site.z), lives = sw + site.rafts;
 185        const boat = this.nearestFree([...C.free(team, 'rhib'), ...C.free(team, 'patrolboat')], site.x, site.z);
 186        let foe = 0;
 187        for (const o of g.ships.list) if (o.alive && o.team !== team && Math.hypot(o.pos.x - site.x, o.pos.z - site.z) < 1500) foe++;
 188        add({ id: NavOpt.SAR, name: `SAR ${site.name}`, util: 2 + lives * 0.15, why: `${lives} of ours in the water and the rafts where ${site.name} went down`,
 189          q: [lives > 0, !C.busy(team, 'sar').some((c: any) => c.task.site === site), Math.min(1, 0.5 + lives * 0.08), foe ? 0.3 : 0.9, !!boat],
 190          run: () => { if (!C.rescue(boat, site, 'search and rescue')) return false; site.taken = true; this.ops.push({ kind: 'sar', t0: time, f: -1, craft: boat }); return true; } });
 191      }
```

- The site stays open 420 s, 1800 s while men are in rafts. Refused with an enemy ship within 1500.

## 16.10 `HELO_TRANSFER` (10)

`src/ai/naval-planner.ts:294-308`

```ts
 294        // --- helicopter transfer: a squad goes out by RHIB and is hoisted up a rope into a transport helicopter, which
 295        // flies it to an objective across the water (the helicopter needs no landing site ashore near the harbour)
 296        if (fl.owner !== team && !fl.base && this.cooled(NavOpt.HELO_TRANSFER, f, time) && !(g.nav as any).sameLandmass(base.x, base.z, fl.x, fl.z)) {
 297          const rhib = C.free(team, 'rhib')[0];
 298          const q = rhib ? this.freeSquads(rhib.pos.x, rhib.pos.z, 450, 1)[0] : null;
 299          const orch = g.ai.orchestrator, heli = orch && orch.idleTransport ? orch.idleTransport(team) : -1;
 300          add({ id: NavOpt.HELO_TRANSFER, name: `HELO TRANSFER ${fl.name}`, util: 0.8 + H.value[f] * 0.4, why: `${fl.name} across the water: boat out, helicopter on`,
 301            q: [true, !this.ops.some((o) => !o.done && o.f === f), H.enemyEst[f] <= 3 ? 0.6 : 0, enemyBase ? 0.2 : 0.7, !!(rhib && q && heli >= 0)],
 302            run: () => {
 303              if (!C.heloTransfer(rhib, q, heli, 'up', fl.x, fl.z, Insert.ROPE, `hoisted for ${fl.name}`)) return false;
 304              this.coolFor(NavOpt.HELO_TRANSFER, f, time + 500);
 305              this.ops.push({ kind: 'helo', t0: time, f, q, craft: rhib, heli });
 306              return true;
 307            } });
 308        }
```

- Only to flags off our landmass, estimate ≤ 3. RHIB out, squad hoisted, then a fast-rope insertion. Cooldown 500 s.

## 16.11 `SHIP_BOARD` (11)

`src/ai/naval-planner.ts:358-365`

```ts
 358      // --- ship boarding: the amphibious ship at her rendezvous: a RHIB brings another squad out and up her side
 359      if (ampOp && ampOp.phase === 'rendezvous' && !ampOp.boarded) {
 360        const rhib = C.free(team, 'rhib')[0];
 361        const q = rhib ? this.freeSquads(rhib.pos.x, rhib.pos.z, 450, 1)[0] : null;
 362        add({ id: NavOpt.SHIP_BOARD, name: `BOARD ${ampOp.ship.def.name}`, util: 1.0, why: `reinforce the landing force embarked in ${ampOp.ship.def.name}`,
 363          q: [true, true, 0.6, 0.8, !!(rhib && q)],
 364          run: () => { if (!C.boardShip(rhib, q, ampOp.ship, 'reinforce the landing force')) return false; ampOp.boarded = true; this.ops.push({ kind: 'board', t0: time, f: -1, q, craft: rhib }); return true; } });
 365      }
```

- One extra squad for our own amphibious ship, only while she waits at her rendezvous, once per operation.

## 16.12 `BOAT_LANDING` (12)

`src/ai/naval-planner.ts:255-283`

```ts
 255        // --- boat landing: a patrol or missile boat carries a squad in and covers it with her gun (or a patrol boat's
 256        // RHIB takes it the last stretch)
 257        if (fl.owner !== team && !fl.base && this.cooled(NavOpt.BOAT_LANDING, f, time)) {
 258          const boat = this.nearestFree([...C.free(team, 'patrolboat'), ...C.free(team, 'missileboat')], fl.x, fl.z);
 259          let q = boat ? this.freeSquads(boat.pos.x, boat.pos.z, 450, 1)[0] : null;
 260          // (no squad by the harbour: a transport helicopter ropes one onto her deck first)
 261          const orch = g.ai.orchestrator;
 262          const heli = !q && boat && orch && orch.idleTransport ? orch.idleTransport(team) : -1;
 263          const far = heli >= 0 ? this.freeSquads(boat.pos.x, boat.pos.z, 2500, 1)[0] : null;
 264          if (!q && far) q = far;
 265          const est = H.enemyEst[f];
 266          add({ id: NavOpt.BOAT_LANDING, name: `BOAT LANDING ${fl.name}`, util: 0.7 + H.value[f] * 0.4 - est * 0.15, why: `${fl.name} by the shore (~${est.toFixed(0)} defending)`,
 267            q: [true, !this.ops.some((o) => !o.done && o.f === f), est <= 3 ? Math.min(1, 0.5 + H.value[f] * 0.2) : 0, guns || enemyBase ? 0.2 : 0.75, !!(boat && q)],
 268            run: () => {
 269              const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
 270              this.coolFor(NavOpt.BOAT_LANDING, f, time + 400);
 271              if (far && heli >= 0) {
 272                if (!C.heloTransfer(boat, q, heli, 'down', NaN, NaN, Insert.ROPE, `squad roped onto ${boat.def.name}`)) return false;
 273                this.ops.push({ kind: 'heloDown', t0: time, f, q, craft: boat, beach: B, obj, next: 'landing' });
 274                this.note(`BOAT LANDING ${fl.name}: a helicopter ropes the landing squad onto ${boat.def.name} at sea`);
 275                return true;
 276              }
 277              const ok = boat.def.cls === 'patrolboat' && boat.boatsLeft && boat.boatsLeft.some((x: boolean) => x) && B.grad < 0.05
 278                ? C.tender(boat, q, B, obj, 0, `${boat.def.name}'s RHIB to ${fl.name}`) : C.insert(boat, q, B, obj, B.grad < 0.03 ? 'wade' : 'beach', `boat landing at ${fl.name}`);
 279              if (!ok) return false;
 280              this.ops.push({ kind: 'landing', t0: time, f, q, craft: boat, beach: B, obj });
 281              return true;
 282            } });
 283        }
```

- Estimate ≤ 3. The squad comes from within 450 of the boat, or is roped onto her deck by a helicopter from within 2500. Cooldown 400 s, also when the start fails.
- Patrol boat with a RHIB and gradient < 0.05: the RHIB takes them in. Else the boat herself: wading under 0.03, beached above.

## 16.13 Following up

`src/ai/naval-planner.ts:454-516`

```ts
 454    /** Follow-ups of operations under way: raids withdrawn, landings chained after a helicopter transfer, termination. */
 455    private tend(time: number): void {
 456      const C = this.C, g = this.game;
 457      for (const o of this.ops) {
 458        if (o.done) continue;
 459        const c = o.craft;
 460        if (o.kind === 'raid') {
 461          const q = o.q;
 462          if (!q || q.alive === 0) { o.done = true; this.note(`RAID ${o.obj.name}: the raiding party lost`); continue; }
 463          // ashore: held to the raid (not retasked), until the withdrawal
 464          // (ashore, craft-ops keeps it held to the raid: the commander does not retask it until the withdrawal)
 465          if (!q.navalLanding && !o.heli) {
 466            if (!(q.landedAt >= o.t0 - 1)) { o.done = true; this.note(`RAID ${o.obj.name}: called off — the raiding party never got away`); continue; }
 467            o.heli = 1;
 468          }
 469          const taken = o.obj.flag && o.obj.flag.owner === this.team();
 470          if (o.heli && (time - o.t0 > 360 || taken) && !o.next) {
 471            // the planned withdrawal (or, the flag taken and quiet, they stay: the raid becomes a lodgement)
 472            if (taken && this.host.enemyEst[o.f] < 1) { q.held = ''; o.done = true; this.perma('Termination', `raid on ${o.obj.name}: objective taken and quiet — the raiding party stays and is released`, 'Raid'); continue; }
 473            const boat = this.nearestFree([...C.free(this.team(), 'rhib'), ...C.free(this.team(), 'patrolboat')], o.beach.x, o.beach.z);
 474            if (boat && C.extract(boat, q, o.beach, `withdrawal from the raid on ${o.obj.name}`)) { o.next = 'extract'; this.note(`RAID ${o.obj.name}: withdrawal — ${boat.def.name} to take the party off`); }
 475            else if (time - o.t0 > 600) { q.held = ''; o.done = true; }
 476          }
 477          if (o.next === 'extract' && !q.navalLanding) { o.done = true; q.held = ''; this.perma('Termination', `raid on ${o.obj.name}: party withdrawn by sea`, 'Raid'); }
 478          continue;
 479        }
 480        if (o.kind === 'heloDown') {
 481          if (c.task) continue;
 482          o.done = true;
 483          if (c.cargo.length && o.q && C.insert(c, o.q, o.beach, o.obj, o.beach.grad < 0.03 ? 'wade' : 'beach', `boat landing at ${o.obj.name}`)) this.ops.push({ kind: 'landing', t0: time, f: o.f, q: o.q, craft: c });
 484          continue;
 485        }
 486        if (o.kind === 'amph') {
 487          const op = g.navalAI && g.navalAI.ops[this.team()];
 488          if (!op || op.ship !== o.amph) {
 489            o.done = true;
 490            this.perma('Termination', `amphibious assault on ${o.obj.name}: ${o.obj.flag && o.obj.flag.owner === this.team() ? 'mission accomplished, the landing force released to the theatre' : 'operation over, forces released'}`);
 491          }
 492          continue;
 493        }
 494        if (o.kind === 'flotilla') {
 495          if (!o.lcs!.some((x: any) => x.alive && x.task && x.task.kind === 'lift')) {
 496            o.done = true;
 497            this.perma('Termination', `shore-to-shore landing at ${o.obj.name}: ${o.obj.flag && o.obj.flag.owner === this.team() ? 'objective taken' : 'landing over'}, forces released`, 'Landing flotilla');
 498          } else if (!o.next && o.lcs!.every((x: any) => !x.alive || !x.task || x.task.phase !== 'park' && x.task.phase !== 'vehicles' && x.task.phase !== 'troops')) {
 499            o.next = 'rehearsal';
 500            this.perma('Rehearsal', `roll calls in from every craft, comms checked; flotilla forming up for ${o.obj.name}`, 'Landing flotilla');
 501          } else if (o.next === 'rehearsal' && o.lcs!.some((x: any) => x.task && x.task.phase === 'run')) {
 502            o.next = 'action';
 503            this.perma('Action', `craft on their run-in to ${o.obj.name}`, 'Landing flotilla');
 504          }
 505          continue;
 506        }
 507        // the rest: over when the craft is free again
 508        if (!c || !c.task || !c.alive || time - o.t0 > 1200) o.done = true;
 509      }
 510      for (let i = this.ops.length - 1; i >= 0; i--) if (this.ops[i].done && time - this.ops[i].t0 > 60) this.ops.splice(i, 1);
 511    }
 512
 513    /** PERMA milestones reported by the amphibious op (naval-ai.js). */
 514    milestone(step: string, text: string): void { this.perma(step, text); }
 515
 516    report(): any { return { ...this.stats, running: this.ops.filter((o) => !o.done).map((o) => o.kind).join(' '), last: this.lastTrace }; }
```

---

# 17. Craft execution

## 17.1 Constants and orders

`src/naval/craft-ops.js:34-272`

```js
  34   *    down the stern ramp) to ferry a squad or supplies in, troops carried for landings of her own.
  35   */
  36
  37  const _v = new THREE.Vector3(), _w = new THREE.Vector3();
  38  const TICK = 0.5;
  39  /** Craft an amphibious ship's well deck takes (the doctrine's 5–7 landing craft). */
  40  export const BAY_CAP = 6;
  41  const LACM_R = 2600, MRT_R = 1800;
  42
  43  /** Radio name of a craft. */
  44  const callsign = (c) => c.def.name;
  45
  46  export class CraftOps {
  47    /** @param {any} game */
  48    constructor(game) {
  49      this.game = game;
  50      this.sys = game.ships;
  51      this.time = 0;
  52      this._t = 0;
  53      this.craft = this.sys.list.filter((s) => s.def.small);
  54      const R = game.render;
  55      /** A liferaft, made with the match so that its shader is ready when a ship goes down. */
  56      this._raftMat = new THREE.MeshLambertMaterial({ color: 0xe8661c });
  57      if (R && R.setupMaterial) R.setupMaterial(this._raftMat);
  58      this._raftGeo = [new THREE.CylinderGeometry(1.25, 1.35, 0.42, 8), new THREE.ConeGeometry(1.15, 1.0, 8).translate(0, 0.7, 0)];
  59      if (R && R.sample) R.sample(this._raftGeo[0], this._raftMat);
  60      for (const c of this.craft) this._reset(c);
  61      /** flotillas of landing craft (Way 2) */
  62      this.fleets = [];
  63      /** rope climbers: {u, from: () => Vector3, to: () => Vector3, t, dur, done: () => void} */
  64      this.climbers = [];
  65      /** launched tenders (patrol boat RHIBs): kinematic boats */
  66      this.tenders = [];
  67      /** where ships went down: {x, z, team, rafts, t} */
  68      this.sar = [];
  69      /** Liferafts adrift where a ship went down: {site, x, z, n, vx, vz, mesh} (picked up by a SAR boat alongside). */
  70      this.rafts = [];
  71      this.stats = { tasks: 0, inserted: 0, extracted: 0, rescued: 0, rafts: 0, lacm: 0, lacmMrt: 0, vehLoaded: 0, vehLanded: 0, bayStowed: 0, hoisted: 0, roped: 0, shipBoarded: 0, rollCalls: 0, fleets: 0, tenders: 0, supplies: 0, respawns: 0 };
  72      this.recent = [];
  73      game.bus.on('ship:sunk', (s) => this._sunk(s));
  74      game.bus.on('ship:respawn', (s) => { if (s.def.small) { this._reset(s); this.stats.respawns++; } });
  75    }
  76
  77    _reset(c) {
  78      c.task = null; c.cargo = []; c.vcargo = []; c.stowedIn = null; c.rampWant = false; c.beached = false; c.lane = 0;
  79    }
  80
  81    // ------------------------------------------------------------------------------------------------ queries
  82
  83    /** Craft of a class free for a task (alive, alongside or idle at sea, not carrying out one). */
  84    free(team, cls) {
  85      return this.craft.filter((c) => c.team === team && c.def.cls === cls && c.alive && !c.abandon && !c.task && !c.stowedIn && this.sys.condition(c) > 0.5);
  86    }
  87
  88    /** Craft stowed in an amphibious ship's well deck. */
  89    stowed(ship) { return this.craft.filter((c) => c.stowedIn === ship); }
  90
  91    /** Craft of a side out on a task of a kind. */
  92    busy(team, kind) { return this.craft.filter((c) => c.team === team && c.task && c.task.kind === kind); }
  93
  94    /**
  95     * Land-attack cruise missile reach of a missile boat over (x, z): her own range, or through one of our mobile
  96     * radar trucks (crewed, alive) inside her range whose radar circle holds the target. null when out of reach.
  97     * @returns {{mrt: any}|null}
  98     */
  99    lacmReach(c, x, z) {
 100      const d = Math.hypot(x - c.pos.x, z - c.pos.z);
 101      if (d <= LACM_R) return { mrt: null };
 102      for (const v of this.game.vehicles.list) {
 103        if (!v.alive || !v.def || v.def.type !== 'radar' || (v.occupied ? v.team : v.spawn && v.spawn.team) !== c.team) continue;
 104        if (Math.hypot(v.pos.x - c.pos.x, v.pos.z - c.pos.z) <= LACM_R && Math.hypot(x - v.pos.x, z - v.pos.z) <= MRT_R) return { mrt: v };
 105      }
 106      return null;
 107    }
 108
 109    // ------------------------------------------------------------------------------------------------ orders (planner)
 110
 111    /**
 112     * A squad put ashore at a beach for an objective: mode 'wade' | 'beach'; then she lies off in support.
 113     * @param {any} c craft @param {any} q squad @param {{x:number,z:number,ax:number,az:number,wx:number,wz:number}} beach
 114     * @param {{x:number,z:number,flag?:any,name:string}} obj
 115     */
 116    insert(c, q, beach, obj, mode = 'beach', why = '', hold = '') {
 117      if (!this._take(c, 'insert', why)) return false;
 118      c.task = { kind: 'insert', phase: 'embark', t0: this.time, q, beach, obj, mode, why, hold, team: c.team };
 119      this._callSquad(c, q, `${mode === 'wade' ? 'wade ashore' : 'beach landing'} from ${c.def.name}: ${obj.name}`);
 120      return true;
 121    }
 122
 123    /** A squad on a beach taken off (withdrawal / extraction by sea), then home (or to `to`: a ship to climb aboard). */
 124    extract(c, q, beach, why = '') {
 125      if (!this._take(c, 'extract', why)) return false;
 126      c.task = { kind: 'extract', phase: 'transit', t0: this.time, q, beach, why, team: c.team };
 127      q.held = `extraction by sea: ${c.def.name}`; q.navalLanding = c.task;
 128      q.order = Order.MOVE; q.destX = beach.x; q.destZ = beach.z; q.destR = 8; q.planTime = -100; q.posture = Posture.REGROUP;
 129      this.sys.goTo(c, beach.ax, beach.az, 1);
 130      return true;
 131    }
 132
 133    /** Search and rescue where a ship went down. */
 134    rescue(c, site, why = '') {
 135      if (!this._take(c, 'sar', why)) return false;
 136      c.task = { kind: 'sar', phase: 'transit', t0: this.time, site, why, team: c.team };
 137      this.sys.goTo(c, site.x, site.z, 1);
 138      return true;
 139    }
 140
 141    /**
 142     * Helicopter transfer with a boat: 'up' — her squad climbs the rope into a hovering helicopter, which flies them on
 143     * to (x, z) by `method` (or home); 'down' — a squad fast-ropes from a helicopter onto her.
 144     */
 145    heloTransfer(c, q, heli, dir, x = NaN, z = NaN, method = Insert.LAND, why = '') {
 146      if (!this._take(c, 'helo', why)) return false;
 147      c.task = { kind: 'helo', phase: dir === 'up' ? 'embark' : 'station', t0: this.time, q, heli, dir, x, z, method, why, team: c.team, next: 0 };
 148      if (dir === 'up') this._callSquad(c, q, `helicopter transfer from ${c.def.name}`);
 149      else {
 150        // she runs out to a clear patch of sea off the harbour and holds there; the squad boards the helicopter
 151        // meanwhile (its own pickup: at the pad or in the field) and is flown out to her station to rope down
 152        const p = this._offHarbour(c, 380);
 153        const orch = this.game.ai && this.game.ai.orchestrator;
 154        let h = heli;
 155        const free = (k) => k >= 0 && orch.manifests[k] && orch.manifests[k].mode === 0 && orch.manifests[k].insertSquad < 0 && orch.manifests[k].squadId < 0;
 156        if (!orch || !free(h) || !orch.requestInsertion(h, q, p.x, p.z, Insert.ROPE, this.game.time)) {
 157          h = orch && orch.idleTransport ? orch.idleTransport(c.team) : -1;
 158          if (h < 0 || !orch.requestInsertion(h, q, p.x, p.z, Insert.ROPE, this.game.time)) { c.task = null; this._end(c, 'no helicopter free'); return false; }
 159        }
 160        c.task.heli = h;
 161        q.held = `fast-rope onto ${c.def.name}`; q.navalLanding = c.task;
 162        this.sys.goTo(c, p.x, p.z, 1);
 163        c.task.sx = p.x; c.task.sz = p.z;
 164      }
 165      return true;
 166    }
 167
 168    /** A squad carried out to a friendly ship and up a line onto her deck. */
 169    boardShip(c, q, ship, why = '') {
 170      if (!this._take(c, 'board', why)) return false;
 171      c.task = { kind: 'board', phase: 'embark', t0: this.time, q, ship, why, team: c.team, next: 0, side: 1 };
 172      this._callSquad(c, q, `boarding ${ship.def.name} by rope`);
 173      return true;
 174    }
 175
 176    /**
 177     * Landing craft lift (combat loaded): vehicles driven aboard, then troops; roll call; then Way 1 (`amph`: into the
 178     * amphibious ship's well deck, landed with her assault) or Way 2 (a flotilla `fleet`: run in to `beach` together).
 179     */
 180    lift(c, vehicles, squads, opt) {
 181      if (!this._take(c, 'lift', opt.why || '')) return false;
 182      const orch = this.game.ai && this.game.ai.orchestrator;
 183      // combat loading: what must land first boards last (nearest the ramp) — the armour lands first, so it goes
 184      // aboard last; the supply vehicles first, at the after end of the well
 185      const order = vehicles.slice().sort((a, b) => (a.def.role === 'armor' ? 1 : 0) - (b.def.role === 'armor' ? 1 : 0));
 186      // (the crews keep their vehicles: withheld from other tasking, driven by the landing routine, not their own AI)
 187      for (const v of order) { if (orch) orch.lock(v, true); v.craftLift = c; v.dockDrive = true; v.controls.throttle = 0; v.controls.brake = true; }
 188      c.task = { kind: 'lift', phase: 'park', t0: this.time, veh: order, vi: 0, squads, amph: opt.amph || null, fleet: opt.fleet || null, beach: opt.beach || null, obj: opt.obj || null, why: opt.why || '', team: c.team, drives: [], staged: false };
 189      c.lane = 0;
 190      for (const q of squads) this._callSquad(c, q, `landing craft ${c.def.name}${opt.amph ? ` (to ${opt.amph.def.name})` : ''}`, true);
 191      return true;
 192    }
 193
 194    /** A flotilla (Way 2): the landing craft given, a beach and an objective. */
 195    flotilla(team, list, beach, obj, why) {
 196      const F = { team, list, beach, obj, why, phase: 'loading', t0: this.time, id: this.fleets.length };
 197      this.fleets.push(F);
 198      this.stats.fleets++;
 199      return F;
 200    }
 201
 202    /** Missile boat: a land-attack barrage at (x, z) (moves into reach first: hers, or through an MRT's circle). */
 203    lacmStrike(c, x, z, n, why = '', name = '') {
 204      if (!this._take(c, 'lacm', why)) return false;
 205      c.task = { kind: 'lacm', phase: 'transit', t0: this.time, x, z, n, why, name, team: c.team };
 206      const p = this._firingPoint(c, x, z, LACM_R * 0.85);
 207      if (p) this.sys.goTo(c, p.x, p.z, 1);
 208      return true;
 209    }
 210
 211    /** Missile / patrol boat: out to a firing position off (x, z) to fight an enemy ship or support a landing. */
 212    fireSupport(c, x, z, dur, why = '', anti = false) {
 213      if (!this._take(c, anti ? 'ashm' : 'support', why)) return false;
 214      c.task = { kind: anti ? 'ashm' : 'support', phase: 'transit', t0: this.time, x, z, dur, why, team: c.team };
 215      const p = anti ? this._firingPoint(c, x, z, 2600) : this._firingPoint(c, x, z, 650);
 216      if (p) this.sys.goTo(c, p.x, p.z, 1);
 217      return true;
 218    }
 219
 220    /** Patrol boat: her davit RHIB away with a squad (or supply crates) to a beach. */
 221    tender(c, q, beach, obj, crates, why = '') {
 222      if (!this._take(c, 'tender', why)) return false;
 223      c.task = { kind: 'tender', phase: q ? 'embark' : 'transit', t0: this.time, q, beach, obj, crates, why, team: c.team };
 224      if (q) this._callSquad(c, q, `${c.def.name}'s RHIB to ${obj.name}`);
 225      else this.sys.goTo(c, beach.ax2 ?? beach.ax, beach.az2 ?? beach.az, 1);
 226      return true;
 227    }
 228
 229    /** Into an amphibious ship's well deck (requested by the craft: she waits while the ship has no room). */
 230    toBay(c, amph, why = '') {
 231      if (c.task && c.task.kind !== 'lift') return false;
 232      // (a landing craft still loading goes on loading: she heads for the ship once her roll is called)
 233      if (!c.task) { this._take(c, 'bay', why); c.task = { kind: 'bay', phase: 'bay', t0: this.time, amph, why, team: c.team }; }
 234      else c.task.amph = amph;
 235      return true;
 236    }
 237
 238    /** The amphibious ship at her launch point: everything in her well deck goes, each craft on its run to the beach. */
 239    launchBay(amph, beach, obj) {
 240      const list = this.stowed(amph);
 241      // her stern gate comes down and the dock floods to float them out (no deballasting at sea: ships.js _gateStep)
 242      if (list.length) { amph.floodOut = this.time + 240; this.sys.hold(amph); }
 243      list.forEach((c, k) => {
 244        this._unstow(c);
 245        const b = this._spread(beach, k, list.length);
 246        if (!c.task) c.task = { kind: 'lift', phase: 'run', t0: this.time, veh: [], squads: [], team: c.team, why: 'assault wave' };
 247        c.task.phase = 'run'; c.task.beach = b; c.task.obj = obj; c.task.t0 = this.time; c.task.amph = null;
 248        this.sys.beachAt(c, b.x, b.z, 1);
 249      });
 250      // troops who came up her side by the rope (ship boarding) go down to the well deck and into the craft
 251      if (list.length && amph.embarkedTroops) {
 252        const qs = new Set();
 253        amph.embarkedTroops.forEach((u, i) => {
 254          if (!u.alive || u.ship !== amph || !u.pinned) return;
 255          const c = list[i % list.length];
 256          u.navalShip = null;
 257          this._board(c, u, u.pos, 2.5);
 258          for (const q of this.game.ai.squads.squads) if (q.embarkedIn === amph && q.members.includes(this.game.soldiers.indexOf(u))) { qs.add(q); if (!c.task.squads.includes(q)) c.task.squads.push(q); }
 259        });
 260        for (const q of qs) { q.embarkedIn = null; q.held = `landing craft to ${obj.name}`; }
 261        amph.embarkedTroops.length = 0;
 262      }
 263      if (list.length) this._radio(amph.team, amph.def.name, `Away all boats: ${list.length} craft from the well deck for ${obj.name}.`);
 264      return list.length;
 265    }
 266
 267    /** Called back to the berth, whatever she was doing. */
 268    recall(c, why = '') {
 269      if (c.task) this._end(c, why || 'recalled');
 270    }
 271
 272    // ------------------------------------------------------------------------------------------------ per frame
```

## 17.2 Step, take, end, loss

`src/naval/craft-ops.js:274-343`

```js
 274    update(dt) {
 275      this.time += dt;
 276      this._climbStep(dt);
 277      this._tenderStep(dt);
 278      this._raftStep(dt);
 279      if ((this._t += dt) < TICK) { this._driveStep(dt); return; }
 280      const T = this._t; this._t = 0;
 281      for (const c of this.craft) {
 282        if (!c.alive || c.sunk) { if (c.task) this._lost(c); continue; }
 283        if (c.task) this._step(c, T);
 284        else if (!c.atBerth && !c.stowedIn && c.order.kind === 'hold' && c.berth && !c._homing) { c._homing = true; this.sys.returnToBerth(c, 0.9); }
 285        if (c.atBerth) c._homing = false;
 286      }
 287      for (const F of this.fleets) this._fleetStep(F);
 288      this.fleets = this.fleets.filter((F) => F.phase !== 'done');
 289      this._driveStep(dt);
 290    }
 291
 292    /** After the ships moved: the people aboard in their places, the stowed craft in the well deck. */
 293    place() {
 294      for (const c of this.craft) {
 295        if (!c.cargo.length || c.sunk) continue;
 296        const S = c.L.seats || [];
 297        c.cargo.forEach((u, i) => {
 298          if (!u.alive || !u.pinned || u.vehicle || u.craft !== c) return;
 299          const st = S[i % Math.max(1, S.length)] || { x: 0, y: c.def.D, z: 0, yaw: 0, sit: 0 };
 300          // (more aboard than places: standing in the gaps)
 301          const extra = S.length ? Math.floor(i / S.length) : 0;
 302          c.toWorld(st.x + extra * 0.4, st.y, st.z - extra * 0.5, _v);
 303          if (u.climbIn) {
 304            const k = Math.min(1, (this.time - u.climbIn.t0) / u.climbIn.dur), e = k * k * (3 - 2 * k);
 305            u.pos.set(u.climbIn.x + (_v.x - u.climbIn.x) * e, u.climbIn.y + (_v.y - u.climbIn.y) * e + Math.sin(Math.PI * k) * 0.8, u.climbIn.z + (_v.z - u.climbIn.z) * e);
 306            if (k >= 1) u.climbIn = null;
 307          } else u.pos.copy(_v);
 308          u.yaw = c.yaw + (st.yaw || 0); u.vx = u.vz = 0; u.speed = 0;
 309          u.ncuAct = !u.climbIn && st.sit ? NCU_ACT.SIT : 0;
 310          u.ship = c;
 311        });
 312      }
 313      for (const C of this.climbers) {
 314        const u = C.u;
 315        if (!u.alive) continue;
 316        C.from(_v); C.to(_w);
 317        const k = Math.min(1, C.t / C.dur);
 318        u.pos.set(_v.x + (_w.x - _v.x) * k, _v.y + (_w.y - _v.y) * k, _v.z + (_w.z - _v.z) * k);
 319        u.vx = u.vz = 0; u.rappel = true; u.grounded = false;
 320      }
 321    }
 322
 323    // ------------------------------------------------------------------------------------------------ the tasks
 324
 325    _step(c, T) {
 326      const t = c.task;
 327      switch (t.kind) {
 328        case 'insert': this._insertStep(c, t); break;
 329        case 'extract': this._extractStep(c, t); break;
 330        case 'sar': this._sarStep(c, t); break;
 331        case 'helo': this._heloStep(c, t); break;
 332        case 'board': this._boardStep(c, t); break;
 333        case 'lift': this._liftStep(c, t, T); break;
 334        case 'bay': this._bayStep(c, t); break;
 335        case 'lacm': this._lacmStep(c, t); break;
 336        case 'ashm': case 'support': this._supportStep(c, t); break;
 337        case 'tender': this._tenderTask(c, t); break;
 338        case 'home': this._homeStep(c, t); break;
 339        default: this._end(c, 'unknown task');
 340      }
 341    }
 342
 343    /** Squad ashore from a boat. */
```

`src/naval/craft-ops.js:1494-1590`

```js
1494    /** A point off her own harbour, `r` metres out to sea (the rendezvous / a clear stretch for a helicopter). */
1495    _offHarbour(c, r) {
1496      const b = BASES.find((q) => q.team === c.team) || BASES[c.team];
1497      const p = baseToWorld(b, BASE.coast - r - 120, -300);
1498      const s = this.sys.seaRoomNear(c.def.T, p.x, p.z, 40);
1499      return s || p;
1500    }
1501
1502    /** A firing position for her: at sea within `range` of (x, z), on the near side, with sea room. */
1503    _firingPoint(c, x, z, range) {
1504      const dx = c.pos.x - x, dz = c.pos.z - z, d = Math.hypot(dx, dz) || 1;
1505      const r = Math.min(d, range * 0.9);
1506      for (let k = 0; k < 16; k++) {
1507        const a = Math.atan2(dx, dz) + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.25;
1508        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
1509        const s = this.sys.seaRoomNear(c.def.T, px, pz, this.sys._need(c.def));
1510        if (s && Math.hypot(s.x - x, s.z - z) < range) return s;
1511      }
1512      return null;
1513    }
1514
1515    /** The k-th of n landing points spread along the coast round a beach (line abreast, 40 m apart). */
1516    _spread(B, k, n) {
1517      const off = (k - (n - 1) / 2) * 40, ux = B.ux ?? 1, uz = B.uz ?? 0;
1518      return { ...B, x: B.x + ux * off, z: B.z + uz * off, ax: B.ax + ux * off, az: B.az + uz * off, wx: (B.wx ?? B.x) + ux * off, wz: (B.wz ?? B.z) + uz * off };
1519    }
1520
1521    // ------------------------------------------------------------------------------------------------ bookkeeping
1522
1523    _take(c, kind, why) {
1524      if (!c || !c.alive || c.task) return false;
1525      this.stats.tasks++;
1526      this.recent.push(`${this.time.toFixed(0)}s ${c.def.name}: ${kind}${why ? ` — ${why}` : ''}`);
1527      if (this.recent.length > 30) this.recent.shift();
1528      c._homing = false;
1529      return true;
1530    }
1531
1532    _end(c, why) {
1533      const t = c.task;
1534      if (!t) return;
1535      for (const D of t.drives || []) if (!D.done && D.mode !== 'out' && !c.vcargo.includes(D.v)) this._driveEnd(c, t, D, false);
1536      // whoever is still aboard: ashore at the berth when she gets there (home task); a squad still held is released
1537      for (const q of [t.q, ...(t.squads || [])]) if (q && q.navalLanding === t) { q.navalLanding = null; if (q.held && !q.embarkedIn) q.held = ''; }
1538      for (const v of t.veh || []) if (v.craftLift === c && !c.vcargo.includes(v)) this._unlock(v);
1539      c.rampWant = false;
1540      this.recent.push(`${this.time.toFixed(0)}s ${c.def.name}: ${t.kind} over (${why})`);
1541      if (this.recent.length > 30) this.recent.shift();
1542      if (c.cargo.length || c.vcargo.length) {
1543        c.task = { kind: 'home', phase: 'home', t0: this.time, team: c.team, squads: t.squads || [], veh: [] };
1544        if (c.beached) this.sys.unbeach(c);
1545        if (!c.atBerth) setTimeout0(() => this.sys.returnToBerth(c, 1), 0);
1546        if (t.kind === 'home') { for (const u of c.cargo.slice()) this._dropAt(c, u, c.pos.x, c.pos.z); for (const v of c.vcargo) this._release(v, null); c.vcargo.length = 0; c.task = null; }
1547        return;
1548      }
1549      c.task = null;
1550      if (!c.atBerth && !c.stowedIn) { if (c.beached) this.sys.unbeach(c); this.sys.returnToBerth(c, 1); }
1551    }
1552
1553    /** She sank with people aboard: they are in the water now. */
1554    _lost(c) {
1555      const t = c.task;
1556      for (const u of c.cargo.slice()) { this._unseat(c, u); u.pinned = false; u.ncuAct = 0; }
1557      for (const v of c.vcargo) this._unlock(v);
1558      c.vcargo.length = 0;
1559      if (t) {
1560        for (const q of [t.q, ...(t.squads || [])]) if (q && q.navalLanding === t) { q.navalLanding = null; q.held = ''; }
1561        for (const v of t.veh || []) this._unlock(v);
1562        for (const D of t.drives || []) { D.done = true; if (D.v.craftLift === c) this._unlock(D.v); }
1563        this.recent.push(`${this.time.toFixed(0)}s ${c.def.name}: lost on ${t.kind}`);
1564      }
1565      c.task = null; c.stowedIn = null;
1566    }
1567
1568    _sunk(s) {
1569      // the people who missed the boats: liferafts and swimmers, where she went down
1570      const C = s.crewmen;
1571      let rafts = 0;
1572      if (C) for (let i = 0; i < C.n; i++) if (C.alive[i] && C.muster[i] === -2) rafts++;
1573      const site = { x: s.pos.x, z: s.pos.z, team: s.team, rafts, t: this.time, name: s.def.name, cls: s.def.cls };
1574      this.sar.push(site);
1575      if (this.sar.length > 8) this.sar.shift();
1576      // the rafts themselves (up to eight aboard each), over the side round where she went down, drifting downwind
1577      if (rafts > 0) {
1578        const k = Math.min(12, Math.ceil(rafts / 8)), wind = (s.pos.x * 0.013 + s.pos.z * 0.007) % (Math.PI * 2);
1579        for (let i = 0; i < k; i++) {
1580          const n = Math.ceil(rafts / k) - (i < Math.ceil(rafts / k) * k - rafts ? 1 : 0);
1581          if (n <= 0) continue;
1582          const a = s.yaw + (i / k) * Math.PI * 2, r = s.def.B * 0.5 + 6 + (i % 2) * 7;
1583          const sp = 0.25 + 0.1 * ((i * 37) % 5) / 5;
1584          this._raft(site, s.pos.x + Math.sin(a) * r, s.pos.z + Math.cos(a) * r, n, Math.sin(wind + i * 0.15) * sp, Math.cos(wind + i * 0.15) * sp);
1585        }
1586      }
1587      if (s.def.small) this._lost(s);
1588      // craft stowed in a ship that went down go with her
1589      for (const c of this.craft) if (c.stowedIn === s) { c.stowedIn = null; if (c.alive) { this.sys._founder(c, 'LOST WITH HER SHIP'); c.sinking = 0.99; } }
1590    }
```

## 17.3 Landing a squad (`insert`)

`src/naval/craft-ops.js:343-397`

```js
 343    /** Squad ashore from a boat. */
 344    _insertStep(c, t) {
 345      const g = this.game, el = this.time - t.t0;
 346      if (t.phase === 'embark') {
 347        if (this._embark(c, t.q, el, 200)) {
 348          if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
 349          this._rollCall(c, t.q);
 350          t.phase = 'transit'; t.t0 = this.time;
 351          this.sys.goTo(c, t.beach.ax, t.beach.az, 1);
 352        }
 353        return;
 354      }
 355      if (t.phase === 'transit') {
 356        if (!c.cargo.some((u) => u.alive)) { this._end(c, 'everyone aboard lost'); return; }
 357        if (Math.hypot(t.beach.ax - c.pos.x, t.beach.az - c.pos.z) < Math.max(30, c.def.L) || c.order.kind === 'hold') {
 358          t.phase = 'runin'; t.t0 = this.time;
 359          if (t.mode === 'wade') this.sys.goTo(c, t.beach.wx, t.beach.wz, 0.4);
 360          else this.sys.beachAt(c, t.beach.x, t.beach.z, 0.55);
 361        }
 362        if (el > 700) this._end(c, 'transit too long');
 363        return;
 364      }
 365      if (t.phase === 'runin') {
 366        const there = t.mode === 'wade' ? (c.order.kind === 'hold' || Math.hypot(t.beach.wx - c.pos.x, t.beach.wz - c.pos.z) < c.def.L * 0.7) : c.beached;
 367        if (there || el > 120) { t.phase = 'drop'; t.t0 = this.time; t.next = 0; if (t.mode === 'wade') this.sys.hold(c); }
 368        return;
 369      }
 370      if (t.phase === 'drop') {
 371        // one by one over the side (wading) or over the bow (beached); the landing craft's ramp first
 372        if (c.L.gate) { c.rampWant = true; if ((c.gateT || 0) < 0.98) return; }
 373        if (this.time < t.next) return;
 374        const u = c.cargo.find((x) => x.alive && x.craft === c);
 375        if (u) {
 376          this._dropOff(c, u, t.mode === 'wade' ? 'side' : 'bow', t.obj, t.mode === 'wade' ? Posture.BOUND : Posture.ASSAULT);
 377          t.next = this.time + (t.mode === 'wade' ? 0.9 : 0.5);
 378          return;
 379        }
 380        this.stats.inserted++;
 381        this._squadAshore(t.q, t.obj, t.mode === 'wade' ? Posture.BOUND : Posture.ASSAULT, t.hold);
 382        this._radio(c.team, callsign(c), `${t.q ? 'Squad' : 'Troops'} ashore at ${t.obj.name}${t.mode === 'wade' ? ', wading in' : ''}. Lying off in support.`);
 383        c.rampWant = false;
 384        t.phase = 'support'; t.t0 = this.time;
 385        if (c.beached) this.sys.unbeach(c);
 386        const p = this._firingPoint(c, t.obj.x, t.obj.z, 500) || { x: t.beach.ax, z: t.beach.az };
 387        this.sys.goTo(c, p.x, p.z, 0.6);
 388        if (this.game.navalWeapons && c.mounts.some((m) => m.kind === 'gun')) this.game.navalWeapons.fireMission(c, t.obj.x, t.obj.z, this.time + 90);
 389        return;
 390      }
 391      if (t.phase === 'support') {
 392        // (the squad on its objective, or a while gone by: home)
 393        const q = t.q, near = q && q.alive > 0 && Math.hypot(q.cx - t.obj.x, q.cz - t.obj.z) < 40;
 394        if (el > 150 || near || (q && q.alive === 0)) this._end(c, near ? 'squad on its objective' : 'support over');
 395      }
 396      void g;
 397    }
```

## 17.4 Taking a squad off (`extract`), and search and rescue

`src/naval/craft-ops.js:399-430`

```js
 399    _extractStep(c, t) {
 400      const el = this.time - t.t0, q = t.q;
 401      if (!q || q.alive === 0) { this._end(c, 'nobody left to take off'); return; }
 402      if (t.phase === 'transit') {
 403        if (Math.hypot(t.beach.ax - c.pos.x, t.beach.az - c.pos.z) < Math.max(30, c.def.L) || c.order.kind === 'hold') {
 404          t.phase = 'runin'; t.t0 = this.time; this.sys.beachAt(c, t.beach.x, t.beach.z, 0.5);
 405        }
 406        if (el > 700) this._end(c, 'transit too long');
 407        return;
 408      }
 409      if (t.phase === 'runin') { if (c.beached || el > 120) { t.phase = 'load'; t.t0 = this.time; } return; }
 410      if (t.phase === 'load') {
 411        if (c.L.gate) c.rampWant = true;
 412        // over the bow: whoever of the squad reaches her bow climbs in
 413        const bow = c.L.craft && c.L.gate ? c.L.gate.z + 3 : c.model.zBow;
 414        c.toWorld(0, 0, bow, _w);
 415        q.order = Order.MOVE; q.destX = _w.x; q.destZ = _w.z; q.destR = 4;
 416        this._climbAboard(c, q, _w, 7);
 417        const left = this._members(q).filter((u) => !u.craft).length;
 418        if (!left || el > 120) {
 419          if (!c.cargo.length) { this._end(c, 'nobody reached her'); return; }
 420          this._rollCall(c, q);
 421          this.stats.extracted++;
 422          c.rampWant = false; this.sys.unbeach(c);
 423          t.phase = 'home'; t.t0 = this.time;
 424          q.held = `withdrawn by sea: ${c.def.name}`;
 425          setTimeout0(() => this.sys.returnToBerth(c, 1), 0);
 426        }
 427        return;
 428      }
 429      if (t.phase === 'home') this._homeStep(c, t);
 430    }
```

`src/naval/craft-ops.js:432-525`

```js
 432    _sarStep(c, t) {
 433      const el = this.time - t.t0, site = t.site;
 434      if (t.phase === 'home') { this._homeStep(c, t); return; }
 435      const seats = Math.max(4, (c.L.seats || []).length);
 436      // swimmers of our side round the wreck: the nearest first; pick up whoever comes within reach of her
 437      const reach = c.def.L * 0.5 + 6;
 438      let near = null, nd = 1e9;
 439      for (const u of this.game.soldiers) {
 440        if (!u.alive || u.team !== c.team || !u.swimming || u.vehicle || u.craft) continue;
 441        if (Math.hypot(u.pos.x - site.x, u.pos.z - site.z) > 420) continue;
 442        const d = Math.hypot(u.pos.x - c.pos.x, u.pos.z - c.pos.z);
 443        if (d < reach && c.cargo.length < seats + 6) {
 444          _w.copy(u.pos); this._board(c, u, _w, 1.6);
 445          this.stats.rescued++;
 446          continue;
 447        }
 448        if (d < nd) { nd = d; near = u; }
 449      }
 450      // the liferafts: she comes alongside each one, slow, and takes its people off over the side
 451      let raft = null, rd = 1e9;
 452      for (const R of this.rafts.slice()) {
 453        if (R.site !== site) continue;
 454        const d = Math.hypot(R.x - c.pos.x, R.z - c.pos.z);
 455        // (as many as she has room for: seats, and her deck packed — a full boat takes them home and comes back)
 456        const room = seats + 8 - c.cargo.length - (t.survivors || 0);
 457        if (d < reach && Math.abs(c.speed) < 3 && R.n <= room) { this._raftAboard(c, R, t); continue; }
 458        if (R.n > room) continue;
 459        if (d < rd) { rd = d; raft = R; }
 460      }
 461      site.rafts = this.rafts.filter((R) => R.site === site).reduce((n, R) => n + R.n, 0);
 462      // (the nearer first: a swimmer before a raft at the same distance — a man in the water lasts less)
 463      const goal = near && nd < rd + 40 ? near.pos : raft;
 464      if (goal && el < 900) {
 465        if (!site.done && !raft) site.done = true;
 466        const gd = Math.hypot(goal.x - c.pos.x, goal.z - c.pos.z);
 467        if (this.time > (t.retarget || 0) || t.goal !== goal) { t.retarget = this.time + 6; t.goal = goal; this.sys.goTo(c, goal.x, goal.z, gd < 60 ? 0.2 : 0.6); }
 468        return;
 469      }
 470      if (!site.done && Math.hypot(site.x - c.pos.x, site.z - c.pos.z) > 45 && el < 900) {
 471        if (this.time > (t.retarget || 0)) { t.retarget = this.time + 6; this.sys.goTo(c, site.x, site.z, 0.6); }
 472        return;
 473      }
 474      site.done = true;
 475      // nobody more in the water: home with them
 476      if (t.phase !== 'home') {
 477        // (rafts still out there: the site is open again for the next boat)
 478        t.phase = 'home'; t.t0 = this.time;
 479        if (this.rafts.some((R) => R.site === site)) site.taken = false; else site.cleared = true;
 480        const n = c.cargo.length + (t.survivors || 0);
 481        if (n) this._radio(c.team, callsign(c), `Search complete: ${n} picked up${t.survivors ? ` (${t.survivors} from the liferafts)` : ''}. Returning to base.`);
 482        this.sys.returnToBerth(c, 1);
 483      }
 484      this._homeStep(c, t);
 485    }
 486
 487    /** A liferaft adrift: an orange canopied raft on the water. */
 488    _raft(site, x, z, n, vx, vz) {
 489      const mesh = new THREE.Group();
 490      for (const geo of this._raftGeo) { const m = new THREE.Mesh(geo, this._raftMat); m.castShadow = true; mesh.add(m); }
 491      this.game.render.scene.add(mesh);
 492      const R = { site, x, z, n, vx, vz, mesh, t: this.time };
 493      this.rafts.push(R);
 494      this._raftPlace(R);
 495      return R;
 496    }
 497
 498    _raftPlace(R) {
 499      const wl = CONFIG.world.waterLevel, bob = Math.sin(this.time * 1.3 + R.x * 0.1) * 0.12;
 500      R.mesh.position.set(R.x, wl + 0.18 + bob, R.z);
 501      R.mesh.rotation.set(Math.sin(this.time * 0.9 + R.z) * 0.06, (R.x + R.z) * 0.05, Math.cos(this.time * 1.1 + R.x) * 0.06);
 502    }
 503
 504    /** Rafts drift with the wind until a boat takes their people off (or they ground on a beach). */
 505    _raftStep(dt) {
 506      if (!this.rafts.length) return;
 507      const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
 508      for (let i = this.rafts.length - 1; i >= 0; i--) {
 509        const R = this.rafts[i];
 510        // (never found: after 40 minutes adrift the raft is given up)
 511        if (this.time - R.t > 2400) { this.game.render.scene.remove(R.mesh); this.rafts.splice(i, 1); continue; }
 512        const nx = R.x + R.vx * dt, nz = R.z + R.vz * dt;
 513        if (T.height(nx, nz) < wl - 0.6) { R.x = nx; R.z = nz; } else { R.vx = 0; R.vz = 0; }
 514        this._raftPlace(R);
 515      }
 516    }
 517
 518    /** Alongside a raft: its people come aboard over the side; the empty raft is cut adrift (and sinks). */
 519    _raftAboard(c, R, t) {
 520      this.stats.rafts += R.n;
 521      this._radio(c.team, callsign(c), `${R.n} out of a liferaft of ${R.site.name}.`);
 522      t.survivors = (t.survivors || 0) + R.n;
 523      this.game.render.scene.remove(R.mesh);
 524      this.rafts.splice(this.rafts.indexOf(R), 1);
 525    }
```

## 17.5 Helicopter transfer and ship boarding

`src/naval/craft-ops.js:527-618`

```js
 527    _heloStep(c, t) {
 528      const g = this.game, orch = g.ai && g.ai.orchestrator, el = this.time - t.t0, q = t.q;
 529      if (!orch) { this._end(c, 'no helicopters'); return; }
 530      if (t.dir === 'up') {
 531        if (t.phase === 'embark') {
 532          if (this._embark(c, q, el, 200)) {
 533            if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
 534            this._rollCall(c, q);
 535            const p = this._offHarbour(c, 420);
 536            this.sys.goTo(c, p.x, p.z, 0.8);
 537            t.phase = 'out'; t.t0 = this.time;
 538          }
 539          return;
 540        }
 541        if (t.phase === 'out') {
 542          // under way on a steady course: the helicopter comes to her
 543          if (c.order.kind === 'hold' || el > 120) {
 544            // (the helicopter named may have been taken meanwhile: any free transport will do, for a while)
 545            if (!orch.requestHoist(t.heli, q, c, t.x, t.z, t.method, g.time)) {
 546              const h2 = orch.idleTransport ? orch.idleTransport(c.team) : -1;
 547              if (h2 >= 0 && orch.requestHoist(h2, q, c, t.x, t.z, t.method, g.time)) t.heli = h2;
 548              else { if (el > 240) this._end(c, 'no helicopter free'); return; }
 549            }
 550            t.phase = 'hoist'; t.t0 = this.time; t.next = 0;
 551            this._radio(c.team, callsign(c), `Holding course for the hoist, ${c.cargo.length} to come up.`);
 552          }
 553          return;
 554        }
 555        if (t.phase === 'hoist') {
 556          // she heaves to as the helicopter comes in (it hovers over a boat lying still far steadier than one under way)
 557          const hv = g.vehicles.list[t.heli];
 558          if (hv && c.order.kind !== 'hold' && Math.hypot(hv.pos.x - c.pos.x, hv.pos.z - c.pos.z) < 300) this.sys.hold(c);
 559          // one man up the rope at a time while the helicopter is steady over her
 560          if (orch.hoistReady(t.heli) && this.time > t.next && !this.climbers.some((C) => C.craft === c)) {
 561            const u = c.cargo.find((x) => x.alive && x.craft === c);
 562            if (u) {
 563              const v = g.vehicles.list[t.heli];
 564              this._unseat(c, u);
 565              u.pinned = true;
 566              const seat = new THREE.Vector3().copy(u.pos);
 567              this.climbers.push({ u, craft: c, t: 0, dur: 4.5,
 568                from: (o) => o.copy(seat).add(_tmp.set(c.vel.x * 0, 0, 0)),
 569                to: (o) => o.set(v.pos.x, v.pos.y - 1.2, v.pos.z),
 570                done: () => { if (!orch.hoistBoard(t.heli, u)) { u.pinned = false; u.rappel = false; } else this.stats.hoisted++; } });
 571              t.next = this.time + 1.2;
 572            }
 573          }
 574          if (!c.cargo.some((x) => x.alive && x.craft === c) && !this.climbers.some((C) => C.craft === c)) {
 575            orch.hoistFinish(t.heli);
 576            this._radio(c.team, callsign(c), 'All up the rope. Helicopter away.');
 577            q.held = ''; q.navalLanding = null;
 578            this._end(c, 'hoist complete');
 579          } else if (el > 260) { orch.hoistFinish(t.heli); this._end(c, 'hoist abandoned'); }
 580        }
 581        return;
 582      }
 583      // down: a squad fast-ropes from a helicopter onto her deck
 584      if (t.phase === 'station') {
 585        const pending = orch.insertionPending(t.heli, q.id);
 586        if (!pending) { this._radio(c.team, callsign(c), 'Helicopter lift called off. Returning.'); q.held = ''; q.navalLanding = null; t.phase = 'home'; t.t0 = this.time; this.sys.returnToBerth(c, 1); return; }
 587        // the helicopter makes for her wherever she is (its drop point follows her)
 588        this._ropeMark(c, orch, t.heli);
 589        // on station, or with the helicopter coming in over her: she lies still for it
 590        const hv = g.vehicles.list[t.heli], dH = hv ? Math.hypot(hv.pos.x - c.pos.x, hv.pos.z - c.pos.z) : 1e9;
 591        if ((c.order.kind === 'hold' && Math.hypot(c.pos.x - t.sx, c.pos.z - t.sz) < 80) || dH < 160 || el > 400) {
 592          this.sys.hold(c);
 593          t.phase = 'rope'; t.t0 = this.time;
 594        }
 595        return;
 596      }
 597      if (t.phase === 'rope') {
 598        this._ropeMark(c, orch, t.heli);
 599        // the men on the ropes come down onto her deck: guided onto it in the last metres, then to their places
 600        const hp = c.L.craft.hoist;
 601        c.toWorld(hp.x, hp.y, hp.z, _w);
 602        for (const u of this._members(q)) {
 603          if (u.craft === c || u.vehicle) continue;
 604          const dh = Math.hypot(u.pos.x - _w.x, u.pos.z - _w.z);
 605          if (u.rappel && dh < 9) { u.pos.x += (_w.x - u.pos.x) * 0.25; u.pos.z += (_w.z - u.pos.z) * 0.25; }
 606          if (dh < 3.5 && u.pos.y < _w.y + 2.5) { this._board(c, u, u.pos, 0.6); this.stats.roped++; }
 607          else if (u.swimming && dh < c.def.L) { this._board(c, u, u.pos, 1.5); }
 608        }
 609        const pending = orch.insertionPending(t.heli, q.id) || this._members(q).some((u) => u.rappel || u.vehicle === g.vehicles.list[t.heli]);
 610        if ((!pending && el > 20) || el > 420) {
 611          this._rollCall(c, q);
 612          q.held = ''; q.navalLanding = null;
 613          t.phase = 'home'; t.t0 = this.time; this.sys.returnToBerth(c, 1);
 614        }
 615        return;
 616      }
 617      if (t.phase === 'home') this._homeStep(c, t);
 618    }
```

`src/naval/craft-ops.js:620-683`

```js
 620    /** The rope helicopter's drop point kept on her hoist point (she may still be on her way out to her station). */
 621    _ropeMark(c, orch, h) {
 622      const m = h >= 0 && orch.manifests[h];
 623      if (!m) return;
 624      const hp = c.L.craft.hoist;
 625      c.toWorld(hp.x, hp.y, hp.z, _w);
 626      m.dropX = _w.x; m.dropZ = _w.z;
 627      // (once the squad is aboard and flying: before that the dismount point is the pickup LZ)
 628      if (m.insertSquad >= 0 && !m.fieldPickup && (m.mode === 2 || m.mode === 19)) { m.dismountX = _w.x; m.dismountZ = _w.z; }
 629    }
 630
 631    _boardStep(c, t) {
 632      const el = this.time - t.t0, s2 = t.ship, q = t.q;
 633      if (!s2.alive || s2.abandon) { this._end(c, `${s2.def.name} lost`); return; }
 634      if (t.phase === 'embark') {
 635        if (this._embark(c, q, el, 200)) {
 636          if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
 637          this._rollCall(c, q);
 638          t.phase = 'transit'; t.t0 = this.time;
 639        }
 640        return;
 641      }
 642      // alongside: on her lee side amidships, a few metres off her hull
 643      t.side = t.side || 1;
 644      const off = s2.def.B / 2 + c.def.B / 2 + 3;
 645      s2.toWorld(t.side * off, 0, -s2.def.L * 0.05, _w);
 646      const d = Math.hypot(_w.x - c.pos.x, _w.z - c.pos.z);
 647      if (t.phase === 'transit') {
 648        if (this.time > (t.re || 0)) { t.re = this.time + 5; this.sys.goTo(c, _w.x, _w.z, d > 200 ? 1 : 0.5); }
 649        if (d < 25 && Math.abs(s2.speed) < 4) { t.phase = 'alongside'; t.t0 = this.time; this.sys.hold(c); t.next = this.time + 3; this._radio(s2.team, s2.def.name, `Line over the side for ${c.def.name}.`); }
 650        if (el > 600) this._end(c, 'could not get alongside');
 651        return;
 652      }
 653      if (t.phase === 'alongside') {
 654        // station-keeping alongside: she is held there (fenders on, her coxswain matching the ship's way)
 655        c.pos.x += (_w.x - c.pos.x) * 0.3; c.pos.z += (_w.z - c.pos.z) * 0.3;
 656        c.yaw += angleDelta(c.yaw, s2.yaw) * 0.3; c.speed = s2.speed;
 657        if (this.time > t.next && !this.climbers.some((C) => C.craft === c)) {
 658          const u = c.cargo.find((x) => x.alive && x.craft === c);
 659          if (u) {
 660            this._unseat(c, u); u.pinned = true;
 661            // (up the line from her deck to the ship's deck edge above)
 662            const lz = -s2.def.L * 0.05, ex = t.side * (s2.def.B / 2 - 0.8), deckY = s2.model.mainY;
 663            const top = () => { s2.toWorld(ex, deckY + 0.2, lz, _t2); return _t2; };
 664            const start = new THREE.Vector3().copy(u.pos);
 665            this.climbers.push({ u, craft: c, t: 0, dur: 5.5, from: (o) => o.copy(start), to: (o) => o.copy(top()),
 666              done: () => {
 667                s2.toWorld(ex - t.side * 2.2, deckY, lz + (Math.random() - 0.5) * 6, _t2);
 668                u.pos.copy(_t2); u.rappel = false; u.pinned = true; u.ship = s2; u.navalShip = s2; u.ncuAct = 0;
 669                (s2.embarkedTroops || (s2.embarkedTroops = [])).push(u);
 670                this.stats.shipBoarded++;
 671              } });
 672            t.next = this.time + 2.0;
 673          } else if (!this.climbers.some((C) => C.craft === c)) {
 674            this._radio(c.team, callsign(c), `Squad aboard ${s2.def.name} by the rope.`);
 675            q.held = `embarked in ${s2.def.name}`; q.embarkedIn = s2;
 676            t.phase = 'home'; t.t0 = this.time; this.sys.returnToBerth(c, 1);
 677          }
 678        }
 679        if (el > 200) { t.phase = 'home'; this.sys.returnToBerth(c, 1); }
 680        return;
 681      }
 682      if (t.phase === 'home') this._homeStep(c, t);
 683    }
```

The helicopter's half:

`src/ai/vehicle-orchestrator.ts:907-968`

```ts
 907    /**
 908     * Craft-ops (naval craft): a transport helicopter flies out to a boat and hovers 12 m over her hoist point, matching
 909     * her way, while her squad climbs the rope into it one at a time (craft-ops.js calls hoistBoard for each). Then it
 910     * carries them on: inserted at (x, z) by `method` when given, else back to land them beside its pad.
 911     */
 912    requestHoist(heli: number, q: SquadBlackboard, craft: any, x: number, z: number, method: number, time: number): boolean {
 913      const v = this.game.vehicles.list[heli], man = this.manifests[heli];
 914      if (!v || man.mode !== VMode.PARKED || this.locked[heli]) return false;
 915      man.squadId = q.id; man.reserved = q.alive;
 916      man.hoistCraft = craft; man.hoistSteady = false; man.hoistDone = false;
 917      if (Number.isFinite(x)) { man.insertSquad = q.id; man.insertMethod = method; man.dropX = x; man.dropZ = z; }
 918      else { man.insertSquad = -1; man.dropX = (v as any).spawn.x + 30; man.dropZ = (v as any).spawn.z + 30; }
 919      q.vehicle = heli; q.posture = Posture.MOUNTED; q.order = Order.AIRLIFT;
 920      { const atc = (this.game as any).atc; if (atc) atc.assigned(v, `hoist from ${craft.def.name}, squad ${q.id}`); }
 921      man.setMode(VMode.HOIST, time);
 922      this.stats.hoists++;
 923      return true;
 924    }
 925
 926    /** Hoisting helicopter steady over its boat (the next man may climb). */
 927    hoistReady(heli: number): boolean { const man = this.manifests[heli]; return !!man && man.mode === VMode.HOIST && man.hoistSteady; }
 928
 929    /** A soldier at the top of the rope: into a free passenger seat. */
 930    hoistBoard(heli: number, o: any): boolean {
 931      const v = this.game.vehicles.list[heli], man = this.manifests[heli];
 932      for (let i = 1; i < v.seats.length; i++) {
 933        if (v.seats[i] || man.seatRole[i] !== SeatRole.PASSENGER) continue;
 934        o.pinned = false; o.rappel = false;
 935        return v.enter(o, i) === i;
 936      }
 937      return false;
 938    }
 939
 940    /** The lift is over (everyone up, or the boat gone): fly them on. */
 941    hoistFinish(heli: number): void { const man = this.manifests[heli]; if (man && man.mode === VMode.HOIST) man.hoistDone = true; }
 942
 943    private ctlHoist(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
 944      const c = man.hoistCraft, aboard = this.passengersAboard(v, man);
 945      const lost = !c || !c.alive || c.sunk || time - man.modeTime > 240;
 946      if (man.hoistDone || lost) {
 947        v.ropes = false; man.hoistCraft = null; man.hoistSteady = false;
 948        const q = man.squadId >= 0 ? this.squads.squads[man.squadId] : null;
 949        if (aboard > 0) {
 950          man.dismountX = man.dropX; man.dismountZ = man.dropZ;
 951          if (man.insertSquad < 0 && q) { q.destX = man.dropX; q.destZ = man.dropZ; q.destR = 15; }
 952          man.setMode(VMode.TRANSIT, time);
 953        } else {
 954          if (q && q.vehicle === v.id) { q.vehicle = -1; q.posture = Posture.ASSAULT; }
 955          man.squadId = -1; man.insertSquad = -1; man.setMode(VMode.RETURN, time);
 956        }
 957        return;
 958      }
 959      const hp = c.L.craft && c.L.craft.hoist ? c.L.craft.hoist : { x: 0, y: c.def.D, z: 0 };
 960      const w = c.toWorld(hp.x, hp.y, hp.z, new (c.pos.constructor as any)());
 961      // (lead her a second: the helicopter matches her way)
 962      const sx = w.x + c.vel.x * 1.0, sz = w.z + c.vel.z * 1.0, d = Math.hypot(sx - v.pos.x, sz - v.pos.z);
 963      if (d > 60) { a.heliAlt = this.aaAlong(v, sx, sz, time) ? 16 : 28; a.heliTransit = true; a.heliHover = false; this.drive(a, sx, sz); man.hoistSteady = false; v.ropes = false; return; }
 964      a.heliHover = true; a.heliAlt = 12; a.heliTransit = false; this.drive(a, sx, sz);
 965      man.hoistSteady = d < 6 && v.altitude > 7 && v.altitude < 19 && Math.abs(v.airspeed - Math.abs(c.speed)) < 4;
 966      v.ropes = man.hoistSteady || (v.ropes && d < 10);
 967      if (time < man.evadeUntil) this.flares(v, time);
 968    }
```

## 17.6 Landing craft: load, well deck, flotilla, run-in

`src/naval/craft-ops.js:685-947`

```js
 685    /** Into the amphibious ship's well deck (she waits off the stern while the ship is alongside: no room). */
 686    _bayStep(c, t) {
 687      const a = t.amph, el = this.time - t.t0;
 688      if (!a || !a.alive || a.abandon) { this._end(c, 'amphibious ship lost'); return; }
 689      const W = a.L.well, lz = W ? W.z0 - c.def.L / 2 - 30 : -a.def.L / 2 - 40;
 690      const room = this.stowed(a).length < BAY_CAP && !!this._bayFit(a, c);
 691      const alongside = a.atBerth || a.moored || (a.gateT || 0) > 0.2 || (a.ballast || 0) > 0.1;
 692      a.toWorld(0, 0, lz - (alongside || !room ? 60 : 0), _w);
 693      const d = Math.hypot(_w.x - c.pos.x, _w.z - c.pos.z);
 694      if (this.time > (t.re || 0)) { t.re = this.time + 6; this.sys.goTo(c, _w.x, _w.z, d > 150 ? 1 : 0.5); }
 695      if (alongside || !room) {
 696        if (!t.waitSaid && d < 120) { t.waitSaid = true; this._radio(c.team, callsign(c), alongside ? `Standing off ${a.def.name}'s stern: she is still alongside, no room in the dock. Waiting for her to get under way.` : `${a.def.name}'s well deck is full. Holding off.`); }
 697        if (el > 900) this._end(c, 'no room in the well deck');
 698        return;
 699      }
 700      if (d < Math.max(30, c.def.L) && Math.abs(a.speed) < 4) this._stow(c, a);
 701    }
 702
 703    /**
 704     * Where she fits in the amphibious ship's well deck: the dock floor less the forward end (her own vehicles stand
 705     * there), craft side by side where two will go abreast, in file aft to forward, clear of every craft already in
 706     * it. null when she does not fit (the well deck is as big as it is: nobody is hidden in the hull).
 707     */
 708    _bayFit(a, c) {
 709      const W = a.L.well;
 710      if (!W) return null;
 711      const wHalf = (W.x1 - W.x0) / 2, L2 = c.def.L / 2, B2 = c.def.B / 2, zMax = W.z1 - 16;
 712      if (B2 + 0.4 > wHalf) return null;
 713      const xs = B2 + 0.4 <= wHalf / 2 + 0.2 ? [-(wHalf / 2), wHalf / 2, 0] : [0];
 714      const others = this.stowed(a).filter((o) => o !== c && o.stowSlot);
 715      let best = null;
 716      for (const x of xs) {
 717        if (Math.abs(x) + B2 + 0.3 > wHalf) continue;
 718        for (let z = W.z0 + L2 + 1; z + L2 <= zMax; z += 0.5) {
 719          const hit = others.find((o) => Math.abs(o.stowSlot.x - x) < B2 + o.def.B / 2 + 0.6 && Math.abs(o.stowSlot.z - z) < L2 + o.def.L / 2 + 1.2);
 720          if (hit) { z = hit.stowSlot.z + hit.def.L / 2 + L2 + 1.2; continue; }
 721          if (!best || z < best.z - 0.1) best = { x, z };
 722          break;
 723        }
 724      }
 725      return best;
 726    }
 727
 728    _stow(c, a) {
 729      const k = this.stowed(a).length, W = a.L.well, f = this._bayFit(a, c);
 730      if (!f) return;
 731      c.launchHost = null;
 732      c.stowedIn = a; c.stowSlot = { x: f.x, z: f.z, y: W ? W.y : 0 };
 733      c.speed = 0; c.order = { kind: 'hold', x: c.pos.x, z: c.pos.z, t: this.sys.time }; c.route = null;
 734      c.visual.root.visible = true;
 735      // (her colliders off while in the dock: the ship's own vehicles stow there too; lashed cargo rides her pose)
 736      for (const col of c.colliders || []) col.setEnabled(false);
 737      if (c.task) { c.task.phase = 'stowed'; c.task.t0 = this.time; }
 738      this.stats.bayStowed++;
 739      this._radio(c.team, callsign(c), `In ${a.def.name}'s well deck (${k + 1} aboard).`);
 740    }
 741
 742    /** Afloat again where she lies in the flooded dock: she backs out through the open stern gate under her own power. */
 743    _unstow(c) {
 744      const a = c.stowedIn, o = c.stowSlot, W = a && a.L.well;
 745      // (no hull contact with her mother until she is out of the dock: ships.js)
 746      c.launchHost = a;
 747      c.stowedIn = null; c.stowSlot = null;
 748      c.pitch = c.roll = 0; c.speed = 0; c.heave = 0;
 749      c.order = { kind: 'hold', x: c.pos.x, z: c.pos.z, t: this.sys.time }; c.route = null;
 750      // astern out of the dock: from her place to clear of the gate (≈ 2 m/s going astern)
 751      const run = W && o ? o.z - W.z0 + c.def.L / 2 + 14 : 20;
 752      // (once her mother's stern gate is down: ~16 s)
 753      c.backOffFrom = this.sys.time + 18; c.backOff = c.backOffFrom + run / 2;
 754      c._updateMatrix(); c.prev.copy(c.mat); c.frame0.copy(c.mat);
 755      c.visual.root.visible = true;
 756      for (const col of c.colliders || []) col.setEnabled(true);
 757      this.sys._placeDecks(c);
 758    }
 759
 760    /**
 761     * Beach geometry for a coastal point: the water's edge nearest (x, z) on the way out to sea, the wading point
 762     * (a metre and a half of water), the approach point offshore with sea room for her, and the along-shore unit vector.
 763     * The gradient (metres of depth per metre out) is how gently the shore shelves. null when there is no sea near.
 764     */
 765    beach(x, z, T = 1.5) {
 766      const ter = this.game.map.terrain, wl = CONFIG.world.waterLevel;
 767      let best = null;
 768      for (let k = 0; k < 24; k++) {
 769        const a = (k / 24) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
 770        let edge = -1;
 771        for (let r = 0; r < 900; r += 6) {
 772          if (ter.baseHeight(x + dx * r, z + dz * r) < wl - 0.3) { edge = r; break; }
 773        }
 774        if (edge < 0) continue;
 775        // depth out from the edge: wading point at ~1.5 m, slope over the first 60 m
 776        let wade = edge + 6;
 777        for (let r = edge; r < edge + 200; r += 2) { if (ter.baseHeight(x + dx * r, z + dz * r) < wl - 1.5) { wade = r; break; } }
 778        const d60 = wl - ter.baseHeight(x + dx * (edge + 60), z + dz * (edge + 60));
 779        if (d60 < 2) continue; // (a lagoon or a puddle: not the open sea)
 780        const score = edge + Math.max(0, d60 - 6) * 8;
 781        if (!best || score < best.score) best = { score, dx, dz, edge, wade, grad: d60 / 60 };
 782      }
 783      if (!best) return null;
 784      const { dx, dz, edge, wade } = best;
 785      const ap = this.sys.seaRoomNear(T, x + dx * (edge + 170), z + dz * (edge + 170), 30) || { x: x + dx * (edge + 170), z: z + dz * (edge + 170) };
 786      const ap2 = this.sys.seaRoomNear(3.6, x + dx * (edge + 380), z + dz * (edge + 380), 60) || ap;
 787      return { x: x + dx * (edge + 2), z: z + dz * (edge + 2), wx: x + dx * (wade + 4), wz: z + dz * (wade + 4), ax: ap.x, az: ap.z, ax2: ap2.x, az2: ap2.z, ux: dz, uz: -dx, sx: dx, sz: dz, grad: best.grad, inland: edge };
 788    }
 789
 790    /** Landing craft lift: park, vehicles aboard, troops aboard, roll call, then Way 1 / Way 2. */
 791    _liftStep(c, t, T) {
 792      const el = this.time - t.t0, g = this.game;
 793      if (t.phase === 'park') {
 794        // at her slip with the ramp down on the concrete (from wherever she was: home first)
 795        if (!c.atBerth) { if (c.order.kind !== 'berth') this.sys.returnToBerth(c, 1); if (el > 400) this._end(c, 'could not reach her slip'); return; }
 796        // the vehicles called to the slip: each crew drives to its place in the staging area while the ramp comes down
 797        if (!t.staged) {
 798          t.staged = true;
 799          t.veh.forEach((v, k) => {
 800            const sp = this._stagePoint(c, k);
 801            t.drives.push({ v, mode: 'stage', sx: sp.x, sz: sp.z, t: 0, arrived: false });
 802          });
 803          if (t.veh.length) this._radio(c.team, callsign(c), `${t.veh.length} vehicle${t.veh.length > 1 ? 's' : ''} to the slip for loading.`);
 804        }
 805        c.rampWant = true;
 806        if ((c.gateT || 0) >= 0.98) { t.phase = 'vehicles'; t.t0 = this.time; this._radio(c.team, callsign(c), 'Ramp down at the slip. Loading.'); }
 807        return;
 808      }
 809      if (t.phase === 'vehicles') {
 810        c.rampWant = true;
 811        // one at a time: from the waiting place on the quay onto her centre line, down the slip and up the ramp into
 812        // the well (driveStep: its own crew drives); the next waits its turn
 813        if (t.drives.some((D) => D.mode === 'load' && !D.done)) return;
 814        // (in loading order, but one still on its way does not hold up those waiting behind it)
 815        let v = t.veh[t.vi];
 816        if (v) {
 817          const D0 = t.drives.find((x) => x.v === v);
 818          if (D0 && !D0.done && !D0.arrived && D0.t < 300) {
 819            const k = t.veh.findIndex((x, j) => j > t.vi && t.drives.some((y) => y.v === x && y.arrived && !y.done));
 820            if (k < 0) return; // (still on its way to the slip)
 821            v = t.veh.splice(k, 1)[0]; t.veh.splice(t.vi, 0, v);
 822          }
 823        }
 824        if (!v) { t.phase = 'troops'; t.t0 = this.time; for (const q of t.squads) this._callSquad(c, q, `landing craft ${c.def.name}`, true); return; }
 825        const D = t.drives.find((x) => x.v === v);
 826        if (!v.alive || !D || D.done || !this._crewDriver(v, c.team)) { if (D) D.done = true; t.veh.splice(t.vi, 1); if (v.alive) this._unlock(v); return; }
 827        const len = (v.def.half ? v.def.half[2] * 2 : 6) + 0.8, lane = c.L.craft.lane;
 828        if (c.lane + len > lane.z1 - lane.z0) { D.done = true; t.veh.splice(t.vi, 1); this._unlock(v); return; }
 829        // its slot: from the after end of the lane forward (driven in nose first, it backs out at the beach)
 830        const slotZ = lane.z0 + c.lane + len / 2;
 831        v.craftSlot = slotZ; c.lane += len;
 832        Object.assign(D, { mode: 'load', slotZ, t: 0, len, lined: false, done: false });
 833        t.vi++;
 834        if (el > 1500) { t.phase = 'troops'; t.t0 = this.time; }
 835        return;
 836      }
 837      if (t.phase === 'troops') {
 838        c.rampWant = true;
 839        let done = true;
 840        for (const q of t.squads) if (!this._embark(c, q, el, 160)) done = false;
 841        if (done) {
 842          t.phase = 'rollcall'; t.t0 = this.time;
 843          const nv = c.vcargo.filter((v) => v.alive).length;
 844          this._radio(c.team, callsign(c), `Roll call: ${nv} vehicle${nv === 1 ? '' : 's'} lashed, ${c.cargo.length} troops aboard${t.squads.length ? ` of ${t.squads.reduce((n, q) => n + q.alive, 0)}` : ''}. Raising the ramp.`);
 845          this.stats.rollCalls++;
 846          c.rampWant = false;
 847        }
 848        return;
 849      }
 850      if (t.phase === 'rollcall') {
 851        if (!c.cargo.length && !c.vcargo.length) { this._end(c, 'nothing loaded'); return; }
 852        // (the ramp comes up as she backs off the slip: alongside it stays on the concrete)
 853        if (this.time - t.t0 < 5) return;
 854        if (t.amph) { t.phase = 'bay'; t.t0 = this.time; this.sys.goTo(c, c.berth.ax, c.berth.az, 1); return; }
 855        // Way 2: the flotilla sails when every craft of it has called its roll
 856        t.phase = 'ready'; t.t0 = this.time;
 857        if (!t.fleet) { t.phase = 'run'; this.sys.beachAt(c, t.beach.x, t.beach.z, 0.8); }
 858        return;
 859      }
 860      if (t.phase === 'bay') { this._bayStep(c, t); return; }
 861      if (t.phase === 'stowed') return;
 862      if (t.phase === 'ready' || t.phase === 'formup' || t.phase === 'transit') return; // (the flotilla moves her)
 863      if (t.phase === 'run') {
 864        if (c.beached || (el > 240 && Math.abs(c.speed) < 0.3)) {
 865          t.phase = 'unload'; t.t0 = this.time; t.next = 0;
 866          this._radio(c.team, callsign(c), `Beached at ${t.obj ? t.obj.name : 'the beach'}. Ramp down.`);
 867        }
 868        if (el > 900) this._end(c, 'run in failed');
 869        return;
 870      }
 871      if (t.phase === 'unload') {
 872        c.rampWant = true;
 873        if ((c.gateT || 0) < 0.98) return;
 874        // the troops first down the ramp (they cover the vehicles' exit), then the vehicles drive off, nearest first
 875        if (this.time < t.next) return;
 876        const u = c.cargo.find((x) => x.alive && x.craft === c);
 877        if (u) { this._dropOff(c, u, 'ramp', t.obj, Posture.ASSAULT); t.next = this.time + 0.35; return; }
 878        if (!(t.drives || (t.drives = [])).some((D) => D.mode === 'out' && !D.done)) {
 879          // the vehicles off, the one nearest the ramp first, each driven up the beach by its crew
 880          const v = c.vcargo.filter((x) => x.alive).sort((a, b) => (b.craftSlot || 0) - (a.craftSlot || 0))[0];
 881          if (v) {
 882            if (!this._crewDriver(v, c.team)) { this._release(v, t.obj); c.vcargo.splice(c.vcargo.indexOf(v), 1); return; }
 883            t.drives.push({ v, mode: 'out', path: this._unloadPath(c, v), i: 0, t: 0 });
 884            v.dockDrive = true; v.chained = false; v._lash = null; v.controls.brake = false; v.body.wakeUp();
 885            return;
 886          }
 887          for (const q of t.squads) this._squadAshore(q, t.obj, Posture.ASSAULT);
 888          this._radio(c.team, callsign(c), `Landing force ashore at ${t.obj ? t.obj.name : 'the beach'}. Retracting.`);
 889          c.rampWant = false; t.phase = 'retract'; t.t0 = this.time;
 890        }
 891        if (el > 300) { for (const v of c.vcargo) this._release(v, t.obj); c.vcargo.length = 0; c.rampWant = false; t.phase = 'retract'; t.t0 = this.time; }
 892        return;
 893      }
 894      if (t.phase === 'retract') {
 895        if ((c.gateT || 0) > 0.02) return;
 896        this.sys.unbeach(c);
 897        t.phase = 'home'; t.t0 = this.time;
 898        return;
 899      }
 900      if (t.phase === 'home') { if (this.time - t.t0 > 7 && c.order.kind !== 'berth' && !c.atBerth) this.sys.returnToBerth(c, 1); this._homeStep(c, t); }
 901      void T; void g;
 902    }
 903
 904    /** Way 2: the flotilla waits for every roll call, forms up off the harbour, runs in line abreast and beaches. */
 905    _fleetStep(F) {
 906      const live = F.list.filter((c) => c.alive && c.task && c.task.kind === 'lift' && c.task.fleet === F);
 907      if (!live.length) { F.phase = 'done'; return; }
 908      const el = this.time - F.t0;
 909      if (F.phase === 'loading') {
 910        if (live.every((c) => c.task.phase === 'ready') || (el > 600 && live.some((c) => c.task.phase === 'ready'))) {
 911          F.phase = 'formup'; F.t0 = this.time;
 912          const ready = live.filter((c) => c.task.phase === 'ready');
 913          // the rendezvous: off her own harbour on the way to the beach
 914          const p = this._offHarbour(ready[0], 300);
 915          F.rx = p.x; F.rz = p.z;
 916          ready.forEach((c, k) => { c.task.phase = 'formup'; this.sys.goTo(c, p.x + (k - (ready.length - 1) / 2) * 45, p.z, 1); });
 917          this._radio(F.team, 'Landing flotilla', `All ${ready.length} craft report roll call complete. Forming up off the harbour for ${F.obj.name}.`);
 918        }
 919        return;
 920      }
 921      if (F.phase === 'formup') {
 922        const ready = live.filter((c) => c.task.phase === 'formup');
 923        const formed = ready.every((c) => c.order.kind === 'hold' || Math.hypot(c.order.x - c.pos.x, c.order.z - c.pos.z) < 60);
 924        if (formed || el > 240) {
 925          F.phase = 'transit'; F.t0 = this.time;
 926          ready.forEach((c, k) => {
 927            const b = this._spread(F.beach, k, ready.length);
 928            c.task.phase = 'transit'; c.task.beach = b; c.task.obj = F.obj;
 929            this.sys.goTo(c, b.ax, b.az, 0.9);
 930          });
 931          this._radio(F.team, 'Landing flotilla', `Flotilla under way, line abreast, for ${F.beach.name || F.obj.name}.`);
 932        }
 933        return;
 934      }
 935      if (F.phase === 'transit') {
 936        // (the line keeps station on the slowest: the run-in goes in together)
 937        const tr = live.filter((c) => c.task.phase === 'transit');
 938        const there = tr.filter((c) => Math.hypot(c.task.beach.ax - c.pos.x, c.task.beach.az - c.pos.z) < 80 || c.order.kind === 'hold');
 939        if (there.length === tr.length || el > 700) {
 940          F.phase = 'landing'; F.t0 = this.time;
 941          tr.forEach((c) => { c.task.phase = 'run'; c.task.t0 = this.time; this.sys.beachAt(c, c.task.beach.x, c.task.beach.z, 0.8); });
 942          this._radio(F.team, 'Landing flotilla', `Line of departure. All craft run in to ${F.obj.name}.`);
 943        }
 944        return;
 945      }
 946      if (F.phase === 'landing' && live.every((c) => c.task.phase === 'home' || c.task.phase === 'retract')) F.phase = 'done';
 947    }
```

## 17.7 Boarding, dropping, roll call

`src/naval/craft-ops.js:1007-1160`

```js
1007    _homeStep(c, t) {
1008      if (c.atBerth) {
1009        // ashore at her berth: whoever she brought back gets off — down the ramp of a landing craft, over the bow of a
1010        // RHIB onto the slip, across onto the pier from a boat alongside; vehicles are driven off by their crews
1011        if (c.L.gate && (c.gateT || 0) < 0.98) return;
1012        if (this.time < (t.next || 0)) return;
1013        const u = c.cargo.find((x) => x.alive && x.craft === c);
1014        if (u) {
1015          if (c.berth && c.berth.slip) this._dropOff(c, u, c.L.gate ? 'ramp' : 'bow', null, Posture.REGROUP);
1016          else { const p = this._boardPoint(c); this._dropAt(c, u, p.x + (Math.random() - 0.5) * 3, p.z + (Math.random() - 0.5) * 3); }
1017          t.next = this.time + 0.6;
1018          return;
1019        }
1020        c.cargo.length = 0;
1021        for (const v of c.vcargo) this._release(v, null);
1022        c.vcargo.length = 0;
1023        this._end(c, 'home');
1024        return;
1025      }
1026      if (c.order.kind === 'hold' && !c._homing && this.time - t.t0 > 8) { c._homing = true; this.sys.returnToBerth(c, 1); }
1027      if (this.time - t.t0 > 900) this._end(c, 'never made it home');
1028    }
1029
1030    // ------------------------------------------------------------------------------------------------ embarkation
1031
1032    /** Squad members to her: the boarding point, then climbing in. @returns the boarding is over */
1033    _embark(c, q, el, window) {
1034      if (!q || q.alive === 0) return true;
1035      const p = this._boardPoint(c);
1036      q.order = Order.MOVE; q.destX = p.x; q.destZ = p.z; q.destR = 4;
1037      this._climbAboard(c, q, p, 7.5);
1038      const left = this._members(q).filter((u) => !u.craft && !u.vehicle);
1039      return !left.length || el > window;
1040    }
1041
1042    /** Whoever of squad q has reached the point (or her deck) climbs in. */
1043    _climbAboard(c, q, p, r) {
1044      const S = c.L.seats || [];
1045      for (const u of this._members(q)) {
1046        if (u.craft || u.vehicle || u.downed) continue;
1047        // at the boarding point, or alongside her hull (in the water beside her too: pulled in over the side)
1048        const dh = Math.hypot(u.pos.x - c.pos.x, u.pos.z - c.pos.z);
1049        const near = Math.hypot(u.pos.x - p.x, u.pos.z - p.z) < r || u.ship === c || dh < c.def.L / 2 + (u.swimming ? 6 : 3);
1050        if (!near) continue;
1051        if (c.cargo.length >= S.length + 4) break;
1052        this._board(c, u, u.pos, 1.1);
1053      }
1054    }
1055
1056    _board(c, u, from, dur) {
1057      if (u.craft === c) return;
1058      u.craft = c; u.pinned = true; u.lcm = true; u.rappel = false; u.swimming = false;
1059      u.climbIn = { x: from.x, y: from.y, z: from.z, t0: this.time, dur };
1060      c.cargo.push(u);
1061    }
1062
1063    _unseat(c, u) {
1064      const i = c.cargo.indexOf(u);
1065      if (i >= 0) c.cargo.splice(i, 1);
1066      u.craft = null; u.lcm = false; u.climbIn = null;
1067    }
1068
1069    /** Off the boat: over the side (wading), the bow (beached), down the ramp (landing craft). */
1070    _dropOff(c, u, how, obj, posture) {
1071      const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
1072      this._unseat(c, u);
1073      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
1074      let x, z;
1075      if (how === 'side') { const s = Math.random() < 0.5 ? 1 : -1, a = (Math.random() - 0.5) * c.def.L * 0.4; x = c.pos.x + rx * s * (c.def.B / 2 + 0.9) + fx * a; z = c.pos.z + rz * s * (c.def.B / 2 + 0.9) + fz * a; }
1076      else if (how === 'bow') { const a = (Math.random() - 0.5) * 2; x = c.pos.x + fx * (c.def.L / 2 + 1.5) + rx * a; z = c.pos.z + fz * (c.def.L / 2 + 1.5) + rz * a; }
1077      else {
1078        // down the ramp: from the well's forward end (they walk off it on their own)
1079        const Gt = c.L.gate; c.toWorld((Math.random() - 0.5) * 2.5, Gt ? Gt.y + 0.1 : c.def.D, (Gt ? Gt.z : c.model.zBow) - 1.5, _w);
1080        x = _w.x; z = _w.z;
1081        u.pos.set(x, _w.y + 0.05, z);
1082        u.pinned = false; u.ncuAct = 0; u.ship = c;
1083        return;
1084      }
1085      u.pos.set(x, Math.max(T.height(x, z), wl - 0.2), z);
1086      u.pinned = false; u.ncuAct = 0; u.ship = null;
1087      void obj; void posture;
1088    }
1089
1090    _dropAt(c, u, x, z) {
1091      this._unseat(c, u);
1092      const T = this.game.map.terrain;
1093      u.pos.set(x, Math.max(T.height(x, z), CONFIG.world.waterLevel) + 0.05, z);
1094      u.pinned = false; u.ncuAct = 0; u.ship = null;
1095      if (u.navalShip === c) u.navalShip = null;
1096    }
1097
1098    /** The squad, ashore: on to its objective. */
1099    _squadAshore(q, obj, posture, hold = '') {
1100      if (!q) return;
1101      q.landedAt = this.time;
1102      q.held = hold; q.navalLanding = null;
1103      q.order = Order.ATTACK; q.destX = obj.x; q.destZ = obj.z; q.destR = 12; q.planTime = -100; q.posture = posture;
1104      if (obj.flag) { q.objective = obj.flag; q.capFlag = obj.flag.id; }
1105    }
1106
1107    _callSquad(c, q, why, keep = false) {
1108      if (!q) return;
1109      q.held = why; q.navalLanding = c.task || { kind: 'lift' };
1110      if (!keep) { q.order = Order.MOVE; q.planTime = -100; }
1111      const p = this._boardPoint(c);
1112      q.destX = p.x; q.destZ = p.z; q.destR = 5;
1113    }
1114
1115    _members(q) {
1116      const out = [];
1117      if (!q) return out;
1118      for (let i = 0; i < q.count; i++) { const u = this.game.soldiers[q.members[i]]; if (u && u.alive && !u.isPlayer) out.push(u); }
1119      return out;
1120    }
1121
1122    /**
1123     * Where troops get aboard her: at her slip, the walkable concrete just up the ramp from the water's edge by her
1124     * bow; alongside a pier, the pier edge abreast of her; anywhere else (at sea), her own deck.
1125     */
1126    _boardPoint(c) {
1127      const B = c.berth;
1128      if (c.atBerth && B) {
1129        if (c._bp && c._bp.B === B) return c._bp;
1130        const nav = this.game.nav;
1131        let x, z;
1132        if (B.slip) {
1133          // (the edge itself is wet: up the slip to the first dry, walkable cell; the RHIBs' points abreast of their bows)
1134          x = B.edge.x; z = B.edge.z;
1135          const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
1136          for (let k = 0; k < 20 && (nav.blocked(x, z) || T.height(x, z) < wl + 1.2); k++) { x -= B.sx * 2; z -= B.sz * 2; }
1137        } else {
1138          // the pier abreast of her, 4.5 m in from its edge (the pier is 16 m wide)
1139          const P = baseToWorld(B.base, B.u, B.pierV + B.side * 3.5);
1140          x = P.x; z = P.z;
1141        }
1142        return (c._bp = { x, z, B });
1143      }
1144      c.toWorld(0, 0, 0, _w);
1145      return { x: _w.x, z: _w.z };
1146    }
1147
1148    _rollCall(c, q) {
1149      const n = c.cargo.filter((u) => u.alive).length, of = q ? q.alive : n;
1150      this.stats.rollCalls++;
1151      this._radio(c.team, callsign(c), `Roll call: ${n} of ${of} aboard${n < of ? `, ${of - n} missing` : ', all present'}. Casting off.`);
1152    }
1153
1154    // ------------------------------------------------------------------------------------------------ vehicles
1155
1156    /** The vehicle's own driver, when he is one of ours, alive and a bot (the crew drive their vehicle aboard). */
1157    _crewDriver(v, team) {
1158      const d = v.seats && v.seats[0];
1159      return d && d.alive && d.ai && !d.isPlayer && d.team === team ? d : null;
1160    }
```

## 17.8 Driving vehicles aboard and ashore

`src/naval/craft-ops.js:1162-1390`

```js
1162    /** Waypoint in her frame: x, z, and whether it is driven in reverse. */
1163    _wp(x, z, back = false) { return { x, z, back }; }
1164
1165    /**
1166     * Her slip head, craft-local z along her centre line: where the concrete ramp of the slip meets the quay (the
1167     * ground stops rising). Vehicles line up on the quay behind it and drive down the slip and over her ramp.
1168     */
1169    _slipTop(c) {
1170      if (c._top !== undefined) return c._top;
1171      const T = this.game.map.terrain, Gt = c.L.gate;
1172      c.toWorld(0, 0, Gt.z + 60, _w);
1173      const quay = T.height(_w.x, _w.z);
1174      let top = Gt.z + 12;
1175      for (let z = Gt.z; z < Gt.z + 50; z += 0.5) { c.toWorld(0, 0, z, _w); if (T.height(_w.x, _w.z) > quay - 0.4) { top = z; break; } }
1176      return (c._top = top);
1177    }
1178
1179    /**
1180     * Waiting place k for vehicles called to her slip: open ground inland of her loading line where a hull can turn
1181     * (the quay behind a slip head is often hemmed in by crates and the harbour building). Craft-local.
1182     */
1183    _stagePoint(c, k) {
1184      if (!c._stages) {
1185        // open ground a hull can turn on (nothing blocked within ~7 m), in from the line on the quay, 14 m apart
1186        const nav = this.game.nav, z0 = this._linePoint(c), L = [];
1187        const open = (x, z) => { for (let a = 0; a < 8; a++) for (const r of [0, 4, 7]) { c.toWorld(x + Math.cos(a * 0.785) * r, 0, z + Math.sin(a * 0.785) * r, _w); if (nav.blocked(_w.x, _w.z, true)) return false; } return true; };
1188        for (let z = z0 + 12; z < z0 + 90 && L.length < 8; z += 4) for (const x of [0, 12, -12, 24, -24, 36, -36]) {
1189          if (L.length < 8 && open(x, z) && L.every((p) => Math.hypot(p.x - x, p.z - z) > 14)) L.push({ x, z });
1190        }
1191        if (!L.length) L.push({ x: 0, z: z0 + 20 });
1192        c._stages = L;
1193      }
1194      const L = c._stages;
1195      return L[k % L.length];
1196    }
1197
1198    /**
1199     * Where a vehicle starts down her loading line: on her centre line behind the slip head, in the open ground there
1200     * (short of the harbour building or whatever stands across the line further back). Craft-local z.
1201     */
1202    _linePoint(c) {
1203      if (c._lp !== undefined) return c._lp;
1204      const nav = this.game.nav, top = this._slipTop(c);
1205      let run = 40;
1206      for (let k = 2; k <= 40; k++) { c.toWorld(0, 0, top + k, _w); if (nav.blocked(_w.x, _w.z, true)) { run = k; break; } }
1207      return (c._lp = top + Math.max(8, Math.min(22, run - 5)));
1208    }
1209
1210    /** Off at the beach: backed straight out along the lane, over the ramp and clear of its toe. */
1211    _unloadPath(c, v) {
1212      const Gt = c.L.gate, w = this._wp.bind(this), r = c.def.ramp ? c.def.ramp.len : 6, h = v.def.half ? v.def.half[2] : 3;
1213      return [w(0, Gt.z - 1, true), w(0, Gt.z + r * 0.6, true), w(0, Gt.z + r + h + 6, true)];
1214    }
1215
1216    /** The crew's own driver AI (ai-agent / vehicle-pilot driveGround) told where to go: its navigation, its unsticking. */
1217    _steerAgent(v, u, x, z, r, cap, pursuit, boardAt) {
1218      const a = u.ai;
1219      v.dockDrive = false; v.craftDrive = true;
1220      // (a new goal close to the last one: the driver's planner only re-plans for one 10 m away, so ask it now)
1221      if (!pursuit && a.nav && Math.hypot(a.driveX - x, a.driveZ - z) > 1.5) { a.nav.tx = 1e9; a.repath = 0; a.settled = false; a.stuckRepeat = 0; }
1222      a.driveX = x; a.driveZ = z; a.arriveR = r; a.speedCap = cap; a.pursuit = pursuit; a.holdVehicle = false;
1223      a.faceYaw = NaN; a.boardAt = boardAt || null;
1224    }
1225
1226    _holdAgent(v, u) {
1227      const a = u.ai;
1228      a.holdVehicle = true; a.driveX = v.pos.x; a.driveZ = v.pos.z; a.pursuit = false; a.boardAt = null;
1229    }
1230
1231    /**
1232     * Per frame: the vehicles a landing craft is lifting, each driven by its own crew. Staging and the approach are
1233     * the driver's own (its path finding, obstacle avoidance and unsticking); the landing routine only tells it where
1234     * — the waiting place on the quay, then a point running down her centre line ahead of it (down the slip, over the
1235     * ramp, along the well), the way a loadmaster waves a vehicle aboard. Off at the beach it is backed out straight.
1236     */
1237    _driveStep(dt) {
1238      for (const c of this.craft) {
1239        const t = c.task;
1240        if (!t || !t.drives) continue;
1241        for (const D of t.drives) {
1242          if (D.done) continue;
1243          const v = D.v, u = this._crewDriver(v, c.team);
1244          if (!v.alive || !u || !c.alive) { this._driveEnd(c, t, D, false); continue; }
1245          D.t += dt;
1246          if (D.mode === 'stage') {
1247            c.toWorld(D.sx, 0, D.sz, _v);
1248            const d = Math.hypot(_v.x - v.pos.x, _v.z - v.pos.z);
1249            if (D.arrived) { this._holdAgent(v, u); continue; }
1250            this._steerAgent(v, u, _v.x, _v.z, 3, 9, false, null);
1251            // there (or as near as it can get: boxed in close by counts — it is called forward from there)
1252            D.still = Math.abs(v.speed) < 0.4 ? (D.still || 0) + dt : 0;
1253            if ((d < 5 && D.still > 0.5) || (d < 16 && D.still > 5) || (d < 30 && u.ai.stuckRepeat >= 3)) { D.arrived = true; this._holdAgent(v, u); }
1254            continue;
1255          }
1256          if (D.mode === 'load') { this._loadDrive(c, t, D, v, u, dt); continue; }
1257          this._backOut(c, t, D, v, dt);
1258        }
1259      }
1260    }
1261
1262    /** Driven aboard: lined up behind the slip head on her centre line, then down the slip and up the ramp to its slot. */
1263    _loadDrive(c, t, D, v, u, dt) {
1264      c.toLocal(v.pos.x, v.pos.y, v.pos.z, _w);
1265      const lx = _w.x, lz = _w.z, top = this._slipTop(c), H = c.yaw + Math.PI, err = angleDelta(v.yaw, H);
1266      // in the slot: brakes on, chocked and chained (the crew stays in)
1267      if (lz <= D.slotZ + 0.7 && Math.abs(lx) < 1.8) { this._driveEnd(c, t, D, true); return; }
1268      if (D.t > 600 || D.redo > 3) { this._driveEnd(c, t, D, false); return; }
1269      // not square on her centre line by the slip head: round again from the start of the line
1270      if (D.lined && lz < top + 5 && lz > top - 3 && (Math.abs(lx) > 2.2 || Math.abs(err) > 0.4)) { D.lined = false; D.redo = (D.redo || 0) + 1; }
1271      if (!D.lined) {
1272        // to the start of the line, on her centre line on the quay (its own driving, path found)
1273        c.toWorld(0, 0, this._linePoint(c), _v);
1274        const dP = Math.hypot(_v.x - v.pos.x, _v.z - v.pos.z);
1275        D.still = Math.abs(v.speed) < 0.3 ? (D.still || 0) + dt : 0;
1276        if (dP < 5 || (dP < 12 && D.still > 4)) { D.lined = true; D.linedT = this.time; D.leg = 0; D.legD = 0; D.stall = 0; }
1277        else { this._steerAgent(v, u, _v.x, _v.z, 3, 6, false, null); return; }
1278      }
1279      // the ground guide's part: the driver is talked round to face down her line, then down the slip, over the ramp
1280      // and along the well at a crawl (its own driving on the quay; this is the last few dozen metres)
1281      v.dockDrive = true; v.craftDrive = true;
1282      const ctl = v.controls, nav = this.game.nav, skid = v.def.maxSteer === 0, half = v.def.half ? v.def.half[2] : 3;
1283      if (Math.abs(err) > (D.leg ? 0.25 : 0.45) && lz > top + 2) {
1284        // turning: tracks pivot; wheels shunt, forward on full lock and back on the opposite lock, a car length a leg
1285        if (skid) { ctl.throttle = 0; ctl.steer = clamp(err * 2, -1, 1); ctl.brake = false; D.leg = 1; return; }
1286        if (!D.leg) { D.leg = 1; D.legD = 0; }
1287        const fx = Math.sin(v.yaw) * D.leg, fz = Math.cos(v.yaw) * D.leg;
1288        const px = v.pos.x + fx * (half + 3), pz = v.pos.z + fz * (half + 3);
1289        c.toLocal(px, 0, pz, _v);
1290        D.legD += Math.abs(v.speed) * dt;
1291        const room = !nav.blocked(px, pz, true) && _v.z > top + 1;
1292        if (D.legD > half * 1.4 || (!room && D.legD > 0.5) || (D.legD > 0.3 && Math.abs(v.speed) < 0.1 && (D.legT = (D.legT || 0) + dt) > 2.5)) { D.leg = -D.leg; D.legD = 0; D.legT = 0; }
1293        const sd = err > 0 ? 1 : -1;
1294        ctl.steer = D.leg > 0 ? sd : -sd;
1295        ctl.throttle = Math.abs(v.speed) > 2 ? 0 : 0.6 * D.leg; ctl.brake = false;
1296        return;
1297      }
1298      D.leg = 0;
1299      // off the line on the slip (it would miss the ramp): stop, back straight up onto the quay, and try again
1300      if (!D.backup && lz < top - 1 && lz > c.L.gate.z + 2 && Math.abs(lx) > 1.7) { D.backup = true; D.redo = (D.redo || 0) + 1; }
1301      if (D.backup) {
1302        if (lz > top + 7 || D.stall > 3) { D.backup = false; D.stall = 0; return; }
1303        ctl.throttle = v.speed < -1.6 ? 0 : -0.6; ctl.brake = false;
1304        ctl.steer = 0;
1305        if (Math.abs(v.speed) < 0.2) D.stall = (D.stall || 0) + dt; else D.stall = 0;
1306        return;
1307      }
1308      // down her line: steer for a point a few metres ahead on the centre line; never past the slot
1309      const lead = Math.min(lz > top + 4 ? 9 : 6, lz - D.slotZ + 3.2);
1310      c.toWorld(0, 0, Math.max(D.slotZ - 3.2, lz - lead), _v);
1311      const want = Math.atan2(_v.x - v.pos.x, _v.z - v.pos.z), e = angleDelta(v.yaw, want);
1312      const cap = lz < top + 4 ? 1.8 : 3;
1313      ctl.steer = clamp(e * 1.8, -1, 1);
1314      ctl.throttle = v.speed < cap ? clamp(0.5 + (cap - v.speed) * 0.4, 0, 1) : 0;
1315      ctl.brake = v.speed > cap + 0.6;
1316      // (wheels spinning against something: back off a little and try again)
1317      if (D.shuffle > 0) { D.shuffle -= dt; ctl.throttle = -0.6; ctl.steer = 0; ctl.brake = false; return; }
1318      if (Math.abs(v.speed) < 0.2 && ctl.throttle > 0.3) D.stall = (D.stall || 0) + dt; else D.stall = 0;
1319      if (D.stall > 4) { D.stall = 0; D.shuffle = 2; D.shuffles = (D.shuffles || 0) + 1; if (D.shuffles % 3 === 0) { D.lined = false; D.redo = (D.redo || 0) + 1; } }
1320    }
1321
1322    /** Off at the beach: the driver backs it straight out over the ramp (DockOps' way), then it is the AI's again. */
1323    _backOut(c, t, D, v, dt) {
1324      v.dockDrive = true;
1325      const P = D.path[D.i], last = D.i === D.path.length - 1, ctl = v.controls;
1326      c.toWorld(P.x, 0, P.z, _v);
1327      const dx = _v.x - v.pos.x, dz = _v.z - v.pos.z, d = Math.hypot(dx, dz);
1328      c.toLocal(v.pos.x, v.pos.y, v.pos.z, _w);
1329      if (d < (last ? 2 : 2.5) || _w.z > P.z) {
1330        if (!last) { D.i++; D.stall = 0; return; }
1331        this._driveEnd(c, t, D, true);
1332        return;
1333      }
1334      if (D.shuffle > 0) { D.shuffle -= dt; ctl.throttle = D.shDir * 0.7; ctl.steer = 0; ctl.brake = false; return; }
1335      const sp = -v.speed, vmax = 2.2;
1336      // reversing: steer the tail along her centre line (heading error of the tail, flipped)
1337      const steer = clamp(-angleDelta(v.yaw + Math.PI, Math.atan2(dx, dz)) * 1.8 - _w.x * 0.1, -1, 1);
1338      ctl.steer = steer;
1339      ctl.throttle = -(sp < vmax ? clamp(0.6 + (vmax - sp) * 0.35, 0, 1) : 0);
1340      ctl.brake = sp > vmax + 1.2;
1341      if (Math.abs(v.speed) < 0.25) D.stall = (D.stall || 0) + dt; else D.stall = 0;
1342      if (D.stall > 3) { D.stall = 0; D.shuffle = 1.5; D.shDir = 1; D.shuffles = (D.shuffles || 0) + 1; }
1343      if (D.t > 180) this._driveEnd(c, t, D, true);
1344    }
1345
1346    /** A drive is over: aboard (lane slot reached), off at the beach, or given up. */
1347    _driveEnd(c, t, D, ok) {
1348      const v = D.v;
1349      D.done = true;
1350      v.controls.throttle = 0; v.controls.steer = 0; v.controls.brake = true;
1351      if (D.mode === 'out') {
1352        // off and up the beach: it is the landing force's again (its crew fights on)
1353        const i = c.vcargo.indexOf(v);
1354        if (i >= 0) c.vcargo.splice(i, 1);
1355        this._release(v, t.obj);
1356        if (ok) this.stats.vehLanded++;
1357        return;
1358      }
1359      if (ok && v.alive && D.mode === 'load') {
1360        // aboard, brakes on, the crew stays in it (dockDrive keeps it from driving off until the beach)
1361        v.dockDrive = true; v.chained = true; // (chained down: it rides her deck, ships.js _carryVehicles)
1362        const u = this._crewDriver(v, c.team);
1363        if (u) this._holdAgent(v, u);
1364        c.vcargo.push(v);
1365        this.stats.vehLoaded++;
1366        return;
1367      }
1368      // given up: its lane space freed when it was the one going aboard
1369      if (D.mode === 'load' && D.len) c.lane -= D.len;
1370      const k = t.veh.indexOf(v);
1371      if (k >= 0) { t.veh.splice(k, 1); if (k < t.vi) t.vi--; }
1372      if (v.alive) this._unlock(v);
1373    }
1374
1375    _unlock(v) {
1376      const orch = this.game.ai && this.game.ai.orchestrator;
1377      v.craftLift = null; v.dockDrive = false; v.craftDrive = false; v.chained = false;
1378      const d = v.seats && v.seats[0];
1379      if (d && d.ai) { d.ai.boardAt = null; d.ai.holdVehicle = false; }
1380      if (orch) orch.lock(v, false);
1381    }
1382
1383    /** A landed vehicle handed back to the AI (its crew drives on to the objective). */
1384    _release(v, obj) {
1385      this._unlock(v);
1386      v.craftSlot = undefined; v.controls.brake = false;
1387      void obj;
1388    }
1389
1390    // ------------------------------------------------------------------------------------------------ tenders
```

## 17.9 Missile strike, gun support, tender

`src/naval/craft-ops.js:949-1005`

```js
 949    _lacmStep(c, t) {
 950      const el = this.time - t.t0, NW = this.game.navalWeapons;
 951      if (!NW || NW.lacmLeft(c) <= 0) { this._end(c, 'no missiles left'); return; }
 952      const reach = this.lacmReach(c, t.x, t.z);
 953      if (t.phase === 'transit') {
 954        if (reach && (Math.abs(c.speed) < 6 || el > 30)) {
 955          const n = NW.fireLacm(c, t.x, t.z, t.n);
 956          if (n) {
 957            this.stats.lacm += n; if (reach.mrt) this.stats.lacmMrt += n;
 958            this._radio(c.team, callsign(c), `${n} land-attack missile${n > 1 ? 's' : ''} away at ${t.name || 'the target'}${reach.mrt ? `, cued by the mobile radar ${reach.mrt.def.label || ''}` : ''}.`);
 959            t.phase = 'fired'; t.t0 = this.time;
 960          }
 961        }
 962        if (c.order.kind === 'hold' && !reach) { const p = this._firingPoint(c, t.x, t.z, LACM_R * 0.7); if (p && this.time > (t.re || 0)) { t.re = this.time + 20; this.sys.goTo(c, p.x, p.z, 1); } }
 963        if (el > 500) this._end(c, 'never in reach');
 964        return;
 965      }
 966      if (el > 20) this._end(c, 'barrage fired');
 967    }
 968
 969    _supportStep(c, t) {
 970      const el = this.time - t.t0, NW = this.game.navalWeapons;
 971      if (t.kind === 'support' && NW && c.mounts.some((m) => m.kind === 'gun') && this.time > (t.fm || 0) && Math.hypot(t.x - c.pos.x, t.z - c.pos.z) < 1200) {
 972        t.fm = this.time + 30; NW.fireMission(c, t.x, t.z, this.time + 35);
 973      }
 974      if (el > t.dur) this._end(c, 'support over');
 975    }
 976
 977    /** Patrol boat: out to the beach approach, then her RHIB away (lowered, or down the stern ramp) to the beach. */
 978    _tenderTask(c, t) {
 979      const el = this.time - t.t0;
 980      if (t.phase === 'embark') {
 981        if (this._embark(c, t.q, el, 200)) {
 982          if (!c.cargo.length) { this._end(c, 'nobody came aboard'); return; }
 983          this._rollCall(c, t.q);
 984          t.phase = 'transit'; t.t0 = this.time;
 985          this.sys.goTo(c, t.beach.ax2 ?? t.beach.ax, t.beach.az2 ?? t.beach.az, 1);
 986        }
 987        return;
 988      }
 989      if (t.phase === 'transit') {
 990        const ax = t.beach.ax2 ?? t.beach.ax, az = t.beach.az2 ?? t.beach.az;
 991        if (c.order.kind === 'hold' || Math.hypot(ax - c.pos.x, az - c.pos.z) < c.def.L) {
 992          const bi = c.boatsLeft ? c.boatsLeft.findIndex((x) => x) : -1;
 993          if (bi < 0) { this._end(c, 'no RHIB in the davits'); return; }
 994          this._lowerTender(c, bi, t);
 995          t.phase = 'away'; t.t0 = this.time;
 996          if (NWok(this.game, c)) this.game.navalWeapons.fireMission(c, t.obj.x, t.obj.z, this.time + 120);
 997        }
 998        if (el > 700) this._end(c, 'transit too long');
 999        return;
1000      }
1001      if (t.phase === 'away') {
1002        if (!this.tenders.some((b) => b.parent === c)) { this._end(c, 'tender recovered'); return; }
1003        if (el > 600) this._end(c, 'tender lost');
1004      }
1005    }
```

`src/naval/craft-ops.js:1392-1492`

```js
1392    /** Her RHIB lowered from the davits (or slid down the stern ramp) with the squad / crates. */
1393    _lowerTender(c, bi, t) {
1394      const b = c.L.boats[bi];
1395      c.boatsLeft[bi] = false;
1396      if (c.visual.boats && c.visual.boats[bi]) c.visual.boats[bi].visible = false;
1397      c.toWorld(b.boat.x, b.boat.y, b.boat.z, _v);
1398      const geo = this.game.shipCrew.tenderGeo;
1399      const mesh = new THREE.Mesh(geo[c.team], this.sys.material);
1400      mesh.castShadow = true;
1401      this.game.render.scene.add(mesh);
1402      const crew = c.cargo.slice();
1403      for (const u of crew) { this._unseat(c, u); u.pinned = true; u.lcm = true; }
1404      const boat = { parent: c, bi, pos: _v.clone(), yaw: c.yaw, speed: 0, lower: b.ramp ? 0 : Math.max(0, _v.y - 0.1), crew, crates: t.crates || 0, mesh, beach: t.beach, obj: t.obj, q: t.q, phase: 'out', t: 0 };
1405      if (b.ramp) { boat.slide = 6; boat.yaw = c.yaw + Math.PI; }
1406      this.tenders.push(boat);
1407      this.stats.tenders++;
1408      this._radio(c.team, callsign(c), `RHIB away${crew.length ? ` with ${crew.length}` : ''}${boat.crates ? ` and ${boat.crates} crates` : ''} for ${t.obj.name}.`);
1409    }
1410
1411    _tenderStep(dt) {
1412      const g = this.game, T = g.map.terrain, wl = CONFIG.world.waterLevel;
1413      for (let k = this.tenders.length - 1; k >= 0; k--) {
1414        const b = this.tenders[k];
1415        b.t += dt;
1416        const p = b.parent;
1417        if (b.lower > 0) { const d = Math.min(b.lower, dt * 1.4); b.lower -= d; b.pos.y -= d; if (b.lower <= 0) b.pos.y = wl; }
1418        else if (b.slide > 0) { const d = Math.min(b.slide, dt * 3); b.slide -= d; b.pos.x -= Math.sin(p.yaw) * d; b.pos.z -= Math.cos(p.yaw) * d; b.pos.y += (wl - b.pos.y) * Math.min(1, dt * 2); }
1419        else {
1420          const goal = b.phase === 'out' ? { x: b.beach.x, z: b.beach.z } : p.alive ? (() => { p.toWorld(p.L.boats[b.bi].boat.x, 0, p.L.boats[b.bi].boat.z, _w); return { x: _w.x, z: _w.z }; })() : null;
1421          if (!goal) { this._tenderGone(b, k); continue; }
1422          if (b.phase === 'ashore') {
1423            b.speed = 0;
1424            if ((b.out -= dt) <= 0) {
1425              b.out = 0.5;
1426              const u = b.crew.find((x) => x.alive && x.lcm);
1427              if (u) {
1428                const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), x = b.pos.x + fx * 4.5 + (Math.random() - 0.5) * 2, z = b.pos.z + fz * 4.5;
1429                u.pos.set(x, Math.max(T.height(x, z), wl - 0.2), z); u.pinned = false; u.lcm = false; u.ncuAct = 0;
1430              } else if (b.crates > 0) {
1431                const L = g.logistics, fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
1432                if (L) L.dropCrate(p.team, b.pos.x, b.pos.y + 1, b.pos.z, b.pos.x + fx * (7 + b.crates), b.pos.z + fz * (7 + b.crates) + (Math.random() - 0.5) * 3);
1433                b.crates--; this.stats.supplies++;
1434              } else {
1435                this._squadAshore(b.q, b.obj, Posture.ASSAULT);
1436                if (b.q) this.stats.inserted++;
1437                this._radio(p.team, `${callsign(p)} RHIB`, `Ashore at ${b.obj.name}. Coming back.`);
1438                b.phase = 'back'; b.speed = -2;
1439              }
1440            }
1441          } else {
1442            const want = Math.atan2(goal.x - b.pos.x, goal.z - b.pos.z);
1443            if (b.phase === 'back' && b.speed < 0) { b.speed = Math.min(0, b.speed + dt * 0.8); }
1444            else {
1445              b.yaw += clamp(angleDelta(b.yaw, want), -0.5 * dt, 0.5 * dt);
1446              b.speed = Math.min(9, b.speed + dt * 1.5);
1447            }
1448            b.pos.x += Math.sin(b.yaw) * b.speed * dt; b.pos.z += Math.cos(b.yaw) * b.speed * dt;
1449            b.pos.y = wl + (g.water ? g.water.height(b.pos.x, b.pos.z) : 0) * 0.8 - 0.05;
1450            if (g.water && Math.abs(b.speed) > 1) g.water.splat(b.pos.x - Math.sin(b.yaw) * 3.5, b.pos.z - Math.cos(b.yaw) * 3.5, 1.6, 0.5);
1451            const dg = Math.hypot(goal.x - b.pos.x, goal.z - b.pos.z);
1452            if (b.phase === 'out' && (T.baseHeight(b.pos.x + Math.sin(b.yaw) * 3.5, b.pos.z + Math.cos(b.yaw) * 3.5) > wl - 0.5 || b.t > 300)) { b.phase = 'ashore'; b.out = 1; b.speed = 0; }
1453            if (b.phase === 'back' && dg < 9) { this._tenderHome(b, k); continue; }
1454            if (b.t > 700) { this._tenderGone(b, k); continue; }
1455          }
1456        }
1457        b.mesh.position.set(b.pos.x, b.pos.y + 0.55, b.pos.z);
1458        b.mesh.rotation.set(0, b.yaw, 0);
1459        const cs = Math.cos(b.yaw), sn = Math.sin(b.yaw);
1460        b.crew.forEach((u, i) => {
1461          if (!u.alive || !u.lcm) return;
1462          const side = i % 2 ? 0.45 : -0.45, lz = -0.8 - Math.floor(i / 2) * 0.8;
1463          u.pos.set(b.pos.x + side * cs + lz * sn, b.pos.y + 0.7, b.pos.z - side * sn + lz * cs);
1464          u.yaw = b.yaw; u.ncuAct = NCU_ACT.SIT; u.vx = u.vz = 0;
1465        });
1466      }
1467    }
1468
1469    _tenderHome(b, k) {
1470      const p = b.parent;
1471      if (p.alive && p.boatsLeft) { p.boatsLeft[b.bi] = true; if (p.visual.boats && p.visual.boats[b.bi]) p.visual.boats[b.bi].visible = true; }
1472      this._tenderGone(b, k);
1473    }
1474
1475    _tenderGone(b, k) {
1476      for (const u of b.crew) if (u.lcm) { u.lcm = false; u.pinned = false; u.ncuAct = 0; }
1477      this.game.render.scene.remove(b.mesh);
1478      this.tenders.splice(k, 1);
1479    }
1480
1481    // ------------------------------------------------------------------------------------------------ climbing
1482
1483    _climbStep(dt) {
1484      for (let i = this.climbers.length - 1; i >= 0; i--) {
1485        const C = this.climbers[i];
1486        C.t += dt;
1487        if (!C.u.alive) { this.climbers.splice(i, 1); continue; }
1488        if (C.t >= C.dur) { this.climbers.splice(i, 1); C.u.rappel = false; C.done(); }
1489      }
1490    }
1491
1492    // ------------------------------------------------------------------------------------------------ geometry
```

The weapons that serve these tasks:

`src/naval/naval-weapons.js:23-131`

```js
  23  const WPN = { gun127: 'navgun127', gun130: 'navgun127', gun130x2: 'navgun130x2', gun100: 'navgun100', gun76: 'navgun76', gun57: 'navgun57', ciws: 'navciws', ram: 'navpdm', sam: 'navsam', vls: 'navsam', ashm: 'navashm', lacm: 'navlacm', hmg: 'navhmg' };
  24  const KIND = { gun127: 'gun', gun130: 'gun', gun130x2: 'gun', gun100: 'gun', gun76: 'gun', gun57: 'gun', ciws: 'ciws', ram: 'ram', sam: 'sam', vls: 'vls', ashm: 'ashm', lacm: 'lacm', hmg: 'hmg' };
  25  /** Train / elevation rates (rad/s). */
  26  const SLEW = { gun: 0.55, ciws: 2.4, ram: 1.5, sam: 1.1, hmg: 2.6, vls: 0, ashm: 0, lacm: 0 };
  27  const ASHM_RANGE = 3200, SAM_RANGE = 1500, PD_SAM = [450, 1500], PD_RAM = [180, 1000], CIWS_R = 650, HMG_R = 380, CIWS_AIR = 1300;
  28  const SAM_LOCK = 2, SAM_GAP = 4;
  29
  30  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3();
  31
  32  const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
  33
  34  export class NavalWeapons {
  35    /** @param {any} game */
  36    constructor(game) {
  37      this.game = game;
  38      this.time = 0;
  39      this._fc = 0; this._pd = 0;
  40      /** inbound missiles being tracked: {p, def, lastAge, staleT, ship, alive, pd, proxy} */
  41      this.threats = [];
  42      this.stats = { shells: 0, ashm: 0, sams: 0, pdm: 0, ciwsKills: 0, decoyed: 0, chaff: 0, threats: 0 };
  43      const sys = game.ships;
  44      for (const s of sys.list) this._arm(s);
  45      // a respawnable craft's new hull comes armed
  46      game.bus.on('ship:respawn', (s) => this._arm(s));
  47    }
  48
  49    /** Builds a ship's mounts (weapon states, ammunition, turret links). */
  50    _arm(s) {
  51      {
  52        // stand-in launcher: rounds never strike their own ship (its kinematic body is excluded from their rays)
  53        s.fireVeh = { id: 900 + s.id, team: s.team, body: s.body, alive: true, isAircraft: false, pos: s.pos, vel: s.vel, occupied: true, ship: s, def: { type: 'ship', kind: 'ship', role: 'ship', label: s.def.name, health: s.tough, mounts: [] } };
  54        s.mounts.length = 0;
  55        const L = s.L, dm = s.def.mounts, hasAshm = dm.some((m) => m.type === 'ashm');
  56        L.mounts.forEach((mt, i) => {
  57          const kind = KIND[mt.type] || 'gun', tv = s.visual && s.visual.turrets[i];
  58          // a mount without its own gunner is worked by the gunner of the first mount of its type
  59          let ci = i;
  60          if (mt.skip) { const j = dm.findIndex((x) => x.type === mt.type && !x.skip); if (j >= 0) ci = j; }
  61          const shooter = { id: -1, team: s.team, name: `${s.def.name}`, isPlayer: false, alive: true, vehicle: s.fireVeh, spotted: 0, muzzleFlash: 0, kills: 0, pos: new THREE.Vector3(), eccm: !!s.def.ecm };
  62          const m = {
  63            i, ci, type: mt.type, kind, lx: mt.x, ly: mt.y, lz: mt.z, face: mt.face || 0, arc: mt.arc === undefined ? Math.PI : mt.arc, hp: 100,
  64            w: new WeaponState(WPN[mt.type] || 'navgun76'), shooter, yaw: 0, pitch: 0, wantYaw: 0, wantPitch: 0, laid: false, next: 0, target: null,
  65            lockT: 0, burst: 0, bx: 0, bz: 0, tv, trunY: tv ? tv.trunnion[1] : 1.4, trunZ: tv ? tv.trunnion[2] : 0, barrel: tv ? tv.barrel : 0,
  66            ammo: 0, ashm: 0, pdAmmo: 0, wpd: null, wship: null,
  67          };
  68          if (kind === 'gun') m.ammo = 700;
  69          else if (kind === 'ciws' || kind === 'hmg') m.ammo = Infinity;
  70          else if (kind === 'ram') { m.pdAmmo = 21; m.wpd = m.w; }
  71          else if (kind === 'sam') { m.ammo = 24; m.pdAmmo = 16; m.wpd = new WeaponState('navpdm'); }
  72          else if (kind === 'vls') {
  73            const n = mt.cells || 32;
  74            m.ashm = hasAshm ? 0 : Math.round(n * 0.2); m.ammo = Math.round((n - m.ashm) * 0.6); m.pdAmmo = n - m.ashm - m.ammo;
  75            m.wpd = new WeaponState('navpdm'); m.wship = new WeaponState('navashm');
  76          } else if (kind === 'ashm') { m.ashm = mt.rounds || mt.n || 4; m.wship = m.w; }
  77          else if (kind === 'lacm') { m.lacm = mt.rounds || mt.n || 4; m.wland = m.w; }
  78          s.mounts.push(m);
  79        });
  80        s.chaffUntil = 0; s.wpnNext = Math.random() * 0.5; s.ashmNext = 0; s.track = null; s.fireMission = null;
  81      }
  82    }
  83
  84    /** Land-attack cruise missiles left aboard a ship (crewed, intact launchers). */
  85    lacmLeft(s) { let n = 0; for (const m of s.mounts) if (m.kind === 'lacm' && m.hp > 0) n += m.lacm; return n; }
  86
  87    /**
  88     * A LACM barrage at a ground point (the theatre commander's strike, craft-ops.js): up to n missiles out of her
  89     * canisters a second apart; they climb out, cruise low and dive onto the point (combat.js 'lacm' homing).
  90     * @returns {number} missiles fired
  91     */
  92    fireLacm(s, x, z, n = 2) {
  93      const g = this.game;
  94      if (!s.alive || s.modules.radar < 0.2) return 0;
  95      const y = g.map.terrain.height(x, z);
  96      let fired = 0;
  97      for (const m of s.mounts) {
  98        if (m.kind !== 'lacm' || !this._ok(s, m)) continue;
  99        while (fired < n && m.lacm > 0) {
 100          const k = fired;
 101          // (a salvo leaves the canisters a second apart, each on its own spot round the aim point)
 102          const ox = (Math.random() - 0.5) * 14, oz = (Math.random() - 0.5) * 14;
 103          m.lacm--; fired++;
 104          const go = () => {
 105            if (!s.alive) return;
 106            s.toWorld(m.lx, m.ly + 2.4, m.lz, _o);
 107            _d.set(Math.sin(m.face) * 0.6, 0.8, Math.cos(m.face) * 0.6).transformDirection(s.mat).normalize();
 108            const w = m.wland;
 109            w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
 110            m.shooter.pos.copy(_o);
 111            if (g.combat.fire(m.shooter, w, _o, _d, 1, { point: { x: x + ox, y, z: z + oz } })) this.stats.lacm = (this.stats.lacm || 0) + 1;
 112          };
 113          if (k === 0) go(); else (this._later || (this._later = [])).push({ t: this.time + k * 1.1, f: go });
 114        }
 115      }
 116      if (fired) g.bus.emit('ship:lacm', s, x, z, fired);
 117      return fired;
 118    }
 119
 120    /** Naval gunfire support: her guns on a ground point until `until` (when no enemy ship needs them). */
 121    fireMission(s, x, z, until) {
 122      const y = this.game.map.terrain.height(x, z);
 123      s.fireMission = { until, tgt: { alive: true, kind: 'point', pos: new THREE.Vector3(x, y, z), vel: null } };
 124    }
 125
 126    /** Is the mount able to fight (crewed, intact, its ship afloat and fighting)? */
 127    _ok(s, m) {
 128      return m.hp > 0 && this.game.shipCrew && this.game.shipCrew.manned(s, m.ci);
 129    }
 130
 131    update(dt) {
```

`src/naval/naval-weapons.js:196-376`

```js
 196    }
 197
 198    // ------------------------------------------------------------------------------------------- fire control
 199
 200    _fireControl(s) {
 201      const g = this.game, sys = g.ships, team = s.team;
 202      const radar = s.modules.radar > 0.3;
 203      // the nearest enemy warship (radar picture), enemy armour and craft, enemy aircraft
 204      let ship = null, sd = ASHM_RANGE * ASHM_RANGE;
 205      for (const o of sys.list) {
 206        if (!o.alive || o.team === team) continue;
 207        const d = (o.pos.x - s.pos.x) ** 2 + (o.pos.z - s.pos.z) ** 2;
 208        if (d < sd) { sd = d; ship = o; }
 209      }
 210      s.track = ship;
 211      const hasHmg = s.mounts.some((m) => m.kind === 'hmg' && m.hp > 0);
 212      for (const m of s.mounts) {
 213        if (!this._ok(s, m)) { m.target = null; continue; }
 214        if (m.kind === 'gun') this._gunTarget(s, m, ship, Math.sqrt(sd));
 215        else if (m.kind === 'ciws') { if (!m.pdBusy) this._airTarget(s, m, CIWS_AIR, false); }
 216        else if (m.kind === 'hmg') this._hmgTarget(s, m);
 217        else if (m.kind === 'sam' || m.kind === 'vls') this._samTarget(s, m, radar);
 218        if ((m.kind === 'ashm' || (m.kind === 'vls' && m.ashm > 0)) && ship && radar && m.ashm > 0) this._ashm(s, m, ship, Math.sqrt(sd));
 219      }
 220      void hasHmg;
 221    }
 222
 223    _gunTarget(s, m, ship, sd) {
 224      const g = this.game, range = m.w.def.range;
 225      let tg = null;
 226      if (ship && sd < range && this._clear(s.pos.x, 12, s.pos.z, ship.pos.x, 12, ship.pos.z)) tg = ship;
 227      if (!tg) {
 228        // enemy armour and craft within range and in sight of the gun (nearest first)
 229        let bd = range * range;
 230        for (const v of g.vehicles.list) {
 231          if (!v.alive || !v.occupied || v.team === s.team || v.isAircraft) continue;
 232          const d = (v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2;
 233          if (d >= bd) continue;
 234          if (!this._clear(s.pos.x, s.pos.y + m.ly + 2, s.pos.z, v.pos.x, v.pos.y + 1.5, v.pos.z)) continue;
 235          bd = d; tg = v;
 236        }
 237      }
 238      // naval gunfire support: the ordered ground point (fire mission) when nothing else needs the gun
 239      const FM = s.fireMission;
 240      if (!tg && FM && this.time < FM.until && Math.hypot(FM.tgt.pos.x - s.pos.x, FM.tgt.pos.z - s.pos.z) < range) tg = FM.tgt;
 241      if (!tg) { m.target = null; return; }
 242      // a new target: the first rounds fall wide and the spotters walk them on (bracketing), salvo by salvo
 243      const dist = Math.hypot(tg.pos.x - s.pos.x, tg.pos.z - s.pos.z);
 244      if (tg !== m.target) { const e = dist * (0.035 + Math.random() * 0.03), a = Math.random() * Math.PI * 2; m.bx = Math.cos(a) * e; m.bz = Math.sin(a) * e; }
 245      // lead: time of flight at the shell's horizontal speed
 246      const tof = dist / (m.w.def.speed * 0.85);
 247      const ty = tg.kind === 'ship' ? tg.pos.y + tg.def.D * 0.6 : tg.pos.y + 1;
 248      const vx = tg.vel ? tg.vel.x : 0, vz = tg.vel ? tg.vel.z : 0;
 249      m.aimX = tg.pos.x + vx * tof + m.bx; m.aimY = ty; m.aimZ = tg.pos.z + vz * tof + m.bz;
 250      m.target = this._lay(s, m, m.aimX, m.aimY, m.aimZ) ? tg : null;
 251    }
 252
 253    _airTarget(s, m, range, sam) {
 254      const g = this.game;
 255      let tg = m.target && m.target.alive && m.target.isAircraft ? m.target : null, bd = range * range;
 256      if (tg && (tg.pos.x - s.pos.x) ** 2 + (tg.pos.z - s.pos.z) ** 2 > bd) tg = null;
 257      if (!tg) for (const v of g.vehicles.list) {
 258        if (!v.alive || !v.isAircraft || !v.occupied || v.team === s.team || v.altitude < 8) continue;
 259        const d = (v.pos.x - s.pos.x) ** 2 + (v.pos.y - s.pos.y) ** 2 + (v.pos.z - s.pos.z) ** 2;
 260        if (d >= bd) continue;
 261        if (!this._clear(s.pos.x, 15, s.pos.z, v.pos.x, v.pos.y, v.pos.z)) continue;
 262        bd = d; tg = v;
 263      }
 264      if (tg !== m.target) m.lockT = this.time;
 265      if (!tg) { m.target = null; return; }
 266      if (sam) { m.target = tg; return; }
 267      const dist = Math.sqrt((tg.pos.x - s.pos.x) ** 2 + (tg.pos.y - s.pos.y) ** 2 + (tg.pos.z - s.pos.z) ** 2), tof = dist / (m.w.def.mv || 900);
 268      m.aimX = tg.pos.x + tg.vel.x * tof; m.aimY = tg.pos.y + tg.vel.y * tof; m.aimZ = tg.pos.z + tg.vel.z * tof;
 269      m.target = this._lay(s, m, m.aimX, m.aimY, m.aimZ) ? tg : null;
 270    }
 271
 272    _hmgTarget(s, m) {
 273      const g = this.game;
 274      // aircraft close in, then enemy soldiers in the water, in boats or aboard (boarders)
 275      this._airTarget(s, m, 600, false);
 276      if (m.target) return;
 277      let tg = null, bd = HMG_R * HMG_R;
 278      s.toWorld(m.lx, m.ly + 1.4, m.lz, _a);
 279      for (const u of g.soldiers) {
 280        if (!u.alive || u.team === s.team || u.downed || (u.vehicle && !u.vehicle.alive)) continue;
 281        const dx = u.pos.x - _a.x, dz = u.pos.z - _a.z;
 282        if (Math.abs(dx) > HMG_R || Math.abs(dz) > HMG_R) continue;
 283        const d = dx * dx + dz * dz + (u.pos.y - _a.y) ** 2;
 284        if (d >= bd || !g.physics.losClear(_a.x, _a.y, _a.z, u.pos.x, u.pos.y + 1.2, u.pos.z)) continue;
 285        bd = d; tg = u;
 286      }
 287      if (!tg) { m.target = null; return; }
 288      m.aimX = tg.pos.x; m.aimY = tg.pos.y + 1.1; m.aimZ = tg.pos.z;
 289      m.target = this._lay(s, m, m.aimX, m.aimY, m.aimZ) ? tg : null;
 290    }
 291
 292    _samTarget(s, m, radar) {
 293      if (!radar || m.ammo <= 0) { m.target = null; return; }
 294      this._airTarget(s, m, SAM_RANGE, true);
 295      const tg = m.target;
 296      if (!tg || this.time - m.lockT < SAM_LOCK || this.time < m.next) return;
 297      if (m.kind === 'sam' && !this._lay(s, m, tg.pos.x, tg.pos.y, tg.pos.z)) return;
 298      const g = this.game;
 299      if (m.kind === 'vls') { s.toWorld(m.lx, m.ly + 1, m.lz, _o); _d.set(0, 1, 0); }
 300      else { s.toWorld(m.lx, m.ly + m.trunY + 0.6, m.lz, _o); _d.set(tg.pos.x - _o.x, tg.pos.y - _o.y + 20, tg.pos.z - _o.z).normalize(); }
 301      const w = m.w;
 302      w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
 303      m.shooter.pos.copy(_o);
 304      if (g.combat.fire(m.shooter, w, _o, _d, 1, { lock: tg })) {
 305        m.ammo--; m.next = this.time + SAM_GAP; this.stats.sams++;
 306        g.bus.emit('sound', 'missile', _o.x, _o.y, _o.z);
 307      }
 308    }
 309
 310    _ashm(s, m, ship, dist) {
 311      const g = this.game;
 312      if (this.time < s.ashmNext || dist > ASHM_RANGE || dist < 300) return;
 313      if (!this._clear(s.pos.x, 8, s.pos.z, ship.pos.x, 8, ship.pos.z)) return;
 314      // no more than four in the air at one ship from this one
 315      const P = g.combat.projectiles.items;
 316      let n = 0;
 317      for (let i = 0; i < g.combat.projectiles.active; i++) if (P[i].target === ship && P[i].def.homing === 'ship' && P[i].shooter && P[i].shooter.vehicle === s.fireVeh) n++;
 318      if (n >= 4) return;
 319      const w = m.wship;
 320      s.toWorld(m.lx, m.ly + 2.2, m.lz, _o);
 321      if (m.kind === 'vls') _d.set(0, 1, 0);
 322      else {
 323        // canisters point abeam (their face), angled up
 324        _d.set(Math.sin(m.face) * 0.9, 0.42, Math.cos(m.face) * 0.9).transformDirection(s.mat).normalize();
 325      }
 326      for (let k = 0; k < 2 && m.ashm > 0; k++) {
 327        w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
 328        m.shooter.pos.copy(_o);
 329        if (g.combat.fire(m.shooter, w, _o, _d, 1, { lock: ship })) { m.ashm--; this.stats.ashm++; }
 330      }
 331      s.ashmNext = this.time + 40;
 332      g.bus.emit('ship:ashm', s, ship);
 333    }
 334
 335    /** A laid gun / CIWS / MG fires at its target. */
 336    _shoot(s, m) {
 337      const g = this.game, w = m.w, def = w.def;
 338      if (m.kind === 'sam' || m.kind === 'vls' || m.kind === 'ram' || m.kind === 'ashm') return;
 339      if (!m.target.alive || m.ammo <= 0) { m.target = null; return; }
 340      this._muzzle(s, m, _o, _d);
 341      // the solution, not the barrel, sets the round's line (the barrel is laid on it within 2°)
 342      _b.set(m.aimX - _o.x, m.aimY - _o.y, m.aimZ - _o.z);
 343      if (def.gravity > 0) {
 344        const dh = Math.hypot(_b.x, _b.z), e = ballisticPitch(dh, _b.y, def.speed, def.gravity, false);
 345        if (Number.isNaN(e)) { m.target = null; return; }
 346        _d.set(_b.x / dh * Math.cos(e), Math.sin(e), _b.z / dh * Math.cos(e));
 347      } else _d.copy(_b).normalize();
 348      w.ammo = Math.max(1, w.ammo); w.cooldown = 0; w.reloadTimer = 0;
 349      m.shooter.pos.copy(_o);
 350      const air = m.target.isAircraft ? m.target : undefined;
 351      // a rolling deck spreads the fall of shot
 352      const spread = 1 + Math.abs(s.roll) * 6 + Math.abs(s.pitch) * 6;
 353      if (g.combat.fire(m.shooter, w, _o, _d, spread, air ? { air } : undefined)) {
 354        if (m.kind === 'gun') {
 355          m.ammo--; this.stats.shells++;
 356          // spotting corrections (slower from a ship under way or a target that manoeuvres)
 357          const c = 0.72 + Math.min(0.2, (Math.abs(s.speed) + (m.target.speed ? Math.abs(m.target.speed) : 0)) * 0.012);
 358          m.bx *= c; m.bz *= c;
 359        }
 360      }
 361      const rpm = def.rpm || 60;
 362      // (due between two frames: the next one is counted from when it was due, not from the frame it left in)
 363      const due = this.time - m.next < CONFIG.fixedDt * MAX_SUBSTEPS ? m.next : this.time;
 364      if (m.kind === 'ciws') {
 365        // bursts: 1.5 s on, 1 s off (20 rounds a second drawn)
 366        m.burst += 0.05;
 367        m.next = due + (m.burst > 1.5 ? (m.burst = 0, 1.0) : 0.05);
 368      } else if (m.kind === 'hmg') {
 369        m.burst += 0.1;
 370        m.next = due + (m.burst > 2 ? (m.burst = 0, 1.2) : 0.1);
 371      } else m.next = due + 60 / rpm * (0.9 + Math.random() * 0.2);
 372    }
 373
 374    // ------------------------------------------------------------------------------------------- missile defence
 375
 376    /** Finds inbound missiles and rockets heading at a warship. */
```

- **[GAP]** A craft gives its guns to a fire mission only when no enemy ship and no enemy vehicle is in reach.

---

# 18. Warship tasks

`naval-ai.js` runs the ships that are not respawnable craft: carrier, amphibious ship, escorts. Step every 4 s. Tasks are text, not an enum.

`src/naval/naval-ai.js:23-157`

```js
  23  const _v = new THREE.Vector3();
  24  const ESCORT = new Set(['cruiser', 'destroyer', 'frigate', 'corvette']);
  25
  26  export class NavalTasking {
  27    /** @param {any} game */
  28    constructor(game) {
  29      this.game = game;
  30      this.sys = game.ships;
  31      this.time = 0;
  32      this._t = 0;
  33      // in harbour at the start; the escorts' first sorties staggered (not all at once), the carrier out to her flying box
  34      let k = 0;
  35      for (const s of this.sys.list) {
  36        s.home = { x: s.pos.x, z: s.pos.z }; s.task = 'port'; s.leg = 0; s.op = null;
  37        s.taskUntil = s.def.cls === 'carrier' ? 90 : s.def.cls === 'amphib' ? 1e9 : 45 + (k++ % 4) * 70 + Math.random() * 40;
  38      }
  39      /** amphibious operation per side */
  40      this.ops = [null, null];
  41      this.lastOp = [-1e9, -1e9];
  42      /** landing craft under way: {team, op, pos, yaw, speed, crew: Soldier[], q, mesh, tx, tz, t} */
  43      this.craft = [];
  44      this.papa = game.map.flags.findIndex((f) => f.kind === 'island-papa');
  45      this.stats = { patrols: 0, actions: 0, retired: 0, ops: 0, opsOnBase: 0, landed: 0, ashore: 0, airInserts: 0, airEmbarks: 0, airEmbarked: 0, shipHeliInserts: 0 };
  46      this._geo = null;
  47    }
  48
  49    flags() { return this.game.capture ? this.game.capture.flags : this.game.map.flags; }
  50
  51    /** Whether a side holds PAPA. */
  52    holdsPapa(team) { const f = this.flags()[this.papa]; return !!f && f.owner === team; }
  53
  54    update(dt) {
  55      this.time += dt;
  56      this._craftStep(dt);
  57      if ((this._t += dt) < TICK) return;
  58      this._t = 0;
  59      for (const s of this.sys.list) this._ship(s);
  60      for (let t = 0; t < 2; t++) {
  61        if (this.ops[t]) { if (this._opStep(this.ops[t])) this._opEnd(this.ops[t]); }
  62        // (the theatre commander's naval planner decides amphibious operations when there is one: ai/naval-planner.ts)
  63        else if (!this._planned(t) && this.game.time > OP_FIRST && this.time - this.lastOp[t] > OP_GAP) this._considerOp(t);
  64      }
  65    }
  66
  67    // ------------------------------------------------------------------------------------------------ ships
  68
  69    _ship(s) {
  70      const sys = this.sys;
  71      // (the respawnable craft are tasked by the theatre commander through craft-ops.js)
  72      if (s.def.small || !s.alive || s.abandon || s.op) return;
  73      const flooded = s.flood.reduce((a, b) => a + b, 0) / s.flood.length;
  74      // badly hurt: back to her station and stay there
  75      if (sys.condition(s) < 0.4 || flooded > 0.2 || s.modules.engine < 0.35) {
  76        if (s.task !== 'retire') { s.task = 'retire'; this.stats.retired++; this._home(s, 0.7); }
  77        return;
  78      }
  79      const carrier = s.def.cls === 'carrier';
  80      if (!ESCORT.has(s.def.cls) && !carrier) return;
  81      // an enemy warship close: in to gun range (escorts; the carrier keeps clear and lets her aircraft fight)
  82      let foe = null, fd = DETECT;
  83      for (const o of sys.list) {
  84        if (!o.alive || o.team === s.team) continue;
  85        const d = Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z);
  86        if (d < fd) { fd = d; foe = o; }
  87      }
  88      if (foe && !carrier && !(s.atBerth && fd > DETECT * 0.8)) {
  89        if (s.task !== 'action' || s.foe !== foe || this.time > s.taskUntil) {
  90          if (s.task !== 'action') this.stats.actions++;
  91          s.task = 'action'; s.foe = foe; s.taskUntil = this.time + 40;
  92          const k = STANDOFF / Math.max(1, fd);
  93          // (a firing position with sea room: the standoff point moved off any shoal)
  94          const p = sys.seaRoomNear(s.def.T, foe.pos.x + (s.pos.x - foe.pos.x) * k, foe.pos.z + (s.pos.z - foe.pos.z) * k, s.def.L * 0.3 + 60);
  95          if (p) sys.goTo(s, p.x, p.z, fd > STANDOFF + 300 ? 1 : 0.4);
  96        }
  97        return;
  98      }
  99      if (s.task === 'action') { s.task = 'patrol'; s.taskUntil = this.time + 120; s.station = s.station || this._station(s); s.leg = 0; }
 100      // the sortie cycle: in port (alongside, brow down) → out to a station → a racetrack on it → home again
 101      if (s.task === 'port') {
 102        if (this.time < s.taskUntil || !s.atBerth) return;
 103        // (no more than two escorts of a side at sea on routine patrol at once)
 104        const out = sys.list.filter((o) => o.team === s.team && o.alive && ESCORT.has(o.def.cls) && (o.task === 'patrol' || o.task === 'transit')).length;
 105        if (!carrier && out >= 2) { s.taskUntil = this.time + 40; return; }
 106        s.station = this._station(s); s.leg = 0;
 107        sys.goTo(s, s.station.ax, s.station.az, carrier ? 0.55 : 0.75);
 108        s.task = 'transit'; s.taskUntil = this.time + (carrier ? 900 + Math.random() * 300 : 420 + Math.random() * 240);
 109        this.stats.patrols++;
 110        return;
 111      }
 112      if (s.task === 'transit' || s.task === 'patrol') {
 113        if (this.time > s.taskUntil) { s.task = 'home'; this._home(s, 0.7); return; }
 114        // on station: steam between its two ends, slow (the carrier into the wind for her aircraft)
 115        if (s.order.kind === 'hold' || (s.order.kind === 'goto' && Math.hypot(s.order.x - s.pos.x, s.order.z - s.pos.z) < Math.max(120, s.def.L * 0.7))) {
 116          s.task = 'patrol';
 117          const st = s.station, a = s.leg++ % 2;
 118          sys.goTo(s, a ? st.ax : st.bx, a ? st.az : st.bz, carrier ? 0.4 : 0.5);
 119        }
 120        return;
 121      }
 122      if (s.task === 'home' && s.atBerth) { s.task = 'port'; s.taskUntil = this.time + 180 + Math.random() * 200; }
 123    }
 124
 125    /** Back alongside her berth (tugs, astern up the line); or to her anchorage if she has no berth. */
 126    _home(s, speed) {
 127      if (s.berth) this.sys.returnToBerth(s, speed);
 128      else this.sys.goTo(s, s.home.x, s.home.z, speed);
 129    }
 130
 131    /**
 132     * A patrol station for her: two ends ~1 km apart across the threat axis. The carrier's is her flying box well out
 133     * off the base; escorts take the harbour approaches picket or the screen toward PAPA (alternately by hull).
 134     */
 135    _station(s) {
 136      const B = s.berth, sys = this.sys, def = s.def, carrier = def.cls === 'carrier';
 137      const b = BASES.find((q) => q.team === s.team) || BASES[s.team];
 138      const ox = B ? B.ax : s.home.x, oz = B ? B.az : s.home.z;
 139      const lane = baseToWorld(b, 0, 1), lx = lane.x - b.x, lz = lane.z - b.z;
 140      const papa = this.flags()[this.papa];
 141      let cx, cz;
 142      const pick = s.id + (s.leg2 = (s.leg2 || 0) + 1);
 143      if (carrier && papa) { cx = ox + (papa.x - ox) * 0.45; cz = oz + (papa.z - oz) * 0.45; }
 144      else if (papa && pick % 3 === 0) { cx = ox + (papa.x - ox) * 0.4; cz = oz + (papa.z - oz) * 0.4; }
 145      else { const k = pick % 3 === 1 ? 1 : -1; cx = ox + lx * k * 1100; cz = oz + lz * k * 1100; }
 146      // sea room for her racetrack: the centre where there is plenty, the two ends along the roomiest bearing
 147      const need = def.L / 2 + def.turnR * 0.6, h = carrier ? 650 : 480;
 148      const c = sys.seaRoomNear(def.T, cx, cz, need) || sys.seaRoomNear(def.T, cx, cz, need * 0.5) || { x: ox, z: oz };
 149      let best = null, bs = -1;
 150      for (let k = 0; k < 8; k++) {
 151        const a = k * Math.PI / 8, dx = Math.sin(a), dz = Math.cos(a);
 152        const r = Math.min(sys.clearAt(def.T, c.x + dx * h, c.z + dz * h), sys.clearAt(def.T, c.x - dx * h, c.z - dz * h));
 153        if (r > bs) { bs = r; best = [dx, dz]; }
 154      }
 155      const [dx, dz] = best;
 156      return { ax: c.x + dx * h, az: c.z + dz * h, bx: c.x - dx * h, bz: c.z - dz * h };
 157    }
```

| Task | Start | What | End |
|---|---|---|---|
| `port` | at the start; after `home` | alongside. First sortie: carrier 90 s; escorts 45 to 295 s; amphibious ship never by herself | timer, and at most 2 escorts of a side out |
| `transit` | leaving port | to her station, speed 0.75 (carrier 0.55) | on station |
| `patrol` | on station, or after `action` | between two ends 960 apart (carrier 1300), speed 0.5 (0.4) | carrier 900 to 1200 s, escorts 420 to 660 s |
| `action` | enemy ship within 3300, escorts only | to 1400 from her, full speed over 1700 | no enemy ship left in range |
| `home` | sortie over | back to the berth, speed 0.7 | alongside: `port` for 180 to 380 s |
| `retire` | condition < 0.4, flooding > 0.2 or engine < 0.35 | back to the berth, stays | see the flag |
| `op` | amphibious operation | §18.3 | operation over: `home` |

- **[GAP]** A retired ship that recovers has no way back to the sortie cycle: no branch handles `retire`. She stays until an enemy ship comes near enough for `action`.
- Any living enemy hull counts for `action`, the small boats too.

## 18.1 The old automatic landing

`src/naval/naval-ai.js:161-207`

```js
 161    _considerOp(team) {
 162      const g = this.game, sys = this.sys;
 163      const amph = sys.list.find((s) => s.team === team && s.def.cls === 'amphib' && s.alive && !s.abandon && sys.condition(s) > 0.6);
 164      if (!amph || amph.task === 'retire') return;
 165      const squads = this._landingSquads(team, 2);
 166      if (squads.length < 2) return;
 167      // the target: the enemy base (PAPA held) or the coastal objective we do not hold (PAPA first, then nearest home)
 168      const flags = this.flags(), base = BASES.find((b) => b.team === team) || BASES[team];
 169      let tgt = null;
 170      if (this.holdsPapa(team) && Math.random() < 0.7) {
 171        const eb = BASES.find((b) => b.team !== team) || BASES[1 - team];
 172        const beach = baseToWorld(eb, BASE.coast - 4, -300), hq = baseToWorld(eb, -12, -252), sea = baseToWorld(eb, BASE.coast - 620, -300);
 173        tgt = { name: 'ENEMY BASE', flag: null, bx: beach.x, bz: beach.z, ax: hq.x, az: hq.z, sx: sea.x, sz: sea.z, base: true };
 174      } else {
 175        let best = null, bs = 1e18;
 176        for (const f of flags) {
 177          if (f.base || f.owner === team || !/harbor|island/.test(f.kind)) continue;
 178          const score = Math.hypot(f.x - base.x, f.z - base.z) - (f.kind === 'island-papa' ? 2500 : 0);
 179          if (score < bs) { bs = score; best = f; }
 180        }
 181        if (!best) return;
 182        const st = this._standoff(best.x, best.z, amph);
 183        if (!st) return;
 184        tgt = { name: best.name, flag: best, bx: best.x, bz: best.z, ax: best.x, az: best.z, sx: st.x, sz: st.z, base: false };
 185      }
 186      const escort = sys.list.filter((s) => s.team === team && s.alive && !s.abandon && !s.op && (s.def.cls === 'frigate' || s.def.cls === 'corvette' || s.def.cls === 'destroyer') && s.task !== 'retire')
 187        .sort((a, b) => (a.def.cls === 'frigate' ? 0 : 1) - (b.def.cls === 'frigate' ? 0 : 1))[0] || null;
 188      // (alongside with her vehicles out on the quay: she takes them back aboard first, then sails)
 189      const op = { team, ship: amph, escort, tgt, phase: amph.dockBusy ? 'embark' : 'transit', t0: this.time, squads, launched: false, why: '' };
 190      amph.op = op; amph.task = 'op';
 191      for (const q of squads) q.navalLanding = op;
 192      // alongside: a transport helicopter from ashore flies a third squad out onto her flight deck before she sails
 193      // (none free yet: she waits a while for one before sailing without)
 194      if (Math.abs(amph.speed) < 0.6) { op.tryAir = true; op.phase = 'embark'; this._airEmbark(op); }
 195      if (op.phase === 'transit') sys.goTo(amph, tgt.sx, tgt.sz, 0.9);
 196      if (escort) {
 197        escort.op = op; escort.task = 'op';
 198        const dx = tgt.sx - amph.pos.x, dz = tgt.sz - amph.pos.z, d = Math.hypot(dx, dz) || 1;
 199        sys.goTo(escort, tgt.sx + dz / d * 260, tgt.sz - dx / d * 260, 0.95);
 200      }
 201      this.ops[team] = op; this.lastOp[team] = this.time; this.stats.ops++;
 202      if (tgt.base) this.stats.opsOnBase++;
 203      const cmd = g.ai && g.ai.commanders && g.ai.commanders[team];
 204      if (cmd && cmd.note) cmd.note(`amphibious assault: ${amph.def.name} → ${tgt.name}${tgt.base ? ' (via PAPA)' : ''}`);
 205      if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, amph.def.name, `Amphibious group under way. Objective ${tgt.name}. Landing force embarked.`, false);
 206      if (g.player && g.player.team !== team && tgt.base) g.bus.emit('notice', 'ENEMY AMPHIBIOUS GROUP AT SEA');
 207    }
```

`src/naval/naval-ai.js:209-210`

```js
 209    _planned(team) { const c = this.game.ai && this.game.ai.commanders && this.game.ai.commanders[team]; return !!(c && c.naval); }
 210    _milestone(team, step, text) { const c = this.game.ai && this.game.ai.commanders && this.game.ai.commanders[team]; if (c && c.naval) c.naval.milestone(step, text); }
```

- **[UNREACHABLE]** `_considerOp` runs only for a side without a naval planner, and every commander has one. With it go the landing on the enemy base by way of PAPA, the `embark` phase, `_landingSquads`, `_airEmbark`, `_airAboard`, `OP_FIRST` and `OP_GAP`.

## 18.2 Start

`src/naval/naval-ai.js:212-236`

```js
 212    /**
 213     * An amphibious assault decided by the theatre commander (ai/naval-planner.ts): the target, squads to land by the
 214     * old ship-borne LCMs (if any), and the landing craft lifting the landing force from the slips into her well deck.
 215     * She waits at a rendezvous off her harbour until they are all aboard (or given up), then sails for the objective.
 216     */
 217    startOp(team, tgt, squads, lcs, why) {
 218      const g = this.game, sys = this.sys;
 219      if (this.ops[team]) return false;
 220      const amph = sys.list.find((s) => s.team === team && s.def.cls === 'amphib' && s.alive && !s.abandon);
 221      if (!amph || amph.op) return false;
 222      const op = { team, ship: amph, escort: null, tgt, phase: 'rendezvous', t0: this.time, squads, launched: false, why: '', lcs, planned: true };
 223      amph.op = op; amph.task = 'op';
 224      for (const q of squads) q.navalLanding = op;
 225      const C = g.craftOps;
 226      const p = C ? C._offHarbour(amph, 520) : { x: tgt.sx, z: tgt.sz };
 227      op.rx = p.x; op.rz = p.z;
 228      sys.goTo(amph, p.x, p.z, 0.7);
 229      for (const c of lcs) if (C) C.toBay(c, amph, why);
 230      const escort = sys.list.filter((s) => s.team === team && s.alive && !s.abandon && !s.op && (s.def.cls === 'frigate' || s.def.cls === 'corvette' || s.def.cls === 'destroyer') && s.task !== 'retire')
 231        .sort((a, b) => (a.def.cls === 'frigate' ? 0 : 1) - (b.def.cls === 'frigate' ? 0 : 1))[0] || null;
 232      if (escort) { op.escort = escort; escort.op = op; escort.task = 'op'; sys.goTo(escort, p.x + 200, p.z, 0.8); }
 233      this.ops[team] = op; this.lastOp[team] = this.time; this.stats.ops++;
 234      if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, amph.def.name, `Proceeding to the rendezvous. Landing craft to come alongside and into the well deck.`, false);
 235      return true;
 236    }
```

`src/naval/naval-ai.js:238-254`

```js
 238    /** Stand-off point for the amphibious ship: deep water ~600 m off an objective (the shortest way out to sea). */
 239    _standoff(x, z, ship) {
 240      const T = this.game.map.terrain, need = -(ship.def.T + 6);
 241      let best = null, bd = 1e9;
 242      for (let k = 0; k < 24; k++) {
 243        const a = (k / 24) * Math.PI * 2, c = Math.sin(a), s = Math.cos(a);
 244        for (let r = 300; r < 1400; r += 50) {
 245          const px = x + c * r, pz = z + s * r;
 246          if (T.baseHeight(px, pz) > need) continue;
 247          // deep water from here out: stand off a little further
 248          const d = r + 260;
 249          if (d < bd && T.baseHeight(x + c * d, z + s * d) < need) { bd = d; best = { x: x + c * d, z: z + s * d }; }
 250          break;
 251        }
 252      }
 253      return best;
 254    }
```

- **[DEAD]** The planner passes no squads for the old ship-borne LCMs, so `_launchCraft` has nobody to carry on this path.

## 18.3 Course

`src/naval/naval-ai.js:256-535`

```js
 256    /** Infantry squads to embark: fresh ones near home first; never special forces, garrisons, or the player's. */
 257    _landingSquads(team, n) {
 258      const g = this.game, base = BASES.find((b) => b.team === team) || BASES[team];
 259      const out = [];
 260      for (const q of (g.fieldOps && g.fieldOps.squads) || []) {
 261        if (q.team !== team || q.alive < 3 || q.vehicle >= 0 || (q.sf !== undefined && q.sf >= 0) || q.navalRaid || q.navalLanding || q.garrison >= 0) continue;
 262        if (q.kind !== undefined && q.kind !== 0) continue;
 263        let player = false;
 264        for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.isPlayer) player = true; }
 265        if (player) continue;
 266        out.push({ q, d: Math.hypot(q.cx - base.x, q.cz - base.z) });
 267      }
 268      out.sort((a, b) => a.d - b.d);
 269      return out.slice(0, n).map((o) => o.q);
 270    }
 271
 272    /** @returns {boolean} the operation is over */
 273    _opStep(op) {
 274      const g = this.game, s = op.ship, sys = this.sys;
 275      if (!s.alive || s.abandon) { op.why = 'ship lost'; return true; }
 276      if (op.phase === 'rendezvous') {
 277        // Movement by way of the rendezvous: she holds off her harbour (out of the berth: room in her dock) until the
 278        // landing craft are in her well deck, the rest given up after a while
 279        const C = g.craftOps;
 280        const coming = (op.lcs || []).filter((c) => c.alive && c.task && (c.task.amph === s) && c.task.phase !== 'stowed');
 281        const stowed = C ? C.stowed(s).length : 0;
 282        if (!coming.length || this.time - op.t0 > 1100) {
 283          if (!stowed && !op.squads.length) { op.why = 'no landing craft reached her'; return true; }
 284          this._milestone(op.team, 'Rehearsal', `${stowed} landing craft in ${s.def.name}'s well deck, roll calls in, comms checked`);
 285          this._milestone(op.team, 'Movement', `${s.def.name} leaves the rendezvous for the objective area off ${op.tgt.name}`);
 286          op.phase = 'transit'; op.t0 = this.time; sys.goTo(s, op.tgt.sx, op.tgt.sz, 0.9);
 287          if (op.escort) { const dx = op.tgt.sx - s.pos.x, dz = op.tgt.sz - s.pos.z, d = Math.hypot(dx, dz) || 1; sys.goTo(op.escort, op.tgt.sx + dz / d * 260, op.tgt.sz - dx / d * 260, 0.95); }
 288        }
 289        return false;
 290      }
 291      if (op.phase === 'embark') {
 292        if (!op.air && op.tryAir) { if (this.time - op.t0 < 150) this._airEmbark(op); if (!op.air && this.time - op.t0 < 150) return false; }
 293        const air = op.air && this._airAboard(op);
 294        if ((s.dockBusy || air === false) && this.time - op.t0 < 420) return false;
 295        op.phase = 'transit'; op.t0 = this.time; sys.goTo(s, op.tgt.sx, op.tgt.sz, 0.9);
 296        return false;
 297      }
 298      if (op.phase === 'transit') {
 299        const d = Math.hypot(op.tgt.sx - s.pos.x, op.tgt.sz - s.pos.z);
 300        if (d < Math.max(160, s.def.L * 0.8) && Math.abs(s.speed) < 2.5) { op.phase = 'launch'; op.tl = this.time; sys.hold(s); }
 301        else {
 302          // (out of harbour first, often away from the target: given up only once she stops closing it)
 303          if (!(d > (op.bestD ?? 1e9) - 40)) { op.bestD = d; op.tp = this.time; }
 304          if (this.time - (op.tp ?? op.t0) > 600 || this.time - op.t0 > 2400) { op.why = 'transit too long'; return true; }
 305        }
 306        // the target was taken meanwhile
 307        if (op.tgt.flag && op.tgt.flag.owner === op.team) { op.why = 'objective already ours'; return true; }
 308        return false;
 309      }
 310      if (op.phase === 'launch') {
 311        if (!op.launched) {
 312          op.launched = true;
 313          op.squads.forEach((q, k) => this._launchCraft(op, q, k));
 314          // the real landing craft in her well deck: away all boats, each on its run to the beach
 315          const C = g.craftOps;
 316          if (C && C.stowed(s).length) {
 317            const B = op.tgt.beach || C.beach(op.tgt.ax, op.tgt.az);
 318            const obj = op.tgt.obj || { x: op.tgt.ax, z: op.tgt.az, flag: op.tgt.flag, name: op.tgt.name };
 319            if (B) { const n = C.launchBay(s, B, obj); this._milestone(op.team, 'Action', `${n} landing craft away from ${s.def.name} for ${op.tgt.name}`); }
 320          }
 321          // and a helicopter-borne wave: the squad flown out to her deck goes in by her own transport helicopter (it
 322          // walks over to it on the deck), or in a third landing craft if she has none crewed; without one embarked,
 323          // a free transport from ashore flies a squad in
 324          const orch = g.ai && g.ai.orchestrator;
 325          const third = op.air ? null : this._landingSquads(op.team, 1)[0];
 326          if (op.air) {
 327            const q = op.air.q, own = orch && orch.idleTransport ? orch.idleTransport(op.team, false, s) : -1;
 328            for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.pinned && !u.lcm) { u.pinned = false; u.ncuAct = 0; } }
 329            if (own >= 0 && orch.requestInsertion(own, q, op.tgt.ax, op.tgt.az, Insert.LAND, g.time)) { this.stats.airInserts++; this.stats.shipHeliInserts++; }
 330            else this._launchCraft(op, q, 2);
 331          } else if (orch && orch.idleTransport && third) {
 332            const heli = orch.idleTransport(op.team);
 333            if (heli >= 0 && orch.requestInsertion(heli, third, op.tgt.ax, op.tgt.az, Insert.LAND, g.time)) this.stats.airInserts++;
 334          }
 335          g.bus.emit('ship:landing', s, op.tgt);
 336          if (g.player && g.player.team === op.team) g.bus.emit('notice', `${s.def.name.toUpperCase()}: LANDING CRAFT AWAY — ${op.tgt.name}`);
 337        }
 338        const C = g.craftOps, real = C ? C.busy(op.team, 'lift').some((c) => c.task.phase === 'run' || c.task.phase === 'unload') : false;
 339        if ((!this.craft.some((c) => c.op === op) && !real) || this.time - op.tl > 360) { op.phase = 'support'; op.ts = this.time; }
 340        return false;
 341      }
 342      if (op.phase === 'support') return this.time - op.ts > 120;
 343      return true;
 344    }
 345
 346    /** Sends a transport helicopter with a squad to the amphibious ship's spare helicopter spot. */
 347    _airEmbark(op) {
 348      const g = this.game, s = op.ship, orch = g.ai && g.ai.orchestrator;
 349      const pads = s.def.pads || [];
 350      if (!orch || !orch.idleTransport || !pads.length) return false;
 351      const q = this._landingSquads(op.team, 1)[0];
 352      // her own transport helicopter first (it lifts off her deck, picks the squad up ashore and brings it back to her
 353      // other spot), else a free one from ashore
 354      let heli = q ? orch.idleTransport(op.team, false, s) : -1;
 355      if (heli < 0 && q) heli = orch.idleTransport(op.team, true);
 356      if (heli < 0) return false;
 357      const pad = pads[pads.length > 1 ? 1 : 0];
 358      s.toWorld(pad.x, 0, pad.z, _v);
 359      if (!orch.requestInsertion(heli, q, _v.x, _v.z, Insert.LAND, g.time)) return false;
 360      q.navalLanding = op;
 361      op.air = { q, heli, t0: this.time };
 362      this.stats.airEmbarks++;
 363      return true;
 364    }
 365
 366    /**
 367     * The air-embarked squad: those set down on her deck stay there (stood by on the flight deck, carried with her).
 368     * @returns {boolean} the squad is aboard (or the lift is over: nobody more is coming)
 369     */
 370    _airAboard(op) {
 371      const g = this.game, s = op.ship, A = op.air, q = A.q, orch = g.ai && g.ai.orchestrator;
 372      let alive = 0, aboard = 0;
 373      for (let i = 0; i < q.count; i++) {
 374        const u = g.soldiers[q.members[i]];
 375        if (!u || !u.alive) continue;
 376        alive++;
 377        if (u.vehicle || u.ship !== s) continue;
 378        aboard++;
 379        if (!u.pinned) { u.pinned = true; u.ncuAct = 0; u.navalShip = s; }
 380      }
 381      if (aboard && !A.landed) { A.landed = true; this.stats.airEmbarked++; }
 382      const flying = orch && orch.insertionPending && orch.insertionPending(A.heli, q.id);
 383      return alive > 0 && aboard >= alive * 0.7 || (!flying && this.time - A.t0 > 60);
 384    }
 385
 386    _opEnd(op) {
 387      const sys = this.sys, g = this.game;
 388      for (const sh of [op.ship, op.escort]) {
 389        if (!sh) continue;
 390        sh.op = null; sh.task = 'home';
 391        if (sh.alive) this._home(sh, 0.7);
 392      }
 393      for (const q of op.squads) if (q.navalLanding === op) q.navalLanding = null;
 394      if (op.air) {
 395        const q = op.air.q;
 396        if (q.navalLanding === op) q.navalLanding = null;
 397        for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.pinned && !u.lcm) { u.pinned = false; u.ncuAct = 0; } }
 398      }
 399      this.ops[op.team] = null;
 400      const cmd = g.ai && g.ai.commanders && g.ai.commanders[op.team];
 401      if (cmd && cmd.note) cmd.note(`amphibious assault on ${op.tgt.name} over: ${op.why || 'landing force ashore'}`);
 402    }
 403
 404    // ------------------------------------------------------------------------------------------------ landing craft
 405
 406    _launchCraft(op, q, k) {
 407      const g = this.game, s = op.ship, wd = s.def.wellDeck;
 408      const lz = wd ? wd.z0 - 6 : -s.def.L / 2 - 8;
 409      s.toWorld((k ? 1 : -1) * 4, 0, lz - k * 4, _v);
 410      const crew = [];
 411      for (let i = 0; i < q.count && crew.length < 14; i++) {
 412        const u = g.soldiers[q.members[i]];
 413        if (!u || !u.alive || u.downed || u.vehicle || u.isPlayer) continue;
 414        u.pinned = true; u.lcm = true; u.ncuAct = NCU_ACT.SIT;
 415        crew.push(u);
 416      }
 417      if (!crew.length) return;
 418      const c = { team: op.team, op, q, pos: _v.clone(), yaw: s.yaw + Math.PI, speed: 0, crew, mesh: null, tx: op.tgt.bx + (k ? 1 : -1) * 18, tz: op.tgt.bz, t: 0, beached: false };
 419      c.pos.y = CONFIG.world.waterLevel;
 420      if (!this._geo) this._geo = lcmGeo();
 421      c.mesh = new THREE.Mesh(this._geo, this.sys.material);
 422      c.mesh.castShadow = true;
 423      g.render.scene.add(c.mesh);
 424      this.craft.push(c);
 425      this.stats.landed++;
 426      q.held = `amphibious landing: ${op.tgt.name}`;
 427      q.order = Order.HOLD; q.destX = op.tgt.ax; q.destZ = op.tgt.az; q.destR = 12;
 428    }
 429
 430    _craftStep(dt) {
 431      const g = this.game, T = g.map.terrain, wl = CONFIG.world.waterLevel;
 432      for (let k = this.craft.length - 1; k >= 0; k--) {
 433        const c = this.craft[k];
 434        c.t += dt;
 435        if (c.beached) { if (this._craftHome(c, dt)) this._removeCraft(c, k); continue; }
 436        if (!c.crew.some((u) => u.alive)) { this._removeCraft(c, k); continue; }
 437        // clear of the ship's stern first, then straight for the beach; she grounds and drops her ramp
 438        const away = c.t < 12;
 439        const want = away ? c.yaw : Math.atan2(c.tx - c.pos.x, c.tz - c.pos.z);
 440        let err = want - c.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
 441        c.yaw += Math.max(-0.22 * dt, Math.min(0.22 * dt, err));
 442        c.speed = Math.min(7, c.speed + dt * 0.5);
 443        c.pos.x += Math.sin(c.yaw) * c.speed * dt; c.pos.z += Math.cos(c.yaw) * c.speed * dt;
 444        c.pos.y = wl + (g.water ? g.water.height(c.pos.x, c.pos.z) : 0) * 0.8 - 0.2;
 445        if (g.water && c.speed > 1) g.water.splat(c.pos.x - Math.sin(c.yaw) * 10, c.pos.z - Math.cos(c.yaw) * 10, 3, 0.7);
 446        const ahead = T.baseHeight(c.pos.x + Math.sin(c.yaw) * 12, c.pos.z + Math.cos(c.yaw) * 12);
 447        if (!away && (ahead > wl - 0.7 || c.t > 400)) { this._beach(c); c.beached = true; c.bt = 0; c.speed = 0; continue; }
 448        c.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
 449        c.mesh.rotation.set(0, c.yaw, 0);
 450      }
 451    }
 452
 453    /** Ramp down on the sand a while, then back off, come about and run home into her well deck. True when recovered. */
 454    _craftHome(c, dt) {
 455      const g = this.game, wl = CONFIG.world.waterLevel, s = c.op && c.op.ship;
 456      c.bt += dt;
 457      if (c.bt < 22) c.speed = 0;
 458      else if (c.bt < 36) c.speed = Math.max(-2.5, c.speed - dt * 0.6);
 459      else {
 460        if (!s || !s.alive || c.bt > 420) return true;
 461        const sx = s.pos.x - Math.sin(s.yaw) * (s.def.L * 0.5), sz = s.pos.z - Math.cos(s.yaw) * (s.def.L * 0.5);
 462        const d = Math.hypot(sx - c.pos.x, sz - c.pos.z);
 463        if (d < 25) return true;
 464        let err = Math.atan2(sx - c.pos.x, sz - c.pos.z) - c.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
 465        c.yaw += Math.max(-0.2 * dt, Math.min(0.2 * dt, err));
 466        c.speed = Math.min(Math.abs(err) > 1 ? 3 : 7, c.speed + dt * 0.5);
 467      }
 468      c.pos.x += Math.sin(c.yaw) * c.speed * dt; c.pos.z += Math.cos(c.yaw) * c.speed * dt;
 469      c.pos.y = wl + (g.water ? g.water.height(c.pos.x, c.pos.z) : 0) * 0.8 - 0.2;
 470      if (g.water && Math.abs(c.speed) > 1) g.water.splat(c.pos.x - Math.sin(c.yaw) * 10, c.pos.z - Math.cos(c.yaw) * 10, 3, 0.7);
 471      c.mesh.position.set(c.pos.x, c.pos.y, c.pos.z);
 472      c.mesh.rotation.set(0, c.yaw, 0);
 473      return false;
 474    }
 475
 476    /** Per frame after the ships moved: the troops aboard the landing craft, in rows. */
 477    place() {
 478      for (const c of this.craft) {
 479        const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
 480        c.crew.forEach((u, i) => {
 481          if (!u.alive || !u.pinned) return;
 482          const row = Math.floor(i / 3), side = (i % 3 - 1) * 1.6, lz = 5 - row * 1.5;
 483          u.pos.set(c.pos.x + side * cs + lz * sn, c.pos.y + 1.0, c.pos.z - side * sn + lz * cs);
 484          u.yaw = c.yaw; u.ncuAct = NCU_ACT.SIT;
 485        });
 486      }
 487    }
 488
 489    /** Ramp down: the squad storms ashore at its objective. */
 490    _beach(c) {
 491      const g = this.game, T = g.map.terrain, q = c.q;
 492      let n = 0;
 493      for (const u of c.crew) {
 494        u.lcm = false;
 495        if (!u.alive) continue;
 496        const x = c.pos.x + Math.sin(c.yaw) * (14 + (n % 4) * 1.5) + Math.cos(c.yaw) * ((n % 4) - 1.5) * 1.4;
 497        const z = c.pos.z + Math.cos(c.yaw) * (14 + Math.floor(n / 4) * 1.5) - Math.sin(c.yaw) * ((n % 4) - 1.5) * 1.4;
 498        u.pos.set(x, Math.max(T.height(x, z), CONFIG.world.waterLevel), z);
 499        u.pinned = false; u.ncuAct = 0; n++;
 500      }
 501      this.stats.ashore += n;
 502      const tg = c.op.tgt;
 503      q.held = ''; q.navalLanding = null;
 504      q.order = Order.ATTACK; q.destX = tg.ax; q.destZ = tg.az; q.destR = 12; q.planTime = -100; q.posture = Posture.ASSAULT;
 505      if (tg.flag) { q.objective = tg.flag; q.capFlag = tg.flag.id; }
 506      if (g.player && g.player.team !== c.team) {
 507        const pd = Math.hypot(g.player.pos.x - c.pos.x, g.player.pos.z - c.pos.z);
 508        if (pd < 900 || tg.base) g.bus.emit('notice', `ENEMY LANDING AT ${tg.name}`);
 509      }
 510      if (g.radioLog && g.radioLog.push) g.radioLog.push(3, c.team, 'Landing force', `Ashore at ${tg.name}. Moving on the objective.`, false);
 511    }
 512
 513    _removeCraft(c, k) {
 514      for (const u of c.crew) if (u.lcm) { u.lcm = false; if (u.pinned) { u.pinned = false; u.ncuAct = 0; } }
 515      this.game.render.scene.remove(c.mesh);
 516      this.craft.splice(k, 1);
 517    }
 518
 519    summary() {
 520      return { ...this.stats, ops: this.ops.map((o) => o && { ship: o.ship.def.name, tgt: o.tgt.name, phase: o.phase }), craft: this.craft.length, tasks: this.sys.list.map((s) => `${s.def.key}:${s.task}`) };
 521    }
 522  }
 523
 524  /** LCM: an open well with high sides, a bow ramp and a wheelhouse aft (local +z bow). */
 525  function lcmGeo() {
 526    const hull = 0x5d6660, deck = 0x4a4f4b, dark = 0x2b2f30;
 527    const parts = [
 528      box(6.4, 1.2, 21, 0, 0.1, 0, hull),
 529      box(0.35, 1.6, 17.5, 3.0, 1.5, -1.0, hull), box(0.35, 1.6, 17.5, -3.0, 1.5, -1.0, hull),
 530      box(5.65, 0.08, 16.5, 0, 0.74, -0.6, deck),
 531      box(5.6, 1.9, 0.3, 0, 1.6, 7.95, dark, -0.12),
 532      box(6.4, 1.6, 3.2, 0, 1.5, -9.0, hull), box(2.4, 1.6, 2.2, 1.2, 3.1, -9.1, hull), box(2.2, 0.5, 0.06, 1.2, 3.4, -7.98, 0x8fb0c0),
 533    ];
 534    return merge(parts.map((x) => { x.computeVertexNormals(); return x; }), 0, false);
 535  }
```

| Phase | Limit |
|---|---|
| `rendezvous` | 1100 s for the landing craft to come aboard |
| `transit` | given up after 600 s without getting 40 closer, or 2400 s |
| `launch` | 360 s |
| `support` | 120 s |

A third squad may still be flown in at launch if a transport helicopter is idle.


---

# 19. Enum-less jobs: infantry

## 19.1 Feint: fix in front, go round

`src/ai/emergent.ts:113-124`

```ts
 113  /**
 114   * Tier 1 — peek & feint. A frontal push against an enemy holding an angle (in cover, watching our approach) is
 115   * high-casualty: its Q3 falls with the enemy's protection and our exposure. Element A suppressing draws the
 116   * enemy's aim cones onto itself, which raises element B's Q4 for a flank on the blind side — so FLANK wins over
 117   * ASSAULT whenever the flank route exists, with no bait state anywhere.
 118   * @returns [frontal Q3 benefit, flank Q4 outcome]
 119   */
 120  export function feintAnswers(enemyProtection: number, ourExposure: number, ratio: number, flankRoute: boolean, suppressing: number, out: Float32Array): Float32Array {
 121    out[0] = Math.max(0, Math.min(1, ratio / 3 - enemyProtection * 0.6 - ourExposure * 0.4 + 0.3));
 122    out[1] = flankRoute ? Math.min(1, 0.35 + 0.25 * suppressing + 0.4 * enemyProtection) : 0.1;
 123    return out;
 124  }
```

`src/systems/field-ops.js:813-855`

```js
 813    /** Tier 1 peek & feint: frontal push vs flank on an enemy holding an angle (posture through Q1–Q6). */
 814    _feint(q, time) {
 815      const g = this.game;
 816      if (q.alive < 4 || q.posture === Posture.FLANK || time < (q.feintT || 0)) return;
 817      // An enemy we know of, holding still in cover within 30–160 m.
 818      let best = -1, bd = 160;
 819      for (let i = 0; i < q.cTarget.length; i++) {
 820        if (q.cTarget[i] < 0 || time - q.cT[i] > 6) continue;
 821        const d = Math.hypot(q.cX[i] - q.cx, q.cZ[i] - q.cz);
 822        if (d > 30 && d < bd) { bd = d; best = i; }
 823      }
 824      if (best < 0) return;
 825      q.feintT = time + 8;
 826      const e = g.ai.engine.entity(q.cTarget[best]);
 827      if (!e || e.kind !== 'soldier' || !e.alive || e.speed > 1) return;
 828      const prot = g.ai.urban ? Math.min(1, g.ai.urban.caution(e.team, e.pos.x, e.pos.z, -1e9) + (e.stance > 0 ? 0.35 : 0)) : 0.4;
 829      const ours = q.alive, theirs = Math.max(1, g.ai.board.strengthNear(q.team, e.pos.x, e.pos.z, 40, time));
 830      // Flank route: a point 60° off the line to the enemy that is walkable.
 831      const yaw = Math.atan2(e.pos.x - q.cx, e.pos.z - q.cz), side = (q.id & 1) ? 1 : -1;
 832      const fx = e.pos.x - Math.sin(yaw + side * 1.1) * 45, fz = e.pos.z - Math.cos(yaw + side * 1.1) * 45;
 833      const route = !g.nav.blocked(fx, fz);
 834      let suppressing = 0;
 835      for (let i = 0; i < q.count; i++) if (this.st.action[q.members[i]] === 3) suppressing++;
 836      const A = feintAnswers(prot, q.suppressionAvg > 0.3 ? 0.8 : 0.4, ours / theirs, route, Math.min(1, suppressing / 2), this.A2);
 837      const D = this.D.begin(q.id, time, 0.5, q.suppressionAvg);
 838      D.propose(0, A[0]); D.propose(1, A[1] + 0.05);
 839      for (let op = D.next(); op >= 0; op = D.next()) {
 840        if (op === 0 && D.check(true, true, A[0], true, true) === 0) { D.choose(0); this.stats.feintDeclined++; return; }
 841        if (op === 1 && D.check(true, A[0] < 0.55, A[1] > 0.5 ? 1 : A[1], route, q.alive >= 4) === 0) {
 842          D.choose(1);
 843          // Element A (the team without the shock troops / breachers) suppresses to draw the enemy's aim; element B
 844          // flanks the blind side.
 845          let shock0 = 0, shock1 = 0;
 846          for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && (s.role === Role.SHOCK || s.role === Role.BREACHER)) { if (this.st.fireteam[s.id]) shock1++; else shock0++; } }
 847          q.posture = Posture.FLANK; q.postureTime = time; q.flankTeam = shock0 > shock1 ? 0 : 1; q.flankX = fx; q.flankZ = fz; q.flankUntil = time + 25;
 848          q.decisionWhy = `feint: frontal ✗benefit (${A[0].toFixed(2)}) → flank ✓ (outcome ${A[1].toFixed(2)})`;
 849          this.stats.feints++;
 850          if (this.stats.feints <= 40) this.note(`squad ${q.id} peek & feint: element A suppresses ${teamDisplayName(e.team)} rifleman holding an angle at ${bd.toFixed(0)} m, element B (team ${q.flankTeam}) flanks — frontal Q3 ${A[0].toFixed(2)}, flank Q4 ${A[1].toFixed(2)}`);
 851          return;
 852        }
 853      }
 854      D.none();
 855    }
```

| Rule | Value |
|---|---|
| Asked | every 8 s, squad of 4 or more, not already flanking |
| Enemy | nearest contact 30 to 160 away, 6 s old at most, a soldier, hardly moving |
| Our exposure | 0.8 above 0.3 suppression, else 0.4 |
| Way round | 45 from the enemy at ± 1.1 rad, side by squad number, must be open ground |
| Result | posture FLANK, one fire team goes, 25 s |

How the squad flanks, and when it stops:

`src/ai/squad-convoy.ts:552-590`

```ts
 552      else if (contacts > 0 && dismounted >= 3) {
 553        const d = Math.hypot(_c2[0] - q.cx, _c2[1] - q.cz);
 554        // Squads on a mission meet blocking contact with fire and movement toward the objective; they only
 555        // swing out to flank when pinned (heavy suppression) and not more than once every 45 s.
 556        const mission = q.order === Order.ATTACK || q.order === Order.MOVE;
 557        const pinned = q.suppressionAvg > 0.5 && time - q.flankUntil > 45;
 558        if (prev === Posture.FLANK && time < q.flankUntil) { /* keep flanking */ }
 559        else if (dismounted >= 4 && (mission ? pinned : (contacts >= 2 || (prev === Posture.BOUND && time - q.postureTime > 14))) && d > 30 && d < 200) {
 560          this.planFlank(q, _c2[0], _c2[1], time);
 561          q.posture = Posture.FLANK;
 562        } else if (d < 220) q.posture = Posture.BOUND;
 563        else q.posture = Posture.ASSAULT;
 564      } else if (dismounted > 0 && this.spread(q) > 60) q.posture = Posture.REGROUP;
 565      else q.posture = q.defensive && q.objective && q.objective.owner === q.team ? Posture.DEFEND : Posture.ASSAULT;
 566      if (q.posture !== prev) {
 567        q.postureTime = time;
 568        if (q.posture === Posture.BOUND) { q.boundTeam = 0; q.boundUntil = time + 7; this.clearArrived(q); }
 569      }
 570      // Bounding overwatch: swap the moving fire team once it has reached cover (or timed out).
 571      if (q.posture === Posture.BOUND) {
 572        let movers = 0, arrived = 0;
 573        for (let i = 0; i < q.count; i++) {
 574          const s = soldiers[q.members[i]];
 575          if (!s.alive || s.vehicle || this.st.fireteam[s.id] !== q.boundTeam) continue;
 576          movers++; if (this.st.arrived[s.id]) arrived++;
 577        }
 578        if (time > q.boundUntil || (movers > 0 && arrived >= movers)) {
 579          q.boundTeam = 1 - q.boundTeam; q.boundUntil = time + 7; this.clearArrived(q);
 580        }
 581      }
 582      if (q.posture === Posture.FLANK) {
 583        let fl = 0, there = 0;
 584        for (let i = 0; i < q.count; i++) {
 585          const s = soldiers[q.members[i]];
 586          if (!s.alive || s.vehicle || this.st.fireteam[s.id] !== q.flankTeam) continue;
 587          fl++; if ((s.pos.x - q.flankX) ** 2 + (s.pos.z - q.flankZ) ** 2 < 100) there++;
 588        }
 589        if (fl === 0 || there * 2 >= fl || time > q.flankUntil) { q.posture = Posture.BOUND; q.postureTime = time; q.boundTeam = q.flankTeam; q.boundUntil = time + 7; }
 590      }
```

- **[GAP]** Feint: no man feigns anything; element A gets no order to show itself. The "feint" is the raised chance of a flank when part of the squad is already firing.

## 19.2 Flag bait: ambush instead of capture

`src/ai/emergent.ts:137-152`

```ts
 137  /**
 138   * Tier 3 — strategic flag baiting. At a lightly held flag the squad weighs CAPTURE_RING against AMBUSH_PERIMETER:
 139   * predicted enemy QRF arriving (ETA from observations + predicted paths) before the capture completes, in the open,
 140   * makes the ring a wipe risk (Q3) and the ambush's outcome (Q4) good; capture afterwards, unopposed.
 141   * @param qrfEta seconds until the predicted QRF reaches the flag (Infinity: none)
 142   * @param captureT seconds the capture would take from here
 143   * @param openness 0..1 how exposed the capture ring is
 144   * @param qrfStrength predicted QRF strength relative to the squad (1 = equal)
 145   * @returns [ring Q3, ambush Q4]
 146   */
 147  export function flagBaitAnswers(qrfEta: number, captureT: number, openness: number, qrfStrength: number, coverNear: boolean, out: Float32Array): Float32Array {
 148    const caught = qrfEta < captureT ? 1 : qrfEta < captureT * 1.4 ? 0.5 : 0;
 149    out[0] = Math.max(0, 1 - caught * (0.4 + 0.5 * openness) * Math.min(1.5, qrfStrength));
 150    out[1] = caught > 0 && coverNear ? Math.min(1, 0.5 + 0.3 * caught + 0.2 * (1 - Math.min(1, qrfStrength / 2))) : 0.1;
 151    return out;
 152  }
```

`src/ai/emergent.ts:154-161`

```ts
 154  /** ETA (s) of an observed enemy group moving at (vx, vz) from (x, z) toward a point, or Infinity if not heading there. */
 155  export function etaTo(x: number, z: number, vx: number, vz: number, tx: number, tz: number): number {
 156    const dx = tx - x, dz = tz - z, d = Math.hypot(dx, dz), sp = Math.hypot(vx, vz);
 157    // (an enemy holding still is the defender, not a QRF on its way)
 158    if (sp < 0.6) return Infinity;
 159    const cos = (vx * dx + vz * dz) / (sp * (d || 1));
 160    return cos > 0.6 ? d / (sp * cos) : Infinity;
 161  }
```

`src/systems/field-ops.js:857-915`

```js
 857    /** Tier 3 strategic flag baiting: CAPTURE_RING vs AMBUSH_PERIMETER against a predicted QRF. */
 858    _flagBait(q, time) {
 859      const g = this.game, f = q.objective;
 860      const b = this.bait[q.id];
 861      if (b) {
 862        // Sprung: the QRF walked into the crossfire (enemy at the flag or close to us) or timed out → take the flag.
 863        let near = 0;
 864        const B = g.ai.board, enemy = q.team;
 865        B.each(enemy, time, 8, (i) => { if (Math.hypot(B.x[i] - b.fx, B.z[i] - b.fz) < 45) near += B.estimatedCount(i); });
 866        if (near > 0 && !b.sprung) { b.sprung = true; this.stats.baitSprung++; this.note(`squad ${q.id} springs the ambush at ${b.name}: ${near} enemies walked into the crossfire`); q.holdFireUntil = 0; }
 867        if (time > b.until || (b.sprung && near === 0 && time > b.sprungT + 6) || !f || f.owner === q.team) {
 868          this.bait[q.id] = null; q.held = ''; q.holdFireUntil = 0;
 869          if (f && f.owner !== q.team) { q.order = Order.ATTACK; q.destX = f.x; q.destZ = f.z; q.destR = 12; q.planTime = -100; }
 870          this.note(`squad ${q.id} ends the ambush at ${b.name} → ${f && f.owner !== q.team ? 'captures the flag' : 'flag already ours'}`);
 871        } else if (b.sprung && !b.sprungT) b.sprungT = time;
 872        return;
 873      }
 874      if (!f || f.owner === q.team || f.base || q.alive < 3 || q.held || time < (q.baitT || 0)) return;
 875      const d = Math.hypot(f.x - q.cx, f.z - q.cz);
 876      if (d > 110) return;
 877      q.baitT = time + 6;
 878      // Light hold: few enemies known at the flag.
 879      const B = g.ai.board;
 880      // Lightly held: few defenders known at the flag (stationary records; a group on the move is a QRF, not a garrison).
 881      let held = 0;
 882      B.each(q.team, time, 20, (i) => { if (Math.hypot(B.vx[i], B.vz[i]) < 0.6 && Math.hypot(B.x[i] - f.x, B.z[i] - f.z) < 50) held += B.estimatedCount(i); });
 883      if (held > 2) return;
 884      // Predicted QRF: observed enemy groups heading for the flag; ETA from their velocity.
 885      let eta = Infinity, str = 0;
 886      B.each(q.team, time, 15, (i) => {
 887        const e = etaTo(B.x[i], B.z[i], B.vx[i], B.vz[i], f.x, f.z);
 888        if (e < 60) { eta = Math.min(eta, e); str += B.estimatedCount(i) * (B.cat[i] >= 2 ? 3 : 1); }
 889      });
 890      const rate = Math.max(0.2, f.capRate || 0.9), captureT = (1 + Math.abs(f.v)) / ((2.2 / CONFIG.match.captureTime) * rate);
 891      const open = g.ai.urban ? 1 - Math.min(1, g.ai.urban.caution(q.team, f.x, f.z, -1e9)) : 0.6;
 892      // Cover outside the ring, on our side of the flag, off the QRF's approach.
 893      const yaw = Math.atan2(q.cx - f.x, q.cz - f.z);
 894      const ax = f.x + Math.sin(yaw) * 38, az = f.z + Math.cos(yaw) * 38;
 895      const coverNear = g.ai.cover.grid.query(ax, az, 18, new Int32Array(64)) > 0;
 896      const A = flagBaitAnswers(eta, captureT, open, str / Math.max(1, q.alive), coverNear, this.A2);
 897      if (eta === Infinity) return;
 898      const D = this.D.begin(q.id + 700, time, 0.5, q.suppressionAvg);
 899      D.propose(0, A[0]); D.propose(1, A[1]);
 900      for (let op = D.next(); op >= 0; op = D.next()) {
 901        if (op === 0 && D.check(true, true, A[0], true, true) === 0) { D.choose(0); this.stats.baitDeclined++; return; }
 902        if (op === 1 && D.check(eta < Infinity, A[0] < 0.5, A[1], coverNear, q.alive >= 3) === 0) {
 903          D.choose(1);
 904          this.bait[q.id] = { fx: f.x, fz: f.z, name: f.name, until: time + Math.max(25, eta + 25), sprung: false, sprungT: 0 };
 905          q.held = `ambush perimeter at ${f.name}`;
 906          q.order = Order.HOLD; q.destX = ax; q.destZ = az; q.destR = 10; q.threatYaw = Math.atan2(f.x - ax, f.z - az); q.planTime = -100;
 907          q.holdFireUntil = time + Math.max(25, eta + 25);
 908          q.decisionWhy = `flag bait: ring ✗benefit (${A[0].toFixed(2)}, QRF ETA ${eta.toFixed(0)} s < capture ${captureT.toFixed(0)} s) → ambush ✓`;
 909          this.stats.baits++;
 910          this.note(`squad ${q.id} leaves ${f.name} uncaptured: predicted QRF (${str.toFixed(0)} strength) ETA ${eta.toFixed(0)} s vs ${captureT.toFixed(0)} s capture in the open → silent ambush perimeter 38 m out`);
 911          return;
 912        }
 913      }
 914      D.none();
 915    }
```

| Rule | Value |
|---|---|
| Asked | every 6 s, 3 or more men, hostile flag within 110, at most 2 defenders |
| Relief | enemies on the move toward the flag, 60 s away at most; vehicles count three times |
| Ambush | 38 on our side of the flag, cover within 18 |
| Hold | HOLD radius 10; fire held max(25, ETA + 25) s |
| Sprung | an enemy within 45 |
| After | attack on the flag |

- **[GAP]** Flag bait does not ask whether the squad is on an operation. If it is, the commander overwrites the HOLD at the next think (§6.1) and only the held fire is left.

## 19.3 Breach response: enemy in our rear

`src/ai/commander.ts:1759-1813`

```ts
1759    /**
1760     * Rear-area breach (frontline grid: enemy observed inside our otherwise secure rear). Anti-overreaction
1761     * guardrail: a lone infiltrator or a scout gets a local answer — the single nearest free squad goes to hunt it —
1762     * and nothing is pulled off the front. Only a real breach escalates to a SEAL_BREACH QRF (up to three free
1763     * squads): an estimated six or more, an enemy vehicle, or one of our rear flags actually being neutralised.
1764     */
1765    private sealBreach(time: number): void {
1766      const F = (this.game as any).ai && (this.game as any).ai.frontline;
1767      if (!F) return;
1768      const t = this.team, cell = F.worstBreach.cell[t];
1769      const flags = this.game.capture.flags;
1770      // A rear flag of ours being neutralised (not a frontline one): the enemy is taking ground behind our line.
1771      let rearFlag = -1;
1772      for (let f = 0; f < this.F; f++) {
1773        const fl = flags[f];
1774        if (fl.base || fl.owner !== t || fl.contestedBy !== this.enemy) continue;
1775        const z = F.zoneAt(t, fl.x, fl.z);
1776        if (z === 1 || z === 3) { rearFlag = f; break; }
1777      }
1778      if (cell < 0 && rearFlag < 0) { this.breachSquads.length = 0; return; }
1779      const x = rearFlag >= 0 ? flags[rearFlag].x : F.cx(cell), z = rearFlag >= 0 ? flags[rearFlag].z : F.cz(cell);
1780      const strength = cell >= 0 ? F.worstBreach.strength[t] : 0, veh = cell >= 0 && F.worstBreach.vehicles[t] > 0;
1781      const escalate = strength >= 6 || veh || rearFlag >= 0;
1782      const want = escalate ? 3 : 1;
1783      // Squads already on it (still alive, still free of other tasks): keep them.
1784      const sq = this.squads.squads;
1785      this.breachSquads = this.breachSquads.filter((id) => { const q = sq[id]; return q && q.alive >= 2 && q.opId < 0 && q.garrison < 0; });
1786      if (this.breachSquads.length >= want) {
1787        for (const id of this.breachSquads) this.setOrder(sq[id], Order.ATTACK, x, z, 45, 0);
1788        return;
1789      }
1790      if (!escalate && time - this.breachT < 20) return;
1791      let added = 0;
1792      while (this.breachSquads.length < want) {
1793        let best = -1, bd = (escalate ? 700 : 500) ** 2;
1794        for (let i = 0; i < sq.length; i++) {
1795          const q = sq[i];
1796          if (!this.isFree(q) || this.breachSquads.includes(i) || this.inContact(q, time) || !(this.game.nav as any).sameLandmass(q.cx, q.cz, x, z)) continue;
1797          const d = (q.cx - x) ** 2 + (q.cz - z) ** 2;
1798          if (d < bd) { bd = d; best = i; }
1799        }
1800        if (best < 0) break;
1801        this.breachSquads.push(best); added++;
1802        this.setOrder(sq[best], Order.ATTACK, x, z, 45, 0);
1803      }
1804      if (!added) { if (!escalate) this.breachStats.ignoredLone++; return; }
1805      this.breachT = time;
1806      if (escalate) {
1807        this.breachStats.qrf++;
1808        this.note(`SEAL_BREACH: QRF of ${this.breachSquads.length} squad${this.breachSquads.length > 1 ? 's' : ''} to ${rearFlag >= 0 ? flags[rearFlag].name + ' (being neutralised)' : 'the rear breach'} (~${strength.toFixed(0)}${veh ? ', vehicles' : ''})`);
1809      } else {
1810        this.breachStats.local++;
1811        this.log(`rear breach (~${strength.toFixed(0)}, lone / small): one local squad hunts it; nothing pulled off the front`);
1812      }
1813    }
```

| Rule | Value |
|---|---|
| Alarm | the worst breach cell of the front line map (`ai.frontline`) |
| Large | strength ≥ 6, a vehicle, or an own rear flag under attack |
| Force | large: 3 squads within 700; small: 1 within 500 |
| Who | free squads, not in contact, same landmass |
| Order | ATTACK, radius 45, given again at each think; other tasking skips them |
| Small, nobody free | tried again after 20 s |

- It ends when the map shows no breach: the squads are simply free again.
- **[GAP]** Breach response: `stats.ignoredLone` counts a lone intruder only when no squad was found, not when one was judged harmless.

## 19.4 Breaching buildings (not in the request's list; added because it is a job without an enum)

`src/systems/field-ops.js:636-661`

```js
 636    _cqb(q, time) {
 637      const g = this.game, U = g.ai.urban;
 638      if (!U || q.alive < 2) return;
 639      const dens = U.caution(q.team, q.cx, q.cz, -1e9);
 640      let storeys = 0, ruins = false;
 641      for (const b of g.structures.near(q.cx, q.cz)) {
 642        const bd = g.map.buildings[b];
 643        if (!bd) continue;
 644        storeys = Math.max(storeys, bd.floors || 1);
 645        if (bd.state >= 2) ruins = true;
 646      }
 647      // Wall clearance: distance between building footprints across the squad's heading (sampled).
 648      const fx = Math.cos(q.heading), fz = -Math.sin(q.heading);
 649      let clear = 40;
 650      for (const side of [-1, 1]) for (let r = 2; r <= 20; r += 3) { if (g.nav.blocked(q.cx + fx * r * side, q.cz + fz * r * side)) { clear = Math.min(clear, r * 2); break; } }
 651      const k = cqbFactor(dens, storeys, ruins, clear);
 652      const was = this.cqb[q.id] > 0.5;
 653      this.cqb[q.id] = k;
 654      q.cqb = k;
 655      // Breachers work buildings in CQB geometry, and at the objective itself (a flag among buildings) whatever the
 656      // street layout: that is where an enemy holed up indoors holds the capture.
 657      const atObj = q.objective && Math.hypot(q.objective.x - q.cx, q.objective.z - q.cz) < 90;
 658      if (k > 0.5 || atObj) this._breachLane(q, time);
 659      if (k > 0.5 && !was) { this.stats.cqbSquads++; if (this.stats.cqbSquads <= 30) this.note(`squad ${q.id} enters CQB geometry (density ${dens.toFixed(2)}, ${storeys} storeys${ruins ? ', ruins' : ''}, clearance ${clear.toFixed(0)} m): stacked entry pairs, breachers lead`); }
 660      void time;
 661    }
```

`src/systems/field-ops.js:663-710`

```js
 663    /**
 664     * Multi-storey breacher lane: in CQB geometry, a building of two or more upper levels with enemies seen at it in
 665     * the last 20 s (or hosting the squad's objective) is cleared floor by floor — the squad's breacher (or a shock
 666     * trooper) takes level 1, holds it 4 s, then the next flight up, to the roof. The soldier's own Q1–Q6 weighs the
 667     * duty like any other (a firefight on the way comes first).
 668     */
 669    _breachLane(q, time) {
 670      const g = this.game, fl = g.floors, D = this.duty;
 671      if (!fl || (q.laneT || 0) > time) return;
 672      q.laneT = time + 5;
 673      let bi = -1;
 674      const obj = q.objective, host = obj && obj.hostIndex >= 0 ? obj.hostIndex : -1;
 675      const B = g.ai.board;
 676      for (const id of g.structures.near(q.cx, q.cz)) {
 677        if (fl.top(id) < 1 || !fl.ok(id, null, 1)) continue;
 678        const b = g.map.buildings[id];
 679        if ((b.x - q.cx) ** 2 + (b.z - q.cz) ** 2 > 70 * 70) continue;
 680        const rr = (Math.max(b.w, b.d) / 2 + 6) ** 2;
 681        let hot = id === host;
 682        for (let i = 0; i < q.cTarget.length && !hot; i++) if (q.cTarget[i] >= 0 && time - q.cT[i] < 20 && (q.cX[i] - b.x) ** 2 + (q.cZ[i] - b.z) ** 2 < rr) hot = true;
 683        // Or our side saw enemies at it in the last 30 s (any observer), or it overlooks the squad's objective.
 684        if (!hot && B) B.each(q.team, time, 30, (i) => { if (!hot && (B.x[i] - b.x) ** 2 + (B.z[i] - b.z) ** 2 < rr) hot = true; });
 685        if (!hot && obj && (b.x - obj.x) ** 2 + (b.z - obj.z) ** 2 < 35 * 35 && obj.owner !== q.team) hot = true;
 686        if (hot) { bi = id; break; }
 687      }
 688      if (bi < 0) return;
 689      let lead = null;
 690      for (let i = 0; i < q.count; i++) {
 691        const s = g.soldiers[q.members[i]];
 692        if (!s.alive || s.isPlayer || s.vehicle || s.pow || s.downed) continue;
 693        if (D.kind[s.id] === Duty.CLEAR_FLOOR) return; // a lane is already running
 694        if (D.active(s.id, time)) continue;
 695        if (s.role === Role.BREACHER || (!lead && s.role === Role.SHOCK)) lead = s;
 696      }
 697      if (!lead) return;
 698      // MM1 deliberate voxel breach: a defended brick / concrete building is opened through a wall of our own choosing
 699      // (charge or a supporting IFV / MBT's cannon) instead of the stack queueing in its doorway.
 700      if (this._breachWall(q, bi, time)) return;
 701      this._laneStep(lead, bi, 1, time);
 702      this.stats.breachLanes = (this.stats.breachLanes || 0) + 1;
 703      if (this.stats.breachLanes <= 20) this.note(`${this._who(lead)} leads a floor-by-floor clearance of a ${fl.top(bi)}-level building`);
 704      if (!this.dutyHandlers[Duty.CLEAR_FLOOR]) this.dutyHandlers[Duty.CLEAR_FLOOR] = (o) => {
 705        if (D.work[o] < 4) return;
 706        const s = g.soldiers[o], b = D.ref[o], k = D.k[o];
 707        this.stats.floorsCleared = (this.stats.floorsCleared || 0) + 1;
 708        if (k < fl.top(b) && fl.ok(b, s.ai, k + 1)) this._laneStep(s, b, k + 1, g.time); else D.clear(o);
 709      };
 710    }
```

`src/systems/field-ops.js:712-780`

```js
 712    /**
 713     * MM1 structural hardness & voxel breach (ai/capability.ts): a hot building of brick, concrete or HVM fence gets a
 714     * new entry blown through the wall facing the squad, away from its doors. A friendly IFV / MBT within 350 m with a
 715     * breaching gun and a line to the wall fires on it (the endgame siege mechanism); otherwise the squad's breacher,
 716     * sapper or engineer plants a charge (3 s), steps back and fires it 5 s later. Either way the hole becomes a nav
 717     * entry (buildings.js breaches) once the wall is holed. Returns true while the breach is being made.
 718     */
 719    _breachWall(q, bi, time) {
 720      const g = this.game, b = g.map.buildings[bi], D = this.duty;
 721      if (!b || b.invulnerable || b.state >= 2 || (b.breachSide && b.breachSide[q.team] > time)) return false;
 722      const packed = buildingArmour(b.type), kg = breachChargeKg(packed), mat = packed >>> 16;
 723      // (brick and concrete walls voxelise; sheet-steel sheds and timber are gone through otherwise)
 724      if (kg <= 0 || (mat !== Mat.BRICK && mat !== Mat.CONCRETE)) return false;
 725      // Wall facing the squad: the face of the footprint its centroid is on, at the point nearest it, kept 2.5 m clear
 726      // of the corners and of any door on that face.
 727      const c = Math.cos(b.rot), sn = Math.sin(b.rot), dx = q.cx - b.x, dz = q.cz - b.z;
 728      const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
 729      let nx = 0, nz = 0, px, pz;
 730      if (Math.abs(lx) / b.w > Math.abs(lz) / b.d) { nx = Math.sign(lx) || 1; px = nx * b.w / 2; pz = Math.max(-b.d / 2 + 2.5, Math.min(b.d / 2 - 2.5, lz)); }
 731      else { nz = Math.sign(lz) || 1; pz = nz * b.d / 2; px = Math.max(-b.w / 2 + 2.5, Math.min(b.w / 2 - 2.5, lx)); }
 732      for (const op of b.openings || []) {
 733        if (op.kind !== 'door' || op.floor !== 0) continue;
 734        const onFace = (op.side === 0 && nz > 0) || (op.side === 1 && nz < 0) || (op.side === 2 && nx > 0) || (op.side === 3 && nx < 0);
 735        if (!onFace) continue;
 736        const u = nz !== 0 ? px : pz;
 737        if (Math.abs(u - op.u) < op.w / 2 + 2.5) return false; // the door is where we are anyway: use it
 738      }
 739      const wx = b.x + px * c + pz * sn, wz = b.z - px * sn + pz * c, wy = (b.y || 0) + 1.1;
 740      const ox = wx + (nx * c + nz * sn) * 1.1, oz = wz + (-nx * sn + nz * c) * 1.1;
 741      (b.breachSide || (b.breachSide = [0, 0]))[q.team] = time + 90;
 742      const pend = { b, bi, team: q.team, x: wx, y: wy, z: wz, lx: px, lz: pz, nx, nz, ox, oz, rev: b.voxRev | 0, until: time + 25, fireAt: -1, s: null };
 743      // A supporting hull with a breaching gun and a line to the wall.
 744      const S0 = g.soldiers.length;
 745      for (const v of g.vehicles.list) {
 746        if (!v.alive || v.team !== q.team || v.isAircraft || v.def.static || (v.pos.x - wx) ** 2 + (v.pos.z - wz) ** 2 > 350 * 350) continue;
 747        let gunner = null;
 748        for (let k = 1; k < v.seats.length && !gunner; k++) { const o = v.seats[k]; if (o && o.ai && !o.isPlayer) { const list = v.mountList(k); for (let j = 0; j < list.length; j++) if (canBreach(v.weapons[list[j]].def.id, packed)) { gunner = o; break; } } }
 749        if (!gunner || !g.physics.losClear(v.pos.x, v.pos.y + 2, v.pos.z, ox, wy, oz)) continue;
 750        gunner.ai.siegeUntil = time + 12; gunner.ai.siegeX = wx; gunner.ai.siegeY = wy; gunner.ai.siegeZ = wz;
 751        capabilityStats.breachVehicle++;
 752        this.breaches.push(pend);
 753        if (capabilityStats.breachVehicle <= 15) this.note(`${v.def.label} fires a breach into a defended ${b.type} for squad ${q.id} (${(packed & 0xffff)} cm wall)`);
 754        void S0;
 755        return true;
 756      }
 757      // Otherwise the breacher (or sapper / engineer) with a charge.
 758      let who = null;
 759      for (let i = 0; i < q.count; i++) {
 760        const s = g.soldiers[q.members[i]];
 761        if (!s.alive || s.isPlayer || s.vehicle || s.pow || s.downed || D.active(s.id, time)) continue;
 762        if (s.role === Role.BREACHER) { who = s; break; }
 763        if (!who && (s.role === Role.SAPPER || s.role === Role.ENGINEER)) who = s;
 764      }
 765      if (!who) return false;
 766      pend.s = who;
 767      this.breaches.push(pend);
 768      // Q1 a defended building to enter · Q2 the squad is in CQB · Q3 a new entry beats the defended door · Q4 he
 769      // leads the stack · Q5 he carries a charge.
 770      D.offer(who.id, Duty.BREACH_WALL, ox, oz, 0.78, time + 30, 1, 1, 0.85, 0.8, 1, bi);
 771      D.r[who.id] = 0.9; D.stance[who.id] = 1; D.fire[who.id] = 0; D.sprint[who.id] = 1;
 772      capabilityStats.breachCharges++;
 773      if (capabilityStats.breachCharges <= 15) this.note(`${this._who(who)} plants a ${kg.toFixed(1)} kg breaching charge on a defended ${b.type}`);
 774      if (!this.dutyHandlers[Duty.BREACH_WALL]) this.dutyHandlers[Duty.BREACH_WALL] = (o) => {
 775        if (D.work[o] < 3) return;
 776        for (const p of this.breaches) if (p.s && p.s.id === o && p.fireAt < 0) { p.fireAt = g.time + 5; if (g.radioDialogue && g.radioDialogue.talk) g.radioDialogue.talk.breach(p.s); }
 777        D.clear(o);
 778      };
 779      return true;
 780    }
```

`src/systems/field-ops.js:782-803`

```js
 782    /** Timed charges and vehicle breaches: fire, then open the hole as a nav entry once the wall is holed. */
 783    _breachTick(time) {
 784      const g = this.game, VX = g.voxels, nav = g.nav;
 785      for (let i = this.breaches.length - 1; i >= 0; i--) {
 786        const p = this.breaches[i], b = p.b;
 787        if (p.fireAt > 0 && time >= p.fireAt) {
 788          p.fireAt = 0;
 789          const dx = -(p.nx * Math.cos(b.rot) + p.nz * Math.sin(b.rot)), dz = -(-p.nx * Math.sin(b.rot) + p.nz * Math.cos(b.rot));
 790          g.combat.blast(p.ox, p.y, p.oz, 2.2, 60, p.s, 'BREACHING CHARGE', true);
 791          if (VX) VX.impact(b, p.x, p.y, p.z, dx, 0, dz, 420, 2.4);
 792        }
 793        const holed = (b.voxRev | 0) > p.rev || b.state >= 1;
 794        if (holed && b.state < 2) {
 795          if (nav) nav.stampBuilding(b, -1);
 796          (b.breaches || (b.breaches = [])).push({ x: p.lx, z: p.lz, nx: p.nx, nz: p.nz, w: 1.6 });
 797          if (nav) nav.stampBuilding(b, 1);
 798          capabilityStats.breachesOpened++;
 799          if (capabilityStats.breachesOpened <= 15) this.note(`breach opened in a ${b.type}: a new entry away from its doors`);
 800          this.breaches.splice(i, 1);
 801        } else if (time > p.until + 10) this.breaches.splice(i, 1);
 802      }
 803    }
```

`src/systems/field-ops.js:805-811`

```js
 805    _laneStep(s, bi, k, time) {
 806      const D = this.duty, P = this._laneP || (this._laneP = new Float32Array(2));
 807      if (!this.game.floors.levelPoint(bi, k, P)) { D.clear(s.id); return; }
 808      // Q1 enemy at / objective in the building · Q2 his squad is in CQB · Q3 a level cleared · Q4 he leads the stack · Q5 rifle loaded.
 809      D.offer(s.id, Duty.CLEAR_FLOOR, P[0], P[1], 0.72, time + 45, 1, 1, 0.9, 1, s.rifle.ammo + s.rifle.reserve > 0 ? 1 : 0, bi);
 810      D.b[s.id] = bi; D.k[s.id] = k; D.stance[s.id] = 1; D.fire[s.id] = 1; D.r[s.id] = 1.2; D.sprint[s.id] = 0;
 811    }
```

---

# 20. Enum-less jobs: fires and helicopters

## 20.1 Standing fires

`src/ai/commander.ts:396-439`

```ts
 396    private standingFires(time: number): void {
 397      if (time < this.nextStanding) return;
 398      this.nextStanding = time + 14;
 399      const flags = this.game.capture.flags, soldiers = this.game.soldiers, list = this.game.vehicles.list;
 400      const friendlyWithin = (x: number, z: number, r: number): boolean => {
 401        for (const s of soldiers) if (s.alive && s.team === this.team && (s.pos.x - x) ** 2 + (s.pos.z - z) ** 2 < r * r) return true;
 402        return false;
 403      };
 404      let calls = 0;
 405      // 1) Enemy flag garrisons we have eyes on.
 406      let bf = -1, bs = 0;
 407      for (let f = 0; f < this.F; f++) {
 408        const fl = flags[f];
 409        if (fl.base || fl.owner === this.team) continue;
 410        const conf = 1 - (time - this.lastSeen[f]) / 45;
 411        if (conf < 0.55 || this.enemyEst[f] < 2) continue;
 412        const sc = this.enemyEst[f] * conf * (fl.owner === this.enemy ? 1.3 : 1);
 413        if (sc > bs && !friendlyWithin(fl.x, fl.z, 85)) { bs = sc; bf = f; }
 414      }
 415      if (bf >= 0) {
 416        const fl = flags[bf];
 417        this.radio.publish(RadioType.FIRE_MISSION, this.team, -1, -1, fl.x, fl.y, fl.z, -1, 2, time, 0, false);
 418        this.fireStats.garrison++; calls++;
 419      }
 420      // 2) Armour clusters: a heavy hull, or two enemy vehicles within 60 m of each other, reported recently.
 421      let bx = 0, bz = 0, best = 0, bt = -1;
 422      for (let i = 0; i < list.length; i++) {
 423        const v = list[i];
 424        if (!v.alive || !v.occupied || v.team !== this.enemy || v.isAircraft) continue;
 425        const age = this.lastReport(this.S + i, _p2);
 426        if (1 - age / 30 < 0.55) continue;
 427        const x = _p2[0], z = _p2[1];
 428        let w = v.def.armor === 'heavy' ? 2 : 1;
 429        for (let j = 0; j < list.length; j++) {
 430          const o = list[j];
 431          if (j !== i && o.alive && o.occupied && o.team === this.enemy && !o.isAircraft && (o.pos.x - x) ** 2 + (o.pos.z - z) ** 2 < 60 * 60) w++;
 432        }
 433        if (w >= 2 && w > best && !friendlyWithin(x, z, 85)) { best = w; bx = x; bz = z; bt = this.S + i; }
 434      }
 435      if (bt >= 0 && calls < 2) {
 436        this.radio.publish(RadioType.FIRE_MISSION, this.team, -1, -1, bx, this.game.map.terrain.height(bx, bz), bz, bt, 2, time, 0, false);
 437        this.fireStats.armour++;
 438      }
 439    }
```

| Rule | Garrison | Armour group |
|---|---|---|
| Every | 14 s | 14 s |
| Report | last seen within 20 s | within 13.5 s |
| Size | estimate ≥ 2 | weight ≥ 2: heavy 2, others 1, within 60 |
| Own men | none within 85 | none within 85 |
| Call | one fire mission, priority 2 | one, priority 2, on the vehicle |

- **[GAP]** Standing fires: "at most two per pass" can hardly happen. The side has a radio cooldown of 5 s between fire missions, so the second call of the same pass is refused, unless it lies within 40 of an open one and only refreshes that.

The radio rules behind every call for fire:

`src/ai/radio-bus.ts:44-50`

```ts
  44  /** Global per-team cooldown and per-sender cooldown (s) by message type. */
  45  const TEAM_COOLDOWN = new Float32Array([0.5, 6, 5, 2, 1.5, 8, 0, 1, 0]);
  46  const SENDER_COOLDOWN = new Float32Array([3, 20, 15, 12, 6, 30, 0, 6, 0]);
  47  const LIFETIME = new Float32Array([6, 45, 30, 40, 8, 60, 20, 10, 45]);
  48  /** Requests of the same type closer than this refresh the existing ticket. */
  49  const DEDUPE_RADIUS = 40;
  50  const DANGER_ZONES = 16;
```

`src/ai/radio-bus.ts:90-133`

```ts
  90     * @returns the message (new or refreshed), or null when suppressed
  91     */
  92    publish(type: RadioType, team: number, senderId: number, senderSquad: number, x: number, y: number, z: number,
  93      targetIdx: number, priority: number, time: number, subtype = 0, lased = false): RadioMessage | null {
  94      const tk = team * RADIO_TYPE_COUNT + type;
  95      if (senderId >= 0) {
  96        const sk = senderId * RADIO_TYPE_COUNT + type;
  97        if (sk < this.senderCooldown.length && this.senderCooldown[sk] > time) { this.stats.suppressed++; return null; }
  98      }
  99      // Refresh an equivalent open ticket.
 100      for (let i = 0; i < this.messages.length; i++) {
 101        const m = this.messages[i];
 102        if (m.state === MsgState.FREE || m.state === MsgState.DONE || m.type !== type || m.team !== team || m.subtype !== subtype) continue;
 103        const dx = m.x - x, dz = m.z - z;
 104        if (dx * dx + dz * dz > DEDUPE_RADIUS * DEDUPE_RADIUS) continue;
 105        m.x = x; m.y = y; m.z = z;
 106        if (targetIdx >= 0) m.targetIdx = targetIdx;
 107        m.lased = m.lased || lased;
 108        if (priority > m.priority) m.priority = priority;
 109        m.expires = time + LIFETIME[type];
 110        this.markSender(senderId, type, time);
 111        return m;
 112      }
 113      this.lastRefusal = '';
 114      if (this.teamCooldown[tk] > time) { this.stats.suppressed++; this.lastRefusal = 'radio net busy (side cooldown)'; return null; }
 115      // Support requests that no asset of the side could answer are turned down at once (the requester sees null).
 116      const support = type === RadioType.FIRE_MISSION || type === RadioType.CAS_REQUEST || type === RadioType.LOGISTICS_REQUEST || type === RadioType.EXTRACT_REQUEST;
 117      if (support && this.capacityKnown && team >= 0 && team < 2 && this.capacity[team * RADIO_TYPE_COUNT + type] === 0) { this.byType[type].rejected++; this.lastRefusal = 'no crewed asset on our side can answer'; return null; }
 118      const m = this.alloc(time);
 119      m.id = this.nextId++;
 120      m.type = type; m.team = team; m.state = MsgState.OPEN;
 121      m.senderId = senderId; m.senderSquad = senderSquad;
 122      m.x = x; m.y = y; m.z = z; m.vx = 0; m.vz = 0; m.radius = 0;
 123      m.targetIdx = targetIdx; m.priority = priority; m.subtype = subtype; m.lased = lased;
 124      m.time = time; m.expires = time + LIFETIME[type]; m.claimedBy = -1; m.claimTime = 0;
 125      m.firstClaim = 0; m.aliveT = 0; m.status = ''; m.outcome = ''; m.handbacks = 0;
 126      this.teamCooldown[tk] = time + TEAM_COOLDOWN[type];
 127      this.markSender(senderId, type, time);
 128      this.stats.published++;
 129      this.byType[type].pub++;
 130      const ls = this.listeners[type];
 131      for (let i = 0; i < ls.length; i++) ls[i].onRadio(m);
 132      return m;
 133    }
```

## 20.2 The battery

`src/ai/vehicle-orchestrator.ts:1464-1520`

```ts
1464    /**
1465     * Claims the best open request of a type and runs the crew's own Q1–Q5 on it before taking it on: why (a live
1466     * request from our side), necessary (the requesting squad still needs it), benefit against risk (how hot the
1467     * spot is for this kind of vehicle), outcome (something there to help or hit) and resources (health, ammunition,
1468     * seats). A job that fails is handed back for someone better placed (Q6: the crew keeps what it was doing, and
1469     * does not claim again for a few seconds).
1470     */
1471    private take(v: VehicleLike, man: VehicleManifest, type: number, range: number, time: number, minR = 0): RadioMessage | null {
1472      if (time < man.declineUntil) return null;
1473      const m = this.radio.claim(type as any, v.team, v.id, v.pos.x, v.pos.z, range, time, minR);
1474      if (!m) return null;
1475      // M1 radio SUPPLY (AIR): an airdrop request is left to the transport aircraft for 40 s before trucks take it over.
1476      if ((m as any).preferAir && !v.isAircraft && time - m.time < 40) { this.radio.release(m, 'airdrop requested'); return null; }
1477      if (v.isAircraft && (m as any).noLzId === m.id && time - (m as any).noLzT < 30) { this.radio.release(m, 'no landing zone there: left to ground transport'); man.declineUntil = time + 8; return null; }
1478      const hp = v.health / v.def.health;
1479      const D = this.delib.begin(v.id, time, hash01(v.id, 13), clamp(1 - hp, 0, 1));
1480      D.propose(type, 1); D.next();
1481      const hot = this.contactsNear(v.team, m.x, m.z, 90, time);
1482      const q = m.senderSquad >= 0 ? this.squads.squads[m.senderSquad] : null;
1483      let ammo = 0;
1484      for (const w of v.weapons) if (w && (w.ammo > 0 || w.reserve > 0)) { ammo = 1; break; }
1485      let r: number;
1486      if (type === RadioType.EXTRACT_REQUEST) {
1487        const air = v.isAircraft;
1488        // Most of the squad already sits in something else: nobody to pick up.
1489        if (q && q.kind === SquadKind.INFANTRY && this.beingCarried(q)) { D.none(); this.radio.callOff(m, 'already picked up', time); return null; }
1490        // A landing zone already overrun is no pick-up: a helicopter (or truck) lost there helps nobody.
1491        // (Nobody with room for all of them came in 12 s: then whoever takes half. Nine men waited in vain for a light
1492        // helicopter of six seats; the rest ask again once the first lift is away.)
1493        const men = q && q.kind === SquadKind.INFANTRY ? q.dismounted : 1, room = time - m.time > 12 ? Math.min(needSeats(men), Math.ceil(men / 2)) : needSeats(men);
1494        r = D.check(true, !q || (q.alive > 0 && q.dismounted > 0), hot < (air ? 4 : 3) ? 1 : 0.2, !q || q.alive > 0,
1495          hp > (air ? 0.45 : 0.35) && this.freePassengerSeats(v, man) >= Math.max(1, room));
1496      } else if (type === RadioType.FIRE_MISSION) {
1497        // MM1 ordnance proportionality (ai/capability.ts): the warhead's tntEquivalentKg and the asset's rarity against
1498        // the value of what is known to be there — no TBM / Hurricane / heavy rocket on a lone scout (Q3 benefit).
1499        let tnt = 0;
1500        for (const w of v.weapons) if (w && w.def.artillery) { tnt = Math.max(tnt, tntOf(w.def.id)); }
1501        const B: any = (this.game as any).ai && (this.game as any).ai.board;
1502        const worth = B && tnt > 0 ? ordnanceProportionate(tnt, targetValue(this.game, B, v.team, m.x, m.z, 70, time) + (m.priority >= 3 ? 3 : 0)) : 1;
1503        r = D.check(true, true, worth, true, ammo);
1504      } else if (type === RadioType.CAS_REQUEST) {
1505        r = D.check(true, true, hp > 0.35 ? 1 : 0.2, true, ammo && hp > 0.3);
1506      } else {
1507        r = D.check(true, !q || q.alive > 0, hot < 5 ? 1 : 0.3, true, hp > 0.3);
1508      }
1509      if (r) {
1510        D.none();
1511        this.radio.release(m, `declined by ${v.def.label} (${Q_NAMES[r]}${type === RadioType.FIRE_MISSION && r === 3 ? ': disproportionate ordnance' : ''})`);
1512        man.declineUntil = time + 8;
1513        this.stats.declinedJobs++;
1514        return null;
1515      }
1516      D.choose(type);
1517      const atc = (this.game as any).atc;
1518      if (atc && v.isAircraft) atc.assigned(v, `${type === RadioType.CAS_REQUEST ? 'close air support' : type === RadioType.EXTRACT_REQUEST ? 'extraction' : type === RadioType.LOGISTICS_REQUEST ? 'supply drop' : 'fire mission'} near ${this.squads.flagName(m.x, m.z)}`);
1519      return m;
1520    }
```

`src/ai/vehicle-orchestrator.ts:3860-4038`

```ts
3860    /**
3861     * MLRS / MOBILE HOWITZER: indirect fire from the rear on radio fire
3862     * missions (or contested flags), danger-close checked; the MLRS fires a
3863     * salvo then shoots-and-scoots, the howitzer walks rounds in on spotter
3864     * feedback and displaces after two missions.
3865     */
3866    private ctlArtillery(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
3867      const mlrs = man.archetype === A.MLRS;
3868      const gunner = this.agentOfMount(v, 0);
3869      const w = v.weapons[0];
3870      if (man.mode === VMode.SCOOT) {
3871        this.drive(a, man.tx, man.tz);
3872        if (man.resumeFire && man.msg) this.radio.extend(man.msg, time, 90, 'battery repositioning');
3873        if (Math.hypot(man.tx - v.pos.x, man.tz - v.pos.z) < (man.resumeFire ? 6 : 10) || time - man.modeTime > 30) {
3874          // Repositioned for a clear launch path: straight back to the mission it was firing.
3875          if (man.resumeFire && man.msg && this.radio.holds(man.msg, v.id, man.msgId)) { man.resumeFire = false; man.setMode(VMode.FIRE, time); man.fireTurnT = 0; }
3876          else { man.resumeFire = false; man.setMode(VMode.HOLD, time); }
3877        }
3878        return;
3879      }
3880      // Keep well back from the front.
3881      const f = man.objective;
3882      const df = f ? Math.hypot(f.x - v.pos.x, f.z - v.pos.z) : 0;
3883      if (f && df < 330 && man.mode !== VMode.FIRE) {
3884        // Back as far as there is ground to stand on that leads there. With the front close to its own base the full
3885        // distance lay behind the base wall: no way to it, and the battery ground against the garages for minutes. No
3886        // such point: it fights from where it is.
3887        const N = this.game.nav as any, own = N.nearestFree(v.pos.x, v.pos.z, true, 6);
3888        // (a move of less than 80 m gains a gun nothing)
3889        for (let d = STANDOFF[man.archetype]; d > df + 80; d -= 40) {
3890          this.standoffPoint(v, f, d, P2);
3891          const c = N.nearestFree(P2[0], P2[1], true, 2);
3892          if (c < 0 || (own >= 0 && N.land[c] !== N.land[own])) continue;
3893          this.drive(a, P2[0], P2[1]);
3894          return;
3895        }
3896      }
3897      // On the big map the front is often beyond the battery's reach from its park: displace forward to a
3898      // firing position ~55 % of range back from the front (never closer than 380 m), then wait for missions.
3899      if (f && df > w.def.range * 0.8 && man.mode !== VMode.FIRE && !(man.msg && this.radio.holds(man.msg, v.id, man.msgId))) {
3900        const back = Math.max(380, w.def.range * 0.55);
3901        const dx = v.pos.x - f.x, dz = v.pos.z - f.z, d = Math.hypot(dx, dz) || 1;
3902        let px = f.x + (dx / d) * back, pz = f.z + (dz / d) * back;
3903        if (this.game.nav.blocked(px, pz, true)) { px = f.x + (dx / d) * (back + 60); pz = f.z + (dz / d) * (back + 60); }
3904        man.fireWhy = `displacing forward: the front is ${df.toFixed(0)} m away, beyond reach`;
3905        this.drive(a, px, pz);
3906        return;
3907      }
3908      a.holdVehicle = true;
3909      // Launchers with limited traverse (the MLRS: ±46° either side of the cab) and a minimum elevation can only
3910      // engage what lies in front of the hull and beyond a minimum range: missions are taken only where they can
3911      // be fired, and the vehicle turns to bring the launcher to bear before it can fire.
3912      const m0 = v.def.mounts[0] as any;
3913      const limited = m0 && m0.yawMin !== undefined;
3914      const g0 = w.def.gravity || 9.81, sp = w.def.speed || 100;
3915      const minR = m0 && m0.pitchMin > 0 ? (sp * sp * Math.sin(2 * m0.pitchMin)) / g0 + 15 : 0;
3916      if ((!man.msg || !this.radio.holds(man.msg, v.id, man.msgId)) && time > man.waitUntil) {
3917        if (!gunner) man.fireWhy = 'no gunner or driver to operate the launcher';
3918        else if (w.ammo <= 0 && w.reloading) man.fireWhy = 'reloading';
3919        else {
3920          man.msg = this.take(v, man, RadioType.FIRE_MISSION, w.def.range * 0.95, time, minR);
3921          if (man.msg) {
3922            man.msgId = man.msg.id; man.missionShots = 0; man.setMode(VMode.FIRE, time); man.fireTurnT = 0;
3923            // Milestone 5: range-scaled CEP, tightened 60 % when a friendly observer has eyes on the target zone.
3924            const IF = (this.game as any).indirect, rng = Math.hypot(man.msg.x - v.pos.x, man.msg.z - v.pos.z);
3925            man.spotted = IF ? IF.spotted(v.team, man.msg.x, man.msg.z) : false; man.spotAt = time;
3926            man.missionErr = cepFor(w.def, rng, man.spotted, man.msg.lased);
3927          }
3928          else {
3929            man.fireWhy = minR > 0 ? `no fire mission open between ${minR.toFixed(0)} and ${(w.def.range * 0.95).toFixed(0)} m` : 'no fire mission open in range';
3930            // Nobody is asking: the battery's own fire direction picks a target off the side's observations.
3931            this.selfTaskFires(v, man, time, minR, w.def.range * 0.95);
3932          }
3933        }
3934      }
3935      if (!man.msg || man.mode !== VMode.FIRE || !gunner) {
3936        // Ready for the next mission: face the front (a launcher that faces away cannot fire at all).
3937        const f = man.objective;
3938        if (limited && f) { const brg = Math.atan2(f.x - v.pos.x, f.z - v.pos.z); if (Math.abs(wrapPi(brg - v.yaw)) > 0.6) a.faceYaw = brg; }
3939        return;
3940      }
3941      const m = man.msg;
3942      if (limited) {
3943        const brg = Math.atan2(m.x - v.pos.x, m.z - v.pos.z), rel = wrapPi(brg - v.yaw);
3944        if (Math.abs(rel) > m0.yawMax - 0.08) {
3945          a.faceYaw = brg;
3946          if (man.fireTurnT === 0) { man.fireTurnT = time; this.stats.fireTurns++; }
3947          man.fireWhy = `turning to bring the launcher to bear (${Math.round(Math.abs(rel) * 57)}° off, traverse ±${Math.round(m0.yawMax * 57)}°)`;
3948          this.radio.extend(m, time, 90, 'battery turning to bear');
3949          // Could not turn within 40 s (boxed in): hand the mission back for another battery.
3950          if (time - man.fireTurnT > 40) { this.stats.fireTurnFails++; this.radio.release(m, 'launcher could not be brought to bear'); man.msg = null; man.setMode(VMode.HOLD, time); gunner.artyUntil = 0; man.waitUntil = time + 6; man.fireWhy = 'could not turn to bear; mission handed back'; }
3951          return;
3952        }
3953      }
3954      // Is the launch path clear? Rockets leave the rails low and climb: a building, a tree line or a rise right in
3955      // front of the launcher would take the salvo. Checked along the launcher's current elevation; blocked for more
3956      // than a moment, the crew moves to open ground nearby with a clear line toward the target and fires from there.
3957      {
3958        // (only once the launcher has had time to elevate onto the mission)
3959        const obs = time - man.modeTime > 4 ? this.launchObstructed(v, m.x, m.z) : 0;
3960        if (obs) {
3961          man.fireBlockT = man.fireBlockT || time;
3962          man.fireWhy = `launch path blocked ${obs.toFixed(0)} m out`;
3963          if (time - man.fireBlockT > 1.2) {
3964            if (this.clearFiringSpot(v, m.x, m.z, P2)) {
3965              man.tx = P2[0]; man.tz = P2[1]; man.fireBlockT = 0; this.stats.fireRepositions++;
3966              man.fireWhy = 'moving to a firing spot with a clear launch path';
3967              this.radio.extend(m, time, 90, 'battery repositioning');
3968              gunner.artyUntil = 0;
3969              man.setMode(VMode.SCOOT, time); man.resumeFire = true;
3970              return;
3971            }
3972          }
3973          gunner.artyUntil = 0;
3974          this.radio.extend(m, time, 90, 'battery clearing its launch path');
3975          return;
3976        }
3977        man.fireBlockT = 0;
3978      }
3979      man.fireWhy = 'firing';
3980      this.radio.extend(m, time, 90, 'battery firing');
3981      // Danger close: abort if friendlies are inside the beaten zone.
3982      const radius = (w.def.radius || 10) * DANGER_CLOSE_MUL;
3983      // Danger close: friendlies (usually the squad that called it) are inside the beaten zone. Walk the aim point
3984      // beyond the enemy, away from them (up to 40 m); only if that is still unsafe is the mission turned down.
3985      let ax = m.x, az = m.z;
3986      // Heavy rockets carry their own (larger) friendly safety buffer.
3987      const safe = Math.max(radius + man.missionErr, (w.def as any).dangerClose || 0);
3988      // Fortification mask (Milestone 3): never onto our own trenches, supply crates or occupied buildings.
3989      const FOm = (this.game as any).fieldOps;
3990      if (FOm && FOm.masked(v.team, ax, az, radius)) { FOm.stats.masked++; this.friendlyMaskT = time; }
3991      // Q2 override (Milestone 5): a last stand — the calling squad is being overrun (3:1 or worse within 60 m of the aim
3992      // point) — takes the rounds danger close rather than be overrun.
3993      const lastStand = m.priority >= 2 && this.enemiesNear(v.team, ax, az, 60) >= 3 * Math.max(1, this.friendliesNear(v.team, ax, az, 60));
3994      if (lastStand && this.friendliesNear(v.team, ax, az, safe) > 0) { const IF = (this.game as any).indirect; if (IF) IF.stats.dangerCloseOverrides++; }
3995      if (!lastStand && (this.friendliesNear(v.team, ax, az, safe) > 0 || (FOm && FOm.masked(v.team, ax, az, radius)))) {
3996        let fx = 0, fz = 0, n = 0;
3997        const k = this.grid.queryRadius(ax, az, safe + 30, IDS, 0, this.S);
3998        for (let i = 0; i < k; i++) { const s = this.game.soldiers[IDS[i]]; if (s.alive && s.team === v.team) { fx += s.pos.x; fz += s.pos.z; n++; } }
3999        if (n) {
4000          fx /= n; fz /= n;
4001          let dx = ax - fx, dz = az - fz; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
4002          for (let shift = 10; shift <= 40; shift += 10) {
4003            if (this.friendliesNear(v.team, m.x + dx * shift, m.z + dz * shift, safe) === 0 && !(FOm && FOm.masked(v.team, m.x + dx * shift, m.z + dz * shift, radius))) { ax = m.x + dx * shift; az = m.z + dz * shift; this.stats.fireShifted++; break; }
4004          }
4005        }
4006        if (ax === m.x && az === m.z) {
4007          this.stats.fireAborts++; man.fireWhy = 'turned down: friendlies inside the beaten zone';
4008          // Turned down: friendlies too close to the target. The ticket lapses so the requester knows it was not fired.
4009          this.radio.callOff(m, 'friendlies inside the beaten zone', time); man.msg = null; man.setMode(VMode.HOLD, time); gunner.artyUntil = 0; man.waitUntil = time + 4; return;
4010        }
4011      }
4012      // Spotter feedback narrows the spread on each salvo while the request keeps being refreshed.
4013      const shots = w.shot;
4014      if (shots !== man.shotsAtMove) {
4015        man.shotsAtMove = shots; man.missionShots++;
4016        // Walking the rounds in needs someone watching the fall of shot (the requester refreshing, or an observer).
4017        if (time - man.spotAt > 6) { const IF = (this.game as any).indirect; man.spotted = IF ? IF.spotted(v.team, m.x, m.z) : false; man.spotAt = time; }
4018        if (!mlrs && ((time - m.time < 6 && m.expires - time > 20) || man.spotted)) man.missionErr = Math.max(4, man.missionErr * 0.65);
4019      }
4020      const ang = hash01(m.id, man.missionShots) * Math.PI * 2, r = man.missionErr * hash01(man.missionShots, m.id);
4021      gunner.artyX = ax + Math.cos(ang) * r; gunner.artyZ = az + Math.sin(ang) * r; gunner.artyY = this.game.map.terrain.height(ax, az);
4022      gunner.artyUntil = time + 1;
4023      gunner.artySpread = man.missionErr;
4024      this.radio.addDangerZone(v.team, ax, az, radius, time + 14, time);
4025      const done = mlrs ? man.missionShots >= 12 || (w.ammo <= 0 && w.reloading) : man.missionShots >= 6;
4026      if (done) {
4027        this.radio.complete(m, `fire mission fired (${man.missionShots} rounds)`); man.msg = null; gunner.artyUntil = 0; man.missions++;
4028        if (man.missions % (mlrs ? 2 : 3) === 0) {
4029          // Displace to dodge counter-battery fire.
4030          const id = v.driver ? v.driver.id : 0;
4031          const away = Math.atan2(v.pos.x - m.x, v.pos.z - m.z) + (rand(this.st.rng, id) - 0.5) * 1.6;
4032          const dist = 90 + rand(this.st.rng, id) * 40;
4033          man.tx = v.pos.x + Math.sin(away) * dist; man.tz = v.pos.z + Math.cos(away) * dist;
4034          if (!this.game.map.terrain.inBounds(man.tx, man.tz, 40)) { man.tx = v.pos.x - Math.sin(away) * dist; man.tz = v.pos.z - Math.cos(away) * dist; }
4035          man.setMode(VMode.SCOOT, time);
4036        } else man.setMode(VMode.HOLD, time);
4037      }
4038    }
```

- Missions in one go: 12 shots (rockets) or 6 (howitzer).
- Own men inside the danger radius: the aim moves 10, 20, 30 or 40 away from them; if none is safe the mission is called off. The exception is a last stand: priority 2 or more, and three times as many enemies as friends within 60.
- **[GAP]** `ctlArtillery`: the comment says the howitzer "displaces after two missions". The code: rockets after every second, howitzers after every third.

`src/ai/vehicle-orchestrator.ts:4040-4058`

```ts
4040    /**
4041     * Distance to the first obstacle on a launcher's path toward (tx, tz) at its current elevation (rails / tubes), or 0
4042     * when the first 90 m are clear. Three rays: along the launch line and slightly either side of it.
4043     */
4044    private launchObstructed(v: VehicleLike, tx: number, tz: number): number {
4045      const P = (this.game as any).physics;
4046      if (!P || !P.obstacleAlong) return 0;
4047      const m0 = v.def.mounts[0] as any, yaw = Math.atan2(tx - v.pos.x, tz - v.pos.z);
4048      const vv = v as any, pitch = Math.max(0.12, vv.mountPitch ? vv.mountPitch[0] : 0);
4049      const h = m0 && m0.pos ? m0.pos[1] - (v.def as any).ride + 0.4 : 1.8;
4050      const ox = v.pos.x + Math.sin(v.yaw) * (m0 && m0.pos ? m0.pos[2] : 0), oz = v.pos.z + Math.cos(v.yaw) * (m0 && m0.pos ? m0.pos[2] : 0), oy = v.pos.y + h;
4051      const cp = Math.cos(pitch), sp = Math.sin(pitch);
4052      for (const off of [0, -0.06, 0.06]) {
4053        const dx = Math.sin(yaw + off) * cp, dz = Math.cos(yaw + off) * cp;
4054        const d = P.obstacleAlong(ox, oy, oz, dx, sp, dz, 90, (v as any).body);
4055        if (d < 89) return d;
4056      }
4057      return 0;
4058    }
```

`src/ai/vehicle-orchestrator.ts:4060-4076`

```ts
4060    /** Open ground 25–60 m away with a clear launch path toward (tx, tz) (and drivable). */
4061    private clearFiringSpot(v: VehicleLike, tx: number, tz: number, out: Float32Array): boolean {
4062      const P = (this.game as any).physics, nav = this.game.nav, T = this.game.map.terrain;
4063      if (!P || !P.obstacleAlong) return false;
4064      const yaw = Math.atan2(tx - v.pos.x, tz - v.pos.z);
4065      const pitch = Math.max(0.12, (v as any).mountPitch ? (v as any).mountPitch[0] : 0.3);
4066      for (let ring = 25; ring <= 60; ring += 17) {
4067        for (let k = 0; k < 10; k++) {
4068          const a = yaw + Math.PI + (k - 4.5) * 0.55;
4069          const x = v.pos.x + Math.sin(a) * ring, z = v.pos.z + Math.cos(a) * ring;
4070          if (nav.blocked(x, z, true) || !T.inBounds(x, z, 30)) continue;
4071          const oy = T.height(x, z) + 2.6, yw = Math.atan2(tx - x, tz - z);
4072          if (P.obstacleAlong(x, oy, z, Math.sin(yw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yw) * Math.cos(pitch), 90) >= 89) { out[0] = x; out[1] = z; return true; }
4073        }
4074      }
4075      return false;
4076    }
```

`src/ai/vehicle-orchestrator.ts:4078-4124`

```ts
4078    /**
4079     * MOBILE SAM: radar emission discipline (short bursts, lit on air-threat
4080     * reports), prefers jets and high gunships (perception priorities), and
4081     * displaces with the radar dark after firing.
4082     */
4083    private ctlSAM(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
4084      const id = v.driver ? v.driver.id : 0;
4085      if (man.mode === VMode.SCOOT) {
4086        man.radarOn = false;
4087        this.drive(a, man.tx, man.tz);
4088        if (Math.hypot(man.tx - v.pos.x, man.tz - v.pos.z) < 10 || time - man.modeTime > 25) man.setMode(VMode.HOLD, time);
4089      } else {
4090        if (time > man.radarUntil && time > man.radarToggleAt) {
4091          man.radarOn = !man.radarOn;
4092          man.radarToggleAt = time + (man.radarOn ? 6 : 10) + rand(this.st.rng, id) * 4;
4093        }
4094        if (time < man.radarUntil) man.radarOn = true;
4095        // Command guidance: the radar stays lit while its missiles fly.
4096        if ((v as any)._guiding > time) man.radarOn = true;
4097        // Anti-radiation missile inbound: a crew that hears the launch call (about half do) shuts the radar down and
4098        // displaces — dropping its own missiles in flight; one that does not keeps radiating and takes the hit.
4099        const ai = (v as any)._armInbound || 0, sm = man as any;
4100        if (ai > time && sm.armSeen !== ai) {
4101          sm.armSeen = ai;
4102          if (rand(this.st.rng, id) < 0.5 + 0.15 * (man.radarOn ? 0 : 1)) {
4103            man.radarOn = false; man.radarUntil = 0; man.radarToggleAt = time + 14; (v as any)._guiding = 0;
4104            const ang = rand(this.st.rng, id) * Math.PI * 2;
4105            man.tx = v.pos.x + Math.cos(ang) * 90; man.tz = v.pos.z + Math.sin(ang) * 90;
4106            if (!this.game.map.terrain.inBounds(man.tx, man.tz, 40)) { man.tx = v.pos.x - Math.cos(ang) * 90; man.tz = v.pos.z - Math.sin(ang) * 90; }
4107            man.setMode(VMode.SCOOT, time); this.stats.armDark++;
4108            v.radarOn = false; return;
4109          }
4110        }
4111        const f = man.objective;
4112        if (f) { this.standoffPoint(v, f, STANDOFF[A.SAM], P2); this.drive(a, P2[0], P2[1]); a.holdVehicle = Math.hypot(P2[0] - v.pos.x, P2[1] - v.pos.z) < 12; }
4113        else a.holdVehicle = true;
4114        const sam = v.weapons.length > 1 ? v.weapons[1].shot : 0;
4115        if (sam - man.shotsAtMove >= 2) {
4116          man.shotsAtMove = sam;
4117          const ang = rand(this.st.rng, id) * Math.PI * 2;
4118          man.tx = v.pos.x + Math.cos(ang) * 80; man.tz = v.pos.z + Math.sin(ang) * 80;
4119          if (!this.game.map.terrain.inBounds(man.tx, man.tz, 40)) { man.tx = v.pos.x - Math.cos(ang) * 80; man.tz = v.pos.z - Math.sin(ang) * 80; }
4120          man.setMode(VMode.SCOOT, time);
4121        }
4122      }
4123      v.radarOn = man.radarOn;
4124    }
```

## 20.3 A battery's own targets

`src/ai/vehicle-orchestrator.ts:2424-2444`

```ts
2424    /**
2425     * Self-tasked fires: an idle battery with no fire mission open picks the strongest fresh enemy observation in its
2426     * range band (well clear of friendlies) and calls a mission on it — preparatory fire instead of waiting at the park.
2427     * The strategic TEL only fires at a big concentration.
2428     */
2429    private selfTaskFires(v: VehicleLike, man: VehicleManifest, time: number, minR: number, maxR: number): void {
2430      if (time < man.selfFireAt) return;
2431      man.selfFireAt = time + (v.def.type === 'tel' ? 120 : 25);
2432      const B: any = (this.game as any).ai && (this.game as any).ai.board;
2433      if (!B) return;
2434      let best = -1, bs = 0;
2435      B.each(v.team, time, 25, (i: number) => {
2436        const d = Math.hypot(B.x[i] - v.pos.x, B.z[i] - v.pos.z);
2437        if (d < Math.max(minR, 120) || d > maxR) return;
2438        const sc = B.estimatedCount(i) * B.confidence(i, time) * (B.cat[i] === 3 ? 2 : B.cat[i] === 2 ? 1.4 : 1);
2439        if (sc > bs && this.friendliesNear(v.team, B.x[i], B.z[i], 90) === 0) { bs = sc; best = i; }
2440      });
2441      if (best < 0 || bs < (v.def.type === 'tel' ? 8 : 1.2)) return;
2442      const x = B.x[best], z = B.z[best];
2443      if (this.radio.publish(RadioType.FIRE_MISSION, v.team, v.driver ? v.driver.id : -1, -1, x, this.game.map.terrain.height(x, z), z, -1, 1, time, 0, false)) this.stats.selfFires++;
2444    }
```

- Every 25 s, strategic launcher 120 s. Reports up to 25 s old, no friends within 90, score ≥ 1.2 (launcher 8). Priority 1.

## 20.4 Aircraft with nothing to do

`src/ai/vehicle-orchestrator.ts:2446-2479`

```ts
2446    /**
2447     * Idle strike aircraft and attack helicopters (parked, armed, nothing asked of them): every 30 s per side the air
2448     * component puts in a CAS request on the best fresh enemy vehicle observation away from our own troops, so the
2449     * existing strike pipeline flies a sortie instead of the aircraft sitting at the airfield.
2450     */
2451    private selfTaskAir(team: number, time: number): void {
2452      if (time < this.airSelfAt[team]) return;
2453      this.airSelfAt[team] = time + 20;
2454      const list = this.game.vehicles.list;
2455      let idle = 0;
2456      for (let i = 0; i < list.length; i++) {
2457        const v = list[i], m = this.manifests[i];
2458        if (!v.alive || !v.occupied || v.team !== team || !v.isAircraft) continue;
2459        // (parked at the airfield, or loitering with nothing to do)
2460        if ((m.archetype === A.STRIKE_JET || m.archetype === A.ATTACK_HELI) && (m.mode === VMode.PARKED || m.mode === VMode.LOITER) && !m.msg && time - m.idleSince > 30) idle++;
2461      }
2462      if (!idle) return;
2463      const B: any = (this.game as any).ai && (this.game as any).ai.board;
2464      if (!B) return;
2465      // Targets: enemy vehicles first, then groups of infantry (a squad dug in on a flag is a CAS target too), away from
2466      // our own troops; fresh within 30 s.
2467      let best = -1, bs = 0;
2468      B.each(team, time, 30, (i: number) => {
2469        const c = B.cat[i];
2470        if (c === ObsCat.AIR) return;
2471        const n = B.estimatedCount(i);
2472        if ((c === ObsCat.INFANTRY || c === ObsCat.AT_INFANTRY) && n < 3) return;
2473        const sc = B.confidence(i, time) * (c === ObsCat.ARMOUR ? 2 : c === ObsCat.LIGHT_VEHICLE ? 1 : 0.5) * n;
2474        if (sc > bs && this.friendliesNear(team, B.x[i], B.z[i], 80) === 0) { bs = sc; best = i; }
2475      });
2476      if (best < 0 || bs < 0.5) return;
2477      const x = B.x[best], z = B.z[best];
2478      if (this.radio.publish(RadioType.CAS_REQUEST, team, -1, -1, x, this.game.map.terrain.height(x, z), z, -1, 1, time, 0, false)) this.stats.selfCas++;
2479    }
```

- **[GAP]** `selfTaskAir`: the comment says every 30 s; the code asks every 20 s. The 30 s is how long an aircraft must have been idle.
- It is one CAS request a side, priority 1. Any strike aircraft or attack helicopter may take it.

## 20.5 Attack helicopter: CAS from a hide, escort, fly-by

`src/ai/vehicle-orchestrator.ts:4158-4247`

```ts
4158    /**
4159     * ATTACK HELICOPTER: nap-of-the-earth hunter-killer. Hides low behind a
4160     * terrain mask, pops up to fire on CAS-designated (or visible) armour, drops
4161     * back down; flares and descends when a missile is launched at it.
4162     */
4163    private ctlAttackHeli(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
4164      const crit = v.health / v.def.health < 0.3;
4165      a.heliLand = false;
4166      if (crit) {
4167        // Too damaged to stay: any accepted strike goes back to the pool for another aircraft.
4168        if (man.msg && this.radio.holds(man.msg, v.id, man.msgId)) this.radio.release(man.msg, 'gunship damaged, returning to base');
4169        man.msg = null;
4170        a.heliLand = true; this.drive(a, v.spawn.x, v.spawn.z); a.heliTransit = true; return;
4171      }
4172      // Escort duty for a helicopter convoy: hold station 120 m off the lead transport (its guns still engage).
4173      if (man.escortHeli >= 0 && !(man.msg && this.radio.holds(man.msg, v.id, man.msgId))) {
4174        const t = this.game.vehicles.list[man.escortHeli];
4175        a.heliAlt = 35; a.heliTransit = true;
4176        this.drive(a, t.pos.x + Math.cos(t.yaw) * 120, t.pos.z - Math.sin(t.yaw) * 120);
4177        return;
4178      }
4179      if (!man.msg || !this.radio.holds(man.msg, v.id, man.msgId)) {
4180        man.msg = this.take(v, man, RadioType.CAS_REQUEST, 1150, time);
4181        if (man.msg) { man.msgId = man.msg.id; man.hasPoint = false; man.casFired = 0; man.casPasses = 0; man.casShots = this.shotsFired(v); }
4182      }
4183      let tx: number, tz: number, ty: number;
4184      if (man.msg) {
4185        const m = man.msg;
4186        tx = m.x; tz = m.z; ty = m.y;
4187        if (m.targetIdx >= 0 && v.seats[0]) this.engine.cue(v.seats[0].id, m.targetIdx, tx, ty, tz);
4188        // Executed: the target is destroyed, or two attack passes were flown with weapons fired into the area,
4189        // or four pop-ups found nothing to shoot at the mark (reported as such).
4190        if (m.targetIdx >= 0 && !this.engine.entity(m.targetIdx).alive) { this.radio.complete(m, 'target destroyed'); man.msg = null; }
4191        else if (man.casFired >= 2) { this.radio.complete(m, 'attack passes flown on the target area'); man.msg = null; }
4192        else if (man.casPasses >= 4) { this.radio.complete(m, 'searched the mark: no target found'); man.msg = null; }
4193        else if (!this.radio.extend(m, time, 150, man.mode === VMode.POPUP ? 'gunship attacking' : man.mode === VMode.HIDE ? 'gunship in position' : 'gunship en route')) {
4194          // Could not finish within the time cap: hand it back with the reason rather than hold it forever.
4195          this.radio.release(m, 'gunship could not finish in time'); man.msg = null; man.evadeUntil = time + 20;
4196        }
4197      }
4198      if (man.msg) {
4199        tx = man.msg.x; tz = man.msg.z; ty = man.msg.y;
4200      } else if (man.objective) {
4201        tx = man.objective.x; tz = man.objective.z; ty = man.objective.y;
4202        // No strike to fly and our troops are contesting the objective: a low, fast fly-by (20–30 m) over it now
4203        // and then (shock and suppression on the defenders, see flybyShock), from the hide and back.
4204        const o = man.objective;
4205        if (o.owner !== v.team && o.contestedBy === v.team && v.health > v.def.health * 0.6 && time - (man.flybyT || 0) > 50) {
4206          man.flybyT = time; man.flybyUntil = time + 14; this.stats.flybys++;
4207        }
4208        if (time < (man.flybyUntil || 0)) {
4209          const dx = tx - man.hideX, dz = tz - man.hideZ, d = Math.hypot(dx, dz) || 1;
4210          a.heliAlt = 24; a.heliTransit = true;
4211          this.drive(a, tx + (dx / d) * 160, tz + (dz / d) * 160);
4212          return;
4213        }
4214      }
4215      else { a.heliAlt = 30; this.drive(a, v.spawn.x, v.spawn.z); return; }
4216      if (!man.hasPoint || time - man.modeTime > 30 || Math.hypot(man.tx - tx, man.tz - tz) > 60) {
4217        this.pickHide(v, man, tx, ty, tz, time);
4218        man.tx = tx; man.tz = tz; man.hasPoint = true;
4219        man.setMode(VMode.TRANSIT, time);
4220      }
4221      const evading = time < man.evadeUntil;
4222      switch (man.mode) {
4223        case VMode.TRANSIT:
4224          // Nap-of-the-earth ingress (15–35 m AGL).
4225          a.heliAlt = 25; a.heliTransit = true;
4226          this.drive(a, man.hideX, man.hideZ);
4227          if (Math.hypot(man.hideX - v.pos.x, man.hideZ - v.pos.z) < 25) man.setMode(VMode.HIDE, time);
4228          break;
4229        case VMode.HIDE:
4230          a.heliAlt = 15; a.heliTransit = true;
4231          this.drive(a, man.hideX, man.hideZ);
4232          if (time - man.modeTime > 5 && !evading) man.setMode(VMode.POPUP, time);
4233          break;
4234        case VMode.POPUP:
4235          // Pop up (60–90 m), point at the target area and let the gunner / pilot fire (rocket passes dive from here).
4236          a.heliAlt = 70; a.heliTransit = true;
4237          this.drive(a, man.hideX + (tx - man.hideX) * 0.08, man.hideZ + (tz - man.hideZ) * 0.08);
4238          if (time - man.modeTime > 7 || evading) {
4239            man.setMode(VMode.HIDE, time); man.passes++;
4240            if (man.msg) { man.casPasses++; const sh = this.shotsFired(v); if (sh > man.casShots) man.casFired++; man.casShots = sh; }
4241            if (man.passes % 3 === 0) this.pickHide(v, man, tx, ty, tz, time);
4242          }
4243          break;
4244        default: man.setMode(VMode.TRANSIT, time);
4245      }
4246      if (evading) a.heliAlt = 8;
4247    }
```

`src/ai/vehicle-orchestrator.ts:4249-4264`

```ts
4249    /** Hide position 220–300 m from the target with terrain masking (≤ 2 raycasts). */
4250    private pickHide(v: VehicleLike, man: VehicleManifest, tx: number, ty: number, tz: number, time: number): void {
4251      const terrain = this.game.map.terrain;
4252      const base = Math.atan2(v.pos.x - tx, v.pos.z - tz);
4253      let bestX = tx + Math.sin(base) * 260, bestZ = tz + Math.cos(base) * 260, found = false;
4254      for (let k = 0; k < 4 && !found; k++) {
4255        const ang = base + (k - 1.5) * 0.45 + (hash01(v.id, (time | 0) + k) - 0.5) * 0.2, r = 220 + k * 25;
4256        const x = tx + Math.sin(ang) * r, z = tz + Math.cos(ang) * r;
4257        if (!terrain.inBounds(x, z, 20)) continue;
4258        if (k < 2) {
4259          const masked = !this.game.physics.losClear(tx, ty + 2, tz, x, Math.max(terrain.height(x, z), 0) + 12, z);
4260          if (masked) { bestX = x; bestZ = z; found = true; }
4261        } else if (!found) { bestX = x; bestZ = z; }
4262      }
4263      man.hideX = bestX; man.hideZ = bestZ;
4264    }
```

`src/ai/vehicle-orchestrator.ts:2916-2936`

```ts
2916    /**
2917     * Low fly-by shock: an aircraft screaming over at under 35 m AGL and 15+ m/s suppresses and shakes the morale of
2918     * exposed enemy infantry within 30 m of its track (no damage).
2919     */
2920    private flybyShock(): void {
2921      const list = this.game.vehicles.list, soldiers = this.game.soldiers, S = soldiers.length;
2922      for (let i = 0; i < list.length; i++) {
2923        const v = list[i];
2924        if (!v.alive || !v.isAircraft || !v.occupied || v.altitude > 35 || v.altitude < 4 || Math.hypot(v.vel.x, v.vel.z) < 15) continue;
2925        const n = this.grid.queryRadius(v.pos.x, v.pos.z, 30, IDS, 0, S);
2926        let hit = 0;
2927        for (let k = 0; k < n; k++) {
2928          const s = soldiers[IDS[k]];
2929          if (!s.alive || s.vehicle || s.team === v.team || !s.ai) continue;
2930          this.engine.onSuppress(s.id, 0.35, v.pos.x, v.pos.z);
2931          this.st.morale[s.id] = Math.max(0, this.st.morale[s.id] - 0.06);
2932          hit++;
2933        }
2934        if (hit) { this.stats.flybyShock += hit; this.stats.flybys++; }
2935      }
2936    }
```

| Phase | Height | Time |
|---|---|---|
| in | 25 | to within 25 of the hide |
| hide | 15 | 5 s |
| pop-up | 70 | 7 s |
| evading a missile | 8 | until `evadeUntil` |

- Hide 220 to 295 from the target. A new one after every third pop-up.
- A CAS task ends with the target dead, two firing passes, four empty pop-ups, or 150 s.
- Under 30 % hull it hands the task back and goes home.

---

# 21. Enum-less jobs: jets

## 21.1 Sortie cycle

`src/ai/vehicle-orchestrator.ts:53-59`

```ts
  53  /** Vehicle controller modes. */
  54  /** Base taxiway centreline: its distance from the runway centreline (base.js: runway u −20, taxiway u 7). */
  55  const TAXIWAY_LAT = 27;
  56  /** Where on the runway (metres from the threshold) a transport stands to load. */
  57  const LOAD_AL = 34;
  58  /** Combat-jet sortie length (s airborne) and turnaround on the ground (rearm, refuel). */
  59  const SORTIE_S = (globalThis as any).__sortieS || 210, TURNAROUND_S = 40;
```

`src/ai/vehicle-orchestrator.ts:5040-5121`

```ts
5040    /**
5041     * Combat-jet sortie cycle: after SORTIE_S airborne (fuel), or badly damaged, and not in the middle of a strike
5042     * run, it returns, lands and taxis into its hangar; there it is rearmed and refuelled (TURNAROUND_S) and sent
5043     * off again. Returns true while it has control.
5044     */
5045    private sortie(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
5046      const sm = man as any, vv = v as any;
5047      if (man.mode === VMode.RETURN || man.mode === VMode.LAND) {
5048        a.jetHold = false;
5049        this.ctlLanding(v, man, a, time);
5050        if ((man.mode as number) === VMode.PARKED) {
5051          for (const w of vv.weapons) w.refill();
5052          sm.turnUntil = time + TURNAROUND_S;
5053        }
5054        return true;
5055      }
5056      if (sm.turnUntil > 0) {
5057        // Turnaround in the hangar: engines off, brakes on.
5058        if (time < sm.turnUntil && vv.grounded > 0) { a.jetHold = true; man.setMode(VMode.PARKED, time); return true; }
5059        sm.turnUntil = 0; a.jetHold = false;
5060      }
5061      const airborne = !(vv.grounded > 0) && v.altitude > 20;
5062      // Stuck on the ground (an aborted take-off run off the end of the strip, wedged at a taxiway corner) and not
5063      // parked: after 90 s without moving 5 m the ground crew tows it back to its stand for a turnaround (not while it waits for clearance on its own stand), so it
5064      // neither holds the tower's runway slot nor blocks the aircraft queued behind it.
5065      // (Not while it waits its turn for the runway — at the hold-short point or queued on the taxiway behind one:
5066      // that is the tower's queue, and a tow back to the stand only sent it to the back of it again.)
5067      const atcQ = (this.game as any).atc, atcS = atcQ ? atcQ.side[atcQ._team(v)] : null;
5068      // (but one wedged nose to nose with another aircraft on the taxiway — 30 s held by it — is towed clear; of such a
5069      // pair only one: the other's tow frees the way)
5070      const blockBy = (a as any).gBlockBy, wedged = (a as any).gBlockT > 30 && !!blockBy && blockBy.isAircraft;
5071      const queued = !!atcS && atcS.depQ.has(v) && atcS.holder !== v && !wedged;
5072      if (wedged && blockBy.driver && blockBy.driver.ai && blockBy.driver.ai.tug) sm.gStillT = time;
5073      if (vv.grounded > 0 && man.mode !== VMode.PARKED && !a.jetHold && Math.hypot(v.pos.x - vv.spawn.x, v.pos.z - vv.spawn.z) > 25) {
5074        if (!(sm.gStillT > 0) || queued || Math.hypot(v.pos.x - sm.gStillX, v.pos.z - sm.gStillZ) > 5) { sm.gStillT = time; sm.gStillX = v.pos.x; sm.gStillZ = v.pos.z; }
5075        else if (time - sm.gStillT > (wedged ? 35 : 90)) {
5076          // A tug tows it (3 m/s, nose-first) back to its stand along the taxiway at home; at a forward strip onto
5077          // the strip's centreline near its threshold, lined up for the next departure.
5078          const sp = vv.spawn, aa = a as any, q: { x: number; z: number; yaw?: number }[] = [];
5079          const rws = this.game.map.runways || [];
5080          let rw: any = null, rd = 1e18;
5081          for (const r of rws) { const d = ((r.x0 + r.x1) / 2 - v.pos.x) ** 2 + ((r.z0 + r.z1) / 2 - v.pos.z) ** 2; if (d < rd) { rd = d; rw = r; } }
5082          if (rw && rw.team < 0 && rd < 600 * 600) {
5083            const al = 30; q.push({ x: rw.x0 + rw.dx * al, z: rw.z0 + rw.dz * al }, { x: rw.x0 + rw.dx * al, z: rw.z0 + rw.dz * al, yaw: rw.yaw });
5084          } else {
5085            const hr = rws.find((r: any) => r.team === v.team);
5086            const tr = hr ? towRoute(hr, v.pos.x, v.pos.z, sp.x, sp.z) : null;
5087            if (tr) { for (const pt of tr) q.push(pt); q.pop(); }
5088            else if (hr) {
5089              const at = (al: number, la: number) => ({ x: hr.x0 + hr.dx * al - hr.dz * la, z: hr.z0 + hr.dz * al + hr.dx * la });
5090              const t = clamp((sp.x - hr.x0) * hr.dx + (sp.z - hr.z0) * hr.dz, 30, hr.len - 30), lat = (sp.x - hr.x0) * -hr.dz + (sp.z - hr.z0) * hr.dx, sg = Math.sign(lat) || 1;
5091              const mal = clamp((v.pos.x - hr.x0) * hr.dx + (v.pos.z - hr.z0) * hr.dz, 30, hr.len - 30);
5092              q.push(at(mal, sg * TAXIWAY_LAT), at(t, sg * TAXIWAY_LAT), at(t, sg * (TAXIWAY_LAT + 13)));
5093            }
5094            q.push({ x: sp.x, z: sp.z }, { x: sp.x, z: sp.z, yaw: sp.yaw });
5095          }
5096          aa.tug = { q, i: 0, speed: 3, rate: 0.35, back: false };
5097          aa.depart = null; aa.rotateT = 0; a.landRw = null; a.landPhase = ''; a.jetMode = 0; a.jetHold = true;
5098          if (man.msg) { this.radio.release(man.msg, 'aircraft towed back to its stand'); man.msg = null; }
5099          sm.gStillT = 0; sm.airSince = -1; sm.turnUntil = time + 30;
5100          man.setMode(VMode.PARKED, time);
5101          this.stats.groundTows++;
5102          return true;
5103        }
5104      } else sm.gStillT = 0;
5105      if (!airborne) { sm.airSince = -1; return false; }
5106      if (!(sm.airSince >= 0)) { sm.airSince = time; sm.shot0 = this.pilotShots(vv); }
5107      // Fuel: SORTIE_S airborne brings it to the 30 % reserve. Ordnance: a sortie carries two loads of each of the
5108      // pilot's weapons; at 20 % left it goes home to rearm. Above both it keeps taking taskings (no idle holding).
5109      const fuel = time - sm.airSince > SORTIE_S, hurt = vv.health < vv.def.health * 0.4;
5110      const load = this.sortieLoad(vv), ord = load > 0 ? 1 - (this.pilotShots(vv) - sm.shot0) / load : 1, dry = ord <= 0.2;
5111      if (dry && !sm.dryLogged) { sm.dryLogged = true; this.stats.rtbOrdnance++; }
5112      if ((fuel || hurt || dry) && !(man.msg && man.mode === VMode.ATTACK && !hurt && !dry)) {
5113        sm.dryLogged = false;
5114        if (man.msg) { this.radio.release(man.msg, 'aircraft returning to base'); man.msg = null; }
5115        sm.airSince = -1;
5116        man.setMode(VMode.RETURN, time);
5117        this.ctlLanding(v, man, a, time);
5118        return true;
5119      }
5120      return false;
5121    }
```

`src/ai/vehicle-orchestrator.ts:5183-5189`

```ts
5183    /** Rounds fired by the pilot's own weapons (seat 0, fixed mounts) since the aircraft was built. */
5184    private pilotShots(v: any): number {
5185      let n = 0;
5186      const ms = v.def.mounts;
5187      for (let i = 0; i < ms.length; i++) if (ms[i].seat === 0 && !(ms[i].turnRate > 0)) n += v.weapons[i].shot | 0;
5188      return n;
5189    }
```

`src/ai/vehicle-orchestrator.ts:5191-5197`

```ts
5191    /** A sortie's ordnance: two loads of each of the pilot's own weapons. */
5192    private sortieLoad(v: any): number {
5193      let n = 0;
5194      const ms = v.def.mounts;
5195      for (let i = 0; i < ms.length; i++) if (ms[i].seat === 0 && !(ms[i].turnRate > 0)) n += (v.weapons[i].def.mag || 0) * 2;
5196      return n;
5197    }
```

- Home after 210 s in the air, under 40 % hull, or with 20 % of the ordnance left. 40 s turnaround.

## 21.2 Two-ship flights

`src/ai/vehicle-orchestrator.ts:5123-5150`

```ts
5123    /**
5124     * Two-ship flights: an airborne strike aircraft or fighter with no flight pairs with the nearest airborne one of
5125     * its kind on its side within 1.5 km (the lower id leads); a flight breaks up when either is down, landing or
5126     * going home. The same rule for both sides.
5127     */
5128    private jetFlights(list: VehicleLike[]): void {
5129      const up = (v: any, m: VehicleManifest) => v.alive && v.occupied && !(v.grounded > 0) && v.altitude > 30 && m.mode !== VMode.RETURN && m.mode !== VMode.LAND && m.mode !== VMode.MAYDAY;
5130      for (let i = 0; i < list.length; i++) {
5131        const m = this.manifests[i];
5132        if (m.wingLead < 0) continue;
5133        const L = list[m.wingLead], lm = this.manifests[m.wingLead];
5134        if (!up(list[i], m) || !L || !up(L, lm) || L.team !== list[i].team) { lm.hasWing = false; m.wingLead = -1; this.stats.flightsSplit++; }
5135      }
5136      for (let i = 0; i < list.length; i++) {
5137        const v = list[i], m = this.manifests[i];
5138        if ((m.archetype !== A.STRIKE_JET && m.archetype !== A.FIGHTER) || m.wingLead >= 0 || m.hasWing || !up(v, m)) continue;
5139        let best = -1, bd = 1500 * 1500;
5140        for (let j = 0; j < list.length; j++) {
5141          const o = list[j], om = this.manifests[j];
5142          if (j === i || om.archetype !== m.archetype || om.wingLead >= 0 || om.hasWing || o.team !== v.team || !up(o, om)) continue;
5143          const d = (o.pos.x - v.pos.x) ** 2 + (o.pos.z - v.pos.z) ** 2;
5144          if (d < bd) { bd = d; best = j; }
5145        }
5146        if (best < 0) continue;
5147        const lead = Math.min(i, best), wing = Math.max(i, best);
5148        this.manifests[wing].wingLead = lead; this.manifests[lead].hasWing = true; this.stats.flightsFormed++;
5149      }
5150    }
```

`src/ai/vehicle-orchestrator.ts:5152-5181`

```ts
5152    /**
5153     * Wingman: with no tasking of its own it joins its lead's — the lead's strike (its own passes on an axis swung
5154     * 40°, cleared hot by the lead's ticket) or the lead's air target — and otherwise flies a loose trail on the
5155     * lead's wing (jetMode 3). Returns true while it has control.
5156     */
5157    private flyWing(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
5158      if (man.wingLead < 0 || man.msg) return false;
5159      const L = this.game.vehicles.list[man.wingLead], lm = this.manifests[man.wingLead], la = L.driver && (L.driver as any).ai;
5160      if (!la) return false;
5161      const t = a.target;
5162      if (t && t.kind === 'vehicle' && t.isAircraft && a.targetVisible) return false; // its own fight
5163      const aa = a as any;
5164      if (lm.mode === VMode.ATTACK && lm.msg && man.archetype === A.STRIKE_JET) {
5165        const c = Math.cos(0.7), s = Math.sin(0.7);
5166        a.jetMode = 1; a.jetX = la.jetX; a.jetZ = la.jetZ;
5167        a.jetVX = la.jetVX * c - la.jetVZ * s; a.jetVZ = la.jetVX * s + la.jetVZ * c;
5168        a.artyX = la.artyX; a.artyY = la.artyY; a.artyZ = la.artyZ; a.artyUntil = time + 1;
5169        if (L.seats[0] && v.seats[0] && lm.msg.targetIdx >= 0) this.engine.cue(v.seats[0].id, lm.msg.targetIdx, lm.msg.x, lm.msg.y, lm.msg.z);
5170        if (man.mode !== VMode.ATTACK) { man.setMode(VMode.ATTACK, time); this.stats.wingStrikes++; }
5171        return true;
5172      }
5173      const lt = la.target;
5174      if (lt && lt.kind === 'vehicle' && lt.isAircraft && lt.alive && v.seats[0]) {
5175        this.engine.cue(v.seats[0].id, this.engine.index(lt), lt.pos.x, lt.pos.y, lt.pos.z);
5176        if (!aa.wingEngT || time - aa.wingEngT > 10) { aa.wingEngT = time; this.stats.wingEngages++; }
5177      }
5178      a.jetMode = 3; aa.formLead = L;
5179      man.setMode(VMode.SUPPORT, time);
5180      return true;
5181    }
```

- Pairs of one kind within 1500; the lower number leads. The wingman strikes the lead's target from an axis turned 0.7 rad, or takes the lead's air target, or trails him. A wingman with a ticket of his own flies that.

## 21.3 CAS and SEAD: strike jet

`src/ai/vehicle-orchestrator.ts:5199-5243`

```ts
5199    /**
5200     * STRIKE JET: loiter cap over the friendly side until a CAS ticket, then an
5201     * angled dive along the requester's marked vector, weapons release after a
5202     * danger-close check, pull-out with flares, back to the cap.
5203     */
5204    /**
5205     * Standoff SEAD with an anti-radiation missile: run in on the emitter, shoot from ~1.45 km (outside its 1 km
5206     * envelope) while its radar is lit, crank away while the missile flies. A radar that goes dark is held off at the
5207     * edge (the crew is displacing); after the shot or 15 s of silence the strike goes in through the gap.
5208     * Returns false once the ARM part is done (out of missiles, or finished): the caller falls back to its tasking.
5209     */
5210    private armSead(v: VehicleLike, man: VehicleManifest, a: AgentLike, e: any, time: number): boolean {
5211      const sm = man as any, ws = (v as any).weapons as any[];
5212      let w: any = null;
5213      for (let i = 0; i < ws.length; i++) if (ws[i].def.homing === 'arm') { w = ws[i]; break; }
5214      if (!w) return false;
5215      if (sm.armE !== e) { sm.armE = e; sm.armShot0 = w.shot | 0; sm.armAt = 0; sm.armDarkT = 0; this.stats.armRuns++; }
5216      if ((w.shot | 0) > sm.armShot0) { sm.armShot0 = w.shot | 0; sm.armAt = time; this.stats.armShots++; }
5217      const dx = e.pos.x - v.pos.x, dz = e.pos.z - v.pos.z, d = Math.max(1, Math.hypot(dx, dz)), ux = dx / d, uz = dz / d;
5218      const side = (v.id & 1) ? 1 : -1;
5219      (a as any).armT = null;
5220      a.jetMode = 2; a.jetAlt = 230; a.artyUntil = 0;
5221      if (sm.armAt && time - sm.armAt < 9) {
5222        // Crank: 70° off the line, keeping the emitter in view, while the missile flies.
5223        const cx = -uz * side, cz = ux * side;
5224        a.jetX = v.pos.x + (cx * 0.94 - ux * 0.34) * 900; a.jetZ = v.pos.z + (cz * 0.94 - uz * 0.34) * 900;
5225        a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw);
5226        return true;
5227      }
5228      if (sm.armAt) { sm.seadDone = e; sm.sead = null; sm.seadPasses = 0; sm.armE = null; return false; }   // shot taken: go in now
5229      if (w.ammo <= 0) return false;
5230      if (e.radarOn === false && d < 1650) {
5231        // Dark: orbit at the edge of its envelope, waiting for it to light up; after 15 s, take the gap.
5232        if (!sm.armDarkT) sm.armDarkT = time;
5233        if (time - sm.armDarkT > 15) { sm.seadDone = e; sm.sead = null; sm.armE = null; return false; }
5234        const R = 1500, cx = -uz * side, cz = ux * side;
5235        a.jetX = e.pos.x - ux * R + cx * 500; a.jetZ = e.pos.z - uz * R + cz * 500;
5236      } else {
5237        sm.armDarkT = 0;
5238        a.jetX = e.pos.x; a.jetZ = e.pos.z;
5239        if (d < 1600) (a as any).armT = e;
5240      }
5241      a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw);
5242      return true;
5243    }
```

`src/ai/vehicle-orchestrator.ts:5245-5330`

```ts
5245    private ctlStrikeJet(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
5246      (a as any).armT = null;
5247      if (this.sortie(v, man, a, time)) return;
5248      (a as any).formLead = null;
5249      const terrain = this.game.map.terrain;
5250      if (!man.msg || !this.radio.holds(man.msg, v.id, man.msgId)) {
5251        man.msg = null;
5252        if (time > man.evadeUntil) {
5253          // (anywhere on the map: a strike aircraft with fuel and ordnance takes the next tasking instead of holding)
5254          man.msg = this.take(v, man, RadioType.CAS_REQUEST, 2600, time);
5255          // Under an enemy base's SAM umbrella: not a job for a strike aircraft (hand it back for artillery).
5256          const AS0 = (this.game as any).airspace;
5257          if (man.msg && AS0 && AS0.threatAt(v.team, man.msg.x, man.msg.z, ['base']) > 0.5) {
5258            this.radio.release(man.msg, 'target under enemy base air defence'); man.msg = null; man.evadeUntil = time + 12; AS0.stats.casHeld++;
5259          }
5260          if (man.msg) { man.msgId = man.msg.id; man.passes = 0; (man as any).passBase = (a as any).cas ? (a as any).cas.passes : 0; man.setMode(VMode.ATTACK, time); }
5261        }
5262      }
5263      if (!man.msg && this.flyWing(v, man, a, time)) return;
5264      if (man.msg && man.mode === VMode.ATTACK) {
5265        const m = man.msg;
5266        if (m.targetIdx >= 0) {
5267          const e = this.engine.entity(m.targetIdx);
5268          if (!e.alive) { this.radio.complete(m, 'target destroyed'); man.msg = null; man.setMode(VMode.LOITER, time); return; }
5269          m.x = e.pos.x; m.y = e.pos.y; m.z = e.pos.z;
5270          if (v.seats[0]) this.engine.cue(v.seats[0].id, m.targetIdx, m.x, m.y, m.z);
5271        }
5272        // Danger close: abort the run if friendlies are at the impact point; the second time it is called off
5273        // (the requester hears why) instead of being picked up and aborted again until it times out.
5274        if (this.friendliesNear(v.team, m.x, m.z, 25) > 0) {
5275          if (m.handbacks >= 1) this.radio.callOff(m, 'friendlies too close to the target', time);
5276          else this.radio.release(m, 'run aborted: friendlies at the target');
5277          man.msg = null; man.evadeUntil = time + 15; man.setMode(VMode.LOITER, time);
5278          a.jetMode = 0; return;
5279        }
5280        if (!this.radio.extend(m, time, 120, man.passes > 0 ? `strike run ${man.passes + 1} of 3` : 'strike aircraft inbound')) {
5281          this.radio.release(m, 'aircraft could not complete the runs in time'); man.msg = null; man.evadeUntil = time + 20; man.setMode(VMode.LOITER, time); a.jetMode = 0; return;
5282        }
5283        const vlen = Math.hypot(m.vx, m.vz);
5284        a.jetMode = 1; a.jetX = m.x; a.jetZ = m.z;
5285        // SEAD: a known enemy SAM / SPAAG covering the target is attacked first (it would shoot the strike down on
5286        // its run). Its passes do not count toward the tasking's three.
5287        const AS = (this.game as any).airspace, sm = man as any, Cs = (a as any).cas;
5288        if (AS) {
5289          AS.noteWork(v.team, m.x, m.z);
5290          if (!sm.sead || !sm.sead.alive || time > sm.seadUntil) {
5291            const sv = AS.coverBy(v.team, m.x, m.z);
5292            if (sv && sv !== sm.seadDone) { sm.sead = sv; sm.seadUntil = time + 60; AS.stats.sead++; } else sm.sead = null;
5293          }
5294          if (sm.sead && sm.sead.alive && this.armSead(v, man, a, sm.sead, time)) {
5295            this.radio.extend(m, time, 120, 'SEAD: anti-radiation shot on the enemy SAM radar');
5296            return;
5297          }
5298          if (sm.sead && sm.sead.alive) {
5299            const e = sm.sead;
5300            a.jetX = e.pos.x; a.jetZ = e.pos.z; a.artyX = e.pos.x; a.artyY = e.pos.y; a.artyZ = e.pos.z; a.artyUntil = time + 1;
5301            a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw); a.jetAlt = 220;
5302            if (Cs && Cs.passes - sm.passBase > man.passes) { sm.passBase = Cs.passes - man.passes; sm.seadPasses = (sm.seadPasses || 0) + 1; }
5303            if (sm.seadPasses >= 2) { sm.seadDone = e; sm.sead = null; sm.seadPasses = 0; }
5304            this.radio.extend(m, time, 120, 'suppressing enemy air defence first');
5305            return;
5306          } else if (sm.sead) { sm.seadDone = sm.sead; sm.sead = null; sm.seadPasses = 0; }
5307        }
5308        a.jetVX = vlen > 1 ? m.vx / vlen : Math.sin(v.yaw); a.jetVZ = vlen > 1 ? m.vz / vlen : Math.cos(v.yaw);
5309        a.jetAlt = 220;
5310        a.artyX = m.x; a.artyY = m.y; a.artyZ = m.z; a.artyUntil = time + 1;
5311        const d = Math.hypot(m.x - v.pos.x, m.z - v.pos.z);
5312        if (d < 500) this.radio.addDangerZone(v.team, m.x, m.z, 22, time + 6, time);
5313        if (time < a.jetPullUntil && d < 300) this.flares(v, time);
5314        // Passes are counted by the pilot's attack (cas.js: a dive through the release window to the pull-out).
5315        const C = (a as any).cas;
5316        if (C && C.passes - (man as any).passBase > man.passes) {
5317          man.passes = C.passes - (man as any).passBase;
5318          if (man.passes >= 3) { this.radio.complete(m, 'strike delivered (3 runs)'); man.msg = null; man.setMode(VMode.LOITER, time); this.stats.casChained++; }
5319        }
5320        return;
5321      }
5322      // Loiter cap between the nearest friendly flag and the front.
5323      man.setMode(VMode.LOITER, time);
5324      const f = man.objective;
5325      a.jetMode = 0; a.jetAlt = 250; a.artyUntil = 0;
5326      const own = this.nearestOwnFlag(v);
5327      a.jetX = f ? (own ? (f.x + own.x) / 2 : f.x) : 0;
5328      a.jetZ = f ? (own ? (f.z + own.z) / 2 : f.z) : 0;
5329      void terrain;
5330    }
```

| Rule | Value |
|---|---|
| Takes | CAS requests within 2600 |
| Gives back | target under the enemy base's air defence; own men within 25 of it (the second time it is called off) |
| Air defence over the target | attacked first: 60 s, 2 passes, or the anti-radiation shot |
| Anti-radiation shot | under 1600; then 9 s turned 70° away; a dark radar is waited for 15 s |
| Done | target dead, or 3 passes |
| Idle | loiter at 250 between our nearest flag and the front |

- **[GAP]** `ctlStrikeJet`: the comment says "anywhere on the map"; the range is 2600.
- Suppression of air defence exists only on the way to a CAS task. No request, no SEAD.

The attack itself:

`src/ai/cas.js:1-131`

```js
   1  /**
   2   * Four-stage close-air-support attack for a fixed-wing aircraft on a marked point (a.jetX / a.jetZ, attack vector
   3   * a.jetVX / a.jetVZ), per pass:
   4   *   0 IP       — to an initial point on the attack axis, 1.3–1.7 km slant range out, at 220–320 m above the ground;
   5   *                the map is only ~2.3 km across, so the axis is swung (±20° steps) until the IP is inside it, and
   6   *                the offset shortened to what fits (never under 800 m);
   7   *   1 roll-in  — from the IP toward the target at IP height until the target sits at the pilot's dive angle;
   8   *   2 dive     — 18–28° on the ballistic aim point (CCIP: the fixed gun / rockets' time of flight and drop, plus
   9   *                the target's own motion; bombs release on their predicted impact in operateMount); weapons free
  10   *                only inside the release window, sized to the weapon: 0.95× its range in to ~0.4× (a.casRelease);
  11   *                pull-out below that or under 70 m above the ground;
  12   *   3 egress   — off the target 35° from the attack heading, climbing to above 260 m AGL with flares, then round
  13   *                to a new IP on an axis swung ±40° (no two passes down the same line).
  14   * Pilot variation (IP range / height, dive angle, release range) comes from the aircraft and the pass number,
  15   * not from its side. No allocation (state on the agent).
  16   */
  17  const D2R = Math.PI / 180;
  18  const STAGES = ['ip', 'rollIn', 'dive', 'egress'];
  19
  20  function h01(a, b) { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); }
  21
  22  /** Inside the map (with a margin)? */
  23  function inside(x, z, half) { return Math.abs(x) < half && Math.abs(z) < half; }
  24
  25  function planIP(C, ux, uz, mx, mz, half) {
  26    const horiz = Math.sqrt(Math.max(1e6, C.ipD * C.ipD - C.ipAlt * C.ipAlt));
  27    let bestD = 0, bx = ux, bz = uz;
  28    // Swing the axis until the IP fits; otherwise the direction with the most room, shortened to fit.
  29    for (let k = 0; k < 18; k++) {
  30      const ang = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 20 * D2R, c = Math.cos(ang), s = Math.sin(ang);
  31      const dx = ux * c - uz * s, dz = ux * s + uz * c;
  32      // IP = mark − d·D must stay inside ±half on both axes.
  33      let room = horiz;
  34      if (dx > 1e-3) room = Math.min(room, (mx + half) / dx); else if (dx < -1e-3) room = Math.min(room, (half - mx) / -dx);
  35      if (dz > 1e-3) room = Math.min(room, (mz + half) / dz); else if (dz < -1e-3) room = Math.min(room, (half - mz) / -dz);
  36      if (room >= horiz) { bestD = horiz; bx = dx; bz = dz; break; }
  37      if (room > bestD) { bestD = room; bx = dx; bz = dz; }
  38    }
  39    bestD = Math.max(800, bestD);
  40    C.ux = bx; C.uz = bz;
  41    C.ix = mx - bx * bestD; C.iz = mz - bz * bestD;
  42    if (!inside(C.ix, C.iz, half)) { C.ix = Math.max(-half, Math.min(half, C.ix)); C.iz = Math.max(-half, Math.min(half, C.iz)); }
  43    C.ipHoriz = bestD;
  44  }
  45
  46  /**
  47   * One frame of the attack: writes the wanted flight direction to out and returns the throttle. `gun` is the
  48   * pilot's fixed forward weapon definition (null: bombs / none).
  49   */
  50  export function casRun(a, v, t, visible, agl, ground, time, half, terrain, gun, out, stats) {
  51    const p = v.pos, mx = a.jetX, mz = a.jetZ;
  52    let C = a.cas;
  53    if (!C || Math.hypot(C.mx - mx, C.mz - mz) > 150) {
  54      const n = C ? C.passes : 0;
  55      C = a.cas = { mx, mz, stage: 0, passes: n, ipD: 0, ipAlt: 0, dive: 0, relMax: 0, ux: 0, uz: 0, ix: 0, iz: 0, ipHoriz: 0, side: 1, flareAt: 0, at: time };
  56      reroll(C, v.id);
  57      planIP(C, a.jetVX || Math.sin(v.yaw), a.jetVZ || Math.cos(v.yaw), mx, mz, half - 150);
  58      count(stats, 'casPlans');
  59    }
  60    const ty = Math.max(terrain.height(mx, mz), 0);
  61    // Aim point: a visible ground target near the mark, else the mark.
  62    let ax = mx, ay = ty + 1, az = mz, avx = 0, avy = 0, avz = 0;
  63    if (visible && t && !t.isAircraft && (t.pos.x - mx) ** 2 + (t.pos.z - mz) ** 2 < 150 * 150) {
  64      ax = t.pos.x; ay = t.pos.y + 1; az = t.pos.z;
  65      if (t.vel) { avx = t.vel.x; avy = 0; avz = t.vel.z; } else if (t.moveX !== undefined) { avx = t.moveX; avz = t.moveZ; }
  66    }
  67    const dx = ax - p.x, dz = az - p.z, flat = Math.hypot(dx, dz) || 1, slant = Math.hypot(flat, p.y - ay);
  68    a.casRelease = false;
  69    let throttle = 0.85;
  70    switch (C.stage) {
  71      case 0: {
  72        const ix = C.ix - p.x, iz = C.iz - p.z, id = Math.hypot(ix, iz) || 1;
  73        out.set(ix / id, Math.max(-0.3, Math.min(0.4, (ground + C.ipAlt - p.y) * 0.01)), iz / id);
  74        if (id < 350 || (time - C.at > 70 && flat > 900)) go(C, 1, time, stats);
  75        break;
  76      }
  77      case 1: {
  78        out.set(dx / flat, Math.max(-0.3, Math.min(0.3, (ground + C.ipAlt - p.y) * 0.01)), dz / flat);
  79        if (Math.atan2(p.y - ay, flat) >= C.dive) go(C, 2, time, stats);
  80        else if (flat < 450) { go(C, 3, time, stats); count(stats, 'casShallowAbort'); }
  81        break;
  82      }
  83      case 2: {
  84        // CCIP / lead: time of flight of the fixed weapon (gun or rockets), its drop, and the target's motion.
  85        const tof = gun ? slant / Math.max(150, (gun.speed || gun.mv || 900) + Math.hypot(v.vel.x, v.vel.y, v.vel.z)) : 0;
  86        const drop = gun ? 0.5 * (gun.gravity || (gun.type === 'hitscan' ? 0 : 9.81)) * tof * tof : 0;
  87        out.set(dx + avx * tof, ay + avy * tof + drop - p.y, dz + avz * tof);
  88        // Dive angle held between 18° and 28°.
  89        const ang = Math.atan2(-out.y, flat);
  90        if (ang < 18 * D2R) out.y = -Math.tan(18 * D2R) * flat; else if (ang > 28 * D2R) out.y = -Math.tan(28 * D2R) * flat;
  91        throttle = 0.7;
  92        // Release window sized to the weapon: from its range (×0.95) in to ~40 % of it (gun 650 m, rockets 550 m,
  93        // bombs 900 m). A fixed 450–1350 m window left a rocket pass ~1 s of shooting: CAS that never hit anything.
  94        const rng = gun ? (gun.range || 600) : 900, relMax = Math.min(C.relMax, rng * 0.95), relMin = Math.max(200, Math.min(420, rng * 0.4));
  95        a.casRelease = slant <= relMax && slant >= relMin;
  96        if (a.casRelease && !C.inWin) { C.inWin = true; count(stats, 'casReleaseWindows'); }
  97        if (a.casRelease) C.relT = (C.relT || 0) + 1;
  98        if (slant < relMin - 20 || agl < 70) { C.passes++; C.inWin = false; go(C, 3, time, stats); count(stats, 'casPasses'); }
  99        break;
 100      }
 101      default: {
 102        // Egress: 35° off the attack heading (alternating sides), climbing, flares for the first few seconds.
 103        const hx = C.ux, hz = C.uz, c = Math.cos(0.61 * C.side), s = Math.sin(0.61 * C.side);
 104        out.set(hx * c - hz * s, 0.45, hx * s + hz * c);
 105        throttle = 1;
 106        if (time - C.at < 6 && time > C.flareAt && v.deployFlares && v.deployFlares(time)) { C.flareAt = time + 2.4; count(stats, 'casEgressFlares'); }
 107        if ((agl > 260 && flat > 1100) || time - C.at > 40) {
 108          // Next pass: a new axis swung ±40° and fresh pilot numbers.
 109          const sw = 0.7 * C.side, cs = Math.cos(sw), sn = Math.sin(sw);
 110          reroll(C, v.id + C.passes * 7);
 111          planIP(C, C.ux * cs - C.uz * sn, C.ux * sn + C.uz * cs, mx, mz, half - 150);
 112          C.side = -C.side;
 113          go(C, 0, time, stats);
 114        }
 115      }
 116    }
 117    return throttle;
 118  }
 119
 120  function reroll(C, seed) {
 121    // (IP 1.3–1.7 km out at 220–320 m: the map is ~2.3 km across and the old 2.2–2.8 km / 320–480 m pattern spent a
 122    // minute per pass high in the enemy's SAM cover)
 123    C.ipD = 1300 + h01(seed, 1) * 400;
 124    C.ipAlt = 220 + h01(seed, 2) * 100;
 125    C.dive = (18 + h01(seed, 3) * 10) * D2R;
 126    C.relMax = 900 + h01(seed, 4) * 450;
 127  }
 128
 129  function go(C, stage, time, stats) { C.stage = stage; C.at = time; count(stats, 'cas_' + STAGES[stage]); }
 130
 131  function count(stats, k) { if (stats) { const b = stats.cas || (stats.cas = {}); b[k] = (b[k] || 0) + 1; } }
```

## 21.4 Fighter: patrol and interception

`src/ai/vehicle-orchestrator.ts:5332-5368`

```ts
5332    /**
5333     * FIGHTER: combat air patrol over the front at altitude, intercepting
5334     * hostile air in priority order (fighter → strike jet → attack helicopter →
5335     * transport helicopter) with throttle managed for energy.
5336     */
5337    private ctlFighter(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): void {
5338      if (this.sortie(v, man, a, time)) return;
5339      (a as any).formLead = null;
5340      const t = a.target;
5341      // No chasing over the enemy's SAMs: a target deep in known enemy SAM cover (more than one launcher's worth,
5342      // and further in than we are) is left to it; the fighter goes back to its CAP station.
5343      const AS0 = (this.game as any).airspace;
5344      const deep = !!(t && AS0 && t.kind === 'vehicle' && t.isAircraft && AS0.threatAt(v.team, t.pos.x, t.pos.z, ['sam', 'base']) > 1.1
5345        && AS0.threatAt(v.team, t.pos.x, t.pos.z, ['sam', 'base']) > AS0.threatAt(v.team, v.pos.x, v.pos.z, ['sam', 'base']) - 0.2);
5346      if (deep) { (a as any).noChase = time + 4; (man as any).bugOuts = ((man as any).bugOuts || 0) + 1; AS0.stats.bugOuts = (AS0.stats.bugOuts || 0) + 1; }
5347      if (t && !deep && t.kind === 'vehicle' && t.isAircraft) {
5348        // In sight: the pilot's BFM (jetMode 0 → bfm.js). Not in sight (a radar / radio contact): intercept course to
5349        // where it is, at its height (jetMode 2 is a point-to-point leg; it was also used for the fight itself, so
5350        // fighters flew to the contact point instead of fighting).
5351        if (a.targetVisible) a.jetMode = 0;
5352        else { a.jetMode = 2; a.jetX = t.pos.x; a.jetZ = t.pos.z; a.jetVX = Math.sin(v.yaw); a.jetVZ = Math.cos(v.yaw); a.jetAlt = Math.max(150, t.altitude); }
5353        man.setMode(VMode.ATTACK, time); return;
5354      }
5355      if (this.flyWing(v, man, a, time)) return;
5356      man.setMode(VMode.LOITER, time);
5357      const f = man.objective;
5358      a.jetMode = 0; a.jetAlt = 300;
5359      // Combat air patrol (airspace.js): the contested sky that matters most — where hostile aircraft have been,
5360      // over friendly strike work, near the front — outside known enemy SAM cover. Re-picked every 20 s.
5361      const AS = (this.game as any).airspace, sm = man as any;
5362      if (AS && (!(sm.capT > time) || !sm.capP)) {
5363        const P = sm.capP || (sm.capP = [0, 0]);
5364        if (AS.capPoint(v.team, P, v.pos.x, v.pos.z)) { sm.capT = time + 20; AS.stats.capMoves++; } else sm.capP = null;
5365      }
5366      if (sm.capP) { a.jetX = sm.capP[0]; a.jetZ = sm.capP[1]; }
5367      else { a.jetX = f ? f.x : 0; a.jetZ = f ? f.z : 0; }
5368    }
```

`src/ai/bfm.js:1-70`

```js
   1  /**
   2   * Basic fighter manoeuvres for an aircraft engaging aircraft `t` (no allocation; both sides fly the same rules).
   3   * Geometry from velocities (an aircraft's nose ≈ its velocity vector):
   4   *   ATA — antenna train angle: own nose to the line of sight (0 = target dead ahead);
   5   *   AA  — aspect angle at the target: its tail to the line of sight from it back to us (0 = we sit on its six);
   6   *   threat — the target's nose on us (its own ATA to us).
   7   * Choice, in order:
   8   *   defensive — its nose on us inside 1.2 km while we are not on its six: a break turn across its line of sight,
   9   *               full power; if it is close behind (< 450 m) and we cannot out-turn it, rolling scissors: power back,
  10   *               reversing the turn every ~2.5 s with a climbing / descending roll so it flies out in front;
  11   *   high yo-yo — closing fast (> 70 m/s) with a large ATA inside 900 m: pull up out of its plane to bleed speed and
  12   *               cut across inside its turn without overshooting;
  13   *   low yo-yo  — target far ahead (> 1.1 km) and turning: drop the nose below its plane to gain speed and close;
  14   *   lag pursuit — inside 900 m with closure > 45 m/s: aim behind it (stays out of the overshoot, keeps the range);
  15   *   lead pursuit — inside 1.2 km: aim where a gun round will meet it (time of flight at 900 m/s);
  16   *   pure pursuit — otherwise, nose on it.
  17   * Writes the wanted flight direction to out (unnormalised THREE.Vector3) and returns the throttle (0..1).
  18   */
  19  const NAMES = ['pure', 'lead', 'lag', 'hiYoyo', 'loYoyo', 'defBreak', 'scissors'];
  20
  21  export function bfm(a, v, t, time, out, stats) {
  22    const p = v.pos, q = t.pos, vv = v.vel, tv = t.vel || vv;
  23    const rx = q.x - p.x, ry = q.y - p.y, rz = q.z - p.z, R = Math.hypot(rx, ry, rz) || 1;
  24    const lx = rx / R, ly = ry / R, lz = rz / R;
  25    const vs = Math.hypot(vv.x, vv.y, vv.z) || 1, ts = Math.hypot(tv.x, tv.y, tv.z) || 1;
  26    const ata = Math.acos(clamp1((vv.x * lx + vv.y * ly + vv.z * lz) / vs));
  27    // Its nose on us: angle between its velocity and the line from it to us.
  28    const threat = Math.acos(clamp1(-(tv.x * lx + tv.y * ly + tv.z * lz) / ts));
  29    // Aspect: angle between its tail (−velocity) and the line from it to us; small = we are behind it.
  30    const aspect = Math.acos(clamp1((tv.x * lx + tv.y * ly + tv.z * lz) / ts));
  31    const closure = -((tv.x - vv.x) * lx + (tv.y - vv.y) * ly + (tv.z - vv.z) * lz);
  32    let mode = 0, throttle = 1;
  33    if (threat < 0.52 && R < 1200 && aspect > 1.2) {
  34      // Defensive: break across its line of sight (the side we are already turning to), or scissors close in.
  35      const side = (vv.x * lz - vv.z * lx) >= 0 ? 1 : -1;
  36      if (R < 450) {
  37        mode = 6;
  38        if (!(a.bfmRevAt > time)) { a.bfmRevAt = time + 2.2 + ((v.id * 0.37) % 1) * 0.8; a.bfmSide = -(a.bfmSide || side); }
  39        out.set(-lz * a.bfmSide + vv.x / vs * 0.4, (a.bfmSide > 0 ? 0.35 : -0.2), lx * a.bfmSide + vv.z / vs * 0.4);
  40        throttle = 0.35;
  41      } else {
  42        mode = 5;
  43        out.set(-lz * side, -0.1, lx * side);
  44      }
  45    } else if (closure > 70 && ata > 0.7 && R < 900) {
  46      mode = 3; out.set(lx, Math.max(ly, 0) + 0.6, lz); throttle = 0.6;
  47    } else if (R > 1100 && ata > 0.35 && ts > 30 && Math.abs(angleOff(tv, vv)) > 0.5) {
  48      mode = 4; out.set(lx, ly - 0.3, lz);
  49    } else if (R < 900 && closure > 45) {
  50      mode = 2;
  51      out.set(q.x - tv.x * 1.2 - p.x, q.y - tv.y * 1.2 - p.y, q.z - tv.z * 1.2 - p.z);
  52      throttle = 0.55;
  53    } else if (R < 1200) {
  54      mode = 1;
  55      const tof = R / 900;
  56      out.set(rx + tv.x * tof, ry + tv.y * tof + 0.5 * 9.81 * tof * tof, rz + tv.z * tof);
  57    } else {
  58      out.set(rx, ry, rz);
  59    }
  60    if (a.bfmMode !== mode) { a.bfmMode = mode; if (stats) { const b = stats.bfm || (stats.bfm = {}); b[NAMES[mode]] = (b[NAMES[mode]] || 0) + 1; } }
  61    return throttle;
  62  }
  63
  64  function clamp1(x) { return x < -1 ? -1 : x > 1 ? 1 : x; }
  65
  66  /** Horizontal heading difference between two velocities (radians, signed). */
  67  function angleOff(a, b) {
  68    const d = Math.atan2(a.x, a.z) - Math.atan2(b.x, b.z);
  69    return Math.atan2(Math.sin(d), Math.cos(d));
  70  }
```

Where it patrols, and what covers a target:

`src/ai/airspace.js:1-219`

```js
   1  /**
   2   * Airspace control: who owns the sky where, for both sides alike (updated once a second).
   3   *
   4   * The map is split into a grid of cells. Each side's score in a cell comes from:
   5   *   - its fighters in the air (each one covers ~700 m around it, falling off with distance);
   6   *   - its ground-based air defence (base SAM sites, SAM launchers, SPAAGs), over their engagement range.
   7   * Control of a cell for a side = its score minus the enemy's. A cell is held (air superiority) above +0.35,
   8   * denied below -0.35, contested between.
   9   *
  10   * Each side only knows the enemy air defence it has seen: base SAM sites are known from the start; SAM and
  11   * SPAAG vehicles once a friendly has observed them (the observation board, last 120 s).
  12   *
  13   * What it drives:
  14   *   - capPoint(team): fighter combat air patrol station. The contested cell that matters most (enemy air seen there
  15   *     recently, friendly strike work under way, near the front), outside known enemy SAM cover. Both sides' CAPs
  16   *     push into the same contested sky, which is where the dogfights happen.
  17   *   - threatAt / coverBy: known enemy air defence over a point (strike tasking, SEAD, routing).
  18   *   - steer(): a flight direction bent round known SAM / SPAAG cover the aircraft does not need to enter.
  19   *   - superiority[team]: share of the contested front the side holds (telemetry, the air ledger).
  20   */
  21  const N = 12;
  22  const FIGHTER_R = 700;
  23
  24  export class Airspace {
  25    constructor(game) {
  26      this.game = game;
  27      const half = game.map.terrain.half;
  28      this.half = half; this.cell = (half * 2) / N;
  29      this.control = [new Float32Array(N * N), new Float32Array(N * N)];
  30      /** Recent enemy air activity per cell for each side (decays): where hostile aircraft have been. */
  31      this.hostile = [new Float32Array(N * N), new Float32Array(N * N)];
  32      /** Friendly strike work per cell (CAS targets being worked). */
  33      this.work = [new Float32Array(N * N), new Float32Array(N * N)];
  34      /** Known enemy air defence for each side: { x, z, r, v (vehicle or null), kind }. */
  35      this.threats = [[], []];
  36      this.superiority = [0, 0];
  37      this.stats = { samples: 0, held: [0, 0], denied: [0, 0], contested: 0, capMoves: 0, sead: 0, reroutes: 0, casHeld: 0 };
  38      this._t = 0;
  39      this._rev = [new Map(), new Map()];
  40      this._bases = [];
  41      for (const b of game.map.bases || []) for (const s of b.sams || []) this._bases.push({ x: s.x, z: s.z, team: s.team });
  42    }
  43
  44    idx(x, z) {
  45      const i = Math.min(N - 1, Math.max(0, Math.floor((x + this.half) / this.cell)));
  46      const j = Math.min(N - 1, Math.max(0, Math.floor((z + this.half) / this.cell)));
  47      return j * N + i;
  48    }
  49    cx(k) { return -this.half + ((k % N) + 0.5) * this.cell; }
  50    cz(k) { return -this.half + (Math.floor(k / N) + 0.5) * this.cell; }
  51
  52    update(dt) {
  53      if ((this._t -= dt) > 0) return;
  54      this._t = 1;
  55      const g = this.game, list = g.vehicles.list, time = g.time;
  56      // Known enemy air defence for each side.
  57      for (let s = 0; s < 2; s++) {
  58        const T = this.threats[s]; T.length = 0;
  59        for (const b of this._bases) if (b.team !== s) T.push({ x: b.x, z: b.z, r: 460, v: null, kind: 'base' });
  60        for (const v of list) {
  61          if (!v.alive || v.team === s || v.team < 0) continue;
  62          const ty = v.def.type;
  63          if (ty !== 'sam' && ty !== 'spaag') continue;
  64          if (!v.occupied && ty === 'sam') continue;
  65          if (!this._seen(s, v, time)) continue;
  66          T.push({ x: v.pos.x, z: v.pos.z, r: ty === 'sam' ? 950 : 650, v, kind: ty });
  67        }
  68      }
  69      // Scores.
  70      const C0 = this.control[0], C1 = this.control[1];
  71      C0.fill(0);
  72      for (const v of list) {
  73        if (!v.alive || !v.isAircraft || !v.occupied || v.grounded > 0 || v.altitude < 15) continue;
  74        const fighter = v.weapons && v.weapons.some((w) => w.def.homing === 'air');
  75        const sg = v.team === 0 ? 1 : -1;
  76        if (fighter) this._splat(C0, v.pos.x, v.pos.z, FIGHTER_R, sg * (v.def.kind === 'jet' ? 1 : 0.4));
  77        // Hostile air activity, seen by the other side.
  78        const H = this.hostile[1 - v.team];
  79        H[this.idx(v.pos.x, v.pos.z)] = Math.min(4, H[this.idx(v.pos.x, v.pos.z)] + (fighter ? 1 : 0.6));
  80      }
  81      for (let s = 0; s < 2; s++) {
  82        // Ground-based air defence (true positions: it covers its sky whether the enemy knows it or not).
  83        for (const b of this._bases) if (b.team === s) this._splat(C0, b.x, b.z, 460, s === 0 ? 0.9 : -0.9);
  84        for (const v of list) {
  85          if (!v.alive || v.team !== s || !v.occupied) continue;
  86          const ty = v.def.type;
  87          if (ty === 'sam') this._splat(C0, v.pos.x, v.pos.z, 950, s === 0 ? 0.8 : -0.8);
  88          else if (ty === 'spaag') this._splat(C0, v.pos.x, v.pos.z, 650, s === 0 ? 0.5 : -0.5);
  89        }
  90        const H = this.hostile[s], W = this.work[s];
  91        for (let k = 0; k < N * N; k++) { H[k] *= 0.97; W[k] *= 0.9; }
  92      }
  93      for (let k = 0; k < N * N; k++) C1[k] = -C0[k];
  94      // Superiority: share of cells held, among the cells that are not deep in either side's base cover.
  95      let held0 = 0, held1 = 0, cont = 0, tot = 0;
  96      for (let k = 0; k < N * N; k++) {
  97        const c = C0[k];
  98        if (Math.abs(c) > 2.2) continue; // (a base's own sky)
  99        tot++;
 100        if (c > 0.35) held0++; else if (c < -0.35) held1++; else cont++;
 101      }
 102      this.superiority[0] = tot ? held0 / tot : 0; this.superiority[1] = tot ? held1 / tot : 0;
 103      this.stats.samples++; this.stats.held[0] += held0; this.stats.held[1] += held1; this.stats.contested += cont;
 104    }
 105
 106    _splat(F, x, z, r, w) {
 107      const c = this.cell, n = Math.ceil(r / c);
 108      const ci = Math.floor((x + this.half) / c), cj = Math.floor((z + this.half) / c);
 109      for (let j = cj - n; j <= cj + n; j++) {
 110        if (j < 0 || j >= N) continue;
 111        for (let i = ci - n; i <= ci + n; i++) {
 112          if (i < 0 || i >= N) continue;
 113          const k = j * N + i, d = Math.hypot(this.cx(k) - x, this.cz(k) - z);
 114          if (d < r) F[k] += w * (1 - (d / r) * 0.6);
 115        }
 116      }
 117    }
 118
 119    /** Side s heard vehicle v's radar (a lock on one of its aircraft). */
 120    reveal(s, v, time) { this._rev[s].set(v, time); }
 121
 122    /** Has side s observed vehicle v recently (the observation board, or its radar emissions)? */
 123    _seen(s, v, time) {
 124      const rv = this._rev[s].get(v);
 125      if (rv !== undefined && time - rv < 120) return true;
 126      const B = this.game.ai && this.game.ai.board;
 127      if (!B) return true;
 128      for (let i = 0; i < B.cap; i++) if (B.team[i] === s && time - B.last[i] < 120 && (B.x[i] - v.pos.x) ** 2 + (B.z[i] - v.pos.z) ** 2 < 80 * 80) return true;
 129      return false;
 130    }
 131
 132    /** Air control at (x, z) for team (-ve: the enemy owns it). */
 133    controlAt(team, x, z) { return this.control[team][this.idx(x, z)]; }
 134
 135    /** Known enemy air defence over (x, z): 0 none, ~1 inside one launcher's cover, more for overlapping cover. */
 136    threatAt(team, x, z, kinds) {
 137      let s = 0;
 138      for (const t of this.threats[team]) {
 139        if (kinds && !kinds.includes(t.kind)) continue;
 140        const d = Math.hypot(t.x - x, t.z - z);
 141        if (d < t.r) s += 1 - (d / t.r) * 0.5;
 142      }
 143      return s;
 144    }
 145
 146    /** The known enemy SAM / SPAAG vehicle covering (x, z) (a SEAD target), or null. */
 147    coverBy(team, x, z) {
 148      let best = null, bd = 1e9;
 149      for (const t of this.threats[team]) {
 150        if (!t.v || !t.v.alive) continue;
 151        const d = Math.hypot(t.x - x, t.z - z);
 152        if (d < t.r && d < bd) { bd = d; best = t.v; }
 153      }
 154      return best;
 155    }
 156
 157    /** A friendly strike aircraft is working a target at (x, z) (the CAP covers it). */
 158    noteWork(team, x, z) { const k = this.idx(x, z); this.work[team][k] = Math.min(3, this.work[team][k] + 1); }
 159
 160    /**
 161     * Fighter CAP station for team: the cell scoring highest on recent hostile air, friendly strike work and
 162     * contested control, away from known enemy SAM cover and not over its own base. Writes [x, z] into out.
 163     */
 164    capPoint(team, out, fromX, fromZ) {
 165      const C = this.control[team], H = this.hostile[team], W = this.work[team];
 166      let best = -1, bs = -1e9;
 167      const flags = this.game.capture && this.game.capture.flags;
 168      for (let k = 0; k < N * N; k++) {
 169        const x = this.cx(k), z = this.cz(k);
 170        if (Math.max(Math.abs(x), Math.abs(z)) > this.half - 160) continue;
 171        if (this.threatAt(team, x, z) > 0.6) continue;
 172        let front = 0;
 173        if (flags) for (const f of flags) if (!f.base && Math.hypot(f.x - x, f.z - z) < 500) front += f.owner === team ? 0.15 : 0.35;
 174        const c = C[k];
 175        const s = H[k] * 1.2 + W[k] * 1.5 + front + (c > 1.2 ? -1 : c < -0.35 ? 0.2 : 0.6 - Math.abs(c) * 0.5) - (fromX !== undefined ? Math.hypot(fromX - x, fromZ - z) / 3000 : 0);
 176        if (s > bs) { bs = s; best = k; }
 177      }
 178      if (best < 0) return false;
 179      out[0] = this.cx(best); out[1] = this.cz(best);
 180      return true;
 181    }
 182
 183    /**
 184     * Bend a wanted flight direction D (THREE.Vector3, horizontal part used) round known enemy air defence ahead of
 185     * aircraft v, unless the destination (dx, dz) is itself inside that cover (then it goes in low instead: D.y is
 186     * lowered toward ~60 m above the ground). Returns true when it changed D.
 187     */
 188    steer(v, D, dx, dz, agl) {
 189      const T = this.threats[v.team];
 190      if (!T.length) return false;
 191      const vx = v.vel.x, vz = v.vel.z, ax = v.pos.x + vx * 6, az = v.pos.z + vz * 6;
 192      let px = 0, pz = 0, inside = false;
 193      for (const t of T) {
 194        const dDest = dx === null ? 1e9 : Math.hypot(t.x - dx, t.z - dz);
 195        const d = Math.min(Math.hypot(t.x - ax, t.z - az), Math.hypot(t.x - v.pos.x, t.z - v.pos.z));
 196        if (d > t.r + 250) continue;
 197        if (dDest < t.r) { inside = true; continue; }
 198        const w = Math.min(2, 1 - (d - t.r) / 250) * 1.6;
 199        const ox = v.pos.x - t.x, oz = v.pos.z - t.z, ol = Math.hypot(ox, oz) || 1;
 200        px += (ox / ol) * w; pz += (oz / ol) * w;
 201      }
 202      if (!px && !pz && !inside) return false;
 203      const hl = Math.hypot(D.x, D.z) || 1;
 204      if (px || pz) {
 205        D.x = D.x / hl + px; D.z = D.z / hl + pz;
 206        const l2 = Math.hypot(D.x, D.z) || 1; D.x = (D.x / l2) * hl; D.z = (D.z / l2) * hl;
 207        this.stats.reroutes++;
 208      }
 209      // Going in under the radar cover: low.
 210      if (inside && agl > 90) D.y = Math.min(D.y, -0.15 * hl);
 211      return true;
 212    }
 213
 214    report() {
 215      const S = this.stats, n = S.samples || 1;
 216      return { heldPct: [Math.round((S.held[0] / n) / (N * N) * 100), Math.round((S.held[1] / n) / (N * N) * 100)], superiorityNow: this.superiority.map((x) => +x.toFixed(2)),
 217        capMoves: S.capMoves, sead: S.sead, bugOuts: S.bugOuts || 0, reroutes: S.reroutes, casHeld: S.casHeld, knownThreats: [this.threats[0].length, this.threats[1].length] };
 218    }
 219  }
```

---

# 22. Enum-less jobs: vehicle lure

`src/ai/emergent.ts:126-135`

```ts
 126  /**
 127   * Tier 2 — vehicle / recon lure. A fast scout vehicle facing armour beyond its frontal penetration rejects the
 128   * slugfest (Q3) and, when friendly ATGMs / AT teams or mines lie behind it (Q4), harasses and reverses down that
 129   * corridor instead. @returns [slugfest Q3, lure Q4]
 130   */
 131  export function lureAnswers(canPenetrate: boolean, friendlyAtBehind: number, minesBehind: number, out: Float32Array): Float32Array {
 132    out[0] = canPenetrate ? 0.8 : 0.1;
 133    out[1] = Math.min(1, 0.45 * friendlyAtBehind + 0.4 * minesBehind);
 134    return out;
 135  }
```

`src/ai/vehicle-orchestrator.ts:3719-3770`

```ts
3719    /**
3720     * Vehicle / recon lure (Milestone 3, baiting tier 2 — emergent, no bait state): a fast scout vehicle (BRDM-2,
3721     * Tigr-M, UAZ, scout car) that sees enemy armour beyond its frontal penetration weighs a slugfest (Q3 low: it
3722     * cannot hurt it) against luring it: harassing bursts while it reverses down the corridor behind it, where
3723     * friendly AT teams / ATGM vehicles or logged mines wait (Q4).
3724     */
3725    private lure(v: VehicleLike, man: VehicleManifest, a: AgentLike, time: number): boolean {
3726      const t = v.def.type, vv = v as any;
3727      if (t !== 'brdm' && t !== 'tigr' && t !== 'uaz' && t !== 'jeep') return false;
3728      if (vv.lureUntil > time) {
3729        this.drive(a, vv.lureX, vv.lureZ); a.arriveR = 8; a.speedCap = v.def.maxSpeed * 0.6;
3730        if (Math.hypot(vv.lureX - v.pos.x, vv.lureZ - v.pos.z) < 10) vv.lureUntil = 0;
3731        man.setMode(VMode.EGRESS, time);
3732        return true;
3733      }
3734      if (time < (vv.lureT || 0)) return false;
3735      vv.lureT = time + 3;
3736      let tank: VehicleLike | null = null;
3737      for (let i = 0; i < v.seats.length; i++) {
3738        const o = v.seats[i];
3739        const tg = o && o.ai ? o.ai.target : null;
3740        if (tg && tg.kind === 'vehicle' && tg.alive && !tg.isAircraft && tg.def.armor === 'heavy' && o!.ai!.targetVisible) { tank = tg; break; }
3741      }
3742      if (!tank) return false;
3743      let pen = false;
3744      for (const w of v.weapons) if (w && w.def.vsVehicle && w.def.vsVehicle.heavy > 0.3) pen = true;
3745      // The corridor behind: 160 m straight away from the tank.
3746      const dx = v.pos.x - tank.pos.x, dz = v.pos.z - tank.pos.z, d = Math.hypot(dx, dz) || 1;
3747      const bx = v.pos.x + (dx / d) * 160, bz = v.pos.z + (dz / d) * 160;
3748      let at = 0;
3749      for (const s of this.game.soldiers) if (s.alive && s.team === v.team && !s.vehicle && s.launcher && s.launcher.ammo + s.launcher.reserve > 0 && Math.hypot(s.pos.x - bx, s.pos.z - bz) < 200) at += 0.5;
3750      for (const o of this.game.vehicles.list) if (o !== v && o.alive && o.team === v.team && o.occupied && o.weapons.some((w: any) => w && w.def.vsVehicle && w.def.vsVehicle.heavy >= 0.6) && Math.hypot(o.pos.x - bx, o.pos.z - bz) < 250) at += 1;
3751      const FO = (this.game as any).fieldOps;
3752      let mines = 0;
3753      if (FO) for (let i = 0; i < FO.mineN; i++) if (FO.mteam[i] === v.team && Math.hypot(FO.mx[i] - (v.pos.x + bx) / 2, FO.mz[i] - (v.pos.z + bz) / 2) < 90) mines += 0.5;
3754      const A = lureAnswers(pen, Math.min(1, at), Math.min(1, mines), LURE);
3755      const D = this.delib.begin(v.id + 9000, time, hash01(v.id, 53), 1 - v.health / v.def.health);
3756      D.propose(0, A[0]); D.propose(1, A[1]);
3757      for (let op = D.next(); op >= 0; op = D.next()) {
3758        if (op === 0 && D.check(true, true, A[0], true, true) === 0) { D.choose(0); return false; }
3759        if (op === 1 && D.check(true, !pen, 1 - A[0], A[1], v.health > v.def.health * 0.2) === 0) {
3760          D.choose(1);
3761          vv.lureUntil = time + 22; vv.lureX = bx; vv.lureZ = bz;
3762          this.stats.lures++;
3763          (this.game as any).logistics?.note(`${v.def.label} spots ${tank.def.label} it cannot penetrate: harassing bursts and a reverse down the corridor onto ${at > 0 ? 'friendly AT' : ''}${at > 0 && mines > 0 ? ' and ' : ''}${mines > 0 ? 'logged mines' : ''} (slugfest Q3 ${A[0].toFixed(2)}, lure Q4 ${A[1].toFixed(2)})`);
3764          if (FO) FO.note(`lure: ${v.def.label} draws ${tank.def.label} toward ${at > 0 ? 'AT teams' : 'mines'} ${Math.hypot(bx - v.pos.x, bz - v.pos.z).toFixed(0)} m behind`);
3765          return true;
3766        }
3767      }
3768      D.none(); this.stats.lureDeclined++;
3769      return false;
3770    }
```

| Rule | Value |
|---|---|
| Who | BRDM, Tigr, UAZ, jeep; asked every 3 s |
| Against | a visible tank it cannot hurt (no weapon over 0.3 against heavy armour) |
| Where to | 160 straight away from the tank |
| Waiting there | AT soldiers within 200 (+ 0.5 each), AT vehicles within 250 (+ 1), own mines within 90 of the half way point (+ 0.5 each) |
| Run | 22 s at 60 % of top speed |

- **[UNREACHABLE]** Vehicle lure onto anti-tank teams alone (0.45 at most) or mines alone (0.40 at most): Q4 needs 0.5. Only both together pass.
- **[GAP]** Vehicle lure: the "harassing bursts" are not ordered. The crew fires if it would fire anyway.
- **[GAP]** Vehicle lure: the point behind is not checked: it may be water, a wall or out of bounds. The drive code has to cope.

---

# 23. All flagged items

| # | Item | Flag | Section |
|---|---|---|---|
| 1 | `MAX_OPERATIONS_PER_SIDE` = 12 is never read; the commander's own limit is `MAX_OPS` = 14. | DEAD | 1.1 |
| 2 | `prepUntil` is written (22 s ahead, §5.4) and never read. Preparation ends on readiness only. | DEAD | 1.2 |
| 3 | No decision reads the commander's priority list; the real pull comes from `urgency`, `threshold`, `focus` and the doctrine. | LABEL | 2 |
| 4 | `classifyOperation` gets `pivoted` = false here and in `open`, so its `BLOCKADE` branch never runs. `BLOCKADE` is only set by hand in the mid-assault pivot (§5.5). | GAP | 3 |
| 5 | `open` does not reset `strengthAtStart`, and the 14 records are reused, lowest free one first. Only `ASSEMBLE`, `beginAttack` and `execute` write it. `SECURE` and `AIR_ASSAULT` start in `EXECUTE` and pass none of the three. In a fresh record it is 0 and the retreat rule is skipped; in a record that held an `ASSAULT` of 20 it is still 20, so a `SECURE` squad of 6 reads as 70 % casualties and is told to retreat at once (§7.1). | GAP | 4.1 |
| 6 | The `reinforced` mark (§5.1) is not reset either: each record can reinforce a main effort once in the whole match. | GAP | 4.1 |
| 7 | `planGeometry`: the comment says the fourth approach is "the far side". It is 1.6 rad, which is sideways (92°). | GAP | 4.2 |
| 8 | `STD_PRIO_VEH` (preferred vehicles) is only shown in the panel. Vehicles are picked by §4.5 without it. | LABEL | 4.4 |
| 9 | Style, behaviour, transport, fallback plan and importance are display only. `prioFit` (§4.4) and `stealthWindow` are the only parts of the record that change what happens. | LABEL | 4.7 |
| 10 | `Transport.NAVAL` is never set for a standard operation. | DEAD | 4.7 |
| 11 | `ASSAULT`: the pivot to `BLOCKADE` means "isolate and shell", but only a squad with the support task and a support position stops. Main and flank squads fall through to the last branch of `issueOrders` (§6.1), which orders ATTACK on the flag. The `SUPPORT` order given at `commander.ts:992` is overwritten in the same think. | GAP | 5.5 |
| 12 | `issueOrders`: the first loop (squads on an operation) does not look at `held`; the second does. A squad on an operation that is baiting a flag (§19.2) gets its operation order back at the next think. | GAP | 6.1 |
| 13 | The `SECURE` branch of `review` ("target reinforced, needs a deliberate assault") needs `phase === EXECUTE`, but the first line returns for every phase after `MOVE_UP`, and `SECURE` always opens in `EXECUTE`. | UNREACHABLE | 7.3 |
| 14 | An unseen enemy flag is estimated at 2.5 or more, so exploitation onto one always opens as `PRESSURE`, with the squads as `MAIN`. They are ordered to ATTACK the flag on foot, without geometry, retreat rule or assembly. | GAP | 7.4 |
| 15 | The limit of two chained exploitations is not firm. `close` frees the record and `open` takes the lowest free one. If that is the same record, its `chain` is set to 0 before the next line reads it, and the new chain is 1 again. | GAP | 7.4 |
| 16 | `PRESSURE`: its reason text can say "wear it down with fires and armour", but Q5 asks for fire support only. A side with tanks and no artillery, attack helicopter or strike jet never opens it. | GAP | 8.3 |
| 17 | If an `ASSAULT` qualifies for an air element and no drop zone or insertion is found, the function returns. No separate air assault is weighed in that think. | GAP | 8.4 |
| 18 | The comment on the island landing zone says the squad is "inside the 180 m ring the moment it is down". A flag is captured from within 16 (`src/core/config.js:59`), so a squad landed 45 to 90 out still has to walk in. | GAP | 8.4 |
| 19 | `HUNT`: the method is `fires ? STRIKE : HUNT`. While a side has any crewed artillery, attack helicopter or strike jet, no `HUNT` is ever a candidate. | GAP | 8.7 |
| 20 | `FLANKING` and `SURPRISE_ATTACK` give no order of their own: no route, silence or hold-fire comes with the name. | LABEL | 9 |
| 21 | `RESCUE` gives no order to the squads in the pocket, no corridor and no link-up test. It is an ordinary attack on the flag. | STUB | 9 |
| 22 | The `STD_PRIO_ROLES` rows for `DEFENSE` and `PRESSURE` are never used to pick a squad. The one for `BLOCKADE` can be: a pivoted main effort that stalls is reinforced once by `allocate`. | DEAD | 9 |
| 23 | `tactics.ts` `reset` leaves the strategy clocks (`since`, `ownAt`, `stale`, `staleTo`), the tempers and the barrage and breach timers as they were: a second match in the same session starts with old ones. | GAP | 10.2 |
| 24 | The strategy tempers are drawn with `Math.random`, not with the seeded generator (`st.rng`) of the rest of the AI. A run repeats only when `Math.random` itself is replaced, which `src/main.js:24` and the test tools do for a fixed seed. | GAP | 10.2 |
| 25 | A strategy changes scores, force and numbers of posts only. "Fabian", "Guerrilla" and "BSIA" bring no withdrawal rule, no raids on supply and no rationing of their own. | LABEL | 10.2 |
| 26 | No code outside `battalion.ts` reads a battalion's doctrine. It goes into notes and the panel. It changes no order, force or target. | LABEL | 11 |
| 27 | `SPEC_OPS`: joining and forming both skip special forces squads (`Arm.SF`), and the commander's `isFree` keeps them off standard operations, so a drafted battalion never holds two. By reading; no run was made. | UNREACHABLE | 11 |
| 28 | `battalion.ts`: the header comment says four battalions a side are active; the constant is 8. | GAP | 11 |
| 29 | `attach` and `sectionOf` have no caller. The three vehicle sections are only cleared by `detachAll`. | DEAD | 11 |
| 30 | `CREEPING_BARRAGE`: nothing ties the infantry to the shells. No squad waits for a lift or keeps a distance; the point is simply 60 ahead of where the lead squad is at the call. The battery's own safety rule (§20.2) then moves the aim up to 40 further, or refuses the mission. | GAP | 13.1 |
| 31 | `CREEPING_BARRAGE`: the side's fire missions share one radio cooldown of 5 s, and a request within 40 of an open one only refreshes it. So calls can merge with the operation's own fires (§4.6). | GAP | 13.1 |
| 32 | `SOSRA_BREACH`: only the first two of the five steps exist. No squad gets an order from a breach. | STUB | 13.2 |
| 33 | `SOSRA_BREACH`: the comment says a mine within 120 of the assault axis; the code takes any known enemy mine within 220 of the flag, on any side of it. | GAP | 13.2 |
| 34 | `SOSRA_BREACH` does not ask whether the side has artillery, unlike the barrage. Without any, the radio refuses the call and only the smoke is left. | GAP | 13.2 |
| 35 | `SHOOT_AND_SCOOT`: a battery that only moves to clear its launch path also counts as shoot and scoot. | GAP | 14.3 |
| 36 | `TRENCH_RAID`: no squad is ordered to raid a trench. The mark appears when a squad attacking or rushing for other reasons is within 35 of an enemy trench. | LABEL | 14.4 |
| 37 | `AIR_INTERDICTION`: no job sends a jet behind the front for that purpose; the target comes from a CAS request (§21.3). | LABEL | 14.5 |
| 38 | The eight shapes are read off where squads happen to be. Three of them have a planned cause: the pincer axis (§4.2), the wing worth (§10.1) and the depth of the posts (§8.8). The other five have none. | LABEL | 14.6 |
| 39 | `SKIRMISHING` has no shape test at all: a remote `PRESSURE` with no unit near counts. | GAP | 14.6 |
| 40 | All rearguard modes: the comment says "the commander does not re-task a squad that holds its rearguard for 45 s". The commander never reads the rearguard state and `held` is not set. At its next think (about a second) `issueOrders` gives the squad its own order again. `rearUntil` only stops the squad from choosing again. | GAP | 15.2 |
| 41 | `rear[]`, the chosen mode, is written and never read. | DEAD | 15.2 |
| 42 | `BLITZ`: nothing is ordered. No next flag is chosen, no speed or posture is set; the squad gets a fresh plan (`planTime`) and whatever the commander gives it. | STUB | 15.3 |
| 43 | `ROOFTOP` runs exactly the `GARRISON` code. Nobody is sent to a roof or an upper floor by it. | STUB | 15.4 |
| 44 | `EMPTY_AMBUSH`: the HOLD is replaced at the commander's next think. The 30 s of held fire stays on the squad all the same, wherever it is sent. It is lifted for a man with an enemy in sight within 35, or under fire above 0.45. | GAP | 15.6 |
| 45 | `ARMOR_SPLIT`: the vehicle gets no order and the squad is not split. | STUB | 15.7 |
| 46 | `ARMOR_SPLIT`: "its own combat vehicle" is any living transport, a truck or a helicopter too, at any distance. The SUPPORT order is replaced at the next think. | GAP | 15.7 |
| 47 | `SABOTAGE`: nothing is ordered. No target is stored, nobody moves and nothing is blown up. In clear weather by day it scores 0.55 at most. | STUB | 15.8 |
| 48 | `AMPH_DIRECT` on a gentle beach (gradient under 0.015): Q4 is `0.7 - 0.4 * 0.5`, which is 0.49999999999999994 in floating point, under the bar of 0.5. It always fails there. `AMPH_ASSAULT` on the same beach gives 0.55 and passes. | UNREACHABLE | 16.3 |
| 49 | `DEMONSTRATION`: nothing on the enemy side reacts to it as a deception. It works only as far as its shells and the sight of a boat change the ordinary estimates. | GAP | 16.4 |
| 50 | `WITHDRAWAL` does not ask whether the squad is on a commander's operation. | GAP | 16.5 |
| 51 | The boat passed to `lacmFeasible` is not used. | DEAD | 16.6 |
| 52 | `ASHM_STRIKE`: against missile and patrol boats the worth is 0.45. The Q3 bar is 0.485 ± 0.06, so the strike is only possible in the 20 s spells when the mood lowers the bar. | GAP | 16.7 |
| 53 | A craft gives its guns to a fire mission only when no enemy ship and no enemy vehicle is in reach. | GAP | 17.9 |
| 54 | A retired ship that recovers has no way back to the sortie cycle: no branch handles `retire`. She stays until an enemy ship comes near enough for `action`. | GAP | 18 |
| 55 | `_considerOp` runs only for a side without a naval planner, and every commander has one. With it go the landing on the enemy base by way of PAPA, the `embark` phase, `_landingSquads`, `_airEmbark`, `_airAboard`, `OP_FIRST` and `OP_GAP`. | UNREACHABLE | 18.1 |
| 56 | The planner passes no squads for the old ship-borne LCMs, so `_launchCraft` has nobody to carry on this path. | DEAD | 18.2 |
| 57 | Feint: no man feigns anything; element A gets no order to show itself. The "feint" is the raised chance of a flank when part of the squad is already firing. | GAP | 19.1 |
| 58 | Flag bait does not ask whether the squad is on an operation. If it is, the commander overwrites the HOLD at the next think (§6.1) and only the held fire is left. | GAP | 19.2 |
| 59 | Breach response: `stats.ignoredLone` counts a lone intruder only when no squad was found, not when one was judged harmless. | GAP | 19.3 |
| 60 | Standing fires: "at most two per pass" can hardly happen. The side has a radio cooldown of 5 s between fire missions, so the second call of the same pass is refused, unless it lies within 40 of an open one and only refreshes that. | GAP | 20.1 |
| 61 | `ctlArtillery`: the comment says the howitzer "displaces after two missions". The code: rockets after every second, howitzers after every third. | GAP | 20.2 |
| 62 | `selfTaskAir`: the comment says every 30 s; the code asks every 20 s. The 30 s is how long an aircraft must have been idle. | GAP | 20.4 |
| 63 | `ctlStrikeJet`: the comment says "anywhere on the map"; the range is 2600. | GAP | 21.3 |
| 64 | Vehicle lure onto anti-tank teams alone (0.45 at most) or mines alone (0.40 at most): Q4 needs 0.5. Only both together pass. | UNREACHABLE | 22 |
| 65 | Vehicle lure: the "harassing bursts" are not ordered. The crew fires if it would fire anyway. | GAP | 22 |
| 66 | Vehicle lure: the point behind is not checked: it may be water, a wall or out of bounds. The drive code has to cope. | GAP | 22 |

---

# 24. Not finished or not determined

1. How often each flagged case happens in a match. This file is from reading only; no run was made for it.
2. How often the battery's safety rule moves or refuses a creeping barrage (§13.1, §20.2). It depends on where the squads are.
3. How much the stale `strengthAtStart` (§4.1) really costs `SECURE` and `AIR_ASSAULT`. The path is certain from the code; its rate is not known.
4. The panel text of an operation (`recordOf`, `supportsOf`, the debug block, `src/ai/commander.ts:3532` to the end) is not copied here. It only displays.
5. Code that these operations use but that has its own subject is named and not copied: the front line map (`ai.frontline`), the squad movement and position plans (`squad-convoy.ts`), a soldier's full scoring (`perception-utility.ts`), tank and carrier driving (`vehicle-orchestrator.ts`).
