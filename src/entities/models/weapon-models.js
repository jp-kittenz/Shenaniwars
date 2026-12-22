import { gunModel } from './gun-models.js';
import { attachmentParts } from './gun-attachments.js';
import { shade } from './gun-kit.js';
import { ARSENAL, ALIAS } from '../../weapons/arsenal-data.js';
import { ATTACHMENTS, DEFAULT_ATTACHMENTS, mounted } from '../../weapons/attachments-data.js';

/**
 * Infantry weapon models (metres, origin at the pistol grip, +Z toward the
 * muzzle, +Y up, +X to the shooter's left) with the anchor points the rig's
 * hands, magazines and reload animation attach to.
 *
 * A model is a bare weapon (gun-models.js) with one attachment in each of its sockets (gun-attachments.js); what it is
 * issued with is in attachments-data.js. WEAPON_MODELS holds every weapon as issued, gunWith() one with swaps.
 *
 * @typedef {Object} WeaponModel
 * @property {'rifle'|'launcher'} kind
 * @property {(lod: number) => {body: import('three').BufferGeometry[], mag: import('three').BufferGeometry[]}} build
 *   lod -1 the gun in hand (first person), 0 on a soldier near by, 1 and up far off
 * @property {number[]} grip      right-hand hold point
 * @property {number[]} support   left-hand hold point
 * @property {number[]} magWell   where the magazine / rocket attaches
 * @property {number[]} magGrab   point of the magazine the hand holds (magazine space)
 * @property {number[]} charge    charging handle (empty reloads)
 * @property {number[]} sight     where the eye is when aiming: the optic's socket + the optic's own `ads`
 * @property {number[]} muzzle    the front of the muzzle device
 * @property {number[]} hold      weapon origin in the third-person aim frame
 * @property {number[]} holdFP    weapon origin in the first-person view frame (hip)
 * @property {Record<string, string>|null} att   attachment in each socket
 * @property {any} optic          the mounted optic (attachments-data.js), null without one
 * @property {number} fov         field of view aimed through it (degrees)
 */

const NO_PARTS = [];

/** Puts a bare weapon together with the attachments `att` ({socket: id}). */
function assemble(id, gun, att) {
  const zoom = ARSENAL[id].zoom || 50;
  const issue = DEFAULT_ATTACHMENTS[id];
  if (!att) return { ...gun, att: null, optic: null, fov: zoom, build: (lod) => ({ body: shade(gun.base(1 - Math.min(1, lod)), gun.shades), mag: [] }) };
  // the thread sits back from where the issued muzzle device ends (a suppressor goes on beyond it)
  const S = gun.sockets, long = gun.kind === 'rifle', len = (k) => (k === 'none' ? 0 : ATTACHMENTS.muzzle[k].len);
  const thread = S.muzzle[2] - (long && issue.muzzle !== 'sup' ? len(issue.muzzle) : 0);
  const sockets = { ...S, muzzle: [S.muzzle[0], S.muzzle[1], thread] };
  const G = { ...gun, sockets }, optic = ATTACHMENTS.optic[att.optic];
  return {
    ...gun, sockets, att, optic, fov: att.optic === issue.optic ? zoom : optic.fov,
    sight: [sockets.optic[0] + optic.ads[0], sockets.optic[1] + optic.ads[1], sockets.optic[2] + optic.ads[2]],
    muzzle: [S.muzzle[0], S.muzzle[1], thread + (long || att.muzzle !== 'none' ? len(att.muzzle) : 0)],
    build(lod) {
      const L = 1 - Math.min(1, lod), body = gun.baseTo(L, thread);
      for (const slot of ['optic', 'muzzle', 'under', 'side']) {
        if (slot === 'muzzle' && !long && !gun.pistol) continue;
        for (const p of (S[slot] ? attachmentParts(slot, att[slot], L, G) : NO_PARTS)) { p.userData.slot = slot; body.push(p); }
      }
      return { body: shade(body, gun.shades), mag: shade(gun.magazine(L, att.mag), [[0, 0, 0, 0.06, 0.5]]) };
    },
  };
}

/** @type {Record<string, any>} */
const GUNS = {};
/** Every weapon and tool of the arsenal, as issued. @type {Record<string, WeaponModel>} */
export const WEAPON_MODELS = {};
for (const id in ARSENAL) {
  const a = ARSENAL[id], g = GUNS[id] = gunModel(id, a.cat, a.m);
  // (the TK-12 and the TK-47 are held a little further back than their family)
  if (id === 'ak47' || id === 'ak12') { g.support = [0, -0.02, 0.27]; g.holds = { ...g.holds, support: g.support }; }
  WEAPON_MODELS[id] = assemble(id, g, mounted(id, null));
}
for (const old in ALIAS) { WEAPON_MODELS[old] = WEAPON_MODELS[ALIAS[old]]; GUNS[old] = GUNS[ALIAS[old]]; }
// Old role weapons outside the arsenal share the pose / hold data of a rifle model.
for (const id of ['sv98', 'rpk16', 'pdw']) WEAPON_MODELS[id] = WEAPON_MODELS.ak12;

/** @type {Map<string, WeaponModel>} */
const swapped = new Map();
/** The swaps `own` ({socket: attachment}) that differ from the issue of weapon `id`, as a key ('' when none do). */
export function swapKey(id, own) {
  const d = DEFAULT_ATTACHMENTS[id];
  if (!own || !d) return '';
  let k = '';
  for (const s in d) if (own[s] && own[s] !== d[s] && ATTACHMENTS[s][own[s]]) k += `${s}:${own[s]} `;
  return k;
}
/** Weapon `id` with the swaps `own` over its issue: whatever goes in a socket replaces what was there. @returns {WeaponModel} */
export function gunWith(id, own) {
  const k = swapKey(id, own);
  if (!k) return WEAPON_MODELS[id];
  const key = `${id} ${k}`;
  let m = swapped.get(key);
  if (!m) swapped.set(key, m = assemble(ALIAS[id] || id, GUNS[id], mounted(id, own)));
  return m;
}
