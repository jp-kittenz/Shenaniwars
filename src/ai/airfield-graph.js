/**
 * Airfield graph: taxi routing over sockets the airfield's own builder lays down (world/base.js: runway thresholds,
 * runway entries, taxiway junctions, hangar doors and stands), instead of offsets hard-coded in the pilots. A strip
 * built without sockets (the forward airstrips GOLF and NOVEMBER) gets a minimal graph derived from the runway
 * itself: both thresholds, entries every ~110 m, and one apron stand beside the first threshold.
 *
 * rw.graph = { nodes: [{x, z, kind, along, lat, types?}], edges: [[a, b], ...] } (kinds: 'threshold' | 'entry' on
 * the centreline, 'junction', 'door', 'stand', 'apron'). Routes are shortest paths (Dijkstra; ≤ 64 nodes), returned
 * as fresh point lists — a route is planned once per taxi, never per frame.
 */
const MAXN = 64;
const _dist = new Float64Array(MAXN), _prev = new Int32Array(MAXN), _done = new Uint8Array(MAXN);

/** Runway frame of a point. */
function frame(rw, x, z, out) {
  out.along = (x - rw.x0) * rw.dx + (z - rw.z0) * rw.dz;
  out.lat = (x - rw.x0) * -rw.dz + (z - rw.z0) * rw.dx;
  return out;
}

/** The graph of a runway (built and cached on first use). */
export function airfieldGraph(rw) {
  const base = rw.base || rw;
  if (base._ag) return base._ag;
  let G = base.graph;
  if (!G) G = derived(base);
  const n = Math.min(MAXN, G.nodes.length);
  const adj = [];
  for (let i = 0; i < n; i++) adj.push([]);
  for (const [a, b] of G.edges) {
    if (a >= n || b >= n) continue;
    const w = Math.hypot(G.nodes[a].x - G.nodes[b].x, G.nodes[a].z - G.nodes[b].z);
    adj[a].push(b, w); adj[b].push(a, w);
  }
  for (const nd of G.nodes) frame(base, nd.x, nd.z, nd);
  base._ag = { nodes: G.nodes, adj, n, derived: !base.graph };
  return base._ag;
}

/** Minimal sockets for a bare strip: thresholds, entries along it, an apron stand 24 m off it near the first end. */
function derived(rw) {
  const nodes = [], edges = [];
  const at = (al, la, kind) => { nodes.push({ x: rw.x0 + rw.dx * al - rw.dz * la, z: rw.z0 + rw.dz * al + rw.dx * la, kind }); return nodes.length - 1; };
  const k = Math.max(2, Math.round(rw.len / 110));
  let prev = -1;
  for (let i = 0; i <= k; i++) {
    const id = at((rw.len * i) / k, 0, i === 0 || i === k ? 'threshold' : 'entry');
    if (prev >= 0) edges.push([prev, id]);
    prev = id;
  }
  const j = at(45, 14, 'junction'), s = at(45, 24, 'apron');
  edges.push([1, j], [0, j], [j, s]);
  return { nodes, edges };
}

