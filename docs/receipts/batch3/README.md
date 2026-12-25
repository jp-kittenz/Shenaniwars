# Batch 3: physics engine, leftover garbage, Worker check (from `60245b9`)

No APK was built and the Batch 2 APK (`4a1d4df`) is untouched. Everything here was measured on a desktop (4 cores), nothing on the Snapdragon 685. Drawing, shadows, resolution, LODs and AI rules were not touched.

**Result**

- The safe part (`batch3-cpu`) plays the same battle to the last bit and is **not measurably faster**. The leftover garbage and deopts are a long flat tail.
- The one real find is in the physics step: moving ships make Rapier rebuild its whole search tree. The fix takes about **-28 % off `physics.step` over a 20-minute match, -65 % in the worst stretches**. It is not bit-identical to Batch 2. Approved on 25 December 2026 and merged into `batch3-cpu` after the two gates in section 6.
- SIMD: -5 to -14 % of the step by itself, changes the battle from second 5 on. Parked for that reason, not for WebView support.

| Branch | What | Battle against Batch 2, 6 minutes |
|---|---|---|
| `batch3-cpu` (`2f5f70d`, `4a2db2d`) | fewer throw-away objects in ships, mines, medics, trees under vehicles, navigation regions, field duties | seeds 3 and 4: the same to the last bit |
| `batch3-ship-colliders` (on top of it) | switched-off hull pieces leave the moving ship | seed 3: the same. Seed 4: differs from second 325 |

## 1. Rapier version and SIMD

- Installed: `@dimforge/rapier3d-compat` 0.21.0, the plain build. It is the newest on npm. The dynamic BVH and the persistent islands are already in it: **no upgrade to be had**.
- `rapier3d-simd-compat` 0.21.0 has the same API. WASM 3.29 MB against 3.08 MB, bundle chunk 4.61 MB against 4.34 MB.
- Android System WebView has WASM SIMD since version 91, so support is no argument against it. Not tried on a phone; to be judged there once the phone's WebView version is known.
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
- At two steps a frame that is about **1 ms of `game` on average and up to 3 ms in bad stretches** on the desktop. **What it gives on the Snapdragon 685 is not known.** Refitting a tree of 46,000 colliders walks a lot of memory, so the A73's caches and the LPDDR4X could make it matter more or less than here (desktop hypothesis).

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
| Whole browser run (`e2e`) | 36 of 36 | 36 of 36 |
| step-rate, picture, late-shader | 21, 10, 63: all pass | not run |
| transport | 6 of 6 | 6 of 6 |
| moored-ship | 18 of 18 in one run, 17 of 18 in four | 17 of 18 in four runs, 18 of 18 in one |
| vehicle-occupants | 21 of 23, the same two as before | see section 6 |
| Soak, 600 s | seed 1 passes, seed 2 one stuck vehicle, seed 3 one stuck man | the same three results |

- **The moored-ship miss is the test, not the hull.** Two of its 400 rays graze the corner of a building on the pier. The ship drifts a few centimetres between the two rounds, and the corner gets in the way. The same two rays also differ when her boxes are compared with her boxes, on both branches. The test was left as it is.
- The soak failures on seeds 2 and 3 are the known ones from Batch 1 and 2.

## 6. Gates before the merge (25 December 2026)

Desktop harness only. Nothing here is a phone figure.

**Garbage on seed 3: no leak, and not the ships.** Eight windows of 120 frames each, one after another from minute 16, tank view, sampled KB a frame:

| | Eight windows | Mean | ships.js + craft-ops.js |
|---|---|---|---|
| Seed 3, Batch 2 | 681 636 489 487 519 541 513 493, later 954 | 545 | 26 |
| Seed 3, ship fix | 761 625 560 544 684 797 833 712, later 661 | 690 | 18 |
| Seed 4, Batch 2 | 743 803 978 754 771 572 528 519, later 456 | 709 | 22 |
| Seed 4, ship fix | 682 587 622 467 597 478 488 435, later 404 | 544 | 12 |

