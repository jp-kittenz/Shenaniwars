import { box, cyl } from '../entities/models/kit.js';

/**
 * Fitting-out of a warship's spaces (after the reference photographs): passageways with a grey non-skid runner
 * between coloured margins, pipes, cable trays and lights along the deckhead, air bottles and switch boxes on the
 * bulkheads, watertight doors in heavy frames with their dogs; berthing with pipe-frame bunks three high, hung on
 * chains; messes with tables and benches fixed to the ship's side; galleys with steam kettles, a serving line and
 * shelves of jars; machinery spaces with turbines, gearing and piping on brackets; magazines; the CIC, radio room,
 * offices, cabins and stores. Every ship gets her own palette and room plan (seeded by her key), so no two ships
 * are alike inside. Every fitting stands on the deck, hangs from the deckhead or is fixed to a bulkhead.
 *
 * Coordinates are the ship-local frame (+z bow, +x port). A room spans x0..x1 (wall centre lines), z0..z1, floor y,
 * deckhead y + H; wall surfaces are WT / 2 inside those lines.
 */

const STEEL = 0xa9aeb1, DARKS = 0x3b4145, WHITE = 0xe4e2da, RED = 0xa8302a, BLACK = 0x1d1f20, BRASS = 0xb08a3a;
const SCREEN = 0x3fa27c, SCREEN2 = 0x4a86c4, LAMP = 0xf2efe0;

/** Ship palettes (deck covering, passageway runner and margins, bunks, mattresses, tables, benches, wall tint). */
const PALETTES = [
  { floor: 0x8a3b2c, runner: 0x46494b, edge: 0x963226, bunk: 0x8e958c, matt: 0xbfb08c, table: 0x3f7a5c, bench: 0x2f5f48, wall: 0xdddbd2, pipe: 0xc9c7bd },
  { floor: 0x3e6a57, runner: 0x4b4f51, edge: 0x3e6a57, bunk: 0xa3a8a2, matt: 0x2f5f48, table: 0x2f6b55, bench: 0x29584a, wall: 0xcdd2cb, pipe: 0xb8bdb6 },
  { floor: 0x6b4a40, runner: 0x55595b, edge: 0xa8302a, bunk: 0x7d8379, matt: 0x46627a, table: 0x8d7a5a, bench: 0x5c4a3a, wall: 0xe4e2da, pipe: 0xd2cfc4 },
  { floor: 0x4f5d66, runner: 0x5b5e5f, edge: 0x2f3e4c, bunk: 0x9ba0a3, matt: 0x4c6a52, table: 0x5d6f7c, bench: 0x3b4a56, wall: 0xd7dad5, pipe: 0xc2c6c2 },
  { floor: 0x7a3a33, runner: 0x3f4244, edge: 0xc2402f, bunk: 0x6f7568, matt: 0x8c7f62, table: 0x3a6f86, bench: 0x2c566a, wall: 0xe0ded4, pipe: 0xcac6b8 },
];
export function shipPalette(def, rng) {
  const base = (def.faction === 'torsa' ? 1 : 0) + Math.floor(rng() * 3) * 2;
  if (def.stations) return { ...PALETTES[3], floor: 0x52616a, runner: 0x404950, matt: 0x586f83, edge: def.cls === 'carrier' ? 0xd1a644 : 0x47958f, wall: 0xdce0df };
  return PALETTES[base % PALETTES.length];
}

/**
 * The room plans per deck for a ship: entries "kind:style" (kind drives damage and crew jobs, style the fittings),
 * shuffled by the ship's own random stream and shaped by her class.
 */
export function roomPlan(def, rng) {
  const cls = def.cls;
  if (def.profile === 'sanantonio') {
    return [['office:ready', 'store:store', 'sickbay:sickbay', 'wardroom:wardroom', 'mess:mess', 'galley:galley', 'radio:radio', 'cic:cic'],
      ['berth:troops', 'berth:troops', 'store:store', 'damage:damage', 'berth:berth', 'magazine:armory'],
      ['engine:aux', 'engine:engine', 'engine:engine', 'store:store', 'berth:berth']];
  }
  if (def.profile === 'burke') {
    return [['office:ready', 'mess:mess', 'galley:galley', 'berth:berth', 'radio:radio', 'cic:cic', 'wardroom:wardroom'],
      ['magazine:vls', 'engine:engine', 'damage:damage', 'engine:engine', 'sickbay:sickbay', 'magazine:vls'],
      ['store:store', 'engine:aux', 'berth:berth', 'cic:sonar']];
  }
  if (def.profile === 'ticonderoga') {
    return [['office:ready', 'berth:berth', 'mess:mess', 'galley:galley', 'cic:cic', 'radio:radio', 'sickbay:sickbay', 'wardroom:wardroom'],
      ['magazine:vls', 'store:store', 'engine:engine', 'engine:engine', 'damage:damage', 'berth:berth', 'magazine:vls'],
      ['magazine:magazine', 'engine:aux', 'engine:engine', 'store:store', 'cic:sonar']];
  }
  if (def.profile === 'freedom') {
    return [['store:store', 'office:ready', 'berth:berth', 'galley:galley', 'mess:mess', 'radio:radio', 'cic:cic', 'sickbay:sickbay'],
      ['engine:aux', 'engine:engine', 'engine:engine', 'damage:damage', 'magazine:armory', 'berth:berth']];
  }
  if (def.profile === 'cutter') return [['store:store', 'berth:berth', 'engine:aux', 'mess:mess', 'radio:radio']];
  if (def.stations) {
    return cls === 'carrier'
      ? [['office:ready', 'office:ready', 'radio:radio', 'cic:cic', 'sickbay:sickbay', 'wardroom:wardroom', 'mess:mess', 'galley:galley', 'berth:berth',
          'store:laundry'],
        ['store:store', 'magazine:armory', 'berth:berth', 'damage:damage', 'engine:aux', 'berth:berth', 'office:ready', 'sickbay:sickbay'],
        ['store:store', 'engine:aux', 'engine:engine', 'engine:engine', 'damage:damage', 'magazine:magazine']]
      : [['store:store', 'sickbay:sickbay', 'mess:mess', 'galley:galley', 'cic:cic', 'radio:radio', 'wardroom:wardroom', 'berth:berth'],
        ['berth:berth', 'damage:damage', 'engine:engine', 'engine:aux', 'berth:berth', 'magazine:vls', 'cic:sonar'],
        ['store:store', 'engine:engine', 'engine:engine', 'damage:damage', 'magazine:magazine', 'cic:sonar']];
  }
  const L1 = ['berth:berth', 'mess:mess', 'galley:galley', 'sickbay:sickbay', 'cic:cic', 'wardroom:wardroom', 'office:office', 'berth:berth', 'radio:radio', 'damage:damage', 'store:laundry', 'berth:berth'];
  const L2 = ['magazine:magazine', 'berth:berth', 'store:store', 'engine:engine', 'engine:engine', 'damage:damage', 'berth:berth', 'store:store', 'engine:aux', 'berth:berth'];
  const L3 = ['magazine:magazine', 'store:store', 'engine:engine', 'engine:engine', 'store:store', 'engine:aux', 'magazine:magazine'];
  if (cls === 'carrier') { L1.push('office:ready', 'berth:berth', 'office:ready', 'mess:mess'); L2.push('magazine:armory', 'store:store'); }
  if (cls === 'amphib') { L1.push('berth:troops', 'berth:troops', 'magazine:armory'); L2.push('berth:troops', 'magazine:armory'); }
  if (cls === 'cruiser' || cls === 'destroyer') { L2.push('magazine:vls', 'cic:sonar'); L3.push('magazine:vls'); }
  if (cls === 'frigate') { L2.push('cic:sonar'); L3.push('magazine:vls'); }
  if (cls === 'corvette') { L1.splice(L1.indexOf('wardroom:wardroom'), 1); L3.push('cic:sonar'); }
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // engines stay together (they share a machinery space): move them next to each other after the shuffle
  const glue = (a) => { const e = a.filter((k) => k === 'engine:engine'), o = a.filter((k) => k !== 'engine:engine'); const at = Math.floor(o.length * 0.45); o.splice(at, 0, ...e); return o; };
  return [shuffle(L1), glue(shuffle(L2)), glue(shuffle(L3))];
}

