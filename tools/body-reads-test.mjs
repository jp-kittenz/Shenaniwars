// What a body remembers of itself (src/systems/body-reads.js) against what the engine says, over random pushes, moves, steps
// and rays; and two worlds, one with the change and one without, side by side. Usage: node tools/body-reads-test.mjs
import RAPIER from '@dimforge/rapier3d-compat';
import { quickBodies, stateOf, stepped } from '../src/systems/body-reads.js';
let failed = 0; const check = (n, ok, i = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${i ? `  (${i})` : ''}`); };
await RAPIER.init();
let seed = 5; const rnd = (a = 1) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff * 2 - 1) * a; }, vec = (a) => ({ x: rnd(a), y: rnd(a), z: rnd(a) });
const READS = [['translation', 'rbTranslation', 3], ['rotation', 'rbRotation', 4], ['linvel', 'rbLinvel', 3], ['angvel', 'rbAngvel', 3]], K = ['x', 'y', 'z', 'w'], buf = new Float32Array(16);
/** The same story told to a new world. */
const story = (look) => {
  seed = 5; const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 }), B = [], out = []; let bad = 0, reads = 0;
  w.createCollider(RAPIER.ColliderDesc.cuboid(60, 1, 60));
  for (let i = 0; i < 40; i++) { const b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(rnd(20), 3 + i * 0.7, rnd(20))); w.createCollider(RAPIER.ColliderDesc.cuboid(0.6, 0.4, 1), b); B.push(b); }
  for (let s = 0; s < 600; s++) {
    for (const b of B) {
      const r = s > 400 && b !== B[0] ? 0 : rnd(); if (r > 0.4) b.applyImpulse(vec(3), true); if (r > 0.6) b.applyTorqueImpulse(vec(1), true); if (r > 0.8) b.applyImpulseAtPoint(vec(2), vec(5), true);
      if (r < -0.97) b.setTranslation({ x: rnd(20), y: 5, z: rnd(20) }, true); if (r < -0.95) b.setLinvel(vec(4), true); if (r < -0.93) b.setAngvel(vec(2), true); if (r < -0.99) b.sleep();
      if (r < -0.98) b.setRotation({ x: 0, y: Math.sin(r), z: 0, w: Math.cos(r) }, true);
      for (let k = 0; k < 2; k++) for (const [f, raw, n] of READS) { const v = b[f](k ? {} : undefined); reads++; b.rawSet[raw](b.handle, buf); for (let i = 0; i < n; i++) if (!Object.is(v[K[i]], buf[i])) bad++; }
      reads++; if (b.isSleeping() !== b.rawSet.rbIsSleeping(b.handle)) bad++;
      if (look) { const S = stateOf(b); READS.forEach(([, raw, n], k) => { b.rawSet[raw](b.handle, buf); for (let i = 0; i < n; i++) if (!Object.is(S[[0, 3, 7, 10][k] + i], buf[i])) bad++; }); }
    }
    const h = w.castRayAndGetNormal(new RAPIER.Ray({ x: rnd(20), y: 12, z: rnd(20) }, { x: 0, y: -1, z: 0 }), 40, true); out.push(h ? h.timeOfImpact : -1);
    // (most of them left to fall asleep in the last third; now and then one of them goes, and may wake what lies on it)
    if (s % 100 === 99) { w.removeRigidBody(B.pop()); for (const b of B) { reads++; if (b.isSleeping() !== b.rawSet.rbIsSleeping(b.handle)) bad++; } }
    w.step(); if (look) stepped();
  }
  for (const b of B) { const t = b.translation(), v = b.linvel(); out.push(t.x, t.y, t.z, v.x, v.y, v.z); }
  const slept = B.filter((b) => b.isSleeping()).length; w.free(); return { out, bad, reads, slept };
};
const plain = story(false); quickBodies(RAPIER); const quick = story(true);
check('what a body says of itself is what the engine holds', quick.bad === 0 && quick.slept > 5, `${quick.reads} reads, ${quick.bad} off, ${quick.slept} asleep at the end`);
check('the same world to the last bit', plain.out.length === quick.out.length && plain.out.every((x, i) => Object.is(x, quick.out[i])), `${plain.out.length} numbers`);
{ const a = RAPIER.VectorOps.intoRaw({ x: 1, y: 2, z: 3 }), b = RAPIER.VectorOps.intoRaw({ x: 4, y: 5, z: 6 }); check('two vectors in use are two', a !== b && a.x === 1 && b.x === 4); a.free(); a.free(); const c = RAPIER.VectorOps.intoRaw({ x: 7, y: 8, z: 9 }), d = RAPIER.VectorOps.intoRaw({ x: 1, y: 1, z: 1 }); check('one freed twice is not given out twice', c !== d && c.x === 7 && b.y === 5); }
console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0);
