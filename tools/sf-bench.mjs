// Special forces raids staged one at a time: a team 320 m from an enemy launcher that stands alone, nobody else within 500 m.
//   clean  they walk in, set a charge and go home      late   as clean, but the team is killed right after the charge is set
//   met    a rifle squad of the enemy stands on their way in at 250 m and sees them
// Printed: when each stage began and how far from the target, when the charge was set, when the operation was closed and why, how far
// the men got from the wreck. Usage: node tools/sf-bench.mjs [--app DIR] [--seeds 1,2] [--scenes clean,late,met] [--seconds 420] [--port N] [--log]
//   (first: npx vite build -c tools/tactic-audit/vite.config.mjs --outDir DIR --emptyOutDir)
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const seeds = opt('seeds', '1,2').split(',').map(Number), scenes = opt('scenes', 'clean,late,met').split(','), seconds = +opt('seconds', 420), port = +opt('port', 5400);
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app', 'dist5') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const one = async (seed, scene) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000);
  page.on('pageerror', (e) => console.log('page error', (e.stack || e.message).slice(0, 400)));
  await page.addInitScript(() => { let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } }); });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  const r = await page.evaluate(({ seed, scene, seconds }) => {
    __dice(seed * 104729 + 7); TA.quiet();
    const g = __game, FO = g.fieldOps, SO = FO.special, S = g.soldiers, V = g.vehicles.list, T = g.map.terrain, R = Math.round;
    const step = (s) => { const end = g.time + s - 0.02; while (g.time < end) { TA.tick(50); g._simulate(0.05); } };
    const auto = SO.contemplate; SO.contemplate = () => {};   // (only the raid staged here)
    step(5);
    const q = FO.squads.find((o) => o.sfName && o.team === 0 && o.alive >= 4), v = V.find((o) => o.alive && o.team !== 0 && ['smerch', 'grad', 'tel', 'mlrs', 'howitzer'].includes(o.def.type)) || V.find((o) => o.alive && o.spawn.team === 1 && ['smerch', 'grad', 'tel', 'howitzer'].includes(o.def.type));
    if (!q || !v) return { err: `team ${!!q} launcher ${!!v}` };
    // a lonely place between two flags of the team's own land
    const F = g.capture.flags, own = F.filter((f) => !f.base).slice().sort((a, b) => Math.hypot(a.x - q.cx, a.z - q.cz) - Math.hypot(b.x - q.cx, b.z - q.cz)), dirs = 12;
    let P = null;
    for (let tries = 0; tries < 400 && !P; tries++) { const f = own[tries % 6], a = Math.random() * 6.28, d = 380 + Math.random() * 250, x = f.x + Math.sin(a) * d, z = f.z + Math.cos(a) * d; const flat = (x, z) => T.inBounds(x, z, 60) && T.height(x, z) > 2 && !g.nav.blocked(x, z);
      if (!flat(x, z) || F.some((o) => Math.hypot(o.x - x, o.z - z) < 370) || !g.nav.sameLandmass(x, z, q.cx, q.cz)) continue; let hx, hz, ok = 0; for (let k = 0; k < dirs; k++) { const b = k * 6.2832 / dirs, X = x + Math.sin(b) * 320, Z = z + Math.cos(b) * 320; if (flat(X, Z) && g.nav.sameLandmass(x, z, X, Z)) { ok++; if (Math.hypot(X - f.x, Z - f.z) < Math.hypot((hx ?? 1e9) - f.x, (hz ?? 1e9) - f.z)) { hx = X; hz = Z; } } } if (ok >= 9) P = { x, z, hx, hz, f }; }
    if (!P) return { err: 'no place' };
    P.f.owner = 0; P.f.v = -1;
    // everybody else within 500 m of either is sent away, and kept away
    const team = []; for (let i = 0; i < q.count; i++) if (S[q.members[i]].alive) team.push(S[q.members[i]]);
    const clear = (keep) => { for (const s of S) if (s && s.alive && !keep.includes(s) && !s.vehicle && Math.hypot(s.pos.x - P.x, s.pos.z - P.z) < 500 && s.team === 1) s.pos.set(P.x + 900, 0, P.z); };
    const put = (s, x, z) => { if (s.vehicle) s.vehicle.exit(s); s.pos.set(x, T.height(x, z), z); s.health = 100; if (s.ai) { s.ai.hasGoal = false; s.ai.target = null; } };
    team.forEach((s, i) => put(s, P.hx + (i % 3) * 3, P.hz + Math.floor(i / 3) * 3)); q.cx = P.hx; q.cz = P.hz; q.vehicle = -1; q.planTime = -100;
    for (const o of v.seats.slice()) if (o) v.exit(o); g.ai.orchestrator.lock(v, true); v.body.setTranslation({ x: P.x, y: T.height(P.x, P.z) + v.def.ride + 0.05, z: P.z }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.teleported(); const veh = v.spawn.team;
    let foes = []; if (scene === 'met') { const e = FO.squads.filter((o) => o.team === 1 && !o.sfName && o.alive >= 6)[0]; const k = 250 / 320, mx = P.x + (P.hx - P.x) * k * 0.6, mz = P.z + (P.hz - P.z) * k * 0.6; for (let i = 0; i < e.count; i++) if (S[e.members[i]].alive) foes.push(S[e.members[i]]); foes.forEach((s, i) => put(s, mx + (i - 3) * 4, mz)); e.order = 5; e.destX = mx; e.destZ = mz; e.destR = 20; e.held = 'bench'; }
    clear(foes);
    // nobody else is on the map, and the ships lie still: a minute's run instead of four
    g.spawnSoldier = () => {}; for (const s of S) if (s && !team.includes(s) && !foes.includes(s)) { if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.respawnTimer = 1e9; }
    g.ships.update = g.ships.fixedUpdate = g.shipCrew.update = g.navalWeapons.update = g.navalAir.update = g.navalAir.fixedUpdate = g.navalAI.update = g.craftOps.update = g.shipRaids.update = g.dockOps.update = g.coastal.update = g.hospital.update = () => {};
    const c = { type: 4, imp: 0.95, worth: 0.95, label: v.def.label, x: P.x, z: P.z, vehicle: v.id, why: '', t: g.time, heli: -1 }; SO.route(q, c); SO.launch(q, c, g.time, g.ai.commanders[0]); const op = q.sfOp; op.waitSlot = -1;
    const out = { launcher: v.def.label, side: veh, men: team.length, stages: [], trail: [], end: null }; const t0 = g.time, log0 = SO.log.length, end = SO.end.bind(SO); let killed = false, was = -1;
    SO.end = (o, t, why, ab) => { if (o === q && !out.end) out.end = { t: R(t - t0), why, struck: !!op.struck, pending: SO.charges.filter((k) => k.v === v).length, alive: team.filter((s) => s.alive).length }; end(o, t, why, ab); };
    g.bus.on('vehicle:destroyed', (x, by) => { if (x === v && out.gone === undefined) { out.gone = R(g.time - t0); out.by = by && team.includes(by) ? 'team' : 'other'; } });
    const shots0 = g.combat.stats.shots || 0; let nextTrail = 0;
    while (g.time - t0 < seconds) {
      v.idleTime = 0; step(1); const t = g.time - t0; clear(foes); const live = team.filter((s) => s.alive && s.squad === q), D = live.map((s) => Math.hypot(s.pos.x - P.x, s.pos.z - P.z));
      if (q.sfOp === op && op.stage !== was) { was = op.stage; out.stages.push(`${was}@${R(t)}(${D.length ? R(Math.min(...D)) : '-'}m)`); }
      if (op.charge && out.charge === undefined) { out.charge = R(t); if (scene === 'late') for (const s of team) if (s.alive) { g.combat.damageSoldier(s, 1e5, foes[0] || null, 0, -1, 0, false, 'BENCH'); if (s.alive) s.alive = false; } }
      if (out.gone !== undefined && t >= nextTrail) { nextTrail = t + 20; out.trail.push(`${R(t)}:${D.map(R).join('/')}`); const w = live.sort((a, b) => Math.hypot(a.pos.x - P.x, a.pos.z - P.z) - Math.hypot(b.pos.x - P.x, b.pos.z - P.z))[0]; if (w) (out.near || (out.near = [])).push(`${w.downed ? 'DOWN ' : ''}${w.prone ? 'prone ' : ''}act ${g.ai.st ? g.ai.st.action[w.id] : '?'} goal ${w.ai && w.ai.hasGoal ? R(Math.hypot(w.ai.goalX - w.pos.x, w.ai.goalZ - w.pos.z)) : '-'} order ${q.order} dest ${R(Math.hypot(q.destX - w.pos.x, q.destZ - w.pos.z))} lead ${q.leader === w.id} duty ${FO.duty.active(w.id, g.time)}`); }
      if (out.gone !== undefined) for (const w of live) { const d = Math.hypot(w.pos.x - P.x, w.pos.z - P.z), k = (w._bd ?? d); w._bd = d; if (d < k - 1.5 || d < 40) (out.back || (out.back = [])).push(`t${R(t)} #${w.id} ${R(d)}m act ${g.ai.st.action[w.id]} goal ${w.ai.hasGoal ? `${R(Math.hypot(w.ai.goalX - P.x, w.ai.goalZ - P.z))}m from wreck` : '-'} ${w.ai.why || ''} order ${q.order} dest ${R(Math.hypot(q.destX - P.x, q.destZ - P.z))} lead ${q.leader} centre ${R(Math.hypot(q.cx - P.x, q.cz - P.z))}`); }
      if (out.end && (out.gone !== undefined || t > out.end.t + 30) && t > out.end.t + 5) break;
    }
    out.log = SO.log.slice(log0 > 60 ? 0 : log0); void auto; return out;
  }, { seed, scene, seconds });
  await page.close(); return r;
};
try {
  const jobs = seeds.flatMap((s) => scenes.map((k) => [s, k])), n = +opt('jobs', 3); let at = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (at < jobs.length) { const [s, k] = jobs[at++], r = await one(s, k); const { log, trail, near, back, ...o } = r; console.log(`seed ${s} ${k}:`, JSON.stringify(o)); if (trail && trail.length) console.log('   nearest men to the wreck (m):', trail.join('  ')); if (args.includes('--log')) { if (back) console.log('    ' + back.slice(0, 60).join('\n    ')); if (near) console.log('   ', near.slice(0, 12).join('\n    ')); for (const l of log || []) console.log('   |', l); } } }));
} finally { await browser.close(); await server.close(); }
