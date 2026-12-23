// Drones, counter-drone gear and cope cages: who has what, how far each step gets, and what comes of it. Reads the game only.
// Usage: node tools/tactic-audit/drone-audit.mjs --app APPDIR --out DIR --seed N [--seconds 600] [--port N]   a whole match -> drones-N.json
//        ... --bench   instead: drones flown and shaped charges fired at a bare tank and at the same tank with a cage -> cage-bench.json
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, seed = +opt('seed', 1), seconds = +opt('seconds', 600), port = +opt('port', 4800 + seed), out = opt('out', '/tmp/drone-audit'), bench = args.includes('--bench');
mkdirSync(out, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app') }, preview: { port, strictPort: true }, logLevel: 'error' }), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000); page.on('pageerror', (e) => console.log('page error', e.message));
  await page.addInitScript(() => {
    let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } });
  });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear${bench ? '&arena=lane' : ''}`); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  if (bench) {
    const r = await page.evaluate(() => {
      __dice(7); TA.quiet(); TA.stage('lane'); const g = __game, U = g.utilities, V = g.vdmg, T = g.map.terrain;
      for (const s of g.soldiers) { if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.respawnTimer = 1e9; }
      const tank = g.vehicles.list.find((v) => v.def.type === 'mbt' && v.spawn.team === 1), man = g.soldiers.find((s) => s.team === 0 && s.ai && s.role === 12) || g.soldiers.find((s) => s.team === 0 && s.ai), res = {};
      const rest = (cage) => { tank.reset(); const x = -40, z = 0; tank.body.setTranslation({ x, y: T.height(x, z) + (tank.def.ride || 1) + 0.1, z }, true); tank.body.setLinvel({ x: 0, y: 0, z: 0 }, true); tank.teleported(); for (let k = 0; k < 4; k++) { TA.tick(50); g._simulate(0.05); } V.state(tank).cage = cage ? 1 : 0; };
      const rec = (n) => (res[n] || (res[n] = { shots: 0, landed: 0, health: 0, killed: 0, cageSaves: 0, cageGone: 0, mods: 0, held: 0, off: [], burnt: 0 }));
      const mods = () => { const I = V.state(tank).integ; let n = 0; for (let i = 0; i < V.state(tank).table.n; i++) n += I[i]; return n; }, done = (L, m0) => { L.mods += m0 - mods(); if (V.state(tank).cookAt > 0) L.burnt++; };
      for (const cage of [0, 1]) {
        for (let i = 0; i < 12; i++) {                                   // an FPV flown by the game's own autopilot
          rest(cage); man.alive = true; man.spawn(-110, T.height(-110, i * 3 - 16), i * 3 - 16, Math.PI / 2); const L = rec(`FPV suicide drone, ${cage ? 'caged' : 'bare'}`), h0 = tank.health, m0 = mods(), s0 = V.stats.cageSaves; L.shots++;
          const d = U.launch(man, 'suicide', tank) === '' && U.drones[U.drones.length - 1], act = U._droneAction; let boom = false; U._droneAction = function (e, v) { if (e === d) { boom = true; L.off.push([+(e.x - tank.pos.x).toFixed(1), +(e.y - tank.pos.y).toFixed(1), +(e.z - tank.pos.z).toFixed(1), v ? 'on the hull' : 'off it', +(g.time - d.t0).toFixed(1)]); } return act.call(this, e, v); };
          for (let k = 0; k < 400 && U.drones.includes(d); k++) { TA.tick(50); g._simulate(0.05); man.alive = true; man.health = 100; }
          U._droneAction = act; done(L, m0); if (boom) L.landed++; else L.off.push(`never went off: ${d.link.toFixed(2)} link, crashed ${d.crashed}, ${Math.round(d.x)},${Math.round(d.y)},${Math.round(d.z)}`); L.health += h0 - tank.health; if (!tank.alive) L.killed++; L.cageSaves += V.stats.cageSaves - s0; if (cage && !V.state(tank).cage) L.cageGone++;
        }
        const def = (id) => { for (const s of g.soldiers) for (const w of s.weapons || []) if (w.def.id === id) return w.def; for (const v of g.vehicles.list) for (const w of v.weapons || []) if (w && w.def.id === id) return w.def; return null; };
        const have = [...new Set([...g.soldiers.map((s) => s.launcher && s.launcher.def.id), ...g.vehicles.list.flatMap((v) => (v.weapons || []).map((w) => w && w.def.id))].filter(Boolean))], rockets = have.filter((id) => def(id) && [4, 5].includes(V.ammoFor(def(id), tank).kind));
        for (const id of rockets) for (const [how, dy] of [['down on the roof', -0.97]]) for (let i = 0; i < 6; i++) {
          rest(cage); const w = def(id), A = V.ammoFor(w, tank), L = rec(`${id} (${A.kind === 4 ? 'shaped charge' : 'high explosive'} ${A.p0} mm) ${how}, ${cage ? 'caged' : 'bare'}`), h0 = tank.health, m0 = mods(), s0 = V.stats.cageSaves, p = tank.pos, k = Math.sqrt(1 - dy * dy), side = Math.cos(tank.yaw), fz = -Math.sin(tank.yaw), dx = -side * k, dz = -fz * k; L.shots++; L.landed++;
          const hy = dy < -0.5 ? p.y + tank.def.half[1] : p.y, hx = dy < -0.5 ? p.x + (i % 4 - 1.5) * 0.4 : p.x + side * tank.def.half[0], hz = dy < -0.5 ? p.z + ((i / 4 | 0) - 1) * 0.6 : p.z + fz * tank.def.half[0];
          const o = V.hit(tank, w, w.damage, man, hx, hy, hz, dx, dy, dz, dy < -0.5 ? 0 : side, dy < -0.5 ? 1 : 0, dy < -0.5 ? 0 : fz, 100); if (o === 2) L.held++; done(L, m0);
          L.health += h0 - tank.health; if (!tank.alive) L.killed++; L.cageSaves += V.stats.cageSaves - s0; if (cage && !V.state(tank).cage) L.cageGone++;
        }
      }
      return { full: tank.def.health, tank: tank.def.label, res };
    });
    writeFileSync(`${out}/cage-bench.json`, JSON.stringify(r)); console.log(`${r.tank}, full health ${r.full}`);
    for (const k in r.res) { const L = r.res[k]; console.log(`${k}: ${L.shots} sent, ${L.landed} landed, armour held ${L.held}, module damage each ${(L.mods / L.shots).toFixed(2)}, ammunition alight ${L.burnt}, destroyed ${L.killed}, stopped by the cage ${L.cageSaves}, cage used up ${L.cageGone}${L.off.length ? ` ${JSON.stringify(L.off.slice(0, 6))}` : ''}`); }
  } else {
    await page.evaluate((seed) => {
      __dice(seed * 104729 + 7); TA.quiet(); const g = __game, U = g.utilities, V = g.vdmg, S = g.soldiers, t0 = g.time, now = () => +(g.time - t0).toFixed(1), add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
      const D = window.DA = { gate: {}, drones: [], recon: { marks: 0, men: 0, newly: 0, reports: 0, observes: 0 }, cages: [], cagedHits: {}, allHits: {}, flown: {}, carriers: {}, gear: {}, rockets: {}, lostArmour: {} };
      // --- who carries what (every spawn counts once)
      const kitOf = (s) => { const u = (s.kit && s.kit.util) || {}; for (const k of ['fpvSuicide', 'fpvRecon', 'fpvBomber', 'fpvInterceptor']) if (u[k] > 0) add(D.carriers, `${k}, role ${s.role}, side ${s.team}`, u[k]); for (const w of s.weapons || []) if (['netgun', 'jammer', 'radartrk'].includes(w.def.id)) add(D.gear, `${w.def.id}, side ${s.team}`); };
      for (const s of S) if (s.alive && !s.isPlayer) kitOf(s); g.bus.on('spawn', (s) => { if (!s.isPlayer) kitOf(s); });
      // --- one record per drone
      const of = new Map(), launch = U.launch, act = U._droneAction, mark = U._mark;
      U.launch = function (s, kind, target) { const r = launch.call(this, s, kind, target), d = this.drones[this.drones.length - 1], t = target, R = { t: now(), kind, team: s.team, role: s.role, target: t ? (t.kind === 'vehicle' ? `${t.def.type}${t.isAircraft ? ' (aircraft)' : ''}` : t.vehicle ? 'man in a vehicle' : 'man') : '-', far: t ? Math.round(Math.hypot(t.pos.x - s.pos.x, t.pos.z - s.pos.z)) : 0, min: 1e9, end: '' }; of.set(d, R); D.drones.push(R); return r; };
      let inMark = false, inDrone = null;
      const rep = g.ai.recon && g.ai.recon.report; if (rep) g.ai.recon.report = function (...a) { if (inMark) D.recon.reports++; return rep.apply(this, a); };
      const obs = g.ai.board && g.ai.board.observe; if (obs) g.ai.board.observe = function (...a) { if (inMark) D.recon.observes++; return obs.apply(this, a); };
      U._mark = function (d) { D.recon.marks++; for (const s of S) if (s.alive && s.team !== d.team && (s.pos.x - d.x) ** 2 + (s.pos.z - d.z) ** 2 <= 8100) { D.recon.men++; if (!(s.spotted > 0)) D.recon.newly++; } inMark = true; const r = mark.call(this, d); inMark = false; const R = of.get(d); if (R) R.marks = (R.marks || 0) + 1; return r; };
      U._droneAction = function (d, veh) {
        const R = of.get(d); if (!R || d.kind !== 'suicide' || !d.on) return act.call(this, d, veh);
        const t = d.target, near = S.filter((s) => s.alive && s.team !== d.team && !s.vehicle && Math.hypot(s.pos.x - d.x, s.pos.z - d.z) < 12), hp = near.map((s) => s.health), vs = g.vehicles.list.filter((v) => v.alive && Math.hypot(v.pos.x - d.x, v.pos.z - d.z) < 12), vh = vs.map((v) => v.health), mod = (v) => { const Z = V.state(v); let n = 0; for (let i = 0; i < Z.table.n; i++) n += Z.integ[i]; return n; }, vm = vs.map(mod);
        // where it went off, seen along its way in: metres past (+) or short of (-) the middle of the target, and to the side
        if (t && t.pos) { const h = Math.hypot(d.vx, d.vz) || 1, x = d.x - t.pos.x, z = d.z - t.pos.z; R.past = +((x * d.vx + z * d.vz) / h).toFixed(1); R.side = +Math.abs((x * d.vz - z * d.vx) / h).toFixed(1); R.up = +(d.y - g.map.terrain.height(d.x, d.z)).toFixed(1); R.hull = !!veh; R.ownHull = !!veh && veh === t; R.targetSpeed = +(Math.hypot(t.vel ? t.vel.x : 0, t.vel ? t.vel.z : 0) || Math.abs(t.speed || 0)).toFixed(1); R.halfLength = t.def && t.def.half ? +t.def.half[2].toFixed(1) : 0; }
        R.miss = t && t.pos ? +Math.hypot(t.pos.x - d.x, t.pos.y + 0.9 - d.y, t.pos.z - d.z).toFixed(1) : -1; inDrone = R; const r = act.call(this, d, veh); inDrone = null; R.end = 'went off';
        R.killed = near.filter((s) => !s.alive || s.downed).length; R.hurt = near.filter((s, i) => s.health < hp[i]).length; R.veh = vs.filter((v, i) => v.health < vh[i] - 0.01).map((v) => `${v.def.type}:${Math.round(vh[vs.indexOf(v)] - v.health)}${v.alive ? '' : ' destroyed'}${v.dmgState && v.dmgState.cage > 0 ? ' CAGED' : ''}`); R.modules = +vs.reduce((a, v, i) => a + vm[i] - mod(v), 0).toFixed(2); return r;
      };
      // --- everything that hits armour, and whether a cage was on it
      const LV = { 0: 'KE', 1: 'APFSDS' }; void LV;
      const hit = V.hit; V.hit = function (v, w, base, who, hx, hy, hz, dx, dy, dz, ...rest) {
        const ar = v.def.armor !== 'soft' && !v.isAircraft && v.alive, caged = ar && V.state(v).cage > 0, a = ar && V.ammoFor(w, v), sv = V.stats.cageSaves; const r = hit.call(this, v, w, base, who, hx, hy, hz, dx, dy, dz, ...rest);
        if (ar) { const k = `${w ? w.id : '?'} kind${a.kind}${dy < -0.35 ? ' from above' : ''}`; add(D.allHits, k); if (caged) { add(D.cagedHits, k); if (V.stats.cageSaves > sv) add(D.cagedHits, `${k} STOPPED`); } } return r; };
      const gen = V.generic; V.generic = function (v, amount, who, kind) { if (v.def.armor !== 'soft' && !v.isAircraft && v.alive) { const k = `flat damage: ${inDrone ? 'FPV drone' : kind}`; add(D.allHits, k); if (V.state(v).cage > 0) add(D.cagedHits, k); } return gen.call(this, v, amount, who, kind); };
      // --- rocket men on foot against armour: shots, the side they hit, what it did; and what the armoured vehicles were lost to
      const last = new Map(), foot = (w) => w && w.slot === 'launcher', side = (v, dx, dz) => { const c = -(Math.sin(v.yaw) * dx + Math.cos(v.yaw) * dz) / (Math.hypot(dx, dz) || 1); return c > 0.766 ? 'front' : c < -0.766 ? 'rear' : 'side'; };
      const hit2 = V.hit; V.hit = function (v, w, base, who, hx, hy, hz, dx, dy, dz, ...rest) { const ar = v.def.armor !== 'soft' && !v.isAircraft && v.alive; if (ar) last.set(v.id, w ? (foot(w) ? 'rocket man' : w.id === 'fpvSuicide' ? 'FPV drone' : who && who.vehicle ? who.vehicle.def.type : w.id) : '?'); const r = hit2.call(this, v, w, base, who, hx, hy, hz, dx, dy, dz, ...rest);
        if (ar && foot(w)) add(D.rockets, `hit ${v.def.armor}, ${side(v, dx, dz)}, ${['-', 'glanced off', 'held', 'through', 'through'][r] || r}`); return r; };
      const gen2 = V.generic; V.generic = function (v, amount, who, kind) { if (inDrone && v.def.armor !== 'soft') last.set(v.id, 'FPV drone'); return gen2.call(this, v, amount, who, kind); };
      const fire = g.combat.fire; g.combat.fire = function (s, w, ...rest) { const r = fire.call(this, s, w, ...rest); if (r && s && !s.vehicle && !s.isPlayer && foot(w.def)) { const t = s.ai && s.ai.target; add(D.rockets, `fired at ${t ? (t.kind === 'vehicle' ? t.def.armor : 'a man') : 'nothing'}`); } return r; };
      g.bus.on('vehicle:destroyed', (v) => { if (v.def.armor !== 'soft' && !v.isAircraft) add(D.lostArmour, `${v.def.armor}, last hit by ${last.get(v.id) || 'nothing'}`); });
      const had = new Map();
      D.step = () => {                                                    // once a second
        for (const s of S) { const u = s.kit && s.kit.util; if (!u || !s.alive || s.isPlayer) continue; const kind = u.fpvSuicide > 0 ? 'suicide' : u.fpvRecon > 0 ? 'recon' : ''; if (!kind) continue; const G = D.gate[kind] || (D.gate[kind] = {}), a = s.ai; add(G, 'alive with one'); if (s.vehicle || s.downed || !a) continue; add(G, 'on foot'); const t = a.target; if (!t || !t.alive) continue; add(G, 'has a target'); if (g.time - a.lastSeenTime >= 4) continue; add(G, 'seen in the last 4 s'); const d = Math.hypot(t.pos.x - s.pos.x, t.pos.z - s.pos.z); if (d <= 60) { add(G, 'but nearer than 60 m'); continue; } if (d >= 400) { add(G, 'but beyond 400 m'); continue; } add(G, '60-400 m off: may launch'); }
        for (const [d, R] of of) { if (R.end) continue; const t = d.target; if (t && t.pos) R.min = Math.min(R.min, Math.round(Math.hypot(t.pos.x - d.x, t.pos.z - d.z))); R.life = +(g.time - t0 - R.t).toFixed(0); if (!U.drones.includes(d) || !d.on) R.end = !d.owner.alive ? 'pilot dead' : d.link < 0.15 ? 'signal lost' : d.f.soc <= 0 ? 'battery' : d.crashed ? 'crashed' : t && !t.alive ? 'target dead, came back' : 'came down'; }
        for (const v of g.vehicles.list) { const on = v.alive && v.dmgState && v.dmgState.cage > 0; if (on && !had.has(v.id)) { had.set(v.id, D.cages.length); D.cages.push({ t: now(), type: v.def.type, id: v.id, end: '' }); } else if (!on && had.has(v.id)) { const c = D.cages[had.get(v.id)]; c.end = v.alive ? 'cage gone' : 'vehicle destroyed'; c.t1 = now(); had.delete(v.id); } }
      };
    }, seed);
    for (let t = 0; t < seconds; t += 20) await page.evaluate(() => { for (let k = 0; k < 400; k++) { TA.tick(50); __game._simulate(0.05); if (k % 20 === 19) DA.step(); } });
    const r = await page.evaluate(() => { const { step, ...D } = DA; void step; return { ...D, stats: __game.utilities.stats, reconStats: __game.ai.recon && __game.ai.recon.stats, hunts: __game.ai.engine ? __game.ai.engine.stats.tankHunts : undefined, plays: __game.ai.squads.plays && __game.ai.squads.plays.stats, cageSaves: __game.vdmg.stats.cageSaves, made: __game.fieldOps.stats.copeCages || 0 }; });
    writeFileSync(`${out}/drones-${seed}.json`, JSON.stringify(r)); console.log(`drones seed ${seed}: launched ${r.drones.length}, cages ${r.made}, saves ${r.cageSaves}, run done`); console.log(JSON.stringify({ rockets: r.rockets, lostArmour: r.lostArmour, stats: r.stats, recon: r.recon, plays: r.plays, hunts: r.hunts }));
  }
} finally { await browser.close(); await server.close(); }
