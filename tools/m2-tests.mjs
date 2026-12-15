// M2 unit tests: anatomy, PD active ragdoll, 70-30 recoil, diegetic sensor veil panes, respawn staging waves and
// conversational bot dialogue. Run with `npm test` or `node tools/m2-tests.mjs`.
import * as THREE from 'three';
import { Anatomy, Zone, Wound, CRITICAL_BLOOD, roundClass, Out, Organ, Bone, Reg, HEART_DOWN, BONE_HEAL } from '../src/systems/anatomy.ts';
import { ActiveRagdoll, RagHit, RagLod } from '../src/physics/active-ragdoll.ts';
import { RecoilSolver } from '../src/weapons/recoil-solver.ts';
import { RECOIL_SPLIT, RagdollBody } from '../src/entities/soldier-skeleton.ts';
import { DiegeticSensors } from '../src/render/diegetic-sensors.ts';
import { LOCK_TIME, lockProgress } from '../src/weapons/lock-on.ts';
import { sensorRig } from '../src/data/naming-registry.ts';
import { VEHICLE_DEFS } from '../src/entities/vehicle-defs.js';
import { RespawnStaging, Insert } from '../src/systems/respawn-staging.ts';
import { RadioDialogue, Ph, RCh } from '../src/ai/radio-dialogue.ts';
import { Conversation, Talk } from '../src/ai/conversation.ts';
import { Role } from '../src/ai/roles.ts';
import { WeaponHandling, assistPick } from '../src/weapons/weapon-handling.ts';
import { GunBody } from '../src/weapons/gun-body.ts';
import { GaitSway } from '../src/weapons/gait-sway.ts';
import { DroneFlight, DRONE_SPEC, LINK_FLOOR } from '../src/systems/drone-flight.ts';
import { Brass } from '../src/render/brass.js';
import { Inventory } from '../src/systems/inventory.js';

let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failures++; };
const B = 16;

// ---------------------------------------------------------------- soldiers and a minimal game

