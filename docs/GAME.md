# Shenaniwars: the complete guide

This guide describes the whole game: what it is, how a match plays, what is on the map, every faction and vehicle,
how combat and damage work, and how the AI behaves, from a single soldier up to each side's theatre commander. The
engineering history (measurements, root-cause investigations, before-and-after tables) lives in
[`ai-architecture.md`](ai-architecture.md); this document explains how the game works as it stands.

---

## 1. At a glance

| | |
|---|---|
| Genre | Combined-arms sandbox shooter, landscape; ships as an Android app (Android System WebView). Desktop browsers are for development only |
| Scale | 250 vs 250 soldiers, plus 50 contractors per side who do not come back once killed (section 3.4) |
| Sides | **Pampalona** (teal) and **Torsa** (orange) |
| Map | 5.4 km square of sea with 8.8 km² of land: a main island and the two offshore islands NOVEMBER and PAPA |
| Objectives | 16 capturable flags, ALPHA to PAPA, between two coastal military bases |
| Vehicles | 34 vehicle types per side in 1-to-1 parity; 53 Pampalona and 55 Torsa vehicles on land at the start (5 ambulances each included), 46 aircraft on the warships, 6 warships and 11 boats per side, and fixed emplacements |
| Engine | Three.js (WebGL 2) rendering, Rapier (WASM) rigid-body physics |
| Assets | None to download: terrain, buildings, models, animation, audio and AI are all procedural |
| Player | One soldier among the 500; everyone else is an AI bot |

Every soldier on the field, on both sides, is driven by the same AI. The player is just one more soldier in a squad,
who can take any free seat in any vehicle, of either side.

---

## 2. Playing

### 2.1 Starting a match

The menu offers:

- **SIDE**: PAMPALONA or TORSA. Picking a side moves the player into a soldier of that side; the bot that held the
  slot takes over the old one.
- **DEPLOY** (or RESUME after pausing).
- **SAVE / LOAD**: the whole match state (flags, tickets, soldiers, vehicles, destroyed props, module damage) is
  written to and read from the browser's local storage.
- **SOUND ON / OFF**.
- **TIME**: SUNRISE to MIDNIGHT in seven steps; or LIVE, a running day of about 18 minutes.
- **WEATHER**: clear, overcast, light rain, heavy storm or coastal fog; or LIVE, a Markov chain of weather changes.
- **GRAPHICS**: LOW, MED or HIGH (see section 10).
- **FPS CAP** (Auto, 30, 40, 60), **MAX STEPS** (how many physics steps one slow frame may catch up on: 2 on phones, 4
  on desktops unless you choose otherwise), **AA** and **SHARPEN**, **GORE**, **GRASS** and **DEBUG** (section 2.4).
- **LOADOUT** (section 7.8).

Everyone first deploys at their own base. On a phone, the game asks for landscape and goes full screen.

Installing the Android app is covered in section 2.5.

### 2.2 Controls

| | Touch (landscape) | Keyboard / mouse |
|---|---|---|
| Move | Left thumb (floating stick; push to the rim to sprint) | WASD, Shift to sprint |
| Aim | Right thumb drag; every button also works as a look pad while held | Mouse |
| Fire / aim down sights | FIRE / AIM | Left / right mouse button |
| Jump, reload, swap weapon | JUMP / RELOAD / SWAP | Space / R / Q (or 1, 2) |
| Enter / exit a vehicle, change seat | ENTER·EXIT / SEAT (shown only when relevant) | E / F |
| Seat view (eyes of the occupant) | VIEW | V |
| Stance: tap steps stand → crouch → kneel → prone; hold and swipe up / down to stand / go prone | STANCE | C (Z prone) |
| Grip (long press: automatic) / gun angle | GRIP / ANGLE | T (Y automatic) / K |
| Ammo check · inspect · drop the gun | GUN tap · long press · swipe down | O · I · U |
| Throw / lay / launch the selected throwable, mine or drone (long press or V: next) | THROW | F (on foot), V |
| Bag · quick use · loot a body you look at | BAG · quick bar · LOOT | Tab · 3–6 · E |
| Doors / hatch over your seat | | G / H |
| Flashlight or vehicle lights | | L |
| Vehicle optics (sensor veil): ON → THERMAL → NIGHT VISION (long press / M: off and on) / flip goggles down | VISION (in a vehicle) | N, M |
| Helmet camera | | J |
| Freecam (detach the camera) | CAM (top right) | B |
| Clean Feed (hide the HUD) | ◐ (below CAM) | U (the same key also drops the gun) |
| Radio log / orders wheel | Tap the radio ticker, then ORDERS | |
| Pause | | Esc or P |
| Drive | Left thumb = throttle and steer, right thumb aims the turret, JUMP = brake, SWAP = next weapon | WASD, mouse, Space, Q |
| Helicopter | Left thumb = cyclic (pitch / roll), right thumb = yaw and climb | WASD, ← / →, Space / C, X flares |
| FPV drone | ANGLE / ACRO (default, two transmitter sticks, Mode 2): left stick up / down = throttle (stays where you leave it; centre = hover), left / right = yaw; right stick = pitch / roll (springs back; recon with REC: the gimbal). CURSOR (a mini helicopter): right thumb drag = the cursor (the view; the drone turns to face it), left thumb = fly toward the cursor / back / sideways, UP ▲ / DOWN ▼ = climb / descend; let go and it hovers in place. DET / DROP / MARK in the corner, − / + zoom above it (recon REC). The rarely used toggles sit in a row up top: ANGLE → ACRO → CURSOR, CAM (bomber: camera to the ground and back), REC, LOCK, VISION (recon), EXIT | WASD, mouse, Space or Shift / C or Ctrl, Q mode, V cam / REC, = / − zoom, L lock, N vision, E exit |
| Jet | Cursor flight: drag anywhere to move the aim circle and the jet flies its nose onto it (in the air only; turns are level and banked, dives go where you point, including into the ground). Throttle slider on the right (above FIRE, under the right thumb) holds where you set it, FLARE beside it; ◀ ▶ (left thumb) bank in the air and steer the nose wheel on the ground. The nose comes up by itself at take-off speed. FLARE throws a flare / chaff salvo | Mouse = cursor, W / S throttle, A / D bank / steer, X flares |

Weapon handling notes:

- **Artillery aims by range**: point the crosshair at the ground and the gun lobs onto that spot; the HUD shows the
  range.
- **Air-to-air and surface-to-air missiles need a lock**: keep an enemy aircraft near the crosshair until the HUD
  reads LOCKED.
- **Bailing out** of an aircraft deploys a parachute.
- **Crates**: stand within 4 m of a supply crate and use it to rearm and patch light wounds.
- **Transport aircraft**: walk up the ramp of a parked friendly transport into the hold, then take a seat. From
  outside only the flight deck can be entered ("BOARD UP THE RAMP").

**Freecam.** CAM (or B) detaches the camera from your soldier so you can fly over the battlefield and watch the
fighting (`src/systems/freecam.js`).

| | Touch | Keyboard / mouse |
|---|---|---|
| Fly where you look | Left thumb (camera at 22 m/s) | WASD |
| Fly fast | Push the stick to the rim (90 m/s) | Shift |
| Look | Drag | Mouse |
| Up | Hold UP (the JUMP button, renamed while freecam is on) | Space |
| Down | | C |

- Movement is smoothed like a camera dolly:
  - it accelerates over about half a second and glides to a stop;
  - fast mode ramps in over about 0.6 s;
  - the view eases after a drag or mouse flick, settling within about 0.2 s.
- The camera stays 1.5 m above the ground or water and inside the map. It works while you are dead.
- Your soldier stands still and does not fire. At the wheel, the vehicle brakes.
- The crosshair, weapon readout and every button except CAM, UP and pause are hidden.
- Tap CAM again to return to your soldier.
- With Clean Feed on as well, nothing is drawn over the scene except the CAM and UP buttons.

### 2.3 The screen

- **HUD**: health, weapon and ammunition, the capture label of the flag you stand on (its phase and capture-rate
  multiplier), notices (flags taken, HQs destroyed), tickets and flag counts.
- **Vehicle panel**: when you are in a vehicle, its name and one chip per internal module: ENG, TRN, TRK, RING, GUN,
  AMMO, FUEL, OPT, and for aircraft ROTOR, TAIL, TURB, CTRL. A chip is grey while the module is intact, then amber,
  red and black as it is damaged, and flashes while that module is on fire. There is no health bar (section 6.2).
- **Minimap**: both sides' ground shaded by the live frontline, the contested line (solid where fighting is active,
  dashed where quiet, pulsing red around a cut-off pocket), flags, convoys linked together, and prisoners shown as a
  "P" in their captors' colour.
- **Radio** (below the minimap): a two-line ticker of your side's latest calls. Tap it to open the full log.
  - Filters: ALL, COMMAND / OPS, AIR NET, GROUND NET, LOGISTICS / ENG and SQUAD.
  - Each call is a card showing the callsign, net, grid, age and outcome. The outcome is ACCEPTED, ENROUTE, DENIED,
    COMPLETED, ABORTED or MAYDAY.
  - Tap a card to ping its position on the minimap.
  - The ORDERS wheel sends CAS, artillery, MEDEVAC, extraction, resupply and engineer requests. Losing radars and
    COMMUNICATION checkpoints blurs grids and delays calls. Section 8.12 has the details.
  - Every line is a real event on your side's nets.
- **Clean Feed** (◐, top right): hides everything for screenshots and video. The controls keep working.
- **Operations panel** (tap the minimap): every operation your side is running or has finished, standard, special
  and logistic, in a scrollable list with ALL / STANDARD / SPECIAL / LOGISTIC tabs. Tap an operation for its full
  record: codename and ID, importance, status, every stage with its percentage, the squads and vehicles in it,
  roles, reason, time and weather it runs in, medium, style, behaviour, transportation, supporting factors, area
  and fallback. Every field is read live from the operation.

### 2.4 URL options (for testing)

`?debug` (or DEBUG in the menu: a readout of frame time by part, counts and memory, with COPY for the whole text and,
on a phone, PAGE for the draw calls; on a desktop also an explanation: aim at a soldier or vehicle to see what it is
doing and why), `?q=low|medium|high`, `?bots=N` (soldiers per side), `?time=…`, `?weather=…`, `?daycycle=N`,
`?nolearn` (learning off), `?simseed=N` (repeatable session, learning off unless `&learn=1`), `?noreserves`,
`?ent=nameframe,emblem` (preview the entitlement cosmetics; section 8.14), `?profile=mobile|desktop` (which device's
settings to use), `?substeps=N` (MAX STEPS), `?fps=0|30|40|60`, `?aa=0|1`, `?sharp=0..1`, `?gore=0..3`, `?grass=0..2`.

### 2.5 Android app

**Installing.** `Shenaniwars.apk` is the same game in a full-screen app; it needs Android 6 or newer. Allow
installs from unknown apps for the browser or file manager that holds the APK, then open it.

**What the app does.**
- The game runs in the system WebView, landscape only.
- The status and navigation bars are hidden; swipe from an edge to show them for a moment.
- The screen stays on during a match.

**Leaving and returning.** Switching away and back pauses the match. If Android drops the graphics context in the
meantime, the match is kept: the GPU state is rebuilt and play resumes from the pause menu.

**Updates.** An update must be signed with the same key as the installed copy. Builds from a different key need
the old app uninstalled first, which also clears its saved match. Building the APK yourself is covered in
section 11.

---

## 3. The match

### 3.1 Winning and losing

Each side starts with **900 tickets**. A side loses when its tickets reach zero, or when all four of its HQ
buildings are destroyed.

- **Deaths**: every death costs its side one ticket.
- **Bleed**: every 4 seconds, the side holding fewer flags loses one ticket.
- **Respawn**: 5 seconds. A soldier respawns at the owned flag nearest his squad's objective (avoiding flags under
  attack or right on the front), at a forward barracks his engineers built nearer the objective, or at the base
  (infantry inside the barracks, crews at the vehicle assembly area, pilots on the flight line). Crewmen and pilots
  respawn beside a vehicle of their side that still needs a crew.
- **Vehicles** return 35 seconds after they are destroyed, at a free parking slot at their base. Each depot lane
  releases one ground vehicle every 2.5 s, so respawns do not pile up at the gate.

### 3.2 Capturing a flag

A flag has a 16 m capture circle (some flags use a 3-D capture volume, see MIKE in section 4.2). Capture has two
phases:

1. **Neutralising** strips the owner's control back to neutral.
2. **Securing** builds the attacker's control from neutral. One soldier alone on a neutral flag takes it in about 9
   seconds.

The capture rate is a multiplier clamped between 0.35× and 2.5×:

- **Force**: from 0.75× for a lone rifleman up to 1.45× for a combined-arms group.
- **Context**: +0.40 when the flag is inside an encircled pocket, −0.45 in the enemy's deep rear.
- **Assets**: while neutralising, −0.10 for each defensive emplacement or supply source on the flag (down to −0.30),
  or +0.10 when it has none.

With both sides inside the circle, the flag is **contested** and nothing moves while neither side has 1.5 times the
other's local combat power. From 1.5:1 the stronger side **overruns** it at a crawl that grows with its edge: 0.10× at
1.5:1, 0.35× at 3:1, 0.50× from 5:1. An even fight still holds a flag; a dug-in handful no longer vetoes a company.

### 3.3 The endgame

The two bases are not objectives and can never be captured. A side that trails the other by **three or more**
objectives for 20 seconds has its base **exposed** (the HUD counts down once a side is three behind):

- Its base buildings lose their invulnerability (damage taken before stays).
- Destroying all four of its HQ buildings wins the match.
- The attacking commander runs a SIEGE operation: it builds a force from free squads and released rear garrisons,
  shells the HQs and closes in. AT gunners and armour engage exposed HQs on their own.

The defending side switches its priorities to survival. Closing the gap to fewer than three objectives lifts the
siege, and if the siege
had lasted a while, an off-map **comeback barrage** falls on the densest group of attackers outside the walls (at
most once every four minutes).

### 3.4 Contracted reserves (PMCs)

Each side's reserve is two private military contractors, **25 permadeath contractors each** (five fire teams of five),
named in the faction's manifest. Pampalona holds Halberd Risk Group (heavy assault, motorised) and Kestrel Aviation
Services (airborne QRF, paradrop); Torsa holds Kremen Security Contract (anti-armour, motorised) and Buran
Expeditionary Detachment (recon / sniper, fast-rope). Contractors wear their company's kit (plate carrier or chest
rig, ball cap, boonie or high-cut helmet, rolled sleeves) and binocular NVGs.

Each contract moves through four states:

| State | When | What happens |
|---|---|---|
| STANDBY | From the start | Held off the map |
| DEPLOYING | Importance ≥ 80 % (or a crisis), after 60 s; the second contract 90 s later | Inserted by its own method toward the most threatened flag: a column, a 250 m paradrop or a 25 m fast-rope |
| ATTRITION | Below 25 % effective | Pops smoke, falls back to the nearest friendly flag, asks for resupply and extraction |
| COMPROMISED | No one left in the fight | HQ broadcasts **"[PMC Name] is now unavailable — the contracted force is compromised."** |

Contractors are never replaced.

---

## 4. The island

### 4.1 Layout

The sea is about 5.4 km square (some 20 km² of open water) around an 8.4 km² main island (about 4.5 km east to west
and 2.9 km north to south) with a natural coastline: capes, bays, a north-east peninsula, beaches and shallows. The
river rises inland in the north-west and runs out to the north coast. The offshore island **NOVEMBER** lies 300 to 410
m off the south coast; the distant island **PAPA** lies about 1 km off the north coast. There are no invisible walls
in the water: anyone can swim (slowly, and not with heavy kit for long), and the sea has light waves, wakes, foam and
rotor wash. Pampalona's base is on the west coast and Torsa's on the east. The objectives are point-symmetric in pairs
around the centre, so neither side starts with the better half; the river that isolates CHARLIE is the one deliberate
asymmetry.

Coasts run from dunes and a dry beach through wet surf to a shallow shelf and the seabed. Infantry wade the surf
slowly (0.75×) and the shelf more slowly (0.45×), down to 1.6 m deep. Roads are graded into the relief; a river
crosses the west with a destructible bridge (engineers rebuild it), a gravel ford and an infantry wading spot.

### 4.2 Objectives

| Flag | Kind | What is there |
|---|---|---|
| ALPHA | Ruined town | Collapsed interiors, rubble streets, an underground passage under the main cross street |
| BRAVO | Turret outpost | HMG emplacements, searchlights, watchtowers, repair garages |
| CHARLIE | River outpost | Across the river: destructible bridge, gravel ford, infantry wading spot |
| DELTA | Large supply depot | Warehouses, crates, a supply zone |
| ECHO | Intact town | Shops, apartments, courtyards, streetlights |
| FOXTROT | Helicopter outpost | Pads, service hangar, fuel |
| GOLF | Airstrip | Lit runway edges, hangars; jets can land and rearm here when their side holds it |
| HOTEL | Farm town | Destroyed farm town among wheat and green fields, irrigation ditches, barns, silos, machinery |
| INDIA | Forest depot | Hidden in heavy forest with trails, fallen trees and clearings |
| JULIET | Harbour | Piers, a deep-water berth, warehouses, two 152 mm coastal guns |
| KILO | Crane harbour | Piers, a deep-water berth, warehouses, cargo cranes, two 152 mm coastal guns |
| LIMA | Hilltop village | Centre of the map: bell tower and observation tower |
| MIKE | Rooftop town | A multi-storey town around a hall whose roof holds the flag; only soldiers on the roof count while the hall stands, the ground level once it is rubble |
| NOVEMBER | Offshore island | Docks, village, airstrip, helipad, 300–410 m offshore; reached by air (paradrop, air-landing, helicopter) or by boat |
| OSCAR | Ruined outpost | Breached bunkers, broken walls, craters, at the centre-south |
| PAPA | Distant island | Naval harbour, fishing village, garrison, helipad, five 152 mm coastal guns; holding it opens amphibious assaults on the enemy base (section 6.4) |

Buildings have storeys, stairs and walkable flat roofs, furnished interiors, windows whose glass breaks, and three
damage states that persist. Owned flags are supply locations with finite crate stock (section 7.6).

### 4.3 The bases

Both bases are identical (point-symmetric), 308 m deep and 720 m along the coast, joined by a ring road, in four
parts:

