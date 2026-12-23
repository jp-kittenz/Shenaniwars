// How often do sappers finish a cope cage? A whole match, nothing drawn, the same battle as run.mjs --arena full --seed N.
// Usage: node tools/tactic-audit/cage-count.mjs --seed N --out DIR [--seconds 600] [--port N]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, seed = +opt('seed', 1), out = opt('out', '/tmp/tactic-audit'), seconds = +opt('seconds', 600);
const port = +opt('port', 4500 + seed), server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: `${out}/app` }, preview: { port, strictPort: true }, logLevel: 'error' }), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000); page.on('pageerror', (e) => console.log('page error', e.message));
  await page.addInitScript(() => {
    let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } });
  });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  await page.evaluate((seed) => {
    __dice(seed * 104729 + 7); TA.quiet(); const g = __game, F = g.fieldOps, D = F.duty; window.CC = { done: [], given: 0, taken: 0, atWork: 0, lost: 0, t0: g.time };
    const had = new Set(), of = new Map(); CC.step = () => {
      for (const s of g.soldiers) { if (D.kind[s.id] === 6 && g.time < D.until?.[s.id]) { const k = `${D.ref[s.id]}`; if (of.get(s.id) !== k) { of.set(s.id, k); CC.given++; } if (D.work[s.id] > 0) CC.atWork++; } else of.delete(s.id); if (g.ai.st.action[s.id] === 12 && s.role === 3) CC.taken++; }
      for (const v of g.vehicles.list) { const on = v.alive && v.dmgState && v.dmgState.cage > 0; if (on && !had.has(v.id)) { had.add(v.id); CC.done.push({ t: Math.round(g.time - CC.t0), team: v.team, id: v.id, label: v.def.label, x: Math.round(v.pos.x), z: Math.round(v.pos.z) }); } else if (!on && had.has(v.id)) { had.delete(v.id); CC.lost++; } }
    };
  }, seed);
  for (let t = 0; t < seconds; t += 20) await page.evaluate(() => { for (let k = 0; k < 400; k++) { TA.tick(50); __game._simulate(0.05); if (k % 20 === 19) CC.step(); } });
  const r = await page.evaluate(() => { const g = __game; return { done: CC.done, given: CC.given, lost: CC.lost, stat: g.fieldOps.stats.copeCages || 0, saves: g.vdmg.stats.cageSaves, able: g.vehicles.list.filter((v) => v.alive && !v.isAircraft && !v.pooled && ['heavy', 'medium'].includes(v.def.armor)).length, sappers: g.soldiers.filter((s) => s.role === 3).length, tickets: g.capture.tickets.slice() }; });
  writeFileSync(`${out}/cages-${seed}.json`, JSON.stringify(r)); console.log(`seed ${seed}, ${seconds} s: ${r.done.length} cages finished (game's own count ${r.stat}), jobs handed out ${r.given}, lost ${r.lost}, hits stopped by a cage ${r.saves}; armoured vehicles ${r.able}, sappers ${r.sappers}; first at ${r.done.slice(0, 6).map((d) => `${d.t} s ${d.label}`).join(', ')}`);
} finally { await browser.close(); await server.close(); }
