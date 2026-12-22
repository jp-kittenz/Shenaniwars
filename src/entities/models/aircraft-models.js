import {
  PAINT, TEAM, DARK, STEEL, RUBBER, GLASS, LENS, box, cyl, tubeX, tubeZ, sphere, cone, mirror, place, fuselage, wing, wingLine, fin, ring, stringer,
  stationAt, halfWidthAt, rotor, smallRotor, navLights, pitot, antenna, heliLeg, ejectionSeat, jetTub, flightDeck, cabin, shell, addShell, angleAt,
  COCKPIT, COCKPIT2, CABIN, CABIN2, FLOOR, tagInterior,
} from './aerokit.js';
import { cutFuselage } from './cockpits.js';
import { side, star, smoothNormals, tessellatePaint } from './kit.js';
import { INT } from './cabs.js';
import { bothSides, sideNumber, wingStar, gearLegs, glazedNose, noseLeg, rotorHeads, hindNose } from './aircraft-parts.js';

/**
 * Torsa aircraft, rebuilt on the aircraft kit (aerokit.js): fuselages lofted through many stations with hollow
 * skins where people sit (cockpit tubs, cabins), canopies whose frames follow the glass, airfoil wings / fins /
 * blades, rotor heads, detailed gear and stores; cockpits and cabins are furnished (seats, panels, consoles, troop
 * seats, overhead services). Ground coordinates, +Z forward, +X left.
 */

const seatG = (def, i) => ({ x: def.seats[i].pos[0], y: def.seats[i].pos[1] + def.ride, z: def.seats[i].pos[2] });
const STAR = (x, y, z, r, sgn = 1) => side(star(r).map(([u, v]) => [u + z, v + y]), 0.02, TEAM, x + sgn * 0.0);

/** B-8 rocket pod (20 × 80 mm) on a pylon. */
function b8(x, y, z, r = 0.22, len = 1.6) {
  const p = [tubeZ(r, r, z - len / 2, z + len / 2, x, y, 14, 0x5d6450), cone(r, 0.35, 14, x, y, z + len / 2 + 0.17, 0x5d6450, Math.PI / 2),
    tubeZ(r * 1.02, r * 1.02, z - len / 2, z - len / 2 + 0.06, x, y, 14, DARK), box(0.06, 0.28, len * 0.5, x, y + r + 0.12, z, DARK)];
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; p.push(tubeZ(0.035, 0.035, z - len / 2 - 0.02, z - len / 2 + 0.02, x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, 6, RUBBER)); }
  return p;
}

/** Free-fall bomb with tail fins on a pylon. */
function bomb(x, y, z, r = 0.17, len = 1.5) {
  return [tubeZ(r, r * 0.8, z - len * 0.35, z + len * 0.3, x, y, 12, 0x4f5a3a), cone(r, len * 0.25, 12, x, y, z + len * 0.42, 0x4f5a3a, Math.PI / 2),
    ...[0, 1, 2, 3].map((k) => place(box(0.012, r * 1.6, 0.3, 0, r * 0.6, 0, 0x4f5a3a), x, y, z - len * 0.4, 0, 0, (k * Math.PI) / 2)),
    box(0.05, 0.25, len * 0.45, x, y + r + 0.1, z, DARK)];
}

/** Air-to-air missile on a rail. */
function aam(x, y, z, len = 2.2, r = 0.07, color = 0xd9dcd8) {
  return [tubeZ(r, r, z - len / 2, z + len / 2 - 0.25, x, y, 8, color), cone(r, 0.3, 8, x, y, z + len / 2 - 0.1, color, Math.PI / 2),
    ...[0, 1, 2, 3].map((k) => place(box(0.01, 0.14, 0.22, 0, 0.1, 0, color), x, y, z - len / 2 + 0.15, 0, 0, (k * Math.PI) / 2 + Math.PI / 4)),
    ...[0, 1, 2, 3].map((k) => place(box(0.01, 0.1, 0.12, 0, 0.08, 0, color), x, y, z + len / 2 - 0.5, 0, 0, (k * Math.PI) / 2 + Math.PI / 4)),
    box(0.05, 0.1, len * 0.7, x, y + r + 0.05, z, DARK)];
}

/** Jet engine nozzle (afterburner petals) facing aft at z. */
function nozzle(x, y, z, r, len = 0.5) {
  const p = [tubeZ(r * 0.92, r, z - len, z, x, y, 16, 0x3a3c3e), tubeZ(r * 0.7, r * 0.7, z - len - 0.01, z - len + 0.05, x, y, 14, 0x1a1a1a), cyl(r * 0.45, r * 0.45, 0.02, 12, x, y, z - len * 0.6, 0x5a3a2a, Math.PI / 2)];
  for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; p.push(box(0.01, 0.02, len * 0.9, x + Math.cos(a) * r * 0.96, y + Math.sin(a) * r * 0.96, z - len / 2, DARK)); }
  return p;
}

/** Cockpit assembly for a single-seat (or tandem) jet: opened fuselage, side skins, tub, canopy glass and frames. */
function jetCockpit(def, st, o) {
  const sq = o.sq ?? 2.6, hull = [], glass = [];
  const seat = seatG(def, 0);
  for (const sgn of [1, -1]) addShell(shell(st, { mode: 'side', sign: sgn, z0: o.z0 + 0.04, z1: o.z1 - 0.04, v0: o.floor, v1: o.sill, sq, nv: 3, dz: 0.3 }), hull, glass);
  // canopy profile: at least 1.12 m over every seat (headbox clearance), as wide as the fuselage at the sill
  const seatsZ = [[seat.z, seat.y], ...(o.extra || []).map(([, y, z]) => [z, y])];
  const canProf = o.canopy.map(([z, top]) => { let t = top; for (const [sz, sy] of seatsZ) if (Math.abs(z - (sz - 0.35)) < 0.75) t = Math.max(t, sy + 1.12 - Math.abs(z - (sz - 0.35)) * 0.15); return [z, t]; });
  o = { ...o, canopy: canProf };
  const cst0 = canProf.map(([z, t]) => [z, halfWidthAt(st, z, o.sill + 0.01, sq) + 0.01, o.sill - (t - o.sill), t]);
  const tub = jetTub(st, seat, { z0: o.z0, z1: o.z1, floor: o.floor, sill: o.sill, panelZ: o.panelZ, sq, walls: false,
    top: (z) => stationAt(cst0, z)[3], cw: (z, y) => halfWidthAt(cst0, z, y, 2.6) });
  hull.push(...tub.parts); glass.push(...tub.glass);
  for (const [x, y, z] of o.extra || []) {
    hull.push(...tagInterior([...ejectionSeat(x, y, z), box(0.7, 0.36, 0.08, x, o.sill - 0.02, z + 0.74, COCKPIT, -0.25),
      box(0.36, 0.26, 0.02, x, o.sill + 0.02, z + 0.69, 0x2f7a5c, -0.25), box(0.75, 0.05, 0.3, x, o.sill + 0.2, z + 0.85, COCKPIT)]));
  }
  // canopy: lower edge on the sill, as wide as the fuselage there
  const cst = o.canopy.map(([z, top]) => { const hw = halfWidthAt(st, z, o.sill + 0.01, sq) + 0.01; return [z, hw, o.sill - (top - o.sill), top]; });
  // fixed windscreen (front of the first bow) and the opening canopy behind it, hinged at its rear edge
  const zb = o.bows[0], wsSt = [...cst.filter((c) => c[0] > zb), stationAt(cst, zb)], caSt = [stationAt(cst, zb), ...cst.filter((c) => c[0] < zb)];
  glass.push(fuselage(wsSt, GLASS, 0, 18));
  hull.push(...ring(cst, zb, { a0: 0.02, a1: Math.PI - 0.02, w: o.bowW ?? 0.07, d: 0.08 }));
  for (const a of [0.03, Math.PI - 0.03]) hull.push(...stringer(wsSt, zb, wsSt[0][0], a, { w: 0.05, n: 3 }));
  const cg = [], cgl = [];
  if (o.rearPanel) {
    // rear cockpit under a mostly solid canopy with two side windows (MiG-31 style)
    const zs = o.rearPanel, front = [stationAt(cst, zb), ...cst.filter((c) => c[0] < zb && c[0] > zs), stationAt(cst, zs)];
    cgl.push(fuselage(front, GLASS, 0, 18));
    const back = [stationAt(cst, zs), ...cst.filter((c) => c[0] < zs)];
    const sh = shell(back, { mode: 'band', yFloor: o.sill + 0.02, z0: back[back.length - 1][0], z1: zs, v0: 0, v1: 1, sq: 2.6, dz: 0.15, nv: 10, inner: COCKPIT2,
      holes: [{ z0: zs - 0.95, z1: zs - 0.12, v0: 0.1, v1: 0.38, glass: true }, { z0: zs - 0.95, z1: zs - 0.12, v0: 0.62, v1: 0.9, glass: true }] });
    if (sh.outer) cg.push(sh.outer); if (sh.inner) cg.push(sh.inner); if (sh.glass) cgl.push(sh.glass);
  } else cgl.push(fuselage(caSt, GLASS, 0, 18));
  for (const z of o.bows.slice(1)) cg.push(...ring(cst, z, { a0: 0.02, a1: Math.PI - 0.02, w: o.bowW ?? 0.06, d: 0.07 }));
  cg.push(...ring(cst, zb - 0.06, { a0: 0.02, a1: Math.PI - 0.02, w: 0.05, d: 0.06, grow: 0.02 }));
  for (const a of [0.03, Math.PI - 0.03]) cg.push(...stringer(caSt, caSt[caSt.length - 1][0], zb, a, { w: 0.05 }));
  if (o.mirrorZ) {
    const c = Math.min(o.mirrorZ, zb - 0.06);
    cg.push(box(0.1, 0.05, 0.03, 0, stationAt(cst, c)[3] - 0.037, c, INT.CHROME));
  }
  const zh = caSt[caSt.length - 1][0], yh = o.sill;
  for (const g of [...cg, ...cgl]) g.translate(0, -yh, -zh);
  const canopy = { side: 0, x: 0, y: yh, z: zh, axis: 'x', open: -0.75, geo: cg, glass: cgl, glassAlways: true, seats: [0] };
  return { hull, glass, cabin: { zB: o.z0, zF: 1e3, seats: [0], wheel: { ...tub.stick, tilt: 0 }, doors: [canopy] } };
}

/**
 * Helicopter / transport body: the fuselage opened over the flight deck and the cabin, framed glazing around the
 * flight deck, a hollow cabin with windows and a sliding door (left side), the flight deck furnished, and the
 * cabin / hold interior (drawn with the interior).
 */