1. **Ground forces (inland)**: HQ, supply zone with crates and fuel, garages by vehicle category (tanks, armoured,
   transport, supply, artillery, missile), four barracks around a courtyard (infantry spawn inside), radio mast,
   operations building, a vehicle assembly area with marked parking slots, a missile reload zone, perimeter wall with
   three inland gates and one in each side wall (guard booth, floodlight, twin HMGs).
2. **Fixed-wing airfield**: five hangars on a paved apron, a taxiway with three links to the runway, the control
   tower, barracks, aircraft supply depots and a fuel farm.
3. **Helicopters and artillery**: typed helicopter pads in front of their hangars, a recon pad, heliport tower,
   the radar stand, the artillery garage, an HQ.
4. **Harbour**: three slips with launch ramps, gantry cranes, a harbour building, an HQ, a reserve helipad, a
   reserve garage and a 130 m naval jetty.

Each base also has AA guns, searchlights, HMG emplacements, two 152 mm coastal guns at the ends of its shore, and
autonomous SAM sites that track for 3 seconds before launching and need two hits to down an aircraft.

---

## 5. Factions

### 5.1 Infantry

| | Pampalona | Torsa |
|---|---|---|
| Rifles | SM4E1 (60 %), MK416 (40 %) | TK-12 (60 %), TK-47 (40 %) |
| Anti-tank | PAM M3A1 (60 %), else STM136A1 or the guided PAM SGM-148 | RATL-7V2 (60 %), else RATL-30 or RATL-28 |
| Look | Coyote-tan uniform, glasses and headset | Green camouflage, balaclava and goggles |

Leaders and spotters always carry the first rifle. Of the others, three in ten carry any rifle of their side instead.
Everyone has a sidearm; only the AT gunner of each fire team (and the player) has a launcher.

**Fire team**: leader, two riflemen, one AT gunner, an engineer / medic (support) and a spotter. Crewmen and pilots
are mustered per vehicle (one per ground vehicle, two for main battle tanks and ambulances, one per aircraft), capped
at 40 % of the side; the rest are infantry.

**Roles and profiles**: thirteen roles in 25 profiles, each with its own silhouette and callsign prefix:

- Soldier, Vehicle Operator (split by the vehicle family they are mustered for: crew, special operations, pilot,
  logistics, recon, medical), Medic, Sapper, Combat Engineer, Combat Mechanic, Scout, Shock Trooper, Breacher,
  Marksman, Special Forces, Mortar Team (gunner and bearer) and Sniper.
- Role weapons come from the side's own arsenal (section 5.4): marksmen carry one of its marksman rifles, snipers a
  sniper rifle, breachers a shotgun; combat engineers the CARBAN-H or TK-15; special forces the MK416 or SM38 SDMR
  (Pampalona), the VAS VENTIS or VAS JKS-94 (Torsa); vehicle operators, mechanics and sappers a heavy SMG, operators a
  light SMG as their second weapon. Mortar teams serve an 82 mm mortar.
- Snipers wear ghillie suits (visibility × 0.4) and see further (sight × 1.55).
- Capability gates: only medics (and special forces) heal; sappers lay minefields, raise MG nests and sandbags and
  patch wheeled vehicles up to 60 %; engineer groups build trenches, forward barracks and checkpoints; mechanics do
  full repairs.
- **Special forces teams**: Spetkrill and TSB Omega Group (Torsa), Alpha Force and Viper Team-8 (Pampalona), held at
  the HQ for special operations only.

