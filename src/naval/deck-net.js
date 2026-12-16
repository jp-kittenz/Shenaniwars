/**
 * The carrier deck's traffic plan (per the deck-handling diagrams), shared by the painted lines (ship-model) and the
 * aircraft that follow them (naval-air). Ship-local metres: +z to the bow, +x to port.
 *
 *  - The angled deck is the runway both ways: aircraft land on it from astern, and launch along it from the
 *    "aircraft preps" box at its after end, leaving the deck over the port bow.
 *  - Parked rows: along the starboard edge forward of the island (street S), across the bow on the port side
 *    (street M), abeam the island inboard and on the port quarter (both straight off the taxi line).
 *  - The taxi line runs parallel to the angled deck on its starboard side, clear of the landing area: aircraft going
 *    to the preps box taxi aft along it, loop round at the stern (the hold point) and line up when the deck is
 *    clear of landing traffic. Recovered aircraft roll out forward along the angled deck, then turn off up the
 *    connectors to the streets.
 *
 * def.deckNet: { S: x of street S, M: x of street M, sEnd: z where S and M end aft, mEnd, jz: z of the junction on
 * the taxi line, prep: z of the preps box on the angled deck, off: the taxi line's offset to starboard }
 */
export function deckNet(def) {
  const fd = def.flightDeck, N = def.deckNet;
  if (!fd || !N || !fd.angle) return null;
  const ta = Math.tan(fd.angle), lx0 = fd.angleX ?? 6, lz0 = fd.angleZ0, lz1 = fd.angleZ1;
  const laneX = (z) => lx0 + (z - lz0) * ta;
  const off = N.off ?? 17;
  const taxiX = (z) => laneX(z) - off;
  const yaw = Math.atan2(ta, 1);
  const prep = [laneX(N.prep), N.prep];
  // the loop at the stern: a U-turn from the taxi line (heading aft) round into the preps box (heading forward)
  const R = off / 2, zc = N.prep - 4, xc = prep[0] - R, loop = [];
  for (let a = 180; a <= 360; a += 30) loop.push([xc + R * Math.cos(a * Math.PI / 180), zc + R * Math.sin(a * Math.PI / 180)]);
  const hold = [xc - R, zc + 12];
  const J = [taxiX(N.jz), N.jz];
  const lines = [
    // the streets and their connectors down to the junction on the taxi line
    [[N.S, fd.z1 - 26], [N.S, N.sEnd], J],
    [[N.M, fd.z1 - 30], [N.M, N.mEnd ?? N.sEnd + 20], J],
    // the taxi line aft along the angled deck, the loop at the stern into the preps box
    [[taxiX(lz1 - 10), lz1 - 10], J, [taxiX(N.prep + 22), N.prep + 22], hold, ...loop, prep],
    // the turn-offs from the runway to the junction
    [[laneX(N.jz + 24), N.jz + 24], J],
  ];
  return { laneX, taxiX, yaw, prep, hold, loop, J, lz0, lz1, N, lines, end: [laneX(lz1), lz1] };
}
