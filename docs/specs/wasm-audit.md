# Rust to WASM: what is worth moving, and what is not

Read-only audit of commit `354f013` (24 December 2026). Nothing under `src/` was changed. Target: 30 fps locked (33.3 ms) on a Snapdragon 685 (Cortex-A73/A53, Adreno 610, LPDDR4X), 250v250, MEDIUM, no fewer AI turns, no loss of picture.

**Result**

- The frame is slow because of scattered memory and repeated work, not because JS is slow at arithmetic. One file of 238 meets the bar for a port: `systems/navigation.js`, and it gains 1.4x, not 5x.
- Plain JS and engine fixes: estimated **-4.5 to -7 ms** of `game` and -1 to -2 ms of drawing. A WASM crate after that: estimated **-0.5 to -0.9 ms**; pathfinding in a Worker about 1 ms more.
- One fault stands out: ships keep 122,717 unused geometries alive. Dropping them cut a forced full collection from **233 to 79 ms** (measured on desktop, in the page only).
- This probably does not lock 30 fps in the worst scenes by itself. See section 10.

## 1. How it was measured

| Run | Seed | Match time | Shots per 5 s, three blocks before | `game` ms/f with profiler | without | draw |
|---|---|---|---|---|---|---|
| a3 | 3 | 16:02 | not logged | 33.2 | 36.0 | 8.2 |
| a4 | 4 | 16:02 | not logged | 34.7 | 36.9 | 10.2 |
| c3 | 3 | 16:02 | 1156, 1502, 1512 | 31.6 | 40.1 | 8.2 |
| c4 | 4 | 16:02 | 693, 928, 1444 | 38.2 | 33.6 | 11.0 |
| h3 (heavy) | 3 | 13:27 | 1195 to 2051 | 31.5 | 25.0 | 5.3 |
| hot | 3 | 18:02 | 709, 759, 626 | 30.8 | 24.0 | 5.5 |

- Unminified build of the same commit, Chromium 158, 2.1 GHz Xeon, MEDIUM, night with rain, 206 vehicles, 1,147 men with ship and hospital staff, about 1,000 to 1,130 of them alive.
- "Minute 16" below is the mean of a3, a4, c3 and c4. "Heavy combat" is the mean of h3 and c3. `hot` was to wait for 1,500 shots per 5 s, never got there and stopped at its limit, so it is not used as heavy combat.
- Runs with and without the profiler are different stretches of the match. Noise is large: 34 to 40 ms for the same minute. **Differences under about 10 % mean nothing.**
- Each file's figure includes the browser and library code it calls directly (so `renderer.js` carries three.js, `physics.js` carries Rapier).
- The phone: no SD685 was available. Your overlay showed `game` 22 to 36 ms at minute 21, about the same as this desktop, so 1.0 to 1.2 times is assumed. **Every A73 statement here is reasoning, not a measurement.**
- **Not measured:** the player's own code (`entities/player.js`, weapon handling); the camera flew free.

## 2. Toolchain

| Tool | Here? | Note |
|---|---|---|
| `rustc`, `cargo` 1.97.0, `rustup` 1.28.2 | yes | host target only |
| `wasm32-unknown-unknown` | **no** | `rustup target add wasm32-unknown-unknown`; its server can be reached from here |
| `clang` 18.1.3 + `wasm-ld` | yes | builds wasm32 with SIMD; used for the kernels in section 7 |
| `wasm-opt` | **no** | in npm package `binaryen`, reachable |
| `wasm-pack`, `wasm-bindgen`, Emscripten | **no** | not needed: a `no_std` crate with plain exports does |
| Android NDK | **no** | not needed |
| CI | **none** in the repository | not needed: the `.wasm` can be built here, but then the build script must be committed with it |

## 3. What Android WebView allows

- **No `SharedArrayBuffer`.** A Worker cannot see the main memory. Anything split off sends `ArrayBuffer`s back and forth (transfer: no copy, but the sender loses the buffer), so it needs two or three buffers in rotation and answers arrive at least a frame late.
- **`simd128` from Chromium 91.** The app's `minSdkVersion` is 23, and WebView is updated separately, so an old one is possible: test with `WebAssembly.validate` and keep the JS path.
- WASM memory must not grow: growing detaches every typed-array view JS holds. Reserve it all at the start.
- `simd128` has no gather and no 256-bit lanes. It suits loops that read memory in order.

| Loop | Lanes independent? | SIMD verdict |
|---|---|---|
| Sphere against view planes (`batch-cull`, chunks, shadows) | yes | good |
| Pose or matrix composition | yes | good, but few are needed per frame |
| Smoke and spark integration (`rocket-fx`, `particles`) | yes, once kinds are split | good; `pow` and `exp` need approximations |
| Sight line over the height field | yes, 4 samples at a time; early exit in groups | good even with lanes loaded by hand (measured) |
| Height and normal at a point | per query; only useful in batches | callers ask one at a time and branch on the answer |
| Deck lookup `_decked` | no: list lengths vary | scalar |
| Wheels | almost: few per vehicle, contact branches, sums into one body | scalar |
| Pathfinder (heap, 8 neighbours) | **no**, sequential | scalar |
| Perceive, choose target, tactics | **no**, branchy | none |
| `Soldier.update` | partly (motion yes, stance, falls and decks no) | scalar |
| Ship motion | few items, long dependent formulas | scalar |

## 4. Where the frame goes

Mean at minute 16, inclusive, profiler on: 34.4 ms. AI (`director.update`) is 8.0 of it. **The rest is 26.4 ms** in these runs (your figure of 22 comes from an earlier, lighter set at 30 ms; the shares are what matters).

| Part | ms/f | Of which |
|---|---|---|
| Vehicles | 6.14 | fixed step 2.51 (wheels 1.05, jets .58, helicopters .20), `update` 1.97 (visuals 1.28), interpolate .68, capture .52, aim .46 |
| Physics step (Rapier, already WASM) | 4.20 | collision about 2/3, solver 1/3 |
| Small systems together | 4.82 | utilities .55, crowd .49, field-ops .49, roadkill .46, atmosphere .45, rocket-fx .45, combat .39, learning .35, hud .31, chunks and trees .25, downed .24, capture .22, flashlights .17 |
| Men: `Soldier.update` | 2.45 | itself 1.09, ground under the feet .68, push-out of props .29 |
| Ships | 2.28 | fixed step 1.72, render .34, update .22 |
| Naval extras | 1.11 | weapons .38, crew .25, aircraft .24, lights .24 |
| Pathfinding | 1.25 | expand 1.02 |
| `_simulate` itself | 1.25 | loops over all men: cache misses |
| Soldier renderer | 1.05 | |
| Everything smaller, collections, browser | 1.9 | |

Inside AI (8.0): agent update 3.47, tactics 1.15, perceive .95, vehicle orders .83, convoys .36, sight lines .23, grid .21.

What you asked to see by name:

| Item | Cost | Finding |
|---|---|---|
| `updateMatrixWorld` | 0.98 ms (draw) | 5,728 nodes; 1,785 matrices composed, **1,566 of them unchanged**. By caller: `still-walk` about 34 %, `atmosphere` about 25 %, `_cullHide` 13 %, `renderer` 11 % |
| Shadow pass on the CPU | 2.78 ms (draw) | walking the caster list and submitting calls |
| Materials and uniforms | 2.0 to 2.4 ms (draw) in `setProgram` | uniform upload .83, finding the program .15 |
| Building the draw list | 0.97 ms (draw) | |
| HUD, DOM, layout | 0.31 ms script; 0.15 to 0.25 ms browser | 2.4 DOM writes a frame. No forced layout problem |
| Particles | 0.49 `rocket-fx`, 0.08 `particles` | |
| Same-second SIEGE open and close | **0.013 ms** | 60 thinks in 30 s: opened 24 times, closed 23. Odd behaviour, not a cost |
| Full commander think | about 2 ms, once every half second | 0.11 ms/f |

### Rapier: crossings, rays, colliders

- **About 6,290 calls into WASM a frame, plus 5,850 calls back** (small objects handed to JS). The largest: `isEnabled` 1,275, `isSleeping` 841, vector new and free 718 each, `linvel` 526, `translation` 469, `rotation` 467, `applyImpulse` 253, `angvel` 218. The JS wrapper costs 0.45 ms and 85 KB a frame. Most answers do not change within a step.
- **Ground heights are not rays.** 0 rays for ground: 1,625 `height`, 7,160 `baseHeight`, 349 `normal` a frame, all plain JS on the height field.
- **About 66 real rays a frame, about 0.2 ms together** (1.5 to 12 us each): bullets 20, sight lines past hulls and cover 15, aircraft looking down 10, throwables 7, the rest 14.
- Colliders 45,583: buildings 19,526, trees 18,929, ships 3,065, rocks 2,111, vehicles 220. The step costs 1.5 to 2.4 ms. Taking the tree colliders out saved 0.1 to 0.6 ms in one test and nothing in another: **not proven worth doing**.

