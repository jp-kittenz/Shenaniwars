// Active-ragdoll scenario lab: runs the biped headless through scenarios and reports how it holds up.
//   node tools/ragdoll-lab.mjs [scenario] [--trace]
import { Biped, Bd, Mode, Gait } from '../src/physics/biped.ts';
import { WEAPON_MODELS } from '../src/entities/models/weapon-models.js';

const DT = 1 / 60, SUB = +(process.env.SUB || 8);
const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--'));
const trace = args.includes('--trace');

/** Ground shapes. */
const flat = (x, z, y, o) => { o[0] = 0; o[1] = 0; o[2] = 0; };
const slope = (k) => (x, z, y, o) => { o[0] = z * k; o[1] = 0; o[2] = k; };
const stairs = (rise, run) => (x, z, y, o) => { o[0] = z > 0.6 ? Math.floor((z - 0.6) / run + 1) * rise : 0; o[1] = 0; o[2] = 0; };

function torsoUp(B, r) {
  const S = B.S, k = (r * S.nb + Bd.TORSO) * 4, q = S.q;
  const x = q[k], y = q[k + 1], z = q[k + 2], w = q[k + 3];
  return 1 - 2 * (x * x + z * z); // world y of the body's y axis
}
function pelvisY(B, r) { return B.S.x[(r * B.S.nb + Bd.PELVIS) * 3 + 1]; }

/**
 * A scenario: setup(B), a command schedule cmd(B, t), duration, and pass checks on the metrics.
 */
