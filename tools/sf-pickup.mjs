// Is a special forces team fetched that cannot walk home? It is put 2,200 to 2,500 m from its base, its three ways home used up, and asks
// for a helicopter. No enemy is on the map: this tests the pickup, not the flight under fire. Printed: when a call was taken, by whom, when
// they were aboard, when and how the operation was closed, how many were home.
// Usage: node tools/sf-pickup.mjs [--app DIR] [--seeds 1,2] [--seconds 600] [--port N]
//   (first: npx vite build -c tools/tactic-audit/vite.config.mjs --outDir DIR --emptyOutDir)
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const port = +opt('port', 5450), seconds = +opt('seconds', 600);
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app', 'dist5') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const one = async (seed) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000);
  page.on('pageerror', (e) => console.log('page error', (e.stack || e.message).slice(0, 400)));
  await page.addInitScript(() => {
    let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } });
  });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  const r = await page.evaluate(({ seed, seconds }) => {
    __dice(seed * 104729 + 7); TA.quiet();
    const g = __game, FO = g.fieldOps, SO = FO.special, S = g.soldiers, T = g.map.terrain, R = Math.round, orch = g.ai.orchestrator;
    const step = (s) => { const end = g.time + s - 0.02; while (g.time < end) { TA.tick(50); g._simulate(0.05); } };
    SO.contemplate = () => {};
    const spawn = g.spawnSoldier.bind(g); g.spawnSoldier = (s, ...a) => (s.team === 1 ? undefined : spawn(s, ...a));
    for (const s of S) if (s && s.team === 1) { if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.respawnTimer = 1e9; }
    for (const s of g.ships.list) if (s.team === 1) s.sunk = true;
    step(60);   // (crews in their aircraft)
    const q = FO.squads.find((o) => o.sfName && o.team === 0 && o.alive >= 4), base = g.capture.flags.find((f) => f.base && f.owner === 0) || { x: q.cx, z: q.cz };
    let P = null;
    for (let k = 0; k < 4000 && !P; k++) { const a = Math.random() * 6.28, d = 2200 + Math.random() * 300, x = base.x + Math.sin(a) * d, z = base.z + Math.cos(a) * d; if (T.inBounds(x, z, 120) && T.height(x, z) > 2 && T.slope(x, z) < 0.15 && !g.nav.blocked(x, z) && !g.capture.flags.some((f) => Math.hypot(f.x - x, f.z - z) < 300)) P = { x, z }; }
    if (!P) return { err: 'no place' };
    const team = []; for (let i = 0; i < q.count; i++) if (S[q.members[i]].alive) team.push(S[q.members[i]]);
    team.forEach((s, i) => { if (s.vehicle) s.vehicle.exit(s); const x = P.x + (i % 3) * 3, z = P.z + Math.floor(i / 3) * 3; s.pos.set(x, T.height(x, z), z); if (s.ai) s.ai.hasGoal = false; });
    q.cx = P.x; q.cz = P.z; q.vehicle = -1; q.planTime = -100;
    const c = { type: 4, imp: 0.95, worth: 0.95, label: 'staged', x: P.x + 200, z: P.z, vehicle: 0, why: '', t: g.time, heli: -1 };
    SO.route(q, c); SO.launch(q, c, g.time, g.ai.commanders[0]); const op = q.sfOp; op.waitSlot = -1; op.heli = -1; op.exTries = 3; op.stalled = 'staged'; op.stage = 13; op.stageT = g.time; op.bestD = 1e9; op.bestT = g.time; SO.exfil(q, op); SO.enter(q, op, g.time);
    const t0 = g.time, out = { men: team.length, fromBase: R(Math.hypot(P.x - base.x, P.z - base.z)), calls: 0 }, end = SO.end.bind(SO), seen = new Set();
    SO.end = (o, t, why, ab) => { if (o === q && !out.end) out.end = { t: R(t - t0), why }; end(o, t, why, ab); };
    while (g.time - t0 < seconds && !(out.end && (out.homeT !== undefined || g.time - t0 > out.end.t + 60))) {
      step(1); const t = R(g.time - t0);
      for (const m of g.ai.radio.messages) if (m.type === 5 && m.senderSquad === q.id && m.time >= t0) { if (!seen.has(m.id)) { seen.add(m.id); out.calls++; } if (m.state === 2 && out.taken === undefined) { out.taken = t; const v = g.vehicles.list[m.claimedBy]; out.by = v.def.type; out.heliOff = R(Math.hypot(v.pos.x - m.x, v.pos.z - m.z)); } }
      const up = team.filter((s) => s.alive && s.vehicle).length; if (up * 2 > team.length && out.aboard === undefined) out.aboard = t;
      const home = team.filter((s) => s.alive && g.capture.flags.some((f) => f.owner === 0 && Math.hypot(f.x - s.pos.x, f.z - s.pos.z) < 90)).length; if (home * 2 > team.length && out.homeT === undefined) out.homeT = t; out.home = home;
    }
    out.alive = team.filter((s) => s.alive).length; return out;
  }, { seed, seconds });
  await page.close(); return r;
};
try { await Promise.all(opt('seeds', '1,2').split(',').map(Number).map(async (s) => console.log(`seed ${s}:`, JSON.stringify(await one(s))))); } finally { await browser.close(); await server.close(); }
