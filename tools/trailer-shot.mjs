// Articulated-trailer check: boards a trailer vehicle as the player (default the Hurricane), drives it straight and
// then through a turn, logs the articulation angle and saves third-person screenshots.
// Usage: npm run build && node tools/trailer-shot.mjs [outDir] [defKey]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || 'trailer-shots', key = process.argv[3] || 'hurricane';
mkdirSync(out, { recursive: true });
const server = await preview({ preview: { port: 4182, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:4182/?q=medium&time=midday&bots=10`);
await page.waitForFunction(() => window.__game && !document.getElementById('menu-main').classList.contains('hidden'), null, { timeout: 120000 });
await page.click('#btn-deploy');
await page.waitForTimeout(1500);
const board = await page.evaluate(async (key) => {
  const g = window.__game, p = g.player;
  const wait = async (s) => { const t0 = g.time; while (g.time - t0 < s) await new Promise((r) => setTimeout(r, 50)); };
  const v = g.vehicles.list.find((o) => o.def.key === key);
  if (!v) return { err: 'no ' + key };
  g.ai.orchestrator.lock(v, true);
  for (const occ of v.seats.slice()) if (occ) v.exit(occ);
  // Onto the own runway, facing down it.
  const rw = g.map.runways.find((r) => r.team === v.team) || g.map.runways[0];
  const x = rw.x0 + rw.dx * 120, z = rw.z0 + rw.dz * 120, yaw = rw.yaw;
  v.body.setTranslation({ x, y: g.map.terrain.height(x, z) + v.def.ride + 0.05, z }, true);
  v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
  v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  v.teleported();
  await wait(0.5);
  for (let k = 0; k < 4 && p.vehicle !== v; k++) {
    if (!p.alive) { p.respawnTimer = 0; await wait(0.5); }
    p.pos.set(v.pos.x + Math.cos(yaw) * 2.2, g.map.terrain.height(v.pos.x, v.pos.z), v.pos.z - Math.sin(yaw) * 2.2 + 0);
    p.health = 1e6; await wait(0.3); g.input._edges.interact = true; await wait(0.4);
  }
  window.__tv = v;
  return { entered: p.vehicle === v, seat: v.seats.indexOf(p) };
}, key);
console.log('board', JSON.stringify(board));
const drive = async (keys, secs) => page.evaluate(async ([keys, secs]) => {
  const g = window.__game, v = window.__tv, log = [];
  for (const k of keys) g.input._keys[k] = true;
  const t0 = g.time;
  while (g.time - t0 < secs) { await new Promise((r) => setTimeout(r, 250)); log.push(`${(g.time - t0).toFixed(1)}s v=${v.speed.toFixed(1)} phi=${(v.trailer ? v.trailer.phi : 0).toFixed(2)}`); }
  for (const k of keys) g.input._keys[k] = false;
  return log.filter((_, i) => i % 4 === 0).join(' | ');
}, [keys, secs]);
console.log('straight', await drive(['KeyW'], 6));
await page.screenshot({ path: `${out}/1-straight.png` });
console.log('turn', await drive(['KeyW', 'KeyA'], 7));
await page.screenshot({ path: `${out}/2-turning.png` });
console.log('stop', await drive(['Space'], 3));
await page.screenshot({ path: `${out}/3-stopped.png` });
console.log('errors', errors.length, errors.slice(0, 3).join(' | '));
await browser.close(); await server.close();
