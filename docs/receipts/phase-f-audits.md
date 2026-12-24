# Phase F: three read-only audits

No game code was changed for these. Hulls and special forces: seeds 1, 2 and 3, 900 s each, without a screen, on Phase C (8629c76).
Bases: counted in the loaded map of the same build.

## 1. Ground transport

206 vehicles in all: 91 Pampalona, 95 Torsa, 20 neutral fixed guns.

| | jets | helicopters | ground | fixed |
|---|---|---|---|---|
| Pampalona | 18 | 17 | 42 | 14 |
| Torsa | 19 | 19 | 43 | 14 |

| Pampalona | number | seats | | Torsa | number | seats |
|---|---|---|---|---|---|---|
| AICV-30 (IFV, swims) | 3 | 8 | | TCM-2 (IFV, swims) | 4 | 6 |
| PiM2A4E1 STANLEY (IFV) | 3 | 6 | | CAV-90 (APC, swims) | 4 | 6 |
| PiM1126 (APC) | 4 | 8 | | Pazurganet-2 (IFV) | 2 | 7 |
| VAMP A4 (truck) | 3 | 9 | | Takolav 4450 (truck) | 3 | 7 |
| PiM202 LTQRFV | 2 | 3 | | Pananta-R | 2 | 3 |
| PiM1301 Light Utility | 2 | 5 | | UGAL-469 | 2 | 3 |
| PiM1127 Recon Car | 1 | 3 | | ZMB-2 | 1 | |
| PiM728 Engineer | 1 | | | TORA-2M Engineer | 1 | |
| supply trucks | 4 | | | supply trucks | 4 | |
| ambulances | 5 | | | ambulances | 5 | |

- **6 IFV and 4 APC a side.**
- Share of the time spent hauling men: IFV 12-33 %, APC 29-45 %, trucks 42-58 %, light 4x4 0-69 %. Standing at base without a crew: 1-38 %. Recon car, ZMB-2, supply
  trucks and engineers never haul.
- Most hauling at once (Pampalona / Torsa): 14/10, 12/12, 14/13.
- Squads of a ground attack on foot with more than 350 m to go: 622, 748, 875 looks. Never was there no free carrier on the whole side; no free
  IFV or APC within 400 m in 185, 163 and 242 of them (26 %). Defences: 84, 30, 165 looks, never none.
- **Swap candidates, same hull count:** the recon car / ZMB-2 (1) and the light 4x4s (4) give 5 a side, so 6 + 5 = 11 IFV with 4 APC: inside 9-12 + 4-6. The
  supply trucks do not haul men, but they supply: leave them. The 4x4s are used unevenly (0-69 %), so take the recon car and the
  least-used pair first. The numbers point to where the IFVs stand rather than how many there are.

## 2. Special forces

- 8 operations in 45 minutes of play (4, 2, 2): destruction 3, prisoner rescue 2, assassination 1, ambush 1, siege 1. There is no type called sabotage. The
  codebook is reached only by raiding a ship: 10 raids launched, nobody ever got aboard, no documents.
- **Funnel:** assigned 8 -> landed or driven in 1 -> reached the target 1 -> charge planted 0 -> target destroyed or killed 0 -> closed 3.
  Of the 3: one "objective achieved" (a rescue whose team never came nearer than 179 m, so not its doing), one "could not reach the target", one "execution
  stalled, came home". 5 were still under way after 900 s.
- Why: walks of 2.3-3.2 km, waiting for dusk, waiting for a helicopter ("no lift after 121 s, going in on foot").
- **Triggers:** worth of at least 0.75, one start a side every 150 s. Assassination: commander of a battalion of 4 or more squads, or a nemesis with 5 kills
  and notoriety 60. Destruction: a battery that is firing, a launcher, a radar or SAM.
- **Leak to regular commanders:** none. In all three matches no special forces squad was given to an attack, a defence or a garrison.
- **Leak in transport: yes.** Regulars got into a special forces ride once (seed 1, t 411 s, CAV-90: team 83 the main passenger, regular
  squad 104 taken along). Cause: `squadSyncBoarding` (`src/ai/vehicle-orchestrator.ts`) does not leave special forces out, and `exclusive` is set only for ordered
  insertions.
- **Compared with regulars:** the route search costs are the same, danger is not avoided on the way; only the last approach picks the most hidden of 8
  directions. On the way they hold fire unless seen inside 35 m or heavily suppressed. Afterwards they really leave: to the nearest own
  flag, then 120 s of rest at base. They do not stay to hold the target.
- **What a success changes:**
  - A radar: real. Their anti-aircraft guns are cued at 2,600 m instead of 3,500 m and no longer turn onto targets before seeing them; no counter-battery fire.
  - A vehicle or battery: real, it is destroyed.
  - A battalion commander: almost nothing. A successor is elected at once. The "cohesion" loss and the 4-8 s radio reorganisation
    are written down but nothing reads them to decide anything.

## 3. Bases of Pampalona and Torsa

- **Where:** `src/world/base.js` (`buildBase`, both sides, one plan turned round), `src/world/layout.js` (place), `src/entities/factions.js` (keys `pampalona`, `torsa`),
  `src/ai/airfield-graph.js` (taxiways), `src/systems/respawn-staging.ts` (respawn), `src/naval/harbour.js`.
- **Sizes in the game:** PAN-27J: hull 24.0 m long, 3.3 m wide, 3.0 m high, span 30.9 m, 16 seats and one light vehicle.
  **V-22, AC-27J, TOS-1 and BMPT do not exist in the game:** only their names are reserved (`src/data/naming-registry.ts:320`), so there is nothing to measure.
  Their sizes have to be chosen before pads and bays can be planned.
- Each base, within 460 m of its middle:

| | Pampalona | Torsa |
|---|---|---|
| buildings | 43 | 43 |
| building colliders | 2,836 (+37 others) | 2,836 (+37 others) |
| all fixed colliders, vehicles left out | 3,338 | 3,373 |
| props that cast shadows (trees left out, bushes in) | 322 | 308 |
| trees | 169 | 216 |
| SAM sites | 10 | 10 |
| respawn points / gates | 80 / 5 | 80 / 5 |

  Shadows come from the near sections of the map as a whole (buildings and props together), not prop by prop.
- Bays, the same on both sides: tanks 9, armoured 12, transport 6, supply 6, artillery 5, missile 2, reserve 4 (44 in all), 53 assembly places, 5 ambulance stands.
- Aircraft stands: strike or light attack 44 m wide, transport 40 m, fighters 3 of 34 m. Helicopter pads: heavy 15 m radius, gunship 12 m, attack 2 of 7.5 m, transport 9 m,
  recon 9 m, 2 in reserve of 9 m.
