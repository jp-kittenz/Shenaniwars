// Tunes the biped's controller parameters: a (1+λ)-evolution strategy over a scored, multi-seed scenario suite,
// evaluated in parallel worker processes.   node tools/ragdoll-tune.mjs [generations] [--from=params.json]
import { fork } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { Biped, Bd } from '../src/physics/biped.ts';
import { WEAPON_MODELS } from '../src/entities/models/weapon-models.js';
import { SCEN } from './ragdoll-lab.mjs';
import { look } from './ragdoll-look.mjs';

export const SPACE = {
  kpStand: [10, 60], kdStand: [3, 20], kvMove: [0, 3], kStance: [0.02, 0.6], kSwing: [0.1, 1.2],
  swKp: [150, 1200], swKd: [15, 90], swMax: [200, 900], dsT: [0, 0.15], footR: [0.04, 0.12], assistYaw: [0, 500],
  kph: [3000, 20000], kdh: [400, 2500], fyMax: [1.3, 3], gT0: [0.3, 0.5], gTk: [0, 0.04], gTmin: [0.18, 0.3],
  W0: [0.12, 0.3], clr0: [0.04, 0.12], kpa: [800, 4000], kda: [60, 400], attMax: [300, 1200],
  hDrop: [0, 0.06], toeOff: [0.03, 0.3], hurry: [0, 3], thr: [0.2, 1.2], runV: [2.2, 4.2], kvRun: [0, 0.3],
  rH: [0.1, 0.6], rV: [0.1, 1], rT: [50, 500], rKp: [5, 60], rKd: [2, 20], rKpV: [10, 120], rKdV: [2, 25], rKpT: [200, 2000], rKdT: [20, 250],
  vLead: [0.3, 1.5], kAx: [0, 1], kAxRun: [0, 1], rReach: [0.2, 0.4], tf0: [0, 0.08], tfk: [0, 0.03], kRunH: [0, 1.5],
  gNeck: [0.5, 6], gArm: [0.5, 4], gWaist: [0.5, 3], gGrip: [0.5, 3], gLeg: [0.6, 2.5], gAnkle: [0.6, 3], gDamp: [0.7, 2], rFold: [0.4, 0.8], rBack: [0.1, 0.4],
};
/** weight of the look penalty (0: survival and speed only) */
const LOOK = +(process.env.LOOK ?? 1), PW = +(process.env.PW ?? 4), HW = +(process.env.HW ?? 600);
const SUITE = ['stand', 'march', 'slow', 'walk', 'jog', 'run', 'sprint', 'stop', 'strafe', 'back', 'turn', 'circle', 'push', 'pushBack', 'crouch', 'slope', 'downhill', 'stairs', 'knock',
  'sprintDiag', 'sprintWander', 'sprintCut', 'sprintStop', 'fastNoSprint', 'runTurn', 'steep', 'steepDown', 'hitch', 'swapRun', 'wall', 'crouchRun'];
/** loadouts by seed: rifle, launcher, empty hands */
const LOAD = ['ak47', 'rpg7', null];
const PUSH = +(process.env.PUSH || 20);
const flat = (x, z, y, o) => { o[0] = 0; o[1] = 0; o[2] = 0; };
const up0 = (B) => { const q = B.S.q, k = Bd.TORSO * 4; return 1 - 2 * (q[k] * q[k] + q[k + 2] * q[k + 2]); };

