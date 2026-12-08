/**
 * Natural anti-aircraft aim. Weapon damage, rate of fire and projectile speed are untouched; what changes is how
 * a gunner (a soldier's shoulder or a turret) gets onto a fast-moving aircraft:
 *   1. slew inertia     — the aim turns toward the aircraft at a limited angular rate (turrets: their traverse
 *                         rate; shoulders: AA_SHOULDER_SLEW), so shots trail fast, low fly-bys
 *   2. lead lag         — the aircraft's velocity is estimated with a lag (exponential average, ~0.6 s), and its
 *                         turn (acceleration) with a longer one (~0.9 s): a steady turn is led round the curve, a
 *                         sudden break / reversal / jink throws the lead off until the estimate catches up
 *   3. walk-on          — a burst opens wide and tightens onto the flight path over ~1.25 s of continuous tracking
 *   4. acquisition      — a new aircraft takes 0.8–2.0 s to pick up, longer under fire, at night and in fog
 * State lives on the agent (no allocation).
 */
export const AA_SHOULDER_SLEW = 2.2;

/** Is the target an aircraft? */
export function isAircraft(t) { return !!t && t.kind === 'vehicle' && t.isAircraft; }

/**
 * Updates the tracking state of agent `a` on aircraft `t`; returns the dispersion multiplier for this shot.
 * Writes the lagged velocity estimate to a.aaVX / aaVY / aaVZ.
 */
export function aaTrack(a, t, dt, time, suppression = 0) {
  if (a.aaTarget !== t) {
    a.aaTarget = t; a.aaStart = time;
    a.aaVX = t.vel ? t.vel.x * 0.5 : 0; a.aaVY = t.vel ? t.vel.y * 0.5 : 0; a.aaVZ = t.vel ? t.vel.z * 0.5 : 0;
    a.aaAX = 0; a.aaAY = 0; a.aaAZ = 0; a.aaPX = NaN;
    // Picking the aircraft up: darkness / fog (EnvironmentState) and incoming fire slow it.
    const env = a.game.environment, acq = env ? env.acquisitionFactor : 1;
    const delay = Math.min(2.0, 0.8 + (1 - acq) * 1.1 + Math.min(1, suppression) * 0.6);
    a.acquireTime = Math.max(a.acquireTime || 0, time + delay);
    a.aaAcquisitions = (a.aaAcquisitions || 0) + 1;
  }
  if (t.vel) {
    const k = 1 - Math.exp(-dt / 0.6);
    a.aaVX += (t.vel.x - a.aaVX) * k; a.aaVY += (t.vel.y - a.aaVY) * k; a.aaVZ += (t.vel.z - a.aaVZ) * k;
    // Turn estimate: the change of the seen velocity, averaged over ~0.9 s (capped at 9 g).
    if (dt > 0 && a.aaPX === a.aaPX) {
      const ka = 1 - Math.exp(-dt / 0.9), inv = 1 / dt;
      let ax = (t.vel.x - a.aaPX) * inv, ay = (t.vel.y - a.aaPY) * inv, az = (t.vel.z - a.aaPZ) * inv;
      const am = Math.hypot(ax, ay, az); if (am > 88) { const f = 88 / am; ax *= f; ay *= f; az *= f; }
      a.aaAX += (ax - a.aaAX) * ka; a.aaAY += (ay - a.aaAY) * ka; a.aaAZ += (az - a.aaAZ) * ka;
    }
    a.aaPX = t.vel.x; a.aaPY = t.vel.y; a.aaPZ = t.vel.z;
  }
  const tracked = time - a.aaStart;
  return 1 + 1.8 * Math.max(0, 1 - tracked / 1.25);
}

/** Moves `cur` toward `want` (radians) by at most rate·dt. */
export function slewTo(cur, want, rate, dt) {
  let d = want - cur;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const m = rate * dt;
  return cur + (d > m ? m : d < -m ? -m : d);
}

/** Inside this range a radar-laid gun fires a lead-cone barrage (spec: under 2.6 km). */
export const AA_BARRAGE_R = 2600;

/**
 * 3D ballistic intercept (CCIP for guns): from the line of sight (dx, dy, dz) and agent `a`'s lagged velocity
 * estimate of the target (aaTrack), the aim offset that puts a round of muzzle velocity `mv` where the target will
 * be, iterated three times on the time of flight, raised for the round's drop (`grav`, m/s²; 0 when the caller
 * handles drop). Within `barrage` metres the point is spread across the target's manoeuvre envelope (the lead
 * cone): ±½·a·t² about the predicted point, `a` from the observed turn (the gap between the true and the lagged
 * velocity) plus 2 G, a fresh offset each round. Writes the aim vector to out[0..2]; returns the time of flight.
 */
export function aaIntercept(a, dx, dy, dz, mv, grav, barrage, t, out) {
  let tof = Math.hypot(dx, dy, dz) / mv, px = dx, py = dy, pz = dz;
  const AX = a.aaAX || 0, AY = a.aaAY || 0, AZ = a.aaAZ || 0;
  for (let k = 0; k < 3; k++) {
    const h = 0.5 * tof * tof;
    px = dx + a.aaVX * tof + AX * h; py = dy + a.aaVY * tof + AY * h; pz = dz + a.aaVZ * tof + AZ * h;
    tof = Math.hypot(px, py, pz) / mv;
  }
  py += 0.5 * grav * tof * tof;
  const d = Math.hypot(px, py, pz);
  if (barrage > 0 && d < barrage && t && t.vel) {
    const turn = Math.hypot(t.vel.x - a.aaVX, t.vel.y - a.aaVY, t.vel.z - a.aaVZ) / 0.6;
    const env = Math.min(60, 0.5 * (turn + 19.6) * tof * tof * 0.5);
    // Two axes across the line of sight: horizontal (u) and the one above it (w = u × los).
    const fl = Math.hypot(px, pz) || 1, ux = pz / fl, uz = -px / fl;
    const inv = 1 / (d || 1), lx = px * inv, ly = py * inv, lz = pz * inv;
    const wx = -uz * ly, wy = uz * lx - ux * lz, wz = ux * ly;
    const r1 = (Math.random() - 0.5) * 2 * env, r2 = (Math.random() - 0.5) * 2 * env;
    px += ux * r1 + wx * r2; py += wy * r2; pz += uz * r1 + wz * r2;
    a.aaBarrage = (a.aaBarrage || 0) + 1;
  }
  out[0] = px; out[1] = py; out[2] = pz;
  return tof;
}
