import { hypot2 } from '../core/math.js';
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { box, cyl, sphere, place, merge } from '../entities/models/kit.js';
import { NCU_ACT, NCU_SEAT_Y, BONE, RIG, limbMatrix } from '../entities/soldier-rig.js';
import { buildSoldierParts, isClothPart } from '../entities/models/soldier-model.js';
import { CLASS } from '../entities/factions.js';
import { Role, Profile, profileSkin, SKIN_AIRCREW, SKIN_AMBULANCE, SKIN_COUNT } from '../ai/roles.ts';
import { packInstance } from '../entities/soldier-skeleton.ts';
import { BASES, BASE, baseToWorld } from '../world/layout.js';
import { shipsOfTeam, ncuList, aviatorCount, NCU_ROLES } from './ship-defs.js';
import { PIER, PIERS } from './harbour.js';
import { davitBoatGeo } from './ship-model.js';
import { tenderBoatGeo } from './craft-model.js';

/**
 * Ship's companies.
 *
 *  - NCUs (non-combat units: real soldiers — they can be shot, wounded, captured) with one job each, cut down from the
 *    combat AI: the captain on the bridge, flight-deck / deck operators on the flight deck, naval / air / ground
 *    mechanics in the engine room, hangar and well deck, naval medics in the sickbay, the firefighting team in the
 *    damage-control locker (they run to fires), spotters on the bridge wings and the upper deck.
 *  - A bot per weapon system: deck guns (the heavy machine guns) are manned where they stand; the gunhouses, CIWS,
 *    missile launchers and VLS are fought from consoles in the CIC. A mount whose operator is down does not fire.
 *  - 100 crewmen per ship: very lightweight soldiers (no AI, no skeleton: one instanced figure each, drawn near the
 *    camera) at their posts round the ship. Blasts kill those near them; they take to the boats with the rest.
 *  - Abandon ship: when a ship founders the company musters at the boat stations; each boat is lowered when it has
 *    its load (or the water is at the deck) and heads for the side's own coast. The player can take a seat in one.
 */

const STRIDE = [1, 0, 2, 0];
const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _y = new THREE.Vector3(0, 1, 0);

/** Soldier setup per naval role: class, role, profile, callsign, station kinds (in order of preference). */
const SPEC = {
  CAPTAIN: { cls: CLASS.LEADER, role: Role.OPERATOR, profile: Profile.VEOP_CREW, call: 'Capt.', st: ['captain', 'helm', 'bridge'] },
  FDO: { cls: CLASS.CREWMAN, role: Role.OPERATOR, profile: Profile.VEOP_CREW, call: 'FDO', st: ['fdeck'] },
  DECKOP: { cls: CLASS.CREWMAN, role: Role.OPERATOR, profile: Profile.VEOP_CREW, call: 'DkOp.', st: ['fdeck', 'well', 'hangar'] },
  MECH_NAV: { cls: CLASS.CREWMAN, role: Role.MECHANIC, profile: Profile.MECH_NAVAL, call: 'Mech, Nav.', st: ['engine', 'damage'] },
  MECH_AIR: { cls: CLASS.CREWMAN, role: Role.MECHANIC, profile: Profile.MECH_AIR, call: 'Mech, Air.', st: ['hangar', 'fdeck'] },
  MECH_GND: { cls: CLASS.CREWMAN, role: Role.MECHANIC, profile: Profile.MECH_GROUND, call: 'Mech, Gnd.', st: ['well', 'hangar'] },
  MED_NAV: { cls: CLASS.RIFLEMAN, role: Role.MEDIC, profile: Profile.MEDIC, call: 'Med, Nav.', st: ['sickbay'] },
  FIRE: { cls: CLASS.RIFLEMAN, role: Role.ENGINEER, profile: Profile.ENGINEER, call: 'Fire', st: ['fire', 'damage'] },
  SPOTTER: { cls: CLASS.SPOTTER, role: Role.SCOUT, profile: Profile.SCOUT, call: 'Spotter', st: ['spot'] },
  GUNNER: { cls: CLASS.CREWMAN, role: Role.OPERATOR, profile: Profile.VEOP_CREW, call: 'Gnr.', st: ['mount', 'cic', 'radio', 'bridge'] },
  AVIATOR: { cls: CLASS.PILOT, role: Role.OPERATOR, profile: Profile.VEOP_PILOT, call: 'Avtr.', st: ['hangar', 'mess', 'fdeck', 'deck'] },
};
const WALK = 1.5, RUN = 3.2;
/** Metres from the camera beyond which a sound ship's men are seen to every fourth frame. */
const CREW_FAR = 250;
/**
 * The day's work: each role goes the rounds of its places between spells at its post — [post kind, what the hands
 * do there]. The captain walks between the conn, the chart and the bridge wings; the deck crews go out to the
 * aircraft with a clipboard and inspect them; the mechanics move between the machinery spaces and damage control;
 * the firefighters walk fire-watch rounds of the upper deck; the spotters shift between their lookout posts.
 */
const ROUNDS = {
  CAPTAIN: [['captain', 4], ['bridge', 8], ['spot', 8], ['helm', 4]],
  FDO: [['fdeck', 4], ['fdeck', 7], ['deck', 8], ['hangar', 4]],
  DECKOP: [['fdeck', 7], ['hangar', 7], ['well', 7], ['deck', 8]],
  MECH_NAV: [['engine', 2], ['damage', 4], ['engine', 7], ['deck', 8]],
  MECH_AIR: [['hangar', 7], ['fdeck', 7], ['hangar', 4]],
  MECH_GND: [['well', 7], ['hangar', 7], ['well', 4]],
  MED_NAV: [['sickbay', 4], ['sickbay', 7], ['mess', 8]],
  FIRE: [['damage', 8], ['deck', 8], ['deck', 8], ['hangar', 8]],
  SPOTTER: [['spot', 8], ['spot', 8], ['deck', 8]],
  AVIATOR: [['hangar', 7], ['mess', 8], ['fdeck', 7], ['hangar', 4]],
};
/**
 * Sailors, not infantry: what each naval role wears (render skin; PMC kit bits: 2 = ball cap over the bare head)
 * — the flight deck crews in flight suits and cranial helmets, the medics in the white corps vest, the rest in
 * working coveralls and ball caps. None carries a rifle: a sidearm (or a light SMG) on the hip or the chest sling.
 */
const DRESS = {
  CAPTAIN: { kit: 2 }, FDO: { skin: SKIN_AIRCREW }, DECKOP: { skin: SKIN_AIRCREW }, MECH_AIR: { skin: SKIN_AIRCREW },
  MECH_NAV: { kit: 2 }, MECH_GND: { kit: 2 }, MED_NAV: { skin: SKIN_AMBULANCE }, FIRE: {}, SPOTTER: { kit: 2 }, GUNNER: { kit: 2 },
  AVIATOR: { skin: SKIN_AIRCREW },
};

/**
 * Musters the naval NCUs and gunners (game.js, with the rest of the roster). `add(team, cls, role, skin, profile)`
 * creates a soldier. @returns the soldiers made
 */
export function musterNavalCrews(add) {
  const out = [];
  for (let team = 0; team < 2; team++) {
    for (const def of shipsOfTeam(team)) {
      const list = ncuList(def).map((r) => [r, -1]);
      def.mounts.forEach((m, i) => { if (!m.skip) list.push(['GUNNER', i]); });
      for (let i = aviatorCount(def); i > 0; i--) list.push(['AVIATOR', -1]);
      const count = {};
      for (const [r, mi] of list) {
        const sp = SPEC[r], k = count[r] = (count[r] || 0) + 1;
        const dr = DRESS[r] || {};
        const s = add(team, sp.cls, sp.role, dr.skin ?? profileSkin(sp.profile, sp.role), sp.profile);
        s.naval = { key: def.key, role: r, k: k - 1, mount: mi };
        s.callsign = `${sp.call} ${def.hullNo}`;
        s.goggle = 0; s.gear = packInstance(0, 0, dr.kit || 0, 0);
        // (the sidearm only: no long gun aboard)
        const side = s.secondary || s.weapons[s.weapons.length - 1];
        s.weapons = [side]; s.weaponIdx = 0; s.rifle = side; s.launcher = null; s.secondary = side;
        out.push(s);
      }
    }
  }
  return out;
}