function heliBody(def, st, o) {
  const sq = o.sq, d = o.deck, b = o.bay, hull = [], glass = [];
  let cut = st;
  if (b) cut = cutFuselage(cut, b.z0, b.z1, b.floor);
  cut = d.nose ? cut.filter((c) => c[0] <= d.z0) : cutFuselage(cut, d.z0, d.z1, d.floor);
  if (d.roundChin) {
    if (!o.roundBelly) cut = [stationAt(cut, d.z0), ...cut.filter((c) => c[0] < d.z0)];
    hull.push(shell(st, { mode: 'belly', yFloor: d.floor, z0: d.z0, z1: d.z1, sq, dz: 0.095, nv: 14, v0: 0, v1: 1 }).outer);
  }
  if (b?.rampCut) {
    hull.push(fuselage(cut.filter((c) => c[0] <= b.z0), PAINT, 0, o.segs, sq));
    cut = [...cut.filter((c) => c[0] > b.floorZ0), [...stationAt(st, b.floorZ0).slice(0, 3), b.floor]];
  }
  if (o.roundBelly) hull.push(shell(st, { mode: 'belly', yFloor: b.floor, z0: b.floorZ0, z1: d.z0, sq, dz: 0.22, nv: 12, v0: 0, v1: 1 }).outer);
  else hull.push(fuselage(cut, PAINT, 0, o.segs || 20, sq));
  // Where the fuselage is cut open (flight deck, cabin / hold) the lower body is squashed under the floor and its
  // sides curve in below the floor line, leaving a slot to the shell above: close it with a strip of side skin
  // following the original section, from below the floor up to it.
  const skirt = (za, zb, floor) => {
    let a = null, b = null;
    for (let z = Math.min(za, zb); z <= Math.max(za, zb); z += 0.1) { if (stationAt(st, z)[2] < floor - (o.skirtGap ?? 0.45)) { if (a === null) a = z; b = z; } }
    if (a === null || b - a < 0.3) return;
    for (const sg of [1, -1]) addShell(shell(st, { mode: 'side', z0: a, z1: b, v0: floor - 0.35, v1: floor + 0.03, sign: sg, sq, dz: 0.3, nv: 2, thick: 0.03 }), hull, glass);
  };
  if (b && !o.roundBelly) skirt(b.z0, b.z1, b.floor);
  if (!d.nose && !d.roundChin) skirt(d.z0, d.z1, d.floor);
  for (let z = d.z0 + 0.05; z < (d.floorEnd ?? d.z1 - 0.3); z += 0.25) hull.push(box(Math.max(0.2, halfWidthAt(st, z + 0.25, d.floor + 0.05, sq) * 2 - 0.12), 0.03, 0.25, 0, d.floor + 0.015, z + 0.125, FLOOR));
  const holes = d.holes || [{ z0: d.z1 - 0.85, z1: d.z1 - 0.12, v0: 0.2, v1: 0.47, glass: true }, { z0: d.z1 - 0.85, z1: d.z1 - 0.12, v0: 0.53, v1: 0.8, glass: true },
    { z0: d.z0 + 0.25, z1: d.z1 - 1.0, v0: 0.06, v1: 0.36, glass: true }, { z0: d.z0 + 0.25, z1: d.z1 - 1.0, v0: 0.64, v1: 0.94, glass: true },
    { z0: d.z1 - 1.5, z1: d.z1 - 1.0, v0: 0.42, v1: 0.58, glass: true }];
  if (d.nose) d.nose(st, d, sq, hull, glass);
  else {
    addShell(shell(st, { mode: 'band', yFloor: d.floor, z0: d.z0, z1: d.z1 + 0.05, v0: 0, v1: 1, sq, dz: 0.2, nv: o.nv || 14, holes, thick: 0.03 }), hull, glass);
  }
  const pil = seatG(def, 0);
  const crew = [pil];
  if (def.seats[1] && Math.abs(def.seats[1].pos[2] - def.seats[0].pos[2]) < 0.3) crew.push(seatG(def, 1));
  else if (d.copilot) crew.push({ x: -pil.x, y: pil.y, z: pil.z });
  // panel width: the narrowest the nose gets over the panel's height and depth; roof: the lowest skin over the deck
  let pwMin = 1e9, roofMin = 1e9;
  for (let z = d.panelZ - 0.1; z <= d.panelZ + 0.4; z += 0.1) for (let y = d.sill; y <= d.sill + 0.55; y += 0.1) pwMin = Math.min(pwMin, halfWidthAt(st, z, y, sq));
  for (let z = d.panelZ - 0.8; z <= d.panelZ; z += 0.1) roofMin = Math.min(roofMin, stationAt(st, z)[3] - 0.08);
  const fd = flightDeck(crew, { sill: d.sill, w: pwMin * 2 - 0.12, zPanel: d.panelZ, floor: d.floor, yRoof: roofMin });
  hull.push(...fd.parts);
  for (const i of d.rearSeats || []) { const q = seatG(def, i); hull.push(...tagInterior([box(0.46, 0.1, 0.44, q.x, q.y - 0.05, q.z, 0x3b4036), box(0.46, 0.6, 0.1, q.x, q.y + 0.3, q.z - 0.25, 0x3b4036, -0.12), box(0.3, q.y - d.floor - 0.1, 0.3, q.x, (q.y + d.floor) / 2 - 0.05, q.z, DARK)])); }
  const seats = [0, ...(crew.length > 1 && !d.copilot ? [1] : []), ...(d.rearSeats || [])];
  const cabinRec = { zB: d.z0, zF: 1e3, seats, wheel: { ...fd.stick, kind: d.stick ? 'stick' : 'cyclic', tilt: 0 }, doors: [], parts: [], ownBay: !!b };
  if (b) {
    const wv = b.winV || [0.14, 0.23];
    const winHalf = b.winHalf ?? 0.17;
    const windowPair = (zc) => bothSides(zc - winHalf, zc + winHalf, wv[0], wv[1]);
    // no windows in the skin the sliding door replaces
    const bh = b.wins.flatMap(windowPair).filter((w) => !b.doorTop || (w.v0 > 0.5 && !b.bothSides) || w.z1 < b.door[0] || w.z0 > b.door[1]);
    if (b.round) for (const w of bh) w.round = true;
    if (b.door) bh.push({ z0: b.door[0], z1: b.door[1], v0: 0, v1: b.doorTop ?? 0.3 });
    if (b.bothSides) bh.push({ z0: b.door[0], z1: b.door[1], v0: 1 - b.doorTop, v1: 1 });
    addShell(shell(st, { mode: 'band', yFloor: b.floor, openBottom: b.openBottom, z0: b.z0, z1: d.z0, v0: 0, v1: 1, sq, dz: o.nv ? 0.2 : 0.3, nv: o.nv || 14, holes: bh, inner: CABIN2 }), hull, glass);
    if (o.roundBelly) {
      // bulkhead following the round section
      const [, hw, yb, yt] = stationAt(st, d.z0);
      hull.push(fuselage([d.z0, d.z0 - 0.05].map((zc) => [zc, hw - 0.045, yb + 0.035, yt - 0.035]), COCKPIT2, 0, 32, sq));
    } else {
      hull.push(box(halfWidthAt(st, d.z0, (d.floor + d.roof) / 2, sq) * 2 - 0.1, d.roof - b.floor, 0.05, 0, (d.roof + b.floor) / 2, d.z0 - 0.02, COCKPIT2));
    }
    cabinRec.parts = cabin({ door: b.door, bothSides: b.bothSides, bareSkin: b.bareSkin, z0: (b.floorZ0 ?? b.z0) + 0.05, z1: d.z0 - 0.05, floor: b.floor, roof: b.roof, wallX: (z, y) => halfWidthAt(st, z, Math.min(y, b.roof - 0.05), sq) - 0.05 });
    if (!b.openRear) cabinRec.parts.push(box(halfWidthAt(st, b.z0, (b.floor + b.roof) / 2, sq) * 2 - 0.15, b.roof - b.floor - 0.1, 0.05, 0, (b.floor + b.roof) / 2, b.z0 + 0.04, CABIN2));
    if (b.door) {
      const dzc = (b.door[0] + b.door[1]) / 2, L = b.door[1] - b.door[0], h = Math.min(1.75, b.roof - b.floor - 0.3),
        dx = halfWidthAt(st, dzc, b.floor + h * 0.6, sq) + 0.025;
      if (b.doorTop) {
        // door cut from the fuselage skin itself, sliding back along a rail that follows the section
        const parts = [], pane = [], paneHoles = b.openRear ? [] : [{ ...windowPair(dzc)[0], round: b.round }];
        const panel = { mode: 'band', yFloor: b.floor, z0: b.door[0] - 0.019, z1: b.door[1] + 0.019, v0: 0, v1: b.doorTop + 0.005, sq, dz: 0.146, nv: 12,
          holes: paneHoles, thick: 0.049, inner: CABIN };
        addShell(shell(st, panel), parts, pane);
        const seam = shell(st, { ...panel, color: DARK, holes: [{ z0: panel.z0 + 0.034, z1: panel.z1 - 0.034, v0: 0.005, v1: panel.v1 - 0.005 }] });
        parts.push(seam.outer.translate(0.009, 0, 0));
        for (const g of [...parts, ...pane]) g.translate(0.031 - dx, -b.floor, -dzc);
        const open = (b.slideDir ?? -1) * (L + 0.075), zRail = dzc + open / 2, [, hw, yb, yt] = stationAt(st, zRail), aFloor = angleAt(st, zRail, b.floor, sq),
          a = aFloor + (Math.PI - 2 * aFloor) * b.doorTop;
        const yRail = (yt + yb + (yt - yb) * Math.sign(a) * Math.abs(Math.sin(a)) ** (2 / sq)) / 2, xRail = hw * Math.cos(a) ** (2 / sq);
        const rail = box(0.096, 0.046, 2 * L + 0.158, xRail + 0.016, yRail + 0.032, zRail, STEEL);
        hull.push(...(b.bothSides ? mirror([rail]) : [rail]));
        for (const s of [-1, 1]) parts.push(box(0.144, 0.073, 0.091, xRail - dx - 0.011, yRail - b.floor - 0.019, s * L * 0.361, DARK));
        const xHandle = halfWidthAt(st, dzc + L * 0.37, b.floor + h * 0.49, sq);
        parts.push(box(0.093, 0.046, 0.168, xHandle - dx + 0.051, h * 0.49, L * 0.37, STEEL));
        const door = { side: 1, x: dx, y: b.floor, z: dzc, axis: 'slide', open, seats: b.doorSeats, geo: parts, glass: pane, glassAlways: true };
        cabinRec.doors.push(door);
        if (b.bothSides) {
          const other = (geos) => mirror(geos).slice(geos.length);
          cabinRec.doors.push({ ...door, side: -1, x: -dx, geo: other(parts), glass: other(pane) });
        }
      } else {
        cabinRec.doors.push({ side: 1, x: dx, y: b.floor + 0.05, z: dzc, axis: 'slide', open: -(L + 0.1), seats: b.doorSeats,
          geo: [box(0.05, h, L + 0.04, 0, h / 2, 0, PAINT), box(0.06, 0.04, L, 0.01, h, 0, DARK), box(0.05, 0.05, 0.12, 0.03, h * 0.5, -L * 0.4, INT.CHROME),
            box(0.03, h - 0.15, L - 0.1, -0.03, h / 2, 0, CABIN)],
          glass: [box(0.02, 0.34, Math.min(0.34, L - 0.3), 0.02, h * 0.72, 0.1, GLASS)] });
      }
    }
  }
  return { hull, glass, cabin: cabinRec };
}

/** Pintle PKT door gun: { yaw, pitch }. */
function lmg(barrel) {
  return {
    yaw: [box(0.06, 0.5, 0.06, 0, -0.3, 0, DARK), box(0.2, 0.06, 0.2, 0, -0.06, 0, STEEL)],
    pitch: [box(0.12, 0.15, 0.85, 0, 0, 0.3, DARK), box(0.16, 0.18, 0.22, 0.13, -0.04, 0.18, 0x4a5530), tubeZ(0.025, 0.02, 0.6, 0.6 + barrel, 0, 0.02, 8, STEEL),
      box(0.04, 0.12, 0.06, 0, -0.1, -0.05, DARK)],
  };
}

/**
 * Su-25 "Frogfoot": slab-sided armoured nose with the laser window, bubble canopy over a titanium tub, straight
 * shoulder wing with ten pylons and split-flap wingtip pods, engine nacelles along the fuselage, tall fin.
 */
