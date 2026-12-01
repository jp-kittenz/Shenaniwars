// Milestone 5 probe (bots only, rendering off): ballistics outcomes, module damage, indirect fire, explosions,
// investigation, environment, cover / voxels / trenches, plus AI step time (median / p95) and per-system costs.
// Usage: npm run build && node tools/m5-report.mjs [simSeconds=300] [simseed]   (M5_OUT=file.json)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 300);
const server = await preview({ preview: { port: 4197, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 480, height: 240 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 3).join(' ')));
await page.goto(`http://localhost:4197/?q=low${process.argv[3] ? '&simseed=' + process.argv[3] : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 });
await page.evaluate(() => {
  const g = window.__game; g.stop(); g.render.render = () => {};
  window.__aiT = []; window.__prof = {};
  const upd = g.ai.update.bind(g.ai);
  g.ai.update = (dt) => { const t0 = performance.now(); upd(dt); window.__aiT.push(performance.now() - t0); };
  const wrap = (obj, name, key) => { if (!obj || !obj[name]) return; const f = obj[name].bind(obj); obj[name] = (...a) => { const t0 = performance.now(); const r = f(...a); window.__prof[key] = (window.__prof[key] || 0) + performance.now() - t0; return r; }; };
  wrap(g.combat, 'update', 'combat.update');
  wrap(g.combat, '_hitscan', 'combat.hitscan');
  wrap(g.vdmg, 'update', 'vdmg.update');
  wrap(g.vdmg, 'hit', 'vdmg.hit');
  for (const k of ['smokeGrid', 'stimuli', 'coverGrid', 'voxels', 'trenches', 'indirect', 'plumes']) { const o = g[k]; if (o && o.update) wrap(o, 'update', k + '.update'); }
  window.__kills = { soldiers: [0, 0], vehicles: [0, 0], causes: {} };
  g.bus.on('kill', (a, v, cause) => { if (v && v.kind === 'soldier') { window.__kills.soldiers[v.team]++; const k = cause || '?'; window.__kills.causes[k] = (window.__kills.causes[k] || 0) + 1; } });
  g.bus.on('vehicle:destroyed', (v) => { window.__kills.vehicles[v.team]++; });
});
const t0 = Date.now();
for (let t = 0; t < total; t += 10) await page.evaluate(() => { const g = window.__game; for (let i = 0; i < 300; i++) g._simulate(1 / 30); });
const r = await page.evaluate(() => {
  const g = window.__game, a = window.__aiT.slice().sort((x, y) => x - y), q = (p) => a[Math.min(a.length - 1, Math.floor(p * a.length))] || 0;
  const per = (k) => +((window.__prof[k] || 0) / Math.max(1, window.__aiT.length)).toFixed(4);
  const modRed = {}; const names = ['ENGINE', 'TRANSMISSION', 'TRACKS', 'TURRET_RING', 'GUN', 'AMMO_RACK', 'FUEL', 'OPTICS', 'MAIN_ROTOR', 'TAIL_ROTOR', 'TURBINE', 'CONTROL'];
  if (g.vdmg) g.vdmg.byModuleRed.forEach((n, i) => { if (n) modRed[names[i]] = n; });
  const pick = (o) => o ? JSON.parse(JSON.stringify(o.stats || {})) : null;
  return {
    time: Math.round(g.time), soldiers: g.soldiers.length, alive: [0, 1].map((t) => g.soldiers.filter((s) => s.team === t && s.alive).length),
    ai: { p50: +q(0.5).toFixed(3), p95: +q(0.95).toFixed(3), mean: +(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(3) },
    prof: Object.fromEntries(Object.keys(window.__prof).map((k) => [k, per(k)])),
    combat: pick(g.combat), vdmg: pick(g.vdmg), modRed, orch: g.ai.orchestrator ? { bailCookoff: g.ai.orchestrator.stats.bailCookoff, radarMasked: g.ai.orchestrator.stats.radarMasked, opticsBlind: g.ai.orchestrator.stats.opticsBlind, smokePainted: g.ai.orchestrator.stats.smokePainted, smokeMkill: g.ai.orchestrator.stats.smokeMkill, mayday: g.ai.orchestrator.stats.mayday, fireShifted: g.ai.orchestrator.stats.fireShifted, fireAborts: g.ai.orchestrator.stats.fireAborts } : null,
    indirect: pick(g.indirect), explosions: pick(g.explosions), smokeGrid: pick(g.smokeGrid), stimuli: pick(g.stimuli), coverGrid: pick(g.coverGrid), voxels: pick(g.voxels), trenches: pick(g.trenches), plumes: pick(g.fires),
    tactics: g.ai.tactics ? pick(g.ai.tactics) : null, kills: window.__kills, tickets: g.capture.tickets,
  };
});
r.wallSeconds = Math.round((Date.now() - t0) / 1000);
console.log(JSON.stringify(r, null, 1));
console.log('errors', errors.length, errors.slice(0, 3).join(' | '));
if (process.env.M5_OUT) writeFileSync(process.env.M5_OUT, JSON.stringify(r));
await browser.close(); await server.close();
