import { M, block, plate, turned, rod, pipe, rail, slots, ribs, frame, cut, round, cross, knob, put } from './gun-kit.js';

/**
 * Procedural infantry weapon models from the arsenal's model parameters (arsenal-data.js `m`). Metres; origin at the
 * pistol grip, +Z toward the muzzle, +Y up, +X to the shooter's left (weapon-models.js conventions). Every model
 * carries the anchors the rig and the first-person body need: the hands' grip and support points (and the support
 * hand's alternative holds: `holds`, for the grip system), the magazine well and grab point, charging handle, sling
 * swivels and the third-person / first-person carry offsets.
 *
 * What is built here is the bare weapon: receiver, barrel to its thread, handguard, grip, stock, controls. Sights,
 * muzzle devices, foregrips, bipods and lights go in its `sockets` (gun-attachments.js, attachments-data.js), and
 * where the eye and the muzzle are follows from them (gunWith in weapon-models.js).
 *
 * build(lod): -1 the gun in hand, 0 on a soldier near by, 1 and up far off. Each family is described once; the shapes
 * (gun-kit.js) leave out their bevels and the small parts are skipped from 0 on.
 */

const PI = Math.PI;

/** How each gun departs from its family: handguard, stock, rail and shape. */
const LOOK = {
  sm4e1: { hg: 'ris' }, sm16e4: { hg: 'ris', cover: 1 }, mk416: { hg: 'mlok' }, sm110a1: { hg: 'mlok' }, sm110dmr: { hg: 'mlok' },
  sm38sdmr: { hg: 'mlok' }, smk12spr: { hg: 'tube' }, pamsm7a1: { hg: 'ris', st: 'strut' },
  carbanh: { st: 'boot' }, carbansmk20: { st: 'precision' }, pamsmk45: { st: 'strut' },
  pamsp9: { sm: 'box', st: 'strut' }, pamsm5k: { sm: 'mp5' }, pamacm9k: { sm: 'mpx', st: 'strut' }, strmkxp: { sm: 'mpx' }, sra2m: { sm: 'box' },
  lestravtp2000: { sm: 'box', st: 'strut' }, kapasp91: { sm: 'stamped', st: 'strut' }, kapas919k: { sm: 'stamped', st: 'strut' },
  ak12: { rail: 1, hg: 'mlok' }, tk15: { rail: 1, hg: 'mlok' }, ak47: { hg: 'wood', rib: 1 }, tk103: { hg: 'poly', rib: 1 }, tk74m: { hg: 'poly', rib: 1 },
  tchv: { rail: 1, hg: 'mlok' }, stvm: { hg: 'svd', st: 'precision' }, svd: { hg: 'svd', st: 'svd' }, vss: { st: 'thumbhole' }, vasjks94: { rail: 1, hg: 'poly' },
  kapas22m: { rail: 1, hg: 'poly' }, kapasp2020: { rail: 1, hg: 'mlok' }, saiga12: { hg: 'poly' }, vasver12: { rail: 1, hg: 'mlok' }, kapasp19: { hg: 'poly', rib: 1 },
  tfm5000: { st: 'precision' }, carb1014: { auto: 1 },
};

/** Barrel to the thread at z1, stepped at the gas block. */
function barrel(L, z0, z1, y, r, block1 = 0) {
  if (z1 <= z0 + 0.004) return [];
  if (L < 2) return [rod(L, r, r, z0, z1, 0, y, M.steel)];
  const P = [turned([[z0, 0], [z0, r * 1.12], [z0 + (z1 - z0) * 0.45, r * 1.1], [z0 + (z1 - z0) * 0.5, r], [z1 - 0.012, r], [z1 - 0.011, r * 0.82], [z1, r * 0.8], [z1, 0]], 12, 0, y, M.steel)];
  if (block1) P.push(block(2, r * 2 + 0.008, r * 2 + 0.012, block1 - 0.011, block1 + 0.011, 0, y + 0.004, M.steel, 0.003), cross(2, 0.002, r * 2 + 0.011, 0, y - r * 0.6, block1 - 0.004, M.bare, 6));
  return P;
}

/** Pistol grip leaning back, its web under the receiver at y. */
function pistolGrip(L, col, w = 0.029, style = 'ar') {
  const o = style === 'ak' ? [[0.012, 0.004], [0.004, -0.03], [-0.012, -0.072], [-0.022, -0.1], [-0.052, -0.094], [-0.05, -0.06], [-0.036, -0.02], [-0.036, 0.004]]
    : [[0.014, 0.002], [0.007, -0.026], [0.0065, -0.042], [-0.002, -0.05], [-0.012, -0.096], [-0.022, -0.106], [-0.056, -0.096], [-0.056, -0.082], [-0.042, -0.036], [-0.046, -0.008], [-0.04, 0.002]];
  if (L < 2) return [plate(L, style === 'ak' ? [o[0], o[3], o[4], o[7]] : [o[0], o[5], o[6], o[10]], w, col)];
  const P = [plate(2, o, w, col, 0.0065)];
  // chequered panels
  for (const k of [-1, 1]) P.push(put(ribs(2, 0.0022, 0.021, -0.028, 0.028, 0, 0, 9, col, 0.5)[0], k * w / 2, -0.057, -0.026, PI / 2 + 0.28));
  return P;
}

/** Trigger guard from z0 to z1 hanging from y0 down to y1, and the trigger. */
function trigger(L, z0, z1, y0, y1, col) {
  if (L < 2) return L ? [block(1, 0.01, 0.004, z0, z1, 0, y1, col)] : [];
  return [block(2, 0.011, 0.0036, z0, z1, 0, y1, col, 0.001), block(2, 0.011, y0 - y1, z1 - 0.0036, z1, 0, (y0 + y1) / 2, col, 0.001),
    plate(2, [[z0 + 0.019, y0 + 0.004], [z0 + 0.027, y0 + 0.004], [z0 + 0.0235, y0 - 0.008], [z0 + 0.0265, y0 - 0.019], [z0 + 0.0225, y0 - 0.0185], [z0 + 0.0185, y0 - 0.008]], 0.006, M.steel, 0.0012)];
}

/** The ejection port on the right (x < 0): the hole, the bolt in it, its cover and the deflector behind. */
function port(L, x, y, z0, z1, h, cover = 1) {
  if (L < 2) return [];
  const P = [block(2, 0.0012, h, z0, z1, x - 0.0002, y, M.hole, 0.0002), block(2, 0.0016, h * 0.62, z0 + 0.004, z1 - 0.009, x - 0.0003, y + h * 0.06, M.bare, 0.0005)];
  if (cover) P.push(block(2, 0.0026, 0.0045, z0 - 0.002, z1 + 0.002, x - 0.0008, y - h / 2 - 0.0024, M.steel, 0.0008), cross(2, 0.0018, 0.003, x - 0.001, y - h / 2 - 0.001, z0 - 0.004, M.steel, 6));
  return P;
}

/** Pins and levers on a receiver's sides: [z, y, radius]. */
const pins = (L, w, list, col = M.steel) => (L > 1 ? list.map(([z, y, r]) => cross(2, r, w + 0.0024, 0, y, z, col, 8)) : []);