**Squad classes** (recomputed when a squad's makeup changes): light, motorized, mechanized, armored, armored
cavalry, airborne, airmobile, marine, alpine.

### 5.2 Pampalona vehicles

Pampalona's whole roster is its own: the ground forces (part 1) and the artillery and air arm (part 2). Each vehicle
has its own model, armour profile, weapons and crew layout. The **Torsa counterpart** column is its row in the
34 ↔ 34 parity table (section 8.13), which pairs vehicles by role.

The AI drives each vehicle by its **class**, which decides its behaviour and its pad, hangar or garage bay. Usually
the counterpart has the same class. Where it does not, the notes give the class the vehicle behaves as.

| Vehicle | Count | Torsa counterpart | Weapons | Notes |
|---|---|---|---|---|
| **PiM1A2 MBT** | 3 | M-90M | 120 mm M256, coaxial M240, commander's M2HB | 7 road wheels, bustle rack, riders on the deck |
| **PiM1A2 SEPv3 Heavy Tank** | 2 | M-80BVM | 120 mm M256 (M829A4), M240, remote M2HB | Desert tan, reactive side tiles, APS, rear APU |
| **PiM2A4E1 Stanley IFV** | 3 | Pazurganet-2 | 25 mm M242, TOW-2B, M240 | 6 passengers, reactive tiles, rear ramp |
| **AICV-30 AMPH-IFV** | 2 | TCM-2 | 30 mm Mk44, M240 | 8×8 boat hull, swims, 8 passengers |
| **PiM1126 APC** | 3 | CAV-90 | Remote M2HB | 8×8, 8 passengers, bolted ceramic panels |
| **PiM1127 Recon Car** | 1 | ZMB-2 | Remote M2HB, pintle M240 | Mast sensor: an artillery observer and laser designator |
| **PiM1301 Jeep** | 2 | UGAL-469 | None | Open roll-cage light vehicle: bucket seats in three rows, long-travel suspension, 6 seats |
| **VAMP A4 Transport** | 3 | Takolav 4450 | None | 8×8, 8 troops on the bed |
| **AT-VAMP A4** | 1 | Takoma 5580 | 4-tube TOW pod | Carries 20 crate loads |
| **CST-VAMP A4** | 2 | Takolav 5570 | 30 mm Mk44 in a remote station | Carries 20 crate loads |
| **PiM1087 Operations Supply** | 1 | Takoma 7800A | None | 6×6 expansible van, 40 crate loads, protected cargo |
| **PiM202 LTQRFV** | 2 | Pananta-R | 25 mm M242 turret | Armoured four-door 4×4 |
| **MRT-53 Mobile Radar** | 1 | 2S96T | None | 6×6 with a 2.9 × 3.7 m rotating phased array (2.4 km, counter-battery), tows its generator trailer |
| **Hurricane Missile System** | 1 | Alexander MS | 2 Hurricane missiles | 8×8 tractor and an articulated launcher semi-trailer; the erector stands the canisters vertical at the trailer's rear |
| **PiM-SHORAA SPAAG** | 1 | BSA-44U Tukana | 30 mm XM914, 4 Stingers, 2 Hellfires, M240 | 8×8, radar faces on the corners |
| **PAN/PA-1 Vengeance SAM** | 1 | Mangari-M1 | 8 Stingers, M2HB | Turret with two pods on a 4×4 |
| **PiM270 MLRS** | 1 | BD-21 Kalora | 12 × 227 mm M26 rockets | Tracked, louvred armoured cab; behaves as the Suraga M1's class |
| **PiM270A2 MLRS** | 1 | Suraga M1 | 12 × 227 mm GMLRS (1.6 km, precise) | Armoured-glass cab; behaves as the BD-30 Kaskov's class |
| **PiM728 Engineer** | 1 | TORA-2M | Remote M2HB | Mine plough, line-charge launchers, lane markers |
| **PiM997A3 Ambulance** | 5 | Latizka-S | None | Four litters, MEDEVAC runs |
| **PiM142 MORAS Advanced MLRS** | 1 | BD-30 Kaskov | 6 × 227 mm GMLRS (one pod, 1.6 km) | 6×6 with an armoured cab, turntable pod; behaves as the BD-21 Kalora's class |
| **PiM109A7 Crusader Mobile Howitzer** | 2 | TAS-S | 155 mm M284, commander's M2HB | Tracked, slab turret with side doors |
| **PHA-64 Athabas Attack Helicopter** | 2 | TAK-50 | 30 mm M230 chin gun, 19-tube Hydra 70 pods, 8 Hellfires | Stepped tandem cockpit (gunner front, pilot behind), mast radar |
| **PHU-72 Sioux Utility Helicopter** | 1 | Mali 17 | None | Glazed nose, sliding door, 6 passengers, skids; behaves as a transport helicopter |
| **PHT-53K Grand Monarch Heavy Transport Helicopter** | 1 | Mali 26 | 2 × 12.7 mm GAU-21 window guns | 20 troops, rear ramp, seven-blade rotor, sponsons |
| **PHUT-60 Raven Transport Helicopter** | 1 | Mali-8 | 2 × M240 door guns | 8 troops, sliding doors, canted tail rotor |
| **PHA-1Z Seal Gunship Helicopter** | 1 | Mali 24 | 20 mm M197 chin turret, Hydra 70, 8 Hellfires, 2 AIM-9X | Narrow tandem attack helicopter, skids |
| **PHAREC-6 Small Eagle Recon Helicopter** | 1 | Mali 2 | 2 × M134 miniguns, 7-tube Hydra pods | 2 pilots + 2 in the back, open doorways; an observer |
| **PAN-10 Colt Strike Jet** | 1 | Tan-25 | 30 mm GAU-8, Hydra 70 pods, Mk 82 bombs, AGM-88 HARM | Straight wing, engines over the tail, twin fins |
| **FP-35 Tempest II Fighter** | 1 | Tan-27 | 25 mm GAU-22, 4 AIM-120 and 2 GBU-32 in internal bays | Single engine, canted fins |
| **FP-22 Tyrant Fighter** | 1 | MAG 31 | 20 mm M61A2, 4 AIM-120, 2 AIM-9X (bays) | Diamond wing, 2-D nozzles |
| **FP-16 Combat Hawk Fighter** | 1 | TAN 35 | 20 mm M61A2, 2 AIM-9X (tips), 2 AIM-120 | Chin intake, wing tanks |
| **PAN-1K Sky Incursor II Light Attack** | 1 | YUGA 130 | 12.7 mm GAU-19 pods, APKWS rockets, Mk 82 bombs | Turboprop taildragger (the tail wheel steers) |
| **PAN-27J Light Transport** | 1 | Ki 212 | None | Twin turboprops, rear ramp, 16 troops or a light vehicle |

#### Respawnable Naval Vessels (Pampalona)

Unlike the warships (6.4), these craft come back: a craft that sinks is replaced by a new hull at her berth once her
respawn interval has run, armed and crewed. RHIBs and landing craft lie bow-in in the harbour slips; the missile and
patrol boats lie alongside the piers.

| Vessel | Count | Class | Respawn | Armament | Carries |
|---|---|---|---|---|---|
| **Mark VI** | 4 | RHIB | 2 min | 2 × 12.7 mm HMG (bow and stern) | 10 troops on jockey seats |
| **Mc. Custar** | 3 | Landing craft (LCM) | 4 min | 2 × 12.7 mm HMG | 20 troops, or armour and supply vehicles in the well with troops; bow ramp |
| **PNV Sequite** | 2 | Missile boat (hydrofoil) | 7 min | 76 mm gun, 4 anti-ship missiles, 6 land-attack cruise missiles, HMG | 8 troops |
| **PNV Camine** | 2 | Patrol boat | 6 min | 57 mm gun, 2 × HMG | 12 troops, 4 supply pallets, 1 RHIB in davits |

### 5.3 Torsa vehicles

| Category | Vehicles (count) |
|---|---|
| Tanks | M-90M MBT (3), M-80BVM heavy tank (3) |
| Infantry carriers | CAV-90 APC (3), TCM-2 amphibious IFV (3), Pazurganet-2 IFV (2), Pananta-R QRF (2), ZMB-2 recon (1), UGAL-469 jeep (2) |
| Logistics | Takolav 4450 transport (3), Takolav 5570 supply with a 30 mm 2A42 (2), Takoma 5580 supply with Konkurs missiles (1), Takoma 7800A armoured supply (1), Latizka-S ambulance (5) |
| Engineers | TORA-2M combat engineer (1): dozer blade, crane, repairs vehicles within 16 m while halted |
| Artillery | TAS-S 152 mm howitzer (2), Suraga M1 300 mm MLRS (1), BD-21 Kalora 122 mm (1), BD-30 Kaskov 300 mm (1), Alexander MS missile launcher (1) |
| Air defence | Mangari-M1 (1), BSA-44U Tukana (1), 2S96T radar (1) |
| Helicopters | TAK-50 attack (2), Mali-8 transport (2), Mali 24 gunship (1), Mali 2 utility (1), Mali 17 recon / SOF insertion (1), Mali 26 heavy lift (1) |
| Fixed wing | Tan-25 strike, also with a KH-31P against radars (1), YUGA 130 light attack (1), Tan-27 fighter, also with S-8 rockets (1), TAN 35 fighter (1), MAG 31 interceptor (1), Ki 212 transport (1) |

The Sprut-SD light tank is still in the code but no longer fielded: it has no row in the parity table, and its two
slots went to a third M-80BVM and a second Pazurganet-2. The Mali 17 is the Mali-8 airframe on the recon class. The
mounted weapons keep their real-world names (PKT, Kord, 2A42, Konkurs, Vikhr, R-73 …).

#### Respawnable Naval Vessels (Torsa)

The same rules as Pampalona's craft (see 5.2): respawned at their berths after their interval, RHIBs and landing
craft in the slips, missile and patrol boats at the piers.

| Vessel | Count | Class | Respawn | Armament | Carries |
|---|---|---|---|---|---|
| **Hunkdakriz** | 4 | RHIB | 2 min | 2 × 12.7 mm HMG (bow and stern) | 12 troops on jockey seats |
| **TNN Yakashta** | 3 | Landing craft | 4 min | 30 mm gun, 12.7 mm HMG | 24 troops, or armour and supply vehicles in the well with troops; bow ramp |
| **TNN Kashamir** | 2 | Missile boat | 7 min | 76 mm gun, 4 anti-ship missiles, 6 land-attack cruise missiles, 30 mm CIWS | 8 troops |
| **TNN Victor** (Project 22460) | 2 | Patrol boat | 6 min | 30 mm gun, 2 × HMG | 16 troops, 6 supply pallets, 2 RHIBs (davits / stern ramp), helicopter deck |

### 5.4 Weapons

**Infantry.** All of these can be chosen in LOADOUT by their side (`src/weapons/arsenal-data.js`).

| Weapon | Side | Damage | Fire rate | Magazine | Range |
|---|---|---|---|---|---|
| **Rifles** | | | | | |
| SM4E1 | Pampalona | 27 | 800 rpm | 30 | 320 m |
| SM16E4 | Pampalona | 28 | 800 rpm | 30 | 420 m |
| MK416 | Pampalona | 28 | 850 rpm | 30 | 340 m |
| CARBAN-H | Pampalona | 38 | 600 rpm | 20 | 450 m |
| TK-12 | Torsa | 28 | 700 rpm | 30 | 340 m |
| TK-47 | Torsa | 34 | 600 rpm | 30 | 320 m |
| TK-15 | Torsa | 34 | 700 rpm | 30 | 330 m |
| TK-103 | Torsa | 34 | 600 rpm | 30 | 320 m |
| TK-74M | Torsa | 27 | 650 rpm | 30 | 330 m |
| **Sniper rifles** | | | | | |
| SM107 | Pampalona | 165 | 60 rpm | 10 | 1,200 m |
| SM110A1 | Pampalona | 84 | 90 rpm | 20 | 900 m |
| TCHV | Torsa | 84 | 100 rpm | 10 | 850 m |
| TFM-5000 | Torsa | 128 | 34 rpm | 5 | 1,000 m |
| STVM | Torsa | 80 | 90 rpm | 10 | 800 m |
| **Marksman rifles** | | | | | |
| SM110A1 DMR | Pampalona | 74 | 130 rpm | 20 | 700 m |
| SM38 SDMR | Pampalona | 34 | 180 rpm | 30 | 560 m |
| CARBAN SMK20 | Pampalona | 70 | 140 rpm | 20 | 650 m |
| SMK12 SPR | Pampalona | 40 | 160 rpm | 30 | 600 m |
| STVS | Torsa | 78 | 110 rpm | 10 | 650 m |
| STAVU | Torsa | 74 | 600 rpm | 10 | 600 m |
| VAS VENTIS | Torsa | 33 | 800 rpm | 20 | 360 m |
| VAS JKS-94 | Torsa | 33 | 700 rpm | 20 | 340 m |
| **Heavy SMGs** | | | | | |
| PAM SMK45 | Pampalona | 30 | 600 rpm | 25 | 150 m |
| PAM SM7A1 | Pampalona | 33 | 750 rpm | 25 | 200 m |
| PAM ST90 | Pampalona | 22 | 900 rpm | 50 | 170 m |
| SRA-2M | Torsa | 26 | 900 rpm | 30 | 160 m |
| KAPAS-22M | Torsa | 23 | 750 rpm | 30 | 150 m |
| KAPAS-P20-20 | Torsa | 23 | 750 rpm | 30 | 170 m |
| **Shotguns** | | | | | |
| GRASSEMBEN 590A1 | Pampalona | 72 | 75 rpm | 8 | 45 m |
| CARBRANA M1014 | Pampalona | 62 | 240 rpm | 7 | 50 m |
| ASKAI 18.5 | Torsa | 62 | 240 rpm | 5 | 55 m |
| VAS VER-12 | Torsa | 64 | 260 rpm | 8 | 55 m |
| **Pistols (secondary)** | | | | | |
| SM17 | Pampalona | 24 | 420 rpm | 17 | 60 m |
| PAM MK27 | Pampalona | 24 | 440 rpm | 15 | 55 m |
| SM9A1 | Pampalona | 25 | 400 rpm | 15 | 60 m |
| TSM-44 | Torsa | 24 | 400 rpm | 18 | 55 m |
| LESTRAV MPLZ | Torsa | 24 | 420 rpm | 14 | 55 m |
| TSM-6PV | Torsa | 28 | 380 rpm | 18 | 60 m |
| **Light SMGs (secondary)** | | | | | |
| PAM SP9 | Pampalona | 20 | 950 rpm | 30 | 100 m |
| PAM SM5K | Pampalona | 21 | 900 rpm | 30 | 110 m |
| PAM ACM9K | Pampalona | 21 | 1000 rpm | 30 | 110 m |
| STRAN MKX-P | Pampalona | 22 | 850 rpm | 30 | 120 m |
| LESTRAV TP-2000 | Torsa | 20 | 700 rpm | 44 | 100 m |
| KAPAS-P91 | Torsa | 18 | 1000 rpm | 30 | 90 m |
| KAPAS-919K | Torsa | 18 | 900 rpm | 30 | 95 m |
| KAPAS-P19 | Torsa | 19 | 680 rpm | 64 | 110 m |
| **Launchers (heavy)** | | | | | |
| STM136A1 | Pampalona | 620 |  | 1 | 300 m |
| PAM M3A1 | Pampalona | 660 |  | 1 | 450 m |
| PAM SGM-148 | Pampalona | 1150 |  | 1 | 900 m |
| RATL-30 | Torsa | 720 |  | 1 | 250 m |
| RATL-7V2 | Torsa | 620 |  | 1 | 420 m |
| RATL-28 | Torsa | 950 |  | 1 | 220 m |

Launchers fire shaped charges; the PAM SGM-148 is guided. Both sides can also take a net gun (35 m), a light jamming
device (400 m), a radar tracking device (600 m), a metal detector (4 m) or a shovel as the heavy item. The 82 mm
mortar of the mortar teams does 420 damage out to 620 m.

**Vehicles** (both sides): heavy machine guns (PKT, M240, Kord, M2HB), autocannons (23 mm, 25 mm M242, 30 mm 2A42,
Mk44, XM914, 2A38, GSh-30), tank guns (125 mm 2A46 and 2A46M-1, 120 mm M256 with M829A4), ATGMs (Konkurs, Kornet,
TOW-2B, Vikhr, Hellfire), rockets (S-8, Hydra 70, APKWS), air-to-air (R-73, AIM-9X, AIM-120), surface-to-air (57E6,
Stinger, base SAM) and anti-radiation missiles (KH-31P, AGM-88), bombs (FAB-500, Mk 82, GBU-32), artillery (152 mm,
155 mm, 122 mm, 227 mm M26 and GMLRS, 300 mm) and theatre missiles (Alexander MS, Hurricane).

---

## 6. Vehicles

### 6.1 How they move

- **Ground vehicles** are rigid bodies on a raycast suspension: each wheel is a spring-damper ray whose load caps its
  tyre's grip, so weight transfers and traction drops on slopes. Tracked vehicles use rows of rays and skid steering.
  Hulls collide with a 2 m physics heightfield, the same grid as the drawn terrain, so a vehicle on a flattened pad or
  garage floor sits on it rather than in it. A steered wheel behind the centre (a taildragger's tail wheel) turns the
  opposite way for the same turn.
- **Helicopters** use an attitude-servo model: the sticks command tilt and rates.
- **Jets** use an arcade fixed-wing model: thrust, drag sized to top speed, lift growing with airspeed, the flight
  path pulled toward the nose, stalls, and real landing gear for take-off and landing on the runways.
- **Trailers**: tractor-trailer rigs (the Hurricane) and towed trailers (the MRT-53's generator) articulate at the
  hitch. The trailer's axle follows the hitch along a tractrix, so it swings out and tracks inside the tractor in a
  turn and straightens behind it; its pitch follows the ground; it has its own collider for hits, and equipment on it
  (the Hurricane's erector) moves and fires with it.
- **Water**: non-amphibious engines flood past their fording depth (0.7 to 1.8 m, most of them 1.2 m; the three with
  snorkels 2.5 m) and the crew gets out. The TCM-2, CAV-90, ZMB-2 and AICV-30 swim.
- **Fuel**: every mobile vehicle carries finite fuel; empty, the engine stalls.

### 6.2 Damage: modules, not hit points

Vehicles have no health pool. Every vehicle has an **armour profile** (front / side / rear / roof thickness for the
hull and turret, material, reactive bricks) and twelve kinds of **internal modules** laid out inside it, plus its crew
seats.

| Module | When it is destroyed |
|---|---|
| Engine, transmission, tracks / wheels | Mobility kill (tracks are an exterior band: even non-penetrating hits damage them) |
| Turret ring | The turret stops traversing |
| Gun breech / barrel | The main gun is jammed |
| Optics / radar | Blind beyond 120 m, no thermal, radar dark |
| Fuel tank | A fire starts; two automatic extinguisher charges |
| Ammunition rack | A cook-off of up to 3 seconds: the crew bails out, then a blast sized by the rounds left. Vehicles with blow-out panels (the PiM1A2s and both howitzers) vent it instead |
| Turbines (jets) | One lost: 55 % thrust; both lost: MAYDAY |
| Main / tail rotor, control surfaces | MAYDAY and autorotation |

Each module is GREEN (above 75 %), YELLOW, ORANGE or RED (0 %). A vehicle is lost by:

- an ammunition cook-off;
- a fire that burns on after both extinguisher charges are spent;
- the death of its last crewman (the hull stays, smoking);
- wreckage, when its overall condition falls below 12 %;
- a single hit of at least 1.5 × its rating;
- a hard crash (a sudden velocity change above 14 m/s for helicopters, 22 for jets, 18 for ground vehicles);
- drowning, or leaving the map.

Blasts, crashes, fires, mines and demolition charges, which have no penetration path, spread their damage over
modules chosen by vehicle class; soft-skinned vehicles also wound their crew. Penetrations into a transport's hold
wound its passengers and any carried vehicle; a badly holed aircraft drops its troops by parachute.

**Defences**: 81 mm smoke launchers fire when an ATGM is laid on the vehicle or when it is immobilised (the smoke
also blocks thermal sights). Aircraft dispense flares and chaff together (jets 12 salvos, helicopters 6, one every 3 s):
chaff spoofs radar SAMs (45 %, more while beaming), flares infrared missiles. Decoys work best thrown close: the
pilot's missile warning (seeker type, clock bearing, time to impact) calls "NOW" under ~1.4 s. Radar SAMs cannot
lock a target below 22 m that terrain or trees mask. Gun rounds at aircraft are settled when they arrive, against
where the aircraft really is then: a turn or jink after the burst throws it off; gunners lead a steady turn.

**Repair and recovery**: mechanics fix the worst module first. A module at ORANGE or worse calls for a mechanic. An
immobilised vehicle is towed (6 m tether, 0.45 × speed) by the nearest free engineer vehicle, transport truck,
armoured supply truck or TCM-2 to a repair point. Ground vehicles below half condition with no passengers drive to a
supply truck or service station on their own.

### 6.3 Seats, riders, doors and lights

- **Seats**: driver, gunner, commander, passengers, a rear supplier on supply trucks, and **exterior riders** on the
  decks of tanks and carriers (visible and exposed to fire; a destroyed vehicle throws them clear). The player can
  ride on a deck and fire from it.
- **Interiors**: glazed cabs are see-through, with seats, dashboard, steering wheel and door cards behind the glass;
  open vehicles (the PiM1301) carry their seats and dashboard in the open. Cabs, cockpits and troop compartments are
  built from each seat layout (seats, dashboards, sights,
  periscopes, benches, glazing) and seen from the seat view or through the windows.
- **Hatches**: crews turn out of their hatches when there is no fight and button up for 20 seconds after a hit or a
  sighting.
- **Doors**: cab doors, rear doors, ramps and tailgates open while people get in or out. Carriers load through the
  rear door; soldiers walk to it and board one after another.
- **Dismounts**: calm dismounts file out at a walk; urgent ones (contact close by, a recent hit, below half condition,
  burning) are out at a run, 0.14 s apart, fanning out to both sides. The vehicle waits until the last rider is clear.
- **Lights**: headlights with volumetric beams at dusk, night, in storms and fog; brake, turn and hazard lamps;
  aircraft position lights, beacons and strobes; landing and belly searchlights; operated searchlights at BRAVO.

### 6.4 Warships

Each side has six warships, anchored off its base at the start. **They never respawn**: a ship that sinks is gone for
the rest of the match. (The small craft — RHIBs, landing craft, missile and patrol boats — do respawn: see 5.2, 5.3
and "Respawnable craft at work" below.)

| Class | Pampalona | Torsa | NCUs | Aircraft |
|---|---|---|---|---|
| Aircraft carrier | PNV Cardigan | TP. Admiral Tolstoy | 30 | 11 (Torsa 12) fighters, 1 light attack aircraft, 2 gunships, 1 transport and 1 attack helicopter |
| Amphibious assault ship | PNV Aria Mantis | TNN Dr. Tropoz | 30 | 1 transport (Torsa 2) and 1 attack helicopter, 2 landing craft |
| Cruiser | PNV Thrashhaster | TNN Lakovyan | 20 | 1 helicopter |
| Destroyer | PNV Aphrodite | TNN Skalanski | 20 | 1 helicopter |
| Frigate | PNV Grand Salamander | TNN Vladimitz | 20 | 1 helicopter |
| Corvette | PNV Trukaya | TNN Zatziyana | 20 | 1 helicopter |

- **Handling**: displacement hulls. They are slow to gather way, slow to answer the helm, carry their way a long
  time, and route round islands and shoals.
- **Interiors**: bridge, CIC, engine rooms, magazines, sickbay, mess decks, passageways, ladders and (carrier and
  amphibious ship) hangar and well deck. Doors open with a prompt.
- **Damage is by module**: engine, bridge, radar, steering, magazine and aviation. Compartments flood. A ship sinks
  when she floods or her magazine goes up. She does not simply explode: a blast kills only those near it.
- **Crew**: the NCUs (captain, flight-deck or deck operators, naval / air / ground mechanics, naval medics, a
  firefighting team, spotters) are real soldiers. There is a bot at every weapon system and 100 lightweight crewmen.
  Firefighters run to fires. When a ship founders, the company musters at the boat stations and the lifeboats head
  for the side's coast. The player can take a seat in a lifeboat.
- **Weapons**: 57–130 mm guns (bracketing fire: the first rounds of a new target fall wide), anti-ship missiles,
  area SAMs, point-defence missiles, CIWS and deck MGs. Missile defence is layered: ECM and chaff, then area SAMs,
  then RAM, then CIWS. Ships with ECCM fire missiles that are harder to decoy. A weapon whose operator is down does
  not fire.
- **Aviation**: jets launch by catapult (Pampalona) or ski-jump (Torsa) and land on the angled deck with an arrestor
  wire. Helicopters launch from and land on their pads, matching the ship's motion. If the ship is lost, her airborne
  aircraft divert to the base. A destroyed helicopter comes back on its pad while the ship is afloat.
- **Classified documents**: eight folders lie in each ship's interior (fleet dispositions, air defence, armour, air
  order of battle, special forces, order of battle, artillery and the codebook). An enemy who picks one up exposes
  that information to their side. The codebook keeps the losing side's soldiers spotted for ten minutes. Special
  forces teams on standby carry out ship raids: they fast-rope onto the deck, hunt the folders through the ship and
  call for extraction.
- **Naval tasking**: escorts patrol off their own coast. An enemy warship within 3.3 km draws them in to about
  1.4 km. A badly damaged ship retires to her station.
- **Amphibious assaults**: the amphibious ship sails with an escort to a stand-off point about 600 m off her target.
  When the theatre commander's naval planner orders the assault, the landing craft are first combat-loaded at the
  slips. They join her at a rendezvous off the harbour, in her well deck, and she launches them at the stand-off
  point. Without the planner, two infantry squads go ashore in her own landing craft and a helicopter flies in a
  third. The target is a coastal
  objective the side does not hold, with **PAPA** first. A side that holds PAPA can land at the enemy base itself,
  in its harbour beside the harbour HQ.
- **Respawnable craft at work** (all decided by the theatre commander, 8.7):
  - *Embarkation*: the squad walks down to the craft (the slip's water edge, or the pier beside her) and each man
    climbs in to a seat in turn. The craft calls a roll call on the radio before casting off.
  - *Landing*: the craft runs in to a beach the commander chose. Where the shore shelves gently she lies off in about
    1.5 m of water and the squad goes over the side and wades in, bounding. Otherwise she beaches and the squad goes
    over the bow (down the ramp on a landing craft) straight into the assault. She then lies off in support with her
    guns and goes home.
  - *Landing craft*: armour and supply vehicles are driven aboard by their own crews, never placed. Each crew drives
    out of the vehicle park to a staging spot on open ground near the slip, then in turn to a lining-up point on the
    slip's centreline. From there the driver backs and fills (tracked vehicles pivot) until square to the slip, and
    drives down it and up the ramp into the well. A short fillet joins the ramp's toe to the slip, so a wheeled
    vehicle does not hang on the edge. A driver who stalls backs off and tries again; one who cannot get aboard
    is stood down and the craft sails without it. Loaded vehicles are chained down for the passage. This is combat
    loading: what lands first loads last. The troops walk up the ramp after them, then a roll call. **Way 1**: out to
    the amphibious ship's rendezvous and into her well deck. Her well holds as many craft as physically fit beside
    and behind each other (vehicles she carries herself take its forward end); a craft that does not fit waits off
    her stern. At the stand-off point she floods down, the stowed craft float off and back out of the well, and
    they run in with her assault. **Way 2**: the craft form a flotilla once every one of
    them has called its roll, then run in line abreast and beach together. At the beach the troops go down the ramp
    first, then the vehicles drive off and their crews fight on.
  - *Helicopters*: the boat heaves to under a transport helicopter. Her squad climbs the rope up into it and is
    flown on. Or a helicopter fetches a squad (from the pad or the field) and flies it out to the boat, wherever she
    is by then, and the squad fast-ropes down onto her deck.
  - *Boarding a ship*: alongside a friendly ship, a hand drops a line and the squad climbs it (used to reinforce
    the amphibious ship's landing force).
  - *Search and rescue*: a ship's people who missed the boats go over the side in orange canopied liferafts (up to
    eight to a raft), which drift downwind and ground on a beach. RHIBs and patrol boats go to where she went down.
    They pick up whoever is in the water, nearest first, and come alongside each raft in turn to take its people
    off.
  - *Missile boats*: land-attack cruise missile barrages fly low and dive on a ground target in reach. The reach is
    her own (about 2.6 km), or, when one of her side's mobile radar trucks is inside that range, the truck's radar
    circle too. Anti-ship missiles go at enemy ships, and the 76 mm gun covers squads she has landed.
  - *Patrol boats*: naval gunfire support for squads fighting by the shore. Their RHIBs go away from the davits (or
    down the stern ramp) to take a squad or supply crates to a beach. They also carry troops for landings of their
    own, search and rescue, and rope boarding.
- **Coastal guns**: 152 mm guns with a 2.8 km reach, at both bases, JULIET, KILO and PAPA. Their crews fire at enemy
  warships first, then at landing craft and amphibious vehicles afloat. A base's guns belong to that base's side. An
  objective's guns belong to whoever holds the objective. A player can take the layer's seat.

---

## 7. Combat

### 7.1 Ballistics

- **Ammunition types**: ball, armour-piercing, APFSDS darts, armour-piercing high-explosive (autocannon belts), HEAT,
  high-explosive and proximity-fused. Each has a penetration at the muzzle and an air-drag constant.
- **Penetration**: kinetic rounds lose penetration with distance; chemical (HEAT) rounds keep it at any range. Under
  water, a rifle round is spent within about 1.8 m.
- **Armour**: effective thickness grows with the impact angle. Rounds ricochet past their angle limit (APFSDS 72°,
  AP / ball 68°, HEAT 78°), continuing with 45 % of their energy. Reactive bricks add 110 mm against darts or 380 mm
  against HEAT, once each; sapper cope cages stop half of the single-stage charges that come from above, but no heavy shell or bomb.
- **Spall and exits**: a penetration sends a spall cone into the vehicle (wider for HEAT). A kinetic core with
  penetration left exits the far side and carries on, so a 12.7 mm round or a dart can go through a light vehicle and
  hit what is behind it.
- **Walls**: rifle and autocannon rounds punch through timber, tents and sheet metal (30 mm through brick).
- **Tank guns** fire APFSDS at armour and HE-FRAG at soft targets and infantry.

### 7.2 Suppression

Rounds passing within 2.5 m and blasts within 2.2 × their radius raise a soldier's suppression. It widens his
dispersion from 20 % on; above 55 % it forces him lower and the dispersion grows from 1.5 to 3.5 ×. It wears off
faster in cover or prone than in the open. A friendly-fire cone check before every burst holds fire and side-steps
when an ally is in the line.

### 7.3 Indirect fire

- **Accuracy** (circular error) grows with range: tube artillery 0.6 % + 6 m, rockets 1.2 % + 10 m, missiles 0.3 % + 5
  m. A forward observer with eyes on the target (scout, sniper, special forces, ZMB-2, PiM1127, PHAREC-6, Mali 2, Mali
  17) tightens it by 60 % and walks the rounds in; a laser mark halves it again.
- Fire missions fly the high plunging arc where the mount allows, so they come down on roofs.
- **Counter-battery**: any launch within reach of a healthy enemy radar (2S96T or MRT-53) is back-traced: the enemy
  gets a recon report, a fire mission on the battery and a CAS request.
- **Danger close**: missions hold when friendlies are within the blast radius × 1.35 plus the expected error, unless
  the calling squad is about to be overrun (3:1 or worse), which overrides it.
- **Theatre missiles** (Alexander MS, Hurricane): the launcher halts, the erector rises to vertical, each missile is
  cold launched with a puff, ignites, climbs, pitches onto a ballistic arc, and lands with a huge warhead.

### 7.4 Explosions, fires and smoke

Every detonation answers seven questions: where it went off (slope, a room multiplies overpressure by 1.6, a trench
by 1.4), where the round came from, how much explosive (which sets the blast and crater radius), how it went off
(impact, airburst, penetration, cook-off, fuel, breach), on the surface or in mid-air, what surface (beach, surf,
deep sea, soil, mud, concrete, building, forest, armour) and what charge (HE, HEAT, thermobaric, incendiary, smoke).

- **Ground bursts**: a flash, ejecta thrown away from the incoming direction (earth, grit, masonry, metal or a water
  column), a white-hot core swallowed by black smoke, burning debris on ballistic arcs, and a smoke plume.
- **Airbursts** (in mid-air): a round fireball, a core flash, a black smoke ball that hangs in the air and radial
  fragments; a Wilson condensation ring only for large charges.
- **Smoke columns**: big blasts, burning vehicles and large fires raise columns 70 to 250 m high that the wind
  shears as they climb, dense until high up.
- **Fires**: flames and embers coloured as a 2,100 K blackbody, a faint glow rising from the base of each fire,
  embers drifting up. Rain puts fires out 2.5 × faster; at night a fire reveals the soldiers near it.
- **Sympathetic detonation**: blasts set off mines (a barrage can clear a mine lane), stocked supply dumps and loaded
  supply vehicles.
- **Duds**: 3 % of grazing impacts (5 % on wet or muddy ground) lie as live UXO. A sapper disarms one in 8 seconds;
  stepping or driving on one may set it off.
- **Smoke screens** block sight lines (thermal sights see through plume smoke but not screens). Sound travels at
  343 m/s, so a distant blast is seen before it is heard.

### 7.5 Destruction and terrain

- **Buildings** are intact until a heavy round or blast hits a part; that part then turns into 0.4 m voxels that
  hits carve through. Anything that loses its support falls. A building that loses 35 % of its wall mass collapses to
  its ruined state. Upper floors rebuild their walkable areas around the holes.
- **Debris** bounces, then settles into rubble that gives cover. Destroyed ground vehicles become cold wrecks (cover
  and obstacles) that engineer vehicles push aside.
- **Trees** fall to heavy blasts, thermobaric charges, tanks and engineer vehicles, and to aircraft coming down low
  on them (a helicopter settling into a clearing is never hung up on a trunk); a felled trunk gives prone cover.
- **Craters** reshape the ground and give prone cover. Craters on a runway close it: the tower refuses landings,
  pilots divert, and an engineer vehicle or engineers fill the craters (10 seconds each).
- **Trenches**: engineers dig networks in five styles chosen from the ground (reverse-slope fire trench, beach
  anti-landing belt, checkpoint ring, siege sap zig-zagging toward an enemy flag, hull-down pit for a vehicle), with
  crawlways back to friendly lines and bunkers at the last stage.

### 7.6 Supply

- **Stock**: the HQ supply aprons are unlimited. Field locations hold crates by tier (outposts 120–180, depots and
  harbours 100–140, towns 60–90, villages 30–50, engineer checkpoints 15–25) and call for resupply below 35 %.
- **Crates**: 10 uses each, used within 4 m: a use rearms a soldier and patches light wounds. Out of ammunition,
  soldiers first scavenge the gear of the fallen.
- **Trucks**: armoured supply trucks (40 crates) run deliveries to locations with an escort; combat supply trucks (20
  crates) answer squad ammunition calls by tossing a crate off the tailgate at a rendezvous.
- **Vehicle resupply**: below 25 % ammunition or fuel, a vehicle drives to a supply bay or a halted supply truck;
  the crew catches an ammunition box, a fuel can and a repair kit thrown to its hatch and is fully restocked.
- **Air**: transport helicopters restock trucks from a low hover; the transport aircraft drops supply pallets by
  parachute.

---


### 7.7 Weapon handling (first person)

The gun and your arms are physical things in the world. The gun is a rigid body (`src/weapons/gun-body.ts`) with
its real mass, centre of mass and inertia, held by the arms' muscles (`src/weapons/weapon-handling.ts` adds gait,
breathing, tremor and soreness; all posed in `PlayerController._poseViewModel`).
- **The hold**: a rifle sits low in the middle of the chest, the butt in the pocket and your eye above the bore, the
  barrel pointing at what you look at (so it rises from the bottom of the screen toward the crosshair). Looking up
  drops it lower on the screen; looking down pulls it in to the chest, and you see your vest, legs and the support
  arm reaching to the handguard. Aiming down the sights brings the sight to the eye.
- **Muscles, not animation**: the grip hand and the support hand pull their points of the gun toward the hold (a
  spring with damping and a force cap: they tire, and saturate on a hard swing); the butt is soft in its place and
  hard when driven back into the chest; the wrists turn it toward the aim with limited torque. The arms carry the
  gun's weight while fresh; tired arms (soreness) let a heavy gun sag. The body's own motion is carried in full,
  so walking never makes the gun lag; turning does.
- **Inertia**: turn quickly and the gun trails the view (about 13° on a 1.5 rad flick in a quarter second), cants
  into the turn, overshoots a little and settles in about 0.4 s. Heavier and longer guns swing further.
- **Recoil is an impulse**: each shot pushes the gun back along the bore by the momentum of the bullet and gas (bullet
  mass × muzzle velocity × 1.7), and the shooter pushing from below the bore flips the muzzle up. The chest stops the
  stock, the arms bring it back. A TK-47 kicks about 3 cm and climbs about 4.5°, a 5.56 carbine about 2 cm and 3°, a
  pistol flips about 10°. The view itself barely moves. Brass cases sized to the round fly out to the right, bounce
  and lie on the ground for a moment; the star-shaped flash and the tracer start at the muzzle.
- **Walking is procedural**, not a loop: the cadence follows speed (about 1.8 steps/s walking, 3 sprinting) and each
  step has its own length and scatter. The torso rises over the standing leg and drops at heel strike, sways toward
  the standing foot, twists and rocks; strafing lurches and rocks the gun sideways (crossover steps), walking
  backwards takes short choppy steps with more nod, crouched steps are low and smooth, prone is a crawl. Looking down
  the gun rides the torso's bounce at the chest; looking up the arms swing it more. Each heel strike (and a landing)
  is a small jolt the gun body takes as an impulse, so its weight decides how it shudders (`src/weapons/gait-sway.ts`).
  It is kept small (the arms soak up most of the torso's motion): at a run about 4 cm of bob and 3° of nod in view,
  under 2° of yaw; each step's own size eases in, so there is no pop at the footfall.
- **Never cut by the camera**: the gun and arms are drawn in their own pass with a 1 cm near plane, over the world,
  so the stock at the cheek or the gun hugged to the chest never opens into a cut-away.
- **Collision**: the barrel is swept against walls, terrain and vehicles, and they push back on the gun body where it
  touches (a contact with friction). Pushed into something, the gun is shoved and turned, then tucks back with the
  muzzle up and will not fire (a clank). Swing it into a wall and it bounces off.
- **Loose arms**: the hands stay on the grip and the handguard, so the hold, sprint, aim and reload animations play as
  authored. The elbows hang loose in the world: they sag, trail a swing and settle, without leaving their sockets.
- **Smooth motion**: a gait loop (longer and lower when sprinting), breathing and eased stance changes ride on top.
- **Two crosshairs**: the *intention crosshair* (a dot between two short lines) is where you want to aim; the *gun
  crosshair* (a small dot) is where the barrel really points. The arms work to bring the gun onto the intention.
  Shots go exactly along the barrel.
- **Your own body**: look down and you see your chest rig, pouches, hips and legs; the body turns a moment after the
  view. What comes within ~30 cm of the eye (the collar, the shoulders, a crouched chest under the chin) dissolves in
  a fine dither instead of being cut into shards by the near plane. Your arms show your own role's sleeves and kit
  only. Looking down (not aiming), the arms carry the gun lower so the top of the stock stays 15 cm under the eye. The
  gun in hand gets a tone per part (most models are two or three near-black finishes, which read as one flat black
  shape that close).
- **Soreness** (the bar under the crosshair, shown while you shoot): unsupported shots and holding a heavy gun up on
  the aim build it; it shakes the gun and weakens the arms' pull back onto the aim. Crouching, kneeling and going prone
  support the gun (a bipod most). It eases off when you stop, slower after a long stretch at full soreness. Rations and
  water speed recovery a little; painkillers and a sling steady the arms.
- **Grips and gun angles** (`src/weapons/grips.ts`): every weapon class has its holds (rifles: C-clamp, vertical /
  angled foregrip with the attachment, handstop, Maxwell, under-handguard cradle, thumb-forward; snipers, marksman
  rifles, SMGs, pistols, launchers and shotguns their own, some only kneeling, crouched or prone, the shotgun's
  hip-level only from the hip). Each trades soreness, precision, accuracy, mobility and reload speed. The automatic
  evaluator picks one for the moment (sustained fire, soreness, aiming range, moving, reloading) with hysteresis;
  pick one by hand to turn it off, long press to hand it back. Rifles, marksman rifles, SMGs and shotguns can be
  canted (close, fast work) the same way.
- **Arm actions**: the support hand slides between grips; ammo check (tilt, magazine pulled a little, an estimate of
  what is left), inspect, weapon switch (one lowered, the other raised), and dropping the gun: a primary (strapped)
  swings down on its sling until fire or GUN brings it back; a pistol is fumbled and picked back up.
- **Subtle aim assist**, against enemies within 150 m and about 3.5° (4.5° aimed) of the crosshair, in line of sight:
  - up to 30 % look friction;
  - a gentle pull toward the enemy's centre of mass, only while you are already turning or moving;
  - a shot within 1.2° of the enemy's centre of mass is bent toward it.

### 7.8 Loadout, bag, looting and utilities

- **Loadout** (LOADOUT on the main and pause menus, saved per side; on a phone the touch controls hide while the menu is up, and the panel fits the screen with SAVE always in reach; `src/ui/kit-ui.js`, `src/systems/inventory.js`): a primary,
  a secondary and a heavy utility from your side's arsenal; the utility kit up to 6.5 kg (drones and the drone
  carrier, mines and the mine belt, throwables, up to two mag / rocket straps, one vision device); and the bag (600 g)
  of medical items, tools and rations. Straps add magazines; a vision device sets your goggles.
- **Bag** (BAG / Tab): tap an item to use it on the friendly you face within 2.5 m, or yourself; drag it onto a quick
  slot (the quick bar, 3–6). Tourniquets stop arterial bleeding, gauze packs a wound, bandages slow bleeding and patch
  up a little, the chest seal and NPA restore the airway, TXA halves bleeding, morphine / painkillers ease shock and
  steady the arms, the splint restores a leg, rations and water give a small boost; binoculars zoom, the map opens
  large, the knife strikes, paracord drags a downed friendly, the flare gun lights the area, glow sticks mark a spot.
- **Bodies and looting**: the dead stay where they fell (a frozen pose, no cost) until a blast throws them about; their
  kit stays with them. Look at a body within reach and press LOOT. Bots treat themselves from their own bags, and when
  calm and short of ammunition or dressings walk to a nearby body and take what they need.
- **Utilities** (`src/systems/utilities.js`): grenades, blast charges, flashbangs (white-out and stun), incendiaries
  and smoke bounce and go off on their fuse; mines are laid at your feet, arm after 3 s and go off under an enemy
  (AP: a man, AT: a vehicle). FPV drones: see below. The net gun's net wraps a drone up, the jammer jams them (their
  link drops, the failsafe brings them down), the radar tracker reports them, the metal detector shows enemy mines
  within 4 m, the shovel strikes. Bots throw grenades at targets 10–32 m off, special forces and scouts send drones,
  and sappers lay mines while holding ground.
- **FPV drones** (with the carrier; `src/systems/drone-flight.ts`, `drone-control.js`, `src/ui/drone-osd.js`,
  models in `src/entities/models/drone-models.js`). THROW launches one from the hand and the view goes to its camera.
  - *Real quadcopters, not a free camera*: four motors give one thrust along the drone's up axis. To move it tilts,
    and tilted it loses lift unless the throttle comes up; drag sets its top speed (suicide ~100 km/h, interceptor
    faster, the heavy bomber slow). Two flight modes like Betaflight's: ANGLE (the default: the stick tilts it, it
    levels itself when let go, throttle tilt-compensated, and a centred throttle leans against climbing or sinking)
    and ACRO (the stick is a rotation rate; it holds whatever attitude it has, flips included; the bare throttle).
  - *Two sticks like a transmitter* (touch, Mode 2, after the reference recordings): the left stick's height is the
    throttle and stays where you leave it (centre = hover), its sideways travel yaws; the right stick pitches and
    rolls and springs back. Each stick follows the thumb from where it lands (left half / right half of the screen).
    Keyboard: WASD pitch / roll, Space or Shift / C or Ctrl walk the throttle, the mouse or the arrows yaw.
    It hits what it flies into: a hard knock crashes it; a suicide or interceptor drone goes off on impact.
  - *CURSOR mode* (MODE cycles ANGLE → ACRO → CURSOR): flown like a mini helicopter with a cursor. The view is the
    cursor (stabilised, no roll); the drone turns to face it, the stick flies it toward where the cursor points (a
    dive when it points down past ~8°, level otherwise) and sideways, UP / DOWN climb and descend, and let go it
    brakes to a hover and holds its height. It keeps 2.5 m clear of the ground unless you dive at something or hold
    DOWN. The same physics fly it (the autopilot sets tilt and throttle), so it still banks and leans.
  - *Kinds*: **suicide** (7", an RPG warhead reaching forward under it — its nose is at the bottom of the picture;
    impact fused, a shaped charge into vehicles), **bomber** (10" on legs, two grenades on a release: DROP; CAM pans
    the camera smoothly from the nose down to straight at the ground and back; down there it is held level and turned
    with the heading, so tilting the drone does not swing the picture), **recon** (folding camera quad, a
    stabilised gimbal under the nose, the longest link: REC frees the gimbal to look anywhere but up into the
    airframe, + / − zoom up to 20×, LOCK holds the camera on what is under the cross or just off it — a vehicle or a
    person is followed as they move, else the spot; NO TARGET when there is nothing. Locked, the gimbal tracks by
    itself and the sticks fly the drone again (orbit, close in); only LOCK lets go — VISION: TV → THERMAL → NIGHT, MARK spots the enemies in view),
    **interceptor** (5" racer that rams enemy drones).
  - *The OSD* (Betaflight style): flight mode and timer, altitude, pack and cell voltage, the dotted artificial horizon
    and centre cross, link state and RX / TX gain, firmware, video frame rate, serial, current, mAh used, battery %,
    throttle (газ) and pitch; along the bottom the recorder's strip `INANIS MICROELECTRONICS — date time`. The battery
    is simulated (current from the throttle, voltage sag; empty, the motors stop).
  - *The video* is an analog feed, never clean: always coarse colour grain, scan lines, a flicker, washed colour, every
    line wobbling a hair and now and then a band tearing, at ~24–32 frames a second; snow is there from launch and
    grows with the distance. *The link* fades steadily with distance from your antenna, from 40 % of the range out (a
    hill or a building in between weakens it further, eased over ~1.5 s so the effects never blink on and off; a
    jammer cuts it): the frame rate drops (the picture is held between frames), static rises over it, and past the edge it is NO
    IMAGE; without control for a second the flight controller's failsafe disarms and it falls. Range: suicide ~4 km,
    interceptor ~3 km, bomber ~5 km, recon ~8 km.
  - Bots' drones fly the same physics on an autopilot: out at 25 m, then a dive (suicide), or a stand-off orbit that
    marks (recon).

## 8. The AI

### 8.1 How it is organised

One **director** owns every decision; each bot's agent only carries out what it is told (moving, stance, aim, fire,
vehicle controls). The director runs a fixed 60 Hz clock: each soldier perceives five times a second and thinks six
times a second. More than 400 m from you, soldiers with nothing to react to do so half as often, past 800 m a quarter as
often; any noise, hit or target wakes them at once. Line-of-sight raycasts go
through one prioritised queue with a per-frame budget that grows with the headcount and halves when the AI runs over
budget.

What the AI costs per frame, and how that grows during a match, is measured in `docs/receipts/` (on a desktop; what is
known about phones is in section 12). Section 8.11 explains how the work is spread.

Decisions are layered:

1. **Soldiers** choose their own actions.
2. **Squads** coordinate their members, take objectives, and call for support.
3. **Vehicles** run one controller per vehicle type (archetype) and carry squads.
4. **Battalions** form from squads that work together.
5. **The theatre commander** of each side plans operations.

Choices are lists of options weighed through the same gate. The exception are three squad drills (bounding overwatch, centre
peel, marching fire) that a squad, once it has begun one, carries through for up to 20 seconds.

### 8.2 The decision gate (Q1–Q6)

Every decision maker proposes its options with a utility and walks them best first; the first option whose
questions all pass is taken:

1. **Why**: a grounded reason (an order, a known threat, a need).
2. **Necessary**: not redundant, not already covered, not breaking a commitment.
3. **Benefit**: what it gains against the risk.
4. **Outcome**: a concrete result.
5. **Resources**: ammunition, seats, troops, a free vehicle, health.
6. **Fallback**: if it fails, the next option goes through again; with none left, the actor keeps its default.

Thresholds vary with temperament (bold soldiers accept more risk), stress and a slow mood, so two soldiers in the
same spot do not decide in lockstep. Typical refusals: engaging out of range, a third soldier suppressing the same
target, several soldiers investigating the same noise, running for ammunition at point-blank range, stopping a
committed assault for distant fire.

### 8.3 Soldiers

**Perception**:

- Detection builds up over time from the view cone, stance, movement, muzzle flash, foliage, buildings, light and
  thermal sights. Prone, still and concealed, a soldier can be picked out only at 16 % of normal range.
- Thermal pictures show fire, explosions, muzzle flashes and tracers white hot (smoke stays near transparent, as in
  long-wave infrared); night vision amplifies the scene (brighter, never darker than the naked eye).
- Darkness, rain and fog shorten sight; thermal sights ignore the dark (on equipped vehicles, while their optics
  survive).
- Memory keeps decaying last-known positions, with knowledge levels: in sight, own last sighting, reported by a
  comrade, heard. Suppressive fire only goes where the soldier saw the enemy himself.
- A target that broke contact is followed along its last velocity, so soldiers aim and search where it went.
- Targets are weighed by how lethal they are against me, whether they aim at me, distance and my vulnerability (an
  RPG gunner aiming at an IFV beats a nearer rifleman).
- Sightings are merged into shared observations (a count, a confidence), reported once instead of by every observer.

**Actions** (utility-scored with hysteresis and commit times): advance, engage, suppress, take cover, bound, flank,
retreat, resupply, board, investigate, ambush, screen armour, hold, regroup, repair, heal, crew, and field duties
(building, laying mines, clearing floors, overwatch posts) offered by the systems that need them.

**Behaviour highlights**:

- Cover is scored against every known sightline: behind props, at building corners, behind ground-floor and
  upper-floor windows, on roofs, in trenches, craters, rubble and wrecks.
- Soldiers climb stairs floor by floor to upper-floor and roof posts; snipers pick overwatch posts on height,
  distance band and concealment, including watchtowers.
- Committed attackers fire on the move at distant enemies (marching fire) and only stop for real danger.
- A line-of-fire check before every burst; three blocked bursts and the soldier moves, unless the round goes
  through what blocks the line (a fence, a tent, a thin shed), in which case he fires through it.
- Soldiers step out of the path of friendly vehicles.
- Light discipline: flashlights on while searching, off in a fight.
- **Investigation**: gunfire, blasts, muzzle flashes at night, a body found, or a close friend found dead raise
  suspicion. With nothing in sight, a suspicious soldier sweeps the cone where the enemy was last seen; each
  investigator takes his own point so they do not form a conga line. A steady gunner may reconnoitre a tight cone by
  fire instead.

**Morale** (per squad): drained by losses, artillery, flanking fire, unanswered armour, low helicopters, encirclement
and heavy suppression; restored by the leader, cover and medics once losses stop. Panic is a 4–8 second survival
reaction (smoke, then hard cover), followed by immunity so it does not loop.

**Medicine** (`src/systems/medical.js`, on the bodies of section 8.25):

- **Going down**: a soldier drops when he passes out (under 30 % blood), or from a wound of the heart, spine or skull,
  both legs broken or a leg lost. How long he has depends on what he bleeds from: there is no fixed clock. Under 18 %
  blood his heart stops; at 4 % he is dead. Left untreated for five minutes, he dies of his wounds.
- **Self aid**: about 4 s after an artery in a limb is hit, a soldier who is awake and has a working hand puts on his
  own tourniquet. Bots also use what is in their bags.
- **Squadmates** weigh a **drag** to cover (exposure, the crossing, smoke). In the 12 seconds after a heart stops, one
  within 45 m may give **CPR** (8 seconds of work beside him), which stabilises him for a while.
- **Medics** go to the downed within 70 m and to the badly hurt on their feet within 35 m. Beside a man, a medic gives
  full care: bleeding stopped, airway, splints, organs stabilised, blood given (35 points, up to 90 %). He gets up as
  soon as his body allows it: at least 32 % blood, no unsplinted break of spine, skull or both legs, no lost leg.
- **When a medic moves on**: in the field he leaves a man on his feet alone from 45 % condition; at an ambulance (10
  m), at a medical tent (14 m), or if he is a special forces medic, he goes on to 90 %. These are where he stops, not
  what a wounded man can recover to.
- **Ambulances** (Latizka-S, PiM997A3; five a side, four litters each) wait at the field hospital and run to
  casualties within 1.8 km whom they can reach in time. They deliver to the nearest medical tent, or to the field
  hospital if there is none or it is under threat. Delivered men have their bleeding closed, their organs healed and
  at least 85 % blood; a lost limb stays lost.
- Under an enemy sweep, a badly hurt soldier may **play dead**; enemies ignore a body until they walk up to it.

**Prisoners**: a soldier surrenders only when his morale is broken, escape is impossible, the odds are hopeless and an
enemy is close enough to take him. Prisoners are disarmed and escorted to the captors' nearest flag, checkpoint or HQ,
then on to the rear POW camp. Their interrogation reveals their side's mines, fortifications and mortar teams near the
capture point (8 % of them lie; veterans 30 %, special forces 45 %). Prisoners near their own side's gunfire may break
out.

**Bonds and reputation**: every soldier tracks bonds with his squadmates (affinity, trust, gratitude, shared
exposure). Shared fire, covering fire, drags and CPR build them; running away strains them. Tiers emerge: stranger,
comrade, battle buddy, sworn brothers, strained. Battle buddies are kept in the same fire team; sworn brothers refuse
to surrender or play dead beside each other; a close friend's death brings vengeance or grief. Squads build a
reputation of the enemies they actually saw kill their comrades; past a threshold an enemy becomes the squad's
**Nemesis**, fired on first and answered with fire missions, smoke or overwatch.

### 8.4 Squads

- A **blackboard** per squad holds its posture (assault, bounding overwatch, flank, hold, regroup, mounted) and its
  state (travelling, arriving, contesting, defending, holding, securing, in contact, regrouping, waiting for
  stragglers, mounted, unable to reach).
- **Moving**: the leader walks while anyone trails by more than 30 m; members keep lateral corridors with spacing and
  never cross a firing squadmate's muzzle line.
- **Defending**: planned fighting positions face the threat axis: three riflemen in the capture circle, others in
  windows and at corners overlooking it, AT gunners on the approaches, spotters high. Plans stand until something
  meaningful changes.
- **Capturing**: a squad stalled near a flag decides from its picture of the defence. With at least as many on foot
  as the known defenders (counting partner squads and nearby armour) it makes a final assault into the circle;
  outnumbered, it is pinned, holds and keeps its support requests going; with enough to work forward, it does
  **suppress-and-bound** (one team smokes and suppresses, the other bounds).
- **CQB**: in dense buildings the squad stacks in entry pairs; breachers and shock troopers lead; grenades go into
  rooms with a known enemy; a breacher clears tall buildings floor by floor. A defended brick or concrete building is
  entered through a new hole blown by a charge or a supporting cannon, not its defended door (section 8.10).
- **Baiting** emerges from the gate: a frontal push against a held angle fails, so one element suppresses while the
  other flanks; a scout vehicle that cannot beat the armour it sees lures it onto friendly AT teams or mines; a squad
  expecting a quick reaction force before its capture completes sets an ambush 38 m out, springs it, then takes the
  flag.
- **After a capture**: the squad chooses a rearguard (blitz on, rooftop overwatch, improvised garrison, ambush the
  empty flag, armour overwatch, or sabotage). A garrison overrun 3:1 demolishes its crates and structures.
- **Requests**: squads call fire missions, close air support, resupply, extraction and pickups over the radio and
  follow each request: accepted (by whom), done, denied (why), failed or unanswered. No new request goes on top of a
  pending one.
- **After a drop**: the squad gathers at a rally point beside the vehicle (away from the threat or toward the goal)
  before carrying on.

### 8.5 Vehicles

**Crewing**: crews take seats through atomic seat tickets, preferring the vehicle family they were mustered for.
Squads board a carrier only if it has room for all but one of them (two for a squad of seven or more); squads going the same
way share it. The carrier waits for everyone who reserved a seat, then leaves; a heavy transport wants a third of its seats taken.

**One controller per vehicle archetype**:

| Archetype | Behaviour |
|---|---|
| MBT / heavy tank | Stand-off firing positions on the objective (hull-down where possible), frontal armour toward trouble, drive onto a lightly held flag once no AT has been seen near it; a holding tank with nothing in sight moves to a new firing position round the objective after 75 s |
| IFV / APC | Carry their squad, then escort it or support it by fire |
| Transport truck / jeep | Carry squads; offer lifts to squads walking more than 350 m; shadow their squad and come back for it when the next goal is far |
| Supply trucks | Deliver crates to locations (with escorts) or to squads on request |
| Ambulance | MEDEVAC runs and medical relocation |
| Artillery / MLRS / TEL | Claim fire missions in their range band, turn to bring the launcher to bear, check the launch path, displace forward when the front is out of reach, and self-task the best fresh enemy contact in range every 25 s when idle |
| SPAAG / SAM / radar | Air defence; radars back-trace launches |
| Engineer | Repairs vehicles, grades runway craters, pushes wrecks, digs |
| Attack helicopter / gunship | Transit low, hide, pop up, shallow-dive rocket passes, gimballed cannon |
| Transport helicopter | Air assaults, extraction (out to 1.8 km), hover resupply |
| Strike / light attack jets | Close air support: 20–30° dives, three runs, danger-close checks; idle strike aircraft get a CAS task every 30 s |
| Fighters | Combat air patrol, intercepting air threats in priority order |
| Transport aircraft | Paradrops, air-landed lifts, supply drops (section 8.6) |

**Crew blackboard**: hold steady for a tank-gun or ATGM shot, angle the front to the threat, reverse hull-down while
the gun reloads, smoke and pull out after a heavy AT hit. Carriers unload short of AT positions their side has seen.
Crews weigh an aimed AT weapon highly and pop smoke when locked.

**Driving**: clearance-aware routes that steer around props, parked and moving vehicles, wrecks and soldiers; corner
speed limits, braking for banks and drops; three-point turns for wheeled vehicles; stuck recovery that reverses,
marks the jam for route planning and detours around it; a vehicle that stopped near its goal does not restart to
shuffle a few metres. Vehicles return to marked parking slots at base, in two rows with a clear departure lane.

**Convoys** are planned at departure: vehicles setting out on a long trip within 20 seconds of each other, to the same
area or on the same job, form up outside the gate (two abreast) and move off together, up to nine vehicles. Followers
keep an elastic interval behind the vehicle ahead on the leader's track; the leader slows for gaps and waits for
stragglers; members branch off near the end to their own positions. Each convoy has a stated purpose and is listed in
the operations panel.

### 8.6 Air operations

- **Air traffic control**: each side's tower owns its runway; one aircraft holds it at a time. Emergencies land first,
  then aircraft coming home, then departures (mission aircraft before patrols). Others are told their number and hold
  short. An aircraft whose slot times out goes to the back of the queue. Craters close the runway. The tower makes
  position reports and taskings on the air net.
- **Sorties**: jets taxi out of their hangars along the taxiway, line up and take the full runway length, fly a
  sortie of about 3.5 minutes (or until below 40 % condition), fly a circuit and land, taxi back to their hangar and
  turn around in 40 seconds. A fixed-wing aircraft stuck on the ground away from its stand for 90 s is towed back by
  the ground crew.
- **Helicopter insertions** (chosen by slope, danger, obstacles, air defence and rooftops): full landing, quick
  landing (3.5 s on the skids), low hover jump, fast-rope (13 m), rooftop drop, parachute. The landing zone is marked
  with smoke by day and red flares at night; a hot LZ waves off once to a secondary one.
- **Transport aircraft** (Ki 212, PAN-27J): loads a light vehicle up its ramp and a stick of paratroopers, with a roll
  call before departure; runs in at altitude for a paradrop (vehicle first under its chute, then jumpers 0.35 s apart
  under red and green jump lights), or lands on a strip for an air-landed lift, or drops supply pallets.
- **Low flying**: nap-of-the-earth flight at 16 m when enemy air defence is known on the route.
- **MAYDAY**: below 25 % a helicopter autorotates to a flat clearing toward friendly lines; a jet crew ejects. A CSAR
  beacon goes up, an extraction is requested, and a squad goes to secure the site.
- **Separation**: on the ground, aircraft brake for anything in the corridor their wings or rotor sweep; in the air,
  predicted closest approaches keep them apart.

### 8.7 The theatre commander

Each side's commander thinks once a second from what its troops actually know.

**Assessment**: flag balance and its trend, threatened flags, flags changing hands, enemy assets that keep killing
us, free forces, frontline zones. Priorities: SURVIVE, FINISH, HOLD, CATCH UP, EXPAND, DEGRADE, BREAK STALEMATE,
CONSOLIDATE.

**Breaking a stalemate**: the commander sees a stalemate when no flag has changed hands for three minutes, and
announces it on the radio and in its journal. It then picks one **main effort** flag: the enemy-held or neutral flag
on its front where the most value is bought with the fewest defenders. It keeps that flag for up to five minutes, or
until the flag falls. The main effort is concentration of force, not a cheaper attack:
- it always gets an operation slot, needs a full 3:1, and forgets earlier failures there;
- it may take up to 70 % of the army: spare garrisons, including the only squad on a quiet rear flag;
- if it has no operation after 40 s, the least valuable other attack is called off (one every 30 s) so its squads
  can mass. Defences, sieges, air assaults and attacks already in their capture circle are never called off;
- it goes in with at least two armoured vehicles. Held up, it is reinforced once (more squads, armour) instead of
  being given up. Its squads make the final assault at two-thirds of the believed defence;
- while it lasts, free squads do not dig in, and at most one squad of the side builds fortifications;
- idle armour supports it by fire.

Both commanders run the same rule, so it breaks deadlocks without favouring either side.

**Opportunists**: a squad passing within 160 m of a flag that is not ours, and that it can clearly take, takes it
on the way. "Clearly" means it, plus our soldiers already in the circle, at least doubles both the believed defence
and the enemy actually in the circle. This applies to free squads, reserves, squads marching to an operation (before
its final phase) and garrisons whose own flag is quiet. The squad gives the chance up when the flag is ours, when it
comes under heavy fire, when the flag turns out to be held, or after 75 s, then resumes its task. Armour not in an
assault does the same with an empty flag within 150 m, or an empty neutral flag within 500 m, when no enemy
anti-tank team has been seen near it. A direct capture with no infantry to spare goes with an armoured vehicle.

**Armour and air in the fight**: every assault takes armour. Idle armour on a quiet front (no own flag threatened by
four or more) does not sit behind its own flags: every other vehicle, or all of them in a stalemate, takes a
support-by-fire position 110–190 m from the enemy's nearest front flag. Idle strike jets and attack helicopters
(parked or loitering for 30 s) self-task close air support every 20 s, on enemy vehicles or on groups of three or
more infantry away from our own troops.

**Routine work without operations**: threatened flags draw the nearest uncommitted squads as garrison; free squads
take nearby objectives on their own initiative; quiet front flags get small garrisons, scaled by how near the enemy
is; surplus squads wait in reserve, available to operations.

**Frontline**: a 100 m grid over the island, rebuilt every 1.5 s from each side's presence (HQs, flags, soldiers,
vehicles, observations) diffusing fast along roads, slowly through forest, never across water. Zones per side:
secure rear, contested front, rear-area breach and encircled pocket. A breach is answered with one local squad, or a
quick reaction force of up to three squads only when it is strong.

