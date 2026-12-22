import * as THREE from 'three';
import { reduce, build, compact, plainWheel, levelAt } from '../world/mesh-lod.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Vehicle parts past the near distance (vehicle-batch.js, the stand-ins of vehicle.js): three versions of every part in
 * one geometry, from 30 m, from 120 m and from 350 m. The first stays within 16 mm of the model (under half a pixel at
 * 30 m on a 1080-line screen), with plain wheels for the modelled ones; the others within 7 and 19 cm, without the
 * fittings, aerials and wires that would only flicker there. The model itself is drawn inside 30 m.
 */
export const VEHICLE_FROM = [120, 350];
const BODY = [{ error: 0.016, small: 0.06 }, { error: 0.05, small: 0.4, thin: 0.08, mast: 99 }, { error: 0.12, small: 1, thin: 0.12, mast: 99 }];
/** The inside of a cab, behind tinted glass, or of an open vehicle. */
const INSIDE = [{ error: 0.025, small: 0.14 }, { error: 0.05, small: 0.5, thin: 0.12, mast: 99 }, { error: 0.1, small: 1.2, thin: 0.12, mast: 99 }];
/** Rotors and propellers: long thin blades that make the outline, kept to the last. */
const ROTOR = [{ error: 0.012, small: 0.06 }, { error: 0.03, small: 0.4 }, { error: 0.06, small: 0.8 }];
/** Glass as it is at first: larger facets would catch the sun as a flash when the vehicle is swapped. */
const GLASS = [{ error: 0 }, { error: 0.03, small: 0.2 }, { error: 0.1, small: 0.5 }];
/** Sides and rings of the wheel of each version (224, 64 and 48 triangles). */
const WHEEL = [[14, [0.25, 0.48, 0.68, 1]], [8, [0.6, 1]], [6, [0.6, 1]]];

/** @typedef {{geo: THREE.BufferGeometry, ranges: {start: number, count: number}[]}} Levels */
/** Same content, same versions: most vehicles of a type share theirs. @type {Map<string, {levels: Levels, lists: Uint32Array[]|null}>} */
let byContent = new Map(), loading = true;
/** Work done since loading (tools). */
export const LEVEL_STATS = { late: 0, ms: 0 };
/** @type {WeakMap<THREE.BufferGeometry, {ver: number, levels: Levels, lists: Uint32Array[]|null}>} */
const byGeo = new WeakMap();

function contentKey(geo, kind) {
  let a = 0x811c9dc5, b = 5381;
  for (const name of ['position', 'color']) {
    const A = /** @type {any} */ (geo.attributes[name]);
    if (!A) continue;
    const raw = A.isInterleavedBufferAttribute ? A.data.array : A.array;
    const u = raw.BYTES_PER_ELEMENT === 4 ? new Uint32Array(raw.buffer, raw.byteOffset, raw.length) : raw;
    for (let i = 0; i < u.length; i++) { a = Math.imul(a ^ u[i], 0x01000193); b = (Math.imul(b, 33) + u[i]) | 0; }
  }
  return `${kind}:${geo.attributes.position.count}:${geo.index ? geo.index.count : 0}:${a >>> 0}:${b >>> 0}`;
}

/** Everything there is has its versions: what comes now is one of a kind (a thrown track, a new pennant). */
export function loadedLevels() { loading = false; byContent = new Map(); }

/** Triangles made of corners whose own triangle has been folded to a point (a track that has come off) go as well. */
function torn(geo, list) {
  const p = geo.attributes.position.array, out = list.slice();
  const gone = (/** @type {number} */ c) => { const o = ((c & 0x7fffffff) / 3 | 0) * 9; for (let k = 0; k < 3; k++) if (p[o + k] !== p[o + 3 + k] || p[o + k] !== p[o + 6 + k]) return false; return true; };
  for (let i = 0; i < out.length; i += 3) if (gone(out[i]) || gone(out[i + 1]) || gone(out[i + 2])) out[i + 1] = out[i + 2] = out[i];
  return out;
}

const KINDS = { body: BODY, inside: INSIDE, rotor: ROTOR, glass: GLASS };
/** @param {any} o @param {any} vis @returns {'wheel'|keyof typeof KINDS} */
function kindOf(o, vis) {
  if (o.isInstancedMesh) return 'wheel';
  if (o.material.transparent) return 'glass';
  for (let x = o; x; x = x.parent) {
    if (x === vis.interior) return 'inside';
    for (const r of vis.rotors) if (r.node === x) return 'rotor';
  }
  return 'body';
}

/**
 * The versions of a part. A hull bent by damage keeps the choice of corners made while it was whole: only their places
 * and colours are read again.
 * @param {any} o  the part's mesh @param {any} vis  its vehicle's visual @returns {Levels}
 */
export function partLevels(o, vis) {
  const geo = o.geometry, ver = geo.attributes.position.version, had = byGeo.get(geo);
  if (had && had.ver === ver) return had.levels;
  if (had && had.lists) {
    const t0 = performance.now(), S = build(geo, geo.index ? had.lists : had.lists.map((l) => torn(geo, l))), levels = { geo: compact(S.geo, false), ranges: S.ranges };
    byGeo.set(geo, { ver, levels, lists: had.lists });
    LEVEL_STATS.ms += performance.now() - t0;
    return levels;
  }
  const t0 = performance.now(), kind = kindOf(o, vis), key = loading ? contentKey(geo, kind) : '';
  let L = byContent.get(key);
  if (!L) {
    if (kind === 'wheel') {
      const G = WHEEL.map(([seg, rings]) => plainWheel(geo, /** @type {number} */ (seg), /** @type {number[]} */ (rings))), ranges = [];
      let start = 0;
      for (const g of G) { ranges.push({ start, count: g.attributes.position.count }); start += g.attributes.position.count; }
      L = { levels: { geo: compact(mergeGeometries(G, false), false), ranges }, lists: null };
    } else {
      const lists = reduce(geo, KINDS[kind]), S = build(geo, lists);
      L = { levels: { geo: compact(S.geo, false), ranges: S.ranges }, lists };
    }
    if (loading) byContent.set(key, L); else { LEVEL_STATS.late++; LEVEL_STATS.ms += performance.now() - t0; }
  }
  byGeo.set(geo, { ver, ...L });
  return L.levels;
}

export { levelAt };