/** Stocks: parts behind z0 (going to −z) at bore height y, for the part's place of the butt see BUTT. */
const BUTT = { col: 0.31, fix: 0.34, wood: 0.34, fold: 0.27, skel: 0.32, thumb: 0.23, none: 0.02, bull: 0 };
function stock(st, look, z0, y, c, f, L) {
  const P = [], b = z0 - (BUTT[st] ?? 0), pad = (h, yc, t = 0.014, w = 0.041) => { if (L) P.push(block(L, w, h, b, b + t, 0, yc, M.rubber, 0.004, 0.002)); };
  const style = look || { col: 'm4', fix: 'a2', wood: 'wood', fold: 'solid', skel: 'thumbhole', thumb: 'top', none: 'cap' }[st];
  switch (style) {
    case 'm4':
      if (L) P.push(rod(L, 0.0142, 0.0142, b + 0.02, z0, 0, y, M.black, L > 1 ? 12 : 4));
      P.push(plate(L, [[b + 0.012, y + 0.018], [L ? b + 0.17 : z0, y + 0.018], [L ? b + 0.186 : z0, y + 0.008], [L ? b + 0.184 : z0, y - 0.02], [b + 0.12, y - 0.03], [b + 0.055, y - 0.055], [b + 0.03, y - 0.1], [b + 0.012, y - 0.102]], 0.037, f, 0.006));
      pad(0.128, y - 0.042);
      if (L > 1) {
        for (const k of [-1, 1]) P.push(rod(2, 0.0088, 0.0088, b + 0.018, b + 0.165, k * 0.0145, y - 0.008, f, 10), ...slots(2, k * 0.0186, k, y - 0.043, 0.012, b + 0.022, b + 0.055, 1, f));
        P.push(plate(2, [[b + 0.085, y - 0.04], [b + 0.15, y - 0.026], [b + 0.148, y - 0.032], [b + 0.09, y - 0.05]], 0.012, M.black, 0.0015), ...ribs(2, 0.006, 0.0034, z0 - 0.12, z0 - 0.02, 0, y - 0.0145, 5, M.steel, 0.5), pipe(2, 0.0185, 0.013, z0 - 0.009, z0 - 0.001, 0, y, M.steel, 14));
      }
      break;
    case 'a2':
      P.push(plate(L, [[z0, y + 0.02], [b + 0.012, y + 0.026], [b + 0.008, y - 0.1], [b + 0.04, y - 0.1], [z0 - 0.07, y - 0.028], [z0, y - 0.022]], 0.04, f, 0.007));
      pad(0.13, y - 0.036);
      if (L > 1) P.push(...ribs(2, 0.0412, 0.004, b + 0.05, z0 - 0.09, 0, y - 0.006, 1, c, 0.96), block(2, 0.012, 0.004, b + 0.05, b + 0.08, 0, y - 0.092, M.steel, 0.001));
      break;
    case 'wood':
      P.push(plate(L, [[z0, y + 0.024], [b + 0.01, y - 0.006], [b + 0.004, y - 0.124], [b + 0.03, y - 0.122], [z0 - 0.075, y - 0.05], [z0, y - 0.03]], 0.038, f, 0.008));
      if (L) P.push(plate(L, [[b + 0.01, y - 0.004], [b + 0.006, y - 0.004], [b, y - 0.126], [b + 0.006, y - 0.126]], 0.04, M.steel, 0.001));
      if (L > 1) P.push(block(2, 0.012, 0.006, z0 - 0.02, z0 + 0.012, 0, y + 0.021, M.steel, 0.001), pipe(2, 0.008, 0.0062, b + 0.06, b + 0.064, 0, y - 0.115, M.steel, 10));
      break;
    case 'solid':
      // the side-folding polymer stock: a block with a long groove, hinged on the left
      P.push(plate(L, [[z0, y + 0.022], [b + 0.012, y + 0.008], [b + 0.008, y - 0.098], [b + 0.035, y - 0.098], [z0 - 0.06, y - 0.036], [z0, y - 0.026]], 0.036, f, 0.007));
      pad(0.112, y - 0.045, 0.013, 0.037);
      if (L > 1) { P.push(cross(2, 0.007, 0.012, 0.018, y, z0 - 0.004, M.steel)); for (const k of [-1, 1]) P.push(...slots(2, k * 0.0181, k, y - 0.018, 0.011, b + 0.05, z0 - 0.04, 1, f, 0.96)); }
      break;
    case 'strut':
      for (const v of [0.012, -0.028]) P.push(block(L, 0.01, 0.0095, b + 0.012, z0 + 0.004, 0.006, y + v, M.steel, 0.0025));
      P.push(plate(L, [[b + 0.03, y + 0.028], [b + 0.01, y + 0.026], [b + 0.006, y - 0.078], [b + 0.022, y - 0.08], [b + 0.036, y - 0.04]], 0.034, f, 0.006));
      if (L > 1) P.push(block(2, 0.036, 0.1, b, b + 0.012, 0, y - 0.026, M.rubber, 0.004, 0.002), block(2, 0.03, 0.056, z0 - 0.008, z0 + 0.004, 0, y - 0.006, M.black, 0.004), cross(2, 0.005, 0.016, 0.006, y - 0.008, z0 - 0.012, M.steel));
      break;
    case 'boot':
      P.push(plate(L, [[z0, y + 0.034], [b + 0.03, y + 0.034], [b + 0.01, y + 0.024], [b + 0.008, y - 0.088], [b + 0.03, y - 0.092], [b + 0.07, y - 0.05], [z0 - 0.02, y - 0.03], [z0, y - 0.02]], 0.036, f, 0.006));
      pad(0.116, y - 0.032, 0.014, 0.038);
      if (L > 1) P.push(plate(2, [[b + 0.05, y + 0.032], [z0 - 0.05, y + 0.032], [z0 - 0.055, y + 0.048], [b + 0.06, y + 0.048]], 0.026, f, 0.006), ...[-1, 1].flatMap((k) => slots(2, k * 0.0181, k, y - 0.006, 0.014, b + 0.06, z0 - 0.05, 2, f)), cross(2, 0.006, 0.012, 0.018, y - 0.01, z0 - 0.004, M.steel));
      break;
    case 'svd':
      // the thumbhole: comb, wrist and toe round the opening
      P.push(plate(L, [[z0, y + 0.02], [b + 0.006, y + 0.006], [b + 0.006, y - 0.02], [z0 - 0.03, y - 0.008], [z0, y - 0.012]], 0.034, f, 0.006));
      P.push(plate(L, [[b + 0.045, y - 0.012], [b + 0.004, y - 0.016], [b + 0.002, y - 0.112], [b + 0.03, y - 0.11], [b + 0.055, y - 0.075]], 0.034, f, 0.006));
      if (L) P.push(plate(L, [[b + 0.05, y - 0.06], [b + 0.04, y - 0.092], [z0 + 0.02, y - 0.134], [z0 + 0.022, y - 0.112]], 0.03, f, 0.006));
      if (L > 1) P.push(block(2, 0.034, 0.122, b, b + 0.01, 0, y - 0.052, M.rubber, 0.004, 0.002), plate(2, [[b + 0.05, y + 0.012], [z0 - 0.06, y + 0.018], [z0 - 0.07, y + 0.034], [b + 0.06, y + 0.03]], 0.026, M.black, 0.006));
      break;
    case 'thumbhole':
      P.push(plate(L, [[z0, y + 0.018], [b + 0.01, y + 0.006], [b + 0.01, y - 0.022], [z0 - 0.02, y - 0.014], [z0, y - 0.02]], 0.036, f, 0.007));
      P.push(plate(L, [[b + 0.06, y - 0.014], [b + 0.01, y - 0.018], [b + 0.006, y - 0.112], [z0 + 0.02, y - 0.134], [z0 + 0.022, y - 0.112], [b + 0.08, y - 0.075]], 0.034, f, 0.007));
      if (L) P.push(block(L, 0.036, 0.126, b, b + 0.012, 0, y - 0.052, M.rubber, 0.004, 0.002));
      break;
    case 'precision':
      // the chassis stock: comb and butt that wind out on their rods
      P.push(plate(L, [[z0, y + 0.012], [b + 0.075, y + 0.008], [b + 0.05, y - 0.012], [b + 0.05, y - 0.07], [b + 0.09, y - 0.07], [b + 0.11, y - 0.03], [z0, y - 0.026]], 0.03, f, 0.005));
      if (L) P.push(block(L, 0.034, 0.02, b + 0.06, z0 - 0.045, 0, y + 0.03, f, 0.007));
      P.push(block(L, 0.034, 0.125, b, b + 0.03, 0, y - 0.034, f, 0.005, 0.003));
      if (L > 1) { P.push(block(2, 0.036, 0.128, b - 0.002, b + 0.01, 0, y - 0.034, M.rubber, 0.004, 0.002), rod(2, 0.005, 0.005, b + 0.026, b + 0.056, 0, y - 0.004, M.steel, 8), rod(2, 0.005, 0.005, b + 0.026, b + 0.056, 0, y - 0.052, M.steel, 8), knob(2, 0.0045, 0.022, 0, y + 0.004, b + 0.1, M.steel, 8), knob(2, 0.0045, 0.022, 0, y + 0.004, z0 - 0.07, M.steel, 8), cross(2, 0.008, 0.012, -0.019, y - 0.004, b + 0.09, M.steel), ...slots(2, 0.0151, 1, y - 0.01, 0.014, b + 0.12, z0 - 0.02, 2, f), ...slots(2, -0.0151, -1, y - 0.01, 0.014, b + 0.12, z0 - 0.02, 2, f)); }
      break;
    case 'top':
      // folds up over the receiver: a strap and its butt
      P.push(block(L, 0.022, 0.008, b + 0.008, z0 + 0.004, 0, y + 0.024, M.steel, 0.002), plate(L, [[b + 0.014, y + 0.03], [b, y + 0.028], [b + 0.004, y - 0.05], [b + 0.016, y - 0.05]], 0.034, M.steel, 0.003));
      if (L > 1) P.push(cross(2, 0.005, 0.03, 0, y + 0.022, z0 + 0.002, M.steel), ...slots(2, 0.0172, 1, y - 0.012, 0.007, b + 0.002, b + 0.014, 1, M.steel));
      break;
    default:
      if (L) P.push(block(L, 0.036, 0.05, z0 - 0.014, z0 + 0.002, 0, y, c, 0.006, 0.003));
      if (L > 1) P.push(pipe(2, 0.009, 0.0068, z0 - 0.018, z0 - 0.0135, 0, y - 0.016, M.steel, 10));
  }
  return P.filter(Boolean);
}

/** Vented fore-end of modern rifles: a slim shell with slots along its sides and floor. */
function mlok(L, z0, z1, y, w, h, c) {
  const P = [block(L, w, h, z0, z1, 0, y, c, 0.012, 0.002)];
  if (L > 1) {
    const n = Math.max(1, Math.round((z1 - z0) / 0.042));
    for (const k of [-1, 1]) { P.push(...slots(2, k * w / 2, k, y, 0.0085, z0 + 0.006, z1 - 0.006, n, c)); }
    P.push(...slots(2, 0, 1, 0, 0.0085, z0 + 0.006, z1 - 0.006, n, c).map((g) => put(g, 0, y - h / 2, 0, 0, 0, -PI / 2)));
    // (the diagonal faces carry round lightening holes)
    for (const k of [-1, 1]) for (let i = 0; i < n; i++) P.push(put(block(2, 0.0075, 0.0008, -0.011, 0.011, 0, 0, M.hole, 0.0002), k * (w / 2 - 0.006), y - h / 2 + 0.006, z0 + (i + 0.5) / n * (z1 - z0), 0, 0, k * PI / 4));
    P.push(block(2, w * 0.8, h * 0.8, z1 - 0.004, z1 + 0.0006, 0, y, M.hole, 0.008));
  }
  return P;
}

/** Quad rail: core, rails all round, with rubber covers when `cover`. */
function quadRail(L, z0, z1, y, top, c, cover) {
  if (L < 2) return [block(L, 0.052, top - 0.005 - (y - 0.032), z0, z1, 0, (top - 0.005 + y - 0.032) / 2, c)];
  const P = [block(2, 0.04, top - 0.006 - (y - 0.026), z0, z1, 0, (top - 0.006 + y - 0.026) / 2, c, 0.01)];
  for (const k of [-1, 1]) for (const g of rail(2, z0 + 0.003, z1 - 0.002, 0, 0.0262, c)) P.push(put(g, 0, y, 0, 0, 0, k * PI / 2));
  for (const g of rail(2, z0 + 0.003, z1 - 0.002, 0, 0.032, c)) P.push(put(g, 0, y, 0, 0, 0, PI));
  for (const k of [-1, 1]) for (const g of slots(2, k * 0.0132, k, 0, 0.006, z0 + 0.01, z1 - 0.01, Math.round((z1 - z0) / 0.03), c)) P.push(put(g, k * 0.0035, y + 0.0205, 0, 0, 0, k * PI / 4));
  if (cover) for (const k of [-1, 1]) P.push(block(2, 0.007, 0.026, z0 + 0.02, z1 - 0.04, k * 0.0295, y, M.poly, 0.0025), ...ribs(2, 0.0086, 0.022, z0 + 0.026, z1 - 0.046, k * 0.0295, y, 14, M.poly, 0.55));
  P.push(pipe(2, 0.0245, 0.016, z0 - 0.006, z0 + 0.002, 0, y, M.steel, 16), block(2, 0.03, 0.03, z1 - 0.004, z1 + 0.0004, 0, y, M.hole, 0.008));
  return P;
}

// -------------------------------------------------------------------------------------------------- magazines

/** Curved or straight box magazine hanging from (0, 0, 0) (the well), `h` long, bending forward by `bend`. */
function boxMag(L, w, h, d, bend, col, { rib = 0, window = false, base = 0.0025, floor = col } = {}) {
  const n = L > 1 ? (bend > 0.1 ? 6 : 2) : L && bend > 0.3 ? 2 : 1, front = [], back = [], mid = [];
  for (let i = 0, y = 0, z = 0; i <= n; i++) {
    const a = bend * i / n, ca = Math.cos(a), sa = Math.sin(a);
    front.push([z + ca * d / 2, y + sa * d / 2]); back.push([z - ca * d / 2, y - sa * d / 2]); mid.push([z, y, a]);
    const m = bend * (i + 0.5) / n; y -= Math.cos(m) * h / n; z += Math.sin(m) * h / n;
  }
  const P = [plate(L, front.concat(back.reverse()), w, col, 0.0035)];
  if (L < 2) return P;
  const e = mid[n];
  P.push(put(block(2, w + base * 2, 0.0095, -d / 2 - 0.003, d / 2 + 0.004, 0, 0, floor, 0.0025, 0.0015), 0, e[1] - 0.002, e[0], -e[2]));
  const at = (t) => { const i = Math.min(n - 1, Math.floor(t * n)), k = t * n - i; return [mid[i][0] + (mid[i + 1][0] - mid[i][0]) * k, mid[i][1] + (mid[i + 1][1] - mid[i][1]) * k, mid[i][2] + (mid[i + 1][2] - mid[i][2]) * k]; };
  for (let r = 0; r < rib; r++) { const [z, y, a] = at(0.3 + 0.6 * r / Math.max(1, rib - 1)); P.push(put(block(2, w + 0.0026, 0.0052, -d * 0.4, d * 0.4, 0, 0, col, 0.0012), 0, y, z, -a)); }
  if (window) for (let i = 0; i < 5; i++) { const [z, y, a] = at(0.36 + i * 0.12); P.push(put(block(2, w + 0.0012, 0.0125, -0.004, 0.008, 0, 0, 0x3c4038, 0.0004), 0, y, z, -a), put(block(2, w + 0.0022, 0.005, -0.002, 0.007, 0, 0, M.brass, 0.0006), 0, y, z, -a)); }
  else if (!rib) for (const k of [-1, 1]) { const [z, y, a] = at(0.55); P.push(put(block(2, 0.0016, h * 0.62, -0.0045, 0.0045, 0, 0, col, 0.0006), k * w / 2, y, z + d * 0.18, -a)); }
  // the top round, seen when it is out of the well
  P.push(put(rod(2, 0.0046, 0.0046, -d * 0.4, d * 0.2, 0, 0, M.brass, 8), 0.002, 0.002, 0), put(rod(2, 0.0042, 0.001, d * 0.2, d * 0.44, 0, 0, 0x8a4a2a, 8), 0.002, 0.002, 0));
  return P;
}

