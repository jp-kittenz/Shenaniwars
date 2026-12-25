/**
 * Air operations ledger (`game.airLedger`): measures whether air activity WORKED, not only whether it happened.
 * Identical bookkeeping for both sides; read by tools/air-audit.mjs and the debug overlay.
 *
 *  - Missile engagements against aircraft: every air-target missile from launch to its end — hit (proximity fuze on
 *    its target), or defeated, and how (motor stall / energy, seeker gimbal broken by a turn, flares, chaff, notch,
 *    ground clutter, timed out) — by launcher class (SAM, SPAAG, AAM, MANPADS) and whether the target was flying
 *    a missile defence when it ended (`defending`).
 *  - Sorties (jets and helicopters): wheels-up to wheels-down / loss. What it achieved: kills of soldiers, vehicles
 *    and aircraft credited to its crew, ordnance released. A productive sortie achieved at least one kill; a
 *    returned sortie landed again.
 *  - Landing circuits: time from joining a runway pattern to touchdown; circuits flown longer than 3 min (circling);
 *    go-arounds; abandoned approaches.
 *  - Taxi: most aircraft of one side moving on the ground at once; stand-to-airborne times.
 *  - Dogfights: two opposing aircraft airborne within 3 km with one of them manoeuvring on the other (BFM); its
 *    duration, the missiles and gun bursts it saw, and how it ended. One that lasts 20 s or more counts as real.
 *  - Ground mobility: kilometres driven by AI ground vehicles and stuck events (the pilot's progress check), so
 *    stuck events per 100 km can be tracked toward zero.
 * Sampling runs at 2 Hz; per-event hooks are called by combat.js / vehicle-pilot.js.
 */
const OUT = ['hit', 'stall', 'gimbal', 'flares', 'chaff', 'notch', 'clutter', 'expired', 'ground', 'lostTarget'];

export class AirLedger {
  constructor(game) {
    this.game = game;
    this.t = 0;
    /** Missile engagements: [class][outcome] counts. */
    this.missiles = {};
    this.engSamples = [];
    this.losses = [];
    this.missilesDef = { defending: 0, notDefending: 0, defendedDefeated: 0, undefendedDefeated: 0 };
    /** Sortie records (closed) and the open one per aircraft id. */
    this.sorties = [];
    this.open = new Map();
    /** Landing circuits. */
    this.circuits = { started: 0, landed: 0, circling: 0, goArounds: 0, abandoned: 0, sumTime: 0, maxTime: 0 };
    this._circ = new Map();
    /** Taxi. */
    this.taxi = { maxMoving: [0, 0], samples: 0, conflicts: 0, standToAir: [], exitsSameMinute: 0 };
    this.heliOnMove = { samples: 0, where: [] };
    this._leftStand = new Map();
    /** Dogfights. */
    this.fights = [];
    this._fight = new Map();
    /** Ground mobility. */
    this.ground = { km: 0, stuck: 0, byCause: {} };
    this._odo = new Map();
    this._stuckSeen = new Map();
    this._orbSeen = new Map();
    game.bus.on('kill', (att, vic) => this._credit(att, vic && vic.isAircraft ? 'air' : 'soldier'));
    game.bus.on('vehicle:destroyed', (v, att) => {
      if (v.isAircraft) v._killedBy = att ? (att.vehicle ? att.vehicle.def.type : att.def ? att.def.type : att.name || 'infantry') : 'none';
      this._credit(att, v.isAircraft ? 'air' : 'vehicle');
    });
  }

  // ------------------------------------------------------------------ hooks

  /** combat._launch: an air-target missile left the rail toward aircraft `t`. */
  missileLaunch(p, shooter, t) {
    if (!t || !t.isAircraft) return;
    const sv = shooter && shooter.vehicle;
    const cls = sv ? (sv.isAircraft ? 'AAM' : sv.def.role === 'aa' && sv.def.type === 'spaag' ? 'SPAAG' : 'SAM') : 'MANPADS';
    p._eng = cls; p._engT = t; p._defLog = null;
    p._r0 = Math.round(Math.hypot(t.pos.x - p.pos.x, t.pos.y - p.pos.y, t.pos.z - p.pos.z)); p._fl0 = t.flares;
    const S = this._sortieOf(sv);
    if (S) S.ordnance++;
    const F = this._fight.get(pairKey(sv, t));
    if (F) F.missiles++;
  }

