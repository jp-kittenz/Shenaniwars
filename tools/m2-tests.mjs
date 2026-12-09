// M2 unit tests: anatomy, PD active ragdoll, 70-30 recoil, diegetic sensor veil panes, respawn staging waves and
// conversational bot dialogue. Run with `npm test` or `node tools/m2-tests.mjs`.
import * as THREE from 'three';
import { Anatomy, Zone, Wound, CRITICAL_BLOOD, roundClass } from '../src/systems/anatomy.ts';
import { ActiveRagdoll, RagHit, RagLod } from '../src/physics/active-ragdoll.ts';
import { RecoilSolver } from '../src/weapons/recoil-solver.ts';
import { RECOIL_SPLIT, RagdollBody } from '../src/entities/soldier-skeleton.ts';
import { DiegeticSensors } from '../src/render/diegetic-sensors.ts';
import { sensorRig } from '../src/data/naming-registry.ts';
import { VEHICLE_DEFS } from '../src/entities/vehicle-defs.js';
import { RespawnStaging, Insert } from '../src/systems/respawn-staging.ts';
import { RadioDialogue, Ph, RCh } from '../src/ai/radio-dialogue.ts';
import { Conversation, Talk } from '../src/ai/conversation.ts';
import { Role } from '../src/ai/roles.ts';
import { WeaponHandling, assistPick } from '../src/weapons/weapon-handling.ts';

let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failures++; };
const B = 16;

// ---------------------------------------------------------------- soldiers and a minimal game

const soldier = (id, team = 0, x = 0, z = 0, o = {}) => ({
  id, team, kind: 'soldier', alive: true, downed: false, pow: 0, isPlayer: false, vehicle: null, squad: null, role: Role.SOLDIER, skin: 0,
  pos: new THREE.Vector3(x, 0, z), yaw: 0, stance: 0, grounded: true, speed: 0, walkPhase: 0, moveX: 0, moveZ: 0, name: `T-${String(id).padStart(3, '0')}`, lastDamageTime: -100, mobility: 1, crawl: false,
  weapon: { reloading: false }, ai: { reset() {} }, everSpawned: true, reserve: false, cls: 0, stageHold: 0, staged: 0, respawnTimer: 0,
  spawn(px, py, pz, yaw) { this.pos.set(px, py, pz); this.yaw = yaw; this.alive = true; },
  ...o,
});
const game = (n = 8) => {
  const g = { time: 100, soldiers: [], bus: { on() {}, emit() {} }, ai: null, pose: null, player: null };
  for (let i = 0; i < n; i++) g.soldiers.push(soldier(i));
  return g;
};

// ---------------------------------------------------------------- anatomy

{
  const g = game(4); const A = new Anatomy(g); g.anatomy = A;
  g.recoil = new RecoilSolver(g);
  const s = g.soldiers[0];
  A.spawn(s);
  check('anatomy: rifleman wears a helmet and a level-3 plate', A.helmet[0] === 2 && A.plate[0] === 3, `helmet ${A.helmet[0]} plate ${A.plate[0]}`);
  const m1 = A.hit(s, Zone.THORAX_CARDIOPULMONARY, 28, false);
  check('anatomy: the plate stops a class-2 round to the thorax', m1 < 0.5 && !(A.wounds[0] & Wound.THORAX), `×${m1}`);
  const m2 = A.hit(s, Zone.THORAX_CARDIOPULMONARY, 60, false);
  check('anatomy: a class-4 round defeats it — thorax wound, airway falls, bleeding', m2 > 1 && (A.wounds[0] & Wound.THORAX) && A.airwayPatency[0] < 1 && A.bleedRate[0] > 0, `×${m2} airway ${A.airwayPatency[0].toFixed(2)}`);
  check('anatomy: round classes rise with damage', roundClass(20) === 1 && roundClass(40) === 3 && roundClass(100) === 5);

  const l = g.soldiers[1]; A.spawn(l);
  A.hit(l, Zone.LIMB_SKELETAL_L, 30, false);
  const limp = l.mobility;
  A.hit(l, Zone.LIMB_SKELETAL_R, 30, false);
  check('anatomy: one leg hit limps, both legs crawl', limp < 0.65 && limp > 0.4 && !A.crawling(0) && A.crawling(1) && l.crawl, `one ${limp.toFixed(2)} both ${l.mobility.toFixed(2)}`);
  const a = g.soldiers[2]; A.spawn(a);
  A.hit(a, Zone.LIMB_SKELETAL_R, 30, true);
  check('anatomy: an arm hit raises weapon sway', g.recoil.armSway[2] > 1.5 && a.mobility === 1, `sway ×${g.recoil.armSway[2].toFixed(2)}`);

  const b = g.soldiers[3]; A.spawn(b);
  A.hit(b, Zone.LIMB_ARTERIAL_L, 30, false);
  const r0 = A.bleedRate[3];
  A.treat(b, false);
  check('anatomy: a tourniquet stops arterial bleeding', (A.wounds[3] & Wound.TQ) && A.bleedRate[3] < r0 * 0.3, `${r0.toFixed(2)} → ${A.bleedRate[3].toFixed(2)} %/s`);
  A.bloodVolume[3] = CRITICAL_BLOOD - 1;
  check('anatomy: below 45 % blood the patient is critical', A.critical(3));
  A.hospital(b);
  check('anatomy: hospital (tent / ambulance) restores the patient', A.bloodVolume[3] >= 85 && A.wounds[3] === 0 && !A.critical(3) && b.mobility > 0.85, `blood ${A.bloodVolume[3]} mobility ${b.mobility.toFixed(2)}`);
}

