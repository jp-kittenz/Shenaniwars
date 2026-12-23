# Part-empty loads: seeds 1 and 2, 480 s each

## Funnel, men per load (every booking, then only those that left with the squad)

**Every booking**

| carrier | loads | seats | squad size | alive at booking | alive and free at pickup | started boarding | boarded | got out alive at the far end |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| IFV | 37 | 9.1 | 6.2 | 4.5 | 5.0 | 4.6 | 1.8 | 1.3 |
| APC / 4x4 | 45 | 8.1 | 5.0 | 4.5 | 4.3 | 3.7 | 1.9 | 1.4 |
| truck / utility | 46 | 6.6 | 6.3 | 6.2 | 5.9 | 5.2 | 2.6 | 2.1 |
| transport heli | 54 | 6.4 | 5.8 | 5.8 | 5.2 | 3.7 | 2.0 | 1.6 |
| heavy heli | 5 | 21.0 | 6.2 | 6.2 | 5.8 | 4.8 | 3.2 | 2.4 |
| transport plane | 6 | 17.0 | 5.5 | 5.5 | 5.0 | 4.2 | 1.3 | 1.2 |
| tank riders | 1 | 6.0 | 4.0 | 4.0 | 4.0 | 4.0 | 4.0 | 0.0 |

**Left with someone or nobody aboard**

| carrier | loads | seats | squad size | alive at booking | alive and free at pickup | started boarding | boarded | got out alive at the far end |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| IFV | 17 | 9.1 | 6.9 | 5.5 | 5.4 | 5.9 | 3.5 | 2.8 |
| APC / 4x4 | 25 | 6.6 | 5.2 | 4.8 | 4.3 | 4.2 | 3.2 | 2.6 |
| truck / utility | 37 | 6.6 | 6.4 | 6.2 | 6.0 | 5.2 | 3.1 | 2.6 |
| transport heli | 25 | 6.4 | 6.3 | 6.2 | 5.7 | 5.0 | 4.2 | 3.5 |
| heavy heli | 4 | 21.0 | 6.3 | 6.3 | 5.8 | 5.8 | 4.0 | 3.0 |
| transport plane | 3 | 17.0 | 6.0 | 6.0 | 6.0 | 3.7 | 2.3 | 2.3 |
| tank riders | 0 | – | – | – | – | – | – | – |

## Departures with fewer than 4 passengers: what let them go

| carrier | departures | under 4 | empty | trigger | enemy contact at departure |
| --- | --- | --- | --- | --- | --- |
| IFV | 17 | 10 | 0 | waiting time over 4, no tickets left 4, 75 % aboard and 20 s 1, full 1 | 1 |
| APC / 4x4 | 25 | 19 | 0 | full 8, waiting time over 6, no tickets left 3, 75 % aboard and 20 s 2 | 5 |
| truck / utility | 37 | 23 | 1 | waiting time over 18, full 3, no tickets left 2 | 4 |
| transport heli | 25 | 9 | 0 | every seat ticket used or gone 6, waiting time over 2, 12 s after the first man 1 | 4 |
| heavy heli | 4 | 2 | 0 | waiting time over 1, every seat ticket used or gone 1 | 1 |
| transport plane | 3 | 2 | 0 | every seat ticket used or gone 1, 25 s after the first man or cargo 1 | 2 |

## Those loads: where the missing men were

| carrier | alive men not aboard | why |
| --- | --- | --- |
| IFV | 34 | ran out, still far off 10, no way to the vehicle 10, ran out, stuck < 10 m from the door 6, in another vehicle 3, left behind at departure 2, no seat asked for 2, no free seat 1 |
| APC / 4x4 | 35 | in another vehicle 12, ran out, still far off 7, left behind at departure 6, no seat asked for 5, no free seat 2, no way to the vehicle 2, ran out, stuck < 10 m from the door 1 |
| truck / utility | 89 | left behind at departure 44, no free seat 15, no way to the vehicle 13, ran out, stuck < 10 m from the door 8, in another vehicle 5, ran out, still far off 2, no seat asked for 2 |
| transport heli | 27 | in another vehicle 11, left behind at departure 5, no way to the vehicle 4, no free seat 4, ran out, still far off 2, ran out, stuck < 10 m from the door 1 |
| heavy heli | 5 | no way to the vehicle 3, in another vehicle 2 |
| transport plane | 10 | seat taken away: asked to drive the cargo vehicle 7, left behind at departure 3 |

## Every load: where the missing men were