/**
 * Fits out one room.
 * @param {{int: any[]}} B builder (interior geometry list)
 * @param {any} L layout (walls for furniture blocks, room docSpots/spot written to `room`)
 * @param {any} room the room record (x0, x1, z0, z1, y, h)
 * @param {string} style
 * @param {{far: number, keep: {x0:number,x1:number,z0:number,z1:number}[], pal: any, rng: () => number, seg: Function, beam: Function, WT: number}} o
 */
export function fitRoom(B, L, room, style, o) {
  const P = B.int, { pal, rng, seg, beam, WT } = o;
  const x0 = room.x0, x1 = room.x1, z0 = room.z0, z1 = room.z1, y = room.y, H = room.h;
  const top = y + H - 0.02;                                   // deckhead surface
  const far = o.far, fs = far > (x0 + x1) / 2 ? 1 : -1, near = fs > 0 ? x0 : x1;
  const wf = far - fs * WT / 2, wn = near + fs * WT / 2;         // far / near wall surfaces
  const za = z0 + WT / 2, zb = z1 - WT / 2;                      // end wall surfaces
  const w = Math.abs(wf - wn), d = zb - za, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const X = (k) => wf - fs * k;                                  // k metres out from the far wall
  const keep = o.keep || [];
  const clear = (xa, xb, zA, zB, m = 0.15) => keep.every((q) => Math.max(xa, xb) + m < q.x0 || Math.min(xa, xb) - m > q.x1 || zB + m < q.z0 || zA - m > q.z1);
  const block = (xa, xb, zA, zB, h) => { const lo = Math.min(xa, xb), hi = Math.max(xa, xb); seg(L, lo, zA, hi, zA, y, y + h, 0.05); seg(L, hi, zA, hi, zB, y, y + h, 0.05); seg(L, hi, zB, lo, zB, y, y + h, 0.05); seg(L, lo, zB, lo, zA, y, y + h, 0.05); };
  const pole = (x, z, r, c) => P.push(cyl(r, r, top - y, 8, x, (y + top) / 2, z, c));
  // a hanging lamp: a rod from the deckhead, a shade, its bulb (one red night lamp in berthing)
  const lamp = (x, z, c = LAMP, drop = 0.45) => { P.push(cyl(0.015, 0.015, drop, 4, x, top - drop / 2, z, DARKS), cyl(0.07, 0.24, 0.16, 10, x, top - drop - 0.06, z, 0x5c6266), cyl(0.1, 0.1, 0.05, 8, x, top - drop - 0.15, z, c)); };
  const flat = (x, z, wx = 1.2, wz = 0.3) => P.push(box(wx, 0.06, wz, x, top - 0.03, z, LAMP));
  // a cable tray along a wall just under the deckhead and a pipe on brackets below it
  const wallRun = (xs, s, zA, zB, c) => {
    P.push(box(0.3, 0.06, zB - zA, xs - s * 0.15, top - 0.2, (zA + zB) / 2, 0x8d9396));
    for (let z = zA + 0.4; z < zB; z += 1.6) P.push(box(0.3, 0.17, 0.05, xs - s * 0.15, top - 0.085, z, DARKS));
    P.push(cyl(0.05, 0.05, zB - zA, 8, xs - s * 0.08, top - 0.42, (zA + zB) / 2, c, Math.PI / 2));
    for (let z = zA + 0.8; z < zB; z += 1.6) P.push(box(0.1, 0.07, 0.05, xs - s * 0.05, top - 0.42, z, DARKS));
  };
  // a fire extinguisher on its wall bracket (x surface xs facing -s)
  const extinguisher = (xs, s, z) => { P.push(box(0.05, 0.22, 0.14, xs - s * 0.025, y + 1.05, z, DARKS), cyl(0.085, 0.085, 0.55, 10, xs - s * 0.135, y + 0.98, z, RED), cyl(0.03, 0.03, 0.1, 6, xs - s * 0.135, y + 1.3, z, BLACK)); };
  const spots = (room.docSpots = []);
  room.spot = { x: cx, z: cz };

  if (style === 'berth' || style === 'troops') {
    // pipe-frame bunks, three high (four in troop berthing), against the ship's side: the inboard rail hung from the
    // deckhead on chains, stanchions between the bunks
    const tiers = style === 'troops' ? [0.3, 0.8, 1.3, 1.8] : [0.35, 1.05, 1.75], bw = 0.72, bl = 1.95;
    const row = (xw, s) => {
      for (let z = za + 0.3; z + bl <= zb - 0.4; z += bl + 0.25) {
        const xa = xw, xb = xw - s * bw, xm = (xa + xb) / 2, zc = z + bl / 2;
        if (!clear(xa, xb, z, z + bl)) continue;
        for (const ty of tiers) {
          const yy = y + ty;
          P.push(cyl(0.022, 0.022, bl, 6, xb + s * 0.02, yy, zc, pal.bunk, Math.PI / 2), cyl(0.022, 0.022, bl, 6, xa - s * 0.02, yy, zc, pal.bunk, Math.PI / 2));
          for (const zz of [z + 0.02, z + bl - 0.02]) P.push(box(bw, 0.04, 0.04, xm, yy, zz, pal.bunk));
          P.push(box(bw - 0.08, 0.12, bl - 0.1, xm, yy + 0.08, zc, pal.matt), box(bw - 0.12, 0.02, bl - 0.12, xm, yy + 0.02, zc, 0x6f706a));
          // chains up to the next tier / the deckhead
          const yUp = tiers.indexOf(ty) === tiers.length - 1 ? top : y + tiers[tiers.indexOf(ty) + 1];
          for (const zz of [z + 0.06, z + bl - 0.06]) beam(P, [xb + s * 0.02, yy + 0.02, zz], [xb + s * 0.02, yUp, zz], 0.018, 0x707478);
        }
        // the wall-side hinges: a rail on brackets
        for (const zz of [z + 0.06, z + bl - 0.06]) P.push(box(0.05, top - y - 0.1, 0.05, xa - s * 0.025, (y + top - 0.1) / 2, zz, pal.bunk));
        pole(xb - s * 0.06, z + bl + 0.12, 0.03, pal.bunk);
        block(xa, xb - s * 0.1, z, z + bl, 2.2);
        if (spots.length < 2) spots.push({ x: xm, y: y + tiers[0] + 0.15, z: zc });
      }
    };
    row(wf, fs);
    if (w > 4.2) row(wn, -fs);
    if (B.def?.lines === 'amphib' && w > 10) {
      row(X(3.2), fs);
      row(X(w - 3.2), -fs);
    }
    // lockers against the after bulkhead, a red night lamp and white lamps
    for (let k = 0, x = X(0.9); k < 6 && Math.abs(x - wn) > 0.9; k++, x -= fs * 0.62) if (clear(x - 0.3, x + 0.3, za, za + 0.5)) P.push(box(0.58, 1.85, 0.5, x, y + 0.925, za + 0.25, 0x7f8a80), box(0.05, 0.25, 0.02, x + 0.18, y + 1.2, za + 0.51, DARKS));
    lamp(cx, cz - d * 0.25); lamp(cx, cz + d * 0.25, 0xd23a2a);
    room.spot = { x: (wf + wn) / 2, z: cz };
  } else if (style === 'mess') {
    // tables fixed to the ship's side, benches either side, white stanchions; a coffee urn on a shelf
    const tl = Math.min(2.6, w * 0.55);
    for (let z = za + 1.1; z < zb - 0.9; z += 2.25) {
      const xm = X(tl / 2);
      if (!clear(wf, X(tl), z - 0.9, z + 0.9)) continue;
      P.push(box(tl, 0.05, 0.85, xm, y + 0.76, z, pal.table), box(0.06, 0.73, 0.06, X(tl - 0.25), y + 0.365, z, STEEL), box(0.08, 0.3, 0.5, X(0.04), y + 0.62, z, STEEL));
      for (const sz of [-0.72, 0.72]) {
        P.push(box(tl, 0.06, 0.34, xm, y + 0.45, z + sz, pal.bench), box(0.05, 0.42, 0.05, X(tl - 0.25), y + 0.21, z + sz, STEEL), box(0.06, 0.2, 0.25, X(0.03), y + 0.36, z + sz, STEEL));
      }
      block(wf, X(tl), z - 0.95, z + 0.95, 0.8);
      if (spots.length < 2) spots.push({ x: xm, y: y + 0.79, z });
    }
    for (const z of [cz - d * 0.22, cz + d * 0.22]) if (clear(X(tl + 0.4) - 0.1, X(tl + 0.4) + 0.1, z - 0.1, z + 0.1)) pole(X(tl + 0.4), z, 0.06, WHITE);
    if (clear(wn, wn + fs * 0.3, zb - 1.5, zb - 0.3)) P.push(box(0.3, 0.04, 1.2, wn + fs * 0.15, y + 1.4, zb - 0.9, STEEL), cyl(0.16, 0.16, 0.45, 12, wn + fs * 0.15, y + 1.645, zb - 0.9, STEEL));
    if (clear(wn, wn + fs * 0.3, zb - 1.5, zb - 0.3)) for (let k = 0; k < 5; k++) P.push(cyl(0.035, 0.035, 0.16, 6, wn + fs * 0.12, y + 1.5, zb - 1.35 + k * 0.1, [WHITE, 0x3a6f9a, RED][k % 3]));
    for (let z = za + 1.5; z < zb - 1; z += 2.4) flat(cx, z);
    room.spot = { x: X(tl + 0.8), z: cz };
  } else if (style === 'galley') {
    // the range along the ship's side: counter with a steel top, two steam kettles, the serving line with its
    // covered pans; shelves of jars on the bulkhead over it; the dish rack against the end bulkhead; stanchions
    P.push(box(0.75, 0.9, d - 1.4, X(0.375), y + 0.45, cz, 0xbfc2bf), box(0.79, 0.04, d - 1.36, X(0.395), y + 0.92, cz, 0xd9dbd8));
    for (let k = 0; k < 3; k++) P.push(cyl(0.22, 0.25, 0.32, 14, X(0.4), y + 1.1, za + 1.4 + k * 0.6, STEEL));
    for (const z of [za + 0.6 + d * 0.55, za + 0.6 + d * 0.55 + 1.1]) if (z < zb - 0.8) { P.push(cyl(0.38, 0.38, 0.55, 14, X(0.45), y + 1.215, z, 0xb7bab8)); P.push(cyl(0.4, 0.4, 0.05, 14, X(0.45), y + 1.515, z, 0x8f9496)); }
    for (let z = za + 1.0; z < zb - 1.0; z += 0.5) for (const h of [1.65, 2.05]) {
      if (h === 1.65) P.push(box(0.26, 0.03, 0.48, X(0.13), y + h, z, WHITE));
      if (h === 1.65) for (let j = 0; j < 3; j++) P.push(cyl(0.04, 0.04, 0.15, 6, X(0.1), y + h + 0.09, z - 0.14 + j * 0.14, [0x3a6f9a, 0x6a8f5a, 0xd8d6c8][(j + Math.floor(z * 3)) % 3]));
    }
    for (let z = za + 1.0; z < zb - 1.0; z += 0.5) P.push(box(0.04, 0.12, 0.04, X(0.02), y + 1.6, z, WHITE));
    block(wf, X(0.8), za + 0.7, zb - 0.7, 1.0);
    // serving line (inboard of the range, a gap to work in)
    if (w > 3.2) {
      const xs = X(2.1), zA = za + 1.0, zB = Math.min(zb - 1.2, za + 1.0 + d * 0.6);
      if (clear(xs - 0.35, xs + 0.35, zA, zB)) {
        P.push(box(0.7, 0.86, zB - zA, xs, y + 0.43, (zA + zB) / 2, 0xe6e3d8), box(0.74, 0.04, zB - zA + 0.04, xs, y + 0.88, (zA + zB) / 2, 0x8f7a5a));
        for (let z = zA + 0.35; z < zB - 0.2; z += 0.6) P.push(box(0.5, 0.06, 0.5, xs, y + 0.93, z, STEEL), cyl(0.24, 0.24, 0.46, 10, xs, y + 0.96, z, STEEL, 0, 0, Math.PI / 2));
        block(xs - 0.35, xs + 0.35, zA, zB, 0.95);
        spots.push({ x: xs, y: y + 0.9, z: zB - 0.15 });
      }
      for (const z of [za + d * 0.3, za + d * 0.72]) if (clear(X(2.9) - 0.1, X(2.9) + 0.1, z - 0.1, z + 0.1)) pole(X(2.9), z, 0.06, WHITE);
    }
    // the dish rack (wire shelving) against the fore bulkhead
    const rx = X(Math.min(w - 0.6, 2.6));
    if (clear(rx - 0.45, rx + 0.45, zb - 0.5, zb)) {
      for (const dx of [-0.43, 0.43]) for (const dz of [0.02, 0.42]) P.push(box(0.03, 1.9, 0.03, rx + dx, y + 0.95, zb - dz - 0.015, BRASS));
      for (let k = 0; k < 5; k++) P.push(box(0.9, 0.02, 0.44, rx, y + 0.2 + k * 0.42, zb - 0.235, BRASS));
      block(rx - 0.45, rx + 0.45, zb - 0.47, zb, 1.9);
    }
    for (let z = za + 1.5; z < zb - 1; z += 2.4) flat(cx, z);
    room.spot = { x: X(1.4), z: cz };
  } else if (style === 'sickbay') {
    // two bunks, the treatment table under its lamp, a medicine cabinet and a sink
    for (let k = 0; k < 2; k++) {
      const z = za + 0.4 + k * 2.4; if (z + 2 > zb - 0.3) break;
      P.push(box(0.9, 0.06, 1.95, X(0.45), y + 0.62, z + 1, STEEL), box(0.85, 0.14, 1.9, X(0.45), y + 0.72, z + 1, 0xeeeeea));
      for (const dz of [0.05, 1.95]) for (const dx of [0.05, 0.85]) P.push(box(0.04, 0.6, 0.04, X(dx), y + 0.3, z + dz, STEEL));
      block(wf, X(0.9), z, z + 2, 0.85);
      if (!k) spots.push({ x: X(0.45), y: y + 0.8, z: z + 1 });
    }
    if (w > 2.8 && clear(X(2.2) - 0.4, X(2.2) + 0.4, cz - 1, cz + 1)) {
      P.push(box(0.75, 0.08, 1.9, X(2.2), y + 0.86, cz, 0x3d6f8f), cyl(0.12, 0.25, 0.82, 10, X(2.2), y + 0.41, cz, STEEL));
      P.push(cyl(0.015, 0.015, 0.7, 4, X(2.2), top - 0.35, cz, DARKS), cyl(0.12, 0.38, 0.14, 14, X(2.2), top - 0.77, cz, 0xd8d8d0));
      block(X(2.2) - 0.38, X(2.2) + 0.38, cz - 0.95, cz + 0.95, 0.9);
    }
    if (clear(wn + fs * 0.25, wn + fs * 1.35, zb - 0.4, zb)) P.push(box(1.1, 1.6, 0.4, wn + fs * 0.8, y + 1.0, zb - 0.2, WHITE), box(0.32, 0.08, 0.02, wn + fs * 0.8, y + 1.4, zb - 0.41, RED), box(0.08, 0.32, 0.02, wn + fs * 0.8, y + 1.4, zb - 0.41, RED));
    if (clear(wn + fs * 0.5, wn + fs * 1.1, za, za + 0.45)) P.push(box(0.6, 0.12, 0.45, wn + fs * 0.8, y + 0.85, za + 0.225, 0xd8dbd8), box(0.08, 0.6, 0.08, wn + fs * 0.8, y + 0.5, za + 0.25, STEEL));
    flat(cx, cz);
  } else if (style === 'cic' || style === 'sonar') {
    // consoles in rows facing the plot: angled screens, pedestal chairs; the big display on the fore bulkhead;
    // (sonar) the receiver cabinet
    const dx = Math.min(1.0, w * 0.22);
    for (let z = za + 0.9; z < zb - 1.6; z += 1.5) {
      for (const xs of [X(0.45), wn + fs * 0.45]) {
        if (!clear(xs - 0.4, xs + 0.4, z - 0.6, z + 0.6)) continue;
        const s2 = xs === X(0.45) ? fs : -fs;
        P.push(box(0.8, 0.75, 1.1, xs, y + 0.375, z, 0x2b3034), box(0.62, 0.5, 1.0, xs + s2 * 0.05, y + 1.05, z, 0x2b3034, 0, 0, s2 * 0.35));
        P.push(box(0.03, 0.4, 0.85, xs - s2 * 0.2, y + 1.08, z, style === 'cic' ? SCREEN2 : SCREEN, 0, 0, s2 * 0.35));
        const ch = xs - s2 * (0.4 + dx * 0.45);
        P.push(cyl(0.05, 0.16, 0.45, 8, ch, y + 0.225, z, STEEL), box(0.48, 0.08, 0.46, ch, y + 0.49, z, 0x26292b), box(0.06, 0.45, 0.42, ch - s2 * 0.24, y + 0.75, z, 0x26292b));
        block(xs - 0.4, xs + 0.4, z - 0.55, z + 0.55, 1.2);
        if (spots.length < 1) spots.push({ x: xs, y: y + 0.77, z: z + 0.3 });
      }
    }
    P.push(box(Math.min(2.4, w - 1), 1.2, 0.06, cx, y + 1.6, zb - 0.03, 0x1e2a36), box(Math.min(2.2, w - 1.2), 1.0, 0.02, cx, y + 1.6, zb - 0.07, style === 'cic' ? 0x2c5f8a : 0x2a7a6a));
    if (style === 'sonar' && w > 3 && clear(cx - 0.9, cx + 0.9, za, za + 1.4)) {
      P.push(cyl(0.7, 0.7, 1.8, 16, cx, y + 1.25, za + 0.9, 0x8d969c, 0, 0, Math.PI / 2), box(1.2, 0.35, 1.4, cx, y + 0.175, za + 0.9, DARKS));
      for (const dzz of [-0.5, 0.5]) P.push(cyl(0.74, 0.74, 0.08, 16, cx + dzz, y + 1.25, za + 0.9, DARKS, 0, 0, Math.PI / 2));
      block(cx - 0.95, cx + 0.95, za, za + 1.6, 2);
    }
    wallRun(wf, fs, za + 0.2, zb - 0.2, 0x5b6166);
    for (let z = za + 1.2; z < zb - 1; z += 2.4) flat(cx, z, 0.8);
  } else if (style === 'radio') {
    // equipment racks to the deckhead along the ship's side (dials, lamps), an operator's desk with headsets
    for (let z = za + 0.4; z < zb - 0.6; z += 0.66) {
      if (!clear(wf, X(0.6), z, z + 0.6)) continue;
      P.push(box(0.6, top - y, 0.6, X(0.3), (y + top) / 2, z + 0.3, 0x4a5257));
      for (let k = 0; k < 4; k++) P.push(box(0.02, 0.12, 0.4, X(0.61), y + 0.7 + k * 0.4, z + 0.3, [SCREEN, 0x2a2c2e, 0xb8a050, SCREEN2][k]));
      block(wf, X(0.62), z, z + 0.6, 2.2);
    }
    if (w > 2.6) { const xd = X(1.5); P.push(box(0.7, 0.05, 1.6, xd, y + 0.75, cz, 0x6f6b5f), box(0.6, 0.72, 0.05, xd, y + 0.36, cz - 0.75, STEEL), box(0.6, 0.72, 0.05, xd, y + 0.36, cz + 0.75, STEEL), box(0.2, 0.1, 0.18, xd, y + 0.825, cz - 0.3, BLACK)); spots.push({ x: xd, y: y + 0.78, z: cz + 0.4 }); block(xd - 0.35, xd + 0.35, cz - 0.8, cz + 0.8, 0.8); }
    flat(cx, cz, 0.8);
  } else if (style === 'wardroom' || style === 'captain' || style === 'office' || style === 'ready') {
    if (style === 'ready') {
      // ready room: rows of padded chairs facing a briefing screen
      for (let z = za + 0.9; z < zb - 1.6; z += 1.1) for (let x = Math.min(wf, wn) + 0.6; x < Math.max(wf, wn) - 0.5; x += 0.75) {
        if (!clear(x - 0.3, x + 0.3, z - 0.3, z + 0.3)) continue;
        P.push(box(0.6, 0.12, 0.55, x, y + 0.47, z, 0x3b2f2a), box(0.6, 0.65, 0.12, x, y + 0.85, z - 0.25, 0x3b2f2a), cyl(0.04, 0.14, 0.41, 8, x, y + 0.205, z, STEEL));
      }
      P.push(box(Math.min(2.6, w - 0.8), 1.4, 0.05, cx, y + 1.55, zb - 0.025, 0x1e2a36));
      spots.push({ x: cx, y: y + 0.53, z: za + 0.9 });
    } else {
      // a table with chairs (wardroom: long, cloth-covered), a cabinet; the captain's bunk and desk; office desks
      const tw = Math.min(style === 'wardroom' ? 1.1 : 1.6, w * 0.4), td = Math.min(style === 'wardroom' ? 3.6 : 1.2, d * 0.45);
      const tx = style === 'office' ? X(0.4) : cx;
      if (clear(tx - tw / 2 - 0.5, tx + tw / 2 + 0.5, cz - td / 2 - 0.5, cz + td / 2 + 0.5)) {
        P.push(box(tw, 0.05, td, tx, y + 0.76, cz, style === 'wardroom' ? 0xe8e4d8 : 0x6e5136), box(0.12, 0.74, 0.12, tx, y + 0.37, cz, 0x3a2b1d));
        if (style === 'office') P.push(box(0.55, 0.38, 0.04, tx, y + 1.0, cz, 0x1d2328), box(0.08, 0.18, 0.08, tx, y + 0.87, cz, 0x2a2c2e));
        for (let z = cz - td / 2 + 0.4; z < cz + td / 2 - 0.2; z += 0.75) for (const s2 of style === 'office' ? [-fs] : [-1, 1]) {
          const chx = tx + s2 * (tw / 2 + 0.3);
          P.push(box(0.45, 0.06, 0.45, chx, y + 0.46, z, 0x5a3c2a), box(0.06, 0.5, 0.42, chx + s2 * 0.2, y + 0.74, z, 0x5a3c2a));
          for (const ddz of [-0.19, 0.19]) for (const ddx of [-0.19, 0.19]) P.push(box(0.04, 0.43, 0.04, chx + ddx, y + 0.215, z + ddz, 0x3a2b1d));
        }
        block(tx - tw / 2, tx + tw / 2, cz - td / 2, cz + td / 2, 0.8);
        spots.push({ x: tx, y: y + 0.79, z: cz });
      }
      if (style === 'captain' && clear(X(0), X(1.0), zb - 2.2, zb)) { P.push(box(0.95, 0.45, 2.0, X(0.475), y + 0.225, zb - 1.1, 0x4c5a6a), box(0.9, 0.12, 1.9, X(0.475), y + 0.51, zb - 1.1, 0x7c8c9c), box(0.95, 0.9, 0.05, X(0.475), y + 0.9, zb - 0.025, 0x45392c)); block(wf, X(0.95), zb - 2.1, zb, 0.6); }
      if (clear(X(0), X(0.55), za, za + 1.3)) P.push(box(0.55, 1.9, 1.2, X(0.275), y + 0.95, za + 0.7, style === 'office' ? 0x6a6f70 : 0x45392c));
      // a framed picture and a clock on the bulkhead
      if (clear(wf, wf - fs * 0.1, cz - 0.4, cz + 0.4)) P.push(box(0.03, 0.5, 0.7, wf - fs * 0.015, y + 1.6, cz, 0x6e5136), box(0.02, 0.42, 0.6, wf - fs * 0.045, y + 1.6, cz, 0x6a8faa));
      if (clear(wn, wn + fs * 0.1, cz - 0.3, cz + 0.3)) P.push(cyl(0.14, 0.14, 0.04, 12, wn + fs * 0.02, y + 1.9, cz, WHITE, 0, 0, Math.PI / 2));
    }
    flat(cx, cz, 0.9);
  } else if (style === 'engine' || style === 'aux') {
    // machinery: (engine) a gas-turbine module on its bedplate, the gearbox, an uptake to the deckhead; (aux) diesel
    // generator sets and a switchboard; piping on brackets along the ship's side; a control console
    for (let z = za + 2.4; z < zb - 2.0; z += 6) {
      const xc = (wf + wn) / 2;
      if (!clear(xc - 1.3, xc + 1.3, z - 2.3, z + 2.3)) continue;
      P.push(box(2.4, 0.35, 4.6, xc, y + 0.175, z, 0x4b5150));
      if (style === 'engine') {
        P.push(cyl(0.95, 0.95, 3.0, 16, xc, y + 1.3, z - 0.4, 0xa9b4b8, Math.PI / 2), cyl(0.6, 0.95, 0.9, 16, xc, y + 1.3, z + 1.55, 0x8a9aa2, Math.PI / 2));
        for (const dz of [-1.6, -0.4, 0.8]) P.push(cyl(1.02, 1.02, 0.12, 16, xc, y + 1.3, z + dz, 0x5d6a70, Math.PI / 2));
        P.push(box(1.6, 1.3, 1.0, xc, y + 1.0, z + 2.3 - 0.5, 0x3f6f9f), cyl(0.45, 0.45, top - (y + 2.25), 12, xc, (y + 2.25 + top) / 2, z - 1.2, 0x9b9ea0));
        P.push(box(0.9, 0.1, 0.9, xc, y + 2.25, z - 1.2, 0x9b9ea0));
      } else {
        P.push(box(1.8, 1.3, 2.6, xc, y + 1.0, z - 0.7, 0xc2a23a), box(1.4, 1.1, 1.4, xc, y + 0.9, z + 1.4, 0x3f6f9f));
        for (let k = 0; k < 4; k++) P.push(cyl(0.14, 0.14, 0.3, 8, xc - 0.45 + k * 0.3, y + 1.8, z - 0.7, DARKS));
      }
      block(xc - 1.2, xc + 1.2, z - 2.3, z + 2.3, 2.4);
      if (spots.length < 1) spots.push({ x: xc + 1.0, y: y + 0.35, z: z + 2.0 });
    }
    // pipes on brackets along both sides, painted by service (fuel, sea water, steam)
    for (const [xs, s, runs] of [[wf, fs, [[0.12, 2.0, BRASS], [0.09, 1.7, 0x3f6f9f], [0.07, 1.45, pal.pipe]]], [wn, -fs, [[0.08, 2.4, BRASS]]]]) {
      runs.forEach(([r, h, c]) => {
        P.push(cyl(r, r, d - 0.4, 10, xs - s * (0.16 + r), y + h, cz, c, Math.PI / 2));
        for (let z = za + 0.6; z < zb - 0.3; z += 1.8) P.push(box(0.16 + r * 2, 0.05, 0.06, xs - s * (0.08 + r), y + h - r - 0.025, z, DARKS));
      });
    }
    if (clear(wn, wn + fs * 0.8, zb - 1.5, zb)) { P.push(box(0.7, 1.1, 1.4, wn + fs * 0.35, y + 0.55, zb - 0.75, 0x3a4044), box(0.05, 0.4, 1.2, wn + fs * 0.71, y + 0.95, zb - 0.75, SCREEN2, 0, 0, -fs * 0.3)); spots.push({ x: wn + fs * 0.35, y: y + 1.1, z: zb - 0.75 }); }
    for (let z = za + 1.5; z < zb - 1; z += 3) flat(cx, z, 1.4);
  } else if (style === 'magazine' || style === 'armory') {
    // racks of rounds / arms along the ship's side; crates on the deck
    for (let z = za + 0.4; z < zb - 1.0; z += 1.5) {
      if (!clear(wf, X(0.9), z, z + 1.2)) continue;
      if (style === 'magazine') {
        P.push(box(0.9, 0.08, 1.2, X(0.45), y + 0.04, z + 0.6, 0x5f6a4f));
        for (const dzz of [0.05, 1.15]) for (const dxx of [0.05, 0.85]) P.push(box(0.05, 1.85, 0.05, X(dxx), y + 0.925, z + dzz, 0x5f6a4f));
        for (let k = 0; k < 4; k++) { P.push(box(0.9, 0.04, 1.2, X(0.45), y + 0.42 + k * 0.45, z + 0.6, 0x5f6a4f)); for (let j = 0; j < 3; j++) P.push(cyl(0.11, 0.11, 1.05, 10, X(0.18 + j * 0.27), y + 0.55 + k * 0.45, z + 0.6, BRASS, Math.PI / 2)); }
      } else {
        P.push(box(0.35, 1.6, 1.2, X(0.175), y + 0.8, z + 0.6, 0x4a5240));
        for (let k = 0; k < 6; k++) P.push(box(0.06, 0.95, 0.06, X(0.38), y + 0.85, z + 0.15 + k * 0.18, BLACK));
        P.push(box(0.12, 0.06, 1.15, X(0.36), y + 0.33, z + 0.6, 0x4a5240));
      }
      block(wf, X(0.9), z, z + 1.2, 1.9);
    }
    for (let k = 0; k < 3; k++) { const x = X(1.6 + (k % 2) * 0.7), z = za + 0.6 + k * 1.1; if (z < zb - 0.6 && clear(x - 0.4, x + 0.4, z - 0.3, z + 0.3)) P.push(box(0.8, 0.5, 0.55, x, y + 0.25, z, 0x5d6b45), box(0.82, 0.04, 0.57, x, y + 0.52, z, 0x4a5638)); }
    flat(cx, cz);
  } else if (style === 'vls') {
    // the missile magazine: canisters standing deck to deckhead in frames (white rounds in cells)
    for (let z = za + 0.5; z < zb - 0.5; z += 0.9) for (let k = 0; k < 3; k++) {
      const x = X(0.45 + k * 0.85);
      if (Math.abs(x - wn) < 1.1 || !clear(x - 0.4, x + 0.4, z - 0.4, z + 0.4)) continue;
      P.push(box(0.8, 0.08, 0.8, x, y + 0.04, z, 0x5b6166), box(0.8, 0.08, 0.8, x, top - 0.04, z, 0x5b6166));
      P.push(cyl(0.3, 0.3, top - y - 0.16, 12, x, (y + top) / 2, z, (k + Math.round(z)) % 3 ? 0xe9e7df : 0xb9bec2));
      for (const dxx of [-0.38, 0.38]) P.push(box(0.04, top - y - 0.16, 0.04, x + dxx, (y + top) / 2, z - 0.38, 0x5b6166));
      block(x - 0.4, x + 0.4, z - 0.4, z + 0.4, 2.5);
    }
    flat(cx, cz, 0.8);
  } else if (style === 'store' || style === 'laundry') {
    if (style === 'laundry') {
      for (let z = za + 0.4; z < zb - 0.8; z += 0.75) {
        if (!clear(wf, X(0.7), z, z + 0.7)) continue;
        P.push(box(0.68, 0.9, 0.68, X(0.34), y + 0.45, z + 0.35, WHITE), cyl(0.2, 0.2, 0.03, 14, X(0.695), y + 0.5, z + 0.35, 0x2a3036, 0, 0, Math.PI / 2));
        P.push(box(0.68, 0.7, 0.68, X(0.34), y + 1.25, z + 0.35, 0xd8d6ce), cyl(0.18, 0.18, 0.03, 14, X(0.695), y + 1.25, z + 0.35, 0x2a3036, 0, 0, Math.PI / 2));
        block(wf, X(0.7), z, z + 0.7, 1.6);
      }
      if (w > 2.6 && clear(X(1.8) - 0.4, X(1.8) + 0.4, cz - 0.8, cz + 0.8)) { P.push(box(0.8, 0.05, 1.6, X(1.8), y + 0.88, cz, 0xb7b4a8), box(0.7, 0.85, 0.05, X(1.8), y + 0.43, cz - 0.75, STEEL), box(0.7, 0.85, 0.05, X(1.8), y + 0.43, cz + 0.75, STEEL)); spots.push({ x: X(1.8), y: y + 0.9, z: cz }); }
    } else {
      // steel shelving with cartons
      for (let z = za + 0.3; z < zb - 0.6; z += 1.3) {
        if (!clear(wf, X(0.6), z, z + 1.2)) continue;
        for (const dzz of [0.03, 1.17]) for (const dxx of [0.03, 0.57]) P.push(box(0.04, 2.1, 0.04, X(dxx), y + 1.05, z + dzz, STEEL));
        for (let k = 0; k < 4; k++) {
          P.push(box(0.6, 0.03, 1.2, X(0.3), y + 0.1 + k * 0.62, z + 0.6, STEEL));
          for (let j = 0; j < 2; j++) if ((k + j + Math.floor(z)) % 3) P.push(box(0.45, 0.32, 0.5, X(0.3), y + 0.275 + k * 0.62, z + 0.32 + j * 0.56, [0x8a7a5a, 0x7a6a4a, 0x9a8a6a][(k + j) % 3]));
        }
        block(wf, X(0.6), z, z + 1.2, 2.1);
      }
    }
    flat(cx, cz);
  } else if (style === 'damage') {
    // damage-control locker: red lockers, hose reels on the bulkhead, breathing sets, a stretcher, the plot board
    for (let k = 0; k < 3; k++) { const z = za + 0.35 + k * 0.62; if (z < zb - 0.4 && clear(wf, X(0.5), z - 0.3, z + 0.3)) P.push(box(0.5, 1.85, 0.58, X(0.25), y + 0.925, z, RED)); }
    for (let k = 0; k < 2; k++) { const z = zb - 0.6 - k * 1.0; if (z > za + 2.2) P.push(box(0.1, 0.1, 0.1, X(0.05), y + 1.2, z, DARKS), cyl(0.32, 0.32, 0.25, 14, X(0.22), y + 1.2, z, RED, 0, 0, Math.PI / 2), cyl(0.12, 0.12, 0.27, 10, X(0.22), y + 1.2, z, 0xd8c24a, 0, 0, Math.PI / 2)); }
    for (let k = 0; k < 4; k++) { const z = za + 2.2 + k * 0.32; if (z < zb - 1.8 && clear(wf, X(0.25), z - 0.12, z + 0.12)) P.push(cyl(0.09, 0.09, 0.65, 10, X(0.1), y + 0.6, z, 0xd8c24a), box(0.04, 0.12, 0.2, X(0.02), y + 0.8, z, DARKS)); }
    if (clear(wn, wn + fs * 0.2, cz - 1.0, cz + 1.0)) P.push(box(0.04, 1.0, 1.4, wn + fs * 0.02, y + 1.5, cz, WHITE), box(0.02, 0.9, 1.3, wn + fs * 0.045, y + 1.5, cz, 0xd6d4c8), box(0.12, 0.25, 1.9, wn + fs * 0.06, y + 0.65, cz, 0x5d6b45));
    block(wf, X(0.55), za, za + 2.2, 1.9);
    spots.push({ x: X(1.2), y, z: cz });
    flat(cx, cz);
  }
  // every room: the cable run, an extinguisher by the door
  if (style !== 'radio' && style !== 'cic' && style !== 'sonar') wallRun(wf, fs, za + 0.3, zb - 0.3, pal.pipe);
  if (style !== 'engine' && style !== 'aux') { const dz = keep.length ? (keep[0].z0 + keep[0].z1) / 2 : cz; const ez = dz + (dz < cz ? 0.9 : -0.9); if (ez > za + 0.2 && ez < zb - 0.2) extinguisher(wn, -fs, ez); }
}

