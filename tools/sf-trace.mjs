// SF locating trace: every 10 s, per active op in LOCATING / REPLANNING / IDENTIFYING, where the team is and what
// its members are doing. Usage: npm run build && node tools/sf-trace.mjs [secs] [seed]   (env SF_PORT)
import { preview } from 'vite';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 900), seed = process.argv[3] || '3', port = +(process.env.SF_PORT || 4195);
const server = await preview({ preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
await page.goto(`http://localhost:${port}/?q=low&simseed=${seed}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
await page.evaluate(() => { const g = window.__game; g.stop(); g.render.render = () => {}; });
for (let t = 0; t < total; t += 10) {
  const rows = await page.evaluate(() => {
    const g = window.__game, FO = g.fieldOps, st = g.ai.st || g.ai.engine.st, out = [];
    for (let k = 0; k < 300; k++) g._simulate(1 / 30);
    for (const q of FO.squads) {
      const op = q.sfOp; if (!op || op.stage < 3 || op.stage > 10) continue;
      const acts = {}, mv = [];
      for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (!s || !s.alive) continue; const a = st.action[s.id]; acts[a] = (acts[a] || 0) + 1; mv.push(s.vehicle ? 'V' : s.downed ? 'D' : s.prone ? 'p' : s.crouch ? 'c' : 's'); }
      out.push(`${g.time.toFixed(0)} ${q.sfName} st${op.stage} order${q.order} c(${q.cx.toFixed(0)},${q.cz.toFixed(0)}) route ${op.routeX !== undefined ? Math.hypot(q.cx - op.routeX, q.cz - op.routeZ).toFixed(0) : '-'} tgt ${Math.hypot(q.cx - op.x, q.cz - op.z).toFixed(0)} dest(${q.destX?.toFixed(0)},${q.destZ?.toFixed(0)}) mor ${FO.morale[q.id].toFixed(2)} zone ${g.ai.frontline ? g.ai.frontline.zoneAt(q.team, q.cx, q.cz) : "-"} acts ${JSON.stringify(acts)} ${mv.join('')} heli${op.heli}`);
    }
    return out;
  });
  for (const r of rows) console.log(r);
}
await browser.close(); server.httpServer.close();
