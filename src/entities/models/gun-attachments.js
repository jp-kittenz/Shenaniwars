import { M, block, plate, turned, rod, pipe, slots, ribs, frame, cut, round, cross, knob, put } from './gun-kit.js';
import { ATTACHMENTS } from '../../weapons/attachments-data.js';

/**
 * What goes in a gun's sockets (attachments-data.js): sights, muzzle devices, foregrips, bipods, lights. Each is built
 * for the gun it goes on, `G`, by gunWith (weapon-models.js):
 *   sockets {optic, muzzle, under, side}, y (bore height), h0, h1 (handguard), front [z, y the front sight stands on],
 *   rear (z of the rear sight, when not at the socket), railed (a rail at the optic socket), c, f (finishes).
 * Every sight and scope is open from end to end round the line of sight: the eye looks through it, not at it.
 */

const B = M.black;

/** The clamp under an optic, from the rail top `y` up to `top`; on a gun without a rail, the bracket that carries it. */
function mount(L, G, w, z0, z1, top) {
  if (!L) return [];
  const [x, y] = G.sockets.optic, P = [block(L, w, top - y + 0.003, z0, z1, x, (top + y - 0.001) / 2, B, 0.002)];
  if (!G.railed) {
    // side rail bracket: up the left of the receiver and over the cover
    P.push(plate(L, [[z0 - 0.004, G.y - 0.012], [z1 + 0.012, G.y - 0.012], [z1 + 0.004, y + 0.002], [z0 + 0.004, y + 0.002]], 0.006, B, 0.0015, 0.028));
    if (L) P.push(block(L, 0.036, 0.006, z0, z1, 0.013, y - 0.001, B, 0.0015));
  }
  if (L > 1) P.push(cross(2, 0.0055, 0.012, x - w / 2 - 0.004, y - 0.001, (z0 + z1) / 2, M.steel), block(2, w + 0.004, 0.005, z0 + 0.004, z1 - 0.004, x, y - 0.004, B, 0.001));
  return P;
}

/** A tube sight: open pipe, its clamp, adjusters. */
function tubeDot(L, G, ro, ri, z0, z1, h) {
  const [x, y, z] = G.sockets.optic, s = y + h, P = mount(L, G, 0.024, z + z0 + 0.006, z + z1 - 0.006, s - ro * 0.86);
  P.push(pipe(L, ro, ri, z + z0, z + z1, x, s, B, L > 1 ? 16 : 6, M.rubber));
  if (L > 1) {
    P.push(knob(2, 0.0062, 0.0075, x, s + ro - 0.001, z + 0.002, B), cross(2, 0.0062, 0.009, x - ro - 0.003, s, z + 0.002, B), cross(2, 0.0075, 0.007, x + ro + 0.002, s - 0.002, z - 0.003, M.steel));
    P.push(pipe(2, ro + 0.0012, ro - 0.001, z + z1 - 0.007, z + z1 - 0.002, x, s, M.steel, 16), pipe(2, ro + 0.0012, ro - 0.001, z + z0 + 0.002, z + z0 + 0.006, x, s, M.steel, 16));
  }
  return P;
}

/** Outline of a hollow tube along z: `out` [z, r] front to back, `inn` the bore. */
const hollow = (out, inn) => out.concat(inn.slice().reverse().map(([z, r]) => [z, r, M.hole]));

