# AI architecture

Two parts. **"The AI as it stands"** is current: checked against the code on 25 December 2026 (`batch3-cpu`, after
`573381f`). **"The log"** below it is the history, one section per update in the order they were made. Each describes the game
of its day; what no longer holds is listed at the end of the first part and marked in place.

How the game plays is in [`GAME.md`](GAME.md). All figures in both parts are from headless desktop runs unless they say
"phone": they compare builds, they do not predict a phone.

# The AI as it stands

## Who decides what

| Level | Where | How often | Decides |
|---|---|---|---|
| Side | `commander.ts`, `tactics.ts`, `frontline.ts`, `naval-planner.ts` | each commander once a second; frontline 1.5 s; naval 6 s; grand strategy 60 s | operations, who takes part, defences, reserves, ships |
| Battalion | `battalion.ts` | 2.5 s | which squads fight as one; up to 8 a side, 5 squads each |
| Squad | `squad-convoy.ts`, `squad-play.ts`, `positions.ts` | 4 Hz | posture, positions, drills, requests, convoys |
| Vehicle | `vehicle-orchestrator.ts`, `vehicle-pilot.js`, `vehicle-crew.js`, `vehicle-park.ts` | 4 Hz, driving 15 to 30 Hz | crews, seats, tasks, driving and flying |
| Soldier | `perception-utility.ts` | looks 5 Hz, decides 6 Hz | what he sees, what he does |
| Body | `src/entities/ai-agent.js` | 15 to 30 Hz | walking, aiming, firing: carries out, decides nothing |

- **`director.ts`** runs it all on a fixed 60 Hz clock, at most 4 ticks a frame. The big periodic jobs (commanders, frontline, danger
  layers, battalions, nets, siege targets) take turns, one a frame.
- **The gate.** Options go through the questions of `deliberation.ts` (why, necessary, benefit, outcome, resources), best first;
  the next one gets its turn when one fails. `purpose-gate.ts` is the short form for breaking off a move or re-tasking a squad.
  The exception is a squad drill: once begun, its men play their parts instead of weighing again.
- **What they know** comes from `intel.ts`: own sightings, the squad's, the side's observation board (384 records), recon
  reports. Rays for lines of sight come from one queue, 20 to 48 a frame, fewer while the AI step is over 1.75 ms.
- **Learning** (`micro-mlp.ts`, `src/systems/learning.js`) bends the worth of an action by 0.5 to 1.5 and of an operation by 0.75 to 1.25.
  It holds 500 slots: the combat soldiers. Reserves, sailors and hospital staff are outside it.

**How many.** 250 a side fight. With reserves, hospital staff, ships' companies and aircrews there are about 1,150 soldier objects.
Per-soldier arrays hold 2,048 (`SOLDIER_CAPACITY`); past the end of one, a pilot once got a time step of NaN and hung in the air.

## Who thinks less often (`calm.ts`)

The same decisions for everybody; only how often depends on the player's soldier (not on the camera).

| Rate | Who |
|---|---|
| Full | within 400 m of the player; his squad; pilots, SAM and SPAAG crews; anyone with a target or an enemy in sight, firing, suppressed, or hit in the last 15 s |
| Half | calm and further than 400 m |
| Quarter | further than 800 m, no enemy near, nothing seen, heard or passed on lately |

A noise, hit, near miss, cue or target brings him back to full rate at once, for at least 5 s. `?aitiers=0` turns it off.

## Commander

- **Eight operation types** (direct capture, assault, pressure, air assault, siege, strike, hunt, defence), each a purpose, a medium and
  a method. At most 14 at once, 7 of them on the ground (one more for the main effort) and 3 defences.
- **Grand strategy** (`DOCTRINE` in `tactics.ts`) really steers since 23 December. Each of the seven sets how much each type of operation
  is worth (0.6 to 1.5), the bar for an attack, the force wanted, squads per attack (2 to 4), pincers, the weighted wing, how deep to go,
  when a threatened flag gets a formal defence and with how many squads, and how many air assaults may run at once (1 to 3).
- **Loss of a commander.** A battalion whose commander is killed or lies wounded gets no attack or move orders, joins no operation and calls no
  fires for 25 s plus 5 s a squad.
- **Naval planner.** Landings, raids, demonstrations, withdrawals, strikes, gunfire, rescue and supply by sea go through the same
  gate; `src/naval/craft-ops.js` and `naval-ai.js` carry them out.

## The 25 tactics: which are real

Three are drills the squad commits to (`squad-play.ts`): **bounding overwatch** and **center peel** for up to 20 s, **marching fire**
for up to 14 s. They end on casualties, heavy suppression, lost contact, too few men, armour close by or new orders. The others are
recognised from what the side does, and a name is only as good as its check. `tools/tactic-audit` judges claimed stretches by where
the men are, never by the name:

| Tactic | Claimed stretches that pass |
|---|---|
| Recon by fire | 89 to 90 % |
| Shoot and scoot, center peel | 68 to 71 % |
| Bounding overwatch | 63 to 65 % |
| Marching fire | 58 to 60 % |
| Tank desant | 48 % |
| Skirmishing, defeat in detail | 11 of 16, 3 of 8 (few cases) |
| Trench raiding, SOSRA, envelopment, pincer, oblique order | seldom or never |
| Creeping barrage, defense in depth, swarming | never |
| Air interdiction | 9 % in one run; 13 of 97 to 47 of 117 over eight builds of a day |
| Inverted wedge | 19 of 25, but the check is weak: do not count it |
| The seven grand strategies | change the battle; none reaches what its check asks for |

18 matches, rounds B and I; the rows with few cases are from round B. Sources: `tools/tactic-audit/batch1.md`, `batch2.md`, `phaseb.md`,
`docs/receipts/phase-i`.

## Transport

- **Seats are booked man by man**: within 180 m of a parked carrier, 150 m of one that came for them.
- **Squads share a ride** when they have the same objective and order or their goals are within 300 m of each other. Special forces ride alone.
- **Heavy transports** (14 seats or more) wait for 35 % of the seats.
- **Extraction** goes to a checked landing zone, follows a squad that moved on, splits one that is too big for the helicopter, and
  falls back to a ground carrier.
- Seats filled went from 45 to 61 % with this. Heavy helicopters stay nearly empty (16 %): one squad of 5 or 6 books 21 seats.

## Special forces (`src/systems/special-ops.js`, `flight-plan.js`)

- **Their own pool:** no regular orders, no garrison, no shared ride. Teams of 5 to 9 by type of operation. A launch needs a worth of 0.75 and
  150 s since the side's last one.
- **Targets:** isolated ones. Each enemy known within 250 m takes worth off, and from 7 on (a man 1, a vehicle 3, a held flag 4) the target is left
  alone. Darkness and a fight near by add worth. Reach: 1,100 m on foot, 3,500 m with a helicopter.
- **On the way in:** weapons tight, round known enemies, air defence and the target itself. Met on the way: smoke, and home. Within
  80 m of the target they finish the job instead.
- **On target:** a rocket from up to 260 m, or a charge (5 s to set, 15 s fuse), with a time limit for each type. Then the way home as a stage of
  its own; after three blocked ways they ask to be fetched.
- **It counts as won only if the team did it itself and somebody lives.**
- **State: not solved.** On the final code 0 of 9 operations over three seeds reached the target. No stealth or spotting bonus: that was decided.

## Against armour, drones, cages

- **Rocket men** walk round to where the side is open and the line is clear, behind smoke, for 26 s at most (`huntTank`). 4 of 24 tanks destroyed in
  staged scenes, 0 before; in at least 18 of the 24 no rocket leaves in the first 20 s.
- **Bot drones** start on what the pilot, his squad or the side's board knows. Recon drones report to the recon board; FPV hits go through the
  armour code. Nothing hunts drones.
- **Cope cage**, for whatever comes from above: catches half of the single-stage shaped charges and weakens the rest, does little against tandem
  charges, never holds a 500 kg bomb or a 152 / 155 mm shell. It is a number only: there is no model of it.

## Paths

- `navigation.js`: searches get 1.6 ms a frame, up to four times that when the oldest request has waited, and go on in the next
  frame where they stopped.
- A goal that moves by less than 12 m (a slot in the formation) bends the path a man has instead of asking for a new one: 17.6 to
  5.4 requests per man and minute.
- **Last resorts, both counted:** a man who gets nowhere for 40 s climbs out to open ground; a hull after 80 s is set on the nearest open ground, never
  near the player.

## Not decided here

| What | Where |
|---|---|
| Wounds, downed, hospitals | `src/systems/anatomy.ts`, `downed.js`, `medical.js`, `hospital.js` |
| Reinforcement waves | `src/systems/respawn-staging.ts` |
| Ships' companies, ship aviation, docks, coastal guns, ship raids | `src/naval/crew.js`, `naval-air.js`, `dock-ops.js`, `coastal.js`, `ship-raid.js` |
| Field duties, supply, checkpoints | `src/systems/field-ops.js`, `logistics.js`, `logistic-ops.js`, `checkpoints.js` |
| Talk on the radio | `radio-dialogue.ts`, `conversation.ts`, `radio-bus.ts` (requests), `nets.ts` (packets) |

Hospital staff run on job lists; ships' companies are real soldiers with one job each. Neither runs the full combat AI.

## Checks

| Command | What it answers |
|---|---|
| `npm run typecheck`, `npm test` | the rules and pure functions still hold |
| `node tools/tactic-audit/…` (its `README.md`) | is a tactic real, with pictures |
| `node tools/tactic-audit/tank-drill.mjs` | rifle squads against a tank |
| `node tools/sf-funnel.mjs` | how far special operations get |
| `node tools/op-outcomes.mjs` | how operations end |
| `node tools/transport-test.mjs`, `vehicle-occupants-test.mjs` | rides (occupants: two known failures, a third about 1 run in 8) |
| `node tools/soak-test.mjs` | does anything hang in a long match (600 s: seed 1 passes, seeds 2 and 3 each fail on one stuck vehicle or man) |
| `?debug` on a desktop, aim at a soldier or vehicle | what he is doing and why |

Two battles of different builds are different battles: compare over several seeds, never one.

## Open

- Special operations fail; heavy helicopters fly nearly empty; rocket men seldom get their shot off.
- Creeping barrage, SOSRA, trench raids, pincer and swarming are names more than behaviour.
- The simulation is too heavy for the target phone (Snapdragon 685: `game` 85 to 110 ms a frame with Batch 1). Measured so far and planned next:
  `docs/receipts/batch3`, `docs/specs/wasm-audit.md`. Decided against for now: one physics step a frame, AI every second frame,
  small systems at half rate.

## What in the log no longer holds

| The log says | Now |
|---|---|
| Milestone 0: no cognitive LOD | same decisions, but calm men far from the player think less often |
| Milestone 0: a 2,280 m map | 8 km² main island in a sea of 5.4 km a side, with NOVEMBER and PAPA |
| Milestone 0: Pampalona has no transport helicopter | it has (roster, part 2) |
| Milestones 3 and 4: bleeding out in 40 s, medics heal to 45 / 90 % | organs, blood and wounds (`anatomy.ts`, GAME.md 8.25); no hit points |
| Milestone 4 and later: special operations up to 1.1 km, two minutes' wait for darkness | 3.5 km with a helicopter, 30 s |
| Milestone 5: "nothing is scripted", strategies lean by 0.85 to 1.2 | three committed drills; strategies steer far more than the lean |
| Milestone 5: a cope cage adds 140 mm | see above |
| Major Milestone 1: 600 slots; naval vessels, ragdoll, dialogue not implemented | 2,048 slots; all three are in |
| Any "x of y assaults" or timing before 23 December | another game: scale, map and transport have changed since |

---

# The log

## Where it began: what existed, and the first update

Inspection of the combined-arms AI before the operations / vehicle-integration
update, and the reasoning behind the changes. Measurements are from
`tools/ai-eval.mjs` (3 seeds × 10 simulated minutes, 100 v 100, bots only) on
the previous build.

## Reused as they are

| System | File | Role |
|---|---|---|
| Director | `src/ai/director.ts` | 60 Hz AI clock, id-modulo perception / tactics slices, LOD gates, global line-of-sight budget, event routing |
| Perception + utility brain | `src/ai/perception-utility.ts` | per-soldier memory, budgeted LoS queue, hysteresis-driven action choice |
| Squad blackboards | `src/ai/squad-convoy.ts` | postures (bound, flank, defend), fighting positions, contact picture, requests |
| Convoys | `src/ai/squad-convoy.ts` | road columns with breadcrumb trails, spacing, contact drills |
| Vehicle orchestrator | `src/ai/vehicle-orchestrator.ts` | atomic seat tickets, class-affinity crewing, 16 archetype controllers, helicopter insertions (land / fast-rope / parachute) |
| Tactical radio | `src/ai/radio-bus.ts` | fire missions, CAS, logistics, claimable tickets, danger-close zones |
| Positions / terrain analysis | `src/ai/positions.ts`, `terrain-analysis.ts` | defilade, fighting and firing positions, cover and foliage fields |
| Navigation | `src/systems/navigation.js` | 2 m grid, region corridors, budgeted A* |

## Behaviours that needed improvement (and the measured symptom)

1. **Operations were generated because a slot was free.** `planOffence` ran
   every think and opened an operation whenever any candidate existed and
   fewer than six were active: ~25 operations per side per 10 minutes, ~30 %
   failing. Free squads never used their own initiative: the commander gave
   every unassigned squad a DEFEND order at some owned flag, so even an empty
   neutral flag next door needed a formal operation.
2. **Operations were tactics, not purposes.** SECURE / ASSAULT / DEFEND /
   AIR ASSAULT / SIEGE described *how*, not *what for*; nothing could express
   "wear this defence down from range" or "take out the battery that keeps
   killing us". DEFEND duplicated the garrison logic.
3. **No physical staging.** Assaults assembled in a field position 165–200 m
   from the objective; friendly facilities (bases, depots, outposts) were
   never used to organise a force.
4. **Unit selection ignored what squads were doing.** The nearest free squad
   was taken even in the middle of a firefight; squads released by one
   operation were grabbed by the next in the same second (≈10 moves straight
   from one operation into another per run, 7 squads leaving an operation
   while in contact).
5. **Vehicles were committed because they existed.** Up to three armoured
   vehicles joined any assault by proximity; transports were not part of
   operations at all.
6. **Transport was opportunistic.** Squads boarded whatever carrier stood
   within 90 m; the drop point was recomputed when the carrier set off and
   again on contact. Only 11 % of passengers got off within 120 m of their
   squad's destination, and ~146 seat reservations expired per run (soldiers
   walking to vehicles they never boarded).
7. **Partial paths looked like arrival.** A path search that ran out of
   budget returned the closest reachable point; the driver treated its end as
   the destination.
8. **Vehicles as shells.** No exterior riders; occupants of closed vehicles
   were simply not drawn; no interiors, seats teleported on entry, no cockpit
   view.
9. **Debug overlay** showed one line per operation and little of the why.

## Design decisions

- **Assessment first, operations second.** Each think builds a situation
  (flag balance and trend, threatened flags, opportunities, enemy assets
  hurting us, free forces) and a short list of priorities. Candidate
  operations are scored against that; a candidate must beat a threshold that
  rises with every active operation, and must be something routine behaviour
  would not achieve anyway. The commander can and usually does decide to do
  nothing. Routine work (garrisons where they are needed, squads taking
  nearby objectives on their own initiative, reinforcing a threatened flag)
  happens without operations.
- **Operation = purpose × medium × method.** Purposes ATTACK, WEAKEN,
  CAPTURE; media REMOTE, ON_SITE, MIXED; the existing tactics become methods
  (direct capture, deliberate assault, air assault, siege, pressure, strike,
  hunt). Each operation keeps its reason, venue and outcome.
- **Staging at friendly facilities.** Major operations pick a venue among
  our own objectives and base (distance to target, facility capacity, safety,
  forces nearby) and assemble there physically before moving to the line of
  departure. Local operations go straight in.
- **Organic participation and no stealing.** Units in contact, recovering
  from a failed operation, or committed elsewhere are not taken; garrisons are
  released only from safe flags, two per think. Failed operations put their
  units into a short recovery at the venue instead of straight into the next
  plan.
- **Vehicles by need.** Armour only against real resistance or enemy armour,
  transport only when the march is long, air defence only when enemy aircraft
  have been about, a supply truck for long major operations.
- **Persistent transport tasks.** A carrier keeps the destination it was
  given at boarding (adapting only if that point becomes unsafe), squads
  remember carriers they failed to board, partial paths are re-planned instead
  of treated as arrival.
- **Riders, interiors, cockpit view.** Exterior seats on armour use the same
  ticket system with explicit positions; interiors and animated controls are
  near-detail meshes; occupants are drawn when the camera can see them.

## What was built

### Commander (`src/ai/commander.ts`)

- `assess()` builds the situation every think (flag balance, two-minute ticket
  trend, threatened flags, flags changing hands, enemy vehicles that keep
  killing us, free forces) and the priority list: SURVIVE, FINISH, HOLD,
  CATCH UP, EXPAND, DEGRADE, BREAK STALEMATE, CONSOLIDATE.
- `decide()` scores CAPTURE (direct capture / deliberate assault), ATTACK by
  PRESSURE and WEAKEN (STRIKE / HUNT) candidates as benefit − cost. Benefit is
  the flag's value × 1.6 if the enemy holds it × urgency from the priorities;
  cost grows with the force required, the distance and failed attempts. The
  best candidate must clear `1 + 0.4 × load` (major operations count double).
  A capture is only a candidate if eligible squads within reach (450 m for a
  local one) can actually form it. Declines are logged with their numbers.
- Routine work without operations: `reinforce()` (threatened flags draw the
  nearest uncommitted squads as garrison), `setBias()` (initiative squads are
  steered toward open, weakly held front flags and away from strongholds,
  flags an operation handles and recently failed targets), garrisons with
  hysteresis (held at least 90 s; released when the threat has passed).
- Operation lifecycle: ASSEMBLE at the venue (readiness = present ÷
  required) → MOVE_UP to the line of departure → PREP fires → EXECUTE →
  CONSOLIDATE; a 30 s `review()` re-justifies (defence grew past what we can
  concentrate → cancel or raise the force); deadlines per method; FAILED and
  CANCELLED squads regroup at the venue for 25 s and are not sent straight
  back at the same target for 150 s.
- `pickVenue()`: own uncontested facilities 150–700 m from the target on our
  side of it, scored by capacity (base 3 … village 1.2), free troops nearby,
  approach distance, safety and other operations staging there.
- `eligible()`: free, not in contact, not recovering, not mounted, not about
  to finish its own capture, not the target it just failed on.
- `commitVehicles()`: armour against a real defence or enemy armour, air
  defence after enemy aircraft were seen in the last two minutes, a supply
  truck for big deliberate operations; vehicles going for repairs are
  released from their operation.
- Endgame: SIEGE stages like any major operation; when the enemy retakes an
  objective the siege force turns on it (`siegeLifted`) instead of
  disbanding. The exposed side's priorities switch to SURVIVE; nothing is
  mass-cancelled (garrisons go only as their flags are lost).

### Vehicles and transport (`src/ai/vehicle-orchestrator.ts`, `squad-convoy.ts`, `systems/navigation.js`)

- Persistent trips: a carrier keeps the destination taken at departure; it
  changes only when the passengers' squad is re-tasked (goal moved > 50 m);
  the drop point is re-planned around the same destination on contact or
  when it lies in a danger zone; a 40 s no-progress watchdog (60 s in a
  convoy) drops the passengers short of the goal instead of circling.
  Outcomes: delivered / blocked / interrupted, with the reason kept per
  vehicle.
- Partial paths are flagged (`NavState.partial`) and searched on from their
  end immediately; the driver no longer brakes at the end of one as if it had
  arrived.
- Squads remember a carrier they failed to board (90 s) and soldiers a
  vehicle they could not reach in time (60 s).
- Convoy members leave a column whose destination drifts more than 160 m
  from their own, or that has stopped bringing them closer for 45 s.
- Maintenance: ground vehicles below half health with no passengers break
  off to the nearest supply truck or service station and return above 90 %.

### Riders, interiors, animations

- Rider positions (`role: 'rider'`, `exterior`, `face`, `pose`) on tanks (6),
  light tanks, IFVs and APCs (4). Tickets cover them like any seat. Carriers
  use them as overflow; squads that fit ride tanks heading their way and get
  off on arrival, contact, the tank turning away, stopping for 10 s or being
  hit hard. Riders are visible and can be shot; a destroyed vehicle throws
  them clear. Players can ride and fire their rifle from the deck.
- Interiors (`models/vehicle-interiors.js`) are generated from each seat
  layout: seats, benches, instrument panels, sights, periscopes, grab rails,
  compartment walls with vision blocks, cab and cockpit frames with open
  windows; built once per vehicle type and drawn only from a seat view.
- Animated parts: steering wheels, tiller bars, cyclic / collective, stick
  and throttle; hatch lids (crews turn out when there is no fight and button
  up for 20 s after a hit or a sighting); cab doors, rear troop doors,
  tailgates and a sliding helicopter door open while people get in or out.
- Climb-in / climb-out transitions (0.55 s / 0.45 s); drivers' and pilots'
  hands follow the wheel, levers and sticks; turret crews ride round with the
  turret.
- Seat view (V key / VIEW button): camera at the occupant's eyes (turned out
  of the hatch for armour crews), easing between seats.

### Evaluation

`tools/ai-eval.mjs` (seeded, headless, any build), `tools/vehicle-occupants-test.mjs`
(browser: riders, hatches, doors, transitions, seat views),
`tools/endgame-test.mjs`, `npm test`, `tools/e2e.mjs`. `?simseed=N` makes a
manual session repeatable.

## Measured results (3 seeds × 10 simulated minutes, 100 v 100, bots only)

`node tools/ai-eval.mjs <dist> 600 1,2,3` on the previous build (git worktree
of 253bd24) and this one, same seeds:

| Metric | Before | After |
|---|---|---|
| Operations opened per side | ~14 | ~8 (plus ~11 logged declines) |
| Moves straight from one operation into another | 0 | 0 |
| Squads leaving an operation while in contact | 0 | 0 |
| Objective ping-pong (back to the previous objective within 60 s) | 0 | 1 |
| Passengers dropped within 120 m of their squad's destination | 11 % | 39–46 % |
| Seat reservations expired | 146 | 85 |
| Vehicles that carried someone | 21 % | 32 % |
| Vehicles that fired | 58 % | 60–65 % |
| Stuck events per km driven | 5.5 | 4.1 |
| Exterior rider boardings per run | 0 | ~5 |
| Average sim frame / AI cost | 6.2 ms / 0.63 ms | 6.0 ms / 0.59 ms |

Carrier trips: ~70 % delivered at the planned point, ~25 % dropped short by
the no-progress watchdog (blocked by traffic or terrain, passengers walk on),
the rest interrupted. Browser checks: `tools/e2e.mjs` (all tiers, draw calls
within budget), `tools/vehicle-occupants-test.mjs` (28 checks),
`tools/endgame-test.mjs` (all pass).

## Failure investigation (second pass)

Method: measure first (`tools/ai-eval.mjs` census, `tools/nav-behaviour-test.mjs`,
probes of individual stuck soldiers and vehicles), fix the cause, re-measure on
the same seeds against the previous build.

### Root causes found

| Symptom | Cause (verified) | Fix |
|---|---|---|
| Soldiers running into building walls | Nav grid only blocked cells whose centre was < 0.6 m from a thin wall; a wall can lie 1 m from every centre, so walls had gaps and all four base hangars were missing from the grid entirely | Blocking distance = half a cell on the wall's dominant axis (no gaps) |
| Paths through walls of rotated buildings | `lineClear` sampled every metre and slipped between diagonally touching wall cells (A* itself forbids that) | Exact cell traversal with the same no-corner-cutting rule |
| Leaks beside interior doorways | Partition doorway carves extended through the outer wall | Carves clipped to the inside of the building |
| Jamming in doorways | Paths went to grid-cell centres, not the real 1.2 m opening | Paths threaded through the true door axis |
| Endless pushing at unreachable goals | No-path fallback walked straight at the goal; "stuck" measured by displacement, so sliding along a wall never counted | Progress toward the goal; re-plan → side step → give up (goal refused 30 s); seat reservations released, squads skip unreachable waypoints |
| Crews never reaching aircraft / expired seat tickets | Same missing hangars | (nav fix) |
| Idle soldiers | Mostly garrisons; a squad left behind as sole garrison was never released after the front moved on | Quiet rear garrisons go back to work after 90 s |
| Convoys falling apart on contact | Any sighting within 220 m made every carrier in the column unload | Column keeps moving; only a carrier itself in danger unloads |
| Base SAM | 760 m range from the island edge, one-hit kills, no lock time | 450 m, 3 s track before launch, two hits to kill |

### Why Torsa loses (measured, not changed by fiat)

Torsa fields 29 vehicles to Pampalona's 8; 34 of its 100 soldiers are crew or
pilots, so it has ~60 soldiers on foot against ~80. Its vehicles kill more
(most Pampalona deaths are vehicle kills) but fight from stand-off positions,
outside the 16 m capture circle. Capturing needs bodies on the objective, so
Torsa takes and holds fewer flags. Changes: armour drives onto a flag once
the defence is light and no AT weapon has been seen near it; carriers deliver
squads; garrisons are freed for operations. Remaining gap is a faction
composition effect.

### Respawn and capture

A defender killed at a contested flag can respawn at that same flag 5 s later
(the spawn chooser only adds a 150 m penalty for "contested"). Measured: 0–4
of ~150–200 spawns per side per 10 minutes land within 40 m of a flag with
enemies in its circle, so this is not the main reason flags are hard to take.
Not changed, per instructions; spawn choice stays in `Game.spawnSoldier`.

### Results (3 seeds × 10 min, same seeds, previous build → this build)

| Metric | Before | After |
|---|---|---|
| Soldiers still 30 s+ with no target | 25.3 % | 14.8 % |
| Building entry / exit / walk-around (real movement, 37 buildings) | 26 / 11 / 27 | 36 / 36 / 35 |
| Time grinding while trying to walk (behaviour test) | 80 % | 19 % |
| Seat reservations expired unused | 77 | 8 |
| Vehicles parked at spawn | 17.6 % | 11.8 % |
| Vehicles that fired | 57 % | 80 % |
| Vehicle stuck events per km | 5.0 | 4.2 |
| Flags held by Torsa (avg) | 3.3 | 3.8 |
| Objective captures per run (P + T) | 8.0 + 4.3 | 8.7 + 5.3 |
| Base SAM kills per run | 8.7 | 4.0 |
| Objective flips per run (worse) | 0.7 | 2.0 |
| Vehicles stopping on contact far from their goal, per min (worse) | 0.27 | 0.60 |
| AI cost per frame (worse) | 0.59 ms | 0.71 ms |

Unresolved: vehicle-park jams (blocked mostly by unmanned parked vehicles),
more objective re-choices since garrisons are released, ~25 % of carrier
trips still end short, AI cost +0.12 ms.

## Third pass: coherence, vehicles, perception, requests

### Confirmed root causes

| Symptom | Cause found | Change |
|---|---|---|
| Firing into walls | 65 % of bot rifle fire was suppression at a last-known point with no check that the line of fire was clear; a "visible" flag could be a perception cycle stale; enemies known only from a comrade's report were shot at like sighted ones | Knowledge level per target (in sight / own last sighting / reported / suspected); suppression only on own sightings; a one-ray line-of-fire check per burst; three blocked bursts → stop firing from there and move |
| Transport and squad forget each other | Unloading cleared both links (`man.squadId`, `q.vehicle`); nothing persisted after the drop | Explicit relationship on both sides (boarding → riding → escort / standby → pickup → released / lost, each with a reason); IFVs escort, trucks / APCs wait out of the way while the squad is on a task, the squad's own transport comes back for a long move or an extraction, release conditions (squad gone, reassigned, repairs, not needed 4 min) |
| No convincing support requests | Requests existed (fire, CAS, logistics, extraction) but outcomes were invisible; Pampalona has no artillery so its fire missions vanished; Torsa's artillery aborted claimed missions 22× in 6 min (danger close) | Requests nobody can answer are turned down at once; artillery walks the aim point beyond the enemy instead of aborting; extraction is followed by the squad (requested → coming / denied → done), ground carriers answer it, a denied squad breaks off on foot |
| Most infantry sitting in garrisons | With no enemy flag open to initiative, every free squad became a garrison at a quiet front flag; garrisoned squads do not count as available, so operations could not form | A quiet front flag gets one squad; surplus squads wait in reserve at the nearest own flag and stay available to operations |
| Artillery never leaves base | It does not need to: ranges are 950–1000 m, the base covers most objectives. Idle time was mostly missions aborted or unanswered (above) | No forced movement |

### Not fixed / partial

- Vehicle stuck events (~4 per km) and base congestion: classified by phase (base departure, open travel, arrival, return) and by stationary reason, not solved.
- Convoys are still formed opportunistically (vehicles heading the same way); now instrumented: genuine convoys (≥30 s and ≥150 m together), arrivals and breakup reasons.
- CAS requests: mostly claimed but lapse before completion.

### Results (3 seeds × 10 min, previous build → this build, same seeds)

