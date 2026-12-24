# Phase I: rockets against tanks, Center Peel, heavy helicopters

## Rifle squads against a tank

`tools/tactic-audit/tank-drill.mjs`, 8 scenes a seed, seeds 1, 2 and 3, the tool unchanged. Picture: `tank-destroyed.png` (seed 1, scene 7).

| | Before | Now |
|---|---|---|
| **Tanks destroyed** | **0 of 24** | **4 of 24** (2, 1, 1) |
| Rockets fired | 14 | 7 |
| Men standing after 20 s | 66 of 137 (48 %) | 78 of 138 (57 %) |

- Cause: the way round was never the problem. The squad's own smoke and the dust hid the tank from the rocket man, and the tank halts, so he stood at 25 to 29 degrees when its side opens at 33.
- Now he goes to a spot from which the line is clear and the side is open, looks for another when smoke or the angle spoils it, stops and shoots the moment the shot is good, before he goes
  back to a post, a wounded man or a rifleman. He aims at the side, not at the middle of the hull.
- Still weak: in at least 18 of the 24 scenes no rocket leaves the tube in the first 20 s.

## Center Peel at 37 % on the whole island

Mostly the measurement, not the drill. On the island men who fell and came back 500 to 1,700 m away still count in the middle of the squad, so a squad that did it right is judged to have stood still
or to have had no enemy near. The check is unchanged; below it is also run on the squad's main body (`AUDIT_BODY=1`, an option it already had).

| | Phase B | Now |
|---|---|---|
| Island, as audited | 21 of 57 (37 %) | 16 of 34 (47 %) |
| Island, main body | 29 of 57 (51 %) | 26 of 34 (76 %) |
| Arenas, as audited | 107 of 131 (82 %) | 101 of 134 (75 %) |

Picture: `center-peel-island.png` (full-1, 494 s, the best stretch: 30 m back, 16 s of it covered by fire).

- One real fault: 13 squads peeled *towards* the enemy, away from one enemy and into the next, or counting dead ones. They now go away from all they know of and towards their own ground.
- The arenas came out 7 points lower. That is within the swing between runs, but it is not an improvement there.

## Heavy helicopters

- Cause: the ramp of a helicopter never counted as down, so men waited at it until it left. Fixed.
- `load-trace.mjs`, seeds 1 and 2, 10 minutes, same definition for both (men aboard at take-off against seats): 21 of 189 (11 %) in 9 lifts before, 56 of 357 (16 %) in 17 lifts now; 2.3 men a lift
  before, 3.3 now.
- They stay mostly empty because one squad of 5 or 6 books 21 seats. Transport helicopters: 94 of 168 (56 %) before, 103 of 211 (49 %) now.

## Air Interdiction, 17 of 126 to 6 of 101

- Nothing in Phase B touched strike aircraft. As many passes dropped something as before; most of the loss is one match (full-2, 12 to 4).
- The same three matches on eight builds of one day gave anything from 13 of 97 to 47 of 117. This build: 11 of 117 (9 %). So mostly the swing between battles; a small real part cannot be ruled out.

## Step cap at 50 ms frames

`soak-test.mjs --frame 50`, seeds 1 and 2, 300 s of battle each. With a cap of 2 steps a 50 ms frame moves the battle on by only 33.3 ms, so it runs at two thirds of the speed; with 4 steps by the full 50 ms.

| | MAX STEPS 2 | MAX STEPS 4 |
|---|---|---|
| Rules broken | 0 | 0 |
| Operations started | 14 / 18 | 18 / 19 |
| Vehicles lost and replaced | 4 / 9 | 3 / 6 |
| Driven | 82 / 90 km | 87 / 86 km |
| Times stuck | 29 / 7 | 17 / 23 |

Both are sound, and nothing leans one way over the two seeds. They are not the same battle: the AI thinks once a frame, so another frame length is another battle. Real parity can only mean "equally healthy".

## Other tactics against Phase B (same 18 runs)

Within a few points: Bounding Overwatch 63 to 65 %, Marching Fire 58 to 60 %, Center Peel 68 to 70 % overall, Recon by Fire 89 to 90 %, Shoot and Scoot 68 to 71 %.
Lower: Tank Desant 49 of 91 (54 %) to 51 of 106 (48 %), which drops it under the 50 % line to "Ghost Label"; Inverted Wedge 20 of 20 to 19 of 25; Pincer Movement 1 of 2 to 0 of 4. Not looked into.
Marching Fire is claimed less often (108 to 70 stretches). The audit ran before the landing craft fix below.

## Found by the closing soak test

Two of three seeds failed: 7 men sat in a carrier for more than 3 minutes. A landing craft had claimed it, and in the one frame before she took over its driver, its own AI offered a squad a lift. An old
fault, not from this phase. Fixed; both seeds pass, the test is unchanged.

## Light vehicles that could make room for 11 IFVs a side (nothing swapped)

| Side | Candidates (how many stand on the map) | Gives |
|---|---|---|
| Pampalona | PiM1127 Recon Car (1), PiM1301 Light Utility (2), PiM202 (2) | 6 + 5 = 11 IFV, 4 APC stay |
| Torsa | ZMB-2 (1), UGAL-469 (2), Pananta-R (2) | 6 + 5 = 11 IFV, 4 APC stay |

The PiM1127 and the ZMB-2 are the only scout cars with an observer, and the ZMB-2 swims, so they are the ones that would be missed. The four light 4x4s of each side go cleanly.
