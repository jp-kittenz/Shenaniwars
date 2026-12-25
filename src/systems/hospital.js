import { settle } from '../core/shape.ts';
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { sidearmIdx } from './downed.js';
import { VEHICLE_DEFS } from '../entities/vehicle-defs.js';
import { buildVehicleVisual } from '../entities/vehicle-visual.js';
import { WEAPONS } from '../entities/weapons.js';
import { NCU_ACT, NCU_SEAT_Y } from '../entities/soldier-rig.js';
import { PALETTES } from '../world/buildings.js';
import { factionOf } from '../core/manifests.ts';

/**
 * Organic Anatomy System — the FIELD HOSPITALS and the medevac loop.
 *
 *  - Each side has a field hospital on a lawn inside its base (world/base.js reserves it): rows of ridge tents in the
 *    side's building colours on a corridor spine (red crosses on the roofs), wards with cots, IV stands and supply
 *    tables inside, office tents with desks, an admin canopy, a triage canopy with the casualties' benches,
 *    containers and generators, a concrete HELIPAD beside it with its markings and a windsock, and the stands of its
 *    five ambulances (driven by their NCU drivers, VeOp Amb.: vehicle-orchestrator ctlMedevac, medical.js).
 *  - Its STAFF are NCUs (non-combat units): real soldiers on the battlefield — they wear the medical corps kit, can be
 *    shot, wounded and taken prisoner — whose behaviour is cut down to their job. Each runs a small state machine:
 *    roam the hospital, sit at a desk, type on a laptop, check documents at the ward doors, do a round of a ward, tend the waiting (and any
 *    downed man of their side close by), and, when the medevac is down, help the casualties to it (an arm round a
 *    walking man, a fireman's carry for the rest). An enemy close by and they put their hands up.
 *  - Casualties (pow = 3: out of the fight; nobody targets them): an amputee who stopped fighting, every man alive with
 *    an extreme loss. They walk in (or are brought in from far away) and wait on the triage benches.
 *  - The MEDEVAC is the side's own transport helicopter type — a copy for this job, not one of the base's (the base
 *    roster is untouched). It waits far off the island with its NCU pilot; with 5 casualties waiting it flies in facing
 *    the base, lands on the pad, the staff bring them aboard, and it flies them out. Evacuated men respawn later than
 *    a man killed in the field (EVAC_DELAY). Kill the pilot and it goes down.
 *  - The fight-or-stop choice for a lost arm (a bot decides; the player is asked: condition-hud.js). STOP hands the
 *    player's body to an NPC that goes through the hospital, the camera pulls up over it, and he redeploys.
 */
const N_WAIT = 5, EVAC_DELAY = 30, WALK_MAX = 150, PILOT_REPLACE = 60;
/** The NCU staff of each side's hospital (game.js musters them; soldier.ncu = index + 1). kit: PMC kit pieces (soldier-model). */
const DOCTOR = { kind: 'DOCTOR', callsign: 'Dr.', kit: 16, speed: 1.35, jobs: { ward: 4, docs: 3, tend: 3, sit: 2, roam: 1 } };
const NURSE = { kind: 'NURSE', callsign: 'Nurse', kit: 16, speed: 1.45, jobs: { ward: 5, tend: 4, docs: 2, type: 1, roam: 1 } };
const ORDERLY = { kind: 'ORDERLY', callsign: 'Ord.', kit: 18, speed: 1.55, escort: true, jobs: { roam: 3, stand: 2, ward: 2, tend: 2, docs: 1 } };
const CLERK = { kind: 'CLERK', callsign: 'Clerk', kit: 2, speed: 1.3, jobs: { type: 6, sit: 3, docs: 2, roam: 1 } };
const rep = (n, d) => Array.from({ length: n }, () => d);
/** Twenty staff (3 doctors, 7 nurses, 6 orderlies, 4 clerks), then the medevac pilot. */
export const NCU_STAFF = [...rep(3, DOCTOR), ...rep(7, NURSE), ...rep(6, ORDERLY), ...rep(4, CLERK),
  { kind: 'PILOT', callsign: 'Medevac Plt.', kit: 0, speed: 1.4, jobs: {} }];
const PILOT_K = NCU_STAFF.length - 1;
/** Medevac airframe per faction: the side's transport helicopter (copied, never taken from the base roster). */
const MEDEVAC = { torsa: 'transportheli', pampalona: 'phut60' };
const CRASH_DEF = { ...WEAPONS.howitzer, name: 'MEDEVAC CRASH', damage: 320, radius: 9 };
const HS = { IDLE: 0, INBOUND: 1, APPROACH: 2, DESCEND: 3, LANDED: 4, CLIMB: 5, OUTBOUND: 6, CRASH: 7 };
const PAD_U = 46, PAD_V = 4;
/** Closed tents (local u, v, size along u, along v, ridge axis): the corridor spine and the wards on both sides. */
const TENTS = [];
TENTS.push({ u: 0, v: 0, su: 42, sv: 3.2, axis: 'u', wall: 1.6, ridge: 2.7, cross: true });
for (let i = 0; i < 7; i++) {
  const u = -18 + i * 6;
  TENTS.push({ u, v: 7, su: 4.8, sv: 10.8, axis: 'v', wall: 1.7, ridge: 3.2, cross: i === 1 || i === 4, door: 1, office: i === 0 || i === 6 });
  TENTS.push({ u, v: -7, su: 4.8, sv: 10.8, axis: 'v', wall: 1.7, ridge: 3.2, cross: i === 2 || i === 5, door: -1, office: i === 3 });
}
/** Inside a ward (tent-local: a along the ridge, + toward its door; b across): the cots, the office desks. */
const COT_A = [-4.2, -1.8, 0.6], COT_B = 1.75, DESK_A = [-3.4, -0.8];
/** The walkway round the tent block (cyclic), the staff's routes. */
const RING = [[0, 14.2], [24.6, 14.2], [24.6, 0], [24.6, -14.6], [0, -14.6], [-24.6, -14.6], [-24.6, 0], [-24.6, 14.2]];
const _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _c = new THREE.Color();
const _ids = new Int32Array(256);

