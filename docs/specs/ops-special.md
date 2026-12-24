# Special Operations — full code extraction

Source state: branch `port-v14-features`, commit `7d4c723`. Read from the source only: no test, simulation or build was run for this file, and nothing in `src/` was changed.

Line references are to that commit. Numbered blocks are copied from the source by a script. Distances are metres and times are game seconds unless stated.

Flags used inline:

- **[DEAD]** never read, never called, or its effect is undone before anything can use it.
- **[STUB]** the text or name promises something that the code does not do.
- **[UNREACHABLE]** the code exists, but its conditions cannot be met with the current constants.
- **[GAP]** the code runs, but does something other than its comment says or a reader would expect.
- **[NOT DETERMINED]** not settled by reading.

"S" below means the known enemy strength returned by `strengthNear` (`src/ai/intel.ts:220`): the sum over contacts of the identified number, times 3 when the contact is a light vehicle or anything heavier.

## Contents

1. Shared scheduler (who, when, what is chosen)
2. Shared launch, team make-up and gear
3. Shared lifecycle (15 stages, watchdog, abort rules)
4. Shared transport and insertion
5. Shared routing, fire discipline, smoke, intel
6. Shared ending, payoff, and the unused `SfPhase` / `SfStatus` enums
7. `SfType.POW_RESCUE`
8. `SfType.CAPTURE`
9. `SfType.SIEGE`
10. `SfType.RAID`
11. `SfType.ASSASSINATION`
12. `SfType.DESTRUCTION`
13. `SfType.VEHICLE_CAPTURE`
14. `SfType.AMBUSH`
15. Ship document raid
16. `NavOpt.RAID`
17. CSAR
18. PMC detachments
19. `PMCInsertion` `PARADROP`
20. `PMCInsertion` `FAST_ROPE`
21. `PMCInsertion` `MOTORIZED`
22. Every dead, stubbed, unreachable or misleading item in one list
23. Not finished or not determined

---

# 1. Shared scheduler

## 1.1 Type enum

`src/ai/operations.ts:100-101`

```ts
 100  export const SfType = { POW_RESCUE: 0, CAPTURE: 1, SIEGE: 2, ASSASSINATION: 3, DESTRUCTION: 4, RAID: 5, VEHICLE_CAPTURE: 6, AMBUSH: 7 } as const;
 101  export const SF_TYPE_NAMES = ['POW Rescue', 'Capture', 'Siege', 'Squad Assassination', 'Destruction', 'Raids', 'Vehicle Capture', 'Advanced Ambush'];
```

Array order everywhere is the numeric order: 0 `POW_RESCUE`, 1 `CAPTURE`, 2 `SIEGE`, 3 `ASSASSINATION`, 4 `DESTRUCTION`, 5 `RAID`, 6 `VEHICLE_CAPTURE`, 7 `AMBUSH`.

## 1.2 Every constant

`src/systems/special-ops.js:15-63`

```js
  15  /** A vehicle that has stood within PARK_R m for PARK_T s counts as parked: one on the move is gone when the team gets there. */
  16  const PARK_R = 40, PARK_T = 40;
  17  /** How far a target may move from where the way was planned to before it is planned anew (m). */
  18  const SF_REPLAN = 120;
  19  /** A target further than FAR_FROM m is worth FAR_COST less per km, and AA_COST less for each air defence known near it if it takes a flight: few come through. */
  20  const FAR_FROM = 1000, FAR_COST = 0.07, AA_COST = 0.03;
  21  /** From this near (m) a rocket does the job on a target without armour, with a clear line to it. */
  22  const SF_STANDOFF = 260;
  23  /** Every enemy known to be within 200 m of the target costs it this much worth, at most SF_GUARD_MAX (six men do not take a garrison). */
  24  const SF_GUARD = 0.006, SF_GUARD_MAX = 0.08;
  25  const HV = { radar: 0.85, tel: 0.95, mlrs: 0.75, smerch: 0.8, grad: 0.7, sam: 0.72, howitzer: 0.68 };
  26  /** Importance bar for a special operation, and the minimum gap between two launches of one side (s). */
  27  const SF_BAR = 0.75, SF_GAP = 150;
  28  /**
  29   * Watchdog (no operation may stall): the longest a special operation runs before it breaks off (s), the longest it
  30   * waits for a dark window (not worth more: the target is where it was seen now), the time budget of each stage while nothing changes (s), and how long a moving stage may go
  31   * without getting closer to its goal.
  32   */
  33  const SF_MAX_TIME = 900, SF_WAIT_MAX = 30, SF_NO_PROGRESS = 75, SF_REACH = 1100;
  34  /** After leaving cover: seconds before a sighting can send the team back to ground; and how often it may go to ground. */
  35  const SF_REHOLD_COOLDOWN = 40, SF_MAX_HOLDS = 3;
  36  /**
  37   * Team size each operation type is bundled to (5–9) from the faction's two standby teams: a quiet assassination or
  38   * vehicle theft goes light, a siege or a raid goes heavy. Same table for both factions.
  39   */
  40  const SF_SIZE = [7, 8, 9, 5, 6, 8, 5, 8];
  41  const SF_STAGE_BUDGET = [15, 20, 15, 300, 120, 15, 15, 180, 180, 40, 300, 90, 300, 300, 150];
  42  /** How far a team goes with a helicopter free to take it (m); on foot SF_REACH. */
  43  const SF_REACH_LIFT = 3500, SF_WALK = 900;
  44  /** Longest time on the target by operation type (s): a raid that takes longer is over, done or not. */
  45  const SF_ON_TARGET = [90, 150, 120, 90, 75, 60, 60, 260];
  46  /** Seconds beside the hull to set a charge, and its fuse; how near a man has to be. */
  47  const SF_PLANT = 5, SF_FUSE = 15, SF_PLANT_R = 7;
  48  /** Where the ride ends (m from the target), and where the last approach begins. */
  49  const SF_LEFT = 700;   // m behind the front men of his team on its way: he has been left behind
  50  const SF_DROP = 480, SF_NEAR = 150;
  51  /** How often a team on its way home tries another way before it asks to be fetched. */
  52  const SF_EXFIL_TRIES = 3;
  53  /** Stages in which it must not be seen: weapons tight, and round everything the enemy watches (navigation setWatched). */
  54  const SF_QUIET = [SfStage.ASSEMBLING, SfStage.RESEARCH, SfStage.LOCATING, SfStage.REQUEST_INTEL, SfStage.ONSITE_CONTEMPLATING, SfStage.INDEPTH_PLANNING,
  55    SfStage.IDENTIFYING_PARAMETERS, SfStage.CONSIDERING, SfStage.FINISHING, SfStage.HOLDING, SfStage.RETREATING, SfStage.EXTRACTING];
  56  /** What an operation knows of its target and its way there: forgotten when it gets another one. */
  57  const TARGET_OF = ['vehicle', 'victim', 'pow', 'checkpoint', 'flag', 'steal', 'ambush', 'why', 'sprung', 'siegeT', 'gone', 'routeX', 'routeZ', 'dropX', 'dropZ', 'entryX', 'entryZ',
  58    'obsX', 'obsZ', 'obsMoved', 'blindT', 'inserted', 'entered', 'down', 'locD0', 'd0', 'stalled', 'onT', 'rocketT'];
  59  const STEAL = { mbt: 0.8, ht: 0.78, sam: 0.72, ost: 0.7, transportheli: 0.7, spaag: 0.68, ifv: 0.66 };
  60  /** Why each operating type is worth doing (the record's REASON, with the target and its importance). */
  61  const SF_REASON = ['a prisoner of ours held where we can reach him', 'an empty enemy objective deep in their rear', 'an enemy checkpoint that feeds their front',
  62    'a high-value enemy leader under observation', 'a high-value enemy asset under observation', 'an enemy relief / quick-stop site', 'an unguarded enemy vehicle worth taking',
  63    'an enemy convoy route under observation'];
```

Stale comments: the header comment (`special-ops.js:65-77`) describes "eleven condition-driven phases" by the old `SfPhase` names, and `:499` says waiting for the dark "is worth two minutes at most". The running code uses the 15 `SfStage` stages, and the wait is 30 s (`SF_WAIT_MAX`).

## 1.3 Call chain and cadence

| What | Cadence | Where |
|---|---|---|
| `FieldOps.update` → `_sfTick` → `SpecialOps.tick` | 1 s (`_t`) | `src/systems/field-ops.js:199-200` |
| Charge fuses (`_burn`) | every tick, before everything else | `special-ops.js:232`, `:155` |
| Parked-vehicle record; enemy watch map for a side with an operation running | 4 s | `special-ops.js:233-239` |
| Operation step (`run`) | every tick per team | `:243` |
| Standby position (`standBy`) | 60 s, only after the rest timer `sfT` | `:246`, `:199` |
| Target search (`contemplate`) | 10 s (`sfT = time + 10`) | `:247-251` |
| Left-behind men and carriers (`tidy`) | 5 s, from `LOCATING` on | `:503` |

`src/systems/special-ops.js:230-253`

```js
 230    tick(time) {
 231      const g = this.fo.game;
 232      this._burn(time);
 233      if (time >= this._watchT) { this._watchT = time + 4;
 234        for (const v of g.vehicles.list) if (HV[v.def.type]) {
 235          const s = this.parked.get(v.id);
 236          if (!s || !v.alive) this.parked.set(v.id, { x: v.pos.x, z: v.pos.z, t: time });
 237          else if ((s.x - v.pos.x) ** 2 + (s.z - v.pos.z) ** 2 > PARK_R * PARK_R) { s.x = v.pos.x; s.z = v.pos.z; s.t = time; }
 238        }
 239        for (let t = 0; t < 2; t++) if (this.fo.squads.some((q) => q.team === t && q.sfOp)) this.watch(t, time); }
 240      for (const q of this.fo.squads) {
 241        if (q.sf === undefined || q.sf < 0 || q.team < 0 || !q.sfName) continue;
 242        if (q.navalRaid) { q.quiet = false; continue; }
 243        if (q.sfOp) { this.run(q, time); q.quiet = !!q.sfOp && SF_QUIET.includes(q.sfOp.stage); continue; }
 244        q.sfStatus = XStatus.STANDBY; q.quiet = false;
 245        if (!q.held) q.held = `${q.sfName} on standby`;
 246        if (time >= (q.sfT || 0)) this.standBy(q, time);
 247        if (q.alive < 3 || time < (q.sfT || 0) || this.aboard(q) || !this.together(q)) continue;
 248        q.sfT = time + 10;
 249        q.sfStatus = XStatus.CONTEMPLATING;
 250        this.contemplate(q, time, g.ai.commanders[q.team]);
 251        if (!q.sfOp) q.sfStatus = XStatus.STANDBY;
 252      }
 253    }
```

Gates before a team may even look for a target (`:247`): at least 3 men alive, rest timer over, nobody aboard a vehicle, and `together` true (at least two thirds of the living within 60 m of the squad centre, `:215`). A team on a ship raid (`q.navalRaid`) is skipped altogether (`:242`).

## 1.4 Teams

- Each faction's last two full infantry squads of six are special forces, when it has at least 4 infantry squads (`src/ai/roles.ts:232-239`). There are two teams a side.
- Names (`roles.ts:222-225`): Torsa `Spetkrill`, `TSB Omega Group`; Pampalona `Alpha Force`, `Viper Team-8`. The faction changes names and weapons only. Every gate, weight, timer and size is the same for both.
- They are marked at start by `_initSquads` (`src/systems/field-ops.js:155-168`): `q.sf`, `q.sfName`, `q.held = "<name> on HQ standby"`.
- The theater commander never drafts them: `isFree` (`src/ai/commander.ts:606`), allocations (`:2260`, `:2919`). Squad merging leaves them out (`src/ai/squad-convoy.ts:1048`, `:1052`, `:1075`, `:1089`).
- A special-forces man killed while his team is out rejoins the other team, or nobody, at respawn (`fallen`, §3.6).

## 1.5 Standby position

`standBy` (`:199-212`): the own flag with the smallest distance to any enemy flag, on the same landmass, with S = 0 inside 350 m over the last 60 s; the present choice is favoured by 200 m. Order `MOVE`, `destR` 30.

## 1.6 Candidate filter common to all types

`candidates(q, time, cmd, ox, oz, reach)` (`:262`) measures from (`ox`, `oz`), which is the team centre, or the helicopter when retasked in flight.

- `known(x, z, r = 60)` (`:265`): any contact of the side, of any kind, not older than 60 s and within `r` of the place. It does not have to be a contact on the target itself.
- `fortress(x, z)` (`:273`): inside the enemy base box — `(x − B0.x) × inland < BASE.wall + 25` (236 + 25 = 261) and `|z − B0.z| < BASE.halfLength + 25` (360 + 25 = 385) — unless `capture.phase[foe] === 'siege'`.
- `off(x, z)` (`:274`): distance > `reach`, or `fortress`.
- `reach`: launch 3500 when a transport helicopter is idle, else 1100 (`:365`); retask 3500 with a helicopter booked, else 900 (`:773`).
- `ourAir` (`:268-269`): own aircraft alive and occupied.

## 1.7 Worth, and what actually passes the bar

`src/systems/special-ops.js:356-360`

```js
 356      for (const c of cand) {
 357        const d = dist(c.x, c.z); c.worth = c.imp - Math.max(0, d - FAR_FROM) / 1000 * FAR_COST - Math.min(SF_GUARD_MAX, B.strengthNear(team, c.x, c.z, 200, time, 60) * SF_GUARD);
 358        if (d > SF_WALK) for (const v of g.vehicles.list) if ((v.def.type === 'sam' || v.def.type === 'spaag') && v.alive && v.occupied && v.team !== team && v.id !== c.vehicle && (v.pos.x - c.x) ** 2 + (v.pos.z - c.z) ** 2 < 700 * 700 && known(v.pos.x, v.pos.z)) c.worth -= AA_COST;
 359      }
 360      return cand.sort((a, b) => b.worth - a.worth);
```

- `worth = imp − max(0, d − 1000)/1000 × 0.07 − min(0.08, S(200 m, 60 s) × 0.006)`.
- Beyond 900 m, a further −0.03 for each known, crewed, living enemy `sam` / `spaag` within 700 m of the target, other than the target.
- The contact that makes a target `known` is inside the 200 m circle, so it costs worth too: 0.006 for one man, 0.018 for one vehicle.

Which targets can pass, worked out from the constants. "Max S" is the highest known enemy strength within 200 m that still passes, at 1000 m or less with no air defence.

| Target | `imp` | Launch (≥ 0.75), max S | Retask (≥ 0.72), max S | Farthest at S = 1 / S = 3, launch |
|---|---|---|---|---|
| tel | 0.95 | any | any | 3500 / 3500 |
| radar, 2+ own aircraft up | 0.90 | any | any | 3050 / 2880 |
| radar, no aircraft | 0.697 | never | never | – |
| smerch firing or shelling us | 0.88 | any | any | 2770 / 2600 |
| mlrs firing or shelling us | 0.83 | any | any | 2050 / 1880 |
| sam firing (under 2 own aircraft) | 0.80 | 8 | any | 1620 / 1450 |
| sam, 2+ own aircraft up | 0.77 | 3 | 8 | 1200 / 1020 |
| grad firing or shelling us | 0.78 | 5 | 10 | 1340 / 1170 |
| howitzer firing or shelling us | 0.76 | 1 | 6 | 1050 / – |
| silent mlrs / smerch / grad / sam / howitzer | 0.615 / 0.656 / 0.574 / 0.590 / 0.558 | never | never | – |
| 3+ prisoners | 0.80 | 8 | any | 1620 / 1450 |
| valuable prisoner, group under 3 | 0.77 | 3 | 8 | 1200 / 1020 |
| 2 / 1 ordinary prisoners | 0.68 / 0.55 | never | never | – |
| capture, we hold fewer flags | 0.78 | 5 | 10 | 1340 / 1170 |
| capture, hub | 0.74 | never | 3 | – |
| capture, other | 0.60 | never | never | – |
| siege, vital checkpoint | 0.76 | 1 | 6 | 1050 / – |
| siege, other checkpoint; every raid | 0.60 | never | never | – |
| battalion commander, 4 / 5 squads | 0.70 / 0.72 | never | never, except S = 0, which `known` rules out | – |
| nemesis, 9 kills | 0.74 | never | 3 | – |
| nemesis, 10 kills | 0.76 | 1 | 6 | 1050 / – |
| nemesis, 12+ kills | 0.80 | 8 | any | 1620 / 1450 |
| steal mbt | 0.76 | 1 | 6 | under 500 m only |
| steal ht | 0.74 | never | 3 | – |
| steal sam / ost / transportheli / spaag / ifv | 0.68 / 0.66 / 0.66 / 0.64 / 0.62 | never | never | – |
| ambush, `ost` or 2+ trucks | 0.76 | 1 | 6 | 1050 / – |
| ambush, single supply truck | 0.60 | never | never | – |

A target at 0.76 fails the launch bar as soon as one *vehicle* contact (S = 3) is within 200 m, since 0.76 − 0.018 = 0.742.

## 1.8 Launch decision

`src/systems/special-ops.js:364-386`

```js
 364    contemplate(q, time, cmd) {
 365      const g = this.fo.game, team = q.team, cand = this.candidates(q, time, cmd, q.cx, q.cz, this.lift(team) >= 0 ? SF_REACH_LIFT : SF_REACH);
 366      const D = this.D.begin(q.id + 3100, time, 0.7, 0);
 367      for (let k = 0; k < cand.length && k < 24; k++) D.propose(k, cand[k].worth);
 368      for (let k = D.next(); k >= 0; k = D.next()) {
 369        const c = cand[k];
 370        // One team per target.
 371        if (this.fo.squads.some((o) => o !== q && o.team === team && o.sfOp && Math.hypot(o.sfOp.x - c.x, o.sfOp.z - c.z) < 60)) { D.check(true, false, 0, 0, 0); continue; }
 372        // Q1 a target · Q2 importance ≥ 75 % (never routine tasking) · Q3 benefit · Q4 reachable on its landmass · Q5 team
 373        // fit. One launch per side every 150 s, and a second team only for a target worth ≥ 85 %.
 374        const busy = this.fo.squads.some((o) => o !== q && o.team === team && o.sfOp);
 375        const gap = time - (this.lastLaunch[team] ?? -1e9) < SF_GAP;
 376        if (D.check(true, c.worth >= SF_BAR && !gap && (!busy || c.imp >= 0.85), c.imp, g.nav.sameLandmass ? g.nav.sameLandmass(q.cx, q.cz, c.x, c.z) : true, q.alive >= 3) !== 0) { this.stats.declined++; continue; }
 377        // The ride is booked before anything else: without one, nothing further off than a walk.
 378        c.t = time; c.heli = -1;
 379        this.route(q, c);
 380        if (Math.hypot(q.cx - c.dropX, q.cz - c.dropZ) > SF_WALK && !this.book(q, c, time, cmd)) { this.stats.noRide++; continue; }
 381        D.choose(k);
 382        this.launch(q, c, time, cmd);
 383        return;
 384      }
 385      D.none();
 386    }
```

In order, for the best 24 candidates by `worth`:

1. One team per target: skipped when the sister team works within 60 m of it.
2. Q1 why: always true.
3. Q2 need: `worth ≥ 0.75`, no launch of this side within 150 s (`SF_GAP`), and either the sister team is idle or `imp ≥ 0.85`. Only tel, radar with 2+ aircraft, and firing smerch reach 0.85.
4. Q3 benefit: `imp`, against a threshold of 0.5 − (0.7 − 0.5) × 0.3 + mood = 0.44 ± 0.06 (`src/ai/deliberation.ts:71-80`).
5. Q4 outcome: same landmass as the team.
6. Q5 resources: 3 men alive.
7. The approach is planned (`route`, §5.1).
8. If the drop point is more than 900 m from the team, a helicopter must be booked now (`book`, §4.1). If it cannot be, `stats.noRide++` and the next candidate is tried.
9. `launch`.

The learned commander weights are not read here. `opLaunched` and `opClosed` report special operations as category 5, but nothing in `special-ops.js` reads the result back, so learning does not change which operation is picked. **[GAP]**

## 1.9 Retasking

`src/systems/special-ops.js:771-789`