**Standard operations**: purpose × medium × method. Ten types: capture, siege, assault, flanking, surprise attack,
defence, pressure, weaken, blockade and rescue. A candidate must beat a bar that rises with every active operation;
the commander often decides to do nothing. Stages are driven by ground truth, each with a percentage:

1. **Planning**: is the force there?
2. **Assembling**: forces stage physically at a friendly facility 150–700 m from the target.
3. **Locating**: moving to the line of departure; recon confidence.
4. **Fight planning**: sub-positions and preparatory fires actually landed.
5. **Executing**, with a creeping barrage 60 m ahead of the lead squad and SOSRA breaching (barrage and smoke)
   through known minefields.
6. **Consolidating**, then **contemplating** an exploitation into a weak neighbour, or **finishing**.

Fallbacks: retreating (bounding withdrawal behind white smoke, centre-peel), extracting (green smoke), replanning
(the flank axis leads, or a stalled assault becomes a blockade). Strongly held objectives with nothing urgent may
**stand by** for darkness and become a surprise attack. Players join an operation by standing in its assembly area or
closing on its force.

**Vehicles by need**: armour only against a real defence or enemy armour; transport only for long marches; air
defence after enemy aircraft were seen; a supply truck for big operations.

**Special operations** (special forces only): POW rescue, capture, siege, assassination (only a battalion
commander or a notorious killer), destruction of high-value assets (TELs, radars, rocket artillery, SAMs,
howitzers), raids, vehicle theft and advanced ambush. They launch only for worthwhile reasons (importance ≥ 0.75), at
most one per side every 150 s with a 2-minute rest after each. Eleven stages: planning, assembling, research,
locating (helicopter insertion when far), requesting intel (a sniper or scout takes an overwatch post on the target),
on-site go / no-go, in-depth planning (most concealed entry), identifying the target, executing, breaking contact,
exfiltration. Fallbacks: go to ground, retreat, extract under green smoke, or go loud with a red-smoke air strike.