| carrier | alive men not aboard | why |
| --- | --- | --- |
| IFV | 122 | ran out, stuck < 10 m from the door 38, no way to the vehicle 26, ran out, still far off 21, no seat asked for 12, left behind at departure 12, in another vehicle 11, aboard already 1, no free seat 1 |
| APC / 4x4 | 124 | in another vehicle 29, ran out, stuck < 10 m from the door 25, no seat asked for 19, ran out, still far off 17, no way to the vehicle 16, left behind at departure 15, no free seat 2, aboard already 1 |
| truck / utility | 165 | left behind at departure 78, no free seat 26, no seat asked for 21, no way to the vehicle 18, ran out, still far off 8, ran out, stuck < 10 m from the door 8, in another vehicle 6 |
| transport heli | 202 | field pickup: booked again on landing 40, in another vehicle 39, left behind at departure 35, no way to the vehicle 29, no seat asked for 14, vehicle lost 12, no free seat 11, ran out, stuck < 10 m from the door 9, ran out, still far off 8, died on the way 3, seat taken or aircraft up 2 |
| heavy heli | 15 | no way to the vehicle 11, in another vehicle 2, left behind at departure 1, vehicle lost 1 |
| transport plane | 25 | ran out, still far off 9, seat taken away: asked to drive the cargo vehicle 8, lift called off 5, left behind at departure 3 |
| tank riders | 0 | – |

## Bookings that never left with the squad

| carrier | loads | why |
| --- | --- | --- |
| IFV | 20 | mode 0 15, overtaken by another booking 4, over 1 |
| APC / 4x4 | 20 | mode 0 18, over 1, match over 1 |
| truck / utility | 9 | mode 0 5, match over 4 |
| transport heli | 29 | mode 0 14, match over 11, vehicle destroyed 4 |
| heavy heli | 1 | vehicle destroyed 1 |
| transport plane | 3 | mode 0 2, match over 1 |
| tank riders | 1 | over 1 |

## Distance when booked

| carrier | squad centre, median m | furthest man, median m | booked from over 120 m | parked indoors |
| --- | --- | --- | --- | --- |
| IFV | 84 | 138 | 57 of 169 | 37 of 37 |
| APC / 4x4 | 82 | 154 | 65 of 176 | 32 of 45 |
| truck / utility | 88 | 338 | 181 of 255 | 33 of 46 |
| transport heli | 374 | 396 | 186 of 261 | 5 of 54 |
| heavy heli | 80 | 315 | 20 of 29 | 0 of 5 |
| transport plane | 111 | 229 | 25 of 33 | 5 of 6 |
| tank riders | 64 | 73 | 0 of 4 | 1 of 1 |

## IFV and APC, parked indoors or outdoors

| where | loads | seats booked | boarded | ran out of time under 10 m from the door |
| --- | --- | --- | --- | --- |
| indoors | 69 | 305 | 111 (36 %) | 66 |
| outdoors | 13 | 40 | 29 (73 %) | 2 |

## Each plane

| seed | booked | alive | left | aboard | waited s | men |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 31.6 s | 6 | 165.1 s | 5 | 133.6 | aboard 5, ran out, still far off 1 |
| 1 | 225.1 s | 8 | over | 0 | 88.2 | lift called off 5, ran out, still far off 3 |
| 1 | 421.1 s | 5 | match over | 1 | – | ran out, still far off 4, aboard 1 |
| 2 | 16.1 s | 8 | 223.5 s | 1 | 207.5 | seat taken away: asked to drive the cargo vehicle 7, aboard 1 |
| 2 | 22.6 s | 2 | over | 0 | 154.3 | ran out, still far off 1, seat taken away: asked to drive the cargo vehicle 1 |
| 2 | 177.6 s | 4 | 324.9 s | 1 | 147.3 | left behind at departure 3, aboard 1 |

## Air assaults

40 opened. Closed as "the air lift fell through": 17, of which 8 with living men standing within 250 m of the drop point (1 landed / 7 left behind 2, 5 landed / 3 left behind 1, 5 landed / 1 left behind 1, 7 landed / 1 left behind 1, 4 landed / 1 left behind 1, 1 landed / 3 left behind 1, 3 landed / 6 left behind 1). Still open at the end: 17. Closed any other way: 6.

Opened again on a flag where an earlier lift had been closed: 8. Within 1 s of a closing by the same side: 6.

| men landed | air assaults | closed as fallen through | flag taken by that side afterwards |
| --- | --- | --- | --- |
| 0 | 20 | 6 | 4 |
| 1-3 | 8 | 5 | 1 |
| 4 or more | 12 | 6 | 4 |