```js
 771    retask(q, op, time) {
 772      const g = this.fo.game, cmd = g.ai.commanders[q.team], air = op.heli >= 0, at = air && op.flown ? g.vehicles.list[op.heli].pos : null;
 773      const c = this.candidates(q, time, cmd, at ? at.x : q.cx, at ? at.z : q.cz, air ? SF_REACH_LIFT : SF_WALK)
 774        .find((k) => k.worth >= SF_BAR - 0.03 && !(k.vehicle !== undefined && k.vehicle === op.vehicle) && !(k.pow !== undefined && k.pow === op.pow)
 775          && !this.fo.squads.some((o) => o !== q && o.team === q.team && o.sfOp && Math.hypot(o.sfOp.x - k.x, o.sfOp.z - k.z) < 60)
 776          && (!g.nav.sameLandmass || g.nav.sameLandmass(air ? k.x : q.cx, air ? k.z : q.cz, k.x, k.z)));
 777      if (!c) return false;
 778      for (const k of TARGET_OF) op[k] = undefined;
 779      op.done = op.lost = false;
 780      Object.assign(op, c);
 781      op.kind = SF_TYPE_NAMES[c.type]; op.t = time;
 782      op.reason = `${c.label}: ${SF_REASON[c.type]}${c.why ? ` — ${c.why}` : ''} (importance ${(c.imp * 100).toFixed(0)} %, a new target on the way)`;
 783      if (c.type === SfType.ASSASSINATION) { this.lastAssassination[q.team] = time; this.tried.set(c.victim, time); }
 784      this.route(q, op);
 785      if (air) this.redirect(q, op);
 786      op.stage = SfStage.LOCATING; op.stageT = time; op.bestD = 1e9; op.bestT = time; this.stats.retasked++;
 787      this.note(`${q.sfName}: target gone before it got there, new one: ${op.kind} → ${op.label} (importance ${(op.imp * 100).toFixed(0)} %)`);
 788      return true;
 789    }
```

- Called only when `done && !op.struck && !op.charge` in a stage before `EXECUTING`, or in `REPLANNING` or `HOLDING` (`:531`).
- Bar 0.72 instead of 0.75. No 150 s gap and no 0.85 rule for a second team. The first candidate that passes is taken, without a deliberation.
- Never the same vehicle or the same prisoner. The sister team's 60 m rule and the landmass rule still hold.
- Goes straight to `LOCATING`. The team is not resized, though the new type may ask for a different size.
- `TARGET_OF` leaves out `charge`, `plantT`, `mined`, `holds`, `holdEndT` and `exX`. So a team retasked from an ambush that already laid mines lays none at the new one. **[GAP]** The overall 900 s clock (`op.since`) is not reset either.

---

# 2. Shared launch, team make-up and gear

## 2.1 Launch

`src/systems/special-ops.js:455-480`

```js
 455    launch(q, c, time, cmd) {
 456      const g = this.fo.game;
 457      if (c.heli < 0) this.bundle(q, c); else { c.bundled = []; c.size = q.alive; }   // (the seats are booked: nobody changes teams now)
 458      q.sfOp = c; c.stage = SfStage.PLANNING; c.pct = new Float32Array(SF_STAGE_COUNT); c.since = time; c.stageT = time; c.bestD = 1e9; c.bestT = time; c.alive0 = q.alive; c.detected = false; c.done = false;
 459      c.id = this.nextId++; c.name = codename(q.team, 1, c.id); c.support = -1; c.lost = false;
 460      if (c.type === SfType.ASSASSINATION) { this.lastAssassination[q.team] = time; (this.tried || (this.tried = new Map())).set(c.victim, time); }
 461      c.dist0 = Math.hypot(q.cx - c.x, q.cz - c.z);
 462      c.reason = `${c.label}: ${SF_REASON[c.type]}${c.why ? ` — ${c.why}` : ''} (importance ${(c.imp * 100).toFixed(0)} %, ${c.dist0.toFixed(0)} m from the team)`;
 463      c.fallbackPlan = c.dist0 > 900 ? Fallback.EXTRACTION : c.type === SfType.SIEGE ? Fallback.ADAPT : Fallback.RETREAT;
 464      // Time window: a stealth operation not in a hurry waits for the dark if it is close.
 465      const env = g.environment;
 466      c.slot = env ? timeSlotOf(env.timeOfDay) : 2; c.weather = env ? weatherOf(env.weather) : 2; c.waitSlot = -1;
 467      const urgentNow = c.type === SfType.POW_RESCUE || c.type === SfType.AMBUSH;
 468      if (!urgentNow && c.heli < 0 && !darkSlot(c.slot) && c.weather === 2) for (let k = 1; k <= 2; k++) { const s2 = (c.slot + k) % 7; if (darkSlot(s2)) { c.waitSlot = s2; c.slot = s2; this.stats.standbyWindows++; break; } }
 469      c.status = c.waitSlot >= 0 ? XStatus.STANDBY : XStatus.INDEPTH_PLANNING;
 470      q.sfStatus = c.status;
 471      q.held = `${q.sfName}: ${SF_TYPE_NAMES[c.type]}`;
 472      // Back-compat fields read elsewhere (POW rescue in field-ops, one team per target).
 473      c.kind = SF_TYPE_NAMES[c.type];
 474      this.stats.launched++; this.stats.byType[c.type]++; this.fo.stats.sfOps++;
 475      this.lastLaunch[q.team] = time;
 476      if (g.learning) g.learning.opLaunched(q.team, c, 5); // CmdCat.SPECIAL_OP
 477      if (cmd && cmd.note) cmd.note(`special operation: ${q.sfName} — ${SF_TYPE_NAMES[c.type]} on ${c.label}`);
 478      this.note(`${q.sfName} (${CONFIG.teams[q.team].name} SF) launched: ${SF_TYPE_NAMES[c.type]} → ${c.label} (importance ${(c.imp * 100).toFixed(0)} %)`);
 479      void g;
 480    }
```

- Dark wait: only when the operation is not `POW_RESCUE` or `AMBUSH`, no helicopter is booked, it is not dark now, the weather is clear, and dusk, night or midnight is one or two time slots away. It ends when the slot comes, when any dark slot comes, when the weather stops being clear, or after 30 s (`:497-502`). While waiting, the operation does nothing at all.
- `fallbackPlan` and `support` are shown in the operations panel only. **[DEAD as behaviour]**

## 2.2 Members

Six slots (`src/ai/roles.ts:134`, class order `src/entities/factions.js:126`):

| Slot | Class | Profile | Primary | Extra weapon |
|---|---|---|---|---|
| 0 | LEADER | `SF_LEADER` 19 | team rifle | – |
| 1 | RIFLEMAN | `SF_OPERATOR` 22 | team rifle | – |
| 2 | AT | `SF_OPERATOR` 22 | team rifle | one launcher (the only one in the team) |
| 3 | SUPPORT | `SF_MEDIC` 20 | team rifle | – |
| 4 | RIFLEMAN | `SF_SNIPER` 24 | sniper rifle | – |
| 5 | SPOTTER | `SF_RECON` 21 | team rifle | – |

Weapons come from `loadoutFor` (`src/entities/factions.js:180-205`) and are the only faction difference in play. The rule: Torsa rifle `vss` or `vasjks94`, Pampalona rifle `mk416` or `sm38sdmr`; the sniper slot a `cat: 'sniper'` weapon; a faction pistol; and for the AT slot the faction launcher (`rpg7`, `pamm3a1`) in 60 % of cases, else another of its launchers. All picks go by the man's index, so they never change. Worked out from the source tables for the default 250 a side (`?bots=` changes them):

| Slot | Alpha Force | Viper Team-8 | Spetkrill | TSB Omega Group |
|---|---|---|---|---|
| 0 leader | mk416, sm17 | sm38sdmr, sm9a1 | vss, tsm44 | vasjks94, tsm6pv |
| 1 operator | sm38sdmr, sm9a1 | sm38sdmr, pammk27 | vasjks94, tsm6pv | vasjks94, lestravmplz |
| 2 operator (AT) | mk416, pammk27, **pamm3a1** | mk416, sm17, **stm136** | vss, lestravmplz, **rpg7** | vss, tsm44, **ratl30** |
| 3 medic | mk416, sm17 | sm38sdmr, sm9a1 | vss, tsm44 | vasjks94, tsm6pv |
| 4 sniper | sm110a1, sm9a1 | sm107, pammk27 | stvm, tsm6pv | tfm5000, lestravmplz |
| 5 recon | mk416, pammk27 | mk416, sm17 | vss, lestravmplz | vss, tsm44 |

| Weapon | Damage | Magazine + reserve | Range | `quiet` |
|---|---|---|---|---|
| vss / vasjks94 | 33 / 33 | 20 + 120 | 360 / 340 | 0.28 / 0.30 |
| mk416 / sm38sdmr | 28 / 34 | 30 + 180 | 340 / 560 | – |
| sm107 / sm110a1 | 165 / 84 | 10 + 30 / 20 + 80 | 1200 / 900 | – |
| tfm5000 / stvm | 128 / 80 | 5 + 30 / 10 + 50 | 1000 / 800 | – |
| rpg7 / pamm3a1 | 620 / 660 | 1 + 3 | 420 / 450 | blast radius 6.5 / 7 |
| ratl30 / stm136 | 720 / 620 | 1 + 0 (one shot) | 250 / 300 | blast radius 6 / 6 |

So the second team of each side has exactly one rocket.

Only the Torsa rifles are quiet (`src/weapons/arsenal-data.js:118`, `:120`): the Pampalona teams have no quiet weapon. `roleWeapon()` (`roles.ts:249`), which returns `vss` for every special-forces man, has no caller. **[DEAD]**

## 2.3 Kit

`defaultKit(cls, role)` (`src/systems/inventory.js:79-97`), per man:

| Item | Leader | Operator (rifleman) | Operator (AT) | Medic | Sniper | Recon |
|---|---|---|---|---|---|---|
| `grenade` | 1 | 2 | 1 | 1 | 2 | 1 |
| pouch | `strapP3` 1 | `strapP5` 1 | `strapP3` 1, `strapR4` 1 | `strapP3` 1 | `strapP5` 1 | `strapP3` 1 |
| `smoke` | 2 | – | – | – | – | – |
| `nvg4` | 1 | 1 | 1 | 1 | 1 | 1, plus `nvg2` 1 |
| `flashbang` | 1 | 1 | 1 | 1 | 1 | 1 |
| `droneCarrier` + `fpvSuicide` | 1 + 1 | 1 + 1 | 1 + 1 | 1 + 1 | 1 + 1 | 1 + 1 |
| bag | `bandageRoll` 5, `tourniquet` 1, `gauze` 5, `ration` 7, `binoculars` 1, `map` 1, `flareGun` 3 | first four | first four | first four | first four | first four, `binoculars` 1 |

Items that overflow the bag are trimmed from the end (`:95`).

- Satchels and breaching charges are bits in `PROFILE_KIT` (`roles.ts:110`, operators only). `PROFILE_KIT` is read by `tools/ai-tests.mjs` and nowhere in the game. The demolition charge of §12 needs no item and any man can set it. **[STUB]**
- The team medic has no medic bag: that is for `Role.MEDIC` only, and his role is `Role.SF`. His own rule is a higher treatment cap (`src/systems/medical.js:58-62`, `src/ai/emergent.ts:255`).

## 2.4 FPV drones

One `fpvSuicide` each, used by the general bot rule (`src/systems/utilities.js:680-721`). No special operation orders a launch or names its target to the drone code. **[GAP]**

- Each soldier is looked at about every 3 s. Launch needs: not stunned, item timer over, no fresh target within 45 m, suppression ≤ 0.5, `random < 0.3`, a target, and open sky (if not, 4 s wait). Then 40 s wait and the drone is used up.
- Targets (`:608-633`): 60–600 m; his own target under 4 s old (×1.15), squad contacts under 8 s (×1), recon reports naming a target, confidence over 0.5 and under 25 s old (×0.9). Weight 3 heavy, 2.5 light, 1.6 other vehicle, 1.2 man with launcher, 1 man; all × (1.3 − d/900). Not when an own drone already goes for it, nor with a friend within 8 m.
- Unoccupied vehicles are refused, so a parked empty launcher or tank is never a drone target.
- Drone: speed 22, warhead radius 5, damage 220, vehicle multipliers soft 3.4, light 2.8, heavy 1.7, helicopter 4.2, jet 3.4; goes off within 1.6 m of a man.
- Neither drones nor hand grenades (thrown at 10–32 m with `random < 0.35`, `:689-699`) look at `holdFireUntil`. A team that is meant to be hiding can throw a grenade or launch a drone. **[GAP]**

## 2.5 Team size and under-strength rules

`bundle` (`:406-432`), on launch, only when no helicopter was booked:

| Type | Wanted size |
|---|---|
| POW_RESCUE | 7 |
| CAPTURE | 8 |
| SIEGE | 9 |
| ASSASSINATION | 5 |
| DESTRUCTION | 6 |
| RAID | 8 |
| VEHICLE_CAPTURE | 5 |
| AMBUSH | 8 |

- Sister team: same side, special forces, no operation running. Without one, the team goes as it is.
- Too few: borrows men who are alive, on foot, not downed, not prisoners, health over 60, within 400 m of the team. Profiles the team lacks first, the sister's leader last. Squads hold at most 9 (`src/ai/squad-convoy.ts:16`).
- Too many: lends `SF_OPERATOR` men only, never the leader, from the end of the member list. With the starting order that is slot 2 first, the man with the only launcher. So a full team of 6 cut to 5 (ASSASSINATION, VEHICLE_CAPTURE) leaves its launcher at home. **[GAP]**
- With a helicopter booked nobody changes teams: size is whoever is alive.
- Hard floor: 3 alive to launch. After launch there is no floor but the casualty rules of §3.
- `unbundle` (`:435-453`) returns everybody at the end. A man the other team has meanwhile taken on its own operation comes back after that one.

---

# 3. Shared lifecycle

## 3.1 Stages, status and time budgets

| # | `SfStage` | Shown as | Status (`SF_STATUS_OF`) | Budget (s) |
|---|---|---|---|---|
| 0 | PLANNING | planning | 2 indepth planning | 15 |
| 1 | ASSEMBLING | assembling | 3 starting | 20 |
| 2 | RESEARCH | research | 2 | 15 |
| 3 | LOCATING | locating | 3 | max(300, walk ÷ 2.8 + 60); none while a helicopter is booked |
| 4 | REQUEST_INTEL | request intel | 2 | 120 |
| 5 | ONSITE_CONTEMPLATING | onsite contemplating | 4 ongoing | 15 |
| 6 | INDEPTH_PLANNING | indepth planning | 4 | 15 |
| 7 | IDENTIFYING_PARAMETERS | identifying parameters | 4 | 180 |
| 8 | EXECUTING | executing | 4 | by type, `SF_ON_TARGET` (the 180 in the table is never used) |
| 9 | CONSIDERING | considering | 4 | 40 |
| 10 | FINISHING | exfil | 4 | max(300, walk ÷ 2.8 + 60) |
| 11 | HOLDING | holding | 4 | 90 |
| 12 | RETREATING | retreating | 4 | 300 |
| 13 | EXTRACTING | extracting | 4 | 300 |
| 14 | REPLANNING | replanning | 4 | max(150, 1.5 × walk ÷ 2.8 + 60) |

## 3.2 Condition-driven transitions

`src/ai/op-records.ts:188-209`

```ts
 188  /** Next stage from the situation (condition-driven, never timed). */
 189  export function sfNextStage(stage: number, s: SfSituation): number {
 190    if (s.casualties > 0.6 && stage !== SfStage.FINISHING) return SfStage.RETREATING;
 191    // Compromised before the strike: outnumbered → hold (go to ground); viable → replan as a loud attack.
 192    if (s.detected && stage >= SfStage.LOCATING && stage <= SfStage.IDENTIFYING_PARAMETERS) return s.odds > 3 ? SfStage.HOLDING : SfStage.REPLANNING;
 193    if (stage === SfStage.HOLDING && s.odds > 3 && s.casualties > 0.3) return SfStage.EXTRACTING;
 194    switch (stage) {
 195      case SfStage.PLANNING: return s.routeReady ? SfStage.ASSEMBLING : stage;
 196      case SfStage.ASSEMBLING: return s.gathered >= 0.85 ? SfStage.RESEARCH : stage;
 197      case SfStage.RESEARCH: return s.intel >= 0.7 || s.urgent ? SfStage.LOCATING : SfStage.REQUEST_INTEL;
 198      case SfStage.REQUEST_INTEL: return s.intel >= 0.7 || s.eyesOn ? SfStage.LOCATING : s.atObservation && s.watchedBlind > 25 ? SfStage.REPLANNING : stage;
 199      case SfStage.LOCATING: return s.inserted ? SfStage.ONSITE_CONTEMPLATING : stage;
 200      case SfStage.ONSITE_CONTEMPLATING: return s.odds > 3 ? SfStage.HOLDING : SfStage.INDEPTH_PLANNING;
 201      case SfStage.INDEPTH_PLANNING: return s.entryReady ? SfStage.IDENTIFYING_PARAMETERS : stage;
 202      case SfStage.IDENTIFYING_PARAMETERS: return !s.targetValid ? SfStage.REPLANNING : s.atTarget ? SfStage.EXECUTING : stage;
 203      case SfStage.EXECUTING: return s.done ? SfStage.CONSIDERING : stage;
 204      case SfStage.CONSIDERING: return s.clear ? SfStage.FINISHING : stage;
 205      case SfStage.HOLDING: return s.odds <= 1.5 ? (s.casualties > 0.3 ? SfStage.FINISHING : SfStage.LOCATING) : stage;
 206      case SfStage.REPLANNING: return !s.targetValid ? SfStage.FINISHING : s.atTarget ? SfStage.EXECUTING : stage;
 207      default: return stage;
 208    }
 209  }
```

Checked in this order each second: casualties over 60 %, then detection, then the bad-odds hold, then the stage's own rule.

## 3.3 What each input means

| Input | Exact meaning | Where |
|---|---|---|
| `routeReady` | `routeX` set, else `route()` runs and returns true | `special-ops.js:566` |
| `gathered` | 1 with a helicopter booked; else share of the living within 25 m of the leader | `:548-551`, `:566` |
| `intel` | `recon.confidenceAt(team, x, z, 40)`: best confidence of any report whose uncertainty circle plus 40 m covers the target | `:545`, `src/ai/intel.ts:355` |
| `eyesOn` | within 45 m of the observation point, and the target is static or S(45 m of the target, 6 s) > 0. Static: CAPTURE, RAID, SIEGE, and VEHICLE_CAPTURE while the vehicle is empty | `:552-554` |
| `urgent` | POW_RESCUE, AMBUSH, target vehicle faster than 3 m/s; also in RESEARCH when the target is over 450 m off or a helicopter is booked | `:544`, `:568` |
| `inserted` | on foot within 70 m of the target, or the inserted mark (within 40 m of the route point) | `:568`, `:926` |
| `atObservation`, `watchedBlind` | within 45 m of the observation point; seconds there without eyes on | `:552-555`, `:569` |
| `entryReady` | `entryX` set | `:569` |
| `atTarget` | team centre within the type's strike radius, or on foot with the nearest man inside it | `:546`, `:569` |
| `odds` | S(80 m of the team, 8 s) ÷ men alive | `:485-486` |
| `detected` | the enemy holds a contact within 35 m of the team under 5 s old, or team suppression over 0.25. Counts only from LOCATING to IDENTIFYING, not aboard a vehicle, and only within 300 m of the target or at odds over 3; ignored for 40 s after HOLDING ends unless odds are 5 or more | `:488`, `:574-575` |
| `casualties` | 1 − alive ÷ alive at launch (men written off by `tidy` are taken out of the divisor) | `:547`, `:144` |
| `clear` | odds under 0.5 | `:575` |
| `home` | team centre within 90 m of any own flag | `:576`, `:844` |

## 3.4 Strike radius

`:546`: ASSASSINATION 60, AMBUSH 30, SIEGE 220, all others 25.

## 3.5 Order of work in one `run` step

1. Nobody alive: ends, `team lost` (`:495`).
2. Dark wait (`:497`).
3. `tidy` every 5 s from LOCATING on (`:503`).
4. Odds and detection.
5. The target position follows the vehicle (not when stealing, ambushing, or once a charge is set) or the victim (`:510-511`). A dead target vehicle sets `gone` (`:514`).
6. `done` and `valid` by type (`:517-523`), quoted in each operation's section.
7. The target vehicle moved more than 120 m from where the way was planned, with the team on foot from LOCATING on and not yet EXECUTING: over 900 m away counts as done, else a new approach from LOCATING (`:526-529`).
8. Done by somebody else before the team got to work: retask, else FINISHING, `target gone before it got there and none other in reach` (`:531-542`). A helicopter not yet flown is released; one in the air is sent to the exfil flag.
9. `lost` makes the target invalid (`:543`).
10. Second look: after 25 s blind at the first observation point, 250 m out, the point moves once to 140 m on the same bearing (`:558-563`).
11. `sfNextStage`.
12. REQUEST_INTEL → REPLANNING marks the target lost (`:580`), so REPLANNING goes to FINISHING on the next step. The mark does not look at why the stage changed: a team *spotted* at the observation point at odds of 3 or less takes the same step, so it goes home with `target not found` instead of going loud. **[GAP]**
13. The 4th entry into HOLDING becomes FINISHING, `compromised on every approach` (`:583-586`).
14. Over 900 s since launch: FINISHING once, `ran out of time` (`:588-591`).
15. No stage change: the watchdog (§3.7).
16. Stage change: timers reset, `enter()` runs (§5.4).
17. `act()` gives the orders (§5.3).
18. FINISHING, RETREATING or EXTRACTING with the team home or released: `end` (§6), unless its own charge still burns and nothing has been struck (`:626-630`).

## 3.6 Men who fall, are left behind, or sit in a parked carrier

