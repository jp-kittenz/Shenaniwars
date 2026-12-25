# Shenaniwars

A mobile-first, landscape, combined-arms sandbox shooter for the browser: **250 vs 250**
soldiers of **Pampalona** and **Torsa** fight over fifteen objectives on a 2,280 m island map
(towns, outposts, supply depots, harbours, a hilltop village, a rooftop town and an offshore island) between two
coastal military bases, with armour, artillery, air defence, helicopters and jets. Three.js (WebGL 2) for rendering,
Rapier (WASM) for rigid bodies; terrain, models, animation, audio and AI are all procedural,
so there are no art or sound assets to download.

**The full guide to the game (how it plays, every faction and vehicle, combat and the AI): [`docs/GAME.md`](docs/GAME.md).**

```
npm install
npm run dev        # dev server (open on a phone via the printed network URL)
npm run build      # production bundle in dist/
npm test           # headless map / navigation / physics checks + AI, M5, MM1 unit tests + the floating-parts audit
npm run typecheck  # strict TypeScript check of the AI core (src/ai/*.ts)
npm run battle     # build + accelerated bots-only battle with a strategy report (node tools/battle-report.mjs [secs] [step])
npm run e2e        # build + headless-Chromium gameplay run (needs a global Playwright)
node tools/map-render.mjs out.ppm [scale]   # top-down render of the generated map + layout / balance stats
node tools/endgame-test.mjs                  # (after build) siege, HQ, barrage and squad-churn checks
node tools/map-report.mjs [secs]             # (after build) squad coherence, vehicle navigation, sim cost
node tools/m4-report.mjs [secs] [simseed]    # (after build) Milestone 4 systems, AI step time per subsystem, scenarios (M4_SCEN)
node tools/mlp-eval.mjs [secs] [seeds]       # (after build) Micro-MLP: learning ON vs OFF on the same seeds
node tools/m5-report.mjs [secs] [simseed]    # (after build) Milestone 5: ballistics, module damage, voxels, tactics, AI step time
node tools/balance-report.mjs [secs] [simseed]  # (after build) kills / deaths / tickets / flag events per side
node tools/m5-tests.mjs                      # Milestone 5 unit tests (also part of npm test)
node tools/mm1-report.mjs [secs] [simseed] [extra]  # (after build) MM1 250 v 250: AI step per 60 Hz frame, per system, buffers, capability, sync
node tools/mm1-tests.mjs                     # MM1 unit tests: rho_pen, wall-bang, breach, ordnance, naming registry, 34/34 parity
node tools/floating-parts.mjs [keys]         # every vehicle model: no piece hangs free (with the automatic brackets)
node tools/vehicle-idle-report.mjs [secs] [simseed] [team]  # (after build) where crewed vehicles sit still, and why
node tools/fx-shots.mjs [outDir] [q] [time] [dist]           # (after build) screenshots of airbursts, plumes, fire glow, embers
node tools/gallery-shot.mjs <keys> <out.png> [yaw] [zoom]     # model sheet of the given vehicle def keys (dev server)
node tools/trailer-shot.mjs [outDir] [defKey]                # (after build) drive a trailer rig through a turn, log the articulation
node tools/debug-readout-test.mjs [1600x720|2340x1080|both]  # (after build) the ?debug readout: fits the screen, adds up, COPY / PAGE, off = nothing measured
```

URL options: `?debug` (performance readout: where the frame's time goes, counts, memory, with COPY and PAGE buttons; also DEBUG in the
menu; line by line in `docs/receipts/batch3/README.md`, section 8), `?q=low|medium|high` (quality tier),
`?bots=N` (soldiers per side, for testing), `?time=morning|midday|evening|night` and
`?weather=clear|overcast|rain|fog` (also selectable in the menu), `?nolearn` (Micro-MLP off: every multiplier 1×;
`?simseed=N` also turns it off unless `&learn=1` is added), `?ent=nameframe,emblem` (preview entitlement cosmetics; stubs). Dev previews (serve the repo root, e.g. with
`npx vite`): `/tools/gallery.html` renders every vehicle model, `/tools/soldiers.html` renders
both factions' soldiers in a set of poses and reload frames.

## Android APK