const _la = new THREE.Vector3(), _lb = new THREE.Vector3(), _lq = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
/** A tapered 6-sided limb from a to b (radius r0 at a, r1 at b). */
function limb(a, b, r0, r1, color, flat = 1) {
  _la.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _la.length();
  const g = cyl(r1, r0, len, 6, 0, 0, 0, color);
  g.scale(1, 1, flat);
  _lq.setFromUnitVectors(_up, _la.normalize());
  g.applyQuaternion(_lq);
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return g;
}
const SAILOR_POSE = [
  // [left thigh, left knee, right thigh, right knee, left arm, left elbow, right arm, right elbow, lean] (radians; + = forward)
  [0.02, 0.04, -0.02, 0.04, 0.05, 0.15, 0.05, 0.15, 0],
  [0.42, 0.12, -0.36, 0.55, -0.4, 0.25, 0.42, 0.45, 0.06],
  [-0.36, 0.55, 0.42, 0.12, 0.42, 0.45, -0.4, 0.25, 0.06],
  [0.12, 0.3, -0.12, 0.3, 0.85, 0.75, 1.05, 0.55, 0.22],
];
/** A sailor (working dress, cap, boots) in one of four poses: 0 stand, 1/2 stride, 3 working. Faces +z. */
export function sailorGeo(team, pose) {
  const P = SAILOR_POSE[pose];
  const suit = team === 0 ? 0x2c4370 : 0x2a3242, cap = team === 0 ? 0x1c2a44 : 0x16191f;
  const skin = 0xc49a7a, boot = 0x17181a, belt = team === 0 ? 0x8a7a55 : 0x2a2a2a;
  const parts = [];
  const hipY = 0.93, th = 0.45, sn = 0.45;
  let minY = 9;
  const leg = (sx, a, k) => {
    const hip = [sx * 0.1, hipY, 0];
    const knee = [hip[0], hip[1] - Math.cos(a) * th, Math.sin(a) * th];
    const ank = [hip[0], knee[1] - Math.cos(a - k) * sn, knee[2] + Math.sin(a - k) * sn];
    parts.push(limb(hip, knee, 0.085, 0.065, suit), limb(knee, ank, 0.062, 0.05, suit));
    // boot: toe forward of the ankle, along the shin's foot direction
    const fa = (a - k) * 0.5;
    parts.push(place(box(0.1, 0.09, 0.25, 0, 0, 0.05, boot), ank[0], ank[1] - 0.02, ank[2], -fa, 0, 0));
    minY = Math.min(minY, ank[1] - 0.07 - Math.abs(Math.sin(fa)) * 0.1);
  };
  leg(1, P[0], P[1]); leg(-1, P[2], P[3]);
  const lean = P[8], sy = 1.44, sz = Math.sin(lean) * 0.5;
  // pelvis, belt, torso (flattened, broad at the shoulders), collar
  parts.push(place(cyl(0.15, 0.14, 0.16, 6, 0, 0, 0, suit), 0, hipY + 0.02, 0, 0, 0, 0, 1, 1, 0.75));
  parts.push(place(cyl(0.158, 0.158, 0.06, 6, 0, 0, 0, belt), 0, hipY + 0.1, sz * 0.25, 0, 0, 0, 1, 1, 0.76));
  parts.push(limb([0, hipY + 0.08, 0], [0, sy, sz], 0.155, 0.2, suit, 0.68));
  if (team === 1) {
    // the striped vest at the open collar and the sailor's collar flap
    parts.push(place(box(0.14, 0.1, 0.02, 0, 0, 0, 0xe8ecef), 0, sy - 0.08, sz + 0.13, lean, 0, 0));
    for (const yy of [-0.11, -0.07, -0.03]) parts.push(place(box(0.14, 0.012, 0.022, 0, 0, 0, 0x2a4a9a), 0, sy + yy + 0.03, sz + 0.132, lean, 0, 0));
    parts.push(place(box(0.34, 0.2, 0.02, 0, 0, 0, 0x2a4a9a), 0, sy - 0.07, sz - 0.14, lean, 0, 0));
    parts.push(place(box(0.34, 0.015, 0.024, 0, 0, 0, 0xe8ecef), 0, sy - 0.14, sz - 0.14, lean, 0, 0));
  } else parts.push(place(box(0.12, 0.08, 0.02, 0, 0, 0, skin), 0, sy - 0.06, sz + 0.13, lean, 0, 0));
  // neck, head, cap with its peak
  const hx = sz * 1.15, hy = sy + 0.19;
  parts.push(cyl(0.05, 0.055, 0.09, 6, 0, sy + 0.05, hx * 0.9, skin));
  parts.push(sphere(0.105, 0, hy, hx, skin, 0.92, 1.08, 1, 8, 6));
  parts.push(cyl(0.112, 0.11, 0.075, 8, 0, hy + 0.085, hx - 0.005, cap));
  parts.push(place(box(0.16, 0.014, 0.08, 0, 0, 0, cap), 0, hy + 0.055, hx + 0.12, -0.15, 0, 0));
  // arms: sleeves and bare hands
  const arm = (sx, a, e) => {
    const sh = [sx * 0.215, sy - 0.04, sz];
    const el = [sh[0] + sx * 0.03, sh[1] - Math.cos(a) * 0.29, sh[2] + Math.sin(a) * 0.29];
    const wr = [el[0] - sx * 0.02, el[1] - Math.cos(a + e) * 0.26, el[2] + Math.sin(a + e) * 0.26];
    parts.push(sphere(0.07, sh[0], sh[1], sh[2], suit, 1, 1, 1, 6, 4));
    parts.push(limb(sh, el, 0.058, 0.048, suit), limb(el, wr, 0.046, 0.038, suit));
    parts.push(sphere(0.045, wr[0], wr[1] - 0.035, wr[2], skin, 0.8, 1.2, 1, 6, 4));
  };
  arm(1, P[4], P[5]); arm(-1, P[6], P[7]);
  for (const g of parts) g.computeVertexNormals();
  return merge(parts, -minY, false);
}

const _bm = Array.from({ length: 11 }, () => new THREE.Matrix4()), _bt = new THREE.Matrix4(), _fwd = new THREE.Vector3(0, 0, 1);
const _j = Array.from({ length: 4 }, () => new THREE.Vector3());
/**
 * A crewman built from the infantry soldier model (the same body, head and limbs, far detail), posed like
 * sailorGeo and dressed for the sea: plain working coveralls in the side's navy colour and a ball cap; no helmet,
 * plate carrier, goggles, pack or long gun. Faces +z, feet at y 0.
 */
export function crewmanGeo(team, pose, lod = 1) {
  const P = SAILOR_POSE[pose], ALL = (1 << SKIN_COUNT) - 1;
  const bones = buildSoldierParts(CONFIG.teams[team].faction, team, lod, true);
  const suit = new THREE.Color(team === 0 ? 0x2c4370 : 0x2e3644), cap = new THREE.Color(team === 0 ? 0x1c2a44 : 0x17191d);
  const lean = P[8], M = _bm;
  // trunk: pelvis at the hips, torso at the waist (leaning into the work), head on the neck
  M[BONE.PELVIS].makeTranslation(0, RIG.hipY, 0);
  M[BONE.TORSO].copy(M[BONE.PELVIS]).multiply(_bt.makeTranslation(0, RIG.waist, 0)).multiply(_bt.makeRotationX(lean));
  M[BONE.HEAD].copy(M[BONE.TORSO]).multiply(_bt.makeTranslation(0, RIG.neck, 0)).multiply(_bt.makeRotationX(-lean * 0.7));
  const [a, b, c] = _j;
  for (const [ub, fb, side, ai] of [[BONE.UARM_L, BONE.FARM_L, 1, 4], [BONE.UARM_R, BONE.FARM_R, -1, 6]]) {
    a.set(side * RIG.shoulderX, RIG.shoulderY, 0).applyMatrix4(M[BONE.TORSO]);
    const u = P[ai], e = P[ai + 1];
    b.set(a.x + side * 0.03, a.y - Math.cos(u) * RIG.upperArm, a.z + Math.sin(u) * RIG.upperArm);
    c.set(b.x - side * 0.01, b.y - Math.cos(u + e) * RIG.foreArm, b.z + Math.sin(u + e) * RIG.foreArm);
    limbMatrix(a, b, _fwd, M[ub]); limbMatrix(b, c, _fwd, M[fb]);
  }
  for (const [tb, sb, side, li] of [[BONE.THIGH_L, BONE.SHIN_L, 1, 0], [BONE.THIGH_R, BONE.SHIN_R, -1, 2]]) {
    a.set(side * RIG.hipX, -RIG.hipDrop, 0).applyMatrix4(M[BONE.PELVIS]);
    const t = P[li], k = P[li + 1];
    b.set(a.x, a.y - Math.cos(t) * RIG.thigh, a.z + Math.sin(t) * RIG.thigh);
    c.set(b.x, b.y - Math.cos(t - k) * RIG.shin, b.z + Math.sin(t - k) * RIG.shin);
    limbMatrix(a, b, _fwd, M[tb]); limbMatrix(b, c, _fwd, M[sb]);
  }
  const parts = [];
  let minY = 9;
  bones.forEach((list, bi) => {
    for (const g of list) {
      const r = g.userData.roles ?? 0, gc = (r >> 18) & 7, pk = (r >> 21) & 7;
      // the common body only (no role kit, gear or weapons), and the ball cap
      if (bi > BONE.SHIN_R || (r & ALL) !== ALL || gc !== 0 || (pk !== 0 && pk !== 2)) { g.dispose(); continue; }
      const tint = pk === 2 ? cap : isClothPart(r) ? suit : null;
      const geo = g.index ? g.toNonIndexed() : g;
      if (geo !== g) g.dispose();
      geo.applyMatrix4(M[bi]);
      if (tint) {
        const col = geo.attributes.color.array;
        // (a little of the old shade kept: seams and folds still read)
        for (let i = 0; i < col.length; i += 3) {
          const l = 0.85 + (col[i] + col[i + 1] + col[i + 2]) * 0.1;
          col[i] = tint.r * l; col[i + 1] = tint.g * l; col[i + 2] = tint.b * l;
        }
      }
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const pa = geo.attributes.position.array;
      for (let i = 1; i < pa.length; i += 3) if (pa[i] < minY) minY = pa[i];
      parts.push(geo);
    }
  });
  return merge(parts, -minY, false);
}

