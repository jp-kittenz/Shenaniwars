# Phase G: what the phone showed at minute 20

Before = b02d160. Measured without a phone (software renderer, the phone's HIGH settings); frame times on the phone are still to be tested.

## Calls, seed 3, minute 8, night: 16 flags and both bases at eye height, eight ways round (160 views, the worst frame of each)

| | before | after |
|---|---|---|
| Draw calls, mean / most | 212 / 310 | 110 / 156 |
| Shadow calls, mean / most | 49 / 112 | 19 / 51 |
| Views with more than 40 shadow calls | 146 of 160 | 17 of 160 |
| Triangles, mean | 907k | 787k |
| Textures | 90 to 92, rising | 86, flat |
| Programs | 150 | 150 |

The 17 views still over 40 are at ALPHA, MIKE, HOTEL and OSCAR; no view from a base is.
The two runs are the same seed, but not the same battle after about 95 s, so part of a difference can be the battle.

## Causes

- **109 shadow calls, 78 calls for props and buildings:** every near chunk was its own mesh, drawn once and once more in each of the three shadow maps. Every group of soldiers also went into all three maps, near or not. Now the near ground, the props, flags and supply pads are batches, and soldiers go only into the maps they can throw a shadow into.
- **Soldiers LOD 3 is not doubled.** Its 4 calls are two sides by infantry and crew. An infantryman there has 200 triangles. A crewman was submitted with 847 and showed 188, as all 17 uniforms went to the card; now only his own does.
- **"vehicles: crewed 736 / 664"** counts model parts over all passes, not vehicles.
- **Textures 93 to 95:** every batch brought two small textures of its own, uploaded when it was first seen. Batches of things that stand still now share one pair.
- **Main 60 ms, frame 96 ms:** the missing 36 ms are not in the game's own frame code. The overlay now shows it: `game / draw / wait / GPU`, the slowest frame, and full collections. What the wait is made of has to be read off on the phone.

MIKE's 1.1M triangles are the city buildings with their rooms. That belongs to the building rework and was left alone.

## Pictures

- `crowd-before-after.png`: 2340 x 1080, FXAA on, the same moment. The flag is the side's own orange now; before it was lit three times over and looked yellow. Flag poles and supply pads have hard edges like all other props.
- `flags-and-props.png`: a flag taken by one side, then the other; concrete blocks before and after they are destroyed.
- `overlay.png`: the new overlay line.

## Garbage collection

Were Phase D's longer collections (minor 82 -> 133 ms, major 7.8 -> 12.5 ms) caused by the new systems? **No.** Seed 3, night rain, garbage made per frame:

| | Phase C | Phase D (b02d160) |
|---|---|---|
| minute 1.4 (the same battle in both) | 1,435 KB | 1,368 KB |
| minute 8 (the battles have drifted apart) | 1,641 KB | 1,644 KB |

- Recon reports, the spatial grid and the batches do not stand out among the places that make garbage. The jump was a different battle.
- Real offenders, all older: `Math.hypot` in the per-wheel, per-man and hull loops, and a new vector for every reading of a flying hull. Fixed. Minute 1.4, on top of the
  drawing work above: 1,654 -> 1,526 KB a frame (-8 %).
- **Not solved:** about once in 300 to 600 frames a full collection stops everything, 250 to 430 ms on the test computer, on every build back to Phase C. That fits the 227 ms frames
  on the phone, but it is not proven there. The overlay line `full GCs` on the phone decides it.
- A missile thrown out of a ship's burning magazine had no starting values and vanished with a warning ("non-finite position navsam"). It flies now. Old fault, no effect on the battle otherwise.