- The Batch 2 build reaches 954 and 978 by itself. One window, as the 1,055 was, says little.
- The two seeds point opposite ways: +27 % and -23 %. The mean of both is 627 and 617.
- The ship code makes less garbage than before in both.
- On seed 3 the surplus of 145 is 59 of wreck, vehicle and building baking (other things were blown up) and 93 of ordinary functions such as `_captureTick` and `symbology`, less 8 from the ships.
- Those functions are not called more often (`_captureTick` 2.1 and `symbology` 1.0 times a frame in both builds). They make more garbage while V8 has not optimised them. Proof: with eight functions held at V8's slow tier, one and the same Batch 2 build goes from 954 to 1,597 (seed 3) and from 456 to 1,171 (seed 4).

**Colliders stay flat.** Counted every minute, minutes 1 to 20:

| | Minute 1 | Minute 10 | Minute 20 | Placeholders at 20 | Orphans | WASM memory |
|---|---|---|---|---|---|---|
| Seed 3, Batch 2 | 46,304 | 45,804 | 44,907 | none | none | 74.3 MB throughout |
| Seed 3, ship fix | 46,304 | 45,486 | 44,879 | 2,202 | 0 | 74.3 MB throughout |
| Seed 4, ship fix | 46,305 | 45,786 | 45,158 | 2,474 | 0 | 74.3 MB throughout |

- A placeholder takes the place of a piece, it does not come on top. Sinking removes hers with her.
- 200 forced rounds of switching every ship over, 545,000 and 620,000 switches: at most 10 colliders more (compound shapes made for the first time, one per ship, as before), WASM memory unchanged, JS heap within 1 MB.
- JS heap with typed arrays, after a forced collection: 1,016 MB at minute 1, 1,067 (Batch 2) and 1,091 (fix) at minute 20. The forced switching adds nothing, so the difference is the battle. **About 1 GB in the renderer process is the RAM figure to check on the phone** (`dumpsys meminfo`).

**Suites on `batch3-ship-colliders`**

- `e2e`: 36 of 36.
- `vehicle-occupants`: 20, 21 and 21 of 23. The known two fail each time. The third miss, "riders are thrown clear", is chance: a destroyed tank does 70 damage to a random part of each rider, and a hit to the head kills. Repeated 24 times on each build: 3 scenes with one man lost, 3 of 120 men, on both.
- `craft-sim`, 300 s of landing craft at work: no errors. `transport` 6 of 6 and `npm test` 14 of 14 as in section 5.

## 7. For the next pass (ordered 25 December 2026; point 1 is done, section 8)

Points 2 and 3 start when the Snapdragon 685 figures are in. The Batch 3 APK was approved and built the same day (section 8).

1. **USB `chrome://inspect`, debug APKs only**, together with the approved Batch 3 APK build.
   - Delete the line `"webContentsDebuggingEnabled": false` from `capacitor.config.json`. Do not set it to `true`: that would switch it on in release builds too.
   - Without the line Capacitor 7.6.11 takes `ApplicationInfo.FLAG_DEBUGGABLE` itself (`CapConfig.java:247, 288`, handed to the WebView in `Bridge.java:641`), so no Java is needed.
   - Check before sending: the packed `capacitor.config.json` holds no such key, the debug APK is debuggable, a release build is not.
2. **What holds the 1.0 to 1.1 GB JS and typed-array heap?** (desktop figure, medium, after a forced collection, the same in Batch 2 and Batch 3)
   - A real LMK risk on the Snapdragon 685: it stands in the sandboxed renderer process, next to the GPU buffers and textures in the app process. Weigh both.
   - Take a heap snapshot at minute 1 and at minute 20, sorted by owner: typed arrays against objects, and what is loaded at the start against what grows (some 50 to 75 MB in 20 minutes).
   - Known so far: the navigation grids are about 220 MB by their dimensions (`worker.md`); WASM memory is 74.3 MB, of which Rapier has 68.5 and three.js's mesh simplifier 5.75. Whether the heap figure includes it has to be checked. The rest has not been traced.
   - On the phone: `adb shell dumpsys meminfo com.shenaniwars.game` and the same for the `sandboxed_process` of the WebView.