export class ShipCrew {
  constructor(game) {
    this.game = game;
    this.sys = game.ships;
    this.time = 0;
    const byKey = new Map(this.sys.list.map((s) => [s.def.key, s]));
    for (const sh of this.sys.list) { sh.crew = []; sh.boatsLeft = sh.L.boats.map(() => true); }
    for (const s of game.soldiers) {
      if (!s.naval) continue;
      const sh = byKey.get(s.naval.key);
      s.navalShip = sh;
      sh.crew.push(s);
    }
    for (const sh of this.sys.list) this._stations(sh);
    // the 100 crewmen of each ship
    for (const sh of this.sys.list) this._crewmen(sh);
    /** @type {any[]} launched boats */
    this.boats = [];
    this.saved = [0, 0];
    this.lost = [0, 0];
    this.stats = { ashore: 0 };
    this._visuals();
    game.bus.on('ship:respawn', (sh) => this._renewed(sh));
  }

  /** A respawnable craft's new hull: her davit boats back, her crewmen aboard, her NCUs respawn at their posts. */
  _renewed(sh) {
    sh._crewGone = false; sh._mustered = false; sh._abandonAt = 0; sh.boatLoad = null; sh._mSlot = {};
    sh.boatsLeft = sh.L.boats.map(() => true);
    if (sh.visual.boats) for (const m of sh.visual.boats) m.visible = true;
    this._crewmen(sh); sh._crewDirty = true;
    let k = 0;
    for (const s of sh.crew) if (!s.alive) s.respawnTimer = 1 + 0.3 * k++;
  }

  // ------------------------------------------------------------------------------------------------ stations

  /** Assigns each NCU a post (ship-local), from the layout's stations, flight deck spots, deck edges and mounts. */
  _stations(sh) {
    const L = sh.L, def = sh.def, used = new Map();
    const take = (kind) => {
      const list = this._postsOf(sh, kind);
      if (!list.length) return null;
      const n = used.get(kind) || 0;
      used.set(kind, n + 1);
      const p = list[n % list.length], ring = Math.floor(n / list.length);
      // (several on one post: spread round it)
      return ring ? { ...p, x: p.x + Math.cos(ring * 2.1) * 0.9, z: p.z + Math.sin(ring * 2.1) * 0.9 } : p;
    };
    for (const s of sh.crew) {
      const r = s.naval.role;
      let post = null;
      if (r === 'GUNNER') {
        const m = L.mounts[s.naval.mount];
        // a deck machine gun is manned where it stands; everything else is fought from the CIC
        if (m && m.type === 'hmg') { const f = m.face || 0; post = { x: m.x - Math.sin(f) * 0.9, y: m.y, z: m.z - Math.cos(f) * 0.9, yaw: f, act: 0 }; }
      }
      // (the first naval mechanic has the helm; the rest the engine room)
      if (!post && r === 'MECH_NAV' && s.naval.k === 0) post = take('helm');
      if (!post) for (const k of SPEC[r].st) { post = take(k); if (post) break; }
      if (!post) post = take('berth') || { x: 0, y: sh.model.mainY, z: 0, yaw: 0, act: 0 };
      s.post = post;
      s.crewJob = { state: 'post', path: null, pi: 0, lx: post.x, ly: post.y, lz: post.z, lyaw: post.yaw || 0, t: 0, fire: null, boat: -1 };
    }
  }

  /** Posts of a kind on a ship: {x, y, z, yaw, act}. */
  _postsOf(sh, kind) {
    const L = sh.L, m = sh.model;
    sh._posts = sh._posts || new Map();
    if (sh._posts.has(kind)) return sh._posts.get(kind);
    let out = [];
    const seat = (st, act) => ({ x: st.x, y: st.y, z: st.z, yaw: st.yaw || 0, act });
    const roomKind = (k) => L.rooms.filter((r) => r.kind === k).map((r) => ({ x: (r.x0 + r.x1) / 2 + 0.6, y: r.y, z: (r.z0 + r.z1) / 2 + 0.5, yaw: 0, act: 0 }));
    if (kind === 'fdeck') out = (L.spots.length ? L.spots : L.pads).map((p, i) => ({ x: p.x + (i % 2 ? 9 : -9), y: p.y, z: p.z, yaw: Math.PI / 2, act: 0 }));
    else if (kind === 'spot') {
      // bridge wings (the bridge's side doors, out on the wing) and the upper deck forward and aft
      const br = m.blocks.find((b) => b.bridge);
      if (br) for (const sd of [1, -1]) out.push({ x: (sd > 0 ? br.bridge.x1 : br.bridge.x0) + sd * 1.3, y: br.bridge.y, z: br.bridge.z0 + (br.bridge.z1 - br.bridge.z0) * 0.3, yaw: sd * 0.8, act: 0 });
      for (const zz of [0.32, -0.3]) for (const sd of [1, -1]) {
        const S = sh.model.shape, lz = sh.def.L * zz, ly = this.sys.localGround(sh, sd * 2, lz, S.deckY((lz + S.L / 2) / S.L) + 0.5);
        if (ly > -1e8) out.push({ x: sd * 2, y: ly, z: lz, yaw: zz > 0 ? 0 : Math.PI, act: 0 });
      }
    } else if (kind === 'deck') {
      // the open deck: its waypoints (the flight deck's on carriers, the upper deck's on escorts)
      for (const ni of L.deckNodes) { const n = L.nodes[ni]; out.push({ x: n.x, y: n.y, z: n.z, yaw: 0, act: 0 }); }
    } else if (kind === 'mount') out = [];
    else if (kind === 'well') out = roomKind('well');
    else {
      const st = L.stations.filter((x) => x.kind === kind);
      out = st.map((x) => seat(x, kind === 'helm' || kind === 'cic' || kind === 'radio' ? NCU_ACT.SIT : kind === 'engine' ? NCU_ACT.TYPE : 0));
      if (!out.length) out = roomKind(kind);
    }
    sh._posts.set(kind, out);
    return out;
  }

  // ------------------------------------------------------------------------------------------------ crewmen

