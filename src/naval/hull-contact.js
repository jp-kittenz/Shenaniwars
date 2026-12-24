import { fdOutline } from './ship-model.js';

/**
 * Ship-to-ship contact.
 *
 * The hulls are kinematic bodies, so the physics engine does not keep them apart: two ships that meet would sail
 * through each other. Each fixed step (ships.js fixedUpdate), hulls that touch are pushed apart along the axis of
 * least overlap of their plan outlines (convex polygons, separating-axis test), the push shared by displacement — a
 * moored ship does not move — and the way each had on into the other taken off.
 */

/**
 * Plan outline of a hull, in its own frame: the convex hull of the waterline and deck edges along its length (and
 * the flight deck's overhang where it has one), as a flat [x0, z0, x1, z1, …] ring.
 */
export function hullFootprint(model, def) {
  const S = model.shape, pts = [];
  // (t: stern 0 → bow 1; the hull's own stations where it has them, and an even sampling in any case)
  const ts = [...(S.stations || []), ...Array.from({ length: 25 }, (_, i) => i / 24)];
  for (const t of ts) {
    const z = (t - 0.5) * def.L, w = Math.max(0.05, S.wl(t), S.deckW(t));
    pts.push([w, z], [-w, z]);
  }
  const fd = def.flightDeck;
  if (fd) {
    const O = fdOutline(fd, S);
    const side = (z) => pts.push([O.port(z), z], [-O.stbd(z), z]);
    for (let z = O.z0; z < O.z1; z += 4) side(z);
    side(O.z1);
    for (const e of fd.edges || []) side(e[0]);
  }
  // convex hull: monotone chain over the points sorted by x, then z
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length >= 2) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0]) + 1e-9) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return new Float64Array(chain(pts).concat(chain(pts.reverse())).flat());
}

/** The ship's plan outline in world x/z, recomputed only when she has moved or turned. */
function worldOutline(s) {
  if (s._outline && s._outlineYaw === s.yaw && s._outlineX === s.pos.x && s._outlineZ === s.pos.z) return s._outline;
  s._outlineYaw = s.yaw; s._outlineX = s.pos.x; s._outlineZ = s.pos.z;
  // (the local outline is shared by every ship built on the model)
  const local = s.model.footprint ||= hullFootprint(s.model, s.def);
  const out = s._outline ||= new Float64Array(local.length);
  const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
  for (let i = 0; i < local.length; i += 2) {
    const lx = local[i], lz = local[i + 1];
    out[i] = s.pos.x + sn * lz + c * lx;
    out[i + 1] = s.pos.z + c * lz - sn * lx;
  }
  return out;
}

/** Share of a contact push the ship takes: none when she lies still at a berth, at moorings or on a beach; else 1/displacement. */
function contactMobility(s) {
  const still = (s.atBerth || s.moored || s.beached) && !s.tug && !s.yawRate && !s.vel.x && !s.vel.z;
  return still ? 0 : 1 / (s.def.L * s.def.B * s.def.T);
}

/** Moves the ship by (dx, dz) and takes off the way she had on into the contact (the push is along (nx, nz)). */
function pushShip(s, dx, dz, nx, nz, dt) {
  s.pos.x += dx; s.pos.z += dz;
  const along = Math.sin(s.yaw) * nx + Math.cos(s.yaw) * nz;
  if (s.speed * along < 0) s.speed *= Math.max(0, 1 - along * along);
  s.vel.x += dx / dt; s.vel.z += dz / dt;
}

/** Half-width of a ship's plan, flight deck overhang included, plus a margin. */
function halfBeam(s) {
  const fd = s.def.flightDeck;
  return Math.max(s.def.B * 0.65, fd?.port || 0, fd?.stbd || 0) + 3;
}

/** Quick rejection: b lies clear abeam of a, (dx, dz) being b's offset from a. */
function clearAbeam(a, b, dx, dz) {
  const across = Math.abs(dx * Math.cos(a.yaw) - dz * Math.sin(a.yaw));
  return across > halfBeam(a) + halfBeam(b) + Math.abs(Math.sin(a.yaw - b.yaw)) * (b.def.L * 0.5 + 4);
}

/** Do the two outlines overlap along the normal of edge i of `poly`? (the same sums as in the full test below) */
function apartAlong(poly, i, A, B) {
  const j = i ? i - 2 : poly.length - 2;
  let ex = poly[i + 1] - poly[j + 1], ez = poly[j] - poly[i];
  const len = Math.sqrt(ex * ex + ez * ez);
  if (len < 1e-8) return false;
  ex /= len; ez /= len;
  let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
  for (let k = 0; k < A.length; k += 2) { const p = A[k] * ex + A[k + 1] * ez; if (p < minA) minA = p; if (p > maxA) maxA = p; }
  for (let k = 0; k < B.length; k += 2) { const p = B[k] * ex + B[k + 1] * ez; if (p < minB) minB = p; if (p > maxB) maxB = p; }
  return maxA - minB <= 0 || maxB - minA <= 0;
}

/**
 * Separates two hulls that overlap. Returns whether they were in contact.
 * @param {Uint16Array} [seen] @param {number} [at] where the edge that kept this pair apart last time is remembered: it nearly always still does
 */
