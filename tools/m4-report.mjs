// Milestone 4 headless probe: runs a bots-only 100 v 100 match (rendering off) and reports the M4 systems —
// profiles, duties, intel, bonds, medical, battalions, operations, checkpoints, aviation — plus AI step time and
// errors. Usage: npm run build && node tools/m4-report.mjs [simSeconds=240] [seed]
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
await page.goto(`http://localhost:4186/?q=low${process.argv[3] ? '&seed=' + process.argv[3] : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 });
await page.evaluate(() => {
  const g = window.__game;
  g.stop(); g.render.render = () => {};
  window.__aiT = []; window.__log = [];
  const upd = g.ai.update.bind(g.ai);
  g.ai.update = (dt) => { const t0 = performance.now(); upd(dt); window.__aiT.push(performance.now() - t0); };
  g.bus.on('ai:op', (team, text) => window.__log.push(`${g.time.toFixed(0)}s [${team === 0 ? 'P' : 'T'}] ${text}`));
});
const t0 = Date.now();
for (let t = 0; t < total; t += 20) {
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
  return out;
});
console.log(JSON.stringify(r, null, 1));
console.log(`wall ${((Date.now() - t0) / 1000).toFixed(0)} s, errors ${errors.length}`);
for (const e of errors.slice(0, 5)) console.log('ERROR', e.slice(0, 900));
await browser.close(); await server.close();
