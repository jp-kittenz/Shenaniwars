// What becomes of every special operation, from the order to the way home: whole matches without a screen, judged by where men
// and targets really are and by who really killed what (the game's own events), never by the operation's own label.
// Usage: node tools/sf-funnel.mjs [--app DIR] [--seeds 1,2,3] [--seconds 900] [--port N] [--out FILE] [--log]
//   (first: npx vite build -c tools/tactic-audit/vite.config.mjs --outDir DIR --emptyOutDir)
// Counted: assigned → moved off → inserted (three of the team, or all that are left, within 250 m of the target) → at the target
// (a man within 30 m, 60 m for a leader to be shot) → target done BY THE TEAM → a man of the team home again afterwards.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const seeds = opt('seeds', '1,2,3').split(',').map(Number), seconds = +opt('seconds', 900), port = +opt('port', 5200);
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app', 'dist5') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const all = [];
try {
  for (const seed of seeds) {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000);
    page.on('pageerror', (e) => console.log('page error', (e.stack || e.message).slice(0, 400)));
    await page.addInitScript(() => { let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
      Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } }); });
    await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`);
    await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
    await page.evaluate((seed) => {
      __dice(seed * 104729 + 7); TA.quiet();
      const g = __game, FO = g.fieldOps, SO = FO.special, V = g.vehicles.list, S = g.soldiers, O = g.ai.orchestrator;
      const TYPES = ['POW rescue', 'capture', 'siege', 'assassination', 'destruction', 'raid', 'vehicle theft', 'ambush'];
      const X = window.SF = { ops: [], mixed: [], open: new Map() }, R = (v) => Math.round(v);
      const crew = (r) => r.men.map((id) => S[id]), ofTeam = (r, s) => !!s && r.men.includes(s.id);
      const close = (r, why, t) => { r.end = why; r.tEnd = R(t); X.open.delete(r.q); };
      // (the dead come back at a base: who is still the man that set out is counted by who has not died since)
      g.bus.on('kill', (a, v) => { for (const r of X.open.values()) { if (ofTeam(r, a)) r.kills++;
        if (ofTeam(r, v) && !r.fell.some((f) => f.id === v.id)) { const w = r.was[v.id] || {}; r.fell.push({ id: v.id, t: R(g.time), d: r.tx === undefined ? -1 : R(Math.hypot(v.pos.x - r.tx, v.pos.z - r.tz)), in: w.in || 'on foot', alt: w.alt || 0, by: a ? (a.vehicle ? a.vehicle.def.type : 'soldier') : 'nobody' }); } if (r.victim === v.id) { r.gone = R(g.time); r.by = ofTeam(r, a) ? 'team' : 'other'; } } });
      g.bus.on('vehicle:destroyed', (v, a) => { for (const r of X.open.values()) if (r.vehicle === v.id && !r.gone) { r.gone = R(g.time); r.by = ofTeam(r, a) ? 'team' : 'other'; } });
      const launch = SO.launch.bind(SO), end = SO.end.bind(SO), dem = FO.demolishCheckpoint.bind(FO), free = FO._releasePow.bind(FO);
      SO.launch = (q, c, time, cmd) => { launch(q, c, time, cmd); const men = []; for (let i = 0; i < q.count; i++) if (S[q.members[i]].alive) men.push(q.members[i]);
        const r = { seed, t: R(time), q: q.id, name: q.sfName, side: q.team, type: c.type, kind: TYPES[c.type], target: c.label, imp: +c.imp.toFixed(2), d0: R(Math.hypot(q.cx - c.x, q.cz - c.z)), men, stages: [], minD: 1e9, near: 0, kills: 0, victim: c.victim, vehicle: c.vehicle, pow: c.pow, checkpoint: c.checkpoint, flag: c.flag, rides: [], fell: [], was: {}, ride: [] };
        X.ops.push(r); X.open.set(q.id, r); };
      SO.end = (q, time, why, aborted) => { const r = X.open.get(q.id); if (r) { const live = crew(r).filter((s) => s.alive && !r.fell.some((f) => f.id === s.id)); r.alive = live.length; r.homeN = live.filter((s) => SO.home(q, s.pos.x, s.pos.z)).length; if (r.by === 'team') r.out = r.homeN > 0; close(r, why, time); } end(q, time, why, aborted); };
      FO.demolishCheckpoint = (c, why) => { for (const r of X.open.values()) if (r.checkpoint === c.id && why === 'SF raid') { r.gone = R(g.time); r.by = 'team'; } dem(c, why); };
      FO._releasePow = (s, why) => { for (const r of X.open.values()) if (r.pow === s.id && !r.gone) { r.gone = R(g.time); r.by = why === 'rescued' && crew(r).some((m) => m.alive && Math.hypot(m.pos.x - s.pos.x, m.pos.z - s.pos.z) < 30) ? 'team' : 'other'; } return free(s, why); };
      // (what the team is after now: an ambush takes the vehicle that comes, and a target somebody else has dealt with is exchanged for another)
      const aim = (r, op) => { if (op.t !== r.opT) { r.opT = op.t; r.retasked = (r.retasked || 0) + 1; r.target += ` → ${TYPES[op.type]} ${op.label}`; r.lost = r.by; r.gone = 0; r.by = ''; }
        r.type = op.type; r.vehicle = op.vehicle; r.pow = op.pow; r.victim = op.victim; r.checkpoint = op.checkpoint; r.flag = op.flag; };
      let next = 0;
      X.check = () => {
        const time = g.time; if (time < next) return; next = time + 1;
        for (const r of X.open.values()) {
          const q = FO.squads[r.q], op = q.sfOp; if (!op) { close(r, 'dropped', time); continue; } if (r.opT === undefined) r.opT = op.t; aim(r, op); r.tx = op.x; r.tz = op.z;
          if (R(time) % 10 === 0) { const s = crew(r).find((m) => m.alive && m.vehicle), v = s && s.vehicle; if (v) { const M = O.manifests[v.id]; r.ride.push(`t${R(time)} ${v.def.type} mode ${M.mode} ${R(v.altitude || 0)} m up, ${R(v.airspeed || 0)} m/s, ${R(Math.hypot(v.pos.x - op.x, v.pos.z - op.z))} m off, hull ${R(100 * v.health / v.def.health)}%${M.insertSquad === r.q ? '' : ', not its squad'}`); } }
          for (const s of crew(r)) if (s.alive) r.was[s.id] = s.vehicle ? { in: s.vehicle.def.type, alt: R(s.vehicle.altitude || 0) } : null;
          const last = r.stages[r.stages.length - 1], ds = [];
          for (const s of crew(r)) if (s.alive && s.squad === q) ds.push(Math.hypot(s.pos.x - op.x, s.pos.z - op.z));
          ds.sort((a, b) => a - b); const d = ds.length ? ds[0] : 1e9, third = ds.length ? ds[Math.min(2, ds.length - 1)] : 1e9;
          if (!last || last.s !== op.stage) r.stages.push({ s: op.stage, t: R(time), d: R(d), n: ds.length });
          r.minD = Math.min(r.minD, R(d)); r.lastD = R(d); r.lastN = ds.length;
          if (Math.hypot(q.cx - (r.x0 ?? (r.x0 = q.cx)), q.cz - (r.z0 ?? (r.z0 = q.cz))) > 60) r.moved = 1;
          if (third < 250) r.in = r.in || R(time);
          if (d < (r.type === 3 ? 60 : 30)) r.at = r.at || R(time);
          const F = r.flag !== undefined && g.capture.flags.find((f) => f.id === r.flag); if (F && F.owner === r.side && !r.gone) { r.gone = R(time); r.by = d < 60 ? 'team' : 'other'; }
          if (r.type === 6 && !r.gone) { const v = V[r.vehicle]; if (v && v.driver && ofTeam(r, v.driver)) { r.gone = R(time); r.by = 'team'; } }
          // who else rides with them (an ambulance takes the wounded of any squad)
          for (const s of crew(r)) if (s.alive && s.vehicle && !s.vehicle.def.medical) { const v = s.vehicle; if (!r.rides.includes(v.def.type)) r.rides.push(v.def.type);
            for (let k = 1; k < v.seats.length; k++) { const o = v.seats[k]; if (o && O.manifests[v.id].seatRole[k] === 4 && !ofTeam(r, o) && o.squad && !o.squad.sfName) { const key = `${v.id}:${o.squad.id}`; if (!X.mixed.includes(key)) X.mixed.push(key); } } }
        }
      };
    }, seed);
    const began = Date.now();
    for (let t = 0; t < seconds; t += 10) await page.evaluate(() => { const g = __game, end = g.time + 10 - 0.02; while (g.time < end && g.mode !== 'over') { TA.tick(50); g._simulate(0.05); SF.check(); } });
    const r = await page.evaluate(() => ({ ops: SF.ops, mixed: SF.mixed, log: __game.fieldOps.special.log, bn: __game.ai.battalions && __game.ai.battalions.stats }));
    all.push({ seed, ...r });
    console.log(`seed ${seed}: ${r.ops.length} operations (${((Date.now() - began) / 1000).toFixed(0)} s to run), regular squads aboard a special forces ride: ${r.mixed.length}`);
    for (const o of r.ops) { console.log(`  t${o.t} ${o.name} ${o.kind} ${o.target} (${o.imp}), ${o.men.length} men, ${o.d0} m → nearest ${o.minD} m${o.in ? `, in at t${o.in}` : ''}${o.at ? `, at target t${o.at}` : ''}; target ${o.gone ? `gone t${o.gone} by ${o.by}` : 'stands'}; kills ${o.kills}; ${o.end ? `ended t${o.tEnd}: ${o.end}, ${o.alive} alive, ${o.homeN} home` : `still under way, ${o.lastD} m, ${o.lastN} men`}; rides ${o.rides.join('+') || 'none'}`);
      if (o.fell.length) console.log(`      fell: ${o.fell.map((f) => `t${f.t} ${f.in}${f.alt > 3 ? ` ${f.alt} m up` : ''}, ${f.d} m off, by ${f.by}`).join(' | ')}`);
      console.log(`      ${o.stages.map((s) => `${s.s}@${s.t}(${s.d}m,${s.n})`).join(' ')}`); }
    if (args.includes('--log')) for (const o of r.ops) for (const l of o.ride) console.log(`   | ${o.name} ${o.t}:`, l);
    if (args.includes('--log')) for (const l of r.log) console.log('   |', l);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
const ops = all.flatMap((r) => r.ops), n = (f) => ops.filter(f).length;
console.log(`FUNNEL  assigned ${ops.length} → moved off ${n((o) => o.moved)} → inserted ${n((o) => o.in)} → at the target ${n((o) => o.at)} → target done by the team ${n((o) => o.by === 'team')} (by others ${n((o) => o.by === 'other')}) → home again after it ${n((o) => o.out)}; given a new target ${n((o) => o.retasked)}; closed ${n((o) => o.end)}; men sent ${ops.reduce((a, o) => a + o.men.length, 0)}, fell ${ops.reduce((a, o) => a + o.fell.length, 0)} (in the air or a vehicle ${ops.reduce((a, o) => a + o.fell.filter((f) => f.in !== 'on foot').length, 0)}); mixed rides ${all.reduce((a, r) => a + r.mixed.length, 0)}`);
if (opt('out')) writeFileSync(opt('out'), JSON.stringify(all, null, 1));