## 5. What runs twice a frame

At `steps 2.0/f` exactly five calls repeat; everything else runs once:

| Call | ms/f for both |
|---|---|
| `physics.step` | 4.20 |
| `vehicles.fixedUpdate` | 2.51 |
| `ships.fixedUpdate` | 1.72 |
| `vehicles.capture` | 0.52 |
| `navalAir.fixedUpdate` | below 0.1 |
| **Together** | **9.0** |

Frames with two steps were 5.5 to 8.4 ms longer than frames with one. AI, `Soldier.update` and pathfinding do **not** repeat. At 33.3 ms the clock needs two steps anyway, so this stays unless the step length changes, which you have ruled out for now.

## 6. Garbage and full collections

Sampled 1,427 KB a frame at minute 16 (1,206 to 1,668): own code 1,247, three.js 95, Rapier wrapper 85.

| Pattern | KB/f | Share |
|---|---|---|
| **Boxed numbers, 12 bytes each** | 1,027 | **72 %** |
| Small objects and iterator results, 16 to 76 bytes | about 240 | 17 % |
| Large objects, over 1,200 bytes (half of it one burst of building rubble in c4, a third three.js `getParameters`) | 76 | 5 % |
| Everything else | about 85 | 6 % |

Through built-ins: `Math.hypot` 51, the finalizer list of Rapier's wrapper 42, `push` 35, `join` (three.js program keys) 12, iterators 10, `sort` 8. `filter` is 0.3. **Array closures and string formatting are not the problem; numbers are.**

By function, KB/f: `Soldier.update` 111, `stepWheels` 94, `learning.update` 39, `Vehicle.altitude` 36, `_simulate` 30, `flyJet` 30, three `getParameters` 28, `_binDyn` 26, ships `_dynamics` 24, `_move` 24, vehicle `capture` 23.

What makes a boxed number (bytes per use, top / middle / first compiler tier):

| Pattern | Top | Middle | First |
|---|---|---|---|
| Write a fraction into an object field | 12 | 12 | 12 to 24 |
| Field that began as `undefined` or `null` | 12 | 12 | 12 |
| Module-level `let` | 12 | 12 | 12 |
| Function that is not inlined: two numbers in, one out | 34 | 34 | 60 |
| `Math.hypot` of three | 24 | 24 | 24 |
| Scratch `Vector3`: set, add, read | 0 | 0 | 228 |
| New `Vector3` that stays inside the function | 0 | 60 | 288 |
| **`Float64Array` element** | **0** | **0** | 12 |

So the cure is typed arrays for state written every frame, not only reuse of vectors.

**Unstable shapes** make both time and garbage worse: vehicles 41 to 46 shapes, ships 28 for 34, squads 42 to 45, `soldier.ai` 10 to 12. By minute 6 the engine had thrown out compiled code about 12,975 times (3,322 in the top tier), mostly because an object had an unexpected shape. `AIAgent.update` and `_simulate` never ran in the top tier.

**three.js builds program parameters again during play** (`getParameters` 28 KB, `getProgramCacheKey` 10 KB a frame, 0.15 ms). Some material is asked for its program again and again. Which one was not traced.

**Collections**

- Small ones: 1 to 3 ms each, one of 9.7 ms.
- Full ones: heap 1,586 MB and 10.6 million objects at minute 16. Final pause 15 and 32 ms here, plus up to 212 ms of marking in slices spread over frames, plus a second of background marking on another core, which on the phone competes for the same memory bandwidth.
- **`game.ships.models` holds 122,717 loose geometries** (102,447 interior, 19,865 exterior, 405 glass) that the merged models have replaced. In the page, on a quiet machine: heap 1,409 to 1,034 MB, forced full collection **233 to 79 ms**, and 60 frames ran afterwards without an error. Your 175 ms should fall by a similar share; that is not measured on the phone.

## 7. Kernels: JS against WASM, measured

Same data and same results, quiet machine, optimised code. WASM built with `clang -O3`; Rust uses the same back end, so expect the same.

| Kernel | JS today | JS flat arrays | WASM | WASM SIMD |
|---|---|---|---|---|
| Sight line, 60 samples over 300 m | 1.94 us | - | 1.83 | **0.67** |
| 4,096 spheres against the view | 55.0 us | 37.5 | 15.0 | **10.0** |
| 2,048 poses to matrices | - | 55.0 us | - | **23.3** |
| Pathfinder, per cell (12 searches, 440,012 cells) | 189 ns | the same: already flat | **137** | not possible |
| One call JS to WASM | - | - | 3.2 ns empty, 12.5 with six numbers | - |

- SIMD wins 2.4 to 3.8 times over flat JS, but these loops together cost under 1.5 ms a frame today, half of which flat arrays already save.
- The pathfinder waits for memory, and WASM waits just as long.
- SIMD gains on the A73 may be smaller than on this Xeon; not measured.

## 8. Verdicts

| Verdict | Files | ms/f | KB/f |
|---|---|---|---|
| `FIX_ALGO_OR_ENGINE` | 10 | 16.1 | 137 |
| `FLATTEN_JS_SOA_FIRST` | 18 | 17.1 | 662 |
| `PORT_RUST_WASM` | 1 | 1.3 | 12 |
| `DO_NOT_PORT` | 209 | 8.9 | 436 |

All 238 files of `src/` are listed: first those that cost something, in full, then the rest in one table. "ms/f" is self time plus library and browser time directly below. Expected gains are **estimates**. They may not simply be added: when one loop no longer pays for the first touch of a soldier, the next loop that touches the same object pays.

### 8.1 Files that cost something

#### `src/systems/renderer.js` (883 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **6.52 ms/f, 5 KB/f** at minute 16; 5.24 ms/f, 6 KB/f in heavy combat. `Object3D.updateMatrixWorld` 0.25, `_cullHide` 0.20, `walk` 0.04, `render` 0.04
- Why: The figure is almost all three.js and the browser below it: scene objects 3.4 ms, shadow maps 2.8, matrix walk 1.0, list building 1.0. About 90 calls a frame each pay for setProgram and uniform checks. 1,566 of 1,785 matrices composed per frame come out the same as before.
- Expected on desktop: -0.6 to -1.0 ms of draw. On the A73: same share or better: pointer chasing, driver calls.
- Layout: none (scene graph).
- Coupling, risk: the "nothing moved" flag must be set by every writer, or things freeze in place.

#### `src/entities/vehicle.js` (1610 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **5.07 ms/f, 205 KB/f** at minute 16; 4.62 ms/f, 191 KB/f in heavy combat. `stepWheels` 0.57, `updateVisual` 0.50, `fixedUpdate` 0.44, `_updateMounts` 0.25, `_updateHatches` 0.24
- Why: Largest JS file by cost. About 200 vehicles come in 41 to 46 object shapes, because about 22 fields are added later (`_slopes`, `_onDeck`, `_trunks`, `_jolt`, `slew`, ...). Each wheel passes doubles to and from terrain calls that are not inlined. Rapier is asked the same thing several times a step (`isEnabled` 1,275 a frame, `isSleeping` 841, ships included). The wheel loop itself is only a few wheels per vehicle, branchy, and ends in `applyImpulse`: a port would cross the boundary per wheel.
- Expected on desktop: -1.0 to -1.6 ms, -150 KB. On the A73: larger than on desktop: fewer cache misses, fewer deopts.
- Layout: `VehState`, 256 slots: Float64 `pos[3n] quat[4n] lin[3n] ang[3n] alt[n]`, Uint8 `enabled asleep alive kind`; wheels Float64 `comp load slip spin gx gy gz` per wheel; read once from Rapier at the start of each step.
- Coupling, risk: every field declared in the constructor; Float64, not Float32, or replays stop matching.

