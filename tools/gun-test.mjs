/**
 * Guns and attachments, without a browser (node tools/gun-test.mjs [--table]):
 *  1. the line of sight: from the eye point of every weapon, with its issued sight and with every other it takes (and
 *     at least one iron sight, one red dot and one telescopic one), nothing of the gun is in the way;
 *  2. swapping: whatever goes in a socket replaces what was there, nothing left over, nothing twice, the rest as it was;
 *  3. the anchors follow from the sockets alone; the parts are sound; the soldiers' guns cost no more than before.
 */
import { WEAPON_MODELS, gunWith } from '../src/entities/models/weapon-models.js';
import { attachmentParts } from '../src/entities/models/gun-attachments.js';
import { ARSENAL } from '../src/weapons/arsenal-data.js';
import { ATTACHMENTS, DEFAULT_ATTACHMENTS, SOCKETS, fits, mounted, validSwaps, foregrip } from '../src/weapons/attachments-data.js';

/** Triangles of all weapons on soldiers before the guns were redesigned: [near, far]. */
const BEFORE = [12620, 6596];
const table = process.argv.includes('--table');
let failed = 0;
const check = (ok, msg) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); };

/** All triangles of a built gun in gun space (the magazine in its well), with the part each belongs to. */
function tris(m, lod = -1) {
  const g = m.build(lod), out = [];
  for (const [list, off] of [[g.body, [0, 0, 0]], [g.mag, m.magWell]]) {
    for (const [i, p] of list.entries()) { const a = p.attributes.position.array; for (let k = 0; k < a.length; k += 9) { const t = new Float64Array(9); for (let j = 0; j < 9; j++) t[j] = a[k + j] + off[j % 3]; out.push([t, `${p.userData.slot || (off === m.magWell ? 'mag' : 'gun')} ${i}`]); } }
  }
  return out;
}

/** The first thing a ray from `o` along `d` meets (either side of a face counts). */
function cast(T, o, d) {
  let best = null, bt = Infinity;
  for (const [t, name] of T) {
    const e1x = t[3] - t[0], e1y = t[4] - t[1], e1z = t[5] - t[2], e2x = t[6] - t[0], e2y = t[7] - t[1], e2z = t[8] - t[2];
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-14) continue;
    const sx = o[0] - t[0], sy = o[1] - t[1], sz = o[2] - t[2], u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const s = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (s > 0.004 && s < bt) { bt = s; best = `${name} at ${s.toFixed(3)} m`; }
  }
  return best;
}

/** Half-angle (degrees) of the clear view round the line of sight. */
function window_(T, o) {
  let clear = 0;
  for (let a = 0.25; a <= 6; a += 0.25) { const r = Math.tan(a * Math.PI / 180); for (let i = 0; i < 12; i++) { const q = i / 12 * Math.PI * 2; if (cast(T, o, [Math.cos(q) * r, Math.sin(q) * r, 1])) return clear; } clear = a; }
  return clear;
}

// ---- 1: every weapon with every sight
{
  let pairs = 0, blocked = [], tight = [], miss = []; const open = {};
  for (const id in DEFAULT_ATTACHMENTS) {
    const cat = ARSENAL[id].cat, list = new Set(fits(id, cat, 'optic'));
    for (const o of ['iron_flip', 'rds_micro', 'scope']) list.add(o);
    for (const o of list) {
      const m = gunWith(id, { optic: o }), T = tris(m), e = m.sight; pairs++;
      const S = m.sockets.optic, A = ATTACHMENTS.optic[o].ads;
      if (Math.hypot(S[0] + A[0] - e[0], S[1] + A[1] - e[1], S[2] + A[2] - e[2]) > 1e-9) miss.push(`${id}/${o}`);
      // the line itself, and a pencil of rays 0.3 mm round its upper half
      const hit = cast(T, e, [0, 0, 1]) || cast(T, [e[0] + 0.0003, e[1], e[2]], [0, 0, 1]) || cast(T, [e[0] - 0.0003, e[1], e[2]], [0, 0, 1]) || cast(T, [e[0], e[1] + 0.0003, e[2]], [0, 0, 1]);
      if (hit) blocked.push(`${id}/${o}: ${hit}`);
      if (!o.startsWith('iron')) { const w = window_(T, e); (open[o] ||= []).push(w); if (w < 1.5) tight.push(`${id}/${o} ${w}°`); }
    }
  }
  check(!blocked.length, `line of sight clear on ${pairs} weapon and sight pairs${blocked.length ? `; blocked ${blocked.length}: ${blocked.slice(0, 12).join(', ')}` : ''}`);
  check(!tight.length, `clear view round it (half-angle): ${Object.entries(open).map(([k, v]) => `${k} ${Math.min(...v)}–${Math.max(...v)}°`).join(', ')}${tight.length ? `; tight: ${tight.slice(0, 10).join(', ')}` : ''}`);
  check(!miss.length, 'the eye point is the socket plus the sight\'s own offset, on all of them');
}

