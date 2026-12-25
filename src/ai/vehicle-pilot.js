import { aaTrack, aaIntercept, AA_BARRAGE_R } from './aa-aim.js';
import { airPicture } from './air-picture.js';
import { bfm } from './bfm.js';
import { casRun } from './cas.js';
import { jetDefence, heliDefence } from './maws.js';
import { departurePlan } from './airfield-graph.js';
import { rhoPen, rhoUtility, capabilityStats, MODULE_AIM } from './capability.ts';
import { CrewState, crewBB, crewState, precisionWeapon, setCrewState } from './vehicle-crew.js';
import * as THREE from 'three';
import { clamp, angleDelta, smoothstep, hypot2, hypot3 } from '../core/math.js';
import { ballisticPitch } from '../entities/weapons.js';
import { assistPath } from '../entities/aircraft.js';

const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();
const _l = new THREE.Vector3();
const _D = new THREE.Vector3();
const _lead = new Float32Array(3);
/** Reused fire options (no per-shot allocation). */
const _fo = { vehicle: null, mount: 0, lock: null, air: null };
/** Dynamic-obstacle key offset of jam marks (see src/ai/vehicle-park.ts). */
const JAM_KEY = 100000;

/** Airborne aircraft (air-to-air / SAM seekers do not lock onto parked airframes). */
const isAir = (t) => t && t.kind === 'vehicle' && t.def.kind !== 'ground' && t.altitude > 3;

/** Damage a mount's weapon would do to a target (0 = useless). */
function effectiveness(def, t) {
  if (!t || def.homing === 'arm') return 0;
  if (t.kind === 'vehicle') {
    if (def.homing === 'air') return isAir(t) ? def.damage * def.vsVehicle[t.def.armor] * 1.5 : 0;
    return def.damage * def.vsVehicle[t.def.armor] * (def.artillery ? 0.3 : 1);
  }
  if (def.homing === 'air' || def.artillery) return 0;
  // Against infantry: favour rapid fire and splash over single heavy rounds.
  const rate = def.rpm / 60;
  return (def.type === 'hitscan' ? def.damage * Math.min(rate, 12) : def.radius ? 60 : 0) * (def.splash ? 1.5 : 1);
}

/**
 * Chooses the best weapon a seat can bring to bear on the agent's target and
 * selects it on the vehicle. Returns the mount index (or -1).
 */
/**
 * MM1 destructive capability (ai/capability.ts): ρ_pen of a direct-fire mount on a ground vehicle from where this hull
 * stands, as a Q5 utility factor (0 futile, 0.55 module hunting, 1.15 decisive); 1 for anything else.
 */
function mountCap(v, def, t) {
  if (!t || t.kind !== 'vehicle' || t.isAircraft || def.artillery || def.homing === 'air' || def.vls) return 1;
  const d = hypot2(t.pos.x - v.pos.x, t.pos.z - v.pos.z);
  return rhoUtility(rhoPen(def.id, d, t, v.pos.x, v.pos.z));
}

export function pickMount(v, seat, target, wantArtillery) {
  const list = v.mountList(seat);
  if (!list || !list.length) return -1;
  let best = -1, bestScore = 0;
  for (let k = 0; k < list.length; k++) {
    const i = list[k], w = v.weapons[i], def = w.def;
    if (w.ammo <= 0 && w.reserve <= 0) continue;
    let score = wantArtillery ? (def.artillery ? 1 : 0) : effectiveness(def, target);
    if (score > 0 && !wantArtillery) score *= mountCap(v, def, target);
    if (w.reloading) score *= 0.3;
    if (score > bestScore) { bestScore = score; best = k; }
  }
  if (best < 0) return v.seatMount(seat);
  v.seatWeapon[seat] = best;
  return list[best];
}

/** Most destructive direct-fire explosive mount of a seat (cannon, autocannon HE-I, rockets, ATGM, bombs); -1 if none. */
function pickSiegeMount(v, seat) {
  const list = v.mountList(seat);
  if (!list) return -1;
  let best = -1, bd = 0;
  for (let k = 0; k < list.length; k++) {
    const i = list[k], w = v.weapons[i], def = w.def;
    // (explosive rounds: rockets / shells with a blast radius, autocannon HE-I with splash — MM1 breaching too)
    if ((w.ammo <= 0 && w.reserve <= 0) || def.artillery || def.homing === 'air' || !(def.radius || def.splash)) continue;
    if (def.damage > bd) { bd = def.damage; best = k; }
  }
  if (best < 0) return -1;
  v.seatWeapon[seat] = best;
  return list[best];
}

/**
 * Weapon-mount operator: chooses a weapon, slews onto the target with drop and
 * lead compensation (or a ballistic arc for artillery), locks air targets for
 * missiles and fires in bursts once the barrel has converged. Fixed weapons
 * (aircraft guns, pods, bombs) fire when the airframe points at the target.
 * @param {import('../entities/ai-agent.js').AIAgent} a
 * @param {import('../entities/vehicle.js').Vehicle} v
 */
/**
 * SEAD: the pilot's anti-radiation missile on the emitter the orchestrator named (a.armT), once it is radiating,
 * inside the missile's range and within ~35° of the nose. Returns whether one was launched.
 */
function armShot(a, v) {
  const T = a.armT;
  if (!T || !T.alive || T.radarOn === false) return false;
  const ms = v.def.mounts;
  for (let i = 0; i < ms.length; i++) {
    const w = v.weapons[i];
    if (w.def.homing !== 'arm' || ms[i].seat !== a.s.seat || !w.canFire()) continue;
    v.getMuzzle(i, _pos, _dir);
    const dx = T.pos.x - _pos.x, dy = T.pos.y - _pos.y, dz = T.pos.z - _pos.z, d = hypot3(dx, dy, dz);
    if (d > (w.def.lockRange || w.def.range) || d < 300 || (dx * _dir.x + dy * _dir.y + dz * _dir.z) / d < 0.82) return false;
    _fo.vehicle = v; _fo.mount = i; _fo.lock = T; _fo.air = null;
    const shot = a.game.combat.fire(a.s, w, _pos, _dir, 1, _fo);
    _fo.vehicle = null; _fo.lock = null;
    return shot;
  }
  return false;
}

export function operateMount(a, v, dt) {
  const seat = a.s.seat;
  if (v.isAircraft && a.armT && armShot(a, v)) return;
  const t = a.target;
  const visible = t !== null && a.targetVisible && t.alive;
  const arty = !visible && a.artyUntil > a.game.time;
  // Endgame siege: direct fire with explosives on an exposed enemy HQ while nothing else is in sight.
  const siege = !visible && !arty && a.siegeUntil > a.game.time;
  const idx = siege ? pickSiegeMount(v, seat) : pickMount(v, seat, visible ? t : null, arty);
  if (idx < 0) return;
  const m = v.def.mounts[idx], weapon = v.weapons[idx], def = weapon.def;
  if (siege && (def.artillery || def.homing === 'air')) return;
  if (!visible && !arty && !siege) {
    if (m.turnRate > 0) {
      if (def.artillery) { v.aimYaw[seat] = v.yaw; v.aimPitch[seat] = 0.3; }
      else searchAim(a, v, seat, idx, dt);
    }
    return;
  }
  if (visible && effectiveness(def, t) <= 0) return;
  // MM1: ρ_pen < 0.65 from here (a 12.7 mm on an MBT's plate): keep the gun on it, but no futile fire.
  let capF = 1;
  if (visible) {
    capF = mountCap(v, def, t);
    MODULE_AIM[a.s.id] = capF > 0 && capF < 1 ? 1 : 0;
    if (capF === 0) {
      if (m.turnRate > 0) { v.getMuzzle(idx, _pos, _dir); v.aimYaw[seat] = Math.atan2(t.pos.x - _pos.x, t.pos.z - _pos.z); }
      if (a.capHeldAt === undefined || a.game.time - a.capHeldAt > 5) { a.capHeldAt = a.game.time; capabilityStats.mountsSkipped++; }
      return;
    }
    if (capF < 1 && (a.capModAt === undefined || a.game.time - a.capModAt > 5)) { a.capModAt = a.game.time; capabilityStats.mountsModule++; }
  }
  v.getMuzzle(idx, _pos, _dir);
  if (visible) a.aimPoint(_aim); else if (siege) _aim.set(a.siegeX, a.siegeY, a.siegeZ); else _aim.set(a.artyX, a.artyY, a.artyZ);
  let dx = _aim.x - _pos.x, dy = _aim.y - _pos.y, dz = _aim.z - _pos.z;
  // Against aircraft: lagged lead estimate and walk-on dispersion; the mount's traverse rate is the slew limit.
  let aaMul = 1;
  const airGun = visible && isAir(t) && !def.homing;
  if (airGun) {
    aaMul = aaTrack(a, t, dt, a.game.time);
    // 3D intercept on the tracked (lagged) velocity at the round's muzzle velocity; hitscan rounds also allow for
    // their drop (projectiles get theirs below). Inside 2.6 km a radar gun lays a lead-cone barrage across the
    // target's manoeuvre envelope.
    const proj = def.type === 'projectile';
    aaIntercept(a, dx, dy, dz, proj ? /** @type {number} */ (def.speed) || 400 : def.mv || 900, proj ? 0 : 9.81, def.airRange ? AA_BARRAGE_R : 0, t, _lead);
    dx = _lead[0]; dy = _lead[1]; dz = _lead[2];
  }
  let flat = hypot2(dx, dz), dist = hypot2(flat, dy);
  let pitch = Math.atan2(dy, flat);
  if (def.type === 'projectile' && !def.homing) {
    const speed = /** @type {number} */ (def.speed) || 1, g = def.gravity || 0;
    // Lead moving targets by the time of flight.
    if (airGun) { /* led above */ }
    else if (visible && t.vel && !isAir(t)) { const tof = dist / speed; dx += t.vel.x * tof; dz += t.vel.z * tof; flat = hypot2(dx, dz); }
    else if (visible && t.moveX !== undefined) { const tof = dist / speed; dx += t.moveX * tof; dz += t.moveZ * tof; flat = hypot2(dx, dz); }
    if (def.artillery) {
      let p = ballisticPitch(flat, dy, speed, g, false);
      // Below the launcher's minimum elevation: lob it (high arc) if that is within its maximum.
      if (!Number.isNaN(p) && p < m.pitchMin) { const hp = ballisticPitch(flat, dy, speed, g, true); if (!Number.isNaN(hp) && hp <= m.pitchMax) p = hp; }
      // Milestone 5: fire missions (no direct sight of the target) go in on the plunging high arc (45°–75°
      // elevation, a steep terminal angle onto roofs and into trenches) wherever the mount can elevate that far.
      else if (!visible && !Number.isNaN(p)) {
        const hp = ballisticPitch(flat, dy, speed, g, true);
        if (!Number.isNaN(hp) && hp >= 0.785 && hp <= Math.min(1.31, m.pitchMax)) { p = hp; const IF = a.game.indirect; if (IF) IF.stats.plunging++; }
      }
      pitch = Number.isNaN(p) ? 0.78 : p;
    } else if (!def.drop) {
      const tof = dist / speed;
      pitch = Math.atan2(dy + 0.5 * g * tof * tof, flat);
    }
  }
  if (m.turnRate > 0) {
    v.aimYaw[seat] = Math.atan2(dx, dz); v.aimPitch[seat] = pitch;
    // Remember where the gun was laid, so a lost target is searched for from here (no snap back).
    a.scanYaw = v.aimYaw[seat]; a.scanPitch = pitch; a.scanVel = 0;
  }
  if (dist > (airGun && def.airRange ? def.airRange : def.range) || a.game.time < a.acquireTime) return;
  // Crew blackboard: a precision shot from a moving ground vehicle asks the driver for a steady platform.
  const precise = visible && v.def.kind === 'ground' && !v.def.static && precisionWeapon(def);
  if (precise) {
    const time = a.game.time, st = crewState(v, time);
    if (Math.abs(v.speed) > 1.2 && v.aimError(idx) < 0.25 && st !== CrewState.SMOKE_AND_EXTRACT && st !== CrewState.HOLD_STABLE &&
      st !== CrewState.HULL_DOWN_REVERSE && time - crewBB(v).firedAt > 3) {
      const bb = crewBB(v); setCrewState(bb, CrewState.HOLD_STABLE, time, 1.5 + ((a.s.id * 0.37) % 1)); bb.holds++;
    }
    // Wait for the halt (at most the hold's length) before taking the shot.
    if (crewState(v, time) === CrewState.HOLD_STABLE && Math.abs(v.speed) > 2) return;
  }

  let ready;
  let lock = null;
  if (def.drop) {
    // Release bombs when the predicted impact point is close to the target.
    const h = Math.max(1, v.altitude), vy = v.vel.y, gr = def.gravity || 9.81;
    const tf = (vy + Math.sqrt(vy * vy + 2 * gr * h)) / gr;
    const ix = v.pos.x + v.vel.x * tf - _aim.x, iz = v.pos.z + v.vel.z * tf - _aim.z;
    ready = hypot2(ix, iz) < 22 && h > 40;
  } else if (m.turnRate === 0) {
    const inv = 1 / Math.max(1e-3, hypot3(dx, dy, dz));
    ready = (dx * _dir.x + dy * _dir.y + dz * _dir.z) * inv > (def.homing ? 0.8 : 0.975) && dist > 40;
  } else if (def.vls) {
    // Vertical launch: the aim is only the impact point; the launcher erects and the missile steers itself.
    ready = !v.tel || v.tel.queue.length === 0;
  } else {
    const pe = Math.abs(v.mountPitch[idx] - clamp(pitch, m.pitchMin, m.pitchMax));
    ready = v.aimError(idx) < (def.artillery ? 0.03 : 0.05) && pe < (def.artillery ? 0.03 : 0.06);
  }
  if (def.homing === 'air') {
    // Lock-on: within lock range and, for fixed (boresight) launchers, inside a 30° seeker cone.
    let inCone = true;
    if (m.turnRate === 0) { const inv = 1 / Math.max(1e-3, hypot3(dx, dy, dz)); inCone = (dx * _dir.x + dy * _dir.y + dz * _dir.z) * inv > 0.866; }
    lock = visible && isAir(t) && dist < (def.lockRange || def.range) && inCone ? t : null;
    // Milestone 5 radar horizon: a radar-guided SAM cannot hold a target flying nap-of-the-earth (< 22 m above the
    // ground) behind a ridge or the treeline; a shot-out radar locks nothing.
    if (lock && (def.id === 'sam' || def.id === 'basesam')) {
      if (v.opticsDead) lock = null;
      // Fire-control radar dark (emission control): no track, no shot.
      else if (def.id === 'sam' && v.radarOn === false && !(a.s && a.s.isPlayer)) lock = null;
      else if (t.altitude < 22 && !a.game.physics.losClear(_pos.x, _pos.y + 1, _pos.z, t.pos.x, t.pos.y, t.pos.z)) {
        lock = null;
        const O = a.game.ai && a.game.ai.orchestrator; if (O) O.stats.radarMasked++;
      }
    }
    // Radar: no lock on a target crossing the beam (the Doppler notch) at speed.
    if (lock && def.seeker === 'radar' && !v.isAircraft) {
      const tv = t.vel, ts = tv ? hypot3(tv.x, tv.y, tv.z) : 0, d0 = Math.max(1, hypot3(dx, dy, dz));
      if (ts > 30 && Math.abs((tv.x * dx + tv.y * dy + tv.z * dz) / d0) / ts < 0.25) lock = null;
    }
    // Track before launch: the lock must be held (radar 2.5 s, infrared 1 s) — the target's warning receiver hears
    // it, and a pilot who turns, notches or drops behind the terrain in that time is not shot at.
    if (!v._lockT) v._lockT = [];
    const LT = v._lockT[idx] || (v._lockT[idx] = { t: null, since: 0, seen: 0 });
    if (lock !== LT.t || a.game.time - LT.seen > 0.5) { LT.t = lock; LT.since = a.game.time; }
    LT.seen = a.game.time;
    const hold = def.seeker === 'radar' ? 2.5 : 1;
    ready = ready && lock !== null && a.game.time - LT.since >= hold;
  }
  v.locks[idx] = lock;
  if (!ready) return;
  // CAS pass: the pilot's fixed weapons only inside the release window (cas.js), not on the run-in or egress.
  if (v.isAircraft && a.jetMode === 1 && a.cas && m.turnRate === 0 && !def.homing && !a.casRelease) return;
  // Milestone 5: smashed sights / thermal: the gunner cannot engage beyond 120 m (indirect fire uses the plot).
  if (v.opticsDead && !def.artillery && !def.vls && dist > 120) { const O = a.game.ai && a.game.ai.orchestrator; if (O) O.stats.opticsBlind++; return; }
  if (a.burstPause > 0) { a.burstPause -= dt; return; }
  // Fire-mission dispersion shrinks as spotters walk the rounds in.
  const spread = isAir(t) ? 1.4 * aaMul : def.artillery ? 3 * (a.artySpread > 0 ? clamp(a.artySpread / 18, 0.4, 1.4) : 1) : 2.2;
  _fo.vehicle = v; _fo.mount = idx; _fo.lock = lock; _fo.air = airGun ? t : null;
  const shot = a.game.combat.fire(a.s, weapon, _pos, _dir, spread, _fo);
  _fo.vehicle = null; _fo.lock = null; _fo.air = null;
  if (shot && precise) {
    // Shot away: the halt ends; armour backs off behind its cover while the gun reloads.
    const bb = crewBB(v), time = a.game.time;
    bb.firedAt = time;
    const armoured = v.def.armor === 'heavy' || v.def.armor === 'medium';
    // Gun cycle: a magazine reload, or (single-shot tank guns) the time between rounds.
    const cycle = Math.max(def.reload || 0, def.rpm ? 60 / def.rpm : 0);
    if (armoured && cycle >= 2.5) { setCrewState(bb, CrewState.HULL_DOWN_REVERSE, time, Math.min(cycle * 0.5, 3.2)); bb.reverses++; }
    else bb.state = CrewState.NONE;
  }
  if (shot && def.auto && (a.burstLeft -= weapon.volley) <= 0) {
    const r = (a.s.id * 0.618 + a.game.time * 1.7) % 1;
    a.burstPause = (def.artillery ? 0.1 : 0.45) + r * 0.8;
    a.burstLeft = def.artillery ? 12 : 5 + ((r * 7) | 0);
  }
}