/**
 * Dresses a passageway: runner and margins on the deck, pipes, cable tray and lights on the deckhead, air bottles,
 * switch boxes and extinguishers on the bulkheads (clear of the doors).
 */
export function fitPassage(B, L, x0, x1, za, zb, y, H, doorsZ, o) {
  const P = B.int, { pal, beam, WT, rng } = o, top = y + H - 0.02, cx = (x0 + x1) / 2, len = zb - za, zc = (za + zb) / 2;
  const free = (z, m = 1.0) => doorsZ.every((q) => Math.abs(q - z) > m);
  // the runner (the deck slab itself is the margin colour)
  P.push(box(x1 - x0 - 0.62, 0.02, len - 0.2, cx, y + 0.01, zc, pal.runner));
  // (a painted guide line in each class's colour, with arrows)
  if (B.def.profile) {
    const color = { carrier: 0xf5bb45, cruiser: 0xe08858, frigate: 0x75d3cd, destroyer: 0xe4d4a5, corvette: 0x89c1ea }[B.def.profile];
    for (const s of [-1, 1]) {
      P.push(box(0.064, 0.012, len - 0.22, cx + s * ((x1 - x0) / 2 - 0.36), y + 0.024, zc, color));
      for (let z = za + 2; z < zb - 1; z += 6) P.push(box(0.31, 0.012, 0.074, cx + s * 0.119, y + 0.024, z, color, 0, s * 0.63));
    }
  }
  // deckhead: three pipes on hangers, a cable tray, lights
  const pipes = [[x0 + 0.35, 0.07, pal.pipe], [x0 + 0.6, 0.05, 0x3f6f9f], [x1 - 0.45, 0.09, 0xd2cfc4]];
  for (const [px, r, c] of pipes) {
    P.push(cyl(r, r, len - 0.2, 8, px, top - 0.16 - r, zc, c, Math.PI / 2));
    for (let z = za + 0.8; z < zb - 0.4; z += 2.2) P.push(box(0.04, 0.16, 0.04, px, top - 0.08, z, 0x5b6166));
  }
  P.push(box(0.36, 0.05, len - 0.2, x1 - 0.42, top - 0.42, zc, 0x8d9396));
  for (let z = za + 0.8; z < zb - 0.4; z += 2.2) P.push(box(0.04, 0.38, 0.04, x1 - 0.42, top - 0.21, z, 0x5b6166));
  for (let z = za + 2; z < zb - 1; z += 3.5) P.push(box(0.9, 0.07, 0.28, cx - 0.1, top - 0.035, z, LAMP), box(0.95, 0.02, 0.33, cx - 0.1, top - 0.075, z, 0xd8d6cc));
  // bulkheads (wall surfaces at x0 + WT/2 and x1 - WT/2): bottles, boxes, extinguishers, valve wheels
  for (const [xs, s] of [[x0 + WT / 2, -1], [x1 - WT / 2, 1]]) {
    for (let z = za + 1.4; z < zb - 1.2; z += 2.6 + rng() * 2) {
      if (!free(z, 1.1)) continue;
      const k = Math.floor(rng() * 4);
      if (k === 0) {
        // air bottles in a strapped pair
        for (const dz of [-0.17, 0.17]) { P.push(cyl(0.15, 0.15, 1.35, 12, xs - s * 0.17, y + 0.7, z + dz, 0xd6d6cc), cyl(0.155, 0.155, 0.06, 12, xs - s * 0.17, y + 0.65, z + dz, BLACK), cyl(0.155, 0.155, 0.06, 12, xs - s * 0.17, y + 1.1, z + dz, BLACK)); }
        P.push(box(0.04, 0.06, 0.7, xs - s * 0.02, y + 1.1, z, BLACK));
      } else if (k === 1) {
        // switch boxes
        P.push(box(0.2, 0.42, 0.34, xs - s * 0.1, y + 1.45, z, 0xb9bdb9), box(0.16, 0.3, 0.3, xs - s * 0.08, y + 0.95, z + 0.35, 0xb9bdb9), box(0.02, 0.06, 0.06, xs - s * 0.205, y + 1.5, z, RED));
      } else if (k === 2) {
        // a valve with its handwheel on a pipe stub
        P.push(cyl(0.05, 0.05, 0.22, 8, xs - s * 0.11, y + 1.2, z, BRASS, 0, 0, Math.PI / 2), cyl(0.2, 0.2, 0.03, 16, xs - s * 0.235, y + 1.2, z, RED, 0, 0, Math.PI / 2));
      } else {
        P.push(box(0.05, 0.22, 0.14, xs - s * 0.025, y + 1.05, z, DARKS), cyl(0.085, 0.085, 0.55, 10, xs - s * 0.135, y + 0.98, z, RED));
      }
    }
  }
  void beam;
}

