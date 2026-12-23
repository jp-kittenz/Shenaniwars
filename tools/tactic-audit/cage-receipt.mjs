// The cope cage, from the sapper's trigger to the pixels: a real sapper welds one on a real tank through the game's own job
// (field-ops.js _copeCages), and the scene and the picture are compared before and after, and with a bare tank beside it.
// Usage: node tools/tactic-audit/cage-receipt.mjs --out DIR [--port N]   (the audit build; writes DIR/cage/*.png)
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, out = opt('out', '/tmp/tactic-audit'), port = +opt('port', 4440);
mkdirSync(`${out}/cage`, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: `${out}/app` }, preview: { port, strictPort: true }, logLevel: 'error' }), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 }); page.setDefaultTimeout(240000); page.on('pageerror', (e) => console.log('page error', (e.stack || e.message).slice(0, 600)));
  await page.goto(`http://localhost:${port}/?q=medium&simseed=5&time=noon&weather=clear&arena=lane`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
  const r = await page.evaluate(() => {
    const g = __game, T = g.map.terrain, R = g.render, F = g.fieldOps, D = F.duty; g.stop(); g._menuCamera = () => {}; g.spawnSoldier = () => {};
    for (const k of ['ships', 'shipCrew', 'navalWeapons', 'navalAir', 'navalAI', 'craftOps', 'shipRaids', 'dockOps', 'coastal', 'hospital']) for (const f of ['update', 'fixedUpdate']) if (g[k] && g[k][f]) g[k][f] = () => {};
    for (const s of g.soldiers) { if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.respawnTimer = 1e9; }
    // Two tanks of one kind, one side, ten metres apart, engines off.
    const by = {}; for (const v of g.vehicles.list) if (v.alive && !v.isAircraft && !v.pooled && v.def.armor === 'heavy' && v.spawn.team === 0) { const k = `${v.def.type}|${v.def.key || v.def.label}`; (by[k] || (by[k] = [])).push(v); }
    const pair = Object.values(by).filter((L) => L.length >= 2).sort((a, b) => (b[0].def.type === 'mbt') - (a[0].def.type === 'mbt'))[0], A = pair[0], B = pair[1], X = -450, put = (v, z) => { v.body.setTranslation({ x: X, y: T.height(X, z) + (v.def.ride || 1) + 0.1, z }, true); v.body.setRotation({ x: 0, y: 0.7071068, z: 0, w: 0.7071068 }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.teleported(); };
    for (const v of g.vehicles.list) if (v !== A && v !== B && Math.hypot(v.pos.x - X, v.pos.z) < 60) { v.body.setTranslation({ x: v.pos.x, y: v.pos.y, z: v.pos.z + 300 }, true); v.teleported(); }
    put(A, 0); put(B, 9);
    R.camera.position.set(X + 12, T.height(X, 0) + 5, 4); R.camera.lookAt(X, T.height(X, 0) + 1, 4); R.camera.updateMatrixWorld();
    const run = (s) => { for (let i = 0; i < s * 30; i++) g._simulate(1 / 30); };
    R._govern = () => {}; R.motionBlur = false; R.resScale = 1; R.resize();
    // (vehicles are taken into the drawing batches a few at a time, by the clock)
    const S = g.vehicles, settle = (n) => { for (let i = 0; i < n; i++) { const t = performance.now(); S.stepBake(3); for (const v of [A, B]) v.updateVisual(0, (v.pos.x - R.camera.position.x) ** 2 + (v.pos.z - R.camera.position.z) ** 2); while (performance.now() - t < 7); } };
    run(4); const where = [A, B].map((v) => [v.id, v.pos.x, v.pos.y, v.pos.z, v.alive, v.pooled, v.visual.root.visible, !!v.visual.root.parent, v.body.translation().x]);
    // Everything the renderer has in the space over and round a tank: plain meshes, and copies held in the batches.
    // (over: vertices more than 2.6 m above the ground, which is over this tank's turret roof: hatches, gun, aerials, and any cage)
    const survey = (v) => {
      const o = { meshes: 0, copies: 0, vertices: 0, over: 0, top: -1e9 }, V3 = v.pos.constructor, p = new V3(), roof = T.height(v.pos.x, v.pos.z) + 2.6, near = (x, z) => Math.hypot(x - v.pos.x, z - v.pos.z) < 4.5;
      R.scene.updateMatrixWorld(true);
      R.scene.traverse((m) => {
        if (!m.isMesh || !m.visible || m.isSkinnedMesh) return; for (let q = m.parent; q; q = q.parent) if (!q.visible) return;
        if (m.isBatchedMesh) { const L = m._instanceInfo || m._drawInfo; for (let i = 0; i < L.length; i++) { if (!L[i].active || !L[i].visible) continue; const M = m.matrixWorld.clone(), W = M.clone(); m.getMatrixAt(i, W); const id = L[i].geometryIndex, q = m._geometryInfo[id], P = m.geometry.attributes.position; let hit = false; const c = new V3(); for (let k = q.vertexStart; k < q.vertexStart + (q.vertexCount ?? q.reservedVertexCount); k++) { c.fromBufferAttribute(P, k).applyMatrix4(W); if (!near(c.x, c.z) || c.y > v.pos.y + 8 || c.y < v.pos.y - 3) { if (k === q.vertexStart && Math.hypot(c.x - v.pos.x, c.z - v.pos.z) > 25) break; continue; } hit = true; o.vertices++; o.top = Math.max(o.top, c.y); if (c.y > roof) o.over++; } if (hit) o.copies++; } return; }
        if (m.isInstancedMesh || !m.geometry.attributes.position || !v.visual.root || !(() => { for (let q = m; q; q = q.parent) if (q === v.visual.root) return true; return false; })()) return;
        o.meshes++; const P = m.geometry.attributes.position, c = new V3(); for (let k = 0; k < P.count; k++) { c.fromBufferAttribute(P, k).applyMatrix4(m.matrixWorld); o.vertices++; o.top = Math.max(o.top, c.y); if (c.y > roof) o.over++; }
      });
      o.top = +(o.top - T.height(v.pos.x, v.pos.z)).toFixed(2); return o;
    };
    window.CR = { g, A, B, run, survey, X, T, R };
    const shoot = CR.shoot = (name) => { const cams = { front: [[X + 11, 2.6, 4.5], [X, 1.4, 4.5]], top: [[X + 9, 9.5, -3.5], [X, 1.0, 4.5]] }[name], y = T.height(X, 4.5); R.camera.fov = 50; R.camera.updateProjectionMatrix(); R.camera.position.set(cams[0][0], y + cams[0][1], cams[0][2]); R.camera.lookAt(cams[1][0], y + cams[1][1], cams[1][2]); R.camera.updateMatrixWorld(); g._simulate(1e-4); settle(60); R._shadowFrame = 5; R.render(1e-6); R._shadowFrame = 5; R.render(1e-6); return R.renderer.domElement.toDataURL('image/png'); };
    const out = { where, tank: A.def.label, type: A.def.type, half: A.def.half, png: {}, sceneBefore: 0 }; let n = 0; shoot('front'); out.before = survey(A); out.beside = survey(B); R.scene.traverse(() => { n++; }); out.sceneBefore = n;
    out.png['front-both-bare'] = shoot('front'); out.png['top-both-bare'] = shoot('top');
    // (the same wait with no sapper: how much waving grass, trees and clouds change by themselves)
    run(11); out.png['front-later-still-bare'] = shoot('front'); out.png['top-later-still-bare'] = shoot('top');
    // The sapper: put down 14 m off, given the job by the game, and left to it. The other tank is not to get one.
    const s = g.soldiers.find((o) => o.team === 0 && o.role === 3 && o.ai && !o.isPlayer); s.spawn(X - 14, T.height(X - 14, -4), -4, 1.57); s.ai.reset(); g.bus.emit('spawn', s); const SB = g.vdmg.state(B); SB.cage = 1;
    const log = []; let t0 = g.time, last = -2; while (g.time - t0 < 120 && !(g.vdmg.state(A).cage > 0)) { run(0.5); if (D.kind[s.id] !== last) { last = D.kind[s.id]; log.push([+(g.time - t0).toFixed(1), last === 6 ? 'job: cope cage' : `duty ${last}`]); } if (D.kind[s.id] === 6 && D.work[s.id] > 0 && !log.some((l) => l[1] === 'welding')) log.push([+(g.time - t0).toFixed(1), 'welding']); }
    log.push([+(g.time - t0).toFixed(1), `cage value ${g.vdmg.state(A).cage}`]); SB.cage = 0; out.log = log; CR.s = s;
    out.png['front-welding'] = shoot('front');
    s.alive = false; s.pos.y -= 500; run(1); F._cageT = 1e9;
    shoot('front'); out.after = survey(A); n = 0; R.scene.traverse(() => { n++; }); out.sceneAfter = n; out.cage = [g.vdmg.state(A).cage, g.vdmg.state(B).cage];
    out.png['front-A-caged-B-bare'] = shoot('front'); out.png['top-A-caged-B-bare'] = shoot('top');
    return out;
  });
  for (const [k, v] of Object.entries(r.png)) writeFileSync(`${out}/cage/${k}.png`, Buffer.from(v.split(',')[1], 'base64'));
  // The same view before and after, pixel by pixel.
  const diff = await page.evaluate(async (P) => { const load = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height); }; const o = {}; for (const [n, a, b] of [['front', 'front-later-still-bare', 'front-A-caged-B-bare'], ['top', 'top-later-still-bare', 'top-A-caged-B-bare'], ['front, nothing welded', 'front-both-bare', 'front-later-still-bare'], ['top, nothing welded', 'top-both-bare', 'top-later-still-bare']]) { const p = await load(P[a]), q = await load(P[b]); let k = 0, tank = 0; const W = p.width, H = p.height; for (let i = 0; i < p.data.length; i += 4) if (Math.abs(p.data[i] - q.data[i]) + Math.abs(p.data[i + 1] - q.data[i + 1]) + Math.abs(p.data[i + 2] - q.data[i + 2]) > 30) { k++; const x = (i / 4) % W, y = Math.floor(i / 4 / W); if (n.startsWith('top') || (y < H * 0.56 && x < W * 0.4)) tank++; } o[n] = { changed: k, onAndOverTheCagedTank: tank, of: p.data.length / 4, size: [p.width, p.height] }; } return o; }, r.png);
  // One labelled picture: front and angled from above.
  await page.setContent('<body style="margin:0;background:#1d1b18"></body>'); await page.setViewportSize({ width: 1000, height: 1180 });
  await page.evaluate(({ P, r }) => {
    const box = (src, title, tags) => `<div style="font:600 18px system-ui;color:#fff;margin:14px 0 6px">${title}</div><div style="position:relative"><img src="${src}" style="width:960px;display:block">${tags.map(([x, y, t, c]) => `<div style="position:absolute;left:${x}px;top:${y}px;background:${c};color:#fff;font:600 15px system-ui;padding:4px 9px">${t}</div>`).join('')}</div>`;
    document.body.innerHTML = `<div style="padding:4px 20px">${box(P['front-A-caged-B-bare'], 'Front', [[150, 20, 'cage welded by a sapper (cage = 1)', '#a3301f'], [640, 20, 'bare (cage = 0)', '#2f6a3e']])}${box(P['top-A-caged-B-bare'], 'Angled, from above', [[250, 90, 'cage welded (cage = 1)', '#a3301f'], [700, 190, 'bare (cage = 0)', '#2f6a3e']])}</div>`;
  }, { P: r.png, r });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete)); await page.screenshot({ path: `${out}/cage/cage-side-by-side.png` });
  delete r.png; r.diff = diff; writeFileSync(`${out}/cage/receipt.json`, JSON.stringify(r, null, 1)); console.log(JSON.stringify(r, null, 1));
} finally { await browser.close(); await server.close(); }
