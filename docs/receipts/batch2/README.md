# Batch 2: drawing floor, resolution lock, garbage (`c579b48` to `4a1d4df`)

Everything here was measured on a desktop (4 cores, software GPU). Nothing was measured on the Snapdragon 685: that is what the APK is for.

| Commit | What |
|---|---|
| `1367d49` | Drawing: less main-thread work, the same picture |
| `0635296` | Resolution scaler goes by real frame time |
| `48a4a7f` | Pieces under half a pixel left out, smoke puffs without empty corners, no unused depth on the canvas |
| `425e582` | Garbage: body reads, HUD, glow, lists |
| `ec63d48` | Physics engine asked less |
| `0d433f5` | One object shape: soldiers, agents, squads, vehicles, operations, shells |
| `4a1d4df` | A damaged building's chunk written without lists |

## The battle is the same

6 minutes at 30 steps a second, seeds 3 and 4: 72 fingerprints each (place, speed, turn, health of every man, vehicle and ship), the same to the last bit as Batch 1.

## Before and after

`c579b48` against `4a1d4df`, MEDIUM, seed 3, in strict turns: only one of the two works at any moment, and nothing else runs. Mean ms a frame without the slowest and fastest. The machine's speed drifts from pair to pair, so only the two halves of a pair compare.

| Pair | `draw` before | after | | `game` before | after | |
|---|---|---|---|---|---|---|
| Room wall, start | 2.90 | 2.34 | -19 % | 8.41 | 7.95 | -5 % |
| Room wall, start, order swapped | 3.82 | 2.56 | -33 % | 9.81 | 9.30 | -5 % |
| Tank, minute 4 | 6.26 | 5.13 | -18 % | 12.12 | 12.31 | +2 % |
| Tank, minute 4, order swapped | 5.61 | 4.25 | -24 % | 11.35 | 10.26 | -10 % |
| Over a flag, minute 4 | 4.55 | 3.77 | -17 % | 11.88 | 11.44 | -4 % |
| Tank, minute 16 | 7.07 | 5.68 | -20 % | 19.79 | 19.24 | -3 % |
| Tank, minute 16, order swapped | 4.66 | 3.62 | -22 % | 14.82 | 13.38 | -10 % |
| **Mean of the seven** | | | **-22 %** | | | **-5 %** |

- `draw` is solid: every pair, 17 to 33 %. `game` is small and noisy: six of seven pairs faster.
- An earlier pair run on a busy machine showed `game` -20 %. The quiet runs do not bear that out.

| | Before | After |
|---|---|---|
| Garbage a frame, minute 4, tank (`0d433f5`) | 939 KB | 379 KB |
| Garbage a frame, minute 16, tank (`4a1d4df`) | 1,281 KB | 541 KB |
| the same without the building writer | 740 KB | 541 KB |
| Deopts, minute 5, some 920 frames, side by side | 346 | 189 |
| of them "wrong map" (object shapes) | 220 | 65 |
| Rapier calls a frame, minute 5 (`ec63d48`) | 5,531 | 5,115 |

- Building damage is rare and heavy: its garbage is a few rebuilds averaged over the run, so the total swings with the battle.
- Deopts differ a lot from run to run (316 to 447 on much the same code). The rest are some 200 different places, mostly branches met for the first time.
- Small collections cost only about 0.06 ms a frame on the desktop. Expect fewer hitches from this, not many more frames a second.

Top garbage, minute 16, KB a frame:

| Before | | After | |
|---|---|---|---|
| building writer (`emitBox`) | 541 | `wreck-bake.js` (a wreck being baked) | 59 |
| `symbology` | 34 | `stateOf` (the engine's own numbers read back) | 42 |
| `soldier.js` update | 27 | `vehicle-batch.js` hash | 27 |
| `flyJet` | 24 | `perceive` | 13 |
| Rapier `translation` | 20 | uniform setters | 11 |
| three.js `getParameters` (the program re-check) | 14 | gone | |

## 1. Drawing

**It is CPU, not GPU.** The phone's `draw` is about 6 times the desktop's main-thread part in both views. "post 6" and "other 8" on the HUD are draw calls, not ms.

Main-thread ms at `c579b48`, start of the match:

| | Room wall | Tank |
|---|---|---|
| Main pass | 2.18 | 2.94 |
| of it programs and uniforms | 1.35 | 1.90 |
| Shadow maps | 1.49 | 2.11 |
| Walk through the scene | 0.54 | 1.03 |
| Matrices | 0.37 | 1.26 |
| Hiding what is out of view | 0.23 | 0.20 |
| Post passes, all | about 0.1 | about 0.1 |

At minute 16, tank, before to after (profiles, not run in step: a guide only): main pass 2.59 to 2.41, shadow maps 2.05 to 1.87, walk 0.77 to 0.51.

- **batch-cull's 0.6 ms:** the same spheres worked out anew for each pass, 8,613 looks for 1,427 drawn. Now kept.
- **Post sizes** at DPR 1.5: bright 600x270, blurs 300x135 and 150x67, composite and FXAA 1200x540. Only the sharpen writes 1600x720.
- **Not fused:** only bright and the first blur could be. Little to win, and not the same picture.
- **Smoke:** eight-sided puffs instead of squares, about a fifth fewer pixels for the same smoke.
- **Pieces under half a pixel:** 17,000 to 29,000 triangles fewer over a flag, only about 2,000 in the two phone views.
- **Men behind a room's walls still draw.** They are left out by the edges of the view, not by walls. Finding out what a wall hides costs CPU, and CPU is what is short. Not built.

### Resolution

Cause of the lock: the scaler was fed game time capped at 33.3 ms (MAX STEPS 2), and refused to act when the CPU was the slow part.

Now, on a slow frame without a GPU timer:

1. After 15 s it goes to the floor (0.85) for 5 s and compares `draw` + `wait`.
2. It stays there only if that saves at least 1 ms and 3.3 % of the frame. Otherwise the full picture comes back.
3. It asks again after 60 s at the floor, 4 to 16 minutes at full.

So on a phone held up by its CPU, DPR is expected to dip for 5 s and come back. The HUD says which: `x0.57 tried: draw+wait 38 > 24 ms, kept` or `no gain, full picture`.
`tools/resolution-test.mjs --browser`: all pass. In the real game DPR went 1.5 to 0.85, 680 px wide.

## 2. AI hot files

`perceive` 0.42, `tactical` 0.60, `crowd` 0.31, `learning` 0.09 ms a frame at minute 4: small. Left alone.

## Pictures

11 views at 2340x1080, six frames each. Ten are the same pixel for pixel. "Far" differs in 69 of 2.53 million pixels, by at most 10 of 255: the pieces under half a pixel.

| | Before | After |
|---|---|---|
| Clear day | ![](day-flag-before.jpg) | ![](day-flag-after.jpg) |
| Far | ![](day-far-before.jpg) | ![](day-far-after.jpg) |
| NVG | ![](night-nvg-before.jpg) | ![](night-nvg-after.jpg) |
| Tank gunner's seat, day | ![](day-optics-before.jpg) | ![](day-optics-after.jpg) |
| Tank gunner's seat, night | ![](night-optics-before.jpg) | ![](night-optics-after.jpg) |
| Tank, outside | ![](day-tank-before.jpg) | ![](day-tank-after.jpg) |
| Tank, outside, night | ![](night-tank-before.jpg) | ![](night-tank-after.jpg) |

The sight's own drawn lines and panes are HUD and not in these frames; e2e looks at them.

## Checks on `4a1d4df`

- `npm test` passes, with the new `body-reads-test`: 202,719 remembered reads against the engine's own, 0 off.
- Pass: e2e 36, tier-e2e, step-rate 21, late-shader 63, tree 49, picture 10, shadow-crawl 7, shadow-depth 17, transport 6, steps-default 8, still-matrix 11, ship-float, resolution.
- `vehicle-batch-test`: 13 of 14 with four suites running at once, 14 of 14 alone. The miss is a check that waits 8 ms by the clock.
- `moored-ship-test`: one ray check (0 to 2 of 400 rays) fails now and then. Two runs each: 1 of 2 on `c579b48`, 1 of 2 here; it failed in the first full run too.
- `vehicle-occupants-test`: 21 of 23, the same two as before.
- Soak, 600 s: seed 1 passes. Seed 2 fails on a vehicle against a base building, seed 3 on a man at the same base wall as in Batch 1. Not touched, as ordered.