- `fallen` (`:107-116`): on respawn a dead member leaves the operation. He goes to his own team if he was borrowed, else to a free sister team, else he belongs to nobody until the operation ends.
- Left behind (`:137-144`): with no helicopter booked and at least 3 alive, anybody more than 700 m farther from the target than the second-nearest man is dropped the same way.
- Ground carrier (`:124-136`): see §4.4.

## 3.7 Watchdog

`src/systems/special-ops.js:640-689`

```js
 640    watchdog(q, op, time, dist, strikeR) {
 641      const st = op.stage, inStage = time - (op.stageT ?? op.since);
 642      // Distance to the goal of a moving stage (-1: not a moving stage).
 643      let goal = -1;
 644      if (st === SfStage.LOCATING) goal = op.heli >= 0 || q.vehicle >= 0 ? -1 : Math.hypot(q.cx - (op.routeX ?? op.x), q.cz - (op.routeZ ?? op.z));
 645      else if (st === SfStage.REQUEST_INTEL && op.obsX !== undefined) goal = Math.hypot(q.cx - op.obsX, q.cz - op.obsZ);
 646      else if (st === SfStage.IDENTIFYING_PARAMETERS || st === SfStage.REPLANNING) goal = Math.max(0, dist - strikeR);
 647      else if (st === SfStage.FINISHING || st === SfStage.RETREATING || st === SfStage.EXTRACTING) goal = op.exX !== undefined ? Math.hypot(q.cx - op.exX, q.cz - op.exZ) : this.homeDist(q);
 648      if (goal >= 0 && goal < (op.bestD ?? 1e9) - 8) { op.bestD = goal; op.bestT = time; }
 649      const noProgress = goal >= 0 && time - (op.bestT ?? op.stageT) > SF_NO_PROGRESS;
 650      if (st === SfStage.LOCATING && op.heli >= 0) return;   // (riding() looks after that)
 651      // The walk in on foot gets time for its length (about 2.8 m/s for a team moving tactically, plus a minute),
 652      // not a flat five minutes that a 1.4 km infiltration can never meet.
 653      if (st === SfStage.LOCATING && op.heli < 0 && goal >= 0 && op.locD0 === undefined) op.locD0 = goal;
 654      if (st === SfStage.FINISHING && goal >= 0 && op.exD0 === undefined) op.exD0 = goal;
 655      if (st === SfStage.REPLANNING && op.dirT !== op.stageT) { op.dirT = op.stageT; op.dirD0 = goal * 1.5; }   // (slower: this last part is under fire)
 656      const walk = st === SfStage.LOCATING ? op.locD0 : st === SfStage.FINISHING ? op.exD0 : st === SfStage.REPLANNING ? op.dirD0 : undefined;
 657      const budget = st === SfStage.EXECUTING ? SF_ON_TARGET[op.type] : walk !== undefined ? Math.max(SF_STAGE_BUDGET[st], walk / 2.8 + 60) : SF_STAGE_BUDGET[st];
 658      if (!noProgress && inStage < budget) return;
 659      let next = -1, why = '';
 660      switch (st) {
 661        case SfStage.PLANNING: next = SfStage.ASSEMBLING; break;
 662        case SfStage.ASSEMBLING: next = SfStage.RESEARCH; why = 'went with the men gathered'; break;
 663        case SfStage.RESEARCH: next = SfStage.LOCATING; break;
 664        case SfStage.REQUEST_INTEL: next = SfStage.LOCATING; why = 'acting on the intel it had'; break;
 665        case SfStage.LOCATING: next = op.done ? SfStage.FINISHING : SfStage.REPLANNING; why = 'infiltration stalled, going in direct'; break;
 666        case SfStage.ONSITE_CONTEMPLATING: next = SfStage.INDEPTH_PLANNING; break;
 667        case SfStage.INDEPTH_PLANNING: op.entryX = op.entryX ?? op.x; op.entryZ = op.entryZ ?? op.z; next = SfStage.IDENTIFYING_PARAMETERS; break;
 668        case SfStage.IDENTIFYING_PARAMETERS: next = SfStage.REPLANNING; why = 'stalk stalled, going loud'; break;
 669        case SfStage.EXECUTING: next = SfStage.CONSIDERING; op.stalled = op.done ? '' : 'time on the target ran out'; why = op.stalled; break;
 670        case SfStage.CONSIDERING: next = SfStage.FINISHING; break;
 671        case SfStage.HOLDING: next = SfStage.EXTRACTING; op.stalled = 'pinned down'; break;
 672        case SfStage.REPLANNING:
 673          // (held up within sight of it: it is attacked from where they are)
 674          if (!op.done && !op.lost && this.nearest(q, op.x, op.z) < 130) { next = SfStage.EXECUTING; break; }
 675          next = SfStage.FINISHING; op.stalled = op.stalled || 'could not reach the target'; break;
 676        case SfStage.FINISHING:
 677          // The way home is blocked: another way, to another flag; after the third the team asks to be fetched.
 678          if ((op.exTries = (op.exTries || 0) + 1) < SF_EXFIL_TRIES) { op.exSkip = op.exFlag; op.exX = undefined; op.exD0 = undefined; op.stageT = time; op.bestD = 1e9; op.bestT = time; this.stats.exfilReroutes++; this.note(`${q.sfName}: way home blocked, another one`); return; }
 679          next = SfStage.EXTRACTING; break;
 680        default: // RETREATING / EXTRACTING: the walk home is stuck — release the team where it is
 681          op.release = true; op.stalled = op.stalled || 'exfil stalled'; break;
 682      }
 683      this.stats.watchdog = (this.stats.watchdog || 0) + 1;
 684      if (next >= 0) {
 685        if (op.heli >= 0 && !this.aboard(q)) this.releaseLift(q, op);
 686        this.note(`${q.sfName}: ${SF_STAGE_NAMES[st]} stalled after ${inStage.toFixed(0)} s${why ? ` — ${why}` : ''}`);
 687        op.stage = next;
 688      }
 689    }
```

Progress means the distance to the stage's goal shrank by 8 m or more. No progress for 75 s, or the stage budget used up, forces the listed step. An exfil is rerouted twice (tries 1 and 2); the third becomes EXTRACTING. A stuck RETREATING or EXTRACTING releases the team where it stands.

## 3.8 Every way an operation ends early

| Condition | Result | Text |
|---|---|---|
| Nobody alive | end, failed | `team lost` |
| Casualties over 60 %, any stage but FINISHING (it also turns EXTRACTING back into RETREATING, so no second lift request) | RETREATING | – |
| HOLDING, odds over 3 and casualties over 30 % | EXTRACTING | – |
| HOLDING for 90 s | EXTRACTING | `pinned down` |
| 4th HOLDING | FINISHING | `compromised on every approach` |
| 900 s since launch | FINISHING | `ran out of time` |
| Target gone, no other in reach | FINISHING | – |
| Not found from the observation points | REPLANNING, then FINISHING | `target not found, came home` |
| EXECUTING budget used up | CONSIDERING | `time on the target ran out` |
| REPLANNING stalled, nearest man 130 m or more off | FINISHING | `could not reach the target` |
| Helicopter down over 1350 m short, no second one | FINISHING | `no lift to the target` |
| Way home stuck | released in the field | `exfil stalled` |

There is no cancel by the commander or the player.

---

# 4. Shared transport and insertion

## 4.1 Booking the helicopter

`src/systems/special-ops.js:180-193`

```js
 180    /** A helicopter of their own takes the team to the drop point; false when there is none or it cannot. */
 181    book(q, op, time, cmd) {
 182      const g = this.fo.game, orch = g.ai.orchestrator, heli = this.lift(q.team);
 183      if (heli < 0 || !cmd || !cmd.insertionFor) return false;
 184      const P = this._p || (this._p = new Float32Array(2)); P[0] = op.dropX; P[1] = op.dropZ;
 185      const m = cmd.insertionFor(op.dropX, op.dropZ, false, true, P);
 186      if (!orch.requestInsertion(heli, q, P[0], P[1], m, time)) return false;
 187      op.heli = heli; op.heliT = time; op.flown = false; op.outT = undefined; op.rides = (op.rides || 0) + 1;
 188      { const v = g.vehicles.list[heli]; op.liftWait = 100 + Math.hypot(v.pos.x - q.cx, v.pos.z - q.cz) / 15; } this.stats.airInsertions = (this.stats.airInsertions || 0) + 1;
 189      return true;
 190    }
 191  
 192    /** A transport helicopter of the side that is free now. */
 193    lift(team) { const O = this.fo.game.ai.orchestrator; return O && O.idleTransport ? O.idleTransport(team) : -1; }
```

- When: at launch, before the team is resized, if the drop point is over 900 m from the team. Once more from `riding` if the first ride ended over 1350 m short, as long as only one was used (`op.rides > 1` refuses).
- Which: the first transport helicopter `idleTransport` accepts (`src/ai/vehicle-orchestrator.ts:794-798`): alive, not locked, own side, bot pilot in seat 0, `PARKED`, no squad, no insertion, no radio job, altitude ≤ 2.5, health ≥ 50 %. A ship's helicopter counts.
- Wait allowed: `liftWait = 100 + distance ÷ 15` s.
- `requestInsertion` (`vehicle-orchestrator.ts:872-905`):
  - Pick-up in the field when the team is over 300 m from the aircraft, or it is a ship's. Needs 60 % of the men found within 450 m to be within 150 m of the gathering point, and a free seat. The aircraft lands on open ground found within 90 m of them (`heliLz`, `:1015`).
  - Otherwise seats are booked within max(350, distance + 60) and the team walks to the pad.
  - Order becomes `AIRLIFT`, posture `MOUNTED`.

## 4.2 Alone in the aircraft

`exclusive` is set whenever the vehicle is sent for a squad that has `sfName` (`vehicle-orchestrator.ts:103-112`, `:377`). Its effect:

| Rule | Where |
|---|---|
| No other squad may share or join | `sameWay :604`, `liftRoom :642`, `joinInsertion :651` |
| No minimum load (a heavy transport needs 35 % otherwise) | `loadGate :631` |
| Never picks up spare men on the way | `:1285`, `:1289` |
| `boardSquad` refuses others, and refuses the team if others sit there | `:2341` |
| Pad wait after the first man is in: up to 90 s (45 s, or 12 s, for others) | `:4292-4293` |

## 4.3 Method of insertion

`insertionFor(x, z, hot = false, specialists = true)` → `chooseInsert` (`src/ai/commander.ts:2772-2811`):

`src/ai/commander.ts:2772-2808`

```ts
2772    private chooseInsert(x: number, z: number, hot: boolean, specialists = false, out: Float32Array | null = null): number {
2773      const list = this.game.vehicles.list, t = this.game.map.terrain;
2774      let aa = false;
2775      for (let i = 0; i < list.length; i++) {
2776        const v = list[i], a = this.orch.manifests[i].archetype;
2777        if (!v.alive || !v.occupied || v.team !== this.enemy || (a !== Archetype.SAM && a !== Archetype.SPAAG)) continue;
2778        if (this.knownEnemy(this.S + i) && Math.hypot(v.pos.x - x, v.pos.z - z) < 650) { aa = true; break; }
2779      }
2780      const B = (this.game as any).ai && (this.game as any).ai.board, F = (this.game as any).ai && (this.game as any).ai.frontline;
2781      const zone = F ? F.zoneAt(this.team, x, z) : 0;
2782      const danger = Math.min(10, (zone === 2 ? 3 : zone === 3 ? 5 : zone === 4 ? 4 : 0) + 0.6 * (B ? B.strengthNear(this.team, x, z, 150, this.game.time, 30) : this.enemiesNearPoint(x, z, 150)) + (hot ? 2.5 : 0));
2783      let dh = 0;
2784      const h0 = t.height(x, z);
2785      for (let k = 0; k < 6; k++) { const a = k * 1.047; dh = Math.max(dh, Math.abs(t.height(x + Math.cos(a) * 9, z + Math.sin(a) * 9) - h0)); }
2786      const slope = Math.atan(dh / 9) * 180 / Math.PI;
2787      const urban = (this.game as any).ai && (this.game as any).ai.urban ? (this.game as any).ai.urban.at(x, z) : 0;
2788      const obstacles = !t.inBounds(x, z, 30) || this.game.nav.blocked(x, z, true) || this.foliage.at(x, z) >= 0.15 || urban > 0.3;
2789      const fr = (this.game as any).floors, roof = specialists && fr && fr.rooftopAt ? fr.rooftopAt(x, z, 120) : null;
2790      const D = this.delib.begin(this.team + 7700, this.game.time, 0.55, 0);
2791      D.propose(Insert.LAND, 0.9); D.propose(Insert.QUICK, 0.8); D.propose(Insert.HOVER_JUMP, 0.7); D.propose(Insert.ROPE, 0.6);
2792      D.propose(Insert.ROOFTOP, roof ? 0.95 : 0); D.propose(Insert.PARA, 0.4 + (aa ? 0.7 : 0));
2793      for (let m = D.next(); m >= 0; m = D.next()) {
2794        let r = 1;
2795        switch (m) {
2796          case Insert.LAND: r = D.check(!aa, danger <= 2, 1 - slope / 20, slope <= 10 && !obstacles, true); break;
2797          case Insert.QUICK: r = D.check(!aa, danger > 2 && danger <= 5, 1 - slope / 24, slope <= 12 && !obstacles, true); break;
2798          case Insert.HOVER_JUMP: r = D.check(!aa && slope > 10, danger <= 5, 0.7, slope <= 24 && this.foliage.at(x, z) < 0.5, true); break;
2799          case Insert.ROPE: r = D.check(!aa, danger <= 5, 0.7, true, true); break;
2800          case Insert.ROOFTOP: r = D.check(!!roof, danger <= 5, 0.9, !!roof, true); break;
2801          case Insert.PARA: r = D.check(aa || danger > 5, true, 0.6, true, true); break;
2802        }
2803        if (r === 0) { D.choose(m); if (out && roof && m === Insert.ROOFTOP) { out[0] = roof.x; out[1] = roof.z; } this.insertStats[m]++; return m; }
2804      }
2805      D.none();
2806      this.insertStats[Insert.ROPE]++;
2807      return Insert.ROPE;
2808    }
```

| `Insert` | Utility | Conditions |
|---|---|---|
| ROOFTOP 5 | 0.95 | flat roof within 120 m, danger ≤ 5. Drops at the roof point. Checked first, for special forces only |
| LAND 0 | 0.9 | no known SAM / SPAAG within 650 m, danger ≤ 2, slope ≤ 10°, no obstacles |
| QUICK 3 | 0.8 | no air defence, danger over 2 up to 5, slope ≤ 12°, no obstacles |
| HOVER_JUMP 4 | 0.7 | no air defence, slope over 10° up to 24°, foliage under 0.5, danger ≤ 5 |
| ROPE 1 | 0.6 | no air defence, danger ≤ 5 |
| PARA 2 | 0.4, or 1.1 with air defence | air defence known, or danger over 5 |
| none passes | – | ROPE |

ROOFTOP does not check air defence. With known air defence, PARA (1.1) outranks it.

Flight (`ctlTransportHeli`, `vehicle-orchestrator.ts:4272-4476`):