// ---------------------------------------------------------------- PD active ragdoll + 70-30 recoil

{
  const g = game(3); const R = new ActiveRagdoll(g); g.ragdoll = R;
  g.soldiers[1].pos.set(200, 0, 0);
  R.hit(0, 0, 3, 0, 0, RagHit.LEG_L);
  R.hit(1, 0, 3, 0, 0, RagHit.LEG_L);
  let peak = 0;
  const thighL = (0 * B + RagdollBody.THIGH_L) * 3;
  for (let k = 0; k < 6; k++) { R.step(1 / 60, 0, 0, null); for (let a = 0; a < 3; a++) peak = Math.max(peak, Math.abs(R.theta[thighL + a])); }
  check('ragdoll: a leg impulse swings the struck thigh, its Kp relaxed', peak > 0.02 && R.relax[0 * B + RagdollBody.THIGH_L] > 0.5, `θ peak ${peak.toFixed(3)} rad`);
  check('ragdoll: a hit promotes to FULL articulation; beyond 90 m otherwise PROXY', R.lod[0] === RagLod.FULL && R.lod[1] === RagLod.FULL);
  for (let k = 0; k < 60 * 4; k++) R.step(1 / 60, 0, 0, null);
  check('ragdoll: the PD servo settles back onto the animation — and stays awake, balancing', R.awake[0] === 1 && Math.abs(R.theta[thighL]) < 0.01 && R.stats.balancing === 3, `awake ${R.awake[0]} θ ${R.theta[thighL].toFixed(4)}`);
  R.hit(1, 0, 3, 0, 0, RagHit.TORSO); for (let k = 0; k < 60 * 3.5; k++) R.step(1 / 60, 0, 0, null);
  R.kickBody(1, RagdollBody.SPINE_UPPER, 0.5, 0, 0); R.step(1 / 60, 0, 0, null);
  check('ragdoll: a far soldier past his promotion runs the 4-body proxy', R.lod[1] === RagLod.PROXY, `lod ${R.lod[1]}`);
  g.soldiers[2].alive = false; R.hit(2, 0, 3, 0, 0, RagHit.HEAD); R.step(1 / 60, 0, 0, null);
  check('ragdoll: KIA is limp (Kp 0) and cleared', R.stiff[2] === 0 && !R.awake[2]);
  g.soldiers[0].downed = true; R.step(1 / 60, 0, 0, null);
  check('ragdoll: unconscious is near-limp', Math.abs(R.stiff[0] - 0.05) < 1e-6);

  const S = new RecoilSolver(g); g.recoil = S;
  const k0 = R.stats.kicks;
  S.fire(0, { id: 'rifle' }, 1);
  const rifle = S.bloom[0];
  S.fire(1, { id: 'svd' }, 1);
  check('recoil: 70-30 split — the shoulder share into the ragdoll, the wrist share into climb and bloom', RECOIL_SPLIT[0] === 0.7 && RECOIL_SPLIT[1] === 0.3 && R.stats.kicks === k0 + 2 && S.muzzle[0] > 0 && rifle > 0, `bloom ${rifle.toFixed(3)}`);
  check('recoil: a full-power 7.62 kicks harder than the 5.45 rifle', S.bloom[1] > rifle, `svd ${S.bloom[1].toFixed(3)}`);
  S.fire(2, { id: 'rifle' }, 0.5);
  check('recoil: a braced stance halves it', Math.abs(S.bloom[2] - rifle * 0.5) < 1e-6);
  check('recoil: the spread multiplier carries the bloom', Math.abs(S.spreadMul(0) - (1 + rifle)) < 1e-6);
  for (let k = 0; k < 60 * 3; k++) S.update(1 / 60, 3);
  check('recoil: climb and bloom spring back to zero', S.bloom[0] === 0 && S.muzzle[0] === 0);
}

