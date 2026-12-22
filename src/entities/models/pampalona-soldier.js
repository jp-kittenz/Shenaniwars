import { BONE } from '../soldier-rig.js';
import { Role } from '../../ai/roles.ts';
import { camoPatches, goggles, bodyShapes, loft } from './soldier-shapes.js';

/**
 * The Pampalona soldier: clothing, armour and headgear per role, over the shared body (soldier-shapes.js).
 */

const FIELD = [0x878675, 0xb3ae96, 0x757968, 0xccc4ab, 0x999680];
const VEST_CAMO = [0x787453, 0x504937, 0x9a8b61, 0x535839, 0xb19d73];
const BLACK = 0x233940;
const OLIVE = 0x60634a;
const TAN = 0xb79b70;
const STRAP = 0x76573c;
const RUBBER = 0x20232a;
const SOLE = 0x474637;
const BOOT = 0x82775b;
const HEAD = BONE.HEAD;
const TORSO = BONE.TORSO;
const PELVIS = BONE.PELVIS;
const SIDES = [-1, 1];

/**
 * Pampalona infantry: field uniform, helmet, plate carrier and pouches, with the variants of the special forces,
 * scouts and rear troops.
 */
export function pampalonaSoldier({ add, only, hi, part, bx, cyl, GEAR, teamHex, skin }) {
  const ALL = (1 << 17) - 1, sf = only(Role.SF), specops = only(13), special = sf | specops, line = ALL ^ special, desert = only(12),
    capped = only(Role.SCOUT, Role.MARKSMAN), helmeted = only(Role.SOLDIER, Role.SHOCK, Role.BREACHER, Role.MEDIC, Role.MORTAR, 14), HEADGEAR = GEAR.HEADGEAR,
    VEST = GEAR.VEST;
  function limb(bone, mask, color, rings, x0 = 0, z0 = 0, gear = 0) {
    const geo = part(loft(rings, hi ? bone === HEAD ? 12 : 8 : 6), color, x0, 0, z0, 0, 0, 0, bone + 6);
    add(bone, geo, mask, gear);
    if (hi && Array.isArray(color)) {
      const patches = camoPatches(geo, bone);
      if (patches) add(bone, part(patches, color, 0, 0, 0, 0, 0, 0, bone + 14), mask, gear);
    }
  }
  const block = (bone, mask, color, w, h, d, x, y, z, gear = 0, rz = 0, ry = 0) => add(bone, part(bx(w, h, d), color, x, y, z, 0, ry, rz), mask, gear);
  const cap = (mask, color, rings, z0 = 0) => limb(HEAD, mask, color, rings, 0, z0, HEADGEAR);
  const goggles2 = (mask, lens, halfW, height, y, z, frame = RUBBER) => goggles((g, c) => add(HEAD, part(g, c, 0, y, z), mask, HEADGEAR), hi, frame, lens,
    0xa6c3c9, halfW, height);
  for (const [mask, jacket, trousers] of [[line ^ desert, FIELD, FIELD], [desert, VEST_CAMO, VEST_CAMO], [sf, OLIVE, VEST_CAMO], [specops, BLACK, BLACK]]) {
    bodyShapes(limb, mask, jacket, trousers);
  }
  limb(PELVIS, ALL, SOLE, [[0.027, 0.218, 0.158], [0.102, 0.214, 0.16]]);
  block(PELVIS, ALL, TAN, 0.092, 0.054, 0.023, 0, 0.063, 0.159);
  limb(TORSO, ALL ^ specops, BOOT, [[0.43, 0.144, 0.126], [0.513, 0.155, 0.137], [0.546, 0.131, 0.119]]);
  limb(TORSO, specops, RUBBER, [[0.404, 0.211, 0.17], [0.485, 0.191, 0.16], [0.56, 0.143, 0.141]]);
  const plated = line & ~only(Role.ENGINEER, Role.BREACHER, 16);
  for (const [mask, vest, pouch] of [[plated, BOOT, 0xb8b08e], [sf, STRAP, 0x997952], [specops, 0x977c52, TAN]]) {
    limb(TORSO, mask, vest, [[0.04, 0.177, 0.149], [0.102, 0.222, 0.173], [0.342, 0.229, 0.184], [0.438, 0.153, 0.142]], 0, 0, VEST);
    limb(TORSO, mask, pouch, [[0.094, 0.162, 0.044], [0.334, 0.17, 0.053], [0.413, 0.111, 0.038]], 0, 0.141, VEST);
    for (const s of SIDES) {
      block(TORSO, mask, vest, 0.061, 0.175, 0.049, s * 0.139, 0.392, 0.127, VEST, s * 0.22);
      block(TORSO, mask, vest, 0.062, 0.042, 0.269, s * 0.128, 0.46, 0, VEST);
      if (hi) block(TORSO, mask, SOLE, 0.067, 0.032, 0.022, s * 0.146, 0.362, 0.156, VEST);
    }
    if (hi) {
      for (const y of [0.269, 0.309, 0.349]) block(TORSO, mask, vest, 0.234, 0.021, 0.018, 0, y, 0.193, VEST);
      for (const x of [-0.103, 0, 0.103]) {
        const pouched = mask & ~only(Role.SAPPER, 16);
        limb(TORSO, pouched, vest, [[0.075, 0.039, 0.032], [0.101, 0.055, 0.043], [0.236, 0.05, 0.041]], x, 0.188, VEST);
        block(TORSO, pouched, pouch, 0.092, 0.043, 0.024, x, 0.219, 0.222, VEST);
        block(TORSO, pouched, SOLE, 0.022, 0.065, 0.013, x, 0.172, 0.234, VEST);
      }
    }
  }
  for (const [mask, colour] of [[line, skin], [sf, 0xad8c73], [specops, RUBBER]]) {
    limb(HEAD, mask, colour, [[-0.018, 0.086, 0.095], [0.046, 0.127, 0.142], [0.141, 0.154, 0.162], [0.202, 0.141, 0.142], [0.242, 0.079, 0.09]]);
  }
  limb(HEAD, line, 0x483c32, [[0.048, 0.092, 0.061], [0.096, 0.141, 0.112], [0.157, 0.157, 0.126], [0.201, 0.147, 0.115], [0.24, 0.094, 0.08]], 0, -0.045);
  cap(helmeted, FIELD, [[0.176, 0.19, 0.212], [0.208, 0.198, 0.223], [0.27, 0.184, 0.204], [0.327, 0.134, 0.152], [0.356, 0.067, 0.081]], -0.012);
  cap(helmeted, SOLE, [[0.169, 0.191, 0.213], [0.185, 0.195, 0.219]], -0.012);
  cap(helmeted, BOOT, [[0.218, 0.199, 0.223], [0.241, 0.196, 0.22]], -0.012);
  cap(special, TAN, [[0.171, 0.175, 0.201], [0.229, 0.188, 0.212], [0.294, 0.158, 0.182], [0.347, 0.088, 0.104], [0.354, 0.045, 0.052]], -0.014);
  cap(special, STRAP, [[0.164, 0.177, 0.201], [0.187, 0.185, 0.21]], -0.013);
  cap(capped, FIELD, [[0.183, 0.175, 0.179], [0.277, 0.154, 0.159], [0.304, 0.115, 0.128]]);
  cap(only(Role.SCOUT), BOOT, [[0.156, 0.242, 0.239], [0.177, 0.245, 0.248], [0.218, 0.166, 0.174]]);
  cap(only(Role.MARKSMAN), BOOT, [[0.177, 0.104, 0.105], [0.197, 0.138, 0.113]], 0.153);
  cap(desert, VEST_CAMO, [[0.15, 0.211, 0.233], [0.234, 0.223, 0.246], [0.332, 0.175, 0.19], [0.381, 0.084, 0.099]], -0.03);
  cap(desert | capped, OLIVE, [[0.005, 0.116, 0.137], [0.077, 0.143, 0.166], [0.11, 0.134, 0.166]]);
  cap(only(Role.MORTAR, 14), SOLE, [[0.202, 0.139, 0.048], [0.26, 0.155, 0.056], [0.291, 0.116, 0.039]], 0.175);
  goggles2(line & ~only(Role.BREACHER, Role.ENGINEER, 15, Role.OPERATOR), 0x273439, 0.153, 0.071, 0.132, 0.179);
  goggles2(only(Role.BREACHER, Role.ENGINEER, 15), 0x40585c, 0.178, 0.126, 0.124, 0.202);
  goggles2(only(Role.OPERATOR), 0x2a424d, 0.163, 0.085, 0.125, 0.206);
  goggles2(sf, 0x786173, 0.164, 0.106, 0.13, 0.189, 0x493e30);
  goggles2(specops, 0x31545a, 0.17, 0.115, 0.13, 0.197, 0x131d21);
  cap(sf, 0x967665, [[0.001, 0.11, 0.12], [0.052, 0.143, 0.151], [0.099, 0.138, 0.168]], 0.009);
  cap(specops, 0x19272b, [[-0.017, 0.084, 0.085], [0.043, 0.14, 0.102], [0.119, 0.071, 0.079]], 0.102);
  for (const [r, z, colour] of [[0.061, 0.203, RUBBER], [0.047, 0.226, 0x395053], [0.031, 0.237, 0x121f22]]) {
    add(HEAD, part(cyl(r, r, 0.029, 10), colour, 0, 0.035, z, Math.PI / 2), specops, HEADGEAR);
  }
  for (const s of SIDES) {
    add(HEAD, part(cyl(0.047, 0.052, 0.077, 8), SOLE, s * 0.129, 0.037, 0.128, Math.PI / 2, s * 0.76), specops, HEADGEAR);
    add(HEAD, part(cyl(0.044, 0.045, 0.014, 8), TAN, s * 0.157, 0.037, 0.158, Math.PI / 2, s * 0.76), specops, HEADGEAR);
    add(HEAD, part(cyl(0.065, 0.061, 0.053, 10), STRAP, s * 0.16, 0.118, 0, 0, 0, Math.PI / 2), special, HEADGEAR);
    block(HEAD, helmeted, SOLE, 0.025, 0.187, 0.032, s * 0.115, 0.091, 0.079, HEADGEAR, -s * 0.38);
    if (hi) {
      block(HEAD, (helmeted | special) & ~only(Role.MEDIC), SOLE, 0.025, 0.044, 0.141, s * 0.18, 0.221, 0.006, HEADGEAR);
      block(HEAD, (helmeted | special) & ~only(Role.MEDIC), TAN, 0.031, 0.064, 0.062, s * 0.187, 0.221, 0.031, HEADGEAR);
    }
  }
  cap(helmeted, SOLE, [[0.004, 0.081, 0.046], [0.031, 0.103, 0.046]], 0.097);
  block(HEAD, (helmeted | special) & ~only(Role.MEDIC), RUBBER, 0.064, 0.069, 0.037, 0, 0.261, 0.196, HEADGEAR);
  if (hi) {
    block(HEAD, (helmeted | special) & ~only(Role.MEDIC), SOLE, 0.041, 0.043, 0.025, 0, 0.267, 0.22, HEADGEAR);
    block(HEAD, sf, RUBBER, 0.131, 0.014, 0.019, 0.112, 0.047, 0.141, HEADGEAR, 0.19, -0.61);
    block(HEAD, sf, RUBBER, 0.042, 0.027, 0.029, 0.057, 0.036, 0.181, HEADGEAR);
    block(TORSO, sf, RUBBER, 0.062, 0.126, 0.053, 0.136, 0.351, 0.177, VEST);
    block(TORSO, sf, RUBBER, 0.009, 0.133, 0.011, 0.141, 0.47, 0.174, VEST);
    for (const x of [-0.045, 0, 0.045]) block(TORSO, sf, 0x913939, 0.024, 0.086, 0.024, x, 0.305, 0.209, VEST);
  }
  const packed = only(Role.SOLDIER, Role.SAPPER, Role.SHOCK, Role.SCOUT, Role.MARKSMAN);
  limb(TORSO, packed, FIELD, [[0.035, 0.132, 0.079], [0.107, 0.179, 0.111], [0.416, 0.174, 0.113], [0.505, 0.142, 0.078]], 0, -0.231);
  limb(TORSO, special, STRAP, [[0.097, 0.132, 0.067], [0.365, 0.16, 0.091], [0.443, 0.115, 0.059]], 0, -0.208);
  limb(TORSO, desert, VEST_CAMO, [[0.201, 0.202, 0.169], [0.425, 0.274, 0.215], [0.566, 0.186, 0.171]], 0, -0.043);
  block(TORSO, only(Role.SCOUT), RUBBER, 0.143, 0.064, 0.061, 0, 0.355, 0.204);
  for (const s of SIDES) {
    const upper = s > 0 ? BONE.UARM_L : BONE.UARM_R, forearm = upper + 1, thigh = s > 0 ? BONE.THIGH_L : BONE.THIGH_R, shin = thigh + 1;
    limb(upper, line, teamHex, [[-0.166, 0.083, 0.088], [-0.143, 0.087, 0.091]]);
    limb(forearm, ALL, SOLE, [[-0.255, 0.066, 0.065], [-0.222, 0.074, 0.072]]);
    for (const [mask, color] of [[line | specops, TAN], [sf, OLIVE]]) {
      limb(forearm, mask, color, [[-0.358, 0.035, 0.046], [-0.329, 0.058, 0.069], [-0.283, 0.062, 0.063], [-0.243, 0.053, 0.054]]);
      if (hi) limb(forearm, mask, color, [[-0.327, 0.024, 0.028], [-0.279, 0.028, 0.029]], -s * 0.045, 0.036);
    }
    limb(shin, ALL, STRAP, [[-0.403, 0.085, 0.149], [-0.359, 0.086, 0.146], [-0.312, 0.073, 0.094], [-0.245, 0.077, 0.082]], 0, 0.03);
    limb(shin, ALL, RUBBER, [[-0.418, 0.079, 0.14], [-0.394, 0.088, 0.152]], 0, 0.031);
    limb(shin, ALL & ~only(Role.SHOCK, Role.BREACHER), SOLE, [[-0.118, 0.039, 0.027], [-0.059, 0.081, 0.053], [0.021, 0.064, 0.038]], 0, 0.073);
    block(TORSO, only(Role.SAPPER), SOLE, 0.106, 0.143, 0.079, s * 0.143, 0.334, -0.282);
    block(TORSO, only(Role.MEDIC, 16, Role.ENGINEER, 14), BOOT, 0.061, 0.33, 0.123, s * 0.109, 0.28, -0.181);
    block(TORSO, only(Role.MORTAR, Role.BREACHER), BOOT, 0.04, 0.397, 0.099, s * 0.084, 0.296, -0.192);
    block(TORSO, only(Role.MECHANIC), SOLE, 0.052, 0.305, 0.108, s * 0.101, 0.306, -0.173);
    if (hi) {
      limb(shin, line & ~only(Role.SHOCK, Role.BREACHER), BOOT, [[-0.091, 0.037, 0.021], [-0.045, 0.064, 0.032], [0.007, 0.047, 0.023]], 0, 0.104);
      for (let j = 0; j < 3; j++) block(shin, ALL, SOLE, 0.093, 0.012, 0.014, 0, -0.261 - j * 0.027, 0.111 + j * 0.006);
      limb(thigh, ALL, BOOT, [[-0.248, 0.05, 0.061], [-0.205, 0.056, 0.078], [-0.106, 0.043, 0.067]], s * 0.09);
      block(thigh, ALL, TAN, 0.018, 0.037, 0.111, s * 0.14, -0.132, 0);
      limb(thigh, special, SOLE, [[-0.291, 0.101, 0.108], [-0.266, 0.1, 0.106]]);
      block(upper, ALL & ~only(Role.MEDIC, 16), SOLE, 0.018, 0.085, 0.093, s * 0.094, -0.065, 0);
      if (s > 0) {
        block(upper, sf, 0xc7a353, 0.015, 0.045, 0.055, 0.105, -0.065, 0);
        block(upper, specops, 0x8b1e3f, 0.015, 0.045, 0.055, 0.105, -0.065, 0);
      }
      block(TORSO, packed, BOOT, 0.038, 0.32, 0.022, s * 0.075, 0.27, -0.31);
      block(TORSO, packed, TAN, 0.048, 0.038, 0.025, s * 0.075, 0.288, -0.324);
      block(TORSO, special, SOLE, 0.034, 0.256, 0.023, s * 0.078, 0.27, -0.272);
      block(TORSO, only(Role.ENGINEER), SOLE, 0.034, 0.281, 0.069, s * 0.117, 0.586, -0.364);
      block(HEAD, only(Role.MECHANIC), SOLE, 0.026, 0.084, 0.046, s * 0.092, 0.273, 0.09, HEADGEAR);
      for (let j = 0; j < 5; j++) {
        const leaf = VEST_CAMO[j], tilt = s * (j % 2 ? 0.35 : -0.31);
        block(HEAD, desert, leaf, 0.081, 0.109, 0.052, s * (0.168 - 0.016 * Math.abs(j - 2)), 0.17, 0.14 - j * 0.082, HEADGEAR, tilt);
        block(upper, desert, leaf, 0.05, 0.11, 0.077, s * 0.083, -0.066 - j * 0.037, 0.043 - j * 0.021, 0, tilt);
        block(thigh, desert, leaf, 0.06, 0.13, 0.077, s * 0.097, -0.11 - j * 0.046, 0.048 - j * 0.023, 0, tilt);
        block(TORSO, desert, leaf, 0.081, 0.133, 0.041, s * (0.032 + j * 0.046), 0.45 - j * 0.017, 0.171 - j * 0.015, 0, tilt);
      }
    }
  }
}
