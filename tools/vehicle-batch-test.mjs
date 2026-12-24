// Vehicle batches (src/entities/vehicle-batch.js) in the real game: the batched picture against the full scene graph,
// instances against the parts they stand for, the near boundary, memory over many deaths / respawns / re-bakes, and the
// plain path on a device without WEBGL_multi_draw.
// Usage: npm run build && node tools/vehicle-batch-test.mjs [quality=medium] [--port N] [--only main|fallback] [--rounds 24]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const q = args[0] && !args[0].startsWith('--') ? args[0] : 'medium', only = opt('--only'), port = +(opt('--port') || 4191), rounds = Math.max(24, +opt('--rounds') || 24);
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
  const r = await page.evaluate((rounds) => {
    const g = window.__game, R = g.render, S = g.vehicles, B = S.batches, c = R.camera, gl = R.renderer.getContext(), info = R.renderer.info, out = {};
    const ready = () => S.list.some((v) => v.alive && v.occupied && v.def.kind === 'ground' && !v.def.static && v.visual.mounts[0]);
    g.stop(); for (let i = 0; i < 60 * 15 || (i < 60 * 90 && !ready()); i++) g._simulate(1 / 60);
    g.freecam.toggle(true); R._govern = () => {}; R.motionBlur = false;
    const step = () => { S.stepBake(3); for (const v of S.list) v.updateVisual(0, (v.pos.x - c.position.x) ** 2 + (v.pos.z - c.position.z) ** 2); };
    const settle = (n) => { for (let i = 0; i < n; i++) { const t = performance.now(); step(); while (performance.now() - t < 7); } };
    let from = Math.PI / 4;                                          // (the side the camera looks from)
    const look = (v, d, up) => { c.position.set(v.pos.x + d * Math.sin(from), v.pos.y + up, v.pos.z + d * Math.cos(from)); c.lookAt(v.pos.x, v.pos.y, v.pos.z); c.updateMatrixWorld(); };
    const draw = () => { R._shadowFrame = 5; R.render(0); };   // (time stands still: the film grain is the same in every picture)
    const F = g.map.bases.find((b) => b.team === g.player.team).flagpole;
    const moving = S.list.filter((v) => v.alive && v.occupied && !v.def.static), armed = moving.filter((v) => v.def.kind === 'ground' && v.visual.mounts[0]);
    let tank = armed[0];
    // ---- 1 the same frozen moment, batched and not
    R.setPicture({ fxaa: false, sharp: 0 });
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const grab = () => { draw(); draw(); const p = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; };
    const count = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 8 || Math.abs(a[i + 1] - b[i + 1]) > 8 || Math.abs(a[i + 2] - b[i + 2]) > 8) n++; return +(100 * n / (W * H)).toFixed(3); };
    // (the share of the picture the batches draw: compared where that is most, not at a tank behind a shed)
    const share = () => { const a = grab(), shown = [...B.meshes()].filter((M) => M.visible); for (const M of shown) M.visible = false; const n = count(a, grab()); for (const M of shown) M.visible = true; return n; };
    let most = -1, side = from;
    for (let k = 0; k < 4 && most < 1; k++) for (const v of armed.slice(0, 10)) {
      from = Math.PI * (0.25 + k / 2); look(v, 40, 12); settle(6);
      const n = share(); if (n > most) { most = n; tank = v; side = from; }
    }
    from = side;
    look(tank, 40, 12); settle(150);
    out.report = B.report();
    // (compared with the shadows off as well: a mesh stand-in casts the shadow of every part of the model, the full scene graph only
    // of its main ones, with batches or without)
    const callsOf = () => { draw(); return info.render.calls; };
    const callsA = callsOf(); S.ctx.noProxy = true; settle(3); const callsB = callsOf(); S.ctx.noProxy = false; settle(150);
    // (without the passes over the finished picture, and against what two pictures of the same path differ by)
    let noise = 0;
    const diff = () => {
      const a = grab(); settle(3); noise = Math.max(noise, count(a, grab()));
      S.ctx.noProxy = true; settle(3); const b = grab(); S.ctx.noProxy = false; settle(150);
      return count(a, b);
    };
    const shadowed = diff(), cast = R.csm ? R.csm.lights.map((l) => l.castShadow) : [];
    if (R.csm) for (const l of R.csm.lights) l.castShadow = false;
    const plain = diff();
    if (R.csm) R.csm.lights.forEach((l, i) => { l.castShadow = cast[i]; });
    // (the comparison itself: a picture with something in it, and one without the batches that is told apart)
    const full = grab(), colours = new Set(); for (let i = 0; i < full.length; i += 4) colours.add(full[i] << 16 | full[i + 1] << 8 | full[i + 2]);
    const without = share();
    out.control = { colours: colours.size, without, size: `${W}x${H}` };
    out.picture = { noise, shadowed, differing: plain, callsA, callsB };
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
    // ---- 2b stand-ins: their wheels stand where the vehicle's do, their glass and cabin where they belong on the hull
    // (from the local matrices: a hidden model's world matrices are not kept up)
    {
      const I = c.matrixWorld.clone(), N = I.clone(), base = { vehicles: 0, wheeled: 0, glass: 0, wheelsOff: 0, glassOff: 0, worst: '' };
      const place = (o, root, sub) => { N.identity(); for (let x = o; x !== root; x = x.parent) { if (x.matrixAutoUpdate) x.updateMatrix(); N.premultiply(x.matrix); } if (sub >= 0) { o.getMatrixAt(sub, m2); N.multiply(m2); } return N; };
      const lowest = (geo, m) => { const A = geo.attributes.position; let y = 1e9; for (let k = 0; k < A.count; k++) y = Math.min(y, P.fromBufferAttribute(A, k).applyMatrix4(m).y); return y; };
      for (const v of S.list) {
        if (!v._proxyOn || !v._vb.shown) continue;
        const root = v.visual.root, W = v.visual.wheels; base.vehicles++;
        for (const it of v._vb.items) if (it.proxy && it.part && it.on) {
          base.glass++; place(it.part, root, it.sub).premultiply(root.matrixWorld); it.page.mesh.getMatrixAt(it.inst, m1);
          const d = Q.set(it.box[0], it.box[1], it.box[2]).applyMatrix4(N).distanceTo(P.setFromMatrixPosition(m1)); if (d > base.glassOff) { base.glassOff = d; base.worst = `${v.spawn.type} ${it.part === W ? 'wheel' : it.part.material.transparent ? 'glass' : it.part.name || 'cabin'} in ${it.part.parent === v.visual.interior ? 'interior' : it.part.parent.name || 'model'}, moved ${v._proxyCool > performance.now() || v.vel.length() > 0.01}`; }
        }
        if (v.def.static || !W || !W.isInstancedMesh || !v.wheelDist.length) continue;
        let real = 1e9, baked = 1e9; for (let i = 0; i < W.count; i++) real = Math.min(real, lowest(W.geometry, place(W, root, i)));
        for (const it of v._vb.items) if (it.proxy && !it.part) { const G = it.page.mesh.geometry, ix = G.index.array, A = G.attributes.position.array, gi = it.page.mesh._geometryInfo[it.slot.gid]; for (let k = 0; k < gi.indexCount; k++) baked = Math.min(baked, it.box[1] + A[ix[gi.indexStart + k] * 4 + 1] / 32767 * it.box[3]); }
        base.wheeled++; base.wheelsOff = Math.max(base.wheelsOff, baked - real);
      }
      out.stand = base;
    }
    // ---- 2c right by the camera a vehicle draws itself; its shadow comes from the batches: the same picture, fewer calls
    {
      look(tank, 14, 5); settle(60); draw();
      const st = g.renderStats, calls = () => { R._shadowFrame = 5; let n = 0, all = 0; for (let i = 0; i < 12; i++) { st.begin(); R.render(0); const s = st.end(); all += s.passes.shadow; for (const o of s.owners) if (/^vehicles: (crewed|empty|wrecks)/.test(o.owner)) n += o.shadow; } return [+(n / 12).toFixed(1), +(all / 12).toFixed(1)]; };
      const near = S.list.filter((v) => B.hasShade(v)), it0 = near.includes(tank) ? tank._vb.items.filter((x) => x.shade) : [];
      const drawn = it0.filter((x) => x.on && x.page.main[x.inst] === 0 && x.page.cast[x.inst] === 1).length, own = it0.filter((x) => x.part.castShadow || x.part.layers.mask !== 1).length;
      const a = grab(), again = count(a, grab()), after = calls();
      for (const v of near) B.detachShade(v);
      const b = grab(), before = calls(), lights = R.csm ? R.csm.lights : [], on = lights.map((l) => l.castShadow);
      for (const l of lights) l.castShadow = false; const none = grab(); lights.forEach((l, i) => { l.castShadow = on[i]; });
      out.shade = { near: near.length, parts: it0.length, drawn, own, differing: count(a, b), again, shadows: count(a, none), before, after, back: near.every((v) => v.visual.casters.every((m) => m.castShadow === !!v._shadowOn)) };
      step(); settle(20);
    }
    // ---- 3 walking to and fro over the boundary
    const at = (d) => { look(tank, d, 3); step(); const t = performance.now(); while (performance.now() - t < 8); step(); return B.isLive(tank); };
    out.edge = { d40: at(40), d32in: at(32), d29: at(29), d31: at(31), d33: at(33), d36: at(36) };
    let flips = 0, was = at(32); for (let i = 0; i < 40; i++) { const x = at(32 + Math.sin(i) * 1.8); if (x !== was) flips++; was = x; }
    out.flips = flips;
    // ---- 3b simpler with distance: which version is drawn, its triangles, and no switching back and forth
    {
      const far = (d) => { look(tank, d, 3); step(); draw(); return tank._vb.level; };
      const L = { near: far(60), mid: far(125), back: far(112), in: far(105), far: far(360), hold: far(330), again: far(300) };
      const tris = (lv) => { let n = 0; for (const v of S.list) if (v._vb) for (const it of v._vb.items) { const a = it.slot.at; if (a) n += a[Math.min(lv, a.length / 2 - 1) * 2 + 1] / 3; } return Math.round(n); };
      let wheel = 0, bad = 0;
      for (const v of S.list) if (v._vb) for (const it of v._vb.items) {
        const a = it.slot.at, G = it.page.mesh._geometryInfo[it.slot.gid];
        if (!a || a[0] !== G.indexStart || a.reduce((s, x, i) => s + (i & 1 ? x : 0), 0) > G.reservedIndexCount) bad++;
        if (a && it.sub >= 0) wheel = Math.max(wheel, a[1] / 3);
      }
      const seen = []; { const P = tank._vb.items[0].page, ids = P.mesh._indirectTexture.image.data; look(tank, 125, 12); step(); draw(); for (const it of tank._vb.items) if (it.on) { const M = it.page.mesh, D = M._indirectTexture.image.data; for (let i = 0; i < M._multiDrawCount; i++) if (D[i] === it.inst) seen.push(M._multiDrawCounts[i] === it.slot.at[Math.min(1, it.slot.at.length / 2 - 1) * 2 + 1]); } }
      // (through a scope the vehicle in the picture is drawn as from that much nearer, the one behind is not)
      look(tank, 125, 3); c.fov = 12; c.updateProjectionMatrix(); S.update(0, c.position); const scoped = tank._vb.level; c.fov = R.baseFov; c.updateProjectionMatrix();
      out.levels = { ...L, tris: [tris(0), tris(1), tris(2)], wheel, bad, drawn: seen.length, right: seen.filter(Boolean).length, scoped };
    }
    // ---- 4 deaths, respawns, boarding and stand-ins baked in new poses, over and over
    look(tank, 40, 12); c.position.set(F.x, tank.pos.y + 60, F.z + 200); c.lookAt(F.x, 0, F.z); c.updateMatrixWorld(); settle(120); draw();
    const cars = S.list.filter((v) => !v.def.static && !v.occupied && !v.pooled && !v._lash).slice(0, 24), log = [];
    out.cycled = cars.length; let bakes = S.proxyStats.bakes;
    for (let k = 0; k < rounds; k++) {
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
    // (the books: every instance holds its slot once, and no page counts a slot it does not have)
    let refs = 0, slots = 0, counted = 0; for (const k of B.classes.values()) { for (const x of k.slots.values()) { refs += x.refs; slots++; } for (const x of k.pages) counted += x.slots; }
    out.books = { items: B.stats.items, refs, slots, counted, listed: B.stats.slots };
    out.bakes = S.proxyStats.bakes - bakes; out.log = log;
    for (const v of cars) v.reset();
    return out;
  }, rounds);
  const p = r.report;
  check('batches in use', p.live > 0 && p.proxies > 0, JSON.stringify(p));
  check('the comparison sees the batches', r.control.colours > 500 && r.control.without > 0.3, JSON.stringify(r.control));
  check('near enough the picture of the full models', r.picture.differing < 1 + r.picture.noise, `${r.picture.differing} % of pixels differ (${r.picture.shadowed} % with shadows, ${r.picture.noise} % between two alike); ${r.picture.callsA} calls instead of ${r.picture.callsB}`);
  check('turret, barrel, wheels and paint follow the vehicle', r.sync.live && r.sync.checked > 50 && r.sync.wheels > 0 && r.sync.far < 0.002 && r.sync.paint === 0, `${r.sync.checked} parts of ${r.sync.vehicles} vehicles (${r.sync.wheels} wheels), at most ${(r.sync.far * 1000).toFixed(2)} mm off`);
  const s = r.shade;
  check('near vehicles throw the same shadow from the batches', s.near > 0 && s.parts > 2 && s.drawn > 2 && s.own === 0 && s.back && s.differing <= 0.05 + s.again && (!s.before[0] || s.after[0] < s.before[0]), JSON.stringify(s));
  const l = r.levels;
  check('simpler with distance, without switching to and fro', l.near === 0 && l.mid === 1 && l.back === 1 && l.in === 0 && l.far === 2 && l.hold === 2 && l.again === 1 && l.scoped === 0, JSON.stringify(l));
  check('each version drawn from its own range', l.bad === 0 && l.drawn > 0 && l.right === l.drawn && l.wheel <= 250 && l.tris[1] < l.tris[0] * 0.6 && l.tris[2] < l.tris[1] * 0.6);
  const b = r.stand;
  check('stand-ins keep their wheels, glass and cabin in place', b.wheeled > 3 && b.glass > 3 && b.wheelsOff < 0.08 && b.glassOff < 0.01, JSON.stringify(b));
  const e = r.edge;
  check('full model inside 30 m, batched again from 34 m', e.d40 && e.d32in && !e.d29 && !e.d31 && !e.d33 && e.d36, JSON.stringify(e));
  check('no flicker at the boundary', r.flips === 0, `${r.flips} switches in 40 steps between 30.2 and 33.8 m`);
  // (a buffer opens or closes as poses come and go: the second third of the rounds against the last on average)
  const T = rounds / 3 | 0, mean = (k, i) => +(r.log.slice(i, i + T).reduce((n, x) => n + x[k], 0) / T).toFixed(1), mid = (k) => mean(k, T), end = (k) => mean(k, 2 * T);
  if (rounds > 24) for (let i = 0; i < rounds; i += 12) console.log('  rounds', i, JSON.stringify(r.log[i]));
  // (at most one more buffer for each vehicle with a model of its own, two spare)
  const top = Math.max(...r.log.map((x) => x.mb)), k = r.books, more = Math.max(...r.log.map((x) => x.pages)) - p.pages;
  check('memory bounded over deaths, respawns and re-bakes', more <= r.cycled + 2 && end('geometries') <= mid('geometries') + 6 && k.items === k.refs && k.slots === k.counted && k.slots === k.listed,
    `${r.bakes} bakes of ${r.cycled} vehicles; loaded ${p.mb} MB in ${p.pages} buffers, most ${top} MB, ${more} more buffers; ${['mb', 'slots', 'geometries', 'textures'].map((x) => `${x} ${mid(x)} -> ${end(x)}`).join(', ')}; ${JSON.stringify(k)}`);
  check('no errors', !errors.length, errors.slice(0, 2).join('\n'));
  await page.close();
}
async function fallback() {
  const { page, errors } = await open(true);
  const r = await page.evaluate(() => {
    const g = window.__game, R = g.render; g.stop();
    for (let i = 0; i < 60 * 15; i++) g._simulate(1 / 60);
    let batched = 0; R.scene.traverse((o) => { if (o.isBatchedMesh && !/^trees:/.test(o.name)) batched++; /* (fallen trees: a small pool, drawn one by one there) */ });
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