| Metric | Before | After |
|---|---|---|
| Point-blank blocked suppressive shots (5 min, seed 1) | 2,559 | 39 |
| Aimed shots at "visible" targets actually blocked (5 min, seed 1) | 1,076 | 271 |
| Soldiers with 15+ blocked shots in a row (5 min, seed 1) | 57 | 0 |
| Fire missions claimed / carried out per run (accepted requests) | not instrumented | 17–23 claimed of 17–23 / 6–11 done |
| Danger-close aborts of claimed fire missions | 22 per 6 min | 2–5 per 10 min |
| Extraction requests answered / delivered per run | not instrumented | 4–11 of 9–16 / 3–9 |
| Genuine convoys (≥30 s, ≥150 m together) that arrived | not instrumented | 25 of 40 |
| Vehicle contact stops far from destination, per min | 0.87 | 0.60 |
| Passengers dropped within 120 m of destination | 45.5 % | 50.5 % |
| Vehicles that carried someone | 27.9 % | 33.3 % |
| Soldiers in garrisons per side (avg) | ~40–50 (2-seed census) | 33–53 (unchanged within noise) |
| Vehicle stuck events per km (worse / noise) | 3.5 | 4.2 |
| Objective flips per run (worse) | 2.3 | 4.0 |
| AI cost per frame | 0.72 ms | 0.69 ms |

## Fourth pass: driving, vehicle parks, planned convoys, specialized vehicles, request lifecycle

### Causes found (measured before changing anything)

| Symptom | Cause found | Change |
|---|---|---|
| Vehicles stuck 3.6× per km | Classified 226 stuck events (2 seeds): 29 % drove into cells the vehicle grid marks blocked (corner cutting: waypoints were "reached" 8–10 m early and paths skimmed obstacles at the minimum margin), 18 % sharp turns (waypoint 70–180° off, wheeled vehicles circling), 9 % stationary friendly vehicles ahead (not in the route planner at all), the Torsa vehicle park (slots packed 1.8 m apart along the departure side) | Clearance-aware vehicle routes (cost by distance to obstacles, shortcuts never closer than the searched route); stationary vehicles, wrecks and fresh jam spots stamped into a dynamic vehicle layer the planner routes around (a vehicle ignores its own footprint); pure-pursuit path following with corner speed limits; three-point turns for wheeled vehicles; a jam spot is marked and routed around instead of retried; parked vehicles do not start up to shuffle a few metres (settle) |
| Base congestion, failed returns | Vehicles returned to their exact spawn point, often taken; spawn slots formed a wall across the gate side | Marked parking slots in two rows with a departure lane and an aisle that stay clear; returning vehicles reserve a free slot that fits (own first), give up a slot they cannot reach; rebuilt / recovered vehicles appear in a free slot; nothing parks in the lanes |
| MLRS inactive (player's hypothesis: launcher traverse) | Confirmed: the launcher traverses only ±46° and needs ≥0.2 rad elevation (≈370 m minimum range); after each mission it "scooted" **away** from the target and then faced away from the front, so later missions behind it could never be laid, while it held the ticket until it lapsed | Missions are claimed only within the launcher's range band; the vehicle turns to bring the launcher to bear (tracks pivot, wheels shuffle back and forth), hands the mission back after 40 s if it cannot, faces the front while idle; artillery lobs when the low arc is below the minimum elevation; every battery states why it is (not) firing |
| CAS accepted, then expired | The gunship completed a ticket only if the designated target died; point targets never completed; tickets were not kept alive while the aircraft was en route (45 s life); claims reopened silently | Tickets carry the provider's progress and a final outcome; providers keep a ticket alive while visibly working on it, capped (gunship 150 s, jet 120 s, artillery 90 s); the gunship completes after two attack passes with weapons fired (or reports "no target found" after four); a run aborted twice for danger close is called off with the reason; damaged / destroyed providers hand back with a reason |
| Squads did not know what happened to requests | No feedback except for extraction | Each squad follows its fire, air-support and resupply requests: requested → accepted (provider status) → done / denied (why) / failed (accepted, not carried out) / unanswered; no new request on top of a pending one |
| Convoys were coincidental | Any vehicles within 70 m heading within 120 m of each other became a "convoy" | Convoys are planned at departure: vehicles setting out on a ≥350 m trip within 20 s of each other from the same place to the same area; stated purpose (operation role, troop lift, move-up, return); form up outside the gate (or where the first vehicle is), move off when all are there (≤40 s), followers keep station on the leader's track, separated / stuck / lagging members drop out, the convoy dissolves on arrival or when members' tasks change; team pennant on every member (low while forming up), linked on the minimap, listed in the ops panel |
| Repeated pickups into fire | A destroyed pickup vehicle was replaced by the next one sent to the same spot | No pickup / extraction for that squad for 90 s after a transport is destroyed on the way (the squad is told) |
| Garrisons | A quiet front flag always took a full squad, wherever the enemy was | Garrison need scales with the distance to the nearest hostile objective (5 / 4 / 3 soldiers), threatened flags as before; defensive squads go first where a garrison is short and change post at most every 45 s |

### Investigated, not changed

- Torsa's smaller infantry: the crew rule is the same for both sides (one crewman per ground vehicle, two for tanks / half-tracks / scout cars, one pilot per aircraft, at most 40 % of the side). Torsa's roster has 29 vehicles to Pampalona's 8, so 34 of its 100 are crew. Crews spend ~94 % of their time in vehicles (not idle), so this is a roster decision, not an AI fault.
- Objective switching: 2.3–2.7 flips per run on the previous build with these seeds (not the 4.0 seen earlier); after this pass 1.3–2.3.

### Results (3 seeds × 10 min, 100 v 100, previous build → this build, same seeds)

| Metric | Before | After |
|---|---|---|
| Vehicle stuck events per km | 3.62 | 1.82 |
| Stuck events while returning to base (3 runs) | 151 | 37 |
| Stuck events while leaving base (3 runs) | 123 | 94 |
| Vehicles standing ≥10 s in base lanes (avg) | 2.54 | 0.21 |
| Returns that ended parked at base (per run) / avg time | 6 / 54 s | 23 / 23 s |
| Destination flip-flops (goal jumps away and back within 15 s, per run) | 119 | 37 |
| Speed while travelling (% of max) | 38 % | 46 % |
| MLRS fire missions (3 runs) | 1 | 22 |
| Howitzer fire missions (3 runs) | 14 | 37 |
| Fire missions: accepted / carried out / lapsed after acceptance (3 runs) | 71 / 15 / 51 | 69 / 59 / 1 |
| CAS: accepted / carried out / lapsed after acceptance (3 runs) | 79 / 15 / 54 | 70 / 45 / 17 |
| CAS never answered (no aircraft free in time) | 72 | 78 |
| Extraction: accepted / delivered (3 runs) | 14 / 10 | 14 / 9 |
| Convoys formed / moved off together / ≥150 m / arrived together (3 runs) | 174 coincidental / – / 40 / 22 | 36 planned / 32 / 20 / 13 |
| Garrison soldiers per side (avg, Pampalona / Torsa) | 42 / 37 | 40 / 33 |
| AI cost per frame | 0.52 ms | 0.57 ms |
| Frame time (headless, avg / p95) | 4.75 / 7.27 ms | 4.68 / 7.33 ms |

Not solved / caveats:
- Leaving the base is still the worst phase for stuck events (vehicles squeezing past each other in the lane and gates).
- About 75 CAS requests per 3 runs go unanswered because no aircraft is free in time; squads are told so.
- Fewer convoys than before by design (only planned ones count); about one in three still breaks up, mostly because members' destinations change (commander re-tasking).
- Torsa held fewer flags on average in these runs (3.85 → 3.26, 3 seeds; its end tickets were not lower). Not confirmed as a regression at this sample size; the rules changed are identical for both sides.
- The convoy pennant and squad-waiting behaviour have no earlier baseline.

## Fifth pass: operational reliability, convoy cohesion, deadlocks

Measured first on the starting build (5 seeds × 10 min, then 5 more), with new evaluation metrics that read only
generic game state, so every build is measured the same way: convoy gaps, separations and rejoins, vehicle returns
and idle time, capture attempts followed to their outcome, free infantry, and each minute classified as fluid
(a flag changed hands), contested (both sides in a capture circle), operational deadlock (operations running, no
squad reached a target), attacks that reached targets without a contest, resource deadlock (a side with almost no
free infantry), or passive.

### Causes found

| Symptom | Cause found | Change |
|---|---|---|
| Convoys dissolve, no visible column | Members were re-sorted every second (leaders swapped, vehicles jostled); the journey's destination was the leader's own goal at every tick, so when it flickered (standoff points, re-tasking) followers "diverged" and left (66 departures per 5 runs); followers aimed at fixed slots behind the leader, not behind the vehicle ahead; any lag or stall removed a member for good; assembly slots ran back through the gate | Order fixed while forming up and frozen at departure (front-most first, nobody overtakes); the journey destination is the convoy's (refined only when the head's own goal moves within 250 m; a bigger change must last 8 s, then the convoy re-routes if most members share it, else the head drops out); followers keep an interval behind the vehicle ahead along the leader's track, sized by both hulls and speed; the leader slows for a gap and waits for a straggler, which is separated after 25 s and may rejoin within 75 s; forming up two ranks abreast outside the gate; badly damaged members may leave for repairs; convoy waits do not count as a blocked transport |
| Armour "busy" all the time, rarely returning | Commander-tasked vehicles were given a new firing position every 20 s (8 s in an assault) whether or not the old one worked; vehicles without an operation re-chose the flag to watch every tick; both made them drive constantly (mode flips transit↔overwatch↔hold ≈ 200 per 10 min) | A firing position is kept until the crew has seen nothing from it for 15 s (assault) / 60 s, or it is taking hits; the watched flag keeps a margin; a quiet own base is never watched (armour had been parking in the park aisle) |
| Squad objectives abandoned | Squads on their way to take a flag were turned into garrisons for quiet flags (31–35 per run) or recruited by operations elsewhere; squads toggled between reserve and initiative when an objective flickered open | Only a threatened flag pulls a committed squad off its attack; an operation does not recruit a squad closing on another objective (unless it is on the way); a squad in reserve stays at least 25 s |
| Operations stall for 80–150 s before failing | Nothing between "stalled" and "failed" | Mid-assault review after 40 s without progress: enough force → more fire and the nearest free squad joins; clearly outnumbered → pulled back early with the diagnosis |
| Hard to tell what a unit is doing | — | Vehicle assignment record (operation / carrying a squad / supporting a squad / radio request / repairs / going home / own initiative / idle), how long, why it changed; convoy position and phase; squad objective, distance, time on it and why it was assigned (`?debug`, aim at a unit) |

### Torsa's flags (Part 5)

Over 10 seeds the starting build held 3.75 flags for Torsa on average; the build before the previous pass held
4.19 (5 seeds). The previous pass's changes did cost Torsa about 0.4 flags. Per-seed spread is large (±1 flag), so
anything under ~0.4 on 5 seeds is noise. Rosters, crew rules and decision rules are unchanged and identical for
both sides.
| Transport trips blocked short of the drop point | After the changes above, trucks were repeatedly blocked at the same spots (one spot four times in a run): the 25 s jam mark expired and the next trip drove into the same trap | A blocked drop marks the spot for route planning for 2 min, for every vehicle (blocked drops 22 → 7 per 10 runs) |

### Results (10 seeds × 10 min, 100 v 100, starting build → this build, same seeds)

| Area | Metric | Before | After | Verdict |
|---|---|---|---|---|
| Convoys | formed / moved off together / travelled ≥150 m / arrived together | 129 / 126 / 70 / 41 | 113 / 111 / 59 / 47 | improved (arrival 59 % → 80 % of longer journeys) |
| | members leaving because their destination "diverged" | 126 | 40 | improved |
| | breakups of longer journeys | 29 | 12 | improved |
| | gap between consecutive members: avg / max; share 8–45 m | 42 m / 233 m; 68 % | 35 m / 211 m; 72 % | improved (max still large) |
| | separated members that rejoined | – (no rejoin) | 9 of 24 separated | new |
| Vehicles | returns ending parked at base, per run / avg time | 16.5 / 22 s | 20.9 / 22 s | improved |
| | returns interrupted, per run (mostly picked up a new squad) | 6.7 | 6.1 | unchanged |
| | crewed vehicles idle in the field with no task (avg) | 0.49 | 0.22 | improved |
| | vehicle goal jumps >60 m / flip-flops, per run | 438 / 46 | 314 / 31 | improved |
| | stationary vehicles in base lanes (avg) | 0.42 | 0.36 | unchanged |
| Squads | objective flips per run | 2.8 | 2.4 | inconclusive |
| | capture attempts per run / captured with the squad there | 90 / 21.6 | 87 / 23.9 | slightly better |
| | attempts reassigned within 20 s / before arriving | 15.9 / 19.8 | 14.0 / 19.0 | unchanged |
| | squads stalled short of their objective (% of 10 s samples) | 8.1 % | 11.6 % | worse |
| Objectives | flags held (Pampalona / Torsa) | 6.01 / 3.75 | 5.55 / 4.62 | Torsa recovered (all 10 seeds ≥ 4.26) |
| | captures per run (P / T) | 8.3 / 5.1 | 7.6 / 6.8 | |
| | free infantry (P / T) / garrison soldiers (P / T) | 23.7 / 10.7; 41.8 / 33.3 | 22.6 / 13.6; 40.3 / 32.2 | small shift to free infantry |
| Operations | planned / succeeded / failed / cancelled per run | 20.0 / 8.2 / 5.5 / 0.8 | 21.6 / 8.7 / 5.5 / 2.1 | unchanged; more early pull-backs |
| | mid-assault reviews / reinforced / pulled back early (10 runs) | – | 64 / 24 / 6 | new |
| | failure causes (10 runs) | underestimated 26, reinforced 12, held up 10, route 4, force 2 | underestimated 27, held up 13, reinforced 10, route 6, force 5 | unchanged |
| Deadlocks | minutes: fluid / contested / operational / reached-no-contest / resource / passive (of 100) | 54 / 11 / 16 / 2 / 3 / 4 | 49 / 9 / 12 / 14 / 6 / 0 | operational deadlock down; more minutes where attacks reach targets without a contest |
| Driving | stuck events per km | 1.84 | 1.92 | unchanged (noise) |
| Transport | trips / delivered | 204 / 176 (86 %) | 176 / 146 (83 %) | slightly worse / inconclusive |
| Support | fire missions / CAS / extraction carried out; MLRS missions | 163 / 136 / 29; 68 | 163 / 130 / 23; 64 | unchanged within noise (extraction slightly down) |
| Performance | AI ms per frame / frame avg / p95 (headless) | 0.70 / 5.77 / 8.80 ms | 0.69 / 5.84 / 8.90 ms | unchanged |

Not solved: the largest convoy gaps still reach ~200 m (a member held up at a junction); squads that reach a
flag but do not contest it (fighting from 100–180 m) are now the most common non-fluid minute; operations still
fail mostly from stale intelligence (defenders underestimated); transport delivery is a few points lower.

## Sixth pass: tactical layer (soldiers, squads, positions)

### What already existed (inspected before changing anything)

Perception with memory and knowledge levels (seen / own last sighting / reported / heard), per-soldier skill
(detection, reaction delay, accuracy), utility-scored actions with hysteresis (advance, engage, suppress, take
cover, bound, flank, ambush, regroup, retreat, investigate, board, heal, repair, screen armour), a cover field,
planned fighting positions for squads holding ground, squad postures (assault, bounding overwatch, flank,
regroup, mounted, hold), a leash that keeps squads under orders from chasing kills, line-of-fire checks before
firing, idle glances, and a straggler wait for leaders.

### Root causes found

| Symptom | Cause | Change |
|---|---|---|
| Defenders pacing back and forth (≈11 post changes per soldier-minute) | "At the objective" meant inside the flag's radius (~20 m) but planned posts reach 34 m: a defender at its post scored ADVANCE, walked in, counted as arrived, walked back out (patrol↔advance was 2/3 of all action flicker) | Inside the squad's planned area counts as at the objective |
| Posts reshuffled | The position plan was recomputed every 9 s with a seed that changed every 30 s, members assigned by index (soldiers crossed the position) | Plans stand until something meaningful changes (task / place, a sustained threat from another direction — at most every 20 s —, a post destroyed, squad size); members prefer posts near where they stand |
| Defenders wandering off | Posted soldiers left to investigate any noise within the 60 m leash; in a fight they did random 3 m sidesteps and drifted toward the enemy | Posted soldiers only investigate noises within 25 m (else they turn to watch); they fight from their post, shifting at most 10 m when the line of fire is blocked |
| Buildings never used | The cover field was built from props only; the planner forced every defender (except AT / spotter) inside the 16 m capture circle, while most villages' houses stand 20–35 m from the flag | Cover nodes behind every ground-floor window (facing out) and at building corners (728 + 580 nodes); in a flag defence three riflemen hold the circle and further ones may overwatch it from windows that look onto the flag |
| Squads strung out on the move (34 % of members > 50 m from the leader) | The leader sprinted to the goal regardless of the squad; members beyond 60 m stopped following the leader and headed for the goal on their own (two groups) | The leader walks while anyone trails by > 30 m; stragglers up to 220 m catch up with the leader |
| Squads stopping for every distant enemy | ENGAGE (0.55+) beat ADVANCE (0.38) for any visible enemy | On a task (attack / move / heading for a flag), an enemy beyond ~100–150 m (by temperament) is engaged on the move (marching fire); close or suppressing threats still stop them |
| Every soldier reacts the same | Only accuracy / reaction differed | A fixed temperament per soldier (leaders and skilled ones bolder) shifts going to ground, pressing on and breaking |
| Infantry in front of moving vehicles | Vehicles slowed for soldiers but soldiers ignored vehicles | Soldiers step off the path of a friendly vehicle heading at them, and look at it |

### Squad intent and explainability

Each squad has an explicit state (traveling, arriving, contesting, defending / moving to defend, holding,
securing, interrupted by contact, regrouping, waiting for stragglers, mounted, unable to reach its objective) and a
log of its last objective changes with the reason. The `?debug` explanation (aim at a soldier) shows the squad
state, operation, leader, members on foot and the furthest from the leader, the recent objective changes, the
soldier's post (window / building corner / cover / open, taken or how far), whether a visible enemy lies outside
the squad's task area (fighting from here, not chasing), and when it is stepping out of a vehicle's way.

### Convoy formation funnel (Part 6)

Every long departure (≥ 350 m) is now followed to "in a convoy" or a recorded reason it went alone. In 8-minute
runs about half the long departures ended in a convoy; the rest had no other vehicle of the side setting out within
20 s (the commonest), were going elsewhere, or were not eligible (artillery / SAM, holding, stuck). A vehicle
setting out just behind a moving convoy to the same place now falls in at its tail.

### Results

Controlled scenarios (same squad, same start, commanders paused; old build → this build). Defend a village flag
for 120 s: members inside a building / at cover / in the open, post changes after settling, actions reverted
within 4 s. Travel ~420 m: members > 50 m from the leader.

| Scenario | Before | After |
|---|---|---|
| Defend ECHO | 1 / 1 / 5; 98 post changes; 73 reverted | 1–4 / 0–3 / 2–4; 39–76; 15–43 (varies with contact) |
| Defend DELTA | 1 / 0 / 7; 115; 14 | 1 / 3 / 4; 13; 10 |
| Defend HOTEL | 0 / 1 / 7; 98; 35 | 2 / 3 / 3; 4; 3 |
| Travel to ALPHA | 29 % far from the leader, spread 14 m, 68 s | 0 %, 12 m, 79 s (the leader paces the squad) |

Full battles (10 seeds × 10 min, 100 v 100, previous build → this build, same seeds):

| Metric | Before | After | Verdict |
|---|---|---|---|
| Action changes per soldier-minute / reverted within 4 s | 6.1 / 43 % | 4.0 / 24 % | improved |
| Abrupt target switches per soldier-minute | 0.48 | 0.34 | improved |
| Defenders in a building / at cover / in the open | 4.7 / 22.5 / 72.9 % | 19.3 / 36.2 / 44.5 % | improved |
| Defenders crowded (< 2.5 m apart) | 6.4 % | 3.1 % | improved |
| Defender post changes per minute | 10.9 | 2.0 | improved |
| Travelling squads: spread / members > 50 m from the leader | 53 m / 34 % | 44 m / 20 % | improved |
| Squad spread 20 s after dismounting | 28.5 m | 25.1 m | slightly better |
| Friendly soldier in a moving vehicle's path | 0.90 % | 0.58 % | improved |
| Soldiers still > 15 s with nothing in sight (of soldier time) | 13.0 % (12.3 holding a post) | 28.0 % (26.4 holding a post) | defenders now stay at their posts; unexplained stillness ≈ 1 % in both |
| Line-of-fire checks blocked | 12.5 % | 12.6 % | unchanged |
| Squad objective flips per run | 2.2 | 1.6 | improved |
| Capture attempts: captured with the squad there / reassigned before arriving | 25.2 / 13.3 | 22.6 / 18.5 | worse / inconclusive |
| Minutes with a capture / operational deadlock (of 100) | 42 / 19 | 51 / 12 | improved |
| Flags held (Pampalona / Torsa) | 5.94 / 4.25 | 5.30 / 4.63 | |
| Operations succeeded / failed per run | 7.6 / 6.0 | 7.2 / 5.2 | unchanged |
| Convoys ≥150 m / arrived together | 60 / 48 | 55 / 33 | worse: more convoy vehicles destroyed on the way (14 vs 4) — not confirmed as caused by this pass |
| Stuck events per km | 1.84 | 1.81 | unchanged |
| Transport trips delivered; fire / CAS / extraction carried out | 180 of 211; 169 / 161 / 32 | 144 of 177; 155 / 128 / 18 | within the run-to-run spread of the *same* previous build (another 10-seed run of it gave 146 of 176; 163 / 130 / 23) |
| AI ms per frame / frame avg / p95 (headless) | 0.86 / 7.0 / 12.1 ms | 0.72 / 5.9 / 9.2 ms | cheaper |

Run-to-run spread is large for support and transport counts even on an identical build (non-deterministic AI time
budgets); differences of 20 % there are not meaningful on 10 seeds.

## Seventh pass: objective commitment, upper floors, dismount cohesion, convoy formation

A completion pass on four specific problems, each traced to its cause before changing anything. No new layer
of command: the commander still assigns tasks, the squad decides how to carry them out, soldiers act.

### 1. Squads that stop short of the capture circle

Measured first: of the attack attempts that reached a flag's area, about a quarter never entered the 16 m capture
radius; squads fought from outside it for 159 squad-minutes per 10 runs (one case 185 s) and "contested
deadlock" was the commonest stalled state.

Causes:
- the **support-by-fire squad** of an operation stayed at its firing position for the whole operation, even
  after the assault squad was already in the circle and needed the numbers to tip the capture;
- attack squads that met defenders near the flag **stayed in bounding overwatch** (each half waiting on the
  other) with nothing to end it; the "rush the last 75 m" rule only applied inside 75 m;
- attackers that did enter took cover or engage goals up to 24 m away and **walked back out of the circle**.

Changes (`squad-convoy.ts` `updateCapture`, `perception-utility.ts`, `commander.ts`):
- each attacking squad has an explicit capture state: approaching → (stalled near it) final assault or pinned →
  in the circle / capturing; and defending for its own flag. A squad stalled for 15 s within 160 m decides from
  its known picture: with at least as many on foot as known defenders it makes a 40 s final assault (marching fire
  into the circle from up to 170 m); outnumbered, it is *pinned*: it holds and its existing support requests carry
  on (no blind rush);
- once the assault is in the circle (operation in EXECUTE), the support-by-fire squad moves in too;
- soldiers of a squad that is in the circle / capturing / in a final assault keep their goals inside the radius
  (cover and engage goals are clamped to the circle edge);
- the state and its reason show in the squad's intent (`?debug`).

### 2. Upper floors

Soldiers could physically climb the stair ramps but nothing ever sent them up: the 2D infantry grid only knows the
ground floor and every building cover node was at a ground-floor window.

`src/ai/floors.ts` adds a lightweight extension instead of a new navigation system. For each building with an upper
level (a second storey, or the flat roof of a one-storey building) it keeps a 0.4 m grid of that level built from
the building's actual parts in its *current* damage state: cells a slab carries, minus walls, parapets, window
sills, the stairwell hole and the foot of the next flight up. The only connection is the first flight of stairs:

    ground grid → approach point inside, beside the stairs → foot → up the ramp → top → level grid → post

and the reverse on the way out. The agent walks every metre with ordinary movement and physics — no teleporting,
nothing passes through a slab. Posts (inside each upper window, or along a roof's parapet) join the cover field
with a floor flag and their storey height; the position planner rates them by their raised line of sight (+0.2
when supporting / defending) and allows a post upstairs above one downstairs. A soldier counts as at such a post
only once actually up there.

Robustness: a level is rebuilt lazily when its building's damage state changes (a damaged building keeps its
floors, so routes are re-cut around the new state; a ruined one has no level, its posts become invalid and squads
re-plan); stairs whose approach cannot be reached from a door on the ground grid (quayside buildings) are left out
at load; a route that makes no progress for 4 s re-plans from where the soldier stands, and after three tries (or
if the soldier never got onto the stairs) that building's upper level is avoided by that soldier for a minute while
the soldier holds its position. Load cost: one grid per building (84 levels, 524 posts on the default map), built once.

### 3. Squads scattering after leaving a vehicle

Measured: average maximum separation within 45 s of a drop 104 m; 237 members left more than 40 m from their
squad; in 95 of 333 drops the vehicle drove off through its own passengers.

Causes (traced drop by drop):
- **partial boarding** — a squad took any carrier with two free seats (a jeep for a squad of six) and the carrier
  left once 75 % of the *reserved* seats were filled, so most drops carried part of a squad while the rest walked;
  the riders then turned round and walked back to the leader left behind;
- carriers left the instant the last passenger was out, driving into soldiers still beside the hull;
- after the drop each soldier headed straight for its own wedge slot or task, with no common point.

Changes (`vehicle-orchestrator.ts`, `perception-utility.ts`):
- a squad (and its own transport coming back for it) only takes a carrier with room for all of it but one;
- a carrier waits for everyone who reserved a seat; it leaves short only once those missing are more than 60 m
  away or it has waited 20 s, and never past its existing timeout; when most of the squad nearby is still on foot
  at that point, the few aboard get out again and the squad walks together (no split ride);
- at the drop the squad gets a rally point beside the vehicle — on the side away from the threat, or toward its
  goal — and the vehicle stands for 3.5 s; members first get clear of the hull, then gather there until 70 % are
  within 12 m, for at most 12 s, then carry on with the squad's task;
- a member dropped further along than a distant leader waits for the leader (up to 40 s after the drop) instead
  of walking back.

### 4. Convoys

Measured: of the long departures, those that went alone were mostly "no other vehicle setting out within 20 s"
(173) or "others setting out were going elsewhere" (161). The second group included vehicles of the *same
operation* bound for firing positions 150–240 m apart, which the 150 m destination rule split.

Changes (`squad-convoy.ts`, hooks in `vehicle-orchestrator.ts`):
- journeys are compatible when the destinations are within 150 m (as before), *or* the vehicles share a task
  (the same operation, the same objective, or a trip home) with destinations within 240 m going the same way;
  being near each other is never enough;
- a partner on the same task that set out up to 45 s earlier and is still within 150 m of its start can still be
  paired; the convoy forms up where that vehicle is (bounded by the existing 40 s assembly limit, so no indefinite
  waits and nothing parks in the base lanes);
- at the end of the journey a follower bound for a nearby position of the same job branches off to it (counted as
  arrived); earlier, before the head is within 150 m of the destination, it stays in the column.

### Transport regression found and fixed during this pass

The first measurement after these changes showed squad transport trips down from 189 to 145 (10 seeds). Two
causes, both fixed:

- the boarding wait was a fixed 15 s while squads are picked up from up to 90 m (≈ 26 s on foot), so carriers
  timed out part-loaded and the new no-split rule then cancelled the ride. The wait now covers the furthest
  member's walk (15–45 s);
- the no-split rule counted squad members 90–100 m away that held no seat and were walking elsewhere, and it
  cancelled rides that carried the leader. It now counts only members holding a seat on that vehicle or already
  beside it, and a ride with the leader aboard goes (those on foot follow the leader to the same goal); only a ride
  of a few without the leader is cancelled.

After the fixes, trips are still about 11 % below the starting build (same seeds: 177 vs 199; delivered 141 vs 160).
The remaining difference is the deliberate one: a squad no longer squeezes part of itself into a carrier too small
for it.

### Results

Scenario tests (`tools/ai-tests.mjs`, 60 checks, plus browser scenarios):

| Scenario | Result |
|---|---|
| Soldier enters a building, climbs to an upper-floor post, comes back down and leaves (20 buildings: houses, apartments, shops, offices, HQs, garages, warehouses, hangars; both sides) | 20 / 20 up, 20 / 20 out; climbing takes 5–20 s, never above the level height (no clipping) |
| Same with a comrade standing on the stairs | 4 / 4 got up (squeezing past or after the comrade moved) |
| Building damaged while the soldier is upstairs / then ruined | level rebuilt and still usable (3 of 4; a flat roof that lost its roof slab is not); ruined: level gone, soldier on the ground |
| Squad stalled near a flag (unit) | approaching → final assault with the numbers / pinned when outnumbered → capturing inside the radius |
| Transported squad drops (unit) | rally point beside the vehicle toward the goal, or away from the threat; vehicle holds 3.5 s |
| Convoy journeys (unit) | same place / same job within 240 m pair; different jobs, opposite directions, 300 m apart do not |
| Browser: convoy forms and completes its journey | APC + truck formed at the gate, travelled 507 m together and arrived together |
| Browser: upper-floor post, one soldier per side | both reached the window post by the stairs (screenshots) |
| Browser: squad dropped by a truck | gathered beside it 7 s later (largest distance from the centroid 12 m) |

Full battles (10 seeds × 10 min, 100 v 100, starting build → this build, same seeds; the dismount and convoy rows
from a paired run of both builds on the same seeds):

