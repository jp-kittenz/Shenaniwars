import { BONE } from '../soldier-rig.js';
import { Role } from '../../ai/roles.ts';
import { camoPatches, bodyShapes, goggles, loft } from './soldier-shapes.js';

/**
 * The Torsa soldier: clothing, armour and headgear per role, over the shared body (soldier-shapes.js).
 */

const CAMO = [0x394936, 0x536647, 0x758057, 0x485b42, 0x84875a];
const VEST_CAMO = [0x2f433b, 0x586e5a, 0x77836a, 0x435446];
const AUTUMN_CAMO = [0x483a2a, 0x84603b, 0x536034, 0x37442c, 0x975839];
const GHILLIE = [0x494932, 0x8c8758, 0x5b683d, 0x684f39, 0xa49970];
const NIGHT_CAMO = [0x171b22, 0x272c33, 0x303640];
const BLACK = 0x151921;
const SOLE = 0x282e36;
const GLOVE = 0x434b50;
const STRAP = 0x3e5037;
const POUCH = 0x707955;
const METAL = 0x909474;
const HEAD = BONE.HEAD;
const TORSO = BONE.TORSO;
const PELVIS = BONE.PELVIS;
const SIDES = [-1, 1];

/**
 * Torsa infantry: camouflage suit, helmet, armour vest and pouches, with the variants of the special forces, snipers
 * and rear troops.
 */
