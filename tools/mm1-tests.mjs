// MM1 unit tests: destructive capability assessment (ρ_pen, wall-bang, breach charges, ordnance proportionality).
// Run with `npm test` or `node tools/mm1-tests.mjs`.
import { VEHICLE_DEFS } from '../src/entities/vehicle-defs.js';
import { armourOfDef, ERA_KE, ERA_CE } from '../src/entities/vehicle-damage.ts';
import { propArmour, buildingArmour } from '../src/systems/ballistics.ts';
import {
  setArmourSource, rhoPen, capClass, Cap, aspectZone, teff, canWallBang, breachChargeKg, canBreach, ordnanceClass,
  ordnanceProportionate, targetValue, rhoUtility, moduleAimPoint,
} from '../src/ai/capability.ts';
import { ObservationBoard, ObsCat } from '../src/ai/intel.ts';
import { PARITY, VehicleRegistry, WeaponRegistry, NON_ROSTER, applyNamingRegistry } from '../src/data/naming-registry.ts';
import { FACTIONS } from '../src/entities/factions.js';
import { WEAPONS } from '../src/entities/weapons.js';
import { FactionManifests, TeamSlots, MapManifests, factionOf, teamName, pmcOf } from '../src/core/manifests.ts';
import { Entitlement, hasEntitlement } from '../src/core/entitlements.ts';
import { PMCRegistry, PMC_SIZE_M1, VehicleMetaRegistry, towWeightTons, towRatingTons } from '../src/data/naming-registry.ts';
import { RadioRing, RING_SIZE, NORMAL_CHANNELS, CHANNEL_COUNT, gridRef, clockOf } from '../src/ai/radio-dialogue.ts';
import {
  SoldierPoseBuffers, POSE_CAPACITY, RAGDOLL_BONES, JOINT_COUNT, JOINT_PARENT, BODY_PARENT, SOCKET_NAMES, GoggleTier, goggleTierFor, packInstance,
} from '../src/entities/soldier-skeleton.ts';
import { Profile, PROFILE_COUNT } from '../src/ai/roles.ts';
import { ReplaySystem, CHECKPOINT_FRAMES, REPLAY_HZ, HL } from '../src/systems/replay.ts';

let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failures++; };
setArmourSource(armourOfDef, ERA_KE, ERA_CE);
// A hull at the origin facing +z (yaw 0); shooters in front (0, 300), on the side (300, 0) and behind (0, -300).
const hull = (key) => ({ id: 1, def: { ...VEHICLE_DEFS[key], key }, pos: { x: 0, y: 1, z: 0 }, yaw: 0 });
const F = [0, 300], SIDE = [300, 0], R = [0, -300];
const rho = (w, key, at, d = 300) => rhoPen(w, d, hull(key), at[0], at[1]);

// ---------------------------------------------------------------- ρ_pen classes
{
  const mbt = hull('pim1a2');
  check('aspect zones: front / side / rear', aspectZone(mbt, ...F) === 0 && aspectZone(mbt, ...SIDE) === 1 && aspectZone(mbt, ...R) === 2);
  check('composite front is harder against HEAT than APFSDS (CE 1.3×)', teff(mbt.def, 0, true) > teff(mbt.def, 0, false));
  for (const key of ['pim1a2', 'pim1a2sep3', 'mbt', 'tank']) {
    const r = rho('ak47', key, F), h = rho('kord', key, SIDE, 200);
    check(`rifle and 12.7 mm are ineffective on a ${key} (front ${r.toFixed(3)}, side ${h.toFixed(2)})`, capClass(r) === Cap.INEFFECTIVE && capClass(h) === Cap.INEFFECTIVE);
  }
  const ac = rho('ac30', 'pim2a4', SIDE, 200), acFar = rho('ac30', 'pim2a4', SIDE, 600);
  check(`30 mm on an IFV's side: decisive at 200 m (ρ ${ac.toFixed(2)}), module hunting at 600 m (${acFar.toFixed(2)})`, capClass(ac) === Cap.DECISIVE && capClass(acFar) === Cap.MODULE_HUNT);
  const acM = rho('ac30', 'pim1a2', SIDE, 400);
  check(`30 mm on an MBT's side is ineffective (ρ ${acM.toFixed(2)}), rear better (${rho('ac30', 'pim1a2', R, 400).toFixed(2)})`, capClass(acM) === Cap.INEFFECTIVE && rho('ac30', 'pim1a2', R, 400) > acM);
  const sabot = rho('cannon125hv', 'pim1a2', SIDE, 1500);
  check(`125 mm APFSDS on an MBT's side is decisive (ρ ${sabot.toFixed(2)})`, capClass(sabot) === Cap.DECISIVE);
  const rpgF = rho('rpg7', 'pim1a2sep3', F), rpgS = rho('rpg7', 'pim1a2sep3', SIDE);
  check(`RPG on a SEPv3: frontal plate defeats it (ρ ${rpgF.toFixed(2)}), side ERA leaves it marginal or better (${rpgS.toFixed(2)})`, capClass(rpgF) === Cap.INEFFECTIVE && rpgS > rpgF);
  const rifleCar = rho('ak47', 'pim1301', SIDE, 150);
  check(`a rifle perforates a soft scout car (ρ ${rifleCar.toFixed(2)})`, capClass(rifleCar) === Cap.DECISIVE);
  check('ρ utility: 0 / 0.55 / 1.15', rhoUtility(0.3) === 0 && rhoUtility(0.8) === 0.55 && rhoUtility(2) === 1.15);
  const out = new Float32Array(3);
  moduleAimPoint(mbt, ...SIDE, out);
  check('module hunting from the side aims low at the running gear', out[1] < mbt.pos.y, out.map((v) => +v.toFixed(2)).join(','));
  moduleAimPoint(mbt, ...R, out);
  check('module hunting from behind aims at the engine deck', out[2] < 0 && out[1] > mbt.pos.y);
}