3. **`CLAUDE.md` goes to `port-v14-features`** with the merge of `batch3-cpu`, so that branches made from it inherit it. Check that it is there after the merge.

## 8. Batch 3 debug APK: the readout and USB inspection (25 December 2026)

**Two pages on a phone** (PAGE), one text on a desktop. Pictures: `readout-*.jpg`, taken in the desktop harness; in the 2340 x 1080 ones Android's answers are made up to show the longest lines.

| Line | What it is |
|---|---|
| `build … wv … simd coi sab dtq` | commit, branch, debug / release / web; WebView version (from Android itself in the debug APK) |
| `x0.57 tried: …` | the scaler's last answer, with the time it was given, on a line of its own. Stays until the next trial has an answer; COPY has all of them |
| `game / draw / wait` | average over about a second (before: over two seconds), this readout's own work taken out |
| `step 28 ms x 2.0 = 56 of game 85` | all fixed steps: ships, vehicles, Rapier |
| `game phys veh ships air ai nav fx other` | add up to `game`. `phys` is Rapier's step alone; `ai` includes `men` (soldiers' bodies, wounds and models), shown again in brackets; `air` is aircraft, tower and air defence; paths the AI asks for on the spot count as `ai` |
| `draw cull shadow main post` | time to hand the draws over, no `gl.finish()`. Not the GPU's time |
| `slowest …` | the slowest frame of the last two seconds, its parts and what happened in it. `GC?`: word of the clearing came one frame later |
| `ent`, `shots`, `puffs`, `col`, `bod` | alive / all men, crewed / working vehicles, ships, projectiles, smoke and particles, Rapier's colliders and bodies |
| `wasm`, `jsHeap~` | Rapier's memory exactly (68.5 MB; the 74.3 of section 6 counted the mesh simplifier's 5.75 as well); the page's heap roughly: used / reserved / limit |
| `therm`, `ram`, `appPss` | asked every 15 s, debug APK only. `appPss` is the app process, not the page's |

- `jsHeap~` may stand still for minutes on end: Chromium rounds and holds the figure back on purpose (seen here: 48 MB more in six seconds, the figure did not move). COPY says when it last moved. For real figures: `dumpsys meminfo`, or a heap snapshot in `chrome://inspect`.
- Garbage per frame (`alloc`) is left out: with that heap figure it cannot be told on the phone.
- A page's clock is good to 0.1 ms. The averages are finer than that, a single frame's parts are not.
- Page 1 counts no draws by owner, so it disturbs the frame least. Page 2 does so once in two seconds, as before; that frame is kept out of the averages.
- `poll` marks a frame in which Android was asked, in case that alone costs time on the phone.

**Cost** (desktop hypothesis): 183 clock readings a frame, 0.04 ms; the text, twice a second, brings the readout to about 0.2 ms, shown as `meter`. 24 pairs of runs with it on and off, twice: median +0.6 and -0.2 ms of 11.5, pairs from -5.9 to +5.6, so nothing measurable. Off, a frame pays only comparisons.

**The battle is untouched:** the same to the last bit as before, readout off (seeds 3 and 4, 5 minutes) and on (seed 3, 3 minutes).

**USB inspection**, read from the packed APKs:

| | Debug | Release |
|---|---|---|
| `webContentsDebuggingEnabled` in the config | not there | not there |
| `android:debuggable` in the manifest | true | not there |
| So Capacitor sets `setWebContentsDebuggingEnabled` | **true** | **false** |
| Diagnostics plugin in the code | yes | no |

- The Android side is compiled but has not run on a phone. Its page side is tested against a stand-in (`tools/debug-readout-test.mjs`).
- `npm test` and the readout test at 1600 x 720 and 2340 x 1080 pass; `e2e` 36 of 36.
- APK: `Shenaniwars-SD685-batch3-573381f-debug.apk`, sha256 `eaf50f65bfea…`, signed like the Batch 2 one, so it installs over it.
