# Phase H: special forces

Measured with `tools/sf-funnel.mjs`: whole matches without a screen, judged by where the men and the targets really are and by who really destroyed what, never by the
operation's own label. 25 minutes a match, seeds 1, 2 and 3. The "now" matches were run just before two last small changes (men left behind are only dropped from an
operation that came on foot or by road; a carrier claimed by a landing craft offers no more lifts), and not again after them.

## Result: the rules are in, the raids still nearly always fail

| | Before (b02d160) | Now |
|---|---|---|
| Operations started | 21 | 10 |
| Moved off | 20 | 9 |
| Within 250 m of the target | 8 | 2 |
| At the target | 6 (5 of them prisoner rescues) | 0 |
| **Target done by the team itself** | **0** | **0** |
| Called "objective achieved" by the game | 5, every one wrong: the prisoner was already free or dead | 0 |
| Regular squads aboard their ride | 0 (3 in the 15-minute runs) | 0 |

- **Not better at reaching the target in this comparison.** Fewer operations start (no more rescues of prisoners who are already gone, defended targets count for less), and those that start go for harder targets.
- Two real successes were seen on the way here, on builds that differ a little from this one: a launcher blown up by a charge set by hand (seed 2, t 1295 s) and a flag
  taken with all 8 men home (seed 3). That is 2 in about 85 operations. Do not read more into it than "the chain can be completed".
- Why they fail now: shot down or shot up between 150 and 600 m from the target, by whoever happens to be there (most); the target drives off or is dealt with by others; the
  helicopter is lost.

## What was built

- **Own pool:** a special forces squad gets no regular orders, no garrison, no operation; nobody rides with it. (The two "mixed rides" seen in one trial run were wounded men of both kinds in an
  ambulance. The tool no longer counts ambulances.)
- **Teams are whole:** squads were cut by leader, so a team started the match with anything from 1 to 9 men, and one with two survivors was merged into a rifle squad for good. Now 6 men each.
- **On the way in:** the route goes round where enemies were seen and round their flags; weapons tight unless hit or face to face; a helicopter waits for the whole team; from the drop on foot, with no
  walking back to a carrier.
- **On target:** a rocket when there is a clear line within 260 m, a charge set by hand (5 s beside the hull, 15 s fuse), a time limit for every kind of operation.
- **Way home:** always a stage of its own, to the nearest own flag that is quiet, another way if that is blocked. It counts as won only if the team itself did it and somebody lives.
- **Men who fall or are left at the base** leave the operation. They used to pull the middle of the team kilometres back, and the men at the target turned round.
- An empty vehicle no longer goes back to its pad from under the hands of enemies within 60 m.

## A commander's loss

A battalion whose commander is struck down (killed or lying wounded) gets no attack or move orders, joins no operation and calls no fires for 25 s plus 5 s a squad; the men near him are shaken.

The same battle run twice up to 390 s, then the commanders shot in one and left alone in the other (seed 3, 3 battalions, 10 squads):

| after | squads going forward, untouched | commanders shot | metres a squad in 10 s, untouched | commanders shot |
|---|---|---|---|---|
| 10 s | 4 | 1 | 39 | 34 |
| 20 s | 3 | 1 | 21 | 28 |
| 30 s | 3 | 1 | 32 | 20 |
| 40 s | 3 | 1 | 32 | 12 |
| 50 s | 4 | 3 | 34 | 18 |
| 60 s | 4 | 4 | 24 | 25 |

One seed and 10 squads: enough to show that the penalty is real and passes, not how large it is on average.
