import {
  BOND_SLOTS, BondTier, BOND_TIER_NAMES, BondEvent, bondTier, bondDelta, bondSteadiness, initialAffinity, bereavement,
  attribution, Attrib, ATTRIB_NAMES, RepEvent, NEMESIS_REP, REP_DECAY, REP_MEMORY, repGain,
} from '../ai/social.ts';
import { ROLE_OPTICS } from '../ai/intel.ts';
import { hash01, Action, PF, RadioType } from '../ai/types.ts';
import { Deliberation, Domain } from '../ai/deliberation.ts';
import { SOLDIER_CAPACITY } from '../ai/roles.ts';
import { Duty } from './field-duty.js';

/** Pre-allocated capacities (MM1). */
export const MAX_SQUADS = 64, REP_K = 8, MAX_CORPSES = 900;
const D4 = new Float32Array(4), AT2 = new Float32Array(2), BR = new Float32Array(2), CP = new Float32Array(2);
const NEM = { FIRE: 0, SMOKE: 1, OVERWATCH: 2, KEEP: 3 };
const NEM_NAMES = ['fire mission on its last known position', 'white smoke across its firing lane', 'marksman / AT overwatch on its last known position', 'carry on'];

/**
 * Social fabric and observation-gated reputation (Milestone 4) — the runtime. Owned by field operations.
 *
 *  - Pairwise bonds: 12 squadmate slots per soldier × (affinity, trust, gratitude debt, shared exposure), typed
 *    arrays for 500 soldiers (24 KB). They grow from shared fire, covering fire, drags, CPR and treatment, and
 *    strain when a mate runs or nearly hits them. Effects: steadiness under fire near a bond, battle buddies
 *    paired in the same fire team (strained pairs split), sworn brothers refusing to surrender next to each
 *    other, and vengeance or grief when a close friend is seen to die (or found dead).
 *  - Reputation: per squad, up to 8 enemies it has seen hurt it, each with an observed reputation. An attack
 *    adds reputation only through what squadmates actually observed (attribution: direct sighting, a flash in
 *    the incoming cone, a recon relay); an unobserved kill leaves only a danger cone. At 75 the enemy is the
 *    squad's Nemesis: it is fired on first whenever it is really in sight, and the squad weighs a fire mission,
 *    a smoke screen or an overwatch on its last known position (Q1–Q6).
 */
export class Social {
  constructor(fo) {
    this.fo = fo;
    const g = fo.game, cap = Math.max(SOLDIER_CAPACITY, g.soldiers.length), n = cap * BOND_SLOTS;
    this.cap = cap;
    this.mate = new Int16Array(n).fill(-1);
    this.aff = new Int8Array(n); this.trust = new Uint8Array(n); this.grat = new Uint8Array(n); this.expo = new Uint8Array(n);
    this.steady = new Float32Array(cap);
    this.temper = new Float32Array(cap);
    for (let i = 0; i < cap; i++) this.temper[i] = Math.min(1, hash01(i, 991) * 0.75 + 0.08);
    this.repId = new Int32Array(MAX_SQUADS * REP_K).fill(-1);
    this.rep = new Float32Array(MAX_SQUADS * REP_K);
    this.repSeen = new Float32Array(MAX_SQUADS * REP_K);
    this.dangerYaw = new Float32Array(MAX_SQUADS).fill(NaN); this.dangerT = new Float32Array(MAX_SQUADS).fill(-1e9);
    this.nemesisAt = new Float32Array(MAX_SQUADS).fill(-1e9);
    this.pinBy = new Int32Array(MAX_SQUADS).fill(-1); this.pinN = new Uint8Array(MAX_SQUADS); this.pinT = new Float32Array(MAX_SQUADS);
    this.cId = new Int16Array(MAX_CORPSES).fill(-1); this.cX = new Float32Array(MAX_CORPSES); this.cZ = new Float32Array(MAX_CORPSES);
    this.cT = new Float32Array(MAX_CORPSES); this.cKiller = new Int32Array(MAX_CORPSES).fill(-1); this.cN = 0;
    this.found = new Uint8Array(MAX_CORPSES * 2);
    this.teamT = new Float32Array(MAX_SQUADS);
    this.D = new Deliberation(Domain.SQUAD);
    this.stats = {
      tiers: [0, 0, 0, 0, 0], events: new Array(9).fill(0), attributions: [0, 0, 0, 0], repGained: 0, unattributed: 0, misattributed: 0,
      nemeses: 0, nemesisActions: [0, 0, 0, 0], vengeance: 0, grief: 0, bodyChecks: 0, pairings: 0, swornHeld: 0, corpses: 0,
    };
    this.log = [];
    const bus = g.bus;
    bus.on('vehicle:destroyed', (v, attacker) => this.onVehicleKill(v, attacker));
  }