const soldier = (id, team = 0, x = 0, z = 0, o = {}) => ({
  id, team, kind: 'soldier', alive: true, downed: false, pow: 0, isPlayer: false, vehicle: null, squad: null, role: Role.SOLDIER, skin: 0,
  pos: new THREE.Vector3(x, 0, z), yaw: 0, stance: 0, name: `T-${String(id).padStart(3, '0')}`, lastDamageTime: -100, mobility: 1, crawl: false,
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
  const g = game(12); const A = new Anatomy(g); g.anatomy = A;
  g.recoil = new RecoilSolver(g);
  g.combat = { kill(s, a, x, y, z, why) { s.alive = false; s.why = why; } };
  const s = g.soldiers[0];
  A.spawn(s);
  check('anatomy: rifleman wears a helmet and a level-3 plate', A.helmet[0] === 2 && A.plate[0] === 3, `helmet ${A.helmet[0]} plate ${A.plate[0]}`);
  // soldier at the origin facing +z: +x is his left; a round from the front travels -z
  const o1 = A.bullet(s, 0.15, 1.3, 0.1, 0, -1, 28, false);
  check('anatomy: the plate stops a class-2 round to the chest — a blunt hit, pain, no wound', !A.lastPen && A.lastBlunt && !(A.wounds[0] & Wound.THORAX) && A.pain[0] < 1 && o1 !== Out.DEATH, `pain ${A.pain[0].toFixed(2)}`);
  const o2 = A.bullet(s, -0.15, 1.3, 0.1, 0, -1, 60, false);
  check('anatomy: a class-4 round defeats it — chest wound, a lung, bleeding (no hit-points involved)', A.lastPen && (A.wounds[0] & Wound.THORAX) && A.bleedRate[0] > 0 && (A.organs[0] & Organ.LUNG_R), `out ${o2} organ ${A.lastOrgan} bleed ${A.bleedRate[0].toFixed(2)}`);
  check('anatomy: round classes rise with damage', roundClass(20) === 1 && roundClass(40) === 3 && roundClass(100) === 5);
  // armour degradation: class-3 rounds into one spot of a class-3 plate get through sooner or later
  const w = g.soldiers[1]; A.spawn(w);
  let through = -1;
  for (let k = 0; k < 40 && through < 0; k++) { g.time = 200 + k * 0.37; w.alive = true; A.bullet(w, 0.12, 1.25, 0.1, 0, -1, 40, false); if (A.lastPen) through = k; }
  check('anatomy: armour degradation — repeated stops wear a spot until a round goes through', through > 0 && A.vestWear(1) > 0.4, `through after ${through} stops, wear ${A.vestWear(1).toFixed(2)}`);
  // the brain
  const h = g.soldiers[2]; A.spawn(h); A.helmet[2] = 0;
  check('anatomy: a round to the unprotected head (brain) is instant death', A.bullet(h, 0, 1.65, 0.05, 0, -1, 30, true) === Out.DEATH && A.lastOrgan === Organ.BRAIN);
  // the helmet: knocked flat and dazed
  const hm = g.soldiers[3]; A.spawn(hm);
  const oh = A.bullet(hm, 0, 1.7, 0.05, 0, -1, 25, true);
  check('anatomy: a helmet stop knocks him flat and dazes him (slow pain refill)', oh === Out.KNOCK && A.knocked(3) && A.dazeUntil[3] > g.time && A.painSlowUntil[3] > g.time);
  // the heart: a vignette that closes (down), then death without a medic
  const ht = g.soldiers[4]; A.spawn(ht); A.plate[4] = 0;
  let heart = false;
  for (let k = 0; k < 30 && !heart; k++) { A.spawn(ht); A.plate[4] = 0; g.time = 300 + k * 0.53; A.bullet(ht, 0.04, 1.3, 0.1, 0, -1, 40, false); heart = (A.organs[4] & Organ.HEART) !== 0; }
  const t0 = g.time;
  g.time = t0 + HEART_DOWN + 0.5;
  const downNow = A.mustBeDown(4);
  for (let k = 0; k < 120 && ht.alive; k++) { g.time += 0.5; A.update(0.5); }
  check('anatomy: the heart — down within seconds, dead without a medic', heart && downNow && !ht.alive && /CARDIAC|BLED/.test(ht.why), `${ht.why} at +${(g.time - t0).toFixed(0)} s`);
  // legs
  g.time = 400;
  const l = g.soldiers[5]; A.spawn(l);
  A.hit(l, Zone.LIMB_SKELETAL_L, 25, false);
  const limp = l.mobility;
  A.breakBone(l, Bone.THIGH_L); A.breakBone(l, Bone.SHIN_R);
  check('anatomy: one leg hit limps; a femur and a tibia broken leave him down (immobilised)', limp < 0.7 && limp > 0.4 && A.mustBeDown(5) && l.crawl, `one ${limp.toFixed(2)} both ${l.mobility.toFixed(2)}`);
  A.treat(l, false, 2);
  check('anatomy: splints set the leg bones (a friend can), and they knit in tens of seconds', A.splinted[5] === (Bone.THIGH_L | Bone.SHIN_R) && !A.mustBeDown(5) && BONE_HEAL[Math.log2(Bone.THIGH_L)] < 60);
  // arms
  const a = g.soldiers[6]; A.spawn(a);
  A.hit(a, Zone.LIMB_SKELETAL_R, 30, true);
  check('anatomy: an arm hit raises weapon sway', g.recoil.armSway[6] > 1.3 && a.mobility === 1, `sway ×${g.recoil.armSway[6].toFixed(2)}`);
  // arterial bleed and the tourniquet
  const b = g.soldiers[7]; A.spawn(b);
  b.isPlayer = true; // (no self-aid in the tick)
  A.regBleed[7 * 17 + Reg.THIGH_L] = 1.6; A.hurtMask[7] |= 1 << Reg.THIGH_L; A.recomputeBleed(7); A.derive(b);
  const r0 = A.bleedRate[7];
  A.tourniquet(7);
  check('anatomy: a tourniquet stops arterial bleeding', (A.wounds[7] & Wound.TQ) && A.bleedRate[7] < r0 * 0.3, `${r0.toFixed(2)} → ${A.bleedRate[7].toFixed(2)} %/s`);
  A.bloodVolume[7] = CRITICAL_BLOOD - 1;
  check('anatomy: below 45 % blood the patient is critical', A.critical(7));
  A.hospital(b);
  check('anatomy: hospital restores the patient', A.bloodVolume[7] >= 85 && !A.critical(7) && b.mobility > 0.85, `blood ${A.bloodVolume[7]} mobility ${b.mobility.toFixed(2)}`);
  // pain tolerance
  const p = g.soldiers[8]; A.spawn(p);
  for (let k = 0; k < 12; k++) { g.time = 500 + k * 0.1; A.bullet(p, 0.1 * (k % 3), 1.28, 0.1, 0, -1, 20, false); }
  check('anatomy: blunt hits on the vest run the pain meter dry — knocked flat, then limping', A.painOut[8] === 1 && A.knocked(8) && p.mobility < 0.6, `pain ${A.pain[8].toFixed(2)} mobility ${p.mobility.toFixed(2)}`);
  for (let k = 0; k < 60; k++) { g.time += 0.5; A.update(0.5); }
  check('anatomy: the pain meter refills and the limp goes', A.painOut[8] === 0 && A.pain[8] >= 1);
  // blasts: red mist at the centre, a limb torn off further out
  const m = g.soldiers[9]; A.spawn(m);
  check('anatomy: a blast at its centre leaves nothing (red mist, death)', A.blast(m, 0.95, 260) === Out.DEATH && A.lastMist);
  const d = g.soldiers[10]; A.spawn(d);
  let lost = 0;
  for (let k = 0; k < 20 && !lost; k++) { A.spawn(d); d.alive = true; g.time = 600 + k * 0.41; const o = A.blast(d, 0.62, 160); if (A.lostMask[10] && o !== Out.DEATH) lost = A.lostMask[10]; }
  check('anatomy: closer blasts dismember — a limb gone, down, bleeding fast', lost !== 0 && A.mustBeDown(10) === !!(lost & ((1 << 9) | (1 << 10) | (1 << 11) | (1 << 12) | (1 << 15) | (1 << 16))) && A.bleedRate[10] > 1.5, `lost ${lost.toString(2)} (${A.lossClass(10)})`);
  const c = g.soldiers[11]; A.spawn(c);
  A.dismember(c, Reg.FARM_L, false);
  check('anatomy: a lost forearm — minor, one arm (pistol only), the stump closes under a medic', A.lossClass(11) === 'minor' && c.oneArm && (A.treat(c, true, 3), A.bleedRate[11] < 0.5));
  // the spine
  A.spawn(c); A.breakBone(c, Bone.SPINE);
  check('anatomy: a broken spine keeps him down until a medic (tier 3)', A.mustBeDown(11) && A.tierNeeded(11) === 3 && (A.treat(c, false, 2), A.mustBeDown(11)) && (A.treat(c, true, 3), !A.mustBeDown(11)));
  check('anatomy: vitality mirrors the body (100 whole)', (A.spawn(c), A.vitality(11) > 99));
}

// ---------------------------------------------------------------- organic anatomy: first aid tiers, burns, losses

{
  const g = game(12); const A = new Anatomy(g); g.anatomy = A;
  g.recoil = new RecoilSolver(g);
  g.combat = { kill(s, a, x, y, z, why) { s.alive = false; s.why = why; } };
  const I = new Inventory(g);
  const kit = () => ({ util: {}, bag: { tourniquet: 2, gauze: 5, bandageRoll: 5, splint: 2, npa: 2, txa: 1, morphine: 1 }, quick: [] });
  const me = g.soldiers[0], buddy = g.soldiers[1], medic = g.soldiers[2];
  medic.role = Role.MEDIC;
  for (const s of [me, buddy, medic]) { A.spawn(s); s.kit = kit(); }
  // an arterial thigh wound and a chest wound on `me`
  A.regBleed[0 * 17 + Reg.THIGH_L] = 1.5; A.regBleed[0 * 17 + Reg.CHEST] = 0.5; A.hurtMask[0] |= (1 << Reg.THIGH_L) | (1 << Reg.CHEST); A.recomputeBleed(0);
  const b0 = A.bleedRate[0];
  const t1 = I.use(me, me, 'tourniquet');
  check('first aid: tier 1 — a tourniquet on yourself stops the arterial limb bleed', t1 === 'TOURNIQUET ON' && A.bleedRate[0] < b0 && (A.tqMask[0] & (1 << Reg.THIGH_L)), `${t1} ${b0.toFixed(2)} → ${A.bleedRate[0].toFixed(2)}`);
  I.use(me, me, 'gauze');
  check('first aid: self-packing reaches the limbs, not the trunk', !(A.dressMask[0] & (1 << Reg.CHEST)), `dress ${A.dressMask[0].toString(2)}`);
  const t2 = I.use(buddy, me, 'gauze');
  check('first aid: tier 2 — a friend packs the chest wound too', /TRUNK/.test(t2) && (A.dressMask[0] & (1 << Reg.CHEST)), t2);
  A.airwayPatency[0] = 0.4;
  const t3 = I.use(me, me, 'npa');
  check('first aid: an airway is not something you put in yourself (needs buddy aid, not spent)', t3 === 'NEEDS BUDDY AID' && me.kit.bag.npa === 2, t3);
  const t4 = I.use(buddy, me, 'npa');
  check('first aid: a friend opens the airway', t4 !== '' && A.airwayPatency[0] >= 0.89, `${t4} ${A.airwayPatency[0]}`);
  check('first aid: TXA is a medic\'s (tier 3)', I.use(buddy, me, 'txa') === 'NEEDS A MEDIC' && /TXA/.test(I.use(medic, me, 'txa')));
  A.breakBone(me, Bone.SHIN_L);
  const s1 = I.use(me, me, 'splint');
  check('first aid: you can splint your own leg (two hands)', s1 === 'SPLINTED' && (A.splinted[0] & Bone.SHIN_L), s1);
  A.breakBone(me, Bone.FARM_R);
  const s2 = I.use(me, me, 'splint');
  check('first aid: a broken forearm leaves one hand — your own arm needs a friend', s2 === 'NEEDS TWO HANDS' && me.oneArm, s2);
  check('first aid: a friend splints the arm', I.use(buddy, me, 'splint') === 'SPLINTED (T-000)' && (A.splinted[0] & Bone.FARM_R));
  // no hands, one hand
  const h = g.soldiers[3]; A.spawn(h); h.kit = kit(); A.regBleed[3 * 17 + Reg.SHIN_R] = 1.2; A.recomputeBleed(3);
  h.noArms = true;
  check('first aid: no hands, no self aid', I.use(h, h, 'tourniquet') === 'NO HANDS TO WORK WITH' && h.kit.bag.tourniquet === 2);
  h.noArms = false; h.oneArm = true;
  check('first aid: one hand still works a tourniquet, not a roll bandage', I.use(h, h, 'tourniquet') === 'TOURNIQUET ON' && I.use(h, h, 'bandageRoll') === 'NEEDS TWO HANDS');
  // the special tier: treating a downed enemy
  const sf = g.soldiers[7], foe = g.soldiers[8]; A.spawn(sf); A.spawn(foe); sf.kit = kit(); sf.team = 0; foe.team = 1; foe.downed = true;
  A.regBleed[8 * 17 + Reg.THIGH_R] = 1.5; A.recomputeBleed(8);
  let caught = '';
  g.fieldOps = { rise() {}, surrender(s, t, why) { s.pow = 1; caught = why; } };
  check('first aid: special tier — a rifleman will not treat the enemy (not spent)', I.use(buddy, foe, 'tourniquet') === 'ONLY SPECIAL FORCES TREAT THE ENEMY' && buddy.kit.bag.tourniquet === 2);
  sf.role = Role.SF;
  const e1 = I.use(sf, foe, 'tourniquet');
  check('first aid: special tier — SF treat a downed enemy and take him prisoner', /PRISONER/.test(e1) && foe.pow === 1 && /special forces/.test(caught), e1);
  delete g.fieldOps;
  // burns
  const f = g.soldiers[4]; A.spawn(f);
  for (let k = 0; k < 40 && !f.burning; k++) { g.time += 0.25; A.burnTick(f, 1, 0.25); }
  const p0 = A.pain[4];
  for (let k = 0; k < 12; k++) { g.time += 0.25; A.burnTick(f, 0, 0.25); }
  check('burns: standing in fire sets the clothes alight; it spreads and drains pain', f.burning && A.burn[4] > 0.3 && A.pain[4] < p0, `burn ${A.burn[4].toFixed(2)} pain ${p0.toFixed(2)} → ${A.pain[4].toFixed(2)}`);
  let out = false; for (let k = 0; k < 10 && !out; k++) out = A.patOut(f, 0.22);
  check('burns: patting puts it out', out && !f.burning && A.burn[4] === 0);
  const fd = g.soldiers[5]; A.spawn(fd); fd.downed = true; A.burn[5] = 0.8; fd.burning = true;
  let res = 0; for (let k = 0; k < 80 && res !== Out.DEATH; k++) { g.time += 0.25; res = A.burnTick(fd, 0, 0.25); }
  check('burns: down and burning, he burns to death', res === Out.DEATH);
  // losses, the body handed over
  const am = g.soldiers[6]; A.spawn(am); A.dismember(am, Reg.FARM_R, false);
  check('dismemberment: a forearm is a minor loss (one arm)', A.lossClass(6) === 'minor' && am.oneArm, A.lossClass(6));
  const lg = g.soldiers[7]; A.spawn(lg); A.dismember(lg, Reg.THIGH_L, true);
  check('dismemberment: a leg is extreme', A.lossClass(7) === 'extreme');
  const npc = g.soldiers[8]; A.spawn(npc); A.copyState(am, npc);
  check('STOP FIGHTING: the body handed to an NPC keeps its losses and blood', A.lostMask[8] === A.lostMask[6] && A.bloodVolume[8] === A.bloodVolume[6] && npc.oneArm);
  // heart minigame result
  const hp = g.soldiers[9]; A.spawn(hp); hp.heartGame = g.time; A.heartResult(hp, false);
  check('adrenaline: failing the heartbeat minigame is a heart attack', !hp.alive && hp.why === 'HEART ATTACK' && !hp.heartGame);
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
  check('ragdoll: the PD servo settles back onto the animation and sleeps', !R.awake[0] && R.theta[thighL] === 0, `awake ${R.awake[0]}`);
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

// ---------------------------------------------------------------- diegetic sensor veil panes (AR screens)

{
  const def = (k) => ({ ...VEHICLE_DEFS[k], key: k });
  const cam = { position: new THREE.Vector3(0, 6, -14), fov: 72 };
  const g = { render: { post: { sceneRT: { depthTexture: null } }, scene: { add() {} }, baseFov: 72, camera: cam }, player: null, time: 10 };
  const V = new DiegeticSensors(g);
  const veh = (d, aim = 0, pitch = 0) => ({ def: d, pos: new THREE.Vector3(0, 1, 0), yaw: 0, aimYaw: [aim, aim, aim], aimPitch: [pitch, pitch, pitch], seats: [], operatorSeat: () => 0, forward: (o) => o.set(0, 0, 1), dmgState: null, opticsDead: false, weapons: [] });
  const build = (v, mode = 2) => { V.mode = mode; V.n = 0; V.build(v, sensorRig(v.def)); return V; };
  const kinds = () => V.kinds.slice(0, V.n).join(' ');
  const idx = (k) => V.kinds.slice(0, V.n).indexOf(k);
  const az = (i) => Math.atan2(V.px[i] - V.center.x, V.pz[i] - V.center.z);
  const P = new THREE.Vector3();
  const self = () => { for (let i = 0; i < V.n; i++) { const c = V.corner(i, 0, 0); if (!V.paneAtOnly(i, c.x, c.y, c.z)) return false; } return true; };
  const tank = def('pim1a2'), th = tank.half;
  build(veh(tank));
  const ring = [...Array(V.n).keys()].filter((i) => V.kinds[i] !== 'GUNNER');
  const azs = ring.map((i) => az(i));
  check('veil (ground sketch): the common ring — five flat panes around the hull, the front one the DRIVER\'s, symmetric, the rear open',
    ring.length === 5 && idx('DRIVER') >= 0 && Math.abs(az(idx('DRIVER'))) < 1e-6 && Math.abs(azs.reduce((a, b) => a + b, 0)) < 1e-4 && azs.filter((a) => a > 0.5).length === 2 && azs.filter((a) => a < -0.5).length === 2 && V.paneAt(0, 0.2, -1) < 0 && self(), kinds());
  const D = idx('DRIVER'), height = V.surf(D, 0, 1, P).y - V.surf(D, 0, -1, P).y, vh = 2 * th[1] + 1;
  const O = idx('OPT'), botY = (i) => V.surf(i, 0, -1, P).y;
  check('veil: ground panes stand well clear of the hull and are large (≥ 1.5 × the hull\'s half diagonal away, front ≥ 1.75 × its height tall)',
    V.radius >= 1.5 * Math.hypot(th[0], th[2]) && height >= 1.75 * vh && V.hh[O] * 2 >= 1.75 * vh, `R ${V.radius.toFixed(1)} m, ${height.toFixed(1)} m tall`);
  const gapF = V.surf(D, 0, -1, P).z - th[2], gapS = Math.min(...ring.filter((i) => i !== D).map((i) => { V.surf(i, 0, -1, P); return Math.max(Math.abs(P.x) - th[0], Math.abs(P.z) - th[2]); }));
  check('veil: the panes stand about 4–5 m clear of the hull', gapF > 4 && gapF < 5.2 && gapS > 4, `front ${gapF.toFixed(1)} m, sides ≥ ${gapS.toFixed(1)} m`);
  const rIn = (t) => { V.surf(D, 0, t, P); return Math.hypot(P.x - V.center.x, P.z - V.center.z); };
  check('veil: tidy ring — every pane\'s bottom on one line, each leaning back a little toward the hull (top in)', ring.every((i) => Math.abs(botY(i) - botY(0)) < 1e-6) && rIn(1) < rIn(-1) - 0.3 && rIn(1) > rIn(-1) - 1.5);
  const G = idx('GUNNER');
  const gArea = V.hw[G] * V.hh[G], dArea = V.hw[D] * V.hh[D];
  check('veil: the gunner has a big pane of his own on the barrel\'s line (bearing 0, square to the barrel)', G >= 0 && Math.abs(az(G)) < 1e-6 && Math.abs(V.nz[G] - 1) < 1e-6 && gArea > 3 * dArea && V.pslot[G] === 1 && V.pslot[D] === 0,
    `gunner ${(2 * V.hw[G]).toFixed(1)}×${(2 * V.hh[G]).toFixed(1)} m, driver ${(2 * V.hw[D]).toFixed(1)}×${(2 * V.hh[D]).toFixed(1)} m`);
  { const up = veh(tank); up.mountPitch = [0.3]; const y0 = V.py[G]; build(up); const g2 = idx('GUNNER');
    check('veil: the gunner\'s pane rises and leans back with the barrel\'s elevation', V.py[g2] > y0 + 1 && Math.abs(V.ny[g2] - Math.sin(0.3)) < 1e-4, `centre ${y0.toFixed(1)} → ${V.py[g2].toFixed(1)} m`);
    build(veh(tank)); }
  const snap = () => [...V.px.slice(0, V.n), ...V.hh.slice(0, V.n), ...V.hw.slice(0, V.n)].map((x) => x.toFixed(4)).join();
  const s0 = snap(); cam.position.set(30, 40, 50); cam.fov = 40; build(veh(tank)); const s1 = snap(); cam.position.set(0, 6, -14); cam.fov = 72;
  check('veil: panes never move or resize with the camera', s0 === s1);
  const ringSnap = () => ring.map((i) => [V.px[i], V.pz[i], V.hh[i]].map((x) => x.toFixed(4)).join()).join();
  const r0 = ringSnap(), turned = veh(tank); turned.mountYaw = [1.2];
  build(turned);
  check('veil: the ring is fixed to the hull; the gunner\'s pane swings round with the barrel', ringSnap() === r0 && Math.abs(az(idx('GUNNER')) - 1.2) < 1e-4, `gunner at ${az(idx('GUNNER')).toFixed(2)} rad`);
  build(veh(tank));
  {
    // The back of a pane is invisible: from the usual chase spot every pane shows; with the turret (and the gunner's
    // pane) turned round behind and the camera beyond it, the gunner's pane fades out; the front pane seen from
    // beyond the front is gone too.
    const pc = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 2000), keep = g.render.camera;
    g.render.camera = pc;
    const look = (x, y, z, tx, ty, tz) => { pc.position.set(x, y, z); pc.lookAt(tx, ty, tz); pc.updateMatrixWorld(); V['uploadAndProject'](V.n); };
    look(0, 6, -14, 0, 2, 20);
    const allIn = [...Array(V.n).keys()].every((i) => V.vis[i] === 1);
    const back = veh(tank); back.mountYaw = [Math.PI]; build(back);
    const Gb = idx('GUNNER');
    look(0, 6, -22, 0, 2, 20);
    const gone = V.vis[Gb] === 0 && V.uA[Gb].w === 0 && V.vis[idx('DRIVER')] === 1;
    look(0, 6, -5, 0, 2, 20);
    const inside = V.vis[Gb] === 1;
    build(veh(tank)); look(0, 4, 25, 0, 2, -20);
    const front = V.vis[idx('DRIVER')] === 0;
    g.render.camera = keep;
    check('veil: the back of a pane is invisible (fades as the camera goes round behind it)', allIn && gone && inside && front, `chase ${allIn}, behind ${gone}, inside ${inside}, front ${front}`);
  }
  build(veh(tank)); const tLean = V.uy[idx('GUNNER')];
  build(veh(def('pimshoraa')));
  check('veil (AA): the AA gunner\'s pane leans further back, toward the sky', idx('GUNNER') >= 0 && V.uy[idx('GUNNER')] < tLean - 0.01);
  build(veh(def('pim1087')));
  check('veil: a truck with optics has only the front pane', kinds() === 'DRIVER', kinds());
  build(veh(def('pha64')));
  const bc = idx('BOTTOM');
  check('veil (heli sketch): attack helicopter — HUD ahead and a thermal BOTTOM CAM under it', idx('HUD') >= 0 && bc >= 0 && V.py[bc] < V.center.y - 1 && V.pmode[bc] === 2 && self(), kinds());
  build(veh(def('phut60')));
  check('veil: a transport helicopter has only the HUD', kinds() === 'HUD', kinds());
  const jet = def('fp35');
  build(veh(jet));
  const sides = V.kinds.slice(0, V.n).map((k, i) => k === 'SIDE' ? az(i) : null).filter((a) => a !== null);
  const hud = idx('HUD');
  const si = idx('SIDE'), sGap = Math.hypot(V.px[si] - V.center.x, V.pz[si] - V.center.z) - Math.max(jet.half[0], jet.half[2]);
  check('veil: jet SIDE CAMs are big (≥ 0.4 × the HUD\'s height) and stand ~4.5 m off the airframe', V.hh[si] >= 0.4 * V.hh[hud] && sGap > 4 && sGap < 5, `SIDE ${(2 * V.hh[si]).toFixed(1)} m tall, HUD ${(2 * V.hh[hud]).toFixed(1)} m, ${sGap.toFixed(1)} m off`);
  check('veil (jet sketches): strike jet — HUD, a SIDE CAM each side and the BOMB CAM below', hud >= 0 && sides.length === 2 && sides[0] * sides[1] < 0 && idx('BOMB') >= 0 && self(), kinds());
  check('veil: the HUD stands well ahead of the nose, fixed to the airframe', V.pz[hud] - V.center.z > jet.half[2] + 7, `${(V.pz[hud] - V.center.z).toFixed(1)} m ahead`);
  const look = new THREE.Vector3(), jv = veh(jet), chase = new THREE.Vector3(0, 1 + jet.camHeight, -jet.camDist);
  const zf = V.hudZoom(jv, chase, look), hc = new THREE.Vector3(), hhh = V.hudCenter(jv, hc);
  const fill = hhh / (hc.distanceTo(chase) * Math.tan(zf * Math.PI / 360));
  check('veil: AIM in a jet is a gentle zoom onto the HUD from the chase camera (not a cockpit view)', zf > 35 && zf < 72 && look.distanceTo(hc) < 1e-6 && Math.abs(fill - 0.4) < 0.02, `${zf.toFixed(0)}° FOV, HUD ${(fill * 100).toFixed(0)} % of the height`);
  check('veil: no HUD zoom outside a jet', V.hudZoom(veh(tank), chase, look) === 0);
  build(veh(def('fp22')));
  check('veil: an air-superiority fighter has no BOMB CAM', !/BOMB/.test(kinds()) && /SIDE/.test(kinds()), kinds());
  build(veh(def('pan10')));
  check('veil: an attack jet has HUD + BOMB CAM, no SIDE CAMs', /BOMB/.test(kinds()) && !/SIDE/.test(kinds()), kinds());
  const sigs = new Set();
  for (const k in VEHICLE_DEFS) { const r = sensorRig(def(k)); if (r.opticCapability !== 'NONE') sigs.add(r.opticPanes.join('+')); }
  check('veil: vehicles differ (distinct pane sets across the roster)', sigs.size >= 9, `${sigs.size} sets`);
  for (const k of ['pim1a2', 'fp35']) {
    build(veh(def(k)));
    const c = (f) => V.corner(0, f, f).clone();
    check(`veil: hard corners (${k}: 3 % in from a corner is inside the pane, 3 % out is not)`, V.paneAtOnly(0, ...c(0.97).toArray()) && !V.paneAtOnly(0, ...c(1.03).toArray()));
  }
  // Ground: a rise in front of the hull lifts the panes clear; an aircraft too low folds its under-pane away.
  g.map = { terrain: { height: (x, z) => (z > 2 ? 2.5 : 0) } };
  build(veh(tank));
  let clear = true;
  for (let i = 0; i < V.n; i++) for (const a of [-1, -0.5, 0, 0.5, 1]) { V.surf(i, a, -1, P); if (P.y < g.map.terrain.height(P.x, P.z) + 0.29) clear = false; }
  check('veil: panes never clip into the ground (lifted clear of a rise)', clear && V.stats.lifted > 0);
  g.map = { terrain: { height: () => 0 } };
  const low = veh(def('pha64')); low.pos.set(0, 2.5, 0);
  build(low);
  check('veil: a helicopter near the ground folds its BOTTOM CAM away', V.shown[idx('BOTTOM')] === 0 && V.shown[idx('HUD')] === 1);
  delete g.map;
  const none = Object.keys(VEHICLE_DEFS).find((k) => sensorRig(def(k)).opticCapability === 'NONE');
  build(veh(def(none)));
  check('veil: NONE optic capability has zero panes', V.n === 0, none);
  // Each pane is one optic: a destroyed one stays (NO SIGNAL), a damaged one shows its damage, the rest are whole.
  const oi = { 0: 0, 1: 0.4, 2: 1, 3: 0.9, 4: 0.1, 5: 1 };
  const hurt = veh(tank); hurt.id = 7; hurt.dmgState = { worst: () => 1, opticInteg: (k) => oi[k] };
  build(veh(tank)); const w0 = V.hw[0], n0 = V.n;
  build(hurt);
  const fxOf = (slot) => V.pfx[[...V.pslot.slice(0, V.n)].indexOf(slot)];
  check('veil: each pane shows its own optic — destroyed: the pane stays, black (NO SIGNAL); damaged: its damage; whole: clean',
    V.n === n0 && V.hw[0] === w0 && fxOf(0) === 1 && fxOf(1) >= 2 && fxOf(4) >= 2 && fxOf(2) === 0 && fxOf(3) === 0, `fx ${[...V.pfx.slice(0, V.n)].join(',')}`);
  const looks = new Set();
  for (let id = 0; id < 40; id++) { hurt.id = id; build(hurt); looks.add(fxOf(1)); looks.add(fxOf(4)); }
  check('veil: damaged optics look different (cracked glass, stutter, artifacts, dead columns)', looks.size === 4, [...looks].sort().join(','));
  hurt.id = 7; build(hurt);
  const dead = [...V.pslot.slice(0, V.n)].indexOf(0), c0 = V.corner(dead, 0, 0);
  check('veil: nothing is spotted through a destroyed optic\'s pane', !V.paneAtOnly(dead, c0.x, c0.y, c0.z));
  const sevOf = (k) => V.psev[[...V.pslot.slice(0, V.n)].indexOf(k)];
  check('veil: the worse the optic, the stronger its damage', sevOf(4) > sevOf(1), `${sevOf(4).toFixed(2)} vs ${sevOf(1).toFixed(2)}`);
  // Brackets only for targets in line of sight (static obstacles), throttled.
  let rays = 0, wall = true;
  g.physics = { obstacleAlong: (ox, oy, oz, dx, dy, dz, len) => { rays++; return wall ? len * 0.4 : len; } };
  const tA = {}, tB = {};
  check('veil: a target behind a wall gets no bracket', V.visible(tA, 0, 0, 100, 0, 0, 0) === false);
  wall = false;
  check('veil: line of sight is re-checked only every 0.35 s (cached)', V.visible(tA, 0, 0, 100, 0, 0, 0) === false && rays === 1);
  g.time += 0.5;
  check('veil: … and clears once the wall is gone', V.visible(tA, 0, 0, 100, 0, 0, 0) === true && rays === 2);
  V.rays = 10;
  check('veil: at most 10 new rays a frame (an unchecked target waits)', V.visible(tB, 0, 0, 50, 0, 0, 0) === false && rays === 2);
  V.rays = 0; delete g.physics;
  g.player = { vehicle: veh(tank), alive: true };
  V.mode = 1;
  const seq = [V.cycle(), V.cycle(), V.cycle()];
  check('veil: the VISION button cycles ON → THERMAL → NIGHT VISION → ON', seq.join(',') === 'THERMAL,NIGHT VISION,VISION ON', seq.join(','));
  g.player.vehicle = veh(def('phut60'));
  V.mode = 1;
  check('veil: NVG-only optics skip THERMAL', V.cycle() === 'NIGHT VISION' && V.cycle() === 'VISION ON');
  check('veil: a long press turns it off and back on', V.toggle() === 'VISION OFF' && V.toggle() === 'VISION ON');
  check('lock-on: the ring closes over LOCK_TIME, then LOCKED', lockProgress(0) === 0 && lockProgress(LOCK_TIME / 2) === 0.5 && lockProgress(LOCK_TIME) === 1 && LOCK_TIME >= 1.5);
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

// ── The gun body (first person, after the reference recordings): a rigid body carried by the arms' muscles ────
{
  const dt = 1 / 60, deg = (x) => (x * 180 / Math.PI).toFixed(1);
  const rotY = (a) => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
  const od = (a, x = 0) => [Math.sin(a) * 0.36 + x, 1.3, Math.cos(a) * 0.36];
  const make = (kg = 3.9, len = 0.9, sup = 0.27) => { const g = new GunBody(); g.setGun(kg, len, [0, -0.06, -0.025], [0, -0.02, sup], [0, -0.02, -0.4], [0, 0, 0.08]); g.place(rotY(0), od(0)); return g; };
  const g = make();
  for (let i = 0; i < 60; i++) g.step(dt, rotY(0), od(0));
  check('gun body: rested arms hold it on the aim (carry its weight, no sag)', g.boreError() < 0.004 && Math.abs(g.p[1] - 1.3) < 0.01, `${deg(g.boreError())}°`);
  // a hard swing: 1.5 rad in 0.25 s
  let a = 0, peak = 0;
  for (let i = 0; i < 15; i++) { a += 0.1; g.step(dt, rotY(a), od(a)); peak = Math.max(peak, g.boreError()); }
  let roll = 0;
  for (let i = 0; i < 6; i++) { g.step(dt, rotY(a), od(a)); roll = Math.max(roll, Math.abs(g.R[1] * Math.cos(a) - g.R[7] * Math.sin(a))); }
  for (let i = 0; i < 30; i++) g.step(dt, rotY(a), od(a));
  check('gun body: a hard swing — the gun trails it (the wrists give), cants, then settles on the aim', peak > 0.12 && peak < 0.4 && roll > 0.08 && g.boreError() < 0.01,
    `trail ${deg(peak)}°, cant ${deg(Math.asin(Math.min(1, roll)))}°, after 0.6 s ${deg(g.boreError())}°, saturated ${g.stats.saturated}`);
  // the body walking at 5 m/s: carried by the shoulders (no lag)
  const gw = make(); gw.fv[0] = 5;
  let x = 0; for (let i = 0; i < 60; i++) { x += 5 * dt; gw.step(dt, rotY(0), od(0, x)); }
  const ow = [0, 0, 0]; gw.origin(ow);
  check('gun body: walking carries it along (the body\'s motion is anticipated in full)', Math.abs(ow[0] - x) < 0.01, `${((ow[0] - x) * 1000).toFixed(1)} mm behind`);
  // a shot: momentum of bullet + gas back along the bore; the muzzle climbs, the chest stops it, it comes back
  const kick = (kg, bg, mv, flip, len = 0.9, sup = 0.27) => {
    const k = make(kg, len, sup); for (let i = 0; i < 30; i++) k.step(dt, rotY(0), od(0));
    const o0 = [0, 0, 0]; k.origin(o0); const J = k.shot(bg, mv, 0.035, 0.1, 0.5, 0, 0, 1, flip);
    let back = 0, rise = 0;
    for (let i = 0; i < 30; i++) { k.step(dt, rotY(0), od(0)); const o = [0, 0, 0]; k.origin(o); back = Math.max(back, Math.hypot(o[0] - o0[0], o[1] - o0[1], o[2] - o0[2])); rise = Math.max(rise, k.boreError()); }
    for (let i = 0; i < 30; i++) k.step(dt, rotY(0), od(0));
    return { J, back, rise, end: k.boreError() };
  };
  const ak = kick(3.9, 7.9, 715, 0.12), m4 = kick(3.4, 4, 910, 0.12), pis = kick(0.9, 8, 360, 0.18, 0.2, 0);
  check('gun body: an AK shot — 7.62×39 momentum ×1.7 gas, ~2–4 cm back, ~3–6° muzzle climb, back on the aim in 1 s',
    Math.abs(ak.J - 9.6) < 0.1 && ak.back > 0.015 && ak.back < 0.045 && ak.rise > 0.05 && ak.rise < 0.11 && ak.end < 0.005, `J ${ak.J.toFixed(1)} N·s, ${(ak.back * 1000).toFixed(0)} mm, ${deg(ak.rise)}°`);
  check('gun body: a 5.56 carbine kicks less; a 9 mm pistol flips most', m4.rise < ak.rise && m4.back < ak.back && pis.rise > ak.rise * 1.5,
    `M4 ${deg(m4.rise)}°, pistol ${deg(pis.rise)}°`);
  // weak arms (soreness) let a heavy gun droop
  const gs = make(6, 1.2); gs.strength = 0.3;
  for (let i = 0; i < 120; i++) gs.step(dt, rotY(0), od(0));
  check('gun body: tired arms let a heavy gun sag', gs.p[1] < 1.3 - 0.005, `${((1.3 - gs.p[1]) * 1000).toFixed(0)} mm`);
  // a wall 10 cm short of the muzzle: the contact keeps the muzzle out of it
  const gc = make(); for (let i = 0; i < 20; i++) gc.step(dt, rotY(0), od(0));
  const mz = [0, 0.035, 0.53], wz = 0.36 + 0.53 - 0.1, mw = [0, 0, 0];
  for (let i = 0; i < 60; i++) { gc.contact(mz, 0, 1.3, wz, 0, 0, -1); gc.step(dt, rotY(0), od(0)); }
  gc.local(mz, mw);
  check('gun body: pushed against a wall the muzzle stays out of it (contact)', mw[2] < wz + 0.025, `${((mw[2] - wz) * 1000).toFixed(0)} mm into the wall`);
  const c556 = Brass.caseFor(4, 910), c9 = Brass.caseFor(8, 360), c50 = Brass.caseFor(42, 890);
  check('brass: cases sized to the round (5.56 45 mm, 9 mm 19.5 mm, .50 99 mm)', c556[0] === 0.045 && c9[0] === 0.0195 && c50[0] === 0.099);
}

// ── Procedural walking with a gun: cadence from speed, direction / stance / look change the walk, footfalls ────
{
  const dt = 1 / 60;
  const walk = (vF, vL, opt = {}) => {
    const G = new GaitSway(); let ys = [], xs = [], rolls = [], pitches = [], strikes = 0, ks = new Set();
    for (let i = 0; i < 360; i++) {
      G.update(dt, vF, vL, 0, true, opt.stance || 0, opt.look || 0, opt.ads || 0, 0);
      if (i > 60) { ys.push(G.y); xs.push(G.x); rolls.push(G.roll); pitches.push(G.pitch); }
      if (G.strike > 0) { strikes++; ks.add(G.stepK.toFixed(3)); }
    }
    const amp = (a) => (Math.max(...a) - Math.min(...a)) / 2;
    return { y: amp(ys), x: amp(xs), roll: amp(rolls), pitch: amp(pitches), steps: strikes / 6, varied: ks.size };
  };
  const still = new GaitSway(); for (let i = 0; i < 120; i++) still.update(dt, 0, 0, 0, true, 0, 0, 0, 0);
  check('gait: standing still, no sway and no footfalls', Math.abs(still.y) < 1e-6 && Math.abs(still.x) < 1e-6 && still.steps === 0);
  const fw = walk(1.4, 0), run = walk(4.5, 0), st = walk(0, 1.4), bk = walk(-1.4, 0), cr = walk(1.4, 0, { stance: 1 }), ad = walk(1.4, 0, { ads: 1 }), dn = walk(1.4, 0, { look: -0.8 });
  check('gait: walking ~1.8 steps/s, running faster; every step its own length (no loop)', fw.steps > 1.5 && fw.steps < 2.2 && run.steps > fw.steps + 0.4 && fw.varied > 5,
    `${fw.steps.toFixed(2)} / ${run.steps.toFixed(2)} steps/s, ${fw.varied} different steps`);
  check('gait: the gun bobs a few mm walking (the arms soak it up), more running', fw.y > 0.003 && fw.y < 0.012 && run.y > fw.y * 1.4, `${(fw.y * 1000).toFixed(1)} / ${(run.y * 1000).toFixed(1)} mm`);
  check('gait: strafing rocks the gun sideways more than walking forward', st.x > fw.x * 1.5 && st.roll > fw.roll * 1.3, `lateral ${(st.x * 1000).toFixed(1)} vs ${(fw.x * 1000).toFixed(1)} mm`);
  check('gait: walking backwards nods more; crouched is smoother; aiming braces it', bk.pitch > fw.pitch && cr.y < fw.y * 0.7 && ad.y < fw.y * 0.5,
    `nod ${(bk.pitch * 57.3).toFixed(2)}° vs ${(fw.pitch * 57.3).toFixed(2)}°, crouch ${(cr.y * 1000).toFixed(1)} mm, ADS ${(ad.y * 1000).toFixed(1)} mm`);
  check('gait: looking down (gun at the chest) it rides the bounce more', dn.y > fw.y * 1.08, `${(dn.y * 1000).toFixed(1)} vs ${(fw.y * 1000).toFixed(1)} mm`);
  const land = new GaitSway(); land.update(dt, 0, 0, -6, false, 0, 0, 0, 0); land.update(dt, 0, 0, -6, true, 0, 0, 0, 0);
  {
    // no pop at a footfall: the step's own scale eases in, so the sway is smooth frame to frame at a run
    const G = new GaitSway(); let y0 = 0, y1 = 0, j = 0;
    for (let i = 0; i < 600; i++) { G.update(dt, 4.6, 0, 0, true, 0, 0, 0, 0); if (i > 120) j = Math.max(j, Math.abs(G.y - 2 * y1 + y0)); y0 = y1; y1 = G.y; }
    check('gait: smooth through the footfalls at a run (no per-step pop)', j < 0.0012, `${(j * 1000).toFixed(2)} mm/frame²`);
  }
  check('gait: landing a jump is a hard footfall', land.strike > 0.15, `${land.strike.toFixed(2)} m/s`);
}

// ── FPV drones: a quadcopter's physics, flight modes, battery and video link ────
{
  const dt = 1 / 60;
  const d = new DroneFlight('suicide'); d.place(0, 50, 0, 0); d.throttle = d.hoverThrottle; d.thrust = d.hoverThrottle * d.spec.tw * d.mass * 9.81;
  for (let i = 0; i < 120; i++) d.step(dt);
  check('drone: hover throttle ~33 % holds height (thrust = weight)', Math.abs(d.p[1] - 50) < 0.15 && Math.abs(d.v[1]) < 0.1 && d.hoverThrottle > 0.3 && d.hoverThrottle < 0.45, `${(d.p[1] - 50).toFixed(2)} m, ${(d.hoverThrottle * 100).toFixed(0)} %`);
  d.sp = 1; for (let i = 0; i < 300; i++) d.step(dt);
  const pitch = d.pitchAngle, vz = d.v[2];
  check('drone: forward stick (ANGLE) tilts it nose down and it flies forward (drag limits the speed)', pitch < -0.8 && vz > 18 && vz < 45, `${(pitch * 57.3).toFixed(0)}°, ${vz.toFixed(1)} m/s`);
  d.sp = 0; for (let i = 0; i < 60; i++) d.step(dt);
  check('drone: stick released in ANGLE, it levels itself', Math.abs(d.pitchAngle) < 0.05 && Math.abs(d.rollAngle) < 0.05, `${(d.pitchAngle * 57.3).toFixed(1)}°`);
  const a = new DroneFlight('suicide'); a.place(0, 80, 0, 0); a.acro = true; a.throttle = 0.4; a.sp = 1;
  let minUp = 1; for (let i = 0; i < 45; i++) { a.step(dt); minUp = Math.min(minUp, a.R[4]); }
  a.sp = 0; for (let i = 0; i < 10; i++) a.step(dt); const held = a.R.slice(); for (let i = 0; i < 30; i++) a.step(dt);
  check('drone: ACRO — the stick is a rotation rate (it flips), released it holds its attitude', minUp < -0.9 && Math.abs(a.R[4] - held[4]) < 0.02, `up·y min ${minUp.toFixed(2)}`);
  const y0 = new DroneFlight('recon'); y0.place(0, 30, 0, 0); y0.throttle = y0.hoverThrottle; y0.sy = 1; for (let i = 0; i < 30; i++) y0.step(dt);
  check('drone: yaw stick turns it (left positive)', y0.heading > 0.5, `${(y0.heading * 57.3).toFixed(0)}° in 0.5 s`);
  const b = new DroneFlight('suicide'); b.place(0, 30, 0, 0); b.throttle = 0.9; for (let i = 0; i < 600; i++) b.step(dt);
  const vS = b.packV;
  check('drone: the battery: current under load, mAh used, voltage sag', b.current > 50 && b.mahUsed > 50 && b.cellV < 4.0, `${b.current.toFixed(0)} A, ${b.mahUsed.toFixed(0)} mAh, ${vS.toFixed(1)} V`);
  const L = new DroneFlight('suicide');
  const q = (dist, blocked = false, jam = 0) => { L.link = 1; L.lostT = 0; L.armed = true; L.blockT = 0; for (let i = 0; i < 480; i++) L.updateLink(dt, dist, blocked, jam); return L.link; };
  const q1 = q(1200), q2 = q(2900), q3 = q(2900, true), q4 = q(200, false, 1);
  check('drone: the video link fades with distance, a hill or building between, and jamming', q1 > 0.95 && q2 < 0.6 && q2 > 0.15 && q3 < q2 && q4 < LINK_FLOOR, `${q1.toFixed(2)} / ${q2.toFixed(2)} / ${q3.toFixed(2)} / ${q4.toFixed(2)}`);
  L.link = 0.5; const f50 = L.videoFps(); L.link = 1; const f100 = L.videoFps(); L.link = 0.07; const f0 = L.videoFps();
  check('drone: frame rate 60 clear, dropping as the link weakens', f100 === 60 && f50 < 50 && f50 > 20 && f0 <= 12, `${f100} / ${f50} / ${f0} fps`);
  {
    // far out, a line of sight that flickers past terrain every 0.25 s does not switch the effects on and off
    L.link = 1; L.lostT = 0; L.armed = true; L.blockT = 0;
    for (let i = 0; i < 300; i++) L.updateLink(dt, 2900, false, 0);
    let lo = 1, hi = 0;
    for (let i = 0; i < 600; i++) { L.updateLink(dt, 2900, (i % 30) < 15, 0); if (i > 300) { lo = Math.min(lo, L.link); hi = Math.max(hi, L.link); } }
    let mono = true, prev = 2;
    for (let dd = 500; dd <= 4200; dd += 100) { const v = q(dd); if (v > prev + 1e-6) mono = false; prev = v; }
    check('drone: the link only weakens with distance and a flickering obstruction does not make the effects come and go', mono && hi - lo < 0.04, `swing ${(hi - lo).toFixed(3)}`);
  }
  q(4300);
  check('drone: lost link → the failsafe disarms it (it falls)', !L.armed);
  check('drone: long links (suicide 4 km, bomber 5 km, recon 8 km the longest), the bomber is the slowest', DRONE_SPEC.suicide.range >= 4000 && DRONE_SPEC.bomber.range >= 5000 && DRONE_SPEC.recon.range >= 8000 && DRONE_SPEC.recon.range > DRONE_SPEC.bomber.range && DRONE_SPEC.bomber.cd > DRONE_SPEC.suicide.cd);
  const ap = new DroneFlight('suicide'); ap.place(0, 30, 0, 0); for (let i = 0; i < 600; i++) { ap.autopilot(12, 0, 0, Math.PI / 2); ap.step(dt); }
  check('drone: the bots\' autopilot flies the same physics to a velocity and heading', ap.v[0] > 9 && Math.abs(ap.v[1]) < 0.5 && Math.abs(ap.heading - Math.PI / 2) < 0.1, `${ap.v[0].toFixed(1)} m/s, ${(ap.heading * 57.3).toFixed(0)}°`);
  {
    // CURSOR mode (the player's mini-helicopter): let go at speed and it brakes to a hover, holding its height
    const h = new DroneFlight('suicide'); h.place(0, 40, 0, 0);
    for (let i = 0; i < 240; i++) { h.autopilot(0, 0, 25, 0); h.step(dt); }
    const v0 = h.v[2], y0 = h.p[1];
    for (let i = 0; i < 240; i++) { h.autopilot(0, 0, 0, 0); h.step(dt); }
    check('drone (CURSOR): flies to the cursor\'s velocity; released, it brakes to a hover and holds its height', v0 > 20 && Math.hypot(h.v[0], h.v[2]) < 1 && Math.abs(h.p[1] - y0) < 2.5 && Math.abs(h.v[1]) < 0.5,
      `${v0.toFixed(1)} m/s → ${Math.hypot(h.v[0], h.v[2]).toFixed(2)} m/s, height ${(h.p[1] - y0).toFixed(2)} m`);
  }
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

console.log(failures ? `\n${failures} M2 test(s) FAILED` : '\nall M2 tests passed');
process.exit(failures ? 1 : 0);