// ---------------------------------------------------------------- diegetic sensor veil panes

{
  const findDef = (pred) => { for (const k in VEHICLE_DEFS) { const d = { ...VEHICLE_DEFS[k], key: k }, r = sensorRig(d); if (pred(d, r)) return d; } return null; };
  const tank = findDef((d, r) => d.kind === 'ground' && r.opticPanes.includes('GUNNER') && r.opticPanes.includes('DRIVER'));
  const aa = findDef((d, r) => r.opticPanes.includes('AA_TURRET'));
  const heli = findDef((d, r) => r.opticPanes.includes('BOTTOM_CAM'));
  const jet = findDef((d, r) => r.opticPanes.includes('BOMB_CAM'));
  const none = findDef((d, r) => r.opticCapability === 'NONE');
  const ringHull = findDef((d, r) => ['DRIVER', 'OPT1', 'OPT2', 'OPT3', 'OPT4'].every((p) => r.opticPanes.includes(p))) || tank;
  const g = { render: { post: { sceneRT: { depthTexture: null } }, scene: { add() {} } }, player: null };
  const V = new DiegeticSensors(g);
  const veh = (def, aim = 0) => ({ def, pos: new THREE.Vector3(), yaw: 0, aimYaw: [aim, aim, aim], aimPitch: [0, 0, 0], seats: [], operatorSeat: () => 0, forward: (o) => o.set(0, 0, 1), dmgState: null, opticsDead: false });
  const build = (v) => { V.mode = 2; V.n = 0; V.build(v, sensorRig(v.def)); return V; };
  const label = (dx, dy, dz) => { const i = V.paneAt(dx, dy, dz); return i < 0 ? 'NORMAL VIEW' : V.labels[i]; };
  check('veil: found a tank, an AA, a helicopter, a jet and an optic-less vehicle in the roster', tank && aa && heli && jet && none, [tank, aa, heli, jet, none].map((d) => d && d.key).join(' '));
  build(veh(ringHull));
  const ring = [label(0, -0.05, 1), label(Math.sin(1.05), -0.05, Math.cos(1.05)), label(0, -0.05, -1), label(Math.sin(0.55), 0, Math.cos(0.55))];
  check('veil (sketch 1): DRIVERS VIEW ahead, OPT 3 front-left, OPT 2 behind, a NORMAL VIEW gap between', /DRIVER/.test(ring[0]) && ring[1] === 'OPT 3' && ring[2] === 'OPT 2' && ring[3] === 'NORMAL VIEW', `${ringHull.key}: ${ring.join(' | ')}`);
  check('veil (sketch 2): the turret GUNNER pane over the hull DRIVER optic = MERGE', V.overlaps() >= 1, `${V.overlaps()} overlap(s)`);
  build(veh(tank, 1.2));
  check('veil: the GUNNER pane follows the turret', /GUN/.test(label(Math.sin(1.2), 0, Math.cos(1.2))));
  build(veh(aa));
  check('veil (sketch 5): AA — a sky TURRET pane overhead plus the DRIVER pane', /TURRET/.test(label(0, 0.8, 0.6)) && /DRIVER/.test(label(0, -0.05, 1)), `${label(0, 0.8, 0.6)} / ${label(0, -0.05, 1)}`);
  build(veh(heli));
  check('veil (sketch 3): heli — HUD ahead and a thermal BOTTOM CAM below', /HUD/.test(label(0, 0, 1)) && /BOTTOM/.test(label(0, -0.85, 0.5)) && V.pb[V.paneAt(0, -0.85, 0.5)].x >= 2);
  build(veh(jet));
  check('veil (sketch 4): jet — HUD, SIDE CAM both sides and the BOMB CAM', /HUD/.test(label(0, 0, 1)) && /SIDE/.test(label(Math.sin(0.8) * 0.9, -0.44, Math.cos(0.8) * 0.9)) && /SIDE/.test(label(-Math.sin(0.8) * 0.9, -0.44, Math.cos(0.8) * 0.9)) && /BOMB/.test(label(0, -0.66, 0.75)));
  build(veh(none));
  check('veil: NONE optic capability has zero panes', V.n === 0);
  const hurt = veh(tank); hurt.dmgState = { worst: () => 0.2 };
  build(veh(tank)); const w0 = V.pa[0].z;
  build(hurt);
  check('veil: optics damage narrows the panes and tears the image', V.pa[0].z < w0 * 0.8 && V.pb[0].z > 0.5, `${w0.toFixed(2)} → ${V.pa[0].z.toFixed(2)} rad, dmg ${V.pb[0].z.toFixed(2)}`);
}

