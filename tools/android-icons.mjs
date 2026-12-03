// Renders the Android launcher icons and splash screens from the app logo public/logo.png (white art on transparent,
// drawn on black), with Chromium, into android/app/src/main/res.
// Usage: node tools/android-icons.mjs   (after `npx cap add android`)
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const RES = 'android/app/src/main/res', BG = '#000000';
const LOGO = `data:image/png;base64,${readFileSync('public/logo.png').toString('base64')}`;
/** The logo at size px (square), centred. */
const img = (px) => `<img src="${LOGO}" style="width:${px}px;height:${px}px;display:block">`;
const browser = await chromium.launch();
const page = await browser.newPage();
const shot = async (html, w, h, path) => {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<html><body style="margin:0;width:${w}px;height:${h}px;overflow:hidden">${html}</body></html>`);
  await page.screenshot({ path, omitBackground: true });
};
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(dens)) {
  const dir = join(RES, `mipmap-${d}`);
  if (!existsSync(dir)) continue;
  const s = Math.round(48 * k), f = Math.round(108 * k);
  const box = (inner, radius) => `<div style="width:${s}px;height:${s}px;border-radius:${radius};overflow:hidden;background:${BG};display:flex;align-items:center;justify-content:center">${inner}</div>`;
  await shot(box(img(Math.round(s * 1.0)), '18%'), s, s, join(dir, 'ic_launcher.png'));
  await shot(box(img(Math.round(s * 0.92)), '50%'), s, s, join(dir, 'ic_launcher_round.png'));
  // Adaptive foreground: the logo inside the 66 % safe zone of a 108 dp canvas (black background from values).
  const a = Math.round(f * 0.72), o = Math.round((f - a) / 2);
  await shot(`<div style="padding:${o}px">${img(a)}</div>`, f, f, join(dir, 'ic_launcher_foreground.png'));
}
// Splash screens: the logo and the name centred on black, every size Capacitor generated.
for (const dir of readdirSync(RES).filter((n) => n.startsWith('drawable'))) {
  const p = join(RES, dir, 'splash.png');
  if (!existsSync(p)) continue;
  const buf = readFileSync(p), w = buf.readUInt32BE(16), h = buf.readUInt32BE(20), s = Math.round(Math.min(w, h) * 0.28);
  await shot(`<div style="width:${w}px;height:${h}px;background:${BG};display:flex;align-items:center;justify-content:center;flex-direction:column;gap:${Math.round(s * 0.08)}px;font:800 ${Math.round(s * 0.17)}px system-ui,sans-serif;color:#e8eef2;letter-spacing:0.08em">${img(Math.round(s * 1.25))}<div>SHENANIWARS</div></div>`, w, h, p);
}
await browser.close();
console.log('icons and splash screens written');