  note(line) { this.log.push(`t${this.fo.game.time.toFixed(0)} ${line}`); if (this.log.length > 120) this.log.shift(); }

  // ----------------------------------------------------------------- bonds

  /** Slot of mate m in soldier o's bonds (-1 none). */
  slot(o, m) { const b = o * BOND_SLOTS; for (let k = b; k < b + BOND_SLOTS; k++) if (this.mate[k] === m) return k; return -1; }

  /** Slot for mate m (allocated on first contact: replaces a mate no longer in the squad, else the least shared). */
  ensure(o, m) {
    let k = this.slot(o, m);
    if (k >= 0) return k;
    const g = this.fo.game, b = o * BOND_SLOTS, q = g.soldiers[o].squad;
    let best = -1, low = 1e9;
    for (let j = b; j < b + BOND_SLOTS; j++) {
      const id = this.mate[j];
      if (id < 0) { best = j; break; }
      const gone = !q || g.soldiers[id].squad !== q;
      const score = (gone ? 0 : 1000) + this.expo[j] + this.grat[j] * 3;
      if (score < low) { low = score; best = j; }
    }
    this.mate[best] = m;
    this.aff[best] = Math.max(-100, Math.min(100, initialAffinity(this.temper[o], this.temper[m], hash01(Math.min(o, m), Math.max(o, m)))));
    this.trust[best] = 40; this.grat[best] = 0; this.expo[best] = 0;
    return best;
  }

  tierAt(k) { return bondTier(this.aff[k], this.trust[k], this.grat[k], this.expo[k]); }

  /** Tier of o's bond to m (STRANGER when none). */
  tier(o, m) { const k = this.slot(o, m); return k < 0 ? BondTier.STRANGER : this.tierAt(k); }

  /** Applies a bond event: o's view of mate m. */
  event(o, m, ev, k = 1) {
    if (o === m || o < 0 || m < 0) return;
    const s = this.ensure(o, m);
    bondDelta(ev, k, D4);
    this.aff[s] = Math.max(-100, Math.min(100, Math.round(this.aff[s] + D4[0])));
    this.trust[s] = Math.max(0, Math.min(100, Math.round(this.trust[s] + D4[1])));
    this.grat[s] = Math.max(0, Math.min(100, Math.round(this.grat[s] + D4[2])));
    this.expo[s] = Math.max(0, Math.min(255, Math.round(this.expo[s] + D4[3])));
    this.stats.events[ev]++;
    // M2-6 SAVIOR / LIFE_DEBT: the man saved thanks his saviour (a life debt once the gratitude makes them sworn).
    if (ev === BondEvent.DRAGGED_ME || ev === BondEvent.CPR_ME || ev === BondEvent.SAVED_ME) {
      const talk = this.fo.game.radioDialogue && this.fo.game.radioDialogue.talk;
      if (talk) talk.saved(o, m, this.grat[s] >= 65);
    }
  }

  /** Best bond of soldier o: [tier, mate] (strongest friendly tier). */
  best(o, out) {
    let bt = -1, bm = -1;
    const b = o * BOND_SLOTS;
    for (let k = b; k < b + BOND_SLOTS; k++) {
      if (this.mate[k] < 0) continue;
      const t = this.tierAt(k);
      if (t === BondTier.STRAINED) continue;
      if (t > bt) { bt = t; bm = this.mate[k]; }
    }
    out[0] = bt; out[1] = bm;
    return out;
  }