function strikejetModel(def) {
  const sq = 2.89, color = 0x545967;
  const st = [[6.114, 0.056, 1.469, 1.536], [5.862, 0.256, 1.247, 1.618], [5.317, 0.358, 1.168, 1.772], [4.729, 0.482, 1.128, 1.946],
    [4.341, 0.546, 1.112, 2.047], [3.552, 0.559, 1.103, 2.474], [2.549, 0.571, 1.105, 2.719], [1.32, 0.555, 1.107, 2.728], [0.117, 0.524, 1.112, 2.735],
    [-1.17, 0.483, 1.151, 2.712], [-2.63, 0.396, 1.351, 2.729], [-3.455, 0.34, 1.677, 2.742], [-4.51, 0.282, 1.976, 2.763], [-5.759, 0.204, 2.253, 2.721],
    [-6.053, 0.113, 2.356, 2.621]];
  const spec = jetCockpit(def, st,
    { z0: 2.549, z1: 4.341, floor: 1.491, sill: 1.988, panelZ: 4.021, sq,
      canopy: [[4.341, 2.053], [3.712, 2.545], [3.231, 2.859], [2.914, 2.876], [2.549, 2.732]], bows: [3.704, 2.817] });
  const w = { x0: 0.773, x1: 6.021, le0: 1.256, c0: 2.831, le1: -0.636, c1: 0.957, y0: 2.333, y1: 2.014, t0: 0.125, t1: 0.113 };
  const o = { x0: 0.092, x1: 2.012, le0: -4.199, c0: 1.737, le1: -5.023, c1: 0.763, y0: 2.721, y1: 2.831, t0: 0.103, t1: 0.078 };
  const parts = [fuselage(cutFuselage(st, 2.549, 4.341, 1.491), PAINT, 0, 22, sq), ...spec.hull, ...sideNumber(st, sq, '13', 1.757, 3.861, 0.073, 0xad4533),
    ...pitot(5.906, 6.924, 1.557), tubeZ(0.047, 0.033, 6.238, 6.364, 0, 1.557, 8, STEEL), box(0.196, 0.127, 0.239, 0, 1.318, 5.841, color),
    box(0.147, 0.082, 0.041, 0, 1.323, 5.968, LENS), box(0.224, 0.193, 1.162, 0.265, 1.205, 4.262, color),
    tubeZ(0.039, 0.033, 4.733, 5.2, 0.32, 1.25, 9, STEEL), tubeZ(0.039, 0.033, 4.736, 5.191, 0.226, 1.25, 9, STEEL),
    side([[0.371, 2.709], [0.192, 2.992], [0.069, 2.992], [0.167, 2.705]], 0.047, color),
    side([[-2.714, 2.591], [-4.225, 4.813], [-4.356, 4.877], [-4.958, 4.877], [-5.493, 2.587]], 0.146, PAINT),
    side([[-4.626, 4.833], [-4.954, 4.833], [-5.444, 2.715], [-5.071, 2.715]], 0.154, color),
    ...mirror([side(star(0.283, -4.344, 3.89), 0.017, 0xb15044, 0.074),
      fuselage([[2.016, 0.328, 1.235, 2.101], [1.781, 0.398, 1.144, 2.263], [1.168, 0.454, 1.116, 2.347], [-0.381, 0.451, 1.114, 2.343],
          [-1.886, 0.419, 1.134, 2.262], [-2.701, 0.389, 1.27, 2.152], [-3.014, 0.348, 1.369, 2.097]],
        PAINT, 0.784, 18, 2.47),
      tubeZ(0.334, 0.339, 1.958, 2.062, 0.784, 1.672, 16, color), tubeZ(0.284, 0.291, 2.021, 2.078, 0.784, 1.672, 16, DARK),
      sphere(0.113, 0.785, 1.676, 2.073, STEEL, 1, 1, 0.55, 10, 6), ...nozzle(0.784, 1.727, -2.988, 0.337, 0.357), wing(w), wingStar(w, 4.643, 0.331, 0xaf473b),
      wingLine(w, 0.724, 0.032, 0.524, color), wingLine(w, 0.706, 0.548, 0.972, color), wingLine(w, 0.137, 0.068, 0.941, color), wing(o),
      wingLine(o, 0.711, 0.07, 0.948, color), tubeZ(0.144, 0.118, -1.863, -0.311, 6.028, 2.016, 14, PAINT),
      cone(0.119, 0.347, 12, 6.028, 2.016, -0.152, color, Math.PI / 2), box(0.265, 0.043, 0.716, 6.029, 2.018, -1.649, color),
      ...b8(2.7, 1.559, 0.02, 0.218, 1.618), ...b8(3.5, 1.501, -0.258, 0.208, 1.553), ...bomb(2.164, 1.536, 0.16), ...bomb(4.32, 1.479, -0.551, 0.133, 1.186),
      side([[0.973, 1.907], [1.032, 1.559], [0.398, 1.58], [0.351, 1.948]], 0.058, 0xc4c7c6, 1.218)]),
    ...navLights(6.039, 2.038, -0.083)];
  for (const s of [-1, 1]) {
    for (const x of [2.164, 2.7, 3.5, 4.32, 5.036]) {
      const z = 0.76 - 0.312 * x;
      parts.push(box(0.077, 0.397, 0.916, s * x, 1.898, z, color), box(0.116, 0.055, 0.946, s * x, 1.703, z, STEEL),
        box(0.085, 0.196, 0.465, s * x, 2.091, z - 0.109, color));
    }
    for (let j = 0; j < 5; j++) parts.push(box(0.041, 0.186, 0.041, s * 1.214, 1.706, -0.2 - j * 0.091, color, 0.189));
  }
  return { scheme: { base: [0x454956, 0x787d8c, 0x999faf], belly: 0xabb4bf, scale: 1.74, seed: 18, panels: true }, gear: gearLegs(def, 1.145, 2.223),
    hull: tessellatePaint(parts, 0.687), glass: spec.glass, cabin: spec.cabin };
}

/**
 * Mi-8MTV-5: framed glazed flight deck with side blisters, hollow cabin with windows, sliding door, troop seats
 * and overhead services, clamshell doors, twin engines with dust protectors, five-blade rotor, external tanks, B-8
 * outriggers.
 */
function transportheliModel(def) {
  const st = [[6.031, 0.059, 1.165, 1.285], [5.863, 0.439, 1.035, 1.471], [5.499, 0.793, 0.908, 1.863], [5.171, 1.028, 0.841, 2.562],
    [4.761, 1.152, 0.803, 3.076], [4.272, 1.208, 0.782, 3.33], [3.499, 1.248, 0.746, 3.411], [2.301, 1.249, 0.731, 3.414], [-1.422, 1.25, 0.731, 3.361],
    [-2.559, 1.213, 0.79, 3.307], [-3.173, 1.048, 1.171, 3.234], [-4.266, 0.761, 1.986, 3.216], [-4.971, 0.529, 2.358, 3.216], [-6.225, 0.412, 2.449, 3.147],
    [-9.724, 0.221, 2.643, 3.084], [-10.027, 0.19, 2.724, 3.062]];
  const spec = heliBody(def, st,
    { sq: 2.77, segs: 24, nv: 22, skirtGap: 0.17,
      deck: { z0: 3.514, z1: 5.399, floor: 1.574, sill: 2.061, panelZ: 4.791, roof: 3.081, copilot: true, nose: glazedNose },
      bay: { z0: -2.61, z1: 3.514, floor: 1.021, roof: 2.976, wins: [-2.09, -1.14, -0.228, 0.691, 1.652], winV: [0.156, 0.199], round: true, doorTop: 0.305,
        door: [2.238, 3.429], doorSeats: def.seats.map((seat, i) => i).slice(1) } });
  const parts = spec.hull, color = 4739900, olive = 0x686e52;
  parts.push(fuselage([[3.738, 0.577, 3.173, 3.449], [2.681, 0.984, 3.024, 3.91], [1.407, 1.01, 3.061, 4.264], [0.037, 1.041, 3.175, 4.361],
        [-1.216, 0.883, 3.201, 4.057], [-2.359, 0.656, 3.134, 3.401]],
      PAINT, 0, 18, 2.6),
    ...sideNumber(st, 2.77, '20', 2.631, 0.618, 0.091, 0xb83927), cyl(0.46, 0.677, 0.217, 16, 0, 4.293, 0, color),
    cyl(0.118, 0.152, 0.431, 12, 0, 4.531, 0, STEEL),
    side([[-9.187, 2.697], [-10.034, 2.722], [-10.914, 4.365], [-10.579, 4.562], [-9.263, 3.047]], 0.307, PAINT),
    tubeX(0.176, 0.635, -0.143, 4.387, -10.636, 14, color), box(0.065, 0.711, 0.067, 0, 2.45, -9.298, STEEL, -0.531),
    box(0.065, 0.829, 0.067, 0, 2.428, -8.876, STEEL, 0.702), box(0.127, 0.068, 0.551, 0, 2.123, -9.192, DARK),
    box(0.111, 0.893, 0.123, 0, 0.653, 3.674, STEEL, -0.134), box(0.099, 0.085, 1.371, 1.179, 1.056, 2.842, color),
    tubeX(0.078, 0.426, 0, 0.272, 3.723, 12, STEEL),
    ...mirror([tubeX(0.272, 0.151, 0.135, 0.272, 3.723, 16, RUBBER), tubeX(0.149, 0.173, 0.135, 0.272, 3.723, 12, STEEL),
      wing({ x0: 0.067, x1: 1.64, le0: -7.514, c0: 0.713, le1: -7.668, c1: 0.489, y0: 2.791, y1: 2.763, t0: 0.162, t1: 0.125 }),
      fuselage([[3.519, 0.298, 3.297, 3.895], [3.185, 0.416, 3.216, 4.041], [1.627, 0.467, 3.209, 4.141], [0.928, 0.391, 3.246, 4.083],
          [0.461, 0.289, 3.237, 3.843]],
        PAINT, 0.53, 14, 2.44),
      tubeZ(0.312, 0.316, 3.47, 3.568, 0.53, 3.586, 14, olive), tubeZ(0.269, 0.268, 3.549, 3.581, 0.53, 3.586, 14, DARK),
      sphere(0.203, 0.53, 3.56, 3.582, color, 1, 1, 0.693, 12, 8), tubeX(0.323, 0.502, 0.946, 3.661, 0.545, 16, olive),
      tubeX(0.251, 0.092, 1.18, 3.661, 0.545, 16, DARK), tubeX(0.172, 0.046, 1.218, 3.661, 0.545, 14, 0x25241f),
      tubeZ(0.314, 0.314, -1.34, 1.755, 1.245, 1.168, 16, color), sphere(0.312, 1.245, 1.168, 1.752, PAINT, 1, 1, 1.259, 12, 8),
      sphere(0.312, 1.245, 1.168, -1.339, PAINT, 1, 1, 1.24, 12, 8),
      ...[-1.16, -0.495, 0.376, 1.558].map((z0) => tubeZ(0.331, 0.331, z0, z0 + 0.053, 1.245, 1.168, 14, olive)),
      ...heliLeg(1.54, -0.526, 0.385, 1.358, { w: 0.239 }), box(0.086, 1.634, 0.094, 1.379, 1.214, -0.532, STEEL, 0, 0, 0.219),
      box(0.266, 0.149, 0.997, 1.291, 1.573, 0.437, color), box(0.246, 0.133, 0.182, 1.29, 2.229, 0.871, color),
      box(1.801, 0.08, 0.071, 2.266, 1.541, 0.882, color), box(1.801, 0.08, 0.071, 2.266, 1.541, 0.081, color),
      box(0.068, 0.072, 0.914, 3.128, 1.538, 0.489, STEEL), box(1.927, 0.061, 0.064, 2.24, 1.898, 0.872, color, 0, 0, -0.382),
      box(0.12, 0.321, 0.427, 2.05, 1.377, 0.577, STEEL), ...b8(2.05, 1, 0.672, 0.214, 1.555), box(0.179, 0.132, 0.908, 2.857, 1.462, 0.494, color),
      box(0.137, 0.149, 0.161, 1.19, 1.457, -2.2, STEEL), box(0.137, 0.149, 0.161, 1.211, 1.457, 3.1, STEEL),
      side(star(0.232, -1.67, 2.398), 0.077, 0xa62725, 1.213)]));
  for (const s of [-1, 1]) {
    for (let j = 0; j < 4; j++) parts.push(box(0.051, 0.058, 0.954, s * (1.606 + j * 0.409), 1.536, 0.486, STEEL, 0, s * (j % 2 ? -0.483 : 0.483)));
    for (let j = 0; j < 6; j++) parts.push(box(0.057, 0.272, 0.042, s * 0.972, 3.693, 1.314 + j * 0.172, color, -0.22));
  }
  for (let i = 0; i < 3; i++) parts.push(box(0.334, 0.043, 0.801, 1.148, 0.533 + i * 0.196, 2.818, STEEL));
  for (const z of [2.45, 3.182]) parts.push(box(0.061, 0.675, 0.059, 1.037, 0.787, z, color));
  const parts2 = smallRotor(3, 1.44, 0.191, 0xbcbcb5);
  for (let i = 0; i < 3; i++) parts2.push(box(0.157, 0.037, 0.154, 1.357, 0, 0, 0xac352c).rotateY(i * 2 * Math.PI / 3));
  return { scheme: { base: [0x43513c, 0x626c48, 0x998660], belly: 0x96a9b2, scale: 2.06, panels: true }, glass: spec.glass, hull: tessellatePaint(parts, 0.691),
    cabin: spec.cabin, lamps: [0, 0.794, 5.116], mounts: { 1: lmg(def.mounts[1].barrel - 0.6), 2: lmg(def.mounts[2].barrel - 0.6) },
    rotors: [{ pos: [0, 4.714, 0], axis: 'y', dir: 1, rate: 22, geos: rotor(5, 9.02, 0.512, { droop: 0.114, hub: 0.287 }) },
      { pos: [-0.47, 4.387, -10.636], axis: 'x', dir: 1, rate: 60, geos: parts2.map((g) => g.rotateZ(Math.PI / 2)) }] };
}

/**
 * Mi-17 gunship (Mi-8AMTSh): armoured flight deck, long cabin with the door gunner, outriggers with B-8 pods and
 * Shturm ATGM racks, engines with dust protectors, five-blade rotor, nose gear.
 */