export function separatePair(a, b, dt, seen, at = 0) {
  if (!(dt > 0) || a.sunk || b.sunk || a.stowedIn || b.stowedIn) return false;
  // (a craft backing out of her mother's dock is inside the mother's outline until she is clear)
  if (a.launchHost === b || b.launchHost === a) return false;
  const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
  if (dx * dx + dz * dz > (a.radius + b.radius) ** 2) return false;
  // (one passing over the other's keel or under her deck: not at the same level)
  if (a.heave + a.def.D < b.heave - b.def.T || b.heave + b.def.D < a.heave - a.def.T) return false;
  const ma = contactMobility(a), mb = contactMobility(b);
  if (!ma && !mb) return false;
  if (clearAbeam(a, b, dx, dz) || clearAbeam(b, a, dx, dz)) return false;
  // separating-axis test over both outlines' edge normals; keep the axis of least overlap
  const A = worldOutline(a), B = worldOutline(b);
  if (seen && seen[at]) { const e = seen[at] - 1, inA = e < A.length, k = inA ? e : e - A.length; if (k < (inA ? A : B).length && apartAlong(inA ? A : B, k, A, B)) return false; }
  let depth = Infinity, nx = 0, nz = 0;
  for (let side = 0; side < 2; side++) {
    const poly = side ? B : A;
    for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
      let ex = poly[i + 1] - poly[j + 1], ez = poly[j] - poly[i];
      const len = Math.sqrt(ex * ex + ez * ez);
      if (len < 1e-8) continue;
      ex /= len; ez /= len;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (let k = 0; k < A.length; k += 2) { const p = A[k] * ex + A[k + 1] * ez; if (p < minA) minA = p; if (p > maxA) maxA = p; }
      for (let k = 0; k < B.length; k += 2) { const p = B[k] * ex + B[k + 1] * ez; if (p < minB) minB = p; if (p > maxB) maxB = p; }
      const aBelow = maxA - minB, bBelow = maxB - minA;
      if (aBelow <= 0 || bBelow <= 0) { if (seen) seen[at] = 1 + i + (side ? A.length : 0); return false; }
      // (n points from a to b)
      if (Math.min(aBelow, bBelow) < depth) { depth = Math.min(aBelow, bBelow); nx = aBelow < bBelow ? ex : -ex; nz = aBelow < bBelow ? ez : -ez; }
    }
  }
  // Out of contact no faster than they are moving (closing speed, way on, swing of the ends): no jolt.
  const closing = Math.max(0, (a.vel.x - b.vel.x) * nx + (a.vel.z - b.vel.z) * nz);
  const swing = Math.abs(a.yawRate || 0) * a.radius + Math.abs(b.yawRate || 0) * b.radius;
  const push = Math.min(depth + 0.001, dt * (Math.max(1, closing, Math.abs(a.speed), Math.abs(b.speed)) + swing)) / (ma + mb);
  if (ma) pushShip(a, -nx * push * ma, -nz * push * ma, -nx, -nz, dt);
  if (mb) pushShip(b, nx * push * mb, nz * push * mb, nx, nz, dt);
  return true;
}

let X = new Float64Array(0), Z = new Float64Array(0), still = new Uint8Array(0), apart = new Uint16Array(0);

/** One fixed step of hull contact over the whole fleet. */
export function resolveShipContacts(list, dt) {
  if (!(dt > 0)) return;
  // a craft launched from a well deck is her mother's no longer once she is clear of the mother's hull
  for (const c of list) {
    const H = c.launchHost;
    if (!H) continue;
    const dx = c.pos.x - H.pos.x, dz = c.pos.z - H.pos.z;
    const across = Math.abs(dx * Math.cos(H.yaw) - dz * Math.sin(H.yaw)), along = Math.abs(dx * Math.sin(H.yaw) + dz * Math.cos(H.yaw));
    if (H.sunk || c.sunk || across > (H.def.B + c.def.B) / 2 || along > H.def.L / 2 + c.radius) c.launchHost = null;
  }
  // a few passes: a push out of one contact can make another
  // (places and radii side by side: nearly every one of the thousands of pairs is told apart by them alone)
  const n = list.length;
  if (X.length < n) { X = new Float64Array(n); Z = new Float64Array(n); still = new Uint8Array(n); apart = new Uint16Array(n * n); }
  // (one lying still is not moved by a contact, so it stays so for the step: two such have nothing to settle)
  for (let i = 0; i < n; i++) { X[i] = list[i].pos.x; Z[i] = list[i].pos.z; still[i] = contactMobility(list[i]) ? 0 : 1; }
  for (let pass = 0; pass < 4; pass++) {
    let any = false;
    for (let i = 1; i < n; i++) {
      const a = list[i];
      if (a.sunk || a.stowedIn) continue;
      for (let j = 0; j < i; j++) {
        const dx = X[j] - X[i], dz = Z[j] - Z[i], reach = a.radius + list[j].radius;
        if (dx * dx + dz * dz > reach * reach || (still[i] && still[j]) || !separatePair(a, list[j], dt, apart, i * X.length + j)) continue;
        any = true;
        X[i] = a.pos.x; Z[i] = a.pos.z; X[j] = list[j].pos.x; Z[j] = list[j].pos.z;
      }
    }
    if (!any) break;
  }
}
