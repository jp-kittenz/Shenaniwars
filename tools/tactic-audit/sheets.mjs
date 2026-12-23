// Contact sheets (four moments of each tactic, PNG) and the replay page with the same scenes in motion.
// Usage: node tools/tactic-audit/sheets.mjs --out DIR   (after analyze.mjs; writes DIR/sheets/*.png and DIR/war-dots.html)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { Trace } from './trace.mjs';
import { clip } from './clips.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), out = args[args.indexOf('--out') + 1], half = args.includes('--half') ? +args[args.indexOf('--half') + 1] : -1, only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',').map(Number) : null;
const R = JSON.parse(readFileSync(`${out}/results.json`)), traces = new Map(), tr = (n) => { if (!traces.has(n)) { traces.clear(); traces.set(n, new Trace(`${out}/${n}.json.gz`)); } return traces.get(n); };
const jobs = [];
for (const r of R.tactics) {
  if (only && !only.includes(r.k)) continue;
  const never = r.bucket === 'Never Fire', best = never ? r.freeBest : r.best;
  if (best) jobs.push({ r, e: best, what: never ? 'nearest thing to it found' : r.k >= 18 ? 'its strongest minute' : best.ok ? 'best claimed stretch' : 'best claimed stretch, still not it', claimed: !never, tag: 'a' });
  // (--median: also the middle one of all the claimed stretches, pass or fail; for before and after)
  if (args.includes('--median') && r.median) jobs.push({ r, e: r.median, what: 'median claimed stretch', claimed: true, tag: 'm' });
  else if (r.bucket === 'Ghost Label' && r.usual && r.usual !== best) jobs.push({ r, e: r.usual, what: 'usual claimed stretch', claimed: true, tag: 'b' });
}
jobs.sort((a, b) => a.e.run.localeCompare(b.e.run));
// Twenty seconds for what a squad or a gun does; a ride, a breach, a barrage and the whole side's shapes get their own time, to a minute or so.
const span = (k, len) => (k < 6 && k !== 4 || k === 6 || k === 17 ? 20 : Math.max(20, Math.min(k === 8 ? 90 : 60, len)));
const clips = jobs.map((j) => ({ ...clip(tr(j.e.run), j.r.k, { ...j.e, end: j.e.t + (j.e.times ? j.e.end - j.e.t : span(j.r.k, j.e.end - j.e.t)) }, { ok: j.e.ok, why: j.e.why, ...(j.e.times ? { times: j.e.times, captions: j.e.captions, mark: j.e.mark, markName: j.e.markName } : {}), ...(j.r.title ? { name: j.r.title } : {}) }, j.r.bucket), claimed: j.claimed, what: j.what, rule: j.r.rule, tag: j.tag, rate: j.r.k < 18 && j.r.windows ? `${j.r.pass} of ${j.r.windows} claimed stretches pass` : '' })).sort((a, b) => a.k - b.k || a.tag.localeCompare(b.tag));
mkdirSync(`${out}/sheets`, { recursive: true });
const draw = readFileSync(resolve(here, 'draw.js'), 'utf8'), browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 1200 }, deviceScaleFactor: 2 }); page.on('pageerror', (e) => console.log('page', e.message));
  await page.setContent('<body style="margin:0;background:#fbf8f1"><canvas id="c"></canvas></body>'); await page.addScriptTag({ content: `${draw}; window.WD = WD;` });
  for (const [i, c] of clips.entries()) {
    if (half >= 0 && i % 2 !== half) continue;             // (two of these at once, --half 0 and --half 1, take half the time)
    await page.evaluate((c) => {
      const W = 1240, PW = 604, PH = 483, H = 104 + 2 * (PH + 44 + 12) + 34, el = document.getElementById('c'), g = el.getContext('2d'); el.width = W * 2; el.height = H * 2; el.style.width = `${W}px`; el.style.height = `${H}px`; g.scale(2, 2); g.fillStyle = '#fbf8f1'; g.fillRect(0, 0, W, H);
      const col = { Real: '#2f7a3e', 'Ghost Label': '#a8630a', 'Never Fire': '#7a7265' }[c.bucket], fit = (s, w) => { while (g.measureText(s).width > w) s = `${s.slice(0, -2)}…`; return s; }; g.fillStyle = '#2d2820'; g.textAlign = 'left'; g.font = '700 24px system-ui, sans-serif'; g.fillText(`${c.k}  ${c.name}`, 12, 32); const x = 12 + g.measureText(`${c.k}  ${c.name}`).width + 14; g.font = '700 15px system-ui, sans-serif'; const bw = g.measureText(c.bucket).width + 20; g.fillStyle = col; g.fillRect(x, 13, bw, 25); g.fillStyle = '#fff'; g.fillText(c.bucket, x + 10, 31);
      g.fillStyle = '#5c5344'; g.font = '13px system-ui, sans-serif'; g.textAlign = 'right'; g.fillText(`${c.run}, from ${Math.round(c.t0)} s · ${c.who} (${c.team ? 'east' : 'west'}) · ${c.what}`, W - 12, 30); g.textAlign = 'left'; g.fillText(fit(`Must show: ${c.rule}`, W - 24), 12, 60); g.fillStyle = c.ok ? '#2f7a3e' : '#a3301f'; g.font = '600 14px system-ui, sans-serif'; g.fillText(fit(`${c.k >= 18 ? (c.ok ? 'PASS' : 'FAIL') : c.ok ? 'PASS here' : 'FAIL here'}: ${c.why}${c.rate ? `   (${c.rate})` : ''}`, W - 24), 12, 82);
      const T = c.times || (c.len <= 26 ? [0, 5, 12, 20] : [0, 0.25, 0.6, 1].map((v) => v * c.len)); T.forEach((t, i) => { const px = 12 + (i % 2) * (PW + 8), py = 96 + (i >> 1) * (PH + 44 + 10); WD.banner(g, c, t, px, py, PW); WD.frame(g, c, t, px, py + 44, PW, PH); g.strokeStyle = '#b9ad97'; g.lineWidth = 1; g.strokeRect(px, py, PW, PH + 44); }); WD.legend(g, 14, H - 16);
    }, c);
    await page.locator('#c').screenshot({ path: `${out}/sheets/${String(c.k).padStart(2, '0')}${c.tag}-${c.name.toLowerCase().replace(/ /g, '-')}.png` });
  }
} finally { await browser.close(); }
// (--only draws some sheets again and leaves the replay page alone)
if (!only && half < 1) writeFileSync(`${out}/war-dots.html`, readFileSync(resolve(here, 'replay.html'), 'utf8').replace('/*DRAW*/', () => draw).replace('/*CLIPS*/', () => gzipSync(JSON.stringify(clips), { level: 9 }).toString('base64')));
console.log(`${clips.length} sheets`);