function gunshipModel(def) {
  const spec = heliBody(def,
    [[9.908, 0.102, 1.037, 1.259], [9.672, 0.453, 0.851, 1.767], [9.417, 0.573, 0.79, 2.238], [9.026, 0.692, 0.785, 2.605], [8.467, 0.761, 0.776, 2.827],
      [7.855, 0.779, 0.774, 2.831], [7.687, 0.812, 0.772, 2.723], [7.366, 0.847, 0.772, 3.182], [6.899, 0.916, 0.768, 3.438], [6.543, 0.986, 0.764, 3.488],
      [6.013, 1.179, 0.752, 3.359], [5.497, 1.256, 0.747, 3.416], [3.669, 1.281, 0.748, 3.457], [0.229, 1.244, 0.756, 3.503], [-0.788, 1.096, 0.818, 3.461],
      [-1.974, 0.929, 1.347, 3.303], [-3.013, 0.706, 1.707, 3.052], [-6.79, 0.433, 2.219, 3.003], [-9.758, 0.265, 2.465, 3.026], [-10.381, 0.177, 2.573, 3.105]],
    { sq: 2.51, segs: 24, nv: 24, skirtGap: 0.19,
      deck: { z0: 6.013, z1: 9.66, floor: 1.167, sill: 2.241, panelZ: 7.421, roof: 3.321,
        holes: [...bothSides(6.337, 7.228, 0.232, 0.481), ...bothSides(7.276, 7.629, 0.289, 0.484), ...bothSides(7.858, 9.045, 0.216, 0.483),
          ...bothSides(9.11, 9.499, 0.163, 0.476)] },
      bay: { z0: -0.477, z1: 6.013, floor: 0.96, roof: 3.016, wins: [5.692, 4.011, 3.281, 2.566, 1.819], winV: [0.151, 0.224], doorTop: 0.3,
        door: [4.327, 5.395], doorSeats: def.seats.slice(2).map((_, i) => i + 2) } });
  const hull = spec.hull, color = 0x485046;
  spec.cabin.seats.push(1);
  const o = { x0: 0.838, x1: 3.657, le0: 2.65, c0: 1.843, le1: 1.748, c1: 1.063, y0: 2.287, y1: 1.812, t0: 0.155, t1: 0.116 };
  hull.push(...flightDeck([seatG(def, 1)], { sill: 1.668, w: 1.033, zPanel: 8.927, floor: 1.167, yRoof: 2.752 }).parts,
    box(0.784, 0.381, 0.816, 0, 1.352, 6.922, COCKPIT2),
    fuselage([[6.365, 0.406, 3.179, 3.54], [5.756, 0.837, 3.146, 4.037], [4.058, 1.108, 3.163, 4.176], [2.136, 1.086, 3.275, 4.227],
        [0.592, 0.959, 3.176, 4.231], [-0.833, 0.762, 3.173, 4.118], [-2.472, 0.51, 2.919, 3.112]],
      PAINT, 0, 20),
    side([[-9.01, 2.581], [-10.296, 2.581], [-11.598, 5.124], [-11.069, 5.139], [-9.029, 3.001]], 0.302, PAINT),
    box(0.176, 0.113, 0.644, 0, 2.046, -9.957, color), box(0.079, 0.721, 0.081, 0, 2.333, -9.743, color, -0.584),
    sphere(0.382, 0, 0.907, 8.813, color, 1, 0.852, 1.36, 16, 9), tubeZ(0.079, 0.053, 8.988, 10.653, 0, 0.874, 12, STEEL),
    tubeZ(0.034, 0.021, 9.319, 10.694, 0, 2.115, 10, STEEL), ...noseLeg(6.679, 0.268, 1.141),
    ...mirror([tubeZ(0.421, 0.44, 5.713, 6.133, 0.479, 3.58, 16, color), tubeZ(0.352, 0.337, 6.124, 6.156, 0.479, 3.58, 16, DARK),
      sphere(0.24, 0.479, 3.588, 6.123, 0x858574, 1, 1, 0.737, 14, 8), tubeX(0.367, 0.531, 1.047, 3.604, 3.016, 16, color),
      tubeX(0.298, 0.099, 1.281, 3.604, 3.016, 14, DARK), tubeX(0.218, 0.077, 1.313, 3.604, 3.016, 14, 0x212321), wing(o), wingLine(o, 0.744, 0.173, 0.879),
      ...[2.35, 3.05].flatMap((x) => [...b8(x, 1.25, 1.294, 0.258, 1.532), box(0.112, 0.479, 0.625, x, 1.722, 1.351, color)]),
      box(0.224, 0.489, 0.918, 3.547, 1.659, 1.242, color),
      ...[-0.113, 0.113].flatMap((x) => [-0.109, 0.109].map((y) => tubeZ(0.096, 0.096, 0.433, 2, 3.55 + x, 1.65 + y, 10, 0x646847))),
      box(0.154, 0.917, 0.769, 1.75, 1.648, 1.667, color), tubeZ(0.193, 0.144, 0.658, 2.38, 1.75, 1.05, 14, PAINT),
      tubeZ(0.053, 0.047, 2.357, 3.2, 1.75, 1.05, 10, STEEL), ...heliLeg(1.455, 0.513, 0.386, 1.407),
      box(0.091, 1.197, 0.094, 1.31, 0.921, 0.488, STEEL, 0, 0, 0.286),
      wing({ x0: 0.078, x1: 1.681, le0: -8.209, c0: 0.892, le1: -8.511, c1: 0.539, y0: 2.761, y1: 2.806, t0: 0.137, t1: 0.109 }),
      side(star(0.283, -10.909, 4.53), 0.054, 0xad3930, 0.148), box(0.188, 0.121, 0.235, 1.182, 1.391, 4.864, color)]));
  for (const s of [-1, 1]) for (let j = 0; j < 6; j++) hull.push(box(0.076, 0.195, 0.044, s * 1.056, 3.639, 3.612 + j * 0.129, color, -0.319));
  return { scheme: { base: [0x485541, 0x70734e, 0x97916b], belly: 0x9bafb4, scale: 2.09, panels: true }, hull: tessellatePaint(hull, 0.719), glass: spec.glass,
    cabin: spec.cabin, lamps: [0, 0.81, 8.108], mounts: { 2: lmg(def.mounts[2].barrel - 0.6) },
    rotors: rotorHeads(hull, [2.021, 4.962, 5, 9.61, 0.539, 22, 4.074], [-0.377, 4.924, -11.215, 3, 1.787, 0.246]) };
}

/** Mi-8 of the reconnaissance and special forces: observation gear on the nose and rolled-back side door. */
function mi8rModel(def) {
  const spec = heliBody(def,
    [[6.146, 0.087, 1.438, 1.623], [6.023, 0.479, 1.197, 1.899], [5.767, 0.846, 0.991, 2.182], [5.332, 1.095, 0.818, 2.868], [4.949, 1.199, 0.761, 3.18],
      [4.322, 1.247, 0.726, 3.369], [3.536, 1.277, 0.709, 3.417], [-1.944, 1.262, 0.718, 3.41], [-2.73, 1.184, 0.819, 3.386], [-3.829, 0.988, 1.533, 3.329],
      [-5.134, 0.631, 2.509, 3.252], [-6.352, 0.48, 2.596, 3.289], [-9.783, 0.25, 2.828, 3.333], [-10.286, 0.194, 2.952, 3.346]],
    { sq: 2.68, segs: 24, nv: 24, skirtGap: 0.164,
      deck: { z0: 3.536, z1: 5.44, floor: 1.574, sill: 2.076, panelZ: 4.85, roof: 3.122, copilot: true, nose: glazedNose,
        sections: [[0.709, 0, 4.195, 3.972], [0.784, 0.739, 5.046, 4.281], [0.947, 1.006, 5.648, 4.573], [1.208, 1.172, 6.019, 4.694],
          [1.587, 1.243, 6.167, 4.764], [1.996, 1.268, 5.986, 4.735], [2.974, 1.156, 5.313, 4.392], [3.177, 0.998, 5.008, 4.203], [3.359, 0.643, 4.564, 4.058],
          [3.417, 0, 4.047, 3.893]] },
      bay: { z0: -2.638, z1: 3.536, floor: 1.011, roof: 3.006, wins: [-2.116, -1.251, -0.547, 0.317, 1.171, 1.958], round: true, winV: [0.153, 0.197],
        winHalf: 0.221, doorTop: 0.3, door: [2.264, 3.482], doorSeats: def.seats.slice(1).map((_, i) => i + 1) } });
  const hull = spec.hull, color = 0x505a4b;
  hull.push(box(0.266, 0.244, 0.416, 0, 3.18, 4.276, COCKPIT),
    fuselage([[3.189, 0.453, 3.244, 3.764], [2.44, 0.806, 3.148, 4.02], [1.63, 0.941, 3.221, 4.288], [0.486, 1.018, 3.207, 4.449], [-0.918, 0.981, 3.167, 4.34],
        [-2.135, 0.658, 3.178, 3.448]],
      PAINT, 0, 18, 2.62),
    side([[-9.467, 2.892], [-10.291, 2.926], [-11.642, 4.892], [-11.427, 5.076], [-9.461, 3.293]], 0.326, PAINT),
    box(0.071, 1.457, 0.079, 0, 2.378, -9.562, color, 0.307), box(0.064, 1.947, 0.07, 0, 2.356, -9.041, STEEL, 0.84),
    box(0.108, 0.061, 0.433, 0, 1.703, -9.797, DARK), ...noseLeg(3.66, 0.271, 1.101), box(0.302, 0.064, 1.301, 1.191, 0.911, 2.854, STEEL),
    ...mirror([fuselage([[3.944, 0.289, 3.364, 3.902], [3.56, 0.443, 3.205, 4.064], [2.171, 0.522, 3.161, 4.148], [0.505, 0.401, 3.278, 4.106],
          [-0.21, 0.267, 3.143, 3.554]],
        PAINT, 0.543, 16),
      tubeZ(0.324, 0.313, 3.804, 3.97, 0.543, 3.624, 14, color), tubeZ(0.264, 0.256, 3.959, 3.998, 0.543, 3.624, 14, DARK),
      sphere(0.158, 0.543, 3.616, 3.98, STEEL, 1, 1, 0.655, 12, 8), tubeX(0.333, 0.434, 0.964, 3.662, 1.244, 16, color),
      tubeX(0.266, 0.065, 1.178, 3.662, 1.244, 16, DARK), tubeX(0.199, 0.064, 1.198, 3.662, 1.244, 12, STEEL),
      box(1.012, 0.094, 0.648, 1.649, 1.463, 0.671, color), ...b8(2.05, 1, 0.65, 0.191, 1.611), tubeZ(0.328, 0.328, -1.925, 1.658, 1.237, 1.146, 18, PAINT),
      ...[-1.92, 1.655].map((z) => sphere(0.328, 1.237, 1.146, z, PAINT, 1, 1, 1.318, 14, 8)),
      ...[-1.736, -0.84, 0.266, 1.375].map((z0) => tubeZ(0.343, 0.343, z0, z0 + 0.058, 1.237, 1.146, 16, color)),
      ...heliLeg(1.711, -0.604, 0.392, 1.477, { w: 0.265 }), box(0.083, 1.448, 0.096, 1.43, 1.164, -0.61, STEEL, 0, 0, 0.437),
      box(0.196, 0.13, 0.193, 1.187, 1.427, 3.096, color), box(0.183, 0.16, 0.184, 1.199, 1.429, -2.19, color),
      wing({ x0: 0.106, x1: 1.679, le0: -7.922, c0: 0.819, le1: -8.134, c1: 0.551, y0: 3.079, y1: 3.072, t0: 0.138, t1: 0.126 }),
      side(star(0.226, -3.062, 2.696), 0.127, 0xa33228, 1.076)]));
  for (const s of [-1, 1]) for (let j = 0; j < 5; j++) hull.push(box(0.045, 0.233, 0.059, s * 1.015, 3.723, 1.804 + j * 0.128, color, -0.312));
  return { scheme: { base: [0x616f52, 0x87906a], belly: 0x9eb6bf, scale: 2.731, panels: true }, hull: tessellatePaint(hull, 0.694), glass: spec.glass,
    cabin: spec.cabin, lamps: [0, 0.838, 5.279], mounts: { 1: lmg(0.3), 2: lmg(0.3) },
    rotors: rotorHeads(hull, [0.739, 4.999, 5, 10.06, 0.498, 22, 4.301], [-0.436, 4.857, -11.417, 3, 1.717, 0.239]) };
}

/**
 * Mi-2: small fully glazed cabin with framed windows and two doors, twin engines on top, three-blade rotor, slim
 * boom with a two-blade tail rotor, four-wheel gear, nose FLIR turret, door gun.
 */
