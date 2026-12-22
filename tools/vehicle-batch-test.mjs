// Vehicle batches (src/entities/vehicle-batch.js) in the real game: the batched picture against the full scene graph,
// instances against the parts they stand for, the near boundary, memory over many deaths / respawns / re-bakes, and the
// plain path on a device without WEBGL_multi_draw.
// Usage: npm run build && node tools/vehicle-batch-test.mjs [quality=medium] [--port N] [--only main|fallback]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const q = args[0] && !args[0].startsWith('--') ? args[0] : 'medium', only = opt('--only'), port = +(opt('--port') || 4191);
const server = await preview({ preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); if (!ok) failures++; };
async function open(noExt) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (noExt) await page.addInitScript(() => {
    for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
      const get = C.prototype.getExtension, all = C.prototype.getSupportedExtensions;
      C.prototype.getExtension = function (n) { return /multi_draw/.test(n) ? null : get.call(this, n); };
      C.prototype.getSupportedExtensions = function () { return all.call(this).filter((n) => !/multi_draw/.test(n)); };
    }
  });
  await page.goto(`http://localhost:${port}/?q=${q}&profile=mobile&simseed=3`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
  await page.click('#btn-deploy');
  await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 60000 });
  return { page, errors };
}
async function main() {
  const { page, errors } = await open(false);
  const r = await page.evaluate(() => {
    const g = window.__game, R = g.render, S = g.vehicles, B = S.batches, c = R.camera, gl = R.renderer.getContext(), info = R.renderer.info, out = {};
    g.stop(); for (let i = 0; i < 60 * 15; i++) g._simulate(1 / 60);
    g.freecam.toggle(true); R._govern = () => {}; R.motionBlur = false;
    const step = () => { for (const v of S.list) v.updateVisual(0, (v.pos.x - c.position.x) ** 2 + (v.pos.z - c.position.z) ** 2); };
    const settle = (n) => { for (let i = 0; i < n; i++) { const t = performance.now(); step(); while (performance.now() - t < 7); } };
    const look = (v, d, up) => { c.position.set(v.pos.x + d * 0.7071, v.pos.y + up, v.pos.z + d * 0.7071); c.lookAt(v.pos.x, v.pos.y, v.pos.z); c.updateMatrixWorld(); };
    const draw = () => { R._shadowFrame = 5; R.render(1e-6); };
    const F = g.map.bases.find((b) => b.team === g.player.team).flagpole;
    const moving = S.list.filter((v) => v.alive && v.occupied && !v.def.static), armed = moving.filter((v) => v.def.kind === 'ground' && v.visual.mounts[0]), tank = armed.find((v) => v.visual.track) || armed[0];
    // ---- 1 the same frozen moment, batched and not
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const grab = () => { draw(); draw(); const p = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; };
    look(tank, 40, 12); settle(150);
    out.report = B.report();
    // (compared with the shadows off as well: a mesh stand-in casts the shadow of every part of the model, the full scene graph only
    // of its main ones, with batches or without)
    const callsOf = () => { draw(); return info.render.calls; };
    const callsA = callsOf(); S.ctx.noProxy = true; settle(3); const callsB = callsOf(); S.ctx.noProxy = false; settle(150);
    const diff = () => {
      const a = grab(); S.ctx.noProxy = true; settle(3); const b = grab(); S.ctx.noProxy = false; settle(150);
      let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 8 || Math.abs(a[i + 1] - b[i + 1]) > 8 || Math.abs(a[i + 2] - b[i + 2]) > 8) n++;
      return +(100 * n / (W * H)).toFixed(3);
    };
    const shadowed = diff(), cast = R.csm ? R.csm.lights.map((l) => l.castShadow) : [];
    if (R.csm) for (const l of R.csm.lights) l.castShadow = false;
    const plain = diff();
    if (R.csm) R.csm.lights.forEach((l, i) => { l.castShadow = cast[i]; });
    out.picture = { shadowed, differing: plain, callsA, callsB };
    // ---- 2 a turret turned, a barrel raised, a wheel spun, paint burnt: the instances say the same as the parts
    settle(150);
    const M = tank.visual.mounts[0];
    M.yaw.rotation.y += 1.1; M.pitch.rotation.x -= 0.2; tank.wheelSpin += 0.7; tank._syncVisual(); M.yaw.rotation.y += 1.1; tank.visual.material.color.setScalar(0.22);
    draw();
    let far = 0, checked = 0, paint = 0;
    const P = c.position.clone(), Q = c.position.clone(), m1 = c.matrixWorld.clone(), m2 = c.matrixWorld.clone();
    let vehicles = 0, wheels = 0;
    for (const v of S.list) {
      if (!B.isLive(v) || !v._vb.shown) continue;
      vehicles++;
      for (const it of v._vb.items) {
        if (!it.on || !it.part) continue;
        it.page.mesh.getMatrixAt(it.inst, m1);
        m2.copy(it.part.matrixWorld); if (it.sub >= 0) { wheels++; it.part.getMatrixAt(it.sub, m2); m2.premultiply(it.part.matrixWorld); }
        const [x, y, z, h] = it.box;
        for (const [i, j, k] of [[0, 0, 0], [1, -1, 1], [-1, 1, -1]]) far = Math.max(far, P.set(i, j, k).applyMatrix4(m1).distanceTo(Q.set(x + i * h, y + j * h, z + k * h).applyMatrix4(m2)));
        checked++;
        if (v === tank && it.mat === tank.visual.material && Math.abs(it.page.mesh._colorsTexture.image.data[it.inst * 4] - 0.22) > 1e-3) paint++;
      }
    }
    tank.visual.material.color.setScalar(1);
    out.sync = { live: B.isLive(tank), far, checked, paint, vehicles, wheels };
    // ---- 3 walking to and fro over the boundary
    const at = (d) => { look(tank, d, 3); step(); const t = performance.now(); while (performance.now() - t < 8); step(); return B.isLive(tank); };
    out.edge = { d40: at(40), d32in: at(32), d29: at(29), d31: at(31), d33: at(33), d36: at(36) };
    let flips = 0, was = at(32); for (let i = 0; i < 40; i++) { const x = at(32 + Math.sin(i) * 1.8); if (x !== was) flips++; was = x; }
    out.flips = flips;
    // ---- 4 deaths, respawns, boarding and stand-ins baked in new poses, over and over
    look(tank, 40, 12); c.position.set(F.x, tank.pos.y + 60, F.z + 200); c.lookAt(F.x, 0, F.z); c.updateMatrixWorld(); settle(120); draw();
    const cars = S.list.filter((v) => !v.def.static && !v.occupied && !v.pooled && !v._lash).slice(0, 24), log = [];
    out.cycled = cars.length; let bakes = S.proxyStats.bakes;
    for (let k = 0; k < 24; k++) {
      for (let j = k % 3; j < cars.length; j += 3) {
        const v = cars[j], phase = ((k / 3 | 0) + j) % 4, D = v.visual;
        if (phase === 0) { v.alive = false; v.wreckTimer = 14; D.material.color.setScalar(0.22); }
        else if (phase === 1) { v.reset(); }
        else if (phase === 2) { for (let i = 0; i < v.mountYaw.length; i++) v.mountYaw[i] = Math.random() * 6 - 3; v._syncVisual(); }
        else if (D.hull.geometry.attributes.position && !D.hull.geometry.index) { D.hull.geometry.attributes.position.array[k * 9] += 0.01; D.hull.geometry.attributes.position.needsUpdate = true; }
        v._proxySig = NaN; v._proxyCool = 0;
      }
      // (vehicles whose pose changed go live, then onto a new stand-in)
      for (let i = 0; i < 26; i++) { const t = performance.now(); step(); for (const v of cars) if (v._proxyCool > performance.now()) v._proxyCool = 0; while (performance.now() - t < 7); }
      draw();
      const p = B.report(); log.push({ mb: p.mb, pages: p.pages, slots: p.slots, items: p.items, geometries: info.memory.geometries, textures: info.memory.textures });
    }
    out.bakes = S.proxyStats.bakes - bakes; out.log = log;
    for (const v of cars) v.reset();
    return out;
  });
  const p = r.report;
  check('batches in use', p.live > 0 && p.proxies > 0, JSON.stringify(p));
  check('same picture as the full scene graph', r.picture.differing < 0.1, `${r.picture.differing} % of pixels differ (${r.picture.shadowed} % with shadows); ${r.picture.callsA} calls instead of ${r.picture.callsB}`);
  check('turret, barrel, wheels and paint follow the vehicle', r.sync.live && r.sync.checked > 50 && r.sync.wheels > 0 && r.sync.far < 0.002 && r.sync.paint === 0, `${r.sync.checked} parts of ${r.sync.vehicles} vehicles (${r.sync.wheels} wheels), at most ${(r.sync.far * 1000).toFixed(2)} mm off`);
  const e = r.edge;
  check('full model inside 30 m, batched again from 34 m', e.d40 && e.d32in && !e.d29 && !e.d31 && !e.d33 && e.d36, JSON.stringify(e));
  check('no flicker at the boundary', r.flips === 0, `${r.flips} switches in 40 steps between 30.2 and 33.8 m`);
  // (a buffer opens or closes as poses come and go: rounds 9-16 against 17-24 on average)
  const mean = (k, i) => +(r.log.slice(i, i + 8).reduce((n, x) => n + x[k], 0) / 8).toFixed(1), mid = (k) => mean(k, 8), end = (k) => mean(k, 16);
  check('memory flat over deaths, respawns and re-bakes', end('mb') <= mid('mb') * 1.03 && end('mb') < p.mb * 1.35 && end('geometries') <= mid('geometries') + 3 && end('textures') <= mid('textures') + 6 && end('slots') <= mid('slots') + 6,
    `${r.bakes} bakes of ${r.cycled} vehicles; loaded ${p.mb} MB in ${p.pages} buffers; ${['mb', 'pages', 'slots', 'geometries', 'textures'].map((k) => `${k} ${mid(k)} -> ${end(k)}`).join(', ')}; most ${Math.max(...r.log.map((x) => x.mb))} MB`);
  check('no errors', !errors.length, errors.slice(0, 2).join('\n'));
  await page.close();
}
async function fallback() {
  const { page, errors } = await open(true);
  const r = await page.evaluate(() => {
    const g = window.__game, R = g.render; g.stop();
    for (let i = 0; i < 60 * 15; i++) g._simulate(1 / 60);
    let batched = 0; R.scene.traverse((o) => { if (o.isBatchedMesh) batched++; });
    R.render(1 / 60);
    return { off: g.vehicles.batches === null, multi: g.renderStats.device.multiDraw, batched, proxies: g.vehicles.list.filter((v) => v._proxyOn && v.visual.proxy.visible && v.visual.proxy.children.length).length, calls: R.renderer.info.render.calls, tris: R.renderer.info.render.triangles };
  });
  check('without WEBGL_multi_draw: no batches, stand-ins as before', r.off && !r.multi && r.batched === 0 && r.proxies > 20, JSON.stringify(r));
  check('without WEBGL_multi_draw: no errors', !errors.length, errors.slice(0, 2).join('\n'));
  await page.close();
}
await Promise.all([only === 'fallback' ? null : main(), only === 'main' ? null : fallback()]);
await browser.close(); await server.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
