// Renders a contact sheet (side + front stick figures over time) of a lab scenario to a PNG.
//   node tools/ragdoll-film.mjs <scenario> <out.png> [t0] [t1] [frames]
import { createRequire } from 'node:module';
import { Biped, Bd, Jt } from '../src/physics/biped.ts';
import { WEAPON_MODELS } from '../src/entities/models/weapon-models.js';
import { SCEN } from './ragdoll-lab.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [name, out, t0s = '0', t1s = '3', ns = '24'] = process.argv.slice(2);
const sc = SCEN[name];
const flat = (x, z, y, o) => { o[0] = 0; o[1] = 0; o[2] = 0; };
const ground = sc.ground || flat;
const B = new Biped(1, ground);
// SEED=n: the robustness sweep's run n (spawn yaw jitter and light random shoves every 1.5 s), to film its failures
const W_ = process.env.WEAPON || 'ak47', seedN = process.env.SEED === undefined ? -1 : +process.env.SEED, PUSH = +(process.env.PUSH ?? 10);
let rnd = 1234567 + seedN * 7919 + name.length * 131 + W_.length * 17;
const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
B.spawn(0, 0, 0, 0, seedN >= 0 ? (rand() - 0.5) * 0.2 : 0, W_ === 'none' ? null : WEAPON_MODELS[W_]);
const S = B.S, t0 = +t0s, t1 = +t1s, n = +ns, DT = 1 / 60;
const shots = []; const st = {};
const want = new Set(); for (let i = 0; i < n; i++) want.add(Math.round((t0 + (t1 - t0) * i / (n - 1)) / DT));
const P = new Float64Array(3);
const pt = (b, x, y, z) => { S.point(0, b, x, y, z, P); return [P[0], P[1], P[2]]; };
for (let i = 0; i <= Math.round(t1 / DT); i++) {
  if (want.has(i)) {
    const J = (j) => { const o = j * 3; return pt(S.sk.parent[j], S.aP[o], S.aP[o + 1], S.aP[o + 2]); };
    const head = pt(Bd.HEAD, 0, 0.0, 0);
    const toe = (b) => pt(b, 0, -0.03, 0.12), heel = (b) => pt(b, 0, -0.03, -0.1);
    const gun0 = pt(Bd.GUN, 0, 0, -0.35), gun1 = pt(Bd.GUN, 0, 0, 0.45);
    const tg = [...B.tgt.slice(0, 6)];
    shots.push({ t: i * DT, gait: B.gait[0] + (B.running[0] ? "R" : ""), feet: B.feet[0], com: [...B.com.slice(0, 3)], tg,
      segs: [
        [J(Jt.WAIST), pt(Bd.PELVIS, 0, -0.05, 0), '#888'], [J(Jt.WAIST), J(Jt.NECK), '#888'], [J(Jt.NECK), head, '#888'],
        [J(Jt.HIP_L), J(Jt.KNEE_L), '#1a6'], [J(Jt.KNEE_L), J(Jt.ANK_L), '#1a6'], [heel(Bd.FOOT_L), toe(Bd.FOOT_L), '#1a6'],
        [J(Jt.HIP_R), J(Jt.KNEE_R), '#d33'], [J(Jt.KNEE_R), J(Jt.ANK_R), '#d33'], [heel(Bd.FOOT_R), toe(Bd.FOOT_R), '#d33'],
        [J(Jt.HIP_L), J(Jt.HIP_R), '#888'],
        [J(Jt.SHO_L), J(Jt.ELB_L), '#3a8'], [J(Jt.ELB_L), J(Jt.SUPPORT), '#3a8'],
        [J(Jt.SHO_R), J(Jt.ELB_R), '#e66'], [J(Jt.ELB_R), J(Jt.GRIP), '#e66'], [J(Jt.SHO_L), J(Jt.SHO_R), '#888'],
        [gun0, gun1, '#333'],
      ] });
  }
  sc.cmd(B, i * DT, st);
  if (seedN >= 0 && PUSH && i % 90 === 45) { const k = Bd.TORSO * 3; S.impulse(0, Bd.TORSO, S.x[k], S.x[k + 1], S.x[k + 2], (rand() - 0.5) * PUSH, 0, (rand() - 0.5) * PUSH); }
  B.step(0, DT, +(process.env.SUB || 6));
}
const W = 150, H = 230, cols = 8;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * W}" height="${Math.ceil(n / cols) * H * 2}" style="background:#fff;font:10px sans-serif">`;
shots.forEach((s, k) => {
  for (let view = 0; view < 2; view++) {
    const ox = (k % cols) * W, oy = (Math.floor(k / cols) * 2 + view) * H;
    // side view: z → right; front view: −x → right (his right on the right... from behind)
    const cx = view ? s.com[0] : s.com[2];
    const X = (p) => ox + W / 2 + ((view ? -p[0] : p[2]) - (view ? -cx : cx)) * 100, Y = (p) => oy + H - 15 - p[1] * 100;
    svg += `<rect x="${ox}" y="${oy}" width="${W}" height="${H}" fill="none" stroke="#ddd"/>`;
    svg += `<line x1="${ox}" y1="${oy + H - 15}" x2="${ox + W}" y2="${oy + H - 15}" stroke="#bbb"/>`;
    for (const [a, b, c] of s.segs) svg += `<line x1="${X(a)}" y1="${Y(a)}" x2="${X(b)}" y2="${Y(b)}" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`;
    svg += `<circle cx="${X(s.com)}" cy="${Y(s.com)}" r="4" fill="#00f"/><line x1="${X(s.com)}" y1="${oy + H - 15}" x2="${X(s.com)}" y2="${oy + H - 10}" stroke="#00f" stroke-width="2"/>`;
    for (let f = 0; f < 2; f++) { const p = s.tg.slice(f * 3, f * 3 + 3); svg += `<circle cx="${X(p)}" cy="${Y(p)}" r="3" fill="none" stroke="${f ? '#d33' : '#1a6'}"/>`; }
    svg += `<text x="${ox + 3}" y="${oy + 11}">${view ? 'front' : 'side'} t=${s.t.toFixed(2)} g${s.gait} f${s.feet}</text>`;
  }
});
svg += '</svg>';
const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: cols * W, height: Math.ceil(n / cols) * H * 2 } });
await pg.setContent(`<html><body style="margin:0">${svg}</body></html>`); await pg.screenshot({ path: out }); await br.close();