// ---------------------------------------------------------------- structures
{
  check('wall-bang: a rifle goes through a timber fence and a tent, not a brick wall',
    canWallBang(propArmour('fence'), 'ak47', 50, 1) && canWallBang(propArmour('tent'), 'ak47', 50, 1) && !canWallBang(buildingArmour('house'), 'ak47', 50, 1));
  check('wall-bang: a 12.7 mm goes through sheet-steel sheds', canWallBang(buildingArmour('hangar'), 'kord', 100, 1));
  check('breach charges: timber needs none, brick and concrete do (concrete more)',
    breachChargeKg(propArmour('fence')) === 0 && breachChargeKg(buildingArmour('house')) > 0 && breachChargeKg(buildingArmour('apartment')) > breachChargeKg(buildingArmour('house')));
  check('breaching guns: 30 mm and tank rounds can breach brick, a rifle cannot',
    canBreach('ac30', buildingArmour('house')) && canBreach('cannon125', buildingArmour('house')) && !canBreach('ak47', buildingArmour('house')));
}

// ---------------------------------------------------------------- ordnance proportionality
{
  check('ordnance classes: tube 0, MLRS 1, TBM / Hurricane 2', ordnanceClass(6) === 0 && ordnanceClass(40) === 1 && ordnanceClass(480) === 2 && ordnanceClass(450) === 2);
  const B = new ObservationBoard(256, 35), game = { soldiers: new Array(10), vehicles: { list: [] } };
  B.observe(1, 3, ObsCat.INFANTRY, 100, 100, 0, 0, 5, 10);
  const lone = targetValue(game, B, 1, 100, 100, 70, 12);
  check(`a lone scout is worth a howitzer round, not a TBM (value ${lone})`, ordnanceProportionate(6, lone) === 1 && ordnanceProportionate(480, lone) < 0.5);
  for (let i = 0; i < 6; i++) B.observe(1, 100 + i, ObsCat.ARMOUR, 400 + i, 400, 0, 0, 5, 10);
  const massed = targetValue(game, B, 1, 400, 400, 70, 12);
  check(`massed armour justifies heavy ordnance (value ${massed})`, ordnanceProportionate(480, massed) === 1);
}

// ---------------------------------------------------------------- naming registry & 34 ↔ 34 parity
{
  const defs = JSON.parse(JSON.stringify(VEHICLE_DEFS)), weps = JSON.parse(JSON.stringify(WEAPONS));
  const missing = applyNamingRegistry(defs, weps);
  check('every vehicle def and weapon has a registry name', missing.length === 0, missing.join(','));
  check('registry renames without touching sim ids', defs.pim1150.label === 'PiM728 ENGINEER' && defs.pim1150.key === 'pim1150' && defs.pim1150.type === 'cev');
  const P = new Set(PARITY.map((r) => r.pampalona)), T = new Set(PARITY.map((r) => r.torsa));
  check('34 parity rows, 34 distinct keys per side', PARITY.length === 34 && P.size === 34 && T.size === 34);
  check('row 15 keeps the ZSU-23-4 Shilka', PARITY[14].torsa === 'spaag' && VehicleRegistry.spaag.name === 'ZSU-23-4 Shilka');
  let bad = [];
  for (const r of PARITY) for (const [k, f] of [[r.pampalona, 'pampalona'], [r.torsa, 'torsa']]) {
    const d = VEHICLE_DEFS[k];
    if (!d || d.faction !== f) bad.push(`${k}: no ${f} def`);
    else if (armourOfDef(d).name === 'vehicle') bad.push(`${k}: generic armour`);
  }
  check('every parity key is a def of its faction with its own armour profile', bad.length === 0, bad.join('; '));
  const roster = (f) => new Set(FACTIONS[f].roster.map((e) => e.type));
  const rp = roster('pampalona'), rt = roster('torsa');
  const strayP = [...rp].filter((k) => !P.has(k)), strayT = [...rt].filter((k) => !T.has(k));
  const unfieldedP = [...P].filter((k) => !rp.has(k)), unfieldedT = [...T].filter((k) => !rt.has(k));
  check('both rosters field exactly their 34 parity vehicles', !strayP.length && !strayT.length && !unfieldedP.length && !unfieldedT.length,
    [strayP, strayT, unfieldedP, unfieldedT].map((a) => a.join(',')).join(' | '));
  check('non-roster keys are named too (placeholders, Sprut-SD, emplacements)', NON_ROSTER.every((k) => VehicleRegistry[k] && VEHICLE_DEFS[k]));
  check('weapon registry covers every weapon id', Object.keys(WEAPONS).every((id) => WeaponRegistry[id]));
}

