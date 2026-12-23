// Plays one arena (or the whole island) with a fixed seed and writes the trace down.
// Usage: node tools/tactic-audit/run.mjs --arena urban|lane|choke|corridor|ridge|full --seed N [--seconds 240] [--port N] --out DIR
//        --pin A,B holds the two sides to strategies A and B (0-6) for the whole run: the only way to tell what a strategy does
//        (first: npx vite build -c tools/tactic-audit/vite.config.mjs --outDir DIR/app --emptyOutDir)
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const arena = opt('arena', 'urban'), seed = +opt('seed', 1), seconds = +opt('seconds', arena === 'full' ? 600 : 240), pin = opt('pin', ''), port = +opt('port', 4300 + seed), out = opt('out', '/tmp/tactic-audit');
mkdirSync(out, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: `${out}/app` }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const began = Date.now();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message)); page.on('console', (m) => { if (m.type() === 'warning' && !/GL|WebGL|GPU/.test(m.text())) errors.push(m.text()); });
  // (the game's own loop never runs a frame: how many it got in before we take over would differ from run to run)
  // (and the clock moves by a fixed bit each time it is read, not with the computer's speed: loading works to time budgets)
  await page.addInitScript(() => { let c = 0; performance.now = () => (c += 0.01); let g, st = 1;
    // (one set of dice for the page, thrown anew once loaded: some modules keep hold of Math.random as they load)
    window.__dice = (seed) => { st = seed >>> 0; };
    const dice = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Math.random = dice; Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } }); });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear${arena === 'full' ? '' : `&arena=${arena}`}`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  // (from here on the same numbers come up whatever loading drew)
  await page.evaluate(({ seed, arena }) => {
    __dice(seed * 104729 + 7);
    TA.quiet(); if (arena !== 'full') TA.stage(arena); TA.record();
  }, { seed, arena });
  if (args.includes('--where')) console.log('after staging', await page.evaluate(() => { const g = window.__game, h = (L) => { let a = 7; for (const v of L) a = (Math.imul(a, 31) + Math.round(v * 1000)) | 0; return a; }; return [Math.random(), g.time, h(g.soldiers.flatMap((s) => [s.pos.x, s.pos.z, s.ai ? s.ai.skill : 0, s.alive ? 1 : 0])), h(g.vehicles.list.flatMap((v) => [v.pos.x, v.pos.y, v.pos.z])), h(g.map.props.flatMap((p) => [p.x, p.z])), h(Array.from(g.ai.st.rng))].join(' '); }));
  if (pin) await page.evaluate((P) => { const W = __game.ai.tactics; W.strategy.set(P); W.chooseStrategy = function (t) { this.strategy[t] = P[t]; }; }, pin.split(',').map(Number));
  const start = await page.evaluate(() => TA.works()), loaded = Date.now();
  const men = [], veh = [], ev = {}; let frames = 0, last;
  const hash = createHash('sha256');
  for (let t = 0; t < seconds; t += 20) {
    last = await page.evaluate((s) => TA.play(s), Math.min(20, seconds - t));
    const m = Buffer.from(last.men, 'base64'); men.push(m); veh.push(Buffer.from(last.veh, 'base64')); hash.update(m); frames += last.frames;
    for (const k in last.ev) (ev[k] || (ev[k] = [])).push(...last.ev[k]);
    if (last.over || errors.some((e) => /Error/.test(e))) break;
  }
  const meta = await page.evaluate(() => TA.meta), works = await page.evaluate(() => TA.works());
  const name = `${arena}-${seed}${pin ? `-pin${pin.replace(',', 'v')}` : ''}`;
  // Compact JSON: the per-frame numbers (int16) as base64, the rest plain.
  writeFileSync(`${out}/${name}.json.gz`, gzipSync(JSON.stringify({ arena: pin ? 'pinned' : arena, name, pin: pin ? pin.split(',').map(Number) : null, seed, seconds: frames * meta.every, frames, ...meta, start, works, ev, men16: Buffer.concat(men).toString('base64'), veh16: Buffer.concat(veh).toString('base64') })));
  const claims = {}; for (const c of ev.claims) claims[c[1]] = (claims[c[1]] || 0) + 1;
  console.log(`${name}: ${frames * meta.every} s played in ${((Date.now() - loaded) / 1000).toFixed(0)} s (loading ${((loaded - began) / 1000).toFixed(0)} s), alive ${last.alive}, tickets ${last.tickets}, kills ${ev.kills.length}, blasts ${ev.blasts.length}, claims ${JSON.stringify(claims)}, ops ${new Set(ev.ops.map((o) => `${o[1]}:${o[2]}:type${o[3]}`)).size}, run ${hash.digest('hex').slice(0, 10)}`);
  if (errors.length) console.log(`  ${errors.length} messages: ${[...new Set(errors)].slice(0, 4).join(' | ').slice(0, 900)}`);
} finally { await browser.close(); await server.close(); }
