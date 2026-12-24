# Phase E: soak and suites, on 7fa6fba

- Soak, no screen: seeds 1, 2 and 3 for 600 s each: ALL PASS (fingerprints fe79da11e5a9825b, dc840b6ae52f7461, 4b09454fde361a05). No broken numbers,
  nothing under the ground or hanging in the air, no swimmer on land, no operation or boarding without end, no mover stuck past its limit.
- The first round, on 28bb636, failed on seed 3: man 169 stood 95 s against two trees 0.9 m apart, because the way out of last resort took the
  ground under his own feet for open ground. Fixed in 7fa6fba; the limit was not touched.
- Last resorts still used in 30 minutes: 23 men set down a few paces on, 5 hulls set free.
- MAX STEPS 2 and 4: same fingerprint, seeds 1 and 2, 300 s each at 33.3 ms a frame. At this length both caps take the same two
  steps; in longer frames cap 2 lets the battle run slower on purpose, and the two cannot agree.
- `tsc`, `npm test` (smoke, ray seam, drone strike, ai, m5, mm1, m2, biped, gait, naval, floating parts, gun), `transport-test` seeds 3, 4 and 5, `moored-ship-test`, `e2e`: all exit 0.
