// What happens to every man of a squad that books a ride? A whole match, nothing drawn, the same battle as run.mjs --arena
// full --seed N: each booking, each seat ticket's end, each departure and each man getting out, plus the air assaults and what
// became of them. Read by load-report.mjs. Watches only: nothing in the game is changed.
// Usage: node tools/tactic-audit/load-trace.mjs --seed N --out DIR [--seconds 600] [--port N]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; }, seed = +opt('seed', 1), out = opt('out', '/tmp/tactic-audit'), seconds = +opt('seconds', 600);
const port = +opt('port', 4500 + seed), server = await preview({ configFile: false, root: process.cwd(), base: './', build: { outDir: `${out}/app` }, preview: { port, strictPort: true }, logLevel: 'error' }), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } }); page.setDefaultTimeout(600000); page.on('pageerror', (e) => console.log('page error', e.message));
  await page.addInitScript(() => {
    let c = 0; performance.now = () => (c += 0.01); let g, st = 1; window.__dice = (s) => { st = s >>> 0; };
    Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } });
  });
  await page.goto(`http://localhost:${port}/?q=low&time=noon&weather=clear`); await page.waitForFunction(() => window.__game && window.__game.mode === 'menu' && window.TA, null, { timeout: 120000 });
  await page.evaluate((seed) => {
    __dice(seed * 104729 + 7); TA.quiet();
    const g = __game, O = g.ai.orchestrator, st = g.ai.st, SQ = g.ai.squads.squads, list = g.vehicles.list, P = Object.getPrototypeOf(O), MP = Object.getPrototypeOf(O.manifests[0]);
    const T = window.CC = { loads: [], rides: [], air: [], owners: [], types: {} }, open = new Map(), ctx = [];
    for (const v of list) { const r = Array.from(O.manifests[v.id].seatRole); T.types[v.def.label] = { arch: O.manifests[v.id].archetype, type: v.def.type, pass: r.filter((x) => x === 4).length, ride: r.filter((x) => x === 5).length, gun: r.filter((x) => x === 2).length }; }
    const dist = (s, v) => Math.round(Math.hypot(s.pos.x - v.pos.x, s.pos.z - v.pos.z)), R = (x) => Math.round(x * 10) / 10, now = () => R(g.time);
    const indoors = (x, z) => { for (const b of g.map.buildings) { const c = Math.cos(b.yaw || b.rot || 0), n = Math.sin(b.yaw || b.rot || 0), dx = x - b.x, dz = z - b.z; if (Math.abs(dx * c - dz * n) < (b.w || 0) / 2 + 0.5 && Math.abs(dx * n + dz * c) < (b.d || 0) / 2 + 0.5) return b.kind || b.type || 'building'; } return ''; };
    // (squads that share a vehicle have a load each: open loads are kept per vehicle and squad)
    const on = (v) => [...open.values()].filter((L) => L.v === v), of = (v, q, kind) => { const L = open.get(`${v}:${q}`); return L && (!kind || L.kind === kind) ? L : undefined; };
    const carries = (M, q) => M.squadId === q || !!(M.pool && M.pool.includes(q)), rides = (M, q) => M.riderSquads ? M.riderSquads.includes(q) : M.riderSquad === q;
    const shares = (v, L) => { const M = O.manifests[v.id]; return L.kind === 'riders' ? rides(M, L.q) : carries(M, L.q); };
    // --- a load opens with the first seat asked for by a squad on a vehicle
    const load = (v, q, kind) => {
      let L = of(v.id, q.id, kind); if (L) return L; for (const X of on(v.id)) if (!shares(v, X)) { X.end = X.end || 'overtaken by another booking'; close(X); }
      const mem = Array.from(q.members).slice(0, q.count);
      L = { id: T.loads.length, v: v.id, label: v.def.label, team: q.team, q: q.id, kind, t: now(), nominal: q.count, alive: mem.filter((i) => g.soldiers[i].alive).length, d0: Math.round(Math.hypot(q.cx - v.pos.x, q.cz - v.pos.z)), at: [R(v.pos.x), R(v.pos.z), R(v.yaw)], shed: indoors(v.pos.x, v.pos.z), qc: [R(q.cx), R(q.cz)], obj: q.objective ? q.objective.id : -1, men: {}, dep: null, max: 0, out: null, end: '' };
      T.loads.push(L); open.set(`${v.id}:${q.id}`, L);
      for (const i of mem) { const s = g.soldiers[i]; L.men[i] = { up0: s.alive ? 1 : 0, no: '', tk: 0, fate: s.alive ? '' : 'dead before booking', board: 0, n: 0, act: {}, p0: [R(s.pos.x), R(s.pos.z)], v0: s.vehicle ? s.vehicle.def.label : '', r0: s.vehicle ? O.manifests[s.vehicle.id].seatRole[s.vehicle.seats.indexOf(s)] : -1, vid0: s.vehicle ? s.vehicle.id : -1, cls: s.cls }; }
      return L;
    };
    const close = (L) => { L.t1 = now(); for (const k in L.men) { const m = L.men[k], tk = st.ticket[k]; if (m.tk && !m.board && !m.fate) m.fate = tk >= 0 && O.tickets[tk].vehicleId === L.v ? 'still walking when the load was closed' : 'seat gone when the load was closed'; } if (open.get(`${L.v}:${L.q}`) === L) open.delete(`${L.v}:${L.q}`); };
    const wrap = (o, name, f) => { const own = o[name]; if (!own) throw Error('no ' + name); o[name] = function (...a) { return f.call(this, own, a); }; };
    const within = (name, label) => wrap(P, name, function (own, a) { ctx.push(label ? label(a) : name); try { return own.apply(this, a); } finally { ctx.pop(); } });
    within('startPickup', (a) => 'pickup: ' + a[4]); within('requestInsertion', () => 'insertion'); within('squadSyncBoarding', () => 'squad boards nearby carrier'); within('riderBoarding'); within('strayRides', () => 'one man cut off from his squad'); within('mechanicDesant'); within('boardSquad'); within('dismountPassengers'); within('dropOne'); within('dropRiders'); within('abandonTicket'); within('onSoldierDeath'); within('finishInsertion'); within('cancelInsertion');
    let inPlane = false; wrap(P, 'ctlTransportPlane', function (own, a) { inPlane = true; try { return own.apply(this, a); } finally { inPlane = false; } });
    wrap(P, 'reservePassenger', function (own, a) {
      const [s, v, , q] = a; if (!s) return own.apply(this, a);
      const L = load(v, q, 'carried'); L.why = L.why || ctx[ctx.length - 1] || 'landed beside the squad'; const m = L.men[s.id] || (L.men[s.id] = { up0: 1, no: '', tk: 0, fate: '', board: 0, n: 0, act: {} });
      const had = st.ticket[s.id], again = had >= 0 && O.tickets[had].vehicleId === v.id;
      const no = again ? '' : !s.alive ? 'dead' : s.isPlayer || !s.ai ? 'player' : s.vehicle ? (s.vehicle === v ? 'aboard already' : 'in another vehicle') : had >= 0 ? 'holds a seat elsewhere' : s.cls === 5 || s.cls === 6 ? 'crewman' : '';
      own.apply(this, a); if (again) return;
      if (!ctx.includes('insertion') && !L.pickT) L.pickT = now();
      if (st.ticket[s.id] >= 0) { m.tk++; m.t0 = now(); m.b0 = [R(s.pos.x), R(s.pos.z)]; m.d0 = dist(s, v); m.fate = ''; m.ttl = R(O.tickets[st.ticket[s.id]].expires - g.time); m.role = O.tickets[st.ticket[s.id]].role; m.no = ''; }
      else { m.no = no || 'no free seat'; if (!m.board) m.fate = 'no seat booked: ' + m.no; }
    });
    wrap(P, 'reserve', function (own, a) { const r = own.apply(this, a), [s, v, seat, qid] = a; if (r >= 0 && ctx[ctx.length - 1] === 'riderBoarding') { const L = load(v, SQ[qid], 'riders'), m = L.men[s.id]; L.why = 'rides on a passing tank'; L.pickT = L.pickT || now(); m.tk++; m.t0 = now(); m.d0 = dist(s, v); m.ttl = R(O.tickets[r].expires - g.time); m.role = 5; } return r; });
    // --- how each ticket ends (and, for a man still outside: how far his door is, whether the way-finding thinks the door is inside something, where he stands)
    const door = (m, s, v, seat) => { if (!s.alive || !v.alive) return; const E = { x: v.pos.x, z: v.pos.z }, rear = v.def.rearAccess && v.def.seats[seat].role === 'passenger' && !v.def.seats[seat].front; if (rear) v.accessPoint(seat, E); m.rear = rear ? 1 : 0; m.door = R(Math.hypot(E.x - s.pos.x, E.z - s.pos.z)); m.doorShut = g.nav.blocked(E.x, E.z) ? 1 : 0; m.at = [R(s.pos.x), R(s.pos.y), R(s.pos.z)]; { const N = g.nav, a = s.ai, n = a && a.nav; m.why = { in: indoors(s.pos.x, s.pos.z), up: R(s.pos.y - g.map.terrain.height(s.pos.x, s.pos.z)), own: N.blocked(s.pos.x, s.pos.z) ? 1 : 0, land: N.sameLandmass(s.pos.x, s.pos.z, v.pos.x, v.pos.z) ? 1 : 0, stop: a.stopWhy, rec: a.recover, left: a.giveUpT > 0 ? R(g.time - a.giveUpT) : -1, gave: Math.round(Math.hypot(a.giveUpX - E.x, a.giveUpZ - E.z)), len: n.len, idx: n.idx, done: n.done ? 1 : 0, failed: n.failed ? 1 : 0, partial: n.partial ? 1 : 0, pend: n.pending ? 1 : 0, hop: n.hop ? 1 : 0, floor: s.ai.floor ?? null, trans: s.transT > 0 ? 1 : 0, pinned: s.pinned ? 1 : 0, cls: s.cls, fromDoor: R(Math.hypot((m.b0 ? m.b0[0] : s.pos.x) - s.pos.x, (m.b0 ? m.b0[1] : s.pos.z) - s.pos.z)) }; } m.dr = [R(E.x), R(E.z)]; m.veh = [R(v.pos.x), R(v.pos.z), R(v.yaw)]; const n = s.ai && s.ai.nav; if (n && n.path && n.path.length) { const e = n.path[n.path.length - 1]; m.pathEnd = [R(e.x ?? e[0] ?? 0), R(e.z ?? e[1] ?? 0)]; } };
    let sweeping = false, boarding = false; wrap(P, 'sweepTickets', function (own, a) { sweeping = true; try { return own.apply(this, a); } finally { sweeping = false; } });
    wrap(P, 'releaseTicket', function (own, a) {
      const t = O.tickets[a[0]];
      if (t.state !== 0 && t.soldierId >= 0) { const L = of(t.vehicleId, t.squadId), s = g.soldiers[t.soldierId], m = L && L.men[t.soldierId], v = list[t.vehicleId];
        if (m && !boarding) { const c = ctx[ctx.length - 1] || '';
          m.d1 = dist(s, v); m.t1 = now(); m.lastAct = st.action[s.id]; m.nav = s.ai ? s.ai.navStatus : ''; m.vmode = O.manifests[v.id].mode; m.vsp = R(Math.abs(v.speed)); m.still = m.moved !== undefined ? R(m.moved) : -1; door(m, s, v, t.seat);
          m.fate = c === 'insertion' ? 'field pickup: booked again on landing' : !s.alive ? 'died on the way' : !v.alive ? 'vehicle lost' : sweeping ? (s.vehicle ? 'got into another vehicle' : 'ticket ran out') : c === 'abandonTicket' ? 'no way to the vehicle' : c === 'cancelInsertion' ? 'lift called off' : c === 'dropRiders' ? 'tank would not wait' : inPlane && !O.manifests[v.id].loadReady ? 'seat taken away: asked to drive the cargo vehicle' : 'left behind at departure'; } }
      return own.apply(this, a);
    });
    wrap(P, 'tryBoard', function (own, a) { const s = a[0], k = st.ticket[s.id], v = k >= 0 ? list[O.tickets[k].vehicleId] : null, L = v && of(v.id, O.tickets[k].squadId), m = L && L.men[s.id]; boarding = true; let ok; try { ok = own.apply(this, a); } finally { boarding = false; }
      if (m) { if (ok) { m.board++; m.tb = now(); m.fate = 'aboard'; } else if (st.ticket[s.id] < 0) m.fate = 'seat taken or aircraft up'; else if (Math.abs(v.speed) > 1.5) m.rolling = (m.rolling || 0) + 1; } return ok; });
    // --- everybody who ever gets into a cargo seat, booked or not, and gets out of one
    const VP = []; for (let o = Object.getPrototypeOf(list[0]); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) VP.push(o);
    const VE = VP.find((o) => Object.hasOwn(o, 'enter')), VX = VP.find((o) => Object.hasOwn(o, 'exit'));
    wrap(VE, 'enter', function (own, a) { const r = own.apply(this, a), v = this, s = a[0]; if (r >= 0 && s.squad && (O.manifests[v.id].seatRole[r] === 4 || O.manifests[v.id].seatRole[r] === 5)) { const L = of(v.id, s.squad.id); T.rides.push([now(), v.id, v.def.label, s.id, s.squad.id, s.squad.kind, L && L.q === s.squad.id && L.men[s.id] ? L.id : -1, boarding ? 'ticket' : ctx[ctx.length - 1] || 'placed', s.role, s.cls, s.desant ? 1 : 0, s.downed ? 1 : 0]); } return r; });
    wrap(VX, 'exit', function (own, a) { const s = a[0], v = s && s.vehicle, L = v && s.squad && of(v.id, s.squad.id), m = L && L.men[s.id]; if (m && m.board) { const M = O.manifests[v.id]; m.tx = now(); m.xm = M.mode; m.xdrop = Math.round(Math.hypot(v.pos.x - M.dismountX, v.pos.z - M.dismountZ)); m.xalive = s.alive ? 1 : 0; m.dd = L.dep ? Math.round(Math.hypot(v.pos.x - L.dep.x, v.pos.z - L.dep.z)) : 0; } return own.apply(this, a); });
    // --- departure: the state one step before the mode changes
    const snap = new Map();
    wrap(MP, 'setMode', function (own, a) {
      const id = O.manifests.indexOf(this), was = this.mode; own.apply(this, a);
      for (const L of on(id)) { const S = snap.get(L); if (L.kind !== 'carried') continue; (L.modes || (L.modes = [])).push([now(), was, a[0]]);
        if (was === 1 || (S && S.boarding)) { if (a[0] !== 1 && a[0] !== was && !(L.dep && L.dep.go) && S) { const v = list[id]; L.dep = { t: now(), to: a[0], go: S.board, x: R(v.pos.x), z: R(v.pos.z), aboard: S.aboard, total: S.total, squads: S.squads, reserved: S.reserved, pending: S.pending, missing: S.missing, waited: R(g.time - S.modeTime), over: R(g.time - S.waitUntil), first: S.first > 0 ? R(g.time - S.first) : -1, cargoV: S.cargoV, cargoIn: S.cargoIn, ramp: S.ramp, hot: S.hot, lead: S.lead }; } } }
    });
    CC.step = () => {
      for (const L of [...open.values()]) { const id = L.v, v = list[id], M = O.manifests[id], q = SQ[L.q]; let on = 0;
        for (const k in L.men) { const s = g.soldiers[k], m = L.men[k]; if (s.vehicle === v) on++; const tk = st.ticket[k]; if (tk >= 0 && O.tickets[tk].vehicleId === id) { m.n++; const c = st.action[k]; m.act[c] = (m.act[c] || 0) + 1; if (c === 9) m.go = 1; m.near = Math.min(m.near ?? 1e9, dist(s, v)); if (m.px !== undefined) m.moved = 0.8 * (m.moved ?? 2) + 0.2 * Math.hypot(s.pos.x - m.px, s.pos.z - m.pz) / 0.25; m.px = s.pos.x; m.pz = s.pos.z; } }
        if (on > L.max) L.max = on;
        // the moment boarding can begin: carrier standing, within reach of the squad (a drive-up), its ramp down (a plane)
        if (L.kind === 'carried' && M.mode === 1 && !L.pickT && !M.comingFor && !v.loadSpot) L.pickT = now();
        if (L.pickT && L.openT === undefined && (L.kind === 'riders' || (M.mode === 1 && Math.abs(v.speed) < 1.5 && !(v.isAircraft && v.altitude > 2.5) && (!v.def.rampDeck || v.def.kind === 'heli' || M.loadReady) && !((M.comingFor ?? M.supportState === 'pickup') && (q.cx - v.pos.x) ** 2 + (q.cz - v.pos.z) ** 2 > 22 * 22 && g.time < M.waitUntil)))) { L.openT = now(); L.elig = 0; L.held = 0; for (const k in L.men) { const s = g.soldiers[k]; if (s.alive && !s.isPlayer && s.ai && (!s.vehicle || s.vehicle === v) && s.cls !== 5 && s.cls !== 6) L.elig++; const tk = st.ticket[k]; if (s.vehicle === v || (tk >= 0 && O.tickets[tk].vehicleId === id)) L.held++; } }
        const inside = v.seats.filter((o, i) => o && (M.seatRole[i] === 4 || M.seatRole[i] === 5)); if (inside.length > (L.top || 0)) L.top = inside.length;
        if (L.kind === 'carried') snap.set(L, { boarding: M.mode === 1, board: M.mode, aboard: on, total: inside.length, squads: new Set(inside.map((o) => o.squad && o.squad.id)).size, reserved: M.reserved, pending: O.pendingPassengerTickets(M), missing: O.missingNear(v, M, 150), modeTime: M.modeTime, waitUntil: M.waitUntil, first: Math.max(M.boardFirstT, M.cargoInT || 0), cargoV: M.cargoV, cargoIn: M.cargoV < 0 || !!list[M.cargoV].cargoOf, ramp: M.loadReady ? 1 : 0, hot: q.contactCentroid(g.time, 8, [0, 0, 0]) > 0 ? 1 : 0, lead: q.leader >= 0 && g.soldiers[q.leader].vehicle === v ? 1 : 0 });
        if (!v.alive) { L.end = 'vehicle destroyed'; close(L); }
        else if (L.kind === 'carried' ? !carries(M, L.q) && M.insertSquad !== L.q && !on && !(M.unloadUntil > g.time) : !rides(M, L.q) && !on) { L.end = 'over'; close(L); } }
      for (let f = 0; f < g.capture.flags.length; f++) { const w = g.capture.flags[f].owner; if (T._o[f] !== w) { T.owners.push([now(), f, w]); T._o[f] = w; } }
    }; T._o = g.capture.flags.map((f) => f.owner);
    // --- air assaults
    // (where each man of the lifted squad is, seen from the drop point, when the operation is closed or the match ends)
    const where = CC.where = (A, op) => { delete A.op; A.sq = op.airSquad; A.heli = op.heli; A.done = op.airDone ? 1 : 0; const q = op.airSquad >= 0 ? SQ[op.airSquad] : null; if (!q) return; A.cen = Math.round(Math.hypot(q.cx - op.dropX, q.cz - op.dropZ)); A.men = []; for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; A.men.push([s.alive ? 1 : 0, s.vehicle ? 1 : 0, Math.round(Math.hypot(s.pos.x - op.dropX, s.pos.z - op.dropZ))]); } };
    for (const C of g.ai.commanders) { const op0 = C.open, cl0 = C.close, ids = new Map();
      C.open = function (...a) { const r = op0.apply(this, a); if (r) { const A = { t: now(), team: C.team, type: r.type, flag: r.flag, owner: g.capture.flags[r.flag] ? g.capture.flags[r.flag].owner : -9, est: R(r.enemyAtStart || 0) }; A.op = r; T.air.push(A); ids.set(r, A); } return r; };
      C.close = function (op, ph, why) { const A = ids.get(op); if (A) { where(A, op); A.end = now(); A.phase = ph; A.why = why; A.nsq = op.nsq; ids.delete(op); } return cl0.apply(this, [op, ph, why]); }; }
  }, seed);
  for (let t = 0; t < seconds; t += 20) await page.evaluate(() => { for (let k = 0; k < 400; k++) { TA.tick(50); __game._simulate(0.05); if (k % 5 === 4) CC.step(); } });
  const r = await page.evaluate(() => { const g = __game; for (const L of CC.loads) if (!L.t1) { L.end = 'match over'; L.mode1 = g.ai.orchestrator.manifests[L.v].mode; for (const k in L.men) { const m = L.men[k]; if (m.tk && !m.board && !m.fate) m.fate = 'still walking at the end of the match'; else if (m.fate.startsWith('field pickup')) m.fate = 'aircraft still on its way to the squad at the end'; } } for (const A of CC.air) if (A.op) CC.where(A, A.op); const st = {}; for (const [k, v] of Object.entries(g.ai.orchestrator.stats)) if (typeof v === 'number' && v) st[k] = v; return { loads: CC.loads, rides: CC.rides, air: CC.air, owners: CC.owners, types: CC.types, st, t: g.time, tickets: g.capture.tickets.slice(), kills: g.soldiers.reduce((n, s) => n + (s.kills || 0), 0) }; });
  writeFileSync(`${out}/loads-${seed}.json`, JSON.stringify(r)); console.log(`seed ${seed}, ${seconds} s: ${r.loads.length} loads booked, ${r.rides.length} men into cargo seats, ${r.air.filter((a) => a.type === 3).length} air assaults`);
} finally { await browser.close(); await server.close(); }
