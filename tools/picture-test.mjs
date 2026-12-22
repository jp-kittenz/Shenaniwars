// The finished picture (src/systems/renderer.js setPicture): FXAA and the sharpened upscale on a phone-sized screen.
// Checks the canvas and target sizes, that the targets follow a change of the render resolution, that the passes keep
// colours (same average picture as without them: right colour space) and add no fringes, and counts passes.
// Usage: npm run build && node tools/picture-test.mjs [quality=medium] [--port N] [--shots folder]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const q = args[0] && !args[0].startsWith('--') ? args[0] : 'medium', port = +(opt('--port') || 4197), shots = opt('--shots');
const server = await preview({ preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 780, height: 360 }, deviceScaleFactor: 3 });
const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /shader|GL_INVALID|THREE/i.test(m.text()))) errors.push(m.text()); });
let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); if (!ok) failures++; };
await page.goto(`http://localhost:${port}/?q=${q}&profile=mobile&simseed=3&time=noon&weather=clear`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
const menu = await page.evaluate(() => ({ aa: [...document.querySelectorAll('#aa-row .sel')].map((b) => b.textContent), sharp: [...document.querySelectorAll('#sharp-row .sel')].map((b) => b.textContent), css: getComputedStyle(document.getElementById('game')).imageRendering }));
if (shots) await page.screenshot({ path: `${shots}/menu-${q}.png` });
await page.click('#btn-deploy');
await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 60000 });
const r = await page.evaluate((shots) => {
  const g = window.__game, R = g.render, c = R.camera, gl = R.renderer.getContext(), cv = R.renderer.domElement; g.stop();
  for (let i = 0; i < 60 * 12; i++) g._simulate(1 / 60);
  g.freecam.toggle(true); R._govern = () => {}; R.motionBlur = false;
  const F = g.map.bases.find((b) => b.team === g.player.team).flagpole;
  c.position.set(F.x + 6, g.map.terrain.height(F.x + 6, F.z + 6) + 5, F.z + 6); c.rotation.set(-0.05, 2.4, 0, 'YXZ'); c.updateMatrixWorld();
  const out = { modes: {}, png: {} };
  const small = document.createElement('canvas'); small.width = 195; small.height = 90; const sx = small.getContext('2d', { willReadFrequently: true });
  const grab = (name, o) => {
    R.setPicture(o); R._shadowFrame = 5; R.render(1e-6); R._shadowFrame = 5; R.render(1e-6);
    // (at the screen's size, stretched as the browser would)
    const full = document.createElement('canvas'); full.width = 2340; full.height = 1080; const x = full.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'low';
    x.drawImage(cv, 0, 0, 2340, 1080); sx.drawImage(full, 0, 0, 195, 90);
    const mean = [...sx.getImageData(0, 0, 195, 90).data], d = x.getImageData(0, 0, 2340, 540).data;
    let edge = 0; for (let y = 0; y < 540; y += 3) for (let i = 0; i < 2338; i++) { const k = (y * 2340 + i) * 4; edge += Math.abs(d[k + 1] - d[k + 5]); }
    if (shots) { const crop = document.createElement('canvas'); crop.width = 1170; crop.height = 540; crop.getContext('2d').drawImage(full, 585, 300, 1170, 540, 0, 0, 1170, 540); out.png[name] = crop.toDataURL('image/png'); }
    let hi = 0, lo = 255; for (let k = 1; k < d.length; k += 4) { if (d[k] > hi) hi = d[k]; if (d[k] < lo) lo = d[k]; }
    out.modes[name] = { canvas: [cv.width, cv.height], drawn: [R.pixelWidth, R.pixelHeight], scene: R.post ? [R.post.sceneRT.width, R.post.sceneRT.height] : null, calls: R.renderer.info.render.calls, edge: Math.round(edge / 1000), hi, lo };
    return mean;
  };
  const off = grab('off', { fxaa: false, sharp: 0 }), diff = (a) => { let s = 0, m = 0; for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - off[i]); s += e; if (e > m) m = e; } return [+(s / a.length).toFixed(2), m]; };
  out.diff = {};
  for (const [n, o] of [['fxaa', { fxaa: true, sharp: 0 }], ['sharp', { fxaa: false, sharp: 0.5 }], ['both', { fxaa: true, sharp: 0.5 }], ['both-high', { fxaa: true, sharp: 1 }]]) out.diff[n] = diff(grab(n, o));
  // the governor sheds pixels: everything but the canvas follows
  R.setPicture({ fxaa: true, sharp: 0.5 }); const w0 = cv.width; let resized = 0;
  const D = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width'); Object.defineProperty(cv, 'width', { configurable: true, get() { return D.get.call(cv); }, set(v) { resized++; D.set.call(cv, v); } });
  R.resScale = 0.7; R.resize(); R.render(1e-6); const t = R.finish.fxaaMat.uniforms.texel.value, s = R.finish.sharpMat.uniforms.uSize.value;
  out.shed = { pw: R.pixelWidth, ldr: R.finish.ldr.width, smooth: R.finish.smooth.width, texel: Math.round(1 / t.x), size: s.x, scene: R.post ? R.post.sceneRT.width : R.finish.ldr.width, canvasSame: cv.width === w0, resized };
  R.resScale = 1; R.resize(); R.render(1e-6);
  const mem = R.renderer.info.memory.textures; for (let i = 0; i < 12; i++) { R.setPicture(i % 2 ? { fxaa: true, sharp: 0.5 } : { fxaa: false, sharp: 0 }); R.render(1e-6); } out.textures = [mem, R.renderer.info.memory.textures];
  let an = 0; R.scene.traverse((o) => { if (o.isMesh && o.material && !Array.isArray(o.material)) { const u = R.renderer.properties.get(o.material).uniforms; if (u && u.uGround) an = u.uGround.value.anisotropy; } });
  out.aniso = [an, R.renderer.capabilities.getMaxAnisotropy()];
  return out;
}, !!shots);
if (shots) for (const [k, v] of Object.entries(r.png)) writeFileSync(`${shots}/pic-${q}-${k}.png`, Buffer.from(v.split(',')[1], 'base64'));
const m = r.modes, eq = (a, b) => a[0] === b[0] && a[1] === b[1];
check('the menu shows what is on', menu.aa[0] === 'FXAA' && menu.sharp.length === 1 && menu.css === 'auto', JSON.stringify(menu));
check('off: straight to a canvas of the drawn size', eq(m.off.canvas, m.off.drawn), `${m.off.canvas} (${m.off.calls} calls)`);
check('upscale: the canvas has the screen\'s own pixels, the scene keeps its size', eq(m.both.canvas, [2340, 1080]) && eq(m.both.drawn, m.off.drawn) && (!m.both.scene || eq(m.both.scene, m.off.scene)), `${m.both.drawn} > ${m.both.canvas}`);
check('one draw per pass', m.both.calls - m.off.calls === 2 && m.fxaa.calls - m.off.calls === 1, `${m.off.calls} / FXAA ${m.fxaa.calls} / both ${m.both.calls}`);
check('colours unchanged (sRGB display values all the way)', Object.values(r.diff).every(([a]) => a < 1.2), `mean / largest difference of 4x4 blocks, 0-255: ${JSON.stringify(r.diff)}`);
check('FXAA softens steps, the upscale sharpens them, no new extremes', m.fxaa.edge < m.off.edge && m.both.edge > m.fxaa.edge && m['both-high'].edge > m.both.edge && m['both-high'].hi <= m.off.hi + 6 && m['both-high'].lo >= m.off.lo - 6, Object.entries(m).map(([k, v]) => `${k} ${v.edge} (${v.lo}-${v.hi})`).join(', '));
const s = r.shed;
check('a change of resolution reaches every target and uniform, not the canvas', s.ldr === s.pw && s.smooth === s.pw && s.texel === s.pw && s.size === s.pw && s.scene === s.pw && s.canvasSame && !s.resized, JSON.stringify(s));
check('switching to and fro leaks nothing', r.textures[1] === r.textures[0], r.textures.join(' -> '));
if (q !== 'low') check('ground grain anisotropy', r.aniso[0] === Math.min(4, r.aniso[1]), `${r.aniso[0]} of ${r.aniso[1]}`);
check('no errors', !errors.length, errors.slice(0, 3).join('\n').slice(0, 900));
await browser.close(); await server.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