// ---------------------------------------------------------------- respawn staging

{
  const g = game(20);
  const base = { x: -1000, z: 0, infantry: { x: -1000, z: 0 }, spawnPoints: [], staging: { x: -1000, z: 0, fx: 1, fz: 0, rx: 0, rz: -1, yaw: Math.PI / 2 } };
  const near = { name: 'NEAR', x: -600, z: 0 }, far = { name: 'FAR', x: 500, z: 0 };
  const sq = { objective: far };
  g.map = { bases: [base, { ...base, x: 1000 }], terrain: { baseHeight: () => 0, half: 1140 } };
  g.capture = { flags: [near, far] };
  g.vehicles = { list: [] };
  g.radioDialogue = null;
  const St = new RespawnStaging(g);
  const vis = () => ({ root: { visible: false, position: { set() {} }, rotation: { set() {} } }, rotors: [] });
  St.flights[0].plane = vis(); St.flights[0].heli = vis();
  for (let i = 0; i < 8; i++) { const s = g.soldiers[i]; s.squad = sq; s.alive = false; St.intercept(s, base); }
  const a = g.soldiers[0], b = g.soldiers[1], e = g.soldiers[4];
  check('staging: the wave musters in formation in the hangar bay, a metre apart, facing the doors', a.alive && Math.abs(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) - 1) < 0.01 && Math.abs(e.pos.x - (a.pos.x - 1.1)) < 0.01 && a.yaw === base.staging.yaw);
  St.update(1 / 30);
  check('staging: nobody moves before the loadout check is done', St.flights[0].phase === 1 && a.stageHold > g.time);
  g.time += 7; St.update(1 / 30);
  check('staging: a far, open DZ launches a paratroop wave — the stick boards (off the map, no casualty)', St.flights[0].kind === Insert.PARA && St.flights[0].phase === 2 && !a.alive && a.staged === 2 && a.respawnTimer === Infinity);
  let t = 0;
  while (St.flights[0].phase !== 0 && t < 120) { g.time += 1 / 30; t += 1 / 30; St.update(1 / 30); }
  const jumped = g.soldiers.slice(0, 8).filter((s) => s.alive && s.parachute).length;
  check('staging: the transport crosses the DZ and all 8 jump under canopy', jumped === 8 && St.stats.dropped === 8, `${jumped}/8 in ${t.toFixed(0)} s`);
  // A SPAAG on the far DZ: the wave goes in by helicopter and fast-ropes.
  g.vehicles.list.push({ alive: true, team: 1, def: { role: 'aa', type: 'spaag' }, pos: { x: 700, z: 0 } });
  check('staging: an enemy SAM / SPAAG umbrella contests the DZ', St.contested(0, far.x, far.z) && !St.contested(0, near.x, near.z) && !St.contested(1, far.x, far.z));
  for (let i = 8; i < 16; i++) { const s = g.soldiers[i]; s.squad = sq; s.alive = false; s.parachute = false; St.intercept(s, base); }
  g.time += 7; St.update(1 / 30);
  check('staging: a contested DZ falls back to the base helicopter', St.flights[0].kind === Insert.HELO && St.stats.contested === 1);
  t = 0; while (St.flights[0].phase !== 0 && t < 180) { g.time += 1 / 30; t += 1 / 30; St.update(1 / 30); }
  check('staging: the helicopter hovers at 25 m and all 8 fast-rope', g.soldiers.slice(8, 16).every((s) => s.alive && s.rappel), `${t.toFixed(0)} s`);
  const nsq = { objective: near };
  for (let i = 16; i < 20; i++) { const s = g.soldiers[i]; s.squad = nsq; s.alive = false; St.intercept(s, base); }
  g.time += 30; St.update(1 / 30);
  check('staging: a DZ in walking range sends the wave out on foot', St.stats.ground === 1 && g.soldiers[16].alive && g.soldiers[16].stageHold === 0);
  const p = soldier(0, 0, 0, 0, { isPlayer: true });
  check('staging: players and vehicle crews are never held', !St.intercept(p, base) && !St.intercept(soldier(1, 0, 0, 0, { cls: 5 }), base));
}

