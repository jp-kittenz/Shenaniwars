# Tactic audit

Checks the 25 tactics of `src/ai/tactics.ts` against what happens on the ground. Nothing under `src/` is changed: the game's
own squads, combat and navigation run headless (50 ms steps, nothing drawn), a recorder listens, and the checks look only at
positions, speeds, facings, shots, blasts and smoke, never at the game's labels.

```sh
OUT=/tmp/tactic-audit
npx vite build -c tools/tactic-audit/vite.config.mjs --outDir $OUT/app --emptyOutDir
node tools/tactic-audit/run.mjs --out $OUT --arena urban --seed 1        # urban | lane | choke | corridor | ridge | full (the island, 600 s)
node tools/tactic-audit/run.mjs --out $OUT --arena full --seed 1 --seconds 420 --pin 0,1   # strategies held fixed (west, east)
node tools/tactic-audit/analyze.mjs --out $OUT                           # report.md, results.json
node tools/tactic-audit/sheets.mjs --out $OUT                            # sheets/*.png, war-dots.html (replay)
node tools/tactic-audit/strategy-count.mjs --out $OUT --seed 2             # would another strategy change a commander's choice?
node tools/tactic-audit/cage-receipt.mjs --out $OUT                      # cope cage: scene and picture before / after
node tools/tactic-audit/cage-count.mjs --out $OUT --seed 1               # cages finished in a 10-minute match
node tools/tactic-audit/load-trace.mjs --out $OUT --seed 1 --seconds 480     # every squad that books a ride, man by man (then load-report.mjs --in $OUT: loads.md)
node tools/tactic-audit/garage-receipt.mjs --out $OUT                    # men stuck behind the garage wall, pictured
```

The same seed gives the same battle, bit for bit (`run ...` at the end of each line is its fingerprint).

- **Real**: at least half of the claimed stretches have the tactic's shape (`checks.mjs`, thresholds on the generous side).
- **Ghost Label**: claimed, but mostly without the shape.
- **Never Fire**: never claimed in any run. The sheet then shows the nearest thing to it that was found.

"Same shape unclaimed" is how often the shape turns up when nobody claims it: what a pass is worth. The seven strategies are
judged by one figure each, a side holding the strategy for a whole match against the same side holding the others.
Arena men do not respawn; ships, the hospital and coastal guns are switched off there, and left on in the full matches.

## Later additions

- `tank-drill.mjs`: drives a tank at a squad in the middle of its drill. `--brief`: the tank comes unarmed for 10 s and goes; do the men, the rocket men above all, come back to the squad? `sheets.mjs --out DIR` then draws the scene chosen with `--trial`.
- `drone-audit.mjs`: AI drones over a full match (`--seed N`), or drones and top attack against a tank with and without a cage (`--bench`).
- Reports: `batch1.md` (before and after SquadPlay Batch 1), `boarding.md` (why part-empty loads leave; tables in `loads.md`), `drones.md`.
