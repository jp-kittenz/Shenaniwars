// Ships lying still rest their physics body (src/naval/ships.js _placeBody): what must not change by it. In the real
// game: a moored ship's boxes stay within a centimetre or two of the ship that is drawn, a shell meets the hull where it
// did, a soldier walks the brow onto the deck, a vehicle dropped on a moored deck drives there without a knock, a ship
// under way has her exact pose every step and is, as one collider, the same ship to rays and to a truck thrown at her as
// with her boxes one by one, and casting off, sinking and the new hull work.
// Usage: npm run build && node tools/moored-ship-test.mjs [--port N] [--dist dir]
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const port = +(opt('--port') || 4193), dist = opt('--dist');
const server = await preview({ ...(dist ? { build: { outDir: dist } } : {}), preview: { port, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failures = 0;
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.stack || e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://localhost:${port}/?q=low&profile=mobile&simseed=3`);
  await page.waitForFunction(() => window.__game && window.__game.mode === 'menu', null, { timeout: 180000 });
  await page.click('#btn-deploy');
  await page.waitForFunction(() => window.__game.mode === 'playing', null, { timeout: 60000 });
  const res = await page.evaluate(async () => {
    const g = window.__game, S = g.ships, P = g.physics, h = 1 / 60, out = [];
    g.stop(); g.render._govern = () => {};
    const say = (name, ok, info = '') => out.push([name, !!ok, info]);
    const run = async (n, each) => { for (let i = 0; i < n; i++) { g._simulate(h); if (each) each(i); if (i % 240 === 239) await new Promise((z) => setTimeout(z, 0)); } };
    // the body's distance from the drawn ship, at the ends of her hull
    const V3 = g.player.pos.constructor, a = new V3(), Q = S.list[0].visual.root.quaternion.constructor, q = new Q();
    const off = (s) => { const t = s.body.translation(), r = s.body.rotation(); q.set(r.x, r.y, r.z, r.w); let w = 0;
      for (const [x, y, z] of [[s.def.B / 2, s.def.D, s.def.L / 2], [-s.def.B / 2, s.def.D, s.def.L / 2], [s.def.B / 2, -s.def.T, -s.def.L / 2], [0, s.def.D, -s.def.L / 2]]) {
        a.set(x, y, z).applyQuaternion(q); a.x += t.x; a.y += t.y; a.z += t.z; const b = new V3(); s.toWorld(x, y, z, b); w = Math.max(w, a.distanceTo(b)); } return w; };
    // Her exact pose shows in the body one step late (a kinematic body gets there during the step): compare after it.
    const full = (s) => s.colliders.length >= s.L.colliders.length && s.colliders.every((c) => c === s.gateCol || c.isEnabled());
    await run(120);
    const list = S.list.filter((s) => s.body && !s.sunk && !s.stowedIn), moored = list.filter((s) => s.speed === 0);
    let worst = 0, slept = 0, n = 0;
    await run(600, (i) => { if (i % 5) return; for (const s of moored) { if (s.speed !== 0) continue; worst = Math.max(worst, off(s)); n++; if (s.body.isSleeping()) slept++; } });
    say('moored ships: bodies at rest', slept > n * 0.6, `${(slept / n * 100).toFixed(0)}% of ${moored.length} ships' steps; followed every step for something loose: ${moored.filter((s) => s._loose).length}`);
    say('moored ships: boxes stay with the drawn hull', worst < 0.02, `worst ${(worst * 1000).toFixed(1)} mm`);
    say('moored ships: every box in place', moored.every(full));

    // ---- shells and sight lines from abeam (from just outside the hull: the next berth is close; clear of the seams between the hull boxes) meet the hull where they meet it with the exact pose
    const big = moored.filter((s) => !s.def.small).slice(0, 8);
    let far = 0, met = 0, tried = 0; const grazed = [];
    const cast = (s) => { const r = []; for (const side of [1, -1]) for (const [y, z] of [[2, 0.03], [1.5, 0.21], [2.5, -0.21], [3, -0.13]]) { const o = new V3(), t = new V3(); s.toWorld(side * (s.def.B / 2 + 4), y, s.def.L * z, o); s.toWorld(0, y, s.def.L * z, t); t.sub(o); const L = t.length(); t.multiplyScalar(1 / L); const c = P.castRay(o.x, o.y, o.z, t.x, t.y, t.z, L, 0xffffffff, null); r.push(c.hit && c.target && c.target.kind === 'ship' && c.target.ref === s ? c.toi : -1); } return r; };
    for (const s of big) {
      const r0 = cast(s);
      s.body.setTranslation({ x: s.pos.x, y: s.heave, z: s.pos.z }, true); q.setFromEuler(s.visual.root.rotation.clone().set(s.pitch, s.yaw, s.roll, 'YXZ')); s.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true); P.step();
      const r1 = cast(s);
      for (let i = 0; i < r0.length; i++) { tried++; if (r0[i] > 0 && r1[i] > 0) { met++; far = Math.max(far, Math.abs(r0[i] - r1[i])); } else if (r0[i] !== r1[i]) grazed.push(`${s.name} ray ${i}: ${r0[i].toFixed(3)} / ${r1[i].toFixed(3)}`); }
    }
    say('shells and sight lines: same place on the hull', met > tried * 0.5 && far < 0.05 && grazed.length <= 1, `${grazed.join("; ")} ${met} of ${tried} rays met a hull, worst ${(far * 1000).toFixed(0)} mm apart`);
    {
      const s = big[0], foe = g.soldiers.find((u) => u && u.alive && !u.naval && u.team !== s.team);
      const o = new V3(), t = new V3(); s.toWorld(s.def.B / 2 + 4, 2, 0, o); s.toWorld(0, 2, 0, t); t.sub(o).normalize();
      const c = P.castRay(o.x, o.y, o.z, t.x, t.y, t.z, 80, 0xffffffff, null);
      if (c.hit && c.target.kind === 'ship') S.onHit(c.target.ref, { splash: 6, name: 'shell' }, 900, foe, o.x + t.x * c.toi, o.y + t.y * c.toi, o.z + t.z * c.toi);
      say('a shell damages the moored ship it meets', c.hit && s.lastHitBy === foe, `${s.name}, hit ${c.hit}`);
    }

    // ---- up the brow and onto the deck
    {
      const gw = (S.gangways || []).find((w) => w.ship.atBerth && w.deck.alive && w.ship.body.isSleeping()) || S.gangways.find((w) => w.ship.atBerth && w.deck.alive), s = gw.ship, d = gw.deck;
      const u = g.soldiers.find((k) => k && k.alive && !k.naval && !k.ncu && !k.vehicle && k !== g.player && k.team === s.team);
      const ex = Math.sin(gw.rot), ez = Math.cos(gw.rot), up = Math.hypot(d.x + ex * d.hl - s.pos.x, d.z + ez * d.hl - s.pos.z) < Math.hypot(d.x - ex * d.hl - s.pos.x, d.z - ez * d.hl - s.pos.z) ? 1 : -1;
      const hold = u.ai; let miss = 0, k = -1, rested = 0;
      const N = 360; u.pos.set(d.x - up * ex * d.hl * 0.9, 0, d.z - up * ez * d.hl * 0.9); u.pos.y = Math.max(d.y0, d.y1) + 0.2;
      await run(N, (i) => { k = Math.min(1, i / (N - 100)); u.pos.x = d.x + up * ex * d.hl * (-0.9 + 1.85 * k); u.pos.z = d.z + up * ez * d.hl * (-0.9 + 1.85 * k); const y = g.map.terrain.height(u.pos.x, u.pos.z, u.pos.y + 0.6); if (i > 30 && Math.abs(u.pos.y - y) > 0.6) miss++; if (s.body.isSleeping()) rested++; });
      say('a soldier walks the brow of a moored ship', u.alive && miss < 6, `${s.name}, ${miss} steps off the planks, ship at rest ${rested} of ${N}`);
      // on her deck: he stays aboard and on it as she sways
      const D = s.decks[0] || null; u.ai = hold;
      if (D) { u.pos.set(D.x, Math.max(D.y0 ?? 0, D.y1 ?? 0) + 0.2, D.z); await run(180, () => { u.pos.x = D.x; u.pos.z = D.z; }); say('on a moored deck he stands on it', u.alive && Math.abs(u.pos.y - g.map.terrain.height(u.pos.x, u.pos.z, u.pos.y + 0.6)) < 0.3, `y ${u.pos.y.toFixed(2)}`); }
    }

    // ---- a truck driven about on a moored flight deck
    {
      const s = list.filter((k) => k.def.flightDeck && k.speed === 0).sort((x, y) => y.def.L - x.def.L)[0], F = s.def.flightDeck;
      const v = g.vehicles.list.find((k) => k.alive && !k.occupied && k.def.kind === 'ground' && !k.def.static && !k.def.tracked && !k.trailer && !k.cargoOf && !k._lash && k.def.half[2] < 4.5);
      const u = g.soldiers.find((k) => k && k.alive && !k.naval && !k.ncu && !k.vehicle && k !== g.player && k.team === s.team);
      // a clear stretch of deck
      let best = null;
      for (let z = -s.def.L * 0.35; z < s.def.L * 0.35; z += 8) for (const x of [-6, 0, 6]) { s.toWorld(x, F.y, z, a); let near = 1e9; for (const o of g.vehicles.list) if (o !== v && o.alive) near = Math.min(near, Math.hypot(o.pos.x - a.x, o.pos.z - a.z)); if (!best || near > best.near) best = { x, z, near }; }
      s.toWorld(best.x, F.y, best.z, a); v.team = s.team;
      const hp = v.health; v.body.setTranslation({ x: a.x, y: a.y + v.def.ride + 0.25, z: a.z }, true); v.body.setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setAngvel({ x: 0, y: 0, z: 0 }, true); v.capture(); v._lastVel.set(0, 0, 0); v.teleported && v.teleported(); v.health = hp;
      u.ai = null; v.enter(u, 0); const fix = v.fixedUpdate; let steer = 0, throttle = 0.5;
      v.fixedUpdate = function (d) { v.controls.throttle = throttle; v.controls.steer = steer; v.controls.brake = throttle === 0; return fix.call(this, d); };
      const h0 = v.health, crash0 = v.crashes || 0; let low = 1e9, high = -1e9, exact = 0, bumps = 0, m = 0, lastY = 0, moved = 0; const x0 = v.pos.x, z0 = v.pos.z;
      await run(300, (i) => { throttle = i < 90 ? 0.5 : i < 150 ? -0.4 : 0; s.toLocal(v.pos.x, v.pos.y, v.pos.z, a); if (i > 60) { low = Math.min(low, a.y - F.y); high = Math.max(high, a.y - F.y); m++; if (off(s) < 0.002) exact++; if (Math.abs(v.vel.y) > 0.6) bumps++; } moved = Math.max(moved, Math.hypot(v.pos.x - x0, v.pos.z - z0)); });
      v.fixedUpdate = fix;
      say('a truck drives on a moored deck', v.alive && moved > 1.5 && high - low < 0.35 && low > 0 && bumps === 0 && v.health >= h0 && (v.crashes || 0) === crash0, `${v.def.label || v.spawn.type} on ${s.name}: moved ${moved.toFixed(1)} m, ${low.toFixed(2)}–${high.toFixed(2)} m over the deck, ${bumps} jolts, damage ${h0 - v.health}`);
      say('with it on deck her body follows every step', exact === m && !s.body.isSleeping(), `${exact} of ${m}`);
      v.exit(u, {}); await run(420);
      // (she wakes for a step whenever the swell has moved her a centimetre: at rest is most of the time, not every instant)
      let rests = 0, loose = 0; await run(240, () => { if (s.body.isSleeping()) rests++; if (s._loose) loose++; });
      say('left on the deck it is lashed, and she rests again', !!v._lash && v._lash.s === s && rests + loose > 72, `at rest ${rests} of 240 steps, something else loose nearby ${loose}`);
      const c1 = v.crashes || 0, h1 = v.health; await run(300); say('lashed on a resting ship it takes no harm', (v.crashes || 0) === c1 && v.health >= h1 && v.alive);
    }

    // ---- casting off, under way
    {
      const s = moored.find((k) => k.def.small && k.berth && !k.op && k.alive && k !== big[0]) || moored[1];
      s.depart = null; s.atBerth = false; s.moored = false; s.order = { kind: 'hold', x: s.pos.x, z: s.pos.z, t: S.time };
      let bad = 0, m = 0, w = 0; const c = S._control;
      S._control = function (k, d) { if (k !== s) return c.call(this, k, d); s.throttle = -0.4; s.rudder = 0; s.tug = false; };
      // (with nothing near she is one compound of the same boxes: never both, never neither)
      const whole = () => s.shelled ? s.shell.isEnabled() && s.colliders.every((k) => k === s.gateCol || !k.isEnabled()) : full(s) && !(s.shell && s.shell.isEnabled());
      await run(420, () => { if (Math.abs(s.speed) < 0.02) return; m++; const e = off(s); w = Math.max(w, e); if (e > 0.002 || !whole() || s.body.isSleeping()) bad++; });
      say('a ship under way: exact pose every step, her boxes one by one or as one', m > 100 && bad <= 1, `${s.name}, ${m} steps at up to ${Math.abs(s.speed).toFixed(1)} m/s, worst ${(w * 1000).toFixed(2)} mm, ${bad} off, as one now: ${!!s.shelled}`);
      // As one collider she must be the same ship to whatever meets her as with her boxes one by one: each trial is run both ways.
      const v = g.vehicles.list.find((k) => k.alive && !k.occupied && k.def.kind === 'ground' && !k.def.static && !k.trailer && !k.cargoOf && !k._lash);
      const put = S._shell, V = { x: 0, y: 0, z: 0 }, dir = new V3();
      const both = async (f) => { const r = []; for (const on of [false, true]) { S._shell = () => {}; put.call(S, s, on); r.push(await f()); } S._shell = put; return r; };
      // rays from all round
      const rays = []; for (let i = 0; i < 400; i++) { const A = i * 2.399963, R = s.radius + 20; rays.push([Math.cos(A) * R, 1 + (i % 20) * 1.1, Math.sin(A) * R, (i % 7 - 3) * 2, 1 + (i % 9), (i % 11 - 5) * 3]); }
      const seen = await both(async () => { await run(2); const o = []; for (const q of rays) { s.toWorld(q[0], q[1], q[2], a); s.toWorld(q[3], q[4], q[5], dir); dir.sub(a); const L = dir.length(); dir.divideScalar(L); const h = P.castRay(a.x, a.y, a.z, dir.x, dir.y, dir.z, L * 1.5, 0xffffffff); o.push(h.hit && h.target && h.target.ref === s ? h.toi : -1); } return o; });
      let diff = 0, met = 0; seen[0].forEach((t, i) => { if (t >= 0) met++; if (Math.abs(t - seen[1][i]) > 0.02) diff++; });
      say('as one collider: rays meet the same hull', met > 60 && diff === 0, `${met} of ${rays.length} rays meet her, ${diff} otherwise than with her boxes`);
      // a truck thrown at her side at 14 m/s: how deep it gets, and whether it feels the knock
      const thrown = await both(async () => {
        await run(30); s.toWorld(s.def.B / 2 + 9, s.def.D * 0.6, 0, a); s.toWorld(0, s.def.D * 0.6, 0, dir); dir.sub(a).normalize().multiplyScalar(14);
        v.health = v.def.health; v.body.setTranslation({ x: a.x, y: a.y, z: a.z }, true); v.body.setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }, true); v.body.setAngvel(V, true); v.body.setLinvel({ x: dir.x, y: 3, z: dir.z }, true); v.capture(); v._lastVel.set(dir.x, 3, dir.z);
        const c0 = v.crashes || 0; let deep = 1e9, knock = 0; await run(120, () => { if (!v.alive || (v.crashes || 0) > c0) knock = 1; const t = v.body.translation(); s.toLocal(t.x, t.y, t.z, a); deep = Math.min(deep, Math.abs(a.x)); }); return [deep, knock];
      });
      const side = s.def.B / 2;
      say('as one collider: her side stops what is thrown at it', thrown.every((t) => t[0] > side - 0.6 && t[1] > 0) && Math.abs(thrown[0][0] - thrown[1][0]) < 0.5, `beam ${side.toFixed(1)} m; nearest to her middle ${thrown.map((t) => t[0].toFixed(2)).join(' / ')} m, knocked ${thrown.map((t) => t[1]).join(' / ')}`);
      S._control = c;
    }

    // ---- sunk at her berth, and the new hull
    {
      const s = moored.find((k) => k.def.small && k.berth && k.alive && k.atBerth) || big[1], n0 = s.colliders.length;
      S._founder(s, 'FLOODING'); let w = 0; await run(120, () => { w = Math.max(w, off(s)); });
      say('sinking: her body goes down with her', w < 0.01 && !s.body.isSleeping() && full(s), `${s.name}, worst ${(w * 1000).toFixed(1)} mm`);
      s.sinking = 0.9999; await run(60); say('sunk: no box is left', s.sunk && s.colliders.length === 0);
      S.respawn(s); await run(180); say('new hull: every box, at her berth, at rest', !s.sunk && s.colliders.length === n0 && full(s) && off(s) < 0.02 && (s.body.isSleeping() || s._loose), `${n0} boxes, ${(off(s) * 1000).toFixed(1)} mm`);
    }
    return out;
  });
  for (const [name, ok, info] of res) { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); if (!ok) failures++; }
  console.log(`${errors.length ? 'FAIL' : 'PASS'}  no errors  ${errors.slice(0, 2).join(' | ')}`); if (errors.length) failures++;
} catch (e) { console.log('FAIL ', e.stack); failures++; }
await browser.close(); await server.close();
console.log(failures ? `${failures} failure(s)` : 'all passed');
process.exit(failures ? 1 : 0);