// ---------------------------------------------------------------- conversational bot dialogue

{
  const g = game(8);
  g.map = { terrain: { size: 2280 } }; g.capture = { flags: [] };
  const sq = { id: 3, count: 4, members: [0, 1, 2, 3], leader: null };
  for (let i = 0; i < 4; i++) { g.soldiers[i].squad = sq; g.soldiers[i].pos.set(i * 3, 0, 0); }
  sq.leader = g.soldiers[0];
  const enemy = soldier(7, 1, 100, 0);
  g.soldiers[7] = enemy;
  g.player = soldier(6, 0, 20, 0, { isPlayer: true });
  let tier = 0;
  g.fieldOps = { social: { tier: () => tier } };
  const RD = new RadioDialogue(g);
  const T = new Conversation(g, RD); RD.talk = T;
  const ring = RD.rings[0];
  const last = (k = 0) => { const i = ring.newest(k); return i < 0 ? null : { ph: ring.ph[i], ch: ring.ch[i], text: RD.text(0, i) }; };
  T.onHit(g.soldiers[1], enemy, false);
  const call = last();
  check('talk: a squadmate calls the hit on SQUAD', call && call.ph === Ph.MATE_HIT && call.ch === RCh.SQUAD && call.text.includes('T-001'), call && call.text);
  g.time += 1.5; T.update(0.5);
  const ans = last();
  check('talk: the wounded man answers that he is still in it', ans && ans.ph === Ph.HIT_OK && ans.text.startsWith('T-001'), ans && ans.text);
  const n0 = ring.count;
  T.onHit(g.soldiers[2], enemy, false);
  check('talk: non-clutter — the same squad stays quiet inside its cool-down', ring.count === n0 && T.stats.throttled === 1);
  g.time += 20; tier = 2; g.soldiers[2].downed = true;
  T.onHit(g.soldiers[2], enemy, true);
  g.time += 1.5; T.update(0.5);
  check('talk: BATTLE_BUDDY — his buddy calls it personally, the downed man calls for a medic', last(1).ph === Ph.BUDDY_HIT && last().ph === Ph.HIT_BAD, `${last(1).text} / ${last().text}`);
  g.soldiers[2].downed = false; tier = 0;
  g.time += 20; T.saved(3, 0, false); g.time += 2; T.update(0.5);
  check('talk: SAVIOR — the man pulled out thanks his saviour, who answers', last(1).ph === Ph.THANKS && last().ph === Ph.WELCOME && last(1).text.includes('T-000'), `${last(1).text} / ${last().text}`);
  g.time += 20; T.saved(1, 2, true); g.time += 2; T.update(0.5);
  check('talk: LIFE_DEBT once the gratitude makes them sworn', last(1).ph === Ph.LIFE_DEBT, last(1).text);
  g.time += 20; const dead = g.soldiers[3]; dead.alive = false;
  T.venge(g.soldiers[0], dead); g.time += 2; T.update(0.5);
  check('talk: VENGEANCE for a fallen buddy', last().ph === Ph.VENGE && last().text.includes('T-003'), last().text);
  g.time += 20;
  g.ai = { st: { suppression: new Float32Array(8).fill(0.8) } };
  g.soldiers[1].weapon.reloading = true;
  T.update(1);
  check('talk: reloading under suppression asks for cover', last().ph === Ph.RELOAD, last().text);
  const c0 = ring.count;
  enemy.squad = { id: 20, count: 1, members: [7], leader: enemy }; T.onHit(enemy, g.soldiers[0], false);
  check('talk: the other side is off the air (only the player\'s side is heard)', ring.count === c0);
  g.soldiers[5].squad = { id: 9, count: 1, members: [5], leader: null }; g.soldiers[5].pos.set(2000, 0, 0);
  T.breach(g.soldiers[5]);
  check('talk: out of earshot stays off the air', ring.count === c0 && T.stats.offAir >= 2);
  const sf = { id: 11, count: 2, members: [4, 5], leader: null, sf: 0, sfName: 'VIPER' };
  g.soldiers[4].squad = sf; g.soldiers[5].squad = sf; g.soldiers[4].pos.set(25, 0, 0); g.soldiers[5].pos.set(27, 0, 0);
  g.time += 20; T.breach(g.soldiers[4]);
  check('talk: an SF breach goes out on SPF', last().ph === Ph.BREACH && last().ch === RCh.SPF, last().text);
  check('talk: every exchange kind is wired', [Talk.MATE_HIT, Talk.BUDDY_HIT, Talk.RELOAD, Talk.BREACH, Talk.THANKS, Talk.LIFE_DEBT, Talk.VENGE].every((k) => T.stats.byKind[k] > 0), Array.from(T.stats.byKind).join(','));
}

