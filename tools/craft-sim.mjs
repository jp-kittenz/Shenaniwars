// Headless check of the respawnable naval craft: boots the game (bots only, rendering off), runs it, and reports the
// craft (berth, state, task), the theatre commander's naval decisions and any page errors.
// Usage: npm run build && node tools/craft-sim.mjs [simSeconds=300] [sampleEvery=30]
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 300), every = +(process.argv[3] || 30);
const server = await preview({ preview: { port: 4186, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:4186/?q=low');
try { await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 }); }
catch (e) { console.log('BOOT FAILED'); for (const x of errors.slice(0, 6)) console.log('ERR', x.slice(0, 1500)); await browser.close(); await server.close(); process.exit(1); }
await page.evaluate((PROBE) => {
  const g = window.__game;
  g.stop(); g.render.render = () => {};
  window.__log = [];
  window.__probe = PROBE;
  g.bus.on('ai:op', (team, text) => window.__log.push(`${g.time.toFixed(0)}s [${team === 0 ? 'P' : 'T'}] ${text}`));
  g.bus.on('notice', (t) => { if (/HULL|LACM|LANDING|RHIB|ROLL|CRAFT|BEACH|SAR|RESCUE|BAY|AMPHIB/i.test(t)) window.__log.push(`${g.time.toFixed(0)}s notice: ${t}`); });
  g.bus.on('radio', (team, from, text) => { if (/craft|boat|RHIB|LACM|roll|beach|landing|amphib|rope|hoist/i.test(String(text))) window.__log.push(`${g.time.toFixed(0)}s radio[${team}] ${from}: ${text}`); });
}, !!process.env.PROBE);
const t0 = Date.now();
for (let t = 0; t < total; t += every) {
  const r = await page.evaluate((every) => {
    const g = window.__game, dt = 1 / 30;
    for (let i = 0; i < every / dt; i++) g._simulate(dt);
    const craft = g.ships.list.filter((s) => s.def.small).map((s) => `${s.def.key}:${s.sunk ? 'SUNK' : s.alive ? (s.atBerth ? 'berth' : s.beached ? 'beached' : s.order.kind) : 'lost'}${s.task ? '/' + s.task.kind + ':' + s.task.phase : ''}${s.cargo ? ' c' + s.cargo.length : ''}`);
    // (PROBE=1: where the squads being embarked are against their boarding points)
    const probe = [];
    if (window.__probe) for (const c of g.craftOps.craft) {
      const t = c.task;
      if (t && t.phase === 'transit' && t.beach) { const B = t.beach; probe.push(`${c.def.key} TRANSIT pos(${c.pos.x.toFixed(0)},${c.pos.z.toFixed(0)}) spd${c.speed.toFixed(1)} ord ${c.order.kind}(${(c.order.x || 0).toFixed(0)},${(c.order.z || 0).toFixed(0)}) route${c.route ? c.route.length : '-'} ap(${B.ax.toFixed(0)},${B.az.toFixed(0)}) d${Math.hypot(B.ax - c.pos.x, B.az - c.pos.z).toFixed(0)} depthAp${(g.map.terrain.baseHeight(B.ax, B.az)).toFixed(1)} dep${JSON.stringify(c.depart)} tug${c.tug} atB${c.atBerth} moor${c.moored} back${c.backOff} tv${(c.tvx||0).toFixed(2)},${(c.tvz||0).toFixed(2)} thr${c.throttle.toFixed(2)} T${g.ships.time.toFixed(0)}`); continue; }
      if (!t || !t.q || t.phase !== 'embark') continue;
      const p = g.craftOps._boardPoint(c), q = t.q, ds = [];
      for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.alive) ds.push(`${Math.hypot(u.pos.x - p.x, u.pos.z - p.z).toFixed(0)}${u.craft ? '*' : ''}${u.swimming ? 'w' : ''}`); }
      probe.push(`${c.def.key} bp(${p.x.toFixed(0)},${p.z.toFixed(0)} h${g.map.terrain.height(p.x, p.z).toFixed(1)}) q${q.id} ord${q.order} held'${q.held}' op${q.opId} d[${ds.join(' ')}]`);
    }
    return { probe: probe.join('\n   '), time: g.time.toFixed(0), craft: craft.join(' '), ops: g.craftOps ? JSON.stringify(g.craftOps.report()) : '-', plan: JSON.stringify(g.ai.commanders.map((c) => c.naval && c.naval.report())), amph: JSON.stringify(g.navalAI.ops.map((o) => o && { tgt: o.tgt.name, phase: o.phase })) };
  }, every);
  if (r.probe) console.log('   probe ' + r.probe);
  console.log(`t=${r.time}s ${r.craft}\n   ops ${r.ops}\n   plan ${r.plan} amph ${r.amph}`);
}
const log = await page.evaluate(() => window.__log);
console.log(log.slice(-80).join('\n'));
console.log(`real ${((Date.now() - t0) / 1000).toFixed(0)}s; errors ${errors.length}`);
for (const e of [...new Set(errors)].slice(0, 8)) console.log('ERR', e.slice(0, 900));
await browser.close(); await server.close();
