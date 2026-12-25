// MAX STEPS: a fresh phone starts with 2, a desktop with 4; 4 stays to be picked on the phone, is remembered, and the limit
// really holds in a slow frame. Usage: npm run build && node tools/steps-default-test.mjs [--dist dist] [--port N]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const port = +opt('port', 4972), KEY = 'shenaniwars.substeps';
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('dist', 'dist') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
const read = () => ({ max: __game.substeps, row: [...document.querySelectorAll('#steps-row button')].map((b) => b.textContent + (b.classList.contains('sel') ? '*' : '')).join(' ') });
const open = async (page, query) => { await page.goto(`http://localhost:${port}/?q=low&simseed=3${query}`); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu'); return page.evaluate(read); };
const fresh = async (query, stored) => { const c = await browser.newContext({ viewport: { width: 780, height: 360 } }), page = await c.newPage(); page.setDefaultTimeout(200000); page.on('pageerror', (e) => check('no page error', false, e.message));
  if (stored !== undefined) await page.addInitScript(([k, v]) => { if (!sessionStorage.getItem('put')) { localStorage.setItem(k, v); sessionStorage.setItem('put', '1'); } }, [KEY, stored]);
  return [page, await open(page, query)]; };
try {
  await Promise.all([
    (async () => {
      const [page, r] = await fresh('&profile=mobile');
      check('a fresh phone: 2, marked as the default', r.max === 2 && r.row === '4 3 2 (DEFAULT)*', r.row);
      const run = (ms) => page.evaluate((ms) => { const g = __game; g.stop(); document.getElementById('btn-deploy').click(); g.stop(); g._acc = 0; let now = 1000; g._last = now; const s0 = g.clock.steps, raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; g._running = true; for (let i = 0; i < 10; i++) g._frame(now += ms); window.requestAnimationFrame = raf; return (g.clock.steps - s0) / 10; }, ms);
      const slow = await run(100); check('a phone frame of 100 ms: 2 steps', slow === 2, `${slow} a frame`);
      await page.evaluate(() => [...document.querySelectorAll('#steps-row button')].find((b) => b.textContent.startsWith('4')).click());
      const four = await page.evaluate(read); check('4 can be picked', four.max === 4 && four.row === '4* 3 2 (DEFAULT)', four.row);
      const most = await run(100); check('then a frame of 100 ms: 4 steps', most === 4, `${most} a frame`);
      const again = await open(page, '&profile=mobile'); check('4 is remembered at the next start', again.max === 4 && again.row === '4* 3 2 (DEFAULT)', again.row);
    })(),
    (async () => { const [, r] = await fresh('&profile=desktop'); check('a desktop: 4, marked as the default', r.max === 4 && r.row === '4 (DEFAULT)* 3 2', r.row); })(),
    (async () => { const [page, r] = await fresh('&profile=mobile', '0'); check('an old "default" stored on a phone: 2', r.max === 2, r.row); const q = await open(page, '&profile=mobile&substeps=3'); check('?substeps=3 goes before it', q.max === 3, `${q.max}`); })(),
  ]);
} catch (e) { check('ran', false, e.message); } finally { await browser.close(); await server.close(); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
