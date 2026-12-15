import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { box, merge } from '../entities/models/kit.js';
import { NCU_ACT, NCU_SEAT_Y } from '../entities/soldier-rig.js';
import { CLASS } from '../entities/factions.js';
import { Role, Profile, profileSkin } from '../ai/roles.ts';
import { BASES, BASE, baseToWorld } from '../world/layout.js';
import { shipsOfTeam, ncuList, NCU_ROLES } from './ship-defs.js';
import { davitBoatGeo } from './ship-model.js';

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
};
const WALK = 1.5, RUN = 3.2;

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
      const count = {};
      for (const [r, mi] of list) {
        const sp = SPEC[r], k = count[r] = (count[r] || 0) + 1;
        const s = add(team, sp.cls, sp.role, profileSkin(sp.profile, sp.role), sp.profile);
        s.naval = { key: def.key, role: r, k: k - 1, mount: mi };
        s.callsign = `${sp.call} ${def.hullNo}`;
        s.goggle = 0;
        out.push(s);
      }
    }
  }
  return out;
}

/** A sailor: one low figure (dungarees, a cap); the instanced crewmen. */
function sailorGeo(color) {
  const c = color, skin = 0xc49a7a, dark = 0x22262a;
  const g = merge([
    box(0.14, 0.82, 0.16, 0.1, 0.41, 0, c), box(0.14, 0.82, 0.16, -0.1, 0.41, 0, c),
    box(0.42, 0.62, 0.24, 0, 1.13, 0, c), box(0.11, 0.56, 0.12, 0.27, 1.13, 0, c), box(0.11, 0.56, 0.12, -0.27, 1.13, 0, c),
    box(0.2, 0.24, 0.22, 0, 1.58, 0, skin), box(0.24, 0.07, 0.26, 0, 1.72, 0.01, dark), box(0.16, 0.12, 0.16, 0, 0.06, 0.03, dark),
  ].map((x) => { x.computeVertexNormals(); return x; }), 0, false);
  return g;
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
    this._visuals();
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
    const n = sh.def.crewmen || 100, L = sh.L;
    // posts round the ship: rooms below decks (most), the superstructure, the hangar, the upper deck
    const posts = [];
    for (const r of L.rooms) {
      if (r.kind === 'stair') continue;
      const area = (r.x1 - r.x0) * (r.z1 - r.z0), k = Math.max(1, Math.min(8, Math.round(area / 14)));
      for (let i = 0; i < k; i++) posts.push([r.x0 + 0.5 + Math.random() * Math.max(0.1, r.x1 - r.x0 - 1), r.y, r.z0 + 0.5 + Math.random() * Math.max(0.1, r.z1 - r.z0 - 1), r.id]);
    }
    const C = sh.crewmen = { n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), yaw: new Float32Array(n), alive: new Uint8Array(n), room: new Int16Array(n), muster: new Float32Array(n), live: n };
    for (let i = 0; i < n; i++) {
      const p = posts[(i * 7919) % Math.max(1, posts.length)] || [0, sh.model.mainY, 0, -1];
      C.x[i] = p[0]; C.y[i] = p[1]; C.z[i] = p[2]; C.room[i] = p[3]; C.yaw[i] = Math.random() * 6.28; C.alive[i] = 1; C.muster[i] = -1;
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
    const g = this.game;
    for (const sh of this.sys.list) {
      if (sh.sunk && !sh._crewGone) this._goneDown(sh);
      if (sh.sunk) continue;
      if (sh.abandon && !sh._mustered) this._abandon(sh);
      for (const s of sh.crew) {
        if (!s.alive) continue;
        if (!s.pinned) continue; // knocked down, wounded, swimming: the soldier's own physics
        const j = s.crewJob;
        if (s.downed || s.knocked || s.bodyDown) { s.pinned = false; s.ncuAct = 0; continue; }
        if (j.state === 'boat') continue; // seated in a launched boat (the boat places him)
        this._job(sh, s, j, dt);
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
    void g;
  }

  /** After the ship has moved this frame: pinned crew placed from their ship-local positions (not carried). */
  place() {
    for (const sh of this.sys.list) {
      if (sh.sunk) continue;
      for (const s of sh.crew) {
        if (!s.alive || !s.pinned) continue;
        const j = s.crewJob;
        if (j.state === 'boat') continue;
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
        for (const f of sh.fires) { const d = Math.hypot(f.x - j.lx, f.z - j.lz) + Math.abs(f.y - j.ly) * 4; if (d < bd) { bd = d; best = f; } }
        if (best) { j.fire = best; this._goTo(sh, s, j, { x: best.x + 1.5, y: best.y, z: best.z, yaw: 0 }, 'fight', RUN); }
      }
    }
    if (j.path) {
      this._walk(sh, s, j, dt);
      return;
    }
    if (j.state === 'fight' && j.fire) { s.ncuAct = NCU_ACT.TEND; s.stance = 0; j.lyaw = Math.atan2(j.fire.x - j.lx, j.fire.z - j.lz); return; }
    if (j.state === 'post') { s.ncuAct = s.post.act || 0; s.stance = 0; j.lyaw = s.post.yaw || 0; s.pitch = r === 'SPOTTER' ? 0.05 + Math.sin(this.time * 0.3 + s.id) * 0.05 : 0; }
  }

  /** Plans a walk along the ship's waypoint graph to a ship-local point. */
  _goTo(sh, s, j, to, state, speed) {
    const L = sh.L, a = this._nearNode(L, j.lx, j.ly, j.lz), b = this._nearNode(L, to.x, to.y, to.z);
    const route = a >= 0 && b >= 0 ? this._route(L, a, b) : null;
    j.path = route ? route.concat([[to.x, to.y, to.z, -1]]) : [[to.x, to.y, to.z, -1]];
    j.pi = 0; j.state = state; j.speed = speed; j.goal = to;
  }

  _walk(sh, s, j, dt) {
    const p = j.path[j.pi];
    const dx = p[0] - j.lx, dy = p[1] - j.ly, dz = p[2] - j.lz, d = Math.hypot(dx, dz);
    // a door on this leg: open it as he comes up to it (it swings shut behind him)
    if (p[3] >= 0 && d < 2.6) this.sys.setDoor(sh, p[3], 1, 2.5);
    const step = j.speed * dt;
    if (d <= step + 0.02) {
      j.lx = p[0]; j.ly = p[1]; j.lz = p[2];
      if (++j.pi >= j.path.length) { j.path = null; if (j.goal && j.goal.yaw !== undefined) j.lyaw = j.goal.yaw; s.vx = s.vz = 0; s.speed = 0; return; }
      return;
    }
    // (stairs: height follows the leg)
    j.lx += dx / d * step; j.lz += dz / d * step; j.ly += dy * Math.min(1, step / d);
    j.lyaw = Math.atan2(dx, dz);
    s.ncuAct = NCU_ACT.WALK; s.stance = 0;
    const w = sh.yaw + j.lyaw;
    s.vx = Math.sin(w) * j.speed; s.vz = Math.cos(w) * j.speed; s.speed = j.speed;
    s.walkPhase += j.speed * dt * 2.1;
  }

  _nearNode(L, x, y, z) {
    let best = -1, bd = 1e9;
    for (let i = 0; i < L.nodes.length; i++) {
      const n = L.nodes[i], d = Math.hypot(n.x - x, n.z - z) + Math.abs(n.y - y) * 3;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** A* over the layout graph: [[x, y, z, door], …] (door: the door crossed on the way to that point, -1 none). */
  _route(L, a, b) {
    const N = L.nodes.length, G = new Float32Array(N).fill(1e9), F = new Int32Array(N).fill(-1), FD = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    const open = [a]; G[a] = 0;
    const nb = L.nodes[b], h = (i) => { const n = L.nodes[i]; return Math.hypot(n.x - nb.x, n.z - nb.z) + Math.abs(n.y - nb.y); };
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
        const nm = L.nodes[m], c = G[k] + Math.hypot(nm.x - nk.x, nm.z - nk.z) + Math.abs(nm.y - nk.y) * 1.5;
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
      const b = L.boats[bi];
      j.boat = bi; j.fire = null;
      this._goTo(sh, s, j, { x: b.x, y: b.y, z: b.z, yaw: b.side > 0 ? Math.PI / 2 : -Math.PI / 2 }, 'muster', RUN * 0.8);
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
      const b = L.boats[i], d = Math.hypot(b.x - x, b.z - z) + Math.abs(b.y - y) * 2 + (sh.listDir && Math.sign(b.side) !== Math.sign(sh.listDir) ? 25 : 0);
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
    // heading for home: the side's own coast off its base
    const base = BASES.find((q) => q.team === sh.team) || BASES[sh.team];
    const home = baseToWorld(base, BASE.coast + 10, -300);
    boat.home = home;
    boat.mesh = new THREE.Mesh(this.boatGeo, this.sys.material);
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
      } else {
        // under way for home: hold off the ship first, then straight for the coast (round the islands by keeping to
        // deep water: a shoal ahead turns her along it)
        const want = Math.atan2(b.home.x - b.pos.x, b.home.z - b.pos.z);
        let err = want - b.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
        b.yaw += Math.max(-0.25 * dt, Math.min(0.25 * dt, err));
        b.speed = Math.min(4.5, b.speed + dt * 0.5);
        const ax = b.pos.x + Math.sin(b.yaw) * 12, az = b.pos.z + Math.cos(b.yaw) * 12;
        const near = Math.hypot(b.home.x - b.pos.x, b.home.z - b.pos.z) < 40;
        if (T.baseHeight(ax, az) > wl - 1.2 && !near) b.yaw += dt * 0.6;
        b.pos.x += Math.sin(b.yaw) * b.speed * dt; b.pos.z += Math.cos(b.yaw) * b.speed * dt;
        b.pos.y = wl + (this.game.water ? this.game.water.height(b.pos.x, b.pos.z) : 0) * 0.8 - 0.1;
        if (this.game.water && b.speed > 1) this.game.water.splat(b.pos.x - Math.sin(b.yaw) * 4.5, b.pos.z - Math.cos(b.yaw) * 4.5, 2.2, 0.6);
        if (near || T.baseHeight(b.pos.x + Math.sin(b.yaw) * 5, b.pos.z + Math.cos(b.yaw) * 5) > wl - 0.6) { this._ashore(b); this.boats.splice(k, 1); continue; }
      }
      b.mesh.position.set(b.pos.x, b.pos.y + 0.6, b.pos.z);
      b.mesh.rotation.set(0, b.yaw, 0);
      // the people aboard, seated in two rows
      for (const s of b.crew) {
        if (!s.alive) continue;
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

  /** A boat reaches the coast: those aboard come ashore (saved). */
  _ashore(b) {
    const T = this.game.map.terrain;
    this.saved[b.team] += b.crewmen + b.crew.filter((s) => s.alive).length;
    let k = 0;
    for (const s of b.crew) {
      if (!s.alive) continue;
      const x = b.pos.x + Math.sin(b.yaw) * 6 + (k % 5) * 1.2, z = b.pos.z + Math.cos(b.yaw) * 6 + Math.floor(k / 5) * 1.2;
      s.pos.set(x, Math.max(T.height(x, z), CONFIG.world.waterLevel), z);
      s.pinned = false; s.ncuAct = 0; s.crewJob.state = 'ashore'; k++;
    }
    if (b.player) { b.player.pinned = false; b.player = null; }
    this.game.render.scene.remove(b.mesh);
    this.game.bus.emit('notice', `${b.ship.name.toUpperCase()} SURVIVORS ASHORE (${b.crewmen + k})`);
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
      const inBoat = s.crewJob && s.crewJob.state === 'boat';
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
        if (Math.hypot(b.x - _v.x, b.z - _v.z) < 3 && Math.abs(b.y - _v.y) < 1.5) return { sh, i };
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
    // davit boats: one small mesh each, hidden when the boat is lowered
    for (const sh of this.sys.list) {
      sh.visual.boats = sh.L.boats.map((b) => { const m = new THREE.Mesh(this.boatGeo, mat); m.position.set(b.boat.x, b.boat.y, b.boat.z); m.castShadow = true; sh.visual.root.add(m); return m; });
    }
    // crewmen: an instanced figure per side
    this.crewMesh = [0x23365c, 0x3b4636].map((c) => {
      const im = new THREE.InstancedMesh(sailorGeo(c), mat, 900);
      im.count = 0; im.frustumCulled = false; im.castShadow = false;
      R.scene.add(im);
      return im;
    });
  }

  /** Draws the crewmen of the ships near the camera. */
  render(dt, cam) {
    const cnt = [0, 0];
    for (const sh of this.sys.list) {
      if (sh.sunk || !sh.crewmen) continue;
      const dx = cam.x - sh.pos.x, dz = cam.z - sh.pos.z, r = sh.radius + 160;
      if (dx * dx + dz * dz > r * r) continue;
      const C = sh.crewmen, im = this.crewMesh[sh.team];
      for (let i = 0; i < C.n; i++) {
        if (!C.alive[i] || cnt[sh.team] >= 900) continue;
        sh.toWorld(C.x[i], C.y[i], C.z[i], _v);
        _q.setFromAxisAngle(_y, sh.yaw + C.yaw[i]);
        _m.compose(_v, _q, _s);
        im.setMatrixAt(cnt[sh.team]++, _m);
      }
    }
    for (let t = 0; t < 2; t++) { const im = this.crewMesh[t]; im.count = cnt[t]; if (cnt[t]) im.instanceMatrix.needsUpdate = true; }
  }

  stats() {
    let live = 0, ncu = 0;
    for (const sh of this.sys.list) { if (sh.crewmen) live += sh.crewmen.live; for (const s of sh.crew) if (s.alive) ncu++; }
    return { crewmen: live, ncu, saved: this.saved.slice(), lost: this.lost.slice(), boats: this.boats.length };
  }
}

void NCU_ROLES;