| Item | Value |
|---|---|
| Cruise height | 25; 16 with known air defence on the way; 115 for a parachute drop |
| Flares | between 300 and 120 m from the drop |
| Wave-off, once | 60–450 m out: 3+ contacts within 80 m, or damage rate over 5 % of hull, or crew threat ≥ 2.5. New zone from `secondaryLz` (`:2953`): 160, 210 or 250 m off (115, 145 or 175 from the squad's objective flag if it has one), on 12 bearings away from the threat |
| Rope | from within 45 m; first man after 1.5 s; hover 13; steady when under 7 m off, under 4 m/s, 7–19 m up; one man per 0.55 s |
| Hover jump / rooftop | hover 3 / 2; steady under 5 m off, under 3 m/s, 1.2–5 m up; 0.35 s a man |
| Rope time limit | 40 s, then the rest get out as they are |
| Parachute | run-in within 95 m, a line of 320 m, 0.3 s a man; under 70 m high within 220 m it opens out and runs in again |
| Landing | tried 30 s, or until 5 s without sinking 0.5 m below 24 m; two other spots, then ropes |
| Unloading | quick 3.5 s, full 8 s at most |

`finishInsertion` (`:1048-1064`) sets an ATTACK order when the squad has a commander objective it does not own. The special operation writes its own order over it at its next step.

## 4.4 Riding, forced landing, re-ride, walking on

`src/systems/special-ops.js:729-755`

```js
 729    riding(q, op, time, dist) {
 730      if (op.heli < 0) return false;
 731      const ride = this.aboard(q);
 732      // The target has moved on: the drop follows it (until the helicopter is nearly there).
 733      if (Math.hypot(op.x - op.planX, op.z - op.planZ) > SF_REPLAN && !(op.flown && ride && Math.hypot(ride.pos.x - op.dropX, ride.pos.z - op.dropZ) < 200)) { this.route(q, op); this.redirect(q, op); }
 734      if (ride && ride.id === op.heli) {
 735        // (forced down on the way: everybody out, not the last two sitting in a wreck)
 736        const M = this.fo.game.ai.orchestrator.manifests[op.heli];
 737        // (nor those who were in when it gave the job up and went home without the rest)
 738        if (ride.altitude < 1.5 && ((op.flown && (M.mode === VMode.PARKED || M.mode === VMode.SERVICE)) || (M.insertSquad !== q.id && M.mode !== VMode.BOARDING))) {
 739          for (let i = 0; i < q.count; i++) { const s = this.fo.game.soldiers[q.members[i]]; if (s.alive && s.vehicle === ride) ride.exit(s); }
 740        } else { if (ride.altitude > 5) op.flown = true; op.outT = undefined; return true; }
 741      }
 742      if (op.outT === undefined) op.outT = time;
 743      // (it has to fly out to them first, at some 20 m/s, and they have to get in)
 744      const V = this.fo.game.vehicles.list[op.heli], out = time - op.outT;
 745      if (op.flown ? out < 3 : V.alive && time - op.heliT < op.liftWait && ((this.fo.game.ai.orchestrator.manifests[op.heli].insertSquad === q.id && (q.vehicle === op.heli || q.order === Order.AIRLIFT)) || time - op.heliT < 8)) return true;
 746      this.releaseLift(q, op);
 747      op.stageT = time; op.bestD = 1e9; op.bestT = time; op.locD0 = undefined; op.outT = undefined; op.flown = false;
 748      const far = dist > SF_WALK * 1.5;
 749      // (from here on foot: it used to walk back half a kilometre to a carrier that had room)
 750      if (!far) { op.down = true; q.noLiftUntil = time + 300; }
 751      if (far && !(op.rides > 1) && this.book(q, op, time, this.fo.game.ai.commanders[q.team])) { this.note(`${q.sfName}: down ${dist.toFixed(0)} m short, another helicopter is coming`); return true; }
 752      if (far) { op.stage = SfStage.FINISHING; op.stalled = 'no lift to the target'; }
 753      this.note(`${q.sfName}: on the ground, ${dist.toFixed(0)} m to go${far ? ' — called off' : ''}`);
 754      return false;
 755    }
```

- The drop follows a target that moved over 120 m, until the aircraft is within 200 m of it.
- Thrown out of a grounded helicopter: altitude under 1.5 and either it has flown and is `PARKED` or in `SERVICE`, or it no longer works for this team and is not boarding.
- "Flown" is set at altitude over 5. After the last man is out, 3 s later the ride is over.
- Before take-off the team waits while the aircraft lives, `liftWait` has not run out, and the booking still stands (8 s grace).
- Landed within 1350 m: on foot from there, no other lift for 300 s. Farther: one more helicopter, else the operation is called off.

Ground carriers:

- Used only through the general boarding rule (`vehicle-orchestrator.ts:1206-1273`). The team asks for nothing itself: it gets a MOVE order to the drop point, and may be picked up on the way.
- Gate `REBOARD_TRANSPORT` (`src/ai/purpose-gate.ts:119-131`): goal at least 250 m off, same landmass, and not "pinned", which here means no contact in the last 10 s and no BOUND, FLANK or HOLD posture (`vehicle-orchestrator.ts:1216-1218`). The gate's 120 m carrier distance is fed 0 here, so the working limit is the 400 m below.
- For special forces: an empty carrier with nobody else aboard or booked, within 400 m, never a transport helicopter, health ≥ 40 %, 75 % of the men within 450 m also within 180 m of it, seats for the squad (one or two short is accepted).
- `act` sends the team to the drop point only if it was not set down yet, it is in a vehicle or over 730 m from the target (480 + 250), and over 60 m from the drop (`special-ops.js:924`). Otherwise it walks to the route point.
- `tidy` puts everybody out of a ground carrier (never out of the vehicle being stolen) when it is slower than 3 m/s and either within 480 m of the target, or has stood within 15 m for over 25 s. Then no lift for 240 s or 60 s.

Naval transport does not exist for these operations: `SfTransport.NAVAL` and `.NONE` (`src/ai/op-records.ts:44`) are never assigned. **[DEAD]**

## 4.5 Giving a lift up

`releaseLift` (`:792-802`) → `cancelInsertion` (`vehicle-orchestrator.ts:977-989`): before take-off only. The seats and the aircraft are freed. An aircraft already in the air finishes its flight.

## 4.6 Extraction

EXTRACTING publishes `EXTRACT_REQUEST` at priority 4 from the leader's place. It can be claimed by an idle transport helicopter within 1800 m that has been idle for 20 s (`vehicle-orchestrator.ts:4317-4318`), or an empty ground carrier within 500 m (`:3285`). Checks at `:1486-1495`: fewer than 4 contacts within 90 m for aircraft (3 on the ground), hull over 45 % (35 % on the ground), seats for the squad (half of it after 12 s).

There is no booked extraction: a team walks home unless it reaches EXTRACTING. The normal ending, FINISHING, never calls for a lift. **[GAP]**

---

# 5. Shared routing, fire discipline, smoke, intel

## 5.1 Approach

`src/systems/special-ops.js:815-830`

```js
 815    route(q, op) {
 816      const g = this.fo.game, fol = g.ai.foliage, urb = g.ai.urban;
 817      this.watch(q.team, g.time);
 818      const cover = (x, z) => (fol ? fol.at(x, z) : 0) + (urb ? urb.at(x, z) * 0.8 : 0) - g.nav.watchedAt(q.team, x, z) * 0.12;
 819      const ok = (x, z) => g.map.terrain.inBounds(x, z, 10) && !g.nav.blocked(x, z) && (!g.nav.sameLandmass || g.nav.sameLandmass(op.x, op.z, x, z));
 820      let best = -1e9;
 821      op.routeX = op.planX = op.x; op.routeZ = op.planZ = op.z; op.dropX = undefined;
 822      for (let k = 0; k < 16; k++) {
 823        const a = k * Math.PI / 8, x = op.x + Math.sin(a) * SF_NEAR, z = op.z + Math.cos(a) * SF_NEAR, dx = op.x + Math.sin(a) * SF_DROP, dz = op.z + Math.cos(a) * SF_DROP;
 824        if (!ok(x, z)) continue;
 825        const out = ok(dx, dz), u = cover(x, z) + (out ? cover(dx, dz) : -0.5) - Math.hypot(x - q.cx, z - q.cz) / 1500;
 826        if (u > best) { best = u; op.routeX = x; op.routeZ = z; op.dropX = out ? dx : x; op.dropZ = out ? dz : z; }
 827      }
 828      if (op.dropX === undefined) { op.dropX = op.routeX; op.dropZ = op.routeZ; }
 829      return true;
 830    }
```

## 5.2 What the enemy watches, and A* cost

- `watch` (`special-ops.js:168-178`): enemy flags radius 130 (220 for a base), weight 5; contacts up to 90 s old, vehicles radius 160 weight 7, men radius 110 weight 5. Places within 40 m merge: the larger radius, weight + 25 % of the new one, at most 12. At most 64 places. Rebuilt every 4 s while the side has an operation running, and at each `route`.
- `setWatched` (`src/systems/navigation.js:725-735`): per 8 × 8-cell block, `weight × (1 − d/r)`, summed, at most 24.
- A route pays it only while `q.quiet` is set (`src/entities/ai-agent.js:312`): on foot, in the stages of `SF_QUIET`. In the region search it is added to the step cost of 1 (`navigation.js:383`), in the cell search to each cell's cost (`:1154`).
- Not quiet: PLANNING, EXECUTING and REPLANNING.
- Vehicles carrying the team do not use it.
- Own mines add 30 per stamped cell for the side that laid them (`navigation.js:744-752`).

## 5.3 Orders and fire by stage

| Stage | Order and place | `destR` | Fire |
|---|---|---|---|
| PLANNING, RESEARCH, ONSITE, INDEPTH | none new | – | held |
| ASSEMBLING | MOVE to the leader; none with a helicopter booked | 12 | held |
| REQUEST_INTEL | MOVE to the observation point | 25 | held |
| LOCATING | MOVE to the drop point, then to the route point | 25 | held |
| IDENTIFYING | MOVE to the entry until within 15 m, then to the target | 10, then 15 | held |
| REPLANNING | MOVE to the target | 10 | free |
| EXECUTING | by type | by type | free (AMBUSH held until sprung) |
| CONSIDERING | MOVE to the exfil flag | 30 | free |
| FINISHING, RETREATING, EXTRACTING | MOVE to the exfil flag | 30 | held |
| HOLDING | MOVE to the best of 12 places 90 m off: foliage + urban − 0.3 × S(60 m, 10 s) | 10 | held |

"Held" is `holdFireUntil = time + 3`, renewed each second. The rule in `src/ai/perception-utility.ts:999`: engaging, suppressing and investigating score 0, unless a visible enemy is within 35 m, or he is threatened and his suppression is over 0.45.

## 5.4 On entering a stage

`src/systems/special-ops.js:851-891`

```js
 851    enter(q, op, time) {
 852      const g = this.fo.game, L = q.leader >= 0 ? g.soldiers[q.leader] : null, sig = this.fo.signals, RL = g.radioLog;
 853      switch (op.stage) {
 854        case SfStage.ASSEMBLING:
 855          // Kit check at the HQ: magazines topped up before going out.
 856          for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive && this.home(q, s.pos.x, s.pos.z)) for (const w of s.weapons) if (w.reserve !== Infinity) w.reserve = Math.max(w.reserve, w.def.reserve); }
 857          break;
 858        case SfStage.REQUEST_INTEL: {
 859          // Eyes needed: an observation point 250 m short of the target, and a request to the side's recon — the
 860          // nearest free sniper / scout within 900 m is offered an overwatch post on the target area.
 861          const yaw = Math.atan2(q.cx - op.x, q.cz - op.z);
 862          op.obsX = op.x + Math.sin(yaw) * 250; op.obsZ = op.z + Math.cos(yaw) * 250;
 863          this.requestEyes(q, op, time);
 864          if (RL && L) RL.push(3, q.team, q.sfName, `HQ, need eyes on ${op.label}. Over.`, false);
 865          break;
 866        }
 867        case SfStage.INDEPTH_PLANNING: {
 868          // Entry: of three bearings around the approach (±40°), the most concealed one at 45 m from the target.
 869          const fol = g.ai.foliage, urb = g.ai.urban, base = Math.atan2((op.routeX ?? q.cx) - op.x, (op.routeZ ?? q.cz) - op.z);
 870          let bu = -1e9;
 871          for (const da of [0, 0.7, -0.7]) {
 872            const a = base + da, x = op.x + Math.sin(a) * 45, z = op.z + Math.cos(a) * 45;
 873            if (g.nav.blocked(x, z)) continue;
 874            const u = (fol ? fol.at(x, z) : 0) + (urb ? urb.at(x, z) : 0) - g.ai.board.strengthNear(q.team, x, z, 30, time, 20) * 0.4;
 875            if (u > bu) { bu = u; op.entryX = x; op.entryZ = z; }
 876          }
 877          if (op.entryX === undefined) { op.entryX = op.x; op.entryZ = op.z; }
 878          break;
 879        }
 880        case SfStage.CONSIDERING:
 881          if (L && L.alive) sig.smoke(L, L.pos.x + Math.sin(Math.atan2(op.x - L.pos.x, op.z - L.pos.z)) * 12, L.pos.z + Math.cos(Math.atan2(op.x - L.pos.x, op.z - L.pos.z)) * 12, 'white');
 882          break;
 883        case SfStage.REPLANNING:
 884          // Compromised but viable: go loud — a red-smoke mark and an air strike request on the target.
 885          if (!op.lost && L && L.alive) { sig.smoke(L, op.x, op.z, 'red'); g.ai.radio.publish(RadioType.CAS_REQUEST, q.team, L.id, q.id, op.x, g.map.terrain.height(op.x, op.z), op.z, -1, 3, time); }
 886          break;
 887        case SfStage.EXTRACTING:
 888          if (L && L.alive) { sig.smoke(L, L.pos.x, L.pos.z, 'green'); g.ai.radio.publish(RadioType.EXTRACT_REQUEST, q.team, L.id, q.id, L.pos.x, L.pos.y, L.pos.z, -1, 4, time); }
 889          break;
 890      }
 891    }
```

- Smoke (`src/systems/signals.js:21-32`): white radius 7 for 16 s and blocks sight; red and green radius 3.5 for 30 s, and send a `SMOKE_MARK` on the air net (type 3 red, 4 green).
- No smoke item is used up. The leader has to be alive.
- Going loud asks for close air support at priority 3. The request lives 45 s (an extraction request 60 s, `src/ai/radio-bus.ts:47`); no aircraft is reserved for the team.
- FINISHING pops nothing.

## 5.5 Break contact and way home

- CONSIDERING: one white smoke 12 m from the leader toward the target, free fire, already walking to the exfil flag. Left when odds are under 0.5, or after 40 s.
- Exfil flag (`exfil`, `:833-842`): own flag with the lowest `distance + 80 × S(150 m, 45 s)`, + 600 for the flag whose way was blocked. Chosen again if the flag is lost.

## 5.6 Observation and support

- `requestEyes` (`:894-907`): the nearest own sniper, scout or marksman within 900 m of the target who is on foot, not in this team and has no active duty. Offered an overwatch post 300 m from the target for 90 s at utility 0.8, prone, free to fire.
- The team's own sniper takes an overwatch post on the target from ONSITE to CONSIDERING (`src/systems/field-duty.js:99-103`): 60–600 m from the target, at most 400 m to walk, within 350 m of the team (`:129-136`). `REPLANNING` is outside that range of stages, so a loud attack has no overwatch. **[GAP]**
- The preferred roles and vehicles by type (`SF_PRIO_ROLES`, `SF_PRIO_VEH`, `op-records.ts:212-222`), `sfStyle` and `sfBehavior` are panel text. No such support is ever sent. **[STUB]**

## 5.7 Other rules that touch the teams

- A team on an operation does not count as encircled for morale (`src/systems/field-ops.js:560`).
- Special forces take a downed enemy leader, operator, sniper or special-forces man prisoner alive instead of shooting him, within 14 m (`src/systems/downed.js:172-188`).
- `deceptionChance` 0.45 for special forces (`src/ai/emergent.ts:300`).

---

# 6. Shared ending and payoff

`src/systems/special-ops.js:1025-1047`

```js
1025    end(q, time, why, aborted) {
1026      const g = this.fo.game, op = q.sfOp;
1027      // Success is the target dealt with by the team itself and somebody back to tell of it; anything else has failed, however tidily it ended.
1028      const won = !!op && !!op.struck && q.alive > 0;
1029      if (won) { this.stats.completed++; if (this.home(q, q.cx, q.cz)) this.stats.homeAfter++; } else this.stats.aborted++;
1030      if (g.learning && op) g.learning.opClosed(q.team, op, won ? 0 : 1); // SUCCEEDED / FAILED
1031      for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.vengeTarget >= 0) s.vengeTarget = -1; }
1032      if (op && op.vehicle !== undefined) { const v = g.vehicles.list[op.vehicle]; if (v) v.sfDrive = null; }
1033      this.note(`${q.sfName}: ${op ? SF_TYPE_NAMES[op.type] : 'operation'} finished — ${why}; ${X_STATUS_NAMES[XStatus.FINISHED]}, back on HQ standby`);
1034      if (op) {
1035        op.status = XStatus.FINISHED;
1036        const r = this.recordOf(q, op);
1037        r.outcome = `${won ? 'DONE' : 'FAILED'}: ${why}`; void aborted; r.endedAt = time;
1038        this.history.push(r); if (this.history.length > 16) this.history.shift();
1039      }
1040      this.unbundle(q, op);
1041      q.sfOp = null; q.sfStatus = XStatus.STANDBY; q.held = `${q.sfName} on HQ standby`; q.holdFireUntil = 0; q.quiet = false; q.sfWaitT = 0;
1042      // Back to HQ to rest and refit before the next one (two minutes).
1043      q.sfT = this.fo.game.time + 120;
1044      const bf = g.capture.flags.find((f) => f.base && f.owner === q.team) || null;
1045      if (bf) { q.order = Order.MOVE; q.destX = bf.x; q.destZ = bf.z; q.destR = 30; q.planTime = -100; }
1046      void time;
1047    }
```

- Success = `struck` and at least one man alive at the end. Being home is counted but not required.
- `struck` is set by: a team member killing the victim (`:97`); a team member destroying the target vehicle, unless it was to be stolen (`:99`); a freed prisoner (`field-ops.js:1716`); and the per-type rules.
- The `aborted` argument is ignored (`void aborted`). **[DEAD]**
- After it: 120 s rest, MOVE to the base flag (`destR` 30), then standby.

What a success pays, for every type:

| Payoff | Value |
|---|---|
| Tickets | nothing directly. Every enemy killed costs his side 1 of its 900 tickets (`capture.js:66`), as in any fight |
| Intel | nothing |
| Learning | reward 1.2 on success, −0.8 on failure (`src/ai/micro-mlp.ts:131-134`), not read back by special operations (§1.8) |
| Statistics and log | `completed` / `aborted`, `struck`, `homeAfter`, last 16 records in the panel |
| The team | returns to standby after 120 s whether it won or lost |

Only what the operation did to the world remains: a dead vehicle, a flipped flag, a freed man, a dead commander.

## 6.1 `SfStatus` and `SfPhase`: the older machine that nothing runs

`src/ai/operations.ts:98-136`

```ts
  98  export const SfStatus = { STANDBY: 0, CONTEMPLATING: 1, PLANNING: 2, STARTING: 3, ONGOING: 4, FINISHED: 5 } as const;
  99  export const SF_STATUS_NAMES = ['standby', 'contemplating', 'indepth planning', 'starting', 'ongoing', 'finished'];
 100  export const SfType = { POW_RESCUE: 0, CAPTURE: 1, SIEGE: 2, ASSASSINATION: 3, DESTRUCTION: 4, RAID: 5, VEHICLE_CAPTURE: 6, AMBUSH: 7 } as const;
 101  export const SF_TYPE_NAMES = ['POW Rescue', 'Capture', 'Siege', 'Squad Assassination', 'Destruction', 'Raids', 'Vehicle Capture', 'Advanced Ambush'];
 102  export const SfPhase = {
 103    TARGET_SELECTION: 0, INTEL_DEEP_SCAN: 1, INFILTRATION_ROUTE: 2, KIT_PREP: 3, INSERTION: 4, STALK: 5, STRIKE: 6, EXECUTION: 7,
 104    BREAK_CONTACT: 8, EXFIL: 9, DEBRIEF: 10, GO_LOUD: 11, EVASION: 12, EMERGENCY_EXTRACTION: 13, ABORT_SCATTER: 14,
 105  } as const;
 106  export const SF_PHASE_NAMES = ['Target Selection', 'Intel Deep-Scan', 'Infiltration Route', 'Kit & Transport Prep', 'Insertion', 'Stalk / Approach',
 107    'Breach / Strike', 'Objective Execution', 'Break Contact', 'Exfil Transit', 'Debrief / Stand-down', 'Go-Loud Adaptation', 'Evasion & Hide',
 108    'Emergency Extraction', 'Abort & Scatter'];
 109  
 110  /**
 111   * Next special-operation phase from the team's situation (condition-driven, never timed).
 112   * @param intelConf recon confidence on the target; @param urgent target about to leave / prisoner about to move
 113   * @param atTarget team within striking distance; @param objectiveDone; @param detected compromised before the strike
 114   * @param odds enemy : team strength around them; @param casualties fraction lost; @param home back on friendly ground
 115   */
 116  export function sfNextPhase(phase: number, intelConf: number, urgent: boolean, routeReady: boolean, kitReady: boolean, inserted: boolean, atTarget: boolean,
 117    objectiveDone: boolean, detected: boolean, odds: number, casualties: number, clear: boolean, home: boolean): number {
 118    if (casualties > 0.6) return SfPhase.ABORT_SCATTER;
 119    if (phase >= SfPhase.STALK && phase <= SfPhase.EXECUTION && detected && odds > 3) return SfPhase.EVASION;
 120    if (phase === SfPhase.STALK && detected && odds <= 3) return SfPhase.GO_LOUD;
 121    if (phase === SfPhase.EVASION && odds > 3 && casualties > 0.3) return SfPhase.EMERGENCY_EXTRACTION;
 122    switch (phase) {
 123      case SfPhase.TARGET_SELECTION: return SfPhase.INTEL_DEEP_SCAN;
 124      case SfPhase.INTEL_DEEP_SCAN: return intelConf >= 0.7 || urgent ? SfPhase.INFILTRATION_ROUTE : phase;
 125      case SfPhase.INFILTRATION_ROUTE: return routeReady ? SfPhase.KIT_PREP : phase;
 126      case SfPhase.KIT_PREP: return kitReady ? SfPhase.INSERTION : phase;
 127      case SfPhase.INSERTION: return inserted ? SfPhase.STALK : phase;
 128      case SfPhase.STALK: case SfPhase.GO_LOUD: return atTarget ? SfPhase.STRIKE : phase;
 129      case SfPhase.STRIKE: return SfPhase.EXECUTION;
 130      case SfPhase.EXECUTION: return objectiveDone ? SfPhase.BREAK_CONTACT : phase;
 131      case SfPhase.BREAK_CONTACT: return clear ? SfPhase.EXFIL : phase;
 132      case SfPhase.EVASION: return odds <= 1.5 ? SfPhase.EXFIL : phase;
 133      case SfPhase.EMERGENCY_EXTRACTION: case SfPhase.EXFIL: case SfPhase.ABORT_SCATTER: return home ? SfPhase.DEBRIEF : phase;
 134      default: return phase;
 135    }
 136  }
```

`SfStatus`, `SF_STATUS_NAMES`, `SfPhase`, `SF_PHASE_NAMES` and `sfNextPhase` are used only by `tools/ai-tests.mjs` (`:623-630`). The game uses `XStatus` and `SfStage` from `src/ai/op-records.ts`. **[DEAD in the game]**

| Old phase | Nearest running stage | Difference |
|---|---|---|
| TARGET_SELECTION | none | done in `contemplate` before the operation exists |
| INTEL_DEEP_SCAN | RESEARCH | old: waits in place until confidence 0.7 or urgent. Now: goes to look for itself (REQUEST_INTEL), and counts as urgent when over 450 m off |
| INFILTRATION_ROUTE | PLANNING | now first, before the intel |
| KIT_PREP | ASSEMBLING | old: kit ready. Now: 85 % gathered; magazines filled on entry |
| INSERTION | LOCATING | – |
| STALK | ONSITE, INDEPTH, IDENTIFYING | one phase became three |
| STRIKE | none | `atTarget` goes straight to EXECUTING |
| EXECUTION | EXECUTING | old: detection at odds over 3 breaks it off. Now: detection is ignored once executing |
| BREAK_CONTACT | CONSIDERING | – |
| EXFIL | FINISHING | – |
| DEBRIEF | none | `end()` closes the operation at once |
| GO_LOUD | REPLANNING | now also entered from a lost target and from stalls |
| EVASION | HOLDING | old: at odds ≤ 1.5 goes home. Now: carries on (LOCATING) unless casualties are over 30 % |
| EMERGENCY_EXTRACTION | EXTRACTING | – |
| ABORT_SCATTER | RETREATING | the men do not scatter: they walk to one flag together |
| none | REQUEST_INTEL | new, no old equivalent |

`SfStatus` and `XStatus` hold the same six values and texts; only the name of value 2 differs (`PLANNING` and `INDEPTH_PLANNING`).

---

# 7. `SfType.POW_RESCUE` (0, "POW Rescue")

`src/ai/operations.ts:100`; candidate `src/systems/special-ops.js:302-316`; target state `:518`; execution `:979`; freeing `src/systems/field-ops.js:1703-1720`.

## Trigger and importance

`src/systems/special-ops.js:302-316`

```js
 302      // POW rescue: a group of our prisoners in one place, or a valuable one (leader, SF, pilot, specialist).
 303      const groups = this._pg || (this._pg = new Map());
 304      groups.clear();
 305      for (const id of this.fo.pows) {
 306        const p = g.soldiers[id];
 307        if (!p || p.team !== team || p.pow !== 1 || off(p.pos.x, p.pos.z)) continue;
 308        const key = `${Math.round(p.pos.x / 60)},${Math.round(p.pos.z / 60)}`;
 309        const e = groups.get(key) || { n: 0, x: p.pos.x, z: p.pos.z, id, vip: false };
 310        e.n++; if (p.cls === 0 || p.role === 10 || p.role === 12 || p.pilot) e.vip = true;
 311        groups.set(key, e);
 312      }
 313      for (const e of groups.values()) {
 314        const imp = e.n >= 3 ? 0.8 : e.vip ? 0.77 : e.n === 2 ? 0.68 : 0.55;
 315        push(SfType.POW_RESCUE, imp, `${e.n} prisoner${e.n > 1 ? 's' : ''}`, e.x, e.z, { pow: e.id, why: e.vip ? 'a leader / specialist among them' : '' });
 316      }
```

- Own men held prisoner (`pow === 1`), grouped by 60 m grid cell. Not in the enemy's walled base before its siege phase; within reach.
- No contact or report is needed: the side always knows where its prisoners are. **[GAP]**
- Valuable: class LEADER, role special forces (10) or sniper (12), or a pilot.
- 0.80 for 3 or more, 0.77 with a valuable man, 0.68 for two, 0.55 for one. Groups of one or two ordinary men never pass either bar. **[UNREACHABLE]**
- A group cut by a grid line counts as two.
- Second team: never (0.80 is under 0.85). No type cooldown beyond the shared 150 s. Faction difference: none.

## Force and gear

Size 7 (§2.5 for borrowing and going short). Standard gear (§2.2). No satchel, no special item, no drone order.

## Transport

Shared rules (§4). `urgent`, so it never waits for the dark. Fallback label EXTRACTION over 900 m, else RETREAT (display only).

## States in order

1. PLANNING → ASSEMBLING (85 % gathered or 20 s) → RESEARCH.
2. RESEARCH → LOCATING at once (`urgent`). REQUEST_INTEL is never entered.
3. LOCATING: ride to the drop, or walk to the route point 150 m out.
4. ONSITE (odds over 3: HOLDING) → INDEPTH → IDENTIFYING: entry at 45 m, then the target with `destR` 15.
5. Within 25 m → EXECUTING: `ATTACK`, `destR` 8, fire free.
6. Freed → CONSIDERING → FINISHING → home.

| Value | |
|---|---|
| Strike radius | 25 |
| Time on target | 90 s |
| Done | the prisoner is dead or no longer `pow === 1` |
| Valid | he is alive |
| Struck | set by `_powFreedom` |

## Freeing

`src/systems/field-ops.js:1703-1720`

```js
1703    _powFreedom(s, time) {
1704      const g = this.game, e = this.escortBy[s.id];
1705      const guard = e >= 0 ? g.soldiers[e] : null;
1706      const guardDist = guard && guard.alive ? Math.hypot(guard.pos.x - s.pos.x, guard.pos.z - s.pos.z) : 1e9;
1707      // A rescue team of his side within 15 m.
1708      for (const q of this.squads) {
1709        if (q.team !== s.team || !q.sfOp || q.sfOp.pow !== s.id || q.alive === 0) continue;
1710        // (one of them at his side is enough: the middle of a spread-out team may never come near)
1711        let there = false;
1712        for (let i = 0; i < q.count && !there; i++) { const m = this.game.soldiers[q.members[i]]; there = m.alive && !m.downed && !m.vehicle && (m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2 < 5 * 5; }
1713        if (there || (q.cx - s.pos.x) ** 2 + (q.cz - s.pos.z) ** 2 < 15 * 15) {
1714          this._releasePow(s, 'rescued'); this.stats.powRescued = (this.stats.powRescued || 0) + 1;
1715          this.note(`${q.sfName} rescued ${this._who(s)} (RESCUE_POW, exfil at 0.65×)`);
1716          this.special.struck(q, q.sfOp);
1717          q.sfOp.done = true; // (special-ops moves the team on to break contact and exfil)
1718          return;
1719        }
1720      }
```

- Any living team member on foot and not downed within 5 m, or the squad centre within 15 m. It does not look at the stage, the guards or the noise: he is free the moment they are close.
- Only `op.pow`, the first man found in the group. The others stay prisoners: a rescue of "3 prisoners" frees one. **[GAP]**
- `op.x` / `op.z` are not updated for a prisoner (only for a target vehicle or victim, `:510-511`). If his escort marches him on, the team goes to where he was. **[GAP]**

## Fail

- He dies, is freed otherwise or breaks out first: retask, else home.
- 90 s on the target without reaching him: `time on the target ran out`.
- Everything in §3.8.

## Payoff

- The freed man (`field-ops.js:1688-1696`): up to 12 rounds in the rifle, no reserve, pace 0.65 until he is within 60 m of an own flag or 120 s have passed (`:206-208`). He does not join the team or its helicopter; he walks home alone.
- `stats.powRescued`. No tickets, no intel.

---

# 8. `SfType.CAPTURE` (1, "Capture")

Candidate `special-ops.js:337-347`; target state `:520`; execution `:984`.

## Trigger and importance

`src/systems/special-ops.js:337-347`

```js
 337      // Capture: an enemy-held, empty objective deep in their rear.
 338      const F = g.ai.frontline;
 339      for (const f of g.capture.flags) {
 340        if (f.base || f.owner === team || f.owner < 0 || off(f.x, f.z)) continue;
 341        if (F && F.zoneAt(1 - team, f.x, f.z) !== 1) continue;
 342        if (cmd && cmd.enemyEst[g.capture.flags.indexOf(f)] > 1.5) continue;
 343        // Worth it when it flips the ticket bleed (we hold fewer flags) or the flag is an airfield / supply hub.
 344        const behind = g.capture.owned(team) < g.capture.owned(1 - team);
 345        const hub = /airfield|harbor|depot|supply/.test(f.kind || '');
 346        push(SfType.CAPTURE, behind ? 0.78 : hub ? 0.74 : 0.6, f.name, f.x, f.z, { flag: f.id, why: behind ? 'ends their ticket bleed on us' : hub ? 'a hub their front leans on' : '' });
 347      }
```

- Enemy-held flag, not a base, in reach, in the enemy's own `SECURE_REAR` zone (1).
- `cmd.enemyEst ≤ 1.5` for that flag.
- 0.78 when we own fewer flags than they do; 0.74 for a hub; 0.60 otherwise (never passes).
- Hub: `/airfield|harbor|depot|supply/` on `f.kind`. It matches `harbor`, `harbor-cranes`, `depot-large`, `depot-forest`. No flag kind contains "airfield" or "supply" (`src/world/layout.js:25-44`), so those two words match nothing. **[DEAD]**
- So: launched only while behind on flags; a hub only as a retask.

**The "empty objective" gate nearly closes the type.** `src/ai/commander.ts:513` raises the estimate of any enemy flag not *seen with an enemy near it* for 45 s to at least 2.5, and `lastSeen` is refreshed only by an enemy contact within 75 m of the flag (`:489-491`). A truly empty flag never refreshes it, so it sits at 2.5 and fails `≤ 1.5`. It passes only when:

- it turned enemy-held with a low estimate and a contact near it in the last 45 s, or
- contacts of total weight ≤ 1.5 keep being reported there at least every 45 s for about 153 s, the time 2.5 takes to decay to 1.5 at `exp(−t/300)` (`:453`, `:498`).

**[GAP, close to UNREACHABLE for an empty flag]**

## Force and gear

Size 8. Standard gear. No drone order.

## Transport

Shared (§4). Waits up to 30 s for the dark when the shared conditions hold (on foot only).

## States in order

1. PLANNING → ASSEMBLING → RESEARCH.
2. Target over 450 m off, helicopter booked, or intel ≥ 0.7: LOCATING. Else REQUEST_INTEL; at the observation point the target is static, so eyes are on at once.
3. LOCATING → ONSITE → INDEPTH → IDENTIFYING.
4. Within 25 m → EXECUTING: `ATTACK` to the flag, `destR` 8, fire free.
5. Flag ours → CONSIDERING → FINISHING → home.

| Value | |
|---|---|
| Strike radius | 25 |
| Time on target | 150 s |
| Done | the flag is ours |
| Valid | flag exists and is not a base |
| Struck | done, and the team centre (or its vehicle) is within 60 m |

The capture itself is the ordinary one: circle radius 16, 9 s for one man alone to turn a neutral flag (`src/core/config.js`).

## Fail

- Somebody else takes it while the team is over 60 m off: retask, else home.
- 150 s without the flag turning.
- §3.8.

## Payoff

The flag, and with it the bleed: every 4 s the side with fewer flags loses 1 ticket (`src/systems/capture.js:291-296`). The team does not stay: once the flag is ours it leaves for the exfil flag, which can be this same one, since it is now the nearest own flag. Then it is already home.

---

# 9. `SfType.SIEGE` (2, "Siege")

Candidate `special-ops.js:348-355`; target state `:523`; execution `:1017-1021`.

## Trigger and importance

`src/systems/special-ops.js:348-355`

```js
 348      // Raids and sieges on enemy checkpoints (relief / quick-stop sites raided; depots and relays besieged).
 349      if (this.fo.checkpoints) for (const c of this.fo.checkpoints) {
 350        if (c.dead || c.team === team || !known(c.x, c.z, 80) || off(c.x, c.z)) continue;
 351        const raid = c.primary === 'QUICK_STOP' || c.primary === 'RELIEF_ZONE';
 352        // Only a checkpoint that keeps their front going: medical centre, supply depot or communications relay.
 353        const vital = /MEDICAL|SUPPLY|COMMUN/.test(String(c.primary || ''));
 354        push(raid ? SfType.RAID : SfType.SIEGE, vital ? 0.76 : 0.6, `${c.name}`, c.x, c.z, { checkpoint: c.id, why: vital ? `their ${String(c.primary).toLowerCase().replace(/_/g, ' ')}` : '' });
 355      }
```

- An enemy checkpoint, not dead, with any contact of ours within 80 m in the last 60 s, in reach.
- Siege for every main function except `QUICK_STOP` and `RELIEF_ZONE`.
- 0.76 for `MEDICAL_CENTER`, `SUPPLY_DEPOT`, `COMMUNICATION`. 0.60 for `BLOCKADE`, `ROUTING`, `ASSEMBLY_ZONE`, `RECON`, `INTELLIGENCE_GATHERING`, `POW_CAMP`, which never pass. **[UNREACHABLE]**
- At 0.76 the launch allows one known man within 200 m and no known vehicle. The retask allows S up to 6.

## Force and gear

Size 9, the largest: it needs three men from the sister team within 400 m, else fewer. No mortar, explosive or other siege weapon. The preferred roles "mortar, sniper" are display text.

## Transport

Shared (§4). Waits for the dark like CAPTURE. Fallback label ADAPT within 900 m (display only).

## States in order

1. PLANNING → ASSEMBLING → RESEARCH → LOCATING, or REQUEST_INTEL first (static target, eyes on at the observation point).
2. LOCATING to the route point 150 m out. The strike radius is 220, so the team is "at target" before it arrives.
3. ONSITE → INDEPTH → IDENTIFYING → EXECUTING on consecutive steps.
4. EXECUTING: `HOLD`, `destR` 25, fire free, 90 s.
5. CONSIDERING → FINISHING → home.

`src/systems/special-ops.js:1017-1021`

```js
1017        case SfType.SIEGE:
1018          // Interdiction from 200 m: cut the site off from relief, harass whatever comes and goes.
1019          q.order = Order.HOLD; q.destX = op.x + Math.sin(op.t) * 200; q.destZ = op.z + Math.cos(op.t) * 200; q.destR = 25;
1020          if (!op.siegeT) op.siegeT = time;
1021          break;
```

| Value | |
|---|---|
| Strike radius | 220 |
| Time on target | 120 s |
| Done | checkpoint gone, dead or ours, or 90 s since the siege began |
| Struck | 90 s since the siege began |
| Valid | checkpoint alive |

- The holding place is 200 m from the checkpoint on the bearing `op.t` **radians**, and `op.t` is the *time of launch in seconds* (`:266`, `:378`, `:781`). It is therefore an arbitrary bearing, not checked for water, buildings, cover or line of sight, and it can be on the far side from the approach. **[GAP]**
- The 90 s start on the first EXECUTING step, wherever the team is then.

## Fail

- The checkpoint falls to somebody else first: retask or home; after `siegeT` is set but before 90 s it counts as not done by the team.
- Being shot at does not end it: detection is ignored in EXECUTING. Only casualties over 60 % do.

## Payoff

**[STUB]** Nothing happens to the checkpoint. It is not cut off, supplies still arrive, its functions go on, and nothing checks that anybody fired or that a relief was stopped. Ninety seconds in the stage counts as a success, which gives the learning reward and the statistics. The only real effect is what the riflemen happen to hit.

---

# 10. `SfType.RAID` (5, "Raids")

Candidate `special-ops.js:348-355` (quoted in §9); target state `:523`; execution `:1011-1016`.

**[UNREACHABLE]** A raid is chosen when the main function is `QUICK_STOP` or `RELIEF_ZONE`. The higher importance needs a name matching `/MEDICAL|SUPPLY|COMMUN/`, which neither does. So a raid is always worth 0.60 or less, under both bars (0.75 and 0.72). The rest of this section describes code that cannot run.

## Trigger

Enemy checkpoint alive, contact within 80 m in the last 60 s, in reach. Importance 0.60. No cooldown of its own. No faction difference.

## Force, gear, transport

Size 8. Standard gear, shared transport, dark wait like CAPTURE. No charge item.

## States in order

As CAPTURE, with the checkpoint as a static target. EXECUTING is:

`src/systems/special-ops.js:1011-1016`

```js
1011        case SfType.RAID: {
1012          const c = this.fo.checkpoints && this.fo.checkpoints.find((k) => k.id === op.checkpoint);
1013          q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 10;
1014          if (c && !c.dead && near(c.x, c.z, 12) && this.fo.demolishCheckpoint) { this.fo.demolishCheckpoint(c, 'SF raid'); op.done = true; this.struck(q, op); }
1015          break;
1016        }
```

| Value | |
|---|---|
| Strike radius | 25 |
| Time on target | 60 s |
| Demolition | instant, when any living member (a downed one counts too) is within 12 m |
| Done | checkpoint gone, dead or ours |
| Struck | on demolition |

## Payoff it would have

`src/systems/checkpoints.js:269-278`

```js
 269    demolish(c, why) {
 270      const g = this.fo.game;
 271      c.dead = true; this.stats.demolished++;
 272      if (g.learning) g.learning.resolveGadget(c, -0.4);
 273      // flattened wreckage
 274      if (c.mesh) this.works.place(c.mesh, new THREE.Matrix4().makeScale(1, 0.15, 1).setPosition(0, c.meshY * 0.85 - 0.2, 0));
 275      if (c.loc) { c.loc.current = 0; c.loc.cpTeam = -1; }
 276      if (c.hmg >= 0) { const v = g.vehicles.list[c.hmg]; if (v && v.alive) v.damage(v.def.health * 2, null); }
 277      this.note(`${c.name} (${c.primary}) demolished: ${why}`);
 278    }
```

The checkpoint is dead, its model flattened to 15 % height, its stock 0, its machine gun destroyed, and the builder's learning gets −0.4. No tickets, no intel.

---

# 11. `SfType.ASSASSINATION` (3, "Squad Assassination")

Candidates `special-ops.js:317-336`; target state `:519`; execution `:980-983`; kill hook `:97`.

## Trigger and importance

`src/systems/special-ops.js:317-336`

```js
 317      // Squad assassination — only a genuinely high-profile target: the commander of a large enemy battalion (4+
 318      // squads, still half strength), or a notorious killer (5+ kills and a heavy reputation across our squads).
 319      // One attempt per target in 5 minutes, and one assassination launched per side in 3 minutes.
 320      const bm = g.ai.battalions, SO = this.fo.social, tried = this.tried || (this.tried = new Map());
 321      const recent = (id) => time - (tried.get(id) ?? -1e9) < 300;
 322      if (time - (this.lastAssassination[team] ?? -1e9) > 180) {
 323        if (bm) for (let b = 0; b < bm.active.length; b++) {
 324          if (!bm.active[b] || bm.team[b] === team || bm.cmdSoldier[b] < 0 || bm.nsq[b] < 4 || bm.strengthPct[b] < 0.5) continue;
 325          const s = g.soldiers[bm.cmdSoldier[b]];
 326          if (s.alive && !recent(s.id) && known(s.pos.x, s.pos.z, 40) && !off(s.pos.x, s.pos.z)) push(SfType.ASSASSINATION, Math.min(0.82, 0.7 + 0.02 * (bm.nsq[b] - 4)), `${bm.names[b]} commander`, s.pos.x, s.pos.z, { victim: s.id, why: `commands ${bm.names[b]} (${bm.nsq[b]} squads)` });
 327        }
 328        const seen = new Set();
 329        for (const o of this.fo.squads) {
 330          if (o.team !== team || o.nemesis === undefined || o.nemesis < 0 || o.nemesis >= g.soldiers.length || seen.has(o.nemesis)) continue;
 331          seen.add(o.nemesis);
 332          const s = g.soldiers[o.nemesis], note = SO ? SO.notoriety(team, s.id) : 0;
 333          if (!s.alive || recent(s.id) || (s.kills || 0) < 5 || note < 60 || !known(s.pos.x, s.pos.z, 40) || off(s.pos.x, s.pos.z)) continue;
 334          push(SfType.ASSASSINATION, Math.min(0.8, 0.66 + 0.02 * ((s.kills || 0) - 5)), `Nemesis ${s.callsign} ${s.id}`, s.pos.x, s.pos.z, { victim: s.id, why: `${s.kills} kills, notoriety ${note.toFixed(0)}` });
 335        }
 336      }
```

Shared by both kinds: no assassination launched by this side in the last 180 s; this man not tried in the last 300 s; alive; a contact within 40 m of him in the last 60 s; in reach.

**Battalion commander:**

- Active enemy battalion of 4+ squads: 0.70, + 0.02 for each squad over 4, at most 0.82.
- `MAX_BN_SQUADS` is 5 (`src/ai/battalion.ts:17`), so the most is 0.72. The contact that makes him known costs at least 0.006, which leaves 0.714: under 0.75 and under 0.72. **[UNREACHABLE at launch and at retask]**
- `bm.strengthPct[b] < 0.5` is meant as "still half strength". `strengthPct` runs from 0 to 100 (`readiness`, `battalion.ts:66-67`, `:379`), so it rejects only below half of one per cent. **[GAP: wrong unit, the gate never bites]**

**Nemesis:**

- The enemy *soldier* named as nemesis by any own squad, with 5+ kills and notoriety ≥ 60 (summed over the side's squads, `src/systems/social.js:257`).
- 0.66 + 0.02 for each kill over 5, at most 0.80. Launch needs 10+ kills; retask 9+.

## Force and gear

Size 5, the lightest. A full team of six leaves its last-listed operator behind, which is the launcher man in the starting order (§2.5). The sniper takes an overwatch post on the target from ONSITE to CONSIDERING (§5.6). No drone order.

## Transport

Shared. Waits for the dark like CAPTURE.

## States in order

1. PLANNING → ASSEMBLING → RESEARCH → LOCATING or REQUEST_INTEL. The target is not static: eyes on needs a contact within 45 m of him under 6 s old.
2. The target position follows him every second, alive or in a vehicle (`:511`). The 120 m replan rule is for target *vehicles* only (`tgtV`, `:526`); on foot the route point stays where it was planned. **[GAP]** While a helicopter is booked, its drop does follow him (`:733`).
3. LOCATING → ONSITE → INDEPTH → IDENTIFYING.
4. Within 60 m → EXECUTING: `ATTACK`, `destR` 25, fire free.
5. He is dead → CONSIDERING → FINISHING → home.

| Value | |
|---|---|
| Strike radius | 60 |
| Time on target | 90 s |
| Done | he is dead or missing |
| Valid | always |
| Struck | he is killed by a man of this team, at any stage |

- Focus fire: `execute` sets `vengeTarget` on every man, worth × 2.5 when choosing a visible target (`perception-utility.ts:671`). `FieldOps.update` clears `vengeTarget` for everyone whose duty is not VENGEANCE, once a second, in the same call and after `_sfTick`: both timers start at 0 and run together (`field-ops.js:126`, `:141`, `:199-215`). It is set and wiped before any man looks for a target. **[DEAD]**
- What remains is the general × 1.8 for the squad's own `nemesis`, if it happens to be him.
- Downing him or taking him prisoner does not count as done: he has to be dead.

## Fail

Killed by somebody else first: retask, else home. 90 s on the target. §3.8.

## Payoff

**Nemesis:** one enemy killed (1 ticket). Nothing else.

**Commander.** This penalty is paid however he falls and whoever hits him, so it applies to a nemesis who happens to command a battalion:

`src/ai/battalion.ts:275-288`

```ts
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
```

| Effect | Formula |
|---|---|
| Time without orders | 25 + 5 × squads s: 30 s for one squad, 50 s for five |
| Trigger | commander dead or downed at the 2.5 s battalion step (`:382`). Captured, or in a medical vehicle: only a new election |
| Cohesion shock | + 25, at most 40; falls 0.5 per step (`:378`) |
| Morale of squads within 250 m of him | −0.25 × (1 − d/500): −0.25 beside him, −0.125 at 250 m; on the squad and every member (`src/ai/director.ts:236`) |
| Successor (`elect`, `:291-310`) | squad leader with the highest kills × 2 + 3 (infantry) + hash; adds 4–8 s if that is later, cohesion shock + 10, at most 30 |
| Orders | ATTACK and MOVE become HOLD where the squad stood, `destR` 25 (`commander.ts:3204-3209`) |
| Availability | not free for new operations (`commander.ts:606`) |
| Fires | no fire missions or air support requests (`squad-convoy.ts:943`) |

The successor's cap of 30 applies after the +25, so a fresh shock of over 30 is cut back to 30.

---

# 12. `SfType.DESTRUCTION` (4, "Destruction")

Candidate `special-ops.js:276-290`; target state `:517`; execution `:967-978`; fuse `:155-165`; rocket `:702-715`.

## Trigger and importance

`src/systems/special-ops.js:276-290`

```js
 276      for (const v of g.vehicles.list) {
 277        if (!v.alive || v.isAircraft && v.altitude > 3) continue;
 278        const enemyOwned = v.occupied ? v.team !== team : v.spawn.team !== team;
 279        if (!enemyOwned || !known(v.pos.x, v.pos.z) || off(v.pos.x, v.pos.z)) continue;
 280        const hv = HV[v.def.type], since = this.parked.get(v.id);
 281        if (hv && since && time - since.t > PARK_T && Math.abs(v.speed) < 1) {
 282          // Worth it when it is hurting us now: a battery that fired in the last two minutes, a TEL, a radar or SAM
 283          // while our aircraft are flying. A parked, silent battery is a job for counter-battery fire, not SF.
 284          const firing = v.weapons && v.weapons[0] && g.time - (v.lastShotT || v._lastFireT || -1e9) < 120;
 285          let imp = hv * 0.82;
 286          if (v.def.type === 'tel') imp = hv;
 287          else if ((v.def.type === 'radar' || v.def.type === 'sam') && ourAir >= 2) imp = hv + 0.05;
 288          else if (firing || (v.def.role === 'artillery' && this.recentShelling(team, time))) imp = hv + 0.08;
 289          push(SfType.DESTRUCTION, Math.min(0.95, imp), v.def.label, v.pos.x, v.pos.z, { vehicle: v.id, why: firing ? 'firing on us' : '' });
 290        }
```

- Types and base values (`HV`): radar 0.85, tel 0.95, mlrs 0.75, smerch 0.80, grad 0.70, sam 0.72, howitzer 0.68.
- Alive, on the ground (aircraft over 3 m skipped), enemy-crewed, or empty and spawned by the enemy side; a contact within 60 m in the last 60 s; in reach.
- Parked: stayed within 40 m for over 40 s, and slower than 1 m/s now.
- Importance, first rule that fits: tel = base; radar or sam with 2+ own aircraft up = base + 0.05; fired in the last 120 s, or an artillery vehicle while our side was shelled in the last 120 s = base + 0.08; else base × 0.82. At most 0.95.
- A sam that is firing while 2+ aircraft are up gets the smaller bonus (0.77, not 0.80), since that rule comes first. **[GAP]**
- A radar has no mounted weapon (`src/entities/vehicle-defs.js:471-479`), so it is worth going for only with 2+ own aircraft up. A tel is always worth it, firing or not.
- "Shelled" does not check which battery did it: a silent howitzer counts as firing if any enemy artillery fired.
- Second team at the same time: tel, radar with aircraft, firing smerch.

## Force and gear

Size 6, the whole team. The launcher man matters here (§ "Rocket"). The satchel is not an item (§2.3). Nobody orders a drone at the target.

## Transport

Shared. Waits for the dark like CAPTURE. If the target drives off, the helicopter's drop follows it.

## States in order

1. PLANNING → ASSEMBLING → RESEARCH → LOCATING or REQUEST_INTEL (not static).
2. Target moved over 120 m from the plan while they walk: new route within 900 m, else retask or home.
3. LOCATING → ONSITE → INDEPTH → IDENTIFYING.
4. Within 25 m → EXECUTING: `ATTACK`, `destR` 10, fire free; charge.
5. Charge set (or target gone) → CONSIDERING → FINISHING.
6. The operation cannot end until the charge has gone off (`:626-628`).

| Value | |
|---|---|
| Strike radius | 25 |
| Time on target | 75 s |
| Done | no vehicle, destroyed, or charge set |
| Valid | always |
| Struck | destroyed by a man of this team |

## Charge

`src/systems/special-ops.js:967-978`

```js
 967        case SfType.DESTRUCTION: {
 968          q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 10;
 969          // One man sets the charge by hand, beside the hull for SF_PLANT s; then everybody leaves and the fuse does the rest.
 970          const s = tgtV && tgtV.alive && !op.charge ? near(tgtV.pos.x, tgtV.pos.z, SF_PLANT_R + tgtV.def.half[2] * 0.5) : null;
 971          if (!s || s.downed) { op.plantT = undefined; break; }
 972          if (op.plantT === undefined) op.plantT = time;
 973          if (time - op.plantT < SF_PLANT) break;
 974          op.charge = true; this.stats.charges++;
 975          this.charges.push({ v: tgtV, by: s, at: time + SF_FUSE });
 976          this.note(`${q.sfName}: charge set on ${op.label}, ${SF_FUSE} s`);
 977          break;
 978        }
```

- One living man, not downed, within 7 + half the hull's half-length (`half[2] × 0.5`) for 5 s without a break. It is the first such man in the member list; if he is downed the timer restarts, even with others standing there.
- Fuse 15 s. It follows the vehicle if it drives off.

`src/systems/special-ops.js:154-165`

```js
 154    /** Charges go off by their fuse, wherever the men who set them are by then. */
 155    _burn(time) {
 156      const g = this.fo.game;
 157      for (let i = this.charges.length - 1; i >= 0; i--) {
 158        const c = this.charges[i];
 159        if (time < c.at) continue;
 160        this.charges.splice(i, 1);
 161        if (!c.v.alive) continue;
 162        if (g.vdmg) g.vdmg.demolish(c.v, c.by); else c.v.damage(c.v.def.health * 0.6, c.by);
 163        g.combat.blast(c.v.pos.x, c.v.pos.y, c.v.pos.z, 5, 60, c.by, 'DEMOLITION', true); this.fo.stats.sfStrikes++;
 164      }
 165    }
```

- `demolish` (`src/entities/vehicle-damage.ts:782-790`): 10,000 damage each to engine, fuel tank and ammunition rack, then the kill check, credited to the planter. Without the damage model, 60 % of its health.
- Then a blast of radius 5, damage 60. It spares the planter's side, except the planter himself if he is still there (`src/systems/combat.js:682`, victim rule `:707`).
- Credit needs the planter to be in the squad when it goes off (`by.squad.sfOp`). If he died, respawned and was moved out meanwhile, the vehicle is destroyed but the operation counts as failed. **[GAP]**
- If something else destroys the vehicle in those 15 s, the charge is dropped and there is no credit.

## Rocket

`src/systems/special-ops.js:702-715`

```js
 702    standoff(q, op, time, v) {
 703      const g = this.fo.game, y = v.pos.y + 0.4;
 704      for (let i = 0; i < q.count; i++) {
 705        const s = g.soldiers[q.members[i]], L = s && s.launcher;
 706        if (!s || !s.alive || s.downed || s.vehicle || !s.ai || !L || L.ammo + L.reserve <= 0) continue;
 707        const d = Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z);
 708        if (d > SF_STANDOFF || d < 18 || d > L.def.range) continue;
 709        const k = 1 - (v.def.half[2] + 1) / d;
 710        if (!g.physics.losClear(s.pos.x, s.pos.y + 1.5, s.pos.z, s.pos.x + (v.pos.x - s.pos.x) * k, s.pos.y + 1.5 + (y - s.pos.y - 1.5) * k, s.pos.z + (v.pos.z - s.pos.z) * k)) continue;
 711        s.ai.siegeUntil = s.ai.siegeFirst = time + 1.5; s.ai.siegeX = v.pos.x; s.ai.siegeY = y; s.ai.siegeZ = v.pos.z;
 712        s.ai.hasGoal = false;
 713        if (!op.rocketT) { op.rocketT = time; this.stats.standoffs++; this.note(`${q.sfName}: rocket at ${op.label} from ${d.toFixed(0)} m`); }
 714      }
 715    }
```

- Stages: LOCATING, IDENTIFYING, REPLANNING, EXECUTING; no helicopter booked, no charge set, target not heavy armour. None of the seven types is heavy (`vehicle-defs.js`), so it always applies.
- Any man on foot with rockets left, 18–260 m off and within the launcher's range, with a clear line from 1.5 m above his feet to 0.4 m above the hull's centre. `ratl30` reaches 250.
- He stops, crouches and fires (`src/entities/ai-agent.js:263`, `:691-695`, `:781-799`) unless a visible enemy is within 25 m. 1.2–2.2 s between rockets.
- It fires while the stage still holds fire, so it gives the team away while sneaking. Intended by the comment, only "seen before it got to the target" is not checked. **[GAP]**
- A kill by rocket before EXECUTING is `struck`, but no stage before EXECUTING looks at `done`: the team still walks to the wreck, then goes CONSIDERING. **[GAP]**

## Fail

Target gone by other hands: retask, else home. 75 s without a charge. §3.8.

## Payoff

The vehicle. Whatever its loss means to the side (fire, radar cover, launcher) follows from it being gone. `sfStrikes` + 1. No tickets for the vehicle; 1 for each crewman killed.

---

# 13. `SfType.VEHICLE_CAPTURE` (6, "Vehicle Capture")

Candidate `special-ops.js:291-293`; target state `:521`; execution `:985-998`; driving `vehicle-orchestrator.ts:1630-1632`.

## Trigger and importance

`src/systems/special-ops.js:291-293`

```js
 291        // Stealing: only a prize (heavy armour / an air-defence system), parked, intact and close.
 292        const st = STEAL[v.def.type];
 293        if (st && !v.occupied && v.health > v.def.health * 0.8 && dist(v.pos.x, v.pos.z) < 500) push(SfType.VEHICLE_CAPTURE, st - 0.04, v.def.label, v.pos.x, v.pos.z, { vehicle: v.id, steal: true });
```

- Enemy-spawned vehicle standing empty, health over 80 %, under 500 m from the team, a contact within 60 m in the last 60 s.
- Value − 0.04: mbt 0.76, ht 0.74, sam 0.68, ost 0.66, transportheli 0.66, spaag 0.64, ifv 0.62.
- Launch: only mbt, and only with S ≤ 1 within 200 m. ht only as a retask. The other five never pass. **[UNREACHABLE]**

## Force and gear

Size 5; as in §11, the launcher man is the first left behind. No crew training is asked for: any man can drive it.

## Transport

Under 500 m from the launch place, so a helicopter is never booked at launch (the limit is 900). Waits for the dark like CAPTURE.

## States in order

1. PLANNING → ASSEMBLING → RESEARCH → LOCATING or REQUEST_INTEL (static while empty).
2. LOCATING → ONSITE → INDEPTH → IDENTIFYING.
3. Within 25 m → EXECUTING.
4. A man gets in, drives; home → CONSIDERING → FINISHING.

`src/systems/special-ops.js:985-998`

```js
 985        case SfType.VEHICLE_CAPTURE: {
 986          if (tgtV && tgtV.alive && (!tgtV.occupied || tgtV.team === q.team)) {
 987            const s = near(tgtV.pos.x, tgtV.pos.z, 8);
 988            if (s && !tgtV.seats[0] && !s.vehicle) tgtV.enter(s, 0);
 989            if (tgtV.seats[0] && tgtV.seats[0].team === q.team) {
 990              // Stolen: the crew drives it back to friendly lines.
 991              let best = null, bd = 1e12;
 992              for (const f of g.capture.flags) if (f.owner === q.team) { const d = (f.x - tgtV.pos.x) ** 2 + (f.z - tgtV.pos.z) ** 2; if (d < bd) { bd = d; best = f; } }
 993              if (best) tgtV.sfDrive = { x: best.x, z: best.z };
 994            }
 995          }
 996          q.order = Order.ATTACK; q.destX = op.x; q.destZ = op.z; q.destR = 8;
 997          break;
 998        }
```

| Value | |
|---|---|
| Strike radius | 25 |
| Time on target | 60 s |
| Boarding | the first living member within 8 m, into seat 0, if it is free. A downed man counts too |
| Destination | nearest own flag, chosen again each second |
| Done | destroyed, or crewed by us and within 90 m of an own flag |
| Valid | alive, and empty or ours |
| Struck | crewed by us and within 90 m of an own flag |

- `sfDrive`: the vehicle drives there with arrival radius 12, before any other vehicle order.
- Only ground vehicles read `sfDrive`, so a stolen helicopter would stay where it is; it cannot be chosen anyway. **[DEAD]**
- The target position stays at the place of the theft. Everybody else keeps an `ATTACK` order there and then walks home; nobody is told to ride along.
- 60 s are allowed in EXECUTING for boarding and the drive home. After that the stages run on, but `struck` is still checked every step, so a later arrival counts if the operation has not ended.
- `end` clears `sfDrive` (`:1032`): if the walkers get home first, the vehicle falls back to normal orders on its way. **[GAP]**
- Credit goes to the arrival, not to a kill: the destroyed hook skips `steal` (`:99`).

## Fail

- Enemy gets in first: not valid → REPLANNING → FINISHING.
- Destroyed, or 60 s without arriving and the team home first.

## Payoff

One vehicle for our side, with its crewman. No other bonus.

---

# 14. `SfType.AMBUSH` (7, "Advanced Ambush")

Candidate `special-ops.js:294-300`; target state `:522`; execution `:999-1010`.

## Trigger and importance

`src/systems/special-ops.js:294-300`

```js
 294        // A supply column on the move toward a front the enemy is losing supply at: an ambush ahead of it.
 295        if (v.occupied && (v.def.type === 'ost' || v.def.role === 'supply') && v.speed > 3) {
 296          let column = 0;
 297          for (const o of g.vehicles.list) if (o !== v && o.alive && o.occupied && o.team === v.team && (o.def.role === 'supply' || o.def.type === 'ost') && Math.hypot(o.pos.x - v.pos.x, o.pos.z - v.pos.z) < 80) column++;
 298          // (a road they use is used again: the ambush is laid where one was seen on it, not ahead of a truck nobody can outrun)
 299          if (T.roadAt(v.pos.x, v.pos.z) > 0.3 && dist(v.pos.x, v.pos.z) > 80) push(SfType.AMBUSH, v.def.type === 'ost' || column >= 1 ? 0.76 : 0.6, `${v.def.label} route`, v.pos.x, v.pos.z, { vehicle: v.id, ambush: true, why: column ? `${column + 1}-truck column` : '' });
 300        }
```

- A crewed enemy `ost` or any vehicle with role `supply`, faster than 3 m/s, on a road (`roadAt > 0.3`), over 80 m from the team, a contact within 60 m in the last 60 s, in reach.
- 0.76 for an `ost` or a column (another crewed supply vehicle within 80 m); 0.60 for a single other supply truck, which never passes. **[UNREACHABLE]**
- When the truck itself is the contact it costs 0.018 and leaves 0.742, under the launch bar. A launch needs it known through a single foot contact. As a retask it passes (S up to 6).

## Force and gear

Size 8. Mines are not taken from anybody's kit. The preferred roles "sapper, scout" are display text.

## Transport

Shared. `urgent`: no dark wait, no REQUEST_INTEL.

## States in order

1. PLANNING → ASSEMBLING → RESEARCH → LOCATING at once.
2. The place stays where the truck was seen. It is not moved ahead of the truck.
3. LOCATING → ONSITE → INDEPTH → IDENTIFYING.
4. Within 30 m → EXECUTING: mines, `HOLD`, `destR` 25, fire held.
5. Sprung → fire free. Struck, or 40 s after springing → CONSIDERING → FINISHING.

`src/systems/special-ops.js:999-1010`

```js
 999        case SfType.AMBUSH: {
1000          // Mines on the road ahead, then a crossfire with fire held until the vehicle is in the kill zone.
1001          if (!op.mined) { op.mined = true; for (let k = -1; k <= 1; k++) this.fo._layMine(q.team, op.x + k * 3, op.z + k * 2, 1); }
1002          q.order = Order.HOLD; q.destX = op.x; q.destZ = op.z; q.destR = 25;
1003          // Whichever of their unarmoured vehicles comes along first is the one.
1004          if (!op.sprung) for (const v of g.vehicles.list) {
1005            if (!v.alive || !v.occupied || v.team === q.team || v.isAircraft || v.def.static || v.def.armor === 'heavy' || Math.hypot(v.pos.x - op.x, v.pos.z - op.z) > 45) continue;
1006            op.sprung = time; op.vehicle = v.id; this.note(`${q.sfName}: ambush sprung on a ${v.def.label}`); break;
1007          }
1008          if (!op.sprung) q.holdFireUntil = time + 3;
1009          break;
1010        }
```

| Value | |
|---|---|
| Strike radius | 30 |
| Time on target | 260 s |
| Mines | 3 anti-tank, at (x − 3, z − 2), (x, z), (x + 3, z + 2) |
| Sprung | first living, crewed enemy vehicle within 45 m that is not an aircraft, static or heavy. It becomes the target |
| Fire discipline | held until sprung, with the exceptions of §5.3 |
| Done | struck, or 40 s since sprung |
| Struck | the target vehicle destroyed by a man of this team |

Mines:

`src/systems/field-ops.js:1355-1365`

```js
1355    _layMine(team, x, z, type) {
1356      if (this.mineN >= MAX_MINES) return -1;
1357      const i = this.mineN++;
1358      (this.mineGadget || (this.mineGadget = []))[i] = null;
1359      this.mx[i] = x; this.mz[i] = z; this.mteam[i] = team; this.mtype[i] = type; this.mknown[i] = 1 << team;
1360      this.stats.minesLaid++;
1361      const nav = this.game.nav;
1362      if (nav.stampMine) nav.stampMine(team, x, z, type ? 4 : 2, 1);
1363      this._mineVisual();
1364      return i;
1365    }
```

- They appear at once when EXECUTING starts, laid by nobody, always on the same diagonal whatever way the road runs. **[STUB / GAP]**
- At most 320 mines on the map (`field-ops.js:57`); past that, none is laid and no notice is given.
- They go off under an enemy vehicle or a man on foot within 3 m, checked every 0.25 s: blast radius 5, damage 160, then `vdmg.mine`: wheels or tracks destroyed, transmission 400 damage (150 heavy), crew 120 (soft) or 60 (`src/entities/vehicle-damage.ts:771-779`).
- Blast and damage have no owner (`null`). A truck killed by the ambush's own mine is therefore not `struck`, and the ambush counts as failed. **[GAP]**
- They stay after the operation. Own routes avoid them.
- After a retask from one ambush to another, none are laid (§1.9).

## Fail

- No vehicle within 45 m for 260 s: `time on the target ran out`.
- Sprung but not destroyed by the team within 40 s: `target gone, not by the team`.
- The original truck being destroyed elsewhere does not end it: any truck will do.

## Payoff

The vehicle and its load, 1 ticket for each man killed. No supply is captured, and no route is closed beyond the mines.

---

# 15. Ship document raid (not an `SfType`)

`src/naval/ship-raid.js`: class `ShipRaids` `:33`, decision `_consider` `:112`. Created at `src/systems/game.js:319`, updated at `:819`. Phases are plain strings: `lift`, `aboard`, `out`, `exfil`.

## Trigger

`src/naval/ship-raid.js:102-139`

```js
 102    _sfTeams(team) {
 103      const g = this.game, out = [];
 104      for (const q of (g.fieldOps && g.fieldOps.squads) || []) {
 105        if (q.team !== team || q.sf === undefined || q.sf < 0 || !q.sfName || q.sfOp || q.navalRaid || q.alive < 3 || q.vehicle >= 0) continue;
 106        out.push(q);
 107      }
 108      return out;
 109    }
 110  
 111    /** A raid when a team, a helicopter and a worthwhile ship are all there (and not too often). */
 112    _consider(team) {
 113      const g = this.game, time = g.time;
 114      if (this.raids.some((r) => r.team === team) || time - this.last[team] < RAID_GAP) return;
 115      const orch = g.ai && g.ai.orchestrator, cmd = g.ai && g.ai.commanders && g.ai.commanders[team];
 116      if (!orch || !orch.idleTransport || !orch.requestInsertion) return;
 117      const teams = this._sfTeams(team);
 118      if (!teams.length) return;
 119      // the target: an enemy warship afloat with folders still aboard and a deck to rope onto
 120      let best = null, bs = 0;
 121      for (const s of g.ships.list) {
 122        if (s.team === team || !s.alive || s.abandon) continue;
 123        const left = s.docs.filter((d) => d.taken < 0).length;
 124        if (!left || !(s.L.pads.length || s.def.flightDeck)) continue;
 125        const score = left / 8 * (s.def.cls === 'carrier' || s.def.cls === 'amphib' ? 1.2 : 1) * (1 - Math.min(0.6, Math.abs(s.speed) / 20));
 126        if (score > bs) { bs = score; best = s; }
 127      }
 128      if (!best || Math.random() > 0.35) return;
 129      const heli = orch.idleTransport(team);
 130      if (heli < 0) return;
 131      const q = teams[0], drop = this._dropPoint(best);
 132      best.toWorld(drop.x, drop.y, drop.z, _v);
 133      if (!orch.requestInsertion(heli, q, _v.x, _v.z, Insert.ROPE, time)) return;
 134      const r = { team, q, ship: best, heli, phase: 'lift', t0: time, drop, raiders: [], dropX: _v.x, dropZ: _v.z };
 135      q.navalRaid = r; q.held = `${q.sfName}: ship raid on ${best.def.name}`;
 136      this.raids.push(r); this.last[team] = time; this.stats.launched++;
 137      if (cmd && cmd.note) cmd.note(`special operation: ${q.sfName} — ship raid on ${best.def.name}`);
 138      if (g.radioLog && g.radioLog.push) g.radioLog.push(3, team, q.sfName, `HQ, ${q.sfName} moving. Target ${best.def.name}, deck insertion. Out.`, false);
 139    }
```

| Gate | Value |
|---|---|
| Start | game time over 240 s |
| Checked | every 10 s for each side (every 5th 2 s step) |
| Cap | one raid a side |
| Cooldown | 360 s from the last launch, whatever came of it |
| Team | special forces, no operation, no raid, 3+ alive, not in a vehicle: the first in the list |
| Target | enemy warship alive, not being abandoned, 1+ folders left, with a helicopter pad or flight deck |
| Score | folders left ÷ 8 × 1.2 (carrier, amphibious) × (1 − min(0.6, speed ÷ 20)); highest wins |
| Chance | skipped 65 % of the time (`Math.random() > 0.35`) |
| Helicopter | an idle transport, own or ship's |

Not asked for: distance, known position, enemy strength, air defence, time of day, the 150 s launch gap, the rest timer after an operation (`sfT`), the 75 % bar or a deliberation. A ship nobody has seen can be chosen. **[GAP]** No faction difference.

## Force and gear

The team as it is (no bundling, no refill). Standard gear (§2.2). No boarding tools.

## Transport

- Always `Insert.ROPE`, though the drop point may be under the ship's own air defence.
- Drop point: the last pad in the ship's list, else the middle of the flight deck, 20 m aft.
- Booked before the raid exists. If the booking fails nothing happens, and it is tried again 10 s later.
- `exclusive` as in §4.2. The helicopter is sent to a fixed place on the sea and does not follow the ship.

## States in order

`src/naval/ship-raid.js:150-200`

```js
 150    _step(r) {
 151      const g = this.game, time = g.time, q = r.q, s = r.ship, sys = g.ships;
 152      if (q.alive <= 0) { this.stats.lostAboard += r.phase === 'aboard' ? 1 : 0; r.why = 'team lost'; return true; }
 153      if (r.phase === 'lift') {
 154        // the ship moved off (or went down) before the team got there
 155        s.toWorld(r.drop.x, r.drop.y, r.drop.z, _v);
 156        if (!s.alive || Math.hypot(_v.x - r.dropX, _v.z - r.dropZ) > 80) { r.why = 'target moved'; this.stats.aborted++; return true; }
 157        if (q.vehicle < 0 && q.order !== Order.AIRLIFT && time - r.t0 > 15) {
 158          // down the ropes: whoever is on the deck goes in
 159          for (let i = 0; i < q.count; i++) {
 160            const u = g.soldiers[q.members[i]];
 161            if (!u.alive || u.vehicle || u.downed) continue;
 162            if (sys.shipAt && sys.shipAt(u.pos.x, u.pos.z) !== s) continue;
 163            s.toLocal(u.pos.x, u.pos.y, u.pos.z, _v);
 164            u.raidJob = { lx: _v.x, ly: _v.y, lz: _v.z, lyaw: 0, path: null, pi: 0, speed: RUN, goal: null, doc: -1, search: 0 };
 165            u.pinned = true; u.ship = s;
 166            r.raiders.push(u);
 167          }
 168          if (!r.raiders.length) { if (time - r.t0 > 240) { r.why = 'insertion failed'; this.stats.aborted++; return true; } return false; }
 169          r.phase = 'aboard'; r.tAboard = time; this.stats.boarded++;
 170          g.bus.emit('ship:boarded', s, r.team);
 171          if (g.player && g.player.team === s.team) g.bus.emit('notice', `${s.def.name.toUpperCase()}: BOARDERS ON DECK`);
 172        } else if (time - r.t0 > 420) { r.why = 'no lift'; this.stats.aborted++; return true; }
 173        return false;
 174      }
 175      if (r.phase === 'aboard') {
 176        const left = s.docs.some((d) => d.taken < 0);
 177        if (!s.alive || !left || time - r.tAboard > RAID_ABOARD_MAX || !r.raiders.some((u) => u.alive && u.pinned)) {
 178          // out: back to the drop point on deck, then call the helicopter
 179          r.phase = 'out'; r.tOut = time;
 180          for (const u of r.raiders) if (u.alive && u.pinned) this._goTo(s, u, u.raidJob, r.drop, RUN);
 181        }
 182        return false;
 183      }
 184      if (r.phase === 'out') {
 185        const home = r.raiders.every((u) => !u.alive || !u.pinned || !u.raidJob.path);
 186        if (home || time - r.tOut > 90) {
 187          for (const u of r.raiders) if (u.pinned) { u.pinned = false; u.ncuAct = 0; }
 188          const L = q.leader >= 0 ? g.soldiers[q.leader] : null;
 189          if (L && L.alive && g.ai && g.ai.radio) g.ai.radio.publish(RadioType.EXTRACT_REQUEST, r.team, L.id, q.id, L.pos.x, L.pos.y, L.pos.z, -1, 4, time);
 190          q.order = Order.HOLD; q.destX = L ? L.pos.x : q.cx; q.destZ = L ? L.pos.z : q.cz; q.destR = 8;
 191          r.phase = 'exfil'; r.tEx = time;
 192        }
 193        return false;
 194      }
 195      if (r.phase === 'exfil') {
 196        if (q.vehicle >= 0) { this.stats.extracted++; r.why = 'extracted'; return true; }
 197        if (time - r.tEx > RAID_EXFIL_MAX) { r.why = 'no extraction'; return true; }
 198      }
 199      return false;
 200    }
```

| Phase | Leaves when | To |
|---|---|---|
| lift | ship dead, or drop point over 80 m from where it was | ends, `target moved` |
| lift | over 15 s since launch, team off the helicopter, order no longer AIRLIFT, somebody standing on the ship | aboard |
| lift | the same but nobody on the ship, over 240 s | ends, `insertion failed` |
| lift | over 420 s | ends, `no lift` |
| aboard | ship dead, no folders left, over 300 s, or no raider alive and working | out |
| out | everybody back at the drop point, or 90 s | exfil |
| exfil | team in a vehicle | ends, `extracted` |
| exfil | 200 s | ends, `no extraction` |
| any | nobody alive | ends, `team lost` |

- On deck each man is pinned to the ship (`u.pinned`, `u.ship`) and moved along the crew's walking graph at 3.4 m/s (`RUN`). `WALK = 1.6` (`:30`) is not used. **[DEAD]**
- Each goes for the nearest folder nobody else has claimed (height difference × 4), searches 4 s, takes it, goes for the next.
- Downed or knocked down: unpinned, out of the search.
- `out`: runs to the drop point. `exfil`: `HOLD`, `destR` 8, `EXTRACT_REQUEST` at priority 4; no helicopter is kept for them. The request lives 60 s and is sent once, while the phase waits 200 s. **[GAP]**
- "Extracted" is any vehicle, at any distance.

## Routing, fire, smoke

- Ship graph only; no watch map, `quiet` is off (`special-ops.js:242`).
- No hold-fire order, no smoke, no go-loud or hide state, no casualty limit.
- `ship:boarded` is sent (`:170`) and nothing listens to it. No crew alarm comes from it. **[DEAD]** `src/naval/crew.js` has no reaction to raiders either; the deck machine guns fire by their own rules.
- A pinned man's own brain is not switched off by the raid code. Whether he actually hits anybody inside the hull is **[NOT DETERMINED]**.

## Payoff

Each ship has 8 folders. Taking folder *i* reveals one kind of thing:

`src/naval/ship-raid.js:18-27`

```js
  18  export const DOC_INTEL = [
  19    { key: 'fleet', name: 'FLEET ORDERS', what: 'positions and orders of every warship' },
  20    { key: 'airdef', name: 'AIR DEFENCE PLAN', what: 'SAM and anti-aircraft sites' },
  21    { key: 'armour', name: 'ARMOUR STATE', what: 'tank and armoured vehicle parks' },
  22    { key: 'air', name: 'AIR WING ROSTER', what: 'aircraft and helicopters' },
  23    { key: 'sf', name: 'SPECIAL FORCES ROSTER', what: 'special-forces teams' },
  24    { key: 'orbat', name: 'ORDER OF BATTLE', what: 'every squad in the field' },
  25    { key: 'arty', name: 'FIRE PLAN', what: 'artillery and missile launchers' },
  26    { key: 'codes', name: 'CODEBOOK', what: 'radio traffic (all contacts for ten minutes)' },
  27  ];
```

`src/naval/ship-raid.js:65-83`

```js
  65    reveal(team, key) {
  66      const g = this.game, ai = g.ai, R = ai && ai.recon, time = g.time, foe = 1 - team;
  67      let n = 0;
  68      const rep = (x, z, comp, threat, target) => { n++; if (R) R.report(team, -1, time, x, z, 15, 0.95, 0.004, 1, comp, 1, 0, threat, 0.5, target, 0); };
  69      const veh = (test) => { for (const v of g.vehicles.list) if (v.alive && (v.occupied ? v.team : v.spawn.team) === foe && test(v)) { rep(v.pos.x, v.pos.z, 16, 0.8, v.id); v.exposedUntil = time + 600; } };
  70      switch (key) {
  71        case 'fleet':
  72          for (const s of g.ships.list) if (s.team === foe && !s.sunk) { rep(s.pos.x, s.pos.z, 16, 1, -1); s.exposedUntil = time + 900; }
  73          break;
  74        case 'airdef': veh((v) => /sam|spaag|aa/.test(v.def.type)); if (g.baseDefence) for (const s of g.baseDefence.sams) if (s.team === foe) rep(s.x, s.z, 16, 0.9, -1); break;
  75        case 'armour': veh((v) => v.def.kind === 'ground' && /mbt|tank|ifv|apc|ht|lt|brdm/.test(v.def.type)); break;
  76        case 'air': veh((v) => v.isAircraft); break;
  77        case 'arty': veh((v) => /mlrs|grad|smerch|howitzer|tel/.test(v.def.type)); break;
  78        case 'sf': for (const q of (g.fieldOps && g.fieldOps.squads) || []) if (q.team === foe && q.sf >= 0 && q.alive > 0) rep(q.cx, q.cz, 1, 0.9, -1); break;
  79        case 'orbat': for (const q of (g.fieldOps && g.fieldOps.squads) || []) if (q.team === foe && q.alive > 0) rep(q.cx, q.cz, 1, 0.6, -1); break;
  80        case 'codes': this.codes[team] = time + 600; for (const s of g.soldiers) if (s.alive && s.team === foe && !s.vehicle && (n < 200)) { s.spotted = Math.max(s.spotted || 0, 30); n++; } break;
  81      }
  82      return n;
  83    }
```

- Each report: uncertainty 15 m, confidence 0.95, decay 0.004 a second.
- Vehicles are also marked exposed for 600 s, ships 900 s. The codebook keeps every enemy soldier on foot spotted for 600 s (30 s at once, then at least 2.5 s renewed every 2 s).
- Paid when the folder is taken. The team need not come home.
- The player can take folders too, within 1.8 m (`src/naval/ships.js:949`, `:963`).
- No tickets, no learning report.

## Ending

`src/naval/ship-raid.js:202-208`

```js
 202    _end(r) {
 203      const q = r.q, g = this.game;
 204      for (const u of r.raiders) { if (u.pinned && u.raidJob) { u.pinned = false; u.ncuAct = 0; } u.raidJob = null; }
 205      q.navalRaid = null;
 206      const taken = r.ship.docs.filter((d) => d.taken === r.team).length;
 207      if (g.ai && g.ai.commanders && g.ai.commanders[r.team] && g.ai.commanders[r.team].note) g.ai.commanders[r.team].note(`ship raid on ${r.ship.def.name} over: ${r.why || 'done'}, ${taken} folders taken`);
 208    }
```

`q.held` is not reset. The scheduler only fills it when empty (`special-ops.js:245`), so the panel keeps saying "ship raid on …" until the next operation. **[GAP]** There is no 120 s rest and no order home: the team stands by again on the next tick.

---

# 16. `NavOpt.RAID` (2, "RAID")

`src/ai/naval-planner.ts:26-32`; option `:237-254`; follow-up `:455-479`. Boat work `src/naval/craft-ops.js`.

## Trigger

`src/ai/naval-planner.ts:237-254`

```ts
 237        // --- raid: a weakly held coastal flag taken by a squad from a RHIB, withdrawal planned
 238        if (fl.owner !== team && !fl.base && this.cooled(NavOpt.RAID, f, time)) {
 239          const rhib = this.nearestFree(C.free(team, 'rhib'), fl.x, fl.z);
 240          const q = rhib ? this.freeSquads(rhib.pos.x, rhib.pos.z, 450, 1)[0] : null;
 241          const est = H.enemyEst[f];
 242          add({ id: NavOpt.RAID, name: `RAID ${fl.name}`, util: 0.9 + H.value[f] * 0.5 + (fl.owner === H.enemy ? 0.3 : 0) - est * 0.2 + (B.inland < 120 ? 0.2 : 0), why: `${fl.name} on the shore and weakly held (~${est.toFixed(0)}): strike from the sea where he is weakest`,
 243            q: [true, running('raid') < 2 && !this.ops.some((o) => !o.done && o.f === f), est <= 2 ? Math.min(1, 0.55 + H.value[f] * 0.2) : 0, guns || enemyBase ? 0.2 : 0.8, !!(rhib && q)],
 244            run: () => {
 245              // a beach that shelves gently grounds her far out: they wade in from there; otherwise she runs up the sand
 246              const mode = B.grad < 0.03 ? 'wade' : 'beach';
 247              const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
 248              if (!C.insert(rhib, q, B, obj, mode, `raid on ${fl.name}`, `raid on ${fl.name}`)) return false;
 249              this.coolFor(NavOpt.RAID, f, time + 400);
 250              this.ops.push({ kind: 'raid', t0: time, f, q, craft: rhib, beach: B, obj });
 251              this.note(`RAID ${fl.name}: ${rhib.def.name} with a squad, ${mode === 'wade' ? 'wading ashore (the beach shelves gently)' : 'beached run-in'}; withdrawal by sea planned`);
 252              return true;
 253            } });
 254        }
```

| Gate | Value |
|---|---|
| Planner cadence | every 6 s, first at 75 s + 3 s × side |
| Flag | not ours, not a base, water's edge within 320 m |
| Cooldown | 400 s for this flag, from launch |
| Utility | 0.9 + value × 0.5 + 0.3 (enemy-held) − estimate × 0.2 + 0.2 (edge under 120 m) |
| Q1 | always |
| Q2 | fewer than 2 raids running, no naval operation on this flag |
| Q3 | estimate ≤ 2: min(1, 0.55 + value × 0.2); else 0 |
| Q4 | 0.2 when enemy coastal guns cover the approach (1600 m) or an enemy base is within 650 m of the flag; else 0.8 |
| Q5 | a free RHIB and a free squad |
| Deliberation | temper 0.55, stress 0; thresholds 0.495 ± 0.03, 0.485 ± 0.06, 0.5, 0.5 |

- It competes with every other naval option of that step; one is chosen.
- The estimate for an enemy flag has the floor of 2.5 described in §8, so an enemy flag nobody has seen an enemy at for 45 s fails Q3. It takes about 67 s of repeated light sightings to fall to 2. Neutral flags have no floor: in practice those are the ones raided. **[GAP]**

## Force and gear

- One ordinary infantry squad, never special forces (`:108`), no player in it, 3+ alive, not on an operation, garrison or hold, within 450 m of the boat, the nearest (`:104-117`). Whatever weapons it has.
- One RHIB: Torsa `Hunkdakriz` 12 seats, 160 hp, 19 m/s; Pampalona `Mark VI` 10 seats, 150 hp, 18 m/s. Two heavy machine guns each (`src/naval/ship-defs.js:439-445`, `:509-515`). Up to 4 more than its seats may squeeze in (`craft-ops.js:1051`).
- No under-strength fallback: who has boarded within 200 s goes, one man is enough.

## Transport and landing

- Free boat: alive, not abandoned, no task, not stowed, condition over 0.5 (`craft-ops.js:84`).
- Beach (`:765-788`): best of 24 bearings, searched to 900 m in 6 m steps; edge at 0.3 m depth, wading point at 1.5 m; the sea must be 2 m deep 60 m out; approach point 170 m beyond the edge.
- Gradient under 0.03: `wade`, else `beach`.

## States in order

`src/naval/craft-ops.js:344-397`

```js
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

| Phase | Limit | Rule |
|---|---|---|
| embark | 200 s | squad walks to the boarding point, climbs in within 7.5 m; nobody → ends |
| transit | 700 s | to the approach point, within max(30, boat length) |
| runin | 120 s | throttle 0.4 wading, 0.55 beaching |
| drop | – | one man every 0.9 s over the side, or 0.5 s over the bow |
| support | 150 s | lies off at a firing point 500 m from the flag; ends when the squad is within 40 m of it or dead |

- Ashore (`:1099-1105`): `ATTACK` on the flag, `destR` 12, posture BOUND (wading) or ASSAULT, `held = "raid on …"`, so the theater commander leaves it alone.
- The 90 s fire mission needs a mount of kind `gun`; a RHIB has only `hmg`. For this option it never happens; the machine guns fire on their own. **[DEAD for RAID]**

Follow-up, every 6 s:

`src/ai/naval-planner.ts:460-479`

```ts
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
```

| Condition | Result |
|---|---|
| Squad dead | over, `the raiding party lost` |
| No landing recorded | over, `called off` |
| Flag taken and estimate under 1 | squad released, stays as a garrison |
| Flag taken otherwise, or 360 s since launch | nearest free RHIB or patrol boat takes it off |
| No boat, over 600 s | released where it is |

Extraction (`craft-ops.js:399-430`): transit 700 s, run-in 120 s at 0.5, loading within 7 m of the bow for 120 s, home at most 900 s.

- `extract` orders the squad to the beach at once (`MOVE`, `destR` 8, posture REGROUP).
- If the boat is lost or nobody boards, `navalLanding` is cleared, and the planner reads that as "party withdrawn by sea". **[GAP]**

## Routing, fire, smoke

Ordinary infantry rules ashore. No quiet routing, no hold fire, no smoke, no break-contact state. The withdrawal is by the clock or by the capture, not by losses.

## Payoff

The flag. No tickets, intel or learning report from the raid itself.

---

# 17. CSAR (combat search and rescue)

`src/systems/field-ops.js:280-313`, squad order at `:309`. Every 0.5 s (`:203-204`). Not an operation: it has no type, state or end of its own.

## Trigger: the beacon

`v.csar = { x, z, t, team }` on the aircraft, alive 240 s. It is set by:

1. **Helicopter emergency landing.** Below 25 % hull or `flightCritical`, over 4 m up: `declareMayday` (`vehicle-orchestrator.ts:1565`, `:5422-5444`) picks one of 24 places 120, 240 or 360 m off: in bounds by 30 m, height ≥ 0.5, not blocked, flat within 1.4 m at six points 8 m out. Score −distance to the base flag ÷ 200 − r ÷ 400 − 2 × foliage. On landing, `ctlMayday` (`:5474-5486`) sets the beacon, sends a `CSAR` packet and an `EXTRACT_REQUEST` (priority 4), and everybody gets out.
2. **Ejection from a fixed-wing aircraft.** `tickEjections` (`:5459-5472`): when the man has landed, a beacon there (unless one under 240 s old exists), a `CSAR` packet and an `EXTRACT_REQUEST` (priority 4).

A helicopter shot down outright, without landing, makes no beacon.

## Crew and rescue squad

`src/systems/field-ops.js:299-313`

```js
 299        const c = v.csar;
 300        if (c && time - c.t < 240) {
 301          // Crew: lie low within 25 m of the wreck until picked up.
 302          for (const s of g.soldiers) if (s.alive && !s.vehicle && !s.isPlayer && (s.cls === 6 || s.cls === 5) && s.team === c.team && (s.pos.x - c.x) ** 2 + (s.pos.z - c.z) ** 2 < 40 * 40 && !D.active(s.id, time)) {
 303            const cp = s.squad ? this._coverPoint(c.x, c.z, s.squad) : null;
 304            D.offer(s.id, Duty.MAYDAY_WAIT, cp ? cp.x : c.x + 6, cp ? cp.z : c.z, 0.85, time + 60, 1, 1, 1, 1, 1, v.id); D.stance[s.id] = 2; D.fire[s.id] = 1; D.r[s.id] = 3;
 305          }
 306          if (!c.squad) {
 307            let best = null, bd = 700 * 700;
 308            for (const q of this.squads) { if (q.team !== c.team || q.kind !== 0 || q.alive < 3 || q.opId >= 0 || q.held || q.reserveHeld) continue; const d = (q.cx - c.x) ** 2 + (q.cz - c.z) ** 2; if (d < bd) { bd = d; best = q; } }
 309            if (best) { c.squad = best.id; best.order = Order.ATTACK; best.destX = c.x; best.destZ = c.z; best.destR = 25; best.planTime = -100; this.stats.csar = (this.stats.csar || 0) + 1; this.note(`CSAR: squad ${best.id} sent to secure the crash site of a downed ${v.def.label}`); }
 310          }
 311        } else if (c) v.csar = null;
 312      }
 313    }