export class Hospital {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.sites = [];
    this.stats = { admitted: 0, walked: 0, stretchered: 0, flights: 0, evacuated: 0, reformedPistol: 0, reformedVehicle: 0, surrendered: 0, playerHandoffs: 0, playerKeep: 0, crashes: 0, staffCaptured: 0, staffTended: 0, jobs: 0 };
    const g = game, bases = g.map && g.map.bases;
    if (!bases) return;
    for (let t = 0; t < bases.length && t < 2; t++) {
      const site = this._place(t);
      if (site) this.sites.push(site);
    }
    if (g.render && g.render.scene) this._build(g.render.scene);
    settle(this, [], ['_used']);
  }

  // ------------------------------------------------------------------------------------------ site

  _place(team) {
    const g = this.game, base = g.map.bases[team], f = g.capture.flags[base.flag], T = g.map.terrain, nav = g.nav;
    // its lawn inside the base (world/base.js reserves it, with the ambulance stands)
    const hb = base.hospital;
    const best = hb ? { x: hb.x, z: hb.z, y: T.height(hb.x, hb.z), yaw: hb.yaw } : { x: f.x + 60, z: f.z + 60, y: T.height(f.x + 60, f.z + 60), yaw: Math.atan2(-60, -60) };
    const c = Math.cos(best.yaw), s = Math.sin(best.yaw);
    const L = (u, v) => ({ x: best.x + u * c + v * s, z: best.z - u * s + v * c, u, v });
    const fac = CONFIG.teams[team] ? CONFIG.teams[team].faction : 'pampalona';
    const key = MEDEVAC[fac] && VEHICLE_DEFS[MEDEVAC[fac]] ? MEDEVAC[fac] : Object.keys(VEHICLE_DEFS).find((k) => VEHICLE_DEFS[k].type === 'transportheli' && VEHICLE_DEFS[k].faction === fac) || 'transportheli';
    const site = {
      team, x: best.x, z: best.z, y: best.y, yaw: best.yaw, c, s, L,
      seats: [], wait: [], queue: [], staff: [], downNear: [], ncu: null, waiting: 0, flightT: 0, pilotReady: 0, threatT: 0, enemyNear: false,
      ring: RING.map(([u, v]) => L(u, v)), entry: L(0, 27), unload: L(3, 26.5), ambWait: L(30, 28.5),
      pad: L(PAD_U, PAD_V), door: L(PAD_U - 2.6, PAD_V + 0.4), padGate: L(30, 9),
      posts: [], docs: [], roams: [], cots: [], doors: [], heliKey: key, heli: null,
    };
    // the casualties: benches under the triage canopy, standing room in front of it
    for (let k = 0; k < N_WAIT; k++) site.seats.push(L(6.2 + k * 1.55, 17.6));
    for (let k = 0; k < 10; k++) site.wait.push(L(6 + (k % 5) * 1.7, 15.2 - Math.floor(k / 5) * 1.0));
    // staff posts: chairs (sit / type) under the admin and triage canopies
    site.posts.push({ kind: 'type', ...L(-14.5, 18.9), face: 0, busy: -1 }, { kind: 'type', ...L(-11.5, 18.9), face: 0, busy: -1 },
      { kind: 'sit', ...L(-8.5, 18.9), face: 0, busy: -1 }, { kind: 'sit', ...L(13.2, 21.3), face: Math.PI, busy: -1 }, { kind: 'type', ...L(16.0, 21.3), face: Math.PI, busy: -1 });
    // the wards: their doors (outside / inside), cots with a bedside spot, and the office tents' desks
    for (let ti = 0; ti < TENTS.length; ti++) {
      const t = TENTS[ti];
      if (!t.door) { site.doors.push(null); continue; }
      const A = (a, b) => L(t.u + b, t.v + t.door * a), hl = t.sv / 2;
      site.doors.push({ ti, out: A(hl + 1.0, 0), in: A(hl - 1.0, 0) });
      if (t.office) {
        for (const a of DESK_A) for (const sd of [-1, 1]) site.posts.push({ kind: a < -2 ? 'type' : 'sit', ...A(a, sd * 1.0), face: sd * Math.PI / 2, busy: -1, tent: ti });
        continue;
      }
      for (const a of COT_A) for (const sd of [-1, 1]) {
        const bed = A(a, sd * COT_B), side = A(a, sd * 0.85);
        site.cots.push({ ...bed, side, face: sd * Math.PI / 2, tent: ti, busy: -1 });
      }
      // documents at the ward door (outside, facing in)
      site.docs.push({ ...A(hl + 0.9, 0.9), face: t.door > 0 ? Math.PI : 0 });
    }
    site.docs.push({ ...L(-22.6, 0), face: Math.PI / 2 }, { ...L(22.6, 0), face: -Math.PI / 2 });
    // roaming points: the yard, the walkway, the containers, the pad's edge
    for (const [u, v] of [[-20, 16], [-4, 16], [4, 23], [20, 16], [-24.6, 8], [24.6, -8], [-10, -15.5], [10, -15.5], [33, 8], [-2, 24]]) site.roams.push(L(u, v));
    // vehicles and the AI plan round the tent block (the yard stays open: the casualties walk in to it)
    if (nav && nav.setDyn) {
      nav.setDyn(`hospital${team}`, best.x, best.z, best.yaw, 23, 13.6);
      // (men on foot too, the canvas and no more: planned through the tents they pushed against the walls for good)
      nav.setDyn(`hospital${team}:foot`, best.x, best.z, best.yaw, 0, 0, Infinity, 21.6, 13);
    }
    site.heli = { state: HS.IDLE, x: 0, y: -999, z: 0, yaw: 0, pitch: 0, roll: 0, v: 0, vy: 0, spin: 0, t: 0, aboard: 0, sx: 0, sz: 0, crew: false };
    // far off the island, beyond the base: where the medevac waits between flights
    const half = T.seaHalf || T.half || 1200, dl = Math.hypot(f.x, f.z) || 1;
    site.heli.sx = f.x / dl * (half + 250); site.heli.sz = f.z / dl * (half + 250);
    return site;
  }

  // ------------------------------------------------------------------------------------------ meshes

  _build(scene) {
    const g = this.game, T = g.map.terrain;
    const pos = [], nrm = [], col = [];
    const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();
    const tri = (A, B, C, hex, k = 1) => {
      _a.subVectors(B, A); _b.subVectors(C, A); _n.crossVectors(_a, _b).normalize();
      if (_n.y < -0.2) _n.negate();
      _c.setHex(hex).multiplyScalar(k);
      for (const P of [A, B, C]) { pos.push(P.x, P.y, P.z); nrm.push(_n.x, _n.y, _n.z); col.push(_c.r, _c.g, _c.b); }
    };
    const V = () => new THREE.Vector3();
    const P4 = [V(), V(), V(), V()];
    const quad = (A, B, C, D, hex, k) => { tri(A, B, C, hex, k); tri(A, C, D, hex, k); };
    const bg = new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), bp = bg.attributes.position.array, bn = bg.attributes.normal.array;
    const nm = new THREE.Matrix3();
    // a box at world (x, y, z), turned by yaw (and pitch about its own x)
    const box = (x, y, z, sx, sy, sz, yaw, hex, k = 1, pitch = 0) => {
      _q.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ'));
      _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
      nm.getNormalMatrix(_m);
      _c.setHex(hex).multiplyScalar(k);
      for (let i = 0; i < bp.length; i += 3) {
        _p.set(bp[i], bp[i + 1], bp[i + 2]).applyMatrix4(_m); pos.push(_p.x, _p.y, _p.z);
        _s.set(bn[i], bn[i + 1], bn[i + 2]).applyMatrix3(nm).normalize(); nrm.push(_s.x, _s.y, _s.z);
        col.push(_c.r, _c.g, _c.b);
      }
    };
    const WHITE = 0xe9e6dc, RED = 0xc42a22, from = [];
    for (const st of this.sites) {
      from.push(pos.length);
      const { c, s } = st;
      // canvas in the side's building colours (its base's walls, roofs and trim)
      const fm = factionOf(st.team), pal = (PALETTES[fm && fm.buildingStyle] || PALETTES.torsa)[0];
      const OLIVE = pal.wall, ROOF = pal.roof, DARK = pal.trim;
      const W = (u, v, y, out) => out.set(st.x + u * c + v * s, y, st.z - u * s + v * c);
      const H = (u, v) => T.height(st.x + u * c + v * s, st.z - u * s + v * c);
      // site-local box: centre (u, y, v), size (su, sy, sv), extra yaw
      const lbox = (u, y, v, su, sy, sv, hex, k = 1, yaw = 0, pitch = 0) => { W(u, v, y, _p); box(_p.x, _p.y, _p.z, su, sy, sv, st.yaw + yaw, hex, k, pitch); };
      const hash = (n) => (Math.sin(n * 12.9898 + st.team * 78.233) * 43758.5453) % 1;
      // --- the tents: walls, gables, two roof slopes on a ridge, door flaps, screened windows, roof seams, red crosses
      for (let ti = 0; ti < TENTS.length; ti++) {
        const t = TENTS[ti], k = 0.9 + 0.14 * Math.abs(hash(ti + 1));
        const alongU = t.axis === 'u', len = alongU ? t.su : t.sv, wid = alongU ? t.sv : t.su;
        // (a along the ridge, b across) → site u, v
        const UV = (a, b) => alongU ? [t.u + a, t.v + b] : [t.u + b, t.v + a];
        let y0 = 1e9;
        for (const [a, b] of [[-len / 2, -wid / 2], [len / 2, -wid / 2], [len / 2, wid / 2], [-len / 2, wid / 2], [0, 0]]) { const [u, v] = UV(a, b); y0 = Math.min(y0, H(u, v)); }
        t.y0 = y0;
        const P = (a, b, y, out) => { const [u, v] = UV(a, b); return W(u, v, y0 + y, out); };
        const hw = wid / 2, hl = len / 2, wh = t.wall, rh = t.ridge, sink = -0.6;
        // long walls
        for (const sd of [-1, 1]) quad(P(-hl, sd * hw, sink, P4[0]), P(hl, sd * hw, sink, P4[1]), P(hl, sd * hw, wh, P4[2]), P(-hl, sd * hw, wh, P4[3]), OLIVE, k * 0.95);
        // gables (rectangle + triangle)
        for (const sa of [-1, 1]) {
          quad(P(sa * hl, -hw, sink, P4[0]), P(sa * hl, hw, sink, P4[1]), P(sa * hl, hw, wh, P4[2]), P(sa * hl, -hw, wh, P4[3]), OLIVE, k * 0.9);
          tri(P(sa * hl, -hw, wh, P4[0]), P(sa * hl, hw, wh, P4[1]), P(sa * hl, 0, rh, P4[2]), OLIVE, k * 0.9);
        }
        // roof slopes (an overhang at the eaves and the ends)
        const oh = 0.3, ev = 0.18;
        for (const sd of [-1, 1]) quad(P(-hl - oh, sd * (hw + ev), wh - 0.1, P4[0]), P(hl + oh, sd * (hw + ev), wh - 0.1, P4[1]), P(hl + oh, 0, rh + 0.02, P4[2]), P(-hl - oh, 0, rh + 0.02, P4[3]), ROOF, k);
        // seams across the roof (the tent's frame arches), and the ridge line
        for (let a = -hl + 1.8; a < hl - 0.5; a += 2.4) for (const sd of [-1, 1]) quad(P(a - 0.06, sd * (hw + ev), wh - 0.08, P4[0]), P(a + 0.06, sd * (hw + ev), wh - 0.08, P4[1]), P(a + 0.06, 0, rh + 0.05, P4[2]), P(a - 0.06, 0, rh + 0.05, P4[3]), DARK, k);
        quad(P(-hl - oh, -0.08, rh + 0.06, P4[0]), P(hl + oh, -0.08, rh + 0.06, P4[1]), P(hl + oh, 0.08, rh + 0.06, P4[2]), P(-hl - oh, 0.08, rh + 0.06, P4[3]), DARK, 1);
        // screened windows along the long walls
        for (let a = -hl + 1.6; a < hl - 1; a += 2.4) for (const sd of [-1, 1]) {
          const b = sd * (hw + 0.03);
          quad(P(a - 0.45, b, 0.75, P4[0]), P(a + 0.45, b, 0.75, P4[1]), P(a + 0.45, b, 1.3, P4[2]), P(a - 0.45, b, 1.3, P4[3]), 0x2e3324, 1);
        }
        // the door flap at the outer end of a ward, rolled up over it
        if (t.door) {
          const a = t.door * (hl + 0.03);
          quad(P(a, -0.7, 0, P4[0]), P(a, 0.7, 0, P4[1]), P(a, 0.7, 1.9, P4[2]), P(a, -0.7, 1.9, P4[3]), 0x24271b, 1);
          const [u, v] = UV(t.door * (hl + 0.12), 0); lbox(u, y0 + 2.0, v, alongU ? 0.25 : 1.6, 0.22, alongU ? 1.6 : 0.25, DARK, 1);
          // inside: a plank floor, a lamp under the ridge, and the ward's cots (or the office's desks: posts below)
          quad(P(-hl + 0.05, -hw + 0.05, 0.04, P4[0]), P(hl - 0.05, -hw + 0.05, 0.04, P4[1]), P(hl - 0.05, hw - 0.05, 0.04, P4[2]), P(-hl + 0.05, hw - 0.05, 0.04, P4[3]), 0x6b604c, k);
          for (const a of [-2.6, 1.6]) { const [lu, lv] = UV(a, 0); lbox(lu, y0 + 2.75, lv, 0.04, 0.5, 0.04, 0x2a2a28); lbox(lu, y0 + 2.45, lv, 0.22, 0.12, 0.22, 0xfff0c8, 1.25); }
          const IN = (a, b) => UV(a * t.door, b);
          if (!t.office) {
            for (const a of COT_A) for (const sd of [-1, 1]) {
              const [cu, cv] = IN(a, sd * COT_B), [hu, hv] = IN(a - 0.75, sd * COT_B), [iu, iv] = IN(a - 1.05, sd * (COT_B + 0.45));
              lbox(cu, y0 + 0.42, cv, 0.78, 0.07, 1.95, 0x5a5f4a, 1);
              for (const da of [-0.85, 0.85]) for (const db of [-0.33, 0.33]) { const [lu, lv] = IN(a + da, sd * COT_B + db); lbox(lu, y0 + 0.21, lv, 0.04, 0.42, 0.04, 0x2d2f2a); }
              { const [bu, bv] = IN(a + 0.2, sd * COT_B); lbox(bu, y0 + 0.48, bv, 0.72, 0.06, 1.4, [0x7d8a74, 0x6f7f86, 0x8a8170][(ti + (a > 0 ? 1 : 0)) % 3], 1); }
              lbox(hu, y0 + 0.5, hv, 0.6, 0.09, 0.32, WHITE, 0.95);
              lbox(iu, y0 + 0.85, iv, 0.03, 1.7, 0.03, 0xb8bcbe); lbox(iu, y0 + 1.6, iv, 0.14, 0.22, 0.05, 0xd5e7ea, 1.1);
            }
            // the ward's supply table by the door: boxes and a kit bag
            const [tu, tv] = IN(3.7, -1.75);
            lbox(tu, y0 + 0.37, tv, 0.6, 0.74, 1.2, 0x6e5a40, 0.9);
            lbox(tu, y0 + 0.82, tv - 0.25 * t.door, 0.35, 0.16, 0.3, WHITE, 0.9); lbox(tu, y0 + 0.8, tv + 0.28 * t.door, 0.4, 0.12, 0.35, 0x3f5a46, 1);
            const [ku, kv] = IN(3.9, 1.8); lbox(ku, y0 + 0.18, kv, 0.5, 0.36, 0.7, 0x4b5240, 1);
          } else {
            // the office: filing cabinets at the back, a map board
            const [fu, fv] = IN(-4.9, -1.5), [gu, gv] = IN(-4.9, 1.5), [mu, mv] = IN(-5.3, 0);
            lbox(fu, y0 + 0.65, fv, 0.5, 1.3, 0.6, 0x55595e); lbox(gu, y0 + 0.65, gv, 0.5, 1.3, 0.6, 0x55595e);
            lbox(mu, y0 + 1.35, mv, alongU ? 0.04 : 1.4, 0.95, alongU ? 1.4 : 0.04, 0xd9d2b8, 1);
          }
        }
        // a red cross on the roof: a white panel on each slope
        if (t.cross) for (const sd of [-1, 1]) {
          const R = (a, f, out) => P(a, sd * (hw + ev) * (1 - f), wh - 0.1 + (rh + 0.02 - wh + 0.1) * f + 0.04, out);
          quad(R(-1.3, 0.12, P4[0]), R(1.3, 0.12, P4[1]), R(1.3, 0.9, P4[2]), R(-1.3, 0.9, P4[3]), WHITE, 1);
          const R2 = (a, f, out) => { R(a, f, out); out.y += 0.03; return out; };
          quad(R2(-0.3, 0.2, P4[0]), R2(0.3, 0.2, P4[1]), R2(0.3, 0.82, P4[2]), R2(-0.3, 0.82, P4[3]), RED, 1);
          quad(R2(-0.95, 0.42, P4[0]), R2(0.95, 0.42, P4[1]), R2(0.95, 0.6, P4[2]), R2(-0.95, 0.6, P4[3]), RED, 1);
        }
      }
      // --- open canopies (admin, triage): a fly on poles
      const canopy = (cu, cv, su, sv, hex) => {
        const y0 = Math.max(H(cu - su / 2, cv - sv / 2), H(cu + su / 2, cv + sv / 2), H(cu, cv));
        const P = (u, v, y, out) => W(cu + u, cv + v, y0 + y, out);
        for (const sd of [-1, 1]) quad(P(-su / 2, sd * sv / 2, 2.35, P4[0]), P(su / 2, sd * sv / 2, 2.35, P4[1]), P(su / 2, 0, 2.9, P4[2]), P(-su / 2, 0, 2.9, P4[3]), hex, 1);
        for (const sa of [-1, 1]) tri(P(sa * su / 2, -sv / 2, 2.35, P4[0]), P(sa * su / 2, sv / 2, 2.35, P4[1]), P(sa * su / 2, 0, 2.9, P4[2]), hex, 0.85);
        for (let u = -su / 2; u <= su / 2 + 0.01; u += su / 2) for (const sd of [-1, 1]) lbox(cu + u, y0 + 1.15, cv + sd * sv / 2, 0.07, 2.4, 0.07, 0x4a4a3e);
        return y0;
      };
      const ya = canopy(-11.5, 19.6, 10, 5.4, ROOF);
      const yt = canopy(11, 19.2, 11, 6.6, ROOF);
      // desks, chairs, laptops, papers, a radio, a stretcher
      const desk = (u, v, y0, face, laptop, papers) => {
        const fu = Math.sin(face), fv = Math.cos(face);         // facing (local)
        const du = u + fu * 0.62, dv = v + fv * 0.62;           // the desk in front of the chair
        lbox(du, y0 + 0.74, dv, 1.4, 0.05, 0.7, 0x6e5a40, 1, face);
        for (const a of [-0.62, 0.62]) for (const b of [-0.28, 0.28]) lbox(du + Math.cos(face) * a + fu * b, y0 + 0.36, dv - Math.sin(face) * a + fv * b, 0.05, 0.72, 0.05, 0x3a3a36);
        // the chair
        lbox(u, y0 + 0.44, v, 0.44, 0.05, 0.44, 0x2f3230, 1, face);
        lbox(u - fu * 0.21, y0 + 0.7, v - fv * 0.21, 0.44, 0.48, 0.04, 0x2f3230, 1, face);
        for (const a of [-0.18, 0.18]) for (const b of [-0.18, 0.18]) lbox(u + Math.cos(face) * a + fu * b, y0 + 0.21, v - Math.sin(face) * a + fv * b, 0.03, 0.44, 0.03, 0x222);
        if (laptop) {
          lbox(du - fu * 0.08, y0 + 0.775, dv - fv * 0.08, 0.36, 0.02, 0.25, 0x1e2124, 1, face);
          lbox(du + fu * 0.05, y0 + 0.88, dv + fv * 0.05, 0.36, 0.23, 0.015, 0x1e2124, 1, face, -0.25);
          lbox(du + fu * 0.04, y0 + 0.88, dv + fv * 0.04, 0.32, 0.19, 0.012, 0x7ea3bd, 1.15, face, -0.25);
        }
        if (papers) for (let k = 0; k < 3; k++) lbox(du + Math.cos(face) * (0.35 - k * 0.12), y0 + 0.78 + k * 0.012, dv - Math.sin(face) * (0.35 - k * 0.12), 0.22, 0.02, 0.3, WHITE, 0.95 - k * 0.04, face + k * 0.2);
        else lbox(du - Math.cos(face) * 0.45, y0 + 0.8, dv + Math.sin(face) * 0.45, 0.2, 0.08, 0.28, WHITE, 0.95, face + 0.3);
      };
      for (const p of st.posts) { const y0 = p.tent !== undefined ? TENTS[p.tent].y0 + 0.04 : p.v > 0 && p.u < 0 ? ya : yt; p.y0 = y0; desk(p.u, p.v, y0, p.face, p.kind === 'type', p.kind === 'sit'); }
      lbox(-6.6, ya + 0.95, 20.2, 0.3, 0.2, 0.18, 0x2b2f28);       // the radio
      lbox(-6.6, ya + 0.42, 20.2, 0.8, 0.84, 0.5, 0x5a5440);       // on a crate
      lbox(14.5, yt + 0.62, 17.2, 0.6, 0.06, 2.0, 0x55623f);       // the stretcher on its trestles
      for (const b of [-0.8, 0.8]) lbox(14.5, yt + 0.3, 17.2 + b, 0.55, 0.6, 0.05, 0x3a3a36);
      // the triage benches (five seats)
      lbox(6.2 + 2 * 1.55, yt + 0.42, 17.75, N_WAIT * 1.55 + 0.4, 0.06, 0.42, 0x6e5a40);
      for (let k = 0; k <= N_WAIT; k += 1) lbox(6.2 - 0.78 + k * 1.55, yt + 0.21, 17.75, 0.06, 0.42, 0.38, 0x3a3a36);
      for (const p of st.seats) p.y0 = yt;
      for (const p of st.wait) p.y0 = H(p.u, p.v);
      // --- containers, generators, a water tank at the back; parked vehicles at the side of the yard
      for (const [u, k] of [[-16, 0.95], [-6, 1.05], [8, 0.9], [18, 1.0]]) {
        const v = -18.2, y0 = Math.min(H(u - 3, v), H(u + 3, v)), hex = [0x5d6146, 0x7a6f52, 0x4e5a49, 0x6a6448][(u + 16) / 2 % 4 | 0];
        lbox(u, y0 + 1.25, v, 6, 2.6, 2.4, hex, k);
        for (let a = -2.7; a <= 2.7; a += 0.45) lbox(u + a, y0 + 1.25, v + 1.21, 0.08, 2.5, 0.04, hex, 0.8);
        lbox(u + 2.95, y0 + 1.2, v, 0.05, 2.3, 2.2, 0x3a3a30);
      }
      for (const u of [-21, 24]) { const y0 = H(u, -16.4); lbox(u, y0 + 0.6, -16.4, 2.0, 1.2, 1.1, 0x4d5340); lbox(u, y0 + 0.62, -15.84, 1.5, 0.7, 0.03, 0x232520); lbox(u + 0.7, y0 + 1.5, -16.6, 0.1, 0.7, 0.1, 0x2a2a28); }
      { const y0 = H(-25.5, -9); lbox(-25.8, y0 + 1.0, -9, 2.2, 2.0, 2.2, 0x5f6248); lbox(-25.8, y0 + 2.05, -9, 1.6, 0.1, 1.6, 0x4c4f3a); }
      // --- the helipad: a concrete disc, white ring and H, edge lights, a windsock
      {
        const pu = PAD_U, pv = PAD_V;
        let py = -1e9; for (let a = 0; a < 6.3; a += 0.8) py = Math.max(py, H(pu + Math.cos(a) * 10, pv + Math.sin(a) * 10)); py = Math.max(py, H(pu, pv));
        st.padY = py + 0.06;
        const N = 28, R0 = 11;
        for (let k = 0; k < N; k++) {
          const a0 = k / N * Math.PI * 2, a1 = (k + 1) / N * Math.PI * 2;
          W(pu, pv, st.padY, P4[0]); W(pu + Math.cos(a0) * R0, pv + Math.sin(a0) * R0, st.padY, P4[1]); W(pu + Math.cos(a1) * R0, pv + Math.sin(a1) * R0, st.padY, P4[2]);
          tri(P4[0], P4[1], P4[2], 0x8d8a82, 0.96 + 0.06 * Math.abs(hash(k)));
          // (a skirt down to the ground all round)
          W(pu + Math.cos(a0) * R0, pv + Math.sin(a0) * R0, H(pu + Math.cos(a0) * R0, pv + Math.sin(a0) * R0) - 0.3, P4[3]);
          W(pu + Math.cos(a1) * R0, pv + Math.sin(a1) * R0, H(pu + Math.cos(a1) * R0, pv + Math.sin(a1) * R0) - 0.3, P4[0]);
          quad(P4[1], P4[2], P4[0], P4[3], 0x77746e, 1);
        }
        for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2; lbox(pu + Math.cos(a) * 8.2, st.padY + 0.02, pv + Math.sin(a) * 8.2, 0.35, 0.03, 1.6, WHITE, 1, -a); }
        lbox(pu - 1.5, st.padY + 0.03, pv, 0.5, 0.03, 4.4, WHITE); lbox(pu + 1.5, st.padY + 0.03, pv, 0.5, 0.03, 4.4, WHITE); lbox(pu, st.padY + 0.03, pv, 2.6, 0.03, 0.5, WHITE);
        for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2, u = pu + Math.cos(a) * 11.6, v = pv + Math.sin(a) * 11.6; lbox(u, H(u, v) + 0.2, v, 0.22, 0.4, 0.22, k % 2 ? 0xe8d64a : 0xd8d8d0); }
        const wu = pu + 9, wv = pv - 13, wy = H(wu, wv);
        lbox(wu, wy + 2.5, wv, 0.1, 5, 0.1, 0xc8c8c0);
        for (let k = 0; k < 4; k++) lbox(wu + 0.35 + k * 0.42, wy + 4.75, wv + 0.05 * k, 0.42, 0.52 - k * 0.09, 0.52 - k * 0.09, k % 2 ? WHITE : 0xd9682a, 1, Math.PI / 2 + 0.2);
      }
    }
    // (one mesh for each hospital: the picture and each shadow map draw only the one they have in sight)
    const R = g.render, mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), skin = R.setupMaterial ? R.setupMaterial(mat) : mat;
    this.meshes = from.map((a, i) => {
      const b = i + 1 < from.length ? from[i + 1] : pos.length, geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos.slice(a, b), 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm.slice(a, b), 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col.slice(a, b), 3));
      const m = new THREE.Mesh(geo, skin); m.name = 'hospital'; m.castShadow = m.receiveShadow = true; scene.add(m);
      return m;
    });
    // clipboards (one per staff member, shown while reading)
    const nS = this.sites.length * NCU_STAFF.length;
    const cb = mergeGeos([new THREE.BoxGeometry(0.24, 0.32, 0.015), new THREE.BoxGeometry(0.2, 0.26, 0.006).translate(0, -0.01, 0.01), new THREE.BoxGeometry(0.08, 0.03, 0.02).translate(0, 0.15, 0.012)]);
    this.clip = new THREE.InstancedMesh(cb, new THREE.MeshLambertMaterial({ color: 0xd8d2bd }), nS);
    this.clip.frustumCulled = false; this.clip.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.clip);
    // the medevac: the side's transport helicopter (its own copy of the model)
    const setup = R.stylize ? (m) => R.stylize(R.setupMaterial(m), 0.26, 0.55) : R.setupMaterial;
    for (const st of this.sites) {
      try {
        const v = buildVehicleVisual(VEHICLE_DEFS[st.heliKey], st.team, setup);
        v.root.visible = false; v.root.matrixAutoUpdate = true;
        scene.add(v.root);
        st.heli.vis = v;
      } catch { st.heli.vis = null; }
    }
  }

  reset() {
    for (const st of this.sites) {
      st.queue.length = 0; st.heli.state = HS.IDLE; st.heli.aboard = 0; st.heli.crew = false; st.flightT = 0; st.pilotReady = 0;
      if (st.heli.vis) st.heli.vis.root.visible = false;
      for (const p of st.posts) p.busy = -1;
      st.staff.length = 0;
    }
  }

  siteOf(team) { for (const s of this.sites) if (s.team === team) return s; return null; }

  // ------------------------------------------------------------------------------------------ NCU staff

  /** game.spawnSoldier for an NCU: the staff come back to work at the hospital; the pilot waits for the next flight. */
  respawnNcu(s) {
    const g = this.game, st = this.siteOf(s.team), k = (s.ncu | 0) - 1;
    if (!st || k < 0) { s.respawnTimer = 30; return; }
    if (k === PILOT_K) {
      // off the map (with the aircraft) until a flight leaves; a pilot lost is replaced after a while
      if (s.everSpawned) st.pilotReady = g.time + PILOT_REPLACE;
      s.everSpawned = true; s.alive = false; s.respawnTimer = Infinity;
      return;
    }
    const e = st.entry, a = Math.random() * 6.28;
    const x = e.x + Math.cos(a) * 2, z = e.z + Math.sin(a) * 2;
    s.spawn(x, g.map.terrain.height(x, z), z, st.yaw + Math.PI);
    s.everSpawned = true; s.downed = false; s.pow = 0;
    const sk = NCU_STAFF[k];
    if (s.weapons && s.weapons.length) { const p = sidearmIdx(s); s.weaponIdx = p >= 0 ? p : 0; }
    g.bus.emit('spawn', s);
    st.staff[k] = { s, k, kind: sk.kind, state: 'pick', t: g.time + Math.random() * 2, job: '', path: [], pi: 0, post: null, cot: null, face: 0, cas: -1, carry: false, tend: -1 };
  }

  /** game.spawnSoldier for an ambulance driver (VeOp, Amb.): at the ambulance stands, to take an ambulance out. */
  spawnAmb(s) {
    const g = this.game, st = this.siteOf(s.team);
    if (!st) return false;
    const p = st.ambWait, x = p.x + (Math.random() - 0.5) * 6, z = p.z + (Math.random() - 0.5) * 2;
    s.spawn(x, g.map.terrain.height(x, z), z, st.yaw + Math.PI / 2);
    s.downed = false; s.pow = 0; s.everSpawned = true;
    if (s.ai) s.ai.reset();
    g.bus.emit('spawn', s);
    return true;
  }

  /** A worker's next job (weighted by his trade; posts not taken by someone else). */
  _pick(st, w, time) {
    const sk = NCU_STAFF[w.k], S = this.game.soldiers;
    this._freePost(st, w);
    // someone to tend: a man waiting for the flight, or one of ours down near the hospital (nurses and doctors first)
    let tend = -1;
    if (sk.jobs.tend) {
      for (const id of st.downNear) if (!st.staff.some((o) => o && o !== w && o.tend === id)) { tend = id; break; }
      if (tend < 0 && st.queue.length && Math.random() < 0.6) {
        const id = st.queue[(Math.random() * st.queue.length) | 0], c = S[id];
        if (c && c.alive && c.hosp && c.hosp.state === 2 && !st.staff.some((o) => o && o !== w && o.tend === id)) tend = id;
      }
    }
    let job = '';
    if (tend >= 0 && (S[tend].downed || Math.random() < 0.7)) job = 'tend';
    else {
      let sum = 0;
      for (const j in sk.jobs) if (j !== 'tend') sum += sk.jobs[j];
      let r = Math.random() * sum;
      for (const j in sk.jobs) { if (j === 'tend') continue; r -= sk.jobs[j]; if (r <= 0) { job = j; break; } }
      if (!job) job = 'roam';
    }
    let tgt = null;
    w.face = 0; w.tend = -1;
    if (job === 'tend') { const c = S[tend]; w.tend = tend; tgt = { x: c.pos.x + Math.cos(st.yaw) * 0.9, z: c.pos.z - Math.sin(st.yaw) * 0.9 }; }
    else if (job === 'type' || job === 'sit') {
      const free = st.posts.filter((p) => p.busy < 0 && (p.kind === job || job === 'sit'));
      if (free.length) { const p = free[(Math.random() * free.length) | 0]; p.busy = w.s.id; w.post = p; tgt = p; w.face = p.face; job = p.kind; }
      else job = 'roam';
    }
    if (job === 'ward') {
      // a round of the ward: a cot nobody else is at
      const n = st.cots.length, k0 = (Math.random() * n) | 0;
      let cot = null;
      for (let i = 0; i < n && !cot; i++) { const c = st.cots[(k0 + i) % n]; if (c.busy < 0) cot = c; }
      if (cot) { cot.busy = w.s.id; w.cot = cot; tgt = cot.side; w.face = cot.face; } else job = 'roam';
    }
    if (job === 'docs') { const d = st.docs[(Math.random() * st.docs.length) | 0]; tgt = d; w.face = d.face; }
    if (job === 'roam' || job === 'stand') { const r = st.roams[(Math.random() * st.roams.length) | 0]; tgt = { x: r.x + (Math.random() - 0.5) * 2, z: r.z + (Math.random() - 0.5) * 2 }; w.face = Math.random() * 6.28 - st.yaw; }
    w.job = job; w.state = 'go';
    this._route(st, w, tgt.x, tgt.z);
    this.stats.jobs++;
  }

  _freePost(st, w) {
    if (w.post) { if (w.post.busy === w.s.id) w.post.busy = -1; w.post = null; }
    if (w.cot) { if (w.cot.busy === w.s.id) w.cot.busy = -1; w.cot = null; }
  }

  /**
   * A walking route: out of the ward he is in by its door, round the tent block on the walkway (the nearest corner,
   * the short way) when the straight line would cross the tents, in by the door of the ward he is going to, the spot.
   */
  _route(st, w, tx, tz) {
    const s = w.s, path = w.path;
    path.length = 0; w.pi = 0;
    const lu = (x, z) => (x - st.x) * st.c - (z - st.z) * st.s, lv = (x, z) => (x - st.x) * st.s + (z - st.z) * st.c;
    let u0 = lu(s.pos.x, s.pos.z), v0 = lv(s.pos.x, s.pos.z);
    const u1 = lu(tx, tz), v1 = lv(tx, tz), A = this._wardAt(st, u0, v0), B = this._wardAt(st, u1, v1);
    if (A && A === B) { path.push(tx, tz); return; }
    if (A) { path.push(A.in.x, A.in.z, A.out.x, A.out.z); u0 = A.out.u; v0 = A.out.v; }
    const eu = B ? B.out.u : u1, ev = B ? B.out.v : v1;
    // in the open (the yard, beyond the walkway) on both ends, or a straight line that misses the tents: walk straight
    const clear = (v0 > 13.4 && ev > 13.4) || !this._crossesTents(u0, v0, eu, ev);
    if (!clear) {
      const near = (u, v) => { let b = 0, bd = 1e9; for (let i = 0; i < RING.length; i++) { const d = (RING[i][0] - u) ** 2 + (RING[i][1] - v) ** 2; if (d < bd) { bd = d; b = i; } } return b; };
      const a = near(u0, v0), b = near(eu, ev), n = RING.length;
      const fwd = (b - a + n) % n, back = (a - b + n) % n, dir = fwd <= back ? 1 : -1, steps = Math.min(fwd, back);
      for (let i = 0, j = a; i <= steps; i++, j = (j + dir + n) % n) path.push(st.ring[j].x, st.ring[j].z);
    }
    if (B) path.push(B.out.x, B.out.z, B.in.x, B.in.z);
    path.push(tx, tz);
  }

  /** The ward (its door record) a site-local point is inside, or null. */
  _wardAt(st, u, v) {
    for (const d of st.doors) {
      if (!d) continue;
      const t = TENTS[d.ti];
      if (Math.abs(u - t.u) < t.su / 2 && Math.abs(v - t.v) < t.sv / 2) return d;
    }
    return null;
  }

  _crossesTents(u0, v0, u1, v1) {
    for (let k = 0; k <= 12; k++) {
      const t = k / 12, u = u0 + (u1 - u0) * t, v = v0 + (v1 - v0) * t;
      if (Math.abs(u) < 23.4 && Math.abs(v) < 13.0) return true;
    }
    return false;
  }

  /** Walks NCU s along w.path (kinematic: pinned, the gait animates from his velocity). @returns true on arrival */
  _walk(st, w, dt, speed) {
    const s = w.s, P = w.path, T = this.game.map.terrain;
    if (w.pi * 2 >= P.length) { s.vx = s.vz = 0; s.speed = 0; return true; }
    const tx = P[w.pi * 2], tz = P[w.pi * 2 + 1], dx = tx - s.pos.x, dz = tz - s.pos.z, d = Math.hypot(dx, dz);
    const last = (w.pi + 1) * 2 >= P.length;
    if (d < (last ? 0.25 : 1.2)) { w.pi++; if (last) { s.vx = s.vz = 0; s.speed = 0; return true; } return false; }
    const sp = Math.min(speed, last ? 0.4 + d * 1.2 : speed);
    let a = Math.atan2(dx, dz) - s.yaw; a = Math.atan2(Math.sin(a), Math.cos(a));
    s.yaw += a * Math.min(1, dt * 5);
    const k = Math.max(0.2, Math.cos(a));
    s.vx = dx / d * sp * k; s.vz = dz / d * sp * k; s.speed = sp * k;
    s.pos.x += s.vx * dt; s.pos.z += s.vz * dt; s.pos.y = T.height(s.pos.x, s.pos.z);
    return false;
  }

  _settle(s, yaw, dt) { let a = yaw - s.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)); s.yaw += a * Math.min(1, dt * 4); s.vx = s.vz = 0; s.speed = 0; }

  _staff(st, dt, time) {
    const g = this.game, S = g.soldiers, T = g.map.terrain, H = st.heli, boarding = H.state === HS.LANDED && H.crew;
    for (let k = 0; k < PILOT_K; k++) {
      const w = st.staff[k];
      if (!w) continue;
      const s = w.s;
      if (!s.alive) { this._freePost(st, w); this._drop(st, w); st.staff[k] = null; continue; }
      // hurt (knocked flat, down): the body is his own again; he goes back to work when he is up
      if (s.downed || s.knocked || s.bodyDown) { s.pinned = false; s.ncuAct = 0; this._freePost(st, w); this._drop(st, w); w.state = 'pick'; w.t = time + 2; continue; }
      if (s.pow) { this._freePost(st, w); this._drop(st, w); w.state = 'pick'; w.t = time + 3; this._prisoner(s, dt, time); continue; }
      s.pinned = true; s.stance = 0; s.alert = false;
      const sp = NCU_STAFF[k].speed;
      // the medevac is down: help the casualties to it
      if (boarding && w.state !== 'escort' && NCU_STAFF[k].escort && this._enRoute(st) < this._toBoard(st)) {
        const c = this._nextCasualty(st);
        if (c) { this._freePost(st, w); w.tend = -1; w.state = 'escort'; w.cas = c.id; w.step = 0; w.carry = false; c.hosp.state = 3; this._route(st, w, c.pos.x, c.pos.z); }
      }
      switch (w.state) {
        case 'pick':
          s.ncuAct = NCU_ACT.WALK; this._settle(s, s.yaw, dt);
          if (time >= w.t) this._pick(st, w, time);
          break;
        case 'go': {
          s.ncuAct = NCU_ACT.WALK;
          // (tending: follow the patient if he moves)
          if (w.job === 'tend' && w.tend >= 0) { const c = S[w.tend]; if (!c || !c.alive) { w.state = 'pick'; w.t = time; break; } }
          if (this._walk(st, w, dt, sp)) {
            w.state = 'work'; w.t = time + (w.job === 'type' ? 18 + Math.random() * 22 : w.job === 'sit' ? 12 + Math.random() * 15 : w.job === 'docs' ? 8 + Math.random() * 10 : w.job === 'ward' ? 10 + Math.random() * 14 : w.job === 'tend' ? 7 + Math.random() * 6 : 3 + Math.random() * 6);
            if (w.post) { s.pos.set(w.post.x, w.post.y0 + NCU_SEAT_Y, w.post.z); s.yaw = st.yaw + w.post.face; }
          }
          break;
        }
        case 'work': {
          const j = w.job;
          if ((j === 'type' || j === 'sit') && !w.post) { w.state = 'pick'; w.t = time; break; }
          if (j === 'type' || j === 'sit') {
            s.ncuAct = j === 'type' ? NCU_ACT.TYPE : NCU_ACT.SIT;
            s.pos.set(w.post.x, w.post.y0 + NCU_SEAT_Y, w.post.z); s.yaw = st.yaw + w.post.face; s.vx = s.vz = 0; s.speed = 0;
            s.pitch = j === 'type' ? -0.55 + Math.sin(time * 0.3 + s.id) * 0.08 : -0.25 + Math.sin(time * 0.21 + s.id) * 0.2;
          } else if (j === 'ward') {
            // at a cot: a nurse kneels and works at it, the others read the chart
            if (!w.cot) { w.state = 'pick'; w.t = time; break; }
            const kneel = w.kind === 'NURSE';
            s.ncuAct = kneel ? NCU_ACT.TEND : NCU_ACT.DOCS; s.stance = kneel ? 3 : 0; s.pitch = kneel ? -0.6 : -0.75;
            this._settle(s, st.yaw + w.face, dt);
          } else if (j === 'docs') { s.ncuAct = NCU_ACT.DOCS; s.pitch = -0.75; this._settle(s, st.yaw + w.face, dt); }
          else if (j === 'tend') {
            const c = S[w.tend];
            if (!c || !c.alive) { w.state = 'pick'; w.t = time; break; }
            s.ncuAct = NCU_ACT.TEND; s.stance = 3; s.pitch = -0.6;
            this._settle(s, Math.atan2(c.pos.x - s.pos.x, c.pos.z - s.pos.z), dt);
            if (time >= w.t && c.downed && g.anatomy) {
              // a man of ours down at the hospital: treated by the staff (medic level), up if he can be
              g.anatomy.treat(c, true, 3); c.treatedT = time; this.stats.staffTended++;
              if (g.anatomy.canRise(c.id) && g.fieldOps && !c.pow) g.fieldOps.rise(c);
            }
          } else { s.ncuAct = NCU_ACT.WALK; s.pitch = Math.sin(time * 0.4 + s.id) * 0.1; this._settle(s, st.yaw + w.face, dt); }
          if (time >= w.t) { s.stance = 0; s.pitch = 0; w.state = 'pick'; w.t = time + 0.5 + Math.random() * 1.5; this._freePost(st, w); }
          break;
        }
        case 'escort': this._escort(st, w, dt, time); break;
        default: w.state = 'pick';
      }
    }
  }

  /** The next casualty to bring aboard (benches first, nobody else on him). */
  _nextCasualty(st) {
    const S = this.game.soldiers;
    let best = null, bs = 1e9;
    for (const id of st.queue) {
      const c = S[id];
      if (!c || !c.alive || !c.hosp || c.hosp.state !== 2) continue;
      if (c.hosp.slot < bs) { bs = c.hosp.slot; best = c; }
    }
    return best;
  }

  /** Bringing casualty w.cas to the medevac's door: to him, then (an arm round him, or across the shoulders) to the pad. */
  _escort(st, w, dt, time) {
    const g = this.game, s = w.s, c = g.soldiers[w.cas], H = st.heli;
    if (!c || !c.alive || !c.hosp || H.state !== HS.LANDED) { this._drop(st, w); w.state = 'pick'; w.t = time; return; }
    if (w.step === 0) {
      s.ncuAct = NCU_ACT.WALK;
      // (he may be on his bench, or lying where the casualty run left him)
      w.path[w.path.length - 2] = c.pos.x; w.path[w.path.length - 1] = c.pos.z;
      if (this._walk(st, w, dt, NCU_STAFF[w.k].speed * 1.3) || Math.hypot(c.pos.x - s.pos.x, c.pos.z - s.pos.z) < 0.9) {
        w.step = 1; w.carry = !!(c.downed || !c.hosp.walk);
        c.pinned = true; c.ncuAct = w.carry ? 0 : NCU_ACT.LEAN; c.stance = 0;
        if (c.ai) c.ai.hasGoal = false;
        if (w.carry) { c.downed = true; c.downMode = 4; }
        // round the front corner of the tents, out along the road to the pad, to the cabin door
        w.path.length = 0; w.pi = 0;
        w.path.push(st.ring[1].x, st.ring[1].z, st.padGate.x, st.padGate.z, st.door.x, st.door.z);
      }
      return;
    }
    s.ncuAct = w.carry ? NCU_ACT.CARRY : NCU_ACT.SUPPORT;
    const arrived = this._walk(st, w, dt, w.carry ? 1.15 : 1.2);
    // the casualty: across his shoulders, or walking at his left with an arm over them
    if (w.carry) { c.pos.copy(s.pos); c.yaw = s.yaw; c.downMode = 4; c.vx = c.vz = 0; }
    else {
      const lx = Math.cos(s.yaw), lz = -Math.sin(s.yaw);
      c.pos.set(s.pos.x + lx * 0.55, g.map.terrain.height(s.pos.x + lx * 0.55, s.pos.z + lz * 0.55), s.pos.z + lz * 0.55);
      c.yaw = s.yaw; c.vx = s.vx; c.vz = s.vz; c.speed = s.speed;
    }
    if (arrived) { this._board(st, c); w.cas = -1; w.carry = false; w.state = 'pick'; w.t = time + 1; this._route(st, w, st.padGate.x, st.padGate.z); }
  }

  /** Lets go of the casualty he was bringing (back to waiting for the next flight). */
  _drop(st, w) {
    if (w.cas < 0) return;
    const c = this.game.soldiers[w.cas];
    if (c && c.alive && c.hosp && c.hosp.state === 3) { c.hosp.state = 2; c.hosp.slot = -1; c.pinned = false; c.ncuAct = 0; if (w.carry && this.game.fieldOps) { /* (put down where he is) */ c.downMode = 0; } }
    w.cas = -1; w.carry = false;
  }

  /** Hospital staff taken prisoner: hands on the head, walking ahead of the escort to where the captors take him. */
  _prisoner(s, dt, time) {
    const FO = this.game.fieldOps;
    s.pinned = true; s.ncuAct = 0; s.stance = 0;
    const e = FO && FO.escortBy ? FO.escortBy[s.id] : -1;
    if (e >= 0) {
      const es = this.game.soldiers[e], dst = FO._delivery ? FO._delivery(s) : null;
      if (es && dst) {
        const yaw = Math.atan2(dst.x - es.pos.x, dst.z - es.pos.z), gx = es.pos.x + Math.sin(yaw) * 3, gz = es.pos.z + Math.cos(yaw) * 3;
        const dx = gx - s.pos.x, dz = gz - s.pos.z, d = Math.hypot(dx, dz), sp = Math.min(1.1, d);
        if (d > 0.3) { s.vx = dx / d * sp; s.vz = dz / d * sp; s.speed = sp; s.pos.x += s.vx * dt; s.pos.z += s.vz * dt; s.pos.y = this.game.map.terrain.height(s.pos.x, s.pos.z); s.yaw = Math.atan2(dx, dz); }
        else { s.vx = s.vz = 0; s.speed = 0; }
        if (Math.hypot(dst.x - s.pos.x, dst.z - s.pos.z) < 22 && FO._deliver) FO._deliver(s, dst, time);
        return;
      }
    }
    s.vx = s.vz = 0; s.speed = 0;
  }

  /** Twice a second: enemies at the hospital (the staff put their hands up), and our men down close by (tended). */
  _scan(st, time) {
    const g = this.game, grid = g.ai && g.ai.grid, FO = g.fieldOps;
    st.downNear = st.downNear || [];
    st.downNear.length = 0;
    if (!grid) return;
    const n = grid.queryRadius(st.x, st.z, 60, _ids, 0, g.soldiers.length);
    for (let i = 0; i < n; i++) {
      const o = g.soldiers[_ids[i]];
      if (!o || !o.alive) continue;
      if (o.team === st.team) { if (o.downed && !o.pow && !o.feign && !o.vehicle && st.downNear.length < 8) st.downNear.push(o.id); continue; }
      if (o.pow || o.downed || o.ncu || o.vehicle) continue;
      for (let k = 0; k < PILOT_K; k++) {
        const w = st.staff[k];
        if (!w || !w.s.alive || w.s.pow || w.s.downed) continue;
        if (Math.hypot(o.pos.x - w.s.pos.x, o.pos.z - w.s.pos.z) < 16 && FO) {
          this._freePost(st, w); this._drop(st, w);
          w.s.pinned = false; w.s.ncuAct = 0;
          FO.surrender(w.s, time, 'hospital staff taken by the enemy');
          this.stats.staffCaptured++;
        }
      }
    }
  }

  // ------------------------------------------------------------------------------------------ casualties

  /**
   * After a medic's treatment (medical.healCap): an amputee decides (the player is asked); anyone with an extreme
   * loss is out of the fight and goes into the hospital process.
   */
  afterTreat(s) {
    const g = this.game, A = g.anatomy;
    if (!A || !s.alive || s.pow || s.ncu) return;
    const cls = A.lossClass(s.id);
    if (cls === 'none') return;
    if (cls === 'extreme') { if (s.isPlayer) this.playerQuit(s); else this.admit(s); return; }
    if (s._armDecided) return;
    s._armDecided = 1;
    if (s.isPlayer) { s.armChoice = 1; return; }
    // a bot: fight on one-handed (a little over half do), or stop
    if (((s.id * 2654435761 + Math.floor(g.time)) >>> 0) / 4294967296 < 0.55) this.keepFighting(s);
    else { this.stats.surrendered++; this.admit(s); }
  }

  /** One-handed: a seat in a vehicle of his side close by, or his sidearm. */
  keepFighting(s) {
    const g = this.game;
    if (s.isPlayer) { this.stats.playerKeep++; const k = sidearmIdx(s); if (k >= 0) s.weaponIdx = k; return; }
    let best = null, bd = 70 * 70;
    if (g.vehicles) for (const v of g.vehicles.list) {
      if (!v.alive || v.team !== s.team || v.isAircraft || !v.hasFreeSeat || !v.hasFreeSeat() || v.def.kind !== 'ground') continue;
      const d = (v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2;
      if (d < bd) { bd = d; best = v; }
    }
    if (best) {
      for (let i = 0; i < best.seats.length; i++) if (!best.seats[i] && best.enter(s, i) >= 0) { this.stats.reformedVehicle++; return; }
    }
    const k = sidearmIdx(s);
    if (k >= 0) s.weaponIdx = k;
    this.stats.reformedPistol++;
  }

  /** Into the hospital process: a non-combatant from now on. */
  admit(s) {
    const g = this.game, site = this.siteOf(s.team);
    if (!site || !s.alive || s.pow === 3) return;
    if (s.vehicle) s.vehicle.exit(s);
    const FO = g.fieldOps;
    if (FO && FO.duty) FO.duty.clear(s.id);
    s.pow = 3; s.feign = false; s.paceMul = 0.7;
    if (s.ai) { s.ai.target = null; s.ai.hasGoal = false; }
    for (const o of g.soldiers) if (o.ai && o.ai.target === s) { o.ai.target = null; o.ai.targetVisible = false; }
    const A = g.anatomy, walk = !s.downed || (A && A.canRise(s.id));
    const far = Math.hypot(site.x - s.pos.x, site.z - s.pos.z) > WALK_MAX;
    s.hosp = { site: site.team, state: far || !walk ? 0 /* awaiting the casualty run */ : 1 /* walking */, slot: -1, t: g.time + (far ? 25 + Math.hypot(site.x - s.pos.x, site.z - s.pos.z) / 25 : walk ? 0 : 20), walk };
    if (walk && s.downed && FO) FO.rise(s);
    if (s.hosp.state === 1) this.stats.walked++; else this.stats.stretchered++;
    site.queue.push(s.id);
    this.stats.admitted++;
    if (FO && FO.note) FO.note(`${s.callsign || 'casualty'} ${s.id} out of the fight (${A ? A.lossClass(s.id) : ''} loss): to the field hospital`);
  }

  /** STOP FIGHTING (the player): his body becomes an NPC in the hospital process; the camera rises over it; redeploy. */
  playerQuit(p) {
    const g = this.game, A = g.anatomy;
    this.stats.playerHandoffs++;
    // a bot of his side waiting to redeploy takes over the body
    let npc = null;
    for (const s of g.soldiers) if (!s.alive && !s.isPlayer && !s.ncu && s.team === p.team && s.ai && !s.staged && s.respawnTimer > 1 && s.respawnTimer < 1e6) { npc = s; break; }
    if (p.vehicle) p.vehicle.exit(p);
    if (npc) {
      npc.spawn(p.pos.x, p.pos.y, p.pos.z, p.yaw);
      npc.everSpawned = true; npc.pow = 0; npc.downed = false;
      if (npc.ai) npc.ai.reset();
      g.bus.emit('spawn', npc);
      if (A) A.copyState(p, npc);
      npc.downed = p.downed; npc.downMode = p.downMode; npc.treatedT = p.treatedT;
      npc._armDecided = 1;
      this.admit(npc);
    }
    // the player: gone from here (no body left behind: the NPC is him), redeploys after the usual wait
    if (g.fieldOps && p.downed) g.fieldOps.rise(p);
    p.downed = false; p.feign = false; p.armChoice = 0; p.heartGame = 0;
    p.alive = false; p.respawnTimer = CONFIG.match.respawnTime;
    if (g.playerCtl) g.playerCtl.overhead = npc;
    if (g.hud) g.hud.notice(npc ? 'HANDED OVER TO THE MEDICS — REDEPLOYING' : 'REDEPLOYING', '#fff');
  }

  // ------------------------------------------------------------------------------------------ update

  update(dt) {
    const g = this.game, time = g.time, S = g.soldiers;
    for (const st of this.sites) {
      if (time >= st.threatT) { st.threatT = time + 0.5; this._scan(st, time); this._adopt(st, time); }
      // casualties: walking in, waiting, the casualty run for those who cannot walk / are far away
      let waiting = 0;
      for (let k = st.queue.length - 1; k >= 0; k--) {
        const s = S[st.queue[k]];
        if (!s || !s.alive || s.pow !== 3 || !s.hosp) { if (s) { s.pinned = false; s.ncuAct = 0; } st.queue.splice(k, 1); continue; }
        const h = s.hosp;
        if (h.slot < 0) h.slot = this._freeSlot(st, s);
        const bench = h.slot < N_WAIT, sp = bench ? st.seats[h.slot] : st.wait[Math.min(st.wait.length - 1, h.slot - N_WAIT)];
        if (h.state === 0) {
          // waiting where he was treated (out of it) for the run that brings him in
          if (s.ai) s.ai.hasGoal = false;
          s.moveX = s.moveZ = 0;
          if (!s.downed) s.stance = 1;
          if (time >= h.t) { s.pos.set(sp.x, sp.y0 || g.map.terrain.height(sp.x, sp.z), sp.z); s.yaw = st.yaw; h.state = 2; }
        } else if (h.state === 1) {
          if (s.ai) { s.ai.hasGoal = true; s.ai.goalX = sp.x; s.ai.goalZ = sp.z; }
          if (Math.hypot(sp.x - s.pos.x, sp.z - s.pos.z) < 1.4) { h.state = 2; if (s.ai) s.ai.hasGoal = false; }
          else if (time > h.t + 90) { s.pos.set(sp.x, g.map.terrain.height(sp.x, sp.z), sp.z); h.state = 2; }
        } else if (h.state === 2) {
          // waiting: sitting on his bench, or standing in line (lying there, if he cannot)
          if (s.ai) s.ai.hasGoal = false;
          s.moveX = s.moveZ = 0;
          if (!s.downed) {
            s.pinned = true; s.stance = 0; s.vx = s.vz = 0; s.speed = 0;
            s.ncuAct = bench ? NCU_ACT.BENCH : 0;
            s.pos.set(sp.x, bench ? sp.y0 + NCU_SEAT_Y : (sp.y0 || g.map.terrain.height(sp.x, sp.z)), sp.z);
            s.yaw = st.yaw + (bench ? 0 : Math.PI * 0.1);
          }
          waiting++;
        }
      }
      st.waiting = waiting;
      this._heli(st, dt, time);
      this._staff(st, dt, time);
      this._pushOut(st);
    }
    this._draw(dt);
  }

  _freeSlot(st, s) {
    const used = this._used || (this._used = new Uint8Array(N_WAIT + 10));
    used.fill(0);
    for (const id of st.queue) { const o = this.game.soldiers[id]; if (o && o !== s && o.hosp && o.hosp.slot >= 0) used[o.hosp.slot] = 1; }
    for (let k = 0; k < used.length; k++) if (!used[k]) return k;
    return used.length - 1;
  }

  /** The pilot's seat in the medevac (world). */
  _seat(st, out) {
    const H = st.heli, sd = VEHICLE_DEFS[st.heliKey].seats[0].pos, c = Math.cos(H.yaw), s = Math.sin(H.yaw);
    return out.set(H.x + sd[0] * c + sd[2] * s, H.y + sd[1], H.z - sd[0] * s + sd[2] * c);
  }

  /** The site's NCU soldiers by job (index k), found once. */
  _ncuOf(st) {
    if (!st.ncu) { st.ncu = new Array(NCU_STAFF.length).fill(null); for (const s of this.game.soldiers) if (s.ncu && s.team === st.team) st.ncu[s.ncu - 1] = s; }
    return st.ncu;
  }

  _pilot(st) { return this._ncuOf(st)[PILOT_K]; }

  /** Staff alive without a job entry (a restored save, a restart): back to work. */
  _adopt(st, time) {
    const L = this._ncuOf(st);
    for (let k = 0; k < PILOT_K; k++) {
      const s = L[k];
      if (s && s.alive && !st.staff[k]) st.staff[k] = { s, k, kind: NCU_STAFF[k].kind, state: 'pick', t: time, job: '', path: [], pi: 0, post: null, cot: null, face: 0, cas: -1, carry: false, tend: -1 };
    }
    const p = L[PILOT_K];
    if (p && p.alive && !st.heli.crew) this._crewOff(st);
  }

  /** Seats the pilot (a new man from off the map, or the replacement on the pad). */
  _crewUp(st) {
    const g = this.game, p = this._pilot(st);
    if (!p) return false;
    this._seat(st, _p);
    p.spawn(_p.x, _p.y, _p.z, st.heli.yaw);
    p.everSpawned = true; p.pinned = true; p.ncuAct = NCU_ACT.PILOT; p.respawnTimer = Infinity;
    g.bus.emit('spawn', p);
    st.heli.crew = true;
    return true;
  }

  /** The pilot leaves the map with the aircraft (not a death: no event, no casualty). */
  _crewOff(st) {
    const p = this._pilot(st);
    st.heli.crew = false;
    if (p && p.alive) { p.alive = false; p.pinned = false; p.ncuAct = 0; p.respawnTimer = Infinity; }
  }

  /** The medevac: off the island → in, facing the base → down on the pad → loaded → up and away. */
  _heli(st, dt, time) {
    const g = this.game, H = st.heli, def = VEHICLE_DEFS[st.heliKey], ride = def.ride || 1.6, padY = (st.padY || st.y) + ride;
    const pilot = H.crew ? this._pilot(st) : null;
    // the pilot shot dead in the air: it goes down
    if (H.crew && (!pilot || !pilot.alive) && H.state !== HS.IDLE && H.state !== HS.CRASH) {
      H.crew = false;
      if (H.state === HS.LANDED) { H.grounded = true; }
      else { H.state = HS.CRASH; H.vy = Math.min(0, H.vy); this.stats.crashes++; if (g.fieldOps && g.fieldOps.note) g.fieldOps.note(`${CONFIG.teams[st.team].name} medevac pilot killed: the aircraft is going down`); }
    }
    if (H.state === HS.IDLE) {
      H.spin = 0;
      if (st.waiting >= N_WAIT && time > st.flightT && time >= st.pilotReady) {
        const p = this._pilot(st);
        if (p && !p.alive) {
          H.x = H.sx; H.z = H.sz; H.y = Math.max(g.map.terrain.height(H.sx, H.sz), CONFIG.world.waterLevel) + 90;
          H.yaw = Math.atan2(st.pad.x - H.x, st.pad.z - H.z); H.v = 45; H.vy = 0; H.aboard = 0; H.spin = 1; H.grounded = false;
          if (this._crewUp(st)) {
            H.state = HS.INBOUND; H.t = time;
            this.stats.flights++;
            if (g.fieldOps && g.fieldOps.note) g.fieldOps.note(`${CONFIG.teams[st.team].name} field hospital: medevac inbound for ${st.waiting} casualties`);
          }
        }
      }
      return;
    }
    const tx = st.pad.x, tz = st.pad.z, dx = tx - H.x, dz = tz - H.z, d = Math.hypot(dx, dz);
    const ease = (a, b, k) => a + (b - a) * Math.min(1, dt * k);
    const turn = (to, k) => { let a = to - H.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)); H.yaw += Math.max(-k * dt, Math.min(k * dt, a)); return a; };
    let pitchT = 0, rollT = 0;
    if (H.state === HS.INBOUND || H.state === HS.APPROACH) {
      // in facing the base, slowing down on the final approach, the nose up in the flare
      const a = turn(Math.atan2(dx, dz), 0.5);
      const want = d > 350 ? 48 : Math.max(2.5, Math.min(48, d * 0.16));
      H.v = ease(H.v, want, 0.6);
      H.x += Math.sin(H.yaw) * H.v * dt; H.z += Math.cos(H.yaw) * H.v * dt;
      const alt = padY + Math.min(85, 12 + d * 0.2);
      H.y = ease(H.y, Math.max(alt, g.map.terrain.height(H.x, H.z) + 30 * Math.min(1, d / 150)), 0.7);
      pitchT = H.v > want + 2 ? -0.16 : 0.1 * Math.min(1, H.v / 40); rollT = -a * 0.35;
      if (d < 260) H.state = HS.APPROACH;
      if (d < 3) { H.state = HS.DESCEND; H.t = time; }
    } else if (H.state === HS.DESCEND) {
      // the hover over the pad, turning to land facing the base, down
      turn(st.yaw, 0.6);
      H.x = ease(H.x, tx, 1.5); H.z = ease(H.z, tz, 1.5);
      H.y = Math.max(padY, H.y - dt * Math.max(0.9, Math.min(4, (H.y - padY) * 0.45)));
      if (H.y <= padY + 0.01) { H.y = padY; H.state = HS.LANDED; H.t = time; H.v = 0; }
    } else if (H.state === HS.LANDED) {
      H.spin = ease(H.spin, 0.55, 0.5);
      // (the pilot shot on the pad: the replacement runs out when one is ready)
      if (H.grounded) { if (time >= st.pilotReady && this._crewUp(st)) H.grounded = false; else return this._draw0(st); }
      const left = this._toBoard(st);
      if (((H.aboard >= N_WAIT || left === 0) && time - H.t > 6 && this._enRoute(st) === 0) || time - H.t > 150) { H.state = HS.CLIMB; H.t = time; this._release(st); }
    } else if (H.state === HS.CLIMB) {
      H.spin = ease(H.spin, 1, 1.5);
      if (H.spin > 0.9) H.y += dt * Math.min(7, 0.5 + (time - H.t) * 1.8);
      pitchT = -0.04;
      if (H.y > padY + 30) { H.state = HS.OUTBOUND; H.t = time; H.v = 8; }
    } else if (H.state === HS.OUTBOUND) {
      const ox = H.sx - H.x, oz = H.sz - H.z, od = Math.hypot(ox, oz);
      const a = turn(Math.atan2(ox, oz), 0.45);
      H.v = ease(H.v, 50, 0.35);
      H.x += Math.sin(H.yaw) * H.v * dt; H.z += Math.cos(H.yaw) * H.v * dt; H.y = ease(H.y, padY + 90, 0.25);
      pitchT = 0.14; rollT = -a * 0.35;
      if (od < 40) { H.state = HS.IDLE; H.y = -999; st.flightT = time + 20; this._crewOff(st); if (H.vis) H.vis.root.visible = false; return; }
    } else if (H.state === HS.CRASH) {
      // autorotation gone wrong: spinning down
      H.yaw += dt * 2.6; H.vy -= 9.8 * dt * 0.7; H.y += H.vy * dt;
      H.v = ease(H.v, 4, 0.5); H.x += Math.sin(H.yaw) * H.v * dt; H.z += Math.cos(H.yaw) * H.v * dt;
      pitchT = 0.25; rollT = 0.4; H.spin = ease(H.spin, 0.3, 0.5);
      const gy = Math.max(g.map.terrain.height(H.x, H.z), CONFIG.world.waterLevel);
      if (H.y - ride <= gy) {
        if (g.combat && g.combat.explode) g.combat.explode(H.x, gy + 0.5, H.z, CRASH_DEF, null);
        if (g.fires && g.fires.ignite) try { g.fires.ignite(H.x, gy, H.z, 6, 40, 0.5); } catch { /* (no fire there) */ }
        H.state = HS.IDLE; H.y = -999; st.flightT = time + 40; if (H.vis) H.vis.root.visible = false;
        return;
      }
    }
    H.pitch = ease(H.pitch, pitchT, 2); H.roll = ease(H.roll, rollT, 2);
    // the pilot in his seat
    if (H.crew && pilot && pilot.alive) { this._seat(st, _p); pilot.pos.copy(_p); pilot.yaw = H.yaw; pilot.pinned = true; pilot.ncuAct = NCU_ACT.PILOT; pilot.vx = pilot.vz = 0; pilot.speed = 0; }
    // rotor wash: dust round it while it is low
    if (H.y - padY < 18 && H.state !== HS.CRASH) {
      const P = g.particles;
      if (P && Math.random() < dt * 10) { const a = Math.random() * 6.28, r = 5 + Math.random() * 6, x = H.x + Math.cos(a) * r, z = H.z + Math.sin(a) * r; P.dust(x, g.map.terrain.height(x, z) + 0.3, z, 1.4); }
    }
    this._draw0(st);
  }

  _draw0(st) {
    const H = st.heli, V = H.vis;
    if (!V) return;
    V.root.visible = H.state !== HS.IDLE;
    if (!V.root.visible) return;
    V.root.position.set(H.x, H.y, H.z);
    V.root.rotation.set(H.pitch, H.yaw, H.roll, 'YXZ');
  }

  /** Waiting casualties not yet aboard. */
  _toBoard(st) {
    let n = 0;
    for (const id of st.queue) { const s = this.game.soldiers[id]; if (s && s.alive && s.hosp && s.hosp.state >= 2 && s.hosp.state < 4) n++; }
    return Math.min(n, N_WAIT - st.heli.aboard);
  }

  _enRoute(st) { let n = 0; for (const w of st.staff) if (w && w.state === 'escort') n++; return n; }

  /** The staff go back to work; anyone still being brought over waits for the next flight. */
  _release(st) {
    for (const w of st.staff) if (w && w.state === 'escort') { this._drop(st, w); w.state = 'pick'; w.t = this.game.time; }
  }

  /** Boards casualty s: he is flown out (gone; he respawns later than a man killed in the field). */
  _board(st, s) {
    const g = this.game;
    st.heli.aboard++;
    s.hosp.state = 4;
    if (s.downed && g.fieldOps) g.fieldOps.rise(s);
    s.pinned = false; s.ncuAct = 0;
    s.alive = false; s.downed = false; s.pow = 0; s.hosp = null;
    s.respawnTimer = CONFIG.match.respawnTime + EVAC_DELAY;
    this.stats.evacuated++;
  }

  /** Nobody walks through the tents (closed canvas) — the staff and the casualties they bring keep to the walkways. */
  _pushOut(st) {
    const g = this.game, grid = g.ai && g.ai.grid;
    if (!grid) return;
    const n = grid.queryRadius(st.x, st.z, 30, _ids, 0, g.soldiers.length);
    for (let k = 0; k < n; k++) this._push(st, g.soldiers[_ids[k]]);
    if (g.player && g.player.alive) this._push(st, g.player);
  }

  _push(st, s) {
    if (!s || !s.alive || s.vehicle || s.pinned) return;
    const dx = s.pos.x - st.x, dz = s.pos.z - st.z, m = 0.32;
    let lu = dx * st.c - dz * st.s, lv = dx * st.s + dz * st.c;
    if (Math.abs(lu) > 25 || Math.abs(lv) > 14) return;
    let moved = false;
    for (const t of TENTS) {
      const hu = t.su / 2, hv = t.sv / 2, ou = lu - t.u, ov = lv - t.v;
      if (Math.abs(ou) > hu + m || Math.abs(ov) > hv + m) continue;
      const du = hu - Math.abs(ou), dv = hv - Math.abs(ov), su = Math.sign(ou || 1), sv = Math.sign(ov || 1);
      // (the open door of a ward: a gap in its outer gable)
      const doorGap = t.door && sv === t.door && Math.abs(ou) < 0.75;
      if (t.door && du > 0 && dv > 0) {
        // inside a ward: kept off its walls
        if (du < m) { lu = t.u + su * (hu - m); moved = true; }
        if (dv < m && !doorGap) { lv = t.v + sv * (hv - m); moved = true; }
        continue;
      }
      if (doorGap && du > 0) continue;
      // outside (or inside the closed spine): out past the nearest wall
      const pu = m + du, pv = m + dv;
      if (du > 0 && dv > 0 ? pu < pv : dv > 0 || (du <= 0 && pu < pv)) lu = t.u + su * (hu + m);
      else lv = t.v + sv * (hv + m);
      moved = true;
    }
    if (moved) { s.pos.x = st.x + lu * st.c + lv * st.s; s.pos.z = st.z - lu * st.s + lv * st.c; }
  }

  _draw(dt) {
    let i = 0;
    for (const st of this.sites) {
      const H = st.heli, V = H.vis;
      if (V && V.root.visible) for (let k = 0; k < V.rotors.length; k++) { const r = V.rotors[k], a = 40 * r.rate * r.dir * dt * H.spin; if (r.axis === 'y') r.node.rotation.y += a; else if (r.axis === 'z') r.node.rotation.z += a; else r.node.rotation.x += a; }
      if (!this.clip) continue;
      for (let k = 0; k < NCU_STAFF.length; k++, i++) {
        const w = st.staff[k], s = w && w.s;
        if (s && s.alive && s.ncuAct === NCU_ACT.DOCS && !s.downed && !s.pow) {
          // the clipboard in his hands, tilted up to his eyes
          const f = 0.33, y = s.pos.y + RIG_CHEST;
          _q.setFromEuler(_e.set(-0.95, s.yaw, 0, 'YXZ'));
          _m.compose(_p.set(s.pos.x + Math.sin(s.yaw) * f, y, s.pos.z + Math.cos(s.yaw) * f), _q, _s.set(1, 1, 1));
        } else _m.makeScale(0, 0, 0);
        this.clip.setMatrixAt(i, _m);
      }
    }
    if (this.clip) this.clip.instanceMatrix.needsUpdate = true;
  }
}

const RIG_CHEST = 1.13;

/** Merges geometries (non-indexed, positions + normals). */
function mergeGeos(list) {
  const pos = [], nrm = [];
  for (const gq of list) {
    const ng = gq.index ? gq.toNonIndexed() : gq;
    pos.push(...ng.attributes.position.array); nrm.push(...ng.attributes.normal.array);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return geo;
}
