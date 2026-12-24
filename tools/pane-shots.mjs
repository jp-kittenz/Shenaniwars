// The gunner's sight of an AICV-30 at night, whole and with every kind of damage, as on the phone (HIGH mobile): one picture
// each, and what new textures came with climbing in.
// Usage: npx vite build --minify false --outDir DIR && node tools/pane-shots.mjs --dist DIR --out OUTDIR [--modes 1,3] [--kinds 0,2,3,4,5,1] [--integ 0.3]
import { createRequire } from 'node:module'; import { mkdirSync } from 'node:fs'; import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const out = opt('out', 'pane-shots'), port = +opt('port', 4931), modes = opt('modes', '1,3').split(',').map(Number), kinds = opt('kinds', '0,2,3,4,5,1').split(',').map(Number), integ = +opt('integ', 0.3);
const KIND = ['whole', 'dead', 'glass', 'stutter', 'artifacts', 'columns'], MODE = ['off', 'plain', 'thermal', 'nv'];
mkdirSync(out, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('dist', 'dist') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 462 }, deviceScaleFactor: 2 }); page.setDefaultTimeout(600000);
  page.on('pageerror', (e) => console.log('page error', e.message));
  // (only the frames asked for here run, 1/30 s each)
  await page.addInitScript(() => { let g; Object.defineProperty(window, '__game', { get: () => g, set: (v) => { const f = v._frame.bind(v); let t = 0; window.__frames = (n) => { for (let i = 0; i < n; i++) { t = Math.max(t, v._last || 0) + 34; const raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; try { f(t); } finally { window.requestAnimationFrame = raf; } } };
    v._frame = (now) => { if (window.__hold) return; f(now); }; g = v; } }); });
  await page.goto(`http://localhost:${port}/?q=high&profile=mobile&simseed=3&bots=60&time=night&weather=clear`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu'); await page.evaluate(() => document.getElementById('btn-deploy').click()); await page.waitForFunction(() => window.__game.mode === 'playing');
  const r = await page.evaluate(() => {
    const g = __game, P = g.player, rr = g.render.renderer; g.render._govern = () => {}; window.__hold = true;
    const have = new Set(), P0 = rr.properties, names = window.__new = []; // which textures are uploaded, by their owner
    window.__tex = () => { const out = []; const see = (o, path) => { for (const k of Object.keys(o)) { const x = o[k]; const t = x && x.isWebGLRenderTarget ? x.texture : x && x.isTexture ? x : null; if (t && P0.has(t) && P0.get(t).__webglTexture && !have.has(t)) { have.add(t); out.push(`${path}.${k} ${t.image ? `${t.image.width}x${t.image.height}` : ''}`); } } };
      see(g.render.post || {}, 'post'); see(g.render, 'render'); see(g.sensors, 'sensors'); g.render.scene.traverse((o) => { for (const m of o.material ? [].concat(o.material) : []) see(m, `${o.name || o.type}${o.isInstancedMesh ? '(inst)' : ''}`); for (const k of ['_matricesTexture', '_indirectTexture', '_colorsTexture', 'morphTexture']) if (o[k]) see({ [k]: o[k] }, o.name || o.type); if (o.shadow && o.shadow.map) see({ map: o.shadow.map }, 'shadow'); }); return out; };
    __frames(20); __tex(); const before = rr.info.memory.textures;
    const v = window.__v = g.vehicles.list.find((o) => o.def.key === 'aicv30' && o.alive); if (!v) return 'no AICV-30';
    g.ai.orchestrator.lock(v, true); for (const o of v.seats.slice()) if (o) v.exit(o);
    const f = g.capture.flags.find((q) => q.name === 'FOXTROT') || g.capture.flags[5], T = g.map.terrain, x = f.x + 60, z = f.z + 60, yaw = Math.atan2(f.x - x, f.z - z);
    v.body.setTranslation({ x, y: T.height(x, z) + v.def.ride + 0.05, z }, true); v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true); v.teleported();
    P.health = 1e9; P.pos.set(x, T.height(x, z), z); const own = v.def.seats.findIndex((d) => d.role === 'gunner'), seat = own >= 0 ? own : v.operatorSeat(0); const took = v.enter(P, seat);
    const S = g.sensors, fx = S.opticFx.bind(S); window.__kind = 0;
    // (which kind of damage a sight shows is drawn by the vehicle's number: here each in turn)
    S.opticFx = (i, veh, slot) => { fx(i, veh, slot); if (window.__kind === null) return; S.pfx[i] = __kind; S.uI[i].y = __kind; if (!__kind) S.psev[i] = 0; };
    __frames(30);
    return { seat, role: v.def.seats[seat].role, took, before, after: rr.info.memory.textures, new: __tex(), panes: S.n };
  });
  console.log(JSON.stringify(r));
  for (const mode of modes) for (const kind of kinds) {
    const s = await page.evaluate(({ mode, kind, integ }) => { const g = __game, v = __v, D = v.dmgState; __kind = kind; g.sensors.mode = g.sensors.pref = mode;
      for (let i = 0; i < D.integ.length; i++) if (D.opticInteg(1) > integ || D.integ[i] < 1) D.integ[i] = kind ? integ : 1; for (let i = 0; i < 6; i++) D.optic[i] = kind ? integ : 1; __frames(3);
      return { fx: [...g.sensors.pfx].slice(0, g.sensors.n), sev: [...g.sensors.psev].map((x) => +x.toFixed(2)).slice(0, g.sensors.n), tex: g.render.renderer.info.memory.textures }; }, { mode, kind, integ });
    await page.screenshot({ path: `${out}/${MODE[mode]}-${KIND[kind]}.png` }); console.log(MODE[mode], KIND[kind], JSON.stringify(s));
  }
} finally { await browser.close(); await server.close(); }