/** Small deterministic hash of two numbers into [0, 1). */
function hash2(a, b) {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be59b, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const FEELERS = 11;
const FEELER_STEP = 0.26;
const _fc = new Float32Array(FEELERS);
/** avoid() scratch: nearby vehicles (predicted offsets, half-length, clearance radius, oncoming) and infantry. */
const AV_MAX = 96;
const AV_PX = new Float32Array(AV_MAX), AV_PZ = new Float32Array(AV_MAX), AV_HZ = new Float32Array(AV_MAX), AV_R = new Float32Array(AV_MAX);
const AV_ON = new Uint8Array(AV_MAX), AV_SX = new Float32Array(AV_MAX), AV_SZ = new Float32Array(AV_MAX), AV_IDS = new Int32Array(AV_MAX);

/**
 * Obstacle avoidance for ground vehicles. Casts feelers in ±70° around the
 * desired heading from the front of the hull, each measuring clear distance
 * against blocked terrain / props (vehicle nav layer), other vehicles (with a
 * keep-right bias for oncoming traffic) and friendly infantry. The heading
 * with the best mix of clearance and alignment wins (with hysteresis); when
 * every feeler is short the driver backs out toward the clearer side.
 * Writes a.avoidYaw, a.clearAhead, a.boxedIn, a.escapeSide.
 */
const AV_VIDS = new Int32Array(128);
function avoid(a, v, want) {
  const g = a.game, nav = g.nav, def = v.def;
  const speed = Math.abs(v.speed);
  const look = 8 + speed * 1.7;
  const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  const ox = v.pos.x + fx * def.half[2] * 0.8, oz = v.pos.z + fz * def.half[2] * 0.8;
  const width = def.half[0] + 0.8;
  const vehicles = g.vehicles.list, soldiers = g.soldiers;
  // (driving into a cargo aircraft's hold: its parked footprint on the planning grid is where it is going)
  // (or into a landing craft at her slip: `boardAt`, her ramp — the slip and the craft are not obstacles then)
  const into = a.boardInto >= 0 ? vehicles[a.boardInto] : null, bp = into ? into.pos : a.boardAt;
  const checkNav = !bp || hypot2(bp.x - v.pos.x, bp.z - v.pos.z) > 40;
  // Candidates gathered once per call (not once per feeler): vehicles within reach, with their predicted offsets,
  // and friendly infantry on foot within the longest feeler. Same tests as before, a fraction of the iterations.
  let nv = 0, oncomingAny = 0;
  // (vehicles from the AI grid within reach: MM1, not the whole list per driver per frame)
  const vg = g.ai && g.ai.grid, S0 = soldiers.length;
  const nvc = vg ? vg.queryRadius(ox, oz, look + 25 + 15, AV_VIDS, S0, 0x7fffffff) : vehicles.length;
  for (let j = 0; j < nvc && nv < AV_MAX; j++) {
    const o = vg ? vehicles[AV_VIDS[j] - S0] : vehicles[j];
    if (o === v || o === into || (!o.alive && o.wreckTimer <= 0) || o.cargoOf) continue;
    // Where it will be when we get there (moving traffic is avoided ahead of it, not where it is now).
    const d0 = hypot2(o.pos.x - ox, o.pos.z - oz);
    if (d0 > look + 25) continue;
    const tc = Math.min(2, d0 / Math.max(4, speed + Math.abs(o.speed || 0)));
    AV_PX[nv] = o.pos.x + (o.vel ? o.vel.x * tc : 0) - ox; AV_PZ[nv] = o.pos.z + (o.vel ? o.vel.z * tc : 0) - oz;
    AV_HZ[nv] = o.def.half[2]; AV_R[nv] = width + o.def.half[0] + 0.6;
    AV_ON[nv] = o.speed > 1 && (Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz) < -0.3 ? 1 : 0;
    oncomingAny |= AV_ON[nv];
    nv++;
  }
  let ns = 0;
  const grid = g.ai && g.ai.grid;
  if (grid) {
    const n = grid.queryRadius(ox, oz, look + 2, AV_IDS, 0, soldiers.length);
    for (let k = 0; k < n && ns < AV_MAX; k++) {
      const s = soldiers[AV_IDS[k]];
      if (!s.alive || s.vehicle || s.team !== v.team) continue;
      AV_SX[ns] = s.pos.x - ox; AV_SZ[ns] = s.pos.z - oz; ns++;
    }
  } else for (let i = 0; i < soldiers.length && ns < AV_MAX; i++) {
    const s = soldiers[i];
    if (!s.alive || s.vehicle || s.team !== v.team) continue;
    const px = s.pos.x - ox, pz = s.pos.z - oz;
    if (px * px + pz * pz > (look + 2) * (look + 2)) continue;
    AV_SX[ns] = px; AV_SZ[ns] = pz; ns++;
  }
  const half = nav.half, cell = nav.cell, last = nav.n - 1;
  let oncoming = false;
  let best = 0, bestScore = -1e9, bestClear = look;
  for (let k = 0; k < FEELERS; k++) {
    const off = (k - (FEELERS - 1) / 2) * FEELER_STEP;
    const yaw = want + off;
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    let clear = look;
    // (nav.blocked, written out: this is the innermost look of every driver, and each fraction handed over is an object)
    if (checkNav) for (let d = 2; d < clear; d += 2) {
      let cx = Math.floor((ox + dx * d + half) / cell), cz = Math.floor((oz + dz * d + half) / cell);
      cx = cx < 0 ? 0 : cx > last ? last : cx; cz = cz < 0 ? 0 : cz > last ? last : cz;
      if (nav.blockedCell(cz * nav.n + cx, true)) { clear = d - 1; break; }
    }
    for (let i = 0; i < nv; i++) {
      const px = AV_PX[i], pz = AV_PZ[i];
      const along = px * dx + pz * dz;
      if (along <= 0 || along > clear + AV_HZ[i]) continue;
      if (Math.abs(px * dz - pz * dx) < AV_R[i]) {
        clear = Math.max(0, along - AV_HZ[i]);
        // Moving toward us: traffic, pass on the right.
        if (AV_ON[i]) oncoming = true;
      }
    }
    for (let i = 0; i < ns; i++) {
      const px = AV_SX[i], pz = AV_SZ[i];
      if (px * px + pz * pz > (clear + 2) * (clear + 2)) continue;
      const along = px * dx + pz * dz;
      if (along <= 0 || along > clear) continue;
      if (Math.abs(px * dz - pz * dx) < width + 0.6) clear = Math.max(0, along - 1);
    }
    _fc[k] = clear;
  }
  void oncomingAny;
  for (let k = 0; k < FEELERS; k++) {
    const off = (k - (FEELERS - 1) / 2) * FEELER_STEP;
    let s = (_fc[k] / look) * 1.1 + Math.cos(off) * 0.9 - Math.abs(off) * 0.05;
    if (oncoming && off < 0) s += 0.15;                  // keep right (turning right lowers yaw)
    if (Math.abs(angleDelta(a.avoidYaw, want + off)) < 0.2) s += 0.06;   // hysteresis: no twitching
    if (s > bestScore) { bestScore = s; best = k; bestClear = _fc[k]; }
  }
  a.avoidYaw = want + (best - (FEELERS - 1) / 2) * FEELER_STEP;
  a.clearAhead = bestClear;
  // Boxed in: every heading blocked within a few metres → reverse toward the clearer side.
  let left = 0, right = 0, maxC = 0;
  for (let k = 0; k < FEELERS; k++) { maxC = Math.max(maxC, _fc[k]); if (k > (FEELERS - 1) / 2) left += _fc[k]; else if (k < (FEELERS - 1) / 2) right += _fc[k]; }
  a.boxedIn = maxC < 4 && speed < 2;
  a.escapeSide = left > right ? 1 : -1;
}

/** How long a gunner keeps searching around the last known position before giving up (s). */
const SEARCH_TIME = 12;

/**
 * Turret behaviour without a visible target. First a search: keep the gun on
 * the last known position and sweep around it, widening as time passes (the
 * enemy may have moved). Then give up into a sector scan: pick a new point in
 * the watched sector every few seconds, glide there on a damped spring, pause,
 * with a faint hand tremor, so the turret never snaps back or freezes rigidly.
 */
function searchAim(a, v, seat, idx, dt) {
  const time = a.game.time, id = a.s.id;
  const lost = time - a.lastSeenTime;
  v.getMuzzle(idx, _pos, _dir);
  let tYaw, tPitch;
  // Air-defence guns under a friendly search radar: slew onto the track it hands over before it is in sight.
  const cue = v.def.role === 'aa' && v.def.mounts[idx].turnRate > 0 && v.weapons[idx].def.airRange ? airPicture(a.game).track(v.team, _pos.x, _pos.z, v.weapons[idx].def.airRange) : null;
  if (cue) {
    const dx = cue.pos.x - _pos.x, dy = cue.pos.y - _pos.y, dz = cue.pos.z - _pos.z;
    tYaw = Math.atan2(dx, dz); tPitch = Math.atan2(dy, hypot2(dx, dz) || 1);
  } else if (a.lastSeenTime > 0 && lost < SEARCH_TIME) {
    const dx = a.lastSeenX - _pos.x, dy = a.lastSeenY + 1 - _pos.y, dz = a.lastSeenZ - _pos.z;
    const flat = hypot2(dx, dz) || 1;
    const spread = Math.min(0.45, 0.05 + lost * 0.035);
    tYaw = Math.atan2(dx, dz) + Math.sin(time * 0.55 + id) * spread + Math.sin(time * 1.3 + id * 2) * spread * 0.25;
    tPitch = Math.atan2(dy, flat) + Math.sin(time * 0.8 + id) * 0.03;
  } else {
    // Sector scan around the direction the crew has been told to watch (else the hull's front).
    const centre = Number.isNaN(a.lookYaw) ? v.yaw : a.lookYaw;
    if (time > a.scanAt) {
      const r = hash2(id * 31 + seat, Math.floor(time * 0.37));
      a.scanTarget = centre + (r - 0.5) * 1.8;
      a.scanTargetPitch = (hash2(id, Math.floor(time * 0.37) + 7) - 0.5) * 0.12;
      a.scanAt = time + 2.5 + r * 3.5;
    }
    tYaw = a.scanTarget; tPitch = a.scanTargetPitch;
  }
  // Critically damped spring toward the scan point: accelerates, decelerates, settles.
  const err = angleDelta(a.scanYaw, tYaw);
  a.scanVel += (err * 7 - a.scanVel * 5.3) * dt;
  a.scanYaw += a.scanVel * dt;
  a.scanPitch += (tPitch - a.scanPitch) * Math.min(1, dt * 2.2);
  v.aimYaw[seat] = a.scanYaw + Math.sin(time * 1.7 + id) * 0.004;
  v.aimPitch[seat] = a.scanPitch + Math.sin(time * 2.3 + id * 3) * 0.003;
}

/** Base taxiway centreline: its distance from the runway centreline (base.js: runway u −20, taxiway u 7). */
export const TAXIWAY_LAT = 27;

/** Sets a hull that is wedged for good on the nearest open ground, facing its way on; not where the player could see it. */
function freeHull(a, v, g) {
  const N = g.nav, T = g.map.terrain, p = g.player;
  if (!v.body || v.mobility <= 0.05 || v.cargoOf || (p && hypot2(p.pos.x - v.pos.x, p.pos.z - v.pos.z) < 150)) return;
  const own = N.dyn.get(v.id), r = hypot2(v.def.half[0], v.def.half[2]) + 0.5;
  for (let k = 0; k < 64; k++) {
    // (rings of 8, from 6 m out)
    const d = 6 + (k >> 3) * 3, th = v.yaw + (k & 7) * Math.PI / 4, x = v.pos.x + Math.sin(th) * d, z = v.pos.z + Math.cos(th) * d;
    let ok = !N.blocked(x, z, true) && Math.abs(T.baseHeight(x, z) - T.baseHeight(v.pos.x, v.pos.z)) < 2;
    for (let i = 0; ok && i < 8; i++) { const w = i * Math.PI / 4; ok = !N.blocked(x + Math.sin(w) * r * 0.7, z + Math.cos(w) * r * 0.7, true); }
    for (let i = 0; ok && i < g.vehicles.list.length; i++) { const o = g.vehicles.list[i]; if (o !== v && o.body && hypot2(o.pos.x - x, o.pos.z - z) < r + hypot2(o.def.half[0], o.def.half[2])) ok = false; }
    if (!ok) continue;
    const yaw = Math.atan2(a.driveX - x, a.driveZ - z);
    v.body.setTranslation({ x, y: T.driveHeight(x, z) + (v.def.ride || 1) + 0.15, z }, true);
    v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    a.nav.len = 0; a.repath = 0; a.stuck = 0; a.stuckRepeat = 0; a.wedgeT = 0; a.reverseTimer = 0; a.detourUntil = 0;
    if (own) N.clearDyn(v.id);
    const st = g.navStats || (g.navStats = { stalls: 0, replans: 0, detours: 0, giveUps: 0, recovered: 0 });
    st.hullsFreed = (st.hullsFreed || 0) + 1;
    return;
  }
}

/** Straight-out exit from a garage bay (see driveGround). Returns true while it is in control. */
function bayExit(a, v) {
  const c = v.controls, bases = a.game.map.bases || [];
  for (let i = 0, bs = bases; i < bs.length; i++) { const b = bs[i];
    if (!b.bays || (v.pos.x - b.x) ** 2 + (v.pos.z - b.z) ** 2 > 460 * 460) continue;
    for (let j = 0, bayList = b.bays; j < bayList.length; j++) { const bay = bayList[j];
      let dx = bay.ax - bay.x, dz = bay.az - bay.z;
      const L = hypot2(dx, dz) || 1; dx /= L; dz /= L;
      const px = v.pos.x - bay.x, pz = v.pos.z - bay.z;
      const along = px * dx + pz * dz, lat = px * -dz + pz * dx;
      // (the door is at L - 8.4 from the parking spot, base.js garageRow: straight on until the tail is through it. Let go
      // with the middle in the doorway, a long hull swung its tail into the jamb and stayed there.)
      if (Math.abs(lat) > 3.2 || along < -9 || along > L - 7.9 + v.def.half[2]) continue;
      // Parking into this bay, or the goal is in it: not an exit.
      if (hypot2(a.driveX - bay.x, a.driveZ - bay.z) < 12) return false;
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), out = fx * dx + fz * dz > 0;
      const want = Math.atan2(out ? dx : -dx, out ? dz : -dz);
      const err = angleDelta(v.yaw, want) + clamp(lat * (out ? 0.12 : -0.12), -0.3, 0.3) * (out ? -1 : 1);
      c.brake = false;
      c.steer = out ? clamp(err * 2, -1, 1) : 0;
      c.throttle = Math.abs(v.speed) > 4 ? 0 : out ? 0.55 : -0.55;
      a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z;
      // Something before the door: whoever it is gets asked to move, and this hull backs off a little and comes again.
      const T = a.bayTry || (a.bayTry = { along: 0, t: 0, back: 0 }), time = a.game.time;
      if (T.back > time) { c.throttle = -c.throttle; c.steer = 0; T.along = along; T.t = time; }
      else if (time - T.t > 30 || Math.abs(along - T.along) > 1) { T.along = along; T.t = time; }
      else if (time - T.t > 4) { makeWay(a, v); T.t = time; T.back = time + 1.2; }
      return true;
    }
  }
  return false;
}

/**
 * Waypoint-following driver for wheeled and tracked vehicles with stuck
 * recovery (reverse-and-turn) and a pivot-first rule for skid-steer hulls.
 * @param {import('../entities/ai-agent.js').AIAgent} a
 * @param {import('../entities/vehicle.js').Vehicle} v
 */
