// Milestone 4 headless probe: runs a bots-only 100 v 100 match (rendering off) and reports the M4 systems —
// profiles, duties, intel, bonds, medical, battalions, operations, checkpoints, aviation — plus AI step time and
// errors. Usage: npm run build && node tools/m4-report.mjs [simSeconds=240] [simseed]
// Env: M4_OUT=file.json, M4_SCEN=medical|reserves|mayday (M4_SCEN_AT=s), M4_QS=extra query, M4_EVAL=expr, M4_SHOT=x,z,yaw,dist,h,file
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 240);
const server = await preview({ preview: { port: 4186, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:4186/?q=low${process.argv[3] ? '&simseed=' + process.argv[3] : ''}${process.env.M4_QS ? '&' + process.env.M4_QS : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 }).catch((e) => { console.log('LOAD FAILED', errors.slice(0, 3).join('\n')); throw e; });
await page.evaluate(() => {
  const g = window.__game;
  g.stop(); window.__render = g.render.render.bind(g.render); g.render.render = () => {};
  window.__aiT = []; window.__log = [];
  const upd = g.ai.update.bind(g.ai);
  g.ai.update = (dt) => { const t0 = performance.now(); upd(dt); window.__aiT.push(performance.now() - t0); };
  // Per-subsystem AI time (ms total) for the budget check.
  window.__prof = {};
  const wrap = (obj, name, key) => { const f = obj[name].bind(obj); obj[name] = (...a) => { const t0 = performance.now(); const r = f(...a); window.__prof[key] = (window.__prof[key] || 0) + performance.now() - t0; return r; }; };
  wrap(g.ai.battalions, 'tick', 'battalions'); wrap(g.ai.engine, 'perceive', 'perceive'); wrap(g.ai.engine, 'tactical', 'tactical');
  wrap(g.ai.orchestrator, 'update', 'vehicles'); wrap(g.ai.squads, 'update', 'squads'); for (const c of g.ai.commanders) wrap(c, 'think', 'commanders');
  wrap(g.ai.engine, 'processLos', 'los'); for (const a of g.ai.agents) if (a) wrap(a, 'update', 'actuators'); for (const k of ['rebuildGrid', 'updateFrontline', 'updateDanger', 'answerNets']) if (g.ai[k]) wrap(g.ai, k, k); wrap(g.ai.recon, 'decay', 'recon'); wrap(g.ai.radio, 'update', 'radio'); wrap(g.ai.smoke, 'update', 'smoke');
  if (g.floors) wrap(g.floors, 'steer', 'floorSteer');
  if (g.structures && g.structures.platformAt) wrap(g.structures, 'platformAt', 'platformAt');
  if (g.learning) { wrap(g.learning, 'modulate', 'mlpSoldier'); wrap(g.learning, 'commanderAssess', 'mlpCommander'); wrap(g.learning, 'update', 'mlpUpdate'); }
  g.bus.on('ai:op', (team, text) => window.__log.push(`${g.time.toFixed(0)}s [${team === 0 ? 'P' : 'T'}] ${text}`));
});
const t0 = Date.now();
// Scripted scenarios (M4_SCEN=medical): after the opening, wound a Torsa squad near its ambulance.
const scen = process.env.M4_SCEN || '';
const scenAt = +(process.env.M4_SCEN_AT || 60);
for (let t = 0; t < total; t += 20) {
  if (scen && t === scenAt) console.log('SCENARIO', JSON.stringify(await page.evaluate((scen) => {
    const g = window.__game, FO = g.fieldOps;
    if (scen === 'medical') {
      const amb = g.vehicles.list.find((v) => v.def.medical && v.alive && v.seats[0]);
      const q = g.ai.squads.squads.find((q) => q.team === 1 && q.kind === 0 && q.alive >= 5 && !q.sfName && q.vehicle < 0);
      if (!q) return 'no squad';
      const out = [];
      let k = 0;
      for (let i = 0; i < q.count && k < 3; i++) {
        const s = g.soldiers[q.members[i]];
        if (!s.alive || s.vehicle || s.isPlayer) continue;
        s.health = 1; FO.down(s, 'TEST') || (s.downed = true, s.health = 6, FO.downT[s.id] = g.time);
        s.downed = true; FO.downT[s.id] = g.time - (k === 0 ? 39 : 5); out.push(s.id); k++;
      }
      window.__scen = out;
      return { squad: q.id, downed: out, ambulance: amb ? amb.id : -1, ambCrewed: !!amb, at: [q.cx | 0, q.cz | 0] };
    }
    if (scen === 'reserves') { g.ai.commanders[1].importance = 0.9; g.ai.commanders[1].commitReserves(g.time); return 'Torsa reserves committed'; }
    if (scen === 'mayday') {
      const v = g.vehicles.list.find((v) => v.alive && v.def.kind === 'heli' && v.occupied && v.altitude > 15) || null;
      if (!v) return 'no helicopter aloft';
      v.health = v.def.health * 0.2; window.__heli = v.id; return { heli: v.id, type: v.def.type, alt: v.altitude | 0 };
    }
    return 'unknown';
  }, scen)));
  await page.evaluate(() => { const g = window.__game; for (let i = 0; i < 600; i++) g._simulate(1 / 30); });
  if (errors.length) break;
}
const r = await page.evaluate(() => {
  const g = window.__game, FO = g.fieldOps;
  const a = window.__aiT.slice(60).sort((x, y) => x - y);
  const q = (p) => a[Math.min(a.length - 1, Math.floor(a.length * p))] || 0;
  const mean = a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const prof = {};
  for (const s of g.soldiers) prof[s.callsign] = (prof[s.callsign] || 0) + 1;
  const out = { time: g.time, ai: { mean: +mean.toFixed(2), p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2) }, soldiers: g.soldiers.length, callsigns: prof,
    reserves: g.soldiers.filter((s) => s.reserve).length, reservesAlive: g.soldiers.filter((s) => s.reserve && s.alive).length };
  if (FO.duty) out.duties = { offered: Object.fromEntries(FO.duty.stats.offered.map((n, i) => [i, n]).filter((e) => e[1])), worked: Object.fromEntries(FO.duty.stats.worked.map((n, i) => [i, n]).filter((e) => e[1])) };
  if (FO.overwatch) out.overwatch = FO.overwatch.stats;
  if (FO.m4Report) Object.assign(out, FO.m4Report());
  if (g.ai.m4Report) Object.assign(out, g.ai.m4Report());
  out.log = window.__log.slice(-25);
  out.prof = Object.fromEntries(Object.entries(window.__prof).map(([k, v]) => [k, +(v / Math.max(1, window.__aiT.length)).toFixed(3)]));
  if (window.__heli !== undefined) { const v = g.vehicles.list[window.__heli], m = g.ai.orchestrator.manifests[v.id]; out.heli = { alive: v.alive, alt: +v.altitude.toFixed(1), mode: m.mode, csar: !!v.csar || (g.fieldOps.stats.csar || 0) }; }
  if (window.__scen) out.scen = window.__scen.map((id) => { const s = g.soldiers[id]; return { id, alive: s.alive, downed: s.downed, hp: +s.health.toFixed(0), veh: s.vehicle ? s.vehicle.def.type : '', deaths: s.deaths }; });
  return out;
});
console.log(JSON.stringify(r, null, 1));
if (process.env.M4_OUT) (await import('node:fs')).writeFileSync(process.env.M4_OUT, JSON.stringify(r));
if (process.env.M4_SHOT) {
  // M4_SHOT="x,z,yaw,dist,height,file": render one frame from a chase position (visual review).
  const [x, z, yaw, dist, h, file] = process.env.M4_SHOT.split(',');
  await page.setViewportSize({ width: 1200, height: 700 });
  await page.evaluate(([x, z, yaw, dist, h]) => {
    const g = window.__game, cam = g.render.camera, T = g.map.terrain;
    for (const e of document.querySelectorAll('.overlay, #hud')) e.style.display = 'none';
    const X = +x, Z = +z, y = T.height(X, Z);
    cam.position.set(X + Math.sin(+yaw) * +dist, y + +h, Z + Math.cos(+yaw) * +dist); cam.lookAt(X, y + 1, Z);
    g.render.resize && g.render.resize();
    g.chunks.update(0, cam.position, true);
    for (let i = 0; i < 3; i++) window.__render(1 / 30);
  }, [x, z, yaw, dist, h]);
  await page.screenshot({ path: file });
}
if (process.env.M4_EVAL) console.log('EVAL', await page.evaluate(process.env.M4_EVAL));
console.log(`wall ${((Date.now() - t0) / 1000).toFixed(0)} s, errors ${errors.length}`);
for (const e of errors.slice(0, 5)) console.log('ERROR', e.slice(0, 900));
await browser.close(); await server.close();