/** The heavy frame of a watertight door in a passageway bulkhead (both faces): rounded corners, dogs, the sill. */
export function wtDoorFrame(B, x, z, y, w, h, sill, o) {
  const P = B.int, { WT } = o, c = 0xe4e2da;
  for (const s of [-1, 1]) {
    const zf = z + s * (WT / 2 + 0.03);
    P.push(box(0.12, h - sill + 0.12, 0.06, x - w / 2 - 0.06, y + (sill + h + 0.12) / 2, zf, c), box(0.12, h - sill + 0.12, 0.06, x + w / 2 + 0.06, y + (sill + h + 0.12) / 2, zf, c));
    P.push(box(w + 0.24, 0.12, 0.06, x, y + h + 0.06, zf, c), box(w + 0.24, 0.08, 0.06, x, y + sill - 0.04, zf, BLACK));
    // rounded corners: fillets across the top corners
    const f = B.def.profile || B.def.lines ? 0.038 : 0.1;
    for (const sx of [-1, 1]) P.push(box(3.2 * f, f, 0.06, x + sx * (w / 2 - f), y + h - f, zf, c, 0, 0, sx * Math.PI / 4));
    // dogs round the frame
    for (const [dx, dy] of [[-1, 0.35], [-1, 0.75], [1, 0.25], [1, 0.5], [1, 0.75]]) P.push(box(0.05, 0.16, 0.05, x + dx * (w / 2 + 0.06), y + sill + (h - sill) * dy, zf + s * 0.05, 0x9aa1a6));
  }
}

