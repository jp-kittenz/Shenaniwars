import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { Pool } from '../core/pool.js';
import { FACTIONS, weaponVariant } from '../entities/factions.js';
import { WEAPON_MODELS } from '../entities/models/weapon-models.js';
import { CATS } from '../weapons/arsenal-data.js';
import { BONE, BONE_COUNT, RIG, poseSoldier, limbMatrix, weaponBones } from '../entities/soldier-rig.js';
import { TIER_CAP } from '../physics/biped-tier.ts';
import { gaitReset } from '../entities/gait.ts';
import { buildSoldierParts, mergeSkinned, crewParts, partShown } from '../entities/models/soldier-model.js';
import { SKIN_COUNT } from '../ai/roles.ts';
import { factionById } from '../core/manifests.ts';
import { crewSkin, crewTints } from '../entities/models/crew-uniforms.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { reduce, build, compact } from '../world/mesh-lod.js';
import { DRONE_ITEMS } from '../entities/models/drone-models.js';

const RAGDOLLS = 28;
const RAGDOLL_LIFE = 10;
/**
 * Settled bodies kept per team (a frozen pose each: no simulation). Corpses are permanent (the Organic Anatomy
 * System): a blast throws them, units drag them aside (downed.js); only past this many per team is the oldest reused.
 */
const KEPT = 384;
const KEPT_DIST2 = 140 * 140;
const LOD_DIST = 32;
/**
 * The bodies by distance (further through a scope): detailed inside LOD_DIST, then the plainer build with what is under
 * half a pixel of a 1080-line screen there taken out, simpler again from MID_DIST, and from FAR_DIST a figure of a few
 * boxes in the colours of the nearer body.
 * A tenth of a distance lies between changing to a simpler body and changing back.
 */
const MID_DIST = 70, FAR_DIST = 180;
const LODS = [
  { build: 0, spec: null },
  { build: 1, spec: { error: 0.012, small: 0.04 } },
  { build: 1, spec: { error: 0.03, small: 0.1, thin: 0.03 } },
  { build: 2, spec: { error: 0.05, small: 0.25, thin: 0.06 } },
];
const FAR = LODS.length - 1;
/**
 * The distances above are for a picture 1080 lines high. A phone draws half as many, and the same half pixel then lies half as
 * far off: they shrink with the height of the picture, down to this share. A figure under MIN_PX of them tall is not drawn.
 */
const NEAR_SHARE = 0.55, MIN_PX = 0.6, MAN = 1.8;
/** At most this many soldiers use the detailed body at once (nearest first). */
const HI_MAX = 20;
const JOINTS = 15;
const MAT_FLOATS = BONE_COUNT * 16;
/** Forward slump of a crewman dead in his seat (radians). */
const SLUMP = 0.55, ARM_DROP = 1.0;
const ARM_L = [BONE.UARM_L, BONE.FARM_L], ARM_R = [BONE.UARM_R, BONE.FARM_R, BONE.RIFLE_A, BONE.MAG_A];
const UPPER = [BONE.TORSO, BONE.HEAD, BONE.UARM_L, BONE.FARM_L, BONE.UARM_R, BONE.FARM_R, BONE.RIFLE_A, BONE.MAG_A, BONE.RIFLE_B, BONE.MAG_B, BONE.LAUNCHER, BONE.ROCKET, BONE.PACK];
const _ax = new THREE.Vector3(), _fw = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _rot = new THREE.Matrix4(), _piv = new THREE.Matrix4(), _inv = new THREE.Matrix4();

/**
 * Organic Anatomy dismemberment: the bones of the lost parts (anatomy.ts lostMask, by region) are hidden (zero
 * matrices) after posing. Regions: HEAD 0, CHEST 2 (with the head and arms), UARM_L 5, FARM_L 6, UARM_R 7, FARM_R 8,
 * THIGH_L 9, SHIN_L 10, THIGH_R 11, SHIN_R 12, HAND 13/14 and FOOT 15/16 (the hand / foot ends of the forearm / shin
 * mesh). Every region lost (red mist): nothing left to draw.
 */
export function amputate(lost, d, off) {
  if (!lost) return;
  if ((lost & 0x1ffff) === 0x1ffff) { for (let b = 0; b <= 10; b++) d.fill(0, off + b * 16, off + b * 16 + 16); return; }
  const z = (b) => d.fill(0, off + b * 16, off + b * 16 + 16);
  if (lost & ((1 << 0) | (1 << 2))) z(BONE.HEAD);
  if (lost & (1 << 2)) { z(BONE.TORSO); z(BONE.UARM_L); z(BONE.FARM_L); z(BONE.UARM_R); z(BONE.FARM_R); }
  if (lost & (1 << 5)) { z(BONE.UARM_L); z(BONE.FARM_L); } else if (lost & ((1 << 6) | (1 << 13))) z(BONE.FARM_L);
  if (lost & (1 << 7)) { z(BONE.UARM_R); z(BONE.FARM_R); } else if (lost & ((1 << 8) | (1 << 14))) z(BONE.FARM_R);
  if (lost & (1 << 9)) { z(BONE.THIGH_L); z(BONE.SHIN_L); } else if (lost & ((1 << 10) | (1 << 15))) z(BONE.SHIN_L);
  if (lost & (1 << 11)) { z(BONE.THIGH_R); z(BONE.SHIN_R); } else if (lost & ((1 << 12) | (1 << 16))) z(BONE.SHIN_R);
}

// Ragdoll distance constraints between joints (see poseSoldier joint layout).
const LINKS = [
  [0, 1], [1, 3], [1, 6], [3, 6], [0, 3], [0, 6], [0, 9], [0, 12], [9, 12], [3, 9], [6, 12], [1, 9], [1, 12],
  [1, 2], [2, 3], [2, 6], [3, 4], [4, 5], [6, 7], [7, 8], [9, 10], [10, 11], [12, 13], [13, 14],
];
const JOINT_R = [0.12, 0.12, 0.17, 0.08, 0.07, 0.07, 0.08, 0.07, 0.07, 0.09, 0.08, 0.08, 0.09, 0.08, 0.08];

const _wSlot = { primary: 0, secondary: 5, heavy: 10 };
/**
 * Per-instance weapon variants (aWeap): the soldier's loadout as 5-bit variant indices per slot, cached on the
 * soldier until his loadout array changes.
 */
function weapCode(s, faction) {
  if (s._wLoad === s.weapons) return s._wCode;
  let code = 31 | (31 << 5) | (31 << 10);
  for (const w of s.weapons) {
    const m = WEAPON_MODELS[w.id], ls = m && m.cat && CATS[m.cat] ? CATS[m.cat].slot : null;
    if (!ls) continue;
    const sh = _wSlot[ls], v = weaponVariant(faction, ls, w.id);
    code = (code & ~(31 << sh)) | (v << sh);
  }
  s._wLoad = s.weapons; s._wCode = code;
  return code;
}

/**
 * Splits a merged soldier mesh into runs of triangles that are shown together (role mask, weapon mask), so the index
 * can leave out what nobody on screen wears.
 */
function roleRuns(geo) {
  const array = geo.index.array, runs = [], { aRoles, aBone, aWVar } = geo.attributes;
  for (let start = 0; start < array.length; start += 3) {
    const v = array[start], mask = aRoles.array[v], weapon = aWVar.array[v], slot = weapon <= 0 ? -1 : aBone.array[v] >= 15 ? 2 : +(aBone.array[v] >= 13),
      last = runs[runs.length - 1];
    if (last && mask === last.mask && last.weapon === weapon && last.slot === slot) last.end += 3;
    else runs.push({ start, end: start + 3, mask, weapon, slot });
  }
  geo.setIndex(new THREE.BufferAttribute(array.slice(), 1).setUsage(THREE.DynamicDrawUsage));
  return { src: array, runs, roles: 0, primary: 0, secondary: 0, launcher: 0 };
}

/**
 * The parts of a body made simpler (mesh-lod.js): on each bone those worn together, by the same roles and with the same
 * weapon, as one.
 */
function simpler(bones, spec) {
  if (!spec) return bones;
  return bones.map((list) => {
    /** @type {Map<string, THREE.BufferGeometry[]>} */
    const worn = new Map();
    for (const g of list) {
      const k = `${g.userData.roles}|${g.userData.wvar}`, W = worn.get(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'color') g.deleteAttribute(name);
      if (W) W.push(g); else worn.set(k, [g]);
    }
    const out = [];
    for (const W of worn.values()) {
      const whole = W.length > 1 ? mergeGeometries(W, false) : W[0], g = compact(build(whole, reduce(whole, [spec])).geo, false);
      if (!g.index || !g.index.count) continue;
      g.userData = W[0].userData;
      out.push(g);
    }
    return out;
  });
}

