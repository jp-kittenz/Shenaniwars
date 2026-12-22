// Rendering audit: boots the built game, lets the battle run, then renders from fixed cameras and reports what a frame
// costs: draw calls and triangles by pass and by owner (the game system holding the mesh), live geometries, textures and
// shader programs, lights compiled into the lit materials, resolution, and WEBGL_multi_draw support.
// The counting is the game's own (src/systems/render-stats.js, also behind the debug HUD). renderer.info.autoReset is off
// and reset at the start of render(), so the numbers are a whole frame, shadow maps included.
// Every camera reports the frame in which all shadow cascades redraw (the worst one) and the average over six frames
// (the outer cascades take turns). base and combat turn to the busiest of eight directions.
// Usage: npm run build && node tools/render-audit.mjs [q=high] [--profile mobile|desktop] [--dpr 2.625] [--cams spawn,base,...]
//   [--budget N] [--top N] [--sim seconds] [--json out.json] [--port N] [--out dist] [--query 'batch=0']
//   (--out: another build's folder; --query: added to the address, batch=0 being the path without WEBGL_multi_draw)
//   (--profile: the phone or the desktop settings of the tier; --dpr: the screen's pixel ratio; --budget: exit 1 when any
//   camera's worst frame reaches N calls; --port: run tiers side by side)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const q = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || 'high';
const jsonOut = opt('--json'), budget = +(opt('--budget') || 0), top = +(opt('--top') || 14), port = +(opt('--port') || 4188);
const profile = opt('--profile') || 'desktop', dpr = +(opt('--dpr') || 1), sim = +(opt('--sim') || 40);
const cams = (opt('--cams') || 'spawn,base,harbour,combat').split(',');