  /** A sworn brother alive and standing within 20 m (mutual morale anchor: no surrender, no playing dead). */
  anchored(s) {
    const g = this.fo.game, b = s.id * BOND_SLOTS;
    for (let k = b; k < b + BOND_SLOTS; k++) {
      const m = this.mate[k];
      if (m < 0 || this.tierAt(k) !== BondTier.SWORN) continue;
      const o = g.soldiers[m];
      if (o.alive && !o.downed && !o.pow && (o.pos.x - s.pos.x) ** 2 + (o.pos.z - s.pos.z) ** 2 < 400 && o.rifle.ammo + o.rifle.reserve > 0) { this.stats.swornHeld++; return true; }
    }
    return false;
  }

  // ----------------------------------------------------------------- per-squad tick (1 Hz)

  tick(time) {
    const g = this.fo.game, st = g.ai.st, FO = this.fo;
    this.stats.tiers.fill(0);
    for (const q of FO.squads) {
      if (q.id >= MAX_SQUADS || q.alive === 0) continue;
      const fire = q.suppressionAvg > 0.2 || FO._closeContactQ(q, 150);
      for (let i = 0; i < q.count; i++) {
        const a = g.soldiers[q.members[i]];
        if (!a.alive || a.pow) { this.steady[a.id] = 0; continue; }
        let steady = 0;
        for (let j = 0; j < q.count; j++) {
          if (i === j) continue;
          const b = g.soldiers[q.members[j]];
          if (!b.alive || b.pow) continue;
          const d2 = (a.pos.x - b.pos.x) ** 2 + (a.pos.z - b.pos.z) ** 2;
          const k = this.ensure(a.id, b.id);
          if (fire && d2 < 25 * 25 && !a.vehicle && !b.vehicle) this.event(a.id, b.id, BondEvent.SHARED_FIRE, 1);
          // b covered a's move: b firing while a bounds / advances / flanks nearby.
          const aa = st.action[a.id], ba = st.action[b.id];
          if (fire && d2 < 60 * 60 && (ba === Action.SUPPRESS || ba === Action.ENGAGE) && (aa === Action.BOUND || aa === Action.ADVANCE || aa === Action.FLANK)) this.event(a.id, b.id, BondEvent.COVERED_ME, 1);
          if (FO.panicking(b.id) && q.posture === 0 && (time - (this.teamT[q.id] || 0)) > 0) this.event(a.id, b.id, BondEvent.MATE_FLED, 0.15);
          const t = this.tierAt(k);
          this.stats.tiers[t]++;
          steady = Math.max(steady, bondSteadiness(t, Math.sqrt(d2)));
        }
        this.steady[a.id] = steady;
        // Steadiness: part of the suppression soaked by a friend at his shoulder.
        if (steady > 0) st.suppression[a.id] *= 1 - steady;
      }
      if (time > this.teamT[q.id]) { this.teamT[q.id] = time + 10; this.pairFireTeams(q); }
      this.reputationTick(q, time);
    }
    this.bodyChecks(time);
  }

  /**
   * Fire teams follow the bonds: battle buddies and sworn brothers share a fire team (they bound and cover each
   * other), strained pairs are split. Greedy, every 10 s; members keep their team when nothing calls for a change.
   */
  pairFireTeams(q) {
    const g = this.fo.game, st = g.ai.st;
    for (let i = 0; i < q.count; i++) {
      const a = q.members[i];
      if (!g.soldiers[a].alive) continue;
      for (let j = i + 1; j < q.count; j++) {
        const b = q.members[j];
        if (!g.soldiers[b].alive) continue;
        const t = this.tier(a, b);
        if ((t === BondTier.BATTLE_BUDDY || t === BondTier.SWORN) && st.fireteam[a] !== st.fireteam[b]) {
          // Swap b with a member of a's team who has no bond of that strength there.
          for (let k = 0; k < q.count; k++) {
            const c = q.members[k];
            if (c === a || c === b || st.fireteam[c] !== st.fireteam[a] || !g.soldiers[c].alive) continue;
            const tc = this.tier(a, c);
            if (tc === BondTier.BATTLE_BUDDY || tc === BondTier.SWORN) continue;
            const tmp = st.fireteam[b]; st.fireteam[b] = st.fireteam[c]; st.fireteam[c] = tmp; this.stats.pairings++;
            break;
          }
        } else if (t === BondTier.STRAINED && st.fireteam[a] === st.fireteam[b]) {
          for (let k = 0; k < q.count; k++) {
            const c = q.members[k];
            if (c === a || c === b || st.fireteam[c] === st.fireteam[a] || !g.soldiers[c].alive) continue;
            const tmp = st.fireteam[b]; st.fireteam[b] = st.fireteam[c]; st.fireteam[c] = tmp; this.stats.pairings++;
            break;
          }
        }
      }
    }
  }