export function driveGround(a, v, dt) {
  const c = v.controls, nav = a.nav, g = a.game;
  c.brake = false;
  if (a.towDrive) { towDrive(a, v); return; }
  // Crew blackboard: steady platform for the gunner's shot, or a short reverse behind cover while reloading.
  const cs = crewState(v, g.time);
  if (cs === CrewState.HOLD_STABLE) { c.throttle = 0; c.steer = 0; c.brake = Math.abs(v.speed) > 0.3; return; }
  if (cs === CrewState.HULL_DOWN_REVERSE) {
    if (rearClear(a, v)) { c.throttle = v.speed > 1 ? 0 : -0.6; c.brake = v.speed > 1; c.steer = 0; return; }
    v.crewBB.state = CrewState.NONE;
  }
  // Asked to make way (a friendly vehicle is stuck against this one): pull aside, then resume.
  if (a.yieldUntil > g.time && a.holdVehicle && !(a.target && a.targetVisible)) {
    a.holdVehicle = false; a.driveX = a.yieldX; a.driveZ = a.yieldZ; a.pursuit = true;
  }
  // Settled: a vehicle that has stopped does not start up again to shuffle a few metres because the point it
  // was given moved a little (following a squad, a drifting standoff point). It moves when the point is
  // really somewhere else, or to park precisely.
  if (a.holdVehicle) a.settled = true;
  else if (a.settled) {
    if (!a.pursuit && a.arriveR >= 6 && hypot2(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 18) { a.holdVehicle = true; a.settleHolds++; }
    else a.settled = false;
  }
  if (a.holdVehicle) {
    c.throttle = 0; c.steer = 0; c.brake = true;
    // Holding but told which way to face (frontal armour toward the threat): pivot / creep round.
    if (!Number.isNaN(a.faceYaw)) {
      const err = angleDelta(v.yaw, a.faceYaw);
      if (Math.abs(err) > 0.1) {
        c.brake = false;
        if (v.def.maxSteer === 0) { c.steer = clamp(err * 2, -1, 1); c.throttle = 0; }  // tracks: pivot in place
        else {
          // Wheels cannot pivot: shuffle round in place, forward on full lock then back on opposite lock,
          // switching when the room in front / behind runs out (or after a few metres), instead of a wide circle.
          const side = err > 0 ? 1 : -1;
          if (a.shuffleT <= 0 || (a.shuffleDir > 0 && a.clearAhead < 4.5) || (a.shuffleDir < 0 && !rearClear(a, v))) {
            a.shuffleDir = a.shuffleT <= 0 ? (a.clearAhead > 6 ? 1 : -1) : -a.shuffleDir; a.shuffleT = 2.4;
          }
          a.shuffleT -= dt;
          a.avoidT -= dt;
          if (a.avoidT <= 0) { a.avoidT = 0.1; avoid(a, v, v.yaw); }
          c.steer = a.shuffleDir > 0 ? side : -side;
          c.throttle = a.shuffleDir > 0 ? 0.4 : -0.5;
          if (Math.abs(v.speed) > 3) c.throttle = 0;
        }
        return;
      }
    }
    a.shuffleT = 0;
    return;
  }
  // Convoy hold (waiting for the column or keeping interval): brake without counting as stuck.
  if (a.speedCap < 0.5) {
    c.throttle = 0; c.steer = 0; c.brake = true;
    a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z;
    return;
  }
  // MM1 chokepoint yielding: a hull about to drive onto the bridge waits at its end while oncoming traffic too wide
  // to pass is on the deck (10 s at most: then it goes, so a jam can never hold both ends for good).
  if (bridgeYield(a, v, g)) { c.throttle = 0; c.steer = 0; c.brake = true; a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z; return; }
  // Last resort: 80 s of trying to drive without getting 6 m away. Out of the player's sight the hull is set on the nearest
  // open ground (driven there by hand, say); counted (navStats.hullsFreed), the soak test prints it.
  if (hypot2(v.pos.x - a.penX, v.pos.z - a.penZ) > 6 || hypot2(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 12) { a.penX = v.pos.x; a.penZ = v.pos.z; a.penT = 0; }
  else if (Math.abs(c.throttle) > 0.2 && (a.penT += dt) > 80) { a.penT = 0; freeHull(a, v, g); }
  // Leaving a garage bay: a hull cannot turn inside one, so it drives (or backs) straight out through the roller
  // door onto the apron before following its route; parking into a bay is unaffected (the goal is the bay).
  if (bayExit(a, v)) return;
  let wx, wz, d, last;
  // Repeatedly stuck at the same spot: close to the goal counts as arrived; otherwise detour, then re-plan.
  if (a.stuckRepeat >= 3 && !a.pursuit && hypot2(a.driveX - v.pos.x, a.driveZ - v.pos.z) < 30) {
    c.throttle = 0; c.steer = 0; c.brake = true;
    a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z;
    if (hypot2(a.driveX - a.stuckGoalX, a.driveZ - a.stuckGoalZ) > 15) a.stuckRepeat = 0; // new goal: try again
    return;
  }
  if (a.detourUntil > g.time && !a.pursuit) {
    wx = a.detourX; wz = a.detourZ; last = false;
    d = hypot2(wx - v.pos.x, wz - v.pos.z);
    if (d < 6) a.detourUntil = 0;
  } else if (a.pursuit) {
    // Direct pursuit of a nearby moving target with a clear line (convoy slots): no path, no stop at path end.
    wx = a.driveX; wz = a.driveZ; last = false;
    d = hypot2(wx - v.pos.x, wz - v.pos.z);
    if (d < 3) { c.throttle = 0; c.steer = 0; c.brake = true; return; }
  } else {
    a.repath -= dt;
    const goalMoved = hypot2(nav.tx - a.driveX, nav.tz - a.driveZ) > 10 || !nav.vehicle;
    // (one hop of a long route: the next hop is asked for 70 m before this one ends, so the drive never stops)
    const hopEnd = nav.hop && !nav.done && !nav.pending && nav.len > 0 && hypot2(nav.path[nav.len * 2 - 2] - v.pos.x, nav.path[nav.len * 2 - 1] - v.pos.z) < 70;
    if ((goalMoved || (nav.done && !nav.pending) || hopEnd) && a.repath <= 0) {
      nav.ignore = v.id; nav.team = v.team; nav.logistics = !!v.logisticsRoute;
      g.nav.request(nav, v.pos.x, v.pos.z, a.driveX, a.driveZ, true);
      a.repath = 2.5;
    }
    // No path from here (shoved into a pocket among trees or rubble): drive straight out toward the goal, then re-plan.
    if (nav.failed && !nav.pending && hypot2(a.driveX - v.pos.x, a.driveZ - v.pos.z) > 12) {
      a.detourX = a.driveX; a.detourZ = a.driveZ; a.detourUntil = g.time + 6; nav.failed = false;
      return;
    }
    if (nav.done) {
      c.throttle = 0; c.steer = 0; c.brake = true;
      // The end of a partial path is not the destination: search on from here straight away.
      if (nav.partial && hypot2(a.driveX - v.pos.x, a.driveZ - v.pos.z) > 12) { a.repath = Math.min(a.repath, 0.2); a.partialHops++; nav.partial = false; }
      return;
    }
    // Pure pursuit: steer for a point a speed-dependent distance ahead along the path (not for the next
    // corner itself, which made hulls cut corners into walls and circle points inside their turning circle).
    const P = nav.path, spd = Math.abs(v.speed);
    for (let k = 0; k < 4 && nav.idx < nav.len; k++) {
      const ax = nav.idx > 0 ? P[nav.idx * 2 - 2] : nav.sx, az = nav.idx > 0 ? P[nav.idx * 2 - 1] : nav.sz;
      const bx = P[nav.idx * 2], bz = P[nav.idx * 2 + 1];
      const sx = bx - ax, sz = bz - az, sl2 = sx * sx + sz * sz;
      const t = sl2 > 1e-4 ? ((v.pos.x - ax) * sx + (v.pos.z - az) * sz) / sl2 : 1;
      const isLast = nav.idx === nav.len - 1;
      const db = hypot2(bx - v.pos.x, bz - v.pos.z);
      // Reached the point, or passed it along the segment (never turn back for a corner already rounded).
      if ((isLast ? db < a.arriveR : db < 2.5 + spd * 0.25 || t >= 1)) nav.idx++;
      else break;
    }
    if (nav.done) { c.throttle = 0; c.steer = 0; c.brake = true; return; }
    last = nav.idx === nav.len - 1;
    {
      const ax = nav.idx > 0 ? P[nav.idx * 2 - 2] : nav.sx, az = nav.idx > 0 ? P[nav.idx * 2 - 1] : nav.sz;
      const bx = P[nav.idx * 2], bz = P[nav.idx * 2 + 1];
      const sx = bx - ax, sz = bz - az, sl = hypot2(sx, sz) || 1;
      const t = clamp(((v.pos.x - ax) * sx + (v.pos.z - az) * sz) / (sl * sl), 0, 1);
      let qx = ax + sx * t, qz = az + sz * t;
      let L = clamp(4.5 + spd * 0.65, 5, 14);
      let i = nav.idx;
      for (;;) {
        const px = P[i * 2], pz = P[i * 2 + 1], rem = hypot2(px - qx, pz - qz);
        if (L <= rem || i === nav.len - 1) {
          const f = rem > 1e-3 ? Math.min(1, L / rem) : 1;
          wx = qx + (px - qx) * f; wz = qz + (pz - qz) * f;
          break;
        }
        L -= rem; qx = px; qz = pz; i++;
      }
      // The carrot must be reachable in a straight line; otherwise fall back to the path point itself.
      if (a.avoidT <= dt) a.carrotBad = !g.nav.lineClear(v.pos.x, v.pos.z, wx, wz, true);
      if (a.carrotBad) { wx = bx; wz = bz; }
      d = hypot2(P[(nav.len - 1) * 2] - v.pos.x, P[(nav.len - 1) * 2 + 1] - v.pos.z);
      // Corner ahead: the turn angle at the next path point sets a speed to be down to by the time we get there.
      a.cornerV = 99;
      if (!last) {
        // Curvature lookahead: the next three corners, each setting the speed to be down to by the time we get
        // there (a sharp bend 40 m ahead slows us now, not when we are on it).
        let ax2 = ax, az2 = az, bx2 = bx, bz2 = bz, along = hypot2(bx - v.pos.x, bz - v.pos.z);
        for (let j = nav.idx; j < Math.min(nav.len - 1, nav.idx + 3); j++) {
          const cx2 = P[j * 2 + 2], cz2 = P[j * 2 + 3];
          const ang = Math.abs(angleDelta(Math.atan2(bx2 - ax2, bz2 - az2), Math.atan2(cx2 - bx2, cz2 - bz2)));
          const vc = ang < 0.3 ? 99 : ang < 0.7 ? 10 : ang < 1.2 ? 7 : 4.5;
          a.cornerV = Math.min(a.cornerV, vc + along * 0.45);
          along += hypot2(cx2 - bx2, cz2 - bz2);
          ax2 = bx2; az2 = bz2; bx2 = cx2; bz2 = cz2;
          if (along > 70) break;
        }
      } else a.cornerV = 2.5 + d * 0.45;
      // Narrow ground: bridges and town streets are taken at a crawl / steady pace (no fishtailing into walls).
      const surf = g.map.terrain.surfAt(wx, wz);
      if (surf === 2 && !skidSteer(v)) a.cornerV = Math.min(a.cornerV, 9);
      const br = g.map.bridge;
      if (br && (wx - br.x) ** 2 + (wz - br.z) ** 2 < 45 * 45) a.cornerV = Math.min(a.cornerV, 7);
      a.carrotX = wx; a.carrotZ = wz;
    }
  }
  // Context steering (10 Hz): pick the clearest heading near the path direction.
  const want = Math.atan2(wx - v.pos.x, wz - v.pos.z);
  a.avoidT -= dt;
  if (a.avoidT <= 0) { a.avoidT = 0.1; avoid(a, v, want); }
  if (a.boxedIn && a.reverseTimer <= 0) { a.reverseTimer = 1.4; a.reverseSteer = a.escapeSide; a.boxedIn = false; }
  const err = angleDelta(v.yaw, a.avoidYaw);
  const skid = v.def.maxSteer === 0;
  // Backing out that gets nowhere either (blocked behind as well as ahead): after 5 s of reversing without making
  // 1.5 m, no more reversing for 4 s — try forward the other way round, and count it as a stuck repeat so the
  // jam marking / sideways detour below take over (it used to reverse into the obstacle behind for minutes).
  if (a.noRevUntil > g.time) a.reverseTimer = 0;
  if (a.reverseTimer > 0) {
    if (!(a.revT > 0) || g.time - a.revLast > 3 || hypot2(v.pos.x - a.revX, v.pos.z - a.revZ) > 1.5) { a.revT = 0.001; a.revX = v.pos.x; a.revZ = v.pos.z; }
    a.revT += dt; a.revLast = g.time;
    if (a.revT > 5) {
      a.revT = 0; a.reverseTimer = 0; a.noRevUntil = g.time + 4; a.boxedIn = false;
      a.escapeSide = -(a.escapeSide || 1); a.stuckRepeat = (a.stuckRepeat || 0) + 1; a.revGiveUps = (a.revGiveUps || 0) + 1;
      a.stuckX = v.pos.x; a.stuckZ = v.pos.z; a.stuckGoalX = a.driveX; a.stuckGoalZ = a.driveZ; a.stuckAt = g.time;
      callTow(a, v, g);
    }
  }
  if (a.reverseTimer > 0) {
    a.reverseTimer -= dt;
    c.throttle = -0.9;
    // Back out turning the nose toward the clearer side.
    // Reversing flips the turn (wheels and skid-steer alike): negative input swings the nose toward +side.
    c.steer = -a.reverseSteer * (skid ? 0.6 : 0.9);
    return;
  }
  // Three-point turn: a wheeled vehicle whose way lies well behind it backs up swinging its nose round,
  // instead of a wide forward circle that runs it into whatever is beside it (parks, streets, gates).
  if (!skid) {
    const wantErr = angleDelta(v.yaw, want);
    if (a.turnRev <= 0 && Math.abs(wantErr) > 1.75 && Math.abs(v.speed) < 4 && !a.pursuit && rearClear(a, v)) {
      a.turnRev = 2.6; a.turnSide = wantErr > 0 ? 1 : -1; a.kTurns++;
    }
    if (a.turnRev > 0) {
      a.turnRev -= dt;
      if (Math.abs(wantErr) < 0.8 || (a.turnRev < 2.2 && !rearClear(a, v))) a.turnRev = 0;
      else {
        c.throttle = v.speed > 1 ? 0 : -0.75; c.brake = v.speed > 1;
        c.steer = -a.turnSide;
        a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z;
        return;
      }
    }
  }
  // Damped steering: proportional on the heading error, a derivative term on the hull's own yaw rate (so it does
  // not swing past the heading and back), and a slew limit on the wheel itself (no twitching between avoidance picks).
  const yawRate = a.lastYaw === undefined ? 0 : angleDelta(a.lastYaw, v.yaw) / Math.max(dt, 1e-3);
  a.lastYaw = v.yaw;
  const steerWant = clamp(err * 1.7 - yawRate * (skid ? 0.22 : 0.32), -1, 1);
  const slew = (skid ? 4 : 3.2) * dt;
  a.steerOut = (a.steerOut || 0) + clamp(steerWant - (a.steerOut || 0), -slew, slew);
  c.steer = a.steerOut;
  if (skid) c.throttle = Math.abs(err) > 0.7 ? 0.12 : clamp(1.1 - Math.abs(err), 0.3, 1);
  else {
    // Ease off for sharp steering; bots keep to a speed at which they can still dodge rocks and trees.
    c.throttle = Math.abs(err) > 0.5 && v.speed > 9 ? 0 : clamp(1.05 - Math.abs(err) * 0.6, 0.35, 1);
    if (v.speed > 16) c.throttle = 0;
  }
  // Velocity-scaled turn braking: the sharper the turn still to make, the lower the speed it can be made at
  // (trucks and APCs no longer run wide off a bend into the ditch).
  if (!skid) {
    const turnV = 4 + 13 * clamp(1 - Math.abs(err) / 0.9, 0, 1);
    if (v.speed > turnV) { c.throttle = 0; if (v.speed > turnV + 2.5) c.brake = true; }
    // Pulling away on full lock: the eased-off 0.35 throttle could not get a heavy truck rolling with its wheels
    // scrubbing sideways (it sat at 0.2 m/s until the stuck reflex reversed it); power through to walking pace.
    if (Math.abs(v.speed) < 1 && c.throttle > 0.2 && c.throttle < 0.65) c.throttle = 0.65;
  }
  // Under 1.5 m/s with the drive in: full lock scrubs the tyres sideways and a grade takes the rest; 0.65 left heavy
  // hulls crawling at 0.4 m/s (called stuck). Nose up a slope or on full lock, give it the power to get rolling.
  if (Math.abs(v.speed) < 1.5 && c.throttle > 0.2 && !c.brake) {
    const nosePitch = v.quat ? 2 * (v.quat.w * v.quat.x - v.quat.y * v.quat.z) : 0;
    if (Math.abs(c.steer) > 0.7 || Math.abs(nosePitch) > 0.08) c.throttle = Math.max(c.throttle, 0.95);
  }
  // Slow for the next corner / the stop at the end of the path.
  if (!a.pursuit && a.detourUntil <= g.time && v.speed > a.cornerV) { c.throttle = 0; if (v.speed > a.cornerV + 3) c.brake = true; }
  // Convoy speed matching / caution caps.
  if (v.speed > a.speedCap) c.throttle = Math.min(c.throttle, 0);
  // Slow for what is ahead on the chosen heading; brake hard for something very close.
  if (a.clearAhead < 9) {
    c.throttle = Math.min(c.throttle, Math.max(0.15, a.clearAhead / 9));
    if (a.clearAhead < 3.5 && v.speed > 3) { c.throttle = 0; c.brake = true; }
  }
  // Stopping distance: never faster than it can stop in the clear distance ahead (≈4.5 m/s² of braking).
  const stopD = v.speed * v.speed / 9 + 2.5;
  if (v.speed > 2 && a.clearAhead < stopD + 2) { c.throttle = 0; if (a.clearAhead < stopD) c.brake = true; }
  // Rough ground ahead (a bank, a ditch, a drop): slow down before reaching it instead of slamming into it.
  if (v.speed > 6) {
    const run = v.def.half[2] + v.speed * 1.2, T = g.map.terrain;
    const lx = v.pos.x + Math.sin(v.yaw) * run, lz = v.pos.z + Math.cos(v.yaw) * run;
    const mx = v.pos.x + Math.sin(v.yaw) * run * 0.5, mz = v.pos.z + Math.cos(v.yaw) * run * 0.5;
    const h0 = T.height(v.pos.x, v.pos.z), h1 = T.height(mx, mz), h2 = T.height(lx, lz);
    const bump = Math.abs(h2 - 2 * h1 + h0), grade = Math.abs(h2 - h0) / run;
    if (bump > 0.6 || grade > 0.3) { c.throttle = 0; if (v.speed > 8) c.brake = true; }
  }
  // Whiskers: something solid right ahead and we are not getting anywhere: back out turning (a three-point turn
  // for wheels) now, rather than grinding forward until the stuck timer notices.
  if (a.clearAhead < 3 && Math.abs(v.speed) < 0.8 && c.throttle > 0.2 && a.reverseTimer <= 0) {
    a.whiskerT = (a.whiskerT || 0) + dt;
    if (a.whiskerT > 1.2) {
      a.whiskerT = 0; a.reverseTimer = 1.6; a.reverseSteer = a.escapeSide; a.whiskerRecover = (a.whiskerRecover || 0) + 1;
      a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z;
    }
  } else a.whiskerT = 0;
  // Stuck detection by progress, not speed: a hull grinding against an obstacle
  // can creep at walking pace forever without getting anywhere.
  // On a tow rope, pulling: slow going is the job, not a jam (no reversing out, no detours).
  if (a.towHooked) { a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z; }
  // (telemetry probe: the last ~3.5 s of driving, attached to a stuck event)
  if (g._stuckLog && (a._lastSp || 0) > 0.8 && v.speed < -0.8 && g._bumps && g._bumps.length < 300) {
    // (probe: what the hull just bounced off)
    const W = g.physics.world, seen = [];
    for (let ci = 0; ci < v.body.numColliders(); ci++) {
      W.contactPairsWith(v.body.collider(ci), (o) => {
        const ud = g.physics.userData.get(o.handle), r = ud && ud.ref;
        const nm = ud ? `${ud.kind}:${r && (r.type || (r.def && r.def.type) || r.kind) || '?'}` : (o.parent() ? 'body?' : `static:${o.shape && o.shape.type}`);
        if (!seen.includes(nm)) seen.push(nm);
      });
    }
    g._bumps.push({ ty: v.def.type, x: +v.pos.x.toFixed(1), z: +v.pos.z.toFixed(1), yaw: +v.yaw.toFixed(2), sp0: +a._lastSp.toFixed(1), with: seen.join(' ') });
  }
  if (g._stuckLog) a._lastSp = v.speed;
  if (g._stuckLog && g.time - (a._histT || 0) >= 0.25) {
    a._histT = g.time; const H = a._hist || (a._hist = []);
    H.push(`${v.pos.x.toFixed(1)},${v.pos.z.toFixed(1)} y${v.yaw.toFixed(2)} s${v.speed.toFixed(1)} t${c.throttle.toFixed(2)} st${c.steer.toFixed(2)}${c.brake ? ' B' : ''}${a.reverseTimer > 0 ? ' R' : ''}${a.turnRev > 0 ? ' TR' : ''}${a.detourUntil > g.time ? ' D' : ''} ca${(a.clearAhead || 0).toFixed(0)}`);
    if (H.length > 14) H.shift();
  }
  // Distance actually driven in the window (|speed|·dt), next to the displacement: a hull pulling away slowly at
  // full lock after backing out covers ~2.4 m in 3 s — under the displacement threshold, so it was called stuck,
  // reversed again, and looped there for minutes (the largest share of "stuck" events). Stuck = the wheels are
  // turning (throttle) but the hull is not moving; circling round a point it cannot reach is a re-plan, not a reverse.
  if (a.stuck === 0) a.stuckPath = 0;
  a.stuck += dt;
  a.stuckPath = (a.stuckPath || 0) + Math.abs(v.speed) * dt;
  // Rocking on the spot (a little forward, a little back, a turn of the tracks) never looked stuck in any one window
  // of 3 s: 20 s of trying to drive inside 5 m is.
  if (hypot2(v.pos.x - a.wedgeX, v.pos.z - a.wedgeZ) < 5) a.wedgeT += dt;
  else { a.wedgeX = v.pos.x; a.wedgeZ = v.pos.z; a.wedgeT = 0; }
  if (a.stuck > 3) {
    const moved = hypot2(v.pos.x - a.progressX, v.pos.z - a.progressZ), crawled = a.stuckPath;
    const wedged = a.wedgeT > 20 && moved < 5;
    if (wedged) a.wedgeT = 0;
    if (!wedged && moved < 2.5 && crawled > 9) { nav.len = 0; a.repath = 0; a.orbits = (a.orbits || 0) + 1; }
    // (a mobility kill is not a jam: no drive to reverse with; the orchestrator's recovery tows it)
    else if ((wedged || (moved < 2.5 && c.throttle > 0.2 && crawled < 1.5)) && !(v.mobility <= 0.05)) {
      a.lastStuckCause = stuckCause(a, v, g);
      a.reverseTimer = 1.7; a.reverseSteer = a.escapeSide; a.stuckTotal++; a.stuckEvents = (a.stuckEvents || 0) + 1; nav.len = 0; a.repath = 0;
      makeWay(a, v);
      // Same spot again? Count repeats.
      a.stuckRepeat = hypot2(v.pos.x - a.stuckX, v.pos.z - a.stuckZ) < 12 ? a.stuckRepeat + 1 : 1;
      a.stuckX = v.pos.x; a.stuckZ = v.pos.z; a.stuckGoalX = a.driveX; a.stuckGoalZ = a.driveZ; a.stuckAt = g.time;
      callTow(a, v, g);
      // Never retry the same move blindly: mark the spot just ahead as an obstacle for route planning for a
      // while, so the re-plan goes round whatever is there (it is in nobody's map: debris, a hull, a crowd).
      if (a.stuckRepeat >= 2) {
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), ahead = v.def.half[2] + 2.5;
        g.nav.setDyn(JAM_KEY + v.id, v.pos.x + fx * ahead, v.pos.z + fz * ahead, v.yaw, v.def.half[0] + 1, 2.2, g.time + 25);
        a.jamReroutes++;
      }
      // Third time here: swing out sideways to an open point before re-planning.
      if (a.stuckRepeat >= 3) {
        const side = a.stuckRepeat % 2 ? 1 : -1, yaw = Math.atan2(a.driveX - v.pos.x, a.driveZ - v.pos.z) + side * 1.9;
        for (let k = 0; k < 6; k++) {
          const r = 22 + k * 5, x = v.pos.x + Math.sin(yaw + k * 0.3 * side) * r, z = v.pos.z + Math.cos(yaw + k * 0.3 * side) * r;
          if (!g.nav.blocked(x, z, true) && g.nav.lineClear(v.pos.x, v.pos.z, x, z, true)) { a.detourX = x; a.detourZ = z; a.detourUntil = g.time + 9; break; }
        }
      }
    } else if (moved > 15) { a.stuckTotal = Math.max(0, a.stuckTotal - 0.5); a.stuckRepeat = 0; }
    a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z; a.progressYaw = v.yaw;
  }
}

/**
 * Recovery driving (orchestrator ctlTow / ctlRecovered): straight and slow, no stuck reflexes. `back`: reversing
 * toward (x, z) with the nose pointing away (backing up to a hull, or pulling on the front hooks); `hold`: standing
 * on the brakes with the rope on (waiting for the other towers).
 */
function towDrive(a, v) {
  const T = a.towDrive, c = v.controls;
  a.stuck = 0; a.progressX = v.pos.x; a.progressZ = v.pos.z; a.reverseTimer = 0; a.turnRev = 0;
  if (T.hold) { c.throttle = 0; c.steer = 0; c.brake = true; return; }
  const skid = v.def.maxSteer === 0, dx = T.x - v.pos.x, dz = T.z - v.pos.z;
  c.brake = false;
  if (T.back) {
    // Reversing flips the turn: negative input swings the nose toward +side.
    const err = angleDelta(v.yaw, Math.atan2(-dx, -dz));
    c.steer = -clamp(err * 1.6, -1, 1);
    c.throttle = -v.speed < T.cap ? -(Math.abs(err) > 1 ? 0.5 : T.thr) : 0;
  } else {
    const err = angleDelta(v.yaw, Math.atan2(dx, dz));
    c.steer = clamp(err * 1.7, -1, 1);
    c.throttle = v.speed < T.cap ? (skid && Math.abs(err) > 0.7 ? 0.25 : Math.abs(err) > 1.2 ? 0.5 : T.thr) : 0;
  }
}

/**
 * Bellied in a trench, or stuck at the same spot a third time: call for a tow. The orchestrator sends tow-capable
 * friendlies heavy enough for this hull, and calls them off if it gets itself out first (idempotent per hull).
 */
function callTow(a, v, g) {
  const N = g.nav, O = g.ai && g.ai.orchestrator;
  if (!O || !O.requestRecovery || v.def.kind !== 'ground' || v.isAircraft) return;
  const inTrench = N.trench && N.trench[N.toCell(v.pos.z) * N.n + N.toCell(v.pos.x)];
  if (a.stuckRepeat >= 3 || (inTrench && a.stuckRepeat >= 2)) O.requestRecovery(v, 0);
}

/** What a stuck hull is stuck on (telemetry: air-ledger ground.byCause). */
/** (telemetry probe) What a hull's colliders are touching: kind:type, with the contact normal's height for terrain. */
function contactsOf(v, g) {
  const W = g.physics.world, seen = [];
  for (let ci = 0; ci < v.body.numColliders(); ci++) {
    W.contactPairsWith(v.body.collider(ci), (o) => {
      const ud = g.physics.userData.get(o.handle), r = ud && ud.ref;
      const nm = ud ? `${ud.kind}:${r && (r.type || (r.def && r.def.type) || r.kind) || '?'}` : (o.parent() ? 'body?' : `static:${o.shape && o.shape.type}`);
      if (!seen.includes(nm)) seen.push(nm);
    });
  }
  return seen.join(' ');
}

/** (telemetry probe) Trench cells within r metres. */
function trenchNear(N, x, z, r) {
  if (!N.trench) return 0;
  let n = 0;
  for (let dz = -r; dz <= r; dz += N.cell) for (let dx = -r; dx <= r; dx += N.cell) { const i = N.toCell(z + dz) * N.n + N.toCell(x + dx); if (N.trench[i]) n++; }
  return n;
}

function stuckCause(a, v, g) {
  const N = g.nav, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), h = v.def.half[2];
  if (g._stuckLog && g._stuckLog.length < 4000) {
    const d = hypot2(a.driveX - v.pos.x, a.driveZ - v.pos.z);
    g._stuckLog.push({ id: v.id, ty: v.def.type, x: +v.pos.x.toFixed(1), z: +v.pos.z.toFixed(1), t: +g.time.toFixed(1), sp: +v.speed.toFixed(2), dYaw: a.progressYaw === undefined ? null : +angleDelta(a.progressYaw, v.yaw).toFixed(2),
      drv: +d.toFixed(1), mob: +(v.mobility ?? 1).toFixed(2), hit: contactsOf(v, g), trN: trenchNear(g.nav, v.pos.x, v.pos.z, 8), thr: +v.controls.throttle.toFixed(2), st: +v.controls.steer.toFixed(2), rev: a.reverseTimer > 0, tr: a.turnRev > 0, ca: +(a.clearAhead || 0).toFixed(1), nav: a.nav ? a.nav.len : -1, rep: a.stuckRepeat, det: a.detourUntil > g.time, hist: g._stuckLog.length < 80 && a._hist ? a._hist.slice() : null, drvP: `${(a.driveX || 0).toFixed(0)},${(a.driveZ || 0).toFixed(0)}`, gr: v.grounded, slope: +(Math.abs(g.map.terrain.height(v.pos.x + fx * (h + 2), v.pos.z + fz * (h + 2)) - g.map.terrain.height(v.pos.x, v.pos.z))).toFixed(2), tilt: +(v.quat ? 1 - 2 * (v.quat.x * v.quat.x + v.quat.z * v.quat.z) : 1).toFixed(2) });
  }
  if (N.trench && N.trench[N.toCell(v.pos.z) * N.n + N.toCell(v.pos.x)]) return 'trench';
  for (const o of g.vehicles.list) {
    if (o === v || !o.alive || o.cargoOf) continue;
    const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z, d = hypot2(dx, dz);
    if (d < h + o.def.half[2] + 4 && (dx * fx + dz * fz) > -1) return o.isAircraft ? 'aircraft' : 'vehicle';
  }
  const ax = v.pos.x + fx * (h + 2), az = v.pos.z + fz * (h + 2);
  if (N.blocked(ax, az, true)) return 'static';
  const T = g.map.terrain, grade = Math.abs(T.height(ax, az) - T.height(v.pos.x, v.pos.z)) / (h + 2);
  if (grade > 0.3) return 'slope';
  if (T.height(v.pos.x, v.pos.z) < 0.6) return 'water';
  let inf = 0;
  for (const s of g.soldiers) if (s.alive && !s.vehicle && (s.pos.x - ax) ** 2 + (s.pos.z - az) ** 2 < 16) inf++;
  if (inf) return 'infantry';
  if (a.reverseTimer > 0 || a.turnRev > 0) return 'manoeuvre';
  return 'unknown';
}

