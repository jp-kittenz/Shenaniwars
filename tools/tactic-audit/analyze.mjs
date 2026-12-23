// Judges the traces: for each of the 25 tactics, how often the game claims it and how often what then happens has its shape.
// Usage: node tools/tactic-audit/analyze.mjs --out DIR   (reads DIR/*.json.gz, writes DIR/results.json and DIR/report.md)
import { readdirSync, writeFileSync } from 'node:fs';
import { Trace } from './trace.mjs';
import { NAMES } from './names.mjs';
import { CHECKS, STRATEGIES, minute } from './checks.mjs';
const args = process.argv.slice(2), dir = args[args.indexOf('--out') + 1];
const R = NAMES.map((name, k) => ({ k, name, rule: k < 18 ? CHECKS[k].rule : `${STRATEGIES[k - 18].what}: ≥20 % ${STRATEGIES[k - 18].sign > 0 ? 'above' : 'below'} the same side under other strategies, in each of two matches`, seconds: 0, episodes: 0, windows: 0, pass: 0, free: 0, freePass: 0, where: {}, list: [], churn: { req: 0, again: 0, men: 0 } }));
const Z = [], P = [], churnAll = { req: 0, again: 0, men: 0, why: [0, 0, 0, 0], leader: 0 }, none = { req: 0, again: 0, men: 0 }, runs = [];

