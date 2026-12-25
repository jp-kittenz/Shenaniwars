import { settle } from '../core/shape.ts';
import { Deliberation, Domain } from '../ai/deliberation.ts';
import { treatmentCap, TIER1_CAP, TIER2_CAP, CPR_WINDOW, CPR_WORK, cprAnswers, playDeadAnswers, medevacAnswers } from '../ai/emergent.ts';
import { Cap, can, Profile, SOLDIER_CAPACITY } from '../ai/roles.ts';
import { BondTier } from '../ai/social.ts';
import { Duty } from './field-duty.js';
import { hypot2 } from '../core/math.js';

const A5 = new Float32Array(5);
const MSTATE = { IDLE: 0, OUTBOUND: 1, LOADING: 2, INBOUND: 3 };
const MSTATE_NAMES = ['standing by', 'outbound to casualties', 'loading litters', 'inbound to the hospital'];

/**
 * Two-tier medicine and the MEDEVAC shuttle (Milestone 4). Owned by field operations.
 *
 *  - Tier 1 (any medic in the field): bandages and tourniquets, health up to 45 %. Tier 2 (surgery): a medic at an
 *    ambulance or a Medical Tent, or an SF combat medic anywhere, up to 90 %.
 *  - A downed casualty who bleeds out goes into cardiac arrest for 12 s: a squadmate or medic can give CPR (8 s of
 *    work at his side, weighed through Q1–Q6, closer bonds take more risk); success brings him back to a downed,
 *    stabilised state; otherwise he dies.
 *  - Playing dead: a wounded soldier alone with an enemy sweep closing in lies still (Q1–Q6, never next to a
 *    sworn brother); enemies do not engage what looks like a body unless they walk right up to it.
 *  - The ZSA-T Linza: each ambulance weighs MEDEVAC runs to clusters of downed casualties (lives against the
 *    corridor's danger, time left before they bleed out), loads them onto its four litters, where bleeding stops and
 *    Tier-2 care starts, and shuttles them to the nearest Medical Tent or its HQ, where they come out at 90 %.
 */
export class Medical {
  constructor(fo) {
    this.fo = fo;
    const g = fo.game, cap = Math.max(SOLDIER_CAPACITY, g.soldiers.length);
    this.arrestT = new Float32Array(cap).fill(-1);
    this.cprWork = new Float32Array(cap);
    this.cprBy = new Int16Array(cap).fill(-1);
    this.stableUntil = new Float32Array(cap);
    this.feignUntil = new Float32Array(cap);
    this.pdNext = new Float32Array(cap);
    this.litter = new Int16Array(cap).fill(-1);
    this.D = new Deliberation(Domain.VEHICLE);
    this.Ds = new Deliberation(Domain.SOLDIER);
    this.amb = g.vehicles.list.filter((v) => v.def.medical);
    for (const v of this.amb) v.medevac = { state: MSTATE.IDLE, x: 0, z: 0, hold: false, why: '', next: 0, target: -1, since: 0 };
    this.stats = { arrests: 0, cpr: 0, cprSaved: 0, arrestDeaths: 0, tier1: 0, tier2: 0, playDead: 0, feignDiscovered: 0, medevacRuns: 0, medevacDeclined: 0, loaded: 0, delivered: 0, aboardStabilised: 0, medicCalls: 0, medicCallsNoAmbulance: 0, medevacTooLate: 0 };
    this.callAt = new Float32Array(cap);
    this.log = [];
    fo.dutyHandlers[Duty.CPR] = (o, dt) => this.cprTick(o, dt);
    fo.dutyHandlers[Duty.PLAY_DEAD] = (o) => { this.feignUntil[o] = fo.game.time + 1.2; fo.game.soldiers[o].feignUntil = this.feignUntil[o]; };
    settle(this, [], ['_cand', 'priority']);
  }

  note(t) { this.log.push(`t${this.fo.game.time.toFixed(0)} ${t}`); if (this.log.length > 80) this.log.shift(); }