```

| Item | Value |
|---|---|
| Crew | living crewmen and pilots (class 5, 6) on foot within 40 m, no other duty: `MAYDAY_WAIT` (13) at utility 0.85 for 60 s, renewed; cover point, or 6 m from the wreck; prone; may fire; radius 3 |
| Squad | infantry, 3+ alive, no operation, not held, not a reserve on retainer, within 700 m: the nearest |
| Not looked at | garrison duty, a vehicle or lift under way, landmass, enemy strength, ammunition |
| Order | `ATTACK`, `destR` 25, on the crash site |
| Cap | one squad for each beacon, for good (`c.squad`) |

Special forces: always held (`q.held`), so never sent.

## Transport, routing, fire

None of its own. The squad walks or rides like any other. No smoke, hold fire or quiet routing. The lift for the crew is the ordinary `EXTRACT_REQUEST` (§4.6).

## States, abort, fail

None. **[STUB]** After the one order:

- The squad is not held: the theater commander may give it something else on its next pass.
- If it is wiped out or sent away, no other is sent.
- Nothing checks that it arrives, that the crew is alive or that they are picked up.
- After 240 s the beacon goes.

## Payoff

None beyond the crew living. Counters: `stats.csar` (squads sent), `csarBeacons`, `maydayLanded`.

- `stats.csarPickups` (`vehicle-orchestrator.ts:320`) is never raised. **[DEAD]**
- `Duty.CSAR` (10, `src/systems/field-duty.js:15`) is never offered. **[DEAD]**
- The learning category is called `SPECIAL_OP/CSAR` (`micro-mlp.ts:123`), but no rescue reports to it. **[STUB]**

---

# 18. PMC detachments

`src/ai/commander.ts`: states `:111`, contract `:113-116`, update `:1847`, deployment `:1890`. Manifests `src/data/naming-registry.ts:277-312`.

## Contracts

`src/data/naming-registry.ts:300-312`

```ts
 300  /** Two contracted detachments per faction (25 contractors each at 250v250, 50 at MM2 500v500). Names are user-authored placeholders. */
 301  export const PMCRegistry: Record<string, PMCManifest> = {
 302    halberd: { id: 'halberd', displayName: 'Halberd Risk Group', callsign: 'HALBERD', alignedFactions: ['pampalona'], roleMix: 'HEAVY_ASSAULT', insertion: 'MOTORIZED',
 303      contractorKitBits: K.PLATE_CARRIER | K.HIGH_CUT | K.ROLLED_SLEEVES, veteranDoctrineWeights: [0.8, 0.3, 0.12, 0.5] },
 304    kestrel: { id: 'kestrel', displayName: 'Kestrel Aviation Services', callsign: 'KESTREL', alignedFactions: ['pampalona'], roleMix: 'AIRBORNE_QRF', insertion: 'PARADROP',
 305      contractorKitBits: K.CHEST_RIG | K.BALL_CAP, veteranDoctrineWeights: [0.6, 0.5, 0.1, 0.45] },
 306    kremen: { id: 'kremen', displayName: 'Kremen Security Contract', callsign: 'KREMEN', alignedFactions: ['torsa'], roleMix: 'ANTI_ARMOR', insertion: 'MOTORIZED',
 307      contractorKitBits: K.PLATE_CARRIER | K.BOONIE, veteranDoctrineWeights: [0.7, 0.4, 0.1, 0.5] },
 308    buran: { id: 'buran', displayName: 'Buran Expeditionary Detachment', callsign: 'BURAN', alignedFactions: ['torsa'], roleMix: 'RECON_SNIPER', insertion: 'FAST_ROPE',
 309      contractorKitBits: K.CHEST_RIG | K.HIGH_CUT | K.ROLLED_SLEEVES, veteranDoctrineWeights: [0.5, 0.6, 0.15, 0.45] },
 310  };
 311  /** Contractors per detachment by match scale. */
 312  export const PMC_SIZE_M1 = 25, PMC_SIZE_MM2 = 50;
