# Phase D: main-thread time deep in a match

Measured with `tools/frame-profile.mjs`: night, heavy rain, HIGH phone settings, 10 minutes into the match, 300 frames of
two physics steps each (MAX STEPS 2), on this sandbox's processor without a graphics chip. Milliseconds here are not the
phone's; only the change counts. Before is Phase C (8629c76), 6 runs; after is this commit, 4 runs; seeds 3, 4 and 5, one
run each with night vision on. Average, and lowest to highest run in brackets.

**Not the same battles.** Runs of one seed are identical for about 95 s and then drift apart (sound, three.js object names
and short timers were found to disturb it and are now kept apart; one cause is left and not found). So a difference
smaller than the spread between runs proves nothing. By that rule the cuts in the physics step and in the most shadow calls
in a frame are proven; the whole frame (about 9 % less) is likely, not proven. The target of 26-28 ms was not shown to be met: that takes
the phone.

| | before | after |
|---|---|---|
| whole frame, median ms | 40.5 (32.4–47.2) | 36.9 (33.1–39.6) |
| whole frame, 95 % ms | 62.2 (52.7–72.3) | 60.6 (55.8–65.0) |
| simulation, median ms | 32.3 (25.8–37.3) | 28.9 (25.8–31.4) |
| simulation, 95 % ms | 51.8 (43.1–59.3) | 49.4 (43.8–53.5) |
| drawing, median ms | 7.8 (6.3–9.6) | 7.6 (7.0–8.3) |
| drawing, 95 % ms | 12.0 (9.8–14.0) | 11.7 (10.2–13.1) |
| ai.update, ms a frame | 7.42 (5.67–8.56) | 7.64 (6.69–8.22) |
| physics.step, ms a frame | 5.95 (5.18–6.71) | 3.47 (2.86–4.25) |
| render / shadow maps, ms a frame | 2.32 (1.83–2.88) | 2.53 (2.27–2.78) |
| vehicles.fixedUpdate, ms a frame | 2.12 (1.70–2.83) | 2.11 (1.79–2.24) |
| ships.fixedUpdate, ms a frame | 1.83 (1.58–2.22) | 1.79 (1.55–2.00) |
| vehicles.update, ms a frame | 1.63 (1.38–1.84) | 1.78 (1.67–2.00) |
| soldierRenderer.update, ms a frame | 1.44 (0.88–1.93) | 1.30 (1.00–1.78) |
| nav.update, ms a frame | 1.15 (0.86–1.93) | 1.04 (0.84–1.31) |
| ai / vehicle orchestrator, ms a frame | 0.83 (0.68–0.98) | 0.83 (0.72–0.96) |
| chunks.update, ms a frame | 0.82 (0.53–1.07) | 0.69 (0.58–0.94) |
| combat.update, ms a frame | 0.79 (0.36–1.18) | 0.43 (0.37–0.48) |
| vehicles.interpolate, ms a frame | 0.59 (0.51–0.71) | 0.57 (0.50–0.61) |
| rocketFX.update, ms a frame | 0.55 (0.34–0.66) | 0.56 (0.54–0.57) |
| vehicles.capture, ms a frame | 0.51 (0.43–0.62) | 0.49 (0.47–0.52) |
| utilities.update, ms a frame | 0.49 (0.39–0.60) | 0.49 (0.43–0.55) |
| fieldOps.update, ms a frame | 0.49 (0.42–0.54) | 0.54 (0.49–0.59) |
| navalWeapons.update, ms a frame | 0.47 (0.26–0.95) | 0.30 (0.20–0.35) |
| atmosphere.update, ms a frame | 0.45 (0.38–0.54) | 0.45 (0.44–0.47) |
| _roadkill, ms a frame | 0.39 (0.34–0.43) | 0.39 (0.37–0.41) |
| crowd.update, ms a frame | 0.38 (0.30–0.46) | 0.37 (0.35–0.41) |
| ai / squads, ms a frame | 0.38 (0.30–0.45) | 0.39 (0.33–0.42) |
| ai / line-of-sight rays, ms a frame | 0.36 (0.27–0.49) | 0.35 (0.30–0.37) |
| calls main | 162 (146–177) | 154 (144–165) |
| calls shadow | 63 (61–65) | 55 (51–57) |
| calls shadow, most in a frame | 121 (117–127) | 75 (69–78) |
| shadow triangles, k | 431 (313–587) | 336 (228–592) |
| geo | 190 (173–202) | 188 (175–197) |
| tex | 89 (88–90) | 92 (90–92) |
| prog | 150 (150–150) | 150 (150–150) |
| colliders | 45651 (45435–45976) | 45331 (44540–45743) |
| garbage KB a frame | 2314 (1825–2679) | 1948 (1595–2248) |
| minor collections, ms in 300 frames | 82 (50–133) | 133 (104–191) |
| longest minor | 5.2 (2.8–7.7) | 7.9 (3.0–16.8) |
| major collections in 300 frames | 0.5 (0.0–1.0) | 1.0 (1.0–1.0) |
| longest major | 7.8 (0.0–19.2) | 12.5 (11.6–13.5) |

