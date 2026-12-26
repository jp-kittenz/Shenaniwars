# Overnight performance pass, 25-26 December 2026

**In short:** on the desktop harness `game` is about 6 % lower, early and late, `draw` is unchanged, and several one-frame
spikes are gone. The battle is the same to the last bit. **This does not bring the Snapdragon 685 to 30 FPS**: its late frame
was 150 ms of main-thread work, and what is left is spread thin over many parts. Nothing here has run on the phone yet.

Every figure below marked *desktop* is a **desktop hypothesis** (Chromium, software GL), not a phone result.

## 1. Branch and commits

- Branch `batch3-cpu`, not pushed, not merged. Base `28913a6` (code identical to your phone build `573381f`: only docs in between).
- Final code: `06c686a`. The commit with this report sits on top of it.

| Commit | Files | Why | Before -> after (desktop) |
|---|---|---|---|
| `007dfba` perf(debug) | frame-meter, game, director, debug-panel | `ai` and `ships` split into pieces, only while the readout is on | tool, no gain |
| `b115469` perf(fx) | rocket-fx, fps-bench | Puff size, strength and colour worked out in the vertex shader | `fx` 1.24 -> 0.82 ms a frame |
| `ca36162` perf(ai) | vehicle-orchestrator | Vehicles headed for each flag counted once | 0.098 -> 0.043 ms a frame |
| `894fb0d` perf(crowd) | crowd | Push-apart stops at the first neighbour already seen | 0.328 -> 0.194 ms a frame |
| `56939a3` perf(mines) | utilities | Men near a mine from a flat list | 0.138 -> 0.075 ms a frame |
| `85fbf31` perf(wrecks) | voxel-destruction, wreck-bake, turret-toss | A wreck's versions baked over the next frames | frame of the wreck 20-195 -> 4-60 ms; the largest still costs one later frame of ~90 ms |
| `6a42c5c` perf(ai) | navigation | Danger zones: only those that moved are redrawn | one side 1.40 -> 0.40 ms, longest 6.0 -> 1.6 ms, every 2 s |
| `c9a9c1a` perf(nav) | navigation | Which regions meet across a border is remembered | 60 paths: on foot 150 -> 127 ms, vehicles 258 -> 224 ms |
| `741d763` perf(ships) | ships | A draft's sea-room grid without garbage | 13.7 -> 1.9 ms, one frame per draft |
| `4afae5a` perf(ai) | medical | Casualty pick-up counts among the downed only | 0.46 -> 0.12 ms a call |
| `047030c` perf(hud) | hud | The minimap draws only what lies on it | 1.30 -> 0.60 ms a redraw, 8 a second (at 6-12 FPS: nearly every frame) |
| `a5dd0c8` perf(mem) | physics, structures | No second copy of collider shapes, one shared empty list | 1,025 -> 998 MB; no clear time gain |
| `5ccdf06` refactor(vehicles) | vehicles | The hard-coded `dt = 1/60` in `_ride` | no change today: it is only ever called with 1/60 |
| `06c686a` fix(debug) | debug-panel | `jsHeap~` says what it counts | label only |

`a5dd0c8` edits `physics.js`, but only the look-up grid and the set-up of static colliders. The 60 Hz step and `config.js` are untouched.

## 2. Scoreboard

The phone columns are your screenshots of `573381f`. **The phone "after" is empty until you test.** Desktop: the same battle in both
builds, paired frames. Whichever build runs second pays a few percent, so both orders were run and averaged (early 3 runs, seed 3;
late 5 runs, seeds 3 and 4). `phys` is the same code in both and serves as the control.