/** A telescopic sight on its rings: `o` the outside [z, r] from eyepiece to objective, `i` the bore, `w` the ring's place. */
function scope(L, G, h, o, i, ringsAt, turret, tube) {
  const [x, y, z] = G.sockets.optic, s = y + h, at = (l) => l.map(([a, r]) => [z + a, r]), P = [];
  const far = [o[0], o[o.length - 1]];
  if (L > 1) P.push(turned(hollow(at(o), at(i)), 18, x, s, B, true));
  else {
    // (near by: the tube and its bells, dark a little way in at both ends)
    const big = Math.max(...o.map((p) => p[1])), a = far[0][0], b = far[1][0], w = Math.max(...o.filter((p) => p[0] < 0).map((p) => p[1]));
    P.push(turned(at([[a + 0.006, 0], [a, w], [a + 0.05, tube], [b - 0.06, tube], [b, big], [b - 0.006, 0]]).map((p, k) => (k === 0 || k === 4 ? [p[0], p[1], M.hole] : p)), L ? 6 : 4, x, s, B));
  }
  for (const r of ringsAt) {
    P.push(...mount(L, G, 0.022, z + r - 0.011, z + r + 0.011, s - tube * 0.8));
    if (L > 1) P.push(pipe(2, tube + 0.0035, tube - 0.001, z + r - 0.009, z + r + 0.009, x, s, B, 16), block(2, 0.012, 0.005, z + r - 0.007, z + r + 0.007, x + tube + 0.004, s, B, 0.001), block(2, 0.012, 0.005, z + r - 0.007, z + r + 0.007, x - tube - 0.004, s, B, 0.001));
  }
  if (L) {
    P.push(knob(L, 0.0095, turret, x, s + tube - 0.002, z + 0.004, B, 12));
    if (L > 1) {
      P.push(knob(2, 0.0105, turret * 0.4, x, s + tube + turret * 0.45, z + 0.004, M.steel, 12), cross(2, 0.0095, turret, x - tube - turret / 2 + 0.002, s, z + 0.004, B, 12), cross(2, 0.011, turret * 0.8, x + tube + turret * 0.4 - 0.002, s, z + 0.004, B, 12));
      P.push(frame(2, cut(tube * 2 + 0.005, tube * 2 + 0.005, 0.009), round(tube - 0.001), z - 0.012, z + 0.02, x, s, B));
    }
  }
  return P;
}

/** The front post between its ears: from `y0` up to the line of sight `s`. */
function post(L, x, y0, s, z, ears = 0.017, col = M.steel) {
  const P = [block(L, 0.0034, s - y0 - 0.0006, z - 0.002, z + 0.002, x, (s - 0.0006 + y0) / 2, col, 0.0004)];
  if (ears && L > 1) for (const k of [-1, 1]) P.push(put(block(2, 0.0024, 0.024, -0.005, 0.005, 0, 0, B, 0.0008), x + k * ears / 2, s - 0.004, z, 0, 0, -k * 0.18));
  return P;
}

