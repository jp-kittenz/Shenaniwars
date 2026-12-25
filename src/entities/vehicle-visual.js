import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { merge, finish, box, cyl, DARK, STEEL, weldFloaters, weldGeometry, boundsOf } from './models/kit.js';
import { MODELS } from './models/vehicle-models.js';
import { interiorSpec } from './models/vehicle-interiors.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * @typedef {Object} VehicleVisual
 * @property {THREE.Group} root
 * @property {THREE.Mesh} hull
 * @property {({yaw: THREE.Object3D, pitch: THREE.Object3D, rounds: THREE.Mesh[]|null, covers: {side: number, node: THREE.Mesh}[]|undefined}|null)[]} mounts  per mount (null = no moving parts)
 * @property {THREE.InstancedMesh|null} wheels
 * @property {{node: THREE.Object3D, axis: 'x'|'y', dir: number, rate: number}[]} rotors
 * @property {{node: THREE.Object3D, rate: number}[]} spinners
 * @property {THREE.Object3D[]} detail   hidden beyond the detail distance
 * @property {THREE.Mesh[]} casters      shadow casters (switched off at distance)
 * @property {THREE.MeshLambertMaterial} material
 * @property {THREE.Group} interior  crew / troop compartment, drawn from a seat view (open vehicles: when near)
 * @property {{node: THREE.Object3D, kind: string, side: number}[]} controls  steering wheel, levers, sticks
 * @property {{node: THREE.Object3D, seat: number}[]} hatches
 * @property {{node: THREE.Object3D, axis: string, open: number, x: number, z: number, seats: number[]}[]} doors
 * @property {import('./models/vehicle-interiors.js').InteriorSpec} ins
 * @property {{lenses: THREE.Mesh, beams: THREE.Group, anchor: THREE.Object3D, target: THREE.Object3D, lit: boolean, maxAlt?: number, reach?: number, far?: number}|null} headlights
 * @property {AirLights|null} airLights
 */

/**
 * @typedef {Object} AirLights
 * @property {THREE.Mesh} steady   red port / green starboard / white tail position lights
 * @property {THREE.Mesh} beacon   red anti-collision beacons (fin top and belly), flashing
 * @property {THREE.Mesh} strobe   white wingtip strobes, double flash
 * @property {THREE.Vector3[]} pts port, starboard, tail, fin beacon, belly beacon (root space)
 * @property {number} t clock
 * @property {number} phase
 */

/** Cockpit / cab glazing: tinted, glossy, partly transparent. */
const GLASS_MAT = new THREE.MeshStandardMaterial({ color: 0x5f7f88, roughness: 0.12, metalness: 0.35, transparent: true, opacity: 0.3, depthWrite: false });

