import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshGrid } from './mesh-grid.js';

/**
 * Visible battle damage on vehicles.
 *  - Hit marks: every round that strikes a hull leaves a permanent mark where it really landed on the model (a ray
 *    against the hull / turret mesh): rifle pocks of bare metal, autocannon gouges, long bright grooves from
 *    ricochets, dark holes where it went through, soot splashes from HE, HEAT and blown ERA. The size follows the
 *    round (its penetration stands in for the calibre), and an oblique hit stretches the mark along its path.
 *  - Running gear: when the tracks / wheels give out, the track on the side that was hit comes off the hull (its
 *    loop is gone, the road wheels bare) and lies on the ground beside it; a wheeled vehicle loses a wheel.
 * Marks are drawn as one instanced mesh per hull or turret (alpha-tested, no blending), only near the camera.
 */

const AK = { BALL: 0, AP: 1, APFSDS: 2, APHE: 3, HEAT: 4, HE: 5, PROX: 6 };
const OC = { NONE: 0, RICOCHET: 1, NON_PEN: 2, PEN: 3, OVERPEN: 4 };
const HULL_CAP = 56, TURRET_CAP = 28, QUEUE = 64, RAYS_PER_FRAME = 6, DRAW_DIST = 220;
const GRIDS = new Map();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _n = new THREE.Vector3(), _t = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Color(), _o = new THREE.Vector3(), _d = new THREE.Vector3();
const _rot = new THREE.Matrix4(), _sd = new THREE.Vector3();

/** Linear colours of the running-gear parts (kit.js TRACK, cleats, guide horns), as hue ratios: the jitter keeps them. */
const isTrack = (r, g, b) => r > 0.004 && r < 0.05 && Math.abs(g / r - 1) < 0.012 && b / r > 0.72 && b / r < 0.905;

