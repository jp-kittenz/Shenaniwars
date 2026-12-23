// The 25 checks. Each looks at a stretch of the battle and asks one thing of it: does what happens on the ground have the
// shape of this tactic? They see positions, speeds, facings, shots, blasts and smoke, never what the game says it is doing.
// Each returns { ok, score (0..1 or so: how much of it was there), why }. The thresholds lean to the generous side.
const secs = (a, b) => { const o = []; for (let t = Math.ceil(a); t <= b; t++) o.push(t); return o; };
const mid = (L) => (L.length ? [L.reduce((s, m) => s + m.x, 0) / L.length, L.reduce((s, m) => s + m.z, 0) / L.length] : null);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const part = (...a) => a.reduce((s, v) => s + Math.min(1, Math.max(0, v)), 0) / a.length;
const res = (ok, score, why, squads) => ({ ok, score: Math.round(Math.min(ok ? 1 : 0.95, score) * 100) / 100, why, ...(squads ? { squads } : {}) });   // (squads: who the picture is about)
const none = (why) => res(false, 0, why);
/** The squad's fit men at second t. */
const of = (T, q, t) => body(T.foot(t).filter((m) => m.squad === q));
/**
 * With AUDIT_BODY=1 a squad is judged by its main body: a man more than 150 m from the largest group of his mates is left
 * out, so that one left behind two kilometres off does not decide where the squad stands. Off by default (as in batch 1).
 */
const BODY = typeof process !== 'undefined' && process.env.AUDIT_BODY === '1';
function body(L) {
  if (!BODY || L.length < 3) return L;
  let c = L[0], n = 0; for (const a of L) { const k = L.reduce((s, m) => s + (Math.hypot(m.x - a.x, m.z - a.z) < 60 ? 1 : 0), 0); if (k > n) { n = k; c = a; } }
  return L.filter((m) => Math.hypot(m.x - c.x, m.z - c.z) < 150);
}
/** Where the enemy is, seen from p: the middle of the men of the other side within r of him (weighted to the nearest). */
function enemyFrom(T, p, team, t, r = 300) {
  let x = 0, z = 0, w = 0, near = 1e9; for (const m of T.foot(t)) if (m.t !== team) { const d = Math.hypot(m.x - p[0], m.z - p[1]); if (d < r) { const k = 1 / (20 + d); x += m.x * k; z += m.z * k; w += k; near = Math.min(near, d); } }
  return w ? { x: x / w, z: z / w, near } : null;
}
/**
 * The men of squad q on their feet all the way from a to b, as they stood then and as they stand now. Only they say how far
 * the squad has moved: a man who falls, or falls and comes back at the base, would shift its middle without a step taken.
 */
function same(T, q, a, b) {
  const t0 = Math.ceil(a), t1 = Math.floor(b), L = new Map(of(T, q, t0).map((m) => [m.i, m])), last = new Map(L);
  for (let t = t0 + 1; t <= t1; t++) { const now = new Map(of(T, q, t).map((m) => [m.i, m])); for (const i of [...last.keys()]) { const m = now.get(i), p = last.get(i); if (!m || Math.hypot(m.x - p.x, m.z - p.z) > 12) last.delete(i); else last.set(i, m); } }
  const I = [...last.keys()]; return { n: I.length, from: I.map((i) => L.get(i)), to: I.map((i) => last.get(i)) };
}
/** Squads of a side at t: middle, number of men, rounds this second. */
function groups(T, team, t) {
  const by = new Map(); for (const m of T.foot(t)) if (m.t === team && m.squad >= 0) { if (!by.has(m.squad)) by.set(m.squad, []); by.get(m.squad).push(m); }
  const o = []; for (const [q, M] of by) { const L = body(M); if (L.length < 2) continue; const c = mid(L); o.push({ q, x: c[0], z: c[1], n: L.length, fire: L.reduce((s, m) => s + m.n, 0) }); } return o;
}
/** What each squad of a side did over [a, b]: where from, where to, seconds with fire. */
function moves(T, team, a, b) {
  const fire = new Map(), g1 = groups(T, team, Math.floor(b));
  for (const t of secs(a, b)) for (const g of groups(T, team, t)) if (g.fire) fire.set(g.q, (fire.get(g.q) || 0) + 1);
  const o = []; for (const g of g1) { const K = same(T, g.q, a, b); if (K.n < 2) continue; const p = mid(K.from), c = mid(K.to); o.push({ ...g, x: c[0], z: c[1], x0: p[0], z0: p[1], fs: fire.get(g.q) || 0 }); } return o;
}
/** The side's way forward: from its own base to the enemy's. */
export function axis(T, team) { const b = T.d.flags.filter((f) => f[3]), u = [b[1][1] - b[0][1], b[1][2] - b[0][2]], l = Math.hypot(...u), s = team ? -1 : 1; return [u[0] / l * s, u[1] / l * s]; }
const owners = (T, t) => { let o = null; for (const e of T.d.ev.flags) { if (e[0] > t && o) break; o = e.slice(1); } return o || []; };