The game is wrapped as an Android app with Capacitor (`android/`, `capacitor.config.json`): a full-screen landscape
WebView with immersive mode and the screen kept on. To build it you need JDK 21 and the Android SDK (platform 35,
build-tools 35):

```
npm run build && npx cap sync android        # copy dist/ into the Android project
node tools/android-icons.mjs                 # launcher icons and splash screens from public/logo.png
cd android && ./gradlew assembleRelease      # → app/build/outputs/apk/release/app-release-unsigned.apk
zipalign -p 4 … && apksigner sign --ks <your keystore> …   # sign to install
```

`./gradlew assembleDebug` gives a debug APK: the page can be looked into over USB (`chrome://inspect`), and the debug
readout (DEBUG in the menu) also shows heat, free memory and the exact WebView version (`android/app/src/debug`). Release
builds have neither: `webContentsDebuggingEnabled` is left out of `capacitor.config.json` on purpose, Capacitor then goes by
whether the APK is debuggable. Setting it to `true` would open release builds as well.

Signing keys are not in the repository. An update has to be signed with the same key as the installed copy;
otherwise uninstall the old one first.

## Major Milestone 1

- **250 vs 250** with 16 battalion slots, 100 permadeath reservists, and a 1.75 ms AI-step budget per 60 Hz frame.
- **Destructive capability** (`src/ai/capability.ts`): penetration ÷ armour (ρ) decides whether a weapon is futile
  (designate, smoke, break contact, ambush), module hunting, or decisive. The same module handles wall-bang fire,
  deliberate wall breaches by charge or cannon, and ordnance in proportion to the target.
- **Naming registry** (`src/data/naming-registry.ts`): display names, labels and callsigns separate from the
  simulation ids, with the 34 ↔ 34 vehicle parity table.
- **Radio UI** (`src/ui/radio-ui.ts`): a 2-line ticker, net filters, outcome cards that ping the minimap, and an
  orders wheel gated by readiness. Comm nodes degrade grid accuracy and delay calls.
- **Clean Feed** (◐ / U): hides the whole HUD. **Entitlement** stubs live in `src/core/entitlements.ts`.
- **Look**: rim-lit stylised materials, and automatic brackets so no model piece floats.
- **Optimisation**:
  - Context-loss recovery without a reload.
  - Light and fire caps.
  - Depot spawn lanes and bridge yielding.
  - Startup geometry sync.

## Factions

| | Pampalona | Torsa |
|---|---|---|
| Rifles | carbine | AK-12 (60%), AK-47 (40%) |
| Anti-tank | launcher | RPG-7 |
| Tanks | PiM1A2 MBT ×3, PiM1A2 SEPv3 heavy tank ×2 | T-90 MBT ×3, T-80U heavy tank ×2, Sprut-SD light tank ×2 |
| Carriers | PiM2A4E1 Stanley IFV ×3, AICV-30 amphibious IFV ×2, PiM1126 APC ×3, PiM1127 recon car, PiM202 LTQRFV ×2, PiM1301 jeep ×2 | BTR-90 APC ×3, BMP-2 IFV ×3, Kurganets-25 IFV, Tigr-M ×2, BRDM-2, UAZ-469 ×2 |
| Logistics | VAMP A4 transport ×3, AT-VAMP A4, CST-VAMP A4 ×2, PiM1087 operations supply, PiM997A3 ambulance ×2, PiM1150 engineer | KamAZ transport ×3, CST ×2, AT-CST, OST, Linza ambulance ×2, IMR-2 engineer |
| Fire support | PiM270 MLRS, PiM270A2 MLRS, PiM142 MORAS, PiM109A7 Crusader ×2, Hurricane missile system (tractor + articulated launcher trailer) | Msta-S ×2, Uragan-1M, Grad, Smerch, Iskander-M |
| Air defence | PiM-SHORAA SPAAG, PAN/PA-1 Vengeance SAM, MRT-53 radar | Pantsir-S1, Shilka, 96L6E radar |
| Air | PHA-64 Athabas ×2, PHUT-60 Raven, PHU-72, PHA-1Z Seal, PHAREC-6 Small Eagle, PHT-53K Grand Monarch, PAN-10 Colt, PAN-1K Sky Incursor II, FP-35 Tempest II, FP-22 Tyrant, FP-16 Combat Hawk, PAN-27J | Ka-52 ×2, Mi-8 ×2, Mi-17, Mi-2, Mi-26, Su-25, Yak-130, Su-30, Su-27, MiG-31, Il-212 |

