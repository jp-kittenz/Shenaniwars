// The debug readout (?debug) on a phone's screen: every line there and inside the screen, the parts add up to the whole, both
// pages, COPY, nothing left behind when it is off. After npm run build:
// node tools/debug-readout-test.mjs [1600x720|2340x1080|both] [out.png prefix]   (one size takes a bit over a minute)
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const which = process.argv[2] || 'both', shots = process.argv[3] || '', port = which === '2340x1080' ? 4198 : 4197;
const server = await preview({ preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failed++; };

for (const [w, h, d] of [[800, 360, 2], [780, 360, 3]]) {
  const size = `${w * d}x${h * d}`;
  if (which !== 'both' && which !== size) continue;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: d, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Phone Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/157.0.7301.45 Mobile Safari/537.36', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // (as in the debug APK: Capacitor's bridge with the Diagnostics plugin, on a phone at its worst: the longest lines there are)
  const app = d === 3;
  if (app) await page.addInitScript(() => {
    window.__asked = [];
    window.Capacitor = { isNativePlatform: () => true, PluginHeaders: [{ name: 'Diagnostics' }], nativePromise: (p, m, o) => {
      if (m === 'copy') { window.__native = o.text; return Promise.resolve(); }
      window.__asked.push(performance.now());
      return Promise.resolve({ thermal: 2, headroom: window.__asked.length === 1 ? -1 : 0.87, availMb: 512, totalMb: 3672, low: true, appPssMb: 1234, webView: '157.0.7301.45' });
    } };
  });
  await page.goto(`http://localhost:${port}/?q=medium&debug`);
  await page.waitForFunction(() => window.__game && !document.getElementById('menu-main').classList.contains('hidden'), null, { timeout: 90000 });
  await page.evaluate(() => document.getElementById('btn-deploy').click());
  await page.waitForFunction(() => window.__game.mode === 'playing' && window.__game.clock.frames > 25, null, { timeout: 90000 });
  const read = () => page.evaluate(() => {
    const s = document.querySelector('#debug span'), rects = [...s.getClientRects()], b = [...document.querySelectorAll('.dbg-btn')].map((x) => { const r = x.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { x: r.right, top: r.top, bottom: r.bottom, hit: t === x }; });
    return { text: s.textContent, right: Math.max(...rects.map((r) => r.right)), bottom: Math.max(...rects.map((r) => r.bottom)), blood: document.getElementById('health').getBoundingClientRect().top, b };
  });
  const one = await read();
  if (shots) await page.screenshot({ path: `${shots}-${size}-1.png` });
  for (const word of ['build ', 'wv ', 'simd yes', 'coi ', 'sab ', 'dtq ', 'gpu ', 'fov ', 'scoped ', ' tried:', 'phys ', 'nav ', 'cull ', 'shadow ', 'post ', 'slowest ', 'time 0', 'steps ', 'step ', 'DPR ', 'ent men ', 'shots ', 'col ', 'bod ', 'wasm ', 'jsHeap~ ', 'therm ', 'ram '])
    if (!one.text.includes(word)) check(`${size}: page 1 has "${word}"`, false);
  check(`${size}: page 1 inside the screen, above the BLOOD bar`, one.right <= w && one.bottom <= one.blood + 1, `right ${one.right.toFixed(0)} of ${w}, bottom ${one.bottom.toFixed(0)} of ${one.blood.toFixed(0)}`);
  check(`${size}: COPY and PAGE can be reached`, one.b.length === 2 && one.b.every((r) => r.hit), JSON.stringify(one.b));
  const sum = await page.evaluate(() => { const M = window.__meter, A = M.row; let g = 0, d = 0; for (let i = 0; i < 9; i++) g += A[i]; for (let i = 9; i < 13; i++) d += A[i]; return { g, game: A[15], d, draw: A[16], step: A[18] / Math.max(A[19], 1e-6) }; });
  check(`${size}: the parts add up`, Math.abs(sum.g - sum.game) < 0.02 * sum.game + 0.3 && Math.abs(sum.d - sum.draw) < 0.03 * sum.draw + 0.5, JSON.stringify(sum));
  await page.locator('.dbg-btn').nth(1).tap(); await page.waitForTimeout(3500);
  const two = await read();
  if (shots) await page.screenshot({ path: `${shots}-${size}-2.png` });
  check(`${size}: page 2 shows the draws, inside the screen`, /main\+shadow pieces/.test(two.text) && / tried:/.test(two.text) && two.right <= w && two.bottom <= two.blood + 1, `right ${two.right.toFixed(0)}, bottom ${two.bottom.toFixed(0)}`);
  await page.locator('.dbg-btn').nth(0).tap(); await page.waitForFunction(() => /COPIED|FAILED/.test(document.querySelector('.dbg-btn').textContent), null, { timeout: 20000 });
  const clip = await page.evaluate((n) => (n ? window.__native : navigator.clipboard.readText()), app);
  if (app) {
    const asked = await page.evaluate(() => window.__asked), gaps = asked.slice(1).map((t, i) => t - asked[i]);
    check(`${size}: Android is asked every 15 s, never within 12`, asked.length >= 3 && Math.min(...gaps) >= 12000, gaps.map((x) => (x / 1000).toFixed(1)).join(' '));
    check(`${size}: heat and memory shown`, /build \S+ \S+ debug/.test(clip) && /therm 2 MODERATE headroom 0\.87/.test(clip) && /ram 512\/3672 LOW appPss 1234 MB/.test(clip) && /headroom 0\.87-0\.87/.test(clip));
  } else check(`${size}: in a browser it says so`, /build \S+ \S+ web/.test(clip) && /therm n\/a/.test(clip));
  const whole = await page.evaluate(() => { const M = window.__meter; let bad = 0; for (let i = 0; i < M.n; i++) { let g = 0; for (let j = 0; j < 9; j++) g += M.rows[i * 24 + j]; if (Math.abs(g - M.rows[i * 24 + 15]) > 1) bad++; } return { frames: M.n, bad }; });
  check(`${size}: in every frame on record`, whole.frames > 20 && whole.bad === 0, JSON.stringify(whole));
  check(`${size}: COPY: both pages and the last minute`, ['last 60 s of play', 'median', 'worst', 'DPR min', 'scaler trials', 'full GC', 'thermal', 'pieces', 'phys ', ' tried:'].every((x) => clip.includes(x)), `${clip.length} characters`);
  if (shots && d === 2) console.log(clip);
  const off = await page.evaluate(async () => { const g = window.__game, M = window.__meter, R = g.render.renderer; g.hud.setDebug(false); const n = M.n, own = R.shadowMap.render, t = M.t; const f = g.clock.frames; while (g.clock.frames < f + 3) await new Promise((r) => { setTimeout(r, 50); }); return { same: M.n === n && M.t === t, own: own === M._shadow, hidden: document.getElementById('debug').classList.contains('hidden') }; });
  check(`${size}: off: nothing measured, three's own shadow pass back`, off.same && off.own && off.hidden, JSON.stringify(off));
  check(`${size}: no errors`, !errors.length, errors.slice(0, 3).join(' | '));
  await ctx.close();
}
await browser.close(); server.httpServer.close();
process.exit(failed ? 1 : 0);
