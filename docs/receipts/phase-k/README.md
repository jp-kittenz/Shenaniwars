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

## Shadows of vehicles near by

Inside 30 m a vehicle is drawn part by part, and every part threw its own shadow into all three maps: 6 x 3 = 18 calls. The shadow now comes from the batches that are drawn anyway, same geometry and pose.
`tools/vehicle-batch-test.mjs`, 4 vehicles near by: 18 shadow calls to 0 for vehicles, 29.5 to 11.5 in all; 0.009 % of the pixels differ.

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

- **It does nothing for the processor**, which is what holds the phone at 23 to 30 fps. Levers: MAX STEPS 2 by default, fewer men a side (250 now; `?bots=N` already works), slower thinking for men not in a fight.
- Shadows are all or nothing. In between: one map of 512 or 1024 round the viewer (the first of three; how the 814k shadow triangles split over the three was not measured).
- Model distances (men 32 m, vehicles 120 and 350 m) are the same in every tier.

## Later swap for more IFVs (note only)

10 a side. Out: PiM1301 x2 and PiM202 x2; UGAL-469 x2 and Pananta-R x2. PiM1127 and ZMB-2 stay: the only scout cars with an observer. Not before the bases are rebuilt.