/** Squads working on one target from different sides: closing on it, or near it and firing. */
function converge(T, team, a, b, f) {
  const c = [T.d.flags[f][1], T.d.flags[f][2]], out = [];
  for (const m of moves(T, team, a, b)) {
    const d0 = dist([m.x0, m.z0], c), d1 = dist([m.x, m.z], c); if (Math.min(d0, d1) > 260 || d0 < 25) continue;
    const closing = d0 - d1; if (closing >= 15 || (d1 < 150 && m.fs >= 3)) out.push({ ...m, closing, brg: Math.atan2(m.x0 - c[0], m.z0 - c[1]) });
  }
  return out;
}
const apart = (p, q) => { const d = Math.abs(p - q) % (2 * Math.PI); return (d > Math.PI ? 2 * Math.PI - d : d) * 57.3; };
const bestFlag = (T, team, a, b, fn) => {
  const own = owners(T, a); let best = none('no enemy-held or neutral position under attack');
  for (let f = 0; f < T.d.flags.length; f++) { if (own[f] === team) continue; const r = fn(converge(T, team, a, b, f), f); if (r && (r.ok > best.ok || (r.ok === best.ok && r.score > best.score))) best = r; }
  return best;
};

export const CHECKS = [
  // 0 Bounding overwatch: some move while others lie still and fire, then the parts are exchanged, and ground is gained.
  { win: 20, rule: 'base of fire (still, firing) covers a moving element; roles swap; ≥5 m gained', fn(T, e, a, b) {
    const M = [], F = []; let both = 0, still = 0;
    for (const t of secs(a, b)) { const L = of(T, e.ref, t), mv = L.filter((m) => m.v > 1), st = L.filter((m) => m.v < 0.4 && m.n > 0); if (mv.length >= 2 && L.filter((m) => m.v < 0.4).length >= 2) still++; if (mv.length >= 1 && st.length >= 1 && mv.length + st.length >= 3) { both++; M.push([t, mv.map((m) => m.i)]); F.push([t, st.map((m) => m.i)]); } }
    let ab = 0, ba = 0; for (const [t, L] of M) for (const [u, K] of F) for (const i of L) if (K.includes(i)) { if (u > t) ab = 1; else if (u < t) ba = 1; }
    const K = same(T, e.ref, a, b); if (K.n < 2) return none('fewer than two men left standing');
    const c0 = mid(K.from), en = enemyFrom(T, c0, e.team, Math.ceil(a)), c1 = mid(K.to), gain = en ? dist(c0, [en.x, en.z]) - dist(c1, [en.x, en.z]) : dist(c0, c1), swap = ab && ba;
    return res(both >= 4 && !!swap && gain >= 5, part(both / 4, swap ? 1 : 0, gain / 5), `covered movement ${both} s, roles swapped: ${swap ? 'yes' : 'no'}, ground gained ${gain.toFixed(0)} m, part moving and part still (fire or not) ${still} s`);
  } },
  // 1 Marching fire: several men walk forward shooting as they go.
  { win: 20, rule: '≥2 men advance >1 m/s while firing forward for ≥3 s', fn(T, e, a, b) {
    let n = 0, top = 0; for (const t of secs(a, b)) { const k = of(T, e.ref, t).filter((m) => m.v > 1 && m.n > 0 && (m.vx * Math.sin(m.yaw) + m.vz * Math.cos(m.yaw)) / m.v > 0.7).length; if (k >= 2) n++; top = Math.max(top, k); }
    return res(n >= 3, part(n / 3, top / 2), `${n} s with ≥2 men firing on the move (most at once ${top})`);
  } },
  // 2 Center peel: backward past each other, facing and firing at the enemy.
  { win: 20, rule: '≥8 m withdrawn from the enemy, ≥4 s of fire toward him, movers covered by men firing', fn(T, e, a, b) {
    const K = same(T, e.ref, a, b); if (K.n < 2) return none('fewer than two men left standing');
    const c = mid(K.from), en = enemyFrom(T, c, e.team, Math.ceil(a)); if (!en) return none('no enemy within 300 m');
    const back = dist(mid(K.to), [en.x, en.z]) - dist(c, [en.x, en.z]); let fire = 0, cover = 0;
    for (const t of secs(a, b)) { const L = of(T, e.ref, t), face = (m) => { const d = Math.hypot(en.x - m.x, en.z - m.z); return (Math.sin(m.yaw) * (en.x - m.x) + Math.cos(m.yaw) * (en.z - m.z)) / d > 0.5; }, away = (m) => m.v > 1 && (m.vx * (m.x - en.x) + m.vz * (m.z - en.z)) > 0, s = L.filter((m) => m.n > 0 && face(m)); if (s.length) fire++; if (L.some((m) => away(m) && s.some((o) => o !== m))) cover++; }
    return res(back >= 8 && fire >= 4 && cover >= 3, part(back / 8, fire / 4, cover / 3), `withdrew ${back.toFixed(0)} m, fire toward the enemy ${fire} s, covered withdrawal ${cover} s`);
  } },
  // 3 Reconnaissance by fire: rounds into suspected cover with nobody in sight.
  { win: 20, rule: '≥3 rounds fired by a man with no enemy in sight', fn(T, e, a, b) { let n = 0; const who = new Map(); for (const t of secs(a, b)) for (const m of of(T, e.ref, t)) if (m.blind) who.set(m.i, (who.get(m.i) || 0) + m.blind); n = Math.max(0, ...who.values()); return res(n >= 3, n / 3, `${n} rounds by one man at no visible enemy`); } },
  // 4 Tank desant: men on (or tight beside) a rolling hull, then off it to fight.
  { win: 0, pad: 10, rule: '≥2 men on or within 12 m of the hull for ≥30 m of travel, then dismount beside it', fn(T, e, a, b) {
    const v = T.vSlot.get(e.ref); let ride = 0, most = 0, p = null, had = false, off = 0;
    for (const t of secs(a, b)) { const o = T.veh(T.frame(t), v); if (!o) break; const near = T.foot(t).filter((m) => m.t === e.team && Math.hypot(m.x - o.x, m.z - o.z) < 12), n = o.riders + near.length; if (p) { const d = Math.hypot(o.x - p.x, o.z - p.z); if (n >= 2 && o.riders && d > 0.3 && d < 40) ride += d; } if (o.riders) had = true; else if (had && p && p.riders) off = Math.max(off, near.length); most = Math.max(most, o.riders); p = o; }
    return res(ride >= 30 && off >= 1, part(ride / 30, off ? 1 : 0, most / 2), `${ride.toFixed(0)} m with ≥2 men on or beside the hull, most riders ${most}, dismounted: ${off ? 'yes' : 'no'}`);
  } },
  // 5 Shoot and scoot: heavy fire, then away from where it came from.
  { win: 0, pre: 25, pad: 20, rule: 'main-armament fire, then ≥15 m displacement within 20 s', fn(T, e, a, b) {
    const v = T.vSlot.get(e.ref); let last = -1, n = 0, go = 0, p0 = null;
    for (let f = T.frame(a); f <= T.frame(b); f++) { const o = T.veh(f, v); if (!o) break; if (o.heavy || o.light > 1) { n += o.heavy + o.light; last = f; p0 = o; } else if (last >= 0 && (f - last) * T.d.every <= 20) go = Math.max(go, Math.hypot(o.x - p0.x, o.z - p0.z)); }
    return res(n > 0 && go >= 15, part(n, go / 15), `${n} rounds, then moved ${go.toFixed(0)} m within 20 s`);
  } },
  // 6 Trench raid: attackers in an enemy trench, fighting.
  { win: 20, rule: '≥2 attackers within 3 m of an enemy trench while firing', fn(T, e, a, b) {
    const L = T.trench.filter((s) => s[4] !== e.team), to = (m) => { let d = 1e9; for (const [x0, z0, x1, z1] of L) { const u = x1 - x0, w = z1 - z0, k = Math.max(0, Math.min(1, ((m.x - x0) * u + (m.z - z0) * w) / (u * u + w * w || 1))); d = Math.min(d, Math.hypot(m.x - x0 - u * k, m.z - z0 - w * k)); } return d; };
    let near = 1e9, n = 0; const inn = new Set(); for (const t of secs(a, b)) for (const m of of(T, e.ref, t)) { const d = to(m); near = Math.min(near, d); if (d < 3) { inn.add(m.i); if (m.n) n++; } }
    return res(inn.size >= 2 && n >= 1, part(inn.size / 2, n, 20 / Math.max(20, near)), `${inn.size} men reached the trench line (nearest ${near.toFixed(0)} m), fire in it ${n} s`);
  } },
  // 7 SOSRA: suppress, obscure, secure, reduce, assault, in that order.
  { win: 0, pre: 20, pad: 75, rule: 'enemy suppressed → smoke at the field → blasts on the mines → ≥3 men past it, in that order', fn(T, e, a, b) {
    const s = T.ev('smokes', a, b).filter((k) => k[3] === 14 && k[4] === 30)[0], fl = T.d.flags[e.flag], c = [fl[1], fl[2]]; if (!s) return none('no smoke screen');
    const F = [2 * s[1] - c[0], 2 * s[2] - c[1]], mines = T.mines.filter((m) => Math.hypot(m[0] - F[0], m[1] - F[1]) < 40), hit = T.ev('blasts', s[0], b).filter((k) => mines.some((m) => Math.hypot(m[0] - k[1], m[1] - k[2]) < k[3] + 4))[0];
    let sup = 0; for (const t of secs(a, hit ? hit[0] : b)) if (T.foot(t).filter((m) => m.t !== e.team && m.supp > 0.3 && Math.hypot(m.x - F[0], m.z - F[1]) < 200).length >= 2) sup++;
    const d0 = dist(F, c), past = new Set(), was = new Set(); for (const t of secs(a, b)) for (const m of T.foot(t)) if (m.t === e.team) { const d = Math.hypot(m.x - c[0], m.z - c[1]); if (d > d0 + 5) was.add(m.i); else if (hit && t > hit[0] && was.has(m.i) && d < d0 - 8 && Math.hypot(m.x - F[0], m.z - F[1]) < 60) past.add(m.i); }
    return res(sup >= 3 && !!hit && past.size >= 3, part(sup / 3, 1, hit ? 1 : 0, past.size / 3), `suppression ${sup} s, smoke yes, blasts on the field: ${hit ? `yes (+${(hit[0] - s[0]).toFixed(0)} s)` : 'no'}, men past it ${past.size}`);
  } },
  // 8 Creeping barrage: a line of shell bursts that walks forward ahead of the infantry.
  { win: 0, gap: 45, pre: 5, pad: 40, rule: '≥3 impact times walking ≥40 m toward the objective, none within 30 m of own men, infantry ≥20 m behind it', fn(T, e, a, b) {
    const fl = T.d.flags[e.flag], c = [fl[1], fl[2]], sq = groups(T, e.team, Math.ceil(a)).filter((g) => dist([g.x, g.z], c) < 420 && dist([g.x, g.z], c) > 60).sort((p, q) => dist([p.x, p.z], c) - dist([q.x, q.z], c))[0]; if (!sq) return none('no infantry on the way');
    const l = dist([sq.x, sq.z], c), u = [(c[0] - sq.x) / l, (c[1] - sq.z) / l], H = [];
    for (const k of T.ev('blasts', a, b)) { if (k[4] !== e.team || !/^veh:/.test(k[5]) || k[3] < 5) continue; const x = k[1] - sq.x, z = k[2] - sq.z, along = x * u[0] + z * u[1], off = Math.abs(x * u[1] - z * u[0]); if (off < 90 && along > -40 && along < l + 60) H.push([k[0], along, Math.min(1e3, ...T.foot(Math.round(k[0])).filter((m) => m.t === e.team).map((m) => Math.hypot(m.x - k[1], m.z - k[2])))]); }
    const at = []; for (const h of H) { const p = at[at.length - 1]; if (p && h[0] - p.t0 < 6) { p.s.push(h[1]); } else at.push({ t0: h[0], s: [h[1]] }); }
    const med = at.map((p) => p.s.sort((x, y) => x - y)[p.s.length >> 1]), walk = med.length > 1 ? med[med.length - 1] - med[0] : 0, near = H.length ? Math.min(...H.map((h) => h[2])) : 0, m = moves(T, e.team, a, b).find((g) => g.q === sq.q), adv = m ? l - dist([m.x, m.z], c) : 0;
    return res(at.length >= 3 && walk >= 40 && near >= 30 && adv >= 20, part(at.length / 3, walk / 40, near / 30, adv / 20), `${at.length} salvos in the lane, walked ${walk.toFixed(0)} m, nearest to own men ${near.toFixed(0)} m, infantry advanced ${adv.toFixed(0)} m`);
  } },
  // 9 Single envelopment: one group fixes or presses, another comes in from the side.
  { win: 40, side: 1, rule: 'two groups pressing one target from bearings 45–110° apart', fn: (T, e, a, b) => bestFlag(T, e.team, a, b, (L, f) => { let s = 0; for (const p of L) for (const q of L) s = Math.max(s, apart(p.brg, q.brg)); const mv = L.filter((g) => g.closing >= 15).length; return res(L.length >= 2 && s >= 45 && s <= 110 && mv >= 1, part(L.length / 2, s > 110 ? 0.5 : s / 45, mv), `${T.d.flags[f][0]}: ${L.length} groups pressing, ${s.toFixed(0)}° apart`, L.map((g) => g.q)); }) },
  // 10 Pincer: two groups closing from opposite sides.
  { win: 40, side: 1, rule: 'two groups both closing ≥15 m on one target from ≥110° apart', fn: (T, e, a, b) => bestFlag(T, e.team, a, b, (L, f) => { const M = L.filter((g) => g.closing >= 15); let s = 0; for (const p of M) for (const q of M) s = Math.max(s, apart(p.brg, q.brg)); return res(M.length >= 2 && s >= 110, part(M.length / 2, s / 110), `${T.d.flags[f][0]}: ${M.length} groups closing, ${s.toFixed(0)}° apart`, M.map((g) => g.q)); }) },
  // 11 Oblique order: a heavy wing goes forward, the light one is held back.
  { win: 60, side: 1, rule: '≥70 % of the attackers on one wing, and that wing ≥40 m ahead of the other', fn(T, e, a, b) {
    const u = axis(T, e.team), G = moves(T, e.team, a, b).filter((g) => (g.x - g.x0) * u[0] + (g.z - g.z0) * u[1] > 15 || g.fs >= 3); if (G.length < 3) return none(`${G.length} attacking squads`);
    const lat = (g) => g.x * u[1] - g.z * u[0], fwd = (g) => g.x * u[0] + g.z * u[1], S = G.map(lat).sort((x, y) => x - y), m = (S[0] + S[S.length - 1]) / 2, w = (L) => L.reduce((s, g) => s + g.n, 0), L = G.filter((g) => lat(g) < m), R = G.filter((g) => lat(g) >= m), h = w(L) > w(R) ? L : R, o = h === L ? R : L, sh = w(h) / (w(L) + w(R)), av = (K) => K.reduce((s, g) => s + fwd(g) * g.n, 0) / w(K), lead = o.length ? av(h) - av(o) : 0;
    return res(sh >= 0.7 && o.length > 0 && lead >= 40, part(sh / 0.7, lead / 40), `heavy wing ${(sh * 100).toFixed(0)} % of ${w(G)} men, ${lead.toFixed(0)} m ahead of the other`, G.map((g) => g.q));
  } },
  // 12 Inverted wedge: two up, one back between them.
  { win: 60, side: 1, rule: 'two attacking groups forward, a third ≥25 m behind and between them', fn(T, e, a, b) {
    const u = axis(T, e.team), G = moves(T, e.team, a, b).map((g) => ({ ...g, s: g.x * u[1] - g.z * u[0], f: g.x * u[0] + g.z * u[1], go: (g.x - g.x0) * u[0] + (g.z - g.z0) * u[1] > 15 || g.fs >= 3 })); let best = none('no two attacking groups abreast');
    for (const p of G) if (p.go) for (const q of G) if (q.go && q.s - p.s > 40 && q.s - p.s < 700 && Math.abs(p.f - q.f) < 150) for (const c of G) { const bk = Math.min(p.f, q.f) - c.f; if (c.s > p.s + 10 && c.s < q.s - 10 && bk >= 25 && bk < 300) return res(true, 1, `wings ${(q.s - p.s).toFixed(0)} m apart, centre ${bk.toFixed(0)} m behind`, [p.q, q.q, c.q]); best = res(false, 0.6, 'two groups abreast, no third behind and between them', [p.q, q.q]); }
    return best;
  } },
  // 13 Defeat in detail: local mass against a part of the enemy.
  { win: 40, side: 1, rule: '≥2.5 : 1 within 150 m of a defended target, with fire', fn(T, e, a, b) {
    const own = owners(T, a); let best = none('no attackers within 150 m of a defended target');
    T.d.flags.forEach((fl, f) => { if (own[f] === e.team) return; let us = 0, th = 0, n = 0, s = 0; for (const t of secs(a, b)) { if (t % 4) continue; let x = 0, y = 0; for (const m of T.foot(t)) if (Math.hypot(m.x - fl[1], m.z - fl[2]) < 150) { if (m.t === e.team) { x++; s += m.n; } else y++; } if (y >= 2) { us += x; th += y; n++; } } if (n < 3 || !us) return; const k = us / th, r = res(k >= 2.5 && s > 0, k / 2.5, `${fl[0]}: ${(us / n).toFixed(0)} against ${(th / n).toFixed(0)} within 150 m (${k.toFixed(1)} : 1)`); if (r.score > best.score || r.ok > best.ok) best = r; });
    return best;
  } },
  // 14 Swarming: many small groups from all sides at once.
  { win: 40, side: 1, rule: '≥4 squads from ≥3 sectors (60°) pressing one target, ≥3 of them firing', fn: (T, e, a, b) => bestFlag(T, e.team, a, b, (L, f) => { const s = new Set(L.map((g) => Math.floor((g.brg + Math.PI) / (Math.PI / 3)))).size, k = L.filter((g) => g.fs).length; return res(L.length >= 4 && s >= 3 && k >= 3, part(L.length / 4, s / 3, k / 3), `${T.d.flags[f][0]}: ${L.length} squads from ${s} sectors, ${k} firing`, L.map((g) => g.q)); }) },
  // 15 Skirmishing: loose order, fire at range, no closing in.
  { win: 60, side: 1, rule: 'a squad ≥5 m apart fires ≥6 s from beyond 60 m and closes by less than 20 m', fn(T, e, a, b) {
    let best = none('no squad in a fire fight'); for (const g of moves(T, e.team, a, b)) { if (g.fs < 2) continue; const en = enemyFrom(T, [g.x0, g.z0], e.team, Math.ceil(a), 400); if (!en) continue; const cl = dist([g.x0, g.z0], [en.x, en.z]) - dist([g.x, g.z], [en.x, en.z]), L = of(T, g.q, Math.floor(b)); let sp = 0; for (const m of L) sp += Math.min(99, ...L.filter((o) => o !== m).map((o) => Math.hypot(o.x - m.x, o.z - m.z))); sp /= L.length || 1; const r = res(g.fs >= 6 && en.near > 60 && cl < 20 && sp >= 5, part(g.fs / 6, en.near / 60, cl < 20 ? 1 : 0, sp / 5), `fire ${g.fs} s from ${en.near.toFixed(0)} m, spacing ${sp.toFixed(1)} m, closed ${cl.toFixed(0)} m`, [g.q]); if (r.ok > best.ok || (r.ok === best.ok && r.score > best.score)) best = r; }
    return best;
  } },
  // 16 Defence in depth: a second line behind the first in the same lane.
  { win: 60, side: 1, rule: 'two halted squads 60–400 m one behind the other (<120 m aside) in the enemy’s way, enemy within 400 m of the front one', fn(T, e, a, b) {
    const u = axis(T, e.team), G = moves(T, e.team, a, b).filter((g) => dist([g.x, g.z], [g.x0, g.z0]) < 15); let best = none(`${G.length} halted squads, none behind another`);
    for (const p of G) { const en = enemyFrom(T, [p.x, p.z], e.team, Math.floor(b), 400); if (!en) continue; best = best.score ? best : res(false, 0.4, 'one line only', [p.q]); for (const q of G) { const f = (p.x - q.x) * u[0] + (p.z - q.z) * u[1], s = Math.abs((p.x - q.x) * u[1] - (p.z - q.z) * u[0]); if (f >= 60 && f <= 400 && s < 120) return res(true, 1, `second line ${f.toFixed(0)} m behind the first`, [p.q, q.q]); } }
    return best;
  } },
  // 17 Air interdiction: aircraft hit the enemy well behind the fighting.
  { win: 0, pad: 25, rule: 'bombs or missiles of an aircraft land within 40 m of an enemy, ≥250 m from any own soldier', fn(T, e, a, b) {
    const vt = T.d.vehicles[T.vSlot.get(e.ref)][1]; let best = none('nothing dropped');
    for (const k of T.ev('blasts', a, b)) { if (k[4] !== e.team || k[5] !== `air:${vt}`) continue; const t = Math.round(k[0]), own = Math.min(9e3, ...T.foot(t).filter((m) => m.t === e.team).map((m) => Math.hypot(m.x - k[1], m.z - k[2]))); let en = Math.min(9e3, ...T.foot(t).filter((m) => m.t !== e.team).map((m) => Math.hypot(m.x - k[1], m.z - k[2]))); for (let i = 0; i < T.NV; i++) { const o = T.veh(T.frame(t), i); if (o && T.d.vehicles[i][5] !== e.team) en = Math.min(en, Math.hypot(o.x - k[1], o.z - k[2])); } const r = res(en < 40 && own >= 250, part(own / 250, 40 / Math.max(40, en)), `blast ${en.toFixed(0)} m from an enemy, ${own > 8e3 ? 'no' : own.toFixed(0) + ' m from the nearest'} own soldier`); r.at = [k[1], k[2]]; if (r.ok > best.ok || (r.ok === best.ok && r.score > best.score)) best = r; }
    return best;
  } },
];

