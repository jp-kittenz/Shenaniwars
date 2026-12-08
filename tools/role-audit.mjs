// Role audit: runs a headless bots-only match and checks, role by role, whether each NPC role does its job.
// It samples every soldier once a second (action, duty, build job, vehicle seat, elevation, distance to the nearest
// enemy and to his squad) and hooks the role-specific systems (intel reports, kills, builds, mines, heals, repairs,
// drags, prisoners, extraction calls, mortar fire, special operations). Prints a per-role scorecard.
// Usage: npm run build && node tools/role-audit.mjs [simSeconds=300] [simseed=1]   (env ROLE_OUT=file.json, ROLE_QS=extra query)
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 300);
const seed = process.argv[3] || '1';
const server = await preview({ preview: { port: +(process.env.ROLE_PORT || 4191), strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://localhost:${process.env.ROLE_PORT || 4191}/?q=low&simseed=${seed}${process.env.ROLE_QS ? '&' + process.env.ROLE_QS : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });

await page.evaluate(() => {
  const g = window.__game, FO = g.fieldOps, ai = g.ai, st = ai.st || ai.engine.st;
  g.stop(); g.render.render = () => {};
  const R = 13;
  const mk = () => ({ samples: 0, alive: 0, actions: {}, duties: {}, inVeh: 0, vehSeat: {}, elevated: 0, building: 0, enemyNear: [], squadDist: [],
    attackSq: 0, atBase: 0, nearFlag: 0, moved: 0, crouchProne: 0, kills: 0, killDist: [], killElev: 0, deaths: 0,
    reports: 0, reportConf: [], reportUnc: [], reportIdentified: 0, buildWork: 0, healTicks: 0, repairNear: 0, healNear: 0, dragging: 0,
    captures: 0, extractCalls: 0, extractMedical: 0, profiles: {}, idleBase: 0, nearAircraft: 0, nearDamagedVeh: 0, affinityMatch: 0, affinityAll: 0 });
  const A = window.__A = { roles: Array.from({ length: R }, mk), events: { mines: 0, sites: {}, siteStages: 0, breaches: 0, surrenders: 0, extract: 0 },
    sfLog: [], last: new Float32Array(g.soldiers.length * 2).fill(NaN), mortar: {} };
  const role = (s) => (s && s.role !== undefined ? s.role : 0);
  // Kills: attacker role, distance, elevation above terrain.
  g.bus.on('kill', (att, vic) => {
    if (vic && vic.role !== undefined && vic.pos) A.roles[role(vic)].deaths++;
    if (!att || att.role === undefined || !att.pos || !vic || !vic.pos) return;
    const r = A.roles[role(att)];
    r.kills++; r.killDist.push(Math.hypot(att.pos.x - vic.pos.x, att.pos.z - vic.pos.z));
    if (att.pos.y - g.map.terrain.height(att.pos.x, att.pos.z) > 2.5) r.killElev++;
  });
  // Recon intel reports by reporter role.
  const rep = ai.recon.report.bind(ai.recon);
  ai.recon.report = (team, reporter, time, x, z, unc, conf, ...rest) => {
    const s = reporter >= 0 ? g.soldiers[reporter] : null;
    if (s) { const r = A.roles[role(s)]; r.reports++; r.reportConf.push(conf); r.reportUnc.push(unc); if (rest[rest.length - 2] >= 0) r.reportIdentified++; }
    return rep(team, reporter, time, x, z, unc, conf, ...rest);
  };
  // Builds and mines.
  const ss = FO._startSite.bind(FO);
  FO._startSite = (kind, q, ...r) => { A.events.sites[kind] = (A.events.sites[kind] || 0) + 1; return ss(kind, q, ...r); };
  const adv = FO._advance.bind(FO); FO._advance = (s) => { A.events.siteStages++; return adv(s); };
  const lay = FO._layMine.bind(FO); FO._layMine = (...a) => { A.events.mines++; return lay(...a); };
  const wk = FO.work.bind(FO); FO.work = (o, dt) => { A.roles[role(g.soldiers[o])].buildWork += dt; return wk(o, dt); };
  const hc = FO.healCap.bind(FO); FO.healCap = (p, m) => { if (m) A.roles[role(m)].healTicks++; return hc(p, m); };
  const bw = FO._breachWall.bind(FO); FO._breachWall = (...a) => { const r = bw(...a); if (r) A.events.breaches++; return r; };
  // Prisoners: captor = nearest enemy soldier.
  const sur = FO.surrender.bind(FO);
  FO.surrender = (s, time, why) => {
    let best = null, bd = 1e9;
    for (const o of g.soldiers) if (o.alive && o.team !== s.team && !o.pow) { const d = (o.pos.x - s.pos.x) ** 2 + (o.pos.z - s.pos.z) ** 2; if (d < bd) { bd = d; best = o; } }
    if (best) A.roles[role(best)].captures++;
    A.events.surrenders++;
    return sur(s, time, why);
  };
  // Extraction requests (type 5): who asks, and whether the squad had casualties (medical reason).
  const pub = ai.radio.publish.bind(ai.radio);
  ai.radio.publish = (type, team, sender, squad, ...rest) => {
    if (type === 5) {
      A.events.extract++;
      const s = sender >= 0 ? g.soldiers[sender] : null;
      if (s) {
        const r = A.roles[role(s)]; r.extractCalls++;
        const q = s.squad; let downed = 0;
        if (q) for (let i = 0; i < q.count; i++) { const m = g.soldiers[q.members[i]]; if (m && m.alive && m.downed) downed++; }
        if (downed) r.extractMedical++;
      }
    }
    return pub(type, team, sender, squad, ...rest);
  };
  A.hh = { byTeam: [0, 0], slowNear: [0, 0] };
  window.__sample = () => {
    const T = g.map.terrain, D = FO.duty, flags = g.capture.flags, bases = g.map.bases || [];
    // Hedgehog lines: ground vehicles crawling (< 1 m/s while driven) within 15 m of one, by vehicle side.
    for (const site of FO.sites) {
      if (!site.hh) continue;
      for (const v of g.vehicles.list) if (v.alive && !v.isAircraft && v.driver && Math.hypot(v.pos.x - site.x, v.pos.z - site.z) < 15 && Math.hypot(v.vel ? v.vel.x : 0, v.vel ? v.vel.z : 0) < 1) { A.hh.slowNear[v.team === site.team ? 0 : 1]++; const ag = v.driver && v.driver.ai; if ((A.hh.why || (A.hh.why = [])).length < 30) A.hh.why.push(`t${g.time.toFixed(0)} ${v.def.type}#${v.id} ${v.team === site.team ? 'own' : 'enemy'} d${Math.hypot(v.pos.x - site.x, v.pos.z - site.z).toFixed(0)} stuck${ag ? ag.moveStuck + '/' + ag.jamReroutes + '/' + ag.stuckRepeat : '?'} park${v.parked ? 1 : 0}`); }
    }
    const aircraft = g.vehicles.list.filter((v) => v.alive && v.isAircraft);
    const damaged = g.vehicles.list.filter((v) => v.alive && v.health < v.def.health * 0.9);
    for (const s of g.soldiers) {
      if (s.isPlayer || (s.reserve && !s.everSpawned)) continue;
      const r = A.roles[role(s)];
            if (!s.alive || s.pow) continue;
      r.samples++;
      const o = s.id, act = st.action[o];
      r.actions[act] = (r.actions[act] || 0) + 1;
      if (D.active(o, g.time)) r.duties[D.kind[o]] = (r.duties[D.kind[o]] || 0) + 1;
      if (s.vehicle) {
        r.inVeh++;
        const seat = s.vehicle.seats.indexOf(s), sr = seat >= 0 ? s.vehicle.def.seats[seat].role : '?';
        r.vehSeat[sr] = (r.vehSeat[sr] || 0) + 1;
        if (role(s) === 1 && sr !== 'passenger') {
          r.affinityAll++;
          const fam = s.vehicle.def.type;
          // Profile family vs vehicle family (see roles.ts operatorProfile).
          if (window.__opProfile && window.__opProfile(fam, s.cls) === s.profile) r.affinityMatch++;
        }
      }
      const elev = s.pos.y - T.height(s.pos.x, s.pos.z);
      if (!s.vehicle && elev > 2.5) r.elevated++;
      if (!s.vehicle && (s.stance === 1 || s.stance === 2)) r.crouchProne++;
      let en = 1e9;
      for (const e of g.soldiers) if (e.alive && e.team !== s.team && !e.pow) { const d = (e.pos.x - s.pos.x) ** 2 + (e.pos.z - s.pos.z) ** 2; if (d < en) en = d; }
      r.enemyNear.push(Math.sqrt(en));
      const q = s.squad;
      if (q && q.alive > 1) r.squadDist.push(Math.hypot(q.cx - s.pos.x, q.cz - s.pos.z));
      if (q && q.order === 3) r.attackSq++;
      let nf = 1e9; for (const f of flags) nf = Math.min(nf, Math.hypot(f.x - s.pos.x, f.z - s.pos.z));
      if (nf < 60) r.nearFlag++;
      const hb = bases[s.team];
      const atBase = hb && Math.hypot((hb.x ?? hb.cx ?? 0) - s.pos.x, (hb.z ?? hb.cz ?? 0) - s.pos.z) < 220;
      if (atBase) { r.atBase++; if (!s.vehicle && (act === 0 || act === 13 || act === 17)) r.idleBase++; }
      const lx = A.last[o * 2], lz = A.last[o * 2 + 1];
      if (!Number.isNaN(lx) && Math.hypot(s.pos.x - lx, s.pos.z - lz) > 0.5) r.moved++;
      A.last[o * 2] = s.pos.x; A.last[o * 2 + 1] = s.pos.z;
      if (act === 15 && st.repairTarget[o] >= 0) { const v = g.vehicles.list[st.repairTarget[o]]; if (v && Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 8) r.repairNear++; }
      if (act === 16 && st.healTarget[o] >= 0) { const m = g.soldiers[st.healTarget[o]]; if (m && Math.hypot(m.pos.x - s.pos.x, m.pos.z - s.pos.z) < 3) r.healNear++; }
      if (act === 19) r.dragging++;
      if (!s.vehicle) {
        for (const v of aircraft) if (!v.occupied && Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 40) { r.nearAircraft++; break; }
        for (const v of damaged) if (v.team === s.team && Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) < 30) { r.nearDamagedVeh++; break; }
      }
    }
  };
});
// Operator-profile classifier (mirror of roles.ts operatorProfile) for the seat-affinity check.
await page.evaluate(() => {
  const SO = new Set(['reconheli']), ATK = new Set(['heli', 'attackheli', 'gunship', 'strikejet', 'fighter', 'fighter2', 'fighter3', 'lightattack']);
  const LOG = new Set(['transportheli', 'heavyheli', 'transportplane', 'truck', 'supply', 'atcst', 'ost', 'cev']), RC = new Set(['brdm', 'tigr', 'uaz', 'jeep']);
  window.__opProfile = (v, cls) => v === 'linza' ? 8 : SO.has(v) ? 4 : ATK.has(v) ? 5 : LOG.has(v) ? 6 : RC.has(v) ? 7 : cls === 6 ? 5 : 3;
});

const t0 = Date.now();
for (let t = 0; t < total; t += 10) {
  await page.evaluate(() => { const g = window.__game; for (let k = 0; k < 10; k++) { for (let i = 0; i < 30; i++) g._simulate(1 / 30); window.__sample(); } });
  if (errors.length) break;
  if (t % 60 === 0) process.stderr.write(`sim ${t}s (wall ${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);
}

const out = await page.evaluate(() => {
  const g = window.__game, FO = g.fieldOps, A = window.__A;
  const NAMES = ['Soldier', 'Vehicle Operator', 'Medic', 'Sapper', 'Combat Engineer', 'Combat Mechanic', 'Scout', 'Shock Trooper', 'Breacher', 'Marksman', 'Special Forces', 'Mortar Team', 'Sniper'];
  const ACT = ['patrol', 'advance', 'engage', 'suppress', 'cover', 'bound', 'flank', 'retreat', 'resupply', 'board', 'investigate', 'ambush', 'screen', 'hold', 'regroup', 'repair', 'heal', 'crew', 'build', 'drag', 'escort', 'mortar', 'duty'];
  const DUTY = ['overwatch', 'CPR', 'litter', 'play dead', 'vengeance', 'grief', 'cope cage', 'preflight', 'loot', 'guard', 'CSAR', 'revolt', 'body check', 'mayday wait', 'link-up', 'clear floor', 'breach wall', 'mechanic post', 'recon post'];
  const med = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return +b[b.length >> 1].toFixed(1); };
  const pct = (n, d) => (d ? +(100 * n / d).toFixed(1) : 0);
  const roles = {};
  A.roles.forEach((r, i) => {
    const n = r.samples;
    const acts = Object.entries(r.actions).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${ACT[k]} ${pct(v, n)}%`);
    roles[NAMES[i]] = {
      heads: g.soldiers.filter((s) => !s.isPlayer && s.role === i).length,
      profiles: g.soldiers.filter((s) => !s.isPlayer && s.role === i).reduce((m, s) => (m[s.callsign] = (m[s.callsign] || 0) + 1, m), {}), samples: n,
      actions: acts.slice(0, 8).join(', '),
      duties: Object.entries(r.duties).map(([k, v]) => `${DUTY[k]} ${pct(v, n)}%`).join(', '),
      inVehicle: pct(r.inVeh, n), seats: r.vehSeat, elevated: pct(r.elevated, n), crouchProne: pct(r.crouchProne, n), moving: pct(r.moved, n),
      atBase: pct(r.atBase, n), idleAtBase: pct(r.idleBase, n), nearFlag: pct(r.nearFlag, n), inAttackingSquad: pct(r.attackSq, n),
      enemyDistMedian: med(r.enemyNear), squadDistMedian: med(r.squadDist),
      kills: r.kills, deaths: r.deaths, killDistMedian: med(r.killDist), killsFromElevation: r.killElev,
      reports: r.reports, reportConfMedian: med(r.reportConf), reportUncMedian: med(r.reportUnc), reportsWithIdentity: r.reportIdentified,
      buildWorkSec: +r.buildWork.toFixed(0), healTicks: r.healTicks, healingAtPatient: pct(r.healNear, n), repairingAtVehicle: pct(r.repairNear, n), dragging: pct(r.dragging, n),
      captures: r.captures, extractCalls: r.extractCalls, extractWithCasualties: r.extractMedical,
      nearParkedAircraft: pct(r.nearAircraft, n), nearDamagedVehicle: pct(r.nearDamagedVeh, n),
      operatorAffinity: r.affinityAll ? pct(r.affinityMatch, r.affinityAll) : null,
    };
  });
  const sp = FO.special.report ? FO.special.report() : null;
  const m4 = FO.m4Report ? FO.m4Report() : null;
  // Mortar crews: does the gunner find his bearer (field-ops checks skin 13)?
  const mortar = { gunners: 0, bearers: 0, bearerSkins: {}, rounds: FO.stats.mortarRounds || 0, masked: FO.stats.mortarMasked || 0, noTarget: FO.stats.mortarNoTarget || 0, notSet: FO.stats.mortarNotSet || 0, dry: FO.stats.mortarDry || 0 };
  for (const s of g.soldiers) if (s.role === 11) { if (s.skin === 11) mortar.gunners++; else { mortar.bearers++; mortar.bearerSkins[s.skin] = (mortar.bearerSkins[s.skin] || 0) + 1; } }
  return { time: +g.time.toFixed(0), roles, events: A.events, mortar, fieldOps: { drags: FO.stats.drags, revives: FO.stats.revives, mgNests: FO.stats.mgNests, copeCages: FO.stats.copeCages, ...FO.stats },
    hedgehogs: { built: FO.sites.filter((x) => x.hh).map((x) => x.team).reduce((a, t) => (a[t]++, a), [0, 0]), slowNearVehicleSeconds_ownLine_enemyLine: A.hh.slowNear, why: A.hh.why }, desant: (({ desantAssigned, desantRepairs, desantBoardings }) => ({ desantAssigned, desantRepairs, desantBoardings }))(g.ai.orchestrator.stats), talkOn: { exchanges: g.ai.orchestrator.stats.talkOns, contacts: g.ai.orchestrator.stats.talkOnContacts }, cev: { digJobs: g.ai.orchestrator.stats.digJobs, digOnSite: g.ai.orchestrator.stats.digOnSite, end: g.ai.orchestrator.stats.digEnd, cevs: g.vehicles.list.filter((v) => v.def.type === 'cev').map((v) => v.team), assistByTeam: FO.stats.imrByTeam || [0, 0] }, sfStats: { compromised: FO.special.stats.compromised || 0, completed: FO.special.stats.completed, blown: FO.special.stats.blown || 0, bundled: FO.special.stats.bundled || 0, sizes: FO.special.stats.sizes || {} }, overwatch: FO.overwatch && FO.overwatch.stats, special: sp, medical: m4 && m4.medical, checkpoints: m4 && m4.checkpoints, intel: g.ai.recon.stats, trenches: g.trenches && g.trenches.stats, log: FO.log.slice(-40) };
});
out.wall = ((Date.now() - t0) / 1000).toFixed(0);
out.errors = errors.slice(0, 5);
console.log(JSON.stringify(out, null, 1));
if (process.env.ROLE_OUT) (await import('node:fs')).writeFileSync(process.env.ROLE_OUT, JSON.stringify(out, null, 1));
await browser.close(); await server.close();
