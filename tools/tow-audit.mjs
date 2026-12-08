// Recovery / tow-rope telemetry: help requests (stuck, immobilised), helpers sent, ropes hooked, freed / delivered /
// cancelled / failed, rope tension, and ground clipping (hull centre below the terrain) of towed and untowed hulls.
// At 60 s it also immobilises one crewed AI tank per side (tracks red) to force a heavy recovery.
// Usage: npm run build && node tools/tow-audit.mjs [simSeconds=600] [simseed=1]   (env TOW_PORT)
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 600), seed = process.argv[3] || '1', port = +(process.env.TOW_PORT || 4198);
const server = await preview({ preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
await page.addInitScript((t) => { window.__trace = t; }, !!process.env.TOW_TRACE);
await page.goto(`http://localhost:${port}/?q=low&simseed=${seed}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
await page.evaluate(() => {
  const g = window.__game;
  g.stop(); g.render.render = () => {};
  const T = g.map.terrain;
  const A = window.__T = { samples: 0, towedSamples: 0, clipTowed: 0, clipOther: 0, maxRopes: 0, multiRope: 0, forced: [], log: [] };
  window.__sample = () => {
    const V = g.vdmg;
    A.samples++;
    A.maxRopes = Math.max(A.maxRopes, V.nRopes);
    for (const v of g.vehicles.list) {
      if (!v.alive || v.isAircraft || v.def.kind !== 'ground' || v.cargoOf || v.def.static) continue;
      const towed = v.dmgState && v.dmgState.towN > 0;
      if (towed) { A.towedSamples++; if (v.dmgState.towN > 1) A.multiRope++; }
      // Hull centre below the ground under it: clipped into the terrain.
      const clip = v.pos.y < T.height(v.pos.x, v.pos.z) - 0.25;
      if (clip) { if (towed) A.clipTowed++; else A.clipOther++; }
    }
    if (g.time > 60 && !A.forcedDone) {
      A.forcedDone = true;
      for (const tm of [0, 1]) {
        const v = g.vehicles.list.find((x) => x.alive && x.team === tm && x.driver && x.driver.ai && x.def.kind === 'ground' && /tank|mbt|ht|pim1a2|pim2a4|pim270/.test(x.def.type) && !x.cargoOf);
        if (!v) continue;
        const S = g.vdmg.state(v);
        for (let i = 0; i < S.table.n; i++) if (S.table.type[i] === 2) S.integ[i] = 0;
        g.vdmg.refresh(v);
        A.forced.push({ id: v.id, type: v.def.type, team: tm, mass: v.def.mass, x: v.pos.x, z: v.pos.z });
      }
    }
    const O = g.ai.orchestrator;
    // Trace the forced recoveries every 5 s (env TOW_TRACE=1).
    if (window.__trace && A.forced.length && Math.round(g.time) % 5 === 0) for (const f of A.forced) {
      const R = O.recov.get(f.id); if (!R) continue;
      const car = R.car;
      const hs = R.helpers.map((id) => { const o = g.vehicles.list[id], m = O.manifests[id], a = o.driver && o.driver.ai, c = o.controls, rope = g.vdmg.ropes.slice(0, g.vdmg.nRopes).find((r) => r.tower === o);
        return `${o.def.type}#${id} d${Math.round(Math.hypot(o.pos.x - car.pos.x, o.pos.z - car.pos.z))} yawDot${(Math.sin(o.yaw) * R.dx + Math.cos(o.yaw) * R.dz).toFixed(1)} sp${o.speed.toFixed(1)} thr${c.throttle.toFixed(1)} st${c.steer.toFixed(1)} br${c.brake ? 1 : 0} ph${m.towPhase} rev${a ? a.reverseTimer.toFixed(1) : '-'} stk${a ? a.stuckRepeat : '-'} drv${a ? Math.round(Math.hypot(a.driveX - o.pos.x, a.driveZ - o.pos.z)) : '-'} rope${rope ? Math.round(rope.tension) + '/' + rope.len.toFixed(1) + (rope.tEnd > 0 ? 'F' : 'R') : '-'} gap${g.vdmg.hitchGap(o, car).toFixed(1)} gr${o.grounded}/${o.def.wheels.length} fuel${Math.round(o.fuel)} mob${o.mobility}`; });
      A.log.push(`t${Math.round(g.time)} ${car.def.type}#${f.id} sp${car.speed.toFixed(2)} mob${car.mobility} towed${car._towed ? 1 : 0} moved${f.moved} | ${hs.join(' | ')}`);
    }
    for (const f of A.forced) {
      const v = g.vehicles.list[f.id], R = O.recov.get(f.id);
      f.alive = v.alive; f.moved = Math.round(Math.hypot(v.pos.x - f.x, v.pos.z - f.z)); f.ropes = v.dmgState ? v.dmgState.towN : 0;
      f.maxRopes = Math.max(f.maxRopes || 0, f.ropes); f.open = !!R; if (R) { f.helpers = R.helpers.map((id) => g.vehicles.list[id].def.type); f.need = Math.round(R.need); f.pull = Math.round(R.pull); }
    }
  };
});
const t0 = Date.now();
for (let s = 0; s < total; s += 10) {
  await page.evaluate(() => { const g = window.__game; for (let k = 0; k < 10; k++) { for (let i = 0; i < 30; i++) g._simulate(1 / 30); window.__sample(); } });
  if (s % 120 === 0) console.error(`sim ${s}s (wall ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
const out = await page.evaluate(() => {
  const g = window.__game, A = window.__T, S = g.ai.orchestrator.stats, D = g.vdmg.stats;
  const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k]]));
  return {
    time: Math.round(g.time),
    recovery: pick(S, ['recovReq', 'recovStuck', 'recovMkill', 'recovHelpers', 'recovUnder', 'recovNoHelper', 'recovCancelled', 'recovFreed', 'recovFailed', 'recovRehook', 'recovSpare', 'towJobs', 'towAttached', 'towDelivered', 'towAborted']),
    ropes: pick(D, ['tows', 'towDone', 'ropeSnaps', 'ropePeak', 'mKills']),
    open: [...g.ai.orchestrator.recov.values()].map((R) => ({ car: R.car.def.type, reason: R.reason, age: Math.round(g.time - R.at), helpers: R.helpers.map((id) => { const o = g.vehicles.list[id], m = g.ai.orchestrator.manifests[id], a = o.driver && o.driver.ai; return `${o.def.type} d${Math.round(Math.hypot(o.pos.x - R.car.pos.x, o.pos.z - R.car.pos.z))} sp${o.speed.toFixed(1)} ph${m.towPhase} age${Math.round(g.time - m.towAt)} st${a ? a.stuckRepeat : '-'} side${Math.round((o.pos.x - R.car.pos.x) * R.dx + (o.pos.z - R.car.pos.z) * R.dz)}`; }), carStuck: R.car.driver && R.car.driver.ai ? R.car.driver.ai.stuckRepeat : '-', ropes: R.car.dmgState ? R.car.dmgState.towN : 0 })),
    samples: A.samples, towedSamples: A.towedSamples, multiRopeSamples: A.multiRope, maxRopes: A.maxRopes, clipTowed: A.clipTowed, clipOther: A.clipOther,
    forced: A.forced, log: A.log.slice(-60), navTrenchCells: g.nav.stats.trenchCellsV || 0,
  };
});
out.errors = errors.slice(0, 5);
console.log(JSON.stringify(out, null, 1));
await browser.close(); server.httpServer.close();
