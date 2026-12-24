// How the commander's operations end: whole matches without a screen, every operation from order to close, with the men it had
// and the reason given. Looks for operations that are told to fall back as soon as they start.
// Usage: node tools/op-outcomes.mjs [--app DIR] [--seeds 1,2,3] [--seconds 900] [--port N] [--out FILE]
//   (first: npx vite build -c tools/tactic-audit/vite.config.mjs --outDir DIR --emptyOutDir)
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const seeds = opt('seeds', '1,2,3').split(',').map(Number), seconds = +opt('seconds', 900), port = +opt('port', 5300);
const TYPES = ['SECURE', 'ASSAULT', 'PRESSURE', 'AIR_ASSAULT', 'SIEGE', 'STRIKE', 'HUNT', 'DEFEND'];
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app', 'dist5') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const one = async (seed) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(1200000);
  page.on('pageerror', (e) => console.log('page error', (e.stack || e.message).slice(0, 400)));
  await page.addInitScript(() => { let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } }); });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  await page.evaluate((seed) => {
    __dice(seed * 104729 + 7); TA.quiet();
    const g = __game, X = window.OO = []; let hooked = false;
    const men = (c, op) => { let n = 0; for (let i = 0; i < op.nsq; i++) { const q = c.squadById(op.squads[i]); if (q.opId === op.id) n += q.alive; } return n; };
    window.hook = () => { if (hooked || !g.ai || !g.ai.commanders) return; hooked = true;
      for (const c of g.ai.commanders) { const open = c.open.bind(c), close = c.close.bind(c), live = new Map();
        c.open = (...a) => { const op = open(...a); if (op) { const r = { side: c.team, id: op.id, type: a[0], flag: a[1], t: g.time, carried: op.strengthAtStart, peak: 0 }; X.push(r); live.set(op.id, r); } return op; };
        c.close = (op, phase, why) => { const r = live.get(op.id); if (r && !r.end) { r.end = g.time; r.phase = phase; r.why = why; r.men = men(c, op); r.was = op.phase; r.fell = op.fallback; r.start = op.strengthAtStart; } return close(op, phase, why); };
        c.watch = () => { for (const op of c.ops) if (op.active) { const r = live.get(op.id); if (r) r.peak = Math.max(r.peak, men(c, op)); } }; } };
    hook();
  }, seed);
  for (let t = 0; t < seconds; t += 10) await page.evaluate(() => { const g = __game, end = g.time + 10 - 0.02; hook(); while (g.time < end && g.mode !== 'over') { TA.tick(50); g._simulate(0.05); for (const c of g.ai.commanders) c.watch && c.watch(); } });
  const r = await page.evaluate(() => ({ ops: OO, tickets: __game.capture.tickets && [...__game.capture.tickets], flags: [0, 1].map((t) => __game.capture.flags.filter((f) => f.owner === t).length) }));
  await page.close(); return { seed, ...r };
};
let all;
try { all = await Promise.all(seeds.map(one)); } finally { await browser.close(); await server.close(); }
const ops = all.flatMap((r) => r.ops.map((o) => ({ seed: r.seed, ...o })));
console.log('type         opened  done  failed  cancelled  open  fell back  (within 5 s of the order, nobody lost)  median s');
for (let k = 0; k < 8; k++) { const o = ops.filter((x) => x.type === k); if (!o.length) continue; const e = o.filter((x) => x.end !== undefined), d = e.map((x) => x.end - x.t).sort((a, b) => a - b), n = (f) => o.filter(f).length;
  console.log(TYPES[k].padEnd(12), String(o.length).padStart(6), String(n((x) => x.phase === 5)).padStart(5), String(n((x) => x.phase === 6)).padStart(7), String(n((x) => x.phase === 7)).padStart(10), String(o.length - e.length).padStart(5),
    String(n((x) => x.fell)).padStart(10), String(n((x) => x.fell && x.end - x.t < 5 && x.men >= x.peak)).padStart(8), String(d.length ? d[d.length >> 1].toFixed(0) : '-').padStart(43)); }
for (const o of ops.filter((x) => x.fell && x.end - x.t < 15)) console.log(`  seed ${o.seed} side ${o.side} ${TYPES[o.type]} t${o.t.toFixed(0)}: closed after ${(o.end - o.t).toFixed(1)} s with ${o.men} of ${o.peak} men, start strength carried over ${o.carried}: ${o.why.slice(0, 150)}`);
for (const r of all) console.log(`seed ${r.seed}: flags ${r.flags.join('/')}, tickets ${r.tickets ? r.tickets.map((x) => Math.round(x)).join('/') : '?'}`);
if (opt('out')) writeFileSync(opt('out'), JSON.stringify(all, null, 1));