| Metric | Before | After | Verdict |
|---|---|---|---|
| Defender time at upper-floor posts | 0.01 % | 12.8 % | confirmed (floor stats: 1,285 climbs, 72 abandoned routes, 2 soldiers stuck upstairs in 100 battle-minutes) |
| Defenders in a building / at cover / in the open | 15.9 / 37.8 / 46.3 % | 26.7 / 29.5 / 43.9 % | confirmed |
| Fighting near a flag with nobody inside the circle | 159 squad-min | 127–157 | inconclusive (varies with seeds) |
| Deadlock minutes (of 100) | 36 | 19–26 over three runs | improved |
| Captures (Pampalona / Torsa) | 83 / 65 | 85 / 72 | unchanged / slightly more |
| Flags held (Pampalona / Torsa) | 5.81 / 4.12 | 5.51 / 4.42 | slightly more even (no faction-specific change) |
| After a drop: largest separation, all members / riders only | 120 / 44 m | 83 / 35 m | confirmed |
| Riders regrouped within 15 m | 98 % in 2.9 s | 99 % in 2.3 s | unchanged (riders were rarely the problem; split rides were) |
| Members left > 40 m from their squad after a drop | 275 | 158 | confirmed |
| Drops with the vehicle moving into its passengers | 64 | 44 | confirmed |
| Drops with the whole squad aboard | 34 % | 42 % | improved |
| Squad transport trips / delivered | 199 / 160 | 177 / 141 | worse by ~11 % (see above) |
| Long departures that went in a convoy | 363 | 365–414 | inconclusive |
| Convoys departed / ≥150 m together / arrived together | 97 / 59 / 44 | 108–115 / 55–58 / 36–39 | departures up; arrivals together not improved (head vehicles re-targeting a nearby point end journeys early — an older behaviour, not changed here) |
| Late partners paired / same-job pairs / rejoined / joined en route | 0 / 0 / 4 / 9 | 3–13 / 6 / 7–9 / 15–25 | new formations happen, but few |
| CAS / fire missions / extractions / MLRS missions | 145 / 159 / 31 / 63 | 132–144 / 150–162 / 32–35 / 55–63 | within run-to-run spread |
| Stuck events per km | 1.78 | 1.57–2.05 | within spread |
| Actions reverted within 4 s | 24 % | 28–30 % | slightly worse (soldiers re-deciding around upper posts and the circle clamp); not yet traced |
| AI ms per frame / frame avg / p95 (headless) | 0.81 / 6.3 / 10.5 ms | 0.74–0.77 / 5.7–5.9 / 8.4–9.4 ms | not worse |
| Browser e2e (mobile viewport): checks / AI ms | 16 pass / 3.5 ms | 16 pass / 3.1 ms | not worse |

Limitations: only the first upper level is used (no routes to a third storey or onto a roof above it); window
glass renders opaque, so a soldier at an intact upper window is hard to see from outside; harbour buildings whose
stairs the ground grid cannot reach are left out (5 on the default map); the dismount metric also counts squads
getting out of static weapons (searchlights, HMG turrets).

## Milestone 0: uniform brain, purpose gate, 5.2 km² island, crews, air

### Stage 1 — one brain everywhere, the four-question purpose gate

> **Superseded:** calm soldiers far from the player now think less often (`calm.ts`, first part).
- **No cognitive LOD.** Perception and tactics no longer depend on the camera (the old "abstract" tier cut cover
  seeking to 30 % and turned bounding into plain advancing far from the camera, so what a player watched was
  more hesitant than the battle elsewhere). Tactics run in ten round-robin buckets (~166 ms per soldier), the AI
  spatial grid uses 50 m cells. Visual LOD stays in the renderer: skeleton refresh every frame within 60 m,
  25 Hz to 200 m, 10 Hz beyond, fog-distance culling; soldiers were already GPU-instanced and frustum-culled.
- **`src/ai/purpose-gate.ts`** — `evaluatePurposeGate(ctx, candidate, out)`, zero allocation, asks *why /
  necessary / beneficial / what gain* for: a soldier stopping a move (1.5–2 s commitment, broken only by acute
  danger — a blast close by, point-blank fire; committed attackers answer distant fire on the move and stop only
  for real cover), a squad being re-tasked (locked inside the 180 m ring of the flag it is taking unless below
  25 % strength or retreating — used by the commander's operations, garrisons, reserves and the free squads'
  own objective changes), and a final assault.
- **Squad threat memory**: defenders seen in the last 6 s, a remembered peak that fades one per 10 s, and the
  commander's estimate × 0.8 as a floor — the count no longer drops to 0–2 the moment defenders duck. A squad
  with too few for a rush but enough to work forward (≥ 3, at least half the believed defenders) does
  **suppress-and-bound**: the covering fire team smokes the line and suppresses, the other bounds to closer cover.
- **Spacing**: persistent lateral corridors (−12…+12 m, 2–4 m stagger; ±1.8 m double file on streets), 3.5 m
  separation, and moves that would cross a firing squadmate's muzzle line step round behind it.

### Stage 2 — the 2280 m map

> **Superseded:** the main island is 8 km² now, in a sea of 5.4 km a side, with PAPA in the north.
Layout positions spread ×1.7 east–west and ×1.25 north–south (the mainland moved 200 m north); every site,
building, street, road width and base stays 1:1. **MIKE**: a multi-storey town around a hall whose roof holds the
flag; capture volume roof −1.5…+4 m while the hall stands, ground level once it is rubble; attackers route up the
stairs, defenders take rooftop posts, air assaults fast-rope onto the roof (`src/world/flag-volume.js`).
**NOVEMBER**: an island 350 m offshore (docks, village, airstrip, helipad); navigation labels landmasses at load
(`mainland`, `island_november`) and refuses cross-water ground paths instantly; ground operations, vehicles,
garrisons and free squads stay on their landmass, the commander goes there by air with an LZ within 90 m. Offshore flags rank first in the air planner and are
judged against the base bar (nothing else can ever take them).
**OSCAR**: a ruined central outpost (breached bunkers, broken walls, craters).
`EnvironmentState` (`src/systems/environment-state.js`): seven times of day, five weathers, blended
transitions, optional day cycle (`?daycycle=N`), `visibilityRangeMeters` capping AI sight (aircraft too, radars
excepted), lit windows, flag beacons, brighter tracers at night.

### Stage 3 — crews and driving
`src/ai/vehicle-crew.js` crew blackboard: HOLD_STABLE (steady platform for a tank-gun / ATGM shot),
ANGLE_FRONT, HULL_DOWN_REVERSE (armour backs off while the gun cycles), SMOKE_AND_EXTRACT (heavy AT hit). Carriers
unload 60–100 m short of AT positions our side has seen. Driving: curvature lookahead over three corners, slow on
bridges and town streets, whisker-triggered reversing / three-point turns. Convoys: third and later vehicles keep
an elastic interval (damped gap control blended with the head's speed); two-vehicle behaviour unchanged.

### Stage 4 — air, fire support, AA
Radar-lock / missile warnings: flares plus a notch turn and a dive for masking. Gunships: 25 m transit, 15 m hide,
70 m pop-up, low fly-bys over contested flags, shallow-dive rocket passes on the lead point, a gimballed 30 mm.
Strike jets: 20–30° dives (CCIP bombs), lead + gravity drop for rockets / cannon, progressive take-off rotation.
Boresight air-to-air IR lock needs a 30° cone. Air insertions: no take-off until the manifest is aboard (or 12 s
after the first boarded); LZ marked (smoke by day, red flares at night / in fog); a hot LZ waves off once to a
secondary LZ inside the 180 m ring; at touchdown the squad gets a direct assault vector and an immediate capture
decision; no air assaults within 650 m of the enemy base (its SAMs). MLRS: 22 m warheads, extra structural damage,
craters, 85 m friendly buffer; batteries displace forward when the front is out of range (on the larger map they
otherwise never fired). AA aim (`src/ai/aa-aim.js`): lagged lead, walk-on dispersion, acquisition delay, limited
shoulder slew — weapon stats unchanged.

### Verification (headless, 100 v 100, 10-minute battles)
| Check | Result |
|---|---|
| Camera parity | No AI code reads the camera. Same seed, camera parked at three places: action sums 92 372 / 93 237 / 93 083, within the spread of two identical runs (93 083 vs 94 918). Interruptions of advances 1.07–1.09× near vs far when the camera follows attackers (seeds 1–2) |
| Frame budget (headless desktop) | simulation step median 7.3–7.6 ms, p95 12.4–13.8 ms; AI 0.8–1.1 ms |
| Assault entry | 29–58 % of capture attempts reaching 180 m enter the volume (seed-dependent); suppress-and-bound used 0–5 times per battle |
| Air insertions | touchdown 151–153 m from the flag, squads reached 9 m and captured (2 of 3 seeds); 1 Mi-8 lost after a wave-off |
| MIKE / NOVEMBER | rooftop: only soldiers on the roof count (3 of 3 on roof, 0 of 3 below); after collapse ground counts; NOVEMBER unreachable on foot (path refused, separate landmass) |
| Environment | all 7 times × 5 weathers cycled live; visibility 191–900 m |
| Convoys of 3+ | 3–7 formed, 4–10 departed, 2–8 arrived together per battle |
| Crews / air / fire | hold-stable 14–62, hull-down 5–50, angle-front 19–78, smoke-and-extract 0–2, notches 23–51, fly-bys 19–64, craters 7–12 |
| Tests | 60 unit, smoke, transport (fixture records from placement), occupants, 16/16 e2e (mobile viewport) |

NOVEMBER air assault (seed 4, natural battle): opened at 19 s, touchdown 46 m from the flag at 115 s, squad entered
the circle and captured it at ~125 s.

Limitations: the island is only attacked by Torsa (Pampalona's roster has no transport helicopter); craters reshape the walking terrain and the rendered mesh but not
the vehicle physics heightfield; frame times were measured headless, not on a Galaxy S25.

## Milestone 1: playtest fixes and the Torsa expansion

**Playtest fixes.** Native resolution (device pixel ratio up to 2×, the governor never sheds below 1×), MSAA on the
medium tier, clear-weather fog starting ≥ 460 m. `EnvironmentState` runs a live day (~18 min) and Markov weather
(menu: LIVE, or pin a value). Window and flag-beacon lights were lifted by the ground height twice; beacons now sit
on the pole top and follow MIKE's pole down when its building falls. Every ground hull has recessed headlight
housings, lenses and beam cones on its interpolated transform (on at dusk / night / storm / fog). Driving: damped,
slew-limited steering, speed-scaled turn braking; the convoy head eases off continuously as the tail lags. Flight:
PD attitude loops on smoothed setpoints (coordinated turns, stall guard, earlier ridge pull-up) for jets, an
acceleration-limited velocity loop and smoothed altitude hold for helicopters. `REBOARD_TRANSPORT` is a purpose-gate
candidate (next objective > 250 m, not pinned, intact carrier with room within 120 m, drivable route). The commander
tasks batteries on its own against observed garrisons and armour clusters (confidence ≥ 0.55, no friendlies
within 85 m); battery cooldowns are shorter; the op threshold allows two or three concurrent pushes; consolidation
and recovery are faster; soldiers without an objective respawn at the frontline flag.

**Torsa vehicles.** Nineteen procedural models built from blueprint references (`src/entities/models/torsa-expansion.js`,
on the shared kit: side / top profiles, lofted fuselages, mirrored parts, rigged turrets, launchers, erectors, rotors
and gear). Roles reuse the AI archetypes: Kurganets-25 IFV, AT-CST KamAZ-44108 (Kornet ATGM mount), CST KamAZ-63501
8×8 (Kord HMG), OST armoured 6×6 (no weapon, armoured cargo box, 24 crate loads), UAZ-469 jeep, Tigr-M (APC
profile), BRDM-2 (amphibious recon, lasing), IMR-2 combat engineer (repairs vehicles within 16 m while halted),
BM-21 Grad and BM-30 Smerch (MLRS), Iskander-type MZKT TEL (strategic missile), 96L6E radar (SAM sensor profile),
Mi-17 gunship (rocket pods, ATGM rails, door gun, cabin seats), Mi-2 recon and Mi-26 heavy transport helicopters,
Yak-130 light attack, Il-112V light transport, Su-27 and MiG-31 fighters. The BMP-2 is the amphibious IFV.

**Glazed cabs, cockpits and interiors.** Trucks and cars are built on a cab kit (`models/cabs.js`, `models/trucks.js`):
hollow cabs with real window openings and transparent glass, hinged doors carrying their own panes, and an interior
fitted to the def's seats (seats, dashboard with dials and console, steering column, pedals, gear lever, door cards,
roof liner). Cab families: KamAZ Mustang (transport, CST, AT-CST, Pantsir), MZKT-7930 (96L6E, Uragan, Iskander),
Ural-4320 bonnet cab (Grad), MAZ-543 twin cabs (Smerch), armoured cabs (OST, Tigr, IMR-2M), UAZ-469 soft top.
Aircraft (`models/cockpits.js`) have their fuselage opened under a transparent canopy (`cutFuselage`) with ejection
seats, MFD panels, HUD and consoles (jets) or two-pilot flight decks (helicopters, Il-112V). The interior, door
panes and crew show from outside within 35 m (glazing within 70 m); the wheel / stick are animated controls.

**Aircraft, operable parts, effects.** Aircraft are built on `models/aerokit.js` (airfoil wings / fins / blades,
canopy frames that follow the glass, hollow skins with window holes, rotor heads, propellers, cockpit tubs with K-36
seats, flight decks, furnished cabins) in `models/aircraft-models.js`. Jet canopies hinge open; helicopter cabins have
sliding doors; truck tailgates, OST rear doors and cab doors open. Doors open by themselves while people board and when
a vehicle stands empty; the player toggles them with **G** (and the hatch over their seat with **H**). Troop beds
(benches, kit, rifle rack under a hollow tilt), the OST's stocked shelves and helicopter / Il-112 cabins are drawn
with the interior. Thin detail parts are pushed a few millimetres off the surface they sit on when merged (no
z-fighting). Rockets (`systems/rocket-fx.js`): noise-shaded smoke puffs that expand, rise, drift with the wind and
thin out over 7–14 s, motor flames along the flight path, launch backblast, a glow light. Headlights: volumetric
shafts (shader) plus a pool of spot lights on the nearest lit vehicles.

**Light transport aircraft (Il-112V).** Archetype `TRANSPORT_PLANE`; driven by `ctlTransportPlane` with no scripted
routes — the jobs come from the same sources as other vehicles:
- *Paratroop lift*: the commander's deep-insertion branch books it when no helicopter is free, the target is
  offshore or > 1 km away (`planeMethod`: air-land if a usable strip lies within 450 m of the objective and no
  contacts, otherwise paradrop). A parked UAZ within 250 m is loaded as cargo for paradrops.
- *Run-in*: a point 900 m short of the drop zone on the line from where the aircraft is (clamped to the map), then
  along it at 190 m (troops) / 140 m (supplies); the vehicle goes first on a chute (held while over roofs), then the
  jumpers every 0.35 s.
- *Air-landed lift*: lands on the strip (own runway or a neutral strip whose nearest flag we hold), taxis to the
  middle, unloads, takes off again.
- *Supply airdrop*: idle, it claims ammunition requests that are > 650 m away and unanswered for 20 s; a pallet
  falls on a chute and resupplies soldiers within 12 m for 240 s.
- *Return*: home runway (or a long friendly strip when home is far), traffic pattern — downwind leg 560 m abeam on
  the side with room, base turn by proportional centreline intercept, final on a damped localizer, 3.5° glide to a
  touchdown zone, staged flare, wings held level near the ground; go-around when off the centreline or high close
  in. Roll-out on the brakes, taxi along the centreline to abeam the stand (pivoting on the gear to turn round),
  then to the stand.
Flight model: `fl.assisted` (stick = bank and flight-path angle, coordinated turns, lift balances weight, speed from
thrust, drag and climb), engaged above 4 m and kept to 0.5 m on landing.

Limitations: AI route planning does not use the amphibious hulls' swimming (they float and swim when driven in);
the radar operates under the SAM sensor profile (no counter-battery logic); an airdropped vehicle is left for
whoever claims it (it is not auto-crewed by the jumpers) and is recovered to its pad after 240 s unused;
Pampalona has no counterparts yet by design.

## Rendering: full view distance, vehicle models

- **View distance.** The far plane covers the whole island (2.4 / 3.0 / 3.4 km by tier). Detailed chunks still
  stream to `chunkDist` (480 / 600 / 680 m). Beyond that, `ChunkManager._buildFar()` draws the whole map as one
  low-poly terrain grid (2 m lower) and one batch of building boxes and tree pyramids. A per-chunk visibility
  texture discards far terrain under high-LOD chunks and far objects under any shown chunk, so the two never
  overlap. The far layer costs about two draw calls.
- **Vehicles at full quality at any range.** No impostors and no distance-based detail drops: interiors, glass,
  wheels, gear, rotors and small parts stay on wherever the vehicle is; emplacements are no longer culled at
  300 m. Every vehicle within the shadow range (180 m) casts shadows.
- **Projectiles at true size.** Tracers, shells, rockets and smoke shrink with distance like everything else; only
  a floor of one to a few pixels (larger for bigger rockets) keeps distant fire from vanishing. Shells leave a
  tracer streak, and the tracer pool holds 384 streaks so distant fire is not dropped.
- **Gun-artillery shells** (`RocketFX.shell`): a small glowing dot that cools to a faint ember within a couple of
  seconds, trailing dense smoke from the muzzle that thins to a wispy line the wind carries off.
- **Rockets and missiles fly as light** (`RocketFX.body`). Instead of a modelled body: a glowing rod with a soft
  glow streak (seen up close) and a four-point star flare at the nozzle that keeps a fixed on-screen size (seen far
  away), at the head of the smoke trail. Everything scales with the weapon's `size` (S-8 small, TBM large).
  Artillery rockets dim after burnout. Distant smoke puffs keep a minimum of about 7 px (thinner as they grow).
- **Frame rate and heat, not draw calls.** Frames are capped near 60 FPS (faster screens draw every other refresh),
  the outer shadow cascades redraw every second / third frame, and the dynamic-resolution governor still sheds
  pixels when frames run long. The e2e draw-call figure is a sanity bound only.
- **Armour** (`src/entities/models/armour.js`). Built from a small kit (track run, skirts, ERA grids, guns,
  smoke banks, cupolas). Model-supplied doors (`model.doors`, ground coords) replace the generic rear doors.
- **Doors.** A door whose geometry extends −z from a front hinge opens outward with `open = -side * θ`.
  Tailgates and ramps rotate about x with negative angles.
- **Aircraft checks.** Interior parts are tagged `userData.interior`. The `m2/aircheck` and `floatcheck`
  scripts flag parts that float free of the hull or poke through the skin (ray casts from interior vertices).
- **Iskander TEL launch sequence** (`src/entities/tel-launch.js`, weapons with `vls`). A fire order sets the impact
  point from the aim and queues a missile. The truck halts (it cannot drive while the erector is up), the erector
  rises to vertical (5.5 s), and each missile is cold-launched straight up with a white puff. Then its booster
  ignites: a flash that lights the area, a white cloud billowing around the launcher base, and debris. It climbs
  vertically, pitches over onto a ballistic arc that lands on the impact point, and the flame drops to a small
  glow after burnout. The second missile follows 4 s later; the erector holds 3 s, then lowers. The missiles are
  separate meshes on the erector (`rounds`) and leave one by one.

## Base rework: four connected parts (src/world/base.js)

Both sides get the same base (point-symmetric). Base frame: u inland, v along the coast; the base is 308 m deep
(coast u −72 to the inland wall at u 236) and 720 m long. A ring road at u 58 joins the four parts.

- **PT1 ground forces (inland).** North row along the inner road (u 86): HQ, supply zone (resupply point, crates,
  fuel), supply-truck garages, armoured-transport garages. Diamond of four barracks around a courtyard (infantry
  spawn points inside, on the ground floors). Radio mast and operations building. Transport garages flanked by
  two SAMs. Assembly area (two rows of marked slots facing the gates). Tank garages. Three gates in the inland
  wall and one in each side wall, each with a guard booth, floodlight and HMG pair. Missile-truck reload zone
  (canister racks under a gantry) and missile-truck garage.
- **PT2 fixed-wing airfield (+v).** Five hangars (strike/light attack, light transport, three fighters) on a paved
  apron with a yellow-lined taxiway and three links to the runway. Radio mast and SAMs, the tower (ATC), three
  barracks. Aircraft supply depots and a fuel farm across the runway.
- **PT3 helicopters and artillery (middle).** Helicopter hangars behind typed pads (heavy lift, gunship, attack ×2,
  transport). Recon hangar and pad, heliport ATC, barracks, radar building with radome and the radar vehicle's
  stand. At the runway end, seaward: MLRS / artillery garage, HQ, SAMs.
- **PT4 harbour (−v end).** Three slips cut into the coast with concrete launch ramps (carved in the terrain
  flatten), gantry cranes on the quays between them, harbour building, HQ, three SAMs, a reserve universal helipad,
  container yard and reserve universal garage.

**Vehicles.** Garages are drive-in multi-bay buildings (`bays` type). Navigation blocks only their walls for
vehicles (`b.drive`), so vehicles park in and drive out of the bays. Every bay and assembly slot is a park slot
for returning vehicles. Ground vehicles go to their category's garage (tanks, armoured, transport, supply,
artillery, missile), then the assembly area, then the reserve garage. Helicopters go on their type's pad. Jets
stand inside their own hangar (u 37), nose to the doors.

**Infantry** spawn inside the barracks; crews spawn at the assembly area and pilots at the airside apron. Base SAM
emplacements share the old two-site fire rate.

**Interiors and light.** Military buildings (`military: true`) get deterministic interiors (`furnishMil`) that
keep clear of stairs, partitions and doors:
- vehicle bays: workbench, tool board, hoist, tyres, drums and floor lines;
- hangars: high-bay lights, workbenches, racks, work stands, tow tractor, crew office;
- HQ: operations room with map table, wall map and screens, radio rack, desk rows and a lounge;
- barracks: bunks, lockers, tables, weapon rack;
- control towers: consoles all round the cab;
- warehouses: racking and a forklift.

Light fixtures are a `LAMP` part kind, drawn emissive (vertex colour + 1, decoded in the building material). Each
fixture is also an `interior` light. By day the light pool lights the room the camera is in; at night every
fixture glows.


## Jets: hangars, taxi, sorties, landing

- **Taxi out** (`flyJet`, grounded branch, vehicle-pilot.js). One departure slot per team (`g._depart`). The jet
  rolls out of the hangar, joins the taxiway (`TAXIWAY_LAT` 27 m off the runway centreline), follows a waypoint
  queue (`a.depart`), holds short for nearby traffic and for anything landing, backtracks to the nearer threshold,
  pivots in place onto the centreline and takes the full length. Sharp corners pivot in place instead of swinging
  wide. The slot is freed once the jet is above 15 m.
- **Flight.** Every AI-flown aircraft uses the assisted autopilot (`stepAssisted`, aircraft.js) with combat limits
  for fighters and attack jets (bank 1.22, path 0.55) and gentler ones for transports.
- **Sorties** (vehicle-orchestrator.ts). After `SORTIE_S` (210 s) or below 40% health a jet returns. The circuit is
  flown at 1.5× stall speed with airbrakes; the base leg follows a carrot 380 m ahead on the extended centreline;
  final is captured only when nearly aligned (< 50 m off, < 0.35 rad); the glide slope adapts (`a.glideK`) and aims
  70 m past the threshold. Roll-out braking is 8 m/s². An occupied runway or a high approach means a go-around.
- **Taxi in.** `ctlLanding` builds a queue back along the taxiway to the hangar (`taxiQ`); on arrival the jet is
  turned to face out (`towTo`), re-armed and refuelled, and waits 40 s before the next sortie.

## Aircraft lights (vehicle-visual.js, atmosphere.js)

- **Position lights** on every aircraft, placed from the hull geometry: red on the port (+x) tip, green on the
  starboard tip, white on the tail. **Anti-collision beacons** (red, fin top and belly) flash once a second and
  **strobes** (white, just behind the tips) double-flash. They burn while the aircraft is crewed, by day and night.
  Three small unlit meshes per aircraft; the flashing is a visibility toggle in `Vehicle.updateVisual`. At night
  the atmosphere adds a coloured glow sprite to each lit one, visible out to 2.6 km.
- **Lamps that throw light** (`addAirLamps`, sharing the headlight machinery): a belly searchlight on every
  helicopter, aimed well down ahead; paired landing lights under the transport plane's nose; a nose taxi light on
  jets. They come on at night when crewed and low (helicopters below 220 m, transport 320 m, jets 60 m) and can take
  one of the dynamic spot lights, with a longer reach (70–170 m).

## Frame rate and heat

- **Physics step.** `World.step()` in the rapier JS wrapper re-scans every collider and body handle after each
  step (to map objects created inside the step). With ~27k static colliders that was ~2.7 ms of JS↔WASM calls per
  step, while the simulation itself took ~0.01 ms. `PhysicsSystem.step` now calls the pipeline directly
  (create/remove keep the maps current themselves): 2.7 → 0.1 ms per step.
- **Parked vehicles sleep.** Suspension impulses kept every empty vehicle awake. An empty vehicle with all wheels
  down that has been still for a second is put to sleep; a driver boarding, a hit or a collision wakes it.
- **Frame caps.** Play is capped at ~72 FPS (from earlier); menus and the pause screen at ~32 FPS.
- **Resolution governor.** With the frame cap the average frame time cannot fall far below 16.7 ms, so the old
  "recover below 15.2 ms" rule never fired and resolution stayed shed for good. It now recovers after three steady
  windows (~6 s) under 17.6 ms, and sheds above 19.5 ms.
- Measured headless (menu battle, 81 vehicles, 200 soldiers): simulation 4.95 → 1.77 ms per frame.

## Round 6: deliberation, air ops, convoys, vehicles, lights, effects

### Five questions for every decision (src/ai/deliberation.ts)
Every decision maker proposes its options with a utility and walks them best first; the first option whose five
answers all hold is taken:
1. **Why** — a grounded reason (an order, a known threat, a need).
2. **Necessary** — not redundant, not already covered, not breaking a commitment.
3. **Benefit** — what it gains for the actor and its teammates against the risk.
4. **Outcome** — a concrete result (ground, a hit, a ride, a safer squad).
5. **Resources** — ammunition, seats, troops, a free vehicle, health.
6. **Fallback** — when one fails, the next option goes through 1–5 again; when none holds, the actor keeps its
   default.

Answers are confidences checked against thresholds that vary with temperament (bold soldiers accept more risk),
stress, and a slow per-actor mood, so two soldiers in the same spot do not decide in lockstep.

Where it applies:
- **Soldiers.** Every action change: engage, suppress, take cover, advance, bound, flank, retreat, resupply, board,
  investigate, ambush, regroup, heal, repair, screen. Examples of what fails a gate:
  - engaging out of the weapon's range;
  - suppressing when two or more squadmates already are;
  - several soldiers investigating the same noise;
  - running for ammo at point blank;
  - stopping a committed assault for distant fire.
- **Squads.**
  - Objective choice: odds against the believed defenders, other squads already going, and the squad's strength
    and ammunition. A spent squad only goes to friendly ground.
  - Final assault, then suppress-and-bound, then hold and call for support.
  - Fire mission, then CAS (danger close and asset availability via `supportOn`).
  - Extraction by air, then by ground transport, then a withdrawal on foot.
- **Commander.**
  - Operations: capture, assault, pressure or strike, with routine cover, cooldowns, value and troops available.
    Pressure is a real fallback when an assault lacks troops.
  - Air assaults: deep or offshore flags.
  - Which squads join an operation, and which reinforce a threatened flag.
- **Vehicle crews.** A crew claiming an extraction, fire mission, CAS or logistics job checks the LZ's heat, its own
  health and ammunition, and its seats. A declined job goes back on the net for someone better placed.
- **Debug overlay.** `?debug` shows the soldier's last trace (`engage✗benefit → cover✓`), the squad's, the
  commander's, and a per-domain summary.

### Air operations
- Air assaults no longer need a squad next to the pad: the helicopter flies to a free squad in the field, lands,
  boards it and inserts it. Late in the match everyone is forward.
- Helicopters climb out vertically before transitioning to forward flight. The heavy-lift helicopter is parked
  along the coast, clear of its hangar; it used to fly into the hangar.
- Extraction range for helicopters is 1.8 km.
- Jets may land at a forward airstrip at a flag we hold when it saves a long flight or the jet is hurt (gated). They
  rearm there and take off from it.
- Landing pattern: an earlier base turn and a wider final capture. Landed jets clear the runway at up to 11 m/s.
- The departure slot is first come, first served. A holder that has not moved for 20 s gives it up.

### Convoys
- A long trip (> 650 m) may stop over at a friendly flag on the way (gated, organic).
- At the end of a leg the column halts while members do their jobs. If several members' next tasks point the same
  far way, it forms up and travels the next leg together; otherwise it breaks up.

### Squad and vehicle
- A transport stays bonded to its squad after the drop, also for free squads. It shadows the squad about 110 m
  behind and comes back to pick it up when the next goal is far (within 900 m).
- The bond ends only if the squad is out of reach for 8 minutes.

### IL-112V
- The rear ramp is a hinged door under the upswept tail. The hold floor and the old ramp plates no longer stick out.
- **Boarding.** Troops board at the ramp foot. A light vehicle drives along a vehicle route to the ramp, climbs it
  and rides visibly in the hold.
- **Paradrop.** The ramp opens, the vehicle rolls out under its chute, and jumpers leave off the ramp end one by
  one.
