# Why part-empty loads leave

Read-only trace, seeds 1 and 2, 480 s each: 194 bookings, 111 departures. All tables: `loads.md`. Pictures: `garage-receipt.mjs`.
(An earlier message said "126 loads, 350 of 1,010 seats". That counted pieces of occupancy, carriers that never left included. These figures replace it.)

## Short answer

- 65 of 111 departures left with fewer than four passengers.
- Five causes cover **340 of the 653 missing men (52 %)**. They do not explain almost everything: 313 men are missing for other reasons, listed below.
- IFVs, trucks and planes each fail for a different reason. No departure was forced by enemy fire; there is no such rule.

## Missing living men, by cause and carrier (every booking)

| cause | IFV | APC / 4x4 | truck | transport heli | heavy heli | plane | all |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 Garage wall: seat ticket ran out under 10 m from the door | 38 | 25 | 8 | 9 | 0 | 0 | 80 |
| 2 Scattered squad: left behind, or no free seat | 13 | 17 | 104 | 46 | 1 | 3 | 184 |
| 3 Ticket ran out while still far off (for planes: the taxi) | 21 | 17 | 8 | 8 | 0 | 9 | 63 |
| 4 Seat taken away to drive the cargo vehicle | 0 | 0 | 0 | 0 | 0 | 8 | 8 |
| 5 Lift called off | 0 | 0 | 0 | 0 | 0 | 5 | 5 |
| **The five together** | **72** | **59** | **120** | **63** | **1** | **25** | **340** |
| no way found to the vehicle | 26 | 16 | 18 | 29 | 11 | 0 | 100 |
| already in another vehicle | 11 | 29 | 6 | 39 | 2 | 0 | 87 |
| no request recorded (trace artefact, see note) | 12 | 19 | 21 | 14 | 0 | 0 | 66 |
| field pickup, booked again on landing | 0 | 0 | 0 | 40 | 0 | 0 | 40 |
| vehicle lost, man died, other | 1 | 1 | 0 | 17 | 1 | 0 | 20 |
| **all missing** | **122** | **124** | **165** | **202** | **15** | **25** | **653** |

Correction (Batch 2): the 66 men in the "no request recorded" row were mostly a fault of the trace, not a cause. It listed men it had not seen a booking for, because they had been booked through a call it did not watch.

Cause 1 is proven for IFVs and APCs only. For trucks and helicopters the row says no more than "ran out close to the door".
Cause 5 mostly hurts operations, not seats: see below. Tank riders: one ride in two matches, 4 of 4 aboard.

## Seats, men and departures

| carrier | bookings | left | under 4 aboard | seats | alive at booking | boarded (all bookings) | boarded (those that left) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| IFV | 37 | 17 | 10 | 9.1 | 4.5 | 1.8 | 3.5 |
| APC / 4x4 | 45 | 25 | 19 | 8.1 | 4.5 | 1.9 | 3.2 |
| truck | 46 | 37 | 23 | 6.6 | 6.2 | 2.6 | 3.1 |
| transport heli | 54 | 25 | 9 | 6.4 | 5.8 | 2.0 | 4.2 |
| heavy heli | 5 | 4 | 2 | 21.0 | 6.2 | 3.2 | 4.0 |
| plane | 6 | 3 | 2 | 17.0 | 5.5 | 1.3 | 2.3 |

What let the short loads go: waiting time over 31 (truck 18, APC 6, IFV 4, heli 2, heavy heli 1), no seat tickets left 17, vehicle full 12 (small jeeps), 75 % aboard 3, time since the first man 2.

## The five causes

1. **Garage wall.** All 37 IFV loads and 32 of 45 APC loads start in a garage bay with the troop door toward the back wall. Men run to the point nearest the door, which is outside the building, and stop 3 m away behind the wall. Indoors 111 of 305 booked men board (36 %), outdoors 29 of 40 (73 %). Seat tickets that ran out under 10 m from the door: 66 indoors, 2 outdoors. The pictures (seed 1, 20 s) show four men at 3.1-3.2 m, on the wrong side.
2. **Scattered squad.** The booking gate looks at the squad's centre (120 m or less). For trucks the furthest man is 338 m off (median), 181 of 255 men are booked from over 120 m, and the truck waits 45 s. 18 of its 23 short departures are that clock. Three-seat jeeps are also offered to squads of 7-8.
3. **Plane tickets.** A seat ticket lasts 8 s + distance / 4; the plane taxis for 60-200 s. The nine far-off men on planes are this; the same clock catches long walkers elsewhere.
4. **Driver-picking loop** (`vehicle-orchestrator.ts` ~4134-4141). To find one driver for the cargo vehicle it releases each man's plane ticket before it knows he can drive, one after another. One plane lost 7 of 8 in 0.2 s and left with 1 after 207 s.
5. **Lift-cancel rule** (`commander.ts` ~940). It measures from the squad's centre to the drop point (over 250 m = "fell through") the moment the aircraft is done. Men left at base drag the centre away. 17 of 40 air assaults closed so (transport heli 14 of 33, heavy heli 2 of 4, plane 1 of 3); 8 of the 17 had living men at the drop point. Six air assaults were opened within 1 s of such a closing.

## For the fix

- Pooling and a minimum load act on cause 2. They do nothing for a man behind a wall, so cause 1 needs its own change (drive out first, or a door point on the inside).
- With the five fixed, "no way found to the vehicle" (100 men) is the largest left over. It is not traced to a cause yet.
- Player "Open for Squads": the radio keeps one lift only, so a second squad cannot be held beside the first (`radio-dialogue.ts` ~972).
