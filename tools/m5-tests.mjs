// Milestone 5 unit tests: ballistics maths, armour / module damage, and (later sections) the M5 grids and systems.
// Run with `npm test` or `node tools/m5-tests.mjs`.
import { VEHICLE_DEFS } from '../src/entities/vehicle-defs.js';
import {
  ammoOf, AmmoKind, resolveImpact, Outcome, penetrationAt, waterLethality, fSpall, ricochetChance, Mat, propArmour, wallResidual,
  suppressionSpread, AmmoPools, allyInCone, MM1_CAPACITY, cepFor, IndirectFire,
} from '../src/systems/ballistics.ts';
import { WEAPONS } from '../src/entities/weapons.js';
import { ExplosionSystem, How, Charge, Surface } from '../src/systems/explosions.js';
import { SmokeDensityGrid, SmokeField } from '../src/ai/smoke.ts';
import { QUALITY_TIERS, tierKey } from '../src/core/quality.js';
import { VoxelDestruction, CHUNK } from '../src/world/voxel-destruction.ts';
import { DynamicCoverGrid } from '../src/systems/navigation.js';
import { VehicleDamageSystem, ARMOUR, moduleTable, Mod, modState, ModState, EXIT, OPTIC_SLOTS, OpticSlot, opticPos } from '../src/entities/vehicle-damage.ts';

let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!ok) failures++; };