Each fire team of six has one anti-tank gunner. Vehicles of either side can be taken by anyone when empty. A vehicle
def has its own key (model, interior, armour profile) and a class shared with its counterpart on the other side, so
the AI operates both factions' equivalents the same way (`docs/GAME.md` section 5).

## Controls

| | Touch (landscape) | Keyboard / mouse |
|---|---|---|
| Move | left thumb (floating stick; push to the rim to sprint) | WASD, Shift |
| Aim | right thumb drag — every button also works as a look pad while held | mouse |
| Fire / aim down sights | FIRE / AIM | LMB / RMB |
| Jump, reload, swap weapon | JUMP / RELOAD / SWAP | Space / R / Q |
| Enter / exit vehicle, change seat | ENTER·EXIT / SEAT (shown only when relevant) | E / F |
| Drive | left thumb = throttle + steer, right thumb aims the turret, JUMP = brake, SWAP = next weapon | WASD, mouse, Space, Q |
| Helicopter | left thumb = cyclic (pitch / roll), right thumb = yaw + climb | WASD, ←/→, Space / C |
| Jet | left thumb = pitch / roll, right thumb = rudder + throttle (push up to open the throttle) | WASD, ←/→, Space / C |

Artillery aims by range: point the crosshair at the ground and the gun lobs onto that spot
(the HUD shows the range). Air-to-air and surface-to-air missiles need a lock: keep an enemy
aircraft near the crosshair until the HUD reads LOCKED. Bailing out of an aircraft deploys a
parachute. Supply trucks re-arm infantry and repair vehicles parked next to them.

## Project layout