// ── Weapon handling: inertia, collision, loose arms, aim assist ─────────────────────────────────────────────────
{
  const dt = 1 / 60;
  const H = new WeaponHandling(); H.setWeapon('ak12');
  for (let i = 0; i < 10; i++) H.step(dt, 0, 0, 0, 0, 0, 0, true, 0, false);
  // A quick swing left: 0.4 rad over 0.1 s.
  let yaw = 0, peak = 0;
  for (let i = 0; i < 6; i++) { yaw += 0.4 / 6; H.step(dt, yaw, 0, 0, 0, 0, 0, true, 0, false); peak = Math.min(peak, H.yaw); }
  check('handling: the gun trails a swing (offset opposite the turn)', peak < -0.08, peak.toFixed(3));
  check('handling: and cants into the turn', H.roll < -0.01, H.roll.toFixed(3));
  let over = 0;
  for (let i = 0; i < 90; i++) { H.step(dt, yaw, 0, 0, 0, 0, 0, true, 0, false); over = Math.max(over, H.yaw); }
  check('handling: it overshoots a little and settles back on the hold', over > 0.003 && over < 0.08 && Math.abs(H.yaw) < 0.004, `${over.toFixed(4)} → ${H.yaw.toFixed(4)}`);
  const lag = (id, ads) => {
    const h = new WeaponHandling(); h.setWeapon(id);
    h.step(dt, 0, 0, 0, 0, 0, 0, true, ads, false);
    let y = 0, p = 0; for (let i = 0; i < 6; i++) { y += 0.05; h.step(dt, y, 0, 0, 0, 0, 0, true, ads, false); p = Math.min(p, h.yaw); }
    return -p;
  };
  check('handling: a heavy rifle swings further than a PDW', lag('sv98', 0) > lag('pdw', 0) * 1.2, `${lag('sv98', 0).toFixed(3)} vs ${lag('pdw', 0).toFixed(3)}`);
  check('handling: aiming down the sights braces it', lag('ak12', 1) < lag('ak12', 0) * 0.7, `${lag('ak12', 1).toFixed(3)} vs ${lag('ak12', 0).toFixed(3)}`);
  const h2 = new WeaponHandling(); h2.setWeapon('ak12');
  h2.step(dt, 0, 0, 0, 0, 5, 5, true, 0, false); h2.step(dt, 0, 0, 0, 0, 0, 0, true, 0, false);
  for (let i = 0; i < 3; i++) h2.step(dt, 0, 0, 0, 0, 0, 0, true, 0, false);
  check('handling: stopping short throws the gun forward', h2.z > 0.002, h2.z.toFixed(4));
  const h3 = new WeaponHandling(); h3.step(dt, 0, 0, 0, 0, 0, 0, true, 0, false); h3.fired(1, 0.5);
  for (let i = 0; i < 3; i++) h3.step(dt, 0, 0, 0, 0, 0, 0, true, 0, false);
  check('handling: a shot kicks the muzzle up', h3.pitch > 0.01, h3.pitch.toFixed(4));
  // Collision: barrel 0.3 m from a wall with a 0.8 m reach tucks and blocks; open air releases.
  const h4 = new WeaponHandling();
  for (let i = 0; i < 30; i++) h4.collide(dt, 0.3, 0.8);
  check('handling: a gun pushed into a wall tucks back and will not fire', h4.tuck > 0.8 && h4.blocked(), h4.tuck.toFixed(3));
  for (let i = 0; i < 60; i++) h4.collide(dt, 0.8, 0.8);
  check('handling: and comes back out in the open', h4.tuck < 0.05 && !h4.blocked(), h4.tuck.toFixed(3));
  const h5 = new WeaponHandling(); h5.vYaw = 2; h5.collide(dt, 0.2, 0.8);
  check('handling: swung into a wall it bounces off', h5.vYaw < 0 && h5.stats.bumps === 1, h5.vYaw.toFixed(3));
  // Loose arms: bone lengths hold, the elbow trails a hand that moves, then settles at the natural elbow.
  const h6 = new WeaponHandling(), out = new Float64Array(3);
  const U = 0.3, F = 0.28;
  for (let i = 0; i < 60; i++) h6.elbowStep(0, 0, 0, 0, 0, -0.1, 0.45, 0, -0.3, 0.2, U, F, dt, out);
  const len = (ax, ay, az, bx, by, bz) => Math.hypot(ax - bx, ay - by, az - bz);
  check('handling: elbow keeps both bone lengths', Math.abs(len(out[0], out[1], out[2], 0, 0, 0) - U) < 0.02 && Math.abs(len(out[0], out[1], out[2], 0, -0.1, 0.45) - F) < 0.02,
    `${len(out[0], out[1], out[2], 0, 0, 0).toFixed(3)} / ${len(out[0], out[1], out[2], 0, -0.1, 0.45).toFixed(3)}`);
  const ex0 = out[0];
  for (let i = 0; i < 3; i++) h6.elbowStep(0, 0.3 * (i + 1) / 3, 0, 0, 0.3 * (i + 1) / 3, -0.1, 0.45, 0.3 * (i + 1) / 3, -0.3, 0.2, U, F, dt, out);
  check('handling: a swung arm\'s elbow lags behind the hand (loose)', out[0] - ex0 < 0.3 - 0.02, (out[0] - ex0).toFixed(3));
  // Aim assist: picks the enemy nearest the crosshair inside the cone, never a friend or the dead.
  const mk = (x, z, team, alive = true) => ({ pos: { x, y: 0, z }, team, alive, stance: 0, downed: false, pow: 0, vehicle: null });
  const sol = [mk(0, 50, 0), mk(2, 50, 1), mk(0.5, 50, 1, false), mk(30, 50, 1), mk(0.2, 200, 1)];
  const pk = new Float64Array(4);
  const i = assistPick(0, 1.2, 0, 0, 0, 1, sol, 0, 0.06, 150, pk);
  check('handling: aim assist picks the live enemy near the crosshair (not friend, corpse, far or out of cone)', i === 1 && pk[3] < 0.05, `${i} ${pk[3].toFixed(3)}`);
  check('handling: no target outside the cone', assistPick(0, 1.2, 0, 1, 0, 0, sol, 0, 0.06, 150, pk) === -1);
}