/** The magazine geometry (well-local) and the point the hand grabs. `window`: the clear-sided one. */
function magazine(mg, L, color, window = false) {
  switch (mg) {
    case 'stanag': return { g: () => boxMag(L, 0.0245, 0.18, 0.062, 0.24, window ? M.poly : 0x4a4d50, { rib: window ? 0 : 3, window }), grab: [0, -0.1, 0.015] };
    case 'ak': return { g: () => boxMag(L, 0.028, 0.22, 0.062, 0.72, color, { rib: 5 }), grab: [0, -0.11, 0.03] };
    case 'ak545': return { g: () => boxMag(L, 0.027, 0.205, 0.06, 0.52, color, { rib: window ? 0 : 2, window }), grab: [0, -0.1, 0.025] };
    case 'box20': return { g: () => boxMag(L, 0.0285, 0.15, 0.07, 0.1, color, { rib: 3, window }), grab: [0, -0.08, 0.01] };
    case 'box10': return { g: () => boxMag(L, 0.0285, 0.11, 0.07, 0.08, color, { rib: 2 }), grab: [0, -0.06, 0.005] };
    case 'box5': return { g: () => boxMag(L, 0.0285, 0.075, 0.07, 0, color, { rib: 1 }), grab: [0, -0.04, 0] };
    case 'smg': return { g: () => boxMag(L, 0.0245, 0.2, 0.038, 0.3, color, { rib: 0 }), grab: [0, -0.1, 0.02] };
    case 'smgc': return { g: () => boxMag(L, 0.0235, 0.2, 0.034, 0.05, color, { window: true }), grab: [0, -0.1, 0.005] };
    case 'pistol': return { g: () => boxMag(L, 0.0215, 0.112, 0.03, 0, color, { base: 0.003 }), grab: [0, -0.1, 0] };
    case 'p90': return { g: () => (L > 1 ? [block(2, 0.046, 0.024, -0.165, 0.165, 0, 0.012, 0x4a4438, 0.006, 0.003), ...ribs(2, 0.0475, 0.008, -0.15, 0.15, 0, 0.012, 16, M.brass, 0.55), block(2, 0.049, 0.026, 0.12, 0.166, 0, 0.0122, M.poly, 0.006, 0.002)] : [block(L, 0.046, 0.024, -0.165, 0.165, 0, 0.012, 0x4a4438)]), grab: [0, 0.02, 0] };
    case 'helical': return { g: () => (L > 1 ? [turned([[0, 0], [0, 0.028], [0.006, 0.032], [0.292, 0.032], [0.3, 0.026], [0.3, 0]], 16, 0, -0.032, color), ...[0.03, 0.15, 0.27].map((z) => pipe(2, 0.0332, 0.03, z - 0.006, z + 0.006, 0, -0.032, color, 16)), block(2, 0.02, 0.008, 0.02, 0.28, 0, -0.0655, color, 0.002)] : [rod(L, 0.032, 0.032, 0, 0.3, 0, -0.032, color)]), grab: [0, -0.04, 0.15] };
    case 'tube': return { g: () => (L > 1 ? [rod(2, 0.0105, 0.0105, 0, 0.06, 0, 0, 0x8a2020, 12), rod(2, 0.0112, 0.0112, -0.012, 0.004, 0, 0, M.brass, 12), rod(2, 0.0122, 0.0122, -0.0135, -0.011, 0, 0, M.brass, 12)] : [rod(L, 0.011, 0.011, -0.012, 0.06, 0, 0, 0x8a2020)]), grab: [0, 0, 0.03] };
    default: return { g: () => boxMag(L, 0.0285, 0.18, 0.06, 0.2, color, { rib: 2 }), grab: [0, -0.1, 0.02] };
  }
}

// -------------------------------------------------------------------------------------------------- long guns

/**
 * The families. `S`: L detail, y bore height, r0..r1 receiver, h0..h1 handguard, magZ, end (the thread), top (rail or
 * cover top), c, f finishes, m the parameters, look the gun's own shape. Each returns the bare weapon's parts.
 */
