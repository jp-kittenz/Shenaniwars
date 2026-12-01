// Micro-MLP evaluation: the same bots-only match with learning ON (`?simseed=N&learn=1`) and OFF (`?simseed=N&nolearn`)
// across several seeds, comparing what the contract says learning should move: sniper ammo efficiency (rounds per
// sniper kill), medic survival (medic deaths), convoy losses (trucks, supply vehicles and ambulances destroyed), plus
// overall kills / deaths and AI step time. The base simulation is not bit-deterministic (wall-clock path budgets), so
// differences of a few percent are within noise — read the table with that in mind.
// Usage: npm run build && node tools/mlp-eval.mjs [simSeconds=600] [seeds=3,5,7]
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 600);
const seeds = (process.argv[3] || '3,5,7').split(',').map(Number);
const server = await preview({ preview: { port: 4188, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function run(seed, learn) {
  const page = await browser.newPage({ viewport: { width: 480, height: 240 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:4188/?q=low&simseed=${seed}&${learn ? 'learn=1' : 'nolearn'}`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.stop(); g.render.render = () => {};
    const E = (window.__eval = { sniperKills: 0, medicDeaths: 0, convoyLosses: 0, kills: [0, 0], aiT: [] });
    g.bus.on('kill', (a, v) => {
      if (v && v.kind === 'soldier') { E.kills[1 - v.team]++; if (v.role === 2) E.medicDeaths++; }
      if (a && a.kind === 'soldier' && v && a.team !== v.team && a.role === 12) E.sniperKills++;
    });
    g.bus.on('vehicle:destroyed', (v) => { if (v.def.medical || /^(truck|supply|atcst|ost|linza)$/.test(v.def.type || '')) E.convoyLosses++; });
    const upd = g.ai.update.bind(g.ai);
    g.ai.update = (dt) => { const t0 = performance.now(); upd(dt); E.aiT.push(performance.now() - t0); };
  });
  for (let t = 0; t < total; t += 20) await page.evaluate(() => { const g = window.__game; for (let i = 0; i < 600; i++) g._simulate(1 / 30); });
  const r = await page.evaluate(() => {
    const g = window.__game, E = window.__eval;
    let shots = 0;
    for (const s of g.soldiers) if (s.role === 12) for (const w of s.weapons) shots += w.shot | 0;
    const T = E.aiT.slice(60).sort((a, b) => a - b), mean = T.reduce((a, b) => a + b, 0) / Math.max(1, T.length);
    const L = g.learning.report();
    return { sniperShots: shots, sniperKills: E.sniperKills, roundsPerSniperKill: E.sniperKills ? +(shots / E.sniperKills).toFixed(1) : null, medicDeaths: E.medicDeaths,
      convoyLosses: E.convoyLosses, kills: E.kills, aiMean: +mean.toFixed(2), aiP99: +T[Math.floor(T.length * 0.99)].toFixed(2),
      rewards: L.mlp.rewards, meanAbsW2: L.meanAbsW2, meanAbsDoctrine: L.meanAbsDoctrine, multCmd: L.multCmd };
  });
  r.errors = errors.length;
  await page.close();
  return r;
}

const rows = [];
for (const seed of seeds) for (const learn of [false, true]) {
  const r = await run(seed, learn);
  rows.push({ seed, learn, ...r });
  console.log(JSON.stringify({ seed, learn, ...r }));
}
const avg = (learn, k) => { const v = rows.filter((r) => r.learn === learn && r[k] !== null).map((r) => (Array.isArray(r[k]) ? r[k][0] + r[k][1] : r[k])); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null; };
console.log('\nmetric                     OFF       ON');
for (const k of ['roundsPerSniperKill', 'sniperKills', 'medicDeaths', 'convoyLosses', 'kills', 'aiMean', 'aiP99', 'errors']) console.log(`${k.padEnd(24)} ${String(avg(false, k)).padStart(8)} ${String(avg(true, k)).padStart(8)}`);
await browser.close(); await server.close();
