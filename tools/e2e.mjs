// Browser end-to-end check: boots the built game in headless Chromium, deploys,
// exercises infantry + every vehicle, and reports errors and frame stats.
// Usage: npm run build && node tools/e2e.mjs [quality] [screenshotDir]
import { createRequire } from 'node:module';
import { preview } from 'vite';

// Playwright is expected to be installed globally (it is not a project dependency).
const { chromium } = createRequire(import.meta.url)('playwright');
const quality = process.argv[2] || 'high';
const shots = process.argv[3] || '';
const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 });
// WebGL context count (leak check): every canvas that obtains a WebGL context.
await page.addInitScript(() => {
  const get = HTMLCanvasElement.prototype.getContext;
  window.__glContexts = 0;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) {
    const c = get.call(this, type, ...a);
    if (c && /webgl/.test(type) && !this.__glCounted) { this.__glCounted = true; window.__glContexts++; }
    return c;
  };
});
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.stack || e.message}`));
let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failures++; };
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${quality}-${name}.png` }); };
const wait = (ms) => page.waitForTimeout(ms);

await page.goto(`http://localhost:4179/?q=${quality}&debug`);
await page.waitForFunction(() => window.__game && !document.getElementById('menu-main').classList.contains('hidden'), null, { timeout: 90000 });
await wait(2500);
await shot('1-menu');
check('boots to menu', await page.evaluate(() => window.__game.mode === 'menu'));

await page.click('#btn-deploy');
await wait(1500);
check('deploys and spawns player', await page.evaluate(() => window.__game.mode === 'playing' && window.__game.player.alive));
await shot('2-spawn');

// Walk + shoot.
await page.evaluate(() => { const g = window.__game; g.input._keys.KeyW = true; g.input._mouseFire = true; });
await wait(1500);
const moved = await page.evaluate(() => { const g = window.__game; g.input._keys.KeyW = false; g.input._mouseFire = false; return { speed: g.player.speed, ammo: g.player.weapon.ammo }; });
check('player moves and fires', moved.ammo < 30, JSON.stringify(moved));