// ---------------------------------------------------------------- continuous balance (every living soldier)
{
  const g = game(4); const R = new ActiveRagdoll(g); g.ragdoll = R;
  const s = g.soldiers[0], dt = 1 / 60;
  const run = (n, fn) => { for (let k = 0; k < n; k++) { if (fn) fn(k); g.time += dt; R.step(dt, 0, 0, null); } };
  run(120);
  let sway = 0, maxL = 0;
  run(240, () => { sway = Math.max(sway, Math.abs(R.lean[0] - R.lean[2])); maxL = Math.max(maxL, Math.abs(R.lean[0]), Math.abs(R.lean[1])); });
  check('balance: standing still he is never frozen (postural sway) and never off balance', R.awake[0] === 1 && maxL > 0.002 && maxL < 0.03 && R.stats.stumbles === 0, `max lean ${maxL.toFixed(4)}`);
  // Sets off at a run (5 m/s, instantly, as the AI moves him): leans into it, arms and head lag, no stumble.
  let fwd = 0, armLag = 0;
  const armX = (0 * 16 + RagdollBody.FOREARM_R) * 3;
  run(60, () => { s.pos.z += 5 * dt; s.speed = 5; s.walkPhase += 5 * dt * 2.1; fwd = Math.max(fwd, R.lean[0]); armLag = Math.min(armLag, R.theta[armX]); });
  check('balance: setting off he leans into it, his arms lag behind', fwd > 0.03 && armLag < -0.02, `lean ${fwd.toFixed(3)} arm ${armLag.toFixed(3)}`);
  check('balance: heel strikes jolt the chain as he runs', R.stats.footfalls >= 3, `${R.stats.footfalls}`);
  let roll = 0;
  run(40, (k) => { s.yaw += 1.2 * dt; s.pos.x += Math.sin(s.yaw) * 5 * dt; s.pos.z += Math.cos(s.yaw) * 5 * dt; s.walkPhase += 5 * dt * 2.1; roll = Math.max(roll, R.lean[1]); });
  check('balance: running a left turn he leans into it', roll > 0.03, roll.toFixed(3));
  let back = 0, head = 0;
  const headX = (0 * 16 + RagdollBody.HEAD) * 3;
  run(60, () => { s.speed = 0; back = Math.min(back, R.lean[0]); head = Math.max(head, R.theta[headX]); });
  check('balance: stopping short he brakes back and the head pitches on over (inertia), no stumble', back < -0.02 && head > 0.01 && R.stats.stumbles === 0, `lean ${back.toFixed(3)} head ${head.toFixed(3)} stumbles ${R.stats.stumbles}`);
  // A blast to his left side: knocked off balance — stumbles toward it, arms out, and recovers.
  run(120);
  R.hit(0, s.yaw, -Math.cos(s.yaw) * 15, 9, Math.sin(s.yaw) * 15, RagHit.BLAST);
  let st = 0, rMin = 0, armOut = 0;
  const uaL = (0 * 16 + RagdollBody.UPPER_ARM_L) * 3;
  run(30, () => { st = Math.max(st, R.stumble[0]); rMin = Math.min(rMin, R.lean[1]); armOut = Math.min(armOut, R.theta[uaL + 2]); });
  check('balance: a blast knocks him off balance — he stumbles away from it, arms out', st > 0 && R.stats.stumbles === 1 && rMin < -0.12 && armOut < -0.05, `stumble ${st.toFixed(2)} roll ${rMin.toFixed(3)} arm ${armOut.toFixed(3)}`);
  const dir = R.stumbleDir[0] * -Math.cos(s.yaw) + R.stumbleDir[1] * Math.sin(s.yaw);
  check('balance: the catch steps go the way he is falling (to his right)', dir > 0.8, dir.toFixed(2));
  run(180);
  check('balance: and he recovers his balance', Math.abs(R.lean[0]) < 0.03 && Math.abs(R.lean[1]) < 0.03 && R.stumble[0] === 0, `${R.lean[0].toFixed(3)} ${R.lean[1].toFixed(3)}`);
  // A hard landing: the knees give.
  const calf = (0 * 16 + RagdollBody.CALF_L) * 3;
  s.grounded = false; run(30, () => { s.pos.y -= 7 * dt; });
  let knee = 0; s.grounded = true;
  run(20, (k) => { knee = Math.max(knee, R.theta[calf]); });
  check('balance: landing from a drop the knees take it', R.stats.landings === 1 && knee > 0.03, `knee ${knee.toFixed(3)}`);
  // Riders: a vehicle braking throws the seated torso forward.
  const r = g.soldiers[1]; r.vehicle = {}; run(30, () => { r.pos.z += 10 * dt; });
  let rf = 0; run(40, (k) => { r.pos.z += Math.max(0, 10 - k * 0.5) * dt; rf = Math.max(rf, R.lean[2]); });
  check('balance: seated, a braking vehicle throws him forward and the hips catch him', R.mode[1] === 1 && rf > 0.03, rf.toFixed(3));
  const p = g.soldiers[2]; p.stance = 2; run(90);
  check('balance: prone / downed bodies lie flat (no lean)', R.mode[2] === 3 && Math.abs(R.lean[4]) < 1e-3);
  g.soldiers[3].alive = false; run(2);
  check('balance: the dead do not balance', R.awake[3] === 0 && R.stats.balancing === 3);
}

console.log(failures ? `\n${failures} M2 test(s) FAILED` : '\nall M2 tests passed');
process.exit(failures ? 1 : 0);