**No operation stalls.** Special operations have a time budget for every stage and must keep closing on their goal
(the infiltration point, the observation point, the target, home). A stalled stage moves on: the team goes with
whoever has gathered, acts on the intel it has, walks when its helicopter has not come within two minutes, goes loud
when the stalk stalls, and breaks off a failed execution. A team stuck on the way home tries other ways, then asks to be fetched.
Each operation ends within 15 minutes, waits at most 30 seconds for darkness, and takes a second, closer look
(140 m) before calling a target lost. Targets inside the enemy's walled base (until its siege), well guarded ones, or
those more than 1.1 km away (3.5 km with a helicopter) are not picked. These raids still nearly always fail.
Standard operations wait at most 150 s for their time window. A logistic run that has not got
closer to its destination for 150 s hands its job back: a resupply ticket goes to another truck, a supply run turns
for home.

**Logistic operations**: flag supply delivery, critical squad resupply, POW extraction and relocation, MEDEVAC and
medical relocation. They run as routine duty while the route is safe, and escalate to an operational mission (theatre
slot, armoured escort, air cover, smoke) on a dangerous corridor or after an ambush.

**Battalions**: squads that share space, intent and combined-arms synergy, and trust each other, coalesce into a
battalion (up to eight per side, 20–35 troops each), commanded by the senior surviving squad leader, with a doctrine read from its live
composition (motor rifle, heavy armour, mechanised recon, air assault, artillery / air defence, tactical air,
logistics / engineers, special operations). Cut-off squads splinter; weak battalions merge or dissolve.

**Checkpoints**: terrain-adaptive outposts built by engineers, with one of eleven functions (medical tent, POW camp,
supply, overwatch and more), an organic outline found by probing the ground, and a catalogue of 31 assets. They can
be destroyed, looted for ammunition and intelligence, then repurposed or demolished.

**Grand strategy and the 25 war tactics**: every 60 s each side picks a grand strategy (Maneuver, Attrition, Fabian,
BSIA, Inkspot, Countermeasure, Guerrilla) that steers what it attacks, with how much, how deep, and when it defends.
The game recognises, per side, which of 25
classic tactics its behaviour amounts to: bounding overwatch, marching fire, centre peel, recon by fire, tank desant,
shoot and scoot, trench raiding, SOSRA breaching, creeping barrage, envelopment / pincer / swarming, oblique order,
inverted wedge, defeat in detail, skirmishing, defence in depth, air interdiction and others. The first three are drills the
squad commits to; several of the others seldom or never pass a check of what the men really do (`ai-architecture.md`).

**Naval planning** (src/ai/naval-planner.ts): every 6 s the commander weighs what the respawnable craft and the
amphibious ship could do. Each option goes through the same Q1–Q5 gate as a land operation, best first, and Q6 moves
on when one fails. The chosen option and its trace go into the journal. The options follow USMC amphibious doctrine
(TBS B2V1000, Amphibious Operations I & II):

- **Amphibious assault** (Way 1, with the amphibious ship) or **shore-to-shore landing** (Way 2, the landing craft on
  their own). The target is a coastal objective at the enemy's weakest point: value over the strength holding it,
  less the enemy coastal guns covering the beach and the hazard of a beach so flat that the craft ground far out.
- **Raid**: a swift incursion by RHIB with a planned withdrawal. The party is taken off by sea after about 6 minutes,
  or stays if it took the objective and the objective is quiet.
- **Demonstration**: while the amphibious group is at sea, a boat shells another stretch of the enemy's coast to
  draw his reserves.
