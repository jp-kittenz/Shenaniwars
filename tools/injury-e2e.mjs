// Injury tier in the real game: a bot shot in the leg gets a whole body (seeded from his drawn pose), stumbles,
// and is handed back to the animation once the wound settles; a kill near the camera falls as a physical corpse.
// Usage: npx vite build && node tools/injury-e2e.mjs [shot-prefix]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const server = await preview({ preview: { port: 4182, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 900, height: 520 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.stack || e.message));
await page.goto('http://localhost:4182/?q=high&debug');
await page.waitForFunction(() => window.__game && !document.getElementById('menu-main').classList.contains('hidden'), null, { timeout: 90000 });
await page.waitForTimeout(1500);
await page.click('#btn-deploy');
await page.waitForTimeout(4000);
const out = process.argv[2] || 'injury';
const S = '/tmp/claude-0/s/386058931689/scratchpad';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL ' + m); } else console.log('ok   ' + m); };
// pick a healthy bot on his feet; put the free camera side-on to him
const pick = () => page.evaluate(() => {
  const g = window.__game, T = g.bipeds;
  g.freecam.toggle(true); const d = document.getElementById('debug'); if (d) d.style.display = 'none';
  const v = g.soldiers.find((s) => s.alive && !s.isPlayer && !s.vehicle && !s.downed && s.grounded && s.stance === 0 && T.eligible(s) && !T.has(s) && s.health > 90 && s !== window.__last);
  if (!v) return null;
  window.__v = v; window.__last = v;
  return { id: v.id, hp: v.health };
});
const aim = () => page.evaluate(() => {
  const g = window.__game, v = window.__v, a = v.yaw + Math.PI / 2;
  const cx = v.pos.x + Math.sin(a) * 4, cz = v.pos.z + Math.cos(a) * 4;
  g.render.camera.position.set(cx, v.pos.y + 1.1, cz);
  const fc = g.freecam; fc.yaw = fc.tYaw = Math.atan2(-(v.pos.x - cx), -(v.pos.z - cz)); fc.pitch = fc.tPitch = -0.1;
});
const state = () => page.evaluate(() => { const g = window.__game, T = g.bipeds, v = window.__v, k = T.slot(v); return { k, mode: k >= 0 ? T.B.mode[k] : -1, alive: v.alive, downed: !!v.downed, hp: Math.round(v.health), st: { ...T.stats } }; });
const v = await pick();
ok(!!v, 'found a healthy bot');
if (v) {
  for (let i = 0; i < 10; i++) { await aim(); await page.waitForTimeout(60); }
  const s0 = await state();
  ok(s0.k < 0, 'healthy bot has no physics body');
  // a round in the left thigh, from his right
  await page.evaluate(() => {
    const g = window.__game, v = window.__v, C = g.combat, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    C._hpx = v.pos.x + 0.11 * c; C._hpy = v.pos.y + 0.6; C._hpz = v.pos.z - 0.11 * s; C._hpSet = true;
    C.damageSoldier(v, 22, null, c, 0, -s, false, 'RIFLE');
    C._hpSet = false;
  });
  const s1 = await state();
  ok(s1.k >= 0 && s1.st.seeded > 0, `leg hit: body admitted and seeded from the drawn pose (${JSON.stringify({ k: s1.k, seeded: s1.st.seeded })})`);
  for (let i = 0; i < 4; i++) { await aim(); await page.screenshot({ path: `${S}/${out}-leg-${i}.png` }); await page.waitForTimeout(250); }
  let released = false, modes = new Set();
  for (let i = 0; i < 40 && !released; i++) { await aim(); await page.waitForTimeout(250); const s = await state(); modes.add(s.mode); if (s.k < 0) released = true; }
  const s2 = await state();
  ok(released || s2.downed || !s2.alive, `wound settled: handed back to the animation (modes seen ${[...modes].join(',')}, ${JSON.stringify(s2)})`);
  await aim(); await page.screenshot({ path: `${S}/${out}-after.png` });
}
// an arm graze: stays on the animation
const w = await pick();
if (w) {
  await page.evaluate(() => {
    const g = window.__game, v = window.__v, C = g.combat, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    C._hpx = v.pos.x + 0.3 * c; C._hpy = v.pos.y + 1.3; C._hpz = v.pos.z - 0.3 * s; C._hpSet = true;
    C.damageSoldier(v, 8, null, c, 0, -s, false, 'RIFLE'); C._hpSet = false;
  });
  const s = await state();
  ok(s.k < 0, 'arm graze stays procedural');
  // and a kill: a physical corpse
  for (let i = 0; i < 6; i++) { await aim(); await page.waitForTimeout(60); }
  await page.evaluate(() => { const g = window.__game, v = window.__v; g.combat.kill(v, null, Math.cos(v.yaw), 0, -Math.sin(v.yaw), 'RIFLE'); });
  const s3 = await state();
  ok(s3.k >= 0 && !s3.alive, 'kill near the camera: physical corpse');
  for (let i = 0; i < 3; i++) { await page.waitForTimeout(400); await page.screenshot({ path: `${S}/${out}-corpse-${i}.png` }); }
}
const st = await page.evaluate(() => ({ ...window.__game.bipeds.stats }));
console.log(JSON.stringify(st));
ok(errors.length === 0, 'no page errors ' + errors.slice(0, 4).join(' | '));
await browser.close(); server.httpServer.close();
process.exit(fail ? 1 : 0);
