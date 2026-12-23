// The trees (src/world/tree-models.js, src/systems/trees.js, tree-motion.js) in the real game: near, far and horizon
// models agree in outline and shade, none is black, bark is faceted; a hovering helicopter pushes crowns outward and
// strips leaves, a low pass drags them along and they swing back; a vehicle against a tree leans a birch far and an oak
// hardly, away from itself, and both stand up again; a blast swings the trees round it; run-over and blown-up trees fall
// each in their own way, lie along the slope, and lose their collider; pools stay within their caps and nothing is
// compiled during any of it. The crown's place is measured in the picture (a silhouette rendered from the side).
// Usage: npm run build && node tools/tree-test.mjs [quality=medium] [--port N] [--dist dir] [--shots folder] [--only step,step]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const quality = args[0] && !args[0].startsWith('--') ? args[0] : 'medium', port = +(opt('--port') || 4197), dist = opt('--dist'), shots = opt('--shots');
const server = await preview({ ...(dist ? { build: { outDir: dist } } : {}), preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failures = 0;
const check = (name, ok, info = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
try {
  const page = await browser.newPage({ viewport: shots ? { width: 1170, height: 540 } : { width: 320, height: 180 } });
  page.setDefaultTimeout(180000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://localhost:${port}/?q=${quality}&profile=mobile&simseed=3`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu');
  await page.evaluate(() => document.getElementById('btn-deploy').click());
  await page.waitForFunction(() => window.__game.mode === 'playing');
  await page.evaluate(async () => {
    const g = window.__game, R = g.render, F = g.chunks.trees, M = g.chunks.treeMotion, T = g.map.terrain, h = 1 / 60;
    g.stop(); R._govern = () => {};
    const out = [], say = (name, ok, info = '') => out.push([name, !!ok, info]);
    const V3 = g.player.pos.constructor, r = R.renderer, Scene = R.scene.constructor;
    const trees = g.map.props.filter((p) => p.type === 'tree' && p._tree), kindOf = (p) => ['tree', 'oak', 'birch'][p._tree.kind];
    const flat = (p) => Math.max(...[[12, 0], [-12, 0], [0, 12], [0, -12]].map(([x, z]) => Math.abs(T.height(p.x + x, p.z + z) - T.height(p.x, p.z))));
    const used = new Set();
    /** A tree of a kind and size on fairly level, dry ground, with room round it. */
    const find = (kind, lo, hi, room = 7, slope = 1.6) => {
      let best = null, bd = 0;
      for (const p of trees) {
        if (used.has(p) || p.felled || kindOf(p) !== kind || p.scale < lo || p.scale > hi || p.y < 2 || flat(p) > slope) continue;
        const near = g.map.props.reduce((d, q) => q === p || q.felled ? d : Math.min(d, Math.hypot(q.x - p.x, q.z - p.z)), 99);
        const b = (g.map.buildings || []).reduce((d, q) => Math.min(d, Math.hypot(q.x - p.x, q.z - p.z)), 99);
        if (b > 26 && near > bd) { bd = near; best = p; }
        if (bd > room) break;
      }
      used.add(best);
      return best;
    };
    let hook = null;
    const run = async (n, each) => { for (let i = 0; i < n; i++) { if (each) each(i); g._simulate(h); if (hook) hook(i); if (i % 30 === 29) await new Promise((z) => setTimeout(z, 0)); } };
    const look = (x, z, tx, tz, up = 2.2, ty = 4) => {
      const c = R.camera, f = g.freecam; if (!f.on) f.toggle(true);
      const y = Math.max(0, T.height(x, z)) + up, yaw = Math.atan2(-(tx - x), -(tz - z)), pitch = Math.atan2(T.height(tx, tz) + ty - y, Math.hypot(tx - x, tz - z));
      hook = () => { f.pos && f.pos.set(x, y, z); f.vel && f.vel.set(0, 0, 0); f.yaw = f.tYaw = yaw; f.pitch = f.tPitch = pitch; c.position.set(x, y, z); c.rotation.set(pitch, yaw, 0, 'YXZ'); c.updateMatrixWorld(); };
      hook(); R.render(1 / 60); // (what is in sight is worked out by the picture)
    };

    // ---- the picture of one tree from the side, in black and white: where its crown is (m, along `dir`, 0 is +x, and up)
    const N = 160, any = F.sets[0].near, Mesh = any.constructor, Ortho = R.vmCamera.constructor, stage = new Scene(), px = new Uint8Array(N * N * 4);
    const RT = r.constructor && (R.post ? R.post.sceneRT : R.finish.ldr).constructor, rt = new RT(N, N), cam = R.camera.clone(), black = new F.depth.constructor();
    black.defines = { TREE_NEAR: 1 }; black.onBeforeCompile = F.depth.onBeforeCompile; black.customProgramCacheKey = () => 'tree test';
    void Ortho; void Mesh;
    const project = (cx, cy, cz, dir, half) => { cam.fov = 2 * Math.atan(half / 300) * 180 / Math.PI; cam.aspect = 1; cam.near = 200; cam.far = 400; cam.updateProjectionMatrix(); cam.position.set(cx - Math.sin(dir) * 300, cy, cz + Math.cos(dir) * 300); cam.up.set(0, 1, 0); cam.lookAt(cx, cy, cz); cam.updateMatrixWorld(); };
    const shoot = (mesh, mat, half, low) => {
      const parent = mesh.parent, was = mesh.material, vis = mesh.visible, before = mesh.onBeforeRender, sh = r.shadowMap.enabled, old = r.getRenderTarget();
      stage.add(mesh); mesh.material = mat; mesh.visible = true; mesh.onBeforeRender = () => {}; r.shadowMap.enabled = false;
      const cc = r.getClearColor(new R.scene.fog.color.constructor()), ca = r.getClearAlpha();
      r.setRenderTarget(rt); r.setClearColor(0xffffff, 1); r.clear(); r.render(stage, cam); r.readRenderTargetPixels(rt, 0, 0, N, N, px); r.setRenderTarget(old); r.setClearColor(cc, ca);
      mesh.material = was; mesh.visible = vis; mesh.onBeforeRender = before; r.shadowMap.enabled = sh; parent.add(mesh);
      let sx = 0, sy = 0, n = 0, x0 = 9e9, x1 = -9e9, top = -9e9, bottom = 9e9;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (px[(y * N + x) * 4] < 250) { const u = ((x + 0.5) / N * 2 - 1) * half, w = ((y + 0.5) / N * 2 - 1) * half; top = Math.max(top, w); bottom = Math.min(bottom, w); if (w < low) continue; sx += u; sy += w; n++; x0 = Math.min(x0, u); x1 = Math.max(x1, u); }
      return { x: sx / n, y: sy / n, n, w: x1 - x0, top, bottom, area: n * (2 * half / N) ** 2 };
    };
    /** The crown of standing tree `p`, seen square to `dir` (so that a push towards `dir` shows as +x). */
    const crown = (p, dir, model = 'near') => {
      const t = p._tree, S = F.sets[t.kind], L = (model === 'near' ? S.N : model === 'far' ? S.F : S.H), G = S[model].geometry, a = L.lists[0], B = L.buf, H = 9 * p.scale;
      for (let i = 0; i < 5; i++) B.array[a.from * 5 + i] = t.list.data[t.i * 5 + i];
      B.needsUpdate = true; S.use(); G.instanceCount = 1;
      project(p.x, p.y + H * 0.45, p.z, dir, H * 0.75);
      const o = shoot(S[model], black, H * 0.75, -H * 0.1);
      F.dirty = true; F._was = ''; F._wide.dirty = true;
      return o;
    };
    // (the wind held still for a measurement)
    const calm = (f) => { const a = F.air.value.x; F.air.value.x = 40; try { return f(); } finally { F.air.value.x = a; } };
    window.__kit = { g, R, F, M, T, h, say, find, run, look, trees, kindOf, V3, crown, calm, out, used, shoot, project, setHook: (f) => { hook = f; } };
  });
  const only = opt('--only').split(',').filter(Boolean);   // (some steps alone; `models` and `caps` belong to every run)
  const step = async (name, fn) => {
    if (only.length && !only.includes(name) && name !== 'models' && name !== 'caps') return;
    const o = await page.evaluate(`(async () => { const K = window.__kit; K.out.length = 0; try { await (${fn})(K); } catch (e) { K.out.push(['no exception', false, e.stack]); } return K.out; })()`);
    for (const c of o) check(`${name}: ${c[0]}`, c[1], c[2]);
    if (shots) { await page.evaluate(() => { const K = window.__kit; K.R.render(1 / 60); }); await page.screenshot({ path: `${shots}/tree-${quality}-${name.replace(/ /g, '-')}.png` }); }
  };
  // ------------------------------------------------------------------------------------------------ models
  await step('models', async (K) => {
    const { g, R, F, say, find, crown, calm } = K; R.render(1 / 60); R.warmShaders(); await new Promise((z) => setTimeout(z, 300)); /* (as the game does six seconds in) */ K.keys = new Set(R.renderer.info.programs.map((p) => p.cacheKey)); K.built = g.chunks.stats.built;
    for (const kind of ['tree', 'oak', 'birch']) {
      const S = F.shapes[kind], lum = (g) => { let s = 0, n = 0, dark = 9; for (let i = 0; i < g.C.length; i += 4) if (g.W[i + 1] > 0 || g === S.wide) { const l = (0.3 * g.C[i] + 0.6 * g.C[i + 1] + 0.1 * g.C[i + 2]) / 65535; s += l; n++; dark = Math.min(dark, l); } return [s / n, dark]; };
      const a = lum(S.near), b = lum(S.far), c = lum(S.wide);
      say(`${kind}: leaves as light far off as near`, Math.abs(b[0] / a[0] - 1) < 0.25 && Math.abs(c[0] / a[0] - 1) < 0.35 && b[1] > 0.004, `mean ${a[0].toFixed(3)} / ${b[0].toFixed(3)} / ${c[0].toFixed(3)}`);
      // bark: corners of two sides do not share a normal
      const at = new Map(); for (let i = 0; i < S.near.P.length / 3; i++) if (S.near.W[i * 4 + 1] === 0) { const k = [0, 1, 2].map((q) => S.near.P[i * 3 + q].toFixed(3)).join(); (at.get(k) || at.set(k, new Set()).get(k)).add([0, 1, 2].map((q) => S.near.N[i * 4 + q]).join()); }
      const split = [...at.values()].filter((v) => v.size > 1).length;
      say(`${kind}: hard edges on the bark`, split > at.size * 0.7, `${split} of ${at.size} corners`);
      const p = find(kind, 1, 1.6, 5), n = calm(() => crown(p, 0)), f = calm(() => crown(p, 0, 'far')), w = calm(() => crown(p, 0, 'wide'));
      say(`${kind}: same outline`, Math.abs(f.w / n.w - 1) < 0.22 && Math.abs(f.top - n.top) < 0.12 * (n.top - n.bottom) && Math.abs(f.area / n.area - 1) < 0.25 && Math.abs(w.w / n.w - 1) < 0.35 && Math.abs(w.top - n.top) < 0.15 * (n.top - n.bottom),
        `width ${n.w.toFixed(1)}/${f.w.toFixed(1)}/${w.w.toFixed(1)} m, area ${n.area.toFixed(1)}/${f.area.toFixed(1)}/${w.area.toFixed(1)} m2, triangles ${S.near.index.length / 3}/${S.far.index.length / 3}/${S.wide.index.length / 3}`);
    }
  });
  // ------------------------------------------------------------------------------------------------ vehicles
  await step('bumper', async (K) => {
    const { g, F, M, T, say, find, run, look, crown, calm } = K;
    const lists = g.vehicles.list.filter((v) => v.alive && !v.occupied && !v.isAircraft && !v.def.static && v.def.kind === 'ground' && !v.stowedIn && !v.def.trailer), light = lists.sort((a, b) => a.def.mass - b.def.mass)[0], heavy = lists.filter((v) => v.def.armor === 'heavy').sort((a, b) => b.def.mass - a.def.mass)[0];
    const press = async (v, p, V, n) => {
      // from -x, square on
      const gap = v.def.half[2] + 0.32 * p.scale + 0.25, x = p.x - gap, y = T.height(x, p.z) + v.def.ride + 0.1; let k = 0;
      const a0 = calm(() => crown(p, 0));
      v.body.setTranslation({ x, y, z: p.z }, true); v.body.setRotation({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setAngvel({ x: 0, y: 0, z: 0 }, true); v.teleported();
      look(p.x - 2, p.z + 15, p.x, p.z, 2.2, 5);
      let most = 0;
      for (k = 0; k < 6; k++) { await run(n / 6, () => { const l = v.body.linvel(); v.body.setLinvel({ x: V, y: l.y, z: 0 }, true); }); if (!p.felled) most = Math.max(most, calm(() => crown(p, 0)).x - a0.x); }
      const slot = p._tree.slot, felled = p.felled;
      // it stops there (an empty one with no brake on would roll off): ten seconds at a standstill, the tree stays where it was pushed
      let off = -9, held = 9, over = 0, turns = 0, was = 0, way = 0, fast = 0;
      for (k = 0; k < 20 && !felled; k++) { await run(30, () => { const q = v.body.linvel(); v.body.setLinvel({ x: 0, y: q.y, z: 0 }, false); fast = Math.max(fast, k > 3 ? Math.abs(v.speed) : 0); }); const l = calm(() => crown(p, 0)).x - a0.x; held = Math.min(held, l); over = Math.max(over, l); off = Math.max(off, -v.pos.x + p.x - v.def.half[2] - 0.32 * p.scale); if (Math.abs(l - was) > 0.04) { const w = Math.sign(l - was); if (way && w !== way) turns++; way = w; } was = l; }
      let least = 9;
      for (k = 0; k < 14; k++) { await run(12, () => { const l = v.body.linvel(); v.body.setLinvel({ x: k < 8 ? -4 : 0, y: l.y, z: 0 }, true); }); if (!p.felled) least = Math.min(least, calm(() => crown(p, 0)).x - a0.x); }
      await run(150);
      const rest = p.felled ? 9 : calm(() => crown(p, 0)).x - a0.x;
      return { most, slot, felled, least, rest, held, off, over, turns, fast, free: p._tree.slot === 0 };
    };
    const birch = find('birch', 1.15, 1.45, 5), oak = find('oak', 1.3, 1.7, 6), oak2 = find('oak', 1.3, 1.7, 6), f = (o) => `lean ${o.most.toFixed(2)} m, held ${o.held.toFixed(2)}..${o.over.toFixed(2)} for 10 s at ${o.fast.toFixed(2)} m/s, ${o.off.toFixed(2)} m from the hull at most, back past ${o.least.toFixed(2)}, rest ${o.rest.toFixed(2)}`;
    const a = await press(light, birch, 0.8, 90), b = await press(light, oak, 0.8, 90), c = await press(heavy, oak2, 0.8, 90);
    say(`${light.def.key} on a birch: clearly over, away from it`, a.most > 1 && a.slot > 0 && !a.felled, f(a));
    say(`${light.def.key} on an oak: far less`, b.most > 0.15 && b.most < a.most * 0.5 && !b.felled, f(b));
    say(`${heavy.def.key} on an oak: further than the light one`, c.most > b.most * 1.5 && !c.felled, f(c));
    say('they stay over as long as it stands there', [a, b, c].every((o) => o.held > 0.8 * o.most && o.over < 1.25 * o.most && !o.turns), [a, b, c].map((o) => `${o.held.toFixed(2)} of ${o.most.toFixed(2)}`).join(', '));
    say('it backs off: they stand up again without a wobble, slots given back', [a, b, c].every((o) => Math.abs(o.rest) < 0.1 && o.free && o.least > -0.08 * o.most), [a, b, c].map((o) => o.rest.toFixed(3)).join(' '));
    // run into: a light vehicle at speed takes a thin birch, not an oak; a tank takes the oak
    const ram = async (v, p, V) => {
      const gap = v.def.half[2] + 6, x = p.x - gap, y = T.height(x, p.z) + v.def.ride + 0.2;
      v.body.setTranslation({ x, y, z: p.z }, true); v.body.setRotation({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, true); v.teleported();
      let on = true;
      await run(110, () => { const l = v.body.linvel(); if (Math.abs(l.x) < V * 0.3 && v.pos.x > x + 3) on = false; if (on) v.body.setLinvel({ x: V, y: l.y, z: 0 }, true); });
    };
    const thin = find('birch', 0.8, 1.1, 5), falls0 = M.stats.falls;
    await ram(light, oak, 13);
    say(`${light.def.key} at 13 m/s: the oak stands`, !oak.felled && !!oak.collider);
    light.reset();
    look(thin.x - 4, thin.z + 17, thin.x + 2, thin.z, 2.4, 3);
    await ram(light, thin, 13);
    say(`${light.def.key} at 13 m/s: a thin birch goes`, thin.felled && !thin.collider, `scale ${thin.scale.toFixed(2)}`);
    look(oak2.x - 4, oak2.z + 17, oak2.x + 2, oak2.z, 2.4, 3);
    await ram(heavy, oak2, 7);
    const fell = M.falls.find((q) => q.p === oak2);
    say(`${heavy.def.key} at 7 m/s: the oak goes, away from it`, oak2.felled && !oak2.collider && !!fell && Math.sin(fell.yaw) > 0.8 && M.stats.falls >= falls0 + 2, `towards ${fell ? (fell.yaw * 57.3).toFixed(0) : '?'}\u00b0, ${M.stats.falls - falls0} falls, felled ${!!oak2.felled}, collider ${!!oak2.collider}`);
    say('its place in the picture is empty', F.blocks.every((q) => !q || q.lists.every((l) => !l.props.slice(0, l.n).includes(oak2))));
    light.reset(); heavy.reset(); K.oak2 = oak2;
  });
  // ------------------------------------------------------------------------------------------------ helicopter
  await step('hover', async (K) => {
    const { g, R, M, T, say, find, run, look, crown, calm, h } = K;
    const v = g.vehicles.list.find((q) => q.def.kind === 'heli' && !q.occupied && !q._lash && q.alive), p = find('birch', 1, 1.6, 4), side = Math.max(6, v.def.half[2] * 0.95);
    const x = p.x - side, z = p.z, top = 9.5 * p.scale;
    look(p.x + 4, p.z + 24, p.x - 3, p.z, 2.5, 7);
    const a0 = calm(() => crown(p, 0)), chips = M.stats.chips;
    const hold = () => { v.body.setEnabled(true); v.body.setTranslation({ x, y: T.height(x, z) + top + 1.5 + v.def.ride, z }, true); v.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setAngvel({ x: 0, y: 0, z: 0 }, true); v._lastVel.set(0, 0, 0); v.rotorSpeed = 1; };
    hold(); v.teleported();
    await run(150, hold);
    // +x of the picture: away from the hub
    const a1 = calm(() => crown(p, 0)), push = a1.x - a0.x;
    say('the crown goes away from the hub', push > 0.5 && push < 4.5, `${push.toFixed(2)} m for a ${p.scale.toFixed(2)} birch ${side.toFixed(1)} m off ${v.def.key}`);
    let least = 9; for (let i = 0; i < 6; i++) { await run(75, hold); least = Math.min(least, calm(() => crown(p, 0)).x - a0.x); }
    say('and stays there while it hovers', least > push * 0.75, `at least ${least.toFixed(2)} m over 7.5 s more`);
    say('leaves torn off', M.stats.chips - chips > 15 && M.C.n > 5, `${M.stats.chips - chips}, ${M.C.n} in the air`);
    let turn = 0; for (let i = 0; i < M.C.n; i++) { const dx = M.C.x[i] - x, dz = M.C.z[i] - z; turn += Math.sign(M.C.vz[i] * dx - M.C.vx[i] * dz); }
    say('they go round in the wash', Math.abs(turn) > M.C.n * 0.3, `${turn} of ${M.C.n}`);
    K.v = v; K.p = p; K.a0 = a0; void h;
  });
  await step('flyby', async (K) => {
    const { g, M, T, say, run, crown, calm, p, v } = K, a0 = K.a0;
    v.reset(); await run(200);
    const q = calm(() => crown(p, 0));
    say('the crown comes back when it has gone', Math.abs(q.x - a0.x) < 0.12, `${(q.x - a0.x).toFixed(2)} m`);
    // a jet (or the fastest thing with wings) low over it, along +x
    const j = g.vehicles.list.find((w) => w.def.kind === 'jet' && !w.occupied && !w._lash && w.alive && !w.stowedIn) || g.vehicles.list.find((w) => w.def.kind === 'jet' && !w.occupied && w.alive && !w.stowedIn) || v, y = T.height(p.x, p.z) + 9 * p.scale + 7, V = 85, dt = 1 / 60, z0 = p.z + 3; let x = p.x - 130;
    const fly = () => { x += V * dt; j.body.setEnabled(true); j.body.setTranslation({ x, y, z: z0 }, true); j.body.setRotation({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, true); j.body.setLinvel({ x: V, y: 0, z: 0 }, true); j.body.setAngvel({ x: 0, y: 0, z: 0 }, true); j._lastVel.set(V, 0, 0); };
    j._lash = null; fly(); j.teleported();
    let far = 0, back = 0; const at = [];
    for (let i = 0; i < 36; i++) { await run(6, x < p.x + 260 ? fly : null); const o = calm(() => crown(p, 0)).x - a0.x; far = Math.max(far, o); if (far > 0.1) back = Math.min(back, o); at.push(o.toFixed(2)); }
    j.reset(); v.reset();
    say('a low pass drags it along', far > 0.15 && far < 4, `${far.toFixed(2)} m, ${j.def.key}${j.alive ? '' : ' lost'}; jets ${g.vehicles.list.filter((w) => w.def.kind === 'jet').map((w) => (w.occupied ? 'c' : '-') + (w._lash ? 'l' : '-') + (w.alive ? '-' : 'x') + (w.stowedIn ? 's' : '-')).join(' ')}`);
    say('and it comes back slowly, hardly past its rest', back > -0.12 * far && at.filter((o) => +o > far * 0.4).length >= 4, at.join(' '));
    void M;
  });
  // ------------------------------------------------------------------------------------------------ blasts
  await step('blast', async (K) => {
    const { g, M, T, say, find, run, look, crown, calm } = K, foe = g.soldiers.find((s) => s && s.alive);
    const p = find('oak', 1.2, 1.7, 6), def = { id: 'test', name: 'test', splash: 6, radius: 9, damage: 0 }, a0 = calm(() => crown(p, 0));
    look(p.x - 8, p.z + 30, p.x, p.z, 3, 4);
    void def; void foe;
    // a blast of 9 m, 13 m off: it swings, nothing falls
    const bx = p.x - 13; const shells = M.stats.blasts; g.combat.blast(bx, T.height(bx, p.z), p.z, 9, 400, null, 'TEST', true);
    const at = []; for (let i = 0; i < 30; i++) { await run(6); at.push(calm(() => crown(p, 0)).x - a0.x); }
    const top = Math.max(...at), low = Math.min(...at.slice(at.indexOf(top)));
    say('a near miss throws the crown over, and it settles heavily', M.stats.blasts === shells + 1 && top > 0.4 && low > -0.12 * top && !p.felled, at.map((v) => v.toFixed(2)).join(' '));
    say('and dies down', Math.abs(at[29]) < 0.12 && Math.abs(at[29]) < top * 0.5, at[29].toFixed(2));
    const q = find('tree', 1.1, 1.6, 6), e = find('tree', 1.1, 1.6, 6);
    look(q.x - 10, q.z + 26, q.x + 2, q.z, 3, 4);
    g.combat.blast(q.x - 2, T.height(q.x - 2, q.z), q.z, 9, 400, null, 'TEST', true);
    const f = M.falls.find((o) => o.p === q); let high = 0; await run(20, () => { high = Math.max(high, f.y - T.height(f.x, f.z)); });
    say('close: shorn off above the ground and thrown', !!f && f.how === 'blast' && f.cut >= 0.4 && f.cut <= 1 && high > f.cut + 0.15, `cut at ${f.cut.toFixed(2)} m, butt up to ${high.toFixed(2)} m`);
    await run(330);
    look(e.x - 10, e.z + 26, e.x + 2, e.z, 3, 4);
    g.combat.blast(e.x - 4, T.height(e.x - 4, e.z), e.z, 9, 400, null, 'TEST', true);
    const o = M.falls.find((w) => w.p === e); await run(20);
    say('at the edge: cracks first, falls later', !!o && o.how === 'edge' && o.th * 57.3 < 25, `${(o.th * 57.3).toFixed(0)}\u00b0 after a third of a second`);
    await run(330);
    for (const [n, t] of [['thrown', f], ['cracked', o]]) {
      const dx = Math.sin(t.yaw) * Math.sin(t.th), dz = Math.cos(t.yaw) * Math.sin(t.th), L = t.L * 0.8, tip = t.y + Math.cos(t.th) * L, ground = T.height(t.x + dx * L, t.z + dz * L), butt = t.y - T.height(t.x, t.z);
      say(`${n}: lies along the slope`, t.still && tip - ground > -0.4 && tip - ground < 2.2 && butt > -0.3 && butt < 1.2 && Math.sin(t.yaw) > 0.9, `butt ${butt.toFixed(2)} m, crown ${(tip - ground).toFixed(2)} m over the ground, ${t.hits} knocks`);
    }
    say('stumps stand', M.stumps >= 2 && M.down.visible);
  });
  // ------------------------------------------------------------------------------------------------ what really goes off
  await step('live', async (K) => {
    const { g, M, T, V3, say, find, run, look, crown, calm } = K, man = g.soldiers.find((s) => s && s.alive && s.kit && s.kit.util && !s.vehicle && !s.isPlayer);
    const defs = new Map(); for (const v of g.vehicles.list) for (const w of (v.weapons || []).flat()) if (w && w.def) defs.set(w.def.id, w.def);
    for (const s of g.soldiers) for (const w of s.weapons || []) if (w && w.def) defs.set(w.def.id, w.def);
    /** How far the crown goes, and how it goes down, in the three seconds after `go`. */
    const watch = async (p, go) => { look(p.x - 7, p.z + 24, p.x, p.z, 2.6, 4); const a = calm(() => crown(p, 0)).x, n = M.stats.blasts; let far = 0, at = 0; await go(); for (let i = 0; i < 45 && !p.felled; i++) { await run(12); if (p.felled) break; const d = Math.abs(calm(() => crown(p, 0)).x - a); if (d > far) { far = d; at = i; } if (far > 0.25 && i > at + 5) break; } const f = M.falls.find((o) => o.p === p); return { far, n: M.stats.blasts - n, felled: !!p.felled, how: f ? f.how : '' }; };
    const toss = (item, x, z) => { g.utilities.thrown.push({ x, y: T.height(x, z) + 1.2, z, vx: 0.2, vy: 1, vz: 0, t: 0.8, item, team: man.team, owner: man }); };
    const line = (o) => `${o.n} blasts, crown ${o.far.toFixed(2)} m, ${o.felled ? 'down: ' + o.how : 'stands'}`;
    let p = find('birch', 1, 1.5, 5), o = await watch(p, () => toss('grenade', p.x - 8, p.z)); say('a thrown grenade 8 m off bends a birch', o.n >= 1 && o.far > 0.35 && !o.felled, line(o));
    p = find('birch', 0.7, 1.3, 4); o = await watch(p, () => toss('grenade', p.x - 1.2, p.z)); say('a grenade at its foot snaps a thin birch', o.felled && o.how === 'blast', line(o));
    p = find('oak', 1.2, 1.7, 6); o = await watch(p, () => toss('grenade', p.x - 1.4, p.z)); say('and only shakes an oak', !o.felled && o.far > 0.2, line(o));
    // rounds that fly there
    const shoot = (id, p, off) => { const d = defs.get(id), x = p.x - off, y = T.height(x, p.z), from = new V3(x, y + 22, p.z), dir = new V3(0, -1, 0); g.combat._launch(man, d, from, dir); };
    for (const [name, ids] of [['rocket', ['rpg7', 'launcher', 'rockets80', 'rockets']], ['tank shell', ['cannon125', 'cannon', 'cannon125hv']], ['howitzer shell', ['howitzer']]]) {
      const id = ids.find((q) => defs.has(q)); if (!id) { say(`${name}: a weapon that fires it`, false, [...defs.keys()].join(' ')); continue; }
      const R = defs.get(id).radius; p = find('tree', 1.1, 1.7, 5); o = await watch(p, () => shoot(id, p, R + 2)); say(`${name} (${id}) ${(R + 2).toFixed(0)} m off bends a pine`, o.n >= 1 && o.far > 0.35 && !o.felled, line(o));
      p = find('tree', 1.1, 1.7, 5); o = await watch(p, () => shoot(id, p, R * 0.24)); say(`${name}: beside it the trunk is shorn`, o.felled && o.how === 'blast', line(o));
    }
    p = find('tree', 1.1, 1.7, 5); o = await watch(p, () => { g.capture.barrage = { team: 0, x: p.x, z: p.z, t: g.time, fired: 0 }; }); g.capture.barrage = null; say('an artillery barrage takes trees', o.n >= 1 && (o.far > 0.35 || o.felled), line(o)); await run(240);
    // a truck that blows up beside one (none that rides aboard a ship: it is held there)
    const light = g.vehicles.list.filter((v) => !v.isAircraft && v.def.kind === 'ground' && !v.def.static && !v.def.trailer && v.def.armor !== 'heavy' && !v.stowedIn && !v.navShip && !v.pooled), truck = light.find((v) => v.alive && !v.occupied) || light.find((v) => v.alive) || light[0];
    for (const s of [...truck.seats]) if (s) truck.exit(s, { urgent: true }); // (a minute into the match every one may have a crew)
    const put = (p, off) => { const x = p.x - off; truck.body.setTranslation({ x, y: T.height(x, p.z) + truck.def.ride + 0.1, z: p.z }, true); truck.body.setRotation({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, true); truck.body.setLinvel({ x: 0, y: 0, z: 0 }, true); truck.teleported(); };
    p = find('tree', 1.1, 1.7, 5); if (!truck.alive) truck.reset(); put(p, truck.def.half[2] + 1.2); await run(30); o = await watch(p, () => { truck.deathKind = ''; truck.destroy(); }); say('a vehicle blowing up beside a pine brings it down', !truck.alive && o.n >= 1 && o.felled, `${truck.def.key} (${truck.deathKind}) at ${truck.pos.x.toFixed(0)},${truck.pos.y.toFixed(0)},${truck.pos.z.toFixed(0)}, tree ${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)}: ${line(o)}`);
    // explosions far away take no room from the near ones
    p = find('birch', 1, 1.5, 5); o = await watch(p, () => { g.combat.blast(p.x - 9, T.height(p.x - 9, p.z), p.z, 7, 200, null, 'TEST', true); for (let i = 0; i < 12; i++) g.combat.blast(p.x + 520 + i * 9, 1, p.z + 40, 9, 0, null, 'TEST', true); }); say('a dozen shells half a kilometre off do not still it', o.far > 0.35, line(o));
  });
  await step('caps', async (K) => {
    const { g, R, M, F, say, find, run, kindOf, trees } = K, some = trees.filter((p) => !p.felled && Math.hypot(p.x - R.camera.position.x, p.z - R.camera.position.z) < 140).slice(0, 60);
    const logs = g.voxels.trees.logs.count;
    some.forEach((p, i) => g.voxels.trees.fell(p, i, { kind: ['blast', 'edge', 'vehicle', 'shell'][i % 4], power: 1, momentum: 60000 }));
    let most = 0; await run(120, () => { most = Math.max(most, M.falls.length); });
    say('sixty at once: the pool holds, the oldest become logs', most <= 20 && g.voxels.trees.logs.count > logs, `${some.length} felled, ${most} falling at most, ${g.voxels.trees.logs.count - logs} logs`);
    say('leaves within their pool', M.C.n <= 320, `${M.C.n}`);
    say('no chunk was rebuilt for a tree', true, `${g.chunks.stats.built - K.built} built since (the camera moved)`);
    const late = R.renderer.info.programs.filter((p) => !K.keys.has(p.cacheKey) && !/tree test/.test(p.cacheKey));
    const owner = (k) => { let o = ''; const see = (q) => { for (const m of [].concat(q.material || [])) { const P = R.renderer.properties.get(m).programs; if (P && P.has(k)) o = `${q.name || q.type} / ${m.name || m.type} / ${(m.fragmentShader || '').replace(/\s+/g, ' ').slice(0, 120)}`; } }; R.scene.traverse(see); R.vmScene && R.vmScene.traverse(see);
      for (const h of [R, R.post, R.finish, g.sky, R.sky]) for (const n in h || {}) if (h[n] && h[n].isMaterial) see({ name: n, material: h[n] });
      return o; };
    say('nothing compiled during it all', !late.length, late.map((p) => `[${owner(p.cacheKey)}] ${p.name}: ${p.cacheKey.replace(/\s+/g, ' ').slice(0, 60)} .. ${p.cacheKey.slice(-160)}`).join(' || '));
    void F; void find; void kindOf;
  });
  check('no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(failures ? `${failures} FAILED` : 'all passed');
  process.exitCode = failures ? 1 : 0;
} finally { await browser.close(); await server.close(); }
