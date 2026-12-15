import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
const [,, out, ...shots] = process.argv;
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1200, height: 700 } });
p.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
p.on('pageerror', (e) => console.log('PAGEERR', e.message));
let i = 0;
for (const s of shots) {
  await p.goto(`http://localhost:5199/tools/view/ship.html?${s}`);
  await p.waitForFunction(() => window.done, null, { timeout: 60000 }).catch(() => console.log('timeout', s));
  await p.screenshot({ path: `${out}-${i++}.png` });
}
await b.close();