// ---- 2: swaps
const sig = (p) => { const a = p.attributes.position.array; let h = a.length; for (let i = 0; i < a.length; i++) h = (Math.imul(h, 31) + Math.round(a[i] * 1e6)) | 0; return h; };
const bySlot = (m) => { const g = m.build(-1), out = { gun: [], mag: g.mag.map(sig) }; for (const p of g.body) (out[p.userData.slot || 'gun'] ||= []).push(sig(p)); return out; };
{
  let n = 0; const bad = [];
  for (const id in DEFAULT_ATTACHMENTS) {
    const issue = WEAPON_MODELS[id], A = bySlot(issue), cat = ARSENAL[id].cat;
    for (const slot of SOCKETS) {
      for (const k of fits(id, cat, slot, ARSENAL[id].att)) {
        if (k === DEFAULT_ATTACHMENTS[id][slot]) continue;
        const m = gunWith(id, { [slot]: k }), B = bySlot(m); n++;
        // (two attachments may share a shape, scope rings say: what is there must be the new one's parts and only those)
        const only = String((slot === 'mag' ? m.magazine(2, k) : attachmentParts(slot, k, 2, m)).map(sig));
        if (String(B[slot] || '') !== only) bad.push(`${id} ${slot} ${k}: more or less there than the ${k} itself`);
        if (slot === 'optic' && String(B.optic) === String(A.optic)) bad.push(`${id}: still the ${DEFAULT_ATTACHMENTS[id].optic}`);
        for (const o of new Set([...Object.keys(A), ...Object.keys(B)])) if (o !== slot && String(A[o] || '') !== String(B[o] || '')) bad.push(`${id} ${slot} ${k}: changed ${o}`);
        for (const o in B) if (new Set(B[o]).size !== B[o].length) bad.push(`${id} ${slot} ${k}: a part of ${o} twice`);
        if (k !== 'none' && slot !== 'mag' && !(B[slot] || []).length) bad.push(`${id} ${slot} ${k}: nothing mounted`);
        if (k === 'none' && slot !== 'muzzle' && (B[slot] || []).length) bad.push(`${id} ${slot}: not empty`);
      }
    }
  }
  check(!bad.length, `${n} swaps replace the issued part, nothing left over or doubled, the rest unchanged${bad.length ? `: ${bad.length} wrong: ${bad.slice(0, 40).join(', ')}` : ''}`);
  const three = gunWith('sm4e1', { optic: 'scope', muzzle: 'sup', under: 'none' }), C = bySlot(three), D = bySlot(WEAPON_MODELS.sm4e1);
  check(!C.under && C.optic.every((s) => !D.optic.includes(s)) && C.muzzle.every((s) => !D.muzzle.includes(s)) && String(C.gun) === String(D.gun), 'SM4E1 with a scope, a suppressor and no foregrip: red dot, birdcage and foregrip gone, the rifle itself the same');
  check(validSwaps({ sm4e1: { optic: 'nonsense', muzzle: 'sup' }, sm17: { under: 'vfg' }, nothing: { optic: 'holo' } }, ARSENAL).sm4e1.muzzle === 'sup' && Object.keys(validSwaps({ sm17: { under: 'vfg' }, shovel: { optic: 'holo' } }, ARSENAL)).length === 0, 'saved swaps that do not fit are dropped');
  check(foregrip('sm4e1', { under: 'afg' }).afg === 1 && !foregrip('sm4e1', { under: 'afg' }).vfg && !foregrip('sm4e1', { under: 'none' }).vfg, 'the foregrip holds go with the foregrip that is mounted');
}

// ---- 3: anchors, soundness, cost
{
  const bad = [], sum = [0, 0]; let hand = 0, max = 0;
  for (const id in ARSENAL) {
    const m = WEAPON_MODELS[id], row = [];
    for (const k of ['grip', 'support', 'magWell', 'magGrab', 'charge', 'sight', 'muzzle', 'butt', 'hold', 'holdFP']) if (!m[k] || m[k].length !== 3 || m[k].some((v) => !Number.isFinite(v))) bad.push(`${id} ${k}`);
    for (const lod of [-1, 0, 1]) {
      const g = m.build(lod); let n = 0;
      for (const p of [...g.body, ...g.mag]) {
        const a = p.attributes.position.array, c = p.attributes.color.array; n += a.length / 9;
        if (a.some((v) => !Number.isFinite(v)) || c.some((v) => !(v >= 0 && v <= 1.5))) bad.push(`${id} ${lod}: bad numbers`);
        if (p.attributes.normal.count !== p.attributes.position.count) bad.push(`${id} ${lod}: normals`);
      }
      row.push(n); if (lod >= 0) sum[lod] += n; else { hand += n; max = Math.max(max, n); }
    }
    if (table) { const d = mounted(id, null); console.log(`      ${ARSENAL[id].name.padEnd(18)} ${ARSENAL[id].cat.padEnd(9)} ${d ? SOCKETS.map((s) => ATTACHMENTS[s][d[s]].name).join(' | ') : 'no sockets'}  · hand ${row[0]} near ${row[1]} far ${row[2]}`); }
  }
  check(!bad.length, `anchors and parts sound on ${Object.keys(ARSENAL).length} weapons and tools${bad.length ? `: ${bad.slice(0, 40).join(', ')}` : ''}`);
  check(sum[0] <= BEFORE[0] * 1.02 && sum[1] <= BEFORE[1], `on soldiers: near ${sum[0]} triangles for all of them (before ${BEFORE[0]}), far ${sum[1]} (before ${BEFORE[1]})`);
  check(max < 8000, `in hand: ${Math.round(hand / Object.keys(ARSENAL).length)} triangles on average, ${max} at most`);
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
