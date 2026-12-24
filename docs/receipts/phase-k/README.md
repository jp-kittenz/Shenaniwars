# Phase K: live bugs and the phone's minute 20

Phone test this answers: `7d4c723`, MAX STEPS 2, up to minute 21. Nothing here was measured on a phone; frame times still have to be checked there.

## AICV-30 sight at night

![before and after](aicv30-gunner-before-after.png)

- The coloured squares and neon frames were the game's own damaged-sight effect: the OPT module was hit (yellow OPT in both phone pictures). Not NaN, not uninitialised pixels, not FXAA or sharpening.
- Damage now only darkens the picture and the frames are dull. Taken from the gunner's seat with `tools/pane-shots.mjs`, same scene and damage before and after.
- Climbing in made no new texture here (85 before, 85 after), so the sight is not what took the phone from 86 to 89.

## `draw` 45 to 59 ms, and "full GCs"

- **Draw spike:** the debug readout itself. Every two seconds it counted the calls and searched the whole scene for the owner of one full-screen triangle. Normal frames 6.6 ms, counted frames 21 to 92 ms, 17 to 54 ms of that the search (15 of 15 frames).
  Now the count costs 0.5 to 1.6 ms and is left out of game and draw. It never happened with the readout off.
- **"Full GCs 4246":** my counter was wrong. It counted small collections too (39 of 40 small ones in the test). The line now reads `GCs full N small M`; in the test 60 small ones gave full 0, and 10 full with 60 small gave full 10.
- An older browser engine may show too few full ones (2 of 10 in the test).

## New operations no longer fall back at once

A new operation took over the start strength of the one before in the same record. `tools/op-outcomes.mjs`, seeds 1 to 3, 900 s each, before and after (after: everything of this pass but the last two changes to special forces flights; the battles differ):

| | Before | After |
|---|---|---|
| SECURE opened / done / failed / cancelled / open | 54 / 23 / 16 / 13 / 2 | 60 / 22 / 19 / 13 / 6 |
| SECURE fell back | 1 | 1 |
| AIR_ASSAULT opened / done / failed / cancelled / open | 56 / 18 / 5 / 20 / 13 | 65 / 24 / 8 / 20 / 13 |
| AIR_ASSAULT fell back | 0 | 2 |
| Fell back within 5 s of the order with nobody lost | 1 | **0** |

The bug was rarer than expected, 1 in 110 SECURE and AIR_ASSAULT operations in these matches, so success rates do not move by it.

## Special forces: still no raid carried through

No stealth and no spotting bonus. `tools/sf-funnel.mjs`, seeds 1 to 3, 1500 s each, after each step (every build is another battle):

| | Operations | Dropped off | At the target | Done | Men sent | Fell | Of them in the helicopter |
|---|---|---|---|---|---|---|---|
| Phase H | 10 | 2 | 0 | 0 | not counted | not counted | |
| Quiet landing zones | 9 | 2 | 0 | 0 | 54 | 36 | 27 |
| Flight plan round known enemies | 9 | 1 | 1 | 0 | 54 | 29 | 15 |
| Never over the target, there or home | 6 | 1 | 1 | 0 | 36 | 8 | 6 |
| Same rules, ef2da3a | 7 | 0 | 0 | 0 | 41 | 15 | 12 |
| **Pickup fixed, final (438ae30)** | 9 | 0 | 0 | **0** | 53 | 18 | 18 |

("Dropped off" of phase H counts teams within 250 m of the target.) The last rows swing between battles, so fewer losses are likely, not proven.
In the final run one target did die by a man of the team: shot 23 s after the order, while the team was still planning. That is a lucky shot, not a raid, and is not counted.
Of the final nine, three teams were shot down whole, four came home without a man lost (one never got a lift), two were still out at the end. None was given up in the field.

**The two faults named:**