```
index.html                  page shell: canvas, HUD, touch layer, menus (side picker), rotate prompt
src/
  main.js                   bootstrap: quality tier, loading, menus, fullscreen + landscape lock
  core/                     config, deterministic event bus, state store, pools, math, quality-tier matrix (M5)
  world/
    terrain.js              heightmap sampling (height incl. bridge / pier decks, normal, slope, road, ground cover)
    layout.js               the island plan: objectives, bases, roads, river, fields, forests, trails
    map-generator.js        relief, coast, plateaus, graded roads, river + bridge + fords, sites, parks, nature
    sites.js                builders for every objective kind and the military bases
    buildings.js            procedural enterable buildings: storeys, stairs, roofs, interiors, glass, damage states
    geo.js, prop-geometry.js  static prop batching with LODs
    voxel-destruction.ts    M5: dormant-until-hit 0.40 m voxel chunks, greedy LOD meshes, support BFS, debris tiers,
                            destructible trees, cold-wreck ring, WebGL context-loss rebuild
  systems/
    game.js                 composition root + the one authoritative frame order
    renderer.js             WebGL renderer, CSM shadows, HDR post chain, dynamic resolution
    chunk-manager.js        streamed terrain / prop / building chunks with two LODs, destructibles, flags
    structures.js           building colliders, floors and stairs for soldiers, damage states, glass, bridge
    atmosphere.js           time of day, weather, lamp glows, light pool, headlights, searchlights, rain
    base-defence.js         autonomous base SAM sites, bridge repair by engineers
    physics.js              Rapier world, heightfield, ray queries, soldier push-out
    navigation.js           nav grid (infantry + vehicle layers), time-budgeted A*
    vehicles.js             fleet: fixed step, interpolation, wrecks, respawn, supply aura
    combat.js               hitscan (+ explosive splash), shells, rockets, guided/homing missiles, bombs
    ballistics.ts           M5: RHA penetration, ricochet, spall, exit rays, water drag, suppression, ammo pools,
                            friendly-fire cone, indirect-fire CEP and 96L6E counter-battery, ground gear ring
    explosions.js, fires.js 7-question causal explosions, sympathetic blasts, UXO; 2,100 K fires, sky plumes
    trenches.js             M5: procedural trench networks (five archetypes), bunkers, trench waypoint layer
    soldier-renderer.js     GPU-skinned soldiers (bone texture), culling, LOD, verlet ragdolls
    capture.js              conquest rules + endgame (siege, HQ destruction, comeback barrage)
    particles.js, audio.js, input.js
  entities/
    soldier.js, player.js   infantry model; player controller, cameras, first-person view model
    soldier-rig.js          skeleton, gait, two-bone arm IK, carries, reload choreography
    ai-agent.js             per-bot actuator: intent -> movement, stance, aim, fire, vehicle controls
    vehicle.js              rigid body, raycast suspension, seats, multi-weapon mounts, damage
    vehicle-damage.ts       M5: armour profiles + 12 internal modules and crew seats for every vehicle type,
                            cook-offs, fires, flooding, 81 mm smoke, tow and winch
    vehicle-defs.js         every vehicle's data (dimensions, physics, seats, weapons)
    vehicle-visual.js       model spec -> meshes (hull, turrets, instanced wheels, rotors, radars)
    helicopter.js, aircraft.js  helicopter and fixed-wing flight models
    factions.js, weapons.js loadouts, palettes, rosters; weapon data + ballistic solver
    models/                 lofting kit, vehicle models, weapon models, soldier model
  ai/                       combined-arms AI core (TypeScript, zero-GC hot loops):
    director.ts             scheduler: 60 Hz AI clock, id-modulo slices, LOD, LoS budget, event routing
    commander.ts            theater commander per side: intel, flag values, operations, force allocation
    positions.ts            fighting positions, terrain line of sight, vehicle firing positions
    perception-utility.ts   perception memory + LoS queue; infantry utility brain with hysteresis
    squad-convoy.ts         squad blackboards (forming, merging, postures), convoys and drills
    vehicle-orchestrator.ts seat tickets, squad-sync boarding, dismount, bailout, archetype controllers, air ops
    radio-bus.ts            typed tactical radio: cooldowns, claimable request tickets, danger-close zones
    battalion.ts            emergent battalions (affinity, doctrine, absorption, splinters), strategic reserves
    operations.ts           standard / special / logistic operation phase model (conditions, not timers)
    roles.ts, social.ts     13 roles / 24 profiles; pairwise bonds and observation-gated reputation
    intel.ts, checkpoint.ts concealment, observations, recon intel reports; checkpoint traits and assets
    nets.ts                 air net / ground vehicle net typed packets (squelch, no text)
    micro-mlp.ts            reward-modulated Micro-MLP v6.5: soldier / commander nets, doctrine, gadgets, memory
                            (+ the nine M5 physical inputs in their own buffer)
    tactics.ts              M5: recognition of the 25 war tactics, grand strategy via Q1–Q6, creeping barrages, SOSRA
    spatial-grid.ts, terrain-analysis.ts, smoke.ts, agent-state.ts, types.ts
    vehicle-pilot.js        low-level ground driver, gunner, helicopter and jet autopilots
  (systems/) field-ops.js + field-duty, social, medical, special-ops, checkpoints, logistic-ops, signals,
                            vehicle-signals: Milestone 3–4 runtimes (duties, bonds, medicine, SF, checkpoints)
    learning.js             Micro-MLP game glue: eligibility, inputs, rewards, gadgets, routes, commander bridge
  shaders/, ui/             post-processing GLSL; HUD and styles
tools/                      smoke-sim, ai-tests, m5-tests, e2e, battle-report, map-render, endgame-test, map-report, m4-report,
                            m5-report, balance-report, mlp-eval, gallery, soldiers
```

## How it works

**Frame order** (`Game._simulate`): input → AI director (grid, perception, tactics, squads,
convoys, crews, actuators) → path queue →
fixed-step vehicles + Rapier (60 Hz, accumulator) → interpolate vehicles → kinematic
soldiers → combat → capture rules → event queue flush → camera / streaming / instancing →
render.

**Rendering.** Scene renders into an HDR target; a three-pass bloom and one composite pass
(crease SSAO from depth, ACES, split-tone grade, vignette, sRGB) follow. Shadows are
cascaded shadow maps (2 cascades on medium, 3 on high, off on low). A frame-time governor
scales render resolution between per-tier bounds to hold ~60 FPS.

