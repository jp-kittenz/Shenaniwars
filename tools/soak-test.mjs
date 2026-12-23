// Whole matches without a screen, looking for what must never happen: numbers that are not numbers, men and hulls under the
// ground or in the air, swimmers on dry land, operations and boardings that never end, movers that stand still for minutes.
// Usage: node tools/soak-test.mjs [--app DIR] [--seeds 1,2,3] [--seconds 600] [--port N] [--frame MS] [--steps 2|4] [--jams FILE] [--out FILE]
//   (first: npx vite build -c tools/tactic-audit/vite.config.mjs --outDir DIR --emptyOutDir)
//   --frame MS  length of one frame of play (default 50); --steps the MAX STEPS cap that frame is cut to (game.js _frame)
//   --jams FILE every mover that stood still, short of the limits too, with what it touched
// Ends with exit code 1 on a breach; each one is printed with seed, commit, time and what it was.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const seeds = opt('seeds', '1,2,3').split(',').map(Number), seconds = +opt('seconds', 600), port = +opt('port', 5100), frame = +opt('frame', 50), steps = +opt('steps', 4);
let sha = '?'; try { sha = execSync('git rev-parse --short HEAD').toString().trim() + (execSync('git status --porcelain -- src').toString().trim() ? '+changes' : ''); } catch { /* no git */ }
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app', 'dist5') }, preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const all = []; let bad = 0;
try {
  for (const seed of seeds) {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000);
    const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message));
    await page.addInitScript(() => { let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
      Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } }); });
    await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`);
    await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
    await page.evaluate((seed) => {
      __dice(seed * 104729 + 7); TA.quiet();
      const g = __game, T = g.map.terrain, O = g.ai.orchestrator || g.ai.vehicles || g.ai.orch, V = g.vehicles.list, S = g.soldiers;
      const X = window.SOAK = { breach: {}, jams: [], n: { men: 0, vehicles: 0, shots: 0, drones: 0, samples: 0 }, swims: 0, floods: 0, resets: 0, stuck: {}, ops: 0, t: 0 };
      const R = (v) => +(+v).toFixed(1);
      const bad = (kind, who, more) => { const L = X.breach[kind] || (X.breach[kind] = { n: 0, first: [] }); L.n++; if (L.first.length < 6) L.first.push({ t: R(g.time), who, ...more }); };
      const ok = (...a) => { for (const v of a) if (!Number.isFinite(v)) return false; return true; };
      const M = S.map(() => ({ x: 0, z: 0, t: 0, low: 0 })), H = V.map(() => ({ x: 0, z: 0, t: 0, low: 0, up: 0, board: 0, loop: 0, loopQ: -1 }));
      const name = (s) => `man ${s.id} class ${s.cls} side ${s.team}`, hull = (v) => `${v.def.type} ${v.id} side ${v.team}`;
      const ACT = (s) => g.ai.st.action[s.id];
      const touching = (v) => { const seen = []; try { for (let i = 0; i < v.body.numColliders(); i++) g.physics.world.contactPairsWith(v.body.collider(i), (o) => { const u = g.physics.userData.get(o.handle), r = u && u.ref, k = u ? `${u.kind}:${r && ((r.def && r.def.type) || r.type || r.kind) || '?'}` : 'world'; if (!seen.includes(k)) seen.push(k); }); } catch { /* none */ } return seen.join(' '); };
      g.bus.on('vehicle:flooded', (v) => { if (T.baseHeight(v.pos.x, v.pos.z) > 0.8) bad('flooded on dry land', hull(v), { at: [R(v.pos.x), R(v.pos.y), R(v.pos.z)] }); else X.floods++; });
      let next = 0, slow = 0; const phase = new Map();
      X.check = () => {
        const time = g.time; if (time < next) return; next = time + 0.5; X.n.samples++; X.t = time;
        for (const s of S) {
          const p = s.pos, m = M[s.id]; X.n.men++;
          if (!ok(p.x, p.y, p.z, s.yaw, s.moveX || 0, s.moveZ || 0, s.speed || 0)) { bad('not a number: man', name(s), { pos: [p.x, p.y, p.z] }); continue; }
          if (!s.alive || s.vehicle || s.pow || (s.respawnTimer > 0 && !s.alive)) { m.t = time; m.x = p.x; m.z = p.z; m.low = 0; continue; }
          const h = T.baseHeight(p.x, p.z);   // (height() counts a ship's flight deck as ground: her crew live below it)
          // under the ground for two looks in a row (one look may fall between a blast's crater and his next step)
          // (her lower decks reach below the sea bed where she lies in shallow water: men aboard a ship are hers, not the ground's)
          if (p.y < h - 1.5 && !s.ship && !s.navalShip) { if (++m.low === 2) bad('man under the ground', name(s), { at: [R(p.x), R(p.y), R(p.z)], ground: R(h), act: ACT(s) }); } else m.low = 0;
          if (s.swimming && h > 0.6) bad('swims on dry land', name(s), { at: [R(p.x), R(p.y), R(p.z)], ground: R(h) }); else if (s.swimming) X.swims++;
          // he walks (has somewhere to go and pushes that way) but gets nowhere
          const a = s.ai, tries = a && !s.isPlayer && !s.downed && a.hasGoal && Math.hypot(s.moveX || 0, s.moveZ || 0) > 0.3;
          if (!tries || Math.hypot(p.x - m.x, p.z - m.z) > 2.5) { if (tries || !a || !a.hasGoal) { if (time - m.t > 20 && m.try > 16) X.jams.push({ t: R(time), who: name(s), for: R(time - m.t), at: [R(m.x), R(m.z)], act: ACT(s) }); m.t = time; m.x = p.x; m.z = p.z; m.try = 0; m.said = 0; } }
          else { m.try = (m.try || 0) + 0.5; if (m.try > 90 && !m.said) { m.said = 1; bad('man stuck over 90 s', name(s), { at: [R(p.x), R(p.y), R(p.z)], act: ACT(s), goal: [R(a.goalX), R(a.goalZ)], nav: a.navStatus }); } }
        }
        for (const v of V) {
          if (!v.alive || !v.body) { const k = H[v.id]; k.t = time; k.low = k.up = 0; k.x = v.pos.x; k.z = v.pos.z; k.board = 0; k.try = 0; k.dead = 1; continue; }
          const b = v.body, t = b.translation(), l = b.linvel(), w = b.angvel(), q = b.rotation(), k = H[v.id]; X.n.vehicles++;
          if (!ok(t.x, t.y, t.z, l.x, l.y, l.z, w.x, w.y, w.z, q.x, q.y, q.z, q.w, v.health)) { bad('not a number: vehicle', hull(v), { pos: [t.x, t.y, t.z] }); continue; }
          if (k.dead) { k.dead = 0; X.resets++; k.born = time; }
          const h = T.baseHeight(t.x, t.z), deck = T.height(t.x, t.z), ship = v.def.kind === 'ship' || v.def.kind === 'boat' || v.def.naval || v.def.kind === 'naval';
          if (!ship && !v.cargoOf && t.y < Math.max(h, -3) - 2) { /* (a hull that slides off a sinking ship's deck plunges and comes up again: at sea it has 10 s) */ if (++k.low === (h < -5 ? 20 : 2)) bad(time - k.born < 5 ? 'vehicle spawned under the ground' : 'vehicle under the ground', hull(v), { at: [R(t.x), R(t.y), R(t.z)], ground: R(h) }); } else k.low = 0;
          if (v.def.kind === 'ground' && !v.def.static && !v.cargoOf && !v.chute && t.y > Math.max(deck, 0) + 9 && Math.abs(l.y) < 1.5) { if (++k.up === 8) bad(time - k.born < 8 ? 'vehicle spawned in the air' : 'vehicle hangs in the air', hull(v), { at: [R(t.x), R(t.y), R(t.z)], ground: R(h) }); } else k.up = 0;
          const man = O.manifests[v.id], d = v.driver, a = d && d.ai;
          // boarding: one wait without end, or the same squad booked again and again without ever leaving
          if (man && man.mode === 1) { if (!k.board) { k.board = time; k.loop = man.squadId === k.loopQ ? k.loop + 1 : 0; k.loopQ = man.squadId; if (k.loop === 8) bad('boards the same squad for the 9th time without a trip', hull(v), { squad: man.squadId }); } else { X.wait = Math.max(X.wait || 0, time - k.board);
            // (a ride that drives to its squad, or takes a second one, has a longer window: three minutes past its own deadline, or 8 minutes in all, is a hang)
            if ((time > man.waitUntil + 180 || time - k.board > 480) && !k.said2) { k.said2 = 1; bad('boarding without end', hull(v), { squad: man.squadId, wait: R(time - k.board), past: R(time - man.waitUntil) }); } } }
          else { if (man && man.mode === 2 && Math.hypot(l.x, l.z) > 3) { k.loop = 0; k.loopQ = -1; } k.board = 0; k.said2 = 0; }
          // a ground hull whose driver pushes on but gets nowhere
          const pushes = a && !d.isPlayer && v.def.kind === 'ground' && !a.holdVehicle && !v.def.static && v.mobility > 0.05 && Math.abs(v.controls.throttle) > 0.2;
          if (Math.hypot(t.x - k.x, t.z - k.z) > 6 || !a || a.holdVehicle || !(v.mobility > 0.05)) { if (k.try > 15) X.jams.push({ t: R(time), who: hull(v), for: R(time - k.t), pushing: k.try, at: [R(k.x), R(k.z)], cause: k.cause || '', with: k.with || '' }); k.t = time; k.x = t.x; k.z = t.z; k.try = 0; k.said = 0; k.cause = ''; }
          else if (pushes) { k.try = (k.try || 0) + 0.5; if (a.lastStuckCause) k.cause = String(a.lastStuckCause); if (k.try % 15 === 0) k.with = touching(v); if (k.try > 120 && !k.said) { k.said = 1; bad('vehicle stuck over 120 s', hull(v), { at: [R(t.x), R(t.y), R(t.z)], yaw: R(v.yaw), cause: k.cause, with: touching(v), goal: [R(a.driveX), R(a.driveZ)], mode: man && man.mode }); } }
        }
        const C = g.combat.projectiles, P = C.items || C.list || C.pool || C; let n = Number.isFinite(C.active) ? C.active : P.length;
        for (let i = 0; i < n; i++) { const p = P[i], a = p.pos || p, b = p.vel || p; X.n.shots++; if (!ok(a.x, a.y, a.z, p.vel ? b.x : p.vx ?? 0, p.vel ? b.y : p.vy ?? 0, p.vel ? b.z : p.vz ?? 0)) bad('not a number: projectile', p.def && p.def.id, {}); }
        for (const d of g.utilities.drones) { X.n.drones++; if (!ok(...d.f.p, ...d.f.v, ...d.f.R)) bad('not a number: drone', d.kind, {}); }
        if (time < slow) return; slow = time + 5;
        for (const c of g.ai.commanders) for (const op of c.ops) {
          if (!op.active) { phase.delete(`${c.team}:${op.id}`); continue; }
          const key = `${c.team}:${op.id}`; if (!phase.has(key)) { phase.set(key, 0); X.ops++; }
          let men = 0; for (let i = 0; i < op.nsq; i++) { const q = g.ai.squads.squads[op.squads[i]]; if (q) men += q.alive; }
          if (time > op.deadline + 60 && op.deadline > 0 && !phase.get(key)) { phase.set(key, 1); bad('operation past its hard stop', `side ${c.team} type ${op.type} phase ${op.phase}`, { over: R(time - op.deadline), men }); }
          if (time - op.phaseTime > 600 && phase.get(key) < 2) { phase.set(key, 2); bad('operation in one phase for over 600 s', `side ${c.team} type ${op.type} phase ${op.phase}`, { men, age: R(time - op.start) }); }
        }
      };
    }, seed);
    const dt = Math.min(frame / 1000, steps / 60), hash = createHash('sha256'), began = Date.now();
    for (let t = 0; t < seconds; t += 10) {
      const h = await page.evaluate(({ dt }) => {
        const g = __game, end = g.time + 10 - dt / 2; while (g.time < end && g.mode !== 'over') { TA.tick(dt * 1000); g._simulate(dt); SOAK.check(); }
        const a = []; for (const s of g.soldiers) a.push(s.alive ? 1 : 0, s.pos.x, s.pos.y, s.pos.z); for (const v of g.vehicles.list) a.push(v.pos.x, v.pos.y, v.pos.z, v.health); return JSON.stringify(a);
      }, { dt });
      hash.update(h); if (errors.length) break;
    }
    const r = await page.evaluate(() => ({ ...SOAK, check: undefined, rescues: { men: (__game.navStats || {}).climbedOut || 0, hulls: (__game.navStats || {}).hullsFreed || 0 }, time: __game.time, ledger: __game.airLedger && __game.airLedger.ground }));
    r.seed = seed; r.sha = sha; r.fingerprint = hash.digest('hex').slice(0, 16); r.errors = errors; all.push(r);
    const kinds = Object.keys(r.breach);
    console.log(`${kinds.length || errors.length ? 'FAIL' : 'PASS'}  seed ${seed}, ${sha}: ${Math.round(r.time)} s at ${(dt * 1000).toFixed(1)} ms a step (${((Date.now() - began) / 1000).toFixed(0)} s to run), fingerprint ${r.fingerprint}`);
    console.log(`      looked at ${r.n.men} men, ${r.n.vehicles} vehicles, ${r.n.shots} projectiles, ${r.n.drones} drones; ${r.ops} operations, ${r.resets} vehicles respawned; ${r.jams.length} jams under the limits; longest wait to load ${Math.round(r.wait || 0)} s; last resorts used: ${r.rescues.men} men climbed out, ${r.rescues.hulls} hulls set free; driven ${r.ledger ? r.ledger.km.toFixed(0) : '?'} km, ${r.ledger ? r.ledger.stuck : '?'} stuck events ${r.ledger ? JSON.stringify(r.ledger.byCause) : ''}`);
    for (const k of kinds) { bad++; console.log(`      ${k}: ${r.breach[k].n}`); for (const e of r.breach[k].first) console.log(`         seed ${seed} ${sha} ${JSON.stringify(e)}`); }
    for (const e of errors) { bad++; console.log('      error', e.slice(0, 400)); }
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
if (opt('jams')) writeFileSync(opt('jams'), JSON.stringify(all.map((r) => ({ seed: r.seed, jams: r.jams })), null, 1));
if (opt('out')) writeFileSync(opt('out'), JSON.stringify(all, null, 1));
console.log(bad ? `FAIL  ${bad} kinds of breach` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