export function torsaSoldier({ add, only, hi, part, bx, cyl, GEAR, teamHex }) {
  const ALL = (1 << 17) - 1, sf = only(Role.SF), specops = only(13), special = sf | specops, scouts = only(Role.SCOUT, Role.MARKSMAN), autumn = only(12),
    crew = only(Role.OPERATOR, Role.MECHANIC, 15, 16), line = ALL & ~(special | scouts | autumn | crew),
    helmeted = only(Role.SOLDIER, Role.MEDIC, Role.SHOCK, Role.BREACHER, Role.MORTAR, 14), packed = only(Role.SOLDIER, Role.SAPPER, Role.SHOCK),
    HEADGEAR = GEAR.HEADGEAR, VEST = GEAR.VEST;
  const block = (bone, mask, color, w, h, d, x, y, z, gear = 0, rz = 0, rx = 0, ry = 0) => add(bone, part(bx(w, h, d), color, x, y, z, rx, ry, rz, bone + 3),
    mask, gear);
  const limb = (bone, mask, color, rings, x0 = 0, z0 = 0, gear = 0) => {
    const geo = part(loft(rings, hi ? bone === HEAD ? 12 : 8 : 6), color, x0, 0, z0, 0, 0, 0, bone + 1);
    add(bone, geo, mask, gear);
    if (hi && Array.isArray(color) && color !== NIGHT_CAMO) {
      const patches = camoPatches(geo, bone);
      if (patches) add(bone, part(patches, color, 0, 0, 0, 0, 0, 0, bone + 19), mask, gear);
    }
  };
  const cap = (mask, color, rings, z0 = 0) => limb(HEAD, mask, color, rings, 0, z0, HEADGEAR);
  for (const [mask, jacket] of [[line, CAMO], [crew | scouts, VEST_CAMO], [autumn, AUTUMN_CAMO], [sf, NIGHT_CAMO], [specops, GHILLIE]]) {
    bodyShapes(limb, mask, jacket);
  }
  limb(PELVIS, ALL, BLACK, [[0.025, 0.215, 0.155], [0.103, 0.211, 0.154]]);
  block(PELVIS, ALL, GLOVE, 0.094, 0.053, 0.026, 0, 0.065, 0.16);
  limb(TORSO, ALL ^ special, STRAP, [[0.433, 0.179, 0.143], [0.526, 0.155, 0.143], [0.564, 0.144, 0.129]]);
  limb(TORSO, special, BLACK, [[0.437, 0.15, 0.131], [0.54, 0.14, 0.118]]);
  const plated = ALL & ~(special | only(Role.ENGINEER, Role.BREACHER, 16));
  for (const [mask, vest, pouch] of [[plated, STRAP, POUCH], [special, BLACK, SOLE]]) {
    limb(TORSO, mask, vest, [[0.043, 0.197, 0.154], [0.103, 0.222, 0.173], [0.342, 0.229, 0.184], [0.438, 0.153, 0.142]], 0, 0, VEST);
    limb(TORSO, mask, pouch, [[0.106, 0.166, 0.04], [0.346, 0.177, 0.055], [0.416, 0.115, 0.038]], 0, 0.141, VEST);
    for (const s of SIDES) {
      block(TORSO, mask, vest, 0.069, 0.2, 0.055, s * 0.138, 0.397, 0.127, VEST, s * 0.24);
      block(TORSO, mask, vest, 0.07, 0.043, 0.31, s * 0.132, 0.465, 0, VEST);
      if (hi) block(TORSO, mask, pouch, 0.074, 0.038, 0.03, s * 0.146, 0.38, 0.155, VEST);
    }
    if (!hi) continue;
    for (const y of [0.29, 0.324, 0.358]) block(TORSO, mask, vest, 0.249, 0.018, 0.022, 0, y, 0.194, VEST);
    const pouched = mask & ~only(Role.SAPPER, 16);
    for (const x of [-0.103, 0, 0.103]) {
      limb(TORSO, pouched, vest, [[0.08, 0.042, 0.036], [0.12, 0.053, 0.044], [0.259, 0.05, 0.04]], x, 0.185, VEST);
      block(TORSO, pouched, pouch, 0.102, 0.052, 0.024, x, 0.239, 0.224, VEST);
      block(TORSO, pouched, BLACK, 0.025, 0.067, 0.013, x, 0.193, 0.235, VEST);
      block(TORSO, pouched, METAL, 0.024, 0.016, 0.012, x, 0.176, 0.243, VEST);
    }
  }
  limb(HEAD, ALL, SOLE, [[-0.024, 0.086, 0.091], [0.055, 0.135, 0.146], [0.175, 0.157, 0.16], [0.207, 0.142, 0.139], [0.242, 0.077, 0.085]]);
  limb(HEAD, ALL ^ special, 0xb88a67, [[0.113, 0.107, 0.031], [0.172, 0.127, 0.036]], 0, 0.133);
  limb(HEAD, ALL, BLACK, [[0.022, 0.099, 0.04], [0.092, 0.131, 0.047], [0.121, 0.109, 0.045]], 0, 0.12);
  cap(helmeted, CAMO, [[0.17, 0.19, 0.211], [0.214, 0.197, 0.224], [0.278, 0.184, 0.206], [0.326, 0.14, 0.157], [0.356, 0.072, 0.088]], -0.014);
  cap(helmeted, STRAP, [[0.16, 0.19, 0.212], [0.181, 0.195, 0.218]], -0.013);
  cap(special, SOLE, [[0.182, 0.17, 0.19], [0.227, 0.187, 0.201], [0.312, 0.156, 0.166], [0.346, 0.081, 0.1]], -0.012);
  cap(special, BLACK, [[0.178, 0.176, 0.197], [0.197, 0.186, 0.203]], -0.01);
  block(HEAD, special, BLACK, 0.071, 0.08, 0.034, 0, 0.266, 0.172, HEADGEAR);
  block(HEAD, special, GLOVE, 0.044, 0.044, 0.017, 0, 0.262, 0.193, HEADGEAR);
  function goggles2(mask, y, z, lens, glint) {
    goggles((g, c) => add(HEAD, part(g, c, 0, y, z), mask, HEADGEAR), hi, BLACK, lens, glint);
  }
  goggles2(only(Role.SOLDIER, Role.MORTAR), 0.244, 0.22, 0x385369, 0xabcad4);
  goggles2(sf, 0.136, 0.184, 0x293542, 0x90acc0);
  goggles2(specops, 0.136, 0.184, 0x735121, 0xf5c963);
  goggles2(autumn, 0.136, 0.184, 0x982c22, 0xff8356);
  goggles2(only(Role.OPERATOR), 0.124, 0.195, 0x385369, 0xabcad4);
  goggles2(only(Role.SAPPER), 0.134, 0.184, 0x83653b, 0xe7bf82);
  goggles2(only(Role.SHOCK), 0.128, 0.187, 0x202935, 0x849fa1);
  goggles((g, c) => add(HEAD, part(g, c, 0, 0.125, 0.206), only(Role.ENGINEER, Role.BREACHER, 15), HEADGEAR), hi, BLACK, 0x364c51, 0x99b7b7, 0.17, 0.122);
  cap(only(14), CAMO, [[0.197, 0.12, 0.046], [0.261, 0.148, 0.053], [0.291, 0.117, 0.034]], 0.177);
  for (const s of SIDES) {
    const headset = special | helmeted & ~only(Role.BREACHER) | scouts;
    add(HEAD, part(cyl(0.064, 0.068, 0.058, 8), BLACK, s * 0.161, 0.122, 0, 0, 0, Math.PI / 2), headset, HEADGEAR);
    if (hi) {
      block(HEAD, headset, GLOVE, 0.025, 0.075, 0.073, s * 0.185, 0.121, 0, HEADGEAR);
      block(HEAD, helmeted, STRAP, 0.025, 0.156, 0.029, s * 0.131, 0.099, 0.105, HEADGEAR, s * 0.26);
      block(HEAD, helmeted, METAL, 0.041, 0.087, 0.059, s * 0.182, 0.207, 0.029, HEADGEAR);
      block(HEAD, special, BLACK, 0.032, 0.053, 0.156, s * 0.174, 0.216, 0, HEADGEAR);
      for (const z of [-0.05, 0, 0.05]) block(HEAD, special, GLOVE, 0.014, 0.025, 0.018, s * 0.192, 0.216, z, HEADGEAR);
    }
  }
  cap(scouts, VEST_CAMO, [[0.193, 0.177, 0.178], [0.285, 0.157, 0.156], [0.317, 0.119, 0.126]]);
  cap(scouts, STRAP, [[0.204, 0.181, 0.183], [0.242, 0.176, 0.177]]);
  cap(only(Role.SCOUT), VEST_CAMO, [[0.161, 0.265, 0.269], [0.184, 0.267, 0.271], [0.223, 0.17, 0.176]]);
  cap(only(Role.MARKSMAN), STRAP, [[0.179, 0.124, 0.112], [0.206, 0.145, 0.1]], 0.161);
  limb(HEAD, scouts, VEST_CAMO, [[0.002, 0.128, 0.14], [0.09, 0.155, 0.174], [0.117, 0.132, 0.179]]);
  limb(TORSO, scouts, VEST_CAMO, [[0.02, 0.138, 0.092], [0.104, 0.199, 0.129], [0.499, 0.203, 0.131], [0.62, 0.145, 0.11]], 0, -0.268);
  limb(TORSO, scouts, STRAP, [[0.454, 0.21, 0.129], [0.549, 0.197, 0.133], [0.61, 0.169, 0.103]], 0, -0.279);
  block(TORSO, only(Role.SCOUT), BLACK, 0.158, 0.074, 0.075, 0, 0.365, 0.23);
  limb(TORSO, packed, CAMO, [[0.047, 0.126, 0.075], [0.103, 0.169, 0.095], [0.427, 0.17, 0.101], [0.49, 0.124, 0.07]], 0, -0.236);
  limb(TORSO, special, SOLE, [[0.105, 0.125, 0.064], [0.382, 0.151, 0.085], [0.439, 0.12, 0.052]], 0, -0.213);
  for (const s of SIDES) {
    block(TORSO, only(Role.SAPPER), STRAP, 0.106, 0.143, 0.079, s * 0.143, 0.334, -0.282);
    block(TORSO, only(Role.MEDIC, 16, Role.ENGINEER, 14), STRAP, 0.061, 0.33, 0.123, s * 0.109, 0.28, -0.181);
    block(TORSO, only(Role.MORTAR, Role.BREACHER), STRAP, 0.04, 0.397, 0.099, s * 0.084, 0.296, -0.192);
    block(TORSO, only(Role.MECHANIC), SOLE, 0.052, 0.305, 0.108, s * 0.101, 0.306, -0.173);
    if (hi) {
      block(TORSO, scouts, STRAP, 0.032, 0.432, 0.021, s * 0.099, 0.292, -0.374);
      block(TORSO, scouts, METAL, 0.044, 0.04, 0.021, s * 0.099, 0.382, -0.388);
      block(TORSO, packed, STRAP, 0.042, 0.315, 0.023, s * 0.075, 0.274, -0.311);
      block(TORSO, packed, POUCH, 0.053, 0.039, 0.024, s * 0.075, 0.312, -0.33);
      add(TORSO, part(cyl(0.026, 0.027, 0.05, 6), GLOVE, 0.04 * s, 0.365, 0.274, Math.PI / 2), only(Role.SCOUT));
      block(TORSO, special, BLACK, 0.038, 0.281, 0.023, s * 0.069, 0.271, -0.278);
    }
  }
  for (const s of SIDES) {
    const upper = s > 0 ? BONE.UARM_L : BONE.UARM_R, forearm = upper + 1, thigh = s > 0 ? BONE.THIGH_L : BONE.THIGH_R, shin = thigh + 1;
    limb(forearm, ALL, BLACK, [[-0.367, 0.046, 0.049], [-0.311, 0.066, 0.077], [-0.243, 0.059, 0.06]]);
    limb(shin, ALL, BLACK, [[-0.403, 0.085, 0.149], [-0.359, 0.086, 0.146], [-0.312, 0.073, 0.094], [-0.245, 0.077, 0.082]], 0, 0.03);
    limb(shin, ALL, SOLE, [[-0.418, 0.079, 0.14], [-0.394, 0.088, 0.152]], 0, 0.031);
    limb(shin, ALL & ~only(Role.SHOCK, Role.BREACHER), SOLE, [[-0.107, 0.049, 0.038], [-0.045, 0.082, 0.051], [0.034, 0.063, 0.036]], 0, 0.079);
    limb(upper, ALL ^ special, teamHex, [[-0.162, 0.083, 0.088], [-0.137, 0.088, 0.092]]);
    if (s > 0) {
      for (const y of [-0.154, -0.1]) limb(upper, specops, 0xe8d841, [[y - 0.016, 0.088, 0.091], [y + 0.016, 0.093, 0.097]]);
      block(upper, sf, GLOVE, 0.033, 0.09, 0.117, 0.096, -0.055, 0);
    }
    if (hi) {
      block(upper, (line | scouts) & ~only(Role.MEDIC, Role.ENGINEER), STRAP, 0.046, 0.118, 0.146, s * 0.086, -0.042, 0, 0, s * 0.17);
      block(upper, (line | scouts) & ~only(Role.MEDIC, Role.ENGINEER), POUCH, 0.018, 0.045, 0.115, s * 0.106, -0.039, 0);
      block(PELVIS, ALL, SOLE, 0.074, 0.114, 0.115, s * 0.191, 0.021, 0);
      block(thigh, ALL ^ special, STRAP, 0.05, 0.148, 0.144, s * 0.101, -0.181, 0);
      block(thigh, ALL ^ special, POUCH, 0.059, 0.04, 0.151, s * 0.106, -0.126, 0);
      block(thigh, special, BLACK, 0.047, 0.149, 0.112, s * 0.103, -0.177, 0);
      for (const y of [-0.131, -0.249]) limb(thigh, special, SOLE, [[y - 0.013, 0.104, 0.113], [y + 0.013, 0.108, 0.116]]);
      limb(forearm, ALL, SOLE, [[-0.254, 0.069, 0.066], [-0.219, 0.076, 0.074]]);
      block(forearm, ALL, BLACK, 0.055, 0.069, 0.056, -s * 0.049, -0.291, 0.038);
      block(forearm, ALL, SOLE, 0.032, 0.107, 0.121, s * 0.073, -0.072, -0.01);
      for (const z of [-0.034, 0, 0.034]) block(forearm, ALL, GLOVE, 0.016, 0.03, 0.021, s * 0.054, -0.314, z);
      block(shin, ALL & ~only(Role.SHOCK, Role.BREACHER), GLOVE, 0.095, 0.046, 0.015, 0, -0.04, 0.126);
      for (let j = 0; j < 3; j++) block(shin, ALL, GLOVE, 0.098, 0.011, 0.021, 0, -0.257 - j * 0.027, 0.111 + j * 0.006);
    }
  }
  if (hi) {
    for (const s of SIDES) {
      block(TORSO, only(Role.ENGINEER), STRAP, 0.04, 0.28, 0.037, s * 0.127, 0.579, -0.374);
      block(HEAD, only(Role.MECHANIC), GLOVE, 0.027, 0.087, 0.041, s * 0.099, 0.277, 0.095, HEADGEAR);
      block(TORSO, only(Role.SHOCK), SOLE, 0.066, 0.24, 0.067, s * 0.174, 0.28, 0.169, VEST);
      block(TORSO, only(Role.MEDIC, 16), STRAP, 0.04, 0.394, 0.026, s * 0.121, 0.263, -0.405);
    }
  }
  cap(autumn, AUTUMN_CAMO, [[0.147, 0.221, 0.234], [0.262, 0.215, 0.228], [0.36, 0.153, 0.172], [0.389, 0.096, 0.104]], -0.033);
  limb(TORSO, autumn, AUTUMN_CAMO, [[0.293, 0.255, 0.188], [0.456, 0.316, 0.218], [0.537, 0.231, 0.173]], 0, -0.033);
  limb(TORSO, autumn, AUTUMN_CAMO, [[0.032, 0.161, 0.092], [0.409, 0.201, 0.114]], 0, -0.209);
  if (hi) {
    for (const s of SIDES) {
      const upper = s > 0 ? BONE.UARM_L : BONE.UARM_R, thigh = s > 0 ? BONE.THIGH_L : BONE.THIGH_R;
      for (let j = 0; j < 5; j++) {
        const leaf = AUTUMN_CAMO[(j + (s > 0 ? 2 : 0)) % AUTUMN_CAMO.length], tilt = s * (j % 2 ? -0.38 : 0.31);
        block(HEAD, autumn, leaf, 0.084, 0.123, 0.059, s * (0.168 - 0.018 * Math.abs(j - 2)), 0.157 + j % 2 * 0.031, 0.144 - j * 0.079, HEADGEAR, tilt);
        block(upper, autumn, leaf, 0.057, 0.125, 0.092, s * 0.085, -0.032 - j * 0.04, 0.042 - j * 0.023, 0, tilt);
        block(thigh, autumn, leaf, 0.069, 0.127, 0.072, s * 0.095, -0.098 - j * 0.049, 0.05 - j * 0.022, 0, tilt);
        block(TORSO, autumn, leaf, 0.095, 0.138, 0.049, s * (0.04 + j * 0.047), 0.434 - j % 2 * 0.026, 0.151 - j * 0.009, 0, tilt);
      }
    }
    for (let i = -3; i <= 3; i++) {
      const x = i * 0.052;
      block(HEAD, autumn, AUTUMN_CAMO[(i + 3) % 5], 0.066, 0.06, 0.047, x, 0.216 + i % 2 * 0.011, 0.195 - 0.019 * Math.abs(i), HEADGEAR, 0.23 * i);
      block(TORSO, autumn, AUTUMN_CAMO[(i + 4) % 5], 0.087, 0.166, 0.048, x, 0.341 - i % 2 * 0.025, -0.311, 0, 0.21 * i);
    }
    block(TORSO, specops, SOLE, 0.074, 0.076, 0.054, 0.136, 0.404, 0.202);
    add(TORSO, part(cyl(0.022, 0.022, 0.025, 8), 0x779397, 0.136, 0.405, 0.231, Math.PI / 2), specops);
    block(TORSO, sf, BLACK, 0.074, 0.105, 0.055, -0.142, 0.376, 0.195);
    block(TORSO, sf, GLOVE, 0.009, 0.119, 0.01, -0.147, 0.477, 0.196);
  }
}