```

| Contract | Side | Mix | Insertion | Fire team, slots 1–5 |
|---|---|---|---|---|
| Halberd Risk Group | Pampalona | HEAVY_ASSAULT | MOTORIZED | soldier, shock, soldier (AT), breacher, medic |
| Kestrel Aviation Services | Pampalona | AIRBORNE_QRF | PARADROP | soldier, shock, soldier (AT), medic, marksman |
| Kremen Security Contract | Torsa | ANTI_ARMOR | MOTORIZED | soldier, soldier, soldier (AT), medic, scout |
| Buran Expeditionary Detachment | Torsa | RECON_SNIPER | FAST_ROPE | scout, sniper, soldier (AT), medic, marksman |

- Classes in slot order: leader, rifleman, AT, support, spotter (`src/systems/game.js:229-235`).
- 25 men each, `min(PMC_SIZE_M1, STRATEGIC_RESERVE_PER_SIDE >> 1)` = min(25, 25): five teams of five. `?noreserves` makes it 0. `PMC_SIZE_MM2 = 50` is not used. **[DEAD]**
- Weapons: `loadoutFor(faction, index + 6)` by class and role; kit `defaultKit` by class and role. The anti-armour contract carries no more launchers than the others: one in five. **[GAP]**
- Contractor kit bits: plate carrier gives armour (`src/systems/anatomy.ts:207`); the rest is looks.
- `veteranDoctrineWeights` (aggression, caution, accuracy, morale floor) is never read. **[DEAD]**

## Retainer

`reserveHeld`, `held = "PMC on retainer"`, `pmcIndex` = detachment + 1 (`src/ai/director.ts:224-229`). Off the map until committed (`game.js:853`), left out of battalions and of the commander's free squads.

## Trigger

`src/ai/commander.ts:1847-1887`

```ts
1847    private pmcUpdate(time: number, hqThreat: number): void {
1848      if (this.pmc.length === 0) this.pmcBind();
1849      if (time - this.pmcT < 1) return;
1850      this.pmcT = time;
1851      const crisis = hqThreat >= 0.75 || (this.maxOwn >= 3 && this.ownExposed());
1852      const pressing = (this.importance >= 0.8 || crisis) && time > 60;
1853      const [a, b] = this.pmc;
1854      if (pressing && a.state === PMCState.STANDBY && a.members.length) this.pmcDeploy(a, time, crisis);
1855      else if (pressing && b && b.state === PMCState.STANDBY && b.members.length && a.state !== PMCState.STANDBY && time - a.deployedAt > 90) this.pmcDeploy(b, time, crisis);
1856      const S: any[] = this.game.soldiers as any[];
1857      for (const c of this.pmc) {
1858        if (c.state === PMCState.STANDBY || c.state === PMCState.COMPROMISED) continue;
1859        let eff = 0, cx = 0, cz = 0, n = 0;
1860        for (const id of c.members) {
1861          const s = S[id];
1862          const lost = s.everSpawned ? (!s.alive || s.pow > 0) : false;
1863          if (!lost) eff++;
1864          if (s.alive && s.everSpawned && !(s.pow > 0)) { cx += s.pos.x; cz += s.pos.z; n++; }
1865        }
1866        c.effective = eff;
1867        if (eff === 0) {
1868          c.state = PMCState.COMPROMISED; c.compromisedAt = time; this.pmcStats.compromised++;
1869          this.note(`PMC ${c.name} COMPROMISED: all ${c.members.length} contractors KIA or captured — slot locked for the match`);
1870          this.game.bus.emit('pmc', this.team, c.index, 'COMPROMISED', c.name, c.callsign, 0, 0, 0);
1871        } else if (c.state === PMCState.DEPLOYING && eff < 0.25 * c.members.length) {
1872          c.state = PMCState.ATTRITION; c.attritionAt = time; this.pmcStats.attrition++;
1873          const x = n ? cx / n : 0, z = n ? cz / n : 0;
1874          // Pop smoke over the survivors and fall back to the nearest friendly flag to preserve the contract.
1875          const smoke = (this.game as any).ai && (this.game as any).ai.smoke;
1876          if (smoke && n) smoke.deploy(x, this.game.map.terrain.height(x, z) + 1, z, 14, 40, time);
1877          const ri = this.nearestOwnFlag(x, z), rally = ri >= 0 ? this.game.capture.flags[ri] : null;
1878          for (const q of this.squads.squads) {
1879            if (q.team !== this.team || !(q as any).pmcIndex || (q as any).pmcIndex !== c.index + 1) continue;
1880            if (rally) { q.objective = rally; q.objectiveTime = time; q.order = Order.DEFEND; }
1881          }
1882          this.note(`PMC ${c.name} at ATTRITION (${eff}/${c.members.length} effective): smoke, falling back${rally ? ` to ${rally.name}` : ''}, extraction and resupply requested`);
1883          this.game.bus.emit('pmc', this.team, c.index, 'ATTRITION', c.name, c.callsign, eff, x, z);
1884        }
1885      }
1886      this.reservesCommitted = this.pmc.some((c) => c.state !== PMCState.STANDBY);
1887    }
```

Importance (`src/ai/battalion.ts:78-87`), the highest that applies:

`src/ai/battalion.ts:78-87`

```ts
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
```

- `hqThreat` = min(1, enemy near the base flag ÷ 8).
- Flag counts are taken as 3 and 3, and our base as not exposed, until we have held 3 flags at once (`commander.ts:1723-1726`).
- Crisis: `hqThreat ≥ 0.75` (6 or more near the base), or our base exposed after we have held 3.
- Deploys at importance ≥ 0.8 or in a crisis, after 60 s. The threat formula alone reaches 0.8 with, for instance, 5 threatened flags, or 1 and a full HQ threat.
- Second detachment: same condition, over 90 s after the first.
- No cost, ticket price, cap beyond two, or cooldown. No deliberation. The two contracts always go in manifest order; which one suits the situation is not weighed.

## Deployment

`src/ai/commander.ts:1890-1916`

```ts
1890    private pmcDeploy(c: PMCContract, time: number, crisis: boolean): void {
1891      const g = this.game, flags = g.capture.flags;
1892      // Insertion point: the most threatened own flag, else the main effort, else the HQ; drops land 120 m on the near side.
1893      let fi = -1;
1894      for (let i = 0; i < flags.length; i++) if (this.threatened(i) && (fi < 0 || this.enemyNear[i] > this.enemyNear[fi])) fi = i;
1895      if (fi < 0) fi = this.focus >= 0 ? this.focus : this.baseFlag(this.team);
1896      const fl = fi >= 0 ? flags[fi] : null, base = (g.map as any).bases[this.team];
1897      let px = fl ? fl.x : base.x, pz = fl ? fl.z : base.z;
1898      if (fl) { const dx = base.x - fl.x, dz = base.z - fl.z, d = Math.hypot(dx, dz) || 1, k = Math.min(120, d * 0.5) / d; px += dx * k; pz += dz * k; }
1899      const mode = c.insertion === 'PARADROP' ? 1 : c.insertion === 'FAST_ROPE' ? 2 : 0;
1900      const S: any[] = g.soldiers as any[];
1901      let i = 0;
1902      for (const id of c.members) {
1903        const s = S[id];
1904        s.committed = true; s.respawnTimer = Math.min(s.respawnTimer, 1 + i * (mode ? 0.25 : 0.3));
1905        s.pmcInsert = mode; s.pmcX = px; s.pmcZ = pz; i++;
1906      }
1907      for (const q of this.squads.squads) {
1908        if (q.team !== this.team || !(q as any).reserveHeld || (q as any).pmcIndex !== c.index + 1) continue;
1909        (q as any).reserveHeld = false; (q as any).held = ''; q.order = Order.NONE;
1910        if (fl) { q.objective = fl; q.objectiveTime = time; }
1911      }
1912      c.state = PMCState.DEPLOYING; c.deployedAt = time; this.pmcStats.deployed++;
1913      const how = mode === 1 ? 'paradrop' : mode === 2 ? 'fast-rope' : 'motorized QRF column';
1914      this.note(`PMC ${c.name} DEPLOYING (importance ${(this.importance * 100).toFixed(0)} %${crisis ? ', HQ crisis' : ''}): ${c.members.length} contractors by ${how}${fl ? ` toward ${fl.name}` : ''}`);
1915      g.bus.emit('pmc', this.team, c.index, 'DEPLOYING', c.name, c.callsign, mode, px, pz);
1916    }
```

- Goal: the threatened own flag with most enemies near, else the main effort, else the base.
- "Threatened" (`:1922`): enemy contesting it, or enemies near over friends + 2.
- Drop point: from the flag toward the base, 120 m or half the way if that is less.
- One man every 0.25 s (from the air) or 0.3 s, from 1 s on.
- Squads are released with that flag as objective and order NONE; from then on they are ordinary squads.

## States

| State | Leaves when | Does |
|---|---|---|
| STANDBY | §Trigger | – |
| DEPLOYING | effective under 25 % | it stays in this state for the whole fight |
| ATTRITION | effective 0 | once: smoke radius 14 for 40 s over the survivors' middle, squads get `DEFEND` at the nearest own flag |
| COMPROMISED | never | slot closed for the match |

- Effective: not yet spawned, or alive and not a prisoner. A man waiting to spawn counts as effective.
- DEPLOYING goes straight to COMPROMISED if the rest fall in one second.
- "Extraction and resupply requested" is a log line and radio text (`src/ai/radio-dialogue.ts:313-321`). No request is published. **[STUB]**
- The fall-back order is given once, and the commander may replace it.
- No recall, and no return to the retainer.

## Losses and payoff

- Permadeath: a fallen contractor does not come back (`game.js:854`). Spawning needs tickets left (`:856`).
- Each one killed costs his side 1 ticket (`capture.js:66`).
- No payoff beyond 25 more men. A compromise gives the enemy no bonus; it is announced and marked in the replay (`src/systems/replay.ts:129`).

---

# 19. `PMCInsertion` `PARADROP` (mode 1)

Type `src/data/naming-registry.ts:280`; mode `commander.ts:1899`; spawn `src/systems/game.js:542-549`. Used by Kestrel only.

`src/systems/game.js:542-549`

```js
 542      // M1 PMC insertion: paradrop (250 m, canopy) or fast-rope (25 m, rope) onto the contract's drop point.
 543      if (s.reserve && s.pmcInsert) {
 544        const a = Math.random() * Math.PI * 2, r = 6 + Math.random() * (s.pmcInsert === 1 ? 40 : 10);
 545        const x = s.pmcX + Math.cos(a) * r, z = s.pmcZ + Math.sin(a) * r, gy = this.map.terrain.baseHeight(x, z);
 546        s.spawn(x, gy + (s.pmcInsert === 1 ? 250 : 25), z, Math.atan2(-x, -z));
 547        s.grounded = false; s.velY = 0; if (s.pmcInsert === 1) s.parachute = true; else s.rappel = true;
 548        s.downed = false; s.pow = 0; s.everSpawned = true; if (s.ai) s.ai.reset(); this.bus.emit('spawn', s); return;
 549      }
