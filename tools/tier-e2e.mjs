// Near-tier (rigid-body ragdoll) check in the real game: boots, deploys, logs tier stats, screenshots.
// Usage: npx vite build && node tools/tier-e2e.mjs [shot.png]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const server = await preview({ preview: { port: 4181, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.stack || e.message));
await page.goto('http://localhost:4181/?q=high&debug');
await page.waitForFunction(() => window.__game && !document.getElementById('menu-main').classList.contains('hidden'), null, { timeout: 90000 });
await page.waitForTimeout(1500);
await page.click('#btn-deploy');
await page.waitForTimeout(1500);
for (let i = 0; i < 6; i++) {
  await page.waitForTimeout(2500);
  const st = await page.evaluate(() => { const T = window.__game.bipeds; const B = T.B; let modes = [0,0,0,0]; for (let k = 0; k < 32; k++) if (T.who[k]) modes[B.mode[k]]++; return { ...T.stats, modes, fps: window.__game.fps || null }; });
  console.log(JSON.stringify(st));
}
// free camera following the nearest body: side-on, 3.5 m away
await page.evaluate(() => { window.__game.freecam.toggle(true); const d = document.getElementById('debug'); if (d) d.style.display = 'none'; });
const out = process.argv[2] || 'tier';
for (let i = 0; i < 4; i++) {
  await page.evaluate(() => {
    const g = window.__game, T = g.bipeds, X = T.B.S.x, nb = T.B.S.nb;
    let k = -1, best = 1e9;
    for (let j = 0; j < 32; j++) if (T.who[j] && T.corpse[j] <= 0) { const c = g.render.camera.position, d = (X[j * nb * 3] - c.x) ** 2 + (X[j * nb * 3 + 2] - c.z) ** 2; if (d < best) { best = d; k = j; } }
    if (k < 0) return;
    window.__follow = k;
  });
  for (let f = 0; f < 20; f++) {
    await page.evaluate(() => {
      const g = window.__game, T = g.bipeds, X = T.B.S.x, nb = T.B.S.nb, k = window.__follow;
      if (k === undefined || !T.who[k]) return;
      const s = T.who[k], px = X[k * nb * 3], py = X[k * nb * 3 + 1], pz = X[k * nb * 3 + 2];
      const a = s.yaw + Math.PI / 2, cx = px + Math.sin(a) * 3.5, cz = pz + Math.cos(a) * 3.5;
      const cam = g.render.camera; cam.position.set(cx, py + 0.6, cz);
      const fc = g.freecam; fc.yaw = fc.tYaw = Math.atan2(-(px - cx), -(pz - cz)); fc.pitch = fc.tPitch = -0.12;
    });
    await page.waitForTimeout(50);
  }
  await page.screenshot({ path: `/tmp/claude-0/s/386058931689/scratchpad/${out}-${i}.png` });
  await page.waitForTimeout(700);
}
console.log('errors', errors.slice(0, 8));
await browser.close(); server.httpServer.close();