| ms | Phone early | Phone late | Desktop early | Change | Desktop late | Change |
|---|---|---|---|---|---|---|
| **game** | 69 | 117-120 | 10.38 -> 9.79 | **-6 %** | 15.84 -> 14.87 | **-6 %** |
| game median | | | 9.7 -> 9.1 | | 14.6 -> 13.8 | |
| game p95 | | | 16.8 -> 16.0 | | 25.2 -> 23.9 | |
| game max | | | 43 -> 38 | | 71 -> 59 | |
| phys (control) | 4.8 | 11 | 1.41 -> 1.37 | -2 % | 2.06 -> 2.05 | 0 % |
| veh | 8.6 | 13-14 | 1.56 -> 1.52 | -2 % | 1.72 -> 1.71 | -1 % |
| ships | 7.0 | 12-13 | 0.98 -> 0.94 | -3 % | 1.56 -> 1.52 | -3 % |
| ai (with men) | 27 | 46-49 | 2.45+1.33 -> 2.39+1.25 | -4 % | 3.85+1.93 -> 3.79+1.88 | -2 % |
| men | 8.9 | 13-14 | 1.33 -> 1.25 | -6 % | 1.93 -> 1.88 | -3 % |
| **nav** | 5.7 | 8.4-8.5 | 1.28 -> 1.06 | **-17 %** | 1.51 -> 1.28 | **-15 %** |
| **fx (puffs)** | 0.7 | 6.4-6.8 | 0.08 -> 0.07 | | 1.10 -> 0.64 | **-42 %** |
| **other** | 12 | 12-13 | 0.80 -> 0.69 | **-14 %** | 1.43 -> 1.34 | -7 % |
| draw | 18 | 37-40 | 3.54 -> 3.50 | -1 % | 4.50 -> 4.44 | -1 % |
| cull | 7.3 | 15-16 | 1.86 -> 1.87 | 0 % | 2.39 -> 2.43 | +2 % |
| main | 6.3 | 15-16 | 1.06 -> 1.05 | -1 % | 1.50 -> 1.43 | -5 % |
| draw calls | 67 | 107-117 | 54.0 -> 54.0 | same | 88.1 -> 88.1 (seed 3) | same |
| geometries | 582 | 712-715 | 198 -> 198 | same | 127 -> 127 (seed 3) | same |
| programs / textures | 147 / 83 | 147 / 86 | 147 / 83 | same | 147 / 84 | same |
| full / small GCs | 0 / 3 | 44 / 96 | not compared | | not compared | |
| memory after a full collection | | 1,221 MB shown | | | 1,025 -> 998 MB (minute 3) | -3 % |

- **Sure:** `fx`, `nav`, `other`, `men`: down in every run or nearly so. **Not sure:** `veh`, `ships`, `ai` without `men`, `draw`: within the noise.
- One of the five late runs showed `game` +0.02 ms, with its `phys` 7 % up on unchanged code. It is in the average.
- The desktop figures leave out the driver and, for the minimap, the painting of the canvas.
- One full collection: about 185 -> 163 ms in this run, 212 -> 207 in the one before. Not claimed as a gain.

## 3. Root causes

**5,822 puffs.** Not a leak. The smoke pool sat full at its limit (5,200 on MEDIUM); the rest are `particles.js` sprites. Each puff's
look was worked out and sent every frame. Now only place and age are. Same limit, same look: `docs/receipts/overnight/smoke-before-after.jpg`.

**`ai` without `men`.** Late, desktop: act 1.5-2.1 ms, think 0.6, see 0.5, orders 0.3, rays 0.2, squads 0.2, command 0.15, grid 0.14,
tactics 0.01. No single culprit: act is a thousand men and crews deciding where to step. The phone readout now shows this split (page 2).

**The ~48 ms `ai` spike.** Four one-frame jobs were found and fixed; which of them your phone caught is not known:
- danger zones for vehicle routes, 12 ms every 2 s
- baking a wreck and its thrown turret, 20-195 ms
- choosing casualties to pick up
- the sea-room grid (next point)

**`ships` 24 ms.** `navalAI._station` -> `seaRoomNear` -> `_clearFor`: the first time a ship of a given draft looked for a place, a grid
was built with eight small arrays per cell. Fits a one-frame spike; to be confirmed on the phone.

**Geometries +133.** Not a leak. The scene holds 1,907 at the start and 1,913 at minute 15. three.js counts one when it is first drawn,
and some 1,590 vehicle parts are first drawn when you come close to them.

**`cull` and `main` doubling.** More vehicles really moving in view. The matrix walk visits about 1,540 nodes a frame and 1,107 of them did
move; unseen models are already skipped. No waste found that could go without merging model parts. **No draw commit was kept.**
Close-up soldiers were left alone: nothing easy and safe there.