#### `src/systems/physics.js` (271 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **5.01 ms/f, 9 KB/f** at minute 16; 4.12 ms/f, 10 KB/f in heavy combat. `pushOut` 0.29, `losClear` 0.12
- Why: Of 5.0 ms, 4.2 is `world.step`, already WASM (Rapier). JS here is about 0.45 ms (`pushOut`, `losClear`). 45,583 colliders; 158 dynamic bodies, about 80 awake. Contacts come from awake vehicles on terrain and on ship decks.
- Expected on desktop: -0.2 to -0.5 ms. On the A73: same share.
- Layout: `pushOut`: props per grid cell as Float64 `x z r kind`.
- Coupling, risk: solver settings and step count are gameplay: not touched. `losClear` is the one kernel here that suits SIMD (section 7).

#### `src/naval/ships.js` (1696 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **2.08 ms/f, 83 KB/f** at minute 16; 1.95 ms/f, 89 KB/f in heavy combat. `_dynamics` 0.27, `fixedUpdate` 0.20, `_carryVehicles` 0.15, `_steer` 0.14, `_placeDecks` 0.10
- Why: Two faults outweigh the arithmetic. (1) `ships.models` keeps 122,717 loose source geometries for the whole match: about 375 MB, and two thirds of the time of a full collection. (2) The hull step runs twice a frame. 34 ships in 28 shapes.
- Expected on desktop: -0.4 to -0.7 ms, -50 KB; **full collection 233 to 79 ms (measured, desktop)**. On the A73: full collections are the suspected long frames on the phone: possibly the largest win in this list.
- Layout: `ShipState`, 40 slots: Float64 `pos quat lin ang throttle rudder draught list trim`.
- Coupling, risk: `geos` is kept so that "a second build stays possible": build again from the definition instead. Ship pier collision is parked.

#### `src/systems/game.js` (1107 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **1.63 ms/f, 41 KB/f** at minute 16; 1.61 ms/f, 43 KB/f in heavy combat. `_simulate` 1.25, `_roadkill` 0.28, `_crush` 0.05, `_dodge` 0.03
- Why: `_simulate` itself, 1.25 ms: loops over 1,147 men, each reading a few fields of an object of 166 keys. The hottest lines are the first touch of each man (cache misses). `_roadkill` tests men against vehicles for the same reason.
- Expected on desktop: -0.6 to -0.9 ms, -25 KB. On the A73: larger: small L2, no L3.
- Layout: `Men`, 1,280 slots: Float64 `x y z vx vz yaw`, Uint8 `alive stance downed bodyDown seated team player`, Int16 `vehicle squad`.
- Coupling, risk: two copies of one truth: the arrays must be the only store, or be filled at one fixed point per frame.

#### `src/ai/perception-utility.ts` (2286 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **1.61 ms/f, 46 KB/f** at minute 16; 1.54 ms/f, 53 KB/f in heavy combat. `tactical` 0.44, `perceive` 0.41, `selectTarget` 0.17, `execute` 0.10, `wayOut` 0.06
- Why: Its own memory is already flat. The cost is reading soldiers and vehicles as objects per candidate, then scoring with many branches. SIMD does not fit; calls back into game logic are everywhere.
- Expected on desktop: -0.3 to -0.5 ms, -25 KB. On the A73: larger (misses).
- Layout: reads the `Men` arrays; candidates as Int16 id lists.
- Coupling, risk: no change to who is seen or when: same order of candidates, same random draws.

#### `src/world/terrain.js` (229 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **1.36 ms/f, 83 KB/f** at minute 16; 1.14 ms/f, 81 KB/f in heavy combat. `_decked` 0.67, `driveHeight` 0.22, `height` 0.16, `deckAt` 0.12, `_binDyn` 0.11
- Why: Every height query of every man, wheel and shell: 1,625 `height` and 7,160 `baseHeight` a frame, **all plain JS, no rays**. Half the time is one line: opening the 64 m deck bin (array of arrays of objects). `_binDyn` rebuilds the moving-deck bins whenever a deck was placed.
- Expected on desktop: -0.5 to -0.8 ms, -60 KB. On the A73: larger (misses, and boxed returns).
- Layout: bins as Int32 `start[nb*nb+1]` + `item[]`; decks Float64 per deck; `heights` stays one Float32 block, later a view of WASM memory.
- Coupling, risk: rebuild `_binDyn` only for decks that left their bin; `hitDeck` must still give the object.

#### `src/systems/navigation.js` (1333 lines): `PORT_RUST_WASM`

- Measured: **1.32 ms/f, 12 KB/f** at minute 16; 1.75 ms/f, 10 KB/f in heavy combat. `_expand` 0.45, `_pop` 0.36, `blk` 0.13, `_corridor` 0.09, `_push` 0.07
- Why: The one file that meets the bar: already flat (2,500 x 2,500 cells, typed layers, binary heap), no objects inside the search, one call per search. But the measured gain is small: for the same 440,012 cells, 189 ns each in JS, 137 in WASM (**1.4x**), because most of the time is cache misses, not arithmetic. It has a time budget (1.6 ms a frame), so faster cells first shorten the wait for a path, not the frame.
- Expected on desktop: -0.3 to -0.4 ms; in a Worker about -1.2 ms. On the A73: WASM gain similar or smaller; Worker gain larger.
- Layout: layers as views of one WASM memory that never grows (25 MB per Float32 layer): `cost costV g from stamp heapI heapF dyn danger trench`.
- Coupling, risk: sequential, no SIMD. A Worker needs its own copy of the layers and messages for changes; paths would arrive a frame or more later, so battles play out differently.

#### `src/entities/soldier.js` (447 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **1.25 ms/f, 116 KB/f** at minute 16; 1.21 ms/f, 113 KB/f in heavy combat. `update` 1.09, `groundAt` 0.11, `get weapon` 0.04
- Why: One call per living man per frame, 5 to 6 shapes, 166 to 168 keys. `update` alone makes 111 KB a frame, nearly all 12-byte boxed numbers from field writes and non-inlined calls.
- Expected on desktop: -0.4 to -0.6 ms, -90 KB. On the A73: larger (misses, GC).
- Layout: `Men` arrays as for game.js plus Float64 for vertical speed, fall start, lean and step phase.
- Coupling, risk: read by almost every system: move one group of fields at a time, keep accessors.

#### `src/entities/ai-agent.js` (826 lines): `DO_NOT_PORT`

- Measured: **1.12 ms/f, 38 KB/f** at minute 16; 1.08 ms/f, 46 KB/f in heavy combat. `_move` 0.38, `update` 0.32, `_aimAndFire` 0.17, `_watchTraffic` 0.04, `_steer` 0.04
- Why: Decisions, not arithmetic. `update` never runs in the top compiler tier (0 % of frames), `_move` 6 %, `_aimAndFire` 13 %. Likely cause: 10 to 12 shapes of `soldier.ai` (243 to 262 keys).
- Expected on desktop: -0.2 to -0.3 ms from fixed shapes alone. On the A73: same or better.
- Layout: none.
- Coupling, risk: declare all fields in the constructor; no logic change.

#### `src/systems/batch-cull.js` (103 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **1.04 ms/f, 19 KB/f** at minute 16; 0.79 ms/f, 13 KB/f in heavy combat. `planes` 0.58, `cullBatch` 0.41
- Why: Sphere tests are independent per instance. Today they read `_instanceInfo` objects and bounding-sphere objects. `planes()` shows 0.58 ms for 32 compares: I could not explain that (the sampler may charge it for the driver call before it). Kernel, 4,096 spheres: objects 55 us, flat JS 37.5, WASM 15, SIMD 10.
- Expected on desktop: -0.4 to -0.7 ms of draw. On the A73: flat arrays help; SIMD gain likely smaller than on desktop.
- Layout: per batch Float32 `cx cy cz r`, Uint8 `show cast level`, Int32 `start count`.
- Coupling, risk: recompute a sphere only when its matrix changed. First SIMD candidate if still slow.

#### `src/ai/vehicle-pilot.js` (2017 lines): `DO_NOT_PORT`

- Measured: **0.93 ms/f, 62 KB/f** at minute 16; 0.84 ms/f, 48 KB/f in heavy combat. `flyJet` 0.19, `driveGround` 0.17, `aircraftGuard` 0.11, `operateMount` 0.09, `flyHeli` 0.09
- Why: Many small branchy controllers; about 10 downward rays a frame. `flyJet` was compiled 139 times and thrown out 108 times by minute 6.
- Expected on desktop: -0.2 to -0.3 ms, -40 KB from scratch reuse and fixed shapes. On the A73: same.
- Layout: none.
- Coupling, risk: aircraft stay at full rate.