const OPTICS = {
  iron_flip(L, G, s) {
    if (!L) return [];
    const x = 0, y = G.sockets.optic[1], [fz, fy] = G.front, rz = G.rear;
    const P = [frame(L, cut(0.0185, 0.0185, 0.0052), round(0.0062), rz - 0.002, rz + 0.002, x, s, B)];
    P.push(block(L, 0.0125, s - y - 0.006, rz - 0.0035, rz + 0.0035, x, (y - 0.002 + s - 0.008) / 2, B, 0.0015));
    P.push(block(L, 0.024, 0.009, rz - 0.013, rz + 0.013, x, y + 0.0035, B, 0.002), block(L, 0.02, 0.011, fz - 0.012, fz + 0.012, x, fy + 0.004, B, 0.002));
    P.push(...post(L, x, fy + 0.006, s, fz));
    if (L > 1) P.push(block(2, 0.0165, 0.012, fz - 0.004, fz + 0.004, x, s - 0.021, B, 0.001), cross(2, 0.005, 0.007, x - 0.013, s - 0.014, rz, M.steel));
    return P;
  },
  iron_ak(L, G, s) {
    if (!L) return [];
    const [fz, fy] = G.front, rz = G.rear, y = G.sockets.optic[1];
    // the leaf in its block, its notch between two shoulders
    const P = [plate(L, [[rz - 0.05, y - 0.012], [rz + 0.022, y - 0.012], [rz + 0.022, y + 0.006], [rz + 0.006, y + 0.01], [rz - 0.05, y - 0.004]], 0.024, G.c, 0.002)];
    P.push(put(block(L, 0.012, 0.003, -0.06, 0, 0, 0, M.steel, 0.0008), 0, s - 0.0085, rz, -0.09));
    for (const k of [-1, 1]) P.push(block(L, 0.0062, 0.0105, rz - 0.002, rz + 0.0025, k * 0.0068, s - 0.0045, M.steel, 0.0008));
    if (L > 1) P.push(block(2, 0.0076, 0.004, rz - 0.002, rz + 0.0025, 0, s - 0.0078, M.steel, 0.0006), block(2, 0.02, 0.006, rz - 0.036, rz - 0.026, 0, s - 0.0115, B, 0.001));
    P.push(plate(L, [[fz - 0.014, G.y], [fz + 0.014, G.y], [fz + 0.007, fy + 0.004], [fz - 0.007, fy + 0.004]], 0.013, M.steel, 0.002), ...post(L, 0, fy, s, fz, 0.018));
    return P;
  },
  iron_drum(L, G, s) {
    if (!L) return [];
    const y = G.sockets.optic[1], [fz, fy] = G.front, rz = G.rear;
    const P = [frame(L, cut(0.02, 0.02, 0.0062), round(0.0064), rz - 0.006, rz + 0.004, 0, s, B), block(L, 0.016, s - y - 0.007, rz - 0.009, rz + 0.007, 0, (s - 0.011 + y - 0.004) / 2, B, 0.002)];
    P.push(block(L, 0.01, s - fy - 0.01, fz - 0.005, fz + 0.005, 0, (s - 0.014 + fy - 0.002) / 2, B, 0.002), ...post(L, 0, s - 0.016, s, fz, 0));
    if (L > 1) P.push(pipe(2, 0.0125, 0.0105, fz - 0.004, fz + 0.004, 0, s - 0.0005, B, 14));
    return P;
  },
  iron_ghost(L, G, s) {
    if (!L) return [];
    const y = G.sockets.optic[1], [fz, fy] = G.front, rz = G.rear;
    const P = [frame(L, cut(0.019, 0.019, 0.0055), round(0.0066), rz - 0.0016, rz + 0.0016, 0, s, M.steel), block(L, 0.018, s - y - 0.006, rz - 0.012, rz + 0.008, 0, (s - 0.0095 + y - 0.003) / 2, B, 0.002)];
    P.push(plate(L, [[fz - 0.018, fy - 0.002], [fz + 0.01, fy - 0.002], [fz + 0.003, s - 0.0006], [fz - 0.002, s - 0.0006]], 0.0042, M.steel, 0.0008));
    if (L > 1) { P.push(block(2, 0.0034, 0.0034, fz - 0.0045, fz - 0.0005, 0, s - 0.0026, M.red, 0.0006)); for (const k of [-1, 1]) P.push(block(2, 0.003, s - y + 0.004, rz - 0.01, rz + 0.006, k * 0.0125, (s + 0.004 + y) / 2, B, 0.001)); }
    return P;
  },
  iron_pistol(L, G, s) {
    if (!L) return [];
    const y = G.sockets.optic[1], [fz, fy] = G.front, rz = G.rear, P = [];
    for (const k of [-1, 1]) P.push(block(L, 0.0072, s - y + 0.0016, rz - 0.004, rz + 0.004, k * 0.0068, (s + y - 0.0016) / 2, M.black, 0.0008));
    P.push(block(L, 0.0036, s - fy + 0.0014, fz - 0.004, fz + 0.004, 0, (s - 0.0006 + fy - 0.002) / 2, M.black, 0.0006));
    if (L > 1) { P.push(block(2, 0.0066, 0.0042, rz - 0.0035, rz + 0.0035, 0, y + 0.001, M.black, 0.0004), block(2, 0.0022, 0.0022, fz - 0.0043, fz - 0.003, 0, s - 0.0026, M.white, 0.0004)); for (const k of [-1, 1]) P.push(block(2, 0.0022, 0.0022, rz - 0.0044, rz - 0.003, k * 0.0068, s - 0.003, M.white, 0.0004)); }
    return P;
  },
  iron_tube(L, G, s) {
    const [x, y] = G.sockets.optic, [fz, fy] = G.front, rz = G.rear;
    const P = [block(L, 0.028, s - y - 0.004, rz - 0.012, rz + 0.02, x, (s - 0.02 + y - 0.006) / 2, B, 0.002)];
    if (!L) return P;
    P.push(frame(L, cut(0.022, 0.024, 0.004), round(0.0055), rz - 0.002, rz + 0.002, x, s, B), block(L, 0.014, s - fy - 0.012, fz - 0.006, fz + 0.012, x, (s - 0.014 + fy - 0.004) / 2, B, 0.002), ...post(L, x, s - 0.016, s, fz, 0.018));
    return P;
  },
  rds_micro: (L, G) => tubeDot(L, G, 0.0158, 0.0132, -0.02, 0.024, ATTACHMENTS.optic.rds_micro.ads[1]),
  rds_comp(L, G, s) {
    const P = tubeDot(L, G, 0.0192, 0.0158, -0.036, 0.042, ATTACHMENTS.optic.rds_comp.ads[1]), [x, , z] = G.sockets.optic;
    if (L > 1) P.push(rod(2, 0.0058, 0.0058, z - 0.03, z + 0.016, x - 0.0165, s - 0.0165, B, 10), rod(2, 0.0064, 0.0064, z - 0.036, z - 0.029, x - 0.0165, s - 0.0165, M.steel, 10));
    return P;
  },
  holo(L, G, s) {
    const [x, y, z] = G.sockets.optic, P = mount(L, G, 0.03, z - 0.042, z + 0.042, y + 0.012);
    // the hood round the window, set forward on the body
    const o = cut(0.043, 0.036, 0.008, 0, 0.001), q = cut(0.032, 0.026, 0.004);
    if (L) P.push(frame(L, o, q, z - 0.012, z + 0.036, x, s, B));
    else P.push(block(0, 0.042, 0.034, z - 0.02, z + 0.036, x, s, B));
    if (L) P.push(block(L, 0.038, s - y - 0.02, z - 0.046, z + 0.044, x, (s - 0.014 + y + 0.006) / 2, B, 0.004));
    if (L > 1) {
      for (const k of [-1, 1]) P.push(plate(2, [[z - 0.012, s - 0.017], [z + 0.038, s - 0.017], [z + 0.034, s + 0.02], [z - 0.004, s + 0.02]], 0.0024, M.steel, 0.0008, x + k * 0.0228));
      P.push(cross(2, 0.0038, 0.046, x, s - 0.022, z - 0.03, M.steel), block(2, 0.008, 0.004, z - 0.0475, z - 0.045, x + 0.009, s - 0.021, M.rubber, 0.0008), block(2, 0.008, 0.004, z - 0.0475, z - 0.045, x - 0.009, s - 0.021, M.rubber, 0.0008));
    }
    return P;
  },
  reflex(L, G, s) {
    const [x, y, z] = G.sockets.optic, P = [block(L, 0.027, 0.0095, z - 0.026, z + 0.022, x, y + 0.0042, B, 0.002)];
    if (!L) return [block(0, 0.028, s - y + 0.01, z - 0.02, z + 0.02, x, (s + y + 0.008) / 2, B)];
    P.push(frame(L, cut(0.0295, 0.0255, 0.0062, 0, -0.0005), cut(0.0245, 0.0205, 0.0046), z + 0.012, z + 0.0185, x, s, B));
    if (L > 1) P.push(plate(2, [[z - 0.012, y + 0.008], [z + 0.013, y + 0.008], [z + 0.013, s + 0.004]], 0.0022, B, 0.0006, x + 0.0136), plate(2, [[z - 0.012, y + 0.008], [z + 0.013, y + 0.008], [z + 0.013, s + 0.004]], 0.0022, B, 0.0006, x - 0.0136), block(2, 0.007, 0.003, z - 0.022, z - 0.014, x, y + 0.0095, M.steel, 0.0006));
    return P;
  },
  acog(L, G) {
    const [x, y, z] = G.sockets.optic, h = ATTACHMENTS.optic.acog.ads[1], s = y + h, P = mount(L, G, 0.022, z - 0.03, z + 0.03, s - 0.016);
    const o = [[-0.075, 0.0165], [-0.056, 0.0175], [-0.05, 0.0145], [-0.012, 0.0145], [0.012, 0.0185], [0.028, 0.0215], [0.066, 0.0225]], i = [[-0.075, 0.0118], [-0.04, 0.0105], [0.02, 0.0125], [0.066, 0.0185]];
    if (L > 1) P.push(turned(hollow(o.map((p) => [z + p[0], p[1]]), i.map((p) => [z + p[0], p[1]])), 16, x, s, B, true));
    else P.push(turned([[z - 0.069, 0, M.hole], [z - 0.075, 0.0165], [z - 0.01, 0.015], [z + 0.066, 0.0225, M.hole], [z + 0.058, 0]], L ? 6 : 4, x, s, B));
    if (L > 1) {
      P.push(block(2, 0.0125, 0.0055, z - 0.045, z + 0.04, x, s + 0.0185, B, 0.0015), block(2, 0.004, 0.0024, z - 0.04, z + 0.022, x, s + 0.0218, M.red, 0.0006));
      P.push(knob(2, 0.0075, 0.009, x, s + 0.019, z - 0.022, B), cross(2, 0.0075, 0.01, x - 0.0185, s, z - 0.022, B), pipe(2, 0.0178, 0.0118, z - 0.079, z - 0.074, x, s, M.rubber, 16));
    }
    return P;
  },
  lpvo(L, G) {
    const P = scope(L, G, 0.044, [[-0.135, 0.0205], [-0.13, 0.0218], [-0.085, 0.0218], [-0.07, 0.0155], [0.1, 0.0155], [0.108, 0.0168], [0.138, 0.0168]], [[-0.135, 0.0165], [-0.07, 0.012], [0.09, 0.012], [0.138, 0.0138]], [-0.045, 0.05], 0.013, 0.0155);
    const [x, y, z] = G.sockets.optic, s = y + 0.044;
    // the ring that turns its power, with the throw lever
    if (L > 1) P.push(pipe(2, 0.0226, 0.02, z - 0.098, z - 0.086, x, s, M.steel, 18), put(block(2, 0.005, 0.016, -0.004, 0.004, 0, 0, B, 0.001), x + 0.02, s + 0.02, z - 0.092, 0, 0, -0.78));
    return P;
  },
  scope: (L, G) => scope(L, G, 0.047, [[-0.155, 0.0205], [-0.15, 0.0222], [-0.105, 0.0222], [-0.085, 0.0155], [0.07, 0.0155], [0.105, 0.0262], [0.15, 0.0272], [0.185, 0.0272]], [[-0.155, 0.0172], [-0.085, 0.012], [0.07, 0.012], [0.112, 0.0225], [0.185, 0.0242]], [-0.055, 0.045], 0.018, 0.0155),
  scope_big(L, G) {
    const P = scope(L, G, 0.056, [[-0.185, 0.0225], [-0.18, 0.0245], [-0.125, 0.0245], [-0.105, 0.0175], [0.075, 0.0175], [0.115, 0.032], [0.165, 0.0335], [0.24, 0.0335]], [[-0.185, 0.019], [-0.105, 0.0135], [0.075, 0.0135], [0.122, 0.0275], [0.24, 0.03]], [-0.065, 0.05], 0.023, 0.0175);
    const [x, y, z] = G.sockets.optic, s = y + 0.056;
    if (L > 1) P.push(pipe(2, 0.0345, 0.032, z + 0.168, z + 0.173, x, s, M.steel, 18), pipe(2, 0.0252, 0.022, z - 0.142, z - 0.128, x, s, M.rubber, 18));
    return P;
  },
  pso(L, G) {
    const [x, y, z] = G.sockets.optic, s = y + 0.05, P = scope(L, G, 0.05, [[-0.165, 0.0215], [-0.118, 0.0185], [-0.085, 0.0185], [-0.075, 0.0155], [0.055, 0.0155], [0.068, 0.0178], [0.175, 0.0178]], [[-0.165, 0.0175], [-0.115, 0.0125], [0.06, 0.012], [0.175, 0.0152]], [], 0.014, 0.0155);
    // its foot on the rail at the receiver's side
    P.push(plate(L, [[z - 0.05, G.y - 0.014], [z + 0.04, G.y - 0.014], [z + 0.022, s - 0.006], [z - 0.022, s - 0.006]], 0.008, B, 0.002, 0.0265));
    if (L) P.push(block(L, 0.034, 0.014, z - 0.022, z + 0.022, 0.0125, s - 0.0135, B, 0.003));
    if (L > 1) P.push(turned([[z - 0.198, 0.0235], [z - 0.165, 0.022], [z - 0.165, 0.0185, M.rubber], [z - 0.198, 0.02, M.rubber]], 16, x, s, M.rubber, true), cross(2, 0.007, 0.014, 0.036, G.y + 0.004, z - 0.02, M.steel), rod(2, 0.0055, 0.0055, z - 0.02, z + 0.03, x + 0.014, s + 0.0135, B));
    return P;
  },
  pgo(L, G, s) {
    const [x, y, z] = G.sockets.optic, P = [];
    P.push(L ? frame(L, cut(0.042, 0.05, 0.008, 0, -0.004), round(0.0125), z - 0.04, z + 0.05, x, s, B) : block(0, 0.042, 0.05, z - 0.04, z + 0.05, x, s, B));
    P.push(plate(L, [[z - 0.03, y - 0.03], [z + 0.04, y - 0.03], [z + 0.03, s - 0.01], [z - 0.02, s - 0.01]], 0.008, B, 0.002, x + 0.024));
    if (L > 1) P.push(pipe(2, 0.018, 0.0128, z - 0.07, z - 0.039, x, s, M.rubber, 14), knob(2, 0.008, 0.01, x, s + 0.02, z + 0.01, B), pipe(2, 0.0165, 0.0128, z + 0.049, z + 0.062, x, s, B, 14));
    return P;
  },
  clu(L, G, s) {
    const [x, , z] = G.sockets.optic, c = 0x3b3f2e, P = [];
    // the launch unit: day sight (open through the box), thermal lens beside it, handles
    P.push(L ? frame(L, cut(0.12, 0.13, 0.016, 0, -0.028), round(0.015), z - 0.06, z + 0.12, x, s, c, M.hole, 0.003) : block(0, 0.12, 0.13, z - 0.06, z + 0.12, x, s - 0.028, c));
    if (!L) return P;
    P.push(pipe(L, 0.024, 0.0152, z - 0.1, z - 0.056, x, s, M.rubber, 14));
    if (L > 1) P.push(pipe(2, 0.036, 0.03, z + 0.119, z + 0.15, x, s - 0.052, B, 16), turned([[z + 0.128, 0], [z + 0.128, 0.0305], [z + 0.12, 0.0305], [z + 0.12, 0]], 12, x, s - 0.052, 0x3a2f4a), pipe(2, 0.021, 0.016, z + 0.119, z + 0.135, x, s, B, 14), block(2, 0.05, 0.02, z - 0.064, z - 0.058, x - 0.02, s - 0.07, M.steel, 0.002), ...ribs(2, 0.123, 0.004, z - 0.03, z + 0.09, x, s + 0.0365, 6, c));
    return P;
  },
};

