// Does the grand strategy ever change what a commander does? At each choice of an operation in a whole match, the choice is
// made again under all seven strategies (tactics.ts opBias) and compared. Same battle as run.mjs --arena full --seed N.
// Usage: node tools/tactic-audit/strategy-count.mjs --seed N --out DIR [--seconds 600] [--port N]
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
    __dice(seed * 104729 + 7); TA.quiet(); const g = __game, W = g.ai.tactics, out = window.SC = { choices: 0, launched: 0, several: 0, flips: new Array(7).fill(0), types: {} };
    const own = W.opBias; let raw = 0, type = -1, cur = null; W.opBias = function (t, ty, u) { raw = u; type = ty; const v = own.call(this, t, ty, u); cur && (cur.bias = v); return v; };
    // (the lean of strategy s on type t, read off the game's own function)
    const lean = (s, t, u) => { const k = W.strategy[0], n = W.stats.opBiased; W.strategy[0] = s; const v = own.call(W, 0, t, u); W.strategy[0] = k; W.stats.opBiased = n; return v; };
    for (const C of g.ai.commanders) {
      const D = C.delib, begin = D.begin, propose = D.propose, check = D.check; let L = [], open = false;
      D.begin = function (...a) { L = []; cur = {}; open = true; return begin.apply(this, a); };
      D.propose = function (k, u) { if (cur && cur.bias !== undefined) { L.push({ k, type, raw, bonus: u - cur.bias }); cur.bias = undefined; } return propose.call(this, k, u); };
      D.check = function (...a) {
        if (open && L.length) { open = false; out.choices++; const A = C.cand.ans, good = L.filter((c) => check.call(this, A[c.k * 5], A[c.k * 5 + 1], A[c.k * 5 + 2], A[c.k * 5 + 3], A[c.k * 5 + 4]) === 0), best = (f) => good.reduce((b, c) => (!b || f(c) > f(b) ? c : b), null);
          if (good.length) { out.launched++; if (good.length > 1) out.several++; const base = best((c) => c.raw + c.bonus); out.types[base.type] = (out.types[base.type] || 0) + 1; for (let s = 0; s < 7; s++) if (best((c) => lean(s, c.type, c.raw) + c.bonus) !== base) out.flips[s]++; } }
        return check.apply(this, a);
      };
    }
  }, seed);
  for (let t = 0; t < seconds; t += 20) await page.evaluate(() => { for (let k = 0; k < 400; k++) { TA.tick(50); __game._simulate(0.05); } });
  const r = await page.evaluate(() => SC); writeFileSync(`${out}/strategies-${seed}.json`, JSON.stringify(r));
  console.log(`seed ${seed}, ${seconds} s: ${r.choices} choices, ${r.launched} led to an operation, ${r.several} of them with more than one to pick from; a strategy would have changed the pick (0-6): ${r.flips.join(', ')}; types picked ${JSON.stringify(r.types)}`);
} finally { await browser.close(); await server.close(); }