function reconheliModel(def) {
  const color = 0x535f32;
  const spec = heliBody(def,
    [[4.621, 0.113, 1.013, 1.379], [4.51, 0.427, 0.786, 1.594], [4.224, 0.658, 0.647, 1.668], [3.772, 0.821, 0.604, 2.259], [3.408, 0.887, 0.601, 2.479],
      [2.659, 0.916, 0.599, 2.538], [0.028, 0.917, 0.596, 2.524], [-0.614, 0.812, 0.701, 2.477], [-1.158, 0.643, 1.119, 2.434], [-1.491, 0.451, 1.637, 2.409],
      [-2.494, 0.317, 1.769, 2.401], [-5.692, 0.183, 1.987, 2.39], [-6.743, 0.142, 2.086, 2.391]],
    { sq: 3.08, segs: 22, nv: 24,
      deck: { z0: 2.679, z1: 4.438, floor: 0.887, sill: 1.593, panelZ: 3.813, roof: 2.486,
        holes: [...bothSides(2.869, 3.644, 0.142, 0.318), ...bothSides(3.702, 4.192, 0.172, 0.481), ...bothSides(4.25, 4.426, 0.081, 0.335)] },
      bay: { z0: -0.575, z1: 2.679, floor: 0.849, roof: 2.363, wins: [2.184, 1.265, 0.172], winV: [0.157, 0.256], winHalf: 0.274, doorTop: 0.342,
        door: [0.848, 1.726], doorSeats: [2, 3, 4] } });
  const stations = [[3.297, 0.331, 2.347, 2.661], [3.027, 0.628, 2.351, 3.018], [2.536, 0.767, 2.376, 3.184], [1.455, 0.798, 2.395, 3.322],
    [0.631, 0.741, 2.368, 3.354], [-0.449, 0.377, 2.326, 2.474]];
  const hull = spec.hull;
  hull.push(fuselage(stations, PAINT, 0, 20, 2.83), ...sideNumber(stations, 2.83, '30', 2.854, 1.039, 0.109, 0xe4d978),
    side([[-6.396, 2.113], [-6.873, 2.096], [-8.387, 3.237], [-8.21, 3.357], [-6.382, 2.388]], 0.181, PAINT),
    box(0.069, 1.218, 0.065, 0, 1.61, -6.739, STEEL, 0.451), box(0.08, 0.068, 0.529, 0, 1.064, -7.221, STEEL),
    box(0.041, 0.684, 0.043, 0, 1.855, -6.856, DARK, -0.433), ...noseLeg(3.644, 0.202, 0.938), box(0.296, 0.051, 0.902, 0.866, 0.788, 1.273, color),
    box(0.138, 0.105, 0.24, -0.859, 1.179, 2.241, color),
    ...mirror([tubeZ(0.192, 0.23, 2.969, 3.263, 0.344, 2.754, 14, color), tubeZ(0.148, 0.146, 3.227, 3.273, 0.344, 2.754, 12, DARK),
      ...[2.716, 2.943].map((y) => tubeX(0.087, 0.127, 0.734, y, 2.166, 12, DARK)),
      ...[0, 1, 2].map((y) => box(0.073, 0.039, 0.594, 0.719, 2.726 + y * 0.091, 2.558, color)), ...heliLeg(1.196, 0.414, 0.311, 1.003, { w: 0.196 }),
      box(0.072, 0.947, 0.074, 1.009, 0.751, 0.422, STEEL, 0, 0, 0.51),
      wing({ x0: 0.098, x1: 0.958, le0: -5.687, c0: 0.542, le1: -5.729, c1: 0.324, y0: 2.143, y1: 2.146, t0: 0.146, t1: 0.121 }),
      side(star(0.211, -0.813, 1.814), 0.122, 0xb32f27, 0.723), box(0.052, 0.037, 1.921, 0.893, 1.012, 1.079, color)]));
  return { scheme: { base: [0x829135], belly: 0xa1c2ce, panels: true }, hull, glass: spec.glass, cabin: spec.cabin, lamps: [0, 0.733, 4.115],
    mounts: { 0: lmg(0.2) }, rotors: rotorHeads(hull, [1.421, 3.837, 3, 7.19, 0.411, 24, 3.225], [0.28, 3.265, -8.223, 2, 1.336, 0.183]) };
}

/**
 * Mi-26: glazed flight deck over a long cargo hold with windows, crew door and rear ramp, engines over the cabin,
 * eight-blade rotor, five-blade tail rotor on the swept fin, sponsons with twin-wheel gear.
 */
function heavyheliModel(def) {
  const st = [[18.093, 0.154, 2.254, 2.623], [17.733, 0.687, 1.868, 2.914], [16.866, 1.223, 1.528, 3.132], [16.426, 1.488, 1.297, 4.109],
    [15.738, 1.82, 1.067, 4.791], [14.617, 1.958, 0.914, 5.039], [13.359, 2.022, 0.832, 5.217], [10.79, 2.113, 0.806, 5.451], [3.971, 2.193, 0.793, 5.574],
    [-3.777, 2.162, 0.815, 5.496], [-4.627, 2.086, 1.101, 5.469], [-6.675, 1.941, 1.975, 5.401], [-8.39, 1.608, 3.206, 5.318], [-10.326, 0.845, 3.948, 5.297],
    [-15.614, 0.563, 4.052, 5.216], [-17.038, 0.398, 4.18, 5.141]];
  const doorSeats = def.seats.slice(2).map((_, i) => i + 2);
  const spec = heliBody(def, st,
    { sq: 2.879, segs: 30, nv: 28, skirtGap: 0.138,
      deck: { z0: 13.359, z1: 16.72, floor: 3.124, sill: 3.684, panelZ: 15.539, roof: 4.954,
        holes: [...bothSides(13.674, 14.302, 0.121, 0.274), ...bothSides(14.457, 15.216, 0.105, 0.318), ...bothSides(15.344, 15.818, 0.109, 0.449),
          ...bothSides(15.935, 16.611, 0.058, 0.468)] },
      bay: { z0: -7.992, floorZ0: -3.986, rampCut: true, openBottom: 0.082, openRear: true, z1: 13.359, floor: 1.081, roof: 4.536,
        wins: [-3.474, 1.576, 5.293, 8.822], round: true, winV: [0.163, 0.188], winHalf: 0.253, doorTop: 0.207, door: [10.743, 12.029], doorSeats } });
  const hull = spec.hull, color = 0x475245;
  hull.push(fuselage([[10.375, 1.637, 5.193, 5.661], [7.068, 1.759, 5.216, 6.713], [6.197, 1.672, 5.313, 7.604], [4.79, 1.536, 5.327, 7.934],
        [2.553, 1.311, 5.265, 7.435], [1.088, 1.158, 5.258, 6.604], [-2.717, 0.632, 5.289, 5.661]],
      PAINT, 0, 22, 2.65),
    side([[-14.697, 4.476], [-16.906, 4.179], [-20.125, 9.122], [-19.011, 9.341], [-14.569, 5.161]], 0.522, PAINT),
    box(0.14, 1.425, 0.157, 0, 3.813, -16.376, color, -0.829), ...noseLeg(12.21, 0.482, 1.508),
    ...mirror([fuselage([[10.735, 0.622, 5.338, 6.611], [9.982, 0.832, 5.131, 6.887], [7.118, 0.875, 5.16, 7.018], [5.024, 0.796, 5.294, 6.803],
          [3.321, 0.337, 5.363, 5.819]],
        PAINT, 0.931, 20),
      tubeZ(0.686, 0.68, 10.489, 10.857, 0.931, 5.981, 18, color), tubeZ(0.554, 0.554, 10.765, 10.892, 0.931, 5.981, 18, DARK),
      sphere(0.287, 0.931, 5.993, 10.88, STEEL, 1, 1, 0.729, 14, 8), tubeX(0.653, 0.718, 1.693, 6.151, 5.435, 18, color),
      tubeX(0.541, 0.138, 2.023, 6.151, 5.435, 18, DARK), tubeX(0.407, 0.112, 2.081, 6.151, 5.435, 16, 0x222825),
      ...[0, 1, 2, 3].flatMap((z) => [5.931, 6.347].map((y) => box(0.151, 0.212, 0.232, 1.726, y, 7.423 + z * 0.447, color))),
      ...[0, 1, 2, 3, 4].map((z) => box(0.121, 0.26, 0.197, 1.508, 6.821, 3.38 + z * 0.382, color)),
      wing({ x0: 0.217, x1: 3.596, le0: -13.812, c0: 1.291, le1: -13.991, c1: 0.946, y0: 4.631, y1: 4.651, t0: 0.143, t1: 0.135 }),
      box(0.446, 0.691, 0.932, 2.013, 1.509, 2.075, color), box(0.157, 1.264, 0.178, 2.348, 1.113, 1.716, STEEL, 0, 0, 0.428),
      box(0.153, 0.127, 1.724, 2.286, 1.12, 2.286, color, -0.604), tubeX(0.155, 1.214, 2.563, 0.614, 1.583, 14, STEEL),
      ...[2.345, 2.809].flatMap((x) => [tubeX(0.614, 0.349, x, 0.614, 1.583, 18, RUBBER), tubeX(0.334, 0.387, x, 0.614, 1.583, 16, STEEL)]),
      box(0.127, 2.41, 1.122, 2.125, 2.678, -1.921, color), box(0.112, 2.267, 0.995, 2.153, 2.678, -1.921, PAINT),
      box(0.094, 0.061, 0.228, 2.219, 2.542, -1.68, STEEL)]));
  for (let i = 0; i < 9; i++) hull.push(box(0.078, 0.058, 0.401, 2.082, 1.649 + i * 0.29, -4.313, color));
  const parts = [box(3.415, 0.163, 4.481, 0, 0, -2.218, PAINT), box(3.253, 0.086, 4.361, 0, 0.093, -2.221, CABIN2),
    ...Array.from({ length: 10 }, (_, i) => box(3.073, 0.042, 0.074, 0, 0.149, -0.315 - i * 0.418, STEEL))];
  spec.cabin.doors.push({ x: 0, y: 1.081, z: -3.983, axis: 'x', open: -0.695, seats: doorSeats, geo: parts.map((g) => g.rotateX(0.469)), glass: [] });
  return { scheme: { base: [0x626e59, 0x788064], belly: 0xabc0c7, scale: 4.295, panels: true }, hull: tessellatePaint(hull, 1.212), glass: spec.glass,
    cabin: spec.cabin, lamps: [0, 1.162, 16.032],
    rotors: rotorHeads(hull, [5.122, 8.683, 8, 16.987, 0.884, 16, 7.771], [-0.664, 8.866, -19.341, 5, 3.748, 0.446]) };
}

/**
 * Ka-52: side-by-side cockpit with framed flat panels, sensor turret in the nose, stub wings with four pylons,
 * coaxial three-blade rotors, twin end-plate fins, 30 mm cannon on the right side.
 */
