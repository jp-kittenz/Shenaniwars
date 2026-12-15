import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { sidearmIdx } from './downed.js';

/**
 * Organic Anatomy System — the base hospitals and the evacuation loop.
 *
 *  - Each side's base has a HOSPITAL (placed on open ground near the HQ flag): a two-storey block with red crosses,
 *    a helipad on the roof reached by an outside stair at the back, and a waiting area of benches at the front.
 *  - Casualties: an amputee who chose (or a bot who decided) to stop fighting, and every man left alive with an
 *    extreme loss (a leg, both arms…). He is a non-combatant from then on (pow = 3: nobody targets him, no squad
 *    counts him); he walks to the waiting area — or, far from the base, waits where he was treated for the casualty
 *    run that brings him in.
 *  - When 5 are waiting, the scripted transport helicopter (not part of the combat roster) flies in from the rear and
 *    lands on the roof. The HOSPITAL WORKERS — lightweight non-combatant NPCs (doctor, nurses, orderlies, a flight
 *    medic), not soldiers — help each casualty round the back, up the stair and into the aircraft (carrying those who
 *    cannot walk). It lifts off and flies them out; the loop repeats. The evacuated respawn, later than a man killed
 *    on the spot (EVAC_DELAY).
 *  - The fight-or-stop choice: a bot who lost part of an arm decides when a medic has dressed the stump — fighters
 *    reform one-handed (a sidearm, or a seat in a vehicle nearby), the rest come here. The player is asked (KEEP
 *    FIGHTING / STOP, condition-hud.js): STOP hands his body to an NPC that goes through the hospital, the camera
 *    pulls up over it, and he redeploys.
 */
const N_WAIT = 5, EVAC_DELAY = 30, WALK_MAX = 150;
const HW = 8, HD = 5.5, HH = 7;            // building half width / half depth / height
const W_TYPES = [
  { name: 'DOCTOR', c: 0xf2f2ee, speed: 1.3 }, { name: 'NURSE', c: 0x86bfe6, speed: 1.5 }, { name: 'NURSE', c: 0x86bfe6, speed: 1.5 },
  { name: 'ORDERLY', c: 0x5d9c78, speed: 1.6 }, { name: 'ORDERLY', c: 0x5d9c78, speed: 1.6 }, { name: 'FLIGHT MEDIC', c: 0xc8463c, speed: 1.8 },
];
const HS = { IDLE: 0, INBOUND: 1, DESCEND: 2, LANDED: 3, CLIMB: 4, OUTBOUND: 5 };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();

