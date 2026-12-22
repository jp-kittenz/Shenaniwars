import * as THREE from 'three';

/**
 * Shapes the guns and their attachments are made of (gun-models.js, gun-attachments.js): opaque, vertex coloured, every
 * face with its own normal. Metres, +Z towards the muzzle, +Y up, +X to the shooter's left. Each returns one part, a
 * BufferGeometry without index (position, normal, color).
 *
 * Detail: 2 the gun in hand (bevels, ribs, slots, open bores), 1 on a soldier near by, 0 on one far off. The shapes
 * themselves drop their bevels below 2, so a gun has one description and its outline agrees at every distance.
 */

const _c = new THREE.Color();
/** Lighter where a bevel is worn bright, darker inside a cut. */
const EDGE = 1.5, CUT = 0.4;

/** Finishes. */
export const M = {
  black: 0x292b2e, steel: 0x3d4146, bare: 0x8d9298, poly: 0x232425, rubber: 0x141414, hole: 0x050506, brass: 0xa8803a, red: 0x9c2018, white: 0xc9c9bd,
  wood: 0x66401f, plum: 0x3a2a2c, bakelite: 0x5a2c16, tan: 0x9a8662, fde: 0x8c7a56, od: 0x4a5232, green: 0x2f4a2c,
};

/** Collects triangles into a part. */
class Part {
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, r, g, bl) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) return;
    nx /= l; ny /= l; nz /= l;
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) { this.n.push(nx, ny, nz); this.c.push(r, g, bl); }
  }
  quad(a, b, c, d, col, k = 1) { _c.set(col); const r = _c.r * k, g = _c.g * k, e = _c.b * k; this.tri(a, b, c, r, g, e); this.tri(a, c, d, r, g, e); }
  face(a, b, c, col, k = 1) { _c.set(col); this.tri(a, b, c, _c.r * k, _c.g * k, _c.b * k); }
  done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    return g;
  }
}

/** A block w wide and h high about (x, y) from z0 to z1, its long edges (and with `e` its ends) bevelled by `b`. */
export function block(L, w, h, z0, z1, x, y, col, b = 0.003, e = 0) {
  const P = new Part(), hw = w / 2, hh = h / 2, c = L > 1 ? Math.min(b, hw * 0.9, hh * 0.9) : 0;
  const ring = (z, s) => {
    const W = hw - s, H = hh - s, k = Math.max(0, c - s * 0.3);
    return (c > 0 ? [[W - k, -H], [W, -H + k], [W, H - k], [W - k, H], [-W + k, H], [-W, H - k], [-W, -H + k], [-W + k, -H]] : [[W, -H], [W, H], [-W, H], [-W, -H]]).map((p) => [x + p[0], y + p[1], z]);
  };
  const join = (A, B, all) => { const n = A.length; for (let i = 0; i < n; i++) { const j = (i + 1) % n; P.quad(A[i], A[j], B[j], B[i], col, all || (n === 8 && i % 2 === 0) ? EDGE : 1); } };
  const cap = (R, front) => { for (let i = 1; i < R.length - 1; i++) if (front) P.face(R[0], R[i], R[i + 1], col); else P.face(R[0], R[i + 1], R[i], col); };
  if (L > 1 && e > 0) {
    const r = [ring(z0, e), ring(z0 + e, 0), ring(z1 - e, 0), ring(z1, e)];
    join(r[0], r[1], true); join(r[1], r[2], false); join(r[2], r[3], true); cap(r[0], false); cap(r[3], true);
  } else { const A = ring(z0, 0), B = ring(z1, 0); join(A, B, false); cap(A, false); cap(B, true); }
  return P.done();
}

/** The outline `pts` with only its `n` corners that matter most to its shape. */
function fewer(pts, n) {
  const o = pts.slice(), size = (i) => { const a = o[(i + o.length - 1) % o.length], b = o[i], c = o[(i + 1) % o.length]; return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])); };
  while (o.length > n) { let k = 0, m = Infinity; for (let i = 0; i < o.length; i++) { const v = size(i); if (v < m) { m = v; k = i; } } o.splice(k, 1); }
  return o;
}

