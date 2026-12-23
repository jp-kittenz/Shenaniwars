// Scenario test: squad ↔ transport relationship and extraction lifecycle, in the real simulation
// (commanders paused so the squad's orders stay as the test sets them).
// Usage: npm run build && node tools/transport-test.mjs [distDir=dist] [seed=3]
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const dist = path.resolve(process.argv[2] || 'dist');
const server = http.createServer((q, r) => {
  const rel = decodeURIComponent(q.url.split('?')[0]); const f = path.join(dist, rel === '/' ? 'index.html' : rel);
  if (!f.startsWith(dist) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(fs.readFileSync(f));
}).listen(0);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// The game shares out its work by the clock (path searches, AI): on a clock of its own the battle is the same every run.
await page.addInitScript(() => {
  let c = 0, st = 1; performance.now = () => (c += 0.01);
  // (and dice thrown afresh when the test begins: how many were used up while loading differs from run to run)
  Math.random = () => { st = (st + 0x6d2b79f5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  window.__again = (s) => { st = s >>> 0; c = 1e6; }; let g; Object.defineProperty(window, '__game', { get: () => g, set: (v) => { v._frame = () => {}; g = v; } }); });
await page.goto(`http://localhost:${server.address().port}/?q=low&simseed=${process.argv[3] || 3}`);
await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 120000 });
let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failures++; };

