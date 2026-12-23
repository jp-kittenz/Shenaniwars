# SquadPlay Batch 1: before and after

18 matches each (6 arenas x 3 seeds; 90 minutes of play), same checks. After = commit e83d1cc. Before = `baseline.md`.

| tactic | before: claimed stretches that pass | after | time claimed, before -> after | label |
| --- | --- | --- | --- | --- |
| Bounding Overwatch | 86 of 573 (15 %) | **79 of 105 (75 %)** | 6,301 -> 1,461 s | Ghost -> Real |
| Marching Fire | 9 of 65 (14 %) | **29 of 39 (74 %)** | 744 -> 421 s | Ghost -> Real |
| Center Peel | 62 of 392 (16 %) | **30 of 59 (51 %)** | 4,129 -> 696 s | Ghost -> Real |

- The median claimed stretch failed for all three before and passes for all three now.
- The drills are claimed far less often, and in absolute numbers Bounding and Peel pass slightly less often than before (79 for 86, 30 for 62). The gain is that the banner is now mostly true, not that there is more of the behaviour. Marching Fire really is more frequent (29 for 9).
- Center Peel is the weak one: 14 of 29 misses did not get back 8 m, 8 had no enemy within 300 m left, 7 had fewer than two men standing.
- Path requests: 17.6 -> **5.4** per man-minute. Asked again within 3 s because the goal had moved: 75 % -> **29 %**.
- Kills in the 18 matches: 667 -> 681, so the fighting is about as deadly as before.

## A tank against a squad (8 scenes x 3 seeds, `tank-drill.mjs`)

| | before | after |
| --- | --- | --- |
| standing after 20 s | 64 of 127 (50 %) | 75 of 137 (55 %) |
| squads that threw smoke | 8 of 24 | 18 of 24 |
| rockets fired | 13 | 8 |
| tanks destroyed | 0 | 0 |
| man-seconds still in the drill while aiming at the tank | - | 2.5 |

Most men keep shooting at another target even with the tank at 40 m, before and after alike. There is no anti-tank flanking move: the rocket man lies in ambush for a side shot.

## Do rocket men come back? (`tank-drill.mjs --brief`, 8 scenes x 5 seeds)

The tank comes unarmed for 10 s and goes; 25 s later:

- 7 rocket men had left a running drill for the tank. **All 7 were back within 45 m of the others.** Five of the 7 are the same squad at the same place in different seeds, so this is good evidence, not proof.
- Of all 26 rocket men alive, 23 were with their squad and 14 were in a drill again.
- With the tank armed and firing for 20 s (the 24 scenes above), 6 rocket men left a drill: 2 were back with the squad, 4 were dead. No survivor stayed away.
