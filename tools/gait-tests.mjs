// Procedural gait checks: planted feet do not slide, legs never over-stretch,
// the pelvis stays at a human height, turning in place steps the feet.
import { GSCEN, measure } from './gait-lab.mjs';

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
if (fail) { console.log(`${fail} gait test(s) failed`); process.exit(1); }
console.log('all gait tests passed');