const MUZZLES = {
  none(L, G) { return L > 1 && !G.pistol ? [pipe(2, 0.0105, 0.0045, G.sockets.muzzle[2] - 0.004, G.sockets.muzzle[2] + 0.012, 0, G.y, M.steel, 10)] : []; },
  flash_a2: (L, G) => flash(L, G, 0.0112, 0.045, 5),
  flash_prong(L, G) {
    if (L < 2) return flash(L, G, 0.0115, 0.055, 0);
    const z = G.sockets.muzzle[2], P = [pipe(2, 0.0118, 0.005, z - 0.004, z + 0.02, 0, G.y, M.steel, 12)];
    for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2 + 0.52; P.push(put(block(2, 0.0096, 0.0044, 0, 0.04, 0, 0, M.steel, 0.0012), Math.cos(a) * 0.0092, G.y + Math.sin(a) * 0.0092, z + 0.015, 0, 0, a - Math.PI / 2)); }
    return P;
  },
  flash_long: (L, G) => flash(L, G, 0.0108, 0.07, 5, 0.05),
  brake_ak(L, G) {
    const z = G.sockets.muzzle[2], y = G.y;
    if (L < 2) return flash(L, G, 0.0135, 0.075, 0);
    const P = [pipe(2, 0.0128, 0.005, z - 0.004, z + 0.03, 0, y, M.steel, 12), pipe(2, 0.0145, 0.0062, z + 0.028, z + 0.075, 0, y, M.steel, 12)];
    for (const k of [-1, 1]) P.push(...slots(2, k * 0.0141, k, y, 0.011, z + 0.034, z + 0.066, 2, M.steel));
    return P;
  },
  slant(L, G) {
    const z = G.sockets.muzzle[2];
    return L > 1 ? [pipe(2, 0.0122, 0.0055, z - 0.002, z + 0.018, 0, G.y, M.steel, 12), put(plate(2, [[0, -0.012], [0.014, -0.012], [0.002, 0.004], [0, 0.004]], 0.016, M.steel, 0.002), 0, G.y - 0.0005, z + 0.017)] : flash(L, G, 0.0122, 0.03, 0);
  },
  brake(L, G) {
    const z = G.sockets.muzzle[2], y = G.y;
    if (L < 2) return flash(L, G, 0.016, 0.06, 0);
    return [frame(2, cut(0.034, 0.026, 0.006), round(0.0055), z, z + 0.06, 0, y, M.steel), ...slots(2, 0.0172, 1, y, 0.015, z + 0.006, z + 0.056, 3, M.steel), ...slots(2, -0.0172, -1, y, 0.015, z + 0.006, z + 0.056, 3, M.steel), pipe(2, 0.0145, 0.006, z - 0.014, z + 0.002, 0, y, M.steel, 12)];
  },
  brake_big(L, G) {
    // the arrowhead: two chambers swept back
    const z = G.sockets.muzzle[2], y = G.y, P = [];
    if (L < 2) return L ? [block(1, 0.082, 0.036, z + 0.02, z + 0.1, 0, y, M.steel)] : [];
    P.push(frame(2, cut(0.036, 0.036, 0.008), round(0.0085), z - 0.004, z + 0.1, 0, y, M.steel));
    for (const k of [-1, 1]) for (const a of [0.012, 0.056]) P.push(put(plate(2, [[0, 0], [0.04, 0.014], [0.034, 0.03], [-0.014, 0.03]], 0.034, M.steel, 0.003), 0, y, z + a, 0, 0, -k * Math.PI / 2));
    return P;
  },
  sup(L, G) {
    const z = G.sockets.muzzle[2], y = G.y, r = G.pistol ? 0.0155 : 0.0195, l = ATTACHMENTS.muzzle.sup.len;
    if (L < 2) return [pipe(L, r, 0.006, z, z + l, 0, y, B)];
    return [turned([[z - 0.004, 0.0055], [z - 0.004, r * 0.7], [z + 0.008, r], [z + 0.03, r], [z + 0.032, r * 0.94], [z + l - 0.014, r * 0.94], [z + l - 0.012, r], [z + l - 0.002, r], [z + l, r * 0.88], [z + l, 0.0062, M.hole], [z + l - 0.04, 0.0055, M.hole]], 16, 0, y, B, true), ...ribs(2, 0.008, 0.003, z + 0.04, z + l - 0.022, 0, y + r * 0.92, 5, M.steel, 0.4)];
  },
};