function attackheliModel(def) {
  const spec = heliBody(def,
    [[5.42, 0.079, 1.123, 1.313], [5.236, 0.388, 0.974, 1.455], [4.593, 0.74, 0.737, 1.713], [3.926, 0.875, 0.682, 1.876], [3.267, 0.957, 0.671, 2.658],
      [2.884, 0.978, 0.657, 2.948], [2.321, 0.986, 0.658, 3.012], [1.385, 1.01, 0.662, 3.049], [0.571, 0.996, 0.641, 3.081], [-0.293, 0.953, 0.634, 3.031],
      [-1.144, 0.842, 0.766, 2.766], [-2.347, 0.661, 1.069, 2.601], [-3.314, 0.423, 1.375, 2.472], [-5.713, 0.266, 1.647, 2.331], [-7.691, 0.196, 1.923, 2.304],
      [-8.794, 0.087, 2.024, 2.237]],
    { sq: 3.06, segs: 22, nv: 24,
      deck: { z0: 1.539, z1: 3.941, floor: 1.258, sill: 1.962, panelZ: 3.256, roof: 2.934,
        holes: [{ z0: 3.03, z1: 3.862, v0: 0.124, v1: 0.477, glass: true }, { z0: 3.03, z1: 3.862, v0: 0.523, v1: 0.876, glass: true },
          { z0: 1.756, z1: 2.97, v0: 0.089, v1: 0.324, glass: true }, { z0: 1.756, z1: 2.97, v0: 0.676, v1: 0.911, glass: true }] } });
  spec.cabin.roof = 2.799 - def.ride;
  spec.cabin.fit = def.seats.map(() => ({ drop: 0, scale: 0.89, legRoom: 0.442 }));
  const hull = spec.hull, color = 0x54565b, darkGrey = 0x33353a;
  const o = { x0: 0.073, x1: 1.762, le0: -5.191, c0: 1.612, le1: -5.691, c1: 0.815, y0: 2.043, y1: 2.052, t0: 0.109, t1: 0.097 };
  const o2 = { x0: 0.683, x1: 3.676, le0: 1.041, c0: 1.562, le1: 0.667, c1: 1.042, y0: 1.863, y1: 1.817, t0: 0.16, t1: 0.124 };
  hull.push(side([[-8.854, 2.027], [-8.716, 4.264], [-8.139, 4.264], [-7.435, 2.541], [-6.337, 2.268], [-7.771, 2.062]], 0.195, PAINT),
    side([[-8.856, 2.185], [-8.75, 4.241], [-8.598, 4.241], [-8.611, 2.177]], 0.209, darkGrey),
    side([[-3.247, 1.565], [-3.112, 1.251], [-2.963, 1.316], [-2.891, 1.484]], 0.095, darkGrey), tubeZ(0.056, 0.03, 5.298, 5.894, 0, 1.227, 9, STEEL),
    box(0.216, 0.034, 0.043, 0, 1.233, 5.774, DARK), box(0.04, 0.127, 0.038, 0, 1.254, 5.773, DARK, 0.424),
    cyl(0.239, 0.188, 0.167, 14, 0, 0.761, 4.163, darkGrey), cyl(0.283, 0.514, 0.234, 18, 0, 3.056, 0, color), cyl(0.075, 0.104, 2.119, 12, 0, 4.121, 0, STEEL),
    cyl(0.148, 0.167, 0.103, 14, 0, 4.291, 0, darkGrey),
    ...mirror([side(star(0.264).map(([u, v]) => [u - 8.303, v + 3.639]), 0.019, 0xaf3431, 0.102), wing(o), wing(o2),
      wingLine(o2, 0.782, 0.169, 0.959),
      fuselage([[1.352, 0.334, 1.976, 2.758], [1.091, 0.481, 1.897, 2.867], [0.351, 0.517, 1.847, 2.933], [-0.974, 0.482, 1.851, 2.789],
          [-1.743, 0.344, 1.951, 2.621], [-2.106, 0.233, 2.084, 2.513]],
        PAINT, 1.062, 16, 2.367),
      tubeZ(0.377, 0.418, 1.083, 1.367, 1.072, 2.397, 18, color), tubeZ(0.339, 0.35, 1.361, 1.391, 1.072, 2.397, 18, RUBBER),
      tubeZ(0.191, 0.117, 1.372, 1.49, 1.072, 2.397, 14, STEEL), tubeZ(0.272, 0.309, -2.243, -1.751, 1.103, 2.314, 16, STEEL),
      tubeZ(0.231, 0.235, -2.269, -2.217, 1.103, 2.314, 14, RUBBER), box(0.139, 0.372, 0.398, 0.68, 2.065, -2.071, darkGrey),
      tubeX(0.118, 0.131, 0.476, 2.147, -3.103, 12, DARK), tubeX(0.091, 0.143, 0.481, 2.147, -3.103, 12, 0x536672),
      tubeZ(0.104, 0.132, -0.494, 0.994, 3.677, 1.813, 12, darkGrey), box(0.107, 0.546, 0.949, 2.35, 1.539, 0.359, color),
      box(0.156, 0.423, 0.993, 3.05, 1.596, 0.249, darkGrey), tubeZ(0.294, 0.294, -0.485, 1.709, 2.35, 1.003, 18, color),
      tubeZ(0.262, 0.262, 1.693, 1.726, 2.35, 1.003, 18, darkGrey), tubeZ(0.308, 0.308, -0.438, -0.356, 2.35, 1.003, 16, STEEL),
      box(0.46, 0.157, 0.506, 3.05, 1.366, 0.471, STEEL), ...heliLeg(1.243, -1.247, 0.318, 1.336, { w: 0.241 }),
      box(0.093, 1.184, 0.109, 1.047, 0.839, -1.247, STEEL, 0, 0, 0.402), tubeX(0.09, 0.293, 1.243, 0.318, -1.247, 10, darkGrey),
      box(0.044, 0.064, 0.227, 0.969, 1.791, 1.976, darkGrey), box(0.057, 0.075, 0.615, 0.927, 1.53, 2.677, color)]),
    box(0.107, 0.673, 0.097, 0, 0.53, 3.591, STEEL, -0.161), tubeX(0.229, 0.195, 0, 0.23, 3.641, 16, RUBBER), tubeX(0.121, 0.223, 0, 0.23, 3.641, 14, STEEL),
    box(0.458, 0.297, 0.763, -0.743, 1.026, 0.9, color));
  for (const s of [-1, 1]) {
    for (let j = 0; j < 6; j++) {
      const ang = j * Math.PI / 3;
      hull.push(tubeZ(0.052, 0.049, 1.708, 1.75, 2.35 * s + 0.156 * Math.cos(ang), 1.003 + 0.156 * Math.sin(ang), 8, RUBBER),
        box(0.044, 0.216, 0.048, s * 1.542, 2.298, -0.627 + j * 0.099, darkGrey, -0.31));
    }
    for (const x of [-0.106, 0.106]) for (const y of [-0.091, 0.091]) {
      hull.push(tubeZ(0.084, 0.084, -0.721, 2.1, s * 3.05 + x, 1.2 + y, 9, color), tubeZ(0.091, 0.091, 1.974, 2.061, s * 3.05 + x, 1.2 + y, 9, DARK));
    }
    hull.push(box(0.452, 0.398, 0.066, s * 3.05, 1.211, 0.829, STEEL), box(0.452, 0.398, 0.066, s * 3.05, 1.211, -0.072, STEEL));
  }
  const rotors = [1, -1].map((s, i) => ({ pos: [0, 3.793 + i * 1.348, 0], axis: 'y', dir: s, rate: 30,
    geos: rotor(3, 7.25, 0.409, { droop: 0.024, hub: 0.207, tip: color }).map((g) => g.rotateY(Math.PI / 6 + i * Math.PI / 3)) }));
  return { scheme: { base: [0x5e6065], belly: color, panels: true }, hull, glass: spec.glass, cabin: spec.cabin, lamps: [0, 0.823, 4.163], rotors,
    mounts: { 2: { yaw: [box(0.313, 0.33, 0.468, 0, 0, 0.031, darkGrey)],
        pitch: [box(0.248, 0.195, 0.768, 0, 0, 0.258, DARK), tubeZ(0.056, 0.043, 0.542, 2.2, 0, 0, 10, STEEL), tubeZ(0.073, 0.073, 2.044, 2.192, 0, 0, 10, DARK)] } } };
}

/**
 * Su-30: tandem cockpit under one long canopy, IRST ball, canards, LERX and cropped delta, widely spaced nacelles
 * with a tunnel, twin fins, tail sting, tip and pylon missiles.
 */
function fighterModel(def) {
  const sq = 2.48, paleGrey = 0xe0ded1, color = 0x577486, darkGrey = 0x54545a;
  const st = [[6.293, 0.475, 1.527, 2.473], [5.98, 0.519, 1.557, 2.526], [5.363, 0.599, 1.614, 2.691], [4.361, 0.647, 1.683, 2.855],
    [3.448, 0.68, 1.693, 3.239], [2.68, 0.698, 1.676, 3.144], [1.79, 0.733, 1.662, 2.959], [0.417, 0.814, 1.677, 2.61], [-1.774, 0.742, 1.754, 2.248],
    [-3.872, 0.631, 1.788, 2.211], [-5.77, 0.418, 1.836, 2.216], [-7.783, 0.239, 1.889, 2.142], [-8.291, 0.04, 1.985, 2.051]];
  const spec = jetCockpit(def, st,
    { z0: 3.448, z1: 5.98, floor: 1.917, sill: 2.427, panelZ: 5.78, sq,
      canopy: [[5.98, 2.533], [5.542, 2.892], [5.169, 3.192], [4.718, 3.369], [4.08, 3.387], [3.448, 3.242]], bows: [5.479, 4.671], bowW: 0.047 });
  const w = { x0: 1.341, x1: 5.354, le0: 1.114, c0: 4.069, le1: -2.784, c1: 1.693, y0: 2.124, y1: 2.057, t0: 0.067, t1: 0.057 };
  const o = { x0: 1.266, x1: 3.656, le0: -4.021, c0: 2.739, le1: -6.164, c1: 0.932, y0: 1.984, y1: 1.924, t0: 0.076, t1: 0.065 };
  const parts = [fuselage(cutFuselage(st, 3.448, 5.98, 1.917), PAINT, 0, 24, sq), ...spec.hull,
    fuselage([[8.262, 0.038, 1.744, 1.812], [7.939, 0.163, 1.654, 1.974], [7.436, 0.326, 1.542, 2.217], [6.797, 0.441, 1.494, 2.392],
        [6.284, 0.477, 1.527, 2.473]],
      paleGrey, 0, 24, sq),
    ...sideNumber(st, sq, '20', 2.11, 5.292, 0.076, 0xae3127), ...pitot(8.207, 8.867, 1.782), sphere(0.131, 0.189, 2.478, 6.051, LENS, 1, 1, 1, 12, 8),
    box(0.229, 0.103, 0.213, 0.183, 2.424, 6.039, color), box(0.759, 0.059, 1.522, 0, 2.821, 1.411, color, -0.246),
    box(0.687, 0.054, 1.423, 0, 2.844, 1.405, PAINT, -0.246),
    ...mirror([wing({ x0: 0.312, x1: 1.487, le0: 5.397, c0: 10.913, le1: 0.967, c1: 6.807, y0: 2.017, y1: 2.048, t0: 0.047, t1: 0.053 }),
      wing({ x0: 0.517, x1: 1.151, le0: 5.611, c0: 3.67, le1: 2.651, c1: 1.412, y0: 2.073, y1: 2.115, t0: 0.062, t1: 0.048 }),
      fuselage([[1.537, 0.401, 1.35, 1.977], [1.016, 0.483, 1.175, 2.053], [-0.515, 0.536, 1.127, 2.073], [-2.391, 0.554, 1.136, 2.18],
          [-3.97, 0.547, 1.195, 2.228], [-5.451, 0.469, 1.254, 2.171]],
        PAINT, 1.014, 20, 3.614),
      box(0.756, 0.516, 0.086, 1.014, 1.656, 1.552, DARK), box(0.843, 0.072, 0.357, 1.014, 1.979, 1.579, color),
      tubeZ(0.461, 0.49, -5.899, -5.391, 1.014, 1.721, 18, darkGrey), ...nozzle(1.014, 1.722, -5.874, 0.451, 0.928), wing(w),
      wingStar(w, 4.313, 0.291, 0xb03c32), wingLine(w, 0.724, 0.018, 0.537, color), wingLine(w, 0.71, 0.553, 0.984, color),
      wingLine(w, 0.111, 0.03, 0.966, color), wing(o), wingLine(o, 0.755, 0.052, 0.908, color),
      side([[-2.641, 2.035], [-4.732, 4.773], [-5.363, 4.524], [-5.134, 2.028]], 0.122, PAINT, 1.318),
      side([[-4.512, 4.478], [-4.729, 4.782], [-5.362, 4.527], [-5.352, 4.436]], 0.136, paleGrey, 1.318),
      side([[-4.977, 4.261], [-5.326, 4.266], [-5.163, 2.367], [-4.764, 2.376]], 0.134, color, 1.318), side(star(0.227, -4.486, 3.347), 0.021, 0xad3b37, 1.38),
      side([[-3.856, 1.532], [-4.371, 0.918], [-5.237, 1.093], [-5.342, 1.572]], 0.083, color, 1.279),
      tubeZ(0.071, 0.054, -4.522, -2.212, 5.35, 2.058, 9, color), box(0.119, 0.222, 1.519, 3.4, 1.941, -1.674, color), ...aam(3.4, 1.75, -1.002, 2.317),
      box(0.113, 0.244, 1.418, 4.35, 1.935, -2.138, color), ...b8(4.35, 1.6, -1.42, 0.192, 1.693), box(0.107, 0.131, 1.137, 5.305, 2.065, -2.578, color),
      ...aam(5.3, 2.1, -1.61, 2.77)]),
    ...navLights(5.334, 2.102, -3.733)];
  for (const s of [-1, 1]) {
    for (let j = 0; j < 6; j++) parts.push(box(0.059, 0.216, 0.033, s * 1.484, 1.645, 0.849 - 0.103 * j, darkGrey, 0.212));
    for (const x of [1.756, 2.272, 2.796]) parts.push(box(0.081, 0.137, 1.481, s * x, 2.19, -1.337 - 0.615 * (x - 1.756), PAINT, 0, s * 0.388));
    for (const [y, color2] of [paleGrey, 0x24477c, 0x9c3228].entries()) parts.push(box(0.029, 0.069, 0.447, s * 1.378, 3.977 - y * 0.071, -5.071, color2));
  }
  return { scheme: { base: [0x547597, 0x87aabe, 0xb2cad4], belly: 0xc2d3db, scale: 1.91, seed: 15, panels: true }, glass: spec.glass, cabin: spec.cabin,
    gear: gearLegs(def, 1.728, 2.085), hull: tessellatePaint(parts, 0.784) };
}

