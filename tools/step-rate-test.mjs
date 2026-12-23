// One clock for everything, whatever the frame rate: over ten seconds of frames of 16.7, 30, 32, 33.3 and 50 ms, at both
// step limits, a running soldier and a truck on the move cover the ground the game's clock says, the physics takes the
// steps of that time, and guns fire at their own rate. The game's own frame function is driven with made-up times.
// Usage: npm run build && node tools/step-rate-test.mjs [--port N] [--dist dir]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const port = +(opt('--port') || 4207), dist = opt('--dist');
const server = await preview({ ...(dist ? { build: { outDir: dist } } : {}), preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failures = 0;
const check = (name, ok, info = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(180000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message));
  await page.goto(`http://localhost:${port}/?q=low&simseed=3`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu');
  await page.evaluate(() => document.getElementById('btn-deploy').click());
  await page.waitForFunction(() => window.__game.mode === 'playing');
  const rows = await page.evaluate(async () => {
    const g = window.__game, T = g.map.terrain, out = [];
    g.stop(); g.render.render = () => {}; g.fpsCap = 0; g._pace = () => {};
    const raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0;
    // the flattest open strip there is, 260 m of it
    let best = null;
    for (let x = -1900; x < 1900; x += 90) for (let z = -1900; z < 1900; z += 90) {
      let lo = 1e9, hi = -1e9, free = true;
      for (let k = -10; k <= 250 && free; k += 5) for (const o of [-6, 0, 6, 14]) { const y = T.height(x + o, z + k); lo = Math.min(lo, y); hi = Math.max(hi, y); if (y < 1.5 || g.nav.blocked(x + o, z + k)) free = false; }
      if (free && (!best || hi - lo < best.d)) best = { x, z, d: hi - lo };
    }
    const { x, z } = best;
    for (const v of g.vehicles.list) if (Math.hypot(v.pos.x - x, v.pos.z - z - 120) < 200) { v.body.setEnabled(false); v.pooled = true; }
    const truck = g.vehicles.list.find((v) => v.alive && !v.occupied && !v.pooled && !v.isAircraft && v.def.kind === 'ground' && !v.def.static && !v.def.trailer && !v.def.boat && v.def.armor === 'soft') || g.vehicles.list.find((v) => v.alive && !v.occupied && !v.isAircraft && v.def.kind === 'ground' && !v.def.static);
    const men = g.soldiers.filter((s) => s.alive && !s.vehicle && !s.isPlayer && !s.ncu && !s.naval).slice(0, 2), [man, driver] = men;
    man.ai = null; driver.ai = null; truck.enter(driver, 0);
    // guns on a stand: their rounds go nowhere
    const W = g.player.weapon.constructor, C = g.combat; C._hitscan = () => {}; C._launch = () => {};
    const shooter = { id: undefined, team: 0, isPlayer: false, vehicle: null, pos: man.pos, stance: 0 };
    const step = (ms, cap) => {
      g.substeps = cap === 4 ? 0 : cap; g._acc = 0;
      truck.body.setTranslation({ x: x + 9, y: T.height(x + 9, z) + truck.def.ride + 0.05, z }, true); truck.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true); truck.body.setLinvel({ x: 0, y: 0, z: 0 }, true); truck.body.setAngvel({ x: 0, y: 0, z: 0 }, true); truck.teleported();
      man.pos.set(x, T.height(x, z), z); man.stamina = 1; man.vx = man.vz = 0;
      // (the truck at a set speed, given to it before every step as an engine would: what is measured is time, not grip)
      const fix = truck.fixedUpdate; truck.fixedUpdate = function (...a) { const r = fix.apply(this, a), y = this.body.linvel().y; this.body.wakeUp(); this.body.setLinvel({ x: 0, y: Math.min(y, 1), z: 12 }, true); this.body.setAngvel({ x: 0, y: 0, z: 0 }, true); return r; };
      const guns = ['ak47', 'm134', 'gau8', 'navciws'].map((id) => { try { const w = new W(id); w.ammo = 1e9; return { id, w, n: 0, rpm: w.def.rpm }; } catch { return null; } }).filter(Boolean);
      const upd = g.ai.update; g.ai.update = function (dt) { upd.call(this, dt); man.moveX = 0; man.moveZ = 5; man.stance = 0; for (const q of guns) { const a = q.w.ammo; C.fire(shooter, q.w, man.pos, { x: 0, y: 1, z: 0 }); q.n += a - q.w.ammo; q.w.update(dt); } };
      let now = 1e6; g._last = now; const frame = () => { now += ms + 1e-7; g._frame(now); };
      for (let i = 0; i < 1500 / ms; i++) frame();
      const t0 = g.time, s0 = g.clock.steps, v0 = truck.pos.z, m0 = man.pos.z, r0 = now; for (const q of guns) q.n = 0;
      for (let i = 0; i < 10000 / ms; i++) frame();
      const t = g.time - t0;
      out.push({ ms, cap, pace: t / ((now - r0) / 1000), steps: (g.clock.steps - s0) / 60 / t, truck: (truck.pos.z - v0) / t, man: (man.pos.z - m0) / t, alive: man.alive && truck.alive, guns: guns.map((q) => [q.id, q.rpm, Math.round(q.n / t * 60)]) });
      g.ai.update = upd; delete truck.fixedUpdate; if (truck.fixedUpdate !== fix) truck.fixedUpdate = fix;
    };
    for (const cap of [2, 4]) for (const ms of [16.67, 30, 32, 33.3, 50]) { step(ms, cap); await new Promise((r) => setTimeout(r)); }
    window.requestAnimationFrame = raf;
    return { out, flat: best.d, truck: truck.def.key };
  });
  const ref = rows.out[0];
  console.log(`${rows.truck} on a strip level within ${rows.flat.toFixed(1)} m; at 16.7 ms: truck ${ref.truck.toFixed(2)} m/s, soldier ${ref.man.toFixed(2)} m/s`);
  for (const r of rows.out) {
    const v = r.truck / ref.truck, m = r.man / ref.man, slow = Math.min(1, (r.cap * 1000 / 60) / r.ms), near = (a, b, e) => Math.abs(a - b) <= e;
    check(`max ${r.cap} steps, ${r.ms} ms a frame: truck and soldier keep the same time`, r.alive && near(v, 1, 0.015) && near(m, 1, 0.015) && near(r.steps, 1, 0.01) && near(r.pace, slow, 0.01), `truck ${v.toFixed(3)}, soldier ${m.toFixed(3)}, physics ${r.steps.toFixed(3)}, game time ${r.pace.toFixed(3)} of real time`);
    check(`max ${r.cap} steps, ${r.ms} ms a frame: guns fire at their rate`, r.guns.length > 2 && r.guns.every(([, rpm, n]) => near(n / rpm, 1, 0.02)), r.guns.map(([id, rpm, n]) => `${id} ${n} of ${rpm}`).join(', '));
  }
  check('no errors', errors.length === 0, errors.join(' | '));
} finally { await browser.close(); await server.close(); }
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