function skidSteer(v) { return v.def.maxSteer === 0; }

/** Bridge chokepoint (MM1 flow): true while this hull should wait at the bridge end for oncoming traffic. */
function bridgeYield(a, v, g) {
  const br = g.map.bridge;
  if (!br || (Math.abs(v.speed) < 0.5 && !(a.bridgeWaitSince > 0))) { a.bridgeWaitSince = 0; return false; }
  const dx0 = v.pos.x - br.x, dz0 = v.pos.z - br.z;
  if (dx0 * dx0 + dz0 * dz0 > 90 * 90) { a.bridgeWaitSince = 0; return false; }
  const b = g.map.buildings[br.building];
  if (!b || b.state >= 2) return false;
  const c = Math.cos(b.rot), sn = Math.sin(b.rot), L = b.d / 2, hw = b.w / 2;
  const lz = dx0 * sn + dz0 * c, lx = dx0 * c - dz0 * sn;
  // Approaching an end (outside the deck, within 25 m of it, in line with it) and heading onto it.
  const ax = Math.sin(v.yaw) * sn + Math.cos(v.yaw) * c, dir = v.speed < -0.3 ? -1 : 1;
  const toward = -Math.sign(lz) * ax * dir > 0.5;
  if (Math.abs(lz) < L || Math.abs(lz) > L + 25 || Math.abs(lx) > hw + 4 || !toward) { a.bridgeWaitSince = 0; return false; }
  for (const o of g.vehicles.list) {
    if (o === v || !o.alive || o.isAircraft || Math.abs(o.speed) < 0.5) continue;
    const ox = o.pos.x - br.x, oz = o.pos.z - br.z, olz = ox * sn + oz * c;
    if (Math.abs(olz) > L + 2 || Math.abs(ox * c - oz * sn) > hw + 1) continue;
    // Oncoming (axial velocity toward our end) and too wide to pass side by side.
    const oax = (Math.sin(o.yaw) * sn + Math.cos(o.yaw) * c) * (Math.sign(o.speed) || 1);
    if (oax * Math.sign(lz) <= 0.3) continue;
    if (v.def.half[0] + o.def.half[0] + 0.8 < hw) continue;
    if (!(a.bridgeWaitSince > 0)) { a.bridgeWaitSince = g.time; if (g.navStats) g.navStats.bridgeYields = (g.navStats.bridgeYields || 0) + 1; }
    if (g.time - a.bridgeWaitSince > 10) { if (g.navStats && g.time - a.bridgeWaitSince < 10.2) g.navStats.bridgeYieldTimeouts = (g.navStats.bridgeYieldTimeouts || 0) + 1; return false; }
    return true;
  }
  a.bridgeWaitSince = 0;
  return false;
}

/** Free room behind the hull to back up (terrain / props / parked vehicles, then moving vehicles and friends). */
function rearClear(a, v) {
  const g = a.game, bx = -Math.sin(v.yaw), bz = -Math.cos(v.yaw), h = v.def.half[2];
  for (const d of [2, 4.5]) if (g.nav.blocked(v.pos.x + bx * (h + d), v.pos.z + bz * (h + d), true)) return false;
  for (const o of g.vehicles.list) {
    if (o === v || !(o.alive || o.wreckTimer > 0)) continue;
    const ox = o.pos.x - v.pos.x, oz = o.pos.z - v.pos.z, al = ox * bx + oz * bz;
    if (al > 0 && al < h + o.def.half[2] + 5 && Math.abs(ox * bz - oz * bx) < v.def.half[0] + o.def.half[0] + 0.8) return false;
  }
  return true;
}

/**
 * A stuck vehicle with a friendly vehicle parked or holding right in front of it asks that one to pull 9 m
 * aside (away from the stuck vehicle's way) for a few seconds: vehicle parks and gates used to jam.
 */
function makeWay(a, v) {
  const g = a.game, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  let best = null, bd = 9;
  for (const o of g.vehicles.list) {
    if (o === v || !o.alive || o.team !== v.team || o.def.kind !== 'ground' || o.def.static || Math.abs(o.speed) > 1) continue;
    const ox = o.pos.x - v.pos.x, oz = o.pos.z - v.pos.z, d = hypot2(ox, oz) - o.def.half[2] - v.def.half[2];
    if (d > bd || ox * fx + oz * fz < 0) continue;
    const oa = o.driver && o.driver.ai;
    if (!oa || o.driver.isPlayer) continue;
    bd = d; best = o;
  }
  if (!best) return;
  const oa = best.driver.ai;
  // Sideways relative to our heading, to the side the blocker already sits on.
  const side = (best.pos.x - v.pos.x) * fz - (best.pos.z - v.pos.z) * fx > 0 ? 1 : -1;
  for (let k = 0; k < 2; k++) {
    const sd = k ? -side : side, x = best.pos.x + fz * 9 * sd, z = best.pos.z - fx * 9 * sd;
    if (g.nav.blocked(x, z, true)) continue;
    oa.yieldX = x; oa.yieldZ = z; oa.yieldUntil = g.time + 5;
    if (g.navStats) g.navStats.vehicleYields = (g.navStats.vehicleYields || 0) + 1;
    return;
  }
}

/** How far over a roof a helicopter passes (m), and the seconds of flight ahead it looks for one. */
const ROOF_CLEAR = 9, ROOF_AHEAD = [0.8, 1.6, 2.4, 3.2, 4, 4.8];
/** Top of the highest thing standing under the next seconds of flight. */
function roofAhead(physics, terrain, p, lv) {
  let top = -1e9;
  for (let i = 0, ss = ROOF_AHEAD; i < ss.length; i++) { const s = ss[i];
    const x = p.x + lv.x * s, z = p.z + lv.z * s, g = Math.max(terrain.height(x, z), 0), d = physics.obstacleAlong(x, g + 60, z, 0, -1, 0, 57);
    if (d < 57) top = Math.max(top, g + 60 - d);
  }
  return top;
}

/**
 * Helicopter autopilot: terrain-following altitude hold, velocity-vector
 * guidance toward the destination, an orbit on station, attack runs on
 * visible targets, and a controlled landing when `heliLand` is set.
 * @param {import('../entities/ai-agent.js').AIAgent} a
 * @param {import('../entities/vehicle.js').Vehicle} v
 */
