# Batch 1: JS, engine and GPU waste (`35ddb4a` to `c579b48`)

Everything here was measured on a desktop (4 cores, software GPU). Nothing was measured on the Snapdragon 685: that is what the APK is for.

| Commit | What |
|---|---|
| `f6c8bee` | Ships' loose source geometry released after merging |
| `93cee89` | Shadow maps without the colour picture nobody read |
| `3ef58fd` | MAX STEPS 2 by default on mobile (4 still in the menu) |
| `8eca722` | One object shape each: vehicles, ships, squads, soldiers |
| `3a85563` | Zero-garbage pass: terrain, wheels, soldiers, crowd, learning |
| `ad0137b` | World matrices only of what moved; puff loop; lamps |
| `c579b48` | Learning clocks in one flat array |

## The battle is the same

- 6 minutes at 30 steps a second, seeds 3 and 4, after every step of the work: 72 fingerprints each (place, speed, turn, health of every man, vehicle and ship), the same to the last bit as `35ddb4a`.
- 10 minutes at 20 steps a second (`tools/soak-test.mjs`), seeds 2 and 3, old and new: one and the same fingerprint per seed, once three.js's object ids no longer share the battle's dice (see the last line).

## Before and after, minute 16, MEDIUM

Old and new run at the same moment on one machine, 300 frames each. The machine's speed drifts from hour to hour, so only the two halves of a pair compare.

| Mean ms a frame | `game` before | after | | `draw` before | after | |
|---|---|---|---|---|---|---|
| Seed 3 (new: `ad0137b`) | 21.4 | 13.9 | -35 % | 5.2 | 3.9 | -25 % |
| Seed 4 (new: `ad0137b`) | 21.7 | 14.2 | -35 % | 6.7 | 5.6 | -17 % |
| Seed 3 (new: `c579b48`) | 24.4 | 17.9 | -27 % | 6.7 | 6.1 | -9 % |
| **Mean** | **22.5** | **15.3** | **-32 %** | **6.2** | **5.2** | **-16 %** |

`draw` is the main thread's part only: a software GPU says nothing about an Adreno 610.

| | Before | After |
|---|---|---|
| Live `BufferGeometry` | 125,487 | 2,770 |
| Live `BufferAttribute` | 378,002 | 9,851 |
| JS heap after loading | 1,428 MB | 1,054 MB |
| Full collection, every reading | 119, 122, 148 ms | 53, 54, 56, 72, 86 ms |
| Garbage a frame, seed 3 | 1,436 KB | 724 KB |
| Deopts in the same 920 or so frames, seed 3 | 613 (666 per 1,000) | 186 (202 per 1,000) |

Garbage by file, KB a frame, seed 3, `35ddb4a` to `ad0137b`: vehicle.js 205 to 61, soldier.js 127 to 17, terrain.js 91 to 0.1, ships.js 84 to 22, game.js 45 to 20, crowd.js 12 to 0; learning.js 41 to 39, which is why `c579b48` followed.

## 1. Ships

122,717 loose pieces are gone: figures in the table above.
Every ship mesh byte for byte the same.

## 2. Shadow colour

- three.js r184 `PCFShadowMap` samples `shadow.map.depthTexture`. No shader reads the colour attachment; the one `RGBADepthPacking` in the game (soldier-renderer.js) wrote into it for nobody.
- It is off the framebuffer: 16.8 MB of memory per 2048 map, and as much written for each map drawn. Map 0 is drawn every frame, map 1 every second one: up to 25 MB a frame. (75 MB a frame was the audit's figure for **all** render targets together, not for this one.)
- `tools/shadow-depth-test.mjs`: 0 of 4,608,000 colour values differ. Before and after, whole frames:

| | Before | After |
|---|---|---|
| Day | ![](shadow-day-before.jpg) | ![](shadow-day-after.jpg) |
| Night, headlights | ![](shadow-night-before.jpg) | ![](shadow-night-after.jpg) |
| NVG | ![](shadow-nvg-before.jpg) | ![](shadow-nvg-after.jpg) |

### What "post 6" is

On a 1600x720 screen, MEDIUM, DPR 1.5:

| Pass | Pixels | Counted under |
|---|---|---|
| Scene | 1200x540 | main |
| Smoke (only with smoke about) | 600x270 | smoke |
| Bright | 600x270 | post |
| Blur A, B | 300x135 | post |
| Blur C, D | 150x67 | post |
| Composite | 1200x540 | post |
| FXAA | 1200x540 | other |
| Sharpen, the only one that writes the screen | 1600x720 | other |

So the post chain runs at 1200x540, and one last pass at 1600x720. Sun shafts and the pane mask come on top when they are in view.

## 3. MAX STEPS

`tools/steps-default-test.mjs`, 8 of 8: a fresh mobile install starts at 2, desktop at 4, a saved choice of 4 stays 4.

## 4. CPU

- **Shapes** (minute 5): vehicles 72 to 1, ships 31 to 1, squads 63 to 1, vehicle definitions 30 to 1.
- **Deopts** (minute 5): shapes and garbage work took them from 782 to 517 in the same 920 or so frames. 190 of the rest were one loop, not named by the audit: the smoke and rocket puffs (`rocket-fx.js`). Its compiled code was thrown away and gone back to every few frames. Split in two: 330.
- **learning.js stays on simulation time.** Its clocks add the simulation's `dt`, and it thinks at most once a simulated second, so more frames a second do not make it learn faster. One part does look at the wall clock, as before: on a frame already over 14.5 ms (`learning.js:107`) it puts learning off. On a faster phone it is put off less often.
- **Nothing freezes.** `tools/still-matrix-test.mjs` checks every object of every picture against three.js's own rules worked out from nothing: 342,000 matrices, 0 wrong. Battle, trained turret, torn-off turret in the air and lying, felled tree, ships, hands and gun, vehicle, drone, and nodes hidden, moved, hung elsewhere and written directly. One matrix spoilt by 1 mm is seen.
- **`batch-cull.js`, the unexplained 0.58 ms:** it is the looking, not the sorting. 44.5 passes a frame look at 8,613 instances to draw 1,427; vehicles alone are 6,217 of them. 0.62 ms by the clock. A list of the live ones per batch would cut it: Batch 2.
- **Rapier calls, about 6,290 a frame before:** 1,275 were `isEnabled`, now a field on the vehicle. Left for Batch 2: wheels and `capture()` each read speed, place and turn of the same body in one step (some 1,460 calls, and 718 vectors made and freed). Between the two reads tow ropes, teleports and blasts can move the body, so sharing them needs its own proof.

## Checks

- `npm test`: 12 of 12 suites on `c579b48`. Typecheck clean.
- Browser: e2e 36, tier-e2e, step-rate 21, late-shader 63, tree 49, picture 10, shadow-crawl 7, vehicle-batch 14, moored-ship 18, transport 6, steps-default 8, still-matrix 11: all pass. Run on `ad0137b`; still-matrix and tier-e2e again on `c579b48`.
- `vehicle-occupants-test`: 21 of 23. The same two fail on `35ddb4a` (climbing in and out of a jeep).
- Soak, 600 s: seed 1 passes, seeds 2 and 3 each fail on one jam (a vehicle against a base building, a man at a base wall). Older than this batch: with the ids off the dice, `35ddb4a` fails with the same jam, at the same second, in the same place. Not touched, as ordered.
- For whoever compares builds with the soak: three.js draws the id of every object from `Math.random`, and `explosions.js:40` keeps its own hold of it. Two builds that make a different number of objects while loading fight different battles on one seed.