- **Air-landed.** The vehicle drives down the ramp, then the troops follow.

### Seats and doors
- Seated crew and passengers are fixed to the vehicle: they tilt with it and face the seat's way. Troop benches face
  across the compartment; the head turns to look.
- Carriers (APCs, IFVs, trucks, the transport plane, the heavy helicopter) load through the rear troop door. It
  opens first; soldiers walk to it and get in or out one after another.

### Lights
- **Searchlights.** Operated searchlights (BRAVO) use the volumetric beam, a lens glow and a real spot light. They
  switch on at night when alerted or on a sweep cycle, and are doused for 12 s when hit.
- **Flashlights.** Bots keep light discipline: lights on while searching or moving, off in a fight. A lit light
  reveals its bearer. The player toggles with **L** (a real spot light).

### Combat
- Infantry engage helicopters close overhead: rifles within 150 m and below 90 m altitude, launchers on slow ones
  within 260 m.
- Tracers are thinner.

### Driving
- Stopping-distance braking.
- Slowing for banks, ditches and drops.
- Predicted positions of other traffic.
- Soldiers in a moving vehicle's path step aside.
- Measured collisions: about 0.25–0.4 per km of AI driving, down from 0.5–1.0.

### Effects
- **Contextual explosions:** building, vehicle, water and ground (dirt, vegetation, hard). Ballistic missiles and
  the heaviest rockets get a fireball column, shock ring, debris curtain and smoke cap.
- **Fires** (src/systems/fires.js): blasts can set grass, buildings and vehicles alight, wrecks burn, and missile
  strikes leave several fires. Each fire has an orange glow at night.
- **Vehicle dust:** a scattered, wind-carried cloud tinted by the ground.

## Round 7: explosions, tempo, walking, IL-112V loading, helicopter guns and lights

### Explosions (src/systems/explosions.js)
Explosions run in three stages. Each stage is shaped by where the round came from (its flight direction), where it
went off, and what it hit. The smoke and fire are RocketFX's volumetric puffs: noise-shaded quads with lit tops and
shaded undersides.

1. **Impact.** A flash lights the area. Sparks fly, and the surface throws out ejecta in a cone. The cone is skewed
   away from the incoming direction:
   - earth and clods;
   - grit and chips off hard ground;
   - masonry and splinters off walls, rolling dust;
   - metal and black smoke off vehicles;
   - a spray column and mist off water, with no fireball.
2. **Explosion.**
   - A white-hot core and deep orange flame puffs, swallowed within a fraction of a second by near-black smoke lit
     from inside.
   - Burning debris arcs out on ballistic paths, each leaving a streak of dark smoke.
3. **Plume.** A smoke column keeps welling up for 8–25 s (45 s for missiles), rises, drifts with the wind and fades
   slowly.

Every blast varies its fireball size, smoke darkness, number and reach of streaks, and plume length. Ballistic
missiles and the heaviest warheads add a fireball column, a ground shock ring and a smoke cap.

Smoke trails now use the same dark tone. Ballistic missiles keep their flame and thick trail for the whole flight.
MLRS rockets keep a faint wisp after burnout.

### Combat tempo
- Compared over five seeds against the pre-deliberation build.
- The commander's gate had made it more cautious under urgency. Urgency now raises its boldness instead, an operation
  at the bar goes ahead, and squads accept even odds.
- Kills per minute are back at or above the old build: 11.5, 8.1 and 13.1, versus 9.8, 6.9 and 13.7. Captures per
  10 minutes are 17–20 versus 16.

### Walking
- When a soldier's goal moved (a formation slot following the leader), the agent stopped dead until the new path came
  back.
- It now keeps walking the old route, or straight at the goal when the line is clear.
- Stop-and-go dropped from about 5–6 to about 1 per soldier-minute.

### IL-112V
- **Gear.** The main gear sits behind the centre of mass, so the aircraft no longer rocks back on its tail.
- **Fuselage.** Side skin closes the slot below the floor line of the cut-open hold and flight deck.
- **Loading sequence.**
  1. The aircraft taxis to the head of the runway, squares up on the centreline, lowers the ramp and calls the stick.
  2. One of the stick walks to the light vehicle (the squad's own, or an idle one nearby) and drives it on the vehicle
     network to behind the ramp. The load crew guides it up the last few metres, because the airframe's collider
     would block it. The driver then takes a cabin seat.
  3. The ramp closes and the aircraft takes off from where it stands.
- Nobody climbs into a vehicle that is still moving.
- Departure queue entries lapse when an aircraft stops asking.

### Helicopters
- **Cannons.** The co-pilot's gun falls back to the pilot when no co-pilot is aboard. This covers the Ka-52's 30 mm
  and the Pampalona gunship's chin gun, now a 30 mm. The Mi-17 gets cannon pods.
- **Searchlights.** The searchlight hangs on a gimbal aimed by the operator (co-pilot, else pilot). It follows where a
  player looks or a bot's target; otherwise it sweeps slowly ahead and below.
- **Light switch.** L switches a vehicle's lights for the player.
- **Flashlights.** Flashlights use the same volumetric beam as the vehicle lights.

## Round 8: air traffic control, runway discipline, stuck bots, launchers, convoys

### Air traffic (ai/air-traffic.js)
- Each side's tower owns its runway. One aircraft holds it at a time: the cleared lander until it has slowed and left
  the strip, the cleared departure until it is 30 m up.
- **Landing order.** Emergencies first (below 35 % health: a mayday call, everyone else holds). Then airborne traffic
  coming home outranks routine departures; time aloft and troops or cargo aboard raise the priority.
- **Departure order.** Mission aircraft (a drop, a strike) before patrols; an aircraft already on the strip goes first.
  Others are told their number and hold short.
- **Radio calls.** Requests, clearances, "number N", position reports every ~75 s ("1.2 km NW of base, 160 m, on
  patrol"), vacating the runway and taxiing to parking, new taskings, critical condition. The log shows in the HUD
  air-net panel for a player flying, or with `?debug`.
- The tower only works its own field: an aircraft on a forward airstrip is on its own.

### IL-112V on the runway
- Cause of the "spinning / blocking": the IL-112V loaded on the centreline at the head of the runway while nothing
  else knew it was there. A Yak-130 backtracking to the threshold drove nose-to-nose into it; when the IL-112V was
  cleared it shoved the braked jet down the strip (−6 m/s² of drag), overran at 30 m/s and crashed.
- Now the tower clears the IL-112V onto the runway before it taxis to the loading point, and it keeps the runway while
  loading ("runway closed, all traffic hold") until it rolls.
- Taxiing aircraft never drive into an aircraft standing on the strip ahead, and no take-off roll starts with an
  aircraft on the runway ahead. A roll that finds one ahead below flying speed is rejected on the brakes.
- A loading job cancelled at the loading point now taxis the aircraft back to its stand instead of leaving it parked
  on the runway.
- Probe (2 seeds, 900 s): 0 spin events, 0 collisions on the runway, the IL-112V takes off, drops and returns.

### Stuck at the spawn
- **Vehicles.** Long routes whose corridor failed inside the region graph are retried without it; the tank garages'
  vehicles no longer drive into the base wall. Stuck events per km: 1.26 → 0.3–0.55 (most of what remains are parked
  radars with stale drive targets, not stalls).
- **Garage bays.** Wide doors were carved open ±4 m in the infantry nav grid. That cut through the front ends of the
  walls between bays, so paths ran from bay to bay through a wall. Wide openings are now carved only within their
  jambs.
- **Barracks.** The barracks square was opened up and moved off the side-gate road.
- **Parked vehicles.** Infantry pathing ignored parked vehicles. Parked hulls (plus 0.4 m) are now obstacles for
  infantry paths as well, so bots walk round parked aircraft and launchers rather than into them.
- **Patrol.** A patrol whose objective is across the water patrols where it is, instead of standing at the shore
  with no route.
- Infantry stuck events in 10 minutes: 112 → 33–51; the garage and heliport clusters are gone.

### Rocket launchers
- In the firing position a launcher checks its launch path (three rays over 90 m at the launch elevation). If it is
  blocked for more than 1.2 s it moves 25–60 m to a clear spot, keeps its fire mission, and resumes firing there.

### Explosions
- Smoke from big blasts lingers with the calibre: up to 4× as long (6× for the largest), and the plume puffs are
  larger.

### Convoys
- A column may now be up to 9 vehicles (was 6).
- Two long trips (over 700 m) on nearly the same heading, ending within ~450 m of each other, count as one journey;
  vehicles branch off near the end.
- Probe (900 s): columns of 7–8 now appear; 94 departures joined a convoy (was 70).

## Round 9: IL-112V rebuilt, drive-on loading, walked boarding, situational dismounts

### IL-112V model (aircraft-models.js)
- **Cross-section.** The section is boxier (squareness 2.8). The hold floor sits 0.3 m above the belly, so the hold
  walls stand upright. The floor used to sit at the very bottom of the section, which squeezed the wall lining in
  to ±0.5 m: those were the grey "partitions" in the aisle.
- **Flight deck.** The deck floor and seats are lower and the nose is taller, so the pilots' heads sit under the
  roof.
- **Tail and ramp.** The tail sweeps up over a 3.6 m ramp. Where the belly rises above the floor line, the hold's
  skin leaves the underside open (`openBottom`), and the bulkhead that used to close the rear of the hold is gone.
- **Exterior.** Smooth lofted main-gear sponsons and a wing-to-body fairing replace the box slabs, and the floating
  dark panel is gone.
- **Shading.** Smooth normals on the skins (`smoothNormals`), and colour variation per panel instead of per triangle
  (`scheme.panels`), so the hull no longer looks faceted.

### Hollow hull and deck surfaces
- **Compound collider.** `def.colliders` builds the hull from boxes: belly under the floor, walls, roof, flight deck
  and tail. The first box carries the mass with the inertia of the old full cuboid, so the aircraft flies and rolls
  as before; the hold and the opening under the tail stay clear.
- **Deck surfaces.** Parked with the ramp fully down, the ramp and the hold floor become sloped and flat decks.
  `terrain.height()` samples them, so wheels and soldiers climb them (`VehicleSystem._updateDecks`, `v.rampDown`).

### Self-taxi and line-up
- **Taxi and pivot.** The transport taxis down the taxiway onto the runway toward the threshold. It then pivots in
  place on brakes and a trickle of power until it faces down the runway, creeps forward onto the loading spot
  (34 m from the threshold) and stops (`a.lineUp`). The tow snap is gone.
- **Waypoint skipping fixed.** After a waypoint is reached, the next one is handed to the pilot straight away.
  Before, the pilot kept steering for the old point, reported it reached again, and the next point was skipped.

### Vehicle drives aboard
1. The vehicle lines up on the aircraft's centreline behind the ramp.
2. It pure-pursues a point ahead on the centreline, up the ramp on its own wheels and along the hold floor. The
   airframe is excluded from its obstacle avoidance.
3. It stops on its spot, where it is lashed down where it stands (`v.stow`). The driver walks to a cabin seat.
- Probe: the vehicle drove aboard on its own (drive-aboard 1, winch fallback 0).

### Walking in and out (vehicle.js `accessRoute`, soldier.js `_walkPath`)
- Rear-door carriers and the ramp aircraft are boarded on foot, along a route: through the door or up the ramp, down
  the aisle to the row, into the seat. Soldiers are posed standing and walking while they do it.
- Getting out reverses the route to the spot where the soldier steps off.

### Exit hang fixed
- **Cause.** The vehicles' clock (`ctx.time`) was never set, so the door queue grew by 0.35 s with every exit and
  boarding, without limit. A soldier getting out waited that long, standing at seat height in mid-air.
- **Fix.** The clock is now kept current every frame.
- The player never waits at the door.
- AI riders queued for a dismount stay seated until their turn.

### Situational dismounts (`Vehicle.dismount`)
- **Calm.** One after another through the troop door or down the ramp, at a walk, into a file behind the vehicle
  (0.55–0.75 s apart).
- **Urgent.** Contact close by, the vehicle hit in the last 6 s, below half health, or burning: the door opens fast,
  everyone is out 0.14 s apart at a run and fans out wide to both sides.
- The vehicle waits until the last rider is clear before it moves off.
- Probe (340 s): 43 calm and 3 urgent dismounts; no queued exit left stuck.

### Crew chief and jump lights
- **Air-net calls** (heard by anyone flying or riding in an aircraft):
  - ramp coming down, vehicle first then the stick;
  - vehicle driven aboard, chocked and chained;
  - stick of N aboard, ramp closing;
  - red light on the run-in: stand up, hook up;
  - green light: go, go, go;
  - stick clear, returning to base.
- **Jump lights.** Red and green lamps on both walls by the ramp follow the drop.
- **Wording fixes.** A loading transport asks for a "troop lift" departure (it used to say "patrol"), and only an
  aircraft aloft for more than 4 minutes calls itself low on fuel (they all did).

### Round 9b: boarding up the ramp on foot, roll call before departure
- **Walking on the ramp and floor.**
  - The hold floor is walkable whenever the aircraft stands still. The ramp is walkable once it is down.
  - Soldiers stand on these surfaces when they are within a step of their feet (`groundAt`), so a soldier steps on
    from the ramp's lip, never from under the belly.
  - The push-out that keeps soldiers out of vehicle hulls leaves the open corridor alone: up the ramp and along the
    hold.
- **Player.**
  - The ramp comes down as he walks up to the rear of a parked friendly transport.
  - He walks up it into the hold. The walls hold him in, and he slides along them. He can leave only down the ramp.
  - Inside, E takes the nearest free seat. From outside, only the flight deck can be entered ("BOARD UP THE RAMP").
  - On getting out of a parked transport, he stands up into the aisle and walks out himself.
- **Bots.** They walk up on their own feet: behind the lip, the top of the ramp, the aisle at their row, then in front
  of the seat, where they sit (`agent.walkTo`, no path planning).
  - The stick waits beside the ramp while its vehicle drives up (vehicle first). The seat reservations are kept alive
    while they wait.
  - A walker that makes no headway for 4 s moves on to the next point.
  - Traffic dodging is off while walking aboard.
- **Departure wait.** The wait for stragglers counts from when the vehicle is in the hold. Before, the plane left
  straight after the vehicle was stowed, without the stick.
- **Roll call** (`rollCall`, transport aircraft and helicopters with troops aboard):
  1. The pilot asks: "everyone aboard? Sound off when you are strapped in."
  2. Each rider answers once he is in his seat. Anyone still walking or climbing in is waited for ("hold on, still
     one coming aboard").
  3. The squad leader reports the count.
  4. The pilot acknowledges, and only then rolls or lifts.
  - A pause of about 6 s.
  - Under fire it is skipped: "everyone in? Go, go, go!"

## Milestone 2: senses, frontline, situational capture

All new state lives in typed arrays allocated once; the hot loops allocate nothing.

### Stage 1: sensory backbone (src/ai/intel.ts, perception-utility.ts)

- **Concealment.** `concealment(stance, speed, foliage, urban, signature, thermal, light, out)` gives the range
  fraction at which a soldier can be picked out: prone, still, in foliage or among buildings shrinks it to as low
  as 0.16; a lit target or thermal sight restores it. Perception skips candidates beyond `range × fraction`
  before any LoS ray is spent (`concealedSkips`).
- **Observations.** `ObservationBoard` (64 records per side) merges sightings of the same category within 35 m into
  one record: distinct enemy ids (estimated count), distinct observers (confidence), blended position and
  velocity. One radio report per record per 20 s; the other observers stay quiet (`reportsSuppressed`).
- **Exit prediction.** A target that broke contact 0.3–6 s ago and was moving is followed along its velocity
  (stopping at nav-blocked cells), so soldiers aim and search where it went, not where it was.
- **Urban caution.** `UrbanField` (10 m cells of building density, recently cleared cells discounted to 20 %)
  feeds Q3/Q5 of the deliberation gate: ADVANCE is worth less and needs more health in dense, uncleared streets;
  BOUND, FLANK and SUPPRESS are worth more.
- **Threat scoring.** Target selection weighs lethality against what I am × whether it aims at me × distance ×
  my vulnerability (an RPG gunner aiming at an IFV beats a nearer rifleman).
- **Vehicle reaction.** Crews weigh an aimed AT weapon ×1.5, turn the frontal arc to it, pop smoke when locked
  (25 s cooldown, `smokeOnLock`), and confirmed AT / armour observations become per-team A* danger circles
  (70 / 90 m, +4 cost per cell) for vehicle routes.

### Stage 2: frontline grid (src/ai/frontline.ts)

- 100 m cells over the whole island, rebuilt every 1.5 s. Each side's emitters (HQ 8 × health, owned flags 3,
  soldiers 0.3 × ammunition, crewed combat vehicles 1–2, fresh observations) diffuse separately for 16 passes:
  fast along roads, slowly through forest and steep ground, never across water (landmass labels). The field is
  the balance `(T − P) / (T + P)`; cells neither side reaches stay neutral.
- Zones per side: SECURE_REAR, CONTESTED_FRONTLINE (boundary, or both present), REAR_AREA_BREACH (enemy observed
  in our secure rear), ENCIRCLED_POCKET (ours on the HQ's landmass with no path to the HQ except across
  enemy-held ground; neutral no-man's-land does not cut a supply line; NOVEMBER garrisons are never pockets).
- Marching Squares over the iso-0 line into a fixed 2048-segment buffer, flagged active clash / quiet / pocket
  outline. The minimap shades each side's ground (Torsa rgba(255,122,26,0.12), Pampalona rgba(20,184,166,0.12))
  and draws solid / dashed / pulsing-red lines.
- Commander: `assess()` reports contested / breach / pocket counts; `sealBreach()` answers a breach with one
  local squad, and escalates to a QRF of up to three squads only when the breach is strong (≥ 6), includes a
  vehicle, or a rear flag is already being taken (the anti-overreaction guardrail: a lone infiltrator does not
  pull a company off the line).

### Stage 3: two-phase capture (src/systems/capture-rate.js, capture.js)

- NEUTRALIZING strips the owner's control to neutral; SECURING builds the attacker's from neutral.
- `R_cap = force (0.75 lone rifleman … 1.45 combined arms) + context (+0.40 pocket, −0.45 deep rear) +
  assets while neutralizing (−0.10 per emplacement / supply source, cap −0.30; +0.10 none)`, clamped 0.35–2.50.
- Both sides present: CONTESTED pause below 3:1 combat power; at 3:1 or more the stronger side OVERRUNS at 0.35×.
- The phase and multiplier show in the HUD capture label and in `capture.capStats`.

### Measured (seed 1)

- 180 s headless match: AI median 1.20 ms/frame (p95 2.3), frontline rebuild ≤ 2.5 ms every 1.5 s; contested
  cells up to 13 per side with 5–13 live contour segments; 1 689 sightings merged into 50 records (152 duplicate
  reports suppressed); 247 concealment skips, 521 exit predictions.
- Scripted scenarios: deep-rear raid neutralizes at 0.47× and triggers a 3-squad QRF; a cut-off garrison forms an
  8-cell pocket and falls at 1.38×; 2:1 at a flag pauses (CONTESTED); 4:1 OVERRUNS at 0.35× and captures in 22 s.
- Pampalona vehicles unchanged (SCOUT CAR, BATTLE TANK, GUNSHIP).

## Milestone 3: supply economy, roles, morale and emergent infantry tactics

No behaviour scripts: every decision below is a set of options walked through the Q1–Q6 gate
(src/ai/deliberation.ts). The pure inputs to those answers live in src/ai/logistics.ts, src/ai/roles.ts and
src/ai/emergent.ts, which are unit-tested. The runtimes are src/systems/logistics.js and src/systems/field-ops.js.

### Stage 1: finite supply (src/ai/logistics.ts, src/systems/logistics.js)

- **Stock.** HQ supply aprons (the PT parts) are unlimited. Field locations hold crate-equivalents set by tier and
  footprint: outposts 120–180, depots / harbours 100–140, towns 60–90, villages 30–50, engineer checkpoints 15–25.
  Below 35 % a location publishes `LOGISTICS_RESUPPLY_NEEDED` (radio type 8). Its priority rises with emptiness and
  proximity to contested frontline cells.
- **Supply zones.** Every location has two marked bays aligned with its road: Bay 1 for vehicle resupply, Bay 2
  for truck load / offload. They carry painted outlines, bollards and pallets, with up to eight staged crates.
- **Crates.** Each crate holds 10 charges and is used within 4 m (AI RESUPPLY action, or the player's interact
  key). A charge rearms the soldier and patches minor wounds.
  - Dropped crates fly a 0.4–0.7 s arc, then lock in place as typed-array entries in one instanced mesh, with no
    rigid body.
  - An empty crate collapses and despawns.
  - The old infinite resupply (flag caches, ammo bearers, the truck aura) is gone.
- **Trucks.**
  - OST: 40 crates, unarmed.
    - Claims location signals through Q1–Q6, loads at an HQ Bay 2 and offloads at the location's Bay 2.
    - Routes with a frontline penalty on its path search (contested +12, breach +18, pocket +6 per cell).
    - Always takes at least one escort (Tigr-M, BTR, BMP, BRDM); more with route risk and urgency, up to three.
  - CST (Kord) and AT-CST (Kornet): 20 crates each. They answer squad ammunition requests: at the rendezvous, the
    supplier tosses a 10-use crate off the tailgate.
  - All three have a rear `supplier` seat (a new seat role) and troop benches.
- **Vehicle resupply.**
  - Every mobile vehicle has finite, caliber-labelled stowage per weapon, plus fuel (empty means the engine
    stalls) and internal repair kits.
  - Below 25 % primary ordnance or fuel, the crew weighs a resupply run: Bay 1 of the nearest owned zone with
    stock, or beside a halted CST / AT-CST.
  - There the commander or gunner holds the hatch open (or the crewman leans out beside the hull). Three objects
    are thrown 0.35 s apart: a caliber-scaled ammo box with a stencilled label (one cached CanvasTexture per
    caliber), a fuel box and a repair kit.
  - They are caught and stowed in one seating, then the vehicle is fully restocked.

### Stage 2: roles, engineering triad, special forces, squad classes (src/ai/roles.ts)

- **Twelve roles**, each with a distinct silhouette: Soldier, Vehicle Operator, Medic, Sapper, Combat Engineer,
  Combat Mechanic, Scout, Shock Trooper, Breacher, Marksman, Special Forces, Mortar Team (gunner and bearer).
  - Kit is drawn in the same instanced batch: each vertex carries a skin bit set and each instance a skin index.
    The shader collapses other roles' kit and tints uniform cloth per skin, so draw calls stay at 4.
  - Role weapons: SVD, RPK-16, Saiga-12, a suppressed carbine (quieter noise), a PDW.
  - Inspect them all with `tools/soldiers.html?roles`.
- **Capability gates.**
  - Only medics (and SF) heal.
  - Sappers lay logged minefields, raise MG nests and sandbags, and patch wheeled vehicles only, up to 60 %.
  - Engineer groups (3–6) build three-stage trenches, forward barracks (a reinforcement spawn) and checkpoints
    (booth, barrier, HMG post and a two-bay zone).
  - Mechanics do full repairs.
  - MG nests come from a pool of four existing neutral HMG emplacements per side, held at the HQ.
- **Minefields.** Friendly minefields add route cost for that side's vehicles and infantry. Enemy mines are hidden
  until a POW intel harvest reveals them.
- **Special forces.** Spetkrill and TSB Omega Group (Torsa), Alpha Force and Viper Team-8 (Pampalona) are held
  out of routine tasking at the HQ. They launch only on special operations worth ≥ 65 %: destruction raids on
  observed high-value assets (TEL, radar, rocket artillery, SAM, howitzer) or POW rescue. One team per target.
- **Squad classes.** Nine: light, motorized, mechanized, armored, armored cavalry, airborne, airmobile, marine,
  alpine. Recomputed only when the squad's key changes (members alive, vehicle, airborne staging, elevation band,
  water).

### Stage 3: morale, casualties, prisoners (src/ai/emergent.ts, src/systems/field-ops.js)

- **Morale.** Squad-anchored, 0–1: STEADY ≥ 0.55, SHAKEN ≥ 0.25, PANIC below.
  - Drained by losses, artillery, flanking fire, unanswered armour, low helicopters, encirclement and heavy
    suppression.
  - Restored by the leader, cover and medics, but only once losses stop.
  - Panic is a 4–8 s survival reaction (smoke, then hard cover), after which morale is reset to at least 0.30
    with 15 s of immunity, so there is no loop.
- **Downed and buddy drag.** Small-arms wounds can leave a soldier down, bleeding out over 40 s. Squadmates
  weigh a drag (exposure, the crossing through fire, smoke, cover distance) and pull him behind cover. A medic
  revives him.
- **Surrender and POWs.**
  - A soldier surrenders when Q1–Q6 hold: broken morale, no escape, hopeless odds (3:1 in a pocket, wounded and
    cornered, or bailed from a doomed vehicle) and an enemy close enough to take him.
  - Prisoners are not targeted. They are escorted to the captors' nearest uncontested flag, checkpoint or HQ.
  - Delivery triggers a field-intel harvest: the prisoner's side's mines, fortifications and mortar teams near
    the capture point become verified observations.
  - Morale shifts +0.15 for captors near the capture, −0.12 for the losing side. Prisoners taken in a capture
    volume count for the captors.

### Stage 4: CQB, baiting, garrisons, rearguards

- **CQB.** From building density, storeys, ruins and wall clearance, a squad switches to stacked entry pairs
  (1.4 m spacing), breachers and shock troopers lead, and frag prep goes into rooms with a known enemy.
- **Baiting**, all emergent:
  - Tier 1: a frontal push against an enemy holding an angle loses Q3, so element A suppresses and element B
    flanks.
  - Tier 2: a scout vehicle that cannot penetrate the armour it sees lures it onto friendly AT teams or mines.
  - Tier 3: a predicted QRF due before the capture completes, in the open, sends the squad to a silent ambush
    perimeter 38 m out; it springs the ambush, then takes the flag.
- **Garrisons.**
  - Fortification masks keep friendly artillery and mortars off our own trenches, crates and occupied buildings.
  - Scorched earth: a garrison overrun 3:1 demolishes its crates and structures.
  - Post-capture rearguards are chosen from five variables (exposure, garrison ETA, burden, retreat memory,
    visibility): blitz, rooftop overwatch, improvised garrison, empty-flag ambush, armour overwatch split, or
    sabotage.

### Measured (seed 1)

- **Natural 240 s match.**
  - AI 1.60 ms/frame median (p95 3.0). The pre-Milestone-3 build measures 1.50 on the same machine; field ops
    and logistics are ≤ 0.1 ms p95.
  - The opening is mostly manoeuvre (4 deaths).
  - Engineers built a forward barracks, a checkpoint with an HMG post and supply zone, and a trench through all
    three stages; sappers logged 20 mines across 5 minefields.
  - Squads reclassified 14 times; 11 post-capture rearguard decisions; OST runs claimed with escorts; one
    vehicle was rearmed by throws.
- **Scripted scenarios.**
  - A T-90 at 10 % stock ran Q1–Q6, drove to GOLF Bay 1 and was rearmed by a 125MM box, fuel box and kit thrown
    to the hatch.
  - Squads out of ammunition used zone crates; a CST tailgate drop followed a radio request.
  - A cut-off rifleman surrendered at 9:1 and was escorted and delivered with an intel harvest.
  - Drags and medic revives occurred.
  - Viper Team-8 launched a destruction raid on the observed Iskander TEL.
  - A squad left BRAVO uncaptured against a QRF due in 8 s, sprang the ambush on 8 enemies and then took the
    flag.
- **Pampalona vehicles** are unchanged (SCOUT CAR, BATTLE TANK, GUNSHIP).

## Milestone 4: roles, intel, bonds, medicine, battalions, operations, checkpoints, aviation

Nothing in M4 is a script: every new behaviour is an option walked through the Q1–Q6 gate (src/ai/deliberation.ts)
from what the actors actually know. New pure modules (unit-tested): `battalion.ts`, `operations.ts`, `checkpoint.ts`,
`social.ts`, `nets.ts`, plus additions to `roles.ts`, `intel.ts` and `emergent.ts`. New runtimes: `field-duty.js`,
`social.js`, `medical.js`, `special-ops.js`, `checkpoints.js`, `logistic-ops.js`, `signals.js`, `vehicle-signals.js`.
Probe: `npm run build && node tools/m4-report.mjs [seconds] [simseed]` (scripted scenarios with `M4_SCEN`).

### Stage 1: 13 roles, 24 profiles, sniper, ZSA-T Linza (roles.ts, vehicle-defs.js, trucks.js)

- **Profiles.** 24 sub-role profiles with callsign prefixes (`Pvt.`/`Cpl.`, `VeOp, SO.`, `Mech, Air.`, `SF, Rcn.`,
  `Snp.`, …) and kit bit sets; Mortar Team crews keep profile 0 and read `Mtr.`. Vehicle operators are split by the
  vehicle family they are mustered for (crew / SO / pilot / logistics / recon / medical) and prefer that family when
  seats are filled (`profileAffinity`). The naval mechanic is an MM2 stub (never mustered).
- **Sniper (13th role).** Ghillie skin, SV-98, visibility × 0.4 (`ROLE_CONCEAL`) and 1.55× sight (`ROLE_OPTICS`);
  scouts, marksmen and SF get their own factors. Snipers weigh overwatch posts every few seconds (upper-floor windows,
  roof parapets, ridge samples around the squad's area) on height, distance band, concealment and known exposure
  (`overwatchScore`), offered as a field duty.
- **Skins.** 17 skins in the same instanced batch (still 4 draw calls): sniper, a second SF team, mortar bearer,
  aircrew flight helmet, ambulance crew.
- **Linza.** Armoured 4×4 MRAP ambulance modelled after the reference photos (faceted bonnet, two-piece windscreen,
  snorkel, medical module with red-cross discs, rear door and ladder, mast); new MEDEVAC archetype; driver
  (`VeOp, M.`) and medic attendant; four litters; Torsa fields two.
- **Field duties** (`Action.DUTY`): a provider offers a soldier a duty with its Q1–Q5 answers; his own brain weighs it
  against everything else, so no duty overrides a firefight by script.
- **Strategic reserves.** 20 permadeath reservists per side (indices 200–239), in rear staging off the map until the
  commander's importance reaches 80 % (base exposed after holding ground, down to two objectives against five, or a
  decisive window); then they deploy at the HQ, usually coalesce into an emergency battalion, and are never replaced.

### Stage 2: epistemic intel, observation-gated reputation, bonds (intel.ts, social.ts, social.js)

- **ReconIntelReport.** 16 Float32 words × 128 per side: reporter, time, position, uncertainty (4–45 m), confidence
  with per-kind decay, the six answers (strength, composition bits, posture, heading, threat, vulnerability), identity
  only when optics resolve it, corroboration count and flags (muzzle flash, tracer, glint, deception). Filed by scouts,
  snipers, marksmen and SF recon; a second observer corroborates instead of opening another report.
- **Attribution.** When an ally is hit or killed, squadmates within 150 m are checked: a direct sighting (0.85–1.0), a
  flash inside the 15° incoming cone (0.45–0.75, can blame the wrong man in the same window), a recon relay
  (0.70–0.90); smoke cuts it. Below 0.3 nothing is attributed — the squad keeps only a danger direction.
- **Reputation and Nemesis.** Per squad, 8 enemies: +28 ally kill, +45 battle-buddy kill, +35 vehicle kill, +12
  sustained pinning, all × confidence; −0.35/s after 45 s out of sight. At 75 the enemy is the squad's Nemesis: fired on
  first when really in sight (no tracking through walls), and the squad weighs a fire mission with a red smoke mark,
  white smoke across its lane, or marksman / AT overwatch on its last known position.
- **Bonds.** 12 squadmate slots × (affinity, trust, gratitude, shared exposure) per soldier, 500 soldiers. Shared fire,
  covering fire, drags, CPR and treatment build them; running away and near misses strain them. Tiers emerge
  (stranger, comrade, battle buddy, sworn brothers, strained): steadiness under fire near a friend, battle buddies
  moved into the same fire team (strained pairs split), sworn brothers refuse to surrender or play dead beside each
  other, and a close friend's death — seen, or found later (450-slot corpse registry) — brings vengeance (bold, killer
  known, 18–25 s) or grief (10–15 s).

### Stage 3: two-tier medicine, CPR, playing dead, MEDEVAC, POWs (emergent.ts, medical.js, field-ops.js)

> **Superseded:** healing limits and bleeding times went with the anatomy system (GAME.md 8.25).

- Tier 1 (a medic in the field) caps at 45 %; Tier 2 (a medic at an ambulance or Medical Tent, or an SF medic) at
  90 %. Light wounds heal only up to the wound ceiling; a casualty on the ground does not heal by himself; a
  tourniquet stabilises a downed man for three minutes.
- Bleeding out leads to a 12 s cardiac arrest; CPR (8 s at his side) is offered through Q1–Q6, bonds weighing the risk.
- Playing dead under an enemy sweep (never next to a sworn brother); enemies ignore a "body" until they walk up to it.
- Linza MEDEVAC shuttle: Q1–Q6 runs to clusters of casualties (lives vs corridor danger, time left), litter loading
  (bleeding stops), delivery to the nearest Medical Tent or HQ hospital bay at 90 %.
- POWs: stripped (weapons, ammunition, protection), escorted at 0.55×, `PowIdentityDossier` at delivery with a 30 %
  (veteran) / 45 % (SF) chance of deception (false recon reports), Q1–Q6 breakouts near friendly gunfire, SF rescue at
  0.65×.

### Stage 4: battalions and operations (battalion.ts, operations.ts, commander.ts, special-ops.js, logistic-ops.js)

- **Battalions.** 16 slots (4 active per side). Four-factor affinity (space / corridor 0.35, intent 0.30, combined-arms
  synergy 0.20, trust 0.15) held ≥ 0.62 for 12 s, or squads drafted together at an assembly, form one; the commander
  is the senior surviving squad leader. Doctrine (MOT-RIF, HVY-ARM, MCN-RCN, AIR-ASLT, ARTY-AD, TAC-AIR, LOG-ENG,
  SPEC-OPS) is recomputed from live composition. Squads in the 140 m bubble weigh joining; squads cut off > 350 m behind
  enemy ground for 30 s splinter; below 25 % a battalion amalgamates or dissolves. Telemetry (strength, cohesion,
  supply, armour readiness) files routine resupply / repair requests.
- **Standard operations.** Ten types (capture, siege, assault, flanking, surprise attack, defense, pressure, weaken,
  blockade, rescue) mapped from the commander's methods and the situation. Eleven phase percentages driven by ground
  truth: Planning (force found), Assembling (fraction physically staged; 95 %, or 80 % when urgent), Locating (distance
  to the line of departure and recon confidence ≥ 0.55), Fight Planning (sub-positions + preparatory rounds actually
  landed + recon; a JOINT partner holds it at 95 %), Executing (control / attrition), Consolidating (survivors in cover,
  no enemy close; resupply and MEDEVAC requested), Contemplating (Q1–Q6 exploitation into a weak neighbour without going
  home, or Finishing), and the fallbacks Retreating (combat power < 0.45, 40 % casualty shock, supply < 20 %: bounding
  withdrawal behind white smoke), Extracting (encircled: green smoke, extraction request) and Replanning (ambushed on
  the main axis → the flank axis leads; a stalled assault pivots to a blockade). Players enrol by standing in the
  assembly area for 2 s or closing within 120 m of the force. A safety deadline per operation remains as a backstop.
- **Special operations.** Eight types (POW rescue, capture, siege, squad assassination, destruction, raids, vehicle
  capture, advanced ambush) from observed targets, ≥ 65 % importance, SF only; eleven condition-driven phases and four
  fallbacks (go loud with a red-smoke CAS mark, evasion & hide at 3:1, emergency extraction under green smoke, abort &
  scatter past 60 % losses). Far targets can be reached by helicopter insertion.
- **Logistic operations.** The nine logistic types are read from what trucks, ambulances, engineers, mechanics and
  escorts are doing; routine duty while the corridor's danger memory stays ≤ 4, operational mission (theater slot,
  armoured escort / air cover / smoke / engineer support) beyond it or when ambushed.

