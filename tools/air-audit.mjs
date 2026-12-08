// Aviation telemetry: sorties, transport-plane runs, forward-strip landings, tows / snaps, idle loiter, air-to-air
// missiles, SPAAG / SAM fire at aircraft, CAS releases.
// Usage: npm run build && node tools/air-audit.mjs [simSeconds=600] [simseed=1]   (env AIR_PORT, AIR_OUT=file.json)
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 600), seed = process.argv[3] || '1', port = +(process.env.AIR_PORT || 4197);
const server = await preview({ preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
await page.addInitScript((t) => { window.__trace = t; }, process.env.AIR_TRACE ? process.env.AIR_TRACE.split(',') : null);
await page.goto(`http://localhost:${port}/?q=low&simseed=${seed}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
await page.evaluate(() => {
  const g = window.__game, O = g.ai.orchestrator, MODES = ['parked', 'boarding', 'transit', 'dismount', 'overwatch', 'return', 'hold', 'fire', 'scoot',
    'loiter', 'attack', 'egress', 'land', 'unload', 'hide', 'popup', 'resupply', 'support', 'flank', 'fast-rope', 'paradrop', 'repair', 'mayday', 'hover supply'];
  g.stop(); g.render.render = () => {}; g._stuckLog = []; g._bumps = [];
  // Who moves ground vehicles directly (setTranslation outside the physics step), by call site.
  window.__tp = {};
  for (const v of g.vehicles.list) {
    if (v.def.kind !== 'ground' || v.def.static || !v.body) continue;
    const b = v.body, st0 = b.setTranslation.bind(b);
    b.setTranslation = (p, w) => {
      const t = b.translation(), d = Math.hypot(p.x - t.x, p.z - t.z);
      if (d > 0.3 && v.driver) { const k = (new Error().stack || '').split('\n').slice(2, 5).map((l) => l.trim().replace(/https?:[^)]*\//, '')).join(' < '); window.__tp[k] = (window.__tp[k] || 0) + 1; }
      return st0(p, w);
    };
  }
  const A = window.__A = { planes: {}, aaShots: {}, aaShotsAtAir: {}, aaMaxElev: {}, aam: { launched: 0, hits: 0, kills: 0, spoofed: 0 }, airKills: {}, jetDeaths: {}, tows: 0, towsNearStand: 0, pairs: 0, airSamples: 0, idleAir: 0, flightTogether: 0 };
  const isAir = (t) => t && t.kind === 'vehicle' && t.isAircraft;
  // Every vehicle shot: by type, and whether its gunner is on an aircraft.
  const fire0 = g.combat.fire.bind(g.combat);
  g.combat.fire = (shooter, w, o, d, sm, opts) => {
    const ok = fire0(shooter, w, o, d, sm, opts);
    if (!ok) return ok;
    const v = opts && opts.vehicle ? opts.vehicle : shooter && shooter.vehicle;
    if (v && v.def) {
      const ty = v.def.type, tgt = (opts && opts.lock) || (shooter && shooter.ai && shooter.ai.target);
      if (ty === 'spaag' || ty === 'sam') {
        A.aaShots[ty] = (A.aaShots[ty] || 0) + 1;
        if (isAir(tgt)) { A.aaShotsAtAir[ty] = (A.aaShotsAtAir[ty] || 0) + 1; const el = Math.atan2(d.y, Math.hypot(d.x, d.z)) * 57.3; A.aaMaxElev[ty] = Math.max(A.aaMaxElev[ty] || 0, el); }
      }
      if (w.def.homing === 'air' && v.isAircraft) A.aam.launched++;
    }
    return ok;
  };
  g.bus.on('vehicle:destroyed', (vic, att) => {
    if (!vic || !vic.isAircraft) return;
    const ty = att && att.vehicle ? att.vehicle.def.type : att && att.def ? att.def.type : att && att.role !== undefined ? 'infantry' : 'other';
    A.airKills[ty] = (A.airKills[ty] || 0) + 1;
    if (vic.def.kind === 'jet') {
      const ag = vic.driver && vic.driver.ai, ph = ag ? (ag.landRw ? 'land-' + ag.landPhase : ag.jetMode === 1 && ag.cas ? 'cas-' + ag.cas.stage : 'jm' + ag.jetMode) : 'empty';
      const k = `${ty}|${vic.grounded > 0 ? 'ground' : vic.altitude < 30 ? 'low' : 'air'}|${ph}`;
      A.jetDeaths[k] = (A.jetDeaths[k] || 0) + 1;
    }
  });
  for (const v of g.vehicles.list) {
    if (!v.isAircraft || v.def.kind !== 'jet') continue;
    const t0 = v.towTo && v.towTo.bind(v);
    if (t0) v.towTo = (x, z, y) => { A.tows++; return t0(x, z, y); };
    A.planes[v.id] = { type: v.def.type, team: v.spawn ? v.spawn.team : v.team, modes: {}, airborne: 0, takeoffs: 0, landings: 0, wasAir: false, airNoTask: 0, maxAlt: 0 };
  }
  window.__sample = () => {
    const air = [];
    for (const v of g.vehicles.list) {
      if (!v.isAircraft || v.def.kind !== 'jet') continue;
      let P = A.planes[v.id];
      if (!P) P = A.planes[v.id] = { type: v.def.type, team: v.spawn ? v.spawn.team : v.team, modes: {}, airborne: 0, takeoffs: 0, landings: 0, wasAir: false, airNoTask: 0, maxAlt: 0, deaths: 0 };
      if (!v.alive) { if (P.wasAlive !== false) P.deaths = (P.deaths || 0) + 1; P.wasAlive = false; P.wasAir = false; continue; }
      P.wasAlive = true;
      const m = O.manifests[v.id], mode = MODES[m.mode] || m.mode;
      P.modes[mode] = (P.modes[mode] || 0) + 1;
      const isUp = !(v.grounded > 0) && v.altitude > 20;
      if (isUp) { P.airborne++; P.maxAlt = Math.max(P.maxAlt, v.altitude); air.push(v); if (!m.msg && (m.mode === 9 || m.mode === 2 || m.mode === 4)) P.airNoTask++; }
      if (isUp && !P.wasAir) P.takeoffs++;
      if (!isUp && P.wasAir) P.landings++;
      P.wasAir = isUp;
    }
    // Deadlock snapshot every 100 s: the tower's runway holder and every grounded, unparked jet's taxi state.
    A.snapT = (A.snapT || 0) + 1;
    if (A.snapT % 100 === 0) {
      const snap = [];
      for (let tm = 0; tm < 2; tm++) {
        const S = g.atc.side[tm], h = S.holder, rw = g.map.runways.find((r) => r.team === tm);
        const st = (v) => { const a = v.driver && v.driver.ai, al = rw ? ((v.pos.x - rw.x0) * rw.dx + (v.pos.z - rw.z0) * rw.dz).toFixed(0) : '', lat = rw ? ((v.pos.x - rw.x0) * -rw.dz + (v.pos.z - rw.z0) * rw.dx).toFixed(0) : '';
          return `${v.def.type}#${v.id}@${al},${lat} sp${v.speed.toFixed(1)} ${a ? (a.depart ? 'D' + (a.depart.cleared ? 'c' : '') + (a.depart.heldShort ? 'h' : '') + (a.depart.pivot ? 'P' : '') : '') + (a.landRw ? 'L' + a.landPhase : '') + (a.jetHold ? 'H' : '') + (a.tug ? 'T' : '') + (a.gBlockT > 1 ? ' gb' + a.gBlockT.toFixed(0) + (a._dbg || '') : '') : 'nodrv'} m${O.manifests[v.id] ? O.manifests[v.id].mode : ''}`; };
        snap.push(`T${tm} holder=${h ? S.kind + ' ' + st(h) + ' since' + (g.time - S.since).toFixed(0) + (S.loadV === h ? ' LOADING' : '') : '-'} sub=${S.sub ? S.sub.id : '-'} depQ=${[...S.depQ.keys()].map((v) => v.id).join(',')}`);
        for (const v of g.vehicles.list) if (v.alive && v.isAircraft && v.def.kind === 'jet' && v.team === tm && v.grounded > 0 && Math.hypot(v.pos.x - v.spawn.x, v.pos.z - v.spawn.z) > 12) snap.push('   ' + st(v));
      }
      (A.snaps || (A.snaps = [])).push(`t${g.time.toFixed(0)}\n` + snap.join('\n'));
    }
    // Per-aircraft trace (env AIR_TRACE=type,type or ids): every 3 s.
    if (window.__trace && A.snapT % 3 === 0) for (const v of g.vehicles.list) {
      if (!v.isAircraft || !v.alive || !(window.__trace.includes(v.def.type) || window.__trace.includes(String(v.id)))) continue;
      const a = v.driver && v.driver.ai; if (!a) continue;
      const rw = a.landRw, al = rw ? ((v.pos.x - rw.x0) * rw.dx + (v.pos.z - rw.z0) * rw.dz) : 0, lat = rw ? ((v.pos.x - rw.x0) * -rw.dz + (v.pos.z - rw.z0) * rw.dx) : 0;
      const hd = rw ? Math.atan2(Math.sin(v.yaw - Math.atan2(rw.dx, rw.dz)), Math.cos(v.yaw - Math.atan2(rw.dx, rw.dz))) : 0;
      const S = g.atc.side[v.team];
      (A.trace || (A.trace = [])).push(`t${g.time.toFixed(0)} ${v.def.type}#${v.id} T${v.team} alt${v.altitude.toFixed(0)} sp${v.airspeed !== undefined ? v.airspeed.toFixed(0) : v.speed.toFixed(0)} gr${v.grounded} m${O.manifests[v.id].mode} jm${a.jetMode} ${rw ? 'L' + a.landPhase + '/' + (a.patt || '') + ' al' + al.toFixed(0) + ' lat' + lat.toFixed(0) + ' hd' + hd.toFixed(2) : ''} ${a.depart ? 'D' : ''} atc=${S.holder === v ? S.kind : S.holder ? 'other' : '-'} gb${(a.gBlockT || 0).toFixed(0)}${a._dbg || ''} taxi${a.taxiX !== undefined ? Math.round(Math.hypot(a.taxiX - v.pos.x, a.taxiZ - v.pos.z)) : ''} ${a.lineUp ? 'LU' : ''}${a.jetHold ? 'H' : ''}${a.tug ? 'T' : ''} tgt=${a.target ? (a.target.def ? a.target.def.type : 'sold') : '-'} md=${a.mdef ? a.mdef.mode : ''}`);
    }
    // Same-side jets flying within 400 m of each other.
    for (let i = 0; i < air.length; i++) for (let j = i + 1; j < air.length; j++) if (air[i].team === air[j].team && air[i].pos.distanceTo(air[j].pos) < 400) A.flightTogether++;
  };
});
const t0 = Date.now();
for (let s = 0; s < total; s += 10) {
  await page.evaluate(() => { const g = window.__game; for (let k = 0; k < 10; k++) { for (let i = 0; i < 30; i++) g._simulate(1 / 30); window.__sample(); } });
  if (s % 120 === 0) console.error(`sim ${s}s (wall ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
const out = await page.evaluate(() => {
  const g = window.__game, A = window.__A, S = g.ai.orchestrator.stats;
  const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k]]));
  const planes = Object.values(A.planes).map((p) => ({ type: p.type, team: p.team, takeoffs: p.takeoffs, landings: p.landings, airborneS: p.airborne, airNoTaskS: p.airNoTask, deaths: p.deaths || 0, maxAlt: Math.round(p.maxAlt), modes: p.modes }));
  return { time: g.time, ledger: g.airLedger ? g.airLedger.report() : null, planes, orch: pick(S, ['planeLandings', 'forwardLandings', 'groundTows', 'runwayDiverts', 'planeAirdrops', 'planeSupplyRuns', 'planeLifts', 'planeVehicleDrops', 'planeAborts', 'planeTaxiHome', 'quickLandings', 'maydayLanded', 'selfCas', 'crateDrops', 'pushbacks', 'planeForwardDrops', 'casChained', 'rtbOrdnance', 'flightsFormed', 'flightsSplit', 'wingStrikes', 'wingEngages', 'graphTaxiIns', 'notches']),
    tows: A.tows, aaShots: A.aaShots, aaShotsAtAir: A.aaShotsAtAir, aaMaxElevDeg: A.aaMaxElev, aamLaunched: A.aam.launched, airKillsBy: A.airKills, jetDeaths: A.jetDeaths, snaps: A.snaps, trace: A.trace ? A.trace.slice(-400) : null, gunAir: { shots: g.combat.stats.airShots || 0, hits: g.combat.stats.airHits || 0, aaGunShots: g.combat.stats.aaGunShots || 0, aaGunHits: g.combat.stats.aaGunHits || 0, salvoHeld: g.combat.stats.salvoHeld || 0 }, missiles: g.combat.missileStats || null, bfm: g.ai.stats.bfm || null, dep: { inter: g.ai.stats.depIntersection || 0, full: g.ai.stats.depFullLength || 0, fallback: g.ai.stats.depFallback || 0, pivots: g.ai.stats.depPivots || 0 }, cas: g.ai.stats.cas || null, tugs: g.ai.stats.tugsDone || 0, airPicture: g._airPicture ? g._airPicture.stats : null, flightTogetherSamples: A.flightTogether,
    atc: g.atc ? g.atc.recent(0, 8).concat(g.atc.recent(1, 8)) : [], stuckLog: g._stuckLog, bumps: g._bumps, teleports: window.__tp };
});
out.errors = errors.slice(0, 5);
const json = JSON.stringify(out, null, 1);
if (process.env.AIR_OUT) (await import('node:fs')).writeFileSync(process.env.AIR_OUT, json);
console.log(json);
await browser.close(); server.httpServer.close();