/**
 * The seven strategies are a side's choice for a minute at a time. Each has one figure that ought to be higher (sign +1) or
 * lower (-1) in the minutes it is in force than in the side's other minutes.
 */
export const STRATEGIES = [
  { what: 'attacking squads’ advance (m/min toward the enemy)', sign: 1, f: (m) => m.advance },
  { what: 'heavy blasts from own guns and aircraft per minute', sign: 1, f: (m) => m.heavy },
  { what: 'share of men firing (should fall: battle avoided)', sign: -1, f: (m) => m.firing },
  { what: 'men within 120 m of positions not yet own (per 100)', sign: 1, f: (m) => m.taking },
  { what: 'men within 150 m of own positions (per 100)', sign: 1, f: (m) => m.holding },
  { what: 'heavy blasts within 40 m of enemy aircraft and guns, per minute', sign: 1, f: (m) => m.counter },
  { what: 'enemies killed over 200 m from any position, per minute', sign: 1, f: (m) => m.raids },
];
/** One side's minute, in figures. */
export function minute(T, team, a, b) {
  const u = axis(T, team), M = moves(T, team, a, b), go = M.map((g) => (g.x - g.x0) * u[0] + (g.z - g.z0) * u[1]).filter((v) => v > 5), own = owners(T, a), k = 60 / (b - a), F = T.d.flags; let men = 0, fire = 0, tak = 0, hold = 0;
  for (const t of secs(a, b)) { if (t % 5) continue; for (const m of T.foot(t)) if (m.t === team) { men++; if (m.n) fire++; for (let f = 0; f < F.length; f++) { const d = Math.hypot(m.x - F[f][1], m.z - F[f][2]); if (own[f] === team ? d < 150 : d < 120) { if (own[f] === team) hold++; else tak++; break; } } } }
  const heavy = T.ev('blasts', a, b).filter((e) => e[4] === team && e[3] >= 5 && /^(veh|air):/.test(e[5])); let counter = 0;
  for (const e of heavy) { const f = T.frame(e[0]); for (let i = 0; i < T.NV; i++) if (T.d.vehicles[i][5] !== team && (T.d.vehicles[i][2] || /HOWITZER|MLRS|SAM|RADAR|SPAAG|TBM/.test(T.d.vehicles[i][6]))) { const o = T.veh(f, i); if (o && Math.hypot(o.x - e[1], o.z - e[2]) < 40) { counter++; break; } } }
  const raids = T.ev('kills', a, b).filter((e) => e[3] !== team && F.every((f) => Math.hypot(f[1] - e[4], f[2] - e[5]) > 200)).length;
  return { advance: go.length ? go.reduce((s, v) => s + v, 0) / go.length * k : 0, heavy: heavy.length * k, firing: men ? fire / men * 100 : 0, taking: men ? tak / men * 100 : 0, holding: men ? hold / men * 100 : 0, counter: counter * k, raids: raids * k };
}
