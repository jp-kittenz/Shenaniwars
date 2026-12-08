/**
 * Air-target missile flight and guidance (AAMs, SAMs, MANPADS: weapons with `homing: 'air'`). Per projectile, every
 * physics step, with no allocation:
 *
 *  1. rail clear   — the first 0.25 s it flies straight off the rail (no steering, no fuze);
 *  2. boost        — motor burn (def.burn, 2.5–4.2 s) accelerates it toward def.vmax;
 *  3. coast        — motor out: velocity-squared drag that grows with the square of the load it pulls
 *                    (k₀ + k_G·G²)·v², so a hard-turning target bleeds it; below 145 m/s it has stalled — no
 *                    control authority left, it falls away ballistically (counted as a stall);
 *  4. guidance     — augmented proportional navigation: a = N·Vc·(Ω × r̂) + ½N·a_T⊥ with N = 4, Ω the line-of-sight
 *                    rate, Vc the closing speed and a_T⊥ the target's estimated acceleration across the line of
 *                    sight; limited to def.maxG;
 *  5. seeker       — gimbal limit off the missile's axis (IR ±45°, radar ±60°): outside it, lock lost.
 *                    Infrared: each new flare salvo is a 35–65 % chance of decoying it (highest from the rear,
 *                    where the flares fall into the seeker's view). Radar: chaff 25 %; a target beaming (flying
 *                    across the line of sight, |v_T·r̂| < 0.3·|v_T|) sits in the Doppler notch — up to +45 % per
 *                    salvo, and a 35 %/s chance of losing it while it holds the notch; below 22 m above the ground
 *                    terrain clutter breaks the track (40 %/s).
 *  6. fuze         — proximity: the closest approach over the step (not only the end point, a 300 m/s missile
 *                    covers 10 m a step) inside 7 m.
 * Identical for both sides; parameters come from the weapon definition.
 */
const RAIL = 0.25, STALL = 145, N = 4, K0 = 0.0006, KG = 0.000018;
const STATS = { launched: 0, stalls: 0, gimbal: 0, flares: 0, chaff: 0, notch: 0, clutter: 0, prox: 0 };
export const missileStats = STATS;

/** Is this an air-target missile driven by this model? */
export function isAirMissile(def) { return def.homing === 'air'; }

/** Fresh missile state on launch. */
export function airMissileLaunch(p) {
  p.tvx = NaN; p.tvy = 0; p.tvz = 0; p.tax = 0; p.tay = 0; p.taz = 0; p.cmT = 0; p.stalled = false; p.gLoad = 0;
  STATS.launched++;
}

/**
 * One step of an air-target missile: thrust / drag, guidance toward p.target, seeker and countermeasure rolls,
 * proximity fuze (sets p.life = 0 and p.proxHit). Gravity is applied by the caller (combat.update).
 */
