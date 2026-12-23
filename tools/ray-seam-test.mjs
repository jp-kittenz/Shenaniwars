// Terrain rays: a ray may not slip through the ground where two cells of the physics heightfield meet.
// Usage: node tools/ray-seam-test.mjs [raysPerKind=200000]
import { generateMap } from '../src/world/map-generator.js';
import { PhysicsSystem, MASK_LOS, MASK_SHOT } from '../src/systems/physics.js';
const N = +(process.argv[2] || 200000);
const map = generateMap(), T = map.terrain, P = await PhysicsSystem.create(map);
let st = 12345; const rnd = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let bad = 0; const check = (n, ok, i) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${i}`); if (!ok) bad++; };
const half = T.half - 40, where = [];
const spot = (grid) => { let x = (rnd() * 2 - 1) * half, z = (rnd() * 2 - 1) * half; if (grid & 1) x = Math.round(x / 2) * 2; if (grid & 2) z = Math.round(z / 2) * 2; return [x, z]; };
for (const [name, grid] of [['anywhere', 0], ['on a grid line (x)', 1], ['on a grid line (z)', 2], ['on a grid point', 3]]) {
  let miss = 0, off = 0;
  for (let i = 0; i < N; i++) {
    const [x, z] = spot(grid), r = P.castRay(x, 300, z, 0, -1, 0, 600, i & 1 ? MASK_LOS : MASK_SHOT);
    if (!r.hit) { miss++; if (where.length < 6) where.push([x, z]); } else if (r.target && r.target.kind === 'terrain' && Math.abs(300 - r.toi - P.groundAt(x, z)) > 0.02) off++;
  }
  check(`straight down, ${name}`, miss === 0 && off === 0, `${miss} missed, ${off} off by more than 2 cm, of ${N}`);
}
// Slanting, as rounds and sight lines go: from 2-60 m up to a point 3 m under the ground 20-400 m away.
let miss = 0; for (let i = 0; i < N; i++) {
  const [x, z] = spot(0), a = rnd() * 6.283, d = 20 + rnd() * 380, bx = x + Math.cos(a) * d, bz = z + Math.sin(a) * d;
  if (Math.abs(bx) > half || Math.abs(bz) > half) continue;
  const ay = P.groundAt(x, z) + 2 + rnd() * 58, by = P.groundAt(bx, bz) - 3, L = Math.hypot(bx - x, by - ay, bz - z);
  if (!P.castRay(x, ay, z, (bx - x) / L, (by - ay) / L, (bz - z) / L, L, MASK_SHOT).hit) miss++;
}
check('slanting, into the ground', miss === 0, `${miss} missed of ${N}`);
const t0 = performance.now(); for (let i = 0; i < 20000; i++) { const [x, z] = spot(0); P.castRay(x, 60, z, 0.8, -0.05, 0.59, 200, MASK_SHOT); } console.log(`20,000 rays of 200 m: ${(performance.now() - t0).toFixed(0)} ms`);
if (where.length) console.log('missed at', JSON.stringify(where));
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