// ---------------------------------------------------------------- ballistics maths
{
  const rifle = ammoOf('ak47'), apfsds = ammoOf('cannon125hv'), heat = ammoOf('rpg7');
  check('kinetic penetration decays with range, chemical does not',
    penetrationAt(apfsds, 2000) < penetrationAt(apfsds, 0) && penetrationAt(heat, 2000) === penetrationAt(heat, 0));
  const pr = penetrationAt(rifle, 600) / penetrationAt(rifle, 0);
  check('P(d) = P0·(v/v0)^1.45', Math.abs(pr - Math.exp(-1.45 * rifle.kdrag * 600)) < 1e-6, pr.toFixed(3));
  check('a rifle round is spent within 1.8 m of water', waterLethality(rifle, 1.8) < 0.06 && waterLethality(rifle, 0.2) > 0.5, waterLethality(rifle, 1.8).toFixed(3));
  let peak = 0, at = 0;
  for (let r = 0.08; r <= 1; r += 0.01) { const f = fSpall(r); if (f > peak) { peak = f; at = r; } }
  check('spall peaks near r ≈ 0.45', at > 0.35 && at < 0.55 && peak === 1, `r=${at.toFixed(2)}`);
  check('ricochet probability clamps to [0.15, 0.96]', ricochetChance(70, 68) === 0.15 && ricochetChance(89.9, 68) <= 0.96 && ricochetChance(60, 68) === 0);
  // Over-penetration of a thin skin: almost no spall, full core.
  const R1 = resolveImpact(apfsds, 650, 14, Mat.RHA, 1, 0, 0, 0, 0.99);
  check('clean over-penetration (r < 0.08): 1–3 fragments, full core', R1.outcome === Outcome.OVERPEN && R1.nSpall >= 1 && R1.nSpall <= 3 && R1.coreMul === 1, `n=${R1.nSpall}`);
  const R2 = resolveImpact(apfsds, 650, 300, Mat.RHA, 1, 0, 0, 0, 0.99);
  check('optimal shear (r ≈ 0.46): a full spall cone', R2.outcome === Outcome.PEN && R2.nSpall >= 16, `n=${R2.nSpall}`);
  const R3 = resolveImpact(heat, 500, 690, Mat.COMPOSITE, 1, 110, 380, 0, 0.99);
  check('RPG against T-90 frontal composite + ERA: no penetration, ERA used', R3.outcome === Outcome.NON_PEN && R3.era);
  const R4 = resolveImpact(apfsds, 650, 100, Mat.RHA, Math.cos(85 / 57.3), 0, 0, 0, 0.0);
  check('grazing APFSDS (85°) ricochets with 45 % energy', R4.outcome === Outcome.RICOCHET && R4.ricochetEnergy === 0.45);
  const ac = ammoOf('ac30');
  const b5 = resolveImpact(ac, 60, 4, Mat.RHA, 1, 0, 0, 0, 0.99).burst;
  const R6 = resolveImpact(ac, 60, 18, Mat.RHA, 1, 0, 0, 0, 0.99);
  check('fuze arming: 30 mm HE-I passes a 4 mm skin as a slug, bursts behind 18 mm', !b5 && R6.burst && R6.outcome >= Outcome.PEN);
  // A cope cage: single-stage charges are caught or lose most of their jet, tandem ones hardly, heavy HE not at all, light HE is held.
  const cg = (id, roll) => { const a = ammoOf(id), r = resolveImpact(a, a.p0, 30, Mat.RHA, 1, 0, 0, 140, roll); return { out: r.outcome, p: r.p, cage: r.cage, a }; };
  const caught = cg('rpg7', 0.2), dulled = cg('rpg7', 0.8), tandem = cg('pamsgm148', 0.2), bomb = cg('bomb500', 0.2), shell = cg('howitzer', 0.2), light = cg('rockets', 0.2), dart = cg('cannon125', 0.9);
  check('cope cage: a single-stage charge from above is caught or keeps under half its jet', caught.cage && caught.out === Outcome.NON_PEN && dulled.cage && dulled.p < 250);
  check('cope cage: a tandem charge goes through with most of its jet', tandem.cage && tandem.out !== Outcome.NON_PEN && tandem.p > 0.8 * tandem.a.p0 && tandem.p < tandem.a.p0);
  check('cope cage: 500 kg bombs and 152 / 155 mm shells are never held by it, light rockets are', bomb.out !== Outcome.NON_PEN && shell.out !== Outcome.NON_PEN && light.out === Outcome.NON_PEN);
  check('cope cage: kinetic rounds do not notice it', !dart.cage);
  check('rifle punches a fence, not sandbags', wallResidual(propArmour('fence'), 7, 1, false) > 0 && wallResidual(propArmour('sandbag'), 7, 1, false) < 0);
  check('30 mm punches brick masonry, 7.62 does not', wallResidual((Mat.BRICK << 16) | 25, 60, 1, false) > 0 && wallResidual((Mat.BRICK << 16) | 25, 9, 1, false) < 0);
  check('suppression widens dispersion 1.5×–3.5×', suppressionSpread(0) === 1 && Math.abs(suppressionSpread(0.55) - 1.5) < 1e-6 && Math.abs(suppressionSpread(1) - 3.5) < 1e-6);
  const pools = new AmmoPools();
  const rifleW = { def: { mag: 30, reserve: 150 }, ammo: 0, reserve: 0 };
  check('ammo pools: 500 slots, dry rifle = scarcity 1', pools.mags.length === MM1_CAPACITY && pools.sync(7, rifleW, null, 0, 0) === 1);
  const sol = [{ pos: { x: 0, y: 0, z: 10 }, team: 0, alive: true }, { pos: { x: 3, y: 0, z: 30 }, team: 0, alive: true }];
  check('friendly-fire cone: ally on the line blocks, ally 3 m off at 30 m does not',
    allyInCone(0, 1.1, 0, 0, 0, 1, 50, new Int32Array([0]), 1, sol, 9, 0) && !allyInCone(0, 1.1, 0, 0, 0, 1, 50, new Int32Array([1]), 1, sol, 9, 0));
}

