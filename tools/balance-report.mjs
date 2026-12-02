// Balance diagnostics (bots only, rendering off): who kills whom and with what, deaths by cause, vehicle use and
// losses, flag changes and contested time, ticket loss split into deaths and bleed, operations and why they fail.
// Usage: npm run build && node tools/balance-report.mjs [simSeconds=1200] [simseed]  (BAL_OUT=file.json)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 1200);
const server = await preview({ preview: { port: 4195, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 480, height: 240 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:4195/?q=low${process.argv[3] ? '&simseed=' + process.argv[3] : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 });
await page.evaluate(() => {
  const g = window.__game; g.stop(); g.render.render = () => {};
  const B = (window.__bal = {
    kills: [{}, {}], deaths: [{}, {}], vehLost: [{}, {}], vehKills: [{}, {}], ticketsDeath: [0, 0], flagEvents: [], contested: {}, timeline: [],
    crewed: {}, modes: {}, grp: {}, vehShots: 0, shotsBy: [0, 0], hitsBy: [0, 0],
  });
  const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
  const who = (a) => {
    if (!a) return 'none';
    if (a.kind === 'soldier') {
      if (a.vehicle) return `veh:${a.vehicle.def.type}`;
      return `inf:${['Soldier', 'Operator', 'Medic', 'Sapper', 'Engineer', 'Mechanic', 'Scout', 'Shock', 'Breacher', 'Marksman', 'SF', 'Mortar', 'Sniper'][a.role] || a.role}${a.launcher ? '+AT' : ''}`;
    }
    return `veh:${a.def ? a.def.type : '?'}`;
  };
  g.bus.on('kill', (a, v, cause) => {
    if (!v || v.kind !== 'soldier') return;
    B.ticketsDeath[v.team]++;
    inc(B.deaths[v.team], cause || 'unknown');
    if (a && a.team !== undefined && a.team !== v.team) inc(B.kills[a.team], who(a));
    else inc(B.kills[1 - v.team], a ? 'friendly/self' : `nokiller:${cause || '?'}`);
  });
  g.bus.on('vehicle:destroyed', (v, a) => {
    const t = v.occupied ? v.team : v.spawn.team;
    inc(B.vehLost[t], `${v.def.type}${v.occupied ? '' : '(empty)'}`);
    if (a && a.team !== t) inc(B.vehKills[a.team], `${who(a)} > ${v.def.type}`);
  });
  g.bus.on('flag:changed', (f, owner) => B.flagEvents.push(`${Math.round(g.time)} ${f.name}→${owner < 0 ? 'N' : owner ? 'T' : 'P'}`));
  B.opNotes = []; g.bus.on('ai:op', (team, text) => { if (/main effort|MAIN EFFORT|stalemate|launched|failed|closed|RETREAT/i.test(text)) B.opNotes.push(`${Math.round(g.time)} ${team ? 'T' : 'P'} ${String(text).slice(0, 150)}`); });
  window.__sample = () => {
    const cap = g.capture, O = g.ai.orchestrator;
    B.timeline.push({ t: Math.round(g.time), tickets: cap.tickets.slice(), own: [cap.owned(0), cap.owned(1)],
      alive: [0, 1].map((t) => g.soldiers.filter((s) => s.team === t && s.alive).length) });
    for (const f of cap.flags) if (!f.base && (f.capPhase === 3 || f.capPhase === 4 || f.contestedBy >= 0)) inc(B.contested, f.name, 5);
    for (const v of g.vehicles.list) {
      const t = v.occupied ? v.team : v.spawn.team, k = `${t ? 'T' : 'P'}:${v.def.type}`;
      B.crewed[k] = B.crewed[k] || [0, 0, 0];
      B.crewed[k][0]++; if (v.alive && v.occupied) B.crewed[k][1]++; if (!v.alive) B.crewed[k][2]++;
      if (v.alive && v.occupied) inc(B.modes, `${t ? 'T' : 'P'}:${['PARKED','BOARDING','TRANSIT','DISMOUNT','OVERWATCH','RETURN','HOLD','FIRE','SCOOT','LOITER','ATTACK','EGRESS','LAND','UNLOAD','HIDE','POPUP','RESUPPLY','SUPPORT','FLANK','ROPE','PARA','SERVICE','MAYDAY','HOVER'][O.manifests[v.id].mode]}`);
      // Combat vehicles by group: armour / aircraft, the share of crewed time spent moving to or in a fight.
      const grp = v.isAircraft ? 'air' : ['mbt', 'ht', 'lt', 'ifv', 'ifv2', 'apc', 'tigr', 'brdm', 'tank'].includes(v.def.type) ? 'armour' : null;
      if (grp && v.alive && v.occupied) { const m = O.manifests[v.id].mode; inc(B.grp, `${grp}:all`); if ([7, 10, 14, 15, 17, 18, 4].includes(m)) inc(B.grp, `${grp}:engaged`); if (m === 0) inc(B.grp, `${grp}:parked`); }
    }
  };
});
for (let t = 0; t < total; t += 5) await page.evaluate(() => { const g = window.__game; for (let i = 0; i < 150; i++) g._simulate(1 / 30); window.__sample(); });
const r = await page.evaluate(() => {
  const g = window.__game, B = window.__bal, cap = g.capture;
  const cmd = g.ai.commanders.map((c) => ({ opp: [c.stats.opportunities, c.stats.opportunityTaken, c.stats.vehOpportunities], planned: c.stats.planned, ok: c.stats.succeeded, failed: c.stats.failed, cancelled: c.stats.cancelled, causes: c.stats.failCauses,
    hist: c.history.slice(-12).map((r) => `${r.type}@${r.area}: ${(r.outcome || '').slice(0, 70)}`) }));
  const SO = g.fieldOps.special, O = g.ai.orchestrator.stats, V = g.vdmg ? g.vdmg.stats : {};
  const sf = SO ? { launched: SO.stats.launched, byType: SO.stats.byType, declined: SO.stats.declined, history: SO.history.map((r) => `${r.type || r.kind || ''} ${(r.reason || '').slice(0, 90)} → ${(r.outcome || '').slice(0, 40)}`) } : null;
  const stale = g.ai.commanders.map((c) => c.stalemateStats || null);
  const wd = SO ? SO.stats.watchdog || 0 : 0;
  return { ...B, stale, sfWatchdog: wd, sfDone: SO ? [SO.stats.completed, SO.stats.aborted] : null, endTickets: cap.tickets, over: cap.over, winner: cap.winner, capStats: cap.capStats, cmd, ops: g.ai.commanders.map((c) => c.ops.filter((o) => o.active).length),
    sf, selfTask: { liftOffers: O.liftOffers, selfFires: O.selfFires, selfCas: O.selfCas }, vdmg: { knockedOut: V.knockedOut, wrecked: V.wrecked, burntOut: V.burntOut, cookoffs: V.cookoffs, mKills: V.mKills } };
});
const bl = r.timeline;
console.log('tickets every 2 min:', bl.filter((_, i) => i % 24 === 0).map((s) => `${s.t}s P${s.tickets[0]}/T${s.tickets[1]} flags ${s.own[0]}-${s.own[1]} alive ${s.alive[0]}-${s.alive[1]}`).join(' | '));
const deathT = r.ticketsDeath, start = 900;
console.log(`ticket loss: P ${start - r.endTickets[0]} (deaths ${deathT[0]}, bleed ${start - r.endTickets[0] - deathT[0]}) · T ${start - r.endTickets[1]} (deaths ${deathT[1]}, bleed ${start - r.endTickets[1] - deathT[1]})`);
for (let t = 0; t < 2; t++) {
  console.log(`\n== ${t ? 'TORSA' : 'PAMPALONA'} kills (${Object.values(r.kills[t]).reduce((a, b) => a + b, 0)}):`, JSON.stringify(Object.entries(r.kills[t]).sort((a, b) => b[1] - a[1]).slice(0, 14)));
  console.log(`   deaths by cause:`, JSON.stringify(Object.entries(r.deaths[t]).sort((a, b) => b[1] - a[1]).slice(0, 10)));
  console.log(`   vehicles lost:`, JSON.stringify(r.vehLost[t]), ' vehicle kills:', JSON.stringify(Object.entries(r.vehKills[t]).sort((a, b) => b[1] - a[1]).slice(0, 8)));
  console.log(`   ops:`, JSON.stringify(r.cmd[t]));
}
const crew = Object.entries(r.crewed).map(([k, [n, c, d]]) => `${k} crewed ${Math.round(100 * c / n)}% dead ${Math.round(100 * d / n)}%`);
console.log('\ncrewed share of samples:', crew.join(', '));
console.log('modes (crewed samples):', JSON.stringify(Object.entries(r.modes).sort((a, b) => b[1] - a[1]).slice(0, 24)));
console.log('flag events:', r.flagEvents.length, r.flagEvents.slice(0, 40).join(', '));
console.log('contested seconds by flag:', JSON.stringify(r.contested), 'capStats', JSON.stringify(r.capStats));
console.log('special ops:', JSON.stringify(r.sf));
const G = r.grp, pct = (k) => G[`${k}:all`] ? `${Math.round(100 * (G[`${k}:engaged`] || 0) / G[`${k}:all`])}% engaged, ${Math.round(100 * (G[`${k}:parked`] || 0) / G[`${k}:all`])}% parked` : '-';
console.log(`vehicle action: armour ${pct('armour')} · aircraft ${pct('air')}`);
console.log('stalemate:', JSON.stringify(r.stale), ' special ops completed/aborted:', JSON.stringify(r.sfDone), ' watchdog trips:', r.sfWatchdog);
console.log('self-tasking:', JSON.stringify(r.selfTask), ' vehicle kills by cause:', JSON.stringify(r.vdmg));
console.log('commander notes:\n  ' + (r.opNotes || []).slice(0, 60).join('\n  '));
console.log('errors', errors.length, errors.slice(0, 2).join(' | '));
if (process.env.BAL_OUT) writeFileSync(process.env.BAL_OUT, JSON.stringify(r));
await browser.close(); await server.close();