// ---------------------------------------------------------------- Milestone 1 contracts
{
  const active = Object.values(FactionManifests).filter((f) => f.active);
  check('two active factions bound to the base team slots', active.length === 2 && TeamSlots.length >= 2 && teamName(0) !== teamName(1));
  check('every active faction has 2 PMC contracts in the registry', active.every((f) => f.pmcContracts.length === 2 && f.pmcContracts.every((k) => PMCRegistry[k])));
  check('PMC reserve detachments are 25 strong (2 × 25 per side)', PMC_SIZE_M1 === 25 && pmcOf(factionOf(0)).length === 2);
  check('expansion content is entitlement-gated and inactive', !FactionManifests.maiandros.active && MapManifests.city_of_vierris && !MapManifests.city_of_vierris.active);
  check('FREE_BASE is always owned, packs are not', hasEntitlement(Entitlement.FREE_BASE) && !hasEntitlement(Entitlement.PACK_MAIANDROS));
  check('team 0 resolves to its faction manifest', factionOf(0) === active[0] || factionOf(0).active);
  const tankW = towWeightTons({ key: 'pim1a2' }), arv = towRatingTons({ key: 'pim1150' }), jeep = towRatingTons({ key: 'jeep' });
  check(`tow weights: an ARV (${arv} t) tows an MBT (${tankW} t), a jeep (${jeep} t) cannot`, arv >= tankW && jeep < tankW);
  check('every vehicle has an optic capability entry', Object.keys(VEHICLE_DEFS).every((k) => VehicleMetaRegistry[k]));
}
{
  const r = new RadioRing();
  for (let i = 0; i < RING_SIZE + 37; i++) r.next(i + 1);
  check('radio ring wraps at 512 slots, newest first', r.count === RING_SIZE && r.seq[r.newest(0)] === RING_SIZE + 37 && r.seq[r.newest(RING_SIZE - 1)] === 38);
  check('9 normal + 5 special radio channels', NORMAL_CHANNELS === 9 && CHANNEL_COUNT === 14);
  check('grid refs; clock: ahead 12, right (-x) 3, left (+x) 9, behind 6', /^\d{4}$/.test(gridRef(120, -340, 1000)) && clockOf(0, 0, 10) === 0 && clockOf(0, -10, 0) === 3 && clockOf(0, 10, 0) === 9 && clockOf(0, 0, -10) === 6);
}
{
  const P = new SoldierPoseBuffers();
  check('pose buffers are 1,000-slot typed arrays', POSE_CAPACITY === 1000 && P.ragdollBoneQuats.length === 1000 * 16 * 4 && P.ragdollImpulseVec.length === 4000
    && P.recoilKickState.length === 4000 && P.semanticPoseFlags.length === 1000 && P.ragdollBoneQuats[3] === 1);
  check('16 ragdoll bodies, parents before children', RAGDOLL_BONES === 16 && Array.from(BODY_PARENT).every((p, i) => p < i));
  check('19 canonical joints, parents before children', JOINT_COUNT === 19 && Array.from(JOINT_PARENT).every((p, i) => p < i));
  check('weapon grip and helmet-cam sockets', SOCKET_NAMES.join() === 'WEAPON_GRIP_R,WEAPON_GRIP_L,HELMET_CAM_MOUNT');
  check('goggle tiers: SF operator QUAD, SF recon COTI, rifleman none, PMC BINO',
    goggleTierFor(Profile.SF_OPERATOR, false, false) === GoggleTier.QUAD_4 && goggleTierFor(Profile.SF_RECON, false, false) === GoggleTier.FUSION_COTI
    && goggleTierFor(Profile.RIFLEMAN, false, false) === GoggleTier.NONE && goggleTierFor(Profile.RIFLEMAN, false, true) === GoggleTier.BINO_2);
  const packed = packInstance(16, 4, 63);
  check('instance packing (skin | tier | kit) round-trips', (packed & 31) === 16 && ((packed >> 5) & 7) === 4 && ((packed >> 8) & 63) === 63 && PROFILE_COUNT >= 24);
  P.impulse(999, 3, 4, 0); P.impulse(1000, 1, 1, 1);
  check('impulses record in range and ignore overflow', P.ragdollImpulseVec[999 * 4 + 3] === 5);
}