**Draw-call budget.** Each chunk is one terrain draw + one batched draw for its props and
buildings (interiors, furniture and glass only at near LOD; a single draw at far LOD). All soldiers of a team are one draw per detail level: each body part, weapon and
magazine is a bone whose matrix the vertex shader reads from a float texture, and only
soldiers inside the view frustum are drawn (the nearest 20 with the detailed body). Particles
and tracers are one draw each. A vehicle is 2–8 meshes, with wheels instanced, small parts
dropped beyond 110 m and shadows beyond 140 m.

**Streaming.** The map is a 21×21 grid of 64 m chunks. Chunk geometry is built lazily (one
build per frame), swapped between hi/lo LOD with hysteresis, and disposed when it falls
out of range.

**Vehicles.** Ground vehicles are Rapier rigid bodies on a custom raycast suspension: each wheel
is a spring-damper ray whose normal load caps the tyre's friction budget (weight transfer,
traction loss on slopes). Tracked vehicles use rows of rays and skid steering, with turrets,
coaxial guns and roof weapons slewing independently. Helicopters use an attitude-servo model
(sticks command tilt and rates). Jets use an arcade fixed-wing model: thrust, drag sized to top
speed, lift growing with airspeed, a flight path pulled toward the nose, stalls, and the same
suspension as landing gear for take-off from the runways.

**Soldiers.** An original chunky, rounded soldier design wearing helmets with a team-coloured
band, plate carriers, pouches, knee pads and packs (Torsa: green camo, balaclava and goggles;
Pampalona: coyote tan, glasses and headset). The rig poses gait (walk, run, strafe), a bladed
rifle stance with two-bone arm IK onto each weapon's grips, sprint and low-ready carries,
slung weapons, seated and parachute poses, and reloads (cant, magazine out, pouch, new
magazine, rack the bolt when empty; rockets fetched from the back for launchers). The
first-person view model uses the same rig and weapon models.

**AI.** A TypeScript director (`src/ai/director.ts`) owns all decisions; `AIAgent` only
actuates. Every frame it rebuilds a flat uniform grid, then runs a fixed 60 Hz clock where
soldier `o` perceives on `frame % 12 == o % 12` (5 Hz) and thinks on `frame % 10 == o % 10`
(6 Hz), at the same rate everywhere (no camera-distance or quality-tier degradation). Line-of-sight
raycasts go through one prioritised queue with a fixed per-frame budget. Detection builds up
over time (view cone, stance, movement, muzzle flash, foliage, thermal / radar), and memory
keeps decaying last-known positions. Utility scoring with hysteresis and commit times picks
among 18 actions: advance, engage, suppress, cover, bound, flank, retreat, resupply, board,
investigate, ambush, screen, hold, regroup, repair, heal, crew. Cover is scored against every
known sightline. Squads (leader, riflemen, one AT gunner, engineer, spotter) share a
blackboard, bound and flank, merge when broken, and request fire missions, CAS, logistics and
extraction over a cooldown-gated radio. Vehicles are crewed through atomic seat tickets by
class affinity, carry squads with synchronised boarding and safe dismount points, bail out
only when the outside is safer, travel in role-ordered convoys that shift to a wedge on
contact, and run one controller per archetype (15 of them).

**Strategy.** Each side has a theater commander (`src/ai/commander.ts`) that thinks once a
second from what its troops actually know: contact reports, contested flags, where its own
soldiers die. Every decision carries a reason (`?debug` overlay, `npm run battle`). Operations:
*secure* an empty flag with a detachment; *assault* a defended one by concentrating ~3:1 in a
defiladed assembly area, preparing it with artillery, CAS and smoke, then attacking on a main
and a flanking axis with a support-by-fire element and armour in firing positions; *defend* a
threatened flag; *air assault* by helicopter (land, fast-rope or parachute, chosen by enemy air
defence and how hot the drop zone is) onto a weak flag behind the line or into an assault
objective's rear. Failed assaults raise the objective's estimated hardness, so the next plan
bypasses it for flags it can take or returns with more force. Squads under orders take planned
fighting positions (cover against the threat axis, inside the capture circle, AT on the
approaches, spotters high), do not chase kills away from their task, and close on the flag with
fire and movement. Vehicles steer around props, other vehicles and friendly infantry
(context steering), and gunners keep searching where a target was last seen before settling into
a natural sector scan. Owned flags are ammunition caches; each fire team's engineer carries spares.

