# Tactic audit, baseline

Runs: choke-1 (240 s), choke-2 (240 s), choke-3 (240 s), corridor-1 (240 s), corridor-2 (240 s), corridor-3 (240 s), full-1 (600 s), full-2 (600 s), full-3 (600 s), lane-1 (240 s), lane-2 (240 s), lane-3 (240 s), ridge-1 (240 s), ridge-2 (240 s), ridge-3 (240 s), urban-1 (240 s), urban-2 (240 s), urban-3 (240 s).

| # | Tactic | Claimed (s) | Stretches judged | Pass | Same shape unclaimed | Path requests / man-min | asked again < 3 s | Bucket |
|---|---|---|---|---|---|---|---|---|
| 0 | Bounding Overwatch | 6301 | 573 | 86 (15 %) | 6 % | 18.8 | 66 % | **Ghost Label** |
| 1 | Marching Fire | 744 | 65 | 9 (14 %) | 3 % | 14.7 | 62 % | **Ghost Label** |
| 2 | Center Peel | 4129 | 392 | 62 (16 %) | 5 % | 17.3 | 50 % | **Ghost Label** |
| 3 | Recon by Fire | 174 | 34 | 33 (97 %) | 43 % | 19.4 | 74 % | **Real** |
| 4 | Tank Desant | 9075 | 62 | 6 (10 %) | – | – | – | **Ghost Label** |
| 5 | Shoot and Scoot | 861 | 55 | 43 (78 %) | – | – | – | **Real** |
| 6 | Modern Trench Raiding | 0 | – | – | 0 % | – | – | **Never Fire** |
| 7 | SOSRA Breaching | 13 | 13 | 1 (8 %) | – | 11.5 | 89 % | **Ghost Label** |
| 8 | Creeping Barrage | 179 | 34 | 1 (3 %) | – | 40.8 | 79 % | **Ghost Label** |
| 9 | Single Envelopment | 39 | 6 | 0 (0 %) | 2 % | 17.6 | 64 % | **Ghost Label** |
| 10 | Pincer Movement | 87 | 6 | 0 (0 %) | 0 % | 16.1 | 70 % | **Ghost Label** |
| 11 | Oblique Order | 820 | 19 | 0 (0 %) | 6 % | 19.2 | 75 % | **Ghost Label** |
| 12 | Inverted Wedge | 0 | – | – | 38 % | – | – | **Never Fire** |
| 13 | Defeat in Detail | 3178 | 90 | 0 (0 %) | 2 % | 14.9 | 75 % | **Ghost Label** |
| 14 | Swarming | 0 | – | – | 0 % | – | – | **Never Fire** |
| 15 | Skirmishing | 609 | 16 | 15 (94 %) | 56 % | 18.6 | 66 % | **Real** |
| 16 | Defense in Depth | 0 | – | – | 5 % | – | – | **Never Fire** |
| 17 | Air Interdiction | 3383 | 117 | 38 (32 %) | – | – | – | **Ghost Label** |
| 18 | Maneuver Warfare | 2730 | – | ×1.00 | – | – | – | **Ghost Label** |
| 19 | Attrition Warfare | 402 | 6 | ×1.00 | – | – | – | **Ghost Label** |
| 20 | Fabian Strategy | 3528 | – | ×1.00 | – | – | – | **Ghost Label** |
| 21 | BSIA | 0 | – | – | – | – | – | **Never Fire** |
| 22 | Inkspot Strategy | 912 | – | ×1.00 | – | – | – | **Ghost Label** |
| 23 | Countermeasure Warfare | 3228 | 54 | ×1.00 | – | – | – | **Ghost Label** |
| 24 | Guerrilla Warfare | 0 | – | – | – | – | – | **Never Fire** |

Path requests: 230082 in 13061 man-minutes (17.6 / man-min), 75 % asked again within 3 s because the goal had moved; no squad tactic claimed: 17.6 / man-min, 76 %. By reason: first 29673, goal moved 199809, walked but not there 276, next leg 324. By leaders 14100.

