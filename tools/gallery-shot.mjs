// Screenshot of the vehicle gallery: node tools/gallery-shot.mjs <def keys, comma-separated> <out.png> [yaw]
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const server = await createServer({ server: { port: 4199, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1800, height: 1400 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const [only, out, yaw] = process.argv.slice(2);
await page.goto(`http://localhost:4199/tools/gallery.html?only=${only}&yaw=${yaw || 0.75}&w=1800&zoom=${process.argv[5] || 0.8}`);
await page.waitForFunction(() => window.done, null, { timeout: 180000 }).catch(() => {});
await page.screenshot({ path: out, fullPage: true });
console.log('errors', errs.slice(0, 5));
await browser.close(); await server.close();