  /** Facility within reach of (x, z) for a side: an ambulance or a Medical Tent. */
  atFacility(team, x, z) {
    for (const v of this.amb) if (v.alive && (v.occupied ? v.team : v.spawn.team) === team && (v.pos.x - x) ** 2 + (v.pos.z - z) ** 2 < 10 * 10) return true;
    const tents = this.fo.medicalTents ? this.fo.medicalTents(team) : null;
    if (tents) for (const t of tents) if ((t.x - x) ** 2 + (t.z - z) ** 2 < 14 * 14) return true;
    return false;
  }

  /** Health a medic's treatment can bring the patient up to (Tier 1: 45 %, Tier 2: 90 %). */
  /** Cap a medic can treat this patient up to here (no side effects). */
  capFor(patient, medic) {
    const sf = !!medic && medic.profile === Profile.SF_MEDIC;
    return treatmentCap(!!medic && can(medic.role, Cap.SURGERY), this.atFacility(patient.team, patient.pos.x, patient.pos.z), sf);
  }

  healCap(patient, medic) {
    let cap = this.capFor(patient, medic);
    // M2-3: the anatomy behind the wound — tourniquets, haemostatic dressings, airway; Tier 2 adds a transfusion.
    const A = this.fo.game.anatomy;
    // (Tier 3: a medic or a Tier-2 facility can stabilise organs, set the spine / skull / ribs, close stumps.)
    if (A && patient.id < A.wounds.length) A.treat(patient, cap === TIER2_CAP, cap === TIER2_CAP || (medic && can(medic.role, Cap.HEAL)) ? 3 : 2);
    // Organic Anatomy: an amputee decides (fight one-handed or stop), an extreme loss goes to the hospital
    if (this.fo.game.hospital && medic !== patient) this.fo.game.hospital.afterTreat(patient);
    patient.treatedT = this.fo.game.time;
    if (cap === TIER2_CAP) { this.stats.tier2++; patient.woundCap = Math.max(patient.woundCap ?? 0, TIER2_CAP); } else this.stats.tier1++;
    // A downed casualty under Tier-1 care with an ambulance of ours able to reach him within the tourniquet's time
    // stays on the ground, stabilised, for the litter (surgery, back at 90 %); with none, the medic patches him up
    // enough to walk (revived at 30 %, capped at 45 %).
    patient._litterHold = cap !== TIER2_CAP && patient.downed && this.litterCase(patient);
    if (patient._litterHold) cap = 29;
    // Tier-1 on a downed casualty: bandage and tourniquet stop the bleeding for a while (time for the MEDEVAC).
    if (patient.downed && this.stableUntil[patient.id] < this.fo.game.time + 60) this.stableUntil[patient.id] = this.fo.game.time + 180;
    if (medic && (patient.downed || patient.health < 25)) this.medicCall(medic, patient, this.fo.game.time);
    return cap;
  }

  /** A downed man worth keeping on the ground for the MEDEVAC: a free ambulance of his side can get to him in about a minute. */
  litterCase(s) {
    const t = this.fo.game.time;
    if (s._litterT !== undefined && t - s._litterT < 3) return s._litterV;
    let ok = false;
    for (const v of this.amb) {
      if (!v.alive || v.team !== s.team || !v.seats[0] || this.litterSeats(v, true) === 0 || t - (v.medevac.stuckT ?? -1e9) < 90) continue;
      // (Road speed through a battlefield, as measured: ~8 m/s, so about 500 m.)
      if (Math.hypot(v.pos.x - s.pos.x, v.pos.z - s.pos.z) / 8 < 60) { ok = true; break; }
    }
    s._litterT = t; s._litterV = ok;
    return ok;
  }

  /** Stabilised on the ground, waiting for the litter (nothing more a field medic can do). */
  stabilised(s) { return !!s.downed && !!s._litterHold && this.stableUntil[s.id] > this.fo.game.time && s.health >= 28; }