export class Hospital {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.sites = [];
    this.stats = { admitted: 0, walked: 0, stretchered: 0, flights: 0, evacuated: 0, reformedPistol: 0, reformedVehicle: 0, surrendered: 0, playerHandoffs: 0, playerKeep: 0 };
    const g = game, bases = g.map && g.map.bases;
    if (!bases) return;
    for (let t = 0; t < bases.length; t++) {
      const site = this._place(t);
      if (site) this.sites.push(site);
    }
    if (g.render && g.render.scene) this._build(g.render.scene);
  }

  // ------------------------------------------------------------------------------------------ site

  _place(team) {
    const g = this.game, base = g.map.bases[team], f = g.capture.flags[base.flag], T = g.map.terrain, nav = g.nav, wl = CONFIG.world.waterLevel;
    const avoid = [base.infantry, base.vehicles, base.aircraft, base.resupply].filter(Boolean).concat(base.helipads || []);
    let best = null;
    for (let r = 55; r <= 260 && !best; r += 15) for (let a = 0; a < Math.PI * 2 && !best; a += 0.3) {
      const x = f.x + Math.cos(a) * r, z = f.z + Math.sin(a) * r, h0 = T.height(x, z);
      if (h0 < wl + 0.8) continue;
      const yaw = Math.atan2(f.x - x, f.z - z);
      const c = Math.cos(yaw), s = Math.sin(yaw);
      let ok = true;
      for (let u = -HW - 3; u <= HW + 3 && ok; u += 3) for (let v = -HD - 6; v <= HD + 10 && ok; v += 3) {
        const px = x + u * c + v * s, pz = z - u * s + v * c;
        if ((nav && nav.blocked(px, pz)) || Math.abs(T.height(px, pz) - h0) > 0.9) ok = false;
      }
      for (const q of avoid) if (ok && Math.hypot(q.x - x, q.z - z) < 40) ok = false;
      if (ok) best = { x, z, y: h0, yaw };
    }
    if (!best) { const x = f.x + 40, z = f.z + 40; best = { x, z, y: T.height(x, z), yaw: Math.atan2(f.x - x, f.z - z) }; }
    const c = Math.cos(best.yaw), s = Math.sin(best.yaw);
    const L = (u, v) => ({ x: best.x + u * c + v * s, z: best.z - u * s + v * c });
    const site = {
      team, x: best.x, z: best.z, y: best.y, yaw: best.yaw, c, s, roofY: best.y + HH,
      door: L(0, HD + 0.8), seats: [], wait: [], corner: [L(-HW - 2.5, HD + 2), L(-HW - 2.5, -HD - 1)],
      stairFoot: L(0, -HD - 3.2), stairTop: L(0, -HD + 0.6), pad: L(0, 0), heliDoor: L(-1.8, -0.6),
      queue: [], heli: null, workers: [], platform: null, flightT: 0,
    };
    for (let k = 0; k < N_WAIT; k++) site.seats.push(L(-4 + k * 2, HD + 6.2));
    for (let k = 0; k < 10; k++) site.wait.push(L(-5 + (k % 5) * 2.5, HD + 9 + Math.floor(k / 5) * 1.6));
    // the roof: a deck the soldiers stand on, reached by the outside stair at the back (structures' platform: a
    // steep stair strip from the ground)
    if (g.structures && g.structures.addPlatform) site.platform = g.structures.addPlatform(best.x, best.z, best.yaw, HD, site.roofY);
    // vehicles plan around it
    if (g.nav && g.nav.setDyn) g.nav.setDyn(`hospital${team}`, best.x, best.z, best.yaw, HW + 0.5, HD + 0.5);
    // the workers start round the waiting area
    for (let k = 0; k < W_TYPES.length; k++) {
      const p = L(-5 + k * 2, HD + 3.5);
      site.workers.push({ type: k, x: p.x, z: p.z, y: T.height(p.x, p.z), yaw: best.yaw + Math.PI, homeX: p.x, homeZ: p.z, task: -1, step: 0, phase: Math.random() * 6, moving: false, carry: -1 });
    }
    site.heli = { state: HS.IDLE, x: 0, y: -999, z: 0, yaw: 0, rotor: 0, spin: 0, t: 0, aboard: [], sx: 0, sz: 0 };
    const dir = Math.hypot(f.x, f.z) || 1;
    site.heli.sx = f.x + f.x / dir * 900; site.heli.sz = f.z + f.z / dir * 900;
    return site;
  }

  // ------------------------------------------------------------------------------------------ meshes

  _build(scene) {
    const parts = [];
    const box = (site, u, y, v, sx, sy, sz, col, rot = 0) => parts.push({ site, u, y, v, sx, sy, sz, col, rot });
    for (const st of this.sites) {
      const y0 = st.y;
      box(st, 0, y0 - 1.5 + (HH + 1.5) / 2, 0, HW * 2, HH + 1.5, HD * 2, 0xe6e0d2);           // block
      box(st, 0, y0 + 0.3, 0, HW * 2 + 0.2, 0.6, HD * 2 + 0.2, 0x8a877f);                      // plinth
      box(st, 0, y0 + HH / 2, 0, HW * 2 + 0.05, 0.25, HD * 2 + 0.05, 0xc9c2b2);                // floor band
      for (const sd of [-1, 1]) {
        // parapet
        box(st, 0, y0 + HH + 0.3, sd * (HD - 0.1), HW * 2, 0.6, 0.2, 0xd8d2c4);
        box(st, sd * (HW - 0.1), y0 + HH + 0.3, 0, 0.2, 0.6, HD * 2, 0xd8d2c4);
        // windows: two rows on the long sides, one on the ends
        for (let k = -3; k <= 3; k++) for (const fl of [1.9, 5.2]) if (!(sd > 0 && fl < 3 && Math.abs(k) < 1)) box(st, k * 2.1, y0 + fl, sd * (HD + 0.03), 1.3, 1.4, 0.08, 0x3b4c5c);
        for (const fl of [1.9, 5.2]) for (const k of [-1.5, 1.5]) box(st, sd * (HW + 0.03), y0 + fl, k * 2, 0.08, 1.4, 1.3, 0x3b4c5c);
        // red crosses: on the ends, and over the door / on the back
        box(st, sd * (HW + 0.06), y0 + 4.9, 0, 0.08, 2.6, 0.8, 0xd02a22); box(st, sd * (HW + 0.06), y0 + 4.9, 0, 0.08, 0.8, 2.6, 0xd02a22);
      }
      box(st, 0, y0 + 5.0, HD + 0.07, 0.75, 2.2, 0.08, 0xd02a22); box(st, 0, y0 + 5.0, HD + 0.07, 2.2, 0.75, 0.08, 0xd02a22);
      // door, canopy, posts
      box(st, 0, y0 + 1.4, HD + 0.04, 3.0, 2.6, 0.08, 0x24323e);
      box(st, 0, y0 + 3.2, HD + 1.6, 5.5, 0.22, 3.2, 0xf0ece2);
      for (const u of [-2.5, 2.5]) box(st, u, y0 + 1.6, HD + 3.0, 0.18, 3.2, 0.18, 0x9a978f);
      // roof helipad: dark square, white ring and H
      box(st, 0, y0 + HH + 0.05, 0, 10, 0.1, 10, 0x3a3d40);
      for (let k = 0; k < 20; k++) { const a = k / 20 * Math.PI * 2; box(st, Math.cos(a) * 3.8, y0 + HH + 0.12, Math.sin(a) * 3.8, 0.25, 0.04, 1.25, 0xf2f2f2, -a); }
      box(st, -1.1, y0 + HH + 0.12, 0, 0.35, 0.04, 2.8, 0xf2f2f2); box(st, 1.1, y0 + HH + 0.12, 0, 0.35, 0.04, 2.8, 0xf2f2f2); box(st, 0, y0 + HH + 0.12, 0, 2.2, 0.04, 0.35, 0xf2f2f2);
      // the outside stair at the back (a steep flight from the ground to the roof's back edge)
      const rise = HH, run = 2.6;
      for (let k = 0; k < 14; k++) { const t = (k + 0.5) / 14; box(st, 0, y0 + rise * t - 0.1, -HD - run * (1 - t), 1.1, 0.12, run / 14 + 0.05, 0x6f6c66); }
      for (const u of [-0.6, 0.6]) box(st, u, y0 + rise / 2 + 0.5, -HD - run / 2, 0.06, rise + 1, run, 0x55524d);
      // waiting area: slab, benches, shade
      box(st, 0, y0 + 0.05, HD + 7.5, 12, 0.12, 6, 0xb3aea4);
      for (let k = 0; k < N_WAIT; k++) { box(st, -4 + k * 2, y0 + 0.45, HD + 6.6, 1.5, 0.1, 0.5, 0x7a5a3c); box(st, -4 + k * 2, y0 + 0.75, HD + 6.9, 1.5, 0.5, 0.08, 0x7a5a3c); }
      box(st, 0, y0 + 2.7, HD + 7.0, 12, 0.12, 3.4, 0xe8e2d4);
      for (const u of [-5.8, 5.8]) box(st, u, y0 + 1.35, HD + 8.5, 0.12, 2.7, 0.12, 0x9a978f);
    }
    // merge into one mesh (vertex colours)
    const pos = [], nrm = [], col = [];
    const bg = new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), bp = bg.attributes.position.array, bn = bg.attributes.normal.array;
    const nm = new THREE.Matrix3();
    for (const p of parts) {
      const st = p.site, wx = st.x + p.u * st.c + p.v * st.s, wz = st.z - p.u * st.s + p.v * st.c;
      _q.setFromEuler(_e.set(0, st.yaw + p.rot, 0));
      _m.compose(_p.set(wx, p.y, wz), _q, _s.set(p.sx, p.sy, p.sz));
      nm.getNormalMatrix(_m);
      _c.setHex(p.col);
      for (let k = 0; k < bp.length; k += 3) {
        _p.set(bp[k], bp[k + 1], bp[k + 2]).applyMatrix4(_m); pos.push(_p.x, _p.y, _p.z);
        _s.set(bn[k], bn[k + 1], bn[k + 2]).applyMatrix3(nm).normalize(); nrm.push(_s.x, _s.y, _s.z);
        col.push(_c.r, _c.g, _c.b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    scene.add(this.mesh);
    // workers: clothes (tinted per type), heads + hands (skin), legs (trousers, swinging)
    const nW = this.sites.length * W_TYPES.length;
    const body = new THREE.BoxGeometry(0.44, 0.62, 0.26).translate(0, 1.18, 0);
    const coat = new THREE.BoxGeometry(0.46, 0.38, 0.28).translate(0, 0.76, 0); // coat skirt / scrub top
    const armL = new THREE.BoxGeometry(0.12, 0.58, 0.12).translate(-0.29, 1.15, 0), armR = armL.clone().translate(0.58, 0, 0);
    const clothes = mergeGeos([body, coat, armL, armR]);
    this.wBody = new THREE.InstancedMesh(clothes, new THREE.MeshLambertMaterial({ color: 0xffffff }), nW);
    const head = mergeGeos([new THREE.BoxGeometry(0.22, 0.26, 0.24).translate(0, 1.64, 0), new THREE.BoxGeometry(0.1, 0.1, 0.1).translate(-0.29, 0.82, 0), new THREE.BoxGeometry(0.1, 0.1, 0.1).translate(0.29, 0.82, 0)]);
    this.wHead = new THREE.InstancedMesh(head, new THREE.MeshLambertMaterial({ color: 0xc89a78 }), nW);
    this.wLeg = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.78, 0.16).translate(0, -0.39, 0), new THREE.MeshLambertMaterial({ color: 0x2c3138 }), nW * 2);
    for (const M of [this.wBody, this.wHead, this.wLeg]) { M.frustumCulled = false; M.instanceMatrix.setUsage(THREE.DynamicDrawUsage); M.castShadow = true; scene.add(M); }
    let i = 0;
    for (const st of this.sites) for (const w of st.workers) { this.wBody.setColorAt(i++, _c.setHex(W_TYPES[w.type].c)); }
    if (this.wBody.instanceColor) this.wBody.instanceColor.needsUpdate = true;
    // the transport helicopter (white with red crosses), one per site
    this.helis = [];
    for (let k = 0; k < this.sites.length; k++) {
      const grp = new THREE.Group();
      const white = new THREE.MeshLambertMaterial({ color: 0xeeeeea }), red = new THREE.MeshLambertMaterial({ color: 0xc8302a }), dark = new THREE.MeshLambertMaterial({ color: 0x2a2e33 }), glass = new THREE.MeshLambertMaterial({ color: 0x2f4656 });
      const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; grp.add(m); return m; };
      add(new THREE.BoxGeometry(2.3, 2.2, 6.4), white, 0, 1.7, 0.2);
      add(new THREE.BoxGeometry(2.1, 1.6, 1.6), glass, 0, 1.9, 3.9);
      add(new THREE.BoxGeometry(0.7, 0.8, 6.5), white, 0, 2.3, -6.2);
      add(new THREE.BoxGeometry(0.15, 1.8, 1.2), red, 0, 3.2, -9.2);
      for (const sd of [-1, 1]) {
        add(new THREE.BoxGeometry(0.08, 0.08, 5), dark, sd * 1.1, 0.15, 0.3);
        add(new THREE.BoxGeometry(0.06, 0.8, 0.26), red, sd * 1.17, 1.9, -0.8); add(new THREE.BoxGeometry(0.06, 0.26, 0.8), red, sd * 1.17, 1.9, -0.8);
      }
      add(new THREE.BoxGeometry(0.3, 0.5, 0.3), dark, 0, 3.0, 0.4);
      const rotor = new THREE.Group(); rotor.position.set(0, 3.3, 0.4); grp.add(rotor);
      for (let b = 0; b < 4; b++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 6.2), dark); m.position.z = 3.1; const arm = new THREE.Group(); arm.rotation.y = b * Math.PI / 2; arm.add(m); rotor.add(arm); }
      const tail = new THREE.Group(); tail.position.set(0.25, 3.0, -9.2); grp.add(tail);
      for (let b = 0; b < 2; b++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.6, 0.18), dark); m.rotation.x = b * Math.PI / 2; tail.add(m); }
      grp.visible = false;
      scene.add(grp);
      this.helis.push({ grp, rotor, tail });
    }
  }

  reset() {
    for (const st of this.sites) {
      st.queue.length = 0; st.heli.state = HS.IDLE; st.heli.aboard.length = 0;
      for (const w of st.workers) { w.task = -1; w.carry = -1; w.x = w.homeX; w.z = w.homeZ; }
    }
  }

  siteOf(team) { for (const s of this.sites) if (s.team === team) return s; return null; }

  // ------------------------------------------------------------------------------------------ casualties

  /**
   * After a medic's treatment (medical.healCap): an amputee decides (the player is asked); anyone with an extreme
   * loss is out of the fight and goes into the hospital process.
   */
  afterTreat(s) {
    const g = this.game, A = g.anatomy;
    if (!A || !s.alive || s.pow) return;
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
    if (FO && FO.note) FO.note(`${s.callsign || 'casualty'} ${s.id} out of the fight (${A ? A.lossClass(s.id) : ''} loss): to the hospital`);
  }

  /** STOP FIGHTING (the player): his body becomes an NPC in the hospital process; the camera rises over it; redeploy. */
  playerQuit(p) {
    const g = this.game, A = g.anatomy;
    this.stats.playerHandoffs++;
    // a bot of his side waiting to redeploy takes over the body
    let npc = null;
    for (const s of g.soldiers) if (!s.alive && !s.isPlayer && s.team === p.team && s.ai && !s.staged && s.respawnTimer > 1 && s.respawnTimer < 1e6) { npc = s; break; }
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
      // casualties: walking in, waiting, the casualty run for those who cannot walk / are far away
      let waiting = 0;
      for (let k = st.queue.length - 1; k >= 0; k--) {
        const s = S[st.queue[k]];
        if (!s || !s.alive || s.pow !== 3 || !s.hosp) { st.queue.splice(k, 1); continue; }
        const h = s.hosp;
        if (h.slot < 0) h.slot = this._freeSlot(st, s);
        const sp = h.slot < N_WAIT ? st.seats[h.slot] : st.wait[Math.min(st.wait.length - 1, h.slot - N_WAIT)];
        if (h.state === 0) {
          // waiting where he was treated (crouched, out of it) for the run that brings him in
          if (s.ai) s.ai.hasGoal = false;
          s.moveX = s.moveZ = 0;
          if (!s.downed) s.stance = 1;
          if (time >= h.t) {
            const y = g.map.terrain.height(sp.x, sp.z);
            s.pos.set(sp.x, y, sp.z); s.yaw = st.yaw; h.state = 2;
          }
        } else if (h.state === 1) {
          if (s.ai) { s.ai.hasGoal = true; s.ai.goalX = sp.x; s.ai.goalZ = sp.z; }
          if (Math.hypot(sp.x - s.pos.x, sp.z - s.pos.z) < 1.4) { h.state = 2; if (s.ai) s.ai.hasGoal = false; }
          else if (time > h.t + 90) { const y = g.map.terrain.height(sp.x, sp.z); s.pos.set(sp.x, y, sp.z); h.state = 2; }
        } else if (h.state === 2) {
          // waiting on his bench (sitting) or standing in line
          if (s.ai) s.ai.hasGoal = false;
          s.moveX = s.moveZ = 0;
          if (!s.downed) { s.stance = h.slot < N_WAIT ? 1 : 0; s.yaw = st.yaw; }
          waiting++;
        }
      }
      st.waiting = waiting;
      this._heli(st, dt, time);
      this._workers(st, dt, time);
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

  /** The scripted evacuation flight: in from the rear, down onto the roof, the casualties brought aboard, away. */
  _heli(st, dt, time) {
    const H = st.heli, padY = st.roofY + 0.1;
    if (H.state === HS.IDLE) {
      H.spin = Math.max(0, H.spin - dt * 0.3);
      if (st.waiting >= N_WAIT && time > st.flightT) {
        H.state = HS.INBOUND; H.x = H.sx; H.z = H.sz; H.y = padY + 120; H.t = time; H.aboard.length = 0; H.spin = 1;
        this.stats.flights++;
        if (this.game.fieldOps && this.game.fieldOps.note) this.game.fieldOps.note(`${CONFIG.teams[st.team].name} hospital: evacuation flight inbound for ${st.waiting} casualties`);
      }
      return;
    }
    const tx = st.pad.x, tz = st.pad.z;
    if (H.state === HS.INBOUND) {
      const dx = tx - H.x, dz = tz - H.z, d = Math.hypot(dx, dz);
      const v = Math.min(55, 6 + d * 0.25);
      H.yaw = Math.atan2(dx, dz);
      if (d > 1) { H.x += dx / d * Math.min(d, v * dt); H.z += dz / d * Math.min(d, v * dt); }
      H.y += (padY + 25 + Math.min(95, d * 0.15) - H.y) * Math.min(1, dt * 0.8);
      if (d < 1.5) { H.state = HS.DESCEND; }
    } else if (H.state === HS.DESCEND) {
      H.yaw += Math.sin(st.yaw + Math.PI / 2 - H.yaw) * dt * 0.8;
      H.y = Math.max(padY, H.y - dt * Math.max(1.2, (H.y - padY) * 0.35));
      if (H.y <= padY + 0.01) { H.state = HS.LANDED; H.t = time; }
    } else if (H.state === HS.LANDED) {
      // full (or the last of those waiting brought aboard) — or nobody comes for two minutes
      const left = this._toBoard(st);
      if ((H.aboard.length >= N_WAIT || left === 0) && time - H.t > 6) { H.state = HS.CLIMB; H.t = time; this._release(st); }
      else if (time - H.t > 150) { H.state = HS.CLIMB; H.t = time; this._release(st); }
    } else if (H.state === HS.CLIMB) {
      H.y += dt * Math.min(8, 1 + (time - H.t) * 2);
      if (H.y > padY + 35) { H.state = HS.OUTBOUND; H.t = time; }
    } else if (H.state === HS.OUTBOUND) {
      const dx = H.sx - H.x, dz = H.sz - H.z, d = Math.hypot(dx, dz);
      H.yaw = Math.atan2(dx, dz);
      H.x += dx / (d || 1) * Math.min(d, 55 * dt); H.z += dz / (d || 1) * Math.min(d, 55 * dt); H.y += dt * 6;
      if (d < 5) { H.state = HS.IDLE; H.y = -999; st.flightT = time + 20; }
    }
    // rotor wash: dust on the roof and round the building while it is low
    if (H.state === HS.DESCEND || H.state === HS.LANDED || H.state === HS.CLIMB) {
      const P = this.game.particles;
      if (P && Math.random() < dt * 8) { const a = Math.random() * 6.28; P.dust(H.x + Math.cos(a) * 6, padY + 0.3, H.z + Math.sin(a) * 6, 1.2); }
    }
  }

  /** Waiting casualties not yet aboard. */
  _toBoard(st) {
    let n = 0;
    for (const id of st.queue) { const s = this.game.soldiers[id]; if (s && s.alive && s.hosp && s.hosp.state >= 2 && s.hosp.state < 4) n++; }
    return n;
  }

  /** The workers go back to the waiting area; anyone still being walked up waits for the next flight. */
  _release(st) {
    for (const w of st.workers) {
      if (w.task >= 0) { const s = this.game.soldiers[w.task]; if (s && s.alive && s.hosp && s.hosp.state === 3) { s.hosp.state = 2; s.hosp.slot = -1; } }
      w.task = -1; w.carry = -1;
    }
  }

  /** Boards casualty s: he is flown out (gone; he respawns later than a man killed in the field). */
  _board(st, s) {
    const g = this.game;
    st.heli.aboard.push(s.id);
    s.hosp.state = 4;
    if (s.downed && g.fieldOps) g.fieldOps.rise(s);
    s.alive = false; s.downed = false; s.pow = 0; s.hosp = null;
    s.respawnTimer = CONFIG.match.respawnTime + EVAC_DELAY;
    this.stats.evacuated++;
  }

  _workers(st, dt, time) {
    const g = this.game, S = g.soldiers, H = st.heli, T = g.map.terrain, boarding = H.state === HS.LANDED;
    for (const w of st.workers) {
      let tx = w.homeX, tz = w.homeZ, speed = W_TYPES[w.type].speed, ty = NaN;
      if (boarding && w.task < 0) {
        // the next casualty waiting (nobody else on him), benches first
        let best = -1, bs = 1e9;
        for (const id of st.queue) {
          const s = S[id];
          if (!s || !s.alive || !s.hosp || s.hosp.state !== 2) continue;
          if (st.workers.some((o) => o.task === id)) continue;
          if (H.aboard.length + this._enRoute(st) >= N_WAIT) break;
          const sc = s.hosp.slot;
          if (sc < bs) { bs = sc; best = id; }
        }
        if (best >= 0) { w.task = best; w.step = 0; S[best].hosp.state = 3; }
      }
      if (w.task >= 0) {
        const s = S[w.task];
        if (!s || !s.alive || !s.hosp) { w.task = -1; w.carry = -1; continue; }
        speed *= 1.4;
        // route: to him, then round the side, to the stair, up, to the aircraft's door
        const route = this._route(st);
        if (w.step === 0) { tx = s.pos.x; tz = s.pos.z; if (Math.hypot(tx - w.x, tz - w.z) < 1.2) { w.step = 1; if (s.downed || !s.hosp.walk) w.carry = s.id; } }
        else {
          const wp = route[Math.min(w.step - 1, route.length - 1)];
          tx = wp.x; tz = wp.z;
          if (w.step >= 4) ty = st.roofY;
          if (Math.hypot(tx - w.x, tz - w.z) < 1.0) {
            if (w.step - 1 >= route.length - 1) { this._board(st, s); w.task = -1; w.carry = -1; w.step = 0; }
            else w.step++;
          }
          // the casualty: carried on the orderly's shoulders, or walking at his side
          if (w.carry >= 0) {
            s.pos.set(w.x, w.y, w.z); s.yaw = w.yaw; s.downMode = 4; s.moveX = s.moveZ = 0;
            if (!s.downed) { s.downed = true; }
          } else if (s.ai) {
            s.ai.hasGoal = true; s.ai.goalX = w.x + Math.sin(w.yaw) * 0.8; s.ai.goalZ = w.z + Math.cos(w.yaw) * 0.8;
            // keep up: never more than a few metres behind (the stair climb included)
            const lag = Math.hypot(w.x - s.pos.x, w.z - s.pos.z);
            if (lag > 3.5) { s.pos.x += (w.x - s.pos.x) * 0.5; s.pos.z += (w.z - s.pos.z) * 0.5; }
            if (w.step >= 4) s.pos.y = Math.max(s.pos.y, w.y);
          }
        }
      } else if (!boarding) {
        // between flights: tending the waiting (each in turn), or back at the door
        const k = (w.type + Math.floor(time / 9)) % (st.queue.length + 2);
        if (k < st.queue.length) { const s = S[st.queue[k]]; if (s && s.hosp && s.hosp.state === 2) { tx = s.pos.x + 0.9; tz = s.pos.z + 0.6; speed *= 0.7; } }
      }
      const dx = tx - w.x, dz = tz - w.z, d = Math.hypot(dx, dz);
      w.moving = d > 0.4;
      if (w.moving) {
        const st2 = Math.min(d, speed * dt);
        w.x += dx / d * st2; w.z += dz / d * st2;
        let a = Math.atan2(dx, dz) - w.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)); w.yaw += a * Math.min(1, dt * 8);
        w.phase += dt * speed * 4.2;
      }
      // height: the ground, the stair, the roof
      const lx = (w.x - st.x) * st.c - (w.z - st.z) * st.s, lz = (w.x - st.x) * st.s + (w.z - st.z) * st.c;
      let y = T.height(w.x, w.z);
      if (Math.abs(lx) <= HW && Math.abs(lz) <= HD) y = st.roofY;
      else if (Math.abs(lx) < 1 && lz < -HD && lz > -HD - 2.6) y = st.y + (st.roofY - st.y) * (1 - (-HD - lz) / 2.6);
      if (!Number.isNaN(ty) && Math.abs(lx) <= HW && Math.abs(lz) <= HD) y = ty;
      w.y = y;
    }
  }

  _enRoute(st) { let n = 0; for (const w of st.workers) if (w.task >= 0) n++; return n; }

  /** Waypoints from the waiting area to the aircraft door: round the side, the foot of the stair, the top, the door. */
  _route(st) {
    return [st.corner[0], st.corner[1], st.stairFoot, st.stairTop, st.heliDoor];
  }

  /** Nobody walks through the walls (the roof and the stair are the platform's). */
  _pushOut(st) {
    const g = this.game, grid = g.ai && g.ai.grid;
    if (!grid) return;
    const ids = this._ids || (this._ids = new Int32Array(64));
    const n = grid.queryRadius(st.x, st.z, HW + 3, ids, 0, g.soldiers.length);
    for (let k = 0; k < n; k++) this._push(st, g.soldiers[ids[k]]);
    if (g.player && g.player.alive) this._push(st, g.player);
  }

  _push(st, s) {
    if (!s || !s.alive || s.vehicle || s.pos.y > st.roofY - 1.2) return;
    const dx = s.pos.x - st.x, dz = s.pos.z - st.z, lx = dx * st.c - dz * st.s, lz = dx * st.s + dz * st.c, m = 0.35;
    if (Math.abs(lx) > HW + m || Math.abs(lz) > HD + m) return;
    // on the stair strip at the back: let him climb
    if (Math.abs(lx) < 0.7 && lz < -HD + 0.6) return;
    const ox = HW + m - Math.abs(lx), oz = HD + m - Math.abs(lz);
    let nx = lx, nz = lz;
    if (ox < oz) nx = Math.sign(lx || 1) * (HW + m); else nz = Math.sign(lz || 1) * (HD + m);
    s.pos.x = st.x + nx * st.c + nz * st.s; s.pos.z = st.z - nx * st.s + nz * st.c;
  }

  _draw(dt) {
    if (!this.wBody) return;
    let i = 0;
    for (let k = 0; k < this.sites.length; k++) {
      const st = this.sites[k];
      for (const w of st.workers) {
        const bob = w.moving ? Math.abs(Math.sin(w.phase)) * 0.04 : 0, sw = w.moving ? Math.sin(w.phase) * 0.55 : 0;
        const carry = w.carry >= 0 ? 0.25 : 0;
        _q.setFromEuler(_e.set(carry, w.yaw, 0));
        _m.compose(_p.set(w.x, w.y + bob, w.z), _q, _s.set(1, 1, 1));
        this.wBody.setMatrixAt(i, _m); this.wHead.setMatrixAt(i, _m);
        for (let l = 0; l < 2; l++) {
          const sd = l ? 1 : -1, c = Math.cos(w.yaw), s = Math.sin(w.yaw);
          _q.setFromEuler(_e.set(sw * sd, w.yaw, 0));
          _m.compose(_p.set(w.x + sd * 0.11 * c, w.y + 0.8 + bob, w.z - sd * 0.11 * s), _q, _s.set(1, 1, 1));
          this.wLeg.setMatrixAt(i * 2 + l, _m);
        }
        i++;
      }
      // the helicopter
      const H = st.heli, M = this.helis[k];
      M.grp.visible = H.state !== HS.IDLE;
      if (M.grp.visible) {
        M.grp.position.set(H.x, H.y, H.z);
        const tilt = H.state === HS.INBOUND || H.state === HS.OUTBOUND ? 0.12 : 0;
        M.grp.rotation.set(tilt, H.yaw, 0, 'YXZ');
        M.rotor.rotation.y += dt * 28 * Math.max(0.3, H.spin); M.tail.rotation.x += dt * 60;
      }
    }
    for (const M of [this.wBody, this.wHead, this.wLeg]) M.instanceMatrix.needsUpdate = true;
  }
}

/** Merges box geometries (non-indexed, positions + normals). */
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