- **Withdrawal by sea**: a worn-down squad cut off by the shore is taken off.
- Supporting tasks: **land-attack** and **anti-ship strikes**, **naval gunfire support**, **search and rescue**,
  **resupply by sea**, **helicopter transfers** from a boat, **boat landings**, and **ship boarding** by rope.

An assault runs through the PERMA phases, each reported in the journal and on the naval radio net:

- **Planning**: the initiating directive names the objective, the commander of the amphibious task force (CATF, the
  ship) and the landing force (CLF).
- **Embarkation**: combat loading at the slips.
- **Rehearsal**: roll calls and a comms check.
- **Movement**: by way of the rendezvous.
- **Action**: the craft are launched.
- **Termination**: the objective is taken or the operation ends, and the forces are released.

### 8.8 Radio

Calls are worded by who makes them: a steady, terse, chatty or anxious temperament, how stressed the speaker is
(suppression, morale, wounds) and how much the call matters, with distances and directions spoken. A duplicate call
inside its cool-down is dropped, each channel has a small burst budget, and urgent calls always go out. The diegetic
nets also carry typed squelch packets (MAYDAY, RECON, SEAD, MEDEVAC, SMOKE_MARK, RESUPPLY, ESCORT, CSAR) and
battlefield signals: white / green / red smoke, leader hand signals, tracers on one round in five, vehicle lamps.

### 8.9 Learning during the match (Micro-MLP)

Every bot carries a small neural network (14 inputs, plus 9 physical ones from the ballistics and destruction
systems, 8 hidden units, 6 heads: assault, cover, manoeuvre, firepower, support, withdraw) that learns during the
match from what happens to him: kills, wounds, death, flags taken or lost, drags, CPR, prisoners, panic. It
re-weighs his action utilities by 0.5–1.5 × inside the decision gate.

- Lessons flow into a living **faction doctrine** per role (respawns inherit it) and to squadmates within 25 m.
- Delayed results feed back from mines, mortar volleys and checkpoints.
- A danger / opportunity route memory and an estimate of the opponent's style (only from what a side saw) feed a
  commander network that scales operation categories by 0.75–1.25 × and learns from how operations end.
- Everything resets at the start of each match; `?nolearn` turns it off.


### 8.10 What a weapon can do: destructive capability

Before anyone spends ammunition, leaves cover or calls for ordnance, they ask what their weapons can do to the target
from where they stand (`src/ai/capability.ts`, inside the Q1 / Q5 gate):

- **Penetration against armour**: ρ = the weapon's penetration at that range ÷ the armour of the face it sees
  (front, side or rear; composite, ERA and materials counted).
  - **Below 0.65**: ineffective. A rifleman facing a PiM1A2 or M-90M does not fire. He designates it instead (an intel
    report and a close-air-support call), throws white smoke if it is coming at him, breaks contact if it is within 90
    m, or otherwise lies low as an ambush. Vehicle gunners whose guns cannot hurt a hull pick another target.
  - **0.65 to 1.05**: module hunting. The shooter aims at running gear from the side, the engine deck from behind, or
    the optics from the front, and AT gunners wait for a flank shot.
  - **1.05 or more**: decisive. The shot is taken.
- **Walls**: a round that beats a wall goes through it, so soldiers suppress through fences, tents and thin sheds.
  A defended brick or concrete building is entered through a hole of the squad's own making. A supporting IFV or
  tank cannon fires on the wall facing the squad if one is in range with a line to it; otherwise the breacher,
  sapper or engineer plants a charge, steps back and fires it. Either way the hole becomes a doorway in navigation.
- **Ordnance in proportion**: a battery weighs its warhead and how rare it is against what is known to be at the
  target. A howitzer round is worth a lone scout; a heavy MLRS needs a group; a TBM or Hurricane missile needs massed
  armour, a battery, a radar or a fortified checkpoint. Disproportionate missions are declined and left to lighter
  assets.

### 8.11 Scale: 250 vs 250 (sized for 500 v 500)

- Each side has up to 8 active battalions (16 in all) of 20–35 troops, and two 25-strong PMC contracts (3.4).
- The AI's per-soldier arrays are allocated for **2,048 slots** once (the wounds of 8.25 for 1,000): with ships'
  companies, reserves and hospital staff there are 1,147 soldiers. The ObservationBoard holds 384 records per side,
  the stimulus ring 1,024 events per side, the social system 900 corpses, and the settled debris pieces 1,000 on LOW,
  2,000 on MED and 4,500 on HIGH.
- Every combat soldier runs the same decision gate and Micro-MLP, wherever the camera is. Perception runs at 5 Hz and
  tactics at 6 Hz, for calm soldiers far from you a half or a quarter of that (8.1).
- The motor layer runs on a cadence set by what each soldier is doing:

  | Rate | Who |
  |---|---|
  | Every frame | Pilots below 25 m |
  | 30 Hz | Soldiers firing; engaged gunners; drivers manoeuvring |
  | 20 Hz | Soldiers aiming or moving; idle gunners; drivers on open road |
  | 15 Hz | Idle soldiers; parked drivers |

- Passengers sealed inside a hull do not look out.
- Line-of-sight rays have a per-frame budget, which halves while the AI step is over 1.75 ms.
- Terrain occlusion is checked by sampling the heightmap, so the physics ray only tests props and buildings.
- Paths are cached for 4 s.
- Traffic, collision and avoidance checks use per-side spatial grids.

### 8.12 Radio screen

The radio is a compact monospace bezel at the top left, never wider than 28 % of the screen. Collapsed, it shows one
line: the newest call on the selected channel, a severity dot and the ORDERS key. Tap ▾ to expand it.

**Channels.** Nine normal channels (REC, ENG, INF, SPF, HQ, LOG, AIR, VEH, NAV) and five special ones (SQUAD, COM,
OPS, FLAG, CREW). NAV still reads UNAVAILABLE — SUPERSEDED although the ships are in the game; naval calls go out on
other channels. Each pill shows unread calls by severity (ROUTINE, TACTICAL, URGENT, MAYDAY). Tap a line to ping its
grid on the minimap. Each side's traffic is a 512-slot ring of typed arrays; text is put together only for the lines
on screen.

**Infantry orders.** Six orders, each with a QUICK mode and a DETAILED form (tap a field to cycle it, then SEND):

| Order | Modes |
|---|---|
| BACKUP | QUICK, DETAILED |
| SUPPLY | GROUND, AIR |
| EXTRACTION | QUICK, DETAILED; your squad votes, and 60 % must agree |
| MEDICAL | SELF, ALL, OTHER, DETAILED |
| AIR SUPPORT | QUICK, DETAILED |
| ARTILLERY | QUICK, DETAILED (a creeping barrage adds two lifts 60 m and 120 m further, 10 s apart) |

An accepted order shows a banner under the radio with the unit's callsign and ETA. The unit then reports on COM:
position and ETA, delays, a hand-off when it is knocked out, its arrival and completion. Artillery reports readiness
and splash, and asks for updated target intel. On COM, each live order has sub-orders: CANCEL, REQUEST INFO,
ADDITIONS (choose INF, ARM or AIR on the wheel), more medics, URGENCY and UPDATE TARGET.

**Vehicle orders** (when you are in a vehicle): REQUEST REPAIR, REQUEST TOWING (only a hull rated for your weight
is sent), AVAILABLE FOR COMMISSIONS, OPEN FOR SQUADS and RUNWAY REQUEST. While you are available, bots offer you
PLAYER COMMISSIONS (lifts, supply runs, fire support): ACCEPT or DECLINE under the radio.

**Crew.** In a crewed vehicle the CREW channel calls contacts by clock direction and range ("Enemy infantry,
2 o'clock, 340 metres"). When you hit a module the crew calls it, and when your own vehicle is hit they say which
part is out.

**Comm nodes.** A side's comm nodes are its radar trucks and its COMMUNICATION checkpoints. As they are destroyed:
- grids coarsen from 100 m to 300 m, then to 1 km;
- calls arrive up to 8 s late.

**Clean Feed.** The ◐ button (or U) hides the whole HUD, the radio and the on-screen buttons; the controls still work.

### 8.13 Names and the 34 ↔ 34 roster

`src/data/naming-registry.ts` holds every vehicle's display name, HUD label and radio callsign, and every weapon's
name, separately from the simulation ids, armour and ballistics.

- **Editing names.** Edit the registry to rename anything. Nothing else needs to change.
- **The parity table.** It pairs the 34 Pampalona vehicles with their 34 Torsa counterparts (section 5.2 lists them).
  Rows pair by role, not by internal class.
- **Real and game names.** Torsa's vehicles and every infantry weapon carry invented names. The old ones still stand
  in the code (ids such as `mbt`, `linza`, `ak47`), in its comments and in the history part of `ai-architecture.md`:

  | Game name | Was | Game name | Was |
  |---|---|---|---|
  | M-90M | T-90 | TORA-2M | IMR-2 |
  | M-80BVM | T-80U | Latizka-S | ZSA-T Linza |
  | Pazurganet-2 | Kurganets-25 | BD-30 Kaskov | BM-30 Smerch |
  | TCM-2 | BMP-2 | TAS-S | MSTA-S |
  | CAV-90 | BTR-90 | TAK-50 | KA-50 |
  | ZMB-2 | BRDM-2 | Mali 2 | Mi-2 utility |
  | UGAL-469 | UAZ-469 | Mali 26 | Mi-26 |
  | Takolav 4450 | Kamaz | Mali-8 | Mi-17 transport |
  | Takoma 5580 | AT-CST | Mali 24 | Mi-24 gunship |
  | Takolav 5570 | CST | Mali 17 | Mi-8 recon / SOF |
  | Takoma 7800A | OST | Tan-25 | Su-25 |
  | Pananta-R | GAZ Tigr | Tan-27 | Su-30 |
  | 2S96T | 96L6E | MAG 31 | MiG-31 |
  | Alexander MS | Iskander-M | TAN 35 | Su-27 |
  | BSA-44U Tukana | ZSU-23-4 Shilka | YUGA 130 | Yak-130 |
  | Mangari-M1 | Pantsir S1 | Ki 212 | Il-212 |
  | BD-21 Kalora | BM-21 Grad | SM4E1 | carbine |
  | Suraga M1 | Uragan M1 | PAM M3A1 | launcher |
  | TK-12, TK-47 | AK-12, AK-47 | RATL-7V2 | RPG-7 |
  | STVS | SVD | ASKAI 18.5 | Saiga-12 |

### 8.14 Factions, maps and entitlements

`src/core/manifests.ts` describes the content each match loads:
- **FactionManifest**: name, colours, doctrine weights, vehicle roster, role loadouts, PMC contracts, SF teams,
  callsigns, kit and building style, and the entitlement that unlocks it.
- **TeamSlot**: up to four teams, each bound to a faction.
- **MapManifest** and **BaseComplexManifest**: base zones PT1–PT4, spawn lanes, hangar slots, repair bays and dock
  berths. The base complex is a schema only: bases are still built from the map.

`WorldBundle.dispose()` frees every GPU geometry, material and texture, the physics world, voxels, smoke and debris
when the match ends. Restarting clears the replay, radio rings and intel in place.

Entitlements (`src/core/entitlements.ts`) are still stubs: FREE_BASE is always owned; CLOSED_TESTER, PACK_MAIANDROS,
PACK_VIERRIS and the three PACK_MM3 slots are not. Locked factions and maps show greyed out in the menu. The naming
registry gives each vehicle its optic (NONE, NVG_ONLY or NVG_THERMAL), its sensor veil radius and panes, and its
tow weight class in tonnes. `?ent=nameframe` previews the nameframe on your radio cards.

### 8.15 Soldier model and the ragdoll contract

There are 13 roles in 25 profiles, plus the PMC kits, all still drawn in 4 instanced draw calls. Each soldier carries
a goggle tier as instance bits: NONE, MONO_1 (scouts, snipers, leaders), BINO_2 (SF medics, contractors), QUAD_4 (SF
leaders and operators) or FUSION_COTI (SF recon and snipers). The shader shows only the matching NVG tubes and the
company kit pieces.

**M2 silhouettes.** Each role reads at a glance:
- the sniper wears a ghillie;
- the medic carries a red-cross pack;
- engineers and sappers wear breaching and demolition packs;
- the mechanic wears a tool harness;
- the breacher wears a heavy carrier, with a breaching charge, red det cord and a shotgun scabbard;
- squad leaders carry a radio pack with a whip antenna, a map case and a rank tab;
- crew, pilots, SF and contractors each have their own kit.

Uniform colours come from each faction's `FactionManifest.uniformPaletteBits`. Goggles sit on the helmet mount and
flip down when worn. A helmet camera on the side rail is fitted to any soldier with a goggle mount.

`src/entities/soldier-skeleton.ts` is the contract the active ragdoll (8.17) drives. It defines:
- 19 canonical joints and 16 ragdoll bodies, mapped onto the render bones;
- the WEAPON_GRIP_R / L and HELMET_CAM_MOUNT sockets;
- 1,000-slot typed arrays: `ragdollBoneQuats`, `ragdollImpulseVec`, `recoilKickState` and `semanticPoseFlags`. The
  game writes pose flags every frame and records kill impulses and recoil kicks.

### 8.16 Replay

Every match is recorded at 5 Hz as binary deltas: positions are quantised, only what changed is written, and a full
checkpoint is stored every 60 s. A 45-minute match takes about 17–25 MB, and recording costs about 0.14 ms every
0.2 s.

Highlights are marked automatically: PMC compromised, ammo-rack cook-off, MAYDAY, flag captured, and your kills.

**REPLAY** (pause menu) or **WATCH REPLAY** (end screen) opens the theater:
- play / pause, 0.25× to 8× speed, a scrub bar with coloured highlight markers, and ◀◆ / ◆▶ to jump between
  highlights;
- the damped free camera;
- **HELMET**, which rides the HELMET_CAM_MOUNT socket of the soldier nearest the centre of the view;
- ◐ Clean Feed.

Keys: P play, [ and ] highlights, H helmet, U Clean Feed, Esc exit. EXIT puts the live match back exactly as it was.


### 8.17 Active ragdoll, recoil and physical actions (M2)

`src/physics/active-ragdoll.ts` drives the 16 ragdoll bodies with PD servos. Each body's offset follows
τ = Kp(θt − θ) − Kd·θ̇ at fixed 1/60 s substeps (at most 4 per frame). The offsets ride on top of the animated pose:
- feet are placed on slopes, the pelvis drops to match, and the centre of mass counter-leans;
- a bullet or blast puts an impulse into the struck limb (its parent and children feel part of it) and relaxes that
  limb's Kp for 0.7 s;
- a dead soldier goes fully limp (Kp 0); an unconscious one, or one playing dead, is nearly limp.

Level of detail: soldiers within 90 m of the camera are fully articulated. So is anyone hit in the last 3 s, anyone
being treated, dragged or given CPR, and the player's squad. Everyone else runs a 4-body proxy. Soldiers at rest sleep.

Physical actions are posed on the rig:
- BUDDY_DRAG: a crouched drag by the vest handle;
- FAST_ROPE: hands wrapped on the rope;
- CPR: kneeling compressions, 8 s of work within the 12 s window;
- POW: hands behind the head;
- PLAY_DEAD: face down, Kp 0 while alive.

**Recoil** (`src/weapons/recoil-solver.ts`) works from each weapon's bullet mass, muzzle velocity and weight:
- 70 % of the impulse goes into the shoulder and spine chain of the ragdoll;
- 30 % goes to the wrist, as muzzle climb and dispersion bloom;
- stance braces it, and arm wounds add sway;
- both shares spring back within about a second.

### 8.18 Anatomy and two-tier medicine (M2)

Replaced by the organic anatomy of 8.25; how soldiers and medics treat wounds is in 8.3. What is left of this first
version is the zone resolver in `src/systems/anatomy.ts` (brain, thorax, abdomen, limbs), kept for older code.

### 8.19 Sensor veil and infantry optics (M2)

**Vehicles** (`src/render/diegetic-sensors.ts`). The optics are augmented-reality screens around the vehicle,
hard-cornered, each with a crisp frame and a soft glow on its edges. What is seen through a pane is that optic's
picture; outside the panes is the normal view. The hull in front of a pane stays visible.

The veil comes up when you take a seat in a vehicle with optics. VISION (N) cycles the picture ON → THERMAL → NIGHT
VISION (NVG-only optics: ON ↔ NIGHT VISION); a long press (M) turns the veil off and back on. The choice carries to the
next vehicle. The camera never changes for the veil, and the panes never move or resize with the camera: each one is
fixed to the vehicle and sized from the vehicle alone.

- Ground vehicles: the common ring (after the sketch). Up to five flat, hard-cornered panes on a ring with about
  4.5 m of clear air between the hull and the front pane (more at the sides), symmetric: front, front-left / front-right (±49°) and
  rear-left / rear-right (±115°); the rear stays open. Every pane's bottom sits on one line just above the ground and
  each leans back ~10° toward the hull. The front pane is the DRIVER's (the predicted track). The GUNNER has a big
  pane of their own (about 2.5 × the driver's width, the gun sight) on the main gun's barrel line, square to the
  barrel, out at the ring's distance: it follows the barrel in bearing and elevation (rising and leaning back as the
  gun elevates; lifted clear of the ground when the barrel is low), while the ring stays fixed to the hull. Where it
  overlaps a ring pane on screen, the two merge into one pane with a single outline (no frame lines inside the
  overlap); the gunner's picture is the one shown there. The AA's gunner pane leans a little further
  back (the sky).
- The back of a pane is invisible: as the camera goes round beyond a pane's outer face, that pane fades out (frame,
  glow and picture), and it comes back as the camera returns inside the ring.