  /**
   * The medic at a serious casualty asks for evacuation (a medical reason, throttled to once per 40 s per medic): the
   * casualty's grid becomes his side's MEDEVAC priority for two minutes (ambulances weigh it first) and the call goes
   * out on the ground vehicle net. Nothing is ordered — each ambulance crew still weighs the run.
   */
  medicCall(medic, patient, time) {
    const team = medic.team;
    if (time < (this.callAt[medic.id] || 0)) return;
    this.callAt[medic.id] = time + 40;
    if (!this.amb.some((v) => v.alive && v.team === team)) { this.stats.medicCallsNoAmbulance++; return; }
    // Already covered: an ambulance outbound to this spot.
    if (this.amb.some((v) => v.alive && v.medevac.state === MSTATE.OUTBOUND && (v.medevac.x - patient.pos.x) ** 2 + (v.medevac.z - patient.pos.z) ** 2 < 60 * 60)) return;
    (this.priority || (this.priority = [null, null]))[team] = { x: patient.pos.x, z: patient.pos.z, until: time + 120, by: medic.id };
    const net = this.fo.game.ai && this.fo.game.ai.groundNet;
    if (net) net.send(net.T.MEDEVAC, team, medic.id, -1, patient.pos.x, patient.pos.z, 3, time);
    this.stats.medicCalls++;
    // A called-in casualty runs with the time a tourniquet gives: wake every idle ambulance's next weighing now.
    for (const v of this.amb) if (v.alive && v.team === team && v.medevac.state === MSTATE.IDLE) v.medevac.next = Math.min(v.medevac.next, time);
    if (this.stats.medicCalls <= 12) this.note(`${medic.callsign} ${medic.id}: MEDEVAC requested for ${patient.callsign} ${patient.id} (${patient.downed ? 'down, tourniquet on' : 'badly wounded'})`);
  }

  /** A downed casualty bled out: cardiac arrest (12 s CPR window) instead of death. @returns true when handled */
  arrest(s, time) {
    if (this.arrestT[s.id] >= 0) return false;
    this.arrestT[s.id] = time; this.cprWork[s.id] = 0; this.cprBy[s.id] = -1;
    this.stats.arrests++;
    return true;
  }

  /** Is soldier s feigning death right now (enemies do not engage what looks like a body)? */
  feigning(s) { return this.feignUntil[s.id] > this.fo.game.time; }

