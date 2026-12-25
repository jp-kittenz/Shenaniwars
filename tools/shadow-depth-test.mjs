// The shadow maps draw depth alone (renderer.js _depthOnly). The same frozen moment is drawn with the colour picture three.js
// gives every shadow map, and without it: not a pixel may differ, by day, by night under lamps and headlights, and through
// night vision; there must be shadow in the picture at all, and no WebGL error. Also reports passes and sizes of the frame.
// Usage: npm run build && node tools/shadow-depth-test.mjs [--dist dist] [--port N] [--q medium] [--shots DIR]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const port = +opt('port', 4971), shots = opt('shots', ''), q = opt('q', 'medium');
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('dist', 'dist') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
if (shots) mkdirSync(shots, { recursive: true });
const run = async (name, time, nvg) => {
  // (a phone of 1600 x 720 pixels, two to the CSS pixel)
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 2 }); page.setDefaultTimeout(300000);
  page.on('pageerror', (e) => check(`${name}: no page error`, false, e.message));
  await page.goto(`http://localhost:${port}/?q=${q}&profile=mobile&simseed=3&time=${time}&weather=clear`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu');
  await page.click('#btn-deploy'); await page.waitForFunction(() => window.__game.mode === 'playing');
  const r = await page.evaluate(async (nvg) => {
    const g = __game, R = g.render, rr = R.renderer, gl = rr.getContext(), M = R.csm; g.stop(); R._govern = () => {}; R.motionBlur = false;
    const F = g.map.bases.find((b) => b.team === g.player.team).flagpole, y0 = g.map.terrain.baseHeight(F.x + 14, F.z + 14), night = g.atmosphere.dark > 0.45;
    const men = () => { const p = g.player; p.pos.set(F.x + 14, y0, F.z + 14); p.vx = p.vz = 0; p.health = 100; if (nvg) { p.goggle = p.goggle || 2; g.optics.nvgDown = true; } };
    for (let i = 0; i < 500; i++) { men(); g._simulate(1 / 30); }
    // the camera stands behind a row of manned vehicles, near the flagpole: by night with their headlights on
    const C = R.camera, near = g.vehicles.list.filter((v) => v.alive && v.driver && !v.isAircraft && !v.def.static && v.grounded > 0 && v.visual.headlights && (!night || v.visual.headlights.lit)).sort((a, b) => Math.hypot(a.pos.x - F.x, a.pos.z - F.z) - Math.hypot(b.pos.x - F.x, b.pos.z - F.z));
    // (the field ambulances: they stand in a row in the open under the floodlights, not inside a garage)
    const v = near.filter((c) => c.def.key === 'pim997')[2]; if (!v) return { none: true };
    const s = Math.sin(v.yaw), k = Math.cos(v.yaw), x = v.pos.x - s * 9 + k * 9, z = v.pos.z - k * 9 - s * 9, y = v.pos.y + 4.5;
    const ax = v.pos.x + Math.sin(v.yaw) * 5, az = v.pos.z + Math.cos(v.yaw) * 5;
    const stand = () => { C.position.set(x, y, z); C.rotation.set(-0.3, Math.atan2(x - ax, z - az), 0, 'YXZ'); C.updateMatrixWorld(true); R.vmVisible = false; };
    stand(); if (night) { g.atmosphere._poolTimer = 0; g.atmosphere.update(1e-4, C.position); g.atmosphere.update(1e-4, C.position); }
    for (let i = 0; i < 8; i++) { stand(); R.render(1 / 30); }
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, maps = M.lights.map((l) => l.shadow.map), P = rr.properties;
    const pic = () => { for (const f of [4, 5]) { stand(); R._shadowFrame = f; R.post.frame = 7; R.post.hasPrev = false; R.post.compositeMat.uniforms.uTime.value = 3; R.render(0); } const d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); return [d, rr.domElement.toDataURL()]; };
    while (gl.getError()) { /* those of before */ }
    const hasColour = () => maps.map((m) => { const was = rr.getRenderTarget(); rr.setRenderTarget(m); const t = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE); rr.setRenderTarget(was); return t !== gl.NONE; });
    const bare = hasColour(), [B, bURL] = pic(), e1 = gl.getError();
    // the colour back, as three.js sets it up
    const only = R._depthOnly; R._depthOnly = () => {};
    for (const m of maps) { const was = rr.getRenderTarget(), tex = P.get(m.texture).__webglTexture; rr.setRenderTarget(m); rr.state.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, m.width, m.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0]); rr.state.unbindTexture(); rr.setRenderTarget(was); }
    const full = hasColour(), [A, aURL] = pic(), e2 = gl.getError(); R._depthOnly = only;
    let diff = 0; for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) diff++;
    const keep = M.lights.map((l) => l.shadow.intensity); M.lights.forEach((l) => { l.shadow.intensity = 0; }); const [N] = pic(); M.lights.forEach((l, i) => { l.shadow.intensity = keep[i]; });
    let shade = 0; for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - N[i]) + Math.abs(A[i + 1] - N[i + 1]) + Math.abs(A[i + 2] - N[i + 2]) > 3) shade++;
    // the passes of a frame, with the size each is drawn at
    const passes = [], set = rr.setRenderTarget, S = R.post, names = new Map([[null, 'screen']]); for (const k in S) if (S[k] && S[k].isRenderTarget) names.set(S[k], k); if (R.finish) { names.set(R.finish.ldr, 'finish.ldr'); names.set(R.finish.smooth, 'finish.smooth'); } maps.forEach((m, i) => names.set(m, `shadow ${i}`));
    rr.setRenderTarget = function (t, ...a) { const n = names.get(t || null) || '?'; if (passes.at(-1)?.[0] !== n) passes.push([n, t ? t.width : w, t ? t.height : h]); return set.call(this, t, ...a); }; for (const f of [4, 5]) { passes.push(['| frame:', 0, 0]); R._shadowFrame = f; R.render(0); } rr.setRenderTarget = set;
    let spots = 0; R.scene.traverseVisible((o) => { if ((o.isSpotLight || o.isPointLight) && o.intensity > 0) spots++; });
    const spot = g.atmosphere.spots.filter((s) => s.light.intensity > 0).length;
    return { view: g.optics.view, optic: !!R.optic, spot, name: v.def.name || v.def.key, bare, full, e1, e2, diff, shade: +(shade / (w * h) * 100).toFixed(2), passes, aURL, bURL, size: [w, h], sizes: maps.map((m) => m.width), spots };
  }, nvg);
  if (r.none) { check(`${name}: a manned vehicle to look at`, false); return r; }
  check(`${name}: the game's shadow maps have no colour, the comparison's have`, r.bare.every((v) => !v) && r.full.every((v) => v), `${r.sizes.join(', ')} px`);
  check(`${name}: the same picture with and without, to the last bit`, r.diff === 0, `${r.diff} of ${r.size[0] * r.size[1] * 4} values differ`);
  if (time === 'night') check(`${name}: a headlight spot is burning`, r.spot > 0, `${r.spot} spots, behind ${r.name}`);
  check(`${name}: night vision ${nvg ? 'on' : 'off'}`, nvg ? r.view === 1 && r.optic : !r.optic);
  check(`${name}: there are shadows in it`, r.shade > 0.2, `${r.shade} % of the picture, ${r.spots} lamps lit`);
  check(`${name}: no WebGL error`, !r.e1 && !r.e2, `${r.e1} ${r.e2}`);
  if (shots) for (const [k, u] of [['before', r.aURL], ['after', r.bURL]]) writeFileSync(`${shots}/shadow-${name}-${k}.png`, Buffer.from(u.split(',')[1], 'base64'));
  await page.close(); return r;
};
try {
  const all = await Promise.all([run('day', 'noon', false), run('night', 'night', false), run('nvg', 'night', true)]);
  console.log('passes of a frame:', all[0].passes.map((p) => (p[1] ? `${p[0]} ${p[1]}x${p[2]}` : p[0])).join(', '));
} catch (e) { check('ran', false, e.message); } finally { await browser.close(); await server.close(); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