#### `src/systems/vehicles.js` (605 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.80 ms/f, 24 KB/f** at minute 16; 0.71 ms/f, 24 KB/f in heavy combat. `update` 0.30, `fixedUpdate` 0.15, `capture` 0.15, `aim` 0.06, `interpolate` 0.06
- Why: Loops over about 200 vehicles in 41+ shapes; follows vehicle.js.
- Expected on desktop: -0.2 to -0.3 ms, -15 KB. On the A73: same or better.
- Layout: uses `VehState`.
- Coupling, risk: update order must stay.

#### `src/systems/soldier-renderer.js` (1088 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.77 ms/f, 30 KB/f** at minute 16; 0.57 ms/f, 27 KB/f in heavy combat. `update` 0.43, `_placeSeated` 0.06, `sealedIn` 0.02, `_writeRagdoll` 0.02, `keptNear` 0.02
- Why: One line (the first touch of each man) is most of `update`.
- Expected on desktop: -0.2 to -0.3 ms. On the A73: larger.
- Layout: `Men` arrays; poses in one Float32 block.
- Coupling, risk: poses would suit SIMD (2,048 poses: 55 to 23 us), but only near men are posed: too few to pay.

#### `src/entities/vehicle-batch.js` (696 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **0.74 ms/f, 16 KB/f** at minute 16; 0.47 ms/f, 12 KB/f in heavy combat. `_sync` 0.24, `setMatrix` 0.08, `updateLive` 0.06, `packSteps` 0.04, `setDistance` 0.03
- Why: `_sync` already skips far vehicles at rest; near ones and moving ones are gone through part by part every frame. `hash` (13 KB/f) belongs to models still being baked during play.
- Expected on desktop: -0.2 to -0.3 ms. On the A73: same.
- Layout: Float32 `mat[16 x parts]`, Uint8 `dirty[vehicles]`.
- Coupling, risk: same "nothing moved" flag as the renderer.

#### `src/entities/still-walk.js` (44 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **0.70 ms/f, 0 KB/f** at minute 16; 0.40 ms/f, 0 KB/f in heavy combat. `walk` 0.62
- Why: Walks nodes to find that nothing moved: 1,566 of 1,785 composed matrices are the same.
- Expected on desktop: -0.4 to -0.6 ms of draw. On the A73: larger (misses).
- Layout: a flat list of the nodes that moved.
- Coupling, risk: needs a reliable "moved" mark.

#### `src/ai/vehicle-orchestrator.ts` (5741 lines): `DO_NOT_PORT`

- Measured: **0.67 ms/f, 14 KB/f** at minute 16; 0.62 ms/f, 11 KB/f in heavy combat. `updateObjective` 0.15, `tickVehicle` 0.14, `update` 0.07, `crewThreat` 0.04, `nearestSupply` 0.04
- Why: 5,741 lines of rules at 0.67 ms.
- Expected on desktop: none planned. On the A73: none.
- Layout: none.
- Coupling, risk: high rework churn.

#### `src/ai/director.ts` (876 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.51 ms/f, 7 KB/f** at minute 16; 0.48 ms/f, 7 KB/f in heavy combat. `update` 0.34, `rebuildGrid` 0.11, `physicalTick` 0.03
- Why: `update` (0.34) walks all men for their turns; `rebuildGrid` 0.11.
- Expected on desktop: -0.1 to -0.2 ms. On the A73: larger.
- Layout: reads `Men` arrays.
- Coupling, risk: turn order must stay the same.

#### `src/systems/rocket-fx.js` (611 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.49 ms/f, 5 KB/f** at minute 16; 0.35 ms/f, 11 KB/f in heavy combat. `update` 0.44
- Why: Already typed arrays. Puffs do not depend on each other, but come in three kinds, with a `pow`, an `exp` and a `sqrt`. Each puff touches 13 separate arrays.
- Expected on desktop: -0.15 to -0.25 ms. On the A73: larger.
- Layout: one Float32 block, 16 values per puff, kinds kept apart.
- Coupling, risk: good second-wave SIMD loop once kinds are split; `pow` and `exp` need approximations that look the same.

#### `src/systems/structures.js` (346 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.49 ms/f, 13 KB/f** at minute 16; 0.42 ms/f, 13 KB/f in heavy combat. `_platformSurface` 0.17, `_local` 0.13, `pushOut` 0.09, `surface` 0.04, `_walkAt` 0.04
- Why: Platform lookups per man and wheel, small lists of objects.
- Expected on desktop: -0.15 to -0.25 ms. On the A73: larger.
- Layout: Float64 `cx cz cos sin hx hz y` per platform.
- Coupling, risk: buildings will be reworked: keep it small.

#### `src/systems/crowd.js` (77 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.49 ms/f, 5 KB/f** at minute 16; 0.46 ms/f, 11 KB/f in heavy combat. `mobility` 0.44, `update` 0.06
- Why: 0.44 of 0.49 ms is `mobility()` reading five flags of 1,147 men: cache misses.
- Expected on desktop: -0.3 to -0.4 ms. On the A73: larger.
- Layout: Uint8 `mob[n]` from the `Men` flags.
- Coupling, risk: the cheapest fix in the list.

#### `src/systems/combat.js` (1075 lines): `DO_NOT_PORT`

- Measured: **0.48 ms/f, 4 KB/f** at minute 16; 0.41 ms/f, 5 KB/f in heavy combat. `_hitscan` 0.16, `exposed` 0.08, `update` 0.06, `_fireOne` 0.06, `hitLayout` 0.05
- Why: Swept shots with many outcomes, about 20 bullet rays a frame. All 66 rays of the game cost about 0.2 ms.
- Expected on desktop: none planned. On the A73: none.
- Layout: none.
- Coupling, risk: damage rules.

#### `src/systems/field-ops.js` (1893 lines): `DO_NOT_PORT`

- Measured: **0.46 ms/f, 18 KB/f** at minute 16; 0.41 ms/f, 14 KB/f in heavy combat. `_powFreedom` 0.08, `_downed` 0.04, `_squadTick` 0.04, `escortJob` 0.03, `update` 0.03
- Why: Rules; no function above 0.08 ms.
- Expected on desktop: none planned. On the A73: none.
- Layout: none.
- Coupling, risk: rework coming.

#### `src/systems/utilities.js` (760 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.44 ms/f, 14 KB/f** at minute 16; 0.37 ms/f, 15 KB/f in heavy combat. `_mineStep` 0.19, `_antiDrone` 0.14, `update` 0.03, `_draw` 0.02, `_droneStep` 0.02
- Why: `_mineStep` 0.19 as a mean, though it runs only every third frame: it gathers all men on foot each time. `_antiDrone` 0.14.
- Expected on desktop: -0.2 ms. On the A73: larger.
- Layout: use the men grid; mines Float64 `x z r`.
- Coupling, risk: same trigger order.

#### `src/naval/crew.js` (1025 lines): `DO_NOT_PORT`

- Measured: **0.43 ms/f, 27 KB/f** at minute 16; 0.37 ms/f, 17 KB/f in heavy combat. `_walk` 0.11, `place` 0.08, `damageControl` 0.07, `_job` 0.06, `update` 0.06
- Why: Walks and jobs of ship crews; several small functions.
- Expected on desktop: -0.1 ms, -15 KB from scratch reuse. On the A73: same.
- Layout: none.
- Coupling, risk: bound to ship layout.

#### `src/systems/learning.js` (593 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.36 ms/f, 39 KB/f** at minute 16; 0.36 ms/f, 40 KB/f in heavy combat. `update` 0.35
- Why: Three clocks per man per frame: 1,147 x 3 x 12 bytes = 41 KB, nearly all of its garbage.
- Expected on desktop: -0.25 ms, -39 KB. On the A73: larger.
- Layout: Float64 `clock[3n]`.
- Coupling, risk: its learning steps are held back when the frame is late (14.5 ms): on a faster build they run more often.

#### `src/ai/spatial-grid.ts` (104 lines): `DO_NOT_PORT`

- Measured: **0.32 ms/f, 0 KB/f** at minute 16; 0.31 ms/f, 0 KB/f in heavy combat. `queryRadius` 0.24, `finish` 0.06, `insert` 0.02
- Why: Already flat, zero garbage. Many small queries a frame: a call to WASM for each would eat the gain.
- Expected on desktop: none. On the A73: none.
- Layout: has it.
- Coupling, risk: leave alone.

#### `src/naval/naval-weapons.js` (529 lines): `DO_NOT_PORT`