const FAMILY = {
  ar({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look }) {
    const big = m.mg === 'box20', w = big ? 0.041 : 0.037, d = big ? 0.04 : 0.036, P = [];
    P.push(plate(L, [[r0, y - 0.012], [r0, top - 0.013], [r0 + 0.008, top - 0.006], [r1, top - 0.006], [r1, y - 0.016], [magZ + d + 0.01, y - 0.016]], w, c, 0.006));
    P.push(plate(L, [[r0, y - 0.011], [magZ + d + 0.008, y - 0.011], [magZ + d + 0.004, y - 0.066], [magZ - d - 0.004, y - 0.074], [magZ - d - 0.006, y - 0.045], [r0 + 0.03, y - 0.044], [r0, y - 0.03]], w - 0.003, c, 0.004));
    P.push(...rail(L, r0 + 0.004, h1, 0, top, c));
    P.push(...(look.hg === 'ris' ? quadRail(L, h0, h1, y, top, c === M.black || !look.cover ? c : f, look.cover) : look.hg === 'tube'
      ? (L > 1 ? [turned([[h0, 0], [h0, 0.024], [h0 + 0.004, 0.026], [h1 - 0.003, 0.026], [h1, 0.024], [h1, 0.017, M.hole], [h1 - 0.02, 0]], 18, 0, y, c), ...ribs(2, 0.0535, 0.006, h0 + 0.03, h1 - 0.03, 0, y, 9, M.hole, 0.62), block(2, 0.02, 0.028, h0, h1, 0, top - 0.018, c, 0.004)] : [block(L, 0.05, 0.062, h0, h1, 0, y + 0.004, c)])
      : mlok(L, h0, h1, y + 0.004, 0.0445, 0.064, f === M.black ? c : f)));
    P.push(...barrel(L, h1 - 0.012, end, y, big ? 0.0102 : 0.0092, end - h1 > 0.05 ? h1 + 0.018 : 0));
    P.push(...pistolGrip(L, M.poly), ...trigger(L, -0.002, magZ - d - 0.004, y - 0.044, y - 0.068, c));
    P.push(...stock(m.st, look.st, r0, y, c, f, L));
    if (L > 1) {
      const X = w / 2;
      P.push(...port(2, -X, y + 0.012, magZ - 0.028, magZ + 0.036, 0.019));
      // deflector, forward assist, charging handle, controls
      P.push(plate(2, [[magZ - 0.048, y + 0.004], [magZ - 0.032, y + 0.002], [magZ - 0.032, y + 0.024], [magZ - 0.04, y + 0.022]], 0.011, c, 0.003, -X - 0.002), put(rod(2, 0.0068, 0.0068, 0, 0.022, 0, 0, M.steel, 10), -X - 0.004, y + 0.013, r0 + 0.026, 0.1, -0.5));
      P.push(block(2, 0.017, 0.0065, r0 - 0.014, r0 + 0.01, 0, top - 0.0165, M.black, 0.002), block(2, 0.05, 0.0075, r0 - 0.018, r0 - 0.008, 0, top - 0.0165, M.black, 0.0025), block(2, 0.01, 0.0085, r0 - 0.02, r0 + 0.004, 0.022, top - 0.0165, M.steel, 0.002));
      P.push(...pins(2, w - 0.003, [[r0 + 0.012, y - 0.019, 0.0042], [magZ + d - 0.002, y - 0.019, 0.0042], [0.012, y - 0.026, 0.0024], [0.036, y - 0.026, 0.0024]]));
      P.push(put(block(2, 0.0036, 0.006, -0.012, 0.004, 0, 0, M.steel, 0.001), X - 0.0004, y - 0.022, -0.016, 0.3), cross(2, 0.0055, 0.004, X - 0.0005, y - 0.022, -0.012, M.steel), block(2, 0.003, 0.02, magZ - 0.046, magZ - 0.038, X - 0.001, y - 0.024, M.steel, 0.001), cross(2, 0.0048, 0.005, -X + 0.001, y - 0.032, magZ - d - 0.004, M.steel));
      P.push(...slots(2, X - 0.0014, 1, y - 0.049, 0.02, magZ - 0.026, magZ + 0.026, 1, c, 0.94), ...slots(2, -X + 0.0014, -1, y - 0.049, 0.02, magZ - 0.026, magZ + 0.026, 1, c, 0.94));
      P.push(frame(2, cut(w + 0.001, d * 2 + 0.012, 0.004), cut(0.03, d * 2 - 0.002, 0.003), 0, 0.006, 0, 0, c)); put(P[P.length - 1], 0, y - 0.076, magZ, PI / 2 + 0.04);
      if (m.st === 'col' && end - h1 > 0.05) P.push(rod(2, 0.003, 0.003, h1 - 0.02, h1 + 0.012, 0, y + 0.018, M.steel, 6));
    }
    return P;
  },

  scar({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look }) {
    const P = [];
    // one tall extruded upper from butt to handguard, a polymer lower under it
    P.push(plate(L, [[r0, y - 0.01], [r0, top - 0.012], [r0 + 0.008, top - 0.006], [h1 - 0.012, top - 0.006], [h1, top - 0.018], [h1, y - 0.014], [h0 + 0.01, y - 0.02]], 0.0465, c, 0.007));
    P.push(plate(L, [[r0, y - 0.009], [magZ + 0.05, y - 0.009], [magZ + 0.046, y - 0.064], [magZ - 0.044, y - 0.07], [magZ - 0.046, y - 0.045], [r0 + 0.03, y - 0.044], [r0, y - 0.03]], 0.037, f, 0.005));
    P.push(...rail(L, r0 + 0.004, h1, 0, top, c));
    if (L) P.push(block(L, 0.03, 0.012, h0 + 0.012, h1 - 0.004, 0, y - 0.024, c, 0.003));
    P.push(...barrel(L, h1 - 0.012, end, y, 0.01, h1 + 0.022));
    P.push(...pistolGrip(L, M.poly), ...trigger(L, -0.002, magZ - 0.046, y - 0.044, y - 0.068, f));
    P.push(...stock(m.st, look.st, r0, y, c, look.st === 'boot' ? c : f, L));
    if (L > 1) {
      P.push(...port(2, -0.0232, y + 0.016, magZ - 0.03, magZ + 0.045, 0.02, 0));
      for (const k of [-1, 1]) { P.push(...rail(2, h0 + 0.02, h1 - 0.008, 0, 0.0268, c).map((g) => put(g, 0, y, 0, 0, 0, k * PI / 2)), ...slots(2, k * 0.0232, k, y + 0.026, 0.0055, r0 + 0.02, h0 + 0.01, 1, c, 0.97)); }
      P.push(...rail(2, h0 + 0.02, h1 - 0.008, 0, 0.032, c).map((g) => put(g, 0, y, 0, 0, 0, PI)));
      P.push(...slots(2, 0.0232, 1, y + 0.026, 0.0055, h0 - 0.06, h1 - 0.03, 1, c, 0.97), cross(2, 0.0058, 0.026, 0.035, y + 0.026, h0 + 0.02, M.black));
      P.push(...pins(2, 0.037, [[r0 + 0.012, y - 0.018, 0.0045], [magZ + 0.042, y - 0.018, 0.0045], [0.02, y - 0.026, 0.0024]]), cross(2, 0.006, 0.042, 0, y - 0.022, -0.014, M.steel), ...slots(2, 0.0186, 1, y - 0.047, 0.026, magZ - 0.036, magZ + 0.036, 2, f), ...slots(2, -0.0186, -1, y - 0.047, 0.026, magZ - 0.036, magZ + 0.036, 2, f));
      for (let i = 0; i < 4; i++) P.push(...pins(2, 0.0465, [[r0 + 0.03 + i * 0.09, y + 0.001, 0.0026]]));
    }
    return P;
  },

  '50cal'({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m }) {
    const P = [];
    P.push(plate(L, [[r0, y - 0.03], [r0, top - 0.014], [r0 + 0.012, top - 0.006], [r1, top - 0.006], [r1, y - 0.03], [magZ + 0.05, y - 0.048], [magZ - 0.06, y - 0.05]], 0.056, c, 0.006));
    P.push(plate(L, [[r1 - 0.004, y - 0.03], [r1 - 0.004, top - 0.008], [h1 - 0.02, top - 0.012], [h1, y + 0.02], [h1, y - 0.018], [h1 - 0.02, y - 0.03]], 0.058, c, 0.007));
    P.push(...rail(L, r0 + 0.06, r1 + 0.06, 0, top, c));
    P.push(...pistolGrip(L, f), ...trigger(L, -0.002, 0.06, y - 0.046, y - 0.072, c));
    if (L > 1) {
      // fluted barrel in its recoil springs' housing
      P.push(turned([[h1 - 0.02, 0], [h1 - 0.02, 0.02], [h1 + 0.05, 0.019], [h1 + 0.06, 0.0162], [end - 0.02, 0.0145], [end, 0.0145], [end, 0]], 12, 0, y, M.steel));
      for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2; P.push(put(block(2, 0.004, 0.0012, h1 + 0.075, end - 0.06, 0, 0, M.hole, 0.0004), Math.cos(a) * 0.0153, y + Math.sin(a) * 0.0153, 0, 0, 0, a - PI / 2)); }
      for (const k of [-1, 1]) {
        for (let i = 0; i < 4; i++) P.push(put(turned([[0, 0.0075], [0, 0.009], [0.0014, 0.009], [0.0014, 0.0075], [0.0008, 0, M.hole]], 10, 0, 0, c), k * 0.0288, y + 0.014, r1 + 0.05 + i * 0.055, 0, k * PI / 2));
        P.push(...slots(2, k * 0.0281, k, y - 0.022, 0.012, r0 + 0.05, magZ - 0.07, 2, c));
      }
      P.push(...port(2, -0.0281, y + 0.016, magZ - 0.045, magZ + 0.06, 0.03, 0), cross(2, 0.006, 0.03, -0.042, y + 0.012, magZ - 0.052, M.steel), ...pins(2, 0.056, [[r0 + 0.02, y - 0.014, 0.005], [r1 - 0.025, y - 0.014, 0.005], [0.012, y - 0.03, 0.003]]));
      P.push(frame(2, cut(0.052, 0.09, 0.006), cut(0.034, 0.074, 0.004), 0, 0.014, 0, 0, c)); put(P[P.length - 1], 0, y - 0.062, magZ, PI / 2);
      // carrying handle, folded at the side of the balance
      P.push(block(2, 0.008, 0.012, r1 - 0.02, r1 + 0.09, 0.034, y + 0.026, M.black, 0.003), block(2, 0.012, 0.016, r1 - 0.026, r1 - 0.012, 0.031, y + 0.026, M.steel, 0.002));
    } else P.push(rod(L, 0.017, 0.015, h1 - 0.02, end, 0, y, M.steel));
    P.push(plate(L, [[r0 + 0.01, y + 0.03], [r0 - 0.27, y + 0.03], [r0 - 0.29, y + 0.02], [r0 - 0.29, y - 0.004], [r0 + 0.01, y - 0.03]], 0.046, c, 0.007), plate(L, [[r0 - 0.24, y + 0.004], [r0 - 0.33, y + 0.03], [r0 - 0.33, y - 0.096], [r0 - 0.3, y - 0.096], [r0 - 0.27, y - 0.03]], 0.036, M.black, 0.006));
    if (L > 1) P.push(block(2, 0.042, 0.136, r0 - 0.342, r0 - 0.322, 0, y - 0.032, M.rubber, 0.006, 0.004), block(2, 0.036, 0.016, r0 - 0.22, r0 - 0.06, 0, y + 0.036, M.black, 0.006));
    return P;
  },

  ak({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look, cat }) {
    const P = [], vss = m.sup === 2, short = r1 < 0.215, gz = vss ? 0 : Math.min(h1 + 0.034, end - 0.03), railed = look.rail, shot = cat === 'shotgun';
    // pressed receiver, its rounded cover over it
    const ct = railed ? top - 0.008 : top - 0.004;
    const rt = L ? y + 0.026 : ct;
    P.push(plate(L, [[r0, y - 0.03], [r0, rt], [r1, rt], [r1, y - 0.034], [magZ + 0.042, y - 0.04], [magZ - 0.042, y - 0.04], [magZ - 0.05, y - 0.034], [r0 + 0.02, y - 0.034]], 0.034, c, 0.0025));
    if (L) P.push(block(L, 0.0365, ct - y - 0.012, r0 + 0.004, r1 - 0.05, 0, (ct + y + 0.012) / 2, c, 0.011, 0.002));
    if (railed) P.push(...rail(L, r0 + 0.012, m.hg > 0 ? h1 : r1 - 0.03, 0, top, c));
    else if (L > 1) P.push(...ribs(2, 0.033, 0.0022, r0 + 0.02, r1 - 0.07, 0, ct + 0.0002, look.rib ? 6 : 2, c, 0.3));
    if (L) P.push(block(L, 0.034, 0.034, r1 - 0.052, r1 + 0.004, 0, y + 0.017, c, 0.004));
    // fore-end
    if (m.hg > 0) {
      if (look.hg === 'mlok') P.push(...mlok(L, h0, h1, y + 0.006, 0.043, top - 0.006 - y + 0.026, f));
      else if (look.hg === 'svd') {
        P.push(plate(L, [[h0, y - 0.03], [h0, y + 0.036], [h1 - 0.03, y + 0.03], [h1, y + 0.022], [h1, y - 0.016], [h0 + 0.05, y - 0.028]], 0.04, f, 0.009));
        if (L > 1) for (const k of [-1, 1]) P.push(...slots(2, k * 0.0201, k, y + 0.012, 0.0095, h0 + 0.03, h1 - 0.03, 5, f, 0.6));
      } else {
        // lower half round the barrel, upper round the gas tube
        P.push(plate(L, [[h0, y + 0.012], [h0, y - 0.022], [h0 + 0.03, y - 0.031], [h1 - 0.03, y - 0.029], [h1, y - 0.02], [h1, y + 0.012]], 0.044, f, 0.009));
        if (L) P.push(block(L, 0.032, 0.026, h0 + 0.006, h1 - 0.004, 0, y + 0.028, f, 0.009, 0.003));
        if (L > 1) { P.push(block(2, 0.0455, 0.045, h1 - 0.006, h1 + 0.004, 0, y - 0.006, M.steel, 0.008)); for (const k of [-1, 1]) P.push(...(look.hg === 'wood' ? [block(2, 0.005, 0.012, h0 + 0.03, h1 - 0.05, k * 0.021, y - 0.012, f, 0.0022)] : ribs(2, 0.0024, 0.02, h0 + 0.03, h1 - 0.02, k * 0.0222, y - 0.008, 8, f, 0.5)), ...slots(2, k * 0.0161, k, y + 0.028, 0.006, h0 + 0.02, h1 - 0.02, 3, f, 0.5)); }
      }
    }
    if (vss) {
      // the barrel is its own silencer
      P.push(L > 1 ? turned([[h1 - 0.02, 0], [h1 - 0.02, 0.021], [h1, 0.0235], [end - 0.004, 0.0235], [end, 0.021], [end, 0.006, M.hole], [end - 0.03, 0]], 18, 0, y, M.black) : pipe(L, 0.0235, 0.006, h1 - 0.02, end, 0, y, M.black));
      if (L > 1) P.push(pipe(2, 0.0245, 0.022, end - 0.022, end - 0.014, 0, y, M.steel, 18), pipe(2, 0.0252, 0.022, h1 + 0.002, h1 + 0.02, 0, y, M.steel, 18), ...ribs(2, 0.0475, 0.0022, h1 + 0.04, end - 0.05, 0, y, 7, M.steel, 0.25));
    } else {
      P.push(...barrel(L, h1 - 0.012, end, y, shot ? 0.0122 : 0.0088));
      if (end - h1 > 0.05 && !short) {
        // gas tube and its block, canted into the barrel
        if (L) P.push(rod(L, 0.0085, 0.0085, h1 - 0.006, gz, 0, y + 0.029, M.steel, L > 1 ? 10 : 4));
        if (L) P.push(plate(L, [[gz - 0.012, y - 0.011], [gz + 0.014, y - 0.011], [gz + 0.02, y + 0.01], [gz + 0.004, y + 0.04], [gz - 0.014, y + 0.04]], 0.018, M.steel, 0.003));
        if (L > 1 && end - gz > 0.09) P.push(rod(2, 0.0024, 0.0024, h1 - 0.01, end - 0.02, 0, y - 0.0165, M.steel, 6), block(2, 0.008, 0.012, end - 0.03, end - 0.02, 0, y - 0.012, M.steel, 0.001));
      }
    }
    const own = look.st === 'thumbhole' || look.st === 'svd';
    P.push(...pistolGrip(L, own ? f : m.st === 'wood' ? M.bakelite : M.poly, 0.0285, 'ak'), ...trigger(L, -0.004, magZ - 0.046, y - 0.034, y - 0.062, c));
    P.push(...stock(m.st, look.st, r0, y, c, f, L));
    if (L > 1) {
      // the port runs into the cover; bolt handle, safety lever, rivets, magazine catch
      P.push(...port(2, -0.0172, y + 0.0225, magZ - 0.03, magZ + 0.05, 0.0165, 0), cross(2, 0.0042, 0.026, -0.03, y + 0.02, magZ + 0.012, M.bare, 10), block(2, 0.005, 0.011, magZ + 0.002, magZ + 0.024, -0.0195, y + 0.02, M.bare, 0.0015));
      P.push(plate(2, [[magZ - 0.09, y - 0.002], [magZ - 0.03, y + 0.006], [magZ + 0.012, y + 0.006], [magZ + 0.012, y + 0.012], [magZ - 0.035, y + 0.0125], [magZ - 0.1, y + 0.009]], 0.0022, M.steel, 0.0008, -0.0182), ...pins(2, 0.034, [[r0 + 0.014, y - 0.012, 0.0028], [r0 + 0.03, y - 0.022, 0.0022], [r1 - 0.012, y - 0.01, 0.003], [r1 - 0.012, y + 0.008, 0.003], [r1 - 0.028, y - 0.022, 0.0026], [0.02, y - 0.012, 0.0024], [0.036, y - 0.012, 0.0024]]));
      P.push(block(2, 0.012, 0.024, magZ - 0.05, magZ - 0.043, 0, y - 0.05, M.steel, 0.002), ...[-1, 1].flatMap((k) => slots(2, k * 0.0171, k, y - 0.018, 0.01, magZ - 0.026, magZ + 0.026, 1, c)), block(2, 0.004, 0.018, r0 + 0.05, r0 + 0.13, 0.0185, y - 0.003, c, 0.001));
    }
    return P;
  },

  smg({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look }) {
    const P = [];
    // a moulded shell, wedge-nosed, the well leaning forward
    P.push(plate(L, [[r0, y - 0.022], [r0, top - 0.014], [r0 + 0.012, top - 0.006], [h1 - 0.02, top - 0.006], [h1, top - 0.024], [h1 - 0.006, y - 0.014], [h0 + 0.02, y - 0.03], [r0 + 0.03, y - 0.04]], 0.046, c, 0.008));
    P.push(plate(L, [[magZ - 0.03, y - 0.03], [magZ + 0.036, y - 0.03], [magZ + 0.034, y - 0.085], [magZ - 0.026, y - 0.092]], 0.036, c, 0.006), ...rail(L, r0 + 0.01, h1 - 0.03, 0, top, M.black));
    P.push(...barrel(L, h1 - 0.012, end, y, 0.0102), ...pistolGrip(L, f), ...trigger(L, -0.002, magZ - 0.03, y - 0.04, y - 0.068, c), ...stock(m.st, look.st, r0, y, c, f, L));
    if (L > 1) P.push(...port(2, -0.023, y + 0.018, magZ - 0.03, magZ + 0.04, 0.02, 0), ...[-1, 1].flatMap((k) => [...slots(2, k * 0.0231, k, y + 0.012, 0.01, h0 + 0.004, h1 - 0.02, 3, c), ...ribs(2, 0.0024, 0.03, h0 + 0.02, h1 - 0.02, k * 0.0232, y - 0.014, 4, c, 0.4)]), cross(2, 0.0055, 0.024, 0.032, y + 0.028, h0 - 0.01, M.steel), ...pins(2, 0.046, [[r0 + 0.02, y - 0.006, 0.004], [h0 - 0.01, y - 0.018, 0.004]]), cross(2, 0.006, 0.05, 0, y - 0.022, -0.012, M.red), ...ribs(2, 0.0372, 0.028, magZ - 0.02, magZ + 0.028, 0, y - 0.062, 4, c, 0.4));
    return P;
  },

  smgc({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look }) {
    const P = [], X = 0.019;
    if (look.sm === 'mpx') {
      P.push(plate(L, [[r0, y - 0.014], [r0, top - 0.012], [r0 + 0.008, top - 0.006], [h1, top - 0.006], [h1, y - 0.018], [h0, y - 0.02]], 0.038, c, 0.006), plate(L, [[r0, y - 0.013], [magZ + 0.03, y - 0.013], [magZ + 0.03, y - 0.074], [magZ - 0.024, y - 0.08], [magZ - 0.026, y - 0.044], [r0 + 0.03, y - 0.044], [r0, y - 0.03]], 0.034, c, 0.004));
      P.push(...rail(L, r0 + 0.004, h1, 0, top, c));
      if (L > 1) P.push(...[-1, 1].flatMap((k) => slots(2, k * X, k, y + 0.004, 0.008, h0 - 0.02, h1, Math.max(2, Math.round((h1 - h0) / 0.035)), c)), block(2, 0.046, 0.0075, r0 - 0.014, r0 - 0.004, 0, top - 0.0165, M.black, 0.0025), block(2, 0.016, 0.0065, r0 - 0.01, r0 + 0.01, 0, top - 0.0165, M.black, 0.002));
    } else if (look.sm === 'mp5') {
      // stamped, waisted, the cocking tube over the barrel
      P.push(plate(L, [[r0, y - 0.024], [r0, y + 0.02], [r0 + 0.012, top - 0.004], [r1 - 0.01, top - 0.004], [r1, y + 0.03], [r1, y - 0.02], [magZ + 0.026, y - 0.03], [magZ + 0.024, y - 0.06], [magZ - 0.022, y - 0.06], [magZ - 0.024, y - 0.034]], 0.038, c, 0.006));
      P.push(rod(L, 0.012, 0.012, r1 - 0.02, h1 + 0.004, 0, y + 0.024, c, L > 1 ? 12 : 4), plate(L, [[h0 - 0.02, y + 0.008], [h1, y + 0.012], [h1, y - 0.02], [h1 - 0.012, y - 0.03], [h0 - 0.02, y - 0.026]], 0.044, f, 0.008));
      if (L > 1) P.push(cross(2, 0.005, 0.024, 0.014, y + 0.03, h0 + 0.012, M.black), ...ribs(2, 0.0452, 0.02, h0 - 0.01, h1 - 0.012, 0, y - 0.01, 5, f, 0.5), ...[-1, 1].flatMap((k) => slots(2, k * X, k, y + 0.012, 0.007, r0 + 0.03, r1 - 0.03, 1, c, 0.95)));
      if (L) P.push(...rail(L, r0 + 0.03, r1 - 0.02, 0, top, M.black));
    } else {
      const st = look.sm === 'stamped';
      P.push(plate(L, st ? [[r0, y - 0.026], [r0, top - 0.012], [r0 + 0.006, top - 0.006], [r1, top - 0.006], [r1, y - 0.024], [magZ + 0.026, y - 0.026], [magZ + 0.024, y - 0.05], [magZ - 0.024, y - 0.05], [magZ - 0.026, y - 0.03]] : [[r0, y - 0.03], [r0, top - 0.012], [r0 + 0.008, top - 0.006], [h1 - 0.012, top - 0.006], [h1, top - 0.02], [h1, y - 0.012], [r1, y - 0.03], [magZ + 0.028, y - 0.034], [magZ + 0.026, y - 0.07], [magZ - 0.024, y - 0.07], [magZ - 0.026, y - 0.036]], st ? 0.034 : 0.038, c, st ? 0.003 : 0.007));
      P.push(...rail(L, r0 + 0.02, r1 - 0.01, 0, top, M.black));
      if (st && h1 > h0) P.push(block(L, 0.032, 0.036, h0, h1 + 0.006, 0, y - 0.002, f, 0.006));
      if (L > 1) P.push(...[-1, 1].flatMap((k) => (st ? slots(2, k * 0.0171, k, y - 0.008, 0.008, r0 + 0.02, r1 - 0.01, 2, c) : ribs(2, 0.0024, 0.022, h0 - 0.02, h1 - 0.016, k * 0.019, y + 0.002, 4, c, 0.45))), cross(2, 0.0045, 0.02, st ? -0.024 : 0.026, y + 0.022, magZ + 0.03, M.steel));
    }
    P.push(...barrel(L, Math.min(h1, end - 0.03) - 0.004, end, y, 0.0092), ...pistolGrip(L, f), ...trigger(L, -0.002, magZ - 0.026, y - 0.036, y - 0.064, c), ...stock(m.st, look.st, r0, y, c, f, L));
    if (L > 1) P.push(...port(2, look.sm === 'stamped' ? -0.0171 : -0.0191, y + 0.012, magZ - 0.022, magZ + 0.03, 0.016, 0), ...pins(2, 0.034, [[r0 + 0.014, y - 0.02, 0.0036], [0.016, y - 0.022, 0.0022]]), cross(2, 0.0052, 0.041, 0, y - 0.022, -0.014, M.steel));
    return P;
  },

  p90({ L, y, r0, r1, end, c, f }) {
    const P = [];
    // one moulded body: butt, the hand's openings, the hook in front
    P.push(plate(L, [[r0, y + 0.05], [r1 - 0.03, y + 0.05], [r1, y + 0.03], [r1 + 0.004, y - 0.012], [0.1, y - 0.02], [-0.06, y - 0.012], [r0 + 0.02, y - 0.03], [r0, y - 0.03]], 0.05, f, 0.01));
    P.push(plate(L, [[r0, y - 0.026], [-0.12, y - 0.01], [-0.1, y - 0.04], [-0.12, y - 0.09], [r0 + 0.02, y - 0.1], [r0, y - 0.09]], 0.046, f, 0.012));
    P.push(plate(L, [[0.03, y - 0.01], [0.012, y - 0.06], [-0.004, y - 0.1], [-0.05, y - 0.098], [-0.03, y - 0.05], [-0.034, y - 0.008]], 0.034, f, 0.009));
    P.push(plate(L, [[0.09, y - 0.014], [0.152, y - 0.01], [0.14, y - 0.05], [0.11, y - 0.074], [0.085, y - 0.064], [0.088, y - 0.04]], 0.036, f, 0.009));
    P.push(...barrel(L, r1 - 0.01, end, y, 0.0085));
    // the sight's bridge over the magazine
    P.push(plate(L, [[-0.05, y + 0.046], [0.075, y + 0.046], [0.05, y + 0.088], [-0.04, y + 0.088]], 0.03, c, 0.004), ...rail(L, -0.046, 0.056, 0, y + 0.095, M.black));
    if (L > 1) {
      P.push(plate(2, [[0.036, y - 0.012], [0.044, y - 0.012], [0.041, y - 0.03], [0.036, y - 0.03]], 0.007, M.steel, 0.001), block(2, 0.048, 0.1, r0 - 0.012, r0 + 0.004, 0, y - 0.024, M.rubber, 0.008, 0.004), block(2, 0.01, 0.004, 0.02, 0.1, 0, y - 0.072, f, 0.001));
      for (const k of [-1, 1]) P.push(block(2, 0.009, 0.008, 0.055, 0.085, k * 0.028, y + 0.028, M.black, 0.002), ...slots(2, k * 0.0251, k, y + 0.012, 0.012, -0.28, -0.1, 3, f), ...ribs(2, 0.0024, 0.03, -0.3, -0.2, k * 0.023, y - 0.058, 6, f, 0.45));
      P.push(cross(2, 0.011, 0.008, 0, y - 0.034, 0.012, M.black), pipe(2, 0.012, 0.0086, r1 + 0.002, r1 + 0.012, 0, y, M.steel, 12));
    }
    return P;
  },

  bullpup({ L, y, r0, r1, h0, h1, magZ, end, top, c, f }) {
    const P = [];
    P.push(plate(L, [[r0, y - 0.03], [r0, top - 0.02], [r0 + 0.02, top - 0.006], [0.0, top - 0.006], [r1, y + 0.03], [r1, y - 0.03], [magZ - 0.05, y - 0.042]], 0.04, c, 0.007));
    P.push(plate(L, [[r0 + 0.004, y - 0.024], [magZ - 0.046, y - 0.034], [magZ - 0.05, y - 0.06], [r0 + 0.03, y - 0.1], [r0 + 0.004, y - 0.1]], 0.038, f, 0.008));
    if (L) P.push(plate(L, [[h0 - 0.02, y - 0.03], [h0 - 0.02, y + 0.034], [h1 - 0.02, y + 0.028], [h1, y + 0.018], [h1, y - 0.016], [h1 - 0.03, y - 0.03]], 0.044, f, 0.01));
    P.push(...barrel(L, h1 - 0.012, end, y, 0.0092), ...pistolGrip(L, f, 0.0285, 'ak'), ...trigger(L, -0.002, 0.06, y - 0.032, y - 0.06, c));
    if (L) P.push(block(L, 0.042, 0.13, r0 - 0.018, r0 + 0.006, 0, y - 0.032, M.rubber, 0.006, 0.004));
    if (L > 1) P.push(...port(2, -0.0201, y + 0.02, magZ - 0.03, magZ + 0.05, 0.018, 0), cross(2, 0.0045, 0.022, -0.03, y + 0.02, magZ + 0.03, M.bare), rod(2, 0.0085, 0.0085, h1 - 0.01, h1 + 0.05, 0, y + 0.026, M.steel, 10), block(2, 0.018, 0.044, h1 + 0.04, h1 + 0.062, 0, y + 0.012, M.steel, 0.003), ...[-1, 1].flatMap((k) => slots(2, k * 0.0221, k, y + 0.008, 0.01, h0 + 0.004, h1 - 0.024, 4, f, 0.6)), block(2, 0.012, 0.022, magZ - 0.052, magZ - 0.044, 0, y - 0.054, M.steel, 0.002), ...pins(2, 0.04, [[r0 + 0.05, y - 0.012, 0.003], [magZ + 0.07, y - 0.014, 0.003], [-0.03, y - 0.014, 0.003]]), block(2, 0.03, 0.02, r0 + 0.04, magZ - 0.02, 0, top - 0.004, f, 0.008));
    return P;
  },

  bolt({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look }) {
    const P = [];
    // round action in an aluminium chassis
    P.push(plate(L, [[r0, y - 0.034], [r0, y + 0.004], [h1, y + 0.004], [h1, y - 0.018], [h1 - 0.03, y - 0.03], [magZ + 0.05, y - 0.036], [magZ + 0.044, y - 0.058], [magZ - 0.044, y - 0.06], [magZ - 0.05, y - 0.04]], 0.042, f, 0.006));
    P.push(rod(L, 0.0185, 0.0185, r0 + 0.004, r1 - 0.01, 0, y + 0.014, c, L > 1 ? 14 : 6), ...rail(L, r0 + 0.02, r1 + 0.05, 0, top, c));
    if (L > 1) P.push(block(2, 0.02, 0.022, r0 + 0.02, r1 + 0.04, 0, top - 0.016, c, 0.003));
    P.push(...(L > 1 ? [turned([[r1 - 0.02, 0], [r1 - 0.02, 0.017], [r1 + 0.05, 0.0165], [r1 + 0.1, 0.0135], [end - 0.012, 0.0118], [end, 0.0118], [end, 0]], 14, 0, y, M.steel)] : [rod(L, 0.014, 0.0118, r1 - 0.02, end, 0, y, M.steel)]));
    P.push(...pistolGrip(L, M.poly), ...trigger(L, -0.002, magZ - 0.05, y - 0.038, y - 0.064, f));
    // the bolt: handle down the right side, knob
    if (L) P.push(put(rod(L, 0.0042, 0.0042, 0, 0.044, 0, 0, M.bare, L > 1 ? 8 : 4), -0.014, y + 0.018, r0 + 0.08, 0.5, -PI / 2));
    if (L > 1) {
      P.push(put(turned([[0, 0], [0.002, 0.007], [0.012, 0.0098], [0.022, 0.0068], [0.024, 0]], 10, 0, 0, M.black), -0.052, y - 0.003, r0 + 0.08, 0.5, -PI / 2), rod(2, 0.0095, 0.0095, r0 - 0.03, r0 + 0.01, 0, y + 0.014, M.bare, 12), ...port(2, -0.0182, y + 0.018, magZ - 0.03, magZ + 0.045, 0.014, 0));
      for (const k of [-1, 1]) P.push(...slots(2, k * 0.0211, k, y - 0.012, 0.0095, h0, h1 - 0.02, 5, f), ...slots(2, k * 0.0211, k, y - 0.02, 0.012, magZ - 0.04, magZ + 0.05, 2, f));
      for (let i = 0; i < 6; i++) { const a = (i + 0.5) / 6 * PI * 2; P.push(put(block(2, 0.0034, 0.0012, r1 + 0.13, end - 0.04, 0, 0, M.hole, 0.0004), Math.cos(a) * 0.0127, y + Math.sin(a) * 0.0127, 0, 0, 0, a - PI / 2)); }
    }
    P.push(...stock(m.st, look.st, r0, y, c, f, L));
    return P;
  },

  pump({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look }) {
    const P = [], t = y - 0.035;
    P.push(plate(L, [[r0, y - 0.034], [r0, y + 0.022], [r0 + 0.02, top - 0.012], [r1, top - 0.012], [r1, y - 0.05], [magZ - 0.05, y - 0.052], [r0 + 0.02, y - 0.044]], 0.04, c, 0.009));
    if (L) P.push(...rail(L, r0 + 0.03, r1 - 0.012, 0, top, M.black));
    P.push(rod(L, 0.0118, 0.0112, r1 - 0.006, end, 0, y, M.steel, L > 1 ? 12 : L ? 6 : 4), rod(L, 0.0122, 0.0122, r1 - 0.006, end - (look.auto ? 0.09 : 0.045), 0, t, M.steel, L > 1 ? 12 : 4));
    // the fore-end: ribbed pump on the tube, or the fixed one round barrel and tube
    P.push(look.auto ? plate(L, [[h0, t - 0.02], [h0, y + 0.014], [h1, y + 0.012], [h1, t - 0.012], [h1 - 0.03, t - 0.022]], 0.046, f, 0.01) : block(L, 0.044, 0.044, h0 + 0.02, h1, 0, t + 0.001, f, 0.011, 0.004));
    P.push(...pistolGrip(L, look.auto ? M.poly : f), ...trigger(L, -0.002, 0.05, y - 0.044, y - 0.07, c), ...stock(m.st, look.st, r0, y, c, f, L));
    if (L > 1) {
      P.push(...ribs(2, look.auto ? 0.0474 : 0.0456, 0.03, h0 + 0.034, h1 - 0.014, 0, look.auto ? y - 0.02 : t, look.auto ? 5 : 9, f, 0.5));
      P.push(pipe(2, 0.0134, 0.0122, end - 0.055, end - 0.047, 0, y, M.steel, 12), rod(2, 0.0142, 0.0142, end - (look.auto ? 0.1 : 0.056), end - (look.auto ? 0.088 : 0.042), 0, t, M.steel, 12), block(2, 0.012, 0.028, end - 0.075, end - 0.06, 0, (y + t) / 2, M.steel, 0.002));
      P.push(...port(2, -0.0201, y + 0.01, magZ - 0.03, magZ + 0.05, 0.02, 0), block(2, 0.026, 0.0016, magZ - 0.04, magZ + 0.045, 0, y - 0.0515, M.hole, 0.0004), ...pins(2, 0.04, [[r0 + 0.04, y - 0.03, 0.0035], [magZ - 0.03, y - 0.034, 0.003]]), pipe(2, 0.0118, 0.0088, end - 0.006, end + 0.001, 0, y, M.steel, 12), turned([[end + 0.0008, 0], [end + 0.0008, 0.009], [end, 0.009], [end, 0]], 12, 0, y, M.hole));
      if (look.auto) P.push(cross(2, 0.0045, 0.024, -0.03, y + 0.012, magZ + 0.03, M.bare));
      else P.push(block(2, 0.01, 0.006, r0 + 0.02, r0 + 0.034, 0, top - 0.011, M.steel, 0.001), ...[-1, 1].map((k) => block(2, 0.003, 0.006, h0 - 0.03, h0 + 0.04, k * 0.017, t + 0.006, M.steel, 0.001)));
      // spare shells on the receiver's left
      if (!look.auto) for (let i = 0; i < 4; i++) P.push(put(rod(2, 0.0098, 0.0098, -0.026, 0.026, 0, 0, 0x8a2020, 10), 0.03, y - 0.002, magZ - 0.05 + i * 0.024, PI / 2), put(rod(2, 0.0102, 0.0102, 0.018, 0.027, 0, 0, M.brass, 10), 0.03, y - 0.002, magZ - 0.05 + i * 0.024, PI / 2));
    }
    return P;
  },
};

