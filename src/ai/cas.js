/**
 * Four-stage close-air-support attack for a fixed-wing aircraft on a marked point (a.jetX / a.jetZ, attack vector
 * a.jetVX / a.jetVZ), per pass:
 *   0 IP       — to an initial point on the attack axis, 1.3–1.7 km slant range out, at 220–320 m above the ground;
 *                the map is only ~2.3 km across, so the axis is swung (±20° steps) until the IP is inside it, and
 *                the offset shortened to what fits (never under 800 m);
 *   1 roll-in  — from the IP toward the target at IP height until the target sits at the pilot's dive angle;
 *   2 dive     — 18–28° on the ballistic aim point (CCIP: the fixed gun / rockets' time of flight and drop, plus
 *                the target's own motion; bombs release on their predicted impact in operateMount); weapons free
 *                only inside the release window, sized to the weapon: 0.95× its range in to ~0.4× (a.casRelease);
 *                pull-out below that or under 70 m above the ground;
 *   3 egress   — off the target 35° from the attack heading, climbing to above 260 m AGL with flares, then round
 *                to a new IP on an axis swung ±40° (no two passes down the same line).
 * Pilot variation (IP range / height, dive angle, release range) comes from the aircraft and the pass number,
 * not from its side. No allocation (state on the agent).
 */
const D2R = Math.PI / 180;
const STAGES = ['ip', 'rollIn', 'dive', 'egress'];

function h01(a, b) { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); }

/** Inside the map (with a margin)? */
function inside(x, z, half) { return Math.abs(x) < half && Math.abs(z) < half; }

function planIP(C, ux, uz, mx, mz, half) {
  const horiz = Math.sqrt(Math.max(1e6, C.ipD * C.ipD - C.ipAlt * C.ipAlt));
  let bestD = 0, bx = ux, bz = uz;
  // Swing the axis until the IP fits; otherwise the direction with the most room, shortened to fit.
  for (let k = 0; k < 18; k++) {
    const ang = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 20 * D2R, c = Math.cos(ang), s = Math.sin(ang);
    const dx = ux * c - uz * s, dz = ux * s + uz * c;
    // IP = mark − d·D must stay inside ±half on both axes.
    let room = horiz;
    if (dx > 1e-3) room = Math.min(room, (mx + half) / dx); else if (dx < -1e-3) room = Math.min(room, (half - mx) / -dx);
    if (dz > 1e-3) room = Math.min(room, (mz + half) / dz); else if (dz < -1e-3) room = Math.min(room, (half - mz) / -dz);
    if (room >= horiz) { bestD = horiz; bx = dx; bz = dz; break; }
    if (room > bestD) { bestD = room; bx = dx; bz = dz; }
  }
  bestD = Math.max(800, bestD);
  C.ux = bx; C.uz = bz;
  C.ix = mx - bx * bestD; C.iz = mz - bz * bestD;
  if (!inside(C.ix, C.iz, half)) { C.ix = Math.max(-half, Math.min(half, C.ix)); C.iz = Math.max(-half, Math.min(half, C.iz)); }
  C.ipHoriz = bestD;
}

/**
 * One frame of the attack: writes the wanted flight direction to out and returns the throttle. `gun` is the
 * pilot's fixed forward weapon definition (null: bombs / none).
 */