/** Gives each part of a plain figure the mean colour of what a rifleman's nearer body shows inside it; `own` colours (team, skin) stay as they are. */
function colourLike(plain, body, own) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), box = new THREE.Box3();
  plain.forEach((list, bone) => { if (bone < BONE.RIFLE_A) for (const g of list) {
    if (own.includes(g.userData.col)) continue;
    const P = g.attributes.position, sum = [0, 0, 0];
    let area = 0;
    box.setFromBufferAttribute(P).expandByScalar(0.02);
    for (const h of body[bone]) {
      if (h.userData.wvar || own.includes(h.userData.col) || h.userData.roles !== undefined && !partShown(h.userData.roles, 0)) continue;
      const H = h.attributes.position, C = h.attributes.color, ix = h.index;
      for (let i = 0; i < ix.count; i += 3) {
        const v = ix.getX(i);
        a.fromBufferAttribute(H, v); b.fromBufferAttribute(H, ix.getX(i + 1)); c.fromBufferAttribute(H, ix.getX(i + 2));
        if (!box.containsPoint(a) || !box.containsPoint(b) || !box.containsPoint(c)) continue;
        const s = b.sub(a).cross(c.sub(a)).length();
        area += s; sum[0] += C.getX(v) * s; sum[1] += C.getY(v) * s; sum[2] += C.getZ(v) * s;
      }
    }
    if (area > 0) for (let i = 0; i < P.count; i++) g.attributes.color.setXYZ(i, sum[0] / area, sum[1] / area, sum[2] / area);
  } });
  return plain;
}

/** Rebuilds a batch's index from the runs some soldier in it shows. */
function compactIndex(batch) {
  const kit = batch.kit;
  let roles = 0, primary = 0, secondary = 0, launcher = 0;
  for (let i = 0; i < batch.count; i++) {
    const w = batch.weaps.array[i];
    roles |= 1 << (batch.skins.array[i] & 31);
    primary |= 1 << (w & 31);
    secondary |= 1 << (w >> 5 & 31);
    launcher |= 1 << (w >> 10 & 31);
  }
  if (kit.roles === roles && kit.primary === primary && kit.secondary === secondary && kit.launcher === launcher) return;
  kit.roles = roles;
  kit.primary = primary;
  kit.secondary = secondary;
  kit.launcher = launcher;
  const index = batch.geo.index;
  let n = 0;
  for (const run of kit.runs) {
    if (!(roles & run.mask)) continue;
    if (run.weapon > 0 && !(run.weapon & (run.slot === 0 ? primary : run.slot === 1 ? secondary : launcher))) continue;
    index.array.set(kit.src.subarray(run.start, run.end), n);
    n += run.end - run.start;
  }
  batch.geo.setDrawRange(0, n);
  index.clearUpdateRanges();
  if (n) {
    index.addUpdateRange(0, n);
    index.needsUpdate = true;
  }
}

/** How far ahead of the camera a place is: its direction, and how far along that it is itself. */
const _view = new THREE.Vector4();
/** Notes how near and how far ahead the men of a batch are, for the shadow maps they can reach. */
function near(b, d, aloft) {
  if (b.count === 0) { b.from = b.to = d; b.aloft = aloft; return; }
  if (d < b.from) b.from = d;
  if (d > b.to) b.to = d;
  if (aloft) b.aloft = true;
}

/**
 * Queues one soldier for drawing: in the crew batch or the infantry batch of his LOD, and his drone rack when he
 * carries one.
 */
function pushSkin(team, lod, skin, weapons, slot, x, y, z, aloft = false) {
  const b = (skin & 224) === 224 ? team.work[lod] : team.lods[lod], d = _view.x * x + _view.y * y + _view.z * z - _view.w;
  near(b, d, aloft);
  b.skins.array[b.count] = skin;
  b.weaps.array[b.count] = weapons;
  b.slots.array[b.count++] = slot;
  if (lod < FAR && skin >> 17 & 3) {
    const rack = team.racks[lod];
    near(rack, d, aloft);
    rack.skins.array[rack.count] = skin;
    rack.slots.array[rack.count++] = slot;
  }
}

const LOD_AT = [1, (MID_DIST / LOD_DIST) ** 2, (FAR_DIST / LOD_DIST) ** 2];
/** The body for a squared distance; `was`: the one he had. */
function lodOf(d2, lod2, was = 0) {
  let k = 0;
  while (k < FAR && d2 > lod2 * LOD_AT[k] * (k < was ? 0.81 : 1)) k++;
  return k;
}

/** Everything the shader needs to dress a soldier, in one number: role bits, gear, optics, carried drones. */
function skinOf(s) {
  const uniform = crewSkin(s);
  if (uniform) return uniform;
  const kit = (s.skin || 0) | s.gear | s.opticBits;
  // aboard a vehicle: nothing on the back, and no headgear a low roof would cut
  if (s.vehicle && !(s.transT > 0) && !s.vehicle.def.static && !s.vehicle.def.seats[s.seat]?.exterior) {
    return kit & ~((s.vehicle.visual?.ins?.fit?.[s.seat] ? 32992 : 0) | 16384) | 1 << 19;
  }
  const util = s.kit?.util;
  if (!util?.droneCarrier) return s.launcher ? kit | 1 << 19 : kit;
  let n = 0, drones = 0;
  for (let i = 0; i < DRONE_ITEMS.length && n < 2; i++) for (let j = util[DRONE_ITEMS[i]] | 0; j > 0 && n < 2; j--) drones |= i << 20 + 2 * n++;
  return kit | 1 + n << 17 | drones;
}

/** True for a crewman nobody can see: a closed vehicle with its doors and hatches shut. */
function sealedIn(v, seat) {
  if (!v.visual?.hatches?.length || seat < 0 || v.seatView || v.def.openSeats || v.def.seats[seat]?.exterior || v.visual.cabinSeats?.has(seat) ||
    v.hatchOpen[seat] > 0.01) return false;
  for (const open of v.doorOpen) if (open > 0.01) return false;
  return true;
}

const SKIN_VERT_HEAD = /* glsl */ `
attribute float aSlot;
attribute float aBone;
attribute float aRoles;
attribute float aSkin;
attribute float aWVar;
attribute float aWeap;
uniform highp sampler2D uBones;
uniform vec3 uTint[${SKIN_COUNT}];
uniform vec3 uPalette;
mat4 soldierBone() {
  int x = int(aBone + 0.5) * 4;
  int y = int(aSlot + 0.5);
  return mat4(texelFetch(uBones, ivec2(x, y), 0), texelFetch(uBones, ivec2(x + 1, y), 0),
              texelFetch(uBones, ivec2(x + 2, y), 0), texelFetch(uBones, ivec2(x + 3, y), 0));
}
// Role skins (Milestones 3-4): each vertex carries the set of skins it belongs to (bits 0..SKIN_COUNT-1) and whether
// it is uniform cloth (bit SKIN_COUNT, tinted per skin); each instance carries its skin. Kit of other roles collapses to a point.
// (+0.25, not +0.5: from 2^23 up a float steps by 1, so +0.5 would round odd masks up.)
// Gear (Milestone M1-5): vertex bits 18..20 gear class (1-4 goggle tier, 5 standard headgear, 6 standard vest,
// 7 goggle mount), bits 21..23 PMC kit piece; instance bits 5..7 goggle tier, 8..13 PMC kit.
// Weapons: every gun of the faction is in the mesh; a weapon vertex carries the variants (within its loadout slot)
// it is drawn for (aWVar, 0 = not a weapon), the instance its variant per slot (aWeap: 5 bits each, 31 = none).
bool soldierHidden() {
  int m = int(aRoles + 0.25); int a = int(aSkin); int k = a & 31;
  if (((m >> k) & 1) == 0) return true;
  // Drone rack (aWVar < 0): 1 the frame, 2-3 its berths, 4 the kit on the back it replaces, 5.. the drones by berth and
  // type; the instance's bits 17-18 say how many drones he carries (+1), 20-23 their types, bit 19 "nothing on the back".
  if (aWVar < 0.0) {
    int rack = (a >> 17) & 3;
    if ((a & 524288) != 0) return true;
    int tag = int(-aWVar);
    if (tag >= 5) {
      int slot = (tag - 5) >> 2;
      int type = (a >> (20 + 2 * slot)) & 3;
      if (rack < 2 + slot || type != ((tag - 5) & 3)) return true;
    } else if (tag == 4 ? rack != 0 : rack < tag) return true;
  }
  int wv = int(aWVar + 0.25);
  if (wv > 0) {
    int b = int(aBone + 0.5); int w = int(aWeap + 0.5);
    int v = b >= 15 ? (w >> 10) & 31 : b >= 13 ? (w >> 5) & 31 : w & 31;
    if (v == 31 || ((wv >> v) & 1) == 0) return true;
  }
  int gc = (m >> 18) & 7; int pk = (m >> 21) & 7; int gt = (a >> 5) & 7; int kit = (a >> 8) & 127;
  if (gc >= 1 && gc <= 4 && gc != gt) return true;
  if (gc == 7 && gt == 0) return true;
  if (gc == 5 && (kit & 14) != 0) return true;
  if (gc == 6 && (kit & 33) != 0) return true;
  return pk > 0 && ((kit >> (pk - 1)) & 1) == 0;
}
vec3 soldierTint() { int m = int(aRoles + 0.25); int k = int(aSkin) & 31; return ((m >> ${SKIN_COUNT}) & 1) == 1 ? uTint[k] * uPalette : vec3(1.0); }
// M2-1: goggles flipped down (instance bit 15). The tubes swing ~124 degrees about the helmet mount from their stowed
// up-and-back angle to level in front of the eyes (tube centre (0, 0.35, 0.17) in head space, see soldier-model).
const vec3 NVG_C = vec3(0.0, 0.35, 0.17);
const vec3 NVG_D = vec3(0.0, -0.17, 0.05);
const float NVG_CA = -0.5653, NVG_SA = 0.8249; // cos / sin of 2.17 rad
bool nvgDown() { int m = int(aRoles + 0.25); int gc = (m >> 18) & 7; return gc >= 1 && gc <= 4 && ((int(aSkin) >> 15) & 1) == 1; }
vec3 nvgRot(vec3 q) { return vec3(q.x, NVG_CA * q.y - NVG_SA * q.z, NVG_SA * q.y + NVG_CA * q.z); }
vec3 gearPos(vec3 p) { return nvgDown() ? nvgRot(p - NVG_C) + NVG_C + NVG_D : p; }
vec3 gearNormal(vec3 n) { return nvgDown() ? nvgRot(n) : n; }`;
/** Uniform-cloth tint per skin: operators slate coveralls, mechanics grease-dark, scouts earth, SF charcoal / midnight. */
export const SKIN_TINT = [
  [1, 1, 1], [0.62, 0.66, 0.68], [1.04, 1.04, 1.02], [0.92, 0.9, 0.84], [0.86, 0.86, 0.82], [0.55, 0.54, 0.5], [0.95, 0.88, 0.72],
  [0.6, 0.6, 0.62], [0.72, 0.72, 0.72], [0.92, 0.9, 0.82], [0.3, 0.32, 0.36], [1, 1, 1],
  // Milestone 4: sniper (ghillie earth), SF team B, mortar bearer, aircrew (olive-grey flight suit), ambulance crew.
  [0.82, 0.86, 0.62], [0.26, 0.28, 0.4], [1, 1, 1], [0.62, 0.66, 0.56], [0.9, 0.92, 0.86],
].map((c) => new THREE.Vector3(c[0], c[1], c[2]));