  update(time) {
    const g = this.fo.game, FO = this.fo;
    // Cardiac arrests: CPR offers, death when the window closes.
    for (const s of g.soldiers) {
      const t0 = this.arrestT[s.id];
      if (t0 < 0) continue;
      if (!s.alive || !s.downed) { this.arrestT[s.id] = -1; continue; }
      const left = CPR_WINDOW - (time - t0);
      if (left <= 0) {
        this.arrestT[s.id] = -1; this.stats.arrestDeaths++;
        s.downed = false; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'BLED OUT');
        FO.stats.bledOut++;
        continue;
      }
      if (this.cprBy[s.id] >= 0 && FO.duty.kind[this.cprBy[s.id]] === Duty.CPR && FO.duty.ref[this.cprBy[s.id]] === s.id) continue;
      this.offerCpr(s, left, time);
    }
    // Bleeding halts while stabilised (after CPR) or aboard an ambulance.
    for (const s of g.soldiers) {
      if (!s.downed || !s.alive) continue;
      if (s.vehicle && s.vehicle.def.medical) {
        FO.downT[s.id] = time; this.stats.aboardStabilised++;
        // Tier-2 care en route: up to just below the revive threshold (he stays on the litter until delivered).
        s.health = Math.min(29, s.health + 0.8);
      } else if (this.stableUntil[s.id] > time) FO.downT[s.id] = Math.min(FO.downT[s.id] + 0.5, time);
    }
    this.playDead(time);
    this.medevac(time);
  }

  offerCpr(s, left, time) {
    const g = this.fo.game, FO = this.fo, q = s.squad;
    let best = -1, bu = -1;
    const consider = (m) => {
      if (!m || m === s || !m.alive || m.downed || m.pow || m.vehicle || m.isPlayer || !m.ai) return;
      const d = Math.hypot(m.pos.x - s.pos.x, m.pos.z - s.pos.z);
      if (d > 45) return;
      const t = FO.social.tier(m.id, s.id), bond = t === BondTier.SWORN ? 1 : t === BondTier.BATTLE_BUDDY ? 0.75 : t === BondTier.COMRADE ? 0.4 : 0;
      cprAnswers(left, false, bond + (can(m.role, Cap.HEAL) ? 0.3 : 0), FO.st.suppression[m.id], d, m.health / 100, A5);
      const D = this.Ds.begin(m.id + 8000, time, 0.5, FO.st.suppression[m.id]);
      D.propose(0, 1); D.next();
      if (D.check(A5[0], A5[1], A5[2], A5[3], A5[4]) !== 0) { D.none(); return; }
      D.choose(0);
      const u = 1 - d / 60 + bond * 0.4;
      if (u > bu) { bu = u; best = m.id; }
    };
    if (q) for (let i = 0; i < q.count; i++) consider(g.soldiers[q.members[i]]);
    if (best < 0) return;
    this.cprBy[s.id] = best;
    FO.duty.offer(best, Duty.CPR, s.pos.x + 0.7, s.pos.z, 0.95, time + left, 1, 1, 0.9, 1, 1, s.id);
    FO.duty.sprint[best] = 1; FO.duty.stance[best] = 1; FO.duty.fire[best] = 0; FO.duty.r[best] = 1.6;
    this.stats.cpr++;
  }

  cprTick(o, dt) {
    const g = this.fo.game, FO = this.fo, c = FO.duty.ref[o];
    if (c < 0) return;
    const s = g.soldiers[c];
    if (!s.alive || !s.downed || this.arrestT[c] < 0) { FO.duty.clear(o); return; }
    this.cprWork[c] += dt;
    if (this.cprWork[c] >= CPR_WORK) {
      this.arrestT[c] = -1; s.health = 12; FO.downT[c] = g.time; this.stableUntil[c] = g.time + 30;
      if (g.anatomy) g.anatomy.revived(c);
      this.stats.cprSaved++; FO.social.event(c, o, 4, 1); // CPR_ME
      if (g.learning) g.learning.tactical(g.soldiers[o], 'cpr', 0.8);
      FO.duty.clear(o);
      this.note(`${g.soldiers[o].callsign} ${o} brought ${s.callsign} ${c} back with CPR`);
    }
  }

  /** Wounded soldiers alone under an enemy sweep weigh lying still (every 2 s each). */
  playDead(time) {
    const g = this.fo.game, FO = this.fo, grid = g.ai.grid, ids = this._ids || (this._ids = new Int32Array(64));
    for (const s of g.soldiers) {
      if (!s.alive || s.isPlayer || !s.ai || s.downed || s.pow || s.vehicle || s.health >= 50 || time < this.pdNext[s.id]) continue;
      this.pdNext[s.id] = time + 2;
      if (FO.duty.kind[s.id] === Duty.PLAY_DEAD && FO.duty.active(s.id, time)) continue;
      const n = grid.queryRadius(s.pos.x, s.pos.z, 45, ids, 0, g.soldiers.length);
      let enemy = 1e9, friends = 0;
      for (let k = 0; k < n; k++) {
        const o = g.soldiers[ids[k]];
        if (o === s || !o.alive || o.pow || o.downed) continue;
        const d = Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z);
        if (o.team === s.team) { if (d < 25) friends++; } else enemy = Math.min(enemy, d);
      }
      if (enemy > 45) continue;
      const escape = Math.min(1, (FO.st.coverNode[s.id] >= 0 ? 0.25 : 0) + friends * 0.3);
      playDeadAnswers(s.health / 100, enemy, friends, escape, FO.social.anchored(s), A5);
      const D = this.Ds.begin(s.id + 8500, time, 0.4, 1 - s.health / 100);
      D.propose(0, 1); D.next();
      if (D.check(A5[0], A5[1], A5[2], A5[3], A5[4]) !== 0) { D.none(); continue; }
      D.choose(0);
      FO.duty.offer(s.id, Duty.PLAY_DEAD, s.pos.x, s.pos.z, 0.96, time + 25, 1, 1, 1, 1, 1, -1);
      FO.duty.stance[s.id] = 2; FO.duty.fire[s.id] = 0; FO.duty.r[s.id] = 50;
      this.feignUntil[s.id] = time + 1.2; s.feignUntil = time + 1.2;
      this.stats.playDead++;
    }
  }

  /** An enemy walked right up to a "body": the act is over. */
  discovered(s) { if (this.feigning(s)) { this.feignUntil[s.id] = 0; s.feignUntil = 0; this.fo.duty.clear(s.id); this.stats.feignDiscovered++; } }

  // ------------------------------------------------------------------ MEDEVAC shuttle

  /** Nearest aid station: a forward medical tent or the HQ hospital bay (hqOnly: the HQ). */
  hospital(v, hqOnly = false) {
    const g = this.fo.game, team = v.occupied ? v.team : v.spawn.team;
    let best = null, bd = 1e12;
    const tents = !hqOnly && this.fo.medicalTents ? this.fo.medicalTents(team) : [];
    for (const t of tents) { const d = (t.x - v.pos.x) ** 2 + (t.z - v.pos.z) ** 2; if (d < bd) { bd = d; best = t; } }
    // the field hospital (its triage yard): where the casualties are taken in
    const fh = g.hospital && g.hospital.siteOf(team);
    if (fh) { const p = fh.unload, d = (p.x - v.pos.x) ** 2 + (p.z - v.pos.z) ** 2; return hqOnly || d < bd ? { x: p.x, z: p.z, name: 'the field hospital', hq: true } : best; }
    const base = g.map.bases && g.map.bases[team];
    if (base) { const f = g.capture.flags[base.flag], d = (f.x - v.pos.x) ** 2 + (f.z - v.pos.z) ** 2; if (d < bd) { bd = d; best = { x: f.x, z: f.z, name: 'HQ hospital bay', hq: true }; } }
    return best;
  }

  /** Why an aid station at (x, z) is under threat ('' when it is not): enemies known near, or contested ground. */
  threatAt(team, x, z, time) {
    const g = this.fo.game, B = g.ai.board, F = g.ai.frontline;
    const n = B ? B.strengthNear(team, x, z, 150, time, 30) : 0;
    if (n >= 2) return `${Math.round(n)} enemy known within 150 m`;
    const zone = F ? F.zoneAt(team, x, z) : 0;
    return zone === 2 ? 'contested ground' : zone === 3 ? 'enemy breach in the rear' : zone === 4 ? 'encircled' : '';
  }

  litterSeats(v, free) {
    let n = 0;
    for (let i = 0; i < v.seats.length; i++) if (v.def.seats[i].role === 'passenger') { if (free ? !v.seats[i] : v.seats[i] && v.seats[i].downed) n++; }
    return n;
  }

  medevac(time) {
    const g = this.fo.game;
    for (const v of this.amb) {
      const M = v.medevac;
      if (!v.alive) { M.state = MSTATE.IDLE; continue; }
      const drv = v.seats[0];
      if (!drv || !drv.ai) { M.state = MSTATE.IDLE; M.hold = false; continue; }
      const team = v.team, aboard = this.litterSeats(v, false), free = this.litterSeats(v, true);
      if (M.state === MSTATE.INBOUND) {
        let h = this.hospital(v);
        if (!h) { M.state = MSTATE.IDLE; continue; }
        // Medical Relocation: a forward aid station under threat takes no casualties — they go on to the rear HQ
        // hospital instead (a logistic operation of its own).
        if (!h.hq) {
          const why = this.threatAt(team, h.x, h.z, time);
          if (why) {
            const hq = this.hospital(v, true);
            if (hq) {
              if (!M.reloc) { M.reloc = { from: h.name || 'the forward aid station', to: hq.name, why }; this.stats.relocations = (this.stats.relocations || 0) + 1; this.note(`${v.def.label} ${v.id}: ${M.reloc.from} under threat (${why}) — casualties relocated to ${hq.name}`); }
              h = hq;
            }
          }
        }
        M.x = h.x; M.z = h.z; M.hold = false; M.hName = h.name;
        if (Math.hypot(h.x - v.pos.x, h.z - v.pos.z) < 22) this.unload(v, h, time);
        continue;
      }
      if (M.state === MSTATE.OUTBOUND || M.state === MSTATE.LOADING) {
        const d = Math.hypot(M.x - v.pos.x, M.z - v.pos.z);
        if (d < 14) {
          M.state = MSTATE.LOADING; M.hold = true;
          let loaded = 0;
          for (const s of g.soldiers) {
            if (!s.alive || !s.downed || s.vehicle || s.team !== team || free - loaded <= 0) continue;
            if ((s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2 > 16 * 16) continue;
            let seat = -1;
            for (let i = 2; i < v.seats.length; i++) if (!v.seats[i] && v.def.seats[i].role === 'passenger') { seat = i; break; }
            if (seat < 0) break;
            if (v.enter(s, seat) >= 0) { loaded++; this.litter[s.id] = v.id; this.stats.loaded++; this.arrestT[s.id] = -1; }
          }
          // Nothing more to load here: on to the next cluster if litters remain and someone is near, else home.
          if (loaded === 0 && time - M.since > 4) {
            if (aboard > 0 && (free === 0 || !this.pickCasualties(v, M, time, 250))) { M.state = MSTATE.INBOUND; M.hold = false; this.note(`${v.def.label} ${v.id}: ${aboard} casualties aboard, inbound`); }
            else if (aboard === 0 && !this.pickCasualties(v, M, time, 1800)) { M.state = MSTATE.IDLE; M.hold = false; }
          }
          continue;
        }
        // Watchdog: no headway (blocked route, a jam at the gate) for 25 s — give the run up and weigh again, so a
        // nearer or freer ambulance can take it instead of the casualty waiting on a stuck one.
        if (M.progD === undefined || d < M.progD - 8) { M.progD = d; M.progT = time; }
        else if (time - M.progT > 25) {
          this.stats.medevacStuck = (this.stats.medevacStuck || 0) + 1;
          this.note(`${v.def.label} ${v.id}: MEDEVAC run stalled ${d.toFixed(0)} m out — handed back`);
          M.state = MSTATE.IDLE; M.hold = false; M.next = time + 20; M.progD = undefined; M.target = -1; M.stuckT = time;
          if (aboard > 0) M.state = MSTATE.INBOUND;
          continue;
        }
        // Outbound: the casualties may be gone (revived, dragged away, dead).
        if (time > M.next) { M.next = time + 3; if (!this.pickCasualties(v, M, time, 1800) && aboard === 0) M.state = MSTATE.IDLE; else if (!M.target && aboard > 0) M.state = MSTATE.INBOUND; }
        continue;
      }
      // Idle: weigh a run every 3 s.
      if (time < M.next) { if (aboard > 0) M.state = MSTATE.INBOUND; continue; }
      M.next = time + 3;
      this.stage(v, M);
      if (this.pickCasualties(v, M, time, 1800)) { this.stats.medevacRuns++; this.note(`${v.def.label} ${v.id}: MEDEVAC run — ${M.why}`); }
      else if (aboard > 0) M.state = MSTATE.INBOUND;
    }
  }

  /**
   * Forward staging while idle: behind the owned objective nearest the fighting (60 m back toward home), so a run
   * reaches casualties before they bleed out. No front: it stays at the HQ.
   */
  stage(v, M) {
    const g = this.fo.game, team = v.team, flags = g.capture.flags;
    let best = null, bd = 1e12;
    for (const f of flags) {
      if (f.owner !== team || f.base) continue;
      let d = 1e12;
      for (const o of flags) if (o.owner !== team && !o.base) d = Math.min(d, (o.x - f.x) ** 2 + (o.z - f.z) ** 2);
      if (f.contestedBy >= 0) d += 1e6; // not into a firefight
      if (d < bd) { bd = d; best = f; }
    }
    M.stageX = NaN; M.stageZ = NaN;
    if (!best || v.spawn.hospital) return;  // (the field hospital's ambulances wait at the hospital)
    const base = g.map.bases[team], hb = base ? flags[base.flag] : best;
    const dx = hb.x - best.x, dz = hb.z - best.z, d = Math.hypot(dx, dz) || 1;
    M.stageX = best.x + dx / d * 60; M.stageZ = best.z + dz / d * 60;
  }

  /** Chooses the cluster of downed casualties worth a run (Q1–Q6). @returns true when the ambulance goes */
  pickCasualties(v, M, time, range) {
    const g = this.fo.game, FO = this.fo, team = v.team, B = g.ai.board;
    const D = this.D.begin(v.id + 9000, time, 0.6, 0);
    // (each man's cluster is counted among the side's casualties alone, listed once; the candidates' cards are kept)
    const cand = this._cand || (this._cand = []), cards = this._cards || (this._cards = []), down = this._down || (this._down = []);
    cand.length = 0; down.length = 0;
    for (const s of g.soldiers) if (s.alive && s.downed && !s.vehicle && s.team === team) down.push(s);
    const litters = down.length ? this.litterSeats(v, true) : 0;
    for (const s of down) {
      const d = hypot2(s.pos.x - v.pos.x, s.pos.z - v.pos.z);
      if (d > range) continue;
      let n = 0;
      for (const o of down) if ((o.pos.x - s.pos.x) ** 2 + (o.pos.z - s.pos.z) ** 2 < 30 * 30) n++;
      const taken = this.amb.some((a) => a !== v && a.alive && a.medevac && a.medevac.state === MSTATE.OUTBOUND && (a.medevac.x - s.pos.x) ** 2 + (a.medevac.z - s.pos.z) ** 2 < 30 * 30);
      const danger = B ? B.strengthNear(team, s.pos.x, s.pos.z, 120, time, 30) : 0;
      // Time he has: 40 s of bleeding, or the tourniquet's 3 minutes once a medic has stabilised him.
      const eta = d / Math.max(4, v.def.maxSpeed * 0.6);
      const left = this.stableUntil[s.id] > time ? this.stableUntil[s.id] - time : 40 - (time - FO.downT[s.id]) + (this.arrestT[s.id] >= 0 ? -28 : 0);
      // He would be dead before the ambulance gets there: not a run (a medic's tourniquet buys the time first).
      if (eta > left) { this.stats.medevacTooLate = (this.stats.medevacTooLate || 0) + 1; continue; }
      medevacAnswers(n, taken, danger, eta, left, litters, A5);
      const card = cards[cand.length] || (cards[cand.length] = { s, n: 0, d: 0, a: new Float32Array(5), danger: 0 });
      card.s = s; card.n = n; card.d = d; card.a.set(A5); card.danger = danger;
      cand.push(card);
      // MM1 radio quick order: a MEDEVAC called on a grid puts the casualties there first.
      const P = this.priority && this.priority[team], called = P && time < P.until && (P.x - s.pos.x) ** 2 + (P.z - s.pos.z) ** 2 < 150 * 150 ? 2 : 0;
      D.propose(cand.length - 1, n * 0.5 - d / 900 - danger * 0.05 + called);
      if (cand.length >= 40) break;
    }
    for (let k = D.next(); k >= 0; k = D.next()) {
      const c = cand[k];
      if (D.check(c.a[0], c.a[1], c.a[2], c.a[3], c.a[4]) !== 0) continue;
      D.choose(k);
      M.state = MSTATE.OUTBOUND; M.x = c.s.pos.x; M.z = c.s.pos.z; M.hold = false; M.target = c.s.id; M.since = time; M.progD = undefined;
      M.why = `${c.n} casualt${c.n > 1 ? 'ies' : 'y'} ${c.d.toFixed(0)} m away, ${c.danger.toFixed(0)} enemy known near`;
      const net = g.ai.groundNet; if (net) net.send(net.T.MEDEVAC, team, v.driver ? v.driver.id : -1, v.id, M.x, M.z, 3, time);
      return true;
    }
    if (cand.length) { D.none(); this.stats.medevacDeclined++; }
    return false;
  }

  unload(v, h, time) {
    const g = this.fo.game;
    let n = 0;
    for (let i = 0; i < v.seats.length; i++) {
      const s = v.seats[i];
      if (!s || v.def.seats[i].role !== 'passenger' || this.litter[s.id] !== v.id) continue;
      v.exit(s);
      s.downed = false; s.health = Math.max(s.health, TIER2_CAP); s.woundCap = TIER2_CAP; this.litter[s.id] = -1; this.arrestT[s.id] = -1;
      if (g.anatomy) g.anatomy.hospital(s);
      if (s.ai) s.ai.reset();
      n++; this.stats.delivered++;
    }
    v.medevac.state = MSTATE.IDLE; v.medevac.hold = false; v.medevac.next = time + 2; v.medevac.reloc = null;
    if (n) this.note(`${v.def.label} ${v.id}: ${n} casualties delivered to ${h.name || 'the hospital'} (Tier-2, back at 90 %)`);
    void TIER1_CAP;
  }

  report() {
    return { ...this.stats, ambulances: this.amb.map((v) => `${v.id}:${v.alive ? MSTATE_NAMES[v.medevac ? v.medevac.state : 0] : 'destroyed'}`), log: this.log.slice(-8) };
  }
}