- **0 Bounding Overwatch** — base of fire (still, firing) covers a moving element; roles swap; ≥5 m gained. By arena (judged/passed): choke 57/6, corridor 52/5, full 247/12, lane 46/15, ridge 93/26, urban 78/22. Best: full-2 t=335 side 1 q72: covered movement 7 s, roles swapped: yes, ground gained 9 m, part moving and part still (fire or not) 14 s. Misses: 361× e.g. covered movement 0 s, roles swapped: no, ground gained 100 m, part moving and part still (fire or not) 0 s; 85× e.g. covered movement 6 s, roles swapped: yes, ground gained -22 m, part moving and part still (fire or not) 10 s; 41× e.g. fewer than two men left standing.
- **1 Marching Fire** — ≥2 men advance >1 m/s while firing forward for ≥3 s. By arena (judged/passed): choke 5/3, corridor 1/0, full 59/6. Best: full-2 t=566 side 1 q74: 4 s with ≥2 men firing on the move (most at once 2). Misses: 56× e.g. 0 s with ≥2 men firing on the move (most at once 0).
- **2 Center Peel** — ≥8 m withdrawn from the enemy, ≥4 s of fire toward him, movers covered by men firing. By arena (judged/passed): choke 18/3, corridor 29/3, full 175/12, lane 45/8, ridge 75/21, urban 50/15. Best: full-2 t=435 side 1 q57: withdrew 11 m, fire toward the enemy 8 s, covered withdrawal 8 s. Misses: 198× e.g. withdrew -21 m, fire toward the enemy 8 s, covered withdrawal 5 s; 113× e.g. no enemy within 300 m; 19× e.g. fewer than two men left standing.
- **3 Recon by Fire** — ≥3 rounds fired by a man with no enemy in sight. By arena (judged/passed): corridor 2/2, full 21/21, lane 6/6, urban 5/4. Best: full-1 t=266 side 1 q64: 22 rounds by one man at no visible enemy. Misses: 1× e.g. 0 rounds by one man at no visible enemy.
- **4 Tank Desant** — ≥2 men on or within 12 m of the hull for ≥30 m of travel, then dismount beside it. By arena (judged/passed): corridor 21/3, full 24/0, lane 11/0, ridge 6/3. Best: corridor-1 t=13 side 1 v93: 41 m with ≥2 men on or beside the hull, most riders 6, dismounted: yes. Misses: 29× e.g. 34 m with ≥2 men on or beside the hull, most riders 1, dismounted: no; 27× e.g. 0 m with ≥2 men on or beside the hull, most riders 3, dismounted: yes.
- **5 Shoot and Scoot** — main-armament fire, then ≥15 m displacement within 20 s. By arena (judged/passed): choke 6/6, corridor 10/10, full 21/10, lane 9/8, ridge 6/6, urban 3/3. Best: choke-1 t=168 side 1 v96: 5 rounds, then moved 88 m within 20 s. Misses: 12× e.g. 0 rounds, then moved 0 m within 20 s.
- **6 Modern Trench Raiding** — ≥2 attackers within 3 m of an enemy trench while firing.
- **7 SOSRA Breaching** — enemy suppressed → smoke at the field → blasts on the mines → ≥3 men past it, in that order. By arena (judged/passed): choke 13/1. Best: choke-3 t=94 side 0 o1: suppression 3 s, smoke yes, blasts on the field: yes (+0 s), men past it 6. Misses: 11× e.g. suppression 2 s, smoke yes, blasts on the field: yes (+3 s), men past it 0; 1× e.g. suppression 0 s, smoke yes, blasts on the field: no, men past it 0.
- **8 Creeping Barrage** — ≥3 impact times walking ≥40 m toward the objective, none within 30 m of own men, infantry ≥20 m behind it. By arena (judged/passed): choke 6/1, corridor 6/0, full 5/0, lane 5/0, ridge 8/0, urban 4/0. Best: choke-1 t=21 side 0 o1: 17 salvos in the lane, walked 141 m, nearest to own men 50 m, infantry advanced 145 m. Misses: 33× e.g. 14 salvos in the lane, walked -246 m, nearest to own men 21 m, infantry advanced -23 m.
- **9 Single Envelopment** — two groups pressing one target from bearings 45–110° apart. By arena (judged/passed): full 6/0. Best: full-3 t=520 side 0 t0: MIKE: 2 groups pressing, 164° apart. Misses: 2× e.g. LIMA: 1 groups pressing, 0° apart; 1× e.g. MIKE: 2 groups pressing, 164° apart; 1× e.g. FOXTROT: 1 groups pressing, 0° apart.
- **10 Pincer Movement** — two groups both closing ≥15 m on one target from ≥110° apart. By arena (judged/passed): full 6/0. Best: full-3 t=160 side 1 t1: GOLF: 2 groups closing, 18° apart. Misses: 2× e.g. DELTA: 1 groups closing, 0° apart; 1× e.g. GOLF: 2 groups closing, 18° apart; 1× e.g. LIMA: 2 groups closing, 13° apart.
- **11 Oblique Order** — ≥70 % of the attackers on one wing, and that wing ≥40 m ahead of the other. By arena (judged/passed): full 19/0. Best: full-1 t=300 side 1 t1: heavy wing 68 % of 88 men, 96 m ahead of the other. Misses: 16× e.g. heavy wing 75 % of 80 men, -195 m ahead of the other; 3× e.g. 0 attacking squads.
- **12 Inverted Wedge** — two attacking groups forward, a third ≥25 m behind and between them.
- **13 Defeat in Detail** — ≥2.5 : 1 within 150 m of a defended target, with fire. By arena (judged/passed): choke 23/0, full 7/0, lane 7/0, ridge 21/0, urban 32/0. Best: full-2 t=480 side 1 t1: FOXTROT: 4 against 2 within 150 m (1.8 : 1). Misses: 76× e.g. no attackers within 150 m of a defended target; 8× e.g. TARGET: 2 against 11 within 150 m (0.2 : 1); 3× e.g. FOXTROT: 5 against 4 within 150 m (1.5 : 1).
- **14 Swarming** — ≥4 squads from ≥3 sectors (60°) pressing one target, ≥3 of them firing.
- **15 Skirmishing** — a squad ≥5 m apart fires ≥6 s from beyond 60 m and closes by less than 20 m. By arena (judged/passed): corridor 1/0, full 5/5, lane 5/5, ridge 5/5. Best: full-2 t=300 side 0 t0: fire 14 s from 357 m, spacing 22.9 m, closed -11 m. Misses: 1× e.g. fire 5 s from 362 m, spacing 38.2 m, closed 3 m.
- **16 Defense in Depth** — two halted squads 60–400 m one behind the other (<120 m aside) in the enemy’s way, enemy within 400 m of the front one.
- **17 Air Interdiction** — bombs or missiles of an aircraft land within 40 m of an enemy, ≥250 m from any own soldier. By arena (judged/passed): full 117/38. Best: full-1 t=151 side 0 v5: blast 1 m from an enemy, 2655 m from the nearest own soldier. Misses: 43× e.g. nothing dropped; 36× e.g. blast 19 m from an enemy, 50 m from the nearest own soldier.
- **18 Maneuver Warfare** — attacking squads’ advance (m/min toward the enemy): ≥20 % above the same side under other strategies, in each of two matches. attacking squads’ advance (m/min toward the enemy): 147.2 against 147.2 (×1.00), 174.0 against 174.0 (×1.00); in force 0 of 60 side-minutes of the full matches.
- **19 Attrition Warfare** — heavy blasts from own guns and aircraft per minute: ≥20 % above the same side under other strategies, in each of two matches. heavy blasts from own guns and aircraft per minute: 69.4 against 69.4 (×1.00), 52.2 against 52.2 (×1.00); in force 6 of 60 side-minutes of the full matches.
- **20 Fabian Strategy** — share of men firing (should fall: battle avoided): ≥20 % below the same side under other strategies, in each of two matches. share of men firing (should fall: battle avoided): 2.0 against 2.0 (×1.00), 1.1 against 1.1 (×1.00); in force 0 of 60 side-minutes of the full matches.
- **21 BSIA** — men within 120 m of positions not yet own (per 100): ≥20 % above the same side under other strategies, in each of two matches. men within 120 m of positions not yet own (per 100): 3.3 against 3.3 (×1.00), 3.2 against 3.2 (×1.00); in force 0 of 60 side-minutes of the full matches.
- **22 Inkspot Strategy** — men within 150 m of own positions (per 100): ≥20 % above the same side under other strategies, in each of two matches. men within 150 m of own positions (per 100): 29.3 against 29.3 (×1.00), 43.2 against 43.2 (×1.00); in force 0 of 60 side-minutes of the full matches.
- **23 Countermeasure Warfare** — heavy blasts within 40 m of enemy aircraft and guns, per minute: ≥20 % above the same side under other strategies, in each of two matches. heavy blasts within 40 m of enemy aircraft and guns, per minute: 5.0 against 5.0 (×1.00), 2.2 against 2.2 (×1.00); in force 54 of 60 side-minutes of the full matches.
- **24 Guerrilla Warfare** — enemies killed over 200 m from any position, per minute: ≥20 % above the same side under other strategies, in each of two matches. enemies killed over 200 m from any position, per minute: 3.8 against 3.8 (×1.00), 2.6 against 2.6 (×1.00); in force 0 of 60 side-minutes of the full matches.

## Strategies

Seven 420 s matches with the same seed and different strategies pinned to the two sides are the same battle bit for bit. In a
600 s match with another seed, 889 commander choices made again under each of the seven strategies: 0 would have differed
(`strategy-count.mjs`). `opBias` only changes the order of proposals, not whether one passes, and more than one passed only once.

## Why the wide shapes do not form

Operations in the three full matches: 72 air assaults of 89, 17 others, no DEFEND at all; 1.0-1.2 squads per attacking operation.
`tactics.ts` line 117 asks a trench-raiding squad for order 1, which is MOVE; ATTACK is 3.

## Cope cage

Finished cages in three 600 s matches: 15, 13, 12 (9 of the 40 on coastal guns, which are fixed emplacements). No mesh: a caged
tank has the same 43,128 vertices and the same highest point (2.92 m) as before the weld and as the bare tank beside it.