- An operation is never closed while a fuse burns: staged raid (`tools/sf-bench.mjs`, seed 1), charge at 202 s, launcher gone at 217 s by the team, closed at 276 s with all 6 home.
- Coming home: two teams of ef2da3a were still given up in the field. A team that asked to be fetched was dropped after 75 s for "no progress", helicopters more than 1,800 m off did not hear it, a ship's helicopter set men down in the sea beside its deck, and one flew into a 28 m hall of its own base.
  `tools/sf-pickup.mjs`, a team 2,340 to 2,440 m out, no enemy: before, given up after 87 and 88 s, nobody home (2 of 2). Now fetched and home with all 6 men after 231 to 240 s (3 of 3).
- Clearing roofs holds for every helicopter. In two whole matches of 600 s it shows no clear effect: 42 helicopters lost before, 38 after; 7 and 4 of them without an attacker.

**Why raids still fail:** the target is self-propelled guns and launchers 2 km behind the front. Either every landing zone is watched and they turn back, or fighters, ships and men on the ground shoot the helicopter down, or they are seen on the last 400 to 900 m.

## `game` at minute 16

`tools/frame-profile.mjs --minutes 16 --time night --weather clear --nvg`, 300 frames of 1/30 s (two physics steps, as with MAX STEPS 2), seeds 3 and 4, on the test machine, each timed alone.

| ms a frame, mean | Seed 3 before | Seed 4 before | Seed 3 after | Seed 4 after |
|---|---|---|---|---|
| **Simulation (`game`)** | **32.5** | **32.4** | **29.8** | **30.5** |
| AI | 7.9 | 7.7 | 7.3 | 7.1 |
| Physics step (2x) | 3.4 | 4.2 | 3.0 | 4.0 |
| Vehicles, fixed step (2x) | 2.0 | 2.1 | 2.0 | 2.2 |
| Vehicles, looks | 1.9 | 1.8 | 1.2 | 1.5 |
| Ships, fixed step (2x) | 2.0 | 1.8 | 1.6 | 1.5 |
| Path searches | 1.2 | 1.0 | 1.0 | 1.8 |

The rest is some 60 parts of 0.6 ms and less. Before and after are not the same battle (a change in the last digit sends a match another way), so the 2 to 3 ms are likely, not proven.

**Done:** ship contacts remember what kept a pair apart, men who have not moved look up the ground once, an idle timer is not written. Each alone leaves a 240 s battle identical to the last bit (same fingerprint, seed 1). The ship code makes less garbage; that one changes the last digit of ship figures.

**Taken out again:** vehicles past 350 m animating every second frame. Commit 20cafde says it changes nothing in the battle; that was wrong, the fingerprint differs: the battle reads something the visual update writes. The "after" columns above still have it in, so "Vehicles, looks" is back at about 1.8 ms.

**What would get it to 20 to 24 ms.** Each changes how the game plays, so none is built:

1. **One physics step a frame of 1/30 s instead of two of 1/60 s.** Physics, vehicles and ships in their fixed steps are about 8 ms, so about 4 ms. Measured side by side in the same battle, frames with one step took 24.2 and 22.7 ms against 32.0 and 30.6; that overstates it, because those frames also let half as much time pass. Vehicles would handle and collide a little differently.
2. **AI every second frame.** 7 to 8 ms now, so up to 3 to 4 ms (reckoned, not measured). Men would react up to 33 ms later.
3. **The small parts every second frame** (crowd spacing, run-over checks, rocket smoke, utilities, sky): together about 3 ms, so about 1.5 ms (reckoned).

**Fewer men does not help:** 180 a side instead of 250 gave 31.6 ms against 29.8 (seed 3, one match).

Single frames of 21 to 44 ms in `vehicles.update` in the runs after the change come from the profiler: it replaces the clock, so the 1 ms limit on rebuilding a parked vehicle's model does not bite there.

## Garbage collection

- Full collections that stop the game are real here: 2 in 300 frames in each of the two runs before, the longest 173 and 176 ms. In the two runs after there was none, which 300 frames are too few to count as a success.
- Garbage: 1,127 and 1,256 KB a frame before, 1,685 and 1,130 after: no gain shown.
- Where it comes from (seed 3, KB a frame of 1,565 sampled): men's movement 125, vehicle wheels 80, `Math.hypot` mostly in ship steering and decks 64 (taken out since), ship movement 40, reading an aircraft's height 40, soldiers' learning 39, vectors handed to the physics engine 38, bullets 33, shader look-ups in drawing 24. No single source dominates.
- The phone's pauses are still unknown: the corrected `GCs full N small M` line will show them.