**The island.** 2,280 m square (5.2 km²): a mainland 1,680 m deep and the offshore island NOVEMBER, 350 m
across a sound. Pampalona's base is on the west coast, Torsa's on the east; the objectives are point-symmetric in
pairs (ALPHA↔ECHO, BRAVO↔GOLF, INDIA↔DELTA, FOXTROT↔HOTEL, CHARLIE↔JULIET, MIKE↔OSCAR) with LIMA in the
centre and KILO on the centre line, over point-symmetric low-frequency relief, so neither side
starts with the better half. ALPHA is a ruined town (collapsed interiors, rubble streets, an
underground passage under the main cross street); ECHO an intact one (shops, apartments,
courtyards, streetlights); HOTEL a destroyed farm town among wheat and green fields with
irrigation ditches, barns, silos and machinery; LIMA a hilltop village with a bell tower and an
observation tower; BRAVO an outpost with HMG emplacements, searchlights, watchtowers and repair
garages; CHARLIE an outpost across the river (destructible bridge that engineers rebuild, a
gravel ford, an infantry wading spot); FOXTROT a helicopter outpost (pads, service hangar, fuel);
GOLF an airstrip with lit edges and hangars; DELTA and INDIA supply depots (INDIA hidden in
heavy forest with trails, fallen trees and clearings); JULIET and KILO harbours with piers,
warehouses and (KILO) cargo cranes; MIKE a multi-storey town whose flag is on a hall roof; OSCAR a ruined
outpost; NOVEMBER an island village with docks and an airstrip, reachable only by air. Buildings have storeys, stairs and walkable flat roofs,
furnished interiors, windows whose glass breaks, and three damage states that persist; walls,
doorways and damage feed the 2 m navigation grid.

**Bases and endgame.** Each base has a perimeter wall with six gates, barracks (infantry spawn),
a vehicle park with vehicle hangars and a repair / resupply station (crews spawn there),
aircraft hangars on a coastal runway, four helipads (pilots spawn on the flight line), a control
tower, a harbour, gate HMG emplacements, AA guns, searchlights, two autonomous SAM sites and
four HQ buildings. Everyone first deploys at their base; bases cannot be captured. A side that
holds none of the objectives for 20 s has its base exposed: its buildings lose their
invulnerability (damage taken before persists) and destroying all four HQs wins. Retaking any
objective lifts the siege and, if it had lasted a while, calls an off-map barrage onto the
densest group of attackers outside the walls (once per four minutes). The attacking commander
runs a SIEGE operation built from free squads and released rear garrisons (two per second at
most), shells the HQs and closes in; AT gunners and armour engage exposed HQs on their own.

**Atmosphere.** Morning, midday, evening or night, and clear, overcast, rain or fog. Night
lights street lamps, floodlights, runway and tunnel lights, headlights and searchlight beams
(two point-sprite draws plus a small dynamic light pool); soldiers caught in a beam are given
away. Darkness, rain and fog shorten AI sight (thermal sights ignore the dark). Ambient sound
follows the place and the weather (wind, leaves, surf and river, base hum, rain, birds, crickets,
gulls).

**State.** Every stateful system registers a `serialize`/`deserialize` pair with the
`StateStore`; pause → SAVE / LOAD round-trips flags, tickets, soldiers, vehicles and
destroyed props through `localStorage`.

**Milestone 4.** Thirteen roles in 24 profiles (sniper, operator / mechanic / SF specialisations), the ZSA-T Linza
ambulance, epistemic recon reports, reputation only from what soldiers actually saw (Nemesis), pairwise bonds with
grief and vengeance, two-tier medicine with CPR and MEDEVAC shuttles, emergent battalions and strategic reserves,
condition-driven standard / special / logistic operations, terrain-adaptive lootable checkpoints, six helicopter
insertion modes, NOE, MAYDAY / CSAR, the twin-jet Il-212, and diegetic signals (smoke colours, hand signals, tracers,
vehicle lamps, squelch-only radio nets). Details: `docs/ai-architecture.md`.