### Stage 5: terrain-adaptive checkpoints (checkpoint.ts, checkpoints.js)

- Eleven functions, five continuous traits each; the pairing utility (exposure hazard, depth spread) rules out
  contradictory pairs without a ban list, except in a collapsing pocket. Functions follow measured need and depth.
- 16 radial probes (12–34 m) stop at cliffs > 32°, deep water, road lanes and obstacles: an organic polygon. Major
  structures stand on earth / timber / sandbag plinths down to the lowest corner − 0.6 m. 31-asset catalogue; one draw
  call per checkpoint. Two per side are established in the rear at the start (medical centres, POW camps); engineers
  build more. Medical Tents serve Tier-2 care and MEDEVAC deliveries, POW camps take prisoners.
- Destructible by heavy blasts; when its defenders are gone the attackers weigh `LOOT_CHECKPOINT` (rearm, intel
  dossiers → recon reports), then repurpose it on their side of the front or demolish it.

### Stage 6: aviation and diegetic communication

- **Il-212.** Twin underwing PD-8 turbofan pods replace the turboprops; faster cruise and climb; 16 paratroops + one
  UAZ / Tigr whose `cargoManifestLink` books the stick's driver and gunner into it after the drop.
- **Six insertion modes** chosen through Q1–Q6 (slope, danger memory, obstacles, air defence, rooftop nodes): full
  landing, quick landing (3.5 s on the skids), low hover jump (3 m, 0.35 s stagger), fast-rope (13 m), rooftop drop
  (2 m over a flat roof of 3+ storeys, `floors.ts` rooftop nodes) and parachute.
- NOE flight at 16 m when enemy air defence is known along the route; MAYDAY below 25 % hull (autorotation to a flat
  clearing toward friendly lines, CSAR beacon, extraction request, a squad sent to secure the site, the crew lying
  low); helicopter convoys (staggered 80–120 m) with attack-helicopter escorts; aerial hover resupply (10 m AGL, 15 m off
  the road); rotor-off idle standby; forward-airfield refits; aviation-mechanic pre-flight checks; take-offs batched
  4–6 s apart.
- **Diegetic nets.** Air net and ground vehicle net carry typed packets (MAYDAY, RECON, SEAD, MEDEVAC, SMOKE_MARK,
  RESUPPLY_REQ, ESCORT_REQ, CSAR) heard as squelch. No voice lines; the HUD air-net text panel is quarantined to
  `?debug` (MM1 radio UI). White / green / red smoke, leader hand signals on posture changes, low- vs high-ready
  carries, 1-in-5 tracers on automatic weapons, and brake / turn / hazard lamps on ground vehicles (one instanced draw).
- **MM1 headroom.** AI state, perception memory, duties, bonds and the observation board are allocated for 500
  soldiers / 128 records per side; battalions 16, checkpoints 24, corpses 450, profiles 24.

### Measured (headless, bots only, 100 v 100, 10 simulated minutes, `tools/m4-report.mjs 600 <simseed>`)

| | seed 1 | seed 2 |
|---|---|---|
| AI step, mean / p50 / p95 (ms) | 1.57 / 1.5 / 2.4 | 1.69 / 1.6 / 2.6 |
| errors | 0 | 0 |
| recon reports (filed / corroborated / identified) | 893 / 822 / 890 | 383 / 339 / 376 |
| attributions: unobserved / sighting / flash / relay | 36 / 5 / 14 / 2 | 44 / 1 / 18 / 1 |
| battalions formed / joined / splinters / successions / reclassified | 8 / 6 / 4 / 1 / 7 | 7 / 9 / 6 / 3 / 14 |
| checkpoints seeded / built | 4 / 4 | 4 / 1 |
| hand signals | 312 | 270 |

- The budget (≤ 1.75 ms mean) holds at 200 active. Per subsystem (seed 1): actuators 0.77, perception 0.26, tactics
  0.20, vehicles 0.12, LoS 0.07, squads 0.05, commanders 0.03, battalions < 0.01. With the 40 reservists on the map the
  mean rises by about 0.25 ms; they therefore stay in rear staging until committed.
- After tuning (seed 2 rerun): 3 CPR saves out of 6 cardiac arrests, two organic MEDEVAC runs from the forward staging
  point (one casualty loaded), 8 soldiers played dead (1 found out), 10 comrades and 4 sworn-brother bonds, 2 nemeses
  with a smoke screen and an overwatch answer.
- Neither commander reached 80 % importance in these runs, so the reserves stayed uncommitted; the scripted reserve
  scenario (`M4_SCEN=reserves`) commits them and they deploy at the HQ.
- Scripted scenarios: `M4_SCEN=medical` (ambulance run, litter, delivery at 90 %), `M4_SCEN=mayday` (autorotation,
  CSAR beacon, squad sent), `M4_SCEN=reserves`.
- `npm test`: all smoke and AI unit tests pass (new: profiles, bonds, attribution, recon pool, medicine, battalions,
  phases, SF phases, logistic escalation, checkpoints, nets). `npm run e2e`: 16 / 16 pass, no console errors.
- Commanders' "planned" counts include air-assault plans that are opened and closed at once when no squad or LZ is
  found (pre-existing bookkeeping); the operation logs show the real launches.

## Reward-modulated real-time Micro-MLP (v6.5 frozen contract)

`src/ai/micro-mlp.ts` (the network, no game imports) and `src/systems/learning.js` (the game glue). Learning is within
one match only: every array is reset at match start, nothing is saved. `?nolearn` (or `?simseed=` without `&learn=1`)
zeroes the personality biases and skips every update, so every multiplier is exactly 1× and the game plays as before.

### Memory (one 325 864-byte ArrayBuffer, typed views at the contract offsets)

| view | type | size | content |
|---|---|---|---|
| `W1_BASE`, `h_canonical` | f32 | 112, 184 | shared input layer (rngSol), canonical hidden per role row |
| `soldierMLP` | f32 | 500 × 102 | per slot: W2 (8 × 6), eligibility traces e2 (8 × 6), personality bias (6) |
| `recentEventIds` | u32 | 500 × 8 | reward dedupe ring |
| `specialistGadgetTraces`, life / epoch | f32, u32 | 96 × 48, 96, 96 | delayed gadget snapshots |
| `liveDoctrineRAM` | f32 | 2 × 23 × 48 | faction doctrine per role row |
| sector accum / published | f32 | 2 × 529 × 6 each | 23 × 23 sector drift windows |
| spatial memory / impulses | f32 | 2 × 2 × 529 each | danger, opportunity per side |
| opponent EMA / obs / valid | f32, f32, u8 | 16 each | eight style axes per observer side |
| `W1_CMD_BASE`, `cmdWeights`, bias | f32 | 60, 60, 10 | commander 10 → 6 → 5 (rngCmd) |
| op traces, op epochs | f32, u32 | 2 × 16 × 30, 64 | commander slots and epoch guard |
| counts, last window, valid masks | u16, u16, u8 | — | sector sampling bookkeeping |

Boot: rngSol fills `W1_BASE` ascending, then `h_canonical` (no draws), then rngCmd fills `W1_CMD_BASE`. Match start
zeroes everything else and draws the personality biases from rngMatch(simSeed). A unit test checks the size, the
offsets, disjointness and the draw order.

### Soldier net

- Eligible: alive, on foot, not a prisoner / downed / under a parachute, and 2 s of grace after landing, dismounting or
  release. Ineligible soldiers neither modulate nor learn.
- 14 inputs (each finite-clamped): health, morale, ammo, threat weight, cover, nearest visible threat / visibility,
  friendly-vs-threat balance, frontline balance, breach / pocket / checkpoint flag, urban / elevated, suppression,
  two role axes, bias. Hidden tanh(W1·x); heads 1 + 0.5·tanh(W2·h + b) (WITHDRAW capped at 1.25):
  ASSAULT, COVER, MANEUVER, FIREPOWER, SUPPORT, WITHDRAW.
- Every game action (and each field duty) maps to one of 26 contract actions; its head mask turns the six heads into
  one ×0.5–1.5 multiplier, applied sign-aware (u ≥ 0: u·m; u < 0: u / m) to the candidate's utility right before the
  Q1–Q6 proposals. HOLD (danger-close), BOARD and CREW_WAIT are never re-weighed. The forward pass and the trace step
  run at most every 0.5 s per soldier (decisions in between reuse the cached multipliers).
- Traces: e2 ← decay·e2 + (1 − decay)·h ⊗ mask[action], τ 4.5 s (10 s for drag / support actions).
- Rewards are applied when they happen, through a dedupe ring, ΔW2 = η(R)·R·e2 (η 0.16 for R > 0, 0.056 for R < 0,
  ×0.6 when the side is losing the front), clamp ±1.2. Rewards used: kill +0.6 (vehicle +0.8 / +1.0 armour) with
  ±0.25 ammo efficiency; death −1.0 and −0.3 × exposure; wounds −0.2 × exposure; flag taken in the circle +0.8, lost
  while defending −0.5; drag +0.6, CPR save +0.8, prisoner delivered +0.6, build finished +0.4; panic −0.3. A burst
  that wasted ammo never lowers the FIREPOWER head (ENGAGE filter).
- Peers: a lesson with |R| ≥ 0.9 reaches eligible squadmates within 25 m (ASSAULT–MANEUVER for combat roles at 0.25 R,
  COVER–SUPPORT at 0.30 R), once per event.
- Frames over 14.5 ms skip weight updates (not under `?simseed`, which stays replayable).

### Doctrine, role switches, gadgets

- Respawn: W2 ← the faction's doctrine row for his role; traces cleared.
- Write-backs (α = 0.20·clamp((t − 5) / 115, 0.15, 1), gated at 10 s alive or 5 s plus a specialist action): on
  death, on a role switch, and every 60 s alive at α / 2. Doctrine decays ×0.98 every 60 s, before any coinciding
  checkpoint.
- Role switch: the outgoing role writes back, then W2 tracks 0.75·W2 + 0.25·D_new over 5 s.
- Gadgets (mines, mortar volleys, checkpoints) snapshot the placer's traces into one of 96 slots. Resolution: path 1
  (same life and role) updates his W2; path 2 (alive, role changed) the original role's doctrine at 0.75 R; path 3
  (dead, respawned or slot reused) the doctrine at 0.5 R via h_canonical ⊗ role prior. Single use. Mine hit +0.9;
  mortar volley with a kill +0.6 (20 s window); checkpoint standing 5 min +0.5, demolished or looted −0.4.

### Sectors, route memory, opponent model

- Each eligible soldier is sampled once per window into his sector's drift accumulator; a window publishes when ≥ 70 %
  of the side's eligible infantry were sampled (checked at every commander think).
- Danger impulses (deaths 1.0, vehicle losses 1.5, wounds 0.2) and opportunity impulses (kills 0.6 / 0.8) are committed
  every 1.5 s into per-side 23 × 23 memories. Infantry routes pay +2.5 × danger (off near the target flag and in a final
  rush); scouts, snipers, SF and flanking squads get up to −1.5 for opportunity (floor: a quarter of the base cost).
  Strike, hunt and air-assault candidates gain up to +0.25 on Q3 from opportunity at the target.
- Opponent style, per observer side, from what that side saw in the last 10 s only (the observation board is the
  gate): elevated shooters, off-axis vehicles, heavy armour, air runs, close urban fire, indirect impacts on our
  ground, rear attacks, stealth contacts. Axes with no observation keep their EMA.

### Commander net

- x_cmd (10): flag balance, ticket trend, contested ratio, breach / pocket (+ rear / stealth style), reserves, supply
  fill, armour balance (− heavy / off-axis style), air threat (max with air / indirect style), sector caution drift
  (+ elevated / urban style), bias. 10 → 6 → 5 heads TEMPO, DELIBERATE, DEEP, SUSTAIN, HOLD; ×0.75–1.25.
- Nine categories (direct capture, deliberate assault, siege, air assault, pressure / hunt / strike, special op,
  logistics op, checkpoint build, defensive) scale candidate utilities sign-aware in `decide()`.
- Each launch claims one of 16 slots per side with a life counter and a global event epoch and snapshots
  h_cmd ⊗ mask. Closing: succeeded +1.2 (+1.0 for logistics, checkpoints and defensive), failed −0.8, cancelled −0.5, replaced 0;
  a stale or reused slot applies nothing; a counter wrap invalidates every pending operation. Commander operations,
  SF operations, escalated logistic missions and engineer checkpoints all report.
- `?debug` per-soldier overlay: `[NN: CONSERVE +0.34, COVER +0.28]` (the two heads furthest from 1×).

### Measured (`tools/mlp-eval.mjs 600 3,5,7`: bots only, 100 v 100, 10 simulated minutes per run)

| mean of 3 seeds | learning OFF | learning ON |
|---|---|---|
| AI step mean / p99 (ms) | 1.68 / 4.0 | 1.69 / 3.9 |
| errors | 0 | 0 |
| kills (both sides) | 90.7 | 102.3 |
| medic deaths | 3.0 | 6.0 |
| convoy losses (trucks, supply, ambulances) | 2.3 | 2.0 |
| sniper kills | 0.7 | 2.3 |
| rewards applied / mean abs W2 / mean abs doctrine | 0 / 0 / 0 | 1 519 / 0.010 / 0.007 |
| commander multipliers | all 1.000 | 0.96 – 1.15 |

- Learning costs about 0.05 ms per frame (soldier passes, cached 0.5 s) and stays inside the 1.75 ms budget.
- The base simulation is not bit-deterministic under `?simseed` (wall-clock path budgets), so every run is a
  different battle and three seeds cannot separate learning from chance. No claim of improvement is made: medic deaths
  were higher with learning on, kills and sniper kills higher, convoy losses about the same. Snipers fire very little
  in 10 minutes (0–15 rounds per run), and their round count resets on respawn, so rounds per kill is not meaningful.
- Same-seed reproducibility of the learning itself is covered by unit tests on scripted event sequences.

## Milestone 4 gaps closed, radio panel, aircraft separation

- **Multi-storey floors** (`floors.ts`): each building keeps a stack of level grids (every storey above the ground and
  a flat roof). Flights alternate sides storey by storey; a route to level k climbs flight by flight (level grid →
  approach beside the next flight → foot → top → next level). A soldier found high in a building with no route (a
  rooftop drop) is detected and walked down every flight. Snipers' overwatch weighs posts on every level and roof;
  CQB squads open a **breacher lane** (`field-ops.js _breachLane`): the breacher (or a shock trooper) clears a
  building of two or more upper levels with enemies seen at it, level by level to the roof (duty CLEAR_FLOOR, 4 s
  per level, weighed by his own Q1–Q6).
- **Watchtowers** (`structures.js addPlatform`, `checkpoints.js`): the deck and a 2.6 m ladder are walkable surfaces
  (player and bots); bots reach the deck by the ladder's foot (`ai-agent.js`), and snipers take free towers of their
  side as overwatch posts.
- **Level hover-supply** (`vehicle-orchestrator.ts takeTruckSupply`): an idle transport helicopter restocks the side's
  emptiest supply truck far from home from a 4–6 m AGL hover 10 m beside it (the flatter side), four crates per
  1.5 s, with the calls on the vehicle net.
- **Taxi lines** (`vehicle-pilot.js taxiLineFor / taxiPursuit`): a planned taxi route is a Catmull-Rom centreline
  through every point, tracked by pure pursuit with a short look-ahead; drifting more than 3 m slows it to a crawl.
- **Fixed-wing MAYDAY**: below 25 % hull the call goes out on the air net (the tower takes it as an emergency); a
  crew that ejects raises a CSAR beacon and an extraction request where it lands, and a squad goes to secure it.
- **Armour escorts**: ground-net escort requests go to the nearest free tank / IFV / APC / light tank within 900 m
  (two minutes with the convoy); infantry answers only when no armour can.
- **Operations end on conditions**: an operation's "deadline" is only when it is next asked whether it is still
  getting anywhere — ground gained, squads closing in, forming up or enemy losses at the objective extend it a
  minute; 75 s without progress ends it.
- **Radio panel** (`src/systems/radio-log.js`, `src/ui/radio-panel.js`): the sources are wrapped once at start-up
  (tactical radio publish / claim / complete / release / call-off, air and ground net send / take, the tower's
  calls, the commander's operation open / close and squad tasking), so every line is a real event.
- **Aircraft separation** (`vehicle-pilot.js aircraftGuard`): ground corridor by wingspan / rotor radius (the Il-212's
  wings were missing from its fuselage-only half width; it taxied into parked Mi-8s) and in-air closest-approach
  separation. Measured over 10 minutes: before, the Il-212 taxied into a parked Mi-8 at 4 m/s; after, no contacts
  (4 holds, 2 sidesteps, 9 in-air separations).

## Operations rework: three operation structures and the operations panel

`src/ai/op-records.ts` holds the vocabulary of the three structures and the pure classifiers; each runtime exports
records in that shape (`TheaterCommander.records`, `SpecialOps.records`, `LogisticOps.records`), and
`src/ui/ops-panel.js` lists them (tap the minimap; touch-scrollable, above the touch controls; tap an operation for
its full record).

**Standard operations** (`commander.ts`). Operating status standby → starting (Planning / Assembling / Locating) →
ongoing → finished; stages Planning, Assembling, Locating, Fight Planning, Executing, Consolidating, Contemplating,
Finishing with condition-driven percentages, fallbacks Retreating, Extracting, Replanning.
- Name: a deterministic codename. Importance: the flag's value against the most valuable flag, plus threat, pocket
  relief and major-operation weight.
- **To be carried out on.** The time slot and weather it runs in. A strongly held objective with nothing urgent, in
  clear daylight with a dark period (DUSK / NIGHT / MIDNIGHT) within two periods (~5 min), **stands by** for it and
  becomes a SURPRISE ATTACK. Nothing is allocated while it waits; the window arriving, or fog or rain, starts it.
- **Prioritized roles** per type (never special forces) weigh squad allocation: a squad bringing them counts as up
  to 35 % closer. Prioritized vehicles are the archetypes the type calls for.
- Medium by the distance travelled (long > 1.1 km, moderate > 450 m, short).
- Style: STEALTH (surprise), INDIRECT (fires), RUSH (losing / rescue), else DIRECT.
- Behaviour: multi-angle with a flanking axis, waves for sieges and big pushes, single angle, none for fires.
- Transportation: from what actually carries the force (helicopter, squads riding vehicles, foot).
- Supporting factors: crewed artillery, crewed attack aircraft, committed reserves, an idle transport helicopter for
  extraction, anti-air vehicles attached.
- Fallback: the plan by type, or the fallback in progress.
- Finished operations are kept (last 12) with their outcome.

**Special operations** (`special-ops.js`, stage machine `sfNextStage` in `op-records.ts`):

| Stage | What happens |
|---|---|
| planning | Concealed route |
| assembling | Gathered round the leader, kit topped up |
| research | Recon confidence |
| locating | Insertion: advanced air insertion when a helicopter is free and the point is far, else on foot |
| request intel | Observation point 250 m short; the nearest free sniper / scout / marksman is offered an overwatch post on the target |
| onsite contemplating | Go / no-go on the odds |
| indepth planning | Most concealed of three entry bearings |
| identifying parameters | Stalk in through the entry, fire held, target confirmed |
| executing | The objective |
| considering | Break contact, white smoke |
| finishing | Exfil to friendly ground |

Fallbacks:
- **Holding**: compromised and outnumbered 3:1; go to ground.
- **Retreating**: 60 % casualties.
- **Extracting**: held and hurt; green smoke and an extraction request.
- **Replanning**: compromised but viable (go loud with red smoke and an air strike), or the target was not found
  at the observation point.

Operating status:
- standby: waiting for a dark window, unless the target is urgent.
- indepth planning: planning, research, request intel.
- starting: assembling, locating.
- ongoing: on site.
- finished.

**Logistic operations** (`logistic-ops.js`). Six types, read from the vehicles and escorts:

| Type | What it is |
|---|---|
| Flag Supply Delivery | OST runs |
| Critical Squad Resupply | A CST / AT-CST on a squad's call, a helicopter sling-load, or a truck restocked from a level hover (Air Drop) |
| POW Extraction | Capture point → nearest holding point |
| POW Relocation | **New:** after interrogation at a forward holding point, the prisoner is walked on to the rear POW camp / HQ |
| MEDEVAC | A Linza run |
| Medical Relocation | **New:** an ambulance whose forward aid station is threatened (2+ enemies known within 150 m, or contested / breach / pocket ground) takes its casualties to the HQ hospital instead |

- Stages: planning, assembling (loading, escort forming, crew boarding), locating (distance covered), executing
  (offloading, loading litters, handover), finishing (home leg).
- Fallbacks:
  - holding: stopped 6 s on a dangerous leg;
  - retreating: moving away from the destination for 10 s on a hot corridor;
  - extracting: the vehicle lost, its crew walking out — the operation fails;
  - replanning: the destination changed by more than 80 m.
- Unclaimed stock alarms and resupply calls are listed as standby ("waiting for a vehicle").
- Operational-mission escalation (theater slot, armoured escort, air strike, smoke) applies to vehicle runs; prisoner
  transfers stay routine.

Measured (10 simulated minutes, seeds 1 / 2, before the POW-escalation fix): no errors.

| | Seed 1 | Seed 2 |
|---|---|---|
| Special ops: launched / done / aborted | 6 / 2 / 2 | 6 / 1 / 1 |
| Logistic ops opened | 3 | 20 (incl. 5 MEDEVAC, 11 POW extractions, 1 POW relocation) |

- Special-op aborts were mostly "target not found" at the observation point.
- No standard stealth-window standby in these two runs (the conditions are narrow).
- No Medical Relocation: it needs a threatened forward aid station.

## Pre-Milestone-5 fixes: transports, special-op frequency, POW groups, radio voice

- **Transports stalling at the pickup point** (measured with a stall probe: vehicles of a squad standing still in
  one mode for 45 s or more). Four causes, all fixed in `vehicle-orchestrator.ts`:
  - A light vehicle assigned to drive aboard an Il-212 that never lowered its ramp for it waited indefinitely. It is
    now released when the aircraft no longer expects it, or after 90 s without a ramp.
  - A ground vehicle left without a driver with bots aboard sat still. After 3 s a passenger takes the wheel
    (`Vehicle.takeWheel`).
  - A loaded carrier with no destination now lets its passengers out and is released.
  - A carrier on standby for a squad that has dug in (holding / defending / garrison) is released after 150 s.
    Before, the standby lasted up to 8 minutes.
  - On seed 2, the longest wait went from 320 s to 62 s.
- **Squad assassinations** (special-ops.js) only on a genuinely high-profile target: the commander of an enemy
  battalion of four or more squads at half strength or better, or a notorious killer (5+ kills and an observed
  reputation of 60+ across our squads, `Social.notoriety`). One attempt per target in 5 minutes; one assassination
  launched per side in 3 minutes.
- **POW transfers in groups** (logistic-ops.js): prisoners walked to the same holding point on the same leg form one
  POW Extraction / Relocation operation. One or two prisoners are routine escort duty, not an operation.
- **Minimap**: prisoners are shown as a "P" tag in the captors' colour (teal: a Torsan held by Pampalona; orange: a
  Pampalonan held by Torsa).
