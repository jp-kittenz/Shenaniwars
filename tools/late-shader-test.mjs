// Nothing is compiled during a match: a shader first built mid-match stalls that frame by tens of milliseconds on a
// phone. After the load-time warm-up this test brings on everything that is first seen late (a liferaft, air-dropped
// pallets under their chutes, a tossed turret, burnt-out vehicles, broken walls, felled trees, a dugout, every site
// engineers build, every kind of blast, thrown items, wounds, vehicle views, night and rain) and names any shader built.
// Usage: npm run build && node tools/late-shader-test.mjs [quality=high] [--port N] [--dist dir]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const quality = args[0] && !args[0].startsWith('--') ? args[0] : 'high', port = +(opt('--port') || 4199), dist = opt('--dist');
const server = await preview({ ...(dist ? { build: { outDir: dist } } : {}), preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failures = 0;
const check = (name, ok, info = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`); };
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(180000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://localhost:${port}/?q=${quality}&profile=mobile&simseed=3`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu');
  // (what loading compiled: everything after this is late, the first seconds of the match included)
  await page.waitForFunction(() => window.__game.render.renderer.info.render.frame > 40);
  await page.evaluate(() => { window.__loaded = window.__game.render.renderer.info.programs.map((p) => p.cacheKey); });
  await page.evaluate(() => document.getElementById('btn-deploy').click());
  await page.waitForFunction(() => window.__game.mode === 'playing');
  const rows = await page.evaluate(async () => {
    const g = window.__game, R = g.render, r = R.renderer, T = g.map.terrain, h = 1 / 60, out = [], nap = (ms) => new Promise((z) => setTimeout(z, ms));
    g.stop(); R._govern = () => {}; g.environment.cycleSeconds = 0; g.environment.autoWeather = false;
    let pin = () => {};
    const draw = () => { pin(); R._shadowFrame = 5; R.render(h); };
    const run = async (n, every = 6) => { for (let i = 0; i < n; i++) { g._simulate(h); if (i % every === 0) draw(); if (i % 30 === 29) await nap(0); } draw(); };
    const look = (x, z, tx, tz, up = 3) => { const f = g.freecam, c = R.camera; if (!f.on) f.toggle(true); const y = Math.max(0, T.height(x, z)) + up, yaw = Math.atan2(-(tx - x), -(tz - z)); pin = () => { if (f.pos) f.pos.set(x, y, z); if (f.vel) f.vel.set(0, 0, 0); f.yaw = f.tYaw = yaw; f.pitch = f.tPitch = -0.08; c.position.set(x, y, z); c.rotation.set(-0.08, yaw, 0, 'YXZ'); c.updateMatrixWorld(); }; pin(); };
    const seen = new Set(window.__loaded), first = seen.size;
    const owner = (p) => { let o = '?'; for (const sc of [R.scene, R.fxScene, R.vmScene]) if (sc) sc.traverse((q) => { for (const m of [].concat(q.material || [], q.customDepthMaterial || [])) { const P = r.properties.get(m).programs; if (P && P.has(p.cacheKey)) o = `${q.name || q.type} < ${q.parent ? q.parent.name || q.parent.type : ''} / ${m.name || m.type}, instanced ${!!q.isInstancedMesh}, takes shadows ${q.receiveShadow}`; } }); const A = p.cacheKey.split(','); let bd = 99, near = null; for (const k of seen) { const B = k.split(','); if (B.length !== A.length) continue; const d = A.filter((q, i) => q !== B[i]).length; if (d < bd) { bd = d; near = B; } }
      return `${p.name || p.type}: ${o}; differs from its nearest by ${near ? A.map((q, i) => (q === near[i] ? '' : `${i}: ${near[i].slice(0, 40)} -> ${q.slice(0, 40)}`)).filter(Boolean).join(', ') : 'everything'}`; };
    const step = async (name, act, n = 24) => { try { await act(); await run(n); } catch (e) { out.push([`${name}: could not be brought on`, false, e.stack.split('\n').slice(0, 3).join(' ')]); return; } const late = r.info.programs.filter((p) => !seen.has(p.cacheKey)), who = late.map(owner); for (const p of late) seen.add(p.cacheKey); out.push([name, !late.length, who.join('; ')]); };
    // an open place by the middle flag, in front of the camera
    const F = g.capture.flags, f = F[F.length >> 1], x = f.x + 14, z = f.z + 14, y = T.height(x, z);
    look(x + 20, z + 20, x, z);
    await step('the first seconds', async () => { await run(30); R.warmShaders(); await nap(1500); }, 60);
    await step('the middle flag', () => {}, 30);
    await step('a liferaft', () => g.craftOps._raft({ x, z }, x, z, 4, 0, 0), 2);
    await step('a pallet under its chute', () => g.vehicles.airdrop(x, y + 9, z, 0));
    const ground = g.vehicles.list.filter((v) => v.alive && !v.occupied && !v.isAircraft && v.def.kind === 'ground' && !v.def.static && !v.def.trailer && v.visual.mounts && v.visual.mounts.length);
    const put = (v, px, pz) => { v.body.setEnabled(true); v.body.setTranslation({ x: px, y: T.height(px, pz) + v.def.ride + 0.05, z: pz }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.teleported(); };
    await step('a tossed turret', () => { put(ground[0], x, z); g._simulate(h); g.turretToss(ground[0], 40); ground[0].destroy(); }, 60);
    await step('burnt out', async () => { put(ground[1], x - 6, z); g._simulate(h); ground[1].deathKind = 'fuel'; ground[1].destroy(); await run(16 * 60, 60); });
    await step('hit marks', () => { const v = ground[2]; put(v, x + 5, z); g._simulate(h); const S = g.vehicleScars._scarSet(v, 0); g.vehicleScars._mark(S, 0, 1.5, 0, 0, 1, 0, new g.player.pos.constructor(0, 0, 1), 0.3, 0.2, 0.5, 0.5, 0.5); });
    await step('a wrecked aircraft', async () => { const v = g.vehicles.list.find((q) => q.alive && !q.occupied && q.isAircraft); put(v, x, z - 8); g._simulate(h); v.destroy(); await run(60); });
    const b = g.map.buildings.filter((q) => !q.invulnerable && ['apartment', 'house', 'office'].includes(q.type) && q.state < 1).sort((p, q) => q.w - p.w)[0], c = Math.cos(b.rot), s = Math.sin(b.rot);
    await step('a broken wall', () => { for (let k = -1; k < 2; k++) { const lx = k * b.w * 0.2, lz = b.d / 2; g.voxels.impact(b, b.x + lx * c + lz * s, b.y + 2, b.z - lx * s + lz * c, 0, 0, -1, 520, 7); } look(b.x + s * (b.d / 2 + 16), b.z + c * (b.d / 2 + 16), b.x, b.z); });
    look(x + 20, z + 20, x, z);
    for (const kind of [0, 1, 2]) await step(`tree ${kind} blown down`, async () => { const p = g.map.props.filter((q) => q.type === 'tree' && q._tree && q._tree.kind === kind && !q.felled)[5]; look(p.x + 14, p.z + 14, p.x, p.z); await run(12); g.voxels.trees.blast(p.x + 1, p.z, 14, 0, 900, p.y); await run(240, 30); });
    look(x + 20, z + 20, x, z);
    const X = g.explosions;
    for (const kind of ['ground', 'mud', 'sand', 'rock', 'building', 'vehicle', 'air', 'water', 'smoke', 'fuel']) await step(`blast: ${kind}`, () => X.blast(x, y + 0.4, z, 9, kind));
    await step('an airburst', () => X.airburst(x, y + 9, z, 9, { x: 0, y: -1, z: 0 }));
    await step('fire', () => g.fires.ignite(x, y, z, 3, 20, 1));
    const U = g.utilities, man = g.soldiers.find((q) => q.alive && !q.vehicle && !q.isPlayer && !q.ncu && !q.naval);
    await step('flares and a glow', () => { U.fireFlare(man); U.glow(x, y + 30, z); g.particles.flares(x, y + 8, z, 0, 0, 0); });
    await step('drones', () => { for (const k of ['recon', 'fpv', 'bomber']) { try { U.launch(man, k); } catch { /* (not a kind this build has) */ } } });
    await step('wounds and a death', () => { man.pos.set(x, y, z); g.combat.damageSoldier(man, 45, null, 1, 0, 0, false, 'TEST'); g.combat.damageSoldier(man, 400, null, 1, 0, 0, false, 'TEST'); }, 60);
    const O = g.fieldOps, tr = g.trenches || (O && O.trenches);
    for (let k = 0; k < 7; k++) await step(`engineers' work ${k}`, () => { const site = { id: 9000 + k, kind: k, team: 0, x: x + k * 3 - 9, z, yaw: 0, stage: 3, progress: 1, done: true, mesh: null, hh: null }; O._visual(site); }, 4);
    if (tr) await step('a dugout', () => { const m = tr.roofGeo && { g: tr.roofGeo, m: tr.roofMat }; const Mesh = g.hospital.meshes[0].constructor, q = new Mesh(m.g, m.m); q.position.set(x, y + 1, z); R.scene.add(q); }, 4);
    // the player's own views
    const P = g.player;
    const near = () => { P.pos.set(x, y, z); };
    for (const key of ['tank', 'jet', 'heli']) await step(`inside a ${key}`, async () => {
      const v = g.vehicles.list.find((q) => q.alive && !q.occupied && !q.pooled && (key === 'tank' ? q.def.armor === 'heavy' && !q.isAircraft && !q.def.static : q.def.kind === key)); if (!v) return;
      if (g.freecam.on) g.freecam.toggle(true); if (g.freecam.on) g.freecam.toggle(); pin = () => {}; near(); if (v.enter(P, 0) < 0) return; await run(40); v.seatView = true; await run(40); v.exit ? v.exit(P) : 0; });
    look(x + 20, z + 20, x, z);
    for (const t of ['NIGHT', 'DUSK', 'SUNRISE', 'NOON']) for (const w of ['CLEAR', 'OVERCAST', 'LIGHT_RAIN', 'HEAVY_STORM', 'COASTAL_FOG']) await step(`${t} ${w}`, async () => { g.environment.setTimeOfDay(t, 0.01); await run(6); g.environment.setWeather(w, 0.01); await run(6); if (g.environment.timeOfDay !== t || g.environment.weather !== w) throw new Error('the weather did not change'); for (let i = 0; i < 6; i++) { const q = g.vehicles.list.filter((v) => v.alive && v.occupied)[i * 9]; if (q) { look(q.pos.x + 9, q.pos.z + 9, q.pos.x, q.pos.z); await run(6); } } }, 12);
    // a change of weather and light under way, as a match has it (rain fading in at sunset, then dusk)
    await step('rain coming on at dusk', async () => { g.environment.setTimeOfDay('SUNSET', 0.01); await run(6); g.environment.setWeather('LIGHT_RAIN', 3); await run(200, 12); g.environment.setTimeOfDay('DUSK', 3); await run(200, 12); });
    // a craft lost and her new hull at the berth, close by
    const lost = g.ships.list.filter((s) => s.def.small && s.def.respawn && s.berth);
    for (const s of [lost[0], lost.find((q) => q.def !== lost[0].def)]) if (s) await step(`${s.name}: sunk, and a new hull at her berth`, async () => {
      const see = () => look(s.berth.x + s.def.L * 0.8 + 12, s.berth.z + s.def.L * 0.8 + 12, s.berth.x, s.berth.z, 8);
      look(s.pos.x + s.def.L + 10, s.pos.z + s.def.L + 10, s.pos.x, s.pos.z, 10); await run(30);
      s.alive = false; s.sinking = 0.4; await run(60, 20); g.ships._sink(s); await run(60, 20); see(); await run(30);
      for (const o of g.ships.list) if (o !== s && Math.hypot(o.pos.x - s.berth.x, o.pos.z - s.berth.z) < (o.def.L + s.def.L) * 0.4) { o.pos.x += 300; }
      g.ships.respawn(s); if (s.sunk) throw new Error('no new hull came'); await run(200, 20); });
    out.push(['programs', r.info.programs.length === first, `${first} after loading, ${r.info.programs.length} now`]);
    return out;
  });
  for (const q of rows) check(...q);
  check('no errors', !errors.length, errors.slice(0, 2).join(' | ').slice(0, 600));
} catch (e) { check('the test ran to its end', false, String(e.stack || e).slice(0, 600)); }
await browser.close(); await server.close();
console.log(failures ? `${failures} FAILED` : 'all passed'); process.exit(failures ? 1 : 0);
