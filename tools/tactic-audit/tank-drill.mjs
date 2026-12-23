// What does a rifle squad do when an enemy tank turns up in front of it? Eight times over on the open lane: a squad fights
// another, and once it is in an attack drill (or after 20 s) a crewed tank comes at it from 120 m, down to 40 m. Writes DIR/tank-SEED.json.gz (a trace, for the pictures) and
// DIR/results.json (one scene for sheets.mjs --out DIR), and prints what the men did in the 20 s after that.
// With --brief the tank comes with nobody at its gun, for 10 s, and most of the enemy squad goes with it: do the men come back to
// their squad and its drills, the rocket men too?
// Usage: node tools/tactic-audit/tank-drill.mjs --app APPDIR --out DIR [--seed N] [--port N] [--trial K] [--title TEXT]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, seed = +opt('seed', 1), port = +opt('port', 4700 + seed), out = opt('out', '/tmp/tank-drill'), N = 8, brief = args.includes('--brief');
mkdirSync(out, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: opt('app') }, preview: { port, strictPort: true }, logLevel: 'error' }), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000); page.on('pageerror', (e) => console.log('page error', e.message));
  await page.addInitScript(() => {
    let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } });
  });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear&arena=lane`); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  await page.evaluate(({ seed, brief }) => {
    __dice(seed * 104729 + 7); TA.quiet(); TA.stage('lane'); TA.record(); const g = __game, T = g.map.terrain, st = g.ai.st, SQ = g.ai.squads.squads;
    const clear = () => { for (const s of g.soldiers) { if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.respawnTimer = 1e9; } };
    const put = (s, x, z, yaw) => { for (let k = 0; k < 20 && g.nav.blocked(x, z); k++) { x += (Math.random() - 0.5) * 4; z += (Math.random() - 0.5) * 4; } s.spawn(x, T.height(x, z), z, yaw); s.downed = false; s.pow = 0; s.everSpawned = true; if (s.ai) s.ai.reset(); g.bus.emit('spawn', s); };
    const pick = (team) => SQ.filter((q) => q.team === team && q.kind === 0 && !q.reserveHeld && q.count >= 5 && !q.sfName), A = pick(0), B = pick(1), tank = g.vehicles.list.find((v) => v.def.armor === 'heavy' && v.def.type === 'mbt' && v.spawn.team === 1), crew = g.soldiers.filter((s) => s.team === 1 && s.cls === 5 && !s.ncuAmb && !s.ncu && !s.naval && s.ai);
    // (the tank is driven at the middle of the squad by hand, at 5 m/s: what its crew would rather do is not the question)
    const sim = g._simulate.bind(g); g._simulate = (dt) => { if (TD.push && tank.alive) { const M = TD.men.filter((m) => m.alive); if (M.length) { const cx = M.reduce((a, m) => a + m.pos.x, 0) / M.length, cz = M.reduce((a, m) => a + m.pos.z, 0) / M.length, dx = cx - tank.pos.x, dz = cz - tank.pos.z, d = Math.hypot(dx, dz), v = d > 40 ? 5 : 0, yaw = Math.atan2(dx, dz), l = tank.body.linvel(); tank.body.setLinvel({ x: dx / d * v, y: l.y, z: dz / d * v }, true); tank.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true); } } sim(dt); };
    window.TD = {
      begin(i) {
        this.push = false; clear(); this.q = A[i]; const z = (i % 4 - 1.5) * 55; this.x = -130; this.z = z;
        const row = (q, x, yaw, n) => { for (let k = 0; k < Math.min(n, q.count); k++) { const s = g.soldiers[q.members[k]]; if (!s.isPlayer) put(s, x + ((k % 2) - 0.5) * 5, z + (k - 3) * 5, yaw); } };
        row(A[i], -130, Math.PI / 2, 8); row(B[i], -35, -Math.PI / 2, 6);
        tank.reset(); this.log = null;
      },
      tankUp() {
        const M = this.men = Array.from(this.q.members).slice(0, this.q.count).map((i) => g.soldiers[i]).filter((s) => s.alive && !s.vehicle), n = M.length || 1, cx = M.reduce((a, s) => a + s.pos.x, 0) / n, cz = M.reduce((a, s) => a + s.pos.z, 0) / n, x = cx + 120, z = cz + 6, yaw = -Math.PI / 2;
        tank.body.setTranslation({ x, y: T.height(x, z) + (tank.def.ride || 1) + 0.1, z }, true); tank.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true); tank.body.setLinvel({ x: 0, y: 0, z: 0 }, true); tank.teleported();
        let c = 0; tank.def.seats.forEach((d, k) => { if (!(brief ? ['driver'] : ['driver', 'gunner', 'commander']).includes(d.role)) return; const s = crew[c++]; put(s, x + 6, z + 6, yaw); tank.enter(s, k); });
        this.push = true;
        const rk = () => M.reduce((a, s) => a + (s.launcher ? s.launcher.ammo + s.launcher.reserve : 0), 0);
        this.load = new Map(M.map((s) => [s.id, s.launcher ? s.launcher.ammo + s.launcher.reserve : 0])); this.log = { t: +(g.time - TA.R.t0).toFixed(1), squad: this.q.id, men: n, play: this.q.play || 0, rockets: rk(), smoke0: this.q.nextSmoke, fired: 0, cover: 0, act: {}, drill: 0, sec: 0, d0: 0, left: -1 };
        this.away = new Set(); this.log.d0 = M.reduce((a, s) => a + Math.hypot(s.pos.x - tank.pos.x, s.pos.z - tank.pos.z), 0) / n; this.hits0 = g.vdmg.state(tank).hits;
      },
      look() {
        const L = this.log, P = g.ai.squads.plays && g.ai.squads.plays.parts, M = this.men.filter((s) => s.alive && !s.downed); L.sec += 0.5;
        for (const s of M) { const n = s.launcher ? s.launcher.ammo + s.launcher.reserve : 0, was = this.load.get(s.id); if (s.launcher && n < was) L.fired += was - n; this.load.set(s.id, n); }   // (a man who falls drops his launcher: that is no shot)
        if (tank.alive) for (const s of M) { const near = Math.hypot(s.pos.x - tank.pos.x, s.pos.z - tank.pos.z) < 110; if (!near) continue; const on = s.ai.target === tank, k = (on && P && P.el[s.id] >= 0 && st.actionScore[s.id] !== Math.fround(0.9) && this.away.add(s.id), on) ? s.ai.state : s.ai.target ? 'on another target' : 'no target'; L.act[k] = (L.act[k] || 0) + 0.5; if (on && this.q.play && P && P.el[s.id] >= 0 && st.actionScore[s.id] === Math.fround(0.9)) L.drill += 0.5; }
      },
      // The tank is gone: 25 s more. How far each man is from the rest of his squad, who takes part in its next drill, and what the rocket men do.
      gone() { this.push = false; for (const s of tank.seats.slice()) if (s) { tank.exit(s); s.alive = false; s.respawnTimer = 1e9; } tank.reset(); if (brief) { let k = 0; for (const s of g.soldiers) if (s.alive && s.team === 1 && !s.vehicle && ++k > 2) { s.alive = false; s.respawnTimer = 1e9; } } const M = this.men; this.B = { t: 0, left: M.filter((s) => s.alive && s.launcher && this.away.has(s.id)).map((s) => s.id), n: M.filter((s) => s.alive).length, far0: this.apart(), back: {}, drill: new Set(), begun: 0, was: this.q.play, stuck: 0 }; },
      apart() { const M = this.men.filter((s) => s.alive && !s.downed), o = {}; for (const s of M) { const R = M.filter((m) => m !== s); if (R.length) o[s.id] = Math.round(Math.hypot(R.reduce((a, m) => a + m.pos.x, 0) / R.length - s.pos.x, R.reduce((a, m) => a + m.pos.z, 0) / R.length - s.pos.z)); } return o; },
      after() { const B = this.B, P = g.ai.squads.plays && g.ai.squads.plays.parts, A = this.apart(); B.t += 0.5; if (this.q.play && !B.was) B.begun++; B.was = this.q.play; for (const s of this.men) { if (!s.alive || s.downed) continue; if (A[s.id] < 45 && B.back[s.id] === undefined) B.back[s.id] = B.t; if (this.q.play && P && P.el[s.id] >= 0) B.drill.add(s.id); if (s.ai.target === tank) B.stuck += 0.5; } },
      back() { const B = this.B, A = this.apart(), at = this.men.filter((s) => s.launcher).map((s) => s.id); return { alive: Object.keys(A).length, together: Object.values(A).filter((d) => d < 45).length, apartBefore: B.far0, apartAfter: A, rocketMen: at.filter((i) => A[i] !== undefined), rocketMenLeftDrill: B.left, rocketMenBack: B.left.filter((i) => A[i] !== undefined && A[i] < 45), newDrills: B.begun, inNewDrill: [...B.drill], stillOnTheTank: B.stuck, did: this.men.filter((s) => s.alive && !s.downed).map((s) => `${s.id}${s.launcher ? ' (rocket)' : ''}:${s.ai.state}`) }; },
      end() { const L = this.log, M = this.men.filter((s) => s.alive && !s.downed); L.standing = M.length; L.smoke = this.q.nextSmoke > L.smoke0 ? 1 : 0; L.tankHits = tank.alive ? g.vdmg.state(tank).hits - this.hits0 : -1; L.tankDead = tank.alive ? 0 : 1; L.d1 = M.length ? M.reduce((a, s) => a + Math.hypot(s.pos.x - tank.pos.x, s.pos.z - tank.pos.z), 0) / M.length : 0; return L; },
    };
  }, { seed, brief });
  const men = [], veh = [], ev = {}, R = []; let frames = 0;
  const play = async (secs) => { const r = await page.evaluate((s) => { const parts = []; if (TD.log) { for (let k = 0; k < s * 2; k++) { parts.push(TA.play(0.5)); TD.look(); } return parts; } return [TA.play(s)]; }, secs); for (const p of r) { men.push(Buffer.from(p.men, 'base64')); veh.push(Buffer.from(p.veh, 'base64')); frames += p.frames; for (const k in p.ev) (ev[k] || (ev[k] = [])).push(...p.ev[k]); } };
  const start = await page.evaluate(() => TA.works());
  for (let i = 0; i < N; i++) { await page.evaluate((i) => TD.begin(i), i); for (let k = 0; k < 20; k++) { await play(1); if (await page.evaluate(() => TD.q.play === 1 || TD.q.play === 3)) break; } await page.evaluate(() => TD.tankUp()); await play(brief ? 10 : 20); const r = await page.evaluate(() => TD.end()); R.push(r); await page.evaluate(() => { TD.log = null; TD.gone(); }); for (let k = 0; k < 50; k++) { await play(0.5); await page.evaluate(() => TD.after()); } r.after = await page.evaluate(() => TD.back()); }
  const meta = await page.evaluate(() => TA.meta), works = await page.evaluate(() => TA.works()), name = `tank-${seed}`;
  writeFileSync(`${out}/${name}.json.gz`, gzipSync(JSON.stringify({ arena: 'lane', name, pin: null, seed, seconds: frames * meta.every, frames, ...meta, start, works, ev, men16: Buffer.concat(men).toString('base64'), veh16: Buffer.concat(veh).toString('base64') })));
  const sum = (k) => R.reduce((a, r) => a + r[k], 0), act = {}; for (const r of R) for (const k in r.act) act[k] = (act[k] || 0) + r.act[k];
  console.log(JSON.stringify({ title: opt('title', ''), seed, scenes: N, inDrillWhenTankCame: R.filter((r) => r.play).length, men: sum('men'), standingAfter20s: sum('standing'), smoke: sum('smoke'), rocketsHad: sum('rockets'), rocketsFired: sum('fired'), tanksKilled: sum('tankDead'), menSecondsStillInDrillAimedAtTank: sum('drill'), metresFurtherAway: +(R.reduce((a, r) => a + (r.standing ? r.d1 - r.d0 : 0), 0) / R.filter((r) => r.standing).length).toFixed(1), did: act }));
  const F = R.map((r) => r.after), n = (f) => F.reduce((a, r) => a + f(r), 0);
  console.log(JSON.stringify({ after: '25 s after the tank has gone', alive: n((f) => f.alive), withinReachOfTheSquad: n((f) => f.together), rocketMenAlive: n((f) => f.rocketMen.length), ofThemWithTheSquad: n((f) => f.rocketMen.filter((i) => f.apartAfter[i] < 45).length), rocketMenWhoLeftADrillForTheTank: n((f) => f.rocketMenLeftDrill.length), ofThemBack: n((f) => f.rocketMenBack.length), newDrillsBegun: n((f) => f.newDrills), rocketMenInANewDrill: n((f) => f.rocketMen.filter((i) => f.inNewDrill.includes(i)).length), manSecondsStillAimedAtTheTank: n((f) => f.stillOnTheTank) }));
  if (args.includes('--each')) for (const r of R) console.log(JSON.stringify(r));
  const r = R[+opt('trial', 0)], why = `${r.men} men, ${r.standing} standing after 20 s; smoke: ${r.smoke ? 'yes' : 'no'}; to cover or back: ${(r.act.cover || 0) + (r.act.retreat || 0)} man-seconds; rockets fired: ${r.fired}; tank ${r.tankDead ? 'destroyed' : 'alive'}`;
  const back = brief && r.after.rocketMenLeftDrill.length ? { end: r.t + 35, times: [0, 10, 22, 35], captions: ['The tank comes: the drill is running', 'The tank goes', '12 s later', '25 s later'], mark: r.after.rocketMenLeftDrill[0], markName: 'rocket man', ok: r.after.rocketMenBack.length === r.after.rocketMenLeftDrill.length, why: `rocket man ${r.after.rocketMenLeftDrill[0]} left the drill for the tank; 25 s after it had gone he is ${r.after.apartAfter[r.after.rocketMenLeftDrill[0]]} m from the middle of the others, new drills begun: ${r.after.newDrills}` } : null;
  // (the badge is counted over all the scenes: at least half of them keep the rule)
  const held = (x) => x.drill === 0 && (x.smoke > 0 || x.fired > 0 || !!x.act.cover || !!x.act.retreat), good = R.filter(brief ? (x) => x.after.rocketMenBack.length === x.after.rocketMenLeftDrill.length : held).length;
  writeFileSync(`${out}/results.json`, JSON.stringify({ tactics: [{ k: 0, title: opt('title', 'Squad meets a tank'), bucket: good * 2 >= R.length ? 'Real' : 'Ghost Label', rule: back ? 'the rocket man who left the drill is back within 45 m of the others 25 s after the tank has gone' : 'smoke, out of its sight, or a rocket at it; nobody goes on with the drill', pass: good, windows: R.length, best: { run: name, t: r.t, end: r.t + 20, team: 0, kind: 'q', ref: r.squad, ok: held(r), why, ...back } }] }));
} finally { await browser.close(); await server.close(); }