function decalTexture() {
  const N = 64, c = document.createElement('canvas');
  c.width = c.height = N;
  const x = c.getContext('2d'), img = x.createImageData(N, N), d = img.data;
  // a few lobes on the rim so no mark is a clean circle
  const lob = [0.08, 0.05, 0.06, 0.04, 0.07].map((a) => a * (0.6 + Math.random() * 0.8)), ph = lob.map(() => Math.random() * 6.28);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N - 0.5, v = (j + 0.5) / N - 0.5, r = Math.hypot(u, v), a = Math.atan2(v, u);
    let edge = 0.42;
    for (let k = 0; k < lob.length; k++) edge += lob[k] * 0.5 * Math.sin(a * (k + 2) + ph[k]);
    const grain = (Math.sin(i * 12.9898 + j * 78.233) * 43758.5453) % 1;
    const rr = r / edge;
    // a dark pit, a bright torn rim, a dimmer halo of chipped paint
    let l = rr < 0.38 ? 0.22 : rr < 0.62 ? 1.0 : 0.72 - (rr - 0.62) * 0.5;
    l *= 0.88 + 0.12 * Math.abs(grain);
    const o = (j * N + i) * 4;
    d[o] = d[o + 1] = d[o + 2] = Math.max(0, Math.min(255, l * 255));
    d[o + 3] = rr < 1 ? 255 : 0;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export class VehicleScars {
  constructor(game) {
    this.game = game;
    game.scars = this;
    this.mat = null;
    this.quad = new THREE.PlaneGeometry(1, 1);
    // pending marks: vehicle, world hit point, direction, kind, outcome, p0, cos, era, scorch size
    this.qv = new Array(QUEUE).fill(null);
    this.qf = new Float32Array(QUEUE * 12);
    this.qHead = 0; this.qN = 0;
    /** Vehicles carrying marks or broken gear (their marks follow the turret, hide far away). */
    this.list = [];
    this.stats = { marks: 0, rays: 0, missed: 0, dropped: 0, tracks: 0, wheels: 0 };
    // (its shader and picture ready before the first hit)
    if (game.render && game.render.sampleMesh) game.render.sampleMesh(this._marks(1));
  }

  _material() {
    if (this.mat) return this.mat;
    const m = new THREE.MeshLambertMaterial({ map: decalTexture(), alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, depthWrite: false });
    const R = this.game.render;
    this.mat = R && R.setupMaterial ? R.setupMaterial(m) || m : m;
    return this.mat;
  }

  // -------------------------------------------------------------------------------------------- hit marks

  /** A round struck vehicle v at (hx,hy,hz) flying along (dx,dy,dz) (world). Queued; placed on the model shortly. */
  impact(v, hx, hy, hz, dx, dy, dz, kind, outcome, p0, cosT, era) {
    if (!v.visual || !v.visual.hull || v.def.kind === 'ship') return;
    // (no eye to see it: nothing past the draw distance takes a ray)
    const cam = this.game.render && this.game.render.camera;
    if (cam) { const ex = cam.position.x - hx, ez = cam.position.z - hz; if (ex * ex + ez * ez > DRAW_DIST * DRAW_DIST) return; }
    this._push(v, hx, hy, hz, dx, dy, dz, kind, outcome, p0, cosT, era ? 1 : 0, 0);
  }

  /** A blast beside v: a soot splash where it faced the blast. */
  scorch(v, x, y, z, radius, dmg) {
    if (!v.visual || !v.visual.hull || dmg < 25 || v.def.kind === 'ship') return;
    const cx = v.pos.x - x, cy = v.pos.y - y, cz = v.pos.z - z, l = Math.hypot(cx, cy, cz) || 1;
    const h = v.def.half, reach = Math.max(h[0], h[1], h[2]) + radius * 0.5;
    if (l > reach) return;
    const size = Math.min(1.6, 0.35 + dmg * 0.004) * (1 - 0.5 * Math.min(1, l / reach));
    this._push(v, x, y, z, cx / l, cy / l, cz / l, AK.HE, OC.NON_PEN, 0, 1, 0, size);
  }

  _push(v, hx, hy, hz, dx, dy, dz, kind, outcome, p0, cosT, era, scorch) {
    if (this.qN >= QUEUE) { this.stats.dropped++; return; }
    const i = (this.qHead + this.qN++) % QUEUE, f = this.qf, o = i * 12;
    this.qv[i] = v;
    f[o] = hx; f[o + 1] = hy; f[o + 2] = hz; f[o + 3] = dx; f[o + 4] = dy; f[o + 5] = dz;
    f[o + 6] = kind; f[o + 7] = outcome; f[o + 8] = p0; f[o + 9] = cosT; f[o + 10] = era; f[o + 11] = scorch;
  }

  _grid(v, key, mesh) {
    let G = GRIDS.get(key);
    if (!G) { G = new MeshGrid(mesh.geometry); GRIDS.set(key, G); }
    return G;
  }

  /** Puts one queued mark on the model: rays against the hull and the turrets, the nearest surface wins. */
  _place(v, f, o) {
    const vis = v.visual;
    if (!v.alive || !vis.root.visible) return;
    const h = v.def.half, back = Math.max(h[0], h[1], h[2]) * 2 + 1.5;
    // into the vehicle's frame (the visual root follows pos / quat)
    _qi.copy(v.quat).invert();
    _o.set(f[o] - v.pos.x, f[o + 1] - v.pos.y, f[o + 2] - v.pos.z).applyQuaternion(_qi);
    _d.set(f[o + 3], f[o + 4], f[o + 5]).normalize().applyQuaternion(_qi);
    _o.addScaledVector(_d, -back * 0.5);
    let best = 1e9, carrier = -1, bx = 0, by = 0, bz = 0, nx = 0, ny = 0, nz = 0;
    this.stats.rays++;
    const G = this._grid(v, v.def.key + '|hull', vis.hull);
    if (G.ray(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, back * 1.5)) { best = G.t; carrier = 0; bx = _o.x + _d.x * G.t; by = _o.y + _d.y * G.t; bz = _o.z + _d.z * G.t; nx = G.nx; ny = G.ny; nz = G.nz; }
    for (let i = 0; i < vis.mounts.length; i++) {
      const M = vis.mounts[i], tm = M && this._turretMesh(v, i);
      if (!tm || !M.yaw.visible) continue;
      // root frame → the mount's yaw frame (a direct child of the model group)
      _q.copy(M.yaw.quaternion).invert();
      _p.copy(_o).sub(M.yaw.position).applyQuaternion(_q);
      _s.copy(_d).applyQuaternion(_q);
      const T = this._grid(v, v.def.key + '|m' + i, tm);
      if (T.ray(_p.x, _p.y, _p.z, _s.x, _s.y, _s.z, back * 1.5) && T.t < best) {
        best = T.t; carrier = 1 + i; bx = _p.x + _s.x * T.t; by = _p.y + _s.y * T.t; bz = _p.z + _s.z * T.t; nx = T.nx; ny = T.ny; nz = T.nz;
        _s.toArray(this._dl || (this._dl = [0, 0, 0]));
      }
    }
    if (carrier < 0) { this.stats.missed++; return; }
    // the shot direction in the carrier's frame
    if (carrier === 0) _sd.copy(_d); else _sd.fromArray(this._dl);
    const kind = f[o + 6], out = f[o + 7], p0 = f[o + 8], cosT = Math.max(0.2, f[o + 9]), era = f[o + 10], sc = f[o + 11];
    const S = this._scarSet(v, carrier);
    if (!S) return;
    const kin = kind <= AK.APHE;
    if (sc > 0) { this._mark(S, bx, by, bz, nx, ny, nz, _sd, sc, sc, 0.07, 0.065, 0.06); return; }
    const cal = Math.min(0.15, Math.max(0.04, 0.035 + p0 * 0.0002));
    const stretch = 1 / cosT;
    if (era) this._mark(S, bx, by, bz, nx, ny, nz, _sd, 0.55, 0.5, 0.06, 0.055, 0.05);
    if (kind === AK.HEAT) {
      this._mark(S, bx, by, bz, nx, ny, nz, _sd, 0.7, 0.6, 0.055, 0.05, 0.045);
      if (out >= OC.PEN) this._mark(S, bx, by, bz, nx, ny, nz, _sd, 0.07, 0.07, 0.03, 0.028, 0.026);
      return;
    }
    if (kind === AK.HE || kind === AK.PROX) {
      this._mark(S, bx, by, bz, nx, ny, nz, _sd, 0.9 + Math.random() * 0.4, 0.8, 0.06, 0.055, 0.05);
      this._mark(S, bx, by, bz, nx, ny, nz, _sd, 0.16, 0.16, 0.2, 0.19, 0.18);
      return;
    }
    if (kind === AK.APHE && out >= OC.PEN) this._mark(S, bx, by, bz, nx, ny, nz, _sd, 0.4, 0.35, 0.07, 0.065, 0.06);
    if (out === OC.RICOCHET) { this._mark(S, bx, by, bz, nx, ny, nz, _sd, cal * (2.5 + 2.5 * stretch), cal * 0.8, 0.62, 0.6, 0.56); return; }
    if (out >= OC.PEN && kin) { this._mark(S, bx, by, bz, nx, ny, nz, _sd, cal * 1.1 * Math.min(2.2, stretch), cal * 1.1, 0.035, 0.032, 0.03); return; }
    // stopped by the armour: a crater of bright torn metal (a dart leaves a deep, narrow one)
    const k = kind === AK.APFSDS ? 1.25 : 1;
    this._mark(S, bx, by, bz, nx, ny, nz, _sd, cal * k * Math.min(2.5, stretch), cal * k, 0.5, 0.48, 0.45);
  }

  _turretMesh(v, i) {
    const M = v.visual.mounts[i];
    if (!M || v.def.mounts[i].parent !== undefined || v.def.mounts[i].trailer) return null;
    if (M._scarMesh !== undefined) return M._scarMesh;
    let mesh = null;
    for (const c of M.yaw.children) if (c.isMesh && !c.isInstancedMesh && c.geometry && c.geometry.attributes.position) { mesh = c; break; }
    M._scarMesh = mesh;
    return mesh;
  }

  _marks(cap) {
    const im = new THREE.InstancedMesh(this.quad, this._material(), cap);
    im.count = 0; im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false;
    im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    return im;
  }

  /** The mark set of one carrier (0 hull, 1+i mount i's turret). */
  _scarSet(v, carrier) {
    let rec = v._scars;
    if (!rec) {
      rec = v._scars = { sets: [], v };
      this.list.push(rec);
      v._scarSys = this;
    }
    let S = rec.sets[carrier];
    if (!S) {
      const cap = carrier ? TURRET_CAP : HULL_CAP;
      const im = this._marks(cap);
      // (outside the model group: the proxy bake never takes them in; turret marks follow the mount each frame)
      v.visual.root.add(im);
      S = rec.sets[carrier] = { im, cap, next: 0, carrier };
    }
    return S;
  }

  _mark(S, x, y, z, nx, ny, nz, dir, len, wid, r, g, b) {
    _n.set(nx, ny, nz);
    // along the shot as it lies on the surface (any direction for a head-on hit)
    _t.copy(dir).addScaledVector(_n, -dir.dot(_n));
    if (_t.lengthSq() < 1e-4) { _t.set(1, 0, 0).addScaledVector(_n, -_n.x); if (_t.lengthSq() < 1e-4) _t.set(0, 0, 1); }
    _t.normalize();
    if (len === wid) _t.applyAxisAngle(_n, Math.random() * 6.283);
    _b.crossVectors(_n, _t);
    _rot.makeBasis(_t, _b, _n);
    _q.setFromRotationMatrix(_rot);
    _p.set(x + nx * 0.006, y + ny * 0.006, z + nz * 0.006);
    _s.set(len, wid, 1);
    _m.compose(_p, _q, _s);
    const i = S.next;
    S.next = (i + 1) % S.cap;
    S.im.setMatrixAt(i, _m);
    const j = 0.9 + Math.random() * 0.2;
    S.im.setColorAt(i, _c.setRGB(r * j, g * j, b * j));
    if (S.im.count < S.cap) S.im.count = Math.max(S.im.count, i + 1);
    S.im.instanceMatrix.needsUpdate = true;
    S.im.instanceColor.needsUpdate = true;
    this.stats.marks++;
  }

  // -------------------------------------------------------------------------------------------- running gear

  /** The tracks / wheels of v gave out; side +1 left / −1 right (body frame). */
  gearBroken(v, side) {
    const vis = v.visual;
    if (!vis || !vis.hull || v._gear || v.def.kind !== 'ground') return;
    const def = v.def;
    let tx = 0;
    for (const w of def.wheels || []) tx = Math.max(tx, Math.abs(w.pos ? w.pos[0] : w.x || 0));
    if (def.maxSteer === 0 && tx > 0 && this._throwTrack(v, side, tx)) { this.stats.tracks++; return; }
    if (vis.wheels && def.wheels && def.wheels.length) {
      const pick = [];
      for (let i = 0; i < def.wheels.length; i++) { const x = def.wheels[i].pos[0]; if (x * side > 0) pick.push(i); }
      if (!pick.length) return;
      v._wheelGone = pick[(Math.random() * pick.length) | 0];
      v._wheelSig = NaN; v._proxySig = NaN;
      v._gear = { wheel: true };
      this.stats.wheels++;
    }
  }

  _throwTrack(v, side, tx) {
    const vis = v.visual, geo = vis.hull.geometry, P = geo.attributes.position, C = geo.attributes.color;
    if (!C || geo.index) return false;
    const pa = /** @type {Float32Array} */ (P.array), ca = /** @type {Float32Array} */ (C.array);
    const saved = [], tris = [];
    let z0 = 1e9, z1 = -1e9, yLow = 1e9;
    for (let t = 0; t < P.count / 3; t++) {
      const o = t * 9;
      const r = ca[o], g = ca[o + 1], b = ca[o + 2];
      if (!isTrack(r, g, b)) continue;
      const x0 = pa[o] * side, x1 = pa[o + 3] * side, x2 = pa[o + 6] * side;
      if (x0 < tx - 0.5 || x1 < tx - 0.5 || x2 < tx - 0.5 || x0 > tx + 0.5 || x1 > tx + 0.5 || x2 > tx + 0.5) continue;
      tris.push(t);
      for (let k = 0; k < 9; k++) saved.push(pa[o + k]);
      for (let k = 0; k < 3; k++) { const z = pa[o + k * 3 + 2], y = pa[o + k * 3 + 1]; if (z < z0) z0 = z; if (z > z1) z1 = z; if (y < yLow) yLow = y; }
    }
    if (tris.length < 12) return false;
    // the loop leaves the hull (its triangles collapse to points)
    for (const t of tris) { const o = t * 9; for (let k = 3; k < 9; k += 3) { pa[o + k] = pa[o]; pa[o + k + 1] = pa[o + 1]; pa[o + k + 2] = pa[o + 2]; } }
    P.needsUpdate = true;
    // ... and lies on the ground beside the bare road wheels, run off behind it
    const strip = this._trackStrip(z1 - z0 + 2.2, 0.5);
    const mesh = new THREE.Mesh(strip, vis.material);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.position.set(side * (tx + 0.42), yLow + 0.015, z1 + 0.2);
    mesh.rotation.y = side * 0.05;
    vis.root.add(mesh);
    v._gear = { tris, saved, mesh };
    v._proxySig = NaN;
    if (!v._scars) { v._scars = { sets: [], v }; this.list.push(v._scars); v._scarSys = this; }
    return true;
  }

  /** A run of track shoes, laid out from z = 0 back to −len with a slight wander. */
  _trackStrip(len, w) {
    const parts = [], col = new THREE.Color(0x2c2c29), cleat = new THREE.Color(0x24241f);
    let x = 0, a = 0;
    for (let z = 0; z > -len; z -= 0.18) {
      a += (Math.random() - 0.5) * 0.05; x += Math.sin(a) * 0.18;
      const lift = z < -len + 0.9 ? Math.max(0, (-len + 0.9 - z)) * 0.15 : 0;
      for (const [W, H, D, y, c] of [[w, 0.05, 0.16, 0.025, col], [w * 0.96, 0.035, 0.05, 0.06, cleat]]) {
        const g = new THREE.BoxGeometry(W, H, D);
        g.rotateY(a); g.rotateX(lift);
        g.translate(x, y + lift * 0.3, z);
        const n = g.attributes.position.count, cc = new Float32Array(n * 3), j = 0.93 + Math.random() * 0.12;
        for (let i = 0; i < n; i++) { cc[i * 3] = c.r * j; cc[i * 3 + 1] = c.g * j; cc[i * 3 + 2] = c.b * j; }
        g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
        g.deleteAttribute('uv');
        parts.push(g);
      }
    }
    const out = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    return out;
  }

  /** Puts the running gear back (repaired). */
  _fixGear(v) {
    const G = v._gear;
    if (!G) return;
    v._gear = null;
    if (G.wheel) { v._wheelGone = -1; v._wheelSig = NaN; }
    if (G.tris) {
      const P = v.visual.hull.geometry.attributes.position, pa = /** @type {Float32Array} */ (P.array);
      for (let q = 0; q < G.tris.length; q++) { const o = G.tris[q] * 9; for (let k = 0; k < 9; k++) pa[o + k] = G.saved[q * 9 + k]; }
      P.needsUpdate = true;
    }
    if (G.mesh) { G.mesh.removeFromParent(); G.mesh.geometry.dispose(); }
    v._proxySig = NaN;
  }

  /** Vehicle reset (respawned / re-pooled): a clean hull again. */
  clear(v) {
    this._fixGear(v);
    const rec = v._scars;
    if (!rec) return;
    for (const S of rec.sets) if (S) { S.im.removeFromParent(); S.im.dispose(); }
    v._scars = null;
    const i = this.list.indexOf(rec);
    if (i >= 0) { this.list[i] = this.list[this.list.length - 1]; this.list.pop(); }
  }

  update() {
    // place a few queued marks
    for (let n = 0; n < RAYS_PER_FRAME && this.qN > 0; n++) {
      const i = this.qHead, v = this.qv[i];
      this.qv[i] = null;
      this.qHead = (i + 1) % QUEUE; this.qN--;
      if (v) this._place(v, this.qf, i * 12);
    }
    const cam = this.game.render && this.game.render.camera, vd = this.game.vdmg;
    for (let k = 0; k < this.list.length; k++) {
      const rec = this.list[k], v = rec.v;
      // the track or wheel back on after a repair
      if (v._gear && vd && v.alive && vd.state(v).worst(2) > 0) this._fixGear(v);
      const far = cam ? (cam.position.x - v.pos.x) ** 2 + (cam.position.z - v.pos.z) ** 2 > DRAW_DIST * DRAW_DIST : false;
      for (const S of rec.sets) {
        if (!S) continue;
        S.im.visible = !far;
        if (S.carrier && !far) {
          const M = v.visual.mounts[S.carrier - 1];
          if (M) { S.im.position.copy(M.yaw.position); S.im.quaternion.copy(M.yaw.quaternion); S.im.visible = M.yaw.visible; }
        }
      }
    }
  }
}