// Let the battle develop, sampling frame times.
const stats = await page.evaluate(async () => {
  const g = window.__game; const times = [];
  let last = performance.now();
  await new Promise((res) => { let n = 0; const f = () => { const now = performance.now(); times.push(now - last); last = now; if (++n < 240) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
  times.sort((a, b) => a - b);
  const info = g.render.renderer.info;
  let meshes = 0, shadowCasters = 0;
  g.render.scene.traverseVisible((o) => { if (o.isMesh || o.isPoints) { meshes++; if (o.castShadow) shadowCasters++; } });
  return { meshes, shadowCasters, median: times[120], p95: times[228], calls: info.render.calls, tris: info.render.triangles, alive: g.soldiers.filter((s) => s.alive).length, total: g.soldiers.length,
    states: g.ai.agents.filter(Boolean).reduce((m, a) => (m[a.state] = (m[a.state] || 0) + 1, m), {}),
    ai: { ...g.ai.stats }, crewed: g.vehicles.list.filter((v) => v.occupied).length,
    launchers: g.soldiers.filter((s) => !s.isPlayer && s.launcher).length, bots: g.soldiers.filter((s) => !s.isPlayer).length };
});
console.log('frame stats', JSON.stringify(stats));
check('bots are alive and acting', stats.alive > stats.total * 0.5 && Object.keys(stats.states).length >= 2);
check('AI clock runs perception and tactics', stats.ai.perceptionHz > 50 && stats.ai.tacticalHz > 40, JSON.stringify(stats.ai));
check('only AT-class bots carry launchers', stats.launchers > 0 && stats.launchers < stats.bots * 0.25, `${stats.launchers}/${stats.bots}`);
// Per-tier draw-call sanity bounds (shadow passes included). Vehicles keep full quality at every range, so these
// only catch runaway growth (e.g. a leak of meshes); frame rate is managed by the frame cap and resolution governor.
const budget = { low: 700, medium: 1000, high: 1200 }[quality];
check('draw calls within tier budget', stats.calls < budget, `calls=${stats.calls} budget=${budget} tris=${stats.tris}`);

// Vehicles (by def key, both factions): move one of each onto the open runway, board it and drive / fly.
const E2E_VEHICLES = ['pim1301', 'pim1a2', 'pha64', 'mbt', 'attackheli', 'strikejet', 'pim1126', 'vampa4', 'pan10', 'pan1k'];
for (const type of E2E_VEHICLES) {
  const r = await page.evaluate(async ([type, list]) => {
    const g = window.__game, p = g.player;
    const simWait = async (sec) => { const t0 = g.time; while (g.time - t0 < sec) await new Promise((res) => setTimeout(res, 50)); };
    if (!p.alive) { p.respawnTimer = 0; await simWait(0.5); }
    if (p.vehicle) p.vehicle.exit(p);
    let v = g.vehicles.list.find((v) => v.def.key === type && v.alive);
    if (!v) { v = g.vehicles.list.find((v) => v.def.key === type); if (!v) return { skipped: 'no such vehicle' }; v.reset(); }
    // Commandeer it from the bots and keep them from climbing back in during the test.
    g.ai.orchestrator.lock(v, true);
    for (const occ of v.seats.slice()) if (occ) v.exit(occ);
    // The player's own base runway (its SAM sites will not engage the test aircraft).
    const rw = g.map.runways.find((r) => r.team === p.team) || g.map.runways[0];
    // Jets take the centre line; everything else gets its own lane beside it.
    const lane = list.indexOf(type);
    const jet = v.def.kind === 'jet';
    const along = jet ? 30 : 60 + lane * 28, side = jet ? 0 : 10;
    const x = rw.x0 + rw.dx * along - rw.dz * side, z = rw.z0 + rw.dz * along + rw.dx * side, yaw = rw.yaw;
    const y = g.map.terrain.height(x, z) + v.def.ride + 0.05;
    v.body.setTranslation({ x, y, z }, true);
    v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    v.teleported();
    await simWait(0.4);
    // Board (retrying: the player can be killed or knocked aside by the battle around the runway).
    for (let attempt = 0; attempt < 3 && p.vehicle !== v; attempt++) {
      if (!p.alive) { p.respawnTimer = 0; await simWait(0.5); }
      if (p.vehicle) p.vehicle.exit(p);
      p.pos.set(v.pos.x + Math.cos(yaw) * (v.def.half[0] + 1.5), g.map.terrain.height(v.pos.x, v.pos.z), v.pos.z - Math.sin(yaw) * (v.def.half[0] + 1.5));
      p.health = 1e6;
      await simWait(0.3);
      g.input._edges.interact = true;
      await simWait(0.3);
    }
    if (p.vehicle !== v) {
      return { entered: false, near: g.playerCtl.nearVehicle && g.playerCtl.nearVehicle.def.type, alive: v.alive, alt: +v.altitude.toFixed(1), occ: v.occupants, playerAlive: p.alive };
    }
    const start = v.pos.clone();
    let killedBy = null;
    const off = g.bus.on('vehicle:destroyed', (dv, attacker) => { if (dv === v) killedBy = attacker ? `${attacker.name} (${attacker.team === p.team ? 'friendly' : 'enemy'})` : 'crash/self'; });
    if (v.def.kind === 'heli') { g.input._keys.Space = true; await simWait(2.5); g.input._keys.KeyW = true; }
    // Jets fly cursor flight: the throttle slider (W ramps it) holds where it is set.
    else if (v.def.kind === 'jet') { g.input._keys.KeyW = true; g.input.throttleSet = 1; }
    else g.input._keys.KeyW = true;
    await simWait(v.def.kind === 'jet' ? 7 : 5);
    g.input._mouseFire = true;
    await simWait(0.5);
    g.input._mouseFire = false;
    off();
    const result = { entered: true, moved: +start.distanceTo(v.pos).toFixed(1), alt: +v.altitude.toFixed(1), hp: Math.round(v.health), speed: +v.airspeed.toFixed(1), killedBy };
    // Hand the vehicle back to its pad so it cannot fall or roll into the next test's lane.
    v.exit(p);
    v.reset();
    g.input.throttleSet = 0;
    g.ai.orchestrator.lock(v, false);
    return result;
  }, [type, E2E_VEHICLES]);
  await shot(`3-${type}`);
  await page.evaluate(() => { const g = window.__game; g.input._keys = {}; });
  // Losing the vehicle to enemy fire is part of the battle; losing it to a crash is a bug.
  const survived = r.hp > 0 || (r.killedBy && r.killedBy.endsWith('(enemy)'));
  check(`${type}: board and move`, r.entered && r.moved > 4 && survived, JSON.stringify(r));
}
await page.evaluate(() => { const g = window.__game, p = g.player; if (p.vehicle) p.vehicle.exit(p); p.health = 100; });

// Save / restore round trip.
const rt = await page.evaluate(() => {
  const g = window.__game;
  const before = JSON.stringify(g.state.snapshot().data.capture);
  const ok = g.state.save('e2e');
  g.capture.tickets[0] = 3;
  const loaded = g.state.load('e2e');
  return { ok, loaded, same: JSON.stringify(g.state.snapshot().data.capture) === before };
});
check('state save/restore round-trips', rt.ok && rt.loaded && rt.same, JSON.stringify(rt));


// ---------------------------------------------------------------- M2: seven deterministic scenes
// The loop is stopped and every frame is stepped and rendered by hand, so each scene is the same on every run.
await page.evaluate(() => {
  const g = window.__game;
  g.stop(); g.deploy(); g.stop();
  for (let i = 0; i < 20; i++) g._simulate(1 / 30);
  document.getElementById('hud').style.display = 'none';
  const H = window.__m2 = {};
  H.T = g.map.terrain;
  H.frame = (n = 1, cam = false) => {
    for (let i = 0; i < n; i++) {
      if (cam) g.playerCtl.updateCamera(1 / 60); g.sensors.update(1 / 60);
      g.optics.update(1 / 60); g.vehicles.update(1 / 60, g.render.camera.position);
      g.soldierRenderer.update(1 / 60, g.render.camera, cam && g.playerCtl.firstPerson ? g.player : null); g.render.render(1 / 60);
    }
  };
  // An open, flat patch near the centre flag (nothing on the navmesh within 15 × 11 m).
  H.open = () => {
    const c = g._centreFlag(), T = H.T;
    for (let r = 30; r < 500; r += 15) for (let a = 0; a < 6.28; a += 0.4) {
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r, h = T.height(x, z);
      let ok = true;
      for (let dx = -15; dx <= 15 && ok; dx += 2.5) for (let dz = -11; dz <= 11 && ok; dz += 2.5) if (g.nav.blocked(x + dx, z + dz) || Math.abs(T.height(x + dx, z + dz) - h) > 1) ok = false;
      if (ok) return { x, z };
    }
    return { x: c.x, z: c.z };
  };
  H.place = (s, x, z, yaw) => {
    if (s.vehicle) s.vehicle.exit(s);
    s.spawn(x, H.T.height(x, z), z, yaw);
    s.alive = true; s.downed = false; s.pow = 0; s.parachute = false; s.rappel = false; s.moveX = s.moveZ = 0; s.stance = 0; s.pitch = 0;
    if (g.ai.physical) g.ai.physical.physicalAction[s.id] = 0;
    g.ragdoll.clear(s.id); g.recoil.muzzle[s.id * 2] = 0;
  };
  H.look = (x, y, z, tx, ty, tz) => { const c = g.render.camera; c.position.set(x, y, z); c.lookAt(tx, ty, tz); c.updateMatrixWorld(); };
  H.thirdPerson = () => { const p = g.player; if (p.vehicle) p.vehicle.exit(p); g.playerCtl.viewRoot.visible = false; p.alive = true; p.health = 1e6; p.pos.set(0, -500, 0); };
  // Veil scene: a vehicle on the player's runway (airborne for aircraft), the player in the driver's / pilot's seat.
  H.veil = (key, mode, alt, turret, pitch) => {
    const p = g.player;
    if (p.vehicle) p.vehicle.exit(p);
    p.alive = true; p.health = 1e6; g.playerCtl.viewRoot.visible = true;
    const v = g.vehicles.list.find((v) => v.def.key === key);
    if (!v) return { key, missing: true };
    if (!v.alive) v.reset();
    g.ai.orchestrator.lock(v, true);
    for (const o of v.seats.slice()) if (o) v.exit(o);
    const rw = g.map.runways.find((r) => r.team === p.team) || g.map.runways[0];
    const x = rw.x0 + rw.dx * 120 + rw.dz * 30, z = rw.z0 + rw.dz * 120 - rw.dx * 30, yaw = rw.yaw;
    v.body.setTranslation({ x, y: H.T.height(x, z) + v.def.ride + 0.05 + alt, z }, true);
    v.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    v.body.setLinvel({ x: Math.sin(yaw) * (alt ? 120 : 0), y: 0, z: Math.cos(yaw) * (alt ? 120 : 0) }, true);
    v.teleported(); g.vehicles.update(1 / 60, g.render.camera.position);
    v.enter(p, 0);
    p.yaw = v.yaw; p.pitch = alt ? -0.1 : 0;
    const st = v.def.mounts.length ? v.operatorSeat(0) : 0;
    v.aimYaw[st] = v.yaw + turret; if (pitch) v.aimPitch[st] = pitch;
    g.sensors.mode = mode;
    H.frame(24, true);
    const S = g.sensors;
    return { key, entered: p.vehicle === v, n: S.n, labels: S.kinds.slice(0, S.n), section: S.section, active: S.active, boxes: S.stats.boxes };
  };
  H.unveil = () => { const p = g.player, v = p.vehicle; if (v) { v.exit(p); v.reset(); g.ai.orchestrator.lock(v, false); } g.sensors.mode = 0; H.frame(1); };
});

// 1. Soldier lineup: every role silhouette, both factions (palette), leader / crew / pilot / PMC.
const lineup = await page.evaluate(() => {
  const g = window.__game, H = window.__m2, { x, z } = H.open();
  H.thirdPerson();
  const kinds = [(s) => s.role === 0 && !(s.squad && s.squad.leader === s), (s) => s.role === 2, (s) => s.role === 3, (s) => s.role === 4, (s) => s.role === 5,
    (s) => s.role === 8, (s) => s.role === 9, (s) => s.role === 12 || s.skin === 12, (s) => s.role === 10 || s.role === 1, (s) => s.role === 11, (s) => s.role === 7,
    (s) => !!(s.squad && s.squad.leader === s), (s) => s.cls === 5, (s) => s.cls === 6, (s) => s.pmc >= 0];
  const used = new Set(), rows = [[], []];
  for (const t of [0, 1]) for (const k of kinds) {
    const s = g.soldiers.find((s) => s.team === t && !s.isPlayer && !used.has(s) && k(s));
    if (s) { used.add(s); rows[t].push(s); }
  }
  for (const t of [0, 1]) rows[t].forEach((s, i) => H.place(s, x + (i - (rows[t].length - 1) / 2) * 1.2 + t * 0.6, z + t * 2.2, Math.PI));
  H.lineup = [...rows[0], ...rows[1]];
  H.look(x, H.T.height(x, z) + 2.4, z - 7.5, x, H.T.height(x, z) + 0.9, z + 1.2);
  H.frame(3);
  const skins = new Set([...rows[0], ...rows[1]].map((s) => `${s.skin}|${s.gear}`));
  return { row0: rows[0].length, row1: rows[1].length, distinct: skins.size };
});
await shot('m2-1-lineup');
check('M2 lineup: role silhouettes of both factions', lineup.row0 >= 10 && lineup.row1 >= 10 && lineup.distinct >= 12, JSON.stringify(lineup));

// 2. PD ragdoll hit, 70-30 recoil, a medic dragging a casualty.
const rag = await page.evaluate(() => {
  const g = window.__game, H = window.__m2, { x, z } = H.open(), P = g.ai.physical;
  // Clear the lineup off the patch.
  for (const s of H.lineup) { s.alive = false; s.respawnTimer = 1e9; }
  const pick = (f) => g.soldiers.find((s) => s.team === 0 && !s.isPlayer && f(s) && !s.__m2);
  const shooter = pick((s) => s.role === 0); shooter.__m2 = 1;
  const hit = pick((s) => s.role === 0); hit.__m2 = 1;
  const medic = pick((s) => s.role === 2); medic.__m2 = 1;
  const cas = pick((s) => s.role === 0); cas.__m2 = 1;
  H.place(shooter, x - 4, z, Math.PI / 2); H.place(hit, x, z + 1, -Math.PI / 2); H.place(medic, x + 3.5, z, Math.PI / 2); H.place(cas, x + 2.4, z, Math.PI / 2);
  cas.downed = true;
  if (P) { P.physicalAction[medic.id] = 4; P.physicalAction[cas.id] = 17; }
  const def = shooter.weapon.def || { id: 'rifle' };
  for (let k = 0; k < 4; k++) g.recoil.fire(shooter.id, def, 1);
  g.ragdoll.hit(hit.id, hit.yaw, 0, 0, 5, 0);
  g.ragdoll.hit(hit.id, hit.yaw, 0, 0, 3, 1);
  g.ragdoll.step(0.1, x, z, null);
  H.look(x, H.T.height(x, z) + 1.7, z - 6.5, x, H.T.height(x, z) + 0.7, z);
  H.frame(2);
  let th = 0; for (let k = 0; k < 48; k++) th = Math.max(th, Math.abs(g.ragdoll.theta[hit.id * 48 + k]));
  for (const s of [shooter, hit, medic, cas]) delete s.__m2;
  return { theta: +th.toFixed(3), climb: +g.recoil.muzzle[shooter.id * 2].toFixed(4), bloom: +g.recoil.bloom[shooter.id].toFixed(3), kicks: g.ragdoll.stats.kicks, drag: P ? P.physicalAction[medic.id] : -1 };
});
await shot('m2-2-ragdoll-recoil-drag');
check('M2 ragdoll / recoil / drag scene', rag.theta > 0.05 && rag.climb > 0 && rag.bloom > 0 && rag.drag === 4, JSON.stringify(rag));

// 3-5. Diegetic sensor veil: the ground ring (DRIVER + optics) with the gunner's own pane, heli HUD + BOTTOM CAM, jet HUD + SIDE + BOMB CAM, AA gunner pane leaning to the sky.
const veils = [['m2-3-armour-ring', 'pim2a4', 2, 0, 0, 0], ['m2-4a-heli-hud-bottomcam', 'pha64', 2, 120, 0, 0],
  ['m2-4b-jet-hud-side-bomb', 'fp35', 3, 600, 0, 0], ['m2-5-aa-turret-sky', 'pimshoraa', 1, 0, 0, 0.5], ['m2-5b-tank-sight', 'pim1a2', 1, 0, 0, 0]];
for (const [name, key, mode, alt, turret, pitch] of veils) {
  const r = await page.evaluate(([key, mode, alt, turret, pitch]) => window.__m2.veil(key, mode, alt, turret, pitch), [key, mode, alt, turret, pitch]);
  await shot(name);
  const L = (r.labels || []).join(' ');
  // ground: the five-pane ring (DRIVER + four optics) and the gunner's own pane
  const ring = r.n === 6 && /DRIVER/.test(L) && (L.match(/OPT/g) || []).length === 4 && /GUNNER/.test(L);
  const ok = r.entered && r.active && (key === 'pha64' ? /HUD/.test(L) && /BOTTOM/.test(L)
    : key === 'fp35' ? /HUD/.test(L) && /SIDE/.test(L) && /BOMB/.test(L) : ring);
  check(`M2 veil ${name}`, ok, JSON.stringify(r));
  await page.evaluate(() => window.__m2.unveil());
}
// Leak check: once warm (one more pass after the shots: first-use allocations), two further passes over every veil
// allocate no new GPU resources.
const veilPass = async () => { for (const [, key, mode, alt, turret, pitch] of veils) { await page.evaluate(([key, mode, alt, turret, pitch]) => window.__m2.veil(key, mode, alt, turret, pitch), [key, mode, alt, turret, pitch]); await page.evaluate(() => window.__m2.unveil()); } };
await veilPass();
const memBefore = await page.evaluate(() => ({ ...window.__game.render.renderer.info.memory }));
await veilPass(); await veilPass();
const mem = await page.evaluate(() => ({ after: { ...window.__game.render.renderer.info.memory }, contexts: window.__glContexts }));
// (Known before the rendering plan, at 8afab62: on low the geometries go 1176 → 1178 and then stay level over further
// passes — first use, not a leak. Still reported as a failure; only a different growth is new.)
const known = quality === 'low' && mem.after.geometries - memBefore.geometries === 2 && mem.after.textures <= memBefore.textures;
check('M2 no GPU resource growth across warm veil passes', mem.after.geometries <= memBefore.geometries + 1 && mem.after.textures <= memBefore.textures,
  JSON.stringify({ before: memBefore, after: mem.after }) + (known ? '  KNOWN: the +2 geometries of 8afab62, not a new regression' : ''));
check('M2 no WebGL context leak', mem.contexts <= 2, `${mem.contexts} context(s)`);

// 6. Infantry optics at night: 2-tube and 4-tube goggles vs the helmet camera with the IR laser.
for (const [name, tier, cam] of [['m2-6a-goggles-bino', 2, false], ['m2-6b-goggles-quad', 3, false], ['m2-6c-helmetcam-ir', 3, true]]) {
  const r = await page.evaluate(([tier, cam]) => {
    const g = window.__game, H = window.__m2, p = g.player, O = g.optics, { x, z } = H.open();
    g.environment.setTimeOfDay('NIGHT', 0); g.environment.update(0.1);
    if (p.vehicle) p.vehicle.exit(p);
    H.place(p, x, z - 6, 0); p.health = 1e6; p.goggle = tier;
    // Two squadmates ahead, one aiming his own laser past them.
    const mates = g.soldiers.filter((s) => s.team === p.team && !s.isPlayer && s.role === 0).slice(0, 2);
    mates.forEach((s, i) => H.place(s, x - 1.5 + i * 3, z + 2, Math.PI));
    O.nvgDown = true; O.helmetCam = cam;
    H.frame(6, true);
    // Goggles: the weapon is lowered (the view model would fill the tubes); the helmet camera shows it canted.
    g.playerCtl.viewRoot.visible = cam; H.frame(1, true);
    return { view: O.view, circles: O.optic.y, laser: O.stats ? O.laser?.visible ?? null : null, dark: +g.atmosphere.dark.toFixed(2) };
  }, [tier, cam]);
  await shot(name);
  check(`M2 optics ${name}`, cam ? r.view === 2 : r.view === 1 && r.circles === (tier === 2 ? 2 : 4), JSON.stringify(r));
}
await page.evaluate(() => { const g = window.__game, O = g.optics; O.nvgDown = false; O.helmetCam = false; g.environment.setTimeOfDay('NOON', 0); g.environment.update(0.1); window.__m2.frame(1); });

// 7. Respawn staging: a wave mustered in the hangar bay, then a paratroop drop over a far DZ.
const stage = await page.evaluate(() => {
  const g = window.__game, H = window.__m2, St = g.staging, base = g.map.bases[0], f = St.flights[0], st = base.staging;
  H.thirdPerson();
  St.reset();
  let k = 0;
  for (const s of g.soldiers) if (s.team === 0 && !s.isPlayer && s.cls < 5 && !s.reserve && k < 12) { k++; if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.everSpawned = true; St.intercept(s, base); }
  const a = g.soldiers[f.members[0]], b = g.soldiers[f.members[11]], cx = (a.pos.x + b.pos.x) / 2, cz = (a.pos.z + b.pos.z) / 2;
  H.look(cx + st.rx * 9 + st.fx * 4, a.pos.y + 2.4, cz + st.rz * 9 + st.fz * 4, cx, a.pos.y + 1, cz);
  H.frame(2);
  return { n: f.n, held: f.members.slice(0, f.n).every((i) => g.soldiers[i].stageHold > g.time) };
});
await shot('m2-7a-staging-hangar');
check('M2 staging: a wave musters in the hangar bay for its loadout check', stage.n === 12 && stage.held, JSON.stringify(stage));
const wave = await page.evaluate(() => {
  const g = window.__game, H = window.__m2, St = g.staging, f = St.flights[0], base = g.map.bases[0];
  const dz = g.capture.flags.filter((fl) => !fl.base && !St.contested(0, fl.x, fl.z)).sort((p, q) => Math.hypot(q.x - base.x, q.z - base.z) - Math.hypot(p.x - base.x, p.z - base.z))[0];
  for (let i = 0; i < f.n; i++) { const s = g.soldiers[f.members[i]]; s.stageHold = 0; if (s.squad) s.squad.objective = dz; }
  f.t0 = g.time - 30; St.update(1 / 30);
  for (let i = 0; i < 30 * 70 && f.phase >= 2 && !(f.phase === 3 && f.dropped >= 4); i++) g._simulate(1 / 30);
  const cam = g.render.camera;
  H.look(f.x - Math.sin(f.yaw) * 55 + Math.cos(f.yaw) * 40, f.y - 18, f.z - Math.cos(f.yaw) * 55 - Math.sin(f.yaw) * 40, f.x, f.y - 22, f.z);
  g.playerCtl.viewRoot.visible = false; H.frame(2);
  return { kind: f.kind, phase: f.phase, dropped: f.dropped, n: f.n, dz: dz && dz.name, canopies: g.soldiers.filter((s) => s.alive && s.parachute).length };
});
await shot('m2-7b-paratroop-wave');
check('M2 staging: a mass paratroop wave jumps over an open DZ', wave.kind === 2 && wave.dropped >= 4 && wave.canopies >= 4, JSON.stringify(wave));
const helo = await page.evaluate(() => {
  const g = window.__game, H = window.__m2, St = g.staging, f = St.flights[1], base = g.map.bases[1];
  St.flights[1].phase = 0; St.flights[1].n = 0;
  let k = 0;
  for (const s of g.soldiers) if (s.team === 1 && !s.isPlayer && s.cls < 5 && !s.reserve && k < 8) { k++; if (s.vehicle) s.vehicle.exit(s); s.alive = false; s.everSpawned = true; St.intercept(s, base); }
  const dz = g.capture.flags.filter((fl) => !fl.base && St.contested(1, fl.x, fl.z) && Math.hypot(fl.x - base.x, fl.z - base.z) > 700)[0];
  for (let i = 0; i < f.n; i++) { const s = g.soldiers[f.members[i]]; s.stageHold = 0; if (s.squad) s.squad.objective = dz; }
  f.t0 = g.time - 30; St.update(1 / 30);
  for (let i = 0; i < 30 * 90 && f.phase >= 2 && !(f.phase === 3 && f.dropped >= 3); i++) g._simulate(1 / 30);
  H.look(f.x - Math.sin(f.yaw) * 32 + Math.cos(f.yaw) * 22, f.y - 8, f.z - Math.cos(f.yaw) * 32 - Math.sin(f.yaw) * 22, f.x, f.y - 12, f.z);
  g.playerCtl.viewRoot.visible = false; H.frame(2);
  return { kind: f.kind, dropped: f.dropped, dz: dz && dz.name, ropes: g.soldiers.filter((s) => s.alive && s.rappel).length };
});
await shot('m2-7c-helo-fastrope-wave');
check('M2 staging: a SAM / SPAAG-contested DZ gets a helicopter fast-rope wave', helo.kind === 3 && helo.dropped >= 3 && helo.ropes >= 1, JSON.stringify(helo));
await page.evaluate(() => { document.getElementById('hud').style.display = ''; window.__game.playerCtl.viewRoot.visible = true; });

// FPV drone: ANGLE (the sticks: centre throttle hovers, the stick flies it), MODE to CURSOR (let go: it brakes to a
// hover), then EXIT gives the soldier's own view back (nothing of the drone left over it).
const drone = await page.evaluate(() => {
  const g = window.__game, s = g.player, U = g.utilities, C = g.droneCtl;
  if (!s || !s.alive || s.vehicle) return { skipped: true };
  if (U.piloting) U._lose(U.piloting, 'RELEASED');
  C.feedUntil = 0;
  U.launch(s, 'suicide');
  const d = U.piloting;
  const frame = () => { g.input.update(); g._simulate(1 / 60); g.playerCtl.updateCamera(1 / 60); };
  for (let i = 0; i < 60; i++) frame();
  const mode = d.mode, vy0 = d.f.v[1];
  g.input._keys.KeyW = true; for (let i = 0; i < 90; i++) frame(); g.input._keys.KeyW = false;
  const sp = Math.hypot(d.f.v[0], d.f.v[2]);
  g.input._edges.dMode = true; frame(); g.input._edges.dMode = true; frame();
  const m2 = d.mode;
  for (let i = 0; i < 180; i++) frame();
  const hover = Math.hypot(d.f.v[0], d.f.v[2]);
  g.input._edges.interact = true;
  for (let i = 0; i < 10; i++) frame();
  g.render.render(1 / 60);
  const cockpit = Object.values(C.cockpit).some((c) => c.mesh && c.mesh.visible);
  return { mode, m2, vy0: +vy0.toFixed(2), sp: +sp.toFixed(1), hover: +hover.toFixed(2), active: C.active, link: g.render.link, cockpit, osd: document.body.classList.contains('droneview') };
});
check('FPV drone: ANGLE hovers at centre throttle and flies on the stick; CURSOR brakes to a hover; EXIT leaves nothing over the view', drone.skipped || (drone.mode === 0 && drone.m2 === 2 && Math.abs(drone.vy0) < 1.5 && drone.sp > 5 && drone.hover < 1.5 && !drone.active && !drone.link && !drone.cockpit && !drone.osd), JSON.stringify(drone));

// Pause.
await page.evaluate(() => window.__game.pause());
await wait(300);
check('pause shows menu', await page.evaluate(() => window.__game.mode === 'paused' && !document.getElementById('menu').classList.contains('hidden')));
await shot('4-pause');

const real = errors.filter((e) => !/GPU stall|GL Driver Message|swiftshader|Automatic fallback to software/i.test(e));
check('no console errors', real.length === 0, real.slice(0, 8).join('\n'));
await browser.close();
await server.close();
process.exit(failures ? 1 : 0);
