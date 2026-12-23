# Phase B: stabilisation (after Batch 2, e5ff32c)

Figures are from this code. "Before" is Batch 2. All matches run without a screen on fixed seeds.

## Anti-tank

A rocket man whose rocket does not go through the plate in front of him now walks round to the tank's side, behind smoke, for 18 s at most; then he fires from where he is.

| 8 scenes, tank from 120 m to 40 m | seed 1 | seed 2 |
|---|---|---|
| Men standing after 20 s | 20 of 45 | 27 of 45 |
| Scenes with smoke | 6 of 8 | 6 of 8 |
| Rockets fired | 3 | 7 |
| **Tanks destroyed** | **0** | **0** |
| Rocket men alive and with the squad 25 s after the tank has gone | 0 alive | 2 of 3 |

**The flank does not kill tanks yet.** In the scenes the men die or are pinned on the way round. In three whole 10-minute matches it began 0, 2 and 2 times. In those matches one heavy tank fell to a rocket man (seed 3, one hit through its side), and rockets went through light armour 8 times.
Most rockets still go at helicopters (43, 63, 48) or at nothing in particular (56, 13, 70).

## Center Peel, Marching Fire

- Center Peel stops when its men are 75 % suppressed for 2 s or fewer than three are left; each then takes the nearest cover for 8 s. 128 of 188 claimed stretches pass (68 %; before 99 of 155, 64 %). On the island 21 of 57 (37 %; before 10 of 36, 28 %).
- Marching Fire: 29 claims in the three island matches, 18 pass (before 26 and 21).
- Over the 18 usual matches Marching Fire fell from 78 of 94 to 63 of 108. On 16 fresh matches (seeds 4 to 7; corridor, lane, choke, urban) both builds pass 66 %: 44 of 67 before, 40 of 61 now. So the first set was flattering to Batch 2, and 60 to 66 % is the honest figure.

| | 18 usual matches: before | now | 16 fresh matches: before | now |
|---|---|---|---|---|
| Bounding Overwatch | 139 / 219 | 142 / 224 | 109 / 171 | 106 / 151 |
| Marching Fire | 78 / 94 | 63 / 108 | 44 / 67 | 40 / 61 |
| Center Peel | 99 / 155 | 128 / 188 | 102 / 128 | 96 / 129 |
| Recon by Fire | 105 / 118 | 124 / 139 | 46 / 57 | 60 / 68 |
| Tank Desant | 53 / 105 | 49 / 91 | 16 / 42 | 16 / 39 |
| Shoot and Scoot | 47 / 63 | 58 / 85 | 33 / 51 | 38 / 65 |
| Trench Raiding | 3 / 9 | 0 / 1 | | |
| SOSRA | 3 / 15 | 2 / 16 | | |
| Creeping Barrage | 0 / 40 | 0 / 38 | | |
| Single Envelopment | 5 / 17 | 2 / 16 | | |
| Pincer | 1 / 4 | 1 / 2 | | |
| Oblique Order | 7 / 50 | 11 / 61 | | |
| Inverted Wedge (weak check) | 17 / 17 | 20 / 20 | | |
| Defeat in Detail | 4 / 8 | 3 / 8 | | |
| Swarming | 0 / 1 | never | | |
| Skirmishing | 14 / 18 | 11 / 16 | | |
| Defense in Depth | 0 / 6 | 0 / 3 | | |
| Air Interdiction | 17 / 126 | 6 / 101 | | |

The detectors are unchanged. The seven grand strategies were not measured again (that needs the pinned matches; see batch2.md).

## Drones

- A squad's targets and the side's board now cue a launch; before, only what the pilot himself saw. 38, 37 and 41 launches in three 10-minute matches.
- Recon drones report to the recon board: 666, 525 and 1193 reports (before: 0).
- FPV: the way from the last point to the next is swept, and the strike goes through the armour code as a shaped charge. Bench: parked tank 40 of 40, 10 m/s 40 of 40, 15 m/s 38 of 40, turning 37 of 40 (before: 0 of 24, all 5 m beyond).

## Cope cage

One rule for rockets, drones, bombs and shells:

| Warhead from above | Cage |
|---|---|
| Single-stage shaped charge | half are caught; the rest keep 45 % of their reach |
| Tandem shaped charge | keeps 88 % |
| Light high explosive | held, as before |
| 500 kg bomb, 152 / 155 mm shell | never held |

Bench: 6 of 12 single-stage charges stopped, no tandem, no heavy HE. **The old check in tools/m5-tests.mjs ("cage adds 140 mm against HEAT") was the rule you asked to turn round; four new checks replace it.** Coastal guns are no longer offered a cage.

## Terrain rays

A ray could slip through where two triangles of the ground meet. The crossing is now worked out when a ray that starts above the ground ends under it. 0 of 400,000 get through per kind (tools/ray-seam-test.mjs, in `npm test`).

## Stuck men and hulls

Causes found and fixed: tents and hospital props without a foot obstacle, garage corners, rocking against a wall, goals a pace behind a wall, first path point skipped through a wall, log piles, bridge abutments, men dodging aircraft into walls, crews lost while loading.

Two last resorts remain, both counted: a man who has tried to walk for 40 s without getting 3 m climbs out (1, 5 and 7 men in three 10-minute matches); a hull that has pushed for 80 s without getting 6 m is set on the nearest open ground, never within 150 m of the player (2, 3 and 0 hulls).

Soak test (tools/soak-test.mjs, new): three seeds, 600 s each, 0 breaches. Two of its limits were widened while it was being written, not to hide a hang: boarding counts as endless 180 s past the ride's own deadline or after 480 s (a ride that takes a second squad has a longer window; the longest wait seen is 236 s), and a hull at sea may be under water for 10 s (one slid off a sinking ship and came up again).

## A badge that was not earned

The picture of the tank scene (tools/tactic-audit/tank-drill.mjs) carried a fixed "Real" badge. It is now counted over the 8 scenes (seed 2: 6 of 8 keep the rule "smoke, cover or a rocket"). It says nothing about killing the tank.
