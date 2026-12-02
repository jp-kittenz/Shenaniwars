// Where vehicles sit and why (bots only, rendering off): per side, time crewed vehicles spend in each orchestrator
// mode, how long they stay still, the places they idle together, and the task / reason fields of idle ones.
// Usage: npm run build && node tools/vehicle-idle-report.mjs [simSeconds=900] [simseed] [team=1]
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const total = +(process.argv[2] || 900), team = +(process.argv[4] ?? 1);
const server = await preview({ preview: { port: 4196, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 480, height: 240 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:4196/?q=low${process.argv[3] ? '&simseed=' + process.argv[3] : ''}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 });
await page.evaluate((team) => {
  const g = window.__game; g.stop(); g.render.render = () => {};
  const MODES = ['PARKED', 'BOARDING', 'TRANSIT', 'DISMOUNT', 'OVERWATCH', 'RETURN', 'HOLD', 'FIRE', 'SCOOT', 'LOITER', 'ATTACK', 'EGRESS', 'LAND', 'UNLOAD', 'HIDE', 'POPUP', 'RESUPPLY', 'SUPPORT', 'FLANK', 'ROPE', 'PARA', 'SERVICE', 'MAYDAY', 'HOVER'];
  const R = (window.__vr = { modes: {}, still: {}, cells: {}, samples: [], moved: {} });
  const last = new Map();
  window.__sampleV = () => {
    const O = g.ai.orchestrator, t = g.time;
    for (const v of g.vehicles.list) {
      if (!v.alive || !v.occupied || v.team !== team || v.def.static) continue;
      const m = O.manifests[v.id], mode = MODES[m.mode] || m.mode, key = `${v.def.type}`;
      R.modes[mode] = (R.modes[mode] || 0) + 1;
      const L = last.get(v.id);
      const moved = L ? Math.hypot(v.pos.x - L.x, v.pos.z - L.z) : 99;
      if (!L || moved > 4) last.set(v.id, { x: v.pos.x, z: v.pos.z, t });
      const stillFor = L && moved <= 4 ? t - L.t : 0;
      if (stillFor > 60) {
        R.still[key] = (R.still[key] || 0) + 1;
        const cell = `${Math.round(v.pos.x / 80) * 80},${Math.round(v.pos.z / 80) * 80}`;
        R.cells[cell] = (R.cells[cell] || 0) + 1;
        if (R.samples.length < 400) R.samples.push({ t: Math.round(t), type: v.def.type, mode, cell, still: Math.round(stillFor), obj: m.objective ? m.objective.name : '-', squad: m.squadId, op: m.opPhase,
          task: m.taskWhy, fireWhy: m.fireWhy || '', svc: m.servicing, tr: m.supportState + ':' + (m.supportWhy || ''), why: '' });
      } else R.moved[key] = (R.moved[key] || 0) + 1;
    }
  };
}, team);
for (let t = 0; t < total; t += 10) await page.evaluate(() => { const g = window.__game; for (let i = 0; i < 300; i++) g._simulate(1 / 30); window.__sampleV(); });
const r = await page.evaluate(() => window.__vr);
const top = (o, n = 20) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
console.log('modes (crewed samples):', JSON.stringify(top(r.modes)));
console.log('still > 60 s by type:', JSON.stringify(top(r.still)), ' moving by type:', JSON.stringify(top(r.moved)));
console.log('idle cells (80 m):', JSON.stringify(top(r.cells, 12)));
const byReason = {};
for (const s of r.samples) { const k = `${s.type} ${s.mode} | obj ${s.obj} | op ${s.op} | ${s.task} | ${s.fireWhy} | tr ${s.tr}`; byReason[k] = (byReason[k] || 0) + 1; }
console.log('idle reasons:'); for (const [k, n] of top(byReason, 25)) console.log(`  ${n}  ${k}`);
console.log('errors', errors.length, errors.slice(0, 2).join(' | '));
await browser.close(); await server.close();
