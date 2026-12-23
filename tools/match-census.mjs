// Whole matches without a screen, only counting: what the special-forces teams did, and what the ground hulls did.
// Usage: node tools/match-census.mjs [--app DIR] [--seeds 1,2] [--seconds 900] [--port N] [--out FILE]
//   (DIR: npx vite build -c tools/tactic-audit/vite.config.mjs --outDir DIR --emptyOutDir)
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const seeds = opt('seeds', '1,2').split(',').map(Number), seconds = +opt('seconds', 900), port = +opt('port', 5140);
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app', 'dist5') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const all = [];
try {
  for (const seed of seeds) {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000);
    await page.addInitScript(() => { let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
      Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } }); });
    await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`);
    await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
    await page.evaluate((seed) => {
      __dice(seed * 104729 + 7); TA.quiet();
      const g = __game, FO = g.fieldOps, SO = FO.special || FO.sf || FO.specialOps || Object.values(FO).find((x) => x && x.contemplate), O = g.ai.orchestrator, L = g.vehicles.list, S = g.soldiers;
      const X = window.CENSUS = { sf: [], raids: [], leaks: { opId: 0, garrison: 0, shared: 0 }, hulls: {}, series: [], want: { asks: 0, ground: 0, none: 0, noneIfvApc: 0, idleFar: 0, defAsks: 0, defNone: 0 }, sfTeams: [] };
      for (const q of FO.squads) if (q.sfName) X.sfTeams.push({ name: q.sfName, team: q.team, men: q.alive });
      // ---- special forces: one row per operation, filled in as it goes
      const rows = new Map(), launch = SO.launch.bind(SO), end = SO.end.bind(SO);
      SO.launch = (q, c, time, cmd) => { launch(q, c, time, cmd); const op = q.sfOp; const r = { t: time, team: q.team, squad: q.sfName, type: op.kind, target: op.label, why: op.reason, men0: q.alive, dist0: Math.round(op.dist0), stages: [], minDist: 1e9, inserted: false, menIn: 0, reached: false, shots: 0, strike: false, stalls: 0, fallbacks: [], kills0: 0, enemy: 0 };
        for (let i = 0; i < q.count; i++) r.kills0 += S[q.members[i]].kills || 0; r.q = q.id; rows.set(op, r); X.sf.push(r); };
      SO.end = (q, time, why, aborted) => { const op = q.sfOp, r = rows.get(op);
        if (r) { r.tEnd = time; r.end = why; r.aborted = aborted; r.men1 = q.alive; r.done = !!op.done; r.walkedHome = SO.home(q, q.cx, q.cz); let k = 0; for (let i = 0; i < q.count; i++) k += S[q.members[i]].kills || 0; r.kills = k - r.kills0;
          const v = op.vehicle !== undefined ? L[op.vehicle] : null, m = op.victim !== undefined ? S[op.victim] : null;
          r.targetAlive = v ? v.alive : m ? m.alive : null; r.targetKiller = r.strike ? 'charge laid by the team' : r.done && (v || m) ? r.killer || 'someone else, or unknown' : ''; }
        end(q, time, why, aborted); r && (r.aliveAfter = q.alive); };
      g.bus.on('kill', (by, victim) => { for (const [op, r] of rows) if (op.victim !== undefined && victim && victim.id === op.victim && r.tEnd === undefined) r.killer = by && by.squad && by.squad.id === r.q ? 'the team' : 'someone else'; });
      // ---- ground hulls
      const ground = L.filter((v) => v.def.kind === 'ground' && !v.def.static && v.spawn), seats = (v) => v.def.seats.filter((x) => x.role === 'passenger').length;
      const CLASS = (v) => { const a = O.manifests[v.id].archetype; return ['MBT', 'HT', 'LT', 'APC', 'IFV', 'TRUCK', 'SUPPLY', 'MLRS', 'HOWITZER', 'SAM', 'SPAAG', '', '', '', '', 'TURRET', '', 'MEDEVAC'][a]; };
      const H = X.hulls; for (const v of ground) { H[v.id] = { type: v.def.type, label: v.def.label, side: v.spawn.team, cls: CLASS(v), seats: seats(v), swims: !!(v.def.amphib || v.def.amphibious || v.def.swims), site: v.spawn.site || '', haul: 0, moving: 0, crewed: 0, idle: 0, home: 0, dead: 0, trips: 0, looks: 0, _had: 0 }; }
      X.total = L.length; X.kinds = {}; for (const v of L) { const k = `${v.spawn ? v.spawn.team : '-'}|${v.def.kind}${v.def.static ? ' static' : ''}`; X.kinds[k] = (X.kinds[k] || 0) + 1; }
      const ORDER_AIRLIFT = 6;
      const HAUL = new Set(['APC', 'IFV', 'TRUCK']);
      let next = 0;
      X.check = () => {
        const time = g.time; if (time < next) return; next = time + 1;
        for (const q of FO.squads) {
          if (!q.sfName) continue;
          if (q.opId >= 0) X.leaks.opId++; if (q.garrison >= 0) X.leaks.garrison++;
          if (q.navalRaid && !q._seenRaid) { q._seenRaid = q.navalRaid; X.raids.push({ t: time, team: q.team, squad: q.sfName, men: q.alive }); } else if (!q.navalRaid) q._seenRaid = null;
          for (const man of O.manifests) if ((man.squadId === q.id || man.insertSquad === q.id) && man.pool.length) { X.leaks.shared++; if (!man._told) { man._told = 1; (X.leaks.how || (X.leaks.how = [])).push({ t: Math.round(time), hull: L[man.vehicleId].def.label, sf: q.sfName, raid: !!q.navalRaid, op: !!q.sfOp, squadId: man.squadId, insertSquad: man.insertSquad, me: q.id, pool: man.pool.slice(), exclusive: man.exclusive, mode: man.mode }); } }
          const op = q.sfOp, r = op && rows.get(op); if (!r) continue;
          const st = SO.recordOf(q, op).stage; if (r.stages[r.stages.length - 1] !== st) r.stages.push(st);
          const d = Math.hypot(q.cx - op.x, q.cz - op.z); r.minDist = Math.min(r.minDist, d); if (op.inserted && !r.inserted) { r.inserted = true; r.menIn = q.alive; } if (d < 70) r.reached = true;
          if (op.heli >= 0) r.air = true;
          const sit = SO._s2; if (sit) r.enemy = Math.max(r.enemy, +sit[0].toFixed(1));
          const ch = FO.stats.sfStrikes; if (r.ch === undefined) r.ch = ch; else if (ch > r.ch) { r.ch = ch; if (d < 60) r.strike = true; }
          for (let i = 0; i < q.count; i++) { const s = S[q.members[i]]; if (s.alive && s.ai && s.ai.fireMode && s.ai.target) { r.shots++; break; } }
        }
        const row = { t: Math.round(time), haul: {}, crewed: {}, idleHome: {} };
        for (const v of ground) {
          const h = H[v.id], man = O.manifests[v.id]; h.looks++;
          if (!v.alive) { h.dead++; h._had = 0; continue; }
          const pax = v.seats.filter((s, i) => s && v.def.seats[i].role === 'passenger').length, home = v.spawn && Math.hypot(v.pos.x - v.spawn.x, v.pos.z - v.spawn.z) < 25, key = `${h.side}|${h.cls}`;
          if (pax) h.haul++; if (!h._had && pax >= 2 && Math.abs(v.speed) > 2) { h.trips++; h._had = 1; } if (!pax) h._had = 0;
          if (Math.abs(v.speed) > 1) h.moving++; if (v.seats[0]) h.crewed++; if (home) h.home++; if (!v.seats[0] && home) h.idle++;
          if (HAUL.has(h.cls)) { if (pax) row.haul[key] = (row.haul[key] || 0) + 1; if (v.seats[0]) row.crewed[key] = (row.crewed[key] || 0) + 1; if (!v.seats[0] && home) row.idleHome[key] = (row.idleHome[key] || 0) + 1; }
        }
        X.series.push(row);
        // a squad of a ground operation (or a defence) with over 350 m to walk and no ride: is there an IFV / APC of its side it could have had?
        if (Math.round(time) % 10 === 0) for (const c of g.ai.commanders) for (const op of c.ops) {
          if (!op.active) continue;
          for (let i = 0; i < op.nsq; i++) {
            const q = g.ai.squads.squads[op.squads[i]]; if (!q || q.kind !== 0 || q.alive < 3 || q.vehicle >= 0 || q.order === ORDER_AIRLIFT) continue;
            if (Math.hypot(op.tx - q.cx, op.tz - q.cz) < 350) continue; const def = q.objective && q.objective.owner === q.team; X.want.asks++; if (def) X.want.defAsks++;
            let any = 0, arm = 0, near = 0;
            for (const v of ground) { const h = H[v.id], man = O.manifests[v.id]; if (h.side !== q.team || !v.alive || !HAUL.has(h.cls) || man.squadId >= 0 || (v.occupied && v.team !== q.team)) continue; const free = !v.seats.some((s, k) => s && v.def.seats[k].role === 'passenger'); if (!free) continue; const d = Math.hypot(v.pos.x - q.cx, v.pos.z - q.cz); any++; if (h.cls !== 'TRUCK') { arm++; if (d < 400) near++; } }
            if (!any) X.want.none++; if (!arm) { X.want.noneIfvApc++; if (def) X.want.defNone++; } else if (!near) X.want.idleFar++;
          }
        }
      };
    }, seed);
    for (let t = 0; t < seconds; t += 10) await page.evaluate(() => { const g = __game, end = g.time + 9.98; while (g.time < end && g.mode !== 'over') { TA.tick(50); g._simulate(0.05); CENSUS.check(); } });
    const r = await page.evaluate(() => { const X = CENSUS; delete X.check; for (const r of X.sf) { r.running = r.tEnd === undefined; } const raids = Object.values(__game.ships || {}).concat(Object.values(__game)).find((o) => o && o.stats && o.stats.docs && o.raids) || null; return { ...X, raidStats: raids && raids.stats, sfStats: __game.fieldOps.special.report(), time: __game.time }; });
    r.seed = seed; all.push(r); await page.close();
    console.log(`seed ${seed}: ${Math.round(r.time)} s, ${r.sf.length} special operations, ${r.raids.length} ship raids, ${r.total} vehicles`);
  }
} finally { await browser.close(); await server.close(); }
if (opt('out')) writeFileSync(opt('out'), JSON.stringify(all));