export function flyHeli(a, v, dt) {
  const c = v.controls, p = v.pos, terrain = a.game.map.terrain;
  const lv = v.vel;
  const ground = Math.max(terrain.height(p.x, p.z), 0);
  const agl = v.altitude;
  const heading = v.yaw;
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const speed = hypot2(lv.x, lv.z);
  const dx = a.driveX - p.x, dz = a.driveZ - p.z;
  const dist = hypot2(dx, dz) || 1;

  if (a.heliHover) {
    // Station keeping over a point at a fixed height (fast-rope): gentle approach, damped altitude hold.
    a.landed = false;
    let vx = 0, vz = 0;
    if (dist > 1.5) { const s = Math.min(10, dist * 0.45); vx = (dx / dist) * s; vz = (dz / dist) * s; }
    c.collective = clamp((ground + a.heliAlt + v.def.ride - p.y) * 0.25 - lv.y * 0.3, -1, 1);
    const ex = vx - lv.x, ez = vz - lv.z;
    c.pitch = clamp((ex * fx + ez * fz) * 0.14, -1, 1);
    c.roll = clamp((ex * -fz + ez * fx) * 0.14, -1, 1);
    c.yaw = 0;
    return;
  }
  if (a.heliLand) {
    // Slide over the landing point, then descend gently.
    // (onto a ship's pad under way: the approach is flown relative to the moving deck, naval-air.js)
    const pv = a.padVel, pvx = pv ? pv.x : 0, pvz = pv ? pv.z : 0;
    let vx = pvx, vz = pvz;
    if (dist > 2 && agl > 3) { const s = Math.min(14, dist * 0.35); vx += (dx / dist) * s; vz += (dz / dist) * s; }
    c.collective = dist > 25 ? clamp((ground + 25 - p.y) * 0.2, -1, 1) : agl > 10 ? -0.7 : agl > 2.5 ? -0.35 : -0.2;
    const ex = vx - lv.x, ez = vz - lv.z;
    c.pitch = clamp((ex * fx + ez * fz) * 0.12, -1, 1);
    c.roll = clamp((ex * -fz + ez * fx) * 0.12, -1, 1);
    c.yaw = 0;
    a.landed = agl < 1.2 && hypot2(lv.x - pvx, lv.z - pvz) < 2;
    return;
  }
  a.landed = false;
  const time = a.game.time;
  // Missile inbound (maws.js): notch it at treetop height, flares at the right moment.
  heliDefence(a, v, a.game);
  const evading = a.evadeUntil > time;
  // Cruise height above terrain comes from the controller (nap-of-the-earth hides, pop-ups, transit);
  // a missile / radar warning drops it to treetop height for terrain masking.
  let cruise = evading ? 8 : a.heliAlt > 0 ? a.heliAlt : v.def.role === 'airlift' ? 32 : 42;
  // Inside known enemy SAM / SPAAG cover (airspace.js): nap of the earth, under the radar horizon (a radar cannot
  // hold a target below ~22 m behind the terrain), unless the controller wants a pop-up.
  const AS = a.game.airspace;
  if (AS && !evading && !(a.heliAlt > 60) && (a._asT = (a._asT || 0) + 1) % 8 === 0) a._nap = AS.threatAt(v.team, p.x, p.z, ['sam', 'spaag', 'base']) > 0.3;
  if (a._nap && !evading && cruise > 14 && dist > 120) cruise = 14;
  const ahead = Math.max(terrain.height(p.x + lv.x * 3, p.z + lv.z * 3), terrain.height(p.x + lv.x * 1.5, p.z + lv.z * 1.5));
  // Altitude hold on a smoothed target (terrain bumps no longer bob the airframe), damped by the climb rate.
  // (and over what is built there: the terrain knows no roofs, and a helicopter on its way home at 25 m flew into a hall of its base)
  if ((a._roofT = (a._roofT || 0) + 1) % 6 === 1) a._roof = speed > 6 ? roofAhead(a.game.physics, terrain, p, lv) : -1e9;
  const altWant = Math.max(Math.max(ground, ahead, 0) + cruise, a._roof + Math.min(ROOF_CLEAR, cruise * 0.35)) + v.def.ride;   // (low under the radar it stays low: 5 m over a tree)
  a.hAlt = a.hAlt === undefined || a.hAlt !== a.hAlt ? altWant : altWant > a.hAlt ? altWant : a.hAlt + (altWant - a.hAlt) * Math.min(1, dt * 0.8);
  c.collective = clamp((a.hAlt - p.y) * 0.2 - lv.y * 0.06, -1, 1);

  let vx, vz;
  if (dist > 90 || a.heliTransit) {
    const s = Math.min(34, dist * 0.3);
    vx = (dx / dist) * s; vz = (dz / dist) * s;
  } else {
    // Orbit the objective at ~60 m.
    const k = (dist - 60) * 0.25;
    vx = (-dz / dist) * 13 + (dx / dist) * k; vz = (dx / dist) * 13 + (dz / dist) * k;
  }
  // Take-off: climb out vertically before transitioning to forward flight, so the airframe and rotor clear the
  // hangars, walls and trees around the pad (a heavy-lift helicopter flew straight into its own hangar).
  if (agl < cruise - 3 && agl < 20 && !evading) { const k = clamp((agl - 5) / 14, 0, 1); vx *= k; vz *= k; }
  let desiredYaw = speed > 5 ? Math.atan2(lv.x, lv.z) : heading;
  const t = a.target;
  if (t && a.targetVisible && t.alive && v.def.role === 'heli' && a.heliAlt > 20) {
    const tx = t.pos.x - p.x, tz = t.pos.z - p.z, td = hypot2(tx, tz);
    if (td < 320) {
      desiredYaw = Math.atan2(tx, tz);
      // Attack run: close while far, slide sideways when near so the nose stays on target.
      const s = td > 150 ? 16 : 5;
      vx = (tx / td) * s + (-tz / td) * 6; vz = (tz / td) * s + (tx / td) * 6;
    }
  }
  if (evading) {
    // Notch: break perpendicular to the threat bearing (the side we are already sliding toward) at full speed.
    const side = (lv.x * Math.cos(a.evadeYaw) - lv.z * Math.sin(a.evadeYaw)) >= 0 ? 1 : -1;
    vx = Math.cos(a.evadeYaw) * side * 30; vz = -Math.sin(a.evadeYaw) * side * 30;
    desiredYaw = Math.atan2(vx, vz);
  }
  // Smooth the commanded velocity (acceleration-limited) so waypoint and mode changes do not kick the cyclic.
  if (a.hvx === undefined || a.hvx !== a.hvx) { a.hvx = lv.x; a.hvz = lv.z; }
  const maxA = (evading ? 9 : 5) * dt;
  a.hvx += clamp(vx - a.hvx, -maxA, maxA); a.hvz += clamp(vz - a.hvz, -maxA, maxA);
  // Velocity loop with damping on the airframe's own acceleration (no porpoising).
  const axh = a.hlvx === undefined ? 0 : (lv.x - a.hlvx) / Math.max(dt, 1e-3), azh = a.hlvz === undefined ? 0 : (lv.z - a.hlvz) / Math.max(dt, 1e-3);
  a.hlvx = lv.x; a.hlvz = lv.z;
  a.hax = (a.hax || 0) + (clamp(axh, -15, 15) - (a.hax || 0)) * Math.min(1, dt * 8);
  a.haz = (a.haz || 0) + (clamp(azh, -15, 15) - (a.haz || 0)) * Math.min(1, dt * 8);
  const ex = a.hvx - lv.x - a.hax * 0.35, ez = a.hvz - lv.z - a.haz * 0.35;
  c.pitch = clamp((ex * fx + ez * fz) * 0.085, -0.85, 0.85);
  c.roll = clamp((ex * -fz + ez * fx) * 0.085, -0.85, 0.85);
  if (speed > 5 && !evading && desiredYaw === Math.atan2(lv.x, lv.z)) desiredYaw = Math.atan2(a.hvx, a.hvz);
  const yawErr = angleDelta(heading, desiredYaw);
  c.yaw = clamp(yawErr * 1.3, -1, 1) * (Math.abs(yawErr) < 0.03 ? 0.5 : 1);
  // Shallow-dive rocket pass (gunship pilot with rocket pods): the altitude hold yields to a nose-down attitude
  // pointing the fixed pods at the target's lead point; pull out below 25 m or inside 160 m.
  if (!evading && t && a.targetVisible && t.alive && v.def.role === 'heli' && a.heliAlt >= 40 && !isAir(t)) {
    const rk = rocketMount(v);
    const tx = t.pos.x - p.x, tz = t.pos.z - p.z, td = hypot2(tx, tz);
    if (rk && td > 160 && td < 700 && agl > 25) {
      const tof = td / (rk.speed || 300);
      const lx = t.pos.x + (t.vel ? t.vel.x * tof : 0) - p.x, lz = t.pos.z + (t.vel ? t.vel.z * tof : 0) - p.z;
      const ly = t.pos.y + 0.5 * (rk.gravity || 0) * tof * tof - p.y, lflat = hypot2(lx, lz);
      v.forward(_f);
      const wantFy = ly / hypot2(lflat, ly);
      c.pitch = clamp((_f.y - wantFy) * 3.2, -1, 1);
      c.collective = clamp(c.collective * 0.35, -0.25, 1);
      c.yaw = clamp(angleDelta(heading, Math.atan2(lx, lz)) * 2.2, -1, 1);
      a.rocketPass = (a.rocketPass || 0) + dt;
    }
  }
}

/** Index of the pilot's forward cannon mount (not pods, bombs or missiles), or -1. */
function cannonMount(v) {
  const ms = v.def.mounts;
  for (let i = 0; i < ms.length; i++) {
    const w = v.weapons[i];
    if (ms[i].seat === 0 && ms[i].turnRate === 0 && !w.def.drop && !w.def.homing && !/rocket/.test(ms[i].weapon)) return i;
  }
  return -1;
}

/**
 * An enemy warship worth a strafing pass for this strike jet (re-chosen every few seconds): the nearest live enemy
 * ship within 4 km of the jet or of its job, when it has a cannon and nothing in the air to fight.
 */
function shipRunTarget(a, v, time) {
  const g = a.game, sys = g.ships;
  if (!sys || a.jetMode === 1 || a.jetMode === 2 || a.landRw || cannonMount(v) < 0) { a.shipT = null; return false; }
  if (time > (a.shipPick || 0)) {
    a.shipPick = time + 3;
    let best = null, bd = 4000;
    for (const s of sys.list) {
      if (!s.alive || s.sunk || s.team === v.team || s.atBerth || samUp(s)) continue;
      const d = Math.min(hypot2(s.pos.x - v.pos.x, s.pos.z - v.pos.z), a.jetX !== undefined ? hypot2(s.pos.x - a.jetX, s.pos.z - a.jetZ) : 1e9);
      if (d < bd) { bd = d; best = s; }
    }
    if (best !== a.shipT) { a.shipT = best; a.shipPass = 0; }
  }
  return !!a.shipT;
}

/** A ship with a working area-defence missile launcher (with missiles left) is no target for a gun run. */
function samUp(s) {
  for (const m of s.mounts || []) if ((m.kind === 'sam' || m.kind === 'vls') && m.hp > 0 && m.ammo > 0) return true;
  return false;
}

/** One strafing pass on ship `s`: sets the wanted direction, fires the cannon in the window; returns the throttle. */
function shipRun(a, v, s, agl, time, D) {
  const p = v.pos, dx = s.pos.x - p.x, dz = s.pos.z - p.z, flat = hypot2(dx, dz);
  // (past her: extend away, then turn in again from an angle off her beam that changes every pass)
  if (a.shipOut > time) {
    D.set(a.shipOx, 0, a.shipOz); D.y = Math.max(0.05, (Math.max(0, p.y - agl) + 320 - p.y) * 0.01);
    return 0.9;
  }
  // (run-in height for a shallow ~11° gun dive from 1.6 km)
  if (flat > 1600) { D.set(dx / flat, 0, dz / flat); D.y = Math.max(-0.3, Math.min(0.4, ((p.y - agl) + 320 - p.y) * 0.01)); return 0.85; }
  // aim point: her deck, led by her speed over the shells' time of flight, walked along her length through the pass
  const mi = cannonMount(v), w = v.weapons[mi], sp = (w && w.def.speed) || 900;
  const dist = hypot3(dx, s.pos.y + 8 - p.y, dz), tof = dist / sp, walk = Math.sin(time * 1.3 + v.id) * s.def.L * 0.3;
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  D.set(s.pos.x + s.vel.x * tof + fx * walk - p.x, s.pos.y + 8 + 0.5 * ((w && w.def.gravity) || 0) * tof * tof - p.y, s.pos.z + s.vel.z * tof + fz * walk - p.z);
  // (a shallow dive straight down the line to the aim point: no steeper than 30°)
  const hz = hypot2(D.x, D.z) || 1;
  if (-D.y > hz * 0.58) D.y = -hz * 0.58;
  if (w && flat < 1300 && flat > 260 && agl > 40) {
    v.forward(_tl3);
    const L = D.length() || 1, cos = (_tl3.x * D.x + _tl3.y * D.y + _tl3.z * D.z) / L;
    if (cos > 0.985 && w.canFire()) {
      v.getMuzzle(mi, _pos, _dir);
      _fo.vehicle = v; _fo.mount = mi; _fo.lock = null; _fo.air = null;
      a.game.combat.fire(a.s, w, _pos, _dir, 1, _fo);
      _fo.vehicle = null;
      a.shipShots = (a.shipShots || 0) + 1;
    }
  }
  // break off: low or close
  if (flat < 260 || agl < 55) {
    a.shipPass = (a.shipPass || 0) + 1;
    const off = (a.shipPass % 2 ? 1 : -1) * (0.6 + (v.id % 3) * 0.25), yw = Math.atan2(dx, dz) + off;
    a.shipOx = Math.sin(yw); a.shipOz = Math.cos(yw); a.shipOut = time + 14;
    a.jetPullUntil = time + 3;
    if (a.game.ai && a.game.ai.stats) a.game.ai.stats.shipRuns = (a.game.ai.stats.shipRuns || 0) + 1;
  }
  return 0.75;
}
const _tl3 = new THREE.Vector3();

/** Keeps an attack dive between 20° and 30° below the horizon (shallower if the geometry allows no more). */
function diveLimit(D, flat) {
  if (D.y >= 0 || flat < 1) return;
  const ang = Math.atan2(-D.y, flat);
  if (ang > 0.52) D.y = -Math.tan(0.52) * flat;
  else if (ang < 0.35 && flat > 400) D.y = -Math.tan(0.35) * flat;
}

/** The pilot's fixed forward weapon (rockets / cannon / bombs) used to aim the dive. */
function fixedGun(v) {
  const ms = v.def.mounts;
  for (let i = 0; i < ms.length; i++) if (ms[i].seat === 0 && ms[i].turnRate === 0 && !v.weapons[i].def.drop && !v.weapons[i].def.homing) return v.weapons[i].def;
  return null;
}

/** The pilot's fixed rocket pods, if the aircraft has any (weapon def). */
function rocketMount(v) {
  const ms = v.def.mounts;
  for (let i = 0; i < ms.length; i++) if (ms[i].seat === 0 && ms[i].turnRate === 0 && /rocket/.test(ms[i].weapon)) return v.weapons[i].def;
  return null;
}

/**
 * Fixed-wing autopilot. On the runway: full power, hold the centreline and
 * rotate at take-off speed. In the air it steers toward a desired direction
 * with bank-to-turn (roll the target into the lift plane, then pull), keeps
 * clear of terrain and the edge of the map, and flies:
 *   - intercepts against aircraft (fighters),
 *   - dive attacks with a pull-out on ground targets (strike jets),
 *   - otherwise a racetrack orbit over the squad objective.
 * @param {import('../entities/ai-agent.js').AIAgent} a
 * @param {import('../entities/vehicle.js').Vehicle} v
 */