Not better: the time in the shadow maps (fewer calls, but no fewer milliseconds) and garbage collection (within the spread).

The "worst frame" of these runs (about 125 ms, before and after alike) was the profiler's own first frame. With 20 frames
to warm up, the worst of 300 is 73 and 93 ms on two seeds, spread over many parts; the largest single pieces were a path
search (28 ms, whose time limit does not work under the profiler's made-up clock) and the burn marks on a vehicle (15 ms).

## What changed

- **Ships under way are one collider each.** The same boxes in one compound. Each hull moved about a hundred separate boxes
  through the engine's search tree every step; 15 to 20 of some 33 moving hulls did so whenever an aircraft or vehicle was near.
  Switched on and off within one battle, three times each: 1.7-2.8 ms a step with boxes, 1.1-1.2 ms as one collider, 0.9-1.1 ms with
  no hulls at all. `tools/moored-ship-test.mjs` runs rays (400) and a thrown truck against both forms: same result. This
  test used to demand that the separate boxes come back before something fast arrives; that no longer happens, and the
  comparison of both forms takes its place.
- **Shells look up soldiers in a grid** (`src/systems/men-grid.js`) instead of asking every man.
- **Small things** (crates, barriers, fences, lamp posts) are one draw, only those in sight, and cast shadows in the nearest shadow map
  only; each hospital is its own mesh. Costs two small data textures, for good (90 to 92 at most).
- **Shadow maps 2 and 3 take turns**, so all three are no longer drawn in one frame unless something fast moves in them.
- Empty parked vehicles shown by their stand-in are looked over every fourth frame; far falling bodies take two rounds of
  limb correction instead of five; the vehicle's state is read from the engine without making new objects.

Pictures (before left, after right): `small-things-before-after.png`, `hospital-before-after.png`. No difference to be seen.

## Looked at and left alone

- Only the sun casts shadows; no point or spot light does.
- Sorting the opaque batches costs about 0.1 ms. The 45,000 fixed colliders cost next to nothing in the step (it takes
  0.9-1.1 ms with all of them in place once the hulls are out), so merging buildings or dropping trees gains no step time.
- Garbage is 1.6-2.7 MB a frame, mostly boxed numbers; the largest single places are the wheels (155 KB) and the soldiers' own update (124 KB).
- Rapier is `@dimforge/rapier3d-compat` 0.21.0. The SIMD package would speed up the solver most, which is only about an eighth of the step
  here (0.36 of 2.7 ms, measured before this change), needs a second bundle for devices without SIMD, and gives other results in the last digits: a
  replay or a fixed seed would differ between the two. Not changed.
- Android WebView has `crossOriginIsolated === false`, so no `SharedArrayBuffer`: a later worker would have to pass `ArrayBuffer`s back and forth.