  // ----------------------------------------------------------------- attribution and reputation

  /** Squad-member perception: is enemy index t in sight of soldier o right now? */
  sees(o, t) {
    const mem = this.fo.game.ai.engine.memory, k = mem.find(o, t);
    return k >= 0 && (mem.flags[k] & PF.VISIBLE) !== 0 && (mem.flags[k] & PF.ACQUIRED) !== 0;
  }

  /**
   * Who of victim's side could tell who did it: best attribution confidence among the squadmates within 150 m
   * (sighting, flash in the incoming cone, recon relay). Returns the attributed enemy index (soldier / vehicle
   * index space; possibly the wrong man when only a flash was seen and two enemies shared the window) or -1.
   */
  attribute(team, squad, vx, vz, attacker, out) {
    const g = this.fo.game, ai = g.ai, S = g.soldiers.length;
    const att = attacker.kind === 'vehicle' ? S + attacker.id : attacker.id;
    const ax = attacker.pos.x, az = attacker.pos.z;
    let best = 0, method = Attrib.NONE;
    const relay = ai.recon ? ai.recon.naming(team, att, g.time, 12) : 0;
    const flash = attacker.kind === 'soldier' ? attacker.muzzleFlash > 0 || g.time - (attacker.lastShotT || -9) < 1.5 : true;
    const smoke = ai.smoke;
    const consider = (m) => {
      if (!m.alive || m.pow || m.downed) return;
      const d2 = (m.pos.x - vx) ** 2 + (m.pos.z - vz) ** 2;
      if (d2 > 150 * 150) return;
      const saw = this.sees(m.id, att);
      const tx = ax - m.pos.x, tz = az - m.pos.z, td = Math.hypot(tx, tz) || 1;
      const sx = ax - vx, sz = az - vz, sd = Math.hypot(sx, sz) || 1;
      const cos = (tx * sx + tz * sz) / (td * sd);
      const optics = Math.min(1, ((ROLE_OPTICS[m.role] || 1) - 1) * 2 + (m.vehicle ? 0.8 : 0));
      const smk = smoke && smoke.blocks(m.pos.x, m.pos.y + 1.5, m.pos.z, ax, attacker.pos.y + 1.2, az, g.time) ? 1 : 0;
      attribution(saw, optics, flash && td < 500, cos, relay, smk, AT2);
      if (AT2[0] > best) { best = AT2[0]; method = AT2[1]; }
    };
    if (squad) for (let i = 0; i < squad.count; i++) consider(g.soldiers[squad.members[i]]);
    out[0] = best; out[1] = method;
    if (method === Attrib.NONE) return -1;
    // A flash alone points at a firing position, not a face: anyone of theirs standing in the same window is as
    // likely to be blamed.
    if (method === Attrib.SIGNATURE && attacker.kind === 'soldier') {
      let alt = -1, n = 0;
      for (const e of g.soldiers) {
        if (e === attacker || !e.alive || e.team !== attacker.team || (e.pos.x - ax) ** 2 + (e.pos.z - az) ** 2 > 25) continue;
        n++; if (hash01(att + n, Math.floor(g.time)) < 0.5) alt = e.id;
      }
      if (alt >= 0) { this.stats.misattributed++; return alt; }
    }
    return att;
  }

