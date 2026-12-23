// The FPV autopilot's strike, flown on its real physics against targets that stand, drive and turn: how near its path passes.
// Usage: node tools/drone-strike-test.mjs
import { DroneFlight } from '../src/systems/drone-flight.ts';

let bad = 0;
const check = (name, ok, more = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${more}`); if (!ok) bad++; };
/** Distance from (x, y, z) to a tank's hull standing at the origin on course `yaw` (3.4 x 1.1 x 1.8 m half extents). */
const hull = (x, y, z, yaw) => { const c = Math.cos(yaw), s = Math.sin(yaw), a = Math.abs(x * s + z * c) - 3.4, b = Math.abs(x * c - z * s) - 1.8, h = Math.abs(y) - 1.1; return Math.hypot(Math.max(0, a), Math.max(0, b), Math.max(0, h)); };
/** Flies one strike from `far` m away; the target starts at the origin on course `yaw` at `sp` m/s, turning at `turn` rad/s. */
function fly(far, yaw, sp, turn, ty) {
  const f = new DroneFlight('suicide'); f.place(-far, 1.5, 0, Math.PI / 2); f.throttle = f.hoverThrottle;
  let x = 0, z = 0, best = 1e9, drop = 0, over = 0, box = 1e9;
  for (let t = 0; t < 90; t += 0.05) {
    const vx = Math.sin(yaw) * sp, vz = Math.cos(yaw) * sp;
    f.strike(x, ty, z, vx, vz, 22, 25);
    const ax = f.p[0] - x, ay = f.p[1] - ty, az = f.p[2] - z;
    f.step(0.05); yaw += turn * 0.05; x += vx * 0.05; z += vz * 0.05;
    const bx = f.p[0] - x, by = f.p[1] - ty, bz = f.p[2] - z, dx = bx - ax, dy = by - ay, dz = bz - az;
    const k = Math.max(0, Math.min(1, -(ax * dx + ay * dy + az * dz) / (dx * dx + dy * dy + dz * dz || 1)));
    for (let j = 0; j <= 4; j++) box = Math.min(box, hull(ax + dx * j / 4, ay + dy * j / 4, az + dz * j / 4, yaw));
    const d = Math.hypot(ax + dx * k, ay + dy * k, az + dz * k);
    if (d < best) { best = d; drop = -f.v[1] / Math.hypot(f.v[0], f.v[1], f.v[2]); }
    if (d > best + 1.5 && best < 8) break;                      // (the first pass counts)
    if (f.p[1] < 0.1) { over = Math.hypot(bx, bz); break; }
  }
  return { best, drop, over, box };
}
const set = (name, sp, turn, ty, max, tank = 1) => {
  const R = []; for (const far of [70, 100, 150, 240, 380]) for (let k = 0; k < 8; k++) R.push(fly(far, k * Math.PI / 4, sp, turn, ty));
  if (tank) { const hit = R.filter((r) => r.box < 0.25).length; console.log(`      ${name}: ${hit} of ${R.length} strike the hull on the first pass`); if (hit < R.length * max) bad++; max = 1e9; }
  const m = R.map((r) => r.best).sort((a, b) => a - b), drop = R.map((r) => r.drop).sort((a, b) => a - b);
  check(name, m[m.length - 1] < max, `passes at ${m[m.length >> 1].toFixed(2)} m (median), ${m[m.length - 1].toFixed(2)} m at worst, of ${m.length}; comes in ${(Math.asin(drop[drop.length >> 1]) * 57.3).toFixed(0)} degrees down`);
};
set('a man standing', 0, 0, 0.9, 0.8, 0);
set('a man running, 5 m/s', 5, 0, 0.9, 2, 0);
// (tanks: the share that must strike the hull on the first pass; a drone that misses comes round again)
set('a parked tank', 0, 0, 1.6, 1);
set('a tank at 10 m/s', 10, 0, 1.6, 0.9);
set('a tank at 15 m/s', 15, 0, 1.6, 0.75);
set('a tank at 10 m/s in a turn', 10, 0.25, 1.6, 0.8);
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