/**
 * Su-27: single seat under a big bubble, IRST ball, LERX blending into a cropped delta, nacelles with the tunnel,
 * twin fins, sting, tip missiles.
 */
function fighter2Model(def) {
  const sq = 3.18, color = 0x626c75;
  const st = [[11.35, 0.038, 2.286, 2.353], [10.05, 0.456, 1.992, 2.871], [8.31, 0.736, 1.814, 3.285], [7.792, 0.805, 1.79, 3.396],
    [6.384, 0.869, 1.776, 3.566], [4.698, 0.944, 1.748, 3.612], [3.21, 1.241, 1.709, 3.59], [0.48, 1.512, 1.685, 3.554], [-4.907, 1.596, 1.716, 3.479],
    [-7.846, 1.522, 1.807, 3.452], [-9.68, 1.147, 2.057, 3.272], [-10.796, 0.196, 2.48, 2.867]];
  const spec = jetCockpit(def, st,
    { z0: 3.73, z1: 7.983, floor: 2.683, sill: 3.266, panelZ: 7.16, sq,
      canopy: [[7.983, 3.481], [7.218, 4.014], [6.61, 4.188], [5.872, 4.167], [4.612, 4.084], [3.73, 3.675]], bows: [7.218, 5.872], extra: [[0, 3.132, 5.082]],
      mirrorZ: 7.144, rearPanel: 5.872 });
  const o = { x0: 1.482, x1: 6.952, le0: 1.761, c0: 7.982, le1: -4.72, c1: 2.736, y0: 3.194, y1: 2.887, t0: 0.061, t1: 0.053 };
  const o2 = { x0: 1.324, x1: 4.519, le0: -6.974, c0: 3.424, le1: -10.279, c1: 0.877, y0: 2.64, y1: 2.573, t0: 0.064, t1: 0.064 };
  const geos = [fuselage(cutFuselage(st, 3.73, 7.983, 2.683), PAINT, 0, 24, sq), ...spec.hull,
    fuselage([[11.379, 0.041, 2.278, 2.358], [10.065, 0.472, 1.977, 2.888], [8.309, 0.755, 1.801, 3.299]], color, 0, 20, 2.39), ...pitot(11.26, 12.188, 2.318),
    ...antenna(0, 3.517, 0.652),
    fuselage([[4.217, 0.482, 3.396, 3.784], [2.95, 0.493, 3.371, 3.714], [-5.53, 0.399, 3.299, 3.58], [-9.3, 0.137, 2.963, 3.179]], PAINT, 0, 14),
    ...mirror([side([[5.622, 3.429], [3.012, 1.822], [-6.259, 1.802], [-8.524, 2.187], [-8.526, 3.189], [1.69, 3.446]], 1.236, PAINT, 1.183),
      box(1.074, 2.885, 0.047, 1.196, 2.618, 4.344, RUBBER, 1.019), box(0.062, 3.041, 0.112, 1.801, 2.632, 4.33, color, 1.019),
      box(1.204, 0.105, 2.756, 1.199, 3.418, 4.255, color),
      fuselage([[1.473, 0.759, 1.804, 3.364], [-3.521, 0.848, 1.67, 3.417], [-7.572, 0.881, 1.704, 3.441], [-9.613, 0.858, 1.738, 3.398],
          [-10.597, 0.81, 1.793, 3.372]],
        PAINT, 0.869, 22, 2.426),
      ...nozzle(0.869, 2.582, -10.544, 0.816, 0.743), tubeZ(0.849, 0.863, -10.48, -10.176, 0.869, 2.582, 22, color), wing(o), wingLine(o, 0.742, 0.045, 0.586),
      wingLine(o, 0.742, 0.604, 0.969), wingLine(o, 0.116, 0.281, 0.948, color), wing(o2), wingLine(o2, 0.684, 0.133, 0.919),
      fin({ x: 1.594, y0: 3.05, y1: 6.541, le0: -4.047, c0: 5.924, le1: -9.317, c1: 1.174, t0: 0.052, t1: 0.093, cant: -0.044 }),
      side([[-9.279, 6.499], [-9.832, 6.868], [-10.521, 6.552], [-10.473, 6.286], [-8.964, 6.286]], 0.114, color, 1.744),
      side([[-5.614, 1.926], [-6.758, 1.133], [-9.421, 1.691], [-9.571, 2.258]], 0.127, PAINT, 1.37), STAR(1.803, 5.44, -8.971, 0.439),
      ...[-0.5, -4.68].flatMap((z) => aam(0.91, 1.59, z, 3.795, 0.147, 0xc3c9c8)), ...aam(4.186, 2.718, -4.289, 3.164, 0.1),
      box(0.123, 0.36, 1.695, 4.186, 2.911, -4.314, color), ...[0, 1, 2, 3, 4, 5].map((z) => box(0.623, 0.048, 0.053, 1.27, 3.479, 3.337 + z * 0.132, DARK))]),
    ...navLights(6.938, 2.893, -5.114)];
  const gear = gearLegs(def, 2.117, 3.111);
  for (const { x, z } of def.wheels) if (x) {
    gear.push(box(0.174, 0.181, 1.196, x, 0.469, z - 0.486, STEEL), tubeX(0.45, 0.223, x, 0.45, z - 0.988, 18, RUBBER),
      tubeX(0.256, 0.253, x, 0.45, z - 0.988, 16, STEEL), tubeX(0.117, 0.282, x, 0.45, z - 0.988, 12, DARK));
  }
  return { scheme: { base: [0x878f95, 0x91999d], belly: 0xbcc2c3, scale: 3.64, panels: true }, gear, lamps: [0, 1.955, 8.62],
    hull: tessellatePaint(geos, 1.067), glass: spec.glass, cabin: spec.cabin };
}

/**
 * MiG-31: long nose, tandem cockpit (the rear seat with its own glazing), huge rectangular intakes, shoulder wing,
 * canted twin fins, ventral fins, big nozzles, four R-33 semi-recessed under the belly.
 */
function fighter3Model(def) {
  const squareness = 2.48, color = 5795200;
  const st = [[10.97, 0.04, 2.247, 2.31], [10.041, 0.431, 2.104, 2.761], [8.379, 0.682, 1.967, 3.064], [7.614, 0.729, 1.968, 3.245],
    [6.018, 0.78, 1.985, 3.338], [4.25, 0.838, 2.023, 3.229], [2.04, 0.895, 2.053, 3.072], [-2.932, 0.857, 2.076, 2.839], [-6.046, 0.66, 2.112, 2.702],
    [-9.247, 0.478, 2.052, 2.653], [-10.506, 0.422, 2.107, 2.611], [-11.11, 0.057, 2.32, 2.416]];
  const spec = jetCockpit(def, st,
    { z0: 4.15, z1: 7.75, floor: 2.442, sill: 3.043, panelZ: 6.804, sq: squareness,
      canopy: [[7.75, 3.275], [6.995, 3.741], [6.32, 3.918], [5.269, 3.858], [4.15, 3.354]], bows: [6.995, 5.61], mirrorZ: 6.932 });
  const o = { x0: 1.72, x1: 7.324, le0: 0.461, c0: 5.019, le1: -4.752, c1: 1.816, y0: 2.492, y1: 2.414, t0: 0.076, t1: 0.072 };
  const o2 = { x0: 1.785, x1: 4.818, le0: -5.149, c0: 4.481, le1: -8.026, c1: 0.987, y0: 2.268, y1: 2.187, t0: 0.056, t1: 0.063 };
  const o3 = { x0: 1.014, x1: 3.147, le0: 4.621, c0: 3.108, le1: 1.796, c1: 0.572, y0: 2.648, y1: 2.603, t0: 0.063, t1: 0.078 };
  const geos = [fuselage(cutFuselage(st, 4.15, 7.75, 2.442), PAINT, 0, 24, squareness), ...spec.hull,
    fuselage([[11.012, 0.043, 2.239, 2.317], [10.025, 0.452, 2.089, 2.775], [8.386, 0.701, 1.956, 3.081]], 0xd4d9d6, 0, 22, squareness),
    sphere(0.154, 0.223, 3.274, 7.823, LENS), box(0.285, 0.143, 0.352, 0.221, 3.183, 7.84, color), ...antenna(0, 3.015, 2.181),
    ...mirror([fuselage([[2.884, 0.487, 1.349, 2.35], [1.944, 0.61, 1.153, 2.431], [-0.462, 0.657, 1.096, 2.474], [-3.841, 0.716, 1.141, 2.663],
          [-6.887, 0.644, 1.222, 2.523], [-8.144, 0.564, 1.298, 2.425]],
        PAINT, 1.13, 22, 2.976),
      box(0.858, 0.793, 0.095, 1.13, 1.828, 2.897, RUBBER), box(0.727, 0.579, 0.064, 1.13, 1.799, 2.953, DARK),
      tubeZ(0.602, 0.635, -8.18, -7.147, 1.13, 1.862, 20, color), ...nozzle(1.13, 1.862, -8.154, 0.571, 1.187),
      wing({ x0: 0.449, x1: 1.9, le0: 6.731, c0: 15.42, le1: 2.44, c1: 11.177, y0: 2.525, y1: 2.419, t0: 0.037, t1: 0.031 }), wing(o3),
      wingLine(o3, 0.731, 0.151, 0.841), wing(o), wingLine(o, 0.745, 0.055, 0.59), wingLine(o, 0.745, 0.614, 0.946), wingLine(o, 0.133, 0.062, 0.951, color),
      wing(o2), wingLine(o2, 0.718, 0.117, 0.927),
      fin({ x: 1.836, y0: 2.314, y1: 6.274, le0: -3.561, c0: 5.147, le1: -8.003, c1: 0.898, t0: 0.052, t1: 0.092, cant: -0.037 }),
      side([[-8.009, 6.278], [-8.902, 6.278], [-8.867, 5.901], [-7.596, 5.901]], 0.113, 0xc7ceca, 1.981), STAR(2.01, 4.991, -7.8, 0.472),
      side([[-5.636, 1.689], [-6.37, 0.786], [-7.551, 1.212], [-7.664, 1.933]], 0.092, color, 1.622),
      tubeZ(0.132, 0.13, -6.617, -2.851, 7.398, 2.42, 14, color), sphere(0.135, 7.398, 2.42, -2.851, color, 1, 1, 1.827), ...aam(4, 2.1, -2.4, 2.824),
      ...aam(5.4, 2.12, -3.1, 3.2, 0.1, 0xb8bcb8), box(0.094, 0.292, 1.545, 4, 2.308, -2.4, color), box(0.095, 0.254, 1.311, 5.4, 2.317, -3.35, color)])];
  return { scheme: { base: [0x657e94, 0x829eb0, 0xafc6ce], belly: 0xbdced4, panels: true, scale: 2.414, seed: 31 }, lamps: [0, 2.123, 8.205],
    gear: gearLegs(def, 2.224, 2.426), glass: spec.glass, cabin: spec.cabin, hull: tessellatePaint(geos, 0.937) };
}

/**
 * Yak-130: stepped tandem cockpit (raised rear seat), LERX, shoulder wing with slight anhedral, intakes under the
 * LERX, single fin, rocket pods and tip rails.
 */