export function flyJet(a, v, dt) {
  const c = v.controls, p = v.pos, g = a.game, terrain = g.map.terrain, fl = v.def.flight;
  const time = g.time;
  const speed = v.airspeed;
  v.forward(_f);
  _u.set(0, 1, 0).applyQuaternion(v.quat);
  _l.set(1, 0, 0).applyQuaternion(v.quat);

  // Under tow (ground crew): the tug has it.
  if (a.tug && tugStep(a, v, dt)) return;
  // On a carrier's flight deck: taxiing itself along the deck lines (naval-air.js).
  if (v.deckTaxi && g.navalAir && g.navalAir.taxiDrive(v, a, c, dt)) return;
  // At the hold point / in the preps box waiting for the deck: brakes on, engines at idle (the launch has it then).
  if (v.navLaunch && !v.deckTaxi && v.navLaunch.phase < 1 && v.grounded > 0) { c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; c.roll = 0; return; }
  // On a carrier deck otherwise (parked, turned round, waiting for the deck crew): no rolling on its own — a take-off
  // run from a parking spot went off the bow. The deck crew sends it to the preps box (naval-air).
  if (v.navShip && !v.deckTaxi && !v.navLaunch && !a.landRw && v.grounded > 0 && v.altitude < 3 && g.navalAir && g.navalAir.onOwnDeck(v)) { c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; c.roll = 0; return; }
  // Held on the ground (boarding, loading, waiting for a job): engines idle, brakes on.
  if (a.jetHold && v.grounded > 0) { c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; c.roll = 0; return; }
  // Bounced on touchdown: power off, wings level, let it settle (a real go-around only if it is well up again).
  if (a.landRw && (a.landPhase === 'roll' || a.landPhase === 'taxi') && v.grounded === 0) {
    if (v.altitude > 12) { a.landPhase = 'gate'; }
    else { c.throttle = 0; c.roll = 0; c.pitch = 0.05; c.yaw = 0; c.brake = true; return; }
  }
  // Landing roll-out and taxi (runway landings: own base, friendly airstrips).
  if (a.landRw && v.grounded > 0 && v.altitude < 1.5 && (a.landPhase === 'final' || a.landPhase === 'roll' || a.landPhase === 'taxi')) {
    const rw = a.landRw;
    c.pitch = 0; c.roll = 0;
    if (a.landPhase !== 'taxi') {
      a.landPhase = 'roll';
      c.throttle = 0; c.brake = true;
      c.yaw = clamp(angleDelta(v.yaw, a.landYaw) * 2.5, -1, 1);
      // (on a carrier: the speed over her deck, not through the water)
      if ((rw.carrier && g.navalAir ? g.navalAir.deckSpeed(v) : Math.abs(v.speed)) < 2.5) a.landPhase = 'taxi';
      return;
    }
    // Lining up on a spot with a given heading (a transport onto its loading point): pivot round on the brakes and a
    // trickle of power until the nose points down the line, then creep forward onto the spot and stop.
    if (a.lineUp) {
      const L = a.lineUp, herr = angleDelta(v.yaw, L.yaw), fx = Math.sin(L.yaw), fz = Math.cos(L.yaw);
      const ax = L.x - p.x, az = L.z - p.z, ahead = ax * fx + az * fz, lat = ax * fz - az * fx;
      if (Math.abs(herr) > 0.06 && ahead > 1.5) {
        c.brake = Math.abs(v.speed) > 1; c.throttle = Math.abs(v.speed) < 0.8 ? 0.07 : 0; c.yaw = Math.sign(herr);
      } else if (ahead > 1.2) {
        c.yaw = clamp(herr * 3 - lat * 0.15, -1, 1);
        c.throttle = Math.abs(v.speed) < Math.min(3, 0.6 + ahead * 0.3) ? 0.3 : 0; c.brake = Math.abs(v.speed) > 3.5;
      } else { c.throttle = 0; c.brake = true; c.yaw = 0; if (Math.abs(v.speed) < 0.3) a.landed = true; }
      return;
    }
    // Taxi to the stand (parking spot or unloading point) at walking pace, nose wheel steering.
    const dx = a.taxiX - p.x, dz = a.taxiZ - p.z, d = hypot2(dx, dz);
    if (d < 9) { c.throttle = 0; c.brake = true; c.yaw = 0; a.landed = true; return; }
    // Strict taxi line: with a planned route the aircraft tracks a smooth centreline through all of its points
    // (pure pursuit, short look-ahead) instead of cutting corners between them, and slows right down when it drifts.
    const line = taxiLineFor(a, p);
    let sx = a.taxiX, sz = a.taxiZ, xte = 0;
    if (line) { xte = taxiPursuit(a, line, p, 5 + Math.abs(v.speed) * 0.8, _tl); sx = _tl[0]; sz = _tl[1]; }
    if (detourTarget(a, v, _tl)) { sx = _tl[0]; sz = _tl[1]; xte = 0; }
    const err = angleDelta(v.yaw, Math.atan2(sx - p.x, sz - p.z));
    c.yaw = clamp(err * 2.2, -1, 1);
    // Clear the runway briskly (a landed jet crawling along the strip sent the next one round again and again);
    // slow down for turns and once off the strip.
    const rwl = a.landRw, onRw = rwl && Math.abs((p.x - rwl.x0) * -rwl.dz + (p.z - rwl.z0) * rwl.dx) < 16;
    const vmax = Math.abs(err) > 0.6 || xte > 3 ? 2.5 : onRw && d > 40 ? 11 : 5;
    c.throttle = Math.abs(v.speed) < 1 ? 0.4 : Math.abs(v.speed) < vmax ? (onRw ? 0.4 : 0.24) : 0;
    c.brake = Math.abs(v.speed) > vmax + 1.5;
    a.landed = false;
    return;
  }
  if (v.grounded > 0 && v.altitude < 1.5) {
    a._onGear = true;
    c.throttle = 1;
    c.roll = 0;
    c.brake = false; // (left on from the stand / the loading point)
    // The runway it stands on (its own base, or an airstrip it landed at), in the direction it is facing.
    let rw = null, bd = 1e12;
    for (let i = 0, rs = g.map.runways; i < rs.length; i++) { const r = rs[i];
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2, d = (cx - p.x) ** 2 + (cz - p.z) ** 2;
      if (d < bd) { bd = d; rw = r; }
    }
    if (rw && bd > (rw.len * 0.6 + 80) ** 2) rw = null;
    // Taxi out: from the hangar straight out to the taxiway, along it, a shallow merge onto the runway and along
    // the centreline until lined up; only then the take-off roll (it never runs through parked aircraft, and a
    // weak nose wheel never has to make a sharp turn onto the strip). Waypoints are planned once per departure.
    if (rw && a.landPhase === '' && !a.landRw) {
      const along = (p.x - rw.x0) * rw.dx + (p.z - rw.z0) * rw.dz, lat = (p.x - rw.x0) * -rw.dz + (p.z - rw.z0) * rw.dx;
      const at = (al, la) => ({ x: rw.x0 + rw.dx * clamp(al, 15, rw.len - 15) - rw.dz * la, z: rw.z0 + rw.dz * clamp(al, 15, rw.len - 15) + rw.dx * la });
      // At the stand: the tower sequences start-ups (two taxiing out per side at a time, spaced).
      if (!a.depart && Math.abs(v.speed) < 1.5 && g.atc && rw.team === v.team && hypot2(p.x - v.spawn.x, p.z - v.spawn.z) < 25
        && !g.atc.mayStart(v, v.weapons.some((w) => w.def.homing === 'air') && !!a.target)) { c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; return; }
      if (!a.depart && Math.abs(v.speed) < 1.5 && Math.abs(lat) > 4 && along > -30 && along < rw.len + 30) {
        // Departures are sequenced by the tower (air-traffic.js): the request goes in now; the aircraft taxis out to
        // the hold-short point on its own and needs the clearance only to enter the runway (below). Taxiing under
        // the clearance serialised every taxi-out behind the one runway slot (~1 departure a minute).
        const cleared0 = g.atc ? g.atc.mayDepart(v, Math.abs(lat) < 16) : true;
        // Full-length departure: merge onto the runway, backtrack along the centreline to the nearer threshold,
        // turn round there and take off along the whole strip (the slower jets need all of it).
        // Intersection departure when the strip left ahead (toward the far end) is longer than this aircraft's
        // take-off run: merge in the direction of travel and roll from there (no backtrack and turn-round at the
        // threshold, which held the runway — and the whole queue behind — for a minute per departure).
        // Route over the airfield's sockets (airfield-graph.js): the runway entry with the shortest taxi that leaves
        // at least this aircraft's take-off run (+50 m) ahead — an intersection departure when one qualifies, else a
        // threshold — then a pivot on the spot onto the runway heading.
        const plan = departurePlan(rw, p.x, p.z, takeoffRun(v) + 50);
        let dir, q, inter;
        if (plan) { dir = plan.dir; q = plan.q; inter = (dir > 0 ? plan.along : rw.len - plan.along) > 20; }
        else {
          // (no graph route: the old fixed offsets — merge, backtrack to the nearer threshold)
          const sg = Math.sign(lat) || 1;
          dir = along < rw.len / 2 ? 1 : -1; q = []; inter = false;
          if (Math.abs(lat) > TAXIWAY_LAT + 4) q.push(at(along, sg * TAXIWAY_LAT));
          q.push(at(along - dir * 18, sg * Math.min(Math.abs(lat), TAXIWAY_LAT) * 0.5), at(along - dir * 40, 0), at(dir > 0 ? 0 : rw.len, 0));
        }
        a.depart = { q, dir, hdg: rw.yaw + (dir < 0 ? Math.PI : 0), cleared: cleared0, t0: g.time, onStripT: -1 };
        if (g.ai) { const k = !plan ? 'depFallback' : inter ? 'depIntersection' : 'depFullLength'; g.ai.stats[k] = (g.ai.stats[k] || 0) + 1; }
      }
      const D0 = a.depart;
      if (D0) {
        // Keeps the request / clearance alive while taxiing out. Not cleared yet: hold short of the runway (stop
        // before the next point if it is on the strip and the aircraft is not).
        // Ready = on the strip, or at the hold-short point of the next (on-strip) waypoint.
        let shortOf = false;
        if (D0.q.length && Math.abs(lat) >= 16) {
          const n0 = D0.q[0], nLat = (n0.x - rw.x0) * -rw.dz + (n0.z - rw.z0) * rw.dx;
          // (held on the taxiway line, wings clear of the runway corridor)
          shortOf = Math.abs(nLat) < 16 && (D0.heldShort || (Math.abs(lat) < TAXIWAY_LAT + 4 + Math.abs(v.speed) * 1.5 && hypot2(n0.x - p.x, n0.z - p.z) < 60));
        }
        if (g.atc && g.atc.mayDepart(v, D0.cleared || shortOf || Math.abs(lat) < 16)) D0.cleared = true;
        if (!D0.cleared && (shortOf || Math.abs(lat) < 16)) {
          {
            c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; a.rotateT = 0;
            if (!D0.heldShort) { D0.heldShort = true; g.ai && (g.ai.stats.depHoldShort = (g.ai.stats.depHoldShort || 0) + 1); }
            return;
          }
        }
        // A minute on the strip without lining up (a merge that never settled, back and forth): give the route up and
        // take off along whatever heading it has, turning round first if the strip ahead is too short (below).
        if (Math.abs(lat) < 6 && D0.cleared) { if (D0.onStripT < 0) D0.onStripT = g.time; else if (g.time - D0.onStripT > 50) { a.depart = null; g.ai && (g.ai.stats.depGiveUp = (g.ai.stats.depGiveUp || 0) + 1); return; } }
        const aligned = Math.abs(angleDelta(v.yaw, D0.hdg)) < 0.12 && Math.abs(lat) < 3;
        // Reached (within 10 m) or passed (behind, close) the next waypoint: on to the one after.
        if (D0.q.length) {
          const wx = D0.q[0].x - p.x, wz = D0.q[0].z - p.z, wd = hypot2(wx, wz);
          if (wd < 10 || (wd < 25 && wx * Math.sin(v.yaw) + wz * Math.cos(v.yaw) < 0)) D0.q.shift();
        }
        // At the end of the route, on the strip but facing the wrong way (the turn-round at the threshold): stop and
        // pivot in place on the brakes and a trickle of power until lined up — no wide loop off the side of the
        // strip (that took ~40 s and held the runway for the whole queue).
        const hErr = angleDelta(v.yaw, D0.hdg);
        if (!D0.q.length && (D0.pivot || Math.abs(lat) < 15) && Math.abs(hErr) >= (D0.pivot ? 0.1 : 0.6)) {
          const sp = Math.abs(v.speed);
          c.yaw = Math.sign(hErr); c.pitch = 0; c.roll = 0; c.brake = sp > 1.2; c.throttle = sp < 1 ? 0.12 : 0; a.rotateT = 0;
          if (!D0.pivot) { D0.pivot = true; g.ai && (g.ai.stats.depPivots = (g.ai.stats.depPivots || 0) + 1); }
          return;
        }
        if (!D0.q.length && !aligned && (D0.extra = (D0.extra || 0) + 1) < 400) D0.q.push(at(along + D0.dir * 40, 0));
        if (D0.q.length) {
          const t0 = detourTarget(a, v, _tl) ? { x: _tl[0], z: _tl[1] } : D0.q[0], err = angleDelta(v.yaw, Math.atan2(t0.x - p.x, t0.z - p.z));
          // Hold short: another aircraft moving just ahead, or one rolling on the runway nearby.
          const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
          for (let j = 0, os = g.vehicles.list; j < os.length; j++) { const o = os[j];
            if (o === v || !o.alive || !o.isAircraft) continue;
            const dx = o.pos.x - p.x, dz = o.pos.z - p.z, d = hypot2(dx, dz);
            const ahead = d < 40 && (dx * fx + dz * fz) / (d || 1) > 0.5 && Math.abs(o.speed) > 0.6;
            // An aircraft standing on the runway in our path (loading at the threshold, stopped after landing):
            // never taxi into it, whatever it is doing.
            const oLat = (o.pos.x - rw.x0) * -rw.dz + (o.pos.z - rw.z0) * rw.dx;
            const standing = o.grounded > 0 && Math.abs(oLat) < 14 && d < 30 + o.def.half[2] + v.def.half[2] && (dx * fx + dz * fz) / (d || 1) > 0.6;
            // (a take-off roll coming toward the entry is waited out from 700 m: the tower now releases the runway once
            // the one ahead is on its roll, and entering in front of it would abort its take-off)
            const oT = hypot2(o.pos.x - t0.x, o.pos.z - t0.z), closing = (t0.x - o.pos.x) * o.vel.x + (t0.z - o.pos.z) * o.vel.z > 0;
            const rolling = o.grounded > 0 && Math.abs(o.speed) > 9 && (oT < 260 || (closing && oT < 700)) && Math.abs(lat) > 8;
            // Landing traffic: no entering the runway while a friendly aircraft is on final, rolling out, or in
            // the circuit close by (a backtracking jet and a landing one met head-on).
            const oa = o.driver && g.ai.agents ? g.ai.agents[o.driver.id] : null;
            const tLat = (t0.x - rw.x0) * -rw.dz + (t0.z - rw.z0) * rw.dx, entering = Math.abs(tLat) < 16 && Math.abs(lat) > 12;
            // (only the one the tower has cleared to land: one still waiting in the circuit for the runway this
            // departure holds would wait for it, and it for that one, indefinitely)
            const S = g.atc ? g.atc.side[v.team] : null;
            const landing = !!(oa && oa.landRw && oa.landRw.team === rw.team && (oa.landPhase === 'final' || oa.landPhase === 'roll' || (oa.landPhase === 'gate' && d < 1600))) && (!S || (S.holder === o && S.kind === 'land'));
            if (ahead || standing || rolling || (entering && landing)) { c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; a.rotateT = 0; return; }
          }
          c.yaw = clamp(err * 2.2, -1, 1); c.pitch = 0;
          // Turning: slow enough (under ~3 m/s) for the power-and-brake pivot, so turns stay tight; a sharp turn
          // (turning round at the threshold) stops first and pivots in place on a trickle of power.
          const turning = Math.abs(err) > 0.35, sharp = Math.abs(err) > 0.8;
          if (sharp) { c.throttle = Math.abs(v.speed) < 0.8 ? 0.06 : 0; c.brake = Math.abs(v.speed) > 1; c.yaw = Math.sign(err); }
          else {
            c.throttle = Math.abs(v.speed) < 1.2 ? 0.42 : Math.abs(v.speed) < (turning ? 2.6 : 7) ? 0.3 : 0;
            c.brake = Math.abs(v.speed) > (turning ? 3.2 : 9);
          }
          a.rotateT = 0;
          return;
        }
        // Lined up on the centreline: the roll.
        a.depart = null;
      }
    }
    // Already on the runway (a loading point, an airstrip): no rolling until the tower clears the departure.
    if (rw && !a.landRw && Math.abs(v.speed) < 3 && g.atc && !g.atc.mayDepart(v)) { c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; return; }
    if (rw && !a.landRw && g.atc) g.atc.mayDepart(v);
    let hdg = rw ? rw.yaw : v.spawn.yaw;
    const rev = rw && Math.abs(angleDelta(v.yaw, hdg)) > Math.PI / 2;
    if (rev) hdg += Math.PI;
    // Never start a take-off roll toward the near end (a failed turn-round left jets rolling the short way, off the
    // end of the strip, where they sat holding the tower's departure slot): turn round toward the long end first.
    if (rw && !a.landRw && !a.depart && Math.abs(v.speed) < 8) {
      const along = (p.x - rw.x0) * rw.dx + (p.z - rw.z0) * rw.dz, ahead = rev ? along : rw.len - along;
      const need = Math.min(rw.len * 0.6, takeoffRun(v) + 20);
      if (ahead < need) {
        // Turn round when the strip behind is long enough; stopped mid-strip with too little either way, backtrack
        // along the centreline to the nearer threshold and take the full length from there (turning round 30 m at a
        // time it wandered up and down the runway for minutes, holding the tower's slot).
        let dir = rev ? 1 : -1, al = clamp(along + dir * 30, 15, rw.len - 15);
        if (rw.len - ahead < need) { const near0 = along < rw.len / 2; dir = near0 ? 1 : -1; al = near0 ? 12 : rw.len - 12; g.ai && (g.ai.stats.depBacktrack = (g.ai.stats.depBacktrack || 0) + 1); }
        a.depart = { q: [{ x: rw.x0 + rw.dx * al, z: rw.z0 + rw.dz * al }], dir, hdg: rw.yaw + (dir < 0 ? Math.PI : 0), extra: 0, cleared: true, t0: g.time, onStripT: -1 };
        c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; a.rotateT = 0;
        return;
      }
    }
    // The strip ahead must be clear: no rolling into an aircraft on the runway, and a rejected take-off (full
    // brakes) if one turns up in front below rotation speed.
    if (rw && !a.landRw) {
      const fx = Math.sin(hdg), fz = Math.cos(hdg);
      // (only the strip that is left ahead, +30 m: a jet lined up mid-strip sat for minutes braked for a helicopter
      // parked on its pad 190 m past the end of the runway)
      const alNow = (p.x - rw.x0) * rw.dx + (p.z - rw.z0) * rw.dz, remain = (rev ? alNow : rw.len - alNow) + 30;
      for (let n = 0, oList = g.vehicles.list; n < oList.length; n++) { const o = oList[n];
        if (o === v || !o.alive || !o.isAircraft || !(o.grounded > 0) || o.altitude > 3) continue;
        const dx = o.pos.x - p.x, dz = o.pos.z - p.z, fwd = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
        if (fwd < 0 || side > 14 + o.def.half[0] || fwd > remain) continue;
        // (held short at the edge, off the paved strip: not in the way — a fighter holding at 16 m kept a loaded
        // transport, and the tower's runway, waiting indefinitely)
        if (Math.abs((o.pos.x - rw.x0) * -rw.dz + (o.pos.z - rw.z0) * rw.dx) > 12 + o.def.half[0]) continue;
        if (Math.abs(v.speed) < 3 || (fwd < 160 && speed < fl.stall)) { c.throttle = 0; c.brake = true; c.yaw = 0; c.pitch = 0; a.rotateT = 0; return; }
      }
    }
    // Hold the runway heading and steer back onto the centreline during the roll.
    const lat = rw ? ((p.x - rw.x0) * -rw.dz + (p.z - rw.z0) * rw.dx) * (rev ? -1 : 1) : 0;
    c.yaw = clamp(angleDelta(v.yaw, hdg) * 2.5 + clamp(lat * 0.05, -0.3, 0.3), -1, 1);
    // Progressive rotation: from rotation speed the nose comes up to ~13° over ~1.5 s (no pitch snap).
    if (speed > fl.stall * 1.08) {
      if (!(a.rotateT > 0)) a.rotateT = time;
      v.forward(_f);
      const want = Math.min(1, (time - a.rotateT) / 1.5) * 0.23, cur = Math.asin(clamp(_f.y, -1, 1));
      c.pitch = clamp(-(want - cur) * 4, -0.75, 0.3);
    } else { c.pitch = 0; a.rotateT = 0; }
    return;
  }
  a.rotateT = 0; a.depart = null;
  // Lift-off: climb out straight ahead on the runway heading, wings level, before turning on course.
  if (a._onGear && !a.landRw && v.altitude > 3) a.climbOut = { hdg: Math.atan2(v.vel.x, v.vel.z), t0: time };
  if (v.altitude > 3) a._onGear = false;
  if (g._depart && g._depart[v.team] && g._depart[v.team].v === v && v.altitude > 15) g._depart[v.team] = null;
  const ground = Math.max(terrain.height(p.x, p.z), 0);
  const agl = p.y - ground;
  const half = terrain.half;
  let throttle = 1;

  // Desired flight direction.
  const t = a.target;
  const visible = t !== null && a.targetVisible && t.alive;
  const fighter = v.weapons.some((w) => w.def.homing === 'air');
  let landing = false, gunRun = false;
  // Missile inbound (maws.js): drag / beam / break with countermeasures, ahead of every other task (not on short
  // final, where a break would put it into the ground).
  const shortFinal = a.landRw && a.landPhase === 'final' && agl < 60;
  const defThr = shortFinal ? -1 : jetDefence(a, v, g, agl, _D);
  if (defThr >= 0) {
    throttle = defThr;
    // (a break is not smoothed: the stick goes over at once)
    if (a.mdef.mode === 'break') { const l = hypot3(_D.x, _D.y, _D.z) || 1; a.jDx = _D.x / l; a.jDy = _D.y / l; a.jDz = _D.z / l; }
  } else if (a.climbOut && !a.landRw && agl < 150 && time - a.climbOut.t0 < 25) {
    // Initial climb: runway heading, ~12° climb, full power (gear up, then the turn on course).
    _D.set(Math.sin(a.climbOut.hdg), 0.21, Math.cos(a.climbOut.hdg));
    throttle = 1;
  } else if (a.landRw && a.landPhase !== 'roll' && a.landPhase !== 'taxi') {
    if (a.climbOut) a.climbOut = null;
    // Runway approach: gate 1.3 km out on the extended centreline, then a ~3.5° glide path to the threshold,
    // flare at 6 m, power off. Landing direction: along the runway from its x0 end.
    const rw = a.landRw, ux = rw.dx, uz = rw.dz;
    const thx = rw.x0 + ux * 25, thz = rw.z0 + uz * 25, thy = Math.max(terrain.height(thx, thz), 0);
    const along = (p.x - thx) * ux + (p.z - thz) * uz, lat = (p.x - thx) * -uz + (p.z - thz) * ux;
    a.landYaw = Math.atan2(ux, uz);
    if (a.landPhase !== 'final') {
      if (a.landPhase !== 'gate') a.patt = '';
      a.landPhase = 'gate';
      // Gate 1.5 km out on the extended centreline; on the way, aim at a point a little beyond it along the
      // centreline so the aircraft arrives roughly lined up, then capture the centreline on final.
      // Gate distance: up to 1.8 km, but inside the map (runways near the coast leave less room).
      let room = 1800;
      for (const [c0, dc] of [[thx, -ux], [thz, -uz]]) if (Math.abs(dc) > 0.05) room = Math.min(room, ((dc > 0 ? half : -half) - c0) / dc - 120);
      const gd = clamp(room, 450, 1800);
      a.gateAlt = Math.min(110, 15 + gd * 0.07);
      const gx = thx - ux * gd, gz = thz - uz * gd;
      // Traffic pattern. Outside the gate line: base leg, i.e. intercept the extended centreline (runway heading
      // plus an intercept angle proportional to the offset, up to ~70°) and turn final. Inside it (still between
      // the gate and the far end of the strip): fly a downwind leg outbound, parallel to the runway ~560 m abeam
      // on the side with room on the map, until past the base-turn point, then base.
      const nx = -uz, nz = ux, baseAt = -gd + (fl.assisted ? -60 : 120); // base turn far enough out to roll out lined up before ~-250 m
      if (!a.patt) {
        if (along < baseAt) a.patt = 'base';
        else {
          let sd = lat >= 0 ? 1 : -1;
          const qx = gx + ux * 300 + nx * sd * 560, qz = gz + uz * 300 + nz * sd * 560;
          if (Math.max(Math.abs(qx), Math.abs(qz)) > half - 150) sd = -sd;
          a.patt = sd > 0 ? 'dw+' : 'dw-';
        }
      }
      if (a.patt !== 'base') {
        const off = (a.patt === 'dw+' ? 560 : -560) - lat, c2 = clamp(off / 300, -2, 2);
        _D.set(-ux + nx * c2, 0, -uz + nz * c2).normalize();
        if (along < baseAt) a.patt = 'base';
      } else {
        // Base leg onto final: carrot guidance, i.e. aim at a point on the centreline ~380 m ahead of where the
        // aircraft is along it. The intercept angle shrinks as it closes, so it rolls out on the centreline
        // instead of swinging through it (a heading-only intercept overshot by hundreds of metres).
        const cAl = Math.min(along + 380, -60), cx = thx + ux * cAl, cz = thz + uz * cAl;
        _D.set(cx - p.x, 0, cz - p.z).normalize();
        if (along > -130) a.patt = ''; // too close in to land from here: go round the pattern again
      }
      // Far out: cruise high (out of small-arms reach), descending to pattern height within ~1.8 km of the field.
      const dTh = hypot2(thx - p.x, thz - p.z);
      _D.y = clamp((thy + a.gateAlt + clamp((dTh - 1800) * 0.12, 0, 120) - p.y) * 0.012, -0.3, 0.35);
      throttle = 0.7;
      // Capture the final approach roughly lined up (not straight after a go-around).
      // (Slow, gentle-banking transports get a wider window: they cannot tighten a turn onto the centreline.)
      const wide = fl.assisted ? 1.6 : 1;
      // Only the aircraft the tower has cleared turns final; the rest keep to the circuit.
      const inPos = along < -150 && along > -gd - 600 && Math.abs(angleDelta(v.yaw, a.landYaw)) < 0.42 * wide && Math.abs(lat) < 55 * wide && time > (a.goAround || 0);
      const cleared = a.landRw.team !== v.team || !g.atc || g.atc.mayLand(v, inPos);
      if (cleared && inPos) {
        a.landPhase = 'final';
        // Glide path from here to the touchdown zone: 3.5° normally, steeper (to ~9°) after a short base turn.
        a.glideK = clamp((p.y - v.def.ride - thy) / Math.max(60, 70 - along), 0.062, 0.16);
      }
    } else {
      landing = true;
      if (g.atc && a.landRw.team === v.team) g.atc.mayLand(v);
      // Centreline intercept: aim a short way ahead on the centreline (converges on the lateral offset).
      // Localizer: runway heading plus an intercept angle proportional to the lateral offset (holds the centreline
      // to a few metres; the strip's edge may have aircraft parked on it).
      const latV = v.vel.x * -uz + v.vel.z * ux;
      const k = clamp(-(lat * 0.012 + latV * 0.1), -0.5, 0.5);
      _D.set(ux - uz * k, 0, uz + ux * k).normalize();
      // Glide path to a touchdown zone 120 m past the threshold; staged flare: sink limited below 30 m and 12 m.
      // A carrier deck: no flare, no float — the glide path is flown on into the wires (aimed a little below the
      // deck, so it arrives firmly in the arresting-gear zone ~35 m in), slower, power on until the hook catches;
      // a runway flare there floated the aircraft a metre over the whole deck and off the bow.
      const cv = !!rw.carrier, tdz = cv ? 35 : 70;
      const glide = thy + Math.max(0, tdz - along) * (a.glideK || 0.062) - (along > tdz ? 2 : 0) - (cv ? 1.5 : 0);
      const agl2 = p.y - v.def.ride - Math.max(terrain.height(p.x, p.z), 0);
      _D.y = clamp((glide - (p.y - v.def.ride)) * 0.035, cv ? -0.16 : agl2 < 3 ? -0.03 : agl2 < 12 ? -0.07 : agl2 < 30 ? -0.12 : -0.27, 0.12);
      const vt = fl.stall * (cv ? 1.12 : 1.28);
      throttle = agl2 < 4 && !cv ? 0 : speed < vt ? 0.75 : speed > vt + 6 ? 0.05 : 0.35;
      // Badly off the centreline or too high close in: go around via the gate.
      if ((Math.abs(lat) > 130 && along > -700) || (along > -150 && p.y - v.def.ride - glide > 25)) { a.landPhase = 'gate'; a.goAround = time + 10; if (g.airLedger) g.airLedger.goAround(); }
      // Runway occupied (an aircraft on the strip ahead) on short final: go around.
      if (along > -400 && along < 60 && (a._rwChk = (a._rwChk || 0) + 1) % 10 === 0) {
        for (const o of g.vehicles.list) {
          if (o === v || !o.alive || !o.isAircraft || !(o.grounded > 0)) continue;
          const oal = (o.pos.x - thx) * ux + (o.pos.z - thz) * uz, olat = (o.pos.x - thx) * -uz + (o.pos.z - thz) * ux;
          if (Math.abs(olat) < 16 && oal > -30 && oal < rw.len && !(rw.carrier && o.navShip === rw.ship && o.def.kind !== 'jet')) { a.landPhase = 'gate'; a.goAround = time + 12; if (g.airLedger) g.airLedger.goAround(); break; }
        }
      }
    }
  } else if (a.evadeUntil > time && a.jetPullUntil <= time) {
    // Notch: beam the threat (fly perpendicular to its bearing) and dive toward ~80 m for terrain masking.
    const side = (_f.x * Math.cos(a.evadeYaw) - _f.z * Math.sin(a.evadeYaw)) >= 0 ? 1 : -1;
    _D.set(Math.cos(a.evadeYaw) * side, 0, -Math.sin(a.evadeYaw) * side);
    _D.y = clamp((ground + 80 - p.y) * 0.01, -0.35, 0.2);
  } else if (a.jetPullUntil > time) {
    _D.set(_f.x, 0, _f.z).normalize().multiplyScalar(0.8); _D.y = 0.75;
  } else if (a.jetMode === 1) {
    // Close air support on the marked point: IP, roll-in, dive with the release window, egress (cas.js).
    throttle = casRun(a, v, t, visible, agl, ground, time, half, terrain, fixedGun(v), _D, g.ai && g.ai.stats);
  } else if (a.jetMode === 2) {
    // Route leg (transport runs): to the point at the ordered height, then hold the run-in track past it.
    const dx = a.jetX - p.x, dz = a.jetZ - p.z, d = hypot2(dx, dz);
    if (d > 120) _D.set(dx / d, 0, dz / d); else _D.set(a.jetVX, 0, a.jetVZ);
    _D.y = clamp((ground + a.jetAlt - p.y) * 0.012, -0.3, 0.4);
    throttle = 0.8;
  } else if (visible && isAir(t) && !(a.noChase > time)) {
    // Air-to-air: basic fighter manoeuvres (bfm.js) — pursuit geometry, yo-yos, defensive break, scissors.
    throttle = bfm(a, v, t, time, _D, g.ai && g.ai.stats);
    v._agile = time + 0.5; // (a turning fight: maximum-performance turns, and the energy they cost)
  } else if (a.jetMode === 3 && a.formLead && a.formLead.alive) {
    // Wingman: loose trail on the lead's wing — 90 m out to the side, 110 m back, 12 m up; power for the station.
    const L = a.formLead, lv = L.vel, ls = hypot2(lv.x, lv.z) || 1, fx = lv.x / ls, fz = lv.z / ls;
    const side = (v.id & 1) ? 1 : -1;
    const sx = L.pos.x + fz * side * 90 - fx * 110, sy = L.pos.y + 12, sz = L.pos.z - fx * side * 90 - fz * 110;
    _D.set(sx + lv.x * 2 - p.x, sy - p.y, sz + lv.z * 2 - p.z);
    const lagM = (sx - p.x) * fx + (sz - p.z) * fz;
    throttle = clamp(0.72 + lagM * 0.006, 0.3, 1);
  } else if (!(visible && isAir(t) && !(a.noChase > time)) && shipRunTarget(a, v, time)) {
    // Gun run on an enemy warship at sea: in low from her quarter, a shallow dive onto her deck with the cannon,
    // break off past her and come round again (each pass from a new angle)
    throttle = shipRun(a, v, a.shipT, agl, time, _D);
    gunRun = true;
  } else if (visible && !isAir(t) && (!fighter || t.kind === 'vehicle' || t.kind === 'soldier')) {
    _D.set(t.pos.x - p.x, 0, t.pos.z - p.z);
    const flat = _D.length();
    if (flat > 700) { _D.normalize(); _D.y = clamp((ground + 140 - p.y) * 0.01, -0.3, 0.4); }
    else {
      // Dive onto the target's lead point (velocity × time of flight, plus the gravity drop of rockets /
      // cannon shells) at 20–30°; pull out low or close.
      const fw = fixedGun(v), dist = hypot3(t.pos.x - p.x, t.pos.y - p.y, t.pos.z - p.z), tof = fw ? dist / (fw.speed || 600) : 0;
      _D.set(t.pos.x + (t.vel ? t.vel.x * tof : 0) - p.x, t.pos.y + 1 + (fw ? 0.5 * (fw.gravity || 0) * tof * tof : 0) - p.y, t.pos.z + (t.vel ? t.vel.z * tof : 0) - p.z);
      diveLimit(_D, flat);
      throttle = 0.75;
      if (agl < 85 || flat < 140) a.jetPullUntil = time + 4.5;
    }
  } else {
    // Racetrack over the loiter point at the controller's altitude.
    const ox = a.jetX, oz = a.jetZ;
    const dx = ox - p.x, dz = oz - p.z, d = hypot2(dx, dz) || 1;
    const k = (d - 260) * 0.004;
    _D.set(-dz / d + (dx / d) * k, 0, dx / d + (dz / d) * k).normalize();
    _D.y = clamp((ground + Math.min(a.jetAlt, 300) - p.y) * 0.012, -0.35, 0.45);
  }
  // Known enemy SAM / SPAAG cover (airspace.js): routed round unless the job is inside it (then in low).
  if (g.airspace && !landing && !gunRun && defThr < 0 && !a.climbOut && !(visible && isAir(t) && !(a.noChase > time)) && a.jetPullUntil <= time && !(a.jetMode === 3 && a.formLead)) {
    const dest = a.jetMode === 1 && a.cas && hypot2(a.jetX - p.x, a.jetZ - p.z) < 1400 ? null : a.jetX;
    if (dest !== null) g.airspace.steer(v, _D, a.jetX, a.jetZ, agl);
  }
  // Smooth the wanted direction (mode switches no longer jerk the stick); emergencies below bypass this.
  _D.normalize();
  const kD = 1 - Math.exp(-dt / 0.55);
  if (a.jDx === undefined || a.jDx !== a.jDx) { a.jDx = _D.x; a.jDy = _D.y; a.jDz = _D.z; }
  a.jDx += (_D.x - a.jDx) * kD; a.jDy += (_D.y - a.jDy) * kD; a.jDz += (_D.z - a.jDz) * kD;
  _D.set(a.jDx, a.jDy, a.jDz);
  // Terrain look-ahead and map edge: a gentle climb for a ridge 6 s out, a hard pull for one 3 s out.
  const far6 = Math.max(terrain.height(p.x + v.vel.x * 6, p.z + v.vel.z * 6), terrain.height(p.x + v.vel.x * 4.5, p.z + v.vel.z * 4.5), 0);
  // (a gun dive on a ship at sea comes down to 55 m by design: it looks only 2 s / 1.2 s ahead, with less margin)
  const lk6 = gunRun ? 2 : 6, lk3 = gunRun ? 1.2 : 3;
  if (!landing && p.y + Math.min(0, v.vel.y) * lk6 < far6 + (gunRun ? 30 : 70)) _D.y = Math.max(_D.y, 0.45 * hypot2(_D.x, _D.z));
  const ahead = Math.max(terrain.height(p.x + v.vel.x * 3, p.z + v.vel.z * 3), terrain.height(p.x + v.vel.x * 1.5, p.z + v.vel.z * 1.5), 0);
  if (!landing && p.y + Math.min(0, v.vel.y) * lk3 < ahead + (gunRun ? 30 : 55)) { _D.set(_f.x, 0, _f.z).normalize(); _D.y = 1.1; a.jetPullUntil = Math.max(a.jetPullUntil, time + 1.5); a.jDx = _D.x; a.jDy = _D.y; a.jDz = _D.z; }
  // Map edge: turn back early enough for the turning circle (slow, bank-limited aircraft need room).
  const edge = Math.max(Math.abs(p.x), Math.abs(p.z)), outward = p.x * v.vel.x + p.z * v.vel.z > 0;
  if (edge > half + 70 || (outward && edge > half - 80 - speed * 6 && !landing && !a.landRw)) { _D.set(-p.x, 0, -p.z).normalize(); _D.y = clamp((ground + Math.max(120, a.jetAlt * 0.8) - p.y) * 0.01, -0.2, 0.3); }
  if (agl > 330 && !landing) _D.y = Math.min(_D.y, -0.25);
  // Energy-limited climb: the steeper climbs only with airspeed in hand (a heavy transport near its stall
  // speed climbs shallow instead of hanging on its propellers and departing).
  if (!landing) {
    const hz = hypot2(_D.x, _D.z) || 1;
    const maxClimb = clamp((speed - fl.stall * 1.05) / (fl.stall * 0.5), 0.06, 1.2);
    if (_D.y > maxClimb * hz) _D.y = maxClimb * hz;
  }
  _D.normalize();

  // Bank-to-turn: roll the target into the lift plane, then pull toward it.
  const lr = -_D.dot(_l), lu = _D.dot(_u), lf = _D.dot(_f);
  const bank = Math.atan2(_l.y, _u.y);
  const offAxis = smoothstep(0.995, 0.9, lf);
  let rollErr = offAxis * Math.atan2(lr, Math.max(lu, 0.05)) + (1 - offAxis) * -bank;
  // Target behind: commit to a turn (the side it lies on, or keep the turn already started) at full allowed bank,
  // rather than rolling toward a direction that is nearly straight back (no turn at all).
  if (lf < 0.2) {
    const side = Math.abs(lr) > 0.08 ? Math.sign(lr) : (a.turnSide || 1);
    a.turnSide = side;
    rollErr = side * 1.3 - bank;
  }
  // Bank limit: shallow turns while slow (no departure from a steep slow turn), full bank with speed in hand.
  const maxBank = clamp(0.75 + (speed - fl.stall * 1.15) / (fl.stall * 0.8), 0.75, 1.3);
  const wantBank = clamp(bank + rollErr, -maxBank, maxBank);
  const bankLimited = Math.abs(bank + rollErr) > maxBank + 0.05;
  rollErr = wantBank - bank;
  // Critically damped attitude loops: proportional on the error, derivative on its (filtered, clamped) rate of
  // change, so the bank settles without rocking and the pull does not porpoise.
  const pitchErr = -Math.atan2(lu, Math.max(lf, 0.15));
  const dR = a.jRollErr === undefined ? 0 : clamp(angleDelta(a.jRollErr, rollErr) / Math.max(dt, 1e-3), -4, 4);
  const dP = a.jPitchErr === undefined ? 0 : clamp((pitchErr - a.jPitchErr) / Math.max(dt, 1e-3), -4, 4);
  a.jRollErr = rollErr; a.jPitchErr = pitchErr;
  a.jdR = (a.jdR || 0) + (dR - (a.jdR || 0)) * Math.min(1, dt * 12);
  a.jdP = (a.jdP || 0) + (dP - (a.jdP || 0)) * Math.min(1, dt * 12);
  c.roll = clamp(rollErr * 1.9 + a.jdR * 0.42, -1, 1);
  // Coordinated turn: pull in proportion to how far the bank is established (no pulling while still rolling in).
  const established = 1 - smoothstep(0.35, 1.2, Math.abs(rollErr));
  c.pitch = clamp((pitchErr * 2.2 + a.jdP * 0.4) * (0.35 + 0.65 * established), -1, 1);
  // Bank-limited (slow) turn: hold the wanted climb angle and pull only as much as the bank actually carries,
  // instead of pulling for a turn the wing is not banked into (which only climbs).
  if (bankLimited) c.pitch = clamp(-(0.25 + 0.9 * Math.abs(Math.sin(bank))) + clamp((_f.y - _D.y) * 1.6, -0.2, 0.35), -1, 1);
  // Never pull the nose up into a stall: below 1.15× stall speed the pull is limited.
  if (speed < fl.stall * 1.05 && agl > 40 && !landing) c.pitch = Math.max(c.pitch, 0.25); // nose down to regain flying speed
  else if (speed < fl.stall * 1.2) c.pitch = Math.max(c.pitch, -0.12);
  c.yaw = lf > 0.9 ? clamp(-lr * 3, -1, 1) : 0;
  c.throttle = speed < fl.stall * 1.25 ? 1 : throttle;
  {
    // Assisted airframe (every AI-flown aircraft): roll = bank toward the wanted heading, pitch = wanted
    // flight-path angle (the raw attitude loops above could hold the nose high in slow turns and climb for km).
    const pmax = assistPath(fl);
    const hdgErr = angleDelta(v.yaw, Math.atan2(_D.x, _D.z));
    c.roll = clamp(hdgErr * 1.6, -1, 1);
    // Close to the ground on final: wings nearly level (no wingtip strike, no S-turns into the parked aircraft).
    if (landing) { const lowA = v.altitude; c.roll = clamp(c.roll, -1, 1) * (lowA < 6 ? 0.15 : lowA < 20 ? 0.35 : 1); }
    // Climbing out low after lift-off: shallow banks only (no wingtip-low turn off the runway end).
    if (a.climbOut && defThr < 0) { if (agl < 150 && time - a.climbOut.t0 < 25) c.roll = clamp(c.roll, -0.3, 0.3); else a.climbOut = null; }
    // Turning round (wanted heading well behind): keep the side once the turn has started; near the map edge
    // (outside a landing pattern), turn toward the island rather than the short way out over the edge.
    if (Math.abs(hdgErr) > 1.6) {
      if (!a.asTurn) {
        const edge = !a.landRw && Math.max(Math.abs(p.x), Math.abs(p.z)) > half - 650;
        a.asTurn = edge ? (Math.sign(-p.x * Math.cos(v.yaw) + p.z * Math.sin(v.yaw)) || 1) : Math.sign(hdgErr) || 1;
      }
      c.roll = a.asTurn;
    } else if (Math.abs(hdgErr) < 1.2) a.asTurn = 0;
    c.pitch = clamp(-Math.asin(clamp(_D.y, -0.9, 0.9)) / pmax, -1, 1);
    c.yaw = 0;
    // Cruise near 1.6× stall (transport speeds: tight enough turns for a drop run), more power when climbing.
    // Landing pattern (combat jets): slow to ~1.55× stall so the circuit's turns are tight enough to line up.
    if (!fl.assisted && a.landRw && !landing && defThr < 0) {
      const vt = fl.stall * 1.5;
      c.throttle = speed < vt - 4 ? 0.9 : speed > vt + 6 ? 0 : 0.35;
      c.brake = speed > vt + 12;
    }
    // On final: speed brakes out while faster than the approach speed.
    if (landing) c.brake = speed > fl.stall * 1.3 + 3;
    if (fl.assisted) {
      const vt = landing ? fl.stall * 1.28 : fl.stall * 1.6 + Math.max(0, _D.y) * 10;
      c.throttle = landing ? c.throttle : speed < vt - 4 ? 1 : speed > vt + 4 ? 0.15 : 0.55;
    }
  }
}