  /** combat.update: the missile is gone. */
  missileEnd(p) {
    if (!p._eng) return;
    const t = p._engT;
    let out;
    if (p.proxHit && p.proxHit === t) out = 'hit';
    else if (p.lostWhy) out = p.lostWhy;
    else if (p.stalled) out = 'stall';
    else if (!p.target) out = 'lostTarget';
    else out = p.life <= 0 ? 'expired' : 'ground';
    const M = this.missiles[p._eng] || (this.missiles[p._eng] = { launched: 0 });
    M.launched++; M[out] = (M[out] || 0) + 1;
    // Defended: the target's pilot ran a missile defence against this missile (maws.js logs it on the missile).
    const def = !!p._defLog;
    const D = this.missilesDef;
    if (this.engSamples.length < 60 && t) this.engSamples.push(`${p._eng}>${t.def.type} r0=${p._r0} ${out} age=${p.age.toFixed(1)} fl=${(p._fl0 ?? 0) - (t.flares ?? 0)} ${p._defLog ? p._defLog.join(',') : 'nodef'}`);
    if (def) { D.defending++; if (out !== 'hit') D.defendedDefeated++; }
    else { D.notDefending++; if (out !== 'hit') D.undefendedDefeated++; }
    p._eng = null; p._engT = null;
  }

  /** Any shot from an aircraft (ordnance / gun bursts in a dogfight). */
  shot(v, def) {
    if (!v || !v.isAircraft) return;
    const S = this._sortieOf(v);
    if (S && (def.type !== 'hitscan' || (S.bursts++ & 7) === 0)) S.ordnance += def.type === 'hitscan' ? 0 : 1;
  }

  /** vehicle-pilot: a runway landing approach went round. */
  goAround() { this.circuits.goArounds++; }

  // ------------------------------------------------------------------ sampling