export const SCEN = {
  stand: { T: 10, cmd() {} },
  march: { T: 10, cmd(B) { B.march = true; } },
  slow: { T: 10, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 1.2 : 0; }, want: 1.2 },
  walk: { T: 8, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2.0 : 0; } , want: 2.0 },
  run: { T: 8, cmd(B, t) { B.cmdV[1] = t > 0.5 ? Math.min(4.6, (t - 0.5) * 4) : 0; }, want: 4.6 },
  sprint: { T: 8, cmd(B, t) { B.cmdV[1] = t > 0.5 ? Math.min(7.2, (t - 0.5) * 5) : 0; B.sprint[0] = t > 0.5 ? 1 : 0; }, want: 7.2 },
  runSteady: { T: 6, cmd(B, t, st) { if (!st.i) { st.i = 1; B.snap(0, 0, 0, 0, 0, 0, 0, 4.6); B.vC[1] = 4.6; } B.cmdV[1] = 4.6; }, want: 4.6 },
  jog: { T: 6, cmd(B, t, st) { if (!st.i) { st.i = 1; B.snap(0, 0, 0, 0, 0, 0, 0, 3.0); B.vC[1] = 3.0; } B.cmdV[1] = 3.0; }, want: 3.0 },
  stop: { T: 12, cmd(B, t) { B.cmdV[1] = t > 0.5 && t < 4 ? 4.6 : 0; }, want: 0 },
  strafe: { T: 8, cmd(B, t) { B.cmdV[0] = t > 0.5 ? 2.5 : 0; }, want: 2.5 },
  back: { T: 8, cmd(B, t) { B.cmdV[1] = t > 0.5 ? -2.0 : 0; }, want: 2.0 },
  turn: { T: 8, cmd(B, t) { B.cmdYaw[0] = t > 1 ? Math.min(Math.PI, (t - 1) * 3) : 0; B.aimYaw[0] = B.cmdYaw[0]; } },
  circle: { T: 10, cmd(B, t) { const a = t * 0.8; B.cmdYaw[0] = a; B.aimYaw[0] = a; B.cmdV[0] = Math.sin(a) * 3; B.cmdV[1] = Math.cos(a) * 3; }, want: 3 },
  push: { T: 8, cmd(B, t, st) { if (!st.p && t > 2) { st.p = 1; B.S.impulse(0, Bd.TORSO, B.S.x[Bd.TORSO * 3], B.S.x[Bd.TORSO * 3 + 1], B.S.x[Bd.TORSO * 3 + 2], 140, 0, 0); } } },
  pushBack: { T: 8, cmd(B, t, st) { if (!st.p && t > 2) { st.p = 1; B.S.impulse(0, Bd.TORSO, B.S.x[Bd.TORSO * 3], B.S.x[Bd.TORSO * 3 + 1], B.S.x[Bd.TORSO * 3 + 2], 0, 0, -140); } } },
  crouch: { T: 6, cmd(B, t) { B.crouch[0] = t > 1 ? 1 : 0; B.cmdV[1] = t > 3 ? 1.5 : 0; } },
  aim: { T: 6, cmd(B, t) { B.aimPitch[0] = Math.sin(t * 1.5) * 0.6; B.aimYaw[0] = Math.sin(t) * 0.6; } },
  slope: { T: 8, ground: slope(0.25), cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2.5 : 0; }, want: 2.5 },
  downhill: { T: 8, ground: slope(-0.25), cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2.5 : 0; }, want: 2.5 },
  stairs: { T: 8, ground: stairs(0.17, 0.3), cmd(B, t) { B.cmdV[1] = t > 0.5 ? 1.6 : 0; }, want: 1.6 },
  knock: { T: 9, cmd(B, t, st) { if (!st.p && t > 1) { st.p = 1; B.S.impulse(0, Bd.TORSO, B.S.x[Bd.TORSO * 3], B.S.x[Bd.TORSO * 3 + 1] + 0.2, B.S.x[Bd.TORSO * 3 + 2], 0, 0, 420); } }, recover: true },
  knockSide: { T: 9, cmd(B, t, st) { if (!st.p && t > 1) { st.p = 1; B.S.impulse(0, Bd.TORSO, B.S.x[Bd.TORSO * 3], B.S.x[Bd.TORSO * 3 + 1] + 0.2, B.S.x[Bd.TORSO * 3 + 2], 380, 0, -150); } }, recover: true },
  // edge cases
  snapTurn: { T: 6, cmd(B, t) { const y = t > 1 ? Math.PI : 0; B.cmdYaw[0] = y; B.aimYaw[0] = y; } },
  // in-game sprinting: the AI's command steps straight to full speed, heading diagonal, the head and yaw wandering
  sprintDiag: { T: 8, cmd(B, t) { const y = -0.76; B.cmdYaw[0] = y; B.aimYaw[0] = y; const v = t > 0.5 ? 7.2 : 0; B.cmdV[0] = Math.sin(y) * v; B.cmdV[1] = Math.cos(y) * v; B.sprint[0] = t > 0.5 ? 1 : 0; }, want: 7.2 },
  sprintWander: { T: 10, cmd(B, t) { const h = 0.4 * Math.sin(t * 1.7) + 0.25 * Math.sin(t * 4.1); B.cmdYaw[0] = h; B.aimYaw[0] = h + 0.3 * Math.sin(t * 3); const v = t > 0.5 ? 7.2 : 0; B.cmdV[0] = Math.sin(h) * v; B.cmdV[1] = Math.cos(h) * v; B.sprint[0] = t > 0.5 ? 1 : 0; } },
  sprintCut: { T: 9, cmd(B, t) { const y = t > 4 ? 1.57 : 0; B.cmdYaw[0] = y; B.aimYaw[0] = y; const v = t > 0.5 ? 7.2 : 0; B.cmdV[0] = Math.sin(y) * v; B.cmdV[1] = Math.cos(y) * v; B.sprint[0] = t > 0.5 ? 1 : 0; } },
  sprintStop: { T: 9, cmd(B, t) { const v = t > 0.5 && t < 4 ? 7.2 : t > 6 && t < 7 ? 7.2 : 0; B.cmdV[1] = v; B.sprint[0] = v > 0 ? 1 : 0; } },
  // full speed without the sprint flag (the AI moving fast while not 'sprinting': weapon stays up)
  fastNoSprint: { T: 8, cmd(B, t) { const y = -0.76; B.cmdYaw[0] = y; B.aimYaw[0] = y; const v = t > 0.5 ? 7.2 : 0; B.cmdV[0] = Math.sin(y) * v; B.cmdV[1] = Math.cos(y) * v; }, want: 7.2 },
  // sprinting on headings all round the compass (angle wrap near ±π)
  sprintSouth: { T: 8, cmd(B, t) { const y = -2.38; B.cmdYaw[0] = y; B.aimYaw[0] = y; const v = t > 0.5 ? 7.2 : 0; B.cmdV[0] = Math.sin(y) * v; B.cmdV[1] = Math.cos(y) * v; B.sprint[0] = t > 0.5 ? 1 : 0; }, want: 7.2 },
  sprintPi: { T: 8, cmd(B, t) { const y = 3.1; B.cmdYaw[0] = y; B.aimYaw[0] = y; const v = t > 0.5 ? 7.2 : 0; B.cmdV[0] = Math.sin(y) * v; B.cmdV[1] = Math.cos(y) * v; B.sprint[0] = t > 0.5 ? 1 : 0; }, want: 7.2 },
  // long sprint at a speed from the environment (SPRINT_V, default 7.2), diagonal — for speed/robustness sweeps
  sprintV: { T: 10, cmd(B, t) { const y = -2.38, V = +(process.env.SPRINT_V || 7.2); B.cmdYaw[0] = y; B.aimYaw[0] = y; const v = t > 0.5 ? V : 0; B.cmdV[0] = Math.sin(y) * v; B.cmdV[1] = Math.cos(y) * v; B.sprint[0] = t > 0.5 && V > 5.4 ? 1 : 0; } },
  runTurn: { T: 8, cmd(B, t) { const y = t > 3 ? Math.PI * 0.5 : 0; B.cmdYaw[0] = y; B.aimYaw[0] = y; B.cmdV[0] = t > 0.5 ? Math.sin(y) * 4.6 : 0; B.cmdV[1] = t > 0.5 ? Math.cos(y) * 4.6 : 0; }, want: 4.6 },
  reverse: { T: 9, cmd(B, t) { B.cmdV[1] = t < 0.5 ? 0 : t < 4 ? 4.6 : -2; } },
  zigzag: { T: 9, cmd(B, t) { const a = Math.sign(Math.sin(t * 2.2)) * 0.8; B.cmdYaw[0] = a; B.aimYaw[0] = a; B.cmdV[0] = Math.sin(a) * 4; B.cmdV[1] = Math.cos(a) * 4; } },
  swapRun: { T: 8, cmd(B, t, st) { B.cmdV[1] = t > 0.5 ? 4.6 : 0; const w = Math.floor(t) % 3; if (w !== st.w) { st.w = w; B.setWeapon(0, w === 0 ? WEAPON_MODELS.ak47 : w === 1 ? null : Object.values(WEAPON_MODELS).find((m) => m.kind === 'launcher') || WEAPON_MODELS.ak47); } }, want: 4.6 },
  reloadRun: { T: 8, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 4.6 : 0; const p = (t % 2.5) / 2.5; B.reloadT[0] = t > 1 ? p : -1; }, want: 4.6 },
  aimSweep: { T: 8, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2 : 0; B.aimYaw[0] = Math.sin(t * 3) * 1.4; B.aimPitch[0] = Math.sin(t * 2.3) * 0.9; }, want: 2 },
  steep: { T: 8, ground: slope(0.5), cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2 : 0; } },
  steepDown: { T: 8, ground: slope(-0.5), cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2 : 0; } },
  ledge: { T: 7, ground: (x, z, y, o) => { o[0] = z > 2 ? -0.5 : 0; o[1] = 0; o[2] = 0; }, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2 : 0; } },
  curb: { T: 7, ground: (x, z, y, o) => { o[0] = z > 2 ? 0.3 : 0; o[1] = 0; o[2] = 0; }, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 2 : 0; } },
  wall: { T: 7, wall: (x, y, z, r, out) => { if (z + r > 3) { out[0] = 0; out[1] = 0; out[2] = 3 - r - z; return true; } return false; }, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 3 : 0; } },
  hitch: { T: 8, dtJitter: true, cmd(B, t) { B.cmdV[1] = t > 0.5 ? 4.6 : 0; } },
  crouchRun: { T: 8, cmd(B, t) { B.crouch[0] = 1; B.cmdV[1] = t > 1.5 ? 3 : 0; } },
  die: { T: 5, cmd(B, t) { if (t > 1) B.tone[0] = 0; }, dead: true },
  // wounded (slack, down, no get-up), then revived: he gets up by himself
  downed: { T: 9, cmd(B, t, st) { if (t > 1 && t < 4) { B.tone[0] = 0.35; if (!st.p) { st.p = 1; B.mode[0] = 2; B.modeT[0] = 0; } } else if (t >= 4) B.tone[0] = 1; if (t > 3.9 && t < 4 && B.mode[0] !== 2) st.bad = 1; }, recover: true },
  // shot while walking, by zone (as the near tier's hit(): impulse on the struck body + the wound); he must end on his feet
  shotLeg: { T: 10, cmd(B, t, st) { B.cmdV[1] = t > 0.5 ? 2 : 0; if (!st.p && t > 3) { st.p = 1; shoot(B, Bd.THIGH_L, 0, 0, 9); B.wound(0, 0, 0.85, 0.1); } }, endsUp: true },
  shotLegRun: { T: 10, cmd(B, t, st) { B.cmdV[1] = t > 0.5 ? 4.6 : 0; if (!st.p && t > 3) { st.p = 1; shoot(B, Bd.THIGH_R, 0, 0, 9); B.wound(0, 1, 0.85, 0.1); } }, endsUp: true, stumbles: true },
  shotChest: { T: 10, cmd(B, t, st) { B.cmdV[1] = t > 0.5 ? 2 : 0; if (!st.p && t > 3) { st.p = 1; shoot(B, Bd.TORSO, 0, 0, -9); B.wound(0, -1, 0, 0.6); B.bal[0] = Math.max(0, B.bal[0] - 0.53); } }, endsUp: true },
  shotHead: { T: 12, cmd(B, t, st) { B.cmdV[1] = t > 0.5 ? 2 : 0; if (!st.p && t > 3) { st.p = 1; shoot(B, Bd.HEAD, 0, 0, -9); B.wound(0, -1, 0, 0.95, 0.6); B.bal[0] = 0; } }, endsUp: true, downs: true },
  shotArm: { T: 8, cmd(B, t, st) { B.cmdV[1] = t > 0.5 ? 2 : 0; if (!st.p && t > 3) { st.p = 1; shoot(B, Bd.UARM_R, 9, 0, 0); B.wound(0, 3, 0.9, 0.05); } } },
};

