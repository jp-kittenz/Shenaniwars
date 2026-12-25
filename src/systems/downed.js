/**
 * The downed state (the Organic Anatomy System, anatomy.ts): not prone — a casualty on the ground with its own way
 * of moving, chosen by what still works:
 *  - CRAWL (face down, pulling with the arms) when the arms work; SCOOT (sitting, pushing backwards with the heels)
 *    when the arms are hurt but a leg pushes; ROLL (sideways) with a broken spine or nothing else; still otherwise.
 *  - He fires back with what his body allows (a pistol one-handed, a long gun with both arms, nothing without).
 *  - PARACORD: a squadmate in cover throws a line to a casualty in an exposed lane; one who can still grip grabs it
 *    (the player: GRAB) and is hauled in.
 *  - Helpers position him (recovery position when unconscious, sat up against cover when treated) and drag him by
 *    the vest handle, by the wrists (a short pull), by the ankles (his arms are hurt) or in a fireman's carry (a long
 *    way, nobody shooting) — field-ops chooses the drag, this sets the pose (soldier.downMode, soldier-rig.js).
 *  - PLAY DEAD: he lies still; enemies leave a "body" alone unless they walk right up to it (perception-utility).
 *    Bots feign when an enemy closes, and AMBUSH one who walks past and turns his back.
 *  - BODY CHECKS: an enemy who comes on a downed man who is not feigning checks him — finishes him, or (special
 *    forces, a worthwhile prisoner) treats him to take him alive (enemy healing).
 *  - The player: crawl with the stick, PLAY DEAD, GRAB, GIVE UP (respawn); his bag for self-aid if his hands work.
 * No per-frame allocation.
 */
import * as THREE from 'three';
import { WEAPON_MODELS } from '../entities/models/weapon-models.js';
import { Role } from '../ai/roles.ts';

export const DM = { BACK: 0, CRAWL: 1, SCOOT: 2, ROLL: 3, CARRIED: 4, ANKLE: 5, SITTING: 6, HAND: 7, RECOVERY: 8 };
const ROPES = 8;
const _o = new THREE.Vector3(), _d = new THREE.Vector3();

/** The soldier's sidearm (weapon index), -1 none. */
export function sidearmIdx(s) {
  for (let i = 0; i < s.weapons.length; i++) if (s.weapons[i].def.lslot === 'secondary') return i;
  return -1;
}

/** Whether the weapon in hand can be worked with the arms he has. */
export function canWork(s, w) {
  if (s.noArms || s.swimming) return false;
  if (!s.oneArm) return true;
  const m = WEAPON_MODELS[w.id];
  return w.def.lslot === 'secondary' || (m && m.kind !== 'launcher' && w.def.type === 'tool');
}