const server = await preview({ build: { outDir: opt('--out') || 'dist' }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: dpr });
const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message));
await page.goto(`http://localhost:${port}/?q=${q}&profile=${profile}&simseed=3${opt('--query') ? `&${opt('--query')}` : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 300000 });
await page.click('#btn-deploy');
await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 120000 });

const out = await page.evaluate(async ([cams, sim]) => {
  const g = window.__game, R = g.render, rr = R.renderer, T = g.map.terrain, S = g.renderStats, gl = rr.getContext(), px = new Uint8Array(4);
  g.stop();
  for (let i = 0; i < 60 * sim; i++) g._simulate(1 / 60);   // the battle under way (fixed seed)
  const ALL = 6;                                            // a frame number on which every cascade redraws
  const frame = (n) => { R._shadowFrame = n - 1; R.render(1 / 60); };
  const timed = () => { const t = performance.now(); R.render(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; };

  // ---- cameras: [x, y, z, yaw, pitch], or null for the player's own view; `turn`: the busiest of eight directions
  const p = g.player, team = p.team, fc = g.freecam, cam = R.camera;
  let at = null;
  const place = () => {
    if (!at) return;
    const [x, y, z, yaw, pitch] = at;
    cam.position.set(x, y, z); cam.rotation.set(pitch, yaw, 0, 'YXZ');
    fc.yaw = fc.tYaw = yaw; fc.pitch = fc.tPitch = pitch; fc.vx = fc.vy = fc.vz = 0;
  };
  const from = (tx, tz, back, up, dx, dz) => {              // `back` metres off a target along (dx, dz), looking at it
    const n = Math.hypot(dx, dz) || 1, ty = Math.max(T.height(tx, tz), 0);
    return [tx - dx / n * back, ty + up, tz - dz / n * back, Math.atan2(-dx, -dz), Math.atan2(2 - up, back)];
  };
  const base = g.map.bases.find((b) => b.team === team) || g.map.bases[0], F = base.flagpole;
  const mean = (L) => (L.length ? [L.reduce((s, v) => s + v.x, 0) / L.length, L.reduce((s, v) => s + v.z, 0) / L.length] : [F.x, F.z]);
  /** The densest crowd of soldiers and crewed vehicles away from our own base (both sides present counts extra). */
  const crowd = () => {
    const men = g.soldiers.filter((s) => s.alive && s.pos.y > -100), crewed = g.vehicles.list.filter((v) => v.alive && v.occupied && !v.def.static);
    let best = { score: -1, x: F.x, z: F.z };
    for (const a of men) {
      if (Math.hypot(a.pos.x - F.x, a.pos.z - F.z) < 350) continue;
      const n = [0, 0]; let k = 0;
      for (const b of men) if ((a.pos.x - b.pos.x) ** 2 + (a.pos.z - b.pos.z) ** 2 < 8100) n[b.team]++;
      for (const v of crewed) if ((a.pos.x - v.pos.x) ** 2 + (a.pos.z - v.pos.z) ** 2 < 14400) k++;
      const score = n[0] + n[1] + 3 * Math.min(n[0], n[1]) + 4 * k;
      if (score > best.score) best = { score, x: a.pos.x, z: a.pos.z, men: n, vehicles: k };
    }
    return best;
  };
  const [vx, vz] = mean(g.vehicles.list.filter((v) => v.alive && v.team === team && v.def.kind !== 'jet' && Math.hypot(v.pos.x - F.x, v.pos.z - F.z) < 400).map((v) => v.pos));
  const [sx, sz] = mean(g.ships.list.filter((s) => s.team === team && !s.def.small).map((s) => s.pos || s.position || s.root.position));
  const lima = g.capture.flags.find((f) => f.name === 'LIMA') || g.capture.flags[7];
  const CAMS = {
    spawn: () => ({ at: null }),                                                         // the player's own view, gun in hand
    base: () => ({ at: [F.x + 6, T.height(F.x + 6, F.z + 6) + 14, F.z + 6, 0, -0.12], turn: true }),
    park: () => ({ at: from(vx, vz, 70, 30, vx - F.x || 1, vz - F.z) }),                 // over the vehicle park
    town: () => ({ at: from(lima.x, lima.z, 150, 40, 0, -1) }),                          // LIMA from 150 m (as fps-bench)
    harbour: () => ({ at: from(sx, sz, 260, 60, sx - F.x || 1, sz - F.z) }),             // the fleet alongside
    combat: () => { const c = crowd(); return { at: [c.x, T.height(c.x, c.z) + 6, c.z, 0, -0.08], turn: true, note: c.men ? `${c.men[0]} v ${c.men[1]} soldiers within 90 m, ${c.vehicles} crewed vehicles` : '' }; },
  };
  const results = {};
  for (const name of cams) {
    if (!CAMS[name]) { results[name] = { error: 'unknown camera' }; continue; }
    const c = CAMS[name](); at = c.at;
    if (!!at !== fc.on) fc.toggle(!!at);
    for (let i = 0; i < 90; i++) { g._simulate(1 / 60); place(); }   // stream chunks, settle the parked vehicles' stand-ins
    if (c.turn) {
      let most = -1, yaw = 0;
      for (let k = 0; k < 8; k++) { at[3] = k * Math.PI / 4; place(); frame(ALL); if (rr.info.render.calls > most) { most = rr.info.render.calls; yaw = at[3]; } }
      at[3] = yaw;
      for (let i = 0; i < 30; i++) { g._simulate(1 / 60); place(); }
    }
    place(); frame(ALL);
    const times = [timed(), timed(), timed(), timed(), timed()].sort((a, b) => a - b);
    S.begin(); frame(ALL); const m = S.end();
    let sum = m.calls; for (let k = 1; k < 6; k++) { frame(ALL + k); sum += rr.info.render.calls; }
    results[name] = { ...m, avgCalls: Math.round(sum / 6), renderMs: +times[2].toFixed(0), cam: cam.position.toArray().map(Math.round), note: c.note || '' };
  }
  if (fc.on) fc.toggle(false);
  const V = g.vehicles.batches;
  return { device: S.device, results, batches: V && V.report ? V.report() : null };
}, [cams, sim]);

const k = (n) => `${(n / 1000).toFixed(0)}k`, D = out.device;
let over = 0;
console.log(`render-audit q=${q} (${profile})  WEBGL_multi_draw supported: ${D.multiDraw ? 'yes' : 'NO'}  webgl2 ${D.webgl2}  canvas AA ${D.canvasAA ? 'on' : 'off'}  (${D.gpu})`);
for (const [name, r] of Object.entries(out.results)) {
  if (r.error) { console.log(`${name}: ${r.error}`); continue; }
  if (budget && r.calls >= budget) over++;
  const P = r.passes, L = r.lights, un = r.owners.filter((o) => o.owner.startsWith('?')).length;
  console.log(`\n[${name}] calls ${r.calls} (avg ${r.avgCalls})  tris ${k(r.tris)} (shadow ${k(r.shadowTris)})  render ${r.renderMs} ms  cam ${r.cam.join(',')}  ${r.note}`);
  console.log(`  geometries ${r.geometries}  textures ${r.textures}  programs ${r.programs}  lights ${L.total} (${L.dir} sun, ${L.hemi} sky, ${L.point} point, ${L.spot} spot)`);
  console.log(`  DPR ${r.dpr.toFixed(2)} (${r.dprMin.toFixed(2)}-${r.dprMax.toFixed(2)})  ${r.width}x${r.height}  MSAA ${r.msaa}x  SSAO ${r.ssao ? 'on' : 'off'}`);
  console.log(`  passes: main ${P.main}  shadow ${P.shadow}  viewmodel ${P.viewmodel}  smoke ${P.smoke}  post ${P.post}  other ${P.other}${un ? `  UNOWNED: ${un} (name the mesh where it is made)` : ''}`);
  console.log('     tris (shadow)   calls   main shadow other   models  owner, most triangles first');
  for (const o of r.owners.slice(0, top)) console.log(`  ${k(o.tris).padStart(7)} ${`(${k(o.shadowTris)})`.padStart(8)}  ${String(o.calls).padStart(6)} ${String(o.main).padStart(6)} ${String(o.shadow).padStart(6)} ${String(o.other).padStart(5)} ${String(o.draws ?? '').padStart(8)}  ${o.owner}`);
}
if (out.batches) console.log(`\nvehicle batches: ${JSON.stringify(out.batches)}`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ q, profile, dpr, ...out }, null, 1));
console.log(errors.length ? '\nerrors:\n' + errors.slice(0, 3).join('\n') : '\nno errors');
await browser.close(); await server.close();
if (budget && over) { console.log(`FAIL: ${over} camera(s) at or over ${budget} calls`); process.exit(1); }
if (errors.length) process.exit(1);