for (const file of readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort()) {
  const T = new Trace(`${dir}/${file}`), end = T.end, by = new Map();
  // (runs with the strategies held fixed serve to judge the strategies and nothing else)
  if (T.d.pin) { for (let team = 0; team < 2; team++) for (let a = 120; a + 60 <= end; a += 60) P.push({ run: T.name, team, now: T.d.pin[team], m: minute(T, team, a, a + 60) }); continue; }
  runs.push(`${T.name} (${Math.round(end)} s)`);
  for (const c of T.d.ev.claims) { const key = `${c[1]}|${c[2]}|${c[3]}|${c[4]}`; if (!by.has(key)) by.set(key, []); by.get(key).push(c); }
  const judge = (r, C, e, a, b, t0) => { const v = C.fn(T, e, Math.max(0, a), Math.min(end, b)); e = { ...e }; if (e.kind === 'q') v.fit = T.foot(Math.floor(Math.min(end, b))).filter((m) => m.squad === e.ref).length; r.windows++; if (v.ok) r.pass++; const w = r.where[T.d.arena] || (r.where[T.d.arena] = [0, 0]); w[0]++; if (v.ok) w[1]++; r.list.push({ run: T.name, t: +t0.toFixed(1), end: +b.toFixed(1), team: e.team, kind: e.kind, ref: e.ref, flag: e.flag, ...v }); };
  // (a stretch in which it was not claimed; the nearest thing to it is kept for the picture of a tactic that is never claimed)
  const spare = (r, e, a, w, v) => { r.free++; if (v.ok) r.freePass++; if (!r.freeBest || v.ok > r.freeBest.ok || (v.ok === r.freeBest.ok && v.score > r.freeBest.score)) r.freeBest = { run: T.name, t: a, end: a + w, ...e, ...v }; };
  const claimed = Array.from({ length: 25 }, () => new Set());          // (squad|second or side|second)
  for (const [, L] of by) {
    const [, k, team, kind, ref, flag] = L[0], r = R[k], C = CHECKS[k];
    for (const c of L) claimed[k].add(`${kind === 'o' ? 't' : kind}${kind === 'o' || kind === 't' ? team : ref}|${Math.round(c[0])}`);
    if (k >= 18) continue;
    const eps = []; for (const c of L) { const p = eps[eps.length - 1]; if (p && c[0] - p[1] <= (C.gap || 3)) p[1] = c[0]; else eps.push([c[0], c[0], c[5]]); }
    r.seconds += L.length; r.episodes += eps.length; const e = { team, kind, ref, flag };
    if (C.side) continue;                                                // (judged on the clock, below)
    for (const [s, t, f] of eps) { e.flag = f; if (C.win) { for (let a = s; a <= t || a === s; a += C.win) if (a + C.win / 2 <= end) judge(r, C, e, a, a + C.win, a); } else judge(r, C, e, s - (C.pre || 0), t + (C.pad || 0), s); }
  }
  // Side-wide shapes: the match cut into equal stretches, claimed ones against the rest.
  for (const C of CHECKS) if (C.side) { const k = CHECKS.indexOf(C), r = R[k]; for (let team = 0; team < 2; team++) for (let a = 0; a + C.win <= end; a += C.win) { let n = 0; for (let t = Math.ceil(a); t < a + C.win; t++) if (claimed[k].has(`t${team}|${t}`)) n++; const e = { team, kind: 't', ref: team }; if (n) judge(r, C, e, a, a + C.win, a); else spare(r, e, a, C.win, C.fn(T, e, a, a + C.win)); } }
  // The same squad checks over stretches nobody claimed, squads in a fight only: what the shape is worth as a coincidence.
  for (const k of [0, 1, 2, 3, 6]) for (const [q, ids] of T.squads) {
    const team = T.team[[...ids][0]];
    for (let a = 0; a + 20 <= end; a += 20) {
      let n = 0, hot = false; for (let t = a; t < a + 20; t++) { if (claimed[k].has(`q${q}|${t}`)) n++; if (!hot && t % 5 === 0 && T.foot(t).some((m) => m.squad === q && (m.sees || m.n))) hot = true; }
      if (n || !hot) continue; const e = { team, kind: 'q', ref: q }; spare(R[k], e, a, 20, CHECKS[k].fn(T, e, a, a + 20));
    }
  }
  // Strategies: each side's minutes, by the one in force.
  for (const s of T.d.ev.strat) if (s[2] >= 0) R[18 + s[2]].seconds++;
  { const S = [new Map(), new Map()]; for (const s of T.d.ev.strat) S[s[1]].set(Math.floor(s[0]), s[2]);
    for (let team = 0; team < 2; team++) for (let a = 0; a + 60 <= end; a += 60) { const now = S[team].get(a + 30) ?? S[team].get(a + 31); if (now !== undefined) { const m = minute(T, team, a, a + 60); Z.push({ run: T.name, arena: T.d.arena, team, t: a, now, m }); if (T.d.arena === 'full') { const r = R[18 + now]; r.windows++; } R[18 + now].list.push({ run: T.name, t: a, end: a + 60, team, kind: 't', ref: team, ok: false, score: 0, why: '' }); } } }
  // Path requests: how soon the same man asks again because his goal moved, by what his squad is claimed to be doing.
  { const last = new Map(), squadK = (q, t) => { const o = []; for (const k of [0, 1, 2, 3, 6]) if (claimed[k].has(`q${q}|${t}`) || claimed[k].has(`q${q}|${t - 1}`)) o.push(k); return o; };
    const sideK = (team, t) => { const o = []; for (const k of [7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) if (claimed[k].has(`t${team}|${t}`)) o.push(k); return o; };
    for (const [t, id, why, moved, , lead, q] of T.d.ev.paths) {
      const i = T.bySlot.get(id), a = why === 1 && last.has(id) && t - last.get(id) < 3 ? 1 : 0; last.set(id, t); if (i === undefined) continue;
      churnAll.req++; churnAll.again += a; churnAll.why[why]++; if (lead) churnAll.leader++; void moved;
      const own = squadK(q, Math.round(t)); if (!own.length) { none.req++; none.again += a; } for (const k of [...own, ...sideK(T.team[i], Math.round(t))]) { R[k].churn.req++; R[k].churn.again += a; }
    }
    // Man-minutes to go with them.
    for (let t = 5; t < end; t += 5) for (const m of T.foot(t)) { if (m.squad < 0) continue; churnAll.men += 5 / 60; const own = squadK(m.squad, t); if (!own.length) none.men += 5 / 60; for (const k of [...own, ...sideK(m.t, t)]) R[k].churn.men += 5 / 60; }
  }
}
// Buckets.
for (const r of R) {
  if (r.k >= 18) {
    // Held for a whole run, against every other strategy held by the same side: higher (lower) by a fifth in each run?
    const S = STRATEGIES[r.k - 18], av = (L) => L.reduce((s, v) => s + v, 0) / (L.length || 1), mine = [...new Set(P.filter((p) => p.now === r.k - 18).map((p) => `${p.run}|${p.team}`))];
    r.tests = mine.map((key) => { const [run, team] = key.split('|'), on = av(P.filter((p) => p.run === run && p.team === +team).map((p) => S.f(p.m))), off = av(P.filter((p) => p.team === +team && p.now !== r.k - 18).map((p) => S.f(p.m))); return { run, team: +team, on, off, x: off ? on / off : 1 }; });
    r.real = r.tests.length >= 2 && r.tests.every((t) => (S.sign > 0 ? t.x >= 1.2 : t.x <= 0.8)); r.ratio = av(r.tests.map((t) => t.x)); r.full = Z.filter((z) => z.arena === 'full' && z.now === r.k - 18).length;
    r.bucket = !r.seconds ? 'Never Fire' : r.real ? 'Real' : 'Ghost Label'; r.why = `${S.what}: ${r.tests.map((t) => `${t.on.toFixed(1)} against ${t.off.toFixed(1)} (×${t.x.toFixed(2)})`).join(', ') || 'not tested'}; in force ${r.full} of ${Z.filter((z) => z.arena === 'full').length} side-minutes of the full matches`;
    const L = Z.filter((z) => z.now === r.k - 18), v = [...L.filter((z) => z.arena === 'full'), ...L.filter((z) => z.arena !== 'full')].sort((p, q) => (q.arena === 'full') - (p.arena === 'full') || (S.f(q.m) - S.f(p.m)) * S.sign)[0]; r.best = v ? { run: v.run, t: v.t, end: v.t + 60, team: v.team, kind: 't', ref: v.team, ok: r.real, score: 0, why: r.why } : null;
  } else {
    r.rate = r.windows ? r.pass / r.windows : 0; r.freeRate = r.free ? r.freePass / r.free : null;
    r.bucket = !r.seconds ? 'Never Fire' : r.rate >= 0.5 ? 'Real' : 'Ghost Label';
    r.list.sort((p, q) => q.ok - p.ok || q.score - p.score || (q.fit || 0) - (p.fit || 0)); /* (of equals the fullest squad) */ r.best = r.list[0] || null;
    // The typical claim, pass or fail: the middle one of all the claimed stretches in that order.
    r.median = r.list[r.list.length >> 1] || null;
    // The usual case, for the picture of a ghost: the middle one of the claimed stretches.
    const f = r.list.filter((e) => !e.ok); r.usual = f[f.length >> 1] || null; const h = {}; for (const e of f) { const w = e.why.replace(/-?\d+(\.\d+)?/g, '#'); (h[w] || (h[w] = [])).push(e.why); } r.fails = Object.values(h).sort((p, q) => q.length - p.length).slice(0, 3).map((L) => `${L.length}× e.g. ${L[L.length >> 1]}`);
  }
}
const pc = (v) => `${Math.round(v * 100)} %`, share = (c) => (c.req ? pc(c.again / c.req) : '–'), rate = (c) => (c.men ? (c.req / c.men).toFixed(1) : '–');
let md = `# ${args.includes('--title') ? args[args.indexOf('--title') + 1] : 'Tactic audit'}\n\nRuns: ${runs.join(', ')}.\n\n| # | Tactic | Claimed (s) | Stretches judged | Pass | Same shape unclaimed | Path requests / man-min | asked again < 3 s | Bucket |\n|---|---|---|---|---|---|---|---|---|\n`;
for (const r of R) md += `| ${r.k} | ${r.name} | ${r.seconds} | ${r.windows || '–'} | ${r.k < 18 ? (r.windows ? `${r.pass} (${pc(r.rate)})` : '–') : r.seconds ? `×${r.ratio.toFixed(2)}` : '–'} | ${r.k < 18 && r.free ? pc(r.freeRate) : '–'} | ${rate(r.churn)} | ${share(r.churn)} | **${r.bucket}** |\n`;
md += `\nPath requests: ${churnAll.req} in ${churnAll.men.toFixed(0)} man-minutes (${rate(churnAll)} / man-min), ${share(churnAll)} asked again within 3 s because the goal had moved; no squad tactic claimed: ${rate(none)} / man-min, ${share(none)}. By reason: first ${churnAll.why[0]}, goal moved ${churnAll.why[1]}, walked but not there ${churnAll.why[2]}, next leg ${churnAll.why[3]}. By leaders ${churnAll.leader}.\n\n`;
for (const r of R) { md += `- **${r.k} ${r.name}** — ${r.rule}.`; if (r.k < 18 && r.windows) md += ` By arena (judged/passed): ${Object.entries(r.where).map(([a, w]) => `${a} ${w[0]}/${w[1]}`).join(', ')}. Best: ${r.best.run} t=${r.best.t} side ${r.best.team} ${r.best.kind}${r.best.ref}: ${r.best.why}.${r.note ? ` ${r.note}.` : ''}${r.fails.length ? ` Misses: ${r.fails.join('; ')}.` : ''}`; else if (r.why) md += ` ${r.why}.`; md += '\n'; }
writeFileSync(`${dir}/report.md`, md);
writeFileSync(`${dir}/results.json`, JSON.stringify({ runs, churn: churnAll, unclaimed: none, tactics: R.map((r) => ({ ...r, list: r.list.slice(0, 40) })), minutes: Z }));
console.log(md);