/** Support-hand holds along a long gun (grip system): handguard span [h0, h1] under bore height y. */
function longHolds(h0, h1, y, magZ, butt, top) {
  const mid = (h0 + h1) / 2, front = h1;
  return {
    support: [0, y - 0.045, mid],
    cclamp: [0.02, y + 0.01, front - 0.03],        // thumb over the top, far forward
    vfg: [0, y - 0.13, h0 + 0.08],                  // vertical foregrip (attachment)
    afg: [0, y - 0.075, h0 + 0.035],                // angled foregrip (attachment)
    handstop: [0.012, y - 0.04, front - 0.05],
    maxwell: [0.022, y - 0.01, mid + 0.04],         // hand on the side of the handguard, high
    cradle: [0, y - 0.065, mid - 0.02],             // under-handguard cradle
    thumbfwd: [0.015, y - 0.035, front - 0.02],     // thumb forward along the handguard
    magwell: [0, y - 0.08, magZ + 0.02],            // magwell hold (SMG)
    rearstock: [0, y - 0.1, butt + 0.08],           // rear-stock hold (bag hand under the butt)
    barricade: [0.0, y - 0.06, front - 0.02],       // forend clamped over a barricade
    bone: [0, y - 0.09, h0 + 0.02],                 // bone-support palm cradle
    crossarm: [-0.06, y - 0.05, h0 - 0.02],         // cross-arm into the shoulder pocket
    pinch: [0.008, y - 0.12, butt + 0.12],          // pinch-and-squeeze at the bag-rider
    thumbpar: [0.016, y - 0.03, mid],               // thumb-parallel (along the handguard)
    eye: top,
  };
}

