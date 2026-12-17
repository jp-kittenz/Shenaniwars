import { BASE, BASES, baseToWorld } from '../world/layout.js';
import { wellRoof } from './ship-model.js';

/**
 * Naval harbour of each base (PT4, base frame: u inland, v along the coast): three long concrete piers running out to
 * sea from the quay, every warship of the side berthed alongside one of them, bow to sea, with a gangway from the
 * pier down (or up) to her deck. The ships leave and come back to these berths (ships.js berthing).
 *
 *   pier A (v −150): carrier on its +v side, amphibious ship on its −v side (her stern gate on the quay)
 *   pier B (v −20):  cruiser on its −v side, destroyer on its +v side
 *   pier C (v 100):  frigate on its −v side, corvette on its +v side
 *
 * Every berth has a turning point out beyond the pier heads on its own line: a ship coming home stops there, tugs
 * swing her round, and she goes astern up the line into her berth (so she lies bow to sea, ready to sail).
 */
export const PIER = { w: 16, len: 352, fender: 2.4 };
export const PIERS = [{ v: -150 }, { v: -20 }, { v: 100 }];
/** class → [pier, side (+1 = +v), place along the pier (0 nearest the quay)] */
const BERTH_OF = { carrier: [0, 1, 0], amphib: [0, -1, 0], cruiser: [1, -1, 0], destroyer: [1, 1, 0], frigate: [2, -1, 0], corvette: [2, 1, 0] };
/** respawnable craft alongside the piers: outboard of the escorts (pier C: missile boats, pier B: patrol boats) */
const CRAFT_BERTH = { missileboat: [[2, -1, 1], [2, 1, 1]], patrolboat: [[1, -1, 1], [1, 1, 1]] };
const berthKey = (def) => (def.small ? (CRAFT_BERTH[def.cls] || [])[def.inst || 0] : BERTH_OF[def.cls]) || null;
/** gap between the quay edge and the stern of the first ship, and between ships end to end */
const QUAY_GAP = 10, END_GAP = 14;
/**
 * A dock ship's stern stands off the quay edge by her lowered gate's run, less half a metre: the gate's toe rests on
 * the quay top (4.5 m) once she has deballasted (3 m), the leaf clear of the quay wall below it.
 */
function dockGap(def) {
  const wd = def.wellDeck, roof = wellRoof(def);
  const len = Math.min(roof, wd.y + 11) - wd.y, dh = Math.min(len * 0.9, 4.5 - (wd.y + 3));
  return Math.sqrt(len * len - dh * dh) - 0.5;
}

export function baseOf(team) { return BASES.find((q) => q.team === team) || BASES[team]; }

/** Seaward heading (world yaw) of a base's piers. */
export function seaYaw(b) { return Math.atan2(-b.inland, 0); }

/**
 * Berth of a ship of `def` among her side's `defs` (all the ships of the side, for the order along a pier).
 * @returns {{x:number, z:number, yaw:number, side:number, pier:number, u:number, v:number, pierV:number, base:object}|null}
 */
export function berthFor(def, defs) {
  const k = berthKey(def);
  if (!k) return null;
  const b = baseOf(def.team), [pi, side, place] = k;
  // the ships berthed before her on the same side of the same pier (nearer the quay)
  // (a dock ship lies close in to the quay: her stern gate comes down onto it as a ramp)
  let u = BASE.coast - (def.wellDeck && place === 0 ? dockGap(def) : QUAY_GAP);
  for (const o of defs) {
    const ko = berthKey(o);
    if (ko && ko[0] === pi && ko[1] === side && ko[2] < place) u -= o.L + END_GAP;
  }
  const uc = u - def.L / 2;
  const half = def.B / 2;
  const v = PIERS[pi].v + side * (PIER.w / 2 + PIER.fender + half);
  const p = baseToWorld(b, uc, v);
  // the turning point: clear of the pier heads by half her length and a margin
  const ua = BASE.coast - PIER.len - def.L / 2 - 45, a = baseToWorld(b, ua, v);
  // the seaward unit vector of the berth line, and the across-line unit vector (+v)
  const sd = baseToWorld(b, -1, 0), ac = baseToWorld(b, 0, 1);
  return {
    x: p.x, z: p.z, yaw: seaYaw(b), side, pier: pi, u: uc, v, pierV: PIERS[pi].v, base: b, ax: a.x, az: a.z,
    sx: sd.x - b.x, sz: sd.z - b.z, lx: ac.x - b.x, lz: ac.z - b.z, reach: uc - ua,
  };
}

/** World point of a pier at base-frame offset (along: metres seaward of the quay, across: + toward +v). */
export function pierPoint(b, pi, along, across) { return baseToWorld(b, BASE.coast - along, PIERS[pi].v + across); }

/**
 * Berth of a slip craft (landing craft, RHIB): in one of the harbour slips, bow in to the concrete launch ramp — the
 * landing craft on the slip's centre line with her ramp's toe on the ramp at the water's edge (vehicles drive down
 * the slip and up into her well), the RHIBs either side of her, their bows nosed up to the water's edge. The
 * turning point is out on the slip's line in open water (`seaRoom(x, z)` says where there is enough).
 * @param {any} def @param {any} T terrain @param {(x:number,z:number)=>boolean} seaRoom
 */
export function slipBerth(def, T, seaRoom) {
  const b = baseOf(def.team), lc = def.cls === 'lcraft', i = def.inst || 0;
  const sl = BASE.slips[lc ? i % BASE.slips.length : (i >> 1) % BASE.slips.length];
  const v = sl.v + (lc ? 0 : (i % 2 ? 1 : -1) * (sl.hw - def.B / 2 - 1.4));
  // the water's edge on the ramp (the ground coming up through 0.3 m)
  let uEdge = BASE.slipInland - 9;
  for (let u = BASE.slipInland; u > BASE.coast - 30; u -= 0.25) { const p = baseToWorld(b, u, v); if (T.baseHeight(p.x, p.z) < 0.3) { uEdge = u; break; } }
  const uBow = lc ? uEdge - def.ramp.len * 0.8 : uEdge - 1.0;
  const uc = uBow - def.L / 2 - (def.rake || 0) * 0.5;
  const p = baseToWorld(b, uc, v);
  let ua = BASE.coast - 60 - def.L;
  for (let k = 0; k < 40; k++, ua -= 15) { const q = baseToWorld(b, ua, v); if (seaRoom(q.x, q.z)) break; }
  const a = baseToWorld(b, ua, v), sd = baseToWorld(b, -1, 0), ac = baseToWorld(b, 0, 1);
  return {
    x: p.x, z: p.z, yaw: seaYaw(b) + Math.PI, side: 0, pier: -1, u: uc, v, pierV: v, base: b, ax: a.x, az: a.z,
    sx: sd.x - b.x, sz: sd.z - b.z, lx: ac.x - b.x, lz: ac.z - b.z, reach: uc - ua, slip: true, bowIn: true,
    edge: baseToWorld(b, uEdge, v), mouth: baseToWorld(b, BASE.coast - 8, v),
  };
}
