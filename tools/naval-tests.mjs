// Naval audit: every warship model builds; every door has a floor on both sides and no wall in its way; eight
// classified folders per ship, each on a walkable floor; ship's companies of the right size; every weapon mount maps
// to a real weapon; hull contact between ships. Usage: node tools/naval-tests.mjs   (exit 1 on any failure)
import { SHIP_DEFS, ncuList } from '../src/naval/ship-defs.js';
import { buildShipModel } from '../src/naval/ship-model.js';
import { hullFootprint, separatePair, resolveShipContacts } from '../src/naval/hull-contact.js';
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
// Hull contact (hull-contact.js): overlapping hulls are pushed apart, a ship lying still at her moorings is not
// moved, and a craft backing out of her mother's well deck is let through.
{
  const models = new Map();
  const ship = (key, x, z, yaw, o = {}) => {
    const def = SHIP_DEFS[key];
    const model = models.get(key) || buildShipModel(def); models.set(key, model);
    const radius = Math.hypot(def.L / 2, def.flightDeck ? Math.max(def.flightDeck.port, def.flightDeck.stbd) : def.B) + 4;
    return { def, model, radius, pos: { x, z }, yaw, heave: 0, speed: 0, yawRate: 0, vel: { x: 0, z: 0 }, sunk: false, stowedIn: null, launchHost: null, ...o };
  };
  const fp = hullFootprint(buildShipModel(SHIP_DEFS.p_carrier), SHIP_DEFS.p_carrier);
  let maxX = 0; for (let i = 0; i < fp.length; i += 2) maxX = Math.max(maxX, Math.abs(fp[i]));
  check('hull contact: carrier outline takes in the flight deck overhang', maxX >= SHIP_DEFS.p_carrier.flightDeck.port - 0.5, `half-width ${maxX.toFixed(1)}`);
  // two frigates side by side, 10 m apart centre to centre (they overlap), one under way
  const a = ship('p_frigate', 0, 0, 0, { speed: 6, vel: { x: 0, z: 6 } }), b = ship('t_frigate', 10, 0, 0, { speed: 3, vel: { x: 0, z: 3 } });
  for (let i = 0; i < 600; i++) resolveShipContacts([a, b], 1 / 60);
  const gap = b.pos.x - a.pos.x;
  check('hull contact: overlapping frigates pushed apart abeam', gap > (SHIP_DEFS.p_frigate.B + SHIP_DEFS.t_frigate.B) / 2 - 0.5 && !separatePair(a, b, 1 / 60), `gap ${gap.toFixed(1)} m`);
  // a corvette running into a moored destroyer: the destroyer stays where she is
  const moored = ship('p_destroyer', 0, 0, 0, { moored: true, atBerth: true });
  const ram = ship('t_corvette', 12, 0, Math.PI / 2, { speed: -4, vel: { x: -4, z: 0 } });
  for (let i = 0; i < 600; i++) resolveShipContacts([moored, ram], 1 / 60);
  check('hull contact: a moored ship is not moved', moored.pos.x === 0 && moored.pos.z === 0 && ram.pos.x > 12, `corvette x ${ram.pos.x.toFixed(1)}`);
  // a landing craft inside her amphib's well deck: no contact with the mother until she is clear
  const host = ship('p_amphib', 0, 0, 0, { speed: 1, vel: { x: 0, z: 1 } });
  const lc = ship('p_lcraft1', 0, -60, 0, { speed: -2, vel: { x: 0, z: -2 }, launchHost: host });
  resolveShipContacts([host, lc], 1 / 60);
  check('hull contact: a launching craft passes through her mother', lc.pos.x === 0 && lc.pos.z === -60 && lc.launchHost === host);
  lc.pos.z = -200; resolveShipContacts([host, lc], 1 / 60);
  check('hull contact: the craft is her own once clear astern', lc.launchHost === null);
}
console.log(fails ? `${fails} naval checks failed` : 'all naval checks passed');
process.exit(fails ? 1 : 0);