/**
 * Builds the model for weapon `id` from its parameters `m` and category `cat`: the bare weapon and its sockets.
 * @param {string} id @param {string} cat @param {any} m
 */
export function gunModel(id, cat, m) {
  const t = m.t;
  if (t === 'pistol') return pistolModel(id, m);
  if (cat === 'launcher') return launcherModel(m);
  if (cat === 'antidrone' || cat === 'misc') { const tm = toolModel(m); tm.cat = cat; return tm; }
  const c = m.c, f = m.f, look = LOOK[id] || {};
  const y = 0.035;                       // bore height
  const p90 = t === 'p90', bull = t === 'bullpup' || p90;
  const r0 = bull ? -0.34 : -0.06;       // receiver rear
  const r1 = bull ? r0 + m.rec : m.rec - 0.06;
  const magZ = bull ? -0.17 : r0 + m.rec * 0.6;
  const h0 = r1, h1 = r1 + (m.hg || 0);
  // (the barrel with what it is issued with ends where `bar` says, a suppressor beyond it)
  const tip = h1 + (m.bar || 0) + (m.sup === 2 ? 0.2 : 0);
  const railed = t !== 'ak' || !!look.rail;
  const top = p90 ? y + 0.095 : t === 'ak' && !railed ? 0.074 : t === 'smgc' ? 0.07 : 0.082;
  const butt = bull ? r0 - 0.02 : r0 - (BUTT[m.st] ?? 0);
  const optZ = p90 ? 0.005 : t === 'bullpup' ? -0.04 : r0 + Math.min(0.12, (r1 - r0) * 0.45);
  const H = longHolds(h0, Math.max(h1, h0 + 0.12), y, magZ, butt, top + 0.03);
  if (!(m.hg > 0)) { H.support = [0, y - 0.06, magZ + 0.03]; H.handstop = H.cradle = H.thumbfwd = H.cclamp = H.support; }
  if (t === 'pump') H.support = [0, y - 0.045, h0 + m.hg * 0.5];
  if (p90) H.support = [0, y - 0.05, 0.12];
  const ar = t === 'ar' || look.sm === 'mpx', charge = ar ? [0.022, top - 0.0165, r0 - 0.008] : t === 'scar' ? [0.045, y + 0.026, h0 + 0.02] : t === 'ak' ? [-0.045, y + 0.02, magZ + 0.012] : t === 'bolt' ? [-0.05, y, r0 + 0.08] : [-0.032, y + 0.02, r0 + m.rec * 0.5];
  const longGun = cat === 'sniper' || cat === 'dmr';
  const low = y - (m.hg > 0 ? t === 'ar' ? 0.031 : 0.03 : 0.04), mz = Math.min(H.support[2] + 0.02, Math.max(h1 - 0.02, h0 + 0.015));
  const gas = t === 'ak' && !look.rail && m.sup !== 2;
  const frontZ = gas ? (m.mg === 'ak' || m.mg === 'ak545' ? tip - 0.095 : h1 + 0.02) : t === 'pump' ? tip - 0.02 : Math.max(r1 - 0.02, h1 - 0.018);
  const well = p90 ? [0, y + 0.0502, magZ] : [0, y - 0.04, magZ];
  return {
    kind: 'rifle', cat,
    c, f, y, h0, h1, railed,
    // where the front sight stands [z, y] and the rear one
    front: [frontZ, gas ? y + 0.043 : t === 'pump' ? y + 0.011 : t === 'smgc' && look.sm === 'stamped' ? y + 0.016 : top], rear: gas ? r1 - 0.03 : r0 + (t === 'pump' ? 0.045 : 0.018),
    sockets: {
      optic: [0, top, optZ], muzzle: [0, y, tip], side: m.hg > 0.09 ? [-0.0265, y + 0.004, h1 - 0.05] : m.hg > 0 ? [-0.022, y, h1 - 0.03] : null,
      under: m.hg > 0 && t !== 'pump' ? [0, low, mz] : null, mag: well,
    },
    base: (L) => FAMILY[t]({ L, y, r0, r1, h0, h1, magZ, end: tip, top, c, f, m, look, cat }),
    // `end`: the thread, for the issued muzzle device (weapon-models.js moves it back by the device's length)
    baseTo: (L, end) => FAMILY[t]({ L, y, r0, r1, h0, h1, magZ, end, top, c, f, m, look, cat }),
    magazine: (L, own) => magazine(m.mg, L, m.mg === 'ak' && m.st === 'wood' ? M.bakelite : 0x2b2d2f, own === 'window').g(),
    shades: [[0, y - 0.05, magZ, 0.075, 0.5], [0, -0.004, -0.02, 0.05, 0.45], [0, y, h1 + 0.004, 0.05, 0.5], [0, y - 0.02, r0, 0.05, 0.35], [0, y - 0.05, 0.03, 0.04, 0.35]],
    grip: [0, -0.06, -0.025], support: H.support, holds: H, magWell: well, magGrab: magazine(m.mg, 0, 0).grab,
    charge, butt: [0, y - 0.02, butt],
    sling: [[0, y - 0.04, Math.max(h0, h1 - 0.06)], [0, y - 0.04, butt + 0.04]],
    hold: [-0.14, -0.035, longGun ? 0.34 : 0.3], holdFP: [-0.13, -0.17, longGun ? 0.34 : 0.3],
  };
}