export function airMissileStep(p, dt, game) {
  const def = p.def, v = p.vel;
  let speed = Math.hypot(v.x, v.y, v.z) || 1e-3;
  const ux = v.x / speed, uy = v.y / speed, uz = v.z / speed;
  const burn = def.burn || 3, vmax = def.vmax || def.speed * 2;
  // Motor and drag.
  if (p.age < RAIL + burn) speed += ((vmax - (def.speed || 170)) / burn) * dt;
  const drag = (K0 + KG * p.gLoad * p.gLoad) * speed * speed * dt;
  speed = Math.max(0, speed - drag);
  if (p.age > RAIL + burn && speed < STALL && !p.stalled) { p.stalled = true; p.target = null; STATS.stalls++; }
  p.gLoad = 0;
  let ax = 0, ay = 0, az = 0;
  const t = p.target;
  if (t && p.age > RAIL) {
    if (!t.alive) p.target = null;
    else {
      const rx = t.pos.x - p.pos.x, ry = t.pos.y - p.pos.y, rz = t.pos.z - p.pos.z, r = Math.hypot(rx, ry, rz) || 1e-3;
      const lx = rx / r, ly = ry / r, lz = rz / r;
      const tv = t.vel, tvx = tv ? tv.x : 0, tvy = tv ? tv.y : 0, tvz = tv ? tv.z : 0;
      // Target acceleration estimate (smoothed finite difference of its velocity).
      if (Number.isNaN(p.tvx)) { p.tvx = tvx; p.tvy = tvy; p.tvz = tvz; }
      const k = Math.min(1, dt / 0.25);
      p.tax += ((tvx - p.tvx) / dt - p.tax) * k; p.tay += ((tvy - p.tvy) / dt - p.tay) * k; p.taz += ((tvz - p.tvz) / dt - p.taz) * k;
      p.tvx = tvx; p.tvy = tvy; p.tvz = tvz;
      if (seekerLost(p, t, ux, uy, uz, lx, ly, lz, tvx, tvy, tvz, dt, game)) { p.target = null; }
      else {
        // Relative velocity, closing speed and line-of-sight rate Ω = (r × v_rel) / r².
        const wx = tvx - ux * speed, wy = tvy - uy * speed, wz = tvz - uz * speed;
        const vc = -(rx * wx + ry * wy + rz * wz) / r;
        const ox = (ry * wz - rz * wy) / (r * r), oy = (rz * wx - rx * wz) / (r * r), oz = (rx * wy - ry * wx) / (r * r);
        // a_PN = N·Vc·(Ω × r̂)
        ax = N * vc * (oy * lz - oz * ly); ay = N * vc * (oz * lx - ox * lz); az = N * vc * (ox * ly - oy * lx);
        // + ½N·a_T⊥ (target acceleration across the line of sight)
        const ta = p.tax * lx + p.tay * ly + p.taz * lz;
        ax += 0.5 * N * (p.tax - ta * lx); ay += 0.5 * N * (p.tay - ta * ly); az += 0.5 * N * (p.taz - ta * lz);
        // Only the component across the missile's own axis steers it.
        const along = ax * ux + ay * uy + az * uz;
        ax -= along * ux; ay -= along * uy; az -= along * uz;
        const am = Math.hypot(ax, ay, az), lim = (def.maxG || 30) * 9.81 * Math.min(1, speed / 250);
        if (am > lim) { const s = lim / am; ax *= s; ay *= s; az *= s; }
        p.gLoad = Math.min(am, lim) / 9.81;
        // Proximity fuze: closest approach over this step (target moving too).
        const sx = (ux * speed - tvx) * dt, sy = (uy * speed - tvy) * dt, sz = (uz * speed - tvz) * dt, ss = sx * sx + sy * sy + sz * sz;
        const u = ss > 1e-6 ? Math.min(1, Math.max(0, (rx * sx + ry * sy + rz * sz) / ss)) : 0;
        const mx = rx - sx * u, my = ry - sy * u, mz = rz - sz * u;
        if (mx * mx + my * my + mz * mz < 49) { p.life = 0; p.proxHit = t; STATS.prox++; }
      }
    }
  }
  // New velocity: steer by the lateral acceleration, keep the speed from thrust / drag.
  let nx = ux * speed + ax * dt, ny = uy * speed + ay * dt, nz = uz * speed + az * dt;
  const nl = Math.hypot(nx, ny, nz) || 1;
  v.x = (nx / nl) * speed; v.y = (ny / nl) * speed; v.z = (nz / nl) * speed;
}

/** Seeker: gimbal limit, countermeasures, notch and clutter; true when the lock is lost this step. */
function seekerLost(p, t, ux, uy, uz, lx, ly, lz, tvx, tvy, tvz, dt, game) {
  const def = p.def, radar = def.seeker === 'radar', time = game.time;
  const off = ux * lx + uy * ly + uz * lz;
  if (off < (radar ? 0.5 : 0.7071)) { STATS.gimbal++; return true; }
  const tsp = Math.hypot(tvx, tvy, tvz);
  if (radar) {
    const radial = tsp > 1 ? Math.abs(tvx * lx + tvy * ly + tvz * lz) / tsp : 1, notch = tsp > 30 && radial < 0.3;
    const cm = t.chaffUntil || 0;
    if (cm > time && p.cmT !== cm) {
      p.cmT = cm;
      if (Math.random() < 0.25 + (notch ? 0.45 * (1 - radial / 0.3) : 0)) { STATS.chaff++; if (notch) STATS.notch++; return true; }
    }
    if (notch && Math.random() < 0.35 * dt) { STATS.notch++; return true; }
    const ground = Math.max(0, game.map.terrain.height(t.pos.x, t.pos.z));
    if (t.pos.y - ground < 22 && Math.random() < 0.4 * dt) { STATS.clutter++; return true; }
  } else {
    const cm = t.flareUntil || 0;
    if (cm > time && p.cmT !== cm) {
      p.cmT = cm;
      // Aspect: 1 from directly behind the target (flares drift into the seeker's view), 0 head-on.
      const rear = tsp > 1 ? Math.max(0, (tvx * lx + tvy * ly + tvz * lz) / tsp) : 0.5;
      if (Math.random() < 0.35 + 0.3 * rear) { STATS.flares++; return true; }
    }
  }
  return false;
}
