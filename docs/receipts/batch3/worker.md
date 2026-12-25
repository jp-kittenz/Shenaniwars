# Moving work off the main thread: what holds it there

Read-only trace, nothing under `src/` was changed for this. Times are desktop, minute 16, two physics steps a frame, from the Batch 2 profile (`game` 23.9 ms with the profiler on). Android WebView has no `SharedArrayBuffer`, so a Worker gets its own memory and everything crosses by message.

**Result**

| | Taken off the main thread | Effort | Battle the same? |
|---|---|---|---|
| (a) `navigation.js` in a Worker | 1.3 ms of 23.9, about 1.2 net (5 %) | small: some 2 to 4 files and a message protocol | no: paths arrive at least a frame later |
| (b) the whole simulation in a Worker | about 20 ms of 23.9 | very large: some 45 files make or move meshes | could be, if the order inside a tick is kept |

- (a) is not worth it for the frame rate. On the phone the search has a time budget already (`pathBudgetMs` 1.6, up to four times that when requests wait): **1.6 to 6.4 ms a frame at the very most**, out of 85 to 110.
- (b) is the only one that changes the phone's frame rate, but **it does not make the battle faster**. If a tick costs 90 ms on the phone, the picture could run at the speed of drawing, while the battle still gets one tick every 90 ms: slow motion, or longer steps. The simulation has to get cheap first either way.

## (a) `navigation.js`

It has no DOM and no Three.js. Imports: `core/config`, `core/math`, `world/buildings` (`K`, `buildingParts`, `buildingPortals`). What holds it on the main thread:

**1. Questions that need the answer at once** (counted over 600 frames from minute 4, seed 3, calls a frame: `blocked` 64, `sameLandmass` 26, `lineClear` 16, `setDyn` 8, `nearestFree` 2; requests for a path 0.9, whole searches at once 0)

| Question | Asked from |
|---|---|
| `blocked` | `perception-utility.ts` 13 places, `vehicle-orchestrator.ts` 12, `field-ops.js` 11, `commander.ts` 9, `vehicle-pilot.js` 8, `squad-convoy.ts` 6, `game.js` 5, `checkpoints.js` 5, `ai-agent.js` 4, `craft-ops.js` 4, `special-ops.js` 3, `logistics.js` 2, `positions.ts` 2, one each in `director.ts`, `floors.ts`, `combat.js`, `field-duty.js` |
| `lineClear` | `ai-agent.js` 6, `vehicle-pilot.js` 2, `game.js` 2, `squad-convoy.ts` 1 |
| `sameLandmass`, `landmassAt` | `vehicle-orchestrator.ts` 9, `special-ops.js` 8, `commander.ts` 2, `perception-utility.ts` 2, `director.ts` 2 |
| `toCell`, `trench[]` | `vehicle-pilot.js` 6 and 6, `vehicle-orchestrator.ts` 4 and 3 |
| `nearestFree`, `blockedCell`, `watchedAt` | `vehicle-orchestrator.ts` 2, `ai-agent.js` 1; `vehicle-pilot.js` 1; `special-ops.js` 1 |

These stay on the main thread with their grids.

**2. Whole searches that need the answer at once**

- `src/ai/floors.ts:102`: is a building's door reachable (also reads `nav._partial`).
- `src/systems/vehicles.js:172`: a vehicle's way to the ramp of a transport.

Both would have to become requests with a waiting state.

**3. A physics ray inside the search.** `_begin` calls `nearestFree`, which casts Rapier rays through `nav.rayClear` (`src/systems/game.js:178`) to stay on the right side of a wall. The Worker has no Rapier: this snapping has to be done on the main thread before the request is sent.

**4. Writers, which have to be sent on in order**

| Call | Places |
|---|---|
| `stampProp`, `stampBuilding` | `combat.js:936`, `game.js:473, 474, 648`, `field-ops.js:798, 800`, `structures.js:309, 315, 349, 353` |
| `stampMine` | `explosions.js:174`, `field-ops.js:1365, 1401, 1883` |
| `setDyn`, `clearDyn`, `expireDyn` | `vehicle-orchestrator.ts:3571`, `vehicle-pilot.js:474, 844`, `vehicle-park.ts:201, 211, 213`, `hospital.js:127, 129`, `field-ops.js:1241, 1250` |
| `setDanger`, `setFrontPenalty`, `setWatched`, `markTrench` | `director.ts:569, 549`, `special-ops.js:251`, `trenches.js:250` |
| `attachMemory` (the learned danger map, shared by reference) | `learning.js:74`: the search reads the live array, a Worker needs a copy sent now and then |

**5. The grids** (2,500 x 2,500 = 6.25 million cells)

| | Layers | Size |
|---|---|---|
| Needed on both sides | `terrainI/V`, `propI/V`, `dynI/V`, `deck`, `carve`, `clrV`, `trench`, `land` | **about 75 MB more memory** in the renderer process (LMK risk) |
| Only the search needs them, would move | `cost`, `costV`, `regLab` x2, `dangerV` x2, `mineCost` x2, `_g`, `_from`, `_stamp` | about 144 MB, no extra |

