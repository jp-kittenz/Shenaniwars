# AI drones: what they do in a match

Read-only. Three full matches of 600 s (seeds 1-3) on the Batch 1 code, plus a firing bench on an M-90M tank. Tool: `drone-audit.mjs`.
Seeds 1 and 2 were played a second time to record which way each drone missed; both replays matched the first run hit for hit.

## Short answer

- 52 drones launched in three matches: 27 recon, 25 suicide. They destroyed no vehicle outright.
- **They never report to ReconIntelReport.** 0 reports; a recon drone only marks men as easier to see for 12 s.
- **Nobody counters them.** 0 shot down, 0 jammed, 0 netted. Bots carry no counter-drone gear, and bullets cannot hit a drone at all.
- **The 5 m overshoot is not a general rule in live matches.** They miss in every direction. No live drone chose a tank, so for tanks only the bench speaks.
- **Cages: both of your guesses are true.** No drone reached a caged vehicle, and the drone code would not have checked the cage anyway.

## Inventory

| thing | who has it | in a match |
| --- | --- | --- |
| FPV suicide drone | every special forces man, one each; player | 25 launched |
| FPV recon drone | every scout, one each; player | 27 launched |
| FPV bomber, FPV interceptor | player only | never by bots |
| Net gun (35 m), jammer (30 degree cone, 400 m), radar tracker (600 m) | player only, one faction's heavy slot | never by bots |

## From having a drone to launching it (man-seconds, three matches)

| step | suicide | recon |
| --- | --- | --- |
| alive with a drone | 38,875 | 152,353 |
| on foot | 33,346 | 42,054 |
| has a target | 1,662 | 2,379 |
| saw it in the last 4 s | 1,273 | 1,863 |
| target is 60-400 m off: may launch | 439 | 394 |
| too far (over 400 m) | 702 | 1,371 |
| too near (under 60 m) | 132 | 98 |
| launched | 25 drones | 27 drones |

The narrow step is having a target of his own: 5-6 % of the time on foot. He never uses what his squad or the recon board knows, though a drone is the tool for exactly that. Recon men also spend 72 % of their time in vehicles.

## What became of them

- **Suicide, 25:** 13 went off, 10 came back because the target died first, 2 still flying at the end. 12 of 25 were sent after aircraft, which is mostly why they come back.
- **Recon, 27:** 11 still flying at the end, 8 came down, 4 crashed, 3 lost their pilot, 1 came back.

| target of the 13 that went off | how many | distance from its centre | result |
| --- | --- | --- | --- |
| light vehicle (Pananta-R class) | 3 | 1.7-2.0 m, above it | damaged each time, one man killed |
| truck | 1 | 1.9 m, above it | damaged |
| IFV | 5 | 2.8-5.7 m; four on the ground beside or short of it | two scratched, three nothing |
| radar | 1 | 4.8 m, on the ground | nothing |
| aircraft | 2 | 2.4 and 5.2 m | heavy damage |
| man | 1 | 8.2 m, on the ground | nothing |

Along the flight path the five IFV strikes were 5.4, 3.4 and 1.0 m short and 1.6 and 2.8 m long, and up to 3.9 m to the side. All five IFVs were standing still.
One IFV was struck on the hull and still took no measured damage. I have not found out why.
Bench: 24 of 24 went off 4.7-5.0 m beyond the tank's centre, on the ground, no damage.

Damage is all or nothing: under 4 m from the centre a flat 450 points, otherwise only a 5 m blast. It does not go through the armour code.

## Hook into ReconIntelReport

None. The drone sets `spotted = 12` on every living enemy within 90 m, through walls (`utilities.js`, `_mark`). That helps the drone's side see him. No file in `src/ai/` mentions drones and `recon.report` is never called: 0 reports and 0 observations against 15,449 marking passes. 91 men were newly marked across the three matches.

## Cope cages

- 34 cages built in the three matches: 12 heavy tanks, 9 coastal guns, 7 main battle tanks, 6 engineer vehicles.
- Hits on caged vehicles: 69. From above: 0. By a drone: 0. Cages used up: 0. The cage only counts against a hit from above, so none could.
- 9 hits from above happened in all; every one was on a vehicle without a cage.
- `cage` is not checked for drones: a drone strike calls `v.damage(450)`, which goes past `hit()`, the only place that reads it.
- When a hit does come from above, the bench says the cage stops the wrong thing: high explosive 100 % (15 types, 6 of 6 each), shaped charges 0 % (14 types, 380-900 mm). Its +140 mm is too little for any of them.

## For the fix, when you want it

1. Send the strike through `hit()` as a shaped charge from above: then armour and cage both count.
2. Correct the dive, and set the drone off at the hull, not 2.2 m from the centre.
3. Report what a recon drone sees to the recon board; let launchers use the squad's and the board's targets; leave aircraft alone.
4. Give bots a way to see, shoot at and jam drones.
5. Cage against drones: detonate the charge early, not +140 mm.
