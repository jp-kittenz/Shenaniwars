// Visual check of fire / smoke / explosion effects: deploys, then sets off a burning wreck fire, a ground blast and
// an airburst in front of the camera and saves screenshots. Usage: npm run build && node tools/fx-shots.mjs [outDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || 'fx-shots';
mkdirSync(out, { recursive: true });
const server = await preview({ preview: { port: 4181, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:4181/?q=${process.argv[3] || 'medium'}&time=${process.argv[4] || 'evening'}&fxd=${process.argv[5] || 70}`);
await page.waitForFunction(() => window.__game && !document.getElementById('menu-main').classList.contains('hidden'), null, { timeout: 120000 });
await page.waitForTimeout(1500);
await page.click('#btn-deploy');
await page.waitForTimeout(1500);
// Freeze the bots' war so the scene is just the effects; place the effects ahead of the player camera.
const at = await page.evaluate(() => {
  const g = window.__game, cam = g.render.camera, T = g.map.terrain, wl = 0;
  // Open ground: a point with no blocked nav within 90 m ahead, well above the water.
  let best = null;
  for (let k = 0; k < 400 && !best; k++) {
    const x = (Math.random() - 0.5) * 1400, z = (Math.random() - 0.5) * 1400, yaw = Math.random() * 6.28;
    if (T.height(x, z) < wl + 3) continue;
    let ok = true;
    for (let d = 0; d <= 110 && ok; d += 6) { const px = x + Math.sin(yaw) * d, pz = z + Math.cos(yaw) * d; if (g.nav.blocked(px, pz) || T.height(px, pz) < wl + 2) ok = false; for (const o of [-25, 25]) if (ok && g.nav.blocked(px + Math.cos(yaw) * o, pz - Math.sin(yaw) * o)) ok = false; }
    if (ok) best = { x, z, yaw };
  }
  if (best) { g.player.pos.set(best.x, T.height(best.x, best.z), best.z); g.player.yaw = best.yaw; if (g.player.pitch !== undefined) g.player.pitch = 0.12; }
  const fx = Math.sin(g.player.yaw), fz = Math.cos(g.player.yaw);
  const D = +(new URLSearchParams(location.search).get('fxd') || 70);
  const p = { x: g.player.pos.x + fx * D, z: g.player.pos.z + fz * D };
  p.y = T.height(p.x, p.z);
  window.__fxAt = p;
  // a burning wreck fire, a big ground blast 25 m to its left, an airburst 40 m up beside it
  g.fires.ignite(p.x, p.y, p.z, 2.2, 120, 0.9);
  return { p, cam: [cam.position.x, cam.position.y, cam.position.z] };
});
const shot = async (name, ms) => { await page.waitForTimeout(ms); await page.screenshot({ path: `${out}/${name}.png` }); };
await shot('1-fire-start', 2500);
await page.evaluate(() => {
  const g = window.__game, p = window.__fxAt, W = g.combat;
  const lx = Math.cos(g.player.yaw) * 25, lz = -Math.sin(g.player.yaw) * 25;
  W._lastDir = { x: 0, y: -1, z: 0 };
  W.explode(p.x + lx, g.map.terrain.height(p.x + lx, p.z + lz) + 0.3, p.z + lz, { ...g.combat.constructor.WEAPONS_REF || {}, id: 'howitzer', name: 'TEST', damage: 1300, radius: 13, vsVehicle: { soft: 0, light: 0, heavy: 0, heli: 0, jet: 0 }, crater: 0, artillery: false }, null, null);
});
await shot('2-ground-blast', 350);
await page.evaluate(() => {
  const g = window.__game, p = window.__fxAt, W = g.combat;
  W._lastDir = { x: 1, y: 0, z: 0 };
  W.explode(p.x - 20, p.y + 40, p.z, { id: 'sam', name: 'TEST SAM', damage: 900, radius: 8, vsVehicle: { soft: 0, light: 0, heavy: 0, heli: 0, jet: 0 } }, null, null);
});
await shot('3-airburst', 250);
await shot('4-airburst-smoke', 2500);
await shot('5-plume-20s', 18000);
await shot('6-plume-45s', 25000);
console.log('done', JSON.stringify(at), 'errors', errors.length, errors.slice(0, 3).join(' | '));
await browser.close(); await server.close();