## Shadows of vehicles near by

Inside 30 m a vehicle is drawn part by part, and every part threw its own shadow into all three maps: 6 x 3 = 18 calls. The shadow now comes from the batches that are drawn anyway, same geometry and pose.
`tools/vehicle-batch-test.mjs`, 4 vehicles near by: 18 shadow calls to 0 for vehicles, 29.5 to 11.5 in all; 0.009 % of the pixels differ.

## Tactics after this pass

The 18 matches of phase I again, on ef2da3a (with the landing craft fix, before the pickup fix):

| | Phase I | Now |
|---|---|---|
| Bounding Overwatch | 65 % | 121 of 179 (68 %) |
| Marching Fire | 60 % | 40 of 64 (63 %) |
| Center Peel | 70 % | 117 of 158 (74 %) |
| Recon by Fire | 90 % | 95 of 112 (85 %) |
| Shoot and Scoot | 71 % | 70 of 88 (80 %) |
| Tank Desant | 51 of 106 (48 %) | 51 of 109 (47 %) |

Nothing shifted beyond the usual swing.

## Soak test

600 s a match. A match fails on a single breach of its rules, nearly always something stuck for more than 120 s.

| | Failed |
|---|---|
| Before this pass, seeds 1 to 9 | 2 of 9 |
| ef2da3a, seeds 1 to 3 | 1 of 3 (two supply trucks against each other) |
| Final (438ae30), seeds 1 to 3 | 1 of 3 (one man for a moment "swims on dry land") |

The places are older than this pass: tanks at the hangar of the eastern base, men by its garages. Not fixed (bases and logistics are frozen).

`tools/vehicle-occupants-test.mjs` fails 2 of 23 checks (climbing in and out of the jeep). It fails the same way on the code before this pass; not looked into.

## Tank Desant 54 % to 48 % (looked at only)

| | Phase B | Phase I |
|---|---|---|
| Passed | 49 | 51 |
| A lone rider (from the code probably the mechanic who rides along; not traced man by man) | 29 | 30 |
| Loaded, but drove under 30 m | 12 | 22 |
| Never got off | 1 | 3 |
| All | 91 | 106 |

It did not get worse at what it does. There are 15 more attempts: 2 more passes and 13 more failures.

## The 20 tanks of 24 that survive (looked at only)

`tank-drill.mjs`, seeds 1 to 3, with the rocket man of each squad logged twice a second for the 20 s.

| What stopped it | Scenes |
|---|---|
| He never got to where the side opens (33 degrees off the nose); in 14 of them he was hit on the way | 15 |
| He had the side, a clear line and a loaded rocket for 1.5 to 2 s and did not fire | 2 |
| He fired and the tank lived | 2 |
| No rocket man in the squad | 1 |

One rocket man a squad walks round 40 to 60 m from a tank that keeps turning towards the squad. Aim is not the problem. Worth trying: he goes only when the tank is busy with the others, or two rocket men on two sides.

## A later low preset (note only, nothing changed)

LOW exists already: resolution 0.85 to 1.25, no shadow maps, no post-processing, detailed ground to 480 m instead of 680 m, 512 particles instead of 2048. What it lacks:

- **It does nothing for the processor**, which is what holds the phone at 23 to 30 fps. Levers: MAX STEPS 2 by default, slower thinking for men not in a fight. Fewer men a side (`?bots=N`) did not help in the one match tried, see above.
- Shadows are all or nothing. In between: one map of 512 or 1024 round the viewer (the first of three; how the 814k shadow triangles split over the three was not measured).
- Model distances (men 32 m, vehicles 120 and 350 m) are the same in every tier.

## Later swap for more IFVs (note only)

10 a side. Out: PiM1301 x2 and PiM202 x2; UGAL-469 x2 and Pananta-R x2. PiM1127 and ZMB-2 stay: the only scout cars with an observer. Not before the bases are rebuilt.