**Radio voice.** Calls are worded by who makes them — a steady, terse, chatty or anxious temperament, how stressed
they are right now (suppression, morale, wounds) — and how much the call matters, from wording pools per kind of call
that do not repeat back to back. Duplicate calls inside their cool-down are dropped and each channel has a small
burst budget (urgent calls always go out). Besides requests and their answers, the nets carry contacts and shots heard
without a visual, men down, kills, pinned squads and backup requests, panics and the leader steadying them, the
leader's movement orders and his read on the flank they will come from, armour sightings, vehicle hits / losses /
kills, mine strikes, carriers rolling with a squad, flags taken / lost / under attack, recon intel with its
confidence, major kills, kill zones to avoid and expected counter-attacks.

**Radio panel.** Next to the minimap: five touch toggles — minimise (a RADIO button with a count of unheard calls),
INF (infantry net: contacts and danger-close calls near you or from your squad), VEH (ground vehicle net: MEDEVAC,
escorts, battalion and truck resupply), AIR (tower, MAYDAY, CSAR, SEAD / recon calls, smoke marks) and SHARED
(HQ orders, your squad's tasking, air strikes, fire missions, resupply and pickups). Every line is a real event of
your side's nets written as a call and its answers (request → "copy" from whoever claimed it → outcome); the lines
never take touches, so the move stick works underneath. The choice persists per device.

**Operations panel.** Tap the minimap: every operation of your side — standard, special and logistic — in one
scrollable list (ALL / STANDARD / SPECIAL / LOGISTIC tabs), running ones first, then the last finished with their
outcome. Tap one for its full record: name and ID, importance, operating status, every stage and fallback with its
percentage, squads / special-forces team, vehicles and their types, roles, participants, joint operation, reason,
prioritized roles (subroles) and vehicles, planned population, the time and weather it is carried out in, medium,
execution style, behaviour, transportation, type, supporting factors, area and fallback. Every field is read from
the operation's live state.

**Aircraft separation.** Every AI aircraft runs an obstacle guard after its own pilot logic: on the ground the
corridor its wings or rotor sweep must be clear to its stopping distance (parked helicopters, vehicles, wrecks, people)
or it brakes and, if held up by something standing still, creeps round it; in the air the predicted closest approach
to every other aircraft over the next 4 s keeps them apart (the lower one descends, the higher one climbs).

**Micro-MLP (v6.5).** Every bot carries a 14 → 8 → 6 network that learns during the match from what happens to him
(kills, wounds, deaths, objectives, drags, CPR, prisoners, panic) and re-weighs his action utilities inside the Q1–Q6
gate by ×0.5–1.5. Lessons flow into a living faction doctrine per role (respawns inherit it), to squadmates within
25 m, and back from delayed gadgets (mines, mortar volleys, checkpoints). Sector drift, a danger / opportunity route
memory and an opponent-style estimate (only from what a side saw) feed a 10 → 6 → 5 commander net that scales
operation categories by ×0.75–1.25 and learns from how operations end. All state lives in one 325 864-byte buffer and
resets each match (`src/ai/micro-mlp.ts`, `src/systems/learning.js`).

## Known limits

- Performance has only been measured in headless software rendering, not on phones. 100 v 100
  with 37 vehicles is heavy for low-end devices; `?bots=50` halves the head count, and the
  quality tiers / resolution governor are the other knobs (`src/core/config.js`).
- Aircraft are scaled to about 75 % of real size (originally sized for the 768 m island).
- The AI navigates building ground floors (doorways, interiors) but does not plan routes up
  stairs; upper floors and roofs are for the player (bots reach them only incidentally).
- No occlusion culling (frustum + distance culling and LOD only) and no KTX2/Basis pipeline,
  because the game ships no textures.
- Static prop colliders are all resident in Rapier's broad phase (bots need them for
  line-of-sight far from the player); streaming applies to render data.
- Rapier's compat build embeds its WASM, so the physics chunk is ~1.7 MB gzipped.
- Single-player only; the interpolation layer is local fixed-step smoothing, not netcode.
- The radio panel shows text renderings of the real net traffic; there are no spoken voice lines.
- Milestone 5: the AI step median measures 1.5–1.6 ms in headless software (budget 1.85). Trenches are cut into the
  2 m terrain grid, so they render wider than the nominal 1.1 m. Vehicle routes stay on dry land (amphibious hulls swim
  only where driven). The Mi-24 and LUV-1 of the M5 roster are not in the game. Soldier actions are semantic arrays
  for the future active ragdoll, not new animations.