function shoot(B, b, jx, jy, jz) { const S = B.S; S.impulse(0, b, S.x[b * 3], S.x[b * 3 + 1], S.x[b * 3 + 2], jx, jy, jz); B.bal[0] = Math.max(0, B.bal[0] - Math.hypot(jx, jy, jz) / 40); }

function run(name, sc) {
  const ground = sc.ground || flat;
  const B = new Biped(1, ground);
  if (sc.wall) B.wall_ = sc.wall;
  B.spawn(0, 0, 0, 0, 0, args.includes('--nogun') ? null : WEAPON_MODELS[process.env.WEAPON || 'ak47']);
  if (args.includes('--nostep')) B.noStep = true;
  for (const a of args) if (a.startsWith('--set=')) for (const kv of a.slice(6).split(',')) { const [k, v] = kv.split('='); B[k] = +v; }
  const st = {};
  let fell = -1, minUp = 1, minPel = 9, maxPel = 0, vSum = 0, vN = 0, t0 = performance.now(), nanAt = -1;
  const N = Math.round(sc.T / DT);
  for (let i = 0; i < N; i++) {
    const t = i * DT;
    sc.cmd(B, t, st);
    B.step(0, sc.dtJitter && i % 37 === 0 ? DT * 3 : DT, SUB);
    const up = torsoUp(B, 0), py = pelvisY(B, 0) - B.ground[0];
    if (!Number.isFinite(py) && nanAt < 0) { nanAt = t; break; }
    if (t > 0.3) { minUp = Math.min(minUp, up); minPel = Math.min(minPel, py); maxPel = Math.max(maxPel, py); }
    if (fell < 0 && (up < 0.5 || B.mode[0] !== Mode.LOCO)) fell = t;
    if (t > sc.T * 0.5) { vSum += Math.hypot(B.comV[0], B.comV[2]); vN++; }
    if (trace && i % (args.includes("--fine") ? 3 : 15) === 0) {
      console.log(`  t=${t.toFixed(2)} pel=${py.toFixed(3)} up=${up.toFixed(3)} com=(${B.com[0].toFixed(2)},${B.com[1].toFixed(2)},${B.com[2].toFixed(2)}) v=(${B.comV[0].toFixed(2)},${B.comV[2].toFixed(2)}) gait=${B.gait[0]} gt=${B.gt[0].toFixed(2)} feet=${B.feet[0]} L=(${fmtA(B,0)}) R=(${fmtA(B,1)}) tg=(${[...B.tgt.slice(0,6)].map(v=>v.toFixed(2)).join(",")})`);
    }
  }
  const ms = (performance.now() - t0) / N;
  const vAvg = vN ? vSum / vN : 0;
  let ok = st.bad ? false : sc.dead ? true : sc.endsUp ? nanAt < 0 && B.mode[0] === 0 && torsoUp(B, 0) > 0.85 && (!sc.downs || B.stats.falls > 0) && (!sc.stumbles || B.stats.falls > 0 || minPel < 0.65) : sc.recover ? nanAt < 0 && B.mode[0] === 0 && torsoUp(B, 0) > 0.85 && B.stats.getups > 0 : fell < 0 && nanAt < 0;
  if (sc.want !== undefined && ok) ok = Math.abs(vAvg - sc.want) < Math.max(0.35, sc.want * 0.15);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(9)} fell=${fell < 0 ? '-' : fell.toFixed(2)} nan=${nanAt < 0 ? '-' : nanAt.toFixed(2)} up≥${minUp.toFixed(2)} pel ${minPel.toFixed(2)}..${maxPel.toFixed(2)} v̄=${vAvg.toFixed(2)}${sc.want !== undefined ? '/' + sc.want : ''} steps=${B.stats.steps} falls=${B.stats.falls} up=${B.stats.getups} ${ms.toFixed(3)}ms/frame`);
  return ok;
}

if (import.meta.url === `file://${process.argv[1]}`) main();
function main() {
let pass = 0, n = 0;
for (const [name, sc] of Object.entries(SCEN)) {
  if (only && name !== only) continue;
  n++; if (run(name, sc)) pass++;
}
console.log(`${pass}/${n} passed`);
}
function fmtA(B, s) { const a = new Float64Array(3); B.ankle(0, s, a); return [...a].map((v) => v.toFixed(2)).join(','); }