/**
 * M2-1 faction uniform palette (FactionManifest.uniformPaletteBits, bits 0..3): a cloth grade over the faction's own
 * uniform colours — 0 woodland neutral, 1 eastern flora (cooler, greyer), 2 Maiandros slate-violet, 3 desert tan.
 */
export const PALETTE = [[1, 1, 1], [0.95, 0.98, 0.94], [0.88, 0.86, 1.0], [1.08, 1.0, 0.82]].map((c) => new THREE.Vector3(c[0], c[1], c[2]));

/** Injects GPU bone skinning into a built-in material's vertex shader (chained after CSM's hook). */
function skin(material, texture, key, palette = PALETTE[0], selfSlot = null, tints = SKIN_TINT) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    if (selfSlot) {
      // First-person body (its row in uSelfSlot): what comes within reach of the eye dissolves in a fine dither
      // instead of being cut open by the near plane (the collar, the shoulders, a crouched chest under the chin).
      shader.uniforms.uSelfSlot = selfSlot;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uSelfSlot;\nvarying vec3 vSelfP;\nvarying float vSelfOn;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSelfP = mvPosition.xyz; vSelfOn = abs(aSlot - uSelfSlot) < 0.5 ? 1.0 : 0.0;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSelfP;\nvarying float vSelfOn;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if (vSelfOn > 0.5) {
    float sd = length(vSelfP);
    if (sd < ${SELF_FADE1.toFixed(3)}) {
      float a = smoothstep(${SELF_FADE0.toFixed(3)}, ${SELF_FADE1.toFixed(3)}, sd);
      vec2 q = floor(gl_FragCoord.xy);
      float b = fract(dot(q, vec2(0.5, 0.25)) + 0.125 * mod(q.y, 2.0) + 0.0625 * mod(q.x + q.y, 4.0));
      if (a <= b) discard;
    }
  }`);
    }
    shader.uniforms.uBones = { value: texture };
    shader.uniforms.uTint = { value: tints };
    shader.uniforms.uPalette = { value: palette };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SKIN_VERT_HEAD}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = soldierHidden() ? vec3(0.0, 1.0, 0.0) : mat3(soldierBone()) * gearNormal(normal);')
      .replace('#include <begin_vertex>', '// (kit of other skins: one degenerate point, no bone fetch)\nvec3 transformed = soldierHidden() ? vec3(0.0) : (soldierBone() * vec4(gearPos(position), 1.0)).xyz;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_COLOR\n  vColor.rgb *= soldierTint();\n#endif');
  };
  material.customProgramCacheKey = () => `soldier-skin-${key}`;
  return material;
}

/**
 * @typedef {Object} Ragdoll
 * @property {number} slot @property {number} team @property {number} life @property {number} lod
 * @property {Float32Array} p @property {Float32Array} o  joint positions / previous positions
 * @property {Float32Array} rest   link rest lengths
 * @property {Float32Array} pose   bone matrices at death (weapon, mag, pack)
 * @property {THREE.Vector3} wPos @property {THREE.Vector3} wVel @property {THREE.Quaternion} wRot @property {THREE.Vector3} wSpin
 * @property {number} weaponBone @property {number} magBone
 * @property {THREE.Matrix4} torso0Inv  inverse torso matrix at death (carries pack and slung kit)
 * @property {THREE.Matrix4} weapon0Inv inverse weapon matrix at death (carries its magazine)
 */

const _frustum = new THREE.Frustum();
/** Nearest first; one drawn in detail counts as a tenth nearer (so that two at the limit do not take turns). */
const byDist = (a, b) => a.camDist2 * (a._lod === 0 ? 0.81 : 1) - b.camDist2 * (b._lod === 0 ? 0.81 : 1);
/** Visual-only LOD: pose (skeleton) refresh interval by camera distance; AI is unaffected. */
const POSE_NEAR2 = 60 * 60, POSE_MID2 = 200 * 200, POSE_MID_DT = 1 / 25, POSE_FAR_DT = 1 / 10;
/** Ship crew and hospital staff at their places over 250 m off: twice a second (they stand, type and tend; at that size nothing shows between). */
const POSE_CREW2 = 250 * 250, POSE_CREW_DT = 1 / 2;
const _pv = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _a = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _dq = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _eul = new THREE.Euler();
const J = Array.from({ length: JOINTS }, () => new THREE.Vector3());
const _tmpJoints = new Float32Array(JOINTS * 3);
const _tmpPose = new Float32Array(MAT_FLOATS);
/** Injury-tier hand-back: a released body's last pose blends into the animation over FADE_T s (FADES at once). */
const FADES = 48, FADE_T = 0.35;
/** First-person body: how far it sits behind the eye (m). */
const SELF_BACK = 0.24;
/**
 * First-person body: what of it is not drawn. The arms and the gun in hand are the view model's, the head holds the
 * eye. The torso, vest, pack and slung kit stay; near the eye they dissolve (SELF_FADE0..1) instead of being cut open
 * by the near plane.
 */
const SELF_HIDDEN = [BONE.HEAD, BONE.UARM_L, BONE.FARM_L, BONE.UARM_R, BONE.FARM_R];
/** First-person body: it dissolves (dithered) from SELF_FADE1 down to SELF_FADE0 metres from the eye. */
const SELF_FADE0 = 0.27, SELF_FADE1 = 0.33;
const _fp = new THREE.Vector3(), _fq = new THREE.Quaternion(), _fs = new THREE.Vector3();
const _ap = new THREE.Vector3(), _aq = new THREE.Quaternion(), _as = new THREE.Vector3(), _fm = new THREE.Matrix4();

/**
 * Renders every soldier with GPU skinning: per team, one draw call for the
 * near (detailed) level and one for the far level, whatever the head count.
 * Each soldier owns a row of a float texture holding its bone matrices; the
 * instanced `aSlot` attribute lists which rows to draw this frame, so culled
 * soldiers cost nothing on the GPU. Deaths become verlet ragdolls that keep
 * the body connected while it tumbles.
 */
export class SoldierRenderer {
  /**
   * @param {import('./renderer.js').RenderSystem} render
   * @param {import('../entities/soldier.js').Soldier[]} soldiers
   * @param {import('../world/terrain.js').Terrain} terrain
   */
  constructor(render, soldiers, terrain) {
    /** First person: draw the player's own body (torso and legs; head, arms and the gun in hand are the view model's). */
    this.drawSelf = true;
    /** Organic Anatomy (lost parts hidden after posing); set by the game. @type {any} */
    this.anatomy = null;
    this.render = render;
    this.soldiers = soldiers;
    this.terrain = terrain;
    this.teams = CONFIG.teams.map((cfg, t) => {
      const members = soldiers.filter((s) => s.team === t);
      members.forEach((s, i) => { s.row = i; });
      const faction = FACTIONS[cfg.faction];
      const palette = PALETTE[(factionById(cfg.faction).uniformPaletteBits & 15) % PALETTE.length];
      const capacity = members.length + RAGDOLLS + KEPT;
      const data = new Float32Array(capacity * MAT_FLOATS);
      const tex = new THREE.DataTexture(data, BONE_COUNT * 4, capacity, THREE.RGBAFormat, THREE.FloatType);
      tex.minFilter = tex.magFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      const selfSlot = { value: -1 };
      const material = skin(render.stylize ? render.stylize(render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), 0.38, 0.3) : render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), tex, `c${t}`, palette, selfSlot);
      // (the others without the dither that opens the player's own body at his eye: solid, so the depth test can go first)
      const solid = skin(render.stylize ? render.stylize(render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), 0.38, 0.3) : render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), tex, `s${t}`, palette);
      // (the far figure of the men in working uniform: the same shader, the colours of their jobs for its tints)
      const jobs = skin(render.stylize ? render.stylize(render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), 0.38, 0.3) : render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), tex, `s${t}`, new THREE.Vector3(1, 1, 1), null,
        crewTints(t).map((hex) => { const c = new THREE.Color(hex); return new THREE.Vector3(c.r, c.g, c.b); }));
      const depth = skin(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), tex, `d${t}`, palette);
      const batch = (bones, lod, dress = lod === 0 ? material : solid) => {
        const base = mergeSkinned(bones);
        const geo = new THREE.InstancedBufferGeometry();
        geo.index = base.index;
        for (const k in base.attributes) geo.setAttribute(k, base.attributes[k]);
        const slots = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
        slots.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aSlot', slots);
        const skins = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
        skins.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aSkin', skins);
        const weaps = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
        weaps.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aWeap', weaps);
        geo.instanceCount = 0;
        const mesh = new THREE.Mesh(geo, dress);
        mesh.name = `soldiers LOD ${lod}`;
        mesh.customDepthMaterial = depth;
        mesh.frustumCulled = false;
        // Bodies past the detailed ones only cast shadows on the high tier, the far ones (past every shadow map) never.
        mesh.castShadow = lod === 0 || lod < FAR && render.quality?.cascades >= 3;
        mesh.receiveShadow = true;
        render.scene.add(mesh);
        const b = { mesh, geo, slots, skins, weaps, kit: roleRuns(geo), count: 0, from: 0, to: 0, aloft: false, verts: base.attributes.position.count };
        // (men right in front of the viewer throw no shadow into the map of what is a hundred metres off, nor those out there
        // into the one at his feet: each batch in every map was three calls, and the same bodies three times)
        mesh.onBeforeShadow = (r, o, c, shadowCamera) => { if (!b.aloft && render.casts && !render.casts(shadowCamera.userData.map, b.from, b.to)) geo.instanceCount = 0; };
        mesh.onAfterShadow = () => { geo.instanceCount = b.count; };
        return b;
      };
      // per LOD: the infantry, the men in working uniform (with the same weapons) and the drone racks of the infantry
      const lods = [], work = [], racks = [];
      for (const [lod, L] of LODS.entries()) {
        const parts = lod < FAR ? simpler(buildSoldierParts(cfg.faction, t, L.build), L.spec) : colourLike(buildSoldierParts(cfg.faction, t, L.build), buildSoldierParts(cfg.faction, t, 1), [cfg.color, faction.uniform.skin[0]]), crew = lod < FAR ? simpler(crewParts(t, L.build), L.spec) : crewParts(t, L.build);
        for (let b = BONE.RIFLE_A; b <= BONE.ROCKET; b++) crew[b] = parts[b];
        work.push(batch(crew, lod, lod === FAR ? jobs : undefined));
        // (weapon variants below 0 mark rack parts; -4 is the kit on the back the rack replaces, which stays with the body)
        const onRack = (g) => g.userData.wvar < 0 && g.userData.wvar !== -4, rack = parts.map(() => []);
        rack[BONE.TORSO] = parts[BONE.TORSO].filter(onRack);
        parts[BONE.TORSO] = parts[BONE.TORSO].filter((g) => !onRack(g));
        if (lod < FAR) racks.push(batch(rack, lod));
        lods.push(batch(parts, lod));
      }
      const kept = Array.from({ length: KEPT }, () => ({ on: false, x: 0, y: 0, z: 0, skin: 0, weap: 0, lod: 0, seat: false }));
      // rows rewritten this frame: only those go to the GPU (_upload)
      return { faction, members, capacity, data, tex, lods, work, racks, batches: [...lods, ...work, ...racks], kept, keptNext: 0, selfSlot, drows: new Int32Array(capacity), dflag: new Uint8Array(capacity), nd: 0 };
    });
    /** @type {Pool<Ragdoll>} */
    this.ragdolls = new Pool(RAGDOLLS * 2, (i) => ({
      slot: i, team: 0, life: 0, lod: 0, p: new Float32Array(JOINTS * 3), o: new Float32Array(JOINTS * 3), rest: new Float32Array(LINKS.length),
      pose: new Float32Array(MAT_FLOATS), wPos: new THREE.Vector3(), wVel: new THREE.Vector3(), wRot: new THREE.Quaternion(), wSpin: new THREE.Vector3(),
      weaponBone: -1, magBone: -1, torso0Inv: new THREE.Matrix4(), weapon0Inv: new THREE.Matrix4(),
    }));
    this._time = 0;
    this._fadeData = new Float32Array(FADES * MAT_FLOATS);
    this._fadeWho = new Array(FADES).fill(null);
    this._fadeT0 = new Float64Array(FADES);
    this._fadeDur = new Float32Array(FADES).fill(FADE_T);
    /** boneRow(): the row's texture data and the held weapon's bone */
    this.rowData = null; this.rowWeapon = -1;
    /** M2 pose buffers (game.pose), set by the game. */
    this.pose = null;
    /** Bodies left sitting in vehicle seats (keepSeated). @type {any[]} */
    this.seated = [];
    /** @type {import('../entities/soldier.js').Soldier[]} scratch list of visible soldiers */
    this._visible = [];
  }

  /**
   * Keeps a settled body: copies its final pose from row `src` into the team's next kept row (the oldest is reused).
   */
  _keep(team, src, x, y, z, skin, weap) {
    const T = this.teams[team];
    // (a body still sitting in a vehicle is never recycled)
    for (let g = 0; g < KEPT && T.kept[T.keptNext].seat; g++) T.keptNext = (T.keptNext + 1) % KEPT;
    const i = T.keptNext;
    T.keptNext = (i + 1) % KEPT;
    const row = T.members.length + RAGDOLLS + i;
    T.data.copyWithin(row * MAT_FLOATS, src * MAT_FLOATS, src * MAT_FLOATS + MAT_FLOATS);
    this._dirty(T, row);
    const k = T.kept[i];
    k.on = true; k.x = x; k.y = y; k.z = z; k.skin = skin; k.weap = weap; k.seat = false;
  }

  // ------------------------------------------------------------------ bodies left in vehicle seats

  /**
   * A crewman dies in his seat: his seated pose (slumped forward, the head down, a little to one side) is kept in
   * the vehicle's frame and follows it. Call while he is still seated. Returns the record (or null).
   * @param {import('../entities/soldier.js').Soldier} s @param {any} v
   */
  keepSeated(s, v) {
    const T = this.teams[s.team];
    if (!T || !v.visual || !v.visual.root) return null;
    for (let g = 0; g < KEPT && T.kept[T.keptNext].seat; g++) T.keptNext = (T.keptNext + 1) % KEPT;
    const i = T.keptNext;
    T.keptNext = (i + 1) % KEPT;
    const row = T.members.length + RAGDOLLS + i, off = row * MAT_FLOATS, d = T.data;
    poseSoldier(s, T.faction, this._time, d, off, _tmpJoints);
    // slump: the upper body forward about the hips, the head further, a lean to one side
    _m.fromArray(d, off + BONE.PELVIS * 16);
    const px = d[off + BONE.PELVIS * 16 + 12], py = d[off + BONE.PELVIS * 16 + 13], pz = d[off + BONE.PELVIS * 16 + 14];
    _ax.set(d[off + BONE.PELVIS * 16], d[off + BONE.PELVIS * 16 + 1], d[off + BONE.PELVIS * 16 + 2]).normalize();
    _fw.set(d[off + BONE.PELVIS * 16 + 8], d[off + BONE.PELVIS * 16 + 9], d[off + BONE.PELVIS * 16 + 10]).normalize();
    _q.setFromAxisAngle(_ax, SLUMP).premultiply(_q2.setFromAxisAngle(_fw, (Math.random() - 0.5) * 0.5));
    _rot.makeRotationFromQuaternion(_q);
    _piv.makeTranslation(px, py, pz).multiply(_rot).multiply(_inv.makeTranslation(-px, -py, -pz));
    for (const b of UPPER) {
      const o = off + b * 16;
      if (d[o + 15] === 0) continue;
      _m.fromArray(d, o).premultiply(_piv).toArray(d, o);
    }
    // the head drops further onto the chest
    { const o = off + BONE.HEAD * 16; if (d[o + 15] !== 0) { _m.fromArray(d, o); const hx = d[o + 12], hy = d[o + 13], hz = d[o + 14]; _q.setFromAxisAngle(_ax, SLUMP * 0.9); _rot.makeRotationFromQuaternion(_q); _piv.makeTranslation(hx, hy, hz).multiply(_rot).multiply(_inv.makeTranslation(-hx, -hy, -hz)); _m.premultiply(_piv).toArray(d, o); } }
    // the arms fall off the wheel / the gun and hang (each chain swung down about its shoulder)
    for (let a = 0; a < 2; a++) {
      const sh = off + (a ? BONE.UARM_R : BONE.UARM_L) * 16;
      if (d[sh + 15] === 0) continue;
      const sx = d[sh + 12], sy = d[sh + 13], sz = d[sh + 14];
      _q.setFromAxisAngle(_ax, ARM_DROP + (Math.random() - 0.5) * 0.3);
      _rot.makeRotationFromQuaternion(_q);
      _piv.makeTranslation(sx, sy, sz).multiply(_rot).multiply(_inv.makeTranslation(-sx, -sy, -sz));
      for (const b of a ? ARM_R : ARM_L) { const o = off + b * 16; if (d[o + 15] !== 0) _m.fromArray(d, o).premultiply(_piv).toArray(d, o); }
    }
    // into the vehicle's frame
    v.visual.root.updateMatrixWorld(true);
    _inv.copy(v.visual.root.matrixWorld).invert();
    const local = new Float32Array(MAT_FLOATS);
    for (let b = 0; b < BONE_COUNT; b++) {
      const o = off + b * 16;
      if (d[o + 15] === 0) { local[b * 16 + 15] = 0; continue; }
      _m.fromArray(d, o).premultiply(_inv).toArray(local, b * 16);
    }
    this._dirty(T, row);
    const k = T.kept[i];
    k.on = true; k.seat = true; k.x = v.pos.x; k.y = v.pos.y; k.z = v.pos.z; k.skin = skinOf(s); k.weap = weapCode(s, T.faction);
    const rec = { team: s.team, i, row, local, v };
    this.seated.push(rec);
    return rec;
  }

  /** Moves a seated body to another seat of its vehicle (offset in the vehicle's frame). */
  shiftSeated(rec, dx, dy, dz) {
    _piv.makeTranslation(dx, dy, dz);
    for (let b = 0; b < BONE_COUNT; b++) { const o = b * 16; if (rec.local[o + 15] === 0) continue; _m.fromArray(rec.local, o).premultiply(_piv).toArray(rec.local, o); }
  }

  /**
   * Pulls a seated body out: laid on its back on the ground at (x, z) facing yaw, a settled corpse like any other.
   * @param {any} rec
   */
  layOut(rec, x, z, yaw) {
    const k = this._unseat(rec);
    if (!k) return;
    const T = this.teams[rec.team], d = T.data, off = rec.row * MAT_FLOATS;
    const gy = this.terrain ? this.terrain.height(x, z) : 0;
    // its seated pose, tipped onto its back, in a frame at the spot
    _q.setFromAxisAngle(_up, yaw); _rot.makeRotationFromQuaternion(_q);
    _q2.setFromAxisAngle(_ax.set(1, 0, 0), -Math.PI / 2 + SLUMP);
    _inv.makeRotationFromQuaternion(_q2);
    _piv.makeTranslation(x, gy + 0.28, z).multiply(_rot).multiply(_inv);
    // (the local pose is about the vehicle's origin: re-centre on the pelvis first)
    const lx = rec.local[BONE.PELVIS * 16 + 12], ly = rec.local[BONE.PELVIS * 16 + 13], lz = rec.local[BONE.PELVIS * 16 + 14];
    _piv.multiply(_m2.makeTranslation(-lx, -ly, -lz));
    for (let b = 0; b < BONE_COUNT; b++) {
      const o = b * 16;
      if (rec.local[o + 15] === 0) { for (let j = 0; j < 16; j++) d[off + o + j] = 0; continue; }
      _m.fromArray(rec.local, o).premultiply(_piv).toArray(d, off + o);
    }
    k.x = x; k.y = gy; k.z = z;
    this._dirty(T, rec.row);
  }

  /** Removes a seated body altogether (burnt with the vehicle). */
  dropSeated(rec) { const k = this._unseat(rec); if (k) k.on = false; }

  _unseat(rec) {
    const j = this.seated.indexOf(rec);
    if (j < 0) return null;
    this.seated.splice(j, 1);
    const k = this.teams[rec.team].kept[rec.i];
    k.seat = false;
    return k;
  }

  /** Seated bodies follow their vehicles. */
  _placeSeated() {
    for (const rec of this.seated) {
      const T = this.teams[rec.team], v = rec.v, M = v.visual.root.matrixWorld, e = M.elements;
      const k = T.kept[rec.i];
      k.on = v.visual.root.visible && !sealedIn(v, rec.seat);
      if (!k.on || rec.sig === e[12] + e[13] * 3.1 + e[14] * 7.3 + e[0] + e[2] * 5.7) continue;
      rec.sig = e[12] + e[13] * 3.1 + e[14] * 7.3 + e[0] + e[2] * 5.7;
      const d = T.data, off = rec.row * MAT_FLOATS;
      for (let b = 0; b < BONE_COUNT; b++) {
        const o = b * 16;
        if (rec.local[o + 15] === 0) continue;
        _m.fromArray(rec.local, o).premultiply(M).toArray(d, off + o);
      }
      k.x = v.pos.x; k.y = v.pos.y; k.z = v.pos.z;
      // (hidden with the vehicle's model: a wreck gone back to its pad)
      this._dirty(T, rec.row);
    }
  }

  /** A blast within `r` throws the kept bodies there outward (they stay: corpses never despawn). */
  disturb(x, z, r) {
    const r2 = r * r;
    for (let t = 0; t < this.teams.length; t++) {
      const T = this.teams[t];
      for (let i = 0; i < KEPT; i++) {
        const k = T.kept[i];
        if (!k.on || k.seat) continue;
        const dx = k.x - x, dz = k.z - z, d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        const d = Math.sqrt(d2) || 0.5, push = (r - d) * 0.6;
        this.moveKept(t, i, dx / d * push, dz / d * push);
      }
    }
  }

  /** Moves kept body i of team t by (dx, dz) on the ground (its frozen pose shifted). */
  moveKept(t, i, dx, dz) {
    const T = this.teams[t], k = T.kept[i];
    if (!k || !k.on) return;
    const off = (T.members.length + RAGDOLLS + i) * MAT_FLOATS, d = T.data;
    const ny = this.terrain ? this.terrain.height(k.x + dx, k.z + dz) : k.y, dy = ny - (this.terrain ? this.terrain.height(k.x, k.z) : k.y);
    for (let b = 0; b < BONE_COUNT; b++) { const o = off + b * 16; if (d[o + 15] !== 0) { d[o + 12] += dx; d[o + 13] += dy; d[o + 14] += dz; } }
    k.x += dx; k.y += dy; k.z += dz;
    T.dirty = true;
    if (T.tex) T.tex.needsUpdate = true;
  }

  /** The nearest kept body within r of (x, z): [team, index] written to out; false if none. */
  keptNear(x, z, r, out) {
    let bd = r * r, ok = false;
    for (let t = 0; t < this.teams.length; t++) {
      const T = this.teams[t];
      for (let i = 0; i < KEPT; i++) {
        const k = T.kept[i];
        if (!k.on || k.seat) continue;
        const d2 = (k.x - x) ** 2 + (k.z - z) ** 2;
        if (d2 < bd) { bd = d2; out[0] = t; out[1] = i; ok = true; }
      }
    }
    return ok;
  }

  keptAt(t, i) { return this.teams[t].kept[i]; }

  /** Vertex counts per soldier for each LOD (diagnostics). */
  get stats() { return this.teams.map((t) => t.lods.map((l) => l.verts)); }

  /**
   * Converts a soldier's current pose into a ragdoll with an impulse.
   * @param {import('../entities/soldier.js').Soldier} s
   */
  spawnRagdoll(s, ix, iy, iz) {
    const team = this.teams[s.team];
    // Per-team row budget: recycle that team's oldest ragdoll when full.
    let used = 0, oldest = -1, oldestLife = 1e9;
    for (let i = 0; i < this.ragdolls.active; i++) {
      const it = this.ragdolls.items[i];
      if (it.team !== s.team) continue;
      used++;
      if (it.life < oldestLife) { oldestLife = it.life; oldest = i; }
    }
    if (used >= RAGDOLLS && oldest >= 0) this.ragdolls.releaseAt(oldest);
    const r = /** @type {Ragdoll} */ (this.ragdolls.acquire(true));
    // Rows: each team reserves RAGDOLLS rows after its soldiers; find a free one.
    const taken = new Set();
    for (let i = 0; i < this.ragdolls.active; i++) { const it = this.ragdolls.items[i]; if (it !== r && it.team === s.team) taken.add(it.slot); }
    let slot = 0;
    while (taken.has(slot)) slot++;
    r.lost = this.anatomy && s.id >= 0 && s.id < this.anatomy.lostMask.length ? this.anatomy.lostMask[s.id] : 0;
    r.slot = slot; r.team = s.team; r.skin = skinOf(s); r.weap = weapCode(s, this.teams[s.team].faction); r.life = RAGDOLL_LIFE;
    s.ragdollPose = true;
    poseSoldier(s, team.faction, this._time, r.pose, 0, _tmpJoints);
    s.ragdollPose = false;
    r.p.set(_tmpJoints);
    const dt = 1 / 60;
    for (let j = 0; j < JOINTS; j++) {
      const k = j * 3, jitter = 0.6 + Math.random() * 0.8;
      r.o[k] = r.p[k] - (ix * jitter + (Math.random() - 0.5) * 1.2) * dt;
      r.o[k + 1] = r.p[k + 1] - (iy * jitter + 1 + Math.random()) * dt;
      r.o[k + 2] = r.p[k + 2] - (iz * jitter + (Math.random() - 0.5) * 1.2) * dt;
    }
    for (let l = 0; l < LINKS.length; l++) {
      const a = LINKS[l][0] * 3, b = LINKS[l][1] * 3;
      r.rest[l] = Math.hypot(r.p[a] - r.p[b], r.p[a + 1] - r.p[b + 1], r.p[a + 2] - r.p[b + 2]);
    }
    // The weapon in hand drops separately.
    r.weaponBone = -1;
    for (const b of [BONE.RIFLE_A, BONE.RIFLE_B, BONE.LAUNCHER]) {
      const o = b * 16;
      if (r.pose[o + 15] === 0) continue;
      // Slung weapons have their origin above the hips on the back; the one in hand is in front.
      _m.fromArray(r.pose, o);
      _a.setFromMatrixPosition(_m);
      const handDist = Math.hypot(_a.x - r.p[24], _a.y - r.p[25], _a.z - r.p[26]);
      if (handDist < 0.6) { r.weaponBone = b; r.magBone = b === BONE.LAUNCHER ? BONE.ROCKET : b + 1; break; }
    }
    r.torso0Inv.fromArray(r.pose, BONE.TORSO * 16).invert();
    if (r.weaponBone >= 0) {
      _m.fromArray(r.pose, r.weaponBone * 16);
      r.weapon0Inv.copy(_m).invert();
      _m.decompose(r.wPos, r.wRot, _s);
      r.wVel.set(ix * 0.5 + (Math.random() - 0.5) * 2, 1.5 + Math.random() * 2, iz * 0.5 + (Math.random() - 0.5) * 2);
      r.wSpin.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    }
  }

  _stepRagdoll(r, dt) {
    const p = r.p, o = r.o, t = this.terrain;
    const sink = Math.max(0, 1.5 - r.life) * 0.4;
    for (let j = 0; j < JOINTS; j++) {
      const k = j * 3;
      const vx = (p[k] - o[k]) * 0.985, vy = (p[k + 1] - o[k + 1]) * 0.985, vz = (p[k + 2] - o[k + 2]) * 0.985;
      o[k] = p[k]; o[k + 1] = p[k + 1]; o[k + 2] = p[k + 2];
      p[k] += vx; p[k + 1] += vy - 14 * dt * dt; p[k + 2] += vz;
    }
    // (small in the distance: two rounds hold the limbs together as far as can be seen)
    for (let it = r.lod === FAR ? 3 : 0; it < 5; it++) {
      for (let l = 0; l < LINKS.length; l++) {
        const a = LINKS[l][0] * 3, b = LINKS[l][1] * 3;
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const k = ((d - r.rest[l]) / d) * 0.5;
        p[a] += dx * k; p[a + 1] += dy * k; p[a + 2] += dz * k;
        p[b] -= dx * k; p[b + 1] -= dy * k; p[b + 2] -= dz * k;
      }
      for (let j = 0; j < JOINTS; j++) {
        const k = j * 3;
        const floor = t.height(p[k], p[k + 2]) + JOINT_R[j] - sink;
        if (p[k + 1] < floor) {
          p[k + 1] = floor;
          // Ground friction: kill most sliding.
          o[k] += (p[k] - o[k]) * 0.35; o[k + 2] += (p[k + 2] - o[k + 2]) * 0.35;
        }
      }
    }
    if (r.weaponBone >= 0) {
      r.wVel.y -= 14 * dt;
      r.wPos.addScaledVector(r.wVel, dt);
      const floor = t.height(r.wPos.x, r.wPos.z) + 0.05 - sink;
      if (r.wPos.y < floor) { r.wPos.y = floor; r.wVel.multiplyScalar(0.4); r.wVel.y = Math.abs(r.wVel.y) * 0.2; r.wSpin.multiplyScalar(0.5); }
      _dq.setFromEuler(_eul.set(r.wSpin.x * dt, r.wSpin.y * dt, r.wSpin.z * dt));
      r.wRot.premultiply(_dq).normalize();
    }
  }

  /**
   * Offset of soldier s's bone row if it holds a pose drawn in the last moment (else −1), for seeding an injury-tier
   * body; sets `rowData` (the row's array) and `rowWeapon` (the held weapon's bone, −1 none).
   */
  boneRow(s) {
    const team = this.teams[s.team];
    if (!team || s.row === undefined || s.poseRow !== s.row || !(this._time - (s.poseT ?? -1) < 0.15)) return -1;
    this.rowData = team.data;
    this.rowWeapon = s.weapon ? weaponBones(team.faction, s.weapon.id)[0] : -1;
    return s.row * MAT_FLOATS;
  }

  /** Keeps the pose in data[off..] (a released body's) to blend from. */
  _startFade(s, data, off, dur = FADE_T, keepGait = false) {
    let f = 0, old = Infinity;
    if (s._fade !== undefined && s._fade >= 0 && this._fadeWho[s._fade] === s) f = s._fade; // (re-blend from where he is)
    else for (let i = 0; i < FADES; i++) {
      if (!this._fadeWho[i] || this._time - this._fadeT0[i] > this._fadeDur[i]) { f = i; break; }
      if (this._fadeT0[i] < old) { old = this._fadeT0[i]; f = i; }
    }
    this._fadeData.set(data.subarray(off, off + MAT_FLOATS), f * MAT_FLOATS);
    this._fadeWho[f] = s; this._fadeT0[f] = this._time; this._fadeDur[f] = dur; s._fade = f;
    if (!keepGait) gaitReset(s.id);
  }

  /**
   * First person: the player's own body (torso, hips, legs, slung kit), so looking down he sees himself. The torso
   * turns after the view (s.bodyYaw, eased by the player controller); the head, the arms and the gun in hand are
   * left to the view model; the body sits a little behind the eye so the camera is never inside the chest.
   */
  _poseSelf(s, team, fade) {
    const off = s.row * MAT_FLOATS, d = team.data, yaw = s.yaw;
    if (s.bodyYaw !== undefined) s.yaw = s.bodyYaw;
    poseSoldier(s, team.faction, this._time, d, off);
    s.yaw = yaw;
    if (fade >= 0) this._blendFade(fade, s, d, off);
    s.poseT = this._time; s.poseRow = s.row; this.posed++;
    for (const b of SELF_HIDDEN) d.fill(0, off + b * 16, off + b * 16 + 16);
    if (this.anatomy && s.id >= 0) amputate(this.anatomy.lostMask[s.id], d, off);
    const wb = weaponBones(team.faction, s.weapon.id);
    d.fill(0, off + wb[0] * 16, off + wb[0] * 16 + 16); d.fill(0, off + wb[1] * 16, off + wb[1] * 16 + 16);
    const by = s.bodyYaw !== undefined ? s.bodyYaw : yaw, bx = -Math.sin(by) * SELF_BACK, bz = -Math.cos(by) * SELF_BACK;
    for (let b = 0; b < BONE_COUNT; b++) { const o = off + b * 16; if (d[o + 15] !== 0) { d[o + 12] += bx; d[o + 14] += bz; } }
  }

  /** Blends fade f's pose into the freshly animated bones at data[off..] (per bone: slerp + lerp, the animation's scale). */
  _blendFade(f, s, data, off) {
    const u = (this._time - this._fadeT0[f]) / this._fadeDur[f];
    if (u >= 1) { this._fadeWho[f] = null; s._fade = -1; return; }
    const w = 1 - u * u * (3 - 2 * u), F = this._fadeData, fo = f * MAT_FLOATS;
    for (let b = 0; b < BONE_COUNT; b++) {
      const o = off + b * 16;
      if (data[o + 15] === 0 || F[fo + b * 16 + 15] === 0) continue;
      _fm.fromArray(F, fo + b * 16).decompose(_fp, _fq, _fs);
      _fm.fromArray(data, o).decompose(_ap, _aq, _as);
      _ap.lerp(_fp, w); _aq.slerp(_fq, w);
      _fm.compose(_ap, _aq, _as).toArray(data, o);
    }
  }

  /** Rebuilds a ragdoll's bone matrices from its joints into its texture row. */
  _writeRagdoll(r, out, off) {
    out.fill(0, off, off + MAT_FLOATS);
    const p = r.p;
    for (let j = 0; j < JOINTS; j++) J[j].set(p[j * 3], p[j * 3 + 1], p[j * 3 + 2]);
    const [pel, neck, head, shL, elL, haL, shR, elR, haR, hipL, knL, ftL, hipR, knR, ftR] = J;
    // Torso frame from the spine and shoulder line.
    _y.subVectors(neck, pel).normalize();
    _x.subVectors(shL, shR); _x.addScaledVector(_y, -_x.dot(_y)).normalize();
    _z.crossVectors(_x, _y);
    _m.makeBasis(_x, _y, _z).setPosition(pel);
    _m.toArray(out, off + BONE.PELVIS * 16);
    _m.setPosition(_a.copy(pel).addScaledVector(_y, RIG.waist));
    _m.toArray(out, off + BONE.TORSO * 16);
    // Pack and slung weapons ride along with the torso.
    for (const b of [BONE.PACK, BONE.RIFLE_A, BONE.MAG_A, BONE.RIFLE_B, BONE.MAG_B, BONE.LAUNCHER, BONE.ROCKET]) {
      if (b === r.weaponBone || b === r.magBone || r.pose[b * 16 + 15] === 0) continue;
      _m2.fromArray(r.pose, b * 16).premultiply(r.torso0Inv).premultiply(_m);
      _m2.toArray(out, off + b * 16);
    }
    _y.subVectors(head, neck).normalize();
    _d.copy(_x).addScaledVector(_y, -_x.dot(_y)).normalize();
    _m.makeBasis(_d, _y, _c.crossVectors(_d, _y)).setPosition(neck);
    _m.toArray(out, off + BONE.HEAD * 16);
    limbMatrix(shL, elL, _z, _m).toArray(out, off + BONE.UARM_L * 16);
    limbMatrix(elL, haL, _z, _m).toArray(out, off + BONE.FARM_L * 16);
    limbMatrix(shR, elR, _z, _m).toArray(out, off + BONE.UARM_R * 16);
    limbMatrix(elR, haR, _z, _m).toArray(out, off + BONE.FARM_R * 16);
    limbMatrix(hipL, knL, _z, _m).toArray(out, off + BONE.THIGH_L * 16);
    limbMatrix(knL, ftL, _z, _m).toArray(out, off + BONE.SHIN_L * 16);
    limbMatrix(hipR, knR, _z, _m).toArray(out, off + BONE.THIGH_R * 16);
    limbMatrix(knR, ftR, _z, _m).toArray(out, off + BONE.SHIN_R * 16);
    // The dropped weapon tumbles on its own, keeping its magazine.
    if (r.weaponBone >= 0) {
      _m.compose(r.wPos, r.wRot, _s).toArray(out, off + r.weaponBone * 16);
      if (r.pose[r.magBone * 16 + 15] !== 0) {
        _m2.fromArray(r.pose, r.magBone * 16).premultiply(r.weapon0Inv).premultiply(_m);
        _m2.toArray(out, off + r.magBone * 16);
      }
    }
    if (r.lost) amputate(r.lost, out, off);
  }

  /**
   * @param {number} dt
   * @param {THREE.PerspectiveCamera} camera
   * @param {import('../entities/soldier.js').Soldier|null} hidden  soldier not to draw (first-person player)
   */
  update(dt, camera, hidden) {
    this._time += dt;
    this.posed = 0;
    // Fog culling distance (exponential fog: beyond ~3/density nothing is visible).
    const fog = this.render.scene && this.render.scene.fog;
    const fd = fog && fog.density ? 3.2 / fog.density : fog && fog.far ? fog.far : 1e5;
    this.fogCull2 = fd * fd;
    camera.updateMatrixWorld();
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pv);
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const lines = this.render.pixelHeight || 1080, lod2 = (LOD_DIST * Math.max(NEAR_SHARE, Math.min(1, lines / 1080)) * (this.render.baseFov / camera.fov)) ** 2;
    const small2 = (MAN * lines / (2 * Math.tan(camera.fov * Math.PI / 360) * MIN_PX)) ** 2, cut2 = Math.min(this.fogCull2, small2);
    { const e = camera.matrixWorld.elements; _view.set(-e[8], -e[9], -e[10], -(e[8] * cx + e[9] * cy + e[10] * cz)); }
    // Gather visible soldiers with their distance; the nearest few get the detailed body.
    const vis = this._visible;
    vis.length = 0;
    for (let t = 0; t < this.teams.length; t++) this.teams[t].selfSlot.value = hidden && hidden.team === t && this.drawSelf && !hidden.vehicle ? hidden.row : -1;
    const pf = this.pose ? this.pose.semanticPoseFlags : null, rk = this.pose ? this.pose.recoilKickState : null;
    for (const team of this.teams) {
      for (const b of team.batches) b.count = 0;
      const n = team.members.length;
      for (let i = 0; i < n; i++) {
        const s = team.members[i];
        // M2 contract: semantic pose flags for every soldier (one byte; PoseFlag bits in soldier-skeleton.ts).
        if (pf && s.id < pf.length) pf[s.id] = !s.alive ? 128 : (s.vehicle ? 8 : s.stance === 2 ? 4 : s.stance === 1 ? 2 : 1) | (s.downed ? 16 : 0) | (s.parachute || s.rappel || !s.grounded ? 32 : 0) | (rk[s.id * 4 + 3] > 0 && this._time - rk[s.id * 4 + 3] < 1.5 ? 64 : 0);
        if (!s.alive) continue;
        s._kept = 0; // (alive: his next body may be kept again)
        if (s === hidden && !(this.drawSelf && !s.vehicle)) continue;
        // (a crewman below decks while the ship's inside is not drawn)
        const ship = s.pinned && s.navalShip;
        if (ship && ship.visual && !ship.visual.int.visible && !ship.sinking && s.crewJob && s.crewJob.ly + 2 < ship.def.D) continue;
        // Occupants show through hatches, open benches, glazed cabs and cockpits; in a hull shut all round they are not drawn.
        if (s.vehicle && !(s.transT > 0) && sealedIn(s.vehicle, s.seat)) continue;
        _sphere.center.set(s.pos.x, s.pos.y + 1, s.pos.z);
        _sphere.radius = s.parachute ? 4 : 1.5;
        if (!_frustum.intersectsSphere(_sphere)) continue;
        s.camDist2 = (s.pos.x - cx) ** 2 + (s.pos.y - cy) ** 2 + (s.pos.z - cz) ** 2;
        // Hidden in fog, or too small to fill a pixel: not drawn at all.
        if (s.camDist2 > cut2 && !(s.parachute && s.camDist2 < this.fogCull2)) continue;
        vis.push(s);
      }
    }
    if (vis.length > HI_MAX) vis.sort(byDist);
    for (let i = 0; i < vis.length; i++) {
      const s = vis[i], team = this.teams[s.team];
      let lod = lodOf(s.camDist2, lod2, s._lod);
      if (lod === 0 && i >= HI_MAX) lod = 1; else if (lod === FAR && s.parachute) lod = FAR - 1;
      s._lod = lod;
      // Skeleton refresh: every frame within 60 m, 25 Hz to 200 m, 10 Hz beyond.
      const due = s.vehicle && Math.abs(s.vehicle.speed) > 1 || s.camDist2 < POSE_NEAR2 ? 0 : s.camDist2 < POSE_MID2 ? POSE_MID_DT : s.camDist2 > POSE_CREW2 && s.pinned && !s.vehicle && s.speed < 0.3 && !(s.navalShip && Math.abs(s.navalShip.speed) > 0.1) && !(s.crewJob && s.crewJob.path) ? POSE_CREW_DT : POSE_FAR_DT;
      const tk = this.bipeds ? this.bipeds.slot(s) : -1;
      // injury tier released him this frame: his last body pose (still in his row) blends back into the animation
      if (tk < 0 && s._physT !== undefined && s._physT >= 0) { if (this._time - s._physT < 0.1) this._startFade(s, team.data, s.row * MAT_FLOATS); s._physT = -1; }
      // Posture changes (stand / crouch / kneel / prone / going down) blend from the last pose instead of snapping:
      // getting down to or up from prone takes longer than dropping to a knee.
      const pk = (s.downed ? 16 : 0) | (s.stance === 3 && s.speed < 0.8 ? 3 : s.stance === 3 ? 1 : s.stance | 0);
      if (s._postKey !== undefined && s._postKey >= 0 && s._postKey !== pk && tk < 0 && !s.vehicle && s.poseRow === s.row && s.camDist2 < POSE_MID2) {
        const slow = (pk & 16) !== (s._postKey & 16) || (pk & 15) === 2 || (s._postKey & 15) === 2;
        this._startFade(s, team.data, s.row * MAT_FLOATS, slow ? 0.75 : 0.38, true);
      }
      s._postKey = s.vehicle ? -1 : pk;
      const fade = s._fade !== undefined && s._fade >= 0 && this._fadeWho[s._fade] === s ? s._fade : -1;
      if (s === hidden) { this._poseSelf(s, team, fade); this._dirty(team, s.row); }
      else if (tk >= 0 || fade >= 0 || due === 0 || this._time - (s.poseT || -1) >= due || s.poseRow !== s.row) {
        poseSoldier(s, team.faction, this._time, team.data, s.row * MAT_FLOATS); s.poseT = this._time; s.poseRow = s.row; this.posed++;
        this._dirty(team, s.row);
        // injury tier: every body bone where the physics has it (the procedural pose only places the kit it carries)
        if (tk >= 0) { const wb = weaponBones(team.faction, s.weapon.id); this.bipeds.writeBones(tk, team.data, s.row * MAT_FLOATS, wb[0], wb[1]); s._physT = this._time; }
        else if (fade >= 0) this._blendFade(fade, s, team.data, s.row * MAT_FLOATS);
        if (this.anatomy && s.id >= 0) amputate(this.anatomy.lostMask[s.id], team.data, s.row * MAT_FLOATS);
      }
      pushSkin(team, lod, skinOf(s), weapCode(s, team.faction), s.row, s.pos.x, s.pos.y, s.pos.z, !!s.vehicle || s.parachute || !s.grounded);
    }
    // near-tier corpses: drawn from their bodies in their own (dead) soldier's row
    if (this.bipeds) {
      const T = this.bipeds;
      for (let k = 0; k < TIER_CAP; k++) {
        const s = T.who[k];
        if (!s || T.corpse[k] <= 0 || s.alive) continue;
        s._physT = -1;
        const kp = k * T.B.S.nb * 3, X = T.B.S.x;
        _sphere.center.set(X[kp], X[kp + 1], X[kp + 2]); _sphere.radius = 1.5;
        if (!_frustum.intersectsSphere(_sphere)) continue;
        const team = this.teams[s.team];
        const wb = weaponBones(team.faction, s.weapon.id);
        T.writeBones(k, team.data, s.row * MAT_FLOATS, wb[0], wb[1]);
        if (this.anatomy && s.id >= 0) amputate(this.anatomy.lostMask[s.id], team.data, s.row * MAT_FLOATS);
        this._dirty(team, s.row);
        // about to age out: the settled body stays (frozen) as a kept body
        if (T.corpse[k] < 0.3 && !s._kept) { s._kept = 1; this._keep(s.team, s.row, X[kp], X[kp + 1], X[kp + 2], skinOf(s), weapCode(s, team.faction)); }
        const d2 = (X[kp] - cx) ** 2 + (X[kp + 1] - cy) ** 2 + (X[kp + 2] - cz) ** 2;
        pushSkin(team, s._lod = lodOf(d2, lod2, s._lod), skinOf(s), weapCode(s, team.faction), s.row, X[kp], X[kp + 1], X[kp + 2]);
      }
    }
    const pool = this.ragdolls;
    for (let i = pool.active - 1; i >= 0; i--) {
      const r = pool.items[i];
      r.life -= dt;
      if (r.life <= 0) {
        // the body has settled: keep its last pose (its row was written last frame)
        this._keep(r.team, this.teams[r.team].members.length + r.slot, r.p[0], r.p[1], r.p[2], r.skin || 0, r.weap);
        pool.releaseAt(i); continue;
      }
      this._stepRagdoll(r, Math.min(dt, 1 / 30));
      const team = this.teams[r.team];
      const row = team.members.length + r.slot;
      this._writeRagdoll(r, team.data, row * MAT_FLOATS);
      this._dirty(team, row);
      const d2 = (r.p[0] - cx) ** 2 + (r.p[1] - cy) ** 2 + (r.p[2] - cz) ** 2;
      pushSkin(team, r.lod = lodOf(d2, lod2, r.lod), r.skin || 0, r.weap, row, r.p[0], r.p[1], r.p[2]);
    }
    if (this.seated.length) this._placeSeated();
    // kept bodies (frozen poses): only culling
    for (const team of this.teams) {
      const base = team.members.length + RAGDOLLS;
      for (let i = 0; i < KEPT; i++) {
        const k = team.kept[i];
        if (!k.on) continue;
        const d2 = (k.x - cx) ** 2 + (k.y - cy) ** 2 + (k.z - cz) ** 2;
        if (d2 > KEPT_DIST2 || d2 > this.fogCull2) continue;
        _sphere.center.set(k.x, k.y, k.z); _sphere.radius = 1.5;
        if (_frustum.intersectsSphere(_sphere)) pushSkin(team, k.lod = lodOf(d2, lod2, k.lod), k.skin, k.weap, base + i, k.x, k.y, k.z);
      }
    }
    for (const team of this.teams) {
      for (const l of team.batches) {
        l.geo.instanceCount = l.count;
        l.mesh.visible = l.count > 0;
        if (l.count === 0) continue;
        compactIndex(l);
        // (only the instances drawn: the rest of the buffer is never read)
        for (const a of [l.slots, l.skins, l.weaps]) { a.clearUpdateRanges(); a.addUpdateRange(0, l.count); a.needsUpdate = true; }
      }
      this._upload(team);
    }
  }

  /** Marks a bone-texture row as rewritten this frame. */
  _dirty(T, row) {
    if (T.dflag[row]) return;
    T.dflag[row] = 1; T.drows[T.nd++] = row;
  }

  /**
   * Sends the rows rewritten this frame to the GPU. The whole bone texture (two teams × ~530 rows × 19 bones) went up
   * every frame before, while far soldiers are re-posed only 10–25 times a second: most of the frame's GPU upload,
   * which on a phone costs bandwidth, a driver copy and heat.
   */
  _upload(T) {
    const tex = T.tex, n = T.nd;
    if (n === 0) return;
    const R = this.render && this.render.renderer, p = R && R.properties ? R.properties.get(tex) : null;
    const rows = T.drows.subarray(0, n);
    for (let i = 0; i < n; i++) T.dflag[rows[i]] = 0;
    T.nd = 0;
    // not on the GPU yet, a full upload already asked for (moveKept), or most rows changed: the whole texture
    if (!p || !p.__webglTexture || p.__version !== tex.version || n > T.capacity * 0.5) { tex.needsUpdate = true; return; }
    rows.sort();
    const gl = R.getContext(), W = BONE_COUNT * 4;
    R.state.bindTexture(gl.TEXTURE_2D, p.__webglTexture);
    // (through three's state: it caches the unpack parameters, and raw gl calls left its cache wrong for its next upload)
    const ps = R.state.pixelStorei;
    ps(gl.UNPACK_ALIGNMENT, 4); ps(gl.UNPACK_FLIP_Y_WEBGL, false); ps(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    ps(gl.UNPACK_ROW_LENGTH, 0); ps(gl.UNPACK_SKIP_ROWS, 0); ps(gl.UNPACK_SKIP_PIXELS, 0);
    // runs of rows (gaps of up to 3 unchanged rows are sent along rather than split into another call)
    for (let i = 0; i < n;) {
      const y0 = rows[i];
      let y1 = y0;
      while (i + 1 < n && rows[i + 1] - y1 <= 4) y1 = rows[++i];
      i++;
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, W, y1 - y0 + 1, gl.RGBA, gl.FLOAT, T.data, y0 * W * 4);
    }
  }
}