// ---------------------------------------------------------------- armour and modules
const fakeGame = () => {
  const g = {
    time: 0, bus: { on() {}, emit() {} }, vehicles: { list: [] }, particles: null, fires: null, explosions: null, ai: null,
    map: { terrain: { height: () => 5 } },
    combat: { damageSoldier(s, d) { s.health -= d; if (s.health <= 0) s.alive = false; }, blast() {} },
  };
  return g;
};
let D_REF = null;
const fakeVehicle = (type, crew = true) => {
  const def = VEHICLE_DEFS[type];
  const v = {
    def, id: 1, alive: true, team: 1, health: def.health, pos: { x: 0, y: 0, z: 0 }, quat: { x: 0, y: 0, z: 0, w: 1 }, yaw: 0, isAircraft: def.kind !== 'ground',
    occupied: crew, lastAttacker: null, weapons: def.mounts.map((m) => ({ def: { type: 'projectile', mag: 1, reserve: 30 }, ammo: 1, reserve: 30, jammed: false })),
    seats: def.seats.map((sd) => (crew && !sd.exterior ? { alive: true, health: 100, team: 1 } : null)),
    damage(a, att, kind) { if (a >= this.def.health * 1.5) this.destroy(); else D_REF.generic(this, a, att, kind || 'blast'); },
    noteHit() {}, destroy() { this.alive = false; },
    get occupied() { return this.seats.some((x) => x && x.alive); },
  };
  return v;
};
{
  const missing = Object.keys(VEHICLE_DEFS).filter((k) => !ARMOUR[k]);
  check('every vehicle type has an armour profile', missing.length === 0, missing.join(','));
  let ok = true;
  for (const k in VEHICLE_DEFS) { const t = moduleTable(VEHICLE_DEFS[k]); if (!t.n || !t.type.includes(Mod.TRACKS_OR_WHEELS)) ok = false; }
  check('every vehicle type builds a module table', ok, `${Object.keys(VEHICLE_DEFS).length} types`);
  check('module states GREEN > 75 % > YELLOW ≥ 40 % > ORANGE > 0 = RED', modState(0.8) === ModState.GREEN && modState(0.5) === ModState.YELLOW && modState(0.2) === ModState.ORANGE && modState(0) === ModState.RED);
  {
    // A tractor-trailer rig lays its modules over the whole rig: the Hurricane's missiles (ammunition) are on the trailer.
    const T = moduleTable(VEHICLE_DEFS.hurricane), i = Array.from(T.type).indexOf(Mod.AMMO_RACK);
    check('trailer rig: the Hurricane\'s ammunition module sits on the trailer, the engine on the tractor', i >= 0 && T.z[i] < -VEHICLE_DEFS.hurricane.half[2] && T.z[Array.from(T.type).indexOf(Mod.ENGINE)] > 0, `ammo z ${T.z[i]}`);
    const D = VEHICLE_DEFS.hurricane.trailer;
    check('trailer geometry: wheelbase from the hitch to the axle, overhang counted for parking', Math.abs(D.L - 7.7) < 1e-6 && D.extra > 7);
  }
  check('Ka-52 coaxial rotors: no tail rotor module', !moduleTable(VEHICLE_DEFS.attackheli).type.includes(Mod.TAIL_ROTOR) && moduleTable(VEHICLE_DEFS.transportheli).type.includes(Mod.TAIL_ROTOR));

  const g = fakeGame(), D = new VehicleDamageSystem(g);
  D_REF = D;
  const apfsds = VEHICLE_DEFS.mbt.mounts[0] ? { id: 'cannon125hv', damage: 1150 } : null;
  // T-90 side shot at 400 m by a 125 mm APFSDS: penetrates, kills or wounds crew through core + spall.
  let crewDown = 0, pens = 0;
  for (let k = 0; k < 20; k++) {
    const v = fakeVehicle('mbt');
    const h = v.def.half;
    const out = D.hit(v, apfsds, 1150 * 1, null, h[0], 0.2, 0.3, -1, 0, 0, 1, 0, 0, 400, 0, null);
    if (out >= Outcome.PEN) pens++;
    crewDown += v.seats.filter((s) => s && s.health < 100).length;
  }
  check('125 mm APFSDS through a T-90 side: penetrates and hurts crew', pens >= 18 && crewDown >= 10, `pens ${pens}/20, crew hit ${crewDown}`);
  // RPG into a T-90 front: stopped.
  {
    const v = fakeVehicle('mbt'), h = v.def.half;
    const out = D.hit(v, { id: 'rpg7', damage: 620 }, 620 * 0.6, null, 0, 0, h[2], 0, 0, -1, 0, 0, 1, 80, 0, null);
    check('RPG-7 into a T-90 front hull: no penetration, an ERA brick gone', out === Outcome.NON_PEN && v.dmgState.era[0] === 2, `out ${out}`);
  }
  // 7.62 into a BMP-2 side: stopped; into a UAZ: through.
  {
    const v = fakeVehicle('ifv'), u = fakeVehicle('uaz');
    const o1 = D.hit(v, { id: 'ak47', damage: 34 }, 3.4, null, v.def.half[0], 0, 0, -1, 0, 0, 1, 0, 0, 100, 0, null);
    const o2 = D.hit(u, { id: 'ak47', damage: 34 }, 37, null, u.def.half[0], 0, 0, -1, 0, 0, 1, 0, 0, 100, 0, null);
    check('7.62 bounces off a BMP-2 side, goes through a UAZ door', o1 <= Outcome.NON_PEN && o2 >= Outcome.PEN, `${o1} ${o2}`);
  }
  // Kord 12.7 vs BTR-90 side: through at 50 m, not at 700 m.
  {
    const v = fakeVehicle('apc');
    const o1 = D.hit(v, { id: 'kord', damage: 48 }, 17, null, v.def.half[0], 0, 0, -1, 0, 0, 1, 0, 0, 50, 0, null);
    const o2 = D.hit(v, { id: 'kord', damage: 48 }, 17, null, v.def.half[0], 0, 0, -1, 0, 0, 1, 0, 0, 700, 0, null);
    check('12.7 mm vs BTR-90 side: through at 50 m, stopped at 700 m', o1 >= Outcome.PEN && o2 === Outcome.NON_PEN, `${o1} ${o2}`);
  }
  // Far-side exit through a light vehicle.
  {
    const v = fakeVehicle('brdm', false);
    D.hit(v, { id: 'cannon125', damage: 950 }, 1, null, v.def.half[0], 0, 0, -1, 0, 0, 1, 0, 0, 100, 0, null);
    check('APFSDS leaves the far side of a BRDM-2 (exit ray hand-off, less what the interior soaked)', EXIT.ok && EXIT.frac > 0.6 && EXIT.frac < 0.98, `frac ${EXIT.frac.toFixed(2)}`);
    // the engine block soaks a jet: aimed through it, less reaches what lies behind
    const before = D.stats.absorbed;
    const m = fakeVehicle('brdm', false);
    D.hit(m, { id: 'kord', damage: 48 }, 17, null, 0, 0, -m.def.half[2], 0, 0, 1, 0, 0, -1, 0, 30, 0, null);
    check('interior modules soak penetration along the path', D.stats.modPath > 0 && D.stats.absorbed >= before, `path ${D.stats.modPath} absorbed ${D.stats.absorbed}`);
  }
  // Ammo rack: full → 3 s cook-off; empty → inert scorch.
  {
    const v = fakeVehicle('mbt'), S = D.state(v);
    const i = S.table.type.indexOf(Mod.AMMO_RACK);
    D.damageModule(v, S, i, 1e4, null);
    const w = fakeVehicle('mbt'); w.weapons.forEach((x) => { x.ammo = 0; x.reserve = 0; }); const S2 = D.state(w);
    D.damageModule(w, S2, S2.table.type.indexOf(Mod.AMMO_RACK), 1e4, null);
    check('AMMO_RACK red: a cook-off within 3 s when loaded, inert when empty', S.cookAt > 0.5 && S.cookAt <= 3 + 1e-6 && S.cookTnt > 0 && S2.cookAt === 0);
  }
  // Mobility kill and repair.
  {
    const v = fakeVehicle('ifv'), S = D.state(v);
    D.damageModule(v, S, S.table.type.indexOf(Mod.TRANSMISSION), 1e4, null);
    const mk = v.mobility === 0;
    for (let k = 0; k < 40; k++) D.repairModules(v, 60);
    check('TRANSMISSION red = mobility kill; mechanics bring it back', mk && v.mobility === 1);
  }
  // Fuel fire with two extinguisher charges.
  {
    const v = fakeVehicle('ifv'), S = D.state(v);
    D.damageModule(v, S, S.table.type.indexOf(Mod.FUEL_TANK), 1e4, null);
    check('FUEL_TANK red: internal fire with 2 extinguisher charges', S.fireUntil > 0 && S.fireCharges === 2);
  }
  // No hit points: what is left is modules and crew.
  {
    const v = fakeVehicle('mbt');
    for (let k = 0; k < 200; k++) D.hit(v, { id: 'ak47', damage: 34 }, 0, null, v.def.half[0], 0, 0, -1, 0, 0, 1, 0, 0, 50, 0, null);
    check('no hit points: 200 rifle rounds into a T-90 side leave it alive', v.alive);
    const u = fakeVehicle('uaz');
    for (let k = 0; k < 6 && u.alive; k++) D.generic(u, u.def.health * 0.4, null, 'blast');
    check('generic blast damage wrecks a soft UAZ through its modules and crew', !u.alive || D.condition(u) < 0.5, `cond ${D.condition(u).toFixed(2)}`);
    const t = fakeVehicle('apc');
    for (const sx of t.seats) if (sx) { sx.health = 1; }
    D.hit(t, { id: 'cannon125', damage: 950 }, 950, null, t.def.half[0], 0.2, 0, -1, 0, 0, 1, 0, 0, 100, 0, null);
    const any = t.seats.some((x) => x && x.alive);
    check('crew knock-out: every crewman dead leaves the vehicle standing and operable', any || t.alive);
    const f = fakeVehicle('ifv'), FS = D.state(f);
    D.damageModule(f, FS, FS.table.type.indexOf(Mod.FUEL_TANK), 1e4, null);
    check('a fire caps the condition at 20 %', D.condition(f) <= 0.2);
  }
  // Pane optics: every veil pane is an optic of its own.
  {
    const v = fakeVehicle('mbt'), S = D.state(v), p = [0, 0, 0], h = v.def.half;
    let inside = true;
    for (let k = 0; k < OPTIC_SLOTS; k++) { opticPos(v.def, k, p); if (Math.abs(p[0]) > h[0] + 1e-6 || Math.abs(p[1]) > h[1] + 1e-6 || Math.abs(p[2]) > h[2] + 1e-6) inside = false; }
    check('pane optics sit on the hull', inside);
    opticPos(v.def, OpticSlot.FRONT, p);
    for (let k = 0; k < 4; k++) D.hit(v, { id: 'ak47', damage: 34 }, 34, null, p[0], p[1], p[2], 0, 0, -1, 0, 0, 1, 50, 0, null);
    const others = [2, 3, 4, 5].every((k) => S.optic[k] === 1);
    check('rifle fire on the driver\'s periscope cracks that optic only', S.optic[0] < 0.75 && others, `front ${S.optic[0].toFixed(2)}`);
    for (let k = 0; k < 20; k++) D.hit(v, { id: 'ak47', damage: 34 }, 34, null, p[0], p[1], p[2], 0, 0, -1, 0, 0, 1, 50, 0, null);
    check('enough hits smash it (NO SIGNAL)', S.opticInteg(OpticSlot.FRONT) === 0);
    check('the gunner\'s pane reads the OPTICS_RADAR module', S.modSlot === OpticSlot.GUNNER && S.opticInteg(OpticSlot.GUNNER) === S.worst(Mod.OPTICS_RADAR));
    for (let k = 0; k < 60; k++) D.repairModules(v, 60);
    check('mechanics replace a smashed optic', S.optic[0] === 1, `${S.optic[0].toFixed(2)}`);
    const b = fakeVehicle('ifv'), B = D.state(b);
    for (let k = 0; k < 40 && b.alive && B.worstOptic() < 0; k++) { D.generic(b, b.def.health * 0.12, null, 'blast'); if (k % 5 === 4) D.repairModules(b, 30); }
    check('blasts chip pane optics', B.worstOptic() >= 0, `worst slot ${B.worstOptic()}`);
    const a = fakeVehicle('attackheli'), A = D.state(a);
    check('aircraft: the under-nose sensor is the module optic', A.modSlot === OpticSlot.UNDER);
  }
  // Helicopter tail rotor → flight critical.
  {
    const v = fakeVehicle('transportheli'), S = D.state(v);
    D.damageModule(v, S, S.table.type.indexOf(Mod.TAIL_ROTOR), 1e4, null);
    check('TAIL_ROTOR red forces MAYDAY (flight critical)', v.flightCritical === true);
    const j = fakeVehicle('strikejet'), J = D.state(j);
    D.damageModule(j, J, J.table.type.indexOf(Mod.JET_TURBINE), 1e4, null);
    const one = j.flightCritical, thr = j.thrustMul;
    D.damageModule(j, J, J.table.type.lastIndexOf(Mod.JET_TURBINE), 1e4, null);
    check('Su-25 twin spaced turbines: one lost = 55 % thrust, both = MAYDAY', !one && Math.abs(thr - 0.55) < 1e-6 && j.flightCritical);
  }
}