/** A slotted pipe on the muzzle, `n` slots round it from `s0` on. */
function flash(L, G, r, len, n, slot = 0.028) {
  if (!L) return [];
  const z = G.sockets.muzzle[2], P = [pipe(L, r, 0.0052, z - 0.003, z + len, 0, G.y, M.steel, 12)];
  if (L > 1) for (let i = 0; i < n; i++) { const a = Math.PI / 2 + (i - (n - 1) / 2) * 0.95; P.push(put(block(2, 0.0032, 0.0012, z + len - slot - 0.006, z + len - 0.006, 0, 0, M.hole, 0.0004), Math.cos(a) * r, G.y + Math.sin(a) * r, 0, 0, 0, a - Math.PI / 2)); }
  return P;
}

const UNDER = {
  vfg(L, G) {
    if (!L) return [];
    const [x, y, z] = G.sockets.under, P = [put(plate(L, [[-0.017, 0.004], [0.017, 0.004], [0.014, -0.03], [0.015, -0.078], [-0.013, -0.078], [-0.013, -0.03]], 0.027, B, 0.006), x, y, z)];
    if (L > 1) P.push(block(2, 0.028, 0.009, z - 0.021, z + 0.021, x, y + 0.0015, B, 0.002), ...[-1, 1].map((k) => put(ribs(2, 0.003, 0.019, -0.074, -0.03, 0, 0, 6, B, 0.45)[0], x + k * 0.0126, y, z, -Math.PI / 2, 0, 0)).filter(Boolean), knob(2, 0.0115, 0.004, x, y - 0.081, z + 0.001, M.rubber));
    return P;
  },
  afg(L, G) {
    if (!L) return [];
    const [x, y, z] = G.sockets.under, P = [put(plate(L, [[-0.034, 0.003], [0.05, 0.003], [0.046, -0.006], [0.0, -0.03], [-0.026, -0.036], [-0.034, -0.028]], 0.026, B, 0.005), x, y, z)];
    if (L > 1) P.push(put(ribs(2, 0.02, 0.0024, -0.024, 0.024, 0, 0, 6, M.rubber, 0.45)[0], x, y - 0.0195, z + 0.024, -0.49));
    return P;
  },
  bipod(L, G) {
    if (!L) return [];
    // folded forward along the barrel
    const y = G.sockets.under[1], z = G.h1 - 0.045, l = 0.17, P = [];
    for (const k of [-1, 1]) {
      P.push(put(rod(L, 0.0062, 0.005, 0, l, 0, 0, B, L > 1 ? 8 : 4), k * 0.017, y - 0.012, z + 0.012, -0.05));
      if (L > 1) P.push(put(rod(2, 0.0078, 0.0085, l - 0.012, l + 0.012, 0, 0, M.rubber, 8), k * 0.017, y - 0.012, z + 0.012, -0.05), put(rod(2, 0.0078, 0.0078, 0.066, 0.078, 0, 0, M.steel, 8), k * 0.017, y - 0.012, z + 0.012, -0.05), cross(2, 0.0085, 0.009, k * 0.017, y - 0.012, z + 0.01, M.steel));
    }
    if (L > 1) P.push(block(2, 0.03, 0.014, z - 0.012, z + 0.024, 0, y - 0.005, B, 0.003));
    return P;
  },
};