/** Score of one parameter set (higher is better): survival share, then speed tracking. */
export function evaluate(params, seeds = 2) {
  let score = 0;
  const per = {};
  for (const name of SUITE) {
    const sc = SCEN[name];
    let s = 0;
    for (let seed = 0; seed < seeds; seed++) {
      let rnd = 1234567 + seed * 7919 + name.length * 131;
      const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
      const B = new Biped(1, sc.ground || flat);
      if (sc.wall) B.wall_ = sc.wall;
      const ld = LOAD[seed % LOAD.length];
      B.spawn(0, 0, 0, 0, (rand() - 0.5) * 0.2, ld ? WEAPON_MODELS[ld] : null);
      Object.assign(B, params);
      const st = {}, N = Math.round(sc.T * 60);
      let fell = -1, vErr = 0, vN = 0;
      for (let i = 0; i < N; i++) {
        const t = i / 60;
        sc.cmd(B, t, st);
        if (i % 90 === 45) { const k = Bd.TORSO * 3; B.S.impulse(0, Bd.TORSO, B.S.x[k], B.S.x[k + 1], B.S.x[k + 2], (rand() - 0.5) * PUSH, 0, (rand() - 0.5) * PUSH); }
        B.step(0, sc.dtJitter && i % 37 === 0 ? 3 / 60 : 1 / 60, +(process.env.SUB || 6));
        const q = B.S.q, k = Bd.TORSO * 4, up = 1 - 2 * (q[k] * q[k] + q[k + 2] * q[k + 2]);
        const py = B.S.x[1] - B.ground[0];
        if (!Number.isFinite(py)) { fell = t; break; }
        if (!sc.recover && py < 0.25) { fell = t; break; }
        if (!sc.recover && (up < 0.5 || B.mode[0] !== 0)) { fell = t; break; }
        if (sc.want !== undefined && t > sc.T * 0.5) { vErr += Math.abs(Math.hypot(B.comV[0], B.comV[2]) - sc.want) / Math.max(1, sc.want); vN++; }
      }
      if (sc.recover && fell < 0 && !(B.mode[0] === 0 && B.stats.getups > 0 && up0(B) > 0.85)) fell = sc.T * 0.5;
      const surv = fell < 0 ? 1 : fell / sc.T;
      s += surv * 100 - (fell < 0 && vN ? 30 * Math.min(1, vErr / vN) : 0);
    }
    per[name] = s / seeds;
    score += s / seeds;
  }
  // how human it looks: no invisible support, an upright steady torso, a steady head and arms, hips up, feet low
  const L = look(params);
  let lp = 0;
  for (const [g, m] of Object.entries(L)) {
    if (m.fell) { lp += 400; continue; }
    const run = g === 'run' || g === 'sprint';
    lp += 300 * m.float + PW * Math.max(0, m.pitch - 8) + 40 * Math.max(0, m.head - 0.8) + 20 * Math.max(0, m.arm - 1.2)
      + HW * Math.max(0, (run ? 0.82 : 0.85) - m.hip) + 300 * Math.max(0, m.foot - (run ? 0.55 : 0.2));
  }
  per.look = -lp;
  score -= LOOK * lp;
  return { score, per };
}

if (process.argv[2] === '--worker') {
  process.on('message', (m) => { const r = evaluate(m.params, m.seeds); process.send({ id: m.id, ...r }); });
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const gens = +(process.argv[2] || 30);
  const from = process.argv.find((a) => a.startsWith('--from='));
  const keys = Object.keys(SPACE);
  const B0 = new Biped(1, flat);
  let best = {}; for (const k of keys) best[k] = B0[k];
  if (from) best = { ...best, ...JSON.parse(readFileSync(from.slice(7), 'utf8')) };
  const W = 4, workers = [];
  for (let i = 0; i < W; i++) workers.push(fork(new URL(import.meta.url).pathname, ['--worker']));
  const run = (params, id) => new Promise((res) => { const w = workers[id % W]; const h = (m) => { if (m.id === id) { w.off('message', h); res(m); } }; w.on('message', h); w.send({ id, params, seeds: +(process.env.SEEDS || 3) }); });
  let id = 0;
  let bestR = await run(best, id++);
  console.log('start', bestR.score.toFixed(1), JSON.stringify(bestR.per));
  let sigma = 0.15;
  const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  for (let g = 0; g < gens; g++) {
    const cands = [];
    for (let i = 0; i < W; i++) {
      const c = {};
      for (const k of keys) {
        const [lo, hi] = SPACE[k];
        let u = (best[k] - lo) / (hi - lo) + (Math.random() < 0.5 ? gauss() * sigma : 0);
        c[k] = lo + Math.min(1, Math.max(0, u)) * (hi - lo);
      }
      cands.push(c);
    }
    const rs = await Promise.all(cands.map((c) => run(c, id++)));
    let bi = -1;
    rs.forEach((r, i) => { if (r.score > bestR.score && (bi < 0 || r.score > rs[bi].score)) bi = i; });
    if (bi >= 0) { best = cands[bi]; bestR = rs[bi]; sigma = Math.min(0.3, sigma * 1.2); writeFileSync('/tmp/claude-0/s/386058931689/scratchpad/best.json', JSON.stringify(best, null, 1)); }
    else sigma = Math.max(0.03, sigma * 0.85);
    console.log(`gen ${g} best ${bestR.score.toFixed(1)} σ=${sigma.toFixed(3)} ${bi >= 0 ? 'NEW ' + JSON.stringify(bestR.per) : ''}`);
  }
  console.log(JSON.stringify(best));
  for (const w of workers) w.kill();
}