const res = await page.evaluate(async (seed) => {
  __again(seed * 104729 + 7);
  const g = window.__game; g.stop(); g.render.render = () => {};
  for (let i = 0; i < 90; i++) g._simulate(1 / 30);
  const team = 1, ai = g.ai, flags = g.capture.flags;
  for (const c of ai.commanders) c.think = () => {};
  const sim = (sec, until) => { for (let i = 0; i < sec * 30; i++) { g._simulate(1 / 30); if (until && i % 15 === 0 && until()) return true; } return false; };
  const log = [];
  const truck = g.vehicles.list.find((v) => v.def.type === 'truck' && v.spawn.team === team && v.alive);
  const q = ai.squads.squads.find((x) => x.team === team && x.kind === 0 && x.alive >= 4);
  // Bring the squad and an empty, crewed truck together at the base.
  for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s.alive && !s.vehicle) { s.pos.set(truck.pos.x + 6 + (i % 3), s.pos.y, truck.pos.z + (i % 4)); s.ai.reset(); } }
  // Relationship states are recorded from the moment the squad stands by the truck (on the 2280 m map its own
  // objective is already a long trip, so it may board during this settling time).
  const states = [];
  const watch = () => { const st = q.transportState; if (states[states.length - 1] !== st) states.push(st); };
  sim(8, () => { watch(); return false; });
  // A friendly objective a few hundred metres off (a trip worth riding, away from the fighting where possible).
  const dist = (f) => Math.hypot(f.x - truck.pos.x, f.z - truck.pos.z);
  const far = flags.filter((f) => !f.base && f.owner === team && dist(f) > 280).sort((a, b) => dist(a) - dist(b))[0] || flags.find((f) => !f.base);
  const order = (x, z) => { q.order = 2; q.destX = x; q.destZ = z; q.destR = 25; q.planTime = -100; q.objective = far; q.objectiveTime = g.time; };
  order(far.x, far.z);
  const rideV = () => q.transport;
  // (a truck with room to spare waits up to 45 s for another squad going the same way)
  sim(90, () => { watch(); return q.transportState === 'riding'; });
  const tv = rideV();
  // (the nearest flag of ours can be two kilometres away on this map, which a truck covers at about 10 m/s; 200 s ended with
  // it still on the road, the squad aboard. How far it drove against the straight line is reported: no detours hidden here)
  const trip = tv >= 0 ? Math.hypot(far.x - g.vehicles.list[tv].pos.x, far.z - g.vehicles.list[tv].pos.z) : 0;
  let road = 0, lx = 0, lz = 0, tt = g.time; if (tv >= 0) { lx = g.vehicles.list[tv].pos.x; lz = g.vehicles.list[tv].pos.z; }
  sim(300, () => { watch(); if (tv >= 0) { const p = g.vehicles.list[tv].pos; road += Math.hypot(p.x - lx, p.z - lz); lx = p.x; lz = p.z; } return q.transportState === 'standby' || q.transportState === 'escort' || q.transportState === 'released'; });
  tt = g.time - tt;
  const afterDrop = { trip: Math.round(trip), drove: Math.round(road), took: Math.round(tt), state: q.transportState, why: q.transportWhy, vehSupports: tv >= 0 ? ai.orchestrator.manifests[tv].supports : -2, tvDestroyed: tv >= 0 && !g.vehicles.list[tv].alive, sawLost: states.includes('lost') };
  // Squad needs to go far again: its own transport should come back for it.
  // A second leg long enough to be worth riding (350-700 m), on our side.
  const dq = (f) => Math.hypot(f.x - q.cx, f.z - q.cz);
  const back = flags.filter((f) => f.owner === team && dq(f) > 350 && dq(f) < 700).sort((a, b) => dq(a) - dq(b))[0] || flags.find((f) => f.base && f.owner === team);
  order(back.x + (back.base ? 60 : 0), back.z);
  let blockedBy = '';
  const picked = sim(200, () => {
    watch();
    const c = new Float32Array(2);
    if (!window.__pc) window.__pc = {};
    const k = `contact:${q.contactCentroid(g.time, 8, c) > 0} veh:${q.vehicle} goal>260:${Math.hypot(q.destX - q.cx, q.destZ - q.cz) > 260} near600:${tv >= 0 && Math.hypot(q.cx - g.vehicles.list[tv].pos.x, q.cz - g.vehicles.list[tv].pos.z) < 600} rel:${q.transport === tv}`;
    window.__pc[k] = (window.__pc[k] || 0) + 1;
    blockedBy = q.contactCentroid(g.time, 8, c) > 0 ? 'squad in contact' : q.transport !== tv ? 'relationship ended: ' + q.transportWhy : q.dismounted < 2 ? 'too few dismounted' : '';
    return q.transportState === 'riding' && q.transport === tv;
  });
  const sawContact = Object.keys(window.__pc || {}).some((k) => k.startsWith('contact:true'));
  if (!picked && sawContact) blockedBy = 'squad under fire during the window (no pickups under fire)';
  else if (!picked && q.transport === tv) {
    const v = g.vehicles.list[tv], mm = ai.orchestrator.manifests[tv], gl = new Float32Array(2);
    const { squadGoal } = { squadGoal: null };
    blockedBy = `diag: mode ${mm.mode} supports ${mm.supports} ${mm.supportState} squadId ${mm.squadId} driver ${!!(v.driver && v.driver.ai)} opPhase ${mm.opPhase} qveh ${q.vehicle} dism ${q.dismounted} goalD ${Math.round(Math.hypot(q.destX - q.cx, q.destZ - q.cz))} vehD ${Math.round(Math.hypot(q.cx - v.pos.x, q.cz - v.pos.z))} order ${q.order}`;
  }
  // Destroy the transport while it is with the squad: the squad must know.
  sim(10);
  const endedBefore = q.transport < 0 ? { state: q.transportState, why: q.transportWhy } : null;
  if (q.transport >= 0) g.vehicles.list[q.transport].damage(1e6, null);
  sim(2);
  watch();
  const lost = { state: q.transportState, why: q.transportWhy, endedBefore };
  log.push(states.join(' → '));
  // Extraction: a squad far from friends asks to be pulled out; an idle carrier should answer it.
  // (everything may be out on a job at this moment: wait for one to come free)
  let q2 = null, carrier = null, ext = null; const wiped = [];
  // A squad killed to the last man in the live battle around it can be lifted by nobody: another one asks instead (three at
  // most). A squad with a man alive that is not picked up is a failure at once.
  for (let go = 0; go < 3; go++) {
  q2 = null; carrier = null; ext = null; let spot = null;
  // Idle as the game means it: no squad of its own to look after, no operation, not at the workshop.
  const idleNow = (v) => { const m = ai.orchestrator.manifests[v.id]; return m.squadId < 0 && m.supports < 0 && m.opPhase < 0 && !m.servicing && (m.mode === 0 || m.mode === 4 || m.mode === 5) && v.health > v.def.health * 0.5; };
  // (truck, APC, IFV or transport helicopter: whatever the game sends for a squad; one stowed in a ship's well deck cannot drive off)
  const LIFT = ['truck', 'apc', 'ifv', 'ifv2', 'transportheli'];
  sim(180, () => {
  carrier = null; spot = null;
  q2 = ai.squads.squads.find((x) => x !== q && x.team === team && x.kind === 0 && x.alive >= 2 && x.vehicle < 0 && x.dismounted >= 2 && !x.held && x.noLiftUntil < g.time);
  // Where the squad waits: open, dry ground 140 m from the carrier, on its feet there (not at the height it had where it
  // came from, nor inside a building), with no enemy within 250 m: crews rightly refuse a landing zone that is overrun.
  for (const c of g.vehicles.list) {
  if (!c.alive || c.spawn.team !== team || !LIFT.includes(c.def.type) || !c.seats[0] || c.seats.some((o, i) => i > 0 && o) || c.id === tv || c.dockShip || Math.abs(c.speed) >= 1 || !idleNow(c)) continue;
  for (let k = 0; k < 16 && !spot; k++) {
    const a = k * Math.PI / 8, x = c.pos.x + Math.cos(a) * 140, z = c.pos.z + Math.sin(a) * 140, T = g.map.terrain, h = T.height(x, z);
    if (h < 0.8 || Math.abs(T.height(x + 6, z) - h) > 1.5 || Math.abs(T.height(x, z + 6) - h) > 1.5 || ai.orchestrator.indoors(x, z, 8)) continue;
    if (g.nav.sameLandmass && !g.nav.sameLandmass(x, z, c.pos.x, c.pos.z)) continue;
    if (g.vehicles.list.some((v) => v.alive && Math.hypot(v.pos.x - x, v.pos.z - z) < 14)) continue;
    if (g.ships.list.some((v) => Math.hypot(v.pos.x - x, v.pos.z - z) < 220)) continue;   // (not on a deck that sails away with them)
    if (g.soldiers.some((s) => s.alive && s.team !== team && Math.hypot(s.pos.x - x, s.pos.z - z) < 250)) continue;
    spot = [x, z]; carrier = c;
  }
  if (spot) break;
  }
  return !!q2 && !!carrier && !!spot;
  });
  if (q2 && carrier && spot) {
    const cm = ai.orchestrator.manifests[carrier.id], idle = { v: carrier.id, mode: cm.mode, supports: cm.supports, op: cm.opPhase, servicing: cm.servicing, hp: +(carrier.health / carrier.def.health).toFixed(2), noLift: Math.round(q2.noLiftUntil - g.time) };
    for (let i = 0; i < q2.count; i++) { const s = g.soldiers[q2.members[i]]; if (s.alive && !s.vehicle) { const x = spot[0] + (i % 3) * 2, z = spot[1] + (i % 2) * 2; s.pos.set(x, g.map.terrain.height(x, z) + 0.1, z); s.ai.reset(); } }
    q2.order = 2; q2.destX = spot[0]; q2.destZ = spot[1]; q2.destR = 15;
    sim(3);
    ai.radio.teamCooldown.fill(0); ai.radio.senderCooldown.fill(0);
    const m = ai.radio.publish(5, team, q2.leader, q2.id, q2.cx, 0, q2.cz, -1, 1, g.time);
    const t0 = g.time, id0 = m ? m.id : 0;
    q2.extractMsg = m; q2.extractMsgId = m ? m.id : 0; q2.extractState = m ? 'requested' : 'none'; q2.extractT = g.time;
    // (every carrier that looked at the request and handed it back, with its reason)
    const why = [], rel = ai.radio.release.bind(ai.radio); let gone = 0;
    ai.radio.release = (x, w, ...r) => { if (x === m && x.id === q2.extractMsgId) why.push(`${Math.round(g.time - m.time)} s: ${w}`); return rel(x, w, ...r); };
    // (how this very ticket ended, noted as it happens: its slot is used again for another message at once)
    let end = ''; const cmp = ai.radio.complete.bind(ai.radio), off = ai.radio.callOff.bind(ai.radio);
    ai.radio.complete = (x, ...r) => { if (x === m && x.id === id0 && !end) end = 'done'; return cmp(x, ...r); };
    ai.radio.callOff = (x, ...r) => { if (x === m && x.id === id0 && !end) end = 'denied'; return off(x, ...r); };
    const ex = [];
    const modes = [];
    const done = sim(240, () => {
      // (this request, not a later one: a man left on the ground may ask again the moment the others are away)
      const mine = m && m.id === id0, st = end || (mine && q2.extractMsg === m ? q2.extractState : 'denied');
      if (ex[ex.length - 1] !== st) ex.push(st);
      const c = m && m.claimedBy >= 0 ? g.vehicles.list[m.claimedBy] : null;
      if (c) { const mm = ai.orchestrator.manifests[c.id], k = `${c.id}:${mm.mode}:${mm.supportState}:${Math.round(Math.hypot(c.pos.x - q2.cx, c.pos.z - q2.cz))}m`; if (modes[modes.length - 1] !== k) modes.push(k); }
      if (!gone && (st === 'done' || st === 'denied')) gone = g.time;
      return gone > 0;
    });
    ext = { states: ex.join(' → '), done, by: m && m.claimedBy, modes: modes.slice(-12).join(' | '), q2: [q2.alive, q2.dismounted, q2.vehicle], idle, outcome: m ? m.outcome : 'not sent', refusal: ai.radio.lastRefusal, after: [cm.mode, cm.supports, cm.opPhase, cm.squadId, carrier.alive], waited: Math.round(g.time - t0), handedBack: why.slice(-8), contacts: ai.orchestrator.contactsNear(team, q2.cx, q2.cz, 90, g.time), room: ai.orchestrator.freePassengerSeats(carrier, cm), at: Math.round(Math.hypot(carrier.pos.x - q2.cx, carrier.pos.z - q2.cz)), lift: Math.round(cm.declineUntil - g.time) };
    ext.aboard = Array.from(q2.members).slice(0, q2.count).filter((i) => g.soldiers[i].alive && g.soldiers[i].vehicle).length;
    delete ai.radio.release; delete ai.radio.complete; delete ai.radio.callOff;
  }
  if (!ext || ext.states.endsWith('done') || q2.alive > 0) break;
  wiped.push(q2.id);
  }
  if (ext) ext.wiped = wiped; else ext = { states: 'nobody to ask or no idle carrier', q2: q2 && q2.id, carrier: carrier && carrier.id, wiped };
  return { pc: window.__pc, log, tv, afterDrop, picked, blockedBy, lost, ext, rel: ai.orchestrator.stats.rel };
}, +(process.argv[3] || 3));
console.log(JSON.stringify(res));
check('squad boards its transport and rides', res.log[0].includes('boarding') && res.log[0].includes('riding'), res.log[0]);
// The live battle sometimes destroys the transport before it reaches the drop: then this cannot be checked here.
if (res.afterDrop.tvDestroyed || res.afterDrop.sawLost) console.log(`N/A   relationship survives the drop — transport destroyed in the battle first (squad told: ${res.afterDrop.state})`);
else check('relationship survives the drop (standby / escort, both sides agree)', (res.afterDrop.state === 'standby' || res.afterDrop.state === 'escort') && res.afterDrop.vehSupports >= 0, JSON.stringify(res.afterDrop));
check('its own transport comes back to pick it up (or a valid reason not to)', res.picked || (res.blockedBy !== '' && !res.blockedBy.startsWith('diag')), res.picked ? '' : `withheld: ${res.blockedBy}`);
check('squad knows when its transport is destroyed (or the link had already ended for a stated reason)',
  res.lost.state === 'lost' || (res.lost.endedBefore && res.lost.endedBefore.why !== ''), JSON.stringify(res.lost));
check('extraction request is answered and carried out', !!res.ext && res.ext.states.endsWith('done') && res.ext.states.includes('coming'), JSON.stringify(res.ext));
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
await browser.close(); server.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
