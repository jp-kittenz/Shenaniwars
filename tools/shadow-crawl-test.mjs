// Do shadows hold still while the player moves? The picture is always taken from the same spot; only the shadow maps are
// fitted to a camera that runs, drives, turns or zooms, as the game fits them frame by frame. Standing shadows must not
// change by a pixel: whatever does is crawl. Prints the share of pixels that changed, and the size of a shadow texel.
// Usage: npm run build && node tools/shadow-crawl-test.mjs [--dist dist] [--q high] [--profile mobile] [--port N] [--shots DIR] [--report]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const port = +opt('port', 4961), shots = opt('shots', '');
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('dist', 'dist') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1170, height: 540 } }); page.setDefaultTimeout(900000); page.on('pageerror', (e) => { failed++; console.log('page error', e.message); });
  await page.goto(`http://localhost:${port}/?q=${opt('q', 'high')}&profile=${opt('profile', 'mobile')}&simseed=3&time=noon&weather=clear`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu');
  await page.click('#btn-deploy'); await page.waitForFunction(() => window.__game.mode === 'playing');
  const r = await page.evaluate((shots) => {
    const g = __game, R = g.render, C = R.camera, M = R.csm; g.stop(); R._govern = () => {}; R.motionBlur = false;
    for (let i = 0; i < 30; i++) g._simulate(1 / 30);
    if (!M) return { none: true };
    const F = g.map.bases.find((b) => b.team === g.player.team).flagpole, x = F.x + 14, z = F.z + 14, y = g.map.terrain.baseHeight(x, z) + 2.2;
    // (stood there for a while first: the scenery round him is loaded by then)
    for (let i = 0; i < 150; i++) { const p = g.player; p.pos.set(x, y - 2.2, z); p.yaw = 2.4; p.vx = p.vz = 0; p.health = 100; g._simulate(1 / 30); if (i % 10 === 0) R.render(1 / 30); }
    if (!M) return { none: true };
    const put = (d, yaw, fov) => { C.position.set(x + Math.sin(2.4) * -d, y, z + Math.cos(2.4) * -d); C.rotation.set(-0.12, 2.4 + yaw, 0, 'YXZ'); C.updateMatrixWorld(true); R.setFov(fov); };
    // (nothing that moves by itself, no gun in hand; grass and soldiers stand still because the game does)
    R.vmVisible = false; const update = M.update.bind(M), cv = R.renderer.domElement, gl = R.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const render = () => { M.update = () => {}; R._shadowFrame = 5; R.render(0); const d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); M.update = update; return d; };
    const texels = () => M.lights.map((l) => +((l.shadow.camera.right - l.shadow.camera.left) / l.shadow.mapSize.x).toFixed(4));
    const base = R.baseFov, keep = C.fov;
    const tick = R._zoomTick ? R._zoomTick.bind(R) : () => {}; R._zoomTick = () => {};
    let last = NaN; // (between pictures the camera goes back to the same view: that is no zooming)
    const pic = (d, yaw, fov) => { const held = R._zoomRest; put(d, yaw, fov); if (fov === last) R._zoomRest = held; last = fov; tick(); update(); const t = texels(); const c = R.csm, rest = R._zoomRest; R.csm = null; put(0, 0, base); R.csm = c; R._zoomRest = rest; return { px: render(), t }; };
    pic(0, 0, base); const A = pic(0, 0, base), out = { texel: A.t, rows: [], png: {} };
    if (shots) out.png.still = cv.toDataURL();
    // (and there have to be shadows in the picture at all)
    { const keep = M.lights.map((l) => l.shadow.intensity); M.lights.forEach((l) => { l.shadow.intensity = 0; }); const B = pic(0, 0, base); let n = 0; for (let k = 0; k < B.px.length; k += 4) if (Math.abs(B.px[k] - A.px[k]) + Math.abs(B.px[k + 1] - A.px[k + 1]) > 24) n++; out.shaded = +(n / (w * h) * 100).toFixed(2); M.lights.forEach((l, i) => { l.shadow.intensity = keep[i]; }); pic(0, 0, base); }
    const cmp = (name, list) => { let worst = 0, sum = 0, steps = 0, jumps = 0, T = new Set(), prev = A, png = null; for (const a of list) { const B = pic(...a); T.add(B.t.join('/')); let n = 0; const diff = new Uint8ClampedArray(w * h * 4); for (let k = 0; k < B.px.length; k += 4) { const e = Math.abs(B.px[k] - prev.px[k]) + Math.abs(B.px[k + 1] - prev.px[k + 1]) + Math.abs(B.px[k + 2] - prev.px[k + 2]); const hit = e > 24; if (hit) n++; const o = ((h - 1 - ((k / 4 / w) | 0)) * w + (k / 4) % w) * 4; diff[o] = hit ? 255 : B.px[k] * 0.35; diff[o + 1] = hit ? 40 : B.px[k + 1] * 0.35; diff[o + 2] = hit ? 40 : B.px[k + 2] * 0.35; diff[o + 3] = 255; }
      const s = n / (w * h) * 100; sum += s; steps++; if (s > 0.05) jumps++; if (s >= worst) { worst = s; png = diff; } prev = B; }
      if (shots && png) { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(png, w, h), 0, 0); out.png[name] = c.toDataURL(); }
      out.rows.push({ name, jumps, worst: +worst.toFixed(3), mean: +(sum / steps).toFixed(3), sizes: T.size, texel: [...T].slice(0, 4) }); };
    const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
    cmp('same again', seq(3, () => [0, 0, base]));
    cmp('sprint 6 m/s', seq(8, (i) => [i * 0.2, 0, base]));
    cmp('drive 20 m/s', seq(8, (i) => [i * 0.7, 0, base]));
    cmp('turn 90 deg/s', seq(8, (i) => [0, i * 0.05, base]));
    // (raising a gun takes 8 frames, then it is held: the maps may be fitted anew once, not in every frame)
    cmp('aim (zoom in)', seq(16, (i) => [0, 0, base - Math.min(i, 8) * 2.5]));
    pic(0, 0, base); for (let i = 0; i < 6; i++) pic(0, 0, base);
    cmp('scope 9 deg', seq(16, (i) => [0, 0, base - Math.min(i, 8) * 7.85]));
    C.fov = keep; return out;
  }, !!shots);
  if (r.none) console.log('no cascaded shadows at this quality'); else {
    if (!(r.shaded > 1)) failed++;
    console.log(`${r.shaded > 1 ? 'PASS' : 'FAIL'}  ${r.shaded} % of the picture is in shadow`);
    console.log(`texel sizes at rest: ${r.texel.join(' / ')} m`);
    for (const o of r.rows) { const ok = o.jumps <= (/aim|scope/.test(o.name) ? 1 : 0); if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${o.name.padEnd(16)} pixels changed from one frame to the next: ${o.jumps} jumps, worst ${o.worst} %, mean ${o.mean} %; ${o.sizes} texel size(s) ${o.texel.join(', ')}`); }
    if (shots) { mkdirSync(shots, { recursive: true }); for (const k in r.png) writeFileSync(`${shots}/${k.replace(/[^a-z0-9]+/gi, '-')}.png`, Buffer.from(r.png[k].split(',')[1], 'base64')); }
  }
} finally { await browser.close(); server.close(); }
process.exitCode = failed && !args.includes('--report') ? 1 : 0;