  /** Notoriety of an enemy with a side: the observed reputation all of that side's squads hold for him. */
  notoriety(team, enemy) {
    let n = 0;
    for (const q of this.fo.squads) {
      if (q.team !== team || q.id >= MAX_SQUADS) continue;
      const b = q.id * REP_K;
      for (let i = b; i < b + REP_K; i++) if (this.repId[i] === enemy) n += this.rep[i];
    }
    return n;
  }

  addRep(qid, enemy, gain, time) {
    if (qid < 0 || qid >= MAX_SQUADS || gain <= 0) return;
    const b = qid * REP_K;
    let k = -1, low = 1e9, lk = b;
    for (let i = b; i < b + REP_K; i++) {
      if (this.repId[i] === enemy) { k = i; break; }
      if (this.rep[i] < low) { low = this.rep[i]; lk = i; }
    }
    if (k < 0) { k = lk; this.repId[k] = enemy; this.rep[k] = 0; }
    this.rep[k] = Math.min(200, this.rep[k] + gain); this.repSeen[k] = time;
    this.stats.repGained += gain;
  }

  /** A soldier was hit: repeated observed hits on a squad from one enemy pin it (+12 per sustained burst). */
  onHit(victim, attacker) {
    if (!attacker || attacker.team === victim.team || !victim.squad) return;
    const q = victim.squad, i = q.id, time = this.fo.game.time;
    if (i >= MAX_SQUADS) return;
    if (this.pinBy[i] === attacker.id && time - this.pinT[i] < 10) this.pinN[i]++;
    else { this.pinBy[i] = attacker.id; this.pinN[i] = 1; }
    this.pinT[i] = time;
    if (this.pinN[i] >= 3) {
      this.pinN[i] = 0;
      const who = this.attribute(victim.team, q, victim.pos.x, victim.pos.z, attacker, BR);
      if (who >= 0) this.addRep(i, who, repGain(RepEvent.PINNING, BR[0]), time);
    }
  }

  /** A soldier died (or a casualty bled out): corpse, attribution, bonds, grief and vengeance. */
  onKill(attacker, victim) {
    const g = this.fo.game, time = g.time, q = victim.squad;
    // Corpse registry (body checks, MM1 capacity).
    const c = this.cN++ % MAX_CORPSES;
    this.cId[c] = victim.id; this.cX[c] = victim.pos.x; this.cZ[c] = victim.pos.z; this.cT[c] = time; this.found[c * 2] = 0; this.found[c * 2 + 1] = 0;
    this.stats.corpses++;
    let who = -1;
    if (attacker && attacker !== victim && attacker.team !== victim.team) {
      who = this.attribute(victim.team, q, victim.pos.x, victim.pos.z, attacker, BR);
      this.stats.attributions[BR[1]]++;
      if (who >= 0 && q && q.id < MAX_SQUADS) {
        // Was he someone's battle buddy / sworn brother in the squad? That kill weighs more.
        let buddy = false;
        for (let i = 0; i < q.count && !buddy; i++) { const m = q.members[i]; if (m !== victim.id) { const t = this.tier(m, victim.id); buddy = t === BondTier.BATTLE_BUDDY || t === BondTier.SWORN; } }
        this.addRep(q.id, who, repGain(buddy ? RepEvent.BUDDY_KILL : RepEvent.ALLY_KILL, BR[0]), time);
      } else if (q && q.id < MAX_SQUADS) {
        // Nobody saw who: only the direction the fire came from.
        this.stats.unattributed++;
        this.dangerYaw[q.id] = Math.atan2(attacker.pos.x - victim.pos.x, attacker.pos.z - victim.pos.z); this.dangerT[q.id] = time;
      }
      this.cKiller[c] = who;
      // The enemy who killed a man about to finish one of ours who was down: a life debt.
      if (victim.team !== attacker.team) for (const d of g.soldiers) {
        if (d.downed && d.alive && d.team === attacker.team && (d.pos.x - victim.pos.x) ** 2 + (d.pos.z - victim.pos.z) ** 2 < 15 * 15 &&
          (d.pos.x - attacker.pos.x) ** 2 + (d.pos.z - attacker.pos.z) ** 2 < 35 * 35) this.event(d.id, attacker.id, BondEvent.SAVED_ME, 1);
      }
    }
    if (!q) return;
    // Close friends who saw it happen: vengeance or grief.
    for (let i = 0; i < q.count; i++) {
      const m = g.soldiers[q.members[i]];
      if (m === victim || !m.alive || m.isPlayer || m.pow || m.downed) continue;
      const t = this.tier(m.id, victim.id);
      if (t !== BondTier.BATTLE_BUDDY && t !== BondTier.SWORN) continue;
      const d2 = (m.pos.x - victim.pos.x) ** 2 + (m.pos.z - victim.pos.z) ** 2;
      if (d2 > 45 * 45 || !g.physics.losClear(m.pos.x, m.pos.y + 1.5, m.pos.z, victim.pos.x, victim.pos.y + 0.8, victim.pos.z)) continue;
      this.found[c * 2 + m.team] = 1;
      this.bereave(m, t, who, time, victim);
    }
  }