Sending whole grids back and forth is out of the question at that size: send the calls of table 4 and let both sides stamp their own copy. Only requests (about 40 bytes) and paths (at most 48 points, 384 bytes) cross each frame, so the ping-pong buffer is one small `ArrayBuffer` in each direction.

**6. Who waits for a path.** Requests are made in `ai-agent.js:329` and `vehicle-pilot.js:611` and the answer lands in a `NavState`, some frames later already today, so the callers can wait. When it lands depends on the clock today as well. For repeatable tests the Worker needs a fixed delay ("answers count from two frames later").

## (b) The whole simulation

`Game._simulate` (`src/systems/game.js:793`) already runs in the right order: 1 to 4 are the simulation, 5 is the picture.

| Part | Desktop ms | |
|---|---|---|
| 1 to 4 (input, AI, paths, ships, two physics steps, soldiers, combat, rules) | about 21 | could go to a Worker |
| 5 (camera, vehicle looks, particles, chunks, soldier drawing lists, HUD, sound) | about 3, of it 2.8 measured from `vehicles.update` to the end | stays |
| Unpacking a tick's state on the main thread | not measured, guess 0.5 to 1 | new cost |

**What ties 1 to 4 to the scene**

1. **Simulation objects own their meshes.** `v.visual`, `s.visual` and scene objects are made or moved in `entities/vehicle.js` (from `:26`, `:476`, `:949`), `systems/vehicles.js:60-88, 296-328, 459, 549`, `naval/ships.js:449-521`, `naval/craft-ops.js:489-523, 734, 755, 1396-1477`, `systems/respawn-staging.ts:152-191`, `systems/logistics.js:199-253`, `systems/hospital.js:319-331`, `systems/utilities.js:90-112`, `systems/downed.js:46-52`, `systems/field-ops.js:181`, `systems/trenches.js:48, 276-322`, `systems/combat.js:109-116`, `world/voxel-destruction.ts:334-957`. Each has to be cut in two: numbers in the Worker, meshes on the main thread.
2. **The simulation reads places back from the scene graph.** Only a few: `entities/vehicle-damage.ts:1022` (hatch) and `:1034` (turret), `systems/turret-toss.js:27`, `entities/vehicle.js:110`, `naval/naval-weapons.js:60, 509` (ship turrets). They need plain numbers from the vehicle's definition.
3. **The simulation reads the camera.** `systems/game.js:848` (walk cycles) and `:863` (ragdolls), `systems/combat.js:612` (near shells), `ai/smoke.ts:60`, `ai/conversation.ts:203`, `naval/crew.js:492`, and the player's aim in `entities/player.js:871, 915, 937, 961, 1169`. The camera has to be sent in; the aim then lags one tick, which is felt by hand.
4. **Effects are called straight from the simulation**: particles 61 places in 12 files, chunks 24 in 6, explosions 22 in 5, water 19 in 5, fires 18 in 8, rocket effects 10 in 2, atmosphere 7 in 5, HUD 5 in 2. These become an event list per tick. The event bus (160 places in 28 files) already works like that.
5. **The HUD reads live objects**: `hud.js` 31 systems, `radio-ui.ts` 15, `condition-hud.js` 12, `kit-ui.js` 11. Each needs a small state record, and its buttons a message back.
6. **DOM** is hardly there: `utilities.js:189` (big map class), canvases for textures in `fires.js:53`, `trauma-fx.js:49`, `vehicle-scars.js:28`. Input comes from `input.js` and has to be sent.
7. **Rapier** has to live in the Worker. The main thread asks it too: `entities/player.js`, `render/diegetic-sensors.ts`, `ui/radio-ui.ts`, `soldier-renderer.js`.
8. **Terrain and structures** are read by both (ground height for camera, tracks, feet): a second copy, kept in step by events for craters, trenches and destroyed buildings.

**What crosses each tick** (estimate from the fields the drawing code reads): 1,147 men x some 25 numbers, 206 vehicles x some 45, ships and craft x some 20, shells, events: **about 150 to 200 KB**, in two or three `ArrayBuffer`s passed round by transfer.

**Order, if it is ever wanted** (each step useful by itself, testable against the bit-for-bit check)

1. Take the scene-graph and camera reads (2, 3) out of the simulation: small, no change to the battle.
2. Turn the direct effect calls (4) into the event list.
3. Split vehicle, ship, craft and prop objects into numbers and looks (1): the big one.
4. Flat state buffers that the drawing reads, still on one thread.
5. Move 1 to 4 into a Worker, with interpolation between two ticks.

Steps 1 to 4 gain nothing in frame rate. Only step 5 does.

**For the phone (desktop hypothesis, not measured)**, from your Batch 1 numbers (tank, `game` 110, `draw` 34, wait 7) and the desktop's shares: about 95 ms would leave the main thread and about 15 stay. The picture could then run at roughly 15 + 34 + 7 = 56 ms, **about 18 fps with the battle at some 10 ticks a second**. That is arithmetic from desktop shares; it leaves out caches, memory bandwidth and heat. It suggests: drawing and `game` both have to come down further before a Worker gives 30.