- **Radio voice** (`radio-voice.js`):
  - Every kind of call has wording pools in a calm, an urgent and a terse register.
  - The speaker's temperament (from his id: steady / terse / chatty / anxious), his stress (suppression, morale,
    wounds) and the call's importance pick the register; a chatty speaker signs off requests and an anxious one
    under fire hesitates.
  - A wording is not reused for the same kind of call until three others have been.
  - Distances and directions are spoken ("contact, north-east, two hundred and fifty metres").
- **Radio flood control** (`radio-log.js`):
  - A duplicate call inside its cool-down is dropped (same kind, same 200 m cell / squad / target).
  - Each channel has a burst budget of 3–4 refilled every 3.5–5 s; calls of importance ≥ 0.75 always go out.
  - Acknowledgements and outcomes are voiced only for requests that were.
- **New radio sources**:

  | Net | Calls |
  |---|---|
  | INF (near you or your squad) | Shots heard without a visual, men down, kills, pinned squads, panics with the leader's steadying reply, the leader's move / hold / regroup calls, his flank prediction from where the contacts are |
  | VEH | Armour spotted, hits, vehicles lost, enemy vehicles knocked out, mine strikes, carriers rolling with a squad aboard |
  | SHARED | Flags taken / lost / under attack, recon intel (composition and confidence), major kills (heavy armour, aircraft, battalion commanders), kill zones from the learned danger memory, expected counter-attacks (enemies building up at a flag we hold), garrisons asking for reinforcements |

  Measured over 10 minutes with the player beside a fighting squad: 128 lines on his side (INF 25, VEH 14, AIR 22,
  SHARED 67). Before the rework: 75 lines, all air / shared, with the same air-strike request 13 times.

## Balance review: flag deadlock and Torsa's kill deficit

Measured with `tools/balance-report.mjs` (bots only, 20 minutes, seeds 1–3). The fixes are symmetric: both sides use
the same code, and no side was buffed.

**Findings before the fixes:**
- Flags were idle about 99 % of the time. Most of the 14–21 flag changes per match happened in the first five
  minutes (the neutral flags); afterwards, almost nothing changed hands.
- Torsa lost on kills despite its assets. A large share of its infantry sat in squads that were held by operations
  that were standing by, or in air lifts that never left.

**Root causes and fixes:**

| Cause | Fix |
|---|---|
| An operation standing by for its time window still allocated squads, holding them idle | Squads are allocated only once the window opens (commander.ts) |
| An air assault waited forever when its aircraft was blocked on the ground or the lift fell through | The air assault is cancelled when the aircraft is dead or not inserting and the squad is neither aboard nor near the drop. A taxiing aircraft blocked for 45 s aborts its insertion (vehicle-orchestrator.ts) |
| A taxiing aircraft stopped behind a helicopter parked just off the taxi line | After 3 s blocked by a parked vehicle, it steers round it through a detour point (vehicle-pilot.js) |
| MIKE's roof objective was unreachable on foot | Duty positions use the top storey of the host building (floors.ts levels) |
| The final assault counted only the assaulting squad's own men against the garrison | It counts every dismounted attacker on the same flag within 180 m, plus armour within 120 m. Partner squads on the same flag join the final assault (`jointAssaults`) |
| Squads walked back to their attack position after reaching it | The axis is done within 90 m of an untaken objective |
| A stalled operation lingered for up to 3 minutes | Every type is checked for stalling after 90 s |

**Results (after the fixes, 20 minutes):**

| Seed | Tickets lost P / T | Of which bleed P / T | Kills P / T | Captures after the opening |
|---|---|---|---|---|
| 1 | 325 / 152 | 131 / 19 | 133 / 194 | HOTEL neutralised and retaken |
| 2 | 228 / 168 | 33 / 66 | 102 / 195 | HOTEL, MIKE |
| 3 | 205 / 100 | 58 / 17 | 83 / 147 | BRAVO neutralised and retaken |

- Torsa now wins on kills in every seed, mostly through its IFVs, APCs, marksmen and artillery.
- **The deadlock is reduced but not gone.** Most attacks still end "stalled: no progress, diagnosis: execution".
  Garrisons inside the 16 m capture circle keep it contested, and the contest rule needs 3:1 local power to
  overrun. Closing that gap means changing a game rule (circle size, the overrun ratio, or bleed), which is a design
  decision rather than a bug fix.

## Milestone 5: ballistics, module damage, destruction, investigation, war tactics

Scale: 100 v 100 (bots and reserves as before). Every new per-soldier buffer is allocated at the MM1 capacity of 500
(`MAX_SOLDIERS`); M5 uses indices 0..199 (+ reserves). Only visuals scale with the quality tier
(`src/core/quality.js`); ballistics, cover, navigation and every AI decision are identical on LOW, MEDIUM and HIGH.

### Ballistics (`src/systems/ballistics.ts`)

- **Ammunition profiles** per weapon: ball, AP, APFSDS, APHE (30 / 23 mm belts), HEAT, HE, proximity. Each has a
  penetration at the muzzle, an air-drag constant and, for bursting rounds, a fuze threshold (`minFuzeRhaMm`).
- **Penetration and drag:**
  - Kinetic rounds: P(d) = P0·(v/v0)^1.45 with v = v0·e^(−k·d).
  - Chemical rounds keep their penetration at any range.
  - Under water the drag is 45× and the round tumbles (0.6 m stability length), so a rifle round is spent within
    1.8 m of water (4 % lethality).
- **Impact on armour** (`resolveImpact`):
  - Effective armour: T_eff = T·M/cos(min θ, 78°) + add-ons.
  - Ricochet thresholds: APFSDS 72°, AP / ball 68°, HEAT 78°. A ricochet carries on along the reflected path with
    45 % of its energy.
  - ERA bricks add 110 mm against APFSDS or 380 mm against HEAT, once per brick.
  - Sapper cope cages add 140 mm against top-attack HEAT and mortars, and collapse under heavy hits.
- **Spall and over-penetration:** r = T_eff / P.
  - r < 0.08 is a clean over-penetration: 1–3 fragments and the full core.
  - Otherwise f(r) = min(1, 0.2 + 2.1·r·(1.35 − r)), which peaks at r ≈ 0.45. The spall cone is 22° (APFSDS, up to 18
    rays) or 42° (HEAT, up to 24 rays); each fragment does (14 + 0.12·P_rem)·S_mat·f.
  - Bursting rounds arm only on armour at least `minFuzeRhaMm` thick; on a thinner skin they pass through as a
    kinetic slug.
- **Far-side exit:** a kinetic core that still has penetration after the far wall leaves as a new ray, deflected
  1°–4° by r. This is how 12.7 mm rounds and APFSDS go through light vehicles and hit what is behind them.