/** An outline seen from the side ([z, y] points) given width w about x, its rim bevelled by `b`. */
export function plate(L, pts, w, col, b = 0.003, x = 0) {
  if (L < 2) pts = fewer(pts, L ? 5 : 4);
  const P = new Part(), hw = w / 2, c = L > 1 ? Math.min(b, hw * 0.8) : 0;
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
  const o = area < 0 ? pts.slice().reverse() : pts, n = o.length;   // (anticlockwise with z to the right, y up)
  // the outline drawn in by the bevel
  const inner = c ? o.map((p, i) => {
    const a = o[(i + n - 1) % n], d = o[(i + 1) % n], l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = Math.hypot(d[0] - p[0], d[1] - p[1]) || 1;
    const n1 = [-(p[1] - a[1]) / l1, (p[0] - a[0]) / l1], n2 = [-(d[1] - p[1]) / l2, (d[0] - p[0]) / l2], m = [n1[0] + n2[0], n1[1] + n2[1]], k = Math.min(2.2, 2 / Math.max(0.3, m[0] * m[0] + m[1] * m[1]));
    return [p[0] + m[0] * c * k, p[1] + m[1] * c * k];
  }) : o;
  const at = (p, X) => [x + X, p[1], p[0]];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    P.quad(at(o[i], hw - c), at(o[j], hw - c), at(o[j], -hw + c), at(o[i], -hw + c), col);
    if (c) { P.quad(at(inner[i], hw), at(inner[j], hw), at(o[j], hw - c), at(o[i], hw - c), col, EDGE); P.quad(at(o[i], -hw + c), at(o[j], -hw + c), at(inner[j], -hw), at(inner[i], -hw), col, EDGE); }
  }
  for (const t of THREE.ShapeUtils.triangulateShape(inner.map((p) => new THREE.Vector2(p[0], p[1])), [])) {
    const [a, d, e] = t.map((i) => inner[i]), cw = (d[0] - a[0]) * (e[1] - a[1]) - (e[0] - a[0]) * (d[1] - a[1]) < 0;
    const [u, v, s] = cw ? [a, e, d] : [a, d, e];
    P.face(at(u, -hw), at(v, -hw), at(s, -hw), col); P.face(at(u, hw), at(s, hw), at(v, hw), col);
  }
  return P.done();
}

/**
 * Turned round the bore at (x, y): `prof` lists [z, radius] or [z, radius, colour of the stretch to the next]. With
 * `loop` the outline closes on itself (a pipe: out along the outside, back along the inside), else it ends on the axis.
 */
