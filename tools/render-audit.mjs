// Draw-call audit: boots the built game, lets the battle run, then renders from fixed cameras and splits one
// frame's draw calls by pass (shadow cascades, scene, view model, smoke layer, post quads) and by owner (the game
// system holding the mesh). Also reports renderer.info.render (calls, triangles), renderer.info.memory
// (geometries, textures), the shader program count, WEBGL_multi_draw support and the median render time.
// renderer.info.autoReset is off in renderer.js and reset at the start of render(), so the numbers are a whole frame.
// Usage: npm run build && node tools/render-audit.mjs [q=high] [--json out.json] [--budget N] [--cams spawn,park,...]
//   (--budget: exit 1 when any camera's total frame calls reach N)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const q = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || 'high';
const jsonOut = opt('--json'), budget = +(opt('--budget') || 0), top = +(opt('--top') || 14);
const cams = (opt('--cams') || 'spawn,park,town,harbour').split(',');

const server = await preview({ preview: { port: 4188, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message));
await page.goto(`http://localhost:4188/?q=${q}&simseed=3`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 300000 });
await page.click('#btn-deploy');
await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 120000 });

const out = await page.evaluate(async ([cams]) => {
  const g = window.__game, R = g.render, rr = R.renderer, sc = R.scene, T = g.map.terrain;
  g.stop();
  for (let i = 0; i < 60 * 20; i++) g._simulate(1 / 60);   // the battle under way (fixed seed)
  const gl = rr.getContext(), px = new Uint8Array(4);
  const env = {
    multiDraw: !!rr.extensions.has('WEBGL_multi_draw'), webgl2: rr.capabilities.isWebGL2 !== false,
    renderer: (() => { const d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); })(),
  };

  // ---- owners: every Object3D the game systems hold (2 levels deep), the nearest labelled ancestor names a mesh
  const lab = new Map();
  const tag = (o, l) => { if (o && o.isObject3D && !lab.has(o)) lab.set(o, l); };
  const scan = (v, l, depth) => {
    if (!v || typeof v !== 'object' || depth > 2) return;
    if (v.isObject3D) { tag(v, l); return; }
    if (v.isMaterial || v.isBufferGeometry || v.isTexture || ArrayBuffer.isView(v)) return;
    if (Array.isArray(v)) { if (v.length < 5000) for (const e of v) { if (e && typeof e === 'object') { if (e.isObject3D) tag(e, l + '[]'); else if (e.visual && e.visual.root) tag(e.visual.root, l + '[].visual'); else scan(e, l + '[]', depth + 1); } } return; }
    if (v instanceof Map) { for (const e of v.values()) scan(e, l + '{}', depth + 1); return; }
    for (const f of Object.keys(v)) { let x; try { x = v[f]; } catch { continue; } if (x && typeof x === 'object') scan(x, `${l}.${f}`, depth + 1); }
  };
  for (const k of Object.keys(g)) { const s = g[k]; if (!s || typeof s !== 'object' || s === R || k === 'soldiers' || k === 'map') continue; scan(s, k, 0); }
  for (const k of ['sun', 'hemi', 'sky', 'vmScene', 'fxScene']) if (R[k]) scan(R[k], 'render.' + k, 1);
  const labelOf = (o) => {
    let x = o;
    while (x) { if (lab.has(x)) return lab.get(x); if (x.parent === sc || !x.parent) break; x = x.parent; }
    const geo = o.geometry, n = geo && geo.attributes && geo.attributes.position ? geo.attributes.position.count : 0;
    const col = o.material && o.material.color ? '#' + o.material.color.getHexString() : '';
    return `?${(x || o).name || (x || o).type}:${o.type}:${(geo && geo.type) || ''}:${n}v:${o.material && o.material.type}${col}`;
  };
  // Vehicle state of a mesh: proxy (baked stand-in), batch, or the full model
  const vehState = new Map();
  for (const v of g.vehicles.list) if (v.visual && v.visual.root) vehState.set(v.visual.root, v);

  const frame = () => { const t = performance.now(); g.render.render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; };

  const measure = () => {
    const C = {}; let phase = 'main';
    const bump = (l, p) => { const e = C[l] || (C[l] = { main: 0, shadow: 0, other: 0 }); e[p]++; };
    const hooked = [];
    const hook = (root) => root.traverse((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite)) return;
      const l = labelOf(o), b = o.onBeforeRender, bs = o.onBeforeShadow; hooked.push([o, b, bs]);
      o.onBeforeRender = function (...a) { bump(l, phase); return b.apply(this, a); };
      o.onBeforeShadow = function (...a) { bump(l, 'shadow'); return bs ? bs.apply(this, a) : undefined; };
    });
    hook(sc); if (R.fxScene) hook(R.fxScene); if (R.vmScene) hook(R.vmScene);
    const passes = {}; const or = rr.render.bind(rr);
    const name = (s) => (s === sc ? 'scene' : s === R.fxScene ? 'smoke' : s === R.vmScene ? 'viewmodel' : s.isMesh ? 'post' : 'other');
    rr.render = (s, c) => { const b = rr.info.render.calls; phase = s === sc ? 'main' : 'other'; or(s, c); const k = name(s); passes[k] = (passes[k] || 0) + rr.info.render.calls - b; };
    const osm = rr.shadowMap.render.bind(rr.shadowMap); let shadow = 0, shadowRenders = 0;
    rr.shadowMap.render = (...a) => { const b = rr.info.render.calls; osm(...a); shadow += rr.info.render.calls - b; shadowRenders++; };
    frame();
    const info = rr.info;
    const res = { calls: info.render.calls, tris: info.render.triangles, geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs ? info.programs.length : -1 };
    rr.render = or; rr.shadowMap.render = osm; for (const [o, b, bs] of hooked) { o.onBeforeRender = b; o.onBeforeShadow = bs; }
    passes.scene = (passes.scene || 0) - shadow;   // (the shadow maps are drawn inside the scene's render call)
    passes.shadow = shadow; passes.shadowMaps = shadowRenders;
    const rows = Object.entries(C).map(([k, v]) => ({ k, ...v, t: v.main + v.shadow + v.other })).sort((a, b) => b.t - a.t);
    // vehicles by state, in view (full model meshes / proxies)
    const vs = { full: 0, proxy: 0, batched: 0, hidden: 0, meshesFull: 0 };
    for (const v of g.vehicles.list) {
      const r = v.visual && v.visual.root; if (!r) continue;
      if (!r.visible) { vs.hidden++; continue; }
      if (v._batchSlot != null && v._batched) vs.batched++; else if (v._proxyOn) vs.proxy++; else { vs.full++; r.traverseVisible((o) => { if (o.isMesh) vs.meshesFull++; }); }
    }
    return { ...res, passes, vehicles: vs, rows };
  };

  // ---- cameras
  const p = g.player, team = p.team, fc = g.freecam;
  const look = (x, y, z, tx, ty, tz) => {
    const c = R.camera; c.position.set(x, y, z);
    const dx = tx - x, dy = ty - y, dz = tz - z, h = Math.hypot(dx, dz);
    fc.yaw = fc.tYaw = Math.atan2(-dx, -dz); fc.pitch = fc.tPitch = Math.atan2(dy, h); fc.vx = fc.vy = fc.vz = 0;
    c.rotation.set(fc.pitch, fc.yaw, 0, 'YXZ');
  };
  const from = (tx, tz, back, up, dirx, dirz) => { const ty = T.height(tx, tz); const n = Math.hypot(dirx, dirz) || 1; return [tx - dirx / n * back, Math.max(ty, 0) + up, tz - dirz / n * back, tx, Math.max(ty, 0) + 2, tz]; };
  const base = g.map.bases.find((b) => b.team === team) || g.map.bases[0];
  const ground = g.vehicles.list.filter((v) => v.alive && v.team === team && v.def.kind !== 'jet' && Math.hypot(v.pos.x - base.flagpole.x, v.pos.z - base.flagpole.z) < 400);
  const cen = (L) => { let x = 0, z = 0; for (const v of L) { x += v.pos.x; z += v.pos.z; } return L.length ? [x / L.length, z / L.length] : [base.flagpole.x, base.flagpole.z]; };
  const [px0, pz0] = cen(ground);
  const lima = g.capture.flags.find((f) => f.name === 'LIMA') || g.capture.flags[7];
  const myShips = (g.ships ? g.ships.list : []).filter((s) => s.team === team && !s.def.small);
  const [sx0, sz0] = myShips.length ? cen(myShips.map((s) => ({ pos: s.pos || s.position || s.root.position }))) : [base.flagpole.x, base.flagpole.z];
  const camDefs = {
    spawn: null,                                                                     // the player's own view
    park: from(px0, pz0, 70, 30, px0 - base.flagpole.x || 1, pz0 - base.flagpole.z),  // over the vehicle park
    town: from(lima.x, lima.z, 150, 40, 0, -1),                                       // LIMA from 150 m (as fps-bench)
    harbour: from(sx0, sz0, 260, 60, sx0 - base.flagpole.x || 1, sz0 - base.flagpole.z), // the fleet alongside
  };
  const results = {};
  for (const name of cams) {
    const cd = camDefs[name];
    if (cd === undefined) { results[name] = { error: 'unknown camera' }; continue; }
    if (cd) { if (!fc.on) fc.toggle(true); } else if (fc.on) fc.toggle(false);
    const place = () => { if (cd) look(...cd); };
    for (let i = 0; i < 120; i++) { g._simulate(1 / 60); place(); }   // stream chunks, settle proxies
    for (let i = 0; i < 4; i++) { place(); frame(); }
    const times = []; for (let i = 0; i < 24; i++) { g._simulate(1 / 60); place(); times.push(frame()); }
    times.sort((a, b) => a - b);
    place();
    const m = measure();
    m.renderMs = +times[12].toFixed(1);
    m.cam = R.camera.position.toArray().map((x) => +x.toFixed(0));
    m.dpr = +(R.resScale * R.devicePixelRatio).toFixed(2);
    results[name] = m;
  }
  if (fc.on) fc.toggle(false);
  return { env, results };
}, [cams]);

