// MM1 benchmark (bots only, rendering off): 250 v 250 headless battle. Reports the AI step (median / p95 against the
// 1.75 ms budget), every system's time per simulation step by file, scheduler rates, the active-slot and buffer
// occupancy (soldiers, Micro-MLP slots, ObservationBoard, StimulusEvent rings, battalions, reserves), and errors.
// Usage: npm run build && node tools/mm1-report.mjs [simSeconds=300] [simseed=1] [extra query, e.g. "&learn=1"]
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 300), seed = process.argv[3] || '1', extra = process.argv[4] || '';
const outDir = process.env.MM1_DIST || 'dist';
// Frame rate of the simulated frames (MM1 budget is per 60 Hz frame; MM1_HZ=30 reproduces the M5 method).
const hz = +(process.env.MM1_HZ || 60);
const server = await preview({ build: { outDir }, preview: { port: 4193, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 480, height: 240 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:4193/?q=low&simseed=${seed}${extra}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
await page.evaluate(([split, tc]) => {
  window.__split = split; window.__tierCam = tc;
  const g = window.__game;
  g.stop(); g.render.render = () => {};
  // Time each system's update (by file).
  const T = (window.__T = {}), N = (window.__N = { steps: 0 });
  const wrap = (obj, name, label) => {
    if (!obj || typeof obj[name] !== 'function') return;
    const f = obj[name].bind(obj);
    obj[name] = (...a) => { const t = performance.now(); const r = f(...a); T[label] = (T[label] || 0) + performance.now() - t; return r; };
  };
  // The AI step, timed every frame (median / p95 over all frames after a 30 s warm-up).
  {
    const f = g.ai.update.bind(g.ai), lbl = 'ai/director.ts (AI step)';
    window.__aiFrames = [];
    g.ai.update = (dt) => {
      const t = performance.now(); f(dt); const ms = performance.now() - t;
      T[lbl] = (T[lbl] || 0) + ms; if (g.time > 30) window.__aiFrames.push(ms);
    };
  }
  wrap(g.atc, 'update', 'systems/air-traffic.js');
  wrap(g.nav, 'update', 'systems/navigation.js');
  wrap(g.combat, 'update', 'systems/combat.js');
  wrap(g.vdmg, 'update', 'entities/vehicle-damage.ts');
  wrap(g.voxels, 'update', 'world/voxel-destruction.ts');
  wrap(g.capture, 'update', 'systems/capture.js');
  wrap(g.logistics, 'update', 'systems/logistics.js');
  wrap(g.fieldOps, 'update', 'systems/field-ops.js');
  wrap(g.logisticOps, 'update', 'systems/logistic-ops.js');
  wrap(g.learning, 'update', 'systems/learning.js');
  wrap(g.radioLog, 'update', 'systems/radio-log.js');
  wrap(g.vehicles, 'update', 'systems/vehicles.js');
  wrap(g.fires, 'update', 'systems/fires.js');
  wrap(g.explosions, 'update', 'systems/explosions.js');
  wrap(g.physics, 'step', 'systems/physics.js (Rapier)');
  // M2 systems.
  if (g.ragdoll) wrap(g.ragdoll, 'step', 'physics/active-ragdoll.ts');
  if (g.bipeds) wrap(g.bipeds, 'update', 'physics/biped-tier.ts (whole-body ragdolls)');
  if (g.recoil) wrap(g.recoil, 'update', 'weapons/recoil-solver.ts');
  if (g.anatomy) wrap(g.anatomy, 'update', 'systems/anatomy.ts');
  if (g.staging) wrap(g.staging, 'update', 'systems/respawn-staging.ts');
  if (g.radioDialogue) wrap(g.radioDialogue, 'update', 'ai/radio-dialogue.ts (+ conversation.ts)');
  // Inside the AI step (MM1_SPLIT=1): perception, tactics, LoS, squads, vehicles, commanders, actuators.
  if (window.__split) {
    const ai = g.ai;
    wrap(ai.engine, 'perceive', '  ai: perception-utility perceive');
    wrap(ai.engine, 'tactical', '  ai: perception-utility tactical');
    wrap(ai.engine, 'processLos', '  ai: LoS rays');
    wrap(ai.squads, 'update', '  ai: squad-convoy.ts');
    wrap(ai.orchestrator, 'update', '  ai: vehicle-orchestrator.ts');
    for (const c of ai.commanders) wrap(c, 'think', '  ai: commander.ts think');
    wrap(ai, 'rebuildGrid', '  ai: spatial grid');
    wrap(ai, 'updateFrontline', '  ai: frontline');
    wrap(ai.battalions, 'tick', '  ai: battalion.ts');
    wrap(ai.smokeGrid, 'update', '  ai: smoke grid');
    wrap(ai.tactics, 'update', '  ai: tactics.ts');
    const proto = Object.getPrototypeOf(ai.agents.find((x) => x));
    const au = proto.update;
    proto.update = function (dt) {
      const t = performance.now(), veh = !!this.s.vehicle, drv = veh && this.s.seat === 0; const r = au.call(this, dt);
      const k = drv ? '  ai: ai-agent.js actuators (' + (this.s.vehicle.def.kind === 'ground' ? 'drivers' : 'pilots ' + this.s.vehicle.def.kind) + ')' : veh ? '  ai: ai-agent.js actuators (gunners / riders)' : '  ai: ai-agent.js actuators (on foot)';
      T[k] = (T[k] || 0) + performance.now() - t; return r;
    };
  }
  const sim = g._simulate.bind(g);
  window.__stepMs = [];
  // MM1_TIER=1: the camera rides with an infantryman in the fight, so the whole-body tier runs at full size (24, no budget)
  let rider = null, riderT = 0;
  window.__rider = () => rider && rider.pos;
  const tierCam = () => {
    // every 10 s (or when he is gone): the infantryman closest to an enemy infantryman
    if (!rider || !rider.alive || rider.vehicle || g.time > riderT) {
      riderT = g.time + 10; let best = 1e18;
      const foot = g.soldiers.filter((s) => s.alive && !s.vehicle && !s.reserve && !s.isPlayer && g.bipeds.eligible(s));
      for (const a of foot) for (const b of foot) {
        if (a.team === b.team) continue;
        const d = (a.pos.x - b.pos.x) ** 2 + (a.pos.z - b.pos.z) ** 2;
        if (d < best) { best = d; rider = a; }
      }
    }
  };
  if (window.__tierCam) {
    g.bipeds.maxLive = g.bipeds.liveCap = 24; g.bipeds.budgetMs = 1e9; g.bipeds.log = [];
    const up = g.bipeds.update.bind(g.bipeds);
    g.bipeds.update = (dt, x, z) => up(dt, rider ? rider.pos.x : x, rider ? rider.pos.z : z);
  }
  g._simulate = (dt) => { if (window.__tierCam) tierCam(); const t = performance.now(); sim(dt); N.steps++; window.__stepMs.push(performance.now() - t); };
  window.__aiMs = [];
}, [process.env.MM1_SPLIT === '1', process.env.MM1_TIER === '1']);
const t0 = Date.now();
for (let t = 0; t < total; t += 10) {
  await page.evaluate((hz) => {
    const g = window.__game;
    for (let i = 0; i < 10 * hz; i++) g._simulate(1 / hz);
    window.__aiMs.push(g.ai.stats.ms);
    if (!window.__tierCam) return null;
    // why the soldiers near the camera are (not) whole bodies
    const T = g.bipeds, why = {}, c = window.__rider() || { x: 1e9, z: 1e9 };
    for (const s of g.soldiers) {
      if (!s.alive || (s.pos.x - c.x) ** 2 + (s.pos.z - c.z) ** 2 > 55 * 55) continue;
      const k = T.has(s) ? 'body' : s.isPlayer ? 'player' : s.vehicle ? 'vehicle' : !s.grounded ? 'air' : s.downed ? 'downed' : s.stance === 2 ? 'prone' : s.parachute || s.rappel ? 'rope' : s.transT > 0 ? 'trans' : s.ladder || s.climb ? 'climb' : s.pow ? 'pow' : 'action';
      why[k] = (why[k] || 0) + 1;
    }
    return { t: Math.round(g.time), live: T.stats.live, hits: T.stats.hits, kills: T.stats.kills, why };
  }, hz).then((x) => { if (x) console.log('tier', JSON.stringify(x)); });
}
const r = await page.evaluate(() => {
  const g = window.__game, ai = g.ai, B = ai.board;
  const soldiers = g.soldiers, active = soldiers.filter((s) => !s.reserve).length, reserves = soldiers.filter((s) => s.reserve).length;
  const committed = soldiers.filter((s) => s.reserve && s.committed).length;
  const bn = ai.battalions;
  const bnSide = [0, 1].map((t) => { let n = 0; for (let i = 0; i < bn.active.length; i++) if (bn.active[i] && bn.team[i] === t) n++; return n; });
  const obsUsed = [0, 1].map((t) => { let n = 0; B.each(t, g.time, 1e9, () => { n++; }); return n; });
  const L = g.learning;
  return {
    t: g.time, steps: window.__N.steps, T: window.__T, aiMs: window.__aiMs, aiFrames: window.__aiFrames, stepMs: window.__stepMs,
    stats: ai.stats, active, reserves, committed, alive: [0, 1].map((t) => soldiers.filter((s) => s.team === t && s.alive).length),
    bnSide, bnStats: bn.stats, obsUsed, obsCap: B.cap ? B.cap / 2 : null, mlp: L ? { enabled: L.enabled, eligible: L.stats.eligible, modulated: L.stats.modulated } : null,
    flags: g.capture.flags.filter((f) => !f.base).map((f) => f.owner), tickets: g.capture.tickets, cap: g.capability ? { ...g.capability } : null, sync: g.syncReport || null, nav: g.navStats || null, spawnDeferred: g.vehicles.spawnDeferred || 0, rag: g.ragdoll ? { ...g.ragdoll.stats } : null, tier: g.bipeds ? { ...g.bipeds.stats, B: { ...g.bipeds.B.stats } } : null,
    kills: [0, 1].map((t) => soldiers.filter((s) => s.team !== t && !s.alive).length),
  };
});
const sorted = (a) => a.slice().sort((x, y) => x - y), q = (a, p) => a.length ? sorted(a)[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;
console.log(`250v250 MM1 report — ${r.t.toFixed(0)} s simulated in ${((Date.now() - t0) / 1000).toFixed(0)} s wall, ${r.steps} frames at ${hz} Hz`);
console.log(`soldiers: ${r.active} active + ${r.reserves} reserves (${r.committed} committed); alive ${r.alive.join(' / ')}`);
console.log(`AI step per frame (${r.aiFrames.length} frames after 30 s): median ${q(r.aiFrames, 0.5).toFixed(2)} ms, mean ${(r.aiFrames.reduce((a, b) => a + b, 0) / Math.max(1, r.aiFrames.length)).toFixed(2)} ms, p95 ${q(r.aiFrames, 0.95).toFixed(2)} ms (budget 1.75 median)`);
console.log(`whole simulation step: median ${q(r.stepMs, 0.5).toFixed(2)} ms, p95 ${q(r.stepMs, 0.95).toFixed(2)} ms`);
console.log(`scheduler: perception ${r.stats.perceptionHz?.toFixed(0)} Hz, tactical ${r.stats.tacticalHz?.toFixed(0)} Hz, rays ${r.stats.raysHz?.toFixed(0)} Hz, LoS queue ${r.stats.losQueue}`);
console.log('per system, ms per simulation step:');
for (const [k, v] of Object.entries(r.T).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(34)} ${(v / r.steps).toFixed(3)}`);
console.log(`battalions active per side: ${r.bnSide.join(' / ')} (cap 8 / 8); ObservationBoard records in use: ${r.obsUsed.join(' / ')} (cap ${r.obsCap} / ${r.obsCap})`);
console.log(`Micro-MLP: ${JSON.stringify(r.mlp)}; flags ${r.flags.map((o) => (o < 0 ? '·' : o ? 'T' : 'P')).join('')}; tickets ${r.tickets.map(Math.round).join(' / ')}`);
if (r.cap) console.log(`destructive capability: ${JSON.stringify(r.cap)}`);
if (r.sync) console.log(`startup geometry sync: ${JSON.stringify(r.sync)}`);
console.log(`flow: bridge yields ${r.nav && r.nav.bridgeYields || 0} (timeouts ${r.nav && r.nav.bridgeYieldTimeouts || 0}), spawn deferrals ${r.spawnDeferred}`);
if (process.env.MM1_TIER_PROBE) {
  // the ground and walls the whole-body tier sees around each fall: a 0.25 m grid, 2 m around
  const P = await page.evaluate(() => {
    const g = window.__game, T = g.bipeds, o = new Float64Array(3), out = [];
    for (const e of T.log.filter((e) => e.kind === 'fall').slice(0, 6)) {
      const [px, py, pz] = e.pos, hs = {}; let walls = 0, n = 0;
      for (let dx = -2; dx <= 2; dx += 0.25) for (let dz = -2; dz <= 2; dz += 0.25) {
        T.ground(px + dx, pz + dz, py + 0.1, o); const h = Math.round(o[0] * 100) / 100; hs[h] = (hs[h] || 0) + 1; n++;
        T.cur = { pos: { y: py } }; if (T.wall(px + dx, py + 0.9, pz + dz, 0.12, o)) walls++;
      }
      out.push({ t: e.t, pos: e.pos, terrain: Math.round(g.map.terrain.height(px, pz) * 100) / 100, heights: hs, wallCells: walls, cells: n });
    }
    T.cur = null;
    return out;
  });
  for (const p of P) console.log('probe', JSON.stringify(p));
}
if (process.env.MM1_TIER_LOG) { const L = await page.evaluate(() => window.__game.bipeds.log); (await import('node:fs')).writeFileSync(process.env.MM1_TIER_LOG, JSON.stringify(L, null, 0).replace(/},{/g, '},\n{')); }
if (r.tier) console.log(`whole-body tier: ${r.tier.live} live / cap ${r.tier.cap}, ${r.tier.corpses} corpses, admits ${r.tier.admits}, desync snaps ${r.tier.snaps}, hits ${r.tier.hits}, deaths ${r.tier.kills}, falls ${r.tier.B.falls}, get-ups ${r.tier.B.getups}`);
if (r.rag) console.log(`active ragdoll: ${r.rag.balancing} balancing (${r.rag.full} full / ${r.rag.proxy} proxy), hits ${r.rag.hits}, stumbles ${r.rag.stumbles}, footfalls ${r.rag.footfalls}, landings ${r.rag.landings}`);
console.log(errors.length ? `errors (${errors.length}): ${errors.slice(0, 3).join('\n')}` : 'no errors');
await browser.close(); await server.close();