- Aircraft: the HUD stands well ahead of and above the nose (on the chase camera's resting line to the boresight),
  fixed to the airframe in yaw and pitch; SIDE CAMs (large, about as tall as the HUD on screen) ~4.5 m off the airframe beside the nose; BOTTOM / BOMB CAMs (the recon sensor
  ball) below the airframe, tilted up. BOTTOM and BOMB are thermal where the optics can do it. The HUD symbology is
  small in the chase view (sized to the HUD on screen).
- AIM in a jet (right mouse / the AIM button) is a gentle zoom onto the HUD, still the chase view: the camera turns
  to the HUD and narrows until it fills ~40 % of the screen height (from ~20 %), so what lies ahead reads better.
- No pane clips into the ground: ring panes stand 0.3 m above the highest ground under their bottom edge, aircraft
  panes 0.35 m; a camera pane under a low aircraft folds away instead.
- The picture never covers the vehicle: on the post tiers a depth test keeps the hull in front of a pane normal; on
  the LOW tier each pane's CSS picture has the hull's screen outline cut out of it.

Each type has its own set:

| Type | Panes |
|---|---|
| Main battle tank, IFV | the full ring: front (DRIVER) and four optics, plus the GUNNER's pane |
| APC | front (DRIVER), front-right, left and rear-right optics, plus the GUNNER's pane |
| Recon / light tank | front (DRIVER), front-right and left optics, plus the GUNNER's pane |
| Artillery | front (DRIVER), the left optic and the GUNNER's pane |
| Trucks and cars with optics | the front pane |
| Anti-aircraft | the full ring and a GUNNER's pane leaning back to the sky, with the red LOCK ZONE ring |
| Attack helicopter | HUD (red cross, ladder, pod rings red while reloading) and a thermal BOTTOM CAM |
| Recon helicopter | HUD and a large thermal sensor ball |
| Transport helicopter | HUD |
| Fighter | HUD (LOCK ZONE, ladder, four missile rings, tracked jets with a LEAD square) and a SIDE CAM each side |
| Multirole / strike jet | HUD, SIDE CAMs and the BOMB CAM (the bomb lead: an ellipse with a cross) |
| Attack jet | HUD and the BOMB CAM |
| Transport plane | HUD and SIDE CAMs |

Every pane works: enemies seen through a pane get light corner brackets and are SPOTTED for the team (the minimap).
Only targets in the optics' line of sight are bracketed: nothing static (walls, buildings, terrain) may stand in
between, checked with throttled rays (each target every 0.35 s, at most 10 new rays a frame). Brackets are capped
(12 vehicles, 10 soldiers); a jet brackets aircraft in its HUD and SIDE CAMs and ground vehicles only in its BOMB CAM,
and never soldiers.

LOCK ZONE (jets and AA, `src/weapons/lock-on.ts`). Whenever the seat carries an air-to-air missile, an enemy aircraft
inside the ~29° frontal cone and in lock range makes the zone appear: a dashed red ring the size of the cone that
shrinks onto the target over 2.2 s with LOCKING under it. Closed, it turns solid with a red box (LOCKED, a tone) and
the missile can be fired; before that, firing reports NO LOCK. The held target stays locked while it stays in the cone.

The symbology, the lock ring included, is drawn only inside the panes and carries no text except LOCKING (under a
target being locked) and MSL
(a red box on an incoming missile, with an arrow along its path). Only an inbound missile flashes the red warning
triangle, in the top corner of the pane facing it: the HUD for a shot from the front ±35°, else the SIDE CAM on its
side (the HUD when there is none). Vehicles without optics have no panes.

Every pane is its own optic on the hull (`src/entities/vehicle-damage.ts`, `src/shaders/pane-damage.js`): the
DRIVER's periscope, the GUNNER's sight (the OPTICS / RADAR module), the four vision blocks; on aircraft the HUD
camera, the SIDE CAMs and the sensor under the nose. Any hit within ~0.5 m of an optic (rifle fire included) and
blast damage can crack it. A damaged optic (under 75 %) shows one of four looks, worse as it gets worse: cracked
glass, an aggressive stutter (dropped frames, torn bands), compression artifacts, or dead black columns and ink
blots like a smashed screen. A destroyed optic leaves its pane in place: black, with a white glow on its edges and
NO SIGNAL; it spots nothing. Losing power makes every pane stutter. Mechanics replace optics like modules.

**Infantry** (`src/render/infantry-optics.ts`):
- N (or the VISION button on touch: NVG / NVG ON) flips the goggles down: 1, 2 or 4 tube circles for MONO / BINO /
  QUAD. A FUSION_COTI fuses NVG and thermal into one picture: the thermal image is blended into the phosphor, warm
  bodies and engines glow amber-white through it (also in shade or foliage) and hot outlines are traced. Every default kit carries a single-tube NVG (saved loadouts without a
  vision item get one once). On the LOW tier (no post chain, most phones) the picture is a CSS filter with a tube
  mask, under the HUD and the touch controls; its gain follows the darkness.
- J (a long press on VISION) switches to the helmet camera: full-screen NVG (thermal on a COTI), canted for point-shooting, with the weapon's
  IR aiming laser.
- Replay's HELMET view shows the same feed.
- Bots put their goggles down at night.

### 8.20 Respawn staging and reinforcement waves (M2)

`src/systems/respawn-staging.ts`: bot infantry respawning at their HQ no longer appear one by one. Each side forms a
wave in the transport hangar's staging bay: files of four facing the doors, held at least 6 s for the loadout check.

A wave launches at 8 men (at most 24), or 22 s after its first man arrived. Its drop zone (DZ) is the objective most
of its squads are heading for, otherwise the side's front-line flag. Depending on the DZ:
- **within 650 m of the base:** the wave walks out;
- **farther, and open:** a mass paratroop wave. The faction's transport (Ki 212 / PAN-27J) crosses the DZ at 300 m and
  the stick jumps one man every 0.3 s.
- **under an enemy SAM (800 m) or SPAAG (550 m) umbrella:** the base helicopter (Mali 24 / PHUT-60) runs in low,
  hovers at 25 m and the men fast-rope down.

Men aboard a transport are off the map: not casualties, no kill events. HQ announces each wave on the HQ channel.
Players, crews and pilots respawn as before.

### 8.21 Conversations (M2)

`src/ai/conversation.ts` writes short call-and-answer exchanges into the radio rings. Every exchange comes from a
real event:
- a squadmate hit: the nearest mate calls it (his battle buddy first, in a personal voice) and the wounded man answers
  that he is still in it, or calls for a medic;
- reloading under suppression ("cover me" / "covering");
- a breaching charge set;
- SAVIOR: the man dragged out, revived or saved thanks the one who did it;
- LIFE_DEBT, once that gratitude makes them sworn;
- VENGEANCE for a buddy seen killed;
- a squad leader calling to dig in on a flag just taken.

Lines go on CREW (same vehicle), SPF (special forces), FLAG, SQUAD or INF.

Rules that keep it from cluttering the radio:
- only your side is heard, and only your squad or soldiers within 350 m of you (of the camera while you are dead);
- one line per soldier per 18 s, and per squad per 6 s;
- at most one pending answer per soldier;
- a side-wide budget of 3 lines, one more every 4 s, which only the bond lines may overdraw.

### 8.22 Whole-body active ragdolls for the badly hurt (injury tier)

Healthy soldiers are animated (procedural gait, §8.23, with the M2 flinch springs of §8.17 on top). A soldier near
the camera who is hurt badly enough becomes a whole physical body instead: 14 rigid bodies (pelvis, torso, head,
arms, forearms, thighs, shins, feet, and the weapon), joined by limited joints and moved only by joint muscles. The
AI still decides where he goes and where he aims; the body has to get him there on its own, wounded legs.

Files:
- `src/physics/xpbd-rig.ts`: the rigid-body solver (XPBD joints, joint limits, foot and ground contacts, wall
  push-out with no bounce, 6 substeps per frame);
- `src/physics/biped.ts`: the controller (the "muscles" and the balance);
- `src/physics/biped-tier.ts`: which soldiers get a body, how it takes over from the animation and hands back, and
  how the body and the soldier's capsule stay together.

**What the muscles do.**
- He balances like a pendulum on his feet. When his centre of mass would carry him past his feet he takes a step,
  and the step goes where it will catch him (capture-point stepping when walking, Raibert foot placement when
  running).
- The stance leg holds his weight and his height through the joints it actually has (a virtual force through the
  leg, plus a push along it). Running is a bounce: each contact throws him into the next flight.
- The swing foot follows a servo path: it lifts, clears the ground and reaches for its target. It steps up stairs
  and kerbs and down slopes.
- The arms are muscle-driven too. Shoulders, elbows and wrists carry the rifle to the aim, at low ready or at port
  arms when sprinting. During a reload the support hand goes to the magazine. Recoil kicks the real gun body
  against the hands.
- A hit is an impulse on the body part it struck; a blast hits every part. A hard enough hit knocks him over. He
  falls with his hands out, lies there a moment and then gets up by himself.
- A hit also wounds the muscles where it lands (`Biped.wound`); nothing is scripted, the body reacts through its own
  muscles:
  - leg: that leg's hip, knee and ankle muscles lose 45–85 % of their strength, and the leg carries only what it
    still can. Walking, the knee gives and he limps; running, he usually goes down;
  - arm: the arm's muscles weaken and the rifle sags off the aim;
  - chest or belly: a shock dips every muscle for about a second, and he staggers;
  - head (the helmet held): a stun holds every muscle near slack for 0.3–0.7 s, and he crumples;
  - pelvis: both legs weaken, with a shock.
  Limb weakness heals over about 4 s, shock over about 1 s. A wound also takes his balance (the stabiliser below
  lets go), so what holds him up is his own legs. A wounded soldier who goes down
  collapses slack and stays down until he is revived, and then gets up the same way. A killed soldier goes limp,
  drops his weapon and lies as a corpse for 10 s.

**Help the body gets** (these are not muscle forces, and they are kept small):
- *Yaw assist* (`assistYaw`, at most 500 N·m): when his planted feet cannot twist him to face his aim, a bounded
  external yaw torque supplies the rest. Only while a foot is down.
- *Residual root stabiliser* (`rH`, `rV`, `rT`): a bounded force and torque on the pelvis. It pulls him toward his
  path (at most about half his weight sideways), toward his hip height, and toward upright pitch and roll. It works
  only on the ground. It fades out after 0.25 s in the air, and a hit weakens it (balance recovers over about a
  second), so knockdowns stay real.
- *Get-up assist*: while getting up, a bounded lift and righting torque (up to 1.4 × body weight) raises his pelvis
  over 1.4 s. It scales with muscle tone, so the wounded and the dead get none.
- *Bore pull* (`BORE_PULL` in `combat.js`): bullets leave the real muzzle, and the shot direction is pulled at most
  0.035 rad toward where the AI aims. The arms still shake.

**Which soldiers get a body.** Only the badly hurt, within 55 m of the camera (released beyond 65 m):
- a leg wound (6+ damage): the knee gives, he stumbles or goes down;
- a head hit the helmet held (stunned), a pelvis wound (10+), a heavy trunk hit (30+), a blast (12+);
- any wound that leaves him under 30 health, and any downed casualty;
- a death: the body goes slack and falls as it was struck, a corpse for 10 s (up to 16 at once; beyond that the
  renderer's light Verlet ragdoll).
Arm hits and grazes stay animated: the M2 flinch springs answer those.
- The body is seeded from the bones the renderer drew him with on the previous frame (feet and an undrawn rifle ride
  on their parents), moving at his capsule's velocity, so the hand-over does not pop. If he was not drawn lately it
  falls back to a standing pose at his capsule.
- He is released once his wounds have settled: every limb's weakness under 0.15, no shock or stun, his balance back
  and on his feet for 1.2 s. Wound weakness heals over about 4 s. The renderer then blends his last body pose into
  the animation over 0.35 s (per bone: slerp and lerp), and the gait re-plants his feet. A lasting wound shows from
  then on as the gait's limp (§8.23).
- A downed casualty keeps his body (muscle tone 0.25: he lies slack) until he is dragged, treated or dies. Once he
  has lain still for 45 frames his body sleeps at no cost until something strikes it or he is revived.
- Cap: 24 live bodies on high quality, 14 on medium and 8 on low, plus 16 corpses. A cost budget (3, 2 and 1.5 ms
  per frame) lowers the cap when the frame is too expensive; the farthest one on his feet then goes back to
  animation.
- Level of detail: within 25 m a body takes 6 physics substeps per frame, beyond it 4.
- Some poses stay animated, because the body does not model them: riding a vehicle, prone (unless downed),
  parachuting and fast-roping, ladders, climbing, prisoners, the player, and scripted actions (dragging, CPR,
  digging, building, repairing, being seated, surrendering, playing dead).

**The body and the capsule.** The AI still moves a capsule.
- On his feet, the capsule leads. The body follows the capsule's measured velocity, so it stops when the capsule is
  blocked or slowed. The capsule is held within 0.45 m of the body.
- A whole body runs at most 6.5 m/s, a loaded soldier's sprint. Above that the running gait loses its margin. A
  faster command is held to 6.5 m/s and the capsule waits on its leash, so soldiers near the camera sprint about
  10 % slower than animated ones.
- If body and capsule stay more than 1.6 m apart for 0.75 s (or ever get 4 m apart), the body is re-placed on the
  capsule at the capsule's speed. The delay lets a body braking from a sprint overshoot a capsule that stopped.
- The stabiliser's reference path is not the capsule. It runs from the body at the commanded velocity, as in the
  lab, because the capsule leads by up to the leash and the stabiliser would drag him toward it.
- While he is knocked down or getting up, the body leads and the capsule waits where he lies.

**Testing.**
- `node tools/ragdoll-lab.mjs [scenario]`: 40+ scenarios, each pass/fail. They cover standing, walking, running and
  sprinting (including diagonal sprints, sharp cuts, stops and a wandering heading), strafing, backing up, turning,
  shoves, crouching, slopes, stairs, kerbs, ledges, walls, frame hitches, weapon swaps, reloading on the run,
  knockdowns, being wounded and revived, and death.
- `ragdoll-tune.mjs` tunes the parameters against randomised runs (shoves, yaw jitter, and rifle, launcher or empty
  hands) and against how human the gait looks (`ragdoll-look.mjs`): head and arm wobble relative to the chest, torso
  pitch swing, hip height, foot lift and how much of his weight the stabiliser carries. Muscle stiffness is tuned by
  group (neck, waist, arms, grip, legs, ankles, damping), so joints hold firm instead of flopping. Against the
  previous tuning: head wobble 2.0–6.0 → 0.7–2.1 rad/s and torso pitch swing 19–38° → 8–15° from walk to sprint;
  the hips ride at 0.83–0.87 m (sprint 0.71 m) instead of sinking to 0.60 m; the stabiliser's share of his weight is
  31–50 % (was 39–66 %).
- `npm test` runs `biped-tests.mjs`: core scenarios, zone hits (head drops him, a leg hit at a run drops him or
  makes him stumble hard, every hit ends with him back on his feet) and a robustness floor.
- `ragdoll-film.mjs` draws a run as a strip of skeletons.
- `MM1_TIER=1 node tools/mm1-report.mjs` benches a 500-soldier battle with the camera riding with a soldier in
  contact.

**Cost.** The solver keeps each body's world inverse inertia once per substep and passes hot-path vectors through
scratch arrays (no boxed numbers, no garbage): 64 µs per body per frame at 6 substeps and 44 µs at 4, on the build
machine. Healthy soldiers cost nothing here; a handful of wounded and fresh corpses near the camera cost a few tenths
of a millisecond, and sleeping casualties and corpses cost nothing. In the 500-soldier battle (`MM1_TIER=1`, 120 s)
the tier averaged 0.015 ms per frame.

`node tools/injury-e2e.mjs` checks it in the real game (after `npx vite build`): a healthy bot has no body; a leg hit
gives him one seeded from his drawn pose; he is handed back once the wound settles; an arm graze stays animated; a
kill near the camera falls as a physical corpse.

**Robustness.**
- In the test sweep (every scenario × rifle, launcher and empty hands × 2 seeds, with light random shoves), 258 of
  258 runs stay on their feet. 27° climbs and descents pass every time.
- The weakest cases left are sprints above the 6.5 m/s cap (7.2 m/s, never commanded in game) and side knockdowns
  of far bodies at 4 substeps, which sometimes catch themselves instead of falling.
- In the 500-soldier battle with the camera riding along, no body fell on its own and there were no desync
  re-placements.

**Limits.**
- A wounded body runs at most 6.5 m/s (see above).
- Dragging, CPR and seats switch to animation, with a visible change of pose.

### 8.23 Procedural gait

Every healthy soldier on his feet walks on a procedural gait (`src/entities/gait.ts`, posed in
`soldier-rig.js`): no physics, no floating, the feet stay where they land.
- **Feet.** Each foot is planted on the ground (terrain, floors, stairs) and does not move until it lifts. A swing
  lands where the hip will be when it touches down, plus a lead from his velocity; step length is capped (0.5 m
  walking, 0.75 m running). Its path eases out and in and lifts 7–20 cm by speed. Behind the hip the heel rises and
  the foot rolls over its toe. Standing, a foot left more than 15 cm from its rest point steps back under him (so he
  shuffles round when he turns on the spot).
- **Cadence.** Walking: 1.5–2.6 steps a second per leg pair with speed, the foot on the ground 58–66 % of the
  cycle. Running (above 3.1 m/s, not crouched): 2.7–3.6, on the ground 27–36 % (a flight phase).
- **Legs.** Two-bone IK from the hip to the planted or swinging ankle, the knee pointing forward.
- **Pelvis and trunk.** The pelvis dips at each contact and rises over the stance leg, sways towards it, yaws with
  the stride (the torso counter-rotates) and drops when a foot is far away (it never over-stretches a leg). The
  trunk leans into speed, acceleration and turns.
- **Wounds.** A leg wound (the anatomy's wound bits) makes him limp: the bad leg's stance is shorter, its swing
  lower, the pelvis drops on it, and he leans away from it.
- **Tests.** `node tools/gait-lab.mjs [scenario]` measures stand, walk, jog, run, sprint, stop, strafe, back,
  turn in place, circle, crouch walk, stairs, slope and limp: planted-foot slide (at most 4.6 mm), leg stretch,
  steps and pelvis height. `npm test` runs `gait-tests.mjs` on them; `gait-film.mjs` draws a contact sheet.

### 8.24 Organic movement

- **Steering**: each soldier turns his heading toward the path at a human rate (slower sprinting) with a personal
  weave, instead of snapping onto each leg; paths are string-pulled to the furthest visible node and nodes already
  passed are skipped (no turning back for a missed corner).
- **Pace**: walking speed follows what he is doing — strolling when calm, stalking toward a noise, creeping in an
  ambush or flank, hurrying to regroup or resupply, running for cover — eased, with his own stride.
- **No stop-and-go**: arrival has hysteresis, a soldier at a formation slot that moves with the leader walks along at
  its pace, and a soldier keeps going while a new route is being planned.
- **Upper body**: breathing, glances (calm) or quick scanning (alert), slouch, shoulder roll, head tilt and weapon
  carry vary per soldier; gait cadence and foot clearance too, so no two walk alike. Posture changes (stand, crouch,
  kneel, prone, going down) cross-fade.
- **Stance**: soldiers crouch, kneel or go prone for a reason (contact, suppression, firing, cover); calm field duties
  and posts stand or kneel.

### 8.25 Organic anatomy: no hit points

There is no HP. `src/systems/anatomy.ts` keeps, per soldier (typed arrays, 1,000 slots), the bleeding of 17 body
regions, 9 organs, 15 bones, blood volume, pain, armour wear (8 spots on the vest), burns and lost parts. A match has
1,147 soldiers: the last 147, crews of Torsa's ships and boats, have no slot and still fall to 100 plain hit points.
`health` is only a read-only vitality mirror for old code. The HUD shows BLOOD % and a pain bar, with the conditions
listed under it and the aid tier they need (SELF AID / BUDDY AID / MEDIC). This supersedes the zone model in 8.18.

**Organs.**
- Brain: instant death.
- Heart: a heavy vignette closes in fast; down after 3.2 s, dead after 45 s without a medic.
- Lungs: airway drops and breathing is hard.
- Liver, spleen and kidney: heavy internal bleeding.
- Spinal cord: legs lost.
- A major-organ hit is an instant ragdoll, or a limp that turns into a stumble and then down.

**Limbs.** A leg hit means a stumble, a limp or a ragdoll; an arm hit can make him drop the gun. One arm useless
means one-handed only (sidearm); no arms means no self aid.

**Blood.** Each wound is a tissue, capillary, vein or artery wound and bleeds at that rate (0.03, 0.12, 0.45 and 1.5 %
of his blood a second, a neck artery 2.4 %); arteries spurt in pulses. Blood drips, trails and pools on the ground. A
spurt that crosses your camera splashes blood onto your goggles, which runs down and fades. All blood lost: ragdoll,
then death.

**Dismemberment.** Head, hand, forearm, upper arm, upper or lower torso, thigh, shin and foot can be lost to
extreme hits and blasts.
- Extreme (head, torso, both legs): instant death.
- Minor: instantly down, bleeding faster.
- A medic-treated arm loss: the soldier chooses KEEP FIGHTING (a vehicle seat within 70 m, else his sidearm) or
  STOP (off to the hospital). Bots choose 55 % fight.
- Extreme but alive: straight to the hospital.

**Hospital loop** (`src/systems/hospital.js`). Each base has a field hospital on an open lawn inside the base (between
the office and the side-gate road; `world/base.js` reserves it): a grid of ridge tents in the side's building
colours (some with red crosses) along a spine tent, an admin canopy and a triage canopy with desks, laptops and
chairs, a waiting bench, containers, generators, a water tank and a concrete helipad with an H, edge lights and a
windsock. The wards can be entered by their doors: cots with blankets and IV stands, a supply table and lamps;
three tents are offices (desks, laptops, filing cabinets, a map board).

*NCU staff.* The hospital is run by NCUs (non-combat units): real soldiers with the soldier model, in a medical
design (no helmet, red-cross headband, armbands, medical pack), who can be shot, downed or captured. Only their
behaviour is light: no combat AI, just a job state machine (pick → go → work) with procedural poses. Jobs: roam
the hospital, sit at a desk, type on a laptop, check documents on a clipboard at a ward door, stand, and tend a
waiting casualty or a downed friendly nearby (they treat and lift him), and ward rounds at the cots (nurses kneel
and work, the others read the chart). Staff (20 per side): 3 doctors, 7 nurses, 6 orderlies (they carry the
casualties to the medevac) and 4 clerks. An enemy within 16 m makes them surrender (they become prisoners). Dead staff respawn at
the hospital entry.

*Ambulances.* Five per side (Torsa Latizka-S, Pampalona PiM997A3) stand beside the helipad. Their drivers are NCUs too
(VeOp, Amb.: soldier model, ambulance crew kit; they drive only these ambulances and no combat crew takes them, and
they redeploy at the stands). An ambulance waits at its stand, drives out to casualty incidents (medic calls, downed
men who will still be alive when it gets there), loads them and brings them to the nearest medical tent or the field
hospital (section 8.3).

NCUs are not part of the 250 combat bots per side: 26 more per side (20 staff, the medevac pilot, 5 drivers).

*Medevac.* Casualties walk or are carried there and wait on the bench. With 5 waiting, the faction's own
transport helicopter (a copy, not from the base vehicle roster: Torsa transport heli, Pampalona PHUT-60) spawns
far off the island with an NCU pilot, flies in facing the base, flares and lands on the helipad. The staff help or
carry the casualties to it. It leaves when full (or after 150 s), flies back off the island and the loop repeats.
Evacuated soldiers respawn 30 s later than a normal death. Kill the pilot in flight and the helicopter crashes;
kill him on the pad and it stays grounded until a new pilot is due (60 s). If you choose STOP, your body becomes
an NPC casualty, an overhead camera follows him through the process, and you respawn.

**Armour.** A vest or helmet that stops a round still hurts: blunt hits drain pain. Pain empty: ragdoll, then limp
until it refills. A helmet hit: instant ragdoll, blur and ear ringing, and pain refills more slowly for a while.
Vest and helmet wear by zone; a resupply crate replaces them.

**Broken bones** (ribs, skull, spine, arms, hands, legs, feet). Causes: high calibre just under the vest limit,
being run over, falls and explosions. Each has its own effect (limp, sway, dropped gun, breathing). Bones heal in
25–45 s once treated; ribs 90 s, skull 120 s, spine 150 s.

**Downed** (`src/systems/downed.js`). Procedural roll, crawl, scramble and scoot. A downed soldier can fire back
with his sidearm, GRAB LINE (a paracord) or PLAY DEAD. Friendlies sit him up or put him in the recovery position,
and drag him by the arm, hand or ankle, or in a firefighter carry. Blasts throw bodies further. Bots check bodies,
and a bot playing dead can ambush.

**Corpses** stay for the match (up to 384 kept bodies) and can be dragged or carried (DRAG), for instance out of a
vehicle's way.

**First aid** (`src/systems/inventory.js`).

| Tier | Who | What |
|---|---|---|
| 1 | Self | Tourniquet, gauze on limbs, morphine, pain pills; with two hands also bandage, chest seal and leg splint |
| 2 | Friend | Also gauze on the trunk, airway (NPA), arm sling (triangular bandage), arm splint |
| 3 | Medic | Also TXA, spine and rib splints, surgery-level care |
| Special | SF, HVT capture | Treating an enemy to keep him alive |

An item that cannot be used says why (NEEDS TWO HANDS, NO HANDS TO WORK WITH, NEEDS BUDDY AID, NEEDS A MEDIC) and is
not spent.

**Adrenaline.** Near death or when downed: a boost of about 12 s with blur, vignette and afterimages (40 % chance,
once a life). After a healed heart wound, an adrenaline rush starts the heartbeat game: tap ♥ BEAT (Space) in the
window 6 times before 3 misses or 16 s, or the heart stops.

**Burns.** Fire drains pain and sets clothes alight; a small fire spreads fast. PAT OUT slaps the flames with both
hands. Pain gone: down, and he burns to death if no one puts him out. Rain helps.

**Gore** (pause menu: OFF, LOW, NORMAL, UNRESTRICTED; `?gore=0..3`). UNRESTRICTED adds more splats, trails and blood,
red mist, gore bits and organs.

**Keys (desktop).** 7 play dead, 8 grab line, 9 give up, 0 drag, - pat out, Space heartbeat, Enter keep fighting,
Backspace stop. On touch, the same actions appear as buttons when they apply.

---

## 9. Environment and atmosphere

- **Time of day**: seven periods, from sunrise to midnight, or a live day cycle. Night lights street lamps,
  floodlights, runway, tunnel and window lights, flag beacons and headlights; soldiers caught in a searchlight beam
  or near a fire are given away.
- **Weather**: clear, overcast, light rain, heavy storm, coastal fog, blended smoothly. Darkness, rain and fog cap AI
  sight (radars excepted); rain shortens fires.
- **Sound**: ambient sound follows the place and the weather (wind, leaves, surf and river, base hum, rain, birds,
  crickets, gulls). Weapons, engines and explosions are procedural.

---

## 10. Graphics and performance

| Tier | Shadows | Post-processing | View distance | Detailed streaming | Resolution on phones (pixel ratio) |
|---|---|---|---|---|---|
| LOW | Off | Off | 2.4 km | 480 m | 0.85–1.25 |
| MED | 2 cascades | Bloom, grading | 3.0 km | 600 m | 0.85–1.5 |
| HIGH | 3 cascades | Bloom, grading; ambient occlusion on desktops | 3.4 km | 680 m | 1.0–1.5 (desktop 1.5–2) |

Phones and tablets never use multisampling or ambient occlusion, whichever tier the menu picks; edges are smoothed by
AA (FXAA) and the upscaled picture is sharpened (SHARPEN). How the game runs on the phones it is made for is in
section 12; every other time below comes from desktop runs of its day and predicts nothing about a phone.

- On MED and HIGH the scene renders in HDR with bloom, ACES tone mapping and colour grading.
- The map streams in 64 m chunks with two levels of detail; beyond the detailed range, the whole island is drawn as a
  low-poly landscape in about two draw calls.
- All soldiers of a side are drawn in a few GPU-skinned draws; only those in view are drawn.
- A governor (`src/systems/resolution.js`) lowers the resolution when frames come too slowly. Where the main thread is
  what fills the frame it first tries whether fewer pixels help at all, and gives them back if not.
- Frames are capped near 60 FPS (menus 32), or at the FPS CAP chosen. On Auto, a device that stays under about 38 FPS
  for 10 s at its lowest resolution is held at an even 30 and tried again every 45 s.
- One slow frame catches up on at most MAX STEPS physics steps of 1/60 s (2 on phones, 4 on desktops). Beyond that the
  whole battle slows down instead of the frame rate collapsing.
- Only visuals change with the tier: ballistics, cover, navigation and every AI decision are identical on all tiers.
- Draw calls, with a phone's HIGH settings deep in a battle: 110 a frame on average, 156 at most
  (`docs/receipts/phase-g`). Shader programs stay at 150 after loading.
- Stylised look: hemisphere sky / ground bounce plus a soft sky-tinted rim on soldiers (strongest), vehicles and
  props (not terrain), so figures read against the ground at range; its strength follows the time of day.
- No floating parts: an automatic pass adds a small steel bracket wherever a model piece would hang free (helicopter
  tail wheels, side tanks, smoke dischargers, missile pods, door-gun posts). `tools/floating-parts.mjs` checks all 76
  models and is part of `npm test`.
- Smoke and flame (MED / HIGH): puffs, sparks and dust are drawn into a half-resolution layer and blended in during
  post-processing, with soft depth edges where smoke meets the ground or a wall. Puff noise comes from a small
  pre-baked texture instead of per-pixel maths, puffs fade out right in front of the camera (no full-screen
  overdraw), live puffs are packed so only those draw, and fire columns emit fewer, larger puffs. In the smoke
  stress scene (`tools/fps-bench.mjs`, 9 burning sites, 35 m away) the GPU raster time fell by about half on
  MEDIUM (605 → ~300 ms per software-rendered frame) and HIGH (775 → ~375 ms). LOW gets the same savings except the
  half-resolution layer.
- No shader re-checks during play: instanced and plain meshes never share a material, and empty effect batches are
  hidden, so three.js re-validates 0 programs per frame.
- Caps: on phones all lamps, headlights, flares and flashes share 3 real lights (2 on LOW); 32 burning sites; 1,000 /
  2,000 / 4,500 settled debris pieces and 0.2 / 0.3 / 0.35 ms per frame of voxel rebakes on LOW / MED / HIGH.
- FPS readout: a small counter at the top right (left of CAM), refreshed twice a second; green at 50+, amber at
  30–49, red below.
- Soldier bone texture: only the rows re-posed this frame go to the GPU (near soldiers every frame, mid range 25 Hz,
  far 10 Hz), in a few `texSubImage2D` runs instead of the whole two-team texture every frame. Instance attributes
  upload only the drawn instances. A GPU read-back check finds the texture identical to the CPU copy. Render CPU per
  software-rendered frame fell from 166 ms to about 11 ms, and the per-frame GPU upload (the main heat and battery
  cost on phones) from ~1.8 MB to only the changed rows.
- Pathfinding: corridor search runs over connected pieces of each 32-cell region (not whole regions), so a route
  never threads through a region whose two sides do not connect. Long routes go in hops of 18 regions: the bot walks
  toward the hop point and asks for the next leg ~45 m before it (vehicles 70 m), so no single search spans the
  island. A goal sealed inside a closed pocket (a fenced yard, a building shell) is approached at its nearest open
  edge; a vehicle a soldier is boarding no longer blocks his own path to it. In a fixed 300 s battle: failed searches
  263 → 18, partial 915 → 69, pathfinding 2.7 → 0.7 ms per frame.
- Simulation step (60 s battle, headless, MEDIUM): 18.0 → 11.1 ms. Also: one combined impulse per wheel set per
  step (fewer physics calls), building floor lookups through a per-building 2 m grid, deck lookups in 64 m bins,
  and vehicle wheels, hatches and rotors re-written only when they change.
- Losing the graphics context (an Android app switch, a GPU reset) no longer reloads the page: the match pauses,
  the GPU state is rebuilt on restore, and play resumes where it was.
- At start-up every building is checked against its parts (colliders, navigation doorways, floor grids) and
  repaired if needed (`game.syncReport`).
- Flow: ground respawns go out one per depot lane every 2.5 s, a hull waits at the bridge end while oncoming traffic
  too wide to pass is on the deck (10 s at most), and aircraft depart in 4–6 s batches.

---

## 11. For developers

```
npm install
npm run dev        # dev server (open on a phone via the printed network URL)
npm run build      # production bundle in dist/
npm test           # map, navigation, physics, AI, ballistics, gait, ships, guns, drones, resolution and floating-parts checks
npm run typecheck  # strict TypeScript check of the AI core (src/ai/*.ts)
npm run e2e        # build + headless-browser gameplay run, including the seven M2 scenes (pass a folder to save shots)
```

Android app (Capacitor, `android/`; needs JDK 21 and the Android SDK, platform 35):

```
npm run build && npx cap sync android        # copy dist/ into the Android project
node tools/android-icons.mjs                 # launcher icons and splash screens from public/logo.png
cd android && ./gradlew assembleRelease      # unsigned APK in app/build/outputs/apk/release/
```

Then `zipalign` and sign it with `apksigner` using your own keystore. Keys and APKs are kept out of the repository.

A debug APK (`./gradlew assembleDebug`) can be looked into over USB (`chrome://inspect`) and shows heat and memory in
the debug readout; a release APK never can (see the README).

Whole matches without a screen (each file's first lines say how to build and run it): `tools/soak-test.mjs` (things
that must never happen), `tools/tactic-audit/` (squad drills, vehicle loads, drones), `tools/op-outcomes.mjs` and
`tools/sf-funnel.mjs` (how operations end), `tools/match-census.mjs`. What a frame costs: `tools/render-audit.mjs`
(draw calls, triangles, memory) and `tools/frame-profile.mjs` (main thread, part by part).
`tools/debug-readout-test.mjs` checks the `?debug` readout.

Older probes (after a build): `tools/fps-bench.mjs` (smoke stress scene: simulate and GPU raster time per frame, draw
calls, live puffs; `DIST=35`, `SHOT=file.png`), `tools/mm1-report.mjs` (250 v 250: AI step median / p95 per 60 Hz
frame and per system, scheduler, battalions, ObservationBoard, MLP, destructive capability, geometry sync;
`MM1_SPLIT=1` splits the AI step), `tools/balance-report.mjs` (kills, deaths, tickets, flags per side),
`tools/m5-report.mjs` (ballistics, module damage, voxels, tactics, AI step time), `tools/m4-report.mjs`,
`tools/mlp-eval.mjs`, `tools/vehicle-idle-report.mjs` (where vehicles sit still, and why), `tools/fx-shots.mjs`
(effect screenshots), `tools/gallery-shot.mjs` (vehicle model sheets). Dev previews: `/tools/gallery.html` renders any
vehicle models, `/tools/soldiers.html` renders both factions' soldiers.

Source layout: `src/world` (terrain, layout, map generation, buildings, voxels), `src/systems` (game loop, rendering,
physics, navigation, combat, ballistics, explosions, fires, capture, logistics, field operations, radio),
`src/entities` (soldiers, vehicles, damage, weapons, factions, models), `src/ai` (director, perception, squads,
vehicles, commander, operations, battalions, intel, learning, destructive capability), `src/ui` (HUD, radio UI,
operations panel, loadout, scopes, debug readout), `src/naval` (ships, boats, their crews and aircraft), `src/weapons`
(arsenal, attachments, gun handling, lock-on), `src/physics` (ragdolls), `src/render` (vehicle and infantry optics),
`src/data` (the naming registry), `src/core` (config, quality tiers, entitlements), `android/` (the Capacitor app).

Vehicle definitions carry their own key (model, interior, armour profile) and a class shared by both factions'
equivalents (behaviour). Display names come from the naming registry.

---

## 12. Known limits

- On the weakest target phone (Snapdragon 685) the game does not run smoothly yet: 7 to 9 FPS measured with Batch 1, the goal is 30.
  `?bots=50` and the graphics tiers are the knobs for weaker devices. Other figures here are from headless desktop runs.
- Aircraft are scaled to about 75 % of real size.
- Vehicle routes stay on dry land; amphibious hulls swim only where they are driven.
- Trenches render wider than their nominal width (they are cut into the 2 m terrain grid).
- Window glass renders opaque, so a soldier at an intact upper window is hard to see from outside.
- Single player only; there is no netcode. The radio is text, with no spoken voice lines.
- The MM1 graphics pass is global (lighting, rim, brackets). The soldiers, vehicles, props and map landmarks have
  not been individually re-modelled.
- Steel sheds (warehouses, hangars) are not breached: their walls do not voxelise.
- Replays are kept in memory for the current match only; they are not saved or exported. The replay shows soldiers
  and vehicles, not shots, explosions or smoke.
- Whole physical bodies are for the badly hurt and the dying near the camera (section 8.22). Everyone else is
  animated, with offsets on top; deaths farther away use a lighter ragdoll.
- The radio's NAV channel is still marked unavailable (section 8.12).
- Reinforcement transports are flyover models: they cannot be shot down, and the wave is only re-routed when the DZ
  is contested at launch.