```

| Rule | Value |
|---|---|
| Place | 6–46 m from the drop point, any direction |
| Height | 250 above the ground |
| Descent | parachute, fall limited to 5.5 m/s (`src/entities/soldier.js:8`, `:376`): about 45 s |
| Rate | a man every 0.25 s: 25 in about 6 s |

- No aircraft flies: the men appear in the air. **[STUB]** So nothing can be shot down on the way, and no air defence, weather, water, building or landmass check is made for the drop point.
- No assembly on the ground: order NONE, and the objective flag as given.
- No abort. The mode has no payoff or fallback of its own.
- Different from `Insert.PARA` (§4.3), which is a real helicopter pass at 115.

---

# 20. `PMCInsertion` `FAST_ROPE` (mode 2)

Same code as §19. Used by Buran only.

| Rule | Value |
|---|---|
| Place | 6–16 m from the drop point |
| Height | 25 above the ground |
| Descent | `rappel`, 6 m/s (`soldier.js:10`, `:377`): about 4 s |
| Rate | a man every 0.25 s |

- No helicopter and no rope to hang from. **[STUB]** No hot-zone, slope or roof check: a man over a building comes down on or against it.
- Different from `Insert.ROPE` (§4.3): a real helicopter, hover 13, one man per 0.55 s.

---

# 21. `PMCInsertion` `MOTORIZED` (mode 0)

Used by Halberd and Kremen. Also the value when a manifest is missing (`commander.ts:1835`).

- `pmcInsert` is 0, so the spawn code of §19 is skipped and the ordinary spawn follows (`game.js:523-562`): the best own flag by distance to the objective, + 220 if it is under 140 m from a flag not ours, + 150 if contested, + 60 if it is the objective itself; the base if there is none.
- Not in an engineers' forward barracks (`:550`), and not in the base's reinforcement waves, trucks or aircraft: `intercept` refuses reserves (`src/systems/respawn-staging.ts:73`).
- A man every 0.3 s.
- `pmcX` / `pmcZ` are written and not used by this mode. **[DEAD]**
- "Motorized QRF column" is only the text of the log and the radio. No vehicle is spawned, reserved, booked or ordered. They walk, or are picked up like any squad. **[STUB]**

---

# 22. All flagged items

| # | Item | Flag | Section |
|---|---|---|---|
| 1 | `SfStatus`, `SfPhase`, names, `sfNextPhase` | DEAD in the game (test tool only) | 6.1 |
| 2 | `SfType.RAID`: 0.60 against bars of 0.75 / 0.72 | UNREACHABLE | 10 |
| 3 | ASSASSINATION of a battalion commander: 0.714 at most | UNREACHABLE | 11 |
| 4 | `strengthPct < 0.5` compares 0–100 with 0–1 | GAP | 11 |
| 5 | ASSASSINATION focus fire (`vengeTarget`) wiped in the same call | DEAD | 11 |
| 6 | SIEGE has no effect on the checkpoint; 90 s of standing is a success | STUB | 9 |
| 7 | SIEGE holds on the bearing "launch time in radians" | GAP | 9 |
| 8 | CAPTURE needs an estimate ≤ 1.5, but an unseen enemy flag is held at 2.5 or more | GAP, nearly UNREACHABLE | 8 |
| 9 | CAPTURE hub words "airfield" and "supply" match no flag | DEAD | 8 |
| 10 | POW_RESCUE frees one man of the group | GAP | 7 |
| 11 | POW_RESCUE does not follow a prisoner who is moved; needs no sighting | GAP | 7 |
| 12 | POW groups of 1–2, silent batteries, five of seven stealable vehicles, single supply trucks, six checkpoint functions | UNREACHABLE | 1.7 |
| 13 | AMBUSH mine kills are not credited | GAP | 14 |
| 14 | AMBUSH mines appear by themselves on a fixed diagonal | STUB / GAP | 14 |
| 15 | A retasked ambush lays no mines | GAP | 1.9 |
| 16 | DESTRUCTION rocket kill before EXECUTING does not shorten the walk | GAP | 12 |
| 17 | DESTRUCTION credit is lost if the planter has left the squad | GAP | 12 |
| 18 | A sam firing with 2+ aircraft up scores lower than without | GAP | 12 |
| 19 | VEHICLE_CAPTURE drive order cleared if the walkers get home first; helicopters cannot be driven home | GAP / DEAD | 13 |
| 20 | Spotted at the observation point counts as "target not found" | GAP | 3.5 |
| 21 | Launcher man is the first left behind when a team is cut to 5 | GAP | 2.5 |
| 22 | `PROFILE_KIT` (satchel, breaching charge, suppressor…), `roleWeapon()` | DEAD | 2.2, 2.3 |
| 23 | Drones and grenades ignore hold-fire; no operation directs a drone | GAP | 2.4 |
| 24 | Preferred roles / vehicles, style, behaviour, `fallbackPlan`, `support` are display only | STUB | 5.6 |
| 25 | No sniper overwatch while going loud | GAP | 5.6 |
| 26 | FINISHING never asks for a lift | GAP | 4.6 |
| 27 | `SfTransport.NAVAL`, `.NONE` | DEAD | 4.4 |
| 28 | Learning does not feed back into the choice of special operation | GAP | 1.8 |
| 29 | `aborted` argument of `end`; the 180 s EXECUTING budget | DEAD | 6, 3.1 |
| 30 | Header comment (eleven phases), "two minutes" of dark wait | stale comments | 1.2 |
| 31 | Ship raid: `ship:boarded` has no listener; `WALK` | DEAD | 15 |
| 32 | Ship raid: `held` text stays; request sent once for 60 s, phase waits 200 s; target need not be known | GAP | 15 |
| 33 | `NavOpt.RAID` gun support for a RHIB | DEAD | 16 |
| 34 | `NavOpt.RAID`: 2.5 floor blocks unseen enemy flags; a lost pick-up boat reads as "withdrawn" | GAP | 16 |
| 35 | CSAR: no state, no success, no follow-up; `csarPickups`, `Duty.CSAR` | STUB / DEAD | 17 |
| 36 | PMC extraction and resupply request | STUB | 18 |
| 37 | `veteranDoctrineWeights`, `PMC_SIZE_MM2` | DEAD | 18 |
| 38 | PARADROP and FAST_ROPE without aircraft; MOTORIZED without vehicles | STUB | 19–21 |

---

# 23. Not finished or not determined

1. Whether pinned ship raiders really hit anyone inside a hull, and how often the ship's crew hits them. The raid code neither stops nor directs their fire; settling it needs a run.
2. How often each flagged case happens in a match. This file is from reading only.
