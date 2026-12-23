// Men who hold a seat in an IFV parked in a garage bay, pictured where they are 20 s after booking: the same battle as
// load-trace.mjs --seed 1. One picture looks straight down with everything above head height cut away (the camera's near
// plane), one stands in the alley behind the garage. Nothing in the scene is changed but the labels drawn on afterwards.
// Usage: node tools/tactic-audit/garage-receipt.mjs --out DIR [--at 20] [--port N]   (writes DIR/garage/*.png)
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, out = opt('out', '/tmp/tactic-audit'), port = +opt('port', 4460), at = +opt('at', 20), cars = opt('cars', '27,28').split(',').map(Number);
mkdirSync(`${out}/garage`, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: `${out}/app` }, preview: { port, strictPort: true }, logLevel: 'error' }), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 }); page.setDefaultTimeout(300000); page.on('pageerror', (e) => console.log('page error', e.message));
  await page.addInitScript(() => {
    window.__clock = performance.now.bind(performance); let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } });
  });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  await page.evaluate((at) => {
    // (what quiet() switches off for speed is kept, to be put back for the pictures)
    const g = __game; window.KEEP = ['chunks', 'soldierRenderer'].map((k) => [k, g[k].update]); window.RENDER = g.render.render;
    __dice(104736); TA.quiet(); for (let k = 0; k < at * 20; k++) { TA.tick(50); g._simulate(0.05); }
  }, at);
  const r = await page.evaluate((cars) => {
    const g = __game, R = g.render, st = g.ai.st, O = g.ai.orchestrator, E = {}, V3 = g.vehicles.list[0].pos.constructor; performance.now = window.__clock; for (const [k, f] of KEEP) g[k].update = f; R.render = RENDER; R._govern = () => {}; R.motionBlur = false; R.resScale = 1; R.resize();
    const vs = cars.map((i) => g.vehicles.list[i]), cx = vs.reduce((a, v) => a + v.pos.x, 0) / vs.length, cz = vs.reduce((a, v) => a + v.pos.z, 0) / vs.length, y = g.map.terrain.height(cx, cz), back = -Math.sin(vs[0].yaw), men = [], doors = [];
    for (const v of vs) { const s = v.def.seats.findIndex((o) => o.role === 'passenger' && !o.front); v.accessPoint(s, E); doors.push([v.def.label, E.x, y + 1, E.z]); }
    for (const m of g.soldiers) { const k = st.ticket[m.id]; if (!m.alive || m.vehicle || k < 0) continue; const T = O.tickets[k]; if (!cars.includes(T.vehicleId)) continue; g.vehicles.list[T.vehicleId].accessPoint(T.seat, E); const d = Math.hypot(E.x - m.pos.x, E.z - m.pos.z); men.push([m.id, m.pos.x, m.pos.y, m.pos.z, Math.round(d * 10) / 10]); }
    // (the garage's back wall, which the cut takes away: from the building's own size, drawn as a dashed line)
    const b = g.map.buildings.filter((o) => Math.abs(o.x - cx) < 30 && Math.abs(o.z - cz) < 60).sort((p, q) => Math.hypot(p.x - cx, p.z - cz) - Math.hypot(q.x - cx, q.z - cz))[0], half = Math.abs(Math.sin(b.yaw || b.rot || 0)) > 0.7 ? b.d / 2 : b.w / 2, wall = b.x + back * half;
    const shoot = (pos, look, up, fov, near) => {
      const c = R.camera; c.up.set(...up); c.fov = fov; c.near = near; c.position.set(...pos); c.lookAt(...look); c.updateProjectionMatrix(); c.updateMatrixWorld();
      for (let i = 0; i < 40; i++) { g._simulate(1e-5); if (g.map.chunks) 0; g.vehicles.stepBake && g.vehicles.stepBake(6); for (const v of vs) v.updateVisual(0, 400); const t = performance.now(); while (performance.now() - t < 8); }
      c.up.set(...up); c.fov = fov; c.near = near; c.position.set(...pos); c.lookAt(...look); c.updateProjectionMatrix(); c.updateMatrixWorld();
      for (let i = 0; i < 2; i++) { R._shadowFrame = 5; R.render(1e-6); }
      const pr = (x, yy, z) => { const p = new V3(x, yy, z).project(c); return [(p.x + 1) / 2, (1 - p.y) / 2]; };
      return { png: R.renderer.domElement.toDataURL('image/png'), men: men.map((m) => [m[0], m[4], ...pr(m[1], m[2] + 1, m[3])]), doors: doors.map((d) => [d[0], ...pr(d[1], d[2], d[3])]), wall: pr(wall, y + 1, cz)[0] };
    };
    const H = 26;
    return { men, doors, wall, b: [b.kind, b.x, b.z, b.w, b.d, b.yaw, b.rot], top: shoot([cx + back * 2, y + H, cz], [cx + back * 2, y, cz], [0, 0, -1], 40, H - 2.4), alley: shoot([cx + back * 12.5, y + 2.2, cz + 12], [cx + back * 8, y + 1.2, cz - 2], [0, 1, 0], 60, 0.1) };
  }, cars);
  console.log(JSON.stringify({ men: r.men, doors: r.doors, wall: r.wall, b: r.b }));
  for (const k of ['top', 'alley']) writeFileSync(`${out}/garage/${k}-raw.png`, Buffer.from(r[k].png.split(',')[1], 'base64'));
  await page.setContent('<body style="margin:0"></body>');
  for (const k of ['top', 'alley']) {
    await page.evaluate(({ s, k }) => {
      const tag = (x, y, t, c, dy) => `<div style="position:absolute;left:${x * 1280}px;top:${y * 720 + dy}px;transform:translate(-50%,-50%);background:${c};color:#fff;font:600 13px system-ui;padding:2px 7px;white-space:nowrap">${t}</div>`;
      const dot = (x, y, c) => `<div style="position:absolute;left:${x * 1280 - 9}px;top:${y * 720 - 9}px;width:14px;height:14px;border:2px solid ${c};border-radius:50%"></div>`;
      document.body.innerHTML = `<div style="position:relative;width:1280px;height:720px;overflow:hidden"><img src="${s.png}" style="width:1280px;height:720px;display:block">${s.men.filter((m) => (k === 'top' ? m[1] < 20 : m[1] > 2 && m[1] < 6)).map((m) => dot(m[2], m[3], '#ff5a3c') + tag(m[2], m[3], `${m[1]} m`, '#a3301f', -20)).join('')}${k === 'top' ? s.doors.map((d) => dot(d[1], d[2], '#ffe14a') + tag(d[1], d[2], 'troop door', '#6b5a00', 20)).join('') + `<div style="position:absolute;left:${s.wall * 1280 - 2}px;top:0;height:720px;border-left:4px dashed #ffe14a"></div>` + tag(s.wall, 0.94, 'garage back wall (cut away in this view)', '#6b5a00', 0) : ''}</div>`;
    }, { s: r[k], k });
    await page.screenshot({ path: `${out}/garage/${k}.png` });
  }
} finally { await browser.close(); await server.close(); }
