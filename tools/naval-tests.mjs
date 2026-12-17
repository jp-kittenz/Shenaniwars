// Naval audit: every warship model builds; every door has a floor on both sides and no wall in its way; eight
// classified folders per ship, each on a walkable floor; ship's companies of the right size; every weapon mount maps
// to a real weapon. Usage: node tools/naval-tests.mjs   (exit 1 on any failure)
import { SHIP_DEFS, ncuList } from '../src/naval/ship-defs.js';
import { buildShipModel } from '../src/naval/ship-model.js';
import { floatingParts } from './ship-float.mjs';
import { WEAPONS } from '../src/entities/weapons.js';
const walkY = (w, x, z) => (x < w.x0 - 1e-3 || x > w.x1 + 1e-3 || z < w.z0 - 1e-3 || z > w.z1 + 1e-3) ? -Infinity : w.ax ? w.y0 + (w.y1 - w.y0) * ((x - w.x0) / (w.x1 - w.x0 || 1)) : w.y0 + (w.y1 - w.y0) * ((z - w.z0) / (w.z1 - w.z0 || 1));
const segD = (w, x, z) => { const dx = w.bx - w.ax, dz = w.bz - w.az, l2 = dx * dx + dz * dz || 1e-6; let t = ((x - w.ax) * dx + (z - w.az) * dz) / l2; t = Math.max(0, Math.min(1, t)); return Math.hypot(w.ax + dx * t - x, w.az + dz * t - z) - w.t; };
const WPN = { gun127: 'navgun127', gun130: 'navgun127', gun130x2: 'navgun130x2', gun100: 'navgun100', gun76: 'navgun76', gun57: 'navgun57', ciws: 'navciws', ram: 'navpdm', sam: 'navsam', vls: 'navsam', ashm: 'navashm', lacm: 'navlacm', hmg: 'navhmg' };
let fails = 0;
const check = (name, ok, info = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' ' + info : ''}`); };
for (const k of Object.keys(SHIP_DEFS)) {
  const def = SHIP_DEFS[k];
  if (!def.ncu) continue;
  const m = buildShipModel(def), L = m.layout;
  if (def.small) {
    // respawnable craft: no interior; seats for her troops, a helm, the landing craft's bow ramp and well
    const fl = floatingParts(m);
    check(`${k}: craft builds, no floating parts`, !fl.length, fl.slice(0, 3).join(' | '));
    check(`${k}: ${def.seats} troop places`, L.seats && L.seats.length >= Math.min(def.seats, 8), `n=${L.seats ? L.seats.length : 0}`);
    check(`${k}: helm and hoist point`, !!(L.craft && L.craft.helm && L.craft.hoist));
    const missing = def.mounts.filter((mt) => !WPN[mt.type] || !WEAPONS[WPN[mt.type]]).map((mt) => mt.type);
    check(`${k}: ${def.mounts.length} weapon mounts armed`, def.mounts.length > 0 && !missing.length, missing.join(','));
    if (def.cls === 'lcraft') check(`${k}: bow ramp and vehicle well`, !!(L.gate && L.gate.dir === 1 && L.well && L.craft.lane));
    if (def.cls === 'patrolboat') check(`${k}: RHIB tenders`, L.boats.length === def.davits, `n=${L.boats.length}`);
    check(`${k}: crew`, ncuList(def).length >= 1 && ncuList(def).length <= 8, `ncu=${ncuList(def).length}`);
    continue;
  }
  const bad = [];
  L.doors.forEach((d, i) => {
    const nx = -d.uz, nz = d.ux;
    for (const s of [1, -1]) {
      const x = d.x + nx * s * 0.6, z = d.z + nz * s * 0.6;
      let fy = -Infinity; for (const w of L.walk) { const y = walkY(w, x, z); if (y <= d.y + 0.65 && y > fy) fy = y; }
      const blocker = L.walls.find((w) => !w.hull && w.y1 > d.y + 0.45 && w.y0 < d.y + 1.7 && segD(w, x, z) < 0.3);
      if (Math.abs(fy - d.y) >= 0.7 || blocker) bad.push(`${i}${s > 0 ? '+' : '-'}`);
    }
  });
  check(`${k}: ${L.doors.length} doors, floor both sides, none walled`, L.doors.length > 10 && !bad.length, bad.slice(0, 6).join(' '));
  const docBad = L.docs.filter((d) => { let fy = -Infinity; for (const w of L.walk) { const y = walkY(w, d.x, d.z); if (y <= d.y + 1.3 && y > fy) fy = y; } return d.y - fy > 1.3 || d.y < fy - 0.05; });
  check(`${k}: 8 classified folders on walkable floors`, L.docs.length === 8 && !docBad.length, `n=${L.docs.length} bad=${docBad.length}`);
  const fl = floatingParts(m);
  check(`${k}: no floating parts (hull, superstructure, interior)`, !fl.length, fl.slice(0, 3).join(' | '));
  const big = def.cls === 'carrier' || def.cls === 'amphib';
  check(`${k}: ${big ? 30 : 20} NCUs and 100 crewmen`, ncuList(def).length === (big ? 30 : 20) && def.crewmen === 100, `ncu=${ncuList(def).length} crewmen=${def.crewmen}`);
  const missing = def.mounts.filter((mt) => !WPN[mt.type] || !WEAPONS[WPN[mt.type]]).map((mt) => mt.type);
  check(`${k}: ${def.mounts.length} weapon mounts armed`, def.mounts.length > 0 && !missing.length, missing.join(','));
  check(`${k}: lifeboats`, L.boats.length >= 2, `n=${L.boats.length}`);
}
console.log(fails ? `${fails} naval checks failed` : 'all naval checks passed');
process.exit(fails ? 1 : 0);