  /** Vengeance (bold, killer known) or grief (shaken / exhausted) — offered as a duty, weighed by his own brain. */
  bereave(m, tier, killer, time, victim = null) {
    const FO = this.fo, g = FO.game, morale = m.squad ? FO.morale[m.squad.id] : 0.6;
    bereavement(tier, this.temper[m.id], morale, m.health / 100, killer >= 0, hash01(m.id, Math.floor(time)), BR);
    if (BR[0] === 1) {
      const S = g.soldiers.length, k = killer < S ? g.soldiers[killer] : g.vehicles.list[killer - S];
      if (!k || !k.alive) return;
      this.stats.vengeance++;
      m.vengeTarget = killer;
      if (m.squad) this.addRep(m.squad.id, killer, 20, time);
      FO.duty.offer(m.id, Duty.VENGEANCE, k.pos.x, k.pos.z, 0.9, time + BR[1], 1, 1, 0.9, 1, m.rifle.ammo + m.rifle.reserve > 0 ? 1 : 0, killer);
      FO.duty.sprint[m.id] = 1; FO.duty.stance[m.id] = 0; FO.duty.fire[m.id] = 1; FO.duty.r[m.id] = 12;
      if (victim && g.radioDialogue && g.radioDialogue.talk) g.radioDialogue.talk.venge(m, victim);
      this.note(`${m.callsign} ${m.name || m.id}: vengeance for a fallen ${BOND_TIER_NAMES[tier]} (${BR[1].toFixed(0)} s)`);
    } else if (BR[0] === 2) {
      this.stats.grief++;
      const cp = m.squad ? FO._coverPoint(m.pos.x, m.pos.z, m.squad) : null;
      const x = cp ? cp.x : m.pos.x, z = cp ? cp.z : m.pos.z;
      FO.duty.offer(m.id, Duty.GRIEF, x, z, 0.88, time + BR[1], 1, 1, 0.9, 1, 1, -1);
      FO.duty.stance[m.id] = 1; FO.duty.fire[m.id] = 0; FO.duty.sprint[m.id] = 1; FO.duty.r[m.id] = 2;
      this.note(`${m.callsign} ${m.name || m.id}: grief and shock over a fallen ${BOND_TIER_NAMES[tier]} (${BR[1].toFixed(0)} s)`);
    }
  }

  /** Friends who come across the body later (within 10 m) react the same way (BODY_CHECK). */
  bodyChecks(time) {
    const g = this.fo.game;
    const n = Math.min(this.cN, MAX_CORPSES);
    for (let c = 0; c < n; c++) {
      if (this.cId[c] < 0 || time - this.cT[c] > 240) continue;
      const v = g.soldiers[this.cId[c]];
      if (this.found[c * 2 + v.team]) continue;
      if (v.alive) { this.cId[c] = -1; continue; } // already back in the fight (respawned)
      const b = v.id * BOND_SLOTS;
      for (let k = b; k < b + BOND_SLOTS; k++) {
        const mid = this.mate[k];
        if (mid < 0) continue;
        const m = g.soldiers[mid];
        if (!m.alive || m.isPlayer || m.vehicle || m.team !== v.team) continue;
        if ((m.pos.x - this.cX[c]) ** 2 + (m.pos.z - this.cZ[c]) ** 2 > 100) continue;
        const t = this.tier(mid, v.id);
        if (t !== BondTier.BATTLE_BUDDY && t !== BondTier.SWORN) continue;
        this.found[c * 2 + v.team] = 1; this.stats.bodyChecks++;
        this.bereave(m, t, this.cKiller[c], time);
        break;
      }
    }
  }