- **Material table:** composite, RHA, aluminium, glass, airframe, concrete, earth / sandbags, brick, timber, tent, and
  titanium (added for cockpits). Composite figures in the armour table are already KE-equivalent, so composite is
  applied as KE 1.0 / CE 1.3 (the blueprint's 1.85 / 2.40 ratio) with spall 0.35.
- **Hitscan rounds** run as up to four segments: a soldier, a vehicle (resolved as above), a thin obstacle they can
  punch through (timber, tents, sheet metal, or brick for 30 mm rounds), or anything else.
- **Tank guns** fire APFSDS at armour (a dart: no blast) and HE-FRAG at soft targets and infantry.
- **Suppression:**
  - `AgentStateBuffers.suppression` is the M5 `suppressionPct` buffer, not a copy.
  - Rounds add suppression within 2.5 m (the supersonic crack); blasts add it within 2.2 × R_blast.
  - It decays linearly at 0.14 /s in cover or prone, and 0.06 /s in the open.
  - Above 0.55 it forces the stance down and widens dispersion from 1.5× up to 3.5×.
- **Tracked ammunition (`AmmoPools`):** magazines, rockets, frags and smoke per soldier, and a 0..1 scarcity value.
  Dry soldiers scavenge the gear of the fallen from a fixed 128-slot ground ring (`GearPickups`) before walking to a
  truck.
- **Friendly-fire cone:** before a burst, a 3° cone check along the aim, using the AI spatial grid. If an ally is in
  the line, the shooter holds and side-steps.
- **Indirect fire:**
  - CEP grows with range: 0.6 % + 6 m for tube artillery, 1.2 % + 10 m for rockets, 0.3 % + 5 m for missiles.
  - A forward observer (Scout, Sniper, SF, BRDM-2 or Mi-2) with line of sight to the target zone tightens it by
    60 %; observers also walk the rounds in.
  - Fire missions fly the plunging high arc (45°–75°) where the mount allows, so they come down on roofs.
  - **96L6E counter-battery:** any launch is back-traced by a healthy enemy radar in range. Its side gets a
    ReconIntelReport, a fire mission on the battery and a CAS request.
  - **DANGER_CLOSE** is R_blast × 1.35 plus the mission error. A last stand (3:1 or worse at the aim point) overrides
    it.

### Module damage (`src/entities/vehicle-damage.ts`)

- **Coverage:** all 40 vehicle types (the 34-vehicle roster plus Sprut-SD, MiG-31, the three Pampalona placeholders
  and the emplacements) have armour profiles and module layouts. The roster's Mi-24 and LUV-1 are not in the game.
- **Armour profiles:** hull and turret front / side / rear / roof in mm, material, ERA bricks, and flags for
  amphibious, smoke launchers, tow cable and cargo hold.
- **Modules:** twelve types laid out as spheres in body space, plus crew seats as two-sphere hitboxes. Unmanned
  turrets keep their crew out of reach.
- **States:** GREEN > 75 %, YELLOW 40–75 %, ORANGE 1–39 %, RED 0 %. What RED does:

  | Module | When it goes RED |
  |---|---|
  | Engine / transmission / tracks | Mobility kill. Tracks are an exterior band, so non-penetrating hits damage them too |
  | Turret ring | Traverse stops |
  | Breech | Main gun jammed |
  | Optics | Blind beyond 120 m, no thermal, radar dark |
  | Fuel tank | Fire at 12 hp/s, with two automatic extinguisher charges at 65 % each |
  | Ammo rack | A 3 s cook-off: the crew bails out, then a blast sized by the rounds left (R = 2.4·W^0.38). An empty rack only scorches |
  | Turbines | One of two lost: 55 % thrust. Both lost, or control surfaces lost: MAYDAY |
  | Rotors | Tail rotor lost (except the coaxial Ka-52), or main rotor lost: MAYDAY with autorotation |

- **Repair:** mechanics mend the worst module first (`Vehicle.repair`). A module at ORANGE or worse calls a mechanic
  even when the hull is healthy.
- **Holds:** penetrations into a transport's hold spall its passengers and any carried vehicle. A critically holed
  aircraft drops its troops by parachute; a holed ground carrier dismounts them.
- **81 mm smoke:** fired when an ATGM is laid on the vehicle (laser / command line) or when it is mobility-killed.
  The smoke is multispectral, so it blinds thermal sights too.
- **Countermeasures:** the dispenser throws flares and chaff together. Radar SAMs are spoofed by chaff, infrared
  missiles by flares.
- **Radar horizon:** radar SAMs cannot lock a target under 22 m AGL that is masked by terrain or trees.
- **Water:** non-amphibious engines flood past their fording depth (trucks 1.2 m, tanks with snorkels 2.5 m), and a
  flooding crew gets out. BMP-2, BTR-90 and BRDM-2 swim at 12–16 km/h.
- **Tow and winch:** an immobilised or stuck vehicle calls for recovery. IMR-2, Kamaz, OST or BMP-2 crews hook a
  real tow rope and drag it out (see "Recovery: tow ropes, help calls, trenches" at the end).

### Explosions, fires and smoke (`explosions.js`, `fires.js`, `src/ai/smoke.ts`)

- **The seven questions** are answered into one shared record per detonation:
  1. Where: slope normal, enclosed room (overpressure 1.6×) or trench (1.4×).
  2. Origin: the incoming vector (plunging or grazing).
  3. Mass: kg TNT, giving R_blast = 2.4·W^0.38 and crater = 0.65·W^0.33. The weapon's own radius stays the lethal
     fragment radius.
  4. How: impact, airburst, penetration, cook-off, fuel, breach.
  5. Surface or midair: a midair burst skips question 6 and gets a Wilson ring.
  6. Surface: beach, surf (a 2.2× spray column), deep sea, soil, mud, concrete, building, forest, armour.
  7. Charge: HE, HEAT, thermobaric, incendiary, smoke, with incendiary and smoke factors.
- **Sympathetic detonation:** blasts set off mines (an HE barrage clears a mine lane), stocked supply dumps (60 % of
  the stock is lost) and loaded OST vaults.
- **UXO:** 3 % of grazing impacts and 5 % of wet or muddy ones are duds. They lie as live UXO (64-slot ring, drawn
  half-buried). A sapper disarms one in 8 s; anyone stepping on one or driving over it may set it off.
- **Fires:**
  - Flames and pooled THREE.Points embers are coloured as a 2,100 K blackbody.
  - The biggest fires carry sky-reaching smoke columns: 10 / 18 / 32 sites at most, 220 / 300 / 400 m high by tier.
    The columns rise at 6 m/s and the wind shears them.
  - Rain burns fires out 2.5× faster.
  - At night a fire reveals soldiers near it, the same way a searchlight beam does.
- **SmokeDensityGrid:** an 8 m Uint8 grid rasterised at 5 Hz from smoke screens, explosion plumes and fires. Line of
  sight is three lookups; thermal sights see through plume smoke but not through screens.
- **Sound** travels at 343 m/s, so a distant blast is seen before it is heard.

### Investigation and environment (`src/ai/intel.ts`, `perception-utility.ts`, `director.ts`)

- **Stimuli:** each side has a fixed 256-event stimulus ring with four kinds:
  - AUDIO: gunfire and blasts.
  - VISUAL_CUE: muzzle flashes at night.
  - FORENSIC: a body found by its own side.
  - SOCIAL_CUE: a BATTLE_BUDDY or SWORN friend found dead. This triggers the existing vengeance / grief bereavement.
- **Suspicion:** each stimulus raises suspicion (0..1, decaying 0.05 /s) in the soldiers who perceive it, and points
  them at the cue.
- **Behaviour:** with nothing in sight, a suspicious soldier sweeps the last-known-position cone, which widens at
  1.6 m/s. Each investigator takes his own point on the cone, so they do not form a conga line through one doorway.
  A steady gunner facing a tight cone reconnoitres it by fire instead.
- **Acoustic masking:** suppressors 0.28×, a shooter indoors 0.65×, and the local din (blasts, sustained fire) up to
  −45 %.
- **EnvironmentState:** thermal night and smoke vision only on equipped types (T-90, T-80U, Kurganets, Ka-52, Mi-17,
  Su-25, the Pampalona MBT and gunship, plus air defence), and only while their OPTICS_RADAR survives.
- **POWs under fire** go prone, and shelling by their own side feeds a breakout (REVOLT).

### Micro-MLP inputs (`src/ai/micro-mlp.ts`, `src/systems/learning.js`)

- **The nine M5 channels:** localCoverIntegrity, breachFlankExposure, suppressionPct, investigationSuspicion,
  lkpConeAge, smokeConcealmentFactor, vehicleCriticalDanger, waterDepthPenalty, ammoScarcity.
- **Where they live:** a separate pre-allocated `MicroMLPInputBuffer` (500 × 9) with frozen seeded first-layer rows
  (`W1_M5`). They add to the same eight hidden units.
- **The v6.5 contract is untouched:** the 325,864-byte buffer and its offsets are unchanged, and all-zero M5 inputs
  reproduce v6.5 exactly. The contract tests still pass.

### The 25 war tactics (`src/ai/tactics.ts`)

> **Superseded:** three tactics are committed drills now, and the grand strategies steer much more (first part).

- **Nothing is scripted.** Once a second the module recognises, per side, which tactics the Q1–Q6 behaviour amounts
  to:
  - Micro: Bounding Overwatch, Marching Fire, Center Peel, Recon by Fire, Tank Desant, Shoot and Scoot, Trench
    Raiding, SOSRA Breaching, Creeping Barrage.
  - Geometry: from the approach bearings of each operation's squads and the spread of attacks along the front —
    envelopment / pincer / swarming, oblique order, inverted wedge, defeat in detail, skirmishing, defence in depth,
    air interdiction.
- **The glue the rest needs to emerge:**
  - Each side picks a grand strategy every 60 s through Q1–Q6, with hysteresis: Maneuver, Attrition, Fabian, BSIA,
    Inkspot, Countermeasure, Guerrilla. The strategy leans the commander's operation utilities by ×0.85–1.2.
  - Executing assaults walk a creeping barrage 60 m ahead of the lead squad.
  - Known enemy minefields in an assault's way get SOSRA: a barrage that clears them sympathetically, plus smoke.
  - Center Peel runs in the retreat: the two fire teams alternate every 3 s.

### Destruction and terrain (`src/world/voxel-destruction.ts`, `navigation.js`, `trenches.js`, `map-generator.js`)

- **Voxel activation:** a building part costs nothing until a heavy round or blast hits it. It then becomes 0.40 m
  voxels in 16³ chunks: 4,096 bytes, material in bits 0–3, integrity in bits 4–7.
- **Carving and collapse:** hits carve craters through the voxels. A support breadth-first search (≤ 512 voxels per
  frame) drops anything that has lost its footing. A building whose voxelised walls lose 35 % of their mass goes to
  its predefined ruined state.
- **Rebakes:** dirty chunks queue in a fixed `Int32Array(256)` ring. They are rebuilt within the tier budget
  (0.20 / 0.30 / 0.35 ms) in four stages:
  1. Greedy-box Rapier colliders.
  2. LOD0 at 0.4 m.
  3. LOD1 at 0.8 m.
  4. LOD2 at 1.6 m.

  Meshing is greedy with corner AO; the LOD distances come from the tier.
- **Other effects of carving:**
  - floors.ts levels rebuild on `voxRev`; a holed slab carries no one where the hole is.
  - Chunks idle for 30 s compact to coarser colliders.
  - Losing a checkpoint asset switches its function off (the medical tent, or the supply zone goes offline) until
    engineers or sappers repair it.
- **Debris:** tier-1 chunks bounce (40 / 80 / 120). They settle into four instanced tier-2 rings (1,000 / 2,000 /
  3,000 in all). Destroyed ground vehicles become tier-3 cold hulks in a ring of 36 / 54 / 72, with standing cover
  0.9 and a navigation obstacle; IMR-2 dozers push them away.
- **Trees:** heavy HE (radius ≥ 6), thermobaric blasts, tank hulls and IMR-2s fell trees. A felled tree drops its
  collider, becomes a log instance and adds prone cover 0.55. Incendiary blasts scorch trees.
- **DynamicCoverGrid (4 m):** craters 0.75 prone, rubble 0.70 crouch, felled trunks 0.55 prone, wrecks 0.90
  standing. Fragment damage is scaled by 1 − 0.6·cover. The grid feeds the MLP's cover input.
- **WebGL context loss:** `webglcontextlost` / `webglcontextrestored` rebuild the chunk meshes, debris, logs, wrecks,
  embers and terrain chunks from their CPU-side data.
- **Coast:** the edge cliffs are now dunes (+2.5..+8 m), a dry beach (+0.6..+2.5), wet surf (−0.8..+0.6), a shallow
  shelf (−3.5..−0.8) and the seabed (to −35 m).
  - Infantry wade the surf at 0.75× and the shelf at 0.45×, down to 1.6 m, on a littoral navigation layer that
    costs more than dry ground.
  - Wheels lose 15 % on the dry beach; tanks snorkel at 0.5×; amphibious hulls swim.
  - Vehicle navigation stays on dry land.
- **Trench networks:** an engineer trench site's first stage lays out a network (ProceduralTrenchBuilder) in one of
  five archetypes, chosen from the surroundings:

  | Archetype | Layout |
  |---|---|
  | Reverse-slope defence | A fire trench on the contour behind the crest, with traverses |
  | Beach anti-landing belt | Along the +3 m isoline |
  | Checkpoint outwork ring | A ring of fire bays round the checkpoint |
  | Siege sap | Zig-zag legs at 80° toward the enemy objective |
  | Hull-down redoubt | A U-shaped pit for a vehicle |

  - Trenches are cut 1.4 m deep with 0.45 m parapets into the 2 m height grid, so the rendered cut is wider than the
    nominal 1.1 m.
  - 1.6 m crawlways lead back toward friendly lines.
  - The third stage adds 1,400 HP bunkers.
  - Trench cells are a cheaper sub-cell waypoint layer for infantry, and register as cover.
  - IMR-2s halve the build time.
- **Runways:** craters on a runway close it. The tower refuses landings, pilots divert to an open strip (Q4 of the
  landing choice), and an IMR-2 or engineers grade the craters (10 s each, the exact inverse of the crater stamp).

### Deviations from the blueprint

- **Animations:** no new animation clips; the semantic arrays (`PhysicalActionBuffers`: stanceTarget,
  physicalAction, tether, impulse, hit zone) are written for the future active ragdoll.
- **Voxels:** building parts voxelise on first heavy contact. Trench walls are cut into the terrain grid instead of
  voxels.
- **Trees:** the felled / scorched state lives on the existing tree props, with logs as instances.
- **Vehicle navigation** does not route through water; amphibious hulls only swim where they are driven.
- **Roster:** Mi-24 and LUV-1 are not in the roster.

### Measured (headless, bots only, 100 v 100, 10 simulated minutes, `M5_PROF=0 node tools/m5-report.mjs 600 <seed>`)

Same machine and seeds for the pre-M5 build (`a22eb6b`) and the M5 build:

| | seed 1 pre-M5 | seed 1 M5 | seed 2 pre-M5 | seed 2 M5 |
|---|---|---|---|---|
| AI step p50 / p95 / mean (ms) | 1.6 / 2.7 / 1.75 | 1.9 / 3.0 / 1.96 | 1.7 / 2.8 / 1.84 | 1.8 / 3.0 / 1.96 |
| errors | 0 | 0 | 0 | 0 |

- **AI step against the budget:** before the performance pass below, the AI step's median was 1.8–1.9 ms against the
  1.85 ms budget, about 0.15 ms above the same machine's pre-M5 build.
  - With the per-system wrappers on, the M5 code inside the AI step measures about 0.03 ms a frame: smoke grid
    0.0035, tactics 0.004, physical actions 0.0025, investigation 0.001, stimuli 0.005.
  - The rest comes from changed behaviour: longer-lasting suppression means more cover searches (tactical +0.03 ms)
    and line-of-sight checks (+0.015 ms).
- **Outside the AI step**, per frame: vehicle damage 0.013 ms, voxels 0.007 ms, and staged rebakes of at most one
  stage each.
- **Biggest costs in the whole simulation** (CPU profile): vehicle obstacle avoidance 9 %, pathfinding 4 %, roadkill
  checks 4 %, perception 3 %. All of these predate M5.

#### Performance pass (after M5)

A CPU profile of just the AI step showed the vehicle drivers' obstacle-avoidance feelers (`avoid`, vehicle-pilot.js)
at 19 % of it: each of the 11 feelers looped over every vehicle and soldier.

- **`avoid`:** now gathers its candidates once per call, using the AI spatial grid for infantry, and runs the 11
  feelers over that short list. The results are the same; its share of the AI step fell to 3 %.
- **`_watchTraffic`:** rejects far vehicles before computing their heading.
- **`Vehicle.yaw` and `isAircraft`:** are cached. The heading is recomputed only when the quaternion changes.

| | seed 1 | seed 2 |
|---|---|---|
| AI step p50 / p95 / mean (ms), M5 before the pass | 1.9 / 3.0 / 1.96 | 1.8 / 3.0 / 1.96 |
| AI step p50 / p95 / mean (ms), after the pass | **1.5 / 2.5 / 1.58** | **1.6 / 2.7 / 1.72** |
| pre-M5 build, same machine | 1.6 / 2.7 / 1.75 | 1.7 / 2.8 / 1.84 |

The AI step is now under the 1.85 ms budget, and below the pre-M5 build.
- **Sample counts per seed** (seed 1 / seed 2):

  | Measure | Seed 1 | Seed 2 |
  |---|---|---|
  | Vehicle hits | 950 | 1,115 |
  | Penetrations / non-penetrations / ricochets | 256 / 643 / 51 | 375 / 625 / 115 |
  | Exit rays | 104 | 160 |
  | Crew spall hits | 42 | 46 |
  | Cook-offs | 2 | 3 |
  | Friendly-fire holds | 117 | 142 |
  | Walls punched through | 13 | 36 |
  | Explosions evaluated (of which midair) | 305 (73) | 348 (60) |
  | Sympathetic detonations | 2 | 5 (4 mines cleared) |
  | Voxel parts activated | 28 | 17 |
  | Trees felled | 48 | 34 |
  | Cold wrecks | 5 | 10 |
  | Trench networks | 13 (929 m) | 2 (90 m) |
  | Bodies found | 49 | 30 |
  | Reconnaissance by fire | 48 | 7 |
  | Distinct war tactics seen (side 0 / side 1) | 13 / 11 | 13 / 13 |

- **e2e (`node tools/e2e.mjs`):** all 16 checks pass, with no console errors. MEDIUM tier: 842 draw calls (budget
  1,200), 1.4 M triangles.
- **Unit tests:** `npm test` = smoke-sim + ai-tests (197) + m5-tests (50). The Micro-MLP contract tests are
  unchanged and pass.


## Post-M5: no vehicle hit points, special-op pacing, idle vehicles, fire and smoke

### Vehicles have no hit points

Every vehicle is damaged only through its modules (vehicle-damage.ts). There is no health pool to drain.

- **What `health` means now.** `Vehicle.health` is read-only. It equals the def rating × a condition derived from
  the modules: weighted module integrity, capped at 20 % while burning, 3 % during a cook-off, and lower while
  flooding. The HUD shows module chips (ENG, TRN, TRK, RING, GUN, AMMO, FUEL, OPT, ROTOR, TAIL, TURB, CTRL) in place
  of the HP bar. Each chip is grey (intact), amber, red or black, and flashes when the module is on fire.
- **Damage with no penetration ray** (blasts, crashes, fire, mines, demolition charges) goes to modules picked by
  weight for the vehicle class (`generic()`). Soft-skinned vehicles also wound the crew.
- **How a vehicle is lost:**
  - ammunition cook-off;
  - burn-out, once both extinguisher charges are spent;
  - crew knock-out, when the last crewman is killed (the hull survives as a smoking wreck);
  - wrecked, when condition falls below 12 %;
  - a single hit of at least 1.5 × the rating;
  - a hard crash (Δv over 14 m/s for helicopters, 22 for jets, 18 for ground vehicles);
  - drowning, or leaving the map.
- **Mines** strike the tracks or wheels, then the hull floor and crew (`mine()`). **Demolition charges** wreck the
  engine and then the ammunition (`demolish()`).
- **Save files** store module integrity in place of hit points.

### Special operations: fewer, only when worth it

> **Superseded:** targets, reach and rules are new since 24 December (first part).

- **Pacing.** A side launches at most one special operation per 150 s. After an operation ends, it rests for 2 minutes.
- **Importance bar.** A candidate needs importance ≥ 0.75. A second operation alongside a running one needs ≥ 0.85.
- **Importance by type:**
  - **Destruction:** high-value targets only. More for a target that is firing, a TEL, or a radar or SAM while our
    aircraft are up.
  - **Theft:** only prizes in good condition (above 80 %) within 500 m.
  - **Ambush:** OST trucks and columns.
  - **POW rescue:** groups of three or more, or a VIP.
  - **Capture:** when we hold fewer flags, or the target is a hub.
  - **Checkpoint:** only on vital routes.
- **Result.** Over a 20-minute seed-1 run, 3 launches against 565 declined candidates.

### Idle vehicles (Torsa's clusters)

The per-side idle report (`tools/vehicle-idle-report.mjs`) traced the clusters to six causes, each now fixed:

1. **Trucks and jeeps sat unused while squads walked.** Vehicles that are parked, holding or on overwatch now offer
   a lift to any squad walking more than 350 m to an objective it does not hold (`walkingSquad`).
2. **Artillery and TELs waited for fire missions that never came.** Every 25 s they self-task the best fresh enemy
   board contact in range, as long as no friendlies are within 90 m of it (score bar 1.2; 8 for TELs).
3. **Strike jets and attack helicopters stayed parked.** Every 30 s, each side files a CAS request on the best fresh
   enemy vehicle contact.
4. **Armour held a stand-off point with nothing in sight.** After 75 s holding and a minute without a target, a tank
   moves to a new firing position 40° round the objective and 20 % closer, alternating sides (`idleProbe`). A tank
   the pilot had already settled within 18 m of its point was still counted as in transit, so the probe never
   fired. It now counts as holding.
5. **Tanks reversed into obstacles for minutes.** A boxed-in tank re-armed its 1.4 s reverse forever when it was
   also blocked behind. After 5 s of reversing without covering 1.5 m, it stops reversing for 4 s, flips its escape
   side, and counts a stuck repeat (which triggers jam marking and the sideways detour).
6. **The runway jammed.** On Torsa's 440 m strip, a jet aborted its take-off, overran the end and wedged there. It
   kept the tower's departure slot, and every jet behind it waited for good. Three fixes:
   - **Pilot:** no take-off roll starts toward the near end of the runway. The jet turns round toward the long end
     first.
   - **Tower:** a slot that times out sends its holder to the back of the queue, with a 2-minute priority penalty.
   - **Ground crew:** a fixed-wing aircraft stuck on the ground away from its stand for 90 s is towed back to the
     stand for a turnaround (`groundTows`).

| Measure (Torsa, seed 1, 15 min) | Before | After |
|---|---|---|
| MBT samples still > 60 s | 110 | 11 |
| Torsa departures in 10 min | ~3 | 9 |

Vehicles still idle in the report are mostly artillery with nothing in range, and radar, air-traffic and supply
vehicles parked at their posts.

### Explosions, smoke and fire

- **Airbursts** (`explosions.airburst`, used when the blast is mid-air): a spherical fireball with a core flash, a
  black smoke ball that hangs and drifts, and radial fragments. There is no ground scorch or dust skirt. A Wilson
  ring appears only for large charges (radius ≥ 12 m).
- **Smoke columns** (rocket-fx `column` puffs): plumes from burning vehicles, large fires and big blasts rise to
  70–250 m. The wind shears them as they climb. They stay dense up to about 70 % of their life and lighten with
  height, instead of fading out a few metres up.
- **Fire glow:** a faint, additive gradient billboard rises from the base of every fire and faces the camera
  around the vertical axis.
- **Embers:** a pool of 640 that rise at 3–8 m/s and drift on the wind.

## Pampalona roster, part 1 (ground forces)

Pampalona's placeholder scout cars and battle tanks are replaced by twenty ground vehicles of its own, built from
the reference drawings and photos (`src/entities/models/pampalona.js`). The placeholder gunship stays until the air
roster is built. The full list, with weapons and counterparts, is in `docs/GAME.md` section 5.2.

### One class, two factions

- **Def key and class.** Every def now has a `key` (its own id: model, interior, armour profile, module table) and a
  `type`, its class. A Pampalona vehicle's class is its Torsa counterpart's (the PiM1A2 is an `mbt`, the Hurricane a
  `tel`, the PiM997A3 a `linza`), so archetypes, crew affinity, logistics, special-op target values, thermal sights
  and every other class check apply unchanged.
- **Lookups by key**: `MODELS[def.key]`, the interior cache, `armourOfDef(def)` (the key's profile, else the
  class's) and the module tables.
- **Lookups by class**: roster keys are mapped to classes for crew plans (`musterVeh`), two-crew hulls, aircraft
  pilots and garage categories (`classOf` in factions.js, `CAT[cls]` in map-generator.js).

### Weapons

New weapons are derived from the closest existing weapon (same handling, ammunition class and AI behaviour), then
renamed and re-tuned: 120 mm M256 and M256 with M829A4, M240, M2HB, 25 mm M242, 30 mm Mk44 and XM914, TOW-2B,
Hellfire, Stinger (4- and 8-round), 227 mm M26 and GMLRS, and the Hurricane missile. Each has its own ballistic
ammunition profile and stowage entry (`ballistics.ts`, `logistics.ts`).

### Fixes found on the way

- The interior generator drew an enclosed canvas troop box and truck benches around an open-seat vehicle with four
  or more passengers (the PiM1301); open vehicles now get plain seats.
- smoke-sim tested one vehicle per class, so the second faction's vehicles of a class went untested; it now tests
  every def key (all 60 pass, including the 12-wheel Hurricane). The e2e boards vehicles by key and covers the
  PiM1301, PiM1A2, PiM1126 and VAMP A4.
- The gallery framed each vehicle on its whole model, which lamp beams inflate; it now frames on the hull.

### Measured (bots only, 100 v 100, 15 simulated minutes, seed 1)

| | Pampalona | Torsa |
|---|---|---|
| Kills | 73 | 70 |
| Tickets left | 727 | 757 |
| Flags at the end | 7 | 6 |
| Errors | 0 | 0 |

- Every Pampalona vehicle was crewed for most of the run (85–99 % of samples for the ground vehicles).
- The new weapons killed Torsa soldiers (M240, M2HB, M242 among the causes); the PiM-SHORAA shot down two strike jets
  and a fighter.
- Torsa's special operations now target Pampalona's high-value vehicles (PiM270A2, Hurricane).
- For comparison, the balance review (20 minutes, placeholder roster) had Torsa ahead on kills in every seed (194 to
  133 on seed 1). This 15-minute run is close; one seed is not enough to call the sides balanced.

### Models rebuilt, articulated trailers

- **Articulated trailers** (`Vehicle._trailerStep`, `def.trailer`). The tractor is the physics body; the trailer is
  a kinematic body that follows the hitch. Each step its axle stays on the line to the hitch at the trailer's
  wheelbase (a tractrix), the articulation is limited (`maxAngle`), and its pitch follows the ground under the axle.
  Its collider reports hits as the vehicle's but does not collide with vehicles (it would shove its own tractor).
  Mounts flagged `trailer` (the Hurricane's erector) are parented to the trailer node and fire through the trailer's
  frame. Hits on the trailer are mapped into an unfolded rig frame (`rigLocal`), where `def.moduleBox` lays the
  module table out over the whole rig (the Hurricane's missiles are on the trailer). Parking counts the overhang.
  Driving test (`tools/trailer-shot.mjs`): the Hurricane's trailer settles at −0.28 rad in a steady turn and
  straightens behind the tractor; the MRT-53's generator trailer at −0.21 rad.
- **Hurricane**: an 8×8 tractor with a fifth wheel towing the launcher semi-trailer (gooseneck, low deck, launcher
  housing, tandem axles, jacks); the rig is 15.75 m and parks in the 16.5 m missile garage.
- **MRT-53**: 8.6 m 6×6 with a 2.9 × 3.7 m array on a slewing turntable (top about 5.8 m), an equipment shelter and
  levelling jacks, towing its generator trailer.
- **PiM1301**: tubular roll cage with gusset plates, bucket seats with harnesses in three rows, dashboard and steering
  wheel (the cabin record keeps the generator from adding its own), long-travel suspension, six-spoke wheels.
- **Glazing**: the PiM270 cabs are now fitted glazed cabs with seats; the crew-cab 4×4s have glazed rear windows.
- **Headlights at the model's lamps** (`def.lamps`): the lens and beam go where the model's own lamps are, and no
  automatic housing is bolted onto the front corners.

## Pampalona roster, part 2 (artillery and the air arm)

Fourteen more vehicles of Pampalona's own replace the placeholder gunships: two artillery pieces and twelve aircraft
(`src/entities/models/pampalona-air.js` for the aircraft, `pampalona.js` for the PiM142 and PiM109A7). Each takes its
Torsa counterpart's class: PiM142 `grad`, PiM109A7 `howitzer`, PHA-64 `attackheli`, PHUT-60 and PHU-72
`transportheli`, PHA-1Z `gunship`, PHAREC-6 `reconheli`, PHT-53K `heavyheli`, PAN-10 `strikejet`, FP-35 `fighter`,
FP-22 `fighter2`, FP-16 `fighter3`, PAN-1K `lightattack`, PAN-27J `transportplane`. The list with weapons is in
`docs/GAME.md` section 5.2.

- **Pads and hangars by class.** Helipads and jet stands are laid out per class; the map generator matched them by
  roster key, so a Pampalona aircraft would have fallen through to a reserve pad. It now matches by class: every
  Pampalona aircraft parks in the mirror image of its Torsa counterpart's slot (all 50 Pampalona spawns placed).
- **Models.** Built on the aircraft kit (`heliBody`, `jetCockpit` and the store helpers, now exported from
  `aircraft-models.js`): furnished glazed flight decks and cabins, tandem attack cockpits (a second panel and sight
  for the front seat), ejection-seat cockpits under the jets' canopies, the PHT-53K's and PAN-27J's rear ramps (the
  PAN-27J keeps the Il-212's hold, colliders and ramp deck, so troops and a light vehicle load the same way),
  propellers spinning about the forward axis on the turboprops, stores placed where each mount's muzzles are.
- **Taildragger.** The PAN-1K's steerable wheel is its tail wheel; a steered wheel behind the centre now turns the
  other way for the same turn (`stepWheels`), so it taxis like a nose-wheel aircraft.
- **Weapons.** Derived as in part 1: 227 mm GMLRS (6-round pod), 155 mm M284, 30 mm M230, 20 mm M197, 30 mm GAU-8,
  25 mm GAU-22, 20 mm M61A2, M134, 12.7 mm GAU-21 and GAU-19, Hydra 70 (19- and 7-tube), APKWS, Mk 82, GBU-32, AIM-120,
  AIM-9X, each with its ammunition profile and stowage entry.
- **Tests.** smoke-sim covers the 14 new keys (`npm test`: 280 PASS). The e2e boards the PHA-64, PAN-10 and PAN-1K
  (the placeholder `heli` is gone).

### Measured (bots only, 10 simulated minutes)

Highest altitude above the ground reached by each aircraft, same seed and window:

| Pampalona | max AGL | Torsa | max AGL |
|---|---|---|---|
| PHA-64 ×2 | 72 / 72 m | Ka-52 ×2 | 72 / 73 m |
| PHA-1Z | 72 m | Mi-17 | 71 m |
| PHUT-60 | 35 m | Mi-8 ×2 | on the pad |
| PHT-53K | 42 m | Mi-26 | 38 m |
| FP-22 | 299 m | Su-27 | taxiing |
| PAN-1K | 227 m | Yak-130 | on the stand |
| PAN-10, FP-16 | taxiing (airborne in a second run) | Su-25 | 252 m |
| FP-35, PAN-27J | taxiing | Su-30, MiG-31, Il-212 | taxiing |

Jets leave one at a time through the runway queue, so in ten minutes each side gets a few of its jets up; which ones
varies between runs. No errors in either run.

## Deadlocks, vehicle action, stalled operations, physics fixes

Playtest report: the front deadlocks; a Mi-26 got stuck in a tree and a Kurganets-25 clipped into the floor; vehicle
action is low; operations, special operations above all, stall. Measured with `tools/balance-report.mjs` (bots
only, 20 minutes, seeds 1 and 2), which now also prints the armour / aircraft share of crewed time spent engaged or
parked, the stalemate counters, special-operation results and watchdog trips, and the commanders' main-effort notes.

### Why the front froze

Instrumented at 13 minutes (`army probe`): each side had ~50 soldiers in vehicles and ~50 on foot. Of those on foot,
about 12 were special forces on standby, about 12 were building minefields, trenches and MG nests (held for the
build), most of the rest were garrisons, and none were free to attack. Every candidate operation was declined for
resources. A quick capture only counted free squads within 450 m, a major one needed four completely free soldiers,
and garrisons were only released where a flag had two squads. Attacks that did launch were too thin and ended
"stalled, held up" about 60 m from the flag. The capture rule (nothing moves below 3:1 inside a contested circle)
added to it.

### Changes (the same rule for both sides)

| Area | Change |
|---|---|
| Capture rule | A contested circle progresses from 1.5:1 local power, at 0.10× rising to 0.35× at 3:1 and 0.50× from 5:1 (`overrunRate`) |
| Stalemate | No flip for 3 min → a main-effort flag for up to 5 min, announced. Concentration: always a slot, full 3:1, up to 70 % of the army, rear garrisons released (even a flag's only squad), the least valuable other attack called off when the main effort cannot be resourced (one per 30 s), two armour minimum, reinforced once when held up, 120 s stall allowance, final assault at 2/3 of the believed defence, free squads do not dig in and one build per side |
| Armour | Every assault takes armour; secures take it against a real defence. Idle armour on a quiet front (every other vehicle, all in a stalemate) takes support-by-fire positions 110–190 m from the enemy's nearest front flag |
| Air | Idle strike jets / attack helicopters (parked or loitering 30 s) self-task CAS every 20 s on vehicles or groups of 3+ infantry |
| Special ops | Stage budgets, progress watchdog (75 s), 15-min ceiling, 2-min cap on waiting for darkness, a helicopter that has not come in 2 min is released, a second closer look (140 m) before "target not found"; no targets inside the enemy's walled base (before its siege) or beyond 1.1 km |
| Standard ops | 150 s cap on waiting for a time window |
| Logistic runs | No progress toward the destination for 150 s: the job is handed back (ticket released, supply run turns home) |
| Physics | Heightfield at 2 m (was 4 m): its triangles cut the corners of flattened pads, garage floors and road cuts by up to 0.9 m and vehicles sank into the drawn floor; now within 4 cm everywhere, no measurable cost (1.01 vs 1.04 ms per physics step). Aircraft below 14 m fell trees under their footprint, so a helicopter cannot hang on a trunk |

### Measured

| | Baseline (seed 1) | After (seed 1) | After (seed 2) |
|---|---|---|---|
| Armour crewed time engaged / parked | — (PARKED was the most common mode) | 51 % / 2 % | 49 % / 3 % |
| Aircraft engaged / parked | — | 23 % / 12 % | 30 % / 6 % |
| Self-tasked CAS sorties | 0 | 36 | 44 |
| Special ops finished vs hung | all 8 aimed at mobile launchers deep in the enemy base, "target not found" | every one closes (watchdog 14 trips); 2 succeeded | every one closes; 1 succeeded |
| Main efforts that fell | — | KILO (733 s) | MIKE (714 s) |
| Flag events in 20 min | 22 | 15 | 16 |
| Errors | 0 | 0 | 0 |

The deadlock is reduced, not gone. Main efforts now launch, mass and take their flag, but each side has only ~60
infantry after vehicle crews (the 40 % crew cap), and holding seven flags uses most of them, so late-game flips stay
rare. Raising the infantry share (fewer crewed vehicles, or a lower crew cap) is the remaining lever. It is a roster
decision rather than an AI fix.

The Kurganets-25 sinking could not be reproduced on open ground (every vehicle rests exactly at its ride height);
the 4 m heightfield under pads and garage floors is the cause this fixes.

## Opportunists and the three-flag endgame

Playtest report: squads walk past flags they could clearly take, which leaves flags uncaptured and feeds the
deadlocks. Change request: the endgame starts when one side leads by three flags.

- **Opportunism** (`Commander.opportunity`, `vehicleOpportunity`). The commander re-issues orders every think, so the
  check sits in its per-squad tasking:
  - Who: free squads, reserves, squads of an operation still forming up or moving up, and garrisons of a quiet flag.
  - When: a flag that is not ours lies within 160 m, and we (the squad plus ours already in the circle) are at least
    twice the believed defence and twice the enemy in the circle.
  - What: the squad attacks it and resumes its task once the flag is ours, under heavy fire, found held, or after
    75 s.
  - Armour not in an assault drives onto an empty flag within 150 m when no enemy anti-tank team has been seen near it.
  - Counters: `stats.opportunities`, `opportunityTaken`, `vehOpportunities`; balance-report prints them.
- **Endgame**: a base is exposed after its side trails by `SIEGE_MARGIN` (3) or more objectives for 20 s, and the
  siege lifts as soon as the gap is below three (`capture.js`). HUD and commander texts follow. `endgame-test.mjs`
  starts the losing side two behind and drops it to three or four behind (natural captures are frozen while the test
  holds the flag map). Its barrage cluster now stands outside the base wall; it had stood inside, where the barrage
  never falls, and passed only because the whole siege force used to crowd the base.
- **Armour on empty neutral flags**: armour not in an assault also drives up to 500 m for an empty neutral flag, and a
  direct capture with no spare infantry now goes with a vehicle instead of being cancelled ("nobody available").

Measured (bots only, 20 minutes, seeds 1 / 2): squads took a flag in passing 3–5 / 2–3 times per side, armour made
31–51 / 32 opportunistic drives per side; flag events 20 / 14; no errors. After the opening, every flag is owned and
garrisoned within about six minutes, so there are few undefended flags left to take in passing. The front then moves
through the stalemate main effort, at the pace the thin infantry allows (see the deadlock section).


## Major Milestone 1: 250 v 250

Blueprint: 250 v 250 with every soldier on the same Q1–Q6 gate and Micro-MLP (no camera-distance cognitive LOD), a
1.75 ms AI-step median, destructive capability assessment, a naming registry with 34 ↔ 34 parity, the radio UI,
Clean Feed and entitlement stubs, a stylised graphics pass with no floating parts, and two optimisation stages.
Quarantined (not implemented): 500 v 500, the respawn overhaul, AnatomyModule / active ragdoll / 70-30 recoil, naval
vessels and conversational dialogue, the 2K22 Tunguska.

### Scale and capacities

> **Superseded:** the arrays hold 2,048 soldiers, the observation board 384 records a side.

| | MM1 |
|---|---|
| Active soldiers | 500 (`MAX_SOLDIERS`, = Micro-MLP `MAX_SLOTS`; its 326,280-byte buffer is now fully used, no layout change) |
| Permadeath reserves | 50 per side (`STRATEGIC_RESERVE_PER_SIDE`), ids 500–599 (`SOLDIER_CAPACITY` 600), outside the MLP (neutral 1×) |
| Battalions | 16 slots, 8 active per side (`ACTIVE_BATTALIONS_PER_SIDE`) |
| ObservationBoard / StimulusEvent ring | 256 records / 512 events per side |
| Per-soldier typed arrays | sized to `SOLDIER_CAPACITY` once (perception memory, investigation, medical, social, field ops, ballistics) |

### The 1.75 ms AI step

Measured with `tools/mm1-report.mjs`: 250 v 250, bots only, rendering off, `_simulate(1/60)` (the budget is per
60 Hz frame; `MM1_HZ=30` reproduces the M5 method), the median and p95 of every frame's AI step after the first 30 s.
`performance.now()` is coarsened to 0.1 ms in the browser, so medians read 1.7 / 1.8.

| Change | Where | Effect |
|---|---|---|
| Per-side spatial grids (soldiers + crewed vehicles of one side); perception queries the enemy grid only | `director.ts`, `perception-utility.ts` | no friendly candidates to reject one by one |
| Vehicle avoidance, roadkill and traffic checks on the grids instead of the whole vehicle / soldier lists | `vehicle-pilot.js`, `game.js`, `ai-agent.js` | `_roadkill` 1.16 → 0.07 ms |
| Path cache (4 m start, 2 m goal, flags; 512 slots, 4 s) and a smaller corridor-free retry budget | `navigation.js` | navigation 3.1 → 0.8–1.1 ms (outside the AI step) |
| Actuator cadence by activity (pilots below 25 m every frame; firing / engaged / manoeuvring 30 Hz; aiming, moving, open road 20 Hz; idle, parked 15 Hz), each update given its elapsed time | `director.ts` | actuators 1.3 → ~0.8 ms |
| Cheap rejects before concealment (range, field of view) | `perception-utility.ts` | perception −15 % |
| Passengers sealed in a hull skip the perception sweep | `director.ts` | |
| Terrain occlusion by heightmap march (2 m samples) before a props-only Rapier ray; the heightfield moved to its own collision group | `physics.js` | rays ~20 µs → ~6 µs; 99.8 % agreement with the old ray on 4,000 real pairs |
| Grids rebuilt every other frame (16 m cells; every query has ≥ 2 m margin) | `director.ts` | |
| Vehicle controller ticks by a fractional accumulator (exactly 4 Hz per vehicle) | `vehicle-orchestrator.ts` | |
| LoS ray budget 20–48 per frame by headcount, halved while the step is over 1.75 ms | `director.ts` | |

The Micro-MLP forward pass now runs once a second per soldier (was 0.5 s), from pre-built per-slot views (no
`subarray` per decision). This made no measurable difference to the step.

**Verification** (`tools/mm1-report.mjs`, 250 v 250, AI step per 60 Hz frame, after the first 30 s):

| Run | Median | Mean | p95 | Whole simulation step (median) | Errors |
|---|---|---|---|---|---|
| Seed 2, 150 s, learning off | 1.5 ms | 1.64 ms | 2.7 ms | 5.3 ms | none |
| Seed 3, 150 s, learning off | 1.4 ms | 1.56 ms | 2.5 ms | 5.1 ms | none |
| Seed 1, 300 s, learning on | 1.9 ms | 2.03 ms | 3.3 ms | 6.4 ms | none |
| Seed 1, 300 s, learning off | 2.1 ms | 2.24 ms | 3.7 ms | 7.1 ms | none |

- **Starting point.** At the start of MM1 the step was 4.2 ms, measured the M5 way (30 Hz frames, at 90–120 s).
- **Budget not met in every battle.** The 1.75 ms median holds in the 150 s windows. It does not hold in seed 1's
  busier 300 s window, with or without learning.
  - In one 300 s run, 90 of the 100 reservists had been committed, so about 590 soldiers were active.
  - There is no single hotspot left. With the split instrumentation, the parts are: soldiers' actuators ~0.4 ms,
    tactics ~0.4 ms, perception ~0.35 ms, drivers ~0.3 ms, the vehicle orchestrator ~0.2 ms and pilots ~0.2 ms.
- **What did not work.** A load-adaptive actuator budget (non-urgent updates slip a frame past 1.45 ms) was tried
  and reverted. The work before the actuators already exceeded the threshold, so it only starved updates.
- **Startup geometry sync** (seed 1):
  - 279 buildings, 17,404 colliders, 421 ground doors, 101 multi-storey buildings with floor grids, 0 repairs needed.
- **Destructive capability over 300 s** (seed 1, learning on):
  - ρ classifications: 2,221 ineffective, 844 module hunting, 2,142 decisive.
  - Infantry: 81 small-arms holds, 21 designations, 8 breaks of contact, 73 ambush holds, 3 smoke screens.
  - Vehicle guns: 3 futile mounts held, 17 module-hunting engagements, 5 wall-bangs.
  - Fire missions: 16 accepted, 100 declined as disproportionate.
  - No CQB breach occurred in these windows. The breach is proven end to end by the probe instead: both the charge
    and the IFV cannon hole the wall and add a nav portal.

### Destructive capability assessment (`src/ai/capability.ts`)

- **ρ_pen = P(d) / T_eff.**
  - P(d) is `penetrationAt` from `ballistics.ts`.
  - T_eff is the armour of the face the shooter sees: front, side or rear, from the hull heading (±40° / ±140°). It
    is the weaker of the hull and turret figures, times the material multiplier (composite: CE 1.3×), plus ERA
    (110 mm against kinetic rounds, 380 mm against HEAT).
  - The armour profiles live outside the AI's type-checked tree, so the game hands the lookup over at start-up
    (`setArmourSource`).
- **Infantry** (tactical layer):
  - ρ < 0.65 over everything the soldier carries:
    - ENGAGE and SUPPRESS are zeroed, and the rifle is held: `FUTILE_UNTIL` forces fire mode 0 unless the launcher
      is the chosen weapon.
    - He designates the vehicle (a recon report, an ARMOUR observation and a CAS request, once per 20 s).
    - If it is closing (its front toward him, within 160 m), he pops smoke within 110 m and breaks contact within
      90 m (RETREAT 0.72).
    - Otherwise he holds the ambush (TAKE_COVER 0.58).
  - 0.65 ≤ ρ < 1.05: module hunting. `MODULE_AIM` moves the aim point to the drive sprocket or idler from the
    side, the engine deck from behind, or the optics from the front. AT gunners facing the front ambush for a
    flank shot.
  - ρ ≥ 1.05 with the launcher: ENGAGE is lifted to 0.62.
- **Vehicle gunners**:
  - `canHurt` drops ground hulls the gun cannot perforate from its position, so the crew picks another target.
  - `pickMount` weights each mount by the ρ utility (0 / 0.55 / 1.15).
  - `operateMount` keeps the gun laid but does not fire futile rounds.
- **Wall-bang**: when the first obstacle on a blocked line of fire is a prop or building whose packed armour the
  round beats (`wallResidual`), the line counts as open.
- **Deliberate breach** (`field-ops.js _breachWall`):
  - A hot brick or concrete building being cleared gets a hole in the face toward the squad, 2.5 m clear of corners
    and doors.
  - A crewed friendly IFV or MBT within 350 m with a breaching gun and a line to the wall fires on it, through the
    siege mechanism; `pickSiegeMount` now accepts autocannon HE-I with splash. Otherwise the breacher (or a sapper
    or engineer) takes a `BREACH_WALL` duty: plant for 3 s, a 5 s fuze, then 420 points of voxel damage at r 2.4.
  - Once the building's `voxRev` moves, the hole is added to `b.breaches`; `buildingPortals` returns breaches as
    doors, and navigation re-stamps the building.
  - Steel sheds are excluded: they do not voxelise.
- **Ordnance proportionality** (`vehicle-orchestrator.ts take`, FIRE_MISSION):
  - A battery's largest filler sets its class: tube or light rocket (< 18 kg), MLRS (< 80 kg), or heavy.
  - Each class needs a minimum target value: 1, 4 or 9.
  - Target value is what the side's ObservationBoard holds within 70 m (infantry 1, AT 1.5, light vehicle 2.5,
    armour 5, aircraft 3, × estimated count), plus 6 for each radar, SAM, SPAAG or battery seen there, plus 5 for an
    enemy checkpoint, plus 3 for priority-3 missions.
  - A disproportionate mission fails Q3 and is handed back for lighter assets.
- Tests: `tools/mm1-tests.mjs`. Probe (breach end to end, charge and cannon): `tools/_breachprobe.mjs`, which is
  local only.

### Naming registry and parity (`src/data/naming-registry.ts`)

- `VehicleRegistry` maps each key to a name, label and callsign; `WeaponRegistry` maps each id to a name.
- `applyNamingRegistry` runs once at start-up, onto `def.label` / `weapon.name`, which every HUD, radio and log line
  already reads. Simulation ids, classes, armour and ballistics are untouched.
- `PARITY` lists the 34 rows.
- Torsa gained `mi8r`: the Mi-8 airframe (`model: 'transportheli'`) on the recon class, with its own armour profile.
  The Sprut-SD (`lt`) left the roster: its slots went to a T-80U and a Kurganets-25.
- Tests:
  - every def and weapon is named;
  - 34 distinct keys per side;
  - every key is a def of its faction with its own armour profile;
  - both rosters field exactly their 34.

### Radio UI, Clean Feed, entitlements

- **Radio cards**: `radio-log.js push` now records:
  - where the call is about (the message's x / z, else the speaker's position);
  - its net (command / ops, air, ground, logistics / engineers, squad, from the channel and intent);
  - its outcome: ACCEPTED, ENROUTE, DENIED, COMPLETED, ABORTED or MAYDAY.
- **`src/ui/radio-ui.ts`** replaces the old panel.
  - Taps are routed through `elementsFromPoint` on `[data-act]`, because the touch layer sits above the HUD.
  - Orders publish into `radio-bus.ts` as the player. Their cards track the message state (OPEN → CLAIMED →
    DONE / FREE, or 60 s with no taker).
  - The duplicate bus-wrapper line is muted for the player's own orders.
- **Comm nodes**: `commFactor` = the side's radar trucks plus COMMUNICATION checkpoints standing ÷ the most it has
  had. Below 0.67, grids coarsen to 300 m and below 0.34 to 1 km; latency is (1 − f) × 8 s.
- **Clean Feed**: `body.clean-feed` hides `#hud`, `#ops` and the touch buttons.
- **Entitlements**: `src/core/entitlements.ts` holds stubs only (URL flag `?ent=`).

### Graphics, models, rebake sync

- **`render.stylize(material, k)`**: a sky-tinted fresnel rim (strength `RIM_K` as a define, so programs do not
  collide). Strengths: soldiers 0.38, vehicles 0.26, props 0.14; terrain none. Its colour follows the hemisphere
  light in `setLighting`.
- **`weldFloaters`** (`models/kit.js`): boxes each piece, joins pieces that touch within 8 cm, and treats the ground
  as a connector for ground vehicles. Each detached cluster gets one dark-steel bracket across the shortest gap
  (up to 1.6 m).
  - Turret and gun pieces are welded in their own frames, anchored to the hull and, for gun pieces, to the turret.
  - Mounts can share one parts list (twin door guns), so brackets go on copies.
  - Results are cached per model.
  - `tools/floating-parts.mjs`: 75 / 75 models clean with 72 brackets. Before the brackets, 31 models had floating
    pieces, e.g. helicopter tail wheels with no strut, truck side tanks, smoke dischargers and missile pods.
- **`game.geometrySync()`** (end of loading): for every standing building it checks colliders (rebuilt if missing),
  that every building with ground-floor doors has nav portals (re-stamped if not), floor grids for multi-storey
  buildings, voxel destruction and the cover grid. The result is in `game.syncReport` and in the MM1 report.

### Optimisation stages

- **Stage 1**:
  - The AI-step work above.
  - Ground respawns: one per depot lane (4 lanes per side, by id) per 2.5 s; a deferred one re-queues in 1–2 s.
  - Bridge yielding: a hull at a bridge end, heading on, waits while oncoming traffic too wide to pass is on the
    deck. After 10 s it goes anyway, so neither end can hold forever.
  - Runway departures already go in 4–6 s batches (air-traffic.js).
- **Stage 2**:
  - At most 6 dynamic lights: lamp pool 3, headlight spots 2, shared blast / rocket flash 1.
  - At most 32 fire sites; debris 3,000; voxel rebakes 0.35 ms per frame; pixel ratio ≤ 2×; the existing
    frame-time resolution governor.
  - Context loss: the page no longer reloads. The loop stops and the match pauses. On restore, three.js rebuilds
    its GL state, materials are flagged for recompilation, and the loop restarts.
  - A latent M5 bug was fixed: the voxel restore handler queued chunk indices instead of chunk objects into the
    streaming manager's dirty set, which threw on every frame after a restore.
  - Checked with `WEBGL_lose_context`: the match resumes rendering with no errors.

## Role audit: does every role do its job?

`tools/role-audit.mjs [seconds] [simseed]` (after `npm run build`) runs a bots-only match and samples every soldier
once a second: action, field duty, build job, seat, elevation, distance to the nearest enemy and to his squad. It
also hooks the role systems (kills and their range, recon reports with confidence / uncertainty / identity, builds,
mines, heals, repairs, drags, prisoners, extraction calls, mortar rounds) and prints a scorecard per role.

### Found and fixed

- **Medics** only treated their own squad, within 35 m, and never under fire, so downed men bled out (57 down,
  5 revived, 38 bled out in a 10-minute match). Now a medic takes any wounded friendly within 70 m, a downed man
  first, and crawls to him under moderate fire (Q3 holds to 0.8 suppression). With a free ambulance within about a
  minute he leaves the man stabilised on the ground for the litter (tourniquet, 3 minutes); otherwise he patches him
  up to walk. Treating a downed or badly wounded man, he asks for evacuation (`medical.js medicCall`): the grid
  becomes his side's MEDEVAC priority for two minutes and the call goes out on the ground net in his own words.
- **MEDEVAC** ambulances drove to casualties who would bleed out long before they arrived and loaded nobody. A run
  now goes only where the casualty's remaining time covers the drive, and a run that makes no headway for 25 s is
  handed back (`medevacStuck`) so a freer ambulance can take it.
- **Mortar bearer**: the gunner looked for his bearer by the wrong skin (13, the second SF team, instead of 14), so
  rounds were never fed. Fixed.
- **Sappers** had a cope-cage duty and an armour bonus for it, but nothing ever offered it, and the sandbag build
  was never started. Sappers now weld cages onto halted friendly medium / heavy armour within 120 m
  (`_copeCages`, 8 s at the hull), and squads holding ground raise sandbag rings (sappers, else engineers), which
  give cover. The mine cap is 320 (it was reached at 200 every match).
- **Recon intel** named the exact enemy unit on nearly every report and counted the whole enemy squad around the
  target, seen or not. Strength is now estimated from the men the observer actually sees (scaled up for those
  likely hidden), identity resolves only with a chance that falls with range and concealment, the plotted
  position is off by up to the uncertainty radius, and confidence drops for half-hidden targets.
- **Scouts** stayed with their squad like riflemen. Every ~12 s each scout on foot weighs his own observation post
  80–200 m out toward the objective, the nearest enemy flag or the freshest enemy observation (height,
  foliage, standoff from known enemies), on his own lane when the squad has two; he goes there crouched with
  weapons tight and lies up to watch (`Duty.RECON_OP`).
- **Combat mechanics**: 12 in the whole army, 10 of them labelled aviation by a squad-parity quirk, all fighting
  with their squads. The second line squad now carries one (23 in all, every third an aviation mechanic), and they
  take station (`Duty.MECH_POST`): ground mechanics at the owned supply zone or checkpoint nearest the front that is
  not under attack (three to a post), aviation mechanics with our landed aircraft. Vehicles going for repairs head
  for a manned post first.
- **Breachers** only worked buildings of two or more upper floors with enemies the squad itself had seen. Now any
  building with an upper floor qualifies, enemies seen there by anyone on our side count, and a building at an
  enemy-held objective is cleared whether or not the street layout counts as CQB.
- **Special forces**: strategic reservists were mustered into the SF role (the reserve squads ran through the same
  role table with a small infantry count), so 40 men wore SF kit instead of the four named teams' 24.

### Measured (10-minute matches, seeds 1 / 7, before → after)

| | Seed 1 | Seed 7 |
|---|---|---|
| Downed men revived / bled out | 5 / 38 → 1 / 21 (40 downed, was 57) | 2 / 33 → 18 / 12 |
| MEDEVAC litters loaded | 0 → 2 | 0 → 1 |
| Cope cages welded | 0 → 5 | 0 → 8 |
| Sandbag rings | 0 → 38 | 0 → 40 |
| Mortar rounds | 64 → 83 | 62 → 80 |
| Recon reports naming the unit | 99.8 % → 71 % | 99.8 % → 79 % |
| Scout distance from his squad (median) | 43 m → 75 m | 39 m → 74 m |
| Mechanics on station (share of samples) | 0 → 81 % | 0 → 79 % |

Not yet: an ambulance seldom completes a delivery inside ten minutes (the drive back to a hospital is long);
mechanics are on station but few vehicles come in for repairs (most are destroyed outright or keep fighting above
half health); special operations still rarely finish; shock troopers and marksmen behave much like riflemen (no
seeking of high ground for marksmen, no siege / POW role for shock troopers beyond what the squad does).

### Second pass: tank desant mechanics, marksmen, shock troopers, special operations

- **Tank desant mechanics.** Combat mechanics are mustered in turn as field (repair post), desant and aviation
  mechanics. A desant mechanic rides on the deck of the nearest crewed MBT / heavy / light tank of his side that has
  none (`vehicle-orchestrator.ts mechanicDesant`, a rider seat ticket). When his tank is damaged (below 90 % or a
  module knocked out) and halted with no enemy on it, he climbs down and repairs it while the tank waits (up to
  30 s at a time), then climbs back on; his tank lost, he picks another or takes a post. Measured: 7–16 mechanics
  assigned per 10-minute match, riding ~35 % of the time; 3 field repairs of their own tank in 20 minutes.
- **Marksmen** weigh overwatch posts like snipers (upper floors, roofs, watchtowers, ridges) but closer in (within
  420 m of what they watch, at most 260 m of walking) and never more than 150 m from their squad. Overwatch rose
  from ~1 % to 41–52 % of their time; elevated 1–3 % → 4–6 %.
- **Shock troopers** weigh on the enemy's nerve: each one seen pressing within 80 m of an enemy squad drains its
  morale (0.006/s, two at most), and an enemy shock trooper within 40 m counts double in a cornered soldier's odds
  when he weighs surrender.
- **Special operations** stalled in REPLANNING: a team spotted 400–1,400 m from its target went loud from there,
  and "loud" was an ATTACK order whose planner stops at an assembly area. Now detection only forces a change of plan
  within 300 m of the target (or when outnumbered 3:1, which still goes to ground), and going loud is a straight
  move onto the target. 20-minute match (seed 3): 2 of 7 operations completed (before: 0 of 8 in two 10-minute
  matches).

### Third pass: SF hiding loop, mortar spread

- **SF hiding ↔ moving loop.** When the odds hovered near 3:1, a team spotted on the approach flipped between HOLDING and LOCATING every few seconds. Now, for 40 s after leaving cover, a sighting only sends the team back to ground when the odds are 5:1 or worse. A team driven to ground a fourth time breaks off ("compromised on every approach", stat `blown`). Seed 1, 600 s: holds went from 4 to 0. Completions are now limited by infiltration stalls in LOCATING (the watchdog sends the team in direct), not by hiding.
- **Mortar spread.** The gunner looked only at the single biggest cluster on the board. If friendlies were within 45 m of it, or it was masked, the tube stayed silent all tick. Now the gunner ranks the top six clusters and fires on the first one that is clear. Rounds per 600 s: seed 1 went from 12 to 136, and seed 7 from about 80 to 100. New probe counters: `mortarNoTarget`, `mortarNotSet` (not in the MORTAR action), `mortarDry`.
- **`StructureSystem.near`** returns an empty list instead of `undefined` for an empty or invalid cell. Before, a NaN coordinate crashed `masked()`.

### Fourth pass: remaining role gaps

Every rule here is the same for both sides. Behaviour comes out of the existing deliberation gates, duty offers and the side's observation board. No side gets a bonus, and nothing reads the enemy's true positions.

- **SF on the move.** A squad holding fire for concealment now returns fire once it is under effective fire (suppression > 0.45). Before, it could only take cover until its morale broke. This rule applies to every squad. An on-foot infiltration gets `max(300 s, route / 2.8 m/s + 60 s)` before the watchdog sends it in direct; walking 1.4 km takes longer than the old flat 300 s. SF completions across seeds 1, 3 and 7 (20 min) went from 2 to 4 of 23 operations. `tools/sf-trace.mjs` traces teams on the move.
- **SF composition.** Slot 4 is now `Profile.SF_SNIPER` (SV-98, suppressed, ghillie). From on-site contemplation to execution, he takes an overwatch post on the target within 350 m of his team. At launch, a team is bundled to its operation's size (`SF_SIZE`, 5–9 by type) from the sister team on standby. Borrowed men go home afterwards. Squad capacity went from 8 to 9. Observed sizes: 5–8.
- **Hedgehogs** (`Build.HEDGEHOGS`, sappers). A hedgehog line is built only where the side's board has a vehicle or armour observation within 700 m. Five steel hedgehogs (colliders) block one vehicle-only nav obstacle, so every vehicle's routes bend round the line, while infantry pass through. Typically 8–12 lines per 10-minute match, built by both sides.
- **Mortar teams** are 3 men: a gunner and two bearers (3.5 s a round). Transports pick up mortar squads first, from 250 m.
- **IMR-2 with engineers.** An IMR-2 attaches to an engineer squad and switches to whichever engineer squad is digging. Beside a trench, checkpoint or barracks it doubles the work rate. It is released when a launcher or gun is laid on it, or when enemy heavy armour is in sight.
- **Crew ↔ infantry talk-on.** Every 2 s, a vehicle and the squad it supports, carries or has riding on it pass each other contacts seen in the last 4 s, as last-known positions. That comes to about 2,000 exchanges per 10-minute match.

Runs of the same seed are not bit-identical in the browser probe, so single-run numbers vary. Compare several runs.

### Fifth pass: aviation (airfield graph, CAS, ProNav AAMs, SPAAG)

The same rules apply to both sides: same weapons, same tower and same graph builder. Nothing reads the enemy's true positions except a seeker or radar inside its own envelope.

- **Airfield graph** (`src/ai/airfield-graph.js`, built in `world/base.js`): each home runway carries a socket graph. Nodes are thresholds, runway entries, taxiway junctions, hangar doors and stands (23 per home field). A bare strip (GOLF, NOVEMBER) gets a derived graph: thresholds, an entry about every 110 m, a junction and an apron.
  - `departurePlan` picks the entry with the shortest taxi that still leaves the aircraft's take-off run plus 50 m ahead. That gives an intersection departure when one qualifies, otherwise a threshold.
  - `taxiInRoute` picks the runway exit with the shortest path to the stand.
  - `towRoute` gives ground-crew tow paths. No taxi coordinates are hard-coded.
- **No teleports on the ground.**
  - Stand parking, pushback and the 90 s stuck rule are now tows (`tugStep`, `vehicle.tugTo`): 1.2–3 m/s with render interpolation, replacing the old snaps.
  - Soldiers dodge taxiing aircraft and wait at the dodge point (`dodgeHold`).
- **Tower.** The runway rules:
  - **Clearance.** An aircraft taxis out to the hold-short point without a clearance. It holds on the taxiway line, with its wings clear of the runway corridor. The runway is given only to an aircraft that is ready there (`mayDepart(v, ready)`). Before, the next aircraft in the queue held the runway for its whole taxi or loading, which allowed about one departure a minute.
  - **Release.** The runway is released once the departure is rolling above 20 m/s, but never while the aircraft still stands on the strip.
  - **Second departure.** One intersection departure may also go (`sub`) in two cases:
    - while a transport loads at the threshold, if its whole roll leads away from the transport;
    - while the aircraft cleared to land is still more than 1.4 km out.
  - **Rolling merge.** An intersection departure joins the runway 40 m down the take-off direction, in one curve.
  - **Ground pivot.** The pivot is held at 0.45 rad/s. Before, the main gear's side friction left it at about 0.07 rad/s.
- **Ground deadlocks found by the audit's snapshots** (`snaps`, every 100 s):
  - **Soldiers under a transport's wing.** Men dodging a transport now get time enough to walk out from under its 12 m wing. An aircraft held by someone standing in its path also makes them dodge.
  - **Edge holders.** The runway-ahead check ignores aircraft holding at the runway edge and anything past the runway end.
  - **Turning back and forth mid-strip.** A jet stopped mid-strip with too little runway either way backtracks to the nearer threshold.
  - **Wandering on the strip.** A route that has not lined up after 50 s on the strip is given up.
  - **Wait for landers.** A departure waits only for the lander the tower has cleared, not for one still in the circuit.
  - **Nose-to-nose pairs.** A queued aircraft is not towed back to its stand, unless it has been wedged nose to nose with another aircraft for 30 s. In that case one aircraft of the pair is towed after 35 s.
- **Shoot-look-shoot.** A launcher (AI or player) keeps at most two missiles in flight at one target. SAMs used to ripple their 12-round magazine at a single jet.
- **Flights.** Strike and fighter jets of a side pair up as 2-ships (`jetFlights`).
  - The wingman joins the lead's strike on an axis swung 40°, shoots at the lead's air target, and otherwise flies a slot 90 m to the side, 110 m back and 12 m up.
  - A jet with more than 20 % of its ordnance and fuel left takes the next CAS ticket within 2.6 km instead of loitering (`casChained`).
  - Otherwise it returns to base: `rtbOrdnance`, or the fuel limit.
- **4-stage CAS** (`src/ai/cas.js`):
  - **IP:** 320–480 m above ground. The run-in is planned at 2.2–2.8 km, but the 2.28 km map caps the IP offset at about 1–1.6 km: the axis is swung in 20° steps to keep the IP inside the map.
  - **Roll-in, then a dive** of 18–28°. The aim point takes in round time of flight, drop and target motion (CCIP).
  - **Release** at a slant range of 450 m to 0.9–1.35 km (`casRelease` gates the fixed guns).
  - **Egress:** 35° off the attack axis with flares, climbing above 260 m. The next pass swings the axis ±40°.
- **BFM** (`src/ai/bfm.js`), against a visible air target: defensive break, rolling scissors inside 450 m, high or low yo-yo, then lag, lead or pure pursuit.
- **AAMs** (`src/systems/missile-guidance.js`) use augmented proportional navigation (N 4).
  - **Flight:** 0.25 s rail clearance, then a 2.5–4.2 s boost. In the coast, drag grows with the square of the G pulled. A missile below 145 m/s stalls.
  - **Seeker gimbal:** ±45° IR, ±60° radar.
  - **IR seekers:** flares decoy them 35–65 % of the time (more from the rear aspect).
  - **Radar seekers:** chaff, beaming or notching, and ground clutter below 22 m.
  - **Fuze:** proximity, on the closest approach within the step.
- **SPAAG.** Gun mounts elevate from −5° to +85°.
  - **Reach:** 2.6 km against air targets on their own radar. With a cue from a crewed MRT-53 / 96L6E radar (`air-picture.js`) it is 3.5 km. Below 22 m the radar needs line of sight.
  - **Aiming:** a time-of-flight intercept on the target's lagged velocity. Inside 2.6 km a random lead cone is added (a barrage).
  - **Hits:** air hitscan rounds are resolved as a closest approach in the aircraft's frame (`combat._airShot`), replacing a ray that always missed a moving aircraft.
- **LTA.** An idle transport flies a standing resupply drop (`forwardDrop`) after 75 s with no job. The drop goes to the farthest held flag at least 1.2 km away with friendlies present and no enemies.
- **Hot loops** reuse preallocated scratch: `_lead`, `_fo`, `_airOpts` and the air picture's arrays.

Telemetry: three 600 s runs (seeds 1, 3 and 7).

| Measure | Result |
|---|---|
| Jet take-offs, team 0 v team 1 | 8 v 8, 15 v 9, 10 v 13; 63 in all. The first audits of this pass saw 5–14 per run. |
| Transport (LTA) sorties | 1–2 per side per 10 min |
| Departures | 23 intersection and 5–6 full-length per run. No fallbacks to the old fixed offsets. |
| Missiles fired, per run | 87–109 |
| Proximity-fuze kills, per run | 31–45 |
| Missile stalls, per run | 30–38 |
| Seeker countermeasure events, per run | flares 7–16, chaff 6–8, notch 3–5, clutter 4–10 |
| SPAAG elevation | up to 77° |
| SPAAG air kills, per run | 2–6 |
| CAS passes completed, per run | 1–4 (IP, roll-in, dive, release, egress with flares) |
| BFM modes seen | all five |

Attrition is high. SAMs kill most jets, and most sorties end in a loss rather than a landing. As a result `casChained`, `rtbOrdnance`, the forward-strip diversions and forward landings rarely or never fire. Runs of the same seed differ considerably.

`tools/air-audit.mjs <seconds> <seed>` prints the aviation telemetry: air kills by weapon, the cause and phase of each jet loss (`jetDeaths`), gun and missile counters, BFM modes, departures, CAS stages, tows, the air picture, sorties and losses per aircraft, and the ground-deadlock snapshots.

## Recovery: tow ropes, help calls, trenches

The old tow was a tether. Every frame it teleported the towed hull 6 m behind the tower, flat, with zero velocity (`towTo`). That snapped hulls into slopes, clipped them into the ground, and left them stuck where they were dropped. The teleport is gone.

**Rope physics** (`vehicle-damage.ts`: `attachTow` and `stepRopes`; `vehicles.js` fixed step)
- **The rope.** A rope joins two hitches: the tower's rear hitch (its front hooks when it stands nose-on) and the nearer end of the hull.
  - Each fixed step, a taut rope applies equal and opposite impulses at both hitches along the rope.
  - The impulse is a damped spring on the stretch, critically damped on the pair's reduced mass.
  - Tension is capped at the rope's rated load: 1.6× what the tower can pull on its own.
  - A slack rope does nothing.
  - A rope stretched 6 m past its length parts (`ropeSnaps`) and is re-hooked.
- **No teleports.** Both bodies stay fully simulated, so a hull dragged out of a trench climbs the lip on its own wheels.
- **The towed hull.** Its brakes come off and its body cannot fall asleep (`vehicle._towed`).
- **Several ropes on one hull.** Their pulls add up.
- **Drawing.** Each rope is drawn as a four-segment cable hitch to hitch. It sags with its slack and is straight when taut.
- **Allocation.** Ropes come from a pool of 24; the solver allocates nothing.

**Help calls** (`VehicleOrchestrator.requestRecovery`)
- **Who calls.**
  - The pilot calls when its hull is stuck at the same spot for the third time, or for the second time in a trench cell (`callTow`).
  - A mobility kill calls at once.
- **Way out.**
  - A stuck hull is pulled out the way it came if the ground there is open. Otherwise forward, then to either side.
  - An immobilised hull is pulled toward the nearest repair point.
- **Pull needed (`towNeed`).** The hull's dead-brake rolling cap (0.35 × brake force). A bellied hull adds a third of its weight.
- **Pull available (`towPull`).** A tower pulls 0.8 × its engine force or its traction, whichever is lower.
- **Choosing helpers.**
  - Free friendly tow vehicles are sent nearest first until their combined pull covers the need, up to three.
  - A tower lighter than 35 % of the hull is never sent.
  - A squad's empty vehicle within 200 m may help.
  - A stuck hull gets 8 s to rock itself free before anyone leaves their duties.
  - If nobody is free, the request asks again every 10 s.
- **Cancellation.** Before any rope is on, the request is called off if the hull:
  - drives 8 m clear;
  - is rolling with its stuck count reset;
  - has had no stuck event for 25 s (it stopped trying);
  - or, if immobilised, is repaired where it stands.
- **Success and failure.**
  - A stuck hull dragged 12 m clear is freed (`recovFreed`).
  - An immobilised hull is delivered within 25 m of the repair point.
  - Requests give up after 4 minutes (stuck) or 7 minutes (tow).
- **The helper's routine** (`ctlTow`):
  1. Drive to a staging point out on the pull side. Helpers stand abreast, 4.5 m apart.
  2. Turn round so the tail faces the hull.
  3. Back up until the rear hitch is within 5 m of the hull, and hook on.
  4. Hold with the brakes on until the partners are hooked, or for 45 s.
  5. Pull together. A stuck hull goes straight out along the free way at up to 3.5 m/s. An immobilised one goes along the route to the repair point at up to 5 m/s.
  - A late helper whose hull is already moving with enough pull stands down (`recovSpare`).
- **Recovery driving** (`towDrive` in the pilot). Straight-line forward or reverse steering with no stuck reflexes. Towers on a rope also skip stuck reversing and detours (`towHooked`). A stuck hull with a live engine drives with the pull, forward or backing out. An immobilised hull sits in neutral.

**Trenches** (`navigation.js` `markTrench`)
- Each trench cell adds +14 to the vehicle route cost, so vehicle routes cross a trench belt only where there is no reasonable way round.
- `lineClear` (vehicles) fails across a trench cell, so string-pulled shortcuts and direct drives never cut across one.
- Infantry still prefer trench cells, as before.

**Telemetry.** `tools/tow-audit.mjs <seconds> <seed>` (`TOW_TRACE=1` adds a 5 s trace) reports:
- request, helper and outcome counters;
- rope counters;
- clipping samples, comparing each hull's centre with the terrain under it;
- the open requests.

At 60 s it also immobilises one crewed AI heavy tank per side.

Two 600 s runs (seeds 5 and 6):

| Measure | Result |
|---|---|
| Help requests | 170 and 148. About 85 % are stuck calls, and most are called off when the hull frees itself first. |
| Ropes hooked | 14 and 13 |
| Ropes in use at once | up to 5. Multi-rope samples: 251 and 473. |
| Forced heavy-tank recoveries (13.5 t) | dragged 500 m and 609 m by a Kamaz and an OST together, at about 2.3 m/s and about 30 kN each |
| Clipping samples (towed and untowed hulls) | 0 |
| Rope breaks | 8 and 2, all re-hooked |

The limit is helpers. Few tow-capable vehicles are free at any moment (`recovNoHelper` is 76–87 per run), so some stuck hulls wait out the full 4 minutes.


## Air war: airspace, missile defence, SEAD, measured outcomes

Aircraft used to fly straight while a missile chased them, die to SAMs ~40 s after take-off, and never deliver CAS.
This pass makes air power depend on the air picture, and it measures whether each sortie achieved anything, not just
whether it flew.

### Airspace and air superiority (`src/ai/airspace.js`)
- A 12×12 grid per team, updated at 1 Hz: `control` (own fighters +1, helicopters +0.4, ground AD), `hostile`,
  `work` (where strikes are flying) and `threats`. Known threats are enemy base SAM sites (always known), plus SAM (950 m)
  and SPAAG (650 m) vehicles once they are seen: on the observation board within 120 s, or revealed by an RWR lock
  (`reveal()` from the orchestrator's lock scan).
- Queries: `threatAt(team,x,z,kinds?)`, `coverBy`, `controlAt`, `capPoint` (a CAP station over contested sky,
  outside known SAM cover) and `steer` (a jet's path bends round known SAM rings).
- Fighters do not chase a target deep into known SAM cover (`noChase`, `bugOuts`). CAP stations come from `capPoint`,
  re-picked every 20 s. Strike jets hand back taskings under an enemy base SAM umbrella (`casHeld`).
- `report()` gives held/denied/contested percentages per team, plus superiority now.

### Missile defence (`src/ai/maws.js`)
- Missile warning: the reaction delay falls with skill (1.2 s → 0.6 s). Missiles beyond 6 km or with no closure are
  ignored.
- Jets:
  - **break** (time to impact < 2.6 s): perpendicular to the missile, away from its line, with flares.
  - **beam** against radar seekers: into the Doppler notch, descending, with chaff.
  - **drag** (tail-on dive) otherwise, or against a burnt-out missile.
- Helicopters run an `h`-prefixed set. Defending raises the assisted-flight envelope (`v._agile`: 6 g bank, faster roll),
  at an induced-drag cost.
- Missile model: a 0.2 s autopilot lag, a seeker track-rate limit (IR 0.4 rad/s, radar 0.35), and countermeasures that
  work better at short range (`cmRange`).
- The offline sim (scratchpad) gave undefended Pk ≈ 0.87 against a 6 g break ≈ 0.60.
- Radar ground launchers get no lock in the notch. A lock must be held before launch (radar 2.5 s, IR 1 s), so the
  RWR has time to warn.

### SAM emission control and SEAD (anti-radiation missiles)
- Mobile SAMs are command-guided: their missiles need the launcher's radar lit (`missile-guidance.js`, `radarOff`).
  The radar stays on while its missiles fly (`_guiding`). With the radar dark, the launcher cannot lock (`vehicle-pilot.js`).
- Strike jets carry two anti-radiation missiles (`arm` / `agm88`: 1.55 km range against the SAM's 1 km). The SEAD
  profile (`armSead` in the orchestrator):
  1. Run in on the emitter.
  2. Shoot from ~1.45 km while it radiates.
  3. Crank 70° off the line while the missile flies, then take the strike in through the gap.
  4. If the radar goes dark, hold at the edge of its envelope for up to 15 s.
- The ARM steers on the emitter while it radiates, and on the last emission point once it goes dark.
- About half of SAM crews hear the launch: they shut down and displace 90 m, dropping any missiles they are guiding
  (`armDark`). The rest keep radiating and take the hit.
- With no ARM left, the old dive-SEAD remains the fallback.

### Airfield flow
- Start-up gate (`atc.mayStart`): at most two aircraft per side taxiing out at once, 14 s apart (a scramble of an
  armed fighter with a target skips the spacing). No more whole-flight-line pushbacks.
- Climb-out: runway heading at ~12° and full power until 150 m AGL or 25 s, then the turn on course.
- PT3 helipads moved off the taxiway's extended line. Heavy helicopter rotors used to overhang the runway strip.
  `heliOnMovementArea` measures it.

### Ground vehicles: stuck per 100 km
- Stuck now means the wheels are turning but the hull is not moving: under 2.5 m displacement and under 1.5 m driven
  (|speed|·dt) in 3 s. Driving circles round an unreachable point is an orbit, which triggers a re-plan, not a reverse.
- Craters and trench cuts are pressed into the drawn heightfield, but not into the physics collider. Wheels read the
  full 0.9 m bowl and hung in the air while the hull sat on the original surface, so the vehicle lost traction and
  stopped dead: the biggest single cause of stuck vehicles. Wheels now use `terrain.driveHeight()`, the drawn surface
  held within ±0.3 m of the collider's (`freezePhysics()` keeps a snapshot when the collider is built).
- Mobility-killed hulls are not counted as stuck (recovery tows them).
- Poles and streetlights are on the vehicle nav layer (1.9 m margin). Pulling away at full lock or nose-up on a grade
  gets near-full throttle.
- Measured (seeds 1 and 3, 600 s): ~60–70 stuck per 100 km down to 26–36. The rest is mostly hull corners swiping
  trees, fences and walls on full-lock turns, and steep grades. Each stuck entry in the audit names what the hull was
  touching (`hit`).

### Measuring outcomes (`src/systems/air-ledger.js`, `tools/air-audit.mjs`)
- Per sortie: productive (kills, ordnance on target, troops delivered more than 300 m from home), landed or lost, and
  time aloft.
- Per missile: class, range at launch, outcome (hit / flares / chaff / notch / track-rate / stall / gimbal /
  radarOff), and whether the target defended it.
- Losses: phase of flight, altitude, threat known at the time, nearest actual AD, and killer.
- Also: circuits (started / landed / circling / abandoned; the flare below 6 m counts as the approach), taxi
  stand-to-air times, real dogfights (more than 20 s, under 1.6 km, both manoeuvring), airspace and SEAD counters,
  and ground stuck events per 100 km with cause and a driving history.
- Run: `npx vite build && AIR_OUT=out.json node tools/air-audit.mjs 600 <seed>`.

## After the air war: 8 to 25 December 2026

Shorter than the sections above: the details stand in the commits and receipts named.

| When | What changed for the AI | Where |
|---|---|---|
| 8 Dec | Contracted reserves, the new radio with orders from and to the player; reinforcements in waves (on foot, by parachute, fast-rope); soldiers answer each other | `72e2f91`, `8cd36eb` |
| 9 to 10 Dec | Kneeling, soldiers no longer walk through each other; eased steering, no stop and go, nobody crouches without a threat | `a53f9d9`, `bfb3a43` |
| 15 Dec | Downed men crawl, shoot back, are dragged; field hospitals with staff, ambulances and evacuation flights | `3d9473b`, `d5eaf99`, `5a5bf1e`, `adb1651` |
| 15 to 16 Dec | 8 km² island, the sea and PAPA; twelve warships with crews, weapons, aircraft, harbours, raids and landings | `61bd13a`, `1a7b425` to `f541b15` |
| 17 Dec | Boats that respawn, and the naval planner; vehicles drive aboard themselves; arrays to 2,048 | `1d3b826`, `ac77243` |
| 22 Dec | Ships push each other apart instead of sailing through | `ae1bbd4` |
| 23 Dec | Calm tiers, big jobs in turns, path searches in slices; one clock for men, vehicles and ships | `96a0231`, `671d94e`, `9146ae8` |
| 23 Dec | **Squad drills.** Passing stretches: bounding 15 to 75 %, marching fire 14 to 74 %, center peel 16 to 51 % | `4cec6c2`, `e83d1cc`, `tools/tactic-audit/batch1.md` |
| 23 Dec | **Transport and commanders.** Seats filled 45 to 61 %, shared loads 0 to 25, air assaults 75 to 28 % of operations, defences 0 to 8; pinned strategies used to give identical battles, now all seven differ | `e5ff32c`, `tools/tactic-audit/batch2.md` |
| 23 Dec | Way round a tank's flank, drones that report and hit, one cage rule, no gaps between ground triangles, causes of stuck men | `c3234f0`, `tools/tactic-audit/phaseb.md` |
| 24 Dec | **Special forces rules, loss of a commander,** rockets from the side, peeling away from the enemy, helicopter ramps that count as down | `7d4c723`, `docs/receipts/phase-h.md`, `phase-i` |
| 24 Dec | Start strength of reused operations; flights round known enemies; teams that cannot walk home are fetched | `2eca4cd`, `6de8e93` to `438ae30`, `docs/receipts/phase-k` |
| 25 Dec | Less garbage, steady object shapes, remembered body reads: built to leave decisions alone, and checked against the build before | `docs/receipts/batch1` to `batch3` |
| 25 Dec | Ships leave switched-off pieces out of their moving body. The physics step is cheaper, but the battle is no longer the same as before | `c29402c`, `docs/receipts/batch3` |