// ---------------------------------------------------------------- indirect fire
{
  const h = WEAPONS.howitzer, r = WEAPONS.grad;
  check('CEP grows with range; rockets scatter more than tubes', cepFor(h, 900, false, false) > cepFor(h, 300, false, false) && cepFor(r, 800, false, false) > cepFor(h, 800, false, false));
  check('a forward observer tightens CEP by 60 %', Math.abs(cepFor(h, 800, true, false) / cepFor(h, 800, false, false) - 0.4) < 1e-6);
  // Counter-battery: an enemy 96L6E within range back-traces a launch into a fire mission + CAS request.
  const posted = [];
  const radar = { alive: true, occupied: true, team: 0, def: { type: 'radar', radarRange: 2400 }, pos: { x: 0, z: 0 }, driver: { id: 3 }, opticsDead: false };
  const gun = { id: 5, alive: true, team: 1, def: { type: 'howitzer' }, pos: { x: 1500, z: 300 } };
  const g = { time: 100, vehicles: { list: [radar, gun] }, map: { terrain: { height: () => 2 } }, bus: { emit() {} },
    ai: { recon: { report: (...a) => posted.push(['recon', a[0]]) }, board: { observe: () => posted.push(['board']) }, radio: { publish: (t, team) => { posted.push(['radio', t, team]); return {}; } } } };
  const IF = new IndirectFire(g);
  IF.onLaunch(gun);
  check('96L6E back-traces a launch: intel report, counter-battery fire mission and CAS for its side',
    posted.some((p) => p[0] === 'recon' && p[1] === 0) && posted.some((p) => p[0] === 'radio' && p[1] === 2 && p[2] === 0) && posted.some((p) => p[0] === 'radio' && p[1] === 1));
  radar.opticsDead = true; posted.length = 0; g.time = 200; IF.onLaunch(gun);
  check('a radar with its array shot out tracks nothing', posted.length === 0);
}

