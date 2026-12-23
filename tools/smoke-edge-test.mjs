// Outlines round things in smoke: the picture with the game's half-resolution smoke layer against one with a full-size
// layer (behind a tank at 30 m and at 48 m through a zoom, and in front of one at 45 m).
//   node tools/smoke-edge-test.mjs --out DIR [--dist dist]
import { createRequire } from 'node:module'; import { mkdirSync, writeFileSync } from 'node:fs'; import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright'); const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const port = +opt('port', 4971), out = opt('out'); mkdirSync(out, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('dist', 'dist') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1170, height: 540 } }); page.setDefaultTimeout(900000); page.on('pageerror', (e) => console.log('page error', e.message));
  await page.goto(`http://localhost:${port}/?q=high&profile=mobile&simseed=3&time=noon&weather=clear`); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu'); await page.click('#btn-deploy'); await page.waitForFunction(() => window.__game.mode === 'playing');
  const r = await page.evaluate(() => {
    const g = __game, R = g.render, C = R.camera, T = g.map.terrain, P = R.post; g.stop(); R._govern = () => {}; R.motionBlur = false; for (let i = 0; i < 90; i++) g._simulate(1 / 30);
    const F = g.map.bases.find((b) => b.team === g.player.team).flagpole, x = F.x + 14, z = F.z + 14, dir = 3.15, fx = Math.sin(dir), fz = Math.cos(dir);
    for (let i = 0; i < 150; i++) { const p = g.player; p.pos.set(x, T.baseHeight(x, z), z); p.yaw = dir; p.vx = p.vz = 0; p.health = 100; g._simulate(1 / 30); if (i % 10 === 0) R.render(1 / 30); }
    const v = g.vehicles.list.find((o) => o.alive && o.def.type === 'mbt' && o.team === g.player.team), D = R.renderer.domElement, out = [];
    const read = () => { const c = document.createElement('canvas'); c.width = D.width; c.height = D.height; const k = c.getContext('2d', { willReadFrequently: true }); k.drawImage(D, 0, 0); return k.getImageData(0, 0, c.width, c.height); };
    const png = (im) => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').putImageData(im, 0, 0); return c.toDataURL(); };
    const draw = () => { R.vmVisible = false; R._shadowFrame = 5; R.render(1e-6); return read(); };
    for (const [name, d, fov, back] of [['near', 30, 60, 9], ['far', 48, 40, 14], ['hides', 45, 40, -9]]) {
      const px = x - fx * d, pz = z - fz * d, yaw = Math.atan2(fz, -fx), gy = T.baseHeight(px, pz);
      v.pos.set(px, T.driveHeight(px, pz) + v.def.ride, pz); v.prevPos.copy(v.pos); v.curPos.copy(v.pos); v.body.setTranslation(v.pos, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      v.curQuat.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)); v.prevQuat.copy(v.curQuat);
      C.position.set(x, T.baseHeight(x, z) + 2.4, z); C.rotation.set(-0.02, dir, 0, 'YXZ'); C.updateMatrixWorld(true); R.setFov(fov); g.vehicles.interpolate(1); g.vehicles.update(0.0001, C.position);
      g.particles.life.fill(0); g.particles.update(0.01, C.position); const clear = draw();
      let q = 7; const rnd = () => ((q = (q * 16807) % 2147483647) / 2147483647) - 0.5;
      for (let i = 0; i < 90; i++) g.particles.smoke(px - fx * back + fz * rnd() * 22, gy + 0.6 + (rnd() + 0.5) * 5, pz - fz * back - fx * rnd() * 22, 4, 0.5);
      g.particles.update(0.25, C.position); R.fxVisible = true;
      const now = draw(), w = P.fxRT.width, h = P.fxRT.height, W = P.sceneRT.width, H = P.sceneRT.height;
      const sc = g.particles.material.uniforms.uScale, sc0 = sc.value; const iv = g.particles.material.uniforms.uInvRes.value; sc.value = sc0 * 2; iv.set(1 / W, 1 / H); P.fxRT.setSize(W, H); if (R.onFxResize) R.onFxResize(W, H); R.fxVisible = true; const truth = draw(); sc.value = sc0; iv.set(1 / w, 1 / h); P.fxRT.setSize(w, h); if (R.onFxResize) R.onFxResize(w, h);
      // pixels of the finished picture that are off from the one with full-size smoke, where there is smoke at all
      let bad = 0, sum = 0, smoky = 0; const L = (a, i) => 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2];
      const diff = new ImageData(now.width, now.height);
      for (let i = 0; i < now.data.length; i += 4) { const e = Math.abs(L(now.data, i) - L(truth.data, i)); diff.data[i] = diff.data[i + 1] = diff.data[i + 2] = Math.min(255, e * 6); diff.data[i + 3] = 255; if (Math.abs(L(truth.data, i) - L(clear.data, i)) > 3) smoky++; if (e > 10) bad++; sum += e; }
      out.push({ name, bad, smoky, per: +(1e4 * bad / Math.max(1, smoky)).toFixed(1), mean: +(sum / (now.data.length / 4)).toFixed(3), now: png(now), truth: png(truth), diff: png(diff), vis: R.fxVisible, size: [w, h, W, H, now.width, now.height] });
    }
    return out;
  });
  let worst = 0;
  for (const o of r) { for (const k of ['now', 'truth', 'diff']) writeFileSync(`${out}/${o.name}-${k}.png`, Buffer.from(o[k].split(',')[1], 'base64')); worst = Math.max(worst, o.per); console.log(`${o.name.padEnd(6)} ${o.bad} wrong pixels of ${o.smoky} in smoke (${o.per} in 10,000), mean error ${o.mean}`, o.size.join(' ')); }
  // (stretched as it is, the half-size layer has 225 to 323 wrong pixels in 10,000 round a hull in front of smoke; weighed by depth 139 to 149)
  const ok = worst < 180; console.log(`${ok ? 'PASS' : 'FAIL'}  worst ${worst} in 10,000 (limit 180)`); if (!ok) process.exitCode = 1;
} finally { await browser.close(); server.close(); }