  update(dt) {
    this.t += dt;
    if (this.t < 0.5) return;
    const step = this.t; this.t = 0;
    const g = this.game, time = g.time, list = g.vehicles.list;
    const moving = [0, 0];
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.isAircraft) this._sampleAir(v, time, moving);
      else if (v.def.kind === 'ground' && v.alive && !v.def.static && !v.cargoOf && v.driver && v.driver.ai) this._sampleGround(v);
    }
    for (let k = 0; k < 2; k++) if (moving[k] > this.taxi.maxMoving[k]) this.taxi.maxMoving[k] = moving[k];
    this.taxi.samples++;
    this._fights(time, step);
  }

  _sampleAir(v, time, moving) {
    const a = v.driver && v.driver.ai;
    const up = v.alive && v.grounded === 0 && v.altitude > 6;
    let S = this.open.get(v.id);
    if (up && !S && v.alive) {
      S = { id: v.id, type: v.def.type, kind: v.def.kind, team: v.team, t0: time, t1: 0, kills: { soldier: 0, vehicle: 0, air: 0 }, ordnance: 0, bursts: 0, end: '', maxAlt: 0, pax: paxOf(v), delivered: 0 };
      this.open.set(v.id, S);
      const ls = this._leftStand.get(v.id);
      if (ls !== undefined) { this.taxi.standToAir.push(Math.round(time - ls)); this._leftStand.delete(v.id); }
    }
    if (S) {
      if (v.altitude > S.maxAlt) S.maxAlt = v.altitude;
      if (a && v.alive) {
        S.ph = a.landRw ? 'land-' + (a.landPhase || 'pattern') : a.climbOut ? 'climb' : a.mdef && a.mdef.mode ? 'def-' + a.mdef.mode : a.jetMode === 1 ? 'cas-' + (a.cas ? a.cas.stage : '?') : a.jetMode === 2 ? 'leg' : a.jetMode === 3 ? 'wing' : v.def.kind === 'heli' ? 'heli' : a.target && a.target.isAircraft ? 'a2a' : 'patrol';
        S.alt = Math.round(v.altitude); S.x = Math.round(v.pos.x); S.z = Math.round(v.pos.z);
      }
      // Troops off (fast-rope, landing, jump) away from its own base: a delivery.
      const px = paxOf(v);
      if (px < S.pax) { if ((v.pos.x - v.spawn.x) ** 2 + (v.pos.z - v.spawn.z) ** 2 > 300 * 300) S.delivered += S.pax - px; }
      S.pax = px;
      if (!v.alive) this._close(v, S, 'lost', time);
      else if (!up && (v.grounded > 0 || (v.def.kind === 'heli' && v.altitude < 1.5)) && Math.abs(v.speed) < 8) this._close(v, S, 'landed', time);
    }
    if (!v.alive) { this._circ.delete(v.id); return; }
    // Helicopters sitting on a runway or taxiway (movement areas are for aircraft on the move, not parking).
    if (v.def.kind === 'heli' && v.altitude < 3 && Math.abs(v.speed) < 1 && this._onMovementArea(v)) {
      this.heliOnMove.samples++;
      if (this.heliOnMove.where.length < 12 && !this.heliOnMove.where.some((w) => w.id === v.id)) this.heliOnMove.where.push({ id: v.id, type: v.def.type, x: Math.round(v.pos.x), z: Math.round(v.pos.z), t: Math.round(time) });
    }
    // Ground movement of jets (taxi), stand departures.
    if (v.def.kind === 'jet' && v.grounded > 0) {
      if (Math.abs(v.speed) > 1 && Math.abs(v.speed) < 15) moving[v.team]++;
      const far = (v.pos.x - v.spawn.x) ** 2 + (v.pos.z - v.spawn.z) ** 2 > 400;
      if (far && !this._leftStand.has(v.id) && !this.open.has(v.id) && !(a && a.landRw)) this._leftStand.set(v.id, time);
      if (a && a.gBlockT > 20 && !a._gbCounted) { a._gbCounted = true; this.taxi.conflicts++; } else if (a && !(a.gBlockT > 1)) a._gbCounted = false;
    }
    // Landing circuits.
    const inPattern = !!(a && a.landRw && up);
    let C = this._circ.get(v.id);
    if (inPattern && !C) { C = { t0: time, flagged: false }; this._circ.set(v.id, C); this.circuits.started++; }
    if (C) {
      const dtc = time - C.t0;
      if (!C.flagged && dtc > 180 && inPattern) { C.flagged = true; this.circuits.circling++; }
      // (the flare below 6 m, before the wheels touch, is still the approach — not an abandoned circuit)
      const flaring = v.alive && a && a.landRw && v.grounded === 0 && v.altitude <= 6;
      if (!inPattern && !flaring) {
        if (v.grounded > 0 || (a && a.landRw && (a.landPhase === 'roll' || a.landPhase === 'taxi'))) { this.circuits.landed++; this.circuits.sumTime += dtc; if (dtc > this.circuits.maxTime) this.circuits.maxTime = dtc; }
        else this.circuits.abandoned++;
        this._circ.delete(v.id);
      }
    }
  }

  /** On a runway strip, or within 9 m of a taxiway leg of the airfield graph (not the stand / door legs). */
  _onMovementArea(v) {
    const rws = this.game.map.runways || [];
    for (let k = 0, rwList = rws; k < rwList.length; k++) { const rw = rwList[k];
      const al = (v.pos.x - rw.x0) * rw.dx + (v.pos.z - rw.z0) * rw.dz, la = (v.pos.x - rw.x0) * -rw.dz + (v.pos.z - rw.z0) * rw.dx;
      if (al < -60 || al > rw.len + 60 || Math.abs(la) > 260) continue;
      if (al > -10 && al < rw.len + 10 && Math.abs(la) < 22) return true;
      const G = (rw.base || rw).graph;
      if (!G) continue;
      for (const [i, j] of G.edges) {
        const A = G.nodes[i], B = G.nodes[j];
        if (!A || !B || A.kind === 'stand' || B.kind === 'stand' || A.kind === 'door' || B.kind === 'door') continue;
        const ex = B.x - A.x, ez = B.z - A.z, L2 = ex * ex + ez * ez || 1;
        const u = Math.max(0, Math.min(1, ((v.pos.x - A.x) * ex + (v.pos.z - A.z) * ez) / L2));
        if (Math.hypot(A.x + ex * u - v.pos.x, A.z + ez * u - v.pos.z) < 9) return true;
      }
    }
    return false;
  }

  _close(v, S, end, time) {
    S.end = end; S.t1 = time;
    if (end === 'lost' && this.losses.length < 60) {
      const AS = this.game.airspace;
      let sam = 1e9;
      for (const o of this.game.vehicles.list) if (o.alive && o.team !== S.team && (o.def.type === 'sam' || o.def.type === 'spaag')) sam = Math.min(sam, Math.hypot(o.pos.x - S.x, o.pos.z - S.z));
      this.losses.push(`${S.type} ${S.ph} alt${S.alt} after${Math.round(time - S.t0)}s known${AS ? AS.threatAt(S.team, S.x, S.z).toFixed(1) : '-'} nearestAD${Math.round(sam)}m by:${v._killedBy || '?'}`);
    }
    this.open.delete(v.id);
    this.sorties.push(S);
  }

  _sampleGround(v) {
    let O = this._odo.get(v.id);
    if (!O) { O = { x: v.pos.x, z: v.pos.z }; this._odo.set(v.id, O); }
    const d = Math.hypot(v.pos.x - O.x, v.pos.z - O.z);
    if (d < 60) this.ground.km += d / 1000; // (a respawn / teleport is not driving)
    O.x = v.pos.x; O.z = v.pos.z;
    const a = v.driver.ai, seen = this._stuckSeen.get(v.id) || 0, st = a.stuckEvents | 0;
    if (st > seen) {
      this.ground.stuck += st - seen;
      const cause = a.lastStuckCause || 'unknown';
      this.ground.byCause[cause] = (this.ground.byCause[cause] || 0) + (st - seen);
    }
    this._stuckSeen.set(v.id, st);
    const ob = a.orbits | 0, ob0 = this._orbSeen.get(v.id) || 0;
    if (ob > ob0) this.ground.orbits = (this.ground.orbits || 0) + ob - ob0;
    this._orbSeen.set(v.id, ob);
  }

  /** Dogfight detection over opposing airborne aircraft pairs. */
  _fights(time, step) {
    const list = this.game.vehicles.list, live = this._fight;
    for (const F of live.values()) F.seen = false;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.isAircraft || !v.alive || v.grounded > 0 || v.altitude < 15) continue;
      const a = v.driver && v.driver.ai, t = a && a.target;
      if (!t || !t.isAircraft || !t.alive || t.team === v.team || t.grounded > 0) continue;
      const d = Math.hypot(t.pos.x - v.pos.x, t.pos.y - v.pos.y, t.pos.z - v.pos.z);
      if (d > 3000) continue;
      const k = pairKey(v, t);
      let F = live.get(k);
      if (!F) { F = { a: v.def.type, b: t.def.type, t0: time, dur: 0, missiles: 0, minD: d, modes: new Set(), end: '' }; live.set(k, F); }
      F.seen = true; F.dur = time - F.t0; if (d < F.minD) F.minD = d;
      if (a.bfmMode !== undefined) F.modes.add(a.bfmMode);
      if (a.mdef && a.mdef.mode) F.modes.add('def' + a.mdef.mode);
      F._v = v; F._t = t;
    }
    for (const [k, F] of live) {
      if (F.seen) continue;
      F.end = F._v && !F._v.alive ? 'aKilled' : F._t && !F._t.alive ? 'bKilled' : 'separated';
      F.modes = [...F.modes];
      this.fights.push(F);
      live.delete(k);
    }
  }

  // ------------------------------------------------------------------ credit

  _sortieOf(v) { return v && v.isAircraft ? this.open.get(v.id) || null : null; }

  _credit(att, kind) {
    if (!att) return;
    const v = att.vehicle || (att.isAircraft ? att : null);
    const S = this._sortieOf(v);
    if (S) S.kills[kind]++;
  }

  // ------------------------------------------------------------------ report

  report() {
    const all = this.sorties.concat([...this.open.values()].map((S) => ({ ...S, end: 'airborne' })));
    const by = (kind) => {
      const L = all.filter((S) => S.kind === kind), n = L.length || 1;
      const productive = L.filter((S) => S.kills.soldier + S.kills.vehicle + S.kills.air > 0 || S.delivered > 0).length;
      const sum = (f) => L.reduce((s, S) => s + f(S), 0);
      return {
        sorties: L.length, perTeam: [0, 1].map((t) => L.filter((S) => S.team === t).length),
        productive, productivePct: Math.round((productive / n) * 100),
        landed: L.filter((S) => S.end === 'landed').length, lost: L.filter((S) => S.end === 'lost').length, airborne: L.filter((S) => S.end === 'airborne').length,
        kills: { soldier: sum((S) => S.kills.soldier), vehicle: sum((S) => S.kills.vehicle), air: sum((S) => S.kills.air) },
        ordnance: sum((S) => S.ordnance), troopsDelivered: sum((S) => S.delivered || 0),
        meanMin: +((sum((S) => (S.t1 || this.game.time) - S.t0) / n) / 60).toFixed(1),
      };
    };
    const M = {};
    let launched = 0, hits = 0;
    for (const [c, m] of Object.entries(this.missiles)) { M[c] = { ...m, pk: m.launched ? +((m.hit || 0) / m.launched).toFixed(2) : 0 }; launched += m.launched; hits += m.hit || 0; }
    const D = this.missilesDef;
    const fights = this.fights.concat([...this._fight.values()].map((F) => ({ ...F, modes: [...F.modes], end: 'ongoing' })));
    const real = fights.filter((F) => F.dur >= 20);
    return {
      jets: by('jet'), helis: by('heli'),
      missiles: { byClass: M, launched, hits, pk: launched ? +(hits / launched).toFixed(2) : 0,
        defendedPk: D.defending ? +(1 - D.defendedDefeated / D.defending).toFixed(2) : null,
        undefendedPk: D.notDefending ? +(1 - D.undefendedDefeated / D.notDefending).toFixed(2) : null, defended: D.defending, undefended: D.notDefending },
      circuits: { ...this.circuits, meanTime: this.circuits.landed ? Math.round(this.circuits.sumTime / this.circuits.landed) : 0, maxTime: Math.round(this.circuits.maxTime) },
      taxi: { maxMoving: this.taxi.maxMoving, conflicts: this.taxi.conflicts, standToAirS: this.taxi.standToAir.slice(0, 30) },
      engagements: this.engSamples, losses: this.losses,
      airspace: this.game.airspace ? this.game.airspace.report() : null,
      sead: (() => {
        const cs = this.game.combat.stats || {}, os = (this.game.ai && this.game.ai.orchestrator && this.game.ai.orchestrator.stats) || {};
        return { runs: os.armRuns || 0, shots: cs.armShots || 0, hits: cs.armHits || 0, wentDark: os.armDark || 0, armLostEmitter: cs.armDark || 0 };
      })(),
      heliOnMovementArea: { seconds: this.heliOnMove.samples * 0.5, where: this.heliOnMove.where },
      dogfights: { all: fights.length, real: real.length, longest: Math.round(Math.max(0, ...fights.map((F) => F.dur))), withMissiles: fights.filter((F) => F.missiles > 0).length,
        endings: real.reduce((o, F) => { o[F.end] = (o[F.end] || 0) + 1; return o; }, {}), sample: real.slice(0, 6).map((F) => `${F.a} v ${F.b} ${Math.round(F.dur)}s min${Math.round(F.minD)}m msl${F.missiles} ${F.end} [${F.modes.join(',')}]`) },
      ground: { km: +this.ground.km.toFixed(1), stuck: this.ground.stuck, per100km: this.ground.km > 0 ? +((this.ground.stuck / this.ground.km) * 100).toFixed(1) : 0, byCause: this.ground.byCause, orbits: this.ground.orbits || 0 },
    };
  }
}

function pairKey(a, b) { if (!a || !b) return -1; return a.id < b.id ? a.id * 4096 + b.id : b.id * 4096 + a.id; }
export const MISSILE_OUTCOMES = OUT;

/** Occupants other than the pilot. */
function paxOf(v) { let n = 0; for (let i = 1; i < v.seats.length; i++) if (v.seats[i]) n++; return n; }