- Measured: **0.28 ms/f, 4 KB/f** at minute 16; 0.26 ms/f, 4 KB/f in heavy combat. `_hmgTarget` 0.07, `render` 0.06, `_airTarget` 0.03, `update` 0.03, `_fireControl` 0.02
- Why: Fire control rules; largest function 0.07.
- Expected on desktop: none planned. On the A73: none.
- Layout: none.
- Coupling, risk: coupled to combat.

#### `src/ui/hud.js` (652 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **0.27 ms/f, 13 KB/f** at minute 16; 0.26 ms/f, 13 KB/f in heavy combat. `_drawMinimap` 0.12, `update` 0.02
- Why: Minimap: about 150 arcs a frame in a 2D canvas. DOM writes are 2.4 a frame; style, layout and paint together are 0.15 to 0.25 ms: not a problem.
- Expected on desktop: -0.1 ms. On the A73: not measured.
- Layout: none.
- Coupling, risk: drawing the minimap less often would be visible: not proposed.

#### `src/ai/squad-convoy.ts` (1728 lines): `DO_NOT_PORT`

- Measured: **0.25 ms/f, 6 KB/f** at minute 16; 0.26 ms/f, 4 KB/f in heavy combat. `tickSquad` 0.11, `update` 0.02, `raiseRequests` 0.02
- Why: Rules.
- Expected on desktop: none. On the A73: none.
- Layout: none.
- Coupling, risk: transport rules.

#### `src/naval/naval-air.js` (610 lines): `DO_NOT_PORT`

- Measured: **0.23 ms/f, 7 KB/f** at minute 16; 0.22 ms/f, 6 KB/f in heavy combat. `update` 0.06, `fixedUpdate` 0.03, `_aviator` 0.02, `deckSpeed` 0.02, `taxiDrive` 0.02
- Why: Small rules, some of them twice a frame.
- Expected on desktop: none. On the A73: none.
- Layout: none.
- Coupling, risk: low.

#### `src/naval/ship-lights.js` (162 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **0.23 ms/f, 6 KB/f** at minute 16; 0.20 ms/f, 4 KB/f in heavy combat. `render` 0.20, `_signal` 0.02
- Why: Goes through all ship lamps every frame.
- Expected on desktop: -0.1 ms. On the A73: same.
- Layout: none.
- Coupling, risk: low.

#### `src/naval/hull-contact.js` (182 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.22 ms/f, 5 KB/f** at minute 16; 0.16 ms/f, 6 KB/f in heavy combat. `separatePair` 0.10, `resolveShipContacts` 0.05, `worldOutline` 0.03, `contactMobility` 0.02
- Why: Outline against outline; 0.42 ms in the run at minute 18.
- Expected on desktop: -0.1 ms. On the A73: same.
- Layout: Float64 outline points.
- Coupling, risk: ship and pier collision is parked.

#### `src/systems/water.js` (290 lines): `DO_NOT_PORT`

- Measured: **0.21 ms/f, 13 KB/f** at minute 16; 0.21 ms/f, 8 KB/f in heavy combat. `interact` 0.08, `height` 0.06, `update` 0.05
- Why: Wave maths for few points.
- Expected on desktop: none. On the A73: none.
- Layout: none.
- Coupling, risk: low.

#### `src/systems/flashlights.js` (145 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.21 ms/f, 3 KB/f** at minute 16; 0.18 ms/f, 2 KB/f in heavy combat. `update` 0.16
- Why: Looks through the men for lamps.
- Expected on desktop: -0.1 ms. On the A73: larger.
- Layout: list of lamp carriers.
- Coupling, risk: low.

#### `src/systems/downed.js` (322 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.21 ms/f, 6 KB/f** at minute 16; 0.19 ms/f, 1 KB/f in heavy combat. `_bodyCheck` 0.09, `update` 0.06, `_nearestEnemy` 0.03
- Why: Looks through the men for the downed.
- Expected on desktop: -0.1 ms. On the A73: larger.
- Layout: `Men.downed`.
- Coupling, risk: low.

#### `src/entities/soldier-rig.js` (793 lines): `DO_NOT_PORT`

- Measured: **0.21 ms/f, 10 KB/f** at minute 16; 0.14 ms/f, 9 KB/f in heavy combat. `poseSoldier` 0.09
- Why: Only near men are posed.
- Expected on desktop: none. On the A73: none.
- Layout: none.
- Coupling, risk: visuals.

#### `src/entities/aircraft.js` (191 lines): `DO_NOT_PORT`

- Measured: **0.20 ms/f, 6 KB/f** at minute 16; 0.17 ms/f, 6 KB/f in heavy combat. `stepJet` 0.09, `stepAssisted` 0.02
- Why: Flight model of few aircraft.
- Expected on desktop: none. On the A73: none.
- Layout: none.
- Coupling, risk: flight feel.

#### `src/world/flag-volume.js` (30 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **0.19 ms/f, 0 KB/f** at minute 16; 0.10 ms/f, 0 KB/f in heavy combat. `flagBaseY` 0.17, `flagRoofY` 0.02
- Why: A two-line function, called for every flag lamp every frame from `atmosphere.js`. Its time is the first touch of flags and their host buildings, not arithmetic.
- Expected on desktop: -0.15 ms. On the A73: same.
- Layout: one number per flag.
- Coupling, risk: renew it when the host building falls.

#### `src/systems/capture.js` (321 lines): `FLATTEN_JS_SOA_FIRST`

- Measured: **0.18 ms/f, 2 KB/f** at minute 16; 0.15 ms/f, 2 KB/f in heavy combat. `_captureTick` 0.16, `update` 0.02
- Why: `_captureTick` tests men against flags.
- Expected on desktop: -0.1 ms. On the A73: larger.
- Layout: `Men` arrays.
- Coupling, risk: low.

#### `src/entities/helicopter.js` (92 lines): `DO_NOT_PORT`

- Measured: **0.18 ms/f, 9 KB/f** at minute 16; 0.18 ms/f, 8 KB/f in heavy combat. `stepHelicopter` 0.09
- Why: Flight model of few aircraft.
- Expected on desktop: none. On the A73: none.
- Layout: none.
- Coupling, risk: flight feel.

#### `src/systems/atmosphere.js` (600 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **0.17 ms/f, 5 KB/f** at minute 16; 0.31 ms/f, 6 KB/f in heavy combat. `update` 0.04, `put` 0.02
- Why: Its own cost is small, but its nodes are about a quarter of all matrices composed.
- Expected on desktop: -0.1 to -0.2 ms of draw. On the A73: same.
- Layout: none.
- Coupling, risk: low.

#### `src/naval/fleet-batch.js` (179 lines): `FIX_ALGO_OR_ENGINE`

- Measured: **0.17 ms/f, 0 KB/f** at minute 16; 0.21 ms/f, 0 KB/f in heavy combat. `_sync` 0.09, `_tick` 0.02
- Why: Syncs ship matrices every frame.
- Expected on desktop: -0.1 ms. On the A73: same.
- Layout: Uint8 dirty flags.
- Coupling, risk: low.

### 8.2 The rest: all `DO_NOT_PORT`

No layout is proposed and no gain expected, on desktop or on the A73. Reasons: **D** Data or constants, runs at load. **M** Builds models at load: vertex colours, three.js geometry. **W** Builds the map at load. **R** Rules with many branches, small cost. **X** High churn: rework ordered or frozen. **U** DOM, canvas or input, small cost. **T** three.js glue or shader text, small cost. **E** Numeric code, but too cheap to pay for a crossing. **Q** Runs only for the player; **not measured** (the camera flew free).

