/**
 * Missile approach warning and missile defence (every AI-flown aircraft, both sides alike).
 *
 * The warning system sees every air-target missile tracking this aircraft (a UV plume / radar warning). A pilot's
 * reaction time varies with skill. The defence picks a phase from the time to impact (TTI) of the most urgent
 * missile and the seeker type:
 *
 *   drag  - far out, or the missile has burnt out: turn the tail to it and dive for speed. The motor is out and
 *           drag (which grows with every g it pulls) runs it down below its 145 m/s stall speed.
 *   beam  - radar seeker at medium range: fly across its line of sight, low. That puts the aircraft in the
 *           Doppler notch (the seeker loses it), and the crossing geometry makes it pull g and bleed energy.
 *           Chaff goes out once the beam is set up.
 *   break - inside ~2.6 s: maximum-g turn across the missile's flight path (away from its line), flares and
 *           chaff, held to the end: the line of sight swings faster than the seeker can track (missile-guidance.js).
 *           (A last-moment reversal was tried offline: it only gave back the miss distance the break had built.)
 *
 * The output is a wanted flight direction (written to `out`) and `a.mdef` = { mode, p, tti, r, until }.
 * `v._agile` lifts the assisted flight model to its maximum-g limits while defending (see aircraft.js).
 * `a.mdefSeen` (the last time a defence ran) is read by the air ledger.
 */

let _frame = -1;
const LIST = [];

/** Active air-target missiles this frame (built once per game time step). */
function airMissiles(g) {
  if (_frame === g.time) return LIST;
  _frame = g.time; LIST.length = 0;
  const pool = g.combat && g.combat.projectiles;
  if (!pool) return LIST;
  const P = pool.items;
  for (let i = 0; i < pool.active; i++) { const q = P[i]; if (q.def && q.def.homing === 'air' && q.target && q.life > 0) LIST.push(q); }
  return LIST;
}

/**
 * The most urgent missile tracking v: { p, r, tti, vc } or null. The pilot notices it only after a reaction time
 * (0.6 s for an ace to 1.2 s for a novice). Missiles more than 6 km away, or opening, are ignored.
 */
export function mawsThreat(a, v, g) {
  const L = airMissiles(g);
  let best = null, bt = 1e9, br = 0, bvc = 0;
  const react = 1.2 - 1.2 * Math.min(0.5, Math.max(0, (a.skill !== undefined ? a.skill : 1) - 0.75)); // skill 0.75-1.25
  for (let i = 0; i < L.length; i++) {
    const p = L[i];
    if (p.target !== v || p.age < react) continue;
    const rx = v.pos.x - p.pos.x, ry = v.pos.y - p.pos.y, rz = v.pos.z - p.pos.z, r = Math.hypot(rx, ry, rz) || 1;
    if (r > 6000) continue;
    const wx = p.vel.x - v.vel.x, wy = p.vel.y - v.vel.y, wz = p.vel.z - v.vel.z;
    const vc = (rx * wx + ry * wy + rz * wz) / r;
    if (vc < 5) continue;
    const tti = r / vc;
    if (tti < bt) { bt = tti; best = p; br = r; bvc = vc; }
  }
  if (!best) return null;
  _thr.p = best; _thr.r = br; _thr.tti = bt; _thr.vc = bvc;
  return _thr;
}
const _thr = { p: null, r: 0, tti: 0, vc: 0 };

/**
 * Jet missile defence: writes the wanted direction (x, y, z: unnormalised, y = climb) into out and returns the
 * throttle; returns -1 when there is nothing to defend against.
 */
