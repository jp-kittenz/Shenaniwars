# Batch 3: physics engine, leftover garbage, Worker check (from `60245b9`)

No APK was built and the Batch 2 APK (`4a1d4df`) is untouched. Everything here was measured on a desktop (4 cores), nothing on the Snapdragon 685. Drawing, shadows, resolution, LODs and AI rules were not touched.

**Result**

- The safe part (`batch3-cpu`) plays the same battle to the last bit and is **not measurably faster**. The leftover garbage and deopts are a long flat tail.
- The one real find is in the physics step: moving ships make Rapier rebuild its whole search tree. The fix takes about **-28 % off `physics.step` over a 20-minute match, -65 % in the worst stretches**. It is on a branch of its own, `batch3-ship-colliders`, because it is not bit-identical: **your decision**.
- SIMD: -5 to -14 % of the step by itself, changes the battle from second 5 on, needs a second bundle. Not landed.

| Branch | What | Battle against Batch 2, 6 minutes |
|---|---|---|
| `batch3-cpu` (`2f5f70d`, `4a2db2d`) | fewer throw-away objects in ships, mines, medics, trees under vehicles, navigation regions, field duties | seeds 3 and 4: the same to the last bit |
| `batch3-ship-colliders` (on top of it) | switched-off hull pieces leave the moving ship | seed 3: the same. Seed 4: differs from second 325 |

## 1. Rapier version and SIMD

- Installed: `@dimforge/rapier3d-compat` 0.21.0, the plain build. It is the newest on npm. The dynamic BVH and the persistent islands are already in it: **no upgrade to be had**.
- `rapier3d-simd-compat` 0.21.0 has the same API. WASM 3.29 MB against 3.08 MB, bundle chunk 4.61 MB against 4.34 MB.
- It needs a WebView of Chromium 91 or later. The app allows Android 6 (`minSdkVersion` 23), so it needs a check at start and the plain bundle as a fallback. Not tried on a phone.
- `npm test` with SIMD: 14 of 14 scripts pass, as with the plain build.
- Determinism: the battle differs from the plain build from second 5 on, on **both** seeds. `rapier3d-deterministic-compat` matches the plain build bit for bit, but is 5 to 7 % slower and has no SIMD.

The same recorded steps of a real match played back, ms a step, mean of 12 rounds each:

| | Plain | SIMD | Ship fix | Ship fix + SIMD |
|---|---|---|---|---|
| Minute 4 | 1.09 | 0.94 (-14 %) | 0.81 (-26 %) | 0.68 (-38 %) |
| Minute 16, a bad stretch | 2.32 | 2.21 (-5 %) | 0.82 (-65 %) | 0.69 (-70 %) |

(An earlier, quieter run gave SIMD -10 % at minute 4.) SIMD helps the contact solver only, and at minute 16 the solver is the small part.

## 2. Why the physics step grows

- A collider that is switched off on a body that moves counts for Rapier as a removal, again in every step. Any removal has it refit the whole tree of some 46,000 colliders: 2 to 3 ms in place of 0.2.
- Ships under way have their box set switched off (one compound shape stands in for it), and landing craft their gate. From the first minute on some are always moving.
- The fix: one step after it was switched off, such a piece leaves the body and is made anew when wanted. A tiny loose collider holds its place in the engine's list.

`physics.step`, ms a step, mean of each minute over a whole match (minutes 2 to 20, some 68,000 steps a run, both builds side by side):

| | Batch 2 | Ship fix | | Worst minute before | after |
|---|---|---|---|---|---|
| Seed 3 | 1.70 | 1.24 | -27 % | 2.48 | 1.68 |
| Seed 4 | 1.71 | 1.20 | -30 % | 2.25 | 1.40 |

- The median step stays at 0.9: the fix removes the expensive steps, not the ordinary ones.
- At two steps a frame that is about **1 ms of `game` on average and up to 3 ms in bad stretches** on the desktop. The phone is some 9 to 10 times slower in `game`, so perhaps 9 to 10 ms on average there. That is arithmetic, not a measurement.