// ------------------------------------------------------------------ taxi lines

const _tl = new Float32Array(2);

/**
 * The taxi line for the current route (a.taxiVia: the ordered remaining points, the current target among them):
 * a Catmull-Rom curve from where the aircraft stood when the route was planned through every point, sampled every
 * ~3 m. Rebuilt only when the route's end changes; null when the current target is not on the route.
 */
function taxiLineFor(a, p) {
  const via = a.taxiVia;
  if (!via || !via.length) return null;
  let on = false;
  for (let i = 0; i < via.length; i++) if (via[i].x === a.taxiX && via[i].z === a.taxiZ) { on = true; break; }
  if (!on) return null;
  const end = via[via.length - 1], key = `${end.x.toFixed(1)},${end.z.toFixed(1)}`;
  if (a._taxiKey !== key || !a._taxiLine) {
    const pts = [{ x: p.x, z: p.z }];
    for (const q of via) if (hypot2(q.x - pts[pts.length - 1].x, q.z - pts[pts.length - 1].z) > 2) pts.push(q);
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      const n = Math.max(1, Math.ceil(hypot2(p2.x - p1.x, p2.z - p1.z) / 3));
      for (let k = 0; k < n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        out.push(0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3));
      }
    }
    out.push(pts[pts.length - 1].x, pts[pts.length - 1].z);
    a._taxiLine = Float32Array.from(out); a._taxiKey = key; a._taxiIdx = 0;
  }
  return a._taxiLine;
}