export function jetDefence(a, v, g, agl, out) {
  const time = g.time, T = mawsThreat(a, v, g);
  if (!T) { if (a.mdef) a.mdef.mode = ''; return -1; }
  const p = T.p, radar = p.def.seeker === 'radar', burnt = p.age > 0.25 + (p.def.burn || 3);
  const msp = Math.hypot(p.vel.x, p.vel.y, p.vel.z) || 1;
  const M = a.mdef || (a.mdef = { mode: '', p: null, tti: 0, r: 0, until: 0, side: 0, jink: false, since: 0 });
  if (M.p !== p) { M.p = p; M.side = 0; M.jink = false; M.since = time; }
  M.tti = T.tti; M.r = T.r; M.until = time + 0.6;
  a.mdefSeen = time;
  // Line of sight from the missile to us (horizontal).
  let lx = v.pos.x - p.pos.x, lz = v.pos.z - p.pos.z;
  const ll = Math.hypot(lx, lz) || 1; lx /= ll; lz /= ll;
  const vh = Math.hypot(v.vel.x, v.vel.z) || 1, fx = v.vel.x / vh, fz = v.vel.z / vh;
  let mode;
  if (T.tti < 2.6) mode = 'break';
  else if (radar && T.tti < 9) mode = 'beam';
  else mode = 'drag';
  // A burnt-out missile far away: keep dragging it until it is close enough to need a break.
  if (burnt && T.tti > 4) mode = 'drag';
  if (M.mode !== mode || !p._defLog) (p._defLog || (p._defLog = [])).push(`${mode}@${T.tti.toFixed(1)}/${Math.round(T.r)}`);
  M.mode = mode;
  v._agile = time + 0.6;
  let thr = 1;
  if (mode === 'drag') {
    // Tail on: fly along the line of sight, away from the missile, descending for speed (not into the ground).
    out.x = lx; out.z = lz;
    out.y = agl > 140 ? -0.25 : agl < 70 ? 0.15 : -0.05;
    // IR missile closing behind: flares into its view (best from the rear, and close).
    if (!radar && T.tti < 3.4) v.deployFlares(time);
  } else if (mode === 'beam') {
    // Perpendicular to the line of sight, on the side nearer the current heading.
    const s = (fx * -lz + fz * lx) >= 0 ? 1 : -1;
    out.x = -lz * s; out.z = lx * s;
    // Down toward 45 m (terrain clutter below 22 m breaks radar tracks; 45 m keeps the margin over the ground).
    out.y = agl > 60 ? -0.3 : agl < 35 ? 0.2 : 0;
    const radial = Math.abs(v.vel.x * lx + v.vel.z * lz) / vh;
    if (radial < 0.35 && T.tti < 6) v.deployFlares(time);
  } else {
    // Break: across the missile's flight path, toward the side we are already on (opens the miss distance),
    // committed for the rest of the encounter.
    const mx = p.vel.x / msp, mz = p.vel.z / msp;
    if (!M.side) {
      const rel = (v.pos.x - p.pos.x) * -mz + (v.pos.z - p.pos.z) * mx;
      M.side = Math.abs(rel) > 3 ? Math.sign(rel) : ((fx * -mz + fz * mx) >= 0 ? 1 : -1);
    }
    out.x = -mz * M.side; out.z = mx * M.side;
    // Out of the missile's vertical plane too: down when there is height, up near the ground.
    out.y = agl > 150 ? -0.45 : agl < 60 ? 0.35 : -0.1;
    v.deployFlares(time);
    thr = 1;
  }
  return thr;
}

/**
 * Helicopter missile defence: sets the evasion bearing (a.evadeYaw, from the missile) and a.evadeUntil for the
 * notch / terrain-masking logic in flyHeli; flares at the right moment. Returns true while defending.
 */
export function heliDefence(a, v, g) {
  const time = g.time, T = mawsThreat(a, v, g);
  if (!T) { if (a.mdef) a.mdef.mode = ''; return false; }
  const p = T.p;
  const M = a.mdef || (a.mdef = { mode: '', p: null, tti: 0, r: 0, until: 0, side: 0, jink: false, since: 0 });
  if (M.p !== p) { M.p = p; M.side = 0; M.jink = false; M.since = time; }
  M.tti = T.tti; M.r = T.r; M.until = time + 0.6;
  const hm = T.tti < 2.5 ? 'break' : 'beam';
  if (M.mode !== hm || !p._defLog) (p._defLog || (p._defLog = [])).push(`h${hm}@${T.tti.toFixed(1)}/${Math.round(T.r)}`);
  M.mode = hm;
  a.mdefSeen = time;
  a.evadeUntil = Math.max(a.evadeUntil || 0, time + 1.2);
  a.evadeYaw = Math.atan2(p.pos.x - v.pos.x, p.pos.z - v.pos.z);
  if (T.tti < 2.6) v.deployFlares(time);
  return true;
}