export function turned(prof, seg, x, y, col, loop = false, turn = 0.5) {
  const P = new Part(), n = prof.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const p = prof[i], q = prof[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  // (a solid's outline is closed along the axis: that adds nothing to the area)
  const flip = area > 0, cs = Array.from({ length: seg + 1 }, (_, i) => { const a = (i + turn) / seg * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; });
  const at = (p, i) => [x + cs[i][0] * p[1], y + cs[i][1] * p[1], p[0]];
  for (let i = 0; i < (loop ? n : n - 1); i++) {
    const p = prof[i], q = prof[(i + 1) % n], c = p[2] ?? col;
    for (let s = 0; s < seg; s++) {
      const a = at(p, s), b = at(p, s + 1), d = at(q, s + 1), e = at(q, s);
      if (flip) P.quad(a, e, d, b, c); else P.quad(a, b, d, e, c);
    }
  }
  return P.done();
}

/** A solid rod with bevelled ends. */
export function rod(L, r0, r1, z0, z1, x, y, col, seg = L > 1 ? 10 : L ? 6 : 4) {
  const b = Math.min(0.0015, (z1 - z0) * 0.2);
  return turned(L > 1 ? [[z0, 0], [z0, r0 - b], [z0 + b, r0], [z1 - b, r1], [z1, r1 - b], [z1, 0]] : [[z0, 0], [z0, r0], [z1, r1], [z1, 0]], seg, x, y, col);
}

/** An open pipe with bevelled rims, dark inside. Far off its ends are closed a little way in, in the dark. */
export function pipe(L, ro, ri, z0, z1, x, y, col, seg = L > 1 ? 14 : 6, inside = M.hole) {
  if (L > 1) { const b = Math.min(0.0012, (ro - ri) * 0.5); return turned([[z0, ri], [z0, ro - b], [z0 + b, ro], [z1 - b, ro], [z1, ro - b], [z1, ri, inside]], seg, x, y, col, true); }
  if (!L) return rod(0, ro, ro, z0, z1, x, y, col, 4);
  const d = Math.min(0.006, (z1 - z0) * 0.25);
  return turned([[z0 + d, 0, inside], [z0, ro], [z1, ro, inside], [z1 - d, 0]], seg, x, y, col);
}

/** Picatinny rail: a strip with its teeth (the teeth only in hand; nothing far off). */
export function rail(L, z0, z1, x, y, col, w = 0.021, pitch = 0.0145) {
  if (!L) return [];
  if (L < 2) return [block(L, w, 0.007, z0, z1, x, y - 0.0035, col)];
  const P = new Part(), hw = w / 2, n = Math.max(2, Math.round((z1 - z0) / pitch)), step = (z1 - z0) / n, t = step * 0.56;
  const strip = block(2, w * 0.76, 0.006, z0, z1, x, y - 0.0052, col, 0.001);
  _c.set(col);
  for (let i = 0; i < n; i++) {
    const a = z0 + i * step + (step - t) / 2, b = a + t, top = y, low = y - 0.0045, W = hw - 0.0022;
    const r = [[x + hw, low + 0.0008], [x + W, top], [x - W, top], [x - hw, low + 0.0008]].map(([X, Y]) => [X, Y]);
    for (let k = 0; k < 3; k++) P.quad([r[k][0], r[k][1], a], [r[k + 1][0], r[k + 1][1], a], [r[k + 1][0], r[k + 1][1], b], [r[k][0], r[k][1], b], col, k === 1 ? 1.15 : EDGE);
    P.quad([r[0][0], r[0][1], b], [r[1][0], r[1][1], b], [r[2][0], r[2][1], b], [r[3][0], r[3][1], b], col, 0.75); P.quad([r[3][0], r[3][1], a], [r[2][0], r[2][1], a], [r[1][0], r[1][1], a], [r[0][0], r[0][1], a], col, 0.75);
  }
  return [strip, P.done()];
}

/**
 * Slots cut into a flat side (x = `x`, facing `s`) between z0 and z1: `n` of them, `h` high about y, their upper lip in
 * shade, the lower one catching the light, their floor dark. They stand a hair proud of the side.
 */
export function slots(L, x, s, y, h, z0, z1, n, col, fill = 0.72) {
  if (L < 2) return [];
  const P = new Part(), step = (z1 - z0) / n, X = x + s * 0.0006, F = x + s * 0.0008;
  for (let i = 0; i < n; i++) {
    const a = z0 + i * step + step * (1 - fill) / 2, b = a + step * fill, r = Math.min(h * 0.45, (b - a) * 0.3), H = h / 2;
    const ring = (k, u) => [[a + r, -H], [b - r, -H], [b, 0], [b - r, H], [a + r, H], [a, 0]].map(([z, v]) => { const m = (a + b) / 2; return [u, y + v * k, m + (z - m) * (1 - (1 - k) * h / (b - a))]; });
    const o = ring(1, X), q = ring(0.7, F);
    for (let k = 0; k < 6; k++) { const j = (k + 1) % 6, A = o[k], B = o[j], C = q[j], D = q[k]; if (s < 0) P.quad(A, B, C, D, col, k < 3 ? 1.3 : CUT); else P.quad(A, D, C, B, col, k < 3 ? 1.3 : CUT); }
    for (let k = 1; k < 5; k++) if (s < 0) P.face(q[0], q[k], q[k + 1], M.hole); else P.face(q[0], q[k + 1], q[k], M.hole);
  }
  return [P.done()];
}

/** Raised ribs across the top or the sides of a part: `n` bars of `w` × `h` between z0 and z1. */
export function ribs(L, w, h, z0, z1, x, y, n, col, fill = 0.5) {
  if (L < 2) return [];
  const step = (z1 - z0) / n, out = [];
  for (let i = 0; i < n; i++) { const a = z0 + (i + (1 - fill) / 2) * step; out.push(block(1, w, h, a, a + step * fill, x, y, col)); }
  return [join(out)];
}

/** One part of several. */
export function join(parts) {
  let n = 0;
  for (const g of parts) n += g.attributes.position.array.length;
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color']) { const a = new Float32Array(n); let o = 0; for (const p of parts) { a.set(p.attributes[k].array, o); o += p.attributes[k].array.length; } g.setAttribute(k, new THREE.BufferAttribute(a, 3)); }
  for (const p of parts) p.dispose();
  return g;
}

/**
 * Shade in the corners, baked into the colours: a part's underside, and round each of `spots` ([x, y, z, radius,
 * depth]): a magazine in its well, the grip under the receiver, the barrel under its handguard.
 */
export function shade(parts, spots) {
  for (const g of parts) {
    const p = g.attributes.position.array, n = g.attributes.normal.array, c = g.attributes.color.array;
    for (let i = 0; i < p.length; i += 3) {
      let k = 0.9 + 0.1 * n[i + 1];
      for (const s of spots) { const d = Math.hypot(p[i] - s[0], p[i + 1] - s[1], p[i + 2] - s[2]) / s[3]; if (d < 1) k *= 1 - s[4] * (1 - d) * (1 - d * 0.4); }
      c[i] *= k; c[i + 1] *= k; c[i + 2] *= k;
    }
  }
  return parts;
}

/** Moves a part: turned about its own axes (x, then z), then to (x, y, z). */
export function put(g, x, y, z, rx = 0, ry = 0, rz = 0) {
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  return g.translate(x, y, z);
}

/** A pin, knob or turret lying across the gun (along X), `w` wide about x. */
export const cross = (L, r, w, x, y, z, col, seg = 8) => put(rod(L, r, r, -w / 2, w / 2, 0, 0, col, L > 1 ? seg : 5), x, y, z, 0, Math.PI / 2);

/** A knob or turret standing up from (x, y, z), `h` high. */
export const knob = (L, r, h, x, y, z, col, seg = 10) => put(rod(L, r, r * 0.94, 0, h, 0, 0, col, L > 1 ? seg : 5), x, y, z, -Math.PI / 2);

/**
 * A frame: the outline `o` ([x, y] points about (x, y)) with the opening `q` (as many points) right through it, from z0
 * to z1. The rims are bevelled in hand; the walls of the opening are dark.
 */
export function frame(L, o, q, z0, z1, x, y, col, inside = M.rubber, b = 0.0012) {
  if (L < 2) { const half = (l) => l.map((p, i) => (i % 2 ? null : [(p[0] + l[i + 1][0]) / 2, (p[1] + l[i + 1][1]) / 2])).filter(Boolean); o = half(o); q = half(q); }
  const P = new Part(), n = o.length, c = L > 1 ? Math.min(b, (z1 - z0) * 0.25) : 0;
  let area = 0;
  for (let i = 0; i < n; i++) { const p = o[i], r = o[(i + 1) % n]; area += p[0] * r[1] - r[0] * p[1]; }
  const O = area < 0 ? o.slice().reverse() : o, Q = area < 0 ? q.slice().reverse() : q;
  // (the outer rim drawn in towards the opening by the bevel)
  const near = (i, k) => { const p = O[i], r = Q[i], l = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1; return [p[0] + (r[0] - p[0]) * Math.min(0.6, k / l), p[1] + (r[1] - p[1]) * Math.min(0.6, k / l)]; };
  const at = (p, z) => [x + p[0], y + p[1], z];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = O[i], d = O[j], e = Q[i], f = Q[j], a1 = c ? near(i, c) : a, d1 = c ? near(j, c) : d;
    P.quad(at(a, z0 + c), at(d, z0 + c), at(d, z1 - c), at(a, z1 - c), col);
    if (c) { P.quad(at(a1, z0), at(d1, z0), at(d, z0 + c), at(a, z0 + c), col, EDGE); P.quad(at(a, z1 - c), at(d, z1 - c), at(d1, z1), at(a1, z1), col, EDGE); }
    P.quad(at(a1, z1), at(d1, z1), at(f, z1), at(e, z1), col); P.quad(at(a1, z0), at(e, z0), at(f, z0), at(d1, z0), col);
    P.quad(at(e, z0), at(e, z1), at(f, z1), at(f, z0), inside);
  }
  return P.done();
}

/** Outline of a box w × h with its corners cut by `k`, about (x, y). */
export const cut = (w, h, k, x = 0, y = 0) => { const a = w / 2, b = h / 2; return [[a - k, -b], [a, -b + k], [a, b - k], [a - k, b], [-a + k, b], [-a, b - k], [-a, -b + k], [-a + k, -b]].map((p) => [p[0] + x, p[1] + y]); };
/** Outline of a round opening of radius r with as many points as cut() gives, in step with them. */
export const round = (r, x = 0, y = 0) => { const s = Math.PI / 8; return [-3, -1, 1, 3, 5, 7, 9, 11].map((i) => [x + Math.cos(i * s) * r, y + Math.sin(i * s) * r]); };
