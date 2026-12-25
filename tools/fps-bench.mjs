// Frame-cost benchmark (rendering on): a battle with a smoke stress scene in view — sky-reaching fire columns, a
// smoke screen and repeated blasts at a point 150 m in front of a fixed camera. Reports the CPU cost of the
// simulation and of building / submitting the frame, and the render time (SwiftShader rasterises on the CPU, so it
// stands in for GPU fill and shader cost), plus how many smoke puffs and particles are alive.
// VIEW=base looks over the player's own base instead (parked and crewed vehicles, no smoke) and times the main thread's
// share of a frame — walking the scene and submitting it — for each culling / sorting setting of the vehicle batches,
// the settings taking turns so that a busy machine slows them alike.
// QUERY='batch=0&profile=mobile' is added to the address; PORT lets two runs share a machine.
// Usage: npm run build && [DIST=150] node tools/fps-bench.mjs [q=medium] [frames=120] [outDir=dist]   (DIST: camera to target, m)
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const q = process.argv[2] || 'medium', frames = +(process.argv[3] || 120), outDir = process.argv[4] || 'dist', dist = +(process.env.DIST || 150);
const server = await preview({ build: { outDir }, preview: { port: +(process.env.PORT || 4182), strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message));
await page.goto(`http://localhost:${process.env.PORT || 4182}/?q=${q}&simseed=3${process.env.QUERY ? `&${process.env.QUERY}` : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
await page.click('#btn-deploy');
await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 60000 });
if (process.env.VIEW === 'base') {
  const r = await page.evaluate((frames) => {
    const g = window.__game, R = g.render, gl = R.renderer.getContext(), px = new Uint8Array(4), T = g.map.terrain, V = g.vehicles.batches;
    g.stop();
    for (let i = 0; i < 60 * 40; i++) g._simulate(1 / 60);
    const base = g.map.bases.find((b) => b.team === g.player.team) || g.map.bases[0], F = base.flagpole;
    g.freecam.toggle(true);
    let yaw = 0;
    const place = () => { const c = R.camera; c.position.set(F.x + 6, T.height(F.x + 6, F.z + 6) + 14, F.z + 6); c.rotation.set(-0.12, yaw, 0, 'YXZ'); g.freecam.yaw = g.freecam.tYaw = yaw; g.freecam.pitch = g.freecam.tPitch = -0.12; g.freecam.vx = g.freecam.vy = g.freecam.vz = 0; };
    place();
    for (let i = 0; i < 90; i++) { g._simulate(1 / 60); place(); }
    let most = -1, best = 0;                                             // the direction with the most to draw
    for (let k = 0; k < 8; k++) { yaw = k * Math.PI / 4; place(); R.render(1 / 60); const n = R.renderer.info.render.triangles; if (n > most) { most = n; best = yaw; } }
    yaw = best;
    for (let i = 0; i < 30; i++) { g._simulate(1 / 60); place(); }
    const sets = V ? [[true, false], [false, false], [true, true], [false, true]] : [null];
    const acc = sets.map(() => ({ submit: [], total: [], tris: [], calls: 0 }));
    for (let i = 0; i < frames; i++) for (let k = 0; k < sets.length; k++) {
      if (sets[k]) V.configure({ cull: sets[k][0], sort: sets[k][1] });
      g._simulate(1 / 60); place();
      R._shadowFrame = i % 6;
      const t = performance.now(); R.render(1 / 60); const t1 = performance.now();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      acc[k].submit.push(t1 - t); acc[k].total.push(performance.now() - t); acc[k].tris.push(R.renderer.info.render.triangles); acc[k].calls = Math.max(acc[k].calls, R.renderer.info.render.calls);
    }
    const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, a.length * p | 0)];
    return acc.map((a, k) => ({ set: sets[k] ? `cull ${sets[k][0] ? 'on ' : 'off'} sort ${sets[k][1] ? 'on ' : 'off'}` : 'no batches', submit: q(a.submit, 0.5), p90: q(a.submit, 0.9), total: q(a.total, 0.5), tris: a.tris.reduce((x, y) => x + y, 0) / a.tris.length, calls: a.calls }));
  }, frames);
  for (const a of r) console.log(`${q} base view, ${a.set}: main thread ${a.submit.toFixed(2)} ms (p90 ${a.p90.toFixed(2)}), with the software GPU ${a.total.toFixed(0)} ms, ${(a.tris / 1e6).toFixed(2)}M triangles, ${a.calls} draw calls at most`);
  console.log(errors.length ? errors.slice(0, 3).join('\n') : 'no errors');
  await browser.close(); await server.close();
  process.exit(errors.length ? 1 : 0);
}
const r = await page.evaluate(([frames, dist, nosmoke]) => {
  const g = window.__game; g.stop();
  for (let i = 0; i < 60 * 30; i++) g._simulate(1 / 60);              // battle under way
  const flag = g.capture.flags.find((f) => f.name === 'LIMA') || g.capture.flags[7];
  const T = g.map.terrain, tx = flag.x, tz = flag.z, ty = T.height(tx, tz);
  // Fixed camera 150 m south of the target, 40 m up, looking at it.
  g.freecam.toggle(true);
  const place = () => { const c = g.render.camera; c.position.set(tx, ty + Math.max(12, dist * 0.27), tz + dist); g.freecam.yaw = g.freecam.tYaw = 0; g.freecam.pitch = g.freecam.tPitch = -0.22; g.freecam.vx = g.freecam.vy = g.freecam.vz = 0; };
  place();
  // Smoke stress: eight burning wrecks with columns, blasts and a smoke screen, built up over 60 s.
  const F = g.fires;
  for (let k = 0; k < 8; k++) { const a = k * 0.785, x = tx + Math.cos(a) * 30, z = tz + Math.sin(a) * 30; F.ignite(x, T.height(x, z), z, 3, 600, 0.6); }
  const boom = (i) => { const a = i * 2.4, x = tx + Math.cos(a) * 20, z = tz + Math.sin(a) * 20; g.combat.blast(x, T.height(x, z) + 0.5, z, 6, 50, null, 'BENCH', true); };
  for (let i = 0; i < 60 * 60; i++) { if (i % 120 === 0) boom(i); if (i % 600 === 0 && g.ai.smoke) g.ai.smoke.deploy(tx, ty + 1, tz + 40, 7, 16, g.time); g._simulate(1 / 60); place(); }
  const sim = [], ren = [], px = new Uint8Array(4);
  for (let i = 0; i < frames; i++) {
    if (i % 120 === 0) boom(i);
    let t = performance.now(); g._simulate(1 / 60); place(); sim.push(performance.now() - t);
    if (nosmoke === '1' || nosmoke === 'fx') g.rocketFX.mesh.visible = false;
    if (nosmoke === '1' || nosmoke === 'points') g.particles.points.visible = false;
    t = performance.now(); g.render.render(1 / 60); { const gl = g.render.renderer.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } ren.push(performance.now() - t);
  }
  const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  const fx = g.rocketFX, P = g.particles;
  let pAlive = 0; for (let i = 0; i < P.capacity; i++) if (P.life[i] > 0) pAlive++;
  // Smoke make-up: puffs by kind and their summed on-screen area (in screens), a fill-cost estimate.
  const cam = g.render.camera, H = g.render.renderer.domElement.height, W = g.render.renderer.domElement.width, f = H * 0.5 / Math.tan(cam.fov * Math.PI / 360);
  const kinds = { column: [0, 0], fire: [0, 0], smoke: [0, 0] }, v = cam.position.clone(), m = cam.matrixWorldInverse;
  const V = new cam.position.constructor();
  // (size and strength of a puff as the shader works them out: rocket-fx.js, VERT; `born` is in half precision)
  const un = (h) => { const e = (h >> 10) & 31, f = h & 1023; return (h & 32768 ? -1 : 1) * (e ? (1 + f / 1024) * 2 ** (e - 15) : f * 2 ** -24); };
  const look = (i) => {
    const [s0, s1, a0, life, , , , , grow, , kind] = Array.from(fx.born.subarray(i * 12, i * 12 + 12), un), age = fx.pos[i * 4 + 3], k = Math.min(1, age / life);
    if (kind === 2) return [s0 + (s1 - s0) * Math.sqrt(k), a0 * Math.min(1, age / 1.2, (1 - k) / 0.28), 'column'];
    if (kind === 1) return [s0 + (s1 - s0) * k, a0 * (1 - k), 'fire'];
    const s = s0 + (s1 - s0) * ((1 - Math.exp(-age * grow * 2.2)) * 0.8 + k * 0.2);
    return [s, a0 * Math.min(1, age / 0.15) * (1 - k) ** 2 * (1 - 0.35 * k) * (s0 / s) ** 0.35, 'smoke'];
  };
  for (let i = 0; i < fx._alive; i++) {
    V.set(fx.pos[i * 4], fx.pos[i * 4 + 1], fx.pos[i * 4 + 2]).applyMatrix4(m);
    const z = -V.z, [sz, alpha, k] = look(i);
    if (z <= 0.5 || alpha < 0.003) continue;
    const px = Math.min(W * 2, sz * f / z), area = (px * px) / (W * H);
    kinds[k][0]++; kinds[k][1] += area;
  }
  return { kinds, sim: med(sim), render: med(ren), smokeAlive: fx._alive, smokeCap: fx.capacity, particlesAlive: pAlive, particleCap: P.capacity,
    calls: g.render.renderer.info.render.calls, fires: F.list.length, plumes: F.list.filter((f) => f.plume).length };
}, [frames, dist, process.env.NOSMOKE || '']);
console.log(`${q} @${dist} m: simulate ${r.sim.toFixed(2)} ms, render ${r.render.toFixed(1)} ms (median of ${frames}); smoke puffs ${r.smokeAlive}/${r.smokeCap}, particles ${r.particlesAlive}/${r.particleCap}, draw calls ${r.calls}, fires ${r.fires} (${r.plumes} columns)`);
if (process.env.KINDS) console.log(JSON.stringify(r.kinds));
console.log(errors.length ? errors.slice(0, 3).join('\n') : 'no errors');
await page.screenshot({ path: process.env.SHOT || '/dev/null' }).catch(() => {});
await browser.close(); await server.close();
