// Main-thread cost of a frame deep in a battle, part by part. The match runs headless on a fixed seed with a made-up clock
// (the game's own time budgets then cut in at the same places every time), night and rain, the phone's HIGH settings, for
// --minutes of match time; then --frames whole frames of 1/30 s (two physics steps, as with MAX STEPS 2) are timed on the
// real clock. Runs of one seed are the same battle for about the first 95 s only (the fingerprints show it; the cause is
// not found): compare builds over several runs and seeds, not one against one. The fingerprint is
// the state of every man and vehicle.
//   npx vite build --minify false --outDir X && node tools/frame-profile.mjs --dist X [--seed 3] [--minutes 10] [--frames 300]
//     [--time night] [--weather rain] [--nvg] [--port 4990] [--json FILE] [--profile FILE.cpuprofile] [--heap FILE] [--lock DIR --of N] [--draw]
//     [--query '&bots=180'] (added to the page's address) [--onestep]
//     [--survey FILE]  what the picture costs instead of the time: at every flag and both bases, at eye height, eight ways round:
//     calls, triangles and shadow calls by owner (the worst frame of each view), and what made each new texture
// --lock DIR --of N: N runs share a machine; all play up to the battle side by side, then each is timed alone (DIR: new, empty).
import { createRequire } from 'node:module'; import { writeFileSync, mkdirSync, readdirSync, rmdirSync } from 'node:fs'; import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const port = +opt('port', 4990), seed = +opt('seed', 3), minutes = +opt('minutes', 10), frames = +opt('frames', 300), lock = opt('lock', ''), of = +opt('of', 1), json = opt('json', ''), prof = opt('profile', ''), heap = opt('heap', ''), nvg = args.includes('--nvg');
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('dist', 'dist') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
let locked = false;
run: try {
  const page = await browser.newPage({ viewport: { width: 780, height: 360 }, deviceScaleFactor: 3 }); page.setDefaultTimeout(1800000);
  page.on('pageerror', (e) => console.log('page error', e.message));
  await page.addInitScript((seed) => {
    window.__now = performance.now.bind(performance); let c = 0, c2 = 0, sim = 0; performance.now = () => (sim ? ++c : ++c2) / 128;   // (steps without rounding: a budget cuts in at the same place whatever was called before; the battle's own clock, and one for the rest)
    // (the battle throws its own dice: three.js takes the names of its objects from Math.random too, and one made a moment
    // earlier or later, in a picture or between two of them, gave the next man another number)
    let st = seed * 104729 + 7, other = 99; const roll = (s) => { let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    window.__sim = (g) => { const f = g._simulate; g._simulate = function (dt) { sim++; try { return f.call(this, dt); } finally { sim--; } };
      // (until here ?simseed= threw them: main.js)
      Math.random = () => (sim ? roll(st = (st + 0x6d2b79f5) >>> 0) : roll(other = (other + 0x6d2b79f5) >>> 0)); };
    window.__dice = (s) => { st = s >>> 0; };
    // (sound runs on the sound card's clock: its throws of the dice are kept apart from the battle's)
    window.__apart = (o) => { let own = 12345; for (let p = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) { if (k === 'constructor' || Object.getOwnPropertyDescriptor(p, k).get || typeof p[k] !== 'function' || Object.hasOwn(o, k) && p !== o) continue; const f = p[k]; o[k] = function (...a) { const was = st, on = sim; st = own; sim = 0; try { return f.apply(this, a); } finally { own = st; st = was; sim = on; } }; } };
    // (what the game puts off comes by the battle's clock, between two stretches of it)
    const later = window.setTimeout.bind(window), Q = []; window.setTimeout = (f, ms, ...a) => { if (!(ms >= 1000) && !sim) return later(f, ms, ...a); Q.push([(g ? g.time : 0) + ms / 1000, f]); return 0; };
    window.__due = () => { for (let i = 0; i < Q.length; i++) if (Q[i][0] <= g.time) { const f = Q[i][1]; Q.splice(i--, 1); f(); } };
    // (the page never runs frames of its own: only those asked for here, or the match would depend on the machine)
    let g; Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } });
  }, seed);
  // (three.js names its objects by Math.random: those throws are taken out of the three.js file, or one buffer more or less in a build,
  // or one made a moment later, would make another battle of it)
  await page.route(/assets\/three-.*\.js$/, async (route) => { const r = await route.fetch(), t = await r.text(), at = t.indexOf('function generateUUID()'), end = t.indexOf('toLowerCase()', at); if (at < 0 || end < 0) throw new Error('generateUUID not found: build with --minify false'); await route.fulfill({ response: r, body: t.slice(0, at) + t.slice(at, end).replaceAll('Math.random()', 'window.__name()') + t.slice(end) }); });
  await page.addInitScript(() => { let n = 7; window.__name = () => { n = (Math.imul(n, 1103515245) + 12345) >>> 0; return n / 4294967296; }; });
  await page.goto(`http://localhost:${port}/?q=high&profile=mobile&simseed=${seed}&time=${opt('time', 'night')}&weather=${opt('weather', 'rain')}${opt('query', '')}`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu'); await page.evaluate(() => document.getElementById('btn-deploy').click()); await page.waitForFunction(() => window.__game.mode === 'playing');
  await page.evaluate(({ seed, nodraw }) => {
    __dice(seed * 7919 + 1); const g = __game, R = g.render, rr = R.renderer, X = window.__X = { P: {}, gc: 0 }; R._govern = () => {};
    R.devicePixelRatio = 0.12; R.resScale = 1; R.resize(); g.stop(); __sim(g); __apart(g.audio); __apart(g.soundscape); if (g.radioLog && g.radioLog.voice) __apart(g.radioLog.voice);
    const P = X.P, now = window.__now, wrap = (o, k, n) => { if (!o || typeof o[k] !== 'function') return; const f = o[k]; o[k] = function (...a) { const t = now(); const r = f.apply(this, a); const e = P[n] || (P[n] = [0, 0, 0]), d = now() - t; e[0] += d; e[1]++; if (d > e[2]) e[2] = d; return r; }; };
    // (the picture itself is made by the processor here, which has no graphics chip: its work would drown the game's. So the
    // draw calls are made up to the driver's door and no further; what the driver itself costs is in none of these figures)
    if (nodraw) { const gl = rr.getContext(), md = rr.extensions.get('WEBGL_multi_draw'), none = () => {}; for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) gl[k] = none; if (md) for (const k of ['multiDrawArraysWEBGL', 'multiDrawElementsWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedWEBGL']) md[k] = none; }
    X.wrap = () => {
      for (const [k, o] of Object.entries(g)) if (o && typeof o === 'object' && k !== 'render' && k !== 'player' && k !== 'freecam' && !Array.isArray(o)) for (const m of ['update', 'fixedUpdate', 'step', 'capture', 'interpolate', 'render', 'place', 'carry', 'flush', 'interact', 'aim']) if (typeof o[m] === 'function') wrap(o, m, `${k}.${m}`);
      const A = g.ai; for (const [o, k, n] of [[A.engine, 'processLos', 'ai / line-of-sight rays'], [A.squads, 'update', 'ai / squads'], [A.orchestrator, 'update', 'ai / vehicle orchestrator'], [A, 'rebuildGrid', 'ai / grids'], [A.commanders[0], 'think', 'ai / commanders'], [A.commanders[1], 'think', 'ai / commanders']]) wrap(o, k, n);
      let any = null; for (const s of g.soldiers) if (s) { any = s; break; }
      if (any) { const pr = Object.getPrototypeOf(any), f = pr.update; X.sold = [0, 0]; pr.update = function (...a) { X.sold[1]++; return f.apply(this, a); }; }
      wrap(g, '_roadkill', '_roadkill'); wrap(R.csm, 'update', 'render / csm.update'); wrap(R, '_cullHide', 'render / cullHide'); wrap(rr.shadowMap, 'render', 'render / shadow maps'); if (R.trees) wrap(R.trees, 'prepare', 'render / trees.prepare');
    };
    // where the player stands: at the flag with the most men about it, looking at the thick of them
    X.cam = () => { const F = g.capture.flags, near = (x, z, r) => { let n = 0; for (const s of g.soldiers) if (s && s.alive && Math.hypot(s.pos.x - x, s.pos.z - z) < r) n++; return n; }; let b = F[0], m = -1; for (const f of F) { const n = near(f.x, f.z, 160); if (n > m) { m = n; b = f; } }
      let mx = 0, mz = 0, n = 0; for (const s of g.soldiers) if (s && s.alive && Math.hypot(s.pos.x - b.x, s.pos.z - b.z) < 200) { mx += s.pos.x; mz += s.pos.z; n++; } if (n) { mx /= n; mz /= n; }
      const T = g.map.terrain, x = b.x + 40, z = b.z + 40, y = T.height(x, z) + 6, yaw = Math.atan2(-(mx - x), -(mz - z)); if (!g.freecam.on) g.freecam.toggle(true); X.at = () => { const F = g.freecam; if (F.pos) F.pos.set(x, y, z); if (F.vel) F.vel.set(0, 0, 0); F.yaw = F.tYaw = yaw; F.pitch = F.tPitch = -0.12; const c = R.camera; c.position.set(x, y, z); c.rotation.set(-0.12, yaw, 0, 'YXZ'); c.updateMatrixWorld(true); }; return `${b.name} (${m} men)`; };
    X.print = () => { let h = 2166136261; const add = (v) => { h = Math.imul(h ^ ((v * 4096) | 0), 16777619); }; for (const s of g.soldiers) if (s) { add(s.pos.x); add(s.pos.y); add(s.pos.z); add(s.health); } for (const v of g.vehicles.list) { add(v.pos.x); add(v.pos.y); add(v.pos.z); add(v.health); } add(g.capture.tickets[0]); add(g.capture.tickets[1]); return (h >>> 0).toString(16); };
  }, { seed, nodraw: !args.includes('--draw') });
  // the match so far, not drawn: a picture moves smoke and sparks by dice too, and leaves the battle a little different each time.
  // Then thirty frames drawn, so that everything is loaded as in a real one
  for (let t = 0; t < minutes * 60; t += 5) await page.evaluate(() => { const g = __game; for (let i = 0; i < 150; i++) g._simulate(1 / 30); __due(); });
  const warm = await page.evaluate(() => __X.print());
  const at = await page.evaluate(([nvg, warm]) => { const g = __game, X = __X, where = X.cam(); if (nvg && g.optics) { g.optics.toggleGoggles && g.optics.toggleGoggles(); } for (let i = 0; i < 30; i++) { g._simulate(1 / 30); X.at(); g.render.render(1 / 30); } X.wrap(); for (let i = 0; i < 20; i++) { g._simulate(1 / 30); X.at(); g.render.render(1 / 30); } return { where, print: warm }; }, [nvg, warm]);
  const survey = opt('survey', ''), pictures = opt('pictures', '');
  // (--pictures PREFIX, with --draw: the phone's whole picture at both bases and two flags, every build from the same moment;
  // the match runs on for one step per picture only)
  if (pictures) {
    const spots = await page.evaluate(() => { const g = __game, B = g.map.bases, F = g.capture.flags; g.render.devicePixelRatio = 1.5; g.render.resize(); __X.cam(); __X.at(); const c = g.render.camera; return [['crowd', c.position.x, c.position.z, c.rotation.y, 4], ['base0', B[0].x, B[0].z, 0.6, 1.7], ['base0-high', B[0].x + 30, B[0].z + 20, 2.2, 14], ['base1', B[1].x, B[1].z, 3.6, 1.7], ['base1-high', B[1].x + 30, B[1].z + 20, 5.4, 14], ...F.slice(0, 2).map((f) => [f.name, f.x + 14, f.z + 14, 0.8, 1.7])]; });
    for (const v of spots) {
      const r = await page.evaluate(([, x, z, yaw, h]) => { const g = __game, R = g.render, c = R.camera, F = g.freecam, y = g.map.terrain.height(x, z) + h;
        const look = () => { if (F.pos) F.pos.set(x, y, z); if (F.vel) F.vel.set(0, 0, 0); F.yaw = F.tYaw = yaw; F.pitch = F.tPitch = -0.04; c.position.set(x, y, z); c.rotation.set(-0.04, yaw, 0, 'YXZ'); c.updateMatrixWorld(true); };
        look(); g.chunks.update(0, c.position, true); g._simulate(1 / 30); look(); for (let i = 0; i < 5; i++) { if (i === 4) g.renderStats.begin(); R.render(1 / 30); } const s = g.renderStats.end();
        return { line: `calls ${s.calls} main ${s.passes.main} shadow ${s.passes.shadow} tris ${s.tris} (${s.shadowTris}) geo ${s.geometries} tex ${s.textures} prog ${s.programs}`, own: s.owners.slice(0, 9).map((o) => `${o.owner} ${o.main}+${o.shadow} ${Math.round(o.tris / 1000)}k (${Math.round(o.shadowTris / 1000)}k)`).join('; '), url: R.renderer.domElement.toDataURL('image/png') }; }, v);
      writeFileSync(`${pictures}-${v[0].replace(/\W+/g, '_')}.png`, Buffer.from(r.url.split(',')[1], 'base64')); console.log(`${v[0]}: ${r.line}\n    ${r.own}`);
    }
    break run;
  }
  if (survey) {
    const out = await page.evaluate(() => {
      const g = __game, R = g.render, st = g.renderStats, T = g.map.terrain, F = g.freecam, c = R.camera, gl = R.renderer.getContext(), made = {}, views = [], mk = gl.createTexture.bind(gl);
      gl.createTexture = () => { const w = new Error().stack.split('\n').slice(2, 14).map((l) => (l.match(/at (\S+)/) || [])[1]).filter(Boolean).join(' < '); made[w] = (made[w] || 0) + 1; return mk(); };
      const spots = [...g.capture.flags.map((f) => [f.name, f.x + 14, f.z + 14]), ...g.map.bases.map((b, i) => ['base ' + i, b.x, b.z])], tex0 = R.renderer.info.memory.textures;
      for (const [name, x, z] of spots) for (let k = 0; k < 8; k++) {
        const y = T.height(x, z) + 1.7, yaw = k * Math.PI / 4, look = () => { if (F.pos) F.pos.set(x, y, z); if (F.vel) F.vel.set(0, 0, 0); F.yaw = F.tYaw = yaw; F.pitch = F.tPitch = 0; c.position.set(x, y, z); c.rotation.set(0, yaw, 0, 'YXZ'); c.updateMatrixWorld(true); };
        look(); if (!k) g.chunks.update(0, c.position, true);
        let best = null, sh = 0;
        for (let i = 0; i < 9; i++) { g._simulate(1 / 30); look(); if (i > 2) st.begin(); R.render(1 / 30); if (i > 2) { const q = st.end(); sh += q.passes.shadow; if (!best || q.calls > best.calls) best = q; } }
        views.push({ name, k, calls: best.calls, main: best.passes.main, shadow: best.passes.shadow, shadowMean: sh / 6, tris: best.tris, shadowTris: best.shadowTris, geo: best.geometries, tex: best.textures, prog: best.programs, owners: best.owners.map((o) => [o.owner, o.main, o.shadow, o.tris, o.shadowTris, o.draws]) });
      }
      gl.createTexture = mk;
      return { t: g.time, tex0, made, views };
    });
    writeFileSync(survey, JSON.stringify(out));
    const V = out.views, k = (n) => `${(n / 1000).toFixed(0)}k`, mean = (f) => V.reduce((a, v) => a + f(v), 0) / V.length, most = (f) => Math.max(...V.map(f));
    console.log(`survey, seed ${seed}, ${out.t.toFixed(0)} s: ${V.length} views; calls mean ${mean((v) => v.calls).toFixed(0)} most ${most((v) => v.calls)}; shadow calls mean ${mean((v) => v.shadowMean).toFixed(0)} most ${most((v) => v.shadow)}; triangles mean ${k(mean((v) => v.tris))} most ${k(most((v) => v.tris))}, shadow ${k(mean((v) => v.shadowTris))} most ${k(most((v) => v.shadowTris))}; geo ${most((v) => v.geo)} tex ${out.tex0} -> ${most((v) => v.tex)} prog ${most((v) => v.prog)}`);
    for (const v of [...V].sort((a, b) => b.shadow - a.shadow).slice(0, 3)) { console.log(` ${v.name} ${v.k * 45} deg: ${v.calls} calls, main ${v.main}, shadow ${v.shadow}, ${k(v.tris)} (${k(v.shadowTris)} shadow)`); for (const o of v.owners.slice(0, 14)) console.log(`   ${o[0].padEnd(34)} main ${String(o[1]).padStart(3)}  shadow ${String(o[2]).padStart(3)}  ${k(o[3]).padStart(5)} (${k(o[4])} shadow)  ${o[5]} drawn`); }
    for (const [w, n] of Object.entries(out.made).sort((a, b) => b[1] - a[1])) console.log(`  textures made ${n}: ${w.slice(0, 260)}`);
    break run;
  }
  if (lock) { mkdirSync(lock, { recursive: true }); writeFileSync(`${lock}/ready-${port}`, ''); while (readdirSync(lock).filter((f) => f.startsWith('ready')).length < of) await new Promise((r) => setTimeout(r, 1000)); for (;;) { try { mkdirSync(`${lock}/turn`); locked = true; break; } catch { await new Promise((r) => setTimeout(r, 2000)); } } }
  const cdp = await page.context().newCDPSession(page), gcs = [];
  // --onestep: before the timed run, 200 frames by turns with two physics steps and with one, side by side in the same battle.
  if (args.includes('--onestep')) { const q = await page.evaluate(() => { const g = __game, now = __now, a = [[], []]; for (let i = 0; i < 200; i++) { const t0 = now(); g._simulate(i & 1 ? 1 / 60 : 1 / 30); a[i & 1].push(now() - t0); __X.at(); g.render.render(1 / 30); } return a.map((v) => { v.sort((x, y) => x - y); return [v.reduce((x, y) => x + y, 0) / v.length, v[50]]; }); });
    console.log(`simulation with two physics steps ${q[0].map((v) => v.toFixed(2)).join(' (median ')}), with one ${q[1].map((v) => v.toFixed(2)).join(' (median ')}) ms, 100 frames each`); }
  cdp.on('Tracing.dataCollected', ({ value }) => { for (const e of value) if (e.ph === 'X' && /^(MinorGC|MajorGC|V8\.GC(Scavenger|MarkCompactor|IncrementalMarking|FinalizeMC|MinorMS)?)$/.test(e.name)) gcs.push([e.name, e.dur / 1000]); });
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'devtools.timeline,v8' });
  if (prof) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
  const r = await page.evaluate((n) => {
    const g = __game, X = __X, R = g.render, info = R.renderer.info, now = __now, sim = [], ren = [], C = { main: 0, shadow: 0, tris: 0, st: 0, k: 0 }; for (const k in X.P) X.P[k] = [0, 0, 0]; X.sold = [0, 0];
    const each = {}; for (const k in X.P) each[k] = []; let alloc = 0, last = performance.memory.usedJSHeapSize; const st = g.renderStats;
    for (let i = 0; i < n; i++) {
      const t0 = now(); g._simulate(1 / 30); const t1 = now(); X.at(); const t2 = now(); R.render(1 / 30); const t3 = now(); sim.push(t1 - t0); ren.push(t3 - t2);
      const h = performance.memory.usedJSHeapSize; if (h > last) alloc += h - last; last = h;
      for (const k in X.P) { const a = each[k] || (each[k] = new Array(i).fill(0)), was = a.sum || 0; a.push(X.P[k][0] - was); a.sum = X.P[k][0]; }
    }
    const worst = sim.map((v, i) => [v + ren[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 5).map(([ms, i]) => [i, +ms.toFixed(0), Object.keys(X.P).map((k) => [k, +each[k][i].toFixed(1)]).sort((a, b) => b[1] - a[1]).slice(0, 7)]);
    const P = {}; for (const k in X.P) { const a = each[k].slice().sort((x, y) => x - y); P[k] = [X.P[k][0] / n, X.P[k][1] / n, X.P[k][2], a[a.length >> 1], a[Math.floor(a.length * 0.95)]]; }
    // calls and triangles: over 12 frames, in which every shadow map has its turns, outside the timed part
    for (let i = 0; i < 12; i++) { st.begin(); R.render(1 / 30); const q = st.end(); C.main += q.passes.main || 0; C.shadow += q.passes.shadow || 0; C.tris += q.tris; C.st += q.shadowTris; C.max = Math.max(C.max || 0, q.passes.shadow || 0); C.k++; if (!C.top || (q.passes.shadow || 0) === C.max) C.top = q.owners.slice().sort((a, b) => b.shadow - a.shadow).slice(0, 14).map((o) => [o.owner, o.main, o.shadow, o.tris, o.shadowTris]); }
    const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }, all = sim.map((v, i) => v + ren[i]), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    return { sim: [mean(sim), q(sim, 0.5), q(sim, 0.95), q(sim, 1)], ren: [mean(ren), q(ren, 0.5), q(ren, 0.95), q(ren, 1)], all: [mean(all), q(all, 0.5), q(all, 0.95), q(all, 1)], P, soldiers: X.sold[1] / n, allocKB: alloc / n / 1024, main: C.main / C.k, shadow: C.shadow / C.k, shadowMax: C.max, tris: C.tris / C.k, shadowTris: C.st / C.k, top: C.top,
      worst, colliders: g.physics.world.colliders.len(), geo: info.memory.geometries, tex: info.memory.textures, prog: info.programs.length, tickets: [...g.capture.tickets].map(Math.round), t: Math.round(g.time), print: X.print() };
  }, frames);
  if (prof) writeFileSync(prof, JSON.stringify((await cdp.send('Profiler.stop')).profile));
  if (heap) {
    // who makes the garbage: every allocation site by bytes, over another 120 frames
    await cdp.send('HeapProfiler.enable'); await cdp.send('HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await page.evaluate(() => { const g = __game; for (let i = 0; i < 120; i++) { g._simulate(1 / 30); __X.at(); g.render.render(1 / 30); } });
    const { profile } = await cdp.send('HeapProfiler.stopSampling'), by = new Map(); let total = 0;
    const walk = (n, up) => { const c = n.callFrame, name = `${c.functionName || '(anonymous)'}:${c.lineNumber + 1}`; const b = n.selfSize; total += b; if (b) { const e = by.get(name) || by.set(name, [0, new Map()]).get(name); e[0] += b; e[1].set(up, (e[1].get(up) || 0) + b); } for (const k of n.children || []) walk(k, name); }; walk(profile.head, '');
    const out = [`garbage by place, KB a frame (sum ${(total / 120 / 1024).toFixed(0)})`, ...[...by].sort((a, b) => b[1][0] - a[1][0]).slice(0, 60).map(([k, e]) => `${(e[0] / 120 / 1024).toFixed(1).padStart(8)}  ${k}  <- ${[...e[1]].sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]).join(', ')}`)];
    writeFileSync(heap, out.join('\n')); console.log(out.slice(0, 45).join('\n'));
  }
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r)); await cdp.send('Tracing.end'); await done;
  if (locked) { rmdirSync(`${lock}/turn`); locked = false; }
  const minor = gcs.filter((e) => e[0] === 'MinorGC').map((e) => e[1]), major = gcs.filter((e) => e[0] === 'MajorGC').map((e) => e[1]), f = (v) => v.toFixed(2), sum = (a) => a.reduce((x, y) => x + y, 0);
  r.gc = { minor: minor.length, minorMs: sum(minor), minorMax: Math.max(0, ...minor), major: major.length, majorMs: sum(major), majorMax: Math.max(0, ...major) }; r.at = at;
  console.log(`seed ${seed}, ${opt('time', 'night')} ${opt('weather', 'rain')}${nvg ? ' NVG' : ''}, ${r.t} s into the match, tickets ${r.tickets.join(' / ')}, at ${at.where}; fingerprint ${at.print} -> ${r.print}`);
  for (const [n, k] of [['whole frame', 'all'], ['simulation', 'sim'], ['drawing', 'ren']]) console.log(`${n.padEnd(12)} mean ${f(r[k][0])}  median ${f(r[k][1])}  95 % ${f(r[k][2])}  worst ${f(r[k][3])} ms`);
  console.log(`calls ${r.main.toFixed(0)} main + ${r.shadow.toFixed(1)} shadow (most ${r.shadowMax}); ${(r.tris / 1000).toFixed(0)}k triangles, ${(r.shadowTris / 1000).toFixed(0)}k of them shadow; geo ${r.geo} tex ${r.tex} prog ${r.prog}; ${r.colliders} colliders`);
  console.log(`garbage ${r.allocKB.toFixed(0)} KB a frame; ${r.gc.minor} minor collections ${f(r.gc.minorMs)} ms (longest ${f(r.gc.minorMax)}), ${r.gc.major} major ${f(r.gc.majorMs)} ms (longest ${f(r.gc.majorMax)}) in ${frames} frames`);
  for (const [k, e] of Object.entries(r.P).sort((a, b) => b[1][0] - a[1][0])) if (e[0] >= 0.04) console.log(`  ${k.padEnd(30)} ${f(e[0]).padStart(6)} ms  median ${f(e[3]).padStart(5)}  95 % ${f(e[4]).padStart(6)}  x${e[1].toFixed(1)}`);
  for (const [i, ms, L] of r.worst) console.log(`  frame ${i}: ${ms} ms: ${L.map((e) => e.join(' ')).join(', ')}`);
  console.log('  shadow calls: ' + r.top.filter((o) => o[2]).map((o) => `${o[0]} ${o[2]} (${(o[4] / 1000).toFixed(1)}k)`).join(', '));
  if (json) writeFileSync(json, JSON.stringify(r));
} finally { if (locked) rmdirSync(`${lock}/turn`); await browser.close(); server.close(); }
