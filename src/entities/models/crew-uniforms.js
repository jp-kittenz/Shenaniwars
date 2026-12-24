import { BONE } from '../soldier-rig.js';
import { bodyShapes, goggles, loft } from './soldier-shapes.js';

/**
 * Working uniforms: medical staff, clerks, pilots, ambulance crews, sailors, deck crews, mechanics and firemen. Each
 * job is one bit of the parts' `roles` masks, as the combat roles are for the infantry (soldier-model.js).
 */

/** The jobs that wear a working uniform; the index is the job's bit in the `roles` masks and its number in the skin. */
const CREW_ROLES = ['DOCTOR', 'NURSE', 'ORDERLY', 'CLERK', 'PILOT', 'AMBULANCE', 'CAPTAIN', 'FDO', 'DECKOP', 'MECH_AIR', 'MECH_NAV', 'MECH_GND', 'MED_NAV',
  'FIRE', 'SPOTTER', 'GUNNER', 'AVIATOR'];

const CREW_INDEX = Object.fromEntries(CREW_ROLES.map((role, i) => [role, i]));

/** The skin of a man in a working uniform (the high bits mark it), 0 for a combat soldier. */
export function crewSkin(s) {
  if (!s.naval && !s.ncuAmb && !s.ncuKind) return 0;
  const role = CREW_INDEX[s.naval?.role ?? (s.ncuAmb ? 'AMBULANCE' : s.ncuKind)];
  return role === undefined ? 0 : 224 | role;
}

const HEAD = BONE.HEAD;
const TORSO = BONE.TORSO;
const PELVIS = BONE.PELVIS;
const BLACK = 0x202831;
const WHITE = 0xe5e9df;
const RED = 0xbc3532;
const YELLOW = 0xebbf49;
const GREY = 0xafc4c9;

/** The role mask of the named jobs. */
const crewMask = (...roles) => roles.reduce((acc, q) => acc | 1 << CREW_INDEX[q], 0);

/** Jacket and trousers of the crewmen far off, by job: the far figure is one body in white, tinted by this (soldier-renderer.js). */
export function crewTints(team) {
  const cloth = team ? 0x394859 : 0x304e70, own = { DOCTOR: WHITE, NURSE: 0x42858a, ORDERLY: 0x42858a, CLERK: 0xb0c7d2, CAPTAIN: 0xb0c7d2, PILOT: 0x636f54, AVIATOR: 0x636f54, FIRE: 0x9e6432 };
  return CREW_ROLES.map((role) => own[role] ?? cloth);
}

/**
 * A crewman from FAR_DIST on: a few open boxes, as the infantry's far body. Arms and legs are shared by all jobs (`tinted`),
 * the chest and what is on the head are what tells the jobs apart.
 */