{
  // Replay: 5 Hz binary deltas with 60 s checkpoints, exact decode after seeks, highlights from bus events.
  const handlers = {};
  const P = (x, y, z) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; } });
  const soldiers = Array.from({ length: 600 }, (_, i) => ({ id: i, pos: P(i * 3 - 900, 10, 0), yaw: 0, alive: true, stance: 0, downed: false, vehicle: null, parachute: false, rappel: false, grounded: true }));
  const vehicles = Array.from({ length: 80 }, (_, i) => ({ pos: P(0, 5, i * 10), quat: { x: 0, y: 0, z: 0, w: 1 }, alive: true }));
  const game = { time: 0, soldiers, vehicles: { list: vehicles }, bus: { on: (t, f) => { handlers[t] = f; } } };
  const R = new ReplaySystem(game);
  const truth = [];
  for (let f = 0; f < 4 * CHECKPOINT_FRAMES + 17; f++) {
    game.time = f / REPLAY_HZ;
    for (let i = 0; i < soldiers.length; i += 2) { const s = soldiers[i]; s.pos.x += Math.sin(f * 0.1 + i) * 1.1; s.pos.z += 0.9; s.yaw = f * 0.05; }
    soldiers[7].pos.x += f === 333 ? 400 : 0; // a teleport (respawn): absolute int16 path
    soldiers[9].alive = f < 500;
    const v = vehicles[f % 80]; v.pos.x += 30; v.quat = { x: 0, y: Math.sin(f * 0.01), z: 0, w: Math.cos(f * 0.01) };
    R.update(game.time);
    if (f === 340 || f === 900 || f === 1000) truth.push([f, soldiers.map((s) => [s.pos.x, s.pos.z, s.alive])]);
  }
  check(`5 Hz frames with a checkpoint every 60 s (${R.nFrames} frames, ${R.stats.checkpoints} checkpoints)`, R.nFrames === 4 * CHECKPOINT_FRAMES + 17 && R.stats.checkpoints === 5);
  let err = 0;
  for (const [f, st] of [truth[2], truth[0], truth[1]]) { // forward, backward (checkpoint path), forward
    R.sample(f / REPLAY_HZ);
    st.forEach(([x, z, alive], i) => { err = Math.max(err, Math.abs(R.A.s[i * 4] - x), Math.abs(R.A.s[i * 4 + 2] - z)); if (!!(R.A.sf[i] & 1) !== alive) err = 99; });
  }
  check(`replay decodes exactly after seeks (max error ${err.toFixed(3)} m ≤ quantisation 0.0625)`, err <= 0.0626);
  const perMin = R.bytes.len / (R.duration / 60);
  check(`replay size: ${(perMin / 1024).toFixed(0)} KB/min here, 45 min ≈ ${(R.projected(45) / 1048576).toFixed(1)} MB`, R.projected(45) < 64 * 1048576);
  handlers['pmc'](0, 0, 'COMPROMISED', 'Halberd Risk Group', 'HALBERD', 0, 10, 20);
  handlers['vehicle:cookoff']({ pos: { x: 1, z: 2 }, def: { key: 'pim1a2' }, team: 1 });
  handlers['mayday']({ pos: { x: 1, z: 2 }, def: { key: 'mi24' }, team: 1 }, false);
  handlers['flag:changed']({ x: 0, z: 0, name: 'ALPHA' }, 1);
  check('auto-highlights: PMC compromise, ammo-rack cook-off, MAYDAY, flag capture', R.nHl === 4 && [HL.PMC_COMPROMISED, HL.COOKOFF, HL.MAYDAY, HL.FLAG_CAPTURE].every((t, i) => R.hlType[i] === t));
  R.reset();
  check('replay reset clears the recording', R.nFrames === 0 && R.nHl === 0 && R.bytes.len === 0);
}

console.log(failures ? `\n${failures} MM1 test(s) FAILED` : '\nall MM1 tests passed');
process.exit(failures ? 1 : 0);