  _crewmen(sh) {
    const n = sh.def.crewmen ?? 100, L = sh.L;
    // posts round the ship: rooms below decks (most), the superstructure, the hangar, the upper deck
    const posts = [];
    for (const r of L.rooms) {
      if (r.kind === 'stair') continue;
      const area = (r.x1 - r.x0) * (r.z1 - r.z0), k = Math.max(1, Math.min(8, Math.round(area / 14)));
      for (let i = 0; i < k; i++) posts.push([r.x0 + 0.5 + Math.random() * Math.max(0.1, r.x1 - r.x0 - 1), r.y, r.z0 + 0.5 + Math.random() * Math.max(0.1, r.z1 - r.z0 - 1), r.id]);
    }
    const C = sh.crewmen = {
      n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), yaw: new Float32Array(n), alive: new Uint8Array(n), room: new Int16Array(n), muster: new Float32Array(n), live: n,
      // moving about: where to (tx, ty, tz), how long to stay (wait), the stride phase, the area kept to (a room's
      // floor; deck hands: -1, they walk the upper / flight deck from waypoint to waypoint along its links)
      tx: new Float32Array(n), ty: new Float32Array(n), tz: new Float32Array(n), wait: new Float32Array(n), phase: new Float32Array(n), node: new Int32Array(n),
      bx0: new Float32Array(n), bx1: new Float32Array(n), bz0: new Float32Array(n), bz1: new Float32Array(n), busy: new Uint8Array(n), far: new Uint8Array(n),
    };
    const rooms = new Map(L.rooms.map((r) => [r.id, r]));
    const deck = L.deckNodes.filter((ni) => L.nodes[ni]);
    const onDeck = deck.length ? Math.round(n * (sh.def.flightDeck ? 0.22 : 0.14)) : 0;
    for (let i = 0; i < n; i++) {
      C.yaw[i] = Math.random() * 6.28; C.alive[i] = 1; C.muster[i] = -1; C.node[i] = -1;
      C.wait[i] = Math.random() * 20; C.phase[i] = Math.random() * 4; C.busy[i] = Math.random() < 0.5 ? 1 : 0;
      if (i < onDeck) {
        const ni = deck[(i * 7919) % deck.length], nd = L.nodes[ni];
        C.x[i] = nd.x + (Math.random() - 0.5) * 2; C.y[i] = nd.y; C.z[i] = nd.z + (Math.random() - 0.5) * 2; C.room[i] = -1; C.node[i] = ni;
      } else {
        const p = posts[(i * 7919) % Math.max(1, posts.length)] || [0, sh.model.mainY, 0, -1];
        C.x[i] = p[0]; C.y[i] = p[1]; C.z[i] = p[2]; C.room[i] = p[3];
        const r = rooms.get(p[3]);
        if (r) { C.bx0[i] = r.x0 + 0.5; C.bx1[i] = Math.max(r.x0 + 0.5, r.x1 - 0.5); C.bz0[i] = r.z0 + 0.5; C.bz1[i] = Math.max(r.z0 + 0.5, r.z1 - 0.5); }
        else { C.bx0[i] = C.bx1[i] = p[0]; C.bz0[i] = C.bz1[i] = p[2]; }
      }
      C.tx[i] = C.x[i]; C.ty[i] = C.y[i]; C.tz[i] = C.z[i];
    }
  }

  /** Moves a ship's crewmen about (ship-local, so a moving ship carries them): a few steps to a new spot in their
   *  compartment, or to the next deck waypoint, then a spell working / standing there. */
  _wander(sh, dt) {
    const C = sh.crewmen, L = sh.L;
    for (let i = 0; i < C.n; i++) {
      if (!C.alive[i] || C.muster[i] !== -1) continue;
      const dx = C.tx[i] - C.x[i], dz = C.tz[i] - C.z[i], d = Math.sqrt(dx * dx + dz * dz);
      if (d > 0.08) {
        const step = Math.min(d, 1.15 * dt), f = step / d;
        C.x[i] += dx * f; C.z[i] += dz * f; C.y[i] += (C.ty[i] - C.y[i]) * f;
        C.yaw[i] = Math.atan2(dx, dz);
        C.phase[i] += step * 1.7;
        continue;
      }
      C.phase[i] = 0; C.tx[i] = C.x[i]; C.tz[i] = C.z[i];
      if ((C.wait[i] -= dt) > 0) continue;
      C.wait[i] = 5 + Math.random() * 28;
      C.busy[i] = Math.random() < 0.55 ? 1 : 0;
      const ni = C.node[i];
      if (ni >= 0) {
        // the next waypoint along the deck (never through a door or up a ladder)
        const adj = L.adj[ni], k = adj.length >> 1;
        let nx = -1;
        for (let t = 0, s0 = Math.floor(Math.random() * Math.max(1, k)); t < k; t++) {
          const j = adj[((s0 + t) % k) * 2], nd = L.nodes[j];
          if (adj[((s0 + t) % k) * 2 + 1] < 0 && nd.room < 0 && Math.abs(nd.y - L.nodes[ni].y) < 0.6) { nx = j; break; }
        }
        if (nx >= 0) { const nd = L.nodes[nx]; C.node[i] = nx; C.tx[i] = nd.x + (Math.random() - 0.5) * 1.6; C.ty[i] = nd.y; C.tz[i] = nd.z + (Math.random() - 0.5) * 1.6; }
      } else if (C.bx1[i] > C.bx0[i] || C.bz1[i] > C.bz0[i]) {
        C.tx[i] = C.bx0[i] + Math.random() * (C.bx1[i] - C.bx0[i]);
        C.tz[i] = C.bz0[i] + Math.random() * (C.bz1[i] - C.bz0[i]);
      }
    }
  }

  /** Blast inside / on a ship (ship-local point, radius m): crewmen near it are killed. @returns how many */
  crewBlast(sh, lx, ly, lz, r) {
    const C = sh.crewmen;
    if (!C) return 0;
    let k = 0;
    const r2 = r * r;
    for (let i = 0; i < C.n; i++) {
      if (!C.alive[i]) continue;
      const dx = C.x[i] - lx, dy = (C.y[i] + 1) - ly, dz = C.z[i] - lz;
      if (dx * dx + dy * dy * 2 + dz * dz < r2) { C.alive[i] = 0; C.live--; k++; }
    }
    if (k) { this.lost[sh.team] += k; sh._crewDirty = true; }
    return k;
  }

  // ------------------------------------------------------------------------------------------------ spawning

  /** game.spawnSoldier for a naval NCU / gunner: at his post aboard, unless his ship is lost (then never again). */
  spawn(s) {
    const sh = s.navalShip;
    // (a lost warship's people never come back; a respawnable craft's come back with her new hull: _renewed)
    if (!sh || !sh.alive || sh.sunk) { s.alive = false; s.respawnTimer = Infinity; return; }
    const j = s.crewJob, p = s.post;
    j.state = 'post'; j.path = null; j.lx = p.x; j.ly = p.y; j.lz = p.z; j.lyaw = p.yaw || 0; j.fire = null; j.boat = -1;
    sh.toWorld(p.x, p.y, p.z, _v);
    s.spawn(_v.x, _v.y, _v.z, sh.yaw + j.lyaw);
    s.everSpawned = true; s.downed = false; s.pow = 0;
    s.pinned = true;
    this.game.bus.emit('spawn', s);
  }

  // ------------------------------------------------------------------------------------------------ per frame

  /** Damage control factor of a ship (0 … ~1.3): the firefighters and naval mechanics aboard and fit. */
  damageControl(sh) {
    let k = 0.15;
    for (const s of sh.crew) if (s.alive && !s.downed && s.pinned && (s.naval.role === 'FIRE' || s.naval.role === 'MECH_NAV')) k += 0.1;
    return Math.min(1.3, k);
  }

  /** Is a mount's operator at his post (alive, not down)? */
  manned(sh, mi) {
    for (const s of sh.crew) if (s.naval.mount === mi) return s.alive && !s.downed && s.pinned;
    return false;
  }

  update(dt) {
    this.time += dt;
    this._frame = (this._frame || 0) + 1;
    const g = this.game;
    for (const sh of this.sys.list) {
      if (sh.sunk && !sh._crewGone) this._goneDown(sh);
      if (sh.sunk) continue;
      if (sh.abandon && !sh._mustered) this._abandon(sh);
      // (the men of a ship far off and in no trouble go about their work every fourth frame, by all the time gone by)
      const far = sh._crewFar = this._farOff(sh);
      sh._crewDt = (sh._crewDt || 0) + dt;
      if (far && (this._frame + sh.id) % 4) continue;
      const span = sh._crewDt;
      sh._crewDt = 0;
      for (const s of sh.crew) {
        if (!s.alive || s.vehicle) continue; // (driving one of her dock vehicles: dock-ops.js)
        if (!s.pinned) continue; // knocked down, wounded, swimming: the soldier's own physics
        const j = s.crewJob;
        if (s.downed || s.knocked || s.bodyDown) { s.pinned = false; s.ncuAct = 0; continue; }
        if (j.state === 'boat' || j.state === 'landing' || j.state === 'rest') continue; // in a launched boat / ashore from it
        this._job(sh, s, j, span);
      }
      // fires: the firefighters on them put them out
      for (const f of sh.fires) {
        let crew = 0;
        for (const s of sh.crew) if (s.alive && s.crewJob.fire === f && s.crewJob.state === 'fight') crew++;
        if (crew) f.size -= dt * 0.05 * crew;
      }
      if (sh.abandon) this._musterStep(sh, dt);
    }
    this._boatsStep(dt);
    this._shoreStep(dt);
    void g;
  }

  /** Whether a ship lies over 250 m from the camera with no fire, flooding or order to abandon aboard: her men's doings can go slower unseen. */
  _farOff(sh) {
    if (sh.abandon || sh.sinking > 0 || sh.fires.length || !sh.alive) return false;
    const c = this.game.render && this.game.render.camera;
    return !!c && (c.position.x - sh.pos.x) ** 2 + (c.position.z - sh.pos.z) ** 2 > (CREW_FAR + sh.radius) ** 2;
  }

  /** After the ship has moved this frame: pinned crew placed from their ship-local positions (not carried). */
  place() {
    for (const sh of this.sys.list) {
      if (sh.sunk) continue;
      // (far off and lying still, they are put where they stand when they have moved: they stay there to be seen and hit)
      if (sh._crewFar && (this._frame + sh.id) % 4 && Math.abs(sh.speed) < 0.3) continue;
      for (const s of sh.crew) {
        if (!s.alive || !s.pinned || s.vehicle) continue;
        const j = s.crewJob;
        if (j.state === 'boat' || j.state === 'landing' || j.state === 'rest') continue;
        sh.toWorld(j.lx, j.ly + (s.ncuAct === NCU_ACT.SIT ? NCU_SEAT_Y : 0), j.lz, _v);
        s.pos.copy(_v); s.yaw = sh.yaw + j.lyaw;
      }
    }
  }

  _job(sh, s, j, dt) {
    const r = s.naval.role;
    // firefighters: to the nearest unattended fire; back to the locker when it is out
    if (r === 'FIRE' && !sh.abandon) {
      if (j.fire && (j.fire.size <= 0.05 || !sh.fires.includes(j.fire))) { j.fire = null; this._goTo(sh, s, j, s.post, 'post', WALK); }
      if (!j.fire && sh.fires.length) {
        let best = null, bd = 1e9;
        for (const f of sh.fires) { const d = hypot2(f.x - j.lx, f.z - j.lz) + Math.abs(f.y - j.ly) * 4; if (d < bd) { bd = d; best = f; } }
        if (best) { j.fire = best; this._goTo(sh, s, j, { x: best.x + 1.5, y: best.y, z: best.z, yaw: 0 }, 'fight', RUN); }
      }
    }
    if (j.path) {
      this._walk(sh, s, j, dt);
      return;
    }
    if (j.state === 'fight' && j.fire) { s.ncuAct = NCU_ACT.TEND; s.stance = 0; j.lyaw = Math.atan2(j.fire.x - j.lx, j.fire.z - j.lz); return; }
    if (j.state === 'post' || j.state === 'task') {
      const at = j.state === 'task' ? j.goal : s.post;
      // (nothing in the hands: empty hands hang, the sidearm stays in its holster)
      s.ncuAct = at.act || NCU_ACT.WALK; s.stance = 0; j.lyaw = at.yaw || 0;
      s.pitch = r === 'SPOTTER' ? 0.05 + Math.sin(this.time * 0.3 + s.id) * 0.05 : 0;
      // the rounds: after a spell at the post, off to the next place of the role's round and back
      j.t += dt;
      const R = ROUNDS[r];
      if (!R || sh.abandon || r === 'GUNNER') return;
      if (j.wait === undefined) j.wait = 15 + ((s.id * 7919) % 60);
      if (j.t < j.wait) return;
      j.t = 0;
      if (j.state === 'task') { j.wait = 30 + Math.random() * 70; this._goTo(sh, s, j, s.post, 'post', WALK); return; }
      j.ri = ((j.ri ?? -1) + 1) % R.length;
      const [kind, act] = R[j.ri], list = this._postsOf(sh, kind);
      if (!list.length) { j.wait = 20; return; }
      const p = list[Math.floor(Math.random() * list.length)];
      // (beside the place, not on it: a step off, facing it)
      const a = Math.random() * 6.28, d = kind === 'deck' ? 0 : 1.1;
      const to = { x: p.x + Math.cos(a) * d, y: p.y, z: p.z + Math.sin(a) * d, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)), act };
      j.wait = 12 + Math.random() * 30;
      this._goTo(sh, s, j, to, 'task', WALK);
    }
  }

  /** Plans a walk along the ship's waypoint graph to a ship-local point. */
  _goTo(sh, s, j, to, state, speed) {
    const L = sh.L, a = this._nearNode(L, j.lx, j.ly, j.lz), b = this._nearNode(L, to.x, to.y, to.z);
    const route = a >= 0 && b >= 0 ? this._route(L, a, b) : null;
    j.path = route ? route.concat([[to.x, to.y, to.z, -1]]) : [[to.x, to.y, to.z, -1]];
    j.pi = 0; j.state = state; j.speed = speed; j.goal = to;
  }

  _walk(sh, s, j, dt) {
    const p = j.path[j.pi], last = j.pi === j.path.length - 1;
    // (his own line: keeps to the right of the passage by his own margin, straight through doorways; cuts the
    // corners — on to the next point before he reaches this one)
    if (j.lane === undefined) { j.lane = 0.22 + Math.random() * 0.2; j.pace = 0.88 + Math.random() * 0.24; }
    let tx = p[0], tz = p[2];
    if (!last && p[3] < 0) {
      const q = j.path[j.pi + 1], ax = q[0] - (j.pi > 0 ? j.path[j.pi - 1][0] : j.lx), az = q[2] - (j.pi > 0 ? j.path[j.pi - 1][2] : j.lz), al = hypot2(ax, az) || 1;
      tx += az / al * j.lane * -1; tz += -ax / al * j.lane * -1;
    }
    const dx = tx - j.lx, dy = p[1] - j.ly, dz = tz - j.lz, d = hypot2(dx, dz);
    // a door on this leg: open it as he comes up to it (it swings shut behind him)
    if (p[3] >= 0 && d < 2.6) this.sys.setDoor(sh, p[3], 1, 2.5);
    // someone close ahead (on his way, or standing): he slows behind him, and steps round one who is standing
    let k = 1, side = 0;
    if (d > 0.01) for (let i = 0, os = sh.crew; i < os.length; i++) { const o = os[i];
      if (o === s || !o.alive || !o.pinned) continue;
      const oj = o.crewJob, ox = oj.lx - j.lx, oz = oj.lz - j.lz;
      if (Math.abs(oj.ly - j.ly) > 1.2 || Math.abs(ox) > 1.6 || Math.abs(oz) > 1.6) continue;
      const along = (ox * dx + oz * dz) / d, across = (ox * dz - oz * dx) / d;
      if (along > 0 && along < 1.4 && Math.abs(across) < 0.6) {
        const moving = !!oj.path;
        k = Math.min(k, moving ? Math.max(0.15, (along - 0.5) / 0.9) : 0.6);
        if (!moving) side = across > 0 ? -1 : 1;
      }
    }
    const step = j.speed * j.pace * k * dt;
    if (d <= step + 0.02 || (!last && d < 0.45)) {
      if (last) { j.lx = p[0]; j.ly = p[1]; j.lz = p[2]; }
      else j.ly = p[1];
      if (++j.pi >= j.path.length) { j.path = null; if (j.goal && j.goal.yaw !== undefined) j.lyaw = j.goal.yaw; s.vx = s.vz = 0; s.speed = 0; return; }
      return;
    }
    // (stairs: height follows the leg)
    const ux = dx / d, uz = dz / d;
    j.lx += (ux + uz * side * 0.5) * step; j.lz += (uz - ux * side * 0.5) * step; j.ly += dy * Math.min(1, step / d);
    // (turns into the new heading rather than snapping to it)
    let a = Math.atan2(dx, dz) - j.lyaw; a = Math.atan2(Math.sin(a), Math.cos(a));
    j.lyaw += a * Math.min(1, dt * 7);
    s.ncuAct = NCU_ACT.WALK; s.stance = 0;
    const w = sh.yaw + j.lyaw, v = step / Math.max(1e-4, dt);
    s.vx = Math.sin(w) * v; s.vz = Math.cos(w) * v; s.speed = v;
    s.walkPhase += v * dt * 2.1;
  }

  _nearNode(L, x, y, z) {
    let best = -1, bd = 1e9;
    for (let i = 0; i < L.nodes.length; i++) {
      const n = L.nodes[i], d = hypot2(n.x - x, n.z - z) + Math.abs(n.y - y) * 3;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** A* over the layout graph: [[x, y, z, door], …] (door: the door crossed on the way to that point, -1 none). */
  _route(L, a, b) {
    const N = L.nodes.length, G = new Float32Array(N).fill(1e9), F = new Int32Array(N).fill(-1), FD = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    const open = [a]; G[a] = 0;
    const nb = L.nodes[b], h = (i) => { const n = L.nodes[i]; return hypot2(n.x - nb.x, n.z - nb.z) + Math.abs(n.y - nb.y); };
    let it = 0;
    while (open.length && it++ < 4000) {
      let bi = 0, bf = 1e18;
      for (let i = 0; i < open.length; i++) { const f = G[open[i]] + h(open[i]); if (f < bf) { bf = f; bi = i; } }
      const k = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      if (k === b) break;
      if (done[k]) continue; done[k] = 1;
      const A = L.adj[k], nk = L.nodes[k];
      for (let i = 0; i < A.length; i += 2) {
        const m = A[i];
        if (done[m]) continue;
        const nm = L.nodes[m], c = G[k] + hypot2(nm.x - nk.x, nm.z - nk.z) + Math.abs(nm.y - nk.y) * 1.5;
        if (c < G[m]) { G[m] = c; F[m] = k; FD[m] = A[i + 1]; open.push(m); }
      }
    }
    if (a !== b && F[b] < 0) return null;
    const out = [];
    for (let k = b; k !== a && k >= 0; k = F[k]) { const n = L.nodes[k]; out.push([n.x, n.y, n.z, FD[k]]); }
    out.reverse();
    return out;
  }

  // ------------------------------------------------------------------------------------------------ abandon ship

  _abandon(sh) {
    sh._mustered = true;
    const L = sh.L;
    // NCUs: to the nearest boat station that is not under water; crewmen muster over a minute or two
    for (const s of sh.crew) {
      if (!s.alive || !s.pinned) continue;
      const j = s.crewJob, bi = this._boatFor(sh, j.lx, j.ly, j.lz);
      if (bi < 0) continue;
      const b = L.boats[bi], n = (sh._mSlot || (sh._mSlot = {}))[bi] = ((sh._mSlot[bi] || 0) + 1);
      j.boat = bi; j.fire = null;
      // (each to his own place in the boat party: rows of four along the deck inboard of the davits, not all on
      // the one spot)
      const row = Math.floor((n - 1) / 4), col = (n - 1) % 4;
      const mx = b.x - Math.sign(b.side || 1) * Math.min(2.6, row * 0.85), mz = b.z + (col - 1.5) * 1.1 + (Math.random() - 0.5) * 0.3;
      this._goTo(sh, s, j, { x: mx, y: b.y, z: mz, yaw: b.side > 0 ? Math.PI / 2 : -Math.PI / 2 }, 'muster', RUN * (0.65 + Math.random() * 0.3));
    }
    const C = sh.crewmen;
    for (let i = 0; i < C.n; i++) if (C.alive[i]) C.muster[i] = 20 + Math.random() * 90;
    sh.boatLoad = L.boats.map(() => ({ n: 0, crew: [] }));
  }

  _boatFor(sh, x, y, z) {
    const L = sh.L;
    let best = -1, bd = 1e9;
    for (let i = 0; i < L.boats.length; i++) {
      if (!sh.boatsLeft[i]) continue;
      const b = L.boats[i], d = hypot2(b.x - x, b.z - z) + Math.abs(b.y - y) * 2 + (sh.listDir && Math.sign(b.side) !== Math.sign(sh.listDir) ? 25 : 0);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  _musterStep(sh, dt) {
    const C = sh.crewmen, L = sh.L;
    // crewmen reach the boats over time (those left aboard when she goes down are lost)
    for (let i = 0; i < C.n; i++) {
      if (!C.alive[i] || C.muster[i] < 0) continue;
      C.muster[i] -= dt;
      if (C.muster[i] > 0) continue;
      const bi = this._boatFor(sh, C.x[i], C.y[i], C.z[i]);
      // (no boat left: to the liferafts over the side)
      if (bi < 0) { C.muster[i] = -2; continue; }
      C.muster[i] = -2; sh.boatLoad[bi].n++;
      C.boat = C.boat || new Int8Array(C.n).fill(-1); C.boat[i] = bi;
      const b = L.boats[bi];
      C.x[i] = b.x + (Math.random() - 0.5) * 3; C.y[i] = b.y; C.z[i] = b.z + (Math.random() - 0.5) * 5; C.yaw[i] = b.side > 0 ? 1.57 : -1.57;
      sh._crewDirty = true;
    }
    for (const s of sh.crew) {
      const j = s.crewJob;
      if (s.alive && s.pinned && j.state === 'muster' && !j.path && j.boat >= 0 && sh.boatsLeft[j.boat] && !sh.boatLoad[j.boat].crew.includes(s)) sh.boatLoad[j.boat].crew.push(s);
    }
    // a boat goes when it has its load, when nobody else is coming, or when the water reaches its station
    const cap = 25;
    for (let i = 0; i < L.boats.length; i++) {
      if (!sh.boatsLeft[i]) continue;
      const ld = sh.boatLoad[i], load = ld.n + ld.crew.length;
      const b = L.boats[i];
      sh.toWorld(b.x, b.y, b.z, _v);
      const flooded = _v.y < CONFIG.world.waterLevel + 1.5;
      const late = this.time - (sh._abandonAt || (sh._abandonAt = this.time)) > 150;
      if (load >= cap || (load > 0 && (flooded || late || sh.sinking > 0.55)) || (flooded && load === 0)) this._launch(sh, i, flooded && load === 0);
    }
  }

  /**
   * Landing beaches along a base's coast either side of its harbour (cached): the waterline where the shore shelves
   * gently, with an approach point in the water off it. {x, z (the waterline), ax, az, u, v}
   */
  _beaches(base) {
    this._bch = this._bch || new Map();
    if (this._bch.has(base)) return this._bch.get(base);
    const T = this.game.map.terrain, wl = CONFIG.world.waterLevel, out = [];
    const vs = [];
    for (let v = PIERS[0].v - 110; v > -BASE.halfLength - 260; v -= 24) vs.push(v);
    for (let v = PIERS[PIERS.length - 1].v + 110; v < BASE.halfLength + 260; v += 24) vs.push(v);
    for (const v of vs) {
      let found = null;
      for (let u = BASE.coast - 160; u < BASE.coast + 80; u += 2) {
        const p = baseToWorld(base, u, v);
        if (T.baseHeight(p.x, p.z) > wl - 0.4) { found = u; break; }
      }
      if (found === null) continue;
      // a beach, not a wall: the ground rises gently inland of the waterline
      const q = baseToWorld(base, found + 10, v), h = T.baseHeight(q.x, q.z);
      if (h > wl + 3.5 || h < wl) continue;
      const p = baseToWorld(base, found, v), a = baseToWorld(base, found - 30, v);
      out.push({ x: p.x, z: p.z, ax: a.x, az: a.z, u: found, v });
    }
    this._bch.set(base, out);
    return out;
  }

  /** Lowers boat i of a ship with its load (empty: lost with the davits under water). */
  _launch(sh, i, lost) {
    sh.boatsLeft[i] = false;
    if (sh.visual.boats && sh.visual.boats[i]) sh.visual.boats[i].visible = false;
    if (lost) return;
    const L = sh.L, b = L.boats[i], ld = sh.boatLoad[i], C = sh.crewmen;
    // the crewmen waiting at this station are in the boat now (not drawn on deck)
    if (C.boat) for (let k = 0; k < C.n; k++) if (C.alive[k] && C.boat[k] === i) { C.alive[k] = 0; C.live--; C.muster[k] = -3; }
    sh._crewDirty = true;
    sh.toWorld(b.boat.x, b.boat.y, b.boat.z, _v);
    const boat = { team: sh.team, ship: sh, pos: _v.clone(), yaw: sh.yaw, speed: 0, crewmen: ld.n, crew: ld.crew.slice(), lower: Math.max(0, _v.y - 0.2), t: 0, mesh: null, done: false, player: null };
    // seats: two rows down the boat
    boat.crew.forEach((s, k) => { s.crewJob.state = 'boat'; s.crewJob.seat = k; s.ncuAct = NCU_ACT.SIT; s.pinned = true; });
    // for a beach on her own side's coast (one of the nearer ones, so that the boats spread along the shore): out
    // past the pier heads first if she is among the piers, along outside them, then straight in
    const base = BASES.find((q) => q.team === sh.team) || BASES[sh.team], bch = this._beaches(base);
    const near = bch.slice().sort((a, c) => hypot2(a.x - _v.x, a.z - _v.z) - hypot2(c.x - _v.x, c.z - _v.z)).slice(0, 4);
    const B = near[Math.floor(Math.random() * near.length)] || { x: _v.x, z: _v.z, ax: _v.x, az: _v.z, u: 0, v: 0 };
    const u0 = (_v.x - base.x) * base.inland, v0 = (_v.z - base.z) * base.inland, uOut = BASE.coast - PIER.len - 45 - Math.random() * 30;
    const route = [];
    const vMin = PIERS[0].v - 30, vMax = PIERS[PIERS.length - 1].v + 30;
    if (u0 > uOut && v0 > vMin && v0 < vMax) { route.push(baseToWorld(base, uOut, v0), baseToWorld(base, uOut, B.v)); }
    route.push({ x: B.ax, z: B.az });
    boat.route = route; boat.ri = 0;
    boat.home = { x: B.x, z: B.z };
    boat.mesh = new THREE.Mesh(b.geo === 'rhib' ? this.tenderGeo[sh.team] : this.boatGeo, this.sys.material);
    boat.mesh.castShadow = true;
    this.game.render.scene.add(boat.mesh);
    this.boats.push(boat);
    this.game.bus.emit('notice', `${sh.name.toUpperCase()}: LIFEBOAT AWAY (${ld.n + ld.crew.length})`);
  }

  _boatsStep(dt) {
    const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
    for (let k = this.boats.length - 1; k >= 0; k--) {
      const b = this.boats[k];
      b.t += dt;
      if (b.lower > 0) {
        // lowered down the ship's side on the falls
        const d = Math.min(b.lower, dt * 1.2);
        b.lower -= d; b.pos.y -= d;
        if (b.lower <= 0) b.pos.y = wl;
      } else if (b.beached) {
        if (this._disembark(b, dt)) { this.boats.splice(k, 1); continue; }
      } else {
        // under way for home: hold off the ship first, then straight for the coast (round the islands by keeping to
        // deep water: a shoal ahead turns her along it)
        const R = b.route && b.ri < b.route.length ? b.route[b.ri] : b.home;
        if (R !== b.home && hypot2(R.x - b.pos.x, R.z - b.pos.z) < 22) b.ri++;
        const want = Math.atan2(R.x - b.pos.x, R.z - b.pos.z);
        let err = want - b.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
        // (each coxswain his own hand on the tiller and throttle)
        b.helm = b.helm || 0.18 + Math.random() * 0.14; b.vmax = b.vmax || 3.8 + Math.random() * 1.4;
        b.yaw += Math.max(-b.helm * dt, Math.min(b.helm * dt, err));
        b.speed = Math.min(b.vmax, b.speed + dt * 0.5);
        const ax = b.pos.x + Math.sin(b.yaw) * 12, az = b.pos.z + Math.cos(b.yaw) * 12;
        // (she runs on until her forefoot takes the beach, and stays there; short of the run in a shoal turns her)
        const shoalAhead = T.baseHeight(ax, az) > wl - 1.2, home = R === b.home;
        if (shoalAhead && !home) b.yaw += dt * 0.6;
        b.pos.x += Math.sin(b.yaw) * b.speed * dt; b.pos.z += Math.cos(b.yaw) * b.speed * dt;
        b.pos.y = wl + (this.game.water ? this.game.water.height(b.pos.x, b.pos.z) : 0) * 0.8 - 0.1;
        if (this.game.water && b.speed > 1) this.game.water.splat(b.pos.x - Math.sin(b.yaw) * 4.5, b.pos.z - Math.cos(b.yaw) * 4.5, 2.2, 0.6);
        b.run = (b.run || 0) + dt;
        if (T.baseHeight(b.pos.x + Math.sin(b.yaw) * 4.5, b.pos.z + Math.cos(b.yaw) * 4.5) > wl - 0.6 || b.run > 900) this._beach(b);
      }
      b.mesh.position.set(b.pos.x, b.pos.y + 0.6, b.pos.z);
      b.mesh.rotation.set(0, b.yaw, 0);
      // the people aboard, seated in two rows
      for (const s of b.crew) {
        if (!s.alive || s.crewJob.state !== 'boat') continue;
        const i = s.crewJob.seat, row = Math.floor(i / 2), side = i % 2 ? 0.6 : -0.6;
        const lz = 2.6 - row * 0.6, c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
        s.pos.set(b.pos.x + side * c + lz * sn, b.pos.y + 0.75, b.pos.z - side * sn + lz * c);
        s.yaw = b.yaw; s.ncuAct = NCU_ACT.SIT; s.pinned = true;
      }
      if (b.player) {
        const p = b.player;
        if (!p.alive || !p.pinned) b.player = null;
        else { p.pos.set(b.pos.x - Math.sin(b.yaw) * 2.6, b.pos.y + 1.1, b.pos.z - Math.cos(b.yaw) * 2.6); p.vx = p.vz = 0; }
      }
    }
  }

  /** A boat takes the ground: she stays there (drawn, pulled up a little), and her people come ashore one by one. */
  _beach(b) {
    const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
    b.beached = true; b.speed = 0; b.outT = 1.2;
    b.pos.y = Math.max(wl - 0.1, T.baseHeight(b.pos.x, b.pos.z) + 0.2);
    // dry land ahead of her bow (a quay: the top of it)
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
    let d = 4;
    while (d < 30 && T.height(b.pos.x + fx * d, b.pos.z + fz * d) < wl + 0.25) d += 1;
    b.land = { x: b.pos.x + fx * (d + 1.5), z: b.pos.z + fz * (d + 1.5) };
    this.saved[b.team] += b.crewmen;
    this.game.bus.emit('notice', `${b.ship.name.toUpperCase()} LIFEBOAT ASHORE (${b.crewmen + b.crew.filter((s) => s.alive).length})`);
    // the beached boats stay (the oldest go once there are many)
    this.beached = this.beached || [];
    this.beached.push(b);
    if (this.beached.length > 30) { const o = this.beached.shift(); this.game.render.scene.remove(o.mesh); }
  }

  /** Those in a beached boat climb out over the bow one after another and walk up the shore, each his own way. */
  _disembark(b, dt) {
    if ((b.outT -= dt) > 0) return false;
    b.outT = 0.6 + Math.random() * 0.9;
    const s = b.crew.find((q) => q.alive && q.crewJob.state === 'boat');
    if (!s) { if (b.player) { b.player.pinned = false; b.player = null; } return true; }
    const T = this.game.map.terrain, fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), rx = fz, rz = -fx;
    s.pos.set(b.pos.x + fx * 3.6, b.pos.y + 0.9, b.pos.z + fz * 3.6);
    // up the shore to a spot of his own, then on toward the base
    // (a dry spot: never back into the water)
    const wl = CONFIG.world.waterLevel;
    let gx = b.land.x + fx * 6, gz = b.land.z + fz * 6;
    for (let t = 0; t < 10; t++) {
      const a = (Math.random() - 0.5) * 1.6, r = 10 + Math.random() * 28, ca = Math.cos(a), sa = Math.sin(a);
      const x = b.land.x + (fx * ca + rx * sa) * r, z = b.land.z + (fz * ca + rz * sa) * r;
      if (T.height(x, z) > wl + 0.6) { gx = x; gz = z; break; }
    }
    const j = s.crewJob;
    j.state = 'landing'; j.shore = [b.land.x + rx * (Math.random() - 0.5) * 4, b.land.z + rz * (Math.random() - 0.5) * 4, gx, gz];
    j.si = 0; j.pace = 1.1 + Math.random() * 0.6; j.home = b.home;
    s.pinned = true; s.ncuAct = NCU_ACT.WALK;
    (this.walkers || (this.walkers = [])).push(s);
    return false;
  }

  /** Survivors walking up from their boat (kinematic); at his spot each is himself again and makes for the base. */
  _shoreStep(dt) {
    const W = this.walkers;
    if (!W || !W.length) return;
    const T = this.game.map.terrain, wl = CONFIG.world.waterLevel;
    for (let i = W.length - 1; i >= 0; i--) {
      const s = W[i], j = s.crewJob;
      if (!s.alive || s.downed || s.knocked || (j.state !== 'landing' && j.state !== 'rest')) { s.pinned = false; s.ncuAct = 0; W.splice(i, 1); continue; }
      if (j.state === 'rest') {
        // on the beach, waiting to be picked up: sitting a while, getting up, walking over to someone, looking out
        // to sea (each to his own rhythm)
        if ((j.restT -= dt) <= 0) {
          if (s.ncuAct === NCU_ACT.SIT || Math.random() < 0.45) {
            j.restT = 8 + Math.random() * 25;
            const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 9, x = s.pos.x + Math.cos(a) * r, z = s.pos.z + Math.sin(a) * r;
            if (T.height(x, z) > wl + 0.6) { j.shore = [x, z]; j.si = 0; j.walking = true; } else j.restT = 3;
          } else { j.restT = 20 + Math.random() * 40; s.ncuAct = NCU_ACT.SIT; j.walking = false; }
        }
        if (!j.walking) { s.vx = s.vz = 0; s.speed = 0; s.pos.y = T.height(s.pos.x, s.pos.z); continue; }
      }
      const tx = j.shore[j.si * 2], tz = j.shore[j.si * 2 + 1], dx = tx - s.pos.x, dz = tz - s.pos.z, d = hypot2(dx, dz);
      if (d < 0.8) {
        if (++j.si * 2 < j.shore.length) continue;
        // there: he stands about where he is (or sits down), until he moves on
        s.vx = s.vz = 0; s.speed = 0; j.walking = false;
        if (j.state === 'landing') { j.state = 'rest'; this.stats.ashore++; }
        j.restT = 4 + Math.random() * 20; s.ncuAct = Math.random() < 0.5 ? NCU_ACT.SIT : 0;
        continue;
      }
      let a = Math.atan2(dx, dz) - s.yaw; a = Math.atan2(Math.sin(a), Math.cos(a));
      s.yaw += a * Math.min(1, dt * 4);
      const wet = T.height(s.pos.x, s.pos.z) < wl - 0.3, sp = j.pace * (wet ? 0.55 : 1) * Math.max(0.25, Math.cos(a));
      s.vx = Math.sin(s.yaw) * sp; s.vz = Math.cos(s.yaw) * sp; s.speed = sp;
      s.pos.x += s.vx * dt; s.pos.z += s.vz * dt;
      s.pos.y = Math.max(T.height(s.pos.x, s.pos.z), wl - 1.0);
      s.ncuAct = NCU_ACT.WALK; s.stance = 0; s.walkPhase += sp * dt * 2.1;
    }
  }

  /** The ship has gone down: whoever is still inside her drowns; crewmen still aboard are lost. */
  _goneDown(sh) {
    sh._crewGone = true;
    const C = sh.crewmen;
    let lost = 0;
    // crewmen who reached the boat deck after the last boat went: over the side in the liferafts (picked up later);
    // those still below are lost with her
    let rafts = 0;
    for (let i = 0; i < C.n; i++) {
      if (!C.alive[i]) continue;
      C.alive[i] = 0;
      if (C.muster[i] === -2) rafts++; else lost++;
    }
    this.saved[sh.team] += rafts;
    if (rafts) this.game.bus.emit('notice', `${sh.name.toUpperCase()}: ${rafts} IN THE LIFERAFTS`);
    C.live = 0;
    this.lost[sh.team] += lost;
    sh._crewDirty = true;
    const combat = this.game.combat;
    for (const s of this.game.soldiers) {
      if (!s.alive) continue;
      const inBoat = s.crewJob && (s.crewJob.state === 'boat' || s.crewJob.state === 'landing' || s.crewJob.state === 'rest' || s.crewJob.state === 'ashore');
      if (inBoat) continue;
      // trapped aboard (a pinned NCU, or anyone inside the hull below the water)
      const aboard = (s.navalShip === sh && s.pinned) || (s.ship === sh);
      if (aboard && combat) combat.damageSoldier(s, 9999, null, 0, 1, 0, false, 'DROWNED');
    }
    // boat stations not yet away go down with her
    for (let i = 0; i < sh.boatsLeft.length; i++) sh.boatsLeft[i] = false;
  }

  // ------------------------------------------------------------------------------------------------ player and boats

  /** A boat station of a ship being abandoned within reach of a soldier: {sh, i}. */
  boatNear(s) {
    for (const sh of this.sys.list) {
      if (!sh.abandon || sh.sunk) continue;
      const dx = s.pos.x - sh.pos.x, dz = s.pos.z - sh.pos.z;
      if (dx * dx + dz * dz > sh.radius * sh.radius) continue;
      sh.toLocal(s.pos.x, s.pos.y, s.pos.z, _v);
      for (let i = 0; i < sh.L.boats.length; i++) {
        if (!sh.boatsLeft[i]) continue;
        const b = sh.L.boats[i];
        if (hypot2(b.x - _v.x, b.z - _v.z) < 3 && Math.abs(b.y - _v.y) < 1.5) return { sh, i };
      }
    }
    return null;
  }

  /** The player takes a seat in a boat: it is lowered at once with whoever is mustered there. */
  boardBoat(s, a) {
    const sh = a.sh;
    if (!sh.boatsLeft[a.i]) return;
    if (!sh.boatLoad) sh.boatLoad = sh.L.boats.map(() => ({ n: 0, crew: [] }));
    this._launch(sh, a.i, false);
    const b = this.boats[this.boats.length - 1];
    if (b) { b.player = s; s.pinned = true; s.ncuAct = 0; this.game.bus.emit('notice', 'IN THE LIFEBOAT — HEADING FOR THE COAST'); }
  }

  // ------------------------------------------------------------------------------------------------ drawing

  _visuals() {
    const R = this.game.render;
    const mat = this.sys.material;
    this.boatGeo = merge(davitBoatGeo().map((x) => { x.computeVertexNormals(); return x; }), 0, false);
    // (a patrol boat's davits hold RHIB tenders)
    this.tenderGeo = [0, 1].map((t) => merge(tenderBoatGeo(t).map((x) => { if (!x.attributes.normal) x.computeVertexNormals(); return x; }), 0, false));
    // davit boats: one small mesh each, hidden when the boat is lowered
    for (const sh of this.sys.list) {
      sh.visual.boats = sh.L.boats.map((b) => { const m = new THREE.Mesh(b.geo === 'rhib' ? this.tenderGeo[sh.team] : this.boatGeo, mat); m.position.set(b.boat.x, b.boat.y, b.boat.z); m.castShadow = true; sh.visual.root.add(m); return m; });
    }
    this._frustum = new THREE.Frustum();
    this._crewSphere = new THREE.Sphere(new THREE.Vector3(), 1.45);
    // crewmen: an instanced crewman (the soldier model in naval dress) per side and pose (standing, two stride frames, working),
    // near and far (LOD 1 and 2)
    this.crewMesh = [0, 1].map((team) => Array.from({ length: 8 }, (_, k) => {
      const im = new THREE.InstancedMesh(crewmanGeo(team, k % 4, k < 4 ? 1 : 2), mat, 900);
      im.count = 0; im.frustumCulled = false; im.castShadow = false;
      R.scene.add(im);
      return im;
    }));
    this._cnt = new Int32Array(16);
  }

  /** Moves and draws the crewmen of the ships near the camera. */
  render(dt, cam) {
    const cnt = this._cnt;
    const camera = this.game.render.camera;
    camera.updateMatrixWorld();
    this._frustum.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    // (180 m, further through a scope)
    const far2 = (180 * this.game.render.baseFov / camera.fov) ** 2;
    cnt.fill(0);
    for (const sh of this.sys.list) {
      if (sh.sunk || !sh.crewmen) continue;
      const dx = cam.x - sh.pos.x, dz = cam.z - sh.pos.z, r = sh.radius + 160;
      if (dx * dx + dz * dz > r * r) continue;
      this._wander(sh, Math.min(dt, 0.1));
      const C = sh.crewmen, T = sh.team * 8, ims = this.crewMesh[sh.team];
      for (let i = 0; i < C.n; i++) {
        if (!C.alive[i]) continue;
        // (men below decks are not drawn while the ship's inside is not)
        if (!sh.visual.int.visible && C.room[i] >= 0 && C.muster[i] === -1 && C.y[i] + 2 < sh.def.D && !sh.sinking) continue;
        sh.toWorld(C.x[i], C.y[i], C.z[i], _v);
        this._crewSphere.center.copy(_v).y += 0.9;
        if (!this._frustum.intersectsSphere(this._crewSphere)) continue;
        const moving = C.muster[i] === -1 && (C.tx[i] !== C.x[i] || C.tz[i] !== C.z[i]);
        const far = C.far[i] = _v.distanceToSquared(cam) > far2 * (C.far[i] ? 0.81 : 1) ? 1 : 0, pose = far * 4 + (moving ? STRIDE[Math.floor(C.phase[i]) & 3] : (C.busy[i] && C.muster[i] === -1 ? 3 : 0));
        if (cnt[T + pose] >= 900) continue;
        _q.setFromAxisAngle(_y, sh.yaw + C.yaw[i]);
        _m.compose(_v, _q, _s);
        ims[pose].setMatrixAt(cnt[T + pose]++, _m);
      }
    }
    for (let k = 0; k < 16; k++) { const im = this.crewMesh[k >> 3][k & 7]; im.count = cnt[k]; if (cnt[k]) im.instanceMatrix.needsUpdate = true; }
  }

  stats() {
    let live = 0, ncu = 0;
    for (const sh of this.sys.list) { if (sh.crewmen) live += sh.crewmen.live; for (const s of sh.crew) if (s.alive) ncu++; }
    return { crewmen: live, ncu, saved: this.saved.slice(), lost: this.lost.slice(), boats: this.boats.length };
  }
}

void NCU_ROLES;