| File | Lines | ms/f | KB/f | Hot functions, ms/f | Why | Risk |
|---|---|---|---|---|---|---|
| `systems/tree-motion.js` | 408 | 0.14 | 4.5 | `_wash` 0.05, `_lean` 0.05, `update` 0.03 | E | low |
| `systems/trees.js` | 387 | 0.13 | 10.7 | `prepare` 0.06 | T | three.js |
| `entities/vehicle-damage.ts` | 1277 | 0.12 | 2.5 | `update` 0.05, `flooding` 0.02, `armourOfDef` 0.02 | R | game logic |
| `ai/commander.ts` | 3722 | 0.11 | 4.2 | `readBattlefield` 0.03 | X | rework |
| `ai/calm.ts` | 127 | 0.11 | 0.0 | `rate` 0.06, `refresh` 0.04 | R | game logic |
| `ai/intel.ts` | 534 | 0.10 | 1.1 | `caution` 0.02, `push` 0.02, `observe` 0.02 | R | game logic |
| `physics/active-ragdoll.ts` | 208 | 0.10 | 0.5 | `step` 0.07, `integrate` 0.03 | E | low |
| `systems/hospital.js` | 1036 | 0.09 | 3.2 | `_walk` 0.03, `update` 0.02, `_staff` 0.02 | R | game logic |
| `entities/weapons.js` | 438 | 0.09 | 0.0 | `update` 0.09 | R | game logic |
| `systems/audio.js` | 466 | 0.09 | 1.5 | `play` 0.02 | R | game logic |
| `ai/floors.ts` | 586 | 0.09 | 2.0 | `steer` 0.05, `level` 0.02 | R | game logic |
| `entities/vehicle-visual.js` | 469 | 0.09 | 0.0 | `moveDoor` 0.03 | T | three.js |
| `systems/particles.js` | 393 | 0.08 | 3.0 | - | E | low |
| `naval/craft-ops.js` | 1607 | 0.08 | 3.4 | `_driveStep` 0.03 | X | rework |
| `systems/input.js` | 492 | 0.07 | 0.2 | `setContext` 0.03, `show` 0.02 | U | DOM |
| `systems/anatomy.ts` | 934 | 0.07 | 2.7 | `update` 0.04, `derive` 0.02 | R | game logic |
| `physics/biped-tier.ts` | 646 | 0.07 | 0.7 | `update` 0.04 | E | low |
| `systems/soundscape.js` | 159 | 0.06 | 0.6 | `_engines` 0.03, `_steps` 0.02 | R | game logic |
| `systems/vehicle-signals.js` | 61 | 0.06 | 0.1 | - | T | three.js |
| `systems/fires.js` | 286 | 0.06 | 3.8 | `update` 0.02, `_embersStep` 0.02 | T | three.js |
| `systems/replay.ts` | 602 | 0.06 | 0.0 | `record` 0.05 | R | game logic |
| `systems/chunk-manager.js` | 652 | 0.05 | 0.1 | `update` 0.03 | T | three.js |
| `systems/explosions.js` | 528 | 0.04 | 7.1 | `update` 0.03 | T | three.js |
| `world/voxel-destruction.ts` | 1066 | 0.04 | 9.0 | `update` 0.04 | T | three.js |
| `systems/medical.js` | 417 | 0.04 | 5.0 | `pickCasualties` 0.02 | R | game logic |
| `ai/squad-play.ts` | 280 | 0.04 | 12.6 | - | X | rework |
| `entities/gait.ts` | 294 | 0.03 | 2.9 | `gaitUpdate` 0.03 | E | low |
| `systems/inventory.js` | 372 | 0.03 | 0.6 | `update` 0.02 | R | game logic |
| `ai/terrain-analysis.ts` | 250 | 0.03 | 0.4 | `at` 0.02 | E | low |
| `ai/frontline.ts` | 312 | 0.03 | 0.0 | `diffuse` 0.02 | E | low |
| `ai/smoke.ts` | 153 | 0.03 | 0.4 | `update` 0.02 | E | low |
| `systems/level-batch.js` | 96 | 0.03 | 2.2 | `update` 0.03 | T | three.js |
| `physics/xpbd-rig.ts` | 605 | 0.03 | 1.0 | - | E | low |
| `ai/aa-aim.js` | 91 | 0.03 | 3.2 | `aaTrack` 0.02 | E | low |
| `systems/drone-flight.ts` | 277 | 0.03 | 6.0 | - | E | low |
| `world/buildings.js` | 1011 | 0.03 | 74.1 | - | W | base and map rework to come |
| `world/mesh-lod.js` | 306 | 0.03 | 0.0 | `compact` 0.02 | T | three.js |
| `ai/tactics.ts` | 381 | 0.02 | 1.5 | - | X | rework |
| `systems/checkpoints.js` | 341 | 0.02 | 9.5 | - | X | rework |
| `systems/air-ledger.js` | 311 | 0.02 | 0.6 | - | R | game logic |
| `systems/logistics.js` | 707 | 0.02 | 0.3 | - | X | rework |
| `systems/ballistics.ts` | 543 | 0.02 | 0.1 | - | E | low |
| `ai/deliberation.ts` | 178 | 0.02 | 0.0 | - | R | game logic |
| `systems/field-duty.js` | 196 | 0.02 | 3.5 | - | R | game logic |
| `ai/airspace.js` | 219 | 0.02 | 7.0 | - | R | game logic |
| `ui/radio-ui.ts` | 379 | 0.02 | 0.6 | - | U | DOM |
| `ai/maws.js` | 138 | 0.02 | 0.0 | - | R | game logic |
| `systems/base-defence.js` | 115 | 0.02 | 0.1 | - | R | game logic |
| `systems/social.js` | 478 | 0.02 | 0.9 | - | R | game logic |
| `ai/vehicle-park.ts` | 245 | 0.02 | 1.4 | `update` 0.02 | R | game logic |
| `systems/radio-log.js` | 534 | 0.02 | 0.2 | - | R | game logic |
| `systems/trauma-fx.js` | 319 | 0.02 | 0.7 | - | T | three.js |
| `naval/coastal.js` | 141 | 0.02 | 0.9 | - | R | game logic |
| `systems/vehicle-scars.js` | 356 | 0.01 | 0.4 | - | T | three.js |
| `ai/air-traffic.js` | 324 | 0.01 | 0.1 | - | R | game logic |
| `render/infantry-optics.ts` | 163 | 0.01 | 1.5 | - | T | three.js |
| `weapons/recoil-solver.ts` | 81 | 0.01 | 0.2 | - | E | low |
| `core/event-bus.js` | 87 | 0.01 | 0.0 | - | R | game logic |
| `ui/condition-hud.js` | 206 | 0.01 | 0.0 | - | U | DOM |
| `ai/radio-bus.ts` | 272 | 0.01 | 0.0 | - | R | game logic |
| `core/math.js` | 81 | 0.01 | 0.4 | - | E | low |
| `ai/naval-planner.ts` | 517 | 0.01 | 4.6 | - | R | game logic |
| `systems/logistic-ops.js` | 382 | 0.01 | 0.4 | - | X | rework |
| `systems/special-ops.js` | 1262 | 0.01 | 1.2 | - | X | rework |
| `systems/chunk-batch.js` | 122 | 0.01 | 0.0 | - | T | three.js |
| `ai/battalion.ts` | 488 | 0.01 | 1.0 | - | R | game logic |
| `systems/batch-space.js` | 87 | 0.01 | 0.0 | - | T | three.js |
| `entities/tel-launch.js` | 115 | 0.01 | 0.0 | - | E | low |
| `physics/biped.ts` | 1254 | 0.01 | 0.1 | - | E | low |
| `entities/wreck-bake.js` | 102 | 0.01 | 2.8 | - | T | three.js |
| `systems/shared-lights.js` | 70 | 0.01 | 0.7 | - | T | three.js |
| `systems/men-grid.js` | 57 | 0.01 | 0.9 | - | E | low |
| `ai/air-picture.js` | 98 | 0.01 | 0.1 | - | R | game logic |
| `ai/vehicle-crew.js` | 36 | 0.01 | 0.0 | - | R | game logic |
| `ai/capability.ts` | 219 | 0.00 | 0.2 | - | R | game logic |
| `naval/dock-ops.js` | 216 | 0.00 | 0.3 | - | X | rework |
| `systems/missile-guidance.js` | 147 | 0.00 | 0.2 | - | E | low |
| `naval/naval-ai.js` | 535 | 0.00 | 0.1 | - | R | game logic |
| `systems/air-crashes.js` | 76 | 0.00 | 0.0 | - | R | game logic |
| `ai/bfm.js` | 70 | 0.00 | 0.1 | - | E | low |
| `ui/kit-ui.js` | 363 | 0.00 | 0.1 | - | U | DOM |
| `ai/radio-dialogue.ts` | 1047 | 0.00 | 0.0 | - | R | game logic |
| `naval/ship-raid.js` | 260 | 0.00 | 0.1 | - | R | game logic |
| `ai/conversation.ts` | 228 | 0.00 | 0.0 | - | R | game logic |
| `naval/ship-lighting.js` | 117 | 0.00 | 0.0 | - | T | three.js |
| `entities/air-crash.js` | 103 | 0.00 | 0.1 | - | R | game logic |
| `ai/positions.ts` | 204 | 0.00 | 3.2 | - | R | game logic |
| `systems/mesh-grid.js` | 111 | 0.00 | 0.0 | - | T | three.js |
| `ai/flight-plan.js` | 95 | 0.00 | 0.3 | - | R | game logic |
| `ai/types.ts` | 329 | 0.00 | 0.1 | - | D | none |
| `ui/scope.js` | 109 | 0.00 | 0.0 | - | U | DOM |
| `systems/respawn-staging.ts` | 237 | 0.00 | 0.0 | - | X | rework |
| `systems/radio-voice.js` | 271 | 0.00 | 0.0 | - | R | game logic |
| `systems/environment-state.js` | 146 | 0.00 | 0.0 | - | T | three.js |
| `systems/vehicle-bodies.js` | 128 | 0.00 | 0.0 | - | R | game logic |
| `systems/freecam.js` | 98 | 0.00 | 0.0 | - | Q | player feel |
| `naval/hull-lines.js` | 91 | 0.00 | 0.1 | - | D | none |
| `ai/cas.js` | 131 | 0.00 | 0.0 | - | R | game logic |
| `systems/trenches.js` | 328 | 0.00 | 0.5 | - | W | base and map rework to come |
| `core/el-size.js` | 22 | 0.00 | 0.0 | - | U | DOM |
| `ai/roles.ts` | 369 | 0.00 | 0.0 | - | D | none |
| `entities/soldier-skeleton.ts` | 161 | 0.00 | 0.0 | - | D | none |
| `systems/drone-control.js` | 348 | 0.00 | 0.0 | - | Q | player feel |
| `entities/player.js` | 1330 | 0.00 | 0.0 | - | Q | player feel |
| `entities/models/crew-uniforms.js` | 192 | 0.00 | 0.0 | - | M | visuals |
| `systems/turret-toss.js` | 68 | 0.00 | 0.0 | - | R | game logic |
| `render/diegetic-sensors.ts` | 1227 | 0.00 | 0.0 | - | T | three.js |
| `world/prop-geometry.js` | 328 | 0.00 | 0.0 | - | W | base and map rework to come |
| `core/quality.js` | 18 | 0.00 | 0.0 | - | D | none |
| `ai/logistics.ts` | 193 | 0.00 | 0.0 | - | X | rework |
| `ai/micro-mlp.ts` | 531 | 0.00 | 0.0 | - | E | low |
| `entities/factions.js` | 224 | 0.00 | 0.0 | - | D | none |
| `ai/emergent.ts` | 313 | 0.00 | 0.1 | - | R | game logic |
| `ai/purpose-gate.ts` | 134 | 0.00 | 0.0 | - | R | game logic |
| `ai/agent-state.ts` | 140 | 0.00 | 0.0 | - | R | game logic |
| `ai/airfield-graph.js` | 179 | 0.00 | 0.0 | - | R | game logic |
| `ai/checkpoint.ts` | 159 | 0.00 | 0.0 | - | X | rework |
| `ai/nets.ts` | 69 | 0.00 | 0.0 | - | D | none |
| `ai/op-records.ts` | 272 | 0.00 | 0.0 | - | X | rework |
| `ai/operations.ts` | 169 | 0.00 | 0.0 | - | X | rework |
| `ai/social.ts` | 128 | 0.00 | 0.0 | - | R | game logic |
| `core/config.js` | 149 | 0.00 | 0.0 | - | D | none |
| `core/entitlements.ts` | 61 | 0.00 | 0.0 | - | D | none |
| `core/manifests.ts` | 292 | 0.00 | 0.0 | - | D | none |
| `core/pool.js` | 43 | 0.00 | 0.0 | - | E | low |
| `core/state-store.js` | 85 | 0.00 | 0.0 | - | R | game logic |
| `data/naming-registry.ts` | 332 | 0.00 | 0.0 | - | D | none |
| `entities/models/aerokit.js` | 435 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/aircraft-models.js` | 776 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/aircraft-parts.js` | 140 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/armour.js` | 634 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/cabs.js` | 318 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/cockpits.js` | 148 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/drone-models.js` | 121 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/gun-attachments.js` | 298 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/gun-kit.js` | 236 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/gun-models.js` | 655 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/kit.js` | 533 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/pampalona-air.js` | 580 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/pampalona-armour.js` | 392 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/pampalona-light.js` | 225 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/pampalona-rockets.js` | 207 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/pampalona-soldier.js` | 159 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/pampalona-trucks.js` | 228 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/pampalona.js` | 116 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/soldier-model.js` | 494 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/soldier-shapes.js` | 92 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/torsa-expansion.js` | 115 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/torsa-soldier.js` | 186 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/trucks.js` | 769 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/vehicle-dress.js` | 190 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/vehicle-interiors.js` | 317 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/vehicle-models.js` | 510 | 0.00 | 0.0 | - | M | visuals |
| `entities/models/weapon-models.js` | 92 | 0.00 | 0.0 | - | M | visuals |
| `entities/track-anim.js` | 77 | 0.00 | 0.1 | - | T | three.js |
| `entities/vehicle-defs.js` | 1157 | 0.00 | 0.0 | - | D | none |
| `entities/vehicle-lod.js` | 97 | 0.00 | 0.0 | - | D | none |
| `main.js` | 342 | 0.00 | 0.0 | - | R | game logic |
| `naval/craft-model.js` | 355 | 0.00 | 0.0 | - | M | visuals |
| `naval/deck-net.js` | 41 | 0.00 | 0.0 | - | M | visuals |
| `naval/harbour.js` | 97 | 0.00 | 0.0 | - | W | base and map rework to come |
| `naval/ship-defs.js` | 620 | 0.00 | 0.0 | - | D | none |
| `naval/ship-dress.js` | 307 | 0.00 | 0.0 | - | M | visuals |
| `naval/ship-fit.js` | 475 | 0.00 | 0.0 | - | M | visuals |
| `naval/ship-hook.js` | 2 | 0.00 | 0.0 | - | D | none |
| `naval/ship-lines.js` | 152 | 0.00 | 0.0 | - | D | none |
| `naval/ship-model.js` | 2103 | 0.00 | 0.0 | - | M | visuals |
| `naval/ship-mounts.js` | 109 | 0.00 | 0.0 | - | M | visuals |
| `naval/ship-pampalona.js` | 353 | 0.00 | 0.0 | - | M | visuals |
| `naval/ship-torsa.js` | 252 | 0.00 | 0.0 | - | M | visuals |
| `render/brass.js` | 86 | 0.00 | 0.0 | - | T | three.js |
| `shaders/pane-damage.js` | 126 | 0.00 | 0.0 | - | T | three.js |
| `shaders/post.js` | 519 | 0.00 | 0.0 | - | T | three.js |
| `shaders/sky.js` | 100 | 0.00 | 0.0 | - | T | three.js |
| `systems/capture-rate.js` | 75 | 0.00 | 0.0 | - | R | game logic |
| `systems/render-stats.js` | 194 | 0.00 | 0.0 | - | U | DOM |
| `systems/shadow-materials.js` | 18 | 0.00 | 0.0 | - | T | three.js |
| `systems/signals.js` | 33 | 0.00 | 0.0 | - | R | game logic |
| `ui/drone-osd.js` | 139 | 0.00 | 0.0 | - | U | DOM |
| `ui/ops-panel.js` | 133 | 0.00 | 0.0 | - | U | DOM |
| `weapons/arsenal-data.js` | 228 | 0.00 | 0.0 | - | D | none |
| `weapons/attachments-data.js` | 175 | 0.00 | 0.0 | - | D | none |
| `weapons/gait-sway.ts` | 107 | 0.00 | 0.0 | - | E | low |
| `weapons/grips.ts` | 143 | 0.00 | 0.0 | - | D | none |
| `weapons/gun-body.ts` | 337 | 0.00 | 0.0 | - | M | visuals |
| `weapons/lock-on.ts` | 11 | 0.00 | 0.0 | - | E | low |
| `weapons/weapon-handling.ts` | 210 | 0.00 | 0.0 | - | Q | player feel |
| `world/base.js` | 394 | 0.00 | 0.0 | - | W | base and map rework to come |
| `world/geo.js` | 52 | 0.00 | 0.0 | - | W | base and map rework to come |
| `world/grass.js` | 142 | 0.00 | 0.1 | - | W | base and map rework to come |
| `world/ground-material.js` | 56 | 0.00 | 0.0 | - | W | base and map rework to come |
| `world/layout.js` | 212 | 0.00 | 0.0 | - | D | none |
| `world/map-generator.js` | 999 | 0.00 | 0.0 | - | W | base and map rework to come |
| `world/sites.js` | 461 | 0.00 | 0.0 | - | W | base and map rework to come |
| `world/tree-models.js` | 234 | 0.00 | 0.0 | - | W | base and map rework to come |

## 9. Adreno 610: the picture

Counted in a software renderer, so triangles, layers and sizes are exact, but there are **no GPU times**. Bytes are upper limits: Adreno compresses some targets.

### Render targets at DPR 1.5

| Target | Size | Written per frame |
|---|---|---|
| Shadow maps, depth | 2 x 2048 x 2048 (near every frame, far every second) | 25.2 MB |
| **Shadow maps, colour (nothing reads it)** | the same, RGBA8 | **25.2 MB** |
| Scene | 1170 x 540, half float + depth | 7.6 MB |
| Bright, blurs, rays | 585 x 270 down to 146 x 67 | 2.1 MB |
| Composite, FXAA | 1170 x 540, RGBA8 | 5.0 MB |
| Sharpen to screen | 2340 x 1080 | 10.1 MB |

About 75 MB written and 20 read a frame, or 2.9 GB/s at 30 fps. Two thirds is shadow maps. The resolutions are right: nothing runs larger than it needs to, except the shadow maps.

**Do first, no change to the picture:**

1. After each shadow map, `invalidateFramebuffer` its colour attachment. Up to a third of all bytes written; a tiled GPU then need not store it. three.js creates this attachment itself and does not do that.
2. Screen canvas without depth and alpha. On MEDIUM and HIGH only full-screen passes draw to it, yet it has both. The game asks for `alpha: false`, but the context three.js creates still reports alpha and depth: create the context ourselves and hand it over. LOW can draw the scene straight to the canvas and may need its depth.
3. Invalidate scene depth after the last pass that reads it.

### Shadow maps

I could not reproduce 566k to 814k shadow triangles on MEDIUM. 72 views (18 flags, four directions, minute 2): **median 20k, highest 264k**, 9 to 12 calls in the highest views. HIGH draws three maps, not two; that may be the difference.

| Owner, share over all views | | Moves? |
|---|---|---|
| Buildings and props | 27 % | no |
| Supply crates (one instanced mesh, always all 170) | 25 % | rarely |
| Ships | 17 % | when under way |
| Vehicles | 15 % | yes |
| Near soldiers | 9 % | yes |
| Hospital | 4 % | no |
| Barriers, fences, lamps, rest | 4 % | no |

- **About 60 % is static, but not where it hurts.** The six highest views are at the two bases, and ships, vehicles and soldiers are nearly all of them (TORSA: ships 137k of 234k).
- Classic caching (keep a static map, copy it, add the movers) needs a 2048 x 2048 copy each frame: 16.8 MB read and written again. That costs more memory traffic than drawing 20k triangles. **Not advised on LPDDR4X.**
- Better: cull the crates per instance (10k triangles into the near map even with none in view), leave out ships whose shadow cannot reach the view, use the coarse ship version as caster, and skip the far map while the camera and everything in it stand still.

### Post passes

Eight passes: bright, four blurs, composite, FXAA, sharpen (plus rays with sun or moon in view, a veil and smoke).

| Fusion | Possible without a visible change? |
|---|---|
| Bright into the first blur | yes: one pass at 585 x 270 less, little saved |
| FXAA into composite | no: FXAA needs finished neighbours, so composite would run 5 to 9 times per pixel |
| Sharpen into FXAA | no: it reads FXAA's result at neighbouring pixels while scaling up |
| Bright and blurs in `R11F_G11F_B10F` instead of half float | probably: halves their bytes; compare pictures first, dark gradients may band |

There is little to win here: 3 to 4 MB of 95.

### Precision

Everything is `highp`; there is no `mediump` anywhere.

| Can be `mediump` | Must stay `highp` |
|---|---|
| Colour maths in bright, blurs, FXAA, sharpen; tint, vignette and grain strength in composite | texture coordinates at screen size, depth and distance, reprojection for motion blur, shadow coordinates |
| Smoke and spark colour, fade and light (`particles.js`, `rocket-fx.js`) | soft-particle depth, anything with time or a hash |
| Sky colour mix (`sky.js`) | cloud coordinates and noise |

`mediump` helps arithmetic, not memory traffic. Emulators and desktop ignore it, so it **must be compared on the phone**.

### Overdraw (minute 9)

| View | Scene triangles, calls | Shadow triangles, near + far | Fragments per pixel |
|---|---|---|---|
| Busiest flag | 518k, 90 | 109k + 86k | 1.94: ground .57, light cones .36 (6 layers), sky .35, lamp pools .31, buildings .26 (11) |
| Thickest wood | 436k, 75 | 38k + 6k | 1.63: trees .95 (9 layers), grass .10 |
| Open field | 480k, 86 | 15k + 2k | 1.15: grass .12 |
| 25 m from the thickest smoke | 460k, 71 | 25k + 16k | 1.16, **and 8.1 per pixel in the half-size smoke layer (at most 153)** |

- Trees, grass and rain are cheap. No change needed.
- **Smoke is the one real overdraw cost.** 8.1 layers at half size equal 2.0 per scene pixel, more than the whole scene, each with a depth read and two noise reads. Safe step: drop the parts of a puff's quad outside its circle by drawing an octagon (a square wastes 21 %, an octagon 5 %). Fewer puffs would be visible: not proposed.
- **Vehicles draw 90k to 134k triangles in every view while covering almost no pixels**, ships up to 62k. They are far away or hidden. Skipping what covers less than a pixel changes nothing visible and is the largest cut in vertex work.

## 10. What to do, in order

| Step | Kind | Expected | Risk |
|---|---|---|---|
| 1. Release `ships.models` sources | engine | full collection to about a third, -375 MB | low |
| 2. Shadow colour invalidate, canvas without depth and alpha | GPU | up to -25 MB a frame | low |
| 3. Declare all fields of vehicles, ships, `soldier.ai`, squads in constructors | JS | fewer deopts; part of the figures below | low |
| 4. `Men` arrays: crowd, learning, `_simulate`, roadkill, capture, downed, flashlights, soldier renderer | JS | -1.8 to -2.8 ms, -150 KB | medium |
| 5. `VehState` + one read of Rapier per step; wheels | JS | -1.2 to -2.0 ms, -170 KB | medium |
| 6. Flat deck bins in terrain | JS | -0.5 to -0.8 ms | low |
| 7. "Moved" marks for nodes, vehicle parts, ships, lamps; flat cull lists | engine | -1 to -2 ms, mostly draw | medium |
| 8. Ships, perception, utilities, the rest | JS | -1 to -1.4 ms | medium |
| 9. `shenani_core.wasm` | WASM | -0.5 to -0.9 ms | medium |
| 10. Pathfinder in a Worker | WASM + Worker | about -1 ms more | high: paths arrive later |

**Estimate for the ~30 ms**

- JS and engine fixes: the figures in section 8 add up to 6.5 to 9.6 ms. Cut down for costs that only move to the next loop: **-4.5 to -7 ms**.
- WASM on top: pathfinder -0.3 to -0.4, sight lines about -0.1, smoke -0.1 to -0.2, culling and poses -0.1 to -0.2: **-0.5 to -0.9 ms**.
- Left as it is: 4.2 ms of Rapier, already WASM, and most of the 8 ms of AI, which is branches.

**The phone.** Worst case today 36 ms `game` + 7 draw = 43. The same shares give about 34 to 37 after steps 1 to 8 and 32 to 35 after 9 and 10. So an average 30 fps deep in a match is likely, but **a lock in the worst scenes is not shown by these numbers**. Test on the phone after step 5 before deciding on a crate.

### If the crate is built

One `no_std` crate, one memory of fixed size, JS views on top:

- `nav`: search, corridor, heap; owns all layers (moved out of JS, not copied).
- `field`: heights; sight lines in batches (SIMD).
- `cull`: spheres against planes (SIMD).
- `puffs`: smoke integration (SIMD).

Keep the JS versions for WebViews without SIMD, and test both against each other on the same inputs. Use `f64` wherever JS uses doubles today: `f32` gives other results, and matches play out differently.

## 11. Open points

- `planes()` in `batch-cull.js`: 0.58 ms for 32 compares, unexplained.
- Which material makes three.js rebuild its program parameters.
- The player's own code, the A73 and real GPU times: not measured.
- Whether the full collection is the cause of the long frames on the phone: likely, not proven. Step 1 is the test.