**`jsHeap~` 1221 / 1221 / 1078.** used / total / limit. Chromium counts typed arrays (about 900 MB) in the first two, while the limit is for V8's own
objects, some 110-130 MB. So 1221 of 1078 is no overflow. `appPss` 447 MB is the app process only; this memory is in the
WebView's sandboxed process. **Real total use is therefore well above 447 MB.** Largest owners: navigation grids ~200 MB, vehicle models
~195, scene ~110, ships ~100, terrain ~66.

## 4. Test gates

| Gate | Baseline `28913a6` | Final `06c686a` |
|---|---|---|
| `npm test` (14 suites), typecheck | pass | pass |
| step-rate-test | 21 of 21 | 21 of 21 |
| transport-test | 7 of 7 | 7 of 7 |
| vehicle-occupants-test | 21 of 23 | 20, 21, 21, 21 of 23 |
| tactic audit, 6 scenes | reference | identical, every number |
| Soak 600 s, names off the dice, seeds 1-6 | 1 pass, 5 fail | **same fingerprints, same breaches** |
| Soak 600 s, as it stands, seeds 1 / 2 / 3 | pass / fail / fail | fail / pass / fail |
| e2e | not run | 36 of 36 |
| `npm run build` | | clean |

- **Why the plain soak differs.** The new smoke buffer is of a kind three.js names with `Math.random`, and the soak draws the battle from the same dice, so it
  plays another battle. Tested commit by commit: only `b115469` shifts it. With three.js's names taken off the dice, baseline and final match on six seeds to the last bit.
- **By the letter, seed 1 is a new failure**: an engineer vehicle (cev 34) stuck at a ship, t 468. The baseline has the same breach on seed 2 (cev 101, at a building).
- **vehicle-occupants**: the two known jeep failures every time; the one 20 is "riders are thrown clear", which fails about 1 run in 8 by chance.
- **Old jam worth a look**: in the baseline too, a man gets stuck at the same spot, about (1803, -294) at Torsa's base, near t 120, on seeds 3, 5 and 6.

## 5. Tried and not kept

| Experiment | Result |
|---|---|
| **Men stepping aside for vehicles at the true frame time** (`docs/receipts/overnight/dodge-real-step.patch`) | A real bug: they move 1/60 s per frame, so at your phone's frames only half as fast as they should. The fix passes seeds 1 and 2, but on seed 5 brought "man under the ground", which the baseline never has. Rejected by your rule |
| Ship routes on reused grids | 0.32 -> 0.25 ms on average, longest 3.9 -> 15.8. No clear gain |
| Path search: each side cell asked once | 198.0 -> 196.8 ms and 307 -> 301 ms for 60 paths. Noise |
| Bots' flashlights skipped early | 0.093 -> 0.080 ms. Noise |
| Second ground and ship-wall look-up for men | 1.40 -> 1.40 ms |
| Seat filling skips squads with nobody free | 0.43 -> 0.40 ms once a second. Noise |
| `combat.js:645` impact objects, vectors in `vehicle-damage.ts` | 2.5 of ~576 KB garbage a frame, and none. Not worth an edit |
| Spreading the once-a-second crew job | About 1 ms. Would change the battle for a gain too small to measure |

Seen, not worked on: `chunks._build` bursts of 21-23 ms while chunks stream in, and one-off `fieldOps._mortarTick` 10-18 ms.

## 6. Phone check

```
git switch batch3-cpu
npm ci && npm run build && npx cap sync android
cd android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

MEDIUM, MAX STEPS 2, DEBUG on, the same spawn as last time. Let the phone cool first: the last run was at therm 3 SEVERE.

1. **00:13:** page 1 and page 2. Compare `game` 69, `other` 12, `nav` 5.7, `ships` slowest 24.
2. **Sim minute 15:** page 1 and page 2. Compare `game` 117-120, `fx` 6.4-6.8, `nav` 8.4, `ai` slowest 63.
3. On page 2 the lines `ai grid ... act` and `ships move ... draw` (average / longest) say where the next work belongs.
4. COPY at minute 15 holds the last minute in full.
5. For memory: `adb shell dumpsys meminfo | grep -iE "shenaniwars|sandboxed"`, both processes.
