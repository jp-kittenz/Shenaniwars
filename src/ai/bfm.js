/**
 * Basic fighter manoeuvres for an aircraft engaging aircraft `t` (no allocation; both sides fly the same rules).
 * Geometry from velocities (an aircraft's nose ≈ its velocity vector):
 *   ATA — antenna train angle: own nose to the line of sight (0 = target dead ahead);
 *   AA  — aspect angle at the target: its tail to the line of sight from it back to us (0 = we sit on its six);
 *   threat — the target's nose on us (its own ATA to us).
 * Choice, in order:
 *   defensive — its nose on us inside 1.2 km while we are not on its six: a break turn across its line of sight,
 *               full power; if it is close behind (< 450 m) and we cannot out-turn it, rolling scissors: power back,
 *               reversing the turn every ~2.5 s with a climbing / descending roll so it flies out in front;
 *   high yo-yo — closing fast (> 70 m/s) with a large ATA inside 900 m: pull up out of its plane to bleed speed and
 *               cut across inside its turn without overshooting;
 *   low yo-yo  — target far ahead (> 1.1 km) and turning: drop the nose below its plane to gain speed and close;
 *   lag pursuit — inside 900 m with closure > 45 m/s: aim behind it (stays out of the overshoot, keeps the range);
 *   lead pursuit — inside 1.2 km: aim where a gun round will meet it (time of flight at 900 m/s);
 *   pure pursuit — otherwise, nose on it.
 * Writes the wanted flight direction to out (unnormalised THREE.Vector3) and returns the throttle (0..1).
 */
const NAMES = ['pure', 'lead', 'lag', 'hiYoyo', 'loYoyo', 'defBreak', 'scissors'];

export function bfm(a, v, t, time, out, stats) {
  const p = v.pos, q = t.pos, vv = v.vel, tv = t.vel || vv;
  const rx = q.x - p.x, ry = q.y - p.y, rz = q.z - p.z, R = Math.hypot(rx, ry, rz) || 1;
  const lx = rx / R, ly = ry / R, lz = rz / R;
  const vs = Math.hypot(vv.x, vv.y, vv.z) || 1, ts = Math.hypot(tv.x, tv.y, tv.z) || 1;
  const ata = Math.acos(clamp1((vv.x * lx + vv.y * ly + vv.z * lz) / vs));
  // Its nose on us: angle between its velocity and the line from it to us.
  const threat = Math.acos(clamp1(-(tv.x * lx + tv.y * ly + tv.z * lz) / ts));
  // Aspect: angle between its tail (−velocity) and the line from it to us; small = we are behind it.
  const aspect = Math.acos(clamp1((tv.x * lx + tv.y * ly + tv.z * lz) / ts));
  const closure = -((tv.x - vv.x) * lx + (tv.y - vv.y) * ly + (tv.z - vv.z) * lz);
  let mode = 0, throttle = 1;
  if (threat < 0.52 && R < 1200 && aspect > 1.2) {
    // Defensive: break across its line of sight (the side we are already turning to), or scissors close in.
    const side = (vv.x * lz - vv.z * lx) >= 0 ? 1 : -1;
    if (R < 450) {
      mode = 6;
      if (!(a.bfmRevAt > time)) { a.bfmRevAt = time + 2.2 + ((v.id * 0.37) % 1) * 0.8; a.bfmSide = -(a.bfmSide || side); }
      out.set(-lz * a.bfmSide + vv.x / vs * 0.4, (a.bfmSide > 0 ? 0.35 : -0.2), lx * a.bfmSide + vv.z / vs * 0.4);
      throttle = 0.35;
    } else {
      mode = 5;
      out.set(-lz * side, -0.1, lx * side);
    }
  } else if (closure > 70 && ata > 0.7 && R < 900) {
    mode = 3; out.set(lx, Math.max(ly, 0) + 0.6, lz); throttle = 0.6;
  } else if (R > 1100 && ata > 0.35 && ts > 30 && Math.abs(angleOff(tv, vv)) > 0.5) {
    mode = 4; out.set(lx, ly - 0.3, lz);
  } else if (R < 900 && closure > 45) {
    mode = 2;
    out.set(q.x - tv.x * 1.2 - p.x, q.y - tv.y * 1.2 - p.y, q.z - tv.z * 1.2 - p.z);
    throttle = 0.55;
  } else if (R < 1200) {
    mode = 1;
    const tof = R / 900;
    out.set(rx + tv.x * tof, ry + tv.y * tof + 0.5 * 9.81 * tof * tof, rz + tv.z * tof);
  } else {
    out.set(rx, ry, rz);
  }
  if (a.bfmMode !== mode) { a.bfmMode = mode; if (stats) { const b = stats.bfm || (stats.bfm = {}); b[NAMES[mode]] = (b[NAMES[mode]] || 0) + 1; } }
  return throttle;
}

function clamp1(x) { return x < -1 ? -1 : x > 1 ? 1 : x; }

/** Horizontal heading difference between two velocities (radians, signed). */
function angleOff(a, b) {
  const d = Math.atan2(a.x, a.z) - Math.atan2(b.x, b.z);
  return Math.atan2(Math.sin(d), Math.cos(d));
}
