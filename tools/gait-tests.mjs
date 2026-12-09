// Procedural gait checks: planted feet do not slide, legs never over-stretch,
// the pelvis stays at a human height, turning in place steps the feet.
import { GSCEN, measure } from './gait-lab.mjs';
import { Crowd } from '../src/systems/crowd.js';

let fail = 0;
const ok = (c, msg) => { if (!c) { fail++; console.log('FAIL ' + msg); } };
for (const name of Object.keys(GSCEN)) {
  const m = measure(name);
  ok(m.skate < 0.01, `${name}: planted foot slides ${(m.skate * 1000).toFixed(1)} mm`);
  ok(m.stretch <= 0.79 + 1e-3, `${name}: leg stretched to ${m.stretch.toFixed(3)} m`);
  if (name !== 'stairs') ok(m.below === 0, `${name}: foot below ground in ${m.below} frames`);
  if (name !== 'crouchWalk' && name !== 'stairs') ok(m.minHip > 0.6 && m.maxHip < 0.9, `${name}: pelvis ${m.minHip.toFixed(2)}..${m.maxHip.toFixed(2)}`);
  if (name !== 'stand' && name !== 'turnInPlace') ok(m.steps > 5, `${name}: only ${m.steps} steps`);
}
ok(measure('turnInPlace').idle >= 1, 'turnInPlace: no idle step');
ok(measure('stand').idle === 0 && measure('stand').steps === 0, 'stand: feet shuffle while standing still');
// Crowd separation: overlapping soldiers are pushed apart over a few frames; a casualty on the ground stays put.
{
  const mk = (x, z, extra = {}) => ({ alive: true, vehicle: null, transT: 0, grounded: true, parachute: false, rappel: false, stance: 0, downed: false, pos: { x, y: 0, z }, ...extra });
  const a = mk(0, 0), b = mk(0.1, 0.05), c = mk(5, 5, { downed: true }), d = mk(5.2, 5), e = mk(0, 0), f = mk(0, 0);
  const C = new Crowd(16), L = [a, b, c, d, e, f];
  e.pos.x = 20; f.pos.x = 20; // exactly coincident pair
  for (let i = 0; i < 30; i++) C.update(L);
  ok(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) > 0.58, 'crowd: two standing soldiers still overlap');
  ok(c.pos.x === 5 && c.pos.z === 5 && Math.hypot(d.pos.x - 5, d.pos.z - 5) > 0.8, 'crowd: casualty moved / man still on him');
  ok(Math.hypot(e.pos.x - f.pos.x, e.pos.z - f.pos.z) > 0.58, 'crowd: coincident pair not split');
}
if (fail) { console.log(`${fail} gait test(s) failed`); process.exit(1); }
console.log('all gait tests passed');
