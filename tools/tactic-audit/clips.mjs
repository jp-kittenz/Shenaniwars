// Cuts a stretch of a trace out for the picture: everyone in view, five times a second, with what they shot and what blew up.
import { NAMES } from './names.mjs';
export function clip(T, k, e, verdict, bucket) {
  const d = T.d, len = e.end - e.t, a = Math.max(0, e.t - 7), b = Math.min(T.end, e.end + 1), f0 = T.frame(a), f1 = T.frame(b), pts = [], squads = new Set(e.kind === 'q' ? [e.ref] : e.squads || []), v = e.kind === 'v' ? T.vSlot.get(e.ref) : -1;
  const named = /^([A-Z][A-Z \-']+):/.exec(e.why || ''), fl = e.kind === 'o' ? d.flags[e.flag] : named && d.flags.find((f) => f[0] === named[1]);
  if (e.kind === 'o') { const op = d.ev.ops.filter((o) => o[1] === e.team && o[2] === e.ref && Math.abs(o[0] - e.t) < 6)[0]; if (op) op[6].forEach((q) => squads.add(q)); }
  // What must be in the picture: the men it is about all through, the enemy nearest to them, the position fought for.
  for (let f = T.frame(e.t); f <= T.frame(e.end); f += 10) { const L = []; for (let i = 0; i < T.NM; i++) { const m = T.man(f, i); if (m && !m.seated && squads.has(m.squad) && T.team[i] === e.team) { pts.push([m.x, m.z]); L.push(m); } } if (v >= 0) { const o = T.veh(f, v); if (o) { pts.push([o.x, o.z]); L.push(o); } } if (L.length && f === T.frame(e.t) && e.kind === 'q') { const en = []; for (let i = 0; i < T.NM; i++) { const m = T.man(f, i); if (m && T.team[i] !== e.team) en.push([Math.hypot(m.x - L[0].x, m.z - L[0].z), m.x, m.z]); } en.sort((p, q) => p[0] - q[0]); for (const p of en.slice(0, 3)) if (p[0] < 130) pts.push([p[1], p[2]]); } }
  if (fl) pts.push([fl[1], fl[2]]); if (e.at) pts.push(e.at); if (fl && e.kind === 't' && !squads.size) pts.push([fl[1] - 150, fl[2] - 150], [fl[1] + 150, fl[2] + 150]);
  if (e.kind === 't' && !pts.length) for (const f of d.flags) if (!f[3] || k >= 18) pts.push([f[1], f[2]]);
  if (!pts.length) pts.push([0, 0]);
  const S = (i) => pts.map((p) => p[i]).sort((p, q) => p - q), q = (L, p) => L[Math.floor((L.length - 1) * p)], X = S(0), Z = S(1), cut = e.kind === 'q' ? 0.08 : 0, x0 = q(X, cut), x1 = q(X, 1 - cut), z0 = q(Z, cut), z1 = q(Z, 1 - cut), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, R = Math.max(38, (x1 - x0) / 2 / 1.25 + 14, (z1 - z0) / 2 + 14), W = R * 1.25;
  // (long scenes at half the rate: they are watched from high up)
  const step = len > 30 ? 2 : 1, sum = (f, fn) => { let n = 0; for (let j = 0; j < step; j++) { const o = f + j <= f1 && fn(f + j); if (o) n += o; } return n; };
  const inn = (x, z, pad = 25) => Math.abs(x - cx) < W + pad && Math.abs(z - cz) < R + pad, r1 = (x) => Math.round(x * 10) / 10;
  const men = [], veh = [];
  for (let i = 0; i < T.NM; i++) { let any = false; const L = []; for (let f = f0; f <= f1; f += step) { const m = T.man(f, i); if (!m || m.seated || !inn(m.x, m.z)) { L.push(0); continue; } any = true; L.push([r1(m.x), r1(m.z), Math.round(m.yaw * 100) / 100, sum(f, (j) => T.man(j, i)?.shots), m.out ? 1 : 0, m.goal ? r1(m.gx) : 0, m.goal ? r1(m.gz) : 0, m.goal ? 1 : 0, Math.round(m.supp * 100), squads.has(m.squad) && T.team[i] === e.team ? 1 : 0]); } if (any) men.push({ i: d.men[i][0], t: T.team[i], f: L }); }
  for (let i = 0; i < T.NV; i++) { let any = false; const L = []; for (let f = f0; f <= f1; f += step) { const o = T.veh(f, i); if (!o || !inn(o.x, o.z)) { L.push(0); continue; } any = true; L.push([r1(o.x), r1(o.z), Math.round(o.yaw * 100) / 100, Math.round(o.gun * 100) / 100, o.manned ? 1 : 0, o.riders, sum(f, (j) => T.veh(j, i)?.heavy), sum(f, (j) => T.veh(j, i)?.light), r1(o.gx), r1(o.gz), o.air ? 1 : 0]); } if (any) veh.push({ t: L.find((o) => o) && T.veh(f0, i)?.manned ? T.veh(f0, i).team : d.vehicles[i][5], w: d.vehicles[i][3], l: d.vehicles[i][4], n: d.vehicles[i][7], me: i === v ? 1 : 0, f: L }); }
  // The nearest enemy of the middle of the squad (or the vehicle), second by second: an arrow at the edge when he is out of the picture.
  const foe = []; if (e.kind === 'q' || v >= 0) for (let t = 0; t <= len; t++) { const f = T.frame(e.t + t); let x = 0, z = 0, n = 0; if (v >= 0) { const o = T.veh(f, v); if (o) { x = o.x; z = o.z; n = 1; } } else for (let i = 0; i < T.NM; i++) { const m = T.man(f, i); if (m && m.squad === e.ref && T.team[i] === e.team && !m.out) { x += m.x; z += m.z; n++; } } let b1 = null, d1 = 1e9; if (n) for (let i = 0; i < T.NM; i++) { const m = T.man(f, i); if (!m || m.out || T.team[i] === e.team) continue; const d = Math.hypot(m.x - x / n, m.z - z / n); if (d < d1) { d1 = d; b1 = m; } } foe.push(b1 && d1 < 900 ? [r1(b1.x), r1(b1.z), Math.round(d1)] : 0); }
  let own = []; for (const o of d.ev.flags) { if (o[0] > e.t && own.length) break; own = o.slice(1); }
  return {
    k, name: NAMES[k], bucket, run: T.name, t0: e.t, a, len, every: d.every * step, team: e.team, who: e.kind === 'q' ? `squad ${e.ref}` : e.kind === 'v' ? d.vehicles[v][7] : e.kind === 'o' ? `operation ${e.ref}` : 'whole side', view: [r1(cx), r1(cz), r1(W), r1(R)], ...verdict,
    foe, men, veh, buildings: d.buildings.filter((o) => inn(o[0], o[1], 30)), cover: d.cover.filter((o) => inn(...o, 5)), flags: d.flags.map((f, i) => [...f, own[i]]).filter((f) => inn(f[1], f[2], 60)),
    mines: T.mines.filter((m) => inn(m[0], m[1], 0)), trench: T.trench.filter((s) => inn(s[0], s[1], 10)),
    blasts: d.ev.blasts.filter((o) => o[0] >= a - 3 && o[0] <= b && inn(o[1], o[2])).map((o) => [o[0], o[1], o[2], o[3], /^(veh|air)/.test(o[5]) ? 1 : 0]), smokes: d.ev.smokes.filter((o) => o[0] + o[4] >= a && o[0] <= b && inn(o[1], o[2])),
  };
}