const SIDES = {
  laser(L, G) {
    if (!L) return [];
    const [x, y, z] = G.sockets.side, s = Math.sign(x), P = [block(L, 0.021, 0.03, z - 0.04, z + 0.035, x + s * 0.0095, y, G.unit ?? B, 0.003)];
    if (L > 1) P.push(pipe(2, 0.0068, 0.0045, z + 0.034, z + 0.041, x + s * 0.0095, y + 0.007, M.steel, 10), pipe(2, 0.0068, 0.0045, z + 0.034, z + 0.041, x + s * 0.0095, y - 0.007, M.steel, 10), turned([[z + 0.0385, 0], [z + 0.0385, 0.0046], [z + 0.03, 0.0046], [z + 0.03, 0]], 8, x + s * 0.0095, y + 0.007, M.red), cross(2, 0.005, 0.005, x + s * 0.0215, y + 0.006, z - 0.02, M.steel), block(2, 0.004, 0.012, z - 0.012, z + 0.018, x + s * 0.0196, y - 0.004, M.rubber, 0.001));
    return P;
  },
  light(L, G) {
    if (!L) return [];
    const [x, y, z] = G.sockets.side, X = x + Math.sign(x) * 0.015, P = [];
    if (L < 2) return [rod(1, 0.0115, 0.014, z - 0.05, z + 0.05, X, y, B)];
    P.push(turned([[z - 0.055, 0], [z - 0.055, 0.009], [z - 0.05, 0.0105], [z + 0.02, 0.0105], [z + 0.03, 0.0145], [z + 0.052, 0.0145], [z + 0.052, 0.0118, M.white], [z + 0.036, 0.004, M.white], [z + 0.036, 0]], 14, X, y, B), block(2, 0.012, 0.016, z - 0.014, z + 0.012, x + Math.sign(x) * 0.003, y, M.steel, 0.002), ...ribs(2, 0.0225, 0.0225, z - 0.045, z - 0.02, X, y, 3, B, 0.4));
    return P;
  },
};

/** The parts of attachment `id` in socket `slot` of the gun `G`, at detail L (gun-kit.js). */
export function attachmentParts(slot, id, L, G) {
  if (slot === 'optic') { const f = OPTICS[id]; return f ? f(L, G, G.sockets.optic[1] + ATTACHMENTS.optic[id].ads[1]) : []; }
  const f = (slot === 'muzzle' ? MUZZLES : slot === 'under' ? UNDER : SIDES)[id];
  return f && G.sockets[slot] ? f(L, G) : [];
}
