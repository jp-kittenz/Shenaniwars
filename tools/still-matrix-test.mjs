// Nothing freezes: world matrices are made anew only for what moved (src/entities/still-walk.js). Every picture drawn here
// is stopped just before it is drawn, every object in it has its world matrix worked out from the scene down, by three's
// own rules and nothing kept, and the two must be the same to the last bit. Over a battle (vehicles, turrets, wheels,
// doors, men, ships, craft), torn-off turrets in the air and lying, a falling tree, the player's hands, guns and flash, a
// drone's view, and nodes hidden, moved away, hung elsewhere and written directly.
// Usage: npm run build && node tools/still-matrix-test.mjs [--port N] [--dist dir]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const port = +(opt('--port') || 4231), dist = opt('--dist');
const server = await preview({ ...(dist ? { build: { outDir: dist } } : {}), preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failures = 0;
const check = (name, ok, info = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(240000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message));
  await page.goto(`http://localhost:${port}/?q=medium&profile=mobile&simseed=3`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu');
  await page.evaluate(() => document.getElementById('btn-deploy').click());
  await page.waitForFunction(() => window.__game.mode === 'playing');
  const rows = await page.evaluate(async () => {
    const g = window.__game, R = g.render, T = g.map.terrain, h = 1 / 30, out = [], nap = () => new Promise((z) => setTimeout(z, 0));
    g.stop(); R._govern = () => {};
    const M4 = R.scene.matrix.constructor, V3 = g.player.pos.constructor, G = g.vehicles.list[0].visual.root.constructor;
    // ---- the check: three's own way, from the scene down, next to what the game holds
    const pool = [], S = { nodes: 0, bad: 0, frames: 0, moved: new Map(), first: '' };
    const path = (o) => { const a = []; for (let q = o; q && a.length < 5; q = q.parent) a.push(q.name || q.type); return a.join(' < '); };
    const look = (o, above, d) => {
      if (!o.visible) return;
      const W = pool[d] || (pool[d] = { L: new M4(), W: new M4() });
      if (o.matrixAutoUpdate) W.L.compose(o.position, o.quaternion, o.scale); else W.L.copy(o.matrix);
      if (o.matrixWorldAutoUpdate) { if (above) W.W.multiplyMatrices(above, W.L); else W.W.copy(W.L); } else W.W.copy(o.matrixWorld);
      const a = W.W.elements, b = o.matrixWorld.elements; let same = true, sum = 0;
      for (let k = 0; k < 16; k++) { if (a[k] !== b[k]) same = false; sum += a[k] * (k + 1.5); }
      S.nodes++; if (!same) { S.bad++; if (!S.first) S.first = path(o); }
      const was = S.moved.get(o); if (!was) S.moved.set(o, { sum, n: 0 }); else if (was.sum !== sum) { was.sum = sum; was.n++; }
      for (const c of o.children) look(c, W.W, d + 1);
    };
    for (const sc of [R.scene, R.fxScene, R.vmScene]) if (sc) { const was = sc.onBeforeRender; sc.onBeforeRender = function (...a) { S.frames++; look(this, null, 0); return was.apply(this, a); }; }
    const report = (name, need, info) => { out.push([name, S.bad === 0 && S.frames > 0 && need !== false, `${S.nodes} matrices in ${S.frames} scenes, ${S.bad} wrong${S.first ? ', first: ' + S.first : ''}${info ? '; ' + info : ''}`]); S.nodes = S.bad = S.frames = 0; S.first = ''; };
    const turned = (o) => { const m = S.moved.get(o); return m ? m.n : 0; };
    let pin = () => {};
    const draw = () => { pin(); R.render(h); }, run = async (n, every = 1) => { for (let i = 0; i < n; i++) { g._simulate(h); if (i % every === 0) draw(); if (i % 20 === 19) await nap(); } draw(); };
    const see = (x, z, tx, tz, up = 4) => { const f = g.freecam, c = R.camera; if (!f.on) f.toggle(true); const y = Math.max(0, T.height(x, z)) + up, yaw = Math.atan2(-(tx - x), -(tz - z)); pin = () => { if (f.pos) f.pos.set(x, y, z); if (f.vel) f.vel.set(0, 0, 0); f.yaw = f.tYaw = yaw; f.pitch = f.tPitch = -0.12; c.position.set(x, y, z); c.rotation.set(-0.12, yaw, 0, 'YXZ'); }; pin(); };
    const thick = () => { let b = null, m = -1; for (const f of g.capture.flags) { let n = 0; for (const v of g.vehicles.list) if (v.alive && v.occupied && Math.hypot(v.pos.x - f.x, v.pos.z - f.z) < 200) n++; if (n > m) { m = n; b = f; } } see(b.x + 60, b.z + 60, b.x, b.z, 9); };
    // ---- a battle, looked at where the most vehicles are
    for (let k = 0; k < 3; k++) { for (let i = 0; i < 300; i++) g._simulate(h); await nap(); thick(); await run(50, 2); }
    let parts = 0, still = 0; for (const [, m] of S.moved) if (m.n) parts++; else still++;
    report('a battle of 35 seconds: vehicles, men, ships, craft', parts > 100, `${parts} objects moved, ${still} never did`);
    // ---- a turret trained and a hull driven, close by
    const F = g.capture.flags, f = F[F.length >> 1], x = f.x + 14, z = f.z + 14, y = T.height(x, z);
    const free = g.vehicles.list.filter((v) => v.alive && !v.occupied && !v.isAircraft && v.def.kind === 'ground' && !v.def.static && !v.def.trailer && v.visual.mounts && v.visual.mounts.length && v.visual.mounts[0].yaw);
    const put = (v, px, pz) => { v.setEnabled(true); v.body.setTranslation({ x: px, y: T.height(px, pz) + v.def.ride + 0.05, z: pz }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.teleported(); };
    see(x + 18, z + 18, x, z);
    const v0 = free[0]; put(v0, x, z); await run(4); const mount = v0.visual.mounts[0], q0 = turned(mount.yaw);
    for (let i = 0; i < 40; i++) { mount.yaw.rotation.y += 0.05; g._simulate(h); draw(); }
    report('a turret trained by hand on a parked tank', turned(mount.yaw) - q0 >= 25, `it stood otherwise in ${turned(mount.yaw) - q0} pictures`);
    // ---- torn off: in the air, then lying; and the tank as a wreck
    g.turretToss(v0, 40); const flying = g._turrets ? null : v0._tossMesh, was = [];
    for (let i = 0; i < 180; i++) { g._simulate(h); if (i & 1) draw(); was.push(flying.position.y); }
    const air = turned(flying), top = Math.max(...was), end = flying.matrixWorld.elements[13]; draw();
    v0.destroy(); await run(40);
    report('a torn-off turret: thrown up, tumbling, lying', air > 20 && end === flying.position.y && end < top - 1, `moved in ${air} pictures, up to ${(top - y).toFixed(1)} m, lies at ${(end - y).toFixed(1)} m`);
    // ---- props: a tree felled, a wall broken
    const tree = g.map.props.filter((p) => p.type === 'tree' && p._tree && !p.felled)[5]; see(tree.x + 14, tree.z + 14, tree.x, tree.z); await run(4); g.voxels.trees.fell(tree, 1, 0, 'blast'); await run(60);
    report('a tree felled', !!tree.felled);
    // ---- ships and craft from close by
    for (const s of g.ships.list.filter((q) => !q.sunk && !q.stowedIn).slice(0, 14).filter((_, i) => i % 4 === 0)) { see(s.pos.x + s.def.L + 12, s.pos.z + s.def.L + 12, s.pos.x, s.pos.z, 12); await run(12); }
    report('ships and craft from close by');
    // ---- nodes put through everything a node can go through
    const A = new G(), B = new G(), C = new G(), D = new G(); A.add(B); B.add(C); C.add(D); R.scene.add(A); A.position.set(x, y, z); C.position.set(0, 1, 0); D.position.set(1, 0, 0); see(x + 18, z + 18, x, z); draw(); draw();
    const at = (o) => o.matrixWorld.elements.slice(12, 15).map((n) => +n.toFixed(4)).join(); const say = [];
    const want = (name, o, X, Y, Z) => { draw(); if (at(o) !== [x + X, y + Y, z + Z].map((n) => +n.toFixed(4)).join()) say.push(name + ' ' + at(o)); };
    A.position.x += 5; want('parent moved', D, 6, 1, 0);
    B.visible = false; A.position.x += 5; draw(); C.position.y = 2; B.visible = true; want('moved while hidden', D, 11, 2, 0);
    B.visible = false; draw(); draw(); B.visible = true; want('hidden and shown', D, 11, 2, 0);
    A.remove(B); A.position.x += 5; draw(); A.add(B); want('taken off and put back', D, 16, 2, 0);
    C.remove(D); A.add(D); want('hung elsewhere', D, 16, 0, 0);
    C.add(D); want('and back', D, 16, 2, 0);
    A.position.x -= 15; D.getWorldPosition(new V3()); want('asked for before the picture', D, 1, 2, 0);
    A.position.x += 3; A.updateMatrix(); want('composed before the picture', D, 4, 2, 0);
    A.position.x += 3; A.updateMatrixWorld(true); want('walked before the picture', D, 7, 2, 0);
    B.matrixAutoUpdate = false; B.matrix.makeTranslation(0, 7, 0); want('matrix written directly', D, 7, 9, 0);
    B.matrix.makeTranslation(0, 8, 0); want('and again, no flag set', D, 7, 10, 0);
    B.matrixAutoUpdate = true; want('and composed again', D, 7, 2, 0);
    A.scale.setScalar(2); want('scaled', D, 8, 4, 0); R.scene.remove(A);
    report('hidden, moved, hung elsewhere, written directly', say.length === 0, say.join('; ') || '13 places right');
    // ---- the player's hands and gun, firing, walking; a vehicle's seat; a drone
    const P = g.player; pin = () => {}; if (g.freecam.on) g.freecam.toggle(true); if (g.freecam.on) g.freecam.toggle(); P.pos.set(x, y, z); const vm = S.moved.size; let shots = 0;
    for (let i = 0; i < 45; i++) { P.yaw = (P.yaw || 0) + 0.02; if (i % 8 === 0) { P._flashT = 0.06; shots++; } g._simulate(h); draw(); }
    let hands = 0; R.vmScene.traverse((o) => { if (turned(o)) hands++; });
    report('the player\'s hands and gun', hands > 3, `${hands} parts moved, ${S.moved.size - vm} objects new, ${shots} flashes`);
    const tank = free.find((q) => q !== v0 && q.alive && !q.occupied); put(tank, x + 4, z); if (tank.enter(P, 0) >= 0) { await run(30); tank.seatView = true; await run(30); tank.exit(P); } report('in a vehicle', !!tank);
    let flown = ''; for (const kind of ['fpv', 'bomber']) { try { if (g.utilities.launch(P, kind)) flown += kind + ' '; } catch { /* (not this one) */ } await run(40); } report('a drone', undefined, flown || 'none flew');
    // ---- would it see a frozen part? one matrix is spoilt behind the game's back
    const n0 = new G(), n1 = new G(); n0.add(n1); R.scene.add(n0); draw(); draw(); report('(before it)'); out.pop();
    n0.matrixWorld.elements[12] += 0.001; draw();
    out.push(['(the check sees one matrix that is 1 mm off, and no other)', S.bad === 1, `${S.bad} of ${S.nodes} seen, ${S.first}`]);
    return out;
  });
  for (const [n, ok, info] of rows) check(n, ok, info);
  check('no errors', errors.length === 0, errors.slice(0, 2).join(' | ').slice(0, 300));
} catch (e) { check('the test ran', false, (e.stack || e.message).slice(0, 700)); } finally { await browser.close(); await server.close(); }
console.log(failures ? `${failures} FAILED` : 'ALL PASSED'); process.exit(failures ? 1 : 0);