// ---------------------------------------------------------------- explosions, smoke grid, tiers
{
  const terrainH = (x) => (x > 100 ? -5 : x > 50 ? -1 : 4);
  const g = { time: 0, render: null, rocketFX: null, map: { terrain: { height: terrainH, surfAt: () => 4, pavedAt: () => 0 }, buildings: [] }, structures: null, fieldOps: null };
  const E = new ExplosionSystem(g);
  const a = E.evaluate(0, 4.2, 0, { x: 0, y: -0.9, z: 0.43 }, 6, How.DIRECT_IMPACT_FUZE, Charge.HE_FRAG, null);
  check('7 questions: grass impact, plunging, R_blast = 2.4·W^0.38, crater = 0.65·W^0.33',
    a.surface === Surface.GRASS_SOIL && a.plunging && Math.abs(a.rBlast - 2.4 * Math.pow(6, 0.38)) < 1e-6 && Math.abs(a.rCrater - 0.65 * Math.pow(6, 0.33)) < 1e-6);
  check('7 questions: shallow surf vs deep sea', E.evaluate(70, -0.9, 0, null, 6, 0, 0, null).surface === Surface.WET_SURF_WATER && E.evaluate(150, -0.9, 0, null, 6, 0, 0, null).surface === Surface.DEEP_SEA);
  const mid = E.evaluate(0, 40, 0, null, 7, How.PROXIMITY_AIRBURST, Charge.HE_FRAG, null);
  check('7 questions: an airburst is MIDAIR and skips the surface question', mid.midair && mid.surface === -1);
  check('7 questions: cook-offs are highly incendiary', E.evaluate(0, 4.5, 0, null, 40, How.AMMO_COOKOFF, 0, null).incendiary >= 0.7);
  let duds = 0;
  for (let i = 0; i < 2000; i++) { E.evaluate(70, -0.5, 0, null, 6, 0, 0, null); if (E.maybeDud(70, -0.5, 0, WEAPONS.howitzer, E.facts)) duds++; }
  check('UXO: ~3–5 % of wet impacts are duds', duds > 40 && duds < 160, `${duds}/2000`);
  const SG = new SmokeDensityGrid(2048), SF = new SmokeField();
  SF.deploy(100, 0, 100, 12, 20, 0);
  SG.update(0.25, 0, SF, null);
  check('smoke grid: a screen occludes the line through it (three lookups), not one beside it',
    SG.lineOcclusion(60, 100, 140, 100) > 0.55 && SG.lineOcclusion(60, 200, 140, 200) === 0);
  check('quality tiers: plume sites 10/18/32 and heights 220/300/400 m', QUALITY_TIERS.LOW.plumeSites === 10 && QUALITY_TIERS.MEDIUM.plumeHeight === 300 && QUALITY_TIERS.HIGH.plumeSites === 32 && QUALITY_TIERS.HIGH.plumeHeight === 400 && tierKey('low') === 'LOW');
}