export function crewFar({ add, part, tube, skin, team }) {
  const ALL = (1 << CREW_ROLES.length) - 1, cloth = team ? 0x394859 : 0x304e70, dark = team ? 0x222934 : 0x1e304b;
  const pale = crewMask('DOCTOR', 'CLERK', 'CAPTAIN');
  add(PELVIS, part(tube(0.34, 0.24, 0.22), 0xffffff, 0, 0, 0), ALL & ~pale, true);
  add(PELVIS, part(tube(0.34, 0.24, 0.22), 0x446876, 0, 0, 0), crewMask('DOCTOR'));
  add(PELVIS, part(tube(0.34, 0.24, 0.22), cloth, 0, 0, 0), crewMask('CLERK', 'CAPTAIN'));
  for (const s of [-1, 1]) {
    const upper = s > 0 ? BONE.UARM_L : BONE.UARM_R, thigh = s > 0 ? BONE.THIGH_L : BONE.THIGH_R;
    add(upper, part(tube(0.125, 0.32, 0.13), 0xffffff, 0, -0.13, 0), ALL, true);
    add(upper + 1, part(tube(0.105, 0.33, 0.105), 0xffffff, 0, -0.15, 0), ALL, true);
    for (const [mask, color, tinted] of [[ALL & ~pale, 0xffffff, true], [crewMask('DOCTOR'), 0x446876, false], [crewMask('CLERK', 'CAPTAIN'), cloth, false]]) {
      add(thigh, part(tube(0.155, 0.42, 0.17), color, 0, -0.2, 0), mask, tinted);
      add(thigh + 1, part(tube(0.125, 0.41, 0.15), color, 0, -0.2, 0), mask, tinted);
    }
  }
  const chest = [[crewMask('ORDERLY', 'MED_NAV', 'AMBULANCE', 'DOCTOR'), WHITE], [crewMask('FDO'), YELLOW], [crewMask('DECKOP'), 0x45805f], [crewMask('MECH_AIR'), 0xb45638],
    [crewMask('GUNNER'), 0x475660], [crewMask('SPOTTER'), 0x997548], [crewMask('PILOT', 'AVIATOR'), 0x41473b], [crewMask('MECH_NAV'), 0x436991], [crewMask('MECH_GND'), 0x596248]];
  const own = chest.reduce((m, c) => m | c[0], 0);
  add(TORSO, part(tube(0.38, 0.5, 0.24, true), 0xffffff, 0, 0.23, 0), ALL & ~own, true);
  for (const [mask, color] of chest) add(TORSO, part(tube(0.38, 0.5, 0.24, true), color, 0, 0.23, 0), mask);
  add(HEAD, part(tube(0.2, 0.22, 0.23), skin, 0, 0.1, 0), ALL);
  const caps = [[crewMask('DOCTOR', 'NURSE'), 0x63adb1], [crewMask('CAPTAIN', 'AMBULANCE', 'MED_NAV'), WHITE], [crewMask('PILOT', 'AVIATOR'), 0x656d61], [crewMask('FIRE'), RED],
    [crewMask('DECKOP'), 0x478d68], [crewMask('FDO'), YELLOW], [crewMask('MECH_AIR'), 0xc16143], [crewMask('MECH_GND'), 0x626d4e]];
  const worn = caps.reduce((m, c) => m | c[0], 0);
  for (const [mask, color] of [...caps, [ALL & ~worn, dark]]) add(HEAD, part(tube(0.27, 0.12, 0.3, true), color, 0, 0.25, 0), mask);
}

/**
 * Doctors, nurses, clerks, pilots, ambulance crews, deck crews and sailors: one body, one set of clothes per job (role
 * masks).
 */