/** Pure pursuit on a taxi line: advances the progress index, writes the look-ahead point; returns cross-track error. */
function taxiPursuit(a, L, p, look, out) {
  const n = L.length / 2;
  let i = a._taxiIdx | 0;
  const d2 = (k) => (L[k * 2] - p.x) ** 2 + (L[k * 2 + 1] - p.z) ** 2;
  for (let s = 0; s < 12 && i < n - 1 && d2(i + 1) <= d2(i); s++) i++;
  a._taxiIdx = i;
  const xte = Math.sqrt(d2(i));
  let k = i, acc = 0;
  while (k < n - 1 && acc < look) { acc += hypot2(L[k * 2 + 2] - L[k * 2], L[k * 2 + 3] - L[k * 2 + 1]); k++; }
  out[0] = L[k * 2]; out[1] = L[k * 2 + 1];
  return xte;
}

// ------------------------------------------------------------------ aircraft obstacle avoidance

/** Half wingspan / rotor radius: what a fuselage half width misses (the wings of an Il-212 span ~18 m). */
function spanOf(def) {
  if (def.wingHalf) return def.wingHalf;
  if (def.kind === 'heli') return Math.max(def.half[0], def.half[2] * 0.85);
  if (def.kind === 'jet') return Math.max(def.half[0], def.half[2] * 0.75);
  return Math.max(def.half[0], def.half[2] * 0.6);
}

const _gy = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8];

/**
 * Clear distance ahead of a taxiing aircraft along heading `yaw`: a corridor its wings (plus a margin) sweep, against
 * every vehicle (parked helicopters and aircraft by their rotor / wingspan, wrecks included), and people on foot.
 * @returns metres from the nose to the first obstacle (Infinity when clear within `look`)
 */
const _gids = new Int32Array(256);

let _gObs = null, _gLat = 0;

function groundCorridor(g, v, yaw, look) {
  const p = v.pos, fx = Math.sin(yaw), fz = Math.cos(yaw), own = spanOf(v.def) + 1.5, nose = v.def.half[2];
  _gObs = null;
  const S = g.soldiers.length, list = g.vehicles.list;
  // Nearby entities from the AI's spatial grid (soldiers 0..S-1, vehicles S..), wide enough for a parked airliner.
  const n = g.ai.grid.queryRadius(p.x, p.z, look + nose + own + 16, _gids, 0, S + list.length);
  let clear = Infinity;
  for (let q = 0; q < n; q++) {
    const id = _gids[q];
    if (id < S) {
      const s = g.soldiers[id];
      if (!s.alive || s.vehicle) continue;
      const dx = s.pos.x - p.x, dz = s.pos.z - p.z, along = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
      if (along < 0 || lat > own) continue;
      const gap = along - (lat < v.def.half[0] + 0.6 ? nose : 2) - 0.6;
      if (gap < clear) clear = Math.max(0, gap);
      continue;
    }
    const o = list[id - S];
    if (!o || o === v || (!o.alive && !(o.wreckTimer > 0)) || o.cargoOf || o.altitude > 6) continue;
    const dx = o.pos.x - p.x, dz = o.pos.z - p.z, r = o.isAircraft ? spanOf(o.def) : Math.max(o.def.half[0], o.def.half[2]);
    if (dx * dx + dz * dz > (look + nose + r + own) ** 2) continue;
    const along = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
    if (along < -r || lat > own + r) continue;
    // Within the fuselage line the nose meets it first; out on the wings, the wing's leading edge (near mid-ship).
    const gap = along - r - (lat < v.def.half[0] + r ? nose : 2);
    if (gap < clear) { clear = Math.max(0, gap); _gObs = o; _gLat = dx * fz - dz * fx; }
  }
  return clear;
}

/**
 * Runs after the aircraft's own pilot logic every frame (helicopters and fixed-wing alike):
 *  - on the ground, rolling (taxi, roll-out, take-off below flying speed): the corridor its wings / rotor sweep
 *    must be clear to its stopping distance plus a margin, or it brakes; held up by something that is not moving,
 *    it creeps round it on the clearest heading (the taxi line pulls it back on afterwards);
 *  - in the air: predicted closest approach to every other aircraft over the next 4 s; inside the two spans plus
 *    8 m, the lower one descends and the higher one climbs, both turning away (no mid-air collisions on the
 *    circuit, at the pads, or between convoy helicopters).
 */
export function aircraftGuard(a, v, dt) {
  const g = a.game, c = v.controls, p = v.pos;
  if (v.grounded > 0 && v.altitude < 1.5) {
    // (moving about a carrier's deck or on her catapult: the deck crew's own spacing has it — naval-air.js; the
    // airfield guard took the parked aircraft beside the deck street for obstacles and pivoted it off the line)
    if (v.deckTaxi || v.navLaunch) { a.gBlockT = 0; a.gBlockBy = null; return; }
    const sp = Math.abs(v.speed);
    // Parked (no power asked, not rolling) or a helicopter sitting on its pad: nothing to guard.
    if (sp > 45 || (v.def.kind === 'heli' && sp < 0.5) || (sp < 0.3 && (c.throttle || 0) < 0.05 && !(a.gBlockT > 0))) { a.gBlockT = 0; return; }
    let look = 10 + sp * sp / 6;
    // Take-off roll: only what lies before the rotation point (+40 m) is in the way — something past the end of the
    // strip is flown over, not braked for.
    if (v.def.kind === 'jet' && !a.landRw && !a.depart && (c.throttle || 0) > 0.9 && sp > 8) {
      const vr = v.def.flight.stall * 1.08, acc = Math.max(2, v.def.flight.thrust * 0.7);
      look = Math.min(look, Math.max(0, vr * vr - sp * sp) / (2 * acc) + 40);
    }
    const clear = groundCorridor(g, v, v.yaw, look), stop = (sp * sp) / 8 + 4;
    if (clear > stop + 3) { a.gBlockT = Math.max(0, (a.gBlockT || 0) - dt); if (!(a.gBlockT > 0)) a.gBlockBy = null; return; }
    const obs = _gObs, obsLat = _gLat;
    a.gBlockBy = obs;
    c.throttle = 0; c.brake = true; c.pitch = Math.min(c.pitch || 0, 0); a.rotateT = 0; a.landed = false;
    a.gBlockT = (a.gBlockT || 0) + dt;
    if (!a.gBlockLog) { a.gBlockLog = true; g.ai && (g.ai.stats.taxiHolds = (g.ai.stats.taxiHolds || 0) + 1); }
    // Held for 3 s by a parked vehicle: a detour waypoint that takes the wing clear of it on the open side (the taxi
    // steering follows it, then picks the taxi line up again past the obstacle).
    if (a.gBlockT > 3 && sp < 1.2 && obs && !a.detour && Math.abs(obs.speed || 0) < 0.5) {
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), r = obs.isAircraft ? spanOf(obs.def) : Math.max(obs.def.half[0], obs.def.half[2]);
      const side = obsLat >= 0 ? -1 : 1, off = spanOf(v.def) + r + 4;
      const dx = obs.pos.x + fz * side * off + fx * (r + 2), dz = obs.pos.z - fx * side * off + fz * (r + 2);
      if (!g.nav.blocked(dx, dz)) { a.detour = { x: dx, z: dz, t: g.time }; g.ai && (g.ai.stats.taxiDetours = (g.ai.stats.taxiDetours || 0) + 1); }
    }
    // Held for 2 s by something standing still: creep round it on the clearest heading (pivot on the brakes).
    if (a.gBlockT > 2 && sp < 1.2) {
      let best = 0, bc = clear;
      for (let k = 1; k < _gy.length; k++) { const cc = groundCorridor(g, v, v.yaw + _gy[k], look + 20); if (cc > bc + 4) { bc = cc; best = _gy[k]; } }
      if (best !== 0 && bc > 12) {
        c.yaw = Math.sign(best); c.brake = sp > 1; c.throttle = sp < 0.8 ? 0.12 : 0;
        if (!a.gSideLog) { a.gSideLog = true; g.ai && (g.ai.stats.taxiSidesteps = (g.ai.stats.taxiSidesteps || 0) + 1); }
      }
    }
    return;
  }
  a.gBlockT = 0; a.gBlockLog = false; a.gSideLog = false;
  // Airborne: separation from other aircraft (the conflict scan every 0.15 s; the manoeuvre every frame).
  if (v.altitude < 2) return;
  const lv = v.vel, own = spanOf(v.def);
  if (g.time < (a.sepNext || 0)) { if (a.sepWith) separate(a, v, c, a.sepWith); return; }
  a.sepNext = g.time + 0.15; a.sepWith = null;
  let worst = null, wt = 0, wm = 1e9;
  for (let i = 0, os = g.vehicles.list; i < os.length; i++) { const o = os[i];
    if (o === v || !o.alive || !o.isAircraft || o.altitude < 1.5) continue;
    const rx = o.pos.x - p.x, ry = o.pos.y - p.y, rz = o.pos.z - p.z;
    if (rx * rx + rz * rz > 200 * 200 || Math.abs(ry) > 40) continue;
    const ov = o.vel || { x: 0, y: 0, z: 0 }, vx = ov.x - lv.x, vy = ov.y - lv.y, vz = ov.z - lv.z;
    const vv = vx * vx + vy * vy + vz * vz;
    const t = vv > 1e-3 ? clamp(-(rx * vx + ry * vy + rz * vz) / vv, 0, 4) : 0;
    const mx = rx + vx * t, my = ry + vy * t, mz = rz + vz * t, miss = hypot3(mx, my * 2, mz);
    const need = own + spanOf(o.def) + 8;
    if (miss < need && miss < wm) { wm = miss; worst = o; wt = t; }
  }
  if (!worst) return;
  a.sepWith = worst;
  separate(a, v, c, worst);
  if (!a.airSepT || g.time - a.airSepT > 5) { a.airSepT = g.time; g.ai && (g.ai.stats.airSeparations = (g.ai.stats.airSeparations || 0) + 1); }
  void wt;
}

function separate(a, v, c, worst) {
  const p = v.pos;
  if (!worst.alive) { a.sepWith = null; return; }
  const above = worst.pos.y > p.y || (Math.abs(worst.pos.y - p.y) < 1 && worst.id > v.id);
  const ax = p.x - worst.pos.x, az = p.z - worst.pos.z, al = hypot2(ax, az) || 1;
  const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  if (v.def.kind === 'heli') {
    // Vertical first (descend under / climb over), and a sidestep away from it.
    c.collective = clamp((c.collective || 0) + (above ? -0.6 : 0.7), -1, 1);
    const ex = (ax / al) * 8, ez = (az / al) * 8;
    c.pitch = clamp((c.pitch || 0) + (ex * fx + ez * fz) * 0.12, -1, 1);
    c.roll = clamp((c.roll || 0) + (ex * -fz + ez * fx) * 0.12, -1, 1);
  } else {
    c.pitch = clamp((c.pitch || 0) + (above ? -0.35 : 0.5), -1, 1);
    c.throttle = Math.max(c.throttle || 0, 0.8);
  }
}

/**
 * Ground run this aircraft needs to rotate, with margin: (1.08·stall)² / (2·a), a ≈ 0.55 of the flight model's
 * full-throttle acceleration (rolling friction and drag on the strip), ×1.25 + 30 m.
 */
function takeoffRun(v) {
  const fl = v.def.flight, vr = fl.stall * 1.08, acc = Math.max(2, fl.thrust * 0.55 * (v.thrustMul ?? 1));
  return (vr * vr) / (2 * acc) * 1.25 + 30;
}

/**
 * Ground-crew tug: moves the aircraft along a.tug.q — points {x, z, yaw?} — at a.tug.speed m/s, turning at most
 * a.tug.rate rad/s (towed nose-first between points; a point with a yaw is a turn on the spot to that heading).
 * The stand turn-round after landing and the recovery of an aircraft stranded off the taxiways: never a teleport.
 * @returns {boolean} still under tow
 */
function tugStep(a, v, dt) {
  const T = a.tug, c = v.controls;
  if (!(v.grounded > 0) || !v.alive) { a.tug = null; return false; }
  const P = T.q[T.i];
  if (!P) { a.tug = null; return false; }
  const p = v.pos, dx = P.x - p.x, dz = P.z - p.z, d = hypot2(dx, dz);
  let x = p.x, z = p.z, yaw = v.yaw;
  const want = d > 0.6 ? (T.back ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz)) : P.yaw !== undefined ? P.yaw : yaw;
  const turn = angleDelta(yaw, want), m = T.rate * dt;
  yaw += turn > m ? m : turn < -m ? -m : turn;
  // Moves once roughly lined up with the leg (a tug turns the nose wheel first).
  if (d > 0.02 && Math.abs(turn) < 0.6) { const k = Math.min(1, (T.speed * dt) / d); x += dx * k; z += dz * k; }
  v.tugTo(x, z, yaw);
  c.throttle = 0; c.brake = false; c.yaw = 0; c.pitch = 0; c.roll = 0;
  if (d < 0.05 && (P.yaw === undefined || Math.abs(angleDelta(yaw, P.yaw)) < 0.01)) T.i++;
  if (T.i >= T.q.length) { a.tug = null; a.game.ai && (a.game.ai.stats.tugsDone = (a.game.ai.stats.tugsDone || 0) + 1); }
  return true;
}

/** Active taxi detour round a parked obstacle: its point into out; cleared once reached (6 m) or after 30 s. */
function detourTarget(a, v, out) {
  const d = a.detour;
  if (!d) return false;
  if (hypot2(d.x - v.pos.x, d.z - v.pos.z) < 6 || a.game.time - d.t > 30) { a.detour = null; return false; }
  out[0] = d.x; out[1] = d.z;
  return true;
}
