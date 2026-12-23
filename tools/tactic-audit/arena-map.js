// Stands in for src/world/map-generator.js in the audit build: the game's own map, and with ?arena=NAME a flat test arena
// laid over its middle (its flags, buildings, props and road there in place of the island's).
import { generateMap as island } from '../../src/world/map-generator.js';
import { createBuilding } from '../../src/world/buildings.js';
import { ARENAS, HALF } from './arenas.js';
export * from '../../src/world/map-generator.js';

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const SIZE = {
  rock: { r: 1.3, scale: 1.4 }, log: { hx: 0.35, hy: 0.35, hz: 2.8 }, bush: { r: 0, scale: 1.2 }, haybale: { hx: 0.7, hy: 0.6, hz: 0.7 },
  barrier: { hx: 1.0, hy: 0.45, hz: 0.3, hp: 400, destructible: true }, crate: { hx: 0.6, hy: 0.6, hz: 0.6, hp: 60, destructible: true }, carwreck: { hx: 0.95, hy: 0.75, hz: 2.1, hue: 0.4 },
};

export function generateMap(seed) {
  const map = island(seed), name = new URLSearchParams(location.search).get('arena'), A = name && ARENAS[name];
  if (!A) return map;
  const T = map.terrain, n = T.n, h0 = 16;
  const ground = (x, z) => h0 + (A.hill ? A.hill.h * smooth(A.hill.w, 12, Math.abs(x - A.hill.x)) * smooth(A.hill.half, A.hill.half - 80, Math.abs(z)) : 0);
  const X = HALF.x + HALF.blend, Z = HALF.z + HALF.blend, inside = (x, z, pad = 0) => Math.abs(x) < HALF.x + pad && Math.abs(z) < HALF.z + pad;
  for (let iz = 0; iz < n; iz++) {
    const z = -T.half + iz * T.res;
    if (Math.abs(z) > Z) continue;
    for (let ix = 0; ix < n; ix++) {
      const x = -T.half + ix * T.res;
      if (Math.abs(x) > X) continue;
      const i = iz * n + ix, w = smooth(X, HALF.x, Math.abs(x)) * smooth(Z, HALF.z, Math.abs(z));
      T.heights[i] += (ground(x, z) - T.heights[i]) * w;
      if (inside(x, z, 20)) { T.surf[i] = 0; T.paved[i] = 0; T.road[i] = A.road && Math.abs(z - A.road.z) < A.road.w + 2 && x > A.road.x0 && x < A.road.x1 ? 255 : 0; }
    }
  }
  T.decks = T.decks.filter((d) => !inside(d.x, d.z, 60));
  // Buildings keep their numbers (the map refers to them by number): the arena's take the places of the island's that
  // stood here, and the rest of those go to the bottom of the sea.
  const here = map.buildings.filter((b) => inside(b.x, b.z, 80)), rnd = () => 0.42;
  for (const [type, x, z, rot, o] of A.buildings) {
    const b = createBuilding(type, x, ground(x, z), z, rot, rnd, o || {}); b.glass = [];
    const slot = here.shift(); if (slot) { b.id = slot.id; map.buildings[slot.id] = b; } else { b.id = map.buildings.length; map.buildings.push(b); }
  }
  here.forEach((b, i) => { b.x = -2380 + (i % 60) * 24; b.z = 2440 - Math.floor(i / 60) * 24; b.y = T.baseHeight(b.x, b.z) - 40; });
  // Props are numbered in order.
  const keep = map.props.filter((p) => !inside(p.x, p.z, 40)), at = new Map();
  for (const [type, x, z, rot, o] of A.props) keep.push({ id: 0, type, x, y: 0, z, rot, hx: 0, hy: 0, hz: 0, r: 0, scale: 1, hp: 0, alive: true, destructible: false, collider: null, instance: -1, ...SIZE[type], ...(o || {}) });
  keep.forEach((p, i) => { at.set(p.id, i); });
  const old = new Map(map.props.map((p) => [p.id, p]));
  keep.forEach((p, i) => { p.id = i; p.maxHp = p.maxHp || p.hp; p.y = T.baseHeight(p.x, p.z); });
  map.props = keep;
  map.lights = map.lights.filter((l) => !inside(l.x, l.z, 60)).map((l) => ({ ...l, prop: l.prop >= 0 && old.has(l.prop) ? old.get(l.prop).id : -1, building: -1 }));
  const bases = map.flags.filter((f) => f.base);
  map.flags = [...A.flags.map((f) => ({ name: f.name, x: f.x, y: ground(f.x, f.z), z: f.z, owner: f.owner, base: false, kind: 'arena', radius: 60 })), ...bases];
  map.flags.forEach((f, i) => { f.id = i; });
  const F = A.flags.length;
  map.bases.forEach((b) => { b.flag = map.flags.findIndex((f) => f.base && f.owner === b.team); });
  map.roads = []; for (let i = 1; i < F; i++) map.roads.push([i - 1, i]);
  map.roads.push([map.bases[0].flag, 0], [F - 1, map.bases[1].flag]);
  map.roadLines = A.road ? [{ a: 0, b: F - 1, pts: [[A.road.x0, A.road.z], [A.road.x1, A.road.z]] }] : [];
  map.emplacements = map.emplacements.filter((e) => !inside(e.x, e.z, 60));
  map.supplies = map.supplies.filter((e) => !inside(e.x, e.z, 60)); map.zones = map.zones.filter((e) => !inside(e.x, e.z, 60));
  map.fords = map.fords.filter((e) => !inside(e.x, e.z, 60)); map.runways = map.runways.filter((r) => r.team >= 0);
  map.arena = A;
  return map;
}