function lightattackModel(def) {
  const sq = 2.68, color = 0x535f67, blue = 0x697781;
  const st = [[5.74, 0.018, 1.301, 1.342], [5.364, 0.225, 1.214, 1.547], [4.768, 0.405, 1.149, 1.849], [4.013, 0.51, 1.086, 2.104],
    [3.547, 0.551, 1.062, 2.327], [2.616, 0.58, 1.069, 2.562], [1.261, 0.623, 1.077, 2.71], [0.335, 0.631, 1.111, 2.703], [-0.394, 0.602, 1.142, 2.641],
    [-1.523, 0.56, 1.244, 2.568], [-3.004, 0.49, 1.413, 2.421], [-4.891, 0.319, 1.675, 2.251], [-5.663, 0.065, 1.832, 2.003]];
  const spec = jetCockpit(def, st,
    { z0: -0.278, z1: 3.72, floor: 1.713, sill: 2.27, panelZ: 3.241, sq,
      canopy: [[3.72, 2.328], [3.164, 2.892], [2.751, 3.168], [2.107, 3.378], [1.365, 3.531], [0.806, 3.548], [0.337, 3.365], [-0.278, 2.68]],
      bows: [2.985, 1.686], extra: [[0, 2.321, 1.118]], mirrorZ: 2.936 });
  const w = { x0: 1.04, x1: 5.067, le0: 0.512, c0: 3.157, le1: -1.706, c1: 0.93, y0: 1.997, y1: 1.811, t0: 0.103, t1: 0.083 };
  const o = { x0: 0.207, x1: 2.419, le0: -3.327, c0: 2.281, le1: -5.027, c1: 0.569, y0: 1.989, y1: 2.039, t0: 0.081, t1: 0.077 };
  const geos = [fuselage(cutFuselage(st, -0.278, 3.72, 1.713), PAINT, 0, 24, sq), ...spec.hull, box(0.603, 0.479, 0.911, 0, 1.961, 1.056, COCKPIT2),
    fuselage([[0.072, 0.456, 2.293, 3.165], [-0.413, 0.438, 2.294, 3.016], [-1.648, 0.302, 2.341, 2.663], [-3.279, 0.152, 2.283, 2.451]], PAINT, 0, 14),
    fin({ x: 0, y0: 2.244, y1: 4.891, le0: -2.275, c0: 2.531, le1: -4.941, c1: 0.671, t0: 0.098, t1: 0.086 }),
    side([[-4.972, 4.865], [-5.588, 4.865], [-5.482, 4.435], [-4.562, 4.435]], 0.086, color), box(0.252, 0.213, 1.682, 0, 1.049, 0.34, color),
    tubeZ(0.053, 0.045, 1.064, 1.8, 0, 1.15, 12, DARK), box(0.081, 0.068, 0.814, -0.586, 2.076, 3.853, STEEL, -0.528),
    tubeZ(0.051, 0.046, 4.137, 4.742, -0.586, 2.277, 12, STEEL), box(0.316, 0.097, 0.124, -0.472, 1.89, 3.578, color),
    ...mirror([wing(w), wingLine(w, 0.761, 0.028, 0.559), wingLine(w, 0.761, 0.586, 0.967), wingLine(w, 0.143, 0.312, 0.923, blue), wing(o),
      wingLine(o, 0.726, 0.072, 0.865), wing({ x0: 0.373, x1: 1.349, le0: 2.809, c0: 4.722, le1: 0.23, c1: 2.693, y0: 2.05, y1: 1.97, t0: 0.089, t1: 0.11 }),
      fuselage([[1.146, 0.322, 1.39, 1.956], [0.873, 0.39, 1.241, 2.047], [0.203, 0.451, 1.106, 2.247], [-0.907, 0.462, 1.097, 2.329],
          [-2.206, 0.419, 1.221, 2.193], [-3.718, 0.322, 1.471, 2.093], [-4.068, 0.271, 1.583, 2.078]],
        PAINT, 0.766, 18, 3.117),
      fuselage([[1.188, 0.289, 1.43, 1.935], [1.094, 0.315, 1.415, 1.966]], DARK, 0.777, 16, 3.192), ...nozzle(0.766, 1.822, -3.983, 0.261, 0.383),
      ...[0, 1, 2, 3].map((z) => box(0.381, 0.045, 0.069, 0.801, 2.215, -0.136 - z * 0.154, color)), side(star(0.258, -4.529, 3.877), 0.126, 0xa33f35, 0.042),
      wingStar(w, 3.311, 0.301, 0xb1473f),
      ...[1.9, 2.9, 3.9].map((x) => box(0.091, x === 3.9 ? 0.42 : 0.62, 0.832, x, x === 3.9 ? 1.683 : 1.631, x === 3.9 ? -1.6 : -1.261, blue)),
      ...b8(1.9, 1.2, -1.2, 0.206, 1.211), ...b8(2.9, 1.2, -1.2, 0.161, 1.211), ...bomb(3.9, 1.4, -1.296, 0.159, 1.753),
      box(0.104, 0.119, 1.139, 5.042, 1.832, -2.203, color), ...aam(5.057, 1.701, -1.931, 2.391, 0.071)]),
    ...sideNumber(st, sq, '13', 1.664, 3.724, 0.084, 0xb84035)];
  return { scheme: { base: [0x849199, 0x687983, 0x59666c], belly: 0xb3bdc1, scale: 2.434, panels: true }, glass: spec.glass, cabin: spec.cabin,
    hull: tessellatePaint(geos, 0.626), gear: gearLegs(def, 1.374, 1.987), lamps: [0.249, 1.179, 3.491] };
}

/**
 * Il-112V: glazed flight deck with framed panes, hollow cargo hold (side seats, floor rollers, frames, overhead
 * services) closed by the rear ramp, high wing with two underwing turbofan pods (Il-212, Milestone 4), T-tail,
 * gear sponsons, paratroop doors.
 */
function transportplaneModel(def) {
  const { hinge, floor, length, hw } = def.rampDeck, doorSeats = def.seats.map((seat, i) => i).slice(2), sq = 2.34, color = 0x465663, paleBlue = 0xb8c6ce;
  const st = [[12.61, 0.05, 2.02, 2.17], [12.19, 0.81, 1.56, 2.74], [11.49, 1.23, 1.32, 3.29], [10.64, 1.58, 1.15, 4.04], [9.4, 1.78, 1.09, 4.49],
    [8.35, 1.84, 1.06, 4.56], [hinge, 1.84, 1.06, 4.56], [-4.72, 1.8, 1.32, 4.59], [-6, 1.68, 1.77, 4.68], [-7.2, 1.52, 2.32, 4.93], [-8.91, 1.18, 3.07, 5.29],
    [-10.75, 0.69, 4.04, 5.48], [-12.08, 0.35, 4.72, 5.37], [-12.51, 0.061, 5.01, 5.16]];
  const body = heliBody(def, st,
    { sq, segs: 36, nv: 28, roundBelly: true, deck: { z0: 9.4, z1: 11.59, floor: 2.47, sill: 3.14, panelZ: 10.41, roof: 4.23, stick: true, nose: hindNose },
      bay: { z0: -7.2, z1: 9.4, floor, openBottom: 0.1, openRear: true, roof: 4.15, floorZ0: hinge, rampCut: true, wins: [], slideDir: 1, doorTop: 0.232,
        door: [-3.49, -2.61], doorSeats } });
  const { hull, cabin } = body;
  for (const s of [-1, 1]) {
    for (const z0 of [-3.05, 7.18]) {
      const v0 = s > 0 ? 0 : 0.764;
      const skin = shell(st,
        { mode: 'band', yFloor: floor, z0: z0 - 0.459, z1: z0 + 0.459, sq, dz: 0.18, nv: 18, v0, v1: v0 + 0.236, color,
          holes: [{ z0: z0 - 0.409, z1: z0 + 0.409, v0: v0 + 0.007, v1: v0 + 0.229 }] });
      hull.push(skin.outer.translate(0.013 * s, 0, 0));
    }
  }
  const o = { x0: 0.69, x1: 15.24, le0: 4.43, c0: 5.08, le1: 2.07, c1: 1.99, y0: 4.58, y1: 4.34, t0: 0.126, t1: 0.092 };
  const o2 = { x0: 0, x1: 5.06, le0: -11.45, c0: 3.66, le1: -12.97, c1: 1.26, y0: 10.62, y1: 10.63, t0: 0.112, t1: 0.102 };
  const x = 3.84, y = 5.07, parts = [];
  for (const x2 of [-0.55, 0.55]) hull.push(box(0.417, 0.084, 0.21, x2, 2.523, 10.953, COCKPIT));
  for (let i = 0; i < 20; i++) parts.push(box(0.058, 0.689, 0.078, 0, 0.512, 0, STEEL, 0, 0.58).rotateZ(i * Math.PI / 10).translate(x, y, 6.804));
  hull.push(fuselage([[7.11, 0.21, 4.32, 4.58], [6.14, 1.21, 4.02, 4.84], [4.46, 1.69, 4.05, 4.97], [0.44, 1.61, 4.08, 4.9], [-2.93, 0.23, 4.38, 4.59]], PAINT,
      0, 28, sq),
    fin({ x: 0, y0: 4.47, y1: 10.72, le0: -6.03, c0: 5.85, le1: -11.73, c1: 3.18, t0: 0.147, t1: 0.116 }),
    fuselage([[-11.26, 0.034, 10.56, 10.69], [-11.94, 0.29, 10.38, 10.95], [-14.55, 0.21, 10.43, 10.86], [-15.16, 0.034, 10.54, 10.65]], PAINT, 0, 18),
    ...mirror([wing(o), wingLine(o, 0.74, 0.024, 0.618), wingLine(o, 0.74, 0.63, 0.978), wingLine(o, 0.115, 0.3, 0.973, color), wing(o2),
      wingLine(o2, 0.69, 0.074, 0.96), box(0.144, 0.124, 0.53, 15.207, 4.34, 1.51, TEAM),
      ...[6.32, 9.37, 12.47].map((z) => sphere(0.112, z, 4.273 - (z - 6.32) * 0.019, 0.08 + (z - 6.32) * 0.04, color, 1, 1.29, 7.21)),
      fuselage([[6.75, 1.037, 4.028, 6.112], [6.28, 1.137, 3.94, 6.2], [4.79, 1.19, 3.891, 6.249], [3.11, 1.142, 3.94, 6.196], [1.54, 0.971, 4.136, 6.01],
          [0.06, 0.758, 4.4, 5.68]],
        PAINT, x, 32),
      tubeZ(1.044, 0.989, 6.724, 6.899, x, y, 32, paleBlue), tubeZ(0.906, 0.902, 6.89, 6.911, x, y, 32, RUBBER),
      ...parts.map((g) => g.translate(0, 0, 0.123)), sphere(0.224, x, y, 6.946, paleBlue, 1, 1, 1.19),
      fuselage([[0.25, 0.801, 4.32, 5.727], [-0.72, 0.656, 4.433, 5.34], [-1.97, 0.417, 4.586, 5.008], [-2.66, 0.166, 4.694, 4.819]], color, x, 24),
      fuselage([[5.71, 0.05, 1.24, 1.46], [5.04, 0.47, 1.004, 1.887], [4.09, 0.698, 0.89, 2.039], [-1.32, 0.7, 0.882, 2.04], [-2.07, 0.47, 1.031, 1.875],
          [-2.5, 0.059, 1.243, 1.49]],
        PAINT, 1.705, 24, 2.49),
      box(0.082, 0.356, 2.281, 2.329, 1.213, -0.632, color), ...[-1.186, -0.078].map((z) => box(0.09, 0.308, 1.058, 2.341, 1.214, z, PAINT)),
      STAR(0.246, 8.29, -11.847, 0.657)]));
  const gear = noseLeg(9.5, 0.383, 1.64);
  for (const x2 of [-1.9, 1.9]) {
    gear.push(cyl(0.13, 0.105, 0.764, 12, x2, 0.811, -0.7, STEEL), box(0.22, 0.199, 1.47, x2, 0.538, -0.7, color));
    for (const z of [-1.36, -0.04]) {
      gear.push(tubeX(0.481, 0.314, x2, 0.481, z, 24, RUBBER), tubeX(0.3, 0.339, x2, 0.481, z, 20, paleBlue), tubeX(0.16, 0.369, x2, 0.481, z, 16, color));
    }
  }
  const open = Math.asin((stationAt(st, hinge - length)[2] - floor) / length);
  const parts2 = [box(2 * hw, 0.094, length, 0, 0, -length / 2, PAINT), box(2 * hw - 0.11, 0.035, length - 0.06, 0, 0.055, -length / 2, CABIN2)];
  for (let i = 1; i < 10; i++) parts2.push(box(2 * hw - 0.32, 0.022, 0.071, 0, 0.079, -i * length / 10, DARK));
  for (const x2 of [hw - 0.087, 0.087 - hw]) parts2.push(box(0.089, 0.12, length, x2, 0.093, -length / 2, STEEL));
  cabin.doors.push({ x: 0, y: floor, z: hinge, axis: 'x', open: -open - Math.asin(floor / length), seats: doorSeats,
    geo: parts2.map((g) => g.rotateX(open)), glass: [] });
  for (const geo of hull) if (geo.attributes.position.count > 200) smoothNormals(geo);
  return { scheme: { base: [0xb7c3ca], belly: 0xdce1e4, panels: true }, gear, lamps: [0, 1.51, 11.79], glass: body.glass, hull: tessellatePaint(hull, 1.38),
    cabin };
}

export const AIRCRAFT_MODELS = {
  strikejet: strikejetModel, transportheli: transportheliModel, gunship: gunshipModel, mi8r: mi8rModel, reconheli: reconheliModel,
  heavyheli: heavyheliModel, attackheli: attackheliModel, fighter: fighterModel, fighter2: fighter2Model, fighter3: fighter3Model,
  lightattack: lightattackModel, transportplane: transportplaneModel,
};

// Shared with the Pampalona air arm (pampalona-air.js).
export { heliBody, jetCockpit, b8, bomb, aam, nozzle };