  /** A vehicle was destroyed: squads of its side near it that saw the shooter remember him (+35). */
  onVehicleKill(v, attacker) {
    if (!attacker || attacker.team === v.team || !this.fo.game.ai) return;
    const time = this.fo.game.time;
    for (const q of this.fo.squads) {
      if (q.team !== v.team || q.alive === 0 || q.id >= MAX_SQUADS || (q.cx - v.pos.x) ** 2 + (q.cz - v.pos.z) ** 2 > 200 * 200) continue;
      const who = this.attribute(q.team, q, v.pos.x, v.pos.z, attacker, BR);
      if (who >= 0) this.addRep(q.id, who, repGain(RepEvent.VEHICLE_KILL, BR[0]), time);
    }
  }

  /**
   * Reputation upkeep (1 Hz per squad): an enemy in sight of any member keeps his reputation fresh; out of sight
   * for 45 s it decays. The highest at 75+ is the squad's Nemesis, and the squad weighs (Q1–Q6) what to do about
   * him while he hides: a fire mission (red smoke mark), a white smoke screen across his lane, or its marksmen /
   * snipers / AT gunners watching his last known position. No wallhacks: only his observed LKP is used.
   */
  reputationTick(q, time) {
    if (q.id >= MAX_SQUADS) return;
    const g = this.fo.game, S = g.soldiers.length, b = q.id * REP_K;
    let nem = -1, top = NEMESIS_REP - 1e-3;
    for (let k = b; k < b + REP_K; k++) {
      const e = this.repId[k];
      if (e < 0) continue;
      const ent = e < S ? g.soldiers[e] : g.vehicles.list[e - S];
      if (!ent || !ent.alive) { this.repId[k] = -1; this.rep[k] = 0; continue; }
      let seen = false;
      for (let i = 0; i < q.count && !seen; i++) if (this.sees(q.members[i], e)) seen = true;
      if (seen) this.repSeen[k] = time;
      else if (time - this.repSeen[k] > REP_MEMORY) { this.rep[k] -= REP_DECAY; if (this.rep[k] <= 0) { this.repId[k] = -1; this.rep[k] = 0; continue; } }
      if (this.rep[k] > top) { top = this.rep[k]; nem = e; }
    }
    if (nem >= 0 && q.nemesis !== nem) { this.stats.nemeses++; this.note(`squad ${q.id} (${q.team ? 'T' : 'P'}): Nemesis is ${nem < S ? (g.soldiers[nem].callsign + ' ' + nem) : g.vehicles.list[nem - S].def.label} (observed reputation ${top.toFixed(0)})`); }
    q.nemesis = nem;
    if (nem < 0 || time < this.nemesisAt[q.id]) return;
    // His last known position, from what the squad has actually seen (perception memory).
    const mem = g.ai.engine.memory;
    let lx = 0, lz = 0, lt = -1e9, visible = false;
    for (let i = 0; i < q.count; i++) {
      const k = mem.find(q.members[i], nem);
      if (k < 0) continue;
      if (mem.flags[k] & PF.VISIBLE) visible = true;
      if (mem.lkpT[k] > lt) { lt = mem.lkpT[k]; lx = mem.lkpX[k]; lz = mem.lkpZ[k]; }
    }
    if (visible || time - lt > 40) return;
    this.nemesisAt[q.id] = time + 20;
    const leader = q.leader >= 0 ? g.soldiers[q.leader] : null;
    if (!leader || !leader.alive || leader.vehicle) return;
    const dist = Math.hypot(lx - q.cx, lz - q.cz), radio = g.ai.radio;
    const D = this.D.begin(q.id + 5000, time, 0.5, q.suppressionAvg);
    D.propose(NEM.FIRE, dist > 90 ? 0.8 : 0.2);
    D.propose(NEM.SMOKE, dist < 220 ? 0.6 + 0.3 * q.suppressionAvg : 0.1);
    D.propose(NEM.OVERWATCH, 0.55);
    D.propose(NEM.KEEP, 0.15);
    let pick = -1;
    for (let o = D.next(); o >= 0; o = D.next()) {
      let r = 1;
      if (o === NEM.FIRE) r = D.check(true, dist > 60, 0.8, (radio.capacity[q.team * 9 + RadioType.FIRE_MISSION] | 0) > 0 || !radio.capacityKnown, time >= q.nextFireMission);
      else if (o === NEM.SMOKE) r = D.check(true, q.suppressionAvg > 0.15 || dist < 150, 0.7, dist < 250, (g.ai.st.smokeReadyAt[leader.id] || 0) <= time);
      else if (o === NEM.OVERWATCH) { let n = 0; for (let i = 0; i < q.count; i++) { const m = g.soldiers[q.members[i]]; if (m.alive && (m.role === 12 || m.role === 9 || m.cls === 2)) n++; } r = D.check(true, 1, 0.7, 1, n > 0); }
      else r = D.check(true, 1, 1, 1, 1);
      if (r === 0) { pick = D.choose(o); break; }
    }
    if (pick < 0) { D.none(); return; }
    this.stats.nemesisActions[pick]++;
    const y = g.map.terrain.height(lx, lz);
    if (pick === NEM.FIRE) {
      const m = radio.publish(RadioType.FIRE_MISSION, q.team, leader.id, q.id, lx, y, lz, nem, 3, time, 0, false);
      if (m) { q.nextFireMission = time + 25; this.fo.signals.smoke(leader, lx, lz, 'red'); }
    } else if (pick === NEM.SMOKE) {
      // Across his firing lane, a third of the way from us.
      const sx = q.cx + (lx - q.cx) * 0.35, sz = q.cz + (lz - q.cz) * 0.35;
      this.fo.signals.smoke(leader, sx, sz, 'white');
      g.ai.st.smokeReadyAt[leader.id] = time + 30;
    } else if (pick === NEM.OVERWATCH) {
      for (let i = 0; i < q.count; i++) {
        const m = g.soldiers[q.members[i]];
        if (!m.alive || m.vehicle || m.isPlayer || !(m.role === 12 || m.role === 9 || m.cls === 2)) continue;
        this.fo.duty.offer(m.id, Duty.OVERWATCH, m.pos.x, m.pos.z, 0.7, time + 18, 1, 1, 0.8, 1, 1, nem);
        this.fo.duty.look[m.id] = Math.atan2(lx - m.pos.x, lz - m.pos.z); this.fo.duty.stance[m.id] = 1; this.fo.duty.r[m.id] = 4;
      }
    }
    this.note(`squad ${q.id}: Nemesis out of sight ${(time - lt).toFixed(0)} s — ${NEM_NAMES[pick]}`);
  }

  report() {
    return { tiers: Object.fromEntries(BOND_TIER_NAMES.map((n, i) => [n, this.stats.tiers[i]])), attributions: Object.fromEntries(ATTRIB_NAMES.map((n, i) => [n, this.stats.attributions[i]])),
      repGained: +this.stats.repGained.toFixed(0), unattributed: this.stats.unattributed, misattributed: this.stats.misattributed, nemeses: this.stats.nemeses,
      nemesisActions: Object.fromEntries(NEM_NAMES.map((n, i) => [n, this.stats.nemesisActions[i]])), vengeance: this.stats.vengeance, grief: this.stats.grief,
      bodyChecks: this.stats.bodyChecks, pairings: this.stats.pairings, swornHeld: this.stats.swornHeld, events: this.stats.events, log: this.log.slice(-8) };
  }
}