**Why it is not bit-identical.** The constant removals also shuffle the tree. Without them, pairs that begin to touch in the same step come up in another order. On seed 4 an APC driving onto a landing craft settles 0.1 mm differently at second 322, and from there the battle takes another course. Checked on seed 4 with two control builds: the rewritten code that still switches the pieces off again in every step is the same as Batch 2 to the last bit; the one that only leaves out that repeated switching differs from the same second on. So it is the engine's tree order and nothing in the game's rules. The fixed build repeats itself exactly: two builds with the fix, both seeds, the same to the last bit.

## 3. Garbage, deopts, engine calls

| | Batch 2 | `batch3-cpu` | |
|---|---|---|---|
| `game`, minute 16, seed 3, ms | 19.21 | 19.96 | noise |
| `game`, minute 16, seed 4, order swapped, ms | 15.32 | 14.64 | noise |
| `physics.step` a frame (2 steps), seed 3 / 4, ms | 5.09 / 2.32 | 5.21 / 2.28 | same |
| Garbage a frame, minute 16, two runs, KB | 541 and 428 | 449 and 440 | no proven change |
| Deopts, minute 5, side by side | 269 (189 in the last batch) | 219 | no proven change |
| Rapier calls a frame, minute 5 | 5,115 | 4,853 | nothing was cut on purpose |

(The seed 3 row was timed with `2f5f70d`, before `pushOut` was put back.)

And the ship fix in the same two rounds: seed 3 `game` 19.21 to 16.20 (-16 %), `physics.step` 5.09 to 2.29 (-55 %); seed 4 `game` 15.32 to 15.58, `physics.step` 2.32 to 2.24: no gain, because no bad stretch fell into that window. These battles are no longer the same one, so `game` compares only roughly.

- **Garbage.** What is left: Rapier's own numbers read back 40 KB, wreck baking and the vehicle batch up to 85 KB (drawing, off limits), then more than a hundred places of 2 to 18 KB each: numbers that V8 puts in a box. The runs of one and the same build differ by more than all of this batch's edits together.
- **Deopts.** Of the 219, 61 are V8 moving a running loop to faster code (not a loss), about 80 are branches met for the first time, 71 a new object shape. I found none that keeps coming back in every frame.
- **Rapier calls.** 2,056 of 4,853 are x, y, z of vectors being written, 494 `isSleeping`, the rest one read each of speed, place and turn per body and step. No duplicates worth removing are left. Writing the vectors straight into the engine's memory would save about 0.03 ms.
- **SIMD in the game itself**, same round as seed 3 above: `physics.step` 5.09 to 3.76, `game` 19.21 to 17.39, but in another battle with fewer men alive (1,052 against 1,120), so the replay in section 1 is the figure to go by.
- **Tried and taken back:** a packed list for `pushOut`: 0.052 to 0.041 ms a frame for 727 men, not worth the code.
- **Left alone:** `_simulate` loops, naval, `perception-utility.ts`, `crowd.js` (0.39 ms), `learning.js`. Outside the engine and the drawing no function is above 0.7 ms, and nothing I tried gave a measurable gain.

## 4. Worker

See [worker.md](worker.md). In short: `navigation.js` alone gives about 1.2 ms on the desktop and changes the battle; the whole simulation is the only move that matters, is very large, and does not make the battle itself any faster.

## 5. Checks

| | `batch3-cpu` | `batch3-ship-colliders` |
|---|---|---|
| Typecheck | clean | clean |
| `npm test` | 14 of 14 scripts | 14 of 14 scripts |
| Whole browser run (`e2e`) | 36 of 36 | not run |
| step-rate, picture, late-shader | 21, 10, 63: all pass | not run |
| transport | 6 of 6 | 6 of 6 |
| moored-ship | 18 of 18 in one run, 17 of 18 in four | 17 of 18 in four runs, 18 of 18 in one |
| vehicle-occupants | 21 of 23, the same two as before | not run |
| Soak, 600 s | seed 1 passes, seed 2 one stuck vehicle, seed 3 one stuck man | the same three results |

- **The moored-ship miss is the test, not the hull.** Two of its 400 rays graze the corner of a building on the pier. The ship drifts a few centimetres between the two rounds, and the corner gets in the way. The same two rays also differ when her boxes are compared with her boxes, on both branches. The test was left as it is.
- The soak failures on seeds 2 and 3 are the known ones from Batch 1 and 2.
- The option branch still needs the full browser run before it goes into an APK.
