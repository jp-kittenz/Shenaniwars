// MM1 model audit: parts that float. Every vehicle model's hull pieces (and its mounts' pieces, moved into the hull
// frame at their mount positions) are boxed; pieces whose boxes (grown by TOL) connect to nothing in the hull's main
// cluster are reported as floating. Wheels, rotors, glass and the landing gear are separate visuals and are skipped.
// Usage: node tools/floating-parts.mjs [key…]   (exit 1 when a model has a floating piece)
import { VEHICLE_DEFS } from '../src/entities/vehicle-defs.js';
import { MODELS } from '../src/entities/models/vehicle-models.js';
import { applyNamingRegistry } from '../src/data/naming-registry.ts';
import { weldFloaters, weldGeometry, boundsOf } from '../src/entities/models/kit.js';
const TOL = +(process.env.TOL || 0.08), MIN_VOL = +(process.env.MIN_VOL || 0.0004);
applyNamingRegistry(VEHICLE_DEFS, {});
const keys = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VEHICLE_DEFS);
const boxOf = (g, ox = 0, oy = 0, oz = 0) => {
  g.computeBoundingBox(); const b = g.boundingBox;
  return [b.min.x + ox, b.min.y + oy, b.min.z + oz, b.max.x + ox, b.max.y + oy, b.max.z + oz];
};
const touch = (a, b) => a[0] - TOL <= b[3] && b[0] - TOL <= a[3] && a[1] - TOL <= b[4] && b[1] - TOL <= a[4] && a[2] - TOL <= b[5] && b[2] - TOL <= a[5];
let bad = 0, total = 0, weldsTotal = 0;
for (const k of keys) {
  const def = VEHICLE_DEFS[k], build = MODELS[k] || (def.model && MODELS[def.model]) || MODELS[def.type];
  if (!build) { console.log(`${k}: no model`); bad++; continue; }
  const spec = build(def, 0x808080);
  // (with the brackets vehicle-visual.js adds; WELD=0 audits the raw models)
  const welds = process.env.WELD === '0' ? [] : weldFloaters(spec.hull, { ground: def.kind === 'ground' });
  weldsTotal += welds.length;
  spec.hull.push(...weldGeometry(welds));
  const boxes = [], tags = [];
  for (const g of spec.hull || []) { boxes.push(boxOf(g)); tags.push('hull'); }
  // (trailer pieces: shifted to the hitch, then hung at the hitch's place on the tractor — vehicle-visual.js)
  if (def.trailer) { const T = def.trailer; for (const g of spec.trailer || []) { boxes.push(boxOf(g, T.hl[0], -T.hitch[1] + T.hl[1] + (def.ride || 0), -T.hitch[2] + T.hl[2])); tags.push('trailer'); } }
  // Connectors that are not audited themselves: glazing, landing gear, and the wheels / tracks at their hubs.
  for (const g of spec.glass || []) { boxes.push(boxOf(g)); tags.push('glass'); }
  for (const g of spec.gear || []) { boxes.push(boxOf(g)); tags.push('gear'); }
  for (const w of def.wheels || []) {
    const r = def.wheelRadius || 0.4, y = (w.pos ? w.pos[1] : 0) + (def.ride || 0), x = w.pos ? w.pos[0] : w.x, z = w.pos ? w.pos[2] : w.z;
    boxes.push([x - 0.3, y - r - 0.2, z - r, x + 0.3, y + r, z + r]); tags.push('wheel');
  }
  (def.mounts || []).forEach((m, i) => {
    const P = spec.mounts && spec.mounts[i];
    if (!P || !m.pos) return;
    // (mount pieces live in the mount's frame: yaw at m.pos, pitch at m.pos + trunnion; spec y is above ground,
    // mount pos is body-local after normalisation: add the ride back)
    const r = def.ride || 0, base = [m.pos[0], m.pos[1] + r, m.pos[2]], tr = m.trunnion || [0, 0, 0];
    let Y = P.yaw, Pi = P.pitch;
    if (process.env.WELD !== '0' && m.parent === undefined && !m.trailer) {
      // (the brackets vehicle-visual.js adds to turret / gun pieces)
      const hullY = boxes.filter((_, k) => tags[k] === 'hull').map((b) => [b[0] - base[0], b[1] - base[1], b[2] - base[2], b[3] - base[0], b[4] - base[1], b[5] - base[2]]);
      const yw = P.yaw ? weldFloaters(P.yaw, { anchors: hullY }) : [];
      Y = P.yaw ? P.yaw.concat(weldGeometry(yw)) : null;
      const yawP = Y ? boundsOf(Y, -tr[0], -tr[1], -tr[2]) : [];
      const hullP = hullY.map((b) => [b[0] - tr[0], b[1] - tr[1], b[2] - tr[2], b[3] - tr[0], b[4] - tr[1], b[5] - tr[2]]);
      const pw = P.pitch ? weldFloaters(P.pitch, { anchors: yawP.concat(hullP) }) : [];
      Pi = P.pitch ? P.pitch.concat(weldGeometry(pw)) : null;
      weldsTotal += yw.length + pw.length;
    }
    for (const g of Y || []) { boxes.push(boxOf(g, base[0], base[1], base[2])); tags.push(`mount${i}.yaw`); }
    for (const g of Pi || []) { boxes.push(boxOf(g, base[0] + tr[0], base[1] + tr[1], base[2] + tr[2])); tags.push(`mount${i}.pitch`); }
  });
  // The ground is a connector too (sandbags, jacks and outriggers stand on it; aircraft gear rests on it).
  boxes.push([-1e3, -1e3, -1e3, 1e3, 0.02, 1e3]); tags.push('ground');
  const n = boxes.length, comp = new Int32Array(n).fill(-1);
  let nc = 0; const size = [];
  for (let i = 0; i < n; i++) {
    if (comp[i] >= 0) continue;
    const stack = [i]; comp[i] = nc; let s = 0;
    while (stack.length) { const a = stack.pop(); s++; for (let j = 0; j < n; j++) if (comp[j] < 0 && touch(boxes[a], boxes[j])) { comp[j] = nc; stack.push(j); } }
    size.push(s); nc++;
  }
  // The main cluster: the one holding the most pieces, merged with the ground's when the hull stands on it.
  const main = size.indexOf(Math.max(...size)), groundC = comp[n - 1];
  const floating = [];
  for (let i = 0; i < n; i++) {
    if (comp[i] === main || comp[i] === groundC || tags[i] === 'glass' || tags[i] === 'gear' || tags[i] === 'wheel' || tags[i] === 'ground') continue;
    const b = boxes[i], vol = (b[3] - b[0]) * (b[4] - b[1]) * (b[5] - b[2]);
    if (vol < MIN_VOL) continue;
    floating.push(`${tags[i]} [${b.map((x) => x.toFixed(2)).join(',')}]`);
  }
  total++;
  if (floating.length) { bad++; console.log(`${k} (${def.label}): ${floating.length} floating of ${n}\n   ${floating.slice(0, 6).join('\n   ')}`); }
}
console.log(`\n${total - bad} / ${total} models without floating parts (${weldsTotal} brackets added)`);
process.exit(bad ? 1 : 0);
