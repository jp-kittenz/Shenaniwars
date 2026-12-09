// How human does the gait look? Numbers for the things a viewer notices (lab runs, flat ground, rifle):
//  head / arm wobble (RMS angular speed relative to the chest, rad/s), torso pitch swing (deg),
//  hip height (m, mean and min), swing-foot clearance (m, peak above the ground), and "float":
//  the mean invisible support (stabiliser force on the pelvis) as a share of body weight.
//   node tools/ragdoll-look.mjs [--set=k=v,...]
import { Biped, Bd } from '../src/physics/biped.ts';
import { WEAPON_MODELS } from '../src/entities/models/weapon-models.js';
import { SCEN } from './ragdoll-lab.mjs';
const flat = (x, z, y, o) => { o[0] = 0; o[1] = 0; o[2] = 0; };
const set = (process.argv.find((a) => a.startsWith('--set=')) || '').slice(6);
const RUNS = [['walk', 2], ['jog', 3], ['run', 4.6], ['sprint', 6.5]];
const rel = (S, a, b) => { const x = S.w[a * 3] - S.w[b * 3], y = S.w[a * 3 + 1] - S.w[b * 3 + 1], z = S.w[a * 3 + 2] - S.w[b * 3 + 2]; return x * x + y * y + z * z; };
export function look(params = {}) {
  const out = {};
  for (const [name, v] of RUNS) {
    const B = new Biped(1, flat);
    B.spawn(0, 0, 0, 0, 0, WEAPON_MODELS.ak47);
    Object.assign(B, params);
    const S = B.S;
    let n = 0, head = 0, arm = 0, pMin = 9, pSum = 0, pitch0 = 9, pitch1 = -9, foot = 0, flo = 0, fell = false;
    for (let i = 0; i < 8 * 60; i++) {
      const t = i / 60;
      B.cmdV[1] = t > 0.5 ? Math.min(v, (t - 0.5) * 4) : 0; B.sprint[0] = v > 5.4 && t > 0.5 ? 1 : 0;
      B.step(0, 1 / 60, 6);
      if (B.mode[0] !== 0) { fell = true; break; }
      if (t < 3) continue;
      n++;
      head += rel(S, Bd.HEAD, Bd.TORSO);
      arm += (rel(S, Bd.FARM_L, Bd.TORSO) + rel(S, Bd.FARM_R, Bd.TORSO) + rel(S, Bd.UARM_L, Bd.TORSO) + rel(S, Bd.UARM_R, Bd.TORSO)) / 4;
      const py = S.x[1]; pSum += py; pMin = Math.min(pMin, py);
      const q = S.q, k = Bd.TORSO * 4, fwd = 2 * (q[k + 1] * q[k + 2] - q[k + 3] * q[k]); // torso up-vector z (forward lean)
      const pd = Math.asin(Math.max(-1, Math.min(1, fwd))) * 57.3; pitch0 = Math.min(pitch0, pd); pitch1 = Math.max(pitch1, pd);
      foot = Math.max(foot, Math.min(S.x[Bd.FOOT_L * 3 + 1], S.x[Bd.FOOT_R * 3 + 1]) > -1 ? Math.max(S.x[Bd.FOOT_L * 3 + 1], S.x[Bd.FOOT_R * 3 + 1]) : 0);
      flo += Math.hypot(B.dbg[8], B.dbg[9], B.dbg[10]) / (B.mass(0) * 9.81);
    }
    out[name] = fell ? { fell: true } : { head: Math.sqrt(head / n), arm: Math.sqrt(arm / n), pitch: pitch1 - pitch0, hip: pSum / n, hipMin: pMin, foot, float: flo / n };
  }
  return out;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const P = {}; for (const kv of set.split(',').filter(Boolean)) { const [k, v] = kv.split('='); P[k] = +v; }
  const r = look(P);
  console.log('gait     head  arm   pitch°  hip(min)     foot  float');
  for (const [k, m] of Object.entries(r)) console.log(m.fell ? `${k.padEnd(8)} FELL` : `${k.padEnd(8)} ${m.head.toFixed(2)}  ${m.arm.toFixed(2)}  ${m.pitch.toFixed(1).padStart(5)}  ${m.hip.toFixed(2)}(${m.hipMin.toFixed(2)})  ${m.foot.toFixed(2)}  ${(m.float * 100).toFixed(0)}%`);
}