export class Downed {
  constructor(game) {
    this.game = game;
    this.ropes = Array.from({ length: ROPES }, () => ({ on: false, from: -1, to: -1, t: 0, held: false }));
    const pos = new Float32Array(ROPES * 6);
    const geo = new THREE.BufferGeometry();
    this._ropePos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this._ropePos);
    geo.setDrawRange(0, 0);
    this.ropeMesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x8a7a4a }));
    this.ropeMesh.frustumCulled = false;
    if (game.render && game.render.scene) game.render.scene.add(this.ropeMesh);
    this._acc = 0; this._bot = 0; this._kn = [0, 0]; this.playerDrag = null; this._vT = 0;
    this.stats = { crawls: 0, scoots: 0, rolls: 0, ropes: 0, ropePulls: 0, feigns: 0, ambushes: 0, bodyChecks: 0, finished: 0, enemyHealed: 0, firedBack: 0, carries: 0, ankleDrags: 0, handDrags: 0, giveUps: 0 };
    /** Player prompts (HUD): what the player can do now. */
    this.prompt = { rope: false, giveUp: false, corpse: false };
  }

  reset() { for (const r of this.ropes) r.on = false; this.playerDrag = null; }

  /** The way a downed soldier moves, from his body. */
  modeFor(s) {
    const A = this.game.anatomy, i = s.id;
    if (!A) return DM.CRAWL;
    const unconscious = A.bloodVolume[i] < 30 || A.airwayPatency[i] < 0.15;
    if (unconscious) return DM.BACK;
    const bo = A.bones[i] & ~A.splinted[i];
    if (bo & 4 /* spine */) return DM.ROLL;
    if (!s.noArms && !(s.oneArm && (bo & (8 | 16)))) return DM.CRAWL;
    if (!(A.lostMask[i] & ((1 << 9) | (1 << 11))) && !((bo & 512) && (bo & 1024))) return DM.SCOOT;
    return DM.ROLL;
  }

  conscious(s) { const A = this.game.anatomy; return !A || (A.bloodVolume[s.id] >= 30 && A.airwayPatency[s.id] >= 0.15); }

  update(dt) {
    const g = this.game, time = g.time, S = g.soldiers, FO = g.fieldOps;
    // ---- drag poses: by the vest, the wrists, the ankles, or carried
    if (FO) for (const v of S) {
      if (!v.alive || !v.downed || v.pow === 3) continue;
      const by = FO.dragBy[v.id];
      if (by < 0) { if (v.downMode >= DM.CARRIED && v.downMode <= DM.HAND) v.downMode = DM.BACK; continue; }
      const r = S[by];
      if (v.dragStyle === undefined || v._dragFor !== by) {
        v._dragFor = by;
        const A = g.anatomy, armsHurt = v.oneArm || v.noArms || (A && (A.wounds[v.id] & 12));
        const calm = FO.st.suppression[by] < 0.15 && !(A && (A.bones[v.id] & 4));
        const far = v.dragCover ? Math.hypot(v.dragCover.x - v.pos.x, v.dragCover.z - v.pos.z) : 0;
        v.dragStyle = calm && far > 18 ? DM.CARRIED : armsHurt ? DM.ANKLE : far < 6 ? DM.HAND : DM.BACK;
        if (v.dragStyle === DM.CARRIED) this.stats.carries++; else if (v.dragStyle === DM.ANKLE) this.stats.ankleDrags++; else if (v.dragStyle === DM.HAND) this.stats.handDrags++;
      }
      v.downMode = v.dragStyle;
      if (v.dragStyle === DM.CARRIED && Math.hypot(v.pos.x - r.pos.x, v.pos.z - r.pos.z) < 1.7) { v.pos.x = r.pos.x; v.pos.z = r.pos.z; v.pos.y = r.pos.y; v.yaw = r.yaw; }
      else if (v.dragStyle === DM.ANKLE) v.yaw = Math.atan2(v.pos.x - r.pos.x, v.pos.z - r.pos.z); // feet first toward him
      else v.yaw = Math.atan2(r.pos.x - v.pos.x, r.pos.z - v.pos.z);
    }
    this._ropesTick(dt, time);
    this._corpses(dt, time);
    // ---- bots (a slice every frame: each downed bot about every 0.5 s)
    this._acc += dt;
    if (this._acc >= 0.1) {
      const step = this._acc; this._acc = 0;
      const n = S.length, per = Math.max(1, Math.ceil(n * step / 0.5));
      for (let c = 0; c < per; c++) {
        const s = S[this._bot = (this._bot + 1) % n];
        if (!s || !s.alive || s.isPlayer || s.vehicle) continue;
        if (s.pow === 3) continue;
        if (s.oneArm && !s.downed && !canWork(s, s.weapon)) { const k = sidearmIdx(s); if (k >= 0) s.weaponIdx = k; }
        if (s.downed) this._botDowned(s, time);
        else if (s.ai && !s.pow && FO) this._bodyCheck(s, time);
      }
    }
  }

  // ------------------------------------------------------------------------------------------ bots

  _botDowned(s, time) {
    const g = this.game, FO = g.fieldOps, A = g.anatomy;
    if (FO && FO.dragBy[s.id] >= 0) return;
    if (!this.conscious(s)) { s.downMode = s.treatedT > 0 ? DM.RECOVERY : DM.BACK; s.moveX = s.moveZ = 0; s.feignUntil = 0; return; }
    const e = this._nearestEnemy(s, 70);
    const ed = e ? Math.hypot(e.pos.x - s.pos.x, e.pos.z - s.pos.z) : 1e9;
    // play dead when an enemy closes
    if (e && ed < 35 && !(s.feignUntil > time)) { s.feign = true; this.stats.feigns++; }
    if (s.feign) {
      s.feignUntil = time + 1.2; s.moveX = s.moveZ = 0; s.downMode = DM.BACK;
      // ambush: one who walks past and turns his back
      if (e && ed < 9 && canWork(s, s.weapon)) {
        const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw), tx = s.pos.x - e.pos.x, tz = s.pos.z - e.pos.z;
        if ((fx * tx + fz * tz) / (ed || 1) < -0.2) { s.feign = false; s.feignUntil = 0; this.stats.ambushes++; s._ambush = e; }
      }
      if (!e || ed > 60) s.feign = false;
      if (!s._ambush) return;
    }
    // fire back (or spring the ambush) with what the body can work
    const tgt = s._ambush && s._ambush.alive ? s._ambush : e;
    if (tgt && ed < 60) {
      const si = sidearmIdx(s);
      if (s.oneArm && si >= 0 && s.weaponIdx !== si) s.weaponIdx = si;
      const w = s.weapon;
      if (canWork(s, w) && w.canFire() && time > (s._dfT || 0)) {
        s.eye(_o);
        _d.set(tgt.pos.x - _o.x, tgt.pos.y + 1.1 - _o.y, tgt.pos.z - _o.z).normalize();
        if (g.combat.fire(s, w, _o, _d, s._ambush ? 1.2 : 2.6)) { this.stats.firedBack++; s.downFireT = time; s.yaw = Math.atan2(_d.x, _d.z); }
        s._dfT = time + (w.def.auto ? 0.15 : 0.6);
        if (s._ambush && Math.random() < 0.1) s._ambush = null;
        return;
      }
      if (w.ammo <= 0 && w.reserve > 0 && !w.reloading && !s.noArms) w.startReload();
    }
    s._ambush = null;
    // crawl toward cover (field-ops' cover point near his squad), else still
    const mode = this.modeFor(s);
    s.downMode = mode;
    const q = s.squad, cp = q && FO ? FO._coverPoint(s.pos.x, s.pos.z, q) : null;
    if (cp && Math.hypot(cp.x - s.pos.x, cp.z - s.pos.z) > 1.5 && mode !== DM.BACK) {
      const sp = mode === DM.CRAWL ? 0.55 : mode === DM.SCOOT ? 0.4 : 0.25;
      const dx = cp.x - s.pos.x, dz = cp.z - s.pos.z, l = Math.hypot(dx, dz) || 1;
      s.moveX = dx / l * sp; s.moveZ = dz / l * sp;
      // scooting goes backwards (he faces away), rolling goes sideways
      s.yaw = Math.atan2(dx, dz) + (mode === DM.SCOOT ? Math.PI : mode === DM.ROLL ? Math.PI / 2 : 0);
      if (mode === DM.CRAWL) this.stats.crawls++; else if (mode === DM.SCOOT) this.stats.scoots++; else this.stats.rolls++;
    } else { s.moveX = s.moveZ = 0; if (s.treatedT > 0 && mode !== DM.BACK) s.downMode = DM.SITTING; }
    // a squadmate in cover throws him a line
    if (A && !s.noArms) this._offerRope(s, time);
  }

  /** An enemy bot comes on a downed man (not feigning): checks him — finishes him, or takes him alive. */
  _bodyCheck(s, time) {
    const g = this.game, FO = g.fieldOps, S = g.soldiers;
    if (!s.ai || s.downed || time < (s._bcT || 0)) return;
    s._bcT = time + 1.5;
    let best = null, bd = 14 * 14;
    for (let i = 0; i < S.length; i++) {
      const v = S[i];
      if (!v.alive || !v.downed || v.team === s.team || v.feignUntil > time || v.vehicle) continue;
      const d2 = (v.pos.x - s.pos.x) ** 2 + (v.pos.z - s.pos.z) ** 2;
      if (d2 < bd && g.physics.losClear(s.pos.x, s.pos.y + 1.5, s.pos.z, v.pos.x, v.pos.y + 0.3, v.pos.z)) { bd = d2; best = v; }
    }
    if (!best) return;
    this.stats.bodyChecks++;
    // enemy healing: special forces take a worthwhile prisoner alive (an officer, a pilot, a specialist)
    const hvt = best.role === Role.OPERATOR || best.role === Role.SF || best.role === Role.SNIPER || (best.squad && best.squad.leader === best.id);
    if ((s.role === Role.OPERATOR || s.role === Role.SF) && hvt && FO && !best.isPlayer) {
      if (g.anatomy) g.anatomy.treat(best, false, 3);
      best.treatedT = time; FO.rise(best); FO.surrender(best, time, 'treated and captured by special forces');
      this.stats.enemyHealed++;
      return;
    }
    // otherwise he makes sure (a shot into the body)
    if (Math.random() < 0.6 && s.weapon && s.weapon.canFire()) {
      s.eye(_o);
      _d.set(best.pos.x - _o.x, best.pos.y + 0.25 - _o.y, best.pos.z - _o.z).normalize();
      if (g.combat.fire(s, s.weapon, _o, _d, 0.6)) { this.stats.finished++; s.yaw = Math.atan2(_d.x, _d.z); }
    }
  }

  _nearestEnemy(s, r) {
    const g = this.game, time = g.time;
    let best = null, bd = r * r;
    for (let i = 0, S = g.soldiers; i < S.length; i++) {
      const e = S[i];
      if (!e.alive || e.team === s.team || e.downed || e.pow || (e.feignUntil > time)) continue;
      const d2 = (e.pos.x - s.pos.x) ** 2 + (e.pos.z - s.pos.z) ** 2;
      if (d2 < bd) { bd = d2; best = e; }
    }
    if (best && !g.physics.losClear(s.pos.x, s.pos.y + 0.4, s.pos.z, best.pos.x, best.pos.y + 1.5, best.pos.z)) return null;
    return best;
  }

  // ------------------------------------------------------------------------------------------ corpses

  /**
   * Corpses are permanent: the player drags one (DRAG near a body: it follows a step behind him, he slows to a
   * walk); bots clear bodies out from in front of a stalled vehicle of theirs (one drags it 3 m aside).
   */
  _corpses(dt, time) {
    const g = this.game, R = g.soldierRenderer, p = g.player;
    if (!R || !R.keptNear) return;
    // the player's drag
    const pd = this.playerDrag;
    if (p && pd) {
      const k = R.keptAt(pd[0], pd[1]);
      if (!p.alive || p.downed || p.vehicle || !k || !k.on) this.playerDrag = null;
      else {
        const bx = p.pos.x - Math.sin(p.yaw) * 1.3, bz = p.pos.z - Math.cos(p.yaw) * 1.3, dx = bx - k.x, dz = bz - k.z;
        if (dx * dx + dz * dz > 0.01) R.moveKept(pd[0], pd[1], dx * Math.min(1, dt * 6), dz * Math.min(1, dt * 6));
        p.dragLoad = 1;
      }
    }
    if (p) { if (!this.playerDrag) p.dragLoad = 0; this.prompt.corpse = !this.playerDrag && p.alive && !p.downed && !p.vehicle && R.keptNear(p.pos.x, p.pos.z, 2, this._kn); }
    // bots: bodies in front of a stalled vehicle
    if ((this._vT = (this._vT || 0) - dt) > 0) return;
    this._vT = 1;
    for (const v of g.vehicles.list) {
      if (!v.alive || !v.driver || v.driver.isPlayer || v.isAircraft || Math.abs(v.speed || 0) > 1.2) continue;
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), hx = v.pos.x + fx * 5, hz = v.pos.z + fz * 5;
      if (!R.keptNear(hx, hz, 3.5, this._kn)) continue;
      const k = R.keptAt(this._kn[0], this._kn[1]);
      // a man of the crew's side on foot nearby goes and drags it clear
      let who = null, bd = 25 * 25;
      for (const s of g.soldiers) {
        if (!s.alive || s.vehicle || s.downed || s.pow || s.isPlayer || s.team !== v.team) continue;
        const d2 = (s.pos.x - k.x) ** 2 + (s.pos.z - k.z) ** 2;
        if (d2 < bd) { bd = d2; who = s; }
      }
      if (!who) continue;
      // aside, perpendicular to the hull's way
      const side = ((k.x - v.pos.x) * fz - (k.z - v.pos.z) * fx) >= 0 ? 1 : -1;
      R.moveKept(this._kn[0], this._kn[1], fz * side * 3, -fx * side * 3);
      who.yaw = Math.atan2(k.x - who.pos.x, k.z - who.pos.z);
      this.stats.corpsesCleared = (this.stats.corpsesCleared || 0) + 1;
    }
  }

  /** The player's DRAG: take the nearest body (or let go). */
  toggleDrag() {
    const g = this.game, p = g.player, R = g.soldierRenderer;
    if (this.playerDrag) { this.playerDrag = null; return 'LET GO'; }
    if (!p || !R || !R.keptNear(p.pos.x, p.pos.z, 2.2, this._kn)) return '';
    this.playerDrag = [this._kn[0], this._kn[1]];
    return 'DRAGGING THE BODY';
  }

  // ------------------------------------------------------------------------------------------ paracord

  /** A squadmate within a throw, not under fire himself, throws a line to downed s. */
  _offerRope(s, time) {
    const g = this.game, FO = g.fieldOps;
    if (s._ropeT > time) return;
    s._ropeT = time + 4;
    for (const r of this.ropes) if (r.on && r.to === s.id) return;
    const q = s.squad;
    if (!q || !FO) return;
    for (let k = 0; k < q.count; k++) {
      const m = g.soldiers[q.members[k]];
      if (!m || m === s || !m.alive || m.downed || m.vehicle || m.isPlayer || FO.dragOf[m.id] >= 0) continue;
      const d = Math.hypot(m.pos.x - s.pos.x, m.pos.z - s.pos.z);
      if (d < 5 || d > 22 || FO.st.suppression[m.id] > 0.6) continue;
      const slot = this.ropes.find((x) => !x.on);
      if (!slot) return;
      slot.on = true; slot.from = m.id; slot.to = s.id; slot.t = time; slot.held = false;
      this.stats.ropes++;
      return;
    }
  }

  /** A line thrown to the player by a squadmate (the player's GRAB). */
  ropeFor(s) { for (const r of this.ropes) if (r.on && r.to === s.id) return r; return null; }

  grab(s) {
    const r = this.ropeFor(s);
    if (!r || s.noArms) return false;
    r.held = true;
    return true;
  }

  _ropesTick(dt, time) {
    const g = this.game, S = g.soldiers, P = this._ropePos.array;
    let n = 0;
    for (const r of this.ropes) {
      if (!r.on) continue;
      const a = S[r.from], b = S[r.to];
      if (!a || !b || !a.alive || !b.alive || !b.downed || a.downed || time - r.t > 40) { r.on = false; continue; }
      // a bot grabs it after a second (if his hands work); the player presses GRAB
      if (!r.held && !b.isPlayer && time - r.t > 1 && !b.noArms) r.held = true;
      const dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z, d = Math.hypot(dx, dz);
      if (r.held) {
        if (d < 1.6) { r.on = false; this.stats.ropePulls++; continue; }
        const sp = 1.4 * dt / (d || 1);
        b.pos.x += dx * sp; b.pos.z += dz * sp; b.pos.y = g.map.terrain.height(b.pos.x, b.pos.z);
        b.yaw = Math.atan2(dx, dz); b.downMode = DM.HAND;
        a.moveX = a.moveZ = 0;
      }
      // the line: from his hands to the casualty's (or lying on the ground short of him)
      const k = n * 6, reach = r.held ? 1 : Math.min(1, (time - r.t) / 0.6);
      P[k] = a.pos.x; P[k + 1] = a.pos.y + 1.1; P[k + 2] = a.pos.z;
      P[k + 3] = a.pos.x - dx * reach; P[k + 4] = (r.held ? b.pos.y + 0.35 : g.map.terrain.height(a.pos.x - dx * reach, a.pos.z - dz * reach) + 0.05); P[k + 5] = a.pos.z - dz * reach;
      n++;
    }
    this._ropePos.needsUpdate = true;
    this.ropeMesh.geometry.setDrawRange(0, n * 2);
  }
}
