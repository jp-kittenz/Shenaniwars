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

console.log(failures ? `\n${failures} MM1 test(s) FAILED` : '\nall MM1 tests passed');
process.exit(failures ? 1 : 0);