export function casRun(a, v, t, visible, agl, ground, time, half, terrain, gun, out, stats) {
  const p = v.pos, mx = a.jetX, mz = a.jetZ;
  let C = a.cas;
  if (!C || Math.hypot(C.mx - mx, C.mz - mz) > 150) {
    const n = C ? C.passes : 0;
    C = a.cas = { mx, mz, stage: 0, passes: n, ipD: 0, ipAlt: 0, dive: 0, relMax: 0, ux: 0, uz: 0, ix: 0, iz: 0, ipHoriz: 0, side: 1, flareAt: 0, at: time };
    reroll(C, v.id);
    planIP(C, a.jetVX || Math.sin(v.yaw), a.jetVZ || Math.cos(v.yaw), mx, mz, half - 150);
    count(stats, 'casPlans');
  }
  const ty = Math.max(terrain.height(mx, mz), 0);
  // Aim point: a visible ground target near the mark, else the mark.
  let ax = mx, ay = ty + 1, az = mz, avx = 0, avy = 0, avz = 0;
  if (visible && t && !t.isAircraft && (t.pos.x - mx) ** 2 + (t.pos.z - mz) ** 2 < 150 * 150) {
    ax = t.pos.x; ay = t.pos.y + 1; az = t.pos.z;
    if (t.vel) { avx = t.vel.x; avy = 0; avz = t.vel.z; } else if (t.moveX !== undefined) { avx = t.moveX; avz = t.moveZ; }
  }
  const dx = ax - p.x, dz = az - p.z, flat = Math.hypot(dx, dz) || 1, slant = Math.hypot(flat, p.y - ay);
  a.casRelease = false;
  let throttle = 0.85;
  switch (C.stage) {
    case 0: {
      const ix = C.ix - p.x, iz = C.iz - p.z, id = Math.hypot(ix, iz) || 1;
      out.set(ix / id, Math.max(-0.3, Math.min(0.4, (ground + C.ipAlt - p.y) * 0.01)), iz / id);
      if (id < 350 || (time - C.at > 70 && flat > 900)) go(C, 1, time, stats);
      break;
    }
    case 1: {
      out.set(dx / flat, Math.max(-0.3, Math.min(0.3, (ground + C.ipAlt - p.y) * 0.01)), dz / flat);
      if (Math.atan2(p.y - ay, flat) >= C.dive) go(C, 2, time, stats);
      else if (flat < 450) { go(C, 3, time, stats); count(stats, 'casShallowAbort'); }
      break;
    }
    case 2: {
      // CCIP / lead: time of flight of the fixed weapon (gun or rockets), its drop, and the target's motion.
      const tof = gun ? slant / Math.max(150, (gun.speed || gun.mv || 900) + Math.hypot(v.vel.x, v.vel.y, v.vel.z)) : 0;
      const drop = gun ? 0.5 * (gun.gravity || (gun.type === 'hitscan' ? 0 : 9.81)) * tof * tof : 0;
      out.set(dx + avx * tof, ay + avy * tof + drop - p.y, dz + avz * tof);
      // Dive angle held between 18° and 28°.
      const ang = Math.atan2(-out.y, flat);
      if (ang < 18 * D2R) out.y = -Math.tan(18 * D2R) * flat; else if (ang > 28 * D2R) out.y = -Math.tan(28 * D2R) * flat;
      throttle = 0.7;
      // Release window sized to the weapon: from its range (×0.95) in to ~40 % of it (gun 650 m, rockets 550 m,
      // bombs 900 m). A fixed 450–1350 m window left a rocket pass ~1 s of shooting: CAS that never hit anything.
      const rng = gun ? (gun.range || 600) : 900, relMax = Math.min(C.relMax, rng * 0.95), relMin = Math.max(200, Math.min(420, rng * 0.4));
      a.casRelease = slant <= relMax && slant >= relMin;
      if (a.casRelease && !C.inWin) { C.inWin = true; count(stats, 'casReleaseWindows'); }
      if (a.casRelease) C.relT = (C.relT || 0) + 1;
      if (slant < relMin - 20 || agl < 70) { C.passes++; C.inWin = false; go(C, 3, time, stats); count(stats, 'casPasses'); }
      break;
    }
    default: {
      // Egress: 35° off the attack heading (alternating sides), climbing, flares for the first few seconds.
      const hx = C.ux, hz = C.uz, c = Math.cos(0.61 * C.side), s = Math.sin(0.61 * C.side);
      out.set(hx * c - hz * s, 0.45, hx * s + hz * c);
      throttle = 1;
      if (time - C.at < 6 && time > C.flareAt && v.deployFlares && v.deployFlares(time)) { C.flareAt = time + 2.4; count(stats, 'casEgressFlares'); }
      if ((agl > 260 && flat > 1100) || time - C.at > 40) {
        // Next pass: a new axis swung ±40° and fresh pilot numbers.
        const sw = 0.7 * C.side, cs = Math.cos(sw), sn = Math.sin(sw);
        reroll(C, v.id + C.passes * 7);
        planIP(C, C.ux * cs - C.uz * sn, C.ux * sn + C.uz * cs, mx, mz, half - 150);
        C.side = -C.side;
        go(C, 0, time, stats);
      }
    }
  }
  return throttle;
}

function reroll(C, seed) {
  // (IP 1.3–1.7 km out at 220–320 m: the map is ~2.3 km across and the old 2.2–2.8 km / 320–480 m pattern spent a
  // minute per pass high in the enemy's SAM cover)
  C.ipD = 1300 + h01(seed, 1) * 400;
  C.ipAlt = 220 + h01(seed, 2) * 100;
  C.dive = (18 + h01(seed, 3) * 10) * D2R;
  C.relMax = 900 + h01(seed, 4) * 450;
}

function go(C, stage, time, stats) { C.stage = stage; C.at = time; count(stats, 'cas_' + STAGES[stage]); }

function count(stats, k) { if (stats) { const b = stats.cas || (stats.cas = {}); b[k] = (b[k] || 0) + 1; } }