/** How each pistol departs from the common one: hammer, open-topped slide, metal frame. */
const PISTOLS = { sm17: { cuts: 1 }, pammk27: { round: 1 }, sm9a1: { hammer: 1, open: 1, metal: 1 }, tsm44: { cuts: 1, hammer: 1 }, lestravmplz: { cuts: 1 }, tsm6pv: { hammer: 1, metal: 1 } };

function pistolModel(id, m) {
  const l = m.rec, c = m.c, f = m.f, z0 = -0.05, z1 = l - 0.05, y = 0.048, look = PISTOLS[id] || {};
  const base = (L) => {
    const P = [];
    // slide (cut open over the barrel on some), frame with its rail, grip
    if (look.open && L > 1) P.push(block(2, 0.0275, 0.03, z0, 0.018, 0, y, c, 0.005, 0.0015), block(2, 0.0275, 0.018, 0.016, z1 - 0.026, 0, y - 0.006, c, 0.003), block(2, 0.0275, 0.028, z1 - 0.028, z1, 0, y - 0.001, c, 0.006, 0.002));
    else P.push(block(L, 0.0275, 0.031, z0, z1, 0, y, c, look.round ? 0.009 : 0.0055, 0.002));
    P.push(plate(L, [[z0 - 0.006, 0.033], [z1 - 0.012, 0.033], [z1 - 0.016, 0.016], [0.052, 0.013], [0.0, 0.01], [z0 + 0.004, 0.012], [z0 - 0.014, 0.022]], 0.0245, f, 0.004));
    P.push(plate(L, [[0.006, 0.014], [-0.004, -0.03], [-0.016, -0.094], [-0.062, -0.088], [-0.05, -0.04], [-0.048, -0.01], [-0.056, 0.012]], 0.0285, f, 0.0065));
    if (!L) return P;
    P.push(block(L, 0.01, 0.0035, -0.004, 0.0555, 0, -0.0165, f, 0.001));
    if (L < 2) return P;
    P.push(plate(2, [[0.049, -0.018], [0.056, -0.014], [0.057, 0.014], [0.05, 0.014]], 0.01, f, 0.0015), plate(2, [[0.02, 0.013], [0.029, 0.013], [0.0255, 0.0], [0.028, -0.011], [0.0235, -0.0105], [0.019, 0.0]], 0.007, M.steel, 0.0012));
    // barrel at the muzzle and in the port, guide rod, serrations, port
    P.push(pipe(2, 0.0075, 0.0048, z1 - 0.004, z1 + 0.003, 0, y + 0.003, M.steel, 12), turned([[z1 + 0.0006, 0], [z1 + 0.0006, 0.005], [z1 - 0.002, 0.005], [z1 - 0.002, 0]], 10, 0, y + 0.003, M.hole), rod(2, 0.0044, 0.0044, z1 - 0.004, z1 + 0.0012, 0, y - 0.0095, M.steel, 8));
    if (look.open) P.push(rod(2, 0.0076, 0.0076, 0.012, z1 - 0.02, 0, y + 0.0035, M.steel, 12));
    P.push(block(2, 0.0012, 0.0125, 0.0, 0.034, -0.0136, y + 0.0085, M.hole, 0.0002), block(2, 0.015, 0.0012, 0.0, 0.034, -0.005, y + 0.0153, M.bare, 0.0004), block(2, 0.0016, 0.009, 0.004, 0.032, -0.0137, y + 0.0095, M.bare, 0.0005));
    for (const k of [-1, 1]) {
      P.push(...slots(2, k * 0.01375, k, y - 0.002, 0.0215, z0 + 0.005, z0 + 0.036, 6, c, 0.42));
      if (look.cuts) P.push(...slots(2, k * 0.01375, k, y - 0.002, 0.0205, z1 - 0.04, z1 - 0.012, 5, c, 0.42));
      P.push(put(ribs(2, 0.0018, 0.026, -0.026, 0.026, 0, 0, 10, look.metal ? M.poly : f, 0.5)[0], k * 0.0143, -0.045, -0.034, PI / 2 + 0.2), block(2, 0.004, 0.0038, -0.022, 0.014, k * 0.0125, 0.0305, M.steel, 0.001));
    }
    P.push(...rail(2, 0.07, Math.max(0.1, z1 - 0.018), 0, 0, f, 0.019).map((g) => put(g, 0, 0.0155, 0, 0, 0, PI)), cross(2, 0.0042, 0.03, 0, -0.012, -0.004, M.black, 8), ...pins(2, 0.0245, [[0.03, 0.019, 0.0022], [-0.014, 0.02, 0.0022]]));
    if (look.hammer) P.push(plate(2, [[z0 - 0.002, 0.034], [z0 - 0.002, 0.05], [z0 - 0.009, 0.058], [z0 - 0.014, 0.054], [z0 - 0.008, 0.034]], 0.007, M.steel, 0.0014));
    P.push(plate(2, [[z0 - 0.012, 0.031], [z0 + 0.004, 0.033], [z0 + 0.004, 0.024], [z0 - 0.02, 0.0225]], 0.02, f, 0.003));
    return P;
  };
  const holds = { support: [0.028, -0.055, -0.02], eye: 0.072 };
  return {
    kind: 'pistol', cat: 'pistol', c, f, y, h0: z0, h1: z1, railed: true, pistol: true, base, baseTo: base,
    front: [l - 0.06, 0.0632], rear: -0.04,
    sockets: { optic: [0, 0.0635, -0.014], muzzle: [0, y + 0.003, z1], under: null, side: null, mag: [0, -0.005, -0.035] },
    magazine: (L) => magazine('pistol', L, 0x1c1d1f).g(), shades: [[0, 0.02, 0.03, 0.035, 0.45], [0, 0.03, 0.1, 0.06, 0.25], [0, 0.01, -0.03, 0.03, 0.25]],
    grip: [0, -0.05, -0.03], support: holds.support, holds,
    magWell: [0, -0.005, -0.035], magGrab: [0, -0.1, 0], charge: [0, 0.05, -0.04],
    butt: [0, -0.1, -0.05], sling: [[0, -0.1, -0.06], [0, -0.1, -0.06]],
    hold: [-0.12, -0.02, 0.38], holdFP: [-0.06, -0.12, 0.42],
  };
}

// -------------------------------------------------------------------------------------------------- launchers and tools

/** The rocket of the reloadable ones: booster, body, ogive and fuse. */
const rocket = (L) => (L > 1 ? [turned([[-0.1, 0], [-0.1, 0.02], [-0.094, 0.022], [0.018, 0.022], [0.02, 0.034], [0.16, 0.036], [0.27, 0.044], [0.3, 0.044], [0.43, 0.018], [0.44, 0.009, M.brass], [0.474, 0.008, M.brass], [0.48, 0]], 16, 0, 0, M.od), pipe(2, 0.0452, 0.042, 0.272, 0.284, 0, 0, M.tan, 16), ...[0, 1, 2, 3].map((i) => put(block(2, 0.0024, 0.02, -0.096, -0.03, 0, 0.026, M.steel, 0.0006), 0, 0, 0, 0, 0, i * PI / 2))]
  : [turned([[-0.1, 0], [-0.1, 0.022], [0.02, 0.032], [0.28, 0.044], [0.46, 0.008], [0.48, 0]], L ? 6 : 5, 0, 0, M.od)]);

function launcherModel(m) {
  const c = m.c, t = m.t;
  const spec = {
    at4: { r: 0.042, z0: -0.5, z1: 0.52, sightX: 0.055, fg: 0.16 },
    gustaf: { r: 0.048, z0: -0.62, z1: 0.46, sightX: 0.07, fg: 0.2 },
    javelin: { r: 0.072, z0: -0.6, z1: 0.62, sightX: 0.12, fg: 0.12 },
    rpg30: { r: 0.05, z0: -0.6, z1: 0.46, sightX: 0.065, fg: 0.17 },
    rpg28: { r: 0.064, z0: -0.66, z1: 0.5, sightX: 0.08, fg: 0.18 },
    rpg: { r: 0.04, z0: -0.62, z1: 0.33, sightX: 0, fg: 0.2 },
  }[t] || { r: 0.045, z0: -0.6, z1: 0.45, sightX: 0.06, fg: 0.18 };
  const y = 0.075, { r, z0, z1 } = spec, loaded = t === 'rpg' || t === 'gustaf';
  const base = (L) => {
    const seg = L > 1 ? 20 : L ? 8 : 5, P = [], grip = (z, w, h, rake, col) => put(plate(L, [[-0.02, 0.012], [0.02, 0.012], [0.016, -h * 0.4], [0.014, -h], [-0.02, -h], [-0.02, -h * 0.4]].slice(0, 6), w, col, 0.006), 0, y - r - 0.004, z, -rake);
    // the tube, open at both ends
    const wall = L > 1 ? 0.0035 : 0.004, tail = loaded ? z0 - 0.16 : z0;
    const out = loaded ? [[tail, r * 1.75], [z0 - 0.05, r * 1.05], [z0, r], [z1, r]] : [[z0, r * 1.1], [z0 + 0.03, r * 1.1], [z0 + 0.034, r], [z1 - 0.034, r], [z1 - 0.03, r * 1.1], [z1, r * 1.1]];
    if (L > 1) P.push(turned(out.concat([[z1, r - wall, M.hole], [z1 - 0.12, r - wall, M.hole], [z1 - 0.12, 0, M.hole]]).concat([[tail + 0.1, 0, M.hole], [tail + 0.1, r - wall, M.hole], [tail, loaded ? r * 1.6 : r - wall, M.hole]]), seg, 0, y, c, true));
    else P.push(turned([[tail + 0.04, 0, M.hole], [tail, loaded ? r * 1.75 : r], [z0, r], [z1, r, M.hole], [z1 - 0.04, 0]], seg, 0, y, c));
    if (t === 'rpg') {
      // wooden heat guard round the tube, bands at its ends
      if (L) P.push(turned([[-0.26, r], [-0.25, r * 1.24], [0.04, r * 1.24], [0.05, r]], seg, 0, y, M.wood, false));
      if (L > 1) P.push(pipe(2, r * 1.3, r, -0.115, -0.095, 0, y, M.steel, seg), pipe(2, r * 1.14, r, z1 - 0.018, z1, 0, y, M.steel, seg), put(plate(2, [[-0.02, 0.01], [0.018, 0.01], [0.012, -0.08], [-0.02, -0.08]], 0.03, M.wood, 0.007), 0, y - r - 0.004, -0.22, -0.2), block(2, 0.014, 0.02, 0.04, 0.1, 0, y - r - 0.008, M.steel, 0.002));
    }
    if (t === 'rpg30' && L) P.push(L > 1 ? pipe(2, 0.022, 0.019, z0 + 0.1, z1 - 0.06, -0.066, y - 0.024, c, 14) : rod(1, 0.022, 0.022, z0 + 0.1, z1 - 0.06, -0.066, y - 0.024, c, 5));
    if (t === 'gustaf' && L > 1) { P.push(block(2, 0.02, 0.018, z0 + 0.05, z0 + 0.14, 0.05, y + 0.01, M.steel, 0.003), pipe(2, r * 1.12, r, z0 + 0.02, z0 + 0.05, 0, y, M.steel, seg), pipe(2, r * 1.08, r, z1 - 0.02, z1, 0, y, M.steel, seg)); for (let i = 0; i < 5; i++) P.push(pipe(2, r * 1.03, r * 0.98, 0.0 + i * 0.05, 0.03 + i * 0.05, 0, y, c, seg)); }
    // the pad on the shoulder, firing grip, front grip, trigger housing
    P.push(put(plate(L, [[0.016, 0.012], [0.004, -0.09], [-0.036, -0.082], [-0.024, 0.012]], 0.03, t === 'rpg' ? M.wood : M.poly, 0.007), 0, y - r - 0.006, 0, 0));
    if (t !== 'rpg') P.push(put(plate(L, [[0.016, 0.012], [0.01, -0.075], [-0.022, -0.075], [-0.02, 0.012]], 0.028, M.poly, 0.007), 0, y - r - 0.006, spec.fg, 0));
    if (L > 1) {
      P.push(plate(2, [[-0.36, y - r + 0.006], [-0.2, y - r + 0.006], [-0.21, y - r - 0.028], [-0.28, y - r - 0.018], [-0.35, y - r - 0.032]], 0.05, M.rubber, 0.008), block(2, 0.026, 0.022, -0.04, 0.06, 0, y - r - 0.004, M.black, 0.005), block(2, 0.01, 0.0035, 0.0, 0.056, 0, y - r - 0.046, M.black, 0.001), block(2, 0.01, 0.036, 0.052, 0.056, 0, y - r - 0.03, M.black, 0.001), plate(2, [[0.022, y - r - 0.012], [0.03, y - r - 0.012], [0.026, y - r - 0.034]], 0.007, M.steel, 0.001));
      if (!loaded) P.push(pipe(2, r * 1.16, r, z0 + 0.004, z0 + 0.022, 0, y, M.rubber, seg), pipe(2, r * 1.16, r, z1 - 0.022, z1 - 0.004, 0, y, M.rubber, seg), pipe(2, r * 1.012, r * 0.98, 0.26, 0.275, 0, y, 0xb8a030, seg), block(2, 0.0024, 0.03, -0.14, -0.02, -r - 0.0002, y + 0.004, M.tan, 0.0006));
      for (const z of [z1 - 0.1, z0 + 0.1]) P.push(pipe(2, r * 1.05, r * 0.98, z - 0.006, z + 0.006, 0, y, M.black, seg), block(2, 0.006, 0.014, z - 0.008, z + 0.008, 0, y - r - 0.008, M.steel, 0.001));
    } else if (L) P.push(block(1, 0.05, 0.05, -0.34, -0.22, 0, y - r - 0.008, M.rubber));
    // the arm the sight stands on
    if (spec.sightX && t !== 'javelin') P.push(plate(L, [[-0.09, y + 0.01], [0.0, y + 0.01], [-0.02, y + r + 0.002], [-0.07, y + r + 0.002]], Math.max(0.02, spec.sightX - r + 0.022), M.black, 0.003, (r + spec.sightX) / 2 + 0.002));
    return P;
  };
  const holds = { support: t === 'rpg' ? [0, 0.025, 0.2] : [0, -0.02, spec.fg], eye: y + r + 0.04 }, end = [0, y, z1];
  return {
    kind: 'launcher', cat: 'launcher', c, f: c, y, h0: 0, h1: z1, railed: true, base, baseTo: base,
    front: [t === 'rpg' ? 0.27 : t === 'javelin' ? 0.1 : 0.16, t === 'rpg' ? y + r : y + r - 0.004], rear: -0.05,
    sockets: { optic: [spec.sightX, t === 'javelin' ? y + 0.02 : y + r + 0.001, -0.045], muzzle: end, under: null, side: null, mag: end },
    magazine: (L) => (loaded ? rocket(L) : []), shades: [[0, y - r, -0.0, 0.07, 0.4], [0, y - r, spec.fg, 0.06, 0.35], [0, y - r, -0.28, 0.1, 0.3]],
    grip: [0, -0.065, 0], support: holds.support, holds,
    magWell: end, magGrab: loaded ? [0, 0, 0.15] : [0, 0, 0.0], charge: end,
    butt: [0, y, z0], sling: [[0, y - r, z1 - 0.1], [0, y - r, z0 + 0.1]],
    hold: [-0.18, 0.0, 0.16], holdFP: [-0.27, -0.15, 0.34], tubeR: r,
  };
}

