// Whole-body active ragdoll tests (npm test). Two kinds:
//  1) core: deterministic lab runs that must all pass (standing, gaits, crouch, knockdown and get-up, wounded and
//     revived, death);
//  2) robustness: every lab scenario × rifle / launcher / empty hands × seeds (yaw jitter, light random shoves),
//     whose pass rate must stay above a floor. Single runs of a balancing body are chaotic (a tiny change can flip
//     one), so the floor, not any one run, is the regression signal.
import { Biped, Bd, Mode } from '../src/physics/biped.ts';
import { WEAPON_MODELS } from '../src/entities/models/weapon-models.js';
import { SCEN } from './ragdoll-lab.mjs';

const SUB = 6, DT = 1 / 60, FLOOR = 0.93;
const flat = (x, z, y, o) => { o[0] = 0; o[1] = 0; o[2] = 0; };
const upOf = (B) => { const q = B.S.q, k = Bd.TORSO * 4; return 1 - 2 * (q[k] * q[k] + q[k + 2] * q[k + 2]); };
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

function run(name, weapon, seed, push) {
  const sc = SCEN[name];
  let rnd = 1234567 + seed * 7919 + name.length * 131 + (weapon || 'none').length * 17;
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  const B = new Biped(1, sc.ground || flat);
  if (sc.wall) B.wall_ = sc.wall;
  B.spawn(0, 0, 0, 0, seed < 0 ? 0 : (rand() - 0.5) * 0.2, weapon ? WEAPON_MODELS[weapon] : null);
  const st = {};
  let fell = -1, minPel = 9;
  for (let i = 0; i < sc.T * 60; i++) {
    const t = i * DT;
    sc.cmd(B, t, st);
    if (push && i % 90 === 45) { const k = Bd.TORSO * 3; B.S.impulse(0, Bd.TORSO, B.S.x[k], B.S.x[k + 1], B.S.x[k + 2], (rand() - 0.5) * push, 0, (rand() - 0.5) * push); }
    B.step(0, sc.dtJitter && i % 37 === 0 ? 3 * DT : DT, SUB);
    if (!Number.isFinite(B.com[1])) return { ok: false, why: 'NaN' };
    if (t > 0.3) minPel = Math.min(minPel, B.S.x[1] - B.ground[0]);
    if (fell < 0 && !sc.dead && !sc.recover && !sc.endsUp && (upOf(B) < 0.5 || B.mode[0] !== Mode.LOCO || B.S.x[1] - B.ground[0] < 0.25)) fell = t;
  }
  if (st.bad) return { ok: false, why: 'state' };
  if (sc.dead) return { ok: B.S.x[1] - B.ground[0] < 0.5, why: 'corpse did not fall' };
  if (sc.endsUp) {
    const down = B.stats.falls > 0, stumble = down || minPel < 0.65;
    return { ok: B.mode[0] === Mode.LOCO && upOf(B) > 0.85 && (!sc.downs || down) && (!sc.stumbles || stumble), why: sc.downs && !down ? 'the hit did not drop him' : sc.stumbles && !stumble ? 'the hit did not even stagger him' : 'did not end on his feet' };
  }
  if (sc.recover) return { ok: B.mode[0] === Mode.LOCO && upOf(B) > 0.85 && B.stats.getups > 0, why: 'did not get up' };
  return { ok: fell < 0, why: `fell at ${fell.toFixed(2)} s` };
}

// 1) core
for (const name of ['stand', 'walk', 'run', 'sprint', 'stop', 'strafe', 'turn', 'crouch', 'aim', 'slope', 'stairs', 'knock', 'downed', 'die']) {
  const r = run(name, 'ak47', -1, 0);
  check(r.ok, `core ${name}${r.ok ? '' : ': ' + r.why}`);
}
// zone hit reactions: a (helmeted) head hit drops him; a leg hit at a run drops him or makes him stumble hard; leg,
// chest and arm hits at a walk stagger him; he ends on his feet every time
for (const name of ['shotLeg', 'shotLegRun', 'shotChest', 'shotHead', 'shotArm']) {
  const r = run(name, 'ak47', -1, 0);
  check(r.ok, `hit ${name}${r.ok ? '' : ': ' + r.why}`);
}
// 2) robustness floor
let pass = 0, n = 0;
const worst = [];
for (const [name, sc] of Object.entries(SCEN)) {
  if (sc.dead || sc.recover || sc.endsUp) continue;
  for (const w of ['ak47', 'rpg7', null]) for (let seed = 0; seed < 2; seed++) {
    const r = run(name, w, seed, 10);
    n++; if (r.ok) pass++; else worst.push(`${name}/${w || 'none'}#${seed}`);
  }
}
check(pass / n >= FLOOR, `robustness ${pass}/${n} (${(100 * pass / n).toFixed(1)} %, floor ${FLOOR * 100} %)${worst.length ? ' — fell: ' + worst.join(' ') : ''}`);
if (failed) { console.log(`${failed} biped test(s) failed`); process.exit(1); }
console.log('biped tests passed');