/**
 * The well deck (after the reference photographs): the lower side walls lined with timber planking (craft lie
 * against it), catwalks along both sides on brackets with railings and a yellow edge, pipes on the upper walls, rows
 * of lights under the deckhead, and yellow lines on the dock floor.
 */
export function fitWellDeck(B, wd, roofY, o) {
  const P = B.int, { beam, WT } = o, y = wd.y, len = wd.z1 - wd.z0, zc = (wd.z0 + wd.z1) / 2, hw = wd.w / 2;
  const WOOD = 0x8a6a44, SEAM = 0x4a3826, YEL = 0xd8b52e, RAIL = 0xc9ccc4;
  const cy = 2.6;  // catwalk deck (centre of its 0.15 plate)
  for (const s of [-1, 1]) {
    const xw = s * (hw - WT / 2);  // the wall's inner face
    // timber lining from the dock floor to under the catwalk, with dark seams between the planks
    const ly0 = y + 0.1, ly1 = cy - 0.1;
    P.push(box(0.06, ly1 - ly0, len - 0.4, xw - s * 0.03, (ly0 + ly1) / 2, zc, WOOD));
    for (let h = ly0 + 0.32; h < ly1 - 0.1; h += 0.32) P.push(box(0.012, 0.025, len - 0.4, xw - s * 0.066, h, zc, SEAM));
    // vertical rubbing posts every 3 m
    for (let z = wd.z0 + 1.5; z < wd.z1 - 0.5; z += 3) P.push(box(0.12, ly1 - ly0, 0.18, xw - s * 0.12, (ly0 + ly1) / 2, z, 0x6a5034));
    // catwalk brackets (wall to the catwalk's inner edge), railing, yellow edge
    const xe = s * (hw - 1.4);
    for (let z = wd.z0 + 2; z < wd.z1 - 1.2; z += 4) beam(P, [xw - s * 0.07, cy - 1.0, z], [xe + s * 0.12, cy - 0.08, z], 0.1, 0x5a5f62);
    for (let z = wd.z0 + 1.2; z <= wd.z1 - 1.2; z += 2) P.push(box(0.05, 1.05, 0.05, xe + s * 0.05, cy + 0.075 + 0.525, z, RAIL));
    const rl = Math.floor((len - 2.4) / 2) * 2, rz = wd.z0 + 1.2 + rl / 2;
    for (const h of [0.55, 1.05]) P.push(box(0.05, 0.05, rl, xe + s * 0.05, cy + 0.075 + h, rz, RAIL));
    P.push(box(0.12, 0.012, len - 2.1, xe + s * 0.12, cy + 0.081, zc + 1, YEL));
    // the upper wall: a pipe on brackets and a cable tray
    for (let z = wd.z0 + 1; z < wd.z1 - 0.5; z += 3) P.push(box(0.2, 0.05, 0.06, xw - s * 0.1, cy + 1.6, z, 0x5b6166), box(0.32, 0.05, 0.06, xw - s * 0.16, cy + 2.2, z, 0x5b6166));
    P.push(cyl(0.09, 0.09, len - 1.2, 8, xw - s * 0.12, cy + 1.6 + 0.115, zc, 0xb08a3a, Math.PI / 2), box(0.3, 0.05, len - 1.2, xw - s * 0.17, cy + 2.25, zc, 0x8d9396));
  }
  // lights under the deckhead
  const yl = roofY - 0.7;
  for (let z = wd.z0 + 3; z < wd.z1 - 2; z += 6) for (const xx of [-hw * 0.45, 0, hw * 0.45]) P.push(box(1.3, 0.08, 0.4, xx, yl - 0.04, z, 0xf2efe0));
  // dock floor lines (yellow centre line and two edge lines)
  for (const xx of [0, -hw + 2.2, hw - 2.2]) P.push(box(xx ? 0.15 : 0.25, 0.012, len - 1, xx, y + 0.006, zc, YEL));
}