let over = 0;
console.log(`render-audit q=${q}  WEBGL_multi_draw ${out.env.multiDraw ? 'yes' : 'NO'}  webgl2 ${out.env.webgl2}  (${out.env.renderer})`);
for (const [name, r] of Object.entries(out.results)) {
  if (r.error) { console.log(`${name}: ${r.error}`); continue; }
  if (budget && r.calls >= budget) over++;
  const P = r.passes;
  console.log(`\n[${name}] calls ${r.calls}  tris ${(r.tris / 1000).toFixed(0)}k  geometries ${r.geometries}  textures ${r.textures}  programs ${r.programs}  render ${r.renderMs} ms  res ${r.dpr}x  cam ${r.cam.join(',')}`);
  console.log(`  passes: scene ${P.scene}  shadow ${P.shadow} (${P.shadowMaps} maps)  viewmodel ${P.viewmodel || 0}  smoke ${P.smoke || 0}  post ${P.post || 0}  other ${P.other || 0}`);
  const V = r.vehicles;
  console.log(`  vehicles: full ${V.full} (${V.meshesFull} meshes)  proxy ${V.proxy}  batched ${V.batched}  hidden ${V.hidden}`);
  for (const e of r.rows.slice(0, top)) console.log(`  ${String(e.t).padStart(4)}  main ${String(e.main).padStart(3)}  shadow ${String(e.shadow).padStart(3)}  other ${String(e.other).padStart(2)}  ${e.k}`);
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ q, ...out }, null, 1));
console.log(errors.length ? '\nerrors:\n' + errors.slice(0, 3).join('\n') : '\nno errors');
await browser.close(); await server.close();
if (budget && over) { console.log(`FAIL: ${over} camera(s) at or over ${budget} calls`); process.exit(1); }
if (errors.length) process.exit(1);