export function crewUniform({ add, part, bx, cyl, skin, teamHex, team, lod, common = false }) {
  const ALL = (1 << CREW_ROLES.length) - 1, cloth = team ? 0x394859 : 0x304e70, dark = team ? 0x222934 : 0x1e304b, doctors = crewMask('DOCTOR', 'NURSE'),
    medics = doctors | crewMask('ORDERLY', 'MED_NAV', 'AMBULANCE'), airmen = crewMask('PILOT', 'AVIATOR'), deckhands = crewMask('FDO', 'DECKOP', 'MECH_AIR'),
    firemen = crewMask('FIRE'), captain = crewMask('CAPTAIN'), mechanics = crewMask('MECH_NAV', 'MECH_GND', 'MECH_AIR'),
    capped = ALL & ~(doctors | airmen | deckhands | firemen | captain), hi = lod === 0;
  const limb = (bone, mask, color3, rings, y0 = 0, z0 = 0) => {
    if (mask) {
      add(bone,
        part(loft(lod === 2 && rings.length > 2 ? [rings[0], rings.at(-1)] : rings, hi ? bone === HEAD ? 12 : 8 : lod === 1 ? 6 : 4), color3, y0, 0, z0),
        mask);
    }
  };
  const block = (bone, mask, color3, w, h, d, x, y, z, rz = 0) => add(bone, part(bx(w, h, d), color3, x, y, z, 0, 0, rz), mask);
  const suits = [[crewMask('DOCTOR'), WHITE, 0x446876], [crewMask('NURSE', 'ORDERLY'), 0x42858a, 0x35676c], [crewMask('CLERK') | captain, 0xb0c7d2, cloth],
    [airmen, 0x636f54, 0x586149], [firemen, 0x9e6432, 0x80512e], [ALL & ~(doctors | crewMask('ORDERLY', 'CLERK') | airmen | captain | firemen), cloth, cloth]];
  if (common) bodyShapes(limb, ALL, cloth);
  else for (const [mask, jacket, trousers] of suits) bodyShapes(limb, mask, jacket, trousers);
  limb(PELVIS, ALL, BLACK, [[0.029, 0.218, 0.157], [0.094, 0.211, 0.156]]);
  limb(TORSO, ALL, dark, [[0.448, 0.137, 0.119], [0.527, 0.119, 0.112]]);
  limb(HEAD, ALL, skin, [[-0.018, 0.087, 0.096], [0.051, 0.128, 0.146], [0.139, 0.151, 0.162], [0.207, 0.132, 0.139], [0.239, 0.091, 0.087]]);
  limb(HEAD, ALL, 0x44382e, [[0.046, 0.091, 0.061], [0.1, 0.143, 0.114], [0.158, 0.158, 0.124], [0.202, 0.144, 0.108], [0.24, 0.09, 0.08]], 0, -0.045);
  for (const s of [-1, 1]) {
    const forearm = s > 0 ? BONE.FARM_L : BONE.FARM_R, shin = s > 0 ? BONE.SHIN_L : BONE.SHIN_R;
    limb(forearm, common || !hi ? ALL : ALL & ~doctors, skin, [[-0.354, 0.041, 0.047], [-0.304, 0.061, 0.07], [-0.229, 0.053, 0.054]]);
    limb(shin, ALL, BLACK, [[-0.415, 0.082, 0.147], [-0.362, 0.086, 0.146], [-0.31, 0.075, 0.093], [-0.239, 0.078, 0.079]], 0, 0.03);
    if (hi) {
      limb(forearm, ALL, dark, [[-0.25, 0.063, 0.066], [-0.224, 0.076, 0.073]]);
      limb(shin, ALL, 0x161a20, [[-0.417, 0.083, 0.148], [-0.395, 0.088, 0.152]], 0, 0.03);
    }
  }
  const peaks = common ? ALL : capped | captain;
  limb(HEAD, common ? ALL : capped & ~crewMask('MECH_GND'), dark, [[0.174, 0.167, 0.178], [0.252, 0.165, 0.171], [0.299, 0.115, 0.123], [0.31, 0.066, 0.071]]);
  limb(HEAD, peaks, dark, [[0.165, 0.121, 0.098], [0.185, 0.139, 0.11]], 0, 0.143);
  if (common) return;
  limb(HEAD, captain, WHITE, [[0.182, 0.174, 0.18], [0.266, 0.203, 0.211], [0.294, 0.168, 0.174]]);
  limb(HEAD, captain, BLACK, [[0.179, 0.174, 0.185], [0.227, 0.187, 0.199]]);
  block(HEAD, captain, YELLOW, 0.046, 0.034, 0.019, 0, 0.21, 0.195);
  limb(HEAD, doctors, 0x63adb1, [[0.16, 0.162, 0.172], [0.227, 0.18, 0.186], [0.292, 0.142, 0.149], [0.31, 0.082, 0.093]]);
  limb(HEAD, doctors, WHITE, [[0.015, 0.096, 0.043], [0.072, 0.136, 0.059], [0.117, 0.127, 0.051]], 0, 0.117);
  const vests = [[crewMask('ORDERLY', 'MED_NAV', 'AMBULANCE'), WHITE], [crewMask('FDO'), YELLOW], [crewMask('DECKOP'), 0x45805f],
    [crewMask('MECH_AIR'), 0xb45638], [crewMask('GUNNER'), 0x475660], [crewMask('SPOTTER'), 0x997548], [airmen, 0x41473b]];
  for (const [mask, vest] of vests) {
    limb(TORSO, mask, vest, [[0.066, 0.21, 0.157], [0.136, 0.222, 0.174], [0.387, 0.239, 0.179], [0.46, 0.209, 0.153], [0.483, 0.156, 0.134]]);
    if (hi) for (const s of [-1, 1]) block(TORSO, mask, dark, 0.047, 0.237, 0.036, 0.119 * s, 0.294, 0.143, s * 0.14);
  }
  for (const [mask, helmet] of [[airmen, 0x656d61], [firemen, RED], [crewMask('DECKOP'), 0x478d68], [crewMask('FDO'), YELLOW], [crewMask('MECH_AIR'), 0xc16143]]) {
    limb(HEAD, mask, helmet, [[0.158, 0.186, 0.196], [0.234, 0.187, 0.203], [0.315, 0.144, 0.154], [0.353, 0.076, 0.087]]);
  }
  limb(HEAD, firemen, RED, [[0.15, 0.22, 0.238], [0.174, 0.218, 0.23], [0.195, 0.184, 0.197]]);
  goggles((geo, c) => add(HEAD, part(geo, c, 0, 0.125, 0.203), airmen | firemen), hi, BLACK, 0x344a58, GREY, 0.169, 0.11);
  for (const s of [-1, 1]) {
    const upper = s > 0 ? BONE.UARM_L : BONE.UARM_R;
    add(HEAD, part(cyl(0.057, 0.061, 0.046, 8), BLACK, 0.161 * s, 0.118, 0, 0, 0, Math.PI / 2), deckhands | airmen | crewMask('GUNNER'));
    limb(upper, ALL, teamHex, [[-0.164, 0.084, 0.087], [-0.14, 0.088, 0.092]]);
    limb(upper, firemen, YELLOW, [[-0.11, 0.096, 0.099], [-0.069, 0.1, 0.103]]);
    if (hi) {
      block(TORSO, captain, dark, 0.084, 0.028, 0.093, s * 0.15, 0.472, 0, -s * 0.36);
      block(TORSO, captain, YELLOW, 0.032, 0.032, 0.092, s * 0.16, 0.47, 0, -s * 0.36);
      block(PELVIS, mechanics, 0x624834, 0.056, 0.139, 0.116, s * 0.193, 0.015, 0);
      block(PELVIS, mechanics, GREY, 0.021, 0.091, 0.028, s * 0.196, 0.11, 0.021);
    }
  }
  for (const s of [-1, 1]) {
    const crossed = medics & ~doctors;
    block(TORSO, crossed, RED, 0.136, 0.037, 0.024, 0, 0.306, s * 0.177);
    block(TORSO, crossed, RED, 0.037, 0.136, 0.026, 0, 0.306, s * 0.178);
  }
  for (const y of [0.162, 0.221]) limb(TORSO, firemen, YELLOW, [[y, 0.223, 0.158], [y + 0.029, 0.226, 0.161]]);
  const shipMech = crewMask('MECH_NAV'), groundMech = crewMask('MECH_GND');
  limb(TORSO, shipMech, 0x436991, [[0.092, 0.216, 0.155], [0.372, 0.235, 0.17], [0.42, 0.203, 0.153]]);
  limb(TORSO, groundMech, 0x596248, [[0.087, 0.212, 0.158], [0.344, 0.237, 0.169], [0.43, 0.198, 0.151]]);
  limb(HEAD, groundMech, 0x626d4e, [[0.18, 0.169, 0.18], [0.255, 0.169, 0.173], [0.302, 0.118, 0.126], [0.318, 0.062, 0.071]]);
  limb(HEAD, crewMask('AMBULANCE', 'MED_NAV'), WHITE, [[0.202, 0.17, 0.179], [0.242, 0.169, 0.175]]);
  limb(HEAD, firemen, BLACK, [[0.001, 0.111, 0.126], [0.072, 0.143, 0.175], [0.105, 0.139, 0.161]]);
  if (hi) {
    for (const s of [-1, 1]) {
      const upper = s > 0 ? BONE.UARM_L : BONE.UARM_R, forearm = upper + 1;
      limb(forearm, captain, YELLOW, [[-0.218, 0.078, 0.076], [-0.195, 0.078, 0.077]]);
      limb(forearm, doctors, 0x70afc2, [[-0.355, 0.043, 0.048], [-0.301, 0.064, 0.072], [-0.25, 0.059, 0.061]]);
      block(TORSO, shipMech | groundMech, dark, 0.118, 0.112, 0.048, s * 0.097, 0.221, 0.134);
      block(TORSO, shipMech | groundMech, 0x8a9695, 0.109, 0.027, 0.041, s * 0.097, 0.265, 0.15);
      block(TORSO, deckhands | airmen | crewMask('GUNNER'), GREY, 0.056, 0.039, 0.019, s * 0.119, 0.278, 0.167);
      block(TORSO, deckhands | airmen | crewMask('GUNNER'), BLACK, 0.072, 0.093, 0.042, s * 0.115, 0.179, 0.144);
      block(TORSO, firemen, BLACK, 0.051, 0.325, 0.046, s * 0.122, 0.284, 0.123, s * 0.08);
      block(TORSO, firemen, 0x3d403d, 0.061, 0.39, 0.142, s * 0.087, 0.273, -0.164);
      add(TORSO, part(cyl(0.059, 0.059, 0.343, 8), YELLOW, s * 0.073, 0.295, -0.229), firemen);
      block(TORSO, captain | crewMask('CLERK'), 0x7e9bac, 0.105, 0.088, 0.026, s * 0.095, 0.292, 0.127);
      block(TORSO, captain | crewMask('CLERK'), WHITE, 0.105, 0.019, 0.021, s * 0.095, 0.333, 0.144);
      block(TORSO, crewMask('DOCTOR'), 0x77969f, 0.032, 0.146, 0.022, 0.035 * s, 0.433, 0.134, s * 0.38);
      block(TORSO, crewMask('NURSE'), WHITE, 0.024, 0.122, 0.019, 0.032 * s, 0.433, 0.135, s * 0.48);
      block(TORSO, crewMask('ORDERLY', 'AMBULANCE', 'MED_NAV'), GREY, 0.045, 0.036, 0.024, s * 0.116, 0.267, 0.157);
      block(upper, mechanics, dark, 0.022, 0.061, 0.076, s * 0.093, -0.063, 0);
      block(upper, mechanics, GREY, 0.015, 0.018, 0.049, s * 0.105, -0.064, 0);
    }
    block(TORSO, captain, dark, 0.039, 0.189, 0.021, 0, 0.379, 0.148);
    block(TORSO, captain, YELLOW, 0.066, 0.018, 0.024, 0.097, 0.36, 0.138);
    block(TORSO, crewMask('CLERK'), dark, 0.027, 0.145, 0.023, 0, 0.408, 0.148);
    block(TORSO, crewMask('CLERK'), WHITE, 0.071, 0.083, 0.021, 0, 0.314, 0.159);
    block(TORSO, firemen, BLACK, 0.255, 0.062, 0.034, 0, 0.295, -0.279);
    block(TORSO, crewMask('SPOTTER'), BLACK, 0.128, 0.058, 0.047, 0, 0.32, 0.178);
    block(TORSO, crewMask('MECH_AIR'), YELLOW, 0.111, 0.022, 0.015, 0, 0.287, 0.179);
    block(TORSO, crewMask('MED_NAV'), dark, 0.19, 0.041, 0.021, 0, 0.148, 0.164);
    block(TORSO, crewMask('ORDERLY'), 0x377678, 0.133, 0.036, 0.022, 0, 0.155, 0.164);
    block(PELVIS, ALL, GREY, 0.084, 0.045, 0.02, 0, 0.063, 0.156);
    block(TORSO, doctors, dark, 0.085, 0.095, 0.023, 0.085, 0.331, 0.135);
    block(TORSO, doctors, WHITE, 0.066, 0.057, 0.015, 0.085, 0.321, 0.151);
    block(TORSO, crewMask('DOCTOR'), RED, 0.042, 0.011, 0.009, 0.085, 0.321, 0.161);
    block(TORSO, crewMask('DOCTOR'), RED, 0.011, 0.042, 0.01, 0.085, 0.321, 0.162);
    block(TORSO, crewMask('AMBULANCE'), YELLOW, 0.298, 0.032, 0.042, 0, 0.154, 0.159);
    for (const x of [-0.037, 0.037]) add(TORSO, part(cyl(0.034, 0.034, 0.084, 8), BLACK, x, 0.319, 0.192, Math.PI / 2), crewMask('SPOTTER'));
    block(HEAD, airmen | deckhands, BLACK, 0.021, 0.02, 0.143, 0.153, 0.082, 0.091);
    block(HEAD, airmen | deckhands, BLACK, 0.099, 0.021, 0.024, 0.111, 0.082, 0.158);
    block(HEAD, airmen | deckhands, BLACK, 0.044, 0.031, 0.039, 0.061, 0.082, 0.158);
    block(TORSO, crewMask('PILOT'), WHITE, 0.103, 0.064, 0.02, 0, 0.347, 0.179);
    block(TORSO, crewMask('PILOT'), RED, 0.062, 0.018, 0.011, 0, 0.347, 0.193);
    block(TORSO, crewMask('PILOT'), RED, 0.018, 0.051, 0.012, 0, 0.347, 0.194);
  }
}