function toolModel(m) {
  const c = m.c, t = m.t, D = M.poly;
  let base, holds, muzzle = [0, 0.03, 0.3], optic = null;
  if (t === 'netgun') {
    base = (L) => [plate(L, [[-0.08, 0.005], [-0.08, 0.058], [-0.07, 0.066], [0.14, 0.066], [0.14, -0.006], [0.05, -0.012], [-0.05, -0.008]], 0.046, c, 0.007), block(L, 0.022, 0.036, -0.03, 0.08, 0, 0.082, M.black, 0.004), ...rail(L, -0.035, 0.085, 0, 0.106, M.black),
      L > 1 ? turned([[0.13, 0.03], [0.14, 0.05], [0.36, 0.062], [0.4, 0.066], [0.4, 0.058, M.hole], [0.36, 0.054, M.hole], [0.2, 0.03, M.hole]], 18, 0, 0.034, M.black, true) : turned([[0.13, 0], [0.14, 0.05], [0.4, 0.066, M.hole], [0.37, 0]], L ? 6 : 5, 0, 0.034, M.black),
      ...pistolGrip(L, D), ...trigger(L, -0.002, 0.06, -0.009, -0.034, c), ...stock('col', 'm4', -0.08, 0.035, c, D, L), ...(L > 1 ? [...[-1, 1].flatMap((k) => slots(2, k * 0.0231, k, 0.03, 0.016, -0.05, 0.11, 3, c)), pipe(2, 0.057, 0.05, 0.2, 0.215, 0, 0.034, M.steel, 18)] : [])];
    holds = { support: [0, -0.03, 0.22], eye: 0.1 }; muzzle = [0, 0.04, 0.4]; optic = [0, 0.106, 0.02];
  } else if (t === 'jammer') {
    base = (L) => {
      const P = [plate(L, [[-0.08, -0.01], [-0.08, 0.06], [-0.06, 0.075], [0.3, 0.075], [0.32, 0.055], [0.32, -0.015], [0.06, -0.015]], 0.056, c, 0.008), ...pistolGrip(L, D), ...stock('col', 'm4', -0.08, 0.035, c, D, L)];
      // the aerials: a pair of ladders
      for (const x of [-0.05, 0.05]) { P.push(block(L, 0.012, 0.012, 0.31, 0.37, x, 0.04, D, 0.003), block(L, 0.01, 0.16, 0.355, 0.365, x, 0.06, M.steel, 0.002)); if (L) P.push(block(L, 0.08, 0.008, 0.357, 0.364, x, 0.1, M.steel, 0.002)); if (L > 1) for (const h of [0.02, 0.06, 0.13]) P.push(block(2, 0.064, 0.006, 0.358, 0.364, x, h, M.steel, 0.0015)); }
      if (L > 1) P.push(block(2, 0.045, 0.024, -0.03, 0.05, 0, 0.084, D, 0.005), block(2, 0.034, 0.012, -0.0312, -0.029, 0, 0.085, 0x7a1c1c, 0.001), ...[-1, 1].flatMap((k) => slots(2, k * 0.0281, k, 0.03, 0.02, 0.05, 0.3, 5, c)), ...trigger(2, -0.002, 0.06, -0.012, -0.036, c));
      return P;
    };
    holds = { support: [0, -0.02, 0.24], eye: 0.11 }; muzzle = [0, 0.04, 0.42];
  } else if (t === 'radar') {
    base = (L) => [block(L, 0.16, 0.085, 0.01, 0.15, 0, 0.0, c, 0.01, 0.004), block(L, 0.22, 0.16, 0.15, 0.17, 0, 0.12, D, 0.012, 0.004), put(plate(L, [[0.016, 0.01], [0.004, -0.09], [-0.034, -0.084], [-0.024, 0.01]], 0.03, D, 0.007), 0, -0.035, 0.02),
      ...(L ? [block(L, 0.12, 0.066, 0.004, 0.012, 0, 0.006, 0x16323a, 0.004)] : []), ...(L > 1 ? [...ribs(2, 0.2, 0.004, 0.1685, 0.1725, 0, 0.07, 1, c), ...ribs(2, 0.2, 0.004, 0.1685, 0.1725, 0, 0.12, 1, c), ...ribs(2, 0.2, 0.004, 0.1685, 0.1725, 0, 0.17, 1, c), ...[-0.045, -0.015, 0.015, 0.045].map((x) => block(2, 0.016, 0.008, 0.004, 0.012, x, -0.035, M.steel, 0.002)), block(2, 0.05, 0.05, 0.12, 0.156, 0, 0.05, M.steel, 0.006), pipe(2, 0.006, 0.0036, 0.05, 0.12, 0.084, 0.03, M.rubber, 8)] : [])];
    holds = { support: [0.1, -0.03, 0.06], eye: 0.1 }; muzzle = [0, 0.12, 0.18];
  } else if (t === 'detector') {
    base = (L) => [put(rod(L, 0.012, 0.0115, 0, 0.9, 0, 0, c, L > 1 ? 12 : 5), 0, 0, 0, 0.55), put(turned(L > 1 ? [[-0.011, 0.085], [-0.011, 0.125], [-0.006, 0.13], [0.006, 0.13], [0.011, 0.125], [0.011, 0.085]] : [[-0.01, 0], [-0.01, 0.13], [0.01, 0.13], [0.01, 0]], L > 1 ? 24 : 8, 0, 0, D, L > 1), 0, -0.47, 0.78, PI / 2), block(L, 0.05, 0.06, -0.11, 0.01, 0, 0.03, D, 0.008, 0.003), put(plate(L, [[0.016, 0.01], [0.004, -0.09], [-0.034, -0.084], [-0.024, 0.01]], 0.028, D, 0.007), 0, -0.0, -0.02),
      ...(L > 1 ? [block(2, 0.012, 0.012, 0.65, 0.91, 0, -0.47, D, 0.003), block(2, 0.036, 0.034, -0.1125, -0.108, 0, 0.032, 0x16323a, 0.002), put(rod(2, 0.0145, 0.0145, 0.38, 0.44, 0, 0, M.black, 12), 0, 0, 0, 0.55), pipe(2, 0.05, 0.044, -0.2, -0.14, 0, 0.03, D, 14)] : [])];
    holds = { support: [0, -0.03, 0.18], eye: 0.1 }; muzzle = [0, -0.47, 0.78];
  } else { // shovel
    base = (L) => [rod(L, 0.0165, 0.0155, -0.05, 0.7, 0, 0, 0x6a5234, L > 1 ? 12 : 5), block(L, 0.11, 0.022, -0.075, -0.045, 0, 0, D, 0.008, 0.004), put(plate(L, [[-0.11, -0.082], [0.03, -0.085], [0.09, -0.05], [0.115, 0], [0.09, 0.05], [0.03, 0.085], [-0.11, 0.082]], 0.005, c, 0.0015), 0, 0, 0.8, 0, 0, PI / 2),
      ...(L > 1 ? [rod(2, 0.02, 0.013, 0.62, 0.74, 0, 0.002, c, 12), block(2, 0.02, 0.008, 0.68, 0.84, 0, 0.003, c, 0.003), ...[-1, 1].map((k) => block(2, 0.06, 0.008, 0.688, 0.7, k * 0.05, 0.003, c, 0.002))] : [])];
    holds = { support: [0, 0, 0.45], eye: 0.1 }; muzzle = [0, 0, 0.9];
  }
  return {
    kind: 'tool', cat: 'tool', c, f: c, y: 0.034, h0: 0.14, h1: 0.4, railed: true, base, baseTo: base, front: [0.1, 0.074], rear: -0.04,
    sockets: { optic, muzzle, under: null, side: null, mag: [0, 0, 0.1] }, magazine: () => [], shades: [[0, -0.004, -0.02, 0.05, 0.4]],
    grip: [0, -0.05, -0.02], support: holds.support, holds,
    magWell: [0, 0, 0.1], magGrab: [0, 0, 0], charge: [0, 0.05, 0.05], sight: [0, holds.eye, -0.22], muzzle, butt: [0, 0, -0.2],
    sling: [[0, 0, 0.2], [0, 0, -0.1]], hold: [-0.14, -0.05, 0.28], holdFP: [-0.13, -0.2, 0.32],
  };
}

/** Third-person low-detail silhouette per category (one per category is drawn for far soldiers). */
export const LOD1_CAT = { rifle: 'rifle', sniper: 'sniper', dmr: 'dmr', smgH: 'smg', smgL: 'smg', shotgun: 'shotgun', pistol: 'pistol', launcher: 'launcher', antidrone: 'tool', misc: 'tool' };