| seed | opened | closed | flag | aircraft | landed | near the drop point | elsewhere | squad centre from it, m | closed as |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 21.6 | 213.6 | 13 | Mali-8 | 5 | 5 | 3 | 902 | the air lift fell through |
| 1 | 29.6 | open | 5 | Mali 26 | 5 | 0 | 8 | 977 | – |
| 1 | 31.6 | open | 1 | Ki 212 | 5 | 1 | 5 | 1069 | – |
| 1 | 35.6 | 366.6 | 7 | Mali-8 | 0 | 0 | 3 | 1639 | stalled: no progress for 112 s (331 s in |
| 1 | 36.1 | open | 13 | PHT-53K GRAND MONARCH | 0 | 0 | 5 | 2292 | – |
| 1 | 37.1 | open | 7 | PHUT-60 RAVEN | 0 | 0 | 3 | 2197 | – |
| 1 | 38 | 225.1 | 6 | PHU-72 SIOUX | 5 | 5 | 1 | 421 | the air lift fell through |
| 1 | 39 | open | 5 | PHU-72 SIOUX | 0 | 0 | 6 | 1451 | – |
| 1 | 135.5 | 202.6 | 0 | Mali-8 | 0 | 0 | 6 | 1857 | the air lift fell through |
| 1 | 136.5 | 309.6 | 11 | Mali-8 | 2 | 0 | 0 | 1017 | the air lift fell through |
| 1 | 225.1 | 375.1 | 11 | PAN-27J TRANSPORT | 0 | 0 | 8 | 1672 | stalled: no progress for 122 s (150 s in |
| 1 | 238.1 | open | 9 | PHUT-60 RAVEN | 1 | 0 | 5 | 2552 | – |
| 1 | 239.1 | 282.1 | 4 | PHU-72 SIOUX | 0 | 0 | 8 | 2548 | the air lift fell through |
| 1 | 240.1 | open | 0 | PHUT-60 RAVEN | 8 | 6 | 3 | 142 | – |
| 1 | 247.1 | 418.1 | 3 | PHU-72 SIOUX | 4 | 0 | 2 | 2462 | the air lift fell through |
| 1 | 326.6 | 369.6 | 13 | Mali-8 | 0 | 0 | 6 | 2923 | the air lift fell through |
| 1 | 378.6 | open | 13 | Mali-8 | 0 | 0 | 9 | 1797 | – |
| 1 | 421.1 | open | 10 | PAN-27J TRANSPORT | 0 | 0 | 5 | 1902 | – |
| 2 | 16.1 | 348.1 | 13 | PAN-27J TRANSPORT | 1 | 1 | 7 | 2172 | the air lift fell through |
| 2 | 22.6 | 177.6 | 13 | Ki 212 | 0 | 0 | 2 | 2523 | the air lift fell through |
| 2 | 23.6 | 183.6 | 5 | Mali 26 | 7 | 7 | 1 | 260 | the air lift fell through |
| 2 | 28.6 | 191.6 | 1 | Mali-8 | 4 | 0 | 4 | 2608 | the air lift fell through |
| 2 | 35.1 | open | 7 | PHU-72 SIOUX | 0 | 0 | 3 | 2171 | – |
| 2 | 35.6 | 306.6 | 7 | Mali-8 | 5 | 4 | 2 | 128 | stalled: no progress for 79 s (271 s in) |
| 2 | 36.1 | open | 6 | PHUT-60 RAVEN | 3 | 0 | 3 | 1173 | – |
| 2 | 37.1 | open | 5 | PHU-72 SIOUX | 0 | 0 | 5 | 1535 | – |
| 2 | 123 | 276.1 | 4 | PHU-72 SIOUX | 4 | 4 | 1 | 391 | the air lift fell through |
| 2 | 124 | 344.1 | 11 | PHU-72 SIOUX | 6 | 6 | 0 | 112 | objective secured; exploiting on to ECHO |
| 2 | 125 | 372.1 | 3 | PHUT-60 RAVEN | 3 | 0 | 2 | 920 | stalled 33 s, lost ~3, closest squad 103 |
| 2 | 177.6 | 475.6 | 13 | Ki 212 | 1 | 1 | 3 | 1889 | the air lift fell through |
| 2 | 183.6 | 346.6 | 11 | Mali-8 | 3 | 3 | 6 | 912 | the air lift fell through |
| 2 | 195.6 | open | 0 | Mali-8 | 0 | 0 | 2 | 2097 | – |
| 2 | 225.6 | 401.6 | 1 | Mali 2 | 1 | 1 | 7 | 1935 | the air lift fell through |
| 2 | 285.6 | 318.6 | 9 | Mali 26 | 0 | 0 | 6 | 1555 | the air lift fell through |
| 2 | 286.6 | open | 5 | Mali-8 | 0 | 8 | 0 | 1587 | – |
| 2 | 306.6 | 404.6 | 2 | Mali-8 | 0 | 0 | 8 | 2037 | the air lift fell through |
| 2 | 326.6 | 416.6 | 12 | Mali-8 | 5 | 5 | 1 | 965 | stalled: no progress for 84 s (90 s in). |
| 2 | 348.1 | open | 13 | PHU-72 SIOUX | 0 | 0 | 6 | 1736 | – |
| 2 | 399.1 | open | 4 | PHU-72 SIOUX | 0 | 0 | 8 | 1348 | – |
| 2 | 404.6 | open | 2 | Mali-8 | 0 | 0 | 2 | 2343 | – |