/** Nearest node of the given kinds to (x, z) (-1 none). `kinds` is a string of kind initials, e.g. 'sa'. */
export function nearestNode(G, x, z, kinds) {
  let best = -1, bd = 1e18;
  for (let i = 0; i < G.n; i++) {
    const nd = G.nodes[i];
    if (kinds && kinds.indexOf(nd.kind[0]) < 0) continue;
    const d = (nd.x - x) ** 2 + (nd.z - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Shortest path from node a to node b as node indices (empty: none). */
export function pathNodes(G, a, b) {
  const n = G.n;
  if (a < 0 || b < 0) return [];
  for (let i = 0; i < n; i++) { _dist[i] = 1e18; _prev[i] = -1; _done[i] = 0; }
  _dist[a] = 0;
  for (;;) {
    let u = -1, ud = 1e18;
    for (let i = 0; i < n; i++) if (!_done[i] && _dist[i] < ud) { ud = _dist[i]; u = i; }
    if (u < 0 || u === b) break;
    _done[u] = 1;
    const L = G.adj[u];
    for (let k = 0; k < L.length; k += 2) { const w = L[k], nd = ud + L[k + 1]; if (nd < _dist[w]) { _dist[w] = nd; _prev[w] = u; } }
  }
  if (_dist[b] >= 1e18) return [];
  const out = [];
  for (let u = b; u >= 0; u = _prev[u]) out.push(u);
  return out.reverse();
}

/** Length of a node path (m). */
function pathLen(G, P) {
  let s = 0;
  for (let i = 1; i < P.length; i++) s += Math.hypot(G.nodes[P[i]].x - G.nodes[P[i - 1]].x, G.nodes[P[i]].z - G.nodes[P[i - 1]].z);
  return s;
}

/**
 * Departure plan from (x, z): the runway socket to enter at and the direction to roll, so that the strip left
 * ahead is at least `need` metres — the shortest taxi among those (an intersection departure when one qualifies,
 * else a threshold). Returns { q: [{x, z}] taxi points ending on the centreline at the entry, dir: ±1 along the
 * runway, along: the entry's distance from x0 } or null.
 */
const MERGE = 40;

export function departurePlan(rw, x, z, need) {
  const G = airfieldGraph(rw);
  rw = rw.base || rw;
  const from = nearestNode(G, x, z, 'sdajt');
  let best = null, bc = 1e18;
  for (let i = 0; i < G.n; i++) {
    const nd = G.nodes[i];
    if (nd.kind !== 'entry' && nd.kind !== 'threshold') continue;
    for (const dir of [1, -1]) {
      const ahead = (dir > 0 ? rw.len - nd.along : nd.along) - (nd.kind === 'entry' ? MERGE : 0);
      if (ahead < need) continue;
      const P = pathNodes(G, from, i);
      if (!P.length) continue;
      // Taxi distance, plus a turn-round penalty when it arrives at the entry heading the wrong way.
      const prev = P.length > 1 ? G.nodes[P[P.length - 2]] : null, arriveDir = prev ? Math.sign(nd.along - prev.along) : 0;
      const cost = pathLen(G, P) + (prev && prev.kind !== 'junction' && arriveDir && arriveDir !== dir ? 60 : 0);
      if (cost < bc) { bc = cost; best = { P, dir, along: nd.along }; }
    }
  }
  if (!best) return null;
  const q = [];
  // Skip the stand node it is sitting on.
  for (let k = 0; k < best.P.length; k++) {
    const nd = G.nodes[best.P[k]];
    if (k === 0 && Math.hypot(nd.x - x, nd.z - z) < 12) continue;
    q.push({ x: nd.x, z: nd.z });
  }
  // Intersection departure: a rolling merge — the last point is on the centreline MERGE m down the take-off
  // direction from the entry, so it turns onto the runway in one ~35° curve instead of a stop-and-pivot through 90°.
  const last = G.nodes[best.P[best.P.length - 1]];
  if (last.kind === 'entry' && q.length > 1) {
    const al = best.along + best.dir * MERGE;
    q[q.length - 1] = { x: rw.x0 + rw.dx * al, z: rw.z0 + rw.dz * al };
    return { q, dir: best.dir, along: al };
  }
  return { q, dir: best.dir, along: best.along };
}

/**
 * Taxi-in route to the stand socket nearest (tx, tz): from the centreline socket with the shortest taxi to it
 * (the turn-off), along the graph. Returns [{x, z}] or null.
 */
export function taxiInRoute(rw, x, z, tx, tz) {
  const G = airfieldGraph(rw);
  const stand = nearestNode(G, tx, tz, 'sa');
  if (stand < 0) return null;
  // Exit: the centreline socket with the shortest taxi to the stand (the aircraft rolls out, then taxis along the
  // centreline to it and turns off there).
  let P = null, bd = 1e18;
  for (let i = 0; i < G.n; i++) {
    const nd = G.nodes[i];
    if (nd.kind !== 'entry' && nd.kind !== 'threshold') continue;
    const Q = pathNodes(G, i, stand);
    if (!Q.length) continue;
    const d = pathLen(G, Q);
    if (d < bd) { bd = d; P = Q; }
  }
  void x; void z;
  if (!P) return null;
  const q = [];
  for (const i of P) q.push({ x: G.nodes[i].x, z: G.nodes[i].z });
  // End on the stand itself (the socket may be the hangar's centre: the spawn mark is the exact spot).
  q[q.length - 1] = { x: tx, z: tz };
  return q;
}

/** Tow route (ground crew) from (x, z) to the stand at (tx, tz) along the graph's taxiways (null: no graph route). */
export function towRoute(rw, x, z, tx, tz) {
  const G = airfieldGraph(rw);
  const a = nearestNode(G, x, z, 'jdsaet'), b = nearestNode(G, tx, tz, 'sa');
  const P = pathNodes(G, a, b);
  if (!P.length) return null;
  const q = [];
  for (const i of P) q.push({ x: G.nodes[i].x, z: G.nodes[i].z });
  q[q.length - 1] = { x: tx, z: tz };
  return q;
}