/** Headlight materials shared by every vehicle: lenses swap between off and on; beams fade with the darkness. */
export const HEADLIGHT = {
  lensOff: new THREE.MeshLambertMaterial({ color: 0x8d9296, emissive: 0x1a1a16 }),
  lensOn: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.9, 2.3), toneMapped: false, fog: false }),
  /**
   * Volumetric light shaft: an open cone drawn from both sides; brightness follows the light's path through the
   * haze (faces seen square-on carry more light than the grazing silhouette), falls off with distance from the lens
   * with an inverse-square-like curve, and is broken up by slowly drifting dust / moisture. `opacity` is driven by
   * the atmosphere (darkness, fog, rain).
   */
  beam: new THREE.ShaderMaterial({
    uniforms: { opacity: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(1, 0.93, 0.78) } },
    vertexShader: /* glsl */ `
      varying vec3 vLocal; varying vec3 vWorld; varying vec3 vN; varying vec3 vView;
      void main() {
        vLocal = position;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - w.xyz);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float opacity; uniform float uTime; uniform vec3 uColor;
      varying vec3 vLocal; varying vec3 vWorld; varying vec3 vN; varying vec3 vView;
      float h(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      float n3(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      void main() {
        float along = clamp(vLocal.z / 26.0, 0.0, 1.0);
        float facing = abs(dot(normalize(vN), normalize(vView)));
        float path = pow(facing, 1.4);
        float fall = 1.0 / (1.0 + along * along * 14.0) * (1.0 - smoothstep(0.7, 1.0, along));
        float start = smoothstep(0.0, 0.03, along);
        vec3 q = vWorld * 0.35 + vec3(uTime * 0.12, uTime * 0.05, -uTime * 0.08);
        float dust = 0.7 + 0.45 * n3(q) + 0.2 * n3(q * 3.1);
        float a = opacity * path * fall * start * dust;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true, fog: false, toneMapped: false,
  }),
};
export const BEAM_GEO = (() => {
  // Light cone from the lens (apex at the lamp, opening along +z), tipped 5° down so it lights the road ahead.
  const g = new THREE.ConeGeometry(4.2, 26, 20, 6, true);
  g.translate(0, -13, 0); g.rotateX(-Math.PI / 2); g.rotateX(0.09);
  return g;
})();

/**
 * Sets a door to `t` (0 shut .. 1 open): hinged ones turn; a sliding one pops out of its opening, then runs back.
 * @param {{node: THREE.Object3D, axis: string, open: number, x: number, z: number}} door
 */
export function moveDoor(door, t) {
  const { node, axis, open } = door;
  if (axis === 'slide') {
    node.position.x = door.x + Math.sign(door.x) * 0.077 * Math.min(1, t * 8);
    node.position.z = door.z + open * Math.max(0, (t * 8 - 1) / 7);
  } else if (node.rotation[axis] !== open * t) node.rotation[axis] = open * t; // (a set re-derives the quaternion)
}

/** Swings a launcher's muzzle covers aside over the first few degrees of elevation. */
export function turnCovers(covers, pitch) {
  const a = 1.963 * Math.min(1, Math.max(0, pitch * 18));
  for (const c of covers) c.node.rotation.z = -c.side * a;
}

/**
 * Recessed headlight housings built into the front of the hull: a dark bezel set into the bodywork with the lens
 * just behind its rim, plus a beam cone for each. Parented to the vehicle root (the interpolated render transform),
 * so they track yaw and pitch every frame. The front face is found from the hull geometry itself.
 */
function addHeadlights(v, def, hullGeo, lamps) {
  if (def.kind !== 'ground') return addAirLamps(v, def, hullGeo, lamps);
  if (def.static || def.noHeadlights) return null;
  const pos = hullGeo.attributes.position.array;
  hullGeo.computeBoundingBox();
  const bb = /** @type {THREE.Box3} */ (hullGeo.boundingBox);
  // A model with its own lamps names where they are (`lamps` in its spec, or `def.lamps`; ground coordinates of the left lamp's lens): the lens
  // and beam go there and no housing is added; otherwise housings are fitted at the front corners of the hull.
  const own = lamps || def.lamps;
  const lx = own ? own[0] : Math.max(0.35, (bb.max.x - bb.min.x) * 0.36);
  const ly = own ? own[1] - def.ride : def.headlightY !== undefined ? def.headlightY - def.ride : Math.min(bb.max.y - 0.3, Math.max(bb.min.y + 0.45, 0.95 - def.ride));
  // Front surface at the lamp: the furthest-forward hull vertex near the lamp position.
  let fz = own ? own[2] : -1e9;
  if (!own) for (let i = 0; i < pos.length; i += 3) {
    if (Math.abs(Math.abs(pos[i]) - lx) < 0.45 && Math.abs(pos[i + 1] - ly) < 0.35 && pos[i + 2] > fz) fz = pos[i + 2];
  }
  if (fz < -1e8) fz = bb.max.z;
  const parts = [], lens = [], beams = [];
  for (const sx of [-1, 1]) {
    const x = sx * lx;
    if (!own) {
      parts.push(box(0.34, 0.24, 0.16, x, ly, fz - 0.05, DARK));                 // bezel recess
      parts.push(box(0.4, 0.05, 0.2, x, ly + 0.15, fz - 0.04, STEEL));           // visor lip
    }
    const r = lamps ? 0.054 : 0.095; // (the model's own lamp shows round the lens)
    lens.push(cyl(r, r, 0.04, 10, x, ly, fz - 0.02, 0xffffff, Math.PI / 2));
    beams.push(x);
  }
  // The housings share the hull's material: merged into the hull mesh (no extra draw call per vehicle).
  if (parts.length) v.hull.geometry = merge([v.hull.geometry, merge(parts)]);
  const lenses = new THREE.Mesh(merge(lens), HEADLIGHT.lensOff);
  v.root.add(lenses);
  v.detail.push(lenses); // a draw call per vehicle: only near (beams carry the light further out at night)
  const beamMesh = new THREE.Group();
  for (const x of beams) {
    const b = new THREE.Mesh(BEAM_GEO, HEADLIGHT.beam);
    b.position.set(x, ly, fz); b.renderOrder = 7; b.frustumCulled = false;
    beamMesh.add(b);
  }
  beamMesh.visible = false;
  v.root.add(beamMesh);
  const anchor = new THREE.Object3D();
  anchor.position.set(0, ly, fz + 1.5);
  v.root.add(anchor);
  const target = new THREE.Object3D();
  target.position.set(0, ly - 1.6, fz + 21.5);
  v.root.add(target);
  return { lenses, beams: beamMesh, anchor, target, lit: false };
}

/**
 * Aircraft lamps that throw light: a belly searchlight on helicopters (aimed well down ahead to light the landing
 * zone), paired landing lights under the transport plane's nose and a nose taxi light on jets. They come on at
 * night when crewed and low (`maxAlt`), reach much further than a car's headlights (`reach`) and show from
 * further away (`far`). `lamps` (the model's own lamp position) replaces the place found from the hull.
 */
function addAirLamps(v, def, hullGeo, lamps) {
  const heli = def.kind === 'heli', transport = def.type === 'transportplane';
  const pos = hullGeo.attributes.position.array;
  hullGeo.computeBoundingBox();
  const bb = /** @type {THREE.Box3} */ (hullGeo.boundingBox), len = bb.max.z - bb.min.z;
  const z = lamps ? lamps[2] : bb.max.z - len * (heli ? 0.2 : 0.12);
  // Belly under the lamp: the lowest hull vertex near the centreline at that station.
  let y = 1e9;
  for (let i = 0; i < pos.length; i += 3) if (Math.abs(pos[i]) < 0.6 && Math.abs(pos[i + 2] - z) < len * 0.06 && pos[i + 1] < y) y = pos[i + 1];
  if (y > 1e8) y = bb.min.y;
  y = lamps ? lamps[1] - def.ride : y + 0.02;
  const xs = transport ? [-0.45, 0.45] : [0];
  const tilt = heli ? 0.5 : transport ? 0.1 : 0.14, scale = heli ? 2.4 : transport ? 3 : 1.7;
  const parts = [], lens = [];
  if (heli) {
    // Turreted searchlight under the nose: a housing on a gimbal that the operator aims (see Vehicle.updateVisual).
    parts.push(cyl(0.12, 0.16, 0.18, 10, 0, y + 0.05, z, DARK));
  } else for (const x of xs) {
    parts.push(cyl(0.2, 0.2, 0.14, 12, x, y - 0.02, z, DARK, Math.PI / 2 - tilt));
    lens.push(cyl(0.15, 0.15, 0.04, 12, x, y - 0.04, z + 0.06, 0xffffff, Math.PI / 2 - tilt));
  }
  v.hull.geometry = merge([v.hull.geometry, merge(parts)]);
  // Everything that points (lamp head, lens, beam, the spot light's anchor and aim point) hangs off one pivot.
  const pivot = new THREE.Group();
  pivot.position.set(0, y - 0.12, z + 0.05);
  pivot.rotation.order = 'YXZ';
  pivot.rotation.x = tilt;
  v.root.add(pivot);
  if (heli) {
    const head = new THREE.Mesh(merge([cyl(0.2, 0.24, 0.34, 12, 0, 0, 0.02, DARK, Math.PI / 2), box(0.08, 0.16, 0.12, 0, 0.18, -0.05, STEEL)]), v.hull.material);
    pivot.add(head);
    lens.push(cyl(0.17, 0.17, 0.03, 12, 0, 0, 0.2, 0xffffff, Math.PI / 2));
  }
  const lenses = new THREE.Mesh(merge(heli ? lens : lens.map((g) => g.translate(0, -(y - 0.12), -(z + 0.05)).rotateX(-tilt))), HEADLIGHT.lensOff);
  pivot.add(lenses);
  v.detail.push(lenses);
  const beamMesh = new THREE.Group();
  for (const x of xs) {
    const b = new THREE.Mesh(BEAM_GEO, HEADLIGHT.beam);
    b.position.set(x, 0, heli ? 0.22 : 0.05); b.rotation.x = -0.09; b.scale.setScalar(scale);
    b.renderOrder = 7; b.frustumCulled = false;
    beamMesh.add(b);
  }
  beamMesh.visible = false;
  pivot.add(beamMesh);
  const anchor = new THREE.Object3D();
  anchor.position.set(0, 0, 0.4);
  pivot.add(anchor);
  const target = new THREE.Object3D();
  target.position.set(0, 0, 40);
  pivot.add(target);
  return { lenses, beams: beamMesh, anchor, target, lit: false, maxAlt: heli ? 220 : transport ? 320 : 60, reach: heli ? 170 : transport ? 150 : 70, far: 1600,
    pivot: heli ? pivot : null, tilt };
}

/** Navigation-light colours (HDR so they bloom) and the shared unlit materials. */
const NAV_RED = new THREE.Color(5, 0.35, 0.25), NAV_GREEN = new THREE.Color(0.3, 4.6, 0.9), NAV_WHITE = new THREE.Color(4.2, 4.2, 4);
export const AIRLIGHT = {
  steady: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false }),
  beacon: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.2, 0.12), toneMapped: false, fog: false }),
  strobe: new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6, 6), toneMapped: false, fog: false }),
  colors: { red: NAV_RED, green: NAV_GREEN, white: NAV_WHITE },
};
function lightDot(r, p, c) {
  const g = new THREE.SphereGeometry(r, 8, 6);
  g.translate(p.x, p.y, p.z);
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * Position and anti-collision lights on every aircraft, placed from the hull geometry itself: red on the port
 * (left, +x) wingtip / sponson, green on the starboard tip, white on the tail; red beacons on the fin top and the
 * belly; white strobes just behind the wingtips. Three small meshes (steady, beacon, strobe); the flashing is
 * done by toggling visibility in Vehicle.updateVisual, and the atmosphere adds a glow to each at night.
 */
function addAirLights(v, def, hullGeo) {
  if (def.kind !== 'heli' && def.kind !== 'jet') return null;
  const p = hullGeo.attributes.position.array;
  hullGeo.computeBoundingBox();
  const bb = /** @type {THREE.Box3} */ (hullGeo.boundingBox), len = bb.max.z - bb.min.z, mid = (bb.min.z + bb.max.z) / 2;
  let tip = null, tail = null, fin = null, belly = null;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2], ax = Math.abs(x);
    if (!tip || ax > tip[0] + 1e-3 || (ax > tip[0] - 1e-3 && z < tip[2])) tip = [ax, y, z];
    if (ax < 0.6 && (!tail || z < tail[2])) tail = [x, y, z];
    if (z < bb.min.z + len * 0.3 && (!fin || y > fin[1])) fin = [x, y, z];
    if (ax < 0.5 && Math.abs(z - mid) < len * 0.2 && (!belly || y < belly[1])) belly = [x, y, z];
  }
  if (!tip || !tail || !fin || !belly) return null;
  const r = Math.min(0.26, Math.max(0.09, len * 0.011));
  const V = (a, dx = 0, dy = 0, dz = 0) => new THREE.Vector3(a[0] + dx, a[1] + dy, a[2] + dz);
  const port = V(tip, r * 0.7), stbd = new THREE.Vector3(-port.x, port.y, port.z);
  const tailP = V(tail, 0, 0, -r * 0.7), finP = V(fin, 0, r * 0.7), bellyP = V(belly, 0, -r * 0.7);
  const C = AIRLIGHT.colors;
  const steady = new THREE.Mesh(mergeGeometries([lightDot(r, port, C.red), lightDot(r, stbd, C.green), lightDot(r, tailP, C.white)]), AIRLIGHT.steady);
  const beacon = new THREE.Mesh(mergeGeometries([lightDot(r * 1.15, finP, C.red), lightDot(r * 1.15, bellyP, C.red)]), AIRLIGHT.beacon);
  const sp = port.clone().add(new THREE.Vector3(0, 0, -r * 2.6)), ss = new THREE.Vector3(-sp.x, sp.y, sp.z);
  const strobe = new THREE.Mesh(mergeGeometries([lightDot(r * 0.8, sp, C.white), lightDot(r * 0.8, ss, C.white)]), AIRLIGHT.strobe);
  for (const m of [steady, beacon, strobe]) { m.visible = false; m.renderOrder = 3; v.root.add(m); }
  return { steady, beacon, strobe, pts: [port, stbd, tailP, finP, bellyP], t: 0, phase: Math.random() * 3 };
}

/**
 * Turns a model spec into a scene graph: one merged hull mesh, one mesh per
 * moving part (turret, gun, remote weapon), an instanced mesh for all wheels,
 * and nodes for rotors and radar antennas. Everything shares one material.
 * @param {import('./vehicle-defs.js').VehicleDef} def
 * @param {number} team  owning team (sets markings)
 * @param {(m: THREE.Material) => THREE.Material} setupMaterial
 * @returns {VehicleVisual}
 */
/** Per model key: weldFloaters bracket specs. */
const WELDS = new Map();
export function weldCount(key) { return WELDS.has(key) ? WELDS.get(key).length : -1; }

export function buildVehicleVisual(def, team, setupMaterial) {
  const teamHex = team >= 0 ? CONFIG.teams[team].color : 0x8a8f86;
  const spec = (MODELS[def.key] || (def.model && MODELS[def.model]) || MODELS[def.type])(def, teamHex);
  const scheme = { ...spec.scheme, team: teamHex };
  // Imported models: matte standard material (0.75 roughness) for paint and armour; hand-built ones stay Lambert.
  const material = /** @type {THREE.MeshLambertMaterial} */ (setupMaterial(spec.imported
    ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.12 })
    : new THREE.MeshLambertMaterial({ vertexColors: true })));
  const root = new THREE.Group();
  const dy = spec.local ? 0 : -def.ride;
  const mesh = (geos, parent, shadow, offset = 0) => {
    const m = new THREE.Mesh(finish(merge(geos, offset), scheme), material);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  /** @type {VehicleVisual} */
  // MM1 zero floating parts: brackets tie any detached hull piece to the body (computed once per model).
  let welds = WELDS.get(def.key);
  if (!welds) { welds = weldFloaters(spec.hull, { ground: def.kind === 'ground' }); WELDS.set(def.key, welds); }
  if (welds.length) spec.hull.push(...weldGeometry(welds));
  const hullB = def.mounts.some((m) => m.parent === undefined && !m.trailer) ? boundsOf(spec.hull) : null;
  const v = {
    root, hull: mesh(spec.hull, root, true, dy), mounts: [], wheels: null, rotors: [], spinners: [], detail: [], casters: [], material,
    glass: undefined, track: undefined,
  };
  v.casters.push(v.hull);
  // Articulated trailer: its own node about the hitch (the vehicle turns it by the trailer's relative attitude).
  v.trailer = null;
  if (spec.trailer && def.trailer) {
    const T = def.trailer, node = new THREE.Object3D();
    node.position.fromArray(T.hl);
    root.add(node);
    const geo = merge(spec.trailer, -T.hitch[1]); geo.translate(0, 0, -T.hitch[2]);
    const tm = new THREE.Mesh(finish(geo, scheme), material);
    tm.castShadow = true; tm.receiveShadow = true; node.add(tm);
    v.casters.push(tm); v.trailer = node;
  }
  v.airLights = addAirLights(v, def, v.hull.geometry);
  v.headlights = addHeadlights(v, def, v.hull.geometry, spec.lamps);
  // Tinted see-through glazing (the generated interior shows behind it) and retractable landing gear.
  if (spec.glass && spec.glass.length) {
    const g = new THREE.Mesh(merge(spec.glass, dy), GLASS_MAT);
    g.renderOrder = 2; root.add(g); v.glass = g;
  }
  v.gear = null;
  if (spec.gear && spec.gear.length) { v.gear = mesh(spec.gear, root, true, dy); }

  for (let i = 0; i < def.mounts.length; i++) {
    const m = def.mounts[i];
    const parts = spec.mounts && spec.mounts[i];
    if (m.coax !== undefined || m.turnRate === 0 || !m.pos) { v.mounts.push(null); continue; }
    const yaw = new THREE.Object3D(), pitch = new THREE.Object3D();
    yaw.position.fromArray(m.pos);
    pitch.position.fromArray(m.trunnion || [0, 0, 0]);
    yaw.add(pitch);
    const parent = m.parent !== undefined ? v.mounts[m.parent] : null;
    if (parent) {
      const pp = def.mounts[/** @type {number} */ (m.parent)].pos;
      yaw.position.set(m.pos[0] - pp[0], m.pos[1] - pp[1], m.pos[2] - pp[2]);
      parent.yaw.add(yaw);
    } else if (m.trailer && v.trailer) {
      const hl = def.trailer.hl;
      yaw.position.set(m.pos[0] - hl[0], m.pos[1] - hl[1], m.pos[2] - hl[2]);
      v.trailer.add(yaw);
    } else root.add(yaw);
    const main = i === 0;
    // MM1: turret / gun pieces hanging free get brackets too — yaw pieces to the hull or the gun, gun pieces to the
    // turret (frames: hull geometry stands on the ground, yaw sits at the mount, pitch at the trunnion).
    let partsYaw = parts && parts.yaw, partsPitch = parts && parts.pitch;
    if (parts && hullB && m.parent === undefined && !m.trailer) {
      const wk = `${def.key}#${i}`;
      let W = WELDS.get(wk);
      if (!W) {
        const r = def.ride, o = m.pos, t = m.trunnion || [0, 0, 0];
        const hullY = hullB.map((b) => [b[0] - o[0], b[1] - r - o[1], b[2] - o[2], b[3] - o[0], b[4] - r - o[1], b[5] - o[2]]);
        const yawW = parts.yaw ? weldFloaters(parts.yaw, { anchors: hullY }) : [];
        const yawP = parts.yaw ? boundsOf(parts.yaw, -t[0], -t[1], -t[2]).concat(yawW.map((w) => [w[3] - w[0] / 2 - t[0], w[4] - w[1] / 2 - t[1], w[5] - w[2] / 2 - t[2], w[3] + w[0] / 2 - t[0], w[4] + w[1] / 2 - t[1], w[5] + w[2] / 2 - t[2]])) : [];
        const hullP = hullY.map((b) => [b[0] - t[0], b[1] - t[1], b[2] - t[2], b[3] - t[0], b[4] - t[1], b[5] - t[2]]);
        const pitchW = parts.pitch ? weldFloaters(parts.pitch, { anchors: yawP.concat(hullP) }) : [];
        W = { yaw: yawW, pitch: pitchW };
        WELDS.set(wk, W);
      }
      // (mounts can share one parts list — twin door guns — so the brackets go on copies, never into the list)
      partsYaw = W.yaw.length ? parts.yaw.concat(weldGeometry(W.yaw)) : parts.yaw;
      partsPitch = W.pitch.length ? parts.pitch.concat(weldGeometry(W.pitch)) : parts.pitch;
    }
    if (parts && partsYaw) { const y = mesh(partsYaw, yaw, main); if (main) v.casters.push(y); else v.detail.push(y); }
    if (parts && partsPitch) { const p = mesh(partsPitch, pitch, main); if (main) v.casters.push(p); else v.detail.push(p); }
    // Rounds carried on the mount that leave one by one (missiles on an erector).
    const rounds = parts && parts.rounds ? parts.rounds.map((r) => { const rm = mesh(r, pitch, true); v.casters.push(rm); return rm; }) : null;
    // Muzzle covers that swing clear as the launcher elevates (turnCovers).
    const covers = parts?.covers?.map(({ geos, pos, side }) => { const node = mesh(geos, yaw, true); node.position.fromArray(pos); v.casters.push(node); return { side, node }; });
    v.mounts.push({ yaw, pitch, rounds, covers });
  }

  if (spec.wheel && def.wheels.length) {
    const geo = finish(spec.wheel, scheme);
    // (wheels get their own material, set up the same way: a material shared by a plain mesh and an instanced one
    // makes three.js re-check its shader program at every switch between them, twice a frame per vehicle)
    const wheelMat = setupMaterial(spec.imported
      ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.12 })
      : new THREE.MeshLambertMaterial({ vertexColors: true }));
    const wm = new THREE.InstancedMesh(geo, wheelMat, def.wheels.length);
    wm.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    wm.frustumCulled = false;
    wm.receiveShadow = true;
    root.add(wm);
    v.wheels = wm;
  }

  for (const r of spec.rotors || []) {
    const node = new THREE.Object3D();
    node.position.set(r.pos[0], r.pos[1] + dy, r.pos[2]);
    root.add(node);
    mesh(r.geos, node, false);
    v.rotors.push({ node, axis: r.axis, dir: r.dir, rate: r.rate });
  }
  // Interior, controls, hatches and doors (shared geometry per vehicle type, painted once).
  const ins = interiorSpec(def, spec);
  v.ins = ins;
  v.interior = new THREE.Group();
  v.controls = []; v.hatches = []; v.doors = []; v.doorGlass = [];
  if (!ins.finished) {
    ins.finished = true;
    if (ins.shell) finish(ins.shell, scheme);
    for (const c of ins.controls) finish(c.geo, scheme);
    for (const h of ins.hatches) finish(h.geo, scheme);
    for (const d of ins.doors) {
      // (a sliding door is painted where it sits in the hull, so the camouflage runs on across it)
      const slide = d.axis === 'slide';
      if (slide) d.geo.translate(d.x, d.y + def.ride, d.z);
      finish(d.geo, scheme);
      if (slide) d.geo.translate(-d.x, -d.y - def.ride, -d.z);
    }
  }
  v.cabin = !!spec.cabin;
  v.cabinSeats = spec.cabin && spec.cabin.seats ? new Set(spec.cabin.seats) : null;
  const part = (geo, parent) => { const m = new THREE.Mesh(geo, material); m.castShadow = false; m.receiveShadow = false; parent.add(m); return m; };
  if (ins.shell) part(ins.shell, v.interior);
  for (const c of ins.controls) {
    const node = new THREE.Object3D();
    node.position.set(c.x, c.y, c.z);
    part(c.geo, node);
    v.interior.add(node);
    v.controls.push({ node, kind: c.kind, side: c.side, tilt: c.tilt });
  }
  root.add(v.interior);
  v.interior.visible = ins.open;
  if (ins.open) v.detail.push(v.interior);
  for (const h of ins.hatches) {
    const node = new THREE.Object3D();
    const host = h.turret >= 0 && v.mounts[h.turret] ? /** @type {any} */ (v.mounts[h.turret]).yaw : root;
    const tp = h.turret >= 0 ? def.mounts[h.turret].pos : null;
    node.position.set(h.x - (tp ? tp[0] : 0), h.y - (tp ? tp[1] : 0), h.z - (tp ? tp[2] : 0));
    v.detail.push(part(h.geo, node));
    host.add(node);
    v.hatches.push({ node, seat: h.seat });
  }
  for (const d of ins.doors) {
    const node = new THREE.Object3D();
    node.position.set(d.x, d.y, d.z);
    v.detail.push(part(d.geo, node));
    // door panes are drawn with the interior (near): beyond that the open window frame reads the same
    if (d.glass) { const g = new THREE.Mesh(d.glass, GLASS_MAT); g.renderOrder = 2; node.add(g); (d.glassAlways ? v.detail : v.doorGlass).push(g); }
    root.add(node);
    v.doors.push({ node, axis: d.axis, open: d.open, x: d.x, z: d.z, seats: d.seats });
  }
  for (const s of spec.spinners || []) {
    const node = new THREE.Object3D();
    const host = s.mount >= 0 && v.mounts[s.mount] ? /** @type {any} */ (v.mounts[s.mount]).yaw : root;
    node.position.set(s.pos[0], s.pos[1] + (host === root ? dy : 0), s.pos[2]);
    host.add(node);
    const m = mesh(s.geos, node, false);
    v.detail.push(m);
    v.spinners.push({ node, rate: s.rate });
  }
  return v;
}