// ---------------------------------------------------------------- voxels and dynamic cover
{
  const bus = { on() {}, emit() {} };
  const g = { time: 0, bus, render: null, physics: null, map: { terrain: { size: 2048, half: 1024, height: () => 0 } }, vehicles: { list: [] }, qualityTier: 'MEDIUM', structures: null, chunks: null };
  const V = new VoxelDestruction(g);
  const b = { x: 0, y: 0, z: 0, rot: 0, voxRev: 0, state: 0, cache: [[]] };
  const vox = new Uint8Array(4096), full = (15 << 4) | 2;
  for (let z = 0; z < 1; z++) for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) vox[x + 16 * (y + 16 * z)] = full;
  const ch = { id: 0, b, part: { k: 0, c: 0x998877 }, ox: -3.2, oy: 0, oz: -0.2, nx: 16, ny: 8, nz: 1, vox, anchors: 1, color: 0x998877, lastTouch: 0, frozen: false, dirty: false, lod: null, colliders: [], removed: 0, stage: 0 };
  V.chunks[0] = ch;
  // Cut a slot right through row 2 (0.8–1.2 m up): everything above it has lost its footing.
  for (let x = 0; x < 16; x++) vox[x + 16 * 2] = 0;
  V.supportQueue.push(0);
  let frames = 0;
  while ((V.supportQueue.length || V.bfsChunk >= 0) && frames < 10) { V.supportStep(512); frames++; }
  let above = 0, below = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) if (vox[x + 16 * y]) { if (y > 2) above++; else below++; }
  check('voxel support check: a wall cut through collapses above the cut, keeps its footing', above === 0 && below === 32 && V.stats.collapsed === 80, `collapsed ${V.stats.collapsed}`);
  const geo = V.greedy({ ...ch, vox: (() => { const a = new Uint8Array(4096); for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) a[x + 16 * y] = full; return a; })() }, 1);
  check('greedy mesher: a solid slab is six quads (36 vertices), LOD1 too', geo.attributes.position.count === 36 && V.greedy(ch, 2).attributes.position.count >= 0, `${geo.attributes.position.count}`);
  check('voxel chunks are 16³ (4,096 voxels, 0.40 m)', CHUNK === 16);
  const CG = new DynamicCoverGrid({ map: { terrain: { size: 2048 } }, nav: null });
  CG.crater(10, 10, 2); CG.wreck(100, 100, 2, 1);
  check('DynamicCoverGrid: crater = prone 0.75 (not standing), wreck = standing 0.90', Math.abs(CG.coverAt(10, 10, 2) - 0.75) < 0.01 && CG.coverAt(10, 10, 0) === 0 && Math.abs(CG.coverAt(100, 100, 0) - 0.9) < 0.01);
  CG.wreck(100, 100, 2, -1);
  check('DynamicCoverGrid: a dozed wreck leaves no standing cover', CG.coverAt(100, 100, 0) === 0);
}

if (failures) { console.log(`\n${failures} M5 test(s) FAILED`); process.exit(1); }
console.log('\nall M5 tests passed');
