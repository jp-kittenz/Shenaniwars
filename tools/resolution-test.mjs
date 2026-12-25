// The resolution governor (src/systems/resolution.js) on made-up devices: what a frame takes is given by a small model of the
// phone, the scale the governor answers with goes into the next frame. 
// Usage: node tools/resolution-test.mjs [--browser] (--browser, after npm run build: the game itself as well, its steps made
// to take 90 ms, so that the frame loop's own figures are what the governor goes by)
import { ResolutionGovernor } from '../src/systems/resolution.js';
let failed = 0; const check = (name, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
const MIN = 0.85 / 1.5;
/** `f(scale, t)` -> [game, draw, wait]; returns the scale second by second. */
const run = (seconds, target, f, G = new ResolutionGovernor(), noise = 0) => {
  let scale = 1, cpu = 8, t = 0, seed = 7; const S = [], rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return 1 + (seed / 0x7fffffff - 0.5) * 2 * noise; };
  while (t < seconds) {
    const [g0, d0, w0] = f(scale, t), g = g0 * rnd(), d = d0 * rnd(), ms = Math.max(target, g + d + w0);
    cpu += (Math.min(g + d, 250) - cpu) * 0.05; t += ms / 1000; scale = G.step(ms, g, cpu, target, MIN); S[Math.floor(t)] = scale;
  }
  return { S: Array.from(S, (x, i) => x ?? S.slice(0, i).findLast((y) => y) ?? 1), G };
};
const low = (S) => S.filter((x) => x < MIN + 1e-6).length;

{ // the Snapdragon 685 as reported: 7 to 9 frames a second, MAX STEPS 2; pixels cost it nothing it can feel
  const { S, G } = run(230, 33.3, () => [85, 32, 6], undefined, 0.1);
  check('a phone at 8 fps is taken to the floor (it never left 1.50 before)', S.some((x) => x < MIN + 1e-6), `first at ${S.findIndex((x) => x < MIN + 1e-6)} s`);
  check('no gain: the full picture is back within ten seconds, and stays', low(S) <= 10 && S.at(-1) === 1, `${low(S)} s low of ${S.length}; ${G.note}`);
  const L = run(1800, 33.3, () => [85, 32, 6], undefined, 0.1); check('half an hour of it: tried again now and then only', low(L.S) <= 60, `${low(L.S)} s low of ${L.S.length}`);
}
{ // the same phone, were half its drawing pixels
  const { S, G } = run(230, 33.3, (s) => [85, 12 + 20 * s * s, 6], undefined, 0.1);
  check('pixels that count: it stays at the floor', S.at(-1) < MIN + 1e-6 && low(S) > 190, `${low(S)} s low of ${S.length}; ${G.note}`);
  const L = run(400, 33.3, (s, t) => (t < 40 ? [85, 12 + 20 * s * s, 6] : [85, 32, 6]), undefined, 0.1);
  check('and gets its picture back when they stop counting', L.S.at(-1) === 1, L.G.note);
}
{ // the graphics chip is what is slow
  const { S, G } = run(120, 33.3, (s) => [10, 6, 45 * s * s]);
  check('a slow graphics chip: down step by step until the rate holds', S.at(-1) < 1 && S.at(-1) >= MIN - 1e-6 && G.avg < 33.3 * 1.1, `x${S.at(-1).toFixed(2)}, ${G.avg.toFixed(1)} ms`);
  check('no jump to the floor in one go', new Set(S.map((x) => x.toFixed(3))).size >= 4 && !G.note);
}
{ const { S } = run(300, 16.7, () => [6, 4, 0]); check('a fast phone keeps the full picture throughout', S.every((x) => x === 1)); }
{ // hot for a minute, then cool again
  const { S } = run(400, 16.7, (s, t) => [5, 4, (t < 60 ? 14 : 5) * s * s + 2]); check('once it copes again the pixels come back', Math.min(...S) < 1 && S.at(-1) === 1, `lowest x${Math.min(...S).toFixed(2)}`);
}
{ const G = new ResolutionGovernor(); let s = 1; for (let i = 0; i < 50; i++) s = G.step(4000, 3000, 20, 16.7, MIN); check('gaps of seconds (the game put aside) count for nothing', s === 1); }
if (process.argv.includes('--browser')) {
  const { createRequire } = await import('node:module'), { preview } = await import('vite'), { chromium } = createRequire(import.meta.url)('playwright');
  const server = await preview({ preview: { port: 4975, strictPort: true }, logLevel: 'error' }), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 2 }); page.setDefaultTimeout(120000); page.on('pageerror', (e) => check('no page error', false, e.message));
  await page.goto('http://localhost:4975/?q=medium&profile=mobile&simseed=3&debug'); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu');
  await page.click('#btn-deploy'); await page.waitForFunction(() => window.__game.mode === 'playing');
  const r = await page.evaluate(async () => {
    const g = __game, R = g.render, G = R.governor, sim = g._simulate, S = []; g.fpsCap = 30; g.substeps = 2;
    g._simulate = function (dt) { const t = performance.now(); sim.call(this, dt); while (performance.now() - t < 90) { /* a slow phone */ } };
    const t0 = performance.now(); while (performance.now() - t0 < 34000) { await new Promise((f) => setTimeout(f, 500)); S.push([+(R.devicePixelRatio * R.resScale).toFixed(2), Math.round(R.frameMs), R.pixelWidth]); }
    return { S, note: G.note, steps: g.substeps, floor: R.devicePixelRatio * R.minScale, gl: R.renderer.getContext().getError() };
  });
  const D = r.S.map((x) => x[0]); console.log('DPR every two seconds', D.filter((_, i) => i % 4 === 3).join(' '), '|', r.note);
  check('in the game, frames of 90 ms and more at MAX STEPS 2: the picture is taken to the floor', Math.min(...D) <= r.floor + 0.01, `lowest DPR ${Math.min(...D)}, ${Math.min(...r.S.map((x) => x[2]))} px wide`);
  check('and a trial was judged', /tried/.test(r.note) && !r.gl, r.note);
  await browser.close(); await server.close();
}
console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0);
