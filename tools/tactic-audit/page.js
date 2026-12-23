// Runs in the page beside the game (audit build only): sets up an arena, steps the real simulation with nothing drawn, and
// writes down what happens. It reads the game and wraps a few of its methods to listen; it changes no decision.
import { ARCHETYPE_OF, Archetype } from '../../src/ai/types.ts';
import { ARENAS } from './arenas.js';

const nameOf = Object.fromEntries(Object.entries(Archetype).map(([k, v]) => [v, k]));
export const EVERY = 0.2, SF = 9, VF = 11;
const b64 = (a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };

window.TA = {
  /** No picture: everything that only draws, sounds or shows is left out. */
  quiet() {
    const g = window.__game, no = () => {};
    g.stop(); window.requestAnimationFrame = () => 0;
    g.render.render = no; g._menuCamera = no;
    for (const k of ['chunks', 'water', 'soldierRenderer', 'particles', 'rocketFX', 'flashlights', 'vehicleSignals', 'atmosphere', 'audio', 'soundscape', 'hud', 'conditionHud', 'traumaFx', 'optics', 'shipLights']) if (g[k] && g[k].update) g[k].update = no;
    g.audio.ambient = no; g.audio.setListener = no; g.audio.play = no; g.water.interact = no; g.ships.render = no; g.shipCrew.render = no; g.navalWeapons.render = no; g.shipLights.render = no;
    // Smoke and sparks throw their own dice: how many puffs there are depends on the device, and the battle must not.
    let fx = 12345; const own = () => { fx = (Math.imul(fx, 1103515245) + 12345) & 0x7fffffff; return fx / 0x7fffffff; };
    for (const o of [g.rocketFX, g.particles]) for (const k of Object.getOwnPropertyNames(Object.getPrototypeOf(o))) {
      const f = o[k]; if (k === 'constructor' || typeof f !== 'function') continue;
      o[k] = function (...a) { const dice = Math.random; Math.random = own; try { return f.apply(this, a); } finally { Math.random = dice; } };
    }
    // The path finder and others work to a time budget: with a clock that stands still within a step the same seed gives
    // the same battle on any computer.
    let clock = 1e6; performance.now = () => clock; this.tick = (ms) => { clock += ms; };
  },

  /** Puts the arena's forces on the ground, and nobody else. */
  stage(name) {
    const g = window.__game, A = ARENAS[name], T = g.map.terrain;
    g.spawnSoldier = () => {};                       // (nobody comes back: a short, closed fight)
    for (const s of g.soldiers) { if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.respawnTimer = 1e9; }
    g.ships.update = g.ships.fixedUpdate = g.shipCrew.update = g.navalWeapons.update = g.navalAir.update = g.navalAir.fixedUpdate = g.navalAI.update = g.craftOps.update = g.shipRaids.update = g.dockOps.update = g.coastal.update = () => {};
    g.hospital.update = () => {};
    const put = (s, x, z, yaw) => {
      for (let k = 0; k < 20 && g.nav.blocked(x, z); k++) { x += (Math.random() - 0.5) * 4; z += (Math.random() - 0.5) * 4; }
      s.spawn(x, T.height(x, z), z, yaw); s.downed = false; s.pow = 0; s.everSpawned = true; if (s.ai) s.ai.reset(); g.bus.emit('spawn', s);
    };
    const used = new Set();
    for (let team = 0; team < 2; team++) {
      const yaw = team ? -Math.PI / 2 : Math.PI / 2;
      const squads = g.ai.squads.squads.filter((q) => q.team === team && q.kind === 0 && !q.reserveHeld && q.count >= 5 && !q.sfName);
      A.squads[team].forEach(([x, z], i) => { const q = squads[i]; for (let k = 0; k < q.count; k++) { const s = g.soldiers[q.members[k]]; if (!s.isPlayer) put(s, x + ((k % 3) - 1) * 3, z + (Math.floor(k / 3) - 0.5) * 3, yaw); } });
      const crews = g.soldiers.filter((s) => s.team === team && s.cls === 5 && !s.ncuAmb && !s.ncu && !s.naval && s.ai);
      let c = 0;
      for (const [kind, x, z, riders] of A.vehicles[team]) {
        const v = g.vehicles.list.find((o) => o.alive && !used.has(o.id) && !o.pooled && !o.def.static && o.spawn.team === team && nameOf[ARCHETYPE_OF[o.def.type]] === kind && (!riders || o.def.seats.some((d) => d.role === 'rider')));
        if (!v) { console.warn(`no ${kind} for team ${team}`); continue; }
        used.add(v.id);
        v.body.setTranslation({ x, y: T.height(x, z) + (v.def.ride || 1) + 0.1, z }, true); v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
        v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setAngvel({ x: 0, y: 0, z: 0 }, true); v.teleported();
        v.def.seats.forEach((d, k) => { if (!['driver', 'gunner', 'commander'].includes(d.role) || c >= crews.length) return; const s = crews[c++]; put(s, x + 6, z + 6, yaw); v.enter(s, k); });
      }
    }
    // Everybody else's vehicles stay parked, empty, at the bases.
    if (A.mines) { const M = A.mines, r = (a, b) => a + Math.random() * (b - a); for (let i = 0; i < M.n; i++) { const k = g.fieldOps._layMine(M.team, r(M.x0, M.x1), r(M.z0, M.z1), i % 4 === 0 ? 1 : 0); if (k >= 0 && M.known) g.fieldOps.mknown[k] = 3; } }
    for (const t of A.trenches || []) {
      const q = g.ai.squads.squads.find((o) => o.team === t.team && o.kind === 0 && o.alive >= 0 && !o.reserveHeld), keep = [q.order, q.destX, q.destZ, q.destR, q.held], FO = g.fieldOps, job = FO.job.slice();
      FO._startSite(0, q, t.x, t.z, t.team ? -Math.PI / 2 : Math.PI / 2, g.time);
      const site = FO.sites[FO.sites.length - 1];
      for (let k = 0; k < site.stages; k++) FO._advance(site);
      [q.order, q.destX, q.destZ, q.destR, q.held] = keep; FO.job.set(job);
    }
    g.render.camera.position.set(0, 80, 0);
  },

  /** Starts listening. */
  record() {
    const g = window.__game, ai = g.ai, W = ai.tactics, S = g.soldiers, V = g.vehicles.list, st = ai.st;
    const men = S.filter((s) => !s.ncu && !s.naval && !s.isPlayer).map((s) => s.id), slot = new Int32Array(S.length).fill(-1); men.forEach((id, i) => { slot[id] = i; });
    const R = this.R = { men, slot, shots: new Uint16Array(S.length), vh: new Uint16Array(V.length), vl: new Uint16Array(V.length), ev: null, frames: [], vframes: [], n: 0, next: g.time, slow: g.time, t0: g.time };
    const fresh = () => ({ claims: [], blasts: [], smokes: [], paths: [], ops: [], flags: [], kills: [], strat: [], recon: [] });
    R.ev = fresh(); R.fresh = fresh;
    const T = () => +(g.time - R.t0).toFixed(2);
    // Shots, by man or by vehicle (h: guns and launchers with a bursting round).
    const one = g.combat._fireOne; g.combat._fireOne = function (sh, w, o, d, sp, opts, more) { const ok = one.call(this, sh, w, o, d, sp, opts, more); if (ok) { const v = (opts && opts.vehicle) || (sh && sh.vehicle); if (v) { if (w.def.radius > 0 && !w.def.auto) R.vh[v.id]++; else R.vl[v.id]++; } else if (sh && sh.id >= 0) R.shots[sh.id]++; } return ok; };
    let by = '';
    const boom = g.combat.blast; g.combat.blast = function (x, y, z, r, dmg, sh, cause, fx) { R.ev.blasts.push([T(), Math.round(x), Math.round(z), +r.toFixed(1), sh ? sh.team : -1, sh && sh.vehicle ? (sh.vehicle.isAircraft ? 'air:' : 'veh:') + sh.vehicle.def.type : sh ? 'man' : '', String(cause || by || '')]); return boom.call(this, x, y, z, r, dmg, sh, cause, fx); };
    const ex = g.combat.explode; g.combat.explode = function (x, y, z, def, ...a) { by = def && (def.name || def.id); const r = ex.call(this, x, y, z, def, ...a); by = ''; return r; };
    const sm = ai.smoke.deploy; ai.smoke.deploy = function (x, y, z, r, dur, t, c) { R.ev.smokes.push([T(), Math.round(x), Math.round(z), r, dur]); return sm.call(this, x, y, z, r, dur, t, c); };
    g.bus.on('kill', (a, v) => { if (v && v.pos && slot[v.id] >= 0) R.ev.kills.push([T(), v.id, a ? a.id : -1, v.team, Math.round(v.pos.x), Math.round(v.pos.z)]); });
    // Path requests of men on foot: why (0 first, 1 the goal moved, 2 route walked but not there, 3 next leg), how far it moved, his action, whether he leads.
    const navOf = new Map(); for (const id of men) if (S[id].ai) navOf.set(S[id].ai.nav, id);
    const rq = g.nav.request; g.nav.request = function (nav, sx, sz, tx, tz, veh) {
      const id = navOf.get(nav);
      if (id !== undefined && !veh) { const had = nav.len > 0, moved = had ? Math.hypot(nav.tx - tx, nav.tz - tz) : 0, s = S[id], q = s.squad; R.ev.paths.push([T(), id, !had ? 0 : moved > 3.5 ? 1 : nav.done ? 2 : 3, Math.round(moved * 10) / 10, st.action[id], q && q.leader === id ? 1 : 0, q ? q.id : -1]); }
      return rq.call(this, nav, sx, sz, tx, tz, veh);
    };
    // What the game claims, by squad and by vehicle: its own detector, asked about one squad (vehicle) at a time.
    const marks = W.active, sq = W.squadTactics, ve = W.vehicleTactics, ge = W.geometry, cb = W.creeping, so = W.sosra, mk = W.mark;
    W.squadTactics = function () {
      sq.call(this);
      const keep = marks.slice(), all = ai.squads.squads;
      for (const q of all) { if (!q.alive || q.kind !== 0) continue; marks.fill(0); ai.squads.squads = [q]; sq.call(this); for (let k = 0; k < 50; k++) if (marks[k]) R.ev.claims.push([T(), k % 25, k < 25 ? 0 : 1, 'q', q.id]); }
      ai.squads.squads = all; marks.set(keep);
    };
    W.vehicleTactics = function () {
      ve.call(this);
      const keep = marks.slice(), all = g.vehicles.list;
      for (const v of all) { if (!v.alive || !v.occupied) continue; marks.fill(0); g.vehicles.list = [v]; ve.call(this); for (let k = 0; k < 50; k++) if (marks[k]) R.ev.claims.push([T(), k % 25, k < 25 ? 0 : 1, 'v', v.id]); }
      g.vehicles.list = all; marks.set(keep);
    };
    let who = null, geo = false;
    W.geometry = function (team, time) { geo = true; ge.call(this, team, time); geo = false; R.ev.strat.push([T(), team, this.strategy[team]]); };
    W.creeping = function (team, op, time) { who = ['o', op.id, op.flag]; cb.call(this, team, op, time); who = null; };
    W.sosra = function (team, op, time) { who = ['o', op.id, op.flag]; so.call(this, team, op, time); who = null; };
    W.mark = function (team, k) { if (geo) R.ev.claims.push(who ? [T(), k, team, ...who] : [T(), k, team, 't', team]); mk.call(this, team, k); };
    this.meta = {
      men: men.map((id) => [id, S[id].team, S[id].cls, S[id].role]), vehicles: V.map((v) => [v.id, v.def.type, v.isAircraft ? 1 : 0, +v.def.half[0].toFixed(2), +v.def.half[2].toFixed(2), v.spawn ? v.spawn.team : -1, nameOf[ARCHETYPE_OF[v.def.type]] || '', v.def.name || v.def.key]),
      flags: g.capture.flags.map((f) => [f.name, Math.round(f.x), Math.round(f.z), f.base ? 1 : 0]), every: EVERY, sf: SF, vf: VF,
      buildings: g.map.buildings.filter((b) => b.y > -20 && !b.deck).map((b) => [Math.round(b.x * 10) / 10, Math.round(b.z * 10) / 10, +b.rot.toFixed(3), b.w, b.d]),
      cover: g.map.props.filter((p) => p.alive && ['rock', 'log', 'barrier', 'crate', 'sandbag', 'carwreck', 'truckwreck', 'tankwreck', 'haybale', 'container', 'wall'].includes(p.type)).map((p) => [Math.round(p.x), Math.round(p.z)]),
    };
  },

  works() {
    const g = window.__game, F = g.fieldOps, tr = g.trenches, mines = [], trench = [];
    for (let i = 0; i < F.mineN; i++) if (F.mteam[i] >= 0) mines.push([Math.round(F.mx[i] * 10) / 10, Math.round(F.mz[i] * 10) / 10, F.mteam[i]]);
    for (let i = 0; i < tr.n; i++) trench.push([tr.ax[i], tr.az[i], tr.bx[i], tr.bz[i], tr.team[i]].map((v) => Math.round(v * 10) / 10));
    return { mines, trench };
  },

  _sample() {
    const g = window.__game, R = this.R, st = g.ai.st, S = g.soldiers, V = g.vehicles.list, a = new Int16Array(R.men.length * SF), b = new Int16Array(V.length * VF);
    const c = (v) => Math.max(-32768, Math.min(32767, Math.round(v))), ang = (v) => c(Math.atan2(Math.sin(v), Math.cos(v)) * 10000);
    for (let i = 0; i < R.men.length; i++) {
      const s = S[R.men[i]], o = i * SF, m = s.ai, id = s.id;
      if (!s.alive) { a[o + 7] = -1; a[o + 8] = -1; R.shots[id] = 0; continue; }
      const n = Math.min(120, R.shots[id]), q = s.squad; R.shots[id] = 0;
      a[o] = c(s.pos.x * 10); a[o + 1] = c(s.pos.z * 10); a[o + 2] = ang(s.yaw);
      a[o + 3] = 1 | (s.vehicle ? 2 : 0) | (n ? 4 : 0) | (st.rushing[id] ? 8 : 0) | (m && m.target && m.targetVisible ? 16 : 0) | (s.downed || s.pow ? 32 : 0) | (m && m.hasGoal ? 64 : 0) | (q && q.leader === id ? 128 : 0) | (st.action[id] << 8);
      a[o + 4] = m ? c(m.goalX * 10) : a[o]; a[o + 5] = m ? c(m.goalZ * 10) : a[o + 1];
      a[o + 6] = Math.round(Math.min(1, st.suppression[id]) * 100) | (n << 8);
      a[o + 7] = q ? q.id * 2 + (st.fireteam[id] & 1) : -1; a[o + 8] = s.vehicle ? s.vehicle.id : -1;
    }
    for (let i = 0; i < V.length; i++) {
      const v = V[i], o = i * VF, man = g.ai.orchestrator.manifests[v.id], d = v.driver && v.driver.ai;
      if (!v.alive || (!v.occupied && !R.vl[i])) { b[o + 4] = v.alive ? 1 : 0; b[o] = c(v.pos.x * 10); b[o + 1] = c(v.pos.z * 10); b[o + 2] = ang(v.yaw); b[o + 3] = b[o + 2]; R.vh[i] = R.vl[i] = 0; continue; }
      b[o] = c(v.pos.x * 10); b[o + 1] = c(v.pos.z * 10); b[o + 2] = ang(v.yaw); b[o + 3] = ang(v.yaw + (v.mountYaw.length ? v.mountYaw[0] : 0));
      let riders = 0; for (let k = 0; k < v.seats.length; k++) if (v.seats[k] && v.def.seats[k].role === 'rider') riders++;
      b[o + 4] = 1 | 2 | (v.isAircraft && v.altitude > 3 ? 4 : 0) | ((v.team & 1) << 3); b[o + 5] = man ? man.mode : -1; b[o + 6] = Math.min(255, R.vh[i]) | (Math.min(120, R.vl[i]) << 8); b[o + 7] = riders;
      b[o + 8] = d ? c(d.driveX * 10) : b[o]; b[o + 9] = d ? c(d.driveZ * 10) : b[o + 1]; b[o + 10] = c(v.altitude || 0); R.vh[i] = R.vl[i] = 0;
    }
    R.frames.push(a); R.vframes.push(b); R.n++;
  },

  /** Plays `seconds` on and hands over what was written down. */
  play(seconds, dt = 0.05) {
    const g = window.__game, R = this.R, steps = Math.round(seconds / dt);
    for (let k = 0; k < steps; k++) {
      this.tick(dt * 1000); g._simulate(dt);
      if (g.time >= R.next - 1e-6) { R.next += EVERY; this._sample(); }
      if (g.time >= R.slow) {
        R.slow += 2; const t = +(g.time - R.t0).toFixed(1);
        for (const C of g.ai.commanders) for (const op of C.ops) if (op.active) R.ev.ops.push([t, C.team, op.id, op.type, op.phase, op.flag, Array.from(op.squads.slice(0, op.nsq)).filter((id) => g.ai.squads.squads[id] && g.ai.squads.squads[id].opId === op.id), Array.from(op.vehicles.slice(0, op.nveh))]);
        R.ev.flags.push([t, ...g.capture.flags.map((f) => f.owner)]);
      }
    }
    const join = (L) => { const o = new Int16Array(L.reduce((n, a) => n + a.length, 0)); let i = 0; for (const a of L) { o.set(a, i); i += a.length; } return b64(o); };
    const out = { men: join(R.frames), veh: join(R.vframes), frames: R.frames.length, ev: R.ev, alive: [0, 1].map((t) => g.soldiers.filter((s) => s.alive && s.team === t && !s.ncu && !s.naval).length), tickets: g.capture.tickets.slice(), over: g.capture.over };
    R.frames = []; R.vframes = []; R.ev = R.fresh();
    return out;
  },
};
