// Contact sheet (side + front stick figures) of a procedural-gait scenario, posed by the real rig.
//   node tools/gait-film.mjs <scenario> <out.png> [t0] [t1] [frames]
import { createRequire } from 'node:module';
import { runGait, GSCEN } from './gait-lab.mjs';
import { BONE } from '../src/entities/soldier-rig.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const [name, out, t0s = '2', t1s = '3', ns = '16'] = process.argv.slice(2);
const t0 = +t0s, t1 = +t1s, n = +ns, hz = 60;
const want = new Set(); for (let i = 0; i < n; i++) want.add(Math.round((t0 + (t1 - t0) * i / (n - 1)) * hz));
const shots = [];
let fr = 0;
const gnd = GSCEN[name].ground || (() => 0);
runGait(name, (t, s, J, M) => {
  if (want.has(fr++)) {
    const P = (k) => [J[k * 3], J[k * 3 + 1], J[k * 3 + 2]];
    const w = BONE.RIFLE_A * 16, gun = (z) => [M[w + 12] + M[w + 8] * z, M[w + 13] + M[w + 9] * z, M[w + 14] + M[w + 10] * z];
    // feet: a short line forward of each ankle along the shin's own forward axis
    const shin = (b) => b * 16, toe = (b, k) => { const o = shin(b), a = P(k); return [a[0] + M[o + 8] * 0.14, a[1] + M[o + 9] * 0.14, a[2] + M[o + 10] * 0.14]; };
    shots.push({ t, root: [s.pos.x, s.pos.y, s.pos.z], ground: [gnd(s.pos.x, s.pos.z - 1), gnd(s.pos.x, s.pos.z), gnd(s.pos.x, s.pos.z + 1)], segs: [
      [P(0), P(1), '#888'], [P(1), P(2), '#888'],
      [P(9), P(10), '#1a6'], [P(10), P(11), '#1a6'], [P(11), toe(BONE.SHIN_L, 11), '#1a6'],
      [P(12), P(13), '#d33'], [P(13), P(14), '#d33'], [P(14), toe(BONE.SHIN_R, 14), '#d33'], [P(9), P(12), '#888'],
      [P(3), P(4), '#3a8'], [P(4), P(5), '#3a8'], [P(6), P(7), '#e66'], [P(7), P(8), '#e66'], [P(3), P(6), '#888'],
      [gun(-0.35), gun(0.5), '#333'],
    ] });
  }
});
const W = 150, H = 230, cols = 8;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * W}" height="${Math.ceil(n / cols) * H * 2}" style="background:#fff;font:10px sans-serif">`;
shots.forEach((s, k) => {
  for (let view = 0; view < 2; view++) {
    const ox = (k % cols) * W, oy = (Math.floor(k / cols) * 2 + view) * H;
    const cx = view ? s.root[0] : s.root[2], cy = s.root[1];
    const X = (p) => ox + W / 2 + ((view ? -p[0] : p[2]) - (view ? -cx : cx)) * 100, Y = (p) => oy + H - 15 - (p[1] - cy) * 100;
    svg += `<rect x="${ox}" y="${oy}" width="${W}" height="${H}" fill="none" stroke="#ddd"/>`;
    if (view) svg += `<line x1="${ox}" y1="${Y([0, s.ground[1]])}" x2="${ox + W}" y2="${Y([0, s.ground[1]])}" stroke="#bbb"/>`;
    else svg += `<polyline points="${ox},${Y([0, s.ground[0]])} ${ox + W / 2},${Y([0, s.ground[1]])} ${ox + W},${Y([0, s.ground[2]])}" fill="none" stroke="#bbb"/>`;
    for (const [a, b, c] of s.segs) svg += `<line x1="${X(a)}" y1="${Y(a)}" x2="${X(b)}" y2="${Y(b)}" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`;
    svg += `<text x="${ox + 3}" y="${oy + 11}">${view ? 'front' : 'side'} t=${s.t.toFixed(2)}</text>`;
  }
});
svg += '</svg>';
const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: cols * W, height: Math.ceil(n / cols) * H * 2 } });
await pg.setContent(`<html><body style="margin:0">${svg}</body></html>`); await pg.screenshot({ path: out }); await br.close();
