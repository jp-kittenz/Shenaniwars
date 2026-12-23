// The five test arenas (metres, centred on the middle of the island; team 0 attacks from the west, team 1 holds the east).
// Ground: flat, 1240 x 860 m, but for the ridge. Buildings: [type, x, z, rot]. Props: [type, x, z, rot, options].
// Forces: infantry squads [x, z] and crewed vehicles [kind, x, z, riders] by side; mines and trenches as the engineers lay them.
const T = Math.PI / 2;
const rng = (s) => () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const scatter = (seed, n, x0, x1, z0, z1, types, keep = () => true) => {
  const r = rng(seed), out = [];
  for (let i = 0; i < n * 6 && out.length < n; i++) {
    const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0), t = types[Math.floor(r() * types.length)];
    if (!keep(x, z) || out.some((o) => Math.hypot(o[1] - x, o[2] - z) < 6)) continue;
    out.push([t, x, z, r() * 6.28]);
  }
  return out;
};
const blocks = () => {
  const out = [], r = rng(11), kinds = ['house', 'shop', 'apartment', 'office', 'house'];
  for (let i = -2; i <= 2; i++) for (let k = -2; k <= 2; k++) {
    if (!i && !k) continue;                       // (the square with the flag)
    out.push([kinds[Math.floor(r() * 5)], 90 + i * 34 + (r() - 0.5) * 5, k * 32 + (r() - 0.5) * 5, Math.floor(r() * 4) * T]);
  }
  return out;
};
const FLAGS = [{ name: 'WEST', x: -330, z: 0, owner: 0 }, { name: 'TARGET', x: 90, z: 0, owner: 1 }, { name: 'EAST', x: 430, z: 0, owner: 1 }];
export const ARENAS = {
  urban: {
    title: 'Urban block', flags: FLAGS, buildings: blocks(),
    props: [...scatter(3, 40, -260, 10, -170, 170, ['rock', 'log', 'barrier']), ...scatter(4, 26, 20, 170, -80, 80, ['barrier', 'crate', 'carwreck'], (x, z) => Math.hypot(x - 90, z) > 14 && (Math.abs(((x - 90 + 17) % 34 + 34) % 34) < 6 || Math.abs(((z + 16) % 32 + 32) % 32) < 6))],
    squads: [[[-300, -90], [-300, -40], [-300, 10], [-300, 60], [-320, 110], [-340, -120], [-350, 30], [-350, -20]], [[70, -30], [70, 35], [105, 0], [130, -40], [135, 45]]],
    vehicles: [[['HOWITZER', -560, 60], ['IFV', -330, -10]], [['HOWITZER', 560, -60]]],
  },
  lane: {
    title: 'Open lane', flags: FLAGS, buildings: [['farmhouse', 100, 30, 0], ['barn', 60, -45, T]],
    props: scatter(7, 46, -280, 160, -180, 180, ['rock', 'rock', 'log', 'haybale'], (x, z) => Math.hypot(x - 90, z) > 10),
    squads: [[[-300, -80], [-300, -30], [-300, 20], [-300, 70], [-330, 110], [-340, -120], [-350, 0]], [[75, -20], [80, 25], [115, 0], [120, -50]]],
    vehicles: [[['MBT', -340, 40], ['HOWITZER', -560, 40], ['LT', -320, -60]], [['HOWITZER', 560, 40], ['LT', 170, 40]]],
  },
  choke: {
    // two long blocks of warehouses leave a gap 34 m wide at x = -40, mined, with a wire of hedgehog-like barriers behind it
    title: 'Mined choke', flags: FLAGS,
    buildings: [-1, 1].flatMap((s) => [0, 1, 2, 3, 4, 5, 6].map((k) => ['warehouse', -40, s * (17 + 13 + k * 26.5), T, { w: 26, d: 16 }])),
    props: [...scatter(9, 24, -260, -90, -150, 150, ['rock', 'log']), ...scatter(10, 20, 0, 150, -90, 90, ['barrier', 'rock', 'crate'], (x, z) => Math.hypot(x - 90, z) > 10)],
    mines: { team: 1, x0: -52, x1: -24, z0: -15, z1: 15, n: 26, known: true },
    squads: [[[-300, -80], [-300, -30], [-300, 20], [-300, 70], [-330, 110], [-340, -120], [-350, 0]], [[60, -20], [60, 25], [100, 0], [40, 0]]],
    vehicles: [[['HOWITZER', -560, 40], ['IFV', -330, 0]], [['HOWITZER', 560, 40]]],
  },
  corridor: {
    title: 'Tank corridor', flags: FLAGS, road: { z: 0, w: 5, x0: -560, x1: 560 },
    buildings: [['garage', 120, 40, 0], ['shed', 60, -35, 0]],
    props: [...scatter(12, 120, -260, 60, 28, 70, ['rock']), ...scatter(13, 120, -260, 60, -70, -28, ['rock']), ...scatter(14, 14, 60, 160, -60, 60, ['barrier', 'rock'], (x, z) => Math.hypot(x - 90, z) > 10 && Math.abs(z) > 6)],
    squads: [[[-352, -14], [-372, 14], [-392, -14], [-300, 60], [-300, -60], [-420, 14]], [[70, -30], [75, 30], [120, 12], [130, -20]]],
    vehicles: [[['MBT', -340, 0, 1], ['MBT', -360, 0, 1], ['MBT', -380, 0, 1], ['HOWITZER', -560, 40]], [['MBT', 150, 8], ['LT', 160, -20], ['HOWITZER', 560, 40]]],
  },
  ridge: {
    // a ridge 9 m high across the way, trenches along it and a second line behind
    title: 'Ridge defence', flags: [{ name: 'WEST', x: -330, z: 0, owner: 0 }, { name: 'RIDGE', x: 100, z: 0, owner: 1 }, { name: 'EAST', x: 430, z: 0, owner: 1 }],
    hill: { x: 100, w: 75, h: 9, half: 330 }, buildings: [['house', 190, 40, 0], ['house', 200, -50, T]],
    props: scatter(16, 60, -280, 60, -200, 200, ['rock', 'log', 'bush']),
    trenches: [{ team: 1, x: 62, z: -45 }, { team: 1, x: 62, z: 45 }, { team: 1, x: 170, z: 0 }],
    squads: [[[-300, -90], [-300, -40], [-300, 10], [-300, 60], [-320, 110], [-340, -140], [-350, 30], [-350, -20]], [[66, -45], [66, 45], [100, 0], [170, -12], [172, 25]]],
    vehicles: [[['HOWITZER', -560, 60], ['MBT', -330, -10]], [['HOWITZER', 560, -60]]],
  },
};
export const HALF = { x: 620, z: 430, blend: 110 };
